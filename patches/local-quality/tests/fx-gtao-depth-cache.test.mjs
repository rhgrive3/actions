import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { canvasStandIn, quiet, webglStandIn } from './webgl-stand-in.fixture.mjs';
import { installHalfResGtao } from '../gtao-budget.mjs';

const ROOT = new URL('../../../', import.meta.url);
const THREE_URL = new URL('inkwave-public/vendor/three/build/three.module.js', ROOT).href;
const readRaw = (rel) => fs.readFileSync(new URL('inkwave-public/' + rel, ROOT), 'utf8');

async function loadWithThree(relPath) {
  const src = fs.readFileSync(new URL(relPath, ROOT), 'utf8')
    .replace(/from\s+['"]three['"]/g, `from ${JSON.stringify(THREE_URL)}`);
  return import('data:text/javascript;base64,' + Buffer.from(src, 'utf8').toString('base64'));
}

test('FX-1: composed fxHooks clears bombs, clouds, heads, dropHits, edgeLevel, and edges on match:dispose', () => {
  const composed = adaptBuildSource('src/fx/fxHooks.js', readRaw('src/fx/fxHooks.js'));
  assert.ok(composed.includes("for (const k of this.bombs.keys()) if (k && typeof k === 'object') this.bombs.delete(k);"));
  assert.ok(composed.includes("for (const k of this.clouds.keys()) if (k && typeof k === 'object') this.clouds.delete(k);"));
  assert.ok(composed.includes("for (const k of this.heads.keys()) if (k && typeof k === 'object') this.heads.delete(k);"));
  assert.ok(composed.includes('this.dropHits.length = 0;'));
  assert.ok(composed.includes('this.edgeLevel = null;'));
  assert.ok(composed.includes('this.edges.length = 0;'));

  const matchIdx = composed.indexOf("on('match:dispose',");
  assert.ok(matchIdx > 0, 'match:dispose listener exists');
  const endIdx = composed.indexOf('    const sub = (name, fn)', matchIdx);
  assert.ok(endIdx > matchIdx);
  const block = composed.slice(composed.indexOf('const forgetActor', matchIdx - 200), endIdx);

  const handlers = new Map();
  const on = (name, fn) => handlers.set(name, fn);
  const actor = { id: 'a1' };
  const hooks = {
    st: new WeakMap([[actor, { alive: true }]]),
    flickT: new WeakMap([[actor, 1.5]]),
    bombs: new Map([[{ owner: actor }, { stamp: 1 }]]),
    clouds: new Map([[{ owner: actor }, { stamp: 1 }]]),
    heads: new Map([[{ owner: actor }, { stamp: 1 }]]),
    dropHits: [{ x: 1, y: 2, z: 3, t: 1 }],
    edgeLevel: { name: 'old-stage' },
    edges: [{ x: 0, z: 0, nx: 1, nz: 0 }],
  };
  new Function('on', block).call(hooks, on);

  const onMatchDispose = handlers.get('match:dispose');
  assert.equal(typeof onMatchDispose, 'function');
  onMatchDispose({ match: { actors: [actor] } });

  assert.equal(hooks.st.has(actor), false);
  assert.equal(hooks.flickT.has(actor), false);
  assert.equal(hooks.bombs.size, 0);
  assert.equal(hooks.clouds.size, 0);
  assert.equal(hooks.heads.size, 0);
  assert.equal(hooks.dropHits.length, 0);
  assert.equal(hooks.edgeLevel, null);
  assert.equal(hooks.edges.length, 0);
});

test('FX-2: syncGradeOutputFusion idempotently disables depthTest/depthWrite and sets NoBlending on late-attached fxaa.material', async () => {
  const { setupGradeOutputFusion, syncGradeOutputFusion, disposeGradeOutputFusion } =
    await loadWithThree('patches/local-quality/grade-output-fusion.mjs');

  const linearMat = new THREE.ShaderMaterial({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }',
    fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); gl_FragColor = c; }',
  });
  const owner = {
    renderer: {
      outputColorSpace: THREE.SRGBColorSpace,
      toneMapping: THREE.NeutralToneMapping,
      toneMappingExposure: 1.0,
    },
    grade: { enabled: true, material: linearMat, uniforms: linearMat.uniforms, _fsQuad: { material: linearMat } },
    outputPass: { enabled: true },
    fxaa: null,
  };

  assert.equal(setupGradeOutputFusion(owner), true);

  // Mirror Renderer._buildComposer(): fxaa is created AFTER setupGradeOutputFusion(this).
  const fxaaMat = new THREE.ShaderMaterial({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: 'void main(){ gl_Position = vec4(position, 1.0); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(1.0); }',
  });
  assert.equal(fxaaMat.depthTest, true);
  assert.equal(fxaaMat.depthWrite, true);
  assert.equal(fxaaMat.blending, THREE.NormalBlending);
  owner.fxaa = { enabled: true, material: fxaaMat };

  assert.equal(syncGradeOutputFusion(owner), true);
  assert.equal(fxaaMat.depthTest, false);
  assert.equal(fxaaMat.depthWrite, false);
  assert.equal(fxaaMat.blending, THREE.NoBlending);

  // Idempotent on subsequent sync calls.
  assert.equal(syncGradeOutputFusion(owner), true);
  assert.equal(fxaaMat.depthTest, false);
  assert.equal(fxaaMat.depthWrite, false);
  assert.equal(fxaaMat.blending, THREE.NoBlending);

  disposeGradeOutputFusion(owner);
  fxaaMat.dispose();
});

test('FX-3: installHalfResGtao fuses OUTPUT.Default copy+blend into a single NoBlending pass, restores _renderPass on error, and disposes fused material', () => {
  const sceneTex = { name: 'sceneTex' };
  const pdTex = { name: 'pdTex' };
  let disposedCount = 0;

  class MockMaterial {
    constructor(opts) {
      Object.assign(this, opts);
      this.disposed = false;
    }
    dispose() {
      this.disposed = true;
      disposedCount++;
    }
  }

  class MockGTAOPass {
    static OUTPUT = { Default: 0, Diffuse: 1, AO: 2, Denoise: 4 };
    constructor() {
      this.output = MockGTAOPass.OUTPUT.Default;
      this.blendIntensity = 0.8;
      this._fsQuad = {};
      this.gtaoMaterial = new MockMaterial({ name: 'gtao' });
      this.pdMaterial = new MockMaterial({ name: 'pd' });
      this.depthRenderMaterial = new MockMaterial({ name: 'depth', blending: THREE.NoBlending });
      this.copyMaterial = new MockMaterial({ name: 'copy', uniforms: { tDiffuse: { value: null } } });
      this.blendMaterial = new MockMaterial({
        name: 'blend',
        uniforms: { tDiffuse: { value: null }, intensity: { value: 0.8 } },
      });
      this.pdRenderTarget = { texture: pdTex };
      this.drawLog = [];
      this.nativeDisposed = false;
      this.shouldThrowInRender = false;
    }
    setSize() {}
    updatePdMaterial() {}
    _renderPass(renderer, mat, target) {
      this.drawLog.push({ mat, target, uniforms: mat.uniforms ? { ...mat.uniforms } : null });
    }
    render(renderer, writeBuffer, readBuffer) {
      this._renderPass(renderer, this.gtaoMaterial, 'gtaoRT');
      this._renderPass(renderer, this.pdMaterial, 'pdRT');
      if (this.shouldThrowInRender) throw new Error('gtao-render-fail');
      if (this.output === MockGTAOPass.OUTPUT.Default) {
        this.copyMaterial.uniforms.tDiffuse.value = readBuffer.texture;
        this._renderPass(renderer, this.copyMaterial, writeBuffer);
        this.blendMaterial.uniforms.intensity.value = this.blendIntensity;
        this.blendMaterial.uniforms.tDiffuse.value = this.pdRenderTarget.texture;
        this._renderPass(renderer, this.blendMaterial, writeBuffer);
      } else {
        this.copyMaterial.uniforms.tDiffuse.value = this.pdRenderTarget.texture;
        this._renderPass(renderer, this.copyMaterial, writeBuffer);
      }
    }
    dispose() {
      this.nativeDisposed = true;
    }
  }

  const pass = new MockGTAOPass();
  const origRenderPass = pass._renderPass;
  assert.equal(installHalfResGtao(pass, { basePdRadius: 6 }), true);

  // Default output: gtao + pd + 1 fused pass (copyMaterial skipped -> 3 draws instead of 4).
  pass.render({}, 'writeBuf', { texture: sceneTex });
  assert.equal(pass._renderPass, origRenderPass, '_renderPass restored after render');
  assert.equal(pass.drawLog.length, 3, 'copyMaterial draw is skipped and fused with blendMaterial');
  assert.equal(pass.drawLog[0].mat, pass.gtaoMaterial);
  assert.equal(pass.drawLog[1].mat, pass.pdMaterial);
  const fusedDraw = pass.drawLog[2];
  assert.notEqual(fusedDraw.mat, pass.blendMaterial);
  assert.equal(fusedDraw.mat.blending, THREE.NoBlending);
  assert.equal(fusedDraw.mat.depthTest, false);
  assert.equal(fusedDraw.mat.depthWrite, false);
  assert.equal(fusedDraw.mat.uniforms.tDiffuse.value, sceneTex);
  assert.equal(fusedDraw.mat.uniforms.tAo.value, pdTex);
  assert.equal(fusedDraw.mat.uniforms.uIntensity.value, 0.8);
  assert.ok(fusedDraw.mat.fragmentShader.includes('base.rgb * mix( vec3( 1.0 ), ao.rgb, uIntensity ), base.a * ao.a'));
  assert.equal(fusedDraw.target, 'writeBuf');

  // Non-Default output bypasses fusion and draws copyMaterial directly.
  pass.drawLog.length = 0;
  pass.output = MockGTAOPass.OUTPUT.Denoise;
  pass.render({}, 'writeBuf', { texture: sceneTex });
  assert.equal(pass.drawLog.length, 3);
  assert.equal(pass.drawLog[2].mat, pass.copyMaterial);

  // Exception path restores _renderPass via finally.
  pass.output = MockGTAOPass.OUTPUT.Default;
  pass.shouldThrowInRender = true;
  assert.throws(() => pass.render({}, 'writeBuf', { texture: sceneTex }), /gtao-render-fail/);
  assert.equal(pass._renderPass, origRenderPass, '_renderPass restored even on throw');

  // Dispose releases fused material and delegates to native dispose.
  pass.dispose();
  assert.equal(pass.nativeDisposed, true);
  assert.equal(fusedDraw.mat.disposed, true);
  assert.equal(disposedCount, 1);
});

test('FX-4: ShadowCache depth-cache tracks context-loss disable, restores on webglcontextrestored, and unregisters both listeners on dispose', async () => {
  const { installDepthOnlyShadowCache, attachDepthCacheLifecycle } =
    await loadWithThree('patches/local-quality/depth-cache.mjs');

  const listeners = new Map();
  const domElement = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of listeners.get(type) || []) fn();
    },
  };

  let contextLost = false;
  const gl = { isContextLost: () => contextLost };
  let nativeRenderCalls = 0;

  class MockShadowCache {
    constructor(renderer) {
      this.renderer = renderer;
      this.enabled = true;
      this.roots = [];
      this.static = [];
      this.dynamic = new WeakSet();
      this.cache = null;
      this.dirty = true;
      this._orig = renderer.shadowMap.render;
      attachDepthCacheLifecycle(this, { scene: null });
    }
    setStaticRoots(roots) { this.roots = roots; }
    _fbo() { return null; }
    _render() {
      nativeRenderCalls++;
      // Simulate shadowcache.js L139 disabling when blit fails.
      this.enabled = false;
    }
  }
  installDepthOnlyShadowCache(MockShadowCache);

  const renderer = {
    domElement,
    getContext: () => gl,
    shadowMap: { enabled: true, render() {} },
  };
  const sc = new MockShadowCache(renderer);
  assert.equal(listeners.get('webglcontextlost')?.size, 1);
  assert.equal(listeners.get('webglcontextrestored')?.size, 1);

  // Case 1: _render fails while gl.isContextLost() === true -> disabledByContextLoss -> restored on webglcontextrestored.
  contextLost = true;
  sc._render();
  assert.equal(nativeRenderCalls, 1);
  assert.equal(sc.enabled, false);
  assert.equal(sc._disabledByContextLoss, true);

  contextLost = false;
  domElement.dispatch('webglcontextrestored');
  assert.equal(sc.enabled, true, 'enabled restored after webglcontextrestored');
  assert.equal(sc._disabledByContextLoss, false);
  assert.equal(sc.dirty, true);

  // Case 2: _render fails when context is NOT lost (hardware unsupported) -> stays disabled across restore.
  sc._render();
  assert.equal(sc.enabled, false);
  assert.equal(sc._disabledByContextLoss, false);
  domElement.dispatch('webglcontextrestored');
  assert.equal(sc.enabled, false, 'non-context-loss hardware disable is not force-re-enabled');

  // Case 3: webglcontextlost event while enabled -> restored on webglcontextrestored.
  sc.enabled = true;
  let abandoned = false;
  sc.cache = { valid: () => false, abandon() { abandoned = true; }, dispose() {} };
  domElement.dispatch('webglcontextlost');
  assert.equal(abandoned, true);
  assert.equal(sc.cache, null);
  assert.equal(sc._disabledByContextLoss, true);
  sc.enabled = false;
  domElement.dispatch('webglcontextrestored');
  assert.equal(sc.enabled, true);

  // Dispose removes both webglcontextlost and webglcontextrestored listeners.
  sc.dispose();
  assert.equal(listeners.get('webglcontextlost')?.size, 0);
  assert.equal(listeners.get('webglcontextrestored')?.size, 0);
});

test('HU-2: composed shadowcache caches _statSet, uses iterative _dynStack early exit, and reuses _swappedList', () => {
  const composed = adaptBuildSource('src/core/shadowcache.js', readRaw('src/core/shadowcache.js'));
  assert.ok(composed.includes('this._statSetSrc = this.static; this._statSetLen = this.static.length;'));
  assert.ok(composed.includes('if (this._statSetSrc !== this.static || this._statSetLen !== this.static.length)'));
  assert.ok(composed.includes('const stack = this._dynStack || (this._dynStack = []);'));
  assert.ok(composed.includes('const swapped = this._swappedList || (this._swappedList = []);'));
  assert.ok(composed.includes('for (let si = 0; si < swapped.length; si += 2) swapped[si].visible = swapped[si + 1];'));
  assert.ok(composed.includes('swapped.length = 0;'));
});

test('a light first drawn on a frame without shadows still gets its shadow map before anything is drawn', async () => {
  const { attachDepthCacheLifecycle } = await loadWithThree('patches/local-quality/depth-cache.mjs');
  quiet(() => {
    const { gl } = webglStandIn(), canvas = canvasStandIn(), renderer = new THREE.WebGLRenderer({ canvas, context: gl });
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100), sm = renderer.shadowMap;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); wall.castShadow = true; wall.frustumCulled = false;
    let passes = 0; wall.onBeforeShadow = () => { passes++; };
    scene.add(wall); sm.enabled = true; sm.autoUpdate = false;
    const owner = { renderer, enabled: false }; attachDepthCacheLifecycle(owner, { scene });
    assert.equal(sm.render, owner._depthHook);
    const add = () => { const l = new THREE.DirectionalLight(); l.castShadow = true; scene.add(l); return l; };
    const frame = needs => { sm.needsUpdate = needs; const before = passes; renderer.render(scene, camera); assert.equal(sm.needsUpdate, false); return passes - before; };
    const sun = add();
    assert.equal(frame(false), 1); assert(sun.shadow.map);
    assert.equal(frame(false), 0, 'the cadence of every later frame stays as chosen'); assert.equal(frame(true), 1);
    const next = add(); assert.equal(frame(false), 2); assert(next.shadow.map); assert.equal(frame(false), 0);
    canvas.send('webglcontextlost'); canvas.send('webglcontextrestored');
    owner._depthRestore(); const last = add();
    Object.assign(renderer.shadowMap, { enabled: true, autoUpdate: false, needsUpdate: false });
    renderer.render(scene, camera); assert(last.shadow.map);
    sm.enabled = renderer.shadowMap.enabled = false; const off = add(); renderer.render(scene, camera); assert.equal(off.shadow.map, null);
  });
});
