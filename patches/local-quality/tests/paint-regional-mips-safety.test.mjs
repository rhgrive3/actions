import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'node:module';

import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { nativeMipCompatibility } from '../paint-native-mip-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const THREE_URL = pathToFileURL(path.join(ROOT, 'inkwave-public/vendor/three/build/three.module.js')).href;

register(
  `data:text/javascript,${encodeURIComponent(
    `export async function resolve(specifier, context, nextResolve) {
      if (specifier === 'three') return { url: ${JSON.stringify(THREE_URL)}, shortCircuit: true };
      return nextResolve(specifier, context);
    }`
  )}`
);

const { installPaintRegionalMips } = await import('../paint-regional-mips.mjs');

function createMockCanvas() {
  const listeners = new Map();
  return {
    addCalls: [],
    removeCalls: [],
    addEventListener(type, fn, opts) {
      this.addCalls.push({ type, fn, opts });
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ fn, once: !!opts?.once });
    },
    removeEventListener(type, fn) {
      this.removeCalls.push({ type, fn });
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.findIndex((entry) => entry.fn === fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(type) {
      const list = [...(listeners.get(type) || [])];
      for (const entry of list) {
        if (entry.once) this.removeEventListener(type, entry.fn);
        entry.fn({ type });
      }
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
  };
}

function createMockGL({
  withTexImage2D = true,
  initialReadFbo = { id: 'saved-read-fbo' },
  throwOnTexStorage = false,
  throwOnCopyTexSubImage = false,
  incompleteFbo = false,
} = {}) {
  const canvas = createMockCanvas();
  const ops = [];
  const texImage2DCalls = [];
  const texStorage2DCalls = [];
  let readPixelsCount = 0;
  let deleteTexCount = 0;
  let deleteFboCount = 0;
  let contextLost = false;
  let texSeq = 0;
  let fboSeq = 0;
  let boundTex = null;
  let boundReadFbo = initialReadFbo;

  const gl = {
    canvas,
    TEXTURE_2D: 0x0de1,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    UNSIGNED_BYTE: 0x1401,
    TEXTURE_BASE_LEVEL: 0x813c,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    READ_FRAMEBUFFER_BINDING: 0x8caa,
    DRAW_FRAMEBUFFER_BINDING: 0x8ca6,
    TEXTURE_BINDING_2D: 0x8069,
    PIXEL_PACK_BUFFER: 0x88eb,
    PIXEL_UNPACK_BUFFER: 0x88ec,
    PIXEL_PACK_BUFFER_BINDING: 0x88ed,
    PIXEL_UNPACK_BUFFER_BINDING: 0x88ef,
    PACK_ALIGNMENT: 0x0d05,
    PACK_ROW_LENGTH: 0x0d02,
    PACK_SKIP_PIXELS: 0x0d04,
    PACK_SKIP_ROWS: 0x0d03,
    UNPACK_ALIGNMENT: 0x0cf5,
    UNPACK_ROW_LENGTH: 0x0cf2,
    UNPACK_IMAGE_HEIGHT: 0x806e,
    UNPACK_SKIP_PIXELS: 0x0cf4,
    UNPACK_SKIP_ROWS: 0x0cf3,
    UNPACK_SKIP_IMAGES: 0x806d,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    COLOR_ATTACHMENT0: 0x8ce0,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    FRAMEBUFFER_INCOMPLETE_ATTACHMENT: 0x8cd6,
    getParameter(pname) {
      if (pname === this.READ_FRAMEBUFFER_BINDING) return boundReadFbo;
      if (pname === this.TEXTURE_BINDING_2D) return boundTex;
      return null;
    },
    getTexParameter(_target, pname) {
      return pname === this.TEXTURE_BASE_LEVEL ? 0 : null;
    },
    createTexture() {
      return { id: `tex-${++texSeq}` };
    },
    createFramebuffer() {
      return { id: `fbo-${++fboSeq}` };
    },
    deleteTexture(tex) {
      deleteTexCount++;
      ops.push({ op: 'deleteTexture', tex });
    },
    deleteFramebuffer(fbo) {
      deleteFboCount++;
      ops.push({ op: 'deleteFramebuffer', fbo });
    },
    bindBuffer() {},
    pixelStorei() {},
    bindTexture(target, tex) {
      boundTex = tex;
      ops.push({ op: 'bindTexture', via: 'gl', target, tex });
    },
    bindFramebuffer(target, fbo) {
      if (target === this.READ_FRAMEBUFFER) boundReadFbo = fbo;
      ops.push({ op: 'bindFramebuffer', via: 'gl', target, fbo });
    },
    texStorage2D(target, levels, internalformat, width, height) {
      texStorage2DCalls.push({ tex: boundTex, target, levels, internalformat, width, height });
      ops.push({ op: 'texStorage2D', tex: boundTex, levels, width, height });
      if (throwOnTexStorage) throw new Error('texStorage2D failure');
    },
    texSubImage2D() {},
    texParameteri() {},
    framebufferTexture2D(target, attachment, textarget, texture, level) {
      ops.push({ op: 'framebufferTexture2D', target, attachment, textarget, texture, level, activeReadFbo: boundReadFbo });
    },
    checkFramebufferStatus() {
      return incompleteFbo ? this.FRAMEBUFFER_INCOMPLETE_ATTACHMENT : this.FRAMEBUFFER_COMPLETE;
    },
    copyTexSubImage2D() {
      if (throwOnCopyTexSubImage) throw new Error('copyTexSubImage2D failure');
    },
    generateMipmap() {},
    readPixels(_x, _y, _w, _h, _f, _t, buf) {
      readPixelsCount++;
      buf.fill(0);
    },
    isContextLost() {
      return contextLost;
    },
  };

  if (withTexImage2D) {
    gl.texImage2D = (target, level, internalformat, width, height, border, format, type, pixels) => {
      texImage2DCalls.push({ tex: boundTex, target, level, internalformat, width, height, border, format, type, pixels });
      ops.push({ op: 'texImage2D', tex: boundTex, level, internalformat, width, height });
    };
  }

  return {
    gl,
    canvas,
    ops,
    texImage2DCalls,
    texStorage2DCalls,
    get readPixelsCount() { return readPixelsCount; },
    get deleteTexCount() { return deleteTexCount; },
    get deleteFboCount() { return deleteFboCount; },
    setContextLost(v) { contextLost = v; },
    setThrowOnTexStorage(v) { throwOnTexStorage = v; },
    setThrowOnCopyTexSubImage(v) { throwOnCopyTexSubImage = v; },
    setIncompleteFbo(v) { incompleteFbo = v; },
  };
}

function createPaintHarness({ N = 512, withState = true, glOpts = {} } = {}) {
  const prevReadFbo = { id: 'prev-read-fbo' };
  const mock = createMockGL({ initialReadFbo: prevReadFbo, ...glOpts });
  const { gl, ops } = mock;
  const atlasTex = { id: 'atlas-tex' };
  const propMap = new WeakMap();
  const rtTexture = {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    colorSpace: THREE.NoColorSpace,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  };
  const rt = { width: N, height: N, samples: 0, texture: rtTexture };
  const prevRt = { id: 'prev-rt', samples: 0 };
  propMap.set(rtTexture, { __webglTexture: atlasTex });
  propMap.set(prevRt, { __webglFramebuffer: prevReadFbo });

  const state = withState ? {
    activeTexture() {},
    bindTexture(target, tex) { ops.push({ op: 'bindTexture', via: 'state', target, tex }); },
    unbindTexture() { ops.push({ op: 'unbindTexture', via: 'state' }); },
    bindFramebuffer(target, fbo) { ops.push({ op: 'bindFramebuffer', via: 'state', target, fbo }); },
  } : undefined;

  const renderer = {
    domElement: mock.canvas,
    state,
    properties: { get: (k) => propMap.get(k) || {} },
    getContext: () => gl,
    getRenderTarget: () => prevRt,
    setRenderTarget() {},
  };

  const mat = {
    vertexShader: 'void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(1.0); }',
  };

  class MockPaint {
    constructor() {
      this.renderer = renderer;
      this.size = N;
      this.rt = rt;
      this.mat = mat;
      this.mesh = { material: mat };
      this.level = { native: false };
      this.aPos = new Float32Array(16 * 8);
      this.quads = 0;
      this.dryMesh = { visible: false, geometry: { attributes: { position: null }, index: null, drawRange: { count: 0 } } };
      this._mipRequested = false;
      this._mipsDirty = false;
      this._mipRebuildCount = 0;
      this.clock = 1.0;
    }
    _initGPU() {}
    clear() {}
    _drawQuads() {}
    _regenerateMipmaps() {}
    dispose() {}
  }

  installPaintRegionalMips(MockPaint);

  function addQuadPixels(paint, x0, y0, x1, y1) {
    const q = paint.quads++;
    const i = q * 8;
    const nx0 = (x0 / N) * 2 - 1, nx1 = (x1 / N) * 2 - 1;
    const ny0 = (y0 / N) * 2 - 1, ny1 = (y1 / N) * 2 - 1;
    paint.aPos[i] = nx0; paint.aPos[i + 1] = ny0;
    paint.aPos[i + 2] = nx1; paint.aPos[i + 3] = ny0;
    paint.aPos[i + 4] = nx1; paint.aPos[i + 5] = ny1;
    paint.aPos[i + 6] = nx0; paint.aPos[i + 7] = ny1;
  }

  return { MockPaint, mock, prevReadFbo, atlasTex, addQuadPixels };
}

test('U5: paint-native-mip-guard uses mutable texImage2D for ref/dst, immutable texStorage2D for scratch, and 14 readPixels', () => {
  const savedRead = { id: 'caller-read-fbo' };
  const mock = createMockGL({ withTexImage2D: true, initialReadFbo: savedRead });

  assert.equal(nativeMipCompatibility(mock.gl), true);
  assert.equal(mock.texImage2DCalls.length, 2, 'ref and dst must be mutable textures allocated via texImage2D');
  for (const call of mock.texImage2DCalls) {
    assert.equal(call.target, mock.gl.TEXTURE_2D);
    assert.equal(call.level, 0);
    assert.equal(call.internalformat, mock.gl.RGBA8);
    assert.equal(call.width, 128);
    assert.equal(call.height, 128);
    assert.equal(call.border, 0);
    assert.equal(call.format, mock.gl.RGBA);
    assert.equal(call.type, mock.gl.UNSIGNED_BYTE);
    assert.equal(call.pixels, null);
  }
  assert.equal(mock.texStorage2DCalls.length, 1, 'scratch must be immutable texture allocated via texStorage2D');
  assert.equal(mock.texStorage2DCalls[0].levels, 7);
  assert.equal(mock.texStorage2DCalls[0].width, 64);
  assert.equal(mock.texStorage2DCalls[0].height, 64);
  assert.equal(mock.readPixelsCount, 14, 'single patch [8,16,19,23] must execute 14 readPixels (7 levels x 2), down from 42');

  // Verify COLOR_ATTACHMENT0 detach occurs before READ_FRAMEBUFFER is restored to savedRead
  const detachIdx = mock.ops.findLastIndex(
    (o) => o.op === 'framebufferTexture2D' && o.attachment === mock.gl.COLOR_ATTACHMENT0 && o.texture === null
  );
  const restoreReadIdx = mock.ops.findLastIndex(
    (o) => o.op === 'bindFramebuffer' && o.target === mock.gl.READ_FRAMEBUFFER && o.fbo === savedRead
  );
  assert.ok(detachIdx >= 0, 'calibration FBO must detach COLOR_ATTACHMENT0');
  assert.ok(restoreReadIdx > detachIdx, 'COLOR_ATTACHMENT0 detach must happen before restoring saved READ_FRAMEBUFFER');

  // Cached hit does not invoke readPixels again
  assert.equal(nativeMipCompatibility(mock.gl), true);
  assert.equal(mock.readPixelsCount, 14);

  // webglcontextlost clears WeakMap cache
  mock.canvas.dispatch('webglcontextlost');
  assert.equal(nativeMipCompatibility(mock.gl), true);
  assert.equal(mock.readPixelsCount, 28);
});

test('U5: paint-native-mip-guard remains compatible with mock GLs lacking texImage2D', () => {
  const mock = createMockGL({ withTexImage2D: false });
  assert.equal(nativeMipCompatibility(mock.gl), true);
  assert.equal(mock.readPixelsCount, 14);
  assert.equal(mock.texStorage2DCalls.length, 3);
});

test('U5: paint-regional-mips allocate() detaches COLOR_ATTACHMENT0 before restoring READ_FRAMEBUFFER', () => {
  for (const withState of [true, false]) {
    const h = createPaintHarness({ withState });
    // Pre-warm nativeMipCompatibility cache so ops only contain allocate()
    assert.equal(nativeMipCompatibility(h.mock.gl), true);
    h.mock.ops.length = 0;

    const paint = new h.MockPaint();
    paint._initGPU();
    assert.ok(paint._iwPaintRegionalMips, `allocate should succeed (withState=${withState})`);

    const detachIdx = h.mock.ops.findLastIndex(
      (o) => o.op === 'framebufferTexture2D' && o.attachment === h.mock.gl.COLOR_ATTACHMENT0 && o.texture === null
    );
    const restoreIdx = h.mock.ops.findLastIndex(
      (o) => o.op === 'bindFramebuffer' && o.target === h.mock.gl.READ_FRAMEBUFFER && o.fbo === h.prevReadFbo
    );
    assert.ok(detachIdx >= 0, `allocate() must detach COLOR_ATTACHMENT0 (withState=${withState})`);
    assert.ok(restoreIdx > detachIdx, `allocate() must detach BEFORE restoring READ_FRAMEBUFFER (withState=${withState})`);
  }
});

test('U5: paint-regional-mips allocate() skips detach when throwing before bindFramebuffer and detaches on incomplete FBO', () => {
  // Throw before bindFramebuffer (in texStorage2D)
  const h1 = createPaintHarness({ withState: true });
  assert.equal(nativeMipCompatibility(h1.mock.gl), true);
  h1.mock.ops.length = 0;
  h1.mock.setThrowOnTexStorage(true);

  const p1 = new h1.MockPaint();
  p1._initGPU();
  assert.equal(p1._iwPaintRegionalMips, null);
  const detachOps1 = h1.mock.ops.filter(
    (o) => o.op === 'framebufferTexture2D' && o.texture === null
  );
  assert.equal(detachOps1.length, 0, 'must NOT detach COLOR_ATTACHMENT0 if framebuffer was never bound');

  // Incomplete FBO after bindFramebuffer -> must detach before restoring READ_FRAMEBUFFER
  const h2 = createPaintHarness({ withState: true });
  assert.equal(nativeMipCompatibility(h2.mock.gl), true);
  h2.mock.ops.length = 0;
  h2.mock.setIncompleteFbo(true);

  const p2 = new h2.MockPaint();
  p2._initGPU();
  assert.equal(p2._iwPaintRegionalMips, null);
  const detachIdx = h2.mock.ops.findLastIndex(
    (o) => o.op === 'framebufferTexture2D' && o.attachment === h2.mock.gl.COLOR_ATTACHMENT0 && o.texture === null
  );
  const restoreIdx = h2.mock.ops.findLastIndex(
    (o) => o.op === 'bindFramebuffer' && o.target === h2.mock.gl.READ_FRAMEBUFFER && o.fbo === h2.prevReadFbo
  );
  assert.ok(detachIdx >= 0, 'incomplete FBO path must detach COLOR_ATTACHMENT0');
  assert.ok(restoreIdx > detachIdx, 'incomplete FBO path must detach BEFORE restoring READ_FRAMEBUFFER');
});

test('U5: paint-regional-mips generate() detaches COLOR_ATTACHMENT0 before restoring READ_FRAMEBUFFER on normal and error paths', () => {
  for (const withState of [true, false]) {
    const h = createPaintHarness({ withState });
    const paint = new h.MockPaint();
    paint._initGPU();
    h.mock.ops.length = 0;

    h.addQuadPixels(paint, 16, 16, 48, 48);
    paint._mipRequested = true;
    paint._drawQuads();

    const detachIdx = h.mock.ops.findLastIndex(
      (o) => o.op === 'framebufferTexture2D' && o.attachment === h.mock.gl.COLOR_ATTACHMENT0 && o.texture === null
    );
    const restoreIdx = h.mock.ops.findLastIndex(
      (o) => o.op === 'bindFramebuffer' && o.target === h.mock.gl.READ_FRAMEBUFFER && o.fbo === h.prevReadFbo
    );
    assert.ok(detachIdx >= 0, `generate() must detach COLOR_ATTACHMENT0 (withState=${withState})`);
    assert.ok(restoreIdx > detachIdx, `generate() must detach BEFORE restoring READ_FRAMEBUFFER (withState=${withState})`);
  }

  // Error path inside generate()
  const hErr = createPaintHarness({ withState: true });
  const paintErr = new hErr.MockPaint();
  paintErr._initGPU();
  hErr.mock.ops.length = 0;
  hErr.mock.setThrowOnCopyTexSubImage(true);

  hErr.addQuadPixels(paintErr, 16, 16, 48, 48);
  paintErr._mipRequested = true;
  paintErr._drawQuads();

  const detachIdx = hErr.mock.ops.findLastIndex(
    (o) => o.op === 'framebufferTexture2D' && o.attachment === hErr.mock.gl.COLOR_ATTACHMENT0 && o.texture === null
  );
  const restoreIdx = hErr.mock.ops.findLastIndex(
    (o) => o.op === 'bindFramebuffer' && o.target === hErr.mock.gl.READ_FRAMEBUFFER && o.fbo === hErr.prevReadFbo
  );
  assert.ok(detachIdx >= 0, 'generate() error path must still detach COLOR_ATTACHMENT0');
  assert.ok(restoreIdx > detachIdx, 'generate() error path must detach BEFORE restoring READ_FRAMEBUFFER');
  assert.equal(paintErr._iwPaintRegionalMips, undefined, 'failed generate() releases regional mip state');
});

test('U5: paint-regional-mips registers webglcontextlost once listener, removes it in release(), and guards GL deletes with isContextLost()', () => {
  const h = createPaintHarness({ withState: true });
  const paint = new h.MockPaint();
  paint._initGPU();

  const s1 = paint._iwPaintRegionalMips;
  assert.ok(s1, 'initial state allocated');
  const lostAdds = h.mock.canvas.addCalls.filter((c) => c.type === 'webglcontextlost');
  // One from paint-native-mip-guard + one from paint-regional-mips allocate()
  assert.equal(lostAdds.length, 2);
  const regionalAdd = lostAdds[1];
  assert.deepEqual(regionalAdd.opts, { once: true });

  // Case 1: webglcontextlost fires -> deletes p[KEY] without calling GL deletes
  const delTexBefore = h.mock.deleteTexCount;
  const delFboBefore = h.mock.deleteFboCount;
  h.mock.canvas.dispatch('webglcontextlost');
  assert.equal(paint._iwPaintRegionalMips, undefined, 'webglcontextlost must clear p[KEY]');
  assert.equal(h.mock.deleteTexCount, delTexBefore);
  assert.equal(h.mock.deleteFboCount, delFboBefore);

  // Case 2: release() while context is healthy -> removes listener and deletes texture + framebuffer
  paint._initGPU();
  const s2 = paint._iwPaintRegionalMips;
  assert.ok(s2);
  const removeBefore = h.mock.canvas.removeCalls.length;
  const delTexBefore2 = h.mock.deleteTexCount;
  const delFboBefore2 = h.mock.deleteFboCount;
  paint.dispose();
  assert.equal(paint._iwPaintRegionalMips, undefined);
  assert.equal(h.mock.canvas.removeCalls.length, removeBefore + 1, 'release() must remove webglcontextlost listener');
  assert.equal(h.mock.canvas.removeCalls[h.mock.canvas.removeCalls.length - 1].fn, s2.onLost);
  assert.equal(h.mock.deleteTexCount, delTexBefore2 + 1);
  assert.equal(h.mock.deleteFboCount, delFboBefore2 + 1);

  // Case 3: release() while context is lost -> removes listener, skips deleteTexture/deleteFramebuffer
  paint._initGPU();
  const s3 = paint._iwPaintRegionalMips;
  assert.ok(s3);
  h.mock.setContextLost(true);
  const removeBefore3 = h.mock.canvas.removeCalls.length;
  const delTexBefore3 = h.mock.deleteTexCount;
  const delFboBefore3 = h.mock.deleteFboCount;
  paint.dispose();
  assert.equal(paint._iwPaintRegionalMips, undefined);
  assert.equal(h.mock.canvas.removeCalls.length, removeBefore3 + 1, 'release() must remove listener even when context is lost');
  assert.equal(h.mock.deleteTexCount, delTexBefore3, 'must skip deleteTexture when context is lost');
  assert.equal(h.mock.deleteFboCount, delFboBefore3, 'must skip deleteFramebuffer when context is lost');
});
