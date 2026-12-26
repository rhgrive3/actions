import test from 'node:test';
import assert from 'node:assert/strict';
import {
  nativeGpuTier, recordNativeContextLoss, nativeRenderCaps, nativeTextureQuality, nativeTierTextureCaps,
  capQuality, setNativeRenderBudget, setNativeShadowSize, applyNativeGpuBudget, watchNativeContextLoss, lastNativeContextLoss, EARLIER_COLUMNS, NATIVE_GPU_MAX_TIER,
} from '../runtime/native-gpu-budget.mjs';

const memoryStore = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), map: m }; };
const HIGH = Object.freeze({ pixelRatio: 1.5, shadowSize: 4096, msaa: 4, bloom: true, ao: true, paintAtlas: 4096, particles: 1, reflectionScale: 0.5 });
const LOW = Object.freeze({ pixelRatio: 0.75, shadowSize: 1024, msaa: 0, bloom: false, ao: false, paintAtlas: 2048, particles: 0.4 });

test('context loss steps the tier down, saturates, and expires', () => {
  const store = memoryStore();
  assert.equal(nativeGpuTier(store, 0), 0);
  assert.equal(recordNativeContextLoss(store, 1000), 1);
  assert.equal(nativeGpuTier(store, 2000), 1);
  assert.equal(recordNativeContextLoss(store, 3000), 2);
  assert.equal(recordNativeContextLoss(store, 4000), NATIVE_GPU_MAX_TIER);
  assert.equal(nativeGpuTier(store, 4000 + 15 * 24 * 3600 * 1000), 0, 'stale step-down expires');
  store.setItem('inkwave.nativeGpuSafety', '{broken');
  assert.equal(nativeGpuTier(store, 0), 0);
  assert.equal(nativeGpuTier(null), 0);
  const throwing = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); } };
  assert.equal(nativeGpuTier(throwing), 0);
  assert.equal(recordNativeContextLoss(throwing), 1);
});

test('default native caps remove the second full-scene GTAO pass and bound the HDR targets', () => {
  const desktop = capQuality(HIGH, nativeRenderCaps({ mobile: false, tier: 0 }));
  assert.deepEqual({ ao: desktop.ao, msaa: desktop.msaa, pixelRatio: desktop.pixelRatio, bloom: desktop.bloom, shadowSize: desktop.shadowSize, paintAtlas: desktop.paintAtlas },
    { ao: false, msaa: 2, pixelRatio: 1.25, bloom: true, shadowSize: 4096, paintAtlas: 4096 });
  assert.equal(desktop.reflectionScale, 0.5, 'unrelated preset fields survive');
  assert.equal(capQuality(LOW, nativeRenderCaps({ tier: 0 })).pixelRatio, 0.75, 'caps never raise a value');
  assert.equal(capQuality(LOW, nativeRenderCaps({ tier: 0 })).ao, false);
  const mobile = { ...HIGH, pixelRatio: 1.2, msaa: 0, ao: false, bloom: false };
  assert.equal(capQuality(mobile, nativeRenderCaps({ mobile: true, tier: 0 })).pixelRatio, 1, 'native touch renders at no more than one pixel per CSS pixel');
  const t1 = capQuality(HIGH, nativeRenderCaps({ tier: 1 })), t2 = capQuality(HIGH, nativeRenderCaps({ tier: 2 }));
  assert.deepEqual([t1.msaa, t1.bloom, t1.pixelRatio, t1.shadowSize, t1.paintAtlas], [0, false, 1, 2048, 2048]);
  assert.deepEqual([t2.pixelRatio, t2.shadowSize], [0.75, 1024]);
});

test('capped quality keeps identity for equal inputs', () => {
  const caps = nativeRenderCaps({ tier: 0 });
  assert.equal(capQuality(HIGH, caps), capQuality(HIGH, nativeRenderCaps({ tier: 0 })));
  assert.notEqual(capQuality(HIGH, caps), capQuality(HIGH, nativeRenderCaps({ tier: 1 })));
  assert.equal(capQuality(HIGH, null), HIGH);
  assert.ok(Object.isFrozen(capQuality(HIGH, caps)));
});

test('immutable native caps reuse keys while mutable ad-hoc caps remain value based', () => {
  const native = nativeRenderCaps();
  assert.ok(Object.isFrozen(native));
  const frozen = Object.freeze({ msaa: 2, ao: false });
  assert.equal(capQuality(HIGH, frozen), capQuality(HIGH, { ao: false, msaa: 2 }));
  const mutable = { msaa: 2 };
  const initial = capQuality(HIGH, mutable);
  mutable.msaa = 0;
  assert.equal(capQuality(HIGH, mutable).msaa, 0);
  mutable.msaa = 2;
  assert.equal(capQuality(HIGH, mutable), initial);
});

test('texture quality is lowered only by the stepped tiers', () => {
  assert.equal(nativeTextureQuality('ultra', 0), 'high');
  assert.equal(nativeTextureQuality('high', 1), 'balanced');
  assert.equal(nativeTextureQuality('medium', 1), 'balanced');
  assert.equal(nativeTextureQuality('high', 2), 'low');
  assert.equal(nativeTextureQuality('low', 0), 'low');
  const caps = { maxDimension: 1024, perRole: { normal: 512 } };
  assert.equal(nativeTierTextureCaps(caps, 1), caps, 'same object: texture profile comparison is by identity');
  assert.deepEqual(nativeTierTextureCaps(caps, 2), { maxDimension: 256, perRole: { normal: 512 } });
  // Touch starts one texture step lower: albedo/opacity only at tier 0.
  assert.equal(nativeTextureQuality('high', 0, true), 'balanced');
  assert.equal(nativeTextureQuality('high', 1, true), 'low');
  assert.equal(nativeTextureQuality('low', 0, true), 'low');
  assert.equal(nativeTierTextureCaps(caps, 0, true), caps);
  assert.equal(nativeTierTextureCaps(caps, 1, true).maxDimension, 256);
  assert.equal(nativeTierTextureCaps(caps, 2, true).maxDimension, 128);
});

function fakeRenderer(raw) {
  // Mirrors Renderer.applySettings: raw assignment, comparison through reads.
  const R = { q: raw, scene: { traverse(fn) { fn(R.mesh); } }, mesh: { material: { needsUpdate: false } }, builds: 0, dynScale: 0.75,
    _buildComposer() { this.builds++; this.built = this.q; },
    applySettings(next) {
      const prev = this.q; this.q = next;
      if (prev !== this.q && Object.keys(this.q).some(k => prev[k] !== this.q[k])) this._buildComposer();
    } };
  return R;
}

test('renderer budget rebuilds once, survives setting changes, and restores on release', () => {
  const R = fakeRenderer(HIGH);
  assert.equal(setNativeRenderBudget(R, nativeRenderCaps({ tier: 0 })), true);
  assert.equal(R.builds, 1); assert.equal(R.dynScale, 1); assert.equal(R.mesh.material.needsUpdate, true);
  assert.equal(R.built.ao, false); assert.equal(R.q.msaa, 2);
  assert.equal(setNativeRenderBudget(R, nativeRenderCaps({ tier: 0 })), false, 'native -> native with equal caps does not rebuild');
  assert.equal(R.builds, 1);
  R.applySettings({ ...HIGH, pixelRatio: 2 });
  assert.equal(R.builds, 1, 'ultra pixel ratio is still capped to the same composer');
  R.applySettings(LOW);
  assert.equal(R.builds, 2); assert.equal(R.q.pixelRatio, 0.75);
  R.applySettings(HIGH);
  assert.equal(setNativeRenderBudget(R, null), true);
  assert.equal(R.q, HIGH, 'raw preset after leaving the native stage');
  assert.equal(R.built, HIGH);
  assert.equal(setNativeRenderBudget(fakeRenderer(HIGH), null), false, 'release without a budget is inert');
  assert.equal(setNativeRenderBudget(null, nativeRenderCaps()), false);
});

test('shadow map follows the capped renderer quality', () => {
  const disposed = [], env = { shadowSize: 4096, sun: { shadow: { mapSize: { set(w, h) { this.w = w; this.h = h; } }, map: { dispose() { disposed.push(1); } }, needsUpdate: false } }, _fitShadowCam() { this.fit = true; } };
  let invalidated = 0;
  const game = { R: fakeRenderer(HIGH), shadowCache: { invalidate() { invalidated++; } } };
  applyNativeGpuBudget(game, { env }, nativeRenderCaps({ tier: 1 }));
  assert.equal(env.shadowSize, 2048); assert.equal(env.sun.shadow.mapSize.w, 2048); assert.equal(env.sun.shadow.map, null);
  assert.equal(disposed.length, 1); assert.equal(invalidated, 1); assert.equal(env.fit, true);
  applyNativeGpuBudget(game, { env }, null);
  assert.equal(env.shadowSize, 4096); assert.equal(invalidated, 2);
  assert.equal(setNativeShadowSize(env, 4096), false);
  assert.equal(setNativeShadowSize(null, 1024), false);
});

test('context loss on a native stage records a step-down once per canvas', () => {
  const listeners = [], canvas = { addEventListener(type, fn) { listeners.push([type, fn]); } };
  const store = memoryStore(), previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  try {
    let native = false;
    watchNativeContextLoss(canvas, () => native);
    watchNativeContextLoss(canvas, () => native);
    assert.equal(listeners.length, 1);
    assert.equal(listeners[0][0], 'webglcontextlost');
    listeners[0][1]();
    assert.equal(nativeGpuTier(store), 0, 'legacy stages are not stepped down');
    native = true; listeners[0][1]();
    assert.equal(nativeGpuTier(store), 1);
    canvas.__nativeGpuResumed();
    assert.equal(nativeGpuTier(store), 0, 'a match that went on takes its step back');
    listeners[0][1](); listeners[0][1]();
    assert.equal(nativeGpuTier(store), 2);
    canvas.__nativeGpuResumed();
    assert.equal(nativeGpuTier(store), 1, 'only the last loss is taken back');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else delete globalThis.localStorage;
  }
});

test('a loss while another app was in front does not lower the quality; a loss on screen does', () => {
  const store = memoryStore(), previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  try {
    for (const [hidden, back, counted] of [[true, null, false], [false, 2000, false], [false, 60000, true], [false, null, true]]) {
      store.setItem('inkwave.nativeGpuSafety', '');
      let clock = 100000, lost; const notes = [];
      const overlay = { querySelector: () => null, insertBefore: node => notes.push(node.textContent) };
      const document = { hidden, querySelector: () => overlay, createElement: () => ({ style: {} }) };
      const driver = { metrics: { frames: 30, longest: .05 } }, game = { platform: { driver }, R: {} };
      const world = () => ({ game, renderer: { info: { render: { calls: 9, triangles: 5000 }, memory: { textures: 5, geometries: 6 }, programs: [] } } });
      // The page came back before this listener was even registered.
      watchNativeContextLoss({ addEventListener: (_, fn) => { lost = fn; } }, () => true, { env: { document, performance: { now: () => 630000 } }, now: () => clock, world,
        shownAt: () => back === null ? null : clock - back, describe: () => ({ stage: 'inkblot', stageLoads: 2, textures: 5, geometries: 6, programs: 7 }) });
      game.flightLog.sample(); driver.metrics.frames = 51;
      lost();
      const kept = lastNativeContextLoss(store), row = Object.fromEntries(kept.columns.map((c, i) => [c, kept.log.at(-1)[i]]));
      assert.deepEqual([row.frames, row.calls, row.ktris, row.hidden], [21, 9, 5, hidden ? 1 : 0], 'the seconds before the loss are kept');
      assert.equal(typeof kept.memory.totalMb, 'number'); assert.match(notes.at(-1), /記録をコピー/);
      assert.equal(nativeGpuTier(store, clock), counted ? 1 : 0, JSON.stringify([hidden, back]));
      assert.equal(lastNativeContextLoss(store).background, !counted);
      assert.match(notes[0], counted ? /描画負荷を抑える設定を保存しました/ : /画質は下げません/);
      assert.match(notes[1], /起動から630秒.*ステージの読み込み2回/);
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else delete globalThis.localStorage;
  }
});

test('a loss in the practice range is recorded too, without a step down', () => {
  const store = memoryStore(), previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  try {
    let clock = 60000, lost, removed = 0; const notes = [];
    const overlay = { querySelector: () => null, insertBefore: node => notes.push(node.textContent) };
    const document = { hidden: false, querySelector: () => overlay, createElement: () => ({ style: {} }) };
    const game = { platform: { driver: { metrics: { frames: 1, longest: 0 } }, profilerEnabled: true }, R: {}, mapDef: { id: 'range' }, settings: { quality: 'high' } };
    const world = () => ({ game, mode: 'match', local: { weaponId: 'shooter' }, renderer: { info: { render: {}, memory: { textures: 5 }, programs: [] } } });
    const canvas = { addEventListener: (_, fn) => { lost = fn; }, removeEventListener: (_, fn) => { removed += fn === lost; } };
    const stop = watchNativeContextLoss(canvas, () => false, { env: { document, performance: { now: () => clock } }, world, shownAt: () => null, now: () => clock });
    game.flightLog.sample();
    clock += 4200; lost({ statusMessage: 'gone' });
    const first = lastNativeContextLoss(store);
    assert.equal(nativeGpuTier(store, clock), 0); assert.equal(canvas.__nativeGpuResumed, null);
    assert.deepEqual([first.stage, first.native, first.silentMs, first.weapon, first.profiler, first.measuring, first.message, first.textures],
      ['range', false, 4200, 'shooter', true, false, 'gone', 5]);
    assert.deepEqual(first.earlier, []); assert.ok(first.log.length);
    assert.match(notes[0], /画質の設定は変えていません/); assert.match(notes[1], /range/); assert.doesNotMatch(notes[1], /undefined/);
    // The native loader's own checks take over the same listener.
    watchNativeContextLoss(canvas, () => true, { describe: () => ({ stage: 'inkblot', stageLoads: 1, textures: 1, geometries: 1, programs: 1 }) });
    clock += 1000; lost();
    const second = lastNativeContextLoss(store), row = Object.fromEntries(EARLIER_COLUMNS.map((c, i) => [c, second.earlier[0][i]]));
    assert.equal(second.stage, 'inkblot'); assert.equal(nativeGpuTier(store, clock), 1);
    assert.deepEqual([row.stage, row.at, row.silentMs, row.profiler], ['range', 64200, 4200, true]);
    for (let i = 0; i < 12; i++) { clock += 1000; lost(); }
    assert.equal(lastNativeContextLoss(store).earlier.length, 8, 'the history is bounded');
    stop(); assert.equal(removed, 1);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else delete globalThis.localStorage;
  }
});

test('records from before the two kinds of loss were told apart are ignored', () => {
  const store = memoryStore();
  store.setItem('inkwave.nativeGpuSafety', JSON.stringify({ tier: 2, at: 1000 }));
  assert.equal(nativeGpuTier(store, 2000), 0);
});

test('the published stage bundle shares the page owner that saw the page come back', async () => {
  const { build } = await import('esbuild'), { NATIVE_RUNTIME_EXTERNALS } = await import('../../../scripts/lib/inkwave-native-stages.mjs');
  const result = await build({ entryPoints: ['patches/native-stages/runtime/engine.mjs'], bundle: true, format: 'esm', minify: true, write: false, metafile: true, external: NATIVE_RUNTIME_EXTERNALS });
  const imports = Object.values(result.metafile.outputs).flatMap(output => output.imports);
  // The loss record reads the page owner; the stage bundle reaches it through that shared module.
  assert.ok(imports.some(entry => entry.external && entry.path === '../../local-quality/context-loss.mjs'));
  for (const name of ['platform-lifecycle', 'context-loss'])
    assert.ok(!Object.keys(result.metafile.inputs).some(file => file.endsWith(`/local-quality/${name}.mjs`)), 'a bundled copy starts with no return time');
});
