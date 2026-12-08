import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStringerTurfPaint,
  applyStringerCombat,
  classifyStringerArchetype,
  computeStringerCombatCharge,
  computeStringerArcPitch,
  stringerMicroNoise,
} from '../runtime/bot-ai-stringer.mjs';
import { botWeaponPaintProfile } from '../runtime/bot-turf-paint.mjs';

function makeMove(x = 0, z = 1) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

function makeTriStringerWeapon() {
  return {
    id: 's3-stringer-normal',
    sourceMainActor: 'WeaponStringerNormal',
    catalogRecord: {
      family: 'stringer',
      parameters: {
        spl__WeaponStringerParam: {
          ChargeParam: { ChargeFrameMinCharge: 9, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 72 },
        },
      },
    },
    range: 25,
    chargeTime: 72 / 60,
    firstChargeTime: 30 / 60,
  };
}

function makeLactWeapon() {
  return {
    id: 's3-stringer-short',
    sourceMainActor: 'WeaponStringerShort',
    catalogRecord: {
      family: 'stringer',
      parameters: {
        spl__WeaponStringerParam: {
          ChargeParam: { ChargeFrameMinCharge: 6, ChargeFrameMidCharge: 12, ChargeFrameFullCharge: 34 },
        },
      },
    },
    range: 15,
    chargeTime: 34 / 60,
    firstChargeTime: 12 / 60,
  };
}

function makeWellstringWeapon() {
  return {
    id: 's3-stringer-explosion',
    sourceMainActor: 'WeaponStringerExplosion',
    catalogRecord: {
      family: 'stringer',
      parameters: {
        spl__WeaponStringerParam: {
          ChargeParam: { ChargeFrameMinCharge: 12, ChargeFrameMidCharge: 40, ChargeFrameFullCharge: 80 },
        },
      },
    },
    range: 23,
    chargeTime: 80 / 60,
    firstChargeTime: 40 / 60,
  };
}

test('classifyStringerArchetype distinguishes Tri-Stringer, LACT-450, and Wellstring V', () => {
  assert.equal(classifyStringerArchetype(makeTriStringerWeapon()), 'normal');
  assert.equal(classifyStringerArchetype(makeLactWeapon()), 'short');
  assert.equal(classifyStringerArchetype(makeWellstringWeapon()), 'explosion');
});

test('Turf paint preserves WeaponStringerShort stringerChargeCap = 0.14 contract and grounded horizontal shot', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = makeMove(0, 1);
  const weapon = makeLactWeapon();
  const profile = botWeaponPaintProfile(weapon, 'stringer');
  assert.equal(profile.stringerChargeCap, 0.14);

  const actor = {
    id: 7,
    weapon,
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: true },
    weaponRunner: { charging: true, charge: 0.15, cooldown: 0 },
  };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true, sweep: 0 };

  // At 0.15 >= 0.14: releases fire and suppresses jump so fan stays horizontal
  applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.8, { profile });
  assert.equal(actor.intent.fire, false, 'LACT-450 releases charge at 0.15 >= 0.14');
  assert.equal(actor.intent.jump, false, 'grounded turf shot stays horizontal');

  // At 0.12 < 0.14: continues charging
  actor.weaponRunner.charge = 0.12;
  actor.intent.fire = false;
  applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.8, { profile });
  assert.equal(actor.intent.fire, true, 'LACT-450 holds charge at 0.12 < 0.14');
});

test('Turf paint holds charge when pitchReady is false (downward foot-paint recovery contract)', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = makeMove(0, 1);
  const actor = {
    id: 2,
    weapon: makeTriStringerWeapon(),
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.25, cooldown: 0 },
  };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: false };

  applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.8);
  assert.equal(actor.intent.fire, true, 'stringer holds charge until aim pitch recovers');
});

test('Wellstring V organically weaves full-charge horizontal 5-arrow sweeps on wide unpainted turf', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = makeMove(0, 1);
  const actor = {
    id: 3,
    weapon: makeWellstringWeapon(),
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.40, cooldown: 0 },
  };
  const brain = {
    _turfPaintLatch: true,
    _turfPaintValidated: true,
    _stringerPaintShotIdx: 2,
    _turfMultiCache: { multiActive: true, effOwn: 0.20 },
  };

  const info = applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.8);
  assert.equal(info.fullSweep, true);
  assert.equal(actor.intent.fire, true, 'Wellstring V holds past 0.40 for full-charge 5-arrow sweep');

  // Releasing a full sweep resets _stringerLowPaintRun so the next shot returns to low-charge horizontal fan
  actor.weaponRunner.charge = 0.98;
  applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.8);
  assert.equal(actor.intent.fire, false, 'releases full-charge sweep at 0.98');
  assert.equal(brain._stringerLowPaintRun, 0, 'resets consecutive low-shot counter after full sweep');

  actor.weaponRunner.charge = 0.40;
  const nextInfo = applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.8);
  assert.equal(nextInfo.fullSweep, false, 'next shot returns to nimble low-charge horizontal fan');
  assert.equal(nextInfo, info, 'reuses output object with zero per-tick allocation');
});

test('Tri-Stringer combat fixes 0.417 short-range bug: scales 2nd-ring charge across 13-19.5m instead of releasing at 0.417', () => {
  const w = makeTriStringerWeapon();
  // Close range (< 10.5m): quick 1st-ring explosive bolt with safety margin above 30/72 (0.4167)
  const closeCharge = computeStringerCombatCharge(w, 8.0, 25, 'normal');
  assert.ok(closeCharge > 30 / 72 && closeCharge < 0.50, `expected explosive 1st-ring ~0.44, got ${closeCharge}`);

  // Mid range (16m, where Round 1 erroneously released at 0.417 with only 12.8m reach!):
  // must charge well into the 2nd ring so SpawnSpeed reaches the target
  const midCharge = computeStringerCombatCharge(w, 16.0, 25, 'normal');
  assert.ok(midCharge >= 0.80, `expected 2nd-ring charge >= 0.80 at 16m, got ${midCharge}`);

  // Verify live combat call at dist = 16m does NOT release prematurely at charge = 0.45
  const actor = {
    id: 4,
    weapon: w,
    grounded: true,
    groundTeam: 1,
    intent: { fire: false, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.45, cooldown: 0 },
  };
  const move = makeMove(0, 1);
  const brain = { react: 0, strafeS: 0.5, target: { form: 'human' } };
  const aim = applyStringerCombat(brain, {}, actor, 1 / 60, move, {
    family: 'stringer', dist: 16, range: 25, dx: 0, dz: 16,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.01, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, true, 'Tri-Stringer must keep charging past 0.45 at 16m');
  assert.ok(aim && aim.wantPitch > 0, 'applies positive ballistic arc pitch at 16m');
  assert.equal(aim.wantYaw, 0.01, 'preserves natural aimError in wantYaw without zeroing it');

  // Consecutive combat tick reuses the same aim output object (zero allocation)
  const aim2 = applyStringerCombat(brain, {}, actor, 1 / 60, move, {
    family: 'stringer', dist: 16, range: 25, dx: 0, dz: 16,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.01, wantPitch: 0,
  });
  assert.equal(aim2, aim, 'reuses aim output object across ticks');
});

test('LACT-450 uses quick 1st-ring at close range (< 6.5m) and full charge at mid-long range (>= 10.5m)', () => {
  const w = makeLactWeapon();
  assert.ok(computeStringerCombatCharge(w, 5.0, 15, 'short') <= 0.45);
  assert.ok(computeStringerCombatCharge(w, 12.0, 15, 'short') >= 0.94);

  // At 12m, LACT-450 must NOT release at 0.40 (which only reaches ~9m)
  const actor = {
    id: 5,
    weapon: w,
    grounded: true,
    groundTeam: 1,
    intent: { fire: false, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.40, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human' } }, {}, actor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 12, range: 15, dx: 0, dz: 12,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, true, 'LACT-450 keeps charging past 0.40 at 12m');
});

test('LACT-450 leverages no-air-deceleration to jump-charge earlier than Tri-Stringer', () => {
  // At 12m, charge=0.68 (target ~0.96): LACT-450 has no airborne charge penalty so it initiates
  // jump full-charge early, while Tri-Stringer stays grounded until late in the 2nd ring.
  const lactActor = {
    id: 11,
    weapon: makeLactWeapon(),
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.68, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human' }, _stringerJumpCd: 0 }, {}, lactActor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 12, range: 15, dx: 0, dz: 12,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(lactActor.intent.jump, true, 'LACT-450 jumps early during charge with zero airborne slowdown');

  const triActor = {
    id: 11,
    weapon: makeTriStringerWeapon(),
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.68, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human' }, _stringerJumpCd: 0 }, {}, triActor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 18, range: 25, dx: 0, dz: 18,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(triActor.intent.jump, false, 'Tri-Stringer stays grounded at 0.68 to avoid airborne charge penalty');
});

test('Wellstring V uses tight 1st-ring 5-arrow intercept (< 13.5m) and grounded long-range horizontal bombardment (>= 17.5m)', () => {
  const w = makeWellstringWeapon();
  const midClose = computeStringerCombatCharge(w, 11.0, 23, 'explosion');
  assert.ok(midClose >= 0.50 && midClose <= 0.58, `expected tight 1st-ring explosive cluster, got ${midClose}`);

  const far = computeStringerCombatCharge(w, 19.0, 23, 'explosion');
  assert.ok(far >= 0.94, `expected full-charge 5-arrow barrage at 19m, got ${far}`);

  // At 12m (1st-ring intercept), Wellstring V stays grounded to preserve horizontal 5-arrow blast plane & avoid airRate=1 1/3x slowdown
  const interceptActor = {
    id: 12,
    weapon: w,
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.48, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human' }, _stringerJumpCd: 0 }, {}, interceptActor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 12, range: 23, dx: 0, dz: 12,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(interceptActor.intent.jump, false, 'Wellstring V stays grounded at 12m for horizontal 5-arrow blast plane');

  // At 19m (long-range -12 deg wide bombardment), Wellstring V stays grounded for horizontal carpet
  const bombardActor = {
    id: 12,
    weapon: w,
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.90, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human' }, _stringerJumpCd: 0 }, {}, bombardActor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 19, range: 23, dx: 0, dz: 19,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(bombardActor.intent.jump, false, 'Wellstring V stays grounded for wide horizontal 5-arrow bombardment at 19m');
});

test('Combat triggers jump vertical shot right before release against humanoid targets, but stays grounded vs squid or fast strafer', () => {
  const w = makeTriStringerWeapon();
  const move = makeMove(0, 1);

  // Upright stationary humanoid enemy at 18m with charge 0.88: jumps for vertical shot
  const actorHuman = {
    id: 13,
    weapon: w,
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.88, cooldown: 0 },
  };
  const brainHuman = { react: 0, target: { form: 'human', vel: { x: 0, z: 0 } }, _stringerJumpCd: 0 };
  applyStringerCombat(brainHuman, {}, actorHuman, 1 / 60, move, {
    family: 'stringer', dist: 18, range: 25, dx: 0, dz: 18,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actorHuman.intent.jump, true, 'jumps right before release for vertical 3-arrow line vs humanoid');

  // Swimming squid enemy: stays grounded for horizontal fan
  const actorSquid = {
    id: 13,
    weapon: w,
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.88, cooldown: 0 },
  };
  const brainSquid = { react: 0, target: { form: 'squid' }, _stringerJumpCd: 0 };
  applyStringerCombat(brainSquid, {}, actorSquid, 1 / 60, move, {
    family: 'stringer', dist: 18, range: 25, dx: 0, dz: 18,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actorSquid.intent.jump, false, 'keeps grounded horizontal shot against swimming squid');

  // Fast lateral strafer (vx = 4.2 perpendicular to dz = 18): stays grounded for horizontal fan
  const actorStrafe = {
    id: 13,
    weapon: w,
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.88, cooldown: 0 },
  };
  const brainStrafe = { react: 0, target: { form: 'human', vel: { x: 4.2, z: 0 } }, _stringerJumpCd: 0 };
  applyStringerCombat(brainStrafe, {}, actorStrafe, 1 / 60, move, {
    family: 'stringer', dist: 18, range: 25, dx: 0, dz: 18,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actorStrafe.intent.jump, false, 'stays grounded for horizontal coverage against fast lateral strafer');
});

test('Enemy motion responsiveness: shortens charge against rushers while respecting explosive floor', () => {
  const well = makeWellstringWeapon();
  const steady = computeStringerCombatCharge(well, 14.5, 23, 'explosion', 0, 0, 0);
  const rushed = computeStringerCombatCharge(well, 14.5, 23, 'explosion', 4.0, 0, 0);
  assert.ok(rushed < steady, `expected faster 1st-ring intercept when rushed (${rushed} < ${steady})`);
  assert.ok(rushed >= 0.525, `must stay above Wellstring explosive floor, got ${rushed}`);

  const tri = makeTriStringerWeapon();
  const triSteady = computeStringerCombatCharge(tri, 13.0, 25, 'normal', 0, 0, 0);
  const triRushed = computeStringerCombatCharge(tri, 13.0, 25, 'normal', 4.0, 0, 0);
  assert.ok(triRushed < triSteady, `Tri-Stringer releases earlier when rushed (${triRushed} < ${triSteady})`);
  assert.ok(triRushed >= 30 / 72 + 0.025, `Tri-Stringer preserves explosive floor, got ${triRushed}`);
});

test('Tri-Stringer kites backward when rushed inside close range (< 11.5m)', () => {
  const w = makeTriStringerWeapon();
  const move = makeMove(0, 1); // initially walking toward enemy (+z)
  const actor = {
    id: 14,
    weapon: w,
    grounded: true,
    groundTeam: 1,
    intent: { fire: false, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.30, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, strafeS: 0.4, target: { form: 'human' } }, {}, actor, 1 / 60, move, {
    family: 'stringer', dist: 7.0, range: 25, dx: 0, dz: 7.0,
    enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(move.z < 0, `expected backward kite move.z < 0, got ${move.z}`);
});

test('Explosive Stringer lobs cover-zoning bolt at lastSeenPos shortly after LOS break and cancels stale charge', () => {
  const w = makeTriStringerWeapon();
  const move = makeMove(0, 1);

  // Just lost LOS (0.3s) with full charge ready -> releases explosive bolt with arched pitch
  // Also attach a getter trap on target.vel to verify zero wallhack when !enemyVisible
  let velAccessed = false;
  const hiddenTarget = {
    form: 'human',
    get vel() {
      velAccessed = true;
      return { x: 3, z: -3 };
    },
  };
  const actor = {
    id: 15,
    weapon: w,
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.95, cooldown: 0 },
  };
  const aim = applyStringerCombat({ target: hiddenTarget, lostTimer: 0.3 }, {}, actor, 1 / 60, move, {
    family: 'stringer', dist: 16, range: 25, dx: 0, dz: 16,
    enemyVisible: false, aimed: true, off: 0.04, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(velAccessed, false, 'must never read target.vel when enemy is not visible (no wallhack)');
  assert.equal(actor.intent.fire, false, 'releases explosive zoning shot toward lastSeenPos');
  assert.ok(aim && aim.wantPitch > 0.04, 'adds extra lob angle to clear cover');

  // Stale LOS loss (>= 0.85s) -> cancels wasted charge cleanly
  actor.weaponRunner.charge = 0.50;
  actor.intent.fire = true;
  applyStringerCombat({ target: hiddenTarget, lostTimer: 1.0 }, {}, actor, 1 / 60, move, {
    family: 'stringer', dist: 16, range: 25, dx: 0, dz: 16,
    enemyVisible: false, aimed: false, off: 0.2, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, false, 'cancels wasted charge after prolonged LOS loss');
});

test('stringerMicroNoise produces bounded deterministic non-constant variation in [-1, 1]', () => {
  const vals = new Set();
  for (let i = 0; i < 16; i++) {
    const v = stringerMicroNoise(42, i, 7);
    assert.ok(v >= -1 && v <= 1, `noise out of range: ${v}`);
    vals.add(v);
  }
  assert.ok(vals.size >= 12, 'expected varied non-periodic micro-noise across shots');
  assert.equal(stringerMicroNoise(42, 5, 7), stringerMicroNoise(42, 5, 7), 'deterministic for same seed/step');
});

test('computeStringerArcPitch returns 0 at close range and bounded positive elevation at long range', () => {
  assert.equal(computeStringerArcPitch(5.0, 0.5, 'normal'), 0);
  const farArc = computeStringerArcPitch(22.0, 1.0, 'normal');
  assert.ok(farArc > 0.04 && farArc <= 0.13, `expected bounded arc pitch, got ${farArc}`);
});

test('Stringer guards against dead, superJumpState, climbing, specialActive/it.special, and sub conflicts', () => {
  const w = makeTriStringerWeapon();
  const baseCtx = {
    family: 'stringer', dist: 16, range: 25, dx: 0, dz: 16,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  };

  for (const stateOverride of [
    { alive: false },
    { superJumpState: { phase: 'flight' } },
    { climbing: true },
    { specialActive: { id: 'killerWail' } },
  ]) {
    const actor = {
      id: 21, weapon: w, grounded: true, groundTeam: 1,
      intent: { fire: false, squid: false, jump: false, sub: false, special: false },
      weaponRunner: { charging: false, charge: 0, cooldown: 0 },
      ...stateOverride,
    };
    const move = makeMove(0, 1);
    const brain = { react: 0, _turfPaintLatch: true, _turfPaintValidated: true, _stringerHoldT: 0.3 };
    assert.equal(applyStringerCombat(brain, {}, actor, 1 / 60, move, baseCtx), null);
    assert.equal(actor.intent.fire, false);
    assert.equal(applyStringerTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.8), null);
    assert.equal(actor.intent.fire, false);
  }

  // Active it.special activation yields without setting fire
  const spActor = {
    id: 22, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: false, squid: false, jump: false, sub: false, special: true },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
  };
  assert.equal(applyStringerCombat({ react: 0 }, {}, spActor, 1 / 60, makeMove(), baseCtx), null);
  assert.equal(spActor.intent.fire, false);

  // Sub-weapon conflict (it.sub / _bombAim / aimingSub) clears fire & squid and yields
  for (const [intentSub, bombAim, aimingSub] of [[true, false, false], [false, true, false], [false, false, true]]) {
    const subActor = {
      id: 23, weapon: w, grounded: true, groundTeam: 1,
      intent: { fire: true, squid: true, jump: false, sub: intentSub, special: false },
      weaponRunner: { charging: false, charge: 0, cooldown: 0, aimingSub },
    };
    const subBrain = { react: 0, _bombAim: bombAim, _turfPaintLatch: true, _turfPaintValidated: true };
    assert.equal(applyStringerCombat(subBrain, {}, subActor, 1 / 60, makeMove(), baseCtx), null);
    assert.equal(subActor.intent.fire, false);
    assert.equal(subActor.intent.squid, false);
    subActor.intent.fire = true;
    subActor.intent.squid = true;
    assert.equal(applyStringerTurfPaint(subBrain, {}, subActor, 1 / 60, makeMove(), true, 0, 0.8), null);
    assert.equal(subActor.intent.fire, false);
    assert.equal(subActor.intent.squid, false);
  }
});

test('Stringer resets stale per-bot state across deaths and netLife respawns', () => {
  const w = makeWellstringWeapon();
  const brain = {
    react: 0,
    _stringerHoldT: 0.42,
    _stringerJumpCd: 1.15,
    _stringerLowPaintRun: 4,
    _turfPaintLatch: true,
    _turfPaintValidated: true,
  };
  const actor = {
    id: 24, netLife: 1, alive: true, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: false, squid: false, jump: false, sub: false, special: false },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
  };
  applyStringerTurfPaint(brain, {}, actor, 1 / 60, makeMove(), true, 0, 0.8);
  assert.equal(brain._stringerLife, 1);

  // Respawn with incremented netLife clears stale hold/jump/paint-run timers
  brain._stringerHoldT = 0.39;
  brain._stringerJumpCd = 1.10;
  brain._stringerLowPaintRun = 3;
  actor.netLife = 2;
  applyStringerCombat(brain, {}, actor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 16, range: 23, dx: 0, dz: 16,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(brain._stringerLife, 2);
  assert.equal(brain._stringerHoldT, 0);
  assert.equal(brain._stringerJumpCd, 0);
  assert.equal(brain._stringerLowPaintRun, 0);
});

test('Stringer releases held charge on ink exhaustion instead of deadlocking with fire=true', () => {
  const w = makeTriStringerWeapon();
  const actor = {
    id: 25, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false, sub: false, special: false },
    weaponRunner: { charging: true, charge: 0.55, cooldown: 0 },
  };
  const brain = { react: 0, _stringerHoldT: 0.2 };
  applyStringerCombat(brain, {}, actor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 15, range: 25, dx: 0, dz: 15,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.03,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, false, 'releases charge when ink is exhausted with visible target in range');
  assert.equal(brain._stringerHoldT, 0);
});

test('Stringer NaN/Infinity guards keep arc pitch, charge, and combat outputs finite', () => {
  const w = makeTriStringerWeapon();
  assert.equal(computeStringerArcPitch(NaN, 0.8, 'normal'), 0);
  assert.equal(computeStringerArcPitch(18, NaN, 'normal'), 0);
  assert.equal(computeStringerArcPitch(Infinity, 1.0, 'normal'), 0);
  assert.ok(Number.isFinite(computeStringerCombatCharge(w, NaN, 25, 'normal', NaN, NaN, NaN)));

  const actor = {
    id: 26, weapon: w, grounded: true, groundTeam: 1, yaw: NaN,
    intent: { fire: true, squid: false, jump: false, sub: false, special: false },
    weaponRunner: { charging: true, charge: NaN, cooldown: 0 },
  };
  const move = makeMove(0, 1);
  const brain = { react: 0, target: { form: 'human', vel: { x: NaN, z: Infinity } }, lostTimer: 0.3 };
  const aim = applyStringerCombat(brain, {}, actor, Infinity, move, {
    family: 'stringer', dist: NaN, range: NaN, dx: NaN, dz: Infinity,
    enemyVisible: false, aimed: true, off: NaN, inkFrac: 0.8,
    idealYaw: NaN, idealPitch: NaN, wantYaw: NaN, wantPitch: NaN,
  });
  if (aim) {
    assert.ok(Number.isFinite(aim.wantYaw), 'wantYaw stays finite');
    assert.ok(Number.isFinite(aim.wantPitch), 'wantPitch stays finite');
  }
  assert.ok(Number.isFinite(brain._stringerPhase), '_stringerPhase stays finite');
});

test('Phase 4C Layer 3: separates ctx.needPaint from ctx.pitchReady and enforces 0.35s pitch-hold failsafe', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = makeMove(0, 1);
  const w = makeTriStringerWeapon();

  // Case 1: ctx.needPaint === false (transitSkip) releases charge immediately even if pitchReady is false
  const actorTransit = {
    id: 31, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.25, cooldown: 0 },
  };
  const brainTransit = { _turfPaintLatch: false, _turfPaintValidated: false };
  applyStringerTurfPaint(brainTransit, G, actorTransit, 1 / 60, move, true, 0, 0.8, {
    pitchReady: false, needPaint: false, wantPaintNow: false,
  });
  assert.equal(actorTransit.intent.fire, false, 'releases held charge immediately when needPaint is false');

  // Case 2: ctx.needPaint === true, ctx.pitchReady === false holds briefly then releases after 0.35s failsafe
  const actorHold = {
    id: 32, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.25, cooldown: 0 },
  };
  const brainHold = { _turfPaintLatch: true, _turfPaintValidated: false };
  applyStringerTurfPaint(brainHold, G, actorHold, 0.10, move, true, 0, 0.8, {
    pitchReady: false, needPaint: true, wantPaintNow: false,
  });
  assert.equal(actorHold.intent.fire, true, 'holds briefly while pitch recovers within 0.35s');

  // Exceed 0.35s pitch-hold failsafe -> releases instead of deadlocking forever
  brainHold._stringerPitchHoldT = 0.36;
  applyStringerTurfPaint(brainHold, G, actorHold, 1 / 60, move, true, 0, 0.8, {
    pitchReady: false, needPaint: true, wantPaintNow: false,
  });
  assert.equal(actorHold.intent.fire, false, 'releases charge once 0.35s pitch-hold failsafe expires');
});

test('Phase 4C Layer 3: Wellstring V latches full-charge sweep across mid-charge effOwn drift (prevents 0.40-0.50 abort)', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = makeMove(0, 1);
  const w = makeWellstringWeapon();
  const actor = {
    id: 33, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: false, squid: false, jump: false },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
  };
  const brain = {
    _turfPaintLatch: true,
    _turfPaintValidated: true,
    _stringerLowPaintRun: 1,
    _turfMultiCache: { multiActive: true, effOwn: 0.22, effEnemy: 0, nearOwn: 0.35, farNeed: 0.70 },
  };

  // Start draw on wide unpainted turf -> latches fullSweep = true
  const startInfo = applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.75, {
    pitchReady: true, needPaint: true, wantPaintNow: true,
  });
  assert.equal(startInfo.fullSweep, true);
  assert.equal(brain._stringerFullCommit, true);
  assert.equal(actor.intent.fire, true);

  // Mid-charge walking drift raises effOwn to 0.72 and drops farNeed to 0.10:
  // latched full-charge MUST stay committed past 0.45 (no worst-band 1st-ring abort) with +0.04 rad pitch
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 0.45;
  brain._turfMultiCache.effOwn = 0.72;
  brain._turfMultiCache.farNeed = 0.10;
  const midInfo = applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.75, {
    pitchReady: true, needPaint: true, wantPaintNow: true,
  });
  assert.equal(midInfo.fullSweep, true, 'latched full-charge resists mid-charge effOwn drift');
  assert.equal(actor.intent.fire, true, 'does not abort into 0.45 1st-ring convergence band');
  assert.equal(midInfo.wantPitch, 0.04, 'applies +0.04 rad horizontal carpet elevation on full charge');

  // Reaching 0.98 releases full charge and clears latch
  actor.weaponRunner.charge = 0.98;
  applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.75, {
    pitchReady: true, needPaint: true, wantPaintNow: true,
  });
  assert.equal(actor.intent.fire, false, 'releases latched full-charge carpet at 0.98');
  assert.equal(brain._stringerFullCommit, null, 'clears full-charge latch on release');
});

test('Phase 4C Layer 3: Tri-Stringer honors NG-C4 flat 0.0 rad pitch and tiles across 5-sector unpainted span', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = makeMove(0, 1);
  const w = makeTriStringerWeapon();
  const actor = {
    id: 34, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.10, cooldown: 0 },
  };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true, _stringerTileT: 0.2, _stringerTileDir: 1 };
  const shapeCtx = {
    pitchReady: true,
    needPaint: true,
    wantPaintNow: true,
    shapeActive: true,
    shapeActiveCount: 3,
    shapeLeftYaw: -0.5,
    shapeRightYaw: 0.5,
    shapeCenterYaw: 0.0,
    shapeSpan: 1.0,
  };

  const out1 = applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.8, shapeCtx);
  assert.equal(out1.wantPitch, 0.0, 'NG-C4: Tri-Stringer keeps flat 0.0 rad pitch (never upward lob)');
  assert.ok(Number.isFinite(out1.wantYaw) && out1.wantYaw >= -0.5 && out1.wantYaw <= 0.5, 'tiles inside unpainted span');
  const firstYaw = out1.wantYaw;

  // Next shot steps to a distinct non-overlapping yaw inside the unpainted span
  actor.weaponRunner.charge = 0.10;
  const out2 = applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.8, shapeCtx);
  assert.ok(Math.abs(out2.wantYaw - firstYaw) > 0.15, `expected tiled yaw advance (${firstYaw} -> ${out2.wantYaw})`);
});

test('W4 LACT-450: enables 3-lane discrete stepping with paintPause=0 and flat 0.0 rad pitch', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = makeMove(0, 1);
  const w = makeLactWeapon();
  const actor = {
    id: 41,
    weapon: w,
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.15, cooldown: 0 },
  };
  const brain = {
    _turfPaintLatch: true,
    _turfPaintValidated: true,
    _stringerTileT: 0.05,
    _stringerTileDir: 1,
    paintPause: 0.05,
  };
  const shapeCtx = {
    pitchReady: true,
    needPaint: true,
    wantPaintNow: true,
    shapeActive: true,
    shapeActiveCount: 3,
    shapeLeftYaw: -0.5,
    shapeRightYaw: 0.5,
    shapeCenterYaw: 0.0,
    shapeSpan: 1.0,
  };

  const out1 = applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.8, shapeCtx);
  assert.equal(actor.intent.fire, false, 'releases at 0.15 >= 0.14');
  assert.equal(brain.paintPause, 0, 'LACT-450 eliminates post-release paintPause');
  assert.equal(out1.wantPitch, 0.0, 'LACT-450 keeps flat 0.0 rad pitch');
  assert.ok(Number.isFinite(out1.wantYaw), 'returns discrete targetYaw instead of NaN');
  const firstYaw = out1.wantYaw;

  // Next release advances to a distinct non-overlapping lane
  actor.weaponRunner.charge = 0.15;
  const out2 = applyStringerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.8, shapeCtx);
  assert.ok(Math.abs(out2.wantYaw - firstYaw) > 0.25, `expected non-overlapping lane step (${firstYaw} -> ${out2.wantYaw})`);
});

test('W4 LACT-450 & Wellstring V: suppress forced hit-jump (dodgeCd >= 0.25), undo 0.3x double-slowdown, and widen LACT safe distance', () => {
  // 1. LACT-450 at 6.5m (< 7.2m minSafeDist) kites backward, sets dodgeCd >= 0.25, and undoes 0.3x slowdown
  const lactMove = makeMove(0, 0.3); // simulates bots.js:205 already multiplying by 0.3
  const lactActor = {
    id: 42,
    weapon: makeLactWeapon(),
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.25, cooldown: 0 },
  };
  const lactBrain = { react: 0, strafeS: 0.4, dodgeCd: 0, target: { form: 'human' } };
  applyStringerCombat(lactBrain, {}, lactActor, 1 / 60, lactMove, {
    family: 'stringer', dist: 6.5, range: 15, dx: 0, dz: 6.5,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(lactMove.z < 0, `LACT-450 kites backward at 6.5m < 7.2m, got move.z=${lactMove.z}`);
  assert.ok(lactBrain.dodgeCd >= 0.25, `suppresses forced hit-jump on LACT-450, got dodgeCd=${lactBrain.dodgeCd}`);
  assert.ok(Math.hypot(lactMove.x, lactMove.z) > 0.85, `restores kiting scale 0.92 instead of 0.3x double-slowdown`);

  // 2. Wellstring V charging at 13m undoes 0.3x slowdown to 0.72 and sets dodgeCd >= 0.25
  const wellMove = makeMove(0, 0.3);
  const wellActor = {
    id: 43,
    weapon: makeWellstringWeapon(),
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.40, cooldown: 0 },
  };
  const wellBrain = { react: 0, strafeS: 0.4, dodgeCd: 0, target: { form: 'human' } };
  applyStringerCombat(wellBrain, {}, wellActor, 1 / 60, wellMove, {
    family: 'stringer', dist: 13.0, range: 23, dx: 0, dz: 13.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(wellBrain.dodgeCd >= 0.25, 'suppresses forced hit-jump on Wellstring V');
  assert.ok(Math.abs(Math.hypot(wellMove.x, wellMove.z) - 0.72) < 0.02, `expected 0.72 scale, got ${Math.hypot(wellMove.x, wellMove.z)}`);

  // 3. Tri-Stringer (normal) remains completely untouched
  const triBrain = { react: 0, strafeS: 0.4, dodgeCd: 0, target: { form: 'human' } };
  const triActor = {
    id: 44,
    weapon: makeTriStringerWeapon(),
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.40, cooldown: 0 },
  };
  applyStringerCombat(triBrain, {}, triActor, 1 / 60, makeMove(0, 0.3), {
    family: 'stringer', dist: 15.0, range: 25, dx: 0, dz: 15.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(triBrain.dodgeCd, 0, 'Tri-Stringer dodgeCd remains untouched');
});

test('W4 Wellstring V: point-blank uncharged burst (<5.5m), extended 1st-ring band (13.5..15.8m), capped 2nd-ring arc pitch, physical lead, and proactive cover lob', () => {
  const w = makeWellstringWeapon();
  w.projSpeed = 210;

  // Close range (< 13.5m) uses tight 1st-ring 5-arrow explosive convergence (~0.525)
  const pb = computeStringerCombatCharge(w, 4.0, 23, 'explosion');
  assert.ok(pb >= 0.50 && pb <= 0.58, `expected 1st-ring explosive cluster at close range, got ${pb}`);

  // 14.8m stays in tight 1st-ring explosive convergence (0.54..0.60)
  const mid = computeStringerCombatCharge(w, 14.8, 23, 'explosion');
  assert.ok(mid >= 0.54 && mid <= 0.61, `expected 1st-ring convergence at 14.8m, got ${mid}`);

  // 2nd-ring arc pitch is capped at <= 0.032 rad to prevent overshooting humanoid heads
  const farWellArc = computeStringerArcPitch(21.0, 0.96, 'explosion');
  assert.ok(farWellArc > 0 && farWellArc <= 0.032, `expected capped <= 0.032 rad arc, got ${farWellArc}`);

  // Physical lead offset applies when enemy is visible with confirmed LOS (seeTimer > 1)
  const actorVis = {
    id: 45, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.50, cooldown: 0 },
  };
  const brainVis = { react: 0, seeTimer: 1.2, target: { form: 'human', vel: { x: 4.5, z: 0 } } };
  const aimLead = applyStringerCombat(brainVis, {}, actorVis, 1 / 60, makeMove(), {
    family: 'stringer', dist: 14.0, range: 23, dx: 0, dz: 14.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.02, wantPitch: 0,
  });
  assert.ok(aimLead && aimLead.wantYaw > 0.02, `expected positive physical lead yaw offset, got ${aimLead?.wantYaw}`);

  // Zero wallhack: seeTimer <= 1 must NOT read target.vel
  let velRead = false;
  const staleTarget = { form: 'human', get vel() { velRead = true; return { x: 4, z: 0 }; } };
  applyStringerCombat({ react: 0, seeTimer: 0.8, target: staleTarget }, {}, actorVis, 1 / 60, makeMove(), {
    family: 'stringer', dist: 14.0, range: 23, dx: 0, dz: 14.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.02, wantPitch: 0,
  });
  assert.equal(velRead, false, 'must not read target.vel when seeTimer <= 1');

  // Proactive cover-lob initiation on Wellstring V when !wr.charging shortly after LOS break
  const coverActor = {
    id: 46, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: false, squid: true, jump: false },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
  };
  const coverAim = applyStringerCombat({ target: staleTarget, lostTimer: 0.4 }, {}, coverActor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 13.0, range: 23, dx: 0, dz: 13.0,
    enemyVisible: false, aimed: false, off: 0.05, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(velRead, false, 'proactive cover lob never reads target.vel');
  assert.equal(coverActor.intent.fire, true, 'Wellstring V initiates cover-lob charge toward lastSeenPos');
  assert.equal(coverActor.intent.squid, false);
  assert.ok(coverAim && coverAim.wantPitch > 0.04, 'applies lob elevation for cover clearing');
});

test('W4 Round 2: Wellstring V kites backward inside 11.5m and defaults to 3:1 uncharged turf sweep cadence', () => {
  const w = makeWellstringWeapon();
  // 1. Wellstring V kites backward when enemy closes inside 11.5m
  const wellMove = makeMove(0, 0.3);
  const wellActor = {
    id: 47, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.40, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, strafeS: 0.4, target: { form: 'human' } }, {}, wellActor, 1 / 60, wellMove, {
    family: 'stringer', dist: 10.5, range: 23, dx: 0, dz: 10.5,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(wellMove.z < 0, `expected Wellstring V backward kite at 10.5m < 11.5m, got move.z=${wellMove.z}`);

  // 2. Normal turf (effOwn=0.40, farNeed=0.35): lowRun=2 stays in uncharged 127.5 m2/s fan; lowRun=3 latches full sweep
  const turfActor = {
    id: 48, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: false, squid: false, jump: false },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
  };
  const brainRun2 = {
    _turfPaintLatch: true, _turfPaintValidated: true,
    _stringerLowPaintRun: 2,
    _turfMultiCache: { multiActive: true, effOwn: 0.40, effEnemy: 0, nearOwn: 0.45, farNeed: 0.35 },
  };
  const info2 = applyStringerTurfPaint(brainRun2, { match: { mode: 'turf', time: 100 } }, turfActor, 1 / 60, makeMove(), true, 0, 0.8);
  assert.equal(info2.fullSweep, false, 'run=2 stays in fast uncharged horizontal fan');

  const brainRun3 = {
    _turfPaintLatch: true, _turfPaintValidated: true,
    _stringerLowPaintRun: 3,
    _turfMultiCache: { multiActive: true, effOwn: 0.40, effEnemy: 0, nearOwn: 0.45, farNeed: 0.35 },
  };
  const info3 = applyStringerTurfPaint(brainRun3, { match: { mode: 'turf', time: 100 } }, turfActor, 1 / 60, makeMove(), true, 0, 0.8);
  assert.equal(info3.fullSweep, true, 'run=3 latches full-charge 5-arrow carpet sweep');
});

test('W4 Round 3: Wellstring V releases funded turf charge when wantPaintNow turns false (with pitchReady=true) and caps combat maxHoldT <= 0.18s', () => {
  const w = makeWellstringWeapon();
  const G = { match: { mode: 'turf', time: 100 } };

  // 1. When wantPaintNow=false & pitchReady=true & charge >= 0.14: releases fire & keeps kid form (no cancel)
  const actorRel = {
    id: 49, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: true, jump: false },
    weaponRunner: { charging: true, charge: 0.25, cooldown: 0 },
  };
  const brainRel = { _turfPaintLatch: true, _turfPaintValidated: true, _stringerFullCommit: true };
  applyStringerTurfPaint(brainRel, G, actorRel, 1 / 60, makeMove(), true, 0, 0.8, {
    pitchReady: true, needPaint: true, wantPaintNow: false,
  });
  assert.equal(actorRel.intent.fire, false, 'releases funded charge into paint volley when wantPaintNow turns false');
  assert.equal(actorRel.intent.squid, false, 'stays kid for that tick so charge emits instead of canceling');

  // 2. When pitchReady=false: preserves pitch-hold contract (holds charge)
  const actorHold = {
    id: 50, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.25, cooldown: 0 },
  };
  applyStringerTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: false }, G, actorHold, 1 / 60, makeMove(), true, 0, 0.8, {
    pitchReady: false, needPaint: true, wantPaintNow: false,
  });
  assert.equal(actorHold.intent.fire, true, 'holds charge while pitchReady is false');

  // 3. Combat maxHoldT (0.18..0.26s) holds briefly at 0.16s to align and releases once holdT >= 0.26s
  const combatActorHold = {
    id: 51, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.97, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, _stringerHoldT: 0.14, target: { form: 'human' } }, {}, combatActorHold, 0.02, makeMove(), {
    family: 'stringer', dist: 19, range: 23, dx: 0, dz: 19,
    enemyVisible: true, aimed: false, off: 0.45, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(combatActorHold.intent.fire, true, 'holds Wellstring V charge at holdT=0.16s (< 0.18s floor) while off-target');

  const combatActor = {
    id: 51, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.97, cooldown: 0 },
  };
  const combatBrain = { react: 0, _stringerHoldT: 0.25, target: { form: 'human' } };
  applyStringerCombat(combatBrain, {}, combatActor, 0.02, makeMove(), {
    family: 'stringer', dist: 19, range: 23, dx: 0, dz: 19,
    enemyVisible: true, aimed: false, off: 0.45, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(combatActor.intent.fire, false, 'releases Wellstring V charge once holdT reaches 0.26s');
});

test('W4 Round 7: LACT-450 kites & strafes inside 9.5m and stays grounded against close rushers', () => {
  const move = makeMove(0, 0.3);
  const actor = {
    id: 52, weapon: makeLactWeapon(), grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.30, cooldown: 0 },
  };
  const brain = { react: 0, strafeS: 0.65, target: { form: 'human' }, _stringerJumpCd: 0 };
  applyStringerCombat(brain, {}, actor, 1 / 60, move, {
    family: 'stringer', dist: 8.8, range: 15, dx: 0, dz: 8.8,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(move.z < 0, `LACT-450 kites backward at 8.8m < 9.5m, got move.z=${move.z}`);
  assert.ok(Math.abs(move.x) > 0.25, `LACT-450 applies lateral strafe while kiting, got move.x=${move.x}`);
  assert.equal(actor.intent.jump, false, 'stays grounded for horizontal 3-arrow fan inside 9.8m');
});

test('W1 Swarm2 isolation: Tri-Stringer (s3-stringer-normal) combat envelope and narrow-sector tiling remain 100% untouched', () => {
  const tri = makeTriStringerWeapon();
  // 1. Narrow single-sector turf paint still returns shapeCenterYaw unchanged
  const actor = {
    id: 66, weapon: tri, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.10, cooldown: 0 },
  };
  const out = applyStringerTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: true }, { match: { mode: 'turf', time: 100 } }, actor, 1 / 60, makeMove(), true, 0, 0.8, {
    pitchReady: true, needPaint: true, wantPaintNow: true,
    shapeActive: true, shapeActiveCount: 1,
    shapeLeftYaw: -0.1, shapeRightYaw: 0.1, shapeCenterYaw: 0.05, shapeSpan: 0.2,
  });
  assert.equal(out.wantYaw, 0.05, 'Tri-Stringer single-sector targetYaw remains shapeCenterYaw');

  // 2. Combat envelope remains strictly range * 1.12 (28.0m for range=25): cancels stale charge at 28.5m
  const farTri = {
    id: 67, weapon: tri, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.50, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human' } }, {}, farTri, 1 / 60, makeMove(), {
    family: 'stringer', dist: 28.5, range: 25, dx: 0, dz: 28.5,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(farTri.intent.fire, false, 'Tri-Stringer cancels out-of-envelope charge at > range * 1.12');
});

test('Agent5 Cause 1 (Wellstring V): sets ctx.holdKid on turf release ticks (preventing invChg) and enforces 0.085 combat ink floor', () => {
  const w = makeWellstringWeapon();
  const G = { match: { mode: 'turf', time: 100 } };

  // 1. abortForTransit (needPaint=false) while charging must set ctx.holdKid=true and it.squid=false
  const transitActor = {
    id: 71, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: true, jump: false },
    weaponRunner: { charging: true, charge: 0.45, cooldown: 0 },
  };
  const transitCtx = { pitchReady: true, needPaint: false, wantPaintNow: false, holdKid: false };
  applyStringerTurfPaint({ _turfPaintLatch: false, _turfPaintValidated: true, _stringerFullCommit: true }, G, transitActor, 1 / 60, makeMove(), true, 0, 0.75, transitCtx);
  assert.equal(transitActor.intent.fire, false, 'releases charge on abortForTransit');
  assert.equal(transitActor.intent.squid, false, 'clears squid on abortForTransit release tick');
  assert.equal(transitCtx.holdKid, true, 'sets ctx.holdKid=true on abortForTransit release tick to prevent same-tick squid cancel');

  // 2. !wantPaintNow funded release also sets ctx.holdKid=true
  const fundedActor = {
    id: 72, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: true, jump: false },
    weaponRunner: { charging: true, charge: 0.30, cooldown: 0 },
  };
  const fundedCtx = { pitchReady: true, needPaint: true, wantPaintNow: false, holdKid: false };
  applyStringerTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: true, _stringerFullCommit: true }, G, fundedActor, 1 / 60, makeMove(), true, 0, 0.75, fundedCtx);
  assert.equal(fundedActor.intent.fire, false);
  assert.equal(fundedActor.intent.squid, false);
  assert.equal(fundedCtx.holdKid, true, 'sets ctx.holdKid=true on !wantPaintNow funded release tick');

  // 3. Wellstring V clears pre-set legacy bots.js it.fire=true when !wr.charging and inkFrac=0.08 (<= 0.095), and dives to refill on own ink
  const lowInkStart = {
    id: 73, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human' } }, {}, lowInkStart, 1 / 60, makeMove(), {
    family: 'stringer', dist: 14, range: 23, dx: 0, dz: 14,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.08,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(lowInkStart.intent.fire, false, 'Wellstring V clears pre-set it.fire=true at inkFrac=0.08 (<= 0.095)');
  assert.equal(lowInkStart.intent.squid, true, 'Wellstring V enters squid refill on own ink when !wr.charging & cooldown=0 & inkFrac<=0.095');

  // 4. Wellstring V releases active charge when inkFrac drops to 0.09 (<= 0.095)
  const lowInkHold = {
    id: 74, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.35, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human' } }, {}, lowInkHold, 1 / 60, makeMove(), {
    family: 'stringer', dist: 14, range: 23, dx: 0, dz: 14,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.09,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(lowInkHold.intent.fire, false, 'Wellstring V releases charge cleanly at inkFrac <= 0.095 before ink exhaustion');

  // 5. Tri-Stringer (normal) keeps 0.05 combat ink floor untouched
  const triLow = {
    id: 75, weapon: makeTriStringerWeapon(), grounded: true, groundTeam: 1,
    intent: { fire: false, squid: false, jump: false },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human' } }, {}, triLow, 1 / 60, makeMove(), {
    family: 'stringer', dist: 16, range: 25, dx: 0, dz: 16,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.06,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(triLow.intent.fire, true, 'Tri-Stringer still starts combat charge at inkFrac=0.06 (> 0.05)');
});

test('Agent5 Cause 2 (Wellstring V combat): close-range (<6.5m) self-defense without needReopen lock, convergence release (~0.41), grounded mid-range, and tightened explTolBoost (1.22)', () => {
  const w = makeWellstringWeapon();

  // 1. Inside 6.5m against rusher: must NOT be blocked by needReopen; starts counter-fire immediately
  const closeRusher = {
    id: 81, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: false, squid: false, jump: false },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human', vel: { x: 0, z: -4.0 } } }, {}, closeRusher, 1 / 60, makeMove(), {
    family: 'stringer', dist: 5.2, range: 23, dx: 0, dz: 5.2,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(closeRusher.intent.fire, true, 'Wellstring V initiates counter-fire against close rusher (< 6.5m) instead of freezing under needReopen');
  assert.equal(closeRusher.intent.squid, false, 'Wellstring V does not squid-cancel counter-fire at point-blank < 6.5m');

  // 2a. Inside 7.5m (non-point-blank 6.8m): holds at 0.41 (< firstFrac=0.50) and releases at >= firstFrac+0.025 (0.525)
  const subRingActor = {
    id: 82, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.41, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human', vel: { x: 0, z: -2.0 } } }, {}, subRingActor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 6.8, range: 23, dx: 0, dz: 6.8,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(subRingActor.intent.fire, true, 'Wellstring V holds at 0.41 (< 0.50 1st-ring explosive threshold) at 6.8m');

  const convergeActor = {
    id: 82, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.53, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human', vel: { x: 0, z: -2.0 } } }, {}, convergeActor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 6.8, range: 23, dx: 0, dz: 6.8,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(convergeActor.intent.fire, false, 'Wellstring V releases at >= 0.525 (1st-ring explosive band) inside 7.5m');

  // 2b. Point-blank panic (<6.5m, closingSpeed>1.0) in 0.34..0.50 band: no dead-zone _stringerHoldT reset
  const panicBrain = { react: 0, _stringerHoldT: 0.05, target: { form: 'human', vel: { x: 0, z: -3.0 } } };
  const panicActor = {
    id: 84, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.38, cooldown: 0 },
  };
  applyStringerCombat(panicBrain, {}, panicActor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 5.5, range: 23, dx: 0, dz: 5.5,
    enemyVisible: true, aimed: false, off: 0.40, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(panicBrain._stringerHoldT > 0.05, `no dead-zone _stringerHoldT reset at charge=0.38, got ${panicBrain._stringerHoldT}`);

  // 2c. Wellstring V inside 6.5..9.5m during post-shot cooldown (>0) must NOT trigger redundant squid-kite
  const cdActor = {
    id: 85, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: false, squid: false, jump: false },
    weaponRunner: { charging: false, charge: 0, cooldown: 0.15 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human' } }, {}, cdActor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 8.0, range: 23, dx: 0, dz: 8.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(cdActor.intent.squid, false, 'Wellstring V does not squid-dive during post-shot cooldown inside 6.5..9.5m');

  // 3. Long-range explTolBoost tightened from 1.6 -> 1.22: at 19m with off=0.13 (between 1.22*tol~0.111 and 1.6*tol~0.145), holds instead of whiffing
  const tightTolActor = {
    id: 83, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.97, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, _stringerHoldT: 0.02, target: { form: 'human' } }, {}, tightTolActor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 19, range: 23, dx: 0, dz: 19,
    enemyVisible: true, aimed: false, off: 0.13, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(tightTolActor.intent.fire, true, 'Wellstring V holds charge at off=0.13 rad (exceeds tightened explTolBoost=1.22 releaseTol)');
});

test('Agent5 Cause 3 (LACT-450 survival, combat & narrow-sector spread): minSafeDist=10.2, prefDist=0.80*range, maxHoldT<=0.20s, needReopen<5.5m, and 0.52 rad narrow-sector tiling', () => {
  const w = makeLactWeapon();

  // 1a. minSafeDist = 10.2: kites backward at 9.8m, but switches to pure lateral strafe when nearWater
  const kiteMove = makeMove(0, 0.3);
  const kiteActor = {
    id: 91, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.40, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, strafeS: 0.6, target: { form: 'human' } }, {}, kiteActor, 1 / 60, kiteMove, {
    family: 'stringer', dist: 9.8, range: 15, dx: 0, dz: 9.8,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(kiteMove.z < 0, `LACT-450 kites backward at 9.8m (< 10.2m minSafeDist), got move.z=${kiteMove.z}`);

  // 1b. Near water/ledge: drops backward component and strafes laterally instead of backing into water
  const waterMove = makeMove(0, 0.3);
  const waterActor = {
    id: 96, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.40, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, strafeS: 0.6, _nearWater: () => true, target: { form: 'human' } }, {}, waterActor, 1 / 60, waterMove, {
    family: 'stringer', dist: 8.5, range: 15, dx: 0, dz: 8.5,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(Math.abs(waterMove.z) < 1e-6, `LACT-450 drops backward kite near water, got move.z=${waterMove.z}`);
  assert.ok(Math.abs(waterMove.x) > 0.8, `LACT-450 strafes laterally near water, got move.x=${waterMove.x}`);

  // 1c. Wellstring V near water/ledge also switches to unit lateral strafe instead of backing into water
  const explWaterMove = makeMove(0, 0.3);
  const explWaterActor = {
    id: 97, weapon: makeWellstringWeapon(), grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.45, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, strafeS: 0.6, _nearWater: () => true, target: { form: 'human' } }, {}, explWaterActor, 1 / 60, explWaterMove, {
    family: 'stringer', dist: 9.0, range: 23, dx: 0, dz: 9.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(Math.abs(explWaterMove.z) < 1e-6, `Wellstring V drops backward kite near water, got move.z=${explWaterMove.z}`);
  assert.ok(Math.abs(explWaterMove.x) > 0.7, `Wellstring V strafes laterally near water, got move.x=${explWaterMove.x}`);

  // 2. prefDist widened to range*0.80 (12.0m): does not squid-advance at 13.8m (< 12.0 + 2.5 = 14.5m)
  const prefActor = {
    id: 92, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: false, squid: false, jump: false },
    weaponRunner: { charging: false, charge: 0, cooldown: 0.1 },
  };
  applyStringerCombat({ react: 0.2, target: { form: 'human' } }, {}, prefActor, 1 / 60, makeMove(0, 0.5), {
    family: 'stringer', dist: 13.8, range: 15, dx: 0, dz: 13.8,
    enemyVisible: true, aimed: false, off: 0.2, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(prefActor.intent.squid, false, 'LACT-450 does not squid-advance at 13.8m with prefDist=0.80*range (12.0m)');

  // 3. maxHoldT shortened to 0.12..0.20s for LACT-450: releases at holdT=0.21s even when off-target
  const holdActor = {
    id: 93, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.99, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, _stringerHoldT: 0.19, target: { form: 'human' } }, {}, holdActor, 0.02, makeMove(), {
    family: 'stringer', dist: 12.5, range: 15, dx: 0, dz: 12.5,
    enemyVisible: true, aimed: false, off: 0.45, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(holdActor.intent.fire, false, 'LACT-450 releases charge once holdT reaches 0.21s (> 0.20s maxHoldT)');

  // 4. needReopen shrunk to < 5.5m: initiates 1st-ring 135dmg counter-fire against rusher at 6.2m
  const closeCounter = {
    id: 94, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: false, squid: false, jump: false },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human', vel: { x: 0, z: -3.5 } } }, {}, closeCounter, 1 / 60, makeMove(), {
    family: 'stringer', dist: 6.2, range: 15, dx: 0, dz: 6.2,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(closeCounter.intent.fire, true, 'LACT-450 counter-fires immediately at 6.2m (>= 5.5m needReopen cap)');

  // 5. Narrow-sector non-overlapping spread (~0.52 rad) when effOwn < 0.55
  const narrowBrain = {
    _turfPaintLatch: true,
    _turfPaintValidated: true,
    _turfMultiCache: { effOwn: 0.35, multiActive: true },
    _stringerTileT: 0.5,
    _stringerTileDir: 1,
  };
  const narrowActor = {
    id: 95, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.15, cooldown: 0 },
  };
  const out = applyStringerTurfPaint(narrowBrain, { match: { mode: 'turf', time: 100 } }, narrowActor, 1 / 60, makeMove(), true, 0, 0.8, {
    pitchReady: true, needPaint: true, wantPaintNow: true,
    shapeActive: true, shapeActiveCount: 1,
    shapeLeftYaw: -0.08, shapeRightYaw: 0.08, shapeCenterYaw: 0.0, shapeSpan: 0.16,
  });
  assert.ok(Math.abs(out.wantYaw) >= 0.18 && Math.abs(out.wantYaw) <= 0.27,
    `LACT-450 spreads narrow-sector lane within conservative ~0.52 rad width (+/-0.26), got wantYaw=${out.wantYaw}`);
});
