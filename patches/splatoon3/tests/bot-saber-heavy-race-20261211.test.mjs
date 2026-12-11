// DUEL-20261211-SABER-RACE-STEP: Decavitator (s3-saber-heavy) converts a
// charge_slash to step_slash when it is being hit during the charge at
// distances where the non-stepped charge cannot resolve the race.
//
// Why: catalogue frames (Heavy) full charge 20F + ChargeSwingShotBulletFrame
// 23F + vertical wave travel (0.7 u/f) to first 80 damage, then a horizontal
// followup (~30F swing + 12F bullet delay + travel) is required to kill.
// Base-log measurement (new condition, N-ZAP85, shared explore-nzap events):
// every won 5-12m engagement dealt 120/160 (combo completed); lost ones dealt
// 0/40/80. The step slash (SideStep 5.5m, StepShotBulletFrame 37F) is a
// 1-shot lethal swing: no followup gap, and the lunge itself is fast closing
// movement during the bullet frame instead of charge-capped 0.055 u/f motion.
//
// Rule (heavy only): if own hp has dropped since this charge started (or
// within the last 0.6s), dist is in (stepExitMax 6.10m, raceStepMax 7.5m]
// (7.5 = 5.5m lunge + 2.0m residual gap), and existing step-safety floors
// hold (grounded, not near water, ink >= lowInkChargeFrac, hp>=55, off<0.30),
// plan = step_slash instead of charge_slash. Undamaged charging is untouched.
//
// Fair play: trigger reads only own actor.hp / weapon charge / ctx.dist/off
// (own state + confirmed-perception ctx), never hidden enemy live state.
// Failing input on base: heavy, charging 0.5 at 7.0m, hp 100 -> 70 between
// ticks. Expected after fix: plan 'step_slash'; base gives 'charge_slash'.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applySplatanaCombat } from '../runtime/bot-ai-splatana.mjs';

function makeMove(x = 0, z = 1) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

function makeActor(id = 's3-saber-heavy', src = 'WeaponSaberHeavy', range = 15) {
  return {
    id: 1, team: 0, hp: 100, grounded: true, groundTeam: 1, aimYaw: 0, aimPitch: 0,
    pos: { x: 0, y: 0, z: 0 },
    weapon: {
      id, sourceMainActor: src, range, sub: 'suction',
      catalogRecord: { family: 'splatana', sourceActor: src },
    },
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
    _prevIntent: { fire: false },
    weaponRunner: {
      cooldown: 0, charging: false, charge: 0,
      catalogState: { pending: false, melee: false, saberReserve: null },
    },
  };
}

function makeCtx(overrides = {}) {
  return {
    family: 'splatana', dist: 7.0, range: 15, dx: 0, dz: 7.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.85,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.03, wantPitch: -0.01,
    ...overrides,
  };
}

function makeBrain(overrides = {}) {
  return {
    react: 0, seeTimer: 1.2, strafeS: 0.3, bombCd: 99,
    target: { vel: { x: 0, y: 0, z: 0 } },
    ...overrides,
  };
}

const DT = 1 / 60;

test('DUEL-20261211-SABER-RACE-STEP: committed heavy charge converts to step_slash when hit at 7.0m', () => {
  const actor = makeActor();
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 0.5;
  const brain = makeBrain();
  applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 7.0, dz: 7.0 }));
  assert.equal(brain._splatanaAI.plan, 'charge_slash', 'undamaged charge at 7.0m keeps base combo path');
  actor.hp = 70; // one solid hit taken during this charge
  const move = makeMove(0, 1);
  applySplatanaCombat(brain, {}, actor, DT, move, makeCtx({ dist: 7.0, dz: 7.0 }));
  assert.equal(brain._splatanaAI.plan, 'step_slash', 'hit during committed charge at 7.0m must convert to step_slash');
  assert.equal(actor.intent.fire, true, 'step conversion keeps charging (no abort into a tap)');
});

test('DUEL-20261211-SABER-RACE-STEP: uncommitted heavy charge start under fire at 6.8m uses step_slash', () => {
  const actor = makeActor();
  const brain = makeBrain();
  applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 6.8, dz: 6.8 }));
  actor.hp = 70; // hit just before the charge would start
  applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 6.8, dz: 6.8 }));
  assert.equal(brain._splatanaAI.plan, 'step_slash', 'starting a stationary charge in the open while being hit must use the step path');
  assert.equal(actor.intent.fire, true, 'step charge starts immediately');
});

test('DUEL-20261211-SABER-RACE-STEP control: no damage taken keeps charge_slash at 7.0m', () => {
  const actor = makeActor();
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 0.5;
  const brain = makeBrain();
  applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 7.0, dz: 7.0 }));
  applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 7.0, dz: 7.0 }));
  assert.equal(brain._splatanaAI.plan, 'charge_slash', 'base behaviour preserved when not under fire');
});

test('DUEL-20261211-SABER-RACE-STEP control: hit during charge beyond raceStepMax (9.5m) keeps charge_slash', () => {
  const actor = makeActor();
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 0.5;
  const brain = makeBrain();
  applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 9.5, dz: 9.5 }));
  actor.hp = 70;
  applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 9.5, dz: 9.5 }));
  assert.equal(brain._splatanaAI.plan, 'charge_slash', '5.5m lunge from 9.5m leaves too large a residual gap; no conversion');
});

test('DUEL-20261211-SABER-RACE-STEP control: stale damage (>0.6s ago, not charging) keeps charge_slash at 6.8m', () => {
  const actor = makeActor();
  const brain = makeBrain();
  applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 6.8, dz: 6.8 }));
  actor.hp = 70;
  applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 6.8, dz: 6.8 }));
  // 50 more ticks with no further damage: hurt window expires.
  for (let i = 0; i < 50; i++) {
    applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 6.8, dz: 6.8 }));
  }
  assert.equal(brain._splatanaAI.plan, 'charge_slash', 'old damage from a previous exchange must not trigger conversion');
});

test('DUEL-20261211-SABER-RACE-STEP control: conversion respects step-safety floors (hp<55 and off>=0.30)', () => {
  // hp floor: fresh lunge entry already blocked below 55hp (heavyUnsafeStepEntry).
  const low = makeActor();
  low.weaponRunner.charging = true;
  low.weaponRunner.charge = 0.5;
  const lowBrain = makeBrain();
  applySplatanaCombat(lowBrain, {}, low, DT, makeMove(), makeCtx({ dist: 7.0, dz: 7.0 }));
  low.hp = 48;
  applySplatanaCombat(lowBrain, {}, low, DT, makeMove(), makeCtx({ dist: 7.0, dz: 7.0 }));
  assert.equal(lowBrain._splatanaAI.plan, 'charge_slash', 'no suicidal lunge conversion below the existing 55hp step floor');

  // off-axis floor: aim badly off the enemy, do not lunge sideways.
  const offA = makeActor();
  offA.weaponRunner.charging = true;
  offA.weaponRunner.charge = 0.5;
  const offBrain = makeBrain();
  applySplatanaCombat(offBrain, {}, offA, DT, makeMove(), makeCtx({ dist: 7.0, dz: 7.0 }));
  offA.hp = 70;
  applySplatanaCombat(offBrain, {}, offA, DT, makeMove(), makeCtx({ dist: 7.0, dz: 7.0, off: 0.35, aimed: false }));
  assert.equal(offBrain._splatanaAI.plan, 'charge_slash', 'no lunge conversion when aim is off-axis (off>=0.30)');
});

test('DUEL-20261211-SABER-RACE-STEP control: siblings normal/lite are unchanged', () => {
  for (const [id, src, range] of [
    ['s3-saber-normal', 'WeaponSaberNormal', 16.5],
    ['s3-saber-lite', 'WeaponSaberLite', 13.0],
  ]) {
    const actor = makeActor(id, src, range);
    actor.weaponRunner.charging = true;
    actor.weaponRunner.charge = 0.5;
    const brain = makeBrain();
    applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 7.0, dz: 7.0, range }));
    actor.hp = 70;
    applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 7.0, dz: 7.0, range }));
    assert.equal(brain._splatanaAI.plan, 'charge_slash', `${id} must not gain the heavy race-step conversion`);
  }
});

test('DUEL-20261211-SABER-RACE-STEP fair-play: never reads hidden target live state', () => {
  const guarded = new Proxy({ pos: { x: 0, y: 0, z: 7 }, vel: { x: 0, y: 0, z: 0 } }, {
    get(t, prop) {
      if (['pos', 'vel', 'hp', 'ink', 'form', 'anim'].includes(prop)) {
        throw new Error(`read of hidden/live target.${String(prop)}`);
      }
      return t[prop];
    },
  });
  // seeTimer 0.8 = sighting not yet confirmed: conversion path must run
  // (react elapsed, ctx.enemyVisible) without touching target live state.
  const actor = makeActor();
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 0.5;
  const brain = makeBrain({ seeTimer: 0.8, target: guarded });
  assert.doesNotThrow(
    () => applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 7.0, dz: 7.0 })),
    'conversion decision must not read target live state',
  );
  actor.hp = 70;
  assert.doesNotThrow(
    () => applySplatanaCombat(brain, {}, actor, DT, makeMove(), makeCtx({ dist: 7.0, dz: 7.0 })),
    'under-fire conversion must not read target live state',
  );
  assert.equal(brain._splatanaAI.plan, 'step_slash', 'conversion triggers from own hp drop alone');
});
