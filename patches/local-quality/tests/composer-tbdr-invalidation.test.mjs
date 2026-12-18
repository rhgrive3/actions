import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { createLazyComposerTarget, adaptComposerTarget, revertComposerTarget } from '../composer-target-adapter.mjs';
import { selectComposerTargetFormat } from '../composer-format-adapter.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const UPSTREAM = path.join(ROOT, 'inkwave-public');
const THREE_URL = pathToFileURL(path.join(UPSTREAM, 'vendor/three/build/three.module.js')).href;

let cachedFusionMod = null;
async function loadGradeOutputFusion() {
  if (cachedFusionMod) return cachedFusionMod;
  const fullPath = path.join(ROOT, 'patches/local-quality/grade-output-fusion.mjs');
  const raw = fs.readFileSync(fullPath, 'utf8');
  const rewritten = raw.replace(
    "import * as THREE from 'three';",
    `import * as THREE from ${JSON.stringify(THREE_URL)};`,
  );
  const dataUrl = `data:text/javascript;base64,${Buffer.from(rewritten, 'utf8').toString('base64')}`;
  cachedFusionMod = await import(dataUrl);
  return cachedFusionMod;
}

function makeGradePass() {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null },
      uSat: { value: 1.08 },
      uVib: { value: 0.12 },
      uContrast: { value: 1.07 },
      uShadowTint: { value: new THREE.Vector3(0.975, 0.99, 1.035) },
      uHighTint: { value: new THREE.Vector3(1.025, 1.0, 0.972) },
      uLift: { value: 0.0 },
      uExposure: { value: 1.0 },
      uVignette: { value: 0.22 },
      uHurt: { value: 0.0 },
      uFlash: { value: 0.0 },
      uAspect: { value: 1.5 },
    },
    vertexShader: 'void main() { gl_Position = vec4(position, 1.0); }',
    fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main() { vec4 c = texture2D(tDiffuse, vUv); gl_FragColor = c; }',
  });
  return {
    enabled: true,
    material: mat,
    uniforms: mat.uniforms,
    _fsQuad: { material: mat },
  };
}

function makeMockRenderer({ currentRT = null, propsMap = new WeakMap(), gl = null } = {}) {
  let boundRT = currentRT;
  return {
    outputColorSpace: THREE.SRGBColorSpace,
    toneMapping: THREE.NeutralToneMapping,
    toneMappingExposure: 1.0,
    properties: {
      get(rt) { return propsMap.get(rt) || {}; },
    },
    getRenderTarget() { return boundRT; },
    setRenderTarget(rt) { boundRT = rt; },
    getContext() { return gl; },
  };
}

test('U9 depth invalidation: calls invalidateFramebuffer with DEPTH/DEPTH_STENCIL without gl.getParameter, respects all guards, is idempotent, and unwraps on dispose', async () => {
  const { setupGradeOutputFusion, disposeGradeOutputFusion } = await loadGradeOutputFusion();

  let getParameterCalls = 0;
  const invalidateCalls = [];
  let contextLost = false;
  const gl = {
    FRAMEBUFFER: 0x8d40,
    DEPTH_ATTACHMENT: 0x8d00,
    DEPTH_STENCIL_ATTACHMENT: 0x821a,
    getParameter() {
      getParameterCalls++;
      return null;
    },
    invalidateFramebuffer(target, attachments) {
      invalidateCalls.push({ target, attachments: [...attachments] });
    },
    isContextLost() {
      return contextLost;
    },
  };

  const readBuffer = { depthBuffer: true, stencilBuffer: false, samples: 0, texture: {} };
  const propsMap = new WeakMap();
  propsMap.set(readBuffer, { __webglFramebuffer: { id: 1 } });

  const renderer = makeMockRenderer({ currentRT: readBuffer, propsMap, gl });
  let origRenderCalls = 0;
  const origRender = function (r, wb, rb) {
    origRenderCalls++;
    return 'rendered';
  };
  const renderPass = { renderToScreen: false, render: origRender };
  const owner = {
    renderer,
    renderPass,
    grade: makeGradePass(),
    outputPass: { enabled: true },
    gtao: null,
    composer: {},
  };

  assert.equal(setupGradeOutputFusion(owner), true);
  assert.notEqual(renderPass.render, origRender);
  assert.equal(renderPass._iwOrigRender, origRender);

  // Idempotent second setup does not double-wrap.
  assert.equal(setupGradeOutputFusion(owner), true);
  assert.equal(renderPass._iwOrigRender, origRender);

  // 1. Standard depth-only buffer -> DEPTH_ATTACHMENT, zero gl.getParameter calls.
  const ret = renderPass.render(renderer, null, readBuffer, 0.016, false);
  assert.equal(ret, 'rendered');
  assert.equal(origRenderCalls, 1);
  assert.equal(getParameterCalls, 0);
  assert.deepEqual(invalidateCalls, [{ target: gl.FRAMEBUFFER, attachments: [gl.DEPTH_ATTACHMENT] }]);

  // 2. Depth+stencil buffer -> DEPTH_STENCIL_ATTACHMENT.
  readBuffer.stencilBuffer = true;
  renderPass.render(renderer, null, readBuffer, 0.016, false);
  assert.equal(invalidateCalls.length, 2);
  assert.deepEqual(invalidateCalls[1], { target: gl.FRAMEBUFFER, attachments: [gl.DEPTH_STENCIL_ATTACHMENT] });
  readBuffer.stencilBuffer = false;

  // 3. Guard checks: none of these should call invalidateFramebuffer.
  const beforeGuards = invalidateCalls.length;

  renderPass.renderToScreen = true;
  renderPass.render(renderer, null, readBuffer, 0.016, false);
  renderPass.renderToScreen = false;

  owner.gtao = { enabled: true };
  renderPass.render(renderer, null, readBuffer, 0.016, false);
  owner.gtao = { enabled: false };

  readBuffer.depthBuffer = false;
  renderPass.render(renderer, null, readBuffer, 0.016, false);
  readBuffer.depthBuffer = true;

  readBuffer.samples = 4;
  renderPass.render(renderer, null, readBuffer, 0.016, false);
  readBuffer.samples = 0;

  renderer.setRenderTarget({ other: true });
  renderPass.render(renderer, null, readBuffer, 0.016, false);
  renderer.setRenderTarget(readBuffer);

  propsMap.set(readBuffer, { __webglFramebuffer: null });
  renderPass.render(renderer, null, readBuffer, 0.016, false);
  propsMap.set(readBuffer, { __webglFramebuffer: { id: 1 } });

  contextLost = true;
  renderPass.render(renderer, null, readBuffer, 0.016, false);
  contextLost = false;

  const savedInv = gl.invalidateFramebuffer;
  gl.invalidateFramebuffer = undefined;
  renderPass.render(renderer, null, readBuffer, 0.016, false);
  gl.invalidateFramebuffer = savedInv;

  assert.equal(invalidateCalls.length, beforeGuards);
  assert.equal(getParameterCalls, 0);

  // 4. Dispose unwraps renderPass.render and clears _onNativeCreated.
  disposeGradeOutputFusion(owner);
  assert.equal(renderPass.render, origRender);
  assert.equal('_iwOrigRender' in renderPass, false);
  assert.equal(owner.composer._onNativeCreated, null);

  renderPass.render(renderer, null, readBuffer, 0.016, false);
  assert.equal(invalidateCalls.length, beforeGuards);
});

test('U9 LazyComposer rt1 churn elimination: sets RGBA8 before Frame 1 draw and after releaseInactiveTargets recreation', async () => {
  const { setupGradeOutputFusion, syncGradeOutputFusion, disposeGradeOutputFusion } = await loadGradeOutputFusion();

  let nativeCreations = 0;
  const frameDrawTypes = [];
  const rt1DisposeCounts = [];

  const lazyComposer = createLazyComposerTarget(() => {
    nativeCreations++;
    const rt1 = {
      depthBuffer: false,
      disposes: 0,
      texture: { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type },
      dispose() { this.disposes++; },
    };
    rt1DisposeCounts.push(rt1);
    const rt2 = {
      depthBuffer: true,
      texture: { format: THREE.RGBAFormat, type: THREE.HalfFloatType },
      dispose() {},
    };
    return {
      renderTarget1: rt1,
      renderTarget2: rt2,
      readBuffer: rt2,
      writeBuffer: rt1,
      passes: [],
      addPass(p) { this.passes.push(p); },
      setPixelRatio() {},
      setSize() {},
      render() {
        // Record rt1 format/type at the exact moment native.render() executes.
        frameDrawTypes.push({ format: this.renderTarget1.texture.format, type: this.renderTarget1.texture.type });
      },
      dispose() {},
    };
  }, { width: 800, height: 600, pixelRatio: 1 });

  const owner = {
    renderer: makeMockRenderer(),
    composer: lazyComposer,
    mobile: { touch: true },
    bloom: null,
    gtao: null,
    fxaa: { enabled: true, material: {} },
    grade: makeGradePass(),
    outputPass: { enabled: true },
    renderPass: { renderToScreen: false, render() {} },
    extraPass: null,
  };

  assert.equal(setupGradeOutputFusion(owner), true);
  // Native composer is still lazy (not yet created), but desire is recorded.
  assert.equal(nativeCreations, 0);
  assert.equal(owner._composerWantPostTargetSrgb8, true);
  assert.equal(typeof lazyComposer._onNativeCreated, 'function');

  // Frame 1: ensureNative() fires _onNativeCreated BEFORE native.render().
  lazyComposer.render();
  assert.equal(nativeCreations, 1);
  assert.deepEqual(frameDrawTypes[0], { format: THREE.RGBAFormat, type: THREE.UnsignedByteType });
  const disposesAfterFrame1 = rt1DisposeCounts[0].disposes;

  // Frame 2: syncGradeOutputFusion + render causes zero additional rt1 dispose churn.
  syncGradeOutputFusion(owner);
  lazyComposer.render();
  assert.equal(rt1DisposeCounts[0].disposes, disposesAfterFrame1);
  assert.deepEqual(frameDrawTypes[1], { format: THREE.RGBAFormat, type: THREE.UnsignedByteType });

  // Hidden/transition release followed by recreation: even though owner._composerPostTargetSrgb8
  // is already true, the newly created rt1 is synced to RGBA8 before draw.
  assert.equal(owner._composerPostTargetSrgb8, true);
  lazyComposer.releaseInactiveTargets();
  assert.equal(lazyComposer.renderTarget1, null);

  lazyComposer.render();
  assert.equal(nativeCreations, 2);
  assert.deepEqual(frameDrawTypes[2], { format: THREE.RGBAFormat, type: THREE.UnsignedByteType });

  disposeGradeOutputFusion(owner);
  assert.equal(lazyComposer._onNativeCreated, null);
  lazyComposer.dispose();
});

test('U9 selectComposerTargetFormat._probeCache: caches 1x1 FBO probe per gl context, invalidates on webglcontextlost, and is mock-safe', () => {
  let probeStatusCalls = 0;
  let fboComplete = true;
  let contextLost = false;
  const listeners = new Map();

  const canvas = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };
  const gl = {
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    canvas,
    isContextLost() { return contextLost; },
    checkFramebufferStatus() {
      probeStatusCalls++;
      return fboComplete ? 0x8cd5 : 0x8cd6;
    },
  };
  const renderer = {
    capabilities: { isWebGL2: true },
    extensions: { has(ext) { return ext === 'EXT_color_buffer_float'; } },
    getContext() { return gl; },
    getRenderTarget() { return null; },
    initRenderTarget() {},
    setRenderTarget() {},
  };
  const opts = { touch: true, quality: { ao: false, bloom: false }, samples: 0, grade: { uLift: 0, uExposure: 1 } };

  // First call probes and caches.
  const first = selectComposerTargetFormat(THREE, renderer, opts);
  assert.equal(first.packed, true);
  assert.equal(probeStatusCalls, 1);
  assert.ok(selectComposerTargetFormat._probeCache instanceof WeakMap);
  assert.equal(selectComposerTargetFormat._probeCache.get(gl), true);

  // Second call reuses cache without calling checkFramebufferStatus again.
  const second = selectComposerTargetFormat(THREE, renderer, opts);
  assert.equal(second.packed, true);
  assert.equal(probeStatusCalls, 1);

  // Dynamic grade / screenFx checks still evaluate on cached probe.
  const negGrade = selectComposerTargetFormat(THREE, renderer, { ...opts, grade: { uLift: -0.1 } });
  assert.equal(negGrade.packed, false);
  assert.equal(negGrade.canPack, true);
  assert.equal(negGrade.reason, 'grade-can-output-negative-rgb');
  assert.equal(probeStatusCalls, 1);

  // Context loss clears the cache entry so the next call re-probes.
  for (const fn of listeners.get('webglcontextlost') || []) fn();
  assert.equal(selectComposerTargetFormat._probeCache.has(gl), false);
  fboComplete = false;
  const afterLoss = selectComposerTargetFormat(THREE, renderer, opts);
  assert.equal(afterLoss.packed, false);
  assert.equal(afterLoss.reason, 'packed-framebuffer-incomplete');
  assert.equal(probeStatusCalls, 2);

  // Mock without canvas / domElement does not throw.
  let bareProbes = 0;
  const bareGl = {
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    checkFramebufferStatus() { bareProbes++; return 0x8cd5; },
  };
  const bareRenderer = {
    capabilities: { isWebGL2: true },
    extensions: { has() { return true; } },
    getContext() { return bareGl; },
    getRenderTarget() { return null; },
    initRenderTarget() {},
    setRenderTarget() {},
  };
  assert.equal(selectComposerTargetFormat(THREE, bareRenderer, opts).packed, true);
  assert.equal(selectComposerTargetFormat(THREE, bareRenderer, opts).packed, true);
  assert.equal(bareProbes, 1);

  // Lost context during probe does not poison cache.
  let lostProbes = 0;
  let lostFlag = true;
  const lostGl = {
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    isContextLost() { return lostFlag; },
    checkFramebufferStatus() { lostProbes++; return lostFlag ? 0 : 0x8cd5; },
  };
  const lostRenderer = { ...bareRenderer, getContext() { return lostGl; } };
  assert.equal(selectComposerTargetFormat(THREE, lostRenderer, opts).packed, false);
  assert.equal(selectComposerTargetFormat._probeCache.has(lostGl), false);
  lostFlag = false;
  assert.equal(selectComposerTargetFormat(THREE, lostRenderer, opts).packed, true);
  assert.equal(lostProbes, 2);
});

test('U9 resource-adapter wires prepareReflection after _syncGradeOutputFusion and before composer.render, and revertComposerTarget round-trips', () => {
  const rawRenderer = fs.readFileSync(path.join(UPSTREAM, 'src/core/renderer.js'), 'utf8');
  const adapted = adaptBuildSource('src/core/renderer.js', rawRenderer);

  const syncIdx = adapted.indexOf('this._syncGradeOutputFusion?.();');
  const reflIdx = adapted.indexOf('G.env?.prepareReflection?.(this.renderer, this.scene, this.camera);');
  const renderIdx = adapted.indexOf('this.composer.render();');
  assert.ok(syncIdx > 0, '_syncGradeOutputFusion call must exist');
  assert.ok(reflIdx > syncIdx, 'prepareReflection must follow _syncGradeOutputFusion');
  assert.ok(renderIdx > reflIdx, 'composer.render must follow prepareReflection');

  // Verify adaptComposerTarget + revertComposerTarget exact round-trip is preserved.
  const once = (code, before, after, label) => {
    const at = code.indexOf(before);
    assert.ok(at >= 0, `missing anchor: ${label}`);
    return code.slice(0, at) + after + code.slice(at + before.length);
  };
  const targetOnly = adaptComposerTarget('src/core/renderer.js', rawRenderer, once);
  assert.equal(revertComposerTarget(targetOnly), rawRenderer);
});

test('PP-02: ScreenFX fused materials use THREE.NoBlending and INLINE_GRADE_GLSL guards idle uniforms', async () => {
  const { setupGradeOutputFusion, disposeGradeOutputFusion } = await loadGradeOutputFusion();
  const screenFxSrc = fs.readFileSync(path.join(UPSTREAM, 'src/fx/screenfx.js'), 'utf8');
  const screenFxFrag = screenFxSrc.match(/const FRAG = \/\* glsl \*\/`([\s\S]*?)`;/)?.[1];
  assert.ok(screenFxFrag, 'read production ScreenFX fragment shader');

  const gradeUniforms = {
    tDiffuse: { value: null },
    uSat: { value: 1.08 }, uVib: { value: 0.12 }, uContrast: { value: 1.07 },
    uShadowTint: { value: new THREE.Vector3(0.975, 0.99, 1.035) },
    uHighTint: { value: new THREE.Vector3(1.025, 1.0, 0.972) },
    uLift: { value: 0 }, uExposure: { value: 1.0 }, uVignette: { value: 0.22 },
    uHurt: { value: 0 }, uFlash: { value: 0 }, uAspect: { value: 1.6 },
  };
  const owner = {
    renderer: { outputColorSpace: THREE.SRGBColorSpace, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1.0 },
    grade: { enabled: true, uniforms: gradeUniforms, material: { uniforms: gradeUniforms, fragmentShader: 'void main(){ vec4 c = vec4(1.0); gl_FragColor = c; }', dispose() {} } },
    extraPass: {
      enabled: true,
      uniforms: { uSpeed: { value: 0 }, uBlast: { value: 0 }, uChroma: { value: 0 }, uLensOn: { value: 0 }, uFlood: { value: { w: 0 } } },
      material: { fragmentShader: screenFxFrag, defines: { TAPS: 4 }, dispose() {} },
    },
    outputPass: { enabled: true },
    fxaa: { enabled: true, material: { depthTest: true, depthWrite: true, blending: THREE.NormalBlending, defines: {} } },
  };

  assert.equal(setupGradeOutputFusion(owner), true);
  assert.equal(owner._extraOutputMat.blending, THREE.NoBlending);
  assert.equal(owner._extraGradeOutputMat.blending, THREE.NoBlending);

  const frag = owner._extraGradeOutputMat.fragmentShader;
  assert.ok(frag.includes('if (gExposure != 1.0)'), 'guards gExposure');
  assert.ok(frag.includes('if (gContrast != 1.0)'), 'guards gContrast');
  assert.ok(frag.includes('if (gHurt > 0.0)'), 'guards gHurt');
  assert.ok(frag.includes('if (gFlash != 0.0)'), 'guards gFlash');

  disposeGradeOutputFusion(owner);
});
