// Kid form has no on-screen draining ink gauge, and moving HUD parts are not repainted every frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from '../../loading-cache/vendor/acorn.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { adaptHudLiveCost } from '../hud-live-cost-adapter.mjs';
import { qualityIdentity } from '../adapter.mjs';

const built = rel => adaptBuildSource(rel, fs.readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8'));
const hud = built('src/ui/hud.js'), hudCss = built('styles/hud.css'), mobile = built('src/core/mobile.js'), mobileCss = built('styles/mobile.css');
const ON = 'html:not(.iw-hud-live-layers-off)';
const method = (code, name, next) => { const a = code.indexOf(`\n  ${name}(`); assert.ok(a > 0, name); return code.slice(a, code.indexOf(next, a)); };

test('kid form shows no canister and no ring, but keeps the low-ink call and the squid-form tank', () => {
  assert.match(hudCss, /\.iw-tank:not\(\.is-swim\) \.iw-tank__cv \{ visibility: hidden; \}/);
  // Only the canvas is hidden: the call is its sibling, and a hidden box would break the size observer.
  assert.match(hud, /class: 'iw-tank' \}, this\.tankCanvas, h\('div', \{ class: 'iw-tank__low' \}, '[^']+'\)\)/);
  assert.match(hudCss, /\.iw-tank\.is-low \.iw-tank__low \{ opacity: 1;/);
  assert.match(method(hud, '_updTank', '  _s3TankTube('), /if \(swimTank\) this\._drawTank\(dt, sub, low, nosub\);/);
  for (const code of [mobile, mobileCss]) assert.doesNotMatch(code, /iwm-b__ink|--ink\b/);
  parse(hud, { ecmaVersion: 'latest', sourceType: 'module' }); parse(mobile, { ecmaVersion: 'latest', sourceType: 'module' });
  assert.ok(JSON.stringify(qualityIdentity()).includes('hud-live-cost-adapter.mjs'));
});

test('an unchanged frame writes nothing to the rapid-swing button, a change writes once', () => {
  const writes = [], classes = new Set();
  let hidden = false;
  const el = {
    get hidden() { return hidden; }, set hidden(v) { writes.push('hidden'); hidden = v; },
    classList: {
      contains: c => classes.has(c),
      toggle(c, on) { writes.push('toggle ' + c); if (on) classes.add(c); else classes.delete(c); },
      remove(c) { writes.push('remove ' + c); classes.delete(c); },
    },
  };
  const sync = Function(`return ({ ${method(mobile, '_syncBrushFireVisibility', '\n  _syncVisible(')} })._syncBrushFireVisibility`)();
  const self = { els: { brushFire: el }, editing: false, _brushEquipped: false, buttons: {}, _ptr: new Map() };
  const run = () => { writes.length = 0; sync.call(self); return [...writes]; };
  assert.deepEqual(run(), ['hidden', 'toggle is-hidden']);
  for (let i = 0; i < 3; i++) assert.deepEqual(run(), []);
  self._brushEquipped = true; assert.deepEqual(run(), ['hidden', 'toggle is-hidden']); assert.deepEqual(run(), []);
  assert.equal(hidden, false); assert.equal(classes.has('is-hidden'), false);
  classes.add('is-down'); self.buttons.brushFire = true; self._ptr.set(1, { id: 'brushFire' }); self._brushEquipped = false;
  assert.deepEqual(run(), ['hidden', 'toggle is-hidden', 'remove is-down']);
  assert.equal(self.buttons.brushFire, false); assert.equal(self._ptr.size, 0); assert.deepEqual(run(), []);
});

test('the ready glow fades the very shadow it used to grow into, on a layer of its own', () => {
  const old = /@keyframes iw-mk-ready \{ 50% \{ box-shadow: ([^;]+); \} \}/.exec(hudCss)[1];
  const glow = hudCss.slice(hudCss.indexOf(`${ON} .iw-mk.is-ready .iw-mk__tag::before {`)).split('}')[0];
  assert.ok(glow.includes(`box-shadow: ${old};`));
  assert.match(glow, /opacity: 0;/); assert.match(glow, /animation: iw-mk-glow 1s ease-in-out infinite;/);
  assert.match(hudCss, /@keyframes iw-mk-glow \{ 50% \{ opacity: 1; \} \}/);
  // Same period and easing as before; nothing else owns this pseudo-element.
  assert.match(hudCss, /\.iw-mk\.is-ready \.iw-mk__tag \{ animation: iw-mk-ready 1s ease-in-out infinite; \}/);
  assert.equal(hudCss.match(/\.iw-mk__tag::before/g).length, 1);
  assert.ok(hudCss.includes(`${ON} .iw-ret, ${ON} .iw-mk.is-off .iw-mk__arrow { will-change: transform; }`));
});

test('teammate tags change size in steps under 1 %', () => {
  const line = hud.split('\n').find(l => l.includes('const farCSS = '));
  const css = far => Function('far', line + 'return farCSS;')(far);
  const scale = v => 1 - v * .18, seen = new Set();
  for (let i = 0; i <= 1000; i++) { const v = +css(i / 1000); seen.add(v); assert.ok(Math.abs(scale(v) - scale(i / 1000)) <= .0046); }
  assert.equal(seen.size, 21); assert.equal(css(0), '0.00'); assert.equal(css(1), '1.00');
  assert.match(hudCss, /scale: calc\(1 - var\(--far, 0\) \* \.18\)/);
});

test('?iwHudLiveLayers=0 restores the previous layers only', () => {
  const line = hud.split('\n').find(l => l.includes('iwHudLiveLayers'));
  const run = search => { const c = []; Function('location', 'URLSearchParams', 'document', line)({ search }, URLSearchParams, { documentElement: { classList: { add: x => c.push(x) } } }); return c; };
  assert.deepEqual(run('?iwHudLiveLayers=0'), ['iw-hud-live-layers-off']); assert.deepEqual(run(''), []);
  assert.throws(() => adaptHudLiveCost('styles/mobile.css', 'x', c => c), /fire ring styles/);
});
