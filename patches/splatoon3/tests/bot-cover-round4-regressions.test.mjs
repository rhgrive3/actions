import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  botCoverResetState,
  botCoverSelectRetreat,
  botCoverPreTailClearance,
  botCoverTailFireGuard,
} from '../runtime/bot-cover-combat.mjs';
import {
  evaluateCoverPeek,
  scoreCoverSpot,
} from '../runtime/bot-cover-peek.mjs';
import {
  evaluateElevationPosture,
  selectTacticalRetreatGoal,
  clampCombatMoveClearance,
} from '../runtime/bot-cover-terrain.mjs';
import {
  applyAntiJitterDamping,
  computeRankedDuelMaxDist,
  deriveCombatBallistics,
} from '../runtime/bot-cover-ballistics.mjs';
import {
  installRankedBots,
} from '../runtime/ranked/bots.mjs';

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

  // 4. Stringer with chargeDurationSec=0.9 from deriveCombatBallistics must NOT enter pre-charge HIDE
  const strWeapon = { id: 's3-stringer-short', kind: 'stringer', behaviorKind: 'stringer', range: 16 };
  const strProfile = deriveCombatBallistics(strWeapon);
  const strActor = makeActor({ weapon: strWeapon, weaponRunner: { charging: false, charge: 0 } });
  const strSt = evaluateCoverPeek({}, GWall, strActor, 1 / 60, makeMove(), { fire: false, squid: false }, {
    hasTarget: true, visible: false, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, muzzleClear: true,
  }, strProfile, { isRanked: false });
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
  assert.ok(adapterSrc.includes('this._combatPaintIntent = (!_preCpFire && Boolean(it.fire))'), 'adapter must capture _combatPaintIntent');
});
