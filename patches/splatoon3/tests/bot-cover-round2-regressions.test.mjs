import test from 'node:test';
import assert from 'node:assert/strict';

import {
  deriveCombatBallistics,
  applyAntiJitterDamping,
} from '../runtime/bot-cover-ballistics.mjs';
import {
  evaluateCoverPeek,
  resetCoverPeekState,
} from '../runtime/bot-cover-peek.mjs';
import {
  botCoverPostCombat,
  botCoverPreTailClearance,
  botCoverTailFireGuard,
} from '../runtime/bot-cover-combat.mjs';
import {
  evaluateElevationPosture,
  clampCombatMoveClearance,
} from '../runtime/bot-cover-terrain.mjs';

function makeVec(x = 0, y = 0, z = 0) {
  return {
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
  };
}

test('R2-1: catalog brush is classified as lob-capable (never direct-fire wall-suppressed)', () => {
  const brushWeapon = { id: 's3-octobrush', family: 'brush', range: 9.2, flickSpeed: 16 };
  const profile = deriveCombatBallistics(brushWeapon);
  assert.equal(profile.family, 'brush');
  assert.equal(profile.ballisticKind, 'lob');
  assert.equal(profile.isLobCapable, true);
});

test('R2-2: applyAntiJitterDamping preserves wall/corner escape redirections when wallAdjusted or _wallHoldT > 0', () => {
  const brain = { mode: 'fight', _wallHoldT: 0 };
  const actor = { pos: makeVec(0, 0, 0) };
  const snap = { hasTarget: true, visible: true, pos: makeVec(0, 0, 10) };

  const move = makeVec(1, 0, 0);
  applyAntiJitterDamping(brain, 0.05, move, snap, actor, false);
  // Immediately reverse direction due to wall-clearance escape (< 0.70s dwell)
  move.set(-1, 0, 0);
  const damped = applyAntiJitterDamping(brain, 0.05, move, snap, actor, true);
  assert.equal(damped, false);
  assert.ok(move.x < -0.9, 'wall escape vector must not be overwritten back into the wall');

  // Also bypassed when _wallHoldT > 0
  brain._wallHoldT = 0.12;
  move.set(1, 0, 0);
  const damped2 = applyAntiJitterDamping(brain, 0.05, move, snap, actor, false);
  assert.equal(damped2, false);
  assert.ok(move.x > 0.9);
});

test('R2-3 & R2-4: botCoverTailFireGuard skips ranked objective mode, checks aim-cone for charge weapons, and avoids squid dip on grates/enemy ink', () => {
  const actor = {
    pos: makeVec(0, 2, 0),
    groundTeam: 0, // enemy/neutral ink
    ground: { hit: true, grate: true, block: 1 },
    weapon: { id: 'heavy-splatling', family: 'splatling', range: 18, chargeTime: 1.2 },
    weaponRunner: { streaming: true, charging: false, charge: 0 },
  };
  const G = { physics: { raycast: () => ({ hit: false }) }, match: {} };
  const snap = { hasTarget: true, visible: false, pos: makeVec(0, 2, 10) };

  // 1) mode === 'ranked': must NOT cancel objective fire
  const rankedBrain = { mode: 'ranked', aimYaw: 0, aimPitch: 0, _perception: snap };
  const itRanked = { fire: true, squid: false };
  botCoverTailFireGuard(rankedBrain, G, actor, itRanked, 10);
  assert.equal(itRanked.fire, true);
  assert.equal(itRanked.squid, false);

  // 2) mode === 'fight' aiming 180 deg away from occluded target: must NOT cancel
  const awayBrain = { mode: 'fight', aimYaw: Math.PI, aimPitch: 0, _perception: snap };
  const itAway = { fire: true, squid: false };
  botCoverTailFireGuard(awayBrain, G, actor, itAway, 10);
  assert.equal(itAway.fire, true);

  // 3) Transient !visible alone must NOT delete a paid Splatling stream
  const fightBrain = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: snap };
  const itTransient = { fire: true, squid: false };
  botCoverTailFireGuard(fightBrain, G, actor, itTransient, 10);
  assert.equal(itTransient.fire, true, 'transient !visible must preserve paid Splatling stream');
  assert.equal(itTransient.squid, false);

  // 4) Sustained close-range hard wall-clip (<= 2.5m for >= 0.20s): cancels without squid dip on grate, WITH squid dip on own solid ink
  const wallG = {
    physics: {
      segment: (_a, _b, out) => { out.hit = true; out.dist = 1.0; out.normal.set(0, 0, -1); out.point.set(0, 2.8, 1.0); return out; },
    },
    match: {},
  };
  const closeSnap = { hasTarget: true, visible: false, pos: makeVec(0, 2, 2.0) };
  const wallBrain = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: closeSnap, _streamWallClipT: 0.20 };
  const itGrate = { fire: true, squid: false };
  botCoverTailFireGuard(wallBrain, wallG, actor, itGrate, 2.0);
  assert.equal(itGrate.fire, false);
  assert.equal(itGrate.squid, false, 'must not force squid dip on grate or non-own ink');

  actor.groundTeam = 1;
  actor.ground.grate = false;
  const itOwn = { fire: true, squid: false };
  botCoverTailFireGuard(wallBrain, wallG, actor, itOwn, 2.0);
  assert.equal(itOwn.fire, false);
  assert.equal(itOwn.squid, true);
});

test('R2-5 & R2-7: high-ground ledge-drop clamp respects anti-jitter dwellT, and low-lip jump refuses deep drop ahead', () => {
  // High-ground ledge-drop clamp with dwellT < 0.70 must NOT flip brain.strafe
  const brain = {
    mode: 'fight',
    strafe: 1,
    _jitterState: { dwellT: 0.20 },
  };
  const actor = { pos: makeVec(0, 4, 0), vel: makeVec(0, 0, 0), grounded: true, alive: true };
  const snap = { hasTarget: true, visible: true, pos: makeVec(0, 1, 10), muzzleClear: true };
  const G = {
    level: {
      groundHeight: (x, z) => (Math.hypot(x, z) < 0.2 ? 4 : 0), // narrow pillar: all probes drop
    },
  };
  const move = makeVec(0, 0, 1);
  evaluateElevationPosture(brain, G, actor, snap, move, 10, 15, 0.05, false);
  assert.equal(brain.strafe, 1, 'strafe must not flip while jitter dwellT < 0.70');

  // Low-lip jump over a guardrail with deep drop ahead (aheadGy = 0.5 << py = 4.0) must NOT jump
  const brain2 = { mode: 'fight', jumpCd: 0 };
  const actor2 = { pos: makeVec(0, 4, 0), grounded: true };
  const G2 = {
    level: { groundHeight: () => 0.5 }, // deep drop past low guardrail
    physics: {
      raycast: (origin, _dir, _reach, out) => {
        // Knee ray hits guardrail, chest ray is clear
        if (origin.y < 4.5) {
          out.hit = true;
          out.normal = { x: 0, y: 0, z: -1 };
          return out;
        }
        out.hit = false;
        return out;
      },
    },
  };
  const move2 = makeVec(0, 0, 1);
  const it2 = { jump: false, squid: true };
  clampCombatMoveClearance(brain2, G2, actor2, move2, it2, 0.005, 0.05, false);
  assert.equal(it2.jump, false, 'must not vault over low parapet into a deep drop');
});

test('R2-8, R2-9, R2-10, R2-11: resetCoverPeekState clears occluderBlock & holdDuelLock; chargeProtected holds >=0.82 behind wall', () => {
  const brain = {
    _coverState: {
      state: 'HIDE',
      stateT: 0.2,
      lockT: 0.9,
      holdDuelLock: true,
      occluderBlock: 42,
      hasHide: true,
      hasPeek: true,
      justTransitioned: true,
    },
    _perception: { hasTarget: false, pos: null },
  };
  const actor = { pos: makeVec(0, 0, 0), weapon: { id: 'charger', family: 'charger', range: 20, chargeTime: 1.0 } };
  const G = { physics: {}, level: {} };
  const move = makeVec(0, 0, 0);
  const it = { fire: false };

  botCoverPostCombat(brain, G, actor, 0.05, move, it, 0, 0, 10, 20, true);
  assert.equal(brain._coverState.state, 'OPEN');
  assert.equal(brain._coverState.holdDuelLock, false);
  assert.equal(brain._coverState.occluderBlock, -1);

  // Charge >= 0.82 while PEEK_OUT with !muzzleClear must keep it.fire = true (never release into wall)
  const chargerBrain = {
    mode: 'fight',
    _coverState: {
      state: 'PEEK_OUT',
      stateT: 0.1,
      lockT: 0.2,
      holdDuelLock: true,
      occluderBlock: 1,
      hasHide: true,
      hasPeek: true,
      peekX: 2,
      peekZ: 0,
      edgeSide: 1,
      prevCharging: true,
      damagedEdgeT: 0,
      scanCooldown: 0,
      scanTick: 0,
    },
  };
  const chargerActor = {
    pos: makeVec(0, 0, 0),
    alive: true,
    hp: 100,
    ink: 100,
    weapon: { id: 'charger', family: 'charger', range: 20, chargeTime: 1.0 },
    weaponRunner: { charging: true, charge: 0.92 },
  };
  const profile = deriveCombatBallistics(chargerActor.weapon);
  const snapBlocked = { hasTarget: true, visible: false, muzzleClear: false, pos: makeVec(0, 0, 15), lastSeenAge: 0.1 };
  const itHold = { fire: true };
  evaluateCoverPeek(chargerBrain, G, chargerActor, 0.05, move, itHold, snapBlocked, profile, { isRanked: true });
  assert.equal(itHold.fire, true, 'must keep holding full charge (>= 0.82) while muzzle is still blocked in PEEK_OUT');
});
