import test from 'node:test';
import assert from 'node:assert/strict';
import { installHitchTracer } from '../range-hitch-tracer.mjs';
import { buildCompactProfilerReport } from '../range-frame-profiler.mjs';

test('hitch tracer records WebGL stats, memory, screen/stage transitions, and lifecycle events, and cleans up on dispose', () => {
  let t = 100;
  const now = () => t;
  const canvasListeners = new Map();
  const docListeners = new Map();
  const canvas = {
    width: 1432, height: 1000,
    addEventListener(type, fn) { canvasListeners.set(type, [...(canvasListeners.get(type) || []), fn]); },
    removeEventListener(type, fn) { canvasListeners.set(type, (canvasListeners.get(type) || []).filter(f => f !== fn)); },
  };
  const doc = {
    hidden: false,
    addEventListener(type, fn) { docListeners.set(type, [...(docListeners.get(type) || []), fn]); },
    removeEventListener(type, fn) { docListeners.set(type, (docListeners.get(type) || []).filter(f => f !== fn)); },
  };
  const info = {
    render: { calls: 42, triangles: 18500 },
    memory: { geometries: 120, textures: 35 },
    programs: [1, 2, 3],
  };
  const game = {
    menus: { current: 'main', update() { t += 2; } },
    showcase: { _pcache: new Map([['a', {}], ['b', {}]]), _pflight: 1, update() { t += 1; }, render() {}, _portraitStep() {} },
    R: { dynScale: 1, render() {}, renderer: { info, domElement: canvas, getPixelRatio: () => 1.2 } },
    _updateHud() {},
    _frame() { this.menus.update(); this.showcase.update(); this.R.render(); },
  };
  const env = { document: doc, performance: { memory: { usedJSHeapSize: 64 * 1048576 } }, __G: { level: { manifest: { id: 'eeltail' } } } };
  const tracer = installHitchTracer(game, { env, now });

  // Frame 1 on main
  game._frame(1 / 60);
  tracer.record(t, 4, { frameRateHz: 60, phase: 'menu', scale: 1 });

  // Frame 2 switches to locker + higher VRAM + webglcontextlost event
  t += 16;
  game.menus.current = 'locker';
  info.memory.geometries = 155;
  info.memory.textures = 41;
  info.render.calls = 68;
  for (const fn of canvasListeners.get('webglcontextlost') || []) fn();
  game._frame(1 / 60);
  tracer.record(t, 38, { frameRateHz: 60, phase: 'menu', scale: 1 });

  const snap = tracer.snapshot();
  assert.equal(snap.glPeak.geo, 155);
  assert.equal(snap.glPeak.tex, 41);
  assert.equal(snap.glPeak.calls, 68);
  assert.equal(snap.glPeak.w, 1432);
  assert.equal(snap.glPeak.h, 1000);
  assert.equal(snap.glPeak.pr, 1.2);
  assert.equal(snap.latest.screen, 'locker');
  assert.equal(snap.latest.stage, 'eeltail');
  assert.equal(snap.latest.mem.pcache, 2);
  assert.equal(snap.latest.mem.pflight, 1);
  assert.equal(snap.latest.mem.heapMB, 64);
  assert.ok(snap.pacing.gapP50 >= 0);
  assert.ok(snap.timeline.some(e => e.ev === 'webglcontextlost'));
  assert.ok(snap.timeline.some(e => e.ev === 'screen' && e.from === 'main' && e.to === 'locker'));

  // Compact report keeps glPeak, pacing, timeline, screen, gl, mem, and trims noise
  const compact = JSON.parse(buildCompactProfilerReport(snap, { status: 'unavailable' }));
  assert.deepEqual(compact.ab, { status: 'unavailable' }, 'unavailable A/B block is compacted to status only');
  assert.equal(compact.glPeak.geo, 155);
  assert.equal(compact.latest.screen, 'locker');
  assert.equal(compact.latest.gl.calls, 68);
  assert.equal(compact.latest.calls, undefined, 'trivial 1x per-frame calls are trimmed');
  assert.equal(compact.latest.scopes, undefined, 'empty scopes array is omitted');
  assert.equal(compact.latest.callers, undefined, 'empty callers object is omitted');
  assert.ok(compact.timeline.length >= 2);

  // Dispose removes all lifecycle listeners cleanly
  tracer.dispose();
  assert.equal((canvasListeners.get('webglcontextlost') || []).length, 0);
  assert.equal((docListeners.get('visibilitychange') || []).length, 0);
});

test('hitch tracer snapshot includes accurate scene triangle, shadow, skinned, and pipeline breakdown', () => {
  let t = 0;
  const hiddenChild = { isMesh: true, visible: true, name: 'hiddenMesh', geometry: { index: { count: 30000 } } };
  const hiddenGroup = { visible: false, children: [hiddenChild] };
  const charRoot = {
    visible: true, name: 'Character', children: [{
      isMesh: true, isSkinnedMesh: true, visible: true, castShadow: true, name: 'hair',
      geometry: { index: { count: 9000 } }, material: { name: 'HairMat' },
    }],
  };
  charRoot.children[0].parent = charRoot;
  const fxRoot = {
    visible: true, name: 'FX_Root', children: [{
      isMesh: true, visible: true, frustumCulled: false, name: 'FX_Shells',
      geometry: { isInstancedBufferGeometry: true, instanceCount: 10, index: { count: 3840 } },
      material: { type: 'ShaderMaterial' },
    }],
  };
  fxRoot.children[0].parent = fxRoot;
  const seaMesh = {
    isInstancedMesh: true, visible: true, count: 5, castShadow: false, name: 'SeaGrid',
    geometry: { attributes: { position: { count: 600 } } },
    material: { name: 'SeaMat' },
  };
  const scene = { isScene: true, visible: true, children: [hiddenGroup, charRoot, fxRoot, seaMesh] };
  const game = {
    R: {
      scene,
      _composerUsesPackedTarget: true,
      composer: {
        passes: [{ name: 'RenderPass', enabled: true }, { name: 'UnrealBloomPass', enabled: false }],
        renderTarget1: { depthBuffer: false },
        renderTarget2: { samples: 0 },
      },
      renderer: {
        shadowMap: { enabled: true, autoUpdate: false },
        info: { render: { calls: 10, triangles: 16800 }, memory: { geometries: 4, textures: 2 } },
      },
      render() {},
    },
    shadowCache: { enabled: true, dirty: false, stats: { rebuilds: 2, lastStatic: 14, skippedActors: 3 } },
    _frame() { this.R.render(); },
  };
  const env = {
    __G: {
      scene,
      fx: { root: fxRoot },
      env: { sea: seaMesh, sun: { shadow: { mapSize: { x: 2048 } } } },
      paint: { _iwPaintRegionalMips: { partial: 7, full: 1, dirtyCount: 3, size: 256 }, _iwPaintDryRegions: { counters: { sparsePasses: 12, fullPasses: 0 }, tracker: { live: 5 } } },
      match: { actors: [{ character: { root: charRoot } }] },
    },
  };
  const tracer = installHitchTracer(game, { env, now: () => ++t });
  game._frame(1 / 60);
  tracer.record(t, 5, { frameRateHz: 60, phase: 'battle', scale: 1 });
  const snap = tracer.snapshot();
  assert.ok(snap.scene, 'scene breakdown is present');
  assert.equal(snap.scene.visibleMeshes, 3, 'hidden subtree is excluded');
  assert.equal(snap.scene.visibleTris, 3000 + 12800 + 1000, 'exact sum of indexed + instanced + non-indexed');
  assert.equal(snap.scene.shadowCasters, 1);
  assert.equal(snap.scene.shadowTris, 3000);
  assert.equal(snap.scene.skinnedMeshes, 1);
  assert.equal(snap.scene.skinnedTris, 3000);
  assert.equal(snap.scene.topTris[0].name, 'FX_Root/FX_Shells');
  assert.equal(snap.scene.topTris[0].tris, 12800);
  assert.equal(snap.scene.topTris[0].inst, 10);
  assert.equal(snap.scene.byGroup.fx, 12800);
  assert.equal(snap.scene.byGroup.characters, 3000);
  assert.equal(snap.scene.byGroup.env, 1000);
  assert.equal(snap.scene.pipeline.shadow.size, 2048);
  assert.deepEqual(snap.scene.pipeline.shadow.cache, { on: true, dirty: false, rebuilds: 2, static: 14, skipped: 3 });
  assert.equal(snap.scene.pipeline.rt.packed, true);
  assert.deepEqual(snap.scene.pipeline.paintMips, { on: true, partial: 7, full: 1, dirty: 3, size: 256 });
  assert.deepEqual(snap.scene.pipeline.paintDry, { on: true, sparse: 12, full: 0, live: 5, rects: 0, coveredPct: 0 });
  assert.ok(snap.scene.byMat, 'byMat breakdown is present');
  assert.ok(snap.scene.chars, 'chars LOD breakdown is present');
  assert.equal(snap.scene.pipeline.passes.length, 2);

  const compact = JSON.parse(buildCompactProfilerReport(snap));
  assert.equal(compact.scene.visibleTris, 16800);
  assert.equal(compact.scene.topTris[0].name, 'FX_Root/FX_Shells');
  tracer.dispose();
});

test('hitch tracer supports whole-frame default and 1-query-per-frame pass-rotate GPU breakdown', () => {
  let t = 0, qSeq = 0;
  const queryNanos = new Map();
  const timings = [18_200_000, 3_200_000, 11_500_000, 2_100_000, 1_400_000]; // whole, paint, scene, Grade+Out, FXAA (1 query/frame)
  let ti = 0, openQueries = 0, queriesThisFrame = 0;
  const queriesPerFrame = [];
  const ext = { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb };
  const gl = {
    QUERY_RESULT_AVAILABLE: 0x8867, QUERY_RESULT: 0x8866,
    getExtension(n) { return n === 'EXT_disjoint_timer_query_webgl2' ? ext : null; },
    createQuery() { return { id: ++qSeq }; },
    beginQuery(_t, q) { openQueries++; assert.equal(openQueries, 1, 'never nest TIME_ELAPSED_EXT'); queriesThisFrame++; this._cur = q; },
    endQuery() { openQueries--; queryNanos.set(this._cur, timings[ti++] || 0); this._cur = null; },
    getParameter(p) { return p === ext.GPU_DISJOINT_EXT ? 0 : 0; },
    getQueryParameter(q, p) { return p === gl.QUERY_RESULT_AVAILABLE ? 1 : (queryNanos.get(q) ?? 0); },
    deleteQuery() {},
  };
  const shadowMap = { enabled: true, autoUpdate: false, needsUpdate: true, render() {} };
  const renderPass = { enabled: true, render() { shadowMap.render(); } };
  const grade = { enabled: true, material: { name: 'GradeOutput' }, render() {} };
  const fxaa = { enabled: true, render() {} };
  const composer = { passes: [renderPass, grade, fxaa], renderTarget1: { width: 1359, height: 789, depthBuffer: false }, renderTarget2: { samples: 0 }, render() { for (const p of this.passes) if (p.enabled) p.render(); } };
  const paint = { scene: {}, rt: {}, _drawQuads() { this.renderer.render(this.scene); } };
  const world = { paint };
  const game = {
    R: {
      renderer: { capabilities: { isWebGL2: true }, getContext: () => gl, render() {}, getRenderTarget: () => paint.rt, shadowMap, domElement: { width: 1359, height: 789 }, getPixelRatio: () => 1.2 },
      composer, renderPass, grade, _gradeOutputMat: grade.material, fxaa, dynScale: 1,
      render() { composer.render(); },
    },
    _frame() { world.paint._drawQuads(); this.R.render(); },
  };

  paint.renderer = game.R.renderer;

  // 1) Default whole-frame mode: 1 query/frame, no gpuPasses
  const wholeTracer = installHitchTracer(game, { env: { __G: world }, now: () => ++t, gpuEvery: 1 });
  queriesThisFrame = 0;
  game._frame(1 / 60);
  wholeTracer.record(t, 6, { frameRateHz: 60, phase: 'battle', scale: 1 });
  assert.equal(queriesThisFrame, 1);
  assert.equal(wholeTracer.snapshot().gpuMode, 'whole-frame');
  assert.equal(wholeTracer.snapshot().gpuP95Ms, 18.2);
  assert.equal(wholeTracer.snapshot().gpuPasses, undefined);
  wholeTracer.dispose();

  // 2) pass-rotate mode: 1 query/frame rotating whole -> paint -> scene -> Grade+Out -> FXAA
  ti = 0;
  const tracer = installHitchTracer(game, { env: { __G: world }, now: () => ++t, gpuEvery: 1, gpuMode: 'pass-rotate' });
  for (let i = 0; i < 5; i++) {
    queriesThisFrame = 0;
    shadowMap.needsUpdate = true;
    game._frame(1 / 60);
    tracer.record(t, 6, { frameRateHz: 60, phase: 'battle', scale: 1 });
    queriesPerFrame.push(queriesThisFrame);
  }
  assert.deepEqual(queriesPerFrame, [1, 1, 1, 1, 1], 'pass-rotate issues strictly 1 query per sampled frame');
  const snap = tracer.snapshot();
  assert.equal(snap.gpuMode, 'pass-rotate');
  assert.equal(snap.gpuP95Ms, 18.2);
  assert.equal(snap.gpuPasses.paint.mean, 3.2);
  assert.equal(snap.gpuPasses.scene.mean, 11.5);
  assert.equal(snap.gpuPasses['Grade+Out'].mean, 2.1);
  assert.equal(snap.gpuPasses.FXAA.mean, 1.4);
  const compact = JSON.parse(buildCompactProfilerReport(snap));
  assert.equal(compact.gpu.mode, 'pass-rotate');
  assert.equal(compact.gpu.passes.paint.p95, 3.2);
  assert.equal(compact.gpu.passes.scene.p95, 11.5);
  assert.equal(compact.gpu.passes['Grade+Out'].p95, 2.1);
  assert.equal(compact.gpu.passes.FXAA.p95, 1.4);
  tracer.dispose();
});

test('Wave 2: inspectScene splits multi-material groups, resolves character LOD hierarchy, separates shadow candidates when off, and reports submittedGlTris', () => {
  let t = 0;
  // Multi-material mesh with geometry.groups
  const multiMesh = {
    isMesh: true, visible: true, castShadow: true, name: 'Building',
    geometry: {
      index: { count: 900 },
      groups: [
        { start: 0, count: 300, materialIndex: 0 },
        { start: 300, count: 600, materialIndex: 1 },
      ],
    },
    material: [{ name: 'WallMat' }, { name: 'GlassMat' }],
  };
  // Character with ancestor-tagged headgear (:far) and untagged weapon mesh (falls back to actor.character.lodTier='game')
  const headgearChild = {
    isMesh: true, visible: true, castShadow: true, name: 'cap_mesh',
    geometry: { index: { count: 600 } }, material: { name: 'CapMat' },
  };
  const headgearGroup = { visible: true, name: 'headgear:cap:far', children: [headgearChild] };
  headgearChild.parent = headgearGroup;
  const weaponChild = {
    isMesh: true, visible: true, castShadow: false, name: 'slosher_body',
    geometry: { index: { count: 900 } }, material: { name: 'WeaponMat' },
  };
  const charRoot = { visible: true, name: 'squidkid:P1', children: [headgearGroup, weaponChild] };
  headgearGroup.parent = charRoot;
  weaponChild.parent = charRoot;

  const scene = { isScene: true, visible: true, children: [multiMesh, charRoot] };
  const game = {
    R: {
      scene,
      renderer: {
        shadowMap: { enabled: false, autoUpdate: false },
        info: { render: { calls: 12, triangles: 640 }, memory: { geometries: 3, textures: 2 } },
      },
      render() {},
    },
    _frame() { this.R.render(); },
  };
  const env = {
    __G: {
      scene,
      match: { actors: [{ character: { root: charRoot, lodTier: 'game' } }] },
    },
  };
  const tracer = installHitchTracer(game, { env, now: () => ++t });
  try {
    game._frame(1 / 60);
    tracer.record(t, 4, { frameRateHz: 60 });
    const sc = tracer.snapshot().scene;
    assert.equal(sc.visibleTris, 300 + 200 + 300);
    assert.equal(sc.sceneGraphVisibleTris, 800);
    assert.equal(sc.submittedGlTris, 640);
    assert.equal(sc.submittedGlCalls, 12);
    // Multi-material split
    assert.deepEqual(sc.byMat.WallMat, { n: 1, tris: 100 });
    assert.deepEqual(sc.byMat.GlassMat, { n: 1, tris: 200 });
    // Shadow OFF -> active shadowCasters is 0, candidates preserved
    assert.equal(sc.shadowMapEnabled, false);
    assert.equal(sc.shadowCasters, 0);
    assert.equal(sc.shadowTris, 0);
    assert.equal(sc.shadowCasterCandidates, 2);
    assert.equal(sc.shadowCandidateTris, 500);
    // Character LOD: headgear resolved via ancestor ':far', weapon via actor.lodTier 'game' + tracked in charsUntagged
    assert.deepEqual(sc.chars.far, { n: 1, tris: 200 });
    assert.deepEqual(sc.chars.game, { n: 1, tris: 300 });
    assert.deepEqual(sc.charsUntagged, { n: 1, tris: 300 });
  } finally {
    tracer.dispose();
  }
});

test('Wave 3: inspectScene reports charsSkinned, physicalClearcoat, noCull, shadowDynamic/Static; snapshot reports gapMinusWork, ticks, glPeakInWindow', () => {
  let t = 0;
  let glCalls = 5000, glTris = 40000000;
  const charRoot = { name: 'squidkid', visible: true, children: [] };
  const farSkinned = {
    name: 'kid:cloth:far', isMesh: true, isSkinnedMesh: true, visible: true, castShadow: true, parent: charRoot,
    geometry: { index: { count: 900 } }, // 300 tris
    material: { name: 'ClothPhys', isMeshPhysicalMaterial: true, clearcoat: 1 },
  };
  const seaMesh = {
    name: 'Environment/Sea', isMesh: true, visible: true, castShadow: false, frustumCulled: false,
    geometry: { index: { count: 600 } }, // 200 tris
    material: { name: 'SeaMat', type: 'ShaderMaterial' },
  };
  const propMesh = {
    name: 'Crate', isMesh: true, visible: true, castShadow: true,
    geometry: { index: { count: 300 } }, // 100 tris
    material: { name: 'CrateMat', type: 'MeshStandardMaterial' },
  };
  charRoot.children = [farSkinned];
  const scene = { isScene: true, visible: true, children: [charRoot, seaMesh, propMesh] };
  seaMesh.parent = propMesh.parent = charRoot.parent = scene;
  const game = {
    menus: { current: 'title' },
    s3Clock: { ticks: 0, accumulator: 0 },
    R: {
      scene, dynScale: 1,
      renderer: {
        info: {
          get render() { return { calls: glCalls, triangles: glTris }; },
          memory: { geometries: 10, textures: 5 },
          programs: [1, 2],
        },
        domElement: { width: 800, height: 600 },
        getPixelRatio: () => 1,
        shadowMap: { enabled: true, autoUpdate: false },
      },
      render() {},
    },
    _frame() { this.s3Clock.ticks += 2; t += 10; },
  };
  const env = {
    __G: {
      scene,
      level: { manifest: { id: 'mincemeat' } },
      match: { actors: [{ character: { root: charRoot, lodTier: 'far' } }] },
    },
  };
  const tracer = installHitchTracer(game, { env, now: () => t, maxFrames: 30 });
  try {
    // Frame 1: huge lifetime peak on title screen
    t = 100;
    game._frame(1 / 60);
    tracer.record(100, 10, { frameRateHz: 60 });

    // Switch to normal battle frames to roll the window or verify glPeak context
    game.menus.current = null;
    glCalls = 200; glTris = 300000;
    for (let i = 0; i < 3; i++) {
      const start = 150 + i * 50;
      t = start;
      game._frame(1 / 60);
      tracer.record(start, 10, { frameRateHz: 60 });
    }
    const snap = tracer.snapshot();
    assert.equal(snap.glPeak.tris, 40000000);
    assert.equal(snap.glPeak.atScreen, 'title');
    assert.equal(snap.glPeak.atStage, 'mincemeat');
    assert.equal(snap.glPeak.atFrameId, 1);
    assert.equal(snap.glPeakInWindow.tris, 40000000); // still in 240-frame window
    assert.equal(snap.gpuSampleEvery, 7);
    assert.equal(snap.pacing.gapMinusWorkP50, 40);
    assert.equal(snap.pacing.ticksP50, 2);
    assert.equal(snap.pacing.ticksMax, 2);

    const sc = snap.scene;
    assert.deepEqual(sc.chars.far, { n: 1, tris: 300 }, 'chars[tier] shape preserved');
    assert.deepEqual(sc.charsSkinned.far, { n: 1, tris: 300 });
    assert.deepEqual(sc.physicalClearcoat, { n: 1, tris: 300 });
    assert.deepEqual(sc.noCull, { n: 1, tris: 200 });
    assert.deepEqual(sc.shadowDynamic, { n: 1, tris: 300 });
    assert.deepEqual(sc.shadowStatic, { n: 1, tris: 100 });
    assert.equal(sc.shadowDynamic.n + sc.shadowStatic.n, sc.shadowCasterCandidates);
    assert.equal(sc.shadowDynamic.tris + sc.shadowStatic.tris, sc.shadowCandidateTris);
  } finally {
    tracer.dispose();
  }
});
