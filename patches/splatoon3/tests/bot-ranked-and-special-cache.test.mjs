import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { installRankedBots } from '../runtime/ranked/bots.mjs';
import { driveRangedSpecial } from '../runtime/bot-special-ranged.mjs';
import { driveMeleeSpecial } from '../runtime/bot-special-melee.mjs';
import {
  botAdvancePathAndTrackProgress,
  botApplyTurfPaintMechanics,
} from '../runtime/bot-turf-paint.mjs';

function makeRankedHarness({ goal = { pos: [10, 0, 0], action: 'paint' }, mode = 'zones' } = {}) {
  const nodes = [
    { id: 0, x: 0, y: 0, z: 0, nb: [{ to: 1, cost: 1, type: 'walk' }] },
    { id: 1, x: 10, y: 0, z: 0, nb: [{ to: 0, cost: 1, type: 'walk' }] },
  ];
  let losCalls = 0;
  let pickPaintCalls = 0;
  let tailCalls = 0;
  let lastTailMove = null;

  const G = {
    time: 10,
    level: {
      native: false,
      faces: new Array(12).fill(0),
      groundHeight: () => 0,
    },
    physics: {
      los: () => { losCalls++; return true; },
    },
    nav: {
      nodes,
      validIds: [0, 1],
      nearest: (p) => (p.x < 5 ? 0 : 1),
      path: (s, g) => (s === g ? [g] : [s, g]),
    },
    match: {
      playing: () => true,
      ranked: {
        mode,
        frame: { actors: [], inputs: {} },
        rule: {
          state: {},
          botGoal: () => goal,
        },
      },
    },
  };

  class FakeBotBrain {
    constructor(actor) {
      this.a = actor;
      this.mode = 'paint';
      this.path = [0, 1];
      this.pi = 1;
      this.goal = 1;
      this.repath = 0.5;
      this.goalTimer = 0;
      this.jumpCd = 0;
      this.target = null;
      this.seeTimer = 0;
      this.t = 10;
      this.aimYaw = 0;
      this.aimPitch = 0;
      this.mvMag = 0;
      this._lastStepX = 0;
      this._lastStepZ = 0;
      this._prevTrackNode = nodes[1];
      this.bestD = 10;
      this.noProg = 0;
      this._trueStuckT = 0;
      this._wallEscapeT = 0;
      this._wallEscapeYaw = 0;
      this._wallSlideTick = 0;
      this._laT = 0.1;
      this._laPi = 1;
      this._laPath = this.path;
      this._laTi = 1;
      this._rankedPathRef = this.path;
      this._rankedGoalKey = 'paint:10.0:0.0:0.0';
      this._rankedGoalPos = { x: 10, y: 0, z: 0 };
      this._mv = new THREE.Vector3();
    }
    _pickPaintGoal() {
      pickPaintCalls++;
      this.path = [0, 1];
      this.pi = 1;
    }
    _pathTo(pos) {
      const g = G.nav.nearest(pos);
      this.path = [0, g];
      this.pi = 1;
      this.goal = g;
      return true;
    }
    _steer(dt) {
      const out = this._mv;
      out.set(1, 0, 0);
      this._laT -= dt;
      return botAdvancePathAndTrackProgress(this, G, this.a, dt, out, 1, Math.hypot(10 - this.a.pos.x, -this.a.pos.z));
    }
    update(dt) {
      if (this.mode !== 'refill' && this.mode !== 'retreat') this.mode = this.target ? 'fight' : 'paint';
      if (this.mode === 'paint' && (this.goalTimer <= 0 || (this.path && this.pi >= this.path.length))) {
        this._pickPaintGoal();
      }
      const move = this._steer(dt);
      this._tail(dt, move, 0, 0, 6, move.lengthSq() > 0.01);
    }
    _tail(dt, move) {
      tailCalls++;
      lastTailMove = { x: move.x, z: move.z };
    }
  }

  const uninstall = installRankedBots({ G, BotBrain: FakeBotBrain, PLAYER: { jumpVel: 8.4, gravity: 25 } });
  const actor = {
    nid: 1, team: 0, slot: 0, alive: true, grounded: true, remote: false,
    pos: new THREE.Vector3(0.12, 0, 0),
    vel: new THREE.Vector3(7, 0, 0),
    yaw: 0, aimYaw: 0, aimPitch: 0, aimPoint: new THREE.Vector3(),
    ink: 100, groundTeam: 1, form: 'human',
    weapon: { kind: 'shooter', range: 12 },
    weaponRunner: { cooldown: 0 },
    intent: { move: new THREE.Vector3(), fire: false, sub: false, special: false, squid: false, jump: false },
  };
  const brain = new FakeBotBrain(actor);
  return {
    G, actor, brain, uninstall,
    get losCalls() { return losCalls; },
    get pickPaintCalls() { return pickPaintCalls; },
    get tailCalls() { return tailCalls; },
    get lastTailMove() { return lastTailMove; },
  };
}

test('B-1: rankedUpdate rolls back all 13 steer fields before steerRanked so same-tick double _steer never causes stepDist===0 or double timer decay', () => {
  const h = makeRankedHarness();
  try {
    h.brain._wallEscapeT = 0.20;
    h.brain._wallEscapeYaw = 1.25;
    h.brain._wallSlideTick = 1;
    h.brain._laT = 0.10;
    const dt = 1 / 60;

    // 1st tick with _wallEscapeT active: must decay only ONCE (0.20 - dt), not twice
    h.brain.update(dt);
    assert.ok(Math.abs(h.brain._wallEscapeT - (0.20 - dt)) < 1e-9, 'wallEscapeT decays once per tick');
    assert.ok(Math.abs(h.brain._laT - (0.10 - dt)) < 1e-9, '_laT decays once per tick');

    // Clear wall escape and advance position across 4 ticks: stepDist > 0 each tick,
    // so noProg/_trueStuckT must stay 0, _wallSlideTick advances by 1 per tick, and wall los runs at 15Hz (1/4 ticks)
    h.brain._wallEscapeT = 0;
    h.brain._wallSlideTick = 0;
    h.brain._lastStepX = h.actor.pos.x;
    h.brain._lastStepZ = h.actor.pos.z;
    const losStart = h.losCalls;
    for (let i = 0; i < 3; i++) {
      h.actor.pos.x += 0.12;
      h.brain.update(dt);
    }
    assert.equal(h.losCalls - losStart, 0, 'ticks 1..3 with forward motion do not trigger stepDist===0 wall probes');
    h.actor.pos.x += 0.12;
    h.brain.update(dt);
    assert.equal(h.brain.noProg, 0, 'noProg does not falsely accumulate on forward motion');
    assert.equal(h.brain._trueStuckT, 0, '_trueStuckT does not falsely accumulate on forward motion');
    assert.equal(h.brain._wallSlideTick, 0, '_wallSlideTick advances exactly 4 times mod 4');
  } finally {
    h.uninstall();
  }
});

test('B-1 & B-2: refill, duel, and !goal paths keep nativeTail/movement intact and !goal invokes _pickPaintGoal once when path is empty', () => {
  // Refill path
  const hRefill = makeRankedHarness();
  try {
    hRefill.brain.mode = 'refill';
    hRefill.brain.update(1 / 60);
    assert.equal(hRefill.tailCalls, 1);
    assert.equal(hRefill.lastTailMove.x, 1, 'refill preserves nativeTail move');
    assert.equal(hRefill.pickPaintCalls, 0);
  } finally {
    hRefill.uninstall();
  }

  // Duel path
  const hDuel = makeRankedHarness();
  try {
    hDuel.brain.target = { alive: true, team: 1, pos: new THREE.Vector3(3, 0, 0) };
    hDuel.brain.seeTimer = 1.2;
    hDuel.brain.update(1 / 60);
    assert.equal(hDuel.tailCalls, 1);
    assert.equal(hDuel.lastTailMove.x, 1, 'duel preserves nativeTail move');
  } finally {
    hDuel.uninstall();
  }

  // !goal fallback with empty path invokes _pickPaintGoal once after restoration
  const hNoGoal = makeRankedHarness({ goal: null });
  try {
    hNoGoal.brain.path = [];
    hNoGoal.brain.pi = 0;
    hNoGoal.brain.goalTimer = 0;
    hNoGoal.brain.update(1 / 60);
    assert.equal(hNoGoal.pickPaintCalls, 1, '!goal with empty path calls restored _pickPaintGoal once');
    assert.equal(hNoGoal.tailCalls, 1);
  } finally {
    hNoGoal.uninstall();
  }

  // Normal ranked path retains native goal selection (including RNG and memoized searches).
  const hRanked = makeRankedHarness();
  try {
    hRanked.brain.goalTimer = 0;
    hRanked.brain.update(1 / 60);
    assert.equal(hRanked.pickPaintCalls, 1, 'ranked objective tick retains native _pickPaintGoal');

    const origProtoPick = Object.getPrototypeOf(hRanked.brain)._pickPaintGoal;
    const origTail = hRanked.brain._tail;
    const origSteer = hRanked.brain._steer;
    hRanked.brain._steer = () => { throw new Error('boom'); };
    assert.throws(() => hRanked.brain.update(1 / 60), /boom/);
    assert.equal(hRanked.brain._pickPaintGoal, origProtoPick, 'native goal selection is never replaced');
    assert.equal(hRanked.brain._tail, origTail, 'native tail is restored after exception');
    hRanked.brain._steer = origSteer;
  } finally {
    hRanked.uninstall();
  }
});

test('B-3: bot-special-ranged and bot-special-melee 0.08s caches hit on both monotonic world.time and countdown match.time', () => {
  // 1) Ranged: hookPoint (Zipcaster) uses raycast; cache hit avoids second raycast
  for (const useCountdownOnly of [false, true]) {
    let raycasts = 0;
    const enemy = { alive: true, team: 1, pos: new THREE.Vector3(14, 0, 0), vel: new THREE.Vector3() };
    const actor = {
      alive: true, team: 0, grounded: true,
      pos: new THREE.Vector3(0, 0, 0),
      aimPoint: new THREE.Vector3(8, 0, 0),
      aimYaw: 0, aimPitch: 0,
      weapon: { range: 12, special: 'zipcaster' },
      specialReady: () => true,
      _s3AllSpecialState: { id: 'zipcaster', phase: 'ready', t: 1 },
    };
    const world = {
      time: useCountdownOnly ? undefined : 20.0,
      match: { time: 180.0 },
      level: { groundHeight: () => 0 },
      physics: {
        los: () => true,
        raycast: (orig, dir, maxD, hit) => {
          raycasts++;
          hit.hit = true;
          hit.point.set(6.2, 0, 0);
          hit.normal.set(0, 1, 0);
          return hit;
        },
      },
    };
    const memory = {};
    const makeCtx = () => ({
      actor,
      enemy,
      visible: true,
      distance: 14,
      height: 0,
      dt: 1 / 60,
      special: 'zipcaster',
      state: actor._s3AllSpecialState,
      memory,
      world,
      brain: { _range: () => 12, _nearWater: () => false },
      move: new THREE.Vector3(),
      intent: { fire: false, sub: false, special: false, squid: false, jump: false, booyah: false },
      aimAt: () => true,
      isAimed: () => false,
      safePath: () => true,
      moveToward: () => true,
    });

    driveRangedSpecial(makeCtx());
    const afterFirst = raycasts;
    assert.ok(afterFirst >= 1, 'initial zipcaster hook performs raycast');

    if (useCountdownOnly) world.match.time -= 0.016;
    else { world.time += 0.016; world.match.time -= 0.016; }

    driveRangedSpecial(makeCtx());
    assert.equal(raycasts, afterFirst, `zipcaster hook cache hits (${useCountdownOnly ? 'countdown match.time' : 'monotonic world.time'})`);
    // Reverse direction within the TTL, even though still between the original and latest sample.
    if (useCountdownOnly) world.match.time += 0.008;
    else world.time -= 0.008;
    driveRangedSpecial(makeCtx());
    assert.ok(raycasts > afterFirst, 'clock reversal invalidates hook cache');
  }

  // 2) Melee: aimStampThrow (Ultra Stamp) caches result across both monotonic world.time and countdown match.time
  for (const useCountdownOnly of [false, true]) {
    const enemy = { alive: true, team: 1, pos: new THREE.Vector3(12, 0, 0), vel: new THREE.Vector3() };
    const actor = {
      alive: true, team: 0, grounded: true,
      pos: new THREE.Vector3(0, 0, 0),
      aimYaw: 0, aimPitch: 0,
      weapon: { special: 'ultraStamp' },
      _s3AllSpecialState: { id: 'ultraStamp', t: 1.0, throwAt: 1.5, duration: 9 },
    };
    const world = {
      time: useCountdownOnly ? undefined : 30.0,
      match: { time: 170.0 },
      level: { groundHeight: () => 0 },
      physics: { los: () => true },
    };
    const memory = {};
    const makeCtx = () => ({
      actor,
      enemy,
      visible: true,
      distance: 12,
      height: 0,
      dt: 1 / 60,
      special: 'ultraStamp',
      state: actor._s3AllSpecialState,
      memory,
      world,
      brain: { _nearWater: () => false },
      move: new THREE.Vector3(),
      intent: { fire: false, sub: false, special: false, squid: false, jump: false },
      aimAt: () => true,
      isAimed: () => true,
      safePath: () => true,
      moveToward: () => true,
    });

    driveMeleeSpecial(makeCtx());
    assert.ok(memory._stampThrowCache, 'first call populates _stampThrowCache');
    const firstT = memory._stampThrowCache.t;
    const expectedT = useCountdownOnly ? 170.0 : 30.0;
    assert.equal(firstT, expectedT);

    if (useCountdownOnly) world.match.time -= 0.016;
    else { world.time += 0.016; world.match.time -= 0.016; }

    driveMeleeSpecial(makeCtx());
    assert.equal(memory._stampThrowCache.t, firstT, `stampThrow cache hits without recompute (${useCountdownOnly ? 'countdown match.time' : 'monotonic world.time'})`);
    if (useCountdownOnly) world.match.time += 0.008;
    else world.time -= 0.008;
    driveMeleeSpecial(makeCtx());
    assert.equal(memory._stampThrowCache.t, useCountdownOnly ? world.match.time : world.time, 'clock reversal invalidates stamp cache');
  }
});

test('B-4: botApplyTurfPaintMechanics skips resolvePathStrafeScale (_nearWater) when not firing, not moving, or strafeHandled', () => {
  let nearWaterCalls = 0;
  const G = {
    time: 5,
    mode: 'turf',
    match: { mode: 'turf', time: 120 },
    level: { groundHeight: () => 0, faces: new Array(12).fill(0) },
    nav: { nodes: new Array(20).fill({ x: 0, y: 0, z: 0 }) },
  };
  const makeActor = (family, fire) => ({
    id: 1, team: 0, slot: 0, alive: true, grounded: true, groundTeam: 1,
    pos: new THREE.Vector3(0, 0, 0),
    weapon: { id: family, family, kind: family, range: 12 },
    weaponRunner: { cooldown: 0, charging: false, streaming: false },
    intent: { fire, sub: false, special: false, squid: false, jump: false },
  });
  const makeBrain = () => ({
    t: 5, mode: 'paint', noProg: 0, path: [0, 1, 2], pi: 0,
    _turfPaintNeedPaint: false, _turfPaintPitchReady: true, _turfPaintValidated: false,
    _nearWater: () => { nearWaterCalls++; return false; },
    _pathRemaining: () => 8,
  });

  // 1) Shooter NOT firing -> must skip _nearWater
  nearWaterCalls = 0;
  botApplyTurfPaintMechanics(makeBrain(), G, makeActor('shooter', false), 1 / 60, new THREE.Vector3(1, 0, 0), true, 0, 0.8);
  assert.equal(nearWaterCalls, 0, 'non-firing shooter skips resolvePathStrafeScale');

  // 2) Shooter NOT moving -> must skip _nearWater
  nearWaterCalls = 0;
  botApplyTurfPaintMechanics(makeBrain(), G, makeActor('shooter', true), 1 / 60, new THREE.Vector3(0, 0, 0), false, 0, 0.8);
  assert.equal(nearWaterCalls, 0, 'stationary shooter skips resolvePathStrafeScale');

  // 3) Roller (profile.strafe === 0) firing and moving -> must skip _nearWater
  nearWaterCalls = 0;
  const rollerBrain = makeBrain();
  rollerBrain._turfPaintNeedPaint = true;
  rollerBrain._turfPaintValidated = true;
  botApplyTurfPaintMechanics(rollerBrain, G, makeActor('roller', true), 1 / 60, new THREE.Vector3(1, 0, 0), true, 0, 0.8);
  assert.equal(nearWaterCalls, 0, 'roller with strafe=0 skips resolvePathStrafeScale');

  // 4) Shooter firing and moving -> DOES call _nearWater once
  nearWaterCalls = 0;
  const shooterBrain = makeBrain();
  shooterBrain._turfPaintNeedPaint = true;
  shooterBrain._turfPaintValidated = true;
  botApplyTurfPaintMechanics(shooterBrain, G, makeActor('shooter', true), 1 / 60, new THREE.Vector3(1, 0, 0), true, 0, 0.8);
  assert.equal(nearWaterCalls, 1, 'firing & moving shooter still runs resolvePathStrafeScale');
});
