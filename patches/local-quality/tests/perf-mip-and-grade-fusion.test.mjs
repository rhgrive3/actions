import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { qualityIdentity } from '../adapter.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const UPSTREAM = path.join(ROOT, 'inkwave-public');

async function loadModuleWithThree(relPath, extraGlobals = {}) {
  const fullPath = path.join(ROOT, relPath);
  const context = vm.createContext({
    ...extraGlobals,
    console,
    Math,
    Float32Array,
    Int32Array,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Symbol,
    Object,
    Array,
    Number,
    Map,
    Set,
    WeakMap,
    Error,
    TypeError,
    RangeError,
  });
  const modules = new Map();
  const load = (requested) => {
    if (modules.has(requested)) return modules.get(requested);
    const text = fs.readFileSync(requested, 'utf8');
    const mod = new vm.SourceTextModule(text, {
      context,
      identifier: requested,
      initializeImportMeta(meta) { meta.url = pathToFileURL(requested).href; },
    });
    modules.set(requested, mod);
    return mod;
  };
  const entry = load(fullPath);
  await entry.link((spec, from) => {
    if (spec === 'three') return load(path.join(UPSTREAM, 'vendor/three/build/three.module.js'));
    if (spec.startsWith('three/addons/')) {
      return load(path.join(UPSTREAM, 'vendor/three/jsm', spec.slice('three/addons/'.length)));
    }
    return load(path.resolve(path.dirname(from.identifier), spec));
  });
  await entry.evaluate();
  return entry.namespace;
}

function createMockPaintHarness({ N = 2048, withState = true, prevRenderTarget = null, prevRenderTargetProps = null } = {}) {
  const calls = {
    getParameter: [],
    activeTexture: 0,
    bindTexture: [],
    unbindTexture: 0,
    bindFramebuffer: [],
    copyTexSubImage2D: [],
    generateMipmap: [],
    texParameteri: [],
    fullRegen: 0,
  };
  const atlasTex = { id: 'atlas' };
  const prevFbo = prevRenderTarget ? { id: 'prev-fbo' } : null;
  const prevMsaaFbo = prevRenderTarget?.samples > 0 ? { id: 'prev-msaa-fbo' } : null;
  let texSeq = 0, fboSeq = 0;

  const gl = {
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
    getParameter(pname) {
      calls.getParameter.push(pname);
      if (pname === this.READ_FRAMEBUFFER_BINDING) return prevFbo;
      if (pname === this.TEXTURE_BINDING_2D) return { id: 'prev-tex' };
      return null;
    },
    getTexParameter(_target, pname) {
      return pname === this.TEXTURE_BASE_LEVEL ? 0 : null;
    },
    createTexture() { return { id: `scratch-tex-${++texSeq}` }; },
    createFramebuffer() { return { id: `scratch-fbo-${++fboSeq}` }; },
    deleteTexture() {},
    deleteFramebuffer() {},
    bindBuffer() {},
    pixelStorei() {},
    texSubImage2D() {},
    readPixels(_x, _y, _w, _h, _f, _t, buf) { buf.fill(0); },
    bindTexture(target, tex) { calls.bindTexture.push({ via: 'gl', target, tex }); },
    bindFramebuffer(target, fbo) { calls.bindFramebuffer.push({ via: 'gl', target, fbo }); },
    texStorage2D() {},
    texParameteri(target, pname, param) { calls.texParameteri.push({ target, pname, param }); },
    framebufferTexture2D() {},
    checkFramebufferStatus() { return this.FRAMEBUFFER_COMPLETE; },
    copyTexSubImage2D(target, level, xoffset, yoffset, x, y, w, h) {
      calls.copyTexSubImage2D.push({ target, level, xoffset, yoffset, x, y, w, h });
    },
    generateMipmap(target) { calls.generateMipmap.push(target); },
    isContextLost() { return false; },
  };

  const propMap = new WeakMap();
  const rtTexture = {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    colorSpace: THREE.NoColorSpace,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  };
  const rt = { width: N, height: N, samples: 0, texture: rtTexture };
  propMap.set(rtTexture, { __webglTexture: atlasTex });
  if (prevRenderTarget) {
    propMap.set(prevRenderTarget, prevRenderTargetProps ?? {
      __webglFramebuffer: prevFbo,
      ...(prevMsaaFbo ? { __webglMultisampledFramebuffer: prevMsaaFbo } : {}),
    });
  }

  const state = withState ? {
    activeTexture() { calls.activeTexture++; },
    bindTexture(target, tex) { calls.bindTexture.push({ via: 'state', target, tex }); },
    unbindTexture() { calls.unbindTexture++; },
    bindFramebuffer(target, fbo) { calls.bindFramebuffer.push({ via: 'state', target, fbo }); },
  } : undefined;

  let activeRt = prevRenderTarget;
  const renderer = {
    state,
    properties: { get: (k) => propMap.get(k) || {} },
    getContext: () => gl,
    getRenderTarget: () => activeRt,
    setRenderTarget: (t) => { activeRt = t; },
  };

  const mat = {
    vertexShader: 'void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(1.0); }',
  };

  class MockPaintSystem {
    constructor() {
      this.renderer = renderer;
      this.size = N;
      this.rt = rt;
      this.mat = mat;
      this.mesh = { material: mat };
      this.level = { native: false };
      this.aPos = new Float32Array(64 * 8);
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
    _regenerateMipmaps() { calls.fullRegen++; }
    dispose() {}
  }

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

  return { MockPaintSystem, calls, gl, renderer, prevFbo, prevMsaaFbo, atlasTex, addQuadPixels };
}

test('paint-regional-mips: zero gl.getParameter calls during generate() and cached allocate(), restores state via renderer.state', async () => {
  const { installPaintRegionalMips } = await loadModuleWithThree('patches/local-quality/paint-regional-mips.mjs');
  const prevRt = { id: 'prev-rt' };
  const h = createMockPaintHarness({ N: 2048, withState: true, prevRenderTarget: prevRt });
  installPaintRegionalMips(h.MockPaintSystem);

  const paint = new h.MockPaintSystem();
  paint._initGPU();
  // Second _initGPU on the same gl (after nativeMipCompatibility is cached) must make zero gl.getParameter calls
  h.calls.getParameter.length = 0;
  paint._initGPU();
  assert.equal(h.calls.getParameter.length, 0, 'allocate() makes zero gl.getParameter calls when renderer.state exists');

  const s = paint._iwPaintRegionalMips;
  assert.ok(s, 'regional mips state should allocate');
  assert.equal(s.renderer, h.renderer, 'renderer must be stored on state');
  assert.equal(s.grid, 16, '2048px atlas with 128px tiles has 16x16 grid');
  assert.equal(s.dirtyTiles.length, 256, 'Uint8Array bitset length is 16*16=256');

  h.calls.getParameter.length = 0;
  h.calls.bindTexture.length = 0;
  h.calls.bindFramebuffer.length = 0;
  h.calls.copyTexSubImage2D.length = 0;
  h.calls.texParameteri.length = 0;

  // Single splat in tile (1, 2)
  h.addQuadPixels(paint, 300, 550, 340, 590);
  paint._mipRequested = true;
  paint._drawQuads();

  assert.equal(h.calls.getParameter.length, 0, 'generate() must make ZERO gl.getParameter calls when renderer.state exists');
  assert.equal(h.calls.fullRegen, 0, 'single tile uses partial mip update');
  assert.equal(s.partial, 1);
  assert.ok(h.calls.activeTexture >= 1, 'uses renderer.state.activeTexture()');
  assert.ok(h.calls.unbindTexture >= 1, 'restores texture via renderer.state.unbindTexture()');
  // Last framebuffer bind must restore prevFbo via renderer.state
  const lastFboBind = h.calls.bindFramebuffer[h.calls.bindFramebuffer.length - 1];
  assert.equal(lastFboBind.via, 'state');
  assert.equal(lastFboBind.target, h.gl.READ_FRAMEBUFFER);
  assert.equal(lastFboBind.fbo, h.prevFbo);
  // Last TEXTURE_BASE_LEVEL must be reset to 0
  const lastBase = h.calls.texParameteri[h.calls.texParameteri.length - 1];
  assert.equal(lastBase.pname, h.gl.TEXTURE_BASE_LEVEL);
  assert.equal(lastBase.param, 0);
  // Dirty bitset must be cleared after generate()
  assert.equal(s.dirtyCount, 0);
  assert.equal(s.dirty, false);
});

test('paint-regional-mips: safe fallback when renderer.state is absent', async () => {
  const { installPaintRegionalMips } = await loadModuleWithThree('patches/local-quality/paint-regional-mips.mjs');
  const h = createMockPaintHarness({ N: 2048, withState: false, prevRenderTarget: { id: 'mock-rt' } });
  installPaintRegionalMips(h.MockPaintSystem);

  const paint = new h.MockPaintSystem();
  paint._initGPU();
  h.calls.getParameter.length = 0;
  h.calls.bindFramebuffer.length = 0;

  h.addQuadPixels(paint, 50, 50, 80, 80);
  paint._mipRequested = true;
  paint._drawQuads();

  assert.equal(h.calls.fullRegen, 0);
  assert.ok(h.calls.getParameter.includes(h.gl.READ_FRAMEBUFFER_BINDING), 'fallback queries READ_FRAMEBUFFER_BINDING');
  assert.ok(h.calls.getParameter.includes(h.gl.TEXTURE_BINDING_2D), 'fallback queries TEXTURE_BINDING_2D');
  const lastFboBind = h.calls.bindFramebuffer[h.calls.bindFramebuffer.length - 1];
  assert.equal(lastFboBind.via, 'gl');
  assert.equal(lastFboBind.fbo, h.prevFbo);
});

test('paint-regional-mips: prevRenderTarget null restores null framebuffer via renderer.state', async () => {
  const { installPaintRegionalMips } = await loadModuleWithThree('patches/local-quality/paint-regional-mips.mjs');
  const h = createMockPaintHarness({ N: 2048, withState: true, prevRenderTarget: null });
  installPaintRegionalMips(h.MockPaintSystem);

  const paint = new h.MockPaintSystem();
  paint._initGPU();
  h.calls.bindFramebuffer.length = 0;

  h.addQuadPixels(paint, 64, 64, 96, 96);
  paint._mipRequested = true;
  paint._drawQuads();

  assert.equal(h.calls.fullRegen, 0);
  const lastFboBind = h.calls.bindFramebuffer[h.calls.bindFramebuffer.length - 1];
  assert.equal(lastFboBind.via, 'state');
  assert.equal(lastFboBind.target, h.gl.READ_FRAMEBUFFER);
  assert.equal(lastFboBind.fbo, null);
});

test('paint-regional-mips: multisampled prevRenderTarget (samples: 4) restores __webglMultisampledFramebuffer and falls back to __webglFramebuffer', async () => {
  const { installPaintRegionalMips } = await loadModuleWithThree('patches/local-quality/paint-regional-mips.mjs');

  // Case 1: samples: 4 with __webglMultisampledFramebuffer present
  const msaaRt = { id: 'msaa-rt', samples: 4 };
  const h1 = createMockPaintHarness({ N: 2048, withState: true, prevRenderTarget: msaaRt });
  installPaintRegionalMips(h1.MockPaintSystem);
  const p1 = new h1.MockPaintSystem();
  p1._initGPU();
  h1.calls.bindFramebuffer.length = 0;

  h1.addQuadPixels(p1, 64, 64, 96, 96);
  p1._mipRequested = true;
  p1._drawQuads();

  const lastFbo1 = h1.calls.bindFramebuffer[h1.calls.bindFramebuffer.length - 1];
  assert.equal(lastFbo1.via, 'state');
  assert.equal(lastFbo1.target, h1.gl.READ_FRAMEBUFFER);
  assert.equal(lastFbo1.fbo, h1.prevMsaaFbo, 'must restore __webglMultisampledFramebuffer when samples > 0');

  // Case 2: samples: 4 without __webglMultisampledFramebuffer falls back to __webglFramebuffer
  const fallbackFbo = { id: 'fallback-fbo' };
  const msaaRtFallback = { id: 'msaa-rt-fallback', samples: 4 };
  const h2 = createMockPaintHarness({
    N: 2048,
    withState: true,
    prevRenderTarget: msaaRtFallback,
    prevRenderTargetProps: { __webglFramebuffer: fallbackFbo },
  });
  installPaintRegionalMips(h2.MockPaintSystem);
  const p2 = new h2.MockPaintSystem();
  p2._initGPU();
  h2.calls.bindFramebuffer.length = 0;

  h2.addQuadPixels(p2, 64, 64, 96, 96);
  p2._mipRequested = true;
  p2._drawQuads();

  const lastFbo2 = h2.calls.bindFramebuffer[h2.calls.bindFramebuffer.length - 1];
  assert.equal(lastFbo2.via, 'state');
  assert.equal(lastFbo2.fbo, fallbackFbo, 'must fall back to __webglFramebuffer when __webglMultisampledFramebuffer is absent');
});

test('paint-regional-mips: disjoint distant tiles stay partial without full-atlas fallback, and >48 tiles fall back', async () => {
  const { installPaintRegionalMips } = await loadModuleWithThree('patches/local-quality/paint-regional-mips.mjs');
  const h = createMockPaintHarness({ N: 2048, withState: true });
  installPaintRegionalMips(h.MockPaintSystem);

  const paint = new h.MockPaintSystem();
  paint._initGPU();
  const s = paint._iwPaintRegionalMips;

  // Two splats on opposite corners of the 2048x2048 atlas: tile (0,0) and tile (7,7).
  // Old monolithic AABB would span 8x8=64 tiles and force full gl.generateMipmap!
  // Tile dirty bitset marks only 2 tiles -> partial rebuild of exactly those 2 tiles.
  h.addQuadPixels(paint, 16, 16, 48, 48);
  h.addQuadPixels(paint, 1940, 1940, 1990, 1990);
  paint._mipRequested = true;
  h.calls.copyTexSubImage2D.length = 0;
  paint._drawQuads();

  assert.equal(h.calls.fullRegen, 0, '2 disjoint corner tiles must NOT trigger full-atlas fallback');
  assert.equal(s.partial, 1);
  // Level 0 copies should be exactly (0, 0) and (1920, 1920) of size 128x128
  const level0Copies = h.calls.copyTexSubImage2D.filter(c => c.level === 0);
  assert.equal(level0Copies.length, 2);
  assert.deepEqual(level0Copies.map(c => [c.x, c.y, c.w, c.h]), [
    [0, 0, 128, 128],
    [1920, 1920, 128, 128],
  ]);

  // Exactly 48 disjoint tiles across the atlas (18.75% <= 35%): still partial!
  paint.quads = 0;
  for (let t = 0; t < 48; t++) {
    const tx = t % 16, ty = Math.floor(t / 16) * 2;
    const px = tx * 128 + 32, py = ty * 128 + 32;
    h.addQuadPixels(paint, px, py, px + 32, py + 32);
  }
  paint._mipRequested = true;
  h.calls.copyTexSubImage2D.length = 0;
  paint._drawQuads();
  assert.equal(h.calls.fullRegen, 0, '48 disjoint tiles must stay on partial path');
  assert.equal(h.calls.copyTexSubImage2D.filter(c => c.level === 0).length, 48);
  assert.equal(s.partial, 2);

  // 49 disjoint tiles (> 48): must fall back to full atlas mipmap!
  paint.quads = 0;
  for (let t = 0; t < 49; t++) {
    const tx = t % 16, ty = Math.floor(t / 16) * 2;
    const px = tx * 128 + 32, py = ty * 128 + 32;
    h.addQuadPixels(paint, px, py, px + 32, py + 32);
  }
  paint._mipRequested = true;
  paint._drawQuads();
  assert.equal(s.full, 1, '49 dirty tiles (>48) must trigger full-atlas fallback');
  assert.equal(s.dirtyCount, 0, 'bitset resets after full fallback');
});

test('paint-regional-mips: N=512 5-tile (31.25% area) stays partial and 6-tile (>35% area) triggers full fallback', async () => {
  const { installPaintRegionalMips } = await loadModuleWithThree('patches/local-quality/paint-regional-mips.mjs');
  const h = createMockPaintHarness({ N: 512, withState: true });
  installPaintRegionalMips(h.MockPaintSystem);

  const paint = new h.MockPaintSystem();
  paint._initGPU();
  const s = paint._iwPaintRegionalMips;
  assert.equal(s.size, 128, 'N=512 uses 128px tiles');
  assert.equal(s.grid, 4, 'N=512 has 4x4=16 tiles');

  // 5 tiles = 31.25% area (5 * 128^2 <= 512^2 * 0.35) -> stays partial
  for (let t = 0; t < 4; t++) {
    const px = t * 128 + 32, py = t * 128 + 32;
    h.addQuadPixels(paint, px, py, px + 16, py + 16);
  }
  h.addQuadPixels(paint, 32, 3 * 128 + 32, 48, 3 * 128 + 48); // 5th tile: (0, 3)
  paint._mipRequested = true;
  h.calls.copyTexSubImage2D.length = 0;
  paint._drawQuads();
  assert.equal(s.partial, 1, '5 tiles (31.25% area) must remain partial');
  assert.equal(s.full, 0);
  assert.equal(h.calls.copyTexSubImage2D.filter(c => c.level === 0).length, 5);

  // 6 tiles (37.5% > 35% area even though <= 16 tiles) -> triggers full fallback
  paint.quads = 0;
  for (let t = 0; t < 4; t++) {
    const px = t * 128 + 32, py = t * 128 + 32;
    h.addQuadPixels(paint, px, py, px + 16, py + 16);
  }
  h.addQuadPixels(paint, 32, 3 * 128 + 32, 48, 3 * 128 + 48); // 5th tile: (0, 3)
  h.addQuadPixels(paint, 3 * 128 + 32, 32, 3 * 128 + 48, 48); // 6th tile: (3, 0)
  paint._mipRequested = true;
  paint._drawQuads();
  assert.equal(s.full, 1, '6 tiles on N=512 (>35% area) must trigger full fallback');
  assert.equal(s.partial, 1, '6 tiles on N=512 must not increment partial counter');
  assert.equal(paint._mipRequested, true, 'native full mipmap request remains active on fallback');
  assert.equal(s.dirtyCount, 0);
});

test('paint-regional-mips: dryMesh per-triangle tracking marks interior tiles and disjoint drying rects accurately', async () => {
  const { installPaintRegionalMips } = await loadModuleWithThree('patches/local-quality/paint-regional-mips.mjs');
  const h = createMockPaintHarness({ N: 2048, withState: true });
  installPaintRegionalMips(h.MockPaintSystem);

  const paint = new h.MockPaintSystem();
  paint._initGPU();
  const s = paint._iwPaintRegionalMips;

  // Two disjoint drying quads: tile (0,0) and tile (7,7), 2 triangles each = 12 vertices
  const verts = [];
  const pushQuad = (x0, y0, x1, y1) => {
    const nx0 = (x0 / 2048) * 2 - 1, nx1 = (x1 / 2048) * 2 - 1;
    const ny0 = (y0 / 2048) * 2 - 1, ny1 = (y1 / 2048) * 2 - 1;
    verts.push(nx0, ny0, 0, nx1, ny0, 0, nx1, ny1, 0, nx0, ny0, 0, nx1, ny1, 0, nx0, ny1, 0);
  };
  pushQuad(32, 32, 96, 96);
  pushQuad(1940, 1940, 2000, 2000);

  const posAttr = new THREE.BufferAttribute(new Float32Array(verts), 3);
  paint.dryMesh = {
    visible: true,
    geometry: {
      attributes: { position: posAttr },
      index: null,
      drawRange: { count: 12 },
    },
  };
  paint._mipRequested = true;
  h.calls.copyTexSubImage2D.length = 0;
  paint._drawQuads();

  assert.equal(s.partial, 1);
  assert.equal(s.full, 0);
  const level0Copies = h.calls.copyTexSubImage2D.filter(c => c.level === 0);
  assert.deepEqual(level0Copies.map(c => [c.x, c.y]), [[0, 0], [1920, 1920]]);
});

test('paint-regional-mips: indexed dryMesh marks exact tiles via geometry.index', async () => {
  const { installPaintRegionalMips } = await loadModuleWithThree('patches/local-quality/paint-regional-mips.mjs');
  const h = createMockPaintHarness({ N: 2048, withState: true });
  installPaintRegionalMips(h.MockPaintSystem);

  const paint = new h.MockPaintSystem();
  paint._initGPU();
  const s = paint._iwPaintRegionalMips;

  const toNdc = (px) => (px / 2048) * 2 - 1;
  // 8 vertices: quad A in tile (1, 0) [300..360, 40..100], quad B in tile (6, 7) [1600..1660, 1840..1900]
  const positions = new Float32Array([
    toNdc(300), toNdc(40), 0,
    toNdc(360), toNdc(40), 0,
    toNdc(360), toNdc(100), 0,
    toNdc(300), toNdc(100), 0,
    toNdc(1600), toNdc(1840), 0,
    toNdc(1660), toNdc(1840), 0,
    toNdc(1660), toNdc(1900), 0,
    toNdc(1600), toNdc(1900), 0,
  ]);
  const indices = new Uint16Array([
    0, 1, 2, 0, 2, 3,
    4, 5, 6, 4, 6, 7,
  ]);
  paint.dryMesh = {
    visible: true,
    geometry: {
      attributes: { position: new THREE.BufferAttribute(positions, 3) },
      index: new THREE.BufferAttribute(indices, 1),
      drawRange: { count: 12 },
    },
  };
  paint._mipRequested = true;
  h.calls.copyTexSubImage2D.length = 0;
  paint._drawQuads();

  assert.equal(s.partial, 1);
  assert.equal(s.full, 0);
  const level0Copies = h.calls.copyTexSubImage2D.filter(c => c.level === 0);
  assert.deepEqual(level0Copies.map(c => [c.x, c.y]), [[256, 0], [1536, 1792]]);
});

test('paint-regional-mips: invalid dryMesh drawRange.count triggers forceFull fallback', async () => {
  const { installPaintRegionalMips } = await loadModuleWithThree('patches/local-quality/paint-regional-mips.mjs');
  const posAttr = new THREE.BufferAttribute(new Float32Array([
    -0.9, -0.9, 0, -0.8, -0.9, 0, -0.8, -0.8, 0,
    -0.9, -0.9, 0, -0.8, -0.8, 0, -0.9, -0.8, 0,
  ]), 3);

  for (const badCount of [4, -3, Number.NaN]) {
    const h = createMockPaintHarness({ N: 2048, withState: true });
    installPaintRegionalMips(h.MockPaintSystem);
    const paint = new h.MockPaintSystem();
    paint._initGPU();
    const s = paint._iwPaintRegionalMips;

    paint.dryMesh = {
      visible: true,
      geometry: {
        attributes: { position: posAttr },
        index: null,
        drawRange: { count: badCount },
      },
    };
    paint._mipRequested = true;
    paint._drawQuads();

    assert.equal(s.full, 1, `drawRange.count=${badCount} must fall back to full mipmap rebuild`);
    assert.equal(s.partial, 0, `drawRange.count=${badCount} must not run partial update`);
    assert.equal(paint._mipRequested, true, `drawRange.count=${badCount} leaves native full mipmap request active`);
    assert.equal(s.forceFull, false, `drawRange.count=${badCount} resets forceFull after full fallback`);
  }
});

test('grade-output-fusion: toggles on extraPass.enabled, syncs _fsQuad.material and toneMapping/colorSpace defines, preserves passes & disposes both materials', async () => {
  const fusion = await loadModuleWithThree('patches/local-quality/grade-output-fusion.mjs');
  const { setupGradeOutputFusion, syncGradeOutputFusion, disposeGradeOutputFusion } = fusion;

  const linearFragment = `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      gl_FragColor = c;
    }
  `;
  let linearDisposed = 0;
  const uniforms = { tDiffuse: { value: null }, uExposure: { value: 1.0 } };
  const linearMat = {
    uniforms,
    fragmentShader: linearFragment,
    dispose() { linearDisposed++; },
  };
  const gradePass = { uniforms, material: linearMat, _fsQuad: { material: linearMat }, enabled: true };
  const outputPass = { enabled: true };
  const extraPass = { enabled: false };
  const passes = [{ name: 'render' }, gradePass, extraPass, outputPass];
  const renderer = {
    toneMapping: THREE.NeutralToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
    toneMappingExposure: 1.0,
  };
  const owner = { renderer, grade: gradePass, outputPass, extraPass, composer: { passes } };

  assert.equal(setupGradeOutputFusion(owner), true);
  assert.equal(owner._gradeLinearMat, linearMat);
  assert.ok(owner._gradeOutputMat, 'fused RawShaderMaterial created');
  assert.equal(owner._gradeOutputMat.isRawShaderMaterial, true);
  assert.equal(owner._gradeOutputMat.uniforms, uniforms, 'fused material shares exact uniforms object');
  assert.equal(uniforms.toneMappingExposure.value, 1.0);
  assert.ok(owner._gradeOutputMat.fragmentShader.includes('#include <tonemapping_pars_fragment>'));
  assert.ok(owner._gradeOutputMat.fragmentShader.includes('#include <colorspace_pars_fragment>'));
  assert.ok(owner._gradeOutputMat.fragmentShader.includes('NeutralToneMapping'));
  assert.ok(owner._gradeOutputMat.fragmentShader.includes('sRGBTransferOETF'));

  // Initial state: extraPass.enabled === false -> fused
  assert.equal(gradePass.material, owner._gradeOutputMat);
  assert.equal(gradePass._fsQuad.material, owner._gradeOutputMat, '_fsQuad.material must switch to fused material');
  assert.equal(outputPass.enabled, false);
  assert.deepEqual({ ...owner._gradeOutputMat.defines }, { SRGB_TRANSFER: '', NEUTRAL_TONE_MAPPING: '' });
  assert.equal(owner.composer.passes, passes, 'composer.passes array identity preserved');
  assert.equal(owner.composer.passes.length, 4);

  // Unchanged toneMapping / outputColorSpace should not bump material.version
  const v0 = owner._gradeOutputMat.version;
  renderer.toneMappingExposure = 1.25;
  assert.equal(owner._syncGradeOutputFusion(), true);
  assert.equal(uniforms.toneMappingExposure.value, 1.25);
  assert.equal(owner._gradeOutputMat.version, v0);

  // Dynamic toneMapping & outputColorSpace change updates defines and bumps material.version (needsUpdate = true)
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  syncGradeOutputFusion(owner);
  assert.deepEqual({ ...owner._gradeOutputMat.defines }, { ACES_FILMIC_TONE_MAPPING: '' });
  assert.equal(owner._gradeOutputMat.version, v0 + 1);

  // Restore Neutral + SRGB
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  syncGradeOutputFusion(owner);
  assert.deepEqual({ ...owner._gradeOutputMat.defines }, { SRGB_TRANSFER: '', NEUTRAL_TONE_MAPPING: '' });
  assert.equal(owner._gradeOutputMat.version, v0 + 2);

  // Enable extraPass (ScreenFX): switches back to linear Grade + enabled OutputPass
  extraPass.enabled = true;
  assert.equal(syncGradeOutputFusion(owner), false);
  assert.equal(gradePass.material, linearMat);
  assert.equal(gradePass._fsQuad.material, linearMat, '_fsQuad.material must switch back to linearMat');
  assert.equal(outputPass.enabled, true);
  assert.equal(owner.composer.passes, passes, 'composer.passes identity preserved on unfuse');

  // Disable extraPass again: re-fuses
  extraPass.enabled = false;
  assert.equal(syncGradeOutputFusion(owner), true);
  assert.equal(gradePass.material, owner._gradeOutputMat);
  assert.equal(gradePass._fsQuad.material, owner._gradeOutputMat, '_fsQuad.material must re-fuse');
  assert.equal(outputPass.enabled, false);

  // Dispose: simulates _disposeComposer where grade.dispose() disposes active material
  let fusedDisposed = 0;
  const origFusedDispose = owner._gradeOutputMat.dispose.bind(owner._gradeOutputMat);
  owner._gradeOutputMat.dispose = () => { fusedDisposed++; origFusedDispose(); };

  gradePass.material.dispose(); // active is _gradeOutputMat
  disposeGradeOutputFusion(owner, { gradeDisposed: true });
  assert.equal(fusedDisposed, 1, 'fused material disposed exactly once');
  assert.equal(linearDisposed, 1, 'linear material disposed exactly once');
  assert.equal(owner._gradeLinearMat, null);
  assert.equal(owner._gradeOutputMat, null);
});

test('grade-output-fusion: unfused disposal (extraPass.enabled === true) and !gradeDisposed clear grade & _fsQuad materials', async () => {
  const { setupGradeOutputFusion, disposeGradeOutputFusion } = await loadModuleWithThree('patches/local-quality/grade-output-fusion.mjs');
  const linearFragment = `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      gl_FragColor = c;
    }
  `;

  // Case 1: unfused disposal with gradeDisposed: true (active material is linearMat)
  {
    let linearDisposed = 0, fusedDisposed = 0;
    const uniforms = { tDiffuse: { value: null }, uExposure: { value: 1.0 } };
    const linearMat = { uniforms, fragmentShader: linearFragment, dispose() { linearDisposed++; } };
    const gradePass = { uniforms, material: linearMat, _fsQuad: { material: linearMat }, enabled: true };
    const outputPass = { enabled: true };
    const extraPass = { enabled: true };
    const owner = {
      renderer: { toneMapping: THREE.NeutralToneMapping, outputColorSpace: THREE.SRGBColorSpace, toneMappingExposure: 1.0 },
      grade: gradePass,
      outputPass,
      extraPass,
    };

    assert.equal(setupGradeOutputFusion(owner), true);
    assert.equal(gradePass.material, linearMat);
    assert.equal(gradePass._fsQuad.material, linearMat);
    assert.equal(outputPass.enabled, true);

    const origFusedDispose = owner._gradeOutputMat.dispose.bind(owner._gradeOutputMat);
    owner._gradeOutputMat.dispose = () => { fusedDisposed++; origFusedDispose(); };

    gradePass.material.dispose(); // active is linearMat
    disposeGradeOutputFusion(owner, { gradeDisposed: true });
    assert.equal(linearDisposed, 1, 'linearMat disposed once when active and unfused');
    assert.equal(fusedDisposed, 1, 'fusedMat disposed once when inactive and unfused');
    assert.equal(owner._gradeLinearMat, null);
    assert.equal(owner._gradeOutputMat, null);
  }

  // Case 2: !gradeDisposed clears both grade.material and grade._fsQuad.material so neither points to disposed materials
  {
    let linearDisposed = 0, fusedDisposed = 0;
    const uniforms = { tDiffuse: { value: null }, uExposure: { value: 1.0 } };
    const linearMat = { uniforms, fragmentShader: linearFragment, dispose() { linearDisposed++; } };
    const gradePass = { uniforms, material: linearMat, _fsQuad: { material: linearMat }, enabled: true };
    const outputPass = { enabled: true };
    const extraPass = { enabled: false };
    const owner = {
      renderer: { toneMapping: THREE.NeutralToneMapping, outputColorSpace: THREE.SRGBColorSpace, toneMappingExposure: 1.0 },
      grade: gradePass,
      outputPass,
      extraPass,
    };

    assert.equal(setupGradeOutputFusion(owner), true);
    const origFusedDispose = owner._gradeOutputMat.dispose.bind(owner._gradeOutputMat);
    owner._gradeOutputMat.dispose = () => { fusedDisposed++; origFusedDispose(); };

    disposeGradeOutputFusion(owner, { gradeDisposed: false });
    assert.equal(linearDisposed, 1);
    assert.equal(fusedDisposed, 1);
    assert.equal(gradePass.material, null, 'grade.material cleared when !gradeDisposed');
    assert.equal(gradePass._fsQuad.material, null, 'grade._fsQuad.material cleared when !gradeDisposed');
  }
});

test('grade-output-fusion: buildFusedFragmentShader negative guards reject missing, duplicate, or non-string gl_FragColor = c;', async () => {
  const { buildFusedFragmentShader, setupGradeOutputFusion } = await loadModuleWithThree('patches/local-quality/grade-output-fusion.mjs');

  assert.equal(buildFusedFragmentShader(null), null);
  assert.equal(buildFusedFragmentShader(123), null);
  assert.equal(buildFusedFragmentShader('void main() { gl_FragColor = vec4(1.0); }'), null);
  assert.equal(
    buildFusedFragmentShader('void main() { vec4 c = vec4(1.0); gl_FragColor = c; gl_FragColor = c; }'),
    null,
  );

  // setupGradeOutputFusion must abort cleanly and leave gradePass intact on invalid shader
  const uniforms = { tDiffuse: { value: null } };
  const linearMat = { uniforms, fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }' };
  const gradePass = { uniforms, material: linearMat, _fsQuad: { material: linearMat }, enabled: true };
  const outputPass = { enabled: true };
  const owner = {
    renderer: { toneMapping: THREE.NeutralToneMapping, outputColorSpace: THREE.SRGBColorSpace, toneMappingExposure: 1.0 },
    grade: gradePass,
    outputPass,
    extraPass: { enabled: false },
    _gradeOutputMat: { stale: true },
    _gradeOutputState: { outputColorSpace: 'stale', toneMapping: -1 },
    _syncGradeOutputFusion: () => true,
  };

  assert.equal(setupGradeOutputFusion(owner), false);
  assert.equal(owner._gradeLinearMat, linearMat);
  assert.equal(owner._gradeOutputMat, null);
  assert.equal(owner._gradeOutputState, null);
  assert.equal(owner._syncGradeOutputFusion, null);
  assert.equal(gradePass.material, linearMat);
  assert.equal(gradePass._fsQuad.material, linearMat);
  assert.equal(outputPass.enabled, true);
});

test('full adaptBuildSource composition for src/core/renderer.js wires grade-output-fusion cleanly and registers identity/preload', () => {
  const raw = fs.readFileSync(path.join(UPSTREAM, 'src/core/renderer.js'), 'utf8');
  const composed = adaptBuildSource('src/core/renderer.js', raw);

  assert.ok(composed.includes("from '../../patches/local-quality/grade-output-fusion.mjs'"));
  assert.ok(composed.includes('this.outputPass = new OutputPass();'));
  assert.ok(composed.includes('setupGradeOutputFusion(this);'));
  assert.ok(composed.includes('this._syncGradeOutputFusion?.();'));
  assert.ok(composed.includes('disposeGradeOutputFusion(this, { gradeDisposed: true });'));
  // Existing adapters remain intact
  assert.ok(composed.includes('installPausedFrameRetention(Renderer);'));
  assert.ok(composed.includes('installHalfResGtao(ao, { basePdRadius: 6 });'));
  assert.ok(composed.includes('configureComposerColorTargets(THREE, composer, composerColorTarget);'));
  assert.ok(composed.includes('if (uExposure != 1.0) c.rgb *= uExposure;'));
  assert.ok(composed.includes('_iwComposerPass = true;'));
  // _syncGradeOutputFusion runs before composer.render()
  assert.ok(composed.indexOf('this._syncGradeOutputFusion?.();') < composed.indexOf('this.composer.render();'));

  // Registered in qualityIdentity() and scripts/build-inkwave.mjs deferredIntegrationPreloads
  const id = qualityIdentity();
  assert.equal(typeof id['grade-output-fusion.mjs'], 'string');
  assert.equal(id['grade-output-fusion.mjs'].length, 64);

  const buildScript = fs.readFileSync(path.join(ROOT, 'scripts/build-inkwave.mjs'), 'utf8');
  assert.ok(buildScript.includes("'patches/local-quality/grade-output-fusion.mjs'"));
});

test('paint-regional-mips: _regenerateMipmaps clears forceFull when visible and preserves it when hidden', async () => {
  const mockDocument = { hidden: true };
  const { installPaintRegionalMips } = await loadModuleWithThree('patches/local-quality/paint-regional-mips.mjs', { document: mockDocument });
  const h = createMockPaintHarness({ N: 2048 });
  installPaintRegionalMips(h.MockPaintSystem);
  const ps = new h.MockPaintSystem();
  ps._initGPU();
  const state = ps._iwPaintRegionalMips;
  assert.ok(state, 'regional mip state allocated');
  // Simulate forceFull triggered on a draw without _mipRequested
  state.forceFull = true;
  mockDocument.hidden = true;
  ps._regenerateMipmaps();
  assert.equal(state.forceFull, true, 'hidden tab preserves forceFull');

  mockDocument.hidden = false;
  ps._regenerateMipmaps();
  assert.equal(state.forceFull, false, 'visible full rebuild clears forceFull');
  // Subsequent small splat can now take the partial path again
  h.addQuadPixels(ps, 300, 550, 340, 590);
  ps._mipRequested = true;
  const partialBefore = state.partial;
  ps._drawQuads();
  assert.equal(state.partial, partialBefore + 1, 'partial mip rebuild resumes after _regenerateMipmaps clears forceFull');
  ps.dispose();
});

test('grade-output-fusion: fuses OutputPass into ScreenFX (extraPass) when active, syncs TAPS/defines, and preserves ScreenFX linear material on dispose', async () => {
  const { buildExtraOutputFragmentShader, setupGradeOutputFusion, syncGradeOutputFusion, disposeGradeOutputFusion } =
    await loadModuleWithThree('patches/local-quality/grade-output-fusion.mjs');

  // Verify real upstream ScreenFX FRAG anchor matches uniquely
  const screenFxSrc = fs.readFileSync(path.join(UPSTREAM, 'src/fx/screenfx.js'), 'utf8');
  const fragMatch = screenFxSrc.match(/const FRAG = \/\* glsl \*\/`([\s\S]*?)`;/);
  assert.ok(fragMatch, 'upstream screenfx.js FRAG found');
  const realFused = buildExtraOutputFragmentShader(fragMatch[1]);
  assert.ok(realFused && realFused.includes('NeutralToneMapping') && realFused.includes('sRGBTransferOETF'), 'real ScreenFX FRAG fuses cleanly');
  assert.ok(realFused.includes('#include <tonemapping_pars_fragment>'), 'includes tonemapping_pars_fragment once');
  assert.ok(!realFused.includes('#include <colorspace_pars_fragment>'), 'must not duplicate ShaderMaterial auto-injected colorspace_pars_fragment');
  assert.ok(!realFused.startsWith('precision '), 'must not duplicate ShaderMaterial auto-injected precision');

  const gradeLinearFragment = `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      gl_FragColor = c;
    }
  `;
  const extraLinearFragment = `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      gl_FragColor = vec4(col, 1.0);
    }
  `;
  let extraLinearDisposed = 0;
  const gradeUniforms = { tDiffuse: { value: null } };
  const gradeLinearMat = { uniforms: gradeUniforms, fragmentShader: gradeLinearFragment, dispose() {} };
  const gradePass = { uniforms: gradeUniforms, material: gradeLinearMat, _fsQuad: { material: gradeLinearMat }, enabled: true };

  const extraUniforms = { tDiffuse: { value: null }, uSpeed: { value: 0.5 } };
  const extraLinearMat = {
    uniforms: extraUniforms,
    defines: { TAPS: 8 },
    fragmentShader: extraLinearFragment,
    dispose() { extraLinearDisposed++; },
  };
  const extraPass = { uniforms: extraUniforms, material: extraLinearMat, _fsQuad: { material: extraLinearMat }, enabled: false };
  const outputPass = { enabled: true };
  const renderer = {
    toneMapping: THREE.NeutralToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
    toneMappingExposure: 1.0,
  };
  const owner = { renderer, grade: gradePass, outputPass, extraPass };

  assert.equal(setupGradeOutputFusion(owner), true);
  assert.equal(gradePass.material, owner._gradeOutputMat);
  assert.equal(outputPass.enabled, false);

  // Enable ScreenFX: Grade switches to linear, ScreenFX fuses OutputPass, OutputPass stays disabled!
  extraPass.enabled = true;
  assert.equal(syncGradeOutputFusion(owner), true);
  assert.equal(gradePass.material, gradeLinearMat);
  assert.ok(owner._extraOutputMat, 'fused ScreenFXOutputShader created');
  assert.equal(owner._extraOutputMat.isShaderMaterial, true, 'must be ShaderMaterial so WebGL2 upgrades fwidth/dFdx/dFdy to GLSL3');
  assert.notEqual(owner._extraOutputMat.isRawShaderMaterial, true, 'must NOT be RawShaderMaterial');
  assert.equal(owner._extraOutputMat.toneMapped, false, 'toneMapped: false prevents duplicate tonemapping_pars_fragment');
  assert.equal(extraPass.material, owner._extraOutputMat);
  assert.equal(extraPass._fsQuad.material, owner._extraOutputMat);
  assert.equal(owner._extraOutputMat.uniforms, extraUniforms, 'shares exact ScreenFX uniforms object');
  assert.equal(extraUniforms.toneMappingExposure.value, 1.0);
  assert.equal(outputPass.enabled, false, 'OutputPass remains disabled when ScreenFX is fused');
  assert.deepEqual({ ...owner._extraOutputMat.defines }, { TAPS: 8, SRGB_TRANSFER: '', NEUTRAL_TONE_MAPPING: '' });

  // Dynamic TAPS and exposure change propagates without breaking fusion
  const v0 = owner._extraOutputMat.version;
  extraLinearMat.defines.TAPS = 6;
  renderer.toneMappingExposure = 1.15;
  syncGradeOutputFusion(owner);
  assert.equal(extraUniforms.toneMappingExposure.value, 1.15);
  assert.deepEqual({ ...owner._extraOutputMat.defines }, { TAPS: 6, SRGB_TRANSFER: '', NEUTRAL_TONE_MAPPING: '' });
  assert.equal(owner._extraOutputMat.version, v0 + 1);

  // Disabling ScreenFX restores ScreenFX linear material and re-fuses Grade+Output
  extraPass.enabled = false;
  assert.equal(syncGradeOutputFusion(owner), true);
  assert.equal(extraPass.material, extraLinearMat);
  assert.equal(extraPass._fsQuad.material, extraLinearMat);
  assert.equal(gradePass.material, owner._gradeOutputMat);
  assert.equal(outputPass.enabled, false);

  // Re-enable and dispose composer fusion: ScreenFX linearMat must NOT be disposed (ScreenFX owns it), fusedMat IS disposed
  extraPass.enabled = true;
  syncGradeOutputFusion(owner);
  let extraFusedDisposed = 0;
  const origExtraFusedDispose = owner._extraOutputMat.dispose.bind(owner._extraOutputMat);
  owner._extraOutputMat.dispose = () => { extraFusedDisposed++; origExtraFusedDispose(); };

  disposeGradeOutputFusion(owner, { gradeDisposed: true });
  assert.equal(extraFusedDisposed, 1, 'fused ScreenFX material disposed once');
  assert.equal(extraLinearDisposed, 0, 'ScreenFX-owned linear material must not be disposed by composer');
  assert.equal(extraPass.material, extraLinearMat, 'ScreenFX material restored to linearMat before composer teardown');
  assert.equal(extraPass._fsQuad.material, extraLinearMat);
  assert.equal(owner._extraOutputMat, null);
});

test('grade-output-fusion: fuses Grade+ScreenFX+Out into 1 pass on single-tap frames and splits Grade out on multi-tap/refraction frames', async () => {
  const { buildExtraGradeOutputFragmentShader, setupGradeOutputFusion, syncGradeOutputFusion, disposeGradeOutputFusion } =
    await loadModuleWithThree('patches/local-quality/grade-output-fusion.mjs');

  const screenFxSrc = fs.readFileSync(path.join(UPSTREAM, 'src/fx/screenfx.js'), 'utf8');
  const fragMatch = screenFxSrc.match(/const FRAG = \/\* glsl \*\/`([\s\S]*?)`;/);
  assert.ok(fragMatch, 'upstream screenfx.js FRAG found');
  const realGradeFused = buildExtraGradeOutputFragmentShader(fragMatch[1]);
  assert.ok(realGradeFused, 'real ScreenFX FRAG fuses Grade+ScreenFX+Out cleanly');
  assert.ok(realGradeFused.includes('col = iwApplyGrade(sceneTap(uv, ca), uv);'));
  assert.ok(realGradeFused.includes('#include <tonemapping_pars_fragment>'));
  assert.ok(!realGradeFused.includes('#include <colorspace_pars_fragment>'));
  assert.ok(!realGradeFused.startsWith('precision '));

  const gradeUniforms = {
    tDiffuse: { value: null },
    uSat: { value: 1.1 },
    uVib: { value: 0.12 },
    uContrast: { value: 1.09 },
    uShadowTint: { value: new THREE.Vector3(0.92, 0.97, 1.1) },
    uHighTint: { value: new THREE.Vector3(1.035, 1.0, 0.955) },
    uLift: { value: 0.0 },
    uExposure: { value: 0.9 },
    uVignette: { value: 0.2 },
    uHurt: { value: 0.0 },
    uFlash: { value: 0.0 },
    uAspect: { value: 1.6 },
  };
  const gradeLinearMat = {
    uniforms: gradeUniforms,
    fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main() { vec4 c = texture2D(tDiffuse, vUv); gl_FragColor = c; }',
    dispose() {},
  };
  const gradePass = { uniforms: gradeUniforms, material: gradeLinearMat, _fsQuad: { material: gradeLinearMat }, enabled: true };

  let extraLinearDisposed = 0;
  const extraUniforms = {
    tDiffuse: { value: null },
    uSpeed: { value: 0 },
    uBlast: { value: 0 },
    uChroma: { value: 0 },
    uLensOn: { value: 0 },
    uFlood: { value: new THREE.Vector4(0, 0, 0, 0) },
    uSwim: { value: new THREE.Vector4(1, 0.5, 0, 1) },
  };
  const extraLinearMat = {
    uniforms: extraUniforms,
    fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; vec3 sceneTap(vec2 uv, vec2 ca){return texture2D(tDiffuse,uv).rgb;} void main(){ vec2 uv=vUv; vec2 ca=vec2(0.0); vec3 col; col = sceneTap(uv, ca); gl_FragColor = vec4(col, 1.0); }',
    dispose() { extraLinearDisposed++; },
  };
  const extraPass = { uniforms: extraUniforms, material: extraLinearMat, _fsQuad: { material: extraLinearMat }, enabled: true };
  const outputPass = { enabled: true };
  const renderer = {
    toneMapping: THREE.NeutralToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
    toneMappingExposure: 1.0,
  };
  const owner = { renderer, grade: gradePass, outputPass, extraPass };

  assert.equal(setupGradeOutputFusion(owner), true);
  assert.ok(owner._extraGradeOutputMat, 'GradeScreenFXOutputShader built');
  assert.equal(owner._extraGradeOutputMat.isShaderMaterial, true);
  assert.equal(owner._extraGradeOutputMat.toneMapped, false);
  // Single-tap (uSwim only): Grade pass disabled, extraPass uses Grade+ScreenFX+Out, OutputPass disabled!
  assert.equal(gradePass.enabled, false, 'Grade pass skipped on single-tap ScreenFX');
  assert.equal(extraPass.material, owner._extraGradeOutputMat);
  assert.equal(extraPass._fsQuad.material, owner._extraGradeOutputMat);
  assert.equal(outputPass.enabled, false);
  // Shared uniform references stay live
  gradeUniforms.uHurt.value = 0.42;
  assert.equal(owner._extraGradeOutputMat.uniforms.gHurt.value, 0.42);
  assert.equal(owner._extraGradeOutputMat.uniforms.tDiffuse, extraUniforms.tDiffuse);

  // Multi-tap (uSpeed / uBlast / uChroma / uLensOn / uFlood): splits Grade back out to its own pass
  for (const [label, set, clear] of [
    ['uSpeed', () => { extraUniforms.uSpeed.value = 0.4; }, () => { extraUniforms.uSpeed.value = 0; }],
    ['uBlast', () => { extraUniforms.uBlast.value = 0.5; }, () => { extraUniforms.uBlast.value = 0; }],
    ['uChroma', () => { extraUniforms.uChroma.value = 0.2; }, () => { extraUniforms.uChroma.value = 0; }],
    ['uLensOn', () => { extraUniforms.uLensOn.value = 1; }, () => { extraUniforms.uLensOn.value = 0; }],
    ['uFlood', () => { extraUniforms.uFlood.value.w = 0.6; }, () => { extraUniforms.uFlood.value.w = 0; }],
  ]) {
    set();
    syncGradeOutputFusion(owner);
    assert.equal(gradePass.enabled, true, `Grade pass re-enabled during ${label}`);
    assert.equal(extraPass.material, owner._extraOutputMat, `ScreenFX+Out used during ${label}`);
    assert.equal(outputPass.enabled, false, `OutputPass stays disabled during ${label}`);
    clear();
    syncGradeOutputFusion(owner);
    assert.equal(gradePass.enabled, false, `Grade pass re-fused after ${label} clears`);
    assert.equal(extraPass.material, owner._extraGradeOutputMat);
  }

  // Dispose cleans both fused extra materials without touching ScreenFX linear material
  let outDisposed = 0, gradeOutDisposed = 0;
  const origOut = owner._extraOutputMat.dispose.bind(owner._extraOutputMat);
  const origGradeOut = owner._extraGradeOutputMat.dispose.bind(owner._extraGradeOutputMat);
  owner._extraOutputMat.dispose = () => { outDisposed++; origOut(); };
  owner._extraGradeOutputMat.dispose = () => { gradeOutDisposed++; origGradeOut(); };

  disposeGradeOutputFusion(owner, { gradeDisposed: false });
  assert.equal(outDisposed, 1);
  assert.equal(gradeOutDisposed, 1);
  assert.equal(extraLinearDisposed, 0);
  assert.equal(extraPass.material, extraLinearMat);
  assert.equal(gradePass.enabled, true);
});

test('grade-output-fusion: real ScreenFX stays fused across multi-tap/refraction and switches renderTarget1 to RGBA8 on touch without bloom', async () => {
  const { setupGradeOutputFusion, syncGradeOutputFusion } =
    await loadModuleWithThree('patches/local-quality/grade-output-fusion.mjs');

  const screenFxSrc = fs.readFileSync(path.join(UPSTREAM, 'src/fx/screenfx.js'), 'utf8');
  const fragMatch = screenFxSrc.match(/const FRAG = \/\* glsl \*\/`([\s\S]*?)`;/);
  assert.ok(fragMatch);

  const gradeUniforms = {
    tDiffuse: { value: null }, uSat: { value: 1.1 }, uVib: { value: 0.12 }, uContrast: { value: 1.09 },
    uShadowTint: { value: new THREE.Vector3(0.92, 0.97, 1.1) }, uHighTint: { value: new THREE.Vector3(1.035, 1.0, 0.955) },
    uLift: { value: 0.0 }, uExposure: { value: 0.9 }, uVignette: { value: 0.2 }, uHurt: { value: 0.0 }, uFlash: { value: 0.0 }, uAspect: { value: 1.6 },
  };
  const gradeLinearMat = { uniforms: gradeUniforms, fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main() { vec4 c = texture2D(tDiffuse, vUv); gl_FragColor = c; }', dispose() {} };
  const gradePass = { uniforms: gradeUniforms, material: gradeLinearMat, _fsQuad: { material: gradeLinearMat }, enabled: true };
  const extraUniforms = { tDiffuse: { value: null }, uSpeed: { value: 0.8 }, uBlast: { value: 0.9 }, uChroma: { value: 0.5 }, uLensOn: { value: 1 }, uFlood: { value: new THREE.Vector4(0, 0, 1, 0.7) } };
  const extraLinearMat = { uniforms: extraUniforms, fragmentShader: fragMatch[1], dispose() {} };
  const extraPass = { uniforms: extraUniforms, material: extraLinearMat, _fsQuad: { material: extraLinearMat }, enabled: true };
  const outputPass = { enabled: true };
  const rt1 = { depthBuffer: false, texture: { format: THREE.RGBAFormat, type: THREE.HalfFloatType }, dispose() {} };
  const rt2 = { depthBuffer: true, texture: { format: THREE.RGBAFormat, type: THREE.HalfFloatType }, dispose() {} };
  const owner = {
    renderer: { toneMapping: THREE.NeutralToneMapping, outputColorSpace: THREE.SRGBColorSpace, toneMappingExposure: 1.0 },
    mobile: { touch: true },
    bloom: { enabled: false },
    gtao: null,
    fxaa: { enabled: true },
    composer: { renderTarget1: rt1, renderTarget2: rt2 },
    grade: gradePass, outputPass, extraPass,
  };
  assert.equal(setupGradeOutputFusion(owner), true);
  assert.equal(owner._extraGradeCoversAll, true, 'real ScreenFX shader covers all multi-tap and refraction sites');
  assert.deepEqual([...owner._extraOutputWarmMaterials()], [owner._extraGradeOutputMat], 'loading compiles only the shader that will be drawn');
  owner._extraGradeCoversAll = false;
  assert.deepEqual([...owner._extraOutputWarmMaterials()], [owner._extraGradeOutputMat, owner._extraOutputMat]);
  owner._extraGradeCoversAll = true;
  assert.equal(gradePass.enabled, false, 'Grade pass stays disabled even during active uSpeed/uBlast/uChroma/uLensOn/uFlood');
  assert.equal(extraPass.material, owner._extraGradeOutputMat);
  assert.equal(rt1.texture.type, THREE.UnsignedByteType, 'renderTarget1 switches to 32-bit RGBA8 for FXAA input');
  assert.equal(rt2.texture.type, THREE.HalfFloatType, 'scene HDR renderTarget2 stays HalfFloatType');
  assert.equal(owner._composerPostTargetSrgb8, true);

  // Enabling bloom restores HalfFloatType on renderTarget1
  owner.bloom.enabled = true;
  syncGradeOutputFusion(owner);
  assert.equal(rt1.texture.type, THREE.HalfFloatType, 'enabling bloom restores HalfFloatType on renderTarget1');
  assert.equal(owner._composerPostTargetSrgb8, false);
});

test('paint-regional-mips: auto-reallocates after WebGL texture recreation (context restore) instead of staying disabled', async () => {
  const { installPaintRegionalMips } = await loadModuleWithThree('patches/local-quality/paint-regional-mips.mjs');
  const h = createMockPaintHarness({ N: 2048, withState: true });
  installPaintRegionalMips(h.MockPaintSystem);

  const paint = new h.MockPaintSystem();
  paint._initGPU();
  const first = paint._iwPaintRegionalMips;
  assert.ok(first, 'initial regional mips allocated');

  const newTex = { id: 'restored-atlas-tex' };
  h.renderer.properties.get(paint.rt.texture).__webglTexture = newTex;
  h.addQuadPixels(paint, 16, 16, 48, 48);
  paint._mipRequested = true;
  paint._drawQuads();

  const second = paint._iwPaintRegionalMips;
  assert.ok(second, 'regional mips must auto-reallocate on new __webglTexture');
  assert.notEqual(second, first);
  assert.equal(second.atlas, newTex);
});

test('BUG-RT1: composer-format-adapter skips rt1.dispose() when _composerPostTargetSrgb8 is active and syncPostTargetSrgb8 restores packed format', async () => {
  const { setupGradeOutputFusion, syncGradeOutputFusion } = await loadModuleWithThree('patches/local-quality/grade-output-fusion.mjs');
  let rt1Disposes = 0;
  const rt1 = {
    depthBuffer: false,
    texture: { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type },
    dispose() { rt1Disposes++; },
  };
  const rt2 = { depthBuffer: true, texture: { format: THREE.RGBAFormat, type: THREE.HalfFloatType } };
  const fxaaMat = { depthTest: true, depthWrite: true, blending: THREE.NormalBlending };
  const owner = {
    mobile: { touch: true },
    bloom: { enabled: false },
    gtao: { enabled: false },
    fxaa: { enabled: true, material: fxaaMat },
    extraPass: { enabled: false },
    outputPass: { enabled: true },
    _composerPackedCapable: true,
    _composerUsesPackedTarget: true,
    composer: { renderTarget1: rt1, renderTarget2: rt2 },
    renderer: { outputColorSpace: THREE.SRGBColorSpace, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1 },
    grade: {
      enabled: true,
      material: {
        uniforms: { tDiffuse: { value: null } },
        fragmentShader: 'void main(){ vec4 c = vec4(1.0); gl_FragColor = c; }',
      },
    },
  };
  assert.equal(setupGradeOutputFusion(owner), true);
  assert.equal(rt1Disposes, 1, 'initial switch from packed to RGBA8 disposes once');
  assert.equal(rt1.texture.type, THREE.UnsignedByteType);
  assert.equal(owner._composerPostTargetSrgb8, true);
  assert.equal(owner._gradeOutputMat.depthTest, false);
  assert.equal(owner._gradeOutputMat.depthWrite, false);
  assert.equal(owner._gradeOutputMat.blending, THREE.NoBlending);
  assert.equal(fxaaMat.depthTest, false);
  assert.equal(fxaaMat.depthWrite, false);
  assert.equal(fxaaMat.blending, THREE.NoBlending);

  owner.fxaa.enabled = false;
  syncGradeOutputFusion(owner);
  assert.equal(owner._composerPostTargetSrgb8, false);
  assert.equal(rt1.texture.format, THREE.RGBFormat);
  assert.equal(rt1.texture.type, THREE.UnsignedInt101111Type);
});

test('reviewed-hotpaths-20261107: level, physics, environment, levelMaterial, and inkShading compose cleanly', async () => {
  const { adaptBuildSource } = await import('../../../scripts/inkwave-source-composition.mjs');
  for (const rel of [
    'src/world/level.js',
    'src/game/physics.js',
    'src/world/environment.js',
    'src/world/levelMaterial.js',
    'src/world/inkShading.js',
    'src/core/renderer.js',
  ]) {
    const raw = fs.readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8');
    const out = adaptBuildSource(rel, raw);
    assert.ok(out.length > 0, rel + ' composed');
    if (rel === 'src/world/level.js') assert.ok(out.includes('if (x0 === x1 && z0 === z1)'));
    if (rel === 'src/game/physics.js') assert.ok(out.includes('camCands'));
    if (rel === 'src/world/environment.js') assert.ok(out.includes('this.sea.renderOrder = (!this._marina'));
    if (rel === 'src/world/levelMaterial.js') assert.ok(out.includes('if ( material.clearcoat > 0.0 ) clearcoatRadiance'));
    if (rel === 'src/world/inkShading.js') {
      const reflections = out.slice(out.indexOf('// stylised wet reflections:'), out.indexOf('// after lights_fragment_end:'));
      const derivative = reflections.indexOf('fwidth(rel)');
      const tintGuard = reflections.indexOf('if (gInk > 0.0 || gWake > 0.0) {');
      assert.ok(derivative >= 0 && tintGuard > derivative, 'evaluate derivatives before the fragment-dependent tint guard');
      assert.ok(!out.includes('if (gInk > 0.0)\n  // stylised wet reflections:'), 'no competing outer branch');
    }
    if (rel === 'src/core/renderer.js') assert.ok(out.includes('if (!this._composerPostTargetSrgb8) updateComposerTargetPrecision'));
  }
});

test('PP-03: FXAA luma-in-alpha handshake toggles cleanly on fxaa.enabled and FXAAShader precomputes diagonal UVs', async () => {
  const THREE = await loadModuleWithThree('inkwave-public/vendor/three/build/three.module.js');
  const { setupGradeOutputFusion, syncGradeOutputFusion, disposeGradeOutputFusion, buildOutputDefines } = await loadModuleWithThree('patches/local-quality/grade-output-fusion.mjs');
  const rendererSrc = fs.readFileSync(path.join(UPSTREAM, 'src/core/renderer.js'), 'utf8');
  assert.ok(rendererSrc.includes('varying vec4 vUvDiag0;'), 'FXAAShader declares vUvDiag0');
  assert.ok(rendererSrc.includes('varying vec4 vUvDiag1;'), 'FXAAShader declares vUvDiag1');
  assert.ok(rendererSrc.includes('#ifdef FXAA_LUMA_ALPHA'), 'FXAAShader supports FXAA_LUMA_ALPHA');
  assert.ok(rendererSrc.includes('float lM = cM.a;'), 'FXAAShader reads center luma from alpha');

  const r = { outputColorSpace: THREE.SRGBColorSpace, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1.0 };
  assert.equal('FXAA_LUMA_ALPHA' in buildOutputDefines(r, false), false);
  assert.equal(buildOutputDefines(r, true).FXAA_LUMA_ALPHA, '');

  const screenFxSrc = fs.readFileSync(path.join(UPSTREAM, 'src/fx/screenfx.js'), 'utf8');
  const screenFxFrag = screenFxSrc.match(/const FRAG = \/\* glsl \*\/`([\s\S]*?)`;/)?.[1];
  const gradeUniforms = {
    tDiffuse: { value: null },
    uSat: { value: 1.08 }, uVib: { value: 0.12 }, uContrast: { value: 1.07 },
    uShadowTint: { value: new THREE.Vector3(0.975, 0.99, 1.035) },
    uHighTint: { value: new THREE.Vector3(1.025, 1.0, 0.972) },
    uLift: { value: 0 }, uExposure: { value: 1.0 }, uVignette: { value: 0.22 },
    uHurt: { value: 0 }, uFlash: { value: 0 }, uAspect: { value: 1.6 },
  };
  const owner = {
    renderer: r,
    grade: { enabled: true, uniforms: gradeUniforms, material: { uniforms: gradeUniforms, fragmentShader: 'void main(){ vec4 c = vec4(1.0); gl_FragColor = c; }', dispose() {} } },
    extraPass: {
      enabled: false,
      uniforms: { uSpeed: { value: 0 }, uBlast: { value: 0 }, uChroma: { value: 0 }, uLensOn: { value: 0 }, uFlood: { value: { w: 0 } } },
      material: { fragmentShader: screenFxFrag, defines: { TAPS: 4 }, dispose() {} },
    },
    outputPass: { enabled: true },
    fxaa: { enabled: true, material: { depthTest: false, depthWrite: false, blending: THREE.NoBlending, defines: {}, needsUpdate: false } },
  };

  assert.equal(setupGradeOutputFusion(owner), true);
  assert.equal(owner._gradeOutputMat.defines.FXAA_LUMA_ALPHA, '');
  assert.equal(owner.fxaa.material.defines.FXAA_LUMA_ALPHA, '');
  assert.ok(owner._gradeOutputMat.fragmentShader.includes('gl_FragColor.a = dot( gl_FragColor.rgb, vec3( 0.299, 0.587, 0.114 ) );'));
  assert.ok(owner._gradeOutputMat.fragmentShader.includes('gl_FragColor.a = 1.0;'));

  // Enabling ScreenFX keeps FXAA_LUMA_ALPHA on Grade+ScreenFX+Out and FXAA.
  owner.extraPass.enabled = true;
  syncGradeOutputFusion(owner);
  assert.equal(owner._extraGradeOutputMat.defines.FXAA_LUMA_ALPHA, '');
  assert.equal(owner.fxaa.material.defines.FXAA_LUMA_ALPHA, '');

  // Disabling FXAA removes FXAA_LUMA_ALPHA so canvas stays opaque (a = 1.0).
  owner.fxaa.enabled = false;
  owner.fxaa.material.needsUpdate = false;
  syncGradeOutputFusion(owner);
  assert.equal('FXAA_LUMA_ALPHA' in owner._extraGradeOutputMat.defines, false);
  assert.equal('FXAA_LUMA_ALPHA' in owner.fxaa.material.defines, false);
  assert.equal(owner.fxaa.material.needsUpdate, true);

  // Re-enabling FXAA restores FXAA_LUMA_ALPHA, and dispose removes it cleanly.
  owner.fxaa.enabled = true;
  syncGradeOutputFusion(owner);
  assert.equal(owner.fxaa.material.defines.FXAA_LUMA_ALPHA, '');
  disposeGradeOutputFusion(owner);
  assert.equal('FXAA_LUMA_ALPHA' in owner.fxaa.material.defines, false);
});

test('grade-output-fusion: two owners sharing extraPass resolve canonical linear material without double-fusing tonemapping_pars_fragment', async () => {
  const {
    buildExtraOutputFragmentShader,
    setupGradeOutputFusion,
    syncGradeOutputFusion,
    disposeGradeOutputFusion,
  } = await loadModuleWithThree('patches/local-quality/grade-output-fusion.mjs');
  const screenfxRaw = fs.readFileSync(new URL('../../../inkwave-public/src/fx/screenfx.js', import.meta.url), 'utf8');
  const fsMatch = screenfxRaw.match(/const FRAG = \/\* glsl \*\/`([\s\S]*?)`;/);
  assert.ok(fsMatch, 'extracted real ScreenFX fragmentShader');
  const realFragment = fsMatch[1];
  const fusedOnce = buildExtraOutputFragmentShader(realFragment);
  assert.ok(fusedOnce, 'first fusion succeeds');
  assert.equal(buildExtraOutputFragmentShader(fusedOnce), null, 'already-fused shader is rejected');

  const linearExtraMat = {
    fragmentShader: realFragment,
    vertexShader: 'void main(){ gl_Position = vec4(0.0); }',
    defines: { TAPS: 5 },
    uniforms: {
      tDiffuse: { value: null },
      uSpeed: { value: 0 },
      uBlast: { value: 0 },
      uChroma: { value: 0 },
      uLensOn: { value: 0 },
      uFlood: { value: { w: 0 } },
    },
    disposed: false,
    dispose() { this.disposed = true; },
  };
  const sharedExtraPass = {
    enabled: true,
    material: linearExtraMat,
    uniforms: linearExtraMat.uniforms,
    _fsQuad: { material: linearExtraMat },
  };

  const makeOwner = () => {
    const gradeUniforms = {
      tDiffuse: { value: null },
      uSat: { value: 1 }, uVib: { value: 0 }, uContrast: { value: 1 },
      uShadowTint: { value: [1, 1, 1] }, uHighTint: { value: [1, 1, 1] },
      uLift: { value: 0 }, uExposure: { value: 1 }, uVignette: { value: 0 },
      uHurt: { value: 0 }, uFlash: { value: 0 }, uAspect: { value: 1.5 },
    };
    const gradeLinearMat = {
      uniforms: gradeUniforms,
      fragmentShader: 'void main(){ vec4 c = vec4(1.0); gl_FragColor = c; }',
      dispose() {},
    };
    const rt1 = { depthBuffer: false, texture: { format: THREE.RGBAFormat, type: THREE.HalfFloatType }, dispose() {} };
    const rt2 = { depthBuffer: true, texture: { format: THREE.RGBAFormat, type: THREE.HalfFloatType }, dispose() {} };
    return {
      renderer: { outputColorSpace: THREE.SRGBColorSpace, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1.0 },
      mobile: { touch: true },
      bloom: { enabled: false },
      gtao: { enabled: false },
      fxaa: { enabled: true },
      composer: { renderTarget1: rt1, renderTarget2: rt2 },
      grade: { enabled: true, uniforms: gradeUniforms, material: gradeLinearMat, _fsQuad: { material: gradeLinearMat } },
      outputPass: { enabled: true },
      extraPass: sharedExtraPass,
    };
  };

  const refOwner = makeOwner();
  const postOwner = makeOwner();
  assert.equal(setupGradeOutputFusion(refOwner), true);
  assert.equal(sharedExtraPass.material, refOwner._extraGradeOutputMat);
  assert.equal(refOwner.composer.renderTarget1.texture.type, THREE.UnsignedByteType);

  assert.equal(setupGradeOutputFusion(postOwner), true);
  assert.ok(postOwner._extraOutputMat, 'second owner builds ScreenFXOutputShader');
  assert.ok(postOwner._extraGradeOutputMat, 'second owner builds GradeScreenFXOutputShader');
  assert.equal(
    (postOwner._extraOutputMat.fragmentShader.match(/#include <tonemapping_pars_fragment>/g) || []).length,
    1,
    'ScreenFXOutputShader includes tonemapping_pars_fragment exactly once',
  );
  assert.equal(
    (postOwner._extraGradeOutputMat.fragmentShader.match(/#include <tonemapping_pars_fragment>/g) || []).length,
    1,
    'GradeScreenFXOutputShader includes tonemapping_pars_fragment exactly once',
  );
  assert.equal(sharedExtraPass.material, postOwner._extraGradeOutputMat);
  assert.equal(postOwner.composer.renderTarget1.texture.type, THREE.UnsignedByteType);
  assert.equal(postOwner._composerPostTargetSrgb8, true);

  syncGradeOutputFusion(refOwner);
  assert.equal(sharedExtraPass.material, refOwner._extraGradeOutputMat);
  syncGradeOutputFusion(postOwner);
  assert.equal(sharedExtraPass.material, postOwner._extraGradeOutputMat);

  disposeGradeOutputFusion(refOwner);
  disposeGradeOutputFusion(postOwner);
  assert.equal(sharedExtraPass.material, linearExtraMat, 'original linear ScreenFX material restored after both owners dispose');
  assert.equal(sharedExtraPass._fsQuad.material, linearExtraMat);
  assert.equal(linearExtraMat.disposed, false, 'original linear ScreenFX material never disposed');
});
