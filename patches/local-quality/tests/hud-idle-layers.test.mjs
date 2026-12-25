// Invisible looping HUD animations must not keep compositor layers alive.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from '../../loading-cache/vendor/acorn.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { adaptHudIdleLayers } from '../hud-idle-layers-adapter.mjs';
import { qualityIdentity } from '../adapter.mjs';

const SHIELD_REST_MS = Number(/const SHIELD_REST_MS = (\d+);/.exec(fs.readFileSync(new URL('../hud-idle-layers-adapter.mjs', import.meta.url), 'utf8'))[1]);

const read = rel => fs.readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8');
const built = rel => adaptBuildSource(rel, read(rel));

test('the composed styles remove exactly the boxes that are drawn at opacity 0', () => {
  const hud = built('styles/hud.css');
  const on = 'html:not(.iw-hud-idle-layers-off)';
  assert.ok(hud.includes(`${on} .iw-sq:not(.is-self) .iw-sq__you, ${on} .iw-shield.is-rest:not(.is-up) svg { display: none; }`));
  // The premises: hidden states are opacity 0 with nothing else making them visible.
  assert.match(hud, /\.iw-sq__you \{[^}]*opacity: 0;/);
  assert.deepEqual(hud.match(/[^\n{}]*\.iw-sq__you \{ opacity: 1; \}/g), ['.iw-sq.is-self .iw-sq__you { opacity: 1; }']);
  assert.match(hud, /\.iw-shield \{[^}]*opacity: 0;[^}]*transition: opacity \.3s, scale \.4s/);
  assert.ok(SHIELD_REST_MS >= 400, 'the ring must outlast the shield fade');
  assert.ok(JSON.stringify(qualityIdentity()).includes('hud-idle-layers-adapter.mjs'));
});

test('the shield ring turns while up and through its fade, and rests afterwards', () => {
  const code = built('src/ui/hud.js');
  assert.match(code, /class: 'iw-shield is-rest'/);
  const at = code.indexOf('if (inv !== L.inv) {');
  assert.ok(at > 0);
  const body = code.slice(at, code.indexOf('const costPct = ', at));
  parse('function f(){' + body + '}', { ecmaVersion: 'latest' });
  const timers = [];
  const classes = new Set(['is-rest']);
  const hud = { shield: { classList: { add: c => classes.add(c), remove: c => classes.delete(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } } };
  const step = Function('L', 'inv', 'setTimeout', body);
  const L = {};
  const run = inv => step.call(hud, L, inv, (fn, ms) => timers.push({ fn, ms }));
  const fire = () => timers.shift().fn();
  run(false); assert.equal(timers.length, 0, 'a ring that never turned is already at rest');
  assert.deepEqual([...classes], ['is-rest']);
  run(true); assert.deepEqual([...classes], ['is-up']);
  run(false); assert.deepEqual([...classes], [], 'still turning while it fades');
  assert.deepEqual(timers.map(t => t.ms), [SHIELD_REST_MS]);
  run(true); fire(); assert.deepEqual([...classes], ['is-up'], 'a new shield outlives the old rest');
  run(false); run(true); run(false); assert.equal(timers.length, 2);
  fire(); assert.deepEqual([...classes], [], 'only the last drop may stop the ring');
  fire(); assert.deepEqual([...classes], ['is-rest']);
  run(true); delete L.inv; run(false); fire();
  assert.deepEqual([...classes], ['is-rest'], 'a HUD state reset while up still comes to rest');
});

test('?iwHudIdleLayers=0 marks the document so the previous styles apply', () => {
  const code = built('src/ui/hud.js');
  const line = code.split('\n').find(l => l.includes('iwHudIdleLayers'));
  const run = search => { const c = []; Function('location', 'URLSearchParams', 'document', line)({ search }, URLSearchParams, { documentElement: { classList: { add: x => c.push(x) } } }); return c; };
  assert.deepEqual(run('?iwHudIdleLayers=0'), ['iw-hud-idle-layers-off']);
  assert.deepEqual(run(''), []);
  assert.deepEqual(run('?iwHudIdleLayers=1'), []);
  assert.throws(() => adaptHudIdleLayers('src/ui/hud.js', 'x', (c, b) => { if (!c.includes(b)) throw new Error('missing'); return c; }));
});
