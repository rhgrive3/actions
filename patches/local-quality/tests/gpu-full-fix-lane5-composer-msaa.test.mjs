import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { adaptSource } from '../../splatoon3/adapter.mjs';
import { adaptTouchLayout } from '../../touch-layout/adapter.mjs';
import { adaptReliability } from '../../reliability/adapter.mjs';
import { adaptQualitySource } from '../adapter.mjs';
import { createLazyComposerTarget } from '../composer-target-adapter.mjs';
import {
  configureComposerColorTargets,
  selectComposerTargetFormat,
} from '../composer-format-adapter.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const UPSTREAM = path.join(ROOT, 'inkwave-public');

async function loadThreePostStack() {
  const context = vm.createContext({ console, performance });
  const modules = new Map();
  const resolve = (spec, from) =>
    spec === 'three' ? path.join(UPSTREAM, 'vendor/three/build/three.module.js')
      : spec.startsWith('three/addons/')
        ? path.join(UPSTREAM, 'vendor/three/jsm', spec.slice(13))
        : path.resolve(path.dirname(from), spec);
  const load = (file) => {
    if (modules.has(file)) return modules.get(file);
    const rel = path.relative(UPSTREAM, file).split(path.sep).join('/');
    const source = adaptQualitySource(rel, fs.readFileSync(file, 'utf8'));
    const mod = new vm.SourceTextModule(source, { context, identifier: file });
    modules.set(file, mod);
    return mod;
  };
  const entry = new vm.SourceTextModule(`
    export * as THREE from 'three';
    export { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
    export { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
    export { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
    export { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
    export { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
  `, { context, identifier: path.join(ROOT, 'lane5-three-entry.mjs') });
  await entry.link((spec, from) => load(resolve(spec, from.identifier)));
  await entry.evaluate();
  return entry.namespace;
}

function createMsaaTrackingRenderer(THREE, pixelRatio = 1) {
  let currentTarget = null;
  let clearAlpha = 1;
  const clearColor = new THREE.Color(0, 0, 0);
  const dirtyMsaaTargets = new Set();
  const frameEvents = {
    msaaResolves: 0,
    targetWrites: [],
    postWriteSamples: [],
  };

  const textureOwner = new Map();
  const registerTarget = (target) => {
    if (target?.texture && !textureOwner.has(target.texture)) {
      textureOwner.set(target.texture, target);
    }
  };
  const checkTextureReads = (material) => {
    if (!material?.uniforms) return;
    for (const uniform of Object.values(material.uniforms)) {
      const tex = uniform?.value;
      if (tex && textureOwner.has(tex)) {
        const owner = textureOwner.get(tex);
        assert.notEqual(owner, currentTarget, 'no pass samples its active draw attachment');
        if (dirtyMsaaTargets.has(owner)) {
          dirtyMsaaTargets.delete(owner);
          frameEvents.msaaResolves++;
        }
      }
    }
    if (material.map && textureOwner.has(material.map)) {
      const owner = textureOwner.get(material.map);
      if (dirtyMsaaTargets.has(owner)) {
        dirtyMsaaTargets.delete(owner);
        frameEvents.msaaResolves++;
      }
    }
  };

  const renderer = {
    outputColorSpace: THREE.SRGBColorSpace,
    toneMapping: THREE.NeutralToneMapping,
    toneMappingExposure: 1.0,
    autoClear: true,
    autoClearColor: true,
    autoClearDepth: true,
    autoClearStencil: true,
    state: { buffers: { stencil: { setTest() {}, setFunc() {} } } },
    getPixelRatio: () => pixelRatio,
    getSize: (target) => target.set(1, 1),
    getRenderTarget: () => currentTarget,
    setRenderTarget(target) {
      if (target) registerTarget(target);
      currentTarget = target;
    },
    getClearColor: (target) => target.copy(clearColor),
    getClearAlpha: () => clearAlpha,
    setClearColor(color, alpha = 1) {
      clearColor.copy(color);
      clearAlpha = alpha;
    },
    clear() {},
    render(obj) {
      const material = obj?.material || obj?.children?.[0]?.material;
      if (material) checkTextureReads(material);
      if (currentTarget) {
        registerTarget(currentTarget);
        frameEvents.targetWrites.push(currentTarget);
        if (currentTarget.samples > 0) {
          dirtyMsaaTargets.add(currentTarget);
        }
      }
    },
    resetFrameEvents() {
      dirtyMsaaTargets.clear();
      frameEvents.msaaResolves = 0;
      frameEvents.targetWrites.length = 0;
      frameEvents.postWriteSamples.length = 0;
    },
    events: frameEvents,
  };

  return renderer;
}

function buildDesktopPipeline(ns, { samples, width = 640, height = 360, pixelRatio = 1 }) {
  const renderer = createMsaaTrackingRenderer(ns.THREE, pixelRatio);
  const rt = new ns.THREE.WebGLRenderTarget(width * pixelRatio, height * pixelRatio, {
    format: ns.THREE.RGBAFormat,
    type: ns.THREE.HalfFloatType,
    samples,
  });
  const composer = new ns.EffectComposer(renderer, rt);
  configureComposerColorTargets(ns.THREE, composer, { packed: false, canPack: false, nativeInkStencil: false });
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);

  const renderPass = new ns.RenderPass(new ns.THREE.Scene(), new ns.THREE.Camera());
  renderPass.render = function (r, _write, read) {
    r.setRenderTarget(read);
    r.render({});
  };

  const bloomPass = new ns.UnrealBloomPass(new ns.THREE.Vector2(width, height), 0.28, 0.45, 2.4);
  const noopShader = {
    uniforms: { tDiffuse: { value: null } },
    vertexShader: 'void main(){}',
    fragmentShader: 'void main(){}',
  };
  const gradePass = new ns.ShaderPass(noopShader);
  const screenFxPass = new ns.ShaderPass(noopShader);
  const outputPass = new ns.OutputPass();

  // Wrap post-pass render calls only to record writeBuffer samples when offscreen
  const wrapPostRecord = (pass) => {
    const orig = pass.render;
    pass.render = function (r, write, read, dt, mask) {
      const res = orig.call(this, r, write, read, dt, mask);
      if (!this.renderToScreen && write) {
        renderer.events.postWriteSamples.push(write.samples);
      }
      return res;
    };
  };
  wrapPostRecord(bloomPass);
  wrapPostRecord(gradePass);
  wrapPostRecord(screenFxPass);
  wrapPostRecord(outputPass);

  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(gradePass);
  composer.addPass(screenFxPass);
  composer.addPass(outputPass);

  return { renderer, composer, renderPass, bloomPass, gradePass, screenFxPass, outputPass };
}

test('bloom reuses the extraction after horizontal blur without feedback or duplicate disposal', async () => {
  const ns = await loadThreePostStack();
  for (const samples of [0, 4]) {
    const { composer, bloomPass: bloom, renderer } = buildDesktopPipeline(ns, { samples });
    assert.equal(bloom.renderTargetBright, bloom.renderTargetsVertical[0]);
    assert.equal(new Set([bloom.renderTargetBright, ...bloom.renderTargetsHorizontal, ...bloom.renderTargetsVertical]).size, 10);
    composer.setSize(841, 497);
    assert.deepEqual([bloom.renderTargetBright.width, bloom.renderTargetBright.height], [421, 249]);
    composer.render(1 / 60);
    const writes = renderer.events.targetWrites;
    assert.equal(writes[1], bloom.renderTargetBright);
    assert.equal(writes[2], bloom.renderTargetsHorizontal[0]);
    assert.equal(writes[3], bloom.renderTargetsVertical[0]);
    let textureReleases = 0, shaderReleases = 0;
    bloom.renderTargetBright.addEventListener('dispose', () => textureReleases++);
    bloom.materialHighPassFilter.addEventListener('dispose', () => shaderReleases++);
    bloom.dispose();
    assert.deepEqual([textureReleases, shaderReleases], [1, 1]);
    composer.dispose();
  }
});

test('Bloom keeps Gaussian energy and weighted offsets across all five mips', async () => {
  const { THREE, UnrealBloomPass } = await loadThreePostStack();
  const bloom = new UnrealBloomPass(new THREE.Vector2(641, 361), 0.4, 0.55, 1.7);
  try {
    assert.equal(bloom.separableBlurMaterials.length, 5);
    function checkSizes(width, height) {
      for (const [i, material] of bloom.separableBlurMaterials.entries()) {
        width = Math.round(width / 2);
        height = Math.round(height / 2);
        for (const target of [bloom.renderTargetsHorizontal[i], bloom.renderTargetsVertical[i]]) {
          assert.deepEqual([target.width, target.height], [width, height]);
        }
        const { x, y } = material.uniforms.invSize.value;
        assert.deepEqual([x, y], [1 / width, 1 / height]);
      }
    }
    checkSizes(641, 361);
    bloom.setSize(913, 419);
    checkSizes(913, 419);
    for (const [mip, material] of bloom.separableBlurMaterials.entries()) {
      const radius = [6, 10, 14, 18, 22][mip];
      const sigma = radius / 3;
      const offsets = material.uniforms.gaussianOffsets.value;
      const weights = material.uniforms.gaussianWeights.value;
      assert.equal(2 * material.defines.KERNEL_PAIRS, [6, 6, 8, 8, 10][mip]);
      assert.equal(weights.length, material.defines.KERNEL_PAIRS);
      assert.equal(offsets.length, weights.length);
      assert.doesNotMatch(material.fragmentShader, /centerWeight/);
      assert.equal((material.fragmentShader.match(/texture2D\(/g) || []).length, 2);
      let energy = 0, moment = 0;
      for (let i = 1 - radius; i < radius; i++) {
        const weight = 0.39894 / sigma * Math.exp(-0.5 * (i / sigma) ** 2);
        energy += weight;
        moment += Math.abs(i) * weight;
      }
      assert.ok(weights.every(w => w > 0));
      assert.ok(offsets.every((x, i) => x > (offsets[i - 1] ?? 0) && x <= radius - 1));
      assert.ok(Math.abs(2 * weights.reduce((s, w) => s + w, 0) - energy) < 1e-12);
      assert.ok(Math.abs(2 * weights.reduce((s, w, i) => s + w * offsets[i], 0) - moment) < 1e-12);
      if (mip === 0) {
        // At the finest resolution each bilinear pair represents exactly two adjacent taps.
        for (let i = 0; i < radius; i++) {
          const actual = weights.reduce((s, w, j) => s + w * Math.max(0, 1 - Math.abs(offsets[j] - i)), 0);
          const expected = 0.39894 / sigma * Math.exp(-0.5 * (i / sigma) ** 2);
          assert.ok(Math.abs(actual * (i === 0 ? 2 : 1) - expected) < 1e-12);
        }
      }
    }
  } finally {
    bloom.dispose();
  }
});

test('Lane 5: Desktop MSAA 2x/4x performs <= 1 MSAA resolve per frame across all Bloom/ScreenFX combinations', async () => {
  const ns = await loadThreePostStack();

  for (const samples of [2, 4]) {
    const { renderer, composer, bloomPass, screenFxPass } = buildDesktopPipeline(ns, { samples });

    for (const bloomEnabled of [false, true]) {
      for (const screenFxEnabled of [false, true]) {
        bloomPass.enabled = bloomEnabled;
        screenFxPass.enabled = screenFxEnabled;

        for (let frame = 0; frame < 3; frame++) {
          renderer.resetFrameEvents();
          composer.render(1 / 60);

          assert.ok(
            renderer.events.msaaResolves <= 1,
            `samples=${samples} bloom=${bloomEnabled} screenFx=${screenFxEnabled} frame=${frame}: expected <= 1 MSAA resolve, got ${renderer.events.msaaResolves}`,
          );
          assert.equal(
            renderer.events.msaaResolves,
            1,
            `samples=${samples} bloom=${bloomEnabled} screenFx=${screenFxEnabled} frame=${frame}: expected exactly 1 scene MSAA resolve`,
          );
          assert.ok(
            renderer.events.postWriteSamples.every((s) => s === 0),
            `samples=${samples} bloom=${bloomEnabled} screenFx=${screenFxEnabled}: every post-pass output must have samples === 0, got ${JSON.stringify(renderer.events.postWriteSamples)}`,
          );
          // Only RenderPass (the first write) should ever write to an MSAA target
          const msaaWrites = renderer.events.targetWrites.filter((t) => t.samples > 0);
          assert.equal(msaaWrites.length, 1, 'only RenderPass writes to the MSAA scene target');
          assert.equal(msaaWrites[0], composer.renderTarget2);
        }
      }
    }

    composer.dispose();
  }
});

test('Lane 5: installNonMsaaBloomComposite uses NoBlending into non-MSAA writeBuffer and falls back when samples === 0 or renderToScreen', async () => {
  const ns = await loadThreePostStack();
  const { renderer, composer, bloomPass, gradePass, screenFxPass, outputPass } = buildDesktopPipeline(ns, { samples: 4 });

  bloomPass.enabled = true;
  screenFxPass.enabled = true;

  assert.ok(bloomPass._nonMsaaBloomCompositeInstalled);
  const mat = bloomPass._nonMsaaBloomCompositeMaterial;
  assert.ok(mat, 'non-MSAA bloom composite material is attached');
  assert.equal(mat.blending, ns.THREE.NoBlending);
  assert.equal(mat.depthTest, false);
  assert.equal(mat.depthWrite, false);
  assert.equal(mat.transparent, false);
  assert.ok(mat.fragmentShader.includes('texture2D( tBase, vUv ) + opacity * texture2D( tDiffuse, vUv )'));

  renderer.resetFrameEvents();
  composer.render(1 / 60);
  assert.equal(bloomPass.needsSwap, true, 'non-MSAA bloom composite swaps buffers after writing to writeBuffer');
  assert.equal(renderer.events.msaaResolves, 1);

  // When renderToScreen is true (bloom is last enabled pass), fall back to native render with needsSwap = false
  gradePass.enabled = false;
  screenFxPass.enabled = false;
  outputPass.enabled = false;
  renderer.resetFrameEvents();
  composer.render(1 / 60);
  assert.equal(bloomPass.needsSwap, false);

  composer.dispose();
});

test('Lane 5: lazy postTarget2 survives resize, setPixelRatio, reset, dispose, and hidden release', async () => {
  const ns = await loadThreePostStack();
  const listeners = new Map();
  const doc = {
    visibilityState: 'visible',
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    emit(type) {
      for (const fn of listeners.get(type) || []) fn();
    },
  };

  let createdComposers = [];
  let postTarget2Disposals = 0;
  let renderPass, bloomPass, gradePass, screenFxPass, outputPass;
  let mockPr = 1, mockW = 640, mockH = 360;
  const renderer = createMsaaTrackingRenderer(ns.THREE, 1);
  renderer.getPixelRatio = () => mockPr;
  renderer.getSize = (target) => target.set(mockW, mockH);

  const proxy = createLazyComposerTarget((state) => {
    const rt = new ns.THREE.WebGLRenderTarget(
      state.width * state.pixelRatio,
      state.height * state.pixelRatio,
      { format: ns.THREE.RGBAFormat, type: ns.THREE.HalfFloatType, samples: 4 },
    );
    const comp = new ns.EffectComposer(renderer, rt);
    configureComposerColorTargets(ns.THREE, comp, { packed: false, canPack: false, nativeInkStencil: false });
    const origSwap = comp.swapBuffers;
    comp.swapBuffers = function (...args) {
      const hadPost2 = !!comp._trackedPost2;
      const res = origSwap.apply(this, args);
      if (!hadPost2 && this.writeBuffer && this.writeBuffer !== this.renderTarget1 && this.writeBuffer !== this.renderTarget2) {
        comp._trackedPost2 = this.writeBuffer;
        this.writeBuffer.addEventListener('dispose', () => { postTarget2Disposals++; });
      }
      return res;
    };
    comp.setSize(state.width, state.height);
    createdComposers.push(comp);
    return comp;
  }, { width: 640, height: 360, pixelRatio: 1, ownerDocument: doc });

  renderPass = new ns.RenderPass(new ns.THREE.Scene(), new ns.THREE.Camera());
  renderPass.render = (r, _w, read) => { r.setRenderTarget(read); r.render({}); };
  bloomPass = new ns.UnrealBloomPass(new ns.THREE.Vector2(640, 360), 0.28, 0.45, 2.4);
  const noopShader = { uniforms: { tDiffuse: { value: null } }, vertexShader: 'void main(){}', fragmentShader: 'void main(){}' };
  gradePass = new ns.ShaderPass(noopShader);
  screenFxPass = new ns.ShaderPass(noopShader);
  outputPass = new ns.OutputPass();

  proxy.addPass(renderPass);
  proxy.addPass(bloomPass);
  proxy.addPass(gradePass);
  proxy.addPass(screenFxPass);
  proxy.addPass(outputPass);

  // First render creates native composer and lazily creates postTarget2 on first swap
  renderer.resetFrameEvents();
  proxy.render(1 / 60);
  const comp1 = createdComposers[0];
  assert.ok(comp1._trackedPost2, 'postTarget2 is lazily created during MSAA post chain');
  assert.equal(comp1._trackedPost2.samples, 0);
  assert.equal(comp1._trackedPost2.texture.format, ns.THREE.RGBAFormat);
  assert.equal(comp1._trackedPost2.texture.type, ns.THREE.HalfFloatType);
  assert.equal(comp1._trackedPost2.depthBuffer, false);
  assert.equal(comp1._trackedPost2.stencilBuffer, false);
  assert.equal(renderer.events.msaaResolves, 1);

  // Resize & setPixelRatio resize postTarget2 alongside renderTarget1
  mockW = 800; mockH = 450;
  proxy.setSize(800, 450);
  assert.equal(comp1._trackedPost2.width, 800);
  assert.equal(comp1._trackedPost2.height, 450);
  assert.equal(postTarget2Disposals, 1, 'setSize disposes old postTarget2 storage');

  mockPr = 1.5;
  proxy.setPixelRatio(1.5);
  assert.equal(comp1._trackedPost2.width, 1200);
  assert.equal(comp1._trackedPost2.height, 675);
  assert.equal(postTarget2Disposals, 2, 'setPixelRatio disposes old postTarget2 storage');

  // reset() disposes postTarget2 and preserves renderTarget1/renderTarget2 roles
  comp1.reset();
  assert.equal(postTarget2Disposals, 3, 'reset disposes postTarget2');
  assert.equal(comp1.renderTarget1.samples, 0);
  assert.equal(comp1.renderTarget2.samples, 4);
  comp1._trackedPost2 = null;

  renderer.resetFrameEvents();
  proxy.render(1 / 60);
  assert.ok(comp1._trackedPost2, 'postTarget2 is recreated after reset');
  assert.equal(comp1._trackedPost2.width, 1200);
  assert.equal(comp1._trackedPost2.height, 675);
  assert.equal(renderer.events.msaaResolves, 1);

  // Visibility hidden releases native composer and disposes postTarget2
  doc.visibilityState = 'hidden';
  doc.emit('visibilitychange');
  assert.equal(postTarget2Disposals, 4, 'hidden release disposes postTarget2');

  // Visible again recreates composer cleanly with <= 1 MSAA resolve
  doc.visibilityState = 'visible';
  doc.emit('visibilitychange');
  renderer.resetFrameEvents();
  proxy.render(1 / 60);
  assert.equal(createdComposers.length, 2);
  assert.equal(renderer.events.msaaResolves, 1);

  // Final dispose releases postTarget2 once
  proxy.dispose();
  proxy.dispose();
  assert.equal(postTarget2Disposals, 5, 'final dispose releases postTarget2 once');
});

test('Lane 5: mobile R11F_G11F_B10F (samples === 0) compatibility is preserved', async () => {
  const ns = await loadThreePostStack();
  const renderer = createMsaaTrackingRenderer(ns.THREE, 1);
  const gl = {
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    checkFramebufferStatus: () => 0x8cd5,
  };
  const probeRenderer = {
    capabilities: { isWebGL2: true },
    extensions: { has: (name) => name === 'EXT_color_buffer_float' },
    getContext: () => gl,
    getRenderTarget: () => null,
    initRenderTarget() {},
    setRenderTarget() {},
  };

  const selection = selectComposerTargetFormat(ns.THREE, probeRenderer, {
    touch: true,
    quality: { ao: false, bloom: false },
    samples: 0,
  });
  assert.equal(selection.packed, true);
  assert.equal(selection.options.type, ns.THREE.UnsignedInt101111Type);

  const rt = new ns.THREE.WebGLRenderTarget(320, 180, selection.options);
  const composer = new ns.EffectComposer(renderer, rt);
  configureComposerColorTargets(ns.THREE, composer, selection);

  const renderPass = new ns.RenderPass(new ns.THREE.Scene(), new ns.THREE.Camera());
  renderPass.render = (r, _w, read) => { r.setRenderTarget(read); r.render({}); };
  const noopShader = { uniforms: { tDiffuse: { value: null } }, vertexShader: 'void main(){}', fragmentShader: 'void main(){}' };
  const gradePass = new ns.ShaderPass(noopShader);
  const screenFxPass = new ns.ShaderPass(noopShader);
  const outputPass = new ns.OutputPass();

  composer.addPass(renderPass);
  composer.addPass(gradePass);
  composer.addPass(screenFxPass);
  composer.addPass(outputPass);

  renderer.resetFrameEvents();
  composer.render(1 / 60);

  assert.equal(renderer.events.msaaResolves, 0);
  assert.equal(composer.renderTarget1.samples, 0);
  assert.equal(composer.renderTarget1.texture.format, ns.THREE.RGBFormat);
  assert.equal(composer.renderTarget1.texture.type, ns.THREE.UnsignedInt101111Type);
  assert.equal(composer.renderTarget2.samples, 0);
  assert.equal(composer.renderTarget2.texture.format, ns.THREE.RGBAFormat);
  assert.equal(composer.renderTarget2.texture.type, ns.THREE.HalfFloatType);

  // ScreenFX wrote back to renderTarget2 (no postTarget2 allocated on mobile samples === 0)
  assert.ok(renderer.events.targetWrites.includes(composer.renderTarget1));
  assert.ok(renderer.events.targetWrites.includes(composer.renderTarget2));
  assert.equal(renderer.events.targetWrites.every((t) => t === composer.renderTarget1 || t === composer.renderTarget2), true);

  composer.dispose();
});

test('Lane 5: full production composition includes non-exported installNonMsaaBloomComposite and parses cleanly', () => {
  const rel = 'src/core/renderer.js';
  const raw = fs.readFileSync(path.join(UPSTREAM, rel), 'utf8');
  const composed = adaptQualitySource(rel, adaptReliability(rel, adaptTouchLayout(rel, adaptSource(rel, raw))));

  assert.ok(composed.includes('function installNonMsaaBloomComposite('));
  assert.ok(!composed.includes('export function installNonMsaaBloomComposite'));
  assert.doesNotThrow(() => new vm.SourceTextModule(composed, { identifier: rel }));
});
