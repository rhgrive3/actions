#!/usr/bin/env node
// Builds deterministic, side-swapped paired schedules for bot-ab-bench.mjs.
//
//   --kind shooter  : for each weapon W, pairs of (W x4 vs Splattershot x4) and
//                     the exact side swap on the same stage+seed.
//   --kind mirror   : Splattershot x4 vs Splattershot x4 (fixed denominator).
//   --kind mixed    : all-catalog mixed lineups (8 distinct weapons per match),
//                     every lineup played twice with teams swapped.
//   --kind zones    : mixed lineups in Splat Zones (Ranked regression check).
//
// node bot-ab-schedule.mjs --kind shooter --weapons a,b --pairs 4 --seed-base 100000 --out s.json
// node bot-ab-schedule.mjs --kind mixed --cycles 2 --seed-base 300000 --out m.json [--catalog ids]
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { mulberry32 } from './bot-ab-bench.mjs';

export const STAGES = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
export const CATALOG66 = 's3-shooter-short s3-shooter-first s3-shooter-precision s3-shooter-blaze shooter s3-shooter-gravity s3-shooter-quickmiddle s3-shooter-expert s3-shooter-heavy s3-shooter-long s3-shooter-quicklong s3-blaster-short blaster s3-blaster-long s3-blaster-lightshort s3-blaster-light s3-blaster-lightlong s3-blaster-precision s3-shooter-triplequick s3-shooter-triplemiddle s3-shooter-flash s3-roller-compact roller s3-roller-heavy s3-roller-hunter s3-roller-wide s3-brush-mini s3-brush-normal s3-brush-heavy s3-charger-quick charger s3-charger-normalscope s3-charger-long s3-charger-longscope s3-charger-light s3-charger-keeper s3-charger-pencil slosher s3-slosher-diffusion s3-slosher-launcher s3-slosher-bathtub s3-slosher-washtub s3-slosher-double s3-spinner-quick splatling s3-spinner-hyper s3-spinner-downpour s3-spinner-serein s3-spinner-hypershort s3-maneuver-short dualies s3-maneuver-gallon s3-maneuver-dual s3-maneuver-stepper s3-maneuver-long s3-shelter-normal s3-shelter-wide s3-shelter-compact s3-shelter-focus s3-stringer-normal s3-stringer-short s3-stringer-explosion s3-saber-normal s3-saber-lite s3-saber-heavy charger_scope'.split(' ');
export const TARGET17 = ['charger', 'charger_scope', 's3-charger-normalscope', 's3-charger-long', 's3-charger-longscope', 's3-charger-light', 's3-charger-pencil',
  's3-brush-mini', 's3-brush-normal', 's3-brush-heavy', 's3-roller-wide', 's3-saber-heavy', 's3-slosher-washtub', 's3-spinner-hyper', 's3-spinner-hypershort', 's3-stringer-short', 's3-stringer-explosion'];
const SHOOTER = 'shooter';

function shuffle(arr, rnd) { const a = [...arr]; for (let j = a.length - 1; j > 0; j--) { const i = Math.floor(rnd() * (j + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

export function shooterSchedule(weapons, pairs, seedBase, seconds, stageOffset = 0) {
  const tasks = [];
  for (const w of weapons) for (let p = 0; p < pairs; p++) {
    const stageId = STAGES[(p + stageOffset) % STAGES.length];
    // Seed depends only on (seedBase, p): every weapon meets the same seeds and stages.
    const seed = seedBase + p * 7919;
    const team = [w, w, w, w], ref = [SHOOTER, SHOOTER, SHOOTER, SHOOTER];
    const pairId = `sh:${w}:${p}`;
    tasks.push({ taskId: `${pairId}:a`, pairId, kind: 'shooter', subject: w, mode: 'turf', stageId, seed, durationSec: seconds, team0: team, team1: ref, subjectTeam: 0 });
    tasks.push({ taskId: `${pairId}:b`, pairId, kind: 'shooter', subject: w, mode: 'turf', stageId, seed, durationSec: seconds, team0: ref, team1: team, subjectTeam: 1 });
  }
  return tasks;
}

export function mixedSchedule(catalog, cycles, seedBase, seconds, mode = 'turf', stageOffset = 0) {
  assert.ok(catalog.length >= 8);
  const tasks = [];
  let m = 0;
  for (let c = 0; c < cycles; c++) {
    const rnd = mulberry32(seedBase + c * 104729);
    const order = shuffle(catalog, rnd), n = order.length;
    const off = Math.min(20, n - 4);
    const at = s => Array.from({ length: 4 }, (_, j) => order[(s + j) % n]);
    let start = 0;
    do {
      const team0 = at(start), team1 = at(start + off);
      if (new Set([...team0, ...team1]).size === 8) {
        const stageId = STAGES[(m + stageOffset) % STAGES.length], seed = seedBase + m * 977 + c;
        const pairId = `${mode === 'turf' ? 'mx' : 'zn'}:${c}:${m}`;
        tasks.push({ taskId: `${pairId}:a`, pairId, kind: mode === 'turf' ? 'mixed' : 'zones', mode, stageId, seed, durationSec: seconds, team0, team1 });
        tasks.push({ taskId: `${pairId}:b`, pairId, kind: mode === 'turf' ? 'mixed' : 'zones', mode, stageId, seed, durationSec: seconds, team0: team1, team1: team0 });
      }
      start = (start + 4) % n; m++;
    } while (start !== 0);
  }
  return tasks;
}

if (process.argv[1]?.endsWith('bot-ab-schedule.mjs')) {
  const { values: v } = parseArgs({ options: {
    kind: { type: 'string' }, weapons: { type: 'string', default: '' }, pairs: { type: 'string', default: '4' },
    cycles: { type: 'string', default: '1' }, 'seed-base': { type: 'string' }, seconds: { type: 'string', default: '90' },
    'stage-offset': { type: 'string', default: '0' }, catalog: { type: 'string', default: '' }, out: { type: 'string' },
  } });
  assert.ok(v.kind && v['seed-base'] && v.out, '--kind --seed-base --out required');
  const seedBase = Number(v['seed-base']), seconds = Number(v.seconds), so = Number(v['stage-offset']);
  const weapons = v.weapons === 'target17' ? TARGET17 : v.weapons === 'all' ? CATALOG66 : v.weapons.split(',').filter(Boolean);
  const catalog = v.catalog ? v.catalog.split(',') : CATALOG66;
  let tasks;
  if (v.kind === 'shooter') tasks = shooterSchedule(weapons, Number(v.pairs), seedBase, seconds, so);
  else if (v.kind === 'mirror') tasks = shooterSchedule([SHOOTER], Number(v.pairs), seedBase, seconds, so).map(t => ({ ...t, kind: 'mirror' }));
  else if (v.kind === 'mixed') tasks = mixedSchedule(catalog, Number(v.cycles), seedBase, seconds, 'turf', so);
  else if (v.kind === 'zones') tasks = mixedSchedule(catalog, Number(v.cycles), seedBase, seconds, 'zones', so);
  else throw new Error('unknown kind');
  fs.writeFileSync(v.out, JSON.stringify({ kind: v.kind, seedBase, seconds, tasks }, null, 1) + '\n');
  console.error(`${tasks.length} tasks -> ${v.out}`);
}
