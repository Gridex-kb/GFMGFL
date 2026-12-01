/* clang 기준 빌드에 필요한 레지스터 실체와 수학 함수 (MiniC 쪽은 dsp_rt.c 와 내장 함수를 쓴다) */
#include "dsp.h"
volatile struct EPWM_REGS EPwm1Regs, EPwm2Regs, EPwm3Regs;
volatile struct ADC_RESULT_REGS AdcaResultRegs;
