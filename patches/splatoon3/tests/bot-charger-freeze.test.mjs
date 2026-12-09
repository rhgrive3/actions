import test from 'node:test';
import assert from 'node:assert/strict';
import { driveRangedSpecial } from '../runtime/bot-special-ranged.mjs';

// Regression (m7 R3, H-C1): charger-family bots using Ink Vac stood perfectly
// still (position and yaw unchanged, ink=100, no enemy) for up to ~5.5 s at
// floor seams. Tick-level cause (trace sh:s3-charger-normalscope:0:a nid 0:2,
// activation t=73.25, frozen t=74.85-80.35): while the special is active the
// ranged driver roams; followNav() rejects the captured brain navigation move
// when its +1.5 m/+0.75 m safePath probes cross a floor edge, and roam() then
// zeroes the move via stop(). The shared tail recomputes wantMove=false and
// resets stuck recovery every tick, so the bot never replans or sidesteps
// until the special itself ends (inhale 6 s + exhale hold).
// Fix (R3): for the two inkVac charger ids, keep the brain navigation move
// (scaled) when followNav rejects it, instead of stopping dead.
// Generalised (R4): the stop is in the shared inkVac branch of roam(), not
// charger-specific (same >=3s stop reproduced for s3-roller-wide in m5
// r2traceA/CUR: sh:s3-roller-wide:1:a nid 0:2 t=79.0-82.5, freshEngine), so
// the fallback is now gated on special==='inkVac' (all 8 inkVac weapon ids:
// charger, s3-charger-normalscope, s3-roller-wide, s3-shooter-heavy,
// s3-shooter-long, s3-blaster-lightlong, s3-shelter-wide,
// s3-spinner-downpour-01) instead of the two charger ids. Non-inkVac
// specials reaching roam() (crabTank control below) keep the stop.

class Vec {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new Vec(this.x, this.y, this.z); }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
}

function inkVacRoamScenario(weaponId, special = 'inkVac', safePath = () => false, nearWater = null) {
  const actor = {
    pos: new Vec(0, 1, 0), weapon: { id: weaponId }, alive: true, remote: false,
    team: 0, netLife: 0, grounded: true, groundTeam: 1, aimYaw: 0, yaw: 0,
    specialReady: () => true, _resolve: () => {},
  };
  const intent = {
    fire: false, sub: false, squid: false, jump: false, booyah: false, special: false,
    move: new Vec(1, 0, 0), // the brain's own navigation move this tick
  };
  const ctx = {
    actor, intent, dt: 1 / 60, special,
    state: special === 'inkVac' ? { id: 'inkVac', phase: 'inhale', t: 0.2, fireHeld: false } : { id: special, phase: 'active', t: 0.2, fireStart: null },
    memory: {}, enemy: null, visible: false, distance: Infinity, height: Infinity,
    world: { time: 0, level: {}, physics: {} }, move: intent.move,
    safePath, // default: forward probes rejected, as at a floor seam over water
    aimAt: () => {}, isAimed: () => false, moveToward: () => false,
    brain: { mode: 'paint', goal: -1, target: null, _nearWater: nearWater ? (probe) => nearWater(probe.pos) : undefined }, normalIntent: {},
  };
  driveRangedSpecial(ctx);
  return intent;
}

test('charger-freeze: inkVac chargers keep navigation move when followNav probe fails', () => {
  for (const wid of ['charger', 's3-charger-normalscope']) {
    const intent = inkVacRoamScenario(wid);
    assert.ok(Math.hypot(intent.move.x, intent.move.z) > 0.1,
      `${wid}: move must not be zeroed by roam() (got ${intent.move.x},${intent.move.z})`);
    assert.ok(Math.abs(intent.move.x - 0.8) < 1e-9 && Math.abs(intent.move.z) < 1e-9,
      `${wid}: move should follow captured navigation at roam scale 0.8 (got ${intent.move.x},${intent.move.z})`);
  }
});

test('charger-freeze: other inkVac weapons keep navigation move (R4 generalisation)', () => {
  for (const wid of ['s3-roller-wide', 's3-shooter-heavy', 's3-shooter-long', 's3-shelter-wide', 's3-blaster-lightlong']) {
    const intent = inkVacRoamScenario(wid);
    assert.ok(Math.hypot(intent.move.x, intent.move.z) > 0.1,
      `${wid}: inkVac roam must not zero the navigation move (got ${intent.move.x},${intent.move.z})`);
  }
});

test('charger-freeze: non-inkVac special keeps existing stop behaviour (gate isolation)', () => {
  const intent = inkVacRoamScenario('s3-shooter-precision', 'crabTank');
  assert.equal(Math.hypot(intent.move.x, intent.move.z), 0,
    'crabTank: behaviour must be unchanged by the inkVac-gated fix');
});

test('charger-freeze p4fix F-2: probe-safe sidestep wins over unprobed forward fallback', () => {
  // Forward (+x) probes are rejected, but the perpendicular probes at x=0
  // (strafe flanks of the navigation direction) are safe. The bot must take
  // the probe-safe sidestep instead of walking the unprobed forward fallback.
  const intent = inkVacRoamScenario('s3-charger-normalscope', 'inkVac',
    (pt) => Math.abs(pt.x) < 0.1);
  assert.ok(Math.abs(intent.move.z) > 0.1,
    `sidestep move expected (got ${intent.move.x},${intent.move.z})`);
  assert.ok(Math.abs(intent.move.x) < 1e-9,
    `must not move forward into the rejected direction (got ${intent.move.x})`);
});

test('charger-freeze p4fix F-2: all directions unsafe -> forward fallback kept (no freeze)', () => {
  // Regression guard for the original freeze fix: when every probed
  // direction is unsafe (safePath always false), the unprobed navigation
  // fallback must still keep the bot moving instead of stopping dead.
  const intent = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false);
  assert.ok(Math.hypot(intent.move.x, intent.move.z) > 0.1,
    `fallback must keep navigation move (got ${intent.move.x},${intent.move.z})`);
  assert.ok(Math.abs(intent.move.x - 0.8) < 1e-9,
    `fallback should follow captured navigation at roam scale 0.8 (got ${intent.move.x},${intent.move.z})`);
});

test('charger-freeze p4fix R-L1: water-adjacent sidestep is rejected, forward fallback kept', () => {
  // Flank probes pass safePath (x~0) but sit next to water (_nearWater).
  // The sidestep must not be taken into water; with both flanks wet the
  // original forward fallback applies (still no freeze).
  const intent = inkVacRoamScenario('s3-charger-normalscope', 'inkVac',
    (pt) => Math.abs(pt.x) < 0.1,
    (pt) => Math.abs(pt.x) < 0.1);
  assert.ok(Math.abs(intent.move.x - 0.8) < 1e-9 && Math.abs(intent.move.z) < 1e-9,
    `wet flanks must fall back to forward navigation (got ${intent.move.x},${intent.move.z})`);
});

test('charger-freeze p4fix R-L1: only preferred flank wet -> dry opposite flank sidestep', () => {
  // Preferred side (+z for slot/nid parity 0) is water-adjacent, -z is dry:
  // probing must continue to the dry flank instead of giving up or
  // sidestepping into water.
  const intent = inkVacRoamScenario('s3-charger-normalscope', 'inkVac',
    (pt) => Math.abs(pt.x) < 0.1,
    (pt) => Math.abs(pt.x) < 0.1 && pt.z > 0);
  assert.ok(intent.move.z < -0.1,
    `dry -z sidestep expected (got ${intent.move.x},${intent.move.z})`);
  assert.ok(Math.abs(intent.move.x) < 1e-9,
    `must not move forward into the rejected direction (got ${intent.move.x})`);
});

test('charger-freeze p4-R1 M-1: all probes fail and surroundings wet -> never advance (no drowning path)', () => {
  // Repro (review m5 M-1): followNav and both strafe flanks reject, and the
  // ground ahead is water. The old unconditional fallback walked forward
  // into the rejected direction (move.x = +0.8). Fully trapped by water is
  // the one case that must stand still instead of drowning.
  const intent = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => true);
  assert.equal(Math.hypot(intent.move.x, intent.move.z), 0,
    `must not move into wet rejected directions (got ${intent.move.x},${intent.move.z})`);
});

test('charger-freeze p4-R1 M-1: wet forward with verified dry retreat -> retreat, no freeze', () => {
  // Forward (+x) and flanks are wet/rejected, but the reverse point passes
  // safePath and is dry. The bot retreats along the verified direction,
  // which also keeps wantMove=true so stuck recovery stays armed.
  const intent = inkVacRoamScenario('charger', 'inkVac',
    (pt) => pt.x < -0.1,
    (pt) => pt.x >= -0.1);
  assert.ok(intent.move.x < -0.1,
    `dry retreat expected (got ${intent.move.x},${intent.move.z})`);
  assert.ok(Math.abs(intent.move.z) < 1e-9,
    `retreat should oppose navigation, not sidestep (got ${intent.move.x},${intent.move.z})`);
});
