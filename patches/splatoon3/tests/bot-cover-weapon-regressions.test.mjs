import test from 'node:test';
import assert from 'node:assert/strict';

import {
  deriveCombatBallistics,
  evaluateCoverBombTactic,
  applyAntiJitterDamping,
} from '../runtime/bot-cover-ballistics.mjs';
import { evaluateCoverPeek } from '../runtime/bot-cover-peek.mjs';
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
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
  };
}

test('Splatling regression: streaming never triggers frame-1 HIDE duck, transient !visible never squid-cancels stream, Hydra bomb respects 35% charge ink floor, and urgent backpedal bypasses anti-jitter', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: () => false,
      segment: (_a, _b, out) => { out.hit = false; out.dist = Infinity; return out; },
    },
    level: { groundHeight: () => 0, blocks: [{ x: 0, y: 0, z: 3, w: 2, h: 2, d: 1 }] },
    match: {},
  };

  // 1. Frame-1 streaming transition (charging true -> false, streaming true) must NOT duck to HIDE
  const examiner = {
    alive: true, grounded: true, groundTeam: 1, hp: 100, ink: 70, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-spinner-hypershort', family: 'splatling', range: 14, chargeTime: 2.0 },
    weaponRunner: { charging: false, streaming: true, charge: 0 },
  };
  const profile = deriveCombatBallistics(examiner.weapon);
  const brain = {
    mode: 'fight',
    _coverState: {
      state: 'SHOOT', stateT: 0.2, lockT: 0, prevCharging: true,
      hasPeek: true, peekX: 0, peekZ: 0, hasHide: true, hideX: -2, hideZ: 0,
      occluderBlock: 0, edgeSide: 1, damagedEdgeT: 0,
    },
  };
  const snap = { hasTarget: true, visible: true, muzzleClear: true, aimRayClipsWall: false, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0 };
  const it = { fire: false, squid: false, sub: false, jump: false };
  const move = makeVec(0, 0, -1); // kiting backward
  evaluateCoverPeek(brain, G, examiner, 1 / 60, move, it, snap, profile, { isRanked: true });
  assert.equal(brain._coverState.state, 'SHOOT', 'streaming Splatling must not duck to HIDE on frame 1');
  assert.equal(it.squid, false, 'streaming Splatling must never be squid-canceled by peek');
  assert.ok(move.z < -0.5, 'streaming Splatling kiting vector must not be pinned to peek corner');

  // 2. botCoverTailFireGuard must not delete a paid stream on transient !snap.visible
  const itTail = { fire: false, squid: false };
  botCoverTailFireGuard(
    { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: { hasTarget: true, visible: false, pos: makeVec(0, 0, 10) } },
    G, examiner, itTail, 10, 1 / 60,
  );
  assert.equal(itTail.squid, false, 'transient !visible must not squid-cancel active Splatling stream');

  // 3. Hydra (subCost 55) must not throw cover bomb at ink=85 (would leave 30 < 35% charge cost)
  const hydra = {
    alive: true, grounded: true, hp: 100, ink: 85, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-spinner-hyper', family: 'splatling', sub: 'autobomb', subInkCost: 55, range: 22 },
    weaponRunner: { charging: false, streaming: false },
  };
  const bombRes = evaluateCoverBombTactic(
    { mode: 'fight', bombCd: 0 },
    G, hydra,
    { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.4 },
    { fire: false, sub: false, special: false },
    1 / 60,
  );
  assert.equal(bombRes, null, 'Hydra must keep >= 35% ink reserve after cover bomb');

  // 4. Urgent backward kiting reversal (fwd < -0.55) must bypass anti-jitter 0.70s dwell
  const jitterBrain = { _jitterState: { hasPrev: true, dirX: 0, dirZ: 1, latSign: 0, dwellT: 0.05 } };
  const backMove = makeVec(0, 0, -1);
  const damped = applyAntiJitterDamping(jitterBrain, 1 / 60, backMove, { hasTarget: true, visible: true, pos: makeVec(0, 0, 8) }, examiner, false);
  assert.equal(damped, false, 'urgent straight-back kiting must not be damped');
  assert.ok(backMove.z < -0.9, 'backward kite vector must remain intact');
});

test('Brush regression: Painbrush skips high-ground hold, Brushes bypass peek/anti-jitter/Turf cover-bomb and keep rolling/melee fire', () => {
  const painbrush = {
    alive: true, grounded: true, groundTeam: 1, hp: 100, ink: 100, pos: makeVec(0, 2, 0),
    weapon: { id: 's3-brush-heavy', family: 'brush', range: 11.4, catalogRecord: { family: 'brush', matchmakingRange: 13.1 } },
    weaponRunner: { rolling: false },
  };
  const profile = deriveCombatBallistics(painbrush.weapon);
  assert.equal(profile.canHoldHighGround, false, 'Painbrush must not be marked canHoldHighGround');

  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: () => false,
      segment: (_a, _b, out) => { out.hit = true; out.dist = 1.5; out.normal.set(0, 0, -1); out.point.set(0, 2.5, 1.5); out.block = 0; return out; },
    },
    level: { groundHeight: () => 2, blocks: [{ x: 0, y: 2, z: 3, w: 2, h: 2, d: 1 }] },
    match: {},
  };

  // High-ground hold must not activate for Painbrush
  const hgHeld = evaluateElevationPosture(
    { mode: 'fight', strafe: 1 },
    G, painbrush,
    { hasTarget: true, visible: true, muzzleClear: true, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10) },
    makeVec(0, 0, 1), 10, 13.1, 1 / 60, false, false, null,
  );
  assert.equal(hgHeld, false, 'evaluateElevationPosture must skip high-ground hold for brushes');

  // Anti-jitter must not dampen brush zigzag weaving
  const brushJitter = { _jitterState: { hasPrev: true, dirX: 1, dirZ: 0, latSign: 1, dwellT: 0.1 } };
  const zig = makeVec(-1, 0, 0);
  assert.equal(applyAntiJitterDamping(brushJitter, 1 / 60, zig, { hasTarget: true, visible: true, pos: makeVec(0, 2, 8) }, painbrush, false), false);
  assert.equal(zig.x, -1, 'brush zigzag must not be clamped');

  // Turf cover-bomb must not fire for Inkbrush/Octobrush
  const octobrush = {
    alive: true, grounded: true, hp: 100, ink: 100, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-brush-normal', family: 'brush', sub: 'suction', subInkCost: 70, range: 8.6 },
    weaponRunner: { rolling: false },
  };
  assert.equal(
    evaluateCoverBombTactic(
      { mode: 'fight', bombCd: 0 },
      G, octobrush,
      { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.4 },
      { fire: false, sub: false, special: false },
      1 / 60,
    ),
    null,
    'Brush must not burn 70% ink on Turf War cover bomb',
  );

  // Inkbrush rolling & mid-range brush swings must not be suppressed by blocked-lob fire gate
  const inkbrush = {
    alive: true, grounded: true, groundTeam: 2, hp: 90, ink: 80, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-brush-mini', family: 'brush', range: 7.0, catalogRecord: { family: 'brush', matchmakingRange: 7.0 } },
    weaponRunner: { rolling: true },
  };
  const itRoll = { fire: true, squid: false, sub: false, jump: false };
  botCoverPostCombat(
    { mode: 'fight', _coverTick: 1, _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: makeVec(0, 0, 11), lastSeenPos: makeVec(0, 0, 11), lastSeenAge: 0.2 } },
    G, inkbrush, 1 / 60, makeVec(0, 0, 1), itRoll, 0, 0, 11, 7.0, false,
  );
  assert.equal(itRoll.fire, true, 'Inkbrush combat roll must not be cut by blocked-lob suppression');
});

test('Charger & LACT regression: Bamboozler unifies isChargeWeapon + protects 2-tap combo, 4K Scope skips air-charge lip-jump & allows salvage, LACT keeps direct charge/tap fire and skips paint-mode clearance', () => {
  // 1. Bamboozler isChargeWeapon & isFastCharge
  const bambooWeapon = {
    id: 's3-charger-light', family: 'charger', range: 17,
    catalogRecord: { family: 'charger', parameters: { WeaponParam: { ChargeFrameFullCharge: 20 } } },
  };
  const bambooProfile = deriveCombatBallistics(bambooWeapon);
  assert.equal(bambooProfile.isChargeWeapon, true, 'Bamboozler must have unified isChargeWeapon=true');
  assert.equal(bambooProfile.isFastCharge, true, 'Bamboozler must be marked isFastCharge=true');

  // 2. 4K Scope must never receive it.jump=true from clampCombatMoveClearance while charging
  const scopeActor = {
    alive: true, grounded: true, groundTeam: 1, hp: 100, ink: 100, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-charger-longscope', family: 'charger', range: 28 },
    weaponRunner: { charging: true, charge: 0.7 },
  };
  const lipG = {
    physics: {
      raycast: (origin, _dir, _reach, out) => {
        // Knee blocked, chest clear (low climbable lip)
        const hit = origin.y < 0.5;
        out.hit = hit;
        out.normal.set(0, 0, -1);
        return out;
      },
    },
    level: { groundHeight: () => 0.4 },
  };
  const itScope = { fire: true, squid: false, jump: false };
  clampCombatMoveClearance({ mode: 'fight', jumpCd: 0 }, lipG, scopeActor, makeVec(0, 0, 1), itScope, 0.005, 1 / 60, false);
  assert.equal(itScope.jump, false, '4K Scope must not be forced to jump while charging (3x air charge penalty)');

  // 3. Charger Charge-to-Paint salvage (lostTimer > 0.38) must not be blocked by botCoverTailFireGuard
  const itSalvage = { fire: false, squid: false };
  botCoverTailFireGuard(
    { mode: 'fight', aimYaw: 0, aimPitch: 0, lostTimer: 0.45, _perception: { hasTarget: true, visible: false, pos: makeVec(0, 0, 20) } },
    { PLAYER: { inkMax: 100 }, physics: { segment: (_a, _b, out) => { out.hit = false; return out; } }, match: {} },
    scopeActor, itSalvage, 20, 1 / 60,
  );
  assert.equal(itSalvage.fire, false, 'Charge-to-Paint salvage release (lostTimer > 0.38) must not be overridden back to fire=true');

  // 4. LACT (s3-stringer-short) isShortStringer, not lob-capable, keeps charge/tap fire on !visible, and skips paint-mode clearance
  const lactWeapon = {
    id: 's3-stringer-short', family: 'stringer', sourceMainActor: 'WeaponStringerShort', range: 13,
    catalogRecord: { family: 'stringer', sourceActor: 'WeaponStringerShort' },
  };
  const lactProfile = deriveCombatBallistics(lactWeapon);
  assert.equal(lactProfile.isShortStringer, true);
  assert.equal(lactProfile.isLobCapable, false);

  const lactActor = {
    alive: true, grounded: true, groundTeam: 1, hp: 100, ink: 90, pos: makeVec(0, 0, 0),
    weapon: lactWeapon,
    weaponRunner: { charging: true, charge: 0.5 },
  };
  const clearG = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: () => false,
      segment: (_a, _b, out) => { out.hit = false; out.dist = Infinity; return out; },
    },
    level: { groundHeight: () => 0 },
    match: {},
  };
  const itLact = { fire: true, squid: false, sub: false, jump: false };
  botCoverPostCombat(
    { mode: 'fight', _coverTick: 1, _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: true, occluderBlock: -1, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.2 } },
    clearG, lactActor, 1 / 60, makeVec(0, 0, 1), itLact, 0, 0, 10, 13, false,
  );
  assert.equal(itLact.fire, true, 'LACT charging must not be force-released by direct-fire guard on !visible');

  // Paint-mode LACT must not receive jump from botCoverPreTailClearance
  const itPaint = { fire: true, squid: false, jump: false };
  botCoverPreTailClearance(
    { mode: 'paint', _coverTick: 2, jumpCd: 0 },
    lipG,
    { ...lactActor, weaponRunner: { charging: false } },
    1 / 60, makeVec(0, 0, 1), itPaint, false,
  );
  assert.equal(itPaint.jump, false, 'paint mode must skip clampCombatMoveClearance lip jumps');
});
