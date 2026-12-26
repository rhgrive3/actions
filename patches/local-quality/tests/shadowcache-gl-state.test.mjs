import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const shadowRaw = fs.readFileSync(
  new URL('../../../inkwave-public/src/core/shadowcache.js', import.meta.url),
  'utf8',
);
const shadowSource = adaptBuildSource('src/core/shadowcache.js', shadowRaw);

function loadShadowCacheClass() {
  const clean = shadowSource
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '');
  class FakeWebGL2 {}
  const THREE = {
    Frustum: class { setFromProjectionMatrix() {} intersectsSphere() { return true; } },
    Matrix4: class { multiplyMatrices() {} },
    Sphere: class { set() {} },
    Vector3: class { set() {} },
  };
  const ShadowCache = new Function(
    'THREE', 'G', 'WebGL2RenderingContext', 'installDepthOnlyShadowCache', 'attachDepthCacheLifecycle',
    clean + '\nreturn ShadowCache;',
  )(THREE, {}, FakeWebGL2, () => {}, () => {});
  return { ShadowCache, FakeWebGL2 };
}

function loadPausedFrameRetention() {
  const retention = fs.readFileSync(new URL('../pause-frame-retention.mjs', import.meta.url), 'utf8')
    .replace(/^import .*;\s*$/gm, '')
    .replace('export function installPausedFrameRetention', 'function installPausedFrameRetention');
  class Vector2 { set(x, y) { this.x = x; this.y = y; return this; } }
  class FramebufferTexture {
    constructor(w, h) { this.image = { width: w, height: h }; }
    dispose() {}
  }
  class ShaderMaterial {
    constructor(opts) { Object.assign(this, opts); }
    dispose() {}
  }
  class FullScreenQuad { constructor(material) { this.material = material; } render() {} }
  const THREE = { Vector2, FramebufferTexture, ShaderMaterial, NoBlending: 0, NoColorSpace: '', LinearFilter: 1 };
  const install = new Function('THREE', 'FullScreenQuad', retention + '\nreturn installPausedFrameRetention;')(THREE, FullScreenQuad);
  return { install };
}

function makeMockGL(FakeWebGL2, { scissor = false, readBinding = null, throwOnBlit = false } = {}) {
  const gl = new FakeWebGL2();
  const GL = {
    SCISSOR_TEST: 0x0c11,
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    READ_FRAMEBUFFER_BINDING: 0x8caa,
    DEPTH_BUFFER_BIT: 0x0100,
    NEAREST: 0x2600,
  };
  Object.assign(gl, GL);
  gl._scissor = scissor;
  gl._readBinding = readBinding;
  gl._drawBinding = null;
  gl._lost = false;
  gl.calls = [];
  gl.isContextLost = () => gl._lost;
  gl.isEnabled = (cap) => (cap === GL.SCISSOR_TEST ? gl._scissor : false);
  gl.disable = (cap) => {
    gl.calls.push(['disable', cap]);
    if (cap === GL.SCISSOR_TEST) gl._scissor = false;
  };
  gl.enable = (cap) => {
    gl.calls.push(['enable', cap]);
    if (cap === GL.SCISSOR_TEST) gl._scissor = true;
  };
  gl.getParameter = (pname) => {
    if (pname === GL.READ_FRAMEBUFFER_BINDING) return gl._readBinding;
    return null;
  };
  gl.bindFramebuffer = (target, fbo) => {
    gl.calls.push(['gl.bindFramebuffer', target, fbo]);
    if (target === GL.READ_FRAMEBUFFER) gl._readBinding = fbo;
    else if (target === GL.DRAW_FRAMEBUFFER) gl._drawBinding = fbo;
    else if (target === GL.FRAMEBUFFER) { gl._readBinding = fbo; gl._drawBinding = fbo; }
  };
  gl.blitFramebuffer = (...args) => {
    gl.calls.push(['blitFramebuffer', gl._scissor, ...args]);
    if (throwOnBlit) throw new Error('blit-boom');
  };
  return gl;
}

test('composed shadowcache.js preserves downstream anchors and includes U4 GL state guards', () => {
  assert.ok(shadowSource.includes('this.cache?.depthTexture?.dispose();'), 'audit-fixes-20261122 anchor intact');
  assert.ok(shadowSource.includes('const farSet = c.lodSets?.[2];'), 'touch-menu-context-stability anchor intact');
  assert.ok(shadowSource.includes('gl.isEnabled(gl.SCISSOR_TEST)'), 'SCISSOR_TEST save/restore present');
  assert.ok(shadowSource.includes('clear.call(r, true, true, false)'), 'r.clear fallback present');
});

test('_blitDepth disables SCISSOR_TEST during blit, restores it in finally, and routes through state.bindFramebuffer', () => {
  const { ShadowCache, FakeWebGL2 } = loadShadowCacheClass();
  const gl = makeMockGL(FakeWebGL2, { scissor: true });
  const stateCalls = [];
  const fboA = { id: 'A' }, fboB = { id: 'B' };
  const rtA = {}, rtB = {};
  const props = new Map([[rtA, { __webglFramebuffer: fboA }], [rtB, { __webglFramebuffer: fboB }]]);
  const renderer = {
    shadowMap: { render() {} },
    getContext: () => gl,
    getRenderTarget: () => null,
    properties: { get: (rt) => props.get(rt) || {} },
    state: {
      bindFramebuffer(target, fbo) {
        stateCalls.push([target, fbo]);
        gl.bindFramebuffer(target, fbo);
      },
    },
  };
  const sc = new ShadowCache(renderer);

  assert.equal(sc._blitDepth(rtA, rtB, 512, 512), true);
  assert.equal(gl._scissor, true, 'SCISSOR_TEST restored after blit');
  const blitCall = gl.calls.find((c) => c[0] === 'blitFramebuffer');
  assert.ok(blitCall, 'blitFramebuffer was called');
  assert.equal(blitCall[1], false, 'SCISSOR_TEST was disabled during blitFramebuffer');
  assert.deepEqual(stateCalls, [
    [gl.READ_FRAMEBUFFER, fboA],
    [gl.DRAW_FRAMEBUFFER, fboB],
  ], 'bound framebuffers via renderer.state.bindFramebuffer');

  // Exception safety: SCISSOR_TEST still restored when blitFramebuffer throws
  const glErr = makeMockGL(FakeWebGL2, { scissor: true, throwOnBlit: true });
  renderer.getContext = () => glErr;
  assert.throws(() => sc._blitDepth(rtA, rtB, 512, 512), /blit-boom/);
  assert.equal(glErr._scissor, true, 'SCISSOR_TEST restored even when blitFramebuffer throws');

  // Already-disabled SCISSOR_TEST does not emit disable/enable
  const glNoScissor = makeMockGL(FakeWebGL2, { scissor: false });
  renderer.getContext = () => glNoScissor;
  renderer.state = null; // raw GL fallback
  assert.equal(sc._blitDepth(rtA, rtB, 512, 512), true);
  assert.equal(glNoScissor.calls.some((c) => c[0] === 'disable' || c[0] === 'enable'), false);
  assert.equal(glNoScissor._readBinding, fboA);
  assert.equal(glNoScissor._drawBinding, fboB);

  // Missing FBO returns false without touching GL
  const glMissing = makeMockGL(FakeWebGL2, { scissor: true });
  renderer.getContext = () => glMissing;
  assert.equal(sc._blitDepth(rtA, {}, 512, 512), false);
  assert.equal(glMissing.calls.length, 0);
});

test('_blitDepth takes the scissor test from three.js and never asks WebGL', () => {
  const { ShadowCache, FakeWebGL2 } = loadShadowCacheClass();
  const fboA = { id: 'A' }, fboB = { id: 'B' }, rtA = {}, rtB = {};
  const props = new Map([[rtA, { __webglFramebuffer: fboA }], [rtB, { __webglFramebuffer: fboB }]]);
  // Scissor state as WebGLState keeps it: null = unknown after a context restore.
  for (const [target, canvasScissor, actual, known, after] of [
    [{ scissorTest: true }, false, true, true, true],
    [{ scissorTest: false }, true, false, false, false],
    [null, true, true, true, true],
    [null, false, false, false, false],
    [null, false, true, null, false],
  ]) for (const throwOnBlit of [false, true]) {
    const gl = makeMockGL(FakeWebGL2, { scissor: actual, throwOnBlit });
    gl.isEnabled = () => assert.fail('synchronous query');
    let state = known;
    const renderer = {
      shadowMap: { render() {} }, getContext: () => gl, getRenderTarget: () => target, getScissorTest: () => canvasScissor,
      properties: { get: (rt) => props.get(rt) || {} },
      state: {
        bindFramebuffer: (t, fbo) => gl.bindFramebuffer(t, fbo),
        enable(cap) { if (state !== true) { gl.enable(cap); state = true; } },
        disable(cap) { if (state !== false) { gl.disable(cap); state = false; } },
      },
    };
    const sc = new ShadowCache(renderer);
    if (throwOnBlit) assert.throws(() => sc._blitDepth(rtA, rtB, 8, 8), /blit-boom/);
    else assert.equal(sc._blitDepth(rtA, rtB, 8, 8), true);
    assert.equal(gl.calls.find((c) => c[0] === 'blitFramebuffer')[1], false, 'the whole map is copied');
    assert.equal(gl._scissor, after);
    assert.equal(state, after, 'three.js and WebGL agree');
    if (known === false) assert.equal(gl.calls.some((c) => c[0] === 'disable' || c[0] === 'enable'), false);
  }
});

test('_rebindTo rejects null/unallocated FBO and syncs READ/DRAW/FRAMEBUFFER with renderer.state', () => {
  const { ShadowCache, FakeWebGL2 } = loadShadowCacheClass();
  const gl = makeMockGL(FakeWebGL2);
  const fboMap = { id: 'map' };
  const rtValid = {}, rtUnallocated = {};
  const props = new Map([[rtValid, { __webglFramebuffer: fboMap }], [rtUnallocated, {}]]);
  const stateCalls = [];
  const renderer = {
    shadowMap: { render() {} },
    getContext: () => gl,
    getRenderTarget: () => rtValid,
    properties: { get: (rt) => props.get(rt) || {} },
    state: {
      bindFramebuffer(target, fbo) {
        stateCalls.push([target, fbo]);
      },
    },
  };
  const sc = new ShadowCache(renderer);

  // Null / unallocated targets must NOT bind default framebuffer (null)
  assert.equal(sc._rebindTo(null), false);
  assert.equal(sc._rebindTo(rtUnallocated), false);
  assert.equal(stateCalls.length, 0);
  assert.equal(gl.calls.length, 0);

  // Valid target syncs all three targets via state.bindFramebuffer AND raw GL
  assert.equal(sc._rebindTo(rtValid), true);
  assert.deepEqual(stateCalls, [
    [gl.READ_FRAMEBUFFER, fboMap],
    [gl.DRAW_FRAMEBUFFER, fboMap],
    [gl.FRAMEBUFFER, fboMap],
  ]);
  assert.equal(gl._readBinding, fboMap);
  assert.equal(gl._drawBinding, fboMap);

  // _rebind syncs current render target (including null)
  stateCalls.length = 0;
  gl.calls.length = 0;
  renderer.getRenderTarget = () => null;
  sc._rebind();
  assert.deepEqual(stateCalls, [
    [gl.READ_FRAMEBUFFER, null],
    [gl.DRAW_FRAMEBUFFER, null],
    [gl.FRAMEBUFFER, null],
  ]);
  assert.equal(gl._readBinding, null);
  assert.equal(gl._drawBinding, null);
});

test('ShadowCache r.clear falls back to original clear(true, true, false) when blit or _rebindTo fails', () => {
  const { ShadowCache, FakeWebGL2 } = loadShadowCacheClass();
  const gl = makeMockGL(FakeWebGL2);
  const fboCache = { id: 'cache' }, fboMap = { id: 'map' };
  const shMap = { width: 512, height: 512 };
  const cacheRT = { width: 512, height: 512 };
  const props = new Map([
    [cacheRT, { __webglFramebuffer: fboCache }],
    [shMap, { __webglFramebuffer: fboMap }],
  ]);
  const clearCalls = [];
  const staticMesh = { isMesh: true, castShadow: true, visible: true };
  const dynMesh = { isMesh: true, castShadow: true, visible: true };
  const scene = {
    traverse(fn) { fn(staticMesh); fn(dynMesh); },
    traverseVisible(fn) { fn(staticMesh); fn(dynMesh); },
  };
  const sm = {
    enabled: true,
    autoUpdate: true,
    needsUpdate: true,
    render() { renderer.clear(); },
  };
  const renderer = {
    shadowMap: sm,
    getContext: () => gl,
    getRenderTarget: () => shMap,
    properties: { get: (rt) => props.get(rt) || {} },
    clear(c, d, s) { clearCalls.push([c, d, s]); },
  };
  const sc = new ShadowCache(renderer);
  sc.cache = cacheRT;
  sc.static = [{ o: staticMesh }];
  sc.dirty = false;
  sc._checkMoved = () => false;
  sc._cullActors = () => [];
  sc._collect = () => [{ o: staticMesh }];
  sc._ensureCache = () => { sc.cache = cacheRT; };

  const sun = {
    isDirectionalLight: true,
    position: { x: 1, y: 2, z: 3 },
    shadow: {
      map: shMap,
      mapSize: { x: 512 },
      camera: { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 50 },
    },
  };
  // Align sig so Frame 1 is non-rebuild (rebuilt=false)
  sc.sig = '1,2,3|512|-10,10,10,-10,1,50';

  // Case 1: Normal non-rebuild path -> blit + rebind succeed, original clear NOT called
  sc._render(sm, [sun], scene, {});
  assert.equal(clearCalls.length, 0, 'normal blit + rebind skips original clear');

  // Case 2: Unallocated shadow map FBO on non-rebuild -> falls back to clear(true, true, false)
  props.set(shMap, {});
  sc._render(sm, [sun], scene, {});
  assert.deepEqual(clearCalls, [[true, true, false]], 'falls back to clear(true, true, false) when blit/rebind fails');

  // Case 3: Rebuild frame where _rebindTo(sh.map) fails -> falls back to clear(true, true, false)
  clearCalls.length = 0;
  props.set(shMap, { __webglFramebuffer: fboMap });
  sc.dirty = true;
  let rebindCalls = 0;
  const origRebindTo = sc._rebindTo.bind(sc);
  sc._rebindTo = () => { rebindCalls++; return false; };
  sc._render(sm, [sun], scene, {});
  assert.equal(rebindCalls, 1);
  // First clear is from static rebuild pass (unwrapped), second is from dynamic pass fallback
  assert.equal(clearCalls.length, 2);
  assert.deepEqual(clearCalls[1], [true, true, false], 'rebuild dynamic pass falls back to clear(true, true, false) when _rebindTo returns false');
  sc._rebindTo = origRebindTo;
});

test('capturePausedFrame binds READ_FRAMEBUFFER to null before copyFramebufferToTexture and restores it in finally', () => {
  const { install } = loadPausedFrameRetention();
  class RenderOwner {}
  install(RenderOwner);

  const staleReadFbo = { id: 'stale-read' };
  const READ_FB = 0x8ca8;
  const READ_FB_BINDING = 0x8caa;
  let currentRead = staleReadFbo;
  let copySawRead = 'unset';
  let throwOnCopy = false;
  const stateBinds = [];
  const glBinds = [];

  const gl = {
    READ_FRAMEBUFFER: READ_FB,
    READ_FRAMEBUFFER_BINDING: READ_FB_BINDING,
    isContextLost: () => false,
    getParameter: (p) => (p === READ_FB_BINDING ? currentRead : null),
    bindFramebuffer: (target, fbo) => {
      glBinds.push([target, fbo]);
      if (target === READ_FB) currentRead = fbo;
    },
  };
  const owner = new RenderOwner();
  owner.renderer = {
    getContext: () => gl,
    getDrawingBufferSize: (v) => v.set(320, 200),
    getRenderTarget: () => null,
    state: {
      bindFramebuffer: (target, fbo) => {
        stateBinds.push([target, fbo]);
      },
    },
    copyFramebufferToTexture() {
      copySawRead = currentRead;
      if (throwOnCopy) throw new Error('copy-boom');
    },
  };

  // Non-null READ_FRAMEBUFFER is temporarily bound to null, then restored
  assert.equal(owner.capturePausedFrame(), true);
  assert.equal(copySawRead, null, 'READ_FRAMEBUFFER was null during copyFramebufferToTexture');
  assert.equal(currentRead, staleReadFbo, 'READ_FRAMEBUFFER restored after copy');
  assert.deepEqual(stateBinds, [[READ_FB, null], [READ_FB, staleReadFbo]]);
  assert.deepEqual(glBinds, [[READ_FB, null], [READ_FB, staleReadFbo]]);

  // Exception path still restores READ_FRAMEBUFFER
  stateBinds.length = 0;
  glBinds.length = 0;
  copySawRead = 'unset';
  throwOnCopy = true;
  assert.equal(owner.capturePausedFrame(), false);
  assert.equal(copySawRead, null, 'READ_FRAMEBUFFER was null when throwing copy ran');
  assert.equal(currentRead, staleReadFbo, 'READ_FRAMEBUFFER restored even after copy error');
  assert.deepEqual(stateBinds, [[READ_FB, null], [READ_FB, staleReadFbo]]);

  // Already-null READ_FRAMEBUFFER does not call bindFramebuffer redundantly
  stateBinds.length = 0;
  glBinds.length = 0;
  currentRead = null;
  throwOnCopy = false;
  assert.equal(owner.capturePausedFrame(), true);
  assert.equal(stateBinds.length, 0);
  assert.equal(glBinds.length, 0);

  // WebGL1 context without READ_FRAMEBUFFER constants stays safe
  owner.renderer.getContext = () => ({ isContextLost: () => false });
  assert.equal(owner.capturePausedFrame(), true);
});
