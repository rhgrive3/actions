import test from 'node:test';
import assert from 'node:assert/strict';
import { createGpuRenderTimer, installHitchTracer } from '../range-hitch-tracer.mjs';
import { installPlatformGame } from '../platform-game.mjs';

function fixture() {
  let now = 0, active = null, qid = 0, ready = true, disjoint = false;
  let throwOnResult = false;
  const draws = [], submitted = [], created = [], deleted = [], resultReads = [];
  const ext = { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb };
  const gl = {
    QUERY_RESULT_AVAILABLE: 0x8867, QUERY_RESULT: 0x8866,
    getExtension: name => name === 'EXT_disjoint_timer_query_webgl2' ? ext : null,
    getParameter(key) {
      assert.equal(key, ext.GPU_DISJOINT_EXT);
      const value = disjoint; disjoint = false; // read consumes the shared flag
      return value;
    },
    createQuery() { const q = { id: ++qid, commands: [] }; created.push(q); return q; },
    beginQuery(target, q) {
      assert.equal(target, ext.TIME_ELAPSED_EXT);
      assert.equal(active, null, 'GL never has overlapping TIME_ELAPSED_EXT queries');
      active = q;
      submitted.push(q);
    },
    endQuery(target) {
      assert.equal(target, ext.TIME_ELAPSED_EXT);
      assert.ok(active);
      active = null;
    },
    getQueryParameter(q, type) {
      if (type === gl.QUERY_RESULT_AVAILABLE) return ready;
      assert.ok(ready, 'never read a pending GPU query synchronously');
      resultReads.push(q);
      if (throwOnResult) throw Error('query result failure');
      return q.id * 1e6;
    },
    deleteQuery(q) { deleted.push(q); },
  };
  function command(name) {
    draws.push(name);
    active?.commands.push(name);
    now += 1;
  }
  const atlasScene = {}, atlasTarget = {}, emptyMipScene = {};
  let target = null;
  const renderer = {
    capabilities: { isWebGL2: true }, getContext: () => gl, getRenderTarget: () => target,
    render(drawScene) { command(drawScene === atlasScene ? (target === atlasTarget ? 'paint' : 'wrong-target') : 'mip-only'); },
  };
  const paint = {
    scene: atlasScene, rt: atlasTarget, renderer,
    flush() { command('flush'); },
    _drawQuads(noop = false) {
      if (noop) return;
      target = atlasTarget;
      renderer.render(atlasScene);
      target = null;
    },
  };
  const capturedDraw = paint._drawQuads.bind(paint); // tick-batch style captured submission
  const G = { level: { manifest: { id: 'gpu-fixture' } }, mode: 'menu', paint };
  const scene = { name: 'renderPass', render() { command('shadow'); command('scene'); } };
  const grade = { material: {}, render() { command('grade'); } };
  const extra = { enabled: false, material: {}, render() { command('fused-grade'); } };
  const fxaa = { render() { command('fxaa'); } };
  const composer = {
    passes: [scene, grade, extra, fxaa],
    render() { for (const p of this.passes) if (p.enabled !== false) p.render(); },
  };
  const options = { renderFirst: false, duplicateRender: false, fused: false, noPaint: false, noRender: false, nested: false };
  const R = {
    renderer,
    composer, renderPass: scene, grade, extraPass: extra, fxaa,
    _gradeOutputMat: grade.material, _extraGradeOutputMat: {}, dynScale: 1,
    render() {
      // Fusion changes ownership and material at execution, not frame entry.
      grade.enabled = !options.fused; extra.enabled = options.fused;
      if (options.fused) extra.material = R._extraGradeOutputMat;
      command('render-enter'); composer.render(); command('render-exit');
    },
  };
  const env = { __G: G };
  const game = { R, match: { state: 'playing' }, _frame(dt, child = false) {
    if (options.nested && !child) this._frame(dt, true);
    const paint = () => {
      if (options.noPaint) return;
      G.paint.flush();
      G.paint._drawQuads(true); // no-op does not consume the query
      renderer.render(atlasScene); // same scene with wrong target
      target = atlasTarget; renderer.render(emptyMipScene); target = null;
      capturedDraw();
      for (let i = 0; i < 2; i++) G.paint._drawQuads();
    };
    const render = () => {
      if (options.noRender) return;
      this.R.render();
      if (options.duplicateRender) this.R.render();
    };
    if (options.renderFirst) { render(); paint(); } else { paint(); render(); }
  } };
  const trace = mode => installHitchTracer(game, { env, now: () => now, gpuEvery: 1, gpuMode: mode });
  const frame = tracer => {
    now += 16;
    const start = now;
    const firstQuery = submitted.length;
    game._frame(1 / 60);
    tracer.record(start, now - start, { frameRateHz: 60, scale: R.dynScale });
    return submitted.slice(firstQuery);
  };
  return { env, G, gl, R, game, trace, frame, options, grade, fxaa, draws, submitted, created, deleted, resultReads,
    now: () => now, setReady(x) { ready = x; }, disjoint() { disjoint = true; }, failResult() { throwOnResult = true; } };
}

test('R02 whole-frame allows one full render query even with repeated paint, render and recursive _frame', () => {
  for (const renderFirst of [false, true]) {
    const f = fixture(), tracer = f.trace('whole-frame');
    f.options.renderFirst = renderFirst; f.options.duplicateRender = true; f.options.nested = true;
    try {
      assert.deepEqual(f.frame(tracer).map(q => q.commands),
        [['render-enter', 'shadow', 'scene', 'grade', 'fxaa', 'render-exit']]);
      assert.equal(f.created.length, 1);
      assert.deepEqual(f.draws.filter(x => x === 'paint'), Array(6).fill('paint'), 'all paint draws still execute');
      assert.equal(f.draws.filter(x => x === 'render-enter').length, 4, 'all render calls still execute');
      const snap = tracer.snapshot();
      assert.equal(snap.gpuPaintSamples, 0);
      assert.equal(snap.gpuPaint, 'not-selected');
      assert.equal(snap.latest.gpuCommandsMs, 1);
      assert.equal(snap.latest.gpuPaintCommandsMs, null);
      assert.equal(snap.gpuStats.shared.submitted, 1);
    } finally { tracer.dispose(); }
  }
});

test('R02 rotates exactly one real scope per sampled frame and labels fusion at execution time', () => {
  const f = fixture(), tracer = f.trace('pass-rotate');
  const gradeRender = f.grade.render;
  f.options.duplicateRender = true;
  const scopes = [
    ['render-enter', 'shadow', 'scene', 'grade', 'fxaa', 'render-exit'],
    ['paint'],
    ['shadow', 'scene'],
    ['fused-grade'],
    ['fxaa'],
    ['render-enter', 'shadow', 'scene', 'fused-grade', 'fxaa', 'render-exit'],
  ];
  try {
    tracer.startCapture();
    for (let i = 0; i < scopes.length; ++i) {
      f.options.renderFirst = i % 2 !== 0;
      f.options.fused = i >= 3;
      assert.deepEqual(f.frame(tracer).map(q => q.commands), [scopes[i]], 'slot ' + (i + 1));
      assert.equal(f.grade.render, gradeRender, 'temporary method wrapper is removed');
    }
    const [whole, paint, scene, grade, fxaa, again] = JSON.parse(tracer.captureReport()).frames;
    assert.equal(whole.gpuCommandsMs, 1);
    assert.equal(whole.gpuPaintCommandsMs, null);
    assert.equal(paint.gpuPaintCommandsMs, 2);
    assert.equal(paint.gpuCommandsMs, null);
    assert.deepEqual(scene.gpuPasses, { scene: 3 });
    assert.deepEqual(grade.gpuPasses, { 'Grade+ScreenFX+Out': 4 });
    assert.deepEqual(fxaa.gpuPasses, { FXAA: 5 });
    assert.equal(again.gpuCommandsMs, 6);
    assert.equal(tracer.snapshot().gpuStats.shared.targetFrames, 6);
    assert.equal(tracer.snapshot().gpuStats.shared.submitted, 6);
  } finally { tracer.dispose(); }
});

test('R02 missing paint or FXAA does not borrow a scene query or mislabel a slot', () => {
  const f = fixture(), tracer = f.trace('pass-rotate');
  f.options.noPaint = true;
  f.fxaa.enabled = false;
  try {
    const counts = [];
    for (let i = 0; i < 5; ++i) counts.push(f.frame(tracer).length);
    assert.deepEqual(counts, [1, 0, 1, 1, 0]);
    const snap = tracer.snapshot();
    assert.equal(snap.gpuStats.shared.targetFrames, 5);
    assert.equal(snap.gpuStats.shared.submitted, 3);
    assert.equal(snap.gpuPasses['Grade+Out'].mean, 3);
    assert.equal(snap.gpuPasses.FXAA, undefined);
  } finally { tracer.dispose(); }
});

test('R07 disjoint read cannot leave outstanding paint queries valid', () => {
  const f = fixture(), tracer = f.trace('pass-rotate');
  f.setReady(false);
  try {
    f.frame(tracer); f.frame(tracer);
    f.disjoint();
    f.setReady(true);
    tracer.pollGpu();
    assert.equal(f.resultReads.length, 0, 'all context queries must be dropped on the same disjoint event');
    assert.equal(f.deleted.length, 2, 'one scene and one paint query discarded');
    const snap = tracer.snapshot();
    assert.equal(snap.gpuSamples, 0);
    assert.equal(snap.gpuPaintSamples, 0);
  } finally { tracer.dispose(); }
});

test('R02 never opens or ends an externally owned TIME_ELAPSED_EXT query', () => {
  const f = fixture(), t = createGpuRenderTimer(f.R.renderer, { every: 1 });
  f.gl.CURRENT_QUERY = 0x8865;
  let externalActive = true;
  f.gl.getQuery = (target, name) => {
    assert.equal(target, 0x88bf);
    assert.equal(name, f.gl.CURRENT_QUERY);
    return externalActive ? {} : null;
  };
  try {
    assert.equal(t.begin(1), false);
    assert.equal(f.created.length, 0);
    externalActive = false;
    assert.equal(t.begin(1), false, 'no retry after external conflict in the same frame');
    assert.equal(t.begin(2), true);
    t.end();
  } finally { t.dispose(); }
});

test('R07 one consumed disjoint flag discards ALL unsettled types and invalidates dynres telemetry', () => {
  const f = fixture(), tracer = f.trace('pass-rotate');
  try {
    f.frame(tracer);
    const sceneSample = f.R._iwGpuSceneSample;
    assert.equal(sceneSample.ms, 1);
    assert.equal(sceneSample.match, f.game.match);
    assert.equal(sceneSample.scale, 1);
    assert.ok(sceneSample.sampledAtMs < f.now(), 'timestamp belongs to query submission, not poll');
    f.setReady(false);
    for (let i = 0; i < 3; ++i) f.frame(tracer); // paint, scene, grade all in flight
    assert.equal(tracer.snapshot().gpuStats.shared.pending, 3);
    f.disjoint();
    f.setReady(true);
    tracer.pollGpu();
    assert.equal(f.resultReads.length, 1, 'only the prior validated result was read');
    assert.equal(f.R._iwGpuSceneSample, undefined);
    const snap = tracer.snapshot();
    assert.equal(snap.gpuStats.shared.disjoint, 3);
    assert.equal(snap.gpuStats.scene.disjoint, 2);
    assert.equal(snap.gpuStats.paint.disjoint, 1);
    assert.equal(snap.gpuStats.shared.pending, 0);
    assert.equal(f.deleted.length, 4);
    assert.equal(snap.gpuSamples, 1, 'already validated history remains historical evidence');
    f.frame(tracer); // FXAA must not revive the whole-scene sample.
    assert.equal(f.R._iwGpuSceneSample, undefined);
    f.frame(tracer);
    assert.equal(f.R._iwGpuSceneSample.ms, 6, 'only a new settled whole query may republish');
  } finally { tracer.dispose(); }
  assert.equal(f.R._iwGpuSceneSample, undefined);
});

test('R07 does not publish timing settled after a scale, match, mode or context replacement', () => {
  for (const invalidator of [
    f => { f.R.dynScale = .75; },
    f => { f.game.match = {}; },
    f => { f.G.level = {}; },
    (_f, trace) => { trace.setGpuMode('pass-rotate'); },
    f => { f.R.renderer.getContext = () => ({}); },
  ]) {
    const f = fixture(), tracer = f.trace('whole-frame');
    try {
      f.setReady(false);
      f.frame(tracer);
      invalidator(f, tracer);
      f.setReady(true);
      tracer.pollGpu();
      assert.equal(f.R._iwGpuSceneSample, undefined);
      assert.equal(f.deleted.length, 1, 'pending handle cleaned on the producing context');
    } finally { tracer.dispose(); }
  }
});

test('R07 internal timer does not leak or publish from a failed read; native throw also remains a throw', () => {
  const f = fixture(), t = createGpuRenderTimer(f.R.renderer, { every: 1 });
  assert.equal(t.begin(1, 'paint'), true);
  t.end();
  assert.equal(t.begin(2), true);
  t.end();
  f.failResult();
  assert.deepEqual(t.poll(), []);
  assert.equal(t.status, 'error');
  assert.equal(t.stats().pending, 0);
  assert.equal(f.deleted.length, 2);
  assert.equal(t.begin(3), false);
  t.dispose();

  const native = fixture(), sentinel = Error('native draw failure');
  const tracer = native.trace('whole-frame');
  native.R.render = () => { throw sentinel; };
  try {
    assert.throws(() => native.frame(tracer), e => e === sentinel);
    tracer.pollGpu();
    assert.equal(native.created.length, 1);
    assert.equal(native.deleted.length, 1, 'an interrupted render is not treated as a completed sample');
    assert.equal(native.resultReads.length, 0);
    assert.equal(native.R._iwGpuSceneSample, undefined);
  } finally { tracer.dispose(); }
});

function mockPage(search, G) {
  let nextRaf = 0, now = performance.now(), copied;
  const raf = new Map(), nodes = [];
  const listeners = { addEventListener() {}, removeEventListener() {} };
  const document = { ...listeners, documentElement: { lang: 'en' }, hidden: false, hasFocus: () => true,
    body: { appendChild(node) { nodes.push(node); } },
    createElement: name => ({ nodeName: name, style: {}, dataset: {}, children: [], handlers: {},
      addEventListener(type, fn) { this.handlers[type] = fn; },
      appendChild(node) { this.children.push(node); }, setAttribute() {}, remove() {} }) };
  const env = {
    ...listeners, document, location: { search }, screen: { orientation: listeners }, __G: G,
    performance: { now: () => now }, Date: { now: () => now },
    navigator: { clipboard: { writeText: async text => { copied = text; } } },
    requestAnimationFrame(fn) { raf.set(++nextRaf, fn); return nextRaf; },
    cancelAnimationFrame(id) { raf.delete(id); }, console,
  };
  return { env, tick() {
    const callbacks = [...raf.values()]; raf.clear(); now += 1000 / 60;
    for (const cb of callbacks) cb(now);
  }, async copy() {
    await nodes.find(n => n.id === 'inkwave-copy-frame-trace').handlers.click();
    return JSON.parse(copied);
  } };
}

test('R03 URL flag runs the real RAF installation, selected cadence and Copy trace JSON, with OFF control', async () => {
  const cases = [
    ['?profileRange=1&gpuMode=pass-rotate', 'pass-rotate', 1],
    ['?profileRange=1&gpuMode=bad-value', 'whole-frame', 0],
    ['?gpuMode=pass-rotate', null, 0],
  ];
  for (const [search, mode, paintCount] of cases) {
    const f = fixture(), page = mockPage(search, f.G);
    class Game {
      _frame(dt) { f.game._frame.call(this, dt); }
      _dynRes() {}
    }
    installPlatformGame(Game, f.G, page.env); // real dynamic imports, not a stub loader
    const game = new Game();
    Object.assign(game, { R: f.R, settings: { debugMode: false, frameRate: 'display' }, fpsAcc: 0, fpsN: 0 });
    game._loop();
    try {
      if (mode) {
        for (let i = 0; i < 30 && !game._rangeFrameProbe; i++)
          await new Promise(resolve => setTimeout(resolve, 2));
        assert.ok(game._rangeFrameProbe?.ready);
        assert.ok(await game._rangeFrameProbe.ready);
      }
      for (let i = 0; i < 36; ++i) page.tick();
      if (!mode) {
        assert.equal(game._rangeFrameProbe, null);
        assert.equal(f.created.length, 0, 'ordinary frames never create GPU queries');
      } else {
        const report = await page.copy();
        assert.equal(report.gpu.mode, mode);
        assert.equal(report.gpu.paintSamples, paintCount);
        assert.equal(report.gpu.submitted, 5);
        assert.equal(report.gpu.unsettled, 0);
        assert.match(report.gpu.caveat, /paint is first atlas submission only/);
        if (mode === 'pass-rotate') {
          assert.ok(report.gpu.passes.scene && report.gpu.passes['Grade+Out'] && report.gpu.passes.FXAA);
        }
      }
    } finally { game.disposePlatform(); }
  }
});
