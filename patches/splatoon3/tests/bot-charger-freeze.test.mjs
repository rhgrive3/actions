import test from 'node:test';
import assert from 'node:assert/strict';
import { driveRangedSpecial } from '../runtime/bot-special-ranged.mjs';
import { strafe } from '../runtime/bot-special-movement.mjs';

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

test('charger-freeze ext G3: wall-press with verified retreat route retreats instead', () => {
  // Forward/flanks rejected and dry, but the reverse point passes
  // safePath. After confirmed no progress the bot must take the verified
  // retreat (route change) rather than pressing the wall indefinitely.
  const shared = sharedRoamParts('charger');
  const safePath = (pt) => pt.x < -0.1;
  // Strict cycle shape (f477655d1 had loosened this to "a retreat occurs
  // sometime in the window", which also passes a hypothetical tick-0
  // retreat with no preceding press): press first for the whole >=0.5s
  // no-progress window, retreat exactly once at the escalation tick,
  // then the watch resets and pressing resumes. Both "never retreats"
  // and "retreats without pressing" fail here.
  const moves = [];
  for (let i = 0; i < 70; i++) {
    const intent = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
    moves.push([intent.move.x, intent.move.z]);
  }
  const retreatIdx = moves.findIndex(([x]) => x < -0.1);
  assert.equal(retreatIdx, 30, // 31st press tick: 30*(1/60) accumulated in FP stays <0.5, tick 30 crosses it
    `retreat must follow the full 0.5s press window (first retreat at tick ${retreatIdx})`);
  for (let i = 0; i < retreatIdx; i++) {
    assert.ok(Math.abs(moves[i][0] - 0.8) < 1e-9 && Math.abs(moves[i][1]) < 1e-9,
      `tick ${i}: wall must be pressed before escalation (got ${moves[i]})`);
  }
  // ext2 (Devin 4858636890): the retreat is sustained (~0.4s latch), not a
  // single tick after which pressing resumes and the cycle repeats with
  // no route change. Run length is ~0.4s of ticks (24-26 at dt=1/60; the
  // arming tick itself retreats, then decrements run to <=0, FP edge).
  let runLen = 0;
  while (retreatIdx + runLen < moves.length && moves[retreatIdx + runLen][0] < -0.1) runLen++;
  assert.ok(runLen >= 24 && runLen <= 26,
    `retreat must be sustained, not 1 tick (run length ${runLen})`);
  for (let i = retreatIdx; i < retreatIdx + runLen; i++) {
    assert.ok(Math.abs(moves[i][0] + 0.8) < 1e-9 && Math.abs(moves[i][1]) < 1e-9,
      `tick ${i}: sustained retreat must oppose navigation (got ${moves[i]})`);
  }
  for (let i = retreatIdx + runLen; i < moves.length; i++) {
    assert.ok(Math.abs(moves[i][0] - 0.8) < 1e-9,
      `tick ${i}: pressing must resume only after the retreat latch expires (got ${moves[i]})`);
  }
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

test('charger-freeze ext2: wet trapped stop keeps brain path (water stop maintained)', () => {
  // Same trapped geometry but the surroundings are wet: standing still is
  // the safety behaviour and must not hand over to a replan that would
  // walk the bot toward water.
  const shared = sharedRoamParts('s3-roller-wide');
  const presetPath = [{ x: 9, y: 1, z: 0 }];
  shared.brain = { mode: 'paint', goal: -1, target: null, path: presetPath, goalTimer: 5, repath: 5, _nearWater: () => true, normalIntent: {} };
  let last = null;
  for (let i = 0; i < 40; i++) {
    last = inkVacRoamScenario('s3-roller-wide', 'inkVac', () => false, () => true, shared);
  }
  assert.equal(Math.hypot(last.move.x, last.move.z), 0, 'wet trapped bot stands still');
  assert.equal(shared.brain.path, presetPath, 'wet stop must not invalidate the path');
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

test('charger-freeze ext4: retreat latch is not preempted by followNav short probe (CodeRabbit 4861472372)', () => {
  // Corridor along +x: forward probes pass only once the actor has
  // retreated far enough that the +0.75m probe lands before the wall
  // face (x<0.4); flank probes (perpendicular, |z|>=0.75) always fail.
  // The actor actually moves while retreating (engine applies the move;
  // the wall blocks forward progress). Without latch priority in roam(),
  // followNav() succeeds mid-retreat via the short probe and commands
  // forward movement long before the 0.4s latch expires.
  const shared = sharedRoamParts('charger');
  const safePath = (pt) => Math.abs(pt.z) < 0.5 && pt.x < 0.4;
  const moves = [];
  for (let i = 0; i < 70; i++) {
    const intent = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
    moves.push([intent.move.x, intent.move.z]);
    if (intent.move.x < 0) shared.actor.pos.x += intent.move.x * 0.1;
  }
  for (let i = 0; i < 30; i++) {
    assert.ok(Math.abs(moves[i][0] - 0.8) < 1e-9,
      `tick ${i}: wall pressed before escalation (got ${moves[i]})`);
  }
  for (let i = 30; i < 54; i++) {
    assert.ok(moves[i][0] < -0.1 && Math.abs(moves[i][1]) < 1e-9,
      `tick ${i}: retreat latch must not be preempted by followNav (got ${moves[i]})`);
  }
});

test('charger-freeze r6fix M-1: retreat latch does not survive the activation boundary', () => {
  // Review p4-R6-m6 M-1: resetActivationMemory fires when the state
  // identity changes (new activation) but left _nvRetreatT/_nvPressT/
  // _nvAx/_nvAz/_nvPathRef/_nvPathDropped untouched, so the ext2 latch
  // from the previous activation made the first tick of the next one
  // retreat (move.x=-0.8) instead of pressing/navigation (move.x=+0.8).
  const shared = sharedRoamParts('charger');
  const safePath = (pt) => pt.x < -0.1;
  let last = null;
  for (let i = 0; i < 31; i++) {
    last = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  }
  assert.ok(last.move.x < -0.1, 'setup: escalation retreat at tick 30');
  assert.ok((shared.memory._nvRetreatT || 0) > 0, 'setup: retreat latch armed');
  // New activation: production supplies a fresh specialActive-style state
  // object while the same per-actor memory is handed to the driver.
  shared.state = { id: 'inkVac', phase: 'inhale', t: 0.2, fireHeld: false };
  const first = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  assert.ok(Math.abs(first.move.x - 0.8) < 1e-9 && Math.abs(first.move.z) < 1e-9,
    `new activation must start clean, not inherit the old retreat (got ${first.move.x},${first.move.z})`);
  assert.equal(shared.memory._nvRetreatT || 0, 0, 'retreat latch cleared at the activation boundary');
});

test('charger-freeze r6fix M-1: retreat latch does not survive death', () => {
  // Same leftover through the death/life-change resets: die while the
  // latch is armed, respawn (netLife increments), first tick must press.
  const shared = sharedRoamParts('charger');
  const safePath = (pt) => pt.x < -0.1;
  let last = null;
  for (let i = 0; i < 31; i++) {
    last = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  }
  assert.ok(last.move.x < -0.1, 'setup: escalation retreat at tick 30');
  assert.ok((shared.memory._nvRetreatT || 0) > 0, 'setup: retreat latch armed');
  shared.actor.alive = false;
  inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  shared.actor.alive = true;
  shared.actor.netLife = 1;
  const first = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  assert.ok(Math.abs(first.move.x - 0.8) < 1e-9 && Math.abs(first.move.z) < 1e-9,
    `respawn first tick must press, not inherit the pre-death retreat (got ${first.move.x},${first.move.z})`);
  assert.equal(shared.memory._nvRetreatT || 0, 0, 'retreat latch cleared on death/life change');
});

test('charger-freeze r6fix Low-1: replanned path also drops the active retreat latch', () => {
  // Review p4-R6-m6 Low-1 (same lifecycle leak, route side): the ext3
  // path-identity reset zeroed _nvPressT/_nvPathDropped for a brand-new
  // path but left _nvRetreatT armed, so mid-latch replans kept retreating
  // along the NEW path's reverse for the remaining latch instead of
  // pressing along the new route.
  const shared = sharedRoamParts('charger');
  const path1 = [{ x: 9, y: 1, z: 0 }];
  shared.brain = { mode: 'paint', goal: -1, target: null, path: path1, goalTimer: 5, repath: 5, _nearWater: () => false, normalIntent: {} };
  const safePath = (pt) => pt.x < -0.1;
  let last = null;
  for (let i = 0; i < 31; i++) {
    last = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  }
  assert.ok(last.move.x < -0.1, 'setup: escalation retreat at tick 30');
  assert.ok((shared.memory._nvRetreatT || 0) > 0, 'setup: retreat latch armed');
  assert.equal(shared.brain.path, path1, 'setup: original path still current');
  // Brain replans mid-latch: brand-new path array (like _pathTo).
  shared.brain.path = [{ x: 9, y: 1, z: 0 }];
  const first = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
  assert.ok(Math.abs(first.move.x - 0.8) < 1e-9 && Math.abs(first.move.z) < 1e-9,
    `new path must press, not keep retreating on the old latch (got ${first.move.x},${first.move.z})`);
  assert.equal(shared.memory._nvRetreatT || 0, 0, 'retreat latch cleared by the path-identity reset');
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

test('charger-freeze ext5 HeyDeer4866361820: sighting chase does not preempt the retreat latch', () => {
  // Seed a last-sighting at (6,1,0) with one visible tick, then lose the
  // enemy. roam()'s moveToward chase used to run before the ext4 latch
  // check; once the 0.65m probe starts passing mid-retreat it commanded
  // forward movement and froze the latch clock.
  const shared = sharedRoamParts('charger');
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
  const moves = [], posAt = [];
  for (let i = 0; i < 70; i++) {
    posAt.push(shared.actor.pos.x);
    const intent = inkVacRoamScenario('charger', 'inkVac', safePath, () => false, shared);
    moves.push(intent.move.x);
    if (intent.move.x < 0) shared.actor.pos.x += intent.move.x * 0.1;
  }
  const retreatIdx = moves.findIndex((x) => x < -0.1);
  assert.ok(retreatIdx > 0, 'setup: retreat must arm after the press window');
  // Precondition: by retreat tick 4 the 0.65m chase probe passes, so the
  // old ordering would have commanded forward movement here.
  assert.ok(posAt[retreatIdx + 4] + 0.65 < 0.4,
    `setup: chase probe must pass mid-retreat (actor x=${posAt[retreatIdx + 4]})`);
  for (let i = retreatIdx; i < retreatIdx + 24; i++) {
    assert.ok(moves[i] < -0.1,
      `tick ${i}: retreat latch must complete despite the sighting chase (got ${moves[i]})`);
  }
});

test('charger-freeze ext5 Devin4866365875: latch ticks down at a wet shoreline and normal following resumes', () => {
  // Arm the latch with a dry forward point, then the 1.5m forward point
  // becomes water-adjacent while the reverse is walled off. The old wet
  // branch never decremented _nvRetreatT and stopped forever with the
  // latch latched, even though the 0.75m followNav probe passes.
  const shared = sharedRoamParts('charger');
  const safePath = (pt) => Math.abs(pt.z) < 0.5 && pt.x < 0.65 && pt.x > -1.6;
  let wet = false;
  const nearWater = (pt) => wet && pt.x > 1.0;
  const moves = [];
  let retreatTAfterWet = null;
  for (let i = 0; i < 60; i++) {
    shared.world.time += 1 / 60; // production time advances; followNav cache TTL is in world time
    const intent = inkVacRoamScenario('charger', 'inkVac', safePath, nearWater, shared);
    moves.push(intent.move.x);
    if (intent.move.x < 0) shared.actor.pos.x += intent.move.x * 0.1;
    if (i === 30) { wet = true; retreatTAfterWet = shared.memory._nvRetreatT; }
    if (i === 31) retreatTAfterWet = shared.memory._nvRetreatT;
  }
  const retreatIdx = moves.findIndex((x) => x < -0.1);
  assert.equal(retreatIdx, 30, `setup: latch arms at tick 30 (got ${retreatIdx})`);
  assert.ok(moves[31] < -0.1, 'retreat continues on the first wet-forward tick');
  assert.ok(retreatTAfterWet < 0.4, `latch must tick down in the wet branch (got ${retreatTAfterWet})`);
  const resumeIdx = moves.findIndex((x, i) => i > 31 && x > 0.1);
  assert.ok(resumeIdx > 31 && resumeIdx <= 55,
    `normal following must resume instead of stopping forever (resume at ${resumeIdx})`);
  assert.equal(shared.memory._nvRetreatT || 0, 0, 'latch must not remain latched');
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
function r8PresetLatch(shared) {
  shared.memory._nvRetreatT = 0.3;
  shared.memory._nvDirX = 1; shared.memory._nvDirZ = 0;
  shared.memory._nvAx = 0; shared.memory._nvAz = 0;
}

test('charger-freeze r8fix matrix A: RETREAT owns sighting entry for nav zero/nonzero x env', () => {
  // m1 Medium-1 cell: captured nav ~zero made navFallbackMove return
  // false at the roam gate, the sighting chase commanded forward, and
  // the latch clock froze. Matrix: entry=sighting chase, state=RETREAT.
  const envs = {
    openReverse: { safePath: (pt) => pt.x < 0.8, nearWater: () => false, reverseSafe: true },
    wetForward: { safePath: (pt) => pt.x < 0.8, nearWater: (pt) => pt.x > 1.0, reverseSafe: true },
    blockedAll: { safePath: () => false, nearWater: () => false, reverseSafe: false },
  };
  for (const navName of ['zero', 'east']) {
    for (const [envName, env] of Object.entries(envs)) {
      const shared = sharedRoamParts('charger');
      r8SeedSight(shared, env.safePath);
      r8PresetLatch(shared);
      shared.moveDir = navName === 'zero' ? [0, 0, 0] : [1, 0, 0];
      let prevLatch = 0.3;
      for (let i = 0; i < 5; i++) {
        const intent = inkVacRoamScenario('charger', 'inkVac', env.safePath, env.nearWater, shared);
        const latch = shared.memory._nvRetreatT || 0;
        const cell = `${envName}/nav-${navName} tick${i}`;
        if (navName === 'zero') {
          assert.ok(intent.move.x <= 1e-9, `${cell}: never forward while RETREAT owns (got ${intent.move.x})`);
          assert.ok(latch < prevLatch, `${cell}: latch clock must tick (was ${prevLatch}, now ${latch})`);
        } else if (env.reverseSafe) {
          assert.ok(intent.move.x < -0.1, `${cell}: reverse while latch active (got ${intent.move.x})`);
          assert.ok(latch < prevLatch || latch === 0, `${cell}: latch clock must tick (was ${prevLatch}, now ${latch})`);
        } else {
          assert.equal(latch, 0, `${cell}: unsafe reverse abandons latch instead of freezing it`);
        }
        prevLatch = latch;
      }
    }
  }
});

test('charger-freeze r8fix matrix B: RETREAT owns flicker / keepDistance entries and outranks sidestep', () => {
  const openReverse = (pt) => pt.x < 0.8;
  // flicker entry (inhale, enemy just lost): latch must preempt moveToward(flicker)
  for (const navName of ['zero', 'east']) {
    const shared = sharedRoamParts('charger');
    r8SeedSight(shared, openReverse);
    r8PresetLatch(shared);
    shared.moveDir = navName === 'zero' ? [0, 0, 0] : [1, 0, 0];
    const intent = inkVacRoamScenario('charger', 'inkVac', openReverse, () => false, shared);
    assert.ok(intent.move.x < -0.1, `flicker/nav-${navName}: retreat owns, no forward chase (got ${intent.move.x},${intent.move.z})`);
    assert.ok((shared.memory._nvRetreatT || 0) < 0.3, `flicker/nav-${navName}: latch clock ticks`);
  }
  // keepDistance entries (enemy visible): latch clock must not freeze (Low-1)
  for (const phase of ['inhale', 'exhale']) {
    const shared = sharedRoamParts('charger');
    shared.state = { id: 'inkVac', phase, t: phase === 'exhale' ? 1 : 0.2, fireHeld: false };
    shared.moveToward = r8MoveToward(openReverse);
    shared.memory.rangedState = shared.state;
    shared.memory.rangedLife = shared.actor.netLife;
    r8PresetLatch(shared);
    shared.moveDir = [1, 0, 0];
    shared.enemy = { alive: true, team: 1, pos: new Vec(10, 1, 0) };
    shared.visible = true;
    const intent = inkVacRoamScenario('charger', 'inkVac', openReverse, () => false, shared);
    assert.ok(intent.move.x < -0.1, `keepDistance/${phase}: retreat owns movement (got ${intent.move.x},${intent.move.z})`);
    assert.ok((shared.memory._nvRetreatT || 0) < 0.3, `keepDistance/${phase}: latch clock ticks`);
  }
  // followNav entry: open forward must not preempt the latch (ext4 guard, nav east)
  {
    const shared = sharedRoamParts('charger');
    shared.memory.rangedState = shared.state;
    shared.memory.rangedLife = shared.actor.netLife;
    r8PresetLatch(shared);
    shared.moveDir = [1, 0, 0];
    const intent = inkVacRoamScenario('charger', 'inkVac', openReverse, () => false, shared);
    assert.ok(intent.move.x < -0.1, `followNav: retreat owns over open forward (got ${intent.move.x})`);
  }
  // sidestep vs RETREAT (Low-2): reverse safe AND flank safe -> retreat phase wins
  {
    const shared = sharedRoamParts('charger');
    shared.memory.rangedState = shared.state;
    shared.memory.rangedLife = shared.actor.netLife;
    r8PresetLatch(shared);
    shared.moveDir = [1, 0, 0];
    const intent = inkVacRoamScenario('charger', 'inkVac', openReverse, () => false, shared);
    assert.ok(intent.move.x < -0.1 && Math.abs(intent.move.z) < 1e-9,
      `sidestep-vs-retreat: sustained reverse outranks sidestep (got ${intent.move.x},${intent.move.z})`);
    assert.ok((shared.memory._nvRetreatT || 0) > 0, 'sidestep-vs-retreat: latch not cleared by a flank opening');
  }
});

test('charger-freeze r8fix matrix C: PRESS/FOLLOW invariants, boundaries, non-inkVac isolation', () => {
  // FOLLOW: no latch, nav east, open forward -> followNav moves forward
  {
    const shared = sharedRoamParts('charger');
    shared.moveDir = [1, 0, 0];
    const intent = inkVacRoamScenario('charger', 'inkVac', () => true, () => false, shared);
    assert.ok(intent.move.x > 0.1, `FOLLOW: forward expected (got ${intent.move.x})`);
  }
  // PRESS with captured nav zero: nothing to press along; no watch accumulation, no movement, no crash
  {
    const shared = sharedRoamParts('charger');
    shared.moveDir = [0, 0, 0];
    for (let i = 0; i < 40; i++) {
      const intent = inkVacRoamScenario('charger', 'inkVac', () => false, () => false, shared);
      assert.equal(Math.hypot(intent.move.x, intent.move.z), 0, `PRESS/nav-zero tick${i}: no direction, no movement`);
    }
    assert.ok(!(shared.memory._nvPressT > 0), 'PRESS/nav-zero: watch must not accumulate without a direction');
  }
  // Boundaries with nav zero + sighting entry: activation change and death clear the latch
  for (const boundary of ['activation', 'death']) {
    const shared = sharedRoamParts('charger');
    r8SeedSight(shared, (pt) => pt.x < 0.8);
    r8PresetLatch(shared);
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
    assert.equal(shared.memory._nvRetreatT || 0, 0, `${boundary}/nav-zero: latch cleared at boundary`);
  }
  // Non-inkVac isolation: crabTank ignores any _nv latch residue entirely
  {
    const shared = sharedRoamParts('s3-shooter-precision');
    shared.memory._nvRetreatT = 0.3;
    shared.moveDir = [0, 0, 0];
    const intent = inkVacRoamScenario('s3-shooter-precision', 'crabTank', () => false, () => false, shared);
    assert.equal(Math.hypot(intent.move.x, intent.move.z), 0, 'crabTank: _nv state must not engage');
  }
});
