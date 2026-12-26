import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { adaptLandscapeGearNativeKeys } from '../../local-quality/landscape-gear-native-keys-adapter.mjs';

const uri = rel => new URL(rel, import.meta.url);
const catalogue = readFileSync(uri('../runtime/catalogue.mjs'), 'utf8');
const rel = 'src/ui/menus.js';
const menus = adaptLandscapeGearNativeKeys(rel, readFileSync(uri('../../../inkwave-public/' + rel), 'utf8'));
const between = (src, first, last) => {
  const a = src.indexOf(first), b = src.indexOf(last, a + first.length);
  assert.ok(a >= 0 && b > a, first);
  return src.slice(a, b);
};
const runtime = between(catalogue, 'export const CATALOGUE_STORAGE', '// catalogue-network').replaceAll('export ', '');
const nativeKeys = between(menus, '    // Landscape native gear controls', "    const countEl = ");

const STORAGE = 'inkwave.catalogue-kit.v1';
class Element {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.events = new Map();
    this.className = ''; this.isConnected = true;
    this.classList = { contains: token => this.className.split(' ').includes(token) };
  }
  append(...nodes) { for (const n of nodes) this.insertBefore(n, null); }
  insertBefore(node, before) {
    node.parent = this; const i = this.children.indexOf(before);
    if (i < 0) this.children.push(node); else this.children.splice(i, 0, node);
  }
  get options() { return this.children; }
  get nextSibling() { return this.parent?.children[this.parent.children.indexOf(this) + 1]; }
  setAttribute() {}
  matches(selector) {
    if (selector.includes(',')) return selector.split(',').some(s => this.matches(s.trim()));
    if (selector.includes(' ')) return false;
    const [tag, ...cls] = selector.split('.');
    return (!tag || tag.toUpperCase() === this.tagName) && cls.every(c => this.classList.contains(c));
  }
  contains(node) { for (let n = node; n; n = n.parent) if (n === this) return true; return false; }
  closest(query) { for (let n = this; n; n = n.parent) if (n.matches(query)) return n; return null; }
  querySelectorAll(query) { return this.children.flatMap(n => [...(n.matches(query) ? [n] : []), ...n.querySelectorAll(query)]); }
  querySelector(query) { return this.querySelectorAll(query)[0] || null; }
  addEventListener(name, fn) { const list = this.events.get(name) || []; list.push(fn); this.events.set(name, list); }
  emit(name, event) {
    for (const fn of this.events.get(name) || []) fn(event);
    if (!event.stopped) this.parent?.emit(name, event);
  }
}
function boot({ touch, landscape }) {
  const root = new Element('main'), body = new Element('div'), gear = new Element('details');
  root.className = touch ? 'is-touch' : '';
  body.className = 'iw-loadout__body'; gear.className = 's3-gear'; gear.open = true;
  gear.append(new Element('summary')); root.append(body, gear);
  const datum = new Map([[STORAGE, '{"original":{"sub":"suction","special":"trizooka"}}']]);
  let writes = 0, background = 0;
  const document = { createElement: name => new Element(name), documentElement: new Element('html'), activeElement: null };
  const context = vm.createContext({ document, root, queueMicrotask, Actor: class {}, matchMedia: () => ({ matches: landscape }),
    localStorage: { getItem: key => datum.get(key), setItem(key, value) { datum.set(key, value); writes++; } },
    bindCatalogueKitIconFocus() {}, syncCatalogueKitIcons() {}, backgroundAction() { background++; }, });
  const code = `${runtime}
    class Menus {
      _scr_loadout() {
        const el = this.el = root;
        ${nativeKeys}
        return { el };
      }
      ${between(menus, '  handleKey(e) {', '\n  nav(dir) {')}
      ${between(menus, '  _nav(dir) {', '\n  /** Keyboard / pad')}
      _press() {}
      _back() {}
      setInputMode() {}
    }
    const table = names => Object.fromEntries(Object.keys(names).map(id => [id, { id }]));
    const api = { Menus, Actor, G: {}, SUB: table(SUB_NAMES), SPECIALS: table(SPECIAL_NAMES),
      WEAPONS: { original: { sub: 'bomb', special: 'trizooka' } }, getLoadout: () => ({ weapon: 'original' }) };
    installCatalogueLoadout(api);
    const menu = new Menus(); menu.api = api; menu.current = 'loadout';
    // In the real board the open-kit action or previous weapon can still own
    // the menu cursor while native DOM focus has moved to this reset button.
    menu._focus = { isConnected: true };
    menu._binds = new Map([[menu._focus, { accept: backgroundAction }]]);
    menu._scr = menu._scr_loadout();
    menu;`;
  const menu = vm.runInContext(code, context);
  const kit = gear.querySelector('.s3-catalogue');
  const reset = kit.querySelector('button');
  const select = kit.querySelector('select');
  const key = (target, key, code, shiftKey = false) => {
    document.activeElement = target;
    const event = { target, key, code, shiftKey, stopped: false, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
    target.emit('keydown', event);
    // Model the last window listener and the ordinary unprevented button
    // activation. The assertions do not claim browser Tab itself was tested.
    if (!event.stopped) menu.handleKey(event);
    if (!event.defaultPrevented && target.tagName === 'BUTTON' && ['Enter', ' '].includes(key)) target.emit('click', {});
    return event;
  };
  return { reset, select, gear, menu, key, datum, writes: () => writes, background: () => background };
}
for (const [view, touch, landscape] of [['desktop', false, true], ['touch portrait', true, false], ['touch landscape', true, true]]) {
  test(`native kit reset owns keyboard clicks and Tab in ${view}`, () => {
    for (const [key, code] of [['Enter', 'Enter'], ['Enter', 'NumpadEnter'], [' ', 'Space']]) {
      const h = boot({ touch, landscape });
      assert.equal(h.select.value, 'suction');
      const pressed = h.key(h.reset, key, code);
      assert.equal(pressed.defaultPrevented, false, 'do not replace native activation');
      assert.equal(h.background(), 0, 'never accept the previous menu cursor');
      assert.equal(h.datum.get(STORAGE), '{}');
      assert.equal(h.select.value, 'bomb');
      assert.equal(h.writes(), 1);
    }
    const h = boot({ touch, landscape });
    assert.equal(h.key(h.reset, 'Tab', 'Tab', true).defaultPrevented, false, 'leave native focus traversal');
    assert.equal(h.writes(), 0);
    assert.equal(h.background(), 0);
    assert.equal(h.key(h.select, 'Enter', 'Enter').defaultPrevented, false, 'adjacent native select remains owned');
    assert.equal(h.key(h.reset, 'Escape', 'Escape').defaultPrevented, true, 'other controls remain routed');
    assert.equal(h.select.value, 'suction');
  });
}

test('active pointer reset still writes once, but stale, covered, or closed panels are inert', () => {
  const active = boot({ touch: false, landscape: true });
  active.reset.emit('click', {});
  assert.equal(active.datum.get(STORAGE), '{}');
  assert.equal(active.writes(), 1);

  for (const retire of [
    h => { h.menu.current = 'main'; }, // just changed screen, before the wipe installs it
    h => { h.menu._scr = {}; }, // same-name rebuild or old fading DOM
    h => { h.menu._modal = {}; },
    h => { h.gear.open = false; },
  ]) {
    const h = boot({ touch: true, landscape: true });
    retire(h);
    h.reset.emit('click', {});
    assert.equal(h.key(h.reset, 'Enter', 'Enter').defaultPrevented, true);
    assert.equal(h.writes(), 0);
    assert.equal(h.background(), 0);
    assert.equal(h.select.value, 'suction');
  }
});
