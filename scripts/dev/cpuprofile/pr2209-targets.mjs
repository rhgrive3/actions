// PR 2209の対象（縮められた名前も含む）を経由する時間。一番外側の対象に入れる（重複なし）
import fs from 'node:fs';
const p = JSON.parse(fs.readFileSync(process.argv[2])), from = +(process.argv[3] || 8);
const byId = new Map(p.nodes.map(n => [n.id, n])), parent = new Map();
for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const T = [
  ['塗りの所有権（claimAncillaryCells）', f => f.functionName === 'Qt' && f.url.endsWith('paint-ownership.mjs')],
  ['濡れ判定（nativeCombatWet）', f => f.functionName === 'd_' && f.url.includes('native-stages/runtime/engine.mjs')],
  ['ボットの接地判定（nativeSourceGroundedForm）', f => f.functionName === 'a_' && f.url.includes('native-stages/runtime/engine.mjs')],
  ['上の地面の判定（hasGroundAbove）', f => f.functionName === 'hasGroundAbove'],
  ['球の当たり判定（sweepSphere）', f => f.functionName === 'sweepSphere'],
  ['塗りの書き込みの下準備（_cpuSplat）', f => f.functionName === '_cpuSplat'],
];
let t = 0, upd = 0; const hit = new Map();
for (let i = 0; i < p.samples.length; i++) {
  t += Math.max(0, p.timeDeltas[i] || 0); if (t / 1e6 < from) continue;
  const ms = Math.max(0, (p.timeDeltas[i + 1] || 0) / 1000); const fr = [];
  for (let n = byId.get(p.samples[i]); n; n = byId.get(parent.get(n.id))) fr.push(n.callFrame);
  if (!fr.some(f => f.url.endsWith('clock.mjs')) || fr.some(f => f.url.endsWith('/renderer.js'))) continue;
  upd += ms;
  for (const f of [...fr].reverse()) { const m = T.find(([, ok]) => ok(f)); if (m) { hit.set(m[0], (hit.get(m[0]) || 0) + ms); break; } }
}
const pc = v => (100 * v / upd).toFixed(1) + '%';
console.log('試合の更新', (upd / 1000).toFixed(2) + '秒');
let sum = 0; for (const [k] of T) { const v = hit.get(k) || 0; sum += v; console.log('  ', k, (v / 1000).toFixed(2) + '秒', pc(v)); }
console.log('   対象の合計', (sum / 1000).toFixed(2) + '秒', pc(sum));
