#!/usr/bin/env node
// Paired comparison of two bot-duel-1v1.mjs result sets (same weapons, seeds, sides, stage).
// Pairs are matched by matchId; the per-weapon kill/death deltas carry a paired bootstrap 95% CI
// over match pairs. Missing or unpaired matches are reported, never dropped silently.
// Usage: node scripts/benchmarks/bot-duel-compare.mjs base.json cand.json [--md out.md] [--json out.json]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { mulberry32 } from './bot-duel-1v1.mjs';

function load(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Accept a single result file or a merged {results:[...]} from several shards.
  return { sha: j.sha, results: j.results };
}

function kdOf(rs) {
  let k = 0, d = 0;
  for (const r of rs) { k += r.side.X.kills; d += r.side.X.deaths; }
  return { k, d, kd: k / Math.max(1, d) };
}

function bootstrapDelta(pairs, B = 2000, seed = 12345) {
  // Statistic: difference of pooled K/D ratios (cand - base), resampling match pairs.
  const rnd = mulberry32(seed);
  const n = pairs.length;
  const stat = (idx) => {
    let kb = 0, db = 0, kc = 0, dc = 0;
    for (const i of idx) { kb += pairs[i][0].side.X.kills; db += pairs[i][0].side.X.deaths; kc += pairs[i][1].side.X.kills; dc += pairs[i][1].side.X.deaths; }
    return kc / Math.max(1, dc) - kb / Math.max(1, db);
  };
  const vals = [];
  for (let b = 0; b < B; b++) {
    const idx = new Array(n);
    for (let i = 0; i < n; i++) idx[i] = Math.floor(rnd() * n);
    vals.push(stat(idx));
  }
  vals.sort((p, q) => p - q);
  return { lo: vals[Math.floor(B * 0.025)], hi: vals[Math.floor(B * 0.975)] };
}

export function compare(base, cand) {
  const bMap = new Map(base.results.map((r) => [r.matchId, r]));
  const cMap = new Map(cand.results.map((r) => [r.matchId, r]));
  const unpaired = [...new Set([...bMap.keys(), ...cMap.keys()])].filter((id) => !(bMap.has(id) && cMap.has(id)));
  const byW = new Map();
  for (const [id, b] of bMap) {
    const c = cMap.get(id);
    if (!c) continue;
    // Pairs must share every measurement condition; a mismatch means two different experiments
    // (e.g. Splattershot with specials vs N-ZAP85 --no-sub-special) and the delta would be meaningless.
    for (const k of ['weapon', 'opponent', 'stage', 'seed', 'subjectTeam']) {
      if (b[k] !== c[k]) throw new Error(`condition mismatch for ${id}: ${k} ${b[k]} vs ${c[k]}`);
    }
    if (Boolean(b.noSubSpecial) !== Boolean(c.noSubSpecial)) throw new Error(`condition mismatch for ${id}: noSubSpecial`);
    // Difficulty, kill target and time limit change K/D on their own. Results recorded before these
    // fields existed carry none of them; a pair where only one side records a value is refused.
    for (const k of ['difficulty', 'targetKills', 'maxSeconds']) {
      if (b[k] !== c[k]) throw new Error(`condition mismatch for ${id}: ${k} ${b[k]} vs ${c[k]}`);
    }
    if (!byW.has(b.weapon)) byW.set(b.weapon, []);
    byW.get(b.weapon).push([b, c]);
  }
  const rows = [];
  for (const [weapon, pairs] of byW) {
    const B = kdOf(pairs.map((p) => p[0])), C = kdOf(pairs.map((p) => p[1]));
    const winsB = pairs.filter((p) => p[0].winner === 'X').length, winsC = pairs.filter((p) => p[1].winner === 'X').length;
    const hit = (rs) => { let h = 0, v = 0; for (const r of rs) { h += r.side.X.combatVolleyHits; v += r.side.X.combatVolleys; } return h / Math.max(1, v); };
    const cpu = (rs) => { let ms = 0, t = 0; for (const r of rs) { ms += r.side.X.cpuMs; t += r.durationSec * 60; } return ms / Math.max(1, t); };
    const ci = bootstrapDelta(pairs);
    rows.push({
      weapon, pairs: pairs.length,
      base: { kills: B.k, deaths: B.d, kd: +B.kd.toFixed(3), wins: winsB, hitRate: +hit(pairs.map((p) => p[0])).toFixed(3), cpuMsPerTick: +cpu(pairs.map((p) => p[0])).toFixed(4) },
      cand: { kills: C.k, deaths: C.d, kd: +C.kd.toFixed(3), wins: winsC, hitRate: +hit(pairs.map((p) => p[1])).toFixed(3), cpuMsPerTick: +cpu(pairs.map((p) => p[1])).toFixed(4) },
      deltaKd: +(C.kd - B.kd).toFixed(3), ci95: [+ci.lo.toFixed(3), +ci.hi.toFixed(3)],
      verdict: ci.lo > 0 ? 'improved' : ci.hi < 0 ? 'regressed' : 'inconclusive',
    });
  }
  rows.sort((p, q) => p.base.kd - q.base.kd);
  return { baseSha: base.sha, candSha: cand.sha, unpaired, rows };
}

export function renderMarkdown(cmp) {
  const L = [`# 1v1 duel comparison`, '', `base \`${cmp.baseSha}\` → candidate \`${cmp.candSha}\``, ''];
  if (cmp.unpaired.length) L.push(`**Unpaired matches (${cmp.unpaired.length})**: ${cmp.unpaired.join(', ')}`, '');
  L.push('| weapon | pairs | base K-D (K/D) | cand K-D (K/D) | ΔK/D [95% CI] | wins base→cand | hit% base→cand | bot CPU ms/tick base→cand | verdict |');
  L.push('|---|---:|---|---|---|---|---|---|---|');
  for (const r of cmp.rows) {
    L.push(`| ${r.weapon} | ${r.pairs} | ${r.base.kills}-${r.base.deaths} (${r.base.kd}) | ${r.cand.kills}-${r.cand.deaths} (${r.cand.kd}) | ${r.deltaKd >= 0 ? '+' : ''}${r.deltaKd} [${r.ci95[0]}, ${r.ci95[1]}] | ${r.base.wins}→${r.cand.wins} | ${(r.base.hitRate * 100).toFixed(1)}→${(r.cand.hitRate * 100).toFixed(1)} | ${r.base.cpuMsPerTick}→${r.cand.cpuMsPerTick} | ${r.verdict} |`);
  }
  return L.join('\n') + '\n';
}

export function mergeResultFiles(files) {
  const results = [];
  let sha = null;
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (sha && j.sha !== sha) throw new Error(`mixed SHAs in merge: ${sha} vs ${j.sha} (${f})`);
    sha = j.sha;
    results.push(...j.results);
  }
  const ids = new Set();
  for (const r of results) { if (ids.has(r.matchId)) throw new Error(`duplicate matchId ${r.matchId}`); ids.add(r.matchId); }
  return { sha, results };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { md: { type: 'string', default: '' }, json: { type: 'string', default: '' }, 'base-glob-dir': { type: 'string', default: '' }, 'cand-glob-dir': { type: 'string', default: '' } } });
  let base, cand;
  if (values['base-glob-dir']) {
    const pick = (d) => fs.readdirSync(d, { recursive: true }).filter((f) => String(f).endsWith('.json')).map((f) => path.join(d, String(f)));
    base = mergeResultFiles(pick(values['base-glob-dir']));
    cand = mergeResultFiles(pick(values['cand-glob-dir']));
  } else {
    base = load(positionals[0]);
    cand = load(positionals[1]);
  }
  const cmp = compare(base, cand);
  const md = renderMarkdown(cmp);
  process.stdout.write(md);
  if (values.md) fs.writeFileSync(values.md, md);
  if (values.json) fs.writeFileSync(values.json, JSON.stringify(cmp, null, 1));
  if (cmp.unpaired.length) process.exitCode = 3;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
