// 指定の本体関数の中で、時間を使っている所を「最内の意味のある関数」で集計（three.js 内部は呼んだ側に寄せる）
import fs from 'node:fs';
const p = JSON.parse(fs.readFileSync(process.argv[2])), from = +(process.argv[3] || 8), filt = process.argv[4] || '', top = +(process.argv[5] || 15);
const byId = new Map(p.nodes.map(n => [n.id, n])), parent = new Map();
for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
let t = 0, upd = 0, sub = 0; const m = new Map();
const isWrap = f => /^[A-Za-z_$]{1,2}$|^[A-Z]\.[a-z]\.|^[A-Z]\.[a-z]$|^$|^(anonymous)$/.test(f.functionName);
for (let i = 0; i < p.samples.length; i++) {
  t += Math.max(0, p.timeDeltas[i] || 0); if (t / 1e6 < from) continue;
  const ms = Math.max(0, (p.timeDeltas[i + 1] || 0) / 1000); const fr = [];
  for (let n = byId.get(p.samples[i]); n; n = byId.get(parent.get(n.id))) fr.push(n.callFrame);
  if (!fr.some(f => f.url.endsWith('clock.mjs')) || fr.some(f => f.url.endsWith('/renderer.js'))) continue;
  upd += ms;
  if (filt && !fr.some(f => (f.functionName + '@' + f.url.split('/src/').pop()) === filt)) continue;
  sub += ms;
  // 最内から外へ：three.js と GC・名前の短い包みは飛ばす
  const f = fr.find(f => f.url && !f.url.endsWith('three.module.js') && f.functionName && !/^\(/.test(f.functionName)) || fr[0];
  const k = (f.functionName || '(?)') + '@' + (f.url.split('/').pop() || f.url);
  m.set(k, (m.get(k) || 0) + ms);
}
console.log('試合の更新', (upd / 1000).toFixed(2) + '秒', filt ? '／' + filt + ' の中 ' + (sub / 1000).toFixed(2) + '秒' : '');
for (const [k, v] of [...m].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log('  ', (v / 1000).toFixed(2) + '秒', (100 * v / upd).toFixed(1) + '%', k);
