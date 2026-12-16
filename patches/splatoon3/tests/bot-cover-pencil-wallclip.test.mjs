import test from 'node:test';
import assert from 'node:assert/strict';
import { botCoverTailFireGuard } from '../runtime/bot-cover-combat.mjs';
import { deriveCombatBallistics } from '../runtime/bot-cover-ballistics.mjs';

// R-PEN (s3-charger-pencil) stores its extra rounds and the catalog runner emits one on
// the trigger's falling edge (`!input.fire && s.pressed`). The tail wall-clip guard must
// never create that edge into a wall: a held press stays held, a fresh press is blocked.
function makeVec(x = 0, y = 0, z = 0) {
  return { x, y, z, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; } };
}
const pencilWeapon = { id: 's3-charger-pencil', sourceMainActor: 'WeaponChargerPencil', catalogRecord: { family: 'charger', range: 24 } };
const wallG = {
  time: 12,
  PLAYER: { hp: 100, inkMax: 100 },
  physics: {
    los: () => true,
    segment: () => ({ hit: true, dist: 1.0, block: 4, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 0.9, z: 1.0 } }),
  },
};
const clearG = { ...wallG, physics: { los: () => true, segment: () => ({ hit: false, dist: Infinity }) } };

function setup(pressed, rounds = 3) {
  const actor = {
    alive: true, grounded: true, hp: 100, hpMax: 100, ink: 60, groundTeam: 1,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0), aimDir: makeVec(0, 0, 1),
    weapon: pencilWeapon,
    weaponRunner: { charging: false, streaming: false, charge: 0, cooldown: 0, catalogState: { rounds, pressed, pending: null } },
  };
  const brain = {
    a: actor, mode: 'fight', aimYaw: 0, aimPitch: 0, _chargeHoldWallT: 0,
    _perception: { hasTarget: true, visible: true, muzzleClear: false, occluderBlock: 4, pos: makeVec(0, 0, 14) },
  };
  return { actor, brain };
}

test('pencil profile reaches the charge branch of the tail guard', () => {
  const profile = deriveCombatBallistics(pencilWeapon);
  assert.equal(profile.family, 'charger');
  assert.equal(profile.isChargeWeapon, true);
});

test('wall clip keeps a held R-PEN round press instead of releasing it into the wall', () => {
  for (const want of [true, false]) {
    const { actor, brain } = setup(true);
    const it = { fire: want, squid: false, sub: false };
    botCoverTailFireGuard(brain, wallG, actor, it, 14, 1 / 60);
    assert.equal(it.fire, true, `pressed + wall clip (bot fire=${want}) must keep fire held (no falling edge)`);
  }
});

test('wall clip still blocks a fresh R-PEN press, and a squid dive keeps its no-shot release', () => {
  const fresh = setup(false);
  const itPress = { fire: true, squid: false, sub: false };
  botCoverTailFireGuard(fresh.brain, wallG, fresh.actor, itPress, 14, 1 / 60);
  assert.equal(itPress.fire, false, 'a new press into a wall is still blocked');

  const dive = setup(true);
  const itDive = { fire: false, squid: true, sub: false };
  botCoverTailFireGuard(dive.brain, wallG, dive.actor, itDive, 14, 1 / 60);
  assert.equal(itDive.fire, false, 'squid-form release is swallowed by the runner; do not re-hold it');
});

test('no wall clip: the R-PEN release goes through untouched', () => {
  const { actor, brain } = setup(true);
  const it = { fire: false, squid: false, sub: false };
  botCoverTailFireGuard(brain, clearG, actor, it, 14, 1 / 60);
  assert.equal(it.fire, false, 'clear line: release (fire=false) stands');
  const empty = setup(true, 0);
  const itEmpty = { fire: false, squid: false, sub: false };
  botCoverTailFireGuard(empty.brain, wallG, empty.actor, itEmpty, 14, 1 / 60);
  assert.equal(itEmpty.fire, false, 'no loaded rounds: nothing to hold');
});
