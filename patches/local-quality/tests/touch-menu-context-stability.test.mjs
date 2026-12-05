import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { installPortraitWork } from '../portrait-work.mjs';

const read = relative => fs.readFileSync(fileURLToPath(new URL('../../../' + relative, import.meta.url)), 'utf8');

test('portrait render target disables 4x MSAA on touch devices and keeps 4x MSAA on desktop', () => {
  const composed = adaptBuildSource('src/game/showcase.js', read('inkwave-public/src/game/showcase.js'));
  const start = composed.indexOf('  _renderPortraitSetup(S) {');
  const end = composed.indexOf('\n  _renderPortraitRun(', start);
  assert.ok(start >= 0 && end > start, 'composed _renderPortraitSetup boundary');
  const methodSource = composed.slice(start, end);

  for (const touch of [true, false]) {
    const created = [];
    const THREE = {
      HalfFloatType: 1016,
      WebGLRenderTarget: class {
        constructor(w, h, opts) {
          this.width = w; this.height = h; this.opts = opts;
          created.push(opts);
        }
        dispose() {}
      },
      ShaderMaterial: class {},
    };
    const G = { mobile: { touch }, game: { mobile: { touch } } };
    const Showcase = new Function('THREE', 'G', 'return class Showcase {\n' + methodSource + '\n}')(THREE, G);
    const sc = new Showcase();
    sc._pres = {};
    sc._renderPortraitSetup(128);
    assert.equal(created.length, 2);
    assert.equal(created[0].type, THREE.HalfFloatType);
    assert.equal(created[0].samples, touch ? 0 : 4);
    assert.equal(created[1].depthBuffer, false);
  }
});

test('portrait-work caps concurrent in-flight readbacks to 1 on touch devices and 2 on desktop', () => {
  const pending = [];
  const oldReq = globalThis.requestIdleCallback;
  const oldCancel = globalThis.cancelIdleCallback;
  globalThis.requestIdleCallback = cb => { pending.push(cb); return pending.length; };
  globalThis.cancelIdleCallback = () => {};
  try {
    for (const touch of [true, false]) {
      pending.length = 0;
      const pool = { resetPortraitForRequest() {}, update() {} };
      class Showcase { _anim() { return { time: 0 }; } _renderPortrait() { return new Promise(() => {}); } }
      installPortraitWork(Showcase, { game: { mobile: { touch } } }, c => c, new Set(['locker']));
      const sc = Object.assign(Object.create(Showcase.prototype), {
        mode: 'locker', _out: 0, _warmState: 'done', _pflight: 1,
        _pq: [{ key: 'k', req: { kind: 'head', size: 128 }, cbs: [() => {}] }],
        _pcache: new Map(), _portraitCacheEpoch: 0, _portraitCharacter: pool,
      });
      sc._portraitStep();
      assert.equal(
        pending.length,
        touch ? 0 : 1,
        touch ? 'touch waits while 1 portrait readback is already in flight' : 'desktop still allows 2 in-flight readbacks'
      );
    }
  } finally {
    if (oldReq === undefined) delete globalThis.requestIdleCallback; else globalThis.requestIdleCallback = oldReq;
    if (oldCancel === undefined) delete globalThis.cancelIdleCallback; else globalThis.cancelIdleCallback = oldCancel;
  }
});

test('composed menus.js suppresses full-viewport Canvas2D light wipe on touch menu navigation but keeps it on desktop', () => {
  const composed = adaptBuildSource('src/ui/menus.js', read('inkwave-public/src/ui/menus.js'));
  const begin = composed.indexOf('  show(name = null, opts = {}) {');
  const end = composed.indexOf('\n  setLoading(', begin);
  assert.ok(begin >= 0 && end > begin, 'composed show() boundary');
  const body = composed.slice(begin, end);

  function runTransition(touch, from, to) {
    const seen = [];
    const Fake = new Function(
      'document', 'SCREENS', 'WIPES', 'LIGHT', 'performance', 'safeCall',
      'prefersReducedMotion', 'continuationNavigation', 'console',
      'return class M {\n' + body + '\n}'
    )(
      { documentElement: { classList: { contains: c => c === 'iw-touch' && touch } } },
      ['main', 'loadout', 'locker', 'settings', 'pause'],
      new Set(),
      new Set(['main', 'loadout', 'locker', 'settings', 'pause']),
      { now: () => 500 },
      cb => cb(),
      () => false,
      () => {},
      { warn() {} }
    );
    const m = new Fake();
    m.current = from;
    m._stack = [from];
    m._focus = null;
    m._focusMem = {};
    m._swapToken = 0;
    m._shownAt = 0;
    m.el = { classList: { contains: () => false } };
    m.wipe = { busy: false, cancel() {} };
    m.api = { onScreenChange() {} };
    m._swap = () => seen.push('swap');
    m._runWipe = (cb, mode) => { seen.push('wipe:' + (mode || 'full')); cb?.(); };
    m.show(to, { push: true });
    return seen;
  }

  for (const [from, to] of [['main', 'loadout'], ['main', 'locker'], ['main', 'settings']]) {
    assert.deepEqual(runTransition(true, from, to), ['swap'], `touch ${from}->${to} skips Canvas2D light wipe`);
    assert.deepEqual(runTransition(false, from, to), ['swap', 'wipe:light'], `desktop ${from}->${to} keeps light wipe`);
  }
});

function createComposedRendererFixture({ match, mode = 'menu' }) {
  const composed = adaptBuildSource('src/core/renderer.js', read('inkwave-public/src/core/renderer.js'));
  const start = composed.indexOf('export class Renderer {');
  assert.ok(start >= 0);
  // Extract just the Renderer class (up to end of file or next top-level export)
  const classSource = composed.slice(start).replace('export class Renderer {', 'class Renderer {') + '\nglobalThis.Renderer = Renderer;';
  function el() {
    return {
      listeners: {}, children: [], style: {}, textContent: '', className: '',
      setAttribute() {},
      append(...x) { this.children.push(...x); },
      appendChild(x) { this.children.push(x); },
      addEventListener(k, fn) { this.listeners[k] = fn; },
      remove() { this.removed = true; },
      focus() {},
    };
  }
  const canvas = el(), body = el(), container = el();
  const calls = { resetState: 0, releasePortraits: 0, buildComposer: 0, resize: 0 };
  const renderer = {
    domElement: canvas, debug: {}, info: {}, shadowMap: {},
    setClearColor() {},
    resetState() { calls.resetState++; },
  };
  const net = { active: true, departed: 0, leave() { this.departed++; this.active = false; } };
  const G = {
    mode, match, net, mobile: { touch: true },
    game: { showcase: { _releasePortraitTargets() { calls.releasePortraits++; } } },
  };
  const timers = [];
  let timerId = 0;
  const setTimeoutFn = (fn, ms) => { const t = { id: ++timerId, fn, ms, cleared: false }; timers.push(t); return t.id; };
  const clearTimeoutFn = id => { const t = timers.find(x => x.id === id); if (t) t.cleared = true; };
  const ctx = vm.createContext({
    THREE: {
      WebGLRenderer: class { constructor() { return renderer; } },
      SRGBColorSpace: 1, NeutralToneMapping: 2, PCFShadowMap: 3, HalfFloatType: 1016, UnsignedByteType: 1009,
    },
    G, window: { location: { reloads: 0, reload() { this.reloads++; } } },
    document: { body, createElement: el },
    location: { search: '' }, URLSearchParams, console,
    setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn,
    effectiveQuality: () => ({}), deviceProfile: () => ({ touch: true }),
    createComposer: () => ({}), createComposerRenderTarget: () => ({}), installPausedFrameRetention: () => {},
  });
  vm.runInContext(classSource, ctx);
  const unit = new ctx.Renderer(container, {});
  unit.scene = {}; unit.camera = {};
  unit._buildComposer = () => { calls.buildComposer++; };
  unit.resize = () => { calls.resize++; };
  return { unit, canvas, body, G, net, calls, timers };
}

test('non-battle menu/attract context loss recovers automatically on webglcontextrestored without reload modal', () => {
  for (const match of [null, { paused: false, attract: true }]) {
    const f = createComposedRendererFixture({ match, mode: 'menu' });
    f.canvas.listeners.webglcontextlost({ preventDefault() {} });
    assert.equal(f.unit._contextLost, true);
    assert.equal(f.unit._contextLostInMatch, false);
    assert.equal(f.body.children.length, 0, 'no immediate reload modal on menu context loss');
    assert.equal(f.net.departed, 0, 'menu context loss does not kick user out of online lobby');
    assert.equal(f.timers.length, 1, 'fallback timer scheduled if restore never arrives');

    f.canvas.listeners.webglcontextrestored({});
    assert.equal(f.timers[0].cleared, true, 'fallback timer cancelled on restore');
    assert.equal(f.unit._contextLost, false, 'renderer resumes after menu restore');
    assert.equal(f.calls.releasePortraits, 1, 'stale portrait render targets are released');
    assert.equal(f.calls.buildComposer, 1, 'composer rebuilt on restored context');
    assert.equal(f.calls.resetState, 1);
    assert.equal(f.calls.resize, 1);
    assert.equal(f.body.children.length, 0);
  }
});

test('non-battle context loss falls back to reload modal if restore never arrives, and clears it if restore arrives late', () => {
  const f = createComposedRendererFixture({ match: null, mode: 'menu' });
  f.canvas.listeners.webglcontextlost({ preventDefault() {} });
  assert.equal(f.body.children.length, 0);
  assert.equal(f.timers.length, 1);
  // Simulate 4s timeout expiring with no restore
  f.timers[0].fn();
  assert.equal(f.body.children.length, 1, 'fallback reload modal shown after timeout');
  const overlay = f.body.children[0];
  // Late restore still cleans up overlay and resumes
  f.canvas.listeners.webglcontextrestored({});
  assert.equal(overlay.removed, true);
  assert.equal(f.unit._contextRecoveryOverlay, null);
  assert.equal(f.unit._contextLost, false);
});

test('live match context loss still pauses, leaves net, and refuses auto-resume on restore', () => {
  const f = createComposedRendererFixture({ match: { paused: false, attract: false }, mode: 'match' });
  f.canvas.listeners.webglcontextlost({ preventDefault() {} });
  assert.equal(f.unit._contextLost, true);
  assert.equal(f.unit._contextLostInMatch, true);
  assert.equal(f.G.match.paused, true);
  assert.equal(f.net.departed, 1);
  assert.equal(f.body.children.length, 1);

  f.canvas.listeners.webglcontextrestored({});
  assert.equal(f.unit._contextLost, true, 'live match never resumes divergent ink atlas');
  assert.equal(f.calls.buildComposer, 0);
  assert.equal(f.body.children.length, 1);
});
