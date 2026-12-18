import zlib from 'node:zlib'; import fs from 'node:fs';
const [dir] = process.argv.slice(2); const c={}; const add=(k)=>c[k]=(c[k]||0)+1;
for (const f of fs.readdirSync(dir)) { const m=JSON.parse(zlib.gunzipSync(fs.readFileSync(dir+'/'+f))); const C=m.timelineCols, ix=k=>C.indexOf(k);
  for (const e of m.engagements) {
    const r = m.timeline.filter(r=>r[0]<=e.startTick).pop(); const dbg=JSON.parse(r[ix('xDbg')]||'{}');
    if (dbg.s?.plan!=='combo_followup') continue;
    const lastFull = m.volleys.filter(v=>v.role==='X'&&v.tick<=e.startTick&&v.charge>=0.95).pop();
    const ago = lastFull? ((e.startTick-lastFull.tick)/60).toFixed(1):'-';
    const b=e.firstDist<6?'<6':e.firstDist<12?'6-12':'12+';
    add(`${b} first=${e.first} lastFull hit=${lastFull?lastFull.hits>0:'none'} mode=${lastFull?.mode} dist=${lastFull?Math.round(lastFull.dist):'-'} res=${e.end?.killer||'none'}`);
  } }
Object.entries(c).sort().forEach(([k,v])=>console.log(String(v).padStart(3),k));
