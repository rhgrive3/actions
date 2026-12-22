import test from 'node:test';
import assert from 'node:assert/strict';
import { createGearLayout } from '../runtime/gear-layout.mjs';

// Portable DOM stand-in: real browser geometry/interaction is checked separately.
function documentFixture() {
  class Element {
    constructor(tag) {
      this.tag = tag; this.children = []; this.dataset = {}; this.attrs = {};
      this.className = ''; this.listeners = {}; this.textContent = '';
      this.classList = {
        contains: c => this.className.split(/\s+/).includes(c),
        add: c => { if (!this.classList.contains(c)) this.className += ' ' + c; },
        toggle: (c, on) => {
          if (on) this.classList.add(c);
          else this.className = this.className.split(/\s+/).filter(x => x !== c).join(' ');
        },
      };
    }
    append(...items) { for (const e of items) { this.children.push(e); e.parentElement = this; } }
    setAttribute(key, value) { this.attrs[key] = String(value); }
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
    change() { for (const fn of this.listeners.change || []) fn({ target: this }); }
    querySelectorAll(selector) {
      const matches = e => selector.startsWith('.') ? e.classList.contains(selector.slice(1)) : e.tag === selector;
      const result = [];
      const visit = e => { if (matches(e)) result.push(e); for (const child of e.children) visit(child); };
      for (const child of this.children) visit(child);
      return result;
    }
  }
  const document = { createElement: tag => new Element(tag) };
  const details = document.createElement('details');
  const writes = [];
  const fields = Array.from({ length: 3 }, (_, piece) => {
    const field = document.createElement('fieldset');
    for (let slot = 0; slot < 4; slot++) {
      const row = document.createElement('label');
      const select = document.createElement('select');
      select.value = 'none';
      for (const [id, name] of [['none', 'なし'], ['runSpeed', 'ヒト移動速度アップ'], ['inkRecovery', 'インク回復力アップ']]) {
        const option = document.createElement('option'); option.value = id; option.textContent = name; select.append(option);
      }
      select.addEventListener('change', () => writes.push([piece, slot, select.value]));
      row.append(select); field.append(row);
    }
    details.append(field);
    return field;
  });
  return { document, details, fields, writes };
}

test('gear workspace keeps category cards, shelf and detail hosts around the original three direct fieldsets', () => {
  const f = documentFixture();
  const layout = createGearLayout(f.document, { fields: f.fields });
  assert.equal(layout.fields, f.fields);
  assert.deepEqual(f.details.children, f.fields);
  assert.equal(f.details.querySelectorAll('select').length, 12);
  assert.equal(layout.root.querySelectorAll('.s3-gear__tab').length, 3);
  assert.equal(layout.root.querySelectorAll('.s3-gear__choices')[0], layout.choices);
  assert.equal(layout.root.querySelectorAll('.s3-gear__detail')[0], layout.detail);
  assert.equal(layout.root.querySelectorAll('.s3-gear__status')[0], layout.status);
  assert.equal(layout.status.attrs.role, 'status');
  assert.deepEqual(layout.tabs.map(t => t.dataset.pieceKind), ['head', 'clothes', 'shoes']);
  for (let i = 0; i < 3; i++) {
    const tab = layout.tabs[i], field = f.fields[i];
    assert.equal(tab.attrs.role, 'tab');
    assert.equal(tab.attrs['aria-controls'], field.id);
    assert.equal(field.attrs['aria-labelledby'], tab.id);
    assert.equal(field.attrs.role, 'tabpanel');
    assert.equal(tab.attrs['aria-selected'], String(!i));
    assert.equal(tab.tabIndex, i ? -1 : 0);
    assert.equal(field.hidden, !!i);
    assert.equal(tab.querySelectorAll('.s3-gear__tab-power').length, 4);
  }
  assert.equal(f.writes.length, 0, 'rendering the UI cannot equip gear');
});

test('equipped badges follow the canonical selects without additional writes or changing unselected pieces', () => {
  const f = documentFixture(), layout = createGearLayout(f.document, { fields: f.fields });
  const select = f.fields[1].querySelectorAll('select')[2];
  const chips = layout.tabs[1].querySelectorAll('.s3-gear__tab-power');
  assert.equal(chips[2].dataset.ability, 'none');
  select.value = 'inkRecovery';
  assert.equal(chips[2].dataset.ability, 'none', 'only confirmed changes update equipment display');
  select.change();
  assert.deepEqual(f.writes, [[1, 2, 'inkRecovery']]);
  assert.equal(chips[2].dataset.ability, 'inkRecovery');
  assert.equal(chips[2].dataset.group, 'ink');
  assert.equal(chips[2].title, 'インク回復力アップ');
  assert.ok(chips[2].textContent.length > 0);
  assert.equal(chips[0].dataset.ability, 'none');
  assert.equal(layout.tabs[0].querySelectorAll('.s3-gear__tab-power')[2].dataset.ability, 'none');
  assert.equal(layout.tabs[1].attrs['aria-label'], 'フク');
  assert.match(layout.tabs[1].attrs['aria-description'], /インク回復力アップ/);
});

test('screen re-entry creates distinct accessible tab/fieldset IDs and no fictional equipment', () => {
  const a = documentFixture(), b = documentFixture();
  const first = createGearLayout(a.document, { fields: a.fields });
  const next = createGearLayout(b.document, { fields: b.fields });
  assert.equal(new Set([...first.tabs, ...first.fields, ...next.tabs, ...next.fields].map(x => x.id)).size, 12);
  assert.equal(first.choices.children.length, 0);
  assert.equal(next.choices.children.length, 0);
  assert.throws(() => createGearLayout(a.document, { fields: a.fields.slice(0, 2) }), /three canonical/);
});
