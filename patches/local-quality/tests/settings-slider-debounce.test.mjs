import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { applyAimSettingsChange, createDefaultAimProfiles } from '../aim-profile.mjs';

const raw = fs.readFileSync(new URL('../../../inkwave-public/src/ui/menus.js', import.meta.url), 'utf8');
const built = adaptBuildSource('src/ui/menus.js', raw);

function createClock() {
  let now = 1000;
  let nextId = 1;
  const timers = new Map();
  const setTimeoutFn = (fn, ms = 0) => {
    const id = nextId++;
    timers.set(id, { fn, at: now + Math.max(0, ms) });
    return id;
  };
  const clearTimeoutFn = (id) => {
    timers.delete(id);
  };
  const advance = (ms) => {
    const target = now + ms;
    while (true) {
      let earliestId = null;
      let earliestAt = Infinity;
      for (const [id, entry] of timers) {
        if (entry.at <= target && entry.at < earliestAt) {
          earliestAt = entry.at;
          earliestId = id;
        }
      }
      if (earliestId === null) break;
      const entry = timers.get(earliestId);
      timers.delete(earliestId);
      now = entry.at;
      entry.fn();
    }
    now = target;
  };
  return {
    now: () => now,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    advance,
    pendingCount: () => timers.size,
  };
}

class MockElement extends EventTarget {
  constructor(tag = 'div', props = {}) {
    super();
    this.tagName = tag.toUpperCase();
    this.props = props || {};
    this.children = [];
    this.dataset = {};
    this.attributes = new Map();
    this.textContent = '';
    this.innerHTML = '';
    this.scrollTop = 0;
    this.scrollHeight = 100;
    this.clientHeight = 100;
    this.isConnected = true;
    this._offsetWidthReads = 0;
    this._styleProps = new Map();
    this.style = {
      setProperty: (k, v) => this._styleProps.set(k, v),
      getPropertyValue: (k) => this._styleProps.get(k) || '',
    };
    const classes = new Set(String(this.props.class || '').split(/\s+/).filter(Boolean));
    this.classList = {
      add: (...xs) => xs.forEach((x) => classes.add(x)),
      remove: (...xs) => xs.forEach((x) => classes.delete(x)),
      contains: (x) => classes.has(x),
      toggle: (x, force) => {
        const next = force === undefined ? !classes.has(x) : !!force;
        if (next) classes.add(x); else classes.delete(x);
        return next;
      },
    };
  }
  setAttribute(k, v) { this.attributes.set(k, String(v)); }
  getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
  removeAttribute(k) { this.attributes.delete(k); }
  get offsetWidth() {
    this._offsetWidthReads++;
    return 100;
  }
  get offsetLeft() { return 0; }
  get childElementCount() { return this.children.length; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  append(...nodes) { for (const n of nodes) if (n && typeof n === 'object') this.children.push(n); }
  appendChild(node) { if (node && typeof node === 'object') this.children.push(node); return node; }
  remove() { this.isConnected = false; }
  contains(node) { return node === this || this.children.some((c) => c === node || c.contains?.(node)); }
  getBoundingClientRect() { return { left: 0, width: 100 }; }
  setPointerCapture(id) { this.captured = id; }
  hasPointerCapture(id) { return this.captured === id; }
  releasePointerCapture() { this.captured = null; }
  querySelector(sel) {
    const cls = sel.startsWith('.') ? sel.slice(1) : null;
    for (const c of this.children) {
      if (cls && c.classList?.contains(cls)) return c;
      if (sel === '[data-nav]' && c.dataset?.nav) return c;
      const hit = c.querySelector?.(sel);
      if (hit) return hit;
    }
    return null;
  }
  querySelectorAll() { return []; }
}

function createSliderFixture() {
  const a = built.indexOf('  _slider(row, value) {');
  const b = built.indexOf('\n  _toggle(', a);
  const clock = createClock();
  const win = new EventTarget();
  const writes = [];
  const h = (tag, props, ...children) => {
    const el = new MockElement(tag, props);
    el.children = children.filter((c) => c && typeof c === 'object');
    return el;
  };
  const Menu = vm.runInNewContext(`class Menu {${built.slice(a, b)}}; Menu`, {
    h,
    window: win,
    clamp: (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v)),
    DEFAULT_SETTINGS: {},
    prefersReducedMotion: () => true,
    restartAnim() {},
    performance: { now: clock.now },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  });
  const m = new Menu();
  m._sfx = () => {};
  m._setFocus = () => {};
  m._setSetting = (key, val) => writes.push({ key, val, t: clock.now() });
  const control = m._slider({ key: 'master', min: 0, max: 100, step: 1, fmt: (v) => `${v}%` }, 0);
  const track = control.el.children[0];
  const valEl = control.el.children[1];
  const pointer = (type, pointerId, clientX, button = 0) => {
    const e = new Event(type, { cancelable: true });
    Object.assign(e, { pointerId, clientX, button });
    track.dispatchEvent(e);
  };
  return { control, track, valEl, pointer, writes, clock, win };
}

test('slider drag throttles 60 continuous pointermoves to leading + 120ms trailing and flushes on pointerup', () => {
  const f = createSliderFixture();
  // Leading commit on pointerdown
  f.pointer('pointerdown', 1, 10);
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].val, 10);
  assert.equal(f.valEl.textContent, '10%');

  // 60 continuous pointermoves at 16ms intervals (11..70 over 960ms)
  for (let i = 1; i <= 60; i++) {
    f.clock.advance(16);
    const x = 10 + i;
    f.pointer('pointermove', 1, x);
    // Visual render updates immediately on every pointermove (0-tradeoff feel)
    assert.equal(f.valEl.textContent, `${x}%`);
    assert.equal(f.control.el.style.getPropertyValue('--t'), (x / 100).toFixed(4));
  }

  // Must be heavily throttled compared to 61 raw events (1 leading + ~7-8 trailing commits)
  assert.ok(f.writes.length >= 2 && f.writes.length <= 12, `expected throttled commits, got ${f.writes.length}`);
  for (let i = 1; i < f.writes.length; i++) {
    assert.ok(f.writes[i].t - f.writes[i - 1].t >= 120, `commits ${i - 1}->${i} violated 120ms throttle`);
  }

  // Push one final move within the 120ms window so there is a pending uncommitted value
  f.clock.advance(16);
  f.pointer('pointermove', 1, 77);
  assert.equal(f.valEl.textContent, '77%');
  assert.notEqual(f.writes.at(-1).val, 77);
  assert.equal(f.clock.pendingCount(), 1);

  // pointerup cancels timer and flushes final value immediately
  f.pointer('pointerup', 1, 77);
  assert.equal(f.clock.pendingCount(), 0);
  assert.equal(f.writes.at(-1).val, 77);

  // Advancing time after pointerup emits no duplicate commit
  const countAfterUp = f.writes.length;
  f.clock.advance(500);
  assert.equal(f.writes.length, countAfterUp);
});

test('slider control.destroy() mid-drag cancels pending timer and flushes final value', () => {
  const f = createSliderFixture();
  f.pointer('pointerdown', 1, 15);
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].val, 15);

  f.clock.advance(20);
  f.pointer('pointermove', 1, 63);
  assert.equal(f.writes.length, 1);
  assert.equal(f.clock.pendingCount(), 1);

  // Screen close / tab switch calls control.destroy()
  f.control.destroy();
  assert.equal(f.clock.pendingCount(), 0);
  assert.equal(f.writes.length, 2);
  assert.equal(f.writes[1].val, 63);

  // No further commits when time advances
  f.clock.advance(500);
  assert.equal(f.writes.length, 2);
});

test('slider keyboard adjust commits immediately without drag throttle', () => {
  const f = createSliderFixture();
  f.control.adjust(1);
  f.control.adjust(1);
  f.control.adjust(1);
  assert.equal(f.writes.length, 3);
  assert.deepEqual(f.writes.map((w) => w.val), [1, 2, 3]);
});

test('savedPulse throttles forced offsetWidth reflows to 150ms and onSetting cancels prior pvVal.animate', () => {
  const start = built.indexOf('  _scr_settings() {');
  const end = built.indexOf('\n  // ================================================================ SCREEN: howto', start);
  assert.ok(start >= 0 && end > start);

  const clock = createClock();
  const win = new EventTarget();
  const animations = [];
  let savedEl = null;
  let pvValEl = null;

  const h = (tag, props, ...children) => {
    const el = new MockElement(tag, props);
    for (const c of children) {
      if (c && typeof c === 'object') el.children.push(c);
      else if (typeof c === 'string') el.textContent += c;
    }
    if (props?.class === 'iw-saved') savedEl = el;
    if (props?.class === 'iw-prev__val') {
      pvValEl = el;
      el.animate = () => {
        const anim = { cancelled: false, cancel() { this.cancelled = true; } };
        animations.push(anim);
        return anim;
      };
    }
    return el;
  };

  const restartAnim = (el, cls) => {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  };

  const state = { master: 0.5 };
  const SETTINGS_TABS = [
    {
      id: 'audio',
      label: 'Audio',
      icon: 'audio',
      rows: [
        { key: 'master', label: 'Master', type: 'slider', min: 0, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
      ],
    },
  ];

  const Menu = vm.runInNewContext(`class Menu {${built.slice(start, end)}}; Menu`, {
    h,
    window: win,
    SETTINGS_TABS,
    GLYPHS: { audio: '', reset: '', check: '', next: '' },
    QUALITY: {},
    TEAM_PALETTES: [],
    COLORBLIND_PALETTE: {},
    DIFF_INFO: {},
    MATCH: { durations: [180] },
    TAB_BLURB: {},
    DEFAULT_SETTINGS: { master: 0.5 },
    tr: (s) => s,
    durLabel: (d) => `${d}s`,
    padGlyph: () => '',
    safeCall: (fn) => fn(),
    prefersReducedMotion: () => false,
    restartAnim,
    createPreview: () => ({ el: new MockElement('div'), set() {}, tick() {} }),
    createPreviewRetirement: () => ({ retire() {}, destroy() {} }),
    clearPreviewRoot() {},
    performance: { now: clock.now },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  });

  const menu = new Menu();
  menu._settingsTab = 0;
  menu._input = 'mouse';
  menu._settings = () => state;
  menu._diffs = () => ({});
  menu._bind = (el) => { el.dataset.nav = '1'; };
  menu._hint = () => new MockElement('span');
  menu._btn = () => {
    const b = new MockElement('button');
    b.children.push(new MockElement('span', { class: 'iw-btn__label' }));
    return b;
  };
  menu._panel = (cls, ...children) => h('div', { class: cls }, ...children);
  menu._header = () => new MockElement('div');
  menu._prompts = () => {
    const p = new MockElement('div', { class: 'iw-prompts' });
    p.children.push(new MockElement('span'));
    const second = new MockElement('span');
    second.children.push(new MockElement('span', { class: 'iw-padg' }));
    p.children.push(second);
    return p;
  };
  menu._slider = (r, v) => ({ el: new MockElement('span'), refresh() {}, destroy() {} });
  menu._sfx = () => {};
  menu._setFocus = () => {};

  const screen = menu._scr_settings();
  assert.ok(savedEl, 'saved indicator element created');
  assert.ok(pvValEl, 'preview value element created');

  // Focus the master row so P.key === 'master' and P.cur is active
  screen.onFocus({ _key: 'master', dataset: {} });
  const initialReflows = savedEl._offsetWidthReads;

  // Burst 10 rapid onSetting calls at 10ms intervals (90ms span < 150ms)
  for (let i = 1; i <= 10; i++) {
    state.master = +(0.5 + i * 0.05).toFixed(2);
    screen.onSetting('master', state.master);
    if (i < 10) clock.advance(10);
  }

  // savedPulse must have triggered offsetWidth reflow only ONCE during the 90ms burst
  assert.equal(savedEl._offsetWidthReads - initialReflows, 1);
  assert.equal(savedEl.lastChild.textContent, 'Saved!');

  // pvVal.animate must have cancelled all 9 prior animations, leaving only the latest active
  assert.equal(animations.length, 10);
  for (let i = 0; i < 9; i++) {
    assert.equal(animations[i].cancelled, true, `animation ${i} should be cancelled`);
  }
  assert.equal(animations[9].cancelled, false, 'latest animation should remain active');

  // After >= 150ms since the first pulse, another onSetting triggers a new savedPulse reflow
  clock.advance(70); // total 160ms since first pulse
  state.master = 0.95;
  screen.onSetting('master', 0.95);
  assert.equal(savedEl._offsetWidthReads - initialReflows, 2);
  assert.equal(animations[9].cancelled, true);
  assert.equal(animations[10].cancelled, false);

  // Saved label restores after 1400ms of inactivity
  clock.advance(1400);
  assert.equal(savedEl.lastChild.textContent, 'Changes save automatically');

  // Screen destroy cancels the active bump animation
  screen.destroy();
  assert.equal(animations[10].cancelled, true);
});

test('slider refresh() cancels pending trailing timer and prevents stale drag value overwrite', () => {
  const f = createSliderFixture();
  // Leading commit on pointerdown at 20
  f.pointer('pointerdown', 1, 20);
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].val, 20);

  // Drag within the 120ms window to 80 so a trailing commit is pending
  f.clock.advance(20);
  f.pointer('pointermove', 1, 80);
  assert.equal(f.writes.length, 1);
  assert.equal(f.clock.pendingCount(), 1);

  // External refresh (e.g., reset to default 50 or profile switch) interrupts the pending drag commit
  f.control.refresh(50);
  assert.equal(f.clock.pendingCount(), 0, 'refresh() must cancel pending trailing timer');
  assert.equal(f.valEl.textContent, '50%');

  // Advancing past 120ms must NOT emit the stale value 80
  f.clock.advance(300);
  assert.equal(f.writes.length, 1, 'stale trailing drag value must not overwrite refreshed value');

  // Subsequent pointerup must NOT flush stale value 80 either
  f.pointer('pointerup', 1, 80);
  assert.equal(f.writes.length, 1, 'pointerup after refresh() must not flush stale pending value');
});

// The previous refresh regression only released the pointer after a settings
// change. A still-held finger can move again after another input selects a
// different owner for these sliders.
for (const key of ['gyroSens', 'padSensitivity']) {
  test(`${key}: switching aim profile retires the prior pointer without touching the new profile`, () => {
    const clock = createClock(), win = new EventTarget(), writes = [];
    const methods = (begin, end) => {
      const a = built.indexOf(begin), b = built.indexOf(end, a + begin.length);
      assert.ok(a >= 0 && b > a);
      return built.slice(a, b);
    };
    // Use the real Controls tab's definitions, not a second range/preset list.
    const row = id => {
      const line = built.split('\n').find(line => line.startsWith(`    { key: '${id}',`));
      assert.ok(line, id);
      return vm.runInNewContext(`(${line.trim().replace(/,$/, '')})`, { sgnFmt: String });
    };
    const h = (tag, props, ...children) => {
      const el = new MockElement(tag, props);
      el.children = children.flat(Infinity).filter(c => c && typeof c === 'object');
      return el;
    };
    const state = { aimProfile: 'tv', aimProfiles: createDefaultAimProfiles() };
    applyAimSettingsChange(state, { aimProfiles: { handheld: { [key]: -2 } } });
    const Menu = vm.runInNewContext(`class Menu {
      ${methods('  _setSetting(', '  _profile(')}
      ${methods('  _seg(', '  _toggle(')}
      ${methods('  _scr_settings() {', '\n  // ================================================================ SCREEN: howto')}
    }; Menu`, {
      h, window: win, LANG: 'en', GLYPHS: {}, DEFAULT_SETTINGS: {},
      SETTINGS_TABS: [{ id: 'controls', rows: [row('aimProfile'), row(key)] }],
      clamp: (v, min = 0, max = 1) => Math.max(min, Math.min(max, v)),
      tr: s => s, padGlyph: () => '', safeCall: fn => fn(),
      prefersReducedMotion: () => true, restartAnim() {},
      createPreviewRetirement: () => ({ destroy() {} }),
      performance: { now: clock.now }, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    });
    const menu = new Menu();
    Object.assign(menu, {
      _input: 'touch', _settings: () => state,
      _bind: (el, opts) => { el.dataset.nav = opts.type; },
      _hint: () => h('span'), _btn: () => h('button'), _header: () => h('header'),
      _panel: (cls, ...children) => h('div', { class: cls }, children),
      _prompts: () => h('div', { class: 'iw-prompts' }, h('span'), h('span', {}, h('i', { class: 'iw-padg' }))),
      _setFocus() {}, _sfx() {}, api: { setSettings: change => { writes.push(change); applyAimSettingsChange(state, change); } },
    });
    menu._scr = menu._scr_settings();
    const [profileRow, sliderRow] = menu._scr.el.querySelector('.iw-rows').children;
    const slider = sliderRow.querySelector('.iw-slider'), track = slider.querySelector('.iw-slider__track');
    const pointer = (type, id, x) => track.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId: id, clientX: x, button: 0 }));
    pointer('pointerdown', 1, 65);
    assert.equal(state.aimProfiles.tv[key], 1.5);
    clock.advance(20);
    pointer('pointermove', 1, 80);
    assert.equal(state.aimProfiles.tv[key], 1.5, 'ordinary slider work stays throttled');
    const opt = profileRow.querySelector('.iw-seg').children[2];
    opt.dispatchEvent(new Event('click', { cancelable: true }));
    assert.equal(state.aimProfile, 'handheld');
    assert.equal(state.aimProfiles.handheld[key], -2);
    const writesAfterProfile = writes.length;
    clock.advance(150);
    pointer('pointermove', 1, 90);
    pointer('pointerup', 1, 90);
    assert.equal(state.aimProfiles.handheld[key], -2, 'a move from the old finger must not write to Handheld');
    assert.equal(writes.length, writesAfterProfile);
    assert.equal(state.aimProfiles.tv[key], 1.5);
    assert.equal(slider.classList.contains('is-drag'), false);
    assert.equal(track.captured, null);
    // A new pointer must still update only the currently selected profile.
    pointer('pointerdown', 4, 30);
    pointer('pointerup', 4, 30);
    assert.equal(state.aimProfiles.handheld[key], -2, 'unchanged value does not save again');
    pointer('pointerdown', 5, 40);
    pointer('pointerup', 5, 40);
    assert.equal(state.aimProfiles.handheld[key], -1);
    assert.equal(state.aimProfiles.tv[key], 1.5);
    menu._scr.destroy();
  });
}
