import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFileSync } from 'node:fs';
import { adaptBotCoverCombat } from '../bot-cover-combat-adapter.mjs';
import {
  botCoverUpdatePerception,
  botCoverTrackedTarget,
  botCoverPostCombat,
  botCoverResetState,
  botCoverSelectRetreat,
  botCoverPreTailClearance,
  botCoverTailFireGuard,
  botCoverRankedDuelParams,
  botCoverDetectCombatPaintIntent,
  botCoverResetSteerState,
} from '../runtime/bot-cover-combat.mjs';
import {
  evaluateCoverPeek,
  scoreCoverSpot,
  computeOccluderPeekEdges,
} from '../runtime/bot-cover-peek.mjs';
import {
  evaluateElevationPosture,
  selectTacticalRetreatGoal,
  clampCombatMoveClearance,
  isHighGroundMoveDrop,
} from '../runtime/bot-cover-terrain.mjs';
import {
  applyAntiJitterDamping,
  computeRankedDuelMaxDist,
  deriveCombatBallistics,
  evaluateLobClearance,
  evaluateCoverBombTactic,
  canCatalogLobAtPitch,
} from '../runtime/bot-cover-ballistics.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import {
  installRankedBots,
} from '../runtime/ranked/bots.mjs';
import {
  updatePerceptionSnapshot,
  resetPerceptionSnapshot,
  isTargetStrictlyHidden,
  buildTrackedGhost,
  checkLiveMuzzleWallClip,
} from '../runtime/bot-cover-perception.mjs';

function makeMove(x = 0, y = 0, z = 0) {
  return {
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
  };
}

function makeActor(overrides = {}) {
  return {
    team: 0,
    slot: 1,
    alive: true,
    grounded: true,
    hp: 100,
    hpMax: 100,
    ink: 100,
    groundTeam: 1,
    lastDamage: 99,
    yaw: 0,
    pitch: 0,
    superJumpState: null,
    climbing: false,
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    weapon: { id: 'shooter', kind: 'shooter', behaviorKind: 'shooter', range: 14 },
    weaponRunner: { charging: false, charge: 0, streaming: false, rolling: false },
    intent: { fire: false, squid: false, sub: false, jump: false, special: false, move: makeMove() },
    ...overrides,
  };
}

test('R4-G1.1: Tower ride steerRanked gates pathExhausted repath behind brain.repath <= 0 (even when _rankedApproachNode is null) and records _rankedAction', () => {
  let pathCalls = 0;
  const fakeNav = {
    nodes: [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 2.0, y: 0, z: 0 },
    ],
    adj: [[{ to: 1, c: 2.0 }], [{ to: 0, c: 2.0 }]],
    valid: new Uint8Array([1, 1]),
    validIds: [0, 1],
    cells: [[0, 1]],
    nx: 1,
    nz: 1,
    nearest: () => 0,
    path: () => { pathCalls++; return [0, 1]; },
  };
  const engine = {
    mode: 'tower',
    frame: { actors: [], inputs: {} },
    rule: {
      botGoal: () => ({
      action: 'ride',
      pos: { x: 5.0, y: 1.8, z: 0 },
      x: 5.0,
      y: 1.8,
      z: 0,
      target: { x: 5.0, y: 1.8, z: 0 },
      tower: { x: 5.0, y: 1.8, z: 0 },
      towerCollider: null,
    }),
    },
  };
  const G = {
    nav: fakeNav,
    physics: { raycast: () => null, los: () => true },
    level: { groundHeight: () => 0 },
    paint: { sample: () => 1 },
    match: { ranked: engine },
  };
  class FakeBotBrain {
    constructor(a) {
      this.a = a;
      this.mode = 'ranked';
      this.t = 5.0;
      this.path = [0];
      this.pi = 1; // exhausted!
      this.repath = 0.4; // still on repath cooldown
      this.jumpCd = 0;
      this.noProg = 0;
      this.target = null;
      this.seeTimer = 0;
      this._rankedPathRef = this.path;
      this._rankedGoalKey = 'ride:5.0:1.8:0.0';
      this._rankedGoalPos = { x: 5.0, y: 1.8, z: 0 };
      this._rankedApproachNode = null; // fallback case where towerApproachPath found no node
      this._coverState = { state: 'HIDE', holdDuelLock: true, occluderBlock: 3 };
    }
    update() {}
    _tail() {}
    _clearPath() { this.path = null; this.pi = 0; }
    _pathTo() { pathCalls++; this.path = [0, 1]; this.pi = 0; return true; }
    _steer() { return makeMove(); }
    _wet() { return false; }
  }
  installRankedBots({ BotBrain: FakeBotBrain, G, PLAYER: { jumpVel: 8.4, gravity: 25 } });
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 } });
  const brain = new FakeBotBrain(actor);

  // Tick 1: repath = 0.4 > 0 -> must NOT repath even when _rankedApproachNode === null, and must record _rankedAction === 'ride'
  brain.update(1 / 60);
  assert.equal(brain._rankedAction, 'ride');
  assert.equal(pathCalls, 0, 'exhausted path must not trigger repath while brain.repath > 0');
  assert.equal(brain._coverState.state, 'OPEN', 'steerRanked transition must fully reset _coverState');

  // Tick 2 (negative control): repath = 0 -> MUST trigger repath
  brain.repath = 0;
  brain.update(1 / 60);
  assert.ok(pathCalls >= 1, 'exhausted path must repath once brain.repath <= 0');
});

test('R4-G1.2: botCoverSelectRetreat, botCoverPreTailClearance, botCoverResetState & computeRankedDuelMaxDist (range vs anchorHoldOnly)', () => {
  const brain = {
    mode: 'retreat',
    t: 10.0,
    _terrainHoldHighGround: true,
    _coverState: {
      state: 'HIDE',
      stateT: 0.4,
      lockT: 0.6,
      holdDuelLock: true,
      occluderBlock: 7,
      hasHide: true,
      hasPeek: true,
      suppressFire: true,
      forceSquid: true,
      justTransitioned: false,
      flankTried: false,
      edgeSide: 1,
      damagedEdgeSide: 0,
      damagedEdgeT: 0,
      scanCooldown: 0,
      scanTick: 0,
      hideX: 1, hideY: 0, hideZ: 1,
      peekX: 2, peekY: 0, peekZ: 2,
      prevCharging: true,
      burstWindow: 0.95,
      lastBlockHit: 7,
    },
  };
  const actor = makeActor();
  const G = { level: { groundHeight: () => 0 }, physics: { los: () => false } };
  botCoverSelectRetreat(brain, G, actor);
  assert.equal(brain._coverState.state, 'OPEN', 'botCoverSelectRetreat must reset stale cover state');
  assert.equal(brain._coverState.holdDuelLock, false);

  // Post-mode clearance in refill uses exact (brain, G, actor, dt, move, it) arg order
  brain._coverState.state = 'PEEK_OUT';
  brain._coverState.holdDuelLock = true;
  brain.mode = 'refill';
  botCoverPreTailClearance(brain, G, actor, 1 / 60, makeMove(1, 0, 0), actor.intent);
  assert.equal(brain._coverState.state, 'OPEN', 'refill mode must clear stale cover state');

  // botCoverResetState clears prevCharging, occluderBlock, suppressFire, and _terrainHoldHighGround
  brain._coverState.state = 'HIDE';
  brain._coverState.prevCharging = true;
  brain._coverState.occluderBlock = 5;
  brain._coverState.suppressFire = true;
  brain._terrainHoldHighGround = true;
  botCoverResetState(brain);
  assert.equal(brain._coverState.state, 'OPEN');
  assert.equal(brain._coverState.occluderBlock, -1);
  assert.equal(brain._coverState.suppressFire, false);
  assert.equal(brain._terrainHoldHighGround, false);

  // Non-defend actions (paint/collect/ride) retain long-range duelMaxDist for Chargers, but anchorHoldOnly is defend-only
  const chargerProfile = { family: 'charger', effectiveRange: 25, isChargeWeapon: true };
  const snapClear = { hasTarget: true, visible: true, muzzleClear: true, aimRayClipsWall: false };
  const defendRes = computeRankedDuelMaxDist(15, chargerProfile, snapClear, 'defend', 18);
  assert.equal(defendRes.anchorHoldOnly, true);
  assert.ok(defendRes.maxDist <= 22 && defendRes.maxDist > 15);
  const paintRes = computeRankedDuelMaxDist(15, chargerProfile, snapClear, 'paint', 18);
  assert.ok(paintRes.maxDist > 15, 'Charger in paint action must still duel enemies within 22m');
  assert.equal(paintRes.anchorHoldOnly, false, 'paint action must not trigger stationary anchorHoldOnly');
});

test('R4-G1.3: botCoverTailFireGuard L4 early return when !it.fire skips G.physics.segment and resets timer', () => {
  let segmentCalls = 0;
  const G = {
    physics: {
      segment(_a, _b, out) {
        segmentCalls++;
        out.hit = true;
        out.dist = 0.5;
        out.normal.set(0, 0, -1);
        out.point.set(0, 1, 0.5);
        return out;
      },
    },
    match: { ranked: false },
  };
  const brain = {
    mode: 'fight',
    _splatlingWallClipT: 0.20,
    _perception: { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 } },
  };
  const actor = makeActor();
  const it = { fire: false, squid: false };
  botCoverTailFireGuard(brain, G, actor, it, 10, 1 / 60);
  assert.equal(segmentCalls, 0, 'L4 early return must skip segment raycasts when it.fire is false');
  assert.equal(brain._splatlingWallClipT, 0, 'L4 early return must reset _splatlingWallClipT');

  // Negative control: when it.fire === true, segment IS called and wall shot IS blocked
  it.fire = true;
  botCoverTailFireGuard(brain, G, actor, it, 10, 1 / 60);
  assert.ok(segmentCalls >= 1, 'segment must be called when it.fire is true');
  assert.equal(it.fire, false, 'wall-clipped shot must be blocked');
});

test('R4-G2.1: _combatPaintIntent protects fight-mode paint without leaking into Ranked mode, still blocks <1.35m wall', () => {
  const actor = makeActor({
    yaw: 0,
    pitch: -0.2,
    weapon: { id: 'shooter', kind: 'shooter', behaviorKind: 'shooter', range: 14 },
  });
  const snap = {
    hasTarget: true,
    visible: false,
    muzzleClear: false,
    aimRayClipsWall: false,
    pos: { x: 0, y: 0, z: 10 },
    lastSeenPos: { x: 0, y: 0, z: 10 },
    lastSeenAge: 0.5,
  };
  const brain = { mode: 'fight', _perception: snap, _combatPaintIntent: true };
  const it = { fire: true, squid: false };

  const GFar = {
    match: { ranked: false },
    physics: {
      segment(_a, _b, out) {
        out.hit = true;
        out.dist = 2.2;
        out.normal.set(0, 0, -1);
        out.point.set(0, 1.0, 2.2);
        return out;
      },
    },
  };
  botCoverTailFireGuard(brain, GFar, actor, it, 10, 1 / 60);
  assert.equal(it.fire, true, 'fight combat paint must survive >1.35m wall distance');
  assert.equal(snap.aimRayClipsWall, false, 'checkLiveMuzzleWallClip must not poison snap.aimRayClipsWall');

  // Ranked mode takeover must NOT inherit native fight _combatPaintIntent to bypass 2.2m wall
  brain.mode = 'ranked';
  brain._rankedAction = 'defend';
  botCoverTailFireGuard(brain, GFar, actor, it, 10, 1 / 60);
  assert.equal(it.fire, false, 'Ranked defend must not bypass 2.2m wall clip via fight _combatPaintIntent');

  // Close vertical wall at 0.8m (< 1.35m): fight combat paint IS blocked
  brain.mode = 'fight';
  it.fire = true;
  const GClose = {
    match: { ranked: false },
    physics: {
      segment(_a, _b, out) {
        out.hit = true;
        out.dist = 0.8;
        out.normal.set(0, 0, -1);
        out.point.set(0, 1.0, 0.8);
        return out;
      },
    },
  };
  botCoverTailFireGuard(brain, GClose, actor, it, 10, 1 / 60);
  assert.equal(it.fire, false, 'close vertical wall (<1.35m) must still block combat paint');
});

test('R4-G2.2: Splatling streaming 0.25s hysteresis, Splatana charging, real Brella canopy.open, Stringer non-charge & anti-jitter damage', () => {
  const GWall = {
    match: { ranked: false },
    physics: {
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 1.0, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1.0, z: 1.0 } };
        out.hit = true;
        out.dist = 1.0;
        out.normal.set(0, 0, -1);
        out.point.set(0, 1.0, 1.0);
        return out;
      },
    },
  };

  // 1. Splatling streaming with visible target tolerates <0.25s clip, cancels past 0.25s
  const spActor = makeActor({
    weapon: { id: 's3-spinner-hyper', kind: 'splatling', behaviorKind: 'splatling', range: 18 },
    weaponRunner: { streaming: true, charging: false, charge: 0 },
  });
  const spBrain = {
    mode: 'fight',
    _perception: { hasTarget: true, visible: true, muzzleClear: true, aimRayClipsWall: false, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 } },
    _splatlingWallClipT: 0,
  };
  const spIt = { fire: true, squid: false };
  for (let i = 0; i < 10; i++) {
    spIt.fire = true;
    spIt.squid = false;
    botCoverTailFireGuard(spBrain, GWall, spActor, spIt, 10, 1 / 60);
    assert.equal(spIt.fire, true, `splatling streaming should survive brief clip at tick ${i}`);
  }
  for (let i = 0; i < 8; i++) {
    spIt.fire = true;
    spIt.squid = false;
    botCoverTailFireGuard(spBrain, GWall, spActor, spIt, 10, 1 / 60);
  }
  assert.equal(spIt.fire, false, 'splatling streaming must cancel after >=0.25s sustained wall clip');

  // 2. Splatana charging is protected in tail fire guard
  const slActor = makeActor({
    weapon: { id: 's3-saber-heavy', kind: 'splatana', behaviorKind: 'splatana', range: 12 },
    weaponRunner: { charging: true, charge: 0.4, streaming: false },
  });
  const slBrain = { mode: 'fight', _perception: { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 8 }, lastSeenPos: { x: 0, y: 0, z: 8 } } };
  const slIt = { fire: true, squid: false };
  botCoverTailFireGuard(slBrain, GWall, slActor, slIt, 8, 1 / 60);
  assert.equal(slIt.fire, true, 'splatana charging must not be suppressed');

  // 3. Real runtime Brella catalogState.canopy.open bypasses cover peek & tail fire guard
  const brActor = makeActor({
    weapon: { id: 's3-shelter-normal', kind: 'brella', behaviorKind: 'brella', range: 11 },
    weaponRunner: { catalogState: { canopy: { open: true, preparing: false, hp: 180 }, pending: false } },
  });
  const brBrain = { mode: 'fight', _perception: { hasTarget: true, visible: false, pos: { x: 0, y: 0, z: 7 }, lastSeenPos: { x: 0, y: 0, z: 7 } } };
  const brIt = { fire: true, squid: false };
  const brSnap = {
    hasTarget: true,
    visible: false,
    pos: { x: 0, y: 0, z: 7 },
    lastSeenPos: { x: 0, y: 0, z: 7 },
    lastSeenAge: 0,
    muzzleClear: false,
    aimRayClipsWall: true,
    occluderBlock: 0,
  };
  const brSt = evaluateCoverPeek(brBrain, GWall, brActor, 1 / 60, makeMove(), brIt, brSnap, { family: 'brella', effectiveRange: 11 }, { isRanked: false });
  assert.equal(brSt.state, 'OPEN', 'active Brella canopy.open must bypass cover peek');
  botCoverTailFireGuard(brBrain, GWall, brActor, brIt, 7, 1 / 60);
  assert.equal(brIt.fire, true, 'active Brella canopy.open must not be cancelled by tail fire guard');

  // 3b. Brella canopy.preparing also bypasses cover peek & tail fire guard; charging lob-capable caps wall hold at 0.45s
  const brPrepActor = makeActor({
    weapon: { id: 's3-shelter-normal', kind: 'brella', behaviorKind: 'brella', range: 11 },
    weaponRunner: { catalogState: { canopy: { open: false, preparing: true, hp: 180 }, pending: false } },
  });
  const brPrepIt = { fire: true, squid: false };
  const brPrepSt = evaluateCoverPeek({}, GWall, brPrepActor, 1 / 60, makeMove(), brPrepIt, brSnap, { family: 'brella', effectiveRange: 11 }, { isRanked: false });
  assert.equal(brPrepSt.state, 'OPEN', 'Brella canopy.preparing must bypass cover peek');
  botCoverTailFireGuard({ mode: 'fight', _perception: brSnap }, GWall, brPrepActor, brPrepIt, 7, 1 / 60);
  assert.equal(brPrepIt.fire, true, 'Brella canopy.preparing must not be cancelled by tail fire guard');

  const lobChargeActor = makeActor({
    weapon: { id: 's3-stringer-short', kind: 'stringer', behaviorKind: 'stringer', range: 16 },
    weaponRunner: { charging: true, charge: 0.5 },
  });
  const lobChargeBrain = {
    mode: 'fight',
    _footPaint: false,
    _perception: {
      hasTarget: true, visible: true, muzzleClear: false, canLobOverCover: false,
      pos: { x: 0, y: 0, z: 8 }, lastSeenPos: { x: 0, y: 0, z: 8 },
    },
  };
  for (let i = 0; i < 28; i++) {
    const itC = { fire: false, squid: false };
    botCoverPostCombat(lobChargeBrain, GWall, lobChargeActor, 1 / 60, makeMove(), itC, 0, -0.1, 8, 16, false);
    assert.equal(itC.fire, true, `lob-capable charge hold <0.45s must remain protected at tick ${i}`);
  }
  const itPastCap = { fire: true, squid: false };
  botCoverPostCombat(lobChargeBrain, GWall, lobChargeActor, 1 / 60, makeMove(), itPastCap, 0, -0.1, 8, 16, false);
  assert.equal(itPastCap.fire, false, 'lob-capable charge hold >=0.45s must stop holding into wall');
  assert.equal(itPastCap.squid, true, 'lob-capable charge hold >=0.45s must cancel charge safely via squid instead of discharging into wall');

  // 4. Stringer with chargeDurationSec=0.9 from deriveCombatBallistics must NOT enter pre-charge HIDE (with real cover block & Charger positive control)
  const coverBox = {
    solid: true, grate: false, rail: false,
    center: { x: 0, y: 1, z: 3 },
    half: { x: 1.5, y: 1.5, z: 0.5 },
    aabbMin: { x: -1.5, y: -0.5, z: 2.5 },
    aabbMax: { x: 1.5, y: 2.5, z: 3.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
  };
  const GCover = {
    level: {
      blocks: [coverBox],
      groundHeight: () => 0,
      queryBlocks: () => [0],
    },
    physics: {
      los(a, b) {
        const minZ = Math.min(a.z, b.z), maxZ = Math.max(a.z, b.z);
        return !(minZ <= 3.5 && maxZ >= 2.5 && Math.abs(a.x) <= 1.5);
      },
      segment: GWall.physics.segment,
    },
  };
  const hideSnap = {
    hasTarget: true, visible: false, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 },
    lastSeenAge: 0.1, muzzleClear: false, aimRayClipsWall: true, occluderBlock: 0,
  };
  const chgWeapon = { id: 's3-charger-normal', kind: 'charger', behaviorKind: 'charger', range: 22, chargeTime: 1.0 };
  const chgActor = makeActor({ pos: { x: 0, y: 0, z: 1.8 }, weapon: chgWeapon, weaponRunner: { charging: false, charge: 0 } });
  const chgSt = evaluateCoverPeek({}, GCover, chgActor, 1 / 60, makeMove(), { fire: false, squid: false }, hideSnap, deriveCombatBallistics(chgWeapon), { isRanked: false });
  assert.equal(chgSt.state, 'HIDE', 'Charger positive control must enter pre-charge HIDE under GCover');

  const strWeapon = { id: 's3-stringer-short', kind: 'stringer', behaviorKind: 'stringer', range: 16 };
  const strProfile = deriveCombatBallistics(strWeapon);
  const strActor = makeActor({ pos: { x: 0, y: 0, z: 1.8 }, weapon: strWeapon, weaponRunner: { charging: false, charge: 0 } });
  const strSt = evaluateCoverPeek({}, GCover, strActor, 1 / 60, makeMove(), { fire: false, squid: false }, hideSnap, strProfile, { isRanked: false });
  assert.equal(strSt.state, 'OPEN', 'Stringer must not enter HIDE via chargeDurationSec');

  // 5. Anti-jitter: 5-arg call suppresses reversal when lastDamage=5.0, allows immediate reversal when lastDamage=0.05
  const jitBrain = {};
  const jitSnap = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 10 } };
  applyAntiJitterDamping(jitBrain, 1 / 60, makeMove(1, 0, 0), jitSnap, makeActor({ lastDamage: 5.0 }));
  const mBlocked = makeMove(-1, 0, 0);
  applyAntiJitterDamping(jitBrain, 1 / 60, mBlocked, jitSnap, makeActor({ lastDamage: 5.0 }));
  assert.ok(mBlocked.x > 0, `expected anti-jitter to hold +X when undamaged, got x=${mBlocked.x}`);
  const mAllowed = makeMove(-1, 0, 0);
  applyAntiJitterDamping(jitBrain, 1 / 60, mAllowed, jitSnap, makeActor({ lastDamage: 0.05 }));
  assert.ok(mAllowed.x < -0.5, `recent damage (<0.20s) must allow immediate direction reversal, got x=${mAllowed.x}`);
});

test('R4-G3.1: selectTacticalRetreatGoal rejects 8-dir water-edge spots & unreachable nav nodes without losing inland candidates', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 } });
  const threat = { x: 0, y: 0, z: 8 };
  const snap = { hasTarget: true, visible: true, pos: threat, lastSeenPos: threat };
  const brain = {
    strafe: 1,
    _wet(x, _z, _y) {
      return x > 2.0;
    },
  };
  const G = {
    level: { groundHeight: () => 0 },
    physics: {
      los(a, _b) {
        return Math.abs(a.x) < 2.5;
      },
      bodyFits: () => true,
    },
    nav: {
      nodes: [{ x: -3.2, y: 0, z: 0 }],
      nearest(p) {
        if (p.x < 0) {
          this.nodes[0].x = p.x;
          this.nodes[0].y = p.y;
          this.nodes[0].z = p.z;
          return 0;
        }
        return -1;
      },
    },
  };
  const out = { x: 0, y: 0, z: 0 };
  const ok = selectTacticalRetreatGoal(brain, G, actor, snap, out);
  assert.equal(ok, true);
  assert.ok(out.x < 0, `must select dry nav-reachable -X spot, got x=${out.x.toFixed(2)}`);
  assert.ok(!brain._wet(out.x + 1.0, out.z, out.y), 'selected spot must pass 1.0m water margin');
});

test('R4-G3.2: clampCombatMoveClearance blocks low-lip jump into 1.5m/1.9m/2.4m water and filters wet wall slides', () => {
  const actor = makeActor({ pos: { x: 0, y: 1.0, z: 0 }, grounded: true });
  const lipPhysics = {
    raycast(o, _d, _max, out) {
      if (o.y < 1.5) {
        out.hit = true;
        out.dist = 0.4;
        out.normal.set(-1, 0, 0);
      } else {
        out.hit = false;
      }
      return out;
    },
  };
  const brain = {
    mode: 'fight',
    jumpCd: 0,
    _nearWater: () => false,
    _wet(x, _z, _y) {
      return x >= 2.2; // Water starts at x=2.2m (jump landing inertial zone)
    },
  };
  const move = makeMove(1, 0, 0);
  const it = { jump: false, squid: false };
  clampCombatMoveClearance(brain, { physics: lipPhysics, level: { groundHeight: () => 1.0 } }, actor, move, it, 0.01, 1 / 60, false);
  assert.equal(it.jump, false, 'must NOT jump over low lip when 2.4m landing zone is water');

  // Vertical wall (chestWall && kneeWall): must filter out wet slide tangent (+Z wet, -Z dry)
  const wallPhysics = {
    raycast(_o, d, _max, out) {
      if (d.x > 0.5) {
        out.hit = true;
        out.dist = 0.4;
        out.normal.set(-1, 0, 0);
      } else {
        out.hit = false;
      }
      return out;
    },
  };
  const slideBrain = {
    mode: 'fight',
    strafe: 1,
    _nearWater: () => false,
    _wet: (_x, z, _y) => z > 0.3, // +Z tangent is wet, -Z tangent is dry
  };
  const slideMove = makeMove(1, 0, 0.1);
  clampCombatMoveClearance(slideBrain, { physics: wallPhysics, level: { groundHeight: () => 1.0 } }, actor, slideMove, { jump: false, squid: false }, 0.01, 1 / 60, false);
  assert.ok(slideMove.z < -0.1, `vertical wall slide must reject wet +Z tangent and pick dry -Z, got z=${slideMove.z}`);

  // _lipStallCount >= 2 releases lip-jump block, sustains wall slide without resetting mid-slide, and resets once unstalled
  const stallBrain = { mode: 'fight', jumpCd: 1.0, _lipStallCount: 2, _nearWater: () => false, _wet: () => false };
  const stallMove = makeMove(1, 0, 0);
  clampCombatMoveClearance(stallBrain, { physics: lipPhysics, level: { groundHeight: () => 1.0 } }, actor, stallMove, { jump: false, squid: false }, 0.0, 1 / 60, false);
  assert.equal(stallBrain._lipStallCount, 2, '_lipStallCount must stay >= 2 while sliding along lip');
  assert.ok(Math.abs(stallMove.z) > 0.1 || stallMove.x < 0.5, 'fallthrough must redirect movement away from lip');
});

test('R4-G3.3: evaluateElevationPosture releases anchor after 1.50s lip-clip and escapes inward on narrow perch', () => {
  const brain = { t: 1.0, strafe: 1 };
  const actor = makeActor({ pos: { x: 0, y: 3.0, z: 0 }, grounded: true });
  const snap = {
    hasTarget: true,
    visible: true,
    muzzleClear: false,
    pos: { x: 0, y: 0, z: 12 },
    lastSeenPos: { x: 0, y: 0, z: 12 },
  };
  const flatG = { level: { groundHeight: () => 3.0 } };

  let held = true;
  for (let i = 0; i < 65; i++) {
    held = evaluateElevationPosture(brain, flatG, actor, snap, makeMove(), 12, 24.0, 1 / 60);
  }
  assert.equal(held, true, 'anchor still holds at 1.08s');
  for (let i = 0; i < 35; i++) {
    held = evaluateElevationPosture(brain, flatG, actor, snap, makeMove(), 12, 24.0, 1 / 60);
  }
  assert.equal(held, false, 'anchor must release after >1.50s continuous lip clip');

  const narrowG = {
    level: {
      groundHeight(x, z) {
        return z <= -0.25 && Math.abs(x) <= 0.35 ? 3.0 : 0.0;
      },
    },
  };
  const perchBrain = { t: 2.0, strafe: 1 };
  const perchMove = makeMove(0, 0, 1);
  const clearSnap = { ...snap, muzzleClear: true };
  evaluateElevationPosture(perchBrain, narrowG, actor, clearSnap, perchMove, 12, 14.0, 1 / 60);
  assert.ok(perchMove.z < -0.3, `narrow perch must steer inward (-Z) instead of freezing, got (${perchMove.x.toFixed(2)}, ${perchMove.z.toFixed(2)})`);
});

test('R4-G3.4: scoreCoverSpot hard-rejects _wet spots & water-edge margins, and penalizes water behind spot', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 } });
  const threat = { x: 0, y: 0, z: 10 };
  const makeG = (backSafe) => ({
    PLAYER: { fallDeathY: -1.5 },
    level: {
      groundHeight(x, z) {
        if (!backSafe && z < -1.0) return -5.0;
        return 0;
      },
    },
    physics: {
      bodyFits: () => true,
      los: () => false,
    },
  });
  const safeScore = scoreCoverSpot(makeG(true), actor, threat, 1.0, 0, 0, true, false);
  const unsafeScore = scoreCoverSpot(makeG(false), actor, threat, 1.0, 0, 0, true, false);
  assert.ok(safeScore - unsafeScore >= 9.0, `expected >=9.0 score gap between safe and water-backed cover, got ${(safeScore - unsafeScore).toFixed(2)}`);

  const wetReject = scoreCoverSpot(makeG(true), actor, threat, 1.0, 0, 0, true, false, null, {
    brain: { _wet: (x) => x > 1.5 },
  });
  assert.equal(wetReject, -Infinity, 'scoreCoverSpot must hard-reject spots within 0.85m of _wet');
});

test('R4-G2.3: bot-cover-combat-adapter.mjs captures _combatPaintIntent around botApplyTurfCombatPaint without touching bot-turf-paint.mjs', () => {
  const adapterSrc = fs.readFileSync(new URL('../bot-cover-combat-adapter.mjs', import.meta.url), 'utf8');
  assert.ok(adapterSrc.includes('this._combatPaintIntent = botCoverDetectCombatPaintIntent('), 'adapter must capture _combatPaintIntent');
});

test('R4-C1.1: rankedUpdate preserves retreat without anchorHoldOnly freeze, resets cover on death, and gates pathExhausted in zones:defend', () => {
  let pathCalls = 0;
  let lastTailMoveX = 0;
  const fakeNav = {
    nodes: [{ id: 0, x: 0, y: 0, z: 0 }, { id: 1, x: 2, y: 0, z: 0 }],
    adj: [[{ to: 1, c: 2 }], [{ to: 0, c: 2 }]],
    valid: new Uint8Array([1, 1]),
    validIds: [0, 1],
    cells: [[0, 1]],
    nx: 1,
    nz: 1,
    nearest: () => 0,
    path: () => { pathCalls++; return [0, 1]; },
  };
  const engine = {
    mode: 'zones',
    frame: { actors: [], inputs: {} },
    rule: {
      botGoal: () => ({ action: 'defend', pos: { x: 2, y: 0, z: 0 } }),
    },
  };
  const G = {
    nav: fakeNav,
    physics: { raycast: () => null, los: () => true },
    level: { groundHeight: () => 0 },
    paint: { sample: () => 1 },
    match: { ranked: engine },
  };
  const enemy = makeActor({ id: 2, team: 2, pos: { x: 0, y: 0, z: 18 } });
  class FakeBotBrain {
    constructor(a) {
      this.a = a;
      this.mode = 'retreat';
      this.t = 5.0;
      this.path = [0];
      this.pi = 1;
      this.repath = 0.5;
      this.jumpCd = 0;
      this.noProg = 0;
      this.target = enemy;
      this.seeTimer = 1.0;
      this._perception = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 18 }, lastSeenPos: { x: 0, y: 0, z: 18 } };
      this._rankedPathRef = this.path;
      this._rankedGoalKey = 'defend:2.0:0.0:0.0';
      this._rankedGoalPos = { x: 2, y: 0, z: 0 };
      this._terrainHoldHighGround = true;
      this._coverState = { state: 'HIDE', holdDuelLock: true, occluderBlock: 3 };
    }
    update() {
      const m = makeMove(-1, 0, 0);
      this._tail(0, m, 0, 0, false, false, false, false);
    }
    _tail(_dt, move) { lastTailMoveX = move.x; }
    _clearPath() { this.path = null; this.pi = 0; }
    _pathTo() { pathCalls++; this.path = [0, 1]; this.pi = 0; return true; }
    _steer() { return makeMove(); }
    _wet() { return false; }
  }
  installRankedBots({ BotBrain: FakeBotBrain, G, PLAYER: { jumpVel: 8.4, gravity: 25 } });
  const chargerActor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: Math.PI / 2, aimPitch: 0,
    weapon: { id: 's3-charger-normal', kind: 'charger', behaviorKind: 'charger', range: 22, catalogRecord: { family: 'charger', matchmakingRange: 22 } },
  });
  const brain = new FakeBotBrain(chargerActor);

  // 1. Retreat must be preserved through native tail without anchorHoldOnly zeroing movement
  brain.update(1 / 60);
  assert.equal(brain.mode, 'retreat', 'rankedUpdate must not abort retreat into steerRanked');
  assert.equal(lastTailMoveX, -1, 'anchorHoldOnly must not freeze retreating Charger');

  // 2. Non-tower:ride (zones:defend) must still gate pathExhausted behind brain.repath <= 0
  brain.mode = 'ranked';
  brain.target = null;
  brain.update(1 / 60);
  assert.equal(pathCalls, 0, 'zones:defend exhausted path must not repath while brain.repath > 0');

  // 3. Death (!actor.alive) must reset _coverState & _terrainHoldHighGround
  brain._coverState = { state: 'HIDE', holdDuelLock: true, occluderBlock: 4 };
  brain._terrainHoldHighGround = true;
  chargerActor.alive = false;
  brain.update(1 / 60);
  assert.equal(brain._coverState.state, 'OPEN', 'death must reset _coverState');
  assert.equal(brain._terrainHoldHighGround, false, 'death must reset _terrainHoldHighGround');
});

test('R4-A3.1: Snipewriter/tap-shot (!charging && !streaming && it.fire) hits tail wall-clip guard, and adapter captures buzzer-beater release when wantPitch <= -0.06', () => {
  const GWall = {
    match: { ranked: { mode: 'zones' } },
    physics: {
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 1.0, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1.0, z: 1.0 } };
        out.hit = true; out.dist = 1.0; out.normal.set(0, 0, -1); out.point.set(0, 1.0, 1.0);
        return out;
      },
    },
  };
  const swActor = makeActor({
    weapon: { id: 's3-charger-pencil', kind: 'charger', behaviorKind: 'charger', range: 24 },
    weaponRunner: { charging: false, streaming: false, charge: 0, catalogState: { rounds: 5 } },
  });
  const swBrain = {
    mode: 'ranked',
    _rankedAction: 'defend',
    _perception: { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 } },
  };
  const swIt = { fire: true, squid: false };
  botCoverTailFireGuard(swBrain, GWall, swActor, swIt, 12, 1 / 60);
  assert.equal(swIt.fire, false, 'Snipewriter loaded round (!charging && !streaming) must be blocked by wall-clip guard');

  const fakeCode = [
    '    if (!a.alive) { it.move.set(0, 0, 0); it.fire = it.squid = it.sub = it.jump = it.special = false; this.path = null; this.target = null; this.hasLastSeen = false; this._wasDead = true; this.mvMag = 0; return; }',
    '    this.react -= 0.2;\n  }',
    '    if (this.target && this.seeTimer > 1 + 1e-9) { this.lastSeenPos.copy(this.target.pos); this.hasLastSeen = true; this._lastSeenForm = this.target.form; }',
    '        if (Number.isFinite(dropY)) this._chargerDropGroundY = NaN;\n      }\n    }',
    '    else if (!this.target) this.hasLastSeen = false;',
    '        _wctx.enemyVisible = enemyVisible;',
    '        const _weakAim = botWeakWeaponCombat(this, G, a, dt, move, _wctx);',
    '        if (_weakAim) { wantYaw = _weakAim.wantYaw; wantPitch = _weakAim.wantPitch; }',
    '        wantPitch = botApplyTurfCombatPaint(this, G, a, dt, move, wantMove, wantYaw, wantPitch, dist, range, inkFrac);',
    '        // retreat: swim away through own ink, keep eyes on the threat\n        it.squid = true;',
    '      }\n    }\n    this._tail(dt, move, wantYaw, wantPitch, aimDist, wantMove);\n  }',
    '  _pickRetreat() {\n    const a = this.a, t = this._trackedTarget();',
    "    g.pos.copy(this.lastSeenPos); g.vel.set(0, 0, 0); g.form = this._lastSeenForm === 'squid' ? 'human' : (this._lastSeenForm || 'kid');\n    return g;",
    '        if (this.lostTimer > 2.5 || this.target.pos.distanceTo(a.pos) > aw + 6) this.target = null;',
    '      if (o === a || !o.alive || Math.abs(o.pos.y - a.pos.y) > 1.2) continue;',
    '    const specialControl = driveCanonicalBotSpecial(a, it, dt, this.target, {',
    'this._pathTo(this.target.pos, 0.6);',
    '    a.aimYaw = this.aimYaw; a.aimPitch = this.aimPitch;',
  ].join('\n') + '\n';
  const transformed = adaptBotCoverCombat('src/game/bots.js', fakeCode, (src, find, rep, label) => {
    const idx = src.indexOf(find);
    assert.notEqual(idx, -1, `missing anchor: ${label || find}`);
    return src.slice(0, idx) + rep + src.slice(idx + find.length);
  });
  assert.ok(transformed.includes('botCoverDetectCombatPaintIntent(this, G, a, it, _preCpFire, _preCpPitch, wantPitch, dist, range, inkFrac)'), 'adapter must capture charger buzzer-beater release even when wantPitch <= -0.06');
});

test('R4-A4.1: Charger/Splatling HIDE pre-charging (wr.charging === false, it.fire === true) is preserved by botCoverTailFireGuard', () => {
  const GWall = {
    physics: {
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 1.0, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1.0, z: 1.0 } };
        out.hit = true; out.dist = 1.0; out.normal.set(0, 0, -1); out.point.set(0, 1.0, 1.0);
        return out;
      },
    },
  };
  const chActor = makeActor({
    weapon: { id: 's3-charger-normal', kind: 'charger', behaviorKind: 'charger', range: 22 },
    weaponRunner: { charging: false, streaming: false, charge: 0 },
  });
  const chBrain = {
    mode: 'fight',
    _coverState: { state: 'HIDE' },
    _perception: { hasTarget: true, visible: false, pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 } },
  };
  const chIt = { fire: true, squid: false };
  botCoverTailFireGuard(chBrain, GWall, chActor, chIt, 12, 1 / 60);
  assert.equal(chIt.fire, true, 'Charger HIDE pre-charge (wr.charging=false) must not be cleared by tail fire guard');
});

test('R4-C4.1: High-ground hold without ledge clamp preserves anti-jitter dwellT accumulation while active ledge clamp sets _terrainLedgeClamped', () => {
  const GFlat = {
    level: { groundHeight: () => 3.0 },
    physics: { raycast: () => null },
  };
  const actor = makeActor({ pos: { x: 0, y: 3.0, z: 0 }, grounded: true });
  const brain = {
    mode: 'fight',
    strafe: 1,
    _coverTick: 1,
    _perception: { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 } },
  };
  const move = makeMove(1, 0, 0);
  // 1. Evaluate elevation on safe high ground -> _terrainHoldHighGround=true, _terrainLedgeClamped=false
  evaluateElevationPosture(brain, GFlat, actor, brain._perception, move, 12, 22, 1 / 60);
  assert.equal(brain._terrainHoldHighGround, true);
  assert.equal(brain._terrainLedgeClamped, false);

  // 2. Feed 50 ticks (0.83s > 0.70s) into botCoverPreTailClearance -> dwellT must accumulate (not pinned to 0)
  for (let i = 2; i <= 52; i++) {
    brain._coverTick = i;
    const m = makeMove(1, 0, 0);
    botCoverPreTailClearance(brain, GFlat, actor, 1 / 60, m, { fire: false, squid: false });
  }
  assert.ok(brain._jitterState && brain._jitterState.dwellT >= 0.70, `expected dwellT >= 0.70 on safe high ground, got ${brain._jitterState?.dwellT}`);
});

test('R4-C4.2: selectTacticalRetreatGoal skips A*-unreachable Top-1 candidate and picks reachable Top-2/Top-3', () => {
  const G = {
    level: { groundHeight: (x, z) => (x < 0 ? 0 : 0) },
    physics: {
      los: () => false,
      bodyFits: () => true,
      raycast: () => null,
    },
    nav: {

      nearest(p) {
        if (Math.hypot(p.x, p.z) < 2) return 0;
        if (p.x < -2.0) return 1;
        return 2;
      },
      path(from, to) {
        if (from === 0 && to === 1) return null; // Top-1 unreachable
        return [from, to];
      },
    },
  };
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 } });
  const brain = {
    strafe: 1,
    _wet: () => false,
    _perception: { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 } },
  };
  const out = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
  const ok = selectTacticalRetreatGoal(brain, G, actor, brain._perception, out);
  assert.equal(ok, true, 'must find reachable fallback when Top-1 is A*-unreachable');
  assert.ok(G.nav.nearest(out, 1.0) !== 1, 'must not pick A*-unreachable node 1');
});

test('R6-A1.1: Non-main-weapon active specials (!specialAllowsMain) bypass botCoverPostCombat, botCoverPreTailClearance, and botCoverTailFireGuard', () => {
  const GWall = {
    level: { groundHeight: () => 0 },
    physics: {
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 1.0, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1.0, z: 1.0 } };
        out.hit = true; out.dist = 1.0; out.normal.set(0, 0, -1); out.point.set(0, 1.0, 1.0);
        return out;
      },
      raycast: () => null,
    },
  };
  const spActor = makeActor({
    weapon: { id: 's3-shooter-normal', kind: 'shooter', behaviorKind: 'shooter', range: 12 },
    specialActive: { id: 'trizooka', t: 1.0 },
  });
  const spBrain = {
    mode: 'fight',
    _coverState: { state: 'HIDE', holdDuelLock: true },
    _terrainHoldHighGround: true,
    _perception: { hasTarget: true, visible: false, pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 } },
  };
  const spMove = makeMove(0.5, 0, 0.5);
  const spIt = { fire: true, squid: false };
  const aimRes = botCoverPostCombat(spBrain, GWall, spActor, 1 / 60, spMove, spIt, 0, 0, 12, 12, false);
  assert.equal(aimRes, null, 'trizooka must bypass botCoverPostCombat');
  assert.equal(spBrain._coverState.state, 'OPEN', 'special bypass must reset cover state');
  assert.equal(spBrain._terrainHoldHighGround, false, 'special bypass must reset high-ground hold');
  assert.equal(spMove.x, 0.5, 'special bypass must preserve special movement');

  botCoverPreTailClearance(spBrain, GWall, spActor, 1 / 60, spMove, spIt);
  assert.equal(spMove.x, 0.5, 'special bypass must preserve movement in botCoverPreTailClearance');

  botCoverTailFireGuard(spBrain, GWall, spActor, spIt, 12, 1 / 60);
  assert.equal(spIt.fire, true, 'trizooka special fire must not be cancelled by main-weapon wall-clip guard');

  // Killer Wail 5.1 past 40F (>= 40/60s) allows main weapon -> still guarded
  const kwActor = makeActor({
    weapon: { id: 's3-shooter-normal', kind: 'shooter', behaviorKind: 'shooter', range: 12 },
    specialActive: { id: 'killerWail', t: 1.0 },
  });
  const kwIt = { fire: true, squid: false };
  botCoverTailFireGuard(spBrain, GWall, kwActor, kwIt, 12, 1 / 60);
  assert.equal(kwIt.fire, false, 'Killer Wail post-40F allows main weapon and remains guarded');

  // botCoverRankedDuelParams must also bypass anchorHoldOnly & holdDuelLock when !specialAllowsMain(actor)
  const spSplatActor = makeActor({
    weapon: { id: 's3-charger-normal', kind: 'charger', behaviorKind: 'charger', range: 22 },
    specialActive: { id: 'kraken', t: 0.5 },
  });
  const spDuelBrain = {
    _coverState: { holdDuelLock: true },
    _perception: { hasTarget: true, visible: true, muzzleClear: true },
  };
  const duelRes = botCoverRankedDuelParams(spDuelBrain, 12, 'defend', spSplatActor, 16);
  assert.equal(duelRes.anchorHoldOnly, false, 'active special must not freeze special navigation via anchorHoldOnly');
  assert.equal(duelRes.holdDuelLock, false, 'active special must not enforce holdDuelLock');
  assert.equal(spDuelBrain._rankedAnchorHoldOnly, false);
});

test('R9-ENV.1: scoreCoverSpot invokes brain._wet with brain as receiver (nativeCombatWet compatibility)', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, team: 0 });
  let sawSelf = false;
  const brain = {
    a: actor,
    _wet(x, _z, _y) {
      if (!this || !this.a) throw new TypeError("Cannot read properties of undefined (reading 'a')");
      sawSelf = true;
      return x > 3.0;
    },
  };
  const G = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: { bodyFits: () => true, los: () => true },
    paint: { regionStats: () => ({ n: 1, own: 0.5, empty: 0.5, enemy: 0 }) },
  };
  const sc = scoreCoverSpot(G, actor, { x: 8, y: 0, z: 0 }, 1.5, 0, 0.5, false, false, null, { brain });
  assert.ok(sawSelf, 'brain._wet must be invoked with brain receiver');
  assert.ok(Number.isFinite(sc), 'valid dry spot with receiver-bound _wet must score finitely');
  const wetSc = scoreCoverSpot(G, actor, { x: 8, y: 0, z: 0 }, 3.5, 0, 0.5, false, false, null, { brain });
  assert.equal(wetSc, -Infinity, 'outward/spot _wet check must still reject wet spot');
});

test('R10-A1.1: isLobCapable charge weapon resets _chargeHoldWallT when cover clears or charge finishes', () => {
  const stringerActor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-stringer-short', kind: 'stringer', behaviorKind: 'stringer', range: 14, lob: true },
    weaponRunner: { charging: true, charge: 0.5, streaming: false, rolling: false },
  });
  const GClear = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: {
      los: (_a, _b) => true,
      segment: () => ({ hit: false }),
      bodyFits: () => true,
    },
    paint: { regionStats: () => ({ n: 1, own: 1, empty: 0, enemy: 0 }) },
  };
  const GWall = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: {
      los: (a, b) => (a.x === 0 && b.x === 8 ? true : false),
      segment: () => ({ hit: true, point: { x: 0.6, y: 1.0, z: 0 }, normal: { x: -1, y: 0, z: 0 }, dist: 0.6 }),
      bodyFits: () => true,
    },
    paint: { regionStats: () => ({ n: 1, own: 1, empty: 0, enemy: 0 }) },
  };
  const enemy = makeActor({ pos: { x: 8, y: 0, z: 0 }, team: 1 });
  const brain = {
    mode: 'fight',
    target: enemy,
    seeTimer: 1.2,
    react: 0,
    _chargeHoldWallT: 0.35,
    _perception: { hasTarget: true, visible: true, muzzleClear: false, canLobOverCover: false, dist: 8, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  // When muzzleClear becomes true (peeked out), _chargeHoldWallT must reset to 0
  brain._perception.muzzleClear = true;
  const it = { fire: true, squid: false };
  botCoverPostCombat(brain, GClear, stringerActor, 1 / 60, { x: 0, y: 0, z: 0 }, it, 0, 0, 8, false);
  assert.equal(brain._chargeHoldWallT, 0, 'peeking clear with isLobCapable must reset _chargeHoldWallT');

  // Even if charge finishes while occluded on next tick, full 0.45s grace must apply from 0
  brain._perception.muzzleClear = false;
  stringerActor.weaponRunner.charging = true;
  const it2 = { fire: true, squid: false };
  botCoverPostCombat(brain, GWall, stringerActor, 1 / 60, { x: 0, y: 0, z: 0 }, it2, 0, 0, 8, false);
  assert.equal(it2.fire, true, 'fresh occlusion after reset must preserve 0.45s charge hold grace');
  assert.ok(brain._chargeHoldWallT > 0 && brain._chargeHoldWallT < 0.05);
});

test('R11-A1.1: Snipewriter with loaded rounds (> 0) in HIDE state is still blocked by wall-clip guards', () => {
  const snipeActor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-charger-pencil', kind: 'charger', behaviorKind: 'charger', range: 22, chargeDurationSec: 1.0 },
    weaponRunner: { charging: false, charge: 0, streaming: false, rolling: false, catalogState: { rounds: 5 } },
  });
  const GWall = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: {
      los: () => true,
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 0.6, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1.0, z: 0.6 } };
        out.hit = true; out.dist = 0.6; out.normal.set(0, 0, -1); out.point.set(0, 1.0, 0.6);
        return out;
      },
      bodyFits: () => true,
    },
    paint: { regionStats: () => ({ n: 1, own: 1, empty: 0, enemy: 0 }) },
  };
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10 }, team: 1 });
  const brain = {
    mode: 'fight',
    target: enemy,
    seeTimer: 1.2,
    react: 0,
    _coverState: { state: 'HIDE' },
    _perception: { hasTarget: true, visible: true, muzzleClear: false, canLobOverCover: false, dist: 10, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const it1 = { fire: true, squid: false };
  botCoverPostCombat(brain, GWall, snipeActor, 1 / 60, { x: 0, y: 0, z: 0 }, it1, 0, 0, 10, false);
  assert.equal(it1.fire, false, 'Snipewriter loaded tap-shot in HIDE must not bypass botCoverPostCombat wall-clip guard');

  const it2 = { fire: true, squid: false };
  botCoverTailFireGuard(brain, GWall, snipeActor, it2, 10, 1 / 60);
  assert.equal(it2.fire, false, 'Snipewriter loaded tap-shot in HIDE must not bypass botCoverTailFireGuard');
});

test('R11-A1.2: Direct-fire charge weapon resets _chargeHoldWallT when peeking clear while charging', () => {
  const chargerActor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-charger-normal', kind: 'charger', behaviorKind: 'charger', range: 22, chargeDurationSec: 1.0 },
    weaponRunner: { charging: true, charge: 0.85, streaming: false, rolling: false },
  });
  const GClear = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: {
      los: () => true,
      segment(_a, _b, out) {
        if (!out) return { hit: false };
        out.hit = false;
        return out;
      },
      bodyFits: () => true,
    },
    paint: { regionStats: () => ({ n: 1, own: 1, empty: 0, enemy: 0 }) },
  };
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10 }, team: 1 });
  const brain = {
    mode: 'fight',
    target: enemy,
    seeTimer: 1.2,
    react: 0,
    _chargeHoldWallT: 0.35,
    _perception: { hasTarget: true, visible: true, muzzleClear: true, dist: 10, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const it = { fire: true, squid: false };
  botCoverTailFireGuard(brain, GClear, chargerActor, it, 10, 1 / 60);
  assert.equal(brain._chargeHoldWallT, 0, 'peeking clear while charging must reset _chargeHoldWallT');
});

test('R12-B1.1: Grounded tower rider with visible enemy is not silenced by central towerPoleBlock muzzle clip, while external stage wall still blocks', () => {
  const towerActor = makeActor({
    pos: { x: 0, y: 2.0, z: 0 },
    team: 0,
    ground: { hit: true, block: 10 },
    weapon: { id: 's3-shooter-normal', kind: 'shooter', behaviorKind: 'shooter', range: 12 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 2.0, z: 8 }, team: 1 });
  const GPole = {
    match: { rankedWorld: { towerBlockId: 10, towerPoleBlockId: 11 } },
    level: {
      groundHeight: () => 0,
      fallDeathY: -10,
      blocks: { 10: { id: 10, tag: 'ranked-tower' }, 11: { id: 11, tag: 'ranked-tower-pole' }, 25: { id: 25, tag: 'stage-wall' } },
    },
    physics: {
      los: () => true,
      segment(a, _b, out) {
        if (a.z < 0.8) {
          const d = Math.max(0.05, 0.7 - a.z);
          if (!out) return { hit: true, dist: d, block: 11, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 2.9, z: a.z + d } };
          out.hit = true; out.dist = d; out.block = 11; out.normal.set(0, 0, -1); out.point.set(0, 2.9, a.z + d);
          return out;
        }
        if (!out) return { hit: false, dist: Infinity, block: -1, normal: { x: 0, y: 0, z: 0 } };
        out.hit = false; out.dist = Infinity; out.block = -1;
        return out;
      },
      bodyFits: () => true,
    },
    paint: { regionStats: () => ({ n: 1, own: 1, empty: 0, enemy: 0 }) },
  };
  const brain = {
    mode: 'fight',
    target: enemy,
    seeTimer: 1.2,
    react: 0,
    _perception: { hasTarget: true, visible: true, muzzleClear: true, dist: 8, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const itPole = { fire: true, squid: false };
  botCoverPostCombat(brain, GPole, towerActor, 1 / 60, { x: 0, y: 0, z: 0 }, itPole, 0, 0, 8, 12, true);
  assert.equal(itPole.fire, true, 'tower rider with visible enemy must not be silenced by central towerPoleBlock');
  botCoverTailFireGuard(brain, GPole, towerActor, itPole, 8, 1 / 60);
  assert.equal(itPole.fire, true, 'tail fire guard must not silence visible tower rider on towerPoleBlock');

  // External stage wall (block 25) must still block tower rider fire
  const GStageWall = {
    ...GPole,
    physics: {
      ...GPole.physics,
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 0.8, block: 25, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 2.9, z: 0.8 } };
        out.hit = true; out.dist = 0.8; out.block = 25; out.normal.set(0, 0, -1); out.point.set(0, 2.9, 0.8);
        return out;
      },
    },
  };
  const itWall = { fire: true, squid: false };
  botCoverPostCombat(brain, GStageWall, towerActor, 1 / 60, { x: 0, y: 0, z: 0 }, itWall, 0, 0, 8, 12, true);
  assert.equal(itWall.fire, false, 'external stage wall must still block tower rider fire');
});

test('R12-B1.2: Clam Blitz carrier (mode=ranked, _rankedAction=carry) Layer-2 floor paint uses 1.35m guardDist instead of full target dist', () => {
  const clamActor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-shooter-normal', kind: 'shooter', behaviorKind: 'shooter', range: 12 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10 }, team: 1 });
  // Wall at 4.0m (far beyond 1.35m floor paint reach, but closer than 10m enemy)
  const GFarWall = {
    physics: {
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 4.0, block: 5, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1.0, z: 4.0 } };
        out.hit = true; out.dist = 4.0; out.block = 5; out.normal.set(0, 0, -1); out.point.set(0, 1.0, 4.0);
        return out;
      },
    },
  };
  const brain = {
    mode: 'ranked',
    _rankedAction: 'carry',
    _rankedCarrier: false,
    aimYaw: 0,
    aimPitch: -0.2,
    _perception: { hasTarget: true, visible: true, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const it = { fire: true, squid: false };
  botCoverTailFireGuard(brain, GFarWall, clamActor, it, 10, 1 / 60);
  assert.equal(it.fire, true, 'Clam carrier painting floor at feet must not be blocked by distant 4.0m wall');

  // Close wall (< 1.35m) must still block
  const GCloseWall = {
    physics: {
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 0.7, block: 5, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1.0, z: 0.7 } };
        out.hit = true; out.dist = 0.7; out.block = 5; out.normal.set(0, 0, -1); out.point.set(0, 1.0, 0.7);
        return out;
      },
    },
  };
  const itClose = { fire: true, squid: false };
  botCoverTailFireGuard(brain, GCloseWall, clamActor, itClose, 10, 1 / 60);
  assert.equal(itClose.fire, false, 'Close vertical wall (<1.35m) must still block Clam carrier fire');
});

test('R13-A1: Undercover Brella (continuous: true) with open canopy is still blocked by wall-clip guards', () => {
  const ucActor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-brella-undercover', kind: 'brella', behaviorKind: 'brella', range: 11, catalogRecord: { family: 'brella', parameters: { WeaponParam: { CanopyContinuous: true } } } },
    weaponRunner: { charging: false, streaming: false, catalogState: { canopy: { open: true, continuous: true } } },
  });
  const GWall = {
    physics: {
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 0.7, block: 5, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1.0, z: 0.7 } };
        out.hit = true; out.dist = 0.7; out.block = 5; out.normal.set(0, 0, -1); out.point.set(0, 1.0, 0.7);
        return out;
      },
    },
  };
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 8 }, team: 1 });
  const brain = {
    mode: 'fight',
    target: enemy,
    seeTimer: 1.2,
    _perception: { hasTarget: true, visible: true, muzzleClear: false, dist: 8, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const it1 = { fire: true, squid: false };
  botCoverPostCombat(brain, GWall, ucActor, 1 / 60, { x: 0, y: 0, z: 0 }, it1, 0, 0, 8, 11, false);
  assert.equal(it1.fire, false, 'Undercover Brella with continuous open canopy must be blocked by post-combat wall-clip guard');

  const it2 = { fire: true, squid: false };
  botCoverTailFireGuard(brain, GWall, ucActor, it2, 8, 1 / 60);
  assert.equal(it2.fire, false, 'Undercover Brella with continuous open canopy must be blocked by tail fire guard');
});

test('R13-A2: botCoverTailFireGuard holds partial charge (<0.45) and cancels into squid form on 0.45s wall-hold timeout', () => {
  const chargerActor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-charger-normal', kind: 'charger', behaviorKind: 'charger', range: 22, chargeDurationSec: 1.0 },
    weaponRunner: { charging: true, charge: 0.25, streaming: false, rolling: false },
  });
  const GWall = {
    physics: {
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 0.7, block: 5, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1.0, z: 0.7 } };
        out.hit = true; out.dist = 0.7; out.block = 5; out.normal.set(0, 0, -1); out.point.set(0, 1.0, 0.7);
        return out;
      },
    },
  };
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10 }, team: 1 });
  const brain = {
    mode: 'fight',
    target: enemy,
    seeTimer: 1.2,
    _chargeHoldWallT: 0,
    _perception: { hasTarget: true, visible: true, muzzleClear: false, dist: 10, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  // Partial charge (<0.45) with !it.fire must hold it.fire=true instead of releasing into wall
  const itPartial = { fire: false, squid: false };
  botCoverTailFireGuard(brain, GWall, chargerActor, itPartial, 10, 1 / 60);
  assert.equal(itPartial.fire, true, 'partial charge <0.45 must be held instead of released into wall');

  // After 0.45s timeout, must cancel into squid form (it.squid=true, it.fire=false)
  brain._chargeHoldWallT = 0.46;
  const itTimeout = { fire: false, squid: false };
  botCoverTailFireGuard(brain, GWall, chargerActor, itTimeout, 10, 1 / 60);
  assert.equal(itTimeout.squid, true, '0.45s timeout must cancel charge into squid form');
  assert.equal(itTimeout.fire, false, '0.45s timeout must not leave fire=true');
  assert.equal(brain._chargeHoldWallT, 0);
});

test('R13-A3 / R27-A1: Stringer wall-hold timeout cancels into squid on safe solid ground and avoids forced squid on grates/enemy ink/Tower', () => {
  const GWall = {
    match: { rankedWorld: { towerBlockId: 10, towerPoleBlockId: 11 } },
    level: { groundHeight: () => 0, fallDeathY: -10, blocks: { 10: { id: 10 }, 25: { id: 25 } } },
    physics: {
      los: () => false,
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 0.6, block: 25, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 6.0, z: 0.6 } };
        out.hit = true; out.dist = 0.6; out.block = 25; out.normal.set(0, 0, -1); out.point.set(0, 6.0, 0.6);
        return out;
      },
      bodyFits: () => true,
    },
    paint: { regionStats: () => ({ n: 1, own: 1, empty: 0, enemy: 0 }) },
  };
  const enemy = makeActor({ pos: { x: 0, y: 2.0, z: 8 }, team: 1 });
  const makeBrain = () => ({
    mode: 'fight',
    target: enemy,
    seeTimer: 1.2,
    _chargeHoldWallT: 0.46,
    _perception: { hasTarget: true, visible: true, muzzleClear: false, canLobOverCover: false, occluderBlock: 25, dist: 8, pos: enemy.pos, lastSeenPos: enemy.pos },
  });

  // 1. Safe solid ground: cancels into squid form.
  const safeStringer = makeActor({
    pos: { x: 0, y: 2.0, z: 0 }, team: 0, groundTeam: 1,
    ground: { hit: true, block: 25, grate: false },
    weapon: { id: 's3-stringer-short', kind: 'stringer', behaviorKind: 'stringer', range: 14, lob: true },
    weaponRunner: { charging: true, charge: 0.7, streaming: false, rolling: false },
  });
  const itSafe = { fire: true, squid: false };
  botCoverPostCombat(makeBrain(), GWall, safeStringer, 1 / 60, { x: 0, y: 0, z: 0 }, itSafe, 0, 0, 8, 14, true);
  assert.equal(itSafe.squid, true, 'Stringer on safe solid ground must cancel charge into squid form on timeout');
  assert.equal(itSafe.fire, false);

  // 2. Grate / enemy ink / Tower rider: must NOT force squid form (prevents grate fall-through).
  const grateStringer = makeActor({
    pos: { x: 0, y: 2.0, z: 0 }, team: 0, groundTeam: 2,
    ground: { hit: true, block: 10, grate: true },
    weapon: { id: 's3-stringer-short', kind: 'stringer', behaviorKind: 'stringer', range: 14, lob: true },
    weaponRunner: { charging: true, charge: 0.7, streaming: false, rolling: false },
  });
  const itGrate = { fire: true, squid: false };
  botCoverPostCombat(makeBrain(), GWall, grateStringer, 1 / 60, { x: 0, y: 0, z: 0 }, itGrate, 0, 0, 8, 14, true);
  assert.equal(itGrate.squid, false, 'Stringer on grate/enemy ink/Tower must not force squid form on timeout');
  assert.equal(itGrate.fire, false);
});

test('R13-B1: updatePerceptionSnapshot bypasses towerPoleBlock for visible Tower rider while detecting stage wall behind pole', () => {
  const towerActor = makeActor({
    pos: { x: 0, y: 2.0, z: 0 },
    team: 0,
    ground: { hit: true, block: 10 },
    weapon: { id: 's3-charger-normal', kind: 'charger', behaviorKind: 'charger', range: 22 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 2.0, z: 10 }, team: 1 });
  // Segment hits pole at z=0.4, then clear past z=0.42
  const GPoleOnly = {
    match: { rankedWorld: { towerBlockId: 10, towerPoleBlockId: 11 } },
    level: { blocks: { 10: { id: 10, tag: 'ranked-tower' }, 11: { id: 11, tag: 'ranked-tower-pole' } } },
    physics: {
      segment(a, _b, out) {
        const hitPole = a.z < 0.35;
        if (!out) return hitPole ? { hit: true, dist: 0.4, block: 11, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 2.9, z: 0.4 } } : { hit: false };
        out.hit = hitPole;
        out.dist = hitPole ? 0.4 : Infinity;
        out.block = hitPole ? 11 : -1;
        if (hitPole) out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const brain = { mode: 'fight', target: enemy, seeTimer: 1.5, _coverTick: 0 };
  const snap1 = botCoverUpdatePerception(brain, GPoleOnly, towerActor, 1 / 60);
  assert.equal(snap1.muzzleClear, true, 'updatePerceptionSnapshot must treat towerPoleBlock as transparent for visible tower rider');
  assert.equal(snap1.aimRayClipsWall, false);

  // Pole at z=0.4 followed by real stage wall (block 25) at z=3.0
  const GPoleThenWall = {
    ...GPoleOnly,
    level: { blocks: { ...GPoleOnly.level.blocks, 25: { id: 25, tag: 'stage-wall' } } },
    physics: {
      segment(a, _b, out) {
        if (a.z < 0.35) {
          out.hit = true; out.dist = 0.4; out.block = 11; out.normal.set(0, 0, -1);
          return out;
        }
        out.hit = true; out.dist = 2.5; out.block = 25; out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const brain2 = { mode: 'fight', target: enemy, seeTimer: 1.5, _coverTick: 0 };
  const snap2 = botCoverUpdatePerception(brain2, GPoleThenWall, towerActor, 1 / 60);
  assert.equal(snap2.muzzleClear, false, 'stage wall behind towerPoleBlock must still be detected by updatePerceptionSnapshot');
  assert.equal(snap2.occluderBlock, 25);
});

test('R13-C1: evaluateElevationPosture clears _terrainLedgeClamped on early return and selectTacticalRetreatGoal rejects wrong-floor nearest nav nodes', () => {
  const actor = makeActor({ pos: { x: 0, y: 5.0, z: 0 }, alive: false });
  const brain = { _terrainLedgeClamped: true };
  evaluateElevationPosture(brain, {}, actor, { hasTarget: false }, makeMove(0, 0, 0), 10, 22, 1 / 60);
  assert.equal(brain._terrainLedgeClamped, false, 'early return in evaluateElevationPosture must clear _terrainLedgeClamped');

  // selectTacticalRetreatGoal must reject lower-floor nav node (y=0 vs cy=5.0)
  const GStacked = {
    level: { groundHeight: () => 5.0, fallDeathY: -10 },
    physics: { los: () => false, bodyFits: () => true, raycast: () => null },
    nav: {
      nodes: [{ x: 0, y: 5.0, z: 0 }, { x: -3.0, y: 0.0, z: 0 }],
      nearest(p) { return p.x < -1 ? 1 : 0; },
      path() { return [0, 1]; },
    },
  };
  const retActor = makeActor({ pos: { x: 0, y: 5.0, z: 0 }, alive: true });
  const retBrain = {
    strafe: 1,
    _wet: () => false,
    _perception: { hasTarget: true, visible: true, pos: { x: 8, y: 5.0, z: 0 }, lastSeenPos: { x: 8, y: 5.0, z: 0 } },
  };
  const out = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
  const ok = selectTacticalRetreatGoal(retBrain, GStacked, retActor, retBrain._perception, out);
  assert.equal(ok, false, 'selectTacticalRetreatGoal must reject stacked lower-floor nav node (|nn.y - cy| > 0.8)');
});

test('R14-A1: Real WeaponShelterCompact (sourceActor without CanopyContinuous) is blocked by wall-clip guards', () => {
  const ucActor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-shelter-compact', kind: 'brella', behaviorKind: 'brella', range: 11, sourceMainActor: 'WeaponShelterCompact', catalogRecord: { family: 'brella', sourceActor: 'WeaponShelterCompact' } },
    weaponRunner: { charging: false, streaming: false, catalogState: { canopy: { open: true } } },
  });
  const GWall = {
    physics: {
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 0.7, block: 5, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1.0, z: 0.7 } };
        out.hit = true; out.dist = 0.7; out.block = 5; out.normal.set(0, 0, -1); out.point.set(0, 1.0, 0.7);
        return out;
      },
    },
  };
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 8 }, team: 1 });
  const brain = {
    mode: 'fight',
    target: enemy,
    seeTimer: 1.2,
    _perception: { hasTarget: true, visible: true, muzzleClear: false, dist: 8, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const it1 = { fire: true, squid: false };
  botCoverPostCombat(brain, GWall, ucActor, 1 / 60, { x: 0, y: 0, z: 0 }, it1, 0, 0, 8, 11, false);
  assert.equal(it1.fire, false);
  const it2 = { fire: true, squid: false };
  botCoverTailFireGuard(brain, GWall, ucActor, it2, 8, 1 / 60);
  assert.equal(it2.fire, false);
});

test('R14-A2: Bamboozler 14 Mk I (chargeDurationSec=0.333s < 0.45s) is classified as isChargeWeapon and protected from wall discharge', () => {
  const bamboozler = { id: 's3-charger-light', kind: 'charger', behaviorKind: 'charger', range: 18, chargeDurationSec: 0.3333 };
  const prof = deriveCombatBallistics(bamboozler);
  assert.equal(prof.isChargeWeapon, true, 'Bamboozler must be classified as isChargeWeapon despite <0.45s charge time');

  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: bamboozler,
    weaponRunner: { charging: true, charge: 0.6, streaming: false, rolling: false },
  });
  const GWall = {
    physics: {
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 0.7, block: 5, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1.0, z: 0.7 } };
        out.hit = true; out.dist = 0.7; out.block = 5; out.normal.set(0, 0, -1); out.point.set(0, 1.0, 0.7);
        return out;
      },
    },
  };
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10 }, team: 1 });
  const brain = {
    mode: 'fight',
    target: enemy,
    seeTimer: 1.2,
    _chargeHoldWallT: 0,
    _perception: { hasTarget: true, visible: true, muzzleClear: false, dist: 10, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const it = { fire: false, squid: false };
  botCoverTailFireGuard(brain, GWall, actor, it, 10, 1 / 60);
  assert.equal(it.fire, true, 'Bamboozler release attempt into wall must be held instead of firing');
});

test('R14-A3 / R26-D1: Legacy non-catalog charger cancels via legal it.squid=true without mutating wr.charging', () => {
  const legacyCharger = { id: 'charger', kind: 'charger', behaviorKind: 'charger', range: 20, chargeTime: 1.0 };
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: legacyCharger,
    weaponRunner: { charging: true, charge: 0.8, chargeT: 0.8, streaming: false },
  });
  const GWall = {
    physics: {
      segment(_a, _b, out) {
        if (!out) return { hit: true, dist: 0.7, block: 5, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1.0, z: 0.7 } };
        out.hit = true; out.dist = 0.7; out.block = 5; out.normal.set(0, 0, -1); out.point.set(0, 1.0, 0.7);
        return out;
      },
    },
  };
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10 }, team: 1 });
  const brain = {
    mode: 'fight',
    target: enemy,
    seeTimer: 1.2,
    _chargeHoldWallT: 0.46,
    _perception: { hasTarget: true, visible: true, muzzleClear: false, dist: 10, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const it = { fire: false, squid: false };
  botCoverTailFireGuard(brain, GWall, actor, it, 10, 1 / 60);
  assert.equal(it.squid, true);
  assert.equal(it.fire, false, 'legacy charger must release fire on timeout');
  assert.equal(actor.weaponRunner.charging, true, 'AI must never directly mutate actor.weaponRunner.charging');
});

test('R14-B1: segmentBypassTowerPole does not double-count walked on 2-step pole hit before stage wall', () => {
  const towerActor = makeActor({
    pos: { x: 0, y: 2.0, z: 0 },
    team: 0,
    ground: { hit: true, block: 10 },
    weapon: { id: 's3-charger-normal', kind: 'charger', behaviorKind: 'charger', range: 22 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 2.0, z: 10 }, team: 1 });
  // Pole hit 1 at z=0.4, Pole hit 2 at z=0.6, Stage wall at z=1.1!
  // If walked double-counted (0.42*2 + ...), it would jump past z=1.1!
  const GTwoStepPole = {
    match: { rankedWorld: { towerBlockId: 10, towerPoleBlockId: 11 } },
    level: { blocks: { 10: { id: 10 }, 11: { id: 11, tag: 'ranked-tower-pole' }, 25: { id: 25, tag: 'stage-wall' } } },
    physics: {
      segment(a, _b, out) {
        if (a.z < 0.35) {
          out.hit = true; out.dist = 0.4 - a.z; out.block = 11; out.normal.set(0, 0, -1);
          return out;
        }
        if (a.z < 0.55) {
          out.hit = true; out.dist = 0.6 - a.z; out.block = 11; out.normal.set(0, 0, -1);
          return out;
        }
        if (a.z < 1.1) {
          out.hit = true; out.dist = 1.1 - a.z; out.block = 25; out.normal.set(0, 0, -1);
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };
  const brain = { mode: 'fight', target: enemy, seeTimer: 1.5, _coverTick: 0 };
  const snap = botCoverUpdatePerception(brain, GTwoStepPole, towerActor, 1 / 60);
  assert.equal(snap.muzzleClear, false, '2-step pole bypass must still detect stage wall at z=1.1 without overshooting');
  assert.equal(snap.occluderBlock, 25);
});

test('R14-B2: Ranked objective guardDist uses aimDist (not min(dist, aimDist)) and bypasses towerPoleBlock in ranked mode', () => {
  const actor = makeActor({
    pos: { x: 0, y: 2.0, z: 0 },
    team: 0,
    ground: { hit: true, block: 10 },
    weapon: { id: 's3-shooter-normal', kind: 'shooter', behaviorKind: 'shooter', range: 14 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 2.0, z: 1.5 }, team: 1 });
  // Wall at z=4.0 between actor (0) and barrier aimDist (9.0), while enemy is at 1.5m
  const GBarrierWall = {
    match: { rankedWorld: { towerBlockId: 10, towerPoleBlockId: 11 } },
    level: { blocks: { 10: { id: 10 }, 11: { id: 11, tag: 'ranked-tower-pole' }, 25: { id: 25, tag: 'stage-wall' } } },
    physics: {
      segment(a, b, out) {
        const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        if (len >= 4.0) {
          out.hit = true; out.dist = 4.0; out.block = 25; out.normal.set(0, 0, -1);
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };
  const brain = {
    mode: 'ranked',
    _rankedAction: 'barrier',
    _rankedCarrier: false,
    aimYaw: 0,
    aimPitch: 0,
    _perception: { hasTarget: true, visible: false, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const it = { fire: true, squid: false };
  botCoverTailFireGuard(brain, GBarrierWall, actor, it, 9.0, 1 / 60);
  assert.equal(it.fire, false, 'Ranked barrier guardDist must use aimDist=9.0m so wall at 4.0m is blocked even when enemy is at 1.5m');
});

test('R14-B2b: Ranked mode bypasses towerPoleBlock in checkLiveMuzzleWallClip even when perception.visible is false', () => {
  const actor = makeActor({
    pos: { x: 0, y: 2.0, z: 0 },
    team: 0,
    ground: { hit: true, block: 10 },
    weapon: { id: 's3-shooter-normal', kind: 'shooter', behaviorKind: 'shooter', range: 14 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 2.0, z: 10 }, team: 1 });
  const GPoleOnly = {
    match: { rankedWorld: { towerBlockId: 10, towerPoleBlockId: 11 } },
    level: { blocks: { 10: { id: 10 }, 11: { id: 11, tag: 'ranked-tower-pole' } } },
    physics: {
      segment(a, b, out) {
        if (a.z < 0.8) {
          out.hit = true; out.dist = Math.max(0.05, 0.7 - a.z); out.block = 11; out.normal.set(0, 0, -1);
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };
  const brain = {
    mode: 'ranked',
    _rankedAction: 'ride',
    _rankedCarrier: false,
    aimYaw: 0,
    aimPitch: 0,
    _perception: { hasTarget: true, visible: false, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const it = { fire: true, squid: false };
  botCoverTailFireGuard(brain, GPoleOnly, actor, it, 9.0, 1 / 60);
  assert.equal(it.fire, true, 'Ranked tower rider must bypass towerPoleBlock even when _perception.visible is false');
});

test('R15-A1: R-PEN/5H loaded rounds hold it.fire=true while pressed on wall-clip and squid-cancel on timeout', () => {
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-charger-pencil', kind: 'charger', behaviorKind: 'charger', range: 26 },
    weaponRunner: { charging: false, streaming: false, catalogState: { rounds: 3, pressed: true } },
    _prevIntent: { fire: true },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 12 }, team: 1 });
  const GWall = {
    physics: {
      segment(a, b, out) {
        if (!out) return { hit: true, dist: 1.5, block: 25, normal: { x: 0, y: 0, z: -1 } };
        out.hit = true; out.dist = 1.5; out.block = 25; out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const brain = {
    mode: 'fight',
    aimYaw: 0,
    aimPitch: 0,
    _perception: { hasTarget: true, visible: true, pos: enemy.pos, lastSeenPos: enemy.pos, muzzleClear: false, canLobOverCover: false },
  };
  // 1) botCoverPostCombat must NOT clear it.fire=false when rounds>0 and pressed=true (release-edge would fire into wall)
  const itPost = { fire: true, squid: false };
  botCoverPostCombat(brain, GWall, actor, 1 / 60, makeMove(), itPost, 0, 0);
  assert.equal(itPost.fire, true, 'botCoverPostCombat must not drop it.fire while R-PEN/5H is pressed');

  // 2) botCoverTailFireGuard on release tick (it.fire=false, pressed=true) holds it.fire=true
  const itTail = { fire: false, squid: false };
  botCoverTailFireGuard(brain, GWall, actor, itTail, 12, 0.1);
  assert.equal(itTail.fire, true, 'botCoverTailFireGuard must hold it.fire=true on wall-clipped release tick');
  assert.equal(itTail.squid, false);

  // 3) After 0.45s wall-clip timeout, squid-cancels cleanly
  brain._chargeHoldWallT = 0.46;
  const itTimeout = { fire: false, squid: false };
  botCoverTailFireGuard(brain, GWall, actor, itTimeout, 12, 1 / 60);
  assert.equal(itTimeout.squid, true);
  assert.equal(itTimeout.fire, false);
});

test('R15-A2: Stringer charging holds release on wall-clip in tail guard and preserves valid lob arcs', () => {
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-stringer-normal', kind: 'stringer', behaviorKind: 'stringer', range: 20 },
    weaponRunner: { charging: true, charge: 0.7, streaming: false },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 12 }, team: 1 });
  const GWall = {
    physics: {
      segment(a, b, out) {
        if (!out) return { hit: true, dist: 1.5, block: 25, normal: { x: 0, y: 0, z: -1 } };
        out.hit = true; out.dist = 1.5; out.block = 25; out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const brain = {
    mode: 'fight',
    aimYaw: 0,
    aimPitch: 0,
    _perception: { hasTarget: true, visible: true, pos: enemy.pos, lastSeenPos: enemy.pos, canLobOverCover: false },
  };
  const itBlocked = { fire: false, squid: false };
  botCoverTailFireGuard(brain, GWall, actor, itBlocked, 12, 0.1);
  assert.equal(itBlocked.fire, true, 'Stringer release into wall without lob arc must be held');

  // With valid lob arc in fight mode, do not interfere with release
  brain._perception.canLobOverCover = true;
  const itLob = { fire: false, squid: false };
  botCoverTailFireGuard(brain, GWall, actor, itLob, 12, 0.1);
  assert.equal(itLob.fire, false, 'Stringer with valid canLobOverCover arc must be allowed to release');
});

test('R15-A3: Dualies checks upcoming (hand ^ 1) muzzle in both updatePerceptionSnapshot and checkLiveMuzzleWallClip', () => {
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-dualies-normal', kind: 'dualies', behaviorKind: 'dualies', range: 12 },
    weaponRunner: { hand: 0 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10 }, team: 1 });
  const GLeftWall = {
    physics: {
      // aimYaw=0 -> right=(-1,0,0), hand=0 -> next hand is 1 (lat=-0.18 -> x=+0.18 > 0); block only x > 0
      segment(a, b, out) {
        if (a.x > 0) {
          out.hit = true; out.dist = 1.0; out.block = 25; out.normal.set(0, 0, -1);
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };
  const brain = {
    mode: 'fight',
    aimYaw: 0,
    aimPitch: 0,
    target: enemy,
    hasLastSeen: true,
    lastSeenPos: { x: enemy.pos.x, y: enemy.pos.y, z: enemy.pos.z },
    seeTimer: 5,
    _coverTick: 0,
  };
  const snap = updatePerceptionSnapshot(brain, GLeftWall, actor, 1 / 60);
  assert.equal(snap.handChecked, 1, 'updatePerceptionSnapshot must check next hand (wr.hand ^ 1)');
  assert.equal(snap.muzzleClear, false);
  assert.equal(checkLiveMuzzleWallClip(GLeftWall, actor, brain, actor.weapon, 10, snap, false), true);
});

test('R15-A4: segmentBypassTowerPole fails closed when >4 pole hits occur without clearing', () => {
  const actor = makeActor({
    pos: { x: 0, y: 2.0, z: 0 },
    team: 0,
    ground: { hit: true, block: 10 },
    weapon: { id: 's3-shooter-normal', kind: 'shooter', behaviorKind: 'shooter', range: 14 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 2.0, z: 10 }, team: 1 });
  const GThickPole = {
    match: { rankedWorld: { towerBlockId: 10, towerPoleBlockId: 11 } },
    level: { blocks: { 10: { id: 10 }, 11: { id: 11, tag: 'ranked-tower-pole' } } },
    physics: {
      segment(a, b, out) {
        out.hit = true; out.dist = 0.2; out.block = 11; out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const brain = {
    mode: 'ranked',
    _rankedAction: 'ride',
    aimYaw: 0,
    aimPitch: 0,
    _perception: { hasTarget: true, visible: true, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  assert.equal(checkLiveMuzzleWallClip(GThickPole, actor, brain, actor.weapon, 10, null, false), true, 'Must fail closed when pole cannot be bypassed within step budget');
});

test('R15-B1: botCoverTailFireGuard allows Ranked defend floor-paint (1.35m) and elevated defend aims', () => {
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-shooter-normal', kind: 'shooter', behaviorKind: 'shooter', range: 14 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10 }, team: 1 });
  const GMidBox = {
    physics: {
      segment(a, b, out) {
        const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        if (len >= 2.5) {
          out.hit = true; out.dist = 2.5; out.block = 25; out.normal.set(0, 1, 0);
          out.point.set(0, 0.5, 2.5);
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };
  const brainFloor = {
    mode: 'ranked',
    _rankedAction: 'defend',
    _rankedFloorPaint: true,
    aimYaw: 0,
    aimPitch: -0.42,
    _perception: { hasTarget: true, visible: false, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const itFloor = { fire: true, squid: false };
  botCoverTailFireGuard(brainFloor, GMidBox, actor, itFloor, 6.0, 1 / 60);
  assert.equal(itFloor.fire, true, 'Ranked defend floor-paint must use 1.35m guardDist');

  // Elevated defend target (aimPitch >= 0, _rankedFloorPaint: false) uses aimDist & skipEarlyLedgeLip=true
  const brainElev = {
    mode: 'ranked',
    _rankedAction: 'defend',
    _rankedFloorPaint: false,
    aimYaw: 0,
    aimPitch: 0.2,
    _perception: { hasTarget: true, visible: false, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const itElev = { fire: true, squid: false };
  botCoverTailFireGuard(brainElev, GMidBox, actor, itElev, 6.0, 1 / 60);
  assert.equal(itElev.fire, true, 'Ranked elevated defend must set skipEarlyLedgeLip=true so horizontal floor lip does not silence upward aim');
});

test('R15-B2: botCoverTailFireGuard exits early during Clam Blitz throw action', () => {
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-charger-normal', kind: 'charger', behaviorKind: 'charger', range: 24 },
    weaponRunner: { charging: true, charge: 0.6 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10 }, team: 1 });
  const GWall = {
    physics: {
      segment(a, b, out) {
        if (!out) return { hit: true, dist: 1.5, block: 25, normal: { x: 0, y: 0, z: -1 } };
        out.hit = true; out.dist = 1.5; out.block = 25; out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const brain = {
    mode: 'ranked',
    _rankedAction: 'throw',
    aimYaw: 0,
    aimPitch: 0,
    _perception: { hasTarget: true, visible: true, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const it = { fire: false, squid: false };
  botCoverTailFireGuard(brain, GWall, actor, it, 10, 1 / 60);
  assert.equal(it.fire, false, 'Throw action must not be forced into main-weapon charge hold');
  assert.equal(it.squid, false);
});

test('R15-C1: evaluateElevationPosture does not overwrite PEEK_OUT / HIDE steering on high ground', () => {
  const actor = makeActor({ pos: { x: 0, y: 3.0, z: 0 }, grounded: true, team: 0 });
  const snap = {
    hasTarget: true,
    visible: true,
    muzzleClear: false,
    pos: { x: 0, y: 0, z: 8 },
  };
  const brain = {
    mode: 'fight',
    _terrainAnchorY: 3.0,
    _coverState: { state: 'PEEK_OUT' },
  };
  const G = {
    level: { groundHeight: () => 3.0 },
  };
  const move = makeMove(-0.8, 0, 0);
  evaluateElevationPosture(brain, G, actor, snap, move, 8, 12, 1 / 60, false);
  assert.ok(move.x < -0.5, 'PEEK_OUT lateral steering must not be overwritten by lip-unstick');

  const brainHide = {
    mode: 'fight',
    _terrainAnchorY: 3.0,
    _coverState: { state: 'HIDE' },
  };
  const moveHide = makeMove(-0.8, 0, 0);
  evaluateElevationPosture(brainHide, G, actor, snap, moveHide, 8, 12, 1 / 60, false);
  assert.ok(moveHide.x < -0.5, 'HIDE lateral steering must not be overwritten by lip-unstick');
});

test('R16-A1: Stringer 0.45s timeout in botCoverPostCombat is not re-armed by botCoverTailFireGuard on the same tick', () => {
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-stringer-normal', kind: 'stringer', behaviorKind: 'stringer', range: 20 },
    weaponRunner: { charging: true, charge: 0.7, streaming: false },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 12 }, team: 1 });
  const GWall = {
    physics: {
      segment(a, b, out) {
        if (!out) return { hit: true, dist: 1.5, block: 25, normal: { x: 0, y: 0, z: -1 } };
        out.hit = true; out.dist = 1.5; out.block = 25; out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const brain = {
    mode: 'fight',
    aimYaw: 0,
    aimPitch: 0,
    _coverTick: 10,
    _chargeHoldWallT: 0.46,
    _perception: { hasTarget: true, visible: true, pos: enemy.pos, lastSeenPos: enemy.pos, muzzleClear: false, canLobOverCover: false },
  };
  const it = { fire: true, squid: false };
  botCoverPostCombat(brain, GWall, actor, 1 / 60, makeMove(), it, 0, 0);
  assert.equal(it.squid, true);
  assert.equal(it.fire, false);

  botCoverTailFireGuard(brain, GWall, actor, it, 12, 1 / 60);
  assert.equal(it.fire, false, 'botCoverTailFireGuard must not re-arm it.fire=true on the same tick after botCoverPostCombat squid-cancel');
  assert.equal(it.squid, true);
});

test('R16-A2 & R16-A3: evaluateCoverPeek protects Splatana charging and R-PEN/5H isMagPressed in HIDE (<25% ink), and tail guard clears it.squid on hold', () => {
  const GWall = {
    level: {
      blocks: { 25: { id: 25, x: 0, y: 0, z: 2, hx: 1.0, hy: 2.0, hz: 0.5 } },
      groundHeight: () => 0,
      fallDeathY: -10,
    },
    physics: {
      segment(a, b, out) {
        out.hit = true; out.dist = 1.5; out.block = 25; out.normal.set(0, 0, -1);
        return out;
      },
    },
  };

  // 1) Splatana charging in OPEN/shotBlocked must remain chargeProtected
  const splatana = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    weapon: { id: 's3-splatana-normal', kind: 'splatana', behaviorKind: 'splatana', range: 10 },
    weaponRunner: { charging: true, charge: 0.5 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 8 }, team: 1 });
  const splatProfile = deriveCombatBallistics(splatana.weapon);
  const splatBrain = {
    mode: 'fight',
    _coverState: { state: 'OPEN', stateT: 0, lockT: 0, edgeSide: 1, occluderBlock: 25 },
  };
  const itSplat = { fire: true, squid: false };
  evaluateCoverPeek(splatBrain, GWall, splatana, 1 / 60, makeMove(), itSplat, {
    hasTarget: true, visible: true, muzzleClear: false, canLobOverCover: false, occluderBlock: 25, pos: enemy.pos, lastSeenPos: enemy.pos,
  }, splatProfile);
  assert.equal(itSplat.fire, true, 'Splatana charging must not be dropped to it.fire=false during cover peek');

  // 2) R-PEN/5H with rounds>0 & pressed=true in HIDE with ink<0.25 keeps it.fire=true and does not set it.squid=true
  const rpen = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    ink: 15,
    groundTeam: 1,
    weapon: { id: 's3-charger-pencil', kind: 'charger', behaviorKind: 'charger', range: 26 },
    weaponRunner: { charging: false, streaming: false, catalogState: { rounds: 2, pressed: true } },
    _prevIntent: { fire: true },
  });
  const rpenProfile = deriveCombatBallistics(rpen.weapon);
  const rpenBrain = {
    mode: 'fight',
    aimYaw: 0,
    aimPitch: 0,
    _coverState: { state: 'HIDE', stateT: 0.1, lockT: 0.1, edgeSide: 1, occluderBlock: 25, hasHide: true, hideX: -1.5, hideZ: 1.0 },
    _perception: { hasTarget: true, visible: true, muzzleClear: false, canLobOverCover: false, occluderBlock: 25, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const itRpen = { fire: true, squid: false };
  evaluateCoverPeek(rpenBrain, GWall, rpen, 1 / 60, makeMove(), itRpen, rpenBrain._perception, rpenProfile);
  assert.equal(itRpen.fire, true);
  assert.equal(itRpen.squid, false);

  // 3) botCoverTailFireGuard clears stray it.squid when holding it.fire=true
  const itHold = { fire: true, squid: true };
  botCoverTailFireGuard(rpenBrain, GWall, rpen, itHold, 8, 0.1);
  assert.equal(itHold.fire, true);
  assert.equal(itHold.squid, false);
});

test('R16-C1: HIDE -> PEEK_OUT transition on < 0.35s hide sets justTransitioned and bypasses applyAntiJitterDamping', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, team: 0, hp: 100, ink: 100 });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10 }, team: 1 });
  const G = {
    level: {
      blocks: { 25: { id: 25, x: 0, y: 0, z: 2, hx: 1.0, hy: 2.0, hz: 0.5 } },
      groundHeight: () => 0,
      fallDeathY: -10,
    },
    physics: {
      segment(a, b, out) {
        if (Math.abs(a.x) < 1.0 && a.z < 2.0 && b.z > 2.0) {
          out.hit = true; out.dist = 1.5; out.block = 25; out.normal.set(0, 0, -1);
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };
  const profile = deriveCombatBallistics(actor.weapon);
  const brain = {
    mode: 'fight',
    _coverState: { state: 'HIDE', stateT: 0.26, lockT: 0.26, edgeSide: 1, occluderBlock: 25, hasHide: true, hideX: -0.5, hideZ: 0.5, hasPeek: true, peekX: 1.5, peekZ: 1.0 },
    _jitterState: { hasPrev: true, dirX: -1, dirZ: 0, latSign: -1, dwellT: 0.26 },
  };
  const snap = { hasTarget: true, visible: false, muzzleClear: false, canLobOverCover: false, occluderBlock: 25, pos: enemy.pos, lastSeenPos: enemy.pos };
  const move = makeMove(-1, 0, 0);
  evaluateCoverPeek(brain, G, actor, 1 / 60, move, { fire: false, squid: false }, snap, profile);
  assert.equal(brain._coverState.state, 'PEEK_OUT');
  assert.equal(brain._coverState.justTransitioned, true, 'HIDE -> PEEK_OUT must set justTransitioned even when prevStateT < 0.55');
  const clamped = applyAntiJitterDamping(brain, 1 / 60, move, snap, actor, false);
  assert.equal(clamped, false, 'applyAntiJitterDamping must not block HIDE -> PEEK_OUT lateral reversal');
});

test('R17-A1: OPEN -> HIDE transition protects R-PEN/5H isMagPressed (low ink) and charging Splatana', () => {
  const blk30 = {
    id: 30,
    solid: true,
    center: { x: 0, y: 1.0, z: 2 },
    half: { x: 1.5, y: 1.0, z: 0.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
    aabbMin: { x: -1.5, y: 0, z: 1.5 },
    aabbMax: { x: 1.5, y: 2.0, z: 2.5 },
  };
  const G = {
    level: {
      blocks: { 30: blk30 },
      queryBlocks: () => [30],
      groundHeight: () => 0,
      fallDeathY: -10,
    },
    physics: {
      segment(a, b, out) {
        if (Math.abs(a.x) < 1.5 && a.z < 2.0 && b.z > 2.0) {
          out.hit = true; out.dist = 1.5; out.block = 30; out.normal.set(0, 0, -1);
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };

  // 1) R-PEN/5H with loaded rounds (pressed=true) and low ink (< 25%) triggering wantRecoveryHide
  const rpen = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    hp: 30,
    ink: 12,
    groundTeam: 1,
    weapon: { kind: 'charger', id: 's3-charger-pencil', range: 20, inkPerShot: 10 },
    weaponRunner: { charging: false, streaming: false, charge: 0, catalogState: { rounds: 2, pressed: true } },
  });
  const rpenProfile = deriveCombatBallistics(rpen.weapon);
  const rpenBrain = { mode: 'fight', _coverState: { state: 'OPEN', stateT: 0.2, edgeSide: 1, occluderBlock: 30 } };
  const rpenSnap = { hasTarget: true, visible: true, muzzleClear: true, canLobOverCover: false, occluderBlock: 30, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 } };
  const itRpen = { fire: true, squid: false };
  evaluateCoverPeek(rpenBrain, G, rpen, 1 / 60, makeMove(), itRpen, rpenSnap, rpenProfile);
  assert.equal(rpenBrain._coverState.state, 'HIDE');
  assert.equal(itRpen.fire, true, 'R-PEN/5H loaded rounds must not be released on OPEN -> HIDE');
  assert.equal(itRpen.squid, false);

  // 2) Charging Splatana triggering wantRecoveryHide
  const splat = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    hp: 30,
    ink: 12,
    groundTeam: 1,
    weapon: { kind: 'splatana', id: 's3-splatana-normal', range: 14, inkPerShot: 8 },
    weaponRunner: { charging: true, streaming: false, charge: 0.6 },
  });
  const splatProfile = deriveCombatBallistics(splat.weapon);
  const splatBrain = { mode: 'fight', _coverState: { state: 'OPEN', stateT: 0.2, edgeSide: 1, occluderBlock: 30 } };
  const splatSnap = { hasTarget: true, visible: true, muzzleClear: true, canLobOverCover: false, occluderBlock: 30, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 } };
  const itSplat = { fire: true, squid: false };
  evaluateCoverPeek(splatBrain, G, splat, 1 / 60, makeMove(), itSplat, splatSnap, splatProfile);
  assert.equal(splatBrain._coverState.state, 'HIDE');
  assert.equal(itSplat.fire, true, 'charging Splatana must not be cancelled on OPEN -> HIDE');
  assert.equal(itSplat.squid, false);
});

test('R17-A2: botCoverPostCombat Step 6 preserves it.fire on HIDE -> PEEK_OUT transition tick before wr.charging becomes true', () => {
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    hp: 100,
    ink: 100,
    weapon: { kind: 'charger', id: 's3-charger-normal', range: 22, inkPerShot: 18 },
    weaponRunner: { charging: false, streaming: false, charge: 0 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 12 }, team: 1 });
  const G = {
    level: {
      blocks: { 31: { id: 31, x: 0, y: 0, z: 2, hx: 1.0, hy: 2.0, hz: 0.5 } },
      groundHeight: () => 0,
      fallDeathY: -10,
    },
    physics: {
      segment(a, b, out) {
        if (Math.abs(a.x) < 1.0 && a.z < 2.0 && b.z > 2.0) {
          out.hit = true; out.dist = 1.5; out.block = 31; out.normal.set(0, 0, -1);
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };
  const brain = {
    mode: 'fight',
    _coverTick: 10,
    _coverState: { state: 'HIDE', stateT: 0.85, lockT: 0.85, edgeSide: 1, occluderBlock: 31, hasHide: true, hideX: -0.5, hideZ: 0.5, hasPeek: true, peekX: 1.5, peekZ: 1.0 },
    _perception: { hasTarget: true, visible: false, muzzleClear: false, canLobOverCover: false, occluderBlock: 31, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const it = { fire: false, squid: false, sub: false };
  botCoverPostCombat(brain, G, actor, 1 / 60, makeMove(), it, 0, 0, 12, 22, false);
  assert.equal(brain._coverState.state, 'PEEK_OUT');
  assert.equal(brain._coverState.preChargePeek, true);
  assert.equal(it.fire, true, 'Step 6 must preserve pre-charge it.fire on HIDE -> PEEK_OUT transition tick');
});

test('R17-B1: botCoverResetState(this, true) in rankedUpdate preserves _chargeHoldWallT and _splatlingWallClipT across ticks', () => {
  const brain = {
    _chargeHoldWallT: 0.30,
    _splatlingWallClipT: 0.20,
    _terrainHoldHighGround: true,
    _terrainLedgeClamped: true,
    _coverChargeCancelledTick: 5,
    _coverState: { state: 'HIDE', stateT: 0.2, lockT: 0.2, occluderBlock: 1 },
  };
  botCoverResetState(brain, true);
  assert.equal(brain._coverState.state, 'OPEN');
  assert.equal(brain._terrainHoldHighGround, false);
  assert.equal(brain._coverChargeCancelledTick, -1);
  assert.equal(brain._chargeHoldWallT, 0.30, 'preserveTailTimers=true must preserve _chargeHoldWallT');
  assert.equal(brain._splatlingWallClipT, 0.20, 'preserveTailTimers=true must preserve _splatlingWallClipT');

  botCoverResetState(brain, false);
  assert.equal(brain._chargeHoldWallT, 0);
  assert.equal(brain._splatlingWallClipT, 0);
});

test('R17-B2: rankedUpdate does not abort reachable Clam Blitz throw when brain.mode === retreat', () => {
  let nativeTailCalled = false;
  class FakeBotBrain {
    constructor(actor) {
      this.a = actor;
      this.mode = 'retreat';
      this.t = 5.0;
      this.goal = null;
      this.path = null;
      this.pi = 0;
      this.repath = 0;
      this.jumpCd = 0;
      this.noProg = 0;
      this.seeTimer = 0;
      this.target = null;
    }
    update(dt) {
      this._tail(dt, makeMove(-1, 0, 0), 0, 0, false, false, false, false);
    }
    _tail(_dt, move) {
      if (move && move.x === -1) nativeTailCalled = true;
    }
    _clearPath() { this.path = null; this.pi = 0; }
    _pathTo() { this.path = [0, 1]; this.pi = 0; return true; }
    _steer() { return makeMove(); }
    _wet() { return false; }
  }
  const actor = makeActor({
    id: 1,
    team: 0,
    pos: { x: 0, y: 0, z: 0 },
    ink: 0,
    weapon: { kind: 'shooter', range: 12 },
  });
  const G = {
    actors: [actor],
    nav: {
      nodes: [{ id: 0, x: 0, y: 0, z: 0 }, { id: 1, x: 0, y: 0, z: 4 }],
      nearest: () => ({ id: 0, x: 0, y: 0, z: 0 }),
      path: () => [0, 1],
    },
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: { segment: (_a, _b, out) => { out.hit = false; return out; } },
    match: {
      ranked: {
        mode: 'clams',
        rule: {
          state: { carrier: null },
          botGoal: () => ({ action: 'throw', pos: { x: 0, y: 1.5, z: 4 } }),
        },
        frame: () => ({}),
      },
      rankedWorld: {},
    },
  };
  installRankedBots({ BotBrain: FakeBotBrain, G, PLAYER: { jumpVel: 8.4, gravity: 25 } });
  const brain = new FakeBotBrain(actor);
  brain.update(1 / 60);
  assert.equal(nativeTailCalled, false, 'reachable Clam Blitz throw must not be aborted by retreat');
  assert.equal(brain._rankedAction, 'throw', 'steerRanked should execute the reachable clam throw');
});

test('R17-C1: findNearbyCoverSpot clears stale st.hasPeek when switching to a new occluder block', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, team: 0, hp: 30, ink: 100, groundTeam: 1, lastDamage: 0.1 });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 12 }, team: 1 });
  const blk40 = {
    id: 40,
    solid: true,
    center: { x: 0, y: 1.0, z: 3 },
    half: { x: 1.5, y: 1.0, z: 0.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
    aabbMin: { x: -1.5, y: 0, z: 2.5 },
    aabbMax: { x: 1.5, y: 2.0, z: 3.5 },
  };
  const G = {
    level: {
      blocks: { 40: blk40 },
      queryBlocks: () => [40],
      groundHeight: () => 0,
      fallDeathY: -10,
    },
    physics: {
      segment(a, b, out) {
        if (Math.abs(a.x) < 1.5 && ((a.z < 3.5 && b.z > 2.5) || (b.z < 3.5 && a.z > 2.5))) {
          out.hit = true; out.dist = 1.5; out.block = 40; out.normal.set(0, 0, -1);
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };
  const profile = deriveCombatBallistics(actor.weapon);
  const brain = {
    mode: 'fight',
    _coverState: {
      state: 'OPEN',
      stateT: 0.2,
      lockT: 0,
      edgeSide: 1,
      occluderBlock: -1,
      hasHide: false,
      hasPeek: true,
      peekX: 99,
      peekZ: 99,
    },
  };
  const snap = { hasTarget: true, visible: true, muzzleClear: true, canLobOverCover: false, occluderBlock: -1, pos: enemy.pos, lastSeenPos: enemy.pos };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeMove(), { fire: true, squid: false }, snap, profile);
  assert.equal(brain._coverState.state, 'HIDE');
  assert.equal(brain._coverState.occluderBlock, 40);
  assert.equal(brain._coverState.hasPeek, false, 'findNearbyCoverSpot must clear stale st.hasPeek from previous block');
});

test('R17-C2: PEEK_OUT timeout sets per-block cooldown so OPEN does not immediately re-enter PEEK_OUT on the same block', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, team: 0, hp: 100, ink: 100 });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 12 }, team: 1 });
  const G = {
    level: {
      blocks: { 41: { id: 41, x: 0, y: 0, z: 2, hx: 1.5, hy: 2.0, hz: 0.5 } },
      groundHeight: () => 0,
      fallDeathY: -10,
    },
    physics: {
      segment(a, b, out) {
        if (Math.abs(a.x) < 1.5 && a.z < 2.0 && b.z > 2.0) {
          out.hit = true; out.dist = 1.5; out.block = 41; out.normal.set(0, 0, -1);
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };
  const profile = deriveCombatBallistics(actor.weapon);
  const brain = {
    mode: 'fight',
    _coverState: {
      state: 'PEEK_OUT',
      stateT: 0.50,
      lockT: 0.50,
      flankTried: true,
      edgeSide: 1,
      occluderBlock: 41,
      hasPeek: true,
      peekX: 2.0,
      peekZ: 1.0,
    },
  };
  const snap = { hasTarget: true, visible: false, muzzleClear: false, canLobOverCover: false, occluderBlock: 41, pos: enemy.pos, lastSeenPos: enemy.pos };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeMove(), { fire: false, squid: false }, snap, profile);
  assert.equal(brain._coverState.state, 'OPEN');
  assert.equal(brain._coverState.failedPeekBlock, 41);
  assert.ok(brain._coverState.failedPeekCooldown > 0);

  // Next tick in OPEN with same snap.occluderBlock === 41 must not immediately re-enter PEEK_OUT
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeMove(), { fire: false, squid: false }, snap, profile);
  assert.equal(brain._coverState.state, 'OPEN', 'OPEN must respect per-block peek cooldown instead of looping PEEK_OUT');
});

test('R18-A1: Stringer botCoverTailFireGuard does not reset _chargeHoldWallT when straight aimPitch clears a lob-rejected wall', () => {
  const stringer = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    hp: 100,
    ink: 100,
    weapon: { kind: 'stringer', id: 's3-stringer-normal', range: 18, inkPerShot: 12 },
    weaponRunner: { charging: true, streaming: false, charge: 0.7 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 12 }, team: 1 });
  const G = {
    physics: {
      segment(_a, _b, out) {
        // Straight upward aimPitch ray clears the wall, even though parabolic lob was rejected by Step 5
        out.hit = false;
        return out;
      },
    },
  };
  const brain = {
    mode: 'fight',
    aimYaw: 0,
    aimPitch: 0.35,
    _coverTick: 20,
    _chargeHoldWallT: 0.25,
    _perception: { hasTarget: true, visible: true, muzzleClear: false, canLobOverCover: false, occluderBlock: 5, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  const it = { fire: true, squid: false };
  botCoverTailFireGuard(brain, G, stringer, it, 12, 1 / 60);
  assert.equal(brain._chargeHoldWallT, 0.25, 'botCoverTailFireGuard must not reset _chargeHoldWallT owned by Step 5 when canLobOverCover is false');
});

test('R18-B1: rankedUpdate does not abort reachable Clam Blitz throw when brain.mode === refill', () => {
  let nativeTailCalled = false;
  class FakeBotBrain {
    constructor(actor) {
      this.a = actor;
      this.mode = 'refill';
      this.t = 5.0;
      this.goal = null;
      this.path = null;
      this.pi = 0;
      this.repath = 0;
      this.jumpCd = 0;
      this.noProg = 0;
      this.seeTimer = 0;
      this.target = null;
    }
    update(dt) {
      this._tail(dt, makeMove(-1, 0, 0), 0, 0, 0, false, false, false);
    }
    _tail(_dt, move) {
      if (move && move.x === -1) nativeTailCalled = true;
    }
    _clearPath() { this.path = null; this.pi = 0; }
    _pathTo() { this.path = [0, 1]; this.pi = 0; return true; }
    _steer() { return makeMove(); }
    _wet() { return false; }
  }
  const actor = makeActor({
    id: 2,
    team: 0,
    pos: { x: 0, y: 0, z: 0 },
    ink: 5,
    weapon: { kind: 'shooter', range: 12 },
  });
  const G = {
    actors: [actor],
    nav: {
      nodes: [{ id: 0, x: 0, y: 0, z: 0 }, { id: 1, x: 0, y: 0, z: 4 }],
      nearest: () => ({ id: 0, x: 0, y: 0, z: 0 }),
      path: () => [0, 1],
    },
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: { segment: (_a, _b, out) => { out.hit = false; return out; } },
    match: {
      ranked: {
        mode: 'clams',
        rule: {
          state: { carrier: null },
          botGoal: () => ({ action: 'throw', pos: { x: 0, y: 1.5, z: 4 } }),
        },
        frame: () => ({}),
      },
      rankedWorld: {},
    },
  };
  installRankedBots({ BotBrain: FakeBotBrain, G, PLAYER: { jumpVel: 8.4, gravity: 25 } });
  const brain = new FakeBotBrain(actor);
  brain.update(1 / 60);
  assert.equal(nativeTailCalled, false, 'reachable Clam Blitz throw must not be aborted by refill');
  assert.equal(brain._rankedAction, 'throw', 'steerRanked should execute the reachable clam throw even in refill mode');
});

test('R18-C1: OPEN wantPreChargeHide fallback respects failedPeekBlock cooldown and does not loop PEEK_OUT', () => {
  const charger = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    hp: 100,
    ink: 100,
    weapon: { kind: 'charger', id: 's3-charger-normal', range: 22, inkPerShot: 18 },
    weaponRunner: { charging: false, streaming: false, charge: 0 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 12 }, team: 1 });
  const blk42 = {
    id: 42,
    solid: true,
    center: { x: 0, y: 1.0, z: 2 },
    half: { x: 1.5, y: 1.0, z: 0.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
    aabbMin: { x: -1.5, y: 0, z: 1.5 },
    aabbMax: { x: 1.5, y: 2.0, z: 2.5 },
  };
  const G = {
    level: {
      blocks: { 42: blk42 },
      queryBlocks: () => [],
      groundHeight: (x, z) => (Math.abs(x) < 1.5 && z < 1.8 ? -50 : 0),
      fallDeathY: -10,
    },
    physics: {
      segment(a, b, out) {
        if (Math.abs(a.x) < 1.5 && a.z < 2.0 && b.z > 2.0) {
          out.hit = true; out.dist = 1.5; out.block = 42; out.normal.set(0, 0, -1);
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };
  const profile = deriveCombatBallistics(charger.weapon);
  const brain = {
    mode: 'fight',
    _coverState: {
      state: 'OPEN',
      stateT: 0.1,
      lockT: 0,
      edgeSide: 1,
      occluderBlock: 42,
      failedPeekBlock: 42,
      failedPeekCooldown: 1.1,
      scanCooldown: 0.2,
    },
  };
  const snap = { hasTarget: true, visible: false, muzzleClear: false, canLobOverCover: false, occluderBlock: 42, pos: enemy.pos, lastSeenPos: enemy.pos };
  evaluateCoverPeek(brain, G, charger, 1 / 60, makeMove(), { fire: false, squid: false }, snap, profile);
  assert.equal(brain._coverState.state, 'OPEN', 'wantPreChargeHide fallback must respect failedPeekBlock cooldown');
});

test('R19-A1: botCoverPostCombat Step 5 does not wipe Stringer _chargeHoldWallT when !snap.visible or live muzzle wall-clip while muzzleClear=true', () => {
  const stringer = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    hp: 100,
    ink: 100,
    weapon: { kind: 'stringer', id: 's3-stringer-normal', range: 18, inkPerShot: 12 },
    weaponRunner: { charging: true, streaming: false, charge: 0.7 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 12 }, team: 1 });
  const G = {
    physics: {
      segment(_a, _b, out) {
        out.hit = true; out.dist = 1.2; out.block = 7; out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  // Scenario A: !snap.visible with snap.muzzleClear === true
  const brainA = {
    mode: 'fight',
    aimYaw: 0,
    aimPitch: 0,
    _coverTick: 30,
    _chargeHoldWallT: 0.30,
    _perception: { hasTarget: true, visible: false, muzzleClear: true, canLobOverCover: false, occluderBlock: -1, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  botCoverPostCombat(brainA, G, stringer, 1 / 60, makeMove(), { fire: false, squid: false, sub: false }, 0, 0, 12, 18, false);
  assert.equal(brainA._chargeHoldWallT, 0.30, 'Step 5 must not wipe _chargeHoldWallT when !snap.visible');

  // Scenario B: snap.visible === true, snap.muzzleClear === true, live muzzle wall-clip === true
  const brainB = {
    mode: 'fight',
    aimYaw: 0,
    aimPitch: 0,
    _coverTick: 31,
    _chargeHoldWallT: 0.30,
    _perception: { hasTarget: true, visible: true, muzzleClear: true, canLobOverCover: false, occluderBlock: -1, pos: enemy.pos, lastSeenPos: enemy.pos },
  };
  botCoverPostCombat(brainB, G, stringer, 1 / 60, makeMove(), { fire: false, squid: false, sub: false }, 0, 0, 12, 18, false);
  assert.equal(brainB._chargeHoldWallT, 0.30, 'Step 5 must not wipe _chargeHoldWallT when checkLiveMuzzleWallClip is true');
});

test('R19-B1 / R20-B1: rankedUpdate restores speculative jump mutations without freezing jumpCd or _wallHoldT decay', () => {
  let sawJumpInSteer = null;
  let sawJumpCdInSteer = null;
  let sawNeedJumpInSteer = null;
  let preRestoreJump = null;
  let preRestoreJumpCd = null;
  let preRestoreWallHoldT = null;
  let preRestoreLipStallCount = null;
  const actor = makeActor({
    id: 3,
    team: 0,
    pos: { x: 0, y: 0, z: 0 },
    ink: 100,
    weapon: { kind: 'shooter', range: 12 },
  });
  actor.intent = { fire: false, sub: false, special: false, squid: false, jump: false, throw: false, move: makeMove() };
  let triggerLowLip = true;
  const G = {
    actors: [actor],
    nav: {
      nodes: [{ id: 0, x: 0, y: 0, z: 0 }, { id: 1, x: 0, y: 0, z: 4 }],
      nearest: () => ({ id: 0, x: 0, y: 0, z: 0 }),
      path: () => [0, 1],
    },
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: {
      raycast(origin, _dir, _len, out) {
        if (triggerLowLip && origin.y < 0.7) {
          out.hit = true; out.dist = 0.4; out.block = 9;
          if (out.normal?.set) out.normal.set(0, 0, -1); else out.normal = { x: 0, y: 0, z: -1 };
          return out;
        }
        out.hit = false;
        return out;
      },
    },
    match: {
      ranked: {
        mode: 'clams',
        rule: {
          state: { carrier: null },
          botGoal: () => ({ action: 'throw', pos: { x: 0, y: 1.5, z: 4 } }),
        },
        frame: () => ({}),
      },
      rankedWorld: {},
    },
  };
  class FakeBotBrain {
    constructor(a) {
      this.a = a;
      this.mode = 'paint';
      this.t = 5.0;
      this.goal = null;
      this.path = null;
      this.pi = 0;
      this.repath = 0;
      this.jumpCd = 0;
      this.noProg = 0;
      this.seeTimer = 0;
      this.target = null;
      this._needJump = false;
      this._coverTick = 5;
      this._coverLastX = 0;
      this._coverLastZ = 0;
      this._wallHoldT = 0;
      this._lipStallCount = 0;
    }
    update(dt) {
      this.jumpCd -= dt;
      this._coverTick = (this._coverTick + 1) | 0;
      if (triggerLowLip) this._needJump = true;
      const m = makeMove(0, 0, 1);
      botCoverPreTailClearance(this, G, this.a, dt, m, this.a.intent);
      if (triggerLowLip) {
        preRestoreJump = this.a.intent.jump;
        preRestoreJumpCd = this.jumpCd;
        preRestoreWallHoldT = this._wallHoldT;
        preRestoreLipStallCount = this._lipStallCount;
      }
      this._tail(dt, m, 0, 0, 0, false, false, false);
    }
    _tail() {
      sawJumpInSteer = this.a.intent.jump;
      sawJumpCdInSteer = this.jumpCd;
      sawNeedJumpInSteer = this._needJump;
    }
    _clearPath() { this.path = null; this.pi = 0; }
    _pathTo() { this.path = [0, 1]; this.pi = 0; return true; }
    _steer() { return makeMove(); }
    _wet() { return false; }
  }
  installRankedBots({ BotBrain: FakeBotBrain, G, PLAYER: { jumpVel: 8.4, gravity: 25 } });
  const brain = new FakeBotBrain(actor);
  brain.update(1 / 60);
  // Prove the discarded native pass actually triggered low-lip clearance mutations before rollback.
  assert.equal(preRestoreJump, true, 'fixture must trigger clearance lip jump during native pass');
  assert.ok(preRestoreJumpCd > 0, 'fixture must set positive jumpCd during native pass');
  assert.ok(preRestoreWallHoldT > 0, 'fixture must set positive _wallHoldT during native pass');
  assert.ok(preRestoreLipStallCount > 0, 'fixture must increment _lipStallCount during native pass');
  // Verify rollback before steerRanked.
  assert.equal(sawJumpInSteer, false, 'clearance-injected it.jump from discarded native pass must not leak into steerRanked');
  assert.ok(sawJumpCdInSteer <= 0, 'clearance-mutated jumpCd must be restored (and decayed by dt) before steerRanked');
  assert.equal(sawNeedJumpInSteer, false, 'speculative _needJump must not leak into steerRanked');
  assert.equal(brain._wallHoldT, 0, 'clearance-mutated _wallHoldT must be restored before steerRanked');
  assert.equal(brain._lipStallCount, 0, 'clearance-mutated _lipStallCount must be restored before steerRanked');

  // R20-B1: Positive jumpCd and _wallHoldT must decay normally over consecutive steerRanked ticks.
  triggerLowLip = false;
  brain.jumpCd = 0.65;
  brain._wallHoldT = 0.15;
  for (let i = 0; i < 60; i++) {
    brain.update(1 / 60);
  }
  assert.ok(brain.jumpCd < 0, `jumpCd must decay below 0 over 60 ticks of steerRanked, got ${brain.jumpCd}`);
  assert.equal(brain._wallHoldT, 0, `_wallHoldT must decay to 0 over 60 ticks of steerRanked, got ${brain._wallHoldT}`);
});

test('R19-C1: evaluateCoverPeek resets non-OPEN states to OPEN when enemy kites beyond effRange * 1.22', () => {
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    hp: 100,
    ink: 100,
    weapon: { kind: 'shooter', id: 's3-shooter-short', range: 9.0, inkPerShot: 1 },
  });
  const profile = deriveCombatBallistics(actor.weapon);
  const farDist = profile.effectiveRange * 1.35;
  const brain = {
    mode: 'fight',
    _coverState: { state: 'SHOOT', stateT: 0.2, lockT: 0, edgeSide: 1, occluderBlock: 12, hasPeek: true, peekX: 1, peekZ: 0 },
  };
  const snap = { hasTarget: true, visible: true, muzzleClear: true, canLobOverCover: false, occluderBlock: 12, pos: { x: 0, y: 0, z: farDist }, lastSeenPos: { x: 0, y: 0, z: farDist } };
  evaluateCoverPeek(brain, { level: { fallDeathY: -10 } }, actor, 1 / 60, makeMove(0, 0, 1), { fire: true, squid: false }, snap, profile);
  assert.equal(brain._coverState.state, 'OPEN', 'non-OPEN cover state must release to OPEN when target kites out of range');
});

test('R19-C2: evaluateElevationPosture low-ground evasion does not fight active PEEK_OUT or HIDE steering', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, team: 0, hp: 50, ink: 100 });
  const snap = { hasTarget: true, visible: true, muzzleClear: false, pos: { x: 0, y: 2.0, z: 10 }, lastSeenPos: { x: 0, y: 2.0, z: 10 } };
  const G = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: { los: (a) => a.x >= 0 },
  };
  for (const stName of ['PEEK_OUT', 'HIDE']) {
    const brain = { mode: 'fight', t: 2.0, _terrainLowProbeT: -9, _coverState: { state: stName } };
    const move = makeMove(1, 0, 0);
    evaluateElevationPosture(brain, G, actor, snap, move, 10, 12, 1 / 60, false);
    assert.equal(move.x, 1, `low-ground evasion must not overwrite ${stName} steering`);
  }
});

test('R20-C1: botCoverPreTailClearance anti-jitter must not override a safe inward reversal back off a high-ground ledge', () => {
  const actor = makeActor({ pos: { x: 0, y: 2.0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, grounded: true, team: 0 });
  const G = {
    level: {
      // Ledge drop to y=0 for x > 0.25; safe high-ground perch at y=2.0 for x <= 0.25.
      groundHeight: (x) => (x > 0.25 ? 0 : 2.0),
      fallDeathY: -10,
    },
  };
  const brain = {
    mode: 'fight',
    _coverTick: 10,
    _coverLastX: 0,
    _coverLastZ: 0,
    _terrainHoldHighGround: true,
    _terrainAnchorY: 2.0,
    _terrainLedgeClamped: false,
    _perception: { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 10 } },
    _jitterState: { hasPrev: true, dirX: 1, dirZ: 0, latSign: -1, dwellT: 0.20 },
  };
  const move = makeMove(-1, 0, 0);
  const it = { fire: true, squid: false, jump: false };
  botCoverPreTailClearance(brain, G, actor, 1 / 60, move, it, false);
  assert.ok(move.x < -0.5, `safe inward reversal must not be overridden back toward ledge drop, got move.x=${move.x}`);
  assert.ok(brain._jitterState.dirX < -0.5, 'safe inward reversal must be committed into _jitterState');
});

test('R20-C2: failedPeekBlock cooldown blocks OPEN->HIDE->PEEK_OUT, findNearbyCoverSpot, and SHOOT->PEEK_OUT on failed block', () => {
  const block = {
    solid: true,
    grate: false,
    rail: false,
    center: { x: 0, y: 1.0, z: 3.0 },
    half: { x: 1.0, y: 1.0, z: 0.5 },
    aabbMin: { x: -1.0, y: 0, z: 2.5 },
    aabbMax: { x: 1.0, y: 2.0, z: 3.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: {
      blocks: [block],
      queryBlocks: (_x0, _z0, _x1, _z1, out) => { out.length = 0; out.push(0); return out; },
      groundHeight: () => 0,
    },
    physics: {
      // Return false for hide-height probes (behind block at x≈0) so block 0 would be a valid hide spot if not skipped by failedPeekBlock.
      los: (a) => Math.abs(a.x) > 1.2,
      bodyFits: () => true,
    },
  };
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 },
    hp: 100,
    ink: 100,
    weapon: { kind: 'charger', id: 's3-charger', range: 20 },
    weaponRunner: { charging: false, charge: 0 },
  });
  const profile = deriveCombatBallistics(actor.weapon);
  const snap = {
    hasTarget: true,
    visible: false,
    muzzleClear: false,
    aimRayClipsWall: true,
    canLobOverCover: false,
    occluderBlock: 0,
    pos: { x: 0, y: 0, z: 12 },
    lastSeenPos: { x: 0, y: 0, z: 12 },
    lastSeenAge: 0.1,
  };

  // 1. OPEN with wantPreChargeHide must not re-enter HIDE on failedPeekBlock 0.
  const brain1 = {
    mode: 'fight',
    _coverState: {
      state: 'OPEN', stateT: 0, lockT: 0, occluderBlock: 0, edgeSide: 1,
      failedPeekBlock: 0, failedPeekCooldown: 1.0, scanCooldown: 0, scanTick: 0,
    },
  };
  evaluateCoverPeek(brain1, G, actor, 1 / 60, makeMove(), { fire: false, squid: false }, snap, profile, { isRanked: true });
  assert.equal(brain1._coverState.state, 'OPEN', 'OPEN must not re-enter HIDE on a failedPeekBlock while cooldown is active');

  // 2. HIDE exit on failedPeekBlock must reset to OPEN instead of transitioning to PEEK_OUT.
  const brain2 = {
    mode: 'fight',
    _coverState: {
      state: 'HIDE', stateT: 0.60, lockT: 0, occluderBlock: 0, edgeSide: 1, hasPeek: true, peekX: 2, peekZ: 2,
      failedPeekBlock: 0, failedPeekCooldown: 0.8, scanCooldown: 0, scanTick: 0,
    },
  };
  evaluateCoverPeek(brain2, G, actor, 1 / 60, makeMove(), { fire: false, squid: false }, snap, profile, { isRanked: true });
  assert.equal(brain2._coverState.state, 'OPEN', 'HIDE exit on failedPeekBlock must reset to OPEN instead of PEEK_OUT');

  // 3. SHOOT with shotBlocked on failedPeekBlock must not transition to PEEK_OUT.
  const brain3 = {
    mode: 'fight',
    _coverState: {
      state: 'SHOOT', stateT: 0.1, lockT: 0, occluderBlock: 0, edgeSide: 1, hasPeek: true, peekX: 2, peekZ: 2,
      failedPeekBlock: 0, failedPeekCooldown: 0.8, scanCooldown: 0, scanTick: 0, burstWindow: 0.95,
    },
  };
  const snapVisibleBlocked = { ...snap, visible: true };
  evaluateCoverPeek(brain3, G, actor, 1 / 60, makeMove(), { fire: true, squid: false }, snapVisibleBlocked, profile, { isRanked: true });
  assert.equal(brain3._coverState.state, 'OPEN', 'SHOOT must reset to OPEN (not PEEK_OUT) on failedPeekBlock while cooldown is active');
});

test('R20-D1: rejected selectPeekEdge is throttled by rejectedPeekCooldown without triggering blind lateral fallback', () => {
  let groundCalls = 0;
  const block = {
    solid: true,
    grate: false,
    rail: false,
    center: { x: 0, y: 1.0, z: 3.0 },
    half: { x: 1.0, y: 1.0, z: 0.5 },
    aabbMin: { x: -1.0, y: 0, z: 2.5 },
    aabbMax: { x: 1.0, y: 2.0, z: 3.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: {
      blocks: [block],
      groundHeight: () => { groundCalls++; return -20; }, // Both edges over abyss -> rejected
    },
    physics: { los: () => true, bodyFits: () => true },
  };
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 100, weapon: { kind: 'shooter', range: 14 } });
  const profile = deriveCombatBallistics(actor.weapon);
  const snap = {
    hasTarget: true, visible: true, muzzleClear: false, aimRayClipsWall: true,
    canLobOverCover: false, occluderBlock: 0,
    pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 },
  };
  const brain = { mode: 'fight' };
  let callsAfterTick1 = 0;
  for (let i = 0; i < 10; i++) {
    const move = makeMove(0, 0, 0);
    evaluateCoverPeek(brain, G, actor, 1 / 60, move, { fire: true, squid: false }, snap, profile, { isRanked: true });
    assert.equal(move.x, 0, 'rejected peek edges must NOT trigger blind lateral step fallback (R3-3 preserved)');
    if (i === 0) callsAfterTick1 = groundCalls;
  }
  assert.ok(callsAfterTick1 > 0, 'first tick must evaluate candidate edges');
  assert.equal(groundCalls, callsAfterTick1, `subsequent ticks within 0.25s cooldown must not re-run selectPeekEdge (${groundCalls} vs ${callsAfterTick1})`);
});

test('R21-A1 / R22-A1: Charge-Keep stored charge (catalogState.stored & legacy s3Stored) preserves it.fire=true across combat/peek/tail guards', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: {
      segment(_a, _b, out) {
        out.hit = true; out.dist = 1.0; out.block = 0; if (out.normal?.set) out.normal.set(0, 0, -1);
        return out;
      },
      los: () => false,
    },
  };
  const makeSnap = () => ({
    hasTarget: true, visible: false, muzzleClear: false, aimRayClipsWall: true,
    canLobOverCover: false, occluderBlock: -1,
    pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.2,
  });

  // 1. Catalog Charge-Keep (Nautilus 47: wr.catalogState.stored)
  const naut = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80,
    weapon: { kind: 'splatling', id: 's3-splatling-nautilus', range: 16, catalogRecord: { sourceActor: 'WeaponSpinnerSerein' } },
    weaponRunner: { charging: false, streaming: false, charge: 0, catalogState: { stored: { frames: 60, paid: 18, remaining: 1.5 } } },
  });
  const brain1 = { mode: 'fight', _coverTick: 20, _perception: makeSnap() };
  const it1 = { fire: true, squid: false, sub: false, jump: false };
  botCoverPostCombat(brain1, G, naut, 1 / 60, makeMove(0, 0, 1), it1, 0, 0, 10, 16, false);
  assert.equal(it1.fire, true, 'botCoverPostCombat must preserve it.fire=true while catalogState.stored is surfacing');
  botCoverTailFireGuard(brain1, G, naut, it1, 10, 1 / 60);
  assert.equal(it1.fire, true, 'botCoverTailFireGuard must preserve it.fire=true while catalogState.stored is surfacing');
  const it1Peek = { fire: true, squid: false };
  evaluateCoverPeek({ mode: 'fight' }, G, naut, 1 / 60, makeMove(), it1Peek, makeSnap(), deriveCombatBallistics(naut.weapon), { isRanked: false });
  assert.equal(it1Peek.fire, true, 'evaluateCoverPeek must preserve it.fire=true while catalogState.stored is active');

  // 2. Legacy Splat Charger Charge-Keep (id: 'charger', wr.s3Stored, wr.catalogState: null)
  const splatCharger = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80,
    weapon: { kind: 'charger', id: 'charger', range: 20 },
    weaponRunner: { charging: false, streaming: false, charge: 0, catalogState: null, s3Stored: { remaining: 1.0, fireDelay: 0.15 } },
  });
  const brain2 = { mode: 'fight', _coverTick: 21, _perception: makeSnap() };
  const it2 = { fire: true, squid: false, sub: false, jump: false };
  botCoverPostCombat(brain2, G, splatCharger, 1 / 60, makeMove(0, 0, 1), it2, 0, 0, 10, 20, false);
  assert.equal(it2.fire, true, 'botCoverPostCombat must preserve it.fire=true while legacy wr.s3Stored is active');
  const it2Peek = { fire: true, squid: false };
  evaluateCoverPeek({ mode: 'fight' }, G, splatCharger, 1 / 60, makeMove(), it2Peek, makeSnap(), deriveCombatBallistics(splatCharger.weapon), { isRanked: false });
  assert.equal(it2Peek.fire, true, 'evaluateCoverPeek must preserve it.fire=true while legacy wr.s3Stored is active');

  // 3. Negative control: without stored charge (stored: null, s3Stored: null), wall-clipped it.fire is suppressed.
  naut.weaponRunner.catalogState.stored = null;
  const brain3 = { mode: 'fight', _coverTick: 22, _perception: makeSnap() };
  const it3 = { fire: true, squid: false, sub: false, jump: false };
  botCoverPostCombat(brain3, G, naut, 1 / 60, makeMove(0, 0, 1), it3, 0, 0, 10, 16, false);
  assert.equal(it3.fire, false, 'negative control: without stored charge, occluded direct-fire it.fire must be suppressed');
});

test('R21-A2: R-PEN/5H loaded magazine rounds stay in SHOOT after shot 1 and do not trigger false pre-charge HIDE', () => {
  const block = {
    solid: true, grate: false, rail: false,
    center: { x: 0, y: 1.0, z: 3.0 }, half: { x: 1.0, y: 1.0, z: 0.5 },
    aabbMin: { x: -1.0, y: 0, z: 2.5 }, aabbMax: { x: 1.0, y: 2.0, z: 3.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: {
      blocks: [block],
      queryBlocks: (_x0, _z0, _x1, _z1, out) => { out.length = 0; out.push(0); return out; },
      groundHeight: () => 0,
    },
    physics: { los: (a) => Math.abs(a.x) > 1.2, bodyFits: () => true },
  };
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 1,
    weapon: { kind: 'charger', id: 's3-charger-pencil', range: 22, catalogRecord: { sourceActor: 'WeaponChargerPencil' } },
    weaponRunner: { charging: false, streaming: false, charge: 0, catalogState: { rounds: 4, pressed: false } },
  });
  const profile = deriveCombatBallistics(actor.weapon);

  // 1. SHOOT right after firing shot 1 of 5 (prevCharging=true -> charging=false, rounds=4): must stay in SHOOT.
  const brainShoot = {
    mode: 'fight',
    _coverState: {
      state: 'SHOOT', stateT: 0.10, lockT: 0, occluderBlock: 0, edgeSide: 1,
      hasHide: true, hideX: 0, hideZ: 1.5, hasPeek: true, peekX: 2, peekZ: 2,
      prevCharging: true, burstWindow: 0.95,
    },
  };
  const snapVis = {
    hasTarget: true, visible: true, muzzleClear: true, aimRayClipsWall: false,
    canLobOverCover: false, occluderBlock: -1,
    pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 },
  };
  evaluateCoverPeek(brainShoot, G, actor, 1 / 60, makeMove(), { fire: true, squid: false }, snapVis, profile, { isRanked: true });
  assert.equal(brainShoot._coverState.state, 'SHOOT', 'R-PEN/5H must stay in SHOOT while loaded magazine rounds remain');

  // 2. OPEN with !visible and rounds=4: must not enter false pre-charge HIDE.
  const brainOpen = { mode: 'fight' };
  const snapOcc = {
    hasTarget: true, visible: false, muzzleClear: true, aimRayClipsWall: false,
    canLobOverCover: false, occluderBlock: 0,
    pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 },
  };
  evaluateCoverPeek(brainOpen, G, actor, 1 / 60, makeMove(), { fire: false, squid: false }, snapOcc, profile, { isRanked: true });
  assert.equal(brainOpen._coverState.state, 'OPEN', 'R-PEN/5H with loaded rounds must not enter pre-charge HIDE from OPEN');

  // 3. HIDE with rounds=4 and !pressed after minHold + recovered: must exit HIDE without forcing it.fire=true.
  const brainHide = {
    mode: 'fight',
    _coverState: {
      state: 'HIDE', stateT: 0.35, lockT: 0, occluderBlock: 0, edgeSide: 1,
      hasHide: true, hideX: 0, hideZ: 1.5, hasPeek: true, peekX: 2, peekZ: 2,
    },
  };
  const itHide = { fire: false, squid: false };
  evaluateCoverPeek(brainHide, G, actor, 1 / 60, makeMove(), itHide, snapOcc, profile, { isRanked: true });
  assert.equal(brainHide._coverState.state, 'PEEK_OUT', 'R-PEN/5H in HIDE with loaded rounds must exit once recovered instead of stalling for maxHold');
  assert.equal(itHide.fire, false, 'R-PEN/5H HIDE->PEEK_OUT with loaded unpressed rounds must not force it.fire=true');
});

test('R22-C1: SHOOT -> HIDE cover duck sets justTransitioned and is not reversed back into the open by anti-jitter', () => {
  const actor = makeActor({
    pos: { x: 2.0, y: 0, z: 2.0 }, hp: 100, ink: 80, groundTeam: 1,
    weapon: { kind: 'charger', id: 'charger', range: 20 },
    weaponRunner: { charging: false, streaming: false, charge: 0 },
  });
  const profile = deriveCombatBallistics(actor.weapon);
  const G = { PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 }, level: { blocks: [], groundHeight: () => 0 } };
  const snap = {
    hasTarget: true, visible: true, muzzleClear: true, aimRayClipsWall: false,
    canLobOverCover: false, occluderBlock: 0,
    pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 },
  };
  const brain = {
    mode: 'fight',
    _coverTick: 30,
    _coverLastX: 2.0,
    _coverLastZ: 2.0,
    _perception: snap,
    _coverState: {
      state: 'SHOOT', stateT: 0.08, lockT: 0, occluderBlock: 0, edgeSide: 1,
      hasHide: true, hideX: 0, hideZ: 2.0, hasPeek: true, peekX: 2.0, peekZ: 2.0,
      prevCharging: true, burstWindow: 0.55,
    },
    _jitterState: { hasPrev: true, dirX: 1, dirZ: 0, latSign: -1, dwellT: 0.20 },
  };
  const move = makeMove(1, 0, 0);
  const it = { fire: false, squid: false, jump: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, move, it, snap, profile, { isRanked: true });
  assert.equal(brain._coverState.state, 'HIDE', 'charger releasing shot in SHOOT must transition to HIDE');
  assert.equal(brain._coverState.justTransitioned, true, 'SHOOT -> HIDE must set justTransitioned even when prevStateT < 0.55');
  assert.ok(move.x < -0.5, 'HIDE must steer back toward hideX behind cover');
  botCoverPreTailClearance(brain, G, actor, 1 / 60, move, it, false);
  assert.ok(move.x < -0.5, `anti-jitter must not reverse SHOOT -> HIDE cover duck back into the open (got move.x=${move.x})`);
});

test('R23-B1: botCoverTailFireGuard never overrides retreat or it.squid=true back into charge-hold', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: {
      segment(_a, _b, out) {
        out.hit = true; out.dist = 1.0; out.block = 0; if (out.normal?.set) out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const snap = {
    hasTarget: true, visible: false, muzzleClear: false, aimRayClipsWall: true,
    pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 },
  };

  // 1. Retreating charger on own ink (it.squid=true): must stay in squid form with it.fire=false.
  const charger = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 30, ink: 80, groundTeam: 1,
    weapon: { kind: 'charger', id: 'charger', range: 20 },
    weaponRunner: { charging: true, streaming: false, charge: 0.65 },
  });
  const b1 = { mode: 'retreat', _perception: snap, _chargeHoldWallT: 0 };
  const it1 = { fire: false, squid: true };
  botCoverTailFireGuard(b1, G, charger, it1, 10, 1 / 60);
  assert.equal(it1.squid, true, 'retreat squid-cancel must not be overridden back to kid form');
  assert.equal(it1.fire, false, 'retreat squid-cancel must not force it.fire=true');
  assert.equal(b1._chargeHoldWallT, 0);

  // 2. Retreating charger off own ink (it.squid=false): cancels immediately rather than holding charge for 0.45s.
  const b2 = { mode: 'retreat', _perception: snap, _chargeHoldWallT: 0 };
  const it2 = { fire: false, squid: false };
  botCoverTailFireGuard(b2, G, charger, it2, 10, 1 / 60);
  assert.equal(it2.squid, true, 'retreating charger off own ink must cancel immediately instead of holding charge');
  assert.equal(it2.fire, false);
  assert.equal(b2._chargeHoldWallT, 0);

  // 3. Retreating R-PEN/5H with loaded pressed magazine and it.squid=true: must stay in squid form.
  const pencil = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 30, ink: 80, groundTeam: 1,
    weapon: { kind: 'charger', id: 's3-charger-pencil', range: 22, catalogRecord: { sourceActor: 'WeaponChargerPencil' } },
    weaponRunner: { charging: false, streaming: false, charge: 0, catalogState: { rounds: 4, pressed: true } },
  });
  const b3 = { mode: 'retreat', _perception: snap, _chargeHoldWallT: 0 };
  const it3 = { fire: false, squid: true };
  botCoverTailFireGuard(b3, G, pencil, it3, 10, 1 / 60);
  assert.equal(it3.squid, true, 'retreating R-PEN/5H squid-cancel must not be overridden');
  assert.equal(it3.fire, false);
  assert.equal(b3._chargeHoldWallT, 0);

  // 4. Negative control: fighting charger with it.squid=false still holds charge while peeking.
  const chargerFight = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 1,
    weapon: { kind: 'charger', id: 'charger', range: 20 },
    weaponRunner: { charging: true, streaming: false, charge: 0.65 },
  });
  const b4 = { mode: 'fight', _perception: snap, _chargeHoldWallT: 0 };
  const it4 = { fire: false, squid: false };
  botCoverTailFireGuard(b4, G, chargerFight, it4, 10, 1 / 60);
  assert.equal(it4.fire, true, 'negative control: fight-mode wall-clipped charger must still hold charge');
  assert.equal(it4.squid, false);
  assert.ok(b4._chargeHoldWallT > 0);
});

test('R24-B1: botCoverTailFireGuard honors ranked objective swimming (it.squid=true) and cancels immediately on Tower ride', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: {
      segment(_a, _b, out) {
        out.hit = true; out.dist = 1.0; out.block = 0; if (out.normal?.set) out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const snap = {
    hasTarget: true, visible: true, muzzleClear: false, aimRayClipsWall: true,
    pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 },
  };
  const charger = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 1,
    weapon: { kind: 'charger', id: 'charger', range: 20 },
    weaponRunner: { charging: true, streaming: false, charge: 0.65 },
  });

  // 1. Ranked ride swim (it.squid=true): must stay in squid form with it.fire=false.
  const b1 = { mode: 'ranked', _rankedAction: 'ride', aimYaw: 0, aimPitch: 0, _perception: snap, _chargeHoldWallT: 0 };
  const it1 = { fire: false, squid: true };
  botCoverTailFireGuard(b1, G, charger, it1, 10, 1 / 60);
  assert.equal(it1.squid, true, 'ranked ride swim must not be overridden back to kid form');
  assert.equal(it1.fire, false);
  assert.equal(b1._chargeHoldWallT, 0);

  // 2. Ranked ride off own ink (it.squid=false): cancels immediately rather than holding charge for 0.45s.
  const b2 = { mode: 'ranked', _rankedAction: 'ride', aimYaw: 0, aimPitch: 0, _perception: snap, _chargeHoldWallT: 0 };
  const it2 = { fire: false, squid: false };
  botCoverTailFireGuard(b2, G, charger, it2, 10, 1 / 60);
  assert.equal(it2.squid, true, 'ranked ride off own ink must cancel stale duel charge immediately');
  assert.equal(it2.fire, false);
  assert.equal(b2._chargeHoldWallT, 0);

  // 3. Ranked collect swim with pressed R-PEN/5H magazine (it.squid=true): must stay in squid form.
  const pencil = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 1,
    weapon: { kind: 'charger', id: 's3-charger-pencil', range: 22, catalogRecord: { sourceActor: 'WeaponChargerPencil' } },
    weaponRunner: { charging: false, streaming: false, charge: 0, catalogState: { rounds: 4, pressed: true } },
  });
  const b3 = { mode: 'ranked', _rankedAction: 'collect', aimYaw: 0, aimPitch: 0, _perception: snap, _chargeHoldWallT: 0 };
  const it3 = { fire: false, squid: true };
  botCoverTailFireGuard(b3, G, pencil, it3, 10, 1 / 60);
  assert.equal(it3.squid, true, 'ranked collect swim for R-PEN/5H must stay in squid form');
  assert.equal(it3.fire, false);
  assert.equal(b3._chargeHoldWallT, 0);
});

test('R25-A1: botCoverTailFireGuard preserves active-special squid swim and Zipcaster grapple inputs', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: {
      segment(_a, _b, out) {
        out.hit = true; out.dist = 1.0; out.block = 0; if (out.normal?.set) out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const snapHidden = {
    hasTarget: true, visible: false, muzzleClear: false, aimRayClipsWall: true,
    pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 },
  };
  const snapVisible = {
    hasTarget: true, visible: true, muzzleClear: false, aimRayClipsWall: true,
    pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 },
  };

  // 1. Zipcaster ready swim-back (!enemy -> it.fire=false, it.squid=true): must preserve squid swim.
  const stamper = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 1,
    specialActive: { id: 'zipcaster', phase: 'ready', t: 1.0 },
    weapon: { kind: 'splatana', id: 's3-saber-normal', range: 12, catalogRecord: { sourceActor: 'WeaponSaberNormal' } },
    weaponRunner: { charging: true, streaming: false, charge: 0.6 },
  });
  const b1 = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: snapHidden, _chargeHoldWallT: 0 };
  const it1 = { fire: false, squid: true, sub: false };
  botCoverTailFireGuard(b1, G, stamper, it1, 8, 1 / 60);
  assert.equal(it1.squid, true, 'Zipcaster swim-back must keep it.squid=true');
  assert.equal(it1.fire, false, 'Zipcaster swim-back must keep it.fire=false');
  assert.equal(b1._chargeHoldWallT, 0);

  // 2. Zipcaster grapple launch (it.fire=false, it.squid=false, it.sub=true): must not re-arm fire.
  const b2 = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: snapVisible, _chargeHoldWallT: 0 };
  const it2 = { fire: false, squid: false, sub: true };
  botCoverTailFireGuard(b2, G, stamper, it2, 8, 1 / 60);
  assert.equal(it2.fire, false, 'Zipcaster grapple must not be clobbered with it.fire=true');
  assert.equal(it2.squid, false, 'Zipcaster grapple must not force it.squid=true');
  assert.equal(it2.sub, true);
  assert.equal(b2._chargeHoldWallT, 0);

  // 3. Killer Wail 5.1 post-40F (!enemy -> it.fire=false, it.squid=true) on Bamboozler: preserve swim.
  const bamboo = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 1,
    specialActive: { id: 'killerWail', t: 1.0 },
    weapon: { kind: 'charger', id: 's3-charger-light', range: 18, catalogRecord: { sourceActor: 'WeaponChargerLight' } },
    weaponRunner: { charging: true, streaming: false, charge: 0.7 },
  });
  const b3 = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: snapHidden, _chargeHoldWallT: 0 };
  const it3 = { fire: false, squid: true, sub: false };
  botCoverTailFireGuard(b3, G, bamboo, it3, 10, 1 / 60);
  assert.equal(it3.squid, true, 'Killer Wail post-40F swim must keep it.squid=true');
  assert.equal(it3.fire, false);
  assert.equal(b3._chargeHoldWallT, 0);

  // 4. Negative control: no active special releasing charge (it.fire=false, it.squid=false) in fight mode still holds charge on wall-clip.
  const normalStamper = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 1,
    weapon: { kind: 'splatana', id: 's3-saber-normal', range: 12, catalogRecord: { sourceActor: 'WeaponSaberNormal' } },
    weaponRunner: { charging: true, streaming: false, charge: 0.6 },
  });
  const b4 = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: snapVisible, _chargeHoldWallT: 0 };
  const it4 = { fire: false, squid: false, sub: false };
  botCoverTailFireGuard(b4, G, normalStamper, it4, 8, 1 / 60);
  assert.equal(it4.fire, true, 'fight mode without active special must still hold charge on wall-clip');
  assert.equal(it4.squid, false);
  assert.ok(b4._chargeHoldWallT > 0);
});

test('R26-A1: Killer Wail 5.1 jump keeps wall-clip charge protection while Zipcaster wallCling jump exits cleanly', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: {
      segment(_a, _b, out) {
        out.hit = true; out.dist = 1.0; out.block = 0; if (out.normal?.set) out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const snapVisible = {
    hasTarget: true, visible: true, muzzleClear: false, aimRayClipsWall: true,
    pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 },
  };

  // 1. Killer Wail 5.1 post-40F jump (Tri-Stringer / Bamboozler): must STILL hold charge on wall-clip.
  const bamboo = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 1,
    specialActive: { id: 'killerWail', t: 1.0 },
    weapon: { kind: 'charger', id: 's3-charger-light', range: 18, catalogRecord: { sourceActor: 'WeaponChargerLight' } },
    weaponRunner: { charging: true, streaming: false, charge: 0.7 },
  });
  const b1 = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: snapVisible, _chargeHoldWallT: 0 };
  const it1 = { fire: false, squid: false, sub: false, jump: true };
  botCoverTailFireGuard(b1, G, bamboo, it1, 10, 1 / 60);
  assert.equal(it1.fire, true, 'Killer Wail 5.1 jump must not bypass wall-clip charge hold');
  assert.ok(b1._chargeHoldWallT > 0);

  // 2. Zipcaster wallCling jump detach: must preserve it.fire=false, it.jump=true without clobbering.
  const stamperCling = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 1,
    specialActive: { id: 'zipcaster', phase: 'ready', wallCling: true, t: 1.0 },
    weapon: { kind: 'splatana', id: 's3-saber-normal', range: 12, catalogRecord: { sourceActor: 'WeaponSaberNormal' } },
    weaponRunner: { charging: true, streaming: false, charge: 0.6 },
  });
  const b2 = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: snapVisible, _chargeHoldWallT: 0 };
  const it2 = { fire: false, squid: false, sub: false, jump: true };
  botCoverTailFireGuard(b2, G, stamperCling, it2, 8, 1 / 60);
  assert.equal(it2.fire, false, 'Zipcaster wallCling jump detach must preserve it.fire=false');
  assert.equal(it2.jump, true);
  assert.equal(b2._chargeHoldWallT, 0);

  // 3. Zipcaster NOT wall-clinging with ordinary jump: must still hold charge on wall-clip.
  const stamperGround = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 1,
    specialActive: { id: 'zipcaster', phase: 'ready', wallCling: false, t: 1.0 },
    weapon: { kind: 'splatana', id: 's3-saber-normal', range: 12, catalogRecord: { sourceActor: 'WeaponSaberNormal' } },
    weaponRunner: { charging: true, streaming: false, charge: 0.6 },
  });
  const b3 = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: snapVisible, _chargeHoldWallT: 0 };
  const it3 = { fire: false, squid: false, sub: false, jump: true };
  botCoverTailFireGuard(b3, G, stamperGround, it3, 8, 1 / 60);
  assert.equal(it3.fire, true, 'Non-wallCling Zipcaster jump must keep wall-clip charge hold');
  assert.ok(b3._chargeHoldWallT > 0);
});

test('R26-B1: rankedUpdate restores _chargeHoldWallT across speculative update() so Stringer wall-hold times out cleanly', () => {
  const mkVec = (x = 0, y = 0, z = 0) => ({
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
  });
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 1, slot: 0, team: 0,
    aimPoint: mkVec(),
    weapon: { kind: 'stringer', id: 's3-stringer-normal', range: 18, catalogRecord: { sourceActor: 'WeaponStringerNormal' } },
    weaponRunner: { charging: true, streaming: false, charge: 1.0 },
  });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 14 }, team: 1, alive: true });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: {
      segment(_a, _b, out) {
        out.hit = true; out.dist = 1.0; out.block = 0; if (out.normal?.set) out.normal.set(0, 0, -1);
        return out;
      },
      los() { return true; },
    },
    nav: { valid: false, nodes: [] },
    match: {
      ranked: {
        mode: 'rainmaker',
        frame: { actors: [{ id: 'a0', pos: actor.pos, team: 0, alive: true }], inputs: {} },
        rule: {
          state: { carrier: null },
          botGoal: () => ({ action: 'barrier', pos: { x: 0, y: 0, z: 10 }, aim: { x: 0, y: 1, z: 10 } }),
        },
      },
    },
  };
  function MockBrain() {}
  MockBrain.prototype.update = function (dt) {
    // Simulate speculative fight-mode botCoverPostCombat resetting _chargeHoldWallT to 0
    this.mode = 'fight';
    this.target = enemy;
    this.seeTimer = 1.2;
    this._perception = { hasTarget: true, visible: true, muzzleClear: true, canLobOverCover: true, pos: enemy.pos, lastSeenPos: enemy.pos };
    this._chargeHoldWallT = 0;
    this._tail(dt, mkVec(), 0, 0, 10, false);
  };
  MockBrain.prototype._tail = function (dt, _mv, _yaw, _pitch, aimDist, _moving) {
    botCoverTailFireGuard(this, G, this.a, this.a.intent, aimDist, dt);
  };
  MockBrain.prototype._steer = function () { return mkVec(); };
  MockBrain.prototype._pathTo = function () { return true; };
  MockBrain.prototype._wet = function () { return false; };
  MockBrain.prototype._edgeGuard = function () {};

  const unwrap = installRankedBots({ G, BotBrain: MockBrain, PLAYER: G.PLAYER, nativeTower: null });
  try {
    const brain = new MockBrain();
    brain.a = actor;
    brain.mode = 'ranked';
    brain.target = enemy;
    brain.seeTimer = 1.2;
    brain.aimYaw = 0;
    brain.aimPitch = 0;
    brain._chargeHoldWallT = 0;
    let cancelledAt = -1;
    for (let i = 0; i < 40; i++) {
      actor.intent = { fire: false, squid: false, jump: false, sub: false, move: mkVec() };
      brain.update(1 / 60);
      if (actor.intent.squid === true && actor.intent.fire === false) {
        cancelledAt = i;
        break;
      }
    }
    assert.ok(cancelledAt >= 20 && cancelledAt < 40, `Stringer barrier wall-clip must accumulate _chargeHoldWallT across speculative ticks and cancel around 0.45s (got tick ${cancelledAt})`);
  } finally {
    unwrap();
  }
});

test('R26-C1: stale _jitterState resets on botCoverResetState, mode exit, and target switch', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, lastDamage: 99 });
  const enemyA = makeActor({ pos: { x: 0, y: 0, z: 10 }, team: 1 });
  const enemyB = makeActor({ pos: { x: 0, y: 0, z: -10 }, team: 1 });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { out.hit = false; return out; }, los() { return true; } },
  };
  const snapA = { hasTarget: true, visible: true, pos: enemyA.pos, lastSeenPos: enemyA.pos };
  const brain = {
    a: actor, mode: 'fight', target: enemyA, _coverTargetRef: enemyA, _perception: snapA,
    _jitterState: { hasPrev: true, dirX: 1, dirZ: 0, latSign: 1, dwellT: 0.0 },
  };

  // 1. botCoverResetState resets stale heading so new fight reversal (-1, 0) is NOT hijacked back to (+1, 0).
  botCoverResetState(brain);
  assert.equal(brain._jitterState.hasPrev, false);
  const move1 = { x: -1, y: 0, z: 0 };
  botCoverPreTailClearance(brain, G, actor, 1 / 60, move1, { jump: false });
  assert.ok(move1.x < -0.5, 'new fight after reset must keep intended (-1, 0) heading');

  // 2. Leaving fight mode resets _jitterState.
  brain._jitterState = { hasPrev: true, dirX: 1, dirZ: 0, latSign: 1, dwellT: 0.0 };
  brain.mode = 'retreat';
  botCoverPreTailClearance(brain, G, actor, 1 / 60, { x: -1, y: 0, z: 0 }, { jump: false });
  assert.equal(brain._jitterState.hasPrev, false, 'retreat mode exit must clear stale _jitterState');

  // 3. Target switch in botCoverUpdatePerception resets _jitterState.
  brain.mode = 'fight';
  brain._perception = null;
  brain._coverTargetRef = enemyA;
  brain._jitterState = { hasPrev: true, dirX: 1, dirZ: 0, latSign: 1, dwellT: 0.0 };
  brain.target = enemyB;
  botCoverUpdatePerception(brain, G, actor, 1 / 60);
  assert.equal(brain._jitterState.hasPrev, false, 'target switch must clear stale _jitterState');
});

test('R27-A1: botCoverTailFireGuard never forces it.squid=true on grates, enemy ink, or Tower riders', () => {
  const G = {
    match: { rankedWorld: { towerBlockId: 10, towerPoleBlockId: 11 } },
    level: { blocks: { 10: { id: 10 }, 25: { id: 25 } }, groundHeight: () => 0 },
    physics: {
      segment(_a, _b, out) {
        out.hit = true; out.dist = 1.0; out.block = 25; if (out.normal?.set) out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const snap = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 } };

  // 1. Charger on grate at timeout: must not force it.squid=true.
  const chargerGrate = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 1,
    ground: { hit: true, block: 25, grate: true },
    weapon: { kind: 'charger', id: 's3-charger-normal', range: 22 },
    weaponRunner: { charging: true, streaming: false, charge: 0.7 },
  });
  const b1 = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: snap, _chargeHoldWallT: 0.46 };
  const it1 = { fire: false, squid: false };
  botCoverTailFireGuard(b1, G, chargerGrate, it1, 10, 1 / 60);
  assert.equal(it1.squid, false, 'Charger on grate must not fall through via forced squid');
  assert.equal(it1.fire, false);

  // 2. R-PEN/5H in retreat on enemy ink: must not force it.squid=true.
  const rpenEnemyInk = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, groundTeam: 2,
    ground: { hit: true, block: 25, grate: false },
    weapon: { kind: 'charger', id: 's3-charger-pencil', range: 22 },
    weaponRunner: { charging: false, streaming: false, catalogState: { rounds: 3, pressed: true } },
  });
  const b2 = { mode: 'retreat', aimYaw: 0, aimPitch: 0, _perception: snap, _chargeHoldWallT: 0 };
  const it2 = { fire: false, squid: false };
  botCoverTailFireGuard(b2, G, rpenEnemyInk, it2, 10, 1 / 60);
  assert.equal(it2.squid, false, 'R-PEN/5H retreating on enemy ink must not force squid');
  assert.equal(it2.fire, false);
});

test('R27-A2: Blaster airburst clearance uses fixed effectiveRange instead of phantom early detonation at hd << effectiveRange', () => {
  const G = {
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { if (out) { out.hit = false; return out; } return { hit: false }; } },
  };
  const rangeBlaster = {
    id: 's3-blaster-long',
    catalogRecord: {
      family: 'blaster',
      matchmakingRange: 17.0,
      parameters: { BlastParam: { DistanceDamage: [{ Damage: 700, Distance: 1.0 }, { Damage: 500, Distance: 3.335 }] } },
    },
  };
  const profile = deriveCombatBallistics(rangeBlaster);
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, weapon: rangeBlaster });
  const snapBlocked = { hasTarget: true, visible: true, muzzleClear: false };

  // Target at 7.0m (well inside 17.0m fuse distance): cannot airburst at 7.0m.
  const resClose = evaluateLobClearance(G, actor, { x: 0, y: 0, z: 7.0 }, profile, snapBlocked, 1);
  assert.equal(resClose.canLob, false, 'Range Blaster must not claim airburst clearance at 7m when fuse is 17m');

  // Target at 13.7m (near catalog fallback fuseDist = 17.0 - 3.335 = 13.665m): legal airburst over clear air.
  const resAtFuse = evaluateLobClearance(G, actor, { x: 0, y: 0, z: 13.7 }, profile, snapBlocked, 10);
  assert.equal(resAtFuse.canLob, true, 'Range Blaster should allow airburst clearance near true fuse distance');
});

test('R27-A3: deriveCombatBallistics reads ChargeFrame_Second and nested ChargeParam.ChargeFrameFullCharge accurately', () => {
  const hydra = {
    id: 's3-spinner-hyper',
    catalogRecord: { family: 'splatling', matchmakingRange: 21, parameters: { WeaponParam: { ChargeFrame_Second: 150 } } },
  };
  const triStringer = {
    id: 's3-stringer-normal',
    catalogRecord: { family: 'stringer', matchmakingRange: 20, parameters: { spl__WeaponStringerParam: { ChargeParam: { ChargeFrameFullCharge: 72 } } } },
  };
  const stamper = {
    id: 's3-saber-normal',
    catalogRecord: { family: 'splatana', matchmakingRange: 13, parameters: { spl__WeaponSaberParam: { ChargeParam: { ChargeFrameFullCharge: 20 } } } },
  };
  assert.ok(Math.abs(deriveCombatBallistics(hydra).chargeDurationSec - 2.5) < 1e-6);
  assert.ok(Math.abs(deriveCombatBallistics(triStringer).chargeDurationSec - 1.2) < 1e-6);
  assert.ok(Math.abs(deriveCombatBallistics(stamper).chargeDurationSec - (20 / 60)) < 1e-6);
});

test('R27-B1: rankedUpdate restores bombCd when steerRanked discards a speculative cover-bomb throw', () => {
  const mkVec = (x = 0, y = 0, z = 0) => ({
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
  });
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 90, groundTeam: 1, slot: 0, team: 0, aimPoint: mkVec() });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10 }, team: 1, alive: true });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { out.hit = false; return out; }, los() { return false; } },
    nav: { valid: false, nodes: [] },
    match: {
      ranked: {
        mode: 'zones',
        frame: { actors: [{ id: 'a0', pos: actor.pos, team: 0, alive: true }], inputs: {} },
        rule: { state: {}, botGoal: () => ({ action: 'paint', pos: { x: 0, y: 0, z: 10 } }) },
      },
    },
  };
  function MockBrain() {}
  MockBrain.prototype.update = function (dt) {
    this.mode = 'fight';
    this.target = enemy;
    this.seeTimer = 0.5;
    this._perception = { hasTarget: true, visible: false, hidden: true, lastSeenAge: 0.4, pos: enemy.pos, lastSeenPos: enemy.pos };
    // Simulate speculative evaluateCoverBombTactic arming a bomb and setting bombCd = 5.5
    this.a.intent.sub = true;
    this._bombAim = true;
    this.bombCd = 5.5;
    this._tail(dt, mkVec(), 0, 0, 10, false);
  };
  MockBrain.prototype._tail = function () {};
  MockBrain.prototype._steer = function () { return mkVec(); };
  MockBrain.prototype._pathTo = function () { return true; };
  MockBrain.prototype._wet = function () { return false; };
  MockBrain.prototype._edgeGuard = function () {};

  const unwrap = installRankedBots({ G, BotBrain: MockBrain, PLAYER: G.PLAYER, nativeTower: null });
  try {
    const brain = new MockBrain();
    brain.a = actor;
    brain.mode = 'ranked';
    brain.target = enemy;
    brain.bombCd = 0;
    actor.intent = { fire: false, squid: false, jump: false, sub: false, move: mkVec() };
    brain.update(1 / 60);
    assert.equal(actor.intent.sub, false, 'steerRanked discards speculative sub');
    assert.ok(brain.bombCd <= 0, `discarded speculative bomb must not burn bombCd to 5.5 (got ${brain.bombCd})`);
  } finally {
    unwrap();
  }
});

test('R27-C1: sustained wall-slide / ledge-clamp accumulates dwellT instead of livelocking at 0', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 80, lastDamage: 99 });
  const brain = {
    a: actor,
    mode: 'fight',
    _wallHoldT: 0.15,
    _perception: { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 10 } },
    _jitterState: { hasPrev: true, dirX: 1, dirZ: 0, latSign: 1, dwellT: 0.20 },
  };
  for (let i = 0; i < 45; i++) {
    const move = { x: 1, y: 0, z: 0 };
    applyAntiJitterDamping(brain, 1 / 60, move, brain._perception, actor, true);
  }
  assert.ok(brain._jitterState.dwellT >= 0.70, `sustained wall slide must reach dwellT >= 0.70 (got ${brain._jitterState.dwellT})`);
});

test('R27-C2: evaluateCoverPeek exits SHOOT to OPEN when target enters sameFloorCqb instead of tethering to stale peekPos', () => {
  const actor = makeActor({ pos: { x: 2.0, y: 0, z: 0 }, hp: 80, ink: 80, lastDamage: 99 });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { out.hit = false; return out; }, los() { return true; } },
  };
  const snap = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 2.0, y: 0, z: 3.0 }, lastSeenPos: { x: 2.0, y: 0, z: 3.0 } };
  const brain = {
    a: actor, mode: 'fight', noProg: 0,
    _coverState: { state: 'SHOOT', stateT: 0.5, hasPeek: true, peekX: 0, peekZ: 0, occluderBlock: 1, edgeSide: 1, burstWindow: 0.7, lockT: 0 },
  };
  const move = { x: 1, y: 0, z: 0, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } };
  evaluateCoverPeek(brain, G, actor, 1 / 60, move, { fire: true, squid: false }, snap, { effectiveRange: 12, isChargeWeapon: false }, {});
  assert.equal(brain._coverState.state, 'OPEN', 'SHOOT must exit to OPEN when engagement enters sameFloorCqb');
  assert.equal(move.x, 1, 'native CQB move must not be overwritten back toward stale peekPos');
});

test('R27-D1: botCoverSelectRetreat throttles failed retreat searches for 0.35s to prevent 60Hz A*/LOS spin', () => {
  let groundCalls = 0;
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 30, ink: 80 });
  const G = {
    level: { groundHeight() { groundCalls++; return -20; }, fallDeathY: -10 },
    physics: { los() { return true; }, bodyFits() { return false; } },
    paint: { regionStats() { return { n: 0, own: 0, empty: 0, enemy: 0 }; } },
    nav: { valid: false, nodes: [] },
  };
  const brain = { a: actor, t: 10.0, _perception: { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 8 } }, _pathTo: () => false };

  // First failed call runs the search and sets 0.35s cooldown.
  assert.equal(botCoverSelectRetreat(brain, G, actor), false);
  const callsAfterFirst = groundCalls;
  assert.ok(callsAfterFirst > 0);

  // Subsequent ticks within 0.35s must skip search completely (0 additional groundHeight calls).
  for (let i = 1; i <= 15; i++) {
    brain.t = 10.0 + i / 60;
    assert.equal(botCoverSelectRetreat(brain, G, actor), false);
  }
  assert.equal(groundCalls, callsAfterFirst, 'cooldown must suppress repeated retreat search within 0.35s');

  // After 0.35s cooldown expires, search runs again.
  brain.t = 10.40;
  assert.equal(botCoverSelectRetreat(brain, G, actor), false);
  assert.ok(groundCalls > callsAfterFirst, 'search must resume after 0.35s cooldown');
});

test('R28-A1: catalog Blaster fuseDist matches BurstFrame/MoveParam physics instead of matchmakingRange', async () => {
  const { MAIN_WEAPON_CATALOG } = await import('../runtime/main-weapon-catalog-data.mjs');
  const G = {
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { if (out) { out.hit = false; return out; } return { hit: false }; } },
  };
  const lunaRec = MAIN_WEAPON_CATALOG.records.find((r) => r.id === 's3-blaster-short');
  const rangeRec = MAIN_WEAPON_CATALOG.records.find((r) => r.id === 's3-blaster-long');
  assert.ok(lunaRec && rangeRec, 'catalog records must exist');

  const lunaProf = deriveCombatBallistics({ id: lunaRec.id, catalogRecord: lunaRec });
  const rangeProf = deriveCombatBallistics({ id: rangeRec.id, catalogRecord: rangeRec });

  assert.ok(Math.abs(lunaProf.fuseDist - 7.35) < 0.15, `Luna fuseDist should be ~7.35m (got ${lunaProf.fuseDist})`);
  assert.ok(Math.abs(rangeProf.fuseDist - 13.37) < 0.15, `Range Blaster fuseDist should be ~13.37m (got ${rangeProf.fuseDist})`);
  assert.ok(lunaProf.optMax < 11.25, `Luna optMax must stay within actual max reach 11.25m (got ${lunaProf.optMax})`);
  assert.ok(rangeProf.optMax < 16.71, `Range optMax must stay within actual max reach 16.71m (got ${rangeProf.optMax})`);

  const snapBlocked = { hasTarget: true, visible: true, muzzleClear: false };
  const lunaActor = makeActor({ pos: { x: 0, y: 0, z: 0 }, weapon: { id: lunaRec.id, catalogRecord: lunaRec } });
  assert.equal(evaluateLobClearance(G, lunaActor, { x: 0, y: 0, z: 7.35 }, lunaProf, snapBlocked, 1).canLob, true, 'Luna must allow airburst at true fuse 7.35m');
  assert.equal(evaluateLobClearance(G, lunaActor, { x: 0, y: 0, z: 13.5 }, lunaProf, snapBlocked, 10).canLob, false, 'Luna must reject airburst past actual max reach 13.5m');
});

test('R28-B1: rankedUpdate refunds Blaster/Slosher coverShots reservation when speculative nativeTail is discarded by steerRanked', () => {
  const mkVec = (x = 0, y = 0, z = 0) => ({
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
  });
  const blaster = { id: 'blaster', kind: 'blaster', range: 10.5, splashRadius: 3.0 };
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 90, groundTeam: 1, slot: 0, team: 0, weapon: blaster, aimPoint: mkVec() });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10.5 }, team: 1, alive: true });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { if (out) { out.hit = false; return out; } return { hit: false }; }, los() { return true; } },
    nav: { valid: false, nodes: [] },
    match: {
      ranked: {
        mode: 'zones',
        frame: { actors: [{ id: 'a0', pos: actor.pos, team: 0, alive: true }], inputs: {} },
        rule: { state: {}, botGoal: () => ({ action: 'paint', pos: { x: 0, y: 0, z: 10 } }) },
      },
    },
  };
  const blasterState = { coverShots: 0 };
  function MockBrain() {}
  MockBrain.prototype.update = function (dt) {
    this.mode = 'fight';
    this.target = enemy;
    this.seeTimer = 0.5;
    this._perception = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, canLobOverCover: true, lastSeenAge: 0.3, pos: enemy.pos, lastSeenPos: enemy.pos };
    // Simulate Blaster reserving a cover shot and botCoverPostCombat keeping it.fire=true
    blasterState.coverShots += 1;
    this._coverShotReservation = blasterState;
    this.a.intent.fire = true;
    botCoverPostCombat(this, G, this.a, dt, mkVec(), this.a.intent, 0, 0, 10.5, 10.5, false);
    this._tail(dt, mkVec(), 0, 0, 10.5, true);
  };
  MockBrain.prototype._tail = function () {};
  MockBrain.prototype._steer = function () { return mkVec(); };
  MockBrain.prototype._pathTo = function () { return true; };
  MockBrain.prototype._wet = function () { return false; };
  MockBrain.prototype._edgeGuard = function () {};

  const unwrap = installRankedBots({ G, BotBrain: MockBrain, PLAYER: G.PLAYER, nativeTower: null });
  try {
    const brain = new MockBrain();
    brain.a = actor;
    brain.mode = 'ranked';
    brain.target = enemy;
    actor.intent = { fire: false, squid: false, jump: false, sub: false, move: mkVec() };
    for (let i = 0; i < 4; i++) {
      brain.update(1 / 60);
    }
    assert.equal(blasterState.coverShots, 0, `discarded speculative cover shots must be refunded every tick (got ${blasterState.coverShots})`);
  } finally {
    unwrap();
  }
});

test('R29-A1: S-BLAST 92 jump-mode airburst switches fuseDist/blastRadius and bypasses 15Hz cache on jump transition', async () => {
  const { MAIN_WEAPON_CATALOG } = await import('../runtime/main-weapon-catalog-data.mjs');
  const G = {
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { if (out) { out.hit = false; return out; } return { hit: false }; } },
  };
  const sblastRec = MAIN_WEAPON_CATALOG.records.find((r) => r.id === 's3-blaster-precision');
  assert.ok(sblastRec, 's3-blaster-precision catalog record must exist');
  const prof = deriveCombatBallistics({ id: sblastRec.id, catalogRecord: sblastRec });
  assert.ok(Math.abs(prof.fuseDist - 14.34) < 0.15, `grounded fuseDist should be ~14.34m (got ${prof.fuseDist})`);
  assert.ok(Math.abs(prof.jumpFuseDist - 7.77) < 0.20, `jumpFuseDist should be ~7.77m (got ${prof.jumpFuseDist})`);
  assert.ok(Math.abs(prof.jumpBlastRadius - 3.635) < 0.05, `jumpBlastRadius should be ~3.635m (got ${prof.jumpBlastRadius})`);

  const snapBlocked = { hasTarget: true, visible: true, muzzleClear: false };
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, grounded: true, weapon: { id: sblastRec.id, catalogRecord: sblastRec } });
  actor.intent = { jump: false };

  // Tick 1: Grounded at 8.0m -> long fuse (14.34m) cannot airburst at 8.0m.
  assert.equal(evaluateLobClearance(G, actor, { x: 0, y: 0, z: 8.0 }, prof, snapBlocked, 1).canLob, false);

  // Tick 2 (within 4-tick stagger window): Jump launch -> must bypass cache and allow short jump-blast at 8.0m.
  actor.intent.jump = true;
  assert.equal(evaluateLobClearance(G, actor, { x: 0, y: 0, z: 8.0 }, prof, snapBlocked, 2).canLob, true, 'jump launch must immediately use jumpFuseDist');

  // Tick 3: Airborne at 14.3m -> jump-blast (7.77m) cannot reach 14.3m.
  actor.grounded = false;
  actor.intent.jump = false;
  assert.equal(evaluateLobClearance(G, actor, { x: 0, y: 0, z: 14.3 }, prof, snapBlocked, 6).canLob, false, 'airborne S-BLAST must reject grounded-only 14.3m airburst');
});

test('R29-A2: cover bomb triggered during HIDE on own ink clears it.squid on both cock and release ticks', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: {
      segment(_a, _b, out) { if (out) { out.hit = false; return out; } return { hit: false }; },
      los() { return true; },
    },
  };
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 95, grounded: true, groundTeam: 1,
    weapon: { id: 'shooter', kind: 'shooter', range: 12, sub: 'splatBomb', subInkCost: 70 },
    weaponRunner: { charging: false, streaming: false, rolling: false, aimingSub: false },
  });
  const enemyPos = { x: 0, y: 0, z: 9.0 };
  const brain = {
    a: actor, mode: 'fight', bombCd: 0, _bombAim: false, _releaseBomb: false, _coverTick: 1,
    _perception: { hasTarget: true, visible: false, hidden: true, lastSeenAge: 0.35, pos: enemyPos, lastSeenPos: enemyPos, muzzleClear: false },
    _coverState: { state: 'HIDE', stateT: 0.2, hasHide: true, hideX: 0, hideZ: 0, occluderBlock: -1 },
  };
  const move = { x: 0, y: 0, z: 0, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } };
  const it1 = { fire: false, sub: false, squid: true, special: false };
  botCoverPostCombat(brain, G, actor, 1 / 60, move, it1, 0, 0, 9.0, 12, false);
  assert.equal(it1.sub, true, 'cover bomb should arm on tick 1');
  assert.equal(it1.squid, false, 'tick 1 (cock) must clear it.squid so actor.js does not swallow sub');

  // Tick 2: release tick while still in HIDE on own ink
  brain._bombAim = false;
  brain._releaseBomb = true;
  const it2 = { fire: false, sub: false, squid: true, special: false };
  botCoverPostCombat(brain, G, actor, 1 / 60, move, it2, 0, 0, 9.0, 12, false);
  assert.equal(it2.squid, false, 'tick 2 (release) must clear it.squid so actor.js passes subReleased: true');
});

test('R29-B1: botCoverPreTailClearance refunds coverShots when native foot-paint suppresses or redirects fire, and early return finalizes reservation', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { if (out) { out.hit = false; return out; } return { hit: false }; }, los() { return true; } },
  };
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 90, grounded: true, groundTeam: 2, weapon: { id: 'blaster', kind: 'blaster', range: 10.5, splashRadius: 3.0 } });
  const move = { x: 0, y: 0, z: 0, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } };

  // Case 1: Native foot-paint runs between botCoverPostCombat and botCoverPreTailClearance, suppressing it.fire
  const st1 = { coverShots: 1 };
  const brain1 = {
    a: actor, mode: 'fight', _coverTick: 10, _coverShotReservation: st1,
    _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, canLobOverCover: true, pos: { x: 0, y: 0, z: 10.5 }, lastSeenPos: { x: 0, y: 0, z: 10.5 } },
  };
  const it1 = { fire: true, squid: false, sub: false };
  botCoverPostCombat(brain1, G, actor, 1 / 60, move, it1, 0, 0, 10.5, 10.5, false);
  assert.equal(brain1._pendingCoverShotReservation, st1);
  // Simulate native foot-paint overriding it.fire = false and setting _footPaint = true
  brain1._footPaint = true;
  it1.fire = false;
  botCoverPreTailClearance(brain1, G, actor, 1 / 60, move, it1, false);
  assert.equal(st1.coverShots, 0, 'native foot-paint suppression must refund coverShots');
  assert.equal(brain1._pendingCoverShotReservation, null);

  // Case 2: botCoverPostCombat early return (!snap) still promotes/clears _coverShotReservation
  const st2 = { coverShots: 1 };
  const brain2 = { a: actor, mode: 'fight', _coverTick: 11, _coverShotReservation: st2, _perception: null };
  const it2 = { fire: true, squid: false, sub: false };
  botCoverPostCombat(brain2, G, actor, 1 / 60, move, it2, 0, 0, 10.5, 10.5, false);
  assert.equal(brain2._coverShotReservation, null);
  assert.equal(brain2._pendingCoverShotReservation, st2, 'early return with it.fire=true must promote reservation for rankedUpdate/preTail');
});

test('R30-A1 / R30-E1: botCoverPreTailClearance clears it.squid during _bombAim/_releaseBomb even after out-of-range swim-in or mode switch', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { if (out) { out.hit = false; return out; } return { hit: false }; }, los() { return true; } },
  };
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 95, grounded: true, groundTeam: 1 });
  const move = { x: 0, y: 0, z: 1, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } };

  // Cock tick: bots.js:232 set it.squid = true after botCoverPostCombat because dist > range * 1.15
  const brain1 = { a: actor, mode: 'fight', _bombAim: true, _releaseBomb: false, _coverTick: 1 };
  const it1 = { fire: false, sub: true, squid: true, special: false };
  botCoverPreTailClearance(brain1, G, actor, 1 / 60, move, it1, false);
  assert.equal(it1.squid, false, 'cock tick must clear it.squid in botCoverPreTailClearance');

  // Release tick: mode switched to retreat and set it.squid = true
  const brain2 = { a: actor, mode: 'retreat', _bombAim: false, _releaseBomb: true, _coverTick: 2 };
  const it2 = { fire: false, sub: false, squid: true, special: false };
  botCoverPreTailClearance(brain2, G, actor, 1 / 60, move, it2, false);
  assert.equal(it2.squid, false, 'release tick during retreat mode switch must clear it.squid');
});

test('R30-A2: catalog Sloshers with SpawnSpeed===0 derive projSpeed from SpawnSpeedGround so lob clearance works at 13.5m', async () => {
  const { MAIN_WEAPON_CATALOG } = await import('../runtime/main-weapon-catalog-data.mjs');
  const G = {
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { if (out) { out.hit = false; return out; } return { hit: false }; } },
  };
  const machineRec = MAIN_WEAPON_CATALOG.records.find((r) => r.id === 's3-slosher-launcher');
  assert.ok(machineRec, 's3-slosher-launcher catalog record must exist');
  const weapon = { id: machineRec.id, projSpeed: 0, catalogRecord: machineRec };
  const prof = deriveCombatBallistics(weapon);
  assert.ok(prof.projSpeed > 25, `Sloshing Machine projSpeed should come from SpawnSpeedGround (>25), got ${prof.projSpeed}`);
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, weapon });
  const res = evaluateLobClearance(G, actor, { x: 0, y: 0, z: 13.5 }, prof, { hasTarget: true, visible: true, muzzleClear: false }, 1);
  assert.equal(res.canLob, true, 'Sloshing Machine must allow clear lob at 13.5m');
});

test('R30-B1 / R30-E2: Turf War fired cover shot is cleared in botCoverTailFireGuard and not falsely refunded on Tick 2 retreat; tail special cancels refund', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { if (out) { out.hit = false; return out; } return { hit: false }; }, los() { return true; } },
  };
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 90, weapon: { id: 'blaster', kind: 'blaster', range: 10.5, splashRadius: 3.0 } });
  const move = { x: 0, y: 0, z: 0, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } };

  // Tick 1: Shot fires cleanly through botCoverTailFireGuard
  const st1 = { coverShots: 1 };
  const brain1 = {
    a: actor, mode: 'fight', _coverTick: 1, _coverShotReservation: st1,
    _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, canLobOverCover: true, pos: { x: 0, y: 0, z: 10.5 }, lastSeenPos: { x: 0, y: 0, z: 10.5 } },
  };
  const it1 = { fire: true, squid: false, sub: false, special: false };
  botCoverPostCombat(brain1, G, actor, 1 / 60, move, it1, 0, 0, 10.5, 10.5, false);
  botCoverPreTailClearance(brain1, G, actor, 1 / 60, move, it1, false);
  botCoverTailFireGuard(brain1, G, actor, it1, 10.5, 1 / 60);
  assert.equal(st1.coverShots, 1, 'fired cover shot must remain counted');
  assert.equal(brain1._pendingCoverShotReservation, null, 'tail guard must clear pending reservation after commit');

  // Tick 2: Bot enters retreat with it.fire=false -> must NOT refund Tick 1 shot
  brain1.mode = 'retreat';
  brain1._perception = null;
  botCoverUpdatePerception(brain1, G, actor, 1 / 60);
  botCoverPreTailClearance(brain1, G, actor, 1 / 60, move, { fire: false, squid: true }, false);
  assert.equal(st1.coverShots, 1, 'Tick 2 retreat must not falsely refund Tick 1 fired cover shot');

  // Case 2: _tail special activation cancels fire -> botCoverTailFireGuard refunds coverShots
  const st2 = { coverShots: 1 };
  const brain2 = { a: actor, mode: 'fight', _coverTick: 3, _pendingCoverShotReservation: st2 };
  botCoverTailFireGuard(brain2, G, actor, { fire: false, special: true, squid: false }, 10.5, 1 / 60);
  assert.equal(st2.coverShots, 0, 'special activation suppressing fire in _tail must refund coverShots');
  assert.equal(brain2._pendingCoverShotReservation, null);
});

test('R30-C1: wallBypass lateral-sign flip resets dwellT even when prevDot >= SHARP_REVERSAL_COS', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 90, lastDamage: 99 });
  const brain = {
    a: actor, mode: 'fight', _wallHoldT: 0.15,
    _perception: { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 10 } },
    _jitterState: { hasPrev: true, dirX: -Math.SQRT1_2, dirZ: Math.SQRT1_2, latSign: 1, dwellT: 0.90 },
  };
  // Rotate ~90 deg across threat +Z axis: R=(-1,0,0), so x>0 gives curLatSign=-1 while dot=0 > SHARP_REVERSAL_COS (-0.342)
  const move = { x: Math.SQRT1_2, y: 0, z: Math.SQRT1_2 };
  applyAntiJitterDamping(brain, 1 / 60, move, brain._perception, actor, true);
  assert.equal(brain._jitterState.latSign, -1);
  assert.equal(brain._jitterState.dwellT, 0, 'lateral-sign flip under wallBypass must reset dwellT to 0');
});

test('R30-C2: low-lip jump water check probes at landGy so 0.75m freestanding climbable platforms are not falsely marked wet', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 90, grounded: true });
  const G = {
    level: {
      fallDeathY: -10,
      groundHeight(_x, _z, maxY) {
        // Freestanding 0.75m platform: ignored when maxY < 0.75 (like bots.js _wet(y + 0.6))
        return maxY >= 0.75 ? 0.75 : -Infinity;
      },
    },
    physics: {
      raycast(orig, _dir, _len, out) {
        if (orig.y < 0.7) { out.hit = true; out.dist = 0.45; if (out.normal?.set) out.normal.set(0, 0, -1); else out.normal = { x: 0, y: 0, z: -1 }; return out; }
        out.hit = false;
        return out;
      },
    },
  };
  const brain = {
    a: actor, jumpCd: 0, _wallHoldT: 0, _lipStallCount: 0,
    _wet(x, z, y) { return !Number.isFinite(G.level.groundHeight(x, z, y + 0.6)); },
  };
  const move = { x: 0, y: 0, z: 1, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } };
  const it = { jump: false, squid: false };
  const adjusted = clampCombatMoveClearance(brain, G, actor, move, it, 1 / 60, 0.0, false);
  assert.equal(adjusted, true);
  assert.equal(it.jump, true, '0.75m freestanding climbable platform must allow low-lip jump');
});

test('R30-C3: PEEK_OUT -> SHOOT and SHOOT -> PEEK_OUT reset st.flankTried so re-peek keeps opposite-edge flank attempt', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 90, lastDamage: 99 });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [{ x0: -1, x1: 1, y0: 0, y1: 2.5, z0: 3, z1: 4 }], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { if (out) { out.hit = false; return out; } return { hit: false }; }, los() { return true; }, bodyFits() { return true; } },
    paint: { regionStats() { return { n: 10, own: 8, empty: 2, enemy: 0 }; } },
  };
  const brain = {
    a: actor, mode: 'fight',
    _coverState: { state: 'PEEK_OUT', stateT: 0.1, flankTried: true, hasPeek: true, peekX: 0, peekZ: 0, occluderBlock: 0, edgeSide: 1, lockT: 0.1, burstWindow: 0.8 },
  };
  const move = { x: 0, y: 0, z: 0, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } };
  const snapClear = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, occluderBlock: 0 };
  evaluateCoverPeek(brain, G, actor, 1 / 60, move, { fire: true, squid: false }, snapClear, { effectiveRange: 14, isChargeWeapon: false }, {});
  assert.equal(brain._coverState.state, 'SHOOT');
  assert.equal(brain._coverState.flankTried, false, 'PEEK_OUT -> SHOOT must reset st.flankTried');
});

test('R30-D1: botCoverResetState(brain, true) preserves peek/retreat failure cooldowns across speculative ranked discards', () => {
  const brain = {
    _coverRetreatFailUntil: 10.35,
    _coverBombEvalTick: 42,
    _coverState: {
      state: 'PEEK_OUT', stateT: 0.1, occluderBlock: 7,
      rejectedPeekBlock: 5, rejectedPeekCooldown: 0.25,
      failedPeekBlock: 3, failedPeekCooldown: 1.0,
    },
  };
  botCoverResetState(brain, true);
  assert.equal(brain._coverRetreatFailUntil, 10.35, 'speculative reset must preserve _coverRetreatFailUntil');
  assert.equal(brain._coverBombEvalTick, 42, 'speculative reset must preserve _coverBombEvalTick');
  assert.equal(brain._coverState.state, 'OPEN');
  assert.equal(brain._coverState.rejectedPeekBlock, 7, 'discarded active peek must throttle re-evaluation of occluderBlock');
  assert.ok(brain._coverState.rejectedPeekCooldown >= 0.20);

  // Full reset clears cooldowns
  botCoverResetState(brain, false);
  assert.equal(brain._coverRetreatFailUntil, 0);
  assert.equal(brain._coverState.rejectedPeekBlock, -1);
  assert.equal(brain._coverState.rejectedPeekCooldown, 0);
});

test('R30-D2: evaluateCoverBombTactic throttles repeated trajectory LOS checks for 12 ticks (0.20s)', () => {
  let losCalls = 0;
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 95, grounded: true,
    weapon: { id: 'shooter', kind: 'shooter', range: 12, sub: 'splatBomb', subInkCost: 70 },
    weaponRunner: { charging: false, streaming: false, rolling: false, aimingSub: false },
  });
  const G = {
    physics: {
      los() { losCalls++; return false; },
    },
  };
  const snap = { hasTarget: true, visible: false, hidden: true, lastSeenAge: 0.35, lastSeenPos: { x: 0, y: 0, z: 10 } };
  const brain = { a: actor, bombCd: 0, _bombAim: false, _releaseBomb: false, _coverTick: 100 };
  const it = { fire: false, sub: false, special: false, squid: false };

  // Tick 100: runs LOS checks (2 pitches x 1st segment blocked = 2 calls)
  assert.equal(evaluateCoverBombTactic(brain, G, actor, snap, it, 1 / 60), null);
  const afterFirst = losCalls;
  assert.ok(afterFirst > 0);

  // Ticks 101..111: throttled (0 additional LOS calls)
  for (let t = 101; t <= 111; t++) {
    brain._coverTick = t;
    assert.equal(evaluateCoverBombTactic(brain, G, actor, snap, it, 1 / 60), null);
  }
  assert.equal(losCalls, afterFirst, 'evaluateCoverBombTactic must not re-run LOS within 12 ticks');

  // Tick 112: throttle expired -> runs again
  brain._coverTick = 112;
  assert.equal(evaluateCoverBombTactic(brain, G, actor, snap, it, 1 / 60), null);
  assert.ok(losCalls > afterFirst, 'evaluateCoverBombTactic must resume after 12-tick throttle');
});

test('R31-A1: cover bomb skips initiation when native _footPaint is eligible and pre-tail cancels _bombAim if _footPaint took over', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { if (out) { out.hit = false; return out; } return { hit: false }; }, los() { return true; } },
  };
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 95, grounded: true, groundTeam: 2,
    weapon: { id: 'shooter', kind: 'shooter', range: 12, sub: 'splatBomb', subInkCost: 70 },
    weaponRunner: { charging: false, streaming: false, rolling: false, aimingSub: false },
  });
  const snap = { hasTarget: true, visible: false, hidden: true, lastSeenAge: 1.22, lastSeenPos: { x: 0, y: 0, z: 9.0 } };

  // 1. evaluateCoverBombTactic skips when seeTimer <= 0 on enemy ink (_footPaint eligible)
  const brain1 = { a: actor, seeTimer: 0, bombCd: 0, _bombAim: false, _releaseBomb: false, _footPaintCooldown: 0, _coverTick: 50 };
  const it1 = { fire: false, sub: false, squid: false, special: false };
  assert.equal(evaluateCoverBombTactic(brain1, G, actor, snap, it1, 1 / 60), null);
  assert.equal(brain1._bombAim, false);
  assert.equal(brain1.bombCd, 0);

  // 2. If _bombAim was armed earlier and _footPaint took over, botCoverPreTailClearance cancels _bombAim
  const brain2 = { a: actor, mode: 'fight', _footPaint: true, _bombAim: true, _releaseBomb: false, _coverTick: 51 };
  const it2 = { fire: true, sub: true, squid: false, special: false };
  const move = { x: 0, y: 0, z: 1, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } };
  botCoverPreTailClearance(brain2, G, actor, 1 / 60, move, it2, false);
  assert.equal(brain2._bombAim, false, 'pre-tail must cancel _bombAim when _footPaint hijacked aim');
  assert.equal(it2.sub, false);
});

test('R31-A2: botCoverTailFireGuard honors intentional fight-mode squid-cancel (!it.fire && it.squid) for scoped charger disengage and R-PEN/5H HIDE', () => {
  const GWall = {
    level: { blocks: { 25: { id: 25, x: 0, y: 0, z: 2, hx: 1.0, hy: 2.0, hz: 0.5 } }, groundHeight: () => 0, fallDeathY: -10 },
    physics: { segment(_a, _b, out) { out.hit = true; out.dist = 1.2; out.block = 25; out.normal.set(0, 0, -1); return out; } },
  };
  const snap = { hasTarget: true, visible: false, muzzleClear: false, canLobOverCover: false, occluderBlock: 25, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 } };

  // 1. Scoped charger emergency disengage on own ink: !it.fire && it.squid must be honored
  const scope = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 40, ink: 80, groundTeam: 1,
    ground: { hit: true, block: 1, grate: false },
    weapon: { id: 's3-charger-normalscope', kind: 'charger', range: 24 },
    weaponRunner: { charging: true, streaming: false, charge: 0.7 },
  });
  const bScope = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: snap, _chargeHoldWallT: 0 };
  const itScope = { fire: false, squid: true };
  botCoverTailFireGuard(bScope, GWall, scope, itScope, 10, 1 / 60);
  assert.equal(itScope.fire, false, 'scoped charger intentional squid-cancel must not be forced back to fire=true');
  assert.equal(itScope.squid, true);
  assert.equal(bScope._chargeHoldWallT, 0);

  // 2. R-PEN/5H loaded magazine in HIDE on own ink: !it.fire && it.squid must be honored
  const rpen = makeActor({
    pos: { x: 0, y: 0, z: 0 }, hp: 80, ink: 80, groundTeam: 1,
    ground: { hit: true, block: 1, grate: false },
    weapon: { id: 's3-charger-pencil', kind: 'charger', range: 26 },
    weaponRunner: { charging: false, streaming: false, catalogState: { rounds: 3, pressed: true } },
    _prevIntent: { fire: true },
  });
  const bRpen = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: snap, _chargeHoldWallT: 0 };
  const itRpen = { fire: false, squid: true };
  botCoverTailFireGuard(bRpen, GWall, rpen, itRpen, 10, 1 / 60);
  assert.equal(itRpen.fire, false, 'R-PEN/5H intentional HIDE squid-cancel must not be forced back to fire=true');
  assert.equal(itRpen.squid, true);
  assert.equal(bRpen._chargeHoldWallT, 0);
});

test('R32-B1: stale previous-tick _footPaint does not bypass botCoverPostCombat blocked-lob suppression', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [{ x0: -2, x1: 2, y0: 0, y1: 4, z0: 2, z1: 3 }], groundHeight: () => 0 },
    physics: {
      segment(_a, _b, out) { if (out) { out.hit = true; out.dist = 1.5; out.block = 0; out.normal.set(0, 0, -1); return out; } return { hit: true }; },
      los() { return false; },
    },
  };
  const slosher = { id: 'slosher', kind: 'slosher', range: 12 };
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 90, weapon: slosher });
  const st = { coverShots: 1 };
  const brain = {
    a: actor, mode: 'fight', _footPaint: true, _coverTick: 1, _coverShotReservation: st,
    _perception: { hasTarget: true, visible: true, muzzleClear: false, canLobOverCover: false, occluderBlock: 0, pos: { x: 0, y: 0, z: 8 }, lastSeenPos: { x: 0, y: 0, z: 8 } },
  };
  const it = { fire: true, squid: false, sub: false };
  const move = { x: 0, y: 0, z: 0, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } };
  botCoverPostCombat(brain, G, actor, 1 / 60, move, it, 0, 0, 8, 12, false);
  assert.equal(it.fire, false, 'stale _footPaint from tick N-1 must not bypass blocked-lob suppression');
  assert.equal(st.coverShots, 0, 'suppressed cover shot must be refunded');
});

test('R32-B2: rankedUpdate preserves _pendingCoverShotReservation across !steered fallback oldTail so tail special cancellation refunds coverShots', () => {
  const mkVec = (x = 0, y = 0, z = 0) => ({
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
  });
  const blaster = { id: 'blaster', kind: 'blaster', range: 10.5, splashRadius: 3.0 };
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 100, ink: 90, groundTeam: 1, slot: 0, team: 0, weapon: blaster, aimPoint: mkVec() });
  const enemy = makeActor({ pos: { x: 0, y: 0, z: 10.5 }, team: 1, alive: true });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -10 },
    level: { blocks: [], groundHeight: () => 0 },
    physics: { segment(_a, _b, out) { if (out) { out.hit = false; return out; } return { hit: false }; }, los() { return true; } },
    nav: { valid: false, nodes: [] },
    match: {
      ranked: {
        mode: 'zones',
        frame: { actors: [{ id: 'a0', pos: actor.pos, team: 0, alive: true }], inputs: {} },
        // Invalid NaN goal.pos forces steerRanked to return false and fall back to oldTail.apply
        rule: { state: {}, botGoal: () => ({ action: 'paint', pos: { x: NaN, y: 0, z: NaN } }) },
      },
    },
  };
  const blasterState = { coverShots: 0 };
  function MockBrain() {}
  MockBrain.prototype.update = function (dt) {
    this.mode = 'fight';
    this.target = enemy;
    this.seeTimer = 0.5;
    this._perception = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, canLobOverCover: true, lastSeenAge: 0.3, pos: enemy.pos, lastSeenPos: enemy.pos };
    blasterState.coverShots += 1;
    this._coverShotReservation = blasterState;
    this.a.intent.fire = true;
    botCoverPostCombat(this, G, this.a, dt, mkVec(), this.a.intent, 0, 0, 10.5, 10.5, false);
    this._tail(dt, mkVec(), 0, 0, 10.5, true);
  };
  MockBrain.prototype._tail = function (dt) {
    // Simulate special activation inside fallback _tail cancelling fire before botCoverTailFireGuard
    this.a.intent.fire = false;
    this.a.intent.special = true;
    botCoverTailFireGuard(this, G, this.a, this.a.intent, 10.5, dt);
  };
  MockBrain.prototype._steer = function () { return mkVec(); };
  MockBrain.prototype._pathTo = function () { return true; };
  MockBrain.prototype._wet = function () { return false; };
  MockBrain.prototype._edgeGuard = function () {};

  const unwrap = installRankedBots({ G, BotBrain: MockBrain, PLAYER: G.PLAYER, nativeTower: null });
  try {
    const brain = new MockBrain();
    brain.a = actor;
    brain.mode = 'ranked';
    brain.target = enemy;
    actor.intent = { fire: false, squid: false, jump: false, sub: false, special: false, move: mkVec() };
    brain.update(1 / 60);
    assert.equal(blasterState.coverShots, 0, '!steered fallback oldTail special cancel must refund coverShots');
    assert.equal(brain._pendingCoverShotReservation, null);
  } finally {
    unwrap();
  }
});

test('R32-D1: botCoverSelectRetreat bypasses search for _rankedCarrier and _rankedRetreatBypass with 0 LOS calls', () => {
  let losCalls = 0;
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, hp: 20, ink: 80 });
  const G = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: { los() { losCalls++; return false; }, bodyFits: () => true },
    paint: { regionStats: () => ({ n: 10, own: 8, empty: 2, enemy: 0 }) },
    nav: { valid: false, nodes: [] },
  };
  const snap = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 10 } };

  // 1. Rainmaker carrier returns true immediately with 0 LOS calls
  const carrierBrain = { a: actor, t: 5.0, _rankedCarrier: true, _perception: snap, _pathTo: () => true };
  assert.equal(botCoverSelectRetreat(carrierBrain, G, actor), true);
  assert.equal(losCalls, 0, 'Rainmaker carrier must skip retreat search completely');

  // 2. Reachable Clam Blitz thrower (_rankedRetreatBypass=true) skips retreat search completely
  const clamBrain = { a: actor, t: 5.0, _rankedRetreatBypass: true, _perception: snap, _pathTo: () => true };
  for (let i = 0; i < 15; i++) {
    clamBrain.t = 5.0 + i / 60;
    botCoverResetState(clamBrain, true);
    assert.equal(botCoverSelectRetreat(clamBrain, G, actor), true);
  }
  assert.equal(losCalls, 0, 'reachable Clam thrower must skip retreat search completely');
});
test('R33-A1: evaluateCoverBombTactic uses S3 bomb-family physics (covers 11.5m-16.5m and avoids +9m overshoot at 7m)', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, ink: 100, weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 }, weaponRunner: {} });
  const G = { physics: { los: () => true } };

  // Flat-ground 14m and 16m throws must succeed (previously dead zone >10.92m under legacy physics)
  for (const zDist of [11.5, 14.0, 16.0]) {
    const brain = { bombCd: 0, _bombAim: false, _releaseBomb: false };
    const it = { fire: false, sub: false, squid: false, special: false };
    const pitch = evaluateCoverBombTactic(brain, G, actor, { hidden: true, lastSeenAge: 0.35, lastSeenPos: { x: 0, y: 0, z: zDist } }, it, 1 / 60);
    assert.ok(Number.isFinite(pitch), `S3 cover bomb must cover z=${zDist}m`);
    assert.equal(it.sub, true);
  }

  // Flat-ground 7.0m throw must select a downward S3 pitch (< 0) rather than +0.25 (which flies 16.1m)
  const brain7 = { bombCd: 0, _bombAim: false, _releaseBomb: false };
  const it7 = { fire: false, sub: false, squid: false, special: false };
  const pitch7 = evaluateCoverBombTactic(brain7, G, actor, { hidden: true, lastSeenAge: 0.35, lastSeenPos: { x: 0, y: 0, z: 7.0 } }, it7, 1 / 60);
  assert.ok(Number.isFinite(pitch7) && pitch7 < 0, `7.0m S3 bomb throw must use negative pitch, got ${pitch7}`);
});

test('R33-A2: botCoverPostCombat holds cover-bomb aim until aimPitch converges and drives aim on _releaseBomb tick', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, aimPitch: -0.10, ink: 100, weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 }, weaponRunner: {} });
  const G = { physics: { los: () => true, segment: () => ({ hit: false }) }, level: { groundHeight: () => 0 } };
  const brain = { a: actor, mode: 'fight', bombCd: 0, _bombAim: false, _releaseBomb: false, _coverTick: 10, _perception: {
    hasTarget: true, visible: false, hidden: true, muzzleClear: true,
    pos: { x: 0, y: 0, z: 15.5 }, lastSeenPos: { x: 0, y: 0, z: 15.5 }, lastSeenAge: 0.35,
  } };
  const move = makeMove(0, 0, 0);
  const it = { fire: false, sub: false, squid: false, special: false };

  // Tick 1: trigger cover bomb (aimPitch = -0.10, target pitch >= -0.02 -> error >= 0.08)
  const aim1 = botCoverPostCombat(brain, G, actor, 1 / 60, move, it, 0, -0.10, 15.5, 12, false);
  assert.ok(aim1 && Number.isFinite(aim1.wantPitch));
  assert.equal(brain._coverBomb?.phase, 'aim');
  const targetPitch = brain._coverBombPitch ?? brain._coverBomb?.pitch;
  assert.ok(Number.isFinite(targetPitch));

  // Simulate _tail flipping _bombAim -> _releaseBomb while aimPitch only slewed slightly
  brain._bombAim = false;
  brain._releaseBomb = true;
  actor.aimPitch = targetPitch - 0.15;

  // Tick 2: pitchErr >= 0.08 -> re-arms _bombAim to keep holding sub while slewing
  const it2 = { fire: false, sub: false, squid: false, special: false };
  const aim2 = botCoverPostCombat(brain, G, actor, 1 / 60, move, it2, 1.0, -0.10, 15.5, 12, false);
  assert.equal(brain._coverBomb?.phase, 'aim', 'must keep holding cover bomb while pitchErr >= 0.08');
  assert.equal(it2.sub, true);
  assert.equal(aim2.wantPitch, targetPitch);

  // Tick 3: aimPitch converged (< 0.08) -> allows _releaseBomb and still drives targetPitch on release tick
  brain._bombAim = false;
  brain._releaseBomb = true;
  actor.aimPitch = targetPitch - 0.02;
  actor.weaponRunner.aimingSub = true;
  const it3 = { fire: false, sub: false, squid: false, special: false };
  const aim3 = botCoverPostCombat(brain, G, actor, 1 / 60, move, it3, 1.0, -0.10, 15.5, 12, false);
  assert.equal(brain._coverBomb?.phase, 'release', 'must allow release once aimPitch converges');
  assert.equal(aim3.wantPitch, targetPitch, 'must keep driving cover-bomb pitch on release tick');
  assert.equal(brain._coverBombPitch ?? null, null, 'legacy _coverBombPitch must stay cleared under pool state machine');
});

test('R33-A3 / R33-D4: snap._lobCache invalidates immediately on target switch', () => {
  const enemyA = { id: 'A', alive: true, pos: { x: 0, y: 0, z: 8 }, vel: { x: 0, y: 0, z: 0 }, form: 'human' };
  const enemyB = { id: 'B', alive: true, pos: { x: 0, y: 0, z: -8 }, vel: { x: 0, y: 0, z: 0 }, form: 'human' };
  const actor = makeActor({ slot: 0, pos: { x: 0, y: 0, z: 0 }, weapon: { id: 'slosher', family: 'slosher', range: 12, projSpeed: 18, grav: 28 } });
  const profile = deriveCombatBallistics(actor.weapon);
  // +Z is clear (Enemy A), -Z has a solid 5m wall at z=-3 (Enemy B)
  const G = {
    physics: {
      los: (a, b) => !(Math.min(a.z, b.z) <= -3 && Math.max(a.z, b.z) >= -3),
      segment: (a, b, out) => {
        if (Math.min(a.z, b.z) <= -3 && Math.max(a.z, b.z) >= -3) {
          out.hit = true; out.dist = 3; out.block = 1; if (out.normal?.set) out.normal.set(0, 0, 1); else out.normal = { x: 0, y: 0, z: 1 }; if (out.point?.set) out.point.set(0, 1, -3); else out.point = { x: 0, y: 1, z: -3 };
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };
  const brain = { a: actor, target: enemyA, seeTimer: 2.0, hasLastSeen: true };
  const snap = updatePerceptionSnapshot(brain, G, actor, 1 / 60);
  snap.muzzleClear = false;
  const resA = evaluateLobClearance(G, actor, enemyA.pos, profile, snap, 4);
  assert.equal(resA.canLob, true, 'Enemy A on +Z should be lob-clear');

  // Switch to Enemy B on tick 5 (non-stagger tick for slot 0)
  brain.target = enemyB;
  updatePerceptionSnapshot(brain, G, actor, 1 / 60);
  snap.muzzleClear = false;
  const resB = evaluateLobClearance(G, actor, enemyB.pos, profile, snap, 5);
  assert.equal(resB.canLob, false, 'Target switch to blocked Enemy B must not return stale Enemy A canLob=true');
});

test('R33-A4: applyAntiJitterDamping ignores NaN move vectors without poisoning _jitterState', () => {
  const brain = {};
  const snap = { hasTarget: true, pos: { x: 0, y: 0, z: 10 } };
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 } });
  const nanMove = makeMove(Number.NaN, 0, 1);
  assert.equal(applyAntiJitterDamping(brain, 1 / 60, nanMove, snap, actor), false);
  assert.equal(brain._jitterState.hasPrev, false, 'NaN move must not poison _jitterState');

  const okMove = makeMove(1, 0, 0);
  assert.equal(applyAntiJitterDamping(brain, 1 / 60, okMove, snap, actor), false);
  assert.ok(Number.isFinite(okMove.x) && Number.isFinite(okMove.z));
});

test('R33-B1: evaluateCoverBombTactic skips when 0 < _footPaintCooldown <= dt so bombCd is not wasted', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, ink: 100, groundTeam: 2, specialActive: false, weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 }, weaponRunner: {} });
  const G = { physics: { los: () => true } };
  const brain = { bombCd: 0, seeTimer: 0, _footPaintCooldown: 0.008, _bombAim: false, _releaseBomb: false };
  const it = { fire: false, sub: false, squid: false, special: false };
  const snap = { hidden: true, lastSeenAge: 0.35, lastSeenPos: { x: 0, y: 0, z: 14 } };
  const pitch = evaluateCoverBombTactic(brain, G, actor, snap, it, 1 / 60);
  assert.equal(pitch, null, 'must skip cover bomb when _footPaintCooldown will expire on this tick');
  assert.equal(brain.bombCd, 0, 'must not burn 5.5s bombCd');
  assert.equal(it.sub, false);
});

test('R33-C1: clampCombatMoveClearance sustains wall-slide after 2 low-lip jumps without aborting on frame 2', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, grounded: true });
  const lipPhysics = {
    raycast(orig, _dir, _reach, out) {
      if (orig.y < 0.5) {
        out.hit = true;
        if (out.normal?.set) out.normal.set(-1, 0, 0); else out.normal = { x: -1, y: 0, z: 0 };
        return out;
      }
      out.hit = false;
      return out;
    },
  };
  const G = { physics: lipPhysics, level: { groundHeight: () => 0.4 } };
  const brain = { mode: 'fight', strafe: 1, jumpCd: 0, _nearWater: () => false, _wet: () => false };

  // 2 low-lip jumps
  const m1 = makeMove(1, 0, 0.2);
  const it1 = { jump: false, squid: false };
  assert.equal(clampCombatMoveClearance(brain, G, actor, m1, it1, 0.0, 1 / 60, false), true);
  assert.equal(it1.jump, true);
  assert.equal(brain._lipStallCount, 1);

  brain.jumpCd = 0;
  const m2 = makeMove(1, 0, 0.2);
  const it2 = { jump: false, squid: false };
  assert.equal(clampCombatMoveClearance(brain, G, actor, m2, it2, 0.0, 1 / 60, false), true);
  assert.equal(it2.jump, true);
  assert.equal(brain._lipStallCount, 2);

  // Frame 3 & Frame 4: both must slide along the lip (never abort back into lip on frame 4)
  for (let f = 0; f < 3; f++) {
    const ms = makeMove(1, 0, 0.2);
    const its = { jump: false, squid: false };
    assert.equal(clampCombatMoveClearance(brain, G, actor, ms, its, 0.0, 1 / 60, false), true);
    assert.equal(its.jump, false, `frame ${f} must not jump again after 2 stalled attempts`);
    assert.ok(Math.abs(ms.x) < 0.05 && Math.abs(ms.z) > 0.5, `frame ${f} must sustain wall-slide tangent`);
    assert.equal(brain._lipStallCount, 2);
  }

  // Once unstalled and _wallHoldT expires, _lipStallCount resets to 0
  brain._wallHoldT = 0;
  const mFree = makeMove(1, 0, 0);
  assert.equal(clampCombatMoveClearance(brain, G, actor, mFree, { jump: false, squid: false }, 0.2, 1 / 60, false), false);
  assert.equal(brain._lipStallCount, 0);
});

test('R33-C2: selectPeekEdge failure clears stale st.hasPeek so HIDE -> PEEK_OUT falls back to OPEN instead of rejected wet edge', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, grounded: true, hp: 100, ink: 100, lastDamage: 0.1, groundTeam: 1 });
  const block = {
    solid: true, grate: false, rail: false,
    center: { x: 0, y: 1.0, z: 2.0 }, half: { x: 1.2, y: 1.0, z: 0.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
    aabbMin: { x: -1.2, y: 0, z: 1.5 }, aabbMax: { x: 1.2, y: 2.0, z: 2.5 },
  };
  let wetCalls = 0;
  const G = {
    level: {
      blocks: [block],
      groundHeight: () => 0,
      fallDeathY: -10,
      queryBlocks: (_x0, _z0, _x1, _z1, out) => { out.length = 0; out.push(0); return out; },
    },
    physics: {
      los: () => true,
      segment: (_a, _b, out) => { out.hit = false; return out; },
      bodyFits: () => true,
    },
  };
  const brain = { a: actor, mode: 'fight', _wet: () => { wetCalls++; return true; } };
  const snap = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 } };
  const profile = deriveCombatBallistics(actor.weapon);

  // Pre-seed HIDE with stale hasPeek=true from earlier edge selection
  brain._coverState = {
    state: 'HIDE', stateT: 0.06, occluderBlock: 0, hasPeek: true, hasHide: true,
    peekX: -1.72, peekY: 0, peekZ: 1.2, hideX: 0, hideY: 0, hideZ: 0.5,
    edgeSide: 1, damagedEdgeSide: 0, damagedEdgeT: 0, flankTried: false,
    failedPeekBlock: -1, failedPeekCooldown: 0, rejectedPeekBlock: -1, rejectedPeekCooldown: 0,
    scanCooldown: 0, holdDuelLock: 0, preChargePeek: false, justTransitioned: false,
  };

  // Damage tick in HIDE: selectPeekEdge fails (wet edges) and MUST clear stale hasPeek=false
  const move1 = makeMove(0, 0, 0);
  evaluateCoverPeek(brain, G, actor, 1 / 60, move1, { fire: false, squid: false }, snap, profile, { brain });
  assert.ok(wetCalls > 0, 'selectPeekEdge must actually invoke brain._wet on valid OBB edges');
  assert.equal(brain._coverState.hasPeek, false, 'failed selectPeekEdge must clear stale hasPeek');

  // Advance past exitHide: must fall back to OPEN instead of steering to stale (-1.72, 1.2)
  brain._coverState.stateT = 0.85;
  actor.lastDamage = 99;
  const move2 = makeMove(0, 0, 0);
  evaluateCoverPeek(brain, G, actor, 1 / 60, move2, { fire: false, squid: false }, snap, profile, { brain });
  assert.equal(brain._coverState.state, 'OPEN', 'HIDE exit with rejected edges must fall back to OPEN');
});

test('R33-D1: rankedUpdate sets _rankedRetreatBypass for reachable Clam throw and runs urgent retreat immediately when throw ends', () => {
  let losCalls = 0;
  let pathCalls = 0;
  let throwReachable = true;
  const actor = makeActor({ id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, hp: 15, ink: 80, weapon: { id: 'shooter', range: 12 } });
  const G = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: { los() { losCalls++; return false; }, bodyFits: () => true, segment: (_a, _b, out) => { out.hit = false; return out; } },
    paint: { regionStats: () => ({ n: 10, own: 8, empty: 2, enemy: 0 }) },
    nav: { valid: false, nodes: [] },
    match: {
      playing: () => true,
      ranked: {
        mode: 'clams',
        frame: { actors: [{ id: 1, team: 0, pos: actor.pos }], inputs: {} },
        rule: {
          state: { baskets: [{ team: 1, open: true, x: 0, y: 1.5, z: 6 }] },
          botGoal: () => (throwReachable
            ? { action: 'throw', pos: { x: 0, y: 1.5, z: 6 } }
            : { action: 'collect', x: 0, y: 0, z: 10 }),
        },
      },
    },
  };
  function FakeBrain() {
    this.a = actor;
    this.t = 10.0;
    this.mode = 'retreat';
    this.repath = 0;
    this.path = [{ x: 0, y: 0, z: 6 }];
    this._perception = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 10 } };
  }
  let inRetreat = false;
  FakeBrain.prototype._pathTo = function () { if (inRetreat) pathCalls++; this.path = [{ x: -5, y: 0, z: -5 }]; return true; };
  FakeBrain.prototype._tail = function () {};
  FakeBrain.prototype.update = function () {
    inRetreat = true;
    botCoverSelectRetreat(this, G, this.a);
    inRetreat = false;
    this._tail(1 / 60, { x: 0, y: 0, z: 0 }, 0, 0, 10, false);
  };
  const unwrap = installRankedBots({ G, BotBrain: FakeBrain, PLAYER: { speed: 6 } });
  try {
    const brain = new FakeBrain();
    // Tick 1: reachable Clam throw -> _rankedRetreatBypass = true -> 0 LOS/path calls
    brain.update(1 / 60);
    assert.equal(brain._rankedRetreatBypass, true);
    assert.equal(losCalls, 0, 'reachable Clam throw must bypass retreat search');
    assert.equal(pathCalls, 0);

    // Tick 2 (16ms later): throw no longer reachable -> urgent retreat MUST run immediately!
    throwReachable = false;
    brain.t = 10.0 + 1 / 60;
    brain.update(1 / 60);
    assert.equal(brain._rankedRetreatBypass, false);
    assert.ok(losCalls > 0 && pathCalls === 1, 'urgent retreat must run immediately once Clam throw is no longer reachable');
  } finally {
    unwrap();
  }
});

test('R33-D2 & R33-D3: botCoverPostCombat avoids duplicate Step 1b+6 live muzzle raycast and skips Step 5 raycast when _chargeHoldWallT===0', () => {
  let segCalls = 0;
  const G = {
    physics: {
      los: () => true,
      segment: (_a, _b, out) => { segCalls++; out.hit = false; return out; },
    },
    level: { groundHeight: () => 0 },
  };
  // 1. Direct-fire shooter firing with clear LOS: at most 1 live muzzle segment call (no duplicate Step 6)
  const shooter = makeActor({ pos: { x: 0, y: 0, z: 0 }, aimYaw: 0, aimPitch: 0, weapon: { id: 'splattershot', family: 'shooter', range: 12 }, weaponRunner: {} });
  const brain1 = {
    a: shooter, mode: 'fight', _coverTick: 10,
    _perception: { hasTarget: true, visible: true, hidden: false, muzzleClear: true, occluderBlock: -1, pos: { x: 0, y: 0, z: 8 } },
  };
  botCoverPostCombat(brain1, G, shooter, 1 / 60, makeMove(0, 0, 0), { fire: true, sub: false, squid: false }, 0, 0, 8, 12, false);
  assert.equal(segCalls, 1, 'firing direct-fire bot must run checkLiveMuzzleWallClip only once per tick');

  // 2. Charging lob-capable Stringer with _chargeHoldWallT === 0: Step 5 reset branch must skip checkLiveMuzzleWallClip
  segCalls = 0;
  const stringer = makeActor({
    pos: { x: 0, y: 0, z: 0 }, aimYaw: 0, aimPitch: 0,
    weapon: { id: 'tri-stringer', family: 'stringer', range: 18, projSpeed: 28, grav: 28 },
    weaponRunner: { charging: true, charge: 0.5 },
  });
  const brain2 = {
    a: stringer, mode: 'fight', _coverTick: 10, _chargeHoldWallT: 0,
    _perception: { hasTarget: true, visible: true, hidden: false, muzzleClear: true, occluderBlock: -1, canLobOverCover: false, pos: { x: 0, y: 0, z: 12 } },
  };
  botCoverPostCombat(brain2, G, stringer, 1 / 60, makeMove(0, 0, 0), { fire: true, sub: false, squid: false }, 0, 0, 12, 18, false);
  assert.equal(segCalls, 0, 'charging Stringer with _chargeHoldWallT===0 must not run wasted Step 5 raycast');
});


test('R34-A1 / R34-B1: stale _coverBombPitch/_coverBombYaw/_coverBombHoldT clear on mode exit and never hijack future native bombs', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, aimYaw: 0, aimPitch: -0.1, ink: 100, weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 }, weaponRunner: {} });
  const G = { physics: { los: () => true, segment: (_a, _b, out) => { out.hit = false; return out; } }, level: { groundHeight: () => 0 } };
  const brain = {
    a: actor, mode: 'fight', bombCd: 0, _bombAim: false, _releaseBomb: false, _coverTick: 10,
    _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: true, pos: { x: 14, y: 0, z: 0 }, lastSeenPos: { x: 14, y: 0, z: 0 }, lastSeenAge: 0.35 },
  };
  // Tick 1: cover bomb triggers toward +X (yaw ~ +PI/2)
  botCoverPostCombat(brain, G, actor, 1 / 60, makeMove(0, 0, 0), { fire: false, sub: false, squid: false, special: false }, 0, -0.1, 14, 12, false);
  assert.ok(Number.isFinite(brain._coverBomb?.pitch));
  brain._bombAim = false;
  brain._releaseBomb = true;

  // Tick 2: exits fight to paint -> preTailClearance clears cover bomb aim fields, _tail consumes _releaseBomb
  brain.mode = 'paint';
  botCoverPreTailClearance(brain, G, actor, 1 / 60, makeMove(0, 0, 0), { fire: false, sub: false, squid: false });
  assert.equal(brain._coverBombPitch, null);
  assert.equal(brain._coverBombYaw, null);
  assert.equal(brain._coverBombHoldT, 0);
  assert.equal(brain._coverBomb, null, 'mode exit must clear pooled cover-bomb hold');
  brain._releaseBomb = false;

  // Tick 3: new fight with native bomb toward -X (wantYaw = -PI/2) must not be hijacked
  brain.mode = 'fight';
  brain._bombAim = true;
  const aim3 = botCoverPostCombat(brain, G, actor, 1 / 60, makeMove(0, 0, 0), { fire: false, sub: true, squid: false, special: false }, -Math.PI / 2, 0.1, 10, 12, false);
  assert.equal(aim3, null, 'native bomb after paint exit must not be hijacked by old cover-bomb aim');
});

test('R34-A2: cover-bomb aim-slew hold checks wrapped yawErr >= 0.12 in addition to pitchErr', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 }, aimYaw: 0, aimPitch: -0.02, ink: 100, weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 }, weaponRunner: {} });
  const G = { physics: { los: () => true, segment: (_a, _b, out) => { out.hit = false; return out; } }, level: { groundHeight: () => 0 } };
  const brain = {
    a: actor, mode: 'fight', bombCd: 5.5, _bombAim: false, _releaseBomb: true,
    _coverBomb: { yaw: 0.5, pitch: -0.02, holdT: 0.1, releaseT: 0, phase: 'aim', targetX: 7, targetY: 0, targetZ: 12 }, _coverTick: 11,
    _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: true, pos: { x: 7, y: 0, z: 12 }, lastSeenPos: { x: 7, y: 0, z: 12 }, lastSeenAge: 0.35 },
  };
  const it = { fire: false, sub: false, squid: false, special: false };
  const aim = botCoverPostCombat(brain, G, actor, 1 / 60, makeMove(0, 0, 0), it, 0, -0.02, 14, 12, false);
  assert.equal(brain._coverBomb?.phase, 'aim', 'must hold cover bomb when yawErr (0.5 rad) >= 0.12 even if pitchErr === 0');
  assert.equal(it.sub, true);
  assert.equal(aim.wantYaw, 0.5);
});

test('R34-B2: steerRanked clears brain._footPaint when declining foot-paint for Rainmaker barrier so tail fire guard stays active', () => {
  let segCalls = 0;
  const actor = makeActor({ id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, groundTeam: 2, ink: 80, aimYaw: 0, aimPitch: 0, aimPoint: makeMove(0, 0, 0), weapon: { id: 'splattershot', family: 'shooter', range: 12 }, weaponRunner: {} });
  const G = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: {
      los: () => true,
      bodyFits: () => true,
      segment: (_a, _b, out) => { segCalls++; out.hit = true; out.dist = 1.0; out.block = 1; if (out.normal?.set) out.normal.set(0, 0, -1); else out.normal = { x: 0, y: 0, z: -1 }; if (out.point?.set) out.point.set(0, 0.92, 1.0); else out.point = { x: 0, y: 0.92, z: 1.0 }; return out; },
    },
    paint: { regionStats: () => ({ n: 10, own: 2, empty: 0, enemy: 8 }) },
    nav: { valid: false, nodes: [] },
    match: {
      playing: () => true,
      ranked: {
        mode: 'rainmaker',
        frame: { actors: [{ id: 1, team: 0, pos: actor.pos }], inputs: {} },
        rule: {
          state: { carrier: null },
          botGoal: () => ({ action: 'barrier', pos: { x: 0, y: 0, z: 6 }, aim: { x: 0, y: 0.9, z: 6 } }),
        },
      },
    },
  };
  function FakeBrain() {
    this.a = actor;
    this.t = 5.0;
    this.mode = 'fight';
    this._footPaint = true;
    this.aimYaw = 0;
    this.aimPitch = 0;
    this._perception = { hasTarget: true, visible: false, muzzleClear: false, pos: { x: 0, y: 0, z: 6 } };
  }
  FakeBrain.prototype._pathTo = function () { return true; };
  FakeBrain.prototype._steer = function () { return makeMove(0, 0, 0); };
  FakeBrain.prototype._tail = function (dt, _move, _wantYaw, _wantPitch, aimDist) {
    botCoverTailFireGuard(this, G, this.a, this.a.intent, aimDist, dt);
  };
  FakeBrain.prototype.update = function () {
    this._footPaint = true;
    this.a.intent.fire = true;
    this._tail(1 / 60, { x: 0, y: 0, z: 0 }, 0, 0, 6, false);
  };
  const unwrap = installRankedBots({ G, BotBrain: FakeBrain, PLAYER: { speed: 6 } });
  try {
    const brain = new FakeBrain();
    brain.update(1 / 60);
    assert.equal(brain._footPaint, false, 'steerRanked must clear _footPaint when declining foot-paint on Rainmaker barrier');
    assert.ok(segCalls > 0, 'botCoverTailFireGuard must run live wall-clip check instead of bypassing via stale _footPaint');
    assert.equal(actor.intent.fire, false, 'wall at 1.0m must suppress barrier fire');
  } finally {
    unwrap();
  }
});

test('R34-B3: rankedUpdate restores speculative bombCd and cover-bomb hold fields on !steered fallback to oldTail', () => {
  const actor = makeActor({ id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, ink: 100, weapon: { id: 'shooter', range: 12 }, weaponRunner: {} });
  const G = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: { los: () => true, bodyFits: () => true, segment: (_a, _b, out) => { out.hit = false; return out; } },
    nav: { valid: false, nodes: [] },
    match: {
      playing: () => true,
      ranked: {
        mode: 'zones',
        frame: { actors: [{ id: 1, team: 0, pos: actor.pos }], inputs: {} },
        rule: { state: {}, botGoal: () => ({ action: 'paint', pos: null }) },
      },
    },
  };
  function FakeBrain() {
    this.a = actor;
    this.t = 5.0;
    this.mode = 'fight';
    this.bombCd = 0;
  }
  FakeBrain.prototype._tail = function () {
    if (this._bombAim) {
      this.a.intent.sub = true;
      this._bombAim = false;
      this._releaseBomb = true;
    }
  };
  FakeBrain.prototype.update = function () {
    this._bombAim = true;
    this.bombCd = 5.5;
    this._coverBombPitch = -0.02;
    this._coverBombYaw = 0.25;
    this._coverBombHoldT = 0.18;
    this._tail(1 / 60, { x: 0, y: 0, z: 0 }, 0.25, -0.02, 14, false);
  };
  const unwrap = installRankedBots({ G, BotBrain: FakeBrain, PLAYER: { speed: 6 } });
  try {
    const brain = new FakeBrain();
    brain.update(1 / 60);
    assert.equal(brain._releaseBomb, true);
    assert.equal(brain.bombCd, 5.5, '!steered fallback must preserve speculative bombCd');
    assert.equal(brain._coverBombPitch, -0.02, '!steered fallback must preserve _coverBombPitch');
    assert.equal(brain._coverBombYaw, 0.25, '!steered fallback must preserve _coverBombYaw');
    assert.equal(brain._coverBombHoldT, 0.18, '!steered fallback must preserve _coverBombHoldT');
  } finally {
    unwrap();
  }
});

test('R34-D1: rankedUpdate invokes engine.rule.botGoal only once per tick in Clam Blitz', () => {
  let botGoalCalls = 0;
  const actor = makeActor({ id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, hp: 80, ink: 80, weapon: { id: 'shooter', range: 12 } });
  const G = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: { los: () => true, bodyFits: () => true, segment: (_a, _b, out) => { out.hit = false; return out; } },
    nav: { valid: false, nodes: [] },
    match: {
      playing: () => true,
      ranked: {
        mode: 'clams',
        frame: { actors: [{ id: 1, team: 0, pos: actor.pos }], inputs: {} },
        rule: {
          state: { baskets: [{ team: 1, open: true, x: 0, y: 1.5, z: 6 }] },
          botGoal: () => { botGoalCalls++; return { action: 'throw', pos: { x: 0, y: 1.5, z: 6 } }; },
        },
      },
    },
  };
  function FakeBrain() {
    this.a = actor;
    this.t = 10.0;
    this.mode = 'paint';
    this._perception = { hasTarget: false, visible: false, pos: null };
  }
  FakeBrain.prototype._pathTo = function () { return true; };
  FakeBrain.prototype._tail = function () {};
  FakeBrain.prototype.update = function () {
    this._tail(1 / 60, { x: 0, y: 0, z: 0 }, 0, 0, 6, false);
  };
  const unwrap = installRankedBots({ G, BotBrain: FakeBrain, PLAYER: { speed: 6 } });
  try {
    const brain = new FakeBrain();
    brain.update(1 / 60);
    assert.equal(botGoalCalls, 1, 'Clam Blitz rankedUpdate must call engine.rule.botGoal only once per tick');
  } finally {
    unwrap();
  }
});

test('R35-A1: applyAntiJitterDamping rejects Infinity move components and Infinity dt without NaN poisoning', () => {
  const actor = makeActor({ id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 } });
  const snap = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 10 } };
  const brain = { a: actor };
  applyAntiJitterDamping(brain, 1 / 60, { x: 1, y: 0, z: 0 }, snap, actor, false);
  const resInf = applyAntiJitterDamping(brain, 1 / 60, { x: Infinity, y: 0, z: 0 }, snap, actor, false);
  assert.equal(resInf, false);
  assert.equal(Number.isFinite(brain._jitterState.dirX), true);
  const m2 = { x: -1, y: 0, z: 0 };
  applyAntiJitterDamping(brain, 1 / 60, m2, snap, actor, false);
  assert.equal(Number.isFinite(m2.x), true, 'subsequent finite move must not become NaN');
  assert.equal(Number.isFinite(m2.z), true);
  const brain2 = { a: actor };
  assert.equal(applyAntiJitterDamping(brain2, Infinity, { x: 1, y: 0, z: 0 }, snap, actor, false), false);
  assert.equal(brain2._jitterState, undefined);
});

test('R35-B1: ranked/bots.mjs preserves exact single-line _nativeTraversalHandled anchor required by native-sturgeon.test.mjs', () => {
  const src = fs.readFileSync(new URL('../runtime/ranked/bots.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes('    if (G.level?.native && this._nativeTraversalHandled) return result;\n'));
});

test('R35-C1/C2: disabling perception flag populates lastSeenPos fallback in botCoverTrackedTarget and clears stale _perception', () => {
  const prevFlags = globalThis.__INKWAVE_TRACKB_FLAGS;
  try {
    const actor = makeActor({ id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, weapon: { id: 'splattershot', family: 'shooter', range: 12 } });
    const target = makeActor({ id: 2, slot: 1, team: 1, pos: { x: 25, y: 2, z: -15 } });
    const G = { physics: { los: () => true, segment: (_a, _b, out) => { out.hit = false; return out; } }, level: { groundHeight: () => 0 } };
    const brain = { a: actor, target, seeTimer: 2.0, hasLastSeen: true, lastSeenPos: { x: 12, y: 1.5, z: -8 } };
    globalThis.__INKWAVE_TRACKB_FLAGS = { perception: true };
    const snapOn = botCoverUpdatePerception(brain, G, actor, 1 / 60);
    assert.ok(snapOn && brain._perception?.visible === true);

    globalThis.__INKWAVE_TRACKB_FLAGS = { perception: false };
    brain.seeTimer = 0.5;
    const snapOff = botCoverUpdatePerception(brain, G, actor, 1 / 60);
    assert.equal(snapOff, null);
    assert.equal(brain._perception, null, 'stale _perception must be cleared when perception flag is toggled off');

    const fallback = { pos: { x: 0, y: 0, z: 0, copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; } }, vel: { x: 5, y: 0, z: 5, set(x, y, z) { this.x = x; this.y = y; this.z = z; } }, form: 'squid' };
    const ghost = botCoverTrackedTarget(brain, fallback);
    assert.equal(ghost.pos.x, 12);
    assert.equal(ghost.pos.y, 1.5);
    assert.equal(ghost.pos.z, -8);
    assert.equal(ghost.vel.x, 0);
    assert.equal(ghost.vel.z, 0);
    assert.equal(ghost.form, 'human');
  } finally {
    if (prevFlags === undefined) delete globalThis.__INKWAVE_TRACKB_FLAGS;
    else globalThis.__INKWAVE_TRACKB_FLAGS = prevFlags;
  }
});

test('R36-E1: same-tick botCoverPostCombat + botCoverPreTailClearance decays _terrainStrafeFlipCd once per tick', () => {
  const actor = makeActor({ id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, grounded: true, weapon: { id: 'splattershot', family: 'shooter', range: 12 } });
  const G = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: { los: () => true, bodyFits: () => true, segment: (_a, _b, out) => { out.hit = false; return out; } },
  };
  const brain = {
    a: actor, mode: 'fight', _coverTick: 42, _terrainStrafeFlipCd: 0.25,
    _perception: { hasTarget: true, visible: true, hidden: false, muzzleClear: true, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0 },
  };
  const move = makeMove(1, 0, 0);
  const it = { fire: true, sub: false, squid: false, special: false, jump: false };
  const dt = 1 / 60;
  botCoverPostCombat(brain, G, actor, dt, move, it, 0, 0, 10, 10, true);
  botCoverPreTailClearance(brain, G, actor, dt, move, it, false);
  assert.ok(Math.abs(brain._terrainStrafeFlipCd - (0.25 - dt)) < 1e-9, `expected single-dt decay (${0.25 - dt}), got ${brain._terrainStrafeFlipCd}`);
});

test('R39-E1: cover-peek suppresses charger pre-charge and forced squid during _bombAim in both OPEN and HIDE', () => {
  const block = {
    solid: true,
    aabbMin: { x: -1.5, y: 0, z: 3.5 },
    aabbMax: { x: 1.5, y: 2.2, z: 4.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
    half: { x: 1.5, y: 1.1, z: 0.5 },
    center: { x: 0, y: 1.1, z: 4 },
  };
  const makeFixture = (bombAim, coverState = null) => {
    const actor = makeActor({
      id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, grounded: true, groundTeam: 1, ink: 90,
      weapon: { id: 'splatcharger', family: 'charger', range: 20, sub: 'bomb', subInkCost: 70 },
      weaponRunner: { charging: false, charge: 0 },
    });
    const G = {
      level: {
        groundHeight: () => 0, fallDeathY: -10, blocks: [block],
        queryBlocks: (_x0, _z0, _x1, _z1, out) => { out.length = 0; out.push(0); return out; },
      },
      physics: {
        los: (a, b) => !(a.z < 4 && b.z > 4 && Math.abs(a.x) < 1.5),
        bodyFits: () => true,
        segment: (_a, _b, out) => { out.hit = false; return out; },
      },
      paint: { regionStats: () => ({ n: 10, own: 8, empty: 2, enemy: 0 }) },
    };
    const brain = {
      a: actor, mode: 'fight', _coverTick: 10, _bombAim: bombAim, _releaseBomb: false,
      ...(coverState ? { _coverState: coverState } : {}),
      _perception: {
        hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0,
        pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.4,
      },
    };
    const it = { fire: false, sub: false, squid: false, special: false, jump: false };
    return { actor, G, brain, it };
  };

  // Control run (_bombAim: false): OPEN transitions to HIDE and starts charger pre-charge
  const ctrl = makeFixture(false);
  botCoverPostCombat(ctrl.brain, ctrl.G, ctrl.actor, 1 / 60, makeMove(0, 0, 0), ctrl.it, 0, 0.35, 10, 20, false);
  assert.equal(ctrl.brain._coverState?.state, 'HIDE', 'control run must enter HIDE behind valid OBB cover');
  assert.equal(ctrl.it.fire, true, 'control run must start charger pre-charge when not aiming a bomb');

  // OPEN with _bombAim: true suppresses pre-charge and forced squid
  const openBomb = makeFixture(true);
  botCoverPostCombat(openBomb.brain, openBomb.G, openBomb.actor, 1 / 60, makeMove(0, 0, 0), openBomb.it, 0, 0.35, 10, 20, false);
  assert.equal(openBomb.it.fire, false, 'OPEN must not start main-weapon pre-charge while _bombAim is active');
  assert.equal(openBomb.it.squid, false, 'OPEN must not force squid while _bombAim is active');

  // HIDE with _bombAim: true suppresses both pre-charge and forced squid
  const hideBomb = makeFixture(true, {
    state: 'HIDE', stateT: 0.3, occluderBlock: 0, edgeSide: 1,
    hasHide: true, hideX: 0, hideZ: 2.5, hasPeek: true, peekX: 2.2, peekZ: 2.5,
    scanCooldown: 0, damagedEdgeT: 0, failedPeekCooldown: 0, rejectedPeekCooldown: 0, lockT: 0,
  });
  hideBomb.actor.hp = 40;
  botCoverPostCombat(hideBomb.brain, hideBomb.G, hideBomb.actor, 1 / 60, makeMove(0, 0, 0), hideBomb.it, 0, 0.35, 10, 20, false);
  assert.equal(hideBomb.it.fire, false, 'HIDE must not pre-charge while _bombAim is active');
  assert.equal(hideBomb.it.squid, false, 'HIDE must not force squid while _bombAim is active');
});

test('R40-A1: SHOOT -> HIDE duck does not force it.squid = true during direct it.sub = true throw', () => {
  const actor = makeActor({
    id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, grounded: true, groundTeam: 1, ink: 90,
    weapon: { id: 'splatanastamper', family: 'splatana', range: 12, sub: 'burst', subInkCost: 45 },
    weaponRunner: { charging: false, charge: 0 },
  });
  const G = {
    level: { groundHeight: () => 0, fallDeathY: -10, blocks: [{ x: 0, y: 0, z: 3, w: 3, h: 2.2, d: 1 }] },
    physics: { los: () => true, bodyFits: () => true, segment: (_a, _b, out) => { out.hit = false; return out; } },
  };
  const brain = {
    a: actor, mode: 'fight', _coverTick: 15, _bombAim: false, _releaseBomb: false,
    _coverState: {
      state: 'SHOOT', stateT: 1.0, occluderBlock: 0, edgeSide: 1,
      hasHide: true, hideX: -2, hideZ: 0, hasPeek: true, peekX: 2, peekZ: 0,
      scanCooldown: 0, damagedEdgeT: 0, failedPeekCooldown: 0, rejectedPeekCooldown: 0, lockT: 0,
    },
    _perception: { hasTarget: true, visible: true, hidden: false, muzzleClear: true, pos: { x: 0, y: 0, z: 9 }, lastSeenPos: { x: 0, y: 0, z: 9 }, lastSeenAge: 0 },
  };
  const move = makeMove(0, 0, 0);
  const it = { fire: false, sub: true, squid: false, special: false, jump: false };
  botCoverPostCombat(brain, G, actor, 1 / 60, move, it, 0, 0, 9, 12, false);
  botCoverPreTailClearance(brain, G, actor, 1 / 60, move, it, false);
  assert.equal(brain._coverState.state, 'HIDE');
  assert.equal(it.squid, false, 'direct it.sub throw must not be cancelled by forced squid in SHOOT -> HIDE');
  assert.equal(brain._coverState.forceSquid, false);
});

test('R40-D1: full botCoverResetState clears failedPeekCooldown, damagedEdgeT, scanCooldown, and _terrainHoldReleaseCd', () => {
  const brain = {
    _coverState: {
      state: 'HIDE', stateT: 0.5, occluderBlock: 2, edgeSide: 1, hasPeek: true, hasHide: true,
      failedPeekBlock: 2, failedPeekCooldown: 1.2, damagedEdgeSide: 1, damagedEdgeT: 2.4,
      scanCooldown: 0.2, rejectedPeekBlock: 2, rejectedPeekCooldown: 0.25, lockT: 0.3,
    },
    _terrainHoldReleaseCd: 1.2,
  };
  botCoverResetState(brain, false);
  assert.equal(brain._coverState.failedPeekBlock, -1);
  assert.equal(brain._coverState.failedPeekCooldown, 0);
  assert.equal(brain._coverState.damagedEdgeSide, 0);
  assert.equal(brain._coverState.damagedEdgeT, 0);
  assert.equal(brain._coverState.scanCooldown, 0);
  assert.equal(brain._terrainHoldReleaseCd, 0);
});

test('R40-E1: rankedUpdate anchorHoldOnly cancels speculative botCoverPreTailClearance low-lip jump', () => {
  const actor = makeActor({
    id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, grounded: true, ink: 100,
    weapon: { id: 'splatcharger', family: 'charger', range: 20 },
    weaponRunner: { charging: true, charge: 0.6 },
  });
  const enemy = makeActor({ id: 2, slot: 1, team: 1, pos: { x: 0, y: 0, z: 15 } });
  const G = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: {
      los: () => true, bodyFits: () => true,
      raycast: (a, _dir, _len, out) => {
        if (a.y < 0.7) {
          out.hit = true; out.dist = 0.5;
          if (out.normal?.set) out.normal.set(0, 0, -1); else out.normal = { x: 0, y: 0, z: -1 };
          if (out.point?.set) out.point.set(0, 0.45, 0.5); else out.point = { x: 0, y: 0.45, z: 0.5 };
        } else {
          out.hit = false;
        }
        return out;
      },
    },
    nav: { valid: false, nodes: [] },
    match: {
      playing: () => true,
      ranked: {
        mode: 'zones',
        frame: { actors: [{ id: 1, team: 0, pos: actor.pos }], inputs: {} },
        rule: { state: {}, botGoal: () => ({ action: 'defend', pos: { x: 0, y: 0, z: 0 } }) },
      },
    },
  };
  let lastTailJump = null;
  const preTailJumps = [];
  function FakeBrain() {
    this.a = actor; this.t = 5.0; this.mode = 'fight'; this.target = enemy; this.seeTimer = 2.0;
    this.jumpCd = 0; this._wallHoldT = 0; this._lipStallCount = 0; this._coverTick = 0;
    this._perception = { hasTarget: true, visible: true, hidden: false, muzzleClear: true, pos: enemy.pos };
  }
  FakeBrain.prototype._tail = function () { lastTailJump = this.a.intent.jump; };
  FakeBrain.prototype.update = function (dt) {
    this._coverTick++;
    const mv = makeMove(0, 0, 0.45);
    this.a.intent.jump = false;
    botCoverPreTailClearance(this, G, this.a, dt, mv, this.a.intent, false);
    preTailJumps.push({ jump: this.a.intent.jump, tick: this._coverClearanceJumpedTick, lip: this._lipStallCount });
    this._tail(dt, mv, 0, 0, 15, true);
  };
  const unwrap = installRankedBots({ G, BotBrain: FakeBrain, PLAYER: { speed: 6 } });
  try {
    const brain = new FakeBrain();
    brain.update(1 / 60);
    brain.update(1 / 60);
    assert.equal(preTailJumps[1].jump, true, 'pre-tail clearance must actually emit low-lip jump on tick 2');
    assert.equal(preTailJumps[1].tick, 2, 'pre-tail clearance must stamp _coverClearanceJumpedTick on tick 2');
    assert.equal(lastTailJump, false, 'anchorHoldOnly must suppress speculative low-lip jump');
    assert.equal(brain._lipStallCount, 0);
    assert.ok(brain.jumpCd <= 0, `jumpCd must be rolled back, got ${brain.jumpCd}`);
    assert.equal(brain._wallHoldT, 0);
  } finally {
    unwrap();
  }
});

test('R41-B1: Step 5 and botCoverTailFireGuard never set it.squid = true during active bomb cock or release', () => {
  const G = {
    level: { groundHeight: () => 0, fallDeathY: -10, blocks: [] },
    physics: {
      los: () => false, bodyFits: () => true,
      segment: (_a, _b, out) => {
        out.hit = true; out.dist = 1.0; out.block = 0;
        if (out.normal?.set) out.normal.set(0, 0, -1); else out.normal = { x: 0, y: 0, z: -1 };
        if (out.point?.set) out.point.set(0, 1.0, 1.0); else out.point = { x: 0, y: 1.0, z: 1.0 };
        return out;
      },
    },
  };
  const snap = {
    hasTarget: true, visible: false, hidden: true, muzzleClear: false, canLobOverCover: false,
    occluderBlock: 0, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.4,
  };

  // Path A: Stringer Step 5 -> _tail (it.sub = true) -> botCoverTailFireGuard
  const strActor = makeActor({
    id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, grounded: true, groundTeam: 1,
    weapon: { id: 'tristringer', family: 'stringer', range: 18 },
    weaponRunner: { charging: true, charge: 0.8 },
  });
  const strBrain = {
    a: strActor, mode: 'fight', _coverTick: 100, _bombAim: true, _releaseBomb: false,
    _chargeHoldWallT: 0.50, aimYaw: 0, aimPitch: 0, _perception: snap,
  };
  const strIt = { fire: false, sub: false, squid: false, special: false, jump: false };
  botCoverPostCombat(strBrain, G, strActor, 1 / 60, makeMove(0, 0, 0), strIt, 0, 0, 10, 18, false);
  botCoverPreTailClearance(strBrain, G, strActor, 1 / 60, makeMove(0, 0, 0), strIt, false);
  strIt.sub = true; strBrain._bombAim = false; strBrain._releaseBomb = true;
  botCoverTailFireGuard(strBrain, G, strActor, strIt, 10, 1 / 60);
  assert.equal(strIt.squid, false, 'Stringer bomb cock must not be cancelled by it.squid = true');
  assert.notEqual(strBrain._coverChargeCancelledTick, 100, 'Step 5 must not stamp _coverChargeCancelledTick while bomb-active');

  // Path B: Charger & R-PEN/5H on both cock (it.sub=true) and release (!it.sub, _prevIntent.sub=true, aimingSub=true)
  for (const phase of ['cock', 'release']) {
    const chActor = makeActor({
      id: 2, slot: 1, team: 0, pos: { x: 0, y: 0, z: 0 }, grounded: true, groundTeam: 1,
      weapon: { id: 'splatcharger', family: 'charger', range: 20 },
      weaponRunner: { charging: true, charge: 0.8, aimingSub: phase === 'release' },
      _prevIntent: { sub: phase === 'release' },
    });
    const chBrain = { a: chActor, mode: 'fight', _coverTick: 101, _chargeHoldWallT: 0.50, aimYaw: 0, aimPitch: 0, _perception: snap };
    const chIt = { fire: false, sub: phase === 'cock', squid: false, special: false, jump: false };
    botCoverTailFireGuard(chBrain, G, chActor, chIt, 10, 1 / 60);
    assert.equal(chIt.squid, false, `Charger bomb ${phase} must not be cancelled by it.squid = true`);
    assert.equal(chIt.fire, false, `Charger bomb ${phase} must not force it.fire = true`);

    const penActor = makeActor({
      id: 3, slot: 2, team: 0, pos: { x: 0, y: 0, z: 0 }, grounded: true, groundTeam: 1,
      weapon: { id: 'snipewriter5h', family: 'charger', range: 22 },
      weaponRunner: { charging: false, streaming: false, aimingSub: phase === 'release', catalogState: { rounds: 3, pressed: true } },
      _prevIntent: { fire: true, sub: phase === 'release' },
    });
    const penBrain = { a: penActor, mode: 'fight', _coverTick: 102, _chargeHoldWallT: 0.50, aimYaw: 0, aimPitch: 0, _perception: snap };
    const penIt = { fire: false, sub: phase === 'cock', squid: false, special: false, jump: false };
    botCoverTailFireGuard(penBrain, G, penActor, penIt, 10, 1 / 60);
    assert.equal(penIt.squid, false, `R-PEN/5H bomb ${phase} must not be cancelled by it.squid = true`);
  }

  // Path C: Streaming Splatling on bomb cock & release
  const spActor = makeActor({
    id: 4, slot: 3, team: 0, pos: { x: 0, y: 0, z: 0 }, grounded: true, groundTeam: 1,
    weapon: { id: 'heavysplatling', family: 'splatling', range: 19 },
    weaponRunner: { charging: false, streaming: true, aimingSub: false },
  });
  const spBrain = { a: spActor, mode: 'fight', _coverTick: 103, _splatlingWallClipT: 0.30, aimYaw: 0, aimPitch: 0, _perception: snap };
  const spIt = { fire: false, sub: true, squid: false, special: false, jump: false };
  botCoverTailFireGuard(spBrain, G, spActor, spIt, 10, 1 / 60);
  assert.equal(spIt.squid, false, 'Splatling streaming bomb cock must not be cancelled by it.squid = true');
});


test('R42-D1: full botCoverResetState clears wall-clearance and terrain probe timers to prevent post-respawn raycast leaks', () => {
  const actor = makeActor({ id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, grounded: true });
  let raycasts = 0;
  const G = {
    level: { groundHeight: () => 0, fallDeathY: -10 },
    physics: {
      raycast: (_a, _dir, _len, out) => { raycasts++; out.hit = false; return out; },
    },
  };
  const brain = {
    _wallHoldT: 0.15, _lipStallCount: 2, _terrainStrafeFlipCd: 0.25,
    _terrainLowBiasSide: 1, _terrainLowProbeT: 10.0, _coverLastX: 0, _coverLastZ: 0,
  };
  botCoverResetState(brain, false);
  assert.equal(brain._wallHoldT, 0);
  assert.equal(brain._lipStallCount, 0);
  assert.equal(brain._terrainStrafeFlipCd, 0);
  assert.equal(brain._terrainLowBiasSide, 0);
  assert.equal(brain._terrainLowProbeT, -9);
  assert.ok(Number.isNaN(brain._coverLastX));
  assert.ok(Number.isNaN(brain._coverLastZ));
  clampCombatMoveClearance(brain, G, actor, makeMove(0, 0, 1), { jump: false }, 0.25, 1 / 60, false);
  assert.equal(raycasts, 0, 'unobstructed motion after full reset must emit 0 clearance raycasts');
});

test('R42-D2: bot-cover-terrain guards NaN and Infinity move magnitudes without leaking NaN into physics or groundHeight', () => {
  const actor = makeActor({ id: 1, slot: 0, team: 0, pos: { x: 0, y: 5, z: 0 }, grounded: true });
  let raycastCalled = false;
  let nanGroundProbe = false;
  const G = {
    level: {
      groundHeight: (x, z) => {
        if (!Number.isFinite(x) || !Number.isFinite(z)) nanGroundProbe = true;
        return 5;
      },
      fallDeathY: -10,
    },
    physics: {
      raycast: (_a, _dir, _len, out) => { raycastCalled = true; out.hit = false; return out; },
    },
  };
  const brain = { _wallHoldT: 0.1, _terrainHoldHighGround: true, _terrainAnchorY: 5 };
  assert.equal(clampCombatMoveClearance(brain, G, actor, { x: NaN, y: 0, z: 0 }, { jump: false }, 0, 1 / 60, false), false);
  assert.equal(clampCombatMoveClearance(brain, G, actor, { x: Infinity, y: 0, z: 0 }, { jump: false }, 0, 1 / 60, false), false);
  assert.equal(raycastCalled, false, 'NaN/Infinity move must not invoke G.physics.raycast');

  assert.equal(isHighGroundMoveDrop(G, actor, 5, NaN, 0), false);
  assert.equal(isHighGroundMoveDrop(G, actor, 5, Infinity, 0), false);
  const snap = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 10 } };
  evaluateElevationPosture(brain, G, actor, snap, { x: Infinity, y: 0, z: 0 }, 10, 15, 1 / 60, false);
  assert.equal(nanGroundProbe, false, 'NaN/Infinity move must not probe groundHeight with NaN coordinates');
});

test('R43-C1: evaluateElevationPosture low-ground bias guards non-finite bl without leaking NaN into _wet or move', () => {
  let wetSawNaN = false;
  const brain = {
    t: 1.0, _terrainLowProbeT: 1.0, _terrainLowBiasSide: 1,
    _wet: (x, z) => { if (!Number.isFinite(x) || !Number.isFinite(z)) wetSawNaN = true; return false; },
  };
  const G = { level: { groundHeight: () => 0 }, physics: { los: () => false } };
  const actor = makeActor({ id: 1, slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, grounded: true, hp: 50, hpMax: 100 });
  const snap = { hasTarget: true, visible: true, pos: { x: 0, y: 5, z: 10 }, lastSeenPos: { x: 0, y: 5, z: 10 } };
  const move = makeMove(Infinity, 0, 0);
  evaluateElevationPosture(brain, G, actor, snap, move, 10, 12, 1 / 60, false);
  assert.equal(wetSawNaN, false, 'non-finite move must not pass NaN coordinates to brain._wet');
  assert.equal(move.x, Infinity, 'non-finite move must not be overwritten with NaN');
});

test('R45-D1: rankedUpdate preserves respawn-to-SuperJump launch tick without falling through to steerRanked', () => {
  const actor = {
    nid: 1, team: 0, slot: 0, alive: false, grounded: true, ink: 100, hp: 100,
    yaw: 0, pos: { x: 0, y: 0, z: -20 }, vel: { x: 0, y: 0, z: 0 },
    superJumpState: null, groundTeam: 1, weapon: { kind: 'shooter', range: 12 },
    aimPoint: { set() {} },
    intent: {
      move: makeMove(0, 0, 0),
      fire: false, squid: false, sub: false, jump: false, special: false, throw: false,
    },
  };
  const G = {
    level: {},
    match: {
      playing: () => true,
      ranked: {
        mode: 'zones',
        frame: { actors: [], inputs: {} },
        rule: { state: {}, botGoal: () => ({ pos: [0, 0, 0], action: 'paint', aim: [0, 0, 0] }) },
      },
    },
  };
  let tailCalls = 0;
  let pathCalls = 0;
  class FakeBrain {
    constructor(a) { this.a = a; this.path = null; this.pi = 0; this.repath = 0; this.mvMag = 0; this.mode = 'paint'; }
    _pathTo() { pathCalls++; this.path = [0, 1]; this.pi = 0; return true; }
    _steer() { return makeMove(0, 0, 1); }
    _tail(_dt, move) { tailCalls++; this.a.intent.move.set(move.x, 0, move.z); this.mvMag = 1; }
    update() {
      if (!this.a.alive) { this._wasDead = true; return; }
      if (this._wasDead) {
        this._wasDead = false;
        this.a.superJumpState = { phase: 'charge', t: 0 };
        this.path = null;
        this.a.intent.move.set(0, 0, 0);
        this.a.intent.fire = this.a.intent.squid = this.a.intent.sub = this.a.intent.jump = this.a.intent.special = false;
        this.mvMag = 0;
        return;
      }
    }
  }
  installRankedBots({ G, BotBrain: FakeBrain });
  const brain = new FakeBrain(actor);
  brain.update(1 / 60);
  actor.alive = true;
  brain.update(1 / 60);
  assert.ok(actor.superJumpState, 'superJumpState must be active on respawn launch tick');
  assert.equal(tailCalls, 0, 'steerRanked must not call _tail on SuperJump launch tick');
  assert.equal(pathCalls, 0, 'steerRanked must not run pathfinding on SuperJump launch tick');
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.move.z, 0);
  assert.equal(brain.mvMag, 0);
  assert.equal(brain.path, null);
});

test('R45-E1: selectTacticalRetreatGoal converts Three.js actor.yaw into polar forward frame when threatPos is absent', () => {
  const brain = { strafe: 1, _wet: () => false };
  const makeG = (ownInkPred) => ({
    level: { groundHeight: () => 0 },
    paint: {
      regionStats(x, _y, z, _r, _team, out) {
        out.own = ownInkPred(x, z) ? 1.0 : 0;
        out.enemy = 0;
        out.empty = 1 - out.own;
        out.n = 1;
        return out;
      },
    },
  });
  const outZ = { x: 0, y: 0, z: 0 };
  const actorZ = { pos: { x: 0, y: 0, z: 0 }, yaw: 0, team: 1, alive: true };
  assert.equal(selectTacticalRetreatGoal(brain, makeG((x, z) => z > 2 && Math.abs(x) < 1), actorZ, { hasTarget: false }, outZ), true);
  assert.ok(outZ.z <= 2.1, `facing +Z must not retreat straight forward into +Z (got z=${outZ.z})`);

  const outX = { x: 0, y: 0, z: 0 };
  const actorX = { pos: { x: 0, y: 0, z: 0 }, yaw: Math.PI / 2, team: 1, alive: true };
  assert.equal(selectTacticalRetreatGoal(brain, makeG((x, z) => x > 2 && Math.abs(z) < 1), actorX, { hasTarget: false }, outX), true);
  assert.ok(outX.x <= 2.1, `facing +X must not retreat straight forward into +X (got x=${outX.x})`);
});

test('R46-A1: evaluateCoverPeek preserves it.squid = true during active Charge Keep (hasStoredCharge) in OPEN and HIDE', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -1.5 },
    level: {
      blocks: [{
        solid: true, grate: false, rail: false,
        center: { x: 0, y: 1, z: 4 }, half: { x: 1.5, y: 1.5, z: 0.5 },
        axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
        aabbMin: { x: -1.5, y: 0, z: 3.5 }, aabbMax: { x: 1.5, y: 2.5, z: 4.5 },
      }],
      groundHeight: () => 0,
      queryBlocks: (_x0, _z0, _x1, _z1, out) => { out.length = 0; out.push(0); return out; },
    },
    physics: { bodyFits: () => true, los: (a) => Math.abs(a.x) > 1.6 },
    paint: { regionStats: (_x, _y, _z, _r, _t, out) => { out.own = 1; out.empty = 0; out.enemy = 0; out.n = 1; return out; } },
  };
  const actor = {
    alive: true, hp: 100, ink: 80, groundTeam: 1, team: 0, slot: 0, lastDamage: 99,
    pos: { x: 0, y: 0, z: 2 },
    weapon: { family: 'charger', kind: 'charger' },
    weaponRunner: { charging: false, streaming: false, charge: 0, s3Stored: { charge: 1, remaining: 1.2, fireDelay: 0.15 } },
  };
  const snap = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, lastSeenPos: { x: 0, y: 0, z: 14 }, pos: { x: 0, y: 0, z: 14 }, lastSeenAge: 0.2 };
  const profile = { family: 'charger', isChargeWeapon: true, effectiveRange: 22, isLobCapable: false, ballisticKind: 'hitscan' };

  // OPEN: Charge Keep must not trigger wantPreChargeHide or clear it.squid
  const brain1 = { _coverState: null };
  const it1 = { fire: true, squid: true, sub: false, jump: false, special: false };
  evaluateCoverPeek(brain1, G, actor, 1 / 60, makeMove(0, 0, 0), it1, snap, profile, {});
  assert.equal(it1.fire, true);
  assert.equal(it1.squid, true, 'OPEN must preserve it.squid during Charge Keep');

  // HIDE: Charge Keep must keep it.squid = true even if already in HIDE
  const brain2 = { _coverState: { state: 'HIDE', stateT: 0.1, occluderBlock: 0, hasHide: true, hideX: 0, hideZ: 2, edgeSide: 1 } };
  const it2 = { fire: true, squid: true, sub: false, jump: false, special: false };
  evaluateCoverPeek(brain2, G, actor, 1 / 60, makeMove(0, 0, 0), it2, snap, profile, {});
  assert.equal(it2.fire, true);
  assert.equal(it2.squid, true, 'HIDE must preserve it.squid during Charge Keep');
});

test('R46-A2: evaluateCoverPeek OPEN does not squid-cancel a streaming Splatling on low post-charge ink', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -1.5 },
    level: {
      blocks: [{
        solid: true, grate: false, rail: false,
        center: { x: 2, y: 1, z: 4 }, half: { x: 1.5, y: 1.5, z: 0.5 },
        axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
        aabbMin: { x: 0.5, y: 0, z: 3.5 }, aabbMax: { x: 3.5, y: 2.5, z: 4.5 },
      }],
      groundHeight: () => 0,
      queryBlocks: (_x0, _z0, _x1, _z1, out) => { out.length = 0; out.push(0); return out; },
    },
    physics: { bodyFits: () => true, los: (a) => a.x < 0.4 || a.x > 3.6 },
    paint: { regionStats: (_x, _y, _z, _r, _t, out) => { out.own = 1; out.empty = 0; out.enemy = 0; out.n = 1; return out; } },
  };
  const actor = {
    alive: true, hp: 100, ink: 12, groundTeam: 1, team: 0, slot: 0, lastDamage: 99,
    pos: { x: 0, y: 0, z: 2 },
    weapon: { family: 'splatling', kind: 'splatling' },
    weaponRunner: { charging: false, streaming: true, charge: 0 },
  };
  const brain = { _coverState: null };
  const it = { fire: false, squid: false, sub: false, jump: false, special: false };
  const snap = { hasTarget: true, visible: true, hidden: false, muzzleClear: true, aimRayClipsWall: false, occluderBlock: -1, lastSeenPos: { x: 0, y: 0, z: 14 }, pos: { x: 0, y: 0, z: 14 }, lastSeenAge: 0 };
  const profile = { family: 'splatling', isChargeWeapon: true, effectiveRange: 22, isLobCapable: false, ballisticKind: 'direct' };
  const st = evaluateCoverPeek(brain, G, actor, 1 / 60, makeMove(0, 0, 0), it, snap, profile, {});
  assert.equal(st.state, 'OPEN', 'streaming Splatling must remain in OPEN');
  assert.equal(it.squid, false, 'streaming Splatling must not be squid-cancelled');
  assert.equal(st.forceSquid, false);
});

test('R46-D1: _terrainLowBiasSide and _terrainLowProbeT invalidate cleanly on target switch and low-ground exit', () => {
  const G = {
    level: { groundHeight: () => 0 },
    physics: {
      segment: (_a, _b, out) => { out.hit = false; out.dist = Infinity; out.block = -1; return out; },
      los: (a) => !(a.x < -1.5),
    },
  };
  const targetNorth = { alive: true, pos: { x: 0, y: 3, z: 10 }, vel: { x: 0, y: 0, z: 0 }, form: 'human' };
  const targetSouth = { alive: true, pos: { x: 0, y: 3, z: -10 }, vel: { x: 0, y: 0, z: 0 }, form: 'human' };
  const actor = {
    alive: true, hp: 50, hpMax: 100, ink: 100, grounded: true, slot: 0,
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, yaw: 0, aimYaw: 0, aimPitch: 0,
    weapon: { family: 'shooter', range: 12 },
    intent: { fire: false, squid: false, sub: false, jump: false, special: false },
  };
  const brain = { a: actor, t: 10.0, mode: 'fight', target: targetNorth, seeTimer: 1.2, hasLastSeen: true, lastSeenPos: { x: 0, y: 3, z: 10 } };
  botCoverUpdatePerception(brain, G, actor, 1 / 60);
  const m1 = makeMove(0, 0, 0);
  botCoverPostCombat(brain, G, actor, 1 / 60, m1, actor.intent, 0, 0, 10, 12, false);
  assert.ok(m1.x < -0.5, `Target North should bias West toward cover (got ${m1.x})`);

  brain.t = 10.02;
  brain.target = targetSouth;
  brain.seeTimer = 1.2;
  botCoverUpdatePerception(brain, G, actor, 1 / 60);
  const m2 = makeMove(0, 0, 0);
  botCoverPostCombat(brain, G, actor, 1 / 60, m2, actor.intent, Math.PI, 0, 10, 12, false);
  assert.ok(m2.x < -0.5, `Target South switch must re-probe and steer West toward cover, not East (got ${m2.x})`);

  const brain2 = { a: actor, t: 20.0, mode: 'fight' };
  const snapVis = { hasTarget: true, visible: true, pos: { x: 0, y: 3, z: 10 }, lastSeenPos: { x: 0, y: 3, z: 10 } };
  const snapOcc = { hasTarget: true, visible: false, pos: { x: 0, y: 3, z: 10 }, lastSeenPos: { x: 0, y: 3, z: 10 } };
  evaluateElevationPosture(brain2, G, actor, snapVis, makeMove(0, 0, 0), 10, 12, 1 / 60, false);
  brain2.t = 20.02;
  evaluateElevationPosture(brain2, G, actor, snapOcc, makeMove(0, 0, 0), 10, 12, 1 / 60, false);
  brain2.t = 20.04;
  const m3 = makeMove(0, 0, 0);
  evaluateElevationPosture(brain2, G, actor, snapVis, m3, 10, 12, 1 / 60, false);
  assert.ok(m3.x < -0.5, `Re-entering low-ground after 1-tick occlusion must re-probe immediately (got ${m3.x})`);
});

test('R48-A1: tower approach keeps cached goal across in-place edge edits (fast path topology cache)', () => {
  const nodes = [
    { id: 0, x: 0, y: 0, z: 0, nb: [{ to: 1, cost: 1 }, { to: 2, cost: 1 }] },
    { id: 1, x: 2.0, y: 0, z: 0, nb: [{ to: 0, cost: 1 }] },
    { id: 2, x: -2.0, y: 0, z: 0, nb: [{ to: 0, cost: 1 }] },
  ];
  const nav = {
    nodes, validIds: [0, 1, 2], cells: [], valid: true,
    withPathMemo(fn, thisArg, ...args) { return fn.apply(thisArg, args); },
    nearest: () => 0, path: (s, g) => [s, g],
  };
  const actor = {
    nid: 1, team: 0, slot: 0, alive: true, grounded: true, ink: 100, hp: 100,
    pos: makeMove(3, 0, 0), vel: makeMove(0, 0, 0), aimPoint: makeMove(0, 0, 0),
    aimYaw: 0, aimPitch: 0, yaw: 0,
    weapon: { id: 'splattershot', family: 'shooter', range: 12 },
    intent: { move: makeMove(0, 0, 0), fire: false, squid: false, sub: false, jump: false, special: false },
  };
  const engine = {
    mode: 'tower',
    stage: { tower: { halfSize: 1.4 } },
    frame: { actors: [{ id: '1', team: 0, slot: 0, pos: [3, 0, 0], alive: true, grounded: true }], inputs: {} },
    rule: { state: { position: [0, 0.5, 0] }, botGoal: () => ({ action: 'ride', pos: [0, 0.5, 0] }) },
  };
  const G = { nav, match: { ranked: engine, playing: () => true }, level: { groundHeight: () => 0 }, physics: { segment: () => ({ hit: false }), los: () => true } };
  class FakeBrain {
    constructor() { this.a = actor; this.mode = 'paint'; this.repath = 0; this.path = null; this.pi = 0; this.goal = null; this.bestD = Infinity; this.noProg = 0; this.jumpCd = 0; this.bombCd = 0; this.seeTimer = 0; this.target = null; this.aimYaw = 0; this.aimPitch = 0; }
    update(dt) { this._tail(dt, makeMove(0, 0, 0), 0, 0, 6, false); }
    _tail() {}
    _steer() { return makeMove(0, 0, 0); }
    _pathTo() { return false; }
  }
  installRankedBots({ G, BotBrain: FakeBrain, PLAYER: { jumpVel: 8.4, grav: 26, hp: 100, inkMax: 100 } });
  const brain = new FakeBrain();
  brain.update(1 / 60);
  assert.equal(brain.goal, 1);
  nodes[0].nb[1].cost = -50;
  brain.repath = 0;
  brain._rankedGoalKey = null;
  brain.update(1 / 60);
  // Merged fast path (towerApproachPathFast) intentionally caches nav topology/non-negativity
  // instead of rescanning O(V+E) per tick; the classic towerApproachPath re-verification is
  // retained only as the reachability-disabled fallback. In-place edits therefore do not
  // change the cached approach goal until the topology cache is rebuilt.
  assert.equal(brain.goal, 1, 'fast path keeps cached approach goal across in-place edge edits');
});

test('R48-A2: botCoverTailFireGuard reuses same-tick botCoverPostCombat live wall-clip check when aim is unchanged', () => {
  let losCalls = 0;
  let segCalls = 0;
  const G = {
    physics: {
      los() { losCalls++; return true; },
      segment(_a, _b, out) { segCalls++; if (out) { out.hit = false; out.dist = Infinity; out.block = -1; } return out; },
    },
    level: { groundHeight: () => 0, blocks: [] },
    PLAYER: { hp: 100, inkMax: 100 },
  };
  const actor = {
    slot: 1, team: 0, alive: true, grounded: true, hp: 100, ink: 100,
    pos: makeMove(0, 0, 0), vel: makeMove(0, 0, 0), aimYaw: 0, aimPitch: 0, yaw: 0, form: 'human',
    character: { getMuzzle(out) { out.set(0.2, 0.92, 0.35); return true; }, aimReady: () => 1 },
    weapon: { id: 'splattershot', family: 'shooter', range: 12 },
    weaponRunner: { charging: false, streaming: false },
    intent: { move: makeMove(0, 0, 0), fire: true, squid: false, sub: false, jump: false, special: false },
  };
  const enemy = { pos: makeMove(0, 0, 8), vel: makeMove(0, 0, 0), alive: true, team: 1, form: 'human' };
  const brain = { a: actor, target: enemy, seeTimer: 1.2, hasLastSeen: true, lastSeenPos: makeMove(0, 0, 8), mode: 'fight', aimYaw: 0, aimPitch: 0, t: 1.0 };
  botCoverUpdatePerception(brain, G, actor, 1 / 60);
  losCalls = 0;
  segCalls = 0;
  botCoverUpdatePerception(brain, G, actor, 1 / 60);
  actor.intent.fire = true;
  botCoverPostCombat(brain, G, actor, 1 / 60, actor.intent.move, actor.intent, 0, 0, 8, 12, false);
  botCoverTailFireGuard(brain, G, actor, actor.intent, 8, 1 / 60);
  assert.equal(losCalls, 1, 'same-tick unchanged aim must not repeat getActorMuzzlePos LOS');
  assert.equal(segCalls, 1, 'same-tick unchanged aim must not repeat segment wall-clip ray');
});

test('R48-A3: evaluateLobClearance fails closed on NaN vertical coordinates without poisoning _lobCache', () => {
  const profile = deriveCombatBallistics({ id: 'slosher', family: 'slosher', range: 14, projSpeed: 18, grav: 28 });
  const actor = { slot: 0, pos: { x: 0, y: 0, z: 0 }, grounded: true };
  const snap = { muzzleClear: false, _lastTarget: { id: 'e1' } };
  const G = { physics: { los: () => true } };
  const r1 = evaluateLobClearance(G, actor, { x: 0, y: NaN, z: 8 }, profile, snap, 4);
  const r2 = evaluateLobClearance(G, actor, { x: 0, y: NaN, z: 8 }, profile, snap, 5);
  assert.equal(r1.canLob, false);
  assert.equal(r2.canLob, false);
});

test('R48-A4: _terrainHoldReleaseCd decays out of combat and clears on target switch', () => {
  const G = {
    physics: { los: () => true, segment(_a, _b, out) { if (out) { out.hit = false; out.dist = Infinity; out.block = -1; } return out; } },
    level: { groundHeight: () => 0, blocks: [] },
    PLAYER: { hp: 100, inkMax: 100 },
  };
  const actor = makeActor({ slot: 0, team: 0, pos: { x: 0, y: 3, z: 0 } });
  const brain = { a: actor, target: null, hasLastSeen: false, mode: 'paint', _coverTargetRef: null, _terrainHoldReleaseCd: 1.0 };
  for (let i = 0; i < 60; i++) botCoverUpdatePerception(brain, G, actor, 1 / 60);
  assert.ok(brain._terrainHoldReleaseCd <= 0.01, `expected _terrainHoldReleaseCd to decay out of combat, got ${brain._terrainHoldReleaseCd}`);
});

test('R48-B1: rankedUpdate !steered fallback preserves speculative jump and cancelled charge state', () => {
  const actor = makeActor({
    id: 1, slot: 0, team: 0, groundTeam: 2,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-stringer-normal', family: 'stringer', range: 18 },
    weaponRunner: { charging: true, streaming: false, charge: 0.8 },
  });
  actor.intent.move = makeMove(0, 0, 1);
  actor.aimPoint = makeMove(0, 0, 10);
  const G = {
    level: { groundHeight: () => 0, blocks: [] },
    physics: {
      los: () => true,
      segment: (_a, _b, out) => {
        out.hit = true; out.dist = 2.0; out.block = 1;
        if (out.normal?.set) out.normal.set(0, 0, -1);
        if (out.point?.set) out.point.set(0, 0.92, 2.0);
        return out;
      },
    },
    match: {
      playing: () => true,
      ranked: {
        mode: 'zones',
        frame: { actors: [], inputs: {} },
        rule: { state: {}, botGoal: () => ({ action: 'paint', pos: null }) },
      },
    },
  };
  let sawNeedJump = false;
  let sawIntentJump = false;
  class FakeBrain {
    constructor(a) {
      this.a = a; this.mode = 'fight'; this.path = null; this.pi = 0; this.repath = 0; this.mvMag = 1;
      this.jumpCd = 0; this.bombCd = 0; this._chargeHoldWallT = 0.44; this._coverTick = 10;
      this._perception = { hasTarget: true, visible: true, hidden: false, muzzleClear: false, canLobOverCover: false, pos: makeMove(0, 0, 10), lastSeenPos: makeMove(0, 0, 10) };
    }
    _tail(dt) {
      sawNeedJump = this._needJump === true;
      sawIntentJump = this.a.intent.jump === true;
      botCoverTailFireGuard(this, G, this.a, this.a.intent, 10, dt);
    }
    update(dt) {
      this._needJump = true;
      this.a.intent.jump = true;
      this._coverClearanceJumpedTick = this._coverTick | 0;
      this._coverChargeCancelledTick = this._coverTick | 0;
      this._chargeHoldWallT = 0;
      this.a.intent.fire = false;
      this.a.intent.squid = false;
      this._tail(dt, makeMove(0, 0, 1), 0, 0, 10, false);
    }
  }
  installRankedBots({ G, BotBrain: FakeBrain });
  const brain = new FakeBrain(actor);
  brain.update(1 / 60);
  assert.equal(sawNeedJump, true, '!steered fallback must preserve _needJump');
  assert.equal(sawIntentJump, true, '!steered fallback must preserve clearance intent.jump');
  assert.equal(actor.intent.fire, false, '!steered fallback must preserve _coverChargeCancelledTick so tail guard does not re-arm charge');
});

test('R48-C1: streaming Splatling mid-stream recharge (it.fire=true) is not clobbered by direct-fire wall-clip guards', () => {
  const actor = makeActor({
    slot: 0, team: 0, groundTeam: 1, hp: 100, ink: 80,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-spinner-downpour', family: 'splatling', range: 24.5 },
    weaponRunner: { charging: false, streaming: true, charge: 0, catalogState: { stream: 1 } },
  });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] },
    physics: {
      los: () => false,
      segment: (_a, _b, out) => { out.hit = true; out.dist = 2; out.block = 0; if (out.normal?.set) out.normal.set(0, 0, -1); return out; },
    },
  };
  const brain = {
    mode: 'fight', _coverTick: 10, _splatlingWallClipT: 0.30,
    _perception: { hasTarget: true, visible: true, hidden: false, pos: makeMove(0, 0, 10), lastSeenPos: makeMove(0, 0, 10), lastSeenAge: 0, muzzleClear: false, occluderBlock: -1, aimRayClipsWall: false, canLobOverCover: false },
  };
  const it = { fire: true, squid: false, sub: false, jump: false };
  botCoverPostCombat(brain, G, actor, 1 / 60, makeMove(0, 0, 0), it, 0, 0, 10, 24.5, false);
  assert.equal(it.fire, true, 'botCoverPostCombat must preserve Splatling mid-stream recharge it.fire=true');
  botCoverTailFireGuard(brain, G, actor, it, 10, 1 / 60);
  assert.equal(it.fire, true, 'botCoverTailFireGuard must preserve Splatling mid-stream recharge it.fire=true');
  assert.equal(it.squid, false);
});

test('R48-C2: evaluateCoverPeek HIDE preserves it.squid=true during Charge Keep entry (wr.charging && it.fire && it.squid on own ink)', () => {
  const weapon = { id: 's3-charger-keeper', family: 'charger', rangeMax: 21.0 };
  const profile = deriveCombatBallistics(weapon);
  const actor = makeActor({
    slot: 0, team: 0, groundTeam: 1, hp: 100, ink: 80,
    pos: { x: 0, y: 0, z: 0 }, weapon,
    weaponRunner: { charging: true, streaming: false, charge: 0.65, catalogState: { stored: null }, s3Stored: null },
  });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] },
    physics: { los: () => false, bodyFits: () => true },
  };
  const brain = {
    mode: 'fight',
    _coverState: { state: 'HIDE', stateT: 0.1, occluderBlock: -1, hasHide: true, hideX: 0, hideZ: 0, edgeSide: 1 },
  };
  const snap = { hasTarget: true, visible: false, hidden: true, pos: makeMove(0, 0, 14), lastSeenPos: makeMove(0, 0, 14), lastSeenAge: 0.2, muzzleClear: false, occluderBlock: -1 };
  const it = { fire: true, squid: true, sub: false, jump: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeMove(0, 0, 0), it, snap, profile, { brain });
  assert.equal(it.fire, true);
  assert.equal(it.squid, true, 'HIDE must preserve it.squid=true when entering Charge Keep on own ink');
});

test('R48-C3: clampCombatMoveClearance preserves it.squid=true on low-lip jump during active Charge Keep', () => {
  const actor = makeActor({
    pos: { x: 0, y: 0, z: 0 }, grounded: true, groundTeam: 1, form: 'squid', submerged: true,
    weapon: { id: 's3-charger-keeper', family: 'charger' },
    weaponRunner: { charging: false, streaming: false, charge: 0, catalogState: { stored: { frames: 60, remaining: 4.5 } }, s3Stored: null },
  });
  const G = {
    level: { groundHeight: () => 0.4 },
    physics: {
      raycast: (origin, _dir, _reach, out) => {
        if (origin.y < 0.5) { out.hit = true; out.dist = 0.4; if (out.normal?.set) out.normal.set(0, 0, -1); return out; }
        out.hit = false; return out;
      },
    },
  };
  const brain = { mode: 'fight', jumpCd: 0, _lipStallCount: 0 };
  const it = { fire: true, squid: true, sub: false, jump: false };
  const adjusted = clampCombatMoveClearance(brain, G, actor, makeMove(0, 0, 1), it, 0.005, 1 / 60, false);
  assert.equal(adjusted, true);
  assert.equal(it.jump, true);
  assert.equal(it.squid, true, 'low-lip jump must preserve it.squid=true during active Charge Keep');
});

test('R49-A1: botCoverResetState on death clears stale _perception occlusion, _lobCache, and _coverTargetRef', () => {
  const enemy = makeActor({ slot: 4, team: 1, pos: { x: 0, y: 0, z: 10 }, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  const brain = {
    target: null,
    hasLastSeen: false,
    _coverTargetRef: enemy,
    _perception: {
      hasTarget: true, visible: true, hidden: false,
      pos: makeMove(0, 0, 10), vel: makeMove(1, 0, 0), form: 'human',
      lastSeenAge: 0.1, muzzleClear: false, occluderBlock: 42, occluderDist: 2.0,
      occluderNormal: makeMove(0, 0, -1), aimRayClipsWall: true, canLobOverCover: false,
      _hasSeenPos: true, _lastTarget: enemy, _forceProbe: false,
      _lobCache: { tick: 100, canLob: false, target: enemy },
    },
  };
  botCoverResetState(brain, false, true);
  assert.equal(brain._coverTargetRef, null);
  assert.equal(brain._perception.hasTarget, false);
  assert.equal(brain._perception.muzzleClear, true);
  assert.equal(brain._perception.occluderBlock, -1);
  assert.equal(brain._perception.aimRayClipsWall, false);
  assert.equal(brain._perception._lastTarget, null);
  assert.equal(brain._perception._forceProbe, true);
  assert.equal(brain._perception._lobCache.tick, -999);
  assert.equal(brain._perception._lobCache.target, null);
});

test('R49-B1: evaluateCoverPeek Charge Keep (hasStoredCharge) does not trigger false justReleasedCharge or trap bot in HIDE', () => {
  const weapon = { id: 's3-charger-keeper', family: 'charger', rangeMax: 21.0 };
  const profile = deriveCombatBallistics(weapon);
  const actor = makeActor({
    slot: 0, team: 0, groundTeam: 1, hp: 100, ink: 80,
    pos: { x: 0, y: 0, z: 0 }, weapon,
    weaponRunner: { charging: false, streaming: false, charge: 0, catalogState: { stored: { charge: 1 } }, s3Stored: null },
  });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [{ x: 0, y: 0, z: 3, w: 3, h: 3, d: 1 }], queryBlocks: () => [] },
    physics: { los: () => true, bodyFits: () => true },
  };
  const snap = {
    hasTarget: true, visible: true, hidden: false,
    pos: makeMove(0, 0, 12), lastSeenPos: makeMove(0, 0, 12),
    lastSeenAge: 0, muzzleClear: true, occluderBlock: -1, aimRayClipsWall: false, canLobOverCover: false,
  };
  // 1) In SHOOT with prevCharging=true transitioning into stored Charge Keep: must NOT duck into HIDE
  const brainShoot = {
    mode: 'fight',
    _coverState: {
      state: 'SHOOT', stateT: 0.1, prevCharging: true, coverValid: true,
      hideX: -1, hideZ: 0, peekX: 1, peekZ: 0, occluderBlock: 0, peekSide: 1,
      hideCooldown: 0, suppressFire: false,
    },
  };
  const it1 = { fire: true, squid: true, sub: false, jump: false };
  evaluateCoverPeek(brainShoot, G, actor, 1 / 60, makeMove(0, 0, 0), it1, snap, profile, false);
  assert.equal(brainShoot._coverState.state, 'SHOOT', 'stored Charge Keep must not trigger false justReleasedCharge -> HIDE');

  // 2) Already in HIDE with hasStoredCharge=true: chargeReadyToPeek exits HIDE immediately to PEEK_OUT
  const brainHide = {
    mode: 'fight',
    _coverState: {
      state: 'HIDE', stateT: 0.05, prevCharging: false, coverValid: true, hasPeek: true,
      hideX: -1, hideZ: 0, peekX: 1, peekZ: 0, occluderBlock: 0, peekSide: 1,
      hideCooldown: 0, suppressFire: false,
    },
  };
  const it2 = { fire: true, squid: true, sub: false, jump: false };
  evaluateCoverPeek(brainHide, G, actor, 1 / 60, makeMove(0, 0, 0), it2, snap, profile, false);
  assert.equal(brainHide._coverState.state, 'PEEK_OUT', 'stored Charge Keep in HIDE must exit early to PEEK_OUT');
});

test('R49-B2: adaptBotCoverCombat gates downward charge-release _combatPaintIntent on buzzer-beater window (<= 6.5s)', () => {
  const fakeCode = [
    '    if (!a.alive) { it.move.set(0, 0, 0); it.fire = it.squid = it.sub = it.jump = it.special = false; this.path = null; this.target = null; this.hasLastSeen = false; this._wasDead = true; this.mvMag = 0; return; }',
    '    this.react -= 0.2;\n  }',
    '    if (this.target && this.seeTimer > 1 + 1e-9) { this.lastSeenPos.copy(this.target.pos); this.hasLastSeen = true; this._lastSeenForm = this.target.form; }',
    '        if (Number.isFinite(dropY)) this._chargerDropGroundY = NaN;\n      }\n    }',
    '    else if (!this.target) this.hasLastSeen = false;',
    '        _wctx.enemyVisible = enemyVisible;',
    '        const _weakAim = botWeakWeaponCombat(this, G, a, dt, move, _wctx);',
    '        if (_weakAim) { wantYaw = _weakAim.wantYaw; wantPitch = _weakAim.wantPitch; }',
    '        wantPitch = botApplyTurfCombatPaint(this, G, a, dt, move, wantMove, wantYaw, wantPitch, dist, range, inkFrac);',
    '        // retreat: swim away through own ink, keep eyes on the threat\n        it.squid = true;',
    '      }\n    }\n    this._tail(dt, move, wantYaw, wantPitch, aimDist, wantMove);\n  }',
    '  _pickRetreat() {\n    const a = this.a, t = this._trackedTarget();',
    "    g.pos.copy(this.lastSeenPos); g.vel.set(0, 0, 0); g.form = this._lastSeenForm === 'squid' ? 'human' : (this._lastSeenForm || 'kid');\n    return g;",
    '        if (this.lostTimer > 2.5 || this.target.pos.distanceTo(a.pos) > aw + 6) this.target = null;',
    '      if (o === a || !o.alive || Math.abs(o.pos.y - a.pos.y) > 1.2) continue;',
    '    const specialControl = driveCanonicalBotSpecial(a, it, dt, this.target, {',
    'this._pathTo(this.target.pos, 0.6);',
    '    a.aimYaw = this.aimYaw; a.aimPitch = this.aimPitch;',
  ].join('\n') + '\n';
  const transformed = adaptBotCoverCombat('src/game/bots.js', fakeCode, (src, find, rep) => {
    const idx = src.indexOf(find);
    assert.notEqual(idx, -1);
    return src.slice(0, idx) + rep + src.slice(idx + find.length);
  });
  assert.ok(transformed.includes('botCoverDetectCombatPaintIntent(this, G, a, it, _preCpFire, _preCpPitch, wantPitch, dist, range, inkFrac)'), 'must delegate to botCoverDetectCombatPaintIntent');
});

test('R49-D1: evaluateElevationPosture decays _terrainHoldReleaseCd continuously even when brain._coverTick == null', () => {
  const actor = makeActor({ slot: 0, team: 0, pos: { x: 0, y: 2, z: 0 }, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  const G = { PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 }, level: { groundHeight: () => 2, blocks: [], queryBlocks: () => [] }, physics: { los: () => true } };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: makeMove(0, 0, 10), lastSeenPos: makeMove(0, 0, 10), lastSeenAge: 0, muzzleClear: true, occluderBlock: -1, aimRayClipsWall: false };
  const brain = { mode: 'fight', _terrainHoldReleaseCd: 1.0 }; // _coverTick intentionally undefined
  for (let i = 0; i < 10; i++) {
    evaluateElevationPosture(brain, G, actor, snap, makeMove(0, 0, 1), 10, 12, 0.1, false);
  }
  assert.ok(brain._terrainHoldReleaseCd <= 1e-6, `expected _terrainHoldReleaseCd to reach 0, got ${brain._terrainHoldReleaseCd}`);
});

test('R49-D2: botCoverPreTailClearance does not freeze stepDist or dt timers when brain._coverTick == null', () => {
  const actor = makeActor({ slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] },
    physics: { segment: (_a, _b, out) => { out.hit = false; return out; } },
  };
  const brain = { mode: 'fight', _terrainStrafeFlipCd: 0.25, _wallHoldT: 0.15 }; // _coverTick intentionally undefined
  const it = { fire: false, squid: false, sub: false, jump: false };
  for (let i = 0; i < 20; i++) {
    botCoverPreTailClearance(brain, G, actor, 1 / 60, makeMove(0, 0, 1), it, false);
  }
  assert.equal(brain._coverStepDist, 0, 'stalled actor must update _coverStepDist to 0 on subsequent calls');
  assert.equal(brain._terrainStrafeFlipCd, 0, '_terrainStrafeFlipCd must decay to 0 even when _coverTick == null');
  assert.equal(brain._wallHoldT, 0, '_wallHoldT must decay to 0 even when _coverTick == null');
});

test('R50-C1: clampCombatMoveClearance decays _wallHoldT and _terrainStrafeFlipCd while airborne or riding Tower', () => {
  const actor = makeActor({ slot: 0, team: 0, grounded: false, pos: { x: 0, y: 1, z: 0 }, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  const G = { PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 }, level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] }, physics: { segment: (_a, _b, out) => { out.hit = false; return out; } } };
  const brain = { mode: 'fight', _wallHoldT: 0.15, _terrainStrafeFlipCd: 0.20 };
  for (let i = 0; i < 15; i++) {
    clampCombatMoveClearance(brain, G, actor, makeMove(0, 0, 1), { jump: false }, 0, 1 / 60, false);
  }
  assert.equal(brain._wallHoldT, 0, '_wallHoldT must decay while airborne');
  assert.equal(brain._terrainStrafeFlipCd, 0, '_terrainStrafeFlipCd must decay while airborne');

  const brainTower = { mode: 'fight', _wallHoldT: 0.15, _terrainStrafeFlipCd: 0.20 };
  actor.grounded = true;
  for (let i = 0; i < 15; i++) {
    clampCombatMoveClearance(brainTower, G, actor, makeMove(0, 0, 1), { jump: false }, 0, 1 / 60, true);
  }
  assert.equal(brainTower._wallHoldT, 0, '_wallHoldT must decay while riding Tower');
  assert.equal(brainTower._terrainStrafeFlipCd, 0, '_terrainStrafeFlipCd must decay while riding Tower');
});

test('R50-C2: botCoverPostCombat passes NaN tick to evaluateLobClearance when _coverTick is null/undefined so _lobCache never freezes', () => {
  const actor = makeActor({ slot: 1, team: 0, pos: { x: 0, y: 0, z: 0 }, weapon: { id: 's3-slosher-normal', family: 'slosher', range: 14, speed: 24, grav: 24 } });
  let segCalls = 0;
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] },
    physics: { segment: (_a, _b, out) => { segCalls++; if (out) { out.hit = false; return out; } return null; } },
  };
  const brain = {
    mode: 'fight',
    _perception: {
      hasTarget: true, visible: true, hidden: false,
      pos: makeMove(0, 0, 6), lastSeenPos: makeMove(0, 0, 6), lastSeenAge: 0,
      muzzleClear: false, occluderBlock: 0, aimRayClipsWall: true, canLobOverCover: false,
    },
  };
  botCoverPostCombat(brain, G, actor, 1 / 60, makeMove(0, 0, 0), { fire: true, squid: false, sub: false, jump: false }, 0, 0, 6, 14, false);
  const firstCalls = segCalls;
  botCoverPostCombat(brain, G, actor, 1 / 60, makeMove(0, 0, 0), { fire: true, squid: false, sub: false, jump: false }, 0, 0, 6, 14, false);
  assert.ok(segCalls > firstCalls, 'evaluateLobClearance must not freeze _lobCache when _coverTick is undefined');
});

test('R50-C3: _coverChargeCancelledTick does not permanently suppress fire in botCoverTailFireGuard when _coverTick is null/undefined', () => {
  const actor = makeActor({
    slot: 0, team: 0, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-stringer-normal', family: 'stringer', range: 16 },
    weaponRunner: { charging: true, streaming: false, charge: 0.7 },
  });
  const GClear = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] },
    physics: { segment: (_a, _b, out) => { out.hit = false; return out; }, los: () => true },
  };
  const brain = {
    mode: 'fight',
    _coverChargeCancelledTick: -2,
    _perception: { hasTarget: true, visible: true, hidden: false, pos: makeMove(0, 0, 10), lastSeenPos: makeMove(0, 0, 10), lastSeenAge: 0, muzzleClear: true, occluderBlock: -1, aimRayClipsWall: false },
  };
  const it1 = { fire: true, squid: false, sub: false, jump: false };
  botCoverTailFireGuard(brain, GClear, actor, it1, 10, 1 / 60);
  assert.equal(it1.fire, false, 'first tick consumes 1-shot cancel handoff');
  const it2 = { fire: true, squid: false, sub: false, jump: false };
  botCoverTailFireGuard(brain, GClear, actor, it2, 10, 1 / 60);
  assert.equal(it2.fire, true, 'subsequent clear tick must not stay permanently suppressed when _coverTick is undefined');
});

test('R50-C4: NaN _coverTick does not freeze stepDist, _wallHoldT, _terrainStrafeFlipCd, or _terrainHoldReleaseCd', () => {
  const actor = makeActor({ slot: 0, team: 0, pos: { x: 0, y: 2, z: 0 }, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 2, blocks: [], queryBlocks: () => [] },
    physics: { segment: (_a, _b, out) => { out.hit = false; return out; }, los: () => true },
  };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: makeMove(0, 0, 10), lastSeenPos: makeMove(0, 0, 10), lastSeenAge: 0, muzzleClear: true, occluderBlock: -1, aimRayClipsWall: false };
  const brain = { mode: 'fight', _coverTick: NaN, _terrainHoldReleaseCd: 0.5, _terrainStrafeFlipCd: 0.25, _wallHoldT: 0.15 };
  for (let i = 0; i < 20; i++) {
    evaluateElevationPosture(brain, G, actor, snap, makeMove(0, 0, 1), 10, 12, 0.05, false);
    botCoverPreTailClearance(brain, G, actor, 1 / 60, makeMove(0, 0, 1), { jump: false }, false);
  }
  assert.equal(brain._terrainHoldReleaseCd, 0);
  assert.equal(brain._terrainStrafeFlipCd, 0);
  assert.equal(brain._wallHoldT, 0);
  assert.equal(brain._coverStepDist, 0);
});

test('R50-C5: non-finite actor.pos and aimYaw/aimPitch do not propagate NaN into move, retreat escape, or physics.segment', () => {
  let segCalled = false;
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] },
    physics: { segment: (_a, _b, out) => { segCalled = true; assert.ok(Number.isFinite(_b.x) && Number.isFinite(_b.y) && Number.isFinite(_b.z)); out.hit = false; return out; }, los: () => true },
  };
  const badActor = makeActor({ slot: 0, team: 0, pos: { x: NaN, y: 5, z: 0 }, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  const mv = makeMove(0, 0, 1);
  const snap = { hasTarget: true, visible: true, hidden: false, pos: makeMove(0, 0, 10), lastSeenPos: makeMove(0, 0, 10), lastSeenAge: 0, muzzleClear: false, occluderBlock: -1, aimRayClipsWall: false };
  assert.equal(evaluateElevationPosture({ mode: 'fight' }, G, badActor, snap, mv, 10, 12, 1 / 60, false), false);
  assert.ok(Number.isFinite(mv.x) && Number.isFinite(mv.z));
  assert.equal(selectTacticalRetreatGoal({ mode: 'retreat' }, G, badActor, snap), false);
  assert.equal(checkLiveMuzzleWallClip(G, badActor, {}, badActor.weapon, 10, snap, false), false);
  assert.equal(segCalled, false);

  const infAimActor = makeActor({ slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, aimYaw: Infinity, aimPitch: Infinity, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  checkLiveMuzzleWallClip(G, infAimActor, { aimYaw: NaN, aimPitch: NaN }, infAimActor.weapon, 10, snap, false);
  assert.equal(segCalled, true);
});

test('R50-E1: botCoverDetectCombatPaintIntent excludes Section 5 long-range cancel in final 6.5s for Stringers, low-charge Chargers, activeLosDuel, and low ink', () => {
  const GFinal = { match: { time: 4.0 } };
  const stringer = makeActor({ slot: 0, team: 0, weapon: { id: 's3-stringer-normal', family: 'stringer', range: 20 }, weaponRunner: { charging: true, charge: 0.80 } });
  assert.equal(botCoverDetectCombatPaintIntent({ target: null, seeTimer: 0 }, GFinal, stringer, { fire: false }, true, -0.10, -0.10, 24, 20, 0.8), false, 'Stringer Section 5 cancel must not set _combatPaintIntent');

  const lowChargeCharger = makeActor({ slot: 0, team: 0, weapon: { id: 's3-charger-normal', family: 'charger', range: 20 }, weaponRunner: { charging: true, charge: 0.30 } });
  assert.equal(botCoverDetectCombatPaintIntent({ target: null, seeTimer: 0 }, GFinal, lowChargeCharger, { fire: false }, true, -0.10, -0.10, 24, 20, 0.8), false, 'Charger <0.45 charge Section 5 cancel must not set _combatPaintIntent');

  const fullCharger = makeActor({ slot: 0, team: 0, weapon: { id: 's3-charger-normal', family: 'charger', range: 20 }, weaponRunner: { charging: true, charge: 0.80 } });
  assert.equal(botCoverDetectCombatPaintIntent({ target: {}, seeTimer: 2.0 }, GFinal, fullCharger, { fire: false }, true, -0.10, -0.10, 23, 20, 0.8), false, 'activeLosDuel Section 5 cancel must not set _combatPaintIntent');
  assert.equal(botCoverDetectCombatPaintIntent({ target: null, seeTimer: 0 }, GFinal, fullCharger, { fire: false }, true, -0.10, -0.10, 24, 20, 0.10), false, 'low ink <=0.14 must not set _combatPaintIntent');
  assert.equal(botCoverDetectCombatPaintIntent({ target: null, seeTimer: 0 }, GFinal, fullCharger, { fire: false }, true, -0.10, -0.10, 24, 20, 0.8), true, 'genuine Charger buzzer-beater release must set _combatPaintIntent');
});

test('R51-A1 & R51-A2: botCoverDetectCombatPaintIntent resolves catalogRecord.family/kind and handles preFire=false buzzer-beater releases', () => {
  const GFinal = { match: { time: 4.0 } };
  const catalogCharger = makeActor({ slot: 0, team: 0, weapon: { id: 's3-charger-normal', kind: 'catalog', catalogRecord: { family: 'charger' }, range: 20 }, weaponRunner: { charging: true, charge: 0.70 } });
  assert.equal(botCoverDetectCombatPaintIntent({ target: null, seeTimer: 0 }, GFinal, catalogCharger, { fire: false }, true, -0.10, -0.10, 24, 20, 0.8), true, 'catalog Charger buzzer-beater release with preFire=true');
  assert.equal(botCoverDetectCombatPaintIntent({ target: null, seeTimer: 0 }, GFinal, catalogCharger, { fire: false }, false, -0.10, -0.10, 24, 20, 0.8), true, 'catalog Charger buzzer-beater release with preFire=false');

  const legacyCharger = makeActor({ slot: 0, team: 0, weapon: { id: 'charger', kind: 'charger', range: 20 }, weaponRunner: { charging: true, charge: 0.70 } });
  assert.equal(botCoverDetectCombatPaintIntent({ target: null, seeTimer: 0 }, GFinal, legacyCharger, { fire: false }, true, -0.10, -0.10, 24, 20, 0.8), true, 'legacy Charger kind=charger buzzer-beater release');

  const catalogSplatana = makeActor({ slot: 0, team: 0, weapon: { id: 's3-saber-normal', kind: 'catalog', catalogRecord: { family: 'splatana' }, range: 12 }, weaponRunner: { charging: true, charge: 0.20 } });
  assert.equal(botCoverDetectCombatPaintIntent({ target: null, seeTimer: 0 }, GFinal, catalogSplatana, { fire: false }, false, -0.14, -0.14, 18, 12, 0.8), true, 'catalog Splatana buzzer-beater release');
});

test('R51-B1: botCoverUpdatePerception target switch and botCoverTailFireGuard early returns clear stale _splatlingWallClipT and _chargeHoldWallT', () => {
  const actor = makeActor({ slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, weapon: { id: 's3-spinner-standard', family: 'splatling', range: 18 }, weaponRunner: { charging: false, streaming: true } });
  const G = { PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 }, level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] }, physics: { segment: (_a, _b, out) => { out.hit = false; return out; }, los: () => true } };
  const brain = {
    mode: 'fight', _splatlingWallClipT: 0.22, _chargeHoldWallT: 0.40,
    _perception: { hasTarget: false, visible: false, pos: null },
  };
  botCoverTailFireGuard(brain, G, actor, { fire: false, squid: false }, 10, 1 / 60);
  assert.equal(brain._splatlingWallClipT, 0);
  assert.equal(brain._chargeHoldWallT, 0);

  // Aim >40 deg away from target also clears wall-clip timers
  const brainAimAway = {
    mode: 'fight', aimYaw: Math.PI, aimPitch: 0, _splatlingWallClipT: 0.22, _chargeHoldWallT: 0.40,
    _perception: { hasTarget: true, visible: true, pos: makeMove(0, 0, 10) },
  };
  botCoverTailFireGuard(brainAimAway, G, actor, { fire: false, squid: false }, 10, 1 / 60);
  assert.equal(brainAimAway._splatlingWallClipT, 0);
  assert.equal(brainAimAway._chargeHoldWallT, 0);

  // Target switch in botCoverUpdatePerception clears both timers
  const enemyA = makeActor({ slot: 4, team: 1, pos: { x: 0, y: 0, z: 8 }, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  const enemyB = makeActor({ slot: 5, team: 1, pos: { x: 2, y: 0, z: 8 }, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  const brainSwitch = { target: enemyB, _coverTargetRef: enemyA, _splatlingWallClipT: 0.22, _chargeHoldWallT: 0.40, seeTimer: 2, hasLastSeen: true, lastSeenPos: makeMove(2, 0, 8) };
  botCoverUpdatePerception(brainSwitch, G, actor, 1 / 60);
  assert.equal(brainSwitch._splatlingWallClipT, 0, 'target switch must reset _splatlingWallClipT');
  assert.equal(brainSwitch._chargeHoldWallT, 0, 'target switch must reset _chargeHoldWallT');
});

test('R51-B2: updatePerceptionSnapshot with non-finite actor.pos does not call physics.segment or falsely set muzzleClear=true', () => {
  let segCalled = false;
  const actor = makeActor({ slot: 0, team: 0, pos: { x: NaN, y: 0, z: 0 }, yaw: Infinity, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  const enemy = makeActor({ slot: 4, team: 1, pos: { x: 0, y: 0, z: 8 }, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  const G = { PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 }, level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] }, physics: { segment: () => { segCalled = true; return null; }, los: () => false } };
  const brain = { target: enemy, hasLastSeen: true, lastSeenPos: makeMove(0, 0, 8), seeTimer: 2.0, lostTimer: 0.0 };
  const snap = botCoverUpdatePerception(brain, G, actor, 1 / 60);
  assert.equal(segCalled, false);
  assert.equal(snap.muzzleClear, false);
});

test('R51-B3: botCoverTailFireGuard guards non-finite actor.pos and Infinity aimYaw/aimPitch without mutating fire/squid', () => {
  const badActor = makeActor({ slot: 0, team: 0, pos: { x: NaN, y: 0, z: 0 }, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  const G = { PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 }, level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] }, physics: { segment: (_a, _b, out) => { out.hit = false; return out; } } };
  const it = { fire: true, squid: false, sub: false, jump: false };
  const brain = { mode: 'fight', _perception: { hasTarget: true, visible: false, pos: makeMove(0, 0, 8) } };
  botCoverTailFireGuard(brain, G, badActor, it, 8, 1 / 60);
  assert.equal(it.fire, true, 'non-finite actor.pos must return early without mutating it.fire');

  const awayActor = makeActor({ slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, aimYaw: Math.PI, weapon: { id: 'shooter', family: 'shooter', range: 12 } });
  const it2 = { fire: true, squid: false, sub: false, jump: false };
  const brainInf = { mode: 'fight', aimYaw: Infinity, aimPitch: Infinity, _perception: { hasTarget: true, visible: false, pos: makeMove(0, 0, 8) } };
  botCoverTailFireGuard(brainInf, G, awayActor, it2, 8, 1 / 60);
  assert.equal(it2.fire, true, 'Infinity brain.aimYaw must fall back to finite actor.aimYaw (Math.PI) and exit 40-deg cone');
});

test('R52-C1: Splatling release-tick in SHOOT does not transition to HIDE, and active wr.streaming in HIDE exits immediately without cancelling stream', () => {
  const weapon = { id: 's3-spinner-downpour', family: 'splatling', range: 24 };
  const profile = deriveCombatBallistics(weapon);
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [{ x: 0, y: 0, z: 3, w: 3, h: 3, d: 1 }], queryBlocks: () => [] },
    physics: { los: () => true, bodyFits: () => true },
  };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: makeMove(0, 0, 12), lastSeenPos: makeMove(0, 0, 12), lastSeenAge: 0, muzzleClear: true, occluderBlock: -1, aimRayClipsWall: false };

  // 1) Release-tick (charging=true, it.fire=false) in SHOOT with stateT >= burstWindow must NOT duck into HIDE
  const actorRel = makeActor({ slot: 0, team: 0, groundTeam: 1, hp: 100, ink: 20, pos: { x: 0, y: 0, z: 0 }, weapon, weaponRunner: { charging: true, streaming: false, charge: 0.9 } });
  const brainShoot = { mode: 'fight', _coverState: { state: 'SHOOT', stateT: 1.0, burstWindow: 0.95, hasHide: true, hideX: -1, hideZ: 0, occluderBlock: 0 } };
  evaluateCoverPeek(brainShoot, G, actorRel, 1 / 60, makeMove(0, 0, 0), { fire: false, squid: false }, snap, profile, false);
  assert.equal(brainShoot._coverState.state, 'SHOOT', 'Splatling charge-release tick must stay in SHOOT rather than ducking to HIDE');

  // 2) Active wr.streaming already in HIDE exits cleanly to OPEN without setting it.fire=true or it.squid=true
  const actorStream = makeActor({ slot: 0, team: 0, groundTeam: 1, hp: 100, ink: 20, pos: { x: 0, y: 0, z: 0 }, weapon, weaponRunner: { charging: false, streaming: true, charge: 0 } });
  const brainHide = { mode: 'fight', _coverState: { state: 'HIDE', stateT: 0.02, hasHide: true, hideX: -1, hideZ: 0, occluderBlock: 0 } };
  const itStream = { fire: false, squid: false };
  evaluateCoverPeek(brainHide, G, actorStream, 1 / 60, makeMove(0, 0, 0), itStream, snap, profile, false);
  assert.equal(brainHide._coverState.state, 'OPEN', 'active streaming Splatling in HIDE must exit to OPEN');
  assert.equal(itStream.fire, false, 'must not force mid-stream recharge abort');
  assert.equal(itStream.squid, false, 'must not squid-cancel active stream');
});

test('R52-D1: botCoverTailFireGuard resets stale _chargeHoldWallT on non-charging Stringer early return', () => {
  const actor = makeActor({ slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, weapon: { id: 's3-stringer-normal', family: 'stringer', range: 16 }, weaponRunner: { charging: false, streaming: false, charge: 0 } });
  const G = { PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 }, level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] }, physics: { segment: (_a, _b, out) => { out.hit = false; return out; } } };
  const brain = { mode: 'ranked', _chargeHoldWallT: 0.40, _perception: { hasTarget: true, visible: true, pos: makeMove(0, 0, 10) } };
  botCoverTailFireGuard(brain, G, actor, { fire: true, squid: false }, 10, 1 / 60);
  assert.equal(brain._chargeHoldWallT, 0, 'non-charging Stringer early return must clear stale _chargeHoldWallT');
});

test('R53-B1: SHOOT does not oscillate into HIDE while chargeProtected, and HIDE -> PEEK_OUT does not suppress charge release over open LOS', () => {
  const weapon = { id: 's3-charger-liter', family: 'charger', range: 26, inkPerShot: 25 };
  const profile = deriveCombatBallistics(weapon);
  const blk = {
    id: 0, solid: true,
    center: { x: 0, y: 1, z: 3 }, half: { x: 1.5, y: 1, z: 0.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
    aabbMin: { x: -1.5, y: 0, z: 2.5 }, aabbMax: { x: 1.5, y: 2, z: 3.5 },
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [blk], queryBlocks: () => [0] },
    physics: { los: () => true, bodyFits: () => true },
  };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: makeMove(0, 0, 14), lastSeenPos: makeMove(0, 0, 14), lastSeenAge: 0, muzzleClear: true, occluderBlock: 0, aimRayClipsWall: false };

  // 1) Charging Charger in SHOOT with low ink (< 22%) stays in SHOOT instead of oscillating SHOOT -> HIDE -> PEEK_OUT
  const actor = makeActor({ slot: 0, team: 0, groundTeam: 1, hp: 100, ink: 18, pos: { x: 2.2, y: 0, z: 2 }, weapon, weaponRunner: { charging: true, streaming: false, charge: 0.90 } });
  const brain = { mode: 'fight', _coverState: { state: 'SHOOT', stateT: 0.70, burstWindow: 0.55, hasHide: true, hideX: 0, hideZ: 1.8, hasPeek: true, peekX: 2.2, peekZ: 2.0, occluderBlock: 0 } };
  const it = { fire: true, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeMove(0, 0, 0), it, snap, profile, false);
  assert.equal(brain._coverState.state, 'SHOOT', 'charging Charger in SHOOT must not duck to HIDE');

  // 2) HIDE -> PEEK_OUT with open LOS (muzzleClear && !aimClips) and intentional release (it.fire=false) preserves it.fire=false
  const brainHide = { mode: 'fight', _coverState: { state: 'HIDE', stateT: 0.10, hasHide: true, hideX: 0, hideZ: 1.8, hasPeek: true, peekX: 2.2, peekZ: 2.0, occluderBlock: 0 } };
  const itRel = { fire: false, squid: false };
  evaluateCoverPeek(brainHide, G, actor, 1 / 60, makeMove(0, 0, 0), itRel, snap, profile, false);
  assert.equal(brainHide._coverState.state, 'PEEK_OUT');
  assert.equal(itRel.fire, false, 'HIDE -> PEEK_OUT must not overwrite intentional charge release over open LOS');
});

test('R53-B2: OPEN wantRecoveryHide does not suppress charge release over visible unblocked LOS', () => {
  const blk = {
    id: 0, solid: true,
    center: { x: 0, y: 1, z: 3 }, half: { x: 1.5, y: 1, z: 0.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
    aabbMin: { x: -1.5, y: 0, z: 2.5 }, aabbMax: { x: 1.5, y: 2, z: 3.5 },
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [blk], queryBlocks: () => [0] },
    physics: { los: (_a, _b) => false, bodyFits: () => true },
  };
  const weapon = { id: 's3-spinner-hydra', family: 'splatling', range: 24, inkPerShot: 35 };
  const profile = deriveCombatBallistics(weapon);
  const actor = makeActor({ slot: 0, team: 0, groundTeam: 1, hp: 100, ink: 10, pos: { x: 0, y: 0, z: 0 }, weapon, weaponRunner: { charging: true, streaming: false, charge: 1.0 } });
  const brain = { mode: 'fight', _coverState: { state: 'OPEN', stateT: 0.2, edgeSide: 1, occluderBlock: -1 } };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: makeMove(0, 0, 12), lastSeenPos: makeMove(0, 0, 12), lastSeenAge: 0, muzzleClear: true, occluderBlock: -1, aimRayClipsWall: false };
  const it = { fire: false, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeMove(0, 0, 0), it, snap, profile, false);
  assert.equal(brain._coverState.state, 'OPEN', 'releasing full Splatling charge over open LOS must not duck into HIDE');
  assert.equal(it.fire, false, 'release edge must not be overwritten to true');
});

test('R53-B3: evaluateCoverPeek, computeOccluderPeekEdges, and scoreCoverSpot guard non-finite actor.pos and threatPos', () => {
  const blk = {
    id: 0, solid: true,
    center: { x: 0, y: 1, z: 3 }, half: { x: 1.5, y: 1, z: 0.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
    aabbMin: { x: -1.5, y: 0, z: 2.5 }, aabbMax: { x: 1.5, y: 2, z: 3.5 },
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [blk], queryBlocks: () => [0] },
    physics: { los: () => true, bodyFits: () => true },
  };
  const badActor = makeActor({ slot: 0, team: 0, pos: { x: NaN, y: 0, z: 0 }, weapon: { id: 'shooter', family: 'shooter', range: 14 } });
  const move = makeMove(1, 0, 0);
  const brain = { mode: 'fight', _coverState: { state: 'HIDE', stateT: 0.1, hasHide: true, hideX: 0, hideZ: 1 } };
  const snap = { hasTarget: true, visible: true, pos: makeMove(0, 0, 10), lastSeenPos: makeMove(0, 0, 10), muzzleClear: true };
  evaluateCoverPeek(brain, G, badActor, 1 / 60, move, { fire: true, squid: false }, snap, null, false);
  assert.equal(brain._coverState.state, 'OPEN');
  assert.ok(Number.isFinite(move.x) && Number.isFinite(move.z), 'move must not be poisoned with NaN');

  const outL = { valid: true, x: 0, y: 0, z: 0 };
  const outR = { valid: true, x: 0, y: 0, z: 0 };
  assert.equal(computeOccluderPeekEdges(G, badActor, { x: 0, y: 0, z: 10 }, 0, outL, outR), false);
  assert.equal(outL.valid, false);
  assert.equal(outR.valid, false);
  assert.equal(scoreCoverSpot(G, badActor, { x: 0, y: 0, z: 10 }, 1, 0, 1, false), -Infinity);
  assert.equal(scoreCoverSpot(G, makeActor({ pos: { x: 0, y: 0, z: 0 } }), { x: NaN, y: 0, z: 10 }, 1, 0, 1, false), -Infinity);
});

test('R53-C1: resetPerceptionSnapshot and target switch clear lastSeenPos/Vel/Form and terrain ignores unsighted _hasSeenPos=false', () => {
  const actor = makeActor({ slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, yaw: 0, weapon: { id: 'shooter', family: 'shooter', range: 14 } });
  const enemyA = makeActor({ slot: 4, team: 1, pos: { x: 18, y: 2, z: -12 }, vel: { x: 2, y: 0, z: 1 }, form: 'squid' });
  const enemyB = makeActor({ slot: 5, team: 1, pos: { x: -10, y: 0, z: 10 } });
  let losCalls = 0;
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] },
    physics: { segment: (_a, _b, out) => { out.hit = false; return out; }, los: () => { losCalls++; return true; } },
  };
  const brain = { target: enemyA, hasLastSeen: true, seeTimer: 2.0 };
  updatePerceptionSnapshot(brain, G, actor, 1 / 60);
  assert.equal(brain._perception._hasSeenPos, true);
  assert.equal(brain._perception.lastSeenPos.x, 18);

  resetPerceptionSnapshot(brain);
  assert.equal(brain._perception._hasSeenPos, false);
  assert.equal(brain._perception.lastSeenPos.x, 0);
  assert.equal(brain._perception.lastSeenVel.x, 0);
  assert.equal(brain._perception.lastSeenForm, 'human');

  // Switch to unsighted target B: selectTacticalRetreatGoal must not fire LOS checks against phantom origin/stale lastSeenPos
  brain.target = enemyB;
  brain.hasLastSeen = false;
  brain.seeTimer = 0;
  const snapB = updatePerceptionSnapshot(brain, G, actor, 1 / 60);
  assert.equal(snapB._hasSeenPos, false);
  losCalls = 0;
  selectTacticalRetreatGoal(brain, G, actor, snapB, makeMove());
  assert.equal(losCalls, 0, 'unsighted target (_hasSeenPos=false) must not run LOS checks against stale/origin lastSeenPos');
});

test('R53-C2: evaluateElevationPosture decays _terrainHoldReleaseCd and _terrainStrafeFlipCd on Tower-rider and early returns', () => {
  const actor = makeActor({ slot: 0, team: 0, pos: { x: 0, y: 4, z: 0 } });
  const G = { level: { groundHeight: () => 4 } };
  const brain = { mode: 'fight', _coverTick: 10, _terrainHoldReleaseCd: 1.0, _terrainStrafeFlipCd: 0.25 };
  const snap = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 10 } };
  evaluateElevationPosture(brain, G, actor, snap, makeMove(0, 0, 1), 10, 15, 0.1, true);
  assert.ok(brain._terrainHoldReleaseCd < 0.95, 'Tower-rider early return must decay _terrainHoldReleaseCd');
  assert.ok(brain._terrainStrafeFlipCd < 0.20, 'Tower-rider early return must decay _terrainStrafeFlipCd');

  brain._coverTick = 11;
  evaluateElevationPosture(brain, G, actor, { hasTarget: false }, makeMove(0, 0, 1), 10, 15, 0.1, false);
  assert.ok(brain._terrainHoldReleaseCd < 0.85, '!hasTarget early return must decay _terrainHoldReleaseCd');
  assert.ok(brain._terrainStrafeFlipCd < 0.10, '!hasTarget early return must decay _terrainStrafeFlipCd');
});

test('R53-C3: isHighGroundMoveDrop and evaluateElevationPosture guard non-finite actor.vel and actor.pos without passing NaN to groundHeight', () => {
  let sawNaN = false;
  const G = {
    level: {
      groundHeight(x, z) {
        if (!Number.isFinite(x) || !Number.isFinite(z)) sawNaN = true;
        return 5;
      },
    },
  };
  const nanPosActor = makeActor({ pos: { x: NaN, y: 5, z: 0 }, grounded: true });
  assert.equal(isHighGroundMoveDrop(G, nanPosActor, 5, 0, 1), false);
  assert.equal(sawNaN, false);

  const nanVelActor = makeActor({ pos: { x: 0, y: 5, z: 0 }, vel: { x: NaN, y: 0, z: 0 }, grounded: true });
  assert.equal(isHighGroundMoveDrop(G, nanVelActor, 5, 0, 1), false);
  assert.equal(sawNaN, false);

  const brain = { mode: 'fight', _coverTick: 1 };
  const move = makeMove(0, 0, 1);
  const snap = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 10 } };
  const held = evaluateElevationPosture(brain, G, nanVelActor, snap, move, 10, 15, 1 / 60, false);
  assert.equal(held, true);
  assert.equal(sawNaN, false, 'evaluateElevationPosture must not pass NaN to groundHeight when actor.vel is non-finite');
  assert.ok(move.lengthSq() > 0.5, 'high-ground movement must not be zeroed out on flat perch when actor.vel is NaN');
});

test('R53-D1: null savedRankedPath with active _rankedPathRetry restores null path and repath cooldown instead of repathing at 60Hz', () => {
  let pathToCalls = 0;
  function FakeBrain(actor) {
    this.a = actor;
    this.mode = 'paint';
    this.path = null;
    this.pi = 0;
    this.goal = null;
    this.repath = 0;
    this.jumpCd = 0;
    this.bombCd = 0;
    this.noProg = 0;
    this.bestD = Infinity;
  }
  FakeBrain.prototype._pathTo = function () {
    pathToCalls++;
    this.path = null;
    return false;
  };
  FakeBrain.prototype._steer = function () { return makeMove(0, 0, 0); };
  FakeBrain.prototype._tail = function () {};
  FakeBrain.prototype.update = function () {
    // Simulate native _pickPaintGoal assigning a fresh paint path when this.path is null
    if (!this.path) this.path = [{ x: 1, y: 0, z: 1 }];
    this._tail(1 / 60, makeMove(0, 0, 1), 0, 0, false, false);
  };
  const actor = makeActor({ slot: 0, team: 0, alive: true, pos: { x: 0, y: 0, z: 0 }, intent: { move: makeMove(), fire: false, squid: false, jump: false } });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [] },
    nav: { nodes: [] },
    match: {
      ranked: {
        mode: 'zones',
        frame: { actors: [{ id: 't0_0', team: 0, slot: 0, pos: actor.pos }], inputs: {} },
        rule: { botGoal: () => ({ action: 'paint', pos: { x: 10, y: 0, z: 10 } }) },
      },
    },
  };
  installRankedBots({ BotBrain: FakeBrain, G, PLAYER: G.PLAYER });
  const brain = new FakeBrain(actor);
  brain.update(1 / 60);
  const callsAfterTick1 = pathToCalls;
  assert.ok(callsAfterTick1 >= 1, 'tick 1 attempts ranked pathing');
  assert.equal(brain._rankedPathRef, null);
  assert.ok(brain._rankedPathRetry > 0.3, 'failed path sets 0.35s retry cooldown');

  // Tick 2: native update assigns paint path, but rankedUpdate must restore null path & cooldown so _pathTo is NOT retried
  brain.update(1 / 60);
  assert.equal(pathToCalls, callsAfterTick1, 'tick 2 must respect _rankedPathRetry instead of repathing at 60Hz');
});

test('R53-D2: !steered fallback in rankedUpdate restores post-update steering/progress and path state before oldTail', () => {
  let tailObserved = null;
  function FakeBrain(actor) {
    this.a = actor;
    this.mode = 'paint';
    this.path = [{ x: 9, y: 0, z: 9 }];
    this.pi = 2;
    this.goal = { x: 9, y: 0, z: 9 };
    this.repath = 0.5;
    this.noProg = 0.1;
    this.bestD = 5.0;
    this._trueStuckT = 0.05;
    this.jumpCd = 0;
    this.bombCd = 0;
  }
  FakeBrain.prototype._tail = function () {
    tailObserved = { noProg: this.noProg, bestD: this.bestD, trueStuckT: this._trueStuckT, path: this.path, pi: this.pi };
  };
  const nativePath = [{ x: 1, y: 0, z: 1 }, { x: 2, y: 0, z: 2 }];
  FakeBrain.prototype.update = function () {
    this.noProg = 0.25;
    this.bestD = 4.2;
    this._trueStuckT = 0.18;
    this.path = nativePath;
    this.pi = 1;
    this._tail(1 / 60, makeMove(0, 0, 1), 0, 0, false, false);
  };
  const actor = makeActor({ slot: 0, team: 0, alive: true, pos: { x: 0, y: 0, z: 0 }, intent: { move: makeMove(), fire: false, squid: false, jump: false } });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [] },
    nav: { nodes: [] },
    match: {
      ranked: {
        mode: 'zones',
        frame: { actors: [{ id: 't0_0', team: 0, slot: 0, pos: actor.pos }], inputs: {} },
        // Missing/non-finite goal.pos causes steerRanked to return false (!steered fallback)
        rule: { botGoal: () => ({ action: 'paint', pos: { x: NaN, y: 0, z: 0 } }) },
      },
    },
  };
  installRankedBots({ BotBrain: FakeBrain, G, PLAYER: G.PLAYER });
  const brain = new FakeBrain(actor);
  brain._rankedPathRef = brain.path;
  brain.update(1 / 60);
  assert.ok(tailObserved, 'oldTail must run on !steered fallback');
  assert.equal(tailObserved.noProg, 0.25, 'fallback must restore post-update noProg');
  assert.equal(tailObserved.bestD, 4.2, 'fallback must restore post-update bestD');
  assert.equal(tailObserved.trueStuckT, 0.18, 'fallback must restore post-update _trueStuckT');
  assert.equal(tailObserved.path, nativePath, 'fallback must restore post-update native path');
  assert.equal(tailObserved.pi, 1, 'fallback must restore post-update pi');
});

test('R54-A1: OPEN wantRecoveryHide on !snap.visible does not enter HIDE when readyChargeNoHide or releasingProtectedCharge is true', () => {
  const blk = {
    id: 0, solid: true,
    center: { x: 0, y: 1, z: 3 }, half: { x: 1.5, y: 1, z: 0.5 },
    axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
    aabbMin: { x: -1.5, y: 0, z: 2.5 }, aabbMax: { x: 1.5, y: 2, z: 3.5 },
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [blk], queryBlocks: () => [0] },
    physics: { los: () => false, bodyFits: () => true },
  };
  const weapon = { id: 's3-charger-normal', family: 'charger', range: 22, inkPerShot: 18 };
  const profile = deriveCombatBallistics(weapon);
  const actor = makeActor({ slot: 0, team: 0, groundTeam: 1, hp: 50, ink: 20, pos: { x: 0, y: 0, z: 0 }, weapon, weaponRunner: { charging: true, streaming: false, charge: 0.90 } });
  const brain = { mode: 'fight', _coverState: { state: 'OPEN', stateT: 0.2, edgeSide: 1, occluderBlock: -1 } };
  const snap = { hasTarget: true, visible: false, hidden: true, pos: makeMove(0, 0, 12), lastSeenPos: makeMove(0, 0, 12), lastSeenAge: 0.2, muzzleClear: true, occluderBlock: -1, aimRayClipsWall: false };
  const it = { fire: true, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeMove(0, 0, 0), it, snap, profile, false);
  assert.equal(brain._coverState.state, 'OPEN', 'ready charge on !snap.visible must not enter HIDE only to kick out on next tick');
});

test('R54-B1: isTargetStrictlyHidden fails closed (true) when brain.seeTimer is NaN', () => {
  const enemy = makeActor({ slot: 4, team: 1, pos: { x: 10, y: 0, z: 10 } });
  const brain = { target: enemy, hasLastSeen: true, seeTimer: NaN, lastSeenPos: makeMove(1, 0, 1) };
  assert.equal(isTargetStrictlyHidden(brain), true, 'NaN seeTimer with hasLastSeen=true must fail closed as strictly hidden');
  const tracked = botCoverTrackedTarget(brain, enemy);
  assert.notEqual(tracked, enemy, 'botCoverTrackedTarget must not leak raw live enemy when seeTimer is NaN');
});

test('R54-B2: evaluateElevationPosture low-ground branch ignores stale lastSeenPos when _hasSeenPos=false', () => {
  const probes = [];
  const G = {
    level: { groundHeight: () => 0 },
    physics: {
      los(a, b) {
        probes.push({ bx: b.x, by: b.y, bz: b.z });
        return true;
      },
    },
  };
  const actor = makeActor({ slot: 0, team: 0, hp: 50, pos: { x: 10, y: 0, z: 10 }, grounded: true });
  const brain = { mode: 'fight', _coverTick: 5 };
  const snap = { hasTarget: true, visible: true, pos: { x: 15, y: 4, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 0 }, _hasSeenPos: false };
  evaluateElevationPosture(brain, G, actor, snap, makeMove(1, 0, 0), 5, 14, 1 / 60, false);
  assert.ok(probes.length > 0, 'low-ground evasion should run LOS probes');
  assert.ok(probes.every((p) => p.bx === 15 && p.bz === 10), 'low-ground LOS probes must target snap.pos (15,10) rather than phantom (0,0) lastSeenPos');
});

test('R55-C1: applyAntiJitterDamping and evaluateCoverBombTactic ignore phantom (0,0,0) lastSeenPos when _hasSeenPos=false', () => {
  const actor = makeActor({ slot: 0, team: 0, hp: 100, ink: 100, pos: { x: 8, y: 0, z: 0 }, weapon: { id: 'shooter', family: 'shooter', range: 14, sub: 'splat_bomb' } });
  const enemy = makeActor({ slot: 4, team: 1, pos: { x: 20, y: 0, z: 0 } });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] },
    physics: { segment: (_a, _b, out) => { out.hit = false; return out; }, los: () => true },
  };
  const brain = { mode: 'fight', target: enemy, hasLastSeen: true, seeTimer: 0.5, lastSeenPos: { x: NaN, y: 0, z: 0 }, bombCd: 0 };
  const snap = updatePerceptionSnapshot(brain, G, actor, 0.25, actor.weapon);
  assert.equal(snap._hasSeenPos, false);
  assert.equal(snap.pos, null);

  applyAntiJitterDamping(brain, 1 / 60, makeMove(0, 0, 1), snap, actor);
  assert.equal(brain._jitterState?.latSign ?? 0, 0, 'applyAntiJitterDamping must not compute threat axis toward phantom (0,0,0)');

  const it = { fire: false, squid: false, sub: false };
  const bombRes = evaluateCoverBombTactic(brain, G, actor, snap, it, 1 / 60);
  assert.equal(bombRes, null, 'evaluateCoverBombTactic must return null when _hasSeenPos=false');
  assert.equal(it.sub, false);
});

test('R55-D1: buildTrackedGhost fails closed on seeTimer=Infinity without reading live target.pos', () => {
  let reads = 0;
  const enemy = {
    get pos() { reads++; return { x: 10, y: 0, z: 10 }; },
    get vel() { reads++; return { x: 1, y: 0, z: 0 }; },
    get form() { reads++; return 'squid'; },
  };
  const brain = { target: enemy, hasLastSeen: false, seeTimer: Infinity };
  const ghost = buildTrackedGhost(brain);
  assert.equal(reads, 0, 'buildTrackedGhost must not read live target properties when seeTimer is Infinity');
  assert.equal(ghost.pos.x, 0);
});

test('R55-D2: updatePerceptionSnapshot clears _hasSeenPos and lastSeenPos when hasLastSeen becomes false on same target, and adopts new lastSeenPos later', () => {
  const actor = makeActor({ slot: 0, team: 0, pos: { x: 0, y: 0, z: 0 }, weapon: { id: 'shooter', family: 'shooter', range: 14 } });
  const enemy = makeActor({ slot: 4, team: 1, pos: { x: 18, y: 0, z: 12 }, vel: { x: 1, y: 0, z: 2 }, form: 'squid' });
  const G = {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
    level: { groundHeight: () => 0, blocks: [], queryBlocks: () => [] },
    physics: { segment: (_a, _b, out) => { out.hit = false; return out; }, los: () => true },
  };
  const brain = { target: enemy, hasLastSeen: true, seeTimer: 2.0 };
  const snap1 = updatePerceptionSnapshot(brain, G, actor, 1 / 60);
  assert.equal(snap1._hasSeenPos, true);
  assert.equal(snap1.lastSeenPos.x, 18);

  // Tick 2: clear hasLastSeen on same target
  brain.hasLastSeen = false;
  brain.seeTimer = 0;
  const snap2 = updatePerceptionSnapshot(brain, G, actor, 1 / 60);
  assert.equal(snap2._hasSeenPos, false);
  assert.equal(snap2.pos, null);
  assert.equal(snap2.lastSeenPos.x, 0);
  assert.equal(snap2.lastSeenForm, 'human');

  // Tick 3: new lastSeenPos while !visible must be adopted cleanly
  brain.hasLastSeen = true;
  brain.lastSeenPos = { x: 2, y: 0, z: 4 };
  const snap3 = updatePerceptionSnapshot(brain, G, actor, 1 / 60);
  assert.equal(snap3._hasSeenPos, true);
  assert.equal(snap3.lastSeenPos.x, 2);
  assert.equal(snap3.lastSeenPos.z, 4);
  assert.equal(snap3.pos?.x, 2);
});

// ---- PR #2095 (gemini-cover-combat) Round 4 regressions (merged union) ----
function makeVec(x = 0, y = 0, z = 0) {
  return {
    x,
    y,
    z,
    set(nx, ny, nz) {
      this.x = nx;
      this.y = ny;
      this.z = nz;
      return this;
    },
  };
}

test('R4-1: botCoverPostCombat preserves real Brella canopy schema, close visible melee, and does not pollute snap.muzzleClear', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      segment: (_a, _b, out) => {
        out.hit = true;
        out.dist = 1.5;
        out.normal.set(0, 0, -1);
        out.point.set(0, 1, 1.5);
        out.block = 2;
        return out;
      },
      los: () => false,
    },
    level: { groundHeight: () => 0 },
  };
  const snap = {
    hasTarget: true,
    visible: false,
    hidden: true,
    muzzleClear: true,
    occluderBlock: -1,
    pos: { x: 0, y: 0, z: 8 },
    lastSeenPos: { x: 0, y: 0, z: 8 },
    lastSeenAge: 0.3,
  };
  const brain = { mode: 'fight', _perception: snap, _coverTick: 1, aimYaw: 0, aimPitch: 0 };
  const brellaActor = {
    alive: true,
    grounded: true,
    hp: 100,
    ink: 80,
    pos: makeVec(0, 0, 0),
    weapon: { id: 's3-shelter-normal', family: 'brella', range: 11 },
    weaponRunner: { catalogState: { canopy: { open: true, launched: false } } },
  };
  const it = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(brain, G, brellaActor, 1 / 60, makeVec(0, 0, 0), it, 0, 0, 8, 11, true);
  assert.equal(snap.muzzleClear, true, 'must never overwrite snap.muzzleClear');
  assert.equal(it.fire, true, 'open unlaunched Brella canopy must not have fire suppressed');

  // Launched canopy is no longer shielding the actor and must be guarded normally
  const brellaLaunched = {
    ...brellaActor,
    weaponRunner: { catalogState: { canopy: { open: true, launched: true } } },
  };
  const itLaunched = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat({ mode: 'fight', _perception: { ...snap }, _coverTick: 2, aimYaw: 0, aimPitch: 0 }, G, brellaLaunched, 1 / 60, makeVec(0, 0, 0), itLaunched, 0, 0, 8, 11, true);
  assert.equal(itLaunched.fire, false, 'launched Brella canopy must not bypass direct-fire wall guard');

  // Close visible roller melee is allowed; hidden roller behind wall is blocked
  const rollerActor = {
    alive: true,
    grounded: true,
    hp: 100,
    ink: 80,
    pos: makeVec(0, 0, 0),
    weapon: { id: 'roller', family: 'roller', range: 6 },
    weaponRunner: {},
  };
  const itVisMelee = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(
    { mode: 'fight', _perception: { hasTarget: true, visible: true, hidden: false, muzzleClear: false, occluderBlock: 2, pos: { x: 0, y: 0, z: 4 }, lastSeenAge: 0 }, _coverTick: 3, aimYaw: 0, aimPitch: 0 },
    G, rollerActor, 1 / 60, makeVec(0, 0, 0), itVisMelee, 0, 0, 4, 6, true,
  );
  assert.equal(itVisMelee.fire, true, 'close visible roller melee must remain allowed');

  const itHidMelee = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(
    { mode: 'fight', _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 2, pos: { x: 0, y: 0, z: 4 }, lastSeenPos: { x: 0, y: 0, z: 4 }, lastSeenAge: 0.4 }, _coverTick: 4, aimYaw: 0, aimPitch: 0 },
    G, rollerActor, 1 / 60, makeVec(0, 0, 0), itHidMelee, 0, 0, 4, 6, true,
  );
  assert.equal(itHidMelee.fire, false, 'hidden roller behind solid wall must be suppressed');
});

test('R4-2: botCoverTailFireGuard preserves downward out-of-range paint and steep enemy-ink foot clearing while blocking shallow wall slams', () => {
  const wallPhysics = {
    segment: (_a, _b, out) => {
      out.hit = true;
      out.dist = 1.5;
      out.normal.set(0, 0, -1);
      out.point.set(0, 1, 1.5);
      out.block = 3;
      return out;
    },
  };
  const G = { physics: wallPhysics };
  const snap = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 20 } };
  const actor = {
    alive: true,
    groundTeam: 1,
    pos: makeVec(0, 0, 0),
    weapon: { id: 'shooter', family: 'shooter', range: 12 },
    weaponRunner: {},
  };

  // Out-of-range downward pathing paint (dist=20 > 12*1.12, aimPitch=-0.20)
  const brainPaint = { mode: 'ranked', _perception: snap, aimYaw: 0, aimPitch: -0.2 };
  const itPaint = { fire: true, squid: false };
  botCoverTailFireGuard(brainPaint, G, actor, itPaint, 6, 1 / 60);
  assert.equal(itPaint.fire, true, 'out-of-range downward pathing paint must not be suppressed');

  // Emergency steep enemy-ink foot clearing (groundTeam=2, aimPitch=-0.60)
  const actorEnemyInk = { ...actor, groundTeam: 2 };
  const snapClose = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 8 } };
  const brainFoot = { mode: 'fight', _perception: snapClose, aimYaw: 0, aimPitch: -0.60 };
  const itFoot = { fire: true, squid: false };
  botCoverTailFireGuard(brainFoot, G, actorEnemyInk, itFoot, 8, 1 / 60);
  assert.equal(itFoot.fire, true, 'steep downward enemy-ink foot clearing must not be suppressed');

  // Shallow downward shot on enemy ink (e.g. high-ground perch clip at -0.30) must STILL be blocked
  const brainShallow = { mode: 'fight', _perception: snapClose, aimYaw: 0, aimPitch: -0.30 };
  const itShallow = { fire: true, squid: false };
  botCoverTailFireGuard(brainShallow, G, actorEnemyInk, itShallow, 8, 1 / 60);
  assert.equal(itShallow.fire, false, 'shallow downward wall clip on enemy ink must remain blocked');

  // Direct combat wall slam still blocked
  const brainSlam = { mode: 'fight', _perception: snapClose, aimYaw: 0, aimPitch: 0 };
  const itSlam = { fire: true, squid: false };
  botCoverTailFireGuard(brainSlam, G, actor, itSlam, 8, 1 / 60);
  assert.equal(itSlam.fire, false, 'direct combat wall slam must remain blocked');
});

test('R4-3: Ranked active objective push (including throw) releases frontline high-ground hold (< 15m) while keeping long-range anchor (>= 15m)', () => {
  const G = { level: { groundHeight: () => 4.0 }, physics: { los: () => true } };
  const snap = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 10 } };
  const actor = { alive: true, grounded: true, hp: 100, hpMax: 100, pos: makeVec(0, 4, 0), vel: makeVec(0, 0, 0) };

  const brainFront = { strafe: 1 };
  const heldFront = evaluateElevationPosture(brainFront, G, actor, snap, makeVec(0, 0, 1), 10, 12.9, 1 / 60, false, true, 'paint');
  assert.equal(heldFront, false, 'frontline weapon (<15m) must not be clamped to high ground during Ranked paint push');

  const brainThrow = { strafe: 1 };
  const heldThrow = evaluateElevationPosture(brainThrow, G, actor, snap, makeVec(0, 0, 1), 10, 12.9, 1 / 60, false, true, 'throw');
  assert.equal(heldThrow, false, 'frontline weapon (<15m) must not be clamped to high ground during Clam Blitz throw');

  const brainAnchor = { strafe: 1 };
  const heldAnchor = evaluateElevationPosture(brainAnchor, G, actor, snap, makeVec(0, 0, 1), 10, 18.0, 1 / 60, false, true, 'paint');
  assert.equal(heldAnchor, true, 'long-range anchor (>=15m) should retain high-ground hold');
});

test('R4-4: selectTacticalRetreatGoal penalizes enemy ink and prefers own inked cover', () => {
  const G = {
    level: { groundHeight: () => 0 },
    physics: { los: () => false },
    paint: {
      regionStats(x, _y, _z, _r, _team, out) {
        out.n = 10;
        if (x > 0) {
          out.own = 0.9;
          out.enemy = 0.0;
        } else {
          out.own = 0.0;
          out.enemy = 0.9;
        }
        return out;
      },
    },
  };
  const brain = { strafe: 1 };
  const actor = { team: 0, yaw: 0, pos: makeVec(0, 0, 0) };
  const snap = { hasTarget: true, lastSeenPos: { x: 0, y: 0, z: 10 } };
  const out = makeVec(0, 0, 0);
  const ok = selectTacticalRetreatGoal(brain, G, actor, snap, out);
  assert.equal(ok, true);
  assert.ok(out.x > 0, `retreat should prefer own-inked side (x>0), got x=${out.x}`);
});

test('R4-5: botCoverRankedDuelParams excludes paint/collect from holdDuelLock, and botCoverResetSteerState clears stale cover state', () => {
  const brain = {
    _coverState: { state: 'HIDE', holdDuelLock: true, lockT: 0.5 },
    _terrainHoldHighGround: true,
    _perception: { hasTarget: true, visible: false, muzzleClear: false, pos: { x: 0, y: 0, z: 10 } },
  };
  const actor = { weapon: { id: 'shooter', family: 'shooter', range: 12 } };
  const paintRes = botCoverRankedDuelParams(brain, 12, 'paint', actor, 10);
  assert.equal(paintRes.holdDuelLock, false, 'paint action must not be held by holdDuelLock');
  const collectRes = botCoverRankedDuelParams(brain, 16, 'collect', actor, 10);
  assert.equal(collectRes.holdDuelLock, false, 'collect action must not be held by holdDuelLock');
  const defendRes = botCoverRankedDuelParams(brain, 12, 'defend', actor, 10);
  assert.equal(defendRes.holdDuelLock, true, 'defend action may still use bounded holdDuelLock');

  botCoverResetSteerState(brain);
  assert.equal(brain._terrainHoldHighGround, false);
  assert.equal(brain._coverState.state, 'OPEN');
  assert.equal(brain._coverState.holdDuelLock, false);
});

test('R4-6: applyAntiJitterDamping bypasses CQC (< 3.5m) and resets stale latSign on exit', () => {
  const brain = {};
  const actor = { pos: makeVec(0, 0, 0) };
  // Establish latSign = +1 at 6m
  const snapMid = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 6.0 } };
  applyAntiJitterDamping(brain, 1 / 60, makeVec(-1, 0, 0), snapMid, actor, false);
  assert.notEqual(brain._jitterState.latSign, 0);

  // Enter CQC (< 3.5m): must bypass AND clear latSign to 0
  const snapClose = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 2.5 } };
  const mv = makeVec(1, 0, 0);
  const dampedCqc = applyAntiJitterDamping(brain, 1 / 60, mv, snapClose, actor, false);
  assert.equal(dampedCqc, false, 'CQC (< 3.5m) lateral reversal must not be locked');
  assert.equal(brain._jitterState.latSign, 0, 'CQC bypass must clear stale latSign');
  assert.ok(mv.x > 0.9, 'CQC vector must be preserved');
});

test('R4-7: ranked/bots.mjs restricts NavGraph memos to active canonical withPathMemo and does not latch jump intent', () => {
  const src = readFileSync(new URL('../runtime/ranked/bots.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes('_nonNegGraphMemo = new WeakMap()'), 'must memoize standard NavGraph non-negativity');
  assert.ok(src.includes('_unreachableGraphMemo = new WeakMap()'), 'must memoize unreachable standard NavGraph pairs');
  assert.ok(src.includes("typeof nav.withPathMemo === 'function' && Array.isArray(nav._pathMemo)"), 'must restrict caching to active canonical NavGraph');
  assert.ok(!src.includes('savedIntentJump'), 'must not restore previous-tick jump intent across steerRanked');
  const ridingIdx = src.indexOf('const alreadyRidingEarly = towerPlatformEarly');
  const needPathIdx = src.indexOf('const needPath = !(navFlags.reachability && alreadyRidingEarly)');
  assert.ok(ridingIdx > 0 && needPathIdx > ridingIdx, 'alreadyRiding must be evaluated before needPath');
  assert.ok(src.includes('botCoverResetSteerState(this);'), 'steerRanked handoff must clear stale cover state');
});

test('R4-8: evaluateCoverPeek keeps lockT bounded in SHOOT, resets on failed re-peek, and drops stale distant hidePos', () => {
  const G = { PLAYER: { hp: 100, inkMax: 100 }, physics: { los: () => false }, level: { groundHeight: () => 0 } };
  const actor = { alive: true, hp: 100, ink: 100, pos: makeVec(0, 0, 0), weapon: { family: 'shooter' } };
  const profile = deriveCombatBallistics(actor.weapon);

  // 1. lockT is preserved during SHOOT
  const brain1 = {
    _coverState: {
      state: 'SHOOT', stateT: 0.1, lockT: 0.9,
      hasPeek: true, peekX: 0, peekZ: 0,
      hasHide: true, hideX: -1, hideZ: 0,
      occluderBlock: -1, edgeSide: 1, holdDuelLock: false, burstWindow: 0.65,
    },
  };
  const snapVis = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 8 }, lastSeenAge: 0 };
  const st1 = evaluateCoverPeek(brain1, G, actor, 1 / 60, makeVec(0, 0, 0), { fire: true }, snapVis, profile, { isRanked: true });
  assert.ok(st1.lockT >= 0.89, `SHOOT must not reset lockT to 0 (got ${st1.lockT})`);

  // 2. Re-occlusion in SHOOT with no valid peek edge resets to OPEN instead of deadlocking
  const brain2 = {
    _coverState: {
      state: 'SHOOT', stateT: 0.1, lockT: 0.2,
      hasPeek: true, peekX: 0, peekZ: 0,
      hasHide: true, hideX: -1, hideZ: 0,
      occluderBlock: -1, edgeSide: 1, holdDuelLock: false, burstWindow: 0.65,
    },
  };
  const snapBlocked = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: -1, pos: { x: 0, y: 0, z: 8 }, lastSeenPos: { x: 0, y: 0, z: 8 }, lastSeenAge: 0.2 };
  const st2 = evaluateCoverPeek(brain2, G, actor, 1 / 60, makeVec(0, 0, 0), { fire: true }, snapBlocked, profile, { isRanked: true });
  assert.equal(st2.state, 'OPEN', 'SHOOT re-occlusion without valid peek edge must reset to OPEN');

  // 3. Unpinned Ranked bot advancing > 4.5m from peek resets to OPEN instead of carrying stale hidePos 12m behind
  const brain3 = {
    _coverState: {
      state: 'SHOOT', stateT: 0.2, lockT: 0.2,
      hasPeek: true, peekX: 0, peekZ: -10,
      hasHide: true, hideX: 0, hideZ: -12,
      occluderBlock: -1, edgeSide: 1, holdDuelLock: false, burstWindow: 0.65,
    },
  };
  const st3 = evaluateCoverPeek(brain3, G, actor, 1 / 60, makeVec(0, 0, 1), { fire: true }, snapVis, profile, { isRanked: true });
  assert.equal(st3.state, 'OPEN', 'unpinned Ranked bot drifting > 4.5m from peek must reset to OPEN');
});

test('R4-9: Stringer blocked lob charge-hold is capped at 0.45s and clear Blaster lastSeenPos fire is allowed', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      segment: (_a, _b, out) => { out.hit = true; out.dist = 1.5; out.normal.set(0, 0, -1); out.point.set(0, 1, 1.5); out.block = 2; return out; },
      los: () => false,
    },
    level: { groundHeight: () => 0 },
  };
  const stringerActor = {
    alive: true, grounded: true, hp: 100, ink: 80, pos: makeVec(0, 0, 0),
    weapon: { id: 'stringer', family: 'stringer', range: 16, projSpeed: 22 },
    weaponRunner: { charging: true, charge: 0.6 },
  };
  const brain = {
    mode: 'fight',
    _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 2, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.2 },
    _coverTick: 1,
    aimYaw: 0,
    aimPitch: 0,
    _lobChargeHoldT: 0.46,
  };
  const it = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(brain, G, stringerActor, 1 / 60, makeVec(0, 0, 0), it, 0, 0, 10, 16, true);
  assert.equal(it.fire, false, 'blocked Stringer charge-hold must expire after 0.45s');

  // Blaster with muzzleClear === true and !visible (clear line to lastSeenPos) must not be suppressed
  const blasterActor = {
    alive: true, grounded: true, hp: 100, ink: 80, pos: makeVec(0, 0, 0),
    weapon: { id: 'blaster', family: 'blaster', range: 10, blastRadius: 2.5 },
    weaponRunner: {},
  };
  const itBlaster = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(
    { mode: 'fight', _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: true, occluderBlock: -1, pos: { x: 0, y: 0, z: 8 }, lastSeenPos: { x: 0, y: 0, z: 8 }, lastSeenAge: 0.2 }, _coverTick: 2, aimYaw: 0, aimPitch: 0 },
    G, blasterActor, 1 / 60, makeVec(0, 0, 0), itBlaster, 0, 0, 8, 10, true,
  );
  assert.equal(itBlaster.fire, true, 'Blaster with muzzleClear=true shooting clear lastSeenPos must not be blocked');
});

test('R4-10: Stringer preserves HIDE pre-charge behind cover while keeping 0.45s cap outside HIDE', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      segment: (_a, _b, out) => { out.hit = true; out.dist = 1.5; out.normal.set(0, 0, -1); out.point.set(0, 1, 1.5); out.block = 0; return out; },
      los: () => false,
    },
    level: {
      groundHeight: () => 0,
      blocks: [{ x: 0, y: 1.5, z: 2, w: 3, h: 3, d: 1 }],
    },
  };
  const stringerActor = {
    alive: true, grounded: true, hp: 100, ink: 80, pos: makeVec(0, 0, 0),
    weapon: { id: 'stringer', family: 'stringer', range: 16, projSpeed: 22 },
    weaponRunner: { charging: false, charge: 0 },
  };
  const brain = {
    mode: 'fight',
    _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.2 },
    _coverState: {
      state: 'HIDE', stateT: 0.1, lockT: 0.1,
      hasHide: true, hideX: 0, hideZ: 0,
      hasPeek: false, peekX: 0, peekZ: 0,
      occluderBlock: 0, edgeSide: 1, holdDuelLock: false, burstWindow: 0.65,
    },
    _coverTick: 1,
    aimYaw: 0,
    aimPitch: 0,
  };
  const it = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(brain, G, stringerActor, 1 / 60, makeVec(0, 0, 0), it, 0, 0, 10, 16, true);
  assert.equal(brain._coverState.state, 'HIDE');
  assert.equal(it.fire, true, 'Stringer HIDE pre-charge must not be suppressed by blocked-lob gate');
});

test('R4-11: ranked/bots.mjs decays savedJumpCd by dt, excludes retreat from duel, and honors custom nav.path(start, start)', () => {
  const src = readFileSync(new URL('../runtime/ranked/bots.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes('this.jumpCd = Number.isFinite(savedJumpCd) ? savedJumpCd - dt : savedJumpCd;'), 'jumpCd must decay by dt on ranked steering ticks');
  assert.ok(src.includes("const retreat = !carrier && !reachableClamThrow && this.mode === 'retreat';"), 'retreat gate must derive from mode === retreat');
  assert.ok(src.includes('const duel = !retreat &&'), 'duel must exclude retreat so objectiveLocked and retreat gates are respected');
  assert.ok(src.includes('if (id === start && isStandardGraph && nonNegativeRouteCosts)'), 'start === id shortcut must only apply to canonical standard NavGraph');
});

test('R4-12: perception invalidates _lobCache on target switch and findNearbyCoverSpot clears stale hasPeek', () => {
  const percSrc = readFileSync(new URL('../runtime/bot-cover-perception.mjs', import.meta.url), 'utf8');
  assert.ok(percSrc.includes('if (snap._lobCache) snap._lobCache.tick = -999;'), 'target switch must invalidate _lobCache');
  const peekSrc = readFileSync(new URL('../runtime/bot-cover-peek.mjs', import.meta.url), 'utf8');
  assert.ok(peekSrc.includes('st.hasHide = true;\n    st.hasPeek = false;'), 'findNearbyCoverSpot must clear stale hasPeek when switching cover blocks');
});

test('R4-13: ranked/bots.mjs avoids 30Hz suppressed-retreat oscillation, avoids 2.5s pacifist lockout, and avoids double-decaying _wallHoldT/_terrainStrafeFlipCd', async () => {
  const src = readFileSync(new URL('../runtime/ranked/bots.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes('if (Number.isFinite(brain._wallHoldT) && brain._wallHoldT > 0) brain._wallHoldT = Math.max(0, brain._wallHoldT - dt);'), 'must decay _wallHoldT exactly once in else branch when preTailClearance does not run');

  // Behavioral test: Tower rider at 28% HP with visible enemy must neither oscillate into retreat nor lock out duel fire
  const { installRankedBots } = await import('../runtime/ranked/bots.mjs');
  const enemy = { alive: true, team: 1, pos: makeVec(0, 0, 6) };
  const actor = {
    nid: 1, team: 0, slot: 0, alive: true, grounded: true, hp: 28, lastDamage: 0.1,
    pos: makeVec(0, 1, 0), intent: { move: makeVec(0, 0, 0), jump: false, fire: false },
    weapon: { family: 'shooter', range: 12 }, _rankedOnTower: true,
  };
  const G = {
    PLAYER: { hp: 100 },
    level: { blocks: [] },
    nav: { near: () => 0, path: () => [makeVec(0, 1, 0)], nodes: [{ x: 0, y: 1, z: 0 }] },
    match: {
      playing: () => true,
      ranked: {
        mode: 'tower',
        frame: { actors: [{ id: '1', team: 0, slot: 0, pos: [0, 1, 0], alive: true, grounded: true, onTower: true }], inputs: {} },
        rule: { botGoal: () => ({ action: 'ride', pos: [0, 1, 0], aim: [0, 1, 5] }) },
        state: { position: [0, 1, 0] },
      },
    },
  };
  let fireTrueTicks = 0;
  let retreatEntries = 0;
  function MockBrain() {
    this.a = actor;
    this.mode = 'fight';
    this.target = enemy;
    this.seeTimer = 1.2;
    this.retreatT = 0;
    this.diff = { fireDiscipline: 0.95 };
    this.mvMag = 0;
    this.noProg = 0;
  }
  MockBrain.prototype.update = function (dt) {
    if (this.mode === 'retreat') {
      this.retreatT -= dt;
      if (this.retreatT <= 0) this.mode = 'paint';
    } else if (this.target && this.seeTimer > 0 && (this.a.hp / 100) < 0.34 && this.diff.fireDiscipline > 0) {
      this.mode = 'retreat';
      this.retreatT = 2.5;
      this.path = [makeVec(0, 1, -2)];
      this.pi = 0;
      retreatEntries++;
    }
    const it = { fire: this.mode !== 'retreat', squid: this.mode === 'retreat' };
    this._tail(dt, makeVec(0, 0, 0), 0, 0, 6, false, it);
  };
  MockBrain.prototype._tail = function (_dt, _move, _yaw, _pitch, _dist, _moving, it) {
    if (it?.fire) fireTrueTicks++;
  };
  const uninstall = installRankedBots({ G, BotBrain: MockBrain });
  try {
    const brain = new MockBrain();
    for (let i = 0; i < 60; i++) brain.update(1 / 60);
    assert.equal(retreatEntries, 0, 'objectiveLocked Tower rider must not enter native retreat');
    assert.equal(fireTrueTicks, 60, 'objectiveLocked Tower rider must keep firing in duel across all 60 ticks');
  } finally {
    uninstall();
  }
});

test('R4-14: evaluateCoverPeek clears stale hasPeek/hasHide on occluder change & failed selectPeekEdge, and allows Stringer OPEN->PEEK_OUT fallback', () => {
  const peekSrc = readFileSync(new URL('../runtime/bot-cover-peek.mjs', import.meta.url), 'utf8');
  assert.ok(peekSrc.includes('if (st.occluderBlock !== occluderBlock) { st.hasPeek = false; st.hasHide = false; }'), 'occluder block switch must invalidate cached peek/hide');
  assert.ok(peekSrc.includes('if (scR <= -4.0 && scL <= -4.0) {'), 'failed selectPeekEdge must reject both edges');
  assert.ok(peekSrc.includes('st.hasPeek = false;') && peekSrc.includes('st.hasHide = false;'), 'failed selectPeekEdge must clear stale peek/hide');

  // Behavioral test: Stringer in OPEN with valid peek edge but invalid hide spot enters PEEK_OUT
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: (a, b) => Math.abs(a.x) >= 1.2 || Math.abs(b.x) >= 1.2,
    },
    level: {
      // Hide inset behind block (|x| < 1.0, z < 3.0) has a drop-off, while peek edges (|x| >= 1.2) are solid
      groundHeight: (x, z) => (Math.abs(x) < 0.65 && z > 2.55 && z < 3.2 ? -50 : 0),
      blocks: [{
        solid: true,
        center: { x: 0, y: 1.5, z: 4 },
        half: { x: 1.0, y: 1.5, z: 0.5 },
        axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
        aabbMax: { x: 1.0, y: 3.0, z: 4.5 },
      }],
    },
  };
  const actor = { alive: true, grounded: true, hp: 100, ink: 100, pos: makeVec(0, 0, 2.5), weapon: { family: 'stringer', range: 16 }, weaponRunner: { charging: false, charge: 0 } };
  const snap = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, canLobOverCover: false, occluderBlock: 0, pos: { x: 0, y: 0, z: 12.5 }, lastSeenPos: { x: 0, y: 0, z: 12.5 }, lastSeenAge: 0.2 };
  const brain = {};
  const profile = deriveCombatBallistics(actor.weapon);
  const st = evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(0, 0, 0), { fire: false }, snap, profile, { isRanked: true });
  assert.equal(st.state, 'PEEK_OUT', 'Stringer with no valid hide spot behind cover must fall back to PEEK_OUT');
});

test('R4-15: computeRankedDuelMaxDist caps charger reach by realRange (prevents Squiffer out-of-range stall)', () => {
  const squiffer = {
    id: 's3-charger-quick',
    rangeMax: 16.765,
    catalogRecord: {
      family: 'charger',
      matchmakingRange: 18.5,
      parameters: { MoveParam: { DistanceFullCharge: 16.765 } },
    },
  };
  const profile = deriveCombatBallistics(squiffer);
  assert.equal(profile.realRange, 16.765);
  const res = computeRankedDuelMaxDist(16, profile, { visible: true, muzzleClear: true, dist: 18.0 }, 'paint', 18.0);
  assert.ok(res.maxDist <= 16.765 * 1.02 + 1e-6, `expected maxDist <= 17.10, got ${res.maxDist}`);
  assert.equal(res.anchorHoldOnly, false, 'target at 18.0m is beyond real range and must not hold position');
});

test('R4-16: open Brella canopy survives wall-clip guard, lob clearance syncs outPitch, and expired Stringer charge cancels via squid', () => {
  // 1. Open unlaunched Brella canopy must not be closed by peek shotBlocked guard
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: { los: () => false, segment: (_a, _b, out) => { out.hit = true; out.dist = 1.2; out.normal.set(0, 0, -1); return out; } },
    level: { groundHeight: () => 0, blocks: [] },
  };
  const brellaActor = {
    alive: true, grounded: true, hp: 100, ink: 100, pos: makeVec(0, 0, 0),
    weapon: { family: 'brella', range: 10, catalogRecord: { family: 'brella' } },
    weaponRunner: { catalogState: { canopy: { open: true, launched: false } } },
  };
  const itBrella = { fire: true, squid: false };
  const snapBrella = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, canLobOverCover: false, occluderBlock: -1, pos: makeVec(0, 0, 8), lastSeenPos: makeVec(0, 0, 8), lastSeenAge: 0.2 };
  botCoverPostCombat({ mode: 'fight', _coverTick: 1 }, G, brellaActor, 1 / 60, makeVec(0, 0, 0), itBrella, 0, 0, 8, 10, false);
  evaluateCoverPeek({}, G, brellaActor, 1 / 60, makeVec(0, 0, 0), itBrella, snapBrella, deriveCombatBallistics(brellaActor.weapon), { brellaCanopyOpen: true });
  assert.equal(itBrella.fire, true, 'open unlaunched Brella canopy must keep fire=true under muzzleClear=false');

  // 2. Slosher lob clearance syncs outPitch when muzzleClear=false
  const lobG = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: (a, b) => a.y > 1.5 || b.y > 1.5,
      segment: (a, b, out) => {
        const hitWall = (a.z < 4 && b.z > 4 && Math.min(a.y, b.y) < 1.5);
        if (out) { out.hit = hitWall; out.dist = hitWall ? 2 : 99; out.normal.set(0, 0, -1); }
        return { hit: hitWall };
      },
    },
    level: { groundHeight: () => 0 },
  };
  const slosherActor = { alive: true, grounded: true, hp: 100, ink: 100, pos: makeVec(0, 0, 2), weapon: { family: 'slosher', projSpeed: 18, grav: 28, range: 14, catalogRecord: { family: 'slosher', matchmakingRange: 14.5 } }, weaponRunner: {} };
  const slosherBrain = { mode: 'fight', _coverTick: 2, _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.1 } };
  const aimRes = botCoverPostCombat(slosherBrain, lobG, slosherActor, 1 / 60, makeVec(0, 0, 0), { fire: true, squid: false }, 0, 0.05, 8, 14, false);
  assert.ok(aimRes && aimRes.wantPitch >= 0.32, 'lob clearance must raise outPitch to verified lobPitch when muzzleClear=false');

  // 3. Stringer expired _lobChargeHoldT sets it.squid=true to cancel without firing into cover
  const stringerActor = { alive: true, grounded: true, hp: 100, ink: 100, pos: makeVec(0, 0, 2), weapon: { family: 'stringer', projSpeed: 24, grav: 24, range: 16, catalogRecord: { family: 'stringer' } }, weaponRunner: { charging: true, charge: 0.4 } };
  const stringerBrain = { mode: 'fight', _coverTick: 3, _lobChargeHoldT: 0.50, _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, canLobOverCover: false, occluderBlock: 0, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.1 } };
  const itStringer = { fire: true, squid: false };
  botCoverPostCombat(stringerBrain, G, stringerActor, 1 / 60, makeVec(0, 0, 0), itStringer, 0, 0, 8, 16, false);
  assert.equal(itStringer.fire, false);
  assert.equal(itStringer.squid, true, 'expired lob hold while charging must cancel via squid=true');
});

test('R4-17: botCoverPreTailClearance skips anti-jitter during path following, and _terrainStrafeFlipCd decays once per tick', () => {
  // 1. Path-following must not be damped
  const target = { id: 'e1' };
  const brain = {
    mode: 'fight',
    target,
    _combatDirectTarget: null,
    path: [1, 2, 3],
    pi: 0,
    _coverTick: 10,
    _perception: { hasTarget: true, pos: makeVec(0, 0, 10) },
    _jitterState: { hasPrev: true, dirX: 0, dirZ: 1, latSign: 1, dwellT: 0.1 },
  };
  const move = makeVec(0, 0, -1);
  botCoverPreTailClearance(brain, { physics: {}, level: {} }, { pos: makeVec(0, 0, 0), grounded: true }, 1 / 60, move, { jump: false });
  assert.equal(move.z, -1, 'path-following move reversal must not be overridden by anti-jitter damper');

  // 2. _terrainStrafeFlipCd single decay per tick across evaluateElevationPosture + clampCombatMoveClearance
  const brain2 = { _coverTick: 42, _terrainStrafeFlipCd: 0.25 };
  const snap2 = { visible: true, pos: makeVec(0, 0, 10) };
  const actor2 = { pos: makeVec(0, 4, 0), grounded: true };
  evaluateElevationPosture(brain2, {}, actor2, snap2, makeVec(0, 0, 1), 10, 14, 0.05, false, false, null);
  clampCombatMoveClearance(brain2, {}, actor2, makeVec(0, 0, 1), { jump: false }, 0.5, 0.05, false);
  assert.ok(Math.abs(brain2._terrainStrafeFlipCd - 0.20) < 1e-6, `expected 0.20s after 1 tick, got ${brain2._terrainStrafeFlipCd}`);
});

test('R4-18: evaluateCoverBombTactic checks grates (skipGrates=false) and checkLiveMuzzleWallClip checks next dualies hand', () => {
  // 1. Bomb grate check: los (skipGrates=true) passes, segment(..., false) hits grate
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: () => true,
      segment: (_a, _b, _out, skipGrates) => ({ hit: skipGrates === false }),
    },
  };
  const actor = { alive: true, grounded: true, ink: 100, pos: makeVec(0, 0, 0), weapon: { sub: 'bomb', subInkCost: 70 }, weaponRunner: {} };
  const snap = { hidden: true, lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.3, muzzleClear: false, occluderBlock: 1 };
  const it = { sub: false, fire: false };
  const pitch = evaluateCoverBombTactic({ bombCd: 0 }, G, actor, snap, it, 1 / 60);
  assert.equal(pitch, null, 'cover bomb must not be thrown when grate blocks trajectory (skipGrates=false)');

  // 2. Dualies next-hand check (hand ^ 1)
  let checkedX = null;
  const dualG = {
    physics: {
      segment: (a) => { checkedX = a.x; return { hit: false }; },
    },
  };
  const dualActor = { pos: makeVec(0, 0, 0), yaw: 0, aimYaw: 0, aimPitch: 0, weapon: { family: 'dualies', range: 12 }, weaponRunner: { hand: 0 } };
  checkLiveMuzzleWallClip(dualG, dualActor, { aimYaw: 0, aimPitch: 0 }, dualActor.weapon, 8, null);
  // hand=0 -> next hand is 1 -> lat = -0.18 -> right=(1,0,0) -> x = -0.18 (with rx = -cos(0) = -1, x = +0.18)
  const dualActor1 = { ...dualActor, weaponRunner: { hand: 1 } };
  let checkedX1 = null;
  dualG.physics.segment = (a) => { checkedX1 = a.x; return { hit: false }; };
  checkLiveMuzzleWallClip(dualG, dualActor1, { aimYaw: 0, aimPitch: 0 }, dualActor1.weapon, 8, null);
  assert.ok(checkedX !== null && checkedX1 !== null && checkedX !== checkedX1, 'dualies muzzle check must alternate by next hand');
});

test('R4-19: towerApproachPath preserves enumeration tie-break order under lowerScore pruning', async () => {
  const { towerApproachPath } = await import('../runtime/ranked/bots.mjs');
  const actor = { team: 0, pos: { x: 0, y: 0, z: 0 } };
  const target = { x: 0, y: 0.45, z: 4.0 };
  // Both node 1 and node 2 have exact same position (0,0,2.0) -> identical lowerScore, routeCost=2 -> exact total score tie.
  // Even after sorting, node 1 (earlier order=0) must win over node 2 (order=1), and c.lowerScore == best.score must not break early.
  const nav = {
    _pathMemo: [],
    nodes: [
      { id: 0, x: 0, y: 0, z: 0, nb: [{ to: 1, cost: 2 }, { to: 2, cost: 2 }] },
      { id: 1, x: 0, y: 0, z: 2.0, nb: [{ to: 0, cost: 2 }] },
      { id: 2, x: 0, y: 0, z: 2.0, nb: [{ to: 0, cost: 2 }] },
    ],
    validIds: [0, 1, 2],
    nearest: () => 0,
    withPathMemo: (fn, self, dt) => fn.call(self, dt),
    path: (s, g) => [s, g],
  };
  const brain = { a: actor };
  const engine = { stage: { tower: { halfSize: 1.4, approachY: 0 } } };
  const ok = towerApproachPath(brain, target, engine, { nav }, null, 2.0, null);
  assert.equal(ok, true);
  assert.equal(brain.goal, 1, 'on exact score tie, earlier enumeration node (1) must win over later node (2)');
});

test('R4-20: rankedUpdate preserves native lateral dodge move+jump pair instead of overriding move toward objective', async () => {
  const { installRankedBots } = await import('../runtime/ranked/bots.mjs');
  const tailMoves = [];
  const actor = {
    id: '0:0', team: 0, slot: 0, alive: true, grounded: true, hp: 100, ink: 100,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0), aimPoint: makeVec(0, 0, 6), yaw: 0, aimYaw: 0, aimPitch: 0,
    weapon: { family: 'dualies', range: 12 },
    intent: { move: makeVec(0, 0, 0), fire: false, sub: false, special: false, squid: false, jump: false, throw: false },
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    match: { ranked: { mode: 'rainmaker', frame: { actors: [{ id: '0:0', team: 0, alive: true, pos: [0, 0, 0] }], inputs: {} }, rule: { state: {}, botGoal: () => ({ action: 'barrier', pos: [0, 0, 10] }) } } },
  };
  function MockBrain() {
    this.a = actor;
    this.mode = 'fight';
    this.dodgeCd = 0;
    this.jumpCd = 0;
  }
  let simulateDodgeJump = true;
  MockBrain.prototype.update = function (dt) {
    if (simulateDodgeJump) {
      actor.intent.jump = true;
      this.dodgeCd = 2.0;
    } else {
      actor.intent.jump = false;
      this.dodgeCd = 0.25;
    }
    this._tail(dt, makeVec(1, 0, 0), 0, 0, 6, true, actor.intent);
  };
  MockBrain.prototype._steer = function () { const v = makeVec(0, 0, 1); v.lengthSq = () => v.x*v.x + v.y*v.y + v.z*v.z; return v; };
  MockBrain.prototype._tail = function (_dt, move, _yaw, _pitch, _dist, _moving, it) {
    tailMoves.push({ x: move.x, z: move.z, jump: Boolean(it?.jump) });
  };
  const uninstall = installRankedBots({ G, BotBrain: MockBrain });
  try {
    const brain = new MockBrain();
    brain.update(1 / 60);
    assert.equal(tailMoves.length, 1);
    assert.equal(tailMoves[0].x, 1, 'lateral dodge move.x must be preserved on dodgedThisTick');
    assert.equal(tailMoves[0].z, 0, 'objective forward move.z must not override lateral dodge');
    assert.equal(tailMoves[0].jump, true, 'dodge jump must be preserved');

    // Also verify dodgeCd bump without jump=true (e.g., .96 Gal dodge suppression) does NOT bypass objective steering
    tailMoves.length = 0;
    simulateDodgeJump = false;
    brain.dodgeCd = 0.1;
    brain.update(1 / 60);
    assert.equal(tailMoves.length, 1);
    assert.ok(tailMoves[0].z > 0.5, 'dodgeCd bump without jump=true must still steer toward objective');
  } finally {
    uninstall();
  }
});

test('R4-21: inter-perceive ticks never read hidden target pos/vel/form when _coverPerceiveSeq is unchanged', () => {
  const actor = {
    alive: true,
    pos: { x: 0, y: 0, z: 0 },
    yaw: 0,
    aimYaw: 0,
    slot: 0,
    weapon: { kind: 'shooter', range: 12 },
  };
  let trapArmed = false;
  const livePos = { x: 0, y: 0, z: 8 };
  const liveVel = { x: 4, y: 0, z: 0 };
  let liveForm = 'human';
  const target = {
    alive: true,
    get pos() { if (trapArmed) throw new Error('inter-perceive pos leak'); return livePos; },
    get vel() { if (trapArmed) throw new Error('inter-perceive vel leak'); return liveVel; },
    get form() { if (trapArmed) throw new Error('inter-perceive form leak'); return liveForm; },
  };
  const brain = {
    a: actor,
    target,
    seeTimer: 1.2,
    hasLastSeen: true,
    lastSeenPos: { x: 0, y: 0, z: 8 },
    aimYaw: 0,
    _coverPerceiveSeq: 1,
  };
  const G = { physics: { segment: (_a, _b, out) => { out.hit = false; return out; } } };

  // Perceive tick 1: legal read
  const snap1 = updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
  assert.equal(snap1.visible, true);
  assert.equal(snap1.lastSeenVel.x, 4);
  assert.equal(snap1.lastSeenForm, 'human');

  // Inter-perceive tick (seq unchanged, seeTimer still 1.2): target ducks behind cover, reverses vel, goes squid
  livePos.x = 1.5; livePos.z = 9.5;
  liveVel.x = -5;
  liveForm = 'squid';
  trapArmed = true;
  const snapMid = updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
  assert.equal(snapMid.visible, true);
  assert.equal(snapMid.lastSeenPos.x, 0, 'inter-perceive tick must keep last perceived pos');
  assert.equal(snapMid.lastSeenVel.x, 4, 'inter-perceive tick must keep last perceived vel');
  assert.equal(snapMid.lastSeenForm, 'human', 'inter-perceive tick must keep last perceived form');

  // Perceive tick 2: occlusion detected (seeTimer drops to 1.0) -> ghost must retain pre-cover velocity & form
  brain._coverPerceiveSeq = 2;
  brain.seeTimer = 1.0;
  updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
  const ghost = buildTrackedGhost(brain, { pos: makeVec(), vel: makeVec(), form: 'human' });
  assert.equal(ghost.pos.x, 0);
  assert.ok(ghost.vel.x > 0, 'tracked ghost must preserve pre-cover velocity direction');
  assert.equal(ghost.form, 'human', 'tracked ghost must preserve pre-cover form');
});

test('R4-22: botCoverTailFireGuard runs after a.aimPoint.set and checkLiveMuzzleWallClip aligns with _aimFrom()', () => {
  const rawBots = readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url), 'utf8');
  const composed = adaptBuildSource('src/game/bots.js', rawBots);
  const aimPointIdx = composed.indexOf('a.aimPoint.set(');
  const guardIdx = composed.indexOf('botCoverTailFireGuard(this, G, a, it, aimDist, dt);');
  assert.ok(aimPointIdx > 0 && guardIdx > aimPointIdx, 'botCoverTailFireGuard must execute after a.aimPoint.set');

  // Corner wall at z=2.0; muzzle is at x=-0.25, aimPoint=(0, 1.1, 4.0) -> converged ray crosses z=2.0 around x=-0.137
  const makeCornerG = (wallTest) => ({
    physics: {
      segment(a, b, out) {
        if (a.z <= 2.0 && b.z >= 2.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (2.0 - a.z) / (b.z - a.z);
          const hx = a.x + (b.x - a.x) * t;
          if (wallTest(hx)) {
            out.hit = true;
            out.dist = Math.hypot((b.x - a.x) * t, (b.y - a.y) * t, (b.z - a.z) * t);
            out.block = 7;
            out.normal.set(0, 0, -1);
            out.point.set(hx, a.y + (b.y - a.y) * t, 2.0);
            return out;
          }
        }
        out.hit = false; out.dist = Infinity; out.block = -1; out.normal.set(0, 0, 0);
        return out;
      },
    },
  });
  // Dualies next hand 0 has muzzle.x = -0.18, z = 0.35:
  // - Normal stance (s3Turret falsy): fires parallel at x=-0.18 (weapons-fidelity.mjs:255-290)
  // - Post-roll turret stance (s3Turret truthy): converges to aimPoint=(0, 0.92, 4.0) -> crosses z=2.0 at hx ~ -0.099
  const actor = {
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    aimPitch: 0,
    aimPoint: { x: 0, y: 0.92, z: 4.0 },
    weapon: { kind: 'dualies', range: 12 },
    weaponRunner: { hand: 1, s3Turret: false },
  };
  const brain = { aimYaw: 0, aimPitch: 0 };

  // Normal Dualies stance: pillar at x in [-0.14, 0] is NOT hit by parallel hand-0 ray (x=-0.18)
  assert.equal(checkLiveMuzzleWallClip(makeCornerG((hx) => hx >= -0.14 && hx <= 0), actor, brain, actor.weapon, 4.0, null, true), false);
  // Post-roll turret Dualies stance: converged ray (x~-0.099) hits pillar at [-0.14, 0] and clears wall at x <= -0.14
  actor.weaponRunner.s3Turret = true;
  assert.equal(checkLiveMuzzleWallClip(makeCornerG((hx) => hx <= -0.14), actor, brain, actor.weapon, 4.0, null, true), false);
  assert.equal(checkLiveMuzzleWallClip(makeCornerG((hx) => hx >= -0.14), actor, brain, actor.weapon, 4.0, null, true), true);
  // Short aimPoint (< 2.0m from muzzle): falls back to eye-parallel ray (x=-0.18) matching weapons.js _aimFrom
  actor.aimPoint = { x: 0, y: 0.92, z: 1.2 };
  assert.equal(checkLiveMuzzleWallClip(makeCornerG((hx) => hx <= -0.14), actor, brain, actor.weapon, 4.0, null, true), true);
});

test('R4-23: catalog Slosher lob uses 60Hz 3-stage physics, preserves valid proposedPitch, rejects stalled walls, and waits for aim settle', () => {
  const slosherWeapon = {
    id: 'slosher',
    kind: 'catalog',
    sourceMainActor: 'WeaponSlosherStrong',
    catalogRecord: {
      family: 'slosher',
      sourceActor: 'WeaponSlosherStrong',
      matchmakingRange: 14,
      parameters: {
        UnitGroupParam: {
          Unit: [{
            SpawnSpeedGround: 1.22,
            AddSpawnSpeedYRateByXZ: 0.1,
            SpawnRotateXDegree: 0,
            MoveParam: {
              GoStraightToBrakeStateFrame: 2,
              GoStraightStateEndMaxSpeed: 10,
              BrakeToFreeStateFrame: 1,
              BrakeAirResist: 0.10,
              BrakeGravity: 0.04,
              FreeAirResist: 0.12,
              FreeGravity: 0.05,
              BrakeToFreeVelocityXZ: 20,
              BrakeToFreeVelocityY: 10,
            },
          }],
        },
      },
    },
  };
  const profile = deriveCombatBallistics(slosherWeapon);
  assert.ok(profile.lobPhysics, 'catalog slosher must extract 60Hz lobPhysics');
  assert.ok(Math.abs(profile.lobPhysics.spawnSpeed - 73.2) < 0.01);

  const makeBoxG = (wallZ, wallH) => ({
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= wallZ && Math.max(a.z, b.z) >= wallZ && Math.abs(b.z - a.z) > 1e-6) {
          const t = (wallZ - a.z) / (b.z - a.z);
          const yAt = a.y + (b.y - a.y) * t;
          if (yAt <= wallH) return false;
        }
        return true;
      },
    },
  });
  const actor = { alive: true, grounded: true, pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: slosherWeapon, weaponRunner: {} };

  // 1. Low wall (wallZ=3.0, wallH=1.0, dist=8.5): proposedPitch=0.18 already clears -> must NOT be overwritten to >=0.40
  const lowRes = evaluateLobClearance(makeBoxG(3.0, 1.0), actor, { x: 0, y: 0, z: 8.5 }, profile, { muzzleClear: false }, 0, 0.18);
  assert.equal(lowRes.canLob, true);
  assert.equal(lowRes.lobPitch, 0.18, 'calibrated proposedPitch that clears cover must be preserved');

  // 2. Far wall at dist=11m (wallZ=8.5, wallH=1.2): real 60Hz slosher stalls/hits wall -> must reject (no false positive)
  const stallRes = evaluateLobClearance(makeBoxG(8.5, 1.2), actor, { x: 0, y: 0, z: 11.0 }, profile, { muzzleClear: false }, 4, 0.22);
  assert.equal(stallRes.canLob, false, 'stalling/wall-clipping slosher arc must not return false-positive canLob');

  // 3. When lobPitch lifts aim above current brain.aimPitch, botCoverPostCombat holds fire until aim settles
  const brain = {
    mode: 'fight',
    aimYaw: 0,
    aimPitch: 0.0,
    _coverTick: 8,
    _perception: { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 8.0 }, muzzleClear: false, occluderBlock: 1, occluderDist: 2.5 },
  };
  const it = { fire: true, sub: false, special: false, squid: false };
  const liftG = makeBoxG(2.5, 1.55);
  const aimOut = botCoverPostCombat(brain, liftG, actor, 1 / 60, makeVec(0, 0, 0), it, 0, 0.05, 8.0, 12, false);
  assert.ok(aimOut && aimOut.wantPitch > 0.15, 'must request lifted lobPitch');
  assert.equal(it.fire, false, 'must hold fire while brain.aimPitch has not yet converged to lobPitch');
  // Once aimPitch converges, fire is allowed
  brain.aimPitch = aimOut.wantPitch;
  brain._coverTick = 9;
  it.fire = true;
  botCoverPostCombat(brain, liftG, actor, 1 / 60, makeVec(0, 0, 0), it, 0, 0.05, 8.0, 12, false);
  assert.equal(it.fire, true, 'must allow fire once brain.aimPitch converges to lobPitch');
});

test('R4-24: cover bomb holds target yaw/pitch until spring settles, keeps aim during s3SubReady, and refunds bombCd on cancel', () => {
  const gWall = {
    physics: {
      segment(a, b, out) {
        if (Math.min(a.z, b.z) <= 5.0 && Math.max(a.z, b.z) >= 5.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (5.0 - a.z) / (b.z - a.z);
          const yAt = a.y + (b.y - a.y) * t;
          if (yAt <= 2.2) return { hit: true, dist: 5 };
        }
        return { hit: false, dist: Infinity };
      },
    },
  };
  const actor = {
    alive: true, grounded: true, ink: 100, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 },
    weaponRunner: { rolling: false, streaming: false, aimingSub: false, s3SubReady: { pending: false }, catalogState: {} },
  };
  const snap = { hasTarget: true, visible: false, hidden: true, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.35, muzzleClear: false, occluderBlock: 3 };
  const brain = { mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0, _perception: snap };
  const it = { fire: false, sub: false, special: false, squid: false };

  // Select frame: starts aim hold at 0.48 without setting _bombAim or consuming bombCd
  const a0 = botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.ok(a0 && Math.abs(a0.wantPitch - 0.48) < 1e-6);
  assert.equal(it.sub, true);
  assert.equal(brain._bombAim, undefined);
  assert.equal(brain.bombCd, 0);

  // Unsettled frame: continues holding sub & target pitch
  actor.weaponRunner.aimingSub = true;
  brain.aimPitch = 0.15;
  const a1 = botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.ok(a1 && Math.abs(a1.wantPitch - 0.48) < 1e-6);
  assert.equal(it.sub, true);
  assert.equal(brain.bombCd, 0);

  // Settled frame: releases sub, sets bombCd=5.5, keeps aim during s3SubReady.pending
  brain.aimPitch = 0.47;
  actor.weaponRunner.s3SubReady.pending = true;
  const a2 = botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.ok(a2 && Math.abs(a2.wantPitch - 0.48) < 1e-6);
  assert.equal(it.sub, false);
  assert.equal(brain.bombCd, 5.5);

  const a3 = botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.ok(a3 && Math.abs(a3.wantPitch - 0.48) < 1e-6, 'must keep pitch while s3SubReady.pending is true');
  actor.weaponRunner.s3SubReady.pending = false;
  actor.weaponRunner.aimingSub = false;
  botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.equal(brain._coverBomb, null);

  // Timeout cancel must not consume bombCd
  brain.bombCd = 0;
  brain.aimPitch = 0;
  botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.ok(brain._coverBomb);
  brain._coverBomb.holdT = 0.46;
  botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.equal(brain._coverBomb, null);
  assert.equal(brain.bombCd, 0, 'cancelled cover bomb must not consume bombCd');
});

test('R4-25: Stringer charge-hold expiry guards squid cancel on enemy ink and grates', () => {
  const stringerWeapon = { id: 'stringer', kind: 'stringer', family: 'stringer', range: 16 };
  const wallG = { physics: { los: () => false, segment: (_a, _b, out) => { out.hit = true; out.dist = 1.5; out.block = 2; out.normal.set(0, 0, -1); return out; } } };
  const makeCase = (groundTeam, grate) => {
    const actor = {
      alive: true, grounded: true, groundTeam, climbing: false, ground: { hit: true, grate },
      pos: { x: 0, y: 1.6, z: 0 }, weapon: stringerWeapon, weaponRunner: { charging: true, charge: 0.8 },
    };
    const brain = {
      mode: 'fight', _lobChargeHoldT: 0.46, _coverTick: 0,
      _perception: { hasTarget: true, visible: false, hidden: true, pos: { x: 0, y: 1.6, z: 10 }, muzzleClear: false, occluderBlock: 2, occluderDist: 1.5 },
    };
    const it = { fire: true, sub: false, special: false, squid: false };
    const aim = botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), it, 0, 0, 10, 16, false);
    return { it, brain, aim };
  };

  // Own ink solid floor -> clean squid cancel
  const own = makeCase(1, false);
  assert.equal(own.it.fire, false);
  assert.equal(own.it.squid, true);

  // Enemy ink -> cannot squid cancel, extends hold up to 0.75s then pitches down to feet instead of wall-firing
  const enemy = makeCase(2, false);
  assert.equal(enemy.it.squid, false, 'must not set squid on enemy ink');
  assert.equal(enemy.it.fire, true, 'must hold charge instead of releasing into wall before 0.75s');
  const enemyActor = {
    alive: true, grounded: true, groundTeam: 2, climbing: false, ground: { hit: true, grate: false },
    pos: { x: 0, y: 0, z: 0 }, weapon: stringerWeapon, weaponRunner: { charging: true, charge: 0.8 },
  };
  const enemyBrain = {
    mode: 'fight', aimPitch: 0.0, _lobChargeHoldT: 0.76, _coverTick: 0,
    _perception: { hasTarget: true, visible: false, hidden: true, pos: { x: 0, y: 0, z: 10 }, muzzleClear: false, occluderBlock: 2, occluderDist: 1.5 },
  };
  const enemyIt = { fire: true, sub: false, special: false, squid: false };
  // Before actual aimPitch converges downward, must keep holding charge while pitching down to -0.45
  const enemyAimWait = botCoverPostCombat(enemyBrain, wallG, enemyActor, 1 / 60, makeVec(), enemyIt, 0, 0, 10, 16, false);
  assert.equal(enemyIt.squid, false);
  assert.equal(enemyIt.fire, true, 'must hold charge until aimPitch converges downward to feet');
  assert.ok(enemyAimWait && enemyAimWait.wantPitch <= -0.45, 'must request downward foot-paint pitch');
  // Once actual aimPitch reaches <= -0.35, release charge safely into feet
  enemyBrain.aimPitch = -0.40;
  const enemyAimRelease = botCoverPostCombat(enemyBrain, wallG, enemyActor, 1 / 60, makeVec(), enemyIt, 0, 0, 10, 16, false);
  assert.equal(enemyIt.squid, false);
  assert.equal(enemyIt.fire, false, 'must release charge once aimPitch has converged downward');
  assert.ok(enemyAimRelease && enemyAimRelease.wantPitch <= -0.45);

  // Grate -> must not squid-drop through grate
  const grate = makeCase(0, true);
  assert.equal(grate.it.squid, false, 'must not set squid on grate');
  assert.equal(grate.it.fire, true);
});

test('R4-26: grounded tower rider does not lose stationary hold when dodgedThisTick triggers from distant damage', async () => {
  const { installRankedBots } = await import('../runtime/ranked/bots.mjs');
  const tailCalls = [];
  const actor = {
    slot: 0, team: 0, alive: true, grounded: true, hp: 70, ink: 100,
    pos: { x: 0, y: 2, z: 0 },
    ground: { hit: true, block: 42 },
    weapon: { kind: 'shooter', range: 12 },
    weaponRunner: {},
    intent: { move: makeVec(0, 0, 0), fire: false, sub: false, special: false, squid: false, jump: false, throw: false },
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    match: {
      rankedWorld: { towerBlockId: 42 },
      ranked: {
        mode: 'tower',
        frame: { actors: [{ id: '0:0', team: 0, alive: true, pos: [0, 2, 0] }], inputs: {} },
        rule: { state: { tower: { x: 0, y: 2, z: 0 } }, botGoal: () => ({ action: 'ride', pos: [0, 2, 0] }) },
      },
    },
  };
  function MockBrain() {
    this.a = actor;
    this.mode = 'fight';
    this.dodgeCd = 0;
    this.jumpCd = 0;
    this.mvMag = 1;
    this.target = { alive: true, team: 1, pos: { x: 0, y: 2, z: 22 } };
    this.seeTimer = 1.2;
  }
  MockBrain.prototype.update = function (dt) {
    actor.intent.jump = true;
    this.dodgeCd = 2.5;
    this._tail(dt, makeVec(0.8, 0, 0.6), 0, 0, 22, true, actor.intent);
  };
  MockBrain.prototype._steer = function () { const v = makeVec(0, 0, 1); v.lengthSq = () => v.x*v.x + v.y*v.y + v.z*v.z; return v; };
  MockBrain.prototype._tail = function (_dt, move, _yaw, _pitch, _dist, moving, it) {
    tailCalls.push({ x: move.x, z: move.z, moving: Boolean(moving), jump: Boolean(it?.jump) });
  };
  const uninstall = installRankedBots({ G, BotBrain: MockBrain });
  try {
    const brain = new MockBrain();
    brain.update(1 / 60);
    assert.equal(tailCalls.length, 1);
    assert.equal(tailCalls[0].x, 0, 'grounded tower rider must not receive native dodge lateral move');
    assert.equal(tailCalls[0].z, 0, 'grounded tower rider must not receive native dodge forward move');
    assert.equal(tailCalls[0].jump, false, 'grounded tower rider must not jump on dodgedThisTick');
    assert.equal(actor.intent.jump, false);
    assert.equal(brain.mvMag, 0);
  } finally {
    uninstall();
  }
});

test('R4-27: rankedUpdate clears stale _rankedAction/_rankedObjectiveCarry when botGoal returns null and restores _terrainFlipDecayTick', async () => {
  const { installRankedBots } = await import('../runtime/ranked/bots.mjs');
  let currentGoal = { action: 'carry', pos: [0, 0, 10] };
  const observed = [];
  const actor = {
    slot: 0, team: 0, alive: true, grounded: true, hp: 100, ink: 100,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { kind: 'shooter', range: 12 },
    weaponRunner: {},
    intent: { move: makeVec(0, 0, 0), fire: false, sub: false, special: false, squid: false, jump: false, throw: false },
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    match: {
      ranked: {
        mode: 'clams',
        frame: { actors: [{ id: '0:0', team: 0, alive: true, pos: [0, 0, 0] }], inputs: {} },
        rule: { state: {}, botGoal: () => currentGoal },
      },
    },
  };
  function MockBrain() {
    this.a = actor;
    this.mode = 'fight';
    this.dodgeCd = 0;
    this.jumpCd = 0;
    this._terrainStrafeFlipCd = 0.25;
    this._terrainFlipDecayTick = 4;
  }
  MockBrain.prototype.update = function (dt) {
    observed.push({ action: this._rankedAction, carry: this._rankedObjectiveCarry });
    this._terrainStrafeFlipCd = 0.23;
    this._terrainFlipDecayTick = 5;
    this._tail(dt, makeVec(0, 0, 1), 0, 0, 6, true, actor.intent);
  };
  MockBrain.prototype._steer = function () { const v = makeVec(0, 0, 1); v.lengthSq = () => v.x*v.x + v.y*v.y + v.z*v.z; return v; };
  MockBrain.prototype._tail = function () {};
  const uninstall = installRankedBots({ G, BotBrain: MockBrain });
  try {
    const brain = new MockBrain();
    brain.update(1 / 60);
    assert.deepEqual(observed[0], { action: 'carry', carry: true });
    assert.equal(brain._terrainFlipDecayTick, 4, '_terrainFlipDecayTick must be restored before steerRanked');

    currentGoal = null;
    brain.update(1 / 60);
    assert.deepEqual(observed[1], { action: null, carry: false }, 'null botGoal must clear stale _rankedAction and _rankedObjectiveCarry');
    assert.equal(brain._rankedAction, null);
    assert.equal(brain._rankedObjectiveCarry, false);
  } finally {
    uninstall();
  }
});

test('R4-28: aborting cover bomb hold explicitly cancels sub-ready state so airborne/timeout abort never triggers throw', () => {
  const gWall = { physics: { segment: () => ({ hit: false, dist: Infinity }) } };
  let cancelCalls = 0;
  const actor = {
    alive: true, grounded: true, ink: 100, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 },
    weaponRunner: {
      rolling: false, streaming: false, aimingSub: true,
      s3SubReady: { age: 0.16, pending: false, minimum: 0.1 },
      cancelPendingInput() {
        cancelCalls++;
        this.s3SubReady = null;
        this.aimingSub = false;
      },
      catalogState: {},
    },
  };
  const brain = {
    mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0,
    _coverBomb: { phase: 'hold', yaw: 0, pitch: 0.48, holdT: 0.1, releaseT: 0 },
    _perception: { hasTarget: true, visible: false, hidden: true, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.35, muzzleClear: false, occluderBlock: 3 },
  };
  const it = { fire: false, sub: true, special: false, squid: false };

  // Leaving ground while holding cover bomb must call cancelPendingInput() before clearing it.sub
  actor.grounded = false;
  botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.equal(cancelCalls, 1, 'airborne abort must call weaponRunner.cancelPendingInput()');
  assert.equal(actor.weaponRunner.s3SubReady, null);
  assert.equal(actor.weaponRunner.aimingSub, false);
  assert.equal(it.sub, false);
  assert.equal(brain._coverBomb, null);
  assert.equal(brain.bombCd, 0);
});

test('R4-29: catalog Stringer lob uses charge-staged speed and invalidates _lobCache when charge stage changes', () => {
  const stringerWeapon = {
    id: 's3-stringer-normal',
    kind: 'catalog',
    sourceMainActor: 'WeaponStringerNormal',
    range: 25,
    projSpeed: 231,
    catalogRecord: {
      family: 'stringer',
      sourceActor: 'WeaponStringerNormal',
      matchmakingRange: 25,
      parameters: {
        spl__WeaponStringerParam: { ChargeParam: { ChargeFrameMinCharge: 8, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 60 } },
        spl__BulletStringerParam: {
          MoveParam: {
            SpawnSpeed: 0,
            SpawnSpeedMin: 1.5,
            SpawnSpeedMid: 2.1,
            SpawnSpeedMax: 3.85,
            GoStraightToBrakeStateFrame: 3,
            BrakeAirResist: 0.14,
            BrakeGravity: 0.08,
            FreeAirResist: 0.24,
            FreeGravity: 0.16,
            BrakeToFreeVelocityXZ: 0.2,
            BrakeToFreeVelocityY: 0.2,
          },
        },
      },
    },
  };
  const profile = deriveCombatBallistics(stringerWeapon);
  assert.equal(profile.lobPhysics.isStringer, true);
  assert.ok(Math.abs(profile.lobPhysics.spawnSpeedMid - 126) < 0.01);
  assert.ok(Math.abs(profile.lobPhysics.spawnSpeedMax - 231) < 0.01);

  const wallG = {
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= 8.0 && Math.max(a.z, b.z) >= 8.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (8.0 - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= 1.35) return false;
        }
        return true;
      },
    },
  };
  const snap = { muzzleClear: false };
  // Partial charge (charge=0.5 -> 126 m/s) cannot clear wall at z=8, h=2.4 to target at z=14
  const actor = { alive: true, grounded: true, pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: stringerWeapon, weaponRunner: { charging: true, charge: 0.5 } };
  const partialRes = evaluateLobClearance(wallG, actor, { x: 0, y: 0, z: 18.5 }, profile, snap, 0, 0.08);
  assert.equal(partialRes.canLob, false, 'partial-charge stringer must not be permitted using full-charge speed');

  // Same tick+1 (within 4-tick cache window), charge reaches 1.0 (231 m/s) -> cache invalidates via speedKey and clears wall
  actor.weaponRunner.charge = 1.0;
  const fullRes = evaluateLobClearance(wallG, actor, { x: 0, y: 0, z: 18.5 }, profile, snap, 1, 0.08);
  assert.equal(fullRes.canLob, true, 'full-charge stringer must invalidate _lobCache and allow valid lob');
});

test('R4-30: uncharged Stringer can start charging over low cover, holds through ramp-up, and cancels on impassable wall', () => {
  const stringerWeapon = {
    id: 's3-stringer-normal',
    kind: 'catalog',
    sourceMainActor: 'WeaponStringerNormal',
    range: 25,
    projSpeed: 231,
    catalogRecord: {
      family: 'stringer',
      sourceActor: 'WeaponStringerNormal',
      matchmakingRange: 25,
      parameters: {
        spl__WeaponStringerParam: { ChargeParam: { ChargeFrameMinCharge: 8, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 60 } },
        spl__BulletStringerParam: {
          MoveParam: {
            SpawnSpeed: 0,
            SpawnSpeedMin: 1.5,
            SpawnSpeedMid: 2.1,
            SpawnSpeedMax: 3.85,
            GoStraightToBrakeStateFrame: 3,
            BrakeAirResist: 0.14,
            BrakeGravity: 0.08,
            FreeAirResist: 0.24,
            FreeGravity: 0.16,
            BrakeToFreeVelocityXZ: 0.2,
            BrakeToFreeVelocityY: 0.2,
          },
        },
      },
    },
  };
  const profile = deriveCombatBallistics(stringerWeapon);
  const makeWallG = (wallH) => ({
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= 2.0 && Math.max(a.z, b.z) >= 2.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (2.0 - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= wallH) return false;
        }
        return true;
      },
      segment(_a, _b, out) {
        out.hit = true; out.dist = 2.0; out.block = 2; out.normal.set(0, 0, -1);
        return out;
      },
    },
  });

  // 1. Low cover (1.0m wall at z=2m, enemy at z=18m): uncharged Stringer evaluates full-charge potential and can start charging
  const lowWallG = makeWallG(1.0);
  const actor = {
    alive: true, grounded: true, groundTeam: 1, climbing: false, ground: { hit: true, grate: false },
    pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: stringerWeapon, weaponRunner: { charging: false, charge: 0 },
  };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 18 }, muzzleClear: false, occluderBlock: 2, occluderDist: 2.0 };
  const startLob = evaluateLobClearance(lowWallG, actor, snap.pos, profile, snap, 0, 0.10);
  const startPitch = startLob.lobPitch;
  assert.equal(startLob.canLob, true, 'uncharged Stringer must evaluate full-charge potential over low cover');

  const brain = { mode: 'fight', aimYaw: 0, aimPitch: startPitch, _coverTick: 1, _perception: snap };
  const itStart = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain, lowWallG, actor, 1 / 60, makeVec(), itStart, 0, startPitch, 18, 25, false);
  assert.equal(itStart.fire, true, 'uncharged Stringer must be allowed to press fire and start charging over low cover');

  // 2. Mid-charge (charge=0.4, past 0.45s hold): live speed cannot clear yet, but full-charge will -> must hold fire, not squid-cancel
  actor.weaponRunner = { charging: true, charge: 0.4 };
  brain._coverTick = 2;
  brain._lobChargeHoldT = 0.50;
  const itMid = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain, lowWallG, actor, 1 / 60, makeVec(), itMid, 0, startPitch, 18, 25, false);
  assert.equal(snap.canLobOverCover, false, 'mid-charge live speed must still report cannot-lob to prevent early wall release');
  assert.equal(itMid.fire, true, 'mid-charge Stringer must keep charging toward feasible full-charge lob');
  assert.equal(itMid.squid, false, 'must not squid-cancel a feasible Stringer charge halfway through');

  // 3. Full charge (charge=1.0): clears low cover cleanly
  actor.weaponRunner = { charging: true, charge: 1.0 };
  const fullLob = evaluateLobClearance(lowWallG, actor, snap.pos, profile, snap, 3, startPitch);
  assert.equal(fullLob.canLob, true, 'full-charge Stringer must clear low cover');

  // 4. Tall impassable wall (4.0m at z=2m): uncharged blocked AND mid-charge past 0.45s still squid-cancels
  const tallWallG = makeWallG(4.0);
  actor.weaponRunner = { charging: false, charge: 0 };
  const tallStart = evaluateLobClearance(tallWallG, actor, snap.pos, profile, snap, 4, 0.10);
  assert.equal(tallStart.canLob, false, 'impassable tall wall must still block uncharged Stringer');

  actor.weaponRunner = { charging: true, charge: 0.4 };
  brain._coverTick = 5;
  brain._lobChargeHoldT = 0.50;
  const itTall = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain, tallWallG, actor, 1 / 60, makeVec(), itTall, 0, 0.10, 18, 25, false);
  assert.equal(itTall.fire, false, 'impassable wall must still abort Stringer charge after 0.45s');
  assert.equal(itTall.squid, true, 'impassable wall on own ink must cleanly squid-cancel');
});

test('R4-31: Stringer unified catalog lob search covers elevated cover continuation, mid-charge-only arcs, and 71/72 -> 72/72 charge completion', () => {
  const triStringer = {
    id: 's3-stringer-normal',
    kind: 'catalog',
    sourceMainActor: 'WeaponStringerNormal',
    range: 25,
    projSpeed: 231,
    catalogRecord: {
      family: 'stringer',
      sourceActor: 'WeaponStringerNormal',
      matchmakingRange: 25,
      parameters: {
        spl__WeaponStringerParam: { ChargeParam: { ChargeFrameMinCharge: 8, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 72 } },
        spl__BulletStringerParam: {
          MoveParam: {
            SpawnSpeed: 0,
            SpawnSpeedMin: 1.5,
            SpawnSpeedMid: 2.1,
            SpawnSpeedMax: 3.85,
            GoStraightToBrakeStateFrame: 3,
            BrakeAirResist: 0.14,
            BrakeGravity: 0.08,
            FreeAirResist: 0.24,
            FreeGravity: 0.16,
            BrakeToFreeVelocityXZ: 0.2,
            BrakeToFreeVelocityY: 0.2,
          },
        },
      },
    },
  };
  const profile = deriveCombatBallistics(triStringer);
  const makeWallG = (wallZ, wallH) => ({
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= wallZ && Math.max(a.z, b.z) >= wallZ && Math.abs(b.z - a.z) > 1e-6) {
          const t = (wallZ - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= wallH) return false;
        }
        return true;
      },
      segment(_a, _b, out) {
        out.hit = true; out.dist = wallZ; out.block = 2; out.normal.set(0, 0, -1);
        return out;
      },
    },
  });

  // 1. Same muzzleY/distance/pitch search between uncharged start and mid-charge continuation (1.2m wall at 1m, target at 15.25m, +2m up)
  const g1 = makeWallG(1.0, 1.2);
  const actor1 = {
    alive: true, grounded: true, groundTeam: 1, climbing: false, ground: { hit: true, grate: false },
    pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: triStringer, weaponRunner: { charging: false, charge: 0 },
  };
  const snap1 = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 2.0, z: 15.25 }, muzzleClear: false, occluderBlock: 2, occluderDist: 1.0 };
  const start1 = evaluateLobClearance(g1, actor1, snap1.pos, profile, snap1, 0, 0.05);
  assert.equal(start1.canLob, true, 'uncharged Stringer finds elevated cover lob');
  actor1.weaponRunner = { charging: true, charge: 0.35 };
  const brain1 = { mode: 'fight', aimYaw: 0, aimPitch: 0.05, _coverTick: 1, _lobChargeHoldT: 0.50, _perception: snap1 };
  const it1 = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain1, g1, actor1, 1 / 60, makeVec(), it1, 0, 0.05, 15.25, 25, false);
  assert.equal(it1.fire, true, 'continuation must use identical muzzleY/pitch search and hold charge');
  assert.equal(it1.squid, false);

  // 2. Mid-charge-only lob (6m wall h=1.12m, target at 11m same height, pitch=0): full-charge overshoots, mid-charge clears
  const g2 = makeWallG(6.0, 1.12);
  const actor2 = {
    alive: true, grounded: true, groundTeam: 1, climbing: false, ground: { hit: true, grate: false },
    pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: triStringer, weaponRunner: { charging: false, charge: 0 },
  };
  const snap2 = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 11.0 }, muzzleClear: false, occluderBlock: 2, occluderDist: 6.0 };
  const start2 = evaluateLobClearance(g2, actor2, snap2.pos, profile, snap2, 0, 0);
  assert.equal(start2.canLob, true, 'uncharged Stringer must permit starting charge when mid-charge lob clears cover');

  // 3. 71/72 -> 72/72 continuity: charge=71/72 (> 0.98) must NOT squid-cancel 1 frame before full charge
  const g3 = makeWallG(1.0, 1.4);
  const actor3 = {
    alive: true, grounded: true, groundTeam: 1, climbing: false, ground: { hit: true, grate: false },
    pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: triStringer, weaponRunner: { charging: true, charge: 71 / 72 },
  };
  const snap3 = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 10.5, z: 27.0 }, muzzleClear: false, occluderBlock: 2, occluderDist: 1.0 };
  const brain3 = { mode: 'fight', aimYaw: 0, aimPitch: 0.178, _coverTick: 0, _lobChargeHoldT: 0.90, _perception: snap3 };
  const it3 = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain3, g3, actor3, 1 / 60, makeVec(), it3, 0, 0.178, 27.0, 25, false);
  assert.equal(snap3.canLobOverCover, false, '71/72 live speed does not clear yet');
  assert.equal(it3.fire, true, '71/72 charge must keep holding for final frame instead of cancelling at 98%');
  assert.equal(it3.squid, false);
  actor3.weaponRunner.charge = 1.0;
  const full3 = evaluateLobClearance(g3, actor3, snap3.pos, profile, snap3, 1, 0.178);
  assert.equal(full3.canLob, true, '72/72 full charge clears cover');
});

test('R4-32: Stringer releases cleanly during valid mid-charge-only lob window without overshooting into squid-cancel', () => {
  const triStringer = {
    id: 's3-stringer-normal',
    kind: 'catalog',
    sourceMainActor: 'WeaponStringerNormal',
    range: 25,
    projSpeed: 231,
    catalogRecord: {
      family: 'stringer',
      sourceActor: 'WeaponStringerNormal',
      matchmakingRange: 25,
      parameters: {
        spl__WeaponStringerParam: { ChargeParam: { ChargeFrameMinCharge: 8, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 72 } },
        spl__BulletStringerParam: {
          MoveParam: {
            SpawnSpeed: 0,
            SpawnSpeedMin: 1.5,
            SpawnSpeedMid: 2.1,
            SpawnSpeedMax: 3.85,
            GoStraightToBrakeStateFrame: 3,
            BrakeAirResist: 0.14,
            BrakeGravity: 0.08,
            FreeAirResist: 0.24,
            FreeGravity: 0.16,
            BrakeToFreeVelocityXZ: 0.2,
            BrakeToFreeVelocityY: 0.2,
          },
        },
      },
    },
  };
  const profile = deriveCombatBallistics(triStringer);
  const makeWallG = (wallZ, wallH) => ({
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= wallZ && Math.max(a.z, b.z) >= wallZ && Math.abs(b.z - a.z) > 1e-6) {
          const t = (wallZ - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= wallH) return false;
        }
        return true;
      },
      segment(_a, _b, out) {
        out.hit = true; out.dist = wallZ; out.block = 2; out.normal.set(0, 0, -1);
        return out;
      },
    },
  });

  // 11m target behind 6m wall (h=1.12m): mid-charge clears cover, full-charge overshoots
  const wallG = makeWallG(6.0, 1.12);
  const actor = {
    alive: true, grounded: true, groundTeam: 1, climbing: false, ground: { hit: true, grate: false },
    pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: triStringer, weaponRunner: { charging: false, charge: 0 },
  };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 11.0 }, muzzleClear: false, occluderBlock: 2, occluderDist: 6.0 };
  const brain = { mode: 'fight', aimYaw: 0, aimPitch: 0.16, _coverTick: 0, _perception: snap };

  let releasedAtFrame = -1;
  let squidCancelled = false;
  for (let f = 0; f <= 60; f++) {
    brain._coverTick = f;
    const it = { fire: true, sub: false, special: false, squid: false };
    const aim = botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), it, 0, 0, 11.0, 25, false);
    if (aim && Number.isFinite(aim.wantPitch)) {
      brain.aimPitch += (aim.wantPitch - brain.aimPitch) * 0.45;
    }
    if (it.squid) { squidCancelled = true; break; }
    if (!actor.weaponRunner.charging) {
      if (it.fire) { actor.weaponRunner.charging = true; actor.weaponRunner.charge = 1 / 72; }
    } else if (!it.fire) {
      assert.equal(canCatalogLobAtPitch(wallG, actor, snap.pos, profile, brain.aimPitch), true, 'release frame live trajectory must clear cover');
      releasedAtFrame = f;
      break;
    } else {
      actor.weaponRunner.charge = Math.min(1, actor.weaponRunner.charge + 1 / 72);
    }
  }
  assert.equal(squidCancelled, false, 'mid-charge-only Stringer lob must never overshoot into squid-cancel');
  assert.ok(releasedAtFrame >= 30 && releasedAtFrame <= 45, `expected clean mid-charge release around 30..45F, got ${releasedAtFrame}`);

  // Negative guards:
  // (a) Unconverged aimPitch at 30F must hold fire
  actor.weaponRunner = { charging: true, charge: 30 / 72 };
  brain.aimPitch = 0.0;
  brain._coverTick = 100;
  const itHold = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), itHold, 0, 0, 11.0, 25, false);
  assert.equal(itHold.fire, true, 'must hold charge while aimPitch is not converged');

  // (b) Unoccluded Stringer (muzzleClear === true) must not be early-released
  const openSnap = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 13.0 }, muzzleClear: true, occluderBlock: -1, occluderDist: Infinity };
  brain._perception = openSnap;
  brain.aimPitch = 0.08;
  brain._coverTick = 101;
  const itOpen = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), itOpen, 0, 0.08, 13.0, 25, false);
  assert.equal(itOpen.fire, true, 'unoccluded Stringer must keep normal distance-based charge');
});

test('R4-33: botCoverPostCombat adopts lower verified lobPitch, waits when curPitch is too high, and enforces cached lobPitch', () => {
  const slosherWeapon = {
    id: 'slosher',
    kind: 'catalog',
    sourceMainActor: 'WeaponSlosherStrong',
    range: 14,
    catalogRecord: {
      family: 'slosher',
      sourceActor: 'WeaponSlosherStrong',
      matchmakingRange: 14,
      parameters: {
        UnitGroupParam: {
          Unit: [{
            SpawnSpeedGround: 1.22,
            AddSpawnSpeedYRateByXZ: 0.1,
            SpawnRotateXDegree: 0,
            MoveParam: {
              GoStraightToBrakeStateFrame: 2,
              GoStraightStateEndMaxSpeed: 10,
              BrakeToFreeStateFrame: 1,
              BrakeAirResist: 0.10,
              BrakeGravity: 0.04,
              FreeAirResist: 0.12,
              FreeGravity: 0.05,
              BrakeToFreeVelocityXZ: 20,
              BrakeToFreeVelocityY: 10,
            },
          }],
        },
      },
    },
  };
  const wallG = {
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= 2.5 && Math.max(a.z, b.z) >= 2.5 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (2.5 - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= 1.5) return false;
        }
        return true;
      },
      segment(_a, _b, out) {
        out.hit = true; out.dist = 2.5; out.block = 1; out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const actor = { alive: true, grounded: true, pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: slosherWeapon, weaponRunner: {} };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 10.0 }, muzzleClear: false, occluderBlock: 1, occluderDist: 2.5 };
  const brain = { mode: 'fight', aimYaw: 0, aimPitch: 0.60, _coverTick: 0, _perception: snap };

  // Proposed wantPitch=0.60 fails; verified lower candidate 0.45 succeeds -> must adopt 0.45 and hold fire while curPitch settles down
  const itWait = { fire: true, sub: false, special: false, squid: false };
  const aimWait = botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), itWait, 0, 0.60, 10.0, 14, false);
  assert.ok(aimWait && Math.abs(aimWait.wantPitch - 0.45) < 1e-4, `must adopt lower verified lobPitch 0.45, got ${aimWait?.wantPitch}`);
  assert.equal(itWait.fire, false, 'must hold fire while curPitch (0.60) is above verified lobPitch (0.45)');
  assert.ok(brain._lobAimWaitT > 0);

  // Cache-hit tick (tick=1, age<4) with elevated wantPitch=0.60 still enforces cached 0.45 and waits until curPitch settles
  brain._coverTick = 1;
  const itCache = { fire: true, sub: false, special: false, squid: false };
  const aimCache = botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), itCache, 0, 0.60, 10.0, 14, false);
  assert.ok(aimCache && Math.abs(aimCache.wantPitch - 0.45) < 1e-4, 'cached lobPitch must override higher wantPitch');
  assert.equal(itCache.fire, false);

  // Once aimPitch converges downward to 0.45, fire is permitted
  brain.aimPitch = 0.45;
  brain._coverTick = 4;
  const itFire = { fire: true, sub: false, special: false, squid: false };
  const aimFire = botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), itFire, 0, 0.60, 10.0, 14, false);
  assert.ok(aimFire && Math.abs(aimFire.wantPitch - 0.45) < 1e-4);
  assert.equal(itFire.fire, true, 'fire permitted once curPitch converges downward to verified lobPitch');
  assert.equal(brain._lobAimWaitT, 0);
});

test('R4-34: uncommitted cover-bomb holds cancel s3SubReady on ranked reset, target loss, _footPaint, and aim-phase aborts while preserving confirmed release', () => {
  const makeState = (phase = 'aim', pending = false) => {
    let cancelCalls = 0;
    const intent = { fire: false, sub: true, special: false, squid: false };
    const actor = {
      alive: true, grounded: true, climbing: false, ink: 100, pos: { x: 0, y: 0, z: 0 },
      weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 },
      intent,
      weaponRunner: {
        aimingSub: true,
        s3SubReady: { age: 0.08, pending, minimum: 0.1 },
        cancelPendingInput() {
          cancelCalls++;
          this.s3SubReady = null;
          this.aimingSub = false;
        },
      },
    };
    const brain = {
      a: actor, mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0, target: { alive: true, pos: { x: 0, y: 0, z: 10 } },
      _coverTargetRef: null,
      _coverBomb: { phase, yaw: 0, pitch: 0.48, holdT: 0.05, releaseT: 0, targetX: 0, targetY: 0, targetZ: 10 },
      _perception: { hasTarget: true, visible: false, hidden: true, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.35 },
    };
    brain._coverTargetRef = brain.target;
    return { actor, brain, intent, getCancelCalls: () => cancelCalls };
  };

  // 1. Ranked objective handoff (botCoverResetSteerState) cancels uncommitted 'aim' hold
  const s1 = makeState('aim', false);
  botCoverResetSteerState(s1.brain);
  assert.equal(s1.getCancelCalls(), 1, 'botCoverResetSteerState must cancel s3SubReady on uncommitted aim hold');
  assert.equal(s1.brain._coverBomb, null);
  assert.equal(s1.actor.weaponRunner.s3SubReady, null);

  // 2. Confirmed 'release' throw with pending=true must NOT be cancelled by reset or target loss
  const s2 = makeState('release', true);
  botCoverResetSteerState(s2.brain);
  assert.equal(s2.getCancelCalls(), 0, 'confirmed release throw must not be cancelled');
  assert.equal(s2.actor.weaponRunner.s3SubReady.pending, true);

  // 3. Target loss in botCoverUpdatePerception cancels uncommitted 'aim' hold
  const s3 = makeState('aim', false);
  s3.brain._perception = null;
  s3.brain.target = null;
  botCoverUpdatePerception(s3.brain, { physics: { segment: (_a, _b, out) => { out.hit = false; return out; } } }, s3.actor, 1 / 60);
  assert.equal(s3.getCancelCalls(), 1, 'target loss must cancel uncommitted cover bomb hold');
  assert.equal(s3.brain._coverBomb, null);

  // 4. _footPaint clobbering it.sub = false before _tail cancels uncommitted 'aim' hold in botCoverPreTailClearance
  const s4 = makeState('aim', false);
  s4.intent.sub = false;
  botCoverPreTailClearance(s4.brain, { physics: {} }, s4.actor, 1 / 60, makeVec(), s4.intent);
  assert.equal(s4.getCancelCalls(), 1, 'botCoverPreTailClearance must cancel uncommitted cover bomb when it.sub was cleared');
  assert.equal(s4.brain._coverBomb, null);

  // 5. Real 'aim'-phase abort on climbing/special in evaluateCoverBombTactic cancels s3SubReady
  const s5 = makeState('aim', false);
  s5.actor.climbing = true;
  evaluateCoverBombTactic(s5.brain, { physics: {} }, s5.actor, s5.brain._perception, s5.intent, 1 / 60);
  assert.equal(s5.getCancelCalls(), 1, 'climbing abort during phase=aim must cancel s3SubReady');
  assert.equal(s5.brain._coverBomb, null);
  assert.equal(s5.intent.sub, false);
});

test('R4-35: cover bomb re-validates live release position, velocity, and throwVelocity before committing throw', () => {
  const gWall = {
    physics: {
      segment(a, b, out) {
        const r = out || { normal: makeVec() };
        if (Math.min(a.z, b.z) <= 5.0 && Math.max(a.z, b.z) >= 5.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (5.0 - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= 2.2) {
            r.hit = true; r.dist = 5.0; r.block = 3; r.normal.set(0, 0, -1);
            return r;
          }
        }
        r.hit = false; r.dist = Infinity; r.block = -1; r.normal.set(0, 0, 0);
        return r;
      },
    },
  };
  const makeBombCase = () => {
    let cancelCalls = 0;
    const actor = {
      alive: true, grounded: true, ink: 100, pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 },
      weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 },
      weaponRunner: {
        aimingSub: false, s3SubReady: null,
        cancelPendingInput() { cancelCalls++; this.s3SubReady = null; this.aimingSub = false; },
      },
    };
    const brain = {
      mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0,
      _perception: { hasTarget: true, visible: false, hidden: true, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.35, muzzleClear: false, occluderBlock: 3 },
    };
    const it = { fire: false, sub: false, special: false, squid: false };
    return { actor, brain, it, getCancelCalls: () => cancelCalls };
  };

  // Case A: Position shift closer to wall before release -> release arc clips wall -> abort & refund bombCd
  const cA = makeBombCase();
  const pA = evaluateCoverBombTactic(cA.brain, gWall, cA.actor, cA.brain._perception, cA.it, 1 / 60);
  assert.ok(Number.isFinite(pA) && cA.brain._coverBomb?.phase === 'aim');
  cA.actor.pos.z = 4.2; // moved right up against the 2.2m wall at z=5
  cA.actor.weaponRunner.aimingSub = true;
  cA.actor.weaponRunner.s3SubReady = { age: 0.1, pending: false };
  cA.brain.aimYaw = cA.brain._coverBomb.yaw;
  cA.brain.aimPitch = cA.brain._coverBomb.pitch;
  evaluateCoverBombTactic(cA.brain, gWall, cA.actor, cA.brain._perception, cA.it, 1 / 60);
  assert.equal(cA.getCancelCalls(), 1, 'moved-behind-wall release must cancel s3SubReady');
  assert.equal(cA.brain._coverBomb, null);
  assert.equal(cA.brain.bombCd, 0, 'aborted release must not consume bombCd');

  // Case B: High lateral velocity at release -> landing shifts >3.2m off target -> abort & refund bombCd
  const cB = makeBombCase();
  const pB = evaluateCoverBombTactic(cB.brain, gWall, cB.actor, cB.brain._perception, cB.it, 1 / 60);
  assert.ok(Number.isFinite(pB) && cB.brain._coverBomb?.phase === 'aim');
  cB.actor.vel.x = 12; // lateral throw drift
  cB.actor.weaponRunner.aimingSub = true;
  cB.actor.weaponRunner.s3SubReady = { age: 0.1, pending: false };
  cB.brain.aimYaw = cB.brain._coverBomb.yaw;
  cB.brain.aimPitch = cB.brain._coverBomb.pitch;
  evaluateCoverBombTactic(cB.brain, gWall, cB.actor, cB.brain._perception, cB.it, 1 / 60);
  assert.equal(cB.getCancelCalls(), 1, 'velocity-shifted off-target release must cancel s3SubReady');
  assert.equal(cB.brain._coverBomb, null);
  assert.equal(cB.brain.bombCd, 0);
});

test('R4-36: rankedUpdate preserves adopted native movement/cooldown progress on dodgedThisTick while restoring before steerRanked on non-dodge ticks', async () => {
  const { installRankedBots } = await import('../runtime/ranked/bots.mjs');
  let steerCalls = 0;
  let observedBeforeSteer = null;
  let doDodge = true;
  const actor = {
    slot: 0, team: 0, alive: true, grounded: true, hp: 70, ink: 100,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { kind: 'shooter', range: 12 },
    weaponRunner: {},
    intent: { move: makeVec(0, 0, 0), fire: false, sub: false, special: false, squid: false, jump: false, throw: false },
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    match: {
      ranked: {
        mode: 'zones',
        frame: { actors: [{ id: '0:0', team: 0, alive: true, pos: [0, 0, 0] }], inputs: {} },
        rule: { state: {}, botGoal: () => ({ action: 'paint', pos: [0, 0, 15] }) },
      },
    },
  };
  function MockBrain() {
    this.a = actor;
    this.mode = 'fight';
    this.dodgeCd = 0;
    this.jumpCd = 0.50;
    this._lastStepX = 1.0;
    this._lastStepZ = 2.0;
    this.noProg = 0.15;
    this._wallEscapeT = 0.30;
    this._wallHoldT = 0.25;
    this._terrainStrafeFlipCd = 0.20;
    this._terrainFlipDecayTick = 9;
  }
  MockBrain.prototype.update = function (dt) {
    this._lastStepX = 1.5;
    this._lastStepZ = 2.5;
    this.noProg = 0;
    this._wallEscapeT = 0.25;
    this._wallHoldT = 0.20;
    this._terrainStrafeFlipCd = 0.15;
    this._terrainFlipDecayTick = 10;
    this.jumpCd = 0.35;
    if (doDodge) {
      this.dodgeCd = 2.0;
      actor.intent.jump = true;
    } else {
      actor.intent.jump = false;
    }
    this._tail(dt, makeVec(0.8, 0, 0.6), 0, 0, 10, true, actor.intent);
  };
  MockBrain.prototype._steer = function () {
    steerCalls++;
    observedBeforeSteer = {
      wallEscapeT: this._wallEscapeT,
      wallHoldT: this._wallHoldT,
      flipCd: this._terrainStrafeFlipCd,
      flipTick: this._terrainFlipDecayTick,
      jumpCd: this.jumpCd,
    };
    const v = makeVec(0, 0, 1); v.lengthSq = () => v.x*v.x + v.y*v.y + v.z*v.z; return v;
  };
  MockBrain.prototype._tail = function () {};
  const uninstall = installRankedBots({ G, BotBrain: MockBrain });
  try {
    // Tick 1: dodgedThisTick early return preserves adopted native progress & cooldowns
    const brain = new MockBrain();
    brain.update(0.05);
    assert.equal(steerCalls, 0, 'dodgedThisTick must skip steerRanked');
    assert.equal(brain._lastStepX, 1.5);
    assert.equal(brain._lastStepZ, 2.5);
    assert.equal(brain.noProg, 0);
    assert.equal(brain._wallEscapeT, 0.25);
    assert.equal(brain._wallHoldT, 0.20);
    assert.equal(brain._terrainStrafeFlipCd, 0.15);
    assert.equal(brain._terrainFlipDecayTick, 10);
    assert.equal(brain.jumpCd, 0.35);

    // Tick 2: non-dodge tick restores pre-native state before steerRanked (no double decay)
    doDodge = false;
    brain._wallEscapeT = 0.30;
    brain._wallHoldT = 0.25;
    brain._terrainStrafeFlipCd = 0.20;
    brain._terrainFlipDecayTick = 9;
    brain.jumpCd = 0.50;
    brain.update(0.05);
    assert.equal(steerCalls, 1);
    assert.equal(observedBeforeSteer.wallEscapeT, 0.30);
    assert.equal(observedBeforeSteer.wallHoldT, 0.25);
    assert.equal(observedBeforeSteer.flipCd, 0.20);
    assert.equal(observedBeforeSteer.flipTick, 9);
    assert.ok(Math.abs(observedBeforeSteer.jumpCd - 0.45) < 1e-6);
  } finally {
    uninstall();
  }
});

test('R4-37: open unlaunched Brella canopy stays protected during PEEK_OUT and SHOOT re-peek while preserving intentional release and launched suppression', () => {
  const G = {
    physics: {
      los: () => true,
      segment: (_a, _b, out) => { out.hit = false; out.dist = Infinity; return out; },
    },
    level: {
      blocks: [{ solid: true, center: { x: 0, y: 1.0, z: 2.0 }, half: { x: 0.8, y: 1.0, z: 0.3 }, axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }], aabbMax: { x: 0.8, y: 2.0, z: 2.3 } }],
      groundHeight: () => 0,
    },
  };
  const actor = { alive: true, grounded: true, hp: 100, ink: 80, pos: { x: 0, y: 0, z: 0 }, weaponRunner: {} };
  const profile = { family: 'brella', isChargeWeapon: false, isLobCapable: false, effectiveRange: 11 };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 8 }, muzzleClear: false, occluderBlock: 0, occluderDist: 2.0 };
  const brain = { mode: 'fight' };

  // 1. OPEN -> PEEK_OUT tick 1 & tick 2 with open unlaunched canopy
  const it1 = { fire: true, sub: false, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(), it1, snap, profile, { brellaCanopyOpen: true });
  assert.equal(brain._coverState.state, 'PEEK_OUT');
  assert.equal(it1.fire, true);

  const it2 = { fire: true, sub: false, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(), it2, snap, profile, { brellaCanopyOpen: true });
  assert.equal(brain._coverState.state, 'PEEK_OUT');
  assert.equal(it2.fire, true, 'PEEK_OUT must keep open unlaunched Brella canopy raised');
  assert.equal(brain._coverState.suppressFire, false);

  // 2. SHOOT with shotBlocked must keep open unlaunched Brella canopy raised
  brain._coverState.state = 'SHOOT';
  brain._coverState.stateT = 0.05;
  const itShoot = { fire: true, sub: false, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(), itShoot, snap, profile, { brellaCanopyOpen: true });
  assert.equal(itShoot.fire, true, 'SHOOT re-peek must keep open unlaunched Brella canopy raised');
  assert.equal(brain._coverState.suppressFire, false);

  // 3. Weapon-intentional release (it.fire === false) must remain false
  const itRel = { fire: false, sub: false, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(), itRel, snap, profile, { brellaCanopyOpen: true });
  assert.equal(itRel.fire, false, 'must never force it.fire=true when weapon intentionally released');

  // 4. Launched/closed Brella (brellaCanopyOpen: false) is suppressed normally in PEEK_OUT
  const itClosed = { fire: true, sub: false, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(), itClosed, snap, profile, { brellaCanopyOpen: false });
  assert.equal(itClosed.fire, false, 'launched/closed Brella must still be wall-clip suppressed');
  assert.equal(brain._coverState.suppressFire, true);
});
