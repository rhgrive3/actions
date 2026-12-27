import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import * as nativeGpuBudget from '../runtime/native-gpu-budget.mjs';

if (!vm.SourceTextModule) {
  test('native quality compile cancellation subprocess', () => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    execFileSync(process.execPath, ['--experimental-vm-modules', '--test', fileURLToPath(import.meta.url)], { env, stdio: 'pipe' });
  });
} else {
const currentSource = readFileSync(new URL('../runtime/native-quality.mjs', import.meta.url), 'utf8');
const vendor = readFileSync(new URL('../../../inkwave-public/vendor/three/build/three.module.js', import.meta.url), 'utf8');
const section = (file, start, end) => {
  const from = file.indexOf(start), to = file.indexOf(end, from);
  assert.ok(from >= 0 && to > from, start);
  return file.slice(from, to);
};
const compileAsync = new Function('properties', 'extensions', 'setTimeout', section(vendor, 'this.compileAsync = function (', '// Animation Loop'));
const compileReady = new Function('gl', 'program', 'COMPLETION_STATUS_KHR', 'let programReady=false;' + section(vendor, 'this.isReady = function () {', '// free resource'));
const tick = () => new Promise(resolve => setImmediate(resolve));

async function fixture({ parallel = true, holdSecondDecode = false } = {}) {
  let lost = false, linked = !parallel, serial = 0, firstProgram = null, pendingSecond = null;
  const canvas = new EventTarget(), listeners = new Set(), timers = new Map(), order = [], handoffs = [], writes = [];
  const add = canvas.addEventListener.bind(canvas), remove = canvas.removeEventListener.bind(canvas);
  canvas.addEventListener = (type, listener, options) => { if (type === 'webglcontextlost') listeners.add(listener); add(type, listener, options); };
  canvas.removeEventListener = (type, listener) => { if (type === 'webglcontextlost') listeners.delete(listener); remove(type, listener); };
  let nextTimer = 0;
  const schedule = (check, delay) => {
    assert.equal(delay, 10);
    timers.set(++nextTimer, check);
    return nextTimer;
  };
  const runTimer = () => {
    const [key, check] = timers.entries().next().value;
    timers.delete(key); check();
    return check;
  };
  const world = () => {
    const data = { manifest: { id: 'fixture' } };
    const w = {
      level: { data, layout: { id: 'fixture' } }, metrics: {},
      textureProfile: { data, quality: 'high', caps: { maxDimension: 512 } },
      display: { group: {}, updateTextures(textures, quality) { handoffs.push([w, quality, textures]); order.push('handoff'); } },
    };
    return w;
  };
  const visibleTarget = {}, warmTarget = {}, paint = { texture: {}, size: 2048, ppm: 8, grid: new Uint8Array([2, 1, 0]) };
  const gl = { isContextLost: () => lost, getProgramParameter: () => { order.push('poll'); return lost ? null : linked; } };
  const initialEpoch = { get: m => ({ currentProgram: m.program }) };
  let target = [visibleTarget, 3, 2];
  const renderer = {
    domElement: canvas, properties: initialEpoch, capabilities: { maxTextureSize: 4096 },
    extensions: { has: name => name === 'KHR_parallel_shader_compile' && parallel, get: () => parallel ? {} : null },
    getContext: () => gl, getRenderTarget: () => target[0], getActiveCubeFace: () => target[1], getActiveMipmapLevel: () => target[2],
    setRenderTarget(...parts) { target = parts; },
    compile(group) {
      assert.equal(group, game.nativeWorld.display.group);
      assert.deepEqual(target, [warmTarget]);
      order.push('compile');
      const program = {};
      compileReady.call(program, gl, {}, 0x91b1);
      if (!firstProgram) firstProgram = program;
      return new Set([{ program, serial: ++serial }]);
    },
  };
  // The old branch uses exact Three scheduling and readiness, with only the
  // GPU response controlled. The new branch uses the same compile entry point.
  compileAsync.call(renderer, { get: mat => renderer.properties.get(mat) }, renderer.extensions, schedule);
  const G = { paint, renderer, camera: {}, scene: {}, post: { composer: { renderTarget1: warmTarget } } };
  const game = { nativeWorld: world(), _nativeAbort: new AbortController() };
  const deps = {
    G, q: { paintAtlas: 2048, shadowSize: 2048, particles: .7 },
    updatePaintQuality() { writes.push([game.nativeWorld, 'paint']); },
    updateEnvironmentShadowQuality() { writes.push([game.nativeWorld, 'shadow']); },
    updateFXQuality() { writes.push([game.nativeWorld, 'fx']); },
  };
  const context = vm.createContext({ console, AbortController, Promise, navigator: { deviceMemory: 4 }, setTimeout: schedule, clearTimeout: id => timers.delete(id) });
  let loads = 0;
  const makeTextures = () => {
    const map = new Map([['texture', { image: { close() { order.push('closed'); } }, dispose() { order.push('disposed'); } }]]);
    map._releaseWorkers = () => order.push('release');
    return map;
  };
  const imports = {
    three: { LinearFilter: 1 },
    './native-gpu-budget.mjs': { ...nativeGpuBudget },
    './native-texture-budget.mjs': { nativeStageTextureCaps: () => ({ maxDimension: 512 }) },
    './native-load.mjs': { async loadNativeTextures() {
      loads++; order.push('decode');
      if (holdSecondDecode && loads === 2) return new Promise(resolve => { pendingSecond = () => resolve(makeTextures()); });
      return makeTextures();
    } },
  };
  const mod = new vm.SourceTextModule(currentSource, { context });
  await mod.link(spec => {
    const values = imports[spec]; assert.ok(values, spec);
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const k in values) this.setExport(k, values[k]);
    }, { context });
  });
  await mod.evaluate();
  const loss = () => { lost = true; canvas.dispatchEvent(new Event('webglcontextlost')); };
  const reset = () => { lost = false; renderer.properties = { get: m => initialEpoch.get(m) }; };
  return {
    G, game, renderer, paint, order, timers, listeners, handoffs, writes, visibleTarget,
    rate: () => loads, target: () => target, runTimer, loss, reset,
    beforeCall() { return [...order]; }, epochReset() { renderer.properties = { get: () => ({}) }; },
    link: () => { linked = true; }, releaseSecondDecode: () => pendingSecond?.(),
    change: q => mod.namespace.applyNativeQuality(game, { quality: q }, { touch: false }, deps),
    swap() { const old = game.nativeWorld; old.disposed = true; game._nativeAbort.abort(); game._nativeAbort = new AbortController(); return game.nativeWorld = world(); },
  };
}

test('normal pending compile retains the gate but not KTX workers and restores target/face/mip', async () => {
  const f = await fixture();
  let done = false;
  const result = f.change('low').then(() => { done = true; });
  await tick();
  assert.deepEqual(f.order, ['decode', 'handoff', 'release', 'compile', 'poll']);
  assert.deepEqual(f.target(), [f.visibleTarget, 3, 2]);
  assert.equal(f.timers.size, 1);
  assert.equal(done, false);
  f.link(); f.runTimer(); await result;
  assert.equal(f.rate(), 1); assert.equal(f.listeners.size, 0); assert.equal(f.timers.size, 0);
  assert.equal(f.game.nativeWorld.qualityOperation, null);
  assert.deepEqual([...f.paint.grid], [2,1,0]);
});

test('without KHR, preserve the healthy one asynchronous yield', async () => {
  const f = await fixture({ parallel: false });
  const result = f.change('low');
  await tick();
  assert.deepEqual(f.order, ['decode', 'handoff', 'release', 'compile']);
  assert.equal(f.timers.size, 1);
  f.runTimer(); await result;
  assert.equal(f.listeners.size, 0);
});

test('permanent context loss cancels an old quality poll without restore or residual callback', async () => {
  const f = await fixture();
  const old = f.game.nativeWorld, result = f.change('low');
  await tick();
  const probe = old.qualityOperation;
  const stale = f.timers.values().next().value;
  f.loss();
  await tick();
  assert.equal(probe.controller.signal.aborted, true);
  assert.equal(old.qualityOperation, null);
  assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
  const before = f.beforeCall();
  stale(); await result;
  assert.deepEqual(f.order, before);
  assert.equal(f.order.filter(x => x === 'release').length, 1);
  assert.equal(f.handoffs.length, 1);
  assert.deepEqual([...f.paint.grid], [2,1,0]);
});

test('same context supersession cancels only obsolete shader polling and newest quality still warms', async () => {
  const f = await fixture();
  const old = f.change('low');
  await tick();
  const stale = f.timers.values().next().value;
  const next = f.change('medium');
  await tick();
  assert.equal(f.timers.size, 1);
  assert.deepEqual(f.handoffs.map(x => x[1]), ['low', 'balanced']);
  const before = f.beforeCall();
  stale(); assert.deepEqual(f.order, before);
  f.link(); f.runTimer();
  await Promise.all([old, next]);
  assert.equal(f.listeners.size, 0);
  assert.equal(f.game.nativeWorld.textureProfile.quality, 'balanced');
  assert.equal(f.order.filter(x=>x==='release').length, 2);
  assert.equal(f.order.filter(x=>x==='disposed').length, 0);
});

test('stage disposal cancels the old poll and a fresh restored GPU owner can publish', async () => {
  const f = await fixture();
  const old = f.game.nativeWorld, result = f.change('low');
  await tick();
  const stale = f.timers.values().next().value;
  const replacement = f.swap();
  await tick();
  assert.equal(old.qualityOperation, null);
  assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
  assert.equal(f.handoffs.length, 1);
  f.reset(); f.link();
  await f.change('medium');
  const before = f.beforeCall();
  stale(); await result;
  assert.deepEqual(f.order, before);
  assert.equal(f.handoffs[1][0], replacement);
  assert.ok(f.writes.slice(3).every(x => x[0] === replacement));
  assert.equal(replacement.textureProfile.quality, 'balanced');
  assert.equal(f.listeners.size, 0);
  assert.equal(f.timers.size, 0);
});

test('a graphics epoch replacement or already-lost entry never publishes stale decoded resources', async () => {
  const f = await fixture({ holdSecondDecode: true });
  const old = f.change('low');
  await tick();
  f.link(); f.runTimer(); await old;
  const second = f.change('medium');
  await tick();
  assert.equal(f.rate(), 2);
  f.epochReset();
  f.releaseSecondDecode(); await second;
  assert.equal(f.handoffs.length, 1);
  assert.equal(f.listeners.size, 0);
  assert.deepEqual(f.order.slice(-4), ['decode', 'closed', 'disposed', 'release']);
  f.loss();
  const writes = f.writes.length;
  await f.change('ultra');
  assert.equal(f.writes.length, writes);
  assert.equal(f.rate(), 2);
});
}
