// tests/semantics.c 를 clang(wasm) 과 MiniC 로 각각 컴파일해 결과를 비트 단위로 비교한다
const fs=require('fs'), cp=require('child_process'), H=require('../web/host.js'), M=require('../web/minic.js');
const rd=f=>fs.readFileSync(f,'utf8');
const src=rd('tests/semantics.c');
const names=[...src.matchAll(/^(?:int|float) ([if]_\w+)\(/gm)].map(m=>m[1]);
const exp=names.map(n=>`-Wl,--export=${n}`).join(' ');
cp.execSync(`clang --target=wasm32 -O2 -nostdlib -ffreestanding -Isrc -Iweb/libc -Wl,--no-entry -Wl,--allow-undefined ${exp} -o build/semantics_ref.wasm tests/semantics.c tests/semantics_rt.c`,{stdio:'inherit'});
let mini;
try{ mini=M.compile(src,{filename:'semantics.c',headers:{'dsp.h':rd('src/dsp.h')},append:[{name:'dsp_rt.c',text:rd('src/dsp_rt.c')}]}); }
catch(e){ console.log('COMPILE ERROR',e.file+':'+e.line,e.message); if(!(e instanceof M.CompileError)) console.log(e.stack); process.exit(1); }
const inst=b=>new WebAssembly.Instance(new WebAssembly.Module(b),{env:H.mathEnv}).exports;
const ints=[0,1,-1,2,3,5,7,-7,13,100,-100,255,256,-129,32767,-32768,65535,65536,123456,-98765,0x7fffffff,-0x80000000,0x12345678];
const flts=[0,1,-1,0.5,-0.25,2.5,3.14159,-7.75,100.25,1e-3,-1234.5,0.1,33.3,1e6];
const f32=new Float32Array(1), u32=new Uint32Array(f32.buffer); const bits=x=>{f32[0]=x; return u32[0];};
let bad=0, total=0;
for(const n of names){
  // 상태를 갖는 함수가 있으므로 함수마다 새 인스턴스에서 같은 순서로 호출한다
  const A=inst(fs.readFileSync('build/semantics_ref.wasm')), B=inst(mini.wasm); let fails=[];
  // 범위를 넘는 실수→정수 변환은 C에서 미정의 동작이므로 그런 입력은 뺀다
  const small=['i_struct2','i_f2i','f_conv'].includes(n);
  const vals=(n[0]==='i'?ints:flts).filter(v=>!small||Math.abs(v)<=300);
  for(const a of vals) for(const b of vals){ let ra,rb; try{ra=A[n](a,b);}catch(e){ra='trap';} try{rb=B[n](a,b);}catch(e){rb='trap';}
    total++; const same = n[0]==='i' ? ra===rb : (ra==='trap'||rb==='trap' ? ra===rb : (bits(ra)===bits(rb) || (ra!==ra&&rb!==rb)));
    if(!same) fails.push(`(${a}, ${b}) → clang ${ra}  minic ${rb}`); }
  if(fails.length){ bad++; console.log('FAIL',n,fails.length+'/'+vals.length**2,'e.g.',fails.slice(0,3).join(' ; ')); }
}
console.log(`${names.length-bad}/${names.length} functions identical (${total} calls)`);
process.exit(bad?1:0);
