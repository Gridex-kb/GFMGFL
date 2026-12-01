/* WebAssembly(-nostdlib) 빌드용 최소 math.h. sinf·cosf 는 자바스크립트에서 가져온다. */
#ifndef SIM_MATH_H
#define SIM_MATH_H
float sinf(float);
float cosf(float);
float atan2f(float, float);
static inline float sqrtf(float x) { return __builtin_sqrtf(x); }
static inline float fabsf(float x) { return __builtin_fabsf(x); }
static inline float floorf(float x) { return __builtin_floorf(x); }
static inline float ceilf(float x) { return __builtin_ceilf(x); }
static inline float fminf(float a, float b) { return a < b ? a : b; }
static inline float fmaxf(float a, float b) { return a > b ? a : b; }
double sin(double);
double cos(double);
static inline double sqrt(double x) { return __builtin_sqrt(x); }
static inline double fabs(double x) { return __builtin_fabs(x); }
#endif
