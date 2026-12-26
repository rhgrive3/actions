import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as bridge from '../runtime/match-bridge.mjs';
import { workerOwnerDeps } from './match-worker-vm-deps.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { FixedClock, STEP } from '../runtime/clock.mjs';
import { captureVerifyTicks, compareVerifyTicks, replay, withRandom } from '../runtime/match-bridge.mjs';

function fixture() {
  const xyz = { isVector3: true, toArray: () => [0, 0, 0] };
  const actor = { pos: xyz, vel: xyz, hp: 100, alive: true, stats: {}, intent: { move: xyz } };
  const paint = { counts: [0, 0], grid: new Uint8Array(4), _workerDirty: new Set() };
  return {
    G: {
      time: 0, actors: [actor], paint, projectiles: { bombs: [], list: [] },
      match: { state: 'playing', time: 60, stateT: 0, result: null, events: [] },
    },
    actor, paint, clock: new FixedClock(), xyz,
  };
}
const tally = () => ({ compared: 0, verified: 0, comparedSamples: 0, verifiedSamples: 0, mismatches: 0 });

function observations(f, hp) {
  let tick = 0;
  return captureVerifyTicks(f.clock, f.G, () => f.clock.advance(STEP * hp.length, () => {
    f.actor.hp = hp[tick];
    f.paint.grid[tick] = 1 + (tick % 2);
    f.paint._workerDirty.add(tick++);
  }));
}

test('captures one proof per actual tick, including a transient divergence before the reply ends', () => {
  const a = fixture(), b = fixture();
  a.clock.ticks = b.clock.ticks = 70;
  const control = observations(a, [100, 100, 100]);
  const candidate = observations(b, [100, 25, 100]);
  assert.equal(a.clock.ticks, 73);
  assert.equal(b.clock.ticks, 73);
  assert.equal(Object.hasOwn(a.clock, 'advance'), false);
  assert.deepEqual(control.map(p => Array.from(p[9])), [[0, 1], [1, 2], [2, 1]]);
  assert.deepEqual(control.at(-1), candidate.at(-1));
  const stats = tally();
  compareVerifyTicks(control, candidate, 70, 3, stats);
  assert.deepEqual(stats, {
    compared: 3, verified: 2, comparedSamples: 0, verifiedSamples: 0, mismatches: 1,
    difference: { tick: 72, sampleOnly: false, path: 'actors[0][8]', expected: 100, actual: 25 },
  });
});

test('counted samples do not masquerade as physical ticks; malformed replies cannot inflate counters', () => {
  const a = fixture();
  a.paint._workerDirty.add(2);
  assert.deepEqual(captureVerifyTicks(a.clock, a.G, () => {}), []);
  assert.equal(a.paint._workerDirty.size, 1, 'not posted: keep changes for the next proof');
  const samples = captureVerifyTicks(a.clock, a.G, () => {}, { sample: true });
  assert.equal(samples.length, 1);
  assert.deepEqual(Array.from(samples[0][9]), [2, 0]);
  assert.equal(a.clock.ticks, 0);
  const stats = tally();
  assert.throws(() => compareVerifyTicks(samples, samples, 10, 4, stats), /proof count/);
  assert.throws(() => compareVerifyTicks(samples, [[]], 10, 0, stats), /proof count/);
  compareVerifyTicks(samples, samples, 10, 0, stats);
  assert.deepEqual(stats, { ...tally(), comparedSamples: 1, verifiedSamples: 1 });
});

test('compares authority fields previously omitted without claiming display equality', () => {
  const a = fixture();
  const baseline = captureVerifyTicks(a.clock, a.G, () => {}, { sample: true });
  for (const [setup, path] of [
    [f => { f.actor.special = 100; }, 'actors[0][20]'],
    [f => { f.actor.specialActive = { id: 'trizooka', phase: 'hold' }; }, 'actors[0][21]'],
    [f => { f.actor.superJumpState = { phase: 'flight', from: f.xyz }; }, 'actors[0][22]'],
    [f => { f.actor.stats.specials = 4; }, 'actors[0][23][3]'],
    [f => { f.actor.weaponRunner = { cooldown: 0.3 }; }, 'actors[0][24]'],
    [f => { f.actor.aimDir = f.xyz; }, 'actors[0][25][0]'],
    [f => { f.actor.aimPoint = f.xyz; }, 'actors[0][25][1]'],
    [f => { f.actor.intent.specialPressed = true; }, 'actors[0][26][2]'],
    [f => { f.actor.intent.subTouchEnd = 1; }, 'actors[0][26][4]'],
    [f => { f.G.projectiles.bombs.push({ owner: f.actor, kind: 'bomb', fuse: 0.6 }); }, 'bombs.length'],
  ]) {
    const f = fixture();
    setup(f);
    const different = captureVerifyTicks(f.clock, f.G, () => {}, { sample: true });
    const stats = tally();
    compareVerifyTicks(baseline, different, 36, 0, stats);
    assert.equal(stats.difference.path, path);
    assert.equal(stats.difference.tick, 36);
    assert.equal(stats.difference.sampleOnly, true);
    assert.equal(stats.verified, 0);
  }
});

test('fixed-tick observer preserves random draw order and restores borrowed owners on failure', () => {
  const a = fixture(), b = fixture();
  const before = Math.random, random = [];
  let n = 0;
  const on = (f) => f.clock.advance(STEP * 3, () => { f.actor.hp = Math.random(); });
  const baseline = withRandom(() => (++n % 10) / 10, () => captureVerifyTicks(a.clock, a.G, () => on(a), {
    invoke(tick, step) {
      const rng = Math.random;
      withRandom(() => { const v = rng(); random.push(v); return v; }, () => tick(step));
    },
  }));
  assert.deepEqual(random, [.1, .2, .3]);
  assert.deepEqual(captureVerifyTicks(b.clock, b.G, () => replay(random, () => on(b))), baseline);
  assert.throws(() => captureVerifyTicks(b.clock, b.G, () => replay([], () => on(b))), /Unexpected random draw/);
  assert.equal(Object.hasOwn(b.clock, 'advance'), false);
  assert.equal(Math.random, before);
});

// Real owner timing/queue without starting browser or game worker machinery.
test('a slow verification worker cannot retain unlimited proofs or step the main simulation twice', async () => {
  const source = readFileSync(new URL('../runtime/match-owner.mjs', import.meta.url), 'utf8')
    .replace(/^import [^;]+;/gm, '').replaceAll('export function','function').replaceAll('export const','const')
    .replace('import.meta.url', JSON.stringify('https://example.invalid/patches/splatoon3/runtime/match-owner.mjs'));
  const { G, actor, clock } = fixture();
  const m = G.match;
  m.actors = G.actors; m.local = actor;
  actor.character = { _rendered: true };
  G.rig = {};
  const game = { match: m, input: { keys: new Set(), pressed: new Set(), padPressed: new Set() } };
  let worker, mainTicks = 0;
  const simulate = (_game, dt) => clock.advance(dt, (dt) => { G.time += dt; mainTicks++; });
  const prepare = runInNewContext(source+'\nprepare', {
    ...bridge, ...workerOwnerDeps, performance, URL, structuredClone, clearTimeout, setTimeout,
    runSimulation: simulate, cameraSample: () => ({}), console: { warn() {} }, on: () => () => {},
    Worker: class {
      constructor() { worker = this; }
      postMessage() {}
      terminate() { this.terminated = true; }
    },
  });
  const ready = prepare(game, G, m, { current: () => true }, 'verify');
  worker.onmessage({ data: { type: 'ready' } });
  await ready;
  for (let i = 0; i < 65; i++) {
    if (!m._simulationOwner?.advance(game, STEP, {}, clock)) simulate(game, STEP);
  }
  assert.equal(mainTicks,65);
  assert.equal(clock.ticks,65);
  assert.equal(game.matchWorkerStats.sent,64);
  assert.equal(game.matchWorkerStats.failureReason,'verify-backlog');
  assert.equal(worker.terminated,true);
  assert.equal(m._simulationOwner,undefined);
  assert.equal(m.paused,undefined);
});
