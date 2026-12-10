#!/usr/bin/env node
// Independent 4v4 Ranked Tactics Benchmark & Telemetry Harness.
// Supports --repo targeting (base vs cand), paired seeds + side swaps,
// multi-comp rotation, difficulty levels, per-mode batching, --merge, and --compare.

import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;

import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { parseArgs as parseCliArgs } from 'node:util';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const __filename = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const STEP = 1 / 60;
const CAMERA_HEIGHT = 24;

export const ALL_RANKED_MODES = ['zones', 'tower', 'rainmaker', 'clams'];
export const ALL_STAGES = ['halyard', 'cargo', 'scorch', 'tidewater', 'kelpline'];

// Workers load native gameplay files via source-fixture, which honors
// INKWAVE_UPSTREAM_SOURCE. An inherited override would redirect imports
// away from the --repo checkout while the receipt records --repo's Git
// identity. Strip fixture overrides (mirror bot-validation-harness).
// The pool caps workers by task count, so the effective worker count of a
// run can be below the requested --workers value (e.g. a merge of two
// two-match runs requested 4 but ran 2 per run). Receipts must record the
// effective count: --compare treats meta.workers as the timing condition.
export function effectiveWorkerCount(requestedWorkers, taskCount) {
  return Math.min(requestedWorkers, taskCount);
}

export function sanitizedWorkerEnv() {
  const env = { ...process.env };
  delete env.INKWAVE_BUILT_SITE;
  delete env.INKWAVE_BUILT_ROOT;
  delete env.INKWAVE_UPSTREAM_SOURCE;
  delete env.INKWAVE_DISABLE_FIXTURE_CACHES;
  return env;
}

const COMP_SINGLE = [
  {
    id: 'single_repA_vs_repB',
    teamA: ['shooter', 'shooter', 'charger', 's3-roller-wide'],
    teamB: ['shooter', 'shooter', 's3-brush-normal', 's3-stringer-short'],
  },
];

const COMP_MULTI = [
  {
    id: 'comp0_anchor_vs_slosher',
    teamA: ['shooter', 's3-shooter-heavy', 'charger', 's3-roller-wide'],
    teamB: ['shooter', 's3-slosher-launcher', 's3-charger-light', 's3-brush-normal'],
  },
  {
    id: 'comp1_mobile_vs_siege',
    teamA: ['shooter', 's3-brush-normal', 's3-stringer-short', 's3-saber-lite'],
    teamB: ['shooter', 's3-roller-wide', 's3-blaster-short', 's3-spinner-quick'],
  },
  {
    id: 'comp2_splatling_vs_scope',
    teamA: ['shooter', 's3-spinner-quick', 's3-slosher-launcher', 'charger'],
    teamB: ['s3-charger-normalscope', 's3-stringer-explosion', 's3-roller-wide', 'shooter'],
  },
  {
    id: 'comp3_brella_vs_heavy',
    teamA: ['shooter', 'shooter', 's3-shelter-wide', 's3-brush-mini'],
    teamB: ['s3-saber-heavy', 's3-blaster-short', 's3-stringer-short', 'shooter'],
  },
];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicSeed(split, mode, stage, blockIndex) {
  const ns = split === 'holdout' ? 'holdout-20261208' : 'dev';
  const input = `inkwave-ranked-v1:${ns}:${mode}:${stage}:${blockIndex}`;
  const digest = createHash('sha256').update(input).digest();
  const u32 = digest.readUInt32BE(0) >>> 0;
  return u32 === 0 ? 1 : u32;
}

function round2(n) { return Number.isFinite(n) ? Math.round(n * 100) / 100 : n; }
function round4(n) { return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : n; }

function mean(arr) {
  if (!arr.length) return 0;
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s / arr.length;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return (s.length & 1) === 1 ? s[m] : (s[m - 1] + s[m]) * 0.5;
}

function quantile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const f = idx - lo;
  return sorted[lo] * (1 - f) + sorted[hi] * f;
}

function printHelp() {
  console.log(`Usage: node scripts/benchmarks/ranked-tactics-harness.mjs [options]

Options:
  --repo <path>              Target repository checkout (default: cwd)
  --modes <csv>              Comma-separated ranked modes (default: zones,tower,rainmaker,clams)
  --stages <csv>             Comma-separated stages (default: halyard,cargo,scorch,tidewater,kelpline)
  --split <dev|holdout>      Seed namespace split (default: dev)
  --matches-per-mode <n>     Matches per mode, even >=2 (default: 10)
  --comp-mode <single|multi> Weapon comp rotation mode (default: multi)
  --difficulty <easy|normal|hard> Bot difficulty (default: normal)
  --duration <sec>           Match duration in seconds (default: 90)
  --workers <n>              Worker threads (default: min(2, cpuCount))
  --trace                    Enable opt-in ranked tactics telemetry (default: false)
  --out <path>               Output JSON path (also writes .csv alongside)
  --merge <csv>              Merge multiple per-mode JSONs into one unified JSON + CSV
  --compare <base> <cand>    Compare two harness JSONs via stage-stratified cluster bootstrap
  -h, --help                 Show this help
`);
}

function parseArgs(args = process.argv.slice(2)) {
  const defaultWorkers = String(Math.min(2, os.availableParallelism()));
  const { values, positionals } = parseCliArgs({
    args,
    allowPositionals: true,
    options: {
      repo: { type: 'string', default: process.cwd() },
      modes: { type: 'string', default: ALL_RANKED_MODES.join(',') },
      stages: { type: 'string', default: ALL_STAGES.join(',') },
      split: { type: 'string', default: 'dev' },
      'matches-per-mode': { type: 'string', default: '10' },
      'comp-mode': { type: 'string', default: 'multi' },
      difficulty: { type: 'string', default: 'normal' },
      duration: { type: 'string', default: '90' },
      workers: { type: 'string', default: defaultWorkers },
      trace: { type: 'boolean', default: false },
      out: { type: 'string' },
      merge: { type: 'string', default: '' },
      compare: { type: 'boolean', default: false },
      base: { type: 'string', default: '' },
      cand: { type: 'string', default: '' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) return { help: true };
  assert.ok(values.out === undefined || values.out.trim().length > 0, '--out requires a non-empty path');

  if (values.merge) {
    const mergeFiles = values.merge.split(',').map((s) => s.trim()).filter(Boolean).map((p) => path.resolve(p));
    assert.ok(mergeFiles.length >= 1, '--merge requires at least 1 JSON file');
    return { help: false, action: 'merge', mergeFiles, out: path.resolve(values.out ?? path.join(os.tmpdir(), 'inkwave-ranked-tactics-merged.json')) };
  }

  if (values.compare || (values.base && values.cand)) {
    const basePath = values.base ? path.resolve(values.base) : (positionals[0] ? path.resolve(positionals[0]) : '');
    const candPath = values.cand ? path.resolve(values.cand) : (positionals[1] ? path.resolve(positionals[1]) : '');
    assert.ok(basePath && candPath, '--compare requires <base.json> <cand.json> (or --base and --cand)');
    return { help: false, action: 'compare', basePath, candPath, out: values.out ? path.resolve(values.out) : '' };
  }

  const modes = values.modes.split(',').map((s) => s.trim()).filter(Boolean);
  assert.ok(modes.length > 0 && modes.every((m) => ALL_RANKED_MODES.includes(m)), `invalid --modes: ${values.modes}`);

  const stages = values.stages.split(',').map((s) => s.trim()).filter(Boolean);
  assert.ok(stages.length > 0 && stages.every((s) => ALL_STAGES.includes(s)), `invalid --stages: ${values.stages}`);

  assert.ok(['dev', 'holdout'].includes(values.split), `invalid --split: ${values.split}`);
  const matchesPerMode = Number(values['matches-per-mode']);
  assert.ok(Number.isSafeInteger(matchesPerMode) && matchesPerMode >= 2 && matchesPerMode % 2 === 0,
    `--matches-per-mode must be an even integer >= 2 (got ${values['matches-per-mode']})`);

  assert.ok(['single', 'multi'].includes(values['comp-mode']), `invalid --comp-mode: ${values['comp-mode']}`);
  assert.ok(['easy', 'normal', 'hard'].includes(values.difficulty), `invalid --difficulty: ${values.difficulty}`);

  const durationSec = Number(values.duration);
  assert.ok(Number.isFinite(durationSec) && durationSec > 0 && durationSec <= 600, `invalid --duration: ${values.duration}`);

  const workers = Number(values.workers);
  assert.ok(Number.isSafeInteger(workers) && workers >= 1 && workers <= 16, `invalid --workers: ${values.workers}`);

  return {
    help: false,
    action: 'run',
    repo: path.resolve(values.repo || ROOT),
    modes,
    stages,
    split: values.split,
    matchesPerMode,
    compMode: values['comp-mode'],
    difficulty: values.difficulty,
    durationSec,
    workers,
    trace: Boolean(values.trace),
    out: path.resolve(values.out ?? path.join(os.tmpdir(), 'inkwave-ranked-tactics.json')),
  };
}

function sourceIdentity(repo) {
  const read = (args) => {
    const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  const top = read(['rev-parse', '--show-toplevel']);
  if (!top || fs.realpathSync(top) !== fs.realpathSync(repo)) {
    return { gitSha: null, gitDirty: null };
  }
  const status = read(['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none']);
  return {
    gitSha: read(['rev-parse', 'HEAD']),
    gitDirty: status == null ? null : status !== '',
  };
}

export function buildRankedTacticsSchedule({
  modes = ALL_RANKED_MODES,
  stages = ALL_STAGES,
  split = 'dev',
  matchesPerMode = 10,
  compMode = 'multi',
  difficulty = 'normal',
  durationSec = 90,
} = {}) {
  const blocksPerMode = matchesPerMode / 2;
  const comps = compMode === 'single' ? COMP_SINGLE : COMP_MULTI;
  const tasks = [];

  for (const mode of modes) {
    for (let b = 0; b < blocksPerMode; b++) {
      const stage = stages[b % stages.length];
      const comp = comps[b % comps.length];
      const seed = deterministicSeed(split, mode, stage, b);
      const blockId = `rt_${mode}_${split}_${difficulty}_b${String(b).padStart(4, '0')}_${stage}_${comp.id}`;
      for (const flip of [0, 1]) {
        tasks.push({
          id: `${blockId}_f${flip}`,
          taskId: `${blockId}_f${flip}`,
          blockId,
          mode,
          stage,
          stageId: stage,
          compId: comp.id,
          difficulty,
          seed,
          flip,
          durationSec,
          split,
          team0: flip === 0 ? [...comp.teamA] : [...comp.teamB],
          team1: flip === 0 ? [...comp.teamB] : [...comp.teamA],
        });
      }
    }
  }
  return tasks;
}

function makeHeadlessRenderer(THREE) {
  const state = { target: null, viewport: [0, 0, 1024, 1024], scissor: [0, 0, 1024, 1024], scissorTest: false };
  return {
    capabilities: { getMaxAnisotropy: () => 1 },
    getRenderTarget: () => state.target,
    setRenderTarget(t) { state.target = t; },
    getViewport: (o) => o.set(...state.viewport),
    setViewport(...a) { state.viewport = a; },
    getScissor: (o) => o.set(...state.scissor),
    setScissor(...a) { state.scissor = a; },
    getScissorTest: () => state.scissorTest,
    setScissorTest(e) { state.scissorTest = e; },
    getClearColor: (c) => c.setHex(0),
    getClearAlpha: () => 1,
    setClearColor() {},
    clear() {},
    render() {},
    THREE,
  };
}

function assertRoster(actors, idOf, label = 'actor') {
  assert.equal(actors.length, 8, `${label} roster must contain eight entries`);
  assert.equal(new Set(actors).size, 8, `${label} roster contains duplicate references`);
  const ids = actors.map(idOf);
  assert.ok(ids.every((id) => id != null && id !== ''), `${label} roster IDs must exist`);
  assert.equal(new Set(ids).size, 8, `${label} roster contains duplicate IDs`);
}

async function bootEngine(repoRoot) {
  const fixturePath = path.join(repoRoot, 'patches/splatoon3/tests/source-fixture.mjs');
  const compPath = path.join(repoRoot, 'scripts/inkwave-source-composition.mjs');
  const { fixture } = await import(pathToFileURL(fixturePath).href);
  const { adaptBuildSource } = await import(pathToFileURL(compPath).href);
  const f = await fixture({
    fullRuntime: true,
    productionComposition: true,
    realProjectiles: true,
    adaptNative: adaptBuildSource,
    adaptRuntime: adaptBuildSource,
    vmMathRandom: mulberry32(1),
    extraExports: `
      export { Match } from './inkwave-public/src/game/match.js';
      export { BotBrain } from './inkwave-public/src/game/bots.js';
      export { NavGraph } from './inkwave-public/src/game/nav.js';
      export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
      export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
      export { installRanked, buildFrame } from './patches/splatoon3/runtime/ranked/install.mjs';
      export { RankedEngine } from './patches/splatoon3/runtime/ranked/engine.mjs';
      export { createRankedStage, RankedWorld } from './patches/splatoon3/runtime/ranked/world.mjs';
      export { createRankedEffects } from './patches/splatoon3/runtime/ranked/combat.mjs';
      export { NetSession } from './inkwave-public/src/net/session.js';
      export { on } from './inkwave-public/src/core/ctx.js';
      export { interruptSpecialForObjective } from './patches/splatoon3/runtime/all-specials.mjs';
      export { specialGaugeLocked, clearSpecialGaugeLocks } from './patches/splatoon3/runtime/tacticooler-gauge.mjs';
      export { actorId } from './patches/splatoon3/runtime/ranked/network.mjs';
      export { stabilizeBotForm } from './patches/splatoon3/runtime/bot-form-stability.mjs';
      export { beginActorMotionTick } from './patches/splatoon3/runtime/actor-motion.mjs';
      export { softPushActor } from './patches/splatoon3/runtime/movement-physics.mjs';
    `,
  });
  f.context.structuredClone = structuredClone;
  f.installRanked({
    ...f.installedRuntime,
    G: f.G,
    Match: f.Match,
    BotBrain: f.BotBrain,
    NetSession: f.NetSession,
    structuredClone,
  });

  class HeadlessPaint extends f.PaintSystem {
    _initGPU() {
      this.quads = 0;
      this.dryMesh = { visible: false };
      this._dryU = { uDry: { value: 0 } };
    }
    _pushQuad() {}
    _drawQuads() { this.quads = 0; }
  }

  return { f, HeadlessPaint, stageCache: new Map() };
}

function getOrBuildStage(f, stageCache, stageId) {
  const layout = f.MAP_LAYOUTS[stageId];
  assert.ok(layout, `unknown stageId: ${stageId}`);
  let cached = stageCache.get(stageId);
  let stageCold = false;
  let stageBuildMs = 0;
  if (!cached) {
    stageCold = true;
    const t0 = performance.now();
    const colliders = f.map3ArtColliders(layout);
    const level = new f.Level(layout, colliders);
    const physics = new f.Physics(level);
    const nav = new f.NavGraph(level, physics);
    stageBuildMs = performance.now() - t0;
    cached = { level, physics, nav };
    stageCache.set(stageId, cached);
  }
  return { ...cached, stageCold, stageBuildMs };
}

function setupMatchContext(f, level, physics, nav, task, paintInstance) {
  const { G, THREE } = f;
  f.VM_MATH.random = mulberry32(task.seed);
  G.level = level;
  G.physics = physics;
  G.nav = nav;
  G.scene = new THREE.Scene();
  G.camera = { position: new THREE.Vector3(0, CAMERA_HEIGHT, 0) };
  G.time = 0;
  G.actors = [];
  G.projectiles = new f.Projectiles(G.scene);
  G.projectiles.clear();
  G.paint = paintInstance;

  const stage = f.createRankedStage(G, task.mode);
  const ranked = new f.RankedEngine(task.mode, stage);
  const match = {
    mode: task.mode,
    opts: {},
    state: 'playing',
    duration: 300,
    time: 300,
    actors: G.actors,
    ranked,
    rankedBarrierHits: [],
    rankedGains: [0, 0],
    playing: () => match.state === 'playing',
    canRespawn: () => match.state === 'playing',
    setState(s) { this.state = s; },
    playRankedEvents(events) {
      for (const e of events) {
        if (!e || typeof e.kind !== 'string') continue;
        if (e.kind === 'zone-capture') rankedWorld.captureZone(e.zone, e.team);
        if (e.kind === 'rainmaker-pickup') {
          const a = match.actors.find((actor) => f.actorId(actor) === String(e.id));
          if (a?.specialActive) f.interruptSpecialForObjective(f.installedRuntime, a);
          if (a && !a.remote && !a._rankedCarrierPrepared) {
            f.clearSpecialGaugeLocks(a);
            a.special = 0;
            a.weaponRunner?.reset?.();
            a.fireBuffer = 0;
            a.ink = f.PLAYER.inkMax;
            a._rankedCarrierPrepared = true;
          }
        }
        if (e.kind === 'special-gain') {
          match.rankedGains[e.team] += e.points;
          for (const a of match.actors) {
            if (a.team === e.team && a.alive && !a.remote && !a.specialActive && !f.specialGaugeLocked(a)) {
              a.special = Math.min(a.specialCost(), a.special + e.points / (a.s3?.modifiers?.specialCharge || 1));
            }
          }
        }
        rankedEffects.event(e, false);
      }
    },
  };
  const rankedWorld = new f.RankedWorld({ G, THREE, Physics: f.Physics, Hit: f.Hit }, match, stage);
  const rankedEffects = f.createRankedEffects({ ...f.installedRuntime, G, THREE, Hit: f.Hit, emit: f.emit }, match);
  match.rankedWorld = rankedWorld;
  match.rankedEffects = rankedEffects;
  G.match = match;

  const bots = [];
  const lineups = [task.team0, task.team1];
  for (let team = 0; team < 2; team++) {
    const pad = level.spawnPads[team];
    for (let slot = 0; slot < 4; slot++) {
      const weaponId = lineups[team][slot];
      const a = f.make(weaponId);
      delete a._integrate;
      delete a._finishFrame;
      delete a._spawnBarrier;
      a.team = team;
      a.slot = slot;
      a.nid = `${team}:${slot}`;
      a.isBot = true;
      a.alive = true;
      a.form = 'kid';
      const ang = (slot / 4) * Math.PI * 2 + 0.6;
      const px = pad.x ?? pad[0];
      const py = pad.y ?? pad[1];
      const pz = pad.z ?? pad[2];
      const sx = px + Math.cos(ang) * 1.2;
      const sz = pz + Math.sin(ang) * 1.2;
      const sy = level.groundHeight?.(sx, sz);
      a.spawnAt(new THREE.Vector3(sx, Number.isFinite(sy) ? sy : py, sz), team === 0 ? 0 : Math.PI);
      a.invuln = 0;
      a.kidT = 5;
      if (a.character) {
        a.character.actor = a;
        a.character.update = () => {};
        a.character.getMuzzle = (out) =>
          out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
      }
      const b = new f.BotBrain(a, task.difficulty || 'normal');
      a.bot = b;
      const family = a.weapon?.catalogRecord?.family || a.weapon?.family || a.weapon?.kind || 'shooter';
      bots.push({ a, b, team, slot, weaponId, family });
    }
  }

  assertRoster(G.actors, (a) => a.nid);
  return { bots, lineups, ranked, rankedWorld, rankedEffects };
}

function buildMatchResult(task, bots, aliveTicks, ticksRun, stageCold, stageBuildMs, simWallMs, cpuDelta, G, ranked, telemetry = null) {
  const cpuTotalMs = cpuDelta ? (cpuDelta.user + cpuDelta.system) / 1000 : null;
  const msPerTick = round4(ticksRun > 0 ? simWallMs / ticksRun : 0);
  const teamOwnedCells = [0, 1].map((t) => Number(G.paint.counts?.[t] ?? 0));
  const counts = [...ranked.counts];
  const penalties = [...ranked.penalties];
  const progress0 = 100 - counts[0];
  const progress1 = 100 - counts[1];
  // A time-limited ranked receipt without a rule winner is unresolved, not a Turf victory.
  const winnerTeam = (ranked.winner === 0 || ranked.winner === 1) ? ranked.winner : null;

  const actors = bots.map(({ a, team, slot, weaponId, family }, idx) => ({
    weaponId,
    family,
    team,
    slot,
    turf: round2(a.stats?.turf || 0),
    splats: Number(a.stats?.splats || 0),
    deaths: Number(a.stats?.deaths || 0),
    specials: Number(a.stats?.specials || 0),
    aliveTicks: aliveTicks[idx],
    totalTicks: ticksRun,
  }));

  const splatsTotal = actors.reduce((s, a) => s + a.splats, 0);
  const deathsTotal = actors.reduce((s, a) => s + a.deaths, 0);
  const specialsTotal = actors.reduce((s, a) => s + a.specials, 0);

  return {
    id: task.id,
    blockId: task.blockId,
    mode: task.mode,
    stage: task.stage,
    compId: task.compId,
    difficulty: task.difficulty,
    seed: task.seed,
    flip: task.flip,
    durationSec: task.durationSec,
    ticksRun,
    stageCold,
    stageBuildMs: round4(stageBuildMs),
    simWallMs: round4(simWallMs),
    msPerTick,
    cpuAuxMsPerTick: cpuTotalMs !== null && ticksRun > 0 ? round4(cpuTotalMs / ticksRun) : null,
    cpuUsageScope: cpuTotalMs !== null ? 'process-single-worker' : 'unmeasured-parallel',
    winnerTeam,
    ko: ranked.knockout === true,
    rankedWinner: ranked.winner,
    counts,
    penalties,
    progress: [progress0, progress1],
    maxProgress: Math.max(progress0, progress1),
    combinedProgress: progress0 + progress1,
    zeroProgress: counts[0] === 100 && counts[1] === 100,
    splatsTotal,
    deathsTotal,
    nonCombatDeathsApprox: Math.max(0, deathsTotal - splatsTotal),
    specialsTotal,
    aliveRate: round4(aliveTicks.reduce((s, v) => s + v, 0) / Math.max(1, 8 * ticksRun)),
    clamsState: task.mode === 'clams' && ranked.rule?.state?.scoredPoints
      ? { scoredPoints: [...ranked.rule.state.scoredPoints] }
      : null,
    teams: bots.reduce((acc, b) => { acc[b.team].push(b.weaponId); return acc; }, [[], []]),
    teamOwnedCells,
    actors,
    telemetry,
  };
}

// Keep both measurement paths aligned with the emitted match/clock loop.
function runActorTick(f, G, bots, ranked, rankedWorld) {
  f.beginActorMotionTick(G.actors);
  rankedWorld.beforeActors(ranked, STEP);
  for (let i = 0; i < bots.length; i++) {
    const { a, b } = bots[i];
    b._nativeTraversalHandled = false;
    b.update(STEP);
    f.stabilizeBotForm(a, STEP, !!b._nativeTraversalHandled, G);
  }
  for (const { a } of bots) a.update(STEP);
  const P = f.PLAYER;
  const radius = P.radius * 1.7;
  const r2 = radius * radius;
  for (let i = 0; i < G.actors.length; i++) {
    for (let j = i + 1; j < G.actors.length; j++) {
      const a = G.actors[i], b = G.actors[j];
      if (!a.alive || !b.alive || (a.remote && b.remote)) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, dy = b.pos.y - a.pos.y;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r2 || Math.abs(dy) >= 1.2) continue;
      const d = Math.sqrt(d2), push = radius - d;
      const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0;
      const ka = a.remote ? 0 : (b.remote ? 1 : 0.5);
      const kb = b.remote ? 0 : (a.remote ? 1 : 0.5);
      f.softPushActor(G.physics, P, a, -nx * push * ka, -nz * push * ka);
      f.softPushActor(G.physics, P, b, nx * push * kb, nz * push * kb);
    }
  }
}

function advanceMatchClock(G) {
  // Matches patches/splatoon3/runtime/clock.mjs:125 (G.time += step before actors/projectiles).
  G.time += STEP;
}

function runMatchCore(f, HeadlessPaint, stageCache, task) {
  const { G, THREE } = f;
  const { level, physics, nav, stageCold, stageBuildMs } = getOrBuildStage(f, stageCache, task.stage);
  const paint = new HeadlessPaint(makeHeadlessRenderer(THREE), level, { atlasSize: 1024, cell: 0.5 });
  const { bots, ranked, rankedWorld, rankedEffects } = setupMatchContext(f, level, physics, nav, task, paint);

  const ticks = Math.round(task.durationSec * 60);
  const aliveTicks = new Uint32Array(8);
  let ticksRun = 0;
  let simWallMs = 0;
  let cpuDelta = null;
  const frameApi = { ...f.installedRuntime, G, THREE };

  try {
    const cpu0 = workerData?.workerCount === 1 ? process.cpuUsage() : null;
    const t0 = performance.now();

    for (let tick = 0; tick < ticks; tick++) {
      ticksRun = tick + 1;
      advanceMatchClock(G);

      runActorTick(f, G, bots, ranked, rankedWorld);
      G.projectiles.update(STEP);

      const frame = f.buildFrame(G.match, frameApi);
      if (tick === 0 || frame.actors.length !== 8) {
        assertRoster(frame.actors, (row) => row.id, 'Ranked frame');
      }
      ranked.frame = frame;
      ranked.update(STEP, frame);
      G.match.time = ranked.time;
      const events = ranked.events.splice(0);
      G.match.playRankedEvents(events);
      rankedWorld.update(ranked, STEP);
      G.match.rankedEffects.update(STEP);
      G.paint.advanceSimulation(STEP);

      for (let i = 0; i < 8; i++) {
        if (bots[i].a.alive) aliveTicks[i]++;
      }
      if (ranked.winner !== null) break;
    }

    simWallMs = performance.now() - t0;
    cpuDelta = cpu0 ? process.cpuUsage(cpu0) : null;
  } finally {
    rankedEffects?.dispose?.();
    rankedWorld?.dispose?.();
  }

  return buildMatchResult(task, bots, aliveTicks, ticksRun, stageCold, stageBuildMs, simWallMs, cpuDelta, G, ranked, null);
}

async function runMatchTraced(f, HeadlessPaint, stageCache, task) {
  const { createRankedTacticsTracer } = await import('./lib/ranked-tactics-telemetry.mjs');
  const { G, THREE } = f;
  const { level, physics, nav, stageCold, stageBuildMs } = getOrBuildStage(f, stageCache, task.stage);
  const paint = new HeadlessPaint(makeHeadlessRenderer(THREE), level, { atlasSize: 1024, cell: 0.5 });
  const { bots, ranked, rankedWorld, rankedEffects } = setupMatchContext(f, level, physics, nav, task, paint);

  const tracer = createRankedTacticsTracer({
    actors: bots.map((b) => b.a),
    brains: bots.map((b) => b.b),
    G,
    onEvent: f.on,
    mode: task.mode,
    durationSec: task.durationSec,
  });
  const detach = tracer.attach();

  const ticks = Math.round(task.durationSec * 60);
  const aliveTicks = new Uint32Array(8);
  let ticksRun = 0;
  let simWallMs = 0;
  let cpuDelta = null;
  let telemetry = null;
  const frameApi = { ...f.installedRuntime, G, THREE };

  try {
    const cpu0 = workerData?.workerCount === 1 ? process.cpuUsage() : null;
    const t0 = performance.now();

    for (let tick = 0; tick < ticks; tick++) {
      ticksRun = tick + 1;
      advanceMatchClock(G);

      runActorTick(f, G, bots, ranked, rankedWorld);
      G.projectiles.update(STEP);

      const frame = f.buildFrame(G.match, frameApi);
      if (tick === 0 || frame.actors.length !== 8) {
        assertRoster(frame.actors, (row) => row.id, 'Ranked frame');
      }
      ranked.frame = frame;
      ranked.update(STEP, frame);
      G.match.time = ranked.time;
      const events = ranked.events.splice(0);
      tracer.onRankedEvents(events);
      G.match.playRankedEvents(events);
      rankedWorld.update(ranked, STEP);
      G.match.rankedEffects.update(STEP);
      G.paint.advanceSimulation(STEP);

      for (let i = 0; i < 8; i++) {
        if (bots[i].a.alive) aliveTicks[i]++;
      }
      tracer.afterTick(tick);
      if (ranked.winner !== null) break;
    }

    simWallMs = performance.now() - t0;
    cpuDelta = cpu0 ? process.cpuUsage(cpu0) : null;
  } finally {
    detach();
    rankedEffects?.dispose?.();
    rankedWorld?.dispose?.();
    telemetry = tracer.finalize();
  }

  return buildMatchResult(task, bots, aliveTicks, ticksRun, stageCold, stageBuildMs, simWallMs, cpuDelta, G, ranked, telemetry);
}

function summarizeGroup(matches) {
  const n = matches.length;
  if (n === 0) return null;

  const maxProgs = matches.map((m) => m.maxProgress);
  const combProgs = matches.map((m) => m.combinedProgress);
  const msTicks = matches.map((m) => m.msPerTick);
  const cpuTicks = matches.filter(m => m.cpuUsageScope === 'process-single-worker').map(m => m.cpuAuxMsPerTick).filter(Number.isFinite);
  const koCount = matches.filter((m) => m.ko).length;
  const zeroCount = matches.filter((m) => m.zeroProgress).length;
  const splats = matches.reduce((s, m) => s + m.splatsTotal, 0);
  const deaths = matches.reduce((s, m) => s + m.deathsTotal, 0);
  const nonCombatApprox = matches.reduce((s, m) => s + m.nonCombatDeathsApprox, 0);
  const specials = matches.reduce((s, m) => s + m.specialsTotal, 0);

  const out = {
    matches: n,
    koCount,
    koRate: round4(koCount / n),
    zeroProgressCount: zeroCount,
    zeroProgressRate: round4(zeroCount / n),
    maxProgressMean: round2(mean(maxProgs)),
    maxProgressMedian: round2(median(maxProgs)),
    combinedProgressMean: round2(mean(combProgs)),
    splatsPerMatch: round2(splats / n),
    deathsPerMatch: round2(deaths / n),
    nonCombatDeathsApproxPerMatch: round2(nonCombatApprox / n),
    specialsPerMatch: round2(specials / n),
    aliveRateMean: round4(mean(matches.map((m) => m.aliveRate))),
    msPerTickMean: round4(mean(msTicks)),
    msPerTickMedian: round4(median(msTicks)),
    msPerTickP95: round4(quantile([...msTicks].sort((a, b) => a - b), 0.95)),
    cpuAuxMsPerTickMean: cpuTicks.length ? round4(mean(cpuTicks)) : null,
    cpuAuxMeasuredMatches: cpuTicks.length,
  };

  const traced = matches.filter((m) => m.telemetry);
  if (traced.length > 0) {
    const roles = ['OBJECTIVE_PRIMARY', 'VANGUARD_ESCORT', 'FLANK_PRESSURE', 'ANCHOR_DEFEND', 'UNASSIGNED'];
    const roleDistribution = {};
    for (const r of roles) {
      roleDistribution[r] = round4(mean(traced.map((m) => m.telemetry.roleDistribution[r] ?? 0)));
    }
    const focusVals = traced.map((m) => m.telemetry.focusClumpRate).filter((v) => v != null);
    const evKeys = Object.keys(traced[0].telemetry.rankedEvents || {});
    const rankedEventsSum = {};
    for (const k of evKeys) {
      rankedEventsSum[k] = traced.reduce((s, m) => s + (m.telemetry.rankedEvents[k] || 0), 0);
    }
    out.telemetry = {
      tracedMatches: traced.length,
      roleDistribution,
      teamRoleOverlapRate: round4(mean(traced.map((m) => m.telemetry.teamRoleOverlapRate))),
      nonFocusClumpRate: round4(mean(traced.map((m) => m.telemetry.nonFocusClumpRate))),
      focusClumpRate: focusVals.length ? round4(mean(focusVals)) : null,
      roleSwitchesPerMinPerBot: round2(mean(traced.map((m) => m.telemetry.roleSwitchesPerMinPerBot))),
      timerSwitchShare: round4(mean(traced.map((m) => m.telemetry.timerSwitchShare))),
      movementRates: {
        walkingRate: round4(mean(traced.map((m) => m.telemetry.movementRates.walkingRate))),
        firingRate: round4(mean(traced.map((m) => m.telemetry.movementRates.firingRate))),
        swimmingRate: round4(mean(traced.map((m) => m.telemetry.movementRates.swimmingRate))),
        stallRate: round4(mean(traced.map((m) => m.telemetry.movementRates.stallRate))),
        ridingRate: round4(mean(traced.map((m) => m.telemetry.movementRates.ridingRate))),
      },
      combatDeathsTotal: traced.reduce((s, m) => s + m.telemetry.deathBreakdown.combatDeaths, 0),
      nonCombatDeathsTotal: traced.reduce((s, m) => s + m.telemetry.deathBreakdown.nonCombatDeaths, 0),
      rankedEventsSum,
    };
  }
  return out;
}

export function buildSummary(matches) {
  const byMode = {};
  for (const mode of ALL_RANKED_MODES) {
    const ms = matches.filter((m) => m.mode === mode);
    if (ms.length) byMode[mode] = summarizeGroup(ms);
  }
  const byComp = {};
  for (const compId of [...new Set(matches.map((m) => m.compId))].sort()) {
    const ms = matches.filter((m) => m.compId === compId);
    if (ms.length) byComp[compId] = summarizeGroup(ms);
  }
  const byStage = {};
  for (const stage of [...new Set(matches.map((m) => m.stage))].sort()) {
    const ms = matches.filter((m) => m.stage === stage);
    if (ms.length) byStage[stage] = summarizeGroup(ms);
  }
  return {
    overall: summarizeGroup(matches),
    byMode,
    byComp,
    byStage,
  };
}

function csvEscape(v) {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function formatMatchesCsv(matches) {
  const headers = [
    'id', 'blockId', 'mode', 'stage', 'compId', 'difficulty', 'flip', 'ticksRun',
    'winnerTeam', 'ko', 'count0', 'count1', 'maxProgress', 'combinedProgress', 'zeroProgress',
    'splatsTotal', 'deathsTotal', 'nonCombatDeathsApprox', 'specialsTotal', 'aliveRate',
    'msPerTick', 'cpuAuxMsPerTick',
    'teamRoleOverlapRate', 'nonFocusClumpRate', 'roleSwitchesPerMinPerBot', 'timerSwitchShare',
    'walkingRate', 'firingRate', 'swimmingRate', 'stallRate',
  ];
  const rows = [headers.join(',')];
  for (const m of matches) {
    const t = m.telemetry;
    const vals = [
      m.id, m.blockId, m.mode, m.stage, m.compId, m.difficulty, m.flip, m.ticksRun,
      m.winnerTeam, m.ko, m.counts?.[0], m.counts?.[1], m.maxProgress, m.combinedProgress, m.zeroProgress,
      m.splatsTotal, m.deathsTotal, m.nonCombatDeathsApprox, m.specialsTotal, m.aliveRate,
      m.msPerTick, m.cpuAuxMsPerTick,
      t?.teamRoleOverlapRate ?? '', t?.nonFocusClumpRate ?? '', t?.roleSwitchesPerMinPerBot ?? '', t?.timerSwitchShare ?? '',
      t?.movementRates?.walkingRate ?? '', t?.movementRates?.firingRate ?? '', t?.movementRates?.swimmingRate ?? '', t?.movementRates?.stallRate ?? '',
    ];
    rows.push(vals.map(csvEscape).join(','));
  }
  return rows.join('\n') + '\n';
}

function takeNextStageAwareTask(pending, preferredStageId) {
  if (!pending.length) return null;
  if (preferredStageId) {
    const idx = pending.findIndex((t) => t.stage === preferredStageId);
    if (idx >= 0) return pending.splice(idx, 1)[0];
  }
  return pending.shift();
}

async function runWorkerPool(repo, tasks, numWorkers, trace) {
  const pending = [...tasks];
  const results = [];
  const workerCount = effectiveWorkerCount(numWorkers, tasks.length);

  await Promise.all(
    Array.from({ length: workerCount }, () => new Promise((resolve, reject) => {
      const w = new Worker(__filename, {
        workerData: { repo, trace, workerCount },
        execArgv: ['--experimental-vm-modules'],
        env: sanitizedWorkerEnv(),
      });
      let lastStage = null;
      const dispatch = () => {
        const next = takeNextStageAwareTask(pending, lastStage);
        if (next) {
          lastStage = next.stage;
          w.postMessage({ type: 'task', task: next });
        } else {
          w.postMessage({ type: 'done' });
        }
      };
      w.on('message', (msg) => {
        if (msg?.type === 'ready') dispatch();
        else if (msg?.type === 'result') {
          results.push(msg.result);
          dispatch();
        }
      });
      w.on('error', reject);
      w.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Worker exited ${code}`))));
    })),
  );

  results.sort((a, b) => a.id.localeCompare(b.id));
  return results;
}

export function comparePairedBootstrap(baseMatches, candMatches, { iterations = 2000, seed = 20261208, performanceComparable = true } = {}) {
  const groupBlocks = (ms) => {
    const map = new Map();
    for (const m of ms) {
      if (!map.has(m.blockId)) map.set(m.blockId, []);
      map.get(m.blockId).push(m);
    }
    return map;
  };
  const bMap = groupBlocks(baseMatches);
  const cMap = groupBlocks(candMatches);
  const paired = [];
  for (const bid of [...bMap.keys()].sort()) {
    const bArr = bMap.get(bid);
    const cArr = cMap.get(bid);
    assert.ok(cArr && bArr.length === cArr.length, `unmatched block ${bid}`);
    const byId = new Map(cArr.map(m => [m.id,m]));
    assert.equal(byId.size,cArr.length,`duplicate candidate match ${bid}`);
    assert.equal(new Set(bArr.map(m => m.id)).size,bArr.length,`duplicate baseline match ${bid}`);
    for (const b of bArr) {
      const c = byId.get(b.id);
      assert.ok(c,`missing candidate match ${b.id}`);
      assert.ok(Number.isFinite(b.durationSec) && b.durationSec > 0 && Number.isFinite(c.durationSec) && c.durationSec > 0, `paired match ${b.id}: durationSec required`);
      for (const k of ['mode','stage','compId','difficulty','seed','flip','durationSec']) {
        assert.equal(c[k],b[k],`paired match ${b.id}: ${k} mismatch`);
      }
    }
    paired.push({ blockId: bid, mode: bArr[0].mode, stage: bArr[0].stage, bArr, cArr });
  }
  assert.equal(cMap.size,bMap.size,'baseline/candidate block sets differ');
  assert.ok(paired.length > 0, 'no paired blocks found between base and cand');

  // Formal paired blocks require both side swaps: exactly one flip-0 and one
  // flip-1 row per block in EACH arm. Matching IDs/lengths alone would let
  // two flip-0-only blocks (both arms lost flip-1) reach the bootstrap.
  for (const blk of paired) {
    for (const [armName, arr] of [['baseline', blk.bArr], ['candidate', blk.cArr]]) {
      const flips = arr.map((m) => Number(m.flip));
      assert.ok(
        arr.length === 2 && new Set(flips).size === 2 && flips.includes(0) && flips.includes(1),
        `${armName} block ${blk.blockId}: exactly one flip 0 and one flip 1 required (got ${arr.length} rows, flips ${flips.join(',')})`,
      );
    }
  }

  const bothTraced = paired.every((blk) =>
    blk.bArr.every((m) => m.telemetry) && blk.cArr.every((m) => m.telemetry));

  const metricExtractors = {
    maxProgressDelta: (m) => m.maxProgress,
    combinedProgressDelta: (m) => m.combinedProgress,
    koRateDelta: (m) => (m.ko ? 1 : 0),
    zeroProgressRateDelta: (m) => (m.zeroProgress ? 1 : 0),
    nonCombatDeathsDelta: (m) => m.nonCombatDeathsApprox,
  };
  if (performanceComparable) metricExtractors.msPerTickDelta = (m) => m.msPerTick;
  if (bothTraced) {
    metricExtractors.stallRateDelta = (m) => m.telemetry?.movementRates?.stallRate ?? 0;
    metricExtractors.nonFocusClumpRateDelta = (m) => m.telemetry?.nonFocusClumpRate ?? 0;
    metricExtractors.timerSwitchShareDelta = (m) => m.telemetry?.timerSwitchShare ?? 0;
  }

  const evalSet = (blocks) => {
    const res = {};
    for (const [k, fn] of Object.entries(metricExtractors)) {
      let bSum = 0, cSum = 0, cnt = 0;
      for (const blk of blocks) {
        for (const m of blk.bArr) { bSum += fn(m); cnt++; }
        for (const m of blk.cArr) { cSum += fn(m); }
      }
      res[k] = cnt > 0 ? (cSum - bSum) / cnt : 0;
    }
    return res;
  };

  const runBootstrapFor = (blocks) => {
    const byStratum = new Map();
    for (const blk of blocks) {
      const sk = `${blk.mode}:${blk.stage}`;
      if (!byStratum.has(sk)) byStratum.set(sk, []);
      byStratum.get(sk).push(blk);
    }
    const strata = [...byStratum.values()];
    const inferenceSupported = strata.every(st=>st.length>=2);
    const obs = evalSet(blocks);
    const dists = Object.fromEntries(Object.keys(metricExtractors).map((k) => [k, []]));
    const rng = mulberry32(seed);
    for (let it = 0; it < iterations; it++) {
      const sample = [];
      for (const st of strata) {
        for (let j = 0; j < st.length; j++) sample.push(st[Math.floor(rng() * st.length)]);
      }
      const r = evalSet(sample);
      for (const k of Object.keys(metricExtractors)) dists[k].push(r[k]);
    }
    const out = {};
    const regressions = [];
    const badIfNegative = new Set(['maxProgressDelta', 'combinedProgressDelta', 'koRateDelta']);
    const badIfPositive = new Set([
      'zeroProgressRateDelta',
      'nonCombatDeathsDelta',
      'msPerTickDelta',
      'stallRateDelta',
      'nonFocusClumpRateDelta',
      'timerSwitchShareDelta',
    ]);
    for (const k of Object.keys(metricExtractors)) {
      const s = [...dists[k]].sort((a, b) => a - b);
      const ciLow = inferenceSupported ? round4(quantile(s, 0.025)) : null;
      const ciHigh = inferenceSupported ? round4(quantile(s, 0.975)) : null;
      const mVal = round4(obs[k]);
      out[k] = { mean: mVal, ciLow, ciHigh };
      const isNegReg = badIfNegative.has(k) && mVal < 0;
      const isPosReg = badIfPositive.has(k) && mVal > 0;
      if (isNegReg || isPosReg) {
        const significant = inferenceSupported && (isNegReg ? ciHigh < 0 : ciLow > 0);
        regressions.push({ metric: k, delta: mVal, ciLow, ciHigh, significant });
      }
    }
    return { pairedBlocks: blocks.length, bothTraced, inferenceSupported, metrics: out, regressions };
  };

  const overall = runBootstrapFor(paired);
  const byMode = {};
  for (const mode of ALL_RANKED_MODES) {
    const sub = paired.filter((p) => p.mode === mode);
    if (sub.length) byMode[mode] = runBootstrapFor(sub);
  }
  return { overall, byMode };
}

function writeOut(outPath, payload, matchesForCsv = null) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`);
  if (matchesForCsv) {
    const csvPath = outPath.replace(/\.json$/i, '') + '.csv';
    fs.writeFileSync(csvPath, formatMatchesCsv(matchesForCsv));
  }
}

if (!isMainThread) {
  const { repo, trace } = workerData;
  const { f, HeadlessPaint, stageCache } = await bootEngine(repo);
  const runner = trace ? runMatchTraced : runMatchCore;
  parentPort.postMessage({ type: 'ready' });
  parentPort.on('message', async (msg) => {
    if (msg?.type === 'done') process.exit(0);
    else if (msg?.type === 'task') {
      const result = await runner(f, HeadlessPaint, stageCache, msg.task);
      parentPort.postMessage({ type: 'result', result });
    }
  });
} else if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  if (opts.action === 'merge') {
    const csvFor=p=>p.replace(/\.json$/i,'')+'.csv';
    const aliases=(a,b)=>{
      if(path.resolve(a)===path.resolve(b))return true;
      if(!fs.existsSync(a)||!fs.existsSync(b))return false;
      const sa=fs.statSync(a,{bigint:true}),sb=fs.statSync(b,{bigint:true});
      return fs.realpathSync(a)===fs.realpathSync(b)||(sa.dev===sb.dev&&sa.ino===sb.ino);
    };
    for(const input of opts.mergeFiles) for(const out of [opts.out,csvFor(opts.out)]) for(const src of [input,csvFor(input)]) {
      assert.ok(!aliases(out,src),'merge output must not overwrite input JSON/CSV receipts');
    }
    const allMatches = [];
    const metas = [];
    const seenIds = new Set();
    for (const file of opts.mergeFiles) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      metas.push(raw.meta || { source: file });
      if (Array.isArray(raw.matches)) {
        for (const m of raw.matches) {
          assert.ok(m?.id && !seenIds.has(m.id), `--merge duplicate or missing match id: ${m?.id} (in ${file})`);
          seenIds.add(m.id);
          const measurement=m.measurement ?? (typeof raw.meta?.trace==='boolean' && Number.isInteger(raw.meta?.workers) ? {trace:raw.meta.trace,workers:raw.meta.workers} : null);
          allMatches.push({...m,measurement});
        }
      }
    }
    const payload = {
      schema: 1,
      meta: { mergedFrom: opts.mergeFiles, sourceMetas: metas, matchCount: allMatches.length, timestampUtc: new Date().toISOString() },
      summary: buildSummary(allMatches),
      matches: allMatches,
    };
    writeOut(opts.out, payload, allMatches);
    console.error(`[merge] ${allMatches.length} matches -> ${opts.out}`);
    process.exit(0);
  }

  if (opts.action === 'compare') {
    const base = JSON.parse(fs.readFileSync(opts.basePath, 'utf8'));
    const cand = JSON.parse(fs.readFileSync(opts.candPath, 'utf8'));
    const warnings = [];
    const bDur = base.meta?.durationSec;
    const cDur = cand.meta?.durationSec;
    if (Number.isFinite(bDur) && Number.isFinite(cDur) && bDur !== cDur) {
      throw new Error(`--compare durationSec mismatch: base=${bDur}s vs cand=${cDur}s`);
    }
    const bTrace = base.meta?.trace;
    const cTrace = cand.meta?.trace;
    if (typeof bTrace === 'boolean' && typeof cTrace === 'boolean' && bTrace !== cTrace) {
      const w = `trace mismatch: base.trace=${bTrace} vs cand.trace=${cTrace} (CPU timings may not be directly comparable)`;
      warnings.push(w);
      console.warn(`[compare] WARNING: ${w}`);
    }
    const matchesWithConditions=payload=>(payload.matches||[]).map(m=>({...m,measurement:m.measurement??(typeof payload.meta?.trace==='boolean'&&Number.isInteger(payload.meta?.workers)?{trace:payload.meta.trace,workers:payload.meta.workers}:null)}));
    const bMatches=matchesWithConditions(base),cMatches=matchesWithConditions(cand);
    const cById=new Map(cMatches.map(m=>[m.id,m]));
    const conditionKey=m=>typeof m?.measurement?.trace==='boolean'&&Number.isInteger(m?.measurement?.workers)?JSON.stringify([m.measurement.trace,m.measurement.workers]):null;
    const performanceComparable=bMatches.length>0 && bMatches.every(b=>conditionKey(b)!==null && conditionKey(b)===conditionKey(cById.get(b.id)));
    if(!performanceComparable)warnings.push('CPU timing comparison omitted: per-match trace/worker conditions are missing or mismatched');
    const cmp = comparePairedBootstrap(bMatches,cMatches,{performanceComparable});
    const payload = { schema: 1, base: opts.basePath, cand: opts.candPath, warnings, comparison: cmp };
    if (opts.out) {
      const realOut = fs.existsSync(opts.out) ? fs.realpathSync(opts.out) : path.resolve(opts.out);
      const outStat = fs.existsSync(opts.out) ? fs.statSync(opts.out, { bigint: true }) : null;
      for (const input of [opts.basePath, opts.candPath]) {
        const inputStat = fs.statSync(input, { bigint: true });
        assert.ok(!outStat || outStat.dev !== inputStat.dev || outStat.ino !== inputStat.ino,
          'comparison output must not overwrite an input receipt (including hard links)');
        assert.notEqual(realOut, fs.realpathSync(input), 'comparison output must not overwrite an input receipt');
        assert.notEqual(path.resolve(opts.out), path.resolve(input), 'comparison output must not overwrite an input receipt');
      }
      writeOut(opts.out, payload, null);
    }
    console.log(JSON.stringify(payload, null, 2));
    process.exit(0);
  }

  const t0 = performance.now();
  const tasks = buildRankedTacticsSchedule(opts);
  const matches = await runWorkerPool(opts.repo, tasks, opts.workers, opts.trace);
  const totalWallSec = round2((performance.now() - t0) / 1000);
  const payload = {
    schema: 1,
    meta: {
      command: process.argv.join(' '),
      ...sourceIdentity(opts.repo),
      modes: opts.modes,
      stages: opts.stages,
      split: opts.split,
      matchesPerMode: opts.matchesPerMode,
      compMode: opts.compMode,
      difficulty: opts.difficulty,
      durationSec: opts.durationSec,
      workers: effectiveWorkerCount(opts.workers, tasks.length),
      requestedWorkers: opts.workers,
      trace: opts.trace,
      totalWallSec,
      timestampUtc: new Date().toISOString(),
    },
    summary: buildSummary(matches),
    matches,
  };
  writeOut(opts.out, payload, matches);
  console.error(`[ranked-tactics] ${matches.length} matches in ${totalWallSec}s -> ${opts.out}`);
}
