#!/usr/bin/env node
// Weapon-generic, observation-only 1v1 duel harness (first to N opponent kills).
//
// Runs each match in a fresh worker thread / VM (no state leaks between matches), on the
// production composed runtime at a fixed 60 Hz step, with a per-match seeded Math.random.
// Instrumentation only reads game state and wraps projectile bookkeeping; it never changes
// RNG consumption or bot decisions (verify with --bare-check, which compares a hooked and an
// unhooked run of the same task tick for tick on the final state fingerprint).
//
// Example:
//   node scripts/benchmarks/bot-duel-1v1.mjs --weapons s3-roller-wide,charger --seeds 101,202,303 \
//     --workers 4 --out-json /tmp/duel.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { opportunityArm, newOpportunityStats, sampleOpportunity, noteOpportunityVolley, closeOpportunity } from './lib/bot-opportunity-experiment.mjs';
const EXPERIMENT_ARM = opportunityArm(process.env.INKWAVE_OPPORTUNITY_ARM);

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const __filename = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const STEP = 1 / 60;
const CAMERA_HEIGHT = 24;
export const DIST_BANDS = [0, 3, 5, 7, 9, 12, 16, 22, 30, Infinity];
// Hits closer together than this belong to the same engagement.
const ENGAGEMENT_GAP_S = 2.5;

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

export function bandOf(d) {
  for (let i = 0; i < DIST_BANDS.length - 1; i++) if (d < DIST_BANDS[i + 1]) return i;
  return DIST_BANDS.length - 2;
}
export function bandLabel(i) {
  const lo = DIST_BANDS[i], hi = DIST_BANDS[i + 1];
  return Number.isFinite(hi) ? `${lo}-${hi}m` : `${lo}m+`;
}

const r3 = (v) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
const wrapAngle = (a) => {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
};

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

function aimError(from, to) {
  const dx = to.pos.x - from.pos.x;
  const dz = to.pos.z - from.pos.z;
  const distXZ = Math.hypot(dx, dz);
  const fromEyeY = from.pos.y + (from.form === 'squid' ? 0.35 : 1.05);
  const toBodyY = to.pos.y + (to.form === 'squid' ? 0.3 : 0.85);
  const yawErr = wrapAngle(Math.atan2(dx, dz) - from.aimYaw);
  const pitchErr = Math.atan2(toBodyY - fromEyeY, Math.max(0.001, distXZ)) - from.aimPitch;
  return Math.hypot(yawErr, pitchErr);
}

function newSide() {
  return {
    kills: 0, deaths: 0, envDeaths: 0,
    dmgDealt: { main: 0, sub: 0, special: 0, other: 0 },
    killsBy: { main: 0, sub: 0, special: 0, other: 0 },
    volleys: 0, combatVolleys: 0, combatVolleyHits: 0, combatVolleyKills: 0,
    paintVolleys: 0, blindVolleys: 0,
    combatVolleyAimErrSum: 0,
    bandVolleys: new Array(DIST_BANDS.length - 1).fill(0),
    bandVolleyHits: new Array(DIST_BANDS.length - 1).fill(0),
    bandDamage: new Array(DIST_BANDS.length - 1).fill(0),
    losTicks: 0, seeTicks: 0, losBandTicks: new Array(DIST_BANDS.length - 1).fill(0),
    modeTicks: {}, aliveTicks: 0,
    retreatEntries: 0, retreatSurvived3s: 0,
    chargeStarts: 0, chargeReleases: 0, chargeCancels: 0,
    releaseChargeSum: 0,
    subUses: 0, specialUses: 0,
    cpuMs: 0,
    squidTicksInLos: 0,
    weaponIdsHit: {}, opportunity: newOpportunityStats(),
  };
}

async function runMatch(task) {
  const fixturePath = path.join(task.repoRoot, 'patches/splatoon3/tests/source-fixture.mjs');
  const compPath = path.join(task.repoRoot, 'scripts/inkwave-source-composition.mjs');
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
      export { installRanked } from './patches/splatoon3/runtime/ranked/install.mjs';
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

  const { G, THREE } = f;
  const layout = f.MAP_LAYOUTS[task.stage];
  assert.ok(layout, `MAP_LAYOUTS.${task.stage} must exist`);
  const colliders = f.map3ArtColliders(layout);
  const level = new f.Level(layout, colliders);
  const physics = new f.Physics(level);
  const nav = new f.NavGraph(level, physics);
  f.VM_MATH.random = mulberry32(task.seed);

  G.level = level; G.physics = physics; G.nav = nav;
  G.scene = new THREE.Scene();
  G.camera = { position: new THREE.Vector3(0, CAMERA_HEIGHT, 0) };
  G.time = 0; G.actors = [];
  if (!G.projectiles) G.projectiles = new f.Projectiles(G.scene);
  G.projectiles.clear();
  G.paint = new HeadlessPaint(makeHeadlessRenderer(THREE), level, { atlasSize: 1024, cell: 0.5 });
  G.match = {
    mode: 'turf', opts: { mapId: task.stage, teamSize: 1 }, state: 'playing',
    duration: task.maxSeconds, time: task.maxSeconds, actors: G.actors, ranked: null,
    playing: () => G.match.state === 'playing', canRespawn: () => G.match.state === 'playing',
  };

  const roles = ['X', 'O'];
  const weaponOf = { X: task.weapon, O: task.opponent };
  const bots = {};
  for (const role of roles) {
    const team = role === 'X' ? task.subjectTeam : 1 - task.subjectTeam;
    const pad = level.spawnPads[team];
    const a = f.make(weaponOf[role]);
    delete a._integrate; delete a._finishFrame; delete a._spawnBarrier;
    a.team = team; a.slot = 0; a.nid = `${team}:0`; a.isBot = true; a.alive = true; a.form = 'kid';
    const px = pad.x ?? pad[0], py = pad.y ?? pad[1], pz = pad.z ?? pad[2];
    const sy = level.groundHeight?.(px, pz);
    a.spawnAt(new THREE.Vector3(px, Number.isFinite(sy) ? sy : py, pz), team === 0 ? 0 : Math.PI);
    a.invuln = 0; a.kidT = 5;
    if (a.character) {
      a.character.actor = a;
      a.character.update = () => {};
      a.character.getMuzzle = (out) => out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
    }
    const b = new f.BotBrain(a, task.difficulty);
    if (role === 'X' && EXPERIMENT_ARM !== 'base') b._opportunityArm = EXPERIMENT_ARM;
    a.bot = b;
    bots[role] = { role, a, b, team };
  }
  // Actor update order follows team order like the investigation runner.
  const order = roles.slice().sort((p, q) => bots[p].team - bots[q].team);
  const roleOf = (actor) => (actor === bots.X.a ? 'X' : actor === bots.O.a ? 'O' : null);
  const other = (role) => (role === 'X' ? 'O' : 'X');

  const side = { X: newSide(), O: newSide() };
  const weaponInfo = {};
  for (const role of roles) {
    const w = bots[role].a.weapon;
    weaponInfo[role] = {
      id: w?.id, family: w?.catalogRecord?.family || w?.kind, sub: w?.sub ?? null, special: w?.special ?? null,
      range: r3(w?.range), rangeMax: r3(w?.rangeMax), botRange: r3(bots[role].b._range?.()),
    };
  }

  let tick = 0;
  const hooks = task.hooks !== false;
  const losFrom = new THREE.Vector3(), losTo = new THREE.Vector3(), losHit = new f.Hit();
  const trueLos = (a, b) => {
    if (!a.alive || !b.alive) return false;
    losFrom.set(a.pos.x, a.pos.y + (a.form === 'squid' ? 0.35 : 1.05), a.pos.z);
    losTo.set(b.pos.x, b.pos.y + (b.form === 'squid' ? 0.35 : 0.95), b.pos.z);
    return !G.physics.segment(losFrom, losTo, losHit, true).hit;
  };
  const dist3 = (a, b) => Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z);

  const volleys = [];
  const hits = [];
  const deaths = [];
  const lastVolley = { X: null, O: null };
  let curLos = false;
  const projMeta = new WeakMap();
  let steppingProj = null;
  const pendingPush = { X: null, O: null };
  const stateOf = (role) => {
    const { a, b } = bots[role];
    const wr = a.weaponRunner;
    return {
      mode: b.mode, form: a.form, hp: r3(a.hp), ink: r3(a.ink), grounded: Boolean(a.grounded),
      groundTeam: a.groundTeam === 1 ? 'own' : a.groundTeam === 2 ? 'enemy' : 'none',
      charging: Boolean(wr?.charging), charge: r3(wr?.charge || 0), pending: Boolean(wr?.catalogState?.pending),
      streaming: Boolean(wr?.streaming), rolling: Boolean(wr?.rolling), special: Boolean(a.specialActive),
      see: (b.seeTimer || 0) > 1 + 1e-9, targetSet: Boolean(b.target),
    };
  };

  if (hooks) {
    f.on('weapon:fire', (ev) => {
      const role = roleOf(ev.actor);
      if (!role) return;
      const me = bots[role].a, opp = bots[other(role)].a;
      const d = dist3(me, opp);
      const los = opp.alive && trueLos(me, opp);
      const v = {
        id: volleys.length, role, tick, weapon: ev.weapon, charge: r3(ev.charge || 0), dist: r3(d),
        los, oppAlive: Boolean(opp.alive), aimErr: r3(opp.alive ? aimError(me, opp) : null),
        mode: bots[role].b.mode, see: (bots[role].b.seeTimer || 0) > 1 + 1e-9,
        hits: 0, dmg: 0, kill: false,
      };
      // Group same-tick emissions (multi-arrow / multi-drop) into one volley.
      const prev = lastVolley[role];
      const cur = prev && prev.tick === tick && prev.weapon === ev.weapon ? prev : v;
      if (cur === v) { volleys.push(v); lastVolley[role] = v; noteOpportunityVolley(side[role].opportunity, tick); }
      // Some catalogue weapons (e.g. Explosher) push the projectile before emitting
      // weapon:fire in the same tick; bind those same-tick projectiles to this volley.
      const pend = pendingPush[role];
      if (pend && pend.tick === tick) { for (const p of pend.list) projMeta.set(p, cur); pendingPush[role] = null; }
    });
    const origPush = G.projectiles._push;
    G.projectiles._push = function (p) {
      const ret = origPush.call(this, p);
      const role = roleOf(p.owner);
      if (role && lastVolley[role] && tick - lastVolley[role].tick <= 1) projMeta.set(p, lastVolley[role]);
      else if (role) {
        if (!pendingPush[role] || pendingPush[role].tick !== tick) pendingPush[role] = { tick, list: [] };
        pendingPush[role].list.push(p);
      }
      return ret;
    };
    const origStep = G.projectiles._step;
    G.projectiles._step = function (p, dt) {
      steppingProj = p;
      try { return origStep.call(this, p, dt); } finally { steppingProj = null; }
    };
    const origApplyHit = G.projectiles.applyHit;
    G.projectiles.applyHit = function (attacker, victim, dmg, weaponId) {
      const aRole = roleOf(attacker), vRole = roleOf(victim);
      const hpBefore = victim?.hp, aliveBefore = victim?.alive, invBefore = victim?.invuln || 0;
      const vStateBefore = vRole && aliveBefore ? stateOf(vRole) : null;
      const ret = origApplyHit.call(this, attacker, victim, dmg, weaponId);
      if (aRole && vRole && aRole !== vRole && aliveBefore) {
        const actual = invBefore > 0 ? 0 : Math.max(0, hpBefore - victim.hp);
        const killed = !victim.alive || (hpBefore > 0 && victim.hp <= 0);
        const aw = attacker.weapon;
        let cls = 'other';
        if (attacker.specialActive || weaponId === aw?.special) cls = 'special';
        else if (weaponId === aw?.sub || weaponId === 'bomb' || weaponId === 'suction' || weaponId === 'splat' || weaponId === 'burst') cls = 'sub';
        else if (weaponId === aw?.id || weaponId === aw?.kind || weaponId === aw?.catalogRecord?.family || weaponId === 'charger' || weaponId === 'roller') cls = 'main';
        // Projectile -> volley attribution, or most recent main volley for hitscan / roll damage.
        let v = steppingProj ? projMeta.get(steppingProj) : null;
        if (!v && cls === 'main') {
          const lv = lastVolley[aRole];
          if (lv && tick - lv.tick <= 3) v = lv;
        }
        if (cls === 'other' && v) cls = 'main';
        side[aRole].weaponIdsHit[String(weaponId)] = (side[aRole].weaponIdsHit[String(weaponId)] || 0) + 1;
        const d = dist3(attacker, victim);
        hits.push({
          tick, attacker: aRole, victim: vRole, weaponId: String(weaponId), cls, raw: r3(dmg), dmg: r3(actual),
          hpBefore: r3(hpBefore), killed, dist: r3(d), volley: v ? v.id : null, victimState: vStateBefore,
        });
        side[aRole].dmgDealt[cls] += actual;
        if (killed) side[aRole].killsBy[cls]++;
        if (v && v.role === aRole) { v.hits++; v.dmg += actual; if (killed) v.kill = true; }
      }
      return ret;
    };
  }

  const onSplatted = ({ victim, attacker, cause }) => {
    const vRole = roleOf(victim);
    if (!vRole) return;
    const aRole = roleOf(attacker);
    const env = !aRole || aRole === vRole || cause === 'water' || cause === 'void' || cause === 'env';
    side[vRole].deaths++;
    if (env) side[vRole].envDeaths++;
    else side[aRole].kills++;
    if (!hooks) return;
    const opp = bots[other(vRole)].a;
    deaths.push({
      tick, victim: vRole, killer: env ? null : aRole, cause: cause ?? null, dist: r3(dist3(victim, opp)),
      victimState: stateOf(vRole), killerState: env ? null : stateOf(aRole),
    });
  };
  f.on('splatted', onSplatted);

  const retreatWatch = { X: null, O: null };
  const prevChg = { X: { charging: false, charge: 0 }, O: { charging: false, charge: 0 } };
  const prevMode = { X: bots.X.b.mode, O: bots.O.b.mode };
  const maxTicks = Math.round(task.maxSeconds * 60);
  let winner = null;
  let finalTick = 0;
  const timeline = [];

  for (tick = 0; tick < maxTicks; tick++) {
    finalTick = tick;
    const sec = tick * STEP;
    G.time = sec;
    G.match.time = Math.max(0, task.maxSeconds - sec);
    for (const role of order) {
      const t0 = hooks ? performance.now() : 0;
      bots[role].b.update(STEP);
      if (hooks) side[role].cpuMs += performance.now() - t0;
    }
    if (task.noSubSpecial) {
      // Measurement condition (owner request 2026-12-11): main-weapon-only duel. Both sides
      // keep an empty special gauge (specialReady() stays false, so no Bot plans a special)
      // and any sub press is dropped before the actor reads its intent. Applied identically
      // to base and candidate; game code and weapon stats are untouched.
      for (const role of order) {
        const a = bots[role].a;
        a.special = 0;
        a.intent.sub = false;
        a.intent.special = false;
      }
    }
    if (hooks) for (const role of order) {
      const { a, b } = bots[role];
      const opp = bots[other(role)].a;
      const range = Math.max(weaponInfo[role].botRange || 0, weaponInfo[role].range || 0);
      const visible = Boolean(a.alive && opp.alive && b.target === opp && b.seeTimer > 1 + 1e-9 && b._perception?.visible);
      const near = visible && range > 0 && Math.hypot(a.pos.x - opp.pos.x, a.pos.z - opp.pos.z) <= range && Math.abs(a.pos.y - opp.pos.y) <= 2;
      const wr = a.weaponRunner;
      const busy = Boolean(wr?.charging || wr?.streaming || wr?.rolling || wr?.catalogState?.pending || wr?.s3ReleaseHold || (wr?.cooldown || 0) > 1e-6);
      const ready = near && b.mode === 'fight' && b.react <= 0 && a.ink >= 20 && !busy && !a.intent.sub && !a.intent.special && !a.specialActive;
      sampleOpportunity(side[role].opportunity, tick, near, ready, Boolean(a.intent.fire));
    }
    for (const role of order) bots[role].a.update(STEP);
    G.projectiles.update(STEP);
    G.paint.advanceSimulation(STEP);

    if (hooks) {
      const xa = bots.X.a, oa = bots.O.a;
      const both = xa.alive && oa.alive;
      curLos = both && trueLos(xa, oa);
      const d = both ? dist3(xa, oa) : null;
      for (const role of roles) {
        const s = side[role], { a, b } = bots[role];
        if (!a.alive) continue;
        s.aliveTicks++;
        s.modeTicks[b.mode] = (s.modeTicks[b.mode] || 0) + 1;
        if (curLos) {
          s.losTicks++;
          s.losBandTicks[bandOf(d)]++;
          if (a.form === 'squid') s.squidTicksInLos++;
        }
        if ((b.seeTimer || 0) > 1 + 1e-9) s.seeTicks++;
        if (b.mode !== prevMode[role]) {
          // A lethal hit leaves hp <= 0 until the deferred splat; the brain may flip to 'retreat' on
          // that tick. That is not a real retreat decision, so it is not counted.
          if (b.mode === 'retreat' && a.hp > 0) { s.retreatEntries++; retreatWatch[role] = tick; }
          prevMode[role] = b.mode;
        }
        if (retreatWatch[role] != null && tick - retreatWatch[role] >= 180) { s.retreatSurvived3s++; retreatWatch[role] = null; }
        const wr = a.weaponRunner;
        const ch = Boolean(wr?.charging);
        if (ch && !prevChg[role].charging) s.chargeStarts++;
        prevChg[role].charging = ch; prevChg[role].charge = wr?.charge || 0;
      }
      if (task.timelineEvery > 0 && tick % task.timelineEvery === 0) {
        timeline.push([tick, r3(d), curLos ? 1 : 0, ...roles.flatMap((role) => {
          const { a, b } = bots[role];
          return [a.alive ? r3(a.hp) : -1, b.mode, a.form === 'squid' ? 1 : 0, r3(a.pos.x), r3(a.pos.z), r3(a.weaponRunner?.charge || 0)];
        }), ...roles.flatMap((role) => {
          // Brain-side perception and route state (diagnostics only): 2 = LOS confirmed this
          // perception tick, 1 = remembered (seeTimer > 0), 0 = none; navRoute = an off-direct
          // path is active (navigation owns movement unless the weapon AI manages combat).
          const { b } = bots[role];
          const see = (b.seeTimer || 0) > 1 + 1e-9 ? 2 : (b.seeTimer || 0) > 0 ? 1 : 0;
          const navRoute = Boolean(b.path && b.pi < b.path.length && b._combatDirectTarget !== b.target) ? 1 : 0;
          return [see, navRoute];
        })]);
      }
    }
    for (const role of roles) if (!bots[role].a.alive) retreatWatch[role] = null;
    if (side.X.kills >= task.targetKills || side.O.kills >= task.targetKills) {
      winner = side.X.kills >= task.targetKills ? 'X' : 'O';
      break;
    }
  }

  for (const role of roles) closeOpportunity(side[role].opportunity, finalTick + 1);
  // ---- volley / engagement post-processing
  for (const v of volleys) {
    const s = side[v.role];
    s.volleys++;
    const range = Math.max(weaponInfo[v.role].botRange || 0, weaponInfo[v.role].range || 0, 4);
    if (v.oppAlive && v.los && v.dist <= range * 1.35 + 2) {
      s.combatVolleys++;
      s.combatVolleyAimErrSum += v.aimErr || 0;
      const bi = bandOf(v.dist);
      s.bandVolleys[bi]++;
      if (v.hits > 0) { s.combatVolleyHits++; s.bandVolleyHits[bi]++; s.bandDamage[bi] += v.dmg; }
      if (v.kill) s.combatVolleyKills++;
    } else if (v.oppAlive && !v.los && v.mode === 'fight') s.blindVolleys++;
    else s.paintVolleys++;
  }
  // Engagements: maximal runs of opponent-vs-opponent hits with gaps < ENGAGEMENT_GAP_S.
  const engagements = [];
  let cur = null;
  for (const h of hits) {
    if (!cur || (h.tick - cur.lastTick) * STEP > ENGAGEMENT_GAP_S) {
      cur = { startTick: h.tick, lastTick: h.tick, first: h.attacker, firstDist: h.dist, firstVictimState: h.victimState, dmg: { X: 0, O: 0 }, hits: { X: 0, O: 0 }, end: null };
      engagements.push(cur);
    }
    cur.lastTick = h.tick;
    cur.dmg[h.attacker] += h.dmg;
    cur.hits[h.attacker]++;
    if (h.killed && !cur.end) cur.end = { killer: h.attacker, tick: h.tick, dist: h.dist };
  }
  for (const dth of deaths) {
    const e = engagements.find((en) => dth.tick >= en.startTick && dth.tick <= en.lastTick + 2);
    dth.firstStrike = e ? e.first : null;
    dth.firstDist = e ? e.firstDist : null;
    dth.engageSec = e ? r3((dth.tick - e.startTick) * STEP) : null;
    dth.victimDealt = e ? r3(e.dmg[dth.victim]) : null;
    dth.firstVictimHp = e ? (e.first === dth.victim ? null : e.firstVictimState?.hp ?? null) : null;
  }

  const fp = {
    finalTick, winner, xKills: side.X.kills, oKills: side.O.kills,
    xPos: [r3(bots.X.a.pos.x), r3(bots.X.a.pos.y), r3(bots.X.a.pos.z)], oPos: [r3(bots.O.a.pos.x), r3(bots.O.a.pos.y), r3(bots.O.a.pos.z)],
    xHp: r3(bots.X.a.hp), oHp: r3(bots.O.a.hp), xInk: r3(bots.X.a.ink), oInk: r3(bots.O.a.ink),
  };
  const fingerprint = createHash('sha256').update(JSON.stringify(fp)).digest('hex');
  let paint = null;
  try {
    const st = G.paint.turfStats?.() ?? null;
    paint = st ? JSON.parse(JSON.stringify(st)) : null;
  } catch { paint = null; }
  const result = {
    matchId: task.matchId, weapon: task.weapon, opponent: task.opponent, noSubSpecial: Boolean(task.noSubSpecial), stage: task.stage, seed: task.seed,
    // Full measurement condition, checked by --resume and bot-duel-compare (review finding, PR #2110).
    difficulty: task.difficulty, targetKills: task.targetKills, maxSeconds: task.maxSeconds, repoSha: task.repoSha ?? null,
    opportunityArm: EXPERIMENT_ARM, subjectTeam: task.subjectTeam, winner, durationSec: r3((finalTick + 1) * STEP), timedOut: !winner,
    fingerprint, finalState: fp, weaponInfo, side, paint,
    engagements: engagements.map((e) => ({ ...e, firstVictimState: undefined, durSec: r3((e.lastTick - e.startTick) * STEP) })),
  };
  if (hooks && task.eventsDir) {
    fs.mkdirSync(task.eventsDir, { recursive: true });
    const blob = JSON.stringify({ ...result, volleys, hits, deaths, timelineCols: ['tick', 'dist', 'los', 'xHp', 'xMode', 'xSquid', 'xX', 'xZ', 'xCharge', 'oHp', 'oMode', 'oSquid', 'oX', 'oZ', 'oCharge', 'xSee', 'xNavRoute', 'oSee', 'oNavRoute'], timeline });
    fs.writeFileSync(path.join(task.eventsDir, `${task.matchId}.json.gz`), zlib.gzipSync(blob));
  }
  result.deaths = deaths;
  return result;
}

if (!isMainThread) {
  runMatch(workerData).then((r) => parentPort.postMessage({ ok: true, r }), (e) => parentPort.postMessage({ ok: false, error: String(e?.stack || e) }));
}

function spawnTask(task) {
  return new Promise((resolve, reject) => {
    const w = new Worker(__filename, { execArgv: ['--experimental-vm-modules', '--no-warnings'], workerData: task });
    let done = false;
    w.on('message', (m) => { done = true; m.ok ? resolve(m.r) : reject(new Error(m.error)); });
    w.on('error', (e) => { if (!done) reject(e); });
    w.on('exit', (c) => { if (!done) reject(new Error(`worker ${task.matchId} exited ${c}`)); });
  });
}

export async function runPool(tasks, concurrency, log = true) {
  const out = new Array(tasks.length);
  let next = 0;
  async function loop() {
    while (next < tasks.length) {
      const i = next++;
      const t0 = Date.now();
      out[i] = await spawnTask(tasks[i]);
      out[i].wallMs = Date.now() - t0;
      if (log) {
        const r = out[i];
        console.log(`[duel] ${r.matchId} ${r.weapon} vs ${r.opponent} ${r.side.X.kills}-${r.side.O.kills} winner=${r.winner ?? 'TIMEOUT'} ${r.durationSec}s wall=${(out[i].wallMs / 1000).toFixed(1)}s`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, loop));
  return out;
}

export function summarize(results) {
  const byW = new Map();
  for (const r of results) {
    if (!byW.has(r.weapon)) byW.set(r.weapon, []);
    byW.get(r.weapon).push(r);
  }
  const rows = [];
  for (const [weapon, rs] of byW) {
    const agg = { weapon, matches: rs.length, wins: 0, timeouts: 0, kills: 0, deaths: 0, envDeaths: 0, oppEnvDeaths: 0, combatVolleys: 0, combatVolleyHits: 0, oppCombatVolleys: 0, oppCombatVolleyHits: 0, losTicks: 0, aliveTicks: 0, cpuMs: 0, ticks: 0, firstStrikeDeaths: 0, firstStrikeKills: 0, killsBy: { main: 0, sub: 0, special: 0, other: 0 }, dmgMain: 0, retreatEntries: 0, retreatSurvived3s: 0, bandVolleys: new Array(DIST_BANDS.length - 1).fill(0), bandVolleyHits: new Array(DIST_BANDS.length - 1).fill(0), losBandTicks: new Array(DIST_BANDS.length - 1).fill(0), engagements: 0, engWon: 0, engLost: 0, engNeutral: 0, engFirstX: 0, engFirstXWon: 0, engFirstOWon: 0, engFirstO: 0, aimErrSum: 0, modeTicks: {} };
    for (const r of rs) {
      const X = r.side.X, O = r.side.O;
      if (r.winner === 'X') agg.wins++;
      if (!r.winner) agg.timeouts++;
      agg.kills += X.kills; agg.deaths += X.deaths; agg.envDeaths += X.envDeaths; agg.oppEnvDeaths += O.envDeaths;
      agg.combatVolleys += X.combatVolleys; agg.combatVolleyHits += X.combatVolleyHits;
      agg.oppCombatVolleys += O.combatVolleys; agg.oppCombatVolleyHits += O.combatVolleyHits;
      agg.losTicks += X.losTicks; agg.aliveTicks += X.aliveTicks; agg.cpuMs += X.cpuMs; agg.ticks += Math.round(r.durationSec * 60);
      agg.dmgMain += X.dmgDealt.main; agg.aimErrSum += X.combatVolleyAimErrSum;
      agg.retreatEntries += X.retreatEntries; agg.retreatSurvived3s += X.retreatSurvived3s;
      for (const k of Object.keys(agg.killsBy)) agg.killsBy[k] += X.killsBy[k];
      for (const [k, v] of Object.entries(X.modeTicks)) agg.modeTicks[k] = (agg.modeTicks[k] || 0) + v;
      for (let i = 0; i < agg.bandVolleys.length; i++) { agg.bandVolleys[i] += X.bandVolleys[i]; agg.bandVolleyHits[i] += X.bandVolleyHits[i]; agg.losBandTicks[i] += X.losBandTicks[i]; }
      for (const d of r.deaths || []) {
        if (d.victim === 'X' && d.firstStrike === 'O') agg.firstStrikeDeaths++;
        if (d.victim === 'O' && d.firstStrike === 'X') agg.firstStrikeKills++;
      }
      for (const e of r.engagements) {
        agg.engagements++;
        if (e.first === 'X') agg.engFirstX++; else agg.engFirstO++;
        if (e.end?.killer === 'X') { agg.engWon++; if (e.first === 'X') agg.engFirstXWon++; }
        else if (e.end?.killer === 'O') { agg.engLost++; if (e.first === 'O') agg.engFirstOWon++; }
        else agg.engNeutral++;
      }
    }
    agg.kd = r3(agg.kills / Math.max(1, agg.deaths));
    agg.hitRate = r3(agg.combatVolleyHits / Math.max(1, agg.combatVolleys));
    agg.oppHitRate = r3(agg.oppCombatVolleyHits / Math.max(1, agg.oppCombatVolleys));
    agg.meanAimErr = r3(agg.aimErrSum / Math.max(1, agg.combatVolleys));
    agg.cpuMsPerTick = r3(agg.cpuMs / Math.max(1, agg.ticks));
    agg.losShare = r3(agg.losTicks / Math.max(1, agg.aliveTicks));
    rows.push(agg);
  }
  return rows;
}

export function formatTable(rows) {
  const lines = ['weapon                     n  W  K-D    K/D   hit%  oppHit%  firstKill/firstDeath  engWon/Lost/Neutral  killsBy(m/s/sp)  cpu ms/t'];
  for (const r of rows) {
    lines.push(`${r.weapon.padEnd(26)} ${String(r.matches).padStart(2)} ${String(r.wins).padStart(2)} ${`${r.kills}-${r.deaths}`.padEnd(6)} ${String(r.kd).padEnd(5)} ${(r.hitRate * 100).toFixed(1).padStart(5)} ${(r.oppHitRate * 100).toFixed(1).padStart(7)}  ${`${r.firstStrikeKills}/${r.firstStrikeDeaths}`.padStart(9)}             ${`${r.engWon}/${r.engLost}/${r.engNeutral}`.padEnd(12)}        ${`${r.killsBy.main}/${r.killsBy.sub}/${r.killsBy.special}`.padEnd(9)}  ${r.cpuMsPerTick}`);
  }
  return lines.join('\n');
}

async function main() {
  const { values } = parseArgs({
    options: {
      weapons: { type: 'string', default: 's3-roller-wide' },
      opponent: { type: 'string', default: 'shooter' },
      seeds: { type: 'string', default: '101,202,303' },
      stage: { type: 'string', default: 'depot' },
      'target-kills': { type: 'string', default: '5' },
      'max-seconds': { type: 'string', default: '300' },
      difficulty: { type: 'string', default: 'normal' },
      workers: { type: 'string', default: String(Math.max(1, Math.min(4, os.availableParallelism()))) },
      repo: { type: 'string', default: ROOT },
      'events-dir': { type: 'string', default: '' },
      'timeline-every': { type: 'string', default: '6' },
      'out-json': { type: 'string', default: '' },
      'bare-check': { type: 'boolean', default: false },
      // Reuse matches whose events file already exists in --events-dir (an interrupted run
      // resumes without replaying them; each match is an independent fresh-Worker run).
      resume: { type: 'boolean', default: false },
      'sides': { type: 'string', default: '0,1' },
      shard: { type: 'string', default: '' },
      // Main-weapon-only duel: no sub weapon and no special for either side (see the tick loop).
      'no-sub-special': { type: 'boolean', default: false },
    },
  });
  const repoRoot = path.resolve(values.repo);
  let weapons = values.weapons.split(',').map((s) => s.trim()).filter(Boolean);
  if (weapons.length === 1 && weapons[0] === 'all') {
    // Every catalogue main weapon of the checkout under test, in catalogue order.
    const { MAIN_WEAPON_CATALOG } = await import(pathToFileURL(path.join(repoRoot, 'patches/splatoon3/runtime/main-weapon-catalog-data.mjs')).href);
    weapons = MAIN_WEAPON_CATALOG.records.map((r) => r.id);
  }
  if (values.shard) {
    // Round-robin shard "i/n" (0-based) so each CI job gets a family mix of similar cost.
    const [i, n] = values.shard.split('/').map(Number);
    assert.ok(Number.isSafeInteger(i) && Number.isSafeInteger(n) && n > 0 && i >= 0 && i < n, `bad --shard ${values.shard}`);
    weapons = weapons.filter((_, k) => k % n === i);
  }
  const seeds = values.seeds.split(',').map((s) => Number(s.trim())).filter((n) => Number.isSafeInteger(n));
  const sides = values.sides.split(',').map(Number);
  const sha = spawnSync('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const tasks = [];
  for (const weapon of weapons) for (const seed of seeds) for (const subjectTeam of sides) {
    tasks.push({
      // The condition is part of the id so --resume never mixes conditions in one events dir.
      matchId: `${weapon}__s${seed}_t${subjectTeam}${values['no-sub-special'] ? '_nss' : ''}`, repoRoot, weapon, opponent: values.opponent, stage: values.stage, seed, subjectTeam,
      noSubSpecial: values['no-sub-special'],
      repoSha: sha,
      targetKills: Number(values['target-kills']), maxSeconds: Number(values['max-seconds']), difficulty: values.difficulty,
      eventsDir: values['events-dir'] ? path.resolve(values['events-dir']) : '', timelineEvery: Number(values['timeline-every']), hooks: true,
    });
  }
  console.log(`[duel] repo=${repoRoot} sha=${sha} matches=${tasks.length} workers=${values.workers}`);
  const t0 = Date.now();
  const reused = new Map();
  let rejected = 0;
  if (values.resume && values['events-dir']) {
    for (const t of tasks) {
      const f = path.join(t.eventsDir, `${t.matchId}.json.gz`);
      if (!fs.existsSync(f)) continue;
      try {
        const { volleys, hits, timeline, timelineCols, ...rest } = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
        // Reuse only a match recorded by the same commit under the same condition; anything else
        // (another checkout, opponent, stage, difficulty, kill target, time limit) is replayed.
        const same = rest.opportunityArm === EXPERIMENT_ARM && rest.repoSha === t.repoSha && rest.opponent === t.opponent && rest.stage === t.stage &&
          rest.difficulty === t.difficulty && rest.targetKills === t.targetKills && rest.maxSeconds === t.maxSeconds &&
          Boolean(rest.noSubSpecial) === Boolean(t.noSubSpecial);
        if (same) reused.set(t.matchId, { ...rest, wallMs: 0 });
        else rejected++;
      } catch { /* truncated file from a killed run: replay it */ }
    }
    console.log(`[duel] resume: reusing ${reused.size}/${tasks.length} matches (${rejected} saved matches from another commit/condition replayed)`);
  }
  const fresh = await runPool(tasks.filter((t) => !reused.has(t.matchId)), Number(values.workers));
  const freshById = new Map(fresh.map((r) => [r.matchId, r]));
  const results = tasks.map((t) => reused.get(t.matchId) ?? freshById.get(t.matchId));
  if (values['bare-check']) {
    const bare = await runPool(tasks.slice(0, 1).map((t) => ({ ...t, hooks: false, eventsDir: '' })), 1, false);
    const same = bare[0].fingerprint === results[0].fingerprint;
    console.log(`[duel] bare-check ${tasks[0].matchId}: ${same ? 'PASS' : 'FAIL'} (${bare[0].fingerprint.slice(0, 12)} vs ${results[0].fingerprint.slice(0, 12)})`);
    if (!same) process.exitCode = 2;
  }
  const rows = summarize(results);
  console.log(formatTable(rows));
  if (values['out-json']) {
    fs.mkdirSync(path.dirname(path.resolve(values['out-json'])), { recursive: true });
    fs.writeFileSync(values['out-json'], JSON.stringify({ sha, args: values, wallSec: (Date.now() - t0) / 1000, rows, results }, null, 1));
  }
}

if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
