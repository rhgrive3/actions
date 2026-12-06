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

test('hitch tracer records per-pass GPU breakdown (shadow, scene, post passes, paint) in snapshot and compact report', () => {
  let t = 0, qSeq = 0;
  const queryNanos = new Map();
  const timings = [18_200_000, 0, 3_200_000, 11_500_000, 2_100_000, 1_400_000]; // frame1 outer total, frame2 pre-shadow scene, shadow, post-shadow scene, Grade+Out, FXAA (ns)
  let ti = 0;
  const ext = { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb };
  const gl = {
    QUERY_RESULT_AVAILABLE: 0x8867, QUERY_RESULT: 0x8866,
    getExtension(n) { return n === 'EXT_disjoint_timer_query_webgl2' ? ext : null; },
    createQuery() { return { id: ++qSeq }; },
    beginQuery(_t, q) { this._cur = q; },
    endQuery() { queryNanos.set(this._cur, timings[ti++] || 0); this._cur = null; },
    getParameter(p) { return p === ext.GPU_DISJOINT_EXT ? 0 : 0; },
    getQueryParameter(q, p) { return p === gl.QUERY_RESULT_AVAILABLE ? 1 : (queryNanos.get(q) ?? 0); },
    deleteQuery() {},
  };
  const shadowMap = { enabled: true, autoUpdate: false, needsUpdate: true, render() {} };
  const renderPass = { enabled: true, render() { shadowMap.render(); } };
  const grade = { enabled: true, material: { name: 'GradeOutput' }, render() {} };
  const fxaa = { enabled: true, render() {} };
  const composer = { passes: [renderPass, grade, fxaa], renderTarget1: { width: 1359, height: 789, depthBuffer: false }, renderTarget2: { samples: 0 }, render() { for (const p of this.passes) if (p.enabled) p.render(); } };
  const game = {
    R: {
      renderer: { capabilities: { isWebGL2: true }, getContext: () => gl, shadowMap, domElement: { width: 1359, height: 789 }, getPixelRatio: () => 1.2 },
      composer, renderPass, grade, _gradeOutputMat: grade.material, fxaa, dynScale: 1,
      render() { composer.render(); },
    },
    _frame() { this.R.render(); },
  };
  const tracer = installHitchTracer(game, { env: { __G: {} }, now: () => ++t, gpuEvery: 1 });
  game._frame(1 / 60);
  tracer.record(t, 6, { frameRateHz: 60, phase: 'battle', scale: 1 });
  game._frame(1 / 60);
  tracer.record(t, 6, { frameRateHz: 60, phase: 'battle', scale: 1 });
  const snap = tracer.snapshot();
  assert.equal(snap.gpuP95Ms, 18.2);
  assert.equal(snap.gpuPasses.shadow.mean, 3.2);
  assert.equal(snap.gpuPasses.scene.mean, 11.5);
  assert.equal(snap.gpuPasses['Grade+Out'].mean, 2.1);
  assert.equal(snap.gpuPasses.FXAA.mean, 1.4);
  const compact = JSON.parse(buildCompactProfilerReport(snap));
  assert.equal(compact.gpu.passes.shadow.p95, 3.2);
  assert.equal(compact.gpu.passes.scene.p95, 11.5);
  assert.equal(compact.gpu.passes['Grade+Out'].p95, 2.1);
  assert.equal(compact.gpu.passes.FXAA.p95, 1.4);
  tracer.dispose();
});
