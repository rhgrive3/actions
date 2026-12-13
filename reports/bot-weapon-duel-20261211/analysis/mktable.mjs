import fs from 'node:fs';
const ja={"s3-saber-heavy":"デンタルワイパー","s3-stringer-explosion":"フルイドV","s3-brush-mini":"パブロ","s3-spinner-hypershort":"イグザミナー","s3-brush-heavy":"フィンセント","s3-brush-normal":"ホクサイ","s3-stringer-short":"LACT-450","s3-roller-wide":"ワイドローラー","charger":"スプラチャージャー","s3-slosher-washtub":"エクスプロッシャー","s3-charger-pencil":"R-PEN/5H","s3-charger-normalscope":"スプラスコープ","s3-charger-longscope":"4Kスコープ","s3-charger-long":"リッター4K","s3-stringer-normal":"トライストリンガー","s3-charger-keeper":"ソイチューバー","s3-saber-normal":"ジムワイパー","shooter":"スプラシューター"};
const [base, ...cands] = process.argv.slice(2).map(f=>JSON.parse(fs.readFileSync(f)));
const idx = (j)=>new Map(j.rows.map(r=>[r.weapon,r]));
const ci = cands.map(idx);
const hdr = ['ブキ','基準 K-D (K/D)', ...cands.map((_,i)=>`候補${i+1} K-D (K/D)`), '基準: 相手先制で死亡'];
console.log('| '+hdr.join(' | ')+' |'); console.log('|'+hdr.map(()=>'---').join('|')+'|');
for (const r of base.rows) {
  const cells=[`${ja[r.weapon]||r.weapon} \`${r.weapon}\``, `${r.kills}-${r.deaths} (${(r.kills/r.deaths).toFixed(2)})`];
  for (const m of ci) { const c=m.get(r.weapon); cells.push(c?`${c.kills}-${c.deaths} (${(c.kills/c.deaths).toFixed(2)})`:'-'); }
  cells.push(`${r.firstStrikeDeaths}/${r.deaths}`);
  console.log('| '+cells.join(' | ')+' |');
}
