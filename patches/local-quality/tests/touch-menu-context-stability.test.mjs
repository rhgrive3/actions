import { showCommittedContextResult, retireDetachedContextResult, resumeContextResultEnd } from '../result-continuation.mjs';
import { turfPoints as contextResultTurfPoints } from '../../splatoon3/runtime/special-paint-rate.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { installPortraitWork } from '../portrait-work.mjs';
import { installPlatformGame } from '../platform-game.mjs';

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

function createComposedRendererFixture({ match, mode = 'menu', hidden = false } = {}) {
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
  const calls = { resetState: 0, releasePortraits: 0, buildComposer: 0, resize: 0, paintResetError: 0, paintClear: 0, ready: 0 };
  canvas.dispatchEvent = e => { if (e.type === 'inkwave:webgl-recovery-ready') calls.ready++; };
  const gl = { lost: false, isContextLost() { return this.lost; } };
  const renderer = {
    domElement: canvas, debug: {}, info: {}, shadowMap: {}, getContext: () => gl,
    setClearColor() {},
    resetState() { calls.resetState++; },
  };
  const net = { active: true, departed: 0, leave() { this.departed++; this.active = false; } };
  const G = {
    mode, match, net, mobile: { touch: true },
    paint: {
      _resetPaintRenderError() { calls.paintResetError++; },
      clear() { calls.paintClear++; },
    },
    game: { showcase: { _releasePortraitTargets() { calls.releasePortraits++; } } },
  };
  const timers = [];
  let timerId = 0;
  const setTimeoutFn = (fn, ms) => { const t = { id: ++timerId, fn, ms, cleared: false }; timers.push(t); return t.id; };
  const clearTimeoutFn = id => { const t = timers.find(x => x.id === id); if (t) t.cleared = true; };
  const docListeners = new Map();
  const doc = {
    hidden,
    body,
    createElement: el,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    emit(type, ev = {}) {
      for (const fn of [...(docListeners.get(type) || [])]) fn(ev);
    },
  };
  const pageshow = new Set();
  const win = {
    location: { reloads: 0, reload() { this.reloads++; } },
    addEventListener(type, fn) { if (type === 'pageshow') pageshow.add(fn); },
    removeEventListener(type, fn) { if (type === 'pageshow') pageshow.delete(fn); },
    emit(type) { if (type === 'pageshow') for (const fn of [...pageshow]) fn(); },
  };
  const ctx = vm.createContext({
    THREE: {
      WebGLRenderer: class { constructor() { return renderer; } },
      SRGBColorSpace: 1, NeutralToneMapping: 2, PCFShadowMap: 3, HalfFloatType: 1016, UnsignedByteType: 1009,
    },
    G, window: win, Event, showCommittedContextResult, retireDetachedContextResult, resumeContextResultEnd, contextResultTurfPoints,
    document: doc,
    location: { search: '' }, URLSearchParams, console: { ...console, warn() {} },
    setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn,
    effectiveQuality: () => ({}), deviceProfile: () => ({ touch: true }),
    createComposer: () => ({}), createComposerRenderTarget: () => ({}), installPausedFrameRetention: () => {},
  });
  vm.runInContext(classSource, ctx);
  const unit = new ctx.Renderer(container, {});
  unit.scene = {}; unit.camera = {};
  unit._buildComposer = () => { calls.buildComposer++; };
  unit.resize = () => { calls.resize++; };
  return { unit, canvas, body, doc, docListeners, win, pageshow, G, net, calls, timers, gl };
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

test('Bug 2: hidden non-battle webglcontextlost defers 4000ms fallback timer until visible and re-checks document.hidden', () => {
  const f = createComposedRendererFixture({ match: null, mode: 'menu', hidden: true });
  f.canvas.listeners.webglcontextlost({ preventDefault() {} });
  assert.equal(f.unit._contextLost, true);
  assert.equal(f.unit._contextLostInMatch, false);
  assert.equal(f.timers.length, 0, 'no fallback timer armed while document is hidden');
  assert.equal(f.docListeners.get('visibilitychange')?.size, 1, 'visibilitychange listener registered');
  assert.equal(f.body.children.length, 0);

  // Returning to foreground arms the 4000ms fallback timer
  f.doc.hidden = false;
  f.doc.emit('visibilitychange');
  assert.equal(f.timers.length, 1, 'fallback timer armed upon becoming visible');
  assert.equal(f.timers[0].ms, 4000);
  assert.equal(f.timers[0].cleared, false);

  // Going back to background cancels the pending timer and prevents modal even if callback fires while hidden
  f.doc.hidden = true;
  f.doc.emit('visibilitychange');
  assert.equal(f.timers[0].cleared, true, 'timer cancelled when returning to hidden');
  f.timers[0].fn();
  assert.equal(f.body.children.length, 0, 'timer callback re-checks document.hidden and does not show modal');

  // Returning to foreground again re-arms a fresh 4000ms timer
  f.doc.hidden = false;
  f.doc.emit('visibilitychange');
  assert.equal(f.timers.length, 2);
  assert.equal(f.timers[1].cleared, false);

  // Context restore clears timer and removes visibilitychange listener, and resets/clears paint
  f.canvas.listeners.webglcontextrestored({});
  assert.equal(f.timers[1].cleared, true);
  assert.equal(f.docListeners.get('visibilitychange')?.size, 0, 'visibilitychange listener cleaned up on restore');
  assert.equal(f.unit._contextLost, false);
  assert.equal(f.calls.paintResetError, 1, 'paint render error latched state reset on non-battle restore');
  assert.equal(f.calls.paintClear, 1, 'paint cleared on non-battle restore when match is null');
});

test('hidden UA restore releases no GPU work or ready event before visible pageshow', () => {
  const f = createComposedRendererFixture({ match: { paused: false, attract: true }, mode: 'menu', hidden: true });
  f.canvas.listeners.webglcontextlost({ preventDefault() {} });
  assert.equal(f.docListeners.get('visibilitychange')?.size, 1);
  f.canvas.listeners.webglcontextrestored({});
  assert.equal(f.timers.length, 0);
  assert.equal(f.unit._contextLost, true, 'physical context can be healthy before application');
  assert.equal(f.calls.buildComposer, 0);
  assert.equal(f.calls.ready, 0);
  f.doc.hidden = false;
  f.win.emit('pageshow');
  f.doc.emit('visibilitychange');
  f.canvas.listeners.webglcontextrestored({}); // stale/duplicate
  assert.equal(f.calls.buildComposer, 1);
  assert.equal(f.calls.ready, 1);
  assert.equal(f.docListeners.get('visibilitychange')?.size, 0);
  assert.equal(f.pageshow.size, 0);
  assert.equal(f.unit._contextLost, false);
  assert.equal(f.calls.paintResetError, 1);
  assert.equal(f.calls.paintClear, 1);
});

test('physical restore waits for owner freeze or pagehide without relying on document.hidden', () => {
  for (const [block,finish] of [['freeze',f=>f.doc.emit('resume')],['pagehide',f=>f.win.emit('pageshow')]]) {
    const f=createComposedRendererFixture();
    const blockers=new Set([block]);
    f.G.game.R=f.unit;f.G.game.platform={owner:{blockers}};
    f.canvas.listeners.webglcontextlost({preventDefault(){}});
    f.canvas.listeners.webglcontextrestored({});
    f.doc.emit('visibilitychange');
    assert.equal(f.doc.hidden,false);
    assert.equal(f.calls.buildComposer,0);
    assert.equal(f.calls.ready,0);
    blockers.delete(block);finish(f);
    assert.equal(f.calls.buildComposer,1);
    assert.equal(f.calls.ready,1);
  }
});

test('loss during an owned loading route still stays terminal and leaves relay once', () => {
  const f=createComposedRendererFixture();
  f.G.game._matchFlow={};f.G.game.menus={current:null};
  f.canvas.listeners.webglcontextlost({preventDefault(){}});
  f.canvas.listeners.webglcontextrestored({});
  assert.equal(f.unit._contextLostInMatch,true);
  assert.equal(f.calls.ready,0);
  assert.equal(f.calls.buildComposer,0);
  assert.equal(f.net.departed,1);
});

test('a second loss while hidden fences predecessors, and a detached renderer cannot rebuild', () => {
  const f = createComposedRendererFixture();
  const lose=()=>f.canvas.listeners.webglcontextlost({preventDefault(){}});
  const restore=()=>f.canvas.listeners.webglcontextrestored({});
  f.gl.lost=true;lose();
  const staleTimer=f.timers[0];
  const staleVisibility=[...f.pageshow][0];
  f.doc.hidden=true;f.doc.emit('visibilitychange');
  f.gl.lost=false;restore();
  f.gl.lost=true;lose(); // last UA restore never became a ready application
  f.doc.hidden=false;f.doc.emit('visibilitychange');
  assert.equal(f.timers.length,2);
  staleTimer.fn();staleVisibility();
  assert.equal(f.body.children.length,0);
  assert.equal(f.timers[1].cleared,false);
  assert.equal(f.calls.buildComposer,0);
  assert.equal(f.calls.ready,0);
  f.canvas.isConnected=false;
  f.doc.emit('visibilitychange');
  f.gl.lost=false;restore();
  assert.equal(f.calls.buildComposer,0);
  assert.equal(f.pageshow.size,0);
  assert.equal(f.timers[1].cleared,true);
});

test('platform retirement cancels a queued hidden reconstruction before the old canvas detaches', () => {
  const f=createComposedRendererFixture({hidden:true});
  f.canvas.listeners.webglcontextlost({preventDefault(){}});
  f.canvas.listeners.webglcontextrestored({});
  const stale=[...f.pageshow][0];
  f.unit._retireContextRecovery?.();
  f.doc.hidden=false;
  stale();f.doc.emit('visibilitychange');f.canvas.listeners.webglcontextrestored({});
  assert.equal(f.calls.ready,0);
  assert.equal(f.calls.buildComposer,0);
  assert.equal(f.pageshow.size,0);
  // The old UA restored event will never fire a second time for a healthy GL.
  // Only a new owner may use that previously accepted ticket.
  f.unit._reattachContextRecovery?.();
  assert.equal(f.calls.buildComposer,1);
  assert.equal(f.calls.ready,1);
});

test('failed or re-lost foreground reconstruction advertises no ready event and retains final score', () => {
  for (const failure of ['composer','rebake','reloss']) {
    const match={paused:false,attract:false,state:'results',score:42};
    const f=createComposedRendererFixture({match,mode:'results'});
    f.canvas.listeners.webglcontextlost({preventDefault(){}});
    if (failure==='composer') f.unit._buildComposer=()=>{throw new Error('synthetic GPU composer failure');};
    if (failure==='rebake') f.G.game.texlib={rebake(){throw new Error('synthetic texture restore failure');}};
    if (failure==='reloss') f.G.game.texlib={rebake(){f.gl.lost=true;}};
    f.canvas.listeners.webglcontextrestored({});
    assert.equal(f.calls.ready,0,failure);
    assert.equal(f.unit._contextLost,true,failure);
    assert.equal(match.score,42);
    assert.equal(f.calls.paintClear,0);
    if (failure==='reloss') assert.equal(f.timers.at(-1)?.cleared,false);
    else assert.ok(f.unit._contextRecoveryOverlay);
  }
});

test('Bug 2: _showContextRecovery clears active visibilitychange watch and timer', () => {
  const f = createComposedRendererFixture({ match: null, mode: 'menu', hidden: false });
  f.canvas.listeners.webglcontextlost({ preventDefault() {} });
  assert.equal(f.timers.length, 1);
  assert.equal(f.docListeners.get('visibilitychange')?.size, 1);

  f.timers[0].fn();
  assert.equal(f.body.children.length, 1);
  assert.equal(f.docListeners.get('visibilitychange')?.size, 0, '_showContextRecovery removes visibilitychange watch');
});

function createPlatformGameEnv() {
  const canvasListeners = new Map();
  const bodyChildren = [];
  const createEl = () => ({
    style: {},
    attrs: {},
    textContent: '',
    removed: false,
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    remove() { this.removed = true; },
  });
  const canvas = {
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(type, fn) {
      if (!canvasListeners.has(type)) canvasListeners.set(type, new Set());
      canvasListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { canvasListeners.get(type)?.delete(fn); },
    dispatch(type, ev = { preventDefault() {} }) {
      for (const fn of [...(canvasListeners.get(type) || [])]) fn(ev);
    },
  };
  const winListeners = new Map();
  const docListeners = new Map();
  const env = {
    document: {
      hidden: false,
      visibilityState: 'visible',
      documentElement: { lang: 'ja' },
      body: { appendChild(el) { bodyChildren.push(el); } },
      createElement: createEl,
      addEventListener(k, fn) { if (!docListeners.has(k)) docListeners.set(k, new Set()); docListeners.get(k).add(fn); },
      removeEventListener(k, fn) { docListeners.get(k)?.delete(fn); },
    },
    addEventListener(k, fn) { if (!winListeners.has(k)) winListeners.set(k, new Set()); winListeners.get(k).add(fn); },
    removeEventListener(k, fn) { winListeners.get(k)?.delete(fn); },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    performance: { now: () => 1000 },
    location: { search: '' },
    console,
  };
  return { env, canvas, bodyChildren, canvasListeners };
}

test('Bug 1: platform-game suppresses duplicate DOM notice when game.R handles _onContextLost and keeps live match blocked on restore', () => {
  const { env, canvas, bodyChildren } = createPlatformGameEnv();
  const G = { mode: 'match' };
  const calls = { resetState: 0, resize: 0 };
  class FakeGame {
    constructor() {
      this.settings = { frameRate: 'auto' };
      this.R = {
        _contextLost: false,
        _onContextLost() { this._contextLost = true; },
        _onContextRestored() { this._contextLost = true; },
        renderer: { domElement: canvas, resetState() { calls.resetState++; } },
        resize() { calls.resize++; },
      };
      // Register Renderer's own handlers first, matching production boot order
      canvas.addEventListener('webglcontextlost', e => this.R._onContextLost(e));
      canvas.addEventListener('webglcontextrestored', () => this.R._onContextRestored());
    }
    _dynRes() {}
    _frame() {}
  }
  installPlatformGame(FakeGame, G, env);
  const game = new FakeGame();
  game._loop();

  canvas.dispatch('webglcontextlost', { preventDefault() {} });
  assert.equal(game.platform.rendererLost, true);
  assert.equal(game.platform.notice, undefined, 'duplicate r.notice suppressed when game.R._onContextLost exists');
  assert.equal(bodyChildren.length, 0, 'no duplicate platform notice appended to body');
  assert.equal(game.platform.owner.active, false, 'platform lifecycle blocked by webgl');
  assert.ok(game.platform.owner.snapshot().blockers.includes('webgl'), 'webgl blocker present');

  // Live match restore: game.R._contextLost remains true -> platform restored must skip everything
  canvas.dispatch('webglcontextrestored', {});
  assert.equal(calls.resetState, 0, 'resetState skipped while game.R._contextLost is true');
  assert.equal(calls.resize, 0, 'resize skipped while game.R._contextLost is true');
  assert.equal(game.platform.rendererLost, true, 'rendererLost remains true');
  assert.equal(game.platform.owner.active, false, 'webgl blocker stays active for halted live match');
  assert.ok(game.platform.owner.snapshot().blockers.includes('webgl'), 'webgl blocker still present');

  // Non-battle restore: game.R._contextLost becomes false -> platform restored resumes cleanly
  game.R._onContextRestored = function () { this._contextLost = false; };
  canvas.dispatch('webglcontextrestored', {});
  assert.equal(calls.resetState, 1);
  assert.ok(calls.resize >= 1, 'resize runs after non-battle restore');
  assert.equal(game.platform.rendererLost, false);
  assert.equal(game.platform.owner.active, true, 'webgl blocker released after non-battle restore');
  assert.ok(!game.platform.owner.snapshot().blockers.includes('webgl'), 'webgl blocker removed');

  game.disposePlatform();
});

test('Bug 1: platform-game still shows fallback r.notice when game.R lacks _onContextLost', () => {
  const { env, canvas, bodyChildren } = createPlatformGameEnv();
  const G = { mode: 'menu' };
  class FakeGame {
    constructor() {
      this.settings = { frameRate: 'auto' };
      this.R = {
        renderer: { domElement: canvas, resetState() {} },
        resize() {},
      };
    }
    _dynRes() {}
    _frame() {}
  }
  installPlatformGame(FakeGame, G, env);
  const game = new FakeGame();
  game._loop();

  canvas.dispatch('webglcontextlost', { preventDefault() {} });
  assert.equal(bodyChildren.length, 1, 'fallback notice created when game.R has no _onContextLost');
  assert.ok(game.platform.notice);

  canvas.dispatch('webglcontextrestored', {});
  assert.equal(bodyChildren[0].removed, true);
  assert.equal(game.platform.notice, null);
  assert.equal(game.platform.rendererLost, false);

  game.disposePlatform();
});


test('platform holds WebGL through restore-before-resources, accepts ready once and ignores retired bindings', () => {
  const { env, canvas, canvasListeners } = createPlatformGameEnv();
  const G = { mode: 'menu' };
  let resets=0, sizes=0;
  class FakeGame {
    constructor() {
      this.settings={frameRate:'auto'};
      this.R={_contextLost:true,renderer:{domElement:canvas,resetState(){resets++;}},resize(){sizes++;}};
    }
    _dynRes() {}
    _frame() {}
  }
  installPlatformGame(FakeGame,G,env);
  const game=new FakeGame();
  game._loop();
  canvas.dispatch('webglcontextlost');
  canvas.dispatch('webglcontextrestored',{type:'webglcontextrestored'});
  assert.ok(game.platform.owner.snapshot().blockers.includes('webgl'));
  assert.equal(resets,0);
  const binding=[...canvasListeners.get('inkwave:webgl-recovery-ready')][0];
  game.R._contextLost=false;
  binding({type:'inkwave:webgl-recovery-ready'});
  const after=sizes;
  assert.ok(!game.platform.owner.snapshot().blockers.includes('webgl'));
  binding({type:'inkwave:webgl-recovery-ready'});
  canvas.dispatch('webglcontextrestored',{type:'webglcontextrestored'});
  assert.equal(resets,0,'the renderer acknowledged its own reset before ready, platform does not repeat it');
  assert.equal(sizes,after);
  game.disposePlatform();
  assert.equal(canvasListeners.get('inkwave:webgl-recovery-ready')?.size,0);
  binding({type:'inkwave:webgl-recovery-ready'});
  assert.equal(sizes,after);
});


test('first platform binding seeds a missed WebGL loss but does not block an already recovered renderer', () => {
  for (const [logicalLoss,physicalLoss] of [[true,false],[false,true],[false,false]]) {
    const {env,canvas}=createPlatformGameEnv();
    const G={mode:'menu'};
    const trace={lost:0,retired:0};
    const gl={lost:physicalLoss,isContextLost(){return this.lost;}};
    class FakeGame {
      constructor() {
        this.settings={frameRate:'auto'};
        this.R={
          _contextLost:logicalLoss,
          renderer:{domElement:canvas,getContext:()=>gl,resetState(){}},
          _onContextLost(){trace.lost++;this._contextLost=true;},
          _retireContextRecovery(){trace.retired++;},
          resize(){},
        };
      }
      _dynRes(){}
      _frame(){}
    }
    installPlatformGame(FakeGame,G,env);
    const game=new FakeGame();
    game._loop();
    const shouldBlock=logicalLoss||physicalLoss;
    assert.equal(game.platform.rendererLost,shouldBlock,'display state at first bind');
    assert.equal(game.platform.owner.snapshot().blockers.includes('webgl'),shouldBlock);
    assert.equal(game.platform.driver.snapshot().pendingRAF,shouldBlock?0:1);
    assert.equal(trace.lost,physicalLoss&&!logicalLoss?1:0,'seed only one omitted renderer loss');
    if (shouldBlock) {
      canvas.dispatch('webglcontextlost');
      assert.equal(trace.lost,physicalLoss&&!logicalLoss?1:0);
      gl.lost=false;
      canvas.dispatch('webglcontextrestored',{type:'webglcontextrestored'});
      assert.equal(game.platform.owner.active,false,'UA restoration is not application readiness');
      game.R._contextLost=false;
      canvas.dispatch('inkwave:webgl-recovery-ready',{type:'inkwave:webgl-recovery-ready'});
      assert.equal(game.platform.owner.active,true);
      assert.ok(game.platform.driver.snapshot().pendingRAF);
    }
    game.disposePlatform();
    assert.equal(trace.retired,1);
  }
});


test('reattach inherits only accepted UA readiness and blocks the new driver until resources acknowledge', () => {
  const {env,canvas}=createPlatformGameEnv();
  const G={mode:'menu'};
  let game;
  let sawNewBlocker=false;
  class FakeGame {
    constructor(){
      this.settings={frameRate:'auto'};
      this.R={_contextLost:true,_contextRestoreRetired:true,renderer:{
        domElement:canvas,getContext:()=>({isContextLost:()=>false}),resetState(){}
      },resize(){},_reattachContextRecovery(){
        sawNewBlocker=game.platform.owner.snapshot().blockers.includes('webgl') && game.platform.rendererLost;
        assert.equal(game.platform.driver.snapshot().running,false);
        this._contextRestoreRetired=false;
        this._contextLost=false;
        canvas.dispatch('inkwave:webgl-recovery-ready',{type:'inkwave:webgl-recovery-ready'});
      }};
    }
    _dynRes(){}
    _frame(){}
  }
  installPlatformGame(FakeGame,G,env);
  game=new FakeGame();game._loop();
  assert.equal(sawNewBlocker,true);
  assert.equal(game.platform.owner.active,true);
  assert.equal(game.platform.rendererLost,false);
  assert.equal(game.platform.driver.snapshot().pendingRAF,1);
  game.disposePlatform();
});
