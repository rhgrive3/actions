import { workerOwnerDeps } from './match-worker-vm-deps.mjs';
import {createWorkerAimSettingsDelta} from '../runtime/match-aim-settings.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { boot, composed } from '../../reliability/tests/pause-fixture.mjs';
import * as bridge from '../runtime/match-bridge.mjs';

const code = readFileSync(new URL('../runtime/match-owner.mjs', import.meta.url), 'utf8')
  .replace(/^import [^;]+;/gm, '').replaceAll('export function', 'function').replaceAll('export const', 'const')
  .replace('import.meta.url', JSON.stringify('https://example.invalid/patches/splatoon3/runtime/match-owner.mjs'));

async function prefix({ phase = 'playing', verify = false, ready = true } = {}) {
  const h = await boot();
  h.m.state = phase;
  h.G.game = h.game;
  let thread, owns = true, settled = 0;
  const make = vm.runInNewContext(code + '\nprepare;', {
    ...workerOwnerDeps,
    ...bridge,createWorkerAimSettingsDelta, URL, performance, structuredClone, clearTimeout, setTimeout,
    Worker: class {
      constructor() { thread = this; }
      terminate() { this.stopped = true; }
    },
    createSmoother: () => ({ settle() { settled++; } }),
    on: () => () => {}, console: { warn() {} },
  });
  const pending = make(h.game, h.G, h.m, { current: () => owns }, verify ? 'verify' : '1');
  if (ready) { thread.onmessage({ data: { type: 'ready' } }); await pending; }
  return { ...h, thread, settled: () => settled, retire: () => { owns = false; }, async fail() {
    thread.onerror({ message: 'simulated Worker fault', filename: 'fixture', lineno: 1 });
    await pending;
    assert.equal(thread.stopped, true);
  } };
}

for (const phase of ['playing', 'finish']) test(`stopped Worker in ${phase} keeps an exit and refuses resume`, async () => {
  const h = await prefix({ phase });
  const time = h.m.time;
  await h.fail();
  assert.equal(h.m.paused, true);
  assert.equal(h.m.state, phase);
  assert.equal(h.m.result, undefined, 'no result may be guessed after the owner stops');
  assert.equal(h.menus.current, 'pause', 'must be able to leave the interrupted match');
  h.game.resume();
  assert.equal(h.menus.current, 'pause', 'direct resume cannot hide recovery');
  h.menus._resume();
  assert.equal(h.menus.current, 'pause', 'Escape/B must not dismiss recovery');
  const src = composed('src/ui/menus.js', true);
  const at = src.indexOf('  _scr_pause() {');
  const stop = src.indexOf('    const tilts = ', at);
  const buildItems = vm.runInNewContext('function build() {' +
    src.slice(at + '  _scr_pause() {'.length, stop) + 'return items;} build;', {
    G: h.G, GLYPHS: {}, safeCall: fn => fn(),
  });
  let rematches = 0;
  h.menus.api.rematch = () => { rematches++; };
  const row = buildItems.call(h.menus)[0];
  assert.equal(row.id, 'rematch');
  assert.equal(rematches, 0, 'never restart automatically');
  row.accept();
  assert.equal(rematches, 1);
  h.game.match = h.G.match = {};
  row.accept();
  assert.equal(rematches, 1, 'retired recovery action cannot touch the next match');
  assert.equal(h.m.time, time);
});

test('a stopped Worker refreshes only an open Pause panel or fills a missing one', async () => {
  for (const [entry, target] of [['pause', 'pause'], [null, 'pause'], ['settings', 'settings']]) {
    const h = await prefix();
    h.m.paused = true;
    h.menus.show(entry);
    const calls = [];
    const show = h.menus.show;
    h.menus.show = function (...args) { calls.push(args); return show.apply(this, args); };
    await h.fail();
    assert.equal(h.menus.current, target);
    assert.deepEqual(calls.map(([name, opts]) => [name, !!opts?.force]),
      entry === 'settings' ? [] : [['pause', entry === 'pause']]);
  }
});

for (const phase of ['judge', 'results']) test(`committed ${phase} stays with its existing UI owner`, async () => {
  const h = await prefix({ phase });
  h.m.result = { winner: 0, coverage: [.41, .39] };
  h.menus.show(phase === 'results' ? 'results' : null);
  const owned = h.m.result;
  const menu = h.menus.current;
  await h.fail();
  assert.strictEqual(h.m.result, owned);
  assert.equal(h.m.state, phase);
  assert.equal(h.m.paused, false);
  assert.equal(h.menus.current, menu);
});

test('a stale Worker failure cannot pause a pending restart or a replacement Match', async () => {
  const h = await prefix();
  h.retire();
  await h.fail();
  assert.equal(h.m.paused, false, 'the old flow no longer owns the outgoing match');
  assert.equal(h.menus.current, null);
  const g = await prefix();
  const replacement = { state: 'playing', paused: false };
  g.G.match = replacement;
  await g.fail();
  assert.equal(g.settled(), 0, 'do not settle old frames into a replacement world');
  assert.equal(g.game.match.paused, false);
  assert.equal(g.menus.current, null);
});

test('quiet fallback before readiness and Verify never turn into terminal recovery UI', async () => {
  for (const o of [{ ready: false }, { verify: true }]) {
    const h = await prefix(o);
    await h.fail();
    assert.equal(h.m.paused, false);
    assert.equal(h.menus.current, null);
    assert.equal(h.m._simulationOwner, undefined);
  }
});
