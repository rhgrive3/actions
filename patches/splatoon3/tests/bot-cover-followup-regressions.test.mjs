import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getActorMuzzlePos,
  updatePerceptionSnapshot,
  checkLiveMuzzleWallClip,
  buildTrackedGhost,
} from '../runtime/bot-cover-perception.mjs';
import { evaluateCoverPeek, scoreCoverSpot } from '../runtime/bot-cover-peek.mjs';
import {
  applyAntiJitterDamping,
  evaluateCoverBombTactic,
  deriveCombatBallistics,
  computeRankedDuelMaxDist,
} from '../runtime/bot-cover-ballistics.mjs';
import {
  clampCombatMoveClearance,
  evaluateElevationPosture,
} from '../runtime/bot-cover-terrain.mjs';
import {
  botCoverResetSteerState,
  botCoverReset,
  botCoverRankedDuelParams,
  botCoverTailFireGuard,
  botCoverHoldCommittedBombAim,
} from '../runtime/bot-cover-combat.mjs';
import { botSafeRankedFire, botHasLoadedPencilRounds } from '../runtime/bot-turf-paint.mjs';
import { installRankedBots } from '../runtime/ranked/bots.mjs';
import { applyRankedNavMovementPaint } from '../runtime/ranked/nav-movement-paint.mjs';

function makeVec(x = 0, y = 0, z = 0) {
  return {
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    clone() { return makeVec(this.x, this.y, this.z); },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
  };
}

test('Follow-up 1: Dualies 2-slot muzzle cache avoids hand 0/1 eviction within same tick', () => {
  let handCalls = 0;
  const actor = {
    pos: makeVec(0, 0, 0),
    form: 'kid',
    aimYaw: 0,
    aimPitch: 0,
    weapon: { id: 's3-maneuver-normal', catalogRecord: { family: 'dualies' } },
    character: {
      aimReady: () => 1,
      getMuzzleHand(out, h) {
        handCalls++;
        out.set(h === 1 ? 0.2 : -0.2, 0.9, 0.4);
      },
    },
  };
  const G = { time: 12.5, physics: { los: () => true } };
  const d0 = makeVec();
  const d1 = makeVec();

  getActorMuzzlePos(actor, 0, actor.weapon, d0, 0, G);
  getActorMuzzlePos(actor, 0, actor.weapon, d1, 1, G);
  assert.equal(handCalls, 2);
  assert.equal(d0.x, -0.2);
  assert.equal(d1.x, 0.2);

  // Re-querying both hands on the same tick must hit both slots (0 additional calls)
  getActorMuzzlePos(actor, 0, actor.weapon, d0, 0, G);
  getActorMuzzlePos(actor, 0, actor.weapon, d1, 1, G);
  assert.equal(handCalls, 2, 'alternating hands in same tick must not evict 2-slot cache');
});

test('Follow-up 2: botCoverResetSteerState preserves peek cooldowns while botCoverReset clears them', () => {
  const brain = {
    a: { intent: {} },
    _coverState: {
      state: 'PEEK_OUT',
      stateT: 0.2,
      lockT: 0.4,
      occluderBlock: 3,
      scanCooldown: 0.22,
      failCd: 0.18,
      failBlock: 3,
      hasPeek: true,
      hasHide: true,
      holdDuelLock: true,
    },
  };
  botCoverResetSteerState(brain);
  assert.equal(brain._coverState.state, 'OPEN');
  assert.equal(brain._coverState.hasPeek, false);
  assert.equal(brain._coverState.holdDuelLock, false);
  assert.equal(brain._coverState.scanCooldown, 0.22, 'ranked non-duel steer reset must preserve scanCooldown');
  assert.equal(brain._coverState.failCd, 0.18, 'ranked non-duel steer reset must preserve failCd');

  botCoverReset(brain);
  assert.equal(brain._coverState.scanCooldown, 0, 'full botCoverReset must clear scanCooldown');
  assert.equal(brain._coverState.failCd, 0, 'full botCoverReset must clear failCd');
});

test('Follow-up 3: Hydra cover-bomb exemption preserves main charge ink while shooter/splatana retain cover tactics', () => {
  const snap = { hasTarget: true, visible: true, muzzleClear: false, occluderBlock: 1, pos: makeVec(0, 3, 10), lastSeenPos: makeVec(0, 3, 10), lastSeenAge: 0.35 };

  // 3a. Anti-jitter: shooter and splatana retain anti-jitter stability; charging splatling bypasses it
  const makeAJ = (weapon, wr = {}, targetDist = 10) => {
    const brain = { _jitterState: { hasPrev: true, dirX: 1, dirZ: 0, latSign: 1, dwellT: 0.15 } };
    const move = makeVec(-1, 0, 0);
    const actor = { pos: makeVec(0, 0, 0), weapon, weaponRunner: wr };
    const s = { ...snap, pos: makeVec(0, 3, targetDist) };
    return applyAntiJitterDamping(brain, 1 / 60, move, s, actor, false);
  };
  assert.equal(makeAJ({ id: 's3-shooter-normal', catalogRecord: { family: 'shooter' } }), true, 'positive control: shooter is damped');
  assert.equal(makeAJ({ id: 's3-saber-normal', catalogRecord: { family: 'splatana' } }, {}, 5.0), true, 'splatana retains anti-jitter stability');
  assert.equal(makeAJ({ id: 's3-spinner-hyper', catalogRecord: { family: 'splatling' } }, { charging: true }, 14), false, 'charging splatling bypasses anti-jitter');

  // 3b. Cover-bomb: Hydra returns null; shooter throws cover-bomb (positive control)
  const Gbomb = {
    time: 5,
    physics: { raycast: () => ({ hit: false }), segment: () => ({ hit: false }), los: () => true },
    match: { ranked: true },
  };
  const hydraActor = { pos: makeVec(0, 0, 0), grounded: true, alive: true, ink: 100, weapon: { id: 's3-spinner-hyper', sub: 'autobomb', catalogRecord: { family: 'splatling', parameters: { WeaponParam: { ChargeFrameFullCharge: 150 } } } }, weaponRunner: {} };
  const shooterActor = { pos: makeVec(0, 0, 0), grounded: true, alive: true, ink: 100, weapon: { id: 's3-shooter-normal', sub: 'suction', catalogRecord: { family: 'shooter' } }, weaponRunner: {} };
  const flatSnap = { hasTarget: true, hidden: true, visible: false, muzzleClear: false, occluderBlock: 1, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.35 };

  assert.equal(evaluateCoverBombTactic({ bombCd: 0, lostTimer: 0.35 }, Gbomb, hydraActor, flatSnap, { sub: false }, 1 / 60), null, 'Hydra skips cover-bomb');
  assert.ok(Number.isFinite(evaluateCoverBombTactic({ bombCd: 0, lostTimer: 0.35 }, Gbomb, shooterActor, flatSnap, { sub: false }, 1 / 60)), 'positive control: shooter throws cover-bomb');
});

test('Follow-up 4: Splatling spin-up protected behind cover and wall-slide / peek-spot reject water', () => {
  // 4a. Splatling spin-up start behind cover (!muzzleClear) keeps it.fire = true
  const splatlingWeapon = { id: 's3-spinner-hypershort', catalogRecord: { family: 'splatling', range: 17 } };
  const profile = deriveCombatBallistics(splatlingWeapon);
  const actor = {
    alive: true, grounded: true, hp: 100, hpMax: 100, ink: 80,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0),
    weapon: splatlingWeapon,
    weaponRunner: { charging: false, streaming: false, charge: 0 },
  };
  const snap = { hasTarget: true, visible: true, muzzleClear: false, aimRayClipsWall: true, occluderBlock: -1, pos: makeVec(0, 0, 12), lastSeenPos: makeVec(0, 0, 12), lastSeenAge: 0 };
  const it = { fire: true, squid: false, sub: false };
  const move = makeVec(0, 0, 1);
  const G = { PLAYER: { hp: 100, inkMax: 100, fallDeathY: -1.45 }, level: { groundHeight: () => 0 }, physics: { los: () => false, segment: () => ({ hit: true, dist: 1, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 0.8, z: 1 } }) } };

  evaluateCoverPeek({}, G, actor, 1 / 60, move, it, snap, profile, { turfPeekOnly: true });
  assert.equal(it.fire, true, 'splatling spin-up start must remain protected when muzzleClear is false');

  // 4b. Wall-slide refuses wet tangent and falls back to dry opposite tangent
  const Gslide = {
    physics: {
      raycast(orig, dir) {
        if (Math.abs(dir.z - 1) < 0.2) return { hit: true, dist: 0.3, normal: { x: 0, y: 0, z: -1 } };
        return { hit: false };
      },
    },
  };
  const wetBrain = {
    mode: 'fight',
    strafe: 1,
    _wet(x) { return x > 0.2; }, // +X is water, -X is dry
  };
  const slideMove = makeVec(0.5, 0, 0.866);
  clampCombatMoveClearance(wetBrain, Gslide, { pos: makeVec(0, 0, 0), grounded: true, weaponRunner: {} }, slideMove, { fire: true }, 0.001, 1 / 60);
  assert.ok(slideMove.x <= 0, `wall slide must avoid wet +X direction (got slideMove.x=${slideMove.x})`);

  // 4c. scoreCoverSpot hard-rejects peek spot with water 0.9m past edge
  const GpeekWater = {
    PLAYER: { fallDeathY: -1.45 },
    level: {
      groundHeight(x) { return x > 1.5 ? -3.0 : 0; },
    },
    physics: { los: () => true, bodyFits: () => true },
  };
  const peekScore = scoreCoverSpot(GpeekWater, { pos: makeVec(0, 0, 0), team: 0 }, makeVec(0, 0, 10), 1.0, 0, 0, false);
  assert.equal(peekScore, -Infinity, 'peek spot within 0.9m of water drop must be hard-rejected');
});

test('Follow-up 5: Brush skips 15Hz muzzle probe in Turf but preserves Ranked cover-bomb occlusion probe', () => {
  const brushWeapon = { id: 's3-brush-normal', sub: 'suction', range: 9, catalogRecord: { family: 'brush', range: 9 } };
  const makeFixture = (ranked, holdKid = false) => {
    let segCalls = 0;
    const G = {
      time: 10,
      match: { ranked },
      physics: {
        los: () => false,
        raycast: () => ({ hit: false }),
        segment: () => {
          segCalls++;
          return { hit: true, dist: 2.0, block: 7, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 0.9, z: 2 } };
        },
      },
    };
    const actor = {
      slot: 0,
      pos: makeVec(0, 0, 0),
      vel: makeVec(0, 0, 0),
      grounded: true,
      alive: true,
      form: 'kid',
      ink: 100,
      aimYaw: 0,
      aimPitch: 0,
      weapon: brushWeapon,
      weaponRunner: {},
    };
    const brain = {
      t: 10,
      seeTimer: 0,
      hasLastSeen: true,
      lastSeenPos: makeVec(0, 0, 8),
      lastSeenT: 9.65,
      lostTimer: 0.35,
      bombCd: 0,
      _brushHoldKid: holdKid,
      _coverTick: 0,
      target: { pos: makeVec(0, 0, 8), alive: true },
    };
    return { G, actor, brain, getSegCalls: () => segCalls };
  };

  // Turf Brush: skips muzzle probe (0 segment calls)
  const turf = makeFixture(false, false);
  const turfSnap = updatePerceptionSnapshot(turf.brain, turf.G, turf.actor, 1 / 60, brushWeapon);
  assert.equal(turf.getSegCalls(), 0, 'Turf brush must skip unused 15Hz muzzle probe');
  assert.equal(turfSnap.muzzleClear, true);

  // Ranked Brush (not rolling): runs muzzle probe -> detects occluderBlock=7 -> triggers cover-bomb
  const ranked = makeFixture(true, false);
  const rankedSnap = updatePerceptionSnapshot(ranked.brain, ranked.G, ranked.actor, 0.35, brushWeapon);
  assert.ok(ranked.getSegCalls() > 0, 'Ranked brush must run muzzle probe for cover-bomb eligibility');
  assert.equal(rankedSnap.muzzleClear, false);
  assert.equal(rankedSnap.occluderBlock, 7);

  // Positive control: evaluateCoverBombTactic fires when arc is clear above cover
  const Gbomb = {
    time: 10,
    match: { ranked: true },
    physics: { los: () => true, raycast: () => ({ hit: false }), segment: () => ({ hit: false }) },
  };
  const bombPitch = evaluateCoverBombTactic(ranked.brain, Gbomb, ranked.actor, rankedSnap, { sub: false }, 1 / 60);
  assert.ok(Number.isFinite(bombPitch), 'Ranked brush behind cover must still trigger cover-bomb');
});

test('Follow-up 6: Ranked objective lock and duel/terrain exemptions across modes', () => {
  const chargerWeapon = { id: 's3-charger-normal', catalogRecord: { family: 'charger', range: 22 } };
  const profile = deriveCombatBallistics(chargerWeapon);
  const clearSnap = { hasTarget: true, visible: true, muzzleClear: true, pos: makeVec(0, 0, 18), lastSeenPos: makeVec(0, 0, 18), lastSeenAge: 0 };

  // 6a. computeRankedDuelMaxDist must not extend duel distance / freeze movement during ride, collect, carry, throw, or barrier
  for (const act of ['ride', 'collect', 'carry', 'throw', 'barrier']) {
    const res = computeRankedDuelMaxDist(10, profile, clearSnap, act, 18);
    assert.equal(res.maxDist, 10, `${act} action must keep base duel radius`);
    assert.equal(res.anchorHoldOnly, false, `${act} must not freeze movement with anchorHoldOnly`);
  }

  // Positive controls: 'defend' and 'paint' extend duel range with anchorHoldOnly for long-range charger
  for (const act of ['defend', 'paint']) {
    const res = computeRankedDuelMaxDist(10, profile, clearSnap, act, 18);
    assert.ok(res.maxDist > 10, `${act} action must extend charger duel radius`);
    assert.equal(res.anchorHoldOnly, true, `${act} action beyond baseDist must set anchorHoldOnly`);
  }

  // 6b. botCoverRankedDuelParams must release holdDuelLock during objective actions and keep it for defend
  const lockBrain = {
    _perception: clearSnap,
    _coverState: { holdDuelLock: true },
  };
  const lockActor = { weapon: chargerWeapon };
  assert.equal(botCoverRankedDuelParams(lockBrain, 10, 'collect', lockActor, 14).holdDuelLock, false, 'collect must release holdDuelLock');
  assert.equal(botCoverRankedDuelParams(lockBrain, 10, 'defend', lockActor, 14).holdDuelLock, true, 'positive control: defend keeps holdDuelLock');

  // 6c. evaluateElevationPosture treats active objective push ('paint', 'carry', 'collect') as 15m anchor floor
  const shooterActor = { pos: makeVec(0, 3, 0), grounded: true, alive: true, weapon: { id: 's3-shooter-normal', catalogRecord: { family: 'shooter', range: 12 } } };
  const Gterrain = { level: { groundHeight: () => 3 }, physics: { los: () => true } };
  const moveObj = makeVec(0, 0, 1);
  const heldObj = evaluateElevationPosture({}, Gterrain, shooterActor, clearSnap, moveObj, 11, 12, 1 / 60, false, true, 'carry', 'shooter');
  assert.equal(heldObj, false, 'mid-range shooter on objective push must not be clamped to high ground');
});

test('Follow-up 7: Ranked Splatling HIDE damaged/rushed release, maxHold cap, and tail-guard release', () => {
  const hydraWeapon = { id: 's3-spinner-hyper', catalogRecord: { family: 'splatling', range: 22, chargeTime: 2.5 } };
  const profile = deriveCombatBallistics(hydraWeapon);
  const G = {
    time: 15,
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -1.45 },
    match: { ranked: true },
    level: { groundHeight: () => 0 },
    physics: {
      los: () => false,
      segment: () => ({ hit: true, dist: 1.5, block: 2, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 0.9, z: 1.5 } }),
    },
  };
  const snap = { hasTarget: true, visible: true, muzzleClear: false, aimRayClipsWall: true, occluderBlock: 2, pos: makeVec(0, 0, 14), lastSeenPos: makeVec(0, 0, 14), lastSeenAge: 0 };

  // 7a. Damaged Splatling in HIDE must NOT force it.fire = true to hold a charge while taking fire
  const damagedBrain = {
    _coverState: {
      state: 'HIDE',
      stateT: 0.2,
      hasHide: true,
      hideX: 0,
      hideZ: 0,
      hasPeek: true,
      peekX: 2,
      peekZ: 0,
      occluderBlock: 2,
    },
  };
  const damagedActor = {
    alive: true, grounded: true, hp: 50, hpMax: 100, ink: 80, lastDamage: 0.1,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0),
    weapon: hydraWeapon,
    weaponRunner: { charging: true, streaming: false, charge: 0.6 },
  };
  const itHide = { fire: false, squid: false, sub: false };
  evaluateCoverPeek(damagedBrain, G, damagedActor, 1 / 60, makeVec(0, 0, 1), itHide, snap, profile, { isRanked: true });
  assert.equal(itHide.fire, false, 'damaged/under-fire Splatling in HIDE must not hold charge into death');

  // 7b. Ranked Splatling maxHold is capped <= 1.15s (so stateT >= 1.2s exits HIDE to PEEK_OUT)
  const capBrain = {
    _coverState: {
      state: 'HIDE',
      stateT: 1.16,
      hasHide: true,
      hideX: 0,
      hideZ: 0,
      hasPeek: true,
      peekX: 2,
      peekZ: 0,
      occluderBlock: 2,
    },
  };
  const healthyActor = {
    alive: true, grounded: true, hp: 100, hpMax: 100, ink: 80, lastDamage: 2.0,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0),
    weapon: hydraWeapon,
    weaponRunner: { charging: true, streaming: false, charge: 0.5 },
  };
  evaluateCoverPeek(capBrain, G, healthyActor, 1 / 60, makeVec(0, 0, 1), { fire: true, squid: false, sub: false }, snap, profile, { isRanked: true });
  assert.equal(capBrain._coverState.state, 'PEEK_OUT', 'Ranked Splatling HIDE must exit by capped maxHold <= 1.15s');

  // 7c. botCoverTailFireGuard must not force-hold a damaged Splatling's charge
  const guardBrain = {
    mode: 'fight',
    _perception: snap,
    _chargeHoldWallT: 0,
    target: { pos: makeVec(0, 0, 18), alive: true },
  };
  const guardIt = { fire: false, squid: false, sub: false };
  botCoverTailFireGuard(guardBrain, G, damagedActor, guardIt, 18, 1 / 60);
  assert.equal(guardIt.fire, false, 'botCoverTailFireGuard must not force-hold charge when Splatling is damaged/under fire');
});

test('Follow-up 8: Stringer HIDE readyThresh aligns with #2110 (0.42 Wellstring, 0.50 other Stringers)', () => {
  const G = {
    time: 20,
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -1.45 },
    match: { ranked: true },
    level: { groundHeight: () => 0 },
    physics: { los: () => false },
  };
  const snap = { hasTarget: true, visible: true, muzzleClear: false, occluderBlock: 4, pos: makeVec(0, 0, 14), lastSeenPos: makeVec(0, 0, 14), lastSeenAge: 0 };

  const runHide = (weaponId, charge, chargeFrames = 72) => {
    const weapon = { id: weaponId, catalogRecord: { family: 'stringer', range: 19, parameters: { spl__WeaponStringerParam: { ChargeFrameFullCharge: chargeFrames } } } };
    const profile = deriveCombatBallistics(weapon);
    const brain = {
      _coverState: {
        state: 'HIDE',
        stateT: 0.1,
        hasHide: true,
        hideX: 0,
        hideZ: 0,
        hasPeek: true,
        peekX: 2,
        peekZ: 0,
        occluderBlock: 4,
      },
    };
    const actor = {
      alive: true, grounded: true, hp: 100, hpMax: 100, ink: 80, lastDamage: 2.0,
      pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0),
      weapon,
      weaponRunner: { charging: true, streaming: false, charge },
    };
    evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(0, 0, 1), { fire: true, squid: false, sub: false }, snap, profile, { isRanked: true });
    return brain._coverState.state;
  };

  assert.equal(runHide('s3-stringer-explosion', 0.43, 80), 'PEEK_OUT', 'Wellstring must exit HIDE at >= 0.42 charge');
  assert.equal(runHide('s3-stringer-explosion', 0.38, 80), 'HIDE', 'Wellstring below 0.42 stays in HIDE');
  assert.equal(runHide('s3-stringer-normal', 0.51), 'PEEK_OUT', 'Tri-Stringer must exit HIDE at >= 0.50 charge');
  assert.equal(runHide('s3-stringer-normal', 0.45), 'HIDE', 'Tri-Stringer below 0.50 stays in HIDE');
});

test('Follow-up 9: O(1) clean botCoverResetSteerState fast-path and checkLiveMuzzleWallClip same-tick cache', () => {
  // 9a. Clean brain stays clean with preserved cooldowns
  const cleanBrain = {
    a: { intent: {} },
    _coverState: { state: 'OPEN', hasHide: false, hasPeek: false, holdDuelLock: false, lockT: 0, occluderBlock: -1, scanCooldown: 0.15 },
    _terrainHoldHighGround: false,
    _terrainLipClipT: 0,
    _ledgeSafeValid: false,
    _coverBomb: null,
    _lobAimWaitT: 0,
    _terrainAnchorY: NaN,
  };
  botCoverResetSteerState(cleanBrain, true);
  assert.equal(cleanBrain._coverState.scanCooldown, 0.15);

  // 9b. checkLiveMuzzleWallClip reuses same-tick ray result and botCoverReset clears _liveClipCache
  let segCalls = 0;
  const G = {
    time: 42.25,
    physics: {
      los: () => true,
      segment() {
        segCalls++;
        return { hit: true, dist: 1.2, block: 5, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 0.9, z: 1.2 } };
      },
    },
  };
  const weapon = { id: 's3-shooter-normal', catalogRecord: { family: 'shooter', range: 12 } };
  const actor = {
    pos: makeVec(0, 0, 0),
    form: 'kid',
    aimYaw: 0,
    aimPitch: 0,
    aimDir: makeVec(0, 0, 1),
    weapon,
  };
  const brain = { a: actor };
  const snap = { visible: true, pos: makeVec(0, 0, 10), aimRayClipsWall: false, occluderBlock: -1, occluderDist: Infinity };

  assert.equal(checkLiveMuzzleWallClip(G, actor, brain, weapon, 8, snap), true);
  assert.equal(segCalls, 1);
  assert.equal(checkLiveMuzzleWallClip(G, actor, brain, weapon, 8, snap), true);
  assert.equal(segCalls, 1, 'same-tick identical checkLiveMuzzleWallClip call must hit _liveClipCache');

  botCoverReset(brain);
  assert.equal(actor._liveClipCache, null, 'botCoverReset must clear _liveClipCache');
});

test('Follow-up 10: evaluateElevationPosture flat-ground fast-exit resets stale _terrainLowBiasSide', () => {
  const G = {
    time: 10,
    PLAYER: { hp: 100, fallDeathY: -1.45 },
    level: { groundHeight: () => 0 },
    physics: { los: () => true },
  };
  const weapon = { id: 's3-shooter-normal', catalogRecord: { family: 'shooter', range: 12 } };
  const actor = { alive: true, grounded: true, hp: 100, hpMax: 100, pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0), weapon };
  const brain = { _terrainLowBiasSide: 1, _terrainHoldHighGround: false };
  const snap = { hasTarget: true, visible: true, muzzleClear: true, pos: makeVec(0, 0, 8), lastSeenPos: makeVec(0, 0, 8), lastSeenAge: 0 };
  const res = evaluateElevationPosture(brain, G, actor, snap, makeVec(0, 0, 1), 8, 12, 1 / 60, false, false, null);
  assert.equal(res, false, 'flat ground (dy=0) must fast-exit');
  assert.equal(brain._terrainLowBiasSide, 0, 'flat-ground fast-exit must clear stale _terrainLowBiasSide');
});

test('Follow-up 11: _liveClipCache separates useAimPoint, rejects +0.05 slack, and avoids earlyLedgeLip false-positive', () => {
  let segCalls = 0;
  const G = {
    time: 50.5,
    physics: {
      los: () => true,
      segment() {
        segCalls++;
        return { hit: true, dist: 1.5, block: 3, normal: { x: 0, y: 1, z: 0 }, point: { x: 0, y: 0.9, z: 1.5 } };
      },
    },
  };
  const weapon = { id: 's3-shooter-normal', catalogRecord: { family: 'shooter', range: 12 } };
  const actor = {
    pos: makeVec(0, 0, 0), form: 'kid', aimYaw: 0, aimPitch: 0,
    aimDir: makeVec(0, 0, 1), aimPoint: makeVec(0, 1.1, 8), weapon,
  };
  const brain = { a: actor };
  const snap = { visible: true, pos: makeVec(0, 0, 10), aimRayClipsWall: false, occluderBlock: -1, occluderDist: Infinity };

  // 11a. checkDist=8 hits ledge at dist 1.5 (1.5 < 8 - 0.5 => earlyLedgeLip=true)
  assert.equal(checkLiveMuzzleWallClip(G, actor, brain, weapon, 8, snap, false), true);
  assert.equal(segCalls, 1);

  // 11b. Shorter checkDist=2.0 (1.5 is NOT < 2.0 - 0.5) must miss cache and return false
  assert.equal(checkLiveMuzzleWallClip(G, actor, brain, weapon, 2.0, snap, false), false);
  assert.equal(segCalls, 2, 'shorter checkDist where cached hit dist is not earlyLedgeLip must re-raycast');

  // 11c. Switching useAimPoint=true must miss cache
  assert.equal(checkLiveMuzzleWallClip(G, actor, brain, weapon, 8, snap, true), true);
  assert.equal(segCalls, 3, 'different useAimPoint must miss _liveClipCache');
});

test('Follow-up 12: getActorMuzzlePos handles missing G.time (NaN) and invalidates mc.losOk across ticks', () => {
  let losCalls = 0;
  let losResult = true;
  const G = {
    time: 10.0,
    physics: {
      los() { losCalls++; return losResult; },
    },
  };
  const actor = {
    pos: makeVec(0, 0, 0), form: 'kid', aimYaw: 0, aimPitch: 0,
    weapon: { id: 's3-shooter-normal', catalogRecord: { family: 'shooter' } },
    character: {
      getMuzzle(out) { out.set(0, 1.0, 0.8); return out; },
    },
  };
  const m1 = getActorMuzzlePos(actor, 0, actor.weapon, makeVec(), 0, G);
  assert.equal(losCalls, 1);
  assert.ok(Math.abs(m1.z - 0.8) < 1e-3);

  // Advance G.time and flip LOS to false: mc.losOk must invalidate and re-check
  G.time = 10.016;
  losResult = false;
  const m2 = getActorMuzzlePos(actor, 0, actor.weapon, makeVec(), 0, G);
  assert.equal(losCalls, 2, 'advancing G.time must invalidate cached mc.losOk');
  assert.ok(m2.z < 0.7, 'blocked chest-to-muzzle LOS must fall back toward chest');

  // Missing G.time (undefined -> NaN) must not freeze cache forever
  const GnoTime = { physics: { los: () => true } };
  const actorNoTime = {
    pos: makeVec(0, 0, 0), form: 'kid', aimYaw: 0, aimPitch: 0,
    weapon: { id: 's3-shooter-normal', catalogRecord: { family: 'shooter' } },
    character: {
      getMuzzle(out) { out.set(actorNoTime.pos.x, 1.0, 0.8); return out; },
    },
  };
  const r1 = getActorMuzzlePos(actorNoTime, 0, actorNoTime.weapon, makeVec(), 0, GnoTime);
  assert.equal(r1.x, 0);
  actorNoTime.pos.x = 3;
  const r2 = getActorMuzzlePos(actorNoTime, 0, actorNoTime.weapon, makeVec(), 0, GnoTime);
  assert.equal(r2.x, 3, 'missing G.time must not freeze muzzle cache');
});

test('Follow-up 13: botCoverResetSteerState detects dirty OPEN fields and buildTrackedGhost gates fallback reads on _coverPerceiveSeq', () => {
  const dirtyBrain = {
    a: { intent: {} },
    _coverState: {
      state: 'OPEN', hasHide: false, hasPeek: false, holdDuelLock: false, lockT: 0, occluderBlock: -1,
      scanCooldown: 0.2, stateT: 0.5, prevCharging: true, damagedEdgeSide: 1, damagedEdgeT: 0.8,
      flankTried: true, suppressFire: true, forceSquid: true, justTransitioned: true,
    },
  };
  botCoverResetSteerState(dirtyBrain, true);
  assert.equal(dirtyBrain._coverState.stateT, 0);
  assert.equal(dirtyBrain._coverState.prevCharging, false);
  assert.equal(dirtyBrain._coverState.damagedEdgeSide, 0);
  assert.equal(dirtyBrain._coverState.damagedEdgeT, 0);
  assert.equal(dirtyBrain._coverState.flankTried, false);
  assert.equal(dirtyBrain._coverState.suppressFire, false);
  assert.equal(dirtyBrain._coverState.forceSquid, false);
  assert.equal(dirtyBrain._coverState.justTransitioned, false);
  assert.equal(dirtyBrain._coverState.scanCooldown, 0.2, 'cooldown must still be preserved');

  // buildTrackedGhost must NOT read target.pos on inter-perceive tick
  let posReads = 0;
  const target = {
    alive: true,
    get pos() { posReads++; return makeVec(5, 0, 5); },
    vel: makeVec(0, 0, 0),
    form: 'kid',
  };
  const brain = {
    target,
    seeTimer: 1.2,
    _coverPerceiveSeq: 10,
    _coverLastSyncedPerceiveSeq: 10,
    _coverPerceivedThisTick: false, // real inter-perceive tick (seq matches last sync, not perceived this tick)
    _perception: { hasTarget: false, _hasSeenPos: false },
  };
  const ghost = buildTrackedGhost(brain);
  assert.equal(posReads, 0, 'inter-perceive buildTrackedGhost must never read live target.pos');
  assert.equal(ghost.pos.x, 0);
});

test('Follow-up 14: botCoverRankedDuelParams 0.15s _duelMuzzleGraceT hysteresis and Ranked Zones paint tailFireGuard exemption', () => {
  const weapon = { id: 's3-charger-normal', catalogRecord: { family: 'charger', range: 24, matchmakingRange: 24 } };
  const actor = { alive: true, grounded: true, hp: 100, hpMax: 100, ink: 80, pos: makeVec(0, 0, 0), weapon, weaponRunner: {} };
  const brain = {
    a: actor,
    mode: 'ranked',
    _rankedAction: 'fight',
    _perception: { hasTarget: true, visible: true, muzzleClear: true, pos: makeVec(0, 0, 20) },
  };
  const p1 = botCoverRankedDuelParams(brain, 14, 'fight', actor, 20, 1 / 60);
  assert.ok(p1.duelMaxDist > 14, 'clear muzzle must extend charger ranked duel range');
  assert.ok(brain._duelMuzzleGraceT >= 0.14 && brain._duelMuzzleGraceT <= 0.16, 'clear muzzle must refresh _duelMuzzleGraceT to 0.15s');

  // Next tick: brief muzzleClear flicker to false stays extended during 0.15s grace
  brain._perception.muzzleClear = false;
  const p2 = botCoverRankedDuelParams(brain, 14, 'fight', actor, 20, 0.08);
  assert.ok(p2.duelMaxDist > 14, 'brief muzzle occlusion must preserve duel extension within 0.15s hysteresis grace');

  // After grace expires (> 0.15s total), duelMaxDist reverts to baseDist
  const p3 = botCoverRankedDuelParams(brain, 14, 'fight', actor, 20, 0.10);
  assert.equal(p3.duelMaxDist, 14, 'duelMaxDist must revert to baseDist once hysteresis grace expires');

  // botCoverTailFireGuard must exempt Ranked Zones paint action from blocking fire
  const G = {
    time: 12,
    physics: {
      los: () => true,
      segment: () => ({ hit: true, dist: 1.0, block: 2, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 0.9, z: 1.0 } }),
    },
    match: { ranked: { mode: 'zones' } },
  };
  const shooterActor = { alive: true, grounded: true, hp: 100, hpMax: 100, ink: 80, pos: makeVec(0, 0, 0), aimDir: makeVec(0, 0, 1), weapon: { id: 's3-shooter-normal', catalogRecord: { family: 'shooter', range: 12 } }, weaponRunner: {} };
  const paintBrain = {
    a: shooterActor,
    mode: 'ranked',
    _rankedAction: 'paint',
    _perception: { hasTarget: true, visible: true, muzzleClear: false, occluderBlock: 2, pos: makeVec(0, 0, 8) },
  };
  const paintIt = { fire: true, squid: false, sub: false };
  botCoverTailFireGuard(paintBrain, G, shooterActor, paintIt, 8, 1 / 60);
  assert.equal(paintIt.fire, true, 'Ranked Zones paint action must not be blocked by tail fire guard');
});

test('Follow-up 15: Charger HIDE damaged unsafeHideHold drops charge + botCoverTailFireGuard unified 0.20s holdCap', () => {
  const G = {
    time: 30,
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -1.45 },
    match: { ranked: true },
    level: { groundHeight: () => 0 },
    physics: { los: () => false },
  };
  const chargerWeapon = { id: 's3-charger-normal', catalogRecord: { family: 'charger', range: 24 } };
  const profile = deriveCombatBallistics(chargerWeapon);
  const snap = { hasTarget: true, visible: true, muzzleClear: false, occluderBlock: 4, pos: makeVec(0, 0, 14), lastSeenPos: makeVec(0, 0, 14), lastSeenAge: 0 };

  // Damaged charger in HIDE must release charge (it.fire = false, suppressFire = true) instead of holding until death
  const brainHide = {
    _coverState: {
      state: 'HIDE', stateT: 0.1, hasHide: true, hideX: 0, hideZ: 0,
      hasPeek: true, peekX: 2, peekZ: 0, occluderBlock: 4,
    },
  };
  const damagedCharger = {
    alive: true, grounded: true, hp: 40, hpMax: 100, ink: 80, lastDamage: 0.1,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0), aimDir: makeVec(0, 0, 1),
    weapon: chargerWeapon, weaponRunner: { charging: true, streaming: false, charge: 0.6 },
  };
  const hideIt = { fire: true, squid: false, sub: false };
  evaluateCoverPeek(brainHide, G, damagedCharger, 1 / 60, makeVec(0, 0, 1), hideIt, snap, profile, { isRanked: true });
  assert.equal(hideIt.fire, false, 'damaged Charger in HIDE must drop charge instead of dying holding charge');
  assert.equal(brainHide._coverState.suppressFire, true);

  // Damaged charger in botCoverTailFireGuard must not force-hold charge (it.fire stays false)
  const Gclip = {
    time: 31,
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: () => true,
      segment: () => ({ hit: true, dist: 1.0, block: 4, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 0.9, z: 1.0 } }),
    },
  };
  const guardBrain = {
    a: damagedCharger, mode: 'fight', _chargeHoldWallT: 0,
    _perception: { hasTarget: true, visible: true, muzzleClear: false, occluderBlock: 4, pos: makeVec(0, 0, 14) },
  };
  const guardIt = { fire: false, squid: false, sub: false };
  botCoverTailFireGuard(guardBrain, Gclip, damagedCharger, guardIt, 14, 1 / 60);
  assert.equal(guardIt.fire, false, 'damaged Charger must not force-hold charge in botCoverTailFireGuard');
});

test('Follow-up 16: computeRankedDuelMaxDist baseDist<=0 & paint<=8 boundaries + evaluateElevationPosture symmetric charging & emergency low-HP drop', () => {
  const chargerWeapon = { id: 's3-charger-normal', catalogRecord: { family: 'charger', range: 24 } };
  const chargerProfile = deriveCombatBallistics(chargerWeapon);
  const clearSnap = { hasTarget: true, visible: true, muzzleClear: true, pos: makeVec(0, 0, 14), lastSeenPos: makeVec(0, 0, 14), lastSeenAge: 0 };

  // 16a. baseDist <= 0 must return { maxDist: 0, anchorHoldOnly: false } (never inflate to 12m)
  const zeroRes = computeRankedDuelMaxDist(0, chargerProfile, clearSnap, 'defend', 5);
  assert.equal(zeroRes.maxDist, 0, 'baseDist === 0 must not inflate duel range');
  assert.equal(zeroRes.anchorHoldOnly, false);
  const negRes = computeRankedDuelMaxDist(-2, chargerProfile, clearSnap, 'defend', 5);
  assert.equal(negRes.maxDist, 0, 'negative baseDist must clamp to 0');

  // 16b. action === 'paint' && safeBase <= 8 (Zones focus-mode painter) must not extend to long-range duel
  const paintFocusRes = computeRankedDuelMaxDist(8, chargerProfile, clearSnap, 'paint', 14);
  assert.equal(paintFocusRes.maxDist, 8, 'focus-mode paint (baseDist <= 8) must stay capped at safeBase');
  assert.equal(paintFocusRes.anchorHoldOnly, false);

  // Positive control: baseDist = 12, action = 'paint' still extends for visible muzzle-clear charger
  const paintNormalRes = computeRankedDuelMaxDist(12, chargerProfile, clearSnap, 'paint', 14);
  assert.ok(paintNormalRes.maxDist > 12, 'positive control: baseDist=12 paint extends for charger');
  assert.equal(paintNormalRes.anchorHoldOnly, true);

  // 16c. evaluateElevationPosture symmetric !charging guard for splatling & stringer + emergency low-HP drop
  const Gledge = {
    PLAYER: { hp: 100, fallDeathY: -5 },
    level: {
      groundHeight: (x, z) => ((Math.abs(x) <= 0.2 && Math.abs(z) <= 0.2) ? 3.0 : 0.5),
    },
    physics: { los: () => true },
  };
  const splatlingWeapon = { id: 's3-spinner-normal', catalogRecord: { family: 'splatling', range: 20 } };
  const stringerWeapon = { id: 's3-stringer-normal', catalogRecord: { family: 'stringer', range: 20 } };

  // Healthy rushed splatling while charging stays clamped on perch
  const spCharging = {
    pos: makeVec(0, 3.0, 0), grounded: true, alive: true, hp: 70, hpMax: 100,
    weapon: splatlingWeapon, weaponRunner: { charging: true, charge: 0.5 },
  };
  const spMove1 = makeVec(0, 0, 1);
  const spHeld1 = evaluateElevationPosture({ _terrainAnchorY: 3.0 }, Gledge, spCharging, clearSnap, spMove1, 12, 20, 1 / 60, false, false, null, 'splatling');
  assert.equal(spHeld1, true, 'healthy charging splatling stays clamped on perch');
  assert.equal(spMove1.z, 0);

  // Healthy rushed stringer while charging stays clamped on perch
  const stCharging = {
    pos: makeVec(0, 3.0, 0), grounded: true, alive: true, hp: 55, hpMax: 100,
    weapon: stringerWeapon, weaponRunner: { charging: true, charge: 0.5 },
  };
  const stMove1 = makeVec(0, 0, 1);
  const stHeld1 = evaluateElevationPosture({ _terrainAnchorY: 3.0 }, Gledge, stCharging, clearSnap, stMove1, 12, 20, 1 / 60, false, false, null, 'stringer');
  assert.equal(stHeld1, true, 'healthy charging stringer stays clamped on perch');
  assert.equal(stMove1.z, 0);

  // Non-charging rushed splatling & stringer drop voluntarily
  const spFree = { ...spCharging, weaponRunner: { charging: false, charge: 0 } };
  assert.equal(
    evaluateElevationPosture({ _terrainAnchorY: 3.0 }, Gledge, spFree, clearSnap, makeVec(0, 0, 1), 12, 20, 1 / 60, false, false, null, 'splatling'),
    false,
    'non-charging rushed splatling drops voluntarily off safe perch'
  );
  const stFree = { ...stCharging, weaponRunner: { charging: false, charge: 0 } };
  assert.equal(
    evaluateElevationPosture({ _terrainAnchorY: 3.0 }, Gledge, stFree, clearSnap, makeVec(0, 0, 1), 12, 20, 1 / 60, false, false, null, 'stringer'),
    false,
    'non-charging rushed stringer drops voluntarily off safe perch'
  );

  // Emergency low-HP (< 45%) charging splatling drops off safe perch instead of dying mid-charge
  const spCritical = { ...spCharging, hp: 35, hpMax: 100 };
  assert.equal(
    evaluateElevationPosture({ _terrainAnchorY: 3.0 }, Gledge, spCritical, clearSnap, makeVec(0, 0, 1), 12, 20, 1 / 60, false, false, null, 'splatling'),
    false,
    'emergency low-HP (<45%) charging splatling must drop off safe perch instead of dying pinned'
  );
});

test('Follow-up 17: botSafeRankedFire uses botRefillPuddleMinInkFrac so legacy slosher/roller stop firing before dry-fire', () => {
  const slosherActor = {
    weapon: { id: 'slosher', kind: 'slosher', inkPerShot: 7 },
    weaponRunner: { cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  botSafeRankedFire({}, slosherActor, 1 / 60, 0.05);
  assert.equal(slosherActor.intent.fire, false, 'legacy slosher at 5% ink (< 7% shot + 1% margin) must not dry-fire');

  const rollerActor = {
    weapon: { id: 'roller', kind: 'roller', flickInk: 9 },
    weaponRunner: { cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  botSafeRankedFire({}, rollerActor, 1 / 60, 0.06);
  assert.equal(rollerActor.intent.fire, false, 'legacy roller at 6% ink (< 9% flick + 1% margin) must not dry-fire');

  // Positive control: plenty of ink allows firing
  slosherActor.intent.fire = false;
  botSafeRankedFire({}, slosherActor, 1 / 60, 0.50);
  assert.equal(slosherActor.intent.fire, true, 'positive control: legacy slosher fires with 50% ink');

  // R-PEN rounds already loaded fire without more ink, below the floor too.
  const pencil = (rounds) => ({
    weapon: { id: 's3-charger-pencil', kind: 'catalog', sourceMainActor: 'WeaponChargerPencil', behaviorKind: 'charger', catalogRecord: { family: 'charger' }, inkPerShot: 9 },
    weaponRunner: { cooldown: 0, catalogState: { rounds, pending: false } },
    intent: { fire: false, squid: false },
  });
  const loaded = pencil(3);
  botSafeRankedFire({}, loaded, 1 / 60, 0.04);
  assert.equal(loaded.intent.fire, true, 'loaded R-PEN fires its stored rounds at 4% ink');
  const empty = pencil(0);
  empty.intent.fire = true;
  botSafeRankedFire({}, empty, 1 / 60, 0.04);
  assert.equal(empty.intent.fire, false, 'an empty R-PEN still respects the ink floor');
  // The ranked Layer 2 paint gate uses the same check (review 4901422764).
  assert.equal(botHasLoadedPencilRounds(loaded), true);
  assert.equal(botHasLoadedPencilRounds(empty), false);
  assert.equal(botHasLoadedPencilRounds(slosherActor), false);

  // applyRankedNavMovementPaint must also respect refTh.shotCost on enemy ink (legacy roller flickInk=9)
  const navRollerActor = {
    alive: true, team: 0, grounded: true, groundTeam: 2, ink: 8,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 1),
    weapon: { id: 'roller', kind: 'roller', flickInk: 9, range: 10 },
    weaponRunner: { cooldown: 0 },
    intent: { move: makeVec(0, 0, 1), fire: true, squid: false, sub: false, jump: false },
  };
  const navG = { time: 10, paint: { teamAt: () => 2 } };
  const navBrainLow = { a: navRollerActor, t: 10 };
  const navResLow = applyRankedNavMovementPaint(
    navBrainLow, 1 / 60, makeVec(0, 0, 1), { x: 0, y: 0, z: 12 }, { action: 'paint' },
    { mode: 'zones' }, {}, navG, { action: 'paint', horizontal: 12, dy: 0, wantYaw: 0, wantPitch: 0, weaponRange: 10 }
  );
  assert.equal(navResLow?.handled, false, 'transit paint must skip TRANSIT_PAINT for legacy roller on enemy ink at 8% (< 9% + 1%)');

  navRollerActor.ink = 25;
  const navBrainOk = { a: navRollerActor, t: 10 };
  const navResOk = applyRankedNavMovementPaint(
    navBrainOk, 1 / 60, makeVec(0, 0, 1), { x: 0, y: 0, z: 12 }, { action: 'paint' },
    { mode: 'zones' }, {}, navG, { action: 'paint', horizontal: 12, dy: 0, wantYaw: 0, wantPitch: 0, weaponRange: 10 }
  );
  assert.equal(navResOk?.handled, true);
  assert.equal(navRollerActor.intent.fire, true, 'positive control: transit paint fires legacy roller on enemy ink at 25% ink');
});

test('Follow-up 18: ranked/bots.mjs behavioral invariants (keepCharging release cap, compact exit hysteresis, target-switch reset, !goal mode preservation)', () => {
  const makeRankedHarness = ({ mode = 'zones', goal = null, nativeMode = 'ranked', nativeFire = false, nativeSquid = false } = {}) => {
    let tailCalls = 0;
    let lastIntentAtTail = null;
    class FakeBotBrain {
      constructor(actor) {
        this.a = actor;
        this.mode = 'ranked';
        this.seeTimer = 1.5;
        this.target = null;
        this.retreatT = 0;
        this.path = null;
        this.pi = 0;
        this.chargeRelease = 0.92;
        this.diff = { aimErr: 0.05 };
      }
      _trackedTarget() { return this.target; }
      _targetHidden() { return false; }
      _steer() { const v = makeVec(0, 0, 1); v.lengthSq = function () { return this.x * this.x + this.y * this.y + this.z * this.z; }; return v; }
      update(dt) {
        this.mode = nativeMode;
        this.a.intent.fire = nativeFire;
        this.a.intent.squid = nativeSquid;
        this._tail(dt, makeVec(0, 0, 1), 0, 0, 0, false);
      }
      _tail() {
        tailCalls++;
        lastIntentAtTail = { fire: this.a.intent.fire, squid: this.a.intent.squid };
      }
    }
    const rankedState = {
      active: true,
      mode,
      stage: { id: 'test' },
      rule: { state: {}, botGoal: () => goal },
    };
    const G = {
      time: 20,
      PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
      match: { state: 'playing', ranked: rankedState },
      level: { groundHeight: () => 0 },
      physics: { los: () => true, segment: () => ({ hit: false }) },
      paint: { teamAt: () => 1 },
      nav: { nearest: () => 0, nodes: [{ x: 0, y: 0, z: 8 }], path: () => [{ x: 0, y: 0, z: 8 }] },
    };
    installRankedBots({ BotBrain: FakeBotBrain, G, PLAYER: G.PLAYER });
    return {
      FakeBotBrain,
      G,
      rankedState,
      getTailCalls: () => tailCalls,
      getLastIntentAtTail: () => lastIntentAtTail,
    };
  };

  // 18a. retreatRejected && keepCharging: charger at 0.55 restores fire=true & squid=false; ready charge (0.95 >= 0.92) does NOT force fire=true; charger at 0.20 rejects back to 'ranked'
  const h1 = makeRankedHarness({
    mode: 'zones',
    goal: { pos: [0, 0, 10], action: 'defend' },
    nativeMode: 'retreat',
    nativeFire: false,
    nativeSquid: true,
  });
  const enemy1 = { alive: true, team: 1, pos: makeVec(0, 0, 10), vel: makeVec(0, 0, 0), form: 'kid' };
  const actorCharger = {
    alive: true, team: 0, grounded: true, hp: 40, hpMax: 100, ink: 80, lastDamage: 0.1,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0), aimYaw: 0, aimPitch: 0, aimPoint: makeVec(0, 0, 10),
    weapon: { id: 's3-charger-normal', catalogRecord: { family: 'charger', range: 22 } },
    weaponRunner: { charging: true, charge: 0.55 },
    intent: { move: makeVec(0, 0, 0), fire: false, squid: true, sub: false, jump: false },
  };
  const b1 = new h1.FakeBotBrain(actorCharger);
  b1.target = enemy1;
  b1.update(1 / 60);
  assert.equal(b1.mode, 'fight', 'charger at 0.55 charge must keep fight mode on retreatRejected');
  assert.equal(h1.getLastIntentAtTail().fire, true, 'keepCharging must restore fire=true while charge < chargeRelease');
  assert.equal(h1.getLastIntentAtTail().squid, false, 'keepCharging must clear squid=false');

  // Ready full charge (>= chargeRelease 0.92) must NOT force fire=true (allows immediate release)
  actorCharger.weaponRunner.charge = 0.95;
  b1.update(1 / 60);
  assert.equal(h1.getLastIntentAtTail().fire, false, 'keepCharging must not force fire=true once charge >= chargeRelease');
  assert.equal(h1.getLastIntentAtTail().squid, false);

  // Early charger charge (0.20 < 0.45) rejects back to 'ranked'
  actorCharger.weaponRunner.charge = 0.20;
  b1.update(1 / 60);
  assert.equal(b1.mode, 'ranked', 'early charger charge (< 0.45) must reject back to ranked instead of holding');

  // 18b. !goal grace must preserve 'refill' and 'retreat' instead of forcing 'ranked'
  const h2 = makeRankedHarness({ mode: 'zones', goal: null, nativeMode: 'refill' });
  const actorRefill = {
    alive: true, team: 0, grounded: true, hp: 100, hpMax: 100, ink: 10,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0), aimYaw: 0, aimPitch: 0, aimPoint: makeVec(0, 0, 5),
    weapon: { id: 'shooter', kind: 'shooter' },
    weaponRunner: {},
    intent: { move: makeVec(0, 0, 0), fire: false, squid: true, sub: false, jump: false },
  };
  const b2 = new h2.FakeBotBrain(actorRefill);
  b2._rankedNoGoalGraceT = 0.25;
  b2.update(1 / 60);
  assert.equal(b2.mode, 'refill', '!goal grace must not overwrite refill mode with ranked');

  // 18c. _rankedDuelDwellT resets on switch to a different non-null target & compact exit hysteresis works on collect
  const h3 = makeRankedHarness({
    mode: 'clams',
    goal: { pos: [0, 0, 8], action: 'collect' },
    nativeMode: 'fight',
  });
  const enemyA = { alive: true, team: 1, pos: makeVec(0, 0, 17.0), vel: makeVec(0, 0, 0), form: 'kid' };
  const enemyB = { alive: true, team: 1, pos: makeVec(0, 0, 17.0), vel: makeVec(0, 0, 0), form: 'kid' };
  const actorClam = {
    alive: true, team: 0, grounded: true, hp: 100, hpMax: 100, ink: 80,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0), aimYaw: 0, aimPitch: 0, aimPoint: makeVec(0, 0, 17),
    weapon: { id: 'shooter', kind: 'shooter' },
    weaponRunner: {},
    intent: { move: makeVec(0, 0, 0), fire: true, squid: false, sub: false, jump: false },
  };
  const b3 = new h3.FakeBotBrain(actorClam);
  b3.mode = 'fight';
  b3.target = enemyA;
  b3._rankedDuelTargetRef = enemyA;
  b3._rankedDuelDwellT = 0.15;
  // At 17.0m (base 16m + compact exit 1.75m = 17.75m), same target stays in duel via compact exit hysteresis
  b3.update(1 / 60);
  assert.equal(b3.mode, 'fight', 'compact exit hysteresis (+1.75m) retains fight mode for same target at 17.0m');
  assert.ok(b3._rankedDuelDwellT > 0, 'compact exit hysteresis decays positive dwell timer while still dueling');
  // Switching to a different target enemyB at 17.0m resets _rankedDuelDwellT and exits duel to ranked
  b3.mode = 'fight';
  b3.target = enemyB;
  b3._rankedDuelDwellT = 0.15;
  b3.update(1 / 60);
  assert.equal(b3.mode, 'ranked', 'switching to a different target resets _rankedDuelDwellT and exits duel to ranked');
  assert.equal(b3._rankedDuelDwellT, 0, '_rankedDuelDwellT is zeroed after target switch exit');
});

test('Follow-up 19: ranked/bots.mjs modeThrash fixes (compact briefHiddenOk, target-switch dwell reset, blockNativeRetreat threshold & teamPlan lock)', () => {
  const makeH = ({ mode = 'tower', goal = null, nativeMode = 'fight', hidden = false, onNativeUpdate = null } = {}) => {
    let observedBlockRetreat = null;
    class FakeBotBrain {
      constructor(actor) {
        this.a = actor;
        this.mode = 'ranked';
        this.seeTimer = 1.2;
        this.target = null;
        this.retreatT = 0;
        this.path = null;
        this.pi = 0;
        this.chargeRelease = 0.92;
        this.diff = { aimErr: 0.05 };
      }
      _trackedTarget() { return this.target; }
      _targetHidden() { return hidden; }
      _steer() {
        const v = makeVec(0, 0, 1);
        v.lengthSq = function () { return this.x * this.x + this.y * this.y + this.z * this.z; };
        return v;
      }
      update(dt) {
        observedBlockRetreat = this._rankedBlockNativeRetreat;
        if (onNativeUpdate) onNativeUpdate(this);
        this.mode = nativeMode;
        this._tail(dt, makeVec(0, 0, 1), 0, 0, 0, false);
      }
      _tail() {}
    }
    const rankedState = {
      active: true,
      mode,
      stage: { id: 'test' },
      rule: { state: {}, botGoal: () => goal },
    };
    const G = {
      time: 20,
      PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
      match: { state: 'playing', ranked: rankedState },
      level: { groundHeight: () => 0 },
      physics: { los: () => true, segment: () => ({ hit: false }) },
      paint: { teamAt: () => 1 },
      nav: { nearest: () => 0, nodes: [{ x: 0, y: 0, z: 8 }], path: () => [{ x: 0, y: 0, z: 8 }] },
    };
    installRankedBots({ BotBrain: FakeBotBrain, G, PLAYER: G.PLAYER });
    return { FakeBotBrain, getObservedBlockRetreat: () => observedBlockRetreat };
  };

  // 19a. allowCompactExitHysteresis (allowDuelHysteresis=false, !clamCombat) allows briefHiddenOk when seeTimer > 0.80
  // Rainmaker barrier sets allowDuelHysteresis=false and allowCompactExitHysteresis=true (duelMaxDist > 0).
  const hFlicker = makeH({ mode: 'rainmaker', goal: { pos: [0, 0, 8], action: 'barrier' }, nativeMode: 'fight', hidden: true });
  const enemyClose = { alive: true, team: 1, pos: makeVec(0, 0, 6), vel: makeVec(0, 0, 0), form: 'kid' };
  const actorRide = {
    alive: true, team: 0, slot: 1, grounded: true, hp: 100, hpMax: 100, ink: 80,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0), aimYaw: 0, aimPitch: 0, aimPoint: makeVec(0, 0, 6),
    weapon: { id: 'shooter', kind: 'shooter' },
    weaponRunner: {},
    intent: { move: makeVec(0, 0, 0), fire: true, squid: false, sub: false, jump: false },
  };
  const bRide = new hFlicker.FakeBotBrain(actorRide);
  bRide.mode = 'fight';
  bRide.target = enemyClose;
  bRide._perception = { hasTarget: true, visible: false, pos: enemyClose.pos };
  bRide._rankedDuelTargetRef = enemyClose;
  bRide._rankedDuelDwellT = 0.30;
  bRide.seeTimer = 0.85;
  bRide.update(1 / 60);
  assert.equal(bRide.mode, 'fight', 'compact exit hysteresis briefHiddenOk keeps fight across brief hidden flicker when seeTimer = 0.85 > 0.80');

  // Negative control at seeTimer = 0.75 (strictly between 0.70 and 0.80): proves compact 0.80 threshold (not 0.70) is exercised
  bRide.mode = 'fight';
  bRide._rankedDuelDwellT = 0.30;
  bRide.seeTimer = 0.75;
  bRide.update(1 / 60);
  assert.equal(bRide.mode, 'ranked', 'compact briefHiddenOk must exit to ranked when seeTimer = 0.75 <= 0.80');

  // 19b. Target switch to a hidden new enemy with high seeTimer=1.2 must NOT inherit prior target's dwell / briefHiddenOk
  const hSw = makeH({ mode: 'zones', goal: { pos: [0, 0, 8], action: 'defend' }, nativeMode: 'fight', hidden: true });
  const enemy1 = { alive: true, team: 1, pos: makeVec(0, 0, 8), vel: makeVec(0, 0, 0), form: 'kid' };
  const enemy2 = { alive: true, team: 1, pos: makeVec(0, 0, 9), vel: makeVec(0, 0, 0), form: 'kid' };
  const bSw = new hSw.FakeBotBrain({ ...actorRide, intent: { move: makeVec(0, 0, 0), fire: true, squid: false, sub: false, jump: false } });
  bSw.mode = 'fight';
  bSw.target = enemy2;
  bSw._perception = { hasTarget: true, visible: false, pos: enemy2.pos };
  bSw._rankedDuelTargetRef = enemy1;
  bSw._rankedDuelDwellT = 0.30;
  bSw.seeTimer = 1.2;
  bSw.update(1 / 60);
  assert.equal(bSw.mode, 'ranked', 'switching to a hidden new target must clear stale dwell instead of inheriting briefHiddenOk');
  assert.equal(bSw._rankedDuelDwellT, 0, 'target switch must reset _rankedDuelDwellT to 0');

  // 19c. blockNativeRetreat honors previous tick teamPlan _rankedAction='carry' lock even when preGoal is 'collect' (and allows legitimate retreat when unlocked)
  const hRet = makeH({ mode: 'clams', goal: { pos: [0, 0, 8], action: 'collect' }, nativeMode: 'fight', hidden: false });
  const actorFront = {
    alive: true, team: 0, grounded: true, hp: 30, hpMax: 100, ink: 80, lastDamage: 0.1,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0), aimYaw: 0, aimPitch: 0, aimPoint: makeVec(0, 0, 8),
    weapon: { id: 'shooter', kind: 'shooter' },
    weaponRunner: {},
    intent: { move: makeVec(0, 0, 0), fire: true, squid: false, sub: false, jump: false },
  };
  const bFront = new hRet.FakeBotBrain(actorFront);
  bFront.mode = 'fight';
  bFront.target = enemy1;
  bFront._rankedAction = 'carry';
  bFront.update(1 / 60);
  assert.equal(hRet.getObservedBlockRetreat(), true, 'teamPlan _rankedAction=carry at 30% HP must set _rankedBlockNativeRetreat=true');

  // Negative control: unlocked collect at 30% HP with recent damage does NOT block native retreat
  bFront._rankedAction = 'collect';
  bFront.update(1 / 60);
  assert.equal(hRet.getObservedBlockRetreat(), false, 'unlocked collect at 30% HP with recent damage allows native retreat');

  // 19d. blockNativeRetreat honors previous tick teamPlan _rankedAction='paint' lock even when preGoal is 'defend'
  const hTeam = makeH({ mode: 'tower', goal: { pos: [0, 0, 8], action: 'defend' }, nativeMode: 'fight', hidden: false });
  const actorBack = {
    alive: true, team: 0, grounded: true, hp: 26, hpMax: 100, ink: 80, lastDamage: 0.1,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0), aimYaw: 0, aimPitch: 0, aimPoint: makeVec(0, 0, 8),
    weapon: { id: 's3-charger-normal', catalogRecord: { family: 'charger', range: 22 } },
    weaponRunner: {},
    intent: { move: makeVec(0, 0, 0), fire: true, squid: false, sub: false, jump: false },
  };
  const bBack = new hTeam.FakeBotBrain(actorBack);
  bBack.mode = 'fight';
  bBack.target = enemy1;
  bBack._rankedAction = 'paint';
  bBack.update(1 / 60);
  assert.equal(hTeam.getObservedBlockRetreat(), true, 'teamPlan _rankedAction=paint at 26% HP must set _rankedBlockNativeRetreat=true');

  // Negative control: prevRankedAction='paint' at 20% HP (< 0.25) unlocks and allows native retreat
  actorBack.hp = 20;
  bBack._rankedAction = 'paint';
  bBack.update(1 / 60);
  assert.equal(hTeam.getObservedBlockRetreat(), false, 'teamPlan _rankedAction=paint below 25% HP must unlock native retreat');
});

test('Follow-up 20: !goal active-target grace, compact 0.30s dwell hysteresis, and universal non-charge tailFireGuard ink floor', () => {
  const makeH = ({ mode = 'zones', goal = { pos: [0, 0, 8], action: 'defend' }, nativeMode = 'fight', hidden = false } = {}) => {
    class FakeBotBrain {
      constructor(a) {
        this.a = a;
        this.mode = 'ranked';
        this.t = 1;
        this.retreatT = 2.0;
        this.path = [{ x: 0, y: 0, z: -6 }];
        this.pi = 0;
        this.seeTimer = 1.2;
        this.target = null;
        this.aimYaw = 0;
        this.aimPitch = 0;
        this.fireOn = true;
        this._perception = null;
      }
      _trackedTarget() { return this.target; }
      _targetHidden() { return hidden; }
      _steer() { return makeVec(0, 0, 1); }
      update(dt) {
        this.t += dt;
        this.mode = nativeMode;
        this._tail(dt, makeVec(0, 0, 1), 0, 0, 0, false);
      }
      _tail() {}
    }
    const G = {
      time: 20,
      PLAYER: { hp: 100, inkMax: 100, fallDeathY: -5 },
      match: {
        state: 'playing',
        playing: () => true,
        ranked: {
          active: true,
          mode,
          stage: { id: 'test' },
          rule: { state: {}, botGoal: () => goal },
          frame: { actors: [], inputs: {} },
        },
        rankedWorld: {},
      },
      level: { groundHeight: () => 0 },
      physics: { los: () => true, segment: () => ({ hit: false }) },
      paint: { teamAt: () => 1 },
      nav: { nearest: () => 0, nodes: [{ x: 0, y: 0, z: 8 }], path: () => [{ x: 0, y: 0, z: 8 }] },
    };
    installRankedBots({ BotBrain: FakeBotBrain, G, PLAYER: G.PLAYER });
    return { FakeBotBrain };
  };

  const enemyFar = { alive: true, team: 1, pos: makeVec(0, 0, 20), vel: makeVec(0, 0, 0), form: 'kid' };
  const enemyMid = { alive: true, team: 1, pos: makeVec(0, 0, 10), vel: makeVec(0, 0, 0), form: 'kid' };
  const enemyCompact = { alive: true, team: 1, pos: makeVec(0, 0, 6), vel: makeVec(0, 0, 0), form: 'kid' };
  const mkActor = (overrides = {}) => ({
    alive: true, team: 0, slot: 1, grounded: true, hp: 100, hpMax: 100, ink: 80, lastDamage: 5.0,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0), aimYaw: 0, aimPitch: 0, aimPoint: makeVec(0, 0, 10),
    weapon: { id: 'shooter', kind: 'shooter' },
    weaponRunner: {},
    intent: { move: makeVec(0, 0, 0), fire: true, squid: false, sub: false, jump: false },
    ...overrides,
  });

  // 20a. allowCompactExitHysteresis arms 0.30s dwell and applies 1.75m compact exit margin (baseDuelMaxDist=16 -> exit=17.75)
  const hComp = makeH({ mode: 'rainmaker', goal: { pos: [0, 0, 8], action: 'barrier' }, nativeMode: 'fight', hidden: false });
  const bComp = new hComp.FakeBotBrain(mkActor());
  bComp.mode = 'fight';
  bComp.target = enemyCompact;
  bComp._perception = { hasTarget: true, visible: true, pos: enemyCompact.pos };
  bComp.update(1 / 60);
  assert.equal(bComp.mode, 'fight');
  assert.equal(bComp._rankedDuelDwellT, 0.30, 'compact exit hysteresis arms 0.30s duel dwell');
  // At 17.5m (between 16m duelMaxDist and 17.75m compact exit), active dwell keeps fight
  enemyCompact.pos.z = 17.5;
  bComp.update(1 / 60);
  assert.equal(bComp.mode, 'fight', 'compact 1.75m exit margin holds fight at 17.5m <= 17.75m');
  // At 18.0m (> 17.75m compact exit), bot exits cleanly back to ranked
  enemyCompact.pos.z = 18.0;
  bComp.update(1 / 60);
  assert.equal(bComp.mode, 'ranked', 'compact 1.75m exit margin exits to ranked at 18.0m > 17.75m');

  // 20b. !goal grace guard holds ranked when active target is out of range (>12m) or hidden, up to 0.40s
  const hNg = makeH({ mode: 'clams', goal: null, nativeMode: 'fight', hidden: false });
  const bNg = new hNg.FakeBotBrain(mkActor());
  bNg.mode = 'ranked';
  bNg.target = enemyFar; // 20m > 12m
  bNg._perception = { hasTarget: true, visible: true, pos: enemyFar.pos };
  bNg.update(0.10);
  assert.equal(bNg.mode, 'ranked', '!goal grace holds ranked when active target is >12m away');

  // Negative control: after > 0.40s grace expires, !goal yields to fight
  bNg._rankedNoGoalGraceT = 0.38;
  bNg.update(0.05);
  assert.equal(bNg.mode, 'fight', '!goal grace expires after 0.40s');

  // Hidden close target (<= 12m, visible=false) also triggers !goal grace (ngHidden branch)
  const hNgHid = makeH({ mode: 'clams', goal: null, nativeMode: 'fight', hidden: true });
  const bNgHid = new hNgHid.FakeBotBrain(mkActor());
  bNgHid.mode = 'ranked';
  bNgHid.target = enemyMid; // 10m <= 12m, but hidden
  bNgHid._perception = { hasTarget: true, visible: false, pos: enemyMid.pos };
  bNgHid.update(0.10);
  assert.equal(bNgHid.mode, 'ranked', '!goal grace holds ranked when active target is hidden (ngHidden)');

  // Negative control: close visible enemy (<= 12m) is not held in ranked during !goal
  bNg.mode = 'ranked';
  bNg._rankedNoGoalGraceT = 0;
  bNg.target = enemyMid; // 10m <= 12m
  bNg._perception = { hasTarget: true, visible: true, pos: enemyMid.pos };
  bNg.update(1 / 60);
  assert.equal(bNg.mode, 'fight', 'close visible enemy <= 12m enters fight even on !goal tick');

  // 20c. botCoverTailFireGuard enforces non-charge ink floor across all families and modes (including _footPaint / ranked paint / barrier)
  const gInk = { PLAYER: { inkMax: 100 }, physics: { segment: () => ({ hit: false }) } };
  const sloshWep = { id: 'slosher', kind: 'slosher', inkPerShot: 8 };
  const rollerWep = { id: 'roller', kind: 'roller', flickInk: 9 };
  const brainInk = { mode: 'fight', _perception: { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 8 } } };

  const itSloshLow = { fire: true, squid: false };
  botCoverTailFireGuard(brainInk, gInk, { alive: true, ink: 7.5, pos: { x: 0, y: 0, z: 0 }, weapon: sloshWep, weaponRunner: {} }, itSloshLow, 8, 1 / 60);
  assert.equal(itSloshLow.fire, false, 'slosher below single-shot ink floor (7.5 < 8.0) must not dry-fire');

  const itRollFoot = { fire: true, squid: false };
  botCoverTailFireGuard({ mode: 'ranked', _footPaint: true, _rankedAction: 'paint' }, gInk, { alive: true, ink: 8.5, pos: { x: 0, y: 0, z: 0 }, weapon: rollerWep, weaponRunner: {} }, itRollFoot, 8, 1 / 60);
  assert.equal(itRollFoot.fire, false, 'roller below single-shot ink floor during _footPaint/ranked paint must not dry-fire');

  // Negative control 1: Rainmaker carrier is exempt from main-weapon ink floor
  const itRmCarrier = { fire: true, squid: false };
  botCoverTailFireGuard({ mode: 'ranked', _rankedCarrier: true }, gInk, { alive: true, ink: 0, pos: { x: 0, y: 0, z: 0 }, weapon: sloshWep, weaponRunner: {} }, itRmCarrier, 8, 1 / 60);
  assert.equal(itRmCarrier.fire, true, 'Rainmaker carrier cannon must not be blocked by main ink floor');

  // Negative control 2: slosher with enough ink (>= 8.0) keeps firing
  const itSloshOk = { fire: true, squid: false };
  botCoverTailFireGuard(brainInk, gInk, { alive: true, ink: 8.5, pos: { x: 0, y: 0, z: 0 }, weapon: sloshWep, weaponRunner: {} }, itSloshOk, 8, 1 / 60);
  assert.equal(itSloshOk.fire, true, 'slosher at or above ink floor keeps firing');

  // Negative control 3: Snipewriter with loaded rounds (> 0) keeps firing even at low ink
  const itPencil = { fire: true, squid: false };
  botCoverTailFireGuard(brainInk, gInk, {
    alive: true, ink: 2.0, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-charger-pencil', catalogRecord: { family: 'charger' } },
    weaponRunner: { catalogState: { rounds: 3 } },
  }, itPencil, 8, 1 / 60);
  assert.equal(itPencil.fire, true, 'loaded Snipewriter rounds cost 0 ink and must not be suppressed');

  // Negative control 4: open unlaunched Brella canopy keeps fire=true at low ink
  const itBrella = { fire: true, squid: false };
  botCoverTailFireGuard(brainInk, gInk, {
    alive: true, ink: 2.0, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-brella-normal', catalogRecord: { family: 'brella' } },
    weaponRunner: { catalogState: { canopy: { open: true, launched: false } } },
  }, itBrella, 8, 1 / 60);
  assert.equal(itBrella.fire, true, 'open unlaunched Brella canopy must not be dropped by ink-floor guard');

  // Negative control 5: active Roller/Brush rolling continues down to 0.5 ink, suppresses at <= 0.5
  const itRollActive = { fire: true, squid: false };
  botCoverTailFireGuard({ mode: 'ranked', _rankedAction: 'paint' }, gInk, {
    alive: true, ink: 3.0, pos: { x: 0, y: 0, z: 0 },
    weapon: rollerWep, weaponRunner: { rolling: true },
  }, itRollActive, 8, 1 / 60);
  assert.equal(itRollActive.fire, true, 'actively rolling roller with 3.0 > 0.5 ink must not be prematurely cancelled');
  const itRollEmpty = { fire: true, squid: false };
  botCoverTailFireGuard({ mode: 'ranked', _rankedAction: 'paint' }, gInk, {
    alive: true, ink: 0.4, pos: { x: 0, y: 0, z: 0 },
    weapon: rollerWep, weaponRunner: { rolling: true },
  }, itRollEmpty, 8, 1 / 60);
  assert.equal(itRollEmpty.fire, false, 'actively rolling roller at <= 0.5 ink must stop to avoid dry-fire');

  // Negative control 6: active special (!specialAllowsMain, e.g. Crab Tank / Ink Vac) and Zipcaster preserve it.fire at 0 normal ink
  const itSpecial = { fire: true, squid: false };
  botCoverTailFireGuard(brainInk, gInk, {
    alive: true, ink: 0, pos: { x: 0, y: 0, z: 0 },
    weapon: sloshWep, weaponRunner: {}, specialActive: { id: 'crabTank' },
  }, itSpecial, 8, 1 / 60);
  assert.equal(itSpecial.fire, true, 'active special (!specialAllowsMain) must not have it.fire clobbered by main ink floor');
  const itZip = { fire: true, squid: false };
  botCoverTailFireGuard(brainInk, gInk, {
    alive: true, ink: 0, pos: { x: 0, y: 0, z: 0 },
    weapon: sloshWep, weaponRunner: {}, specialActive: { id: 'zipcaster', phase: 'ready' },
  }, itZip, 8, 1 / 60);
  assert.equal(itZip.fire, true, 'Zipcaster ready phase uses special inkFuel, not normal actor.ink');

  // Edge cases: missing actor.weapon uses safe fallback (3.5%), non-finite actor.ink is safely skipped
  const itNoWep = { fire: true, squid: false };
  botCoverTailFireGuard(brainInk, gInk, { alive: true, ink: 2.0, pos: { x: 0, y: 0, z: 0 }, weaponRunner: {} }, itNoWep, 8, 1 / 60);
  assert.equal(itNoWep.fire, false, 'missing actor.weapon safely falls back to default 3.5% ink floor');
  const itNanInk = { fire: true, squid: false };
  botCoverTailFireGuard(brainInk, gInk, { alive: true, ink: NaN, pos: { x: 0, y: 0, z: 0 }, weapon: sloshWep, weaponRunner: {} }, itNanInk, 8, 1 / 60);
  assert.equal(itNanInk.fire, true, 'non-finite actor.ink is safely skipped');
});

test('a committed cover-bomb throw keeps its validated aim when ranked steering takes over (reviews 4899729621, 4901422697)', () => {
  const mk = (pending) => ({
    aimYaw: 1.2, aimPitch: -0.1,
    intent: { sub: true, fire: true, squid: true },
    weaponRunner: { s3SubReady: pending === undefined ? null : { pending, age: 0.2, minimum: 0.1, useStartup: 0.05 } },
  });
  const brain = { aimYaw: 1.2, aimPitch: -0.1, _coverBomb: { phase: 'release', yaw: 0.4, pitch: 0.35, releaseT: 0 } };
  const actor = mk(true);
  assert.equal(botCoverHoldCommittedBombAim(brain, actor), true);
  assert.equal(actor.aimYaw, 0.4); assert.equal(actor.aimPitch, 0.35);
  assert.equal(brain.aimYaw, 0.4); assert.equal(brain.aimPitch, 0.35);
  assert.deepEqual(actor.intent, { sub: false, fire: false, squid: false });

  // Not yet committed (still aiming) or already thrown: objective steering owns the aim.
  for (const [cb, a] of [[{ phase: 'aim', yaw: 0.4, pitch: 0.35 }, mk(false)], [{ phase: 'release', yaw: 0.4, pitch: 0.35 }, mk(false)], [{ phase: 'release', yaw: 0.4, pitch: 0.35 }, mk()]]) {
    const b = { aimYaw: 1.2, aimPitch: -0.1, _coverBomb: cb };
    assert.equal(botCoverHoldCommittedBombAim(b, a), false);
    assert.equal(a.aimYaw, 1.2);
  }
});
