import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CHARGER_PAINT_TUNING,
  applyChargerTurfPaint,
  applyChargerCombat,
} from '../runtime/bot-ai-charger.mjs';
import {
  botApplyTurfPaintMechanics,
  botApplyTurfCombatPaint,
} from '../runtime/bot-turf-paint.mjs';
import { getWeaponTurfOverride } from '../runtime/bot-ai-weapon-turf-overrides.mjs';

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
    lengthSq() {
      return this.x * this.x + this.y * this.y + this.z * this.z;
    },
  };
}

function makeRealArenaG({ wallDist = Infinity, ownVal = 0.0 } = {}) {
  return {
    time: 20,
    match: { mode: 'turf', time: 60 },
    level: {
      bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 },
      faces: new Array(12).fill({}),
      groundHeight() {
        return 0;
      },
    },
    nav: { nodes: new Array(32).fill({}) },
    physics: {
      raycast(origin, dir, maxDist, out) {
        if (wallDist < maxDist) {
          if (out) { out.hit = true; out.dist = wallDist; return out; }
          return { hit: true, dist: wallDist };
        }
        if (out) { out.hit = false; out.dist = maxDist; return out; }
        return { hit: false, dist: maxDist };
      },
    },
    paint: {
      grid: new Uint8Array(16),
      regionStats(x, y, z, r, team, out) {
        out.own = ownVal;
        out.enemy = 0.0;
        out.empty = 1 - ownVal;
        out.n = 10;
        return out;
      },
    },
  };
}

test('A1-1: s3ReleaseHold on legacy charger/charger_scope holds kid form (_turfHoldKid=true, it.squid=false)', () => {
  const G = makeRealArenaG();
  for (const [id, scoped] of [
    ['charger', false],
    ['charger_scope', true],
  ]) {
    const actor = {
      id: 11,
      team: 0,
      alive: true,
      groundTeam: 1,
      pos: { x: 0, y: 0, z: 0 },
      aimYaw: 0,
      weapon: {
        id,
        kind: 'charger',
        scoped,
        scopedCharge: scoped,
        sourceMainActor: scoped ? undefined : 'WeaponChargerNormal',
        chargeTime: 1.0,
        rangeMax: scoped ? 27 : 24.037,
      },
      weaponRunner: {
        charging: false,
        charge: 0,
        cooldown: 0,
        s3ReleaseHold: true,
        s3HeldCharge: 1.0,
      },
      intent: { fire: false, squid: true },
    };
    const brain = {
      t: 20,
      _turfPaintLatch: false,
      _turfPaintValidated: true,
      _turfPaintPitchReady: true,
      paintPause: 0,
      _pathRemaining: () => 12,
    };

    botApplyTurfPaintMechanics(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.65, {
      needPaint: false,
      pitchReady: true,
    });
    assert.equal(actor.intent.fire, false, `${id} keeps fire=false during s3ReleaseHold`);
    assert.equal(actor.intent.squid, false, `${id} clears squid during s3ReleaseHold`);
    assert.equal(brain._turfHoldKid, true, `${id} sets _turfHoldKid=true during s3ReleaseHold even when wantPaintNow=false`);

    // Combat path also clears squid during s3ReleaseHold
    actor.intent.squid = true;
    applyChargerCombat({ react: 0, strafeS: 0.5 }, G, actor, 1 / 60, makeMove(), {
      dist: 16,
      range: 21.6,
      dx: 0,
      dz: 16,
      enemyVisible: true,
      aimed: true,
      off: 0.01,
      inkFrac: 0.65,
      idealYaw: 0,
      idealPitch: 0,
      wantYaw: 0,
      wantPitch: 0,
    });
    assert.equal(actor.intent.squid, false, `${id} combat clears squid during s3ReleaseHold`);
  }
});

test('A1-2: s3-charger-normalscope catalogState.pending holds kid form even when wantPaintNow turns false', () => {
  const G = makeRealArenaG();
  const actor = {
    id: 12,
    team: 0,
    alive: true,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    weapon: {
      id: 's3-charger-normalscope',
      kind: 'catalog',
      behaviorKind: 'charger',
      sourceMainActor: 'WeaponChargerNormalScope',
      scopedCharge: true,
      chargeTime: 1.0,
      rangeMax: 26.037,
      catalogRecord: { id: 's3-charger-normalscope' },
    },
    weaponRunner: {
      charging: false,
      charge: 0,
      cooldown: 0,
      catalogState: { pending: { frames: 4 } },
    },
    intent: { fire: false, squid: false },
  };
  const brain = {
    t: 20,
    _turfPaintLatch: false,
    _turfPaintValidated: true,
    _turfPaintPitchReady: true,
    paintPause: 0,
    _pathRemaining: () => 12,
  };

  botApplyTurfPaintMechanics(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.7, {
    needPaint: false,
    pitchReady: true,
  });
  assert.equal(actor.intent.squid, false, 'normalscope stays in kid form during catalogState.pending');
  assert.equal(brain._turfHoldKid, true, 'normalscope protects catalogState.pending in _turfHoldKid');
});

test('A1-3: botApplyTurfCombatPaint does not force-cancel charger/normalscope charges at 25m-27.5m real reach', () => {
  const G = makeRealArenaG();
  const cases = [
    ['charger', 21.63, 25.0, false],
    ['s3-charger-normalscope', 23.43, 27.5, true],
    ['s3-charger-longscope', 27.95, 33.0, true],
  ];
  for (const [id, range, dist, isCatalog] of cases) {
    const actor = {
      id: 13,
      team: 0,
      alive: true,
      groundTeam: 1,
      pos: { x: 0, y: 0, z: 0 },
      weapon: {
        id,
        kind: isCatalog ? 'catalog' : 'charger',
        behaviorKind: 'charger',
        rangeMax: range / 0.9,
      },
      weaponRunner: { charging: true, charge: 0.45, cooldown: 0 },
      intent: { fire: true, squid: false },
    };
    botApplyTurfCombatPaint({ bombCd: 5 }, G, actor, 1 / 60, makeMove(), true, 0, 0, dist, range, 0.75);
    assert.equal(actor.intent.fire, true, `${id} must not be force-cancelled by botApplyTurfCombatPaint at dist=${dist}m`);
  }
});

test('A1-4: legacy charger uses lethal 1.0 full charge in real combat instead of non-lethal 0.95', () => {
  const G = makeRealArenaG();
  const actor = {
    id: 14,
    team: 0,
    alive: true,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    weapon: {
      id: 'charger',
      kind: 'charger',
      sourceMainActor: 'WeaponChargerNormal',
      chargeTime: 1.0,
      rangeMax: 24.037,
    },
    weaponRunner: { charging: true, charge: 0.96, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  const brain = { react: 0, strafeS: 0.5, seeTimer: 1.5 };

  applyChargerCombat(brain, G, actor, 1 / 60, makeMove(), {
    family: 'charger',
    dist: 18,
    range: 21.63,
    dx: 0,
    dz: 18,
    enemyVisible: true,
    aimed: true,
    off: 0.01,
    inkFrac: 0.8,
    idealYaw: 0,
    idealPitch: 0,
    wantYaw: 0,
    wantPitch: 0,
  });
  assert.equal(actor.intent.fire, true, 'real legacy charger must NOT release at non-lethal 0.96 charge');

  actor.weaponRunner.charge = 1.0;
  applyChargerCombat(brain, G, actor, 1 / 60, makeMove(), {
    family: 'charger',
    dist: 18,
    range: 21.63,
    dx: 0,
    dz: 18,
    enemyVisible: true,
    aimed: true,
    off: 0.01,
    inkFrac: 0.8,
    idealYaw: 0,
    idealPitch: 0,
    wantYaw: 0,
    wantPitch: 0,
  });
  assert.equal(actor.intent.fire, false, 'real legacy charger releases cleanly at lethal 1.0 full charge');
});

test('A1-5: 2nd full charge after micro-refill completes without 65% lowInk abort, and short corridors avoid forced full charge', () => {
  const openG = makeRealArenaG({ wallDist: Infinity, ownVal: 0.0 });
  for (const [id, src, arch, scoped] of [
    ['charger', 'WeaponChargerNormal', 'standard', false],
    ['s3-charger-normalscope', 'WeaponChargerNormalScope', 'standardScope', true],
  ]) {
    const resume = CHARGER_PAINT_TUNING[arch].swimRefillResume;
    const ov = getWeaponTurfOverride({ id });
    assert.ok(resume >= 0.50, `${id} swimRefillResume (${resume}) must support 2 full charges cleanly`);
    assert.ok(ov.longLineInkMin >= 0.28 && ov.longLineInkMin < resume, `${id} longLineInkMin (${ov.longLineInkMin}) must align below resume (${resume})`);

    // 2nd shot starts at resume - 0.18; midway at charge=0.65 ink is ~0.13 -> must NOT abort
    const actor = {
      id: 15,
      team: 0,
      alive: true,
      groundTeam: 1,
      pos: { x: 0, y: 0, z: 0 },
      aimYaw: 0,
      weapon: { id, kind: scoped ? 'catalog' : 'charger', behaviorKind: 'charger', sourceMainActor: src, scoped, scopedCharge: scoped, chargeTime: 1.0, rangeMax: scoped ? 26.037 : 24.037 },
      weaponRunner: { charging: true, charge: 0.65, cooldown: 0 },
      intent: { fire: true, squid: false },
    };
    const brain = {
      t: 20,
      _turfPaintLatch: true,
      _turfPaintValidated: true,
      _chargerActiveTargetCharge: 1.0,
      _chargerTargetYaw: 0,
      _chargerTargetLen: 20,
      paintPause: 0,
    };
    applyChargerTurfPaint(brain, openG, actor, 1 / 60, makeMove(), true, 0, 0.13, {
      pitchReady: true,
      wantPaintNow: true,
      cache: { effOwn: 0.1, effEnemy: 0, farUnpaintedDist: 14.0, farNeed: 0.9, probeReach: 14.0 },
    });
    assert.equal(actor.intent.fire, true, `${id} must finish 2nd full charge at ink=0.13 instead of aborting at 65%`);

    // Short wall-blocked corridor (wall at 6m) must NOT force 1.0 full charge even when farUnpaintedDist=14.0
    const wallG = makeRealArenaG({ wallDist: 6.0, ownVal: 0.0 });
    const wallActor = {
      ...actor,
      weaponRunner: { charging: false, charge: 0, cooldown: 0 },
      intent: { fire: false, squid: false },
    };
    const wallBrain = {
      t: 20,
      _turfPaintLatch: true,
      _turfPaintValidated: true,
      _chargerShotCount: 3, // longLineEvery=4 slot (3 % 4 === 3) -> must also NOT insert 0.34 valley in real arena
      paintPause: 0,
    };
    applyChargerTurfPaint(wallBrain, wallG, wallActor, 1 / 60, makeMove(), true, 0, 0.70, {
      pitchReady: true,
      wantPaintNow: true,
      cache: { effOwn: 0.1, effEnemy: 0, farUnpaintedDist: 14.0, farNeed: 0.9, probeReach: 14.0, nearUnpainted: true },
    });
    assert.equal(wallActor.intent.fire, true, `${id} fires tap in short corridor`);
    assert.ok(wallBrain._chargerActiveTargetCharge <= 0.10, `${id} must choose tap (<=0.10) instead of forced full or 0.34 valley in 6m corridor, got ${wallBrain._chargerActiveTargetCharge}`);
  }

  // Legacy charger during s3ChargerPostShot > 0 must not force squid=true during post-shot cooldown
  const postActor = {
    id: 17,
    team: 0,
    alive: true,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    weapon: { id: 'charger', kind: 'charger', sourceMainActor: 'WeaponChargerNormal', chargeTime: 1.0, rangeMax: 24.037 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0.08, s3ChargerPostShot: 0.06 },
    intent: { fire: false, squid: false },
  };
  applyChargerTurfPaint({ t: 20, _turfPaintLatch: true, _turfPaintValidated: true }, openG, postActor, 1 / 60, makeMove(), true, 0, 0.70, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(postActor.intent.squid, false, 'legacy charger suppresses post-shot squid while s3ChargerPostShot > 0');
});

test('A1-6: quick and keeper retain combat cancellation but protect an admitted pending paint shot', () => {
  assert.deepEqual(getWeaponTurfOverride({ id: 's3-charger-quick' }), { longLineInkMin: 0.58, strafeRatio: 0.54 });
  assert.deepEqual(getWeaponTurfOverride({ id: 's3-charger-keeper' }), { longLineInkMin: 0.66, strafeRatio: 0.58 });

  const G = makeRealArenaG();
  for (const [id, src] of [
    ['s3-charger-quick', 'WeaponChargerQuick'],
    ['s3-charger-keeper', 'WeaponChargerKeeper'],
  ]) {
    // botApplyTurfCombatPaint keeps original range * 1.12 cancellation for non-target quick/keeper
    const actor = {
      id: 16,
      team: 0,
      alive: true,
      groundTeam: 1,
      pos: { x: 0, y: 0, z: 0 },
      weapon: { id, kind: 'catalog', behaviorKind: 'charger', sourceMainActor: src, rangeMax: 16.5 },
      weaponRunner: { charging: true, charge: 0.45, cooldown: 0 },
      intent: { fire: true, squid: false },
    };
    botApplyTurfCombatPaint({ bombCd: 5 }, G, actor, 1 / 60, makeMove(), true, 0, 0, 17.5, 14.85, 0.75);
    assert.equal(actor.intent.fire, false, `${id} retains original botApplyTurfCombatPaint cancellation behavior`);

    // The controller already requests kid form for pending shots; transit must honor it.
    const pActor = {
      ...actor,
      weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { pending: { frames: 3 } } },
      intent: { fire: false, squid: false },
    };
    const pBrain = {
      t: 20,
      _turfPaintLatch: false,
      _turfPaintValidated: true,
      _turfPaintPitchReady: true,
      paintPause: 0,
      _pathRemaining: () => 12,
    };
    botApplyTurfPaintMechanics(pBrain, G, pActor, 1 / 60, makeMove(), true, 0, 0.7, {
      needPaint: false,
      pitchReady: true,
    });
    assert.equal(pBrain._turfHoldKid, true, `${id} pending paint shot survives transit`);
    assert.equal(pActor.intent.squid, false);
    pActor.weaponRunner.catalogState.pending = null;
    botApplyTurfPaintMechanics(pBrain, G, pActor, 1 / 60, makeMove(), true, 0, 0.7, { needPaint: false, pitchReady: true });
    assert.equal(pBrain._turfHoldKid, false, `${id} returns to ordinary transit after pending shot clears`);
  }
});

test('A1-7: release tick with wr.charging=true holds kid form (_turfHoldKid=true, intent.squid=false) even when needPaint=false', () => {
  const G = makeRealArenaG({ ownVal: 0.9 });
  for (const [id, scoped] of [
    ['charger', false],
    ['charger_scope', true],
    ['s3-charger-normalscope', true],
    ['s3-charger-long', false],
    ['s3-charger-longscope', true],
  ]) {
    const actor = {
      id: 101,
      team: 0,
      alive: true,
      groundTeam: 1,
      pos: { x: 0, y: 0, z: 0 },
      aimYaw: 0,
      weapon: { id, kind: 'charger', family: 'charger', scoped, scopedCharge: scoped, chargeTime: 1.0, rangeMax: 27 },
      weaponRunner: { charging: true, charge: 1.0, cooldown: 0, s3ReleaseHold: false, catalogState: { pending: false } },
      intent: { fire: true, squid: true },
    };
    const brain = {
      t: 20,
      _turfPaintLatch: false,
      _turfPaintValidated: true,
      _turfPaintPitchReady: true,
      paintPause: 0,
      _chargerActiveTargetCharge: 1.0,
      _chargerTargetYaw: 0,
      _chargerTargetLen: 18,
      _pathRemaining: () => 12,
    };
    botApplyTurfPaintMechanics(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.82, {
      needPaint: false,
      pitchReady: true,
      currentWantYaw: 0,
      currentWantPitch: 0,
    });
    assert.equal(actor.intent.fire, false, `${id}: release tick should drop fire=false`);
    assert.equal(actor.intent.squid, false, `${id}: release tick must clear squid=false so charge is not cancelled`);
    assert.equal(brain._turfHoldKid, true, `${id}: release tick must hold kid form even when needPaint=false`);
  }
});
