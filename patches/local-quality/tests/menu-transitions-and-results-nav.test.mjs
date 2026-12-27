import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  augmentContinuationLoadout,
  resultChangeButton,
  resultKeepButton,
  restoreResultShowcase,
} from '../result-continuation.mjs';
import { stagePhotoFallback } from '../../native-stages/runtime/source-menu.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const rawMenus = fs.readFileSync('inkwave-public/src/ui/menus.js', 'utf8');
const builtMenus = adaptBuildSource('src/ui/menus.js', rawMenus);
// The sliced menu class still calls the composed ui-icons import.
const iconsPath = new URL('../../../inkwave-public/src/ui/ui-icons.js', import.meta.url);
const builtIcons = adaptBuildSource('src/ui/ui-icons.js', fs.readFileSync(iconsPath, 'utf8'))
  .replace(/^(import .+ from )'(\.\.?\/[^']+)'/gm, (_, prefix, spec) => prefix + JSON.stringify(new URL(spec, iconsPath).href));
const { swimmerArt } = await import('data:text/javascript;base64,' + Buffer.from(builtIcons).toString('base64'));

function sliceMethod(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert(start >= 0, `missing start marker: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert(end > start, `missing end marker: ${endMarker}`);
  return source.slice(start, end);
}

class FakeClassList {
  constructor(initial = '') {
    this._set = new Set(String(initial).split(/\s+/).filter(Boolean));
  }
  add(...names) { for (const n of names) if (n) this._set.add(n); }
  remove(...names) { for (const n of names) this._set.delete(n); }
  contains(name) { return this._set.has(name); }
  toggle(name, force) {
    if (force === undefined) {
      if (this._set.has(name)) { this._set.delete(name); return false; }
      this._set.add(name); return true;
    }
    if (force) { this._set.add(name); return true; }
    this._set.delete(name); return false;
  }
  toString() { return [...this._set].join(' '); }
}

class FakeEl {
  constructor(tag, attrs = {}, children = []) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.style = {
      _props: new Map(),
      clipPath: '',
      display: '',
      setProperty(k, v) { this._props.set(k, String(v)); },
      getPropertyValue(k) { return this._props.get(k) || ''; },
    };
    this.classList = new FakeClassList();
    this.listeners = new Map();
    this._innerHTML = '';
    this.textContent = '';
    this.clientWidth = 640;
    this.clientHeight = 360;
    this.isConnected = true;
    this.complete = false;
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') this.classList = new FakeClassList(v);
      else if (k === 'html') this.innerHTML = v;
      else if (k === 'style' && v && typeof v === 'object') {
        for (const [sk, sv] of Object.entries(v)) this.style.setProperty(sk, sv);
      } else if (k === 'data' && v && typeof v === 'object') {
        Object.assign(this.dataset, v);
      } else if (k.startsWith('data-')) {
        this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
      } else {
        this[k] = v;
      }
    }
    this.append(...children);
  }
  get className() { return this.classList.toString(); }
  set className(v) { this.classList = new FakeClassList(v); }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(v) { this._innerHTML = String(v ?? ''); }
  get firstChild() { return this.children[0] || null; }
  get firstElementChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  get childElementCount() { return this.children.length; }
  get previousSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx > 0 ? this.parentNode.children[idx - 1] : null;
  }
  appendChild(child) {
    if (child == null || typeof child === 'boolean') return child;
    if (typeof child === 'string' || typeof child === 'number') {
      this.textContent += String(child);
      return child;
    }
    if (Array.isArray(child)) {
      for (const item of child) this.appendChild(item);
      return child;
    }
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...items) { for (const item of items) this.appendChild(item); }
  insertBefore(child, ref) {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) child.remove();
    const idx = this.children.indexOf(ref);
    if (idx < 0) return this.appendChild(child);
    child.parentNode = this;
    this.children.splice(idx, 0, child);
    return child;
  }
  replaceChildren(...items) {
    for (const c of this.children) c.parentNode = null;
    this.children.length = 0;
    this.append(...items);
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  setAttribute(k, v) { this[k] = String(v); }
  addEventListener(type, fn) {
    let list = this.listeners.get(type);
    if (!list) { list = []; this.listeners.set(type, list); }
    list.push(fn);
  }
  dispatch(type, event = {}) {
    for (const fn of this.listeners.get(type) || []) fn(event);
  }
  getBoundingClientRect() { return { top: 0, left: 0, width: 100, height: 40, right: 100, bottom: 40 }; }
  querySelector(selector) {
    const parts = selector.trim().split(/\s+/);
    const matchOne = (el, part) => {
      if (part.startsWith('.')) return !!el?.classList?.contains?.(part.slice(1));
      return el.tagName === part.toUpperCase();
    };
    const walk = (node, idx) => {
      for (const ch of node?.children || []) {
        if (matchOne(ch, parts[idx])) {
          if (idx === parts.length - 1) return ch;
          const nested = walk(ch, idx + 1);
          if (nested) return nested;
        }
        const deep = walk(ch, idx);
        if (deep) return deep;
      }
      return null;
    };
    return walk(this, 0);
  }
  querySelectorAll(selector) {
    const out = [];
    const cls = selector.startsWith('.') ? selector.slice(1) : null;
    const walk = (node) => {
      for (const ch of node.children) {
        if (cls && ch.classList.contains(cls)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
}

const fakeH = (tag, attrs, ...children) => new FakeEl(tag, attrs, children);

test('restoreResultShowcase restores ranked modes (zones/tower/rainmaker/clams) and safely skips boss/null match', () => {
  for (const mode of ['zones', 'tower', 'rainmaker', 'clams']) {
    const calls = [];
    const game = {
      match: {
        mode,
        state: 'results',
        result: { winner: 0 },
        actors: [
          { team: 0, weaponId: 'shooter', character: { style: { hair: 1 } }, name: 'Alpha1', slot: 0 },
          { team: 1, weaponId: 'roller', character: { style: { hair: 2 } }, name: 'Bravo1', slot: 1 },
        ],
      },
      showcase: {
        mode: 'loadout',
        showResults(...args) {
          calls.push(args);
          this.mode = 'results';
        },
      },
    };
    restoreResultShowcase(game, { teamColors: ['#ff0088', '#00ccff'] }, 'results');
    assert.equal(calls.length, 1, `expected showResults for ranked mode ${mode}`);
    assert.equal(calls[0][0], 0);
    assert.equal(calls[0][1], true);
    assert.equal(calls[0][2], '#ff0088');
    assert.equal(calls[0][3].length, 1);
    assert.equal(calls[0][3][0].weapon, 'shooter');
  }

  // Boss mode and null/undefined match must safely early-return without throwing or calling showResults.
  for (const match of [null, undefined, { mode: 'boss', state: 'results', result: { winner: 0 }, actors: [] }]) {
    const game = {
      match,
      showcase: {
        mode: 'loadout',
        showResults() { throw new Error('unexpected showResults'); },
      },
    };
    assert.doesNotThrow(() => restoreResultShowcase(game, { teamColors: ['#a', '#b'] }, 'results'));
  }
});

test('augmentContinuationLoadout online return suppresses wipe on touch and is safe when document is undefined', () => {
  const makeRig = ({ touchEl = false } = {}) => {
    const shows = [];
    const result = { online: true, mode: 'turf', win: true };
    const box = new FakeEl('div', { class: 'iw-loadout__look' });
    const scr = { name: 'loadout', el: new FakeEl('div', {}, [box]) };
    const menus = {
      current: 'loadout',
      _scr: scr,
      _results: result,
      _modal: null,
      _resultContinuation: { result, opening: false, committed: false },
      el: new FakeEl('div', { class: touchEl ? 'iw-ui is-touch' : 'iw-ui' }),
      api: { netContinue: () => true },
      _btn: (opts) => ({ opts, disabled: false }),
      show: (name, opts) => shows.push({ name, opts }),
    };
    augmentContinuationLoadout(menus, scr);
    const btn = box.children[0];
    return { btn, shows };
  };

  // document is undefined in Node: must not throw, desktop uses wipe: true, touch element uses wipe: false.
  assert.equal(typeof globalThis.document, 'undefined');
  const desktop = makeRig({ touchEl: false });
  assert.doesNotThrow(() => desktop.btn.opts.accept());
  assert.deepEqual(desktop.shows, [{ name: 'results', opts: { wipe: true } }]);

  const touchViaEl = makeRig({ touchEl: true });
  assert.doesNotThrow(() => touchViaEl.btn.opts.accept());
  assert.deepEqual(touchViaEl.shows, [{ name: 'results', opts: { wipe: false } }]);

  // Also test document.documentElement.classList.contains('iw-touch') in an isolated vm context.
  const source = fs.readFileSync('patches/local-quality/result-continuation.mjs', 'utf8').replaceAll('export ', '');
  const docShows = [];
  const ctx = {
    document: { documentElement: { classList: new FakeClassList('iw-touch') } },
  };
  const mod = vm.runInNewContext(source + ';({ augmentContinuationLoadout })', ctx);
  const result = { online: true, mode: 'turf', win: true };
  const box = new FakeEl('div', { class: 'iw-loadout__look' });
  const scr = { name: 'loadout', el: new FakeEl('div', {}, [box]) };
  const menus = {
    current: 'loadout',
    _scr: scr,
    _results: result,
    _modal: null,
    _resultContinuation: { result, opening: false, committed: false },
    el: new FakeEl('div', { class: 'iw-ui' }),
    api: { netContinue: () => true },
    _btn: (opts) => ({ opts, disabled: false }),
    show: (name, opts) => docShows.push({ name, opts }),
  };
  mod.augmentContinuationLoadout(menus, scr);
  box.children[0].opts.accept();
  assert.equal(docShows.length, 1);
  assert.equal(docShows[0].name, 'results');
  assert.equal(docShows[0].opts.wipe, false);
});

function resultsNavigationFixture({ online = false, waiting = false, host = true, mode = 'turf' } = {}) {
  const methods = [
    sliceMethod(builtMenus, '  _scr_results() {', '\n  _demoResults() {'),
    sliceMethod(builtMenus, '  handleKey(e) {', '\n  _modalBlocksKeys()'),
    sliceMethod(builtMenus, '  nav(dir) {', '\n  toast('),
    sliceMethod(builtMenus, '  _nav(dir) {', '\n  /** Keyboard / pad focus'),
    sliceMethod(builtMenus, '  _back() {', '\n  _titleGo() {'),
  ].join('\n');
  const calls = [];
  const buttons = new Map();
  const ctx = {
    h: fakeH,
    clamp: (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v)),
    colorVars() {},
    toHex: (c) => String(c || '#ffffff'),
    splatSVG: () => '<svg/>',
    fmtInt: (n) => String(Math.round(n || 0)),
    pct: (a, b) => [a, b],
    safeCall: (fn) => fn(),
    restartAnim() {},
    prefersReducedMotion: () => true,
    easeOutCubic: (k) => k,
    GLYPHS: new Proxy({}, { get: () => '<svg/>' }),
    SPLAT_ICON: '<svg/>',
    DEATH_ICON: '<svg/>',
    weaponIcon: () => '<svg/>',
    TEAM_PALETTES: [{ a: '#f08', b: '#0cf', names: ['Alpha', 'Bravo'] }],
    TEAM_NAMES: ['Alpha', 'Bravo'],
    PROGRESSION: { xpForLevel: () => 1000, xpWin: 500, xpLose: 200, xpPerTurfPoint: 0.1, xpPerSplat: 20 },
    G: online ? { net: { isHost: host, state: 'match' } } : {},
    document: { activeElement: null },
    MENU_MODIFIERS: [],
    MENU_BY_CODE: { Enter: 'accept', Escape: 'back' },
    MENU_BY_KEY: {},
    tr: (s) => s,
    tu: (s) => s,
    isRankedMode: () => false,
    playModeName: () => 'TURF WAR',
    computeAwards: () => ({ match: [], byPlayer: [] }),
    computeBossAwards: () => ({ match: [], byPlayer: [] }),
    medalMarkup: () => '<div><div class="iw-medal"></div></div>',
    awardBadge: () => fakeH('span'),
    awardIcon: () => '<svg/>',
    bossEmblem: () => '<svg/>',
    BOSS_GLYPH: '<svg/>',
    BOSS_NAME: 'HULLBREAKER',
    turfExperienceBreakdown: () => [],
    resultKeepButton,
    resultChangeButton,
  };
  const Harness = vm.runInNewContext(`class Harness { ${methods} }; Harness`, ctx);
  const inst = new Harness();
  inst.current = 'results';
  inst._swapToken = 1;
  inst._binds = new Map();
  inst._results = {
    online, mode,
    win: true,
    winner: 0,
    percents: [60, 40],
    players: [{ name: 'You', team: 0, weapon: 'shooter', turf: 900, splats: 3, deaths: 1, isSelf: true }],
  };
  inst.api = {
    prepareMatch: () => calls.push('prepareMatch'),
    rematch: () => calls.push('rematch'),
    netContinue: (choice) => { calls.push(choice); return true; },
    netBackToLobby: () => calls.push('room'),
    quitMatch: () => calls.push('quit'),
  };
  if (waiting) inst._onlineResultWaiting = inst._results;
  inst._weapons = () => ({ shooter: { id: 'shooter', name: 'Shooter' } });
  inst._panel = (cls, ...kids) => fakeH('div', { class: cls }, ...kids);
  inst._prompts = () => fakeH('div', { class: 'iw-prompts' });
  inst._btn = (opts) => {
    const b = fakeH('button', { 'data-id': opts.id }, fakeH('span', { class: 'iw-btn__text' }, fakeH('span', { class: 'iw-btn__label' }, opts.label)));
    buttons.set(opts.id, opts);
    inst._binds.set(b, opts);
    return b;
  };
  inst._sfx = inst.setInputMode = inst._press = () => {};
  inst._modalBlocksKeys = () => !!inst._modal;
  inst._openModal = (options) => { inst._modal = options; };
  inst._closeModal = () => { inst._modal = null; };
  inst._scr = inst._scr_results();
  inst._focus = inst._scr.initial;
  const key = (name) => inst.handleKey({ key: name, code: name, preventDefault() {} });
  return { inst, calls, buttons, key };
}

test('standard REMATCH button invokes api.prepareMatch() before api.rematch()', () => {
  const { inst, calls, buttons, key } = resultsNavigationFixture();
  assert.equal(inst._focus.dataset.id, 'rematch');
  key('Enter');
  assert.deepEqual(calls, [], 'first press only reveals the score');
  assert(buttons.has('rematch'), 'standard rematch button should be created');
  buttons.get('rematch').accept();
  assert.deepEqual(calls, ['prepareMatch', 'rematch']);
});

test('online Turf results: primary initial focus, safe score reveal and modal back for keyboard and pad', () => {
  for (const [host, withKeyboard] of [[true, true], [false, false]]) {
    const { inst, calls, buttons, key } = resultsNavigationFixture({ online: true, host });
    const accept = withKeyboard ? () => key('Enter') : () => inst.nav('accept');
    const back = withKeyboard ? () => key('Escape') : () => inst.nav('back');
    assert.equal(inst._focus.dataset.id, 'keep-going');
    assert(inst._scr.el.querySelector('.iw-res__btns').children.includes(inst._focus));
    accept();
    assert.deepEqual(calls, [], 'reveal before continuing');
    assert(inst._scr.el.classList.contains('is-done'));
    accept();
    assert.deepEqual(calls, ['keep']);
    assert.equal(inst._focus.disabled, true);

    buttons.get('leave').accept();
    assert.equal(inst._modal.title, 'LEAVE ROOM?');
    back();
    assert.equal(inst._modal, null);
    assert.deepEqual(calls, ['keep'], 'back does not leave the room');
  }
});

test('an active results confirmation handles back before score reveal, and a disabled Keep is not initially focused', () => {
  const { inst, calls, buttons, key } = resultsNavigationFixture({ online: true, waiting: true });
  assert.equal(inst._focus.dataset.id, 'change-gear-continue');
  buttons.get('leave').accept(); // pointer activation before the animation completes
  assert.equal(inst._modal.title, 'LEAVE ROOM?');
  key('Escape');
  assert.equal(inst._modal, null);
  assert(!inst._scr.el.classList.contains('is-done'));
  assert.deepEqual(calls, []);
});

test('non-Turf online results keep the host room action and the guest exit action', () => {
  assert.equal(resultsNavigationFixture({ online: true, mode: 'zones' }).inst._focus.dataset.id, 'toroom');
  assert.equal(resultsNavigationFixture({ online: true, mode: 'zones', host: false }).inst._focus.dataset.id, 'leave');
});

test('name fields preserve composition events and still save, navigate or cancel ordinary keys', () => {
  const nameRow = sliceMethod(builtMenus, '  _nameRow() {', '\n  _scr_locker() {');
  const forwarding = sliceMethod(builtMenus, '  handleKey(e) {', '\n  _modalBlocksKeys()');
  const document = { activeElement: null };
  const Harness = vm.runInNewContext(`class Harness { ${nameRow}${forwarding} }; Harness`, {
    h: fakeH, document, GLYPHS: {}, safeCall: (fn) => fn(), restartAnim() {}, tu: (s) => s,
  });
  const fixture = (screen = 'locker') => {
    const inst = new Harness();
    const saved = [], directions = [];
    let blurs = 0;
    inst.api = { setProfileName: (name) => saved.push(name) };
    inst.current = screen;
    inst.el = { contains: (el) => el === document.activeElement };
    inst._profile = () => ({ name: 'Player' });
    inst._bind = inst._sfx = inst.setInputMode = () => {};
    inst._nav = (d) => { directions.push(d); return true; };
    const input = inst._nameRow()._input;
    document.activeElement = input;
    input.value = 'あま';
    input.blur = () => { blurs++; document.activeElement = null; input.dispatch('blur'); };
    return { inst, input, saved, directions, blurs: () => blurs };
  };
  const key = (name, props) => ({
    key: name, ...props,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
  });

  for (const [name, props] of [
    ['Enter', { isComposing: true }], ['ArrowDown', { isComposing: true }],
    ['Escape', { isComposing: true }], ['Enter', { isComposing: false, keyCode: 229 }],
    ['Process', { isComposing: false }], ['Tab', { shiftKey: true, isComposing: true }],
  ]) {
    for (const forwarded of [false, true]) {
      const f = fixture();
      const e = key(name, props);
      if (forwarded) assert.equal(f.inst.handleKey(e), true);
      else { f.input.dispatch('keydown', e); assert.equal(e.stopped, true); }
      assert.notEqual(e.defaultPrevented, true);
      assert.equal(f.blurs(), 0);
      assert.deepEqual(f.saved, []);
      assert.deepEqual(f.directions, []);
      f.input.value = '海女';
      f.input.dispatch('keydown', key('Enter'));
      assert.deepEqual(f.saved, ['海女']);
      assert.equal(f.blurs(), 1);
    }
  }
  {
    const f = fixture();
    const escaped = key('Escape');
    f.input.dispatch('keydown', escaped);
    assert.equal(escaped.defaultPrevented, true);
    assert.equal(f.input.value, 'Player');
    assert.deepEqual(f.saved, []);
  }
  {
    const f = fixture();
    f.input.dispatch('keydown', key('ArrowDown'));
    assert.deepEqual(f.directions, ['down']);
    assert.deepEqual(f.saved, ['あま']);
  }
  for (const screen of ['locker', 'online']) for (const forwarded of [false, true]) {
    for (const [name, shiftKey, direction] of [
      ['Tab', true, 'up'], ['Tab', false, 'down'],
      ['ArrowUp', false, 'up'], ['ArrowDown', false, 'down'],
    ]) {
      const f = fixture(screen);
      const e = key(name, { shiftKey });
      if (forwarded) assert.equal(f.inst.handleKey(e), true);
      else { f.input.dispatch('keydown', e); assert.equal(e.stopped, true); }
      assert.equal(e.defaultPrevented, true);
      assert.equal(f.blurs(), 1);
      assert.deepEqual(f.saved, ['あま']);
      assert.deepEqual(f.directions, [direction], screen + ': ' + (shiftKey ? 'Shift+' : '') + name);
    }
  }
});

test('_scr_setup showArt/setBg and _scr_mode setBg cancel superseded transitions and bound DOM layers and tweens', () => {
  const setupMethod = sliceMethod(builtMenus, '  _scr_setup() {', '\n  _startMatch() {');
  const modeMethod = sliceMethod(builtMenus, '  _scr_mode() {', '\n  // ================================================================ SCREEN: setup');

  const rafQueue = [];
  const timers = new Map();
  let nextTimerId = 1;
  const pendingDecodes = [];

  const makeCtx = () => ({
    h: (tag, attrs, ...children) => {
      const el = fakeH(tag, attrs, ...children);
      if (tag === 'img') {
        el.complete = false;
        el.decode = () => new Promise((res) => pendingDecodes.push(res));
      }
      return el;
    },
    clamp: (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v)),
    splatSVG: () => '<svg/>',
    safeCall: (fn, ...args) => fn(...args),
    restartAnim() {},
    prefersReducedMotion: () => false,
    easeOutCubic: (k) => k,
    easeInOutCubic: (k) => k,
    esc: (s) => String(s ?? ''),
    fitText() {},
    GLYPHS: new Proxy({}, { get: () => '<svg/>' }),
    SQUID: '<svg/>',
    padGlyph: () => '<svg/>',
    mapThumb: () => '<svg/>',
    weaponIcon: () => '<svg/>',
    MATCH: { durations: [90, 180], defaultDuration: 180 },
    DIFF_INFO: { normal: { pips: 2, text: 'Normal' } },
    BOSS_DIFF_INFO: { normal: 'Normal' },
    BOSS_DURATIONS: [180, 240, 300],
    PLAY_MODE_IDS: ['turf', 'zones', 'tower', 'rainmaker', 'clams', 'boss'],
    isRankedMode: () => false,
    playModeName: (m) => String(m || 'turf').toUpperCase(),
    TIME_INFO: { day: { label: 'DAY', text: 'Day' }, dusk: { label: 'DUSK', text: 'Dusk' } },
    stagePhotoFallback,
    swimmerArt,
    stageArt: (id, time, sm) => `stages/${id}-${time}${sm ? '-sm' : ''}.webp`,
    durLabel: (s) => `${s}s`,
    t: (s) => s,
    tr: (s) => s,
    tu: (s) => s,
    bossSilhouette: () => '<svg/>',
    bossEmblem: () => '<svg/>',
    BOSS_GLYPH: '<svg/>',
    BOSS_NAME: 'HULLBREAKER',
    nativeStageEnabled: false,
    nativeStageRuleStatus: () => null,
    UNAVAILABLE_NATIVE_STAGES: [],
    sweepEdge: () => [0, 1],
    createSweepClip: () => () => 'polygon(0 0)',
    createSplatClip: () => () => 'polygon(0 0)',
    splatCover: () => 500,
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
    setTimeout: (cb, ms) => { const id = nextTimerId++; timers.set(id, { cb, ms }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    innerWidth: 1280,
  });

  const SetupClass = vm.runInNewContext(`class Setup { ${setupMethod} }; Setup`, makeCtx());
  const maps = Array.from({ length: 6 }, (_, i) => ({ id: `map_${i}`, name: `Stage ${i}`, blurb: `Blurb ${i}` }));
  const bound = new Map();
  const setupMenus = new SetupClass();
  Object.assign(setupMenus, {
    api: {},
    _setup: { mode: 'turf', mapId: 'map_0', times: {} },
    _settings: () => ({ difficulty: 'normal', matchLength: 180, timeOfDay: 'day', stageTimes: {} }),
    _maps: () => maps,
    _diffs: () => ({ normal: { id: 'normal', name: 'Normal' } }),
    _stageTime: (id) => setupMenus._setup.times[id] || 'day',
    _preloadStages() {},
    _weapons: () => ({ shooter: { id: 'shooter', name: 'Shooter' } }),
    _loadout: () => ({ weapon: 'shooter' }),
    _profile: () => ({ name: 'Player' }),
    _portraitInto() {},
    _setSetting() {},
    _sfx() {},
    _fx() {},
    _burstAt() {},
    _moveFocus() {},
    _setFocus() {},
    _graphNav: () => false,
    _hint: () => fakeH('span', {}, fakeH('span', { class: 'iw-padg' })),
    _header: () => fakeH('header'),
    _panel: (cls, ...kids) => fakeH('div', { class: cls }, ...kids),
    _prompts: () => fakeH('div', { class: 'iw-prompts' }, fakeH('span'), fakeH('span', {}, fakeH('span', { class: 'iw-padg' }))),
    _seg: () => ({ el: fakeH('span'), adjust() {}, cycle() {} }),
    _btn: (opts) => fakeH('button', {}, fakeH('span', { class: 'iw-btn__text' }, fakeH('span', { class: 'iw-btn__label' }, opts.label))),
    _bind: (el, opts) => { bound.set(opts.id, { el, opts }); return el; },
  });

  const scr = setupMenus._scr_setup();
  const artEl = scr.el.querySelector('.iw-ss__art');
  const bgEl = scr.el.querySelector('.iw-ss__bg');

  // Rapidly switch across 5 stages before any image finishes decoding or timers fire.
  for (let i = 1; i < maps.length; i++) {
    bound.get(`map_map_${i}` || `map-${maps[i].id}`)?.opts.accept('mouse');
    bound.get(`map-${maps[i].id}`).opts.accept('mouse');
  }

  // DOM layers in art and bg stay strictly bounded despite rapid mashing.
  assert(artEl.children.length <= 4, `expected <= 4 art layers, got ${artEl.children.length}`);
  assert(bgEl.children.length <= 2, `expected <= 2 bg images, got ${bgEl.children.length}`);

  // Resolve ALL pending image decodes (including stale ones from earlier stages).
  // Only the latest generation's decode should enqueue tweens (3 for 'stage').
  const allDecodes = pendingDecodes.splice(0);
  assert(allDecodes.length >= 5, 'expected multiple decode promises from rapid switching');
  for (const resolve of allDecodes) resolve();
  return Promise.resolve().then(() => Promise.resolve()).then(() => {
    // Tick once to drive active tweens, then check that stale decodes did not multiply tweens.
    let clipWrites = 0;
    const origLayers = [...artEl.children];
    for (const node of origLayers) {
      let cp = node.style.clipPath;
      Object.defineProperty(node.style, 'clipPath', {
        get: () => cp,
        set: (v) => { cp = v; clipWrites++; },
      });
    }
    scr.tick(0.2);
    // At most 3 active tweens (ink2, ink, L) write clipPath on a single tick.
    assert(clipWrites <= 3, `expected <= 3 active tweens writing clipPath, got ${clipWrites}`);

    // Flush rAFs: stale rAF callbacks remove stale bg images instead of piling them up.
    while (rafQueue.length) rafQueue.shift()();
    assert(bgEl.children.length <= 2, `expected <= 2 bg images after rAF flush, got ${bgEl.children.length}`);

    // Destroy clears pending work cleanly.
    scr.destroy();

    // Also verify _scr_mode setBg rapid focus switching keeps bg children <= 2.
    const ModeClass = vm.runInNewContext(`class Mode { ${modeMethod} }; Mode`, makeCtx());
    const modeMenus = new ModeClass();
    Object.assign(modeMenus, {
      _swapToken: 1,
      current: 'mode',
      _setup: { times: {} },
      _settings: () => ({ lastMode: 'turf', matchLength: 180, bossLength: 240 }),
      _setSetting() {},
      _sfx() {},
      _fx() {},
      _burstAt() {},
      _bind: (el) => el,
      _header: () => fakeH('header'),
      _prompts: () => fakeH('div'),
      _graphNav: () => false,
    });
    const modeScr = modeMenus._scr_mode();
    const modeBg = modeScr.el.querySelector('.iw-ss__bg');
    for (const id of ['zones', 'tower', 'rainmaker', 'clams', 'boss', 'turf']) {
      modeScr.onFocus({ _mode: id });
    }
    assert(modeBg.children.length <= 2, `expected <= 2 mode bg images, got ${modeBg.children.length}`);
    while (rafQueue.length) rafQueue.shift()();
    assert(modeBg.children.length <= 2, `expected <= 2 mode bg images after rAF, got ${modeBg.children.length}`);
    modeScr.destroy();
  });
});

test('_scr_lobby openLoadout lazily hydrates offscreen weapon SVGs and disconnects observer on modal close and destroy', () => {
  const lobbyMethod = sliceMethod(builtMenus, '  _scr_lobby(opts = {}) {', '\n  // ================================================================ SCREEN: pause');
  const closeModalMethod = sliceMethod(builtMenus, '  _closeModal(silent) {', '\n  // ================================================================ building blocks');

  const observers = [];
  class MockIntersectionObserver {
    constructor(cb, opts) {
      this.cb = cb;
      this.opts = opts;
      this.observed = new Set();
      this.disconnected = 0;
      observers.push(this);
    }
    observe(target) { this.observed.add(target); }
    unobserve(target) { this.observed.delete(target); }
    disconnect() { this.disconnected++; this.observed.clear(); }
    trigger(target, isIntersecting = true) {
      this.cb([{ target, isIntersecting }]);
    }
  }

  let iconRenderCount = 0;
  const weaponOrder = Array.from({ length: 30 }, (_, i) => `w_${i}`);
  const weapons = Object.fromEntries(weaponOrder.map((id, i) => [id, {
    id,
    name: `Weapon ${i}`,
    kind: 'shooter',
    class: 'Shooter',
    blurb: `Blurb ${i}`,
    sub: 'bomb',
    special: 'sp0',
    stats: { range: 0.5, damage: 0.5, rate: 0.5, mobility: 0.5, paint: 0.5 },
  }]));

  const ctx = {
    h: fakeH,
    clamp: (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v)),
    colorVars() {},
    splatSVG: () => '<svg class="splat"/>',
    safeCall: (fn) => fn(),
    restartAnim() {},
    prefersReducedMotion: () => true,
    esc: (s) => String(s ?? ''),
    GLYPHS: new Proxy({}, { get: () => '<svg/>' }),
    SQUID: '<svg/>',
    WEAPON_ICONS: { shooter: '<svg/>' },
    SUB_ICONS: { bomb: '<svg/>' },
    SUB: { bomb: { id: 'bomb', name: 'Splat Bomb' } },
    SPECIALS: { sp0: { id: 'sp0', name: 'Inkstorm' } },
    STAT_LABELS: [['range', 'Range'], ['damage', 'Damage']],
    STAT_ICONS: { range: '<svg/>', damage: '<svg/>' },
    zevantGauges: () => [{ key: 'range', label: 'Range', value: 0.5 }, { key: 'power', label: 'Damage', value: 0.5 }, { key: 'blaze', label: 'Fire rate', value: 0.5 }],
    KIND_LABEL: { shooter: 'Shooter' },
    weaponIcon: (id) => { iconRenderCount++; return `<svg data-w="${id}"/>`; },
    specialIcon: () => '<svg/>',
    keycap: (k) => `<kbd>${k}</kbd>`,
    padGlyph: () => '<svg/>',
    mapThumb: () => '<svg/>',
    inkBand: () => '<svg/>',
    dripsSVG: () => '<svg/>',
    bossEmblem: () => '<svg/>',
    BOSS_GLYPH: '<svg/>',
    BOSS_NAME: 'HULLBREAKER',
    tagArt: () => '<svg/>',
    tagTitle: () => 'Fresh Squidkid',
    fnv: () => 1,
    TEAM_LABEL: ['ALPHA', 'BRAVO'],
    TEAM_PALETTES: [{ a: '#f08', b: '#0cf', names: ['Alpha', 'Bravo'] }],
    MATCH: { durations: [90, 180], defaultDuration: 180 },
    DIFF_INFO: { normal: { pips: 2, text: 'Normal' } },
    BOSS_DURATIONS: [180, 240, 300],
    PLAY_MODE_IDS: ['turf', 'zones', 'tower', 'rainmaker', 'clams', 'boss'],
    isRankedMode: () => false,
    playModeName: () => 'TURF WAR',
    mapNoBots: () => false,
    mapBossOk: () => true,
    bossFallbackMap: (id) => id,
    noBotsStartBlock: () => null,
    stagePhotoFallback,
    swimmerArt,
    stageArt: () => 'stage.webp',
    durLabel: (s) => `${s}s`,
    tr: (s) => s,
    tu: (s) => s,
    G: {},
    EMOTES: [],
    DEPOT_MAP: 'inkbox_depot',
    SMALL_TEAM_MODES: {},
    LOBBY_MODE_IDS: ['turf', 'zones', 'tower', 'rainmaker', 'clams', 'boss'],
    isSmallTeamMode: () => false,
    smallTeamSize: () => 4,
    getPlatformLifecycle: () => ({ active: true, epoch: 0 }),
    IntersectionObserver: MockIntersectionObserver,
    setTimeout: (cb) => 0,
    clearTimeout() {},
  };

  const LobbyClass = vm.runInNewContext(`class Lobby { ${closeModalMethod}\n${lobbyMethod} }; Lobby`, ctx);
  const bindings = new Map();
  const lobbyMenus = new LobbyClass();
  Object.assign(lobbyMenus, {
    api: { subs: ctx.SUB },
    el: fakeH('div', { class: 'iw-ui' }),
    cursorEl: fakeH('div', { class: 'iw-cursor' }),
    _binds: new WeakMap(),
    _modal: null,
    _modalPrev: null,
    _focus: null,
    _sc: () => null,
    _net: () => ({
      code: 'ABCDE',
      isHost: true,
      lobby: { map: 'm0', time: 'day', duration: 180, bots: true, difficulty: 'normal', mode: 'turf', players: [{ id: 'p1', name: 'You', you: true, host: true, weapon: 'w_0', team: 0 }], maxPlayers: 8 },
      canStart: () => true,
      on: () => () => {},
      setMe() {},
      setSettings() {},
    }),
    _maps: () => [{ id: 'm0', name: 'Stage 0' }],
    _diffs: () => ({ normal: { id: 'normal', name: 'Normal' } }),
    _weapons: () => weapons,
    _weaponOrder: () => weaponOrder,
    _loadout: () => ({ weapon: 'w_0' }),
    _specials: () => ctx.SPECIALS,
    _sub: () => ctx.SUB.bomb,
    _teamColors: () => ['#f08', '#0cf'],
    _settings: () => ({ stageTimes: {} }),
    _setSetting() {},
    _portraitInto() {},
    _syncMe() {},
    _sfx() {},
    _fx() {},
    _burstAt() {},
    _press() {},
    _setFocus(el) { this._focus = el; },
    _hint: () => fakeH('span', {}, fakeH('span', { class: 'iw-kbm' }), fakeH('span', { class: 'iw-padg' })),
    _prompts: () => fakeH('div', { class: 'iw-prompts' }, ...Array.from({ length: 5 }, () => fakeH('span', {}, fakeH('span', { class: 'iw-kbm' }), fakeH('span', { class: 'iw-padg' })))),
    _seg: () => ({ el: fakeH('span'), adjust() {}, cycle() {}, refresh() {} }),
    _toggle: () => ({ el: fakeH('span'), adjust() {}, accept() {}, refresh() {} }),
    _btn: (opts) => fakeH('button', {}, fakeH('span', { class: 'iw-btn__text' }, fakeH('span', { class: 'iw-btn__label' }, opts.label)), fakeH('span', { class: 'iw-btn__key' })),
    _bind: (el, opts) => { bindings.set(opts.id, { el, opts }); lobbyMenus._binds.set(el, opts); return el; },
  });

  const scr = lobbyMenus._scr_lobby();
  const beforeOpenIcons = iconRenderCount;

  // Open the weapon drawer in the lobby.
  bindings.get('weapon').opts.accept();
  assert(lobbyMenus._modal && lobbyMenus._modal.classList.contains('iw-ldr'), 'lobby weapon drawer should open');
  assert.equal(observers.length, 1, 'IntersectionObserver should be created for > 20 weapons');

  const obs1 = observers[0];
  const gridEl = lobbyMenus._modal.querySelector('.iw-ldr__grid');
  assert.equal(obs1.opts.root, gridEl, 'observer root must be the modal scrolling grid');
  assert.equal(obs1.observed.size, 10, 'weapons at index >= 20 should be deferred and observed');
  assert.equal(iconRenderCount - beforeOpenIcons, 20, 'only the first 20 weapon SVGs should render eagerly');

  // Cards >= 20 start empty and hydrate when intersecting.
  const deferredCard = gridEl.children[25];
  assert.equal(deferredCard.dataset.artDeferred, '1');
  assert.equal(deferredCard.querySelector('.iw-wcard__icon').innerHTML, '');
  obs1.trigger(deferredCard, true);
  assert.equal(deferredCard.dataset.artDeferred, undefined);
  assert.equal(deferredCard.querySelector('.iw-wcard__icon').innerHTML, '<svg data-w="w_25"/>');
  assert(!obs1.observed.has(deferredCard), 'hydrated card should be unobserved');

  // Closing via _closeModal disconnects the observer.
  lobbyMenus._closeModal();
  assert.equal(obs1.disconnected, 1, 'closing modal must disconnect observer');
  assert.equal(lobbyMenus._modal, null);

  // Reopen and close via the close button's onclick.
  bindings.get('weapon').opts.accept();
  assert.equal(observers.length, 2);
  const obs2 = observers[1];
  const closeBtn = lobbyMenus._modal.querySelector('.iw-touch-close');
  assert(closeBtn && typeof closeBtn.onclick === 'function');
  closeBtn.onclick();
  assert.equal(obs2.disconnected, 1, 'close button must disconnect observer once');

  // Reopen and destroy the lobby screen without closing the modal first.
  bindings.get('weapon').opts.accept();
  assert.equal(observers.length, 3);
  const obs3 = observers[2];
  scr.destroy();
  assert.equal(obs3.disconnected, 1, 'screen destroy must disconnect active lobby drawer observer');
});

test('_scr_mode and _scr_setup setBg rapid same-frame switching preserve visible is-on background without blank flash', () => {
  const rafQueue = [];
  const timers = new Map();
  let nextTimerId = 1;
  const makeCtx = () => ({
    h: fakeH,
    clamp: (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v)),
    splatSVG: () => '<svg/>',
    safeCall: (fn, ...args) => fn(...args),
    restartAnim() {},
    prefersReducedMotion: () => false,
    easeOutCubic: (k) => k,
    easeInOutCubic: (k) => k,
    esc: (s) => String(s ?? ''),
    fitText() {},
    GLYPHS: new Proxy({}, { get: () => '<svg/>' }),
    SQUID: '<svg/>',
    padGlyph: () => '<svg/>',
    mapThumb: () => '<svg/>',
    weaponIcon: () => '<svg/>',
    MATCH: { durations: [90, 180], defaultDuration: 180 },
    DIFF_INFO: { normal: { pips: 2, text: 'Normal' } },
    BOSS_DIFF_INFO: { normal: 'Normal' },
    BOSS_DURATIONS: [180, 240, 300],
    PLAY_MODE_IDS: ['turf', 'zones', 'tower', 'rainmaker', 'clams', 'boss'],
    isRankedMode: () => false,
    playModeName: (m) => String(m || 'turf').toUpperCase(),
    TIME_INFO: { day: { label: 'DAY', text: 'Day' }, dusk: { label: 'DUSK', text: 'Dusk' } },
    stagePhotoFallback,
    swimmerArt,
    stageArt: (id, time, sm) => `stages/${id}-${time}${sm ? '-sm' : ''}.webp`,
    durLabel: (s) => `${s}s`,
    t: (s) => s,
    tr: (s) => s,
    tu: (s) => s,
    bossSilhouette: () => '<svg/>',
    bossEmblem: () => '<svg/>',
    BOSS_GLYPH: '<svg/>',
    BOSS_NAME: 'HULLBREAKER',
    nativeStageEnabled: false,
    nativeStageRuleStatus: () => null,
    UNAVAILABLE_NATIVE_STAGES: [],
    sweepEdge: () => [0, 1],
    createSweepClip: () => () => 'polygon(0 0)',
    createSplatClip: () => () => 'polygon(0 0)',
    splatCover: () => 500,
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
    setTimeout: (cb, ms) => { const id = nextTimerId++; timers.set(id, { cb, ms }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    innerWidth: 1280,
  });

  // 1. _scr_mode setBg
  const modeMethod = sliceMethod(builtMenus, '  _scr_mode() {', '\n  // ================================================================ SCREEN: setup');
  const ModeCls = vm.runInNewContext(`class ModeScr { ${modeMethod} }; ModeScr`, makeCtx());
  const modeInst = new ModeCls();
  Object.assign(modeInst, {
    _swapToken: 1,
    current: 'mode',
    _setup: { mode: 'turf', times: {} },
    _settings: () => ({ lastMode: 'turf', matchLength: 180, bossLength: 240 }),
    _setSetting() {},
    _sfx() {},
    _fx() {},
    _burstAt() {},
    _bind: (el) => el,
    _header: () => fakeH('header'),
    _prompts: () => fakeH('div'),
    _graphNav: () => false,
  });
  modeInst.el = fakeH('div', { class: 'is-touch' });
  const compact = modeInst._scr_mode();
  const previews = compact.el.querySelectorAll('.iw-mode__img');
  assert.equal(previews.length, 6);
  for (const img of previews) assert.match(img.src, /-sm\.webp$/);
  compact.onFocus({ _mode: 'tower' });
  assert.equal(compact.el.querySelector('.iw-ss__bg').children.length, 0);
  compact.destroy();
  modeInst.el.classList.remove('is-touch');
  const scr = modeInst._scr_mode();
  for (const img of scr.el.querySelectorAll('.iw-mode__img')) assert.doesNotMatch(img.src, /-sm\.webp$/);
  const bg = scr.el.querySelector('.iw-ss__bg');
  assert(bg, 'mode screen background container exists');

  while (rafQueue.length) rafQueue.shift()();
  assert.equal(bg.children.length, 1);
  const bgA = bg.children[0];
  assert.equal(bgA.classList.contains('is-on'), true, 'initial background A should be visible (is-on)');

  scr.onFocus({ _mode: 'zones' });
  assert.equal(bg.children.length, 2, 'B added while A stays visible');
  const bgB = bg.children[1];
  assert.equal(bgB.classList.contains('is-on'), false);

  scr.onFocus({ _mode: 'tower' });
  assert.equal(bg.children.length, 2, 'only visible A and new C should remain');
  assert.equal(bg.children[0], bgA, 'visible background A must be preserved until C fades in');
  assert.equal(bgB.parentNode, null, 'unshown intermediate B must be removed immediately');
  const bgC = bg.children[1];

  while (rafQueue.length) rafQueue.shift()();
  assert.equal(bgA.parentNode, bg, 'A remains until 900ms crossfade cleanup timer');
  assert.equal(bgC.classList.contains('is-on'), true, 'C fades in cleanly');

  for (const [, t] of [...timers]) t.cb();
  timers.clear();
  assert.equal(bg.children.length, 1);
  assert.equal(bg.children[0], bgC);
  scr.destroy();

  // 2. _scr_setup setBg
  const setupMethod = sliceMethod(builtMenus, '  _scr_setup() {', '\n  _startMatch() {');
  const SetupCls = vm.runInNewContext(`class SetupScr { ${setupMethod} }; SetupScr`, makeCtx());
  const maps = [
    { id: 'map_0', name: 'Stage 0', blurb: 'B0' },
    { id: 'map_1', name: 'Stage 1', blurb: 'B1' },
    { id: 'map_2', name: 'Stage 2', blurb: 'B2' },
  ];
  const bound = new Map();
  const setupInst = new SetupCls();
  Object.assign(setupInst, {
    api: {},
    _setup: { mode: 'turf', mapId: 'map_0', times: {} },
    _settings: () => ({ difficulty: 'normal', matchLength: 180, timeOfDay: 'day', stageTimes: {} }),
    _maps: () => maps,
    _diffs: () => ({ normal: { id: 'normal', name: 'Normal' } }),
    _stageTime: (id) => setupInst._setup.times[id] || 'day',
    _preloadStages() {},
    _weapons: () => ({ shooter: { id: 'shooter', name: 'Shooter' } }),
    _loadout: () => ({ weapon: 'shooter' }),
    _profile: () => ({ name: 'Player' }),
    _portraitInto() {},
    _setSetting() {},
    _sfx() {},
    _fx() {},
    _burstAt() {},
    _moveFocus() {},
    _setFocus() {},
    _graphNav: () => false,
    _hint: () => fakeH('span', {}, fakeH('span', { class: 'iw-padg' })),
    _header: () => fakeH('header'),
    _panel: (cls, ...kids) => fakeH('div', { class: cls }, ...kids),
    _prompts: () => fakeH('div', { class: 'iw-prompts' }, fakeH('span'), fakeH('span', {}, fakeH('span', { class: 'iw-padg' }))),
    _seg: () => ({ el: fakeH('span'), adjust() {}, cycle() {} }),
    _btn: (opts) => fakeH('button', {}, fakeH('span', { class: 'iw-btn__text' }, fakeH('span', { class: 'iw-btn__label' }, opts.label))),
    _bind: (el, opts) => { bound.set(opts.id, { el, opts }); return el; },
  });
  const setupScr = setupInst._scr_setup();
  const setupBg = setupScr.el.querySelector('.iw-ss__bg');
  assert(setupBg, 'setup screen background container exists');

  while (rafQueue.length) rafQueue.shift()();
  assert.equal(setupBg.children.length, 1);
  const sBgA = setupBg.children[0];
  assert.equal(sBgA.classList.contains('is-on'), true);

  bound.get('map-map_1').opts.accept('mouse');
  const sBgB = setupBg.children[1];
  assert.equal(sBgB.classList.contains('is-on'), false);

  bound.get('map-map_2').opts.accept('mouse');
  assert.equal(setupBg.children.length, 2);
  assert.equal(setupBg.children[0], sBgA, 'setup visible background A must be preserved until C fades in');
  assert.equal(sBgB.parentNode, null, 'setup unshown intermediate B must be removed immediately');
  const sBgC = setupBg.children[1];
  assert(sBgC.src.includes('map_2'));

  while (rafQueue.length) rafQueue.shift()();
  assert.equal(sBgC.classList.contains('is-on'), true);
  setupScr.destroy();
});
