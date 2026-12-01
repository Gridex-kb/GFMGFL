/* ctrl_lib.h ─ GFL·GFM이 함께 쓰는 작은 부품 */
#ifndef CTRL_LIB_H
#define CTRL_LIB_H

#include <math.h>
#include "dsp.h"

#define TWO_PI      6.2831853f
#define INV_SQRT3   0.57735027f
#define SQRT3_2     0.8660254f
#define ONE_THIRD   0.33333333f

typedef struct {
    float32 kp;
    float32 ki;
    float32 integ;
} PI_t;

/* PI 한 스텝.
 * sat = 1 은 "이 PI의 출력이 뒤에서 제한에 걸렸다"는 뜻이다.
 * 그때는 오차가 적분값을 더 키우는 방향일 때만 적분을 멈춘다.
 * 방향을 보지 않고 무조건 멈추면 제한에서 빠져나오지 못하는 경우가 생긴다. */
static inline float32 pi_run(PI_t *p, float32 err, float32 Ts, Uint16 sat)
{
    if (!sat || err * p->integ < 0.0f)
        p->integ += p->ki * err * Ts;
    return p->kp * err + p->integ;
}

static inline float32 wrap_2pi(float32 th)
{
    if (th >= TWO_PI) th -= TWO_PI;
    if (th < 0.0f)    th += TWO_PI;
    return th;
}

static inline float32 clamp01(float32 x)
{
    if (x < 0.0f) return 0.0f;
    if (x > 1.0f) return 1.0f;
    return x;
}

#endif
