import zlib from 'node:zlib'; import fs from 'node:fs';
const [dir, weapons] = process.argv.slice(2);
for (const w of weapons.split(',')) {
  let K=0,D=0,n=0; const c={};
  for (const f of fs.readdirSync(dir).filter(f=>f.startsWith(w+'__'))) {
    const m = JSON.parse(zlib.gunzipSync(fs.readFileSync(dir+'/'+f))); n++;
    K+=m.side.X.kills; D+=m.side.X.deaths ?? m.side.O.kills;
    for (const h of m.hits) if (h.killed && h.victim==='X') { const k=h.cls==='special'?'special':'main'; c[k]=(c[k]||0)+1; }
  }
  console.log(`${w.padEnd(24)} n=${n} K-D ${K}-${D} deathsBy ${JSON.stringify(c)}`);
}
