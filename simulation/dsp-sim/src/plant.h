/* plant.h ─ 전력회로·PWM·ADC 모델의 바깥 인터페이스 */
#ifndef PLANT_H
#define PLANT_H

#include <stdint.h>

/* plant_set() 으로 넣는 값 */
enum {
    PP_S_RATED = 0,     /* 정격 용량 [VA] */
    PP_V_LL,            /* 정격 선간전압 [V rms] */
    PP_F_NOM,           /* 정격 주파수 [Hz] */
    PP_VDC,             /* DC 링크 전압 [V] */
    PP_L,               /* 필터 인덕턴스 [H/상] */
    PP_RL,              /* 인덕터 저항 [Ω/상] */
    PP_C_DELTA,         /* 필터 커패시터, Δ 한 분기 [F] */
    PP_SCR,             /* 단락비 */
    PP_XR,              /* 계통 X/R */
    PP_VG_PU,           /* 계통 전압 [pu] */
    PP_F_GRID,          /* 계통 주파수 [Hz] */
    PP_LOAD_PU,         /* 국부 부하 [pu], 차단기 개방 시나리오에서만 연결 */
    PP_T_END,           /* 모의 시간 [s] */
    PP_T_EV,            /* 외란 시각 [s] */
    PP_SCENARIO,        /* SC_* */
    PP_P0_PU,           /* 초기 유효전력 지령 [pu] */
    PP_P1_PU,           /* P 계단 뒤 지령 [pu] */
    PP_Q1_PU,           /* Q 계단 뒤 지령 [pu] */
    PP_DF_HZ,           /* 계통 주파수 계단 [Hz] */
    PP_DPH_DEG,         /* 계통 위상 점프 [도] */
    PP_SAG_PU,          /* 전압 강하 중 계통 전압 [pu] */
    PP_SAG_S,           /* 전압 강하 지속 시간 [s] */
    PP_DEADTIME,        /* 데드타임 [s] */
    PP_F_SW,            /* 스위칭 주파수 지령 [Hz] (Sys.f_sw 로 전달) */
    PP_DOUBLE_UPDATE,   /* 0: 스위칭 주기마다 1회, 1: 2회 */
    PP_I_MAX_PU,        /* 전류 지령 상한 [pu] */
    PP_COUNT
};

/* 외란 시나리오 */
enum { SC_NONE = 0, SC_PSTEP, SC_FSTEP, SC_PHASE, SC_SAG, SC_ISLAND, SC_QSTEP };

/* plant_get() 으로 읽는 값 */
enum {
    PG_TIME = 100,      /* 현재 시각 [s] */
    PG_T_CTRL,          /* 제어 주기 [s] */
    PG_F_SW,            /* TBPRD로 정해진 실제 스위칭 주파수 [Hz] */
    PG_LG, PG_RG,       /* 계통 임피던스 [H], [Ω] */
    PG_I_FS, PG_V_FS, PG_VDC_FS,    /* 센서 풀스케일 */
    PG_E0,              /* 정격 상전압 피크 [V] */
    PG_I_PK,            /* 정격 전류 피크 [A] */
    PG_LOG_N,           /* 고속 로그 샘플 수 */
    PG_LOG_DT,          /* 고속 로그 간격 [s] */
    PG_P_REF, PG_Q_REF, /* 현재 지령 [W], [var] */
    PG_BRK,             /* 차단기 상태 (1 = 투입) */
    PG_F_RES,           /* 계통 연결 시 LC 공진 주파수 [Hz] */
    PG_FG,              /* 현재 계통 주파수 [Hz] */
    PG_C_EQ,            /* Y 등가 커패시턴스 [F] */
    PG_ZB,              /* 기준 임피던스 [Ω] */
    PG_EMT_DT,          /* 전기회로 연산 주기 [s] */
    PG_CAP_N,           /* 스코프 캡처 샘플 수 */
    PG_CAP_DT           /* 스코프 캡처 간격 [s] */
};

/* 고속 로그 채널 (모두 αβ, 진폭 불변) */
enum {
    LOG_I1_AL = 0, LOG_I1_BE,   /* 인버터 전류 */
    LOG_VC_AL, LOG_VC_BE,       /* 출력 버스 전압 */
    LOG_I2_AL, LOG_I2_BE,       /* 출력 전류 */
    LOG_VG_AL, LOG_VG_BE,       /* 계통 전원 전압 */
    LOG_VI_AL, LOG_VI_BE,       /* 인버터 출력 전압 (스위칭) */
    LOG_CH
};
#define LOG_MAX 400000

/* 스코프 캡처: 전기회로 연산 CAP_DEC 스텝에 한 번, 회로의 실제 값을 남긴다.
 * 화면의 오실로스코프는 이것을 다시 2배씩 건너뛰어 16…1024스텝에 한 번으로 본다. */
enum { CAP_I1_AL = 0, CAP_I1_BE, CAP_VC_AL, CAP_VC_BE, CAP_I2_AL, CAP_I2_BE, CAP_CH };
#define CAP_DEC 16
#define CAP_MAX 131072

/* 제어기와 주고받는 레지스터 사본 */
struct PLANT_IO {
    uint16_t adc[16];           /* 플랜트 → DSP : ADCRESULT0… */
    uint16_t tbprd;             /* DSP → 플랜트 */
    uint16_t etsel;
    uint16_t cmp[3];            /* 섀도 비교값 (a, b, c) */
    uint16_t rsvd[3];
};

void    plant_set(int id, double v);
double  plant_get(int id);
void    plant_reset(void);      /* 파라미터 반영, 초기 상태 */
int     plant_start(void);      /* TBPRD·ETSEL 반영, t = 0 샘플. 0이 아니면 오류 */
int     plant_advance(void);    /* 제어 주기 하나 진행 후 ADC 샘플. 끝나면 0 */
struct PLANT_IO *plant_io(void);
float  *plant_log(int ch);
float  *plant_cap(int ch);

#endif
