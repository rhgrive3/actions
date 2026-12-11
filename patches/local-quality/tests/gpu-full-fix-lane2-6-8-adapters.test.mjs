import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const envRaw = fs.readFileSync(new URL('../../../inkwave-public/src/world/environment.js', import.meta.url), 'utf8');
const envSource = adaptBuildSource('src/world/environment.js', envRaw);

const shadowRaw = fs.readFileSync(new URL('../../../inkwave-public/src/core/shadowcache.js', import.meta.url), 'utf8');
const shadowSource = adaptBuildSource('src/core/shadowcache.js', shadowRaw);

const mainRaw = fs.readFileSync(new URL('../../../inkwave-public/src/main.js', import.meta.url), 'utf8');
const mainSource = adaptBuildSource('src/main.js', mainRaw);

function extractMethod(source, signature, nextSignature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `missing signature: ${signature}`);
  const end = nextSignature ? source.indexOf(nextSignature, start + signature.length) : source.length;
  assert.notEqual(end, -1, `missing nextSignature: ${nextSignature}`);
  const header = signature.trim().replace(/\s*\{$/, '');
  const fnName = header.slice(0, header.indexOf('('));
  const rawMethod = source.slice(start, end).trim();
  return rawMethod.replace(new RegExp(`^${fnName}\\(`), 'function(');
}

test('Lane 2: environment.js defers non-marina sea renderOrder for Early-Z and keeps marina at -1', () => {
  assert.ok(envSource.includes('this.sea.renderOrder = this._marina ? -1 : 0.5;'));
  assert.ok(envSource.includes('if (this.sea) this.sea.renderOrder = on ? -1 : 0.5;'));

  const buildSeaCode = extractMethod(envSource, '  _buildSea() {', '  // ------------------------------------------------------------------ marina water');
  const applyMarinaCode = extractMethod(envSource, '  _applyMarina() {', '  _buildMarinaFx(M) {');

  class MockMat {
    constructor(opts) {
      Object.assign(this, opts);
      this.defines = {};
      this.needsUpdate = false;
    }
  }
  class MockMesh {
    constructor(geom, mat) {
      this.geometry = geom;
      this.material = mat;
      this.rotation = { x: 0 };
      this.position = { y: 0 };
      this.renderOrder = 0;
      this.frustumCulled = true;
    }
  }
  class MockGeometry {
    setAttribute() {}
    setIndex() {}
  }
  const THREE = {
    BufferGeometry: MockGeometry,
    BufferAttribute: class {},
    Float32BufferAttribute: class {},
    Int8BufferAttribute: class {},
    ShaderMaterial: MockMat,
    Mesh: MockMesh,
    UniformsUtils: { clone: (u) => ({ ...u }) },
    UniformsLib: { lights: {} },
  };
  const buildSea = vm.runInNewContext(`(${buildSeaCode})`, {
    THREE,
    WATER_Y: -2.0,
    makeWaveTexture: () => ({}),
    SEA_VERT: '',
    SEA_FRAG: '',
  });
  const applyMarina = vm.runInNewContext(`(${applyMarinaCode})`, { THREE, releaseReflection: () => {} });
  const env = {
    _marina: false,
    _waveData: null,
    root: { add() {}, remove() {} },
    marinaFx: null,
    bounds: { minX: -20, minZ: -20, maxX: 20, maxZ: 20 },
    U: {
      uWaveTex: { value: null },
      uWetCount: { value: 0 },
      uReflOn: { value: 0 },
      uArena: { value: { set() {} } },
    },
    sea: null,
    seaMat: null,
    _writeRects() {},
    _writeWet() {},
    _marinaSets: () => ({ decks: [], wet: [] }),
    _buildFoamField() {},
    _waterContours: () => [],
    _buildMarinaFx() {},
  };

  buildSea.call(env);
  assert.equal(env.sea.renderOrder, 0.5);

  env._marina = true;
  applyMarina.call(env);
  assert.equal(env.sea.renderOrder, -1);

  env._marina = false;
  applyMarina.call(env);
  assert.equal(env.sea.renderOrder, 0.5);
});

test('Lane 2: environment.js skips dock/pilings/moored on native stages while preserving SkyDome/Sea and safe lifecycle', () => {
  assert.ok(envSource.includes('this._buildSky();'));
  assert.ok(envSource.includes('this._buildSea();'));
  assert.ok(envSource.includes('this._buildScenery();'));
  assert.ok(envSource.includes('if (G.level?.native === true) {'));

  const buildDockCode = extractMethod(envSource, '  _buildDock() {', '  _fishingBoatGeo() {');
  const buildDock = vm.runInNewContext(`(${buildDockCode})`, {
    G: { level: { native: true } },
  });

  let boundaryCalled = false;
  let addedCount = 0;
  const owner = {
    bounds: { x0: -20, x1: 20, z0: -20, z1: 20 },
    root: { add() { addedCount++; } },
    _boundaryRuns() {
      boundaryCalled = true;
      return [];
    },
    pilings: 'stale',
    dockProps: 'stale',
    moored: ['stale'],
    _runs: ['stale'],
    _mooredSpec: ['stale'],
    _foamShapes: ['stale'],
  };

  buildDock.call(owner);
  assert.equal(boundaryCalled, false);
  assert.equal(addedCount, 0);
  assert.equal(owner.pilings, null);
  assert.equal(owner.dockProps, null);
  assert.deepEqual(Array.from(owner.moored), []);
  assert.deepEqual(Array.from(owner._runs), []);
  assert.deepEqual(Array.from(owner._mooredSpec), []);
  assert.deepEqual(Array.from(owner._foamShapes), []);

  // Verify _animate and dispose stay safe when dock fields are null / []
  const animateCode = extractMethod(envSource, '  _animate() {', '  dispose() {');
  const animate = vm.runInNewContext(`(${animateCode})`, {
    _e: { set() {} },
    _m4: { compose() {} },
    _v: { set() { return {}; } },
    _q: { setFromEuler() { return {}; } },
    _s: { setScalar() { return {}; } },
  });
  assert.doesNotThrow(() => animate.call({
    time: 1.5,
    moored: owner.moored,
    sailboats: [],
    sailInst: { instanceMatrix: { needsUpdate: false, array: [], clearUpdateRanges() {}, addUpdateRange() {} } },
    buoys: [],
    buoyInst: { instanceMatrix: { needsUpdate: false, array: [], clearUpdateRanges() {}, addUpdateRange() {} } },
    gulls: [],
    gullInst: { instanceMatrix: { needsUpdate: false, array: [], clearUpdateRanges() {}, addUpdateRange() {} } },
    ferris: { rotation: { z: 0 } },
    lhBeam: { rotation: { y: 0 } },
  }));

  const disposeCode = extractMethod(envSource, '  dispose() {', '\n}');
  const dispose = vm.runInNewContext(`(${disposeCode})`, {});
  assert.doesNotThrow(() => dispose.call({
    scene: { remove() {} },
    root: { traverse() {} },
    sun: { target: {} },
    hemi: {},
    _envScene: null,
    _cloudScene: null,
    _envRT: null,
    _cloudRT: null,
    _cloudMat: null,
    _reflRT: null,
    _farRT: null,
    _stripMat: null,
    _underMat: null,
    _pmrem: { dispose() {} },
    U: { uWaveTex: { value: null }, uFoamTex: { value: null } },
    pilings: owner.pilings,
    dockProps: owner.dockProps,
  }));
});

test('Lane 6: ShadowCache classifies Moored_* as dynamic, omits reverse blit on rebuild, and skips blit when 0 dynamic casters', () => {
  assert.ok(shadowSource.includes("o.name?.startsWith('Moored_')"));

  const collectCode = extractMethod(shadowSource, '  _collect() {', '  // visible AND still attached');
  const renderCode = extractMethod(shadowSource, '  _render(sm, lights, scene, camera) {', '  _rebindTo(rt)');

  const collect = vm.runInNewContext(`(${collectCode})`, {});
  const mooredMesh = {
    isMesh: true,
    castShadow: true,
    name: 'Moored_boat_01',
    matrixWorld: { elements: new Float64Array(16) },
    updateWorldMatrix() {},
  };
  const wallMesh = {
    isMesh: true,
    castShadow: true,
    name: 'StageWall',
    parent: { visible: true, isScene: true },
    visible: true,
    matrixWorld: { elements: new Float64Array(16) },
    updateWorldMatrix() {},
  };
  const collectorOwner = {
    roots: [{
      traverse(fn) {
        fn(mooredMesh);
        fn(wallMesh);
      },
    }],
    dynamic: new WeakSet(),
    _visible: () => true,
  };
  const collected = collect.call(collectorOwner);
  assert.equal(collectorOwner.dynamic.has(mooredMesh), true);
  assert.equal(collected.length, 1);
  assert.equal(collected[0].o, wallMesh);

  class GL {}
  const render = vm.runInNewContext(`(${renderCode})`, { WebGL2RenderingContext: GL, G: { actors: [] } });

  const blits = [];
  let rebindToCount = 0;
  let rebindCount = 0;
  let origCalls = 0;
  const staticMesh = { isMesh: true, castShadow: true, visible: true };
  const dynamicMesh = { isMesh: true, castShadow: true, visible: true };
  const scene = {
    traverse(fn) {
      fn(staticMesh);
      if (dynamicMesh) fn(dynamicMesh);
    },
    traverseVisible(fn) {
      fn(staticMesh);
      if (dynamicMesh.visible) fn(dynamicMesh);
    },
  };
  const sh = {
    map: { width: 1024, height: 1024 },
    mapSize: { x: 1024 },
    camera: { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 50 },
  };
  const sun = { isDirectionalLight: true, position: { x: 1, y: 2, z: 3 }, shadow: sh };
  const renderer = {
    getContext: () => new GL(),
    clear() {},
  };
  const owner = {
    renderer,
    cache: { width: 1024, height: 1024 },
    dirty: true,
    sig: '',
    static: [{ o: staticMesh }],
    stats: { rebuilds: 0, lastStatic: 0 },
    _checkMoved: () => false,
    _cullActors: () => [],
    _collect: () => [{ o: staticMesh }],
    _ensureCache() {},
    _blitDepth(from, to) {
      blits.push([from, to]);
      return true;
    },
    _rebind() { rebindCount++; },
    _rebindTo() { rebindToCount++; },
    _orig() {
      origCalls++;
      renderer.clear();
    },
  };
  const sm = { needsUpdate: false };

  // Frame 1: rebuild with 1 dynamic caster -> 1 blit (sh.map -> cache), r.clear only calls _rebindTo
  render.call(owner, sm, [sun], scene, {});
  assert.equal(blits.length, 1, 'rebuild frame must blit only once (sh.map -> cache)');
  assert.equal(blits[0][0], sh.map);
  assert.equal(blits[0][1], owner.cache);
  assert.equal(rebindToCount, 1, 'dynamic pass clear on rebuild uses _rebindTo without reverse blit');
  assert.equal(origCalls, 2, '1 static rebuild pass + 1 dynamic pass');
  assert.equal(owner._hasDynInMap, true);

  // Frame 2: dynamic caster becomes invisible -> 1 cleanup blit, no orig.call
  blits.length = 0;
  origCalls = 0;
  dynamicMesh.visible = false;
  render.call(owner, sm, [sun], scene, {});
  assert.equal(blits.length, 1, 'clears stale dynamic shadows once when dynamic casters disappear');
  assert.equal(blits[0][0], owner.cache);
  assert.equal(blits[0][1], sh.map);
  assert.equal(rebindCount >= 1, true);
  assert.equal(origCalls, 0, 'skips dynamic shadow render when 0 visible dynamic casters');
  assert.equal(owner._hasDynInMap, false);

  // Frame 3: still 0 visible dynamic casters -> 0 blits, 0 orig.call
  blits.length = 0;
  origCalls = 0;
  render.call(owner, sm, [sun], scene, {});
  assert.equal(blits.length, 0, 'skips blit completely when no dynamic casters are visible or cached in map');
  assert.equal(origCalls, 0);
});

test('Lane 6: composed main.js evaluates halfRateShadow using this.R?.q for Desktop Tier 2 (1024)', () => {
  assert.ok(mainSource.includes('const shadowQuality = this.R?.q || effectiveQuality(this.settings, this.mobile);'));
  assert.ok(mainSource.includes('const halfRateShadow = !!this.mobile?.touch || shadowQuality.shadowSize <= 1024;'));

  const evalHalfRate = vm.runInNewContext(`(function(R, settings, mobile, effectiveQuality) {
    const shadowQuality = R?.q || effectiveQuality(settings, mobile);
    return !!mobile?.touch || shadowQuality.shadowSize <= 1024;
  })`);
  const desktopTier2 = evalHalfRate(
    { q: { shadowSize: 1024 } },
    { quality: 'high' },
    { touch: false },
    () => ({ shadowSize: 2048 }),
  );
  const desktopTier0 = evalHalfRate(
    { q: { shadowSize: 2048 } },
    { quality: 'high' },
    { touch: false },
    () => ({ shadowSize: 2048 }),
  );
  assert.equal(desktopTier2, true);
  assert.equal(desktopTier0, false);
});

test('Lane 8: composed main.js binds offscreen HDR RT around boss.warm() and restores renderTarget in finally', async () => {
  assert.ok(mainSource.includes('let warmRT = comp?.readBuffer || comp?.writeBuffer || comp?.renderTarget1 || null;'));
  assert.ok(mainSource.includes('type: THREE.HalfFloatType, format: THREE.RGBAFormat'));
  assert.ok(mainSource.includes("if (warmRT && typeof renderer.setRenderTarget === 'function') renderer.setRenderTarget(warmRT);"));
  assert.ok(mainSource.includes("if (typeof renderer.setRenderTarget === 'function') renderer.setRenderTarget(prevRT, prevFace, prevMip);"));

  const blockStart = mainSource.indexOf('if (m.boss) jobs.push(');
  assert.notEqual(blockStart, -1);
  const blockEnd = mainSource.indexOf('    try {\n      if (jobs.length)', blockStart);
  assert.notEqual(blockEnd, -1);
  const bossWarmSnippet = mainSource.slice(blockStart, blockEnd);

  // Case 1: composer has readBuffer -> binds readBuffer during compileAsync and restores prevRT
  const targetLog = [];
  const prevRT = { id: 'prev' };
  const hdrReadBuffer = { id: 'hdrReadBuffer' };
  let activeRT = prevRT;
  const renderer = {
    getRenderTarget: () => activeRT,
    getActiveCubeFace: () => 2,
    getActiveMipmapLevel: () => 1,
    setRenderTarget(rt, face = 0, mip = 0) {
      activeRT = rt;
      targetLog.push([rt, face, mip]);
    },
    async compileAsync(obj) {
      assert.equal(activeRT, hdrReadBuffer);
      return obj;
    },
  };
  const runSnippet = vm.runInNewContext(`(async function(G, THREE, m, flow, jobs) {
    ${bossWarmSnippet}
    await Promise.all(jobs);
  })`);
  const m1 = { boss: { model: { ready: Promise.resolve() }, warm: () => [{ id: 'mesh1' }] } };
  await runSnippet.call(
    { match: m1, R: { composer: { readBuffer: hdrReadBuffer } }, mobile: { touch: false } },
    { renderer, camera: {}, scene: {} },
    { WebGLRenderTarget: class {}, HalfFloatType: 1016, RGBAFormat: 1023 },
    m1,
    null,
    [],
  );
  assert.equal(targetLog.length, 2);
  assert.equal(targetLog[0][0], hdrReadBuffer);
  assert.deepEqual(targetLog[1], [prevRT, 2, 1]);

  // Case 2: composer buffers absent + compileAsync throws -> tempRT created, prevRT restored, tempRT disposed
  const log2 = [];
  let disposed = false;
  let active2 = null;
  class MockRT {
    constructor(w, h, opts) {
      this.w = w;
      this.h = h;
      this.opts = opts;
    }
    dispose() { disposed = true; }
  }
  const renderer2 = {
    getRenderTarget: () => active2,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget(rt, face = 0, mip = 0) {
      active2 = rt;
      log2.push([rt, face, mip]);
    },
    async compileAsync() {
      assert.ok(active2 instanceof MockRT);
      assert.equal(active2.opts.type, 1016);
      assert.equal(active2.opts.samples, 4);
      throw new Error('compile failure');
    },
  };
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    const m2 = { boss: { model: { ready: Promise.resolve() }, warm: () => [{ id: 'mesh2' }] } };
    await runSnippet.call(
      { match: m2, R: { q: { msaa: 4 } }, mobile: { touch: false } },
      { renderer: renderer2, camera: {}, scene: {} },
      { WebGLRenderTarget: MockRT, HalfFloatType: 1016, RGBAFormat: 1023 },
      m2,
      null,
      [],
    );
  } finally {
    console.warn = origWarn;
  }
  assert.equal(log2.length, 2);
  assert.ok(log2[0][0] instanceof MockRT);
  assert.deepEqual(log2[1], [null, 0, 0]);
  assert.equal(disposed, true);
});
