import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { register } from 'node:module';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { replaceOnce } from '../adapter.mjs';
import {
  adaptComposerTarget,
  createLazyComposerTarget,
  revertComposerTarget,
} from '../composer-target-adapter.mjs';

register(new URL('../../../scripts/composer-target-three-loader.mjs', import.meta.url), import.meta.url);
const THREE = await import('three');
const { EffectComposer } = await import('three/addons/postprocessing/EffectComposer.js');

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const UPSTREAM = path.join(ROOT, 'inkwave-public');
const REL = 'src/core/renderer.js';

function readUpstream(rel) {
  return fs.readFileSync(path.join(UPSTREAM, rel), 'utf8');
}

function makeNativeRenderer(pixelRatio = 1) {
  return {
    getPixelRatio: () => pixelRatio,
    getSize: (target) => target.set(1, 1),
  };
}

async function loadComposedRenderer({ windowObj, locationObj, mobile = { touch: false, ios: false }, paint } = {}) {
  const composed = adaptBuildSource(REL, readUpstream(REL));
  const win = windowObj || { devicePixelRatio: 1, innerWidth: 1280, innerHeight: 720, location: { reload() {} } };
  const loc = locationObj || { search: '' };
  const context = vm.createContext({
    console,
    performance,
    window: win,
    location: loc,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    Math,
    Set,
    Map,
    Array,
    Object,
    WeakMap,
    Promise,
  });

  const threeMod = new vm.SyntheticModule(
    Object.keys(THREE),
    function () {
      for (const k of Object.keys(THREE)) this.setExport(k, THREE[k]);
    },
    { context, identifier: 'three' },
  );

  const mockEffectComposerMod = new vm.SyntheticModule(
    ['EffectComposer'],
    function () { this.setExport('EffectComposer', EffectComposer); },
    { context, identifier: 'three/addons/postprocessing/EffectComposer.js' },
  );

  const stubPass = (name) => new vm.SyntheticModule(
    [name],
    function () {
      class StubPass {
        constructor() { this.enabled = true; this.uniforms = { tDiffuse: { value: null }, uTexel: { value: new THREE.Vector2() }, uAspect: { value: 1 } }; }
        setSize() {}
        dispose() {}
      }
      if (name === 'GTAOPass') StubPass.OUTPUT = { Default: 0 };
      this.setExport(name, StubPass);
    },
    { context, identifier: `stub:${name}` },
  );

  const configMod = new vm.SyntheticModule(
    ['effectiveQuality'],
    function () {
      this.setExport('effectiveQuality', (settings) => {
        const tier = settings?.quality || 'high';
        if (tier === 'ultra') {
          return { pixelRatio: 2, msaa: 0, ao: false, bloom: false, shadowSize: 2048, particles: 1, paintAtlas: 1, reflectionScale: 0.5, reflectionInterval: 1, reflectionActors: true };
        }
        return { pixelRatio: 1.5, msaa: 0, ao: false, bloom: false, shadowSize: 1024, particles: 1, paintAtlas: 1, reflectionScale: 0.5, reflectionInterval: 1, reflectionActors: true };
      });
    },
    { context, identifier: 'src/config.js' },
  );

  const ctxMod = new vm.SyntheticModule(
    ['G'],
    function () { this.setExport('G', { mobile, env: null, rig: null, paint }); },
    { context, identifier: 'src/core/ctx.js' },
  );

  const deviceMod = new vm.SyntheticModule(
    ['deviceProfile'],
    function () { this.setExport('deviceProfile', () => mobile); },
    { context, identifier: 'src/core/device.js' },
  );

  const stubMap = new Map([
    ['three', threeMod],
    ['three/addons/postprocessing/EffectComposer.js', mockEffectComposerMod],
    ['three/addons/postprocessing/RenderPass.js', stubPass('RenderPass')],
    ['three/addons/postprocessing/UnrealBloomPass.js', stubPass('UnrealBloomPass')],
    ['three/addons/postprocessing/OutputPass.js', stubPass('OutputPass')],
    ['three/addons/postprocessing/ShaderPass.js', stubPass('ShaderPass')],
    ['three/addons/postprocessing/GTAOPass.js', stubPass('GTAOPass')],
    ['../config.js', configMod],
    ['./ctx.js', ctxMod],
    ['./device.js', deviceMod],
  ]);

  const moduleCache = new Map();
  const resolveLocal = (spec, fromFile) => {
    let target = spec.startsWith('three/addons/')
      ? path.join(UPSTREAM, 'vendor/three/jsm', spec.slice('three/addons/'.length))
      : path.resolve(path.dirname(fromFile), spec);
    if (!fs.existsSync(target)) {
      const relFromUpstream = path.relative(UPSTREAM, target);
      const fromRoot = path.join(ROOT, relFromUpstream);
      if (fs.existsSync(fromRoot)) target = fromRoot;
    }
    if (moduleCache.has(target)) return moduleCache.get(target);
    const code = fs.readFileSync(target, 'utf8');
    const mod = new vm.SourceTextModule(code, { context, identifier: target });
    moduleCache.set(target, mod);
    return mod;
  };

  const entryId = path.join(UPSTREAM, REL);
  const entry = new vm.SourceTextModule(composed, { context, identifier: entryId });
  await entry.link((spec, referencingModule) => {
    if (stubMap.has(spec)) return stubMap.get(spec);
    return resolveLocal(spec, referencingModule.identifier);
  });
  await entry.evaluate();
  return { Renderer: entry.namespace.Renderer, window: win, composed };
}

test('U9 createLazyComposerTarget.setPixelRatioAndSize coalesces ratio+size into one native.setSize, skips unchanged values, and throws after dispose', () => {
  const state = { created: 0, setSizeCalls: [], setPixelRatioCalls: 0, disposals: 0 };
  const proxy = createLazyComposerTarget((size) => {
    state.created++;
    const target = new THREE.WebGLRenderTarget(
      size.width * size.pixelRatio,
      size.height * size.pixelRatio,
      { type: THREE.HalfFloatType, samples: 0 },
    );
    const composer = new EffectComposer(makeNativeRenderer(size.pixelRatio), target);
    composer.setSize(size.width, size.height);
    composer.renderTarget1.addEventListener('dispose', () => state.disposals++);
    composer.renderTarget2.addEventListener('dispose', () => state.disposals++);

    const origSetSize = composer.setSize.bind(composer);
    composer.setSize = (w, h) => {
      state.setSizeCalls.push({ ratio: composer._pixelRatio, width: w, height: h });
      return origSetSize(w, h);
    };
    const origSetPixelRatio = composer.setPixelRatio.bind(composer);
    composer.setPixelRatio = (pr) => {
      state.setPixelRatioCalls++;
      return origSetPixelRatio(pr);
    };
    composer.render = () => 'ok';
    return composer;
  }, { width: 640, height: 360, pixelRatio: 1 });

  // Lazy before first render: updates cached state without materializing native composer.
  proxy.setPixelRatioAndSize(1.5, 800, 450);
  assert.equal(state.created, 0);
  assert.equal(proxy.render(), 'ok');
  assert.equal(state.created, 1);
  assert.equal(proxy.renderTarget1.width, 1200);
  assert.equal(proxy.renderTarget1.height, 675);
  assert.equal(state.setSizeCalls.length, 0);
  assert.equal(state.disposals, 0);

  // Simultaneous ratio + size change executes native.setSize exactly once.
  proxy.setPixelRatioAndSize(2, 1000, 500);
  assert.equal(state.setPixelRatioCalls, 0);
  assert.deepEqual(state.setSizeCalls, [{ ratio: 2, width: 1000, height: 500 }]);
  assert.equal(proxy.renderTarget1.width, 2000);
  assert.equal(proxy.renderTarget1.height, 1000);
  assert.equal(proxy.renderTarget2.width, 2000);
  assert.equal(proxy.renderTarget2.height, 1000);
  assert.equal(state.disposals, 2, 'each render target is resized/disposed once, not twice');

  // Calling again with identical values is a no-op.
  proxy.setPixelRatioAndSize(2, 1000, 500);
  assert.equal(state.setSizeCalls.length, 1);
  assert.equal(state.disposals, 2);

  // Calling after dispose throws.
  proxy.dispose();
  assert.throws(() => proxy.setPixelRatioAndSize(1, 640, 360), /composer has been disposed/);
});

test('U9 Renderer.resize() and applySettings() densityOnly perform a single native.setSize on simultaneous dpr+size or density changes', async () => {
  const win = { devicePixelRatio: 1, innerWidth: 800, innerHeight: 600, location: { reload() {} } };
  const { Renderer } = await loadComposedRenderer({ windowObj: win });

  const nativeSetSizeCalls = [];
  const nativeSetPixelRatioCalls = [];
  const lazy = createLazyComposerTarget((size) => {
    const native = {
      _pixelRatio: size.pixelRatio,
      passes: [],
      addPass(p) { this.passes.push(p); },
      setPixelRatio(pr) {
        nativeSetPixelRatioCalls.push(pr);
        this._pixelRatio = pr;
        this.setSize(size.width, size.height);
      },
      setSize(w, h) {
        nativeSetSizeCalls.push({ pr: this._pixelRatio, w, h });
      },
      render() {},
      dispose() {},
    };
    return native;
  }, { width: 800, height: 600, pixelRatio: 1 });
  lazy.render(); // materialize native

  let rendererPr = 1;
  const rendererInstance = Object.create(Renderer.prototype);
  rendererInstance.mobile = { touch: false, ios: false };
  rendererInstance.settings = { quality: 'high', shadows: true, bloom: false };
  rendererInstance.q = {
    pixelRatio: 1.5, msaa: 0, ao: false, bloom: false,
    shadowSize: 1024, particles: 1, paintAtlas: 1,
    reflectionScale: 0.5, reflectionInterval: 1, reflectionActors: true,
  };
  rendererInstance.dynScale = 1;
  rendererInstance._dpr = 1;
  rendererInstance._w = 800;
  rendererInstance._h = 600;
  rendererInstance._contextLost = false;
  rendererInstance.composer = lazy;
  rendererInstance.grade = { uniforms: { uAspect: { value: 800 / 600 } } };
  rendererInstance.fxaa = null;
  rendererInstance.camera = { aspect: 800 / 600, updateProjectionMatrix() {}, userData: {} };
  rendererInstance.renderer = {
    shadowMap: { enabled: true, needsUpdate: false },
    getPixelRatio: () => rendererPr,
    setPixelRatio: (v) => { rendererPr = v; },
    setSize() {},
  };

  // Simultaneous dpr + viewport change in resize(): single native.setSize call.
  win.devicePixelRatio = 2;
  win.innerWidth = 1024;
  win.innerHeight = 768;
  rendererInstance.resize();
  assert.equal(nativeSetPixelRatioCalls.length, 0);
  assert.deepEqual(nativeSetSizeCalls, [{ pr: 1.5, w: 1024, h: 768 }]);

  // Identical resize() is a no-op.
  rendererInstance.resize();
  assert.equal(nativeSetSizeCalls.length, 1);

  // applySettings() densityOnly branch (high -> ultra changes pixelRatio 1.5 -> 2): single native.setSize call.
  rendererInstance.applySettings({ quality: 'ultra', shadows: true, bloom: false });
  assert.equal(nativeSetPixelRatioCalls.length, 0);
  assert.deepEqual(nativeSetSizeCalls, [
    { pr: 1.5, w: 1024, h: 768 },
    { pr: 2, w: 1024, h: 768 },
  ]);

  // Identical applySettings() does not resize again.
  rendererInstance.applySettings({ quality: 'ultra', shadows: true, bloom: false });
  assert.equal(nativeSetSizeCalls.length, 2);
});

test('U9 Renderer.applySettings() shadowChanged calls compileAsync when scene & camera exist, skips when null, and swallows rejections', async () => {
  const win = { devicePixelRatio: 1, innerWidth: 800, innerHeight: 600, location: { reload() {} } };
  const target = { name: 'paint' }, canvas = null;
  const { Renderer } = await loadComposedRenderer({ windowObj: win, paint: { rt: target } });

  let unhandled = 0;
  const onUnhandled = () => { unhandled++; };
  process.on('unhandledRejection', onUnhandled);
  try {
    const compileCalls = [];
    const matA = { needsUpdate: false };
    const matB = { needsUpdate: false };
    const scene = {
      traverse(fn) {
        fn({ material: matA });
        fn({ material: [matB] });
      },
    };
    const camera = { isCamera: true };

    let nextCompileResult = Promise.resolve();
    const rendererInstance = Object.create(Renderer.prototype);
    rendererInstance.mobile = { touch: false, ios: false };
    rendererInstance.settings = { quality: 'high', shadows: true, bloom: false };
    rendererInstance.q = {
      pixelRatio: 1.5, msaa: 0, ao: false, bloom: false,
      shadowSize: 1024, particles: 1, paintAtlas: 1,
      reflectionScale: 0.5, reflectionInterval: 1, reflectionActors: true,
    };
    rendererInstance.renderer = {
      shadowMap: { enabled: true, needsUpdate: false },
      bound: canvas,
      getRenderTarget() { return this.bound; },
      setRenderTarget(t) { this.bound = t; },
      compileAsync(s, c) {
        compileCalls.push([s, c, this.bound]);
        return nextCompileResult;
      },
    };

    // 1. Before scene/camera attachment: skips compileAsync safely.
    rendererInstance.scene = null;
    rendererInstance.camera = null;
    rendererInstance.applySettings({ quality: 'high', shadows: false, bloom: false });
    assert.equal(rendererInstance.renderer.shadowMap.enabled, false);
    assert.equal(compileCalls.length, 0);

    // 2. With scene & camera: marks materials needsUpdate and calls compileAsync(scene, camera).
    rendererInstance.scene = scene;
    rendererInstance.camera = camera;
    rendererInstance.applySettings({ quality: 'high', shadows: true, bloom: false });
    assert.equal(rendererInstance.renderer.shadowMap.enabled, true);
    assert.equal(matA.needsUpdate, true);
    assert.equal(matB.needsUpdate, true);
    assert.equal(compileCalls.length, 1);
    assert.equal(compileCalls[0][0], scene);
    assert.equal(compileCalls[0][1], camera);
    assert.equal(compileCalls[0][2], target, 'compiled for an off-screen target, as the scene is drawn');
    assert.equal(rendererInstance.renderer.bound, canvas, 'the previous target is back before the programs link');

    // 3. Rejected compileAsync promise does not trigger unhandledRejection.
    nextCompileResult = Promise.reject(new Error('shader prewarm rejected'));
    rendererInstance.applySettings({ quality: 'high', shadows: false, bloom: false });
    assert.equal(compileCalls.length, 2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(unhandled, 0);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('U9 composer-target-adapter preserves exact round-trip revertComposerTarget(adaptComposerTarget(REL, raw)) === raw', () => {
  const raw = readUpstream(REL);
  const adapted = adaptComposerTarget(REL, raw, replaceOnce);
  assert.ok(adapted.includes('setPixelRatioAndSize(ratio, width, height)'));
  assert.equal(revertComposerTarget(adapted), raw);
});

test('PP-01: Renderer.setDynamicScale early-returns below 0.02 delta and coalesces ratio+size into a single native.setSize', async () => {
  const win = { devicePixelRatio: 2, innerWidth: 1133, innerHeight: 691, location: { reload() {} } };
  const { Renderer } = await loadComposedRenderer({ windowObj: win, mobile: { touch: true, ios: true } });

  const nativeSetSizeCalls = [];
  const rendererSetSizeCalls = [];
  const lazy = createLazyComposerTarget((size) => ({
    _pixelRatio: size.pixelRatio,
    passes: [],
    addPass(p) { this.passes.push(p); },
    setPixelRatio(pr) { this._pixelRatio = pr; this.setSize(size.width, size.height); },
    setSize(w, h) { nativeSetSizeCalls.push({ pr: this._pixelRatio, w, h }); },
    render() {},
    dispose() {},
  }), { width: 1133, height: 691, pixelRatio: 1.0 });
  lazy.render();

  let rendererPr = 1.0;
  const fxaaTexel = { x: 0, y: 0, set(x, y) { this.x = x; this.y = y; } };
  const owner = Object.create(Renderer.prototype);
  owner.mobile = { touch: true, ios: true };
  owner.settings = { quality: 'medium', shadows: false, bloom: false };
  owner.q = { pixelRatio: 1.0, msaa: 0, ao: false, bloom: false };
  owner.dynScale = 1.0;
  owner._dpr = 2;
  owner._w = 1133;
  owner._h = 691;
  owner.renderer = {
    getPixelRatio: () => rendererPr,
    setPixelRatio: (v) => { rendererPr = v; },
    setSize: (w, h) => rendererSetSizeCalls.push({ w, h }),
  };
  owner.composer = lazy;
  owner.fxaa = { uniforms: { uTexel: { value: fxaaTexel } } };
  owner.grade = { uniforms: { uAspect: { value: 1133 / 691 } } };
  owner.camera = { aspect: 1133 / 691, updateProjectionMatrix() {} };

  // Delta < 0.02 must early-return without touching composer or renderer.
  owner.setDynamicScale(0.985);
  assert.equal(owner.dynScale, 1.0);
  assert.equal(nativeSetSizeCalls.length, 0);

  // Real dynamic-scale drop (1.0 -> 0.6) calls native.setSize at most once.
  owner.setDynamicScale(0.6);
  assert.equal(owner.dynScale, 0.6);
  assert.equal(nativeSetSizeCalls.length, 1);
  assert.deepEqual(nativeSetSizeCalls[0], { pr: 0.6, w: 1133, h: 691 });
  // Unchanged logical viewport skips redundant renderer.setSize.
  assert.equal(rendererSetSizeCalls.length, 0);
  // FXAA uTexel matches integer-floored drawing buffer (679x414).
  assert.equal(fxaaTexel.x, 1 / 679);
  assert.equal(fxaaTexel.y, 1 / 414);
});
