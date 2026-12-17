#!/usr/bin/env node
// Solo turf-paint probe (2026-12-15). One team-0 BotBrain paints alone on a
// bundled fallback layout for `--seconds` with no opponent, so it stays in its
// paint behaviour. Production-composed rules, headless paint grid (0.5 m
// cells), fixed 60 Hz ticks, one worker per task (see BENCH-DET-1 in
// bot-4v4-paint.mjs). Reports the engine turf credit (a.stats.turf), the
// team-owned cells, and per-shot diagnostics: shots, pitch at the shot, the
// charge at release (chargers), where the paint landed (splats by distance),
// why a ready weapon did not fire (idleReadyS) and the distance the bot moved.
// Charger lines do not go through the projectile list, so `shots` is 0 for
// chargers: use `releases`. REL_LOG=1 adds a per-release log (charge, pitch,
// paint claimed until the next release); TRACE=<seconds> prints the bot state.
// Bot logic measurement, not retail Splatoon 3 data.
//
// node --experimental-vm-modules scripts/benchmarks/bot-solo-paint.mjs \
//   --weapons s3-blaster-long,charger --stages tidewater,kelpline --seeds 1,2 --seconds 30 [--out file.json]
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const __filename = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const STEP = 1 / 60;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function headlessRenderer(THREE) {
  const s = { target: null, viewport: [0, 0, 1024, 1024], scissor: [0, 0, 1024, 1024], scissorTest: false };
  return {
    capabilities: { getMaxAnisotropy: () => 1 }, getRenderTarget: () => s.target, setRenderTarget(t) { s.target = t; },
    getViewport: (o) => o.set(...s.viewport), setViewport(...a) { s.viewport = a; }, getScissor: (o) => o.set(...s.scissor),
    setScissor(...a) { s.scissor = a; }, getScissorTest: () => s.scissorTest, setScissorTest(e) { s.scissorTest = e; },
    getClearColor: (c) => c.setHex(0), getClearAlpha: () => 1, setClearColor() {}, clear() {}, render() {}, THREE,
  };
}

async function runTask(repo, task) {
  const { fixture } = await import(pathToFileURL(path.join(repo, 'patches/splatoon3/tests/source-fixture.mjs')).href);
  const { adaptBuildSource } = await import(pathToFileURL(path.join(repo, 'scripts/inkwave-source-composition.mjs')).href);
  const f = await fixture({
    fullRuntime: true, productionComposition: true, realProjectiles: true,
    adaptNative: adaptBuildSource, adaptRuntime: adaptBuildSource, vmMathRandom: mulberry32(task.seed),
    extraExports: `
      export { BotBrain } from './inkwave-public/src/game/bots.js';
      export { NavGraph } from './inkwave-public/src/game/nav.js';
      export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
      export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
    `,
  });
  class HeadlessPaint extends f.PaintSystem {
    _initGPU() { this.quads = 0; this.dryMesh = { visible: false }; this._dryU = { uDry: { value: 0 } }; }
    _pushQuad() {}
    _drawQuads() { this.quads = 0; }
  }
  const { G, THREE } = f;
  const layout = f.MAP_LAYOUTS[task.stage];
  const level = new f.Level(layout, f.map3ArtColliders(layout));
  const physics = new f.Physics(level);
  G.level = level; G.physics = physics; G.nav = new f.NavGraph(level, physics);
  G.scene = new THREE.Scene(); G.camera = { position: new THREE.Vector3(0, 24, 0) };
  G.time = 0; G.actors = [];
  G.projectiles = new f.Projectiles(G.scene); G.projectiles.clear();
  G.paint = new HeadlessPaint(headlessRenderer(THREE), level, { atlasSize: 1024, cell: 0.5 });
  // Overpaint: turf cells a splat lands on that were already this team's colour.
  // Own cells in the splat's box are swapped to a sentinel before the real
  // _cpuSplat runs; the ones it repaints were inside the splat shape.
  const over = { own: 0, fresh: 0 };
  { const P0 = G.paint, cpu = P0._cpuSplat, SENT = 255, buf = [];
    P0._cpuSplat = function (f, lu, lv, r, team, ...rest) {
      const val = team + 1; buf.length = 0;
      if (r > 0.02) {
        const ext = r * 4;
        const i0 = Math.max(0, Math.floor((lu - ext) / f.cu)), i1 = Math.min(f.nu - 1, Math.floor((lu + ext) / f.cu));
        const j0 = Math.max(0, Math.floor((lv - ext) / f.cv)), j1 = Math.min(f.nv - 1, Math.floor((lv + ext) / f.cv));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = f.grid + j * f.nu + i; if (this.grid[k] === val) { this.grid[k] = SENT; buf.push(k); } }
      }
      let claimed = cpu.call(this, f, lu, lv, r, team, ...rest);
      const cellA = f.cu * f.cv;
      for (const k of buf) {
        if (this.grid[k] === val) { claimed -= cellA; if (f.turf && !this.dead[k]) { this.counts[team]--; if (team === 0) over.own += cellA; } }
        else this.grid[k] = val;
      }
      if (buf.length) delete this.counts[SENT - 1];
      if (team === 0 && f.turf) over.fresh += claimed;
      return claimed;
    };
  }
  G.match = { mode: 'turf', opts: {}, state: 'playing', duration: 180, time: 180, actors: G.actors, ranked: null,
    playing: () => G.match.state === 'playing', canRespawn: () => G.match.state === 'playing' };
  f.VM_MATH.random = mulberry32(task.seed);

  const a = f.make(task.weapon);
  delete a._integrate; delete a._finishFrame; delete a._spawnBarrier;
  a.team = 0; a.slot = 0; a.nid = '0:0'; a.isBot = true; a.alive = true; a.form = 'kid';
  const pad = level.spawnPads[0];
  const sy = level.groundHeight?.(pad.x, pad.z);
  a.spawnAt(new THREE.Vector3(pad.x, Number.isFinite(sy) ? sy : pad.y, pad.z), 0);
  a.invuln = 0; a.kidT = 5;
  a.character.actor = a; a.character.update = () => {};
  a.character.getMuzzle = (out) => out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
  const b = new f.BotBrain(a, 'normal'); a.bot = b;

  // Per-shot diagnostics: count main-weapon emissions by this actor (not ghosts or sub/special rounds).
  const shots = []; const P = G.projectiles, push = P._push;
  P._push = function (p, ...rest) {
    if (p?.owner === a && !p.ghost && (p.wid === a.weaponId || p.wid === a.weapon?.id) && G.time - (shots.at(-1)?.t ?? -1) > 1 / 30) {
      const wr = a.weaponRunner;
      shots.push({ t: G.time, pitch: a.aimPitch, charge: wr?.lastCharge ?? wr?.charge ?? null, form: a.form, ink: a.ink });
    }
    return push.call(this, p, ...rest);
  };
  // Where the paint lands: every team-0 gameplay splat (solo, so all are this bot's), binned by distance from the bot.
  const BINS = [3, 8, 13, Infinity]; const splatBins = BINS.map(() => ({ n: 0, claimed: 0, wasted: 0 }));
  const splat = G.paint.splat;
  G.paint.splat = function (center, radius, team, opts = {}) {
    const claimed = splat.call(this, center, radius, team, opts);
    if (team === 0 && !opts.cosmetic && radius >= 0.3) {
      const d = Math.hypot(center.x - a.pos.x, center.z - a.pos.z);
      const bin = splatBins[BINS.findIndex(x => d < x)];
      bin.n++; bin.claimed += claimed; if (claimed <= 0) bin.wasted++;
      if (relLog.length) relLog.at(-1).claimed += claimed;
    }
    return claimed;
  };
  let moved = 0, squidT = 0, prev = a.pos.clone(), chargeMax = 0, releases = [];
  let wasCharging = false, lastCharge = 0; const idle = {}; const relLog = [];
  const ticks = Math.round(task.seconds * 60);
  for (let tick = 0; tick < ticks; tick++) {
    G.time = tick * STEP; G.match.time = Math.max(0, 180 - G.time);
    b.update(STEP);
    // Why a ready weapon is not firing this tick (first matching reason).
    if (!(a.weaponRunner?.cooldown > 0) && !a.intent.fire && !a.weaponRunner?.charging) {
      const why = b._blasterAiState?.microRecover ? 'microRecover'
        : b.mode !== 'paint' ? `mode:${b.mode}`
        : b._turfPaintNeedPaint === false ? 'noNeedPaint'
        : b._turfPaintPitchReady === false ? 'pitchNotReady'
        : (b.paintPause || 0) > 0 ? 'paintPause'
        : a.form === 'squid' ? 'squid'
        : b._blasterAiState?.scanNeed >= 0 && b._blasterAiState.scanNeed < 0.18 ? 'scanOwnInk'
        : Number.isFinite(b._blasterAiState?.scanYaw) && Math.abs(Math.atan2(Math.sin(a.aimYaw - b._blasterAiState.scanYaw), Math.cos(a.aimYaw - b._blasterAiState.scanYaw))) >= 0.22 ? 'yawWait'
        : 'other';
      idle[why] = (idle[why] || 0) + STEP;
    }
    a.update(STEP); P.update(STEP); G.paint.advanceSimulation(STEP);
    if (process.env.TRACE && tick % Math.round(60 * Number(process.env.TRACE)) === 0) {
      const goal = b.path?.at?.(-1);
      console.error(`T ${G.time.toFixed(1)} pos ${a.pos.x.toFixed(1)},${a.pos.z.toFixed(1)} form ${a.form} chg ${a.weaponRunner?.charging ? (a.weaponRunner.charge ?? 0).toFixed(2) : '-'} ink ${a.ink.toFixed(0)} mode ${b.mode} goal ${goal ? `${goal.x?.toFixed?.(1)},${goal.z?.toFixed?.(1)}` : '-'} gt ${a.groundTeam} near ${b._turfMultiCache?.nearOwn?.toFixed?.(2)} mid ${b._turfMultiCache?.midOwn?.toFixed?.(2)} adv ${(b._chargerAdvanceT || 0).toFixed(2)} noProg ${(b.noProg||0).toFixed(2)} path ${b.path?.length} vel ${Math.hypot(a.vel?.x||0,a.vel?.z||0).toFixed(2)} mv ${a.intent.moveX?.toFixed?.(2)},${a.intent.moveZ?.toFixed?.(2)}`);
    }
    moved += Math.hypot(a.pos.x - prev.x, a.pos.z - prev.z); prev.copy(a.pos);
    if (a.form === 'squid') squidT += STEP;
    const wr = a.weaponRunner;
    if (wr?.charging) { lastCharge = wr.charge ?? 0; chargeMax = Math.max(chargeMax, lastCharge); }
    if (wasCharging && !wr?.charging) {
      releases.push(lastCharge);
      if (process.env.REL_LOG) relLog.push({ t: +G.time.toFixed(2), charge: +lastCharge.toFixed(2), pitch: +a.aimPitch.toFixed(3), yaw: +a.aimYaw.toFixed(2), x: +a.pos.x.toFixed(1), z: +a.pos.z.toFixed(1), claimed: 0 });
    }
    wasCharging = !!wr?.charging;
  }
  const pitches = shots.map(s => s.pitch).sort((x, y) => x - y);
  const q = (arr, k) => arr.length ? +arr[Math.min(arr.length - 1, Math.floor(k * arr.length))].toFixed(3) : null;
  const gaps = shots.slice(1).map((s, i) => s.t - shots[i].t);
  return {
    weapon: task.weapon, stage: task.stage, seed: task.seed, seconds: task.seconds,
    turf: Math.round(a.stats?.turf ?? 0), ownedCells: Number(G.paint.counts?.[0] ?? 0),
    shots: shots.length, shotsPerSec: +(shots.length / task.seconds).toFixed(2),
    medianGap: gaps.length ? +gaps.sort((x, y) => x - y)[Math.floor(gaps.length / 2)].toFixed(3) : null,
    pitchP10: q(pitches, 0.1), pitchP50: q(pitches, 0.5), pitchP90: q(pitches, 0.9),
    releases: releases.length, releaseChargeP50: q([...releases].sort((x, y) => x - y), 0.5),
    fullChargeShare: releases.length ? +(releases.filter(c => c >= 0.99).length / releases.length).toFixed(2) : null,
    splats: Object.fromEntries(splatBins.map((b, i) => [`<${BINS[i]}m`, { n: b.n, claimed: Math.round(b.claimed), wastedShare: b.n ? +(b.wasted / b.n).toFixed(2) : null }])),
    idleReadyS: Object.fromEntries(Object.entries(idle).map(([k, v]) => [k, +v.toFixed(1)])),
    ...(process.env.REL_LOG ? { relLog: relLog.map(r => ({ ...r, claimed: Math.round(r.claimed) })) } : {}),
    moved: Math.round(moved), squidS: +squidT.toFixed(1), inkEnd: Math.round(a.ink),
    overpaintM2: Math.round(over.own), freshM2: Math.round(over.fresh), overpaintShare: over.own + over.fresh > 0 ? +(over.own / (over.own + over.fresh)).toFixed(3) : null,
  };
}

if (!isMainThread) {
  runTask(workerData.repo, workerData.task).then(r => parentPort.postMessage({ ok: true, r }), e => parentPort.postMessage({ ok: false, e: e.stack || String(e) }));
} else {
  const { values } = parseArgs({ options: {
    weapons: { type: 'string', default: 's3-blaster-long,charger' }, stages: { type: 'string', default: 'tidewater,kelpline,halyard,cargo,scorch' },
    seeds: { type: 'string', default: '1,2' }, seconds: { type: 'string', default: '30' }, repo: { type: 'string', default: ROOT },
    workers: { type: 'string', default: String(Math.min(4, os.availableParallelism())) }, out: { type: 'string' } } });
  const tasks = [];
  for (const weapon of values.weapons.split(',')) for (const stage of values.stages.split(',')) for (const seed of values.seeds.split(',').map(Number))
    tasks.push({ weapon, stage, seed, seconds: Number(values.seconds) });
  const results = []; let next = 0;
  const one = (task) => new Promise((resolve) => {
    const w = new Worker(__filename, { workerData: { repo: path.resolve(values.repo), task }, execArgv: ['--experimental-vm-modules'] });
    w.once('message', (m) => { if (m.ok) results.push(m.r); else console.error(task.weapon, task.stage, m.e); resolve(); });
    w.once('error', (e) => { console.error(task.weapon, task.stage, e); resolve(); });
  });
  await Promise.all(Array.from({ length: Number(values.workers) }, async () => { while (next < tasks.length) await one(tasks[next++]); }));
  results.sort((x, y) => x.weapon.localeCompare(y.weapon) || x.stage.localeCompare(y.stage) || x.seed - y.seed);
  for (const r of results) console.log(JSON.stringify(r));
  const by = new Map();
  for (const r of results) { const s = by.get(r.weapon) || { n: 0, turf: 0, shots: 0 }; s.n++; s.turf += r.turf; s.shots += r.shots; by.set(r.weapon, s); }
  for (const [w, s] of by) console.log(`SUMMARY ${w} runs=${s.n} meanTurf=${Math.round(s.turf / s.n)} meanShots=${Math.round(s.shots / s.n)}`);
  if (values.out) fs.writeFileSync(values.out, JSON.stringify({ scope: 'solo bot paint, headless production composition, fallback layouts; not retail data', results }, null, 2) + '\n');
}
