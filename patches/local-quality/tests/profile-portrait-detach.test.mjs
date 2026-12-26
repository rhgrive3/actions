import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { installPortraitWork } from '../portrait-work.mjs';
import { cachePortrait, releasePortrait } from '../resource-budget.mjs';

const load = (name) => readFileSync(new URL('../../../inkwave-public/' + name, import.meta.url), 'utf8');
const menuSource = load('src/ui/menus.js');
const showcaseSource = adaptBuildSource('src/game/showcase.js', load('src/game/showcase.js'));
const composeMenus = (options) => adaptBuildSource('src/ui/menus.js', menuSource, options);
const desktopMenus = composeMenus();
function section(source, start, end) {
  const i = source.indexOf(start);
  const j = source.indexOf(end, i + start.length);
  assert(i >= 0 && j > i, start);
  return source.slice(i, j);
}
const safeCallSource = section(load('src/ui/ui-util.js'), 'export function safeCall(', '\n').slice('export '.length);
const safeCall = new Function(safeCallSource + '; return safeCall;')();
const method = (source, name) => section(source, '  ' + name + '(', '\n  }') + '\n  }';
const copySource = section(showcaseSource, 'function copyCanvas(src)', '\n}') + '\n}';
const queueMethods = ['portrait', '_portraitStep'].map((name) => method(showcaseSource, name)).join(',');
const noop = () => {};
const pendingAttr = 'data-iw-profile-portrait-pending';

// DOM and clock witnesses only; _swap, dispose, portrait request/queue/copy and
// staged scheduling execute the exact composed application source.
function node(cls = '') {
  const classes = new Set(cls.split(/\s+/).filter(Boolean));
  const attrs = new Map();
  return {
    parent: null, children: [], documentRoot: false, dataset: {},
    get isConnected() { return this.documentRoot || !!this.parent?.isConnected; },
    classList: { add: (x) => classes.add(x), contains: (x) => classes.has(x),
      remove: (x) => classes.delete(x), toggle: (x, on) => on ? classes.add(x) : classes.delete(x) },
    setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k), hasAttribute: (k) => attrs.has(k),
    appendChild(child) { child.parent = this; this.children.push(child); return child; },
    prepend(child) { child.parent = this; this.children.unshift(child); },
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter((entry) => entry !== this);
      this.parent = null;
    },
    contains(child) { return child === this || this.children.some((entry) => entry.contains?.(child)); },
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; },
    querySelectorAll(selector) {
      if (selector === ':scope > .iw-screen.is-leaving') {
        return this.children.filter((child) => child.classList?.contains('iw-screen') && child.classList.contains('is-leaving'));
      }
      const hits = (selector.startsWith('.') ? this.children.filter((c) => c.classList?.contains(selector.slice(1)))
        : this.children.filter((c) => c.hasAttribute?.(selector.slice(1, -1))));
      return [...hits, ...this.children.flatMap((c) => c.querySelectorAll?.(selector) ?? [])];
    },
    removeEventListener: noop, addEventListener: noop,
  };
}

function fixture({ menus = desktopMenus, touch = false } = {}) {
  let tick = 0, nextId = 0, renders = 0, copies = 0, resolver, deferRead = false;
  const timers = new Map();
  const idle = new Map();
  const root = node(), el = node(), layer = node();
  root.documentRoot = true;
  root.appendChild(el); el.appendChild(layer);
  const document = { documentElement: node(touch ? 'iw-touch' : ''), createElement: () => ({
    width: 0, height: 0, getContext: () => ({ drawImage: () => { copies++; } }),
  }) };
  const accent = { getHexString: () => 'ff8a14', clone() { return this; } };
  const G = { mode: 'menu', teamColors: [null, null], game: { mobile: { touch } } };
  const h = (_tag, opts) => node(opts?.class);
  const overlay = new Set(['loadout', 'locker', 'results']);
  const copy = new Function('document', copySource + '; return copyCanvas;')(document);
  const queue = new Function('copyCanvas', 'G', 'OVERLAY', 'cachePortrait', 'releasePortrait',
    'return ({' + queueMethods + '})')(copy, G, overlay, cachePortrait, releasePortrait);
  class Character {
    static requireWeaponOpponentPalette() { return null; }
    constructor(opts) { this.style = opts.style; this.root = node(); this._localOctolingHeadReady = Promise.resolve(true); }
    setLod() {} setDance() {} update() {} dispose() {}
  }
  class Showcase {
    _pcache = new Map(); _pq = []; _warmState = 'pending'; _pflight = 0; mode = null;
    CharacterClass = Character; scene = { remove: noop }; _c2 = { set: () => accent }; color = accent;
    _anim() { return {}; }
    _renderPortrait(req) {
      renders++;
      const canvas = { width: req.size, height: req.size };
      if (deferRead) return new Promise((resolve) => { resolver = () => { resolver = null; resolve(canvas); }; });
      return Promise.resolve(canvas);
    }
  }
  Object.assign(Showcase.prototype, queue);
  installPortraitWork(Showcase, G, copy, overlay);
  const showcase = G.game.showcase = new Showcase();
  const dependencies = {
    safeCall, G, document, h, queueMicrotask, hasLocalReferenceHeadInstaller: () => true,
    setTimeout: (cb, delay) => timers.set(++nextId, { cb, at: tick + delay }), clearTimeout: (id) => timers.delete(id),
    cancelAnimationFrame: noop, window: { removeEventListener: noop },
    augmentContinuationLoadout: noop, clearContinuation: noop,
    zevantStopThumbs: noop, zevantDetachThumbs: noop, zevantDisposeThumbs: noop,
  };
  const ownerHelpers = section(menus, 'const menuPortraitRequests = ', '\nexport class Menus');
  const app = Object.assign({
    el, layer, _stack: [], _swapToken: 0, _focusMem: {}, _cur: {}, _setFocus: noop,
    wipe: { cancel: noop }, _news: { maybeShow: noop, dispose: noop },
    _accent: () => [accent], _style: () => ({ species: 'inkling', referenceHair: '000' }), _loadout: () => ({ weapon: 'shooter' }),
  }, new Function(...Object.keys(dependencies), ownerHelpers + '\nreturn ({'
    + ['_swap', 'dispose', '_portraitInto'].map((name) => method(menus, name)).join(',') + '});')(...Object.values(dependencies)));
  function buildScreen(avatarMode) {
    const screen = node('iw-screen');
    const host = avatarMode != null ? screen.appendChild(node()) : null;
    if (host) {
      assert.equal(host.isConnected, false, 'screen builder ran before append');
      app._portraitInto(host, { kind: 'head', size: avatarMode });
    }
    return { el: screen, host, destroy: () => assert(screen.isConnected), };
  }
  for (const [name, size] of Object.entries({ main: 160, mode: null, online: 128, lobby: 128, setup: 128, settings: null })) {
    app['_scr_' + name] = () => buildScreen(size);
  }
  const swap = (name, opts = {}) => { app._swap(name, opts); return app._scr; };
  const count = () => showcase._pq.reduce((n, item) => n + item.cbs.length, 0)
    + [...showcase._portraitInFlight?.values() ?? []].reduce((n, cbs) => n + cbs.length, 0);
  const advance = (ms) => {
    tick += ms;
    for (const [id, t] of timers) if (t.at <= tick) { timers.delete(id); t.cb(); }
  };
  // Keep deterministic callbacks scoped to this fixture's async steps.
  async function work({ pauseRead = false } = {}) {
    showcase._warmState = 'done';
    deferRead = pauseRead;
    const oldRequest = globalThis.requestIdleCallback, oldCancel = globalThis.cancelIdleCallback;
    globalThis.requestIdleCallback = (cb) => { idle.set(++nextId, cb); return nextId; };
    globalThis.cancelIdleCallback = (id) => idle.delete(id);
    try {
      for (let i = 0; i < 80; i++) {
        showcase._portraitStep();
        const ready = [...idle.values()]; idle.clear();
        for (const cb of ready) cb({ didTimeout: true, timeRemaining: () => Infinity });
        for (let j = 0; j < 5; j++) await Promise.resolve();
        if (pauseRead && resolver || !showcase._pq.length && !showcase._pflight && !showcase._portraitJob && !idle.size) return;
      }
      assert.fail('portrait fixture work did not settle');
    } finally {
      globalThis.requestIdleCallback = oldRequest; globalThis.cancelIdleCallback = oldCancel;
    }
  }
  return { swap, app, el, count, advance, work, readPending: () => !!resolver, complete: () => resolver(),
    metrics: () => ({ renders, copies }), timers };
}

test('cached synchronous delivery still lands after initial disconnected screen construction', async () => {
  const f = fixture();
  const a = f.swap('main');
  await f.work();
  assert(a.host.querySelector('.iw-portrait'));
  const b = f.swap('main');
  assert.equal(b.host.hasAttribute(pendingAttr), false);
  assert.equal(b.host.querySelector('.iw-portrait'), null);
  await Promise.resolve();
  assert(b.host.querySelector('.iw-portrait'));
  assert.deepEqual(f.metrics(), { renders: 1, copies: 2 });
});

test('the real 340 ms fade keeps a queued Online portrait until physical removal', () => {
  const f = fixture(); const a = f.swap('online');
  f.swap('settings');
  assert.equal(a.host.isConnected, true); assert.equal(f.count(), 1);
  f.advance(339);
  assert.equal(a.host.isConnected, true); assert.equal(f.count(), 1);
  f.advance(1);
  assert.equal(a.host.isConnected, false); assert.equal(f.count(), 0);
  assert.equal(a.host.hasAttribute(pendingAttr), false);
});

test('an Online look image can still finish and show during its outgoing fade', async () => {
  const f = fixture(); const a = f.swap('online');
  f.swap('settings'); f.advance(100); await f.work();
  assert(a.host.querySelector('.iw-portrait')); assert(a.host.isConnected);
  assert.equal(a.host.hasAttribute(pendingAttr), false, 'settled handle released');
  f.advance(240); assert.equal(a.host.isConnected, false);
});

test('zero-delay normal exit uses the timer and cancels only at actual removal', () => {
  const f = fixture(); const a = f.swap('main');
  f.swap(null, { instantLeave: true });
  assert(a.host.isConnected); assert.equal(f.count(), 1);
  f.advance(0); assert(!a.host.isConnected); assert.equal(f.count(), 0);
});

test('touch-heavy and paused game transitions cancel at synchronous DOM removal', () => {
  for (const [touch, pausedBattle] of [[true, false], [false, true]]) {
    const f = fixture({ touch }); const a = f.swap('setup');
    f.swap('settings', { pausedBattle });
    assert(!a.host.isConnected); assert.equal(f.count(), 0); assert.equal(f.timers.size, 0);
  }
});

test('rapid same-key swaps keep only visible hosts; old timers do not cancel current host', async () => {
  const f = fixture();
  const screens = Array.from({ length: 32 }, () => f.swap('main'));
  assert.equal(screens.filter((s) => s.host.isConnected).length, 2); assert.equal(f.count(), 2);
  f.advance(340);
  assert.equal(f.count(), 1); assert.equal(screens.filter((s) => s.host.hasAttribute(pendingAttr)).length, 1);
  await f.work();
  assert.deepEqual(f.metrics(), { renders: 1, copies: 1 });
  assert(screens.at(-1).host.querySelector('.iw-portrait'));
});

test('cancel one subscriber of an active shared readback without cancelling the survivor', async () => {
  const f = fixture(); const a = f.swap('main');
  await f.work({ pauseRead: true }); assert(f.readPending());
  const b = f.swap('main'); assert.equal(f.count(), 2);
  f.advance(340); assert.equal(f.count(), 1); assert(!a.host.isConnected);
  f.complete(); await f.work();
  assert.deepEqual(f.metrics(), { renders: 1, copies: 1 });
  assert(b.host.querySelector('.iw-portrait'));
});

test('Menus.dispose physically detaches both siblings and retires all pending readback consumers', async () => {
  const f = fixture(); const a = f.swap('main'); await f.work({ pauseRead: true });
  const b = f.swap('main'); assert.equal(f.count(), 2);
  f.app.dispose();
  assert(!a.host.isConnected && !b.host.isConnected && !f.el.isConnected);
  assert.equal(f.count(), 0); f.advance(340); f.complete(); await f.work();
  assert.deepEqual(f.metrics(), { renders: 1, copies: 0 });
});

test('requesting a different style for the same host retires the superseded consumer only', async () => {
  const f = fixture(); const a = f.swap('main');
  f.app._portraitInto(a.host, { size: 160, style: { species: 'inkling', referenceHair: '001' } });
  assert.equal(f.count(), 1);
  await f.work();
  assert(a.host.querySelector('.iw-portrait'));
  assert.deepEqual(f.metrics(), { renders: 1, copies: 1 });
});

test('static profile ownership also composes without the optional design layer', () => {
  const bare = fixture({ menus: composeMenus({ designRefresh: false }) });
  const a = bare.swap('main'); bare.swap('settings', { instantLeave: true });
  bare.advance(0); assert(!a.host.isConnected); assert.equal(bare.count(), 0);
});

test('screens that never requested a profile image retain ordinary remove without a portrait hook', () => {
  const f = fixture();
  const a = f.swap('settings');
  f.swap('settings', { instantLeave: true });
  assert.equal(f.app._detachMenuProfilePortraits, undefined);
  f.advance(0);
  assert(!a.el.isConnected);
  f.app.dispose();
  assert(!f.el.isConnected);
});

test('rapid Home / Battle reversals never stack screens, pending portraits or exit timers', () => {
  for (const touch of [false, true]) {
    const f = fixture({ touch });
    let home = f.swap('main');
    for (let i = 0; i < 50; i++) {
      const battle = f.swap('mode');
      assert(!home.el.isConnected);
      assert.equal(f.count(), 0);
      home = f.swap('main', { back: true });
      assert(!battle.el.isConnected);
      assert.equal(f.count(), 1);
      assert.equal(f.app.layer.children.length, 1);
      assert.equal(f.timers.size, 0);
    }
  }
});
