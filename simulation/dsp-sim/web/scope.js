/* scope.js ─ 오실로스코프 창: ADC 결과와 내부 변수를 채널별 레인으로 본다
 *
 * 시간축은 전기회로 연산(1 μs) N 스텝에 한 번 가져온 점이다. N = 16, 32, …, 1024.
 *   회로의 실제 값   : 플랜트가 16스텝마다 캡처해 둔 것(r.cap)을 N/16 간격으로 건너뛴다
 *   ADC·내부 변수    : ISR 마다 갱신되므로, 가져오는 시각에 레지스터에 들어 있던 값(직전 ISR 의 값)이다
 * 새 창을 열 수 있으면 별도 창으로, 막혀 있으면 화면 위에 뜨는 창으로 연다.
 */
(function () {
  'use strict';
  var PCS = self.PCS, state = PCS.state, CTRL = PCS.CTRL, fmt = PCS.fmt, esc = PCS.esc, NMON = PCS.NMON, NADC = PCS.NADC;
  var DECS = [16, 32, 64, 128, 256, 512, 1024], COLORS = ['#699bed', '#7bae21', '#de6cbc'], SQ3_2 = 0.8660254;

  function adc(k, kind) {
    return function (r, n) {
      var c = r.adc[n * NADC + k], m = r.meta;
      return kind === 'I' ? (c - 2048) / 2048 * m.Ifs : (kind === 'V' ? (c - 2048) / 2048 * m.Vfs : c / 4096 * m.Vdcfs);
    };
  }
  function mon(i, k) { return function (r, n) { return r.mon[n * NMON + i] * (k || 1); }; }
  /* 레인: 단위가 같은 신호끼리 묶는다. kind 'isr' = ISR 마다 갱신되는 값, 'cap' = 회로의 실제 값 */
  var LANES = [
    { id: 'i1', group: 'ADC', title: 'ADC · i₁', unit: 'A', on: true, tr: [['ADCRESULT0 · a상', 'isr', adc(0, 'I')], ['ADCRESULT1 · b상', 'isr', adc(1, 'I')], ['회로의 실제 i₁ a상', 'cap', function (c, j) { return c.i1al[j]; }]] },
    { id: 'i2', group: 'ADC', title: 'ADC · i₂', unit: 'A', on: false, tr: [['ADCRESULT2 · a상', 'isr', adc(2, 'I')], ['ADCRESULT3 · b상', 'isr', adc(3, 'I')], ['회로의 실제 i₂ a상', 'cap', function (c, j) { return c.i2al[j]; }]] },
    { id: 'vc', group: 'ADC', title: 'ADC · v_C 선간', unit: 'V', on: true, tr: [['ADCRESULT4 · ab', 'isr', adc(4, 'V')], ['ADCRESULT5 · bc', 'isr', adc(5, 'V')], ['회로의 실제 v_C ab', 'cap', function (c, j) { return 1.5 * c.vcal[j] - SQ3_2 * c.vcbe[j]; }]] },
    { id: 'vg', group: 'ADC', title: 'ADC · v_grid 선간', unit: 'V', on: false, tr: [['ADCRESULT6 · ab', 'isr', adc(6, 'V')], ['ADCRESULT7 · bc', 'isr', adc(7, 'V')]] },
    { id: 'vdc', group: 'ADC', title: 'ADC · Vdc', unit: 'V', on: false, tr: [['ADCRESULT8', 'isr', adc(8, 'D')]] },
    { id: 'th', group: '내부 변수', title: 'Mon.theta · 각도', unit: 'rad', on: true, tr: [['theta', 'isr', mon(0)]] },
    { id: 'f', group: '내부 변수', title: 'Mon.freq · 주파수', unit: 'Hz', on: false, tr: [['freq', 'isr', mon(1)]] },
    { id: 'p', group: '내부 변수', title: '유효전력', unit: 'kW', on: true, tr: [['Mon.P', 'isr', mon(2, 1e-3)], ['Cmd.P_ref', 'isr', function (r, n) { return r.pref[n] * 1e-3; }]] },
    { id: 'q', group: '내부 변수', title: '무효전력', unit: 'kvar', on: false, tr: [['Mon.Q', 'isr', mon(3, 1e-3)], ['Cmd.Q_ref', 'isr', function (r, n) { return r.qref[n] * 1e-3; }]] },
    { id: 'vdq', group: '내부 변수', title: 'v_C dq', unit: 'V', on: false, tr: [['Mon.vd', 'isr', mon(4)], ['Mon.vq', 'isr', mon(5)]] },
    { id: 'id', group: '내부 변수', title: 'i₁ d축', unit: 'A', on: true, tr: [['Mon.id', 'isr', mon(6)], ['Mon.id_ref', 'isr', mon(8)]] },
    { id: 'iq', group: '내부 변수', title: 'i₁ q축', unit: 'A', on: false, tr: [['Mon.iq', 'isr', mon(7)], ['Mon.iq_ref', 'isr', mon(9)]] },
    { id: 'e', group: '내부 변수', title: 'Mon.E · 내부 전압 크기', unit: 'V', on: false, tr: [['E', 'isr', mon(10)]] },
    { id: 'lim', group: '내부 변수', title: 'Mon.lim · 제한 상태', unit: '', on: false, tr: [['lim (1 전류, 2 전압)', 'isr', mon(11)]] },
    { id: 'usr', group: '내부 변수', title: 'Mon.user[0…2]', unit: '', on: false, tr: [['user[0]', 'isr', mon(12)], ['user[1]', 'isr', mon(13)], ['user[2]', 'isr', mon(14)]] },
    { id: 'cmp', group: 'PWM', title: '비교값 CMPA', unit: '카운트', on: true, tr: [['EPwm1 · a상', 'isr', function (r, n) { return r.cmp[n * 3]; }], ['EPwm2 · b상', 'isr', function (r, n) { return r.cmp[n * 3 + 1]; }], ['EPwm3 · c상', 'isr', function (r, n) { return r.cmp[n * 3 + 2]; }]] }
  ];

  var CSS = [
    '.sc-app{--bg:#0b1a30;--panel:#0f233f;--raised:#1a3f6b;--line:#2a4d7c;--grid:#1d3a5f;--ink:#fff;--body:#c6d4e6;--muted:#a9bbd2;--hl:#b9f179;',
    'box-sizing:border-box;display:grid;grid-template-rows:auto minmax(0,1fr) auto;height:100%;min-height:0;background:var(--panel);color:var(--body);',
    'font:500 13px/20px "Pretendard Variable",Pretendard,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",system-ui,sans-serif;color-scheme:dark}',
    '.sc-app *,.sc-app *::before,.sc-app *::after{box-sizing:border-box}',
    '.sc-app button,.sc-app input{font:inherit;color:inherit}',
    '.sc-app :focus-visible{outline:2px solid var(--hl);outline-offset:2px}',
    '.sc-top{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;padding:10px 16px;border-bottom:1px solid var(--line)}',
    '.sc-title{font-size:16px;line-height:24px;font-weight:800;color:var(--ink);display:inline-flex;gap:8px;align-items:center;margin:0}',
    '.sc-dot{width:10px;height:10px;border-radius:50%;display:inline-block}',
    '.sc-lab{font-size:12px;font-weight:700;color:var(--ink)}',
    '.sc-seg{display:inline-flex;border:1px solid var(--line);border-radius:6px;overflow:hidden;background:var(--bg)}',
    '.sc-seg button{appearance:none;border:0;border-left:1px solid var(--line);background:transparent;padding:4px 9px;cursor:pointer;font:500 12px/18px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;color:var(--body)}',
    '.sc-seg button:first-child{border-left:0}',
    '.sc-seg button[aria-pressed="true"]{background:#fff;color:#013364;font-weight:700}',
    '.sc-btn{appearance:none;border:1px solid var(--line);background:var(--bg);border-radius:6px;padding:4px 10px;cursor:pointer;font-size:12px;font-weight:600;color:var(--body)}',
    '.sc-btns{display:inline-flex;gap:4px;flex-wrap:wrap}',
    '.sc-body{display:grid;grid-template-columns:232px minmax(0,1fr);min-height:0}',
    '.sc-ch{overflow:auto;padding:10px 12px 12px 16px;border-right:1px solid var(--line);display:grid;gap:10px;align-content:start}',
    '.sc-ch fieldset{border:0;margin:0;padding:0;display:grid;gap:2px;min-width:0}',
    '.sc-ch legend{padding:0;font:600 11px/16px Bahnschrift,"Pretendard Variable",system-ui,sans-serif;letter-spacing:.2em;text-transform:uppercase;color:var(--hl);margin-bottom:4px}',
    '.sc-ch label{display:flex;gap:8px;align-items:center;padding:3px 0;cursor:pointer;font-size:13px}',
    '.sc-ch input{accent-color:#b9f179;margin:0;width:15px;height:15px;flex:none}',
    '.sc-screen{position:relative;overflow:auto;background:var(--bg);min-height:0}',
    '.sc-canvas{position:relative}',
    '.sc-canvas canvas{position:absolute;inset:0;width:100%;height:100%;display:block}',
    '.sc-canvas canvas+canvas{touch-action:pan-y;cursor:crosshair}',
    '.sc-foot{display:flex;flex-wrap:wrap;gap:4px 18px;padding:7px 16px;border-top:1px solid var(--line);font:500 12px/18px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;color:var(--muted)}',
    '.sc-foot b{color:var(--ink);font-weight:700}',
    '#sc-read{flex-basis:100%;min-height:18px}',
    '@media (max-width:760px){.sc-body{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}.sc-ch{border-right:0;border-bottom:1px solid var(--line);max-height:132px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px 12px}}',
    '.sc-float{position:fixed;z-index:60;right:max(16px,env(safe-area-inset-right,0px));bottom:max(16px,env(safe-area-inset-bottom,0px));width:min(1120px,calc(100vw - 32px));height:min(760px,calc(100vh - 32px));min-width:300px;min-height:320px;',
    'border-radius:20px;overflow:hidden;resize:both;box-shadow:0 8px 24px rgba(0,0,0,.45);display:grid;grid-template-rows:auto minmax(0,1fr);background:#0f233f}',
    '.sc-bar{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:6px 8px 6px 16px;background:#013364;color:#fff;cursor:move;touch-action:none;font:700 13px/20px "Pretendard Variable",Pretendard,"Noto Sans KR",system-ui,sans-serif}',
    '.sc-bar span{font-weight:500;color:#c6d4e6;font-size:12px}',
    '.sc-bar button{appearance:none;border:1px solid #2a4d7c;background:#0f233f;color:#fff;border-radius:6px;padding:3px 10px;cursor:pointer;font:600 12px/18px inherit}'
  ].join('');

  var sc = { win: null, doc: null, host: null, floating: false, dec: 16, view: null, hover: null, idx: null, lanes: {}, base: null, over: null, geo: null };
  LANES.forEach(function (l) { sc.lanes[l.id] = l.on; });

  function result() { var e = state.res[state.tab]; return e && e.r && e.r.n > 0 ? e.r : null; }
  function isOpen() { return !!(sc.doc && sc.host && (sc.floating ? sc.host.isConnected : (sc.win && !sc.win.closed))); }

  /* 가져오는 시각마다 "그때 레지스터에 들어 있던 ISR" 의 번호를 구해 둔다 */
  function buildIndex(r) {
    var dt = sc.dec * r.meta.emtDt, stride = sc.dec / Math.round(r.capDt / r.meta.emtDt);
    var n = Math.min(Math.floor(r.tStop / dt + 1e-9) + 1, Math.ceil(r.ncap / stride)), isr = new Int32Array(n), k = 0, j;
    for (j = 0; j < n; j++) { var t = j * dt + 1e-12; while (k + 1 < r.n && r.tk[k + 1] <= t) k++; isr[j] = k; }
    sc.idx = { r: r, dec: sc.dec, n: n, dt: dt, stride: stride, isr: isr };
  }
  function value(tr, j) { var x = sc.idx; return tr[1] === 'isr' ? tr[2](x.r, x.isr[j]) : tr[2](x.r.cap, j * x.stride); }

  function open() {
    if (isOpen()) { if (!sc.floating) sc.win.focus(); refresh(); return; }
    var w = null, doc = null;
    try { w = window.open('', 'pcs_dsp_scope', 'popup=yes,width=1240,height=840,resizable=yes'); doc = w && w.document; } catch (e) { doc = null; }
    if (doc) {
      doc.open();
      doc.write('<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<title>오실로스코프 · PCS DSP 시뮬레이터</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500;700&family=Noto+Sans+KR:wght@500;700;800&display=swap">' +
        '<style>html,body{height:100%;margin:0;background:#0f233f}' + CSS + '</style></head><body><div id="sc-host" style="height:100%"></div></body></html>');
      doc.close();
      sc.win = w; sc.doc = doc; sc.floating = false; sc.host = doc.getElementById('sc-host');
      w.addEventListener('resize', draw);
      w.focus();
    } else {
      if (w) { try { w.close(); } catch (e2) { /* 닫지 못해도 계속 */ } }
      sc.win = window; sc.doc = document; sc.floating = true;
      if (!document.getElementById('sc-css')) { var st = document.createElement('style'); st.id = 'sc-css'; st.textContent = CSS; document.head.appendChild(st); }
      var box = document.createElement('div');
      box.className = 'sc-float'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', '오실로스코프');
      box.innerHTML = '<div class="sc-bar"><div>오실로스코프 <span>새 창을 열 수 없어 화면 위에 띄웠습니다. 이 줄을 끌면 옮겨지고, 오른쪽 아래를 끌면 크기가 바뀝니다.</span></div><button type="button">닫기</button></div><div style="min-height:0"></div>';
      document.body.appendChild(box);
      sc.host = box.lastChild;
      box.querySelector('button').addEventListener('click', function () { box.remove(); sc.host = null; });
      var bar = box.firstChild, drag = null;
      bar.addEventListener('pointerdown', function (e) { if (e.target.closest('button')) return; var r = box.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top }; bar.setPointerCapture(e.pointerId); });
      bar.addEventListener('pointermove', function (e) {
        if (!drag) return;
        box.style.left = Math.max(0, Math.min(window.innerWidth - 80, e.clientX - drag.dx)) + 'px';
        box.style.top = Math.max(0, Math.min(window.innerHeight - 40, e.clientY - drag.dy)) + 'px';
        box.style.right = 'auto'; box.style.bottom = 'auto';
      });
      bar.addEventListener('pointerup', function () { drag = null; });
      if (window.ResizeObserver) new ResizeObserver(function () { if (isOpen()) draw(); }).observe(box);
    }
    build();
    refresh();
  }

  function build() {
    var groups = {}, order = [], h;
    LANES.forEach(function (l) { if (!groups[l.group]) { groups[l.group] = []; order.push(l.group); } groups[l.group].push(l); });
    h = '<div class="sc-app"><div class="sc-top"><h1 class="sc-title"><i class="sc-dot" id="sc-dot"></i><span id="sc-name"></span></h1>' +
      '<span class="sc-lab">가져오기</span><span class="sc-seg" id="sc-dec" role="group" aria-label="회로 연산 몇 스텝에 한 번 가져올지">' +
      DECS.map(function (d) { return '<button type="button" data-d="' + d + '" aria-label="' + d + '스텝에 한 번">1/' + d + '</button>'; }).join('') + '</span>' +
      '<span class="sc-lab">시간축</span><span class="sc-btns"><button class="sc-btn" type="button" data-v="all">전체</button><button class="sc-btn" type="button" data-v="ev">외란 전후</button>' +
      '<button class="sc-btn" type="button" data-v="cyc">커서 주변 2주기</button><button class="sc-btn" type="button" data-v="in" aria-label="확대">＋</button>' +
      '<button class="sc-btn" type="button" data-v="out" aria-label="축소">－</button><button class="sc-btn" type="button" data-v="left" aria-label="왼쪽으로">◀</button>' +
      '<button class="sc-btn" type="button" data-v="right" aria-label="오른쪽으로">▶</button></span></div>' +
      '<div class="sc-body"><div class="sc-ch" id="sc-ch">' + order.map(function (g) {
        return '<fieldset><legend>' + esc(g) + '</legend>' + groups[g].map(function (l) {
          return '<label><input type="checkbox" id="sc-on-' + l.id + '" data-l="' + l.id + '"' + (sc.lanes[l.id] ? ' checked' : '') + '>' + esc(l.title) + (l.unit ? ' [' + esc(l.unit) + ']' : '') + '</label>';
        }).join('') + '</fieldset>';
      }).join('') + '</div><div class="sc-screen" id="sc-screen"><div class="sc-canvas" id="sc-canvas"><canvas role="img" aria-label="선택한 채널의 파형"></canvas><canvas aria-hidden="true"></canvas></div></div></div>' +
      '<div class="sc-foot" id="sc-foot"></div></div>';
    sc.host.innerHTML = h;
    var d = sc.doc, box = d.getElementById('sc-canvas');
    sc.base = box.firstChild; sc.over = box.lastChild;
    d.getElementById('sc-dec').addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; sc.dec = +b.dataset.d; refresh(); });
    d.getElementById('sc-ch').addEventListener('change', function (e) { var l = e.target.dataset.l; if (!l) return; sc.lanes[l] = e.target.checked; draw(); });
    sc.host.querySelector('.sc-btns').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) preset(b.dataset.v); });
    var drag = null;
    function tAt(e) { var r = sc.over.getBoundingClientRect(), g = sc.geo; return sc.view[0] + Math.max(0, Math.min(1, (e.clientX - r.left - g.l) / g.pw)) * (sc.view[1] - sc.view[0]); }
    sc.over.addEventListener('pointermove', function (e) { if (!sc.view || !sc.geo) return; sc.hover = tAt(e); if (drag) drag.t1 = sc.hover; overlay(drag); });
    sc.over.addEventListener('pointerleave', function () { sc.hover = null; overlay(drag); });
    sc.over.addEventListener('pointerdown', function (e) { if (!sc.view || !sc.geo || e.pointerType === 'touch') return; drag = { x0: e.clientX, t0: tAt(e), t1: tAt(e) }; sc.over.setPointerCapture(e.pointerId); });
    sc.over.addEventListener('pointerup', function (e) {
      if (!sc.view || !sc.geo) return;
      var t = tAt(e);
      if (drag && Math.abs(e.clientX - drag.x0) > 8) { var a = Math.min(drag.t0, t), b = Math.max(drag.t0, t); if (b - a > 4 * sc.idx.dt) setView([a, b]); }
      else PCS.setCursor(t);
      drag = null; overlay();
    });
    sc.over.addEventListener('dblclick', function () { preset('all'); });
  }

  function setView(v) {
    var end = sc.idx ? (sc.idx.n - 1) * sc.idx.dt : state.p.T_END, span = Math.max(8 * (sc.idx ? sc.idx.dt : 1e-4), Math.min(end, v[1] - v[0])), a = Math.max(0, Math.min(end - span, v[0]));
    sc.view = [a, a + span]; draw();
  }
  function preset(k) {
    if (!sc.idx) return;
    var p = state.p, c = state.cursor == null ? p.T_EV : state.cursor, v = sc.view, span = v[1] - v[0], mid = (v[0] + v[1]) / 2;
    if (k === 'all') setView([0, p.T_END]);
    else if (k === 'ev') setView([p.T_EV - 0.1, p.T_EV + 0.3]);
    else if (k === 'cyc') setView([c - 1 / p.F_NOM, c + 1 / p.F_NOM]);
    else if (k === 'in') setView([mid - span / 4, mid + span / 4]);
    else if (k === 'out') setView([mid - span, mid + span]);
    else if (k === 'left') setView([v[0] - span / 4, v[1] - span / 4]);
    else if (k === 'right') setView([v[0] + span / 4, v[1] + span / 4]);
  }

  /* 결과가 바뀌었거나 가져오기 간격을 바꿨을 때 */
  function refresh() {
    if (!isOpen()) return;
    var r = result(), d = sc.doc, c = CTRL[state.tab];
    d.getElementById('sc-dot').style.background = getComputedStyle(document.documentElement).getPropertyValue(c.color);
    d.getElementById('sc-name').textContent = '오실로스코프 · ' + c.name;
    d.querySelectorAll('#sc-dec button').forEach(function (b) { b.setAttribute('aria-pressed', String(+b.dataset.d === sc.dec)); });
    if (!r) { sc.idx = null; draw(); return; }
    buildIndex(r);
    if (!sc.view) sc.view = [Math.max(0, state.p.T_EV - 0.1), Math.min(state.p.T_END, state.p.T_EV + 0.3)];
    setView(sc.view);
  }

  function nice(lo, hi) {
    if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1; }
    if (hi - lo < 1e-9) { var c = Math.abs(lo) * 0.02 + 1e-3; lo -= c; hi += c; }
    var raw = (hi - lo) * 1.12 / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), st = [1, 2, 2.5, 5, 10].map(function (x) { return x * mag; }).filter(function (x) { return x >= raw; })[0];
    var mid = (lo + hi) / 2, a = Math.floor((mid - 2 * st) / st + 0.5) * st;
    if (a > lo) a -= st;
    return { lo: a, hi: a + 4 * st > hi ? a + 4 * st : a + 5 * st, step: st };
  }
  function tick(v, step) { var d = step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step) + 0.001)); return v.toFixed(d); }
  function setup(cv) {
    var w = sc.floating ? window : sc.win, dpr = w.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    var g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    return g;
  }

  function draw() {
    if (!isOpen()) return;
    var d = sc.doc, screen = d.getElementById('sc-screen'), box = d.getElementById('sc-canvas'), lanes = LANES.filter(function (l) { return sc.lanes[l.id]; });
    footer();
    var W = screen.clientWidth, laneH = Math.max(96, Math.floor((screen.clientHeight - 30) / Math.max(1, lanes.length)));
    box.style.height = (lanes.length * laneH + 30) + 'px';
    var g = setup(sc.base), x = sc.idx;
    var L = 66, R = 14, pw = Math.max(40, W - L - R), mono = '500 11px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace', sans = '600 12px "Pretendard Variable",Pretendard,"Noto Sans KR",system-ui,sans-serif';
    sc.geo = { l: L, pw: pw, laneH: laneH, lanes: lanes, axes: [] };
    if (!x || !sc.view) {
      g.fillStyle = '#c6d4e6'; g.font = sans; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('실행 결과가 없습니다. 주 화면에서 계산이 끝나면 여기에 나타납니다.', W / 2, 60);
      setup(sc.over); return;
    }
    var t0 = sc.view[0], t1 = sc.view[1], span = t1 - t0, j0 = Math.max(0, Math.floor(t0 / x.dt)), j1 = Math.min(x.n - 1, Math.ceil(t1 / x.dt)), k = pw / span;
    var ms = span < 0.05, div = span / 10;
    lanes.forEach(function (ln, li) {
      var top = li * laneH, y0 = top + 26, ph = laneH - 34, bins = [], lo = Infinity, hi = -Infinity;
      ln.tr.forEach(function (tr) {
        var mn = new Float32Array(pw), mx = new Float32Array(pw), fi = new Float32Array(pw), la = new Float32Array(pw), has = new Uint8Array(pw), j, v, px;
        for (j = j0; j <= j1; j++) {
          v = value(tr, j); if (v !== v) continue;
          px = Math.floor((j * x.dt - t0) * k); if (px < 0) px = 0; else if (px >= pw) px = pw - 1;
          if (!has[px]) { has[px] = 1; fi[px] = mn[px] = mx[px] = v; } else { if (v < mn[px]) mn[px] = v; if (v > mx[px]) mx[px] = v; }
          la[px] = v; if (v < lo) lo = v; if (v > hi) hi = v;
        }
        bins.push({ mn: mn, mx: mx, fi: fi, la: la, has: has });
      });
      var ax = nice(lo, hi), Y = function (v) { return y0 + (1 - (v - ax.lo) / (ax.hi - ax.lo)) * ph; };
      sc.geo.axes.push({ ax: ax, y0: y0, ph: ph, top: top });
      /* 눈금: 세로 10칸, 가로는 step 마다 */
      g.strokeStyle = '#1d3a5f'; g.lineWidth = 1; g.font = mono; g.fillStyle = '#a9bbd2'; g.textAlign = 'right'; g.textBaseline = 'middle';
      for (var i = 0; i <= 10; i++) { var xx = Math.round(L + pw * i / 10) + 0.5; g.beginPath(); g.moveTo(xx, y0); g.lineTo(xx, y0 + ph); g.stroke(); }
      for (var v2 = ax.lo; v2 <= ax.hi + ax.step * 0.01; v2 += ax.step) { var yy = Math.round(Y(v2)) + 0.5; g.beginPath(); g.moveTo(L, yy); g.lineTo(L + pw, yy); g.stroke(); g.fillText(tick(v2, ax.step), L - 6, yy); }
      /* 레인 머리: 이름, 계열 표시, 한 칸의 크기 */
      g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.font = sans; g.fillStyle = '#fff';
      var tx = L, ty = top + 17; g.fillText(ln.title, tx, ty); tx += g.measureText(ln.title).width + 14;
      ln.tr.forEach(function (tr, ti) {
        g.fillStyle = COLORS[ti]; g.fillRect(tx, ty - 6, 14, 3); tx += 19;
        g.fillStyle = '#c6d4e6'; g.font = mono; g.fillText(tr[0], tx, ty); tx += g.measureText(tr[0]).width + 14;
      });
      g.textAlign = 'right'; g.fillStyle = '#a9bbd2'; g.font = mono;
      if (tx < L + pw - 110) g.fillText(tick(ax.step, ax.step) + (ln.unit ? ' ' + ln.unit : '') + '/칸', L + pw, ty);
      /* 파형: 뒤 계열부터 그려 첫 계열이 위에 오게 */
      g.save(); g.beginPath(); g.rect(L, y0, pw, ph); g.clip();
      var sparse = (j1 - j0) < pw / 7;
      for (var q = bins.length - 1; q >= 0; q--) {
        var b = bins[q], started = false, px2;
        g.strokeStyle = COLORS[q]; g.lineWidth = 1.6; g.lineJoin = 'round'; g.beginPath();
        for (px2 = 0; px2 < pw; px2++) {
          if (!b.has[px2]) continue;
          var X = L + px2 + 0.5;
          if (!started) { g.moveTo(X, Y(b.fi[px2])); started = true; } else g.lineTo(X, Y(b.fi[px2]));
          if (b.mn[px2] !== b.mx[px2]) { g.lineTo(X, Y(b.mn[px2])); g.lineTo(X, Y(b.mx[px2])); g.lineTo(X, Y(b.la[px2])); }
        }
        g.stroke();
        if (sparse) { g.fillStyle = COLORS[q]; for (px2 = 0; px2 < pw; px2++) if (b.has[px2]) { g.beginPath(); g.arc(L + px2 + 0.5, Y(b.la[px2]), 2.2, 0, 6.2832); g.fill(); } }   /* 점이 드물면 가져온 점을 찍는다 */
      }
      g.restore();
    });
    /* 시간 눈금 */
    var yb = lanes.length * laneH + 6;
    g.font = mono; g.fillStyle = '#a9bbd2'; g.textBaseline = 'top';
    for (var i2 = 0; i2 <= 10; i2 += 2) {
      var tt = t0 + span * i2 / 10; g.textAlign = i2 === 0 ? 'left' : (i2 === 10 ? 'right' : 'center');
      g.fillText(ms ? (tt * 1e3).toFixed(3) + (i2 === 10 ? ' ms' : '') : tt.toFixed(4) + (i2 === 10 ? ' s' : ''), L + pw * i2 / 10, yb);
    }
    overlay();
  }

  function footer() {
    var foot = sc.doc.getElementById('sc-foot'), x = sc.idx;
    if (!x || !sc.view) { foot.innerHTML = '<span id="sc-read"></span>'; return; }
    var span = sc.view[1] - sc.view[0], div = span / 10, j0 = Math.max(0, Math.floor(sc.view[0] / x.dt)), j1 = Math.min(x.n - 1, Math.ceil(sc.view[1] / x.dt));
    var Ts = x.r.meta.Tctrl, rel = Ts / x.dt;
    foot.innerHTML = '<span>회로 연산 <b>' + sc.dec + '스텝</b>에 한 번 → 점 간격 <b>' + (x.dt >= 1e-3 ? (x.dt * 1e3).toFixed(3) + ' ms' : (x.dt * 1e6).toFixed(0) + ' μs') + '</b> (' + fmt(1 / x.dt) + '점/s)</span>' +
      '<span>' + (rel >= 1 ? 'ISR 한 번의 값이 약 ' + (+rel.toFixed(1)) + '점 이어진다' : 'ISR ' + (+(1 / rel).toFixed(1)) + '번에 한 점만 본다') + ' (제어 주기 ' + (+(Ts * 1e6).toFixed(2)) + ' μs)</span>' +
      '<span>시간축 <b>' + (div < 1e-3 ? (div * 1e6).toFixed(1) + ' μs' : (div < 1 ? (+(div * 1e3).toPrecision(4)) + ' ms' : div.toFixed(3) + ' s')) + '</b>/칸 · 화면 ' + fmt(j1 - j0 + 1) + '점</span><span id="sc-read"></span>';
  }

  function overlay(drag) {
    if (!isOpen() || !sc.geo) return;
    var g = setup(sc.over), x = sc.idx, geo = sc.geo;
    if (!x || !sc.view) return;
    var t0 = sc.view[0], t1 = sc.view[1], X = function (t) { return geo.l + (t - t0) / (t1 - t0) * geo.pw; }, H = geo.lanes.length * geo.laneH;
    if (drag) { g.fillStyle = 'rgba(185,241,121,.16)'; g.fillRect(X(Math.min(drag.t0, drag.t1)), 0, Math.abs(X(drag.t1) - X(drag.t0)), H); }
    var c = state.cursor, t = sc.hover;
    if (c != null && c >= t0 && c <= t1) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(Math.round(X(c)) + 0.5, 0); g.lineTo(Math.round(X(c)) + 0.5, H); g.stroke(); }
    if (t != null && t >= t0 && t <= t1) { g.strokeStyle = '#b9f179'; g.lineWidth = 1; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(Math.round(X(t)) + 0.5, 0); g.lineTo(Math.round(X(t)) + 0.5, H); g.stroke(); g.setLineDash([]); }
    var rt = t != null ? t : c, rd = sc.doc.getElementById('sc-read');
    if (rt == null) { if (rd) rd.textContent = ''; return; }
    var j = Math.max(0, Math.min(x.n - 1, Math.round(rt / x.dt)));
    g.font = '500 11px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace'; g.textBaseline = 'alphabetic';
    geo.lanes.forEach(function (ln, li) {
      var a = geo.axes[li], tx = geo.l + geo.pw - 4, ti;
      g.textAlign = 'right';
      for (ti = ln.tr.length - 1; ti >= 0; ti--) {
        var v = value(ln.tr[ti], j), s = isFinite(v) ? tick(v, a.ax.step / 20) : '—', w = g.measureText(s).width;
        g.fillStyle = 'rgba(11,26,48,.82)'; g.fillRect(tx - w - 15, a.y0 + 3, w + 17, 15);
        g.fillStyle = '#fff'; g.fillText(s, tx, a.y0 + 14);
        g.fillStyle = COLORS[ti]; g.fillRect(tx - w - 11, a.y0 + 7, 7, 7);
        tx -= w + 22;
        if (t != null && isFinite(v)) { var y = a.y0 + (1 - (v - a.ax.lo) / (a.ax.hi - a.ax.lo)) * a.ph; g.fillStyle = COLORS[ti]; g.strokeStyle = '#0b1a30'; g.lineWidth = 2; g.beginPath(); g.arc(X(j * x.dt), y, 4, 0, 6.2832); g.fill(); g.stroke(); }
      }
    });
    if (rd) {
      var txt = 't = ' + (j * x.dt).toFixed(6) + ' s (ISR #' + fmt(x.isr[j]) + ')';
      if (t != null && c != null) { var dtc = t - c; txt += ' · 커서와의 차 ' + (dtc * 1e3).toFixed(3) + ' ms' + (Math.abs(dtc) > 1e-6 ? ' (' + (1 / Math.abs(dtc)).toFixed(2) + ' Hz)' : ''); }
      rd.textContent = txt;
    }
  }

  PCS.openScope = open;
  PCS.scope = sc;
  PCS.onResults.push(refresh);
  PCS.onCursor.push(function () { if (isOpen()) overlay(); });
  var btn = document.getElementById('open-scope');
  if (btn) btn.addEventListener('click', open);
})();
