import zlib from 'node:zlib'; import fs from 'node:fs';
const [dir, w] = process.argv.slice(2); const c={}; const add=(k)=>c[k]=(c[k]||0)+1;
for (const f of fs.readdirSync(dir).filter(f=>f.startsWith(w+'__'))) { const m=JSON.parse(zlib.gunzipSync(fs.readFileSync(dir+'/'+f)));
  const C=m.timelineCols, ix=k=>C.indexOf(k);
  for (const e of m.engagements) { if (e.first!=='X'||e.firstDist<4||e.firstDist>=8) continue;
    const h = m.hits.find(h=>h.tick===e.startTick&&h.attacker==='X');
    const after = m.timeline.filter(r=>r[0]>=e.startTick&&r[0]<=e.startTick+30);
    const dd = after.length>1? after[after.length-1][1]-after[0][1] : 0;
    const xm = after.map(r=>r[4]); const modes=[...new Set(xm)].join('>');
    const xHits = m.hits.filter(x=>x.attacker==='X'&&x.tick>=e.startTick&&x.tick<=(e.end?.tick??e.lastTick)).length;
    add(`res=${e.end?.killer||'none'} firstDmg=${h?.dmg} xHitsInEng=${Math.min(xHits,4)} modes0.5s=${modes} d0.5s=${dd>1?'open':dd<-1?'close':'hold'}`);
  } }
Object.entries(c).sort((a,b)=>b[1]-a[1]).forEach(([k,v])=>console.log(String(v).padStart(3),k));
