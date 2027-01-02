import { packedKeys } from '../runtime/match-bridge.mjs';
import { workerOwnerDeps, workerViewDeps } from './match-worker-vm-deps.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveWorkerImports } from '../../loading-cache/match-worker-build.mjs';
import {
  difference,
  proof,
  compareProof,
  replayPaint,
  paintBorders,
  missesChart,
  recordWake,
  presentWake,
  trackShots,
  capturePadMotion,
  signalInput,
  mirrorTargets,
  forwardMap,
  applyMap,
  createMailbox,
  installInput,
  sampleInput,
  replay,
  withRandom,
  wallDropView,
  fields,
  packActor,
  packFields,
  restore,
  applyWorkerSpecial,
  workerSpecialSnapshot,
  workerSpecialPoseChanged,
} from '../runtime/match-bridge.mjs';
import { applyWorkerHudActor, clearWorkerHud, presentWorkerWipeout } from '../runtime/match-worker-hud.mjs';
import { specialPresentationToken, withSpecialPresentation } from '../runtime/special-presentation-owner.mjs';
import { FixedClock } from '../runtime/clock.mjs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { createSmoother } from '../runtime/match-smooth.mjs';

const { deferHiddenPoses } = await import(
  'data:text/javascript,' +
    encodeURIComponent(
      readFileSync(new URL('../runtime/match-view.mjs', import.meta.url), 'utf8').match(
        /export function deferHiddenPoses[\s\S]*?\n}\n/
      )[0]
    )
);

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
    _cancelled: new Set(['sub']),
    mapOpen: true,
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
  assert(!received.mobile.mapOpen);
  assert(received.mobile.wasCancelled('sub'));
  assert.equal(received.mobile.consumeJumpTarget(), -1);
  assert.deepEqual(received.mobile.gyro.consume({}), { yaw: 0.2, pitch: -0.1 });
  assert.deepEqual(received.mobile.gyro.consume({}), { yaw: 0, pitch: 0 });
  received.mobile.endFrame();
  assert(!received.mobile.wasCancelled('sub'));
  assert(!received.mobile.wasPressed('fire'));
  assert.deepEqual(received.pad.axes, [0.1, -0.4]);
});

for (const hz of [60, 30, 20])
  test(hz + ' fps の入力と固定段を滞留後も順序どおりに一度だけ渡す', () => {
    const clock = new FixedClock(),
      sent = [],
      seen = [],
      held = new Set();
    const queue = createMailbox((msg) => sent.push(structuredClone(msg)));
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
      queue.complete(frames[0].id, frames.at(-1).id);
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
    assert.throws(() => queue.complete(1, 1), /order/);
    queue.close();
    assert.equal(queue.complete(1, 1), false);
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
import { Worker as FixtureWorker } from 'node:worker_threads';
import vm from 'node:vm';

function hostFixture(controller, options, turfTest, timers = {setTimeout,clearTimeout}) {
  const mapSync = [];
  let disposed,
    worker,
    ends = 0,
    shows = 0;
  const smooth = [];
  class Thread {
    messages = [];
    constructor(url, options) {
      assert.equal(url.pathname, '/match-worker/patches/splatoon3/bootstrap.mjs');
      assert.equal(options.type, 'module');
      worker = this;
    }
    terminate() {
      this.stopped = true;
    }
    postMessage(data, transfer) {
      if (data.type === 'init' && transfer?.length && turfTest?.rejectTransfer)
        throw new DOMException('QA transfer rejected', 'DataCloneError');
      this.messages.push(transfer ? structuredClone(data, { transfer }) : structuredClone(data));
    }
    receive(data) {
      this.onmessage({ data });
    }
  }
  const code = readFileSync(new URL('../runtime/match-owner.mjs', import.meta.url), 'utf8')
    .replace(/^import [^;]+;/gm, '')
    .replaceAll('export function', 'function')
    .replaceAll('export const', 'const')
    .replace('import.meta.url', JSON.stringify('https://example.org/patches/splatoon3/runtime/match-owner.mjs'));
  const prepare = vm.runInNewContext(code + '\nprepare', {
    ...workerOwnerDeps,
    Worker: Thread,
    URL,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    performance: timers.performance ?? performance,
    structuredClone,
    createMailbox,
    createSmoother: () => ({
      record: (tick) => smooth.push(['record', tick]),
      draw: (now) => smooth.push(['draw', now]),
      settle: () => smooth.push(['settle']),
    }),
    NativeLevel: { workerTurfPack: turfTest?.makePack },
    workerCustomRules: m => m.fixtureWorkerRules,
    clearWorkerHud,
    nativeStageBuild: {},
    fields: value => value ?? {},
    capturePadMotion,
    signalInput,
    mirrorTargets,
    paintBorders,
    forwardMap,
    sampleInput,
    cameraSample: () => ({}),
    present: (G, m, data, sync) => {
      shows++;
      worker.atPresent?.(data);
      mapSync.push(sync);
    },
    on(name, fn) {
      assert.equal(name, 'match:dispose');
      disposed = fn;
      return () => {
        disposed = null;
      };
    },
    console: { warn() {} },
  });
  const match = { controller, local: {}, actors: [], state: 'playing', paused: false };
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
  const G = { match, time: 0, paint: { level: { faces: [] } } };
  if (turfTest) {
    match.opts = {};
    match.local.s3 = turfTest.loadout ? { loadout: turfTest.loadout } : undefined;
    match.fixtureWorkerRules = turfTest.rules;
    Object.assign(G, {
      level: { native: true, faces: [], data: {}, manifest: {} },
      nav: {}, paint: { level: { faces: [] }, size: 2048, grid: new Uint8Array(4), turfTotal: 4 },
    });
  }
  const clock = new FixedClock();
  const ready = prepare(game, G, match, { current: () => true }, '1', options);
  return {
    game,
    match,
    G,
    worker,
    ready,
    clock,
    step: (dt, options) => match._simulationOwner.advance(game, dt, options, clock),
    mapSync,
    smooth,
    counts: () => [ends, shows],
    dispose: () => disposed({ match }),
  };
}
test('Worker INIT transfers only the optional Turf copy and retries stock INIT if the transfer fails', async () => {
  for (const [enabled, rejectTransfer, expected] of [[true,false,'sent'],[true,true,'fallback'],[false,false,'not-sent']]) {
    const source = Uint8Array.of(3, 1);
    let copy;
    const h = hostFixture(null, { reuseTurfPack: enabled }, {
      rejectTransfer,
      makePack() { copy = source.slice(); return { packed: copy }; },
    });
    h.worker.receive({ type: 'boot' });
    assert.equal(h.worker.messages.length, 1);
    assert.equal(h.worker.messages[0].type, 'init');
    assert.equal(h.game.matchWorkerStats.nativeTurfPack, expected);
    assert.deepEqual(source, Uint8Array.of(3, 1));
    if (expected === 'sent') {
      assert.equal(copy.byteLength, 0);
      assert.deepEqual(h.worker.messages[0].turfPack.packed, source);
    } else {
      assert.equal(h.worker.messages[0].turfPack, undefined);
    }
    h.dispose();
    await h.ready;
  }
});
test('configured INIT requires an acknowledgement of setup facts, with no simulation started on mismatch', async () => {
  const loadout = Array.from({ length: 3 }, () => ({ main: 'runSpeed', subs: [] }));
  const rules = { allies: ['roller'], enemies: ['charger'], mutators: { damage: 2, speed: 1.25 } };
  for (const acknowledge of [true, false]) {
    const h = hostFixture(null, {}, { loadout, rules, makePack: () => null });
    h.worker.receive({ type: 'boot' });
    assert.deepEqual(h.worker.messages[0].offlineSetup, { loadout, rules });
    h.worker.receive({ type: 'ready', ...(acknowledge ? { offlineSetup: true } : {}) });
    await h.ready;
    assert.equal(h.game.matchWorkerStats.state, acknowledge ? 'running' : 'fallback');
    assert.equal(h.clock.ticks, 0);
    assert.equal(h.worker.stopped ?? false, !acknowledge);
    if (acknowledge) h.dispose();
    else assert.equal(h.game.matchWorkerStats.failureReason, 'offline-setup-unconfirmed');
  }
});
test('起動失敗なら通常経路に戻り、試合開始後の障害なら古い状態から再開しない', async () => {
  const a = hostFixture();
  a.step(0.1);
  assert.equal(a.clock.ticks, 0);
  a.worker.onerror({ message: 'boot' });
  await a.ready;
  assert.equal(a.match._simulationOwner, undefined);
  assert.deepEqual([a.game.matchWorkerStats.state,a.game.matchWorkerStats.failureStage,a.game.matchWorkerStats.failureReason],
    ['fallback','wait-boot','worker-error-event']);
  assert(a.worker.stopped);
  const b = hostFixture();
  b.worker.receive({ type: 'ready' });
  await b.ready;
  b.worker.onerror({ message: 'failed' });
  assert(b.worker.stopped && b.match.paused);
  assert.deepEqual([b.game.matchWorkerStats.state,b.game.matchWorkerStats.failureStage,b.game.matchWorkerStats.failureReason],
    ['error','active','worker-error-event']);
  assert.equal(b.step(0.1), true);
  assert.equal(b.clock.ticks, 0);
});
test('the unchanged 60 s deadline distinguishes waiting for the module and waiting for the world', async () => {
  for (const boot of [false,true]) {
    let expire,millis,now=0;
    const h = hostFixture(null,{}, {makePack:()=>null}, {
      setTimeout(fn,ms){expire=fn;millis=ms;return 1;}, clearTimeout(){},
      performance:{now:()=>now},
    });
    if (boot) h.worker.receive({type:'boot'});
    assert.equal(millis,60000);
    now=59999;
    assert.equal(h.game.matchWorkerStats.state,'loading');
    now=60000;
    expire();await h.ready;
    assert.deepEqual([h.game.matchWorkerStats.state,h.game.matchWorkerStats.failureStage,h.game.matchWorkerStats.failureReason],
      ['fallback',boot?'wait-ready':'wait-boot','startup-timeout']);
    assert.equal(h.match._simulationOwner,undefined);
  }
});
test('an early startup timer cannot expire a live owner or extend its remaining foreground budget', async () => {
  let expire, millis, now=0, id=0;
  const h = hostFixture(null,{}, {makePack:()=>null}, {
    setTimeout(fn,ms){expire=fn;millis=ms;return ++id;}, clearTimeout(){},
    performance:{now:()=>now},
  });
  h.worker.receive({type:'boot'});
  assert.equal(millis,60000);
  now=40000;
  expire(); // Exercise an adversarial early callback, not browser time travel.
  assert.equal(h.game.matchWorkerStats.state,'loading');
  assert.notEqual(h.worker.stopped,true);
  assert.equal(millis,20000);
  const previous=expire;
  h.match._simulationOwner.suspendReplyWatch();
  now=100000;
  previous();
  assert.equal(h.game.matchWorkerStats.state,'loading');
  h.match._simulationOwner.resumeReplyWatch();
  assert.notEqual(expire,previous);
  assert.equal(millis,20000);
  previous();
  assert.equal(h.game.matchWorkerStats.state,'loading');
  now=119999;
  expire();
  assert.equal(millis,1);
  assert.equal(h.game.matchWorkerStats.state,'loading');
  now=120000;
  expire();
  await h.ready;
  assert.deepEqual([h.game.matchWorkerStats.state,h.game.matchWorkerStats.failureStage,h.game.matchWorkerStats.failureReason],
    ['fallback','wait-ready','startup-timeout']);
  assert.equal(h.match._simulationOwner,undefined);
});
test('boot, INIT and material-pack failure retain distinct diagnostic meanings', async () => {
  const h = hostFixture(null, {}, {rejectTransfer:true, makePack:()=>({packed:Uint8Array.of(1)})});
  h.worker.receive({type:'boot'});
  assert.equal(h.game.matchWorkerStats.nativeTurfPack,'fallback');
  assert.equal(h.game.matchWorkerStats.state,'loading');
  h.worker.receive({type:'error',message:'DataCloneError: example',stack:'private local URL'});
  await h.ready;
  assert.deepEqual([h.game.matchWorkerStats.state,h.game.matchWorkerStats.failureStage,h.game.matchWorkerStats.failureReason,h.game.matchWorkerStats.failureType],
    ['fallback','wait-ready','worker-reported-error','DataCloneError']);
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

test('弾の位置と速度だけに距離の許容幅を設け、後続の被弾や塗りの差は隠さない', () => {
  const shot = () => ['slosher', 0, 70, [0, 0, 0], [0, 0, 0], 0];
  const base = [
    1,
    'playing',
    15,
    2,
    50,
    60,
    [[90]],
    [shot(), shot()],
    [1, 0.45, 0.55],
    new Uint32Array([3, 1, 9, 2]),
    [[1, 0, 1, 'shot']],
  ];
  const stats = { withinTolerance: 0 };
  const tiny = structuredClone(base);
  tiny[7][0][3][0] = 1e-4;
  tiny[7][1][4][1] = -0.00001;
  assert.equal(compareProof(base, tiny, stats), null);
  assert.equal(stats.withinTolerance, 1);
  assert.equal(stats.maxPositionM, 0.0001);
  assert.equal(stats.maxVelocityMps, 0.00001);
  for (const change of [
    (b) => (b[7][1][3] = [8e-5, 8e-5, 0]),
    (b) => (b[7][1][4][0] = 1.1e-4),
    (b) => (b[7][1][3][1] = NaN),
    (b) => (b[7][1][3][1] = null),
    (b) => (b[7][1][2] += 1e-8),
    (b) => b[7][1][5]++,
    (b) => b[7].pop(),
    (b) => (b[6][0][0] -= 1e-8),
    (b) => (b[8][0] = 0),
    (b) => b[9].set([3, 2, 9, 1]),
    (b) => b[10][0][2]++,
  ]) {
    const bad = structuredClone(tiny);
    change(bad);
    assert(compareProof(base, bad, stats)?.path);
  }
  assert.equal(stats.withinTolerance, 1);
});

test('弾のプールが同じ入れ物を再利用しても別の軌跡として扱う', () => {
  const system = {
    pool: [],
    _recycle(p) {
      this.pool.push(p);
    },
  };
  const id = trackShots(system),
    shot = {};
  const first = id(shot);
  assert.equal(id(shot), first);
  system._recycle(shot);
  assert.notEqual(id(system.pool.pop()), first);
  assert.equal(system.pool.length, 0);
});

test('塗りの全引数、面、描画と乾燥の順を変えない', () => {
  const calls = [];
  const paint = {
    level: { faces: ['floor', 'wall'] },
    dryMesh: { visible: false },
    _dryU: { uDry: { value: 0 } },
    _pushQuad(...args) {
      calls.push(args);
    },
    _drawQuads() {
      calls.push([this.dryMesh.visible, this._dryU.uDry.value]);
    },
  };
  const a = Array.from({ length: 17 }, (_, i) => -i * 0.123456789);
  const b = a.map((v) => v + 10);
  replayPaint(paint, new Float64Array([0, ...a, 1, ...b, -1, 0, 1, ...a, -1, 0.003]));
  assert.deepEqual(calls, [
    ['floor', ...a],
    ['wall', ...b],
    [false, 0],
    ['wall', ...a],
    [true, 0.003],
  ]);
  assert(!paint.dryMesh.visible);
});

test('乾燥描画が失敗しても表示フラグを戻し、残りの塗り命令を消費しない', () => {
  const failure = new Error('paint draw failed');
  const paint = {
    level: { faces: ['floor'] },
    dryMesh: { visible: false },
    _dryU: { uDry: { value: 0 } },
    _pushQuad() {
      assert.fail('the quad after the failed dry boundary must not replay');
    },
    _drawQuads() {
      assert.equal(this.dryMesh.visible, true);
      assert.equal(this._dryU.uDry.value, 0.125);
      throw failure;
    },
  };
  const q = new Float64Array([-1, 0.125, 0, ...Array(17).fill(1)]);
  const before = q.slice();
  assert.throws(() => replayPaint(paint, q), error => error === failure);
  assert.equal(paint.dryMesh.visible, false);
  assert.deepEqual(q, before);
});

test('マップを開いて選択して閉じる操作を一度だけ転送し、復活後の別の味方には飛ばない', () => {
  const received = [];
  const ally = { life: 1 },
    old = { life: 2 };
  const c = {
    mapHeld: false,
    input: { navigationDevice: 'touch' },
    canRequestMapJump() {
      return this.mapHeld;
    },
    validMapJumpTarget: (t) => !!t,
    mapJumpTargetLife: (t) => t.life,
    setTurfMap(open) {
      this.mapHeld = open;
    },
    requestMapJump(t) {
      received.push(t);
    },
    requestMapBubblerJump(t) {
      received.push(t);
    },
  };
  const worker = {
    ...c,
    setTurfMap(open, owner) {
      received.push([open, owner]);
    },
  };
  const m = { controller: c, actors: [ally, old] };
  const bridge = forwardMap(m);
  assert(!c.requestMapJump(ally));
  c.setTurfMap(true);
  c.setTurfMap(true);
  assert(c.requestMapJump(ally));
  assert(c.requestMapJump(old));
  assert(c.requestMapJump({ isVector3: true, toArray: () => [1, 2, 3] }));
  const pin = { kind: 'bubbler', team: 0, id: 9, serial: 2 };
  assert(c.requestMapBubblerJump(pin));
  c.setTurfMap(false, 'kbm');
  assert.deepEqual(received, []);
  old.life++;
  applyMap(
    { ...m, controller: worker, local: { pos: { clone: () => ({ fromArray: (a) => a }) } } },
    structuredClone(bridge.queue)
  );
  assert.deepEqual(received, [[true, 'touch'], ally, [1, 2, 3], pin, [false, 'kbm']]);
  bridge.close();
  assert.equal(c.requestMapJump, worker.requestMapJump);
});

test('古い応答はマップの操作を巻き戻さず、操作は次の新しい入力と一度だけ渡す', async () => {
  const c = {
    input: { navigationDevice: 'touch' },
    mapHeld: false,
    setTurfMap(open) {
      this.mapHeld = open;
    },
  };
  const original = c.setTurfMap;
  const h = hostFixture(c);
  h.worker.receive({ type: 'ready' });
  await h.ready;
  h.step(1 / 60);
  c.setTurfMap(true);
  h.step(1 / 60, { freezeInput: true });
  const ack = (id) =>
    h.worker.receive({
      type: 'frame',
      first: id,
      id,
      count: 1,
      cells: new Uint32Array(),
      atlas: new Float64Array(),
    });
  ack(1);
  h.step(1 / 60);
  ack(2);
  ack(3);
  assert.deepEqual(h.mapSync, [false, false, true]);
  assert.deepEqual(
    h.worker.messages.map((d) => d.frames[0].mapCommands),
    [undefined, undefined, [{ open: true, owner: 'touch' }]]
  );
  h.dispose();
  assert.equal(c.setTurfMap, original);
});

test('変更セルの記録順だけが違う場合は一致し、同じ総数でも所有者が異なれば失敗する', () => {
  const G = {
    time: 1,
    actors: [],
    projectiles: { list: [] },
    match: { events: [] },
    paint: { counts: [1, 1], grid: [0, 1, 2], _workerDirty: new Set([2, 1]) },
  };
  const a = proof(G);
  G.paint._workerDirty = new Set([1, 2]);
  assert.equal(compareProof(a, proof(G), {}), null);
  G.paint.grid = [0, 2, 1];
  assert.match(compareProof(a, proof(G), {}).path, /^cells/);
});

test('パッドの接続先とジャイロの積分値を1回だけ渡し、リセットとマップ中の停止を反映する', () => {
  let reads = 0,
    resets = 0,
    stops = 0;
  const reader = Object.assign(
    () => {
      reads++;
      return {
        padIndex: 3,
        yawRate: 0.25,
        pitchRate: 0.5,
        sampleSeconds: 0.02,
        yawDelta: 0.005,
        pitchDelta: 0.01,
      };
    },
    {
      suspend() {
        stops++;
      },
      recenter() {
        resets++;
      },
    }
  );
  const input = {
    lastDevice: 'pad',
    pad: { connected: true, id: 'test-pad', index: 3, mapping: 'standard', buttons: [], axes: [] },
    padPressed: new Set([2]),
    s3ControllerMotionReader: reader,
  };
  const packet = sampleInput(input, false);
  capturePadMotion(input, packet, { enabled: true }, 0);
  const worker = {};
  installInput(worker, structuredClone(packet));
  assert.deepEqual(worker.pad, input.pad);
  assert.equal(worker.s3ControllerMotionReader().yawDelta, 0.005);
  assert.equal(worker.s3ControllerMotionReader(), undefined);
  assert.equal(resets, 1);
  capturePadMotion(input, packet, { enabled: true, mapHeld: true }, 0);
  assert.deepEqual(packet.motion, []);
  assert.equal(reads, 1);
  assert.equal(stops, 1);
  capturePadMotion(input, packet, null, 0, () => {
    input.s3ControllerMotionReader();
    input.s3ControllerMotionReader();
  });
  assert.equal(input.s3ControllerMotionReader, reader);
  assert.equal(reads, 3);
  assert.equal(packet.motion.length, 2);
  installInput(worker, structuredClone(packet));
  worker.s3ControllerMotionReader.recenter();
  assert.equal(worker.s3ControllerMotionReader(), undefined);
  installInput(worker, {});
  assert.equal(worker.s3ControllerMotionReader, null);
});

test('マップ照合では外部の選択を本体と Worker で一度ずつ実行し、固定段内部の操作は重ねない', () => {
  const ally = { life: 2 };
  let inTick = false,
    main = 0,
    remote = 0;
  const c = {
    input: { navigationDevice: 'touch' },
    mapHeld: false,
    setTurfMap(open) {
      this.mapHeld = open;
    },
    requestMapJump() {
      main++;
      return true;
    },
    canRequestMapJump() {
      return true;
    },
    validMapJumpTarget: (t) => t === ally,
    mapJumpTargetLife: (a) => a.life,
  };
  const m = { controller: c, actors: [ally] };
  const map = forwardMap(m, true, () => inTick);
  c.setTurfMap(true);
  assert(c.requestMapJump(ally));
  c.setTurfMap(false, 'kbm');
  assert.equal(main, 1);
  inTick = true;
  c.setTurfMap(true);
  c.requestMapJump(ally);
  assert.equal(map.queue.length, 3);
  const worker = {
    ...c,
    setTurfMap(open) {
      this.mapHeld = open;
    },
    requestMapJump(t) {
      assert.equal(t, ally);
      remote++;
    },
  };
  applyMap({ controller: worker, actors: [ally] }, structuredClone(map.queue));
  assert.equal(worker.mapHeld, false);
  assert.equal(remote, 1);
  map.close();
});

test('合図は新しい入力でだけ消費し、設置物の表示は味方と試合をまたがない', () => {
  const a = { team: 0, _signalUpPending: true, _catalogueCheerPending: true };
  const expected = { up: true, cheer: true, nice: false };
  assert.deepEqual(signalInput(a, false), expected);
  assert.deepEqual(signalInput(a, true), expected);
  assert.equal(signalInput(a, true), undefined);
  const prior = () => [];
  const G = {};
  Object.defineProperty(G, 'bigBubblerJumpTargets', { value: prior, configurable: true });
  const m = {
    local: a,
    _workerTargets: [
      { kind: 'bubbler', id: 'd', serial: 2, team: 0 },
      { kind: 'bubbler', id: 'beakon:a', serial: 3, team: 0, beakon: true },
    ],
  };
  const close = mirrorTargets(G, m);
  assert.deepEqual(
    G.bigBubblerJumpTargets(0).map((d) => d.id),
    ['d', 'beakon:a']
  );
  assert.deepEqual(G.bigBubblerJumpTargets(1), []);
  m._workerTargets = [];
  assert.deepEqual(G.bigBubblerJumpTargets(0), []);
  close();
  assert.equal(G.bigBubblerJumpTargets, prior);
});

test('Worker 専用モジュールの相対参照、動的読込、アセットの基準位置を保つ', () => {
  const file = 'src/a.js';
  const code =
    "import './b.js'; export const load=()=>import('./shared.js'); export const pic=new URL('./asset',import.meta.url)";
  const resolved = resolveWorkerImports(file, code, new Set([file, 'src/b.js']));
  assert.match(resolved, /import "\.\/b.js"/);
  assert.match(resolved, /import\("\.\.\/\.\.\/src\/shared.js"\)/);
  assert.match(resolved, /new URL\("\.\.\/\.\.\/src\/a.js",import.meta.url\).href/);
});

test('キャラの動的 import の定数も依存先まで辿り、解決できない場合はビルドを止める', () => {
  const file = 'src/game/character.js';
  const code = "const path='./motion/source-controller.js'; import(path)";
  const result = resolveWorkerImports(file, code, new Set([file]));
  assert.match(result, /import\("\.\.\/\.\.\/\.\.\/src\/game\/motion\/source-controller\.js"\)/);
  const raw = code.replace('./motion/', "./motion/' + '");
  assert.equal(
    resolveWorkerImports(file, raw, new Set([file])),
    result.replace(code.split(';')[0], raw.split(';')[0])
  );
  assert.throws(() => resolveWorkerImports(file, 'import(unknown)'), /Unknown Worker import/);
});

test('固定段のない表示間隔を次の入力より前に一度ずつ渡す', async () => {
  const h = hostFixture();
  h.G.rig = { mode: 'follow' };
  h.worker.receive({ type: 'ready' });
  await h.ready;
  h.step(1 / 240);
  h.step(1 / 180);
  assert.equal(h.clock.ticks, 0);
  assert.equal(h.worker.messages.length, 0);
  h.step(1 / 120);
  assert.equal(h.clock.ticks, 1);
  const first = h.worker.messages[0].frames[0];
  assert.deepEqual(first.beforeAim, [1 / 240, 1 / 180]);
  h.step(1 / 60);
  assert.equal(h.worker.messages[1].frames[0].beforeAim, undefined);
  h.dispose();
});

const reply = (id, count, events = [], extra = {}) => ({
  type: 'frame', id, first: id, count, events, state: 'playing',
  cells: new Uint32Array(0), atlas: new Float64Array(0), ...extra,
});

test('更新が止まっても未処理は12段までで、入力の遅れを溜めず、応答後は新しい入力から再開する', async () => {
  const h = hostFixture();
  h.worker.receive({ type: 'ready' });
  await h.ready;
  for (let i = 0; i < 600; i++) h.step(1 / 60);
  const stats = h.game.matchWorkerStats;
  assert.equal(stats.sentTicks, 12);
  assert.equal(h.clock.ticks, 12);
  assert(h.clock.accumulator < 1 / 60 + 1e-9);
  assert(Math.abs(stats.droppedSeconds - 588 / 60) < 0.02);
  // A press made while the queue is full waits for the next accepted step.
  const ends = h.counts()[0];
  h.game.input.pressed.add('KeyF');
  h.step(1 / 60);
  assert.equal(h.counts()[0], ends);
  assert(h.game.input.pressed.has('KeyF'));
  h.worker.receive(reply(1, 1));
  h.step(1 / 60);
  assert.equal(stats.sentTicks, 13);
  assert(!h.game.input.pressed.has('KeyF'));
  h.dispose();
});

test('まとめて届いた段では、各キャラの最後の姿勢だけを表示用に計算する', () => {
  const pose = (index) => ['pose', { index, advancing: false, finalTick: true }];
  const events = [pose(0), ['trigger', { index: 0 }], pose(1), pose(0), pose(0)];
  deferHiddenPoses(events);
  assert.deepEqual(
    events.filter((e) => e[0] === 'pose').map((e) => e[1].finalTick),
    [false, true, false, true]
  );
  assert.deepEqual(events[1], ['trigger', { index: 0 }]);
});

const longFrame = (h) => {
  h.step(0, { elapsed: 0.3, continuation: true, freezeInput: true, budget: 15 });
  h.step(0.3, { elapsed: 0, budget: 0, sampleOnly: true });
};

test('応答がないまま長いフレームが続いても、未使用の押下を後の入力で上書きしない', async () => {
  const h = hostFixture();
  h.worker.receive({ type: 'ready' });
  await h.ready;
  const { pressed } = h.game.input;
  pressed.add('Space');
  longFrame(h);
  const stats = h.game.matchWorkerStats;
  assert.equal(stats.sentTicks, 12);
  assert.equal(stats.sent, 2);
  assert.equal(pressed.size, 0);
  // No step has seen Space yet. The next press waits instead of replacing it.
  pressed.add('KeyF');
  longFrame(h);
  assert.equal(stats.sent, 2);
  assert(pressed.has('KeyF'));
  h.worker.receive(reply(1, 12));
  h.worker.receive(reply(2, 0));
  longFrame(h);
  const sent = h.worker.messages.flatMap((d) => d.frames || []);
  assert.deepEqual(sent.map((f) => [f.count, !!f.sample, f.input && [...f.input.pressed].join()]), [
    [12, false, null],
    [0, true, 'Space'],
    [12, false, null],
    [0, true, 'KeyF'],
  ]);
  h.dispose();
});

test('長いフレームが続いても、応答が届いていれば毎フレームの操作を渡す', async () => {
  const h = hostFixture();
  h.worker.receive({ type: 'ready' });
  await h.ready;
  const seen = [];
  for (let i = 0; i < 6; i++) {
    h.game.input.keys = new Set(i % 2 ? ['KeyW'] : []);
    longFrame(h);
    const frames = h.worker.messages.flatMap((d) => d.frames || []);
    seen.push([...frames.at(-1).input.keys].join());
    h.worker.receive(reply(2 * i + 1, 12));
    h.worker.receive(reply(2 * i + 2, 0));
  }
  assert.deepEqual(seen, ['', 'KeyW', '', 'KeyW', '', 'KeyW']);
  h.dispose();
});

test('結果の反映ごとに段を記録し、毎フレーム表示位置を決め、終了時に確定する', async () => {
  const h = hostFixture();
  h.worker.receive({ type: 'ready' });
  await h.ready;
  h.step(1 / 60);
  assert.equal(h.smooth[0][0], 'draw');
  assert(Math.abs(h.smooth[0][1] - 1) < 1e-6);
  h.worker.receive(reply(1, 1));
  assert.deepEqual(h.smooth[1], ['record', 1]);
  h.step(1 / 120); // no step is due, the picture still moves
  assert(Math.abs(h.smooth[2][1] - 1.5) < 1e-6);
  assert.equal(h.game.matchWorkerStats.presented, 1);
  h.dispose();
  assert.deepEqual(h.smooth.at(-1), ['settle']);
});

function smoothFixture() {
  const actor = {
    alive: true,
    smoothY: 0,
    pos: new THREE.Vector3(),
    character: { visible: true, root: new THREE.Object3D() },
  };
  const projectiles = { bombs: [] };
  const smoother = createSmoother({ actors: [actor] }, projectiles);
  return {
    actor,
    projectiles,
    smoother,
    answer(tick, x) {
      actor.pos.x = actor.character.root.position.x = x;
      smoother.record(tick);
    },
    x: () => actor.character.root.position.x,
  };
}

test('60 Hz の結果を約48 fpsで表示しても、1コマの移動量が時間に比例する', () => {
  const h = smoothFixture();
  h.answer(0, 0);
  const frame = 1.26; // steps per 21 ms displayed frame
  const speeds = [];
  let sent = 0,
    before;
  for (let i = 1; i <= 200; i++) {
    // The steps sent on the previous frame are answered before this one.
    if (sent) h.answer(sent, sent * 0.1);
    const now = i * frame;
    sent = Math.floor(now);
    h.smoother.draw(now);
    if (i > 20) speeds.push((h.x() - before) / frame);
    before = h.x();
  }
  for (const v of speeds) assert(Math.abs(v - 0.1) < 0.01, String(v));
  assert(sent * 0.1 - h.x() < 0.31, 'about three steps behind at most');
});

test('結果が遅れても位置を後ろへ戻さず、届いていない先も描かない', () => {
  const h = smoothFixture();
  let before = 0;
  for (let tick = 0; tick <= 60; tick++) {
    if (tick < 20 || tick >= 30) h.answer(tick, tick * 0.1);
    h.smoother.draw(tick + 0.5);
    assert(h.x() >= before - 1e-9);
    assert(h.x() <= tick * 0.1 + 1e-9);
    before = h.x();
  }
});

test('復活の移動はつながず、終了時は最後の結果をそのまま残す', () => {
  const h = smoothFixture();
  h.answer(0, 0);
  h.answer(1, 50);
  h.smoother.draw(1.5);
  assert.equal(h.x(), 50);
  h.answer(2, 50.1);
  h.answer(3, 50.2);
  h.smoother.draw(3.5);
  assert(h.x() < 50.2);
  h.smoother.settle();
  assert.equal(h.x(), 50.2);
  assert(!('_viewLag' in h.projectiles));
});

test('停止が解消したら、余分な遅れを1.5秒以内に返す', () => {
  const h = smoothFixture();
  let tick = 0;
  for (; tick < 120; tick++) {
    h.answer(tick, tick * 0.1);
    h.smoother.draw(tick + 1);
  }
  for (let i = 0; i < 60; i++) h.smoother.draw(tick + i); // no answers for a second
  tick += 60;
  let before = h.x();
  for (let i = 0; i < 90; i++, tick++) {
    h.answer(tick, tick * 0.1);
    h.smoother.draw(tick + 1);
    assert(h.x() >= before - 1e-9);
    before = h.x();
  }
  assert(tick * 0.1 - before < 0.21, String(tick * 0.1 - before));
});

test('ボムは投げた時刻になるまで見せず、見せた後は戻らない', () => {
  const h = smoothFixture();
  const bomb = { mesh: new THREE.Object3D() };
  for (let t = 0; t <= 4; t++) {
    if (t === 3) h.projectiles.bombs.push(bomb);
    bomb.mesh.position.x = t - 3;
    h.answer(t, 0);
  }
  h.smoother.draw(6); // two steps behind: tick 2 or earlier is shown
  h.smoother.draw(6.5);
  let before = -1,
    seen = 0;
  for (let i = 0; i < 40; i++) {
    const t = 5 + i;
    bomb.mesh.position.x = t - 3;
    h.answer(t, 0);
    h.smoother.draw(t + 3.5);
    if (!bomb.mesh.visible) continue;
    seen++;
    assert(bomb.mesh.position.x >= before - 1e-9);
    before = bomb.mesh.position.x;
  }
  assert(seen > 30);
  h.smoother.settle();
  assert.equal(bomb.mesh.visible, true);
  assert.equal(bomb.mesh.position.x, 41);
});

test('専用描画の弾も応答の間を補間し、弾の実データは変えない', () => {
  const h = smoothFixture();
  const drawn = [];
  const shot = { pos: new THREE.Vector3(), start: new THREE.Vector3(0, 1, 0), seed: 1, age: 0 };
  h.projectiles.list = [];
  h.projectiles.drawTimedShapes = function () {
    drawn.push(this.list.map((p) => (p._viewHidden ? null : [p.pos.x, p.age])));
  };
  const answer = (t) => {
    if (t === 3) h.projectiles.list.push(shot);
    shot.age = (t - 2.5) / 60; // fired half way between ticks 2 and 3
    shot.pos.set(t - 2.5, 1, 0);
    h.answer(t, t);
  };
  for (let t = 0; t <= 12; t++) {
    answer(t);
    for (const part of [0, 0.25, 0.5, 0.75]) {
      h.smoother.draw(t + 2 + part);
      const at = h.x(); // actor position equals the shown tick
      const own = drawn.at(-1)[0];
      if (own === undefined || own === null) {
        if (own === null) assert(at <= 2.5 + 1e-9, String(at));
        continue;
      }
      assert(Math.abs(own[0] - (at - 2.5)) < 1e-9, own[0] + ' ' + at);
      assert(Math.abs(own[1] - (at - 2.5) / 60) < 1e-9);
      assert.equal(shot.pos.x, t - 2.5);
      assert.equal('_viewHidden' in shot, false);
    }
  }
  assert(drawn.some((f) => f[0] === null) && drawn.some((f) => f[0]));
});

test('batched rod presentation uses the real contact before sliding along a wall', () => {
  for (const existed of [true, false]) {
    const h = smoothFixture();
    const drawn = [];
    const shot = { pos: new THREE.Vector3(0, 1, 0), start: new THREE.Vector3(0, 1, 0), seed: .5, age: 0 };
    h.projectiles.list = existed ? [shot] : [];
    h.projectiles.drawTimedShapes = function () {
      if (shot._viewHidden || !this.list.length) return;
      drawn.push({ tick: h.x(), pos: shot.pos.toArray(), age: shot.age, drip: shot._viewWallDrip });
    };
    h.answer(0, 0);
    if (!existed) h.projectiles.list.push(shot);
    const drop = { frame: 2, contactX: 2, contactY: 1, contactZ: 0, hit: {} };
    shot._workerWallDrop = structuredClone(wallDropView({ type: 'shot', fidelityWallDrop: drop }));
    assert.deepEqual(shot._workerWallDrop, { frame: 2, x: 2, y: 1, z: 0 });
    assert.equal(wallDropView({ type: 'shot', fidelityWallDrop: null }), null);
    assert.equal(wallDropView({ type: 'blast', fidelityWallDrop: drop }), null);
    assert.equal(wallDropView({ type: 'shot', s3SpecialWeapon: true, fidelityWallDrop: drop }), null);
    shot.pos.set(2, 0, 0); shot.age = 2 / 60;
    h.answer(4, 4);
    for (let now = 0; now <= 6; now += .25) h.smoother.draw(now);
    assert(drawn.some(f => f.tick > 0 && f.tick < 2), 'airborne view is still drawn');
    assert(drawn.some(f => f.tick >= 2 && f.tick < 4), 'wall drop is already drawn at its own shown time');
    for (const f of drawn) {
      const expected = f.tick < 2 ? [f.tick, 1, 0] : [2, 1 - (f.tick - 2) * .5, 0];
      assert(f.pos.every((v, i) => Math.abs(v - expected[i]) < 1e-9), JSON.stringify(f));
      assert.equal(f.drip, f.tick >= 2);
      assert(Math.abs(f.age - Math.min(f.tick, 2) / 60) < 1e-9);
    }
    assert.deepEqual(shot.pos.toArray(), [2, 0, 0]);
    assert.equal(shot.age, 2 / 60);
    assert.equal(Object.hasOwn(shot, '_viewWallDrip'), false);
  }
});

test('送る前に省く塗りの描画は、画面側が捨てる描画とちょうど同じ', () => {
  const source = readFileSync(new URL('../../../inkwave-public/src/world/paint.js', import.meta.url), 'utf8');
  const body = source.match(/\n  _pushQuad\([^]*?\n  }\n/)[0];
  const Paint = vm.runInThisContext('(MAX_QUADS => class {' + body + '})')(6000);
  const paint = Object.assign(new Paint(), { quads: 0, size: 2048 });
  for (const name of ['aPos', 'aLocal', 'aSplat', 'aStretch', 'aGrow']) paint[name] = new Float32Array(64);
  let seed = 5;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const faces = Array.from({ length: 200 }, (_, id) => ({
    id, wall: id % 2 === 0, su: 0.02 + random() * 3, sv: 0.02 + random() * 3,
    atlas: { x: 10, y: 10, pad: id % 3 ? 2 : 1, ppm: [2, 5.3, 18, 30][id % 4] },
  }));
  paint.level = { faces };
  const borders = paintBorders(paint);
  let dropped = 0;
  for (let i = 0; i < 40000; i++) {
    const face = faces[i % 200], b = borders[face.id], edge = i % 5 === 0;
    const u0 = edge ? face.su + b : random() * 8 - 4, u1 = edge ? u0 + 1 : u0 + random() * 3;
    const v0 = i % 7 === 0 ? -b - 1 : random() * 8 - 4, v1 = i % 7 === 0 ? -b : v0 + random() * 3;
    paint.quads = 0;
    paint._pushQuad(face, u0, u1, v0, v1, 0, 0, 0, 1, 0, 0.5, 3, 0, 0, 0, 1, 1, 0);
    assert.equal(missesChart(face, b, u0, u1, v0, v1), paint.quads === 0);
    dropped += paint.quads === 0;
  }
  assert.ok(dropped > 1000 && dropped < 39000);
  // A chart without an atlas is never judged here.
  assert.equal(missesChart(faces[0], paintBorders({ level: { faces: [{}] } })[0], 5, 6, 5, 6), false);
});

test('余白は最初の段と、塗りの配置が変わった後にだけ送る', async () => {
  const h = hostFixture();
  const at = ppm => ({ level: { faces: [{ atlas: { pad: 2, ppm } }] } });
  h.G.paint = Object.assign(at(18), { _layoutVersion: 1 });
  h.worker.receive({ type: 'ready' });
  await h.ready;
  const sent = () => h.worker.messages.at(-1).frames[0].borders;
  h.step(1 / 60);
  assert.deepEqual([...sent()], [1.5 / 18]);
  h.worker.receive(reply(1, 1));
  h.step(1 / 60);
  assert.equal(sent(), undefined);
  h.worker.receive(reply(2, 1));
  h.G.paint = Object.assign(at(30), { _layoutVersion: 2 });
  h.step(1 / 60);
  assert.deepEqual([...sent()], [1.5 / 30]);
  h.dispose();
});

test('泳ぎの水膜は、コピーではなく画面側のキャラ自身へ1返信に1回だけ伝える', () => {
  const actor = (extra) => ({
    pos: new THREE.Vector3(), vel: new THREE.Vector3(), color: 1, groundN: new THREE.Vector3(0, 1, 0),
    ground: { face: -1 }, wallHit: { hit: false, point: new THREE.Vector3() }, ...extra,
  });
  const source = [actor(), actor({ climbing: true })], events = [], touched = new Map();
  source[0].ground.face = 4;
  recordWake(events, touched, source, source[0]);
  Object.assign(source[1].wallHit, { hit: true });
  source[1].wallHit.point.set(1, 2, 3);
  recordWake(events, touched, source, source[1]);
  source[0].ground.face = 9;
  recordWake(events, touched, source, source[0]);
  recordWake(events, touched, source, actor());
  assert.equal(events.length, 2);
  const page = [actor(), actor()], seen = [];
  const fx = { wake: (...args) => seen.push(args[5]) };
  for (const [kind, row] of structuredClone(events)) {
    assert.equal(kind, 'wake');
    presentWake(fx, page[row.index], row);
  }
  assert.ok(seen.length === 2 && seen[0] === page[0] && seen[1] === page[1]);
  assert.equal(page[0].ground.face, 9);
  assert.equal(page[0].wallHit.hit, false);
  assert.equal(page[1].wallHit.hit, true);
  assert.deepEqual(page[1].wallHit.point.toArray(), [1, 2, 3]);
});


function workerSpecialFixture() {
  const load = file => readFileSync(new URL('../runtime/' + file, import.meta.url), 'utf8');
  const view = vm.runInNewContext(
    load('match-view.mjs').replace(/^import .*;$/gm, '').replaceAll('export function', 'function') + '\npresent',
    {
    ...workerViewDeps, THREE, restore, applyWorkerSpecial, workerSpecialPoseChanged, applyWorkerHudActor, presentWorkerWipeout,
      holdSpawnPose() {}, advanceIntroPresentation() {},
      replayPaint() {}, emit() {} }
  );
  const snapshots = vm.runInNewContext(
    load('match-simulation.mjs').match(/function snapshotSpecial\(actor\) \{[\s\S]*?\n\}/)[0] +
      '\n({ snapshotSpecial })',
    { workerSpecialSnapshot, specialPresentationToken }
  );
  const vec = [0, 0, 0], quat = [0, 0, 0, 1], set = () => ({ fromArray() {} });
  const trace = [];
  const actors = [0, 1].map(index => {
    const actor = { alive: true, specialActive: null, s3: {}, anim: { localMove: {} }, intent: {}, stats: {}, weaponRunner: {} };
    const sample = (kind, dt) => {
      const token = actor.specialActive;
      trace.push({ index, kind, dt, token, id: token?.id, phase: token?.phase, pose: token?.pose,
        gravity: actor.anim.gravity, airborne: actor.anim.airborne });
    };
    actor.character = {
      visible: true, root: { position: set(), quaternion: set() },
      setVisible(visible) { this.visible = visible; }, setHurt() {},
      trigger(name) { sample(name); }, update(dt) { sample('pose', dt); this.held = actor.specialActive?.id ?? null; }
    };
    return actor;
  });
  const m = { actors };
  const G = {
    rig: {}, game: { s3Clock: {} }, teamColors: [],
    paint: { grid: [], counts: [], useFixedPaintClock() {} },
    projectiles: { list: [], bombs: [], inkFlight: {}, _syncChargingSights() {}, _draw() {} }
  };
  const row = (sim = { alive: true }, visible = true) => ({
    body: packActor(sim), special: snapshots.snapshotSpecial(sim),
    stats: packFields(sim.stats), intent: packFields(sim.intent), anim: packFields(sim.anim), s3: packFields(sim.s3),
    runner: packFields(sim.weaponRunner), move: {}, root: vec, rotation: quat, visible
  });
  const pose = (index, sim) => ['pose', { index, dt: 1 / 60, ...row(sim) }];
  const present = (actorRows, events = []) => view(G, m, structuredClone({
    count: 1, targets: [], cells: [], atlas: [], counts: [0, 0], shots: [], bombs: [], actors: actorRows, events
  }));
  return { actors, trace, row, pose, present, snapshots };
}

test('Worker specials mirror hold, throw, vehicle pose and expiration in replay order', () => {
  const f = workerSpecialFixture();
  const storm = { alive: true, specialActive: { id: 'storm', t: 0, phase: 'hold' } };
  const crab = { alive: true, specialActive: { id: 'crabTank', pose: 'shooter', activation: 51 } };
  const hold = f.pose(0, storm), ride = f.pose(1, crab);
  storm.specialActive.phase = 'throw';
  const thrown = ['trigger', { index: 0, name: 'throw', ...f.row(storm) }];
  crab.specialActive.pose = 'ball';
  f.present([f.row(), f.row(crab)], [f.pose(0, { alive: true }), hold, ride, thrown, f.pose(1, crab), f.pose(0, { alive: true })]);
  assert.deepEqual(f.trace.map(x => [x.index, x.kind, x.id, x.phase, x.pose]), [
    [0, 'pose', undefined, undefined, undefined],
    [0, 'pose', 'storm', 'hold', undefined],
    [1, 'pose', 'crabTank', undefined, 'shooter'],
    [0, 'throw', 'storm', 'throw', undefined],
    [1, 'pose', 'crabTank', undefined, 'ball'],
    [0, 'pose', undefined, undefined, undefined]
  ]);
  assert.strictEqual(f.trace[1].token, f.trace[3].token, 'same object across frames and a trigger');
  assert.strictEqual(f.trace[2].token, f.trace[4].token, 'same object across a vehicle pose toggle');
  assert.equal(f.actors[0].specialActive, null);
  assert.equal(f.actors[1].character.held, 'crabTank');
});

test('Worker no-tick special refresh restores the final packed pose after an intermediate pose', () => {
  const { actors, row, pose, present, trace } = workerSpecialFixture();
  const active = { alive:true, specialActive:{id:'zipcaster', phase:'hookFlight'}, anim:{gravity:0, airborne:true} };
  const ended = { alive:true, specialActive:null, anim:{gravity:-9.81, airborne:false} };
  present([row(ended),row()], [pose(0,active)]);
  assert.deepEqual(trace.map(x => [x.dt,x.gravity,x.airborne,x.id]), [
    [1/60,0,true,'zipcaster'],[0,-9.81,false,undefined],
  ]);
  assert.equal(Object.hasOwn(actors[0].anim,'keys'),false);
  assert.equal(Object.hasOwn(actors[0].anim,'values'),false);
});

test('Worker final snapshot retires a held model without a pose and restarts same-id specials', () => {
  const f = workerSpecialFixture();
  const sim = { alive: true, specialActive: { id: 'trizooka', phase: 'charge', t: 0 } };
  f.present([f.row(sim), f.row()], [f.pose(0, sim)]);
  const first = f.actors[0].specialActive;
  assert.equal(f.actors[0].character.held, 'trizooka');
  sim.specialActive.t = 1 / 60;
  f.present([f.row(sim), f.row()], [f.pose(0, sim)]);
  assert.strictEqual(f.actors[0].specialActive, first);
  sim.specialActive = { id: 'trizooka', phase: 'charge', t: 0 };
  f.present([f.row(sim), f.row()], [f.pose(0, sim)]);
  assert.notStrictEqual(f.actors[0].specialActive, first);
  sim.specialActive = null;
  f.present([f.row(sim), f.row()]);
  assert.equal(f.actors[0].specialActive, null);
  assert.equal(f.actors[0].character.held, null);
  assert.equal(f.trace.at(-1).dt, 0, 'presentation-only refresh');
  sim.specialActive = { id: 'trizooka', phase: 'charge', t: 0 };
  f.present([f.row(sim), f.row()], [f.pose(0, sim)]);
  sim.alive = false;
  f.present([f.row(sim, false), f.row()]);
  assert.equal(f.actors[0].specialActive, null);
  assert.equal(f.actors[0].character.visible, false, 'death hides the child device and clears the token');
  sim.alive = true;
  sim.specialActive = null;
  f.present([f.row(sim), f.row()], [f.pose(0, sim)]);
  assert.equal(f.actors[0].character.held, null, 'respawn cannot reuse the prior model');
});

test('Worker special snapshot admits only bounded presentation scalars, including temporarily masked poses', () => {
  const f = workerSpecialFixture();
  const sim = { alive: true, specialActive: null };
  const token = { id: 'tripleSplashdown', phase: 'drop', age: .1, activation: 54, pose: 'A'.repeat(65),
    t: Infinity, armor: true, origin: { actor: sim } };
  const packet = withSpecialPresentation(sim, token, () => true, () => f.snapshots.snapshotSpecial(sim));
  assert.deepEqual({ ...packet, epoch: 0 }, { epoch: 0, id: 'tripleSplashdown', phase: 'drop', age: .1, activation: 54 });
  assert.equal(sim.specialActive, null, 'authority never mutated');
  assert.equal(f.snapshots.snapshotSpecial(sim), undefined);
  assert.equal(f.snapshots.snapshotSpecial({ ...sim, alive: false, specialActive: token }), undefined);
  assert.equal(packedKeys(packActor(sim).keys).includes('specialActive'), false);
});

test('Worker special phases follow the active kit state, not the activation default or a stale kit state', () => {
  const { snapshots } = workerSpecialFixture();
  for (const [id, base, current] of [
    ['krakenRoyale', 'active', 'dash'], ['killerWail', 'charge', 'laser'],
    ['zipcaster', 'ready', 'hookFlight'], ['tentaMissiles', 'active', 'launching']
  ]) {
    const token = { id, phase: base };
    const state = { id, phase: current, controlToken: token };
    const sim = { alive: true, specialActive: token, _s3AllSpecialState: state };
    assert.equal(snapshots.snapshotSpecial(sim).phase, current);
    assert.equal(token.phase, base, 'retains authoritative token');
    state.controlToken = { id };
    assert.equal(snapshots.snapshotSpecial(sim).phase, base);
  }
});

function deadlineWorkerFixture({ capture, cells, fail = false }) {
  // Use the actual wire sender and listener in a real Worker. Only the
  // gameplay step/scene is synthetic; it deliberately paints again after the
  // cutoff within the same two-step reply.
  const module = readFileSync(new URL('../runtime/match-simulation.mjs', import.meta.url), 'utf8');
  const start = module.indexOf('const events = [];');
  const end = module.indexOf('// The round can end', start);
  const send = module.indexOf('function packSpawnArmor(');
  const captureDeadline = module.match(/^\s*deadline = \{ cells: dirtyCells\(G.paint\), coverage: .*? \};$/m)?.[0];
  assert.ok(start >= 0 && end > start && send > end && captureDeadline);
  const source = `
    const { parentPort, workerData } = require('node:worker_threads');
    import(workerData.bridge).then(({ dirtyCells, fields }) => {
      ${module.slice(start, end)}
      let deadline, ticks = 0;
      const verify = false, Match = {}, Projectiles = {}, shotId = null;
      const installCustomMatch = () => {}, specialGaugeFraction = () => null;
      const snapshotWeaponCanopies = () => {}, snapshotWorkerWorldModels = () => {}, snapshotFlyingEffects = () => {};
      const paint = { grid: new Uint8Array(workerData.cells + 1), _workerDirty: new Set(), version: 3, counts: [10, 20], clock: 1 };
      const match = { state: 'playing', actors: [], local: { team: 0 }, time: 0, s3FinishCoverage: [.253, .152] };
      const m = match;
      const G = { match, paint, rig: {}, input: {}, projectiles: { inkFlight: {}, bombs: [], list: [] } };
      function step() {
        if (++ticks === 1) {
          for (let i = 0; i < workerData.cells; i++) {
            paint.grid[i] = 1;
            paint._workerDirty.add(i);
          }
          if (workerData.capture) { ${captureDeadline} }
        } else {
          paint.grid[0] = 2;
          paint.grid[workerData.cells] = 2;
          paint._workerDirty.add(0);
          paint._workerDirty.add(workerData.cells);
          paint.version++;
          match.state = 'finish';
          if (workerData.fail) match.result = { uncloneable() {} };
        }
        reserveAtlas(2);
        atlasPage[atlasUsed++] = -1;
        atlasPage[atlasUsed++] = ticks / 2;
      }
      let seen;
      const detached = buffer => {
        try { new Uint8Array(buffer, 0, 0); return false; }
        catch { return true; }
      };
      const self = {
        postMessage(packet, transfers = []) {
          if (packet.type !== 'frame') return parentPort.postMessage(packet);
          const views = [packet.cells, packet.atlas];
          if (packet.deadline) views.push(packet.deadline.cells);
          const backing = views.map(view => view.buffer);
          seen = {
            distinct: new Set(backing).size === views.length,
            transfers: transfers.map(buffer => backing.indexOf(buffer)),
            offsets: views.map(view => view.byteOffset),
            usedBytes: views.map(view => view.byteLength),
            backingBytes: backing.map(buffer => buffer.byteLength),
          };
          try {
            parentPort.postMessage(packet, transfers);
          } finally {
            seen.detached = backing.map(detached);
          }
        },
      };
      ${module.slice(send).replace('export function listen()', 'function listen()')}
      listen();
      parentPort.on('message', data => {
        self.onmessage({ data }).then(() => parentPort.postMessage({
          type: 'fixture-state', seen, hasDeadline: !!deadline, dirty: paint._workerDirty.size,
        }));
      });
    }).catch(error => { setImmediate(() => { throw error; }); });
  `;
  const worker = new FixtureWorker(source, {
    eval: true,
    execArgv: [],
    workerData: { capture, cells, fail, bridge: new URL('../runtime/match-bridge.mjs', import.meta.url).href },
  });
  let timeout;
  return new Promise((resolve, reject) => {
    const frames = [], errors = [];
    timeout = setTimeout(() => reject(new Error('match Worker deadline fixture timed out')), 6000);
    worker.once('error', reject);
    worker.on('message', message => {
      if (message.type === 'boot') {
        worker.postMessage({ type: 'steps', frames: [{ id: 1, count: 1 }, { id: 2, count: 1 }] });
      } else if (message.type === 'frame') frames.push(message);
      else if (message.type === 'error') errors.push(message);
      else if (message.type === 'fixture-state') resolve({ frames, errors, ...message });
    });
  }).finally(async () => {
    clearTimeout(timeout);
    await worker.terminate();
  });
}

test('Worker transfers a distinct frozen finish cutoff without changing either paint snapshot', async () => {
  const cells = 8192;
  const { frames, errors, seen, hasDeadline, dirty } = await deadlineWorkerFixture({ capture: true, cells });
  assert.deepEqual(errors, []);
  assert.equal(frames.length, 1);
  const frame = frames[0];
  assert.deepEqual([frame.first, frame.id, frame.count, frame.state, frame.version], [1, 2, 2, 'finish', 4]);
  assert.deepEqual(frame.deadline.coverage, [.253, .152]);
  assert.equal(frame.deadline.version, 3);
  assert.deepEqual(frame.deadline.cells, Uint32Array.from({ length: cells * 2 }, (_, i) => i % 2 ? 1 : i / 2));
  assert.deepEqual(frame.cells, Uint32Array.from({ length: (cells + 1) * 2 }, (_, i) =>
    i % 2 ? (i === 1 || i >= cells * 2 ? 2 : 1) : i / 2));
  assert.deepEqual(frame.atlas, new Float64Array([-1, .5, -1, 1]));
  assert.deepEqual(seen, {
    distinct: true, transfers: [0, 1, 2], offsets: [0, 0, 0],
    usedBytes: [(cells + 1) * 8, 32, cells * 8],
    backingBytes: [(cells + 1) * 8, 32, cells * 8], detached: [true, true, true],
  });
  assert.equal(hasDeadline, false);
  assert.equal(dirty, 0);
});

test('ordinary, empty cutoff, and failed Worker sends keep the original ownership rules', async () => {
  const [ordinary, empty, failed] = await Promise.all([
    deadlineWorkerFixture({ capture: false, cells: 11 }),
    deadlineWorkerFixture({ capture: true, cells: 0 }),
    deadlineWorkerFixture({ capture: true, cells: 11, fail: true }),
  ]);
  assert.deepEqual(ordinary.errors, []);
  assert.equal(ordinary.frames.length, 1);
  assert.equal(ordinary.frames[0].deadline, undefined);
  assert.deepEqual(ordinary.seen.transfers, [0, 1]);
  assert.deepEqual(ordinary.seen.detached, [true, true]);
  assert.deepEqual(empty.errors, []);
  assert.equal(empty.frames.length, 1);
  assert.equal(empty.frames[0].deadline.cells.byteLength, 0);
  assert.equal(empty.seen.distinct, true);
  assert.deepEqual(empty.seen.transfers, [0, 1, 2]);
  assert.deepEqual(empty.seen.detached, [true, true, true]);

  assert.deepEqual(failed.frames, []);
  assert.equal(failed.errors.length, 1);
  assert.match(failed.errors[0].message, /DataCloneError/);
  assert.equal(failed.seen.distinct, true);
  assert.deepEqual(failed.seen.transfers, [0, 1, 2]);
  assert.deepEqual(failed.seen.detached, [false, false, false]);
  assert.equal(failed.hasDeadline, true); // existing listener error path; the page retires the failed worker
  assert.equal(failed.dirty, 12);
});

test('queued ticks leave before slow presentation without advancing the acknowledgement past this reply', async () => {
  for (const steps of [1, 2, 3]) {
    const h = hostFixture();
    h.worker.receive({ type: 'ready' });
    await h.ready;
    try {
      for (let i = 0; i < 4; i++) h.step(steps / 60);
      assert.equal(h.worker.messages.length, 2);
      const seen = [];
      h.worker.atPresent = () => seen.push([h.worker.messages.length, h.game.matchWorkerStats.ticks]);
      for (const [first, id] of [[1, 1], [2, 2], [3, 4]]) {
        const count = (id - first + 1) * steps;
        h.worker.receive({ type: 'frame', first, id, count, state: 'playing', cells: new Uint32Array(), atlas: new Float64Array() });
      }
      assert.deepEqual(seen, [[3, steps], [3, 2 * steps], [3, 4 * steps]]);
      assert.deepEqual(h.worker.messages.flatMap(m => m.frames.map(f => f.id)), [1, 2, 3, 4]);
      assert.equal(h.game.matchWorkerStats.state, 'running');
    } finally { h.dispose(); }
  }
});
