/* ctrl_user.c ─ 사용자 제어기 출발점: PLL + dq 전류제어만 있는 가장 작은 골격
 *
 * 고쳐서 바로 실행해 볼 수 있다. 지켜야 할 약속은 두 가지다.
 *   ctrl_init()  : 시작할 때 한 번 불린다. EPwm1Regs.TBPRD 와 ETSEL 을 반드시 설정한다.
 *   epwm1_isr()  : ADC 샘플마다 불린다. AdcaResultRegs 를 읽고 EPwmXRegs.CMPA 를 쓴다.
 * Mon 에 쓴 값은 스코프와 인터페이스 패널에 나타난다.
 */
#include "ctrl_lib.h"

#define F_PLL_HZ    20.0f       /* PLL 대역 */
#define F_CC_HZ    500.0f       /* 전류 루프 대역 */

static float32 Ts, kI, kV, kVdc;
static float32 w0, E0, L, I_max;
static float32 theta, omega;
static PI_t    pll, pi_id, pi_iq;

void ctrl_init(void)
{
    Uint16 prd = (Uint16)(TBCLK_HZ / (2.0f * Sys.f_sw) + 0.5f);
    EPwm1Regs.TBPRD = prd;
    EPwm2Regs.TBPRD = prd;
    EPwm3Regs.TBPRD = prd;
    EPwm1Regs.ETSEL = Sys.double_update ? ET_CTR_ZEROPRD : ET_CTR_ZERO;
    Ts = (Sys.double_update ? 0.5f : 1.0f) / Sys.f_sw;

    kI   = Sys.I_fs / ADC_HALF;
    kV   = Sys.V_fs / ADC_HALF;
    kVdc = Sys.Vdc_fs / ADC_FULL;

    w0    = TWO_PI * Sys.f_nom;
    E0    = Sys.V_ll * 0.81649658f;
    L     = Sys.L;
    I_max = Sys.I_max_pu * 1.41421356f * Sys.S_rated / (1.7320508f * Sys.V_ll);

    float32 wn = TWO_PI * F_PLL_HZ;
    pll.kp = 1.414f * wn;   pll.ki = wn * wn;   pll.integ = 0.0f;

    float32 wc = TWO_PI * F_CC_HZ;
    pi_id.kp = L * wc;   pi_id.ki = pi_id.kp * wc * 0.125f;   pi_id.integ = 0.0f;
    pi_iq.kp = pi_id.kp; pi_iq.ki = pi_id.ki;                 pi_iq.integ = 0.0f;

    theta = 0.0f;   omega = w0;
}

__interrupt void epwm1_isr(void)
{
    /* [1] ADC 결과 → 물리량 */
    float32 i1a = ((float32)AdcaResultRegs.ADCRESULT0 - ADC_ZERO) * kI;     /* i1 a상: 전류 루프 피드백 */
    float32 i1b = ((float32)AdcaResultRegs.ADCRESULT1 - ADC_ZERO) * kI;     /* i1 b상: 전류 루프 피드백 */
    float32 vab = ((float32)AdcaResultRegs.ADCRESULT4 - ADC_ZERO) * kV;     /* v_C ab: PLL 입력, 전향보상 */
    float32 vbc = ((float32)AdcaResultRegs.ADCRESULT5 - ADC_ZERO) * kV;     /* v_C bc: PLL 입력, 전향보상 */
    float32 vdc = (float32)AdcaResultRegs.ADCRESULT8 * kVdc;                /* Vdc: 듀티 정규화 */

    /* [2] Clarke */
    float32 i1al = i1a;
    float32 i1be = (i1a + 2.0f * i1b) * INV_SQRT3;
    float32 val  = (2.0f * vab + vbc) * ONE_THIRD;
    float32 vbe  = vbc * INV_SQRT3;

    /* [3] 각도: PLL */
    float32 c = cosf(theta);
    float32 s = sinf(theta);
    float32 vd =  val * c + vbe * s;
    float32 vq = -val * s + vbe * c;
    omega = w0 + pi_run(&pll, vq / E0, Ts, 0);

    /* [4] Park */
    float32 i1d =  i1al * c + i1be * s;
    float32 i1q = -i1al * s + i1be * c;

    /* [6] 전류 지령: 외부 루프 없이 P·Q 지령을 전압으로 나눠 바로 만든다 */
    float32 i1d_ref =  Cmd.P_ref / (1.5f * E0);
    float32 i1q_ref = -Cmd.Q_ref / (1.5f * E0);

    /* [7] 전류 지령 제한 */
    float32 imag = sqrtf(i1d_ref * i1d_ref + i1q_ref * i1q_ref);
    if (imag > I_max) {
        i1d_ref *= I_max / imag;
        i1q_ref *= I_max / imag;
    }

    /* [8] 전류 루프 */
    float32 ud = vd - omega * L * i1q + pi_run(&pi_id, i1d_ref - i1d, Ts, 0);
    float32 uq = vq + omega * L * i1d + pi_run(&pi_iq, i1q_ref - i1q, Ts, 0);

    /* [9] 역 Park + 지연 보상 */
    float32 thc = theta + 1.5f * omega * Ts;
    float32 ual = ud * cosf(thc) - uq * sinf(thc);
    float32 ube = ud * sinf(thc) + uq * cosf(thc);

    /* [10] 변조 */
    float32 ua = ual;
    float32 ub = -0.5f * ual + SQRT3_2 * ube;
    float32 uc = -0.5f * ual - SQRT3_2 * ube;
    float32 u0 = -0.5f * (fmaxf(ua, fmaxf(ub, uc)) + fminf(ua, fminf(ub, uc)));
    float32 da = clamp01(0.5f + (ua + u0) / vdc);
    float32 db = clamp01(0.5f + (ub + u0) / vdc);
    float32 dc = clamp01(0.5f + (uc + u0) / vdc);

    /* [11] 비교 레지스터 기록 */
    float32 prd = (float32)EPwm1Regs.TBPRD;
    EPwm1Regs.CMPA = (Uint16)(da * prd + 0.5f);
    EPwm2Regs.CMPA = (Uint16)(db * prd + 0.5f);
    EPwm3Regs.CMPA = (Uint16)(dc * prd + 0.5f);

    /* ── 마무리: 다음 주기 각도, 관측 변수 ── */
    theta = wrap_2pi(theta + omega * Ts);

    Mon.theta = theta;      Mon.freq = (w0 + pll.integ) / TWO_PI;
    Mon.P = 1.5f * (vd * i1d + vq * i1q);
    Mon.Q = 1.5f * (vq * i1d - vd * i1q);
    Mon.vd = vd;            Mon.vq = vq;
    Mon.id = i1d;           Mon.iq = i1q;
    Mon.id_ref = i1d_ref;   Mon.iq_ref = i1q_ref;
    Mon.user[0] = da;                                                       /* 예: a상 듀티 */

    EPwm1Regs.ETCLR = 1;
}
