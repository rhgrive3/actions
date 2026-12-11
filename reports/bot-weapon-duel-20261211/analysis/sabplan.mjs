import zlib from 'node:zlib'; import fs from 'node:fs';
const [dir] = process.argv.slice(2); const c={}; const add=(k)=>c[k]=(c[k]||0)+1;
for (const f of fs.readdirSync(dir)) { const m=JSON.parse(zlib.gunzipSync(fs.readFileSync(dir+'/'+f))); const C=m.timelineCols, ix=k=>C.indexOf(k);
  for (const e of m.engagements) { if (e.first!=='O') continue;
    const r = m.timeline.filter(r=>r[0]<=e.startTick).pop(); const dbg=JSON.parse(r[ix('xDbg')]||'{}');
    const b=e.firstDist<6?'<6':e.firstDist<12?'6-12':'12+';
    add(`${b} plan=${dbg.w?.managed? (dbg.s?.plan):'nav:'+(dbg.s?.plan)} res=${e.end?.killer||'none'}`); } }
Object.entries(c).sort().forEach(([k,v])=>console.log(String(v).padStart(3),k));
