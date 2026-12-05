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
