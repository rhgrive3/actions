import zlib from 'node:zlib'; import fs from 'node:fs';
const [dir, list] = process.argv.slice(2);
console.log('| ブキ | 接触 <6 m: 勝/数 | 6–12 m: 勝/数 | ≥12 m: 勝/数 | 相手先制の接触 |'); console.log('|---|---:|---:|---:|---:|');
for (const w of list.split(',')) { const b={a:[0,0],m:[0,0],f:[0,0]}; let fo=0,n=0;
  for (const f of fs.readdirSync(dir).filter(f=>f.startsWith(w+'__'))) { const m=JSON.parse(zlib.gunzipSync(fs.readFileSync(dir+'/'+f)));
    for (const e of m.engagements) { const k=e.firstDist<6?'a':e.firstDist<12?'m':'f'; b[k][1]++; if(e.end?.killer==='X') b[k][0]++; n++; if(e.first==='O')fo++; } }
  const c=(x)=>`${x[0]}/${x[1]} (${x[1]?Math.round(100*x[0]/x[1]):0}%)`;
  console.log(`| \`${w}\` | ${c(b.a)} | ${c(b.m)} | ${c(b.f)} | ${fo}/${n} |`); }
