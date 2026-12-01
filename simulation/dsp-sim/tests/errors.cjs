// 흔한 실수에 대해 줄 번호와 메시지가 제대로 나오는지 본다
const fs=require('fs'), M=require('../web/minic.js');
const rd=f=>fs.readFileSync(f,'utf8');
const headers={'dsp.h':rd('src/dsp.h'),'ctrl_lib.h':rd('src/ctrl_lib.h')};
const cases=[
 ['세미콜론 누락', 'int f(void)\n{\n  int a = 1\n  return a;\n}', 4],
 ['선언 안 된 이름', '#include "ctrl_lib.h"\nvoid f(void)\n{\n  thetta = 1.0f;\n}', 4],
 ['없는 멤버', '#include "dsp.h"\nvoid f(void)\n{\n  EPwm1Regs.CMPB = 1;\n}', 4],
 ['인자 수', '#include "ctrl_lib.h"\nstatic PI_t p;\nfloat f(void)\n{\n  return pi_run(&p, 1.0f);\n}', 5],
 ['함수 포인터', 'void (*cb)(void);', 1],
 ['goto', 'void f(void)\n{\n  goto end;\nend:\n  return;\n}', 3],
 ['없는 헤더', '#include "F28x_Project.h"\n', 1],
 ['괄호 안 닫힘', 'int f(int a)\n{\n  if (a > 0 {\n    return 1;\n  }\n  return 0;\n}', 3],
 ['중괄호 안 닫힘', 'int f(int a)\n{\n  if (a > 0) {\n    return 1;\n  return 0;\n}', 6],
 ['union', 'union U { int a; float b; };', 1],
 ['구조체 값 반환', 'typedef struct { float a, b; } AB;\nAB make(float x)\n{\n  AB r; r.a = x; return r;\n}', 2],
 ['형 불일치', 'typedef struct { float a; } S;\nvoid f(void)\n{\n  S s; float x;\n  x = s;\n}', 5],
 ['#endif 누락', '#ifdef X\nint a;\n', 3],
 ['매크로 인자', '#define ADD(a,b) ((a)+(b))\nint f(void) { return ADD(1); }', 2],
 ['문자 오류', 'int f(void) { return 1 @ 2; }', 1],
 ['long long', 'long long x;', 1],
 ['break 위치', 'void f(void)\n{\n  break;\n}', 3],
 ['미정의 함수 호출', 'float g(float);\nfloat f(float x)\n{\n  return g(x);\n}', 4],
];
let bad=0;
for(const [name,src,line] of cases){
  try{ M.compile(src,{filename:'user.c',headers}); console.log('NOERR',name); bad++; }
  catch(e){ const ok=e instanceof M.CompileError && e.line===line; if(!ok) bad++; console.log(ok?'ok  ':'BAD ',name.padEnd(12),`→ ${e.file}:${e.line}: ${e.message}`, e instanceof M.CompileError?'':'\n'+e.stack); }
}
// 정상 컴파일되어야 하는 것
const good=[
 ['빈 파일', ''],
 ['주석만', '/* nothing */ // x\n'],
 ['다중 선언', 'static int a = 1, b, c[3] = {1,2,3};\nint f(void){ int x = a, *p = &b, y[2]; y[0] = x; *p = 2; return y[0] + b + c[2]; }'],
 ['중첩 매크로', '#define A 2\n#define B (A * 3)\n#define C(x) ((x) + B)\nint f(void){ return C(C(1)); }'],
 ['줄 이음', '#define LONG(a, b) \\\n  ((a) + \\\n   (b))\nint f(void){ return LONG(1, 2); }'],
 ['stdint', '#include <stdint.h>\n#include <stdbool.h>\nuint16_t f(int32_t a){ bool ok = a > 0; return ok ? (uint16_t)a : 0; }'],
 ['문자열', 'static const char *name = 0;\nint f(void){ const char *s = "abc" "def"; return s[4]; }'],
 ['do-while', 'int f(int n){ int s = 0; do { s += n; } while (--n > 0); return s; }'],
 ['2차원', 'static float m[2][2] = {{1.0f, 2.0f}, {3.0f, 4.0f}};\nfloat f(int i, int j){ return m[i][j]; }'],
];
for(const [name,src] of good){ try{ const o=M.compile(src,{headers}); new WebAssembly.Module(o.wasm); console.log('ok   compile',name); } catch(e){ bad++; console.log('BAD  compile',name,'→',e.file+':'+e.line,e.message, e instanceof M.CompileError?'':'\n'+e.stack); } }
process.exit(bad?1:0);
