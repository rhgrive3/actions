// node window.mjs <cpuprofile> <開始秒> <終了秒> : 指定区間の時間を大分類で集計
import fs from 'node:fs';
const [file, a, b] = process.argv.slice(2); const p = JSON.parse(fs.readFileSync(file));
const byId = new Map(p.nodes.map(n => [n.id, n])), parent = new Map();
for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const cats = { '遅れの取り戻し（描画外）': 0, '遅れの取り戻し（描画前）': 0, '通常の更新段': 0, 'シェーダ完成待ち': 0, '描画のその他': 0, '空き': 0, 'その他': 0 };
let t = 0;
for (let i = 0; i < p.samples.length; i++) {
  t += Math.max(0, p.timeDeltas[i] || 0); const s = t / 1e6; if (s < +a || s >= +b) continue;
  const ms = Math.max(0, (p.timeDeltas[i + 1] || 0) / 1000); const names = [];
  for (let n = byId.get(p.samples[i]); n; n = byId.get(parent.get(n.id))) names.push(n.callFrame.functionName + '@' + n.callFrame.url.split('/').pop());
  const has = (f) => names.some((x) => x.startsWith(f));
  let c = 'その他';
  if (names[0].startsWith('(idle)')) c = '空き';
  else if (has('getProgramParameter')) c = 'シェーダ完成待ち';
  else if (has('beforeFrame@platform-simulation-debt.mjs')) c = '遅れの取り戻し（描画前）';
  else if (names.some((x) => x.endsWith('platform-simulation-debt.mjs')) && has('z@clock.mjs')) c = '遅れの取り戻し（描画外）';
  else if (has('render@renderer.js') || has('_iwPresent@main.js')) c = '描画のその他';
  else if (has('z@clock.mjs') || has('advance@clock.mjs')) c = '通常の更新段';
  cats[c] += ms;
}
console.log(Object.entries(cats).map(([k, v]) => k + ' ' + (v / 1000).toFixed(2) + '秒').join(' / '));
