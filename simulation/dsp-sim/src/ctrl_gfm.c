/* ctrl_gfm.c ─ 계통형성(GFM) 제어: 스스로 만든 각도와 크기로 전압을 세운다
 *
 * 각도의 출처 : droop 주파수의 적분 (PLL 없음)
 * 외부 루프   : P–ω · Q–E droop → 가상 임피던스 → 전압 루프 → 인덕터 전류 지령 i1*
 * 내부 루프   : i1 전류제어 (GFL과 같은 코드)
 */
#include "ctrl_lib.h"

/* ── 튜닝 상수 ── */
#define MP_PCT        1.0f      /* P–ω droop: 정격 P에서 주파수 변화 [%] */
#define NQ_PCT        5.0f      /* Q–E droop: 정격 Q에서 전압 변화 [%] */
#define F_PQ_LPF_HZ   8.0f      /* P·Q 계산값 저역통과 (droop 응답 속도를 정한다) */
#define RV_PU         0.02f     /* 가상 저항 [pu] */
#define XV_PU         0.20f     /* 가상 리액턴스 [pu] */
#define K_FF_I2       0.8f      /* 전압 루프의 i2 전향보상 비율 (1.0은 지연 때문에 불안정) */
#define F_VC_HZ     250.0f      /* 전압 루프 비례 이득: kp = C·2π·F_VC */
#define F_VI_HZ     300.0f      /* 전압 루프 적분 꺾임 주파수: ki = kp·2π·F_VI */
#define F_CC_MAX_HZ 600.0f      /* 전류 루프 대역 상한 */

/* ── 제어 상태 ── */
static float32 Ts;                      /* 제어 주기 [s] */
static float32 kI, kV, kVdc;            /* ADC 카운트 → A, V */
static float32 w0, E0, L, Ceq, I_max;
static float32 theta, omega, E;         /* 내부 각도, 각주파수, 전압 크기 */
static float32 mp, nq, Rv, Lv;
static float32 P_f, Q_f, a_pq;
static PI_t    pi_vd, pi_vq, pi_id, pi_iq;
static Uint16  i_lim, v_lim;

void ctrl_init(void)
{
    /* PWM: 업다운 카운트, f_sw = TBCLK / (2·TBPRD) */
    Uint16 prd = (Uint16)(TBCLK_HZ / (2.0f * Sys.f_sw) + 0.5f);
    EPwm1Regs.TBPRD = prd;
    EPwm2Regs.TBPRD = prd;
    EPwm3Regs.TBPRD = prd;
    EPwm1Regs.ETSEL = Sys.double_update ? ET_CTR_ZEROPRD : ET_CTR_ZERO;
    Ts = (Sys.double_update ? 0.5f : 1.0f) / Sys.f_sw;

    /* 센서 스케일 */
    kI   = Sys.I_fs / ADC_HALF;
    kV   = Sys.V_fs / ADC_HALF;
    kVdc = Sys.Vdc_fs / ADC_FULL;

    /* 기준량 */
    w0    = TWO_PI * Sys.f_nom;
    E0    = Sys.V_ll * 0.81649658f;                                 /* 정격 상전압 피크 = V_ll·√(2/3) */
    L     = Sys.L;
    Ceq   = Sys.C_eq;
    I_max = Sys.I_max_pu * 1.41421356f * Sys.S_rated / (1.7320508f * Sys.V_ll);

    /* droop 과 가상 임피던스 */
    float32 Zb = Sys.V_ll * Sys.V_ll / Sys.S_rated;
    mp = MP_PCT * 0.01f * w0 / Sys.S_rated;
    nq = NQ_PCT * 0.01f * E0 / Sys.S_rated;
    Rv = RV_PU * Zb;
    Lv = XV_PU * Zb / w0;                                           /* 물리 인덕터 L 과는 별개 */
    a_pq = TWO_PI * F_PQ_LPF_HZ * Ts / (1.0f + TWO_PI * F_PQ_LPF_HZ * Ts);

    /* 전압 루프 */
    float32 wv = TWO_PI * F_VC_HZ;
    pi_vd.kp = Ceq * wv;   pi_vd.ki = pi_vd.kp * TWO_PI * F_VI_HZ;   pi_vd.integ = 0.0f;
    pi_vq.kp = pi_vd.kp;   pi_vq.ki = pi_vd.ki;               pi_vq.integ = 0.0f;

    /* 전류 루프: 대역 = 제어 주파수의 1/20, 상한 F_CC_MAX_HZ */
    float32 wc = TWO_PI * fminf(0.05f / Ts, F_CC_MAX_HZ);
    pi_id.kp = L * wc;   pi_id.ki = pi_id.kp * wc * 0.125f;   pi_id.integ = 0.0f;
    pi_iq.kp = pi_id.kp; pi_iq.ki = pi_id.ki;                 pi_iq.integ = 0.0f;

    theta = 0.0f;   omega = w0;   E = E0;
    P_f = 0.0f;     Q_f = 0.0f;
    i_lim = 0;      v_lim = 0;
}

__interrupt void epwm1_isr(void)
{
    /* [1] ADC 결과 → 물리량 */
    float32 i1a = ((float32)AdcaResultRegs.ADCRESULT0 - ADC_ZERO) * kI;     /* i1 a상: 전류 루프 피드백 */
    float32 i1b = ((float32)AdcaResultRegs.ADCRESULT1 - ADC_ZERO) * kI;     /* i1 b상: 전류 루프 피드백 */
    float32 i2a = ((float32)AdcaResultRegs.ADCRESULT2 - ADC_ZERO) * kI;     /* i2 a상: P·Q, 가상 임피던스, 전향보상 */
    float32 i2b = ((float32)AdcaResultRegs.ADCRESULT3 - ADC_ZERO) * kI;     /* i2 b상: P·Q, 가상 임피던스, 전향보상 */
    float32 vab = ((float32)AdcaResultRegs.ADCRESULT4 - ADC_ZERO) * kV;     /* v_C ab: 전압 루프 피드백, P·Q */
    float32 vbc = ((float32)AdcaResultRegs.ADCRESULT5 - ADC_ZERO) * kV;     /* v_C bc: 전압 루프 피드백, P·Q */
    float32 vdc = (float32)AdcaResultRegs.ADCRESULT8 * kVdc;                /* Vdc: 듀티 정규화, 전압 한계 */

    /* [2] Clarke: 3선식이므로 전류 2상, 선간전압 2개로 αβ를 만든다 */
    float32 i1al = i1a;
    float32 i1be = (i1a + 2.0f * i1b) * INV_SQRT3;
    float32 i2al = i2a;
    float32 i2be = (i2a + 2.0f * i2b) * INV_SQRT3;
    float32 val  = (2.0f * vab + vbc) * ONE_THIRD;
    float32 vbe  = vbc * INV_SQRT3;

    /* [3] 각도: 측정에서 얻지 않는다. 지난 주기에 droop 주파수를 적분해 둔 내부 각도를 쓴다 */
    float32 c = cosf(theta);
    float32 s = sinf(theta);

    /* [4] Park: 전압·전류를 내부 각도로 dq 변환 */
    float32 vd  =  val * c + vbe * s;
    float32 vq  = -val * s + vbe * c;
    float32 i1d =  i1al * c + i1be * s;
    float32 i1q = -i1al * s + i1be * c;
    float32 i2d =  i2al * c + i2be * s;
    float32 i2q = -i2al * s + i2be * c;

    /* [5] 출력 P·Q: 커패시터 분기 뒤의 전류 i2 로 계산 */
    float32 P = 1.5f * (vd * i2d + vq * i2q);
    float32 Q = 1.5f * (vq * i2d - vd * i2q);
    P_f += a_pq * (P - P_f);
    Q_f += a_pq * (Q - Q_f);

    /* [6] 외부 루프: droop → 가상 임피던스 → 전압 루프 → 인덕터 전류 지령 i1*
     *     (a) P가 지령보다 크면 주파수를 낮추고, Q가 크면 전압을 낮춘다 */
    omega = w0 + mp * (Cmd.P_ref - P_f);
    E     = E0 + nq * (Cmd.Q_ref - Q_f);
    /*     (b) 가상 임피던스: 출력 전류 i2 에 비례하는 전압강하를 지령에서 뺀다 */
    float32 dvd = Rv * i2d - omega * Lv * i2q;
    float32 dvq = Rv * i2q + omega * Lv * i2d;
    float32 vd_ref = E - dvd;
    float32 vq_ref = -dvq;
    /*     (c) 전압 루프: v_C 피드백 + i2 전향보상 + ωC 비간섭 */
    float32 i1d_ref = K_FF_I2 * i2d - omega * Ceq * vq + pi_run(&pi_vd, vd_ref - vd, Ts, i_lim);
    float32 i1q_ref = K_FF_I2 * i2q + omega * Ceq * vd + pi_run(&pi_vq, vq_ref - vq, Ts, i_lim);

    /* [7] 전류 지령 제한: 크기를 I_max 원 안으로 */
    float32 imag = sqrtf(i1d_ref * i1d_ref + i1q_ref * i1q_ref);
    if (imag > I_max) {
        i1d_ref *= I_max / imag;
        i1q_ref *= I_max / imag;
        i_lim = 1;
    } else {
        i_lim = 0;
    }

    /* [8] 전류 루프: i1 피드백 + v_C 전향보상 + ωL 비간섭 */
    float32 ud = vd - omega * L * i1q + pi_run(&pi_id, i1d_ref - i1d, Ts, v_lim);
    float32 uq = vq + omega * L * i1d + pi_run(&pi_iq, i1q_ref - i1q, Ts, v_lim);
    float32 umax = 0.95f * vdc * INV_SQRT3;                                 /* 선형 변조 한계 */
    float32 umag = sqrtf(ud * ud + uq * uq);
    if (umag > umax) {
        ud *= umax / umag;
        uq *= umax / umag;
        v_lim = 1;
    } else {
        v_lim = 0;
    }

    /* [9] 역 Park + 지연 보상: 이 전압은 1.5 주기 뒤에 인가되므로 각도를 그만큼 앞당긴다 */
    float32 thc = theta + 1.5f * omega * Ts;
    float32 cc = cosf(thc);
    float32 sc = sinf(thc);
    float32 ual = ud * cc - uq * sc;
    float32 ube = ud * sc + uq * cc;

    /* [10] 변조: 3상 전압 + 영상분 주입(min-max) → 듀티 */
    float32 ua = ual;
    float32 ub = -0.5f * ual + SQRT3_2 * ube;
    float32 uc = -0.5f * ual - SQRT3_2 * ube;
    float32 u0 = -0.5f * (fmaxf(ua, fmaxf(ub, uc)) + fminf(ua, fminf(ub, uc)));
    float32 da = clamp01(0.5f + (ua + u0) / vdc);
    float32 db = clamp01(0.5f + (ub + u0) / vdc);
    float32 dc = clamp01(0.5f + (uc + u0) / vdc);

    /* [11] 비교 레지스터 기록: 섀도에 쓰고, 다음 캐리어 골(정점)에서 반영된다 */
    float32 prd = (float32)EPwm1Regs.TBPRD;
    EPwm1Regs.CMPA = (Uint16)(da * prd + 0.5f);
    EPwm2Regs.CMPA = (Uint16)(db * prd + 0.5f);
    EPwm3Regs.CMPA = (Uint16)(dc * prd + 0.5f);

    /* ── 마무리: 다음 주기 각도(droop 주파수 적분), 관측 변수 ── */
    theta = wrap_2pi(theta + omega * Ts);

    Mon.theta = theta;      Mon.freq = omega / TWO_PI;
    Mon.P = P_f;            Mon.Q = Q_f;
    Mon.vd = vd;            Mon.vq = vq;
    Mon.id = i1d;           Mon.iq = i1q;
    Mon.id_ref = i1d_ref;   Mon.iq_ref = i1q_ref;
    Mon.E = E;              Mon.lim = (float32)(i_lim + 2 * v_lim);

    EPwm1Regs.ETCLR = 1;                                                    /* 인터럽트 플래그 클리어 */
}
