import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { adaptNativeRuleAvailability } from '../rule-availability-adapter.mjs';

const file = rel => readFileSync(new URL(rel, import.meta.url), 'utf8');
const menuSource = file('../../../inkwave-public/src/ui/menus.js');
const availability = file('../runtime/rule-availability.mjs').replace(/^import .*;$/gm, '').replaceAll('export ', '');
const registry = file('../runtime/registry.mjs').replace(/^import .*;$/gm, '').replaceAll('export ', '');
const catalogue = file('../runtime/source-catalog.mjs').replace(/^import .*;$/gm, '').replaceAll('export ', '');
const layout = file('../../splatoon3/runtime/menu-layout.mjs');
const strip = (source, begin, end) => {
  const at = source.indexOf(begin), finish = source.indexOf(end, at + begin.length);
  assert.ok(at >= 0 && finish > at, begin);
  return source.slice(at, finish);
};
const productionMenu = adaptNativeRuleAvailability('src/ui/menus.js', menuSource);
const button = strip(productionMenu, '    const updateStart = () => {', '\n\n    // ---- state changes');
const launch = strip(productionMenu, '  _startMatch() {', '\n\n  /** Put a live 3D portrait');
const header = strip(productionMenu, '    const nativeRuleReason = h(', '\n\n    // ---- your weapon');
const decorators = strip(layout, 'function decorateSetup(', '\nfunction decorateMode(');
const contextSource = catalogue + '\n' + registry + '\n' + availability;
const fixtureBuild = { stages: vm.runInNewContext(catalogue + "\nBASE_SOURCE_STAGES.filter(s => ['inkblot', 'hagglefish'].includes(s.id));", { nativeStageBuild: null }) };
function context(more = {}) {
  return vm.createContext({ nativeStageBuild: fixtureBuild, safeCall: f => f(), ...more });
}

class Element {
  constructor(cls = '') {
    this.className = cls; this.children = []; this.hidden = false; this.textContent = ''; this.dataset = {}; this.attrs = new Map();
    this.classList = {add() {}, remove() {}, toggle() {}};
    this.style = {setProperty() {}};
  }
  setAttribute(name, v) { this.attrs.set(name, String(v)); }
  append(...nodes) {
    for (const n of nodes) {
      if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1);
      n.parent = this; this.children.push(n);
    }
  }
  before(node) { const p = this.parent, i = p.children.indexOf(this); node.parent = p; p.children.splice(i, 0, node); }
  querySelectorAll(css) {
    const exists = n => css[0] === '.' ? n.className.split(' ').includes(css.slice(1)) : n.attrs.has(css.slice(1, -1));
    return this.children.flatMap(n => [...(exists(n) ? [n] : []), ...n.querySelectorAll(css)]);
  }
  querySelector(css) { return this.querySelectorAll(css)[0] || null; }
  canSee() { for (let n = this; n; n = n.parent) if (n.hidden) return false; return true; }
}
const el = cls => new Element(cls);

function boot({ touch, mode = 'boss', id = 'inkblot' }) {
  const screen = el('iw-setup');
  const left = el('iw-ss__left'), hero = el('iw-ss__hero'), form = el('iw-ss__match'), foot = el('iw-ss__foot');
  left.append(el('iw-ss__list'), form); screen.append(left, hero, foot);
  const start = el(); start.setAttribute('data-id="start"', ''); start.append(el('iw-btn__label'));
  const weapon = el(), look = el(); weapon.setAttribute('data-id="weapon"', '');look.setAttribute('data-id="look"', '');
  foot.append(weapon, look, start);
  const time = el(); time.setAttribute('data-id="time"', ''); hero.append(time);
  const sent = [], inbox = [], saved = [];
  const runtime = context({ el, screen, left, hero, form, foot, start, touchMenu: () => touch,
    document: {createElement: () => el()}, GLYPHS: {}, L: x => x, sent, inbox, saved });
  const value = vm.runInContext(contextSource + '\n' + decorators + `
  const s = { mode: ${JSON.stringify(mode)}, mapId: ${JSON.stringify(id)}, difficulty: 'normal', duration: 240, times: {} };
  const scr = { el: screen };
  const menu = {
    _setup: s, current: 'setup', _scr: scr, api: {prepareMatch() { sent.push('prepare'); },
      startMatch(o) { sent.push(o); }, setSettings(o) { saved.push(o); }},
    _stageTime() { return 'day'; }, toast(msg) { inbox.push(msg); },
    _runWipe(f) { f(); }, _burstAt() {}, _sfx() {}, show() {},
    _btn() { const obj = el(); obj.append(el('iw-btn__sub')); return obj; },
    _panel(_cls, ...children) { form.append(children.at(-1)); return form; }
  };
  const h = (_tag, spec) => { const o = el(spec.class); for (const [k,v] of Object.entries(spec)) o.setAttribute(k,v); return o; };
  const startSub = el(), startSubEl = el(), byId = id => ({name:id}), esc = x => String(x), t = esc;
  const TIME_INFO = {day:{label:'Day'}}, diffs = {normal:{name:'Normal'}}, durLabel = esc, timeOf = () => 'day', fitText = () => {};
  const diffRow = null, dText = null, lenRow = null;
  Object.assign(menu, { ${launch} });
  const render = function () { const st = s; ${header}\n${button}\nupdateStart(); return { updateStart, nativeRuleReason }; }.call(menu);
  decorateSetup(menu, scr);
  ({ menu, render });
  `, runtime);
  return {...value, start, foot, sent, inbox, saved};
}

test('native Boss is not silently admitted as Turf; legal Boss and native Turf remain admitted', () => {
  for (const touch of [false,true]) {
    const h = boot({ touch });
    assert.equal(h.start.disabled, true);
    assert.equal(h.start.attrs.get('aria-disabled'),'true');
    assert.equal(h.render.nativeRuleReason.canSee(),true);
    h.menu._startMatch();
    assert.deepEqual(h.sent, []);
    assert.deepEqual(h.saved, [], 'a blocked selection must not overwrite saved start choices');
    assert.equal(h.menu._setup.mapId,'inkblot');
    assert.match(h.inbox[0], /ボスバトルに対応していません/);
  }
  for (const [id,mode] of [['kelpline','boss'],['inkblot','turf']]) {
    const ok = boot({ touch:false, id,mode });
    assert.equal(ok.start.disabled,false);
    ok.menu._startMatch();
    assert.equal(ok.sent[0], 'prepare');
    assert.equal(ok.sent[1].mode, mode);
    assert.equal(ok.sent[1].mapId, id);
  }
});

test('existing Tower blocker is visible outside the parked touch settings (and still hides for supported stages)', () => {
  const touch = boot({ touch:true,mode:'tower',id:'hagglefish' });
  const pc = boot({ touch:false,mode:'tower',id:'hagglefish' });
  for (const h of [touch, pc]) {
    assert.equal(h.start.disabled,true);
    assert.match(h.render.nativeRuleReason.textContent,/ガチヤグラ/);
    assert.equal(h.render.nativeRuleReason.attrs.get('aria-live'),'polite');
    assert.equal(h.render.nativeRuleReason.canSee(),true);
    h.menu._setup.mapId='kelpline';
    h.render.updateStart();
    assert.equal(h.start.disabled,false);
    assert.equal(h.render.nativeRuleReason.canSee(),false);
  }
  assert.equal(touch.render.nativeRuleReason.parent,touch.foot);
});

test('the same exact rule gate precedes offline startup, direct start, and online admission without a live room', async () => {
  const signatures = adaptNativeRuleAvailability('src/main.js', `class Game {
    async _startMenuMatch(o = {}) { return 'offline'; }
    async startMatch(o = {}, flow = this._beginMatchFlow()) { return 'direct'; }
    async startNetMatch(cfg, nm) { return 'online'; }
    _beginMatchFlow() { return {}; }
  }`).replace(/^import .*;$/gm,'');
  const g = vm.runInContext(contextSource + '\n' + signatures + '\nnew Game()', context());
  assert.equal(await g._startMenuMatch({mapId:'inkblot',mode:'boss'}),false);
  assert.equal(await g.startMatch({mapId:'inkblot',mode:'boss'}),false);
  await assert.rejects(g.startNetMatch({map:'inkblot',mode:'boss'},null), /ボスバトルに対応していません/);
  assert.equal(await g._startMenuMatch({mapId:'kelpline',mode:'boss'}),'offline');
  assert.equal(await g.startMatch({mapId:'inkblot',mode:'turf'}),'direct');
  assert.equal(await g.startNetMatch({map:'inkblot',mode:'turf'},null),'online');
});

test('the lobby shows the same blocker and does not enter a mismatched online rule', async () => {
  const source = adaptNativeRuleAvailability('src/net/session.js', `class Session {
    startBlock() { return null; }
    async _begin(cfg) { return true; }
    _emit() {}
  }`).replace(/^import .*;$/gm,'');
  const s = vm.runInContext(contextSource + '\n' + source + '\nnew Session()', context());
  s.lobby = { map: 'inkblot', mode: 'boss' };
  assert.match(s.startBlock(), /ボスバトルに対応していません/);
  assert.equal(await s._begin(s.lobby), false);
  s.lobby.mode = 'turf';
  assert.equal(s.startBlock(), null);
  assert.equal(await s._begin(s.lobby), true);
});
