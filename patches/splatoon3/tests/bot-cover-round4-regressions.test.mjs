import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  botCoverPostCombat,
  botCoverRankedDuelParams,
  botCoverTailFireGuard,
  botCoverResetSteerState,
} from '../runtime/bot-cover-combat.mjs';
import { evaluateCoverPeek } from '../runtime/bot-cover-peek.mjs';
import { evaluateElevationPosture, selectTacticalRetreatGoal } from '../runtime/bot-cover-terrain.mjs';
import { deriveCombatBallistics, applyAntiJitterDamping } from '../runtime/bot-cover-ballistics.mjs';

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

test('R4-1: botCoverPostCombat does not pollute snap.muzzleClear when !snap.visible and preserves Brella canopy & close visible melee', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      segment: (_a, _b, out) => {
        out.hit = false;
        out.dist = Infinity;
        return out;
      },
      los: () => true,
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
  const brain = {
    mode: 'fight',
    _perception: snap,
    _coverTick: 1,
    aimYaw: 0,
    aimPitch: 0,
  };
  const brellaActor = {
    alive: true,
    grounded: true,
    hp: 100,
    ink: 80,
    pos: makeVec(0, 0, 0),
    weapon: { id: 's3-shelter-normal', family: 'brella', range: 11 },
    weaponRunner: { catalogState: { canopyOpen: true } },
  };
  const it = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(brain, G, brellaActor, 1 / 60, makeVec(0, 0, 0), it, 0, 0, 8, 11, true);
  assert.equal(snap.muzzleClear, true, 'must never overwrite snap.muzzleClear when !snap.visible');
  assert.equal(it.fire, true, 'open Brella canopy must not have fire suppressed');
});

test('R4-2: botCoverTailFireGuard preserves downward out-of-range paint and emergency enemy-ink foot clearing while blocking wall slams', () => {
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

  // Emergency enemy-ink foot clearing (groundTeam=2, aimPitch=-0.30)
  const actorEnemyInk = { ...actor, groundTeam: 2 };
  const snapClose = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 8 } };
  const brainFoot = { mode: 'fight', _perception: snapClose, aimYaw: 0, aimPitch: -0.3 };
  const itFoot = { fire: true, squid: false };
  botCoverTailFireGuard(brainFoot, G, actorEnemyInk, itFoot, 8, 1 / 60);
  assert.equal(itFoot.fire, true, 'downward enemy-ink foot clearing must not be suppressed');

  // Direct combat wall slam still blocked
  const brainSlam = { mode: 'fight', _perception: snapClose, aimYaw: 0, aimPitch: 0 };
  const itSlam = { fire: true, squid: false };
  botCoverTailFireGuard(brainSlam, G, actor, itSlam, 8, 1 / 60);
  assert.equal(itSlam.fire, false, 'direct combat wall slam must remain blocked');
});

test('R4-3: Ranked active objective push releases frontline high-ground hold (< 15m) while keeping long-range anchor (>= 15m)', () => {
  const G = { level: { groundHeight: () => 4.0 }, physics: { los: () => true } };
  const snap = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 10 } };
  const actor = { alive: true, grounded: true, hp: 100, hpMax: 100, pos: makeVec(0, 4, 0), vel: makeVec(0, 0, 0) };

  const brainFront = { strafe: 1 };
  const heldFront = evaluateElevationPosture(brainFront, G, actor, snap, makeVec(0, 0, 1), 10, 12.9, 1 / 60, false, true, 'paint');
  assert.equal(heldFront, false, 'frontline weapon (<15m) must not be clamped to high ground during Ranked paint push');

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

test('R4-6: applyAntiJitterDamping bypasses close-quarters CQC (< 3.5m) while keeping >= 3.5m 0.70s dwell', () => {
  const brain = {};
  const actor = { pos: makeVec(0, 0, 0) };
  const snapClose = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 2.5 } };
  const mv = makeVec(1, 0, 0);
  applyAntiJitterDamping(brain, 1 / 60, mv, snapClose, actor, false);
  mv.set(-1, 0, 0);
  const damped = applyAntiJitterDamping(brain, 1 / 60, mv, snapClose, actor, false);
  assert.equal(damped, false, 'CQC (< 3.5m) lateral reversal must not be locked');
  assert.ok(mv.x < -0.9, 'CQC reversal vector must be preserved');
});

test('R4-7: ranked/bots.mjs caches nonNegativeRouteCosts & unreachable pairs only on standard NavGraph and checks alreadyRiding before needPath', () => {
  const src = readFileSync(new URL('../runtime/ranked/bots.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes('_nonNegGraphMemo = new WeakMap()'), 'must memoize standard NavGraph non-negativity');
  assert.ok(src.includes('_unreachableGraphMemo = new WeakMap()'), 'must memoize unreachable standard NavGraph pairs');
  assert.ok(src.includes("typeof nav.withPathMemo === 'function'"), 'must restrict caching to standard immutable NavGraph');
  const ridingIdx = src.indexOf('const alreadyRiding = towerPlatformAction');
  const needPathIdx = src.indexOf('const needPath = !alreadyRiding &&');
  assert.ok(ridingIdx > 0 && needPathIdx > ridingIdx, 'alreadyRiding must be evaluated before needPath');
  assert.ok(src.includes('botCoverResetSteerState(this);'), 'steerRanked handoff must clear stale cover state');
});

test('R4-8: evaluateCoverPeek does not reset lockT during SHOOT so holdDuelLock stays bounded across cycles', () => {
  const brain = {
    _coverState: {
      state: 'SHOOT',
      stateT: 0.1,
      lockT: 0.9,
      hasPeek: true,
      peekX: 0,
      peekZ: 0,
      hasHide: true,
      hideX: -1,
      hideZ: 0,
      occluderBlock: -1,
      edgeSide: 1,
      holdDuelLock: false,
      burstWindow: 0.65,
    },
  };
  const actor = { alive: true, hp: 100, ink: 100, pos: makeVec(0, 0, 0), weapon: { family: 'shooter' } };
  const snap = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 8 }, lastSeenAge: 0 };
  const G = { PLAYER: { hp: 100, inkMax: 100 }, physics: {}, level: {} };
  const profile = deriveCombatBallistics(actor.weapon);
  const st = evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(0, 0, 0), { fire: true }, snap, profile, { isRanked: true });
  assert.ok(st.lockT >= 0.89, `SHOOT must not reset lockT to 0 (got ${st.lockT})`);
});
