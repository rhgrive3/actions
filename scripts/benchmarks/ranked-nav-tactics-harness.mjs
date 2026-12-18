#!/usr/bin/env node
// Independent 90s 4v4 Ranked Navigation & Tactics Telemetry Harness (Schema v2).
// Measures real production-composed headless matches across all 4 Ranked modes
// (zones, tower, rainmaker, clams) + turf regression, all 5 stages, paired seeds + side swap.
// Implements Phase 2 B1-B6 fixes, transit-only corridor entropy/concentration,
// 4-way wall-climb telemetry, stabilizeBotForm parity, and --no-detour-check for pure CPU ABBA.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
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
const ALL_STAGES = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
const ALL_RANKED_MODES = ['zones', 'tower', 'rainmaker', 'clams'];
const CORRIDOR_BANDS = 5;

// Workers load native gameplay files via source-fixture, which honors
// INKWAVE_UPSTREAM_SOURCE. An inherited override would redirect imports
// away from the --repo checkout while the receipt records --repo's Git
// identity. Strip fixture overrides (mirror bot-validation-harness).
export function sanitizedWorkerEnv() {
  const env = { ...process.env };
  delete env.INKWAVE_BUILT_SITE;
  delete env.INKWAVE_BUILT_ROOT;
  delete env.INKWAVE_UPSTREAM_SOURCE;
  delete env.INKWAVE_DISABLE_FIXTURE_CACHES;
  return env;
}

function ensureWebCrypto() {
  if (!globalThis.crypto && webcrypto) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  }
}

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

function deriveSplitSeed(split, mode, stageId, s, seedBase, idx) {
  if (!split || split === 'dev') {
    return (seedBase + idx * 137 + s * 19) >>> 0;
  }
  const h = createHash('sha256').update(`${split}:${mode}:${stageId}:${s}`).digest();
  return h.readUInt32BE(0) >>> 0;
}

function round3(n) { return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0; }
function round2(n) { return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; }

function parseArgs(args) {
  const { values } = parseCliArgs({
    args,
    options: {
      repo: { type: 'string', default: ROOT },
      label: { type: 'string', default: 'baseline' },
      modes: { type: 'string', default: 'zones,tower,rainmaker,clams' },
      stages: { type: 'string', default: 'tidewater,kelpline,halyard,cargo,scorch' },
      seconds: { type: 'string', default: '90' },
      seeds: { type: 'string', default: '2' },
      'seed-base': { type: 'string', default: '11001' },
      split: { type: 'string', default: 'dev' },
      'side-swap': { type: 'boolean', default: true },
      'no-side-swap': { type: 'boolean', default: false },
      'no-detour-check': { type: 'boolean', default: false },
      difficulty: { type: 'string', default: 'normal' },
      comp: { type: 'string', default: 'mixed' },
      workers: { type: 'string', default: '2' },
      'out-json': { type: 'string', default: '' },
      'out-csv': { type: 'string', default: '' },
    },
  });
  const seconds = Number(values.seconds);
  const seeds = Number(values.seeds);
  const seedBase = Number(values['seed-base']);
  const workers = Number(values.workers);
  const modes = values.modes.split(',').map(s => s.trim()).filter(Boolean);
  const stages = values.stages.split(',').map(s => s.trim()).filter(Boolean);
  assert.ok(Number.isFinite(seconds) && seconds >= 1 && seconds <= 600, 'invalid seconds');
  assert.ok(Number.isSafeInteger(seeds) && seeds >= 1 && seeds <= 100, 'invalid seeds');
  assert.ok(Number.isSafeInteger(workers) && workers >= 1 && workers <= 8, 'invalid workers');
  const sideSwap = values['no-side-swap'] ? false : values['side-swap'];
  return {
    repo: path.resolve(values.repo),
    label: values.label,
    modes,
    stages,
    seconds,
    seeds,
    seedBase,
    split: values.split,
    sideSwap,
    detourCheck: !values['no-detour-check'],
    difficulty: values.difficulty,
    comp: values.comp,
    workers,
    outJson: values['out-json'] ? path.resolve(values['out-json']) : '',
    outCsv: values['out-csv'] ? path.resolve(values['out-csv']) : '',
  };
}

function sourceIdentity(repo) {
  const read = args => {
    const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  return {
    sha: read(['rev-parse', 'HEAD']),
    branch: read(['rev-parse', '--abbrev-ref', 'HEAD']),
    dirty: read(['status', '--porcelain']) !== '',
  };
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

async function bootEngine(repoRoot) {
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
      export { stabilizeBotForm } from './patches/splatoon3/runtime/bot-form-stability.mjs';
      export { softPushActor } from './patches/splatoon3/runtime/movement-physics.mjs';
      export { beginActorMotionTick } from './patches/splatoon3/runtime/actor-motion.mjs';
      export { on } from './inkwave-public/src/core/ctx.js';
      export { NetSession } from './inkwave-public/src/net/session.js';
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

  return { f, HeadlessPaint, seenActors: new WeakSet(), stageCache: new Map() };
}

async function readWeaponCatalog(repoRoot) {
  const catalogPath = path.join(repoRoot, 'patches/splatoon3/runtime/main-weapon-catalog-data.mjs');
  const { MAIN_WEAPON_CATALOG } = await import(pathToFileURL(catalogPath).href);
  return MAIN_WEAPON_CATALOG.records.map(r => ({
    id: r.id,
    family: r.family || 'shooter',
  }));
}

// B5 fix: All presets strictly use verified MAIN_WEAPON_CATALOG IDs.
const PRESET_LINEUPS = {
  balanced: [
    ['shooter', 'roller', 'charger', 'dualies'],
    ['s3-shooter-first', 's3-roller-compact', 's3-charger-long', 'slosher'],
  ],
  short: [
    ['s3-shooter-short', 's3-brush-mini', 's3-roller-compact', 's3-maneuver-short'],
    ['s3-shooter-blaze', 's3-brush-normal', 'roller', 's3-slosher-diffusion'],
  ],
  long: [
    ['charger', 'splatling', 's3-shooter-long', 's3-stringer-normal'],
    ['s3-charger-long', 's3-spinner-hyper', 's3-shooter-heavy', 's3-slosher-washtub'],
  ],
};

function selectLineups(weapons, comp, index) {
  const validIds = new Set(weapons.map(w => w.id));
  if (PRESET_LINEUPS[comp]) {
    const [teamA, teamB] = PRESET_LINEUPS[comp];
    for (const id of [...teamA, ...teamB]) {
      assert.ok(validIds.has(id), `Preset "${comp}" references unknown catalog weapon ID: ${id}`);
    }
    return [teamA, teamB];
  }
  // mixed: deterministic rotation across all catalog weapons
  const n = weapons.length;
  const start = (index * 8) % n;
  const pick = (offset) => weapons[(start + offset) % n].id;
  return [
    [pick(0), pick(1), pick(2), pick(3)],
    [pick(4), pick(5), pick(6), pick(7)],
  ];
}

function buildSchedule(weapons, opts) {
  const tasks = [];
  let idx = 0;
  for (const mode of opts.modes) {
    for (const stageId of opts.stages) {
      for (let s = 0; s < opts.seeds; s++) {
        const seed = deriveSplitSeed(opts.split, mode, stageId, s, opts.seedBase, idx);
        const [a, b] = selectLineups(weapons, opts.comp, idx);
        const flips = opts.sideSwap ? [0, 1] : [0];
        for (const flip of flips) {
          tasks.push({
            taskId: `${mode}_${stageId}_s${s}_f${flip}`,
            mode,
            stageId,
            seed,
            flip,
            difficulty: opts.difficulty,
            durationSec: opts.seconds,
            detourCheck: opts.detourCheck,
            team0: flip ? b : a,
            team1: flip ? a : b,
          });
        }
        idx++;
      }
    }
  }
  return tasks;
}

function pathLengthXZ(nav, pathIds) {
  let len = 0;
  for (let i = 1; i < pathIds.length; i++) {
    const a = nav.nodes[pathIds[i - 1]];
    const b = nav.nodes[pathIds[i]];
    if (a && b) len += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return len;
}

// Matches composed production src/game/match.js (after audit-fixes-20261122-adapter.mjs)
export function applyHarnessSoftPush(actors, physics, playerCfg, softPushActorFn) {
  if (typeof softPushActorFn !== 'function' || !playerCfg || !Array.isArray(actors)) return;
  const softR = (playerCfg.radius ?? 0.38) * 1.7;
  const softR2 = softR * softR;
  for (let i = 0; i < actors.length; i++) {
    const a = actors[i];
    if (!a?.alive) continue;
    for (let j = i + 1; j < actors.length; j++) {
      const b = actors[j];
      if (!b?.alive || (a.remote && b.remote)) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, dy = b.pos.y - a.pos.y;
      const d2 = dx * dx + dz * dz;
      if (d2 < softR2 && Math.abs(dy) < 1.2) {
        const ka = a.remote ? 0 : b.remote ? 1 : 0.5;
        const kb = b.remote ? 0 : a.remote ? 1 : 0.5;
        const d = Math.sqrt(d2), push = (softR - d);
        const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0;
        softPushActorFn(physics, playerCfg, a, -nx * push * ka, -nz * push * ka);
        softPushActorFn(physics, playerCfg, b, nx * push * kb, nz * push * kb);
      }
    }
  }
}

// Per-tick simulation sequence aligned with composed production clock/turf-finish/match/ranked
export function stepHarnessTick({
  G, bots, f, softPlayer, ranked, rankedWorld, rankedEffects,
  isRanked, durationSec, tick, step, runtimeThree = null,
}) {
  const curSec = tick * step;
  G.time = curSec;
  if (!isRanked) G.match.time = Math.max(0, durationSec - curSec);

  f.beginActorMotionTick(G.actors);
  if (rankedWorld) rankedWorld.beforeActors(ranked, step);

  const tB0 = performance.now();
  for (let i = 0; i < bots.length; i++) {
    const { a, b } = bots[i];
    b._nativeTraversalHandled = false;
    b.update(step);
    // B6 fix: match production match.js by running stabilizeBotForm after BotBrain.update
    f.stabilizeBotForm(a, step, !!b._nativeTraversalHandled, G);
  }
  const brainMs = performance.now() - tB0;

  for (let i = 0; i < bots.length; i++) bots[i].a.update(step);
  applyHarnessSoftPush(G.actors, G.physics, softPlayer, f.softPushActor);
  G.projectiles.update(step);

  if (ranked) {
    const frame = f.buildFrame(G.match, { ...f.installedRuntime, G, THREE: runtimeThree });
    ranked.frame = frame;
    ranked.update(step, frame);
    G.match.time = ranked.time;
    const events = ranked.events.splice(0);
    G.match.playRankedEvents(events);
    rankedWorld.update(ranked, step);
    rankedEffects.update(step);
  }
  G.paint.advanceSimulation(step);
  return brainMs;
}

function runSingleMatch(env, task) {
  const { f, HeadlessPaint } = env;
  const { G, THREE } = f;
  const stageId = task.stageId;
  const layout = f.MAP_LAYOUTS[stageId];
  assert.ok(layout, `Unknown stageId: ${stageId}`);
  const colliders = f.map3ArtColliders(layout);

  let cached = env.stageCache.get(stageId);
  if (!cached) {
    const level = new f.Level(layout, colliders);
    const physics = new f.Physics(level);
    const nav = new f.NavGraph(level, physics);
    cached = { level, physics, nav };
    env.stageCache.set(stageId, cached);
  }
  const { level, physics, nav } = cached;

  f.VM_MATH.random = mulberry32(task.seed);
  G.level = level;
  G.physics = physics;
  G.nav = nav;
  G.scene = new THREE.Scene();
  G.camera = { position: new THREE.Vector3(0, CAMERA_HEIGHT, 0) };
  G.time = 0;
  G.actors = [];
  if (!G.projectiles) G.projectiles = new f.Projectiles(G.scene);
  G.projectiles.clear();
  G.paint = new HeadlessPaint(makeHeadlessRenderer(THREE), level, { atlasSize: 1024, cell: 0.5 });

  let ranked = null;
  let rankedWorld = null;
  let rankedEffects = null;
  const eventCounts = {};
  const isRanked = ALL_RANKED_MODES.includes(task.mode);

  if (isRanked) {
    const stage = f.createRankedStage(G, task.mode);
    ranked = new f.RankedEngine(task.mode, stage);
    const match = {
      mode: task.mode, opts: {}, state: 'playing', duration: 300, time: 300,
      actors: G.actors, ranked, rankedBarrierHits: [], rankedGains: [0, 0],
      playing: () => match.state === 'playing',
      canRespawn: () => match.state === 'playing',
      setState(s) { this.state = s; },
      playRankedEvents(events) {
        for (const e of events) {
          if (!e?.kind) continue;
          eventCounts[e.kind] = (eventCounts[e.kind] || 0) + 1;
        }
        f.Match.prototype.playRankedEvents.call(match, events, false);
      },
    };
    rankedWorld = new f.RankedWorld({ G, THREE, Physics: f.Physics, Hit: f.Hit }, match, stage);
    rankedEffects = f.createRankedEffects({ ...f.installedRuntime, G, THREE, Hit: f.Hit, emit: f.emit }, match);
    match.rankedWorld = rankedWorld;
    match.rankedEffects = rankedEffects;
    G.match = match;
  } else {
    G.match = {
      mode: 'turf', opts: {}, state: 'playing', duration: task.durationSec, time: task.durationSec,
      actors: G.actors, ranked: null,
      playing: () => G.match.state === 'playing',
      canRespawn: () => G.match.state === 'playing',
    };
  }

  const minX = level.bounds.minX;
  const spanX = Math.max(1, level.bounds.maxX - level.bounds.minX);
  const rayOrig = new THREE.Vector3();
  const rayDir = new THREE.Vector3();
  const rayHit = new f.Hit();

  const bots = [];
  const lineups = [task.team0, task.team1];
  for (let team = 0; team < 2; team++) {
    const pad = level.spawnPads[team];
    for (let slot = 0; slot < 4; slot++) {
      const weaponId = lineups[team][slot];
      const a = f.make(weaponId);
      env.seenActors.add(a);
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
      const b = new f.BotBrain(a, task.difficulty);
      a.bot = b;
      const family = a.weapon?.catalogRecord?.family || a.weapon?.family || a.weapon?.kind || 'shooter';
      bots.push({
        a, b, team, slot, weaponId, family,
        prevX: a.pos.x, prevY: a.pos.y, prevZ: a.pos.z, prevAlive: true,
        prevForm: a.form, formFlips: 0,
        // stuck tracking (0.5s sliding window)
        winX: a.pos.x, winZ: a.pos.z, winT: 0,
        // goal tracking
        lastGoalKey: null, goalStartT: 0, goalReached: false,
        goalsAssigned: 0, goalsReached: 0, travelTimes: [],
        // movement paint & form (B1/B2 fixed)
        aliveTicks: 0, movingTicks: 0, swimMovingTicks: 0,
        ownInkMovingTicks: 0, ownInkKidWalkTicks: 0,
        unpaintedNoFireWalkTicks: 0, enemyInkNoFireWalkTicks: 0,
        excludedBusyWeaponWalkTicks: 0, excludedRefillWalkTicks: 0,
        unpaintedWalkDist: 0,
        stuckTicks: 0, drownDeaths: 0,
        // wall climb 4-way tracking (B3 fixed)
        climbActive: false, climbStartY: 0, climbTicks: 0, climbHadIntent: false,
        pendingClimbVerify: null, // { startY, expireT }
        intentionalWallClimbAttempts: 0, accidentalWallContacts: 0, wallClimbSuccesses: 0,
        unpaintableCurTicks: 0, inUnpaintableMistake: false, unpaintableWallClimbMistakes: 0,
        unpaintedWallCurTicks: 0, inUnpaintedWallMistake: false, unpaintedWallPushMistakes: 0,
        // route / branch / corridor tracking
        lastPathRef: null, pathChoices: 0, altBranchChoices: 0,
        eligibleDetourPaths: 0, eligibleDetourHits: 0,
        distinctEdges: new Set(),
        coarseWindow: [], // [{ t, cell }]
        prevCoarseCell: null,
      });
    }
  }

  let teamEdgeTicks = 0;
  let teamEdgeOverlapTicks = 0;
  const transitBandCounts = [new Float64Array(CORRIDOR_BANDS), new Float64Array(CORRIDOR_BANDS)];
  let jaccardSamples = 0, jaccardSum = 0;
  let clumpSamples = 0, clumpHits = 0;
  let towerRideTicks = [0, 0];
  const actorByRef = new Map(bots.map(st => [st.a, st]));
  const offSplatted = typeof f.on === 'function'
    ? f.on('splatted', ev => {
      if (ev?.cause !== 'water') return;
      const st = actorByRef.get(ev.victim);
      if (st) st.drownDeaths++;
    })
    : null;
  const softPlayer = f.PLAYER ?? f.installedRuntime?.PLAYER;

  let totalBrainMs = 0;
  const ticks = Math.round(task.durationSec * 60);
  let ticksRun = 0;
  const tMatch0 = performance.now();

  try {
  for (let tick = 0; tick < ticks; tick++) {
    ticksRun = tick + 1;
    const curSec = tick * STEP;
    totalBrainMs += stepHarnessTick({
      G, bots, f, softPlayer, ranked, rankedWorld, rankedEffects,
      isRanked, durationSec: task.durationSec, tick, step: STEP, runtimeThree: THREE,
    });

    const sample10Hz = (tick % 6 === 0);
    const teamEdges = sample10Hz ? [new Map(), new Map()] : null;

    for (let i = 0; i < bots.length; i++) {
      const st = bots[i];
      const { a, b } = st;

      // Drown / void deaths are tracked via authoritative splatted(cause === 'water') events.
      st.prevAlive = a.alive;

      if (!a.alive) {
        st.climbActive = false; st.climbTicks = 0; st.climbHadIntent = false;
        st.pendingClimbVerify = null;
        st.unpaintableCurTicks = 0; st.inUnpaintableMistake = false;
        st.unpaintedWallCurTicks = 0; st.inUnpaintedWallMistake = false;
        st.prevCoarseCell = null;
        st.winT = 0;
        st.winX = a.pos.x; st.winZ = a.pos.z;
        st.prevX = a.pos.x; st.prevY = a.pos.y; st.prevZ = a.pos.z;
        st.prevForm = a.form;
        continue;
      }

      st.aliveTicks++;
      if (a.form !== st.prevForm) {
        st.formFlips++;
        st.prevForm = a.form;
      }

      const dx = a.pos.x - st.prevX;
      const dz = a.pos.z - st.prevZ;
      const stepDist = Math.hypot(dx, dz);
      const speedH = stepDist / STEP;

      const moveIntentSq = a.intent?.move ? (a.intent.move.x * a.intent.move.x + a.intent.move.z * a.intent.move.z) : 0;
      const wantsMove = moveIntentSq > 0.04;
      const actuallyMoved = stepDist > 0.01;

      // B2 fix: real weaponRunner busy/charge/roll/dodge/sub/special + refill separation
      const wr = a.weaponRunner;
      const busyWeapon = !!(
        a.intent?.fire || a.intent?.sub || a.specialActive ||
        wr?.firingPose?.() || wr?.busy?.() || wr?.rolling || wr?.charging ||
        (wr?.charge || 0) > 0 || (wr?.lockT || 0) > 0 || wr?.dodge ||
        (wr?.catalogState?.rounds || 0) > 0
      );
      const isRefill = b.mode === 'refill' || (a.ink ?? 100) < 2;

      if (wantsMove) {
        st.movingTicks++;
        if (a.form === 'squid') {
          st.swimMovingTicks++;
        } else if (a.grounded) {
          // B1 fix: authoritative a.groundTeam (0=unpainted, 1=own, 2=enemy); require actual displacement
          if (a.groundTeam === 1) {
            if (actuallyMoved) {
              st.ownInkMovingTicks++;
              st.ownInkKidWalkTicks++;
            }
          } else {
            if (busyWeapon) {
              st.excludedBusyWeaponWalkTicks++;
            } else if (isRefill) {
              st.excludedRefillWalkTicks++;
            } else {
              if (a.groundTeam === 2) st.enemyInkNoFireWalkTicks++;
              else st.unpaintedNoFireWalkTicks++;
              st.unpaintedWalkDist += stepDist;
            }
          }
        }
        if (a.form === 'squid' && a.grounded && a.groundTeam === 1 && actuallyMoved) {
          st.ownInkMovingTicks++;
        }
      }

      // B4 fix: Stuck detection excludes authoritative a._rankedOnTower
      if (wantsMove && a.grounded && !a._rankedOnTower) {
        st.winT += STEP;
        if (st.winT >= 0.5) {
          const disp = Math.hypot(a.pos.x - st.winX, a.pos.z - st.winZ);
          if (disp < 0.25) st.stuckTicks += Math.round(0.5 * 60);
          st.winT = 0;
          st.winX = a.pos.x;
          st.winZ = a.pos.z;
        }
      } else {
        st.winT = 0;
        st.winX = a.pos.x;
        st.winZ = a.pos.z;
      }

      // B3 fix: 4-way wall climb tracking (intentional vs accidental, 0.75s landing window, unpaintable/unpainted push mistakes)
      const climbingNow = !!a.climbing;
      if (climbingNow) {
        if (!st.climbActive) {
          st.climbActive = true;
          st.climbStartY = a.pos.y;
          st.climbTicks = 1;
          st.climbHadIntent = !!b._navClimbIntent;
        } else {
          st.climbTicks++;
          if (b._navClimbIntent) st.climbHadIntent = true;
        }
      } else if (st.climbActive) {
        if (st.climbHadIntent) {
          st.intentionalWallClimbAttempts++;
          st.pendingClimbVerify = { startY: st.climbStartY, expireT: curSec + 0.75 };
        } else {
          st.accidentalWallContacts++;
        }
        st.climbActive = false;
        st.climbTicks = 0;
        st.climbHadIntent = false;
      }
      if (st.pendingClimbVerify) {
        if (a.grounded && a.pos.y >= st.pendingClimbVerify.startY + 0.75) {
          st.wallClimbSuccesses++;
          st.pendingClimbVerify = null;
        } else if (curSec >= st.pendingClimbVerify.expireT) {
          st.pendingClimbVerify = null;
        }
      }

      // Strict unpaintable / unpainted wall push mistake detection (squid or _navClimbIntent only; never humanoid general stuck)
      if (wantsMove && a.grounded && !climbingNow && !a._rankedOnTower && (a.intent?.squid || b._navClimbIntent) && speedH < 0.8) {
        const mh = Math.sqrt(moveIntentSq);
        rayDir.set(a.intent.move.x / mh, 0, a.intent.move.z / mh);
        rayOrig.set(a.pos.x, a.pos.y + 0.4, a.pos.z);
        const h = physics.raycast(rayOrig, rayDir, 0.85, rayHit);
        const isWall = h.hit && Math.abs(h.normal.y) < 0.5;
        const into = isWall ? -(rayDir.x * h.normal.x + rayDir.z * h.normal.z) : 0;
        if (isWall && into > 0.5) {
          const face = h.face >= 0 ? level.faces[h.face] : null;
          const paintable = !!(face && face.paintable && face.atlas);
          if (!paintable) {
            st.unpaintableCurTicks++;
            if (!st.inUnpaintableMistake && st.unpaintableCurTicks >= 15) { // >= 0.25s
              st.inUnpaintableMistake = true;
              st.unpaintableWallClimbMistakes++;
            }
            st.unpaintedWallCurTicks = 0; st.inUnpaintedWallMistake = false;
          } else {
            const wallTeam = G.paint.sample(h.face, h.u, h.v);
            if (wallTeam !== a.team + 1) {
              st.unpaintedWallCurTicks++;
              if (!st.inUnpaintedWallMistake && st.unpaintedWallCurTicks >= 15) { // >= 0.25s
                st.inUnpaintedWallMistake = true;
                st.unpaintedWallPushMistakes++;
              }
            } else {
              st.unpaintedWallCurTicks = 0; st.inUnpaintedWallMistake = false;
            }
            st.unpaintableCurTicks = 0; st.inUnpaintableMistake = false;
          }
        } else {
          st.unpaintableCurTicks = 0; st.inUnpaintableMistake = false;
          st.unpaintedWallCurTicks = 0; st.inUnpaintedWallMistake = false;
        }
      } else {
        st.unpaintableCurTicks = 0; st.inUnpaintableMistake = false;
        st.unpaintedWallCurTicks = 0; st.inUnpaintedWallMistake = false;
      }

      // Path & branch tracking + eligibleDetourRate (skipped when --no-detour-check)
      if (b.path && b.path !== st.lastPathRef && b.path.length >= 2) {
        st.lastPathRef = b.path;
        st.pathChoices++;
        if (b._rankedAltRoute) st.altBranchChoices++;
        if (task.detourCheck && b.path.length >= 6) {
          const sId = b.path[0], gId = b.path[b.path.length - 1];
          const n0 = nav.nodes[sId], n1 = nav.nodes[gId];
          if (n0 && n1) {
            const straight = Math.hypot(n1.x - n0.x, n1.z - n0.z);
            if (straight >= 12) {
              const shortestPath = nav.path(sId, gId, a.team);
              const lShortest = shortestPath ? pathLengthXZ(nav, shortestPath) : straight;
              if (lShortest >= 14) {
                st.eligibleDetourPaths++;
                const lActual = pathLengthXZ(nav, b.path);
                const mid = nav.nodes[b.path[b.path.length >> 1]];
                const ux = (n1.x - n0.x) / straight, uz = (n1.z - n0.z) / straight;
                const latDev = mid ? Math.abs((mid.x - n0.x) * (-uz) + (mid.z - n0.z) * ux) : 0;
                if (lActual / lShortest >= 1.08 && latDev >= 4.0) {
                  st.eligibleDetourHits++;
                }
              }
            }
          }
        }
      }

      // Goal arrival tracking (ranked goal pos)
      const gPos = b._rankedGoalPos || (b.path && b.path.length ? G.nav.nodes[b.path[b.path.length - 1]] : null);
      let goalDistH = Infinity;
      if (gPos) {
        const gx = Array.isArray(gPos) ? gPos[0] : gPos.x;
        const gy = Array.isArray(gPos) ? gPos[1] : gPos.y;
        const gz = Array.isArray(gPos) ? gPos[2] : gPos.z;
        if (Number.isFinite(gx) && Number.isFinite(gz)) {
          goalDistH = Math.hypot(a.pos.x - gx, a.pos.z - gz);
          const goalDistY = Number.isFinite(gy) ? Math.abs(a.pos.y - gy) : 0;
          const gyKey = Number.isFinite(gy) ? Math.round(gy / 2) : 'x';
          const gKey = `${Math.round(gx / 2)},${gyKey},${Math.round(gz / 2)}`;
          const isTowerRideGoal = task.mode === 'tower' && b._rankedGoalAction === 'ride';
          const reached = isTowerRideGoal
            ? Boolean(a._rankedOnTower)
            : (goalDistH <= 2.5 && goalDistY <= 1.8);
          if (gKey !== st.lastGoalKey) {
            st.lastGoalKey = gKey;
            st.goalStartT = curSec;
            st.goalReached = false;
            st.goalsAssigned++;
          } else if (!st.goalReached && reached) {
            st.goalReached = true;
            st.goalsReached++;
            st.travelTimes.push(curSec - st.goalStartT);
          }
        }
      }

      // 10Hz edge & transit corridor & coarse cell window sampling
      if (sample10Hz) {
        if (b.path && b.path.length >= 2 && b.pi < b.path.length) {
          const prevIdx = Math.max(0, b.pi - 1);
          const u = b.path[prevIdx];
          const v = b.path[b.pi];
          const uk = typeof u === 'number' ? u : (u ? `${Math.round(u.x)},${Math.round(u.z)}` : '');
          const vk = typeof v === 'number' ? v : (v ? `${Math.round(v.x)},${Math.round(v.z)}` : '');
          if (uk !== vk) {
            const edgeKey = uk < vk ? `${uk}-${vk}` : `${vk}-${uk}`;
            st.distinctEdges.add(edgeKey);
            const m = teamEdges[st.team];
            m.set(edgeKey, (m.get(edgeKey) || 0) + 1);
          }
        }
        // Transit-only 5-lane corridor bands (horizontal distance from current goal >= 10m)
        if (Number.isFinite(goalDistH) && goalDistH >= 10.0) {
          const frac = Math.max(0, Math.min(0.9999, (a.pos.x - minX) / spanX));
          const band = Math.floor(frac * CORRIDOR_BANDS);
          transitBandCounts[st.team][band]++;
        }
        // 8s sliding window over 4m x 4m coarse cells
        const cellKey = `${Math.floor(a.pos.x / 4)},${Math.floor(a.pos.z / 4)}`;
        if (cellKey !== st.prevCoarseCell) {
          st.prevCoarseCell = cellKey;
          st.coarseWindow.push({ t: curSec, cell: cellKey });
        }
        while (st.coarseWindow.length && curSec - st.coarseWindow[0].t > 8.0) {
          st.coarseWindow.shift();
        }
      }

      // B4 fix: authoritative tower riderIds
      if (task.mode === 'tower' && ranked?.rule?.state?.riderIds?.[a.team]?.includes?.(a.nid)) {
        towerRideTicks[a.team]++;
      }

      st.prevX = a.pos.x; st.prevY = a.pos.y; st.prevZ = a.pos.z;
    }

    if (sample10Hz) {
      for (let t = 0; t < 2; t++) {
        let totalActive = 0;
        let overlapping = 0;
        for (const cnt of teamEdges[t].values()) {
          totalActive += cnt;
          if (cnt >= 2) overlapping += cnt;
        }
        if (totalActive >= 2) {
          teamEdgeTicks++;
          teamEdgeOverlapTicks += (overlapping / totalActive);
        }
      }
      // 1Hz team coarse Jaccard (8s window) + 4m clump rate
      if (tick % 60 === 0 && tick >= 300) {
        for (let t = 0; t < 2; t++) {
          const teamBots = bots.filter(st => st.team === t && st.a.alive);
          const sets = teamBots.map(st => new Set(st.coarseWindow.map(w => w.cell)));
          for (let i = 0; i < teamBots.length; i++) {
            let nearAlly = false;
            for (let j = 0; j < teamBots.length; j++) {
              if (i === j) continue;
              const d = Math.hypot(teamBots[i].a.pos.x - teamBots[j].a.pos.x, teamBots[i].a.pos.z - teamBots[j].a.pos.z);
              if (d < 4.0) nearAlly = true;
              if (j > i && sets[i].size > 0 && sets[j].size > 0) {
                let inter = 0;
                for (const c of sets[i]) if (sets[j].has(c)) inter++;
                const uni = sets[i].size + sets[j].size - inter;
                jaccardSamples++;
                jaccardSum += uni > 0 ? inter / uni : 0;
              }
            }
            clumpSamples++;
            if (nearAlly) clumpHits++;
          }
        }
      }
    }

    if (ranked && ranked.winner !== null) break;
  }

  } finally {
    if (typeof offSplatted === 'function') offSplatted();
    if (rankedWorld) rankedWorld.dispose();
  }
  const matchWallMs = performance.now() - tMatch0;

  // Corridor entropy / max share / effective lanes (averaged across teams with transit samples)
  let maxShareSum = 0, entropyNormSum = 0, effLanesSum = 0, validTeams = 0;
  for (let t = 0; t < 2; t++) {
    const tot = transitBandCounts[t].reduce((s, c) => s + c, 0);
    if (tot <= 0) continue;
    validTeams++;
    let maxP = 0, H = 0;
    for (let b = 0; b < CORRIDOR_BANDS; b++) {
      const p = transitBandCounts[t][b] / tot;
      if (p > maxP) maxP = p;
      if (p > 0) H -= p * Math.log(p);
    }
    maxShareSum += maxP;
    entropyNormSum += H / Math.log(CORRIDOR_BANDS);
    effLanesSum += Math.exp(H);
  }

  let aliveTicks = 0, movingTicks = 0, swimMovingTicks = 0;
  let ownInkMovingTicks = 0, ownInkKidWalkTicks = 0;
  let unpaintedNoFireTicks = 0, enemyInkNoFireTicks = 0;
  let excludedBusyTicks = 0, excludedRefillTicks = 0;
  let unpaintedDist = 0, stuckTicks = 0, drownDeaths = 0, totalFormFlips = 0;
  let intentionalClimbs = 0, accidentalClimbs = 0, climbSuccesses = 0;
  let unpaintableMistakes = 0, unpaintedWallMistakes = 0;
  let goalsAssigned = 0, goalsReached = 0, travelTimeSum = 0, travelTimeN = 0;
  let pathChoices = 0, altBranchChoices = 0, eligibleDetourPaths = 0, eligibleDetourHits = 0;
  let totalSplats = 0, totalDeaths = 0, totalTurf = 0;
  const distinctEdgesPerTeam = [new Set(), new Set()];

  for (const st of bots) {
    aliveTicks += st.aliveTicks;
    movingTicks += st.movingTicks;
    swimMovingTicks += st.swimMovingTicks;
    ownInkMovingTicks += st.ownInkMovingTicks;
    ownInkKidWalkTicks += st.ownInkKidWalkTicks;
    unpaintedNoFireTicks += st.unpaintedNoFireWalkTicks;
    enemyInkNoFireTicks += st.enemyInkNoFireWalkTicks;
    excludedBusyTicks += st.excludedBusyWeaponWalkTicks;
    excludedRefillTicks += st.excludedRefillWalkTicks;
    unpaintedDist += st.unpaintedWalkDist;
    stuckTicks += st.stuckTicks;
    drownDeaths += st.drownDeaths;
    totalFormFlips += st.formFlips;
    intentionalClimbs += st.intentionalWallClimbAttempts;
    accidentalClimbs += st.accidentalWallContacts;
    climbSuccesses += st.wallClimbSuccesses;
    unpaintableMistakes += st.unpaintableWallClimbMistakes;
    unpaintedWallMistakes += st.unpaintedWallPushMistakes;
    goalsAssigned += st.goalsAssigned;
    goalsReached += st.goalsReached;
    for (const tt of st.travelTimes) { travelTimeSum += tt; travelTimeN++; }
    pathChoices += st.pathChoices;
    altBranchChoices += st.altBranchChoices;
    eligibleDetourPaths += st.eligibleDetourPaths;
    eligibleDetourHits += st.eligibleDetourHits;
    totalSplats += Number(st.a.stats?.splats || 0);
    totalDeaths += Number(st.a.stats?.deaths || 0);
    totalTurf += Number(st.a.stats?.turf || 0);
    for (const e of st.distinctEdges) distinctEdgesPerTeam[st.team].add(e);
  }

  const nonOwnNoFireTicks = unpaintedNoFireTicks + enemyInkNoFireTicks;
  const aliveMinutesTotal = (aliveTicks * STEP) / 60;

  return {
    taskId: task.taskId,
    mode: task.mode,
    stageId,
    seed: task.seed,
    flip: task.flip,
    difficulty: task.difficulty,
    ticksRun,
    simSec: round2(ticksRun * STEP),
    matchWallMs: round2(matchWallMs),
    brainMsPerTick: round3(totalBrainMs / Math.max(1, ticksRun)),
    // Corridor & route diversity metrics
    corridorMaxShare: round3(validTeams > 0 ? maxShareSum / validTeams : 0),
    corridorEntropyNorm: round3(validTeams > 0 ? entropyNormSum / validTeams : 0),
    effectiveLanes: round2(validTeams > 0 ? effLanesSum / validTeams : 0),
    teamCorridorJaccard8s: round3(jaccardSamples > 0 ? jaccardSum / jaccardSamples : 0),
    clumpRate4m: round3(clumpSamples > 0 ? clumpHits / clumpSamples : 0),
    eligibleDetourRate: round3(eligibleDetourPaths > 0 ? eligibleDetourHits / eligibleDetourPaths : 0),
    routeEdgeOverlap: round3(teamEdgeTicks > 0 ? teamEdgeOverlapTicks / teamEdgeTicks : 0),
    distinctEdgesAvgTeam: round2((distinctEdgesPerTeam[0].size + distinctEdgesPerTeam[1].size) / 2),
    branchSelectionRate: round3(pathChoices > 0 ? altBranchChoices / pathChoices : 0),
    // Goal & travel
    actualTravelTimeSec: round2(travelTimeN > 0 ? travelTimeSum / travelTimeN : 0),
    goalReachRate: round3(goalsAssigned > 0 ? goalsReached / goalsAssigned : 0),
    // B1/B2 fixed movement paint & form
    unpaintedNoFireWalkSecPerBot: round2((unpaintedNoFireTicks * STEP) / 8),
    enemyInkNoFireWalkSecPerBot: round2((enemyInkNoFireTicks * STEP) / 8),
    nonOwnInkNoFireWalkSecPerBot: round2((nonOwnNoFireTicks * STEP) / 8),
    excludedBusyWeaponWalkSecPerBot: round2((excludedBusyTicks * STEP) / 8),
    excludedRefillWalkSecPerBot: round2((excludedRefillTicks * STEP) / 8),
    unpaintedWalkDistPerBot: round2(unpaintedDist / 8),
    ownInkKidWalkRatio: round3(ownInkMovingTicks > 0 ? ownInkKidWalkTicks / ownInkMovingTicks : 0),
    swimRatio: round3(movingTicks > 0 ? swimMovingTicks / movingTicks : 0),
    formFlipRatePerMin: round2(aliveMinutesTotal > 0 ? totalFormFlips / aliveMinutesTotal : 0),
    // B3 fixed 4-way wall climb
    intentionalWallClimbAttempts: intentionalClimbs,
    accidentalWallContacts: accidentalClimbs,
    wallClimbSuccesses: climbSuccesses,
    wallClimbSuccessRate: round3(intentionalClimbs > 0 ? climbSuccesses / intentionalClimbs : 0),
    unpaintableWallClimbMistakes: unpaintableMistakes,
    unpaintedWallPushMistakes: unpaintedWallMistakes,
    // B4 fixed stuck / drown / tower
    stuckSecPerBot: round2((stuckTicks * STEP) / 8),
    drownDeaths,
    totalSplats,
    totalDeaths,
    avgTurfPerBot: round2(totalTurf / 8),
    towerRideSecTotal: round2((towerRideTicks[0] + towerRideTicks[1]) * STEP),
    ranked: ranked ? {
      winner: ranked.winner,
      counts: [...ranked.counts],
      penalties: [...ranked.penalties],
      scoreProgress: (100 - ranked.counts[0]) + (100 - ranked.counts[1]),
      events: eventCounts,
    } : null,
  };
}

function summarizeByMode(results) {
  const byMode = {};
  for (const r of results) {
    if (!byMode[r.mode]) byMode[r.mode] = [];
    byMode[r.mode].push(r);
  }
  const summary = {};
  for (const [mode, rows] of Object.entries(byMode)) {
    const n = rows.length;
    const avg = (fn) => round3(rows.reduce((s, r) => s + fn(r), 0) / n);
    const sum = (fn) => rows.reduce((s, r) => s + fn(r), 0);
    const climbAtt = sum(r => r.intentionalWallClimbAttempts);
    const climbSuc = sum(r => r.wallClimbSuccesses);
    summary[mode] = {
      matches: n,
      corridorMaxShare: avg(r => r.corridorMaxShare),
      corridorEntropyNorm: avg(r => r.corridorEntropyNorm),
      effectiveLanes: avg(r => r.effectiveLanes),
      teamCorridorJaccard8s: avg(r => r.teamCorridorJaccard8s),
      clumpRate4m: avg(r => r.clumpRate4m),
      eligibleDetourRate: avg(r => r.eligibleDetourRate),
      branchSelectionRate: avg(r => r.branchSelectionRate),
      actualTravelTimeSec: avg(r => r.actualTravelTimeSec),
      goalReachRate: avg(r => r.goalReachRate),
      unpaintedNoFireWalkSecPerBot: avg(r => r.unpaintedNoFireWalkSecPerBot),
      enemyInkNoFireWalkSecPerBot: avg(r => r.enemyInkNoFireWalkSecPerBot),
      nonOwnInkNoFireWalkSecPerBot: avg(r => r.nonOwnInkNoFireWalkSecPerBot),
      ownInkKidWalkRatio: avg(r => r.ownInkKidWalkRatio),
      swimRatio: avg(r => r.swimRatio),
      formFlipRatePerMin: avg(r => r.formFlipRatePerMin),
      intentionalWallClimbAttempts: climbAtt,
      accidentalWallContacts: sum(r => r.accidentalWallContacts),
      wallClimbSuccesses: climbSuc,
      wallClimbSuccessRate: round3(climbAtt > 0 ? climbSuc / climbAtt : 0),
      unpaintableWallClimbMistakes: sum(r => r.unpaintableWallClimbMistakes),
      unpaintedWallPushMistakes: sum(r => r.unpaintedWallPushMistakes),
      stuckSecPerBot: avg(r => r.stuckSecPerBot),
      drownDeaths: sum(r => r.drownDeaths),
      towerRideSecTotal: avg(r => r.towerRideSecTotal),
      avgScoreProgress: avg(r => r.ranked ? r.ranked.scoreProgress : 0),
      avgSplats: avg(r => r.totalSplats),
      avgTurfPerBot: avg(r => r.avgTurfPerBot),
      brainMsPerTick: avg(r => r.brainMsPerTick),
    };
  }
  return summary;
}

function toCsv(results) {
  const cols = [
    'taskId', 'mode', 'stageId', 'seed', 'flip', 'difficulty', 'simSec',
    'corridorMaxShare', 'corridorEntropyNorm', 'effectiveLanes', 'teamCorridorJaccard8s',
    'clumpRate4m', 'eligibleDetourRate', 'routeEdgeOverlap', 'distinctEdgesAvgTeam', 'branchSelectionRate',
    'actualTravelTimeSec', 'goalReachRate',
    'unpaintedNoFireWalkSecPerBot', 'enemyInkNoFireWalkSecPerBot', 'nonOwnInkNoFireWalkSecPerBot',
    'excludedBusyWeaponWalkSecPerBot', 'excludedRefillWalkSecPerBot', 'unpaintedWalkDistPerBot',
    'ownInkKidWalkRatio', 'swimRatio', 'formFlipRatePerMin',
    'intentionalWallClimbAttempts', 'accidentalWallContacts', 'wallClimbSuccesses', 'wallClimbSuccessRate',
    'unpaintableWallClimbMistakes', 'unpaintedWallPushMistakes',
    'stuckSecPerBot', 'drownDeaths', 'totalSplats', 'totalDeaths', 'avgTurfPerBot',
    'towerRideSecTotal', 'brainMsPerTick', 'matchWallMs', 'scoreProgress', 'count0', 'count1', 'winner',
  ];
  const lines = [cols.join(',')];
  for (const r of results) {
    const vals = [
      r.taskId, r.mode, r.stageId, r.seed, r.flip, r.difficulty, r.simSec,
      r.corridorMaxShare, r.corridorEntropyNorm, r.effectiveLanes, r.teamCorridorJaccard8s,
      r.clumpRate4m, r.eligibleDetourRate, r.routeEdgeOverlap, r.distinctEdgesAvgTeam, r.branchSelectionRate,
      r.actualTravelTimeSec, r.goalReachRate,
      r.unpaintedNoFireWalkSecPerBot, r.enemyInkNoFireWalkSecPerBot, r.nonOwnInkNoFireWalkSecPerBot,
      r.excludedBusyWeaponWalkSecPerBot, r.excludedRefillWalkSecPerBot, r.unpaintedWalkDistPerBot,
      r.ownInkKidWalkRatio, r.swimRatio, r.formFlipRatePerMin,
      r.intentionalWallClimbAttempts, r.accidentalWallContacts, r.wallClimbSuccesses, r.wallClimbSuccessRate,
      r.unpaintableWallClimbMistakes, r.unpaintedWallPushMistakes,
      r.stuckSecPerBot, r.drownDeaths, r.totalSplats, r.totalDeaths, r.avgTurfPerBot,
      r.towerRideSecTotal, r.brainMsPerTick, r.matchWallMs,
      r.ranked ? r.ranked.scoreProgress : '',
      r.ranked ? r.ranked.counts[0] : '',
      r.ranked ? r.ranked.counts[1] : '',
      r.ranked ? (r.ranked.winner ?? '') : '',
    ];
    lines.push(vals.join(','));
  }
  return lines.join('\n') + '\n';
}

async function main() {
  ensureWebCrypto();
  const opts = parseArgs(process.argv.slice(2));
  const tAll = performance.now();
  const weapons = await readWeaponCatalog(opts.repo);
  const tasks = buildSchedule(weapons, opts);
  const numWorkers = Math.min(opts.workers, tasks.length);
  const buckets = Array.from({ length: numWorkers }, () => []);
  tasks.forEach((t, i) => buckets[i % numWorkers].push(t));
  const results = [];
  await Promise.all(buckets.map(bucket => new Promise((resolve, reject) => {
    const w = new Worker(__filename, {
      workerData: { repo: opts.repo, tasks: bucket },
      execArgv: ['--experimental-vm-modules'],
      env: sanitizedWorkerEnv(),
    });
    w.on('message', r => results.push(r));
    w.on('error', reject);
    w.on('exit', code => code === 0 ? resolve() : reject(new Error('Worker exited ' + code)));
  })));
  results.sort((a, b) => a.taskId.localeCompare(b.taskId));
  const payload = {
    schema: 2,
    label: opts.label,
    ...sourceIdentity(opts.repo),
    opts: {
      modes: opts.modes, stages: opts.stages, seconds: opts.seconds,
      seeds: opts.seeds, split: opts.split, sideSwap: opts.sideSwap,
      detourCheck: opts.detourCheck, difficulty: opts.difficulty, comp: opts.comp,
    },
    totalMatches: results.length,
    totalWallSec: round2((performance.now() - tAll) / 1000),
    harnessSha256: createHash('sha256').update(fs.readFileSync(__filename)).digest('hex'),
    summaryByMode: summarizeByMode(results),
    matches: results,
  };
  if (opts.outJson) {
    fs.mkdirSync(path.dirname(opts.outJson), { recursive: true });
    fs.writeFileSync(opts.outJson, JSON.stringify(payload, null, 2) + '\n');
  }
  if (opts.outCsv) {
    fs.mkdirSync(path.dirname(opts.outCsv), { recursive: true });
    fs.writeFileSync(opts.outCsv, toCsv(results));
  }
  console.log(JSON.stringify({
    schema: payload.schema, label: payload.label, sha: payload.sha,
    totalMatches: payload.totalMatches, totalWallSec: payload.totalWallSec,
    summaryByMode: payload.summaryByMode,
  }, null, 2));
}

if (!isMainThread) {
  const env = await bootEngine(workerData.repo);
  for (const task of workerData.tasks) parentPort.postMessage(runSingleMatch(env, task));
} else if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  await main();
}
