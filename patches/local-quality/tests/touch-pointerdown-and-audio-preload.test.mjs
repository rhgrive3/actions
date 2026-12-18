import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import {
  installOwnerSfxRecordings,
  OWNER_SFX,
  preloadOwnerSfx,
} from '../../splatoon3/runtime/audio/owner-sfx-recordings.mjs';
import {
  installMatchRecordings,
  MATCH_RECORDINGS,
  preloadMatchRecordings,
} from '../../splatoon3/runtime/audio/match-recordings.mjs';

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

function makeButtonEl(id, onOffsetParentRead) {
  const el = {
    dataset: { c: id },
    hidden: false,
    style: {},
    classList: makeClassList(),
    isConnected: true,
  };
  Object.defineProperty(el, 'offsetParent', {
    configurable: true,
    get() {
      onOffsetParentRead(id);
      return {};
    },
  });
  return el;
}

async function loadComposedMobileClass(envGlobals) {
  const composed = adaptBuildSource('src/core/mobile.js', readUpstream('src/core/mobile.js'));
  const context = vm.createContext({
    Math,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Map,
    Set,
    Promise,
    JSON,
    AbortController,
    setTimeout,
    clearTimeout,
    console,
    ...envGlobals,
  });
  const mod = new vm.SourceTextModule(composed, { context, identifier: 'composed-mobile.js' });
  const stubExports = {
    '../../patches/local-quality/layout-sample.mjs': { LayoutSample: class {} },
    '../../patches/local-quality/mobile-platform.mjs': { installMobilePlatform() {} },
    '../../patches/local-quality/touch-relayout.mjs': { createTouchRelayout: () => () => {} },
    '../../patches/local-quality/first-touch-adapter.mjs': { adoptCanvasTouch() {}, continueCanvasTouch() {} },
    '../../patches/local-quality/portrait-guard.mjs': { guardPortraitPointer: () => false },
    './gyro.js': {
      Gyro: class {
        configure() {}
        stop() {}
        discard() {}
        resync() {}
      },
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
    const exportsObj = stubExports[specifier];
    if (!exportsObj) throw new Error(`Unexpected import in mobile.js: ${specifier}`);
    return new vm.SyntheticModule(
      Object.keys(exportsObj),
      function () {
        for (const [k, v] of Object.entries(exportsObj)) this.setExport(k, v);
      },
      { context, identifier: specifier },
    );
  });
  await mod.evaluate();
  return mod.namespace.MobileInput;
}

test('composed src/core/mobile.js removes offsetParent reflow and caches corner minimap rect', () => {
  const composed = adaptBuildSource('src/core/mobile.js', readUpstream('src/core/mobile.js'));
  assert.doesNotMatch(composed, /el\.offsetParent !== null/);
  assert.match(
    composed,
    /\(this\.visible \|\| this\.editing\) && this\.root\?\.classList\?\.contains\('is-active'\) && !el\.hidden && el\.style\?\.display !== 'none' && !el\.classList\?\.contains\('is-hidden'\) && !\(this\.mapOpen && id !== 'map'\)/,
  );
  assert.equal((composed.match(/this\._iwMapRect = null;/g) || []).length, 2);
  assert.match(composed, /if \(!r \|\| !\(r\.width > 0\)\)/);
});

test('MobileInput._hitButton never reads offsetParent and respects visibility, editing, and mapOpen', async () => {
  const hud = {
    classList: makeClassList(['iw-hud']),
    isConnected: true,
    querySelector: () => null,
  };
  const MobileInput = await loadComposedMobileClass({
    innerWidth: 1000,
    innerHeight: 600,
    window: {},
    screen: {},
    navigator: {},
    localStorage: { getItem: () => null, setItem() {} },
    document: {
      documentElement: { lang: 'en', classList: makeClassList() },
      querySelector: (sel) => (sel === '.iw-hud' ? hud : null),
    },
  });

  const m = new MobileInput({}, { lastDevice: 'touch' });
  let offsetParentReads = 0;
  const onRead = () => { offsetParentReads++; };
  m.root = {
    classList: makeClassList(['is-active']),
    setPointerCapture() {},
    querySelectorAll: () => [],
  };
  m.els = {
    fire: makeButtonEl('fire', onRead),
    map: makeButtonEl('map', onRead),
    jump: makeButtonEl('jump', onRead),
  };
  m._hitBoxes = {
    fire: { x: 800, y: 450, d: 100 },
    map: { x: 100, y: 200, d: 80 },
    jump: { x: 650, y: 350, d: 80 },
  };
  m.visible = true;
  m.editing = false;
  m.mapOpen = false;

  // Normal visible button hits without reading offsetParent.
  assert.equal(m._hitButton(800, 450), 'fire');
  assert.equal(m._hitButton(100, 200), 'map');
  assert.equal(offsetParentReads, 0);

  // display: none, hidden, and .is-hidden must not hit.
  m.els.fire.style.display = 'none';
  assert.equal(m._hitButton(800, 450), null);
  m.els.fire.style.display = '';
  m.els.fire.hidden = true;
  assert.equal(m._hitButton(800, 450), null);
  m.els.fire.hidden = false;
  m.els.fire.classList.add('is-hidden');
  assert.equal(m._hitButton(800, 450), null);
  m.els.fire.classList.remove('is-hidden');

  // mapOpen blocks non-map buttons but still allows map.
  m.mapOpen = true;
  assert.equal(m._hitButton(800, 450), null);
  assert.equal(m._hitButton(100, 200), 'map');
  m.mapOpen = false;

  // !visible && !editing must not hit; editing with is-active still hits.
  m.visible = false;
  assert.equal(m._hitButton(800, 450), null);
  m.editing = true;
  assert.equal(m._hitButton(800, 450), 'fire');
  m.editing = false;
  m.visible = true;

  // Missing .is-active on root must not hit.
  m.root.classList.remove('is-active');
  assert.equal(m._hitButton(800, 450), null);
  assert.equal(offsetParentReads, 0);
});

test('MobileInput._down lazy-caches corner minimap rect and invalidates on _layoutAll and setVisible', async () => {
  let rectCalls = 0;
  let rect = { left: 20, top: 20, right: 120, bottom: 120, width: 100, height: 100 };
  const mm = {
    style: { display: '' },
    isConnected: true,
    getBoundingClientRect() {
      rectCalls++;
      return { ...rect };
    },
  };
  const hud = {
    classList: makeClassList(['iw-hud']),
    isConnected: true,
    querySelector: (sel) => (sel === '.iw-map' ? mm : null),
  };
  const MobileInput = await loadComposedMobileClass({
    innerWidth: 1000,
    innerHeight: 600,
    window: {},
    screen: {},
    navigator: {},
    localStorage: { getItem: () => null, setItem() {} },
    document: {
      documentElement: { lang: 'en', classList: makeClassList() },
      querySelector: (sel) => (sel === '.iw-hud' ? hud : null),
    },
  });

  const m = new MobileInput({}, { lastDevice: 'touch' });
  let offsetParentReads = 0;
  m.root = {
    classList: makeClassList(['is-active']),
    setPointerCapture() {},
    querySelectorAll: () => [],
  };
  m.els = {
    fire: makeButtonEl('fire', () => { offsetParentReads++; }),
    map: makeButtonEl('map', () => { offsetParentReads++; }),
  };
  m._hitBoxes = {
    fire: { x: 850, y: 450, d: 100 },
    map: { x: 500, y: 500, d: 60 },
  };
  m._stickHome = { x: 200, y: 450, d: 100 };
  m._stickR = 50;
  m._safe = () => ({ l: 8, r: 8, t: 6, b: 6 });
  m._layoutControl = () => {};
  m._drawStick = () => {};
  const taps = [];
  m._tapStart = (id, ev, fromCorner) => { taps.push({ id, pointerId: ev.pointerId, fromCorner }); };
  m.visible = true;

  const mkEvent = (pointerId, clientX, clientY) => ({
    pointerId,
    pointerType: 'touch',
    clientX,
    clientY,
    cancelable: false,
    preventDefault() {},
    stopPropagation() {},
    target: { closest: () => null },
  });

  // 5 consecutive pointerdowns: getBoundingClientRect called only once, offsetParent never read.
  for (let i = 1; i <= 5; i++) {
    m._down(mkEvent(i, 60, 60));
  }
  assert.equal(rectCalls, 1);
  assert.equal(taps.length, 5);
  assert.equal(offsetParentReads, 0);

  // _layoutAll invalidates the cached rect -> next _down re-measures once.
  rect = { left: 40, top: 40, right: 140, bottom: 140, width: 100, height: 100 };
  m._layoutAll();
  assert.equal(m._iwMapRect, null);
  m._down(mkEvent(10, 130, 130));
  m._down(mkEvent(11, 130, 130));
  assert.equal(rectCalls, 2);
  assert.equal(taps.length, 7);

  // setVisible invalidates the cached rect -> next _down re-measures once.
  m.setVisible(true);
  assert.equal(m._iwMapRect, null);
  m._down(mkEvent(12, 130, 130));
  m._down(mkEvent(13, 130, 130));
  assert.equal(rectCalls, 3);
  assert.equal(taps.length, 9);

  // Hidden HUD or hidden minimap skips getBoundingClientRect.
  m.setVisible(true);
  hud.classList.add('is-hidden');
  m._down(mkEvent(14, 130, 130));
  assert.equal(rectCalls, 3);
  hud.classList.remove('is-hidden');
  mm.style.display = 'none';
  m._down(mkEvent(15, 130, 130));
  assert.equal(rectCalls, 3);
  assert.equal(offsetParentReads, 0);
});

function fakeBuffer(seconds, channels = 1, sampleRate = 100) {
  const length = Math.max(1, Math.round(seconds * sampleRate));
  const data = Array.from({ length: channels }, () => new Float32Array(length));
  return { duration: seconds, length, sampleRate, numberOfChannels: channels, getChannelData: (c) => data[c] };
}

function makeFakeAudioContext(durations) {
  return {
    state: 'running',
    currentTime: 0,
    sampleRate: 100,
    createBuffer: (channels, length, sampleRate) => fakeBuffer(length / sampleRate, channels, sampleRate),
    decodeAudioData: async (bytes) => fakeBuffer(durations.get(bytes.byteLength)),
  };
}

function withFakeTimers(fn) {
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const scheduled = [];
  let nextId = 1;
  globalThis.setTimeout = (cb, ms = 0) => {
    const id = nextId++;
    scheduled.push({ id, cb, ms, cleared: false, ran: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const entry = scheduled.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };
  return Promise.resolve()
    .then(() => fn(scheduled))
    .finally(() => {
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
    });
}

test('owner-sfx-recordings: DoneCtx stops preload re-scheduling while preserving base init() and transient retry / new ctx', async () => {
  await withFakeTimers(async (scheduled) => {
    const SFX = { special_ready: { gain: 0.2, build() {} }, bomb_throw: { gain: 0.2, build() {} }, ui_confirm: { gain: 0.2, build() {} } };
    let baseInitCalls = 0;
    class Engine {
      constructor(ctx) { this.ctx = ctx; this.offline = false; }
      init(tag) { baseInitCalls++; return `base:${tag}`; }
      _def(name) { return SFX[name]; }
    }
    installOwnerSfxRecordings(Engine, SFX);

    const sizes = {};
    const durations = new Map();
    let size = 2000;
    for (const spec of Object.values(OWNER_SFX)) {
      if (!(spec.file in sizes)) {
        sizes[spec.file] = size;
        durations.set(size, spec.seconds);
        size += 16;
      }
    }

    const ctx1 = makeFakeAudioContext(durations);
    const engine = new Engine(ctx1);
    let fetchCalls = 0;
    let transientFailFile = null;
    let permanentFailFile = null;
    engine._ownerSfxFetcher = async (url) => {
      fetchCalls++;
      const file = Object.keys(sizes).find((n) => String(url).endsWith('/' + n));
      if (file === transientFailFile) return { ok: false, status: 503 };
      if (file === permanentFailFile) return { ok: true, arrayBuffer: async () => new ArrayBuffer(128) }; // < 1024 -> permanent
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(sizes[file]) };
    };

    const warn = console.warn;
    console.warn = () => {};
    try {
      // 1. Transient failure keeps DoneCtx unset so retry stays possible.
      transientFailFile = OWNER_SFX.ui_back.file;
      await preloadOwnerSfx(engine);
      assert.equal(engine._ownerSfxDoneCtx, undefined);

      // Next init() still schedules a 400ms preload timer because transient failure is not settled.
      const res1 = engine.init('first');
      assert.equal(res1, 'base:first');
      assert.equal(baseInitCalls, 1);
      const timers400 = () => scheduled.filter((t) => t.ms === 400);
      assert.equal(timers400().length, 1);

      // 2. Make ui_back permanently fail (and clear backoff timestamp) -> all tracks settled (loaded or Infinity).
      transientFailFile = null;
      permanentFailFile = OWNER_SFX.ui_back.file;
      engine._ownerSfx.failed.delete('ui_back');
      const timer1 = timers400()[0];
      timer1.ran = true;
      timer1.cb();
      await preloadOwnerSfx(engine);
      assert.equal(engine._ownerSfxDoneCtx, ctx1);

      // 3. Subsequent init() calls after 400ms execute base init() every time, but never re-schedule preload or fetch.
      const fetchBefore = fetchCalls;
      const timerCountBefore = timers400().length;
      for (let i = 0; i < 5; i++) {
        assert.equal(engine.init(`repeat-${i}`), `base:repeat-${i}`);
      }
      assert.equal(baseInitCalls, 6);
      assert.equal(timers400().length, timerCountBefore);
      assert.equal(fetchCalls, fetchBefore);

      // 4. Switching to a new AudioContext re-enables preload scheduling.
      const ctx2 = makeFakeAudioContext(durations);
      permanentFailFile = null;
      engine.ctx = ctx2;
      assert.equal(engine.init('ctx2'), 'base:ctx2');
      assert.equal(baseInitCalls, 7);
      assert.equal(timers400().length, timerCountBefore + 1);
      const timer2 = timers400()[timers400().length - 1];
      timer2.cb();
      await preloadOwnerSfx(engine);
      assert.equal(engine._ownerSfxDoneCtx, ctx2);
      assert.ok(fetchCalls > fetchBefore);
    } finally {
      console.warn = warn;
    }
  });
});

test('match-recordings: DoneCtx stops preload re-scheduling while preserving base init() and transient retry / new ctx', async () => {
  await withFakeTimers(async (scheduled) => {
    let baseInitCalls = 0;
    class Engine {
      constructor(ctx) { this.ctx = ctx; this.offline = false; }
      init(tag) { baseInitCalls++; return `match-base:${tag}`; }
      play() { return null; }
      stopAll() {}
    }
    installMatchRecordings(Engine);

    const sizes = {
      'result_victory_jingle.mp3': 192678,
      'result_defeat_jingle.mp3': 219619,
      'UI_VS_ResultMeter_00.mp3': 61677,
    };
    const durations = new Map([[192678, 5.825], [219619, 6.922], [61677, 2.544]]);
    const ctx1 = makeFakeAudioContext(durations);
    const engine = new Engine(ctx1);

    let fetchCalls = 0;
    let transientFailFile = null;
    let permanentFailFile = null;
    engine._matchRecordingsFetcher = async (url) => {
      fetchCalls++;
      const file = Object.keys(sizes).find((n) => String(url).endsWith('/' + n));
      if (file === transientFailFile) return { ok: false, status: 503 };
      if (file === permanentFailFile) return { ok: true, arrayBuffer: async () => new ArrayBuffer(128) }; // < 1024 -> permanent
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(sizes[file]) };
    };

    const warn = console.warn;
    console.warn = () => {};
    try {
      const timers2500 = () => scheduled.filter((t) => t.ms === 2500);

      // 1. Transient failure does NOT set DoneCtx.
      transientFailFile = MATCH_RECORDINGS.judge_drumroll.file;
      await preloadMatchRecordings(engine);
      assert.equal(engine._matchRecordingsDoneCtx, undefined);

      assert.equal(engine.init('first'), 'match-base:first');
      assert.equal(baseInitCalls, 1);
      assert.equal(timers2500().length, 1);

      // 2. Permanent failure + decoded tracks -> all settled -> DoneCtx recorded.
      transientFailFile = null;
      permanentFailFile = MATCH_RECORDINGS.judge_drumroll.file;
      engine._matchRecordings.failed.delete('judge_drumroll');
      timers2500()[0].cb();
      await preloadMatchRecordings(engine);
      assert.equal(engine._matchRecordingsDoneCtx, ctx1);

      // 3. Subsequent init() calls execute base init() and return its value without scheduling 2500ms timer or fetching.
      const fetchBefore = fetchCalls;
      const timerCountBefore = timers2500().length;
      for (let i = 0; i < 5; i++) {
        assert.equal(engine.init(`again-${i}`), `match-base:again-${i}`);
      }
      assert.equal(baseInitCalls, 6);
      assert.equal(timers2500().length, timerCountBefore);
      assert.equal(fetchCalls, fetchBefore);

      // 4. New AudioContext re-enables preload scheduling and completes cleanly.
      const ctx2 = makeFakeAudioContext(durations);
      permanentFailFile = null;
      engine.ctx = ctx2;
      assert.equal(engine.init('ctx2'), 'match-base:ctx2');
      assert.equal(baseInitCalls, 7);
      assert.equal(timers2500().length, timerCountBefore + 1);
      timers2500()[timers2500().length - 1].cb();
      await preloadMatchRecordings(engine);
      assert.equal(engine._matchRecordingsDoneCtx, ctx2);
      assert.ok(fetchCalls > fetchBefore);
    } finally {
      console.warn = warn;
    }
  });
});
