/* native_main.c ─ PC에서 플랜트와 제어기를 직접 묶어 돌리는 실행기 (검증·튜닝용)
 *
 *   ./sim_gfl scenario=1 scr=5 f_sw=10000
 *   ./sim_gfm scenario=3 csv=out.csv
 *
 * 브라우저에서는 이 파일 대신 자바스크립트가 같은 순서로 레지스터를 옮긴다.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "plant.h"
#include "dsp.h"

static const struct { const char *name; int id; double def; } PARAMS[] = {
    {"s_rated", PP_S_RATED, 500e3}, {"v_ll", PP_V_LL, 380.0}, {"f_nom", PP_F_NOM, 60.0},
    {"vdc", PP_VDC, 750.0}, {"l", PP_L, 160e-6}, {"rl", PP_RL, 2e-3}, {"c_delta", PP_C_DELTA, 40e-6},
    {"scr", PP_SCR, 5.0}, {"xr", PP_XR, 10.0}, {"vg_pu", PP_VG_PU, 1.0}, {"f_grid", PP_F_GRID, 60.0},
    {"load_pu", PP_LOAD_PU, 0.6}, {"t_end", PP_T_END, 1.0}, {"t_ev", PP_T_EV, 0.4},
    {"scenario", PP_SCENARIO, SC_PSTEP}, {"p0", PP_P0_PU, 0.5}, {"p1", PP_P1_PU, 1.0}, {"q1", PP_Q1_PU, 0.3},
    {"df", PP_DF_HZ, -0.2}, {"dph", PP_DPH_DEG, 20.0}, {"sag_pu", PP_SAG_PU, 0.5}, {"sag_s", PP_SAG_S, 0.15},
    {"deadtime", PP_DEADTIME, 0.0}, {"f_sw", PP_F_SW, 10e3}, {"double_update", PP_DOUBLE_UPDATE, 1.0},
    {"i_max", PP_I_MAX_PU, 1.2},
};
#define NPARAM ((int)(sizeof PARAMS / sizeof PARAMS[0]))

int main(int argc, char **argv)
{
    struct PLANT_IO *io = plant_io();
    const char *csv = NULL;
    int i, quiet = 0;

    for (i = 0; i < NPARAM; i++) plant_set(PARAMS[i].id, PARAMS[i].def);
    for (i = 1; i < argc; i++) {
        char *eq = strchr(argv[i], '=');
        int k, found = 0;
        if (!eq) { if (!strcmp(argv[i], "-q")) quiet = 1; continue; }
        *eq = 0;
        if (!strcmp(argv[i], "csv")) { csv = eq + 1; continue; }
        for (k = 0; k < NPARAM; k++)
            if (!strcmp(argv[i], PARAMS[k].name)) { plant_set(PARAMS[k].id, atof(eq + 1)); found = 1; }
        if (!found) { fprintf(stderr, "unknown parameter: %s\n", argv[i]); return 2; }
    }

    /* ── 호스트가 하는 일 1: 설비 상수 전달, 초기화, PWM 설정 읽기 ── */
    plant_reset();
    Sys.S_rated  = (float)plant_get(PP_S_RATED);
    Sys.V_ll     = (float)plant_get(PP_V_LL);
    Sys.f_nom    = (float)plant_get(PP_F_NOM);
    Sys.L        = (float)plant_get(PP_L);
    Sys.C_eq     = (float)plant_get(PG_C_EQ);
    Sys.f_sw     = (float)plant_get(PP_F_SW);
    Sys.I_fs     = (float)plant_get(PG_I_FS);
    Sys.V_fs     = (float)plant_get(PG_V_FS);
    Sys.Vdc_fs   = (float)plant_get(PG_VDC_FS);
    Sys.I_max_pu = (float)plant_get(PP_I_MAX_PU);
    Sys.double_update = (Uint16)plant_get(PP_DOUBLE_UPDATE);
    ctrl_init();
    io->tbprd = EPwm1Regs.TBPRD;
    io->etsel = EPwm1Regs.ETSEL;
    if (plant_start()) { fprintf(stderr, "TBPRD not configured\n"); return 3; }

    /* ── 호스트가 하는 일 2: 매 인터럽트마다 ADC → DSP, 비교값 → 플랜트 ── */
    double tev = plant_get(PP_T_EV), tend = plant_get(PP_T_END);
    double f_last = 0.0, lim_tail = 0.0, f_min = 1e9, f_max = -1e9;
    long nisr = 0;
    do {
        memcpy((void *)&AdcaResultRegs, io->adc, sizeof io->adc);
        Cmd.P_ref = (float)plant_get(PG_P_REF);
        Cmd.Q_ref = (float)plant_get(PG_Q_REF);
        Cmd.run = 1;
        epwm1_isr();
        io->cmp[0] = EPwm1Regs.CMPA;
        io->cmp[1] = EPwm2Regs.CMPA;
        io->cmp[2] = EPwm3Regs.CMPA;
        nisr++;
        f_last = Mon.freq;
        if (plant_get(PG_TIME) > tend - 0.15) {
            if (Mon.lim > lim_tail) lim_tail = Mon.lim;
            if (Mon.freq < f_min) f_min = Mon.freq;
            if (Mon.freq > f_max) f_max = Mon.freq;
        }
    } while (plant_advance());

    /* ── 지표: 고속 로그에서 계산 ── */
    int n = (int)plant_get(PG_LOG_N);
    double dt = plant_get(PG_LOG_DT), E0 = plant_get(PG_E0), Srated = plant_get(PP_S_RATED);
    float *i1a = plant_log(LOG_I1_AL), *i1b = plant_log(LOG_I1_BE);
    float *vca = plant_log(LOG_VC_AL), *vcb = plant_log(LOG_VC_BE);
    float *i2a = plant_log(LOG_I2_AL), *i2b = plant_log(LOG_I2_BE);
    int ncyc = (int)(1.0 / plant_get(PP_F_NOM) / dt + 0.5);      /* 기본파 한 주기의 샘플 수 */
    int ntail = (int)(0.15 / dt), k, w;
    double peak = 0.0, Pend = 0.0, Qend = 0.0, Vend = 0.0, pmin = 1e30, pmax = -1e30, vmin = 1e30, vmax = -1e30;

    for (k = (int)(tev / dt); k < n; k++) {
        double m = hypot(i1a[k], i1b[k]);
        if (m > peak) peak = m;
    }
    for (w = n - ntail; w + ncyc <= n; w += ncyc / 4) {          /* 한 주기 평균을 1/4 주기씩 옮겨 가며 */
        double p = 0.0, q = 0.0, v = 0.0;
        for (k = w; k < w + ncyc; k++) {
            p += 1.5 * (vca[k] * i2a[k] + vcb[k] * i2b[k]);
            q += 1.5 * (vcb[k] * i2a[k] - vca[k] * i2b[k]);
            v += hypot(vca[k], vcb[k]);
        }
        p /= ncyc;  q /= ncyc;  v /= ncyc * E0;
        if (p < pmin) pmin = p;
        if (p > pmax) pmax = p;
        if (v < vmin) vmin = v;
        if (v > vmax) vmax = v;
        Pend = p;  Qend = q;  Vend = v;
    }

    const char *status = "ok";
    int island = (int)plant_get(PP_SCENARIO) == SC_ISLAND;
    if (!isfinite(Pend) || peak > 8.0 * plant_get(PG_I_PK)) status = "DIVERGED";
    else if (pmax - pmin > 0.2 * Srated || f_max - f_min > 0.5 || vmax - vmin > 0.1
             || (!island && fabs(f_last - plant_get(PG_FG)) > 0.5) || Vend > 1.3 || Vend < 0.5) status = "UNSTABLE";
    else if (lim_tail > 0.0) status = lim_tail >= 2.0 ? "VSAT" : "ILIMIT";

    if (!quiet)
        printf("f_sw=%.0f Ts=%.1fus isr=%ld log=%d@%.2fus  ", plant_get(PG_F_SW), plant_get(PG_T_CTRL) * 1e6, nisr, n, dt * 1e6);
    printf("%-8s P=%7.1fkW Q=%7.1fkvar f=%7.3fHz V=%.3fpu peak=%5.0fA (%.2fpu) Prip=%.1fkW\n",
           status, Pend / 1e3, Qend / 1e3, f_last, Vend, peak, peak / plant_get(PG_I_PK), (pmax - pmin) / 1e3);

    if (csv) {
        FILE *fp = fopen(csv, "w");
        int step = n / 20000 + 1;
        if (!fp) { perror(csv); return 4; }
        fprintf(fp, "t,i1a,i1b,vca,vcb,i2a,i2b,p,q\n");
        for (k = 0; k < n; k += step)
            fprintf(fp, "%.7f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.0f,%.0f\n", k * dt, i1a[k], i1b[k], vca[k], vcb[k], i2a[k], i2b[k],
                    1.5 * (vca[k] * i2a[k] + vcb[k] * i2b[k]), 1.5 * (vcb[k] * i2a[k] - vca[k] * i2b[k]));
        fclose(fp);
    }
    return 0;
}
