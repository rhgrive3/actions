import fs from 'node:fs';
const p = JSON.parse(fs.readFileSync(process.argv[2]));
const byId = new Map(p.nodes.map(n => [n.id, n])), parent = new Map();
for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
let t = 0; const agg = new Map(); const times = [];
for (let i = 0; i < p.samples.length; i++) {
  t += Math.max(0, p.timeDeltas[i] || 0);
  const ms = Math.max(0, (p.timeDeltas[i + 1] || 0) / 1000); const names = [];
  for (let n = byId.get(p.samples[i]); n; n = byId.get(parent.get(n.id))) names.push(n.callFrame.functionName + '@' + n.callFrame.url.split('/').pop() + ':' + n.callFrame.lineNumber);
  const k = names.findIndex(x => x.startsWith('getProgramParameter'));
  if (k < 0) continue;
  const key = names.slice(k + 1).filter(x => !/three\.module/.test(x)).slice(0, 6).join(' < ');
  agg.set(key, (agg.get(key) || 0) + ms); times.push((t / 1e6).toFixed(1));
}
for (const [k, v] of [...agg].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log((v / 1000).toFixed(2) + '秒', k);
console.log('時刻', [...new Set(times)].join(' '));
