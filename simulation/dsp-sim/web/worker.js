/* worker.js ─ 컴파일과 모의를 화면 밖(워커)에서 돌린다. minic.js 와 host.js 뒤에 이어 붙여 쓴다. */
(function () {
  'use strict';
  var sim = null, headers = null, runtime = null, compiled = {};

  function compile(filename, source) {
    var c = compiled[filename];
    if (c && c.source === source) return c.wasm;
    var wasm = MiniC.compile(source, { filename: filename, headers: headers, append: [{ name: 'dsp_rt.c', text: runtime }] }).wasm;
    compiled[filename] = { source: source, wasm: wasm };
    return wasm;
  }

  self.onmessage = function (ev) {
    var m = ev.data, out = { id: m.id, ok: false }, transfer = [];
    try {
      if (m.type === 'init') {
        sim = SimHost.createSim(m.plant);
        headers = m.headers;
        runtime = m.runtime;
        out.ok = true;
      } else if (m.type === 'run') {
        var t0 = Date.now();
        var wasm = compile(m.filename, m.source);
        var t1 = Date.now();
        var r = sim.run(m.params, wasm, {});
        r.ms = { compile: t1 - t0, run: Date.now() - t1 };
        r.wasmBytes = wasm.length;
        out.ok = true;
        out.result = r;
        ['tk', 'adc', 'cmp', 'mon', 'pref', 'qref'].forEach(function (k) { transfer.push(r[k].buffer); });
        for (var k in r.log) transfer.push(r.log[k].buffer);
        for (var c in r.cap) transfer.push(r.cap[c].buffer);
      }
    } catch (e) {
      out.error = {
        kind: e && e.name === 'CompileError' ? 'compile' : 'runtime',
        message: String((e && e.message) || e), line: (e && e.line) || 0, file: (e && e.file) || ''
      };
    }
    self.postMessage(out, transfer.filter(function (b, i, a) { return a.indexOf(b) === i; }));
  };
})();
