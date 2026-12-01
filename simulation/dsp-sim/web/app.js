/* app.js ─ 화면: 전력회로·스펙(좌), 인터페이스 레지스터(가운데), DSP 코드(우), 알고리즘 경로, 스코프 */
(function () {
  'use strict';
  var H = self.SimHost, $ = function (id) { return document.getElementById(id); };
  var DATA = JSON.parse($('sim-data').textContent), FILES = DATA.files;
  var NMON = 16, NADC = 9, TBCLK = 100e6;

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function fmt(v, d) { return (v == null || !isFinite(v)) ? '—' : v.toLocaleString('ko-KR', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function b64(s) { var bin = atob(s), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  function store(key, val) { try { if (val === undefined) return localStorage.getItem(key); localStorage.setItem(key, val); } catch (e) { return null; } }

  var CTRL = {
    gfl: { name: 'GFL', file: 'ctrl_gfl.c', color: '--s-gfl', note: '계통추종' },
    gfm: { name: 'GFM', file: 'ctrl_gfm.c', color: '--s-gfm', note: '계통형성' },
    user: { name: '사용자', file: 'ctrl_user.c', color: '--s-user', note: '직접 작성' }
  };
  var SCEN = [[0, '정상 운전'], [1, 'P 지령 계단'], [2, '계통 주파수 계단'], [3, '계통 위상 점프'], [4, '전압 강하'], [5, '차단기 개방'], [6, 'Q 지령 계단']];
  /* [키, 이름, 단위, 화면값→SI 배율, 최소, 최대, 간격, 소수 자리, 종류, 선택지] */
  var SPEC = [
    { title: '정격', f: [['S_RATED', '용량', 'kW', 1e3, 50, 5000, 10, 0], ['V_LL', '선간전압', 'V', 1, 200, 1000, 10, 0], ['F_NOM', '주파수', 'Hz', 1, 50, 60, 10, 0]] },
    { title: 'DC 전원', f: [['VDC', 'DC 링크 전압', 'V', 1, 400, 1500, 10, 0]] },
    { title: '인버터', f: [['F_SW', '스위칭 주파수', 'kHz', 1e3, 2, 20, 0.5, 1, 'range'],
      ['DOUBLE_UPDATE', '제어 실행', '', 1, 0, 1, 1, 0, 'seg', [[0, '스위칭 주기마다'], [1, '반 주기마다']]],
      ['DEADTIME', '데드타임', 'μs', 1e-6, 0, 5, 0.5, 1], ['I_MAX_PU', '전류 지령 상한', 'pu', 1, 1, 2, 0.05, 2]] },
    { title: 'LC 필터', f: [['L', '인덕터 L', 'μH', 1e-6, 20, 2000, 10, 0], ['RL', '인덕터 저항', 'mΩ', 1e-3, 0, 50, 0.5, 1], ['C_DELTA', '커패시터 (Δ 한 분기)', 'μF', 1e-6, 5, 500, 5, 0]] },
    { title: '계통 전원', f: [['SCR', '단락비 SCR', '', 1, 1.5, 30, 0.5, 1], ['XR', 'X/R', '', 1, 1, 30, 1, 0], ['VG_PU', '전압', 'pu', 1, 0.8, 1.1, 0.01, 2], ['F_GRID', '주파수', 'Hz', 1, 45, 65, 0.1, 1]] }
  ];
  var SPEC_MORE = [['P0_PU', '초기 P 지령', 'pu', 1, 0, 1, 0.05, 2], ['P1_PU', 'P 계단 뒤 지령', 'pu', 1, 0, 1.2, 0.05, 2], ['Q1_PU', 'Q 계단 뒤 지령', 'pu', 1, -0.6, 0.6, 0.05, 2],
    ['DF_HZ', '주파수 계단', 'Hz', 1, -2, 2, 0.1, 1], ['DPH_DEG', '위상 점프', '°', 1, -90, 90, 5, 0], ['SAG_PU', '강하 중 전압', 'pu', 1, 0, 0.9, 0.05, 2],
    ['SAG_S', '강하 지속', 'ms', 1e-3, 20, 500, 10, 0], ['LOAD_PU', '국부 부하 (차단기 개방)', 'pu', 1, 0.1, 1.2, 0.05, 2],
    ['T_EV', '외란 시각', 's', 1, 0.2, 1.5, 0.05, 2], ['T_END', '모의 시간', 's', 1, 0.5, 2, 0.1, 1]];
  var ADC = [['i₁ a상', 'i1', 'I'], ['i₁ b상', 'i1', 'I'], ['i₂ a상', 'i2', 'I'], ['i₂ b상', 'i2', 'I'], ['v_C 선간 ab', 'vc', 'V'], ['v_C 선간 bc', 'vc', 'V'],
    ['v_grid 선간 ab', 'vg', 'V'], ['v_grid 선간 bc', 'vg', 'V'], ['Vdc', 'vdc', 'D']];
  var MON = [['theta', '각도', 'rad', 3, 1], ['freq', '주파수', 'Hz', 3, 1], ['P', '유효전력', 'kW', 1, 1e-3], ['Q', '무효전력', 'kvar', 1, 1e-3], ['vd', 'v_C d축', 'V', 1, 1], ['vq', 'v_C q축', 'V', 1, 1],
    ['id', 'i₁ d축', 'A', 1, 1], ['iq', 'i₁ q축', 'A', 1, 1], ['id_ref', 'i₁ d축 지령', 'A', 1, 1], ['iq_ref', 'i₁ q축 지령', 'A', 1, 1], ['E', '내부 전압 크기', 'V', 1, 1], ['lim', '제한 상태', '', 0, 1]];

  var state = {
    tab: 'gfl', file: null, cmp: 'gfm', p: Object.assign({}, H.DEFAULTS), view: null, cursor: null, hover: null,
    userSrc: store('pcs-dsp-sim:user') || FILES['ctrl_user.c'], userRun: null, res: {}, derived: null
  };
  state.userRun = state.userSrc;
  var sim = null, runSeq = 0, timer = null;
  var PCS = self.PCS = { state: state, CTRL: CTRL, fmt: fmt, esc: esc, NMON: NMON, NADC: NADC, onResults: [], onCursor: [] };

  /* ════════ 소스 분석: 단계 표시, ADC 용도 ════════ */
  function stripComments(s) { return s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, ' '); }
  function parseStages(src) {
    var lines = src.split('\n'), out = [], cur = null;
    function close(i) { if (cur) { cur.end = i; cur.code = stripComments(lines.slice(cur.line, i).join('\n')).replace(/\s+/g, ' ').trim(); out.push(cur); cur = null; } }
    for (var i = 0; i < lines.length; i++) {
      var m = /^\s*\/\*\s*\[(\d+)\]\s*(.*?)\s*(\*\/)?\s*$/.exec(lines[i]);
      if (m) {
        close(i);
        var text = m[2], k = text.indexOf(':');
        cur = { n: +m[1], line: i + 1, title: (k > 0 ? text.slice(0, k) : text).trim(), desc: (k > 0 ? text.slice(k + 1) : '').trim() };
      } else if (cur && (/^\s*\/\*\s*──/.test(lines[i]) || /^}/.test(lines[i]))) close(i);
    }
    close(lines.length);
    return out;
  }
  function adcUsage(src) {
    var use = {}, re = /^(.*?ADCRESULT(\d+).*?)(?:\/\*\s*(.*?)\s*\*\/)?\s*$/gm, m;
    var bare = stripComments(src);
    while ((m = re.exec(src))) {
      if (!new RegExp('ADCRESULT' + m[2] + '\\b').test(bare)) continue;
      if (/^\s*(\/\*|\*|\/\/)/.test(m[1])) continue;
      var t = m[3] || '', k = t.indexOf(':');
      use[+m[2]] = (k >= 0 ? t.slice(k + 1) : t).trim() || '읽음';
    }
    return use;
  }
  function srcOf(c) { return c === 'user' ? state.userRun : FILES[CTRL[c].file]; }
  var STG = { gfl: parseStages(FILES['ctrl_gfl.c']), gfm: parseStages(FILES['ctrl_gfm.c']) };
  function stageOf(c, n) { var l = STG[c] || []; for (var i = 0; i < l.length; i++) if (l[i].n === n) return l[i]; return null; }
  function stageDiffers(n) { var a = stageOf('gfl', n), b = stageOf('gfm', n); return !a || !b || a.code !== b.code; }

  /* ════════ 실행기: 워커에서 컴파일·모의, 안 되면 화면 스레드에서 ════════ */
  var runner = (function () {
    var worker = null, queue = [], busy = null, seq = 0, inline = false;
    function start() {
      try {
        var code = $('js-minic').textContent + '\n' + $('js-host').textContent + '\n' + $('js-worker').textContent;
        worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
        worker.onmessage = function (ev) {
          if (!busy || ev.data.id !== busy.id) return;
          if (busy.type === 'init' && !ev.data.ok) { inline = true; worker.terminate(); worker = null; }      /* 워커에서 안 되면 화면 스레드로 */
          finish(ev.data);
        };
        worker.onerror = function () { if (!busy || busy.type === 'init') { inline = true; worker = null; if (busy) finish({ ok: true }); } else finish({ ok: false, error: { kind: 'runtime', message: '워커에서 오류가 났습니다.' } }); };
        post({ type: 'init', plant: b64(DATA.plant), headers: { 'dsp.h': FILES['dsp.h'], 'ctrl_lib.h': FILES['ctrl_lib.h'] }, runtime: FILES['dsp_rt.c'] });
      } catch (e) { inline = true; worker = null; }
    }
    function post(msg) { return new Promise(function (resolve) { msg.id = ++seq; queue.push({ msg: msg, resolve: resolve }); pump(); }); }
    function pump() {
      if (busy || !queue.length) return;
      var job = queue.shift();
      busy = { id: job.msg.id, type: job.msg.type, resolve: job.resolve };
      if (inline || !worker) { finish(runInline(job.msg)); return; }
      busy.dog = setTimeout(function () {
        worker.terminate(); worker = null;
        var b = busy; busy = null;
        b.resolve({ ok: false, error: { kind: 'runtime', message: '12초 안에 끝나지 않아 중단했습니다. epwm1_isr() 안에 끝나지 않는 반복문이 있는지 확인하세요.' } });
        start();
      }, 12000);
      worker.postMessage(job.msg);
    }
    function finish(data) { var b = busy; busy = null; if (b.dog) clearTimeout(b.dog); b.resolve(data); pump(); }
    var inlineSim = null, inlineCache = {};
    function runInline(m) {
      if (m.type === 'init') return { ok: true };
      try {
        if (!inlineSim) inlineSim = H.createSim(b64(DATA.plant));
        var c = inlineCache[m.filename];
        if (!c || c.source !== m.source) {
          c = { source: m.source, wasm: self.MiniC.compile(m.source, { filename: m.filename, headers: { 'dsp.h': FILES['dsp.h'], 'ctrl_lib.h': FILES['ctrl_lib.h'] }, append: [{ name: 'dsp_rt.c', text: FILES['dsp_rt.c'] }] }).wasm };
          inlineCache[m.filename] = c;
        }
        var t0 = Date.now(), r = inlineSim.run(m.params, c.wasm, { timeLimitMs: 12000 });
        r.ms = { compile: 0, run: Date.now() - t0 }; r.wasmBytes = c.wasm.length;
        return { ok: true, result: r };
      } catch (e) {
        return { ok: false, error: { kind: e && e.name === 'CompileError' ? 'compile' : 'runtime', message: String((e && e.message) || e), line: (e && e.line) || 0, file: (e && e.file) || '' } };
      }
    }
    start();
    return { run: function (c, params, source) { return post({ type: 'run', filename: CTRL[c].file, source: source, params: params }); } };
  })();

  function shown() { var l = [state.tab]; if (state.cmp !== 'none' && state.cmp !== state.tab) l.push(state.cmp); return l; }
  function schedule(delay) {
    clearTimeout(timer);
    $('status').textContent = '계산 중…';
    timer = setTimeout(runAll, delay == null ? 140 : delay);
  }
  function runAll() {
    var seq = ++runSeq, list = shown(), pkey = JSON.stringify(state.p), t0 = performance.now();
    var jobs = list.map(function (c) {
      var src = srcOf(c), key = pkey + '\u0000' + src, hit = state.res[c];
      if (hit && hit.key === key) return Promise.resolve(hit);
      return runner.run(c, state.p, src).then(function (out) {
        var e = { key: key, ctrl: c };
        if (out.ok) { e.r = out.result; e.sum = H.summarize(out.result); e.thd = thd(out.result, 'i2al'); }
        else e.error = out.error;
        return e;
      });
    });
    Promise.all(jobs).then(function (outs) {
      if (seq !== runSeq) return;
      outs.forEach(function (e) { state.res[e.ctrl] = e; });
      var prim = state.res[state.tab], tEnd = state.p.T_END;
      if (!state.view) state.view = defaultView();
      state.view = [clamp(state.view[0], 0, tEnd - 1e-4), clamp(state.view[1], 1e-4, tEnd)];
      if (state.cursor == null || state.cursor > tEnd) state.cursor = Math.min(tEnd, state.p.T_EV + 0.2);
      var parts = list.map(function (c) { var e = state.res[c]; return CTRL[c].name + (e.r ? ' ISR ' + fmt(e.r.n) + '회' : ' 오류'); });
      var steps = prim && prim.r ? ' · 회로 ' + fmt(Math.round(prim.r.tStop / prim.r.meta.emtDt)) + '스텝(1 μs)' : '';
      $('status').textContent = '계산 완료' + steps + ' · ' + parts.join(' · ') + ' · ' + Math.round(performance.now() - t0) + ' ms';
      renderResults();
      if (prim && prim.error && state.tab === 'user') showUserLog(prim.error);
      else if (state.tab === 'user' && prim && prim.r) showUserLog(null, prim.r);
    });
  }
  function defaultView() { return [Math.max(0, state.p.T_EV - 0.1), Math.min(state.p.T_END, state.p.T_EV + 0.3)]; }

  function thd(r, key) {
    var f = r.mon[(r.n - 1) * NMON + 1];
    if (!(f > 20 && f < 100)) f = r.meta.params.F_NOM;
    var dt = r.logDt, N = Math.round(6 / f / dt), i0 = r.nlog - N, a = r.log[key], k;
    if (i0 < 0 || r.trap) return NaN;
    var c = 0, s = 0, m = 0, w = 2 * Math.PI * f * dt;
    for (k = 0; k < N; k++) { var x = a[i0 + k]; c += x * Math.cos(w * k); s += x * Math.sin(w * k); m += x; }
    c *= 2 / N; s *= 2 / N; m /= N;
    var res = 0;
    for (k = 0; k < N; k++) { var e = a[i0 + k] - m - c * Math.cos(w * k) - s * Math.sin(w * k); res += e * e; }
    var fund = Math.hypot(c, s) / Math.SQRT2;
    return fund > 1 ? Math.sqrt(res / N) / fund : NaN;
  }

  /* ════════ 좌: 회로도와 스펙 ════════ */
  function fieldId(k) { return 'p-' + k.toLowerCase(); }
  function buildSpec() {
    var h = '';
    function row(f) {
      var k = f[0], id = fieldId(k);
      if (f[8] === 'seg') return '<div class="fld fld-seg"><span>' + esc(f[1]) + '</span><span class="seg" data-k="' + k + '">' +
        f[9].map(function (o) { return '<button type="button" data-v="' + o[0] + '">' + esc(o[1]) + '</button>'; }).join('') + '</span></div>';
      var num = '<input type="number" id="' + id + '" data-k="' + k + '" min="' + f[4] + '" max="' + f[5] + '" step="' + f[6] + '" inputmode="decimal">';
      var r = '<div class="fld"><label for="' + id + '">' + esc(f[1]) + '</label>' + num + '<span class="u">' + esc(f[2]) + '</span></div>';
      if (f[8] === 'range') r = '<div class="fld-range">' + r + '<input type="range" id="' + id + '-r" data-k="' + k + '" min="' + f[4] + '" max="' + f[5] + '" step="' + f[6] + '" aria-label="' + esc(f[1]) + '"></div>';
      return r;
    }
    SPEC.forEach(function (g) { h += '<fieldset><legend>' + esc(g.title) + '</legend>' + g.f.map(row).join('') + '</fieldset>'; });
    h += '<details class="more" id="more"><summary>외란 크기와 시간</summary><fieldset>' + SPEC_MORE.map(row).join('') + '</fieldset></details>';
    $('spec').innerHTML = h;
    $('spec').addEventListener('submit', function (e) { e.preventDefault(); });
    $('spec').addEventListener('change', onSpec);
    $('spec').addEventListener('input', function (e) { if (e.target.type === 'range') onSpec(e); });
    $('spec').addEventListener('click', function (e) {
      var b = e.target.closest('.seg button'); if (!b) return;
      state.p[b.parentNode.dataset.k] = +b.dataset.v; afterParam();
    });
  }
  function specDef(k) { var hit = null; SPEC.forEach(function (g) { g.f.forEach(function (f) { if (f[0] === k) hit = f; }); }); SPEC_MORE.forEach(function (f) { if (f[0] === k) hit = f; }); return hit; }
  function onSpec(e) {
    var k = e.target.dataset.k, f = k && specDef(k); if (!f) return;
    var v = parseFloat(e.target.value);
    if (!isFinite(v)) { syncSpec(); return; }
    state.p[k] = clamp(v, f[4], f[5]) * f[3];
    if (state.p.T_EV > state.p.T_END - 0.2) { if (k === 'T_END') state.p.T_EV = Math.max(0.2, state.p.T_END - 0.3); else state.p.T_END = Math.min(2, state.p.T_EV + 0.3); }
    if (k === 'T_EV' || k === 'T_END') state.view = null;
    afterParam();
  }
  function afterParam() { syncSpec(); renderPlant(); schedule(); }
  function syncSpec() {
    function set(f) {
      var k = f[0], v = state.p[k] / f[3];
      if (f[8] === 'seg') { document.querySelectorAll('.seg[data-k="' + k + '"] button').forEach(function (b) { b.setAttribute('aria-pressed', String(+b.dataset.v === +state.p[k])); }); return; }
      var s = (+v.toFixed(Math.max(f[7], 3))).toString(), el = $(fieldId(k));
      if (document.activeElement !== el || parseFloat(el.value) !== v) el.value = s;
      if (f[8] === 'range') $(fieldId(k) + '-r').value = v;
    }
    SPEC.forEach(function (g) { g.f.forEach(set); }); SPEC_MORE.forEach(set);
    $('tev-lab').textContent = (+state.p.T_EV.toFixed(2)).toString();
  }

  /* 좁은 단에 맞춘 세로 단선도. 선의 왼쪽은 센서, 오른쪽은 소자와 값 */
  function schematic(d, used) {
    var p = state.p, x = 96, s = '';
    function chip(key, y, text, ct) {
      var g = '<g class="sen' + (used[key] ? '' : ' off') + '" data-s="' + key + '">';
      g += ct ? '<circle cx="' + x + '" cy="' + y + '" r="8"/><line x1="64" y1="' + y + '" x2="' + (x - 8) + '" y2="' + y + '"/>' : '<line x1="64" y1="' + y + '" x2="' + x + '" y2="' + y + '"/>';
      return g + '<rect x="8" y="' + (y - 11) + '" width="56" height="22" rx="7"/><text x="36" y="' + (y + 4) + '" text-anchor="middle">' + text + '</text></g>';
    }
    function label(y, name, val) { return '<text class="t-ink" x="150" y="' + y + '">' + name + '</text>' + (val ? '<text class="t-val" x="150" y="' + (y + 15) + '">' + val + '</text>' : ''); }
    s += '<svg class="sch" viewBox="0 0 300 392" role="img" aria-label="위에서 아래로 DC 전원, 3상 브리지, 인덕터 L, 커패시터 C 분기, 차단기, 계통 임피던스, 계통 전원이 이어진 단선도. 왼쪽에 센서 Vdc, i1, v_C, i2, v_grid 의 위치 표시.">';
    s += '<path class="w" d="M' + x + ' 48V78M' + x + ' 122V142M' + x + ' 182V274M' + x + ' 296V326M' + x + ' 346V356"/>';
    s += '<path class="thin" d="M' + (x - 6) + ' 136l12 -5M' + (x - 6) + ' 132l12 -5M' + (x - 6) + ' 128l12 -5"/>';
    /* DC 전원 */
    s += '<rect class="blk" x="' + (x - 22) + '" y="8" width="44" height="40" rx="8"/><path class="w" d="M' + (x - 9) + ' 23H' + (x + 9) + 'M' + (x - 5) + ' 33H' + (x + 5) + '"/>';
    s += label(25, 'DC 전원', fmt(p.VDC) + ' V');
    /* 브리지 */
    s += '<rect class="blk" x="' + (x - 30) + '" y="78" width="60" height="44" rx="8"/>';
    s += '<path class="thin" d="M' + (x - 20) + ' 108V92H' + (x - 12) + 'V108H' + (x - 6) + 'V92H' + (x + 8) + 'V108H' + (x + 12) + 'V92H' + (x + 20) + '"/>';
    s += label(97, '3상 브리지', 'f_sw ' + (+(p.F_SW / 1e3).toFixed(1)) + ' kHz');
    /* 인덕터 */
    s += '<path class="w" d="M' + x + ' 142q14 5 0 10q14 5 0 10q14 5 0 10q14 5 0 10"/>';
    s += label(159, '인덕터 L', fmt(p.L * 1e6) + ' μH');
    /* 출력 버스와 커패시터 분기 */
    s += '<circle cx="' + x + '" cy="228" r="3.2" style="fill:var(--ink)"/>';
    s += '<path class="w" d="M' + x + ' 228H124M124 217V239M131 217V239M131 228H142"/>';
    s += label(225, '커패시터 C (Δ)', fmt(p.C_DELTA * 1e6) + ' μF');
    /* 차단기 */
    s += '<path class="w" d="M' + x + ' 296l9 -20"/><circle class="blk" cx="' + x + '" cy="274" r="2.6"/><circle class="blk" cx="' + x + '" cy="296" r="2.6"/>';
    s += label(289, '차단기 CB');
    /* 계통 */
    s += '<rect class="blk" x="' + (x - 9) + '" y="326" width="18" height="20" rx="3"/>';
    s += label(333, '계통 임피던스', 'SCR ' + (+p.SCR.toFixed(1)) + (d ? ' · ' + fmt(d.Lg * 1e6) + ' μH' : ''));
    s += '<circle class="blk" cx="' + x + '" cy="370" r="13"/><path class="thin" d="M' + (x - 8) + ' 370q4 -9 8 0t8 0"/>';
    s += label(367, '계통 전원', fmt(p.V_LL * p.VG_PU) + ' V · ' + (+p.F_GRID.toFixed(1)) + ' Hz');
    /* 센서 */
    s += chip('vdc', 63, 'Vdc') + chip('i1', 202, 'i₁', true) + chip('vc', 228, 'v_C') + chip('i2', 256, 'i₂', true) + chip('vg', 311, 'v_grid');
    return s + '</svg>';
  }
  function usedSensors() {
    var use = adcUsage(srcOf(state.tab)), u = {};
    ADC.forEach(function (a, i) { if (use[i]) u[a[1]] = true; });
    return { use: use, sensors: u };
  }
  function renderPlant() {
    var d;
    try { if (!sim) sim = H.createSim(b64(DATA.plant)); d = sim.derive(state.p); } catch (e) { d = null; }
    state.derived = d;
    $('schematic').innerHTML = schematic(d, usedSensors().sensors);
    if (!d) { $('hint').textContent = ''; return; }
    var fctrl = state.p.F_SW * (state.p.DOUBLE_UPDATE ? 2 : 1), crit = fctrl / 6, ok = d.fres <= crit * 1.02;
    $('hint').className = 'hint' + (ok ? '' : ' warn');
    var Ts = 1 / fctrl;
    $('hint').innerHTML = '회로 연산 <b class="mono">1 μs</b> (EMT) · 제어 <b class="mono">' + (+(Ts * 1e6).toFixed(2)) + ' μs</b>마다, 회로 ' + (+(Ts * 1e6).toFixed(1)) + '스텝에 ISR 1회<br>' +
      '정격 전류 피크 <b class="mono">' + fmt(d.Ipk) + ' A</b> · 계통 Lg <b class="mono">' + fmt(d.Lg * 1e6) + ' μH</b><br>LC 공진 <b class="mono">' + fmt(d.fres / 1e3, 2) +
      ' kHz</b> ' + (ok ? '≤' : '>') + ' 제어 주파수/6 <b class="mono">' + fmt(crit / 1e3, 2) + ' kHz</b>' +
      (ok ? '' : '<br>공진이 이 값보다 높으면 i₁ 전류 루프가 공진을 감쇠하지 못합니다. 스위칭 주파수를 올리거나, 제어를 반 주기마다 실행하거나, L·C를 키워 보세요.');
  }

  /* ════════ 가운데: 인터페이스 ════════ */
  function isrAt(r, t) { var lo = 0, hi = r.n - 1; if (hi < 0) return -1; while (lo < hi) { var m = (lo + hi + 1) >> 1; if (r.tk[m] <= t + 1e-12) lo = m; else hi = m - 1; } return lo; }
  function timing(dbl, Ts) {
    var s = '<svg class="timing" viewBox="0 0 400 112" role="img" aria-label="캐리어 삼각파 위에 ADC 샘플, ISR 계산, 비교값 반영, 전압 인가 구간을 표시한 그림">';
    var yv = 74, yp = 26, x0 = 52, hw = 48, xs = x0 + 2 * hw, ev = dbl ? hw : 2 * hw, i, pts = [];
    for (i = 0; i <= 7; i++) pts.push((x0 + i * hw) + ',' + (i % 2 ? yp : yv));
    s += '<rect class="isr" x="' + xs + '" y="' + (yp - 8) + '" width="' + ev + '" height="' + (yv - yp + 16) + '"/>';
    s += '<rect class="app" x="' + (xs + ev) + '" y="' + (yp - 8) + '" width="' + ev + '" height="' + (yv - yp + 16) + '"/>';
    s += '<line class="ax" x1="' + x0 + '" y1="' + yv + '" x2="' + (x0 + 7 * hw) + '" y2="' + yv + '"/><polyline class="car" points="' + pts.join(' ') + '"/>';
    for (i = 0; i <= 7; i++) if (dbl || i % 2 === 0) s += '<circle class="smp" cx="' + (x0 + i * hw) + '" cy="' + (i % 2 ? yp : yv) + '" r="3.5"/>';
    s += '<text x="' + (xs + ev / 2) + '" y="' + (yp - 12) + '" text-anchor="middle">ISR 계산</text>';
    s += '<text x="' + (xs + ev * 1.5) + '" y="' + (yp - 12) + '" text-anchor="middle">전압 인가</text>';
    s += '<text x="' + xs + '" y="' + (yv + 16) + '" text-anchor="middle">샘플</text><text x="' + (xs + ev) + '" y="' + (yv + 16) + '" text-anchor="middle">반영</text>';
    s += '<path class="arr" d="M' + xs + ' ' + (yv + 24) + 'H' + (xs + ev * 1.5) + 'M' + xs + ' ' + (yv + 20) + 'v8M' + (xs + ev * 1.5) + ' ' + (yv + 20) + 'v8"/>';
    s += '<text x="' + (xs + ev * 0.75) + '" y="' + (yv + 37) + '" text-anchor="middle">1.5 × Ts = ' + fmt(1.5 * Ts * 1e6, 1) + ' μs</text>';
    s += '<text x="' + (x0 - 8) + '" y="' + (yp + 4) + '" text-anchor="end">TBPRD</text><text x="' + (x0 - 8) + '" y="' + (yv + 4) + '" text-anchor="end">0</text>';
    return s + '</svg>';
  }
  function renderInterface() {
    var e = state.res[state.tab], r = e && e.r, u = usedSensors(), h, k;
    if (r && r.n === 0) { e = { error: true }; r = null; }
    if (!r) {
      var msg = e && e.error ? '실행 결과가 없습니다. 오류를 고친 뒤 다시 실행하세요.' : '계산 중…';
      ['io-adc', 'io-cmd', 'io-pwm'].forEach(function (id) { $(id).innerHTML = '<tr><td>' + msg + '</td></tr>'; });
      $('io-mon').textContent = msg;
      $('cur-lab').textContent = ''; return;
    }
    var n = isrAt(r, state.cursor), m = r.meta;
    $('cur-lab').innerHTML = '· t = ' + r.tk[n].toFixed(6) + ' s · ISR #' + fmt(n) +
      ' <button class="btn" type="button" id="cur-prev" aria-label="이전 샘플">‹</button> <button class="btn" type="button" id="cur-next" aria-label="다음 샘플">›</button>';
    $('adc-cap').textContent = '1 LSB = ' + (m.Ifs / 2048).toFixed(2) + ' A · ' + (m.Vfs / 2048).toFixed(2) + ' V · Vdc ' + (m.Vdcfs / 4096).toFixed(2) + ' V';
    h = '<thead><tr><th>레지스터 · 신호</th><th>카운트</th><th>값</th><th>' + esc(CTRL[state.tab].name) + ' 코드에서의 쓰임</th></tr></thead><tbody>';
    for (k = 0; k < NADC; k++) {
      var c = r.adc[n * NADC + k], a = ADC[k], val = a[2] === 'I' ? (c - 2048) / 2048 * m.Ifs : (a[2] === 'V' ? (c - 2048) / 2048 * m.Vfs : c / 4096 * m.Vdcfs);
      var use = u.use[k];
      h += '<tr data-s="' + a[1] + '"' + (use ? '' : ' class="unused"') + '><td class="r">ADCRESULT' + k + '<span class="sig">' + esc(a[0]) + '</span></td><td class="n">' + c + '</td><td class="n">' +
        (a[2] === 'D' ? fmt(val, 1) : (val >= 0 ? '+' : '−') + fmt(Math.abs(val), 1)) + (a[2] === 'I' ? ' A' : ' V') + '</td><td class="use">' + (use ? esc(use) : '<span class="tag mut">읽지 않음</span>') + '</td></tr>';
    }
    $('io-adc').innerHTML = h + '</tbody>';
    $('io-cmd').innerHTML = '<tbody><tr><td class="r">Cmd.P_ref<span class="sig">유효전력 지령</span></td><td class="n">' + fmt(r.pref[n] / 1e3, 1) + ' kW</td></tr>' +
      '<tr><td class="r">Cmd.Q_ref<span class="sig">무효전력 지령</span></td><td class="n">' + fmt(r.qref[n] / 1e3, 1) + ' kvar</td></tr></tbody>';
    var dbl = m.etsel === 3;
    $('pwm-cap').textContent = '섀도에 쓴 값, 다음 샘플 시점부터 적용';
    h = '<thead><tr><th>레지스터 · 뜻</th><th>값</th><th>환산</th></tr></thead><tbody>';
    h += '<tr><td class="r">EPwm1Regs.TBPRD<span class="sig">캐리어 주기</span></td><td class="n">' + m.tbprd + '</td><td class="n">f_sw ' + fmt(m.fsw / 1e3, 2) + ' kHz</td></tr>';
    h += '<tr><td class="r">EPwm1Regs.ETSEL<span class="sig">샘플·ISR 시점: ' + (dbl ? '캐리어 골과 정점' : '캐리어 골') + '</span></td><td class="n">' + m.etsel + '</td><td class="n">Ts ' + fmt(m.Tctrl * 1e6, 1) + ' μs</td></tr>';
    ['a', 'b', 'c'].forEach(function (ph, i) {
      var v = r.cmp[n * 3 + i];
      h += '<tr><td class="r">EPwm' + (i + 1) + 'Regs.CMPA<span class="sig">' + ph + '상 비교값</span></td><td class="n">' + v + '</td><td class="n">듀티 ' + fmt(v / m.tbprd * 100, 1) + ' %</td></tr>';
    });
    $('io-pwm').innerHTML = h + '</tbody>';
    $('tim-cap').textContent = (dbl ? '반 주기마다 실행' : '스위칭 주기마다 실행') + ' · 회로는 그 사이 ' + (+(m.Tctrl / m.emtDt).toFixed(1)) + '스텝';
    $('timing').innerHTML = timing(dbl, m.Tctrl);
    h = '';
    MON.forEach(function (d, i) {
      var v = r.mon[n * NMON + i], txt;
      if (d[0] === 'lim') txt = v >= 3 ? '전류·전압 제한' : (v >= 2 ? '전압(변조) 포화' : (v >= 1 ? '전류 제한 중' : '제한 없음'));
      else txt = fmt(v * d[4], d[3]) + ' ' + d[2];
      h += '<div class="mon"><span class="r">' + d[0] + '<span class="sig">' + esc(d[1]) + '</span></span><span class="n">' + txt + '</span></div>';
    });
    for (k = 0; k < 4; k++) { var uv = r.mon[n * NMON + 12 + k]; if (uv !== 0) h += '<div class="mon"><span class="r">user[' + k + ']<span class="sig">사용자 채널</span></span><span class="n">' + (+uv.toPrecision(6)) + '</span></div>'; }
    $('io-mon').innerHTML = h;
  }
  function stepCursor(d) {
    var e = state.res[state.tab]; if (!e || !e.r) return;
    var n = clamp(isrAt(e.r, state.cursor) + d, 0, e.r.n - 1);
    state.cursor = e.r.tk[n]; renderInterface(); drawOverlays();
  }

  /* ════════ 우: 코드 ════════ */
  var KW = /^(void|char|short|int|long|float|double|signed|unsigned|struct|enum|typedef|static|extern|const|volatile|inline|if|else|for|while|do|switch|case|default|break|continue|return|sizeof|float32|Uint16|int16|Uint32|int32|PI_t|__interrupt|uint16_t|uint32_t|int16_t|int32_t|bool)$/;
  var REG = /^(EPwm[123]Regs|AdcaResultRegs|Sys|Cmd|Mon)$/;
  function highlight(src) {
    var out = [], inC = false;
    src.split('\n').forEach(function (line, idx) {
      var h = '', i = 0, n = line.length;
      if (!inC && /^\s*#/.test(line)) { var ci = line.indexOf('/*'); h = '<span class="pp">' + esc(ci < 0 ? line : line.slice(0, ci)) + '</span>'; i = ci < 0 ? n : ci; }
      while (i < n) {
        if (inC) { var e = line.indexOf('*/', i); if (e < 0) { h += '<span class="cm">' + esc(line.slice(i)) + '</span>'; i = n; } else { h += '<span class="cm">' + esc(line.slice(i, e + 2)) + '</span>'; i = e + 2; inC = false; } continue; }
        if (line.startsWith('/*', i)) { inC = true; h += '<span class="cm">/*</span>'; i += 2; continue; }
        if (line.startsWith('//', i)) { h += '<span class="cm">' + esc(line.slice(i)) + '</span>'; i = n; continue; }
        var m = /^[A-Za-z_]\w*/.exec(line.slice(i));
        if (m) { var w = m[0]; h += KW.test(w) ? '<span class="kw">' + w + '</span>' : (REG.test(w) ? '<span class="rg">' + w + '</span>' : esc(w)); i += w.length; continue; }
        h += esc(line[i]); i++;
      }
      var stage = /^\s*\/\*\s*\[\d+\]/.test(line);
      out.push('<span class="ln' + (stage ? ' stage' : '') + '" data-n="' + (idx + 1) + '">' + (h || ' ') + '</span>');
    });
    return out.join('');
  }
  function filesFor(tab) { return [CTRL[tab].file, 'ctrl_lib.h', 'dsp.h', 'dsp_rt.c', 'plant.c']; }
  function renderTabs() {
    $('tabs').innerHTML = Object.keys(CTRL).map(function (c) {
      return '<button class="tab" role="tab" type="button" id="tab-' + c + '" data-c="' + c + '" aria-selected="' + (state.tab === c) + '"><i class="dot" style="background:var(' + CTRL[c].color + ')"></i>' +
        esc(CTRL[c].name) + ' <span class="cap" style="color:inherit;opacity:.8">' + esc(CTRL[c].note) + '</span></button>';
    }).join('');
    $('cmp').innerHTML = [['none', '없음']].concat(Object.keys(CTRL).map(function (c) { return [c, CTRL[c].name]; })).map(function (o) {
      return '<button type="button" data-v="' + o[0] + '" aria-pressed="' + (state.cmp === o[0]) + '"' + (o[0] === state.tab ? ' disabled style="opacity:.4"' : '') + '>' + esc(o[1]) + '</button>';
    }).join('');
  }
  function renderCode() {
    var main = CTRL[state.tab].file, file = state.file || main, isUserMain = state.tab === 'user' && file === main;
    $('files').innerHTML = filesFor(state.tab).map(function (f) { return '<button role="tab" type="button" data-f="' + f + '" aria-selected="' + (f === file) + '">' + f + '</button>'; }).join('');
    $('user-tools').hidden = !isUserMain;
    $('editor').hidden = !isUserMain;
    $('codebox').hidden = isUserMain;
    if (!isUserMain) $('u-log').hidden = true;
    var src = isUserMain ? $('editor').value : FILES[file];
    if (!isUserMain) $('code').innerHTML = highlight(src);
    var stages = file === main ? parseStages(src) : [];
    $('stages').innerHTML = stages.map(function (s) {
      var diff = state.tab !== 'user' && stageDiffers(s.n);
      return '<button class="stg' + (diff ? ' diff' : '') + '" type="button" data-line="' + s.line + '" title="' + esc(s.desc || s.title) + '"><b>' + s.n + '</b>' + esc(s.title) + '</button>';
    }).join('');
    renderCodeFoot();
  }
  function renderCodeFoot() {
    var main = CTRL[state.tab].file, file = state.file || main, src = (state.tab === 'user' && file === main) ? $('editor').value : FILES[file];
    var e = state.res[state.tab], notes = { 'ctrl_lib.h': '두 제어기가 함께 쓰는 PI와 보조 함수', 'dsp.h': '레지스터와 인터페이스 정의', 'dsp_rt.c': '레지스터 실체. 모든 제어기에 함께 컴파일됩니다', 'plant.c': '전기회로(EMT, 1 μs)·PWM·ADC 모델. 미리 컴파일해 둔 WebAssembly로 실행됩니다' };
    var foot = file + ' · ' + src.split('\n').length + '줄';
    if (file === main) {
      foot += state.tab === 'user' ? ' · 고친 뒤 “컴파일 · 실행”을 누르면 반영됩니다' : ' · 읽기 전용. 고쳐 보려면 사용자 탭에서 “' + CTRL[state.tab].name + ' 코드 가져오기”';
      if (e && e.r) foot += ' · WebAssembly ' + fmt(e.r.wasmBytes) + ' 바이트';
      if (state.tab !== 'user') foot += ' · 파란 테두리 단계는 ' + (state.tab === 'gfl' ? 'GFM' : 'GFL') + '과 코드가 다른 곳';
    } else foot += ' · ' + notes[file];
    $('code-foot').textContent = foot;
  }
  function gotoLine(line) {
    if (!$('editor').hidden) {
      var ed = $('editor'), pos = 0, lines = ed.value.split('\n'), i;
      for (i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i].length + 1;
      ed.focus(); ed.setSelectionRange(pos, pos + (lines[line - 1] || '').length);
      ed.scrollTop = Math.max(0, (line - 4) * 19);
      return;
    }
    var el = $('code').querySelector('.ln[data-n="' + line + '"]'); if (!el) return;
    $('codebox').scrollTop = Math.max(0, el.offsetTop - 60);
    el.classList.add('flash');
    setTimeout(function () { el.classList.remove('flash'); }, 1400);
  }
  function selectTab(c, keepFile) {
    if (c === state.tab && keepFile) return;
    var prev = state.tab;
    state.tab = c; if (!keepFile) state.file = null;
    if (state.cmp === c) state.cmp = prev;
    store('pcs-dsp-sim:tab', c);
    renderTabs(); renderCode(); renderPlant(); renderResults(); schedule(0);
  }
  function showUserLog(err, r) {
    var el = $('u-log');
    if ($('user-tools').hidden) { el.hidden = true; return; }
    el.hidden = false;
    if (err) {
      el.className = 'log err';
      var where = err.line ? (err.file || 'ctrl_user.c') + ':' + err.line : '';
      var mine = err.line && (!err.file || err.file === 'ctrl_user.c');
      el.innerHTML = (err.kind === 'compile' ? '컴파일 오류 ' : '실행 오류 ') + (mine ? '<button type="button" data-line="' + err.line + '">' + esc(where) + '</button>' : esc(where)) + (where ? ' — ' : '— ') + esc(err.message);
    } else if (r && r.trap) { el.className = 'log err'; el.textContent = r.trap + ' (t = ' + r.tStop.toFixed(4) + ' s)'; }
    else { el.className = 'log ok'; el.textContent = '컴파일 완료 · WebAssembly ' + fmt(r.wasmBytes) + ' 바이트 · epwm1_isr() ' + fmt(r.n) + '회 실행'; }
  }

  /* ════════ 알고리즘 경로 ════════ */
  function renderPath() {
    var ns = {}, h = '<div class="path-head"><span>단계</span><span><i class="dot" style="background:var(--s-gfl)"></i>GFL</span><span><i class="dot" style="background:var(--s-gfm)"></i>GFM</span></div>';
    STG.gfl.concat(STG.gfm).forEach(function (s) { ns[s.n] = 1; });
    Object.keys(ns).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) {
      var a = stageOf('gfl', n), b = stageOf('gfm', n), t = (a || b).title;
      h += '<div class="path-row"><div class="path-step"><span class="badge">' + (n < 10 ? '0' + n : n) + '</span><b>' + esc(t) + '</b></div>';
      if (!stageDiffers(n)) h += '<button class="cell same" type="button" data-c="both" data-n="' + n + '"><span class="who">GFL · GFM 같은 코드</span><span>' + esc(a.desc || a.title) + '</span></button>';
      else {
        h += '<button class="cell" type="button" data-c="gfl" data-n="' + n + '"><span class="who"><i class="dot" style="background:var(--s-gfl)"></i>GFL</span><span>' + esc(a ? (a.desc || a.title) : '이 단계 없음') + '</span></button>';
        h += '<button class="cell" type="button" data-c="gfm" data-n="' + n + '"><span class="who"><i class="dot" style="background:var(--s-gfm)"></i>GFM</span><span>' + esc(b ? (b.desc || b.title) : '이 단계 없음') + '</span></button>';
      }
      h += '</div>';
    });
    $('path').innerHTML = h;
  }

  /* ════════ 스코프 ════════ */
  var PLOTS = [
    { id: 'i1', title: '인버터 전류 i₁ · a상', unit: 'A', dec: 0, log: function (L) { return L.i1al; }, limit: true },
    { id: 'vc', title: '출력 버스 전압 v_C · a상', unit: 'V', dec: 0, log: function (L) { return L.vcal; }, refLog: function (L) { return L.vgal; }, refName: '계통 전원 전압' },
    { id: 'p', title: '출력 유효전력 P', unit: 'kW', dec: 1, calc: function (L, k) { return 1.5e-3 * (L.vcal[k] * L.i2al[k] + L.vcbe[k] * L.i2be[k]); }, refCtl: function (r, n) { return r.pref[n] * 1e-3; }, refName: 'P 지령' },
    { id: 'q', title: '출력 무효전력 Q', unit: 'kvar', dec: 1, calc: function (L, k) { return 1.5e-3 * (L.vcbe[k] * L.i2al[k] - L.vcal[k] * L.i2be[k]); }, refCtl: function (r, n) { return r.qref[n] * 1e-3; }, refName: 'Q 지령' },
    { id: 'f', title: '제어 기준 주파수', unit: 'Hz', dec: 3, ctl: function (r, n) { return r.mon[n * NMON + 1]; }, refT: function (t) { var p = state.p; return p.F_GRID + (p.SCENARIO === 2 && t >= p.T_EV ? p.DF_HZ : 0); }, refName: '계통 주파수' },
    { id: 'pwm', title: 'PWM · 캐리어와 a상 비교값', unit: '카운트', dec: 0, pwm: true }
  ];
  var VIEWS = [['all', '전체'], ['ev', '외란 전후'], ['cyc', '커서 주변 2주기'], ['pwm', '커서 주변 PWM 6주기']];
  var PAD = { l: 58, r: 14, t: 8, b: 22 };
  function buildPlots() {
    $('plots').innerHTML = PLOTS.map(function (p) {
      return '<div class="plot"><div class="plot-h"><h3>' + esc(p.title) + ' <span class="cap">[' + p.unit + ']</span></h3><span class="read" id="rd-' + p.id + '"></span></div>' +
        '<div class="cv' + (p.pwm ? ' tall' : '') + '" id="cv-' + p.id + '"><canvas role="img" aria-label="' + esc(p.title) + '"></canvas><canvas aria-hidden="true"></canvas></div></div>';
    }).join('');
    PLOTS.forEach(function (p) {
      var box = $('cv-' + p.id), over = box.lastChild, drag = null;
      p.base = box.firstChild; p.over = over;
      function tAt(ev) { var r = over.getBoundingClientRect(); return state.view[0] + clamp((ev.clientX - r.left - PAD.l) / (r.width - PAD.l - PAD.r), 0, 1) * (state.view[1] - state.view[0]); }
      over.addEventListener('pointermove', function (ev) { if (!state.view) return; state.hover = tAt(ev); if (drag) drag.t1 = state.hover; drawOverlays(drag); });
      over.addEventListener('pointerleave', function () { state.hover = null; drawOverlays(drag); });
      over.addEventListener('pointerdown', function (ev) { if (!state.view) return; if (ev.pointerType !== 'touch') { drag = { x0: ev.clientX, t0: tAt(ev), t1: tAt(ev) }; over.setPointerCapture(ev.pointerId); } });
      over.addEventListener('pointerup', function (ev) {
        if (!state.view) return;
        var t = tAt(ev);
        if (drag && Math.abs(ev.clientX - drag.x0) > 8) { var a = Math.min(drag.t0, t), b = Math.max(drag.t0, t); if (b - a > 2e-6) setView([a, b]); }
        else { state.cursor = t; renderInterface(); }
        drag = null; drawOverlays();
      });
      over.addEventListener('dblclick', function () { setView([0, state.p.T_END]); });
    });
    $('views').innerHTML = VIEWS.map(function (v) { return '<button class="chip" type="button" data-v="' + v[0] + '">' + esc(v[1]) + '</button>'; }).join('');
  }
  function setView(v) { state.view = [Math.max(0, v[0]), Math.min(state.p.T_END, v[1])]; drawPlots(); }
  function presetView(k) {
    var p = state.p, c = state.cursor == null ? p.T_EV : state.cursor, e = state.res[state.tab], Tsw = e && e.r ? 1 / e.r.meta.fsw : 1 / p.F_SW;
    if (k === 'all') setView([0, p.T_END]);
    else if (k === 'ev') setView(defaultView());
    else if (k === 'cyc') setView([c - 1 / p.F_NOM, c + 1 / p.F_NOM]);
    else setView([c - 3 * Tsw, c + 3 * Tsw]);
  }

  /* 한 계열을 화면 열(px)마다 처음·최소·최대·마지막 값으로 줄인다 */
  function bin(kind, r, get, t0, t1, pw) {
    var first = new Float32Array(pw), last = new Float32Array(pw), mn = new Float32Array(pw), mx = new Float32Array(pw), has = new Uint8Array(pw);
    var lo = Infinity, hi = -Infinity, k = pw / (t1 - t0), i, v, px, a, b, t;
    if (kind === 'log') { a = Math.max(0, Math.floor(t0 / r.logDt) - 1); b = Math.min(r.nlog - 1, Math.ceil(t1 / r.logDt) + 1); }
    else { a = Math.max(0, isrAt(r, t0) - 1); b = Math.min(r.n - 1, isrAt(r, t1) + 1); }
    for (i = a; i <= b; i++) {
      t = kind === 'log' ? i * r.logDt : r.tk[i];
      px = Math.floor((t - t0) * k); if (px < 0) px = 0; else if (px >= pw) px = pw - 1;
      v = get(i);
      if (v !== v) continue;
      if (!has[px]) { has[px] = 1; first[px] = mn[px] = mx[px] = v; } else { if (v < mn[px]) mn[px] = v; if (v > mx[px]) mx[px] = v; }
      last[px] = v;
      if (t >= t0 && t <= t1) { if (v < lo) lo = v; if (v > hi) hi = v; }
    }
    return { first: first, last: last, mn: mn, mx: mx, has: has, lo: lo, hi: hi };
  }
  function nice(lo, hi, n) {
    if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1; }
    if (hi - lo < 1e-9) { var c = Math.abs(lo) * 0.01 + 1e-3; lo -= c; hi += c; }
    var pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    var raw = (hi - lo) / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), st = [1, 2, 2.5, 5, 10].map(function (x) { return x * mag; }).filter(function (x) { return x >= raw; })[0];
    return { lo: Math.floor(lo / st) * st, hi: Math.ceil(hi / st) * st, step: st };
  }
  function tickText(v, step) { var d = step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step) + 0.001)); return v.toFixed(d); }
  function setup(cv) {
    var dpr = window.devicePixelRatio || 1, W = cv.clientWidth, Hh = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(Hh * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(Hh * dpr); }
    var g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, Hh);
    return { g: g, W: W, H: Hh, pw: Math.max(10, Math.floor(W - PAD.l - PAD.r)), ph: Hh - PAD.t - PAD.b };
  }
  function drawBinned(g, b, X0, Y, color, dash, width) {
    g.strokeStyle = color; g.lineWidth = width; g.setLineDash(dash || []); g.lineJoin = 'round';
    g.beginPath();
    var started = false;
    for (var px = 0; px < b.has.length; px++) {
      if (!b.has[px]) continue;
      var x = X0 + px + 0.5;
      if (!started) { g.moveTo(x, Y(b.first[px])); started = true; } else g.lineTo(x, Y(b.first[px]));
      if (b.mn[px] !== b.mx[px]) { g.lineTo(x, Y(b.mn[px])); g.lineTo(x, Y(b.mx[px])); g.lineTo(x, Y(b.last[px])); }
    }
    g.stroke(); g.setLineDash([]);
  }
  function drawPlots() {
    if (!state.view) return;
    var t0 = state.view[0], t1 = state.view[1], list = shown().filter(function (c) { return state.res[c] && state.res[c].r && state.res[c].r.n > 0; });
    var ink = css('--ink'), body = css('--body'), grid = css('--grid'), ref = css('--ref'), errc = css('--error'), mono = css('--mono') || 'monospace';
    document.querySelectorAll('#views .chip').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
    PLOTS.forEach(function (p) {
      var s = setup(p.base), g = s.g, pw = s.pw, ph = s.ph, X0 = PAD.l, series = [], lo = Infinity, hi = -Infinity, prim = list.length ? state.res[list[0]].r : null;
      p.geom = { pw: pw, ph: ph, W: s.W, H: s.H };
      p.series = [];
      g.font = '11px ' + mono; g.textBaseline = 'middle';
      if (prim && prim.n === 0) prim = null;
      if (!prim) { g.fillStyle = body; g.textAlign = 'center'; g.fillText(state.res[state.tab] && state.res[state.tab].error ? '실행 결과가 없습니다' : '계산 중…', X0 + pw / 2, PAD.t + ph / 2); return; }
      var Tsw = 1 / prim.meta.fsw, pwmOk = p.pwm && (t1 - t0) <= 80 * Tsw;
      if (p.pwm) {
        if (!pwmOk) { g.fillStyle = body; g.textAlign = 'center'; g.fillText('“커서 주변 PWM 6주기”로 확대하면 캐리어와 비교값이 보입니다', X0 + pw / 2, PAD.t + ph / 2); p.ax = null; return; }
        lo = 0; hi = prim.meta.tbprd;
      } else {
        list.forEach(function (c) {
          var r = state.res[c].r, get, kind = 'log';
          if (p.log) { var arr = p.log(r.log); get = function (i) { return arr[i]; }; }
          else if (p.calc) { var L = r.log; get = function (i) { return p.calc(L, i); }; }
          else { kind = 'ctl'; get = function (i) { return p.ctl(r, i); }; }
          var b = bin(kind, r, get, t0, t1, pw);
          series.push({ c: c, b: b, r: r, kind: kind, get: get });
          if (b.lo < lo) lo = b.lo; if (b.hi > hi) hi = b.hi;
        });
        if (p.refLog) { var ra = p.refLog(prim.log); p.refB = bin('log', prim, function (i) { return ra[i]; }, t0, t1, pw); }
        else if (p.refCtl) p.refB = bin('ctl', prim, function (i) { return p.refCtl(prim, i); }, t0, t1, pw);
        else p.refB = null;
        if (p.refB) { if (p.refB.lo < lo) lo = p.refB.lo; if (p.refB.hi > hi) hi = p.refB.hi; }
        if (p.refT) { [t0, t1, state.p.T_EV].forEach(function (t) { var v = p.refT(t); if (v < lo) lo = v; if (v > hi) hi = v; }); }
        if (p.id === 'f' && hi - lo < 0.02) { lo -= 0.01; hi += 0.01; }
      }
      p.series = series;
      var ax = p.pwm ? { lo: -0.22 * hi, hi: 1.06 * hi, step: hi / 2, fixed: [0, hi / 2, hi] } : nice(lo, hi, 4), Y = function (v) { return PAD.t + (1 - (v - ax.lo) / (ax.hi - ax.lo)) * ph; }, X = function (t) { return X0 + (t - t0) / (t1 - t0) * pw; };
      p.ax = ax;
      /* 격자와 눈금 */
      g.strokeStyle = grid; g.lineWidth = 1; g.fillStyle = body; g.textAlign = 'right';
      var yt = ax.fixed || [], v;
      if (!ax.fixed) for (v = ax.lo; v <= ax.hi + ax.step * 0.01; v += ax.step) yt.push(v);
      yt.forEach(function (v) { var yy = Math.round(Y(v)) + 0.5; g.beginPath(); g.moveTo(X0, yy); g.lineTo(X0 + pw, yy); g.stroke(); g.fillText(ax.fixed ? String(Math.round(v)) : tickText(v, ax.step), X0 - 6, yy); });
      var span = t1 - t0, ts = [1, 2, 5, 10, 20, 50].map(function (m) { return m * Math.pow(10, Math.floor(Math.log10(span / 8))); }).filter(function (x) { return span / x <= Math.max(2, Math.min(7, Math.floor(pw / 80))); })[0] || span / 2;
      var ms = span < 0.05, nt = 0;
      g.textBaseline = 'top';
      for (var tt = Math.ceil(t0 / ts - 1e-9) * ts; tt <= t1 + ts * 1e-6; tt += ts, nt++) {
        var xx = Math.round(X(tt)) + 0.5; g.beginPath(); g.moveTo(xx, PAD.t); g.lineTo(xx, PAD.t + ph); g.stroke();
        var lab = ms ? tickText(tt * 1e3, ts * 1e3) : tickText(tt, ts), lastTick = tt + ts > t1 + ts * 1e-6;
        g.textAlign = xx > X0 + pw - 30 ? 'right' : (xx < X0 + 20 ? 'left' : 'center');
        g.fillText(lab + (lastTick ? (ms ? ' ms' : ' s') : ''), xx, PAD.t + ph + 5);
      }
      g.textBaseline = 'middle';
      /* 외란 시각 */
      if (state.p.SCENARIO !== 0 && state.p.T_EV >= t0 && state.p.T_EV <= t1) {
        var xe = Math.round(X(state.p.T_EV)) + 0.5; g.strokeStyle = ref; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(xe, PAD.t); g.lineTo(xe, PAD.t + ph); g.stroke(); g.setLineDash([]);
        if (p.id === 'i1' && pw > 420) { g.fillStyle = body; g.textAlign = xe > X0 + pw - 40 ? 'right' : 'left'; g.fillText('외란', xe + (xe > X0 + pw - 40 ? -4 : 4), PAD.t + 7); }
      }
      g.save(); g.beginPath(); g.rect(X0, PAD.t, pw, ph); g.clip();
      if (p.pwm) drawPwm(g, prim, t0, t1, X, Y, X0, pw, ph, ref, css(CTRL[list[0]].color));
      else {
        if (p.refB) drawBinned(g, p.refB, X0, Y, ref, [5, 4], 1.25);
        if (p.refT) { g.strokeStyle = ref; g.setLineDash([5, 4]); g.lineWidth = 1.25; g.beginPath(); g.moveTo(X0, Y(p.refT(t0))); if (state.p.T_EV > t0 && state.p.T_EV < t1) { g.lineTo(X(state.p.T_EV), Y(p.refT(t0))); g.lineTo(X(state.p.T_EV), Y(p.refT(t1))); } g.lineTo(X0 + pw, Y(p.refT(t1))); g.stroke(); g.setLineDash([]); }
        if (p.limit) {
          var im = state.p.I_MAX_PU * prim.meta.Ipk;
          [im, -im].forEach(function (lv, k) {
            if (lv > ax.hi || lv < ax.lo) return;
            g.strokeStyle = errc; g.setLineDash([6, 4]); g.lineWidth = 1.25; g.beginPath(); g.moveTo(X0, Y(lv)); g.lineTo(X0 + pw, Y(lv)); g.stroke(); g.setLineDash([]);
            if (k === 0) { g.fillStyle = body; g.textAlign = 'right'; g.fillText('전류 지령 상한 ±' + fmt(im) + ' A', X0 + pw - 6, Y(lv) - 8 > PAD.t + 6 ? Y(lv) - 8 : Y(lv) + 9); }
          });
        }
        for (var q = series.length - 1; q >= 0; q--) drawBinned(g, series[q].b, X0, Y, css(CTRL[series[q].c].color), null, 2);
      }
      g.restore();
    });
    drawOverlays();
  }
  function drawPwm(g, r, t0, t1, X, Y, X0, pw, ph, ref, color) {
    var m = r.meta, Tsw = 1 / m.fsw, Th = Tsw / 2, h0 = Math.floor(t0 / Th) - 1, h1 = Math.ceil(t1 / Th) + 1, h, t;
    /* 캐리어: 골과 정점을 잇는 삼각파 */
    g.strokeStyle = ref; g.lineWidth = 1.25; g.beginPath();
    for (h = h0; h <= h1; h++) { t = h * Th; var yv = Y(h % 2 === 0 ? 0 : m.tbprd); if (h === h0) g.moveTo(X(t), yv); else g.lineTo(X(t), yv); }
    g.stroke();
    /* 적용 중인 비교값(계단)과 게이트 */
    var n0 = Math.max(0, isrAt(r, t0) - 1), n1 = Math.min(r.n - 1, isrAt(r, t1) + 1), n;
    g.strokeStyle = color; g.lineWidth = 2; g.beginPath();
    for (n = n0; n <= n1; n++) {
      var act = r.cmp[Math.max(0, n - 1) * 3], ta = r.tk[n], tb = n + 1 < r.n ? r.tk[n + 1] : ta + m.Tctrl, yy = Y(act);
      if (n === n0) g.moveTo(X(ta), yy); else g.lineTo(X(ta), yy);
      g.lineTo(X(tb), yy);
    }
    g.stroke();
    g.fillStyle = color; g.globalAlpha = 0.85;
    var yg = PAD.t + ph - 12;
    for (h = h0; h <= h1; h++) {
      t = h * Th; if (t < 0) continue;
      var k = isrAt(r, t + Th * 0.5), d = clamp(r.cmp[Math.max(0, k - 1) * 3] / m.tbprd, 0, 1);
      var a = h % 2 === 0 ? t : t + (1 - d) * Th, b = h % 2 === 0 ? t + d * Th : t + Th;
      if (b > a) g.fillRect(X(a), yg, Math.max(0.5, X(b) - X(a)), 8);
    }
    g.globalAlpha = 1;
    g.fillStyle = css('--body'); g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText('a상 상단 스위치 ON', X0 + 6, yg - 9);
  }
  function drawOverlays(drag) {
    PCS.onCursor.forEach(function (f) { f(); });
    if (!state.view) return;
    var t0 = state.view[0], t1 = state.view[1], ink = css('--ink'), ref = css('--ref');
    PLOTS.forEach(function (p) {
      if (!p.over) return;
      var s = setup(p.over), g = s.g, X = function (t) { return PAD.l + (t - t0) / (t1 - t0) * s.pw; };
      if (p.pwm && !p.ax) { $('rd-' + p.id).textContent = ''; return; }
      if (drag) { g.fillStyle = ref; g.globalAlpha = 0.18; g.fillRect(X(Math.min(drag.t0, drag.t1)), PAD.t, Math.abs(X(drag.t1) - X(drag.t0)), s.ph); g.globalAlpha = 1; }
      if (state.cursor != null && state.cursor >= t0 && state.cursor <= t1) { var xc = Math.round(X(state.cursor)) + 0.5; g.strokeStyle = ink; g.lineWidth = 1.5; g.beginPath(); g.moveTo(xc, PAD.t); g.lineTo(xc, PAD.t + s.ph); g.stroke(); }
      var t = state.hover;
      if (t != null && t >= t0 && t <= t1) { var xh = Math.round(X(t)) + 0.5; g.strokeStyle = ink; g.lineWidth = 1; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(xh, PAD.t); g.lineTo(xh, PAD.t + s.ph); g.stroke(); g.setLineDash([]); }
      var rt = t != null ? t : state.cursor, rd = $('rd-' + p.id), parts = [];
      if (rt == null || !p.series) { rd.textContent = ''; return; }
      p.series.forEach(function (sr) {
        var i = sr.kind === 'log' ? clamp(Math.round(rt / sr.r.logDt), 0, sr.r.nlog - 1) : isrAt(sr.r, rt), v = sr.get(i);
        parts.push('<i style="background:var(' + CTRL[sr.c].color + ')"></i>' + esc(CTRL[sr.c].name) + ' ' + fmt(v, p.dec));
        if (p.over && t != null && p.ax) { var y = PAD.t + (1 - (v - p.ax.lo) / (p.ax.hi - p.ax.lo)) * s.ph; g.fillStyle = css(CTRL[sr.c].color); g.strokeStyle = css('--chart'); g.lineWidth = 2; g.beginPath(); g.arc(X(rt), y, 4, 0, 6.2832); g.fill(); g.stroke(); }
      });
      if (p.pwm) { var e = state.res[shown()[0]]; if (e && e.r && p.ax) { var n = isrAt(e.r, rt); parts.push(' · 적용 중인 CMPA ' + e.r.cmp[Math.max(0, n - 1) * 3] + ' / TBPRD ' + e.r.meta.tbprd); } }
      rd.innerHTML = parts.length ? 't ' + (t1 - t0 < 0.05 ? (rt * 1e3).toFixed(4) + ' ms' : rt.toFixed(4) + ' s') + parts.join('') : '';
    });
  }
  function renderSummary() {
    var list = shown(), names = { ok: ['안정', 'pos'], ilimit: ['전류 제한 중', 'err'], vsat: ['전압 포화', 'err'], unstable: ['불안정', 'err'], diverged: ['발산', 'err'], error: ['오류', 'err'] };
    function cell(c, f) { var e = state.res[c]; if (!e) return '…'; if (e.r && e.r.n === 0) return f === 0 ? '<span class="tag err">실행 오류</span>' : '—'; if (e.error) return f === 0 ? '<span class="tag err">' + (e.error.kind === 'compile' ? '컴파일 오류' : '실행 오류') + '</span>' : '—'; return f(e); }
    var rows = [
      ['상태', 0, function (e) { var n = names[e.sum.status] || names.error; return '<span class="tag ' + n[1] + '">' + n[0] + '</span>'; }],
      ['외란 뒤 i₁ 피크', 1, function (e) { var lim = state.p.I_MAX_PU; return fmt(e.sum.peak) + ' A (' + fmt(e.sum.peakPu, 2) + ' pu)' + (e.sum.peakPu > lim * 1.02 ? ' · 지령 상한 넘음' : ''); }],
      ['마지막 0.15 s 평균 P', 1, function (e) { return fmt(e.sum.P / 1e3, 1) + ' kW'; }],
      ['마지막 0.15 s 평균 Q', 1, function (e) { return fmt(e.sum.Q / 1e3, 1) + ' kvar'; }],
      ['제어 기준 주파수', 1, function (e) { return fmt(e.sum.f, 3) + ' Hz'; }],
      ['출력 버스 전압', 1, function (e) { return fmt(e.sum.V, 3) + ' pu'; }],
      ['출력 전류 i₂ 왜곡률', 1, function (e) { return isFinite(e.thd) ? fmt(e.thd * 100, 2) + ' %' : '—'; }]
    ];
    var h = '<thead><tr><th>모의 끝(t = ' + (+state.p.T_END.toFixed(2)) + ' s) 기준</th>' + list.map(function (c) { return '<th><i class="dot" style="background:var(' + CTRL[c].color + ')"></i> ' + esc(CTRL[c].name) + '</th>'; }).join('') + '</tr></thead><tbody>';
    rows.forEach(function (rw) { h += '<tr><td>' + rw[0] + '</td>' + list.map(function (c) { return '<td' + (rw[1] ? ' class="num"' : '') + '>' + (rw[1] ? cell(c, rw[2]) : (state.res[c] && (state.res[c].error || (state.res[c].r && state.res[c].r.n === 0)) ? cell(c, 0) : cell(c, rw[2]))) + '</td>'; }).join('') + '</tr>'; });
    $('sum').innerHTML = h + '</tbody>';
    $('legend').innerHTML = list.map(function (c) { return '<span><i class="sw" style="border-color:var(' + CTRL[c].color + ')"></i>' + esc(CTRL[c].name) + '</span>'; }).join('') +
      '<span><i class="sw dash" style="border-color:var(--ref)"></i>지령 · 계통 · 캐리어</span><span><i class="sw dash" style="border-color:var(--error)"></i>전류 지령 상한</span><span><i class="sw" style="border-color:var(--ink);border-top-width:1.5px"></i>커서</span>';
  }
  function renderResults() { renderInterface(); renderSummary(); renderCodeFoot(); drawPlots(); PCS.onResults.forEach(function (f) { f(); }); }
  PCS.setCursor = function (t) { state.cursor = t; renderInterface(); drawOverlays(); };

  /* ════════ 이벤트 ════════ */
  function bind() {
    $('scen').innerHTML = SCEN.map(function (s) { return '<button class="chip" type="button" data-v="' + s[0] + '">' + esc(s[1]) + '</button>'; }).join('');
    function syncScen() { document.querySelectorAll('#scen .chip').forEach(function (b) { b.setAttribute('aria-pressed', String(+b.dataset.v === state.p.SCENARIO)); }); }
    syncScen();
    $('scen').addEventListener('click', function (e) { var b = e.target.closest('.chip'); if (!b) return; state.p.SCENARIO = +b.dataset.v; syncScen(); if (state.p.SCENARIO === 5 || state.p.SCENARIO === 4 || state.p.SCENARIO === 3) $('more').open = true; schedule(0); });
    $('tabs').addEventListener('click', function (e) { var b = e.target.closest('.tab'); if (b) selectTab(b.dataset.c); });
    $('files').addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; state.file = b.dataset.f; renderCode(); if (state.tab === 'user') { var en = state.res.user; if (en) showUserLog(en.error, en.r); } });
    $('stages').addEventListener('click', function (e) { var b = e.target.closest('.stg'); if (b) gotoLine(+b.dataset.line); });
    $('path').addEventListener('click', function (e) {
      var b = e.target.closest('.cell'); if (!b) return;
      var c = b.dataset.c === 'both' ? (state.tab === 'gfm' ? 'gfm' : 'gfl') : b.dataset.c, st = stageOf(c, +b.dataset.n);
      if (!st) return;
      if (state.tab !== c || state.file) { state.file = null; if (state.tab !== c) selectTab(c); else renderCode(); }
      gotoLine(st.line);
      $('codebox').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    $('cmp').addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b || b.disabled) return; state.cmp = b.dataset.v; renderTabs(); renderSummary(); schedule(0); });
    $('views').addEventListener('click', function (e) { var b = e.target.closest('.chip'); if (!b) return; presetView(b.dataset.v); b.setAttribute('aria-pressed', 'true'); });
    $('reset').addEventListener('click', function () { var sc = state.p.SCENARIO; state.p = Object.assign({}, H.DEFAULTS, { SCENARIO: sc }); state.view = null; afterParam(); });
    $('cur-lab').addEventListener('click', function (e) { if (e.target.id === 'cur-prev') stepCursor(-1); else if (e.target.id === 'cur-next') stepCursor(1); });
    /* 표의 행과 회로도의 센서를 서로 강조 */
    function hot(key, on) {
      document.querySelectorAll('.sch .sen').forEach(function (g) { g.classList.toggle('hot', on && g.dataset.s === key); });
      document.querySelectorAll('#io-adc tr[data-s]').forEach(function (tr) { tr.classList.toggle('hot', on && tr.dataset.s === key); });
    }
    ['io-adc', 'schematic'].forEach(function (id) {
      $(id).addEventListener('pointerover', function (e) { var t = e.target.closest('[data-s]'); if (t) hot(t.dataset.s, true); });
      $(id).addEventListener('pointerout', function (e) { var t = e.target.closest('[data-s]'); if (t) hot(t.dataset.s, false); });
    });
    /* 사용자 편집기 */
    var ed = $('editor');
    ed.value = state.userSrc;
    ed.addEventListener('input', function () { state.userSrc = ed.value; store('pcs-dsp-sim:user', ed.value); clearTimeout(ed._t); ed._t = setTimeout(renderCode, 400); });
    ed.addEventListener('keydown', function (e) {
      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); var s = ed.selectionStart; ed.setRangeText('    ', s, ed.selectionEnd, 'end'); ed.dispatchEvent(new Event('input')); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('u-run').click(); }
    });
    $('u-run').addEventListener('click', function () { state.userRun = ed.value; var l = $('u-log'); l.hidden = false; l.className = 'log'; l.textContent = '컴파일 중…'; renderPlant(); schedule(0); });
    function loader(btn, text, label) {
      btn.addEventListener('click', function () {
        if (ed.value !== text && ed.value !== FILES['ctrl_user.c'] && ed.value !== FILES['ctrl_gfl.c'] && ed.value !== FILES['ctrl_gfm.c'] && !btn._armed) {
          btn._armed = true; btn.textContent = '지금 코드를 지우고 가져오기'; setTimeout(function () { btn._armed = false; btn.textContent = label; }, 4000); return;
        }
        btn._armed = false; btn.textContent = label;
        ed.value = text; ed.dispatchEvent(new Event('input')); ed.scrollTop = 0; $('u-run').click();
      });
    }
    loader($('u-gfl'), FILES['ctrl_gfl.c'], 'GFL 코드 가져오기');
    loader($('u-gfm'), FILES['ctrl_gfm.c'], 'GFM 코드 가져오기');
    loader($('u-tpl'), FILES['ctrl_user.c'], '골격으로 되돌리기');
    $('u-log').addEventListener('click', function (e) { var b = e.target.closest('button[data-line]'); if (b) gotoLine(+b.dataset.line); });
    var rz;
    window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(drawPlots, 100); });
    if (window.matchMedia) { var mq = window.matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', drawPlots); }
    new MutationObserver(drawPlots).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  /* ════════ 시작 ════════ */
  try { new WebAssembly.Module(b64(DATA.plant)); }
  catch (e) {
    $('banner').hidden = false;
    $('banner').textContent = '이 화면에서는 WebAssembly 실행이 막혀 있어 모의를 돌리지 못합니다 (' + String((e && e.message) || e) + '). 코드와 설명은 그대로 볼 수 있습니다. 파일을 내려받아 브라우저에서 직접 열면 실행됩니다.';
  }
  var saved = store('pcs-dsp-sim:tab');
  if (saved && CTRL[saved]) { state.tab = saved; if (state.cmp === saved) state.cmp = saved === 'gfm' ? 'gfl' : 'gfm'; }
  buildSpec(); buildPlots(); bind(); syncSpec(); renderTabs(); renderPath(); renderPlant(); renderCode(); renderSummary();
  schedule(0);
})();
