/* host.js ─ 플랜트(WebAssembly)와 제어기(WebAssembly) 사이에서 레지스터를 옮기는 호스트
 *
 * 네이티브 실행기(src/native_main.c)와 같은 순서로 동작한다.
 *   1) 설비 상수(Sys)를 제어기에 쓴다 → ctrl_init() → TBPRD·ETSEL 을 플랜트에 전한다
 *   2) 매 샘플: ADC 결과와 지령을 제어기에 쓴다 → epwm1_isr() → 비교값을 플랜트에 전한다
 * 브라우저(워커)와 Node 양쪽에서 쓴다.
 */
(function (root) {
  'use strict';

  /* src/plant.h 의 enum 과 같아야 한다 (tests/run_tests.mjs 가 대조한다) */
  var PP = { S_RATED: 0, V_LL: 1, F_NOM: 2, VDC: 3, L: 4, RL: 5, C_DELTA: 6, SCR: 7, XR: 8, VG_PU: 9, F_GRID: 10,
    LOAD_PU: 11, T_END: 12, T_EV: 13, SCENARIO: 14, P0_PU: 15, P1_PU: 16, Q1_PU: 17, DF_HZ: 18, DPH_DEG: 19,
    SAG_PU: 20, SAG_S: 21, DEADTIME: 22, F_SW: 23, DOUBLE_UPDATE: 24, I_MAX_PU: 25 };
  var PG = { TIME: 100, T_CTRL: 101, F_SW: 102, LG: 103, RG: 104, I_FS: 105, V_FS: 106, VDC_FS: 107, E0: 108, I_PK: 109,
    LOG_N: 110, LOG_DT: 111, P_REF: 112, Q_REF: 113, BRK: 114, F_RES: 115, FG: 116, C_EQ: 117, ZB: 118, EMT_DT: 119, CAP_N: 120, CAP_DT: 121 };
  var LOG_NAMES = ['i1al', 'i1be', 'vcal', 'vcbe', 'i2al', 'i2be', 'vgal', 'vgbe', 'vial', 'vibe'];
  var CAP_NAMES = ['i1al', 'i1be', 'vcal', 'vcbe', 'i2al', 'i2be'];
  var N_ADC = 9, N_MON = 16;

  var DEFAULTS = { S_RATED: 500e3, V_LL: 380, F_NOM: 60, VDC: 750, L: 160e-6, RL: 2e-3, C_DELTA: 40e-6, SCR: 5, XR: 10,
    VG_PU: 1, F_GRID: 60, LOAD_PU: 0.6, T_END: 1.0, T_EV: 0.4, SCENARIO: 1, P0_PU: 0.5, P1_PU: 1.0, Q1_PU: 0.3,
    DF_HZ: -0.2, DPH_DEG: 20, SAG_PU: 0.5, SAG_S: 0.15, DEADTIME: 0, F_SW: 16e3, DOUBLE_UPDATE: 0, I_MAX_PU: 1.2 };

  var mathEnv = {};
  ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'exp', 'log', 'pow'].forEach(function (nm) {
    mathEnv[nm] = Math[nm];
    mathEnv[nm + 'f'] = function (x, y) { return Math.fround(Math[nm](x, y)); };
  });
  mathEnv.fmod = function (x, y) { return x % y; };
  mathEnv.fmodf = function (x, y) { return Math.fround(x % y); };

  function toModule(x) { return x instanceof WebAssembly.Module ? x : new WebAssembly.Module(x); }

  /* plantWasm: 바이트 또는 Module. 반환 객체의 run() 을 여러 번 부를 수 있다. */
  function createSim(plantWasm) {
    var plantMod = toModule(plantWasm);

    function run(params, ctrlWasm, opts) {
      opts = opts || {};
      var P = new WebAssembly.Instance(plantMod, { env: mathEnv }).exports;
      var C = new WebAssembly.Instance(toModule(ctrlWasm), { env: mathEnv }).exports;
      if (typeof C.ctrl_init !== 'function' || typeof C.epwm1_isr !== 'function' || typeof C.dsp_io !== 'function')
        throw new Error('제어기에 ctrl_init() 또는 epwm1_isr() 함수가 없습니다.');

      var k, name, p = {};
      for (name in DEFAULTS) p[name] = DEFAULTS[name];
      for (name in (params || {})) if (name in PP) p[name] = +params[name];
      for (name in PP) P.plant_set(PP[name], p[name]);
      P.plant_reset();

      /* 제어기 쪽 레지스터 주소 */
      var aAdc = C.dsp_io(0), aE = [C.dsp_io(1), C.dsp_io(2), C.dsp_io(3)], aSys = C.dsp_io(4), aCmd = C.dsp_io(5), aMon = C.dsp_io(6);
      var cbuf = C.memory.buffer, cu16 = new Uint16Array(cbuf), cf32 = new Float32Array(cbuf);
      var pio = P.plant_io() >> 1, pu16 = new Uint16Array(P.memory.buffer);

      /* 1) 설비 상수 → Sys, 초기화, PWM 설정 전달 */
      var sys = [p.S_RATED, p.V_LL, p.F_NOM, p.L, P.plant_get(PG.C_EQ), p.F_SW,
        P.plant_get(PG.I_FS), P.plant_get(PG.V_FS), P.plant_get(PG.VDC_FS), p.I_MAX_PU];
      for (k = 0; k < sys.length; k++) cf32[(aSys >> 2) + k] = sys[k];
      cu16[(aSys + 40) >> 1] = p.DOUBLE_UPDATE ? 1 : 0;
      C.ctrl_init();
      var tbprd = cu16[aE[0] >> 1], etsel = cu16[(aE[0] + 4) >> 1];
      pu16[pio + 16] = tbprd;
      pu16[pio + 17] = etsel;
      if (P.plant_start())
        throw new Error('EPwm1Regs.TBPRD 가 설정되지 않았습니다 (현재 ' + tbprd + '). ctrl_init() 에서 캐리어 주기를 정해야 합니다.');

      var Tctrl = P.plant_get(PG.T_CTRL);
      var nmax = Math.ceil(p.T_END / Tctrl) + 4;
      var tk = new Float64Array(nmax), adc = new Uint16Array(nmax * N_ADC), cmp = new Uint16Array(nmax * 3);
      var mon = new Float32Array(nmax * N_MON), pref = new Float32Array(nmax), qref = new Float32Array(nmax);
      var n = 0, a16 = aAdc >> 1, c32 = aCmd >> 2, m32 = aMon >> 2;
      var e1 = (aE[0] + 2) >> 1, e2 = (aE[1] + 2) >> 1, e3 = (aE[2] + 2) >> 1;
      var deadline = opts.timeLimitMs ? Date.now() + opts.timeLimitMs : 0, trap = null;

      /* 2) 샘플마다: ADC·지령 → DSP, ISR, 비교값 → 플랜트 */
      try {
        do {
          if (n >= nmax) break;
          var pr = P.plant_get(PG.P_REF), qr = P.plant_get(PG.Q_REF);
          tk[n] = P.plant_get(PG.TIME);
          for (k = 0; k < N_ADC; k++) { var v = pu16[pio + k]; cu16[a16 + k] = v; adc[n * N_ADC + k] = v; }
          cf32[c32] = pr;  cf32[c32 + 1] = qr;  cu16[(aCmd + 8) >> 1] = 1;
          pref[n] = pr;  qref[n] = qr;

          C.epwm1_isr();

          var ca = cu16[e1], cb = cu16[e2], cc = cu16[e3];
          pu16[pio + 18] = ca;  pu16[pio + 19] = cb;  pu16[pio + 20] = cc;
          cmp[n * 3] = ca;  cmp[n * 3 + 1] = cb;  cmp[n * 3 + 2] = cc;
          for (k = 0; k < N_MON; k++) mon[n * N_MON + k] = cf32[m32 + k];
          n++;
          if (deadline && (n & 1023) === 0 && Date.now() > deadline) { trap = '시간 제한(' + opts.timeLimitMs + ' ms)을 넘어 중단했습니다.'; break; }
        } while (P.plant_advance());
      } catch (err) {
        var em = String(err && err.message);
        trap = '실행 중 오류 (ISR #' + n + '): ' + (/unreachable|out of bounds/.test(em) ? '잘못된 포인터 또는 배열 범위를 벗어난 메모리 접근입니다 (널 포인터 포함).' :
          /divide by zero|remainder by zero/.test(em) ? '정수를 0으로 나눴습니다.' : /call stack/.test(em) ? '함수 호출이 너무 깊습니다 (끝나지 않는 재귀?).' : em);
      }

      var nlog = P.plant_get(PG.LOG_N) | 0, log = {};
      for (k = 0; k < LOG_NAMES.length; k++)
        log[LOG_NAMES[k]] = new Float32Array(P.memory.buffer, P.plant_log(k), nlog).slice();
      /* 스코프 캡처: 회로 연산 16스텝에 한 번 */
      var ncap = P.plant_get(PG.CAP_N) | 0, cap = {};
      for (k = 0; k < CAP_NAMES.length; k++)
        cap[CAP_NAMES[k]] = new Float32Array(P.memory.buffer, P.plant_cap(k), ncap).slice();

      return {
        n: n, tk: tk.subarray(0, n), adc: adc.subarray(0, n * N_ADC), cmp: cmp.subarray(0, n * 3),
        mon: mon.subarray(0, n * N_MON), pref: pref.subarray(0, n), qref: qref.subarray(0, n),
        nlog: nlog, logDt: P.plant_get(PG.LOG_DT), log: log, trap: trap, tStop: P.plant_get(PG.TIME),
        ncap: ncap, capDt: P.plant_get(PG.CAP_DT), cap: cap,
        meta: {
          params: p, tbprd: tbprd, etsel: etsel, fsw: P.plant_get(PG.F_SW), Tctrl: Tctrl,
          Ifs: P.plant_get(PG.I_FS), Vfs: P.plant_get(PG.V_FS), Vdcfs: P.plant_get(PG.VDC_FS),
          E0: P.plant_get(PG.E0), Ipk: P.plant_get(PG.I_PK), Lg: P.plant_get(PG.LG), Rg: P.plant_get(PG.RG),
          fres: P.plant_get(PG.F_RES), Ceq: P.plant_get(PG.C_EQ), Zb: P.plant_get(PG.ZB), emtDt: P.plant_get(PG.EMT_DT)
        }
      };
    }

    /* 실행 없이 파생값만 (좌측 패널 표시용) */
    function derive(params) {
      var P = new WebAssembly.Instance(plantMod, { env: mathEnv }).exports, name, p = {};
      for (name in DEFAULTS) p[name] = DEFAULTS[name];
      for (name in (params || {})) if (name in PP) p[name] = +params[name];
      for (name in PP) P.plant_set(PP[name], p[name]);
      P.plant_reset();
      return { Ifs: P.plant_get(PG.I_FS), Vfs: P.plant_get(PG.V_FS), Vdcfs: P.plant_get(PG.VDC_FS), E0: P.plant_get(PG.E0),
        Ipk: P.plant_get(PG.I_PK), Lg: P.plant_get(PG.LG), Rg: P.plant_get(PG.RG), fres: P.plant_get(PG.F_RES),
        Ceq: P.plant_get(PG.C_EQ), Zb: P.plant_get(PG.ZB) };
    }

    return { run: run, derive: derive };
  }

  /* 결과 요약: 마지막 0.15 s 를 기본파 한 주기 평균으로 훑는다 (native_main.c 와 같은 기준) */
  function summarize(r) {
    var p = r.meta.params, dt = r.logDt, n = r.nlog, L = r.log;
    var out = { status: 'ok', P: NaN, Q: NaN, V: NaN, f: NaN, peak: 0, peakPu: 0, lim: 0 };
    if (r.trap) { out.status = 'error'; out.message = r.trap; return out; }
    if (n < 10) { out.status = 'error'; out.message = '결과가 없습니다.'; return out; }
    var ncyc = Math.max(4, Math.round(1 / p.F_NOM / dt)), ntail = Math.round(0.15 / dt), k, w;
    for (k = Math.floor(p.T_EV / dt); k < n; k++) { var m = Math.hypot(L.i1al[k], L.i1be[k]); if (m > out.peak) out.peak = m; }
    out.peakPu = out.peak / r.meta.Ipk;
    var pmin = Infinity, pmax = -Infinity, vmin = Infinity, vmax = -Infinity;
    for (w = Math.max(0, n - ntail); w + ncyc <= n; w += Math.max(1, ncyc >> 2)) {
      var sp = 0, sq = 0, sv = 0;
      for (k = w; k < w + ncyc; k++) {
        sp += 1.5 * (L.vcal[k] * L.i2al[k] + L.vcbe[k] * L.i2be[k]);
        sq += 1.5 * (L.vcbe[k] * L.i2al[k] - L.vcal[k] * L.i2be[k]);
        sv += Math.hypot(L.vcal[k], L.vcbe[k]);
      }
      sp /= ncyc; sq /= ncyc; sv /= ncyc * r.meta.E0;
      if (sp < pmin) pmin = sp; if (sp > pmax) pmax = sp;
      if (sv < vmin) vmin = sv; if (sv > vmax) vmax = sv;
      out.P = sp; out.Q = sq; out.V = sv;
    }
    var fmin = Infinity, fmax = -Infinity, tEnd = r.tk[r.n - 1];
    for (k = r.n - 1; k >= 0 && r.tk[k] > tEnd - 0.15; k--) {
      var f = r.mon[k * N_MON + 1], lim = r.mon[k * N_MON + 11];
      if (f < fmin) fmin = f; if (f > fmax) fmax = f;
      if (lim > out.lim) out.lim = lim;
    }
    out.f = r.mon[(r.n - 1) * N_MON + 1];
    out.Prip = pmax - pmin;
    var fg = p.F_GRID + (p.SCENARIO === 2 ? p.DF_HZ : 0), island = p.SCENARIO === 5;
    if (!isFinite(out.P) || out.peak > 8 * r.meta.Ipk) out.status = 'diverged';
    else if (pmax - pmin > 0.2 * p.S_RATED || fmax - fmin > 0.5 || vmax - vmin > 0.1 ||
             (!island && isFinite(out.f) && out.f !== 0 && Math.abs(out.f - fg) > 0.5) || out.V > 1.3 || out.V < 0.5) out.status = 'unstable';
    else if (out.lim >= 2) out.status = 'vsat';
    else if (out.lim >= 1) out.status = 'ilimit';
    return out;
  }

  var api = { createSim: createSim, summarize: summarize, PP: PP, PG: PG, DEFAULTS: DEFAULTS, LOG_NAMES: LOG_NAMES,
    N_ADC: N_ADC, N_MON: N_MON, mathEnv: mathEnv };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SimHost = api;
})(typeof self !== 'undefined' ? self : this);
