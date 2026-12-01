/* minic.js ─ 제어 코드용 소형 C 컴파일러 (C 부분집합 → WebAssembly)
 *
 * 브라우저 안에서 사용자 소스를 바로 컴파일하기 위한 것이다. 외부 의존성이 없다.
 *
 * 지원: 정수(char/short/int/long, signed/unsigned)·float·double, 포인터, 배열, 구조체, enum, typedef,
 *       전역·정적·지역 변수와 초기화, 함수(재귀 포함), if/else·for·while·do·switch·break·continue·return,
 *       모든 산술·비트·비교·논리·대입 연산자, ?:, 쉼표, sizeof, 형 변환,
 *       전처리기(#define 객체형·함수형, #include, #if/#ifdef/#ifndef/#elif/#else/#endif, #undef),
 *       math.h 함수(sinf, cosf, sqrtf, fabsf, fminf, fmaxf, atan2f … 와 double 판)
 * 미지원: 함수 포인터, 구조체 값 전달·반환, union, 비트필드, goto, 가변 인자, long long, # 와 ## 연산자
 */
(function (root) {
  'use strict';

  function CompileError(msg, tok) {
    this.name = 'CompileError';
    this.message = msg;
    this.line = tok && tok.line ? tok.line : 0;
    this.file = tok && tok.file ? tok.file : '';
  }
  CompileError.prototype = Object.create(Error.prototype);
  function fail(msg, tok) { throw new CompileError(msg, tok); }

  /* ════════════ 형 ════════════ */
  var T_VOID = { kind: 'void', size: 0, align: 1 };
  function tInt(size, uns) { return { kind: 'int', size: size, align: size, unsigned: !!uns }; }
  var T_CHAR = tInt(1, false), T_UCHAR = tInt(1, true), T_SHORT = tInt(2, false), T_USHORT = tInt(2, true);
  var T_INT = tInt(4, false), T_UINT = tInt(4, true);
  var T_FLOAT = { kind: 'float', size: 4, align: 4 }, T_DOUBLE = { kind: 'float', size: 8, align: 8 };
  function tPtr(to) { return { kind: 'ptr', to: to, size: 4, align: 4 }; }
  function tArr(of, len) { return { kind: 'array', of: of, len: len, size: len < 0 ? 0 : of.size * len, align: of.align }; }
  function isInt(t) { return t.kind === 'int'; }
  function isFlt(t) { return t.kind === 'float'; }
  function isArith(t) { return t.kind === 'int' || t.kind === 'float'; }
  function isPtr(t) { return t.kind === 'ptr'; }
  function isScalar(t) { return isArith(t) || isPtr(t); }
  function isAgg(t) { return t.kind === 'array' || t.kind === 'struct'; }
  function promote(t) { return (t.kind === 'int' && t.size < 4) ? T_INT : t; }
  function wt(t) { return t.kind === 'float' ? (t.size === 8 ? 0x7C : 0x7D) : 0x7F; }
  function sameType(a, b) {
    if (a === b) return true;
    if (a.kind !== b.kind) return false;
    if (a.kind === 'int') return a.size === b.size && a.unsigned === b.unsigned;
    if (a.kind === 'float') return a.size === b.size;
    if (a.kind === 'ptr') return sameType(a.to, b.to);
    if (a.kind === 'array') return a.len === b.len && sameType(a.of, b.of);
    return a.kind === 'void';
  }
  function typeName(t) {
    if (t.kind === 'int') return (t.unsigned ? 'unsigned ' : '') + ({ 1: 'char', 2: 'short', 4: 'int' })[t.size];
    if (t.kind === 'float') return t.size === 8 ? 'double' : 'float';
    if (t.kind === 'ptr') return typeName(t.to) + ' *';
    if (t.kind === 'array') return typeName(t.of) + '[' + (t.len < 0 ? '' : t.len) + ']';
    if (t.kind === 'struct') return 'struct ' + (t.name || '(이름 없음)');
    return t.kind;
  }

  /* ════════════ 어휘 분석 ════════════ */
  var PUNCT = ['>>=', '<<=', '...', '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=',
    '%=', '&=', '|=', '^=', '##', '+', '-', '*', '/', '%', '&', '|', '^', '~', '!', '<', '>', '=', '?', ':', ';', ',', '.',
    '(', ')', '[', ']', '{', '}', '#'];
  var RE_NUM = /^(0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)([uUlLfF]*)/;
  var RE_ID = /^[A-Za-z_]\w*/;
  var ESC = { n: 10, t: 9, r: 13, '0': 0, '\\': 92, "'": 39, '"': 34, a: 7, b: 8, f: 12, v: 11 };

  function stripComments(s) {
    var out = '', i = 0, n = s.length;
    while (i < n) {
      var c = s[i], d = s[i + 1];
      if (c === '/' && d === '/') { while (i < n && s[i] !== '\n') i++; }
      else if (c === '/' && d === '*') {
        i += 2;
        while (i < n && !(s[i] === '*' && s[i + 1] === '/')) { if (s[i] === '\n') out += '\n'; i++; }
        i += 2; out += ' ';
      } else if (c === '"' || c === "'") {
        out += c; i++;
        while (i < n && s[i] !== c && s[i] !== '\n') { if (s[i] === '\\' && i + 1 < n) out += s[i++]; out += s[i++]; }
        if (i < n && s[i] === c) out += s[i++];
      } else { out += c; i++; }
    }
    return out;
  }

  function lexLine(text, file, line, out) {
    var i = 0, n = text.length, m;
    while (i < n) {
      var c = text[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\f') { i++; continue; }
      var rest = text.slice(i);
      if ((m = RE_ID.exec(rest))) { out.push({ t: 'id', v: m[0], line: line, file: file }); i += m[0].length; continue; }
      if ((c >= '0' && c <= '9') || (c === '.' && /\d/.test(text[i + 1] || ''))) {
        m = RE_NUM.exec(rest);
        var body = m[1], suf = m[2].toLowerCase(), tok = { t: 'num', line: line, file: file };
        var hex = /^0[xX]/.test(body);
        if (!hex && (/[.eE]/.test(body) || suf.indexOf('f') >= 0)) {
          tok.flt = true; tok.type = suf.indexOf('f') >= 0 ? T_FLOAT : T_DOUBLE;
          tok.v = tok.type === T_FLOAT ? Math.fround(parseFloat(body)) : parseFloat(body);   /* f 접미사는 단정도로 반올림해 둔다 */
        } else {
          tok.v = hex ? parseInt(body, 16) : (body.length > 1 && body[0] === '0' ? parseInt(body, 8) : parseInt(body, 10));
          tok.type = (suf.indexOf('u') >= 0 || tok.v > 0x7FFFFFFF) ? T_UINT : T_INT;
          if (tok.v > 0xFFFFFFFF) fail('정수 상수가 32비트를 넘습니다', tok);
        }
        out.push(tok); i += m[0].length; continue;
      }
      if (c === '"' || c === "'") {
        var j = i + 1, bytes = [];
        while (j < n && text[j] !== c) {
          var ch = text.charCodeAt(j);
          if (text[j] === '\\') {
            j++;
            var e = text[j];
            if (e === 'x') { var hx = /^[0-9a-fA-F]+/.exec(text.slice(j + 1)); ch = parseInt(hx[0], 16) & 255; j += hx[0].length; }
            else if (e in ESC) ch = ESC[e];
            else ch = text.charCodeAt(j);
          }
          if (ch > 127) { var enc = unescape(encodeURIComponent(text[j])); for (var q = 0; q < enc.length; q++) bytes.push(enc.charCodeAt(q)); }
          else bytes.push(ch);
          j++;
        }
        if (j >= n) fail('따옴표가 닫히지 않았습니다', { line: line, file: file });
        if (c === '"') out.push({ t: 'str', v: bytes, line: line, file: file });
        else out.push({ t: 'num', v: bytes.length ? bytes[0] : 0, type: T_INT, line: line, file: file });
        i = j + 1; continue;
      }
      var p = null;
      for (var k = 0; k < PUNCT.length; k++) if (rest.lastIndexOf(PUNCT[k], 0) === 0) { p = PUNCT[k]; break; }
      if (!p) fail("알 수 없는 문자 '" + c + "'", { line: line, file: file });
      out.push({ t: 'p', v: p, line: line, file: file });
      i += p.length;
    }
  }

  /* ════════════ 전처리기 ════════════ */
  var BUILTIN_HEADERS = {
    'math.h': '', 'string.h': '', 'stdlib.h': '', 'stdio.h': '',
    'stdint.h': 'typedef signed char int8_t; typedef unsigned char uint8_t; typedef short int16_t; typedef unsigned short uint16_t;\n' +
      'typedef int int32_t; typedef unsigned int uint32_t;\n',
    'stdbool.h': '#define bool _Bool\n#define true 1\n#define false 0\n',
    'stddef.h': '#define NULL ((void *)0)\ntypedef unsigned int size_t;\n'
  };

  function preprocess(src, file, headers, extra) {
    var macros = Object.create(null), out = [], depth = 0;

    function retag(t, site) { var c = {}; for (var k in t) c[k] = t[k]; c.line = site.line; c.file = site.file; return c; }

    function expand(toks, hide) {
      var res = [];
      for (var i = 0; i < toks.length; i++) {
        var t = toks[i], m = t.t === 'id' ? macros[t.v] : null;
        if (!m || (hide && hide[t.v])) { res.push(t); continue; }
        var h = Object.create(hide || null); h[t.v] = 1;
        if (!m.params) { Array.prototype.push.apply(res, expand(m.body.map(function (b) { return retag(b, t); }), h)); continue; }
        if (!(toks[i + 1] && toks[i + 1].t === 'p' && toks[i + 1].v === '(')) { res.push(t); continue; }
        var j = i + 2, lvl = 1, args = [[]];
        for (; j < toks.length; j++) {
          var u = toks[j];
          if (u.t === 'p') {
            if (u.v === '(') lvl++;
            else if (u.v === ')') { lvl--; if (lvl === 0) break; }
            else if (u.v === ',' && lvl === 1) { args.push([]); continue; }
          }
          args[args.length - 1].push(u);
        }
        if (lvl !== 0) fail("매크로 '" + t.v + "' 호출의 괄호가 닫히지 않았습니다", t);
        if (m.params.length === 0 && args.length === 1 && args[0].length === 0) args = [];
        if (args.length !== m.params.length) fail("매크로 '" + t.v + "' 는 인자 " + m.params.length + '개가 필요합니다', t);
        var ex = args.map(function (a) { return expand(a, hide); }), body = [];
        m.body.forEach(function (b) {
          var k = b.t === 'id' ? m.params.indexOf(b.v) : -1;
          if (k >= 0) ex[k].forEach(function (x) { body.push(retag(x, t)); });
          else body.push(retag(b, t));
        });
        Array.prototype.push.apply(res, expand(body, h));
        i = j;
      }
      return res;
    }

    function evalIf(text, site) {
      var raw = [], toks = [], i;
      lexLine(text, site.file, site.line, raw);
      for (i = 0; i < raw.length; i++) {
        if (raw[i].t === 'id' && raw[i].v === 'defined') {
          var paren = raw[i + 1] && raw[i + 1].v === '(', nm = raw[i + (paren ? 2 : 1)];
          if (!nm || nm.t !== 'id') fail('defined 뒤에 이름이 필요합니다', site);
          toks.push({ t: 'num', v: nm.v in macros ? 1 : 0, type: T_INT });
          i += paren ? 3 : 1;
        } else toks.push(raw[i]);
      }
      toks = expand(toks, null);
      var pos = 0;
      function pk() { return toks[pos] || { t: 'eof', v: '' }; }
      function prim() {
        var t = toks[pos++];
        if (!t) fail('#if 식이 완전하지 않습니다', site);
        if (t.t === 'num') return t.v;
        if (t.t === 'id') return 0;
        if (t.v === '(') { var v = lor(); pos++; return v; }
        if (t.v === '!') return prim() ? 0 : 1;
        if (t.v === '-') return -prim();
        if (t.v === '+') return prim();
        fail('#if 식을 해석할 수 없습니다', site);
      }
      function bin(next, ops) {
        return function () {
          var v = next();
          while (pk().t === 'p' && ops[pk().v]) { var o = toks[pos++].v; v = ops[o](v, next()); }
          return v;
        };
      }
      var mul = bin(prim, { '*': function (a, b) { return a * b; }, '/': function (a, b) { return b ? Math.trunc(a / b) : 0; }, '%': function (a, b) { return b ? a % b : 0; } });
      var add = bin(mul, { '+': function (a, b) { return a + b; }, '-': function (a, b) { return a - b; } });
      var rel = bin(add, { '<': function (a, b) { return +(a < b); }, '>': function (a, b) { return +(a > b); }, '<=': function (a, b) { return +(a <= b); }, '>=': function (a, b) { return +(a >= b); } });
      var eq = bin(rel, { '==': function (a, b) { return +(a === b); }, '!=': function (a, b) { return +(a !== b); } });
      var land = bin(eq, { '&&': function (a, b) { return +(a && b); } });
      var lor = bin(land, { '||': function (a, b) { return +(a || b); } });
      return lor() !== 0;
    }

    function define(rest, site) {
      var m = /^([A-Za-z_]\w*)(\(([^)]*)\))?\s*([\s\S]*)$/.exec(rest);
      if (!m) fail('#define 형식이 잘못됐습니다', site);
      var body = [];
      lexLine(m[4], site.file, site.line, body);
      body.forEach(function (b) { if (b.t === 'p' && (b.v === '#' || b.v === '##')) fail('매크로의 # · ## 연산자는 지원하지 않습니다', site); });
      var params = null;
      if (m[2] !== undefined) params = m[3].trim() === '' ? [] : m[3].split(',').map(function (s) { return s.trim(); });
      macros[m[1]] = { params: params, body: body };
    }

    function processFile(text, fname) {
      if (++depth > 16) fail('#include 가 너무 깊게 중첩됐습니다', { line: 0, file: fname });
      var lines = stripComments(text).split('\n'), cond = [], pending = [];
      function flush() { if (pending.length) { Array.prototype.push.apply(out, expand(pending, null)); pending = []; } }
      for (var li = 0; li < lines.length; li++) {
        var line = lines[li], lineNo = li + 1, site = { line: lineNo, file: fname };
        while (/\\\s*$/.test(line) && li + 1 < lines.length) line = line.replace(/\\\s*$/, ' ') + lines[++li];
        var active = cond.length === 0 || cond[cond.length - 1].active;
        var m = /^\s*#\s*(\w*)\s*([\s\S]*)$/.exec(line), top = cond[cond.length - 1];
        if (!m) { if (active) lexLine(line, fname, lineNo, pending); continue; }
        var d = m[1], rest = m[2].trim();
        if (d === 'if' || d === 'ifdef' || d === 'ifndef') {
          var v = false;
          if (active) v = d === 'if' ? evalIf(rest, site) : ((rest.split(/\s+/)[0] in macros) === (d === 'ifdef'));
          cond.push({ parent: active, active: active && v, taken: v });
        } else if (d === 'elif') {
          if (!top) fail('#elif 에 대응하는 #if 가 없습니다', site);
          var v2 = top.parent && !top.taken && evalIf(rest, site);
          top.active = v2; if (v2) top.taken = true;
        } else if (d === 'else') {
          if (!top) fail('#else 에 대응하는 #if 가 없습니다', site);
          top.active = top.parent && !top.taken; top.taken = true;
        } else if (d === 'endif') {
          if (!top) fail('#endif 에 대응하는 #if 가 없습니다', site);
          cond.pop();
        } else if (!active) {
          /* 건너뛰는 구간 */
        } else if (d === 'define') { flush(); define(rest, site); }
        else if (d === 'undef') { flush(); delete macros[rest]; }
        else if (d === 'include') {
          flush();
          var im = /^["<]([^">]+)[">]/.exec(rest);
          if (!im) fail('#include 형식이 잘못됐습니다', site);
          var name = im[1].replace(/^.*\//, '');
          if (name in headers) processFile(headers[name], name);
          else if (name in BUILTIN_HEADERS) processFile(BUILTIN_HEADERS[name], name);
          else fail("헤더 '" + im[1] + "' 를 찾을 수 없습니다. 쓸 수 있는 헤더: " + Object.keys(headers).concat(Object.keys(BUILTIN_HEADERS)).join(', '), site);
        } else if (d === 'pragma' || d === '') { /* 무시 */ }
        else if (d === 'error') fail('#error ' + rest, site);
        else fail('지원하지 않는 전처리 지시문 #' + d, site);
      }
      flush();
      if (cond.length) fail('#endif 가 빠졌습니다', { line: lines.length, file: fname });
      depth--;
    }

    processFile(src, file);
    (extra || []).forEach(function (x) { processFile(x.text, x.name); });
    out.push({ t: 'eof', v: '<끝>', line: out.length ? out[out.length - 1].line : 1, file: file });
    return out;
  }

  /* ════════════ 내장 함수 ════════════ */
  var IMPORTS = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'exp', 'log', 'pow', 'fmod',
    'sinf', 'cosf', 'tanf', 'asinf', 'acosf', 'atanf', 'atan2f', 'expf', 'logf', 'powf', 'fmodf'];
  var BUILTINS = {};
  (function () {
    var one = { sqrt: [0x91, 0x9F], fabs: [0x8B, 0x99], floor: [0x8E, 0x9C], ceil: [0x8D, 0x9B], trunc: [0x8F, 0x9D] };
    var two = { fmin: [0x96, 0xA4], fmax: [0x97, 0xA5], copysign: [0x98, 0xA6] }, k;
    for (k in one) { BUILTINS[k + 'f'] = { p: [T_FLOAT], r: T_FLOAT, op: one[k][0] }; BUILTINS[k] = { p: [T_DOUBLE], r: T_DOUBLE, op: one[k][1] }; }
    for (k in two) { BUILTINS[k + 'f'] = { p: [T_FLOAT, T_FLOAT], r: T_FLOAT, op: two[k][0] }; BUILTINS[k] = { p: [T_DOUBLE, T_DOUBLE], r: T_DOUBLE, op: two[k][1] }; }
    IMPORTS.forEach(function (nm, i) {
      var f = /f$/.test(nm) && nm !== 'fmod' ? T_FLOAT : T_DOUBLE, base = nm.replace(/f$/, '');
      if (nm === 'fmodf') { f = T_FLOAT; base = 'fmod'; }
      var n2 = base === 'atan2' || base === 'pow' || base === 'fmod';
      BUILTINS[nm] = { p: n2 ? [f, f] : [f], r: f, imp: i };
    });
  })();

  /* ════════════ 구문 분석 + 의미 분석 ════════════ */
  var TYPE_WORDS = { void: 1, char: 1, short: 1, int: 1, long: 1, float: 1, double: 1, signed: 1, unsigned: 1, struct: 1, union: 1, enum: 1,
    const: 1, volatile: 1, static: 1, extern: 1, typedef: 1, register: 1, inline: 1, __inline: 1, restrict: 1, _Bool: 1,
    __interrupt: 1, interrupt: 1, auto: 1 };
  var IGNORED_WORDS = { const: 1, volatile: 1, register: 1, inline: 1, __inline: 1, restrict: 1, __interrupt: 1, interrupt: 1, auto: 1 };
  var DATA_BASE = 1024, STACK_BYTES = 65536;

  function parse(toks) {
    var pos = 0;
    var scopes = [Object.create(null)], tags = Object.create(null);
    var funcs = [], data = { bytes: new Uint8Array(4096), end: DATA_BASE };
    var curFn = null, uniq = 0;

    function peek(k) { return toks[pos + (k || 0)]; }
    function next() { return toks[pos++]; }
    function at(v) { var t = toks[pos]; return (t.t === 'p' || t.t === 'id') && t.v === v; }
    function accept(v) { if (at(v)) { pos++; return true; } return false; }
    function expect(v) { if (!accept(v)) fail("'" + v + "' 가 와야 하는데 '" + tokText(peek()) + "' 가 왔습니다", peek()); }
    function tokText(t) { return t.t === 'str' ? '문자열' : String(t.v); }

    function lookup(name) { for (var i = scopes.length - 1; i >= 0; i--) if (name in scopes[i]) return scopes[i][name]; return null; }
    function declare(sym, tok) {
      var sc = scopes[scopes.length - 1];
      if (sym.name in sc && scopes.length > 1) fail("'" + sym.name + "' 를 같은 블록에서 두 번 선언했습니다", tok);
      sc[sym.name] = sym; return sym;
    }

    function dataAlloc(size, align) {
      var a = (data.end + align - 1) & ~(align - 1);
      data.end = a + Math.max(size, 1);
      if (data.end - DATA_BASE > data.bytes.length) {
        var nb = new Uint8Array(Math.max(data.bytes.length * 2, data.end - DATA_BASE + 4096));
        nb.set(data.bytes); data.bytes = nb;
      }
      if (data.end > 16 * 1024 * 1024) fail('전역 데이터가 16 MB를 넘습니다', peek());
      return a;
    }
    function dataWrite(addr, type, v) {
      var dv = new DataView(data.bytes.buffer), o = addr - DATA_BASE;
      if (type.kind === 'float') { if (type.size === 8) dv.setFloat64(o, v, true); else dv.setFloat32(o, v, true); }
      else if (type.size === 1) dv.setUint8(o, v & 255);
      else if (type.size === 2) dv.setUint16(o, v & 65535, true);
      else dv.setUint32(o, v >>> 0, true);
    }

    /* ── 선언 지정자 ── */
    function isTypeStart(t) {
      if (t.t !== 'id') return false;
      if (TYPE_WORDS[t.v]) return true;
      var s = lookup(t.v);
      return !!(s && s.kind === 'typedef');
    }

    function parseStruct() {
      var tok = next(), name = null, st;
      if (peek().t === 'id' && !at('{')) name = next().v;
      if (name && tags[name]) st = tags[name];
      else { st = { kind: 'struct', name: name, fields: null, size: 0, align: 1 }; if (name) tags[name] = st; }
      if (accept('{')) {
        if (st.fields) fail("struct '" + name + "' 를 두 번 정의했습니다", tok);
        var fields = [], off = 0, al = 1;
        while (!accept('}')) {
          var ds = parseDeclSpec();
          for (;;) {
            var d = parseDeclarator(ds.type, false);
            if (at(':')) fail('비트필드는 지원하지 않습니다', peek());
            if (!d.name) fail('구조체 멤버 이름이 없습니다', d.tok);
            if (d.type.kind === 'func' || d.type.size <= 0) fail("멤버 '" + d.name + "' 의 형이 완전하지 않습니다", d.tok);
            off = (off + d.type.align - 1) & ~(d.type.align - 1);
            fields.push({ name: d.name, type: d.type, offset: off });
            off += d.type.size; if (d.type.align > al) al = d.type.align;
            if (!accept(',')) break;
          }
          expect(';');
        }
        st.fields = fields; st.align = al; st.size = (off + al - 1) & ~(al - 1);
      }
      return st;
    }

    function parseEnum() {
      next();
      if (peek().t === 'id' && !at('{')) next();
      if (accept('{')) {
        var v = 0;
        while (!accept('}')) {
          var t = next();
          if (t.t !== 'id') fail('enum 상수 이름이 필요합니다', t);
          if (accept('=')) v = constInt(parseCond());
          declare({ kind: 'enum', name: t.v, value: v, type: T_INT }, t);
          v++;
          if (!accept(',')) { expect('}'); break; }
        }
      }
      return T_INT;
    }

    function parseDeclSpec() {
      var storage = null, base = null, sign = null, size = null, ty = null, start = peek();
      for (;;) {
        var t = peek();
        if (t.t !== 'id') break;
        var v = t.v;
        if (IGNORED_WORDS[v]) { next(); continue; }
        if (v === 'static' || v === 'extern' || v === 'typedef') { storage = v; next(); continue; }
        if (v === 'signed' || v === 'unsigned') { sign = v; next(); continue; }
        if (v === 'short') { size = 'short'; next(); continue; }
        if (v === 'long') { if (size === 'long') fail('long long 은 지원하지 않습니다', t); size = 'long'; next(); continue; }
        if (v === 'void' || v === 'char' || v === 'int' || v === 'float' || v === 'double' || v === '_Bool') { base = v; next(); continue; }
        if (v === 'struct') { ty = parseStruct(); continue; }
        if (v === 'union') fail('union 은 지원하지 않습니다', t);
        if (v === 'enum') { ty = parseEnum(); continue; }
        if (!base && !sign && !size && !ty) {
          var s = lookup(v);
          if (s && s.kind === 'typedef') { ty = s.type; next(); continue; }
        }
        break;
      }
      if (!ty) {
        var u = sign === 'unsigned';
        if (base === 'void') ty = T_VOID;
        else if (base === 'float') ty = T_FLOAT;
        else if (base === 'double') ty = T_DOUBLE;
        else if (base === '_Bool') ty = T_UCHAR;
        else if (base === 'char') ty = u ? T_UCHAR : T_CHAR;
        else if (size === 'short') ty = u ? T_USHORT : T_SHORT;
        else if (base === 'int' || size === 'long' || sign) ty = u ? T_UINT : T_INT;
        else fail("형이 와야 하는데 '" + tokText(start) + "' 가 왔습니다", start);
      }
      return { type: ty, storage: storage };
    }

    function parseParams() {
      var params = [];
      if (accept(')')) return params;
      if (at('void') && peek(1).v === ')') { pos += 2; return params; }
      for (;;) {
        if (at('...')) fail('가변 인자 함수는 지원하지 않습니다', peek());
        var ds = parseDeclSpec(), d = parseDeclarator(ds.type, false, true), ty = d.type;
        if (ty.kind === 'array') ty = tPtr(ty.of);
        if (ty.kind === 'struct') fail('구조체를 값으로 넘기는 것은 지원하지 않습니다. 포인터를 쓰세요', d.tok);
        if (ty.kind === 'func') fail('함수 포인터 인자는 지원하지 않습니다', d.tok);
        params.push({ name: d.name, type: ty, tok: d.tok });
        if (!accept(',')) break;
      }
      expect(')');
      return params;
    }

    function parseDeclarator(base, abstract, optionalName) {
      var type = base, tok = peek(), name = null;
      while (accept('*')) { type = tPtr(type); while (peek().t === 'id' && IGNORED_WORDS[peek().v]) next(); }
      tok = peek();
      if (!abstract && peek().t === 'id' && !TYPE_WORDS[peek().v]) name = next().v;
      else if (at('(') && !abstract && !optionalName) fail('괄호로 감싼 선언자(함수 포인터 등)는 지원하지 않습니다', peek());
      if (name && accept('(')) {
        var params = parseParams();
        if (type.kind === 'struct') fail('구조체를 값으로 돌려주는 것은 지원하지 않습니다. 포인터 인자를 쓰세요', tok);
        return { name: name, type: { kind: 'func', ret: type, params: params, size: 0, align: 1 }, tok: tok };
      }
      var dims = [];
      while (accept('[')) {
        if (accept(']')) dims.push(-1);
        else { var n = constInt(parseCond()); if (n <= 0) fail('배열 크기는 양수여야 합니다', tok); expect(']'); dims.push(n); }
      }
      for (var i = dims.length - 1; i >= 0; i--) type = tArr(type, dims[i]);
      return { name: name, type: type, tok: tok };
    }

    function parseTypeName() {
      var ds = parseDeclSpec();
      return parseDeclarator(ds.type, true).type;
    }

    /* ── 식: 노드 생성 ── */
    function N(op, type, props, tok) { var n = props || {}; n.op = op; n.type = type; n.tok = tok; return n; }
    function num(v, type, tok) { return N('num', type, { v: v }, tok); }

    function rval(e) {
      if (e.type.kind === 'array') return N('decay', tPtr(e.type.of), { e: e }, e.tok);
      if (e.type.kind === 'func') fail('함수는 호출로만 쓸 수 있습니다 (함수 포인터 미지원)', e.tok);
      if (e.type.kind === 'void') fail('값이 없는 식을 값으로 썼습니다', e.tok);
      return e;
    }
    function arith(a, b, tok) {
      if (!isArith(a) || !isArith(b)) fail("산술 연산을 할 수 없는 형입니다 ('" + typeName(a) + "' 와 '" + typeName(b) + "')", tok);
      if (a.kind === 'float' || b.kind === 'float') return ((a.kind === 'float' && a.size === 8) || (b.kind === 'float' && b.size === 8)) ? T_DOUBLE : T_FLOAT;
      a = promote(a); b = promote(b);
      return (a.unsigned || b.unsigned) ? T_UINT : T_INT;
    }
    function conv(e, to, tok) {
      e = rval(e);
      var from = e.type;
      if (to.kind === 'struct') {
        if (from !== to) fail("'" + typeName(from) + "' 를 '" + typeName(to) + "' 로 바꿀 수 없습니다", tok || e.tok);
        return e;
      }
      if (from.kind === 'struct') fail("구조체를 '" + typeName(to) + "' 로 바꿀 수 없습니다", tok || e.tok);
      if (to.kind === 'void') return N('cast', T_VOID, { e: e }, e.tok);
      if (isPtr(to) && isFlt(from)) fail('실수를 포인터로 바꿀 수 없습니다', tok || e.tok);
      if (isFlt(to) && isPtr(from)) fail('포인터를 실수로 바꿀 수 없습니다', tok || e.tok);
      if (from.kind === to.kind && from.size === to.size && (from.kind !== 'int' || from.unsigned === to.unsigned)) {
        if (from.kind === 'ptr') return N('cast', to, { e: e }, e.tok);
        return e;
      }
      if (e.op === 'num' && isArith(to)) return num(foldCast(e.v, to), to, e.tok);
      return N('cast', to, { e: e }, e.tok);
    }
    function foldCast(v, to) {
      if (to.kind === 'float') return to.size === 4 ? Math.fround(v) : v;
      v = Math.trunc(v);
      if (!isFinite(v)) v = 0;
      if (to.size === 1) return to.unsigned ? (v & 255) : ((v << 24) >> 24);
      if (to.size === 2) return to.unsigned ? (v & 65535) : ((v << 16) >> 16);
      return to.unsigned ? (v >>> 0) : (v | 0);
    }
    function needLv(e, what) { if (!e.lv) fail(what + ' 대상은 변수여야 합니다', e.tok); }
    function markAddr(e) {
      while (e.op === 'member') e = e.e;
      if (e.op === 'var') e.sym.addrTaken = true;
    }

    function binary(op, a, b, tok) {
      a = rval(a); b = rval(b);
      var ta = a.type, tb = b.type, ct;
      if (ta.kind === 'struct' || tb.kind === 'struct') fail("구조체에는 '" + op + "' 연산을 쓸 수 없습니다", tok);
      if (op === '+' || op === '-') {
        if (isPtr(ta) && isInt(tb)) return N('ptradd', ta, { a: a, b: conv(b, T_INT), neg: op === '-', scale: ta.to.size || 1 }, tok);
        if (isInt(ta) && isPtr(tb) && op === '+') return N('ptradd', tb, { a: b, b: conv(a, T_INT), neg: false, scale: tb.to.size || 1 }, tok);
        if (isPtr(ta) && isPtr(tb) && op === '-') return N('ptrdiff', T_INT, { a: a, b: b, scale: ta.to.size || 1 }, tok);
      }
      if (op === '&&' || op === '||') return N('logic', T_INT, { bop: op, a: a, b: b }, tok);
      if (op === '==' || op === '!=' || op === '<' || op === '>' || op === '<=' || op === '>=') {
        if (isPtr(ta) || isPtr(tb)) ct = T_UINT; else ct = arith(ta, tb, tok);
        return fold(N('bin', T_INT, { bop: op, a: conv(a, ct), b: conv(b, ct), ct: ct }, tok));
      }
      if (op === '<<' || op === '>>') {
        if (!isInt(ta) || !isInt(tb)) fail('시프트는 정수에만 쓸 수 있습니다', tok);
        ct = promote(ta);
        return fold(N('bin', ct, { bop: op, a: conv(a, ct), b: conv(b, T_INT), ct: ct }, tok));
      }
      ct = arith(ta, tb, tok);
      if ((op === '%' || op === '&' || op === '|' || op === '^') && !isInt(ct)) fail("'" + op + "' 는 정수에만 쓸 수 있습니다", tok);
      return fold(N('bin', ct, { bop: op, a: conv(a, ct), b: conv(b, ct), ct: ct }, tok));
    }

    /* 상수끼리의 연산은 미리 계산한다 (배열 크기, case, 전역 초기값에 필요) */
    function fold(n) {
      var a = n.a, b = n.b;
      if (a.op !== 'num' || b.op !== 'num') return n;
      var x = a.v, y = b.v, ct = n.ct, r;
      var isI = ct.kind === 'int';
      switch (n.bop) {
        case '+': r = x + y; break;
        case '-': r = x - y; break;
        case '*': r = isI ? Math.imul(x, y) : x * y; break;
        case '/': if (isI) { if (y === 0) return n; r = Math.trunc(x / y); } else r = x / y; break;
        case '%': if (y === 0) return n; r = x % y; break;
        case '&': r = x & y; break;
        case '|': r = x | y; break;
        case '^': r = x ^ y; break;
        case '<<': r = x << (y & 31); break;
        case '>>': r = ct.unsigned ? (x >>> (y & 31)) : (x >> (y & 31)); break;
        case '==': r = +(x === y); break;
        case '!=': r = +(x !== y); break;
        case '<': r = +(x < y); break;
        case '>': r = +(x > y); break;
        case '<=': r = +(x <= y); break;
        case '>=': r = +(x >= y); break;
        default: return n;
      }
      return num(foldCast(r, n.type), n.type, n.tok);
    }

    function constNum(e) {
      if (e.op === 'cast' && e.e.op === 'num') return foldCast(e.e.v, e.type);
      if (e.op !== 'num') fail('상수 식이 필요합니다', e.tok);
      return e.v;
    }
    function constInt(e) {
      e = rval(e);
      if (!isInt(e.type)) fail('정수 상수 식이 필요합니다', e.tok);
      return constNum(e) | 0;
    }

    function assign(lhs, rhs, tok) {
      needLv(lhs, '대입');
      if (lhs.type.kind === 'array') fail('배열에는 대입할 수 없습니다', tok);
      if (lhs.type.kind === 'struct') {
        if (rhs.type !== lhs.type || !rhs.lv) fail('구조체는 같은 형의 변수끼리만 대입할 수 있습니다', tok);
        return N('copy', T_VOID, { a: lhs, b: rhs, size: lhs.type.size }, tok);
      }
      return N('assign', lhs.type, { a: lhs, b: conv(rhs, lhs.type, tok) }, tok);
    }
    function opAssign(op, lhs, rhs, tok) {
      needLv(lhs, '대입');
      if (!isScalar(lhs.type)) fail("'" + op + "=' 를 쓸 수 없는 형입니다", tok);
      rhs = rval(rhs);
      if (isPtr(lhs.type)) {
        if ((op !== '+' && op !== '-') || !isInt(rhs.type)) fail('포인터에는 정수를 더하거나 빼는 것만 됩니다', tok);
        return N('opassign', lhs.type, { a: lhs, b: conv(rhs, T_INT), bop: op, ct: T_INT, scale: lhs.type.to.size || 1 }, tok);
      }
      var ct;
      if (op === '<<' || op === '>>') { ct = promote(lhs.type); rhs = conv(rhs, T_INT); }
      else {
        ct = arith(lhs.type, rhs.type, tok);
        if ((op === '%' || op === '&' || op === '|' || op === '^') && !isInt(ct)) fail("'" + op + "=' 는 정수에만 쓸 수 있습니다", tok);
        rhs = conv(rhs, ct);
      }
      return N('opassign', lhs.type, { a: lhs, b: rhs, bop: op, ct: ct, scale: 1 }, tok);
    }
    function incDec(e, delta, post, tok) {
      needLv(e, '++/--');
      if (!isScalar(e.type)) fail('++/-- 를 쓸 수 없는 형입니다', tok);
      return N('incdec', e.type, { a: e, delta: delta, post: post, scale: isPtr(e.type) ? (e.type.to.size || 1) : 1 }, tok);
    }

    /* ── 식: 문법 ── */
    function parseExpr() {
      var e = parseAssign();
      while (at(',')) { var t = next(); e = N('comma', null, { a: e, b: parseAssign() }, t); e.type = e.b.type; }
      return e;
    }
    function parseAssign() {
      var lhs = parseCond(), t = peek();
      if (t.t !== 'p') return lhs;
      if (t.v === '=') { next(); return assign(lhs, parseAssign(), t); }
      var m = /^(\+|-|\*|\/|%|&|\||\^|<<|>>)=$/.exec(t.v);
      if (m) { next(); return opAssign(m[1], lhs, parseAssign(), t); }
      return lhs;
    }
    function parseCond() {
      var c = parseBin(0);
      if (!at('?')) return c;
      var t = next(), a = parseExpr();
      expect(':');
      var b = parseCond();
      c = rval(c);
      if (!isScalar(c.type)) fail('조건은 수나 포인터여야 합니다', t);
      if (c.op === 'num') return c.v ? a : b;
      if (a.type.kind === 'void' && b.type.kind === 'void') return N('cond', T_VOID, { c: c, a: a, b: b }, t);
      a = rval(a); b = rval(b);
      var ty;
      if (isArith(a.type) && isArith(b.type)) ty = arith(a.type, b.type, t);
      else if (isPtr(a.type)) ty = a.type;
      else if (isPtr(b.type)) ty = b.type;
      else fail("'?:' 의 두 결과 형이 맞지 않습니다", t);
      return N('cond', ty, { c: c, a: conv(a, ty), b: conv(b, ty) }, t);
    }
    var LEVELS = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
    function parseBin(lv) {
      if (lv >= LEVELS.length) return parseCast();
      var e = parseBin(lv + 1);
      for (;;) {
        var t = peek();
        if (t.t !== 'p' || LEVELS[lv].indexOf(t.v) < 0) return e;
        next();
        e = binary(t.v, e, parseBin(lv + 1), t);
      }
    }
    function parseCast() {
      if (at('(') && isTypeStart(peek(1))) {
        var t = next(), ty = parseTypeName();
        expect(')');
        var e = parseCast();
        if (ty.kind !== 'void' && !isScalar(ty)) fail('이 형으로는 변환할 수 없습니다', t);
        if (ty.kind === 'void') return N('cast', T_VOID, { e: e.type.kind === 'void' ? e : rval(e) }, t);
        var c = conv(e, ty, t);
        return c === e || (c.op === 'decay') ? N('cast', ty, { e: rval(e) }, t) : c;
      }
      return parseUnary();
    }
    function parseUnary() {
      var t = peek(), e;
      if (t.t === 'p') {
        switch (t.v) {
          case '++': next(); return incDec(parseUnary(), 1, false, t);
          case '--': next(); return incDec(parseUnary(), -1, false, t);
          case '&':
            next(); e = parseCast();
            if (e.type.kind === 'func') fail('함수 포인터는 지원하지 않습니다', t);
            needLv(e, '&'); markAddr(e);
            return N('addr', tPtr(e.type), { e: e }, t);
          case '*':
            next(); e = rval(parseCast());
            if (!isPtr(e.type)) fail("'*' 는 포인터에만 쓸 수 있습니다", t);
            if (e.type.to.kind === 'void') fail('void 포인터는 형 변환 뒤에 참조해야 합니다', t);
            return N('deref', e.type.to, { e: e, lv: true }, t);
          case '+': next(); e = rval(parseCast()); if (!isArith(e.type)) fail("'+' 를 쓸 수 없는 형입니다", t); return conv(e, promote(e.type));
          case '-':
            next(); e = rval(parseCast());
            if (!isArith(e.type)) fail("'-' 를 쓸 수 없는 형입니다", t);
            e = conv(e, promote(e.type));
            if (e.op === 'num') return num(foldCast(-e.v, e.type), e.type, t);
            return N('neg', e.type, { e: e }, t);
          case '!':
            next(); e = rval(parseCast());
            if (!isScalar(e.type)) fail("'!' 를 쓸 수 없는 형입니다", t);
            if (e.op === 'num') return num(e.v ? 0 : 1, T_INT, t);
            return N('not', T_INT, { e: e }, t);
          case '~':
            next(); e = rval(parseCast());
            if (!isInt(e.type)) fail("'~' 는 정수에만 쓸 수 있습니다", t);
            e = conv(e, promote(e.type));
            if (e.op === 'num') return num(foldCast(~e.v, e.type), e.type, t);
            return N('bitnot', e.type, { e: e }, t);
        }
      }
      if (t.t === 'id' && t.v === 'sizeof') {
        next();
        var ty;
        if (at('(') && isTypeStart(peek(1))) { next(); ty = parseTypeName(); expect(')'); }
        else ty = parseUnary().type;
        if (ty.size <= 0) fail('크기를 알 수 없는 형입니다', t);
        return num(ty.size, T_UINT, t);
      }
      return parsePostfix();
    }
    function parsePostfix() {
      var e = parsePrimary();
      for (;;) {
        var t = peek();
        if (t.t !== 'p') return e;
        if (t.v === '[') {
          next();
          var idx = parseExpr();
          expect(']');
          var p = binary('+', e, idx, t);
          if (!isPtr(p.type) || p.type.to.kind === 'void') fail("'[]' 는 배열이나 포인터에만 쓸 수 있습니다", t);
          e = N('deref', p.type.to, { e: p, lv: true }, t);
        } else if (t.v === '(') {
          next();
          e = parseCall(e, t);
        } else if (t.v === '.' || t.v === '->') {
          next();
          var nm = next(), st;
          if (nm.t !== 'id') fail('멤버 이름이 필요합니다', nm);
          if (t.v === '.') { st = e.type; if (st.kind !== 'struct') fail("'.' 는 구조체에만 쓸 수 있습니다", t); }
          else { e = rval(e); if (!isPtr(e.type) || e.type.to.kind !== 'struct') fail("'->' 는 구조체 포인터에만 쓸 수 있습니다", t); st = e.type.to; }
          if (!st.fields) fail("struct '" + st.name + "' 가 아직 정의되지 않았습니다", t);
          var f = null;
          for (var i = 0; i < st.fields.length; i++) if (st.fields[i].name === nm.v) f = st.fields[i];
          if (!f) fail("struct '" + (st.name || '') + "' 에 멤버 '" + nm.v + "' 가 없습니다", nm);
          e = N(t.v === '.' ? 'member' : 'arrow', f.type, { e: e, off: f.offset, lv: true }, t);
        } else if (t.v === '++') { next(); e = incDec(e, 1, true, t); }
        else if (t.v === '--') { next(); e = incDec(e, -1, true, t); }
        else return e;
      }
    }
    function parseCall(callee, tok) {
      var args = [];
      if (!accept(')')) { for (;;) { args.push(parseAssign()); if (!accept(',')) break; } expect(')'); }
      var name = callee.op === 'func' ? callee.sym.name : (callee.op === 'builtin' ? callee.name : null);
      if (!name) fail('함수 이름으로만 호출할 수 있습니다 (함수 포인터 미지원)', tok);
      var ptypes, ret;
      if (callee.op === 'builtin') { ptypes = BUILTINS[name].p; ret = BUILTINS[name].r; }
      else { ptypes = callee.sym.type.params.map(function (p) { return p.type; }); ret = callee.sym.type.ret; }
      if (args.length !== ptypes.length) fail("'" + name + "' 는 인자 " + ptypes.length + '개를 받는데 ' + args.length + '개를 넘겼습니다', tok);
      args = args.map(function (a, i) { return conv(a, ptypes[i], a.tok || tok); });
      if (callee.op === 'builtin') return N('bcall', ret, { name: name, args: args }, tok);
      return N('call', ret, { sym: callee.sym, args: args }, tok);
    }
    function parsePrimary() {
      var t = next();
      if (t.t === 'num') return num(t.v, t.type, t);
      if (t.t === 'str') {
        var bytes = t.v.slice();
        while (peek().t === 'str') bytes = bytes.concat(next().v);
        bytes.push(0);
        var addr = dataAlloc(bytes.length, 1);
        data.bytes.set(bytes, addr - DATA_BASE);
        return N('str', tArr(T_CHAR, bytes.length), { addr: addr, lv: true }, t);
      }
      if (t.t === 'p' && t.v === '(') { var e = parseExpr(); expect(')'); return e; }
      if (t.t === 'id') {
        var s = lookup(t.v);
        if (!s) {
          if (BUILTINS[t.v]) return N('builtin', T_VOID, { name: t.v }, t);
          if (TYPE_WORDS[t.v]) fail("여기에는 식이 와야 하는데 '" + t.v + "' 가 왔습니다", t);
          fail("'" + t.v + "' 는 선언되지 않았습니다", t);
        }
        if (s.kind === 'enum') return num(s.value, T_INT, t);
        if (s.kind === 'typedef') fail("형 이름 '" + t.v + "' 를 식에 쓸 수 없습니다", t);
        if (s.kind === 'func') return N('func', s.type, { sym: s }, t);
        return N('var', s.type, { sym: s, lv: true }, t);
      }
      fail("식이 와야 하는데 '" + tokText(t) + "' 가 왔습니다", t);
    }

    /* ── 초기화식 ── */
    function parseInit(type, off, items, tok) {
      if (type.kind === 'array' || type.kind === 'struct') {
        if (!at('{')) {
          if (type.kind === 'struct') { items.push({ off: off, type: type, e: parseAssign() }); return; }
          fail('배열 초기값은 { } 로 감싸야 합니다', peek());
        }
        next();
        var i = 0, n = type.kind === 'array' ? type.len : type.fields.length;
        while (!at('}')) {
          if (type.kind === 'struct' && at('.')) {
            next();
            var nm = next(), k = -1;
            for (var q = 0; q < type.fields.length; q++) if (type.fields[q].name === nm.v) k = q;
            if (k < 0) fail("멤버 '" + nm.v + "' 가 없습니다", nm);
            expect('='); i = k;
          } else if (type.kind === 'array' && at('[')) { next(); i = constInt(parseCond()); expect(']'); expect('='); }
          if (n >= 0 && i >= n) fail('초기값이 너무 많습니다', peek());
          if (type.kind === 'array') parseInit(type.of, off + i * type.of.size, items, tok);
          else parseInit(type.fields[i].type, off + type.fields[i].offset, items, tok);
          i++;
          if (!accept(',')) break;
        }
        expect('}');
        if (type.kind === 'array' && type.len < 0) { type.len = i; type.size = i * type.of.size; }
        return;
      }
      if (accept('{')) { items.push({ off: off, type: type, e: conv(parseAssign(), type, tok) }); accept(','); expect('}'); return; }
      items.push({ off: off, type: type, e: conv(parseAssign(), type, tok) });
    }

    function globalInit(sym, tok) {
      var items = [];
      parseInit(sym.type, 0, items, tok);
      if (sym.type.kind === 'array' && sym.addr === undefined) sym.addr = dataAlloc(sym.type.size, sym.type.align);
      items.forEach(function (it) {
        if (it.type.kind === 'struct') fail('전역 구조체는 { } 로 초기화해야 합니다', tok);
        var e = it.e;
        if (isPtr(it.type) && e.op === 'cast' && e.e.op === 'num') { dataWrite(sym.addr + it.off, T_UINT, e.e.v); return; }
        if (isPtr(it.type)) fail('전역 포인터의 초기값은 0만 됩니다', tok);
        dataWrite(sym.addr + it.off, it.type, constNum(e));
      });
    }

    /* ── 문장 ── */
    function newLocal(name, type, tok) {
      var sym = { kind: 'var', name: name, type: type, storage: 'local', addrTaken: false, id: uniq++ };
      curFn.locals.push(sym);
      return declare(sym, tok);
    }

    function parseLocalDecl(out) {
      var ds = parseDeclSpec();
      if (accept(';')) return;
      for (;;) {
        var d = parseDeclarator(ds.type, false);
        if (!d.name) fail('변수 이름이 필요합니다', d.tok);
        if (ds.storage === 'typedef') declare({ kind: 'typedef', name: d.name, type: d.type }, d.tok);
        else if (d.type.kind === 'func') declareFunc(d, ds.storage);
        else if (ds.storage === 'static' || ds.storage === 'extern') {
          var g = { kind: 'var', name: d.name, type: d.type, storage: 'global' };
          if (d.type.kind !== 'array' || d.type.len >= 0) g.addr = dataAlloc(d.type.size, d.type.align);
          declare(g, d.tok);
          if (accept('=')) globalInit(g, d.tok);
        } else {
          var hasInit = at('='), sym;
          if (hasInit) {
            next();
            var items = [];
            if (isAgg(d.type)) {
              parseInit(d.type, 0, items, d.tok);
              if (d.type.size <= 0) fail("'" + d.name + "' 의 크기를 알 수 없습니다", d.tok);
              sym = newLocal(d.name, d.type, d.tok);
              if (items.length === 1 && items[0].type === d.type && d.type.kind === 'struct') {
                if (items[0].e.type !== d.type || !items[0].e.lv) fail('구조체 초기값의 형이 맞지 않습니다', d.tok);
                out.push({ s: 'expr', e: N('copy', T_VOID, { a: N('var', d.type, { sym: sym, lv: true }, d.tok), b: items[0].e, size: d.type.size }, d.tok) });
              } else out.push({ s: 'init', sym: sym, items: items, tok: d.tok });
            } else {
              var e = parseAssign();
              sym = newLocal(d.name, d.type, d.tok);
              out.push({ s: 'expr', e: N('assign', d.type, { a: N('var', d.type, { sym: sym, lv: true }, d.tok), b: conv(e, d.type, d.tok) }, d.tok) });
            }
          } else {
            if (d.type.size <= 0) fail("'" + d.name + "' 의 형이 완전하지 않습니다", d.tok);
            newLocal(d.name, d.type, d.tok);
          }
        }
        if (!accept(',')) break;
      }
      expect(';');
    }

    function parseBlock() {
      expect('{');
      scopes.push(Object.create(null));
      var items = [];
      while (!at('}')) {
        if (peek().t === 'eof') fail("'}' 가 빠졌습니다", peek());
        if (isTypeStart(peek()) && !(peek(1).t === 'p' && peek(1).v === ':')) parseLocalDecl(items);
        else items.push(parseStmt());
      }
      next();
      scopes.pop();
      return { s: 'block', items: items };
    }

    function parseCondExpr(what) {
      var t = peek(), e = rval(parseExpr());
      if (!isScalar(e.type)) fail(what + ' 조건은 수나 포인터여야 합니다', t);
      return e;
    }

    function parseStmt() {
      var t = peek();
      if (t.t === 'p') {
        if (t.v === '{') return parseBlock();
        if (t.v === ';') { next(); return { s: 'empty' }; }
      }
      if (t.t === 'id') {
        var c, body;
        switch (t.v) {
          case 'if':
            next(); expect('('); c = parseCondExpr('if'); expect(')');
            var a = parseStmt(), b = null;
            if (accept('else')) b = parseStmt();
            return { s: 'if', c: c, a: a, b: b };
          case 'while':
            next(); expect('('); c = parseCondExpr('while'); expect(')');
            return { s: 'while', c: c, body: parseStmt() };
          case 'do':
            next(); body = parseStmt();
            if (!accept('while')) fail("do 뒤에 while 이 필요합니다", peek());
            expect('('); c = parseCondExpr('while'); expect(')'); expect(';');
            return { s: 'dowhile', c: c, body: body };
          case 'for':
            next(); expect('(');
            scopes.push(Object.create(null));
            var init = [], inc = null;
            c = null;
            if (!accept(';')) {
              if (isTypeStart(peek())) parseLocalDecl(init);
              else { init.push({ s: 'expr', e: parseExpr() }); expect(';'); }
            }
            if (!at(';')) c = parseCondExpr('for');
            expect(';');
            if (!at(')')) inc = parseExpr();
            expect(')');
            body = parseStmt();
            scopes.pop();
            return { s: 'for', init: init, c: c, inc: inc, body: body };
          case 'return':
            next();
            var rt = curFn.sym.type.ret, e = null;
            if (!at(';')) {
              e = parseExpr();
              if (rt.kind === 'void') fail('void 함수는 값을 돌려줄 수 없습니다', t);
              e = conv(e, rt, t);
            } else if (rt.kind !== 'void') fail('돌려줄 값이 필요합니다', t);
            expect(';');
            return { s: 'return', e: e, tok: t };
          case 'break': next(); expect(';'); return { s: 'break', tok: t };
          case 'continue': next(); expect(';'); return { s: 'continue', tok: t };
          case 'switch':
            next(); expect('(');
            var se = rval(parseExpr());
            if (!isInt(se.type)) fail('switch 식은 정수여야 합니다', t);
            expect(')'); expect('{');
            scopes.push(Object.create(null));
            var items = [];
            while (!at('}')) {
              if (peek().t === 'eof') fail("'}' 가 빠졌습니다", peek());
              if (at('case')) { var ct = next(), cv = constInt(parseCond()); expect(':'); items.push({ s: 'case', v: cv, tok: ct }); }
              else if (at('default')) { var dt = next(); expect(':'); items.push({ s: 'default', tok: dt }); }
              else if (isTypeStart(peek())) parseLocalDecl(items);
              else items.push(parseStmt());
            }
            next();
            scopes.pop();
            return { s: 'switch', e: conv(se, T_INT), items: items, tok: t };
          case 'case': case 'default': fail(t.v + ' 는 switch 의 { } 바로 안쪽에만 쓸 수 있습니다', t); break;
          case 'goto': fail('goto 는 지원하지 않습니다', t); break;
        }
      }
      var ex = parseExpr();
      expect(';');
      return { s: 'expr', e: ex };
    }

    /* ── 최상위 선언 ── */
    function declareFunc(d, storage) {
      var s = scopes[0][d.name];
      if (s) {
        if (s.kind !== 'func') fail("'" + d.name + "' 는 이미 다른 것으로 선언됐습니다", d.tok);
        if (s.type.params.length !== d.type.params.length) fail("'" + d.name + "' 의 인자 수가 앞의 선언과 다릅니다", d.tok);
        return s;
      }
      s = { kind: 'func', name: d.name, type: d.type, isStatic: storage === 'static', index: -1, defined: false, tok: d.tok };
      scopes[0][d.name] = s;
      return s;
    }

    function parseExternal() {
      var ds = parseDeclSpec();
      if (accept(';')) return;
      for (;;) {
        var d = parseDeclarator(ds.type, false);
        if (!d.name) fail('이름이 필요합니다', d.tok);
        if (ds.storage === 'typedef') {
          scopes[0][d.name] = { kind: 'typedef', name: d.name, type: d.type };
        } else if (d.type.kind === 'func') {
          var fs = declareFunc(d, ds.storage);
          if (at('{')) {
            if (fs.defined) fail("함수 '" + d.name + "' 를 두 번 정의했습니다", d.tok);
            fs.defined = true; fs.type = d.type;
            if (ds.storage === 'static') fs.isStatic = true;
            var fn = { sym: fs, params: [], locals: [], body: null };
            curFn = fn;
            scopes.push(Object.create(null));
            d.type.params.forEach(function (p) {
              if (!p.name) fail('함수 정의의 인자에는 이름이 필요합니다', p.tok);
              var ps = { kind: 'var', name: p.name, type: p.type, storage: 'param', addrTaken: false, id: uniq++ };
              fn.params.push(ps); declare(ps, p.tok);
            });
            fn.body = parseBlock();
            scopes.pop();
            curFn = null;
            funcs.push(fn);
            return;
          }
        } else {
          var g = scopes[0][d.name];
          if (g && g.kind !== 'var') fail("'" + d.name + "' 는 이미 다른 것으로 선언됐습니다", d.tok);
          if (!g) {
            g = { kind: 'var', name: d.name, type: d.type, storage: 'global' };
            if (d.type.kind !== 'array' || d.type.len >= 0) {
              if (d.type.size <= 0) fail("'" + d.name + "' 의 형이 완전하지 않습니다", d.tok);
              g.addr = dataAlloc(d.type.size, d.type.align);
            }
            scopes[0][d.name] = g;
          }
          if (accept('=')) globalInit(g, d.tok);
        }
        if (!accept(',')) break;
      }
      expect(';');
    }

    while (peek().t !== 'eof') parseExternal();
    return { funcs: funcs, data: data, globals: scopes[0] };
  }

  /* ════════════ 코드 생성 ════════════ */
  function leb(out, v) { v >>>= 0; do { var b = v & 0x7F; v >>>= 7; if (v) b |= 0x80; out.push(b); } while (v); }
  function sleb(out, v) {
    v |= 0;
    for (;;) {
      var b = v & 0x7F; v >>= 7;
      if ((v === 0 && !(b & 0x40)) || (v === -1 && (b & 0x40))) { out.push(b); return; }
      out.push(b | 0x80);
    }
  }
  var cvBuf = new DataView(new ArrayBuffer(8));

  function genFunction(fn, ctx) {
    var code = [], nparams = fn.params.length, localTypes = [], frame = 0, ctl = [];
    var ret = fn.sym.type.ret;

    function emit() { for (var i = 0; i < arguments.length; i++) code.push(arguments[i]); }
    function i32c(v) { code.push(0x41); sleb(code, v); }
    function f32c(v) { cvBuf.setFloat32(0, v, true); code.push(0x43, cvBuf.getUint8(0), cvBuf.getUint8(1), cvBuf.getUint8(2), cvBuf.getUint8(3)); }
    function f64c(v) { cvBuf.setFloat64(0, v, true); code.push(0x44); for (var i = 0; i < 8; i++) code.push(cvBuf.getUint8(i)); }
    function tmp(w) { localTypes.push(w); return nparams + localTypes.length - 1; }
    function lget(i) { code.push(0x20); leb(code, i); }
    function lset(i) { code.push(0x21); leb(code, i); }
    function ltee(i) { code.push(0x22); leb(code, i); }
    function allocFrame(sym) {
      var a = sym.type.align || 1;
      frame = (frame + a - 1) & ~(a - 1);
      sym.frameOff = frame; sym.reg = null;
      frame += Math.max(sym.type.size, 1);
    }

    fn.params.forEach(function (p, i) { p.reg = i; p.argIndex = i; });
    fn.params.forEach(function (p) { if (p.addrTaken) allocFrame(p); });
    fn.locals.forEach(function (s) { if (isAgg(s.type) || s.addrTaken) allocFrame(s); else s.reg = tmp(wt(s.type)); });
    frame = (frame + 15) & ~15;
    var fp = frame ? tmp(0x7F) : -1;
    var retLocal = ret.kind !== 'void' ? tmp(wt(ret)) : -1;

    function load(t) {
      if (t.kind === 'float') emit(t.size === 8 ? 0x2B : 0x2A, t.size === 8 ? 3 : 2, 0);
      else if (t.kind === 'int' && t.size === 1) emit(t.unsigned ? 0x2D : 0x2C, 0, 0);
      else if (t.kind === 'int' && t.size === 2) emit(t.unsigned ? 0x2F : 0x2E, 1, 0);
      else emit(0x28, 2, 0);
    }
    function store(t) {
      if (t.kind === 'float') emit(t.size === 8 ? 0x39 : 0x38, t.size === 8 ? 3 : 2, 0);
      else if (t.kind === 'int' && t.size === 1) emit(0x3A, 0, 0);
      else if (t.kind === 'int' && t.size === 2) emit(0x3B, 1, 0);
      else emit(0x36, 2, 0);
    }
    function narrow(to) {
      if (to.kind !== 'int' || to.size === 4) return;
      if (to.size === 1) { if (to.unsigned) { i32c(255); emit(0x71); } else emit(0xC0); }
      else { if (to.unsigned) { i32c(65535); emit(0x71); } else emit(0xC1); }
    }
    function convert(from, to) {
      if (isFlt(from)) {
        if (isFlt(to)) { if (from.size !== to.size) emit(to.size === 8 ? 0xBB : 0xB6); return; }
        var u = to.kind === 'int' && to.unsigned && to.size === 4;
        emit(0xFC, from.size === 4 ? (u ? 1 : 0) : (u ? 3 : 2));          /* 포화 변환: 범위를 넘어도 트랩하지 않는다 */
        narrow(to);
      } else if (isFlt(to)) {
        var us = from.kind === 'ptr' || (from.unsigned && from.size === 4);
        emit(to.size === 4 ? (us ? 0xB3 : 0xB2) : (us ? 0xB8 : 0xB7));
      } else if (to.kind === 'int' && to.size < 4 && !(from.kind === 'int' && from.size === to.size && from.unsigned === to.unsigned)) narrow(to);
    }
    function constOf(t, v) { if (t.kind === 'float') { if (t.size === 8) f64c(v); else f32c(v); } else i32c(v); }
    function binop(op, ct) {
      var w = wt(ct), u = ct.kind === 'ptr' || ct.unsigned;
      if (w === 0x7F) {
        switch (op) {
          case '+': emit(0x6A); break; case '-': emit(0x6B); break; case '*': emit(0x6C); break;
          case '/': emit(u ? 0x6E : 0x6D); break; case '%': emit(u ? 0x70 : 0x6F); break;
          case '&': emit(0x71); break; case '|': emit(0x72); break; case '^': emit(0x73); break;
          case '<<': emit(0x74); break; case '>>': emit(u ? 0x76 : 0x75); break;
          case '==': emit(0x46); break; case '!=': emit(0x47); break;
          case '<': emit(u ? 0x49 : 0x48); break; case '>': emit(u ? 0x4B : 0x4A); break;
          case '<=': emit(u ? 0x4D : 0x4C); break; case '>=': emit(u ? 0x4F : 0x4E); break;
        }
      } else {
        var d = w === 0x7C;
        switch (op) {
          case '+': emit(d ? 0xA0 : 0x92); break; case '-': emit(d ? 0xA1 : 0x93); break;
          case '*': emit(d ? 0xA2 : 0x94); break; case '/': emit(d ? 0xA3 : 0x95); break;
          case '==': emit(d ? 0x61 : 0x5B); break; case '!=': emit(d ? 0x62 : 0x5C); break;
          case '<': emit(d ? 0x63 : 0x5D); break; case '>': emit(d ? 0x64 : 0x5E); break;
          case '<=': emit(d ? 0x65 : 0x5F); break; case '>=': emit(d ? 0x66 : 0x60); break;
        }
      }
    }

    /* 주소를 스택에 올린다 */
    function addrOf(e) {
      switch (e.op) {
        case 'var':
          var s = e.sym;
          if (s.storage === 'global') {
            if (s.addr === undefined) fail("'" + s.name + "' 의 크기가 정해지지 않았습니다", e.tok);
            i32c(s.addr);
          } else { lget(fp); if (s.frameOff) { i32c(s.frameOff); emit(0x6A); } }
          return;
        case 'str': i32c(e.addr); return;
        /* 포인터를 거치는 접근은 주소를 검사한다: 널이거나 메모리 밖이면 그 자리에서 멈춘다 */
        case 'deref': gen(e.e, true); emit(0x10); leb(code, ctx.chk); return;
        case 'member': addrOf(e.e); if (e.off) { i32c(e.off); emit(0x6A); } return;
        case 'arrow': gen(e.e, true); emit(0x10); leb(code, ctx.chk); if (e.off) { i32c(e.off); emit(0x6A); } return;
      }
      fail('주소를 구할 수 없는 식입니다', e.tok);
    }
    function isReg(e) { return e.op === 'var' && e.sym.storage !== 'global' && e.sym.reg !== null && e.sym.reg !== undefined; }

    /* 조건: 0 이 아니면 참인 i32 */
    function genCond(e) {
      gen(e, true);
      if (isFlt(e.type)) { constOf(e.type, 0); emit(e.type.size === 8 ? 0x62 : 0x5C); }
    }

    function gen(e, want) {
      var t = e.type, a, b, r, v;
      switch (e.op) {
        case 'num': if (want) constOf(t, e.v); return;
        case 'str': if (want) i32c(e.addr); return;
        case 'var': case 'deref': case 'member': case 'arrow':
          if (!want) { if (e.op !== 'var') { addrOf(e); emit(0x1A); } return; }
          if (isAgg(t)) { addrOf(e); return; }
          if (isReg(e)) { lget(e.sym.reg); return; }
          addrOf(e); load(t); return;
        case 'decay': addrOf(e.e); if (!want) emit(0x1A); return;
        case 'addr': addrOf(e.e); if (!want) emit(0x1A); return;
        case 'cast':
          if (t.kind === 'void') { gen(e.e, false); return; }
          gen(e.e, true); convert(e.e.type, t);
          if (!want) emit(0x1A);
          return;
        case 'bin':
          gen(e.a, true); gen(e.b, true); binop(e.bop, e.ct);
          if (!want) emit(0x1A);
          return;
        case 'ptradd':
          gen(e.a, true); gen(e.b, true);
          if (e.scale !== 1) { i32c(e.scale); emit(0x6C); }
          emit(e.neg ? 0x6B : 0x6A);
          if (!want) emit(0x1A);
          return;
        case 'ptrdiff':
          gen(e.a, true); gen(e.b, true); emit(0x6B);
          if (e.scale !== 1) { i32c(e.scale); emit(0x6D); }
          if (!want) emit(0x1A);
          return;
        case 'logic':
          genCond(e.a);
          if (e.bop === '&&') { emit(0x04, 0x7F); genCond(e.b); i32c(0); emit(0x47, 0x05); i32c(0); emit(0x0B); }
          else { emit(0x04, 0x7F); i32c(1); emit(0x05); genCond(e.b); i32c(0); emit(0x47, 0x0B); }
          if (!want) emit(0x1A);
          return;
        case 'not':
          gen(e.e, true);
          if (isFlt(e.e.type)) { constOf(e.e.type, 0); emit(e.e.type.size === 8 ? 0x61 : 0x5B); } else emit(0x45);
          if (!want) emit(0x1A);
          return;
        case 'neg':
          if (isFlt(t)) { gen(e.e, true); emit(t.size === 8 ? 0x9A : 0x8C); }
          else { i32c(0); gen(e.e, true); emit(0x6B); }
          if (!want) emit(0x1A);
          return;
        case 'bitnot': gen(e.e, true); i32c(-1); emit(0x73); if (!want) emit(0x1A); return;
        case 'comma': gen(e.a, false); gen(e.b, want); return;
        case 'cond':
          genCond(e.c);
          if (t.kind === 'void') { emit(0x04, 0x40); gen(e.a, false); emit(0x05); gen(e.b, false); emit(0x0B); return; }
          emit(0x04, wt(t)); gen(e.a, true); emit(0x05); gen(e.b, true); emit(0x0B);
          if (!want) emit(0x1A);
          return;
        case 'copy':
          addrOf(e.a); addrOf(e.b); i32c(e.size); emit(0xFC, 0x0A, 0x00, 0x00);
          return;
        case 'assign':
          a = e.a;
          if (isReg(a)) { gen(e.b, true); if (want) ltee(a.sym.reg); else lset(a.sym.reg); return; }
          addrOf(a); gen(e.b, true);
          if (want) { r = tmp(wt(t)); ltee(r); store(t); lget(r); } else store(t);
          return;
        case 'opassign': case 'incdec':
          a = e.a;
          var isInc = e.op === 'incdec', ct = isInc ? (isPtr(t) ? T_INT : (isFlt(t) ? t : promote(t))) : e.ct;
          var addrL = -1, oldL = -1;
          if (!isReg(a)) { addrL = tmp(0x7F); addrOf(a); lset(addrL); }
          var cur = function () { if (addrL < 0) lget(a.sym.reg); else { lget(addrL); load(t); } };
          if (isInc && e.post && want) { oldL = tmp(wt(t)); cur(); lset(oldL); }
          if (addrL >= 0) lget(addrL);
          cur();
          if (isPtr(t)) {
            if (isInc) i32c(e.delta * e.scale);
            else { gen(e.b, true); if (e.scale !== 1) { i32c(e.scale); emit(0x6C); } }
            emit((isInc || e.bop === '+') ? 0x6A : 0x6B);
          } else {
            convert(t, ct);
            if (isInc) { constOf(ct, Math.abs(e.delta)); binop(e.delta > 0 ? '+' : '-', ct); }
            else { gen(e.b, true); binop(e.bop, ct); }
            convert(ct, t);
          }
          if (addrL < 0) {
            if (want && oldL < 0) ltee(a.sym.reg); else lset(a.sym.reg);
          } else if (want && oldL < 0) { r = tmp(wt(t)); ltee(r); store(t); lget(r); }
          else store(t);
          if (oldL >= 0) lget(oldL);
          return;
        case 'call':
          if (!e.sym.defined) fail("함수 '" + e.sym.name + "' 가 선언만 되고 정의되지 않았습니다", e.tok);
          e.args.forEach(function (x) { gen(x, true); });
          emit(0x10); leb(code, e.sym.index);
          if (!want && t.kind !== 'void') emit(0x1A);
          return;
        case 'bcall':
          v = BUILTINS[e.name];
          e.args.forEach(function (x) { gen(x, true); });
          if (v.op !== undefined) emit(v.op); else { emit(0x10); leb(code, v.imp); }
          if (!want) emit(0x1A);
          return;
        case 'func': case 'builtin': fail('함수는 호출로만 쓸 수 있습니다 (함수 포인터 미지원)', e.tok); return;
      }
      fail("내부 오류: 알 수 없는 식 '" + e.op + "'", e.tok);
    }

    function depthOf(role, tok, what) {
      for (var i = ctl.length - 1; i >= 0; i--) if (ctl[i] === role || (role === 'brk' && ctl[i] === 'loopbrk')) return ctl.length - 1 - i;
      fail(what + ' 를 쓸 수 있는 위치가 아닙니다', tok);
    }
    function open(op, role) { emit(op, 0x40); ctl.push(role); }
    function close() { emit(0x0B); ctl.pop(); }

    function stmt(s) {
      var i;
      switch (s.s) {
        case 'empty': return;
        case 'expr': gen(s.e, false); return;
        case 'block': s.items.forEach(stmt); return;
        case 'init':
          addrOfSym(s.sym); i32c(0); i32c(s.sym.type.size); emit(0xFC, 0x0B, 0x00);
          s.items.forEach(function (it) {
            if (it.type.kind === 'struct') {
              addrOfSym(s.sym); if (it.off) { i32c(it.off); emit(0x6A); }
              addrOf(it.e); i32c(it.type.size); emit(0xFC, 0x0A, 0x00, 0x00);
            } else {
              addrOfSym(s.sym); if (it.off) { i32c(it.off); emit(0x6A); }
              gen(it.e, true); store(it.type);
            }
          });
          return;
        case 'if':
          genCond(s.c);
          open(0x04, 'if'); stmt(s.a);
          if (s.b) { emit(0x05); stmt(s.b); }
          close();
          return;
        case 'while':
          open(0x02, 'loopbrk'); open(0x03, 'cont');
          genCond(s.c); emit(0x45, 0x0D, 1);
          stmt(s.body);
          emit(0x0C, 0);
          close(); close();
          return;
        case 'dowhile':
          open(0x02, 'loopbrk'); open(0x03, 'top'); open(0x02, 'cont');
          stmt(s.body);
          close();
          genCond(s.c); emit(0x0D, 0);
          close(); close();
          return;
        case 'for':
          s.init.forEach(stmt);
          open(0x02, 'loopbrk'); open(0x03, 'top');
          if (s.c) { genCond(s.c); emit(0x45, 0x0D, 1); }
          open(0x02, 'cont');
          stmt(s.body);
          close();
          if (s.inc) gen(s.inc, false);
          emit(0x0C, 0);
          close(); close();
          return;
        case 'break': emit(0x0C); leb(code, depthOf('brk', s.tok, 'break')); return;
        case 'continue': emit(0x0C); leb(code, depthOf('cont', s.tok, 'continue')); return;
        case 'return':
          if (s.e) { gen(s.e, true); lset(retLocal); }
          emit(0x0C); leb(code, depthOf('fn', s.tok, 'return'));
          return;
        case 'switch':
          var labels = [], sel = tmp(0x7F), hasDefault = -1, seen = {};
          s.items.forEach(function (it) {
            if (it.s === 'case') { if (seen[it.v]) fail('같은 case 값이 두 번 나왔습니다', it.tok); seen[it.v] = 1; labels.push(it); }
            else if (it.s === 'default') { if (hasDefault >= 0) fail('default 가 두 번 나왔습니다', it.tok); hasDefault = labels.length; labels.push(it); }
          });
          gen(s.e, true); lset(sel);
          open(0x02, 'brk');
          for (i = 0; i < labels.length; i++) open(0x02, 'case');
          labels.forEach(function (lb, k) {
            if (lb.s !== 'case') return;
            lget(sel); i32c(lb.v); emit(0x46, 0x0D); leb(code, k);
          });
          emit(0x0C); leb(code, hasDefault >= 0 ? hasDefault : labels.length);
          var started = false;
          s.items.forEach(function (it) {
            if (it.s === 'case' || it.s === 'default') { close(); started = true; return; }
            if (started) stmt(it);
          });
          close();
          return;
      }
      fail("내부 오류: 알 수 없는 문장 '" + s.s + "'", null);
    }
    function addrOfSym(sym) { lget(fp); if (sym.frameOff) { i32c(sym.frameOff); emit(0x6A); } }

    /* 프롤로그: 스택 프레임 확보, 주소가 쓰이는 인자는 프레임으로 옮긴다 */
    if (frame) {
      emit(0x23, 0); i32c(frame); emit(0x6B); ltee(fp); emit(0x24, 0);
      fn.params.forEach(function (p) {
        if (!p.addrTaken) return;
        lget(fp); if (p.frameOff) { i32c(p.frameOff); emit(0x6A); }
        lget(p.argIndex); store(p.type);
      });
    }
    open(0x02, 'fn');
    stmt(fn.body);
    close();
    if (frame) { lget(fp); i32c(frame); emit(0x6A, 0x24, 0); }
    if (retLocal >= 0) lget(retLocal);
    emit(0x0B);

    /* 지역 변수 선언부: 같은 형이 이어지면 묶는다 */
    var groups = [], body = [];
    localTypes.forEach(function (w) {
      if (groups.length && groups[groups.length - 1][1] === w) groups[groups.length - 1][0]++;
      else groups.push([1, w]);
    });
    leb(body, groups.length);
    groups.forEach(function (g) { leb(body, g[0]); body.push(g[1]); });
    return body.concat(code);
  }

  function emitModule(prog) {
    var types = [], typeIndex = {};
    function sig(params, ret) {
      var key = params.join(',') + '>' + ret.join(',');
      if (!(key in typeIndex)) { typeIndex[key] = types.length; types.push([params, ret]); }
      return typeIndex[key];
    }
    function fsig(ft) { return sig(ft.params.map(function (p) { return wt(p.type); }), ft.ret.kind === 'void' ? [] : [wt(ft.ret)]); }

    var memEnd = (prog.data.end + STACK_BYTES + 65535) & ~65535;
    var pages = memEnd >>> 16;

    var importSigs = IMPORTS.map(function (nm) { var b = BUILTINS[nm]; return sig(b.p.map(wt), [wt(b.r)]); });
    prog.funcs.forEach(function (fn, i) { fn.sym.index = IMPORTS.length + i; });
    var chkIndex = IMPORTS.length + prog.funcs.length;
    var bodies = prog.funcs.map(function (fn) { return genFunction(fn, { chk: chkIndex }); });
    var funcSigs = prog.funcs.map(function (fn) { return fsig(fn.sym.type); });

    /* 주소 검사 함수: 1024 미만(널 근처)이거나 메모리 끝을 넘으면 unreachable 로 멈춘다 */
    var chk = [0x00, 0x20, 0x00, 0x41];
    sleb(chk, DATA_BASE); chk.push(0x49, 0x20, 0x00, 0x41);
    sleb(chk, memEnd - 8); chk.push(0x4B, 0x72, 0x04, 0x40, 0x00, 0x0B, 0x20, 0x00, 0x0B);
    bodies.push(chk);
    funcSigs.push(sig([0x7F], [0x7F]));

    var out = [0x00, 0x61, 0x73, 0x6D, 0x01, 0x00, 0x00, 0x00];
    function section(id, bytes) { out.push(id); leb(out, bytes.length); for (var i = 0; i < bytes.length; i++) out.push(bytes[i]); }
    function name(b, s) { leb(b, s.length); for (var i = 0; i < s.length; i++) b.push(s.charCodeAt(i)); }
    var b, i;

    b = []; leb(b, types.length);
    types.forEach(function (t) { b.push(0x60); leb(b, t[0].length); t[0].forEach(function (x) { b.push(x); }); leb(b, t[1].length); t[1].forEach(function (x) { b.push(x); }); });
    section(1, b);

    b = []; leb(b, IMPORTS.length);
    IMPORTS.forEach(function (nm, k) { name(b, 'env'); name(b, nm); b.push(0x00); leb(b, importSigs[k]); });
    section(2, b);

    b = []; leb(b, funcSigs.length); funcSigs.forEach(function (s) { leb(b, s); });
    section(3, b);

    b = [1, 0x00]; leb(b, pages);
    section(5, b);

    b = [1, 0x7F, 0x01, 0x41]; sleb(b, memEnd - 16); b.push(0x0B);      /* 스택은 메모리 끝에서 16바이트 아래부터 */
    section(6, b);

    var exps = [['memory', 0x02, 0]];
    prog.funcs.forEach(function (fn) { if (!fn.sym.isStatic) exps.push([fn.sym.name, 0x00, fn.sym.index]); });
    b = []; leb(b, exps.length);
    exps.forEach(function (e) { name(b, e[0]); b.push(e[1]); leb(b, e[2]); });
    section(7, b);

    b = []; leb(b, bodies.length);
    bodies.forEach(function (body) { leb(b, body.length); for (var k = 0; k < body.length; k++) b.push(body[k]); });
    section(10, b);

    var dlen = prog.data.end - DATA_BASE;
    while (dlen > 0 && prog.data.bytes[dlen - 1] === 0) dlen--;
    if (dlen > 0) {
      b = [1, 0x00, 0x41]; sleb(b, DATA_BASE); b.push(0x0B); leb(b, dlen);
      for (i = 0; i < dlen; i++) b.push(prog.data.bytes[i]);
      section(11, b);
    }
    return new Uint8Array(out);
  }

  /* 소스를 컴파일해 WebAssembly 바이트를 돌려준다.
   *   opts.headers  : { 'dsp.h': '...', ... }  #include 로 불러올 수 있는 헤더
   *   opts.filename : 오류 메시지에 쓸 파일 이름
   *   opts.append   : [{ name, text }]  소스 뒤에 이어서 컴파일할 파일 (런타임 정의 등) */
  function compile(src, opts) {
    opts = opts || {};
    var file = opts.filename || 'user.c';
    var toks = preprocess(src, file, opts.headers || {}, opts.append);
    var prog = parse(toks);
    var wasm = emitModule(prog);
    return {
      wasm: wasm,
      exports: prog.funcs.filter(function (f) { return !f.sym.isStatic; }).map(function (f) { return f.sym.name; })
    };
  }

  var api = { compile: compile, CompileError: CompileError, IMPORTS: IMPORTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MiniC = api;
})(typeof self !== 'undefined' ? self : this);
