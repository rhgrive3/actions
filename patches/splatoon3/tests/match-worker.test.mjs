import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveWorkerImports } from '../../loading-cache/match-worker-build.mjs';
import {
  difference,
  createMailbox,
  installInput,
  sampleInput,
  replay,
  withRandom,
} from '../runtime/match-bridge.mjs';
import { FixedClock } from '../runtime/clock.mjs';

test('専用 Worker でも同じ版の Three とアドオンを読み込める', () => {
  const file = 'patches/splatoon3/runtime/match-view.mjs';
  const code = `import * as T from 'three';export { A } from "three/addons/a.js";const s="three";`;
  const resolved = resolveWorkerImports(file, code);
  assert.equal(
    resolved,
    `import * as T from "../../../vendor/three/build/three.module.js";export { A } from "../../../vendor/three/jsm/a.js";const s="three";`
  );
  assert.equal(resolveWorkerImports(file, resolved), resolved);
});

test('乱数の再生が終われば例外時も元の発生器に戻す', () => {
  const saved = Math.random;
  assert.equal(
    replay([0.25], () => Math.random()),
    0.25
  );
  assert.throws(() => replay([], () => Math.random()), /Unexpected/);
  assert.throws(() => replay([0.25], () => false), /Random draws/);
  assert.throws(
    () =>
      withRandom(
        () => 0,
        () => {
          throw Error('stop');
        }
      ),
    /stop/
  );
  assert.equal(Math.random, saved);
});

test('タッチ、スティック、キーと単発入力を独立したメッセージにする', () => {
  const mobile = {
    active: true,
    root: {},
    moveX: 0.1,
    moveY: 0.5,
    pressed: new Set(['fire']),
    down: (k) => k === 'jump',
    jumpTarget: 2,
    gyro: { enabled: true, consume: () => ({ yaw: 0.2, pitch: -0.1 }) },
  };
  const input = {
    mobile,
    pressed: new Set(['Space']),
    keys: new Set(['KeyW']),
    pad: { mapping: 'standard', axes: [0.1, -0.4], buttons: [{ value: 0.5, pressed: true }] },
    mouse: { left: true, dx: 2 },
  };
  const received = {};
  installInput(received, structuredClone(sampleInput(input, true)));
  input.pressed.clear();
  mobile.pressed.clear();
  assert(received.pressed.has('Space') && received.mobile.wasPressed('fire'));
  assert(received.mobile.down('jump'));
  assert.equal(received.mobile.consumeJumpTarget(), 2);
  assert.equal(received.mobile.consumeJumpTarget(), -1);
  assert.deepEqual(received.mobile.gyro.consume({}), { yaw: 0.2, pitch: -0.1 });
  assert.deepEqual(received.mobile.gyro.consume({}), { yaw: 0, pitch: 0 });
  received.mobile.endFrame();
  assert(!received.mobile.wasPressed('fire'));
  assert.deepEqual(received.pad.axes, [0.1, -0.4]);
});

for (const hz of [60, 30, 20])
  test(hz + ' fps の入力と固定段を滞留後も順序どおりに一度だけ渡す', () => {
    const clock = new FixedClock(),
      sent = [],
      seen = [],
      held = new Set();
    const queue = createMailbox((msg, buffers) => sent.push(structuredClone(msg, { transfer: buffers })));
    for (let i = 1; i <= hz; i++) {
      if (i % 2) held.add('KeyW');
      else held.clear();
      const count = clock.advance(1 / hz, () => {});
      queue.put({ id: i, count, input: { keys: held, fire: i === 4 } });
    }
    queue.put({ id: hz + 1, count: 0, sample: true });
    assert.equal(sent.length, 2);
    assert.equal(queue.queued, hz - 1);
    while (sent.length) {
      const { frames } = sent.shift();
      seen.push(...frames);
      const buffers = [new ArrayBuffer(8), new ArrayBuffer(16)];
      queue.complete(frames[0].id, frames.at(-1).id, buffers);
      if (queue.queued) assert.equal(buffers[0].byteLength, 0);
    }
    assert.equal(seen.length, hz + 1);
    assert.equal(
      seen.reduce((sum, row) => sum + row.count, 0),
      60
    );
    assert(seen.at(-1).sample);
    seen.slice(0, -1).forEach(({ id, input, count }, i) => {
      assert.equal(id, i + 1);
      assert.equal(count, 60 / hz);
      assert.equal(input.keys.has('KeyW'), i % 2 === 0);
      assert.equal(input.fire, i === 3);
    });
    assert.throws(() => queue.complete(1, 1, []), /order/);
    queue.close();
    assert.equal(queue.complete(1, 1, []), false);
  });

test('再試合で前の試合の未送信入力と遅い応答を破棄する', () => {
  const sent = [],
    q = createMailbox((d) => sent.push(d));
  for (let id = 1; id <= 4; id++) q.put({ id, count: 1 });
  q.close();
  assert.equal(q.queued, 0);
  assert.equal(q.complete(1, 1, []), false);
  assert.equal(sent.length, 2);
});

test('照合で丸めず、不一致になった最初の座標を残す', () => {
  const expected = [
    [1, undefined, NaN],
    [-0, 0],
  ];
  assert.equal(difference(expected, structuredClone(expected)), null);
  assert.equal(
    difference(expected, [
      [1, undefined, NaN],
      [0, 0],
    ]).path,
    'tick[1][0]'
  );
  assert.equal(
    difference(expected, [
      [1, null, NaN],
      [-0, 0],
    ]).path,
    'tick[0][1]'
  );
  assert.equal(difference(expected, []).path, 'tick.length');
});
test('送信2件をまとめて受理する応答は拒否する', () => {
  const q = createMailbox(() => {});
  for (let id = 1; id <= 2; id++) q.put({ id, count: 1 });
  assert.throws(() => q.complete(1, 2, []), /order/);
  assert.equal(q.complete(1, 1, []), true);
  assert.equal(q.complete(2, 2, []), true);
});
test('照合モードはメインのジャイロ入力を消費しない', () => {
  const gyro = {
    enabled: true,
    dYaw: 0.25,
    dPitch: -0.13,
    consume() {
      assert.fail();
    },
  };
  const input = { mobile: { active: true, root: {}, gyro, down: () => false } };
  assert.deepEqual(sampleInput(input, false).mobile.gyro, { yaw: 0.25, pitch: -0.13 });
});

// Exercise the real main-thread lifecycle without WebGL or the asset graph.
// Only imports and the module URL are substituted in this fixture.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function hostFixture() {
  let disposed,
    worker,
    ends = 0,
    shows = 0;
  class Thread {
    messages = [];
    constructor(url, options) {
      assert.equal(url.pathname, '/patches/splatoon3/bootstrap.mjs');
      assert.equal(options.type, 'module');
      worker = this;
    }
    terminate() {
      this.stopped = true;
    }
    postMessage(data) {
      this.messages.push(structuredClone(data));
    }
    receive(data) {
      this.onmessage({ data });
    }
  }
  const code = readFileSync(new URL('../runtime/match-owner.mjs', import.meta.url), 'utf8')
    .replace(/^import [^;]+;/gm, '')
    .replaceAll('export function', 'function')
    .replace('import.meta.url', JSON.stringify('https://example.org/patches/splatoon3/runtime/match-owner.mjs'));
  const prepare = vm.runInNewContext(code + '\nprepare', {
    Worker: Thread,
    URL,
    setTimeout,
    clearTimeout,
    performance,
    structuredClone,
    createMailbox,
    sampleInput,
    cameraSample: () => ({}),
    present: () => shows++,
    on(name, fn) {
      assert.equal(name, 'match:dispose');
      disposed = fn;
      return () => {
        disposed = null;
      };
    },
    console: { warn() {} },
  });
  const match = { local: {}, actors: [], state: 'playing', paused: false };
  const game = {
    match,
    input: {
      pressed: new Set(),
      padPressed: new Set(),
      endFrame() {
        this.pressed.clear();
        ends++;
      },
    },
  };
  const G = { match, time: 0 };
  const clock = new FixedClock();
  const ready = prepare(game, G, match, { current: () => true }, '1');
  return {
    game,
    match,
    G,
    worker,
    ready,
    clock,
    step: (dt, options) => match._simulationOwner.advance(game, dt, options, clock),
    counts: () => [ends, shows],
    dispose: () => disposed({ match }),
  };
}
test('起動失敗なら通常経路に戻り、試合開始後の障害なら古い状態から再開しない', async () => {
  const a = hostFixture();
  a.step(0.1);
  assert.equal(a.clock.ticks, 0);
  a.worker.onerror({ message: 'boot' });
  await a.ready;
  assert.equal(a.match._simulationOwner, undefined);
  assert(a.worker.stopped);
  const b = hostFixture();
  b.worker.receive({ type: 'ready' });
  await b.ready;
  b.worker.onerror({ message: 'failed' });
  assert(b.worker.stopped && b.match.paused);
  assert.equal(b.step(0.1), true);
  assert.equal(b.clock.ticks, 0);
});
test('入力の採取後、確定済みの1段だけ進む間に届く次の押下は保持する', async () => {
  const h = hostFixture();
  h.worker.receive({ type: 'ready' });
  await h.ready;
  h.step(1 / 120);
  assert.deepEqual(h.counts(), [0, 0]);
  h.step(0, { sampleOnly: true, elapsed: 0, budget: 0 });
  h.game.input.pressed.add('Space');
  h.step(1 / 120);
  assert(h.game.input.pressed.has('Space'));
  assert.deepEqual(h.counts(), [1, 0]);
  h.step(1 / 60);
  assert.deepEqual(h.counts(), [2, 0]);
  assert.equal(h.clock.ticks, 2);
  h.dispose();
  h.worker.receive({ type: 'frame', count: 1, id: 1 });
  assert.deepEqual(h.counts(), [2, 0]);
  assert(h.worker.stopped);
});
test('別の試合に切り替わった時点で古い応答を表示せずに破棄する', async () => {
  const h = hostFixture();
  h.worker.receive({ type: 'ready' });
  await h.ready;
  h.step(1 / 60);
  h.G.match = h.game.match = {};
  h.worker.receive({ type: 'frame', count: 1, id: 1 });
  assert.equal(h.match._simulationOwner, undefined);
  assert.deepEqual(h.counts(), [1, 0]);
  assert(h.worker.stopped);
});
