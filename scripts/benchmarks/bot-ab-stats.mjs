#!/usr/bin/env node
// Paired per-weapon comparison of bot-ab-bench.mjs results.
//
// node bot-ab-stats.mjs --base A.jsonl --cand B.jsonl [--cand C.jsonl ...]
//   [--mirror mirrorA.jsonl] [--statink statink.json] [--weapons target17|all|a,b]
//   [--boot 10000] [--out prefix]   (writes prefix.json / prefix.csv / prefix.md)
//
// Unit of resampling is the side-swapped match pair (pairId): both matches of a
// pair share stage, seed and roster, so they are dependent. Only pairs present
// in both base and candidate (with both sides finished) are compared. The
// bootstrap draws pairs with replacement and recomputes the ratio-of-sums mean
// for base and candidate on the same draw (paired). Seeded RNG: reproducible.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { mulberry32 } from './bot-ab-bench.mjs';
import { TARGET17, CATALOG66 } from './bot-ab-schedule.mjs';

const { values: v } = parseArgs({ options: {
  base: { type: 'string' }, cand: { type: 'string', multiple: true }, mirror: { type: 'string' },
  statink: { type: 'string' }, weapons: { type: 'string', default: '' }, boot: { type: 'string', default: '10000' },
  out: { type: 'string', default: '' }, subject: { type: 'boolean', default: false },
} });

// Review p4-pre-m9 M2: refuse results produced with --reuse-engine (history
// dependent, BENCH-DET-1) or with mixed source identities in one file.
export function checkMeta(file) {
  const metaFile = file.replace(/\.jsonl$/, '') + '.meta.jsonl';
  // Review p4-R3-m6: a missing receipt used to bypass every provenance check.
  if (!fs.existsSync(metaFile)) {
    if (process.env.BOT_AB_ALLOW_UNVERIFIED === '1') { console.error(`[stats] WARNING ${file}: no .meta.jsonl, provenance unchecked (BOT_AB_ALLOW_UNVERIFIED=1)`); return null; }
    throw new Error(`${file}: missing ${path.basename(metaFile)}; provenance cannot be verified (BOT_AB_ALLOW_UNVERIFIED=1 is for synthetic data only)`);
  }
  const lines = fs.readFileSync(metaFile, 'utf8').split('\n').map(l => l.trim()).filter(Boolean);
  const metas = [];
  let corruptAt = -1;
  lines.forEach((l, i) => {
    let m = null;
    try { m = JSON.parse(l); } catch { /* handled below */ }
    if (m && m.kind === 'meta') metas.push(m);
    else if (corruptAt < 0) corruptAt = i;
  });
  // External review H10: a corrupt interior meta line destroys the basis of
  // the mixed-identity check, and a file with no valid meta record at all
  // has unverifiable provenance. Only a single truncated final line (a
  // crashed append) after valid records is tolerated.
  if (corruptAt >= 0 && corruptAt < lines.length - 1) throw new Error(`${file}: corrupt meta record at line ${corruptAt + 1} of ${metaFile}; refusing to guess provenance`);
  if (metas.length === 0) throw new Error(`${file}: no valid meta records in ${metaFile}; provenance cannot be verified`);
  if (corruptAt >= 0) console.error(`[stats] WARNING ${file}: ignoring truncated final meta line in ${metaFile}`);
  if (metas.some(m => m.freshEngine === false)) throw new Error(`${file} contains --reuse-engine runs; not valid for comparison`);
  const shas = new Set(metas.map(m => m.sha + ':' + (m.trackedClean === false ? m.dirtyDiffSha256 : '') + ':' + (m.untrackedSha256 || '') + ':' + (m.harnessSha256 || '')));
  if (shas.size > 1) throw new Error(`${file} mixes source identities or harness revisions: ${[...shas].join(' | ')}`);
  // External review round 2 (Kilo 4859744307) + round 3 (CodeRabbit
  // 4860547114): a receipt is only provenance if it carries the identity and
  // capture fields the runner writes (sha, trackedClean, freshEngine,
  // observe, harnessSha256). A harness-only (or kind-only) sidecar is
  // unverified, not compatible with anything — the cross-file harness check
  // would otherwise silently pass it. Refuse unless the caller explicitly
  // opts in (synthetic data). dirtyDiffSha256/untrackedSha256 may be null
  // for a clean tree, so they are not required.
  const missingField = m => ['sha', 'trackedClean', 'freshEngine', 'observe', 'harnessSha256']
    .filter(f => (f === 'sha' || f === 'harnessSha256') ? !(typeof m[f] === 'string' && m[f].length) : typeof m[f] !== 'boolean');
  const missing = [...new Set(metas.flatMap(missingField))];
  if (missing.length) {
    if (process.env.BOT_AB_ALLOW_UNVERIFIED === '1') { console.error(`[stats] WARNING ${file}: meta record missing required identity field(s) (${missing.join(', ')}), provenance unchecked (BOT_AB_ALLOW_UNVERIFIED=1)`); return null; }
    throw new Error(`${file}: meta record missing required identity field(s): ${missing.join(', ')}; provenance cannot be verified (BOT_AB_ALLOW_UNVERIFIED=1 is for synthetic data only)`);
  }
  return metas[0].harnessSha256;
}

export function readRows(file) {
  checkMeta(file);
  const rows = new Map();
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    let r;
    try { r = JSON.parse(line); } catch (e) {
      // A crashed run can leave a truncated final line; the bench reruns that
      // task on resume. Anything corrupt before the end is an error.
      if (lines.slice(i + 1).every(l => !l.trim())) { console.error(`[stats] WARNING ${file}: ignoring truncated final line ${i + 1}`); return; }
      throw new Error(`corrupt JSONL in ${file} line ${i + 1}: ${e.message}`);
    }
    // duplicate taskIds would silently keep one of two different runs
    if (r.taskId) { if (rows.has(r.taskId)) throw new Error('duplicate taskId in ' + file + ': ' + r.taskId); rows.set(r.taskId, r); }
  });
  return rows;
}

// Review F2 (m2, 2026-12-09): rows were paired by taskId only, so two files
// built from different schedules (other seed/stage/roster under the same
// taskId) were compared as if paired. Refuse any pair whose match identity differs.
function assertSameMatch(rb, rc) {
  const id = r => JSON.stringify([r.mode, r.stageId, r.seed, r.requestedSec, r.teams]);
  if (id(rb) !== id(rc)) throw new Error(`unpaired rows for ${rb.taskId}: base ${id(rb)} vs cand ${id(rc)}`);
}

const METRICS = {
  turf: b => b.turf, splats: b => b.splats, deaths: b => b.deaths, specials: b => b.specials,
  dmgTaken: b => b.dmgTaken, dmgDealt: b => b.dmgDealt, waterDeaths: b => b.waterDeaths,
  aliveSec: b => b.aliveTicks / 60, idleSec: b => b.idleTicks / 60, inkEmptyFireSec: b => b.inkEmptyFireTicks / 60,
  enemyInkSec: b => b.enemyInkTicks / 60, fireSec: b => b.fireTicks / 60, dist: b => b.distTravelled, cpuMs: b => b.cpuMs,
  // BENCH-m9 audit (adopted): winner null (unfinished zones bench) previously scored 0
  // for every bot, indistinguishable from a loss. NaN = excluded from win mean.
  win: (b, r) => (r.winner == null ? NaN : r.winner === -1 ? 0.5 : r.winner === b.team ? 1 : 0),
};

// External review H7: a cluster is exactly the two legs of a side swap —
// same mode/stage/seed/duration, rosters exchanged — present with the same
// task membership in base and candidate. Anything else (one leg, three
// legs, unswapped rosters, a pair wholly missing on one side) is dropped
// and reported, never silently counted as a complete pair.
function groupPairs(rows) {
  const byPair = new Map();
  for (const [id, r] of rows) {
    const pid = r.pairId ?? id;
    if (!byPair.has(pid)) byPair.set(pid, []);
    byPair.get(pid).push(r);
  }
  return byPair;
}
function pairShapeError(legs) {
  const [x, y] = legs;
  const idOf = r => JSON.stringify([r.mode, r.stageId, r.seed, r.requestedSec ?? r.durationSec]);
  if (!Array.isArray(x.teams) || !Array.isArray(y.teams)) return 'no rosters recorded';
  if (idOf(x) !== idOf(y)) return 'legs differ in mode/stage/seed/duration';
  if (JSON.stringify(x.teams[0]) !== JSON.stringify(y.teams[1]) || JSON.stringify(x.teams[1]) !== JSON.stringify(y.teams[0]))
    return 'rosters are not a side swap';
  return null;
}
function collect(baseRows, candRows, weapon, subjectOnly) {
  // External review H8: --subject must select the recorded subject side.
  // Legacy rows without subjectTeam cannot be reconstructed — refuse
  // instead of silently aggregating the opponent team as well.
  if (subjectOnly) for (const [id, rb] of baseRows) {
    const rc = candRows.get(id); if (!rc) continue;
    if (rb.subjectTeam == null || rc.subjectTeam == null)
      throw new Error(`${id}: --subject requires subjectTeam in both results; re-measure with a current bench`);
    if (rb.subjectTeam !== rc.subjectTeam)
      throw new Error(`${id}: subjectTeam mismatch between base (${rb.subjectTeam}) and candidate (${rc.subjectTeam})`);
  }
  const basePairs = groupPairs(baseRows), candPairs = groupPairs(candRows);
  const clusters = [];
  collect.dropped = []; // BENCH-m9 audit (adopted): incomplete pairs were silently dropped.
  for (const pid of new Set([...basePairs.keys(), ...candPairs.keys()])) {
    const bl = basePairs.get(pid), cl = candPairs.get(pid);
    if (!bl || !cl) { collect.dropped.push(`${pid} (missing ${bl ? 'in candidate' : 'in base'})`); continue; }
    if (bl.map(r => r.taskId).sort().join('|') !== cl.map(r => r.taskId).sort().join('|')) {
      collect.dropped.push(`${pid} (invalid pair: task membership differs between base and candidate)`); continue;
    }
    if (bl.length !== 2 || cl.length !== 2) {
      collect.dropped.push(`${pid} (invalid pair: expected exactly 2 legs, base ${bl.length} candidate ${cl.length})`); continue;
    }
    for (const rb of bl) assertSameMatch(rb, candRows.get(rb.taskId));
    const shape = pairShapeError(bl) || pairShapeError(cl);
    if (shape) { collect.dropped.push(`${pid} (invalid pair: ${shape})`); continue; }
    const list = bl.map(rb => [rb, candRows.get(rb.taskId)]);
    const acc = { pid, base: {}, cand: {}, n: 0, cpuB: 0, cpuC: 0, ticksB: 0, ticksC: 0, baseWinN: 0, candWinN: 0 };
    for (const [rb, rc] of list) {
      const pick = r => r.bots.filter(b => b.weaponId === weapon && (!subjectOnly || b.team === r.subjectTeam));
      const bb = pick(rb), bc = pick(rc);
      // BENCH-m9 audit (adopted): missing/non-numeric metric fields were coerced to 0 by
      // `|| 0` below, making corrupted rows indistinguishable from real zeros.
      for (const [r, list] of [[rb, bb], [rc, bc]]) for (const b of list)
        for (const fld of ['turf', 'splats', 'deaths', 'specials', 'dmgTaken', 'dmgDealt', 'waterDeaths', 'aliveTicks', 'idleTicks', 'inkEmptyFireTicks', 'enemyInkTicks', 'fireTicks', 'distTravelled', 'cpuMs'])
          if (!Number.isFinite(b[fld])) throw new Error(`missing/non-numeric ${fld} for ${b.weaponId} in ${r.taskId}`);
      if (bb.length !== bc.length) throw new Error('roster mismatch in ' + rb.taskId);
      for (const [k, f] of Object.entries(METRICS)) {
        if (k === 'win') { // BENCH-m9 audit (adopted): NaN (winner null) excluded, denominator tracked separately
          for (const b of bb) { const v = f(b, rb); if (Number.isFinite(v)) { acc.base.win = (acc.base.win || 0) + v; acc.baseWinN++; } }
          for (const b of bc) { const v = f(b, rc); if (Number.isFinite(v)) { acc.cand.win = (acc.cand.win || 0) + v; acc.candWinN++; } }
          continue;
        }
        acc.base[k] = (acc.base[k] || 0) + bb.reduce((s, b) => s + f(b, rb), 0);
        acc.cand[k] = (acc.cand[k] || 0) + bc.reduce((s, b) => s + f(b, rc), 0);
      }
      acc.n += bb.length;
      // per-match opponent / ally Splattershot denominator (dynamic)
      const den = (r, list) => list.filter(b => b.weaponId === 'shooter').reduce((s, b) => s + b.turf, 0);
      acc.base.shTurf = (acc.base.shTurf || 0) + den(rb, rb.bots); acc.cand.shTurf = (acc.cand.shTurf || 0) + den(rc, rc.bots);
      acc.base.shN = (acc.base.shN || 0) + rb.bots.filter(b => b.weaponId === 'shooter').length;
      acc.cand.shN = (acc.cand.shN || 0) + rc.bots.filter(b => b.weaponId === 'shooter').length;
    }
    if (acc.n) clusters.push(acc);
  }
  return clusters;
}

const mean = (cl, side, k) => { let s = 0, n = 0; for (const c of cl) { s += c[side][k]; n += c.n; } return n ? s / n : NaN; };
// BENCH-m9 audit (adopted): deaths==0 previously returned the splat count as K/D.
const kd = (cl, side) => { let k = 0, d = 0; for (const c of cl) { k += c[side].splats; d += c[side].deaths; } return d ? k / d : NaN; };
const meanWin = (cl, side) => { let s = 0, n = 0; for (const c of cl) { s += c[side].win || 0; n += side === 'base' ? c.baseWinN : c.candWinN; } return n ? s / n : NaN; };
const dynRatio = (cl, side) => { let s = 0, n = 0, sh = 0, shn = 0; for (const c of cl) { s += c[side].turf; n += c.n; sh += c[side].shTurf; shn += c[side].shN; } return shn && sh ? (s / n) / (sh / shn) : NaN; };

function boot(cl, stat, B, seed) {
  const rnd = mulberry32(seed), vals = [], m = cl.length;
  const draw = new Array(m);
  for (let i = 0; i < B; i++) {
    for (let j = 0; j < m; j++) draw[j] = cl[(rnd() * m) | 0];
    const v = stat(draw);
    if (Number.isFinite(v)) vals.push(v);
  }
  // Review F5: undefined draws (e.g. K/D with zero deaths) used to sort as NaN
  // and leak into a bound. Report an undefined CI when too few draws are finite.
  if (vals.length < 0.95 * B) return [NaN, NaN];
  vals.sort((a, b) => a - b);
  const n = vals.length;
  return [vals[Math.floor(0.025 * n)], vals[Math.min(n - 1, Math.ceil(0.975 * n) - 1)]];
}

function analyse(baseRows, candRows, weapons, opts) {
  const res = [];
  for (const w of weapons) {
    const cl = collect(baseRows, candRows, w, opts.subjectOnly);
    if (!cl.length) { // BENCH-m9 audit (adopted): warn instead of silently omitting the weapon row
      if (collect.dropped?.length) console.error(`[stats] WARNING ${w}: no complete pairs (dropped ${collect.dropped.length} incomplete: ${collect.dropped.slice(0, 10).join(', ')}${collect.dropped.length > 10 ? ', ...' : ''})`);
      continue;
    }
    const n = cl.reduce((s, c) => s + c.n, 0);
    const row = { weapon: w, pairs: cl.length, n };
    for (const k of Object.keys(METRICS)) {
      if (k === 'win') { row.winB = meanWin(cl, 'base'); row.winC = meanWin(cl, 'cand'); continue; } // BENCH-m9 audit (adopted)
      row[k + 'B'] = mean(cl, 'base', k); row[k + 'C'] = mean(cl, 'cand', k);
    }
    row.droppedPairs = collect.dropped ? collect.dropped.length : 0; // BENCH-m9 audit (adopted)
    row.droppedList = collect.dropped ? [...collect.dropped] : []; // ext H7: name the dropped pairs, not just the count
    row.insufficientPairs = cl.length < 2; // BENCH-m9 audit (adopted): m=1 bootstrap CI is zero-width by construction
    const seed = [...w].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261);
    row.dTurf = row.turfC - row.turfB;
    row.dTurfPct = 100 * row.dTurf / row.turfB;
    row.dTurfCI = boot(cl, d => mean(d, 'cand', 'turf') - mean(d, 'base', 'turf'), opts.B, seed);
    row.kdB = kd(cl, 'base'); row.kdC = kd(cl, 'cand');
    row.dKdCI = boot(cl, d => kd(d, 'cand') - kd(d, 'base'), opts.B, seed + 1);
    row.dDeathsCI = boot(cl, d => mean(d, 'cand', 'deaths') - mean(d, 'base', 'deaths'), opts.B, seed + 2);
    row.dSplatsCI = boot(cl, d => mean(d, 'cand', 'splats') - mean(d, 'base', 'splats'), opts.B, seed + 3);
    row.dWinCI = boot(cl, d => meanWin(d, 'cand') - meanWin(d, 'base'), opts.B, seed + 4); // BENCH-m9 audit (adopted)
    row.dynB = dynRatio(cl, 'base'); row.dynC = dynRatio(cl, 'cand');
    row.dDynCI = boot(cl, d => dynRatio(d, 'cand') - dynRatio(d, 'base'), opts.B, seed + 5);
    row.pairsBetter = cl.filter(c => c.cand.turf > c.base.turf).length;
    if (opts.fixedDen) { row.fixB = row.turfB / opts.fixedDen; row.fixC = row.turfC / opts.fixedDen; }
    if (opts.statink?.[w] && opts.statink.shooter) {
      const retail = opts.statink[w] / opts.statink.shooter;
      row.statinkRatio = retail;
      if (opts.fixedDen) { row.s3B = row.fixB / retail; row.s3C = row.fixC / retail; }
      row.s3dynB = row.dynB / retail; row.s3dynC = row.dynC / retail;
    }
    // verdict on turf: CI entirely above/below zero
    // BENCH-m9 audit (adopted): with <2 pairs the percentile bootstrap cannot express
    // uncertainty (m=1 => zero-width CI); never emit better/worse then.
    row.verdict = row.insufficientPairs ? 'inconclusive' : row.dTurfCI[0] > 0 ? 'better' : row.dTurfCI[1] < 0 ? 'worse' : 'inconclusive';
    res.push(row);
  }
  return res;
}

function cpuSummary(rows, sharedIds) {
  let bot = 0, tick = 0, ticks = 0, rss = 0, m = 0;
  for (const r of rows.values()) if (r.cpu && (!sharedIds || sharedIds.has(r.taskId))) { bot += r.cpu.botMs; tick += r.cpu.tickMs; ticks += r.ticksRun; rss = Math.max(rss, r.cpu.rssMB); m++; }
  return { matches: m, botMsPerTick: bot / ticks, tickMsPerTick: tick / ticks, peakRssMB: rss };
}

const f2 = x => (x == null || Number.isNaN(x) ? '' : (Math.round(x * 100) / 100).toString());
const ci = c => (c ? `[${f2(c[0])}, ${f2(c[1])}]` : '');

if (process.argv[1]?.endsWith('bot-ab-stats.mjs')) {
  const baseRows = readRows(v.base);
  const baseHarness = checkMeta(v.base);
  const weapons = v.weapons === 'target17' ? TARGET17 : (v.weapons === 'all' || !v.weapons) ? CATALOG66 : v.weapons.split(',');
  let fixedDen = null;
  // External review round 3 (HeyDeer 4860854305): the mirror file feeds the
  // fixed denominator, so its harness must be the base harness — a mirror
  // measured by another harness would normalize with incompatible paint.
  if (v.mirror) { const m = readRows(v.mirror); const mirrorHarness = checkMeta(v.mirror);
    if (baseHarness && mirrorHarness && baseHarness !== mirrorHarness) throw new Error(`harness mismatch: --mirror ${v.mirror} was measured with harness ${mirrorHarness.slice(0, 12)} but --base ${v.base} with ${baseHarness.slice(0, 12)}; re-measure both with one harness`);
    let s = 0, n = 0; for (const r of m.values()) for (const b of r.bots) if (b.weaponId === 'shooter') { s += b.turf; n++; } fixedDen = s / n; }
  const statink = v.statink ? JSON.parse(fs.readFileSync(v.statink, 'utf8')).avgInked ?? null : null;
  const report = { base: v.base, fixedDen, baseCpu: null, candidates: [] };
  const md = [];
  for (const c of v.cand || []) {
    const candRows = readRows(c);
    const candHarness = checkMeta(c);
    if (baseHarness && candHarness && baseHarness !== candHarness) throw new Error(`harness mismatch: --base ${v.base} was measured with harness ${baseHarness.slice(0, 12)} but --cand ${c} with ${candHarness.slice(0, 12)}; re-measure both with one harness`);
    const rows = analyse(baseRows, candRows, weapons, { B: Number(v.boot), fixedDen, statink, subjectOnly: v.subject });
    for (const r of rows) if (r.droppedPairs) console.error(`[stats] WARNING ${r.weapon}: dropped ${r.droppedPairs} incomplete/invalid pair(s): ${r.droppedList.join(', ')}`); // BENCH-m9 audit (adopted)
    const shared = new Set([...baseRows].filter(([id, r]) => r.cpu && candRows.get(id)?.cpu).map(([id]) => id));
    // External review round 2 (Devin 4858636147 / HeyDeer 4858844063): a
    // shared taskId is only a shared match if the recorded conditions agree.
    // One-sided legs stay CPU-comparable, but different seed/stage/roster
    // under one taskId must be refused instead of reported as a CPU delta.
    for (const id of shared) assertSameMatch(baseRows.get(id), candRows.get(id));
    const cpu = cpuSummary(candRows, shared);
    const baseCpuShared = cpuSummary(baseRows, shared);
    if (report.baseCpu === null) report.baseCpu = baseCpuShared;
    report.candidates.push({ cand: c, cpu, baseCpu: baseCpuShared, sharedTasks: shared.size, rows });
    md.push(`### ${path.basename(c)} vs ${path.basename(v.base)}`, '',
      `CPU bot ms/tick (shared tasks only) ${f2(baseCpuShared.botMsPerTick * 1000)}µs -> ${f2(cpu.botMsPerTick * 1000)}µs; tick ${f2(baseCpuShared.tickMsPerTick * 1000)}µs -> ${f2(cpu.tickMsPerTick * 1000)}µs (not a controlled CPU comparison unless run ABBA on an idle host)`, '',
      '| weapon | pairs | n | turf B→C | Δ [95% CI] | Δ% | dyn ratio B→C | K/D B→C | ΔK/D CI | deaths B→C | dmgTaken B→C | alive s B→C | win B→C | verdict |',
      '|---|---:|---:|---|---|---:|---|---|---|---|---|---|---|---|');
    for (const r of rows) md.push(`| ${r.weapon} | ${r.pairs} | ${r.n} | ${f2(r.turfB)}→${f2(r.turfC)} | ${f2(r.dTurf)} ${ci(r.dTurfCI)} | ${f2(r.dTurfPct)} | ${f2(r.dynB)}→${f2(r.dynC)} | ${f2(r.kdB)}→${f2(r.kdC)} | ${ci(r.dKdCI)} | ${f2(r.deathsB)}→${f2(r.deathsC)} | ${f2(r.dmgTakenB)}→${f2(r.dmgTakenC)} | ${f2(r.aliveSecB)}→${f2(r.aliveSecC)} | ${f2(r.winB)}→${f2(r.winC)} | ${r.verdict} |`);
    md.push('');
  }
  const text = md.join('\n');
  if (v.out) {
    fs.writeFileSync(v.out + '.json', JSON.stringify(report, null, 1));
    fs.writeFileSync(v.out + '.md', text + '\n');
    const cols = ['cand', 'weapon', 'pairs', 'n', 'turfB', 'turfC', 'dTurf', 'ciLo', 'ciHi', 'dTurfPct', 'dynB', 'dynC', 'fixB', 'fixC', 's3B', 's3C', 'kdB', 'kdC', 'splatsB', 'splatsC', 'deathsB', 'deathsC', 'dmgTakenB', 'dmgTakenC', 'aliveSecB', 'aliveSecC', 'idleSecB', 'idleSecC', 'waterDeathsB', 'waterDeathsC', 'inkEmptyFireSecB', 'inkEmptyFireSecC', 'winB', 'winC', 'cpuMsB', 'cpuMsC', 'verdict'];
    const lines = [cols.join(',')];
    for (const c of report.candidates) for (const r of c.rows) lines.push(cols.map(k => k === 'cand' ? path.basename(c.cand) : k === 'ciLo' ? r.dTurfCI[0] : k === 'ciHi' ? r.dTurfCI[1] : r[k] ?? '').join(','));
    fs.writeFileSync(v.out + '.csv', lines.join('\n') + '\n');
  }
  console.log(text);
}
