#!/usr/bin/env node
// Paired A/B Bot benchmark for 4v4 Turf / Splat Zones on production-composed
// rules and bundled fallback layouts (derived from bot-4v4-paint.mjs).
//
// Each task is fully specified by a schedule file (stage, seed, both rosters,
// mode, duration), so the same schedule replayed on two checkouts yields a
// task-paired comparison. Results are appended as JSONL as soon as a match
// finishes; rerunning with the same --out resumes and skips finished tasks.
//
// All instrumentation is observe-only: it reads actor/bot state after each
// tick, listens to existing engine events, and times BotBrain.update with
// performance.now(). It never calls the VM Math.random, never writes engine
// state, and never changes call order (checked by --no-observe reruns).
//
// Every task boots a fresh engine (new VM context, stage, nav, module state).
// Regression BENCH-DET-1 (2026-12-09): reusing one engine per worker leaked
// state between matches, so sh:s3-roller-wide:0:a on cfd3aebd5 scored
// 1647.29 (team-0 slot 0) alone but 1455.69 after sh:charger:3:b in the same
// worker. With dynamic task feeding the history differed between builds and
// produced fake A/B differences. --reuse-engine keeps the old path for
// debugging only and its results must not be used for comparisons.
//
// node bot-ab-bench.mjs --repo <checkout> --schedule tasks.json --out res.jsonl
//   [--workers 4] [--reuse-engine] [--trace w1,w2 --trace-out trace.jsonl]
//   [--trace-every 6] [--no-observe] [--only taskId,...]
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { parseArgs as parseCliArgs } from 'node:util';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData, threadId } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const __filename = fileURLToPath(import.meta.url);
const STEP = 1 / 60;
const CAMERA_HEIGHT = 24;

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
const r3 = n => Math.round(n * 1000) / 1000;

// H4 (PR #2099 external review): source-fixture.mjs honors
// INKWAVE_UPSTREAM_SOURCE / INKWAVE_BUILT_SITE from the environment, so a
// stray export could make a --repo candidate run load another checkout's
// game source while sourceIdentity still records the requested repo. Bind the
// fixture source to --repo explicitly: reject conflicting overrides, then pin
// the variables for worker processes (fixture reads them at import time).
export function pinRepoSourceEnv(repo, env = process.env) {
  const expected = path.join(path.resolve(repo), 'inkwave-public');
  assert.ok(!env.INKWAVE_BUILT_SITE, 'INKWAVE_BUILT_SITE conflicts with --repo: bench source must come from the requested checkout');
  if (env.INKWAVE_UPSTREAM_SOURCE) {
    assert.equal(path.resolve(env.INKWAVE_UPSTREAM_SOURCE), expected, 'INKWAVE_UPSTREAM_SOURCE must point at the --repo checkout (inkwave-public)');
  }
  env.INKWAVE_UPSTREAM_SOURCE = expected;
  delete env.INKWAVE_BUILT_SITE;
  return expected;
}

function parseArgs(args) {
  const { values } = parseCliArgs({ args, options: {
    repo: { type: 'string' }, schedule: { type: 'string' }, out: { type: 'string' },
    workers: { type: 'string', default: '1' }, label: { type: 'string', default: '' },
    'reuse-engine': { type: 'boolean', default: false }, 'no-observe': { type: 'boolean', default: false },
    'verify-observer': { type: 'boolean', default: false },
    trace: { type: 'string', default: '' }, 'trace-out': { type: 'string', default: '' },
    'trace-every': { type: 'string', default: '6' }, only: { type: 'string', default: '' },
  } });
  assert.ok(values.repo && values.schedule && values.out, '--repo, --schedule and --out are required');
  // External review H11: verifying the observer against a no-observe run is
  // vacuous, and against a reused engine compares history-dependent results.
  assert.ok(!(values['verify-observer'] && (values['no-observe'] || values['reuse-engine'])),
    '--verify-observer cannot be combined with --no-observe or --reuse-engine');
  const workers = Number(values.workers);
  assert.ok(Number.isSafeInteger(workers) && workers >= 1 && workers <= 16, 'workers 1..16');
  pinRepoSourceEnv(values.repo);
  return {
    repo: path.resolve(values.repo), schedule: path.resolve(values.schedule), out: path.resolve(values.out),
    workers, label: values.label, freshEngine: !values['reuse-engine'], observe: !values['no-observe'],
    trace: values.trace ? values.trace.split(',').filter(Boolean) : [], traceOut: values['trace-out'] ? path.resolve(values['trace-out']) : '',
    traceEvery: Math.max(1, Number(values['trace-every']) | 0), only: values.only ? new Set(values.only.split(',')) : null,
    verifyObserver: values['verify-observer'],
  };
}

export function sourceIdentity(repo, excludePaths = []) {
  // External review H6: identity inputs must be exact — a git/read failure
  // stops the run instead of silently weakening the identity, and untracked
  // paths come from -z output (porcelain quoting mangles non-ASCII names,
  // which previously made their contents vanish from the hash). Bench
  // outputs inside the measured checkout are excluded so split runs in one
  // checkout keep a single identity.
  const read = a => { const r = spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`sourceIdentity: git ${a.join(' ')} failed in ${repo}: ${(r.stderr || '').trim()}`);
    return r.stdout; };
  const status = read(['status', '--porcelain=v1', '--untracked-files=no']);
  const excluded = new Set(excludePaths.map(p => path.resolve(p)));
  const untracked = read(['status', '--porcelain=v1', '-z', '--untracked-files=all'])
    .split('\0').filter(l => l.startsWith('?? ')).map(l => l.slice(3))
    .filter(f => !excluded.has(path.resolve(repo, f))).sort();
  // Hash of the bot-relevant source so a dirty tree is still identifiable.
  const diff = read(['diff', 'HEAD', '--', 'inkwave-public', 'patches', 'scripts']);
  const untrackedSha256 = untracked.length ? untracked.reduce((h, f) => {
    h.update(f + '\0');
    try { h.update(fs.readFileSync(path.join(repo, f))); }
    catch (e) { throw new Error(`sourceIdentity: cannot read untracked file ${f} in ${repo}: ${e.message}`); }
    return h;
  }, createHash('sha256')).digest('hex') : null;
  return { sha: read(['rev-parse', 'HEAD']).trim(), trackedClean: status.trim() === '', dirtyDiffSha256: diff ? createHash('sha256').update(diff).digest('hex') : null,
    untrackedFiles: untracked, untrackedSha256 };
}

function makeHeadlessRenderer(THREE) {
  const state = { target: null, viewport: [0, 0, 1024, 1024], scissor: [0, 0, 1024, 1024], scissorTest: false };
  return {
    capabilities: { getMaxAnisotropy: () => 1 }, getRenderTarget: () => state.target, setRenderTarget(t) { state.target = t; },
    getViewport: o => o.set(...state.viewport), setViewport(...a) { state.viewport = a; },
    getScissor: o => o.set(...state.scissor), setScissor(...a) { state.scissor = a; },
    getScissorTest: () => state.scissorTest, setScissorTest(e) { state.scissorTest = e; },
    getClearColor: c => c.setHex(0), getClearAlpha: () => 1, setClearColor() {}, clear() {}, render() {}, THREE,
  };
}

async function bootEngine(repoRoot) {
  pinRepoSourceEnv(repoRoot);
  const { fixture } = await import(pathToFileURL(path.join(repoRoot, 'patches/splatoon3/tests/source-fixture.mjs')).href);
  const { adaptBuildSource } = await import(pathToFileURL(path.join(repoRoot, 'scripts/inkwave-source-composition.mjs')).href);
  const f = await fixture({
    fullRuntime: true, productionComposition: true, realProjectiles: true,
    adaptNative: adaptBuildSource, adaptRuntime: adaptBuildSource, vmMathRandom: mulberry32(1),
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
      export { specialGaugeLocked } from './patches/splatoon3/runtime/tacticooler-gauge.mjs';
      export { softPushActor } from './patches/splatoon3/runtime/movement-physics.mjs';
      export { NetSession } from './inkwave-public/src/net/session.js';
    `,
  });
  f.context.structuredClone = structuredClone;
  f.installRanked({ ...f.installedRuntime, G: f.G, Match: f.Match, BotBrain: f.BotBrain, NetSession: f.NetSession, structuredClone });
  class HeadlessPaint extends f.PaintSystem {
    _initGPU() { this.quads = 0; this.dryMesh = { visible: false }; this._dryU = { uDry: { value: 0 } }; }
    _pushQuad() {}
    _drawQuads() { this.quads = 0; }
  }
  // One observer per worker; it forwards to the match currently running.
  const env = { f, HeadlessPaint, seenActors: new WeakSet(), sink: null };
  if (typeof f.on === 'function') {
    f.on('damage', p => env.sink?.damage?.(p));
    f.on('splatted', p => env.sink?.splatted?.(p));
  }
  return env;
}

function newObs() {
  return { dmgTaken: 0, dmgDealt: 0, hits: 0, waterDeaths: 0, envDeaths: 0, aliveTicks: 0, fireTicks: 0, squidTicks: 0,
    movingTicks: 0, idleTicks: 0, inkEmptyFireTicks: 0, lowInkTicks: 0, enemyInkTicks: 0, submergedTicks: 0,
    distTravelled: 0, cpuMs: 0, modes: {}, lifeSec: [], _lifeStart: 0, _lastPos: null };
}

// H1 (PR #2099 external review): production playRankedEvents applies
// special-gain events to the dominated team's gauges
// (patches/splatoon3/runtime/ranked/install.mjs: alive, not remote, no active
// special, gauge not locked; Special Charge Up divides the base points and the
// gauge caps at specialCost()). The bench used to drop these events, so zones
// measurements delayed the losing team's specials versus production. Mirror
// the production conditions and order exactly (rankedGains first, then actors).
export function applySpecialGainEvent(actors, rankedGains, e, gaugeLocked) {
  rankedGains[e.team] += e.points;
  for (const a of actors) if (a.team === e.team && a.alive && !a.remote && !a.specialActive && !gaugeLocked(a)) a.special = Math.min(a.specialCost(), a.special + e.points / (a.s3?.modifiers?.specialCharge || 1));
}

// H2 (PR #2099 external review): production RankedEngine enters overtime at
// time-up when the losing team qualifies (ranked/engine.mjs beginOvertime)
// and ZonesRule.updateOvertime resolves it (retaken zones, 10s neutral, or the
// 300s limit). The bench loop used to stop at the regulation tick count and
// record winner=null for overtime games. Keep ticking while overtime is
// unresolved; the production 300s limit bounds every zones overtime.
export const ZONES_OVERTIME_LIMIT_SECONDS = 300;
export function shouldRunTick(tick, ticks, ranked) {
  return tick < ticks || (ranked !== null && ranked.winner === null && ranked.overtime);
}

// Ext2 review (Devin 4858637467 / HeyDeer 4858844049): Math.round(durationSec*60)
// can round DOWN for fractional-second zones tasks (20.001s -> 1200 ticks,
// ~0.001s of ranked clock left), so the loop ended before RankedEngine ever
// processed time-up: no winner, no overtime, and the save-time assert failed.
// Zones regulation ticks therefore round UP so the ranked clock is always run
// to zero and the engine's own time-up/overtime decision happens. Turf keeps
// the existing round-to-nearest tick count unchanged.
export function regulationTicks(mode, durationSec) {
  return mode === 'zones' ? Math.ceil(durationSec * 60) : Math.round(durationSec * 60);
}

// H3 (PR #2099 external review): production Match.update applies a soft push
// between every pair of living actors after all actor updates and before
// projectiles advance (inkwave-public/src/game/match.js, PLAYER.radius * 1.7).
// The bench omitted it, so close-contact positioning differed from production.
// Transcribed exactly, including the remote-side weightings.
export function softPushActors(actors, r, pushActor) {
  for (let i = 0; i < actors.length; i++) for (let j = i + 1; j < actors.length; j++) {
    const a = actors[i], b = actors[j];
    if (!a.alive || !b.alive) continue;
    const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, dy = b.pos.y - a.pos.y;
    const d2 = dx * dx + dz * dz;
    if (d2 < r * r && Math.abs(dy) < 1.2 && d2 > 1e-5) {
      const ka = a.remote ? 0 : b.remote ? 1 : 0.5, kb = b.remote ? 0 : a.remote ? 1 : 0.5;
      const d = Math.sqrt(d2), push = (r - d);
      if (pushActor) {
        // Ext2 (HeyDeer 4858844082): production adapter.mjs replaces the raw
        // displacement with world-aware softPushActor (bodyFits sub-steps), so
        // a push into a wall stops at the last fitting position instead of
        // penetrating. Delegate the same signed deltas; runMatch always
        // supplies the production callback bound to level physics + PLAYER.
        pushActor(a, -(dx / d) * push * ka, -(dz / d) * push * ka);
        pushActor(b, (dx / d) * push * kb, (dz / d) * push * kb);
      } else {
        a.pos.x -= (dx / d) * push * ka; a.pos.z -= (dz / d) * push * ka;
        b.pos.x += (dx / d) * push * kb; b.pos.z += (dz / d) * push * kb;
      }
    }
  }
}

function runMatch(env, task, opts, traceLines) {
  const { f, HeadlessPaint } = env;
  const { G, THREE } = f;
  const layout = f.MAP_LAYOUTS[task.stageId];
  assert.ok(layout, 'unknown stage ' + task.stageId);
  if (!env.stageCache) env.stageCache = new Map();
  let cached = env.stageCache.get(task.stageId);
  if (!cached) {
    const level = new f.Level(layout, f.map3ArtColliders(layout));
    const physics = new f.Physics(level);
    cached = { level, physics, nav: new f.NavGraph(level, physics) };
    env.stageCache.set(task.stageId, cached);
  }
  const { level, physics, nav } = cached;
  f.VM_MATH.random = mulberry32(task.seed);
  G.level = level; G.physics = physics; G.nav = nav;
  G.scene = new THREE.Scene();
  G.camera = { position: new THREE.Vector3(0, CAMERA_HEIGHT, 0) };
  G.time = 0; G.actors = [];
  if (!G.projectiles) G.projectiles = new f.Projectiles(G.scene);
  G.projectiles.clear();
  G.paint = new HeadlessPaint(makeHeadlessRenderer(THREE), level, { atlasSize: 1024, cell: 0.5 });

  let ranked = null, rankedWorld = null, rankedEffects = null, rankedGainsRef = null;
  if (task.mode === 'zones') {
    const stage = f.createRankedStage(G);
    ranked = new f.RankedEngine('zones', stage);
    // BENCH-m9 audit (adopted): production RankedEngine starts at 300s (ranked/engine.mjs
    // `this.time = 300`) and production install sets match.time = ranked.time
    // every tick (ranked/install.mjs). Bench matches are shortened, so start the
    // ranked clock at the task duration; otherwise a 90s zones bench ends with
    // ranked.time ~= 210, winner almost never resolves, and match.time stays
    // frozen at the initial duration (bots read G.match.time as time remaining).
    ranked.time = task.durationSec;
    const match = {
      mode: 'zones', opts: {}, state: 'playing', duration: task.durationSec, time: task.durationSec,
      actors: G.actors, ranked, rankedBarrierHits: [], rankedGains: [0, 0],
      playing: () => match.state === 'playing', canRespawn: () => match.state === 'playing',
      setState(s) { this.state = s; },
      playRankedEvents(events) {
        for (const e of events) {
          if (e?.kind === 'zone-capture') rankedWorld.captureZone(e.zone, e.team);
          if (e?.kind === 'special-gain') applySpecialGainEvent(match.actors, match.rankedGains, e, f.specialGaugeLocked);
        }
      },
    };
    rankedGainsRef = match.rankedGains;
    rankedWorld = new f.RankedWorld({ G, THREE, Physics: f.Physics, Hit: f.Hit }, match, stage);
    rankedEffects = f.createRankedEffects({ ...f.installedRuntime, G, THREE, Hit: f.Hit, emit: f.emit }, match);
    match.rankedWorld = rankedWorld; match.rankedEffects = rankedEffects;
    G.match = match;
  } else {
    assert.equal(task.mode, 'turf');
    G.match = { mode: 'turf', opts: {}, state: 'playing', duration: task.durationSec, time: task.durationSec,
      actors: G.actors, ranked: null, playing: () => G.match.state === 'playing', canRespawn: () => G.match.state === 'playing' };
  }

  const bots = [];
  const lineups = [task.team0, task.team1];
  for (let team = 0; team < 2; team++) {
    const pad = level.spawnPads[team];
    for (let slot = 0; slot < 4; slot++) {
      const weaponId = lineups[team][slot];
      const a = f.make(weaponId);
      assert.ok(!env.seenActors.has(a), 'fixture.make reused an actor');
      env.seenActors.add(a);
      delete a._integrate; delete a._finishFrame; delete a._spawnBarrier;
      a.team = team; a.slot = slot; a.nid = `${team}:${slot}`; a.isBot = true; a.alive = true; a.form = 'kid';
      const ang = (slot / 4) * Math.PI * 2 + 0.6;
      const px = pad.x ?? pad[0], py = pad.y ?? pad[1], pz = pad.z ?? pad[2];
      const sx = px + Math.cos(ang) * 1.2, sz = pz + Math.sin(ang) * 1.2, sy = level.groundHeight?.(sx, sz);
      a.spawnAt(new THREE.Vector3(sx, Number.isFinite(sy) ? sy : py, sz), team === 0 ? 0 : Math.PI);
      a.invuln = 0; a.kidT = 5;
      if (a.character) {
        a.character.actor = a; a.character.update = () => {};
        a.character.getMuzzle = out => out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
      }
      const b = new f.BotBrain(a, 'normal');
      a.bot = b;
      bots.push({ a, b, team, slot, weaponId, obs: newObs() });
    }
  }
  assert.equal(bots.length, 8);
  assert.equal(new Set(G.actors).size, 8, 'roster must hold eight unique actors');

  const observe = opts.observe;
  const byActor = new Map(bots.map(x => [x.a, x]));
  let tickNow = 0;
  env.sink = observe ? {
    damage({ victim, attacker, amount }) {
      const v = byActor.get(victim), k = byActor.get(attacker);
      const amt = Number(amount) || 0;
      if (v && v.a.alive !== false) v.obs.dmgTaken += amt;
      if (k && attacker !== victim && victim?.team !== attacker?.team) { k.obs.dmgDealt += amt; k.obs.hits++; }
    },
    splatted({ victim, attacker, cause }) {
      const v = byActor.get(victim); if (!v) return;
      if (cause === 'water') v.obs.waterDeaths++;
      else if (!attacker) v.obs.envDeaths++;
      v.obs.lifeSec.push(r3((tickNow - v.obs._lifeStart) * STEP));
    },
  } : null;
  const trace = traceLines && opts.trace.length ? new Set(opts.trace) : null;

  const ticks = regulationTicks(task.mode, task.durationSec);
  assert.ok(Number.isFinite(f.PLAYER?.radius), 'fixture must export PLAYER.radius for the production soft-push radius');
  assert.equal(typeof f.softPushActor, 'function', 'fixture must export the production world-aware softPushActor');
  const pushRadius = f.PLAYER.radius * 1.7; // Match.update soft-push radius
  let ticksRun = 0, botCpuMs = 0, tickCpuMs = 0;
  const tMatch = performance.now();
  for (let tick = 0; shouldRunTick(tick, ticks, ranked); tick++) {
    assert.ok(tick < ticks + ZONES_OVERTIME_LIMIT_SECONDS * 60 + 60, 'zones overtime exceeded the production 300s limit without a winner');
    ticksRun = tick + 1; tickNow = tick;
    G.time = tick * STEP;
    if (task.mode === 'turf') G.match.time = Math.max(0, task.durationSec - tick * STEP);
    const t0 = performance.now();
    if (rankedWorld) rankedWorld.beforeActors(ranked, STEP);
    for (let i = 0; i < bots.length; i++) {
      if (observe) {
        const s = performance.now(); bots[i].b.update(STEP); const d = performance.now() - s;
        bots[i].obs.cpuMs += d; botCpuMs += d;
      } else bots[i].b.update(STEP);
    }
    for (const { a } of bots) a.update(STEP);
    softPushActors(G.actors, pushRadius, (a, dx, dz) => f.softPushActor(physics, f.PLAYER, a, dx, dz));
    G.projectiles.update(STEP);
    if (ranked) {
      const frame = f.buildFrame(G.match, { ...f.installedRuntime, G, THREE });
      ranked.frame = frame; ranked.update(STEP, frame);
      G.match.time = ranked.time; // BENCH-m9 audit (adopted): mirror production (ranked/install.mjs `this.time = this.ranked.time`)
      const events = ranked.events.splice(0);
      G.match.playRankedEvents(events);
      rankedWorld.update(ranked, STEP); rankedEffects.update(STEP);
    }
    // Production order (runtime/clock.mjs): paint.advanceSimulation runs after
    // the match interval (including advanceRanked), not before ranked.
    G.paint.advanceSimulation(STEP);
    tickCpuMs += performance.now() - t0;
    if (observe) {
      for (const x of bots) {
        const { a, b, obs } = x;
        if (!a.alive) { obs._dead = true; obs._lastPos = null; continue; }
        if (obs._dead) { obs._dead = false; obs._lifeStart = tick; }
        obs.aliveTicks++;
        const sp = Math.hypot(a.vel.x, a.vel.z);
        const fire = !!a.intent?.fire, squid = !!a.intent?.squid;
        if (fire) obs.fireTicks++;
        if (squid) obs.squidTicks++;
        if (sp > 0.5) obs.movingTicks++;
        if (sp < 0.25 && !fire) obs.idleTicks++;
        if (fire && a.ink < 1) obs.inkEmptyFireTicks++;
        if (a.ink < 15) obs.lowInkTicks++;
        if (a.submerged) obs.submergedTicks++;
        if (a.onEnemy) obs.enemyInkTicks++;
        if (obs._lastPos) obs.distTravelled += Math.hypot(a.pos.x - obs._lastPos[0], a.pos.z - obs._lastPos[1]);
        obs._lastPos = [a.pos.x, a.pos.z];
        const m = b.mode ?? '?'; obs.modes[m] = (obs.modes[m] || 0) + 1;
        if (trace && trace.has(x.weaponId) && tick % opts.traceEvery === 0) {
          const wr = a.weaponRunner || {};
          traceLines.push(JSON.stringify({ task: task.taskId, nid: a.nid, w: x.weaponId, t: r3(tick * STEP),
            p: [r3(a.pos.x), r3(a.pos.y), r3(a.pos.z)], yaw: r3(a.yaw ?? 0), hp: r3(a.hp), ink: r3(a.ink), mode: b.mode,
            fire, squid, sub: !!a.submerged, sp: r3(sp), chg: wr.charging ? r3(wr.charge ?? wr.chargeT ?? 1) : 0,
            tgt: b.target?.nid ?? null, tgtD: b.target?.pos ? r3(Math.hypot(b.target.pos.x - a.pos.x, b.target.pos.z - a.pos.z)) : null,
            turf: r3(a.stats.turf) }));
        }
      }
    }
    if (ranked && ranked.winner !== null) break;
  }
  const wallMs = performance.now() - tMatch;
  env.sink = null;
  assert.equal(new Set(G.actors).size, 8, 'roster changed during match');
  assert.ok(!ranked || ranked.winner !== null, 'zones match ended without a winner');
  if (rankedWorld) rankedWorld.dispose();
  const counts = [0, 1].map(t => Number(G.paint.counts?.[t] ?? 0));
  return {
    taskId: task.taskId, pairId: task.pairId ?? null, workerThreadId: threadId, mode: task.mode, stageId: task.stageId, seed: task.seed,
    requestedSec: task.durationSec, ticksRun, teams: lineups.map(x => [...x]), teamOwnedCells: counts,
    winner: ranked ? ranked.winner : (counts[0] === counts[1] ? -1 : counts[0] > counts[1] ? 0 : 1),
    ranked: ranked ? { winner: ranked.winner, counts: [...ranked.counts], penalties: [...ranked.penalties], time: ranked.time, gains: [...rankedGainsRef] } : null,
    cpu: observe ? { botMs: r3(botCpuMs), tickMs: r3(tickCpuMs), wallMs: r3(wallMs), rssMB: Math.round(process.memoryUsage().rss / 1048576), heapMB: Math.round(process.memoryUsage().heapUsed / 1048576) } : null,
    bots: bots.map(({ a, team, slot, weaponId, obs }) => {
      const turf = a.stats?.turf;
      assert.ok(Number.isFinite(turf) && turf >= 0, 'missing or invalid engine paint credit');
      const base = { weaponId, team, slot, turf: Math.round(turf * 100) / 100, splats: a.stats.splats | 0, deaths: a.stats.deaths | 0, specials: a.stats.specials | 0 };
      if (!observe) return base;
      if (a.alive) obs.lifeSec.push(r3((ticksRun - obs._lifeStart) * STEP));
      const { _lifeStart, _lastPos, _dead, ...o } = obs;
      for (const k of ['dmgTaken', 'dmgDealt', 'distTravelled', 'cpuMs']) o[k] = r3(o[k]);
      return { ...base, ...o };
    }),
  };
}

function loadSchedule(file) {
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  const tasks = Array.isArray(s) ? s : s.tasks;
  assert.ok(Array.isArray(tasks) && tasks.length > 0, 'schedule has no tasks');
  assert.equal(new Set(tasks.map(t => t.taskId)).size, tasks.length, 'duplicate taskId');
  for (const t of tasks) {
    assert.ok(t.team0?.length === 4 && t.team1?.length === 4, 'tasks need two four-bot teams: ' + t.taskId);
    assert.ok(Number.isSafeInteger(t.seed), 'seed must be an integer');
    // BENCH-m9 audit (adopted): fail fast on fields the runner otherwise misinterprets.
    assert.ok(['turf', 'zones'].includes(t.mode), 'mode must be turf|zones: ' + t.taskId);
    assert.ok(Number.isFinite(t.durationSec) && t.durationSec > 0, 'durationSec must be > 0: ' + t.taskId);
    assert.ok(typeof t.stageId === 'string' && t.stageId.length > 0, 'stageId required: ' + t.taskId);
    assert.ok([...t.team0, ...t.team1].every(w => typeof w === 'string' && w.length > 0), 'weapon ids must be non-empty strings: ' + t.taskId);
  }
  return tasks;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let tasks = loadSchedule(opts.schedule);
  if (opts.only) {
    const known = new Set(tasks.map(t => t.taskId));
    const unknown = [...opts.only].filter(id => !known.has(id));
    assert.deepEqual(unknown, [], '--only contains unknown taskIds (typo?): ' + unknown.join(','));
    tasks = tasks.filter(t => opts.only.has(t.taskId));
  }
  const done = new Set();
  // Review p4-pre-m9 M1: resuming must not keep rows produced by another
  // schedule under the same taskId (e.g. seed 11 -> 99 kept the old rows).
  const byId = new Map(tasks.map(t => [t.taskId, t]));
  // External review round 2 (HeyDeer 4858844028): pairId and subjectTeam are
  // part of the identity too — correcting only those schedule fields must not
  // reuse stale rows (stats --subject would aggregate the old team).
  const matchId = r => JSON.stringify([r.mode, r.stageId, r.seed, r.requestedSec ?? r.durationSec, r.teams ?? [r.team0, r.team1], r.pairId ?? null, r.subjectTeam ?? null]);
  // External review H5: a crash mid-append leaves a truncated final line.
  // Truncate only that partial tail before resuming (a complete final record
  // without its newline is kept); corruption anywhere else is fatal, since
  // appending after it would strand an unparseable record mid-file.
  let truncateTo = null;
  if (fs.existsSync(opts.out)) {
    const buf = fs.readFileSync(opts.out);
    const segs = [];
    let start = 0;
    for (let i = 0; i <= buf.length; i++) {
      if (i === buf.length || buf[i] === 10) { segs.push([start, i]); start = i + 1; }
    }
    for (let k = 0; k < segs.length; k++) {
      const [a, b] = segs[k];
      const line = buf.toString('utf8', a, b);
      if (!line.trim()) continue;
      let r;
      try { r = JSON.parse(line); } catch (e) {
        const restBlank = segs.slice(k + 1).every(([x, y]) => !buf.toString('utf8', x, y).trim());
        if (!restBlank) throw new Error(`${opts.out} line ${k + 1} is corrupt (${e.message}); refusing to resume a damaged result file`);
        truncateTo = a;
        break;
      }
      if (!r.taskId) continue;
      const t = byId.get(r.taskId);
      if (t && matchId(r) !== matchId(t)) throw new Error(`${opts.out} holds ${r.taskId} from a different schedule; use a new --out`);
      done.add(r.taskId);
    }
  }
  const todo = tasks.filter(t => !done.has(t.taskId));
  const metaPath = opts.out.replace(/\.jsonl$/, '') + '.meta.jsonl';
  const ident = sourceIdentity(opts.repo, [opts.out, metaPath, ...(opts.traceOut ? [opts.traceOut] : [])]);
  const harnessSha256 = createHash('sha256').update(fs.readFileSync(__filename)).digest('hex');
  // External review H6: never append rows to a file whose recorded source
  // identity, observe mode, engine freshness or harness differs from this
  // run — stats would (rightly) refuse the mixture, but only after the fact.
  const identityOf = m => JSON.stringify([m.sha, m.trackedClean === false ? m.dirtyDiffSha256 : '', m.untrackedSha256 || '', m.harnessSha256 || '', m.observe, m.freshEngine]);
  // External review round 2 (Devin 4858636500 / HeyDeer 4858844010): apply
  // the same tail recovery to the meta file as to the result body. A crash
  // mid-append leaves a truncated final line; truncating only that partial
  // tail (a complete final record without its newline is kept) prevents the
  // next append from stranding a corrupt line mid-file, which stats would
  // then refuse as interior corruption. Corruption anywhere else is fatal.
  let truncateMetaTo = null;
  if (fs.existsSync(metaPath)) {
    const buf = fs.readFileSync(metaPath);
    const segs = [];
    let start = 0;
    for (let i = 0; i <= buf.length; i++) {
      if (i === buf.length || buf[i] === 10) { segs.push([start, i]); start = i + 1; }
    }
    const metas = [];
    for (let k = 0; k < segs.length; k++) {
      const [a, b] = segs[k];
      const line = buf.toString('utf8', a, b);
      if (!line.trim()) continue;
      let m = null;
      try { m = JSON.parse(line); } catch { /* corrupt, handled below */ }
      if (!m || m.kind !== 'meta') {
        const restBlank = segs.slice(k + 1).every(([x, y]) => !buf.toString('utf8', x, y).trim());
        if (!restBlank) throw new Error(`${metaPath} line ${k + 1} is corrupt; refusing to resume a damaged meta file`);
        truncateMetaTo = a;
        break;
      }
      metas.push(m);
    }
    if (!metas.length) throw new Error(`${metaPath} exists but holds no valid meta record; refusing to resume`);
    const cur = identityOf({ ...ident, harnessSha256, observe: opts.observe, freshEngine: opts.freshEngine });
    for (const m of metas) if (identityOf(m) !== cur)
      throw new Error(`${opts.out} was produced under a different source identity, observe mode or harness; use a new --out`);
    if (truncateMetaTo !== null) fs.truncateSync(metaPath, truncateMetaTo);
  } else if (done.size) {
    // External review round 3 (HeyDeer 4860854294 / CodeRabbit 4860547086):
    // reusable rows without their receipt have unknown provenance. Stamping
    // a fresh receipt onto them would let stats treat old rows as measured
    // by the current source/harness. A new or empty output (done empty) is
    // still allowed.
    throw new Error(`${opts.out} holds ${done.size} reusable row(s) but ${metaPath} is missing; refusing to reuse rows of unknown provenance — restore the .meta.jsonl or use a new --out`);
  }
  // External review round 3 (CodeRabbit 4860547035): only now — after the
  // receipt identity and capture settings have passed validation — may the
  // result file be mutated (partial-tail truncation / newline repair). A
  // rejected resume must leave the artifact byte-identical.
  if (truncateTo !== null) fs.truncateSync(opts.out, truncateTo);
  if (fs.existsSync(opts.out)) { const buf = fs.readFileSync(opts.out); if (buf.length && buf[buf.length - 1] !== 10) fs.appendFileSync(opts.out, '\n'); }
  const meta = { kind: 'meta', label: opts.label, repo: opts.repo, ...ident, schedule: path.basename(opts.schedule),
    scheduleSha256: createHash('sha256').update(fs.readFileSync(opts.schedule)).digest('hex'),
    harnessSha256,
    observe: opts.observe, freshEngine: opts.freshEngine, workers: opts.workers, host: os.hostname(), node: process.version, startedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  // A kept complete final meta record may lack its newline; terminate it
  // before appending so the new record is not glued onto it.
  if (fs.existsSync(metaPath)) { const buf = fs.readFileSync(metaPath); if (buf.length && buf[buf.length - 1] !== 10) fs.appendFileSync(metaPath, '\n'); }
  fs.appendFileSync(metaPath, JSON.stringify(meta) + '\n');
  console.error(`[${opts.label || 'bench'}] ${todo.length}/${tasks.length} tasks to run (sha ${ident.sha?.slice(0, 9)}${ident.trackedClean && !ident.untrackedFiles?.length ? '' : ' DIRTY'})`);
  const n = Math.min(opts.workers, Math.max(1, todo.length));
  const queue = [...todo];
  let finished = 0;
  const tStart = performance.now();
  const traceFd = opts.traceOut ? fs.openSync(opts.traceOut, 'a') : null;
  const wopts = { observe: opts.observe, trace: opts.trace, traceEvery: opts.traceEvery, freshEngine: opts.freshEngine };
  const onResult = msg => {
    if (msg.trace && traceFd !== null) fs.writeSync(traceFd, msg.trace.join('\n') + (msg.trace.length ? '\n' : ''));
    // External review H8: persist the schedule's subjectTeam with the row so
    // stats --subject can select the subject side (and refuse legacy rows
    // that lack it) instead of silently aggregating both teams.
    const subj = byId.get(msg.result.taskId)?.subjectTeam;
    fs.appendFileSync(opts.out, JSON.stringify({ ...msg.result, label: opts.label, sha: ident.sha, subjectTeam: subj ?? null }) + '\n');
    finished++;
    if (finished % 10 === 0 || finished === todo.length) console.error(`[${opts.label || 'bench'}] ${finished}/${todo.length} (${((performance.now() - tStart) / 1000).toFixed(0)}s)`);
  };
  // Regression BENCH-MEM-1 (2026-12-09): booting a fresh engine per task
  // inside one long-lived worker kept every old VM context reachable and the
  // worker died with ERR_WORKER_OUT_OF_MEMORY after ~70 matches (mid-sh A run,
  // 290/544). Each task now runs in its own worker thread, which is torn down
  // afterwards, so engine state can neither leak (BENCH-DET-1) nor accumulate.
  const runOne = task => new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: { repo: opts.repo, opts: wopts, task }, execArgv: ['--experimental-vm-modules', '--no-warnings'] });
    let got = false;
    // The parent tears the worker down once the result arrived (the engine may
    // keep handles alive, and process.exit in the worker could drop the message).
    w.on('message', msg => { got = true; onResult(msg); w.terminate(); });
    w.on('error', reject);
    w.on('exit', code => got ? resolve() : reject(new Error(`worker for ${task.taskId} exited ${code} without a result`)));
  });
  const lane = async () => { for (let t = queue.shift(); t; t = queue.shift()) await runOne(t); };
  const persistentLane = () => new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: { repo: opts.repo, opts: wopts }, execArgv: ['--experimental-vm-modules', '--no-warnings'] });
    const feed = () => { const t = queue.shift(); w.postMessage(t || null); };
    w.on('message', msg => { if (msg === 'ready') return feed(); onResult(msg); feed(); });
    w.on('error', reject);
    w.on('exit', code => code === 0 ? resolve() : reject(new Error('worker exited ' + code)));
  });
  await Promise.all(Array.from({ length: n }, () => opts.freshEngine ? lane() : persistentLane()));
  if (traceFd !== null) fs.closeSync(traceFd);
  // BENCH-m9 audit (adopted): --verify-observer runs the same tasks with --no-observe
  // into a temp file and asserts identical per-actor outcomes.
  if (opts.verifyObserver) {
    const ids = tasks.map(t => t.taskId);
    // External review round 2 (HeyDeer 4858844100): keep verify outputs
    // outside the measured checkout. Left beside --out inside the repo they
    // entered the next sourceIdentity and made this same measurement refuse
    // to resume itself.
    const vdir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-ab-verify-'));
    const tmpOut = path.join(vdir, 'verify-noobs.jsonl');
    // External review round 3 (HeyDeer 4860854320): clean up in finally so
    // a failed rerun/comparison propagates its error without leaking the
    // temp directory.
    try {
    const r = spawnSync(process.execPath, [__filename, '--repo', opts.repo, '--schedule', opts.schedule, '--out', tmpOut,
      '--workers', String(opts.workers), '--label', (opts.label || 'bench') + ':verify-noobs', '--no-observe',
      '--only', ids.join(',')], { encoding: 'utf8', stdio: 'inherit' });
    assert.equal(r.status, 0, '--verify-observer: no-observe rerun failed');
    const readById = f => { const m = new Map(); for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (!l.trim()) continue; const x = JSON.parse(l); if (x.taskId) m.set(x.taskId, x); } return m; };
    const obs = readById(opts.out), noobs = readById(tmpOut);
    const base = r => JSON.stringify({ mode: r.mode, stageId: r.stageId, seed: r.seed, ticksRun: r.ticksRun, teams: r.teams,
      teamOwnedCells: r.teamOwnedCells, winner: r.winner, ranked: r.ranked,
      bots: [...r.bots].sort((a, b) => a.team - b.team || a.slot - b.slot)
        .map(b => ({ w: b.weaponId, team: b.team, slot: b.slot, turf: b.turf, splats: b.splats, deaths: b.deaths, specials: b.specials })) });
    let checked = 0;
    for (const id of ids) {
      // Review p4-R2-m3 L3 / p4-R3-m6: a task without an observed result is a failed check, not a skip.
      assert.ok(obs.has(id), '--verify-observer: missing observed result for ' + id);
      assert.ok(noobs.has(id), '--verify-observer: missing no-observe result for ' + id);
      assert.equal(base(noobs.get(id)), base(obs.get(id)), '--verify-observer: observer changed outcome for ' + id);
      checked++;
    }
    assert.ok(checked > 0, '--verify-observer: no tasks checked (empty out?)');
    console.error(`[verify-observer] PASS ${checked} tasks identical with/without observer`);
    } finally {
      try { fs.rmSync(vdir, { recursive: true, force: true }); } catch {}
    }
  }
}

if (!isMainThread) {
  const { repo, opts, task } = workerData;
  if (task) {
    // One task per worker thread (fresh engine; see BENCH-DET-1 / BENCH-MEM-1).
    const env = await bootEngine(repo);
    const traceLines = opts.trace?.length ? [] : null;
    try {
      parentPort.postMessage({ result: runMatch(env, task, opts, traceLines), trace: traceLines });
    } catch (e) { console.error('task ' + task.taskId + ' failed: ' + (e?.stack || e)); process.exit(3); }
  } else {
  // --reuse-engine debugging path only: one engine for many tasks (history-dependent).
  const env = await bootEngine(repo);
  parentPort.on('message', t => {
    if (t === null) { process.exit(0); }
    try {
      const traceLines = opts.trace?.length ? [] : null;
      parentPort.postMessage({ result: runMatch(env, t, opts, traceLines), trace: traceLines });
    } catch (e) { console.error('task ' + t.taskId + ' failed: ' + (e?.stack || e)); process.exit(3); }
  });
  parentPort.postMessage('ready');
  }
} else if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  await main();
}
