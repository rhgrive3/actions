import test from 'node:test';
import assert from 'node:assert/strict';

import { getActorMuzzlePos } from '../runtime/bot-cover-perception.mjs';
import { evaluateCoverPeek, scoreCoverSpot } from '../runtime/bot-cover-peek.mjs';
import { applyAntiJitterDamping, evaluateCoverBombTactic, deriveCombatBallistics } from '../runtime/bot-cover-ballistics.mjs';
import { evaluateElevationPosture, clampCombatMoveClearance } from '../runtime/bot-cover-terrain.mjs';
import { botCoverPostCombat, botCoverResetSteerState, botCoverReset } from '../runtime/bot-cover-combat.mjs';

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

test('Follow-up 3: Splatana exempted from anti-jitter, cover-bomb, low-ground bias, and melee lip-jump', () => {
  const snap = { hasTarget: true, visible: true, muzzleClear: false, occluderBlock: 1, pos: makeVec(0, 3, 10), lastSeenPos: makeVec(0, 3, 10), lastSeenAge: 0.35 };

  // 3a. Anti-jitter: splatana bypassed, shooter damped (positive control)
  const makeAJ = (weapon, wr = {}, targetDist = 10) => {
    const brain = { _jitterState: { hasPrev: true, dirX: 1, dirZ: 0, latSign: 1, dwellT: 0.15 } };
    const move = makeVec(-1, 0, 0);
    const actor = { pos: makeVec(0, 0, 0), weapon, weaponRunner: wr };
    const s = { ...snap, pos: makeVec(0, 3, targetDist) };
    return applyAntiJitterDamping(brain, 1 / 60, move, s, actor, false);
  };
  assert.equal(makeAJ({ id: 's3-shooter-normal', catalogRecord: { family: 'shooter' } }), true, 'positive control: shooter is damped');
  assert.equal(makeAJ({ id: 's3-saber-normal', catalogRecord: { family: 'splatana' } }, { charging: true }, 10), false, 'charging splatana bypasses anti-jitter');
  assert.equal(makeAJ({ id: 's3-saber-normal', catalogRecord: { family: 'splatana' } }, {}, 5.0), false, 'step-slash band splatana (<=6.5m) bypasses anti-jitter');
  assert.equal(makeAJ({ id: 's3-saber-normal', catalogRecord: { family: 'splatana' } }, {}, 10), true, 'mid-range non-charging splatana keeps anti-jitter stability');

  // 3b. Cover-bomb: splatana and Hydra return null
  const Gbomb = {
    time: 5,
    physics: { raycast: () => ({ hit: false }), segment: () => ({ hit: false }), los: () => true },
    match: { ranked: true },
  };
  const splatanaActor = { pos: makeVec(0, 0, 0), grounded: true, alive: true, ink: 100, weapon: { id: 's3-saber-heavy', sub: 'suction', catalogRecord: { family: 'splatana' } }, weaponRunner: {} };
  const hydraActor = { pos: makeVec(0, 0, 0), grounded: true, alive: true, ink: 100, weapon: { id: 's3-spinner-hyper', sub: 'autobomb', catalogRecord: { family: 'splatling' } }, weaponRunner: {} };
  const shooterActor = { pos: makeVec(0, 0, 0), grounded: true, alive: true, ink: 100, weapon: { id: 's3-shooter-normal', sub: 'suction', catalogRecord: { family: 'shooter' } }, weaponRunner: {} };
  const flatSnap = { hasTarget: true, hidden: true, visible: false, muzzleClear: false, occluderBlock: 1, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.35 };

  assert.equal(evaluateCoverBombTactic({ bombCd: 0, lostTimer: 0.35 }, Gbomb, splatanaActor, flatSnap, { sub: false }, 1 / 60), null, 'splatana skips cover-bomb');
  assert.equal(evaluateCoverBombTactic({ bombCd: 0, lostTimer: 0.35 }, Gbomb, hydraActor, flatSnap, { sub: false }, 1 / 60), null, 'Hydra skips cover-bomb');
  assert.ok(Number.isFinite(evaluateCoverBombTactic({ bombCd: 0, lostTimer: 0.35 }, Gbomb, shooterActor, flatSnap, { sub: false }, 1 / 60)), 'positive control: shooter throws cover-bomb');

  // 3c. Low-ground lateral bias: charging/close splatana does not deflect step_slash move
  const Gterrain = {
    time: 10,
    level: { groundHeight: () => 0 },
    physics: { los: () => false },
  };
  const moveSplatana = makeVec(0, 0, 1);
  const chargingSplatana = { ...splatanaActor, weaponRunner: { charging: true } };
  evaluateElevationPosture({ t: 10 }, Gterrain, chargingSplatana, snap, moveSplatana, 5.5, 15, 1 / 60);
  assert.equal(moveSplatana.x, 0, 'close/charging splatana low-ground move must not be deflected laterally');

  // 3d. Melee lip-jump suppression
  const Gwall = {
    level: { groundHeight: () => 0 },
    physics: {
      raycast(orig) {
        if (orig.y < 0.5) return { hit: true, dist: 0.3, normal: { x: 0, y: 0, z: -1 } };
        return { hit: false };
      },
    },
  };
  const itMelee = { fire: false, jump: false, squid: false };
  const meleeActor = { pos: makeVec(0, 0, 0), grounded: true, weaponRunner: { charging: false, catalogState: { melee: true } } };
  clampCombatMoveClearance({ mode: 'fight', jumpCd: 0 }, Gwall, meleeActor, makeVec(0, 0, 1), itMelee, 0.002, 1 / 60);
  assert.equal(itMelee.jump, false, 'active melee frame must not trigger lip-jump');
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
