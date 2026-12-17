import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChargerCombat } from '../runtime/bot-ai-charger.mjs';

const makeMove = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }, multiplyScalar(s) { this.x *= s; this.z *= s; return this; } });

const DIFFS = {
  easy:   { reaction: 0.55, aimError: 0.11, aimOmega: 9,  aimTurn: 7 },
  normal: { reaction: 0.32, aimError: 0.06, aimOmega: 13, aimTurn: 10 },
  hard:   { reaction: 0.17, aimError: 0.03, aimOmega: 18, aimTurn: 14 },
};

function makeActor(id = 7) {
  return {
    id, alive: true, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    weapon: {
      id: 'charger', kind: 'charger', sourceMainActor: 'WeaponChargerNormal',
      chargeTime: 1.0, rangeMax: 24.037,
      catalogRecord: { parameters: { CollisionParam: { InitRadiusForPlayer: 0.125 } } },
    },
    weaponRunner: { charging: true, charge: 0.95, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
}

function makeBrain(diffKey, target = { form: 'kid' }) {
  return {
    diff: DIFFS[diffKey],
    seeTimer: 2, react: 0, strafeS: 0.5,
    aimYaw: 0, aimPitch: 0,
    acqT: 3.0, acqSignY: 1, acqSignP: 1,
    t: 0, ph1: 1.2, ph2: 2.7,
    target,
  };
}

function makeCtx(idealYaw, idealPitch = 0, dist = 16) {
  return {
    family: 'charger', dist, range: 24, dx: Math.sin(idealYaw) * dist, dz: Math.cos(idealYaw) * dist,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw, idealPitch, wantYaw: idealYaw + 0.04, wantPitch: idealPitch,
  };
}

test('human charger aim: stationary error strictly scales easy > normal > hard and stays within body at 20m on normal/hard', () => {
  const maxErr = {};
  for (const key of ['easy', 'normal', 'hard']) {
    const actor = makeActor(11);
    const brain = makeBrain(key);
    let peak = 0;
    for (let i = 0; i < 120; i++) {
      brain.t = i / 60;
      const out = applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(0, 0, 20));
      assert.ok(out && Number.isFinite(out.wantYaw));
      if (i >= 30) peak = Math.max(peak, Math.abs(out.wantYaw));
    }
    maxErr[key] = peak;
  }
  assert.ok(maxErr.easy > maxErr.normal, `expected easy (${maxErr.easy}) > normal (${maxErr.normal})`);
  assert.ok(maxErr.normal > maxErr.hard, `expected normal (${maxErr.normal}) > hard (${maxErr.hard})`);
  // On normal at 20m, stationary sway stays well inside kid hitR (~0.404m -> 0.0202 rad)
  assert.ok(maxErr.normal < 0.015, `normal stationary sway ${maxErr.normal} should stay inside 20m hurtbox`);
});

test('human charger aim: sudden strafe reversal produces non-zero overshoot even on hard (no aimbot)', () => {
  const actor = makeActor(13);
  const brain = makeBrain('hard');
  let yaw = 0;
  // Track steady rightward strafe for 0.5s
  for (let i = 0; i < 30; i++) {
    yaw += 0.35 / 60;
    brain.t = i / 60;
    applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(yaw, 0, 14));
  }
  // Reverse direction abruptly (squid juke)
  yaw -= 0.35 / 60;
  brain.t = 30 / 60;
  const out = applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(yaw, 0, 14));
  // Output still leads slightly in the old (+yaw) direction -> genuine human reversal overshoot
  assert.ok(out.wantYaw > yaw + 0.005, `expected reversal overshoot > ${yaw + 0.005}, got ${out.wantYaw}`);
});

test('human charger aim: 60Hz and 120Hz tracking trajectories match closely (dt-invariant)', () => {
  const runAt = (hz) => {
    const actor = makeActor(17);
    const brain = makeBrain('normal');
    const dt = 1 / hz;
    let out = null;
    for (let i = 0; i < hz; i++) {
      const t = i * dt;
      brain.t = t;
      const ideal = 0.25 * Math.sin(1.4 * t);
      out = applyChargerCombat(brain, {}, actor, dt, makeMove(), makeCtx(ideal, 0, 15));
    }
    return out.wantYaw;
  };
  const diff = Math.abs(runAt(60) - runAt(120));
  assert.ok(diff < 0.008, `60Hz vs 120Hz divergence too large: ${diff}`);
});

test('human charger aim: target switch, death reset, ±PI wrap, NaN guard, and zero-allocation reuse', () => {
  const actor = makeActor(19);
  const tA = { form: 'kid' };
  const tB = { form: 'kid' };
  const brain = makeBrain('normal', tA);

  // Wrap across ±PI cleanly
  const o1 = applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(Math.PI - 0.02, 0, 15));
  const o2 = applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(-Math.PI + 0.02, 0, 15));
  assert.equal(o1, o2, 'reuses brain._chargerAimOut without per-tick allocation');
  assert.ok(Math.abs(Math.abs(o2.wantYaw) - Math.PI) < 0.2, `wrapped yaw stayed near ±PI, got ${o2.wantYaw}`);

  // Target switch resets tracking to new target immediately
  brain.target = tB;
  const o3 = applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(0.0, 0, 15));
  assert.ok(Math.abs(o3.wantYaw) < 0.1, `target switch should reset tracking near 0, got ${o3.wantYaw}`);

  // NaN input returns null and does not poison state
  const oNan = applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(NaN, 0, 15));
  assert.equal(oNan, null);
  const oAfter = applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(0.1, 0, 15));
  assert.ok(oAfter && Number.isFinite(oAfter.wantYaw));

  // Death resets state cleanly
  actor.alive = false;
  applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(0.1, 0, 15));
  assert.equal(brain._chAimTarget, undefined);
});

test('human charger aim: consecutive charges against same target refresh shot index, bias, and laser-hide side', () => {
  const actor = makeActor(23);
  const brain = makeBrain('normal');
  brain.strafeS = 0.5;
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 0.2;

  // Shot 1: charging while strafing right (+0.5)
  brain.t = 0;
  const shot1 = applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(0, 0, 20));
  assert.ok(shot1 && Number.isFinite(shot1.wantYaw));
  assert.equal(brain._chShotIdx, 1);
  assert.equal(brain._chHideSign, 1);
  const bias1 = brain._chBiasYaw;
  assert.ok(shot1.wantYaw > 0.02, `shot 1 should hide laser to +yaw side, got ${shot1.wantYaw}`);

  // Release frame: weaponRunner.charging is still true while fire intent drops
  actor.weaponRunner.charge = 1.0;
  brain.t = 1 / 60;
  applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(0, 0, 20));

  // Cooldown & next-charge initiation frames: weaponRunner.charging is false (returns null)
  actor.weaponRunner.charging = false;
  actor.weaponRunner.charge = 0;
  actor.weaponRunner.cooldown = 0.15;
  brain.strafeS = -0.5;
  for (let i = 0; i < 10; i++) {
    brain.t += 1 / 60;
    const mid = applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(0, 0, 20));
    assert.equal(mid, null);
  }
  assert.equal(brain._chWasCharging, false);

  // Shot 2: starts charging again against the same target while strafing left (-0.5)
  actor.weaponRunner.cooldown = 0;
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 0.2;
  brain.t += 1 / 60;
  const shot2 = applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(0, 0, 20));
  assert.ok(shot2 && Number.isFinite(shot2.wantYaw));
  assert.equal(brain._chShotIdx, 2, 'second charge must increment _chShotIdx');
  assert.equal(brain._chHideSign, -1, 'second charge must recompute _chHideSign for reversed strafe');
  assert.notEqual(brain._chBiasYaw, bias1, 'second charge must refresh per-charge hold bias');
  assert.ok(shot2.wantYaw < -0.02, `shot 2 should hide laser to -yaw side, got ${shot2.wantYaw}`);
});

test('human charger aim: reacquisition after observation gap does not spike angular velocity on stationary target', () => {
  const actor = makeActor(29);
  const brain = makeBrain('hard');
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 0.95;

  // Track stationary target at yaw=0
  for (let i = 0; i < 10; i++) {
    brain.t = i / 60;
    applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(0, 0, 18));
  }

  // Simulate 0.2s LOS loss (e.g. target behind cover / anchor hold) while target shifts by 0.1 rad and stops
  brain.seeTimer = 0;
  brain.lostTimer = 0.1;
  brain.hasLastSeen = true;
  for (let i = 0; i < 12; i++) {
    brain.t += 1 / 60;
    applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), { ...makeCtx(0, 0, 18), enemyVisible: false });
  }

  // Reacquire target now stationary at yaw=0.1 rad
  brain.seeTimer = 2;
  brain.lostTimer = 0;
  brain.t += 1 / 60;
  const out = applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx(0.1, 0, 18));
  assert.ok(out && Number.isFinite(out.wantYaw));
  assert.equal(brain._chVelYaw, 0, 'observation gap >0.12s must reset stale velocity estimate');
  assert.ok(Math.abs(out.wantYaw - 0.1) < 0.015, `expected no velocity spike on reacquisition, got ${out.wantYaw}`);

  // Also verify gap detection when brain.t does not advance (e.g. non-aim cooldown frames in unit tests)
  const actor2 = makeActor(31);
  const brain2 = makeBrain('hard');
  actor2.weaponRunner.charging = true;
  actor2.weaponRunner.charge = 0.95;
  applyChargerCombat(brain2, {}, actor2, 1 / 60, makeMove(), makeCtx(0, 0, 18));
  actor2.weaponRunner.charging = false;
  actor2.weaponRunner.cooldown = 0.2;
  for (let i = 0; i < 10; i++) {
    applyChargerCombat(brain2, {}, actor2, 1 / 60, makeMove(), makeCtx(0.1, 0, 18));
  }
  actor2.weaponRunner.cooldown = 0;
  actor2.weaponRunner.charging = true;
  const out2 = applyChargerCombat(brain2, {}, actor2, 1 / 60, makeMove(), makeCtx(0.1, 0, 18));
  assert.equal(brain2._chVelYaw, 0, 'frame-accumulated gap must reset stale velocity even without brain.t advance');
  assert.ok(Math.abs(out2.wantYaw - 0.1) < 0.015, `expected no velocity spike after cooldown gap, got ${out2.wantYaw}`);
});
