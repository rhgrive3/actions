import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { adaptBuildSource } from '../inkwave-source-composition.mjs';

const raw = fs.readFileSync(new URL('../../inkwave-public/src/core/mobile.js', import.meta.url), 'utf8');
const composed = adaptBuildSource('src/core/mobile.js', raw);
const storage = composed.indexOf('function saveLayout(');
const installer = composed.indexOf('function installTouchLayout(');
const installed = composed.indexOf('\ninstallTouchLayout(MobileInput, CONTROLS);', installer);
assert(storage >= 0 && installer > storage && installed > installer);

function fixture({ lang = 'en', fail = false } = {}) {
  const saved = new Map(), toasts = [];
  const localStorage = { setItem(key, value) {
    if (fail) throw new DOMException('storage disabled', 'SecurityError');
    saved.set(key,value);
  }};
  const code = composed.match(/^const LAYOUT_KEY = .+;$/m)[0] + '\n'
    + composed.slice(storage, composed.indexOf('\n\nexport class ', storage)) + '\n'
    + composed.slice(installer, installed) + '\ninstallTouchLayout(MobileInput, {});';
  class MobileInput { _layoutAll() { this.relayouts = (this.relayouts || 0) + 1; } }
  vm.runInNewContext(code, { MobileInput, localStorage, document: { documentElement: { lang } } });
  const mobile = Object.assign(new MobileInput(), {layout: {}, editing: false});
  const menus = {
    _modal: null,
    _openModal(options) { this._modal = { options, classList: { add() {} }, setAttribute() {} }; },
    _closeModal() { this._modal = null; },
    toast(message) { toasts.push(message); },
  };
  mobile.offerLayout(menus);
  assert(menus._modal);
  return { mobile, menus, toasts, saved };
}

test('storage denial leaves the first-run preset usable and reports it is for this session only', () => {
  for (const lang of ['ja', 'en']) {
    const { mobile, menus, toasts, saved } = fixture({ lang, fail: true });
    menus._modal.options.buttons[1].accept();
    assert.equal(mobile.layout.preset, 'three');
    assert.equal(mobile.relayouts, 1);
    assert.equal(saved.size, 0);
    assert.equal(menus._modal, null, 'storage denial cannot trap the player in setup');
    assert.equal(toasts.length, 1);
    assert.match(toasts[0], lang === 'ja' ? /今回だけ/ : /this session only/);
    mobile.offerLayout(menus);
    assert.equal(menus._modal, null, 'retain the usable choice for this session');
  }
});

test('either first-run preset still persists without a warning when browser storage works', () => {
  for (const [index,preset] of [[0,'two'],[1,'three']]) {
    const { mobile, menus, toasts, saved } = fixture();
    menus._modal.options.buttons[index].accept();
    assert.equal(mobile.layout.preset, preset);
    assert.equal(mobile.relayouts, 1);
    assert.deepEqual(JSON.parse(saved.get('inkwave.touchLayout')), { preset });
    assert.equal(menus._modal, null);
    assert.deepEqual(toasts, []);
    mobile.offerLayout(menus);
    assert.equal(menus._modal, null);
  }
});
