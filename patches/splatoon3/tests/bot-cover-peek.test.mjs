import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  scoreCoverSpot,
  computeOccluderPeekEdges,
  evaluateCoverPeek,
} from '../runtime/bot-cover-peek.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const UPSTREAM = path.join(ROOT, 'inkwave-public');

async function loadHalyardWorld() {
  const context = vm.createContext({ console, performance, URL, Math });
  const modules = new Map();
  function resolve(spec, from) {
    if (spec === 'three') return path.join(UPSTREAM, 'vendor/three/build/three.module.js');
    if (spec.startsWith('three/addons/')) return path.join(UPSTREAM, 'vendor/three/jsm', spec.slice('three/addons/'.length));
    let file = path.resolve(path.dirname(from), spec);
    if (file.startsWith(path.join(UPSTREAM, 'patches/'))) file = path.join(ROOT, path.relative(UPSTREAM, file));
    if (file.startsWith(path.join(ROOT, 'src/'))) file = path.join(UPSTREAM, path.relative(ROOT, file));
    return file;
  }
  function load(file) {
    if (modules.has(file)) return modules.get(file);
    const mod = new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), {
      context,
      identifier: file,
      initializeImportMeta(meta) { meta.url = pathToFileURL(file).href; },
    });
    modules.set(file, mod);
    return mod;
  }
  const entry = new vm.SourceTextModule(`
    export * as THREE from 'three';
    export { PLAYER } from './inkwave-public/src/config.js';
    export { Level } from './inkwave-public/src/world/level.js';
    export { HALYARD } from './inkwave-public/src/world/maps.js';
    export { Physics } from './inkwave-public/src/game/physics.js';
  `, {
    context,
    identifier: path.join(ROOT, '__bot_cover_peek_test_world__.mjs'),
    initializeImportMeta(m) { m.url = pathToFileURL(path.join(ROOT, '__bot_cover_peek_test_world__.mjs')).href; },
  });
  await entry.link((s, r) => load(resolve(s, r.identifier)));
  await entry.evaluate();
  const { PLAYER, Level, HALYARD, Physics } = entry.namespace;
  const level = new Level(HALYARD);
  const physics = new Physics(level);
  const paint = {
    regionStats(x, y, z, r, team, out = { own: 0, enemy: 0, empty: 0, n: 0 }) {
      out.own = 0.7; out.enemy = 0.1; out.empty = 0.2; out.n = 16;
      return out;
    },
  };
  return { level, physics, paint, PLAYER };
}

function makeMove() {
  return {
    x: 0, y: 0, z: 0,
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
  };
}

function makeActor(pos, overrides = {}) {
  return {
    team: 0,
    slot: 1,
    alive: true,
    grounded: true,
    hp: 100,
    ink: 100,
    groundTeam: 1,
    lastDamage: 99,
    superJumpState: null,
    climbing: false,
    pos: { x: pos[0], y: pos[1], z: pos[2] },
    weapon: { id: 'shooter', kind: 'shooter', behaviorKind: 'shooter', range: 14 },
    weaponRunner: { charging: false, charge: 0, streaming: false },
    ...overrides,
  };
}

function makeIntent(fire = true) {
  return { fire, squid: false, sub: false, jump: false, special: false };
}

const worldPromise = loadHalyardWorld();

test('1. Halyard fuel-hut OBB edge projection & water-edge safety (|x| <= 3.1)', async () => {
  const G = await worldPromise;
  const fuelHut = G.level.blocks.find((b) => b.tag === 'fuel-hut');
  assert.ok(fuelHut, 'fuel-hut block must exist on HALYARD');

  const actor = makeActor([0, 0, -23.8]);
  const threatPos = { x: 0, y: 0, z: -16.0 };
  const outLeft = { x: 0, y: 0, z: 0, hideX: 0, hideY: 0, hideZ: 0, valid: false, side: -1 };
  const outRight = { x: 0, y: 0, z: 0, hideX: 0, hideY: 0, hideZ: 0, valid: false, side: 1 };

  const ok = computeOccluderPeekEdges(G, actor, threatPos, fuelHut.id, outLeft, outRight);
  assert.equal(ok, true);
  assert.equal(outLeft.valid, true);
  assert.equal(outRight.valid, true);

  // Both peek edges must stay safely inside fuel-dock (x in [-4.5, 4.5]) with |x| <= 3.1
  assert.ok(Math.abs(outRight.x) <= 3.1, `right edge |x|=${Math.abs(outRight.x).toFixed(2)} must be <= 3.1`);
  assert.ok(Math.abs(outLeft.x) <= 3.1, `left edge |x|=${Math.abs(outLeft.x).toFixed(2)} must be <= 3.1`);
  // Right-shoulder clearance (0.72) is tighter than left-shoulder clearance (0.88)
  assert.ok(Math.abs(outRight.x) < Math.abs(outLeft.x), 'right-shoulder peek should require less lateral exposure');

  // Both edges must score finite (clear LOS, valid ground, bodyFits) and hide spot must block LOS
  const scR = scoreCoverSpot(G, actor, threatPos, outRight.x, 0, outRight.z, false, false);
  const scL = scoreCoverSpot(G, actor, threatPos, outLeft.x, 0, outLeft.z, false, false);
  const scHide = scoreCoverSpot(G, actor, threatPos, outRight.hideX, 0, outRight.hideZ, true, false);
  assert.ok(Number.isFinite(scR), `right peek spot should be valid, got ${scR}`);
  assert.ok(Number.isFinite(scL), `left peek spot should be valid, got ${scL}`);
  assert.ok(Number.isFinite(scHide), `hide spot behind fuel-hut should be valid, got ${scHide}`);
  assert.ok(scR > scL, 'right-shoulder peek should outscore left-shoulder peek when undamaged');

  // Water point outside fuel-dock (x=5.0) must be hard-rejected
  const scWater = scoreCoverSpot(G, actor, threatPos, 5.0, 0, -23.0, false, false);
  assert.equal(scWater, -Infinity, 'water drop point must be rejected');
});

test('2. Direct-fire muzzle-clip & aimRayClipsWall suppression paired with active PEEK_OUT movement', async () => {
  const G = await worldPromise;
  const fuelHut = G.level.blocks.find((b) => b.tag === 'fuel-hut');
  const brain = {};
  const actor = makeActor([0, 0, -23.8]);
  const move = makeMove();
  const it = makeIntent(true);
  const snap = {
    pos: { x: 0, y: 0, z: -16.0 },
    lastSeenPos: { x: 0, y: 0, z: -16.0 },
    lastSeenAge: 0.1,
    muzzleClear: false,
    aimRayClipsWall: true,
    canLobOverCover: false,
    occluderBlock: fuelHut.id,
  };

  const st = evaluateCoverPeek(brain, G, actor, 1 / 60, move, it, snap, { family: 'shooter', isChargeWeapon: false }, { isRanked: false });
  assert.equal(it.fire, false, 'direct-fire weapon must suppress wall-clipped fire');
  assert.equal(st.suppressFire, true);
  assert.equal(st.state, 'PEEK_OUT', 'must actively enter PEEK_OUT instead of passively suppressing fire');
  assert.ok(Math.hypot(move.x, move.z) > 0.9, 'must actively steer toward the OBB peek edge');
  assert.ok(Math.abs(st.peekX) <= 3.1, 'peek target must stay safely away from water edge');

  // Once muzzle clears and aim ray no longer clips, transition PEEK_OUT -> SHOOT
  const it2 = makeIntent(true);
  const snapClear = { ...snap, muzzleClear: true, aimRayClipsWall: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, move, it2, snapClear, { family: 'shooter', isChargeWeapon: false }, { isRanked: false });
  assert.equal(st.state, 'SHOOT');
  assert.equal(it2.fire, true, 'firing resumes once muzzle is clear');
});

test('3. Charge weapon (charger) pre-charges behind cover and transitions HIDE -> PEEK_OUT at charge >= 0.72', async () => {
  const G = await worldPromise;
  const fuelHut = G.level.blocks.find((b) => b.tag === 'fuel-hut');
  const brain = {};
  const actor = makeActor([0, 0, -23.8], {
    weapon: { id: 'charger', kind: 'charger', behaviorKind: 'charger', range: 24 },
    weaponRuntime: { charging: false, charge: 0 },
  });
  const profile = { family: 'charger', isChargeWeapon: true, chargeDurationSec: 1.0 };
  const move = makeMove();
  const snap = {
    pos: { x: 0, y: 0, z: -14.0 },
    lastSeenPos: { x: 0, y: 0, z: -14.0 },
    lastSeenAge: 0.05,
    muzzleClear: true,
    aimRayClipsWall: false,
    canLobOverCover: false,
    occluderBlock: fuelHut.id,
  };

  // Start uncharged at dist > 7m -> enters HIDE to pre-charge behind cover
  const it0 = makeIntent(true);
  const st = evaluateCoverPeek(brain, G, actor, 1 / 60, move, it0, snap, profile, { isRanked: false });
  assert.equal(st.state, 'HIDE');
  assert.equal(it0.fire, true, 'charger must hold fire to pre-charge behind cover');
  assert.equal(it0.squid, false, 'charger must not squid-cancel while charging');

  // While charging < 0.72 (even with blocked muzzle behind cover), NEVER clear it.fire!
  actor.weaponRuntime.charging = true;
  actor.weaponRuntime.charge = 0.50;
  const it1 = makeIntent(true);
  evaluateCoverPeek(brain, G, actor, 0.1, move, it1, { ...snap, muzzleClear: false }, profile, { isRanked: false });
  assert.equal(st.state, 'HIDE');
  assert.equal(it1.fire, true, 'charge < 0.82 must NEVER clear it.fire');

  // At charge >= 0.72 -> transition HIDE -> PEEK_OUT while still holding charge (< 0.82)
  actor.weaponRuntime.charge = 0.75;
  const it2 = makeIntent(true);
  evaluateCoverPeek(brain, G, actor, 0.1, move, it2, { ...snap, muzzleClear: false }, profile, { isRanked: false });
  assert.equal(st.state, 'PEEK_OUT', 'charger must peek out at charge >= 0.72');
  assert.equal(it2.fire, true, 'must keep holding charge while peeking out below 0.82');
  assert.ok(Math.hypot(move.x, move.z) > 0.9, 'must steer toward peek edge');
});

test('4. Opposite-edge flank flip (edgeSide -> -edgeSide) when damaged in HIDE', async () => {
  const G = await worldPromise;
  const fuelHut = G.level.blocks.find((b) => b.tag === 'fuel-hut');
  const brain = {};
  const actor = makeActor([0, 0, -23.8], { hp: 45, lastDamage: 0.4 });
  const move = makeMove();
  const snap = {
    pos: { x: 0, y: 0, z: -16.0 },
    lastSeenPos: { x: 0, y: 0, z: -16.0 },
    lastSeenAge: 0.1,
    muzzleClear: true,
    aimRayClipsWall: false,
    canLobOverCover: false,
    occluderBlock: fuelHut.id,
  };

  // Enter HIDE (low HP + recent damage)
  const st = evaluateCoverPeek(brain, G, actor, 0.05, move, makeIntent(true), snap, { family: 'shooter' });
  assert.equal(st.state, 'HIDE');
  const initialSide = st.edgeSide;
  const initialPeekX = st.peekX;

  // Step 0.06s in HIDE, then take fresh damage (lastDamage = 0.1 < 0.25)
  actor.lastDamage = 0.10;
  evaluateCoverPeek(brain, G, actor, 0.06, move, makeIntent(false), { ...snap, muzzleClear: false }, { family: 'shooter' });
  assert.equal(st.edgeSide, -initialSide, 'taking damage in HIDE must flip edgeSide to opposite edge');
  assert.ok(Math.sign(st.peekX) === -Math.sign(initialPeekX), 'peekX must move to the opposite side of fuel-hut');

  // Subsequent frame of the same hit (lastDamage still < 0.25) must NOT double-flip back
  evaluateCoverPeek(brain, G, actor, 1 / 60, move, makeIntent(false), { ...snap, muzzleClear: false }, { family: 'shooter' });
  assert.equal(st.edgeSide, -initialSide, 'edge flip must debounce within the same damage event');
});

test('5. Ranked HIDE cap (<= 0.90s), holdDuelLock cap (<= 1.2s), and Tower rider / carrier hard-bypass', async () => {
  const G = await worldPromise;
  const fuelHut = G.level.blocks.find((b) => b.tag === 'fuel-hut');
  const brain = {};
  const actor = makeActor([0, 0, -23.8], { hp: 40, ink: 15, lastDamage: 0.35 });
  const move = makeMove();
  const snap = {
    pos: { x: 0, y: 0, z: -16.0 },
    lastSeenPos: { x: 0, y: 0, z: -16.0 },
    lastSeenAge: 0.2,
    muzzleClear: true,
    aimRayClipsWall: false,
    canLobOverCover: false,
    occluderBlock: fuelHut.id,
  };

  // Enter HIDE in Ranked mode
  const st = evaluateCoverPeek(brain, G, actor, 0.05, move, makeIntent(true), snap, { family: 'shooter' }, { isRanked: true });
  assert.equal(st.state, 'HIDE');
  assert.equal(st.holdDuelLock, true);

  // Advance to 0.92s in HIDE (still low ink/HP) -> Ranked cap (0.90s) forces exit to PEEK_OUT!
  actor.lastDamage = 99;
  for (let i = 0; i < 18; i++) {
    evaluateCoverPeek(brain, G, actor, 0.05, move, makeIntent(false), { ...snap, muzzleClear: false, lastSeenAge: 0.5 }, { family: 'shooter' }, { isRanked: true });
  }
  assert.equal(st.state, 'PEEK_OUT', 'Ranked HIDE must exit at <= 0.90s cap');

  // Continue in PEEK_OUT past lockT > 1.2s -> holdDuelLock must become false!
  for (let i = 0; i < 10; i++) {
    evaluateCoverPeek(brain, G, actor, 0.05, move, makeIntent(false), { ...snap, muzzleClear: false, lastSeenAge: 0.8 }, { family: 'shooter' }, { isRanked: true });
  }
  assert.equal(st.holdDuelLock, false, 'holdDuelLock must cap at <= 1.2s');

  // Hard bypass: Tower rider immediately resets to OPEN with holdDuelLock = false and untouched move
  const riderBrain = {};
  const riderMove = makeMove().set(0, 0, 0);
  const riderIt = makeIntent(true);
  const riderSt = evaluateCoverPeek(
    riderBrain, G, actor, 1 / 60, riderMove, riderIt,
    { ...snap, muzzleClear: false, aimRayClipsWall: true },
    { family: 'shooter' },
    { isRanked: true, isTowerRider: true }
  );
  assert.equal(riderSt.state, 'OPEN');
  assert.equal(riderSt.holdDuelLock, false);
  assert.equal(riderMove.x, 0);
  assert.equal(riderMove.z, 0);

  // Hard bypass: Objective carrier (Rainmaker / Power Clam) resets to OPEN
  const carrierSt = evaluateCoverPeek(
    brain, G, actor, 1 / 60, move, makeIntent(true),
    { ...snap, muzzleClear: false },
    { family: 'shooter' },
    { isRanked: true, isObjectiveCarrier: true }
  );
  assert.equal(carrierSt.state, 'OPEN');
  assert.equal(carrierSt.holdDuelLock, false);
});
