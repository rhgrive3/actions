import { adaptIntegratedBotSource } from '../bot-integration-2099-adapter.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { G, clamp, angleDiff } from '../../../inkwave-public/src/core/ctx.js';
import { PLAYER, DIFFICULTY, SUB } from '../../../inkwave-public/src/config.js';
import {
  applyChargerTurfPaint,
  applyChargerCombat,
} from '../runtime/bot-ai-charger.mjs';
import { TARGET_CHARGER_7_IDS } from '../runtime/bot-charger-targets.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOTS_JS_PATH = path.resolve(__dirname, '../../../inkwave-public/src/game/bots.js');

async function loadBotBrain() {
  const src = adaptIntegratedBotSource('src/game/bots.js', fs.readFileSync(BOTS_JS_PATH, 'utf8'));
  const ctx = vm.createContext({ Math, Number, Set, Map, Array, Object, Boolean, Infinity, NaN, isFinite });
  const mod = new vm.SourceTextModule(src, { context: ctx, identifier: BOTS_JS_PATH });
  const makeSynth = (exportsObj) => {
    const keys = Object.keys(exportsObj);
    return new vm.SyntheticModule(keys, function () {
      for (const k of keys) this.setExport(k, exportsObj[k]);
    }, { context: ctx });
  };
  await mod.link((spec) => {
    if (spec === 'three') return makeSynth(THREE);
    if (spec === '../core/ctx.js') return makeSynth({ G, clamp, angleDiff });
    if (spec === '../config.js') return makeSynth({ PLAYER, DIFFICULTY, SUB });
    if (spec === '../../patches/splatoon3/runtime/bot-charger-targets.mjs') return makeSynth({ TARGET_CHARGER_7_IDS });
    throw new Error(`Unexpected import in bots.js: ${spec}`);
  });
  await mod.evaluate();
  return mod.namespace.BotBrain;
}

function makeMove(x = 0, z = 1) {
  return {
    x,
    y: 0,
    z,
    set(nx, ny, nz) {
      this.x = nx;
      this.y = ny;
      this.z = nz;
      return this;
    },
    multiplyScalar(s) {
      this.x *= s;
      this.y *= s;
      this.z *= s;
      return this;
    },
  };
}

function makeFlatPaintMock(statsFn) {
  return {
    grid: new Uint8Array(64),
    regionStats(x, y, z, r, team, out) {
      const res = statsFn(x, y, z, r, team);
      if (out) {
        out.own = res.own;
        out.enemy = res.enemy;
        out.empty = res.empty;
        out.n = res.n;
        return out;
      }
      return res;
    },
  };
}

test('A4-1: target 7 chargers track 4-yaw overlap history while quick/keeper keep 2-yaw history', () => {
  const targetWeapons = [
    { id: 'charger', sourceMainActor: 'WeaponChargerNormal', chargeTime: 1.0 },
    { id: 'charger_scope', sourceMainActor: 'WeaponChargerNormalScope', scoped: true, chargeTime: 1.0 },
    { id: 's3-charger-normalscope', sourceMainActor: 'WeaponChargerNormalScope', scoped: true, chargeTime: 1.0 },
    { id: 's3-charger-long', sourceMainActor: 'WeaponChargerLong', chargeTime: 1.53 },
    { id: 's3-charger-longscope', sourceMainActor: 'WeaponChargerLongScope', scoped: true, chargeTime: 1.53 },
    { id: 's3-charger-pencil', sourceMainActor: 'WeaponChargerPencil', chargeTime: 1.2 },
    { id: 's3-charger-light', sourceMainActor: 'WeaponChargerLight', chargeTime: 0.33 },
  ];

  // Uniformly unpainted arena so recent-yaw penalty decides which ray wins
  const uniformPaint = makeFlatPaintMock(() => ({ own: 0.0, enemy: 0.0, empty: 1.0, n: 10 }));
  const world = {
    time: 10,
    match: { mode: 'turf', time: 100 },
    paint: uniformPaint,
    level: { bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 } },
  };

  for (const w of targetWeapons) {
    const brain = { t: 10, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
    const actor = {
      id: 1,
      team: 0,
      alive: true,
      groundTeam: 1,
      pos: { x: 0, y: 0, z: 0 },
      aimYaw: 0,
      aimPitch: 0,
      weapon: w,
      weaponRunner: { charging: true, charge: 1.0, cooldown: 0, catalogState: { rounds: 0 } },
      intent: { fire: true, squid: false },
    };
    const move = makeMove(0, 1);

    // Fire 4 distinct lanes (-0.56, -0.28, 0.0, +0.28)
    const firedYaws = [-0.56, -0.28, 0.0, 0.28];
    for (let i = 0; i < 4; i++) {
      brain._chargerTargetYaw = firedYaws[i];
      actor.aimYaw = firedYaws[i];
      brain._chargerScanT = brain.t;
      actor.weaponRunner.charging = true;
      actor.weaponRunner.charge = 1.0;
      actor.intent.fire = true;
      applyChargerTurfPaint(brain, world, actor, 1 / 60, move, true, 0, 0.85, {
        pitchReady: true,
        wantPaintNow: true,
        cache: { effOwn: 0.2, effEnemy: 0.0, flankBias: 0 },
      });
      brain.t += 0.1;
    }

    assert.ok(Array.isArray(brain._chargerRecentYaws), `${w.id}: must populate 4-yaw ring buffer`);
    assert.equal(brain._chargerRecentYaws.length, 4, `${w.id}: ring buffer must retain all 4 fired yaws`);
    // Fresh corridor scan at baseYaw=0: only +0.56 (or +0.65 for pencil) is unpenalized
    brain.t += 1.0;
    brain._chargerScanT = -9;
    actor.weaponRunner.charging = false;
    actor.weaponRunner.charge = 0;
    applyChargerTurfPaint(brain, world, actor, 1 / 60, move, true, 0, 0.85, {
      pitchReady: true,
      wantPaintNow: true,
      cache: { effOwn: 0.2, effEnemy: 0.0, flankBias: 0 },
    });
    if (w.id === 's3-charger-pencil') {
      // R-PEN builds a 5-shot sweep queue; verify all 4 recent yaws are retained in newest-first order
      assert.deepEqual(
        brain._chargerRecentYaws.map((v) => Number(v.toFixed(2))),
        [0.28, 0.0, -0.28, -0.56],
        `${w.id}: ring buffer must keep newest-first 4 fired yaws`,
      );
    } else {
      assert.ok(
        Math.abs(brain._chargerTargetYaw - 0.56) < 0.05,
        `${w.id}: 5th scan should avoid all 4 recently fired lanes (got ${brain._chargerTargetYaw})`,
      );
    }
  }

  // Non-target quick & keeper must NOT use 4-yaw ring buffer
  for (const w of [
    { id: 's3-charger-quick', sourceMainActor: 'WeaponChargerQuick', chargeTime: 0.7 },
    { id: 's3-charger-keeper', sourceMainActor: 'WeaponChargerKeeper', chargeTime: 1.25 },
  ]) {
    const brain = { t: 10, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
    const actor = {
      id: 2,
      team: 0,
      alive: true,
      groundTeam: 1,
      pos: { x: 0, y: 0, z: 0 },
      aimYaw: 0,
      aimPitch: 0,
      weapon: w,
      weaponRunner: { charging: true, charge: 1.0, cooldown: 0, catalogState: { rounds: 0 } },
      intent: { fire: true, squid: false },
    };
    const move = makeMove(0, 1);
    for (const y of [-0.56, -0.28, 0.0, 0.28]) {
      brain._chargerTargetYaw = y;
      brain._chargerScanT = brain.t;
      actor.weaponRunner.charging = true;
      actor.weaponRunner.charge = 1.0;
      applyChargerTurfPaint(brain, world, actor, 1 / 60, move, true, 0, 0.85, {
        pitchReady: true,
        wantPaintNow: true,
        cache: { effOwn: 0.2, effEnemy: 0.0, flankBias: 0 },
      });
      brain.t += 0.1;
    }
    assert.equal(brain._chargerRecentYaws, undefined, `${w.id}: must keep legacy 2-yaw history without _chargerRecentYaws`);
  }
});

test('A4-2: dual-point corridor sampling (0.42 & 0.78) detects unpainted far strip when near/mid is painted', () => {
  // Center ray (yaw=0): painted up to z=16.5m (covers legacy midpoint 0.62*24.04=14.9m), unpainted beyond z=16.5m (0.78*24.04=18.75m)
  const bandPaint = makeFlatPaintMock((x, _y, z) => {
    const isCenter = Math.abs(x) < 2.2;
    if (isCenter && z > 16.5) return { own: 0.0, enemy: 0.0, empty: 1.0, n: 10 };
    return { own: 1.0, enemy: 0.0, empty: 0.0, n: 10 };
  });
  const world = {
    time: 20,
    match: { mode: 'turf', time: 90 },
    paint: bandPaint,
    level: { bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 } },
  };
  const brain = { t: 20, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  const actor = {
    id: 3,
    team: 0,
    alive: true,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    aimPitch: 0,
    weapon: { id: 'charger', sourceMainActor: 'WeaponChargerNormal', chargeTime: 1.0 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  const move = makeMove(0, 1);

  applyChargerTurfPaint(brain, world, actor, 1 / 60, move, true, 0, 0.85, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.5, effEnemy: 0.0, flankBias: 0 },
  });

  assert.ok(
    brain._chargerTargetLen >= 8.0,
    `dual-point scan must detect far unpainted strip on center corridor (got targetLen=${brain._chargerTargetLen})`,
  );
  assert.ok(Math.abs(brain._chargerTargetYaw) < 0.05, `should select center corridor (got yaw=${brain._chargerTargetYaw})`);
});

test('A4-3: charge-to-paint salvage applies to s3-charger-long, charger_scope, and s3-charger-pencil (not quick/keeper)', () => {
  const salvageTargets = [
    { id: 's3-charger-long', sourceMainActor: 'WeaponChargerLong', chargeTime: 1.53, rangeMax: 29.05, lostTimer: 0.90 },
    { id: 'charger_scope', sourceMainActor: 'WeaponChargerNormalScope', scoped: true, chargeTime: 1.0, rangeMax: 27.0, lostTimer: 0.60 },
    { id: 's3-charger-pencil', sourceMainActor: 'WeaponChargerPencil', chargeTime: 1.2, rangeMax: 26.04, lostTimer: 0.60 },
  ];

  for (const spec of salvageTargets) {
    const brain = { lostTimer: spec.lostTimer, _weakChargeHold: 0.2 };
    const actor = {
      id: 4,
      team: 0,
      alive: true,
      groundTeam: 1,
      aimYaw: 0.42,
      aimPitch: -0.25,
      pos: { x: 0, y: 0, z: 0 },
      weapon: spec,
      weaponRunner: { charging: true, charge: 0.75, cooldown: 0, catalogState: { rounds: 0 } },
      intent: { fire: true, squid: false },
    };
    const move = makeMove(0, 1);
    const out = applyChargerCombat(brain, { time: 30 }, actor, 1 / 60, move, {
      dist: 18,
      range: spec.rangeMax * 0.9,
      nx: 0,
      nz: 1,
      inkFrac: 0.55,
      enemyVisible: false,
      clearLos: false,
      aimed: false,
      reactReady: true,
    });
    assert.equal(actor.intent.fire, false, `${spec.id}: releases charge when LOS lost past hold limit`);
    assert.ok(out && Number.isFinite(out.wantYaw), `${spec.id}: returns horizontal salvage aim output`);
    assert.equal(out.wantPitch, 0.0, `${spec.id}: salvage releases horizontally (wantPitch=0.0)`);
  }

  for (const spec of [
    { id: 's3-charger-quick', sourceMainActor: 'WeaponChargerQuick', chargeTime: 0.7, rangeMax: 16.0, lostTimer: 1.0 },
    { id: 's3-charger-keeper', sourceMainActor: 'WeaponChargerKeeper', chargeTime: 1.25, rangeMax: 21.0, lostTimer: 3.2 },
  ]) {
    const brain = { lostTimer: spec.lostTimer, _weakChargeHold: 0.2 };
    const actor = {
      id: 5,
      team: 0,
      alive: true,
      groundTeam: 1,
      aimYaw: 0.42,
      aimPitch: -0.25,
      pos: { x: 0, y: 0, z: 0 },
      weapon: spec,
      weaponRunner: { charging: true, charge: 0.75, cooldown: 0 },
      intent: { fire: true, squid: false },
    };
    const out = applyChargerCombat(brain, { time: 30 }, actor, 1 / 60, makeMove(0, 1), {
      dist: 14,
      range: spec.rangeMax * 0.9,
      nx: 0,
      nz: 1,
      inkFrac: 0.55,
      enemyVisible: false,
      clearLos: false,
      aimed: false,
      reactReady: true,
    });
    assert.equal(out, null, `${spec.id}: non-target charger must not receive salvage aim override`);
  }
});

test('A4-4: high-ground non-combat aimPoint.y relaxes clamp ONLY for target 7 chargers (non-targets strictly >= a.pos.y)', async () => {
  const BotBrain = await loadBotBrain();

  // Verify applyChargerTurfPaint records _chargerDropGroundY on high ground and clears to NaN on flat ground
  const highGroundWorld = {
    time: 25,
    match: { mode: 'turf', time: 80 },
    paint: makeFlatPaintMock(() => ({ own: 0.1, enemy: 0.0, empty: 0.9, n: 10 })),
    level: {
      bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 },
      groundHeight: (_x, z) => (z > 4 ? 0.5 : 4.0),
    },
  };
  const paintBrain = { t: 25, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  const paintActor = {
    id: 9,
    team: 0,
    alive: true,
    groundTeam: 1,
    pos: { x: 0, y: 4.0, z: 0 },
    aimYaw: 0,
    aimPitch: 0,
    weapon: { id: 's3-charger-long', sourceMainActor: 'WeaponChargerLong', chargeTime: 1.53 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  applyChargerTurfPaint(paintBrain, highGroundWorld, paintActor, 1 / 60, makeMove(0, 1), true, 0, 0.85, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.2, effEnemy: 0.0, flankBias: 0 },
  });
  assert.equal(paintBrain._chargerDropGroundY, 0.5, 'target charger records lower ground height _chargerDropGroundY on high ground');

  function runTailOnHighGround(weapon) {
    const actor = {
      id: 10,
      team: 0,
      alive: true,
      grounded: false,
      yaw: 0,
      aimYaw: 0,
      aimPitch: -0.35,
      pos: new THREE.Vector3(0, 4.0, 0),
      vel: new THREE.Vector3(0, 0, 0),
      aimPoint: new THREE.Vector3(0, 4.0, 6.0),
      weapon,
      weaponRunner: { charging: false, charge: 0, cooldown: 0 },
      intent: { move: new THREE.Vector3(), fire: false, squid: false, sub: false, jump: false, special: false },
    };
    const brain = new BotBrain(actor, 'normal');
    brain.mode = 'paint';
    brain.aimYaw = 0;
    brain.aimPitch = -0.35;
    brain._chargerDropGroundY = 0.5;
    brain._tail(1 / 60, new THREE.Vector3(0, 0, 0), 0, -0.35, 6, false);
    return actor.aimPoint.y;
  }

  for (const id of [
    'charger',
    'charger_scope',
    's3-charger-normalscope',
    's3-charger-long',
    's3-charger-longscope',
    's3-charger-pencil',
    's3-charger-light',
  ]) {
    const aimY = runTailOnHighGround({ id, kind: 'charger', rangeMax: 24 });
    assert.ok(
      aimY < 3.6 && aimY >= 1.6,
      `${id}: high-ground aimPoint.y must relax below a.pos.y=4.0 (got ${aimY})`,
    );
  }

  for (const w of [
    { id: 'shooter', kind: 'shooter', range: 12 },
    { id: 's3-charger-quick', kind: 'charger', rangeMax: 16 },
    { id: 's3-charger-keeper', kind: 'charger', rangeMax: 21 },
  ]) {
    const aimY = runTailOnHighGround(w);
    assert.ok(
      aimY >= 4.0 - 1e-9,
      `${w.id}: non-target weapon must strictly preserve aimPoint.y >= a.pos.y=4.0 (got ${aimY})`,
    );
  }
});

test('A4-5 (Phase 4 R1): _chargerDropGroundY relaxes pitch clamp ONLY in paint mode (!footPaint) and clears one-shot in _tail()', async () => {
  const BotBrain = await loadBotBrain();

  function runTailInMode(mode, footPaint = false) {
    const actor = {
      id: 11,
      team: 0,
      alive: true,
      grounded: false,
      yaw: 0,
      aimYaw: 0,
      aimPitch: -0.35,
      pos: new THREE.Vector3(0, 4.0, 0),
      vel: new THREE.Vector3(0, 0, 0),
      aimPoint: new THREE.Vector3(0, 4.0, 6.0),
      weapon: { id: 'charger', kind: 'charger', rangeMax: 24.04 },
      weaponRunner: { charging: false, charge: 0, cooldown: 0 },
      intent: { move: new THREE.Vector3(), fire: false, squid: false, sub: false, jump: false, special: false },
    };
    const brain = new BotBrain(actor, 'normal');
    brain.mode = mode;
    brain._footPaint = footPaint;
    brain.aimYaw = 0;
    brain.aimPitch = -0.35;
    brain._chargerDropGroundY = 0.5;
    brain._tail(1 / 60, new THREE.Vector3(0, 0, 0), 0, -0.35, 6, false);
    return { aimY: actor.aimPoint.y, afterDropY: brain._chargerDropGroundY };
  }

  for (const mode of ['refill', 'ranked', 'retreat']) {
    const res = runTailInMode(mode, false);
    assert.ok(
      res.aimY >= 4.0 - 1e-9,
      `mode='${mode}' must NOT relax aimPoint.y clamp below a.pos.y=4.0 (got ${res.aimY})`
    );
    assert.ok(Number.isNaN(res.afterDropY), `mode='${mode}' must clear _chargerDropGroundY to NaN after _tail()`);
  }

  const footRes = runTailInMode('paint', true);
  assert.ok(
    footRes.aimY >= 4.0 - 1e-9,
    `mode='paint' with _footPaint=true must NOT relax aimPoint.y clamp (got ${footRes.aimY})`
  );
  assert.ok(Number.isNaN(footRes.afterDropY), '_chargerDropGroundY must clear to NaN after one-shot read');

  const paintRes = runTailInMode('paint', false);
  assert.ok(paintRes.aimY < 3.6, `mode='paint' (!footPaint) must relax aimPoint.y (got ${paintRes.aimY})`);
  assert.ok(Number.isNaN(paintRes.afterDropY), '_chargerDropGroundY must clear to NaN after one-shot read in paint mode');
});
