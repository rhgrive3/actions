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

test('Adversarial review regressions: Ballpoint/Nautilus PEEK_OUT streaming fire guard, sustained close wall-clip detection at long aimDist, ChargeFrame_Second parsing, and low-HP OPEN->HIDE safety', () => {
  const wallG = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: () => false,
      segment: (_a, _b, out) => {
        out.hit = true;
        out.dist = 1.2;
        out.normal.set(0, 0, -1);
        out.point.set(0, 1.2, 1.2);
        out.block = 0;
        return out;
      },
    },
    level: { groundHeight: () => 0, blocks: [{ x: 0, y: 0, z: 2, w: 2, h: 2, d: 1 }] },
    match: {},
  };

  // 1. ChargeFrame_Second (with underscore) is parsed for chargeDurationSec
  const chargeSecProfile = deriveCombatBallistics({
    id: 's3-spinner-test',
    family: 'splatling',
    range: 18,
    catalogRecord: { family: 'splatling', parameters: { ChargeParam: { ChargeFrame_Second: 90 } } },
  });
  assert.equal(chargeSecProfile.chargeDurationSec, 1.5, 'ChargeFrame_Second must be parsed into chargeDurationSec');

  // 2. PEEK_OUT while streaming (Ballpoint/Nautilus EnableRecharge) must NOT set it.fire = true
  const nautilus = {
    alive: true, grounded: true, groundTeam: 1, hp: 100, ink: 80, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-spinner-keep', family: 'splatling', range: 17, chargeTime: 1.25 },
    weaponRunner: { charging: false, streaming: true, charge: 0 },
  };
  const nautProfile = deriveCombatBallistics(nautilus.weapon);
  const peekBrain = {
    mode: 'fight',
    _coverState: {
      state: 'PEEK_OUT', stateT: 0.1, lockT: 0, prevCharging: false,
      hasPeek: true, peekX: 1.5, peekZ: 0, hasHide: true, hideX: -1.5, hideZ: 0,
      occluderBlock: 0, edgeSide: 1, damagedEdgeT: 0,
    },
  };
  const itPeek = { fire: false, squid: false, sub: false, jump: false };
  evaluateCoverPeek(
    peekBrain, wallG, nautilus, 1 / 60, makeVec(0, 0, 1), itPeek,
    { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: makeVec(0, 0, 12), lastSeenPos: makeVec(0, 0, 12), lastSeenAge: 0.1 },
    nautProfile, { isRanked: true },
  );
  assert.equal(itPeek.fire, false, 'PEEK_OUT must not set it.fire=true while streaming (prevents EnableRecharge mid-stream reset)');

  // 3. botCoverTailFireGuard catches close wall-clip (1.2m) even when aimDist is 10m after >=0.20s sustained clip
  const streamBrain = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: { hasTarget: true, visible: false, pos: makeVec(0, 0, 10) } };
  const itClip = { fire: false, squid: false };
  for (let i = 0; i < 13; i++) {
    botCoverTailFireGuard(streamBrain, wallG, nautilus, itClip, 10, 1 / 60);
  }
  assert.equal(itClip.squid, true, 'sustained >=0.20s close wall-clip during Splatling stream must squid-cancel on own solid ink even at aimDist=10');

  // 4. OPEN -> HIDE at low HP (< 0.55) must NOT force it.fire = true for a charge weapon
  const lowHpCharger = {
    alive: true, grounded: true, groundTeam: 1, hp: 40, ink: 100, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-charger-normal', family: 'charger', range: 22, chargeTime: 1.0 },
    weaponRunner: { charging: false, streaming: false, charge: 0 },
  };
  const lowHpBrain = {
    mode: 'fight',
    _coverState: {
      state: 'OPEN', stateT: 0, lockT: 0, prevCharging: false,
      hasPeek: false, hasHide: false, occluderBlock: -1, edgeSide: 1, damagedEdgeT: 0,
    },
  };
  const openToHideG = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: (a, _b) => a.x > 1.0,
      segment: (_a, _b, out) => {
        out.hit = true; out.dist = 2.0; out.normal.set(0, 0, -1); out.point.set(0, 1.2, 2.0); out.block = 0;
        return out;
      },
    },
    level: {
      groundHeight: () => 0,
      // A real oriented block (the shape the cover helpers read) between the charger and the threat.
      blocks: [{
        solid: true,
        center: { x: 0, y: 1.25, z: 2.5 },
        half: { x: 0.8, y: 1.25, z: 0.5 },
        axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
        aabbMin: { x: -0.8, y: 0, z: 2.0 },
        aabbMax: { x: 0.8, y: 2.5, z: 3.0 },
      }],
      queryBlocks: (_x0, _z0, _x1, _z1, out) => { const ids = out || []; ids.length = 0; ids.push(0); return ids; },
    },
    match: {},
  };
  const itLowHp = { fire: false, squid: false, sub: false, jump: false };
  // LOS already broken at 40% HP: the recovery hide applies (hpFrac < 0.60).
  evaluateCoverPeek(
    lowHpBrain, openToHideG, lowHpCharger, 1 / 60, makeVec(0, 0, 1), itLowHp,
    { hasTarget: true, visible: false, hidden: true, muzzleClear: true, occluderBlock: 0, pos: makeVec(0, 0, 12), lastSeenPos: makeVec(0, 0, 12), lastSeenAge: 0.2 },
    deriveCombatBallistics(lowHpCharger.weapon), { isRanked: true },
  );
  assert.equal(lowHpBrain._coverState.state, 'HIDE', 'the scenario reaches OPEN -> HIDE');
  assert.equal(itLowHp.fire, false, 'OPEN -> HIDE at low HP (< 0.55) must prioritize survival swim over starting a charge');
});

test('Adversarial review R2 regressions: Snipewriter 5H loaded rounds never duck/squid-cancel, and evaluateCoverBombTactic clears it.squid on aim & release', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: () => false,
      segment: (_a, _b, out) => { out.hit = false; out.dist = Infinity; return out; },
    },
    level: { groundHeight: () => 0, blocks: [{ x: 0, y: 0, z: 3, w: 2, h: 1.4, d: 1 }] },
    match: { ranked: { mode: 'zones' } },
  };

  // 1. Snipewriter 5H with 4 remaining rounds must NOT duck to HIDE after round 1 or squid-cancel its magazine
  const pencil = {
    alive: true, grounded: true, groundTeam: 1, hp: 50, ink: 62, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-charger-pencil', family: 'charger', range: 26, chargeTime: 1.2 },
    weaponRunner: { charging: false, streaming: false, charge: 0, catalogState: { rounds: 4 } },
  };
  const pencilProfile = deriveCombatBallistics(pencil.weapon);
  const pencilBrain = {
    mode: 'fight',
    _coverState: {
      state: 'SHOOT', stateT: 0.2, lockT: 0, prevCharging: true,
      hasPeek: true, peekX: 0, peekZ: 0, hasHide: true, hideX: -2, hideZ: 0,
      occluderBlock: 0, edgeSide: 1, damagedEdgeT: 0,
    },
  };
  const itPencil = { fire: false, squid: false, sub: false, jump: false };
  evaluateCoverPeek(
    pencilBrain, G, pencil, 1 / 60, makeVec(0, 0, 1), itPencil,
    { hasTarget: true, visible: true, muzzleClear: true, aimRayClipsWall: false, pos: makeVec(0, 0, 15), lastSeenPos: makeVec(0, 0, 15), lastSeenAge: 0 },
    pencilProfile, { isRanked: true },
  );
  assert.equal(pencilBrain._coverState.state, 'SHOOT', 'Snipewriter 5H with loaded rounds must stay in SHOOT instead of ducking to HIDE');
  assert.equal(itPencil.squid, false, 'Snipewriter 5H with loaded rounds must never be squid-canceled');

  // Even if already in HIDE, loaded rounds immediately exit to OPEN without setting it.squid = true
  pencilBrain._coverState.state = 'HIDE';
  const itHidePencil = { fire: false, squid: false, sub: false, jump: false };
  evaluateCoverPeek(
    pencilBrain, G, pencil, 1 / 60, makeVec(0, 0, 1), itHidePencil,
    { hasTarget: true, visible: true, muzzleClear: true, aimRayClipsWall: false, pos: makeVec(0, 0, 15), lastSeenPos: makeVec(0, 0, 15), lastSeenAge: 0 },
    pencilProfile, { isRanked: true },
  );
  assert.equal(pencilBrain._coverState.state, 'OPEN', 'Snipewriter 5H with loaded rounds must immediately exit HIDE');
  assert.equal(itHidePencil.squid, false, 'Snipewriter 5H exiting HIDE must not set it.squid=true');

  // 2. evaluateCoverBombTactic clears it.squid = false on initiation, aim hold, and release
  const bomber = {
    alive: true, grounded: true, groundTeam: 1, hp: 100, ink: 100, pos: makeVec(0, 0, 0),
    aimYaw: 0, aimPitch: 0.25,
    weapon: { id: 's3-shooter-normal', family: 'shooter', sub: 'bomb', subInkCost: 70, range: 12 },
    weaponRunner: { aimingSub: false },
  };
  const bombBrain = { mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0.25 };
  const snapHidden = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.3 };
  const itBomb = { fire: false, squid: true, sub: false, special: false };
  const initPitch = evaluateCoverBombTactic(bombBrain, G, bomber, snapHidden, itBomb, 1 / 60);
  assert.ok(Number.isFinite(initPitch), 'cover bomb should initiate over clear arc');
  assert.equal(itBomb.sub, true);
  assert.equal(itBomb.squid, false, 'cover bomb initiation must clear it.squid so actor.js arms sub');

  // Aim hold tick with squid re-set by caller must also clear it.squid
  itBomb.squid = true;
  evaluateCoverBombTactic(bombBrain, G, bomber, snapHidden, itBomb, 1 / 60);
  assert.equal(itBomb.sub, true);
  assert.equal(itBomb.squid, false, 'cover bomb aim hold must clear it.squid');

  // Release tick with aimingSub=true and converged aim must clear it.squid
  bomber.weaponRunner.aimingSub = true;
  bombBrain.aimYaw = bombBrain._coverBomb.yaw;
  bombBrain.aimPitch = bombBrain._coverBomb.pitch;
  itBomb.squid = true;
  evaluateCoverBombTactic(bombBrain, G, bomber, snapHidden, itBomb, 1 / 60);
  assert.equal(itBomb.sub, false);
  assert.equal(itBomb.squid, false, 'cover bomb release commit must clear it.squid so subReleased is not masked');
});

test('PR review regressions: low-HP off-ink charge hold in HIDE, LACT active charge in OPEN/PEEK_OUT, Splatling unpainted wall-clip cancel, and backpedal->forward dwellT preservation', () => {
  const wallG = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: () => false,
      segment: (_a, _b, out) => {
        out.hit = true;
        out.dist = 1.1;
        out.normal.set(0, 0, -1);
        out.point.set(0, 1.2, 1.1);
        out.block = 0;
        return out;
      },
    },
    level: { groundHeight: () => 0, blocks: [{ x: 0, y: 0, z: 2, w: 2, h: 2, d: 1 }] },
    match: { ranked: { mode: 'zones' } },
  };

  // 1. HeyDeer: low-HP Charger already charging in HIDE on neutral floor (groundTeam=0) holds fire instead of firing into cover
  const neutralCharger = {
    alive: true, grounded: true, groundTeam: 0, hp: 40, ink: 80, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-charger-normal', family: 'charger', range: 22, chargeTime: 1.0 },
    weaponRunner: { charging: true, streaming: false, charge: 0.5 },
  };
  const hideBrain = {
    mode: 'fight',
    _coverState: {
      state: 'HIDE', stateT: 0.1, lockT: 0, prevCharging: true,
      hasPeek: true, peekX: 1.5, peekZ: 0, hasHide: true, hideX: -1.5, hideZ: 0,
      occluderBlock: 0, edgeSide: 1, damagedEdgeT: 0,
    },
  };
  const itHide = { fire: true, squid: false, sub: false, jump: false };
  evaluateCoverPeek(
    hideBrain, wallG, neutralCharger, 1 / 60, makeVec(0, 0, 1), itHide,
    { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.1 },
    deriveCombatBallistics(neutralCharger.weapon), { isRanked: true },
  );
  assert.equal(itHide.fire, true, 'existing charge in HIDE off own ink must be held instead of releasing into cover');

  // 2. Devin #1: LACT-450 active charging in OPEN and PEEK_OUT is never force-released into cover
  const lact = {
    alive: true, grounded: true, groundTeam: 1, hp: 100, ink: 80, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-stringer-short', family: 'stringer', sourceMainActor: 'WeaponStringerShort', range: 13, catalogRecord: { family: 'stringer', sourceActor: 'WeaponStringerShort' } },
    weaponRunner: { charging: true, streaming: false, charge: 0.4 },
  };
  const lactProfile = deriveCombatBallistics(lact.weapon);
  const lactOpenBrain = { mode: 'fight', _coverState: { state: 'OPEN', stateT: 0, lockT: 0, prevCharging: true, hasPeek: false, hasHide: false, occluderBlock: 0, edgeSide: 1, damagedEdgeT: 0 } };
  const itLactOpen = { fire: true, squid: false, sub: false, jump: false };
  evaluateCoverPeek(
    lactOpenBrain, wallG, lact, 1 / 60, makeVec(0, 0, 1), itLactOpen,
    { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.1 },
    lactProfile, { isRanked: true },
  );
  assert.equal(itLactOpen.fire, true, 'LACT-450 active charge in OPEN must not be force-released into wall');

  const lactPeekBrain = { mode: 'fight', _coverState: { state: 'PEEK_OUT', stateT: 0.1, lockT: 0, prevCharging: true, hasPeek: true, peekX: 1.5, peekZ: 0, hasHide: false, occluderBlock: 0, edgeSide: 1, damagedEdgeT: 0 } };
  const itLactPeek = { fire: true, squid: false, sub: false, jump: false };
  evaluateCoverPeek(
    lactPeekBrain, wallG, lact, 1 / 60, makeVec(0, 0, 1), itLactPeek,
    { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.1 },
    lactProfile, { isRanked: true },
  );
  assert.equal(itLactPeek.fire, true, 'LACT-450 active charge in PEEK_OUT must not be force-released into wall');

  // 2b. LACT-450 & fast-charge Bamboozler active charge off own ink in HIDE must be held (not released into wall)
  const lactOffInk = { ...lact, groundTeam: 0, hp: 50 };
  const lactHideBrain = {
    mode: 'fight',
    _coverState: { state: 'HIDE', stateT: 0.1, lockT: 0, prevCharging: true, hasPeek: true, peekX: 1.5, peekZ: 0, hasHide: true, hideX: -1.5, hideZ: 0, occluderBlock: 0, edgeSide: 1, damagedEdgeT: 0 },
  };
  const itLactHide = { fire: true, squid: false, sub: false, jump: false };
  evaluateCoverPeek(
    lactHideBrain, wallG, lactOffInk, 1 / 60, makeVec(0, 0, 1), itLactHide,
    { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.1 },
    lactProfile, { isRanked: true },
  );
  assert.equal(itLactHide.fire, true, 'LACT-450 active charge in HIDE off own ink must be held instead of firing into wall');

  const bambooOffInk = {
    alive: true, grounded: true, groundTeam: 0, hp: 50, ink: 80, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-charger-light', family: 'charger', range: 17, chargeTime: 0.333 },
    weaponRunner: { charging: true, streaming: false, charge: 0.5 },
  };
  const itBambooOpen = { fire: true, squid: false, sub: false, jump: false };
  evaluateCoverPeek(
    { mode: 'fight', _coverState: { state: 'OPEN', stateT: 0, lockT: 0, prevCharging: true, hasPeek: false, hasHide: false, occluderBlock: 0, edgeSide: 1, damagedEdgeT: 0 } },
    wallG, bambooOffInk, 1 / 60, makeVec(0, 0, 1), itBambooOpen,
    { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.1 },
    deriveCombatBallistics(bambooOffInk.weapon), { isRanked: true },
  );
  assert.equal(itBambooOpen.fire, true, 'Bamboozler active charge in OPEN must not be force-released into wall');

  // 3. R3-5: Splatling sustained wall-clip on unpainted floor (groundTeam=0) cuts fire without dry-land squid flop
  const neutralHydra = {
    alive: true, grounded: true, groundTeam: 0, hp: 100, ink: 70, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-spinner-hyper', family: 'splatling', range: 22, chargeTime: 2.0 },
    weaponRunner: { charging: false, streaming: true, charge: 0 },
  };
  const hydraBrain = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: { hasTarget: true, visible: false, pos: makeVec(0, 0, 10) } };
  const itHydra = { fire: true, squid: false };
  for (let i = 0; i < 13; i++) {
    botCoverTailFireGuard(hydraBrain, wallG, neutralHydra, itHydra, 10, 1 / 60);
  }
  assert.ok(hydraBrain._streamWallClipT >= 0.20, 'sustained wall-clip timer must reach >= 0.20s');
  assert.equal(itHydra.fire, false, 'sustained wall-clip must clear it.fire');
  assert.equal(itHydra.squid, false, 'sustained Splatling wall-clip on unpainted floor must avoid dry-land squid flop (R3-5)');

  // 4. Devin #3: sustained backpedal (~1.0s) preserves dwellT so switching to forward pursuit happens immediately
  const bpBrain = { _jitterState: { hasPrev: true, dirX: 0, dirZ: -1, latSign: 0, dwellT: 0 } };
  const threatSnap = { hasTarget: true, visible: true, pos: makeVec(0, 0, 8) };
  for (let i = 0; i < 60; i++) {
    applyAntiJitterDamping(bpBrain, 1 / 60, makeVec(0, 0, -1), threatSnap, neutralHydra, false);
  }
  const fwdMove = makeVec(0, 0, 1);
  const dampedFwd = applyAntiJitterDamping(bpBrain, 1 / 60, fwdMove, threatSnap, neutralHydra, false);
  assert.equal(dampedFwd, false, 'forward pursuit after 1.0s backpedal must not be damped');
  assert.ok(fwdMove.z > 0.9, 'forward pursuit vector must take effect immediately');
});

test('a timed-out ranked PEEK_OUT does not re-select the same cover edge straight from OPEN (review 4901421335)', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: (a, _b) => a.x > 1.0,
      segment: (_a, _b, out) => { out.hit = true; out.dist = 2.0; out.normal.set(0, 0, -1); out.point.set(0, 1.2, 2.0); out.block = 0; return out; },
    },
    level: {
      groundHeight: () => 0,
      blocks: [{
        solid: true,
        center: { x: 0, y: 1.25, z: 2.5 },
        half: { x: 0.8, y: 1.25, z: 0.5 },
        axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
        aabbMin: { x: -0.8, y: 0, z: 2.0 },
        aabbMax: { x: 0.8, y: 2.5, z: 3.0 },
      }],
    },
    match: {},
  };
  const shooter = () => ({
    alive: true, grounded: true, groundTeam: 1, hp: 100, ink: 100, pos: makeVec(0, 0, 0),
    weapon: { id: 's3-shooter-normal', family: 'shooter', range: 12 },
    weaponRunner: { charging: false, streaming: false, charge: 0 },
  });
  const snap = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.2 };
  const tick = (brain, actor) => {
    const it = { fire: true, squid: false, sub: false, jump: false };
    evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(0, 0, 1), it, snap, deriveCombatBallistics(actor.weapon), { isRanked: true });
    return brain._coverState.state;
  };

  // Positive control: from a fresh OPEN state the blocked shooter steps out to the edge.
  const fresh = { mode: 'fight' };
  assert.equal(tick(fresh, shooter()), 'PEEK_OUT');

  // After 0.45s in PEEK_OUT without a clear line, it gives up ...
  const timedOut = { mode: 'fight' };
  const actor = shooter();
  tick(timedOut, actor);
  timedOut._coverState.stateT = 0.5;
  assert.equal(tick(timedOut, actor), 'OPEN');
  // ... and does not pick the same edge again on the next ticks.
  // About 1.0s of the 1.2s retry cooldown, so a shorter cooldown fails here.
  for (let i = 0; i < 60; i++) assert.equal(tick(timedOut, actor), 'OPEN', `tick ${i} stays OPEN`);
  // Once the retry window passes it may try the edge again.
  for (let i = 0; i < 60 && timedOut._coverState.state === 'OPEN'; i++) tick(timedOut, actor);
  assert.equal(timedOut._coverState.state, 'PEEK_OUT', 'the edge is retried after the cooldown');
});
