import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { adaptSource } from '../../splatoon3/adapter.mjs';
import { adaptTouchLayout } from '../../touch-layout/adapter.mjs';
import { adaptReliability } from '../../reliability/adapter.mjs';
import { adaptQualitySource } from '../adapter.mjs';
import { applyAimSettingsChange, migrateAimProfiles } from '../aim-profile.mjs';
import { notePausedWorldChange } from '../idle-resources.mjs';
import { normalizeViewSettings } from '../view-settings.mjs';
import { viabilityFixture } from './gyro-viability-fixture.mjs';

const rel = 'src/main.js';
const raw = readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8');
const source = adaptQualitySource(rel, adaptReliability(rel, adaptTouchLayout(rel, adaptSource(rel, raw))));
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}

async function gameFixture(t, gyro = false) {
  const h = await viabilityFixture({ permission: 'deferred' });
  t.after(h.close);
  // Stub only DOM styling; use real compose/mobile, sensor permissions, visibility and settings.
  h.m.root.style.setProperty = () => {};
  h.m._layoutAll = () => {};
  const G = { mode: 'match' }, writes = [], refreshed = [];
  const Game = vm.runInNewContext(`class Game {
    ${section('  _setSettings(partial) {', '\n  _applyAudioVolumes()')}
    ${section('  _onScreen(s) {', '\n  _playMusic(')}
    ${section('  _prepareGyro() {', '\n}\n\ninstallGame(Game);')}
  };Game`, {
    G, applyAimSettingsChange, notePausedWorldChange, normalizeViewSettings, t: x => x,
    saveJSON: (_key, data) => writes.push(!!data.gyro),
    prepareGyroStartup: h.prepare, startGyroStartup: h.start,
  });
  const game = new Game();
  Object.assign(game, {
    input: { mobile: h.m },
    settings: migrateAimProfiles({ gyro }),
    match: { state: 'playing', paused: true },
    menus: { current: 'settings', refreshSetting(key) { refreshed.push(key); } },
  });
  const show = name => { game.menus.current = name; game._onScreen(name); };
  const drain = async () => { for(let i = 0; i < 10; i++) await Promise.resolve(); };
  return { ...h, game, G, writes, refreshed, show, drain };
}

test('leaving Settings for an already-hidden Pause panel preserves the in-flight permission', async t => {
  const h = await gameFixture(t);
  h.show('settings');
  h.game._setSettings({ gyro: true });
  assert.equal(h.prompts.length, 1);
  h.show('pause');
  const stillPending = h.m.gyro.platformStatus.pending;
  assert.equal(h.listenerCount('deviceorientation'), 0, 'menus still do not listen to sensors');
  h.answers.shift()('granted');
  await h.drain();
  assert.deepEqual(h.writes, [true], 'a menu navigation must not reset the stored choice to off');
  assert.equal(stillPending, true);
  assert.equal(h.game.settings.gyro, true);
  assert.deepEqual(h.refreshed, []);
  assert.deepEqual(h.notices, []);
  assert.equal(h.listenerCount('deviceorientation'), 0);
  h.game.match.paused = false;
  h.show(null);
  assert.equal(h.m.gyro.enabled, true, 'closing the menu enables the granted aim');
  assert.equal(h.listenerCount('deviceorientation'), 1);
  assert.equal(h.prompts.length, 1);
});

test('preparing from the menu survives the hidden setup→loading/null screen updates', async t => {
  const h = await gameFixture(t, true);
  h.G.mode = 'menu';
  h.show('setup');
  const prepared = h.game._prepareGyro();
  assert.equal(h.prompts.length, 1);
  h.show('loading');
  h.show(null);
  assert.equal(h.m.gyro.platformStatus.pending, true);
  assert.equal(h.listenerCount('deviceorientation'), 0);
  h.G.mode = 'match';
  h.game.match = { state: 'intro', paused: false };
  h.show(null);
  const started = h.game._startGyro();
  h.answers.shift()('granted');
  assert.equal(await prepared, true);
  assert.equal(await started, true);
  assert.equal(h.prompts.length, 1);
  assert.equal(h.listenerCount('deviceorientation'), 1);
});

test('real denial is still reflected in the same settings outcome', async t => {
  const h = await gameFixture(t);
  h.show('settings');
  h.game._setSettings({ gyro: true });
  h.answers.shift()('denied');
  await h.drain();
  assert.equal(h.game.settings.gyro, false);
  assert.deepEqual(h.writes, [true, false]);
  assert.deepEqual(h.refreshed, ['gyro']);
  assert.match(h.notices[0], /denied/);
  assert.equal(h.listenerCount('deviceorientation'), 0);
});

test('covering live controls stops sensors and world resumes with no extra prompt', async t => {
  const h = await gameFixture(t, true);
  h.game.match.paused = false;
  h.show(null);
  const request = h.m.setGyro(true);
  h.answers.shift()('granted');
  assert.equal(await request, true);
  assert.equal(h.listenerCount('deviceorientation'), 1);
  h.game.match.paused = true;
  h.show('pause');
  assert.equal(h.listenerCount('deviceorientation'), 0);
  assert.equal(h.m.gyro.enabled, false);
  h.game.match.paused = false;
  h.show(null);
  assert.equal(h.listenerCount('deviceorientation'), 1);
  assert.equal(h.prompts.length, 1);
});

test('OS background still invalidates the pending grant, not the stored preference', async t => {
  const h = await gameFixture(t);
  h.show('settings');
  h.game._setSettings({ gyro: true });
  h.hide(true);
  h.answers.shift()('granted');
  await h.drain();
  assert.equal(h.m.gyro.platformStatus.pending, false);
  assert.equal(h.listenerCount('deviceorientation'), 0);
  assert.equal(h.game.settings.gyro, true);
  assert.deepEqual(h.writes, [true]);
  assert.deepEqual(h.notices, []);
});
