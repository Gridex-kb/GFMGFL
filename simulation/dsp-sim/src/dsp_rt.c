/* dsp_rt.c ─ 레지스터 실체와 시뮬레이터 접속점. 모든 제어기에 함께 링크된다. */
#include "dsp.h"

volatile struct EPWM_REGS EPwm1Regs;
volatile struct EPWM_REGS EPwm2Regs;
volatile struct EPWM_REGS EPwm3Regs;
volatile struct ADC_RESULT_REGS AdcaResultRegs;
struct SYS_PARAM Sys;
struct CMD Cmd;
struct MON Mon;

/* 시뮬레이터(호스트)가 레지스터 주소를 얻는 창구 */
void *dsp_io(int which)
{
    switch (which) {
    case 0: return (void *)&AdcaResultRegs;
    case 1: return (void *)&EPwm1Regs;
    case 2: return (void *)&EPwm2Regs;
    case 3: return (void *)&EPwm3Regs;
    case 4: return (void *)&Sys;
    case 5: return (void *)&Cmd;
    case 6: return (void *)&Mon;
    }
    return (void *)0;
}
