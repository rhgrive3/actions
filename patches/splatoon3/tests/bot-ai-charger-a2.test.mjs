import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHARGER_PAINT_TUNING,
  applyChargerCombat,
  applyChargerTurfPaint,
} from '../runtime/bot-ai-charger.mjs';
import { botMidProbeParams } from '../runtime/bot-turf-paint.mjs';
import { shouldAllowCommonRetreat } from '../runtime/bot-weak-weapon-combat.mjs';

function makeMove(x = 0, y = 0, z = 0) {
  return {
    x,
    y,
    z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
    length() { return Math.hypot(this.x, this.y, this.z); },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
  };
}

function makeHighGroundGame({ perchY = 4.0, plazaY = 0.0 } = {}) {
  const level = {
    bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 },
    groundHeight(_x, z) {
      return z >= 6 ? plazaY : perchY;
    },
    raycastHit() {
      return null;
    },
  };
  const paint = {
    grid: new Uint8Array(64),
    regionStats(x, y, z, _r, _team, out) {
      // Simulate real engine's +/-2.5m vertical face filter:
      // Lower plaza at z >= 6 has floor at plazaY (0.0m). Sampling at perchY (4.0m) returns n = 0.
      const floorY = z >= 6 ? plazaY : perchY;
      const inBand = Math.abs(y - floorY) <= 2.5;
      const res = out || { n: 0, own: 0, enemy: 0 };
      if (!inBand) {
        res.n = 0;
        res.own = 0;
        res.enemy = 0;
        return res;
      }
      // Unpainted lower plaza ahead (z >= 6, centered around x = 0)
      if (z >= 6 && Math.abs(x) < 12) {
        res.n = 40;
        res.own = 0.05;
        res.enemy = 0.25;
      } else {
        res.n = 40;
        res.own = 0.95;
        res.enemy = 0.0;
      }
      return res;
    },
  };
  const nav = { nodes: Array.from({ length: 24 }, (_, i) => ({ x: 0, y: plazaY, z: i * 2 })) };
  return { time: 10, level, paint, nav, match: { mode: 'turf', time: 80 } };
}

test('A2-1: s3-charger-longscope does not walk forward toward enemy while charging at 25m (dot <= 0) and tightened _wAw / 2-pre', () => {
  const botsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'inkwave-public/src/game/bots.js'),
    'utf8'
  );
  assert.match(
    botsSrc,
    /_wid === 's3-charger-longscope'\)\s*_wAw = 32\.5\b/,
    's3-charger-longscope _wAw must be tightened from 35 to 32.5'
  );

  // Enemy at +Z (dx=0, dz=25), bots.js:188 passed a forward move vector (0, 0, 1)
  const actor = {
    id: 301,
    alive: true,
    hp: 100,
    groundTeam: 1,
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerLongScope', id: 's3-charger-longscope', scoped: true, rangeMax: 31.05 },
    weaponRunner: { charging: true, charge: 0.45, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  const move = makeMove(0, 0, 1);
  applyChargerCombat({ seeTimer: 2, react: 0, strafeS: 0.4 }, {}, actor, 1 / 60, move, {
    family: 'charger',
    dist: 25.0,
    range: 27.945,
    dx: 0,
    dz: 25.0,
    enemyVisible: true,
    aimed: true,
    off: 0.01,
    inkFrac: 0.8,
    idealYaw: 0,
    idealPitch: 0,
    wantYaw: 0,
    wantPitch: 0,
  });
  const forwardDot = move.x * 0 + move.z * 1;
  assert.ok(forwardDot <= 1e-6, `longscope must not walk forward at 25m while charging, got dot=${forwardDot}`);

  // 2-pre must not fire at 35.0m (exceeds effRange * 1.05 = 32.60m)
  const farActor = {
    id: 302,
    alive: true,
    hp: 100,
    groundTeam: 1,
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerLongScope', id: 's3-charger-longscope', scoped: true, rangeMax: 31.05 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  applyChargerCombat({ seeTimer: 2, react: 0, strafeS: 0.4 }, {}, farActor, 1 / 60, makeMove(), {
    family: 'charger',
    dist: 35.0,
    range: 27.945,
    dx: 0,
    dz: 35.0,
    enemyVisible: true,
    aimed: false,
    off: 0.05,
    inkFrac: 0.8,
    idealYaw: 0,
    idealPitch: 0,
    wantYaw: 0.05,
    wantPitch: 0,
  });
  assert.equal(farActor.intent.fire, false, '2-pre must not pre-charge at 35m');
});

test('A2-2: s3-charger-longscope disengages and retreats when !onOwnInk && hp < 45 && dist < 11', () => {
  const actor = {
    id: 303,
    alive: true,
    hp: 40,
    groundTeam: 2, // enemy ink (!onOwnInk)
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerLongScope', id: 's3-charger-longscope', scoped: true, rangeMax: 31.05 },
    weaponRunner: { charging: true, charge: 0.35, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  const move = makeMove(0, 0, 1);
  applyChargerCombat({ seeTimer: 2, react: 0, strafeS: 0.5 }, {}, actor, 1 / 60, move, {
    family: 'charger',
    dist: 9.5,
    range: 27.945,
    dx: 0,
    dz: 9.5,
    enemyVisible: true,
    aimed: true,
    off: 0.02,
    inkFrac: 0.8,
    idealYaw: 0,
    idealPitch: 0,
    wantYaw: 0,
    wantPitch: 0,
  });
  assert.equal(actor.intent.fire, false, 'longscope must cancel charge when low HP & rushed off own ink');
  assert.ok(move.z < -0.2, `longscope must retreat backward (move.z < -0.2), got move.z=${move.z}`);
});

test('A2-3: s3-charger-long scans lower unpainted plaza from high ground (py - gy >= 2.5m) and uses bipolar paint', () => {
  const G = makeHighGroundGame({ perchY: 4.0, plazaY: 0.0 });
  const weapon = {
    id: 's3-charger-long',
    sourceMainActor: 'WeaponChargerLong',
    rangeMax: 29.05,
    chargeTime: 1.533,
  };
  const actor = {
    id: 304,
    team: 1,
    alive: true,
    pos: { x: 0, y: 4.0, z: 0 },
    groundTeam: 1,
    aimYaw: 0,
    aimPitch: -0.05,
    weapon,
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  const brain = { _chargerShotCount: 1, sweep: 0, paintPause: 0 };
  applyChargerTurfPaint(brain, G, actor, 1 / 60, makeMove(0, 0, 1), true, 0, 0.85, {
    wantPaintNow: true,
    pitchReady: true,
    cache: { effOwn: 0.15, effEnemy: 0.25, farDist: 4, farUnpaintedDist: 4, farNeed: 0.2, nearUnpainted: false },
  });
  assert.ok(
    (brain._chargerTargetLen || 0) >= 10.0,
    `s3-charger-long must detect unpainted lower plaza from high ground, got _chargerTargetLen=${brain._chargerTargetLen}`
  );
  assert.equal(CHARGER_PAINT_TUNING.long.fullDistThresh, 13.5, 'fullDistThresh calibrated to 13.5 after fixing release-tick squid cancel');

  // Bipolar paint check: on real paint grid with short corridor (< 18m), must NOT pick 0.34-0.36 longLineCharge valley
  const flatG = {
    time: 12,
    level: { bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 }, groundHeight: () => 0, raycastHit: () => ({ dist: 11.0 }) },
    paint: {
      grid: new Uint8Array(64),
      regionStats(_x, _y, _z, _r, _t, out) {
        const res = out || { n: 0, own: 0, enemy: 0 };
        res.n = 20; res.own = 0.2; res.enemy = 0.25;
        return res;
      },
    },
    nav: { nodes: Array.from({ length: 24 }, (_, i) => ({ x: 0, y: 0, z: i * 2 })) },
    match: { mode: 'turf', time: 80 },
  };
  const brainFlat = { _chargerShotCount: CHARGER_PAINT_TUNING.long.longLineEvery - 1, sweep: 0, paintPause: 0 };
  const actorFlat = {
    id: 305,
    team: 1,
    alive: true,
    pos: { x: 0, y: 0, z: 0 },
    groundTeam: 1,
    aimYaw: 0,
    aimPitch: -0.05,
    weapon,
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  applyChargerTurfPaint(brainFlat, flatG, actorFlat, 1 / 60, makeMove(0, 0, 1), true, 0, 0.85, {
    wantPaintNow: true,
    pitchReady: true,
    cache: { effOwn: 0.2, effEnemy: 0.25, farUnpaintedDist: 6.0, farNeed: 0.3, nearUnpainted: false },
  });
  assert.ok(
    brainFlat._chargerActiveTargetCharge <= 0.05 || brainFlat._chargerActiveTargetCharge >= 0.99,
    `bipolar paint must avoid 0.34-0.36 mid-charge valley, got ${brainFlat._chargerActiveTargetCharge}`
  );

  // TARGET_LONG_PROBE_PROFILES check for s3-charger-long and charger_scope
  const longProbe = botMidProbeParams({ id: 's3-charger-long', rangeMax: 29.05 }, 'charger');
  assert.equal(longProbe.dMid, 14.5);
  assert.equal(longProbe.dFlank, 14.0);
  assert.equal(longProbe.useGroundY, true);

  const scopeProbe = botMidProbeParams({ id: 'charger_scope', rangeMax: 24.04 }, 'charger');
  assert.equal(scopeProbe.dMid, 13.5);
  assert.equal(scopeProbe.dFlank, 13.2);
  assert.equal(scopeProbe.useGroundY, true);
});

test('A2-4: s3-charger-long and charger_scope allow emergency common retreat at hp < 35, charge = 0.5, dist < 11.5', () => {
  // 2026-12-11 contract change (bot-engagement.mjs botLowHpRetreatWorthwhile): inside the
  // visible enemy's reach (default 9.5 m + 0.5 m margin when its weapon is unknown) every
  // non-shooter/dualies Bot fights on; the per-weapon valves below apply where escape works.
  const brain = { seeTimer: 2, target: { pos: { x: 0, y: 0, z: 10.6 } } };
  const longActor = {
    hp: 30,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-charger-long' },
    weaponRunner: { charging: true, charge: 0.5 },
  };
  assert.equal(shouldAllowCommonRetreat(brain, longActor), true, 's3-charger-long must allow close critical-HP retreat');

  const legacyScope = {
    hp: 30,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 'charger_scope' },
    weaponRunner: { charging: true, charge: 0.5 },
  };
  assert.equal(shouldAllowCommonRetreat(brain, legacyScope), true, 'charger_scope must allow close critical-HP retreat');
  const inReach = { seeTimer: 2, target: { pos: { x: 0, y: 0, z: 9.0 } } };
  assert.equal(shouldAllowCommonRetreat(inReach, longActor), false, 'inside the enemy reach the escape only hands over free hits');
  assert.equal(shouldAllowCommonRetreat(inReach, legacyScope), false);
});

test('A2-5: s3-charger-long keeps lateral micro-step between charges at 18m and salvages lost-LOS partial charge > 0.35s', () => {
  const actor = {
    id: 306,
    alive: true,
    hp: 100,
    groundTeam: 1,
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerLong', id: 's3-charger-long', rangeMax: 29.05 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0.2 },
    intent: { fire: false, squid: false },
  };
  const move = makeMove(0, 0, 0);
  applyChargerCombat({ seeTimer: 2, react: 0, strafeS: 0.5 }, {}, actor, 1 / 60, move, {
    family: 'charger',
    dist: 18.0,
    range: 26.145,
    dx: 0,
    dz: 18.0,
    enemyVisible: true,
    aimed: true,
    off: 0.02,
    inkFrac: 0.8,
    idealYaw: 0,
    idealPitch: 0,
    wantYaw: 0,
    wantPitch: 0,
  });
  assert.ok(move.length() > 0.1, `s3-charger-long must not freeze (0,0) between charges at 18m, got (${move.x},${move.z})`);

  // Lost LOS with partial charge (0.70 < 0.98 keepMinCharge) at lost = 0.40s (> 0.35s) -> cancel + horizontal salvage
  const lostActor = {
    id: 307,
    alive: true,
    hp: 100,
    groundTeam: 1,
    aimYaw: 0.3,
    weapon: { sourceMainActor: 'WeaponChargerLong', id: 's3-charger-long', rangeMax: 29.05 },
    weaponRunner: { charging: true, charge: 0.70, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  const aimOut = applyChargerCombat({ seeTimer: 0, lostTimer: 0.40, react: 0, strafeS: 0.5 }, {}, lostActor, 1 / 60, makeMove(), {
    family: 'charger',
    dist: 20.0,
    range: 26.145,
    dx: 0,
    dz: 20.0,
    enemyVisible: false,
    aimed: false,
    off: 0.2,
    inkFrac: 0.8,
    idealYaw: 0,
    idealPitch: 0,
    wantYaw: 0,
    wantPitch: 0,
  });
  assert.equal(lostActor.intent.fire, false, 's3-charger-long must cancel non-keepable partial charge after lost > 0.35s');
  assert.ok(aimOut && aimOut.wantPitch === 0.0, 's3-charger-long must salvage >= 0.65 charge horizontally');
});

test('A2-6: s3-charger-quick and s3-charger-keeper remain strictly untouched (non-interference)', () => {
  for (const [id, srcActor] of [
    ['s3-charger-quick', 'WeaponChargerQuick'],
    ['s3-charger-keeper', 'WeaponChargerKeeper'],
  ]) {
    const probe = botMidProbeParams({ id, sourceMainActor: srcActor, rangeMax: 16.0 }, 'charger');
    assert.equal(probe.useGroundY, undefined, `${id} must not receive TARGET_LONG_PROBE_PROFILES`);

    const G = makeHighGroundGame({ perchY: 4.0, plazaY: 0.0 });
    const brain = { _chargerShotCount: 0, sweep: 0, paintPause: 0 };
    const actor = {
      id: 308,
      team: 1,
      alive: true,
      pos: { x: 0, y: 4.0, z: 0 },
      groundTeam: 1,
      aimYaw: 0,
      aimPitch: -0.05,
      weapon: { id, sourceMainActor: srcActor, rangeMax: 16.0 },
      weaponRunner: { charging: false, charge: 0, cooldown: 0 },
      intent: { fire: false, squid: false },
    };
    applyChargerTurfPaint(brain, G, actor, 1 / 60, makeMove(0, 0, 1), true, 0, 0.85, {
      wantPaintNow: true,
      pitchReady: true,
      cache: { effOwn: 0.5, effEnemy: 0, farUnpaintedDist: 4, farNeed: 0.1, nearUnpainted: false },
    });
    // Isolated non-target does not use resolveProbeGroundY -> n=0 on lower plaza
    assert.equal(brain._chargerTargetLen || 0, 0, `${id} must remain isolated in scanChargerBestCorridor`);

    // Non-target quick/keeper are not in TARGET_18/SWARM2 -> shouldAllowCommonRetreat always returns true
    // No weapon-specific valve; only the shared escape-feasibility gate applies.
    const retreatOk = shouldAllowCommonRetreat(
      { seeTimer: 2, target: { pos: { x: 0, y: 0, z: 12 } } },
      { hp: 80, pos: { x: 0, y: 0, z: 0 }, weapon: { id }, weaponRunner: { charging: true, charge: 0.6 } }
    );
    assert.equal(retreatOk, true, `${id} must remain untouched by shouldAllowCommonRetreat`);
    assert.equal(shouldAllowCommonRetreat(
      { seeTimer: 2, target: { pos: { x: 0, y: 0, z: 8 } } },
      { hp: 80, pos: { x: 0, y: 0, z: 0 }, weapon: { id }, weaponRunner: { charging: true, charge: 0.6 } }
    ), false, `${id}: shared escape-feasibility gate inside the enemy reach`);
  }
});

test('A2-7 (Phase 4 R1): charger_scope suppresses premature retreat with high charge, longScope holds lethal charge off own ink, and charger/normalscope 2-pre range is non-empty', () => {
  // 1. charger_scope at hp=80 with charge=0.85 at 12m must NOT trigger premature common retreat
  const brain = { seeTimer: 2, target: { pos: { x: 0, y: 0, z: 12.0 } } };
  const scopeActor = {
    hp: 80,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 'charger_scope' },
    weaponRunner: { charging: true, charge: 0.85 },
  };
  assert.equal(
    shouldAllowCommonRetreat(brain, scopeActor),
    false,
    'charger_scope with hp=80 and charge=0.85 at 12m must suppress premature common retreat'
  );

  // 2. s3-charger-longscope with lethal charge >= 0.70 off own ink must NOT abort charge
  const longScopeActor = {
    id: 309,
    alive: true,
    hp: 35,
    team: 0,
    groundTeam: 2, // enemy ink -> !onOwnInk
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerLongScope', id: 's3-charger-longscope', scoped: true, rangeMax: 31.05 },
    weaponRunner: { charging: true, charge: 0.85, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  applyChargerCombat({ seeTimer: 2, react: 0, strafeS: 0.5 }, {}, longScopeActor, 1 / 60, makeMove(0, 0, 0), {
    family: 'charger',
    dist: 9.0,
    range: 29.5,
    dx: 0,
    dz: 9.0,
    enemyVisible: true,
    aimed: true,
    off: 0.02,
    inkFrac: 0.8,
    idealYaw: 0,
    idealPitch: 0,
    wantYaw: 0,
    wantPitch: 0,
  });
  assert.equal(
    longScopeActor.intent.fire,
    true,
    's3-charger-longscope with lethal charge 0.85 off own ink must keep charging instead of aborting'
  );

  // 3. charger / s3-charger-normalscope 2-pre band [effRange*0.90, effRange*1.16] must actually pre-charge at dist = effRange * 1.13
  for (const [id, srcActor] of [
    ['charger', 'WeaponChargerNormal'],
    ['s3-charger-normalscope', 'WeaponChargerNormalScope'],
  ]) {
    const preActor = {
      id: 310,
      alive: true,
      hp: 100,
      team: 0,
      groundTeam: 1,
      aimYaw: 0,
      weapon: { sourceMainActor: srcActor, id, rangeMax: 24.04 },
      weaponRunner: { charging: false, charge: 0, cooldown: 0 },
      intent: { fire: false, squid: false },
    };
    const effRange = 22.8;
    applyChargerCombat({ seeTimer: 2, react: 0, strafeS: 0.5 }, {}, preActor, 1 / 60, makeMove(0, 0, 0), {
      family: 'charger',
      dist: effRange * 1.13,
      range: effRange,
      dx: 0,
      dz: effRange * 1.13,
      enemyVisible: true,
      aimed: false,
      off: 0.08,
      inkFrac: 0.8,
      idealYaw: 0,
      idealPitch: 0,
      wantYaw: 0,
      wantPitch: 0,
    });
    assert.equal(
      preActor.intent.fire,
      true,
      `${id} must pre-charge in 2-pre band at dist = effRange * 1.13 (non-empty [1.12, 1.16])`
    );
  }
});
