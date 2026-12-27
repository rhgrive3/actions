import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import v8 from 'node:v8';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installRecoveryEntryGuards } from '../runtime/recovery-gate.mjs';

if (!vm.SourceTextModule) {
  test('native context resume subprocess', () => {
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    execFileSync(process.execPath, ['--experimental-vm-modules', '--test', fileURLToPath(import.meta.url)], { env, stdio: 'pipe' });
  });
} else {
const frames = [];
const context = vm.createContext({ AbortController, console, requestAnimationFrame: f => frames.push(f) });
const stubs = { three: { Color: class {} }, './ink-log.mjs': { InkLog: class {} } };
const mod = new vm.SourceTextModule(fs.readFileSync(new URL('../runtime/native-context-resume.mjs', import.meta.url), 'utf8'), { context });
await mod.link(name => { const v = stubs[name]; assert(v, name); return new vm.SyntheticModule(Object.keys(v), function () { for (const k in v) this.setExport(k, v[k]); }, { context }); });
await mod.evaluate();
const { redrawInk, ignoreStaleDeletes, installContextResume, createContextResume, canResumeContext, RESTORE_WAIT_MS, RESUMES_PER_MATCH } = mod.namespace;

function element() {
  return { style: {}, children: [], attributes: {}, setAttribute(k, v) { this.attributes[k] = v; }, addEventListener() {},
    append(...x) { this.children.push(...x); }, appendChild(x) { x.parent = this; this.children.push(x); },
    remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); } };
}
const f_gl = { isContextLost: () => true };
function fixture() {
  const timers = new Map(), listeners = new Map(), calls = { pause: 0, stop: 0, note: 0 };
  let id = 0;
  const document = { hidden: false, body: element(), createElement: element,
    addEventListener(k, f) { listeners.set(k, f); }, removeEventListener(k, f) { if (listeners.get(k) === f) listeners.delete(k); } };
  const env = { document, console: { warn() {} }, performance: { now: () => 0 },
    setTimeout(f, ms) { timers.set(++id, { f, ms }); return id; }, clearTimeout(i) { timers.delete(i); } };
  const match = { state: 'playing', paused: false, attract: false, _inkLog: { complete: true } };
  const game = { match, nativeWorld: { disposed: false, textureProfile: {} },
    matchWorkerStats: { state: 'running', sent: 0, received: 0 }, platform: { restoreRenderer() {} },
    pause() { calls.pause++; match.paused = true; } };
  const G = { match, game, net: null, netm: null };
  const R = { _contextLost: true, _contextLostInMatch: true, renderer: { domElement: { __nativeGpuNote() { calls.note++; } }, getContext: () => f_gl },
    _showContextRecovery() { calls.stop++; } };
  return { env, document, timers, listeners, calls, match, game, G, R, resume: createContextResume(game, G, () => {}, env) };
}
const fire = f => { const [[id, t]] = f.timers; f.timers.delete(id); t.f(); };

test('an offline Worker match pauses under a notice instead of ending', () => {
  const f = fixture();
  assert.equal(f.resume.lost(f.R), true);
  assert.equal(f.match.paused, true); assert.equal(f.calls.pause, 1); assert.equal(f.calls.stop, 0);
  assert.equal(f.document.body.children.length, 1);
  assert.equal([...f.timers.values()][0].ms, RESTORE_WAIT_MS);
});

test('without a restore event the former reload screen appears, once, with its note', () => {
  const f = fixture(); f.resume.lost(f.R); fire(f);
  assert.deepEqual([f.calls.stop, f.calls.note], [1, 1]);
  assert.equal(f.document.body.children.length, 0, 'the notice is gone');
  assert.equal(f.match.paused, true); assert.equal(f.R._contextLost, true);
  assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
  assert.equal(f.resume.restored(), false, 'a late restore keeps the reload screen');
});

test('objects of a lost context are never deleted, newer ones are', () => {
  const dropped = [], gl = {};
  for (const kind of ['Buffer', 'Framebuffer', 'Program', 'Renderbuffer', 'Shader', 'Texture', 'VertexArray']) {
    gl['create' + kind] = () => ({ kind }); gl['delete' + kind] = o => { dropped.push(o); };
  }
  const old = gl.createTexture();
  ignoreStaleDeletes(gl);
  const second = gl.createTexture(), shader = gl.createShader('type');
  gl.deleteTexture(old); gl.deleteTexture(second); gl.deleteShader(shader); gl.deleteBuffer(null);
  assert.deepEqual(dropped, [second, shader, null]);
  const third = gl.createTexture();
  ignoreStaleDeletes(gl);
  gl.deleteTexture(third); gl.deleteTexture(gl.createTexture());
  assert.equal(dropped.length, 4);
});

test('Worker replies on their way are accepted only while the graphics come back', () => {
  const f = fixture();
  class Game { _beginMatchFlow() { return { current: () => true }; } resume() { return 'resumed'; } }
  installRecoveryEntryGuards(Game);
  const page = Object.assign(new Game(), { R: f.R }), flow = page._beginMatchFlow();
  assert.equal(flow.current(), false, 'an ordinary loss ends the flow');
  f.resume.lost(f.R);
  assert.equal(flow.current(), true); assert.equal(page.resume(), false, 'play stays closed');
  page._nativeWorldRecoveryFatal = {}; assert.equal(flow.current(), false); page._nativeWorldRecoveryFatal = null;
  fire(f);
  assert.equal(flow.current(), false, 'the reload screen ends it');
});

test('time in the background does not count', () => {
  const f = fixture(); f.document.hidden = true; f.resume.lost(f.R);
  assert.equal(f.timers.size, 0);
  f.document.hidden = false; f.listeners.get('visibilitychange')();
  assert.equal(f.timers.size, 1);
  f.document.hidden = true; f.listeners.get('visibilitychange')();
  assert.equal(f.timers.size, 0);
});

test('native rebuild carries the exact still-current restore owner to FX', async () => {
  const f = fixture();
  const gl = { isContextLost: () => false };
  f.R.renderer.getContext = () => gl;
  f.G.env = { U: { uTime: { value: 2 } } };
  let owner;
  f.R._rebuildContextTargets = (current, inMatch) => {
    assert.equal(inMatch, true);
    assert.equal(f.R._contextResuming, true);
    assert.equal(current(), true);
    owner = current;
  };
  f.resume.lost(f.R);
  f.resume.restored();
  frames.splice(0).forEach(frame => frame());
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(owner);
  const oldMatch = f.G.match;
  f.G.match = { ...oldMatch };
  assert.equal(owner(), false, 'a new match cannot use an old restore promise');
  f.G.match = oldMatch;
  f.resume.lostAgain();
  assert.equal(owner(), false, 'another loss expires that operation even if the match stays');
  frames.splice(0).forEach(frame => frame());
  await Promise.resolve();
});

test('a second loss while rebuilding stops', () => {
  const f = fixture();
  f.resume.lost(f.R); assert.equal(f.resume.restored(), true);
  assert.equal(f.calls.stop, 0);
  assert.equal(f.resume.restored(), true);
  assert.equal(f.calls.stop, 1);
});

test('a loss event while rebuilding stops at once; a repeated first one does not', () => {
  const f = fixture(); f.resume.lost(f.R);
  f.resume.lostAgain(); assert.equal(f.calls.stop, 0);
  f.resume.restored(); f.resume.lostAgain();
  assert.equal(f.calls.stop, 1); assert.equal(f.document.body.children.length, 0); assert.equal(f.timers.size, 0);
  f.resume.lostAgain(); assert.equal(f.calls.stop, 1);
});

test('ink kept back while the page was hidden is drawn from the log only', async () => {
  const drawn = [], paint = { level: { faces: ['face'] }, rt: {}, dryMesh: {}, _dryU: { uDry: {} }, quads: 3, _hiddenQuads: [['face', 1]], _pushQuad(...a) { drawn.push(a); }, _drawQuads() {},
    renderer: { getRenderTarget() {}, getActiveCubeFace() {}, getActiveMipmapLevel() {}, setRenderTarget() {}, getClearColor: c => c, getClearAlpha() {}, setClearColor() {}, clear() {} } };
  await redrawInk(paint, { *replay(push, flush) { push(0, 1); flush(0); } }, async () => {});
  assert.deepEqual(drawn, [['face', 1]]); assert.equal(paint._hiddenQuads, null);
});

test('programs are prepared as for a new match, after the first whole frame and before play opens', async () => {
  const f = fixture(), order = [], lost = { now: false };
  const gl = { isContextLost: () => lost.now, readPixels() { order.push('gpu done'); } };
  const target = { name: 'target' };
  Object.assign(f.R.renderer, { getContext: () => gl, getRenderTarget: () => target, setRenderTarget() {}, getActiveCubeFace() {}, getActiveMipmapLevel() {},
    getClearColor: c => c, getClearAlpha() {}, setClearColor() {}, clear() {}, compileAsync: async () => { order.push('link'); } });
  Object.assign(f.R, { _rebuildContextTargets() {}, render() { order.push('frame'); } });
  Object.assign(f.G, { env: { U: { uTime: { value: 0 } } }, paint: { renderer: f.R.renderer, level: { faces: [] }, dryMesh: {}, _dryU: { uDry: {} }, _drawQuads() {} } });
  const world = f.game.nativeWorld; Object.assign(world, { display: {}, metrics: {}, contextResumed() {} });
  f.match._inkLog = { complete: true, *replay() {} };
  const character = { _warmed: Promise.resolve() }; f.match.actors = [{ character }, {}];
  let during = null;
  f.game._warmCharacters = async (m, flow) => {
    order.push('prepare'); during = [m === f.match, m._contextRebuilding, character._warmed, f.R._contextLost, flow.current()];
  };
  f.game.platform.restoreRenderer = () => { order.push('open'); };
  const resume = createContextResume(f.game, f.G, () => { world.textureProfile = {}; }, f.env);
  resume.lost(f.R); resume.restored();
  for (let i = 0; i < 60 && order.at(-1) !== 'open'; i++) { frames.splice(0).forEach(fn => fn()); await new Promise(r => setTimeout(r)); }
  assert.deepEqual(order, ['link', 'frame', 'gpu done', 'prepare', 'frame', 'open']);
  assert.deepEqual(during, [true, true, null, false, true]);
  assert.equal(f.match._contextRebuilding, false); assert.equal(f.calls.stop, 0);
});

test('every other owner keeps the stop, and so does a match that lost it too often', () => {
  for (const change of [
    f => { f.G.netm = {}; }, f => { f.G.net = { state: 'connected', active: true }; }, f => { f.G.net = { state: 'starting' }; },
    f => { f.game.matchWorkerStats.state = 'fallback'; }, f => { f.game.matchWorkerStats = null; },
    f => { f.game.nativeWorld = null; }, f => { f.game.nativeWorld.disposed = true; },
    f => { f.match._inkLog.complete = false; }, f => { delete f.match._inkLog; },
    f => { f.match.attract = true; }, f => { f.match.state = 'init'; }, f => { f.match.state = 'judge'; },
    f => { f.game._nativePendingBuild = {}; }, f => { f.match._contextResumes = RESUMES_PER_MATCH; },
  ]) {
    const f = fixture(); assert.equal(canResumeContext(f.game, f.G), true);
    change(f);
    assert.equal(f.resume.lost(f.R), false, String(change));
    assert.equal(f.calls.pause, 0); assert.equal(f.document.body.children.length, 0);
  }
});

test('the first match is let go although what it installed serves the next ones', async () => {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc'), game = { settings: 'old', mobile: true }, G = {}, seen = [];
  const apply = (...args) => { seen.push(args); };
  const first = (() => { const m = {}; installContextResume(game, G, m, apply, { THREE: 3 }); assert.ok(m._inkLog); return new WeakRef(m); })();
  const resume = game._contextResume, second = {};
  installContextResume(game, G, second, apply, { THREE: 3 });
  assert.equal(game._contextResume, resume); assert.ok(second._inkLog);
  await new Promise(r => setTimeout(r)); gc();
  assert.equal(first.deref(), undefined);
  assert.equal(seen.length, 0);
});

// A function written at the start of a match holds everything that start holds.
test('the start of a match hands over the quality function itself', async () => {
  const { adaptBuildSource } = await import('../../../scripts/inkwave-source-composition.mjs');
  const raw = fs.readFileSync(new URL('../../../inkwave-public/src/main.js', import.meta.url), 'utf8');
  const code = await adaptBuildSource('src/main.js', raw), at = code.indexOf('.installContextResume(');
  assert.ok(at > 0);
  const call = code.slice(at, code.indexOf(';', at));
  assert.doesNotMatch(call, /=>|function|\bflow\b/);
  assert.match(call, /^\.installContextResume\(this, G, m,\s+applyRuntimeWorldQuality, \{ effectiveQuality, dressingFor, THREE \}\)$/);
});
}
