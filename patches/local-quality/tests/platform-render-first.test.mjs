// Render-first on the production frame owner: PlatformFrameDriver calls
// game._frame directly (the source Game._loop only starts the driver), so the
// split must be wired there, not only in the source _loop adapter.
import assert from 'node:assert/strict';
import test from 'node:test';
import { installPlatformGame } from '../platform-game.mjs';

function target() {
  const listeners = new Map();
  return {
    addEventListener(type, callback) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(callback); },
    removeEventListener(type, callback) { listeners.get(type)?.delete(callback); },
    fire(type, event = {}) { for (const callback of [...(listeners.get(type) || [])]) callback(event); },
  };
}

function makeEnv() {
  let now = 0, id = 0;
  const rafs = new Map(), timers = new Map();
  const document = Object.assign(target(), { hidden: false, documentElement: { lang: 'en' }, hasFocus: () => true });
  const env = Object.assign(target(), {
    document, navigator: {}, screen: { orientation: target() }, performance: { now: () => now },
    Date: { now: () => now }, console,
    requestAnimationFrame(callback) { const key = ++id; rafs.set(key, callback); return key; },
    cancelAnimationFrame(key) { rafs.delete(key); },
    setTimeout(callback, delay) { const key = ++id; timers.set(key, { callback, at: now + delay }); return key; },
    clearTimeout(key) { timers.delete(key); },
  });
  env.step = time => {
    now = time;
    for (const [key, entry] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
      if (entry.at <= time && timers.has(key)) { timers.delete(key); entry.callback(); }
    }
    for (const [key, callback] of [...rafs]) { rafs.delete(key); callback(time); }
  };
  return env;
}

// A Game whose _frame mirrors the adapter's contract: it first presents any
// pending step (flushed in split mode); then with _iwSplitCall it simulates and
// stores the presentation, otherwise it simulates and presents.
function makeGame(env, { split = () => false } = {}) {
  const ops = [];
  const G = { time: 0, mode: 'match', mobile: { touch: false }, net: { update() {} },
    renderer: { info: { reset() {}, render: { calls: 0, triangles: 0 } }, shadowMap: {} } };
  class Game {
    _dynRes() {}
    _iwDrainPending(split) {
      if (!split) this.nodraw = true;
      let presented;
      try { presented = this._iwRunPendingPresent(); } finally { this.nodraw = false; }
      if (presented && split) this.R.renderer.getContext().flush();
      return presented;
    }
    _frame(dt) {
      if (this._iwPendingPresent) this._iwDrainPending(this._iwSplitCall);
      const step = ++this.step;
      ops.push(`sim${step}`);
      if (this._iwSplitCall) { this._iwPendingPresent = { step, match: this.match }; return; }
      ops.push(`present${step}`);
    }
    _iwRunPendingPresent() {
      const p = this._iwPendingPresent; this._iwPendingPresent = null;
      if (!p || p.match !== this.match) return false;
      ops.push(`present${p.step}${this.nodraw ? ':nodraw' : ''}`);
      return true;
    }
    renderFirstMode(dt, hz) { this.modeArgs.push([dt, hz]); return split(this); }
  }
  installPlatformGame(Game, G, env);
  const game = new Game();
  Object.assign(game, {
    step: 0, modeArgs: [], frozen: false, settings: { quality: 'high', frameRate: 'display' }, mobile: { touch: false }, fpsAcc: 0, fpsN: 0,
    input: { padPressed: new Set(), pollPad() {}, endFrame() {} },
    match: { attract: false, paused: false, state: 'playing' },
    menus: { setPlatformDriven() {}, update() {} },
    R: { renderer: { getContext: () => ({ flush: () => ops.push('flush') }) } },
  });
  return { game, ops };
}

test('the production driver presents the previous step, flushes, then simulates the next', () => {
  const env = makeEnv(), { game, ops } = makeGame(env, { split: () => true });
  game._loop();
  for (let i = 0; i < 4; i++) env.step(i * 1000 / 60);
  assert.deepEqual(ops, ['sim1', 'present1', 'flush', 'sim2', 'present2', 'flush', 'sim3', 'present3', 'flush', 'sim4']);
  assert.equal(game._iwSplitCall, false, 'the split flag never outlives one callback');
  assert.ok(game.modeArgs.every(([dt, hz]) => Number.isFinite(dt) && hz === 60), 'mode sees the frame dt and a target rate');
  game.disposePlatform();
});

test('classic mode on the production driver keeps the original order and never flushes', () => {
  const env = makeEnv(), { game, ops } = makeGame(env);
  game._loop();
  for (let i = 0; i < 3; i++) env.step(i * 1000 / 60);
  assert.deepEqual(ops, ['sim1', 'present1', 'sim2', 'present2', 'sim3', 'present3']);
  game.disposePlatform();
});

test('switching back to classic on the driver drains the pending step before simulating', () => {
  let on = true;
  const env = makeEnv(), { game, ops } = makeGame(env, { split: () => on });
  game._loop();
  env.step(0); env.step(1000 / 60);
  on = false; env.step(2000 / 60);
  // The classic callback runs the pending step's updates without a draw (its
  // image is replaced in the same callback), unflushed.
  assert.deepEqual(ops, ['sim1', 'present1', 'flush', 'sim2', 'present2:nodraw', 'sim3', 'present3']);
  game.disposePlatform();
});

test('a pending step of a replaced match is dropped without a flush on the driver', () => {
  const env = makeEnv(), { game, ops } = makeGame(env, { split: () => true });
  game._loop();
  env.step(0);
  game.match = { attract: false, paused: false, state: 'playing' };
  env.step(1000 / 60);
  assert.deepEqual(ops, ['sim1', 'sim2']);
  game.disposePlatform();
});

test('a frozen game keeps its pending step until frames resume', () => {
  const env = makeEnv(), { game, ops } = makeGame(env, { split: () => true });
  game._loop();
  env.step(0);
  game.frozen = true; env.step(1000 / 60); env.step(2000 / 60);
  assert.deepEqual(ops, ['sim1']);
  game.frozen = false; env.step(3000 / 60);
  assert.deepEqual(ops, ['sim1', 'present1', 'flush', 'sim2']);
  game.disposePlatform();
});

test('a callback that drains simulation debt presents the pending step first and stays classic', () => {
  const env = makeEnv(), { game, ops } = makeGame(env, { split: () => true });
  let debtTicks = 0;
  game.s3Clock = { accumulator: 0, ticks: 0, runSimulation() { ops.push(`debt${++debtTicks}`); this.ticks++; } };
  game._loop();
  env.step(0); env.step(1000 / 60);
  assert.deepEqual(ops, ['sim1', 'present1', 'flush', 'sim2']);
  ops.length = 0;
  env.step(1000 / 60 + 600); // a 600 ms stall: the platform queues it as simulation debt
  const first = ops.findIndex(op => op.startsWith('debt'));
  assert.ok(first > 0, 'debt ticks ran');
  assert.deepEqual(ops.slice(0, first), ['present2:nodraw'], 'the pending step is presented before any debt tick');
  assert.equal(game._iwPendingPresent, null, 'no presentation is left pending while debt remains queued');
  assert.equal(ops.includes('flush'), false);
  game.disposePlatform();
});
