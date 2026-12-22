import test from 'node:test';
import assert from 'node:assert/strict';
import { createGearLayout } from '../runtime/gear-layout.mjs';
import { bindGearInteraction } from '../runtime/gear-interaction.mjs';
import { ABILITIES, abilityAllowed, abilityPoints, emptyLoadout, normalizeLoadout } from '../runtime/gear.mjs';
import { SPLATFEST_TEE } from '../runtime/clothing-gear.mjs';

// DOM contract fixture exercising the actual presentation modules. Browser
// pointer and layout verification is kept separate from this deterministic test.
function domFixture() {
  class MiniEvent {
    constructor(type, props = {}) { Object.assign(this, props); this.type = type; }
    stopPropagation() { this.stopped = true; }
    preventDefault() { this.defaultPrevented = true; }
  }
  const dataKey = name => name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  class Node {
    constructor(tag, doc) {
      this.tagName = tag.toUpperCase(); this.ownerDocument = doc;
      this.children = []; this.dataset = {}; this.attrs = {}; this.listeners = {};
      this.className = ''; this.textContent = ''; this.value = '';
      this.classList = {
        contains: value => this.className.split(/\s+/).includes(value),
        add: value => { if (!this.classList.contains(value)) this.className += ' ' + value; },
        toggle: (value, on) => {
          if (on) this.classList.add(value);
          else this.className = this.className.split(/\s+/).filter(x => x !== value).join(' ');
        },
      };
    }
    append(...children) {
      for (const child of children) { child.parentElement = this; this.children.push(child); }
    }
    replaceChildren(...children) {
      for (const child of this.children) child.parentElement = null;
      this.children = []; this.append(...children);
    }
    contains(node) {
      for (let n = node; n; n = n.parentElement) if (n === this) return true;
      return false;
    }
    get options() { return this.children.filter(n => n.tagName === 'OPTION'); }
    setAttribute(key, value) {
      this.attrs[key] = String(value);
      if (key.startsWith('data-')) this.dataset[dataKey(key)] = String(value);
    }
    getAttribute(key) { return this.attrs[key] ?? (key.startsWith('data-') ? this.dataset[dataKey(key)] : undefined); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    dispatchEvent(event) {
      event.target ||= this;
      for (const fn of this.listeners[event.type] || []) fn(event);
      if (event.bubbles && !event.stopped) this.parentElement?.dispatchEvent(event);
      return !event.defaultPrevented;
    }
    click() {
      if (!this.disabled) this.dispatchEvent(new MiniEvent('click', { bubbles: true }));
    }
    focus() {
      this.ownerDocument.activeElement = this;
      this.dispatchEvent(new MiniEvent('focus'));
      this.dispatchEvent(new MiniEvent('focusin', { bubbles: true }));
    }
    scrollIntoView() {}
    matches(selector) {
      const tag = selector.match(/^[a-z]+/i)?.[0];
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      for (const [, cls] of selector.matchAll(/\.([\w-]+)/g)) if (!this.classList.contains(cls)) return false;
      for (const [, attr, value] of selector.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)) {
        const val = this.getAttribute(attr);
        if (val === undefined || value !== undefined && val !== value) return false;
      }
      return true;
    }
    closest(selector) {
      for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node;
      return null;
    }
    querySelectorAll(selector) {
      return this.children.flatMap(c => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }
  const doc = { defaultView: { Event: MiniEvent }, createElement: tag => new Node(tag, doc) };
  doc.head = doc.createElement('head');
  return { doc, MiniEvent };
}
function fixture(menus, loaded = emptyLoadout()) {
  const { doc, MiniEvent } = domFixture();
  const owner = doc.createElement('details');
  owner.className = 's3-gear'; owner.open = true;
  owner.append(doc.createElement('summary'));
  const writes = [], model = normalizeLoadout(loaded);
  const fields = model.map((part, p) => {
    const field = doc.createElement('fieldset');
    for (let s = 0; s < 4; s++) {
      const row = doc.createElement('label'), select = doc.createElement('select');
      for (const [id, name] of Object.entries(ABILITIES)) {
        if (!abilityAllowed(id, p, s, id === 'abilityDoubler' ? SPLATFEST_TEE : part.item)) continue;
        const option = doc.createElement('option'); option.value = id; option.textContent = name;
        select.append(option);
      }
      select.value = s === 0 ? part.main : part.subs[s - 1];
      select.addEventListener('change', () => {
        writes.push([p, s, select.value]);
        if (s === 0) {
          part.main = select.value;
          if (part.main === 'abilityDoubler') part.item = SPLATFEST_TEE;
        } else part.subs[s - 1] = select.value;
      });
      row.append(select); field.append(row);
    }
    return field;
  });
  owner.append(...fields);
  const layout = createGearLayout(doc, { fields });
  owner.append(layout.root);
  const screen = { el: owner, onNav: dir => dir === 'alt' };
  if (menus) menus._scr = screen;
  const controller = bindGearInteraction(layout, { menus, screen, abilityPoints });
  const card = id => layout.choices.querySelector('[data-ability="' + id + '"]');
  const select = (p, s) => fields[p].querySelectorAll('select')[s];
  const slot = s => layout.detail.querySelector('[data-gear-slot="' + s + '"]');
  return { doc, MiniEvent, owner, fields, layout, screen, writes, model, controller, card, select, slot,
    confirm: layout.detail.querySelector('.s3-gear__confirm'), cancel: layout.detail.querySelector('.s3-gear__cancel') };
}
function menuFixture() {
  const binds = new Map();
  return {
    binds,
    _bind(el, opts) { binds.set(el, opts); },
    _setFocus(el) { this._focus = el; this._scr.onFocus?.(el); },
    navigateFocus(el) { this._navFocus = true; this._setFocus(el); this._navFocus = false; },
  };
}

test('browse alone is read-only; explicit confirmation or repeat click commits exactly once', () => {
  const f = fixture();
  assert.equal(f.confirm.disabled, true);
  f.card('runSpeed').click();
  assert.deepEqual(f.controller.getState(), { piece: 0, slot: 0, preview: 'runSpeed' });
  assert.equal(f.card('runSpeed').classList.contains('is-preview'), true);
  assert.equal(f.card('none').classList.contains('is-equipped'), true);
  assert.equal(f.select(0, 0).value, 'none');
  assert.deepEqual(f.writes, []);
  f.cancel.click();
  assert.equal(f.controller.getState().preview, null);
  assert.deepEqual(f.writes, []);
  f.card('runSpeed').click();
  f.confirm.click();
  assert.deepEqual(f.writes, [[0, 0, 'runSpeed']]);
  assert.equal(f.card('runSpeed').classList.contains('is-equipped'), true);
  assert.equal(f.card('runSpeed').classList.contains('is-preview'), false);
  assert.equal(f.confirm.disabled, true);
  f.card('runSpeed').click();
  assert.equal(f.writes.length, 1);
  f.card('inkRecovery').click(); f.card('inkRecovery').click();
  assert.deepEqual(f.writes, [[0, 0, 'runSpeed'], [0, 0, 'inkRecovery']]);
  assert.equal(f.model[0].main, 'inkRecovery');
});
test('category and slot selection discard previews and expose only canonical options', () => {
  const f = fixture();
  f.card('comeback').click();
  f.layout.tabs[2].click();
  assert.equal(f.controller.getState().preview, null);
  assert.deepEqual(f.fields.map(x => x.hidden), [true, true, false]);
  assert.equal(f.layout.root.dataset.piece, '2');
  assert.deepEqual(f.layout.tabs.map(t => t.getAttribute('aria-selected')), ['false', 'false', 'true']);
  assert.equal(f.card('comeback'), null);
  assert.ok(f.card('objectShredder'));
  f.card('objectShredder').click();
  f.slot(1).click();
  assert.equal(f.controller.getState().slot, 1);
  assert.equal(f.controller.getState().preview, null);
  assert.equal(f.card('objectShredder'), null);
  f.card('runSpeed').click(); f.confirm.click();
  assert.deepEqual(f.writes, [[2, 1, 'runSpeed']]);
  f.layout.tabs[1].click(); f.slot(0).click();
  f.card('abilityDoubler').click(); f.confirm.click();
  f.slot(2).click(); f.card('runSpeed').click(); f.confirm.click();
  assert.equal(f.model[1].item, SPLATFEST_TEE);
  assert.equal(abilityPoints(f.model).runSpeed, 9);
});
test('native selects remain authoritative and synchronize selected card and equipped badges', () => {
  const f = fixture();
  f.card('inkSaverSub').click();
  f.select(0, 0).value = 'runSpeed';
  f.select(0, 0).dispatchEvent(new f.MiniEvent('change', { bubbles: true }));
  assert.deepEqual(f.writes, [[0, 0, 'runSpeed']]);
  assert.equal(f.controller.getState().preview, null);
  assert.equal(f.card('runSpeed').classList.contains('is-equipped'), true);
  assert.equal(f.layout.tabs[0].querySelector('[data-slot="0"]').dataset.ability, 'runSpeed');
});
test('spatial/gamepad acceptance, gear tab routing, native defaults and re-entry are screen-owned', () => {
  const menus = menuFixture(), f = fixture(menus);
  const initial = f.card('runSpeed');
  menus.navigateFocus(initial);
  assert.equal(f.controller.getState().preview, 'runSpeed');
  assert.deepEqual(f.writes, []);
  menus.binds.get(initial).accept();
  assert.deepEqual(f.writes, [[0, 0, 'runSpeed']]);
  assert.equal(f.screen.onNav('tab_next'), true);
  assert.equal(f.controller.getState().piece, 1);
  f.slot(2).click();
  const tabEvent = new f.MiniEvent('keydown', { bubbles: true, key: 'Tab' });
  f.card('runSpeed').dispatchEvent(tabEvent);
  assert.equal(tabEvent.stopped, true);
  assert.equal(tabEvent.defaultPrevented, undefined);
  const stale = f.card('runSpeed');
  stale.click(); assert.equal(f.controller.getState().preview, 'runSpeed');
  assert.equal(f.screen.onNav('back'), true);
  assert.equal(f.controller.getState().preview, null);
  f.screen.destroy();
  stale.click(); stale.click();
  assert.equal(f.writes.length, 1, 'leaving screen cannot commit old card');
  const reopened = fixture(menus, f.model);
  assert.deepEqual(reopened.controller.getState(), { piece: 1, slot: 2, preview: null });
  assert.equal(reopened.select(0, 0).value, 'runSpeed');
  menus.navigateFocus(reopened.owner.querySelector('summary'));
  assert.equal(reopened.screen.onNav('back'), true);
  assert.equal(reopened.owner.open, false);
});

test('folding synchronously discards preview and closed cards cannot commit', () => {
  const menus = menuFixture(), f = fixture(menus);
  const summary = f.owner.querySelector('summary');
  f.card('runSpeed').click();
  assert.equal(f.controller.getState().preview, 'runSpeed');
  // Native summary activation precedes the browser's default action. Do not
  // wait for the asynchronous (and possibly coalesced) toggle event.
  summary.click(); f.owner.open = false;
  assert.equal(f.controller.getState().preview, null);
  assert.equal(f.confirm.disabled, true);
  f.card('runSpeed').click();
  menus.binds.get(f.card('runSpeed')).accept();
  assert.deepEqual(f.writes, []);
  summary.click(); f.owner.open = true;
  f.card('runSpeed').click();
  assert.equal(f.controller.getState().preview, 'runSpeed');
  assert.deepEqual(f.writes, [], 'first tap after reopening only previews');

  // A closed panel is rejected even if no toggle event has been delivered.
  f.owner.open = false;
  menus.binds.get(f.confirm).accept();
  assert.deepEqual(f.writes, []);
  assert.equal(f.controller.getState().preview, null);
  menus.binds.get(summary).accept();
  assert.equal(f.owner.open, true, 'gamepad can open the summary');
  f.card('runSpeed').click();
  assert.equal(f.controller.getState().preview, 'runSpeed');
  menus.binds.get(summary).accept();
  assert.equal(f.owner.open, false);
  assert.equal(f.controller.getState().preview, null);
  menus.binds.get(summary).accept();
  assert.equal(f.owner.open, true);
  f.card('runSpeed').click(); f.confirm.click();
  assert.deepEqual(f.writes, [[0, 0, 'runSpeed']]);
});

test('explicit keyboard grid movement previews without saving, then native acceptance commits', () => {
  const f = fixture();
  const cards = f.layout.choices.querySelectorAll('.s3-gear__choice');
  const index = cards.indexOf(f.card('none'));
  const next = cards[index + 1] || cards[index - 1];
  const arrow = new f.MiniEvent('keydown', { bubbles: true, key: cards[index + 1] ? 'ArrowRight' : 'ArrowLeft' });
  f.card('none').focus();
  f.card('none').dispatchEvent(arrow);
  assert.equal(arrow.defaultPrevented, true);
  assert.equal(arrow.stopped, true);
  assert.equal(f.doc.activeElement, next);
  assert.equal(f.controller.getState().preview, next.dataset.ability);
  assert.equal(f.card('none').getAttribute('aria-label'), 'なし、この枠に装備中');
  assert.match(next.getAttribute('aria-label'), /候補・未装備$/);
  assert.deepEqual(f.writes, []);
  const enter = new f.MiniEvent('keydown', { bubbles: true, key: 'Enter' });
  next.dispatchEvent(enter);
  assert.equal(enter.stopped, true);
  assert.equal(enter.defaultPrevented, undefined, 'native button Enter default remains');
  next.click(); // simulate the browser default native button activation
  assert.deepEqual(f.writes, [[0, 0, next.dataset.ability]]);
  assert.match(next.getAttribute('aria-label'), /この枠に装備中$/);
});

test('only trusted portrait touch summary opening reveals the workbench after layout and revalidates ownership', () => {
  const menus = menuFixture(), f = fixture(menus);
  const summary = f.owner.querySelector('summary');
  const callbacks = [], reveals = [];
  f.doc.defaultView.requestAnimationFrame = fn => callbacks.push(fn);
  f.doc.defaultView.matchMedia = () => ({ matches: true });
  f.layout.root.scrollIntoView = opts => reveals.push(opts);
  function opening(props = {}) {
    f.owner.open = false;
    summary.dispatchEvent(new f.MiniEvent('click', { bubbles: true, isTrusted: true, pointerType: 'touch', ...props }));
    f.owner.open = true;
  }
  opening();
  assert.equal(callbacks.length, 1);
  assert.deepEqual(reveals, []);
  callbacks.shift()();
  assert.deepEqual(reveals, [{ block: 'start', inline: 'nearest', behavior: 'auto' }]);
  opening({isTrusted:false});
  opening({pointerType:'mouse'});
  assert.equal(callbacks.length, 0, 'programmatic/desktop does not reveal');
  f.doc.defaultView.matchMedia = () => ({ matches: false });
  opening();
  assert.equal(callbacks.length, 0, 'landscape does not reveal');
  f.doc.defaultView.matchMedia = () => ({ matches: true });
  opening();
  f.owner.open = false;
  callbacks.shift()();
  assert.equal(reveals.length, 1, 'closed before paint skips reveal');
  opening();
  f.screen.destroy();
  callbacks.shift()();
  assert.equal(reveals.length, 1, 'destroyed screen never scrolls');
});

test('装備札から別部位やセットに移ると未確定の候補を破棄し部位の表示を同期する', () => {
  const f = fixture(menuFixture());
  f.card('runSpeed').click();
  f.screen._openGearPiece(2);
  assert.deepEqual(f.fields.map(field => field.hidden), [true, true, false]);
  assert.equal(f.controller.getState().preview, null);
  f.card('runSpeed').click();
  f.screen._openGearPiece(-1);
  assert.equal(f.controller.getState().preview, null);
  assert.deepEqual(f.writes, []);
});
