// The whole frame runs in a task right after its requestAnimationFrame callback.
import assert from 'node:assert/strict';
import test from 'node:test';
import { afterPaintSelector, PlatformFrameDriver, PlatformLifecycle } from '../platform-lifecycle.mjs';

function setup({ hz = 60, work = 5, after = true, channel = true, cap = 60 } = {}) {
  let now = 0, id = 0; const rafs = new Map(), timers = new Map(), tasks = [], frames = [], where = []; let inRaf = false, closed = 0;
  const env = { document: { hidden: false }, performance: { now: () => now }, Date: { now: () => now },
    requestAnimationFrame: cb => { rafs.set(++id, cb); return id; }, cancelAnimationFrame: key => rafs.delete(key),
    setTimeout: (cb, delay) => { timers.set(++id, { cb, at: now + delay }); return id; }, clearTimeout: key => timers.delete(key) };
  if (channel) env.MessageChannel = class { constructor() { this.port1 = { close() { closed++; } }; this.port2 = { postMessage: data => tasks.push(() => this.port1.onmessage?.({ data })), close() { closed++; } }; } };
  const owner = { env, active: true, focused: true, subscribe: () => () => {} };
  const driver = new PlatformFrameDriver(owner, (dt, elapsed, time) => { frames.push([dt, elapsed, time]); where.push(inRaf ? 'raf' : 'task'); now += work; }, () => {}, () => cap);
  driver.afterPaint = () => after;
  const drain = () => { while (tasks.length) tasks.shift()(); };
  const vsync = n => { const at = n * 1000 / hz; for (const [key, t] of [...timers]) if (t.at <= at) { timers.delete(key); now = Math.max(now, t.at); t.cb(); }
    if (now > at) return; now = at; inRaf = true; for (const [key, cb] of [...rafs]) { rafs.delete(key); cb(now); } inRaf = false; };
  return { driver, frames, where, rafs, timers, tasks, drain, vsync, closed: () => closed, set: v => { after = v; } };
}

for (const [hz, cap, work] of [[60, 60, 5], [60, 60, 12], [120, 60, 5], [120, 0, 3], [90, 60, 5]]) test(`same frames and time steps as the classic order (${hz} Hz, cap ${cap}, ${work} ms)`, () => {
  const run = after => { const s = setup({ hz, cap, work, after }); s.driver.start(); for (let n = 0; n < 240; n++) { s.vsync(n); s.drain(); } return s; };
  const a = run(false), b = run(true);
  assert.deepEqual(b.frames, a.frames);
  assert.deepEqual([...new Set(a.where)], ['raf']); assert.deepEqual([...new Set(b.where)], ['task']);
});

test('one frame at a time: nothing is scheduled until the posted frame has run', () => {
  const s = setup(); s.driver.start(); s.vsync(0);
  s.driver.schedule(); assert.equal(s.rafs.size + s.timers.size, 0); assert.equal(s.tasks.length, 1);
  s.drain(); assert.equal(s.frames.length, 1); assert.equal(s.rafs.size + s.timers.size, 1);
});

test('messages that arrived during the display update run before the frame', () => {
  const s = setup(); s.driver.start(); s.vsync(0); let seen = null;
  s.tasks.push(() => { seen = s.frames.length; }); s.drain();
  assert.equal(seen, 0); assert.equal(s.frames.length, 1);
});

test('a frame posted before a suspend, stop or dispose never runs', () => {
  for (const end of ['reset', 'stop', 'dispose']) {
    const s = setup(); s.driver.start(); s.vsync(0); s.driver[end]('hidden'); s.drain();
    assert.equal(s.frames.length, 0, end); if (end === 'dispose') assert.equal(s.closed(), 2);
  }
  const s = setup(); s.driver.start(); s.vsync(0); s.driver.reset('resume'); s.driver.schedule(); s.drain(); s.vsync(1); s.drain();
  assert.equal(s.frames.length, 1); assert.equal(s.frames[0][0], 0, 'no time passes across the suspend');
});

test('queued messages from both old turns cannot consume the resumed frame’s Worker wait', () => {
  for (const completedTurns of [0, 1]) {
    const s = setup();
    s.driver.start(); s.vsync(0);
    if (completedTurns) s.tasks.shift()();
    s.driver.reset('suspend'); s.driver.schedule();
    // The old queued task has not been delivered when the page’s new rAF runs.
    s.vsync(1);
    let framesDuringWorkerReply = null;
    s.tasks.push(() => { framesDuringWorkerReply = s.frames.length; });
    s.drain();
    assert.equal(framesDuringWorkerReply, 0, 'Worker reply precedes the resumed draw');
    assert.deepEqual(s.frames, [[0, 0, 1000 / 60]], 'one resumed frame, no old frame or extra delay');
    assert.equal(s.rafs.size + s.timers.size, 1);
    s.vsync(2); s.drain();
    assert.equal(s.frames.length, 2, 'normal pacing continues');
  }
});

test('the order can change between frames, and a browser without MessageChannel stays classic', () => {
  const s = setup(); s.driver.start(); for (let n = 0; n < 6; n++) { s.set(n % 2 === 0); s.vsync(n); s.drain(); }
  assert.equal(s.frames.length, 6); assert.deepEqual(new Set(s.where), new Set(['raf', 'task']));
  const old = setup({ channel: false }); old.driver.start(); old.vsync(0); assert.deepEqual(old.where, ['raf']);
});

test('default on for touch iPhone/iPad only; the run-time value wins over the query', () => {
  const pick = (mobile, search = '', afterPaint) => afterPaintSelector({ mobile, afterPaint }, { location: { search } })();
  const ios = { ios: true, touch: true };
  assert.equal(pick(ios), true); assert.equal(pick({ ios: false, touch: true }), false); assert.equal(pick(undefined), false);
  assert.equal(pick(ios, '?iwAfterPaint=0'), false); assert.equal(pick(undefined, '?iwAfterPaint=1'), true);
  assert.equal(pick(ios, '?iwAfterPaint=0', true), true); assert.equal(pick(ios, '', false), false);
});

test('the page owner remembers when the page last came back, from startup on', () => {
  let now = 5; const doc = {}, win = {}, on = map => (type, fn) => { map[type] = fn; };
  const document = { hidden: false, addEventListener: on(doc) }, owner = new PlatformLifecycle({ document, addEventListener: on(win), Date: { now: () => now } });
  assert.equal(owner.shownAt, null);
  document.hidden = true; doc.visibilitychange(); assert.equal(owner.shownAt, null);
  now = 90; document.hidden = false; doc.visibilitychange(); assert.equal(owner.shownAt, 90);
  now = 95; win.pageshow({ persisted: false }); assert.equal(owner.shownAt, 90); win.pageshow({ persisted: true }); assert.equal(owner.shownAt, 95);
});
