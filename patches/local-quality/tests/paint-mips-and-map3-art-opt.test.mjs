import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const UPSTREAM = path.join(ROOT, 'inkwave-public');

async function loadPaintRegionalMips() {
  const fullPath = path.join(ROOT, 'patches/local-quality/paint-regional-mips.mjs');
  const context = vm.createContext({
    console, Math, Float32Array, Int32Array, Uint8Array, Uint16Array, Uint32Array,
    Symbol, Object, Array, Number, Map, Set, WeakMap, Error, TypeError, RangeError,
  });
  const modules = new Map();
  const load = (requested) => {
    if (modules.has(requested)) return modules.get(requested);
    const mod = new vm.SourceTextModule(fs.readFileSync(requested, 'utf8'), {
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

function createPaintHarness({ N = 2048 } = {}) {
  const calls = { copyTexSubImage2D: [], fullRegen: 0 };
  const atlasTex = { id: 'atlas' };
  let texSeq = 0, fboSeq = 0;

  const gl = {
    TEXTURE_2D: 0x0de1, RGBA: 0x1908, RGBA8: 0x8058, UNSIGNED_BYTE: 0x1401,
    TEXTURE_BASE_LEVEL: 0x813c, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    LINEAR_MIPMAP_LINEAR: 0x2703, LINEAR: 0x2601, CLAMP_TO_EDGE: 0x812f,
    READ_FRAMEBUFFER: 0x8ca8, DRAW_FRAMEBUFFER: 0x8ca9,
    READ_FRAMEBUFFER_BINDING: 0x8caa, DRAW_FRAMEBUFFER_BINDING: 0x8ca6,
    TEXTURE_BINDING_2D: 0x8069,
    PIXEL_PACK_BUFFER: 0x88eb, PIXEL_UNPACK_BUFFER: 0x88ec,
    PIXEL_PACK_BUFFER_BINDING: 0x88ed, PIXEL_UNPACK_BUFFER_BINDING: 0x88ef,
    PACK_ALIGNMENT: 0x0d05, PACK_ROW_LENGTH: 0x0d02, PACK_SKIP_PIXELS: 0x0d04, PACK_SKIP_ROWS: 0x0d03,
    UNPACK_ALIGNMENT: 0x0cf5, UNPACK_ROW_LENGTH: 0x0cf2, UNPACK_IMAGE_HEIGHT: 0x806e,
    UNPACK_SKIP_PIXELS: 0x0cf4, UNPACK_SKIP_ROWS: 0x0cf3, UNPACK_SKIP_IMAGES: 0x806d,
    UNPACK_FLIP_Y_WEBGL: 0x9240, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    COLOR_ATTACHMENT0: 0x8ce0, FRAMEBUFFER_COMPLETE: 0x8cd5,
    getParameter() { return null; },
    getTexParameter(_t, pname) { return pname === this.TEXTURE_BASE_LEVEL ? 0 : null; },
    createTexture() { return { id: `tex-${++texSeq}` }; },
    createFramebuffer() { return { id: `fbo-${++fboSeq}` }; },
    deleteTexture() {},
    deleteFramebuffer() {},
    bindBuffer() {},
    pixelStorei() {},
    texSubImage2D() {},
    readPixels(_x, _y, _w, _h, _f, _t, buf) { buf.fill(0); },
    bindTexture() {},
    bindFramebuffer() {},
    texStorage2D() {},
    texParameteri() {},
    framebufferTexture2D() {},
    checkFramebufferStatus() { return this.FRAMEBUFFER_COMPLETE; },
    copyTexSubImage2D(target, level, xoffset, yoffset, x, y, w, h) {
      calls.copyTexSubImage2D.push({ target, level, xoffset, yoffset, x, y, w, h });
    },
    generateMipmap() {},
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

  const renderer = {
    state: {
      activeTexture() {},
      bindTexture() {},
      unbindTexture() {},
      bindFramebuffer() {},
    },
    properties: { get: (k) => propMap.get(k) || {} },
    getContext: () => gl,
    getRenderTarget: () => null,
    setRenderTarget() {},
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

  function addTileQuad(paint, tx, ty, tileSize) {
    const q = paint.quads++;
    const i = q * 8;
    const x0 = tx * tileSize + 16, y0 = ty * tileSize + 16;
    const x1 = x0 + 16, y1 = y0 + 16;
    const nx0 = (x0 / N) * 2 - 1, nx1 = (x1 / N) * 2 - 1;
    const ny0 = (y0 / N) * 2 - 1, ny1 = (y1 / N) * 2 - 1;
    paint.aPos[i] = nx0; paint.aPos[i + 1] = ny0;
    paint.aPos[i + 2] = nx1; paint.aPos[i + 3] = ny0;
    paint.aPos[i + 4] = nx1; paint.aPos[i + 5] = ny1;
    paint.aPos[i + 6] = nx0; paint.aPos[i + 7] = ny1;
  }

  return { MockPaintSystem, calls, addTileQuad };
}

async function loadMap3Realm() {
  const context = vm.createContext({ console });
  const cache = new Map();
  function load(file) {
    if (file.startsWith(path.join(ROOT, 'src') + path.sep)) file = path.join(UPSTREAM, path.relative(ROOT, file));
    if (cache.has(file)) return cache.get(file);
    const m = new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), { context, identifier: file });
    cache.set(file, m);
    return m;
  }
  const entry = new vm.SourceTextModule(
    `export * as THREE from 'three';
     export { G } from './src/core/ctx.js';
     export * from './src/world/stages/map3-art.js';
     export * from './src/world/stages/map3-layout.js';`,
    { context, identifier: path.join(UPSTREAM, 'map3-art-opt-entry.js') }
  );
  await entry.link((specifier, importer) => load(
    specifier === 'three'
      ? path.join(UPSTREAM, 'vendor/three/build/three.module.js')
      : specifier.startsWith('three/addons/')
        ? path.join(UPSTREAM, 'vendor/three/jsm', specifier.slice('three/addons/'.length))
        : path.resolve(path.dirname(importer.identifier), specifier).replace('/inkwave-public/patches/', '/patches/')
  ));
  await entry.evaluate();
  return entry.namespace;
}

test('paint-regional-mips: plan.xy holds 32 Int32 slots and supports up to 16 tiles / 35% area', async () => {
  const { installPaintRegionalMips } = await loadPaintRegionalMips();
  const h = createPaintHarness({ N: 2048 });
  installPaintRegionalMips(h.MockPaintSystem);

  const paint = new h.MockPaintSystem();
  paint._initGPU();
  const s = paint._iwPaintRegionalMips;

  assert.ok(s.plan.xy instanceof Int32Array || s.plan.xy.constructor.name === 'Int32Array');
  assert.equal(s.plan.xy.length, 32, 'plan.xy must hold 16 tile (x,y) pairs = 32 ints');

  // 12 tiles (between old limit 8 and new limit 16): stays partial
  for (let t = 0; t < 12; t++) h.addTileQuad(paint, t % 8, Math.floor(t / 8), s.size);
  paint._mipRequested = true;
  h.calls.copyTexSubImage2D.length = 0;
  paint._drawQuads();
  assert.equal(s.partial, 1);
  assert.equal(s.full, 0);
  assert.equal(paint._mipRequested, false);
  assert.equal(h.calls.copyTexSubImage2D.filter(c => c.level === 0).length, 12);

  // Exactly 16 tiles (25% area <= 35%): stays partial and writes all 16 distinct coordinates
  paint.quads = 0;
  for (let t = 0; t < 16; t++) h.addTileQuad(paint, t % 8, Math.floor(t / 8) * 2, s.size);
  paint._mipRequested = true;
  h.calls.copyTexSubImage2D.length = 0;
  paint._drawQuads();
  assert.equal(s.partial, 2);
  assert.equal(s.full, 0);
  const copies16 = h.calls.copyTexSubImage2D.filter(c => c.level === 0);
  assert.equal(copies16.length, 16);
  assert.equal(new Set(copies16.map(c => `${c.x},${c.y}`)).size, 16, 'all 16 tile coordinates must be distinct');

  // 17 tiles (> 16): triggers full fallback and preserves _mipRequested
  paint.quads = 0;
  for (let t = 0; t < 17; t++) h.addTileQuad(paint, t % 8, Math.floor(t / 8), s.size);
  paint._mipRequested = true;
  paint._drawQuads();
  assert.equal(s.full, 1);
  assert.equal(s.partial, 2);
  assert.equal(paint._mipRequested, true, 'native full mipmap request must remain true on fallback');
  paint.dispose();
});

test('paint-regional-mips: N=1024 area threshold allows 5 tiles (31.25%) and falls back at 6 tiles (37.5%)', async () => {
  const { installPaintRegionalMips } = await loadPaintRegionalMips();
  const h = createPaintHarness({ N: 1024 });
  installPaintRegionalMips(h.MockPaintSystem);

  const paint = new h.MockPaintSystem();
  paint._initGPU();
  const s = paint._iwPaintRegionalMips;
  assert.equal(s.size, 256);
  assert.equal(s.grid, 4);

  for (let t = 0; t < 5; t++) h.addTileQuad(paint, t % 4, Math.floor(t / 4), s.size);
  paint._mipRequested = true;
  h.calls.copyTexSubImage2D.length = 0;
  paint._drawQuads();
  assert.equal(s.partial, 1);
  assert.equal(s.full, 0);
  assert.equal(h.calls.copyTexSubImage2D.filter(c => c.level === 0).length, 5);

  paint.quads = 0;
  for (let t = 0; t < 6; t++) h.addTileQuad(paint, t % 4, Math.floor(t / 4), s.size);
  paint._mipRequested = true;
  paint._drawQuads();
  assert.equal(s.full, 1);
  assert.equal(s.partial, 1);
  assert.equal(paint._mipRequested, true);
  paint.dispose();
});

test('map3-art: frustumCulled, boundingSphere, draws <= 8, and low-quality exterior micro-detail LOD', async () => {
  const ns = await loadMap3Realm();
  const { THREE: T, G, MAP3_LAYOUTS, createMap3Art } = ns;

  for (const id of ['tidewater', 'kelpline']) {
    const layout = MAP3_LAYOUTS[id];
    const sceneHigh = new T.Scene();
    const sceneLow = new T.Scene();

    G.settings = null; // verify safe fallback when G.settings is null
    const artHigh = createMap3Art(sceneHigh, { layout });
    const artLow = createMap3Art(sceneLow, { layout }, { quality: 'low' });

    assert.ok(artHigh.stats.draws <= 8, `${id} high draws <= 8 (got ${artHigh.stats.draws})`);
    assert.ok(artLow.stats.draws <= 8, `${id} low draws <= 8 (got ${artLow.stats.draws})`);

    for (const [label, art] of [['high', artHigh], ['low', artLow]]) {
      for (const mesh of art.group.children) {
        assert.equal(mesh.frustumCulled, true, `${id} ${label} ${mesh.name}: frustumCulled must be true`);
        assert.ok(mesh.geometry.boundingSphere && Number.isFinite(mesh.geometry.boundingSphere.radius) && mesh.geometry.boundingSphere.radius > 0,
          `${id} ${label} ${mesh.name}: valid boundingSphere required`);
      }
      for (const r of art.group.userData.map3Art.records) {
        assert.ok(r.parts > 0, `${id} ${label} record ${r.id} must not be empty`);
        for (let a = 0; a < 3; a++) {
          assert.ok(Number.isFinite(r.min[a]) && Number.isFinite(r.max[a]), `${id} ${label} record ${r.id} must have finite bounds`);
        }
        if (r.constraint === 'exterior') {
          assert.ok(r.max[0] < layout.bounds.minX - 0.5 || r.min[0] > layout.bounds.maxX + 0.5,
            `${id} ${label} exterior record ${r.id} must stay beyond arena bounds`);
        }
      }
    }

    // Low quality trims exterior micro-decorations (< 0.55m post-matrix boundingBox max side)
    assert.ok(artLow.stats.parts < artHigh.stats.parts, `${id}: low quality must trim exterior micro-details (${artLow.stats.parts} < ${artHigh.stats.parts})`);
    assert.ok(artLow.stats.triangles < artHigh.stats.triangles, `${id}: low quality must reduce triangle count (${artLow.stats.triangles} < ${artHigh.stats.triangles})`);

    // Non-exterior gameplay/collider records must be 100% unchanged between high and low
    const nonExterior = (art) => art.group.userData.map3Art.records
      .filter(r => r.constraint !== 'exterior')
      .map(r => ({ id: r.id, constraint: r.constraint, parts: r.parts, min: r.min, max: r.max }));
    assert.deepEqual(nonExterior(artLow), nonExterior(artHigh), `${id}: non-exterior records must be identical on low quality`);

    // G.settings.quality fallback and explicit quality override
    G.settings = { quality: 'low' };
    const sceneFromG = new T.Scene();
    const artFromG = createMap3Art(sceneFromG, { layout });
    assert.deepEqual(artFromG.stats, artLow.stats, `${id}: omitted quality option reads G.settings.quality`);

    const sceneOverride = new T.Scene();
    const artOverride = createMap3Art(sceneOverride, { layout }, { quality: 'high' });
    assert.deepEqual(artOverride.stats, artHigh.stats, `${id}: explicit quality option overrides G.settings.quality`);

    G.settings = null;
    artHigh.dispose();
    artLow.dispose();
    artFromG.dispose();
    artOverride.dispose();
  }
});
