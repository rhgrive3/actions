import test from 'node:test';
import assert from 'node:assert/strict';

import { getActorMuzzlePos, updatePerceptionSnapshot } from '../runtime/bot-cover-perception.mjs';
import { evaluateCoverPeek, scoreCoverSpot } from '../runtime/bot-cover-peek.mjs';
import { applyAntiJitterDamping, evaluateCoverBombTactic, deriveCombatBallistics } from '../runtime/bot-cover-ballistics.mjs';
import { clampCombatMoveClearance } from '../runtime/bot-cover-terrain.mjs';
import { botCoverResetSteerState, botCoverReset } from '../runtime/bot-cover-combat.mjs';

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
