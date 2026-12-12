import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  getActorMuzzlePos,
  updatePerceptionSnapshot,
  checkLiveMuzzleWallClip,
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
} from '../runtime/bot-cover-combat.mjs';

function makeVec(x = 0, y = 0, z = 0) {
  return {
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    clone() { return makeVec(this.x, this.y, this.z); },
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
  const hydraActor = { pos: makeVec(0, 0, 0), grounded: true, alive: true, ink: 100, weapon: { id: 's3-spinner-hyper', sub: 'autobomb', catalogRecord: { family: 'splatling' } }, weaponRunner: {} };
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

test('Follow-up 6: Rainmaker pickup/carrier objective lock and duel/terrain exemptions', () => {
  const chargerWeapon = { id: 's3-charger-normal', catalogRecord: { family: 'charger', range: 22 } };
  const profile = deriveCombatBallistics(chargerWeapon);
  const clearSnap = { hasTarget: true, visible: true, muzzleClear: true, pos: makeVec(0, 0, 18), lastSeenPos: makeVec(0, 0, 18), lastSeenAge: 0 };

  // 6a. computeRankedDuelMaxDist must not extend duel distance during Rainmaker pickup or Clam collect
  const pickupDuel = computeRankedDuelMaxDist(10, profile, clearSnap, 'pickup', 18);
  assert.equal(pickupDuel.maxDist, 10, 'pickup action must keep base duel radius');
  assert.equal(pickupDuel.anchorHoldOnly, false);

  const collectDuel = computeRankedDuelMaxDist(10, profile, clearSnap, 'collect', 18);
  assert.equal(collectDuel.maxDist, 10, 'collect action must keep base duel radius');

  // Positive control: 'defend' still extends duel range for long-range charger
  const defendDuel = computeRankedDuelMaxDist(10, profile, clearSnap, 'defend', 18);
  assert.ok(defendDuel.maxDist > 10, 'defend action must still extend charger duel radius');

  // 6b. botCoverRankedDuelParams must not hold duel lock during pickup
  const lockBrain = {
    _perception: clearSnap,
    _coverState: { holdDuelLock: true },
  };
  const lockActor = { weapon: chargerWeapon };
  assert.equal(botCoverRankedDuelParams(lockBrain, 10, 'pickup', lockActor, 14).holdDuelLock, false, 'pickup must release holdDuelLock');
  assert.equal(botCoverRankedDuelParams(lockBrain, 10, 'defend', lockActor, 14).holdDuelLock, true, 'positive control: defend keeps holdDuelLock');

  // 6c. evaluateElevationPosture treats 'pickup' as objective push (15m anchor floor, not 11m shooter)
  const shooterActor = { pos: makeVec(0, 3, 0), grounded: true, alive: true, weapon: { id: 's3-shooter-normal', catalogRecord: { family: 'shooter', range: 12 } } };
  const Gterrain = { level: { groundHeight: () => 3 }, physics: { los: () => true } };
  const movePickup = makeVec(0, 0, 1);
  const heldPickup = evaluateElevationPosture({}, Gterrain, shooterActor, clearSnap, movePickup, 11, 12, 1 / 60, false, true, 'pickup', 'shooter');
  assert.equal(heldPickup, false, 'mid-range shooter on Rainmaker pickup must not be clamped to high ground');

  // 6d. ranked/bots.mjs source invariants: carrier clearance bypass, pickup lock, no retreat->fight->ranked double flip
  const rankedSrc = fs.readFileSync(path.resolve('patches/splatoon3/runtime/ranked/bots.mjs'), 'utf8');
  assert.match(rankedSrc, /if \(!alreadyRiding && !rainmakerCarrier && action !== 'barrier' && \(brain\.noProg \|\| 0\) > 0\.25\)/, 'Rainmaker carrier and barrier break must bypass botCoverPreTailClearance');
  assert.match(rankedSrc, /goal\.action === 'pickup'/, 'pickup must be included in ranked objective lock');
  assert.match(rankedSrc, /const retreatRejected = !retreating && this\.mode === 'retreat';/, 'retreatRejected must prevent double mode flip');
  assert.match(rankedSrc, /const duel = this\.mode !== 'retreat' &&/, 'must preserve R4-11 duel anchor verbatim');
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

  const runHide = (weaponId, charge) => {
    const weapon = { id: weaponId, catalogRecord: { family: 'stringer', range: 19 } };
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

  assert.equal(runHide('s3-stringer-explosion', 0.43), 'PEEK_OUT', 'Wellstring must exit HIDE at >= 0.42 charge');
  assert.equal(runHide('s3-stringer-explosion', 0.38), 'HIDE', 'Wellstring below 0.42 stays in HIDE');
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
