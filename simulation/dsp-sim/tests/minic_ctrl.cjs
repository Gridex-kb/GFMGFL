// MiniC 로 컴파일한 제어기와 clang 으로 컴파일한 제어기를 같은 플랜트에서 돌려 비교한다
const fs=require('fs'), H=require('../web/host.js'), M=require('../web/minic.js');
const rd=f=>fs.readFileSync(f,'utf8');
const headers={'dsp.h':rd('src/dsp.h'),'ctrl_lib.h':rd('src/ctrl_lib.h')};
const sim=H.createSim(fs.readFileSync('build/plant.wasm'));
let bad=0;
for(const c of ['gfl','gfm','user']){
  let out;
  try{ const t0=Date.now(); out=M.compile(rd(`src/ctrl_${c}.c`),{filename:`ctrl_${c}.c`,headers,append:[{name:'dsp_rt.c',text:rd('src/dsp_rt.c')}]}); console.log(c,'compiled:',out.wasm.length,'bytes, exports',out.exports.join(','),(Date.now()-t0)+'ms'); }
  catch(e){ console.log(c,'COMPILE ERROR',e.file+':'+e.line,e.message); if(!(e instanceof M.CompileError)) console.log(e.stack); bad++; continue; }
  for(const sc of [1,3,4,5]){
    const a=sim.run({SCENARIO:sc}, fs.readFileSync(`build/ctrl_${c}.wasm`)), b=sim.run({SCENARIO:sc}, out.wasm);
    const sa=H.summarize(a), sb=H.summarize(b);
    let dmax=0, cmpDiff=0; for(let k=0;k<a.nlog;k+=7) dmax=Math.max(dmax,Math.abs(a.log.i1al[k]-b.log.i1al[k])); for(let k=0;k<a.cmp.length;k++) if(a.cmp[k]!==b.cmp[k]) cmpDiff++;
    const ok = sa.status===sb.status && dmax<5;
    if(!ok) bad++;
    console.log(' ',c,'sc',sc,ok?'OK ':'DIFF','clang',sa.status,(sa.P/1e3).toFixed(1),(sa.Q/1e3).toFixed(1),'| minic',sb.status,(sb.P/1e3).toFixed(1),(sb.Q/1e3).toFixed(1),'| max|Δi1α|',dmax.toFixed(3),'A, CMP mismatches',cmpDiff,'/',a.cmp.length, b.trap||'');
  }
}
process.exit(bad?1:0);
