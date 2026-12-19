// Stage x rule audit fixes (2026-12-19): the non-ranked water-edge brake and
// the Rainmaker shield avoidance applied after every bot update.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installRankedBots, avoidRainmakerShield } from '../runtime/ranked/bots.mjs';
import { guardWaterEdgeVelocity } from '../runtime/ranked/nav-reachability.mjs';

const vec = (x = 0, y = 0, z = 0) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });

function turfBot({ traversal = false, jumpEdge = false, grounded = true, jump = false } = {}) {
  // Sea at z > 10; the bot swims at 11 m/s toward it while its path turns away.
  const level = { groundHeight: (x, z) => (z > 10 ? -Infinity : 0) };
  const nav = { edgeType: () => (jumpEdge ? 'jump' : 'walk') };
  const G = { level, nav, time: 1, match: { mode: 'turf', ranked: null, playing: () => true } };
  class BotBrain {
    constructor(a) { this.a = a; this.path = [0, 1]; this.pi = 1; this.t = 1; }
    update() {
      this.a.intent.move.set(-1, 0, 0);
      this.a.intent.squid = true;
      this.a.intent.jump = jump;
      if (traversal) this._nativeTraversalHandled = true;
    }
  }
  const dispose = installRankedBots({ G, BotBrain, PLAYER: { fallDeathY: -1.5 } });
  const a = { alive: true, grounded, form: 'squid', pos: vec(0, 0, 9), vel: vec(0, 0, 11.2), intent: { move: vec(), squid: false, jump: false } };
  const b = new BotBrain(a);
  b._nativeTraversalHandled = false;
  b.update(1 / 60);
  dispose();
  return a;
}

test('turf bots brake at the water edge like ranked bots', () => {
  const a = turfBot();
  assert.equal(a.intent.squid, false);
  assert.ok(a.intent.move.z < -0.5, `steers inland, got ${a.intent.move.z}`);
});

test('turf water brake leaves a native traversal controller its inputs', () => {
  const a = turfBot({ traversal: true, jump: true });
  assert.equal(a.intent.squid, true);
  assert.equal(a.intent.jump, true);
  assert.equal(a.intent.move.x, -1);
});

test('turf water brake keeps a requested jump and an airborne path jump', () => {
  assert.equal(turfBot({ jump: true }).intent.jump, true);
  const air = turfBot({ jumpEdge: true, grounded: false });
  assert.equal(air.intent.move.x, -1);
  assert.equal(air.intent.move.z, 0);
});

test('avoidRainmakerShield removes the inward move and steps out on contact', () => {
  const state = { pos: [0, 0, 0], barrier: { active: true, balance: 0, max: 1000 } };
  const a = { alive: true, pos: vec(2.2, 0, 0), yaw: 0, intent: { move: vec(-1, 0, 0) } };
  assert.equal(avoidRainmakerShield(a, state), true);
  assert.ok(a.intent.move.x >= 0, `no inward move, got ${a.intent.move.x}`);
  const touching = { alive: true, pos: vec(1.7, 0, 0), yaw: 0, intent: { move: vec(0, 0, 1) } };
  avoidRainmakerShield(touching, state);
  assert.ok(touching.intent.move.x > 0.3, 'steps out of the shield');
  const far = { alive: true, pos: vec(5, 0, 0), yaw: 0, intent: { move: vec(-1, 0, 0) } };
  assert.equal(avoidRainmakerShield(far, state), false);
  assert.equal(avoidRainmakerShield(a, { pos: [0, 0, 0], barrier: { active: false } }), false);
});

test('a 1 m ledge ahead is not water: the squid keeps heading for its jump edge', () => {
  // Native Scorch Gorge: the upper floor (y 3.02) starts at z > -9.2. Below
  // its top the column is solid, so groundHeight from the bot's knee is -Infinity.
  const ledge = { groundHeight: (x, z, maxY) => (z > -9.2 ? (maxY >= 3.02 ? 3.02 : -Infinity) : 1.96) };
  const sea = { groundHeight: (x, z) => (z > -9.2 ? -Infinity : 1.96) };
  const run = level => {
    const a = { grounded: true, form: 'squid', pos: vec(-17.7, 1.88, -9.95), vel: vec(0, 0, 0.3), intent: { move: vec(), squid: true, jump: false } };
    const move = vec(0.18, 0, 0.98);
    return { braked: guardWaterEdgeVelocity(a, move, level, -1.5, { brain: {}, nowT: 1 }), move };
  };
  const onLedge = run(ledge);
  assert.equal(onLedge.braked, false);
  assert.ok(onLedge.move.z > 0.9, `keeps heading for the ledge, got ${onLedge.move.z}`);
  const atSea = run(sea);
  assert.equal(atSea.braked, true);
  assert.ok(atSea.move.z < 0.2, `turns away from real water, got ${atSea.move.z}`);
});
