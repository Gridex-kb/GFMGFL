/* plant.c ─ 전력회로(DC 전원 · 2레벨 3상 브리지 · LC 필터 · 차단기 · 계통) + PWM · ADC 모델
 *
 * 제어기(DSP 코드)와는 레지스터 값만 주고받는다.
 *   DSP → 플랜트 : TBPRD, ETSEL, CMPA/B/C (섀도)
 *   플랜트 → DSP : ADCRESULT0…8 (12비트 카운트)
 *
 * 시간 진행
 *   캐리어는 0 → TBPRD → 0 으로 오르내린다. 반 주기를 NH 구간으로 나누고,
 *   구간마다 각 레그가 켜져 있던 시간 비율을 구해 그 평균 전압을 인가한다
 *   (전압·시간 곱이 정확히 보존된다). 구간 사이의 회로 응답은 선형이므로
 *   행렬 지수로 구한 이산화 행렬을 써서 오차 없이 넘어간다.
 *
 * 샘플과 갱신
 *   캐리어 골(더블 업데이트면 정점에서도)에서 ADC를 샘플하고 ISR을 부른다.
 *   ISR이 쓴 비교값은 섀도에 머물다가 다음 샘플 시점에 반영된다.
 *   따라서 측정부터 전압 인가 중심까지 1.5 제어주기가 걸린다.
 */
#include "plant.h"

#ifdef __wasm__
double sin(double);
double cos(double);
#define SQRT(x)   __builtin_sqrt(x)
#define FABS(x)   __builtin_fabs(x)
#define FLOOR(x)  __builtin_floor(x)
#define CEIL(x)   __builtin_ceil(x)
#define API(name) __attribute__((export_name(#name)))
#else
#include <math.h>
#define SQRT(x)   sqrt(x)
#define FABS(x)   fabs(x)
#define FLOOR(x)  floor(x)
#define CEIL(x)   ceil(x)
#define API(name)
#endif

#define PI_D     3.14159265358979323846
#define SQRT3_D  1.73205080756887729353
#define TBCLK    100.0e6        /* dsp.h 의 TBCLK_HZ 와 같아야 한다 */
#define NH       32             /* 캐리어 반 주기를 나누는 구간 수 */
#define ET_ZEROPRD 3

/* ───────── 설정값 ───────── */
static double par[PP_COUNT];

/* ───────── 파생값 ───────── */
static struct {
    double E0, Ipk, Zb, w0;
    double Ceq, Lg, Rg, G;          /* G: 국부 부하 컨덕턴스 [S/상] */
    double Vg0, wg0;
    double Ifs, Vfs, Vdcfs;
    double Tsw, h, Tctrl;
    int    dbl, log_dec;
    double Ad3[3][3], Bd3[3][2];    /* 차단기 투입 */
    double Ad2[2][2], Bd2[2];       /* 차단기 개방 */
} D;

/* ───────── 상태 ───────── */
static struct {
    double xa[3], xb[3];            /* [i1, vC, ig] 의 α, β */
    double thg, Vg, wg;
    double t;
    long   nsub;
    int    brk, ev_done, down;
    double duty[3];                 /* 지금 적용 중인 듀티 */
    int    nlog;
} S;

static struct PLANT_IO io;
static float logbuf[LOG_CH][LOG_MAX];

/* ───────── 행렬 지수 ───────── */
#define NM 5
static void mat_exp(int n, double M[NM][NM], double E[NM][NM])
{
    double A[NM][NM], T[NM][NM], U[NM][NM];
    double nrm = 0.0;
    int i, j, k, m, s = 0;
    for (i = 0; i < n; i++) {
        double r = 0.0;
        for (j = 0; j < n; j++) r += FABS(M[i][j]);
        if (r > nrm) nrm = r;
    }
    while (nrm > 0.25) { nrm *= 0.5; s++; }
    for (i = 0; i < n; i++)
        for (j = 0; j < n; j++) {
            double sc = 1.0;
            for (k = 0; k < s; k++) sc *= 0.5;
            A[i][j] = M[i][j] * sc;
            E[i][j] = T[i][j] = (i == j) ? 1.0 : 0.0;
        }
    for (m = 1; m <= 14; m++) {
        for (i = 0; i < n; i++)
            for (j = 0; j < n; j++) {
                double a = 0.0;
                for (k = 0; k < n; k++) a += T[i][k] * A[k][j];
                U[i][j] = a / m;
            }
        for (i = 0; i < n; i++)
            for (j = 0; j < n; j++) { T[i][j] = U[i][j]; E[i][j] += U[i][j]; }
    }
    for (m = 0; m < s; m++) {
        for (i = 0; i < n; i++)
            for (j = 0; j < n; j++) {
                double a = 0.0;
                for (k = 0; k < n; k++) a += E[i][k] * E[k][j];
                U[i][j] = a;
            }
        for (i = 0; i < n; i++)
            for (j = 0; j < n; j++) E[i][j] = U[i][j];
    }
}

/* 한 구간(h)의 이산화 행렬. 상태 x = [i1, vC, ig], 입력 u = [v_inv, v_grid]
 *   L  di1/dt = v_inv − RL·i1 − vC
 *   C  dvC/dt = i1 − ig − G·vC
 *   Lg dig/dt = vC − Rg·ig − v_grid          (차단기 투입 시)                */
static void build_matrices(void)
{
    double M[NM][NM], E[NM][NM];
    double L = par[PP_L], RL = par[PP_RL], C = D.Ceq, h = D.h;
    int i, j;

    for (i = 0; i < NM; i++) for (j = 0; j < NM; j++) M[i][j] = 0.0;
    M[0][0] = -RL / L * h;  M[0][1] = -1.0 / L * h;                          M[0][3] = 1.0 / L * h;
    M[1][0] = 1.0 / C * h;  M[1][1] = -D.G / C * h;  M[1][2] = -1.0 / C * h;
    M[2][1] = 1.0 / D.Lg * h;  M[2][2] = -D.Rg / D.Lg * h;                   M[2][4] = -1.0 / D.Lg * h;
    mat_exp(5, M, E);
    for (i = 0; i < 3; i++) {
        for (j = 0; j < 3; j++) D.Ad3[i][j] = E[i][j];
        D.Bd3[i][0] = E[i][3];  D.Bd3[i][1] = E[i][4];
    }

    for (i = 0; i < NM; i++) for (j = 0; j < NM; j++) M[i][j] = 0.0;
    M[0][0] = -RL / L * h;  M[0][1] = -1.0 / L * h;  M[0][2] = 1.0 / L * h;
    M[1][0] = 1.0 / C * h;  M[1][1] = -D.G / C * h;
    mat_exp(3, M, E);
    for (i = 0; i < 2; i++) {
        for (j = 0; j < 2; j++) D.Ad2[i][j] = E[i][j];
        D.Bd2[i] = E[i][2];
    }
}

static void step_axis(double *x, double v, double vg)
{
    if (S.brk) {
        double a = D.Ad3[0][0] * x[0] + D.Ad3[0][1] * x[1] + D.Ad3[0][2] * x[2] + D.Bd3[0][0] * v + D.Bd3[0][1] * vg;
        double b = D.Ad3[1][0] * x[0] + D.Ad3[1][1] * x[1] + D.Ad3[1][2] * x[2] + D.Bd3[1][0] * v + D.Bd3[1][1] * vg;
        double c = D.Ad3[2][0] * x[0] + D.Ad3[2][1] * x[1] + D.Ad3[2][2] * x[2] + D.Bd3[2][0] * v + D.Bd3[2][1] * vg;
        x[0] = a;  x[1] = b;  x[2] = c;
    } else {
        double a = D.Ad2[0][0] * x[0] + D.Ad2[0][1] * x[1] + D.Bd2[0] * v;
        double b = D.Ad2[1][0] * x[0] + D.Ad2[1][1] * x[1] + D.Bd2[1] * v;
        x[0] = a;  x[1] = b;  x[2] = 0.0;
    }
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
        if (S.brk) { S.brk = 0;  S.xa[2] = 0.0;  S.xb[2] = 0.0; }
    }
}

static double cmd_p(void)
{
    double S_r = par[PP_S_RATED];
    double p = par[PP_P0_PU] * (S.t < 0.1 ? S.t / 0.1 : 1.0);
    if ((int)par[PP_SCENARIO] == SC_PSTEP && S.t >= par[PP_T_EV]) p = par[PP_P1_PU];
    return p * S_r;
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

static void output_current(double *i2a, double *i2b)
{
    *i2a = D.G * S.xa[1] + (S.brk ? S.xa[2] : 0.0);
    *i2b = D.G * S.xb[1] + (S.brk ? S.xb[2] : 0.0);
}

static void adc_sample(void)
{
    double i2al, i2be, vgal, vgbe;
    output_current(&i2al, &i2be);
    if (S.brk) { vgal = S.xa[1];  vgbe = S.xb[1]; }                 /* 투입 중에는 버스 전압과 같다 */
    else       { vgal = S.Vg * cos(S.thg);  vgbe = S.Vg * sin(S.thg); }

    /* αβ → 센서가 보는 양: 전류는 a·b상, 전압은 선간 ab·bc */
    io.adc[0] = adc_bipolar(S.xa[0], D.Ifs);
    io.adc[1] = adc_bipolar(-0.5 * S.xa[0] + 0.5 * SQRT3_D * S.xb[0], D.Ifs);
    io.adc[2] = adc_bipolar(i2al, D.Ifs);
    io.adc[3] = adc_bipolar(-0.5 * i2al + 0.5 * SQRT3_D * i2be, D.Ifs);
    io.adc[4] = adc_bipolar(1.5 * S.xa[1] - 0.5 * SQRT3_D * S.xb[1], D.Vfs);
    io.adc[5] = adc_bipolar(SQRT3_D * S.xb[1], D.Vfs);
    io.adc[6] = adc_bipolar(1.5 * vgal - 0.5 * SQRT3_D * vgbe, D.Vfs);
    io.adc[7] = adc_bipolar(SQRT3_D * vgbe, D.Vfs);
    io.adc[8] = adc_unipolar(par[PP_VDC], D.Vdcfs);
}

/* ───────── PWM + 회로: 캐리어 반 주기 ───────── */
static void run_half(void)
{
    double Vdc = par[PP_VDC];
    double dt_frac = par[PP_DEADTIME] / (0.5 * D.Tsw);     /* 데드타임 / 반 주기 */
    double d[3], ph[3];
    int j, x;

    /* 데드타임: 두 스위치가 모두 꺼진 동안은 전류 방향이 극 전압을 정한다.
     * 상승 구간(상단 스위치가 꺼지는 에지): 전류가 레그로 들어오면 상단 다이오드가 도통해 켜진 시간이 늘어난다.
     * 하강 구간(상단 스위치가 켜지는 에지): 전류가 레그에서 나가면 하단 다이오드가 도통해 켜진 시간이 줄어든다. */
    ph[0] = S.xa[0];
    ph[1] = -0.5 * S.xa[0] + 0.5 * SQRT3_D * S.xb[0];
    ph[2] = -ph[0] - ph[1];
    for (x = 0; x < 3; x++) {
        d[x] = S.duty[x];
        if (dt_frac > 0.0 && d[x] > 0.0 && d[x] < 1.0) {
            if (!S.down && ph[x] < 0.0) d[x] += dt_frac;
            if ( S.down && ph[x] > 0.0) d[x] -= dt_frac;
            if (d[x] < 0.0) d[x] = 0.0;
            if (d[x] > 1.0) d[x] = 1.0;
        }
    }

    for (j = 0; j < NH; j++) {
        double pole[3], vial, vibe, thm, vgal, vgbe;

        for (x = 0; x < 3; x++) {
            /* 이 구간에서 레그가 켜져 있던 시간 비율 (CMP > 카운터 일 때 켜짐) */
            double f = S.down ? (double)(j + 1) - (1.0 - d[x]) * NH : d[x] * NH - (double)j;
            if (f < 0.0) f = 0.0;
            if (f > 1.0) f = 1.0;
            pole[x] = Vdc * (f - 0.5);
        }
        vial = (2.0 * pole[0] - pole[1] - pole[2]) / 3.0;
        vibe = (pole[1] - pole[2]) / SQRT3_D;

        bench_update();
        thm = S.thg + 0.5 * S.wg * D.h;
        vgal = S.Vg * cos(thm);
        vgbe = S.Vg * sin(thm);

        if (S.nsub % D.log_dec == 0 && S.nlog < LOG_MAX) {
            double i2al, i2be;
            int n = S.nlog++;
            output_current(&i2al, &i2be);
            logbuf[LOG_I1_AL][n] = (float)S.xa[0];  logbuf[LOG_I1_BE][n] = (float)S.xb[0];
            logbuf[LOG_VC_AL][n] = (float)S.xa[1];  logbuf[LOG_VC_BE][n] = (float)S.xb[1];
            logbuf[LOG_I2_AL][n] = (float)i2al;     logbuf[LOG_I2_BE][n] = (float)i2be;
            logbuf[LOG_VG_AL][n] = (float)vgal;     logbuf[LOG_VG_BE][n] = (float)vgbe;
            logbuf[LOG_VI_AL][n] = (float)vial;     logbuf[LOG_VI_BE][n] = (float)vibe;
        }

        step_axis(S.xa, vial, vgal);
        step_axis(S.xb, vibe, vgbe);
        S.thg += S.wg * D.h;
        S.nsub++;
        S.t = (double)S.nsub * D.h;
    }
    S.down = !S.down;
}

/* ───────── 바깥 인터페이스 ───────── */
API(plant_set) void plant_set(int id, double v)
{
    if (id >= 0 && id < PP_COUNT) par[id] = v;
}

API(plant_io) struct PLANT_IO *plant_io(void) { return &io; }

API(plant_log) float *plant_log(int ch) { return logbuf[(ch >= 0 && ch < LOG_CH) ? ch : 0]; }

static double ceil_to(double x, double step) { return CEIL(x / step) * step; }

API(plant_reset) void plant_reset(void)
{
    double S_r = par[PP_S_RATED], Vll = par[PP_V_LL];
    double xr = par[PP_XR], zg;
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
    D.G = 0.0;
    if ((int)par[PP_SCENARIO] == SC_ISLAND && par[PP_LOAD_PU] > 0.0)
        D.G = par[PP_LOAD_PU] * S_r / (Vll * Vll);

    /* 센서 풀스케일: 정격의 2.5배(전류), 선간 피크의 1.6배(전압), Vdc의 1.5배 */
    D.Ifs   = ceil_to(2.5 * D.Ipk, 100.0);
    D.Vfs   = ceil_to(1.6 * SQRT(2.0) * Vll, 100.0);
    D.Vdcfs = ceil_to(1.5 * par[PP_VDC], 100.0);

    /* 초기 상태: 커패시터는 계통 전압으로 충전, 계통 전류 0 */
    S.t = 0.0;  S.nsub = 0;  S.nlog = 0;
    S.brk = 1;  S.ev_done = 0;  S.down = 0;
    S.thg = 0.0;  S.Vg = D.Vg0;  S.wg = D.wg0;
    S.xa[1] = D.Vg0;                 S.xb[1] = 0.0;
    S.xa[2] = 0.0;                   S.xb[2] = 0.0;
    S.xa[0] = D.G * D.Vg0;           S.xb[0] = D.wg0 * D.Ceq * D.Vg0;

    for (i = 0; i < 16; i++) io.adc[i] = 0;
    io.tbprd = 0;  io.etsel = 0;
    io.cmp[0] = io.cmp[1] = io.cmp[2] = 0;

    D.Tsw = 0.0;  D.h = 0.0;  D.Tctrl = 0.0;  D.dbl = 0;  D.log_dec = 1;
}

static void load_shadow(void)
{
    int x;
    for (x = 0; x < 3; x++) {
        double d = (double)io.cmp[x] / (double)io.tbprd;
        S.duty[x] = d > 1.0 ? 1.0 : d;
    }
}

API(plant_start) int plant_start(void)
{
    double total, vmax, vmin, v[3], v0;
    int x;

    if (io.tbprd < 100) return 1;                    /* TBPRD 미설정 또는 너무 작음 */
    D.Tsw   = 2.0 * (double)io.tbprd / TBCLK;
    D.h     = 0.5 * D.Tsw / NH;
    D.dbl   = (io.etsel == ET_ZEROPRD);
    D.Tctrl = D.dbl ? 0.5 * D.Tsw : D.Tsw;
    build_matrices();

    total = par[PP_T_END] / D.h;
    D.log_dec = (int)CEIL(total / (double)(LOG_MAX - 16));
    if (D.log_dec < 1) D.log_dec = 1;

    /* 첫 ISR 결과가 반영되기 전까지는 커패시터 전압과 같은 전압을 낸다 */
    v[0] = S.xa[1];
    v[1] = -0.5 * S.xa[1] + 0.5 * SQRT3_D * S.xb[1];
    v[2] = -0.5 * S.xa[1] - 0.5 * SQRT3_D * S.xb[1];
    vmax = v[0];  vmin = v[0];
    for (x = 1; x < 3; x++) { if (v[x] > vmax) vmax = v[x];  if (v[x] < vmin) vmin = v[x]; }
    v0 = -0.5 * (vmax + vmin);
    for (x = 0; x < 3; x++) {
        double d = 0.5 + (v[x] + v0) / par[PP_VDC];
        S.duty[x] = d < 0.0 ? 0.0 : (d > 1.0 ? 1.0 : d);
        io.cmp[x] = (uint16_t)(S.duty[x] * io.tbprd + 0.5);
    }

    adc_sample();
    return 0;
}

API(plant_advance) int plant_advance(void)
{
    /* 1) 직전에 반영된 듀티로 제어 주기 하나를 진행 */
    run_half();
    if (!D.dbl) run_half();

    /* 2) 로드 시점: 방금 ISR이 쓴 섀도 비교값이 이제부터 적용된다 */
    load_shadow();

    /* 3) 같은 순간 ADC 샘플 → 호스트가 ISR을 부른다 */
    adc_sample();
    return S.t < par[PP_T_END] ? 1 : 0;
}

API(plant_get) double plant_get(int id)
{
    switch (id) {
    case PG_TIME:   return S.t;
    case PG_T_CTRL: return D.Tctrl;
    case PG_F_SW:   return D.Tsw > 0.0 ? 1.0 / D.Tsw : 0.0;
    case PG_LG:     return D.Lg;
    case PG_RG:     return D.Rg;
    case PG_I_FS:   return D.Ifs;
    case PG_V_FS:   return D.Vfs;
    case PG_VDC_FS: return D.Vdcfs;
    case PG_E0:     return D.E0;
    case PG_I_PK:   return D.Ipk;
    case PG_LOG_N:  return (double)S.nlog;
    case PG_LOG_DT: return D.h * (double)D.log_dec;
    case PG_P_REF:  return cmd_p();
    case PG_Q_REF:  return cmd_q();
    case PG_BRK:    return (double)S.brk;
    case PG_F_RES:  return SQRT((1.0 / par[PP_L] + 1.0 / D.Lg) / D.Ceq) / (2.0 * PI_D);
    case PG_FG:     return S.wg / (2.0 * PI_D);
    case PG_C_EQ:   return D.Ceq;
    case PG_ZB:     return D.Zb;
    }
    if (id >= 0 && id < PP_COUNT) return par[id];
    return 0.0;
}
