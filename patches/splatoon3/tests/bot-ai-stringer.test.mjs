import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStringerTurfPaint,
  applyStringerCombat,
  classifyStringerArchetype,
  computeStringerCombatCharge,
  computeStringerArcPitch,
  stringerMicroNoise,
  triStringerDirectLane,
  triStringerLaneCharge,
  triStringerLaneWatchWanted,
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
  applyStringerCombat(brain, {}, actor, 1 / 60, move, {
    family: 'stringer', dist: 16, range: 25, dx: 0, dz: 16,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.01, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, true, 'Tri-Stringer must keep charging past 0.45 at 16m');

  // At 24m (near full-charge flat dropoff), applies bounded positive ballistic arc without overshooting heads
  const aim = applyStringerCombat(brain, {}, actor, 1 / 60, move, {
    family: 'stringer', dist: 24, range: 25, dx: 0, dz: 24,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.01, wantPitch: 0,
  });
  assert.ok(aim && aim.wantPitch > 0 && aim.wantPitch <= 0.032, 'applies bounded positive ballistic arc pitch at 24m');
  assert.equal(aim.wantYaw, 0.01, 'preserves natural aimError in wantYaw without zeroing it');

  // Consecutive combat tick reuses the same aim output object (zero allocation)
  const aim2 = applyStringerCombat(brain, {}, actor, 1 / 60, move, {
    family: 'stringer', dist: 24, range: 25, dx: 0, dz: 24,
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
  // DUEL-20261211-FLUIDV-CLUSTER: close band changed from the 0.525 1st-ring floor to
  // the zero-spacing cluster charge 33/80=0.4125 (all 5 arrows parallel; see
  // resolveStringerClusterChargeFrac). Paired replacement for the old 0.50-0.58
  // assertion, which encoded the wide-fan floor that landed only ~2 arrows/volley.
  assert.ok(midClose >= 0.39 && midClose <= 0.445, `expected parallel-cluster charge at 11m, got ${midClose}`);

  const far = computeStringerCombatCharge(w, 19.0, 23, 'explosion');
  assert.ok(far >= 0.94, `expected full-charge 5-arrow barrage at 19m, got ${far}`);

  // At 12m (1st-ring intercept), Wellstring V jumps right before release vs upright humanoid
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
  assert.equal(interceptActor.intent.jump, false, 'Wellstring V stays grounded during 1st-ring draw to avoid 3x air charge penalty');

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
  const farArc = computeStringerArcPitch(24.0, 1.0, 'normal');
  assert.ok(farArc > 0.01 && farArc <= 0.032, `expected calibrated non-overshooting arc pitch at 24m, got ${farArc}`);
  // Beyond flatReach (25-28m), arc ramps up so 69F (~96%) shots outside the <=25m direct lane do not drop short
  const partial27 = computeStringerArcPitch(27.0, 69 / 72, 'normal');
  const full27 = computeStringerArcPitch(27.0, 1.0, 'normal');
  assert.ok(partial27 >= 0.05 && partial27 <= 0.105, `expected floor-clearing arc at 27m (69F), got ${partial27}`);
  assert.ok(full27 >= 0.035 && full27 < partial27, `expected full-charge 27m arc (${full27}) below 69F arc (${partial27})`);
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

  // 3. Tri-Stringer (normal) also suppresses forced hit-jump to prevent air charge penalty & unintended vertical tilt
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
  assert.ok(triBrain.dodgeCd >= 0.25, 'suppresses forced hit-jump on Tri-Stringer');
});

test('W4 Wellstring V: point-blank uncharged burst (<5.5m), extended 1st-ring band (13.5..15.8m), capped 2nd-ring arc pitch, physical lead, and proactive cover lob', () => {
  const w = makeWellstringWeapon();
  w.projSpeed = 210;

  // Close range (< 13.5m) uses the DUEL-20261211-FLUIDV-CLUSTER parallel cluster
  // (~0.4125 zero-spacing charge), replacing the old ~0.525 explosive floor band.
  const pb = computeStringerCombatCharge(w, 4.0, 23, 'explosion');
  assert.ok(pb >= 0.39 && pb <= 0.445, `expected parallel-cluster charge at close range, got ${pb}`);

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

  // 3. Combat maxHoldT <= 0.25s releases even when aimed=false and off is large
  const combatActor = {
    id: 51, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.97, cooldown: 0 },
  };
  const combatBrain = { react: 0, _stringerHoldT: 0.24, target: { form: 'human' } };
  applyStringerCombat(combatBrain, {}, combatActor, 0.02, makeMove(), {
    family: 'stringer', dist: 19, range: 23, dx: 0, dz: 19,
    enemyVisible: true, aimed: false, off: 0.45, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(combatActor.intent.fire, false, 'releases Wellstring V charge once holdT reaches 0.25s');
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

// m8 E regression (LACT-450 / s3-stringer-short, #2092 exclusion):
// Reason: Round-1 re-verification policy is to exclude the #2092 LACT-450 behaviour
//   changes (Agent5 Cause 3) unless re-measurement proves an improvement, restoring
//   the A (cfd3aebd5) envelope in the D integration.
// Repro inputs are the exact Agent5 Cause 3 fixtures below (distances/charge/tileT).
// Expected (A): minSafeDist=9.5 (no backward kite at 9.8m, backward+strafe kite even
//   near water at 8.5m), prefDist=0.72*range (squid-advance at 13.8m), generic
//   maxHoldT>=0.24s (still holding at holdT=0.21s), needReopen<7.0m (no counter-fire
//   at 6.2m while rusher closes), narrow sector returns shapeCenterYaw unchanged.
// This test fails on D (#2092 values) and passes on E.
test('m8 E regression: LACT-450 restored to A envelope (minSafeDist=9.5, prefDist=0.72*range, generic maxHoldT, needReopen<7.0m, no narrow spread)', () => {
  const w = makeLactWeapon();

  // 1a. minSafeDist = 9.5 (A): does NOT kite backward at 9.8m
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
  assert.ok(kiteMove.z >= 0, `LACT-450 (A) does not kite backward at 9.8m (> 9.5m minSafeDist), got move.z=${kiteMove.z}`);

  // 1b. Near water at 8.5m (< 9.5m): A still kites backward with strafe weave (no lateral-only waterSafe branch)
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
  assert.ok(waterMove.z < -0.5, `LACT-450 (A) kites backward at 8.5m even near water, got move.z=${waterMove.z}`);

  // 2. prefDist = range*0.72 (10.8m, A): squid-advances at 13.8m (> 10.8 + 2.5 = 13.3m)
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
  assert.equal(prefActor.intent.squid, true, 'LACT-450 (A) squid-advances at 13.8m with prefDist=0.72*range (10.8m)');

  // 3. Generic maxHoldT (A, >= 0.24s): still holding at holdT=0.21s even when off-target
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
  assert.equal(holdActor.intent.fire, true, 'LACT-450 (A) keeps holding at holdT=0.21s (< 0.24s generic maxHoldT floor)');

  // 4. needReopen < 7.0m (A): does not counter-fire at 6.2m while rusher closes on own ink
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
  assert.equal(closeCounter.intent.fire, false, 'LACT-450 (A) reopens range instead of counter-firing at 6.2m (< 7.0m needReopen)');

  // 5. Narrow sector (A): single-sector tiling returns shapeCenterYaw unchanged (no +/-0.26 rad spread)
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
  assert.equal(out.wantYaw, 0, `LACT-450 (A) narrow-sector wantYaw remains shapeCenterYaw, got ${out.wantYaw}`);
});

// HT-10 (m3-r8 H-2): the vertical-shot suppression must use the tracked
// (frozen last-seen) form while the target is hidden. Flipping only the
// enemy's live form behind cover must not change jump timing.
test('HT-10: stringer vertical jump ignores hidden live enemy form', () => {
  const jumpWithLiveForm = (liveForm) => {
    const actor = {
      id: 11,
      weapon: makeLactWeapon(),
      grounded: true,
      groundTeam: 1,
      intent: { fire: true, squid: false, jump: false },
      weaponRunner: { charging: true, charge: 0.68, cooldown: 0 },
    };
    const brain = {
      react: 0, seeTimer: 0.5, _stringerJumpCd: 0,
      target: { form: liveForm, vel: { x: 0, y: 0, z: 0 } },
      _trackedTarget: () => ({ form: 'kid', vel: { x: 0, y: 0, z: 0 } }),
    };
    applyStringerCombat(brain, {}, actor, 1 / 60, makeMove(), {
      family: 'stringer', dist: 12, range: 15, dx: 0, dz: 12,
      enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
      idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
    });
    return actor.intent.jump;
  };
  assert.equal(jumpWithLiveForm('squid'), true, 'hidden live squid form must not suppress the vertical jump');
  assert.equal(jumpWithLiveForm('kid'), true, 'control: hidden live kid form keeps the vertical jump');
});


test('Tri-Stringer lane policy keeps visible long-range draw and cannot use hidden targets', () => {
  const actor = {weapon:makeTriStringerWeapon(),pos:{x:0,y:0,z:0},hp:100,lastDamage:1};
  const snap = {visible:true,muzzleClear:true,pos:{x:0,y:0,z:16}};
  const brain = {_perception:snap};
  assert.equal(triStringerLaneCharge(brain,actor,16,0.7),1);
  assert.equal(triStringerLaneCharge(brain,actor,11,0.56),0.46);
  assert.equal(triStringerLaneCharge(brain,actor,8,0.442),0.125);
  assert.equal(triStringerLaneCharge(brain,actor,8.51,0.442),0.442);
  actor.hp=40; assert.equal(triStringerLaneCharge(brain,actor,11,0.56),0.46);
  actor.hp=100; snap.visible=false; assert.equal(triStringerLaneCharge(brain,actor,16,0.7),0.7);
  snap.visible=true; snap.muzzleClear=false; assert.equal(triStringerDirectLane(brain,actor,16),false);
  snap.muzzleClear=true; snap.pos.y=2; assert.equal(triStringerDirectLane(brain,actor,16),false);
  snap.pos.y=0; actor.weapon=makeLactWeapon(); assert.equal(triStringerLaneCharge(brain,actor,16,0.7),0.7);
});


test('Tri-Stringer holds only a bounded remembered lane and cannot use hidden live coordinates', () => {
  const actor={weapon:makeTriStringerWeapon(),hp:100,groundTeam:1,weaponRunner:{charging:true}};
  const target=new Proxy({}, {get(){throw Error('hidden live target read')}});
  const brain={target,hasLastSeen:true,lostTimer:0.3,_perception:{visible:false,pos:{x:0,y:0,z:12}}};
  const ctx={enemyVisible:false,dist:12,inkFrac:0.7};
  assert.ok(triStringerLaneWatchWanted(brain,actor,ctx));
  brain.lostTimer=1.51;assert.ok(!triStringerLaneWatchWanted(brain,actor,ctx));
  brain.lostTimer=0.3;actor.groundTeam=2;assert.ok(!triStringerLaneWatchWanted(brain,actor,ctx));
  actor.groundTeam=1;ctx.inkFrac=0.1;assert.ok(!triStringerLaneWatchWanted(brain,actor,ctx));
  ctx.inkFrac=0.7;ctx.enemyVisible=true;assert.ok(triStringerLaneWatchWanted(brain,actor,ctx));
  brain._perception.visible=true;assert.ok(!triStringerLaneWatchWanted(brain,actor,ctx));
});


test('Tri lane watch takes priority on first missed perception despite legacy visible timer', () => {
  const actor={id:23,weapon:makeTriStringerWeapon(),hp:100,groundTeam:1,grounded:true,pos:{x:0,y:0,z:0},intent:{fire:false,squid:false},weaponRunner:{charging:true,charge:1,cooldown:0}};
  const brain={target:new Proxy({}, {get(){throw Error('hidden live target read');}}),hasLastSeen:true,lostTimer:0.2,seeTimer:1,react:0,_perception:{visible:false,pos:{x:0,y:0,z:14}}};
  const ctx={enemyVisible:true,dist:14,range:25,dx:0,dz:14,inkFrac:0.8,aimed:true,off:0,wantYaw:0,wantPitch:0};
  applyStringerCombat(brain,{},actor,1/60,makeMove(),ctx);
  assert.equal(actor.intent.fire,true,'retain full draw on first missed sighting');
  brain.target={form:'kid',vel:{x:0,z:0}};brain.seeTimer=1.2;brain.lostTimer=0;brain._perception.visible=true;brain._perception.muzzleClear=true;
  applyStringerCombat(brain,{},actor,1/60,makeMove(),ctx);
  assert.equal(actor.intent.fire,false,'resume normal release on reacquisition');
});

test('Tri-Stringer over-cover lob wins inside its window; lane watch keeps the hold outside it', () => {
  const run = (lostTimer, charging, charge) => {
    const actor = { id: 23, weapon: makeTriStringerWeapon(), hp: 100, groundTeam: 1, grounded: true, pos: { x: 0, y: 0, z: 0 },
      intent: { fire: true, squid: false }, weaponRunner: { charging, charge, cooldown: 0 } };
    const brain = { target: new Proxy({}, { get() { throw Error('hidden live target read'); } }), hasLastSeen: true,
      lostTimer, seeTimer: 0, react: 0, strafeS: 0.5, _perception: { visible: false, pos: { x: 0, y: 0, z: 14 } } };
    const ctx = { enemyVisible: false, dist: 14, range: 25, dx: 0, dz: 14, inkFrac: 0.8, aimed: false, off: 0.2, wantYaw: 0, wantPitch: 0 };
    assert.ok(triStringerLaneWatchWanted(brain, actor, ctx));
    const move = makeMove();
    const out = applyStringerCombat(brain, {}, actor, 1 / 60, move, ctx);
    return { actor, out, move };
  };
  // Drawn past the cover charge 0.3 s after the duck: section 5 releases the lob.
  const lob = run(0.3, true, 0.9);
  assert.equal(lob.actor.intent.fire, false, 'cover lob releases the drawn volley at lastSeenPos');
  assert.ok(lob.out.wantPitch > computeStringerArcPitch(14, 1, 'normal') + 0.03, 'lob adds its extra arc over cover');
  assert.ok(Math.abs(lob.move.z) < 1e-9 && Math.abs(lob.move.x) > 0, 'lane-watch movement still applies (no pursuit)');
  // Below the cover charge: keep drawing for the lob.
  assert.equal(run(0.3, true, 0.2).actor.intent.fire, true);
  // Not drawing yet inside the window: the lane watch starts the draw.
  assert.equal(run(0.3, false, 0).actor.intent.fire, true);
  // Past the 0.85 s cover window (lane watch runs to 1.5 s): hold the full draw on the lane.
  assert.equal(run(1.0, true, 1).actor.intent.fire, true, 'lane watch holds once the cover window has closed');
});

test('Wellstring V stays grounded right before a 1st-ring release (jump shot measured worse)', () => {
  const w = makeWellstringWeapon();
  const want = computeStringerCombatCharge(w, 14.5, 23, 'explosion', 0, 0, stringerMicroNoise(12, 0, 23));
  const actor = { id: 12, weapon: w, grounded: true, groundTeam: 1, intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: want - 0.03, cooldown: 0 } };
  applyStringerCombat({ react: 0, target: { form: 'kid' }, _stringerJumpCd: 0 }, {}, actor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 14.5, range: 23, dx: 0, dz: 14.5,
    enemyVisible: true, aimed: false, off: 0.2, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, true, 'still drawing');
  assert.equal(actor.intent.jump, false, 'no hop: the revived jump shot lost 1v1 duels');
  // Control: same draw against a squid stays grounded.
  const squidActor = { ...actor, intent: { fire: true, squid: false, jump: false } };
  applyStringerCombat({ react: 0, target: { form: 'squid' }, _stringerJumpCd: 0 }, {}, squidActor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 14.5, range: 23, dx: 0, dz: 14.5,
    enemyVisible: true, aimed: false, off: 0.2, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(squidActor.intent.jump, false);
});

test('Tri-Stringer release gate compares brain aim against compensated arc pitch at 27.8m (no late release to full charge)', () => {
  const w = makeTriStringerWeapon();
  const dist = 27.8;
  // Pass team: 0 explicitly (default in resolveStringerSeed is 0) so want matches internal seed exactly.
  const want = computeStringerCombatCharge(w, dist, 25, 'normal', 0, 0, stringerMicroNoise(2166136261 ^ 71, 0, 23));
  const arc = computeStringerArcPitch(dist, want, 'normal');
  assert.ok(arc > 0.091, `expected long-range arc > releaseTol (0.09075) at 27.8m, got ${arc}`);

  // Case 1: brain.aimPitch is properly on the compensated arc line (idealPitch + arc),
  // even though bots.js uncompensated off (~arc) exceeds releaseTol -> must release immediately.
  const actorAligned = {
    id: 71, team: 0, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: want, cooldown: 0 },
  };
  const brainAligned = { react: 0, aimYaw: 0, aimPitch: arc, target: { form: 'human' } };
  applyStringerCombat(brainAligned, {}, actorAligned, 1 / 60, makeMove(), {
    family: 'stringer', dist, range: 25, dx: 0, dz: dist,
    enemyVisible: true, aimed: false, off: arc, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actorAligned.intent.fire, false, 'releases partial charge immediately when brain aim matches compensated arc');

  // Case 2: brain.aimPitch is still uncompensated at 0 (off by ~arc > releaseTol) -> keeps holding until pitch catches up.
  const actorLagging = {
    id: 71, team: 0, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: want, cooldown: 0 },
  };
  const brainLagging = { react: 0, aimYaw: 0, aimPitch: 0, target: { form: 'human' } };
  applyStringerCombat(brainLagging, {}, actorLagging, 1 / 60, makeMove(), {
    family: 'stringer', dist, range: 25, dx: 0, dz: dist,
    enemyVisible: true, aimed: true, off: 0, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actorLagging.intent.fire, true, 'holds draw while brain.aimPitch has not yet caught up to compensated arc');
});

test('Tri-Stringer short mid-range draw (~13.4m vs squid) keeps early 0.85 preview arc while 24m full draw stays bounded', () => {
  const w = makeTriStringerWeapon();
  const actor = {
    id: 72, weapon: w, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.05, cooldown: 0 },
  };
  const brain = {
    react: 0, strafeS: 0.5,
    target: { form: 'squid' },
    _perception: { visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 13.4 } },
  };
  const idealPitchSquid = Math.atan2(0.3 - 1.1, 13.4);
  const aim = applyStringerCombat(brain, {}, actor, 1 / 60, makeMove(), {
    family: 'stringer', dist: 13.4, range: 25, dx: 0, dz: 13.4,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: idealPitchSquid, wantYaw: 0, wantPitch: idealPitchSquid,
  });
  assert.ok(aim && (aim.wantPitch - idealPitchSquid) > 0.015,
    `expected early 0.85-preview arc > 0.015 rad at 13.4m short draw, got ${aim ? (aim.wantPitch - idealPitchSquid) : null}`);
});

test('Tri-Stringer compensated release preserves firing-hysteresis aimTol against close strafing targets', () => {
  const w = makeTriStringerWeapon();
  const dist = 8.0;
  // At 8m with latVel = 2.0 m/s, leadYawOff ~= +0.0115 rad so aimYaw = -0.125 yields
  // compensated error ~= 0.1365 rad: above releaseTol (~0.113 rad) but inside firing aimTol (~0.165 rad).
  const firingAimTol = Math.max(0.05, Math.atan2(0.55, dist)) * 2.4;
  const idleAimTol = Math.max(0.05, Math.atan2(0.55, dist)) * 1.5;

  const actorFiring = {
    id: 73, team: 0, weapon: w, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 9 / 72, cooldown: 0 },
  };
  const brainFiring = {
    react: 0, aimYaw: -0.125, aimPitch: 0,
    target: { form: 'human', vel: { x: 2.0, z: 0 } },
    _perception: { visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: dist } },
  };
  const aimOut = applyStringerCombat(brainFiring, {}, actorFiring, 1 / 60, makeMove(), {
    family: 'stringer', dist, range: 25, dx: 0, dz: dist,
    enemyVisible: true, aimed: true, aimTol: firingAimTol, off: 0.125, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(aimOut && aimOut.wantYaw > 1e-4, 'lateral lead offset is active');
  assert.equal(actorFiring.intent.fire, false, 'releases 9F tap immediately when compensated error is within firing aimTol');

  // Control: when aimTol is narrower (not yet firing) and compensated error exceeds both aimTol and releaseTol, holds.
  const actorIdle = {
    id: 73, team: 0, weapon: w, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 9 / 72, cooldown: 0 },
  };
  const brainIdle = {
    react: 0, aimYaw: -0.125, aimPitch: 0,
    target: { form: 'human', vel: { x: 2.0, z: 0 } },
    _perception: { visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: dist } },
  };
  applyStringerCombat(brainIdle, {}, actorIdle, 1 / 60, makeMove(), {
    family: 'stringer', dist, range: 25, dx: 0, dz: dist,
    enemyVisible: true, aimed: false, aimTol: idleAimTol, off: 0.125, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actorIdle.intent.fire, true, 'holds draw when compensated error exceeds both idle aimTol and releaseTol');
});
