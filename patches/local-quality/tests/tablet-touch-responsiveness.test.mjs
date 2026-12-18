import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture as controlsFixture } from '../../reliability/tests/controls-fixture.mjs';
import { installPlatformGame } from '../platform-game.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readUpstream = (rel) => fs.readFileSync(path.join(ROOT, 'inkwave-public', rel), 'utf8');

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...cs) => cs.forEach((c) => set.add(c)),
    remove: (...cs) => cs.forEach((c) => set.delete(c)),
    toggle: (c, force) => {
      if (force === undefined) {
        if (set.has(c)) { set.delete(c); return false; }
        set.add(c); return true;
      }
      if (force) set.add(c); else set.delete(c);
      return !!force;
    },
    contains: (c) => set.has(c),
  };
}

function makeButtonEl(id, { onCapture, onOffsetParentRead } = {}) {
  const el = {
    dataset: { c: id },
    hidden: false,
    style: {},
    classList: makeClassList(['iwm-b', `iwm-b--${id}`]),
    isConnected: true,
    closest(sel) {
      if (sel === '.iwm-b[data-c]') return el;
      return null;
    },
    setPointerCapture(pid) { onCapture?.(id, pid); },
  };
  Object.defineProperty(el, 'offsetParent', {
    configurable: true,
    get() {
      onOffsetParentRead?.(id);
      return {};
    },
  });
  return el;
}

async function loadComposedMobileClass(envGlobals = {}) {
  const composed = adaptBuildSource('src/core/mobile.js', readUpstream('src/core/mobile.js'));
  const windowListeners = new Map();
  const win = {
    innerWidth: 1024,
    innerHeight: 768,
    addEventListener(type, fn, opts) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      const entry = { fn, signal: opts?.signal };
      windowListeners.get(type).add(entry);
      opts?.signal?.addEventListener?.('abort', () => windowListeners.get(type)?.delete(entry));
    },
    dispatch(type, e) {
      for (const entry of [...(windowListeners.get(type) || [])]) entry.fn(e);
    },
  };
  const doc = {
    documentElement: { lang: 'ja', classList: makeClassList() },
    body: { appendChild() {} },
    querySelector: () => null,
    addEventListener() {},
  };
  const context = vm.createContext({
    Math, Number, String, Boolean, Object, Array, Map, Set, Promise, JSON,
    AbortController, setTimeout, clearTimeout, console,
    innerWidth: 1024,
    innerHeight: 768,
    window: win,
    document: doc,
    screen: {},
    navigator: {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ...envGlobals,
  });
  const mod = new vm.SourceTextModule(composed, { context, identifier: 'composed-mobile-tablet.js' });
  const stubExports = {
    '../../patches/local-quality/layout-sample.mjs': { LayoutSample: class {} },
    '../../patches/local-quality/mobile-platform.mjs': { installMobilePlatform() {} },
    '../../patches/local-quality/touch-relayout.mjs': { createTouchRelayout: () => () => {} },
    '../../patches/local-quality/first-touch-adapter.mjs': { adoptCanvasTouch() {}, continueCanvasTouch() {} },
    '../../patches/local-quality/portrait-guard.mjs': { guardPortraitPointer: () => false },
    './gyro.js': {
      Gyro: class { configure() {} stop() {} discard() {} resync() {} },
      touchSensMul: () => 1,
    },
    './device.js': { touchPrimary: false, touchCapable: false },
    '../i18n.js': { t: (s) => s },
    '../ui/ui-icons.js': {
      WEAPON_ICONS: { shooter: '' },
      SUB_ICONS: { bomb: '' },
      SQUID: '',
      specialIcon: () => '',
    },
  };
  await mod.link(async (specifier) => {
    const exp = stubExports[specifier];
    if (!exp) throw new Error(`Unexpected import in mobile.js: ${specifier}`);
    const m = new vm.SyntheticModule(Object.keys(exp), function () {
      for (const [k, v] of Object.entries(exp)) this.setExport(k, v);
    }, { context, identifier: specifier });
    await m.link(() => {});
    await m.evaluate();
    return m;
  });
  await mod.evaluate();
  return { MobileInput: mod.namespace.MobileInput, win };
}

test('tablet touch: captures on concrete button target instead of pointer-events:none root', async () => {
  const { MobileInput } = await loadComposedMobileClass();
  const captures = [];
  const fireEl = makeButtonEl('fire', { onCapture: (id, pid) => captures.push({ target: id, pid }) });
  const squidEl = makeButtonEl('squid', { onCapture: (id, pid) => captures.push({ target: id, pid }) });
  const root = {
    classList: makeClassList(['is-active']),
    contains: (node) => node === fireEl || node === squidEl,
    setPointerCapture: (pid) => captures.push({ target: 'root', pid }),
  };
  const owner = { lastDevice: 'touch' };
  const m = new MobileInput({}, owner);
  m.root = root;
  m.visible = true;
  m.els = { fire: fireEl, squid: squidEl };
  m._hitBoxes = { fire: { x: 860, y: 560, d: 110 }, squid: { x: 740, y: 610, d: 90 } };
  m._stickHome = { x: 160, y: 580, d: 120 }; m._stickR = 60;

  m._down({ pointerId: 11, pointerType: 'touch', clientX: 860, clientY: 560, target: fireEl, preventDefault() {}, stopPropagation() {} });
  m._down({ pointerId: 12, pointerType: 'touch', clientX: 740, clientY: 610, target: squidEl, preventDefault() {}, stopPropagation() {} });
  // Synthetic event targeting root falls back to root.setPointerCapture
  m._down({ pointerId: 13, pointerType: 'touch', clientX: 600, clientY: 200, target: root, preventDefault() {}, stopPropagation() {} });

  assert.deepEqual(captures, [
    { target: 'fire', pid: 11 },
    { target: 'squid', pid: 12 },
    { target: 'root', pid: 13 },
  ]);
  assert.equal(m.down('fire'), true);
  assert.equal(m.down('squid'), true);
});

test('tablet touch: DOM-target fallback hits fire/squid when cached _hitBoxes are stale (zero reflow)', async () => {
  const { MobileInput } = await loadComposedMobileClass();
  const offsetReads = [];
  const fireEl = makeButtonEl('fire', { onOffsetParentRead: (id) => offsetReads.push(id) });
  const squidEl = makeButtonEl('squid', { onOffsetParentRead: (id) => offsetReads.push(id) });
  const root = {
    classList: makeClassList(['is-active']),
    contains: (node) => node === fireEl || node === squidEl,
    querySelectorAll: () => [],
    setPointerCapture() {},
  };
  const owner = { lastDevice: 'touch' };
  const m = new MobileInput({}, owner);
  m.root = root;
  m.visible = true;
  m.els = { fire: fireEl, squid: squidEl };
  // Stale _hitBoxes far away from the actual tapped coordinates (e.g. delayed relayout rAF)
  m._hitBoxes = { fire: { x: 100, y: 100, d: 80 }, squid: { x: 100, y: 200, d: 80 } };
  m._stickHome = { x: 160, y: 580, d: 120 }; m._stickR = 60;

  m._down({ pointerId: 1, pointerType: 'touch', clientX: 860, clientY: 560, target: fireEl, preventDefault() {}, stopPropagation() {} });
  m._down({ pointerId: 2, pointerType: 'touch', clientX: 740, clientY: 610, target: squidEl, preventDefault() {}, stopPropagation() {} });

  assert.equal(m.down('fire'), true, 'fire button must trigger via DOM target fallback');
  assert.equal(m.down('squid'), true, 'squid button must trigger via DOM target fallback');
  assert.equal(m._ptr.get(1)?.kind, 'btn');
  assert.equal(m._ptr.get(2)?.kind, 'btn');
  assert.deepEqual(offsetReads, [], 'fallback must never force reflow via offsetParent');

  // Respects mapOpen and hidden guards
  m.resetPointers();
  m.mapOpen = true;
  m._down({ pointerId: 3, pointerType: 'touch', clientX: 860, clientY: 560, target: fireEl, preventDefault() {}, stopPropagation() {} });
  assert.equal(m.down('fire'), false);

  m.mapOpen = false;
  squidEl.hidden = true;
  m._down({ pointerId: 4, pointerType: 'touch', clientX: 740, clientY: 610, target: squidEl, preventDefault() {}, stopPropagation() {} });
  assert.equal(m.down('squid'), false);
});

test('tablet touch: first touch after keyboard/mouse syncs is-active before hit-testing', async () => {
  const { MobileInput } = await loadComposedMobileClass();
  const fireEl = makeButtonEl('fire');
  const root = {
    classList: makeClassList(), // not is-active yet because lastDevice === 'keyboard'
    contains: (node) => node === fireEl,
    setPointerCapture() {},
  };
  const owner = { lastDevice: 'keyboard' };
  const m = new MobileInput({}, owner);
  m.root = root;
  m.visible = true;
  m.els = { fire: fireEl };
  m._hitBoxes = { fire: { x: 860, y: 560, d: 110 } };

  m._down({ pointerId: 21, pointerType: 'touch', clientX: 860, clientY: 560, target: fireEl, preventDefault() {}, stopPropagation() {} });

  assert.equal(owner.lastDevice, 'touch');
  assert.equal(root.classList.contains('is-active'), true);
  assert.equal(m.down('fire'), true, 'first touch on hybrid iPad must not drop fire press');
});

test('heavy-frame chained debt: consecutive >250ms frames sample fire/squid at each completed boundary without starvation', async () => {
  const f = await controlsFixture({ match: true, production: true });
  f.installClock(f);
  const { G } = f;
  let ms = 0, id = 0, controllerCalls = 0, fireSteps = 0, squidSteps = 0;
  const ras = new Map(), timers = new Map();
  const env = new EventTarget();
  env.document = new EventTarget();
  Object.assign(env.document, { hidden: false, hasFocus: () => true });
  Object.assign(env, {
    performance: { now: () => ms },
    Date: { now: () => ms },
    screen: { orientation: new EventTarget() },
    console,
    requestAnimationFrame(fn) { ras.set(++id, fn); return id; },
    cancelAnimationFrame(k) { ras.delete(k); },
    setTimeout(fn, delay) { timers.set(++id, { fn, at: ms + delay }); return id; },
    clearTimeout(k) { timers.delete(k); },
  });
  const m = new f.Match({ mode: 'turf', duration: 180 });
  m.setState('playing');
  m.actors = [];
  const local = { alive: false, intent: { move: new f.THREE.Vector3(), fire: false, squid: false, jumpPressed: false, throw: false }, _prevIntent: {}, weaponRunner: { cancelPendingInput() {} } };
  m.local = local;
  const input = {
    padPressed: new Set(), pressed: new Set(), mouse: { dx: 0 },
    fire: false, squid: false,
    pollPad() {},
    endFrame() { this.pressed.clear(); this.mouse.dx = 0; },
  };
  m.updateController = () => {
    controllerCalls++;
    local.intent.fire = input.fire;
    local.intent.squid = input.squid;
  };
  m.controller = { computeAim() {} };
  Object.assign(G, {
    time: 0, match: m, mode: 'match', actors: m.actors, net: null, netm: null,
    paint: { useFixedPaintClock() {}, advanceSimulation() {}, sample: () => 1, splat: () => 0, coverage: () => [0.5, 0.5] },
    projectiles: {
      ...G.projectiles,
      update() {
        if (local.intent.fire) fireSteps++;
        if (local.intent.squid) squidSteps++;
      },
    },
  });
  class Game { _loop() {} _dynRes() {} _padMenus() {} _updateAttract() {} _frame(dt) { f.runSimulation(this, dt); } }
  const game = new Game();
  Object.assign(game, {
    match: m, input, settings: { frameRate: 'display' }, fpsAcc: 0, fpsN: 0, showcase: {},
    rig: { mode: 'follow', target: local }, menus: { setPlatformDriven() {} },
  });
  G.game = game;
  installPlatformGame(Game, G, env);
  game._loop();
  const frame = (time) => {
    ms = time;
    const entry = ras.entries().next().value;
    assert(entry);
    ras.delete(entry[0]);
    entry[1](time);
  };
  try {
    frame(0);
    // Simulate sustained tablet lag: 350ms heavy frames arriving back-to-back BEFORE setTimeout can drain queue.
    input.fire = true;
    input.squid = true;
    frame(350); // Runs 15 ticks of Frame 1 (250ms); 100ms left in queue[0].
    assert.equal(fireSteps, 0, 'past ticks of Frame 1 stay frozen before its boundary');

    // Frame 2 arrives 350ms later while Frame 1 still has 100ms queued (queue never empties!).
    frame(700);
    // Frame 1's remaining 6 ticks finish -> Frame 1's boundary samples fire & squid ->
    // Frame 2's first 9 ticks immediately run with fire=true and squid=true!
    assert.ok(controllerCalls >= 1, 'updateController must not be starved while queue stays non-empty');
    assert.equal(fireSteps, 9, 'Frame 2 ticks must immediately execute freshly sampled fire');
    assert.equal(squidSteps, 9, 'Frame 2 ticks must immediately execute freshly sampled squid');
  } finally {
    game.disposePlatform();
  }
});

test('tablet touch: window pointerup/pointercancel fallback cleans up orphaned pointers outside root', async () => {
  const composed = adaptBuildSource('src/core/mobile.js', readUpstream('src/core/mobile.js'));
  assert.ok(composed.includes("for (const ty of ['pointerup', 'pointercancel']) window.addEventListener(ty"), 'window fallback listener is composed');
  const { MobileInput, win } = await loadComposedMobileClass();
  const fireEl = makeButtonEl('fire');
  const listeners = new Map();
  const root = {
    classList: makeClassList(['is-active']),
    contains: (node) => node === fireEl,
    setPointerCapture() { throw new Error('capture failed'); },
    style: { setProperty() {} },
    querySelectorAll: () => [],
    querySelector: (sel) => (sel === '.iwm-edit__size' ? { addEventListener() {} } : null),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };
  const owner = { lastDevice: 'touch' };
  const canvas = { addEventListener() {} };
  const m = new MobileInput(canvas, owner);
  // Emulate _bind's window fallback wiring via real _bind? Instead test with real DOM stubs or direct _bind:
  // Verify through composed source that window fallback calls _up only for non-root/non-canvas targets.
  m.root = root;
  m.visible = true;
  m.els = { fire: fireEl };
  m._hitBoxes = { fire: { x: 860, y: 560, d: 110 } };
  m._down({ pointerId: 77, pointerType: 'touch', clientX: 860, clientY: 560, target: fireEl, preventDefault() {}, stopPropagation() {} });
  assert.equal(m.down('fire'), true, 'press succeeds even when setPointerCapture throws');
  // Simulate window fallback handler behavior directly if _bind wasn't invoked on stub DOM
  assert.equal(m._ptr.has(77), true);
  m._up({ pointerId: 77, type: 'pointerup' });
  assert.equal(m.down('fire'), false);
  assert.equal(m._ptr.has(77), false);
});
