// Regression: DUEL-20261211-EXPLOSHER-LEAD
// Failing input (base): Explosher (WeaponSlosherWashtub) Bot facing a visible target
// strafing laterally at 16 m. bots.js lead = windup + dist/(projSpeed*0.88)
// (0.2667 + 16/105.6 = 0.418 s) but the real fitted-pitch lob reaches 16 m in
// 0.214 s (catalog SpawnSpeedGround=1.4105, GoStraight=8F, BrakeAirResist=0.10/
// BrakeGravity=0.04 1F, FreeAirResist=0.12/FreeGravity=0.05; logic-only probe
// probe-flight.mjs + analytic replica of advance() agree frame-exact).
// Expected: Explosher aim yaw uses real flight time + aim-spring ramp delay
// (2/aimOmega, bots.js _tail critically-damped spring) from spawn, preserving
// the human aim-error offset; other sloshers and hidden targets are unchanged.
// Benches hardcoded 2/13 (normal diff); production derives from brain.diff.aimOmega.
// Reason: the straight-line formula underestimates flight time increasingly
// with range (delta +0.03 s at 12 m, +0.06 s at 16 m, +0.23 s at 20.7 m) while
// its windup term double-counts at spawn, where aim is committed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySlosherCombat,
  computeExplosherFlightTime,
  computeExplosherLeadYaw,
} from '../runtime/bot-ai-slosher.mjs';

function makeMove() {
  return {
    x: 0, y: 0, z: 1,
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

function makeWashtubActor() {
  return {
    id: 1, team: 0, alive: true, grounded: true, groundTeam: 1, form: 'kid',
    pos: { x: 0, y: 0, z: 0 }, lastDamage: 9, hp: 100,
    weapon: {
      id: 's3-slosher-washtub', kind: 'slosher', sourceMainActor: 'WeaponSlosherWashtub',
      range: 20.7, projSpeed: 120, windup: 0.26666666666666666,
      catalogRecord: {
        family: 'slosher', sourceActor: 'WeaponSlosherWashtub', matchmakingRange: 20.7,
        parameters: { WeaponParam: { InkConsume: 0.117, RepeatFrame: 55, MoveSpeed: 0.04 },
          MoveParam: { SpawnSpeed: 2, GoStraightToBrakeStateFrame: 8 } },
      },
    },
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
    weaponRunner: { cooldown: 0, charging: false, charge: 0, catalogState: { pending: false } },
  };
}

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

const DIST = 16;
const VX = 3;
const OLD_LEAD = 0.26666666666666666 + DIST / (120 * 0.88);
const idealOld = Math.atan2(VX * OLD_LEAD, DIST);
const WANT_YAW = idealOld + 0.021; // fixed human aim-error offset that must be preserved

function makeCtx() {
  return {
    family: 'slosher', dist: DIST, range: 20.7, dx: 0, dz: DIST, dy: 0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: idealOld, idealPitch: -0.015625, wantYaw: WANT_YAW, wantPitch: -0.015625,
  };
}

test('DUEL-20261211-EXPLOSHER-LEAD: real flight times from the catalog lob model exceed the straight-line formula at range', () => {
  assert.ok(Math.abs(computeExplosherFlightTime(12) - 0.1455) < 0.01, `12m tof ${computeExplosherFlightTime(12)}`);
  assert.ok(Math.abs(computeExplosherFlightTime(16) - 0.2136) < 0.01, `16m tof ${computeExplosherFlightTime(16)}`);
  assert.ok(Math.abs(computeExplosherFlightTime(20) - 0.3600) < 0.015, `20m tof ${computeExplosherFlightTime(20)}`);
  assert.ok(computeExplosherFlightTime(16) > 16 / (120 * 0.88) + 0.04, '16m real tof exceeds dist/(projSpeed*0.88) by >0.04s');
  assert.ok(computeExplosherFlightTime(20.7) > computeExplosherFlightTime(16), 'tof grows with distance');
  assert.ok(Math.abs(computeExplosherFlightTime(10) - 0.1207) < 0.005, `10m probe knot ${computeExplosherFlightTime(10)}`);
  assert.ok(Math.abs(computeExplosherFlightTime(20.7) - 0.4257) < 0.005, `20.7m probe knot ${computeExplosherFlightTime(20.7)}`);
  assert.equal(computeExplosherFlightTime(0), 0);
});

test('DUEL-20261211-EXPLOSHER-LEAD: visible strafing target at 16m gets real-flight-time lead, aim error preserved', () => {
  const tof = computeExplosherFlightTime(DIST) + 2 / 13; // fallback aimOmega=13 (mock brain has no diff)
  const expected = WANT_YAW + (Math.atan2(VX * tof, DIST) - idealOld);
  const got = computeExplosherLeadYaw({
    dx: 0, dz: DIST, dist: DIST, vx: VX, vz: 0,
    projSpeed: 120, windup: 0.26666666666666666, wantYaw: WANT_YAW, idealYaw: idealOld,
  });
  assert.ok(Math.abs(angleDiff(got, expected)) < 1e-9, `yaw ${got} expected ${expected}`);
  // Aim point must be the intercept point at real flight time, not the old lead point.
  assert.ok(Math.abs(Math.tan(angleDiff(got, 0.021)) * DIST - VX * tof) < 1e-6, 'aims at target pos + vel*tof_real');

  const actor = makeWashtubActor();
  const brain = {
    react: 0, strafeS: 0.5, t: 1.0, ph1: 0.5, mode: 'fight', seeTimer: 2, target: {},
    aimYaw: WANT_YAW, aimPitch: -0.02,
    _trackedTarget: () => ({ pos: { x: 0, y: 0, z: DIST }, vel: { x: VX, y: 0, z: 0 }, form: 'kid' }),
  };
  const res = applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx());
  assert.ok(res, 'explosher combat returns aim');
  assert.ok(Math.abs(angleDiff(res.wantYaw, expected)) < 1e-9,
    `combat wantYaw ${res.wantYaw} must use real lead (expected ${expected}); base used old lead ${WANT_YAW}`);
});

test('DUEL-20261211-EXPLOSHER-LEAD: stationary visible target keeps yaw (zero velocity, zero correction)', () => {
  const got = computeExplosherLeadYaw({
    dx: 0, dz: DIST, dist: DIST, vx: 0, vz: 0,
    projSpeed: 120, windup: 0.26666666666666666, wantYaw: WANT_YAW, idealYaw: idealOld,
  });
  assert.equal(got, WANT_YAW);
});

test('DUEL-20261211-EXPLOSHER-LEAD: hidden target velocity is never read (seeTimer <= 1)', () => {
  const actor = makeWashtubActor();
  const brain = {
    react: 0, strafeS: 0.5, t: 1.0, ph1: 0.5, mode: 'fight', seeTimer: 0.5, target: {},
    aimYaw: WANT_YAW, aimPitch: -0.02,
    _trackedTarget: () => { throw new Error('hidden target state read'); },
  };
  const res = applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx());
  assert.ok(res, 'aim returned without touching hidden target');
  assert.equal(res.wantYaw, WANT_YAW, 'hidden-target yaw is byte-identical to base');
});

test('DUEL-20261211-EXPLOSHER-LEAD: lag derives from per-bot aimOmega (easy 9 -> 2/9), not hardcoded normal', () => {
  const tof9 = computeExplosherFlightTime(DIST) + 2 / 9;
  const expected9 = WANT_YAW + (Math.atan2(VX * tof9, DIST) - idealOld);
  const got = computeExplosherLeadYaw({
    dx: 0, dz: DIST, dist: DIST, vx: VX, vz: 0,
    projSpeed: 120, windup: 0.26666666666666666, wantYaw: WANT_YAW, aimOmega: 9,
  });
  assert.ok(Math.abs(angleDiff(got, expected9)) < 1e-9, `omega=9 yaw ${got} expected ${expected9}`);
  const actor = makeWashtubActor();
  const brain = {
    react: 0, strafeS: 0.5, t: 1.0, ph1: 0.5, mode: 'fight', seeTimer: 2, target: {},
    diff: { aimOmega: 9 }, aimYaw: WANT_YAW, aimPitch: -0.02,
    _trackedTarget: () => ({ pos: { x: 0, y: 0, z: DIST }, vel: { x: VX, y: 0, z: 0 }, form: 'kid' }),
  };
  const res = applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx());
  assert.ok(res && Math.abs(angleDiff(res.wantYaw, expected9)) < 1e-9,
    `combat wantYaw ${res?.wantYaw} must use 2/9 lag (expected ${expected9})`);
});

test('DUEL-20261211-EXPLOSHER-LEAD: other sloshers are unchanged (bucket keeps old lead yaw exactly)', () => {
  const actor = makeWashtubActor();
  actor.weapon = {
    ...actor.weapon, id: 'slosher', sourceMainActor: 'WeaponSlosherStrong',
    catalogRecord: { family: 'slosher', sourceActor: 'WeaponSlosherStrong', matchmakingRange: 14.5,
      parameters: { WeaponParam: { InkConsume: 0.076, RepeatFrame: 29, MoveSpeed: 0.04 },
        MoveParam: { SpawnSpeed: 1.5, GoStraightToBrakeStateFrame: 3 } } },
  };
  const brain = {
    react: 0, strafeS: 0.5, t: 1.0, ph1: 0.5, mode: 'fight', seeTimer: 2, target: {},
    _trackedTarget: () => { throw new Error('non-target slosher must not read tracked target'); },
  };
  const ctx = { ...makeCtx(), dist: 13, dz: 13, range: 14.5 };
  const res = applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), ctx);
  assert.ok(res, 'bucket combat returns aim');
  assert.equal(res.wantYaw, ctx.wantYaw, 'bucket wantYaw strictly preserved');
});
