/* 컴파일러 대조 시험: 같은 소스를 clang 과 MiniC 로 컴파일해 결과를 비트 단위로 비교한다.
 * 이름이 i_ 로 시작하면 (int, int) → int, f_ 로 시작하면 (float, float) → float. */
#include <math.h>
#include "dsp.h"

#define SQ(x) ((x) * (x))
#define MAX(a, b) ((a) > (b) ? (a) : (b))
#define N_ITEMS 8
#if defined(N_ITEMS) && N_ITEMS > 4
#define BIG 1
#else
#define BIG 0
#endif

typedef struct { float32 x, y; } Vec;
typedef struct { int16 a; Uint16 b; char c; unsigned char d; float32 f; Vec v; int32 arr[3]; } Mixed;
enum Color { RED, GREEN = 5, BLUE };

static int g_counter = 3;
static float32 g_table[4] = { 1.5f, -2.25f, 3.0f, 0.125f };
static Mixed g_mixed = { -7, 65530, -3, 250, 2.5f, { 1.0f, 2.0f }, { 10, 20, 30 } };
static const int g_primes[] = { 2, 3, 5, 7, 11, 13 };
static Uint16 g_u16 = 0xFFF0;
static double g_d = 1.0 / 3.0;
int g_zero;

/* ── 정수 ── */
int i_arith(int a, int b) { return a + b * 3 - (a ^ b) + (a & 0xFF) - (b | 1); }
int i_div(int a, int b) { if (b == 0) return -1; return a / b + a % b; }
int i_udiv(int a, int b) { unsigned int ua = (unsigned int)a, ub = (unsigned int)b; if (ub == 0) return 7; return (int)(ua / ub + ua % ub); }
int i_shift(int a, int b) { int s = b & 31; return (a << s) ^ (a >> s) ^ (int)((unsigned int)a >> s); }
int i_cmp(int a, int b) { return (a < b) + 2 * (a <= b) + 4 * (a > b) + 8 * (a >= b) + 16 * (a == b) + 32 * (a != b); }
int i_ucmp(int a, int b) { unsigned int x = a, y = b; return (x < y) + 2 * (x <= y) + 4 * (x > y) + 8 * (x >= y); }
int i_logic(int a, int b) { return (a && b) + 2 * (a || b) + 4 * !a + 8 * (!a && !b) + 16 * ((a > 0 && b / (a > 0 ? a : 1) > 2) || b == 7); }
int i_narrow(int a, int b) { char c = (char)a; unsigned char uc = (unsigned char)a; short s = (short)b; unsigned short us = (unsigned short)b; return c + uc * 3 + s * 5 + us * 7; }
int i_narrow_ops(int a, int b) { Uint16 u = (Uint16)a; int16 s = (int16)b; u += 40000; s -= 30000; u++; s--; u <<= 1; s >>= 1; return u + s; }
int i_incdec(int a, int b) { int x = a, y = b, r; r = x++ + ++y; r += x-- - --y; r += (x += 3) + (y -= 2); r += (x *= 2); r += (y /= (b == 0 ? 1 : 3)); r += (x %= 1000); r += (y <<= 2); r += (x |= 5); r += (y &= 0xFFFF); r += (x ^= y); return r + x + y; }
int i_ternary(int a, int b) { return a > b ? a - b : (a == b ? 100 : b - a); }
int i_comma(int a, int b) { int x; x = (a++, b++, a + b); return x; }
int i_loop(int a, int b) { int s = 0, i; for (i = 0; i < (a & 15); i++) { if (i == 3) continue; if (i == 11) break; s += i * b; } while (s > 1000) s /= 2; do { s += 1; } while (s < 5); return s; }
int i_nested(int a, int b) { int s = 0; for (int i = 0; i < 4; i++) for (int j = i; j < 4; j++) { if ((i + j + a) % 3 == 0) continue; s += i * j + b; } return s; }
int i_switch(int a, int b) { int r = 0; switch (a & 7) { case 0: r = 1; break; case 1: case 2: r = 2; case 3: r += 10; break; case 6: return b; default: r = -1; } return r + b; }
int i_switch2(int a, int b) { int r = b; for (int i = 0; i < 5; i++) { switch ((a + i) & 3) { case 0: continue; case 1: r += 1; break; case 2: r += 2; } if (r > 100) break; r *= 2; } return r; }
static int fib(int n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
int i_recurse(int a, int b) { return fib(a & 15) + b; }
int i_global(int a, int b) { g_counter += a; g_zero = g_zero + b; return g_counter + g_zero + g_primes[(unsigned int)a % 6] + g_u16; }
int i_static(int a, int b) { static int calls = 10; static int acc; calls++; acc += a - b; return calls * 1000 + acc; }
int i_sizeof(int a, int b) { return sizeof(Mixed) * 10000 + sizeof(Vec) * 100 + sizeof(g_primes) / sizeof(g_primes[0]) + sizeof(struct EPWM_REGS) + sizeof(a) + sizeof(char) + sizeof(double) + sizeof(int *) + (a - a) + (b - b); }
int i_enum(int a, int b) { enum Color c = (a & 1) ? GREEN : BLUE; return c * 10 + RED + BIG + N_ITEMS + MAX(a, b) + SQ(b & 7); }
int i_array(int a, int b) { int v[6] = { 1, 2, 3 }; int m[2][3] = { { 1, 2, 3 }, { 4, 5, 6 } }; int i, s = 0; v[5] = a; v[(unsigned int)b % 5] += 7; for (i = 0; i < 6; i++) s = s * 3 + v[i]; return s + m[1][2] * 100 + m[(unsigned int)a % 2][(unsigned int)b % 3]; }
static void swap(int *p, int *q) { int t = *p; *p = *q; *q = t; }
static int sum(const int *p, int n) { int s = 0; while (n-- > 0) s += *p++; return s; }
int i_pointer(int a, int b) { int x = a, y = b, arr[4]; int *p = arr; swap(&x, &y); *p++ = x; *p++ = y; *p = x - y; p[1] = 9; return sum(arr, 4) * 2 + (int)(p - arr) + (p > arr) + (&arr[3] - &arr[1]); }
int i_struct(int a, int b) { Mixed m = g_mixed; Mixed *p = &m; Vec w = { 3.0f, 4.0f }; m.arr[1] += a; p->a -= (int16)b; p->v = w; p->d += 10; m.c = (char)(m.c * 5); return m.a + m.b + m.c + m.d + (int)m.f + (int)(p->v.x * p->v.y) + m.arr[0] + p->arr[1] + m.arr[2] + (int)sizeof(m); }
static void fill(Mixed *m, int k) { int i; for (i = 0; i < 3; i++) m->arr[i] = k * (i + 1); m->v.x = (float32)k; m->v.y = m->v.x * 0.5f; }
int i_struct2(int a, int b) { Mixed m[2]; fill(&m[0], a); fill(m + 1, b); m[1] = m[0]; m[0].arr[2] = b; return m[0].arr[0] + m[0].arr[2] + m[1].arr[2] + (int)(m[1].v.y * 4.0f); }
int i_regs(int a, int b) { EPwm1Regs.TBPRD = (Uint16)a; EPwm2Regs.CMPA = (Uint16)(a * b); AdcaResultRegs.ADCRESULT4 = (Uint16)b; AdcaResultRegs.rsvd[3] = 77; return EPwm1Regs.TBPRD + EPwm2Regs.CMPA * 2 + AdcaResultRegs.ADCRESULT4 * 3 + AdcaResultRegs.rsvd[3]; }
int i_f2i(int a, int b) { float32 x = (float32)a * 0.37f; double d = (double)b * -1.9; return (int)x + (int)d + (Uint16)(x < 0 ? -x : x) + (int)(unsigned int)(d < 0 ? -d : d) + (int16)x; }
int i_bits(int a, int b) { unsigned int u = (unsigned int)a; u = ~u; u |= 0x80000000u; u >>= 3; u &= (unsigned int)b | 0xF0u; return (int)(u ^ 0x55AA55AAu) + (-a) + (+b) + ~b; }
int i_char(int a, int b) { const char *s = "Az\n\x41\\"; int r = 'A' + '\n' + '\\'; int i; for (i = 0; s[i]; i++) r = r * 31 + s[i]; return r + a - b; }
int i_ptrarith(int a, int b) { float32 *p = g_table; Vec vs[3]; Vec *q = vs; q += 2; q--; return (int)(*(p + ((unsigned int)a % 4)) * 8.0f) + (int)(q - vs) + (int)((char *)(q + 1) - (char *)vs) + b; }
int i_cast_cond(int a, int b) { float32 f = (float32)a; int *np = 0; return (f ? 1 : 0) + (!f ? 2 : 0) + (np ? 4 : 0) + ((a > 0) == (b > 0) ? 8 : 0) + (int)(f > 0.0f && b); }

/* ── 실수 ── */
float f_arith(float x, float y) { return x * y + x / (y * y + 1.0f) - 0.25f * x + (x - y) * (x + y); }
float f_mixed(float x, float y) { int n = 3; double d = x; return (float)(d * 1.1 + n) + y * 2 + n / 2 + x / 2 + 1 / 3 + 1.0f / 3; }
float f_const(float x, float y) { return x * 6.2831853f + y * 0.57735027f + 100.0e6f / (2.0f * (y * y + 5.0f)) + 1e-3f + .5f + 0x10 + 3.f; }
float f_assign(float x, float y) { float a = x; a += y; a -= 0.5f; a *= x; a /= (y * y + 2.0f); a++; --a; return a; }
float f_cmp(float x, float y) { return (float)((x < y) + 2 * (x <= y) + 4 * (x > y) + 8 * (x >= y) + 16 * (x == y) + 32 * (x != y) + 64 * (x && y) + 128 * (!x)); }
float f_math(float x, float y) { return sqrtf(x * x + y * y) + fabsf(x - y) + fminf(x, y) * 2.0f + fmaxf(x, y) * 3.0f + floorf(x * 3.7f) + ceilf(y * 1.3f); }
float f_trig(float x, float y) { return sinf(x) * cosf(y) + atan2f(y, x + 0.001f); }
float f_double(float x, float y) { double a = x, b = y; double r = sqrt(a * a + b * b) + fabs(a) + sin(a) * cos(b) + g_d; return (float)r; }
float f_table(float x, float y) { float s = 0.0f; int i; for (i = 0; i < 4; i++) s += g_table[i] * (i & 1 ? x : y); g_table[2] = s * 0.001f + 3.0f; return s; }
float f_vec(float x, float y) { Vec a = { x, y }, b; Vec *p = &b; b.x = a.y * 2.0f; p->y = a.x - 1.0f; a = b; return a.x * 10.0f + a.y + g_mixed.f + g_mixed.v.y; }
float f_ternary(float x, float y) { float m = x > y ? x : y; int k = x > 0 ? 2 : 3; return m * k + (y < 0 ? -y : y) + (x ? 1.5f : 2.5f); }
typedef struct { float32 kp, ki, integ; } PI2;
static PI2 g_pi = { 2.0f, 30.0f, 0.0f };
static float32 pi2(PI2 *p, float32 e, float32 Ts, Uint16 sat) { if (!sat || e * p->integ < 0.0f) p->integ += p->ki * e * Ts; return p->kp * e + p->integ; }
float f_pi(float x, float y) { float r = 0.0f; int i; for (i = 0; i < 20; i++) r += pi2(&g_pi, x - r * 0.1f, 1e-4f, (Uint16)(i % 3 == 0)); return r + y; }
float f_div(float x, float y) { float vdc = y * y + 300.0f; float E0 = x * x + 100.0f; return 0.5f + (x + y) / vdc + x / (1.5f * E0) + (2.0f * x + y) * 0.33333333f; }
float f_conv(float x, float y) { Uint16 u = (Uint16)(x * 100.0f + 20000.0f); int16 s = (int16)(y * 50.0f); unsigned int w = (unsigned int)(x * x * 1000.0f); return (float)u + (float)s * 0.5f + (float)w + (float)(u + s) + ((float32)u - 2048.0f) * 1.3183594f; }
float f_wrap(float x, float y) { float th = x * 2.0f; int i; for (i = 0; i < 50; i++) { th += y * 0.1f + 0.3f; if (th >= 6.2831853f) th -= 6.2831853f; if (th < 0.0f) th += 6.2831853f; } return th; }
