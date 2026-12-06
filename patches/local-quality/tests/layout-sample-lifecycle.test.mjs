import test from 'node:test';
import assert from 'node:assert/strict';
import { LayoutSample, menuLayoutSample, canvasCssSize } from '../layout-sample.mjs';
import { installMenuQuality } from '../menu.mjs';

function makeLifecycleFixture() {
  const winListeners = [];
  const vpListeners = [];
  const fontListeners = [];
  const mutObservers = [];
  const resObservers = [];
  let docAnimCalls = 0;
  let rootAnimCalls = 0;
  let rootAnims = [];
  let docAnims = [];

  const docEl = {
    tagName: 'HTML',
    parentElement: null,
    getAnimations() {
      docAnimCalls++;
      return docAnims;
    },
  };
  const body = { tagName: 'BODY', parentElement: docEl };
  const uiEl = { tagName: 'DIV', className: 'iw-ui', parentElement: body };
  const fonts = {
    addEventListener(name, fn, cap) { fontListeners.push({ name, fn, cap }); },
    removeEventListener(name, fn, cap) {
      const i = fontListeners.findIndex(x => x.name === name && x.fn === fn && x.cap === cap);
      if (i >= 0) fontListeners.splice(i, 1);
    },
  };
  const ownerDocument = { documentElement: docEl, fonts, hidden: false, addEventListener() {}, removeEventListener() {} };

  const makeScreenRoot = (name, connected = true) => ({
    name,
    isConnected: connected,
    parentElement: uiEl,
    ownerDocument,
    getAnimations() {
      rootAnimCalls++;
      return rootAnims;
    },
  });

  const visualViewport = {
    scale: 1,
    offsetLeft: 0,
    offsetTop: 0,
    addEventListener(name, fn, cap) { vpListeners.push({ name, fn, cap }); },
    removeEventListener(name, fn, cap) {
      const i = vpListeners.findIndex(x => x.name === name && x.fn === fn && x.cap === cap);
      if (i >= 0) vpListeners.splice(i, 1);
    },
  };

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      this.records = [];
      this.disconnected = false;
      mutObservers.push(this);
    }
    observe(target, opts) { this.observed.push({ target, opts }); }
    takeRecords() { return this.records.splice(0); }
    disconnect() { this.disconnected = true; }
  }

  class FakeResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      resObservers.push(this);
    }
    observe() {}
    disconnect() { this.disconnected = true; }
  }

  const env = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 2,
    visualViewport,
    document: ownerDocument,
    performance: { now: () => 0 },
    setTimeout: () => 1,
    clearTimeout() {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    addEventListener(name, fn, cap) { winListeners.push({ name, fn, cap }); },
    removeEventListener(name, fn, cap) {
      const i = winListeners.findIndex(x => x.name === name && x.fn === fn && x.cap === cap);
      if (i >= 0) winListeners.splice(i, 1);
    },
    getComputedStyle: () => ({ opacity: '1' }),
    MutationObserver: FakeMutationObserver,
    ResizeObserver: FakeResizeObserver,
  };

  return {
    env, docEl, body, uiEl, ownerDocument,
    winListeners, vpListeners, fontListeners,
    mutObservers, resObservers, makeScreenRoot,
    get totalListeners() { return winListeners.length + vpListeners.length + fontListeners.length; },
    get docAnimCalls() { return docAnimCalls; },
    get rootAnimCalls() { return rootAnimCalls; },
    set rootAnims(v) { rootAnims = v; },
    set docAnims(v) { docAnims = v; },
  };
}

test('_swap(null) disposes _queueLayoutSample and removes all observers and capture listeners', () => {
  const f = makeLifecycleFixture();
  const scrEl = f.makeScreenRoot('pause');
  class Menus {
    constructor() {
      this.el = f.uiEl;
      this.cursorEl = { contains: () => false };
      this.current = 'pause';
      this._scr = { name: 'pause', el: scrEl };
      this._raf = 0;
    }
    _swap(name) {
      this.current = name;
      this._scr = name ? { name, el: f.makeScreenRoot(name) } : null;
    }
    update() {}
    dispose() {}
  }
  installMenuQuality(Menus, f.env);
  const baseListeners = f.totalListeners;
  const menu = new Menus();
  const btn = { getBoundingClientRect: () => ({ left: 10, top: 20, width: 100, height: 40 }) };

  const sample = menuLayoutSample(menu, btn, f.env);
  sample.rect(btn);
  assert.equal(menu._queueLayoutSample, sample);
  assert.equal(f.mutObservers.length, 1);
  assert.equal(f.resObservers.length, 1);
  // 10 window + 2 visualViewport + 2 fonts = 14 capture listeners added by LayoutSample
  assert.equal(f.totalListeners - baseListeners, 14);

  menu._swap(null);
  assert.equal(menu._queueLayoutSample, null);
  assert.equal(sample.root, null);
  assert.equal(f.mutObservers[0].disconnected, true);
  assert.equal(f.resObservers[0].disconnected, true);
  assert.equal(f.totalListeners, baseListeners);

  // Switching to a different screen root also disposes stale sample
  menu._swap('settings');
  const s2 = menuLayoutSample(menu, btn, f.env);
  assert.equal(f.mutObservers.length, 2);
  assert.equal(f.totalListeners - baseListeners, 14);
  menu._swap('loadout');
  assert.equal(menu._queueLayoutSample, null);
  assert.equal(s2.root, null);
  assert.equal(f.mutObservers[1].disconnected, true);
  assert.equal(f.totalListeners, baseListeners);

  menu.dispose();
});

test('same-root target switches reuse LayoutSample via setTarget without rebuilding observers; root change disposes old instance', () => {
  const f = makeLifecycleFixture();
  const rootA = f.makeScreenRoot('settings');
  const rootB = f.makeScreenRoot('loadout');
  const menu = { el: f.uiEl, cursorEl: { contains: () => false }, _scr: { el: rootA } };
  let readsA = 0, readsB = 0;
  const btnA = { getBoundingClientRect() { readsA++; return { left: 0, width: 50 }; } };
  const btnB = { getBoundingClientRect() { readsB++; return { left: 60, width: 50 }; } };

  const first = menuLayoutSample(menu, btnA, f.env);
  first.rect(btnA);
  assert.equal(readsA, 1);
  assert.equal(f.mutObservers.length, 1);

  // Focus move within same root reuses existing sample and observers
  const second = menuLayoutSample(menu, btnB, f.env);
  assert.equal(second, first);
  assert.equal(first.target, btnB);
  assert.equal(f.mutObservers.length, 1, 'MutationObserver is not recreated on target switch');
  assert.equal(f.resObservers.length, 1, 'ResizeObserver is not recreated on target switch');
  assert.equal(f.mutObservers[0].disconnected, false);
  second.rect(btnB);
  assert.equal(readsB, 1);

  // Changing screen root disposes old sample and creates a new one
  menu._scr = { el: rootB };
  const third = menuLayoutSample(menu, btnB, f.env);
  assert.notEqual(third, first);
  assert.equal(first.root, null);
  assert.equal(f.mutObservers[0].disconnected, true);
  assert.equal(f.resObservers[0].disconnected, true);
  assert.equal(f.mutObservers.length, 2);
  assert.equal(third.root, rootB);

  third.dispose();
  assert.equal(f.totalListeners, 0);
});

test('menuLayoutSample scopes MutationObserver to root + ancestor attributes and begin() only scans connected root.getAnimations, while canvasCssSize keeps observeDocument: true', () => {
  const f = makeLifecycleFixture();
  const root = f.makeScreenRoot('settings', true);
  const menu = { el: f.uiEl, cursorEl: { contains: () => false }, _scr: { el: root } };
  const btn = { getBoundingClientRect: () => ({ left: 0, width: 100 }) };

  const sample = menuLayoutSample(menu, btn, f.env);
  assert.equal(sample.observeDocument, false);

  // Verify MutationObserver targets: root has subtree:true, ancestors have attributes:true + subtree:false only
  const obs = f.mutObservers[0].observed;
  assert.equal(obs[0].target, root);
  assert.equal(obs[0].opts.subtree, true);
  const ancestorObs = obs.slice(1);
  assert.deepEqual(ancestorObs.map(o => o.target), [f.uiEl, f.body, f.docEl]);
  for (const entry of ancestorObs) {
    assert.deepEqual(entry.opts, { attributes: true, subtree: false });
  }

  // begin() called root.getAnimations, NOT documentElement.getAnimations
  assert.equal(f.docAnimCalls, 0);
  assert.equal(f.rootAnimCalls, 1);

  // Disconnected root skips getAnimations completely
  root.isConnected = false;
  sample.begin();
  assert.equal(f.docAnimCalls, 0);
  assert.equal(f.rootAnimCalls, 1);
  assert.equal(sample.active, false);

  sample.dispose();

  // canvasCssSize keeps default observeDocument: true (observes documentElement subtree + scans documentElement.getAnimations)
  const canvasParent = f.makeScreenRoot('hud-tank', true);
  const canvas = { parentElement: canvasParent, clientWidth: 20, clientHeight: 80 };
  const owner = {};
  const size = canvasCssSize(owner, canvas, f.env);
  assert.equal(size.width, 20);
  assert.equal(size.height, 80);
  assert.equal(owner._queueCanvasLayout.observeDocument, true);
  const canvasObs = f.mutObservers[1].observed;
  assert.equal(canvasObs.length, 2);
  assert.equal(canvasObs[1].target, f.docEl);
  assert.equal(canvasObs[1].opts.subtree, true);
  assert.equal(f.docAnimCalls, 1, 'canvasCssSize still scans documentElement.getAnimations');

  owner._queueCanvasLayout.dispose();
  assert.equal(f.totalListeners, 0);
});
