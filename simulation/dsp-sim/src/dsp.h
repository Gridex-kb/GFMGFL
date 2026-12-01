/* dsp.h ─ DSP 주변장치 레지스터와 시뮬레이터 인터페이스 (TI C2000 관례를 흉내 낸 것)
 *
 * 제어 코드는 이 헤더에 선언된 레지스터로만 바깥과 통신한다.
 *   플랜트 → DSP : AdcaResultRegs   (ADC 변환 결과, 12비트 카운트)
 *   상위   → DSP : Sys, Cmd         (설비 상수, 운전 지령)
 *   DSP → 플랜트 : EPwm1/2/3Regs    (캐리어 주기, 비교값)
 *   DSP → 스코프 : Mon              (관측용 내부 변수)
 */
#ifndef DSP_H
#define DSP_H

typedef unsigned short Uint16;
typedef short          int16;
typedef unsigned int   Uint32;
typedef int            int32;
typedef float          float32;

#define __interrupt                 /* 실기에서는 인터럽트 서비스 루틴 지정자 */

/* ── ePWM: 업다운 카운트, 중앙 정렬 ───────────────────────────── */
#define TBCLK_HZ        100.0e6f    /* 타임베이스 클럭 */
#define ET_CTR_ZERO     1           /* 카운터 = 0(캐리어 골)에서 ADC 시작 + 인터럽트 */
#define ET_CTR_ZEROPRD  3           /* 골과 정점 모두 (더블 업데이트) */

struct EPWM_REGS {
    Uint16 TBPRD;                   /* 주기: f_sw = TBCLK / (2·TBPRD) */
    Uint16 CMPA;                    /* 비교값(섀도). 듀티 = CMPA / TBPRD. 다음 로드 시점에 반영 */
    Uint16 ETSEL;                   /* 샘플·인터럽트 시점 선택 */
    Uint16 ETCLR;                   /* 1을 쓰면 인터럽트 플래그 클리어 */
};
extern volatile struct EPWM_REGS EPwm1Regs;   /* a상 */
extern volatile struct EPWM_REGS EPwm2Regs;   /* b상 */
extern volatile struct EPWM_REGS EPwm3Regs;   /* c상 */

/* ── ADC: 0…4095 카운트. 양극성 신호는 2048이 0 ─────────────── */
#define ADC_ZERO   2048.0f
#define ADC_HALF   2048.0f
#define ADC_FULL   4096.0f

struct ADC_RESULT_REGS {
    Uint16 ADCRESULT0;              /* i1 a상 : L과 커패시터 분기 사이 (컨버터 측) */
    Uint16 ADCRESULT1;              /* i1 b상 */
    Uint16 ADCRESULT2;              /* i2 a상 : 커패시터 분기 뒤 (출력 측) */
    Uint16 ADCRESULT3;              /* i2 b상 */
    Uint16 ADCRESULT4;              /* v_C 선간 ab : LC 출력 버스 */
    Uint16 ADCRESULT5;              /* v_C 선간 bc */
    Uint16 ADCRESULT6;              /* v_grid 선간 ab : 차단기 계통 측 */
    Uint16 ADCRESULT7;              /* v_grid 선간 bc */
    Uint16 ADCRESULT8;              /* Vdc : DC 링크 (단극성, 0이 0 V) */
    Uint16 rsvd[7];
};
extern volatile struct ADC_RESULT_REGS AdcaResultRegs;

/* ── 설비 상수: 시뮬레이터가 ctrl_init() 전에 채운다 (실기에서는 #define 이나 파라미터 테이블) ── */
struct SYS_PARAM {
    float32 S_rated;                /* 정격 용량 [VA] */
    float32 V_ll;                   /* 정격 선간전압 [V rms] */
    float32 f_nom;                  /* 정격 주파수 [Hz] */
    float32 L;                      /* 필터 인덕턴스 [H/상] */
    float32 C_eq;                   /* 필터 커패시턴스, Y 등가 [F/상] = Δ 분기값 × 3 */
    float32 f_sw;                   /* 스위칭 주파수 [Hz] */
    float32 I_fs;                   /* 전류 센서 풀스케일 [A] : 카운트 0…4095 ↔ −I_fs…+I_fs */
    float32 V_fs;                   /* 교류 전압 센서 풀스케일 [V] */
    float32 Vdc_fs;                 /* 직류 전압 센서 풀스케일 [V] : 0…4095 ↔ 0…Vdc_fs */
    float32 I_max_pu;               /* 전류 지령 상한 [정격 피크 대비] */
    Uint16  double_update;          /* 1: 캐리어 한 주기에 두 번 샘플·갱신 */
    Uint16  rsvd;
};
extern struct SYS_PARAM Sys;

/* ── 운전 지령: 매 인터럽트 전에 갱신된다 (실기에서는 통신으로 받는 값) ── */
struct CMD {
    float32 P_ref;                  /* 유효전력 지령 [W] */
    float32 Q_ref;                  /* 무효전력 지령 [var], Q > 0 = 지상 무효전력 공급 */
    Uint16  run;
    Uint16  rsvd;
};
extern struct CMD Cmd;

/* ── 관측 변수: 스코프와 인터페이스 패널에 표시된다 ── */
struct MON {
    float32 theta;                  /* 제어 기준 각도 [rad] */
    float32 freq;                   /* 제어 기준 주파수 [Hz] */
    float32 P;                      /* 계산한 유효전력 [W] */
    float32 Q;                      /* 계산한 무효전력 [var] */
    float32 vd, vq;                 /* v_C dq [V] */
    float32 id, iq;                 /* i1 dq [A] */
    float32 id_ref, iq_ref;         /* i1 지령 dq [A] */
    float32 E;                      /* 내부 전압 지령 크기 [V] (GFM) */
    float32 lim;                    /* 1 = 전류 제한 중, 2 = 전압(변조) 포화, 3 = 둘 다 */
    float32 user[4];                /* 자유롭게 쓰는 채널 */
};
extern struct MON Mon;

void ctrl_init(void);
__interrupt void epwm1_isr(void);

#endif
