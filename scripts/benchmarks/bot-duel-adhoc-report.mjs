#!/usr/bin/env node
// Report step of .github/workflows/inkwave-bot-duel-adhoc.yml.
// Merges the per-shard base/candidate result files, then refuses to publish a verdict table unless
//   - every shard file of a variant ran the same commit, and that commit is the one requested
//     (base: the SHA the request job resolved once; candidate: the pushed commit), and
//   - every requested weapon x seed x side is present in both variants.
// A failed shard (timeout, crash) loses its seeds from both variants, which pairing alone cannot see,
// so the missing matches are listed and the step fails instead of judging on the remainder.
// Usage: node scripts/benchmarks/bot-duel-adhoc-report.mjs --shards DIR --base-sha SHA --cand-sha SHA
//          --weapons LIST --seeds LIST [--sides 0,1] [--no-sub-special] [--md compare.md]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { compare, mergeResultFiles, renderMarkdown } from './bot-duel-compare.mjs';

const splitList = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

/**
 * Missing matches of one variant. Weapons 'all' (resolved inside the harness) is checked against the
 * union of weapons that appear in either variant, since every shard runs every weapon.
 */
export function missingMatches(results, { weapons, seeds, sides, seenWeapons }) {
  const have = new Set(results.map((r) => `${r.weapon}|${r.seed}|${r.subjectTeam}`));
  const ws = weapons.length === 1 && weapons[0] === 'all' ? [...seenWeapons].sort() : weapons;
  const missing = [];
  for (const w of ws) for (const s of seeds) for (const t of sides) {
    if (!have.has(`${w}|${s}|${t}`)) missing.push(`${w} s${s} t${t}`);
  }
  return missing;
}

export function adhocReport(shardsDir, opts) {
  const files = (v) => {
    if (!fs.existsSync(shardsDir)) return [];
    const out = [];
    for (const d of fs.readdirSync(shardsDir).sort()) {
      const dir = path.join(shardsDir, d, v);
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir).sort()) if (f.endsWith('.json')) out.push(path.join(dir, f));
    }
    return out;
  };
  const problems = [];
  const merged = {};
  for (const v of ['base', 'cand']) {
    const fl = files(v);
    merged[v] = fl.length ? mergeResultFiles(fl) : { sha: null, results: [] };
    const want = v === 'base' ? opts.baseSha : opts.candSha;
    if (merged[v].results.length && merged[v].sha !== want) problems.push(`${v} ran ${merged[v].sha}, requested ${want}`);
  }
  const seenWeapons = new Set([...merged.base.results, ...merged.cand.results].map((r) => r.weapon));
  const missing = {};
  for (const v of ['base', 'cand']) {
    missing[v] = missingMatches(merged[v].results, { ...opts, seenWeapons });
    if (missing[v].length) problems.push(`${v} is missing ${missing[v].length} requested match(es)`);
  }
  if (!seenWeapons.size) problems.push('no results');
  for (const v of ['base', 'cand']) {
    const bad = merged[v].results.filter((r) => Boolean(r.noSubSpecial) !== Boolean(opts.noSubSpecial));
    if (bad.length) problems.push(`${v} has ${bad.length} match(es) with the wrong sub/special condition`);
  }
  return { merged, missing, problems };
}

function main() {
  const { values } = parseArgs({ options: {
    shards: { type: 'string', default: 'shards' }, 'base-sha': { type: 'string' }, 'cand-sha': { type: 'string' },
    weapons: { type: 'string' }, seeds: { type: 'string' }, sides: { type: 'string', default: '0,1' },
    'no-sub-special': { type: 'boolean', default: false }, md: { type: 'string', default: 'compare.md' },
    'out-dir': { type: 'string', default: '.' },
  } });
  const opts = {
    baseSha: values['base-sha'], candSha: values['cand-sha'], weapons: splitList(values.weapons),
    seeds: splitList(values.seeds).map(Number), sides: splitList(values.sides).map(Number),
    noSubSpecial: values['no-sub-special'],
  };
  const { merged, missing, problems } = adhocReport(values.shards, opts);
  for (const v of ['base', 'cand']) {
    fs.writeFileSync(path.join(values['out-dir'], `${v}.json`), JSON.stringify(merged[v]));
    console.log(v, merged[v].sha, merged[v].results.length, 'matches');
  }
  if (problems.length) {
    const L = ['# 1v1 duel comparison: INCOMPLETE, no verdict', ''];
    for (const p of problems) L.push(`- ${p}`);
    for (const v of ['base', 'cand']) if (missing[v].length) L.push('', `**${v} missing**: ${missing[v].join(', ')}`);
    fs.writeFileSync(values.md, L.join('\n') + '\n');
    process.stdout.write(L.join('\n') + '\n');
    process.exitCode = 2;
    return;
  }
  const cmp = compare(merged.base, merged.cand);
  const md = renderMarkdown(cmp);
  fs.writeFileSync(values.md, md);
  process.stdout.write(md);
  if (cmp.unpaired.length) process.exitCode = 3;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
