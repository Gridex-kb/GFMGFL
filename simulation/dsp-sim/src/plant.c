/* plant.c ─ 전력회로(DC 전원 · 2레벨 3상 브리지 · LC 필터 · 차단기 · 계통) + PWM · ADC 모델
 *
 * 제어기(DSP 코드)와는 레지스터 값만 주고받는다.
 *   DSP → 플랜트 : TBPRD, ETSEL, CMPA/B/C (섀도)
 *   플랜트 → DSP : ADCRESULT0…8 (12비트 카운트)
 *
 * 두 개의 시계
 *   전기회로 : EMT 알고리즘, 고정 간격 1 μs (EMT_DT_S)
 *   제어     : 캐리어에 맞춰 스위칭 주기마다 한 번 (ETSEL 로 정점까지 쓰면 두 번)
 *
 * EMT 알고리즘 (Dommel)
 *   L 과 C 를 사다리꼴 적분으로 "컨덕턴스 + 히스토리 전류원"(동반 모델)으로 바꾸고,
 *   매 스텝 절점 방정식 G·v = i 를 풀어 버스 전압을 구한 뒤 가지 전류와 히스토리를 갱신한다.
 *   평형 3상 3선식이므로 αβ 두 축이 서로 독립인 같은 회로가 되고, 절점은 축마다 출력 버스 하나다.
 *
 * PWM
 *   캐리어는 0 → TBPRD → 0 으로 오르내린다. 한 스텝(1 μs) 안에서 스위칭이 일어나면
 *   그 스텝에서 레그가 켜져 있던 시간 비율만큼 전압을 인가한다 (스위칭 시점 보간).
 *
 * 샘플과 갱신
 *   캐리어 골에서 ADC 를 샘플하고 ISR 을 부른다. ISR 이 쓴 비교값은 섀도에 머물다가
 *   다음 샘플 시점에 반영된다. 따라서 측정부터 전압 인가 중심까지 1.5 제어주기가 걸린다.
 */
#include "plant.h"

#ifdef __wasm__
double sin(double);
double cos(double);
#define SQRT(x)   __builtin_sqrt(x)
#define CEIL(x)   __builtin_ceil(x)
#define FLOOR(x)  __builtin_floor(x)
#define API(name) __attribute__((export_name(#name)))
#else
#include <math.h>
#define SQRT(x)   sqrt(x)
#define CEIL(x)   ceil(x)
#define FLOOR(x)  floor(x)
#define API(name)
#endif

#define PI_D        3.14159265358979323846
#define SQRT3_D     1.73205080756887729353
#define TBCLK       100.0e6         /* dsp.h 의 TBCLK_HZ 와 같아야 한다 */
#define EMT_DT_S    1.0e-6          /* 전기회로 연산 주기 */
#define STEP_TICKS  100.0           /* 1 μs = TBCLK 100틱 */
#define ET_ZEROPRD  3

/* ───────── 설정값 ───────── */
static double par[PP_COUNT];

/* ───────── 파생값 ───────── */
static struct {
    double E0, Ipk, Zb, w0;
    double Ceq, Lg, Rg, Gload;      /* Gload: 국부 부하 컨덕턴스 [S/상] */
    double Vg0, wg0;
    double Ifs, Vfs, Vdcfs;
    double Th;                      /* 캐리어 반 주기 [틱] = TBPRD */
    double Tctrl;
    int    dbl, log_dec;
    /* 동반 모델 상수 */
    double G1, K1;                  /* 인버터 측 R–L 가지: G1 = 1/(RL + 2L/Δt), K1 = G1·(2L/Δt − RL) */
    double Gc;                      /* 커패시터: Gc = 2C/Δt */
    double Gg, Kg;                  /* 계통 R–L 가지 */
} D;

/* ───────── 상태 ───────── */
typedef struct {
    double i1, v, ig, ic;           /* 인덕터 전류, 버스 전압, 계통 전류, 커패시터 전류 */
    double e, vg;                   /* 직전 시점의 인버터 전압, 계통 전원 전압 */
} Axis;

static struct {
    Axis   a, b;                    /* α축, β축 */
    double thg, Vg, wg;
    double t;                       /* [s] */
    double tick;                    /* 현재 시각 [틱] */
    double half_start;              /* 지금 캐리어 반 주기가 시작한 시각 [틱] */
    long   nstep;
    int    brk, ev_done, down;
    double duty[3];                 /* 비교값으로 정해진 듀티 */
    double eff[3];                  /* 데드타임까지 반영한, 지금 반 주기의 유효 듀티 */
    int    nlog, ncap;
} S;

static struct PLANT_IO io;
static float logbuf[LOG_CH][LOG_MAX];
static float capbuf[CAP_CH][CAP_MAX];

/* ───────── EMT: 한 축, 한 스텝 ─────────
 *   인버터 측 가지  L di1/dt + RL·i1 = e − v      →  i1 = G1·(e − v) + h1
 *   커패시터        C dv/dt = ic                  →  ic = Gc·v − hc
 *   계통 측 가지    Lg dig/dt + Rg·ig = v − vg    →  ig = Gg·(v − vg) + hg
 *   절점(출력 버스) i1 − ic − Gload·v − ig = 0                                  */
static void emt_axis(Axis *x, double e, double vg)
{
    /* 1) 히스토리 전류원: 직전 시점의 전압·전류로 만든다 */
    double h1 = D.G1 * (x->e - x->v) + D.K1 * x->i1;
    double hc = D.Gc * x->v + x->ic;
    double hg = S.brk ? D.Gg * (x->v - x->vg) + D.Kg * x->ig : 0.0;

    /* 2) 절점 방정식 G·v = i 를 푼다 (절점이 하나라 나눗셈 한 번) */
    double G = D.G1 + D.Gc + D.Gload + (S.brk ? D.Gg : 0.0);
    double i = D.G1 * e + h1 + hc + (S.brk ? D.Gg * vg - hg : 0.0);
    double v = i / G;

    /* 3) 가지 전류를 구하고, 다음 스텝을 위해 현재 값을 남긴다 */
    x->i1 = D.G1 * (e - v) + h1;
    x->ic = D.Gc * v - hc;
    x->ig = S.brk ? D.Gg * (v - vg) + hg : 0.0;
    x->v  = v;
    x->e  = e;
    x->vg = vg;
}

/* ───────── 시험 조건: 계통 전원과 차단기 ───────── */
static void bench_update(void)
{
    int sc = (int)par[PP_SCENARIO];
    double tev = par[PP_T_EV];

    S.Vg = D.Vg0;
    S.wg = D.wg0;
    if (S.t < tev) return;

    if (sc == SC_FSTEP) {
        S.wg = D.wg0 + 2.0 * PI_D * par[PP_DF_HZ];
    } else if (sc == SC_PHASE) {
        if (!S.ev_done) { S.thg += par[PP_DPH_DEG] * PI_D / 180.0;  S.ev_done = 1; }
    } else if (sc == SC_SAG) {
        if (S.t < tev + par[PP_SAG_S]) S.Vg = par[PP_SAG_PU] * D.Vg0;
    } else if (sc == SC_ISLAND) {
        if (S.brk) { S.brk = 0;  S.a.ig = 0.0;  S.b.ig = 0.0; }
    }
}

static double cmd_p(void)
{
    double p = par[PP_P0_PU] * (S.t < 0.1 ? S.t / 0.1 : 1.0);
    if ((int)par[PP_SCENARIO] == SC_PSTEP && S.t >= par[PP_T_EV]) p = par[PP_P1_PU];
    return p * par[PP_S_RATED];
}

static double cmd_q(void)
{
    if ((int)par[PP_SCENARIO] == SC_QSTEP && S.t >= par[PP_T_EV]) return par[PP_Q1_PU] * par[PP_S_RATED];
    return 0.0;
}

/* ───────── ADC ───────── */
static uint16_t adc_bipolar(double x, double fs)
{
    double c = FLOOR(x / fs * 2048.0 + 2048.0 + 0.5);
    if (c < 0.0) c = 0.0;
    if (c > 4095.0) c = 4095.0;
    return (uint16_t)c;
}

static uint16_t adc_unipolar(double x, double fs)
{
    double c = FLOOR(x / fs * 4096.0 + 0.5);
    if (c < 0.0) c = 0.0;
    if (c > 4095.0) c = 4095.0;
    return (uint16_t)c;
}

/* 샘플 시각의 회로 상태(αβ)를 센서가 보는 양으로 바꿔 ADC 결과 레지스터에 넣는다 */
static void adc_sample(const Axis *a, const Axis *b, double vgal, double vgbe)
{
    double i2al = D.Gload * a->v + (S.brk ? a->ig : 0.0);
    double i2be = D.Gload * b->v + (S.brk ? b->ig : 0.0);
    if (S.brk) { vgal = a->v;  vgbe = b->v; }                       /* 투입 중에는 차단기 양쪽 전압이 같다 */

    /* 전류는 a·b상, 전압은 선간 ab·bc */
    io.adc[0] = adc_bipolar(a->i1, D.Ifs);
    io.adc[1] = adc_bipolar(-0.5 * a->i1 + 0.5 * SQRT3_D * b->i1, D.Ifs);
    io.adc[2] = adc_bipolar(i2al, D.Ifs);
    io.adc[3] = adc_bipolar(-0.5 * i2al + 0.5 * SQRT3_D * i2be, D.Ifs);
    io.adc[4] = adc_bipolar(1.5 * a->v - 0.5 * SQRT3_D * b->v, D.Vfs);
    io.adc[5] = adc_bipolar(SQRT3_D * b->v, D.Vfs);
    io.adc[6] = adc_bipolar(1.5 * vgal - 0.5 * SQRT3_D * vgbe, D.Vfs);
    io.adc[7] = adc_bipolar(SQRT3_D * vgbe, D.Vfs);
    io.adc[8] = adc_unipolar(par[PP_VDC], D.Vdcfs);
}

/* ───────── PWM ───────── */

/* 데드타임: 두 스위치가 모두 꺼진 동안은 전류 방향이 극 전압을 정한다.
 * 상승 구간(상단 스위치가 꺼지는 에지): 전류가 레그로 들어오면 상단 다이오드가 도통해 켜진 시간이 늘어난다.
 * 하강 구간(상단 스위치가 켜지는 에지): 전류가 레그에서 나가면 하단 다이오드가 도통해 켜진 시간이 줄어든다. */
static void effective_duty(void)
{
    double dt_frac = par[PP_DEADTIME] * TBCLK / D.Th;
    double ph[3];
    int x;
    ph[0] = S.a.i1;
    ph[1] = -0.5 * S.a.i1 + 0.5 * SQRT3_D * S.b.i1;
    ph[2] = -ph[0] - ph[1];
    for (x = 0; x < 3; x++) {
        double d = S.duty[x];
        if (dt_frac > 0.0 && d > 0.0 && d < 1.0) {
            if (!S.down && ph[x] < 0.0) d += dt_frac;
            if ( S.down && ph[x] > 0.0) d -= dt_frac;
            if (d < 0.0) d = 0.0;
            if (d > 1.0) d = 1.0;
        }
        S.eff[x] = d;
    }
}

/* 지금 반 주기에서 [t0, t1] 틱 동안 레그가 켜져 있는 시간. 비교값 > 카운터 일 때 켜진다. */
static double on_time(double d, double t0, double t1)
{
    double on0 = S.down ? S.half_start + (1.0 - d) * D.Th : S.half_start;
    double on1 = S.down ? S.half_start + D.Th : S.half_start + d * D.Th;
    double lo = t0 > on0 ? t0 : on0;
    double hi = t1 < on1 ? t1 : on1;
    return hi > lo ? hi - lo : 0.0;
}

static void load_shadow(void)
{
    int x;
    for (x = 0; x < 3; x++) {
        double d = (double)io.cmp[x] / (double)io.tbprd;
        S.duty[x] = d > 1.0 ? 1.0 : d;
    }
}

/* ───────── 한 스텝(1 μs) 진행. 이 스텝 안에서 ADC 샘플이 일어났으면 1 ───────── */
static int emt_step(void)
{
    double Vdc = par[PP_VDC];
    double t0 = S.tick, t1 = S.tick + STEP_TICKS;
    double tb = S.half_start + D.Th;                /* 다음 캐리어 골 또는 정점 */
    double on[3], vial, vibe, vgal, vgbe, pole[3];
    Axis   pa, pb;
    double thg0;
    int    x, sampled = 0, crossed = (tb <= t1);

    bench_update();                                 /* 외란: 계통 전원 값, 차단기 */
    pa = S.a;  pb = S.b;  thg0 = S.thg;

    /* 1) 이 스텝에서 각 레그가 켜져 있는 시간. 캐리어 꼭짓점이 스텝 안에 있으면 앞뒤로 나눠 더한다 */
    for (x = 0; x < 3; x++) on[x] = on_time(S.eff[x], t0, crossed ? tb : t1);
    if (crossed) {
        S.half_start = tb;
        S.down = !S.down;
        if (!S.down || D.dbl) load_shadow();        /* 로드 시점: 섀도 비교값이 여기부터 적용된다 */
        effective_duty();
        for (x = 0; x < 3; x++) on[x] += on_time(S.eff[x], tb, t1);
    }
    for (x = 0; x < 3; x++) pole[x] = Vdc * (on[x] / STEP_TICKS - 0.5);
    vial = (2.0 * pole[0] - pole[1] - pole[2]) / 3.0;
    vibe = (pole[1] - pole[2]) / SQRT3_D;

    /* 2) 고속 로그 (스텝 시작 시점의 상태) */
    if (S.nstep % D.log_dec == 0 && S.nlog < LOG_MAX) {
        int n = S.nlog++;
        logbuf[LOG_I1_AL][n] = (float)S.a.i1;  logbuf[LOG_I1_BE][n] = (float)S.b.i1;
        logbuf[LOG_VC_AL][n] = (float)S.a.v;   logbuf[LOG_VC_BE][n] = (float)S.b.v;
        logbuf[LOG_I2_AL][n] = (float)(D.Gload * S.a.v + (S.brk ? S.a.ig : 0.0));
        logbuf[LOG_I2_BE][n] = (float)(D.Gload * S.b.v + (S.brk ? S.b.ig : 0.0));
        logbuf[LOG_VG_AL][n] = (float)(S.Vg * cos(S.thg));
        logbuf[LOG_VG_BE][n] = (float)(S.Vg * sin(S.thg));
        logbuf[LOG_VI_AL][n] = (float)vial;    logbuf[LOG_VI_BE][n] = (float)vibe;
    }

    /* 스코프 캡처: 16스텝에 한 번 */
    if (S.nstep % CAP_DEC == 0 && S.ncap < CAP_MAX) {
        int n = S.ncap++;
        capbuf[CAP_I1_AL][n] = (float)S.a.i1;  capbuf[CAP_I1_BE][n] = (float)S.b.i1;
        capbuf[CAP_VC_AL][n] = (float)S.a.v;   capbuf[CAP_VC_BE][n] = (float)S.b.v;
        capbuf[CAP_I2_AL][n] = (float)(D.Gload * S.a.v + (S.brk ? S.a.ig : 0.0));
        capbuf[CAP_I2_BE][n] = (float)(D.Gload * S.b.v + (S.brk ? S.b.ig : 0.0));
    }

    /* 3) EMT: 스텝 끝 시점의 전원 값으로 절점 방정식을 푼다 */
    S.thg += S.wg * EMT_DT_S;
    vgal = S.Vg * cos(S.thg);
    vgbe = S.Vg * sin(S.thg);
    emt_axis(&S.a, vial, vgal);
    emt_axis(&S.b, vibe, vgbe);

    /* 4) 샘플 시점이 이 스텝 안이면 그 순간의 상태를 보간해 ADC 에 넣는다 */
    if (crossed && (!S.down || D.dbl)) {
        double f = (tb - t0) / STEP_TICKS, thb = thg0 + f * (S.thg - thg0);
        Axis sa = pa, sb = pb;
        sa.i1 += f * (S.a.i1 - pa.i1);  sa.v += f * (S.a.v - pa.v);  sa.ig += f * (S.a.ig - pa.ig);
        sb.i1 += f * (S.b.i1 - pb.i1);  sb.v += f * (S.b.v - pb.v);  sb.ig += f * (S.b.ig - pb.ig);
        adc_sample(&sa, &sb, S.Vg * cos(thb), S.Vg * sin(thb));
        sampled = 1;
    }

    S.nstep++;
    S.tick = (double)S.nstep * STEP_TICKS;
    S.t = (double)S.nstep * EMT_DT_S;
    return sampled;
}

/* ───────── 바깥 인터페이스 ───────── */
API(plant_set) void plant_set(int id, double v)
{
    if (id >= 0 && id < PP_COUNT) par[id] = v;
}

API(plant_io) struct PLANT_IO *plant_io(void) { return &io; }

API(plant_log) float *plant_log(int ch) { return logbuf[(ch >= 0 && ch < LOG_CH) ? ch : 0]; }

API(plant_cap) float *plant_cap(int ch) { return capbuf[(ch >= 0 && ch < CAP_CH) ? ch : 0]; }

static double ceil_to(double x, double step) { return CEIL(x / step) * step; }

API(plant_reset) void plant_reset(void)
{
    double S_r = par[PP_S_RATED], Vll = par[PP_V_LL];
    double L = par[PP_L], RL = par[PP_RL], xr = par[PP_XR], zg;
    int i;

    D.E0  = Vll * SQRT(2.0 / 3.0);
    D.Ipk = SQRT(2.0) * S_r / (SQRT3_D * Vll);
    D.Zb  = Vll * Vll / S_r;
    D.w0  = 2.0 * PI_D * par[PP_F_NOM];
    D.Ceq = 3.0 * par[PP_C_DELTA];

    /* 계통: |Zg| = Zb / SCR 를 X/R 비로 나눈다 */
    zg   = D.Zb / par[PP_SCR];
    D.Lg = zg * xr / SQRT(1.0 + xr * xr) / D.w0;
    D.Rg = zg / SQRT(1.0 + xr * xr);
    D.Vg0 = par[PP_VG_PU] * D.E0;
    D.wg0 = 2.0 * PI_D * par[PP_F_GRID];

    /* 국부 부하: 차단기 개방 시나리오에서만 출력 버스에 붙는다 */
    D.Gload = 0.0;
    if ((int)par[PP_SCENARIO] == SC_ISLAND && par[PP_LOAD_PU] > 0.0)
        D.Gload = par[PP_LOAD_PU] * S_r / (Vll * Vll);

    /* 동반 모델 상수 (사다리꼴 적분, Δt = 1 μs) */
    D.G1 = 1.0 / (RL + 2.0 * L / EMT_DT_S);
    D.K1 = D.G1 * (2.0 * L / EMT_DT_S - RL);
    D.Gc = 2.0 * D.Ceq / EMT_DT_S;
    D.Gg = 1.0 / (D.Rg + 2.0 * D.Lg / EMT_DT_S);
    D.Kg = D.Gg * (2.0 * D.Lg / EMT_DT_S - D.Rg);

    /* 센서 풀스케일: 정격의 2.5배(전류), 선간 피크의 1.6배(전압), Vdc의 1.5배 */
    D.Ifs   = ceil_to(2.5 * D.Ipk, 100.0);
    D.Vfs   = ceil_to(1.6 * SQRT(2.0) * Vll, 100.0);
    D.Vdcfs = ceil_to(1.5 * par[PP_VDC], 100.0);

    /* 초기 상태: 커패시터는 계통 전압으로 충전, 계통 전류 0 */
    S.t = 0.0;  S.tick = 0.0;  S.nstep = 0;  S.nlog = 0;  S.ncap = 0;
    S.brk = 1;  S.ev_done = 0;  S.down = 0;  S.half_start = 0.0;
    S.thg = 0.0;  S.Vg = D.Vg0;  S.wg = D.wg0;
    S.a.v = D.Vg0;              S.b.v = 0.0;
    S.a.ig = 0.0;               S.b.ig = 0.0;
    S.a.ic = 0.0;               S.b.ic = D.wg0 * D.Ceq * D.Vg0;
    S.a.i1 = D.Gload * D.Vg0;   S.b.i1 = S.b.ic;
    S.a.e = S.a.v;              S.b.e = S.b.v;
    S.a.vg = D.Vg0;             S.b.vg = 0.0;

    for (i = 0; i < 16; i++) io.adc[i] = 0;
    io.tbprd = 0;  io.etsel = 0;
    io.cmp[0] = io.cmp[1] = io.cmp[2] = 0;

    D.Th = 0.0;  D.Tctrl = 0.0;  D.dbl = 0;  D.log_dec = 1;
}

API(plant_start) int plant_start(void)
{
    double vmax, vmin, v[3], v0;
    int x;

    if (io.tbprd < 250) return 1;                    /* TBPRD 미설정 또는 너무 작음 (200 kHz 초과) */
    D.Th    = (double)io.tbprd;
    D.dbl   = (io.etsel == ET_ZEROPRD);
    D.Tctrl = (D.dbl ? 1.0 : 2.0) * D.Th / TBCLK;

    D.log_dec = (int)CEIL(par[PP_T_END] / EMT_DT_S / (double)(LOG_MAX - 16));
    if (D.log_dec < 1) D.log_dec = 1;

    /* 첫 ISR 결과가 반영되기 전까지는 커패시터 전압과 같은 전압을 낸다 */
    v[0] = S.a.v;
    v[1] = -0.5 * S.a.v + 0.5 * SQRT3_D * S.b.v;
    v[2] = -0.5 * S.a.v - 0.5 * SQRT3_D * S.b.v;
    vmax = v[0];  vmin = v[0];
    for (x = 1; x < 3; x++) { if (v[x] > vmax) vmax = v[x];  if (v[x] < vmin) vmin = v[x]; }
    v0 = -0.5 * (vmax + vmin);
    for (x = 0; x < 3; x++) {
        double d = 0.5 + (v[x] + v0) / par[PP_VDC];
        S.duty[x] = d < 0.0 ? 0.0 : (d > 1.0 ? 1.0 : d);
        io.cmp[x] = (uint16_t)(S.duty[x] * io.tbprd + 0.5);
    }
    effective_duty();

    adc_sample(&S.a, &S.b, S.a.vg, S.b.vg);          /* t = 0 의 샘플 */
    return 0;
}

/* 다음 ADC 샘플이 나올 때까지 회로를 1 μs 씩 진행한다. 모의가 끝났으면 0 */
API(plant_advance) int plant_advance(void)
{
    while (!emt_step()) { }
    return S.t < par[PP_T_END] ? 1 : 0;
}

API(plant_get) double plant_get(int id)
{
    switch (id) {
    case PG_TIME:   return S.t;
    case PG_T_CTRL: return D.Tctrl;
    case PG_F_SW:   return D.Th > 0.0 ? TBCLK / (2.0 * D.Th) : 0.0;
    case PG_LG:     return D.Lg;
    case PG_RG:     return D.Rg;
    case PG_I_FS:   return D.Ifs;
    case PG_V_FS:   return D.Vfs;
    case PG_VDC_FS: return D.Vdcfs;
    case PG_E0:     return D.E0;
    case PG_I_PK:   return D.Ipk;
    case PG_LOG_N:  return (double)S.nlog;
    case PG_LOG_DT: return EMT_DT_S * (double)D.log_dec;
    case PG_P_REF:  return cmd_p();
    case PG_Q_REF:  return cmd_q();
    case PG_BRK:    return (double)S.brk;
    case PG_F_RES:  return SQRT((1.0 / par[PP_L] + 1.0 / D.Lg) / D.Ceq) / (2.0 * PI_D);
    case PG_FG:     return S.wg / (2.0 * PI_D);
    case PG_C_EQ:   return D.Ceq;
    case PG_ZB:     return D.Zb;
    case PG_EMT_DT: return EMT_DT_S;
    case PG_CAP_N:  return (double)S.ncap;
    case PG_CAP_DT: return EMT_DT_S * CAP_DEC;
    }
    if (id >= 0 && id < PP_COUNT) return par[id];
    return 0.0;
}
