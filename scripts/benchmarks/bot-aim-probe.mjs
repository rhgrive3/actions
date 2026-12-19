#!/usr/bin/env node
// Bot aim probe: how fast and how accurately one Bot shoots a scripted, non-shooting "player"
// target (the player's view of Bot aim). Observation only; the Bot runs the production
// composed runtime at a fixed 60 Hz step with a seeded Math.random.
//
// Each trial puts the Bot on a random open nav spot and the target at a random spot in line of
// sight (distance = dist-frac x the Bot weapon range). The target then
//   still        stands still
//   strafe       strafes left/right, flipping direction every 0.25-0.8 s (A-D strafing)
//   strafejump   strafes and hops every 0.5-1.0 s
//   peek         stands still, visible for 0.8 s then out of sight for 0.9 s, repeated (cover peeks)
// Per trial (peek: per re-appearance) it records the time to the first shot, first hit and kill,
// and the hit share of shots fired while the target was in sight.
//
// Example:
//   node scripts/benchmarks/bot-aim-probe.mjs --weapons shooter,s3-shooter-quickmiddle \
//     --difficulties easy,normal,hard --patterns still,strafe,peek --seeds 1-8 --trials 12 --workers 4
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const __filename = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const STEP = 1 / 60;
const TRIAL_S = 4;          // a still/strafe trial ends at the kill or after this long
const GAP_S = 0.6;          // target absent between trials (the Bot forgets it)
const PEEK_SHOW = 0.8, PEEK_HIDE = 0.9, PEEK_CYCLES = 4;

function headlessRenderer(THREE) {
  const st = { t: null, vp: [0, 0, 1024, 1024], sc: [0, 0, 1024, 1024], st: false };
  return {
    capabilities: { getMaxAnisotropy: () => 1 }, getRenderTarget: () => st.t, setRenderTarget(t) { st.t = t; },
    getViewport: (o) => o.set(...st.vp), setViewport(...a) { st.vp = a; }, getScissor: (o) => o.set(...st.sc),
    setScissor(...a) { st.sc = a; }, getScissorTest: () => st.st, setScissorTest(e) { st.st = e; },
    getClearColor: (c) => c.setHex(0), getClearAlpha: () => 1, setClearColor() {}, clear() {}, render() {}, THREE,
  };
}

async function runTask(task) {
  const { fixture } = await import(pathToFileURL(path.join(task.repoRoot, 'patches/splatoon3/tests/source-fixture.mjs')).href);
  const { adaptBuildSource } = await import(pathToFileURL(path.join(task.repoRoot, 'scripts/inkwave-source-composition.mjs')).href);
  const f = await fixture({
    fullRuntime: true, productionComposition: true, realProjectiles: true,
    adaptNative: adaptBuildSource, adaptRuntime: adaptBuildSource, vmMathRandom: mulberry32(1),
    extraExports: `
      export { BotBrain } from './inkwave-public/src/game/bots.js';
      export { NavGraph } from './inkwave-public/src/game/nav.js';
      export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
      export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
      export { installRanked } from './patches/splatoon3/runtime/ranked/install.mjs';
      export { Match } from './inkwave-public/src/game/match.js';
      export { NetSession } from './inkwave-public/src/net/session.js';
    `,
  });
  f.context.structuredClone = structuredClone;
  f.installRanked({ ...f.installedRuntime, G: f.G, Match: f.Match, BotBrain: f.BotBrain, NetSession: f.NetSession, structuredClone });
  class HeadlessPaint extends f.PaintSystem {
    _initGPU() { this.quads = 0; this.dryMesh = { visible: false }; this._dryU = { uDry: { value: 0 } }; }
    _pushQuad() {} _drawQuads() { this.quads = 0; }
  }
  const { G, THREE } = f;
  const layout = f.MAP_LAYOUTS[task.stage];
  const level = new f.Level(layout, f.map3ArtColliders(layout));
  const physics = new f.Physics(level);
  const nav = new f.NavGraph(level, physics);
  f.VM_MATH.random = mulberry32(task.seed);
  const rnd = mulberry32(task.seed * 7919 + 17);   // probe's own RNG (placement, target script)
  G.level = level; G.physics = physics; G.nav = nav;
  G.scene = new THREE.Scene(); G.camera = { position: new THREE.Vector3(0, 24, 0) };
  G.time = 0; G.actors = [];
  if (!G.projectiles) G.projectiles = new f.Projectiles(G.scene);
  G.projectiles.clear();
  G.paint = new HeadlessPaint(headlessRenderer(THREE), level, { atlasSize: 1024, cell: 0.5 });
  G.match = { mode: 'turf', opts: { mapId: task.stage, teamSize: 1 }, state: 'playing', duration: 9999, time: 9999,
    actors: G.actors, ranked: null, playing: () => true, canRespawn: () => false };

  const mk = (weapon, team) => {
    const a = f.make(weapon);
    delete a._integrate; delete a._finishFrame; delete a._spawnBarrier;
    a.team = team; a.slot = 0; a.nid = `${team}:0`; a.alive = true; a.form = 'kid';
    if (a.character) {
      a.character.actor = a; a.character.update = () => {};
      a.character.getMuzzle = (out) => out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
    }
    return a;
  };
  const bot = mk(task.weapon, 0); bot.isBot = true;
  const brain = new f.BotBrain(bot, task.difficulty); bot.bot = brain;
  const tgt = mk('shooter', 1); tgt.isBot = false;
  const range = Math.max(3, brain._range?.() || bot.weapon?.range || 8);

  // Peek: the target's body is out of sight while hidden (perception and LOS checks only).
  let hidden = false;
  const origLos = physics.los.bind(physics);
  physics.los = (from, to, ...rest) => {
    if (hidden && Math.hypot(to.x - tgt.pos.x, to.z - tgt.pos.z) < 1.6 && Math.abs(to.y - tgt.pos.y) < 2.5) return false;
    return origLos(from, to, ...rest);
  };
  const hasLos = (p, q) => origLos(new THREE.Vector3(p.x, p.y + 1.3, p.z), new THREE.Vector3(q.x, q.y + 1.0, q.z));

  let tick = 0, phase = null;
  const shots = [];          // ticks of Bot main-weapon volleys
  let dmgLog = [];           // [tick, dmg]
  // only shots at the target (the Bot is fighting it), not painting shots
  // Weapons spawn their projectiles before emitting weapon:fire, so this tick's Bot projectiles wait
  // in `pendingProj` and are tied to the shot when the event arrives.
  let pendingProj = [], pendingTick = -1;
  f.on('weapon:fire', (ev) => {
    if (ev.actor !== bot || brain.target !== tgt || brain.mode !== 'fight') return;
    if (shots[shots.length - 1] !== tick) shots.push(tick);
    if (pendingTick === tick) for (const p of pendingProj) projShot.set(p, tick);
    pendingProj = [];
  });
  // projectile -> shot attribution (as in bot-duel-1v1): a shot hits when one of its projectiles damages the target
  const projShot = new WeakMap();
  let stepping = null;
  let shotHit = new Set();
  const origPush = G.projectiles._push;
  G.projectiles._push = function (p) {
    const r = origPush.call(this, p);
    if (p.owner === bot) {
      if (shots.length && shots[shots.length - 1] === tick) projShot.set(p, tick); // spawned after this tick's event
      else { if (pendingTick !== tick) { pendingProj = []; pendingTick = tick; } pendingProj.push(p); }
    }
    return r;
  };
  const origStep = G.projectiles._step;
  G.projectiles._step = function (p, dt) { stepping = p; try { return origStep.call(this, p, dt); } finally { stepping = null; } };
  const origHit = G.projectiles.applyHit;
  G.projectiles.applyHit = function (attacker, victim, dmg, wid) {
    const before = victim?.hp, inv = victim?.invuln || 0;
    const r = origHit.call(this, attacker, victim, dmg, wid);
    if (attacker === bot && victim === tgt && inv <= 0) {
      dmgLog.push([tick, Math.max(0, before - victim.hp)]);
      let sh = stepping ? projShot.get(stepping) : undefined;
      // hits outside _push/_step (e.g. the charger's own flight job, up to ~6 ticks at full range) go to the latest shot
      if (sh == null && shots.length && tick - shots[shots.length - 1] <= 8) sh = shots[shots.length - 1];
      if (sh != null) shotHit.add(sh);
    }
    return r;
  };

  const ids = nav.validIds;
  const place = () => {
    for (let k = 0; k < 400; k++) {
      const n = nav.nodes[ids[Math.floor(rnd() * ids.length)]];
      const d = range * (task.distLo + rnd() * (task.distHi - task.distLo));
      const ang = rnd() * Math.PI * 2;
      const tx = n.x + Math.sin(ang) * d, tz = n.z + Math.cos(ang) * d;
      const m = nav.nearest(new THREE.Vector3(tx, n.y, tz), 1.0);
      if (m == null || m < 0) continue;
      const q = nav.nodes[m];
      if (Math.abs(q.y - n.y) > 0.4 || Math.abs(Math.hypot(q.x - n.x, q.z - n.z) - d) > 1.2) continue;
      const P = { x: n.x, y: n.y, z: n.z }, Q = { x: q.x, y: q.y, z: q.z };
      if (!hasLos(P, Q)) continue;
      // room to strafe: the target stays visible 2.5 m to either side
      const ux = (Q.z - P.z) / d, uz = -(Q.x - P.x) / d;
      let ok = true;
      for (const s of [-2.5, 2.5]) {
        const sx = Q.x + ux * s, sz = Q.z + uz * s, gh = level.groundHeight?.(sx, sz);
        if (!Number.isFinite(gh) || Math.abs(gh - Q.y) > 0.3 || !hasLos(P, { x: sx, y: Q.y, z: sz })) { ok = false; break; }
      }
      if (ok) return { P, Q, ux, uz };
    }
    return null;
  };

  const res = [];
  const spawn = (a, p, yaw) => { a.spawnAt(new THREE.Vector3(p.x, p.y, p.z), yaw); a.invuln = 0; a.kidT = 5; a.hp = 100; a.ink = 100; a.alive = true; a.form = 'kid'; };
  const step = () => {
    G.time = tick * STEP;
    brain.update(STEP);
    bot.special = 0; bot.intent.sub = false; bot.intent.special = false;
    bot.update(STEP); tgt.update(STEP);
    G.projectiles.update(STEP); G.paint.advanceSimulation(STEP);
    if (bot.hp < 100) bot.hp = 100;
    tick++;
  };

  for (let trial = 0; trial < task.trials; trial++) {
    const pl = place();
    if (!pl) continue;
    // gap: no target alive, Bot forgets
    tgt.alive = false; tgt.pos.set(pl.Q.x, pl.Q.y - 40, pl.Q.z); hidden = false;
    spawn(bot, pl.P, Math.atan2(pl.Q.x - pl.P.x, pl.Q.z - pl.P.z) + (rnd() - 0.5) * 0.8);
    brain.target = null; brain.seeTimer = 0; brain.hasLastSeen = false; brain.lostTimer = 0;
    for (let i = 0; i < GAP_S * 60; i++) { tgt.intent.move.set(0, 0, 0); step(); }
    spawn(bot, pl.P, bot.aimYaw);
    spawn(tgt, pl.Q, Math.atan2(pl.P.x - pl.Q.x, pl.P.z - pl.Q.z));
    shots.length = 0; dmgLog = []; shotHit = new Set(); let spd = 0, spdN = 0;
    const t0 = tick;
    const pat = task.pattern;
    let dir = rnd() < 0.5 ? -1 : 1, flipAt = 0.25 + rnd() * 0.55, hopAt = 0.5 + rnd() * 0.5;
    const total = pat === 'peek' ? PEEK_CYCLES * (PEEK_SHOW + PEEK_HIDE) : TRIAL_S;
    const windows = [];      // visible windows [startTick, endTick)
    let killTick = null, visStart = t0, acqTick = null;
    const startHp = 100;
    for (let i = 0; i < total * 60; i++) {
      const t = i * STEP;
      if (pat === 'peek') {
        const c = t % (PEEK_SHOW + PEEK_HIDE);
        const h = c >= PEEK_SHOW;
        if (h !== hidden) {
          if (h) windows.push([visStart, tick]); else visStart = tick;
          hidden = h;
        }
        tgt.invuln = hidden ? 1 : 0;
        tgt.intent.move.set(0, 0, 0);
      } else {
        if (pat === 'strafe' || pat === 'strafejump') {
          if (t >= flipAt) { dir = -dir; flipAt = t + 0.25 + rnd() * 0.55; }
          tgt.intent.move.set(pl.ux * dir, 0, pl.uz * dir);
          tgt.intent.jump = false;
          if (pat === 'strafejump' && t >= hopAt && tgt.grounded) { tgt.intent.jump = true; hopAt = t + 0.5 + rnd() * 0.5; }
        } else tgt.intent.move.set(0, 0, 0);
      }
      tgt.intent.fire = false; tgt.aimYaw = Math.atan2(bot.pos.x - tgt.pos.x, bot.pos.z - tgt.pos.z);
      step();
      spd += Math.hypot(tgt.vel.x, tgt.vel.z); spdN++;
      if (acqTick == null && brain.target === tgt) acqTick = tick;
      if (!tgt.alive || tgt.hp <= 0) { killTick = tick; break; }
    }
    if (pat === 'peek' && !hidden && killTick == null) windows.push([visStart, tick]);
    if (pat === 'peek' && killTick != null) windows.push([visStart, killTick]);
    hidden = false; tgt.invuln = 0;
    const visShots = pat === 'peek' ? shots.filter((s) => windows.some(([a, b]) => s >= a && s < b)) : shots;
    const hitTicks = new Set(dmgLog.map(([tk]) => tk));
    // a shot "hits" if damage lands within 0.6 s after it and before the next shot's hit window
    const hitShots = visShots.filter((x) => shotHit.has(x)).length;
    const rec = { pattern: pat, dist: Math.hypot(pl.Q.x - pl.P.x, pl.Q.z - pl.P.z), shots: visShots.length, hitShots,
      dmg: dmgLog.reduce((s, [, d]) => s + d, 0), kill: killTick != null ? (killTick - t0) * STEP : null, hitTicks: hitTicks.size, acq: acqTick != null ? (acqTick - t0) * STEP : null, tgtSpeed: spd / Math.max(1, spdN) };
    if (pat === 'peek') {
      // per re-appearance (windows after the first): time to first shot / first hit inside the window
      rec.peeks = windows.slice(1).map(([a, b]) => {
        const s = shots.find((x) => x >= a && x < b), h = dmgLog.find(([x]) => x >= a && x < b + 30);
        return { shot: s != null ? (s - a) * STEP : null, hit: h ? (h[0] - a) * STEP : null, dmg: dmgLog.filter(([x]) => x >= a && x < b + 30).reduce((q, [, d]) => q + d, 0) };
      });
      const w0 = windows[0];
      const s0 = shots.find((x) => x >= w0[0] && x < w0[1]), h0 = dmgLog.find(([x]) => x >= w0[0] && x < w0[1] + 30);
      rec.firstShot = s0 != null ? (s0 - t0) * STEP : null; rec.firstHit = h0 ? (h0[0] - t0) * STEP : null;
    } else {
      rec.firstShot = shots.length ? (shots[0] - t0) * STEP : null;
      rec.firstHit = dmgLog.length ? (dmgLog[0][0] - t0) * STEP : null;
      rec.dmg1s = dmgLog.filter(([x]) => x - t0 < 60).reduce((q, [, d]) => q + d, 0);
    }
    res.push(rec);
  }
  return { weapon: task.weapon, difficulty: task.difficulty, pattern: task.pattern, seed: task.seed, range, trials: res };
}

if (!isMainThread) {
  runTask(workerData).then((r) => parentPort.postMessage({ ok: true, r }), (e) => parentPort.postMessage({ ok: false, error: String(e?.stack || e) }));
}

const med = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const mean = (xs) => { const s = xs.filter((x) => x != null); return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null; };
const f2 = (x) => (x == null ? '  -  ' : x.toFixed(2));

export function summarize(results) {
  const groups = new Map();
  for (const r of results) {
    const k = `${r.difficulty}|${r.pattern}|${r.weapon}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(...r.trials);
  }
  const rows = [];
  for (const [k, tr] of groups) {
    const [difficulty, pattern, weapon] = k.split('|');
    const shots = tr.reduce((s, t) => s + t.shots, 0), hit = tr.reduce((s, t) => s + t.hitShots, 0);
    const row = { difficulty, pattern, weapon, n: tr.length,
      acq: med(tr.map((t) => t.acq)), firstShot: med(tr.map((t) => t.firstShot)), firstHit: med(tr.map((t) => t.firstHit)),
      hitRate: shots ? hit / shots : null, killRate: tr.filter((t) => t.kill != null).length / tr.length,
      ttk: med(tr.map((t) => t.kill)), dmg1s: mean(tr.map((t) => t.dmg1s ?? null)), tgtSpeed: mean(tr.map((t) => t.tgtSpeed)) };
    if (pattern === 'peek') {
      const pk = tr.flatMap((t) => t.peeks || []);
      row.peekShot = med(pk.map((p) => p.shot)); row.peekHit = med(pk.map((p) => p.hit));
      row.peekDmg = mean(pk.map((p) => p.dmg)); row.peekN = pk.length;
      row.peekShotIn02 = pk.length ? pk.filter((p) => p.shot != null && p.shot < 0.2).length / pk.length : null;
    }
    rows.push(row);
  }
  return rows;
}

export function table(rows) {
  const out = ['diff    pattern     weapon                   n   acq   1stShot 1stHit  hit%  kill% ttk   dmg1s peekShot peekHit peekDmg'];
  for (const r of rows.sort((a, b) => (a.pattern + a.weapon + a.difficulty).localeCompare(b.pattern + b.weapon + b.difficulty))) {
    out.push(`${r.difficulty.padEnd(7)} ${r.pattern.padEnd(11)} ${r.weapon.padEnd(24)} ${String(r.n).padStart(3)} ${f2(r.acq)}  ${f2(r.firstShot)}   ${f2(r.firstHit)}  ${r.hitRate == null ? '  - ' : (100 * r.hitRate).toFixed(0).padStart(4)}  ${(100 * r.killRate).toFixed(0).padStart(4)}  ${f2(r.ttk)} ${r.dmg1s == null ? '  -  ' : r.dmg1s.toFixed(0).padStart(5)}   ${f2(r.peekShot)}    ${f2(r.peekHit)}   ${r.peekDmg == null ? '' : r.peekDmg.toFixed(0)}`);
  }
  return out.join('\n');
}

function parseSeeds(s) {
  return s.split(',').flatMap((p) => { const m = p.match(/^(\d+)-(\d+)$/); if (!m) return [Number(p)]; const a = []; for (let i = +m[1]; i <= +m[2]; i++) a.push(i); return a; });
}

async function main() {
  const { values } = parseArgs({ options: {
    weapons: { type: 'string', default: 'shooter' }, difficulties: { type: 'string', default: 'easy,normal,hard' },
    patterns: { type: 'string', default: 'still,strafe,strafejump,peek' }, seeds: { type: 'string', default: '1-4' },
    trials: { type: 'string', default: '10' }, stage: { type: 'string', default: 'depot' },
    'dist-lo': { type: 'string', default: '0.5' }, 'dist-hi': { type: 'string', default: '0.85' },
    workers: { type: 'string', default: String(Math.max(1, os.availableParallelism())) },
    repo: { type: 'string', default: ROOT }, 'out-json': { type: 'string', default: '' },
  } });
  const repoRoot = path.resolve(values.repo);
  const tasks = [];
  for (const weapon of values.weapons.split(',')) for (const difficulty of values.difficulties.split(','))
    for (const pattern of values.patterns.split(',')) for (const seed of parseSeeds(values.seeds))
      tasks.push({ repoRoot, weapon, difficulty, pattern, seed, trials: Number(values.trials), stage: values.stage,
        distLo: Number(values['dist-lo']), distHi: Number(values['dist-hi']) });
  console.log(`[aim-probe] repo=${repoRoot} tasks=${tasks.length} workers=${values.workers}`);
  const results = [];
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Number(values.workers) }, async () => {
    while (next < tasks.length) {
      const t = tasks[next++];
      const r = await new Promise((resolve) => {
        const w = new Worker(__filename, { execArgv: ['--experimental-vm-modules', '--no-warnings'], workerData: t });
        w.once('message', resolve); w.once('error', (e) => resolve({ ok: false, error: String(e) }));
      });
      done++;
      if (!r.ok) { console.error(`[aim-probe] FAIL ${t.weapon} ${t.difficulty} ${t.pattern} ${t.seed}: ${r.error}`); continue; }
      results.push(r.r);
      if (done % 20 === 0) console.log(`[aim-probe] ${done}/${tasks.length}`);
    }
  }));
  const rows = summarize(results);
  console.log(table(rows));
  if (values['out-json']) fs.writeFileSync(values['out-json'], JSON.stringify({ args: values, rows, results }));
}

if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === __filename) main().catch((e) => { console.error(e); process.exit(1); });
