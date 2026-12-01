const fs=require('fs'), H=require('../web/host.js');
const sim=H.createSim(fs.readFileSync('build/plant.wasm'));
for(const c of ['gfl','gfm','user']) for(const sc of [1,3,5]){
  const t0=Date.now(); const r=sim.run({SCENARIO:sc}, fs.readFileSync(`build/ctrl_${c}.wasm`)); const s=H.summarize(r);
  console.log(c.padEnd(4),'sc',sc,s.status.padEnd(8),'P',(s.P/1e3).toFixed(1).padStart(7),'Q',(s.Q/1e3).toFixed(1).padStart(7),'f',s.f.toFixed(3),'V',s.V.toFixed(3),'peak',s.peak.toFixed(0),'| isr',r.n,'log',r.nlog,'dt',(r.logDt*1e6).toFixed(2)+'us', (Date.now()-t0)+'ms');
}
