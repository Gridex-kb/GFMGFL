const fs=require('fs'), H=require('../web/host.js'), M=require('../web/minic.js');
const rd=f=>fs.readFileSync(f,'utf8');
const headers={'dsp.h':rd('src/dsp.h'),'ctrl_lib.h':rd('src/ctrl_lib.h')};
const sim=H.createSim(fs.readFileSync('build/plant.wasm'));
const c=process.argv[2]||'user', sc=+(process.argv[3]||1);
const out=M.compile(rd(`src/ctrl_${c}.c`),{filename:`ctrl_${c}.c`,headers,append:[{name:'dsp_rt.c',text:rd('src/dsp_rt.c')}]});
const a=sim.run({SCENARIO:sc}, fs.readFileSync(`build/ctrl_${c}.wasm`)), b=sim.run({SCENARIO:sc}, out.wasm);
const names=['theta','freq','P','Q','vd','vq','id','iq','id_ref','iq_ref','E','lim','u0','u1','u2','u3'];
for(let n=0;n<a.n;n++){
  let d=[]; for(let k=0;k<16;k++){ const x=a.mon[n*16+k], y=b.mon[n*16+k]; if(x!==y && !(x!==x&&y!==y)) d.push(`${names[k]}: ${x} vs ${y}`); }
  const cd=[0,1,2].some(k=>a.cmp[n*3+k]!==b.cmp[n*3+k]);
  if(d.length||cd){ console.log('first difference at ISR',n,'t=',a.tk[n].toFixed(6),'adc equal:',[...Array(9).keys()].every(k=>a.adc[n*9+k]===b.adc[n*9+k]),'cmp',[...a.cmp.slice(n*3,n*3+3)],'vs',[...b.cmp.slice(n*3,n*3+3)]); console.log(d.join('\n')); console.log('pref',a.pref[n],b.pref[n]); break; }
}
