// Starting the next frame without waiting for a late display callback.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createFrameFences, frameAheadSelector, PlatformFrameDriver } from '../platform-lifecycle.mjs';

// A model of the measured case, not of a real iPad: the display callback of a
// frame comes at the first refresh after the GPU has finished drawing it.
function run({ cpu, gpu, ahead = true, ms = 4000, cap = 60, stop = null }) {
  let now = 0, id = 0, gpuFree = 0, running = 0, inside = false;
  const events = [], frames = [], fences = [];
  const at = (time, run) => { const e = { time, key: ++id, run }; events.push(e); return e.key; };
  const cancel = key => { const i = events.findIndex(e => e.key === key); if (i >= 0) events.splice(i, 1); };
  const refresh = 1000 / 60, nextRefresh = t => Math.ceil((t + 1e-6) / refresh) * refresh;
  const env = { document: { hidden: false }, performance: { now: () => now }, Date: { now: () => now },
    requestAnimationFrame: cb => { const t = nextRefresh(Math.max(now, gpuFree)); return at(t, () => cb(t)); }, cancelAnimationFrame: cancel,
    setTimeout: (cb, delay) => at(now + Math.max(1, delay), cb), clearTimeout: cancel,
    MessageChannel: class { constructor() { this.port1 = { close() {} }; this.port2 = { postMessage: data => at(now, () => this.port1.onmessage?.({data})), close() {} }; } } };
  const gl = { SYNC_GPU_COMMANDS_COMPLETE: 1, SYNC_STATUS: 2, SIGNALED: 3, UNSIGNALED: 4, flush() {}, isContextLost: () => false,
    fenceSync: () => { const f = { at: gpuFree }; fences.push(f); return f; }, deleteSync: f => { f.deleted = true; },
    getSyncParameter: f => now >= f.at ? 3 : 4 };
  const driver = new PlatformFrameDriver({ env, active: true, focused: true, subscribe: () => () => {} }, (dt, elapsed, time) => {
    assert.equal(inside, false); inside = true;
    running = fences.filter(f => f.at > now).length;
    frames.push({ start: now, dt, time, unfinished: running });
    now += cpu; gpuFree = Math.max(now, gpuFree) + gpu; inside = false;
  }, () => {}, () => cap);
  driver.afterPaint = () => true; driver.fences = createFrameFences(() => gl); driver.ahead = () => typeof ahead === 'function' ? ahead(now) : ahead;
  driver.start();
  while (events.length) {
    events.sort((a, b) => a.time - b.time || a.key - b.key);
    const e = events.shift(); if (e.time > ms) break;
    now = Math.max(now, e.time); e.run();
    if (stop && now > stop.at) { stop.run(driver); stop = null; }
  }
  const steady = frames.filter(f => f.start > 500);
  return { frames, fences, driver, events, gap: (steady.at(-1).start - steady[0].start) / (steady.length - 1) };
}

test('CPU and GPU overlap when the display callback waits for the GPU', () => {
  for (const [cpu, gpu] of [[12, 17], [8, 15], [6, 16]]) {
    const off = run({ cpu, gpu, ahead: false }), on = run({ cpu, gpu });
    assert.ok(off.gap > 30, `waiting: ${off.gap}`);
    assert.ok(on.gap < Math.max(gpu, 1000 / 60) + 3, `cpu ${cpu} gpu ${gpu}: ${on.gap}`);
    assert.ok(on.driver.metrics.ahead > 0);
    assert.ok(on.frames.every(f => f.unfinished <= 2));
  }
});

test('a game that already keeps its rate stays at one frame per refresh', () => {
  const on = run({ cpu: 4, gpu: 5 }), off = run({ cpu: 4, gpu: 5, ahead: false });
  assert.ok(Math.abs(on.gap - off.gap) < .2, `${on.gap} ${off.gap}`);
});

test('game time neither runs back nor gets lost, also when the mode changes while playing', () => {
  for (const ahead of [true, now => Math.floor(now / 700) % 2 === 1]) {
    const { frames, driver } = run({ cpu: 12, gpu: 17, ahead });
    assert.ok(frames.every(f => f.dt >= 0)); assert.equal(driver.metrics.gaps, 0);
    const sum = frames.reduce((n, f) => n + f.dt * 1000, 0);
    assert.ok(Math.abs(sum - (frames.at(-1).time - frames[0].time)) < 1e-6);
  }
});

test('stop leaves no timer, callback or fence behind; off never touches the GPU', () => {
  const { driver, events, fences, frames } = run({ cpu: 12, gpu: 17, stop: { at: 1000, run: d => d.stop() } });
  assert.equal(events.length, 0); assert.ok(frames.at(-1).start < 1100); assert.equal(driver.running, false);
  assert.ok(fences.length && fences.every(f => f.deleted));
  assert.equal(run({ cpu: 12, gpu: 17, ahead: false }).fences.length, 0);
});

test('off by default; the run-time value wins over the query', () => {
  const pick = (frameAhead, search = '') => frameAheadSelector({ frameAhead }, { location: { search } })();
  assert.equal(pick(undefined), false); assert.equal(pick(undefined, '?iwFrameAhead=1'), true);
  assert.equal(pick(false, '?iwFrameAhead=1'), false); assert.equal(pick(true), true);
});
