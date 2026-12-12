import zlib from 'node:zlib'; import fs from 'node:fs';
const [dir, w] = process.argv.slice(2);
const bin = (d) => d<4?'<4':d<6?'4-6':d<8?'6-8':d<10?'8-10':d<12?'10-12':d<14?'12-14':'14+';
const eng = {}, vol = {}, dst = {}; let ws=0;
for (const f of fs.readdirSync(dir).filter(f=>f.startsWith(w+'__'))) {
  const m = JSON.parse(zlib.gunzipSync(fs.readFileSync(dir+'/'+f)));
  for (const e of m.engagements) { const b=bin(e.firstDist); const k=`${b} first=${e.first}`; const r=eng[k]||(eng[k]={n:0,xWin:0,oWin:0,none:0}); r.n++; if(e.end?.killer==='X')r.xWin++; else if(e.end?.killer==='O')r.oWin++; else r.none++; }
  for (const v of m.volleys) { if (v.role!=='X'||v.mode==='paint'||!v.see) continue; const k=`${bin(v.dist)} ch=${v.charge>=0.95?'full':v.charge>0.3?'part':'tap'}`; const r=vol[k]||(vol[k]={n:0,hit:0,dmg:0}); r.n++; if(v.hits>0)r.hit++; r.dmg+=v.dmg; }
  for (const d of m.deaths) { if (d.victim!=='X') continue; const s=d.victimState; const k=`${bin(d.firstDist??d.dist)} first=${d.firstStrike} ${s.charging?'charging'+(s.charge>=0.95?'Full':''):s.pending?'pending':'idle'} dealt=${d.victimDealt>0?'y':'n'}`; dst[k]=(dst[k]||0)+1; }
}
const p=(o)=>Object.entries(o).sort().forEach(([k,v])=>console.log('  ',k.padEnd(30),JSON.stringify(v)));
console.log('engagements by first-contact dist'); p(eng); console.log('X combat volleys'); p(vol); console.log('X deaths'); p(dst);
