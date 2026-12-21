// 試合の更新を、本体（/src/）の関数の外から2段目までで分ける。パッチの包みは飛ばす
import fs from 'node:fs';
const p = JSON.parse(fs.readFileSync(process.argv[2])), from = +(process.argv[3] || 8), lv = +(process.argv[4] || 2), filt = process.argv[5] || '';
const byId = new Map(p.nodes.map(n => [n.id, n])), parent = new Map();
for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
let t = 0, upd = 0; const m = new Map();
for (let i = 0; i < p.samples.length; i++) {
  t += Math.max(0, p.timeDeltas[i] || 0); if (t / 1e6 < from) continue;
  const ms = Math.max(0, (p.timeDeltas[i + 1] || 0) / 1000); const fr = [];
  for (let n = byId.get(p.samples[i]); n; n = byId.get(parent.get(n.id))) fr.push(n.callFrame);
  if (!fr.some(f => f.url.endsWith('clock.mjs')) || fr.some(f => f.url.endsWith('/renderer.js'))) continue;
  upd += ms;
  const outer = [...fr].reverse();
  let k = -1; for (let j = 0; j < outer.length; j++) if (outer[j].url.endsWith('clock.mjs')) k = j;
  const src = outer.slice(k + 1).filter(f => f.url.includes('/src/') && !f.url.endsWith('three.module.js'))
    .map(f => f.functionName + '@' + f.url.split('/src/').pop());
  // 同じ関数が続くもの（包みの再帰）は1つにまとめる
  const ded = src.filter((x, j) => x !== src[j - 1]);
  let path = ded;
  if (filt) { const at = ded.indexOf(filt); if (at < 0) continue; path = ded.slice(at + 1); }
  const key = path.slice(0, lv).join(' > ') || '（本体の関数を通らない：パッチだけの処理）';
  m.set(key, (m.get(key) || 0) + ms);
}
const tot = [...m.values()].reduce((a, b) => a + b, 0);
console.log('試合の更新', (upd / 1000).toFixed(2) + '秒', filt ? '／' + filt + ' の中 ' + (tot / 1000).toFixed(2) + '秒' : '');
for (const [k, v] of [...m].sort((a, b) => b[1] - a[1]).slice(0, +(process.argv[6] || 20))) console.log('  ', (v / 1000).toFixed(2) + '秒', (100 * v / upd).toFixed(1) + '%', k);
