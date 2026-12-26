// Custom offline matches (roster / Mutators / Boss squad) and detailed result
// statistics, 2026-11-05. Logic tests; the browser flow is recorded in the
// behaviour report (setup panel, results DETAILS dialog, Boss squad of 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCustomMatch, savePreset, loadPreset, readCustomMatch, writeCustomMatch, customMatchApplies, rosterTargets, applyRoster,
  applyMutatorsToActor, setActiveMutators, activeMutators, NEUTRAL_MUTATORS, MUTATOR_STEPS, CUSTOM_MATCH_KEY, setCustomMatchWeapons } from '../runtime/custom-match-rules.mjs';
import { blankInsights, recordAttack, recordHit, recordSub, summarizeInsights } from '../runtime/match-insights.mjs';
import { attachResultDetails, detailCells } from '../runtime/results-detail.mjs';
import { WEAPONS } from '../../../inkwave-public/src/config.js';
setCustomMatchWeapons(WEAPONS);

const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), m }; };

test('settings normalise: unknown weapons become random slots, mutators snap to offered steps, squad 1..8', () => {
  const c = normalizeCustomMatch({ allies: ['shooter', 'nope', 7], enemies: ['roller'], mutators: { ink: .5, damage: 9, speed: 1.25, special: 'x' }, bossSquad: 12 });
  assert.deepEqual(c.allies.slice(0, 3), ['shooter', null, null]);
  assert.equal(c.allies.length, 7); assert.equal(c.enemies.length, 4);
  assert.deepEqual(c.mutators, { ink: .5, damage: 1, speed: 1.25, special: 1 });
  assert.equal(c.bossSquad, 8);
  assert.equal(normalizeCustomMatch({ bossSquad: 0 }).bossSquad, 1);
  for (const list of Object.values(MUTATOR_STEPS)) assert.ok(list.includes(1), 'every rule can be turned off');
});

test('settings persist and presets save / load the roster only', () => {
  const s = store();
  let c = writeCustomMatch({ allies: ['charger'], enemies: ['roller', 'roller'], mutators: { damage: 2 } }, s);
  assert.deepEqual(readCustomMatch(s), c);
  c = savePreset(c, 1);
  c.allies[0] = null; c.enemies = [null, null, null, null];
  c = loadPreset(c, 1);
  assert.equal(c.allies[0], 'charger'); assert.deepEqual(c.enemies.slice(0, 2), ['roller', 'roller']);
  assert.equal(c.mutators.damage, 2);
  assert.ok(s.m.has(CUSTOM_MATCH_KEY));
  assert.deepEqual(readCustomMatch({ getItem: () => '{bad json' }).mutators, NEUTRAL_MUTATORS);
});

test('only offline player-run matches take custom settings', () => {
  assert.equal(customMatchApplies({ opts: {} }, {}), true);
  for (const [m, w] of [[{ opts: {}, attract: true }, {}], [{ opts: { roster: [] } }, {}], [{ opts: { range: true } }, {}], [{ opts: {} }, { netm: {} }], [{ opts: {}, follower: true }, {}]])
    assert.equal(customMatchApplies(m, w), false);
});

test('roster re-arms Bots per team in slot order; the player and random slots are untouched', () => {
  const mk = (team, slot, local = false) => ({ team, slot, isLocal: local, isBot: !local, name: `${team}-${slot}`, weaponId: 'shooter', setWeapon(id) { this.weaponId = id; } });
  const actors = [mk(0, 0, true), mk(0, 2), mk(0, 1), mk(0, 3), mk(1, 1), mk(1, 0), mk(1, 2), mk(1, 3)];
  assert.deepEqual(rosterTargets(actors, 0).map(a => a.slot), [1, 2, 3]);
  const changed = applyRoster({ actors }, normalizeCustomMatch({ allies: ['charger', null, 'blaster'], enemies: ['roller'] }));
  assert.equal(actors[0].weaponId, 'shooter', 'player keeps their weapon');
  assert.deepEqual(rosterTargets(actors, 0).map(a => a.weaponId), ['charger', 'shooter', 'blaster']);
  assert.deepEqual(rosterTargets(actors, 1).map(a => a.weaponId), ['roller', 'shooter', 'shooter', 'shooter']);
  assert.equal(changed.length, 3);
});

test('Mutators scale every actor the same way, once, and survive owner recomputes', () => {
  const actor = () => ({ s3: { modifiers: { inkSaverMain: .8, inkSaverSub: 1, runSpeed: 1, swimSpeed: 1, runSpeedFiring: 1, specialCharge: 1 } },
    weapon: { inkPerShot: 1.2, specialCost: 180 }, special: 90 });
  const k = { ink: .5, damage: 2, speed: 1.25, special: 2 };
  const player = actor(), bot = actor();
  for (const a of [player, bot]) { applyMutatorsToActor(a, {}, k); applyMutatorsToActor(a, {}, k); }
  for (const a of [player, bot]) {
    assert.equal(a.s3.modifiers.inkSaverMain, .4); assert.equal(a.weapon.inkPerShot, .6);
    assert.equal(a.s3.modifiers.runSpeed, 1.25); assert.equal(a.weapon.specialCost, 90);
  }
  assert.deepEqual(player, bot, 'player and Bot end identical');
  // A flow refresh recomputes runSpeed: the rule is applied on the new value once.
  player.s3.modifiers.runSpeed = 1.1; applyMutatorsToActor(player, { transient: true }, k);
  assert.ok(Math.abs(player.s3.modifiers.runSpeed - 1.375) < 1e-12);
  // A respawn equip rescales the gauge for the new cost (native kept the old fraction).
  const r = actor(); applyMutatorsToActor(r, {}, k); r.weapon.specialCost = 180; r.special = 90;
  applyMutatorsToActor(r, { transient: true, rescaled: true }, k);
  assert.equal(r.weapon.specialCost, 90); assert.equal(r.special, 45, 'half of the gauge stays half');
  assert.equal(setActiveMutators({ ink: 1, damage: 1, speed: 1, special: 1 }), NEUTRAL_MUTATORS);
  assert.equal(setActiveMutators(k).damage, 2); setActiveMutators(null);
  assert.equal(activeMutators(), NEUTRAL_MUTATORS);
});

test('insights: exact shot attribution, landed attacks never exceed attacks, remote players unmeasured', () => {
  const me = { team: 0, weaponId: 'shooter', stats: { splats: 2, assists: 1, deaths: 3, specials: 1, turf: 412.6 } };
  const enemy = { team: 1 }, ally = { team: 0 };
  me.s3Insights = blankInsights();
  const s1 = recordAttack(me), s2 = recordAttack(me);
  recordHit(me, enemy, 30, 'shooter', s1);
  recordHit(me, enemy, 30, 'shooter', s1);         // same shell, second victim / tick: one landed attack
  recordHit(me, ally, 30, 'shooter', s2);          // friendly: ignored
  recordHit(me, enemy, 50, 'bomb', 0);             // sub damage counts as damage, not a main hit
  recordSub(me); recordAttack(me);
  const row = summarizeInsights(me);
  assert.deepEqual({ attacks: row.attacks, landed: row.landed, hits: row.hits, damage: row.damage, subs: row.subs }, { attacks: 3, landed: 1, hits: 2, damage: 110, subs: 1 });
  assert.equal(row.accuracy, 1 / 3);
  assert.equal(row.turf, 123); assert.equal(row.splats, 2);
  const remote = summarizeInsights({ remote: true, stats: { splats: 1 } });
  assert.equal(remote.measured, false); assert.equal(remote.attacks, null); assert.equal(remote.splats, 1);
  const data = { players: [{ name: 'me', team: 0, weapon: 'shooter' }, { name: 'r', team: 1, weapon: 'roller' }] };
  attachResultDetails(data, { actors: [{ ...me, name: 'me' }, { name: 'r', team: 1, remote: true, stats: {} }] });
  const cells = detailCells(data.players[0], WEAPONS);
  assert.equal(cells[1], WEAPONS.shooter.name);
  assert.deepEqual(cells.slice(2), ['2', '1', '3', '123', '3', '33%', '2', '110', '1', '1']);
  for (const turf of [0, 126]) {
    data.players[0].turf = turf;
    assert.equal(detailCells(data.players[0])[5], String(turf), 'final scoreboard takes precedence over local samples');
  }
  assert.deepEqual(detailCells(data.players[1]).slice(6, 11), ['—', '—', '—', '—', '—']);
});

// ---- setup panel (DOM). The production module is linked against stub
// dependencies; the fake DOM follows the DOM spec where it matters here:
// Element.append turns a non-Node argument into a Text node (String(arg)).
async function loadPanel(ja = true) {
  const vm = await import('node:vm');
  const fs = await import('node:fs');
  if (typeof vm.SourceTextModule !== 'function') assert.fail('run with --experimental-vm-modules (patch suite default)');
  class FakeNode {
    constructor(tag) { this.tagName = tag; this.childNodes = []; this.attrs = {}; this.listeners = {}; this.dataset = {}; const cls = new Set();
      this.classList = { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c), toggle: (c, on = !cls.has(c)) => (on ? cls.add(c) : cls.delete(c), on) }; }
    get offsetWidth() { return 1; }
    getBoundingClientRect() {
      const siblings = this.parentElement?.childNodes ?? [];
      const i = siblings.indexOf(this), top = this.dataset.id === 'cm-head' ? 0 : 20 + 20 * Math.max(0, i);
      return { top, bottom: top + 20 };
    }
    get offsetParent() {
      for (let n = this; n; n = n.parentElement) {
        if (n.hidden || (n.hasClass('s3-cm-body') && !n.parentElement?.hasClass('is-open'))) return null;
      }
      return this.parentElement ?? null;
    }
    append(...xs) {
      for (let x of xs) {
        if (!(x instanceof FakeNode)) x = new FakeText(String(x));
        if (x.parentElement) x.parentElement.childNodes.splice(x.parentElement.childNodes.indexOf(x), 1);
        x.parentElement = this;
        this.childNodes.push(x);
      }
    }
    before(x) {
      const parent = this.parentElement;
      parent.append(x);
      parent.childNodes.splice(parent.childNodes.indexOf(this), 0, parent.childNodes.pop());
    }
    get textContent() { return this.childNodes.map(c => c.textContent).join(''); }
    set textContent(v) { for (const n of this.childNodes) n.parentElement = null; this.childNodes = v === '' ? [] : [new FakeText(String(v))]; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    click() { for (const fn of this.listeners.click || []) fn({ stopPropagation() {}, preventDefault() {} }); }
    all() { const out = []; const walk = n => { for (const c of n.childNodes) { out.push(c); walk(c); } }; walk(this); return out; }
    contains(n) { return n === this || this.all().includes(n); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
    querySelectorAll(sel) {
      const id = /^\[data-id="(.+)"\]$/.exec(sel);
      if (id) return this.all().filter(n => n.dataset.id === id[1]);
      if (sel === '.s3-cm-body [data-nav]') return this.querySelector('.s3-cm-body')?.querySelectorAll('[data-nav]') ?? [];
      if (sel === '[data-nav]') return this.all().filter(n => n.dataset.nav);
      if (sel === '[data-custom-match]') return this.all().filter(n => Object.hasOwn(n.attrs, 'data-custom-match'));
      if (sel.startsWith('.')) return this.all().filter(n => n.hasClass(sel.slice(1)));
      return [];
    }
    get isConnected() { return this.parentElement?.isConnected ?? this.connected === true; }
    hasClass(c) { return (this.attrs.class || this.className || '').split(/\s+/).includes(c) || this.classList.contains(c); }
  }
  class FakeText extends FakeNode { constructor(s) { super('#text'); this.data = s; } get textContent() { return this.data; } }
  const url = new URL('../runtime/custom-match.mjs', import.meta.url);
  const rules = await import('../runtime/custom-match-rules.mjs');
  const stubs = {
    '../../../src/core/ctx.js': { G: {} },
    '../../../src/config.js': { WEAPONS: { shooter: { name: 'Shooter' }, roller: { name: 'Roller' } }, WEAPON_ORDER: ['shooter', 'roller'] },
    './gear.mjs': { addGearFinalizer() {} },
    '../../../src/i18n.js': { isJa: ja },
    './custom-match-rules.mjs': rules,
  };
  const mod = new vm.SourceTextModule(fs.readFileSync(url, 'utf8'), { identifier: url.href });
  const modules = new Map();
  await mod.link(spec => {
    if (modules.has(spec)) return modules.get(spec);
    let dep;
    if (spec === './custom-match-install.mjs') {
      const installer = new URL(spec, url);
      dep = new vm.SourceTextModule(fs.readFileSync(installer, 'utf8'), { identifier: installer.href });
    } else {
      const ns = stubs[spec];
      if (!ns) throw Error(`unexpected import ${spec}`);
      const names = Object.keys(ns);
      dep = new vm.SyntheticModule(names, function () { for (const n of names) this.setExport(n, ns[n]); });
    }
    modules.set(spec, dep);
    return dep;
  });
  await mod.evaluate();
  return { panel: mod.namespace, FakeNode, FakeText, rules };
}
async function withFakeDocument(fn, ja = true) {
  const prev = globalThis.document;
  const env = await loadPanel(ja);
  globalThis.document = { createElement: t => new env.FakeNode(t), getElementById: () => null, head: new env.FakeNode('head') };
  try { return await fn(env); } finally { if (prev === undefined) delete globalThis.document; else globalThis.document = prev; }
}
// Records what the panel hands to Menus._bind, like the real menu does.
function recordingUi() {
  const binds = new Map();
  const ui = { binds, focused: null,
    bind(node, opts) { node.dataset.nav = opts.type || 'button'; if (opts.id) node.dataset.id = opts.id; binds.set(node, opts); return node; },
    focus(node) { ui.focused = node; }, focusedId: root => (ui.focused && root.contains(ui.focused) ? ui.focused.dataset.id : null), sfx() {} };
  return ui;
}

// Regression (INKWAVE UI review 2026-12-17): the battle-settings panel showed a
// literal "null" under "Bot編成・ルール" outside Boss Battles: the absent
// Boss-squad row (null) went straight to Element.append. Expected: no bare
// text node and no "null" anywhere in the panel, open or closed.
test('setup panel never renders an absent row as the text "null"', () => withFakeDocument(({ panel, FakeText }) => {
  for (const mode of ['turf', 'boss']) {
    const ui = recordingUi();
    const root = panel.buildCustomMatchMenuPanel(mode, store(), ui);
    for (const open of [false, true]) {
      if (open) ui.binds.get(root.querySelector('[data-id="cm-head"]')).accept('key');
      assert.deepEqual(root.childNodes.filter(c => c instanceof FakeText).map(c => c.data), [], `${mode}: no bare text nodes at panel level`);
      assert.ok(!root.textContent.includes('null'), `${mode} open=${open}: panel text has no "null"`);
    }
  }
}));

// Regression (INKWAVE UI review 2026-12-17): the roster / rule controls were
// native <select>s without data-nav, so Menus._candidates never offered them and
// they could not be reached with the keyboard or a pad. Expected: every control
// is bound to the menu navigation and left/right (adjust) changes and saves.
test('setup panel controls are menu-navigable and adjust saves the setting', () => withFakeDocument(({ panel, rules }) => {
  const s = store(), ui = recordingUi();
  const root = panel.buildCustomMatchMenuPanel('turf', s, ui);
  const head = root.querySelector('[data-id="cm-head"]');
  assert.ok(ui.binds.has(head), 'collapsed header is reachable');
  ui.focus(head); ui.binds.get(head).accept('key');
  assert.equal(ui.focused?.dataset.id, 'cm-head', 'focus stays on the header after it re-renders');
  const controls = root.all().filter(n => n.tagName !== '#text' && /\bs3-cm-(row|btn|head)\b/.test(n.attrs.class || n.className || ''));
  assert.equal(controls.length, 1 + 7 + 4 + 1 + 3, 'header, 7 Bot slots, 4 rules, preset selector and 3 actions');
  assert.ok(root.querySelector('[data-id="cm-preset-load"]').disabled, 'empty-slot load cannot receive menu focus');
  for (const c of controls) assert.ok(ui.binds.has(c) && c.dataset.nav, `bound: ${c.dataset.id ?? c.attrs.class}`);
  const ally = root.querySelector('[data-id="cm-ally0"]');
  ui.binds.get(ally).adjust(1);
  assert.equal(rules.readCustomMatch(s).allies[0], 'shooter', 'right on Random picks the first weapon');
  ui.binds.get(ally).adjust(-1);
  assert.equal(rules.readCustomMatch(s).allies[0], null, 'left goes back to Random');
  const dmg = root.querySelector('[data-id="cm-damage"]');
  const before = rules.readCustomMatch(s).mutators.damage;
  ui.binds.get(dmg).adjust(1);
  assert.ok(rules.readCustomMatch(s).mutators.damage > before, 'damage rule steps up');
  assert.match(panel.customMatchSummary(rules.readCustomMatch(s), false), /ダメージ×/, 'summary names the changed rule');
}));

async function setupNavigation({ panel, FakeNode }, touch) {
  const fs = await import('node:fs');
  let layout = fs.readFileSync(new URL('../runtime/menu-layout.mjs', import.meta.url), 'utf8');
  layout = layout.replace(/^import .*;$/gm, '').replace(/^export /gm, '');
  const installLayout = new Function('isJa', 'GLYPHS', layout + '\nreturn installMenuLayout;')(false, {});
  const native = fs.readFileSync(new URL('../../../inkwave-public/src/ui/menus.js', import.meta.url), 'utf8');
  const start = native.indexOf('  _nav(dir) {'), end = native.indexOf('\n  }', start);
  assert.ok(start >= 0 && end > start, 'uses native key/pad dispatcher');
  const node = cls => Object.assign(new FakeNode('div'), { className: cls });
  globalThis.document.documentElement = node('');
  if (touch) globalThis.document.documentElement.classList.add('iw-touch');
  const Menus = new Function('node', 'touch', `return class Menus {
    constructor() { this._setup = { mode: 'turf' }; this._binds = new Map(); this.current = 'setup'; this._input = touch ? 'touch' : 'key'; this.starts = 0; }
    ${native.slice(start, end + 4)}
    _bind(el, opts) { el.dataset.id = opts.id; el.dataset.nav = opts.type || 'button'; this._binds.set(el, opts); return el; }
    _btn(opts) { const b = node('button'); b.append(node('iw-btn__label'), node('iw-btn__sub')); return this._bind(b, opts); }
    _setFocus(el) { this._focus = el; }
    _press() {}
    _bump() {}
    _spatial() { return null; }
    _moveFocus(el) { this._setFocus(el); return true; }
    _openModal({ buttons }) {
      this._modalPrev = this._focus;
      this._modal = Object.assign(node('iw-modal'), { connected: true });
      const body = node('iw-modal__btns');
      const done = this._btn({ id: 'modal-0', accept: buttons[0].accept });
      body.append(done);
      this._modal.append(body);
      this._setFocus(done, { snap: true });
    }
    _closeModal() { this._modal.connected = false; this._modal = null; this._setFocus(this._modalPrev); }
    _scr_setup() {
      const el = Object.assign(node('screen'), { connected: true });
      const left = node('iw-ss__left'), list = node('iw-ss__list'), match = node('iw-ss__match');
      list.style = { setProperty() {} };
      const ticket = this._bind(node('iw-ticket'), { id: 'stage' });
      list.append(ticket);
      const diff = this._bind(node('row'), { id: 'difficulty' }), len = this._bind(node('row'), { id: 'length' });
      const start = this._btn({ id: 'start', accept: () => { this.starts++; } });
      match.append(diff, len);
      left.append(list, match);
      const foot = node('iw-ss__foot');
      foot.append(this._btn({ id: 'weapon' }), this._btn({ id: 'look' }), start);
      const time = this._btn({ id: 'time' });
      el.append(left, node('iw-ss__hero'), foot, time);
      return { el, onNav: dir => {
        if ((this._focus === len || this._focus === time) && dir === 'down') { this._moveFocus(start, dir); return true; }
        if (this._focus === start && dir === 'up') { this._moveFocus(time, dir); return true; }
        return false;
      } };
    }
  };`)(node, touch);
  installLayout({ Menus });
  panel.installCustomMatchMenus(Menus);
  const menus = new Menus();
  menus._scr = menus._scr_setup();
  const focus = id => menus._setFocus(menus._scr.el.querySelector(`[data-id="${id}"]`));
  const id = () => menus._focus?.dataset.id;
  return { menus, focus, id };
}

test('desktop vertical key/pad navigation reaches all seven roster slots in both directions', () => withFakeDocument(async env => {
  const { menus, focus, id } = await setupNavigation(env, false);
  focus('length'); menus._nav('down'); assert.equal(id(), 'cm-head');
  menus._nav('accept');
  const slots = ['cm-ally0', 'cm-ally1', 'cm-ally2', 'cm-enemy0', 'cm-enemy1', 'cm-enemy2', 'cm-enemy3'];
  for (const next of slots) { menus._nav('down'); assert.equal(id(), next); }
  for (const next of slots.slice(0, -1).reverse()) { menus._nav('up'); assert.equal(id(), next); }
  menus._nav('up'); assert.equal(id(), 'cm-head');
  menus._nav('up'); assert.equal(id(), 'length');
}));

test('mobile Battle settings skips collapsed controls and never navigates to the underlying Start button', () => withFakeDocument(async env => {
  const { menus, focus, id } = await setupNavigation(env, true);
  const open = () => {
    focus('match-options'); menus._nav('accept');
    assert.ok(menus._modal);
    assert.equal(id(), 'modal-0', 'touch opens with the native Done button selected');
    menus._nav('down'); assert.equal(id(), 'modal-0');
    menus._nav('up'); assert.equal(id(), 'cm-head');
  };
  open();
  menus._nav('down'); assert.equal(id(), 'modal-0');
  menus._nav('down'); assert.equal(id(), 'modal-0');
  menus._nav('accept'); assert.equal(menus._modal, null); assert.equal(menus.starts, 0);
  open(); menus._nav('accept');
  menus._nav('down'); assert.equal(id(), 'cm-ally0');
  for (let i = 0; i < 20; i++) menus._nav('down');
  assert.equal(id(), 'modal-0');
  menus._nav('up'); assert.equal(id(), 'cm-special');
  menus._nav('down'); menus._nav('accept'); assert.equal(id(), 'match-options');
  assert.equal(menus._modal, null); assert.equal(menus.starts, 0);
}));

test('desktop Start keeps the native route back to the time picker', () => withFakeDocument(async env => {
  const { menus, focus, id } = await setupNavigation(env, false);
  for (const open of [false, true]) {
    if (open) { focus('cm-head'); menus._nav('accept'); }
    focus('time'); menus._nav('down'); assert.equal(id(), 'start');
    menus._nav('up'); assert.equal(id(), 'time');
  }
}));

test('stored rosters migrate to four stable slot numbers without losing mixed-language duplicates', () => {
  const s = store();
  s.setItem(CUSTOM_MATCH_KEY, JSON.stringify({ presets: [
    { name: 'Preset 2', allies: ['shooter'] },
    { name: 'プリセット 2', allies: ['roller'] },
    { slot: 4, name: 'old four', allies: ['blaster'] },
    { name: 'My old roster', allies: ['charger'] },
  ], bossSquad: 4, mutators: { damage: 2 } }));
  let cfg = readCustomMatch(s);
  assert.deepEqual(cfg.presets.map(p => [p.slot, p.allies[0]]), [[1, 'roller'], [2, 'shooter'], [3, 'charger'], [4, 'blaster']]);
  assert.deepEqual(cfg.presets.map(p => p.name), ['プリセット 2', 'Preset 2', 'My old roster', 'old four']);
  assert.deepEqual(readCustomMatch(s), cfg, 'migrating twice is stable and reads do not discard legacy records');
  cfg = writeCustomMatch(cfg, s);
  assert.deepEqual(readCustomMatch(s), cfg, 'storage roundtrip preserves stable slot identity');
  cfg = loadPreset(cfg, 3);
  assert.equal(cfg.allies[0], 'charger');
  assert.equal(cfg.bossSquad, 4, 'roster presets do not store boss count or rules');
  assert.equal(cfg.mutators.damage, 2);
  cfg.allies[0] = 'shooter';
  cfg = savePreset(cfg, 3);
  assert.deepEqual(cfg.presets.map(p => [p.slot, p.allies[0]]), [[1, 'roller'], [2, 'shooter'], [3, 'shooter'], [4, 'blaster']]);
  assert.deepEqual(savePreset(cfg, 5), cfg, 'there is no fifth slot');
});

test('setup panel saves into the visible chosen slot, localizes labels and cannot load an empty slot', async () => {
  const s = store(), roster = () => readCustomMatch(s).presets;
  await withFakeDocument(({ panel }) => {
    const ui = recordingUi(), root = panel.buildCustomMatchMenuPanel('turf', s, ui);
    const node = id => root.querySelector(`[data-id="cm-${id}"]`);
    const action = id => ui.binds.get(node(id)).accept('pad');
    const adjust = (id, d = 1) => ui.binds.get(node(id)).adjust(d);
    const slot = () => node('preset').querySelector('.s3-cm-step__val').textContent;
    action('head');
    assert.match(slot(), /プリセット 1.*空き/);
    assert.equal(node('preset-load').disabled, true);
    action('preset-load');
    assert.equal(roster().length, 0);
    for (const [i, weapon] of ['shooter', 'roller', null, 'shooter'].entries()) {
      adjust('ally0');
      if (i === 3) adjust('ally1');
      action('preset-save');
      assert.equal(roster()[i].slot, i + 1);
      assert.equal(roster()[i].allies[0], weapon);
      if (i < 3) assert.match(slot(), new RegExp(`プリセット ${i + 2}.*空き`));
    }
    assert.equal(slot(), 'プリセット 4');
    adjust('preset', -1);
    assert.equal(slot(), 'プリセット 3');
    assert.match(node('preset-save').textContent, /上書き/);
    adjust('ally0');
    action('preset-save');
    assert.equal(slot(), 'プリセット 3', 'editing a full slot keeps it selected');
    assert.equal(readCustomMatch(s).presetSlot, 3, 'selected numeric id survives a menu remount');
    assert.deepEqual(roster().map(p => [p.slot, ...p.allies.slice(0, 2)]), [[1, 'shooter', null], [2, 'roller', null], [3, 'roller', 'shooter'], [4, 'shooter', 'shooter']]);
  });
  await withFakeDocument(({ panel }) => {
    const ui = recordingUi(), root = panel.buildCustomMatchMenuPanel('turf', s, ui);
    const node = id => root.querySelector(`[data-id="cm-${id}"]`);
    const action = id => ui.binds.get(node(id)).accept('pad');
    action('head');
    assert.equal(node('preset').querySelector('.s3-cm-step__val').textContent, 'Preset 3');
    assert.equal(node('preset-save').textContent, 'Overwrite preset', 'occupied-slot overwrite is visible in both locales');
    ui.binds.get(node('preset')).adjust(-1);
    action('preset-load');
    assert.equal(readCustomMatch(s).allies[0], 'roller');
    assert.deepEqual(roster().map(p => p.slot), [1, 2, 3, 4]);
  }, false);
});

test('preset selection uses the native menu keyboard/pad dispatcher and ordinary button taps', async () => {
  await withFakeDocument(async env => {
    const { menus, focus, id } = await setupNavigation(env, false);
    focus('cm-head'); menus._nav('accept');
    focus('cm-preset'); menus._nav('right');
    assert.equal(id(), 'cm-preset');
    const readSlot = () => menus._scr.el.querySelector('[data-id="cm-preset"]').querySelector('.s3-cm-step__val').textContent;
    assert.match(readSlot(), /プリセット 2.*空き/);
    focus('cm-preset-save'); menus._nav('accept');
    focus('cm-preset'); menus._nav('right');
    assert.equal(readSlot(), 'プリセット 2');
  });
  await withFakeDocument(({ panel }) => {
    const s = store(), root = panel.buildCustomMatchMenuPanel('turf', s);
    root.querySelector('.s3-cm-head').click();
    const row = () => root.querySelectorAll('.s3-cm-row').find(n => n.attrs['aria-label'] === 'プリセット枠');
    row().querySelectorAll('.s3-cm-step__btn')[1].click();
    assert.match(row().querySelector('.s3-cm-step__val').textContent, /プリセット 2.*空き/);
    root.querySelectorAll('.s3-cm-btn').find(n => n.textContent === 'プリセット保存').click();
    assert.deepEqual(readCustomMatch(s).presets.map(p => p.slot), [2]);
  });
});
