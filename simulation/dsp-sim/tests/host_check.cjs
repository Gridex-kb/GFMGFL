// host.js 의 상수표가 plant.h 와 같은지, WebAssembly 결과가 네이티브 실행기와 같은지 확인한다
const fs = require('fs'), cp = require('child_process'), H = require('../web/host.js');
let bad = 0; const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info ? ' — ' + info : '')); if (!ok) bad++; };
const h = fs.readFileSync('src/plant.h', 'utf8');
function enumOf(prefix, start) {
  const body = h.split('enum {').map(b => b.split('};')[0]).find(b => new RegExp('\\b' + prefix + '_\\w+').test(b) && !/SC_NONE/.test(b));
  const out = {}; let v = start;
  body.replace(/\/\*[\s\S]*?\*\//g, '').split(',').map(x => x.trim()).filter(Boolean).forEach(item => {
    const m = /^(\w+)(?:\s*=\s*(\d+))?$/.exec(item); if (!m) return; if (m[2] !== undefined) v = +m[2];
    if (m[1].startsWith(prefix + '_') && m[1] !== prefix + '_COUNT') out[m[1].slice(prefix.length + 1)] = v; v++;
  });
  return out;
}
check('PP 표가 plant.h 와 같다', JSON.stringify(enumOf('PP', 0)) === JSON.stringify(H.PP));
check('PG 표가 plant.h 와 같다', JSON.stringify(enumOf('PG', 100)) === JSON.stringify(H.PG));
const sim = H.createSim(fs.readFileSync('build/plant.wasm'));
for (const c of ['gfl', 'gfm', 'user']) for (const sc of [1, 3, 5]) {
  const nat = cp.execFileSync(`build/sim_${c}`, ['-q', `scenario=${sc}`], { encoding: 'utf8' });
  const m = /P=\s*([-\d.]+)kW Q=\s*([-\d.]+)kvar.*V=([\d.]+)pu peak=\s*(\d+)A/.exec(nat);
  const s = H.summarize(sim.run({ SCENARIO: sc }, fs.readFileSync(`build/ctrl_${c}.wasm`)));
  const ok = Math.abs(s.P / 1e3 - m[1]) < 1.5 && Math.abs(s.Q / 1e3 - m[2]) < 1.5 && Math.abs(s.V - m[3]) < 0.005 && Math.abs(s.peak - m[4]) < 12;
  check(`네이티브 = WebAssembly: ${c} 시나리오 ${sc}`, ok, `P ${m[1]} / ${(s.P / 1e3).toFixed(1)} kW, Q ${m[2]} / ${(s.Q / 1e3).toFixed(1)} kvar`);
}
process.exit(bad ? 1 : 0);
