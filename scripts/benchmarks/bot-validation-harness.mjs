#!/usr/bin/env node
// Unified headless 4v4 bot validation & ABBA CPU benchmark harness.
// Does not modify product AI or source-fixture.mjs.
import { webcrypto } from 'node:crypto';
export function ensureWebCrypto() {
  if (!globalThis.crypto) globalThis.crypto = webcrypto;
  return globalThis.crypto;
}
ensureWebCrypto();

import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { parseArgs as parseCliArgs } from 'node:util';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { opportunityArm } from './lib/bot-opportunity-experiment.mjs';
const EXPERIMENT_ARM = opportunityArm(process.env.INKWAVE_OPPORTUNITY_ARM);
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { readNativePrebuiltStage, nativePrebuiltAdmission, loadNativeAdmission, loadNativeRuleStatus } from './lib/native-prebuilt-stage.mjs';

const __filename = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const STEP = 1 / 60;
const CAMERA_HEIGHT = 24;
const MIDPOINT_TICKS_45S = 2700;
export const FALLBACK_LAYOUTS = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];

const seenActorsByFixture = new WeakMap();
const headlessPaintByFixture = new WeakMap();

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round2(n) { return Math.round(n * 100) / 100; }
function round4(n) { return Math.round(n * 10000) / 10000; }

function quantile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

function summarizeTimings(values) {
  if (!values.length) return { count: 0, mean: 0, median: 0, p95: 0, min: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mid = sorted.length % 2 === 1
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return {
    count: sorted.length,
    mean: round4(sum / sorted.length),
    median: round4(mid),
    p95: round4(quantile(sorted, 0.95)),
    min: round4(sorted[0]),
    max: round4(sorted[sorted.length - 1]),
  };
}

export function printHelp() {
  console.log(`Usage: node scripts/benchmarks/bot-validation-harness.mjs [options]

Options:
  --mode <sweep|abba-cpu>        Execution mode (default: sweep)
  --cohort <weak17|catalog|ranked>  Weapon/mode cohort (default: weak17)
  --split <dev|holdout>          Cohort split (default: dev)
  --holdout-namespace <name>     Custom unused holdout seed namespace (requires --split holdout)
  --appearances <2|4|8|16|32|64|128> Target appearances per weapon (2,4 for catalog only; default: 8)
  --ranked-pairs <n>             Paired blocks per Ranked mode (1..128, default: 5; target: 32)
  --modes <csv>                  Ranked mode subset (zones,tower,rainmaker,clams)
  --stages <csv>                 Ranked stage subset (tidewater,kelpline,halyard,cargo,scorch)
  --pairing <mixed|symmetric>    Team pairing strategy (default: mixed)
  --seconds <n>                  Match duration in seconds (default: 90)
  --zones-seconds <n>            Zones duration in seconds (default: --seconds)
  --workers <n>                  Worker threads for sweep (default: min(2, availableParallelism))
  --trace                        Enable opt-in tracing (sweep only, never mixed with untrace)
  --smoke                        Run minimal 2-match check (1 Turf + 1 Zones)
  --repo <path>                  Repository checkout path (default: cwd)
  --repo-a <path>                Baseline checkout for --mode abba-cpu
  --repo-b <path>                Candidate checkout for --mode abba-cpu
  --abba-rounds <n>              Number of A-B-B-A quartets (default: 1)
  --out-json <path>              Output JSON path
  --out-csv <path>               Output raw CSV path
  -h, --help                     Show this help
`);
}

export function parseArgs(args = process.argv.slice(2)) {
  const defaultWorkers = String(Math.min(2, os.availableParallelism()));
  const { values } = parseCliArgs({
    args,
    options: {
      mode: { type: 'string', default: 'sweep' },
      cohort: { type: 'string', default: 'weak17' },
      split: { type: 'string', default: 'dev' },
      'holdout-namespace': { type: 'string', default: '' },
      appearances: { type: 'string', default: '8' },
      'ranked-pairs': { type: 'string', default: '5' },
      modes: { type: 'string', default: '' },
      stages: { type: 'string', default: '' },
      pairing: { type: 'string', default: 'mixed' },
      seconds: { type: 'string', default: '90' },
      'zones-seconds': { type: 'string', default: '' },
      workers: { type: 'string', default: defaultWorkers },
      trace: { type: 'boolean', default: false },
      smoke: { type: 'boolean', default: false },
      repo: { type: 'string', default: '' },
      'repo-a': { type: 'string', default: '' },
      'repo-b': { type: 'string', default: '' },
      'abba-rounds': { type: 'string', default: '1' },
      'out-json': { type: 'string', default: path.join(os.tmpdir(), 'inkwave-bot-validation.json') },
      'out-csv': { type: 'string', default: '' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) return { help: true };

  assert.ok(['sweep', 'abba-cpu'].includes(values.mode), `unknown mode: ${values.mode}`);
  assert.ok(['weak17', 'catalog', 'ranked'].includes(values.cohort), `unknown cohort: ${values.cohort}`);
  assert.ok(['dev', 'holdout'].includes(values.split), `unknown split: ${values.split}`);
  const appearances = Number(values.appearances);
  const allowedAppearances = values.cohort === 'catalog' ? [2, 4, 8, 16, 32, 64, 128] : [8, 16, 32, 64, 128];
  assert.ok(allowedAppearances.includes(appearances), `appearances must be one of ${allowedAppearances.join(',')} (got ${values.appearances})`);
  const rankedPairs = Number(values['ranked-pairs']);
  assert.ok(Number.isSafeInteger(rankedPairs) && rankedPairs >= 1 && rankedPairs <= 128, `ranked-pairs must be an integer 1..128 (got ${values['ranked-pairs']})`);
  const rawHoldoutNs = values['holdout-namespace'];
  if (rawHoldoutNs !== '') {
    assert.equal(values.split, 'holdout', '--holdout-namespace requires --split holdout');
    assert.ok(rawHoldoutNs.trim().length > 0 && rawHoldoutNs.trim() === rawHoldoutNs && rawHoldoutNs !== 'dev',
      `invalid --holdout-namespace: "${rawHoldoutNs}"`);
  }
  let modes = null;
  if (values.modes !== '') {
    modes = values.modes.split(',').map((s) => s.trim()).filter(Boolean);
    assert.ok(modes.length > 0, '--modes must specify at least one ranked mode');
    assert.equal(new Set(modes).size, modes.length, `duplicate entries in --modes: ${values.modes}`);
    for (const m of modes) assert.ok(['zones', 'tower', 'rainmaker', 'clams'].includes(m), `unknown ranked mode: ${m}`);
  }
  let stages = null;
  if (values.stages !== '') {
    stages = values.stages.split(',').map((s) => s.trim()).filter(Boolean);
    assert.ok(stages.length > 0, '--stages must specify at least one stage');
    assert.equal(new Set(stages).size, stages.length, `duplicate entries in --stages: ${values.stages}`);
  }
  assert.ok(['mixed', 'symmetric'].includes(values.pairing), `unknown pairing: ${values.pairing}`);

  const seconds = Number(values.seconds);
  const zonesSeconds = values['zones-seconds'] ? Number(values['zones-seconds']) : seconds;
  for (const duration of [seconds, zonesSeconds]) {
    assert.ok(Number.isFinite(duration) && duration >= 1 / 60 && duration <= 600, 'duration must be between 1/60 and 600 seconds');
  }

  let workers = Number(values.workers);
  assert.ok(Number.isSafeInteger(workers) && workers >= 1 && workers <= 16, 'workers must be an integer from 1 to 16');

  const abbaRounds = Number(values['abba-rounds']);
  assert.ok(Number.isSafeInteger(abbaRounds) && abbaRounds >= 1 && abbaRounds <= 20, 'abba-rounds must be 1..20');

  let trace = Boolean(values.trace);
  if (values.mode === 'abba-cpu') {
    workers = 1;
    trace = false;
  }

  const explicitRepo = values.repo ? path.resolve(values.repo) : '';
  const repoA = values['repo-a'] ? path.resolve(values['repo-a']) : (explicitRepo || path.resolve(process.cwd()));
  const repoB = values['repo-b'] ? path.resolve(values['repo-b']) : (explicitRepo || path.resolve(process.cwd()));
  const effectiveRepo = explicitRepo || (values.mode === 'abba-cpu' ? repoA : path.resolve(process.cwd()));

  return {
    help: false,
    mode: values.mode,
    cohort: values.cohort,
    split: values.split,
    holdoutNamespace: values['holdout-namespace'] || null,
    appearances,
    rankedPairs,
    modes,
    stages,
    pairing: values.pairing,
    seconds,
    zonesSeconds,
    workers,
    trace,
    smoke: Boolean(values.smoke),
    repo: effectiveRepo,
    repoA,
    repoB,
    abbaRounds,
    outJson: path.resolve(values['out-json']),
    outCsv: values['out-csv'] ? path.resolve(values['out-csv']) : '',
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

// Workers must not read from the caller's mutable checkout. A clean input
// is materialized at its pinned commit; a dirty input remains diagnostic-only
// and is copied byte-for-byte, including untracked non-ignored files.
// A skip-smudge worktree holds LFS pointers. Fill in only the requested native
// stages and the texture packs they list, from the local LFS store (no network).
const LFS_POINTER = 'version https://git-lfs';
function materializeNativeStages(checkout, ids) {
  const lfsCheckout = (paths) => {
    if (!paths.length) return;
    const result = spawnSync('git', ['-C', checkout, 'lfs', 'checkout', '--', ...paths], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (result.status !== 0) throw new Error('Cannot fill native stages from the local LFS store: ' + (result.stderr || result.error || 'git lfs checkout failed'));
  };
  lfsCheckout(ids.map((id) => `native-prebuilt/${id}`));
  const packs = new Set();
  for (const id of ids) {
    const file = path.join(checkout, 'native-prebuilt', id, 'stage.json');
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (text.startsWith(LFS_POINTER)) continue;
    for (const pack of JSON.parse(text).manifest?.prebuiltTexturePacks || []) packs.add(`native-prebuilt/${pack.file}`);
  }
  lfsCheckout([...packs].sort());
}

export function createSourceSnapshot(repo, { nativeStages = [] } = {}) {
  repo = fs.realpathSync(repo);
  const identity = sourceIdentity(repo);
  if (!identity.gitSha || identity.gitDirty === null) {
    throw new Error('Benchmark source must be a readable Git checkout: ' + repo);
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'inkwave-bench-source-'));
  const checkout = path.join(temp, 'source');
  let worktree = false;
  const git = (args, encoding = 'utf8', env = process.env) => {
    const result = spawnSync('git', ['-C', repo, ...args], { encoding, env, maxBuffer: 64 * 1024 * 1024 });
    if (result.status !== 0) throw new Error('Cannot snapshot benchmark source: ' + (result.stderr?.toString() || result.error || args.join(' ')));
    return result.stdout;
  };
  const cleanup = () => {
    if (worktree) {
      const result = spawnSync('git', ['-C', repo, 'worktree', 'remove', '--force', checkout], { encoding: 'utf8' });
      if (result.status !== 0) throw new Error('Cannot remove benchmark snapshot: ' + checkout + ': ' + result.stderr);
    }
    fs.rmSync(temp, { recursive: true, force: true });
  };
  try {
    if (identity.gitDirty === false) {
      // Headless fixture only needs tracked source, not native-prebuilt LFS payloads.
      git(['worktree', 'add', '--detach', '--quiet', checkout, identity.gitSha], 'utf8',
        { ...process.env, GIT_LFS_SKIP_SMUDGE: '1' });
      worktree = true;
      if (nativeStages.length) materializeNativeStages(checkout, nativeStages);
      const pinned = sourceIdentity(checkout);
      assert.equal(pinned.gitSha, identity.gitSha);
      assert.equal(pinned.gitDirty, false, 'pinned source checkout is not clean');
      // Do not let gitlinks or symbolic links refer to mutable external data.
      const index = git(['ls-tree', '-r', identity.gitSha]);
      if (/^(?:120000|160000) /m.test(index)) throw new Error('Benchmark snapshots require self-contained tracked files (no symlinks or gitlinks)');
    } else {
      fs.mkdirSync(checkout);
      const files = [...new Set(git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean))].sort();
      const hash = createHash('sha256');
      for (const file of files) {
        const src = path.resolve(repo, file);
        const dst = path.resolve(checkout, file);
        if (!src.startsWith(repo + path.sep) || !dst.startsWith(checkout + path.sep)) throw new Error('Invalid snapshot file: ' + file);
        let stat;
        try { stat = fs.lstatSync(src); } catch (err) {
          if (err.code === 'ENOENT') continue; // tracked deletion
          throw err;
        }
        if (!stat.isFile() || fs.realpathSync(src) !== src) throw new Error('Unsupported snapshot file: ' + file);
        const bytes = fs.readFileSync(src);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.writeFileSync(dst, bytes);
        hash.update(JSON.stringify([file, bytes.length]));
        hash.update(bytes);
      }
      identity.snapshotSha256 = hash.digest('hex');
    }
    return { repo: checkout, identity, cleanup };
  } catch (err) {
    let cleanupErrors = [];
    try { cleanup(); } catch (cleanupError) { cleanupErrors = [cleanupError]; }
    throwBenchmarkFailures(true, err, cleanupErrors);
  }
}

// Keep the primary failure and every cleanup error visible to callers.
export function throwBenchmarkFailures(primaryFailed, primaryError, cleanupErrors) {
  const errors = primaryFailed ? [primaryError, ...cleanupErrors] : cleanupErrors;
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors,
    primaryFailed ? 'Benchmark failed and cleanup also failed' : 'Benchmark cleanup failed',
    primaryFailed ? { cause: primaryError } : undefined);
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
  for (const team of [0, 1]) {
    assert.equal(actors.filter((a) => a.team === team).length, 4, `${label} team must contain four entries: ${team}`);
  }
}

export async function bootEngine(repoRoot) {
  ensureWebCrypto();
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
      export { NativeLevel, NativePhysics } from './patches/native-stages/runtime/engine.mjs';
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

  seenActorsByFixture.set(f, new WeakSet());
  headlessPaintByFixture.set(f, HeadlessPaint);
  f.repoRoot = repoRoot;
  f.nativeAdmission = await loadNativeAdmission(repoRoot);
  return { f, HeadlessPaint, stageCache: new Map() };
}

// Original-source stages from native-prebuilt/ (Git LFS) are named "native:<id>".
export const NATIVE_STAGE_PREFIX = 'native:';

/**
 * Drops ranked (native stage, mode) pairs the stage configuration marks
 * unsupported (hagglefish has no Tower), whole side-swapped blocks at a time, so
 * a default four-rule schedule does not abort on a refused match. A mode the
 * caller asked for explicitly is an input error instead.
 */
export function excludeUnsupportedNativeRules(tasks, ruleStatus, { explicitModes = false } = {}) {
  const excluded = [];
  if (typeof ruleStatus !== 'function') return { tasks, excluded };
  const seen = new Set();
  const kept = tasks.filter((t) => {
    if (typeof t.stage !== 'string' || !t.stage.startsWith(NATIVE_STAGE_PREFIX)) return true;
    const status = ruleStatus(t.stage.slice(NATIVE_STAGE_PREFIX.length), t.mode);
    if (status?.supported !== false) return true;
    const key = `${t.stage}/${t.mode}`;
    if (!seen.has(key)) { seen.add(key); excluded.push({ stage: t.stage, mode: t.mode, status: status.status || null }); }
    return false;
  });
  if (excluded.length && explicitModes) {
    throw new Error(`unsupported native rule: ${excluded.map((e) => `${e.stage} ${e.mode} (${e.status})`).join(', ')}`);
  }
  return { tasks: kept, excluded };
}

function getOrBuildStage(f, stageCache, stageId) {
  if (String(stageId).startsWith(NATIVE_STAGE_PREFIX)) return getOrBuildNativeStage(f, stageCache, stageId);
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

function getOrBuildNativeStage(f, stageCache, stageId) {
  let cached = stageCache.get(stageId);
  let stageCold = false;
  let stageBuildMs = 0;
  if (!cached) {
    stageCold = true;
    const t0 = performance.now();
    const repo = f.repoRoot || process.cwd(), id = stageId.slice(NATIVE_STAGE_PREFIX.length);
    const data = readNativePrebuiltStage(repo, id);
    // A stale record (older converter) still measures, but the live game converts
    // the source in the browser instead, so say so once per stage and worker.
    const admission = nativePrebuiltAdmission(repo, id, f.nativeAdmission ?? null);
    if (admission !== 'admitted') {
      process.stderr.write(`[native] ${id}: prebuilt record is ${admission} for the current converter; `
        + 'the game converts this stage in the browser, so measured geometry may differ\n');
    }
    const level = new f.NativeLevel(data);
    const physics = new f.NativePhysics(level);
    const nav = new f.NavGraph(level, physics);
    stageBuildMs = performance.now() - t0;
    cached = { level, physics, nav, prebuiltAdmission: admission };
    stageCache.set(stageId, cached);
  }
  return { ...cached, stageCold, stageBuildMs };
}

// Native stages use the game's low-quality native paint layout (native-world.mjs:
// 2048 atlas, density 18, 0.25 m cells); built-in stages keep the bench layout.
function headlessPaintOptions(level) {
  return level?.native ? { atlasSize: 2048, maxDensity: 18, cell: 0.25 } : { atlasSize: 1024, cell: 0.5 };
}

function getHeadlessPaintClass(f) {
  let cls = headlessPaintByFixture.get(f);
  if (!cls) {
    cls = class HeadlessPaint extends f.PaintSystem {
      _initGPU() {
        this.quads = 0;
        this.dryMesh = { visible: false };
        this._dryU = { uDry: { value: 0 } };
      }
      _pushQuad() {}
      _drawQuads() { this.quads = 0; }
    };
    headlessPaintByFixture.set(f, cls);
  }
  return cls;
}

function getSeenActors(f) {
  let seen = seenActorsByFixture.get(f);
  if (!seen) {
    seen = new WeakSet();
    seenActorsByFixture.set(f, seen);
  }
  return seen;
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
  // Always recreate Projectiles against the fresh G.scene to prevent stale scene leaks.
  G.projectiles = new f.Projectiles(G.scene);
  G.projectiles.clear();
  G.paint = paintInstance;

  let ranked = null;
  let rankedWorld = null;
  let rankedEffects = null;
  const isRanked = ['zones', 'tower', 'rainmaker', 'clams'].includes(task.mode);
  if (isRanked) {
    // Native stages read the rule from G.match (the game assigns it before building
    // the stage): give it this task's mode so an unsupported Tower is refused
    // instead of inheriting the previous match's mode.
    if (level.native) G.match = { mode: task.mode };
    const stage = f.createRankedStage(G, task.mode);
    ranked = new f.RankedEngine(task.mode, stage);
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
        if (typeof f.Match?.prototype?.playRankedEvents === 'function') {
          f.Match.prototype.playRankedEvents.call(match, events, false);
          return;
        }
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
    rankedWorld = new f.RankedWorld({ G, THREE, Physics: f.Physics, Hit: f.Hit }, match, stage);
    rankedEffects = f.createRankedEffects({ ...f.installedRuntime, G, THREE, Hit: f.Hit, emit: f.emit }, match);
    match.rankedWorld = rankedWorld;
    match.rankedEffects = rankedEffects;
    G.match = match;
  } else {
    G.match = {
      mode: 'turf',
      opts: {},
      state: 'playing',
      duration: task.durationSec,
      time: task.durationSec,
      actors: G.actors,
      ranked: null,
      playing: () => G.match.state === 'playing',
      canRespawn: () => G.match.state === 'playing',
    };
  }

  const seenActors = getSeenActors(f);
  const bots = [];
  const lineups = [task.team0, task.team1];
  for (let team = 0; team < 2; team++) {
    const pad = level.spawnPads[team];
    for (let slot = 0; slot < 4; slot++) {
      const weaponId = lineups[team][slot];
      const a = f.make(weaponId);
      assert.ok(!seenActors.has(a), 'fixture.make reused an actor');
      seenActors.add(a);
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
      // Match start places actors at the deck height (match.js). On original-source
      // stages a top-down ground probe can land on a roof above the deck instead.
      const sy = level.native ? NaN : level.groundHeight?.(sx, sz);
      a.spawnAt(new THREE.Vector3(sx, Number.isFinite(sy) ? sy : py, sz), team === 0 ? 0 : Math.PI);
      a.invuln = 0;
      a.kidT = 5;
      if (a.character) {
        a.character.actor = a;
        a.character.update = () => {};
        a.character.getMuzzle = (out) =>
          out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
      }
      const b = new f.BotBrain(a, 'normal');
      if (team === 0 && EXPERIMENT_ARM !== 'base') b._opportunityArm = EXPERIMENT_ARM;
      a.bot = b;
      const family = a.weapon?.catalogRecord?.family || a.weapon?.family || a.weapon?.kind || 'shooter';
      bots.push({ a, b, team, slot, weaponId, name: a.weapon?.name || weaponId, family });
    }
  }

  const checkRoster = () => {
    assert.equal(bots.length, 8, 'bench must simulate eight bots');
    assertRoster(G.actors, (a) => a.nid);
    assert.ok(bots.every((b) => G.actors.includes(b.a)), 'all measured actors are registered');
  };
  checkRoster();

  return { bots, lineups, ranked, rankedWorld, rankedEffects, checkRoster };
}

function buildBotResults(bots, aliveTicks, totalTicks, traceActors = null) {
  return bots.map(({ a, team, slot, weaponId, name, family }, idx) => {
    const turf = a.stats?.turf;
    assert.ok(Number.isFinite(turf) && turf >= 0, 'missing or invalid engine paint credit');
    const tr = Array.isArray(traceActors) ? traceActors[idx] : null;
    const row = {
      weaponId,
      name,
      family,
      team,
      slot,
      engineStatsTurf: round2(turf),
      splats: Number(a.stats?.splats || 0),
      deaths: Number(a.stats?.deaths || 0),
      specials: Number(a.stats?.specials || 0),
      aliveTicks: aliveTicks[idx],
      totalTicks,
    };
    if (tr) {
      if (Number.isFinite(tr.timeBudgetTicks?.effectiveUptimeTicks)) {
        row.effectiveUptimeTicks = tr.timeBudgetTicks.effectiveUptimeTicks;
      } else if (Number.isFinite(tr.effectiveUptimeTicks)) {
        row.effectiveUptimeTicks = tr.effectiveUptimeTicks;
      }
      row.trace = tr;
    }
    return row;
  });
}

function computeWinnerTeam(mode, teamOwnedCells, ranked) {
  if (mode !== 'turf') return ranked?.winner === 0 || ranked?.winner === 1 ? ranked.winner : null;
  if (teamOwnedCells[0] > teamOwnedCells[1]) return 0;
  if (teamOwnedCells[1] > teamOwnedCells[0]) return 1;
  return -1;
}

// Zero-branch untrace simulation loop (no trace checks inside the tick loop).
export function applyActorSoftPush(G, PLAYER, softPushActor) {
  if (typeof softPushActor !== 'function' || !PLAYER || !G?.actors) return;
  const actors = G.actors;
  const r = PLAYER.radius * 1.7;
  const r2 = r * r;
  for (let i = 0; i < actors.length; i++) {
    for (let j = i + 1; j < actors.length; j++) {
      const a = actors[i];
      const b = actors[j];
      if (!a.alive || !b.alive) continue;
      if (a.remote && b.remote) continue;
      const dx = b.pos.x - a.pos.x;
      const dz = b.pos.z - a.pos.z;
      const dy = b.pos.y - a.pos.y;
      const d2 = dx * dx + dz * dz;
      if (d2 < r2 && Math.abs(dy) < 1.2) {
        const ka = a.remote ? 0 : (b.remote ? 1 : 0.5);
        const kb = b.remote ? 0 : (a.remote ? 1 : 0.5);
        const d = Math.sqrt(d2);
        const push = r - d;
        const nx = d > 1e-4 ? dx / d : 1;
        const nz = d > 1e-4 ? dz / d : 0;
        softPushActor(G.physics, PLAYER, a, -nx * push * ka, -nz * push * ka);
        softPushActor(G.physics, PLAYER, b, nx * push * kb, nz * push * kb);
      }
    }
  }
}

function computeTickDistribution(tickDurations, ticksRun) {
  if (!(ticksRun > 0)) return { tickMsMedian: 0, tickMsP95: 0 };
  const sorted = tickDurations.subarray(0, ticksRun).sort();
  const mid = ticksRun >> 1;
  const median = (ticksRun & 1) === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
  return {
    tickMsMedian: round4(median),
    tickMsP95: round4(quantile(sorted, 0.95)),
  };
}

export function runMatchCore(f, stageCache, task) {
  const { G, THREE } = f;
  const stageId = task.stageId ?? task.stage;
  const taskId = task.taskId ?? task.id;
  const HeadlessPaint = getHeadlessPaintClass(f);
  const { level, physics, nav, stageCold, stageBuildMs } = getOrBuildStage(f, stageCache, stageId);
  const paint = new HeadlessPaint(makeHeadlessRenderer(THREE), level, headlessPaintOptions(level));
  const { bots, lineups, ranked, rankedWorld, rankedEffects, checkRoster } = setupMatchContext(
    f, level, physics, nav, task, paint,
  );

  const ticks = Math.round(task.durationSec * 60);
  const aliveTicks = new Uint32Array(8);
  let ticksRun = 0;
  let rankedFrameChecked = false;
  let snapshot45s = null;

  let simWallMs = 0;
  let cpuDelta = { user: 0, system: 0 };
  let cpuTotalMs = 0;
  const tickDurations = new Float64Array(ticks);
  try {
    const cpu0 = process.cpuUsage();
    const tSim0 = performance.now();
    let prevTickMs = tSim0;

    for (let tick = 0; tick < ticks; tick++) {
      ticksRun = tick + 1;
      const curSec = tick * STEP;
      G.time = curSec;
      if (task.mode === 'turf') G.match.time = Math.max(0, task.durationSec - curSec);

      if (typeof f.beginActorMotionTick === 'function') f.beginActorMotionTick(G.actors);
      if (rankedWorld) rankedWorld.beforeActors(ranked, STEP);
      for (let i = 0; i < 8; i++) {
        bots[i].b._nativeTraversalHandled = false;
        bots[i].b.update(STEP);
        if (typeof f.stabilizeBotForm === 'function') {
          f.stabilizeBotForm(bots[i].a, STEP, !!bots[i].b._nativeTraversalHandled);
        }
      }
      for (let i = 0; i < 8; i++) bots[i].a.update(STEP);
      applyActorSoftPush(G, f.PLAYER, f.softPushActor);
      G.projectiles.update(STEP);

      if (ranked) {
        const frame = f.buildFrame(G.match, { ...f.installedRuntime, G, THREE });
        assertRoster(frame.actors, (row) => row.id, 'Ranked frame');
        rankedFrameChecked = true;
        ranked.frame = frame;
        ranked.update(STEP, frame);
        G.match.time = ranked.time;
        const events = ranked.events.splice(0);
        G.match.playRankedEvents(events);
        rankedWorld.update(ranked, STEP);
        rankedEffects.update(STEP);
      }

      // Production clock.mjs calls paint.advanceSimulation after advanceMatchInterval (projectiles + ranked).
      G.paint.advanceSimulation(STEP);

      for (let i = 0; i < 8; i++) {
        if (bots[i].a.alive) aliveTicks[i]++;
      }

      if (ticksRun === MIDPOINT_TICKS_45S) {
        snapshot45s = {
          ticksRun,
          teamOwnedCells: [0, 1].map((t) => Number(G.paint.counts?.[t] ?? 0)),
          ranked: ranked ? { winner: ranked.winner, counts: [...ranked.counts], penalties: [...ranked.penalties], time: ranked.time } : null,
          actors: buildBotResults(bots, aliveTicks, ticksRun),
          bots: buildBotResults(bots, aliveTicks, ticksRun),
        };
      }

      const tickNowMs = performance.now();
      tickDurations[tick] = tickNowMs - prevTickMs;
      prevTickMs = tickNowMs;

      if (ranked && ranked.winner !== null) break;
    }

    simWallMs = prevTickMs - tSim0;
    cpuDelta = process.cpuUsage(cpu0);
    cpuTotalMs = (cpuDelta.user + cpuDelta.system) / 1000;

    checkRoster();
  } finally {
    rankedWorld?.dispose?.();
    rankedEffects?.dispose?.();
  }

  const teamOwnedCells = [0, 1].map((t) => Number(G.paint.counts?.[t] ?? 0));
  const actorRows = buildBotResults(bots, aliveTicks, ticksRun);
  const msPerTick = round4(ticksRun > 0 ? simWallMs / ticksRun : 0);
  const { tickMsMedian, tickMsP95 } = computeTickDistribution(tickDurations, ticksRun);

  return {
    id: taskId,
    taskId,
    blockId: task.blockId ?? taskId,
    mode: task.mode,
    stage: stageId,
    stageId,
    seed: task.seed,
    flip: task.flip ?? 0,
    durationSec: task.durationSec,
    requestedSec: task.durationSec,
    ticksRun,
    stageCold,
    stageBuildMs: round4(stageBuildMs),
    simWallMs: round4(simWallMs),
    msPerTick,
    tickMsMean: msPerTick,
    tickMsMedian,
    tickMsP95,
    cpuAuxUserMs: round4(cpuDelta.user / 1000),
    cpuAuxSysMs: round4(cpuDelta.system / 1000),
    cpuAuxTotalMs: round4(cpuTotalMs),
    cpuAuxMsPerTick: round4(ticksRun > 0 ? cpuTotalMs / ticksRun : 0),
    rosterEntries: G.actors.length,
    uniqueActors: new Set(G.actors).size,
    teamSizes: [0, 1].map((t) => G.actors.filter((a) => a.team === t).length),
    rankedFrameChecked,
    teams: lineups.map((x) => [...x]),
    teamOwnedCells,
    winnerTeam: computeWinnerTeam(task.mode, teamOwnedCells, ranked),
    ranked: ranked ? { winner: ranked.winner, counts: [...ranked.counts], penalties: [...ranked.penalties], time: ranked.time } : null,
    actors: actorRows,
    bots: actorRows,
    snapshot45: snapshot45s,
    snapshot45s,
  };
}

// Opt-in traced simulation loop (isolated from runMatchCore).
export async function runMatchTraced(f, stageCache, task) {
  const { createTracingPaintClass, createBotMatchTracer } = await import('./lib/bot-trace.mjs');
  const { createBotMotionAudit } = await import('./lib/bot-motion-audit.mjs');
  const { G, THREE } = f;
  const stageId = task.stageId ?? task.stage;
  const taskId = task.taskId ?? task.id;
  const HeadlessPaint = getHeadlessPaintClass(f);
  const TracingPaint = createTracingPaintClass(HeadlessPaint);
  const { level, physics, nav, stageCold, stageBuildMs } = getOrBuildStage(f, stageCache, stageId);
  const paint = new TracingPaint(makeHeadlessRenderer(THREE), level, headlessPaintOptions(level));
  const { bots, lineups, ranked, rankedWorld, rankedEffects, checkRoster } = setupMatchContext(
    f, level, physics, nav, task, paint,
  );
  const tracer = createBotMatchTracer({
    actors: bots.map((x) => x.a),
    brains: bots.map((x) => x.b),
    G,
    onEvent: f.on,
    durationSec: task.durationSec,
    stepSec: STEP,
  });
  const motionAudit = createBotMotionAudit({ actors: bots.map((x) => x.a), brains: bots.map((x) => x.b), stepSec: STEP });
  if (typeof paint.setTracer === 'function') paint.setTracer(tracer);
  const detachTracer = typeof tracer.attach === 'function' ? tracer.attach() : null;

  const ticks = Math.round(task.durationSec * 60);
  const aliveTicks = new Uint32Array(8);
  let ticksRun = 0;
  let rankedFrameChecked = false;
  let snapshot45s = null;

  let simWallMs = 0;
  let traceSummary = null;
  const tickDurations = new Float64Array(ticks);
  try {
    const tSim0 = performance.now();
    let prevTickMs = tSim0;

    for (let tick = 0; tick < ticks; tick++) {
      ticksRun = tick + 1;
      const curSec = tick * STEP;
      G.time = curSec;
      if (task.mode === 'turf') G.match.time = Math.max(0, task.durationSec - curSec);

      if (typeof tracer.beforeTick === 'function') tracer.beforeTick(tick, curSec);

      if (typeof f.beginActorMotionTick === 'function') f.beginActorMotionTick(G.actors);
      if (rankedWorld) rankedWorld.beforeActors(ranked, STEP);
      for (let i = 0; i < 8; i++) {
        bots[i].b._nativeTraversalHandled = false;
        bots[i].b.update(STEP);
        if (typeof f.stabilizeBotForm === 'function') {
          f.stabilizeBotForm(bots[i].a, STEP, !!bots[i].b._nativeTraversalHandled);
        }
      }
      for (let i = 0; i < 8; i++) bots[i].a.update(STEP);
      applyActorSoftPush(G, f.PLAYER, f.softPushActor);
      G.projectiles.update(STEP);

      if (ranked) {
        const frame = f.buildFrame(G.match, { ...f.installedRuntime, G, THREE });
        assertRoster(frame.actors, (row) => row.id, 'Ranked frame');
        rankedFrameChecked = true;
        ranked.frame = frame;
        ranked.update(STEP, frame);
        G.match.time = ranked.time;
        const events = ranked.events.splice(0);
        G.match.playRankedEvents(events);
        rankedWorld.update(ranked, STEP);
        rankedEffects.update(STEP);
      }

      G.paint.advanceSimulation(STEP);

      for (let i = 0; i < 8; i++) {
        if (bots[i].a.alive) aliveTicks[i]++;
      }

      if (typeof tracer.afterTick === 'function') tracer.afterTick(tick, curSec);
      motionAudit.afterTick(tick);

      if (ticksRun === MIDPOINT_TICKS_45S) {
        snapshot45s = {
          ticksRun,
          teamOwnedCells: [0, 1].map((t) => Number(G.paint.counts?.[t] ?? 0)),
          ranked: ranked ? { winner: ranked.winner, counts: [...ranked.counts], penalties: [...ranked.penalties], time: ranked.time } : null,
          actors: buildBotResults(bots, aliveTicks, ticksRun),
          bots: buildBotResults(bots, aliveTicks, ticksRun),
        };
      }

      const tickNowMs = performance.now();
      tickDurations[tick] = tickNowMs - prevTickMs;
      prevTickMs = tickNowMs;

      if (ranked && ranked.winner !== null) break;
    }

    simWallMs = prevTickMs - tSim0;
    checkRoster();
  } finally {
    if (typeof detachTracer === 'function') detachTracer();
    if (typeof paint.setTracer === 'function') paint.setTracer(null);
    rankedWorld?.dispose?.();
    rankedEffects?.dispose?.();
    traceSummary = typeof tracer.finalize === 'function' ? tracer.finalize() : null;
  }
  const motionRows = motionAudit.finalize();
  const traceActors = traceSummary?.actors
    ? traceSummary.actors.map((row, i) => ({ ...row, motion: motionRows[i] }))
    : null;
  const teamOwnedCells = [0, 1].map((t) => Number(G.paint.counts?.[t] ?? 0));
  const actorRows = buildBotResults(bots, aliveTicks, ticksRun, traceActors);
  const msPerTick = round4(ticksRun > 0 ? simWallMs / ticksRun : 0);
  const { tickMsMedian, tickMsP95 } = computeTickDistribution(tickDurations, ticksRun);

  return {
    id: taskId,
    taskId,
    blockId: task.blockId ?? taskId,
    mode: task.mode,
    stage: stageId,
    stageId,
    seed: task.seed,
    flip: task.flip ?? 0,
    durationSec: task.durationSec,
    requestedSec: task.durationSec,
    ticksRun,
    stageCold,
    stageBuildMs: round4(stageBuildMs),
    simWallMs: round4(simWallMs),
    msPerTick,
    tickMsMean: msPerTick,
    tickMsMedian,
    tickMsP95,
    rosterEntries: G.actors.length,
    uniqueActors: new Set(G.actors).size,
    teamSizes: [0, 1].map((t) => G.actors.filter((a) => a.team === t).length),
    rankedFrameChecked,
    teams: lineups.map((x) => [...x]),
    teamOwnedCells,
    winnerTeam: computeWinnerTeam(task.mode, teamOwnedCells, ranked),
    ranked: ranked ? { winner: ranked.winner, counts: [...ranked.counts], penalties: [...ranked.penalties], time: ranked.time } : null,
    actors: actorRows,
    bots: actorRows,
    snapshot45: snapshot45s,
    snapshot45s,
    trace: traceSummary,
  };
}

async function readWeaponCatalog(repoRoot) {
  const catalogPath = path.join(repoRoot, 'patches/splatoon3/runtime/main-weapon-catalog-data.mjs');
  const { MAIN_WEAPON_CATALOG } = await import(pathToFileURL(catalogPath).href);
  const list = MAIN_WEAPON_CATALOG.records.map((r) => ({
    id: r.id,
    name: r.name || r.id,
    family: r.family || 'shooter',
  }));
  if (!list.some((w) => w.id === 'charger_scope')) {
    list.push({ id: 'charger_scope', name: 'Glint Charger Scope', family: 'charger' });
  }
  list.sort((a, b) => a.family.localeCompare(b.family) || a.id.localeCompare(b.id));
  return list;
}

function takeNextStageAwareTask(pending, preferredStageId) {
  if (!pending.length) return null;
  if (preferredStageId) {
    const idx = pending.findIndex((t) => (t.stageId ?? t.stage) === preferredStageId);
    if (idx >= 0) return pending.splice(idx, 1)[0];
  }
  return pending.shift();
}

function sanitizedWorkerEnv() {
  const env = { ...process.env };
  delete env.INKWAVE_BUILT_SITE;
  delete env.INKWAVE_BUILT_ROOT;
  delete env.INKWAVE_UPSTREAM_SOURCE;
  delete env.INKWAVE_DISABLE_FIXTURE_CACHES;
  return env;
}

async function runDynamicWorkerPool(repo, tasks, numWorkers, trace, { warmupStages = false } = {}) {
  const pending = [...tasks];
  const results = [];
  const workerCount = Math.min(numWorkers, tasks.length);
  const uniqueStages = warmupStages ? [...new Set(tasks.map((t) => t.stageId ?? t.stage))] : [];

  const outcomes = await Promise.allSettled(
    Array.from({ length: workerCount }, () => new Promise((resolve, reject) => {
      const w = new Worker(__filename, {
        workerData: { repo, trace, warmupStages: uniqueStages },
        execArgv: ['--experimental-vm-modules'],
        env: sanitizedWorkerEnv(),
      });
      let lastStageId = null;
      const dispatchNext = () => {
        const next = takeNextStageAwareTask(pending, lastStageId);
        if (next) {
          lastStageId = next.stageId ?? next.stage;
          w.postMessage({ type: 'task', task: next });
        } else {
          w.postMessage({ type: 'done' });
        }
      };
      w.on('message', (msg) => {
        if (msg?.type === 'ready') {
          dispatchNext();
        } else if (msg?.type === 'result') {
          results.push(msg.result);
          dispatchNext();
        }
      });
      w.on('error', reject);
      w.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Benchmark worker exited ${code}`))));
    })),
  );

  const failedWorker = outcomes.find((outcome) => outcome.status === 'rejected');
  if (failedWorker) throw failedWorker.reason;
  assert.deepEqual(
    results.map((x) => x.taskId ?? x.id).sort(),
    tasks.map((x) => x.taskId ?? x.id).sort(),
    'benchmark returned incomplete or duplicate tasks',
  );
  results.sort((a, b) => (a.taskId ?? a.id).localeCompare(b.taskId ?? b.id));
  return results;
}

async function runAbbaCpu(opts, tasks, snapshots) {
  // Always run ABBA with workers=1 and trace=false, isolating each leg in a fresh worker
  // so fixture/V8 caches never cross-contaminate repoA vs repoB.
  const order = [];
  for (let r = 0; r < opts.abbaRounds; r++) {
    order.push(
      { leg: `R${r + 1}_A1`, side: 'A', repo: opts.repoA },
      { leg: `R${r + 1}_B1`, side: 'B', repo: opts.repoB },
      { leg: `R${r + 1}_B2`, side: 'B', repo: opts.repoB },
      { leg: `R${r + 1}_A2`, side: 'A', repo: opts.repoA },
    );
  }

  const legResults = [];
  for (const entry of order) {
    const snapshot = snapshots.get(path.resolve(entry.repo));
    const matches = await runDynamicWorkerPool(snapshot.repo, tasks, 1, false, { warmupStages: true });
    const wallMsPerTick = matches.map((m) => m.msPerTick);
    const cpuAuxMsPerTick = matches.map((m) => m.cpuAuxMsPerTick);
    legResults.push({
      leg: entry.leg,
      side: entry.side,
      repo: entry.repo,
      ...snapshot.identity,
      totalMatches: matches.length,
      excludedColdStageMatches: 0,
      coldFallbackUsed: false,
      steadyWallMsPerTick: summarizeTimings(wallMsPerTick),
      steadyCpuAuxMsPerTick: summarizeTimings(cpuAuxMsPerTick),
      matches,
    });
  }

  const sideMatches = (side) => legResults.filter((l) => l.side === side).flatMap((l) => l.matches);
  const ticksWeightedMean = (arr, key) => {
    let wSum = 0;
    let tSum = 0;
    for (const m of arr) {
      const t = Number(m.ticksRun) || 0;
      const v = Number(m[key]);
      if (t > 0 && Number.isFinite(v)) { wSum += v * t; tSum += t; }
    }
    return tSum > 0 ? round4(wSum / tSum) : 0;
  };

  const matchesA = sideMatches('A');
  const matchesB = sideMatches('B');
  const summaryA = summarizeTimings(matchesA.map((m) => m.msPerTick));
  const summaryB = summarizeTimings(matchesB.map((m) => m.msPerTick));
  const cpuAuxA = summarizeTimings(matchesA.map((m) => m.cpuAuxMsPerTick));
  const cpuAuxB = summarizeTimings(matchesB.map((m) => m.cpuAuxMsPerTick));

  const weightedWallA = ticksWeightedMean(matchesA, 'msPerTick');
  const weightedWallB = ticksWeightedMean(matchesB, 'msPerTick');
  const weightedCpuA = ticksWeightedMean(matchesA, 'cpuAuxMsPerTick');
  const weightedCpuB = ticksWeightedMean(matchesB, 'cpuAuxMsPerTick');

  const modes = [...new Set(tasks.map((t) => t.mode))].sort();
  const byMode = {};
  for (const mode of modes) {
    const mA = matchesA.filter((m) => m.mode === mode);
    const mB = matchesB.filter((m) => m.mode === mode);
    const wA = ticksWeightedMean(mA, 'msPerTick');
    const wB = ticksWeightedMean(mB, 'msPerTick');
    const cA = ticksWeightedMean(mA, 'cpuAuxMsPerTick');
    const cB = ticksWeightedMean(mB, 'cpuAuxMsPerTick');
    byMode[mode] = {
      matchesPerSide: mA.length,
      wallMsPerTickA: wA,
      wallMsPerTickB: wB,
      deltaWallMsPerTick: round4(wB - wA),
      deltaWallPct: wA > 0 ? round2(((wB - wA) / wA) * 100) : null,
      cpuAuxMsPerTickA: cA,
      cpuAuxMsPerTickB: cB,
      deltaCpuAuxMsPerTick: round4(cB - cA),
      deltaCpuAuxPct: cA > 0 ? round2(((cB - cA) / cA) * 100) : null,
    };
  }

  return {
    protocol: 'ABBA (workers=1, trace=false, fresh VM and explicit stage warmup per match, zero modes dropped)',
    abbaRounds: opts.abbaRounds,
    repoA: { path: opts.repoA, ...snapshots.get(path.resolve(opts.repoA)).identity, wallMsPerTick: summaryA, cpuAuxMsPerTick: cpuAuxA, ticksWeightedWallMsPerTick: weightedWallA, ticksWeightedCpuAuxMsPerTick: weightedCpuA },
    repoB: { path: opts.repoB, ...snapshots.get(path.resolve(opts.repoB)).identity, wallMsPerTick: summaryB, cpuAuxMsPerTick: cpuAuxB, ticksWeightedWallMsPerTick: weightedWallB, ticksWeightedCpuAuxMsPerTick: weightedCpuB },
    deltaMsPerTick: round4(weightedWallB - weightedWallA),
    deltaPct: weightedWallA > 0 ? round2(((weightedWallB - weightedWallA) / weightedWallA) * 100) : null,
    deltaCpuAuxMsPerTick: round4(weightedCpuB - weightedCpuA),
    deltaCpuAuxPct: weightedCpuA > 0 ? round2(((weightedCpuB - weightedCpuA) / weightedCpuA) * 100) : null,
    byMode,
    legs: legResults,
  };
}

function computeHarnessBundleSha256() {
  const hash = createHash('sha256');
  const files = [
    __filename,
    path.join(path.dirname(__filename), 'lib/bot-validation-cohorts.mjs'),
    path.join(path.dirname(__filename), 'lib/bot-validation-stats.mjs'),
    path.join(path.dirname(__filename), 'lib/bot-trace.mjs'),
    path.join(path.dirname(__filename), 'lib/bot-motion-audit.mjs'),
    path.join(path.dirname(__filename), 'lib/native-prebuilt-stage.mjs'),
  ];
  for (const file of files) {
    if (fs.existsSync(file)) {
      hash.update(path.basename(file));
      hash.update(fs.readFileSync(file));
    }
  }
  return hash.digest('hex');
}

function buildMeta(opts, totalWallSec, seedNamespace = null, extra = {}) {
  return {
    command: process.argv.join(' '),
    ...extra.sourceIdentity,
    harnessSha256: createHash('sha256').update(fs.readFileSync(__filename)).digest('hex'),
    harnessBundleSha256: computeHarnessBundleSha256(),
    freshEnginePerMatch: true,
    nodeVersion: process.version,
    platform: `${process.platform}-${process.arch}`,
    cpuCount: os.cpus().length,
    totalMemMB: Math.round(os.totalmem() / 1048576),
    mode: opts.mode,
    opportunityArm: EXPERIMENT_ARM,
    opportunityTeam: 0,
    cohort: opts.cohort,
    scheduleVersion: extra.scheduleVersion ?? null,
    excludedNativeRules: extra.excludedNativeRules ?? [],
    split: opts.split,
    seedNamespace,
    appearances: opts.cohort === 'ranked' ? null : opts.appearances,
    rankedPairsPerMode: opts.cohort === 'ranked' ? opts.rankedPairs : null,
    modes: opts.cohort === 'ranked' ? (opts.modes || ['zones', 'tower', 'rainmaker', 'clams']) : null,
    stages: opts.cohort === 'ranked' ? (opts.stages || ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch']) : null,
    coverage: extra.coverage ?? null,
    pairing: opts.pairing,
    durationSec: opts.seconds,
    zonesDurationSec: opts.zonesSeconds,
    workers: opts.workers,
    trace: opts.trace,
    smoke: opts.smoke,
    totalWallSec,
    timestampUtc: new Date().toISOString(),
  };
}

export async function runBench(opts) {
  const snapshots = new Map();
  let result, primaryError, primaryFailed = false;
  try {
    const repos = opts.mode === 'abba-cpu' ? [opts.repo, opts.repoA, opts.repoB] : [opts.repo];
    const nativeStages = (opts.stages || []).filter((s) => String(s).startsWith(NATIVE_STAGE_PREFIX))
      .map((s) => s.slice(NATIVE_STAGE_PREFIX.length));
    for (const repo of repos) {
      const key = path.resolve(repo);
      if (!snapshots.has(key)) snapshots.set(key, createSourceSnapshot(key, { nativeStages }));
    }
    result = await runPinnedBench(opts, snapshots);
  } catch (err) {
    primaryFailed = true;
    primaryError = err;
  }
  const cleanupErrors = [];
  for (const snapshot of snapshots.values()) {
    try { snapshot.cleanup(); } catch (err) { cleanupErrors.push(err); }
  }
  throwBenchmarkFailures(primaryFailed, primaryError, cleanupErrors);
  return result;
}

async function runPinnedBench(opts, snapshots) {
  const tAll = performance.now();
  const snapshot = snapshots.get(path.resolve(opts.repo));
  const cohortsMod = await import('./lib/bot-validation-cohorts.mjs');
  const statsMod = await import('./lib/bot-validation-stats.mjs');

  const weapons = await readWeaponCatalog(snapshot.repo);
  let tasks;
  let targetWeaponIds = null;
  let excludedNativeRules = [];
  const seedNamespace = cohortsMod.resolveNamespace(opts.split, opts.holdoutNamespace);
  if (opts.cohort === 'weak17') {
    tasks = cohortsMod.buildWeak17PairedSchedule({
      appearancesPerWeapon: opts.appearances,
      split: opts.split,
      durationSec: opts.seconds,
      pairingMode: opts.pairing,
      holdoutNamespace: opts.holdoutNamespace,
    });
    targetWeaponIds = cohortsMod.WEAK_17_2088_IDS;
  } else if (opts.cohort === 'catalog') {
    tasks = cohortsMod.buildCatalog66Schedule({
      catalogIds: weapons.map((w) => w.id),
      split: opts.split,
      durationSec: opts.seconds,
      rounds: Math.max(1, Math.round(opts.appearances / 2)),
      holdoutNamespace: opts.holdoutNamespace,
    });
  } else if (opts.cohort === 'ranked') {
    tasks = cohortsMod.buildRankedSchedule({
      split: opts.split,
      durationSec: opts.seconds,
      modes: opts.modes || ['zones', 'tower', 'rainmaker', 'clams'],
      stages: opts.stages || cohortsMod.FALLBACK_LAYOUTS,
      pairsPerMode: opts.rankedPairs,
      holdoutNamespace: opts.holdoutNamespace,
    }).map((t) => (t.mode === 'zones' && opts.zonesSeconds != null ? { ...t, durationSec: opts.zonesSeconds } : t));
    const filtered = excludeUnsupportedNativeRules(tasks, await loadNativeRuleStatus(snapshot.repo), { explicitModes: !!opts.modes });
    tasks = filtered.tasks;
    excludedNativeRules = filtered.excluded;
    for (const e of excludedNativeRules) process.stderr.write(`[native] ${e.stage}: ${e.mode} is unsupported (${e.status}); skipped\n`);
  } else {
    throw new Error(`Unsupported cohort: ${opts.cohort}`);
  }
  if (opts.smoke) {
    const turfSample = tasks.find((t) => t.mode === 'turf');
    const rankedTasks = cohortsMod.buildRankedSchedule({
      split: opts.split,
      durationSec: opts.zonesSeconds ?? opts.seconds,
      modes: ['zones'],
      pairsPerMode: 1,
      holdoutNamespace: opts.holdoutNamespace,
    });
    tasks = turfSample ? [turfSample, rankedTasks[0]].filter(Boolean)
      : tasks.filter((t, i, all) => all.findIndex((x) => x.mode === t.mode) === i);
  } else {
    cohortsMod.verifyScheduleIntegrity(tasks);
  }
  tasks = tasks.map((t) => ({ ...t, taskId: t.taskId ?? t.id, stageId: t.stageId ?? t.stage }));

  const scheduleMeta = {
    sourceIdentity: snapshot.identity,
    scheduleVersion: opts.cohort === 'ranked' ? cohortsMod.RANKED_SCHEDULE_VERSION : 1,
    excludedNativeRules,
    coverage: typeof cohortsMod.summarizeScheduleCoverage === 'function'
      ? cohortsMod.summarizeScheduleCoverage(tasks)
      : null,
  };

  let payload;
  if (opts.mode === 'abba-cpu') {
    const abba = await runAbbaCpu(opts, tasks, snapshots);
    const totalWallSec = round2((performance.now() - tAll) / 1000);
    payload = {
      schema: 1,
      meta: buildMeta(opts, totalWallSec, seedNamespace, scheduleMeta),
      abba,
    };
  } else {
    const matches = await runDynamicWorkerPool(snapshot.repo, tasks, opts.workers, opts.trace);
    const totalWallSec = round2((performance.now() - tAll) / 1000);
    const stats = typeof statsMod.aggregateRunMetrics === 'function'
      ? statsMod.aggregateRunMetrics(matches, { targetWeaponIds })
      : null;
    payload = {
      schema: 1,
      meta: buildMeta(opts, totalWallSec, seedNamespace, scheduleMeta),
      stats,
      matches,
    };
  }

  fs.mkdirSync(path.dirname(opts.outJson), { recursive: true });
  fs.writeFileSync(opts.outJson, `${JSON.stringify(payload, null, 2)}\n`);

  if (opts.outCsv && payload.stats && typeof statsMod.formatMetricsCsv === 'function') {
    fs.mkdirSync(path.dirname(opts.outCsv), { recursive: true });
    fs.writeFileSync(opts.outCsv, statsMod.formatMetricsCsv(payload.stats));
  }

  return payload;
}

if (!isMainThread) {
  const { repo, trace, warmupStages = [] } = workerData;
  // A worker is a scheduler slot, not a persistent game. Module/engine state
  // can survive even a different stage's first match (reproduced on identical
  // main 7a502bf9 with identical Rainmaker seeds). Recreate the VM per task
  // so results cannot depend on the previous task or dynamic worker order.
  const runner = trace ? runMatchTraced : runMatchCore;
  parentPort.postMessage({ type: 'ready' });
  parentPort.on('message', async (msg) => {
    if (msg?.type === 'done') {
      process.exit(0);
    } else if (msg?.type === 'task') {
      const { f, stageCache } = await bootEngine(repo);
      if (warmupStages.length) getOrBuildStage(f, stageCache, msg.task.stageId ?? msg.task.stage);
      const result = await runner(f, stageCache, msg.task);
      result.freshEnginePerMatch = true;
      parentPort.postMessage({ type: 'result', result });
    }
  });
} else if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }
  const payload = await runBench(opts);
  const count = payload.matches ? payload.matches.length : payload.abba?.legs?.length ?? 0;
  console.error(`[${opts.mode}:${opts.cohort}] ${count} runs in ${payload.meta.totalWallSec}s -> ${opts.outJson}`);
}
