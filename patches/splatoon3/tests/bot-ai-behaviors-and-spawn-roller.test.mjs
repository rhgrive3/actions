import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import {
  selectTacticalRetreatCandidates,
  steerCombatAvoidHazards,
} from '../runtime/bot-cover-terrain.mjs';
import { botCoverPostCombat, botCoverReset } from '../runtime/bot-cover-combat.mjs';
import { botApplyFootPaint, botApplyRefillPuddle } from '../runtime/bot-turf-paint.mjs';
import { scoreSafeRespawnJumpAlly } from '../runtime/bot-superjump-safety.mjs';
import {
  computeAnchorEvadeMove,
  computeTowerPoleCoverMove,
} from '../runtime/ranked/nav-reachability.mjs';
import { applyRollerTurfPaint } from '../runtime/bot-ai-roller.mjs';
import { applyBrushTurfPaint } from '../runtime/bot-ai-brush.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';
import { installRankedBots } from '../runtime/ranked/bots.mjs';

function vec3(x = 0, y = 0, z = 0) {
  return {
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
    distanceTo(v) { return Math.hypot(this.x - v.x, (this.y || 0) - (v.y || 0), this.z - v.z); },
  };
}

function makeIntent() {
  return { move: vec3(0, 0, 0), fire: false, squid: false, sub: false, jump: false, special: false };
}

test('Fix 1a: selectTacticalRetreatCandidates penalizes enemy-ink midpoint and prefers own-ink path', () => {
  const actor = { pos: vec3(0, 0, 0), team: 0, groundTeam: 2, hp: 25, yaw: 0 };
  const brain = { a: actor };
  const snap = {
    hasTarget: true,
    lastSeenPos: vec3(0, 0, 10),
    hasLastSeen: true,
    enemyVisible: true,
  };
  // Left side (x < -1) has enemy ink along midpoint; right side (x > 1) has own ink.
  const G = {
    level: {
      bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 },
      fallDeathY: -10,
      groundHeight: () => 0,
      inWater: () => false,
    },
    physics: {
      hasLOS: () => false,
      raycast: () => null,
    },
    paint: {
      teamAt(x) {
        if (x < -1) return 1;
        if (x > 1) return 0;
        return -1;
      },
      regionStats(x) {
        if (x < -1) return { own: 0.0, enemy: 0.85, empty: 0.15, n: 10 };
        if (x > 1) return { own: 0.85, enemy: 0.0, empty: 0.15, n: 10 };
        return { own: 0.2, enemy: 0.2, empty: 0.6, n: 10 };
      },
    },
  };
  const out = [vec3(), vec3(), vec3(), vec3()];
  const count = selectTacticalRetreatCandidates(brain, G, actor, snap, out, 4, true);
  assert.ok(count > 0, 'should produce retreat candidates');
  assert.ok(out[0].x > 0, `expected own-ink side (x > 0) to rank first, got x=${out[0].x}`);
});

test('Fix 1b: botApplyFootPaint clears enemy ink in retreat mode and botCoverPostCombat preserves _footPaint fire', () => {
  const it = makeIntent();
  const actor = {
    pos: vec3(0, 0, 0),
    yaw: 0,
    team: 0,
    alive: true,
    grounded: true,
    groundTeam: 2,
    hp: 30,
    ink: 60,
    intent: it,
    weapon: { id: 's3-shooter-normal', kind: 'shooter', range: 12 },
    weaponRunner: { cooldown: 0, charging: false, streaming: false, rolling: false, swinging: false },
  };
  const brain = {
    a: actor,
    mode: 'retreat',
    aimPitch: -0.65,
    aimYaw: 0,
    _footPaint: false,
    _footPaintCooldown: 0,
  };
  const move = vec3(0, 0, -1);

  const res = botApplyFootPaint(brain, actor, it, 1 / 60, 'shooter', false, 0.6, false, move, true, Math.PI, -0.1, () => true);
  assert.equal(brain._footPaint, true, 'retreat on enemy ink should trigger _footPaint');
  assert.equal(it.fire, true, 'retreat on enemy ink should fire downward to clear feet');
  assert.equal(it.squid, false, 'must stay in kid form while clearing feet');
  assert.ok(res && res.wantPitch < -0.5, `expected steep downward foot-paint pitch, got ${res?.wantPitch}`);

  // botCoverPostCombat must not cancel _footPaint fire even if a wall is ahead in combat LOS
  brain._perception = { hasTarget: true, visible: false, pos: vec3(0, 0, 10), lastSeenPos: vec3(0, 0, 10) };
  const wallG = {
    time: 10,
    physics: {
      raycast: () => ({ hit: true, t: 0.4, normal: { x: 0, y: 0, z: -1 } }),
    },
  };
  botCoverPostCombat(brain, wallG, actor, 1 / 60, move, it, 0, res.wantPitch, 10, 12, true);
  assert.equal(it.fire, true, 'botCoverPostCombat must preserve _footPaint fire');

  // Negative control: with _footPaint = false, the same wall raycast cancels direct fire
  brain._footPaint = false;
  it.fire = true;
  botCoverPostCombat(brain, wallG, actor, 1 / 60, move, it, 0, 0, 10, 12, true);
  assert.equal(it.fire, false, 'negative control: wall raycast must cancel fire when _footPaint is false');

  // BLOCKER 5: Inkbrush retreat roll (runner.rolling = true) must not be hijacked by retreat _footPaint
  const brushIt = makeIntent();
  brushIt.fire = true;
  const brushActor = {
    ...actor,
    intent: brushIt,
    weapon: { id: 's3-brush-mini', kind: 'roller', catalogRecord: { family: 'brush', parameters: { WeaponRollParam: { NoOpInkEffect: true } } } },
    weaponRunner: { cooldown: 0, charging: false, streaming: false, rolling: true, swinging: false },
  };
  const brushBrain = { a: brushActor, mode: 'retreat', aimPitch: 0, aimYaw: 0, _footPaint: false, _footPaintCooldown: 0 };
  botApplyFootPaint(brushBrain, brushActor, brushIt, 1 / 60, 'roller', false, 0.6, false, move, true, 0, 0, () => true);
  assert.equal(brushBrain._footPaint, false, 'active brush roll must not be hijacked by _footPaint');
  assert.equal(brushIt.fire, true, 'active brush retreat roll must keep fire held');
});

test('Fix 2: ranked watchingDefense submerges on own ink while preserving aim and R-PEN loaded rounds', () => {
  function runWatch(groundTeam, rounds = 0) {
    const it = makeIntent();
    const actor = {
      id: '0:0',
      team: 0,
      alive: true,
      grounded: true,
      groundTeam,
      hp: 100,
      ink: 100,
      pos: vec3(0, 0, 0),
      vel: vec3(0, 0, 0),
      yaw: 0,
      aimPoint: vec3(0, 0, 10),
      intent: it,
      weapon: rounds > 0 ? { id: 's3-charger-pencil', kind: 'charger', sourceMainActor: 'WeaponChargerPencil', range: 20 } : { id: 's3-shooter-normal', kind: 'shooter', range: 12 },
      weaponRunner: {
        charging: false,
        streaming: false,
        rolling: false,
        swinging: false,
        aimingSub: false,
        cooldown: 0,
        catalogState: rounds > 0 ? { rounds } : null,
      },
    };
    class WatchBrain {
      constructor(a) {
        this.a = a;
        this.mode = 'paint';
        this.aimYaw = 0;
        this.aimPitch = -0.05;
        this.aimYawV = 0;
        this.aimPitchV = 0;
        this.mvMag = 0;
        this.path = null;
        this.pi = 0;
      }
      _steer() { return vec3(0, 0, 0); }
      _aimFrom() {}
      _tail() {}
      update() { return 'native'; }
    }
    const G = {
      time: 10,
      actors: [actor],
      match: {
        playing: () => true,
        ranked: {
          mode: 'zones',
          frame: { actors: [{ id: '0:0', team: 0, pos: [0, 0, 0], alive: true, grounded: true }], inputs: {} },
          rule: { state: { controllingTeam: 0 }, botGoal: () => ({ action: 'defend', pos: [0, 0, 0], aim: [0, 0, 12] }) },
        },
      },
    };
    installRankedBots({ G, BotBrain: WatchBrain });
    const brain = new WatchBrain(actor);
    brain.update(1 / 60);
    return { it, brain };
  }

  const onOwn = runWatch(1, 0);
  assert.equal(onOwn.it.squid, true, 'watchingDefense on own ink should submerge');
  assert.equal(onOwn.it.fire, false);

  const onEmpty = runWatch(0, 0);
  assert.equal(onEmpty.it.squid, false, 'watchingDefense off own ink must not submerge');

  const withRounds = runWatch(1, 3);
  assert.equal(withRounds.it.squid, false, 'watchingDefense with R-PEN loaded rounds must not submerge');
});

test('Fix 3: scoreSafeRespawnJumpAlly filters dangerous allies and preserves safe chain-jumps', () => {
  const a = { team: 0, pos: vec3(-60, 0, 0) };
  const enemyPad = vec3(60, 0, 0);
  const safeG = {
    paint: {
      regionStats(x) {
        if (x > 25) return { own: 0.05, enemy: 0.55, empty: 0.4, n: 10 };
        return { own: 0.7, enemy: 0.05, empty: 0.25, n: 10 };
      },
    },
  };

  assert.equal(scoreSafeRespawnJumpAlly(a, { hp: 50, lastDamage: 5, groundTeam: 1 }, vec3(10, 0, 0), enemyPad, [], safeG), Infinity);
  assert.equal(scoreSafeRespawnJumpAlly(a, { hp: 100, lastDamage: 1.0, groundTeam: 1 }, vec3(10, 0, 0), enemyPad, [], safeG), Infinity);
  assert.equal(scoreSafeRespawnJumpAlly(a, { hp: 100, lastDamage: 5, groundTeam: 1, bot: { mode: 'retreat', seeTimer: 0 } }, vec3(10, 0, 0), enemyPad, [], safeG), Infinity);
  assert.equal(scoreSafeRespawnJumpAlly(a, { hp: 100, lastDamage: 5, groundTeam: 1, bot: { mode: 'fight', seeTimer: 0.8 } }, vec3(10, 0, 0), enemyPad, [], safeG), Infinity);
  assert.equal(scoreSafeRespawnJumpAlly(a, { hp: 100, lastDamage: 5, groundTeam: 2 }, vec3(10, 0, 0), enemyPad, [], safeG), Infinity);
  assert.equal(scoreSafeRespawnJumpAlly(a, { hp: 100, lastDamage: 5, groundTeam: 1 }, vec3(30, 0, 0), enemyPad, [], safeG), Infinity);

  const chainScore = scoreSafeRespawnJumpAlly(
    a,
    { hp: 100, lastDamage: 5, groundTeam: 2, superJumpState: { phase: 'flight', to: vec3(10, 0, 0) } },
    vec3(10, 0, 0),
    enemyPad,
    [],
    safeG
  );
  assert.ok(Number.isFinite(chainScore), 'safe chain-jump target must remain finite');

  const safeScore = scoreSafeRespawnJumpAlly(a, { hp: 100, lastDamage: 5, groundTeam: 1 }, vec3(10, 0, 0), enemyPad, [], safeG);
  const nearEnemyScore = scoreSafeRespawnJumpAlly(a, { hp: 100, lastDamage: 5, groundTeam: 1 }, vec3(10, 0, 0), enemyPad, [vec3(18, 0, 0)], safeG);
  assert.ok(nearEnemyScore > safeScore, 'ally near known enemy should score worse than safe ally');
});

test('Fix 4: ranked active retreat continues past lastDamage >= 0.8s while injured with retreat path', () => {
  const it = makeIntent();
  const actor = {
    id: '0:0',
    team: 0,
    alive: true,
    grounded: true,
    groundTeam: 1,
    hp: 35,
    ink: 80,
    lastDamage: 1.4,
    pos: vec3(0, 0, 0),
    vel: vec3(0, 0, 0),
    yaw: 0,
    aimPoint: vec3(0, 0, 10),
    intent: it,
    weapon: { id: 's3-shooter-normal', kind: 'shooter', range: 12 },
    weaponRunner: { charging: false, streaming: false, rolling: false, swinging: false, cooldown: 0 },
  };
  let nativeCalls = 0;
  class RetreatBrain {
    constructor(a) {
      this.a = a;
      this.mode = 'retreat';
      this.retreatT = 1.8;
      this.path = [vec3(-8, 0, -8)];
      this.pi = 0;
      this.aimYaw = 0;
      this.aimPitch = 0;
      this.mvMag = 1;
    }
    _steer() { return vec3(-1, 0, -1); }
    _aimFrom() {}
    _tail() {}
    update(dt) {
      nativeCalls++;
      this.a.intent.move.set(-1, 0, -1);
      this._tail(dt, this.a.intent.move, this.aimYaw, this.aimPitch);
      return 'native-retreat';
    }
  }
  const G = {
    time: 20,
    actors: [actor],
    match: {
      playing: () => true,
      ranked: {
        mode: 'zones',
        frame: { actors: [{ id: '0:0', team: 0, pos: [0, 0, 0], alive: true, grounded: true }], inputs: {} },
        rule: { botGoal: () => ({ action: 'defend', pos: [20, 0, 20] }) },
      },
    },
  };
  installRankedBots({ G, BotBrain: RetreatBrain });
  const brain = new RetreatBrain(actor);
  const res = brain.update(1 / 60);
  assert.equal(nativeCalls, 1);
  assert.equal(res, 'native-retreat', 'active retreat at lastDamage=1.4s must continue instead of snapping back to objective');
  assert.equal(brain.mode, 'retreat');
});

test('Fix 5: computeAnchorEvadeMove evades laterally on safe ground and avoids ledges/water', () => {
  const actor = { pos: vec3(0, 0, 0), team: 0, grounded: true, lastDamage: 0.2, hp: 60 };
  const brain = { a: actor, strafe: 1 };
  const enemyPos = vec3(0, 0, 15);
  const postPos = vec3(0, 0, 0);
  const nativeMove = vec3(0, 0, 0);
  const out = { x: 0, y: 0, z: 0 };

  // Right (+x) is a cliff drop (-10), left (-x) is safe ground (0)
  const G = {
    level: {
      groundHeight(x) { return x > 0.3 ? -10 : 0; },
      inWater: () => false,
    },
  };
  const moved = computeAnchorEvadeMove(brain, actor, enemyPos, postPos, nativeMove, G, -5, out);
  assert.equal(moved, true, 'anchor should laterally evade onto safe side');
  assert.ok(out.x < -0.1, `expected evade toward safe left side (x < 0), got x=${out.x}`);

  // When both sides are cliffs, returns false (never falls off perch)
  const cliffG = {
    level: {
      groundHeight(x) { return Math.abs(x) > 0.3 ? -10 : 0; },
      inWater: () => false,
    },
  };
  out.x = 0; out.y = 0; out.z = 0;
  const movedCliff = computeAnchorEvadeMove(brain, actor, enemyPos, postPos, nativeMove, cliffG, -5, out);
  assert.equal(movedCliff, false, 'must not step off a narrow perch where both sides drop off');
});

test('Fix 6: botApplyRefillPuddle paints emergency puddle on enemy ink when far and repaths when below minInk', () => {
  const it = makeIntent();
  const actor = {
    pos: vec3(0, 0, 0),
    team: 0,
    alive: true,
    grounded: true,
    groundTeam: 2,
    hp: 100,
    ink: 12,
    intent: it,
    weapon: { id: 's3-shooter-normal', kind: 'shooter', inkCost: 0.9 },
    weaponRunner: { cooldown: 0, charging: false, streaming: false, rolling: false, swinging: false },
  };
  const brain = {
    a: actor,
    mode: 'refill',
    t: 5.0,
    aimPitch: -0.9,
    repath: 1.5,
    _pathRemaining: () => 8.0,
    _puddleAttempts: 0,
    _puddleLastShotT: -9,
  };
  const G = { time: 5, paint: { teamAt: () => 1 } };
  const move = vec3(0, 0, 1);

  const p1 = botApplyRefillPuddle(brain, G, actor, 1 / 60, 'shooter', 0.12, -0.1, move);
  assert.equal(it.squid, false, 'must not dive on enemy ink');
  assert.equal(it.fire, true, 'should paint emergency puddle on enemy ink even when remaining >= 1.5');
  assert.ok(p1 < -0.5, 'should aim downward for emergency puddle');

  it.fire = false;
  brain.repath = 1.5;
  brain.path = null;
  botApplyRefillPuddle(brain, G, actor, 1 / 60, 'shooter', 0.005, -0.1, move);
  assert.equal(it.fire, false, 'must not dry-fire below minInk');
  assert.equal(it.squid, false, 'must not dive on enemy ink');
  assert.equal(brain.repath, 0.25, 'should cap repath cooldown to 0.25s without 60Hz A* spam when path is missing');

  // When a valid long escape path already exists, must NOT reset repath every tick
  brain.repath = 1.1;
  brain.path = [0, 1];
  brain.pi = 0;
  botApplyRefillPuddle(brain, G, actor, 1 / 60, 'shooter', 0.005, -0.1, move);
  assert.equal(brain.repath, 1.1, 'must preserve existing escape path repath timer');
});

test('Fix 7: steerCombatAvoidHazards deflects combat strafe away from enemy ink and bypasses tower riders', () => {
  const actor = {
    pos: vec3(0, 0, 0),
    team: 0,
    grounded: true,
    groundTeam: 0,
    weaponRunner: { rolling: false, dodge: false },
  };
  const brain = {
    a: actor,
    mode: 'fight',
    strafe: 1,
    _coverTick: 0,
  };
  const snap = { dist: 8, lastSeenPos: vec3(0, 0, 8), pos: vec3(0, 0, 8) };
  const G = {
    level: {
      groundHeight: () => 0,
      inWater: () => false,
    },
    physics: {
      raycast: () => null,
    },
    paint: {
      regionStats(x) {
        if (x > 0.3) return { own: 0.0, enemy: 0.8, empty: 0.2, n: 10 };
        return { own: 0.8, enemy: 0.0, empty: 0.2, n: 10 };
      },
    },
  };
  const move = vec3(1, 0, 0);
  const steered = steerCombatAvoidHazards(brain, G, actor, snap, move, 1 / 60, false, 'shooter');
  assert.equal(steered, true, 'should deflect away from ahead enemy ink');
  assert.ok(move.x < 0, `expected combat move to deflect away from enemy ink (+x -> -x), got x=${move.x}`);

  // Tower rider bypass
  const towerMove = vec3(1, 0, 0);
  const towerSteered = steerCombatAvoidHazards(brain, G, actor, snap, towerMove, 1 / 60, true, 'shooter');
  assert.equal(towerSteered, false, 'must bypass steerCombatAvoidHazards while riding the tower');
  assert.equal(towerMove.x, 1);
  botCoverReset(brain);
});

test('Fix 8: computeTowerPoleCoverMove moves rider behind pole within strict OBB bounds', () => {
  const towerPos = vec3(0, 2, 0);
  // Rider is on the +z side facing an off-tower threat at (0, 2, 12) -> should move behind pole toward -z
  const actor = { pos: vec3(0.4, 2.2, 0.9), grounded: true, lastDamage: 0.1 };
  const brain = { a: actor, t: 1.0 };
  const threat = vec3(0, 2, 12);
  const out = { x: 0, y: 0, z: 0 };

  const moved = computeTowerPoleCoverMove(brain, actor, towerPos, 2.0, threat, out);
  assert.equal(moved, true, 'rider exposed on threat side should take pole cover');
  assert.ok(out.z < 0, `expected movement away from +z threat toward pole shadow (-z), got z=${out.z}`);

  // Narrow deck (hs < 1.2) returns false
  assert.equal(computeTowerPoleCoverMove(brain, actor, towerPos, 1.0, threat, out), false);

  // Healthy firing rider must not steer behind pole and break own LOS
  const healthyFiring = { pos: vec3(0.4, 2.2, 0.9), grounded: true, lastDamage: 5.0, hp: 100, intent: { fire: true } };
  assert.equal(computeTowerPoleCoverMove(brain, healthyFiring, towerPos, 1.4, threat, out), false);
});

test('Fix 9: squidSpawn guards all bot entry points & airborne roller suppresses uninitiated roll', () => {
  // 9a: applyRollerTurfPaint during squidSpawn
  const itR = makeIntent();
  itR.fire = true;
  itR.squid = true;
  const rollerActor = {
    id: 1,
    alive: true,
    grounded: false,
    groundTeam: 0,
    s3: { squidSpawn: { phase: 'flight' } },
    intent: itR,
    weapon: { sourceMainActor: 'WeaponRollerNormal', id: 's3-roller-normal' },
    weaponRunner: { rolling: false, swinging: false, cooldown: 0 },
  };
  applyRollerTurfPaint({ _turfPaintLatch: true }, { time: 1 }, rollerActor, 1 / 60, vec3(0, 0, 1), true, 0, 1.0);
  assert.equal(itR.fire, false);
  assert.equal(itR.squid, false);
  assert.equal(itR.jump, false);

  // 9b: applyRollerTurfPaint airborne off spawn ledge (not squidSpawn, not jump_vert) -> no paint/roll
  rollerActor.s3 = {};
  rollerActor.grounded = false;
  itR.fire = true;
  applyRollerTurfPaint({ _turfPaintLatch: true }, { time: 1 }, rollerActor, 1 / 60, vec3(0, 0, 1), true, 0, 1.0);
  assert.equal(itR.fire, false, 'airborne roller drop-off must not initiate paint/roll');

  // 9c: applyBrushTurfPaint during squidSpawn
  const itB = makeIntent();
  itB.fire = true;
  const brushActor = {
    id: 2,
    alive: true,
    grounded: false,
    s3: { squidSpawn: { phase: 'flight' } },
    intent: itB,
    weapon: { sourceMainActor: 'WeaponBrushNormal', id: 's3-brush-octo' },
    weaponRunner: { rolling: false, swinging: false, cooldown: 0 },
  };
  applyBrushTurfPaint({ _turfPaintLatch: true }, { time: 1 }, brushActor, 1 / 60, vec3(0, 0, 1), true, 0, 1.0);
  assert.equal(itB.fire, false);
  assert.equal(itB.squid, false);

  // 9d: stabilizeBotForm during squidSpawn never forces squid (and clears stale hold state)
  const itF = makeIntent();
  itF.squid = false;
  const formActor = {
    alive: true,
    s3: { squidSpawn: { phase: 'flight' } },
    intent: itF,
    _s3BotForm: { last: true, hold: 0.25 },
  };
  stabilizeBotForm(formActor, 1 / 60);
  assert.equal(itF.squid, false, 'stabilizeBotForm must not force squid during squidSpawn');
  assert.equal(formActor._s3BotForm.t, Infinity, 'stabilizeBotForm must bypass hold timer during squidSpawn');

  // 9e: rankedUpdate during squidSpawn
  const itRk = makeIntent();
  itRk.fire = true;
  itRk.move.set(1, 0, 0);
  const rkActor = {
    alive: true,
    team: 0,
    pos: vec3(0, 0, 0),
    s3: { squidSpawn: { phase: 'flight' } },
    intent: itRk,
  };
  let delegatedToNative = false;
  let rankedGoalCalled = false;
  class TestBrain {
    constructor(a) { this.a = a; this.mvMag = 1; }
    update() {
      delegatedToNative = true;
      this.a.intent.move.set(0, 0, 0);
      this.a.intent.fire = this.a.intent.squid = false;
    }
  }
  const G = {
    match: {
      playing: () => true,
      ranked: {
        mode: 'zones',
        frame: { actors: [{ id: '0:0', team: 0, pos: [0, 0, 0], alive: true }], inputs: {} },
        rule: { botGoal: () => { rankedGoalCalled = true; return { action: 'defend', pos: [0, 0, 0] }; } },
      },
    },
  };
  installRankedBots({ G, BotBrain: TestBrain });
  const rkBrain = new TestBrain(rkActor);
  rkBrain.update(1 / 60);
  assert.equal(itRk.fire, false);
  assert.equal(itRk.squid, false);
  assert.equal(delegatedToNative, true, 'rankedUpdate must bypass ranked steering and delegate to native squidSpawn guard');
  assert.equal(rankedGoalCalled, false, 'rankedUpdate must not evaluate ranked botGoal during squidSpawn');
  assert.equal(itRk.move.lengthSq(), 0);
});

test('Composed bots.js includes Fix 3 (scoreSafeRespawnJumpAlly), Fix 6 (Boss onOwnInk & _pickRefill), and Fix 9 (squidSpawn guard)', () => {
  const raw = fs.readFileSync('inkwave-public/src/game/bots.js', 'utf8');
  const composed = adaptBuildSource('src/game/bots.js', raw);
  assert.ok(composed.includes('scoreSafeRespawnJumpAlly('), 'composed bots.js must wire scoreSafeRespawnJumpAlly');
  assert.ok(composed.includes('if (a.superJumpState || a.s3?.squidSpawn)'), 'composed bots.js must guard squidSpawn in update()');
  assert.ok(composed.includes('it.squid = onOwnInk;'), 'composed bots.js must fix Boss refill squid-off-own-ink');
  assert.ok(composed.includes('!a.s3?.squidSpawn'), 'preserves PR #2145 anchor');
  assert.ok(composed.includes('hasCommittedSuperJumpDestination(o)'), 'preserves #412 anchor');
});
