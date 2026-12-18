import test from 'node:test';
import assert from 'node:assert/strict';
import { driveRangedSpecial } from '../runtime/bot-special-ranged.mjs';
import { strafe } from '../runtime/bot-special-movement.mjs';
import { installRankedBots } from '../runtime/ranked/bots.mjs';
import { readFileSync } from 'node:fs';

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

function inkVacRoamScenario(weaponId, special = 'inkVac', safePath = () => false, nearWater = null, shared = null) {
  const actor = shared?.actor || {
    pos: new Vec(0, 1, 0), weapon: { id: weaponId }, alive: true, remote: false,
    team: 0, netLife: 0, grounded: true, groundTeam: 1, aimYaw: 0, yaw: 0,
    specialReady: () => true, _resolve: () => {},
  };
  const intent = {
    fire: false, sub: false, squid: false, jump: false, booyah: false, special: false,
    move: new Vec(1, 0, 0), // the brain's own navigation move this tick
  };
  if (shared?.moveDir) intent.move.set(shared.moveDir[0], 0, shared.moveDir[2]);
  const ctx = {
    actor, intent, dt: 1 / 60, special,
    // Production keeps one specialActive object for a whole activation
    // (fresh identity per activation); shared scenarios therefore reuse
    // shared.state across ticks and replace it to cross an activation.
    state: shared?.state || (special === 'inkVac' ? { id: 'inkVac', phase: 'inhale', t: 0.2, fireHeld: false } : { id: special, phase: 'active', t: 0.2, fireStart: null }),
    memory: shared?.memory || {},
    enemy: shared?.enemy || null, visible: shared?.visible || false,
    distance: shared?.enemy ? Math.hypot(shared.enemy.pos.x-actor.pos.x,shared.enemy.pos.z-actor.pos.z) : Infinity,
    height: shared?.enemy ? shared.enemy.pos.y-actor.pos.y : Infinity,
    world: shared?.world || { time: 0, level: {}, physics: {} }, move: intent.move,
    safePath, // default: forward probes rejected, as at a floor seam over water
    aimAt: () => {}, isAimed: () => false, moveToward: (pt,scale) => shared?.moveToward ? shared.moveToward(pt,scale,ctx) : false,
    brain: shared?.brain || { mode: 'paint', goal: -1, target: null, _nearWater: nearWater ? (probe) => nearWater(probe.pos) : undefined, normalIntent: {} },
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

test('charger-freeze p4-R1 M-1/simplify: wet forward with dry reverse -> stands still, drops path, never reverses', () => {
  // Same geometry as the old retreat test: forward (+x) rejected/wet,
  // reverse point passes safePath and is dry. m8-simplify removed the
  // reverse walk: the bot must not advance into the wet rejected
  // direction and must not reverse either; it stands still and drops
  // the brain path so the common replan can find another route (a wet
  // stop that kept the path would freeze the route forever).
  const shared = sharedRoamParts('charger');
  const presetPath = [{ x: 9, y: 1, z: 0 }];
  shared.brain = { mode: 'paint', goal: -1, target: null, path: presetPath, goalTimer: 5, repath: 5, _nearWater: (probe) => probe.pos.x >= -0.1, normalIntent: {} };
  const intent = inkVacRoamScenario('charger', 'inkVac',
    (pt) => pt.x < -0.1,
    (pt) => pt.x >= -0.1, shared);
  assert.equal(Math.hypot(intent.move.x, intent.move.z), 0,
    `wet forward must stand still, never advance or reverse (got ${intent.move.x},${intent.move.z})`);
  assert.equal(shared.brain.path, null, 'wet stop must drop the brain path for replan');
});

function sharedRoamParts(weaponId) {
  return {
    actor: {
      pos: new Vec(0, 1, 0), weapon: { id: weaponId }, alive: true, remote: false,
      team: 0, netLife: 0, grounded: true, groundTeam: 1, aimYaw: 0, yaw: 0,
      specialReady: () => true, _resolve: () => {},
    },
    memory: {},
    state: { id: 'inkVac', phase: 'inhale', t: 0.2, fireHeld: false },
    world: { time: 0, level: {}, physics: {} },
  };
}

test('charger-freeze ext G4: normal strafe cache must not let fallback sidestep into water', () => {
  // Owner finding: the dry-probe wrap swapped ctx.safePath, but strafe's
  // cache does not key on the safePath function. A standard (water-blind)
  // strafe success cached first was reused by the fallback, sidestepping
  // into a wet flank. Flanks pass safePath but are water-adjacent; the
  // forward point is dry, so the correct outcome is the forward fallback.
  const shared = sharedRoamParts('s3-charger-normalscope');
  const flankOk = (pt) => Math.abs(pt.x) < 0.1;
  const navPoint = { x: 4, y: 1, z: 0 };
  const directMove = new Vec(0, 0, 0);
  const okNormal = strafe(
    { actor: shared.actor, move: directMove, memory: shared.memory, safePath: flankOk, world: shared.world },
    navPoint, 0.8);
  assert.equal(okNormal, true, 'setup: water-blind strafe should succeed and cache');
  const intent = inkVacRoamScenario('s3-charger-normalscope', 'inkVac', flankOk,
    (pt) => Math.abs(pt.x) < 0.1, shared);
  assert.ok(Math.abs(intent.move.x - 0.8) < 1e-9 && Math.abs(intent.move.z) < 1e-9,
    `wet flank must not be reused from the standard cache (got ${intent.move.x},${intent.move.z})`);
});

test('charger-freeze ext G4: dry-probe failure cache must not poison normal strafe', () => {
  // Reverse order: the fallback's stricter (water-aware) strafe fails both
  // flanks and caches that failure; a subsequent standard strafe on the
  // same actor must re-probe under its own policy and succeed.
  const shared = sharedRoamParts('s3-charger-normalscope');
  const flankOk = (pt) => Math.abs(pt.x) < 0.1;
  const intent = inkVacRoamScenario('s3-charger-normalscope', 'inkVac', flankOk,
    (pt) => Math.abs(pt.x) < 0.1, shared);
  assert.ok(Math.abs(intent.move.x - 0.8) < 1e-9,
    `setup: wet flanks should fall back forward (got ${intent.move.x},${intent.move.z})`);
  const directMove = new Vec(0, 0, 0);
  const okNormal = strafe(
    { actor: shared.actor, move: directMove, memory: shared.memory, safePath: flankOk, world: shared.world },
    { x: 4, y: 1, z: 0 }, 0.8);
  assert.equal(okNormal, true, 'standard strafe must not reuse the dry-probe failure cache');
  assert.ok(Math.abs(directMove.z) > 0.1,
    `standard sidestep expected (got ${directMove.x},${directMove.z})`);
});

test('charger-freeze ext G3: dry wall-press escalates after confirmed no progress', () => {
  // All probes reject, forward ground is dry, actor never moves (wall).
  // The seam case (first ticks) must keep the forward move, but pressing
  // the wall forever is wrong: after the no-progress window the fallback
  // must stop pressing (and with no verified retreat, stand still).
  const shared = sharedRoamParts('s3-roller-wide');
  const first = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => false, shared);
  assert.ok(Math.abs(first.move.x - 0.8) < 1e-9,
    `seam case: forward move kept initially (got ${first.move.x},${first.move.z})`);
  let last = first;
  for (let i = 0; i < 39; i++) {
    last = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => false, shared);
  }
  assert.equal(Math.hypot(last.move.x, last.move.z), 0,
    `wall-press must escalate, not push forever (got ${last.move.x},${last.move.z})`);
});

test('charger-freeze ext G3/simplify: wall-press escalates to a path drop at tick 30, never reverses', () => {
  // Forward/flanks rejected and dry, but the reverse point passes
  // safePath. m8-simplify replaced the sustained reverse with: press
  // for the whole >=0.5s no-progress window, then stand still and drop
  // the brain path (route change via the common replan). Strict cycle
  // shape kept: both "never drops" and "drops without pressing" fail.
  const shared = sharedRoamParts('charger');
  shared.brain = { mode: 'paint', goal: -1, target: null, path: [{ x: 9, y: 1, z: 0 }], goalTimer: 5, repath: 5, _nearWater: () => false, normalIntent: {} };
  const safePath = (pt) => pt.x < -0.1;
  const moves = [];
  let dropIdx = -1;
  for (let i = 0; i < 70; i++) {
    const intent = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
    moves.push([intent.move.x, intent.move.z]);
    if (dropIdx < 0 && shared.brain.path === null) dropIdx = i;
  }
  assert.equal(dropIdx, 30, // 31st press tick: 30*(1/60) accumulated in FP stays <0.5, tick 30 crosses it
    `path must drop only after the full press window (dropped at tick ${dropIdx})`);
  for (let i = 0; i < dropIdx; i++) {
    assert.ok(Math.abs(moves[i][0] - 0.8) < 1e-9 && Math.abs(moves[i][1]) < 1e-9,
      `tick ${i}: wall must be pressed before escalation (got ${moves[i]})`);
  }
  for (let i = dropIdx; i < moves.length; i++) {
    assert.equal(Math.hypot(moves[i][0], moves[i][1]), 0,
      `tick ${i}: after the drop the bot stands still (no reverse, no re-press) (got ${moves[i]})`);
  }
  assert.equal(shared.memory._nvPathDropped, true, 'drop latched once per episode');
});

test('charger-freeze ext2: dry trapped stop invalidates brain path so common stuck recovery replans (Devin 4858637182)', () => {
  // Dry wall: every probe (forward/flanks/reverse) rejected, forward dry.
  // Pressing fills the 0.5s watch, then the fallback stops. A zero move
  // makes the shared tail treat the bot as not trying and reset noProg
  // every tick, so the normal replan (noProg>2.4: path=null, goalTimer=0,
  // repath=0) can never fire. The dry trapped stop must therefore hand
  // over by invalidating the path the same way, once per episode.
  const shared = sharedRoamParts('s3-roller-wide');
  const presetPath = [{ x: 9, y: 1, z: 0 }];
  shared.brain = { mode: 'paint', goal: -1, target: null, path: presetPath, goalTimer: 5, repath: 5, _nearWater: () => false, normalIntent: {} };
  let last = null;
  for (let i = 0; i < 40; i++) {
    last = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => false, shared);
    if (i === 29) {
      assert.equal(shared.brain.path, presetPath, 'path intact while still pressing');
    }
  }
  assert.equal(Math.hypot(last.move.x, last.move.z), 0, 'dry trapped bot stands still');
  assert.equal(shared.brain.path, null, 'dry trapped stop must invalidate the brain path for replan');
  assert.equal(shared.brain.goalTimer, 0, 'goalTimer reset like the noProg>2.4 replan');
  assert.equal(shared.brain.repath, 0, 'repath reset like the noProg>2.4 replan');
});

test('charger-freeze ext2/simplify: wet trapped stop drops brain path once for replan (stands still, never advances)', () => {
  // Same trapped geometry but the surroundings are wet. Meaning change
  // under m8-simplify: with no reverse walk left, keeping the path on a
  // wet stop would freeze the route (a zero move resets the common
  // noProg). The stop must drop the path once like the dry case so
  // replan can try another route -- while still never advancing into
  // the wet rejected directions this tick.
  const shared = sharedRoamParts('s3-roller-wide');
  const presetPath = [{ x: 9, y: 1, z: 0 }];
  shared.brain = { mode: 'paint', goal: -1, target: null, path: presetPath, goalTimer: 5, repath: 5, _nearWater: () => true, normalIntent: {} };
  let last = null;
  for (let i = 0; i < 40; i++) {
    last = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => true, shared);
  }
  assert.equal(Math.hypot(last.move.x, last.move.z), 0, 'wet trapped bot stands still');
  assert.equal(shared.brain.path, null, 'wet stop must invalidate the path so replan is not frozen out');
  assert.equal(shared.memory._nvPathDropped, true, 'wet drop latched once per episode');
});

test('charger-freeze ext3: replanned path resets wall-press watch and may be dropped again (HeyDeer 4860854284)', () => {
  // After the ext2 dry trapped stop drops the path, the brain replans:
  // _pathTo assigns a brand-new path array and resets its own noProg, but
  // the special-side _nvPathDropped/_nvPressT were left over. With the
  // actor unmoved, the new path's first fallback judgment then inherits
  // _nvPressT>=0.5 (immediate stop) and the latched drop flag suppresses
  // re-dropping the new path, so the bot stands still forever.
  const shared = sharedRoamParts('s3-roller-wide');
  const path1 = [{ x: 9, y: 1, z: 0 }];
  shared.brain = { mode: 'paint', goal: -1, target: null, path: path1, goalTimer: 5, repath: 5, _nearWater: () => false, normalIntent: {} };
  const tick = () => inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => false, shared);
  for (let i = 0; i < 40; i++) tick();
  assert.equal(shared.brain.path, null, 'setup: first path dropped at the trapped stop');
  assert.equal(shared.memory._nvPathDropped, true, 'setup: drop latched for the first path');
  // Brain replans onto a new path (new array identity, like _pathTo).
  const path2 = [{ x: 9, y: 1, z: 0 }];
  shared.brain.path = path2;
  const firstOnNew = tick();
  assert.ok(Math.abs(firstOnNew.move.x - 0.8) < 1e-9,
    `new path must press afresh, not inherit the elapsed watch (got ${firstOnNew.move.x},${firstOnNew.move.z})`);
  // The new path gets its own full press window, then its own trapped stop.
  for (let i = 0; i < 28; i++) tick();
  assert.equal(shared.brain.path, path2, 'new path intact inside its own press window');
  let last = null;
  for (let i = 0; i < 11; i++) last = tick();
  assert.equal(Math.hypot(last.move.x, last.move.z), 0, 'new path trapped stop stands still');
  assert.equal(shared.brain.path, null, 'new path must be droppable again');
});

test('charger-freeze ext4/simplify: escalation stops and drops the path; the short probe never resumes a walk into the wall (CodeRabbit 4861472372, historical)', () => {
  // Same corridor geometry as the old latch test: forward probes pass
  // only once the actor has moved back far enough that the +0.75m
  // probe lands before the wall face (x<0.4); flank probes always
  // fail. Under m8-simplify there is no reverse, so the actor never
  // moves back and the short probe never passes either: ticks 0..29
  // press, tick 30 escalates (stop + path drop), and no tick reverses
  // or walks forward into the wall again while trapped.
  const shared = sharedRoamParts('charger');
  shared.brain = { mode: 'paint', goal: -1, target: null, path: [{ x: 9, y: 1, z: 0 }], goalTimer: 5, repath: 5, _nearWater: () => false, normalIntent: {} };
  const safePath = (pt) => Math.abs(pt.z) < 0.5 && pt.x < 0.4;
  const moves = [];
  let dropIdx = -1;
  for (let i = 0; i < 70; i++) {
    const intent = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
    moves.push([intent.move.x, intent.move.z]);
    if (dropIdx < 0 && shared.brain.path === null) dropIdx = i;
  }
  assert.equal(dropIdx, 30, `path must drop at the escalation tick (dropped at ${dropIdx})`);
  for (let i = 0; i < 30; i++) {
    assert.ok(Math.abs(moves[i][0] - 0.8) < 1e-9,
      `tick ${i}: wall pressed before escalation (got ${moves[i]})`);
  }
  for (let i = 30; i < moves.length; i++) {
    assert.equal(Math.hypot(moves[i][0], moves[i][1]), 0,
      `tick ${i}: trapped bot stands still after the drop (no reverse, no probe walk into the wall) (got ${moves[i]})`);
  }
});

test('charger-freeze r6fix/simplify: press watch does not survive the activation boundary', () => {
  // Lifecycle leak, watch side (r6fix M-1, meaning migrated with
  // m8-simplify): resetActivationMemory must clear _nvPressT when the
  // state identity changes, or the new activation's first untried route
  // would be dropped on inherited no-progress time (immediate stop
  // instead of pressing).
  const shared = sharedRoamParts('charger');
  const safePath = (pt) => pt.x < -0.1;
  let last = null;
  for (let i = 0; i < 29; i++) {
    last = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  }
  assert.ok(Math.abs(last.move.x - 0.8) < 1e-9, 'setup: still pressing just before the boundary');
  assert.ok(shared.memory._nvPressT > 0.4 && shared.memory._nvPressT < 0.5,
    `setup: press watch nearly full (got ${shared.memory._nvPressT})`);
  // New activation: production supplies a fresh specialActive-style state
  // object while the same per-actor memory is handed to the driver.
  shared.state = { id: 'inkVac', phase: 'inhale', t: 0.2, fireHeld: false };
  const first = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  assert.ok(Math.abs(first.move.x - 0.8) < 1e-9 && Math.abs(first.move.z) < 1e-9,
    `new activation must press afresh, not escalate on inherited time (got ${first.move.x},${first.move.z})`);
  assert.ok((shared.memory._nvPressT || 0) < 0.05,
    `press watch must restart at the boundary (got ${shared.memory._nvPressT})`);
});

test('charger-freeze r6fix/simplify: press watch does not survive death', () => {
  // Same leftover through the death/life-change resets: die with the
  // press watch nearly full, respawn (netLife increments), first tick
  // must press afresh instead of escalating on the pre-death watch.
  const shared = sharedRoamParts('charger');
  const safePath = (pt) => pt.x < -0.1;
  let last = null;
  for (let i = 0; i < 29; i++) {
    last = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  }
  assert.ok(Math.abs(last.move.x - 0.8) < 1e-9, 'setup: still pressing just before death');
  assert.ok(shared.memory._nvPressT > 0.4 && shared.memory._nvPressT < 0.5,
    `setup: press watch nearly full (got ${shared.memory._nvPressT})`);
  shared.actor.alive = false;
  inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  shared.actor.alive = true;
  shared.actor.netLife = 1;
  const first = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  assert.ok(Math.abs(first.move.x - 0.8) < 1e-9 && Math.abs(first.move.z) < 1e-9,
    `respawn first tick must press afresh (got ${first.move.x},${first.move.z})`);
  assert.ok((shared.memory._nvPressT || 0) < 0.05,
    `press watch must restart on death/life change (got ${shared.memory._nvPressT})`);
});

test('charger-freeze simplify Devin4867430767: a replanned route ending at the actor never reverses along the old route', () => {
  // Repro (Devin 4867430767): pressed east toward a wall, the brain
  // replans and the new route's arrival point is the actor's current
  // position, so captured nav is zero. The old retreat (nvRetreatNoNav)
  // kept walking west along the PREVIOUS route's direction from the
  // arrival point. Under m8-simplify there is no reverse at all: with
  // nav zero the fallback has no direction and roam() stops; stale
  // _nvDirX/Z and an inherited near-full press watch must not
  // manufacture movement (and must not accumulate without a direction).
  const shared = sharedRoamParts('charger');
  shared.memory.rangedState = shared.state;
  shared.memory.rangedLife = shared.actor.netLife;
  shared.memory._nvRetreatT = 0.3; // the old nvRetreatNoNav latch
  shared.memory._nvDirX = 1; shared.memory._nvDirZ = 0;
  shared.memory._nvPressT = 0.49;
  shared.memory._nvAx = 0; shared.memory._nvAz = 0;
  shared.moveDir = [0, 0, 0];
  for (let i = 0; i < 5; i++) {
    const intent = inkVacRoamScenario('charger', 'inkVac', (pt) => pt.x < 0.8, () => false, shared);
    assert.equal(Math.hypot(intent.move.x, intent.move.z), 0,
      `tick${i}: nav zero at the new arrival point must not move along the old route (got ${intent.move.x},${intent.move.z})`);
  }
  assert.equal(shared.memory._nvPressT, 0.49, 'watch neither accumulates nor escalates without a direction');
});

test('charger-freeze ext5 CR4862417152: routine 0.45s replans preserve the no-progress watch', () => {
  // Tower Control steerRanked() replans a ride route every 0.45s, each
  // time a brand-new path array. The ext3 new-path reset zeroed
  // _nvPressT, so with replans arriving before the 0.5s threshold the
  // wall-press never escalated. Routine replans must preserve the watch;
  // only recovery from our own dropped path resets it.
  const shared = sharedRoamParts('s3-roller-wide');
  shared.brain = { mode: 'paint', goal: -1, target: null, path: [{ x: 9, y: 1, z: 0 }], goalTimer: 5, repath: 5, _nearWater: () => false, normalIntent: {} };
  let dropped = false, pressBefore = 0, pressAfterReplan = 0;
  for (let i = 0; i < 90; i++) {
    if (i === 26) pressBefore = shared.memory._nvPressT || 0;
    const intent = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => false, shared);
    if (Math.hypot(intent.move.x, intent.move.z) === 0 && shared.brain.path === null) dropped = true;
    if (i === 26) pressAfterReplan = shared.memory._nvPressT || 0;
    if ((i + 1) % 27 === 0) shared.brain.path = [{ x: 9, y: 1, z: 0 }]; // routine 0.45s replan
  }
  assert.ok(pressAfterReplan > pressBefore,
    `routine replan must preserve press watch (before=${pressBefore}, after=${pressAfterReplan})`);
  assert.ok(dropped, 'wall-press must still escalate and drop the path despite 0.45s routine replans');
});

test('charger-freeze ext5/simplify HeyDeer4866361820: the sighting chase never preempts press escalation or walks the blocked route', () => {
  // Seeded last-sighting at (6,1,0), then enemy lost. The chase probe
  // (0.65m) keeps failing near the wall; the fallback presses, then
  // escalates (stop + path drop). Under m8-simplify there is no latch
  // for the chase to preempt: the invariants are that the chase never
  // walks the rejected route forward and the bot never reverses.
  const shared = sharedRoamParts('charger');
  shared.brain = { mode: 'paint', goal: -1, target: null, path: [{ x: 9, y: 1, z: 0 }], goalTimer: 5, repath: 5, _nearWater: () => false, normalIntent: {} };
  const safePath = (pt) => Math.abs(pt.z) < 0.5 && pt.x < 0.4;
  shared.moveToward = (pt, scale, ctx) => {
    const a = ctx.actor, dx = pt.x - a.pos.x, dz = pt.z - a.pos.z, d = Math.hypot(dx, dz);
    if (!(d > 1e-6)) return false;
    const ux = dx / d, uz = dz / d, sgn = scale < 0 ? -1 : 1;
    if (!safePath({ x: a.pos.x + ux * 0.65 * sgn, y: a.pos.y, z: a.pos.z + uz * 0.65 * sgn })) return false;
    const cl = Math.max(-1, Math.min(1, scale));
    ctx.move.set(ux * cl, 0, uz * cl);
    return true;
  };
  shared.enemy = { alive: true, team: 1, pos: new Vec(6, 1, 0) };
  shared.visible = true;
  inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared); // seed sighting
  shared.enemy = null;
  shared.visible = false;
  const moves = [];
  let dropIdx = -1;
  for (let i = 0; i < 70; i++) {
    const intent = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
    moves.push(intent.move.x);
    if (dropIdx < 0 && shared.brain.path === null) dropIdx = i;
  }
  assert.equal(dropIdx, 30, `setup: path drops at the escalation tick (got ${dropIdx})`);
  for (let i = 0; i < dropIdx; i++) {
    // Forward press at the entry's roam scale (0.7 while the flicker
    // entry is live, 0.8 after it expires) -- never zero, never reverse.
    assert.ok(moves[i] > 0.1,
      `tick ${i}: pressing must continue despite the sighting chase (got ${moves[i]})`);
  }
  for (let i = dropIdx; i < moves.length; i++) {
    assert.equal(moves[i], 0,
      `tick ${i}: after the drop the bot stands still (no reverse, chase probe still blocked) (got ${moves[i]})`);
  }
});

test('charger-freeze ext5/simplify Devin4866365875: wet shoreline after escalation stands still with the path dropped once (never advances, never reverses)', () => {
  // Press dry toward the wall; at the escalation tick the forward
  // point becomes water-adjacent. Under m8-simplify the escalation
  // already stopped and dropped the path; the wet ticks that follow
  // must keep standing still (never walk into the wet rejected point,
  // never reverse) with the drop latched once -- no frozen latch state
  // can remain because there is no latch.
  const shared = sharedRoamParts('charger');
  shared.brain = { mode: 'paint', goal: -1, target: null, path: [{ x: 9, y: 1, z: 0 }], goalTimer: 5, repath: 5, _nearWater: undefined, normalIntent: {} };
  const safePath = (pt) => Math.abs(pt.z) < 0.5 && pt.x < 0.65 && pt.x > -1.6;
  let wet = false;
  const nearWater = (pt) => wet && pt.x > 1.0;
  shared.brain._nearWater = (probe) => nearWater(probe.pos);
  const moves = [];
  let dropIdx = -1;
  for (let i = 0; i < 60; i++) {
    shared.world.time += 1 / 60; // production time advances; followNav cache TTL is in world time
    const intent = inkVacRoamScenario('charger', 'inkVac', safePath, nearWater, shared);
    moves.push(intent.move.x);
    if (dropIdx < 0 && shared.brain.path === null) dropIdx = i;
    if (i === 30) wet = true;
  }
  assert.equal(dropIdx, 30, `setup: path drops at the dry escalation tick (got ${dropIdx})`);
  for (let i = 0; i < dropIdx; i++) {
    assert.ok(Math.abs(moves[i] - 0.8) < 1e-9, `tick ${i}: pressed before escalation (got ${moves[i]})`);
  }
  for (let i = dropIdx; i < moves.length; i++) {
    assert.equal(moves[i], 0,
      `tick ${i}: wet shoreline stands still after the drop (never advances, never reverses) (got ${moves[i]})`);
  }
  assert.equal(shared.memory._nvPathDropped, true, 'drop latched once per episode');
});

test('charger-freeze ext6 Devin4866919051: a route turning >45deg gets a fresh press watch', () => {
  // Press east for ~0.48s without progress, then the brain selects a
  // northbound route (new path array, captured nav move turns 90deg).
  // The inherited _nvPressT crossed the 0.5s threshold on the first
  // northbound tick, so the new route was dropped (stop + path=null)
  // before the bot ever walked north -- even though the northbound
  // forward point is a dry seam it should press like any other seam.
  // A direction change >45deg resets the watch; same-direction routine
  // replans keep preserving it (ext5 CR4862417152 test above).
  const shared = sharedRoamParts('s3-roller-wide');
  shared.brain = { mode: 'paint', goal: -1, target: null, path: [{ x: 9, y: 1, z: 0 }], goalTimer: 5, repath: 5, _nearWater: () => false, normalIntent: {} };
  shared.moveDir = [1, 0, 0];
  for (let i = 0; i < 29; i++) {
    const intent = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => false, shared);
    assert.ok(Math.abs(intent.move.x - 0.8) < 1e-9, `tick ${i}: east wall pressed (got ${intent.move.x},${intent.move.z})`);
  }
  assert.ok(shared.memory._nvPressT > 0.4 && shared.memory._nvPressT < 0.5,
    `setup: east no-progress watch nearly full (got ${shared.memory._nvPressT})`);
  // Brain replans onto a northbound route.
  const northPath = [{ x: 0, y: 1, z: 9 }];
  shared.brain.path = northPath;
  shared.moveDir = [0, 0, 1];
  const firstNorth = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => false, shared);
  assert.ok(Math.abs(firstNorth.move.z - 0.8) < 1e-9 && Math.abs(firstNorth.move.x) < 1e-9,
    `new direction must press afresh, not escalate on inherited time (got ${firstNorth.move.x},${firstNorth.move.z})`);
  assert.equal(shared.brain.path, northPath, 'northbound path must not be dropped on its first tick');
  // The new direction still gets its own full window, then drops.
  let droppedAt = -1;
  for (let i = 1; i < 45; i++) {
    const intent = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => false, shared);
    if (Math.hypot(intent.move.x, intent.move.z) === 0 && shared.brain.path === null) { droppedAt = i; break; }
  }
  assert.ok(droppedAt >= 28, `northbound path drops only after its own window (droppedAt=${droppedAt})`);
});

function r8MoveToward(safePath) {
  return (pt, scale, ctx) => {
    const a = ctx.actor, dx = pt.x - a.pos.x, dz = pt.z - a.pos.z, d = Math.hypot(dx, dz);
    if (!(d > 1e-6)) return false;
    const ux = dx / d, uz = dz / d, sgn = scale < 0 ? -1 : 1;
    if (!safePath({ x: a.pos.x + ux * 0.65 * sgn, y: a.pos.y, z: a.pos.z + uz * 0.65 * sgn })) return false;
    const cl = Math.max(-1, Math.min(1, scale));
    ctx.move.set(ux * cl, 0, uz * cl);
    return true;
  };
}
function r8SeedSight(shared, safePath) {
  shared.moveToward = r8MoveToward(safePath);
  shared.enemy = { alive: true, team: 1, pos: new Vec(6, 1, 0) };
  shared.visible = true;
  inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  shared.enemy = null;
  shared.visible = false;
}
// Stale PRESS residue of an eastbound press (m8-simplify has no retreat
// latch to preset; the watch + pressed direction must be inert unless
// the fallback actually drives them).
function r8PresetPress(shared) {
  shared.memory._nvRetreatT = 0.3; // legacy latch residue: must be inert
  shared.memory._nvPressT = 0.49;
  shared.memory._nvDirX = 1; shared.memory._nvDirZ = 0;
  shared.memory._nvAx = 0; shared.memory._nvAz = 0;
}

test('charger-freeze simplify matrix A: sighting entry never reverses along a stale direction (nav zero/nonzero x env)', () => {
  // Entry=sighting chase, state=PRESS residue preset. Invariant: no
  // entry/input combination manufactures a reverse walk (the removed
  // RETREAT did exactly that from the stale pressed direction).
  const envs = {
    openReverse: { safePath: (pt) => pt.x < 0.8, nearWater: () => false },
    wetForward: { safePath: (pt) => pt.x < 0.8, nearWater: (pt) => pt.x > 1.0 },
    blockedAll: { safePath: () => false, nearWater: () => false },
  };
  for (const navName of ['zero', 'east']) {
    for (const [envName, env] of Object.entries(envs)) {
      const shared = sharedRoamParts('charger');
      shared.brain = { mode: 'paint', goal: -1, target: null, path: [{ x: 9, y: 1, z: 0 }], goalTimer: 5, repath: 5, _nearWater: (probe) => env.nearWater(probe.pos), normalIntent: {} };
      r8SeedSight(shared, env.safePath);
      r8PresetPress(shared);
      shared.moveDir = navName === 'zero' ? [0, 0, 0] : [1, 0, 0];
      for (let i = 0; i < 35; i++) {
        const intent = inkVacRoamScenario('charger', 'inkVac', env.safePath, env.nearWater, shared);
        assert.ok(intent.move.x >= -1e-9,
          `${envName}/nav-${navName} tick${i}: never reverse along the stale direction (got ${intent.move.x})`);
        if (navName === 'east' && envName === 'blockedAll' && i === 0) {
          assert.equal(Math.hypot(intent.move.x, intent.move.z), 0,
            `blockedAll/nav-east tick0: inherited watch escalates immediately (got ${intent.move.x},${intent.move.z})`);
          assert.equal(shared.brain.path, null, 'blockedAll/nav-east tick0: escalation drops the path');
        }
      }
    }
  }
});

test('charger-freeze simplify matrix B: enemy re-acquisition moves away, never reversed into the enemy (Devin 4867430654); ordinary entries restored', () => {
  const openReverse = (pt) => pt.x < 0.8;
  // Devin-1 cell, both phases: enemy re-acquired to the east while the
  // captured nav is the combat away-move (west). The old retreat
  // reversed that west input into an eastward walk toward the enemy.
  // Now keepDistance owns the tick and moves away (west).
  for (const phase of ['inhale', 'exhale']) {
    const shared = sharedRoamParts('charger');
    shared.state = { id: 'inkVac', phase, t: phase === 'exhale' ? 1 : 0.2, fireHeld: false };
    shared.moveToward = r8MoveToward(openReverse);
    shared.memory.rangedState = shared.state;
    shared.memory.rangedLife = shared.actor.netLife;
    r8PresetPress(shared);
    shared.moveDir = [-1, 0, 0];
    shared.enemy = { alive: true, team: 1, pos: new Vec(5, 1, 0) };
    shared.visible = true;
    // safePath lets the +1.5m east point pass (Devin's precondition):
    // the old retreat reversed the west combat input into +0.8 east.
    const intent = inkVacRoamScenario('charger', 'inkVac', (pt) => pt.x < 2.0, () => false, shared);
    assert.ok(intent.move.x < -0.1,
      `keepDistance/${phase}: moves away from the re-acquired enemy, never toward it (got ${intent.move.x},${intent.move.z})`);
  }
  // Flicker entry (inhale, enemy just lost east): ordinary chase east.
  {
    const shared = sharedRoamParts('charger');
    r8SeedSight(shared, openReverse);
    r8PresetPress(shared);
    shared.moveDir = [1, 0, 0];
    const intent = inkVacRoamScenario('charger', 'inkVac', openReverse, () => false, shared);
    assert.ok(intent.move.x > 0.1, `flicker: ordinary chase, no stale reverse (got ${intent.move.x},${intent.move.z})`);
  }
  // followNav entry: open forward moves forward (nothing preempts it).
  {
    const shared = sharedRoamParts('charger');
    shared.memory.rangedState = shared.state;
    shared.memory.rangedLife = shared.actor.netLife;
    r8PresetPress(shared);
    shared.moveDir = [1, 0, 0];
    const intent = inkVacRoamScenario('charger', 'inkVac', openReverse, () => false, shared);
    assert.ok(intent.move.x > 0.1, `followNav: forward (got ${intent.move.x})`);
  }
  // Sidestep priority: flank safe, forward rejected -> sidestep wins
  // (there is no reverse phase above it anymore).
  {
    const shared = sharedRoamParts('charger');
    shared.memory.rangedState = shared.state;
    shared.memory.rangedLife = shared.actor.netLife;
    r8PresetPress(shared);
    shared.moveDir = [1, 0, 0];
    const intent = inkVacRoamScenario('charger', 'inkVac',
      (pt) => Math.abs(pt.z) > 0.5 && pt.x < 0.8, () => false, shared);
    assert.ok(Math.abs(intent.move.z) > 0.1 && Math.abs(intent.move.x) < 1e-9,
      `sidestep: flank movement expected (got ${intent.move.x},${intent.move.z})`);
  }
});

test('charger-freeze simplify matrix C: PRESS/FOLLOW invariants, boundaries clear the watch, non-inkVac isolation', () => {
  // FOLLOW: no watch, nav east, open forward -> followNav moves forward
  {
    const shared = sharedRoamParts('charger');
    shared.moveDir = [1, 0, 0];
    const intent = inkVacRoamScenario('charger', 'inkVac', () => true, () => false, shared);
    assert.ok(intent.move.x > 0.1, `FOLLOW: forward expected (got ${intent.move.x})`);
  }
  // PRESS with captured nav zero: nothing to press along; no watch
  // accumulation, no movement, no crash.
  {
    const shared = sharedRoamParts('charger');
    shared.moveDir = [0, 0, 0];
    for (let i = 0; i < 40; i++) {
      const intent = inkVacRoamScenario('charger', 'inkVac', () => false, () => false, shared);
      assert.equal(Math.hypot(intent.move.x, intent.move.z), 0, `PRESS/nav-zero tick${i}: no direction, no movement`);
    }
    assert.ok(!(shared.memory._nvPressT > 0), 'PRESS/nav-zero: watch must not accumulate without a direction');
  }
  // Boundaries with nav zero + sighting entry and a stale near-full
  // press watch: activation change and death clear the watch (the
  // r6fix invariant, migrated from the removed latch field).
  for (const boundary of ['activation', 'death']) {
    const shared = sharedRoamParts('charger');
    r8SeedSight(shared, (pt) => pt.x < 0.8);
    r8PresetPress(shared);
    shared.moveDir = [0, 0, 0];
    if (boundary === 'activation') {
      shared.state = { id: 'inkVac', phase: 'inhale', t: 0.2, fireHeld: false };
    } else {
      shared.actor.alive = false;
      inkVacRoamScenario('charger', 'inkVac', () => true, () => false, shared);
      shared.actor.alive = true;
      shared.actor.netLife = 1;
    }
    inkVacRoamScenario('charger', 'inkVac', (pt) => pt.x < 0.8, () => false, shared);
    assert.equal(shared.memory._nvPressT || 0, 0, `${boundary}/nav-zero: press watch cleared at boundary`);
  }
  // Non-inkVac isolation: crabTank ignores any _nv residue entirely.
  {
    const shared = sharedRoamParts('s3-shooter-precision');
    shared.memory._nvPressT = 0.49;
    shared.moveDir = [0, 0, 0];
    const intent = inkVacRoamScenario('s3-shooter-precision', 'crabTank', () => false, () => false, shared);
    assert.equal(Math.hypot(intent.move.x, intent.move.z), 0, 'crabTank: _nv state must not engage');
  }
});

// --- ext7b (Devin 4867674806): ranked Ink Vac water-edge loop ---
// In ranked, steerRanked replans deterministically: after the Ink Vac
// handler stops and drops the path at a water edge (forward wet, both
// dry flanks rejected), the next steerRanked replan returns the same
// first segment (new array, same nodes), so the bot never departs even
// though a detour exists. Fix (no upstream nav/bots.js change): the
// drop records the rejected segment on the brain (_nvBlocked); when
// the replan returns that segment as the first hop, steerRanked calls
// G.nav.path directly with the existing 1-argument acceptEdge filter
// excluding edges into the rejected node, so the detour is chosen.
// This drives the production wrapper (installRankedBots), the real
// NavGraph A*, and the real Ink Vac handler per tick.
class Ext7Brain {
  constructor(actor, nav) {
    this.a = actor; this.nav = nav;
    this.path = null; this.pi = 0; this.repath = 0; this.jumpCd = 0;
    this.mode = 'paint'; this.noProg = 0; this.target = null; this.seeTimer = 0;
  }
  _nearestNodeId(pos) {
    let best = -1, bd = Infinity;
    this.nav.nodes.forEach((n, i) => { const d = (n.x - pos.x) ** 2 + (n.z - pos.z) ** 2; if (d < bd) { bd = d; best = i; } });
    return best;
  }
  _pathTo(target, maxUp) {
    // Mirrors BotBrain._pathTo (bots.js) with its production 2-argument
    // call: resolve start/goal nodes, run the real NavGraph A*.
    const s = this._nearestNodeId(this.a.pos), g = this._nearestNodeId(target);
    if (s < 0 || g < 0) { this.path = null; return false; }
    const p = this.nav.path(s, g, this.a.team);
    if (!p) { this.path = null; return false; }
    this.path = p; this.pi = Math.min(1, p.length - 1); this.repath = 0.7; this.noProg = 0;
    return true;
  }
  _steer() {
    const v = new Vec(0, 0, 0);
    if (!this.path || this.pi >= this.path.length) return v;
    const n = this.nav.nodes[this.path[this.pi]];
    const dx = n.x - this.a.pos.x, dz = n.z - this.a.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.3) { if (this.pi < this.path.length - 1) { this.pi++; return this._steer(); } return v; }
    return v.set(dx / d, 0, dz / d);
  }
  _tail(dt, move) { this.a.intent.move.copy(move); }
  update(dt) {
    this.a.intent.fire = false;
    const mv = this._steer();
    this.a.intent.move.copy(mv);
    if (this._makeCtx) driveRangedSpecial(this._makeCtx());
    this._tail(dt, mv);
    return 'native';
  }
}

// nav.js cannot be imported directly in plain node (it pulls 'three' and
// the native-stage engine). Evaluate the REAL source with only those leaf
// imports stubbed; the A* under test (path/_pathUncached) is production code.
async function loadExt7NavGraph() {
  const src = readFileSync(new URL('../../../inkwave-public/src/game/nav.js', import.meta.url), 'utf8');
  const stub = body => 'data:text/javascript;base64,' + Buffer.from(body).toString('base64');
  const patched = src
    .replaceAll(`'../core/buildSlices.js'`, `'${stub('export async function runBuildSlices(){}')}'`)
    .replaceAll(`'../../patches/native-stages/runtime/engine.mjs'`, `'${stub('export function buildNativeNav(){} export async function buildNativeNavAsync(){}')}'`)
    .replaceAll(`'three'`, `'${stub('export class Vector3{constructor(x=0,y=0,z=0){this.set(x,y,z)}set(x,y,z){this.x=x;this.y=y;this.z=z;return this}}')}'`)
    .replaceAll(`'../config.js'`, `'${stub('export const PLAYER={radius:0.4,jumpVel:8.4,gravity:25};')}'`);
  return (await import(`data:text/javascript;base64,${Buffer.from(patched).toString('base64')}`)).NavGraph;
}

test('ext7b: ranked Ink Vac at a water edge departs via the detour after dropping the wet segment', async () => {
  const NavGraph = await loadExt7NavGraph();
  const nodes = [
    { x: 0, y: 0, z: 0, zone: -1, nb: [] },
    { x: 3, y: 0, z: 0, zone: -1, nb: [] },
    { x: 6, y: 0, z: 0, zone: -1, nb: [] },
    { x: 9, y: 0, z: 0, zone: -1, nb: [] },
    { x: 0, y: 0, z: 5, zone: -1, nb: [] },
    { x: 6, y: 0, z: 5, zone: -1, nb: [] },
  ];
  const link = (A, B) => {
    const a = nodes[A], b = nodes[B], c = Math.hypot(a.x - b.x, a.z - b.z);
    a.nb.push({ to: B, cost: c, type: 'walk' }); b.nb.push({ to: A, cost: c, type: 'walk' });
  };
  link(0, 1); link(1, 2); link(2, 3); link(0, 4); link(4, 5); link(5, 3);
  const nav = Object.create(NavGraph.prototype);
  nav.nodes = nodes;
  // steerRanked's detour branch resolves nodes via G.nav.nearest; the
  // hand-built graph above has no grid cells, so attach a brute-force
  // nearest (same metric as _nearestNodeId) for this test graph.
  nav.nearest = pos => {
    let best = -1, bd = Infinity;
    nodes.forEach((n, i) => { const d = (n.x - pos.x) ** 2 + (n.z - pos.z) ** 2; if (d < bd) { bd = d; best = i; } });
    return best;
  };
  const actor = {
    team: 0, slot: 1, nid: null, alive: true, grounded: true, remote: false,
    superJumpState: false, form: 'human', groundTeam: 0, ink: 100, yaw: 0, aimYaw: 0, aimPitch: 0,
    vel: new Vec(0, 0, 0), pos: new Vec(0, 0, 0), aimPoint: new Vec(0, 0, 0), netLife: 0,
    weapon: { id: 'charger', kind: 'charger', weight: 'middle' }, specialReady: () => true, _resolve: () => {},
  };
  actor.intent = { move: new Vec(0, 0, 0), fire: false, sub: false, jump: false, squid: false, special: false, throw: false, booyah: false };
  const engine = {
    mode: 'zones',
    frame: { actors: [{ id: '0:1', team: 0, pos: [0, 0, 0], alive: true, grounded: true, remote: false, weight: 'middle' }], inputs: {} },
    stage: { tower: { halfSize: 1.4 } },
    rule: { botGoal: () => ({ pos: [9, 0, 0], action: 'paint' }) },
  };
  const match = { ranked: engine, playing: () => true };
  const G = { match, nav };
  class LocalExt7Brain extends Ext7Brain {}
  installRankedBots({ G, BotBrain: LocalExt7Brain, PLAYER: { jumpVel: 8.4, gravity: 25 } });
  const brain = new LocalExt7Brain(actor, nav);
  const memory = {};
  const state = { id: 'inkVac', phase: 'inhale', t: 0.2, fireHeld: false };
  memory.rangedState = state; memory.rangedLife = actor.netLife;
  const level = {}, physics = {};
  // East shore: forward probes into the pond are unsafe, dry flanks fail
  // the water check, the north detour direction is followNav-safe.
  const safePath = pt => !(pt.x > 0.4 && Math.abs(pt.z) < 1.0);
  brain._nearWater = probe => {
    const p = probe.pos;
    return (p.x > 0.4 && Math.abs(p.z) < 2.2) || (Math.abs(p.x) < 0.6 && Math.abs(p.z) >= 0.6 && Math.abs(p.z) <= 1.8);
  };
  const firstHops = [];
  let tick = 0;
  brain._makeCtx = () => ({
    actor, intent: actor.intent, dt: 1 / 60, special: 'inkVac', state, memory,
    enemy: null, visible: false, distance: Infinity, height: Infinity,
    world: { time: tick / 60, level, physics }, move: actor.intent.move,
    safePath, aimAt: () => {}, isAimed: () => false, moveToward: () => false, brain,
  });
  for (; tick < 90; tick++) {
    state.t += 1 / 60;
    brain.update(1 / 60);
    const mv = actor.intent.move;
    actor.pos.x += mv.x * 3.0 / 60;
    actor.pos.z += mv.z * 3.0 / 60;
    if (actor.pos.x > 1.0 && Math.abs(actor.pos.z) < 2.2) actor.pos.x = 1.0; // shore physics: pond blocks eastward walk
    firstHops.push(brain.path && brain.path.length > 1 ? brain.path[1] : -1);
  }
  const firstDetour = firstHops.findIndex(h => h === 4);
  assert.ok(firstHops.slice(0, 3).includes(1), `east route must be chosen first (hops=${firstHops.slice(0, 6).join(',')})`);
  assert.ok(firstDetour >= 0, `ranked replan must switch to the detour after the wet-segment drop (hops=${firstHops.join(',')})`);
  assert.ok(firstHops.slice(firstDetour).every(h => h === 4 || h === 5 || h === 3 || h === -1), 'detour ticks must not fall back to the east first hop');
  assert.ok(actor.pos.z > 1.5, `bot must depart along the detour (pos=${actor.pos.x.toFixed(2)},${actor.pos.z.toFixed(2)})`);
});

test('ext7b (cubic 2095): a replan from the next detour node still avoids the rejected segment further along', async () => {
  const NavGraph = await loadExt7NavGraph();
  const nodes = [
    { x: 0, y: 0, z: 0, zone: -1, nb: [] },
    { x: 3, y: 0, z: 0, zone: -1, nb: [] },
    { x: 6, y: 0, z: 0, zone: -1, nb: [] },
    { x: 9, y: 0, z: 0, zone: -1, nb: [] },
    { x: 0, y: 0, z: 5, zone: -1, nb: [] },
    // Far detour: from node 4 the shortest route runs back 4->0->1 (wet).
    { x: 6, y: 0, z: 12, zone: -1, nb: [] },
  ];
  const link = (A, B) => {
    const a = nodes[A], b = nodes[B], c = Math.hypot(a.x - b.x, a.z - b.z);
    a.nb.push({ to: B, cost: c, type: 'walk' }); b.nb.push({ to: A, cost: c, type: 'walk' });
  };
  link(0, 1); link(1, 2); link(2, 3); link(0, 4); link(4, 5); link(5, 3);
  const nav = Object.create(NavGraph.prototype);
  nav.nodes = nodes;
  // steerRanked's detour branch resolves nodes via G.nav.nearest; the
  // hand-built graph above has no grid cells, so attach a brute-force
  // nearest (same metric as _nearestNodeId) for this test graph.
  nav.nearest = pos => {
    let best = -1, bd = Infinity;
    nodes.forEach((n, i) => { const d = (n.x - pos.x) ** 2 + (n.z - pos.z) ** 2; if (d < bd) { bd = d; best = i; } });
    return best;
  };
  const actor = {
    team: 0, slot: 1, nid: null, alive: true, grounded: true, remote: false,
    superJumpState: false, form: 'human', groundTeam: 0, ink: 100, yaw: 0, aimYaw: 0, aimPitch: 0,
    vel: new Vec(0, 0, 0), pos: new Vec(0, 0, 0), aimPoint: new Vec(0, 0, 0), netLife: 0,
    weapon: { id: 'charger', kind: 'charger', weight: 'middle' }, specialReady: () => true, _resolve: () => {},
  };
  actor.intent = { move: new Vec(0, 0, 0), fire: false, sub: false, jump: false, squid: false, special: false, throw: false, booyah: false };
  const engine = {
    mode: 'zones',
    frame: { actors: [{ id: '0:1', team: 0, pos: [0, 0, 0], alive: true, grounded: true, remote: false, weight: 'middle' }], inputs: {} },
    stage: { tower: { halfSize: 1.4 } },
    rule: { botGoal: () => ({ pos: [9, 0, 0], action: 'paint' }) },
  };
  const match = { ranked: engine, playing: () => true };
  const G = { match, nav };
  class LocalExt7cBrain extends Ext7Brain {}
  installRankedBots({ G, BotBrain: LocalExt7cBrain, PLAYER: { jumpVel: 8.4, gravity: 25 } });
  const brain = new LocalExt7cBrain(actor, nav);
  const memory = {};
  const state = { id: 'inkVac', phase: 'inhale', t: 0.2, fireHeld: false };
  memory.rangedState = state; memory.rangedLife = actor.netLife;
  const level = {}, physics = {};
  // East shore: forward probes into the pond are unsafe, dry flanks fail
  // the water check, the north detour direction is followNav-safe.
  const safePath = pt => !(pt.x > 0.4 && Math.abs(pt.z) < 1.0);
  brain._nearWater = probe => {
    const p = probe.pos;
    return (p.x > 0.4 && Math.abs(p.z) < 2.2) || (Math.abs(p.x) < 0.6 && Math.abs(p.z) >= 0.6 && Math.abs(p.z) <= 1.8);
  };
  const firstHops = [];
  let tick = 0;
  brain._makeCtx = () => ({
    actor, intent: actor.intent, dt: 1 / 60, special: 'inkVac', state, memory,
    enemy: null, visible: false, distance: Infinity, height: Infinity,
    world: { time: tick / 60, level, physics }, move: actor.intent.move,
    safePath, aimAt: () => {}, isAimed: () => false, moveToward: () => false, brain,
  });
  for (; tick < 150; tick++) {
    state.t += 1 / 60;
    brain.update(1 / 60);
    const mv = actor.intent.move;
    actor.pos.x += mv.x * 3.0 / 60;
    actor.pos.z += mv.z * 3.0 / 60;
    if (actor.pos.x > 1.0 && Math.abs(actor.pos.z) < 2.2) actor.pos.x = 1.0; // shore physics: pond blocks eastward walk
    firstHops.push(brain.path && brain.path.length > 1 ? brain.path[1] : -1);
  }
  const firstDetour = firstHops.findIndex(h => h === 4);
  assert.ok(firstHops.slice(0, 3).includes(1), `east route must be chosen first (hops=${firstHops.slice(0, 6).join(',')})`);
  assert.ok(firstDetour >= 0, `ranked replan must switch to the detour after the wet-segment drop (hops=${firstHops.join(',')})`);
  assert.ok(firstHops.slice(firstDetour).every(h => h === 4 || h === 5 || h === 3 || h === -1),
    `a replan from node 4 must not route back over the rejected 0->1 segment (hops=${firstHops.slice(firstDetour).join(',')})`);
  assert.ok(actor.pos.z > 3, `bot must keep walking the detour past node 0's radius (pos=${actor.pos.x.toFixed(2)},${actor.pos.z.toFixed(2)})`);
});

// --- ext10 (CodeRabbit 4870005046 / 4870005052) ---
// 5046: the ext7b detour filter excluded EVERY edge into the rejected
// node (`e.to !== badNode`). If the only safe route re-enters that node
// from another predecessor (0->1 wet, 0->N->1->G safe), the detour
// search returned null and the route was cleared -- the bot could not
// depart past a goal reachable only via the rejected node. Only the
// rejected DIRECTED segment (from->to) may be excluded. Nav edges have
// no `from` field ({to,cost,type}), so the segment is identified by
// the edge objects in nodes[from].nb.
// 5052: the blocked-segment TTL was decremented only inside the
// needPath planning block. After a failed detour the retry delay
// (0.35s) meant each attempt subtracted just one tick of dt, so the
// exclusion outlived its 2.5s TTL many times over. The TTL must
// advance on every steerRanked tick.
test('ext10 CR4870005046: detour may re-enter the rejected node from another predecessor', async () => {
  const NavGraph = await loadExt7NavGraph();
  const nodes = [
    { x: 0, y: 0, z: 0, zone: -1, nb: [] },
    { x: 3, y: 0, z: 0, zone: -1, nb: [] },
    { x: 6, y: 0, z: 0, zone: -1, nb: [] },
    { x: 0, y: 0, z: 5, zone: -1, nb: [] },
  ];
  const link = (A, B) => {
    const a = nodes[A], b = nodes[B], c = Math.hypot(a.x - b.x, a.z - b.z);
    a.nb.push({ to: B, cost: c, type: 'walk' }); b.nb.push({ to: A, cost: c, type: 'walk' });
  };
  // 0->1 is the wet segment Ink Vac drops; the only route to goal 2 is
  // 0->3->1->2, which re-enters node 1 via node 3.
  link(0, 1); link(1, 2); link(0, 3); link(3, 1);
  const nav = Object.create(NavGraph.prototype);
  nav.nodes = nodes;
  nav.nearest = pos => {
    let best = -1, bd = Infinity;
    nodes.forEach((n, i) => { const d = (n.x - pos.x) ** 2 + (n.z - pos.z) ** 2; if (d < bd) { bd = d; best = i; } });
    return best;
  };
  const actor = {
    team: 0, slot: 1, nid: null, alive: true, grounded: true, remote: false,
    superJumpState: false, form: 'human', groundTeam: 0, ink: 100, yaw: 0, aimYaw: 0, aimPitch: 0,
    vel: new Vec(0, 0, 0), pos: new Vec(0, 0, 0), aimPoint: new Vec(0, 0, 0), netLife: 0,
    weapon: { id: 'charger', kind: 'charger', weight: 'middle' }, specialReady: () => true, _resolve: () => {},
  };
  actor.intent = { move: new Vec(0, 0, 0), fire: false, sub: false, jump: false, squid: false, special: false, throw: false, booyah: false };
  const engine = {
    mode: 'zones',
    frame: { actors: [{ id: '0:1', team: 0, pos: [0, 0, 0], alive: true, grounded: true, remote: false, weight: 'middle' }], inputs: {} },
    stage: { tower: { halfSize: 1.4 } },
    rule: { botGoal: () => ({ pos: [6, 0, 0], action: 'paint' }) },
  };
  const match = { ranked: engine, playing: () => true };
  const G = { match, nav };
  class LocalExt10Brain extends Ext7Brain {}
  installRankedBots({ G, BotBrain: LocalExt10Brain, PLAYER: { jumpVel: 8.4, gravity: 25 } });
  const brain = new LocalExt10Brain(actor, nav);
  const memory = {};
  const state = { id: 'inkVac', phase: 'inhale', t: 0.2, fireHeld: false };
  memory.rangedState = state; memory.rangedLife = actor.netLife;
  const level = {}, physics = {};
  const safePath = pt => !(pt.x > 0.4 && Math.abs(pt.z) < 1.0);
  brain._nearWater = probe => {
    const p = probe.pos;
    return (p.x > 0.4 && Math.abs(p.z) < 2.2) || (Math.abs(p.x) < 0.6 && Math.abs(p.z) >= 0.6 && Math.abs(p.z) <= 1.8);
  };
  const firstHops = [];
  let tick = 0;
  brain._makeCtx = () => ({
    actor, intent: actor.intent, dt: 1 / 60, special: 'inkVac', state, memory,
    enemy: null, visible: false, distance: Infinity, height: Infinity,
    world: { time: tick / 60, level, physics }, move: actor.intent.move,
    safePath, aimAt: () => {}, isAimed: () => false, moveToward: () => false, brain,
  });
  for (; tick < 150; tick++) {
    state.t += 1 / 60;
    brain.update(1 / 60);
    const mv = actor.intent.move;
    actor.pos.x += mv.x * 3.0 / 60;
    actor.pos.z += mv.z * 3.0 / 60;
    if (actor.pos.x > 1.0 && Math.abs(actor.pos.z) < 2.2) actor.pos.x = 1.0; // shore physics: pond blocks eastward walk
    firstHops.push(brain.path && brain.path.length > 1 ? brain.path[1] : -1);
  }
  const firstDetour = firstHops.findIndex(h => h === 3);
  assert.ok(firstHops.slice(0, 3).includes(1), `east route must be chosen first (hops=${firstHops.slice(0, 6).join(',')})`);
  assert.ok(firstDetour >= 0, `detour re-entering node 1 via node 3 must be found (hops=${firstHops.join(',')})`);
  assert.ok(actor.pos.z > 1.5, `bot must depart via the re-entry detour (pos=${actor.pos.x.toFixed(2)},${actor.pos.z.toFixed(2)})`);
});

test('ext10 CR4870005052: blocked-segment TTL advances on ticks without replanning', async () => {
  const NavGraph = await loadExt7NavGraph();
  const nodes = [
    { x: 0, y: 0, z: 0, zone: -1, nb: [] },
    { x: 3, y: 0, z: 0, zone: -1, nb: [] },
    { x: 6, y: 0, z: 0, zone: -1, nb: [] },
  ];
  const link = (A, B) => {
    const a = nodes[A], b = nodes[B], c = Math.hypot(a.x - b.x, a.z - b.z);
    a.nb.push({ to: B, cost: c, type: 'walk' }); b.nb.push({ to: A, cost: c, type: 'walk' });
  };
  link(0, 1); link(1, 2);
  const nav = Object.create(NavGraph.prototype);
  nav.nodes = nodes;
  nav.nearest = pos => {
    let best = -1, bd = Infinity;
    nodes.forEach((n, i) => { const d = (n.x - pos.x) ** 2 + (n.z - pos.z) ** 2; if (d < bd) { bd = d; best = i; } });
    return best;
  };
  const actor = {
    team: 0, slot: 1, nid: null, alive: true, grounded: true, remote: false,
    superJumpState: false, form: 'human', groundTeam: 0, ink: 100, yaw: 0, aimYaw: 0, aimPitch: 0,
    vel: new Vec(0, 0, 0), pos: new Vec(0, 0, 0), aimPoint: new Vec(0, 0, 0), netLife: 0,
    weapon: { id: 'charger', kind: 'charger', weight: 'middle' }, specialReady: () => true, _resolve: () => {},
  };
  actor.intent = { move: new Vec(0, 0, 0), fire: false, sub: false, jump: false, squid: false, special: false, throw: false, booyah: false };
  const engine = {
    mode: 'zones',
    frame: { actors: [{ id: '0:1', team: 0, pos: [0, 0, 0], alive: true, grounded: true, remote: false, weight: 'middle' }], inputs: {} },
    stage: { tower: { halfSize: 1.4 } },
    rule: { botGoal: () => ({ pos: [6, 0, 0], action: 'paint' }) },
  };
  const match = { ranked: engine, playing: () => true };
  const G = { match, nav };
  class LocalExt10BrainB extends Ext7Brain {}
  installRankedBots({ G, BotBrain: LocalExt10BrainB, PLAYER: { jumpVel: 8.4, gravity: 25 } });
  const brain = new LocalExt10BrainB(actor, nav);
  brain.update(1 / 60); // plan once so goal/path refs are installed
  assert.ok(Array.isArray(brain.path) && brain.path.length > 1, 'setup: route planned');
  // Recorded block exactly as nvInvalidatePath writes it, at the actor.
  brain._nvBlocked = { from: 0, to: 1, x: 0, z: 0, ttl: 2.5 };
  brain.repath = 999; // no replanning: needPath stays false for the whole run
  for (let i = 0; i < 100; i++) brain.update(1 / 60);
  assert.ok(brain._nvBlocked, 'block must still be alive inside its 2.5s TTL');
  for (let i = 0; i < 100; i++) brain.update(1 / 60);
  assert.strictEqual(brain._nvBlocked, null, 'TTL must expire with elapsed ticks even when needPath never fires');
});

// --- ext8 (CodeRabbit 4868235938 / 4868235945) ---
test('charger-freeze ext8 CR4868235938: heading turn on the same path array resets the press watch', () => {
  // Steering can turn >45deg WITHOUT replacing brain.path: bots.js
  // _steer advances brain.pi past the corner waypoint, so the captured
  // nav heading flips east -> north on the identical path array.
  // nvNewPath early-returned on path identity, so the inherited east
  // press time (~0.49s) crossed the 0.5s threshold on the first
  // northbound tick and dropped the path untried. The >45deg turn must
  // reset the watch independently of path identity (path identity still
  // governs re-arming the drop; ext6 covers the new-path-array case).
  const shared = sharedRoamParts('s3-roller-wide');
  const eastPath = [{ x: 9, y: 1, z: 0 }];
  shared.brain = { mode: 'paint', goal: -1, target: null, path: eastPath, goalTimer: 5, repath: 5, _nearWater: () => false, normalIntent: {} };
  shared.moveDir = [1, 0, 0];
  for (let i = 0; i < 29; i++) {
    const intent = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => false, shared);
    assert.ok(Math.abs(intent.move.x - 0.8) < 1e-9, `tick ${i}: east wall pressed (got ${intent.move.x},${intent.move.z})`);
  }
  assert.ok(shared.memory._nvPressT > 0.4 && shared.memory._nvPressT < 0.5,
    `setup: east no-progress watch nearly full (got ${shared.memory._nvPressT})`);
  // Same array, heading turns north (waypoint advance, no replan).
  shared.moveDir = [0, 0, 1];
  const firstNorth = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => false, shared);
  assert.ok(Math.abs(firstNorth.move.z - 0.8) < 1e-9 && Math.abs(firstNorth.move.x) < 1e-9,
    `same-path turn must press afresh, not escalate on inherited time (got ${firstNorth.move.x},${firstNorth.move.z})`);
  assert.equal(shared.brain.path, eastPath, 'same-path northbound route must not be dropped on its first tick');
  let droppedAt = -1;
  for (let i = 1; i < 45; i++) {
    const intent = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => false, shared);
    if (Math.hypot(intent.move.x, intent.move.z) === 0 && shared.brain.path === null) { droppedAt = i; break; }
  }
  assert.ok(droppedAt >= 28, `northbound press drops only after its own window (droppedAt=${droppedAt})`);
});

test('charger-freeze ext8 CR4868235945: unsupported forward segment (gap before the probe) stops and drops instead of pressing', () => {
  // Production-faithful water model: brain._nearWater samples 8 points
  // on a ring of radius r around the probe (bots.js); _dryLine samples
  // _wet every 0.45m along a segment. A gap x in [0.5,1.1], |z| < 0.5
  // sits between the actor (origin) and the 1.5m forward probe: the
  // 1.5m ring around the probe misses it entirely, so the old
  // forwardWet check passed and the fallback pressed forward into the
  // gap. Supported ground that only fails the stricter safePath seam
  // checks must still press (positive control below).
  const wetAt = (x, z) => x >= 0.5 && x <= 1.1 && Math.abs(z) < 0.5;
  const ringNearWater = (probe, r = 1.5) => {
    const p = probe.pos || probe;
    for (let k = 0; k < 8; k++) {
      const t = (k / 8) * Math.PI * 2;
      if (wetAt(p.x + Math.cos(t) * r, p.z + Math.sin(t) * r)) return true;
    }
    return false;
  };
  const dryLine = (x0, y0, z0, x1, z1) => {
    const d = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(d / 0.45);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      if (wetAt(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t)) return false;
    }
    return true;
  };
  const shared = sharedRoamParts('s3-roller-wide');
  shared.brain = { mode: 'paint', goal: -1, target: null, path: [{ x: 9, y: 1, z: 0 }], goalTimer: 5, repath: 5, _nearWater: ringNearWater, _dryLine: dryLine, normalIntent: {} };
  shared.moveDir = [1, 0, 0];
  assert.equal(ringNearWater({ pos: { x: 1.5, y: 1, z: 0 } }, 1.5), false,
    'setup: the 1.5m ring around the forward probe misses the gap (old check)');
  assert.equal(dryLine(0, 1, 0, 1.5, 0), false,
    'setup: the segment itself crosses the gap');
  const intent = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, null, shared);
  assert.equal(Math.hypot(intent.move.x, intent.move.z), 0,
    `gap ahead must stop, not press forward (got ${intent.move.x},${intent.move.z})`);
  assert.equal(shared.brain.path, null, 'unsupported forward segment must drop the path for a replan');
  assert.equal(shared.memory._nvPressT, 0, 'wet branch must not leave press time behind');

  // Positive control: fully supported ground, safePath seam rejects ->
  // the press must remain available.
  const shared2 = sharedRoamParts('s3-roller-wide');
  shared2.brain = { mode: 'paint', goal: -1, target: null, path: [{ x: 9, y: 1, z: 0 }], goalTimer: 5, repath: 5, _nearWater: () => false, _dryLine: () => true, normalIntent: {} };
  shared2.moveDir = [1, 0, 0];
  const pressIntent = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, null, shared2);
  assert.ok(Math.abs(pressIntent.move.x - 0.8) < 1e-9 && Math.abs(pressIntent.move.z) < 1e-9,
    `supported seam must still press (got ${pressIntent.move.x},${pressIntent.move.z})`);
});
