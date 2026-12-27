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
  // Touch screens already show a steady glow and only switch the pulse off.
  assert.equal(hudCss.match(/\.iw-mk__tag::before/g).length, 2);
  assert.ok(hudCss.includes('html.iw-touch-ui .iw-hud .iw-mk.is-ready .iw-mk__tag::before { content: none; }'));
  assert.match(mobileCss, /html\.iw-touch-ui \.iw-hud \.iw-mk\.is-ready \.iw-mk__tag \{ animation: none; box-shadow: [^}]*0 0 12px 3px var\(--c\); \}/);
  assert.ok(hudCss.includes(`${ON} .iw-ret, ${ON} .iw-mk.is-off .iw-mk__arrow { will-change: transform; }`));
});

test('a roster icon stops flashing when its special is used or its player is splatted', () => {
  const squads = method(hud, '_updSquads', '\n  _buildReticle(');
  const from = squads.indexOf("el.classList.toggle('is-ready'"), code = squads.slice(from, squads.indexOf("el.classList.toggle('is-self'", from));
  const flash = squads.split('\n').find(l => l.includes("this._restart(el, 'is-readyflash')"));
  const classes = new Set(), el = { classList: { add: c => classes.add(c), remove: c => classes.delete(c), toggle: (c, on) => on ? classes.add(c) : classes.delete(c) } };
  const run = Function('el', 'p', 'wasReady', code + flash), self = { _restart: (e, c) => e.classList.add(c) };
  let was = false;
  const step = (specialReady, alive) => { run.call(self, el, { specialReady, alive }, was); was = specialReady; return [...classes].sort(); };
  assert.deepEqual(step(false, true), []);
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(step(true, true), ['is-ready', 'is-readyflash']);
    assert.deepEqual(step(false, true), [], 'used');
  }
  step(true, true); assert.deepEqual(step(true, false), [], 'splatted'); assert.deepEqual(step(true, true), ['is-ready'], 'back with the special kept');
});

test('what turns or bobs in the roster carries no filter or mask of its own', () => {
  const rules = sel => [...hudCss.matchAll(/([^{}\n]+)\{([^{}]*)\}/g)].filter(r => r[1].trim() === sel).map(r => r[2]);
  const spark = '.iw-sq__spark', you = '.iw-sq__you', body = (sel, prop) => new RegExp(`(?:^|[;\\s])${prop}: ([^;]+);`).exec(rules(sel).join(' '))?.[1];
  assert.deepEqual([body(`${ON} ${spark}`, 'background'), body(`${ON} ${spark}`, 'mask'), body(`${ON} ${you}`, 'filter')], ['none', 'none', 'none']);
  // The same picture, drawn once inside the box.
  for (const prop of ['background', 'mask']) assert.equal(body(`${ON} ${spark}::before`, prop), body(spark, prop), prop);
  assert.equal(body(`${ON} ${you}::before`, 'filter'), body(you, 'filter'));
  for (const prop of ['border', 'border-bottom']) assert.equal(body(`${ON} ${you}::before`, prop), body(you, prop), prop);
  assert.ok(hudCss.includes('html.iw-touch-ui:not(.iw-hud-live-layers-off) .iw-hud .iw-sq:is(.is-ready, .is-readyflash) .iw-sq__badge { animation: none; will-change: auto; }'));
});

test('an off-screen marker fades its two parts to the same strength as before', () => {
  const at = sel => { const r = hudCss.split('\n').find(l => l.startsWith(sel + ' {')); return far => Function('return ' + /opacity: (?:calc\((.+)\)|([\d.]+));/.exec(r).slice(1).find(Boolean).replace(/var\(--far, 0\)/g, far))(); };
  const group = at('.iw-mk'), tagWas = at('.iw-mk.is-off .iw-mk__tag');
  const off = at(`${ON} .iw-mk.is-off`), tag = at(`${ON} .iw-mk.is-off .iw-mk__tag`), arrow = at(`${ON} .iw-mk.is-off .iw-mk__arrow`);
  for (const far of [0, .3, 1]) { assert.equal(off(far), 1); assert.ok(Math.abs(tag(far) - group(far) * tagWas(far)) < 1e-9); assert.ok(Math.abs(arrow(far) - group(far)) < 1e-9); }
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

test('HUD parts have small layers, and the full-screen veils are not drawn until used', () => {
  const SMALL = 'html:not(.iw-hud-small-layers-off)';
  const rule = hudCss.split('\n').find(l => l.startsWith(`${SMALL} .iw-hud :is(`));
  assert.match(rule, /\{ will-change: transform; \}$/);
  for (const part of ['.iw-turf', '.iw-prompt', '.iw-hud__top', '.iw-mk', '.iw-tank']) assert.ok(rule.includes(part), part);
  // The fade out still shows: the veil is hidden only after it.
  assert.ok(hudCss.includes(`${SMALL} .iw-scope:not(.is-used) { visibility: hidden; transition: opacity 85ms ease-out, visibility 0s 85ms; }`));
  assert.ok(hudCss.includes(`${SMALL} .iw-map-dim:not(.is-on) { visibility: hidden; transition: opacity .25s, visibility 0s .25s; }`));
  assert.match(hudCss, /\.iw-scope \{[^}]*transition: ?opacity \.085s ease-out/); assert.match(hudCss, /\.iw-map-dim \{[^}]*transition: ?opacity \.25s/);
  assert.match(hud, /this\.scopeMask\.style\.opacity = scope\.toFixed\(3\);\s+this\.scopeMask\.classList\.toggle\('is-used', scope > 0\);/);
  const line = hud.split('\n').find(l => l.includes('iwHudSmallLayers'));
  const run = search => { const c = []; Function('location', 'URLSearchParams', 'document', line)({ search }, URLSearchParams, { documentElement: { classList: { add: x => c.push(x) } } }); return c; };
  assert.deepEqual(run('?iwHudSmallLayers=0'), ['iw-hud-small-layers-off']); assert.deepEqual(run(''), []);
});

test('teammate markers move by whole device pixels, never more than half of one off', () => {
  const at = hud.indexOf('const dp = globalThis.devicePixelRatio'), code = hud.slice(at, hud.indexOf('\n', hud.indexOf('translate3d(', at)));
  for (const dpr of [1, 2, 3]) {
    const move = (x, y) => { const el = { style: {} }; Function('globalThis', 'el', 'm', code)({ devicePixelRatio: dpr }, el, { x, y }); return /^translate3d\(([-\d.]+)px,([-\d.]+)px,0\)$/.exec(el.style.transform).slice(1).map(Number); };
    for (let i = -50; i < 400; i++) { const [x, y] = move(i * .173, i * 1.91); for (const [v, want] of [[x, i * .173], [y, i * 1.91]]) {
      assert.ok(Math.abs(v * dpr - Math.round(v * dpr)) < .002); assert.ok(Math.abs(v - want) <= .5 / dpr + .001); } }
  }
});

test('the cheer and team signal buttons are written only when they appear or disappear', () => {
  const src = rel => fs.readFileSync(new URL('../../splatoon3/runtime/' + rel, import.meta.url), 'utf8');
  const count = (code, args) => { let hidden = true, writes = 0; const el = { get hidden() { return hidden; }, set hidden(v) { writes++; hidden = v; } };
    const run = Function(...Object.keys(args(el, false)), code); const step = show => run(...Object.values(args(el, show)));
    for (let i = 0; i < 4; i++) step(false); assert.equal(writes, 0); for (let i = 0; i < 4; i++) step(true); assert.deepEqual([writes, hidden], [1, false]); step(false); assert.deepEqual([writes, hidden], [2, true]); };
  const signals = /  const off = !touch[^\n]+\n  if \(box\.hidden !== off\)[^\n]+/.exec(src('team-signals.mjs'))[0];
  count(signals, (box, show) => ({ box, touch: show, hud: { _visible: true }, me: {}, G: {} }));
  const cheer = /const me=G\.match\?\.local;(const off=.+_catalogueCheer\.hidden=off;)\}/.exec(src('catalogue.mjs'))[1];
  const me = { alive: true, team: 0, specialActive: { id: 'booyahBomb' } };
  count(`(function(){${cheer}}).call(self)`, (el, show) => ({ self: { _catalogueCheer: el, _visible: show }, me, G: { actors: [me] } }));
});
