import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import * as aim from '../aim-profile.mjs';
import { initialGyroDefaults } from '../gyro-permission.mjs';
import { normalizeViewSettings } from '../view-settings.mjs';
import { legacyPadToS3 } from '../../splatoon3/runtime/pad-sensitivity.mjs';
import { sanitizeSettings, sanitizeSettingsChange } from '../../../inkwave-public/src/core/save-validation.mjs';
import { DEFAULT_SETTINGS, QUALITY } from '../../../inkwave-public/src/config.js';

function compose(rel) {
  const source = fs.readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8');
  return adaptBuildSource(rel, source);
}
function slice(source, start, end) {
  const first = source.indexOf(start), last = source.indexOf(end, first + start.length);
  assert.ok(first >= 0 && last > first, start);
  return source.slice(first, last);
}
const main = compose('src/main.js');
const menus = compose('src/ui/menus.js');

function tab(storage, audio = []) {
  const boot = slice(main, '    this.mobile = G.mobile = deviceProfile();', '    this.profile = normalizeQueueProfile(');
  const methods = slice(main, '  _setSettings(partial) {', '  _onScreen(s) {');
  const functions = slice(main, 'function loadJSON', 'const DEFAULT_PROFILE');
  const Game = vm.runInNewContext(
    functions + '; (class Game { boot() {\n' + boot + '\n}\n' + methods + '\n})',
    { ...aim, localStorage: storage, sanitizeSettings, sanitizeSettingsChange, normalizeViewSettings,
      initialGyroDefaults, legacyPadToS3, DEFAULT_SETTINGS, QUALITY,
      deviceProfile: () => ({ touch: false }),
      G: { mode: 'menu', audio: { setVolumes: (value) => audio.push(value.master) } },
      notePausedWorldChange() {}, applyRuntimeWorldQuality() {}, refreshEnvironmentBudget() {},
    });
  const game = new Game();
  game.boot();
  return game;
}

function disk() {
  let text = null;
  return {
    getItem() { return text; },
    setItem(key, value) { assert.equal(key, 'inkwave.settings'); text = value; },
    value: () => JSON.parse(text),
    replace(value) { text = value; },
  };
}

test('settings edits in two already-open tabs preserve unrelated persisted fields', () => {
  const storage = disk(), audio = [];
  const first = tab(storage), other = tab(storage, audio);
  first._setSettings({ padSensitivity: 4 });
  other._setSettings({ master: .35 });
  assert.equal(other.settings.master, .35, 'the local audio updates without reloading');
  assert.deepEqual(audio, [.35]);
  assert.equal(storage.value().padSensitivity, 4);
  assert.equal(storage.value().aimProfiles.tv.padSensitivity, 4);
  assert.equal(storage.value().master, .35);
  assert.equal(tab(storage).settings.padSensitivity, 4);
});

test('stale flat edits target the acting aim profile, not another tab’s active profile', () => {
  const storage = disk();
  const tv = tab(storage), handheld = tab(storage);
  handheld._setSettings({ aimProfile: 'handheld', padSensitivity: -3 });
  tv._setSettings({ padSensitivity: 4 });
  let saved = storage.value();
  assert.equal(saved.aimProfile, 'handheld');
  assert.equal(saved.padSensitivity, -3);
  assert.equal(saved.aimProfiles.tv.padSensitivity, 4);
  handheld._setSettings({ aimProfiles: { tv: { invertY: true } } });
  saved = storage.value();
  assert.equal(saved.aimProfiles.tv.invertY, true);
  assert.equal(saved.aimProfiles.tv.padSensitivity, 4);
  tv._setSettings({ aimProfiles: null, padSensitivityScale: 's3', padSensitivity: 0 });
  saved = storage.value();
  assert.equal(saved.aimProfile, 'tv');
  assert.deepEqual([saved.aimProfiles.tv.padSensitivity, saved.aimProfiles.handheld.padSensitivity], [0, 0]);
});

test('malformed storage can be replaced; failed reads do not write a potentially stale snapshot', () => {
  const storage = disk(), a = tab(storage);
  storage.replace('{malformed');
  a._setSettings({ master: .44 });
  assert.equal(storage.value().master, .44);
  storage.getItem = () => { throw new Error('denied'); };
  storage.setItem = () => assert.fail('must not save to storage which cannot be read');
  a._setSettings({ sfx: .6 });
  assert.equal(a._settingsSaveSucceeded, false);
  assert.equal(a.settings.sfx, .6);
  assert.equal(storage.value().sfx, .85);
});

test('legacy settings replaced after opening retain their control gain and other saved values', () => {
  const storage = disk(), a = tab(storage);
  storage.replace(JSON.stringify({ master: .23, padSensitivity: .3, aimProfile: 'handheld', aimProfiles: {tv: {padSensitivity: 2.5}, handheld: {padSensitivity: .3}} }));
  a._setSettings({ music: .45 });
  const value = storage.value();
  assert.equal(value.master, .23);
  assert.equal(value.music, .45);
  assert.equal(value.aimProfile, 'handheld');
  assert.equal(value.padSensitivityScale, 's3');
  assert.equal(value.padLegacyGain, .3);
  assert.equal(value.aimProfiles.tv.padLegacyGain, 2.5);
});

const clipboardStart = '    let copyIntent = 0;';
const copy = slice(menus, menus.includes(clipboardStart) ? clipboardStart : '    const copyCode = () => {', '    this._bind(copyBtn,');
function clipboard() {
  const pending = [], notice = [], feedback = [];
  let value = '', fallback = true, selected = '', synchronousFailure = false;
  const navigator = { clipboard: { writeText(code) {
    if (synchronousFailure) throw Error('permission');
    return new Promise((resolve, reject) => pending.push({
      resolve() { value = code; resolve(); },
      reject() { reject(Error('permission')); },
    }));
  } } };
  const document = {
    body: { appendChild() {} },
    execCommand(command) { assert.equal(command, 'copy'); if (fallback) value = selected; return fallback; },
  };
  const make = new Function('navigator', 'document', 'G', 'tu', 'GLYPHS', 'restartAnim', 'h', 'S', 'net', 'code',
    'tiles', 'copied', 'copyTxt', 'copyBtn', 'el', copy + '\nreturn copyCode;');
  const owner = {
    current: 'lobby', _scr: null, net: null, _swapToken: 0,
    _sfx(sound) { feedback.push(sound); }, _burstAt() {}, toast(message) { notice.push(message); },
  };
  const room = (code) => {
    const el = {}, net = { code }, state = { alive: true };
    owner._scr = { el }; owner.net = net; owner.current = 'lobby';
    const perform = make.call(owner, navigator, document, { get net() { return owner.net; } }, (x) => x, { copy: 'copy' }, () => {},
      () => ({ select() { selected = this.value; }, remove() {} }), state, net, code, [], {}, {}, {}, el);
    return {perform, state};
  };
  return {
    room, pending, notice, feedback, owner, navigator, value: () => value,
    denyLegacy() { fallback = false; }, throwSync() { synchronousFailure = true; },
  };
}

test('obsolete room failure cannot overwrite a newer copy or show a stale fallback notice', async () => {
  for (const mayCopy of [true, false]) {
    const c = clipboard();
    const oldRoom = c.room('AAAAA');
    oldRoom.perform();
    const newRoom = c.room('BBBBB');
    newRoom.perform();
    if (!mayCopy) c.denyLegacy();
    c.pending[1].resolve(); await Promise.resolve();
    c.pending[0].reject(); await Promise.resolve();
    assert.equal(c.value(), 'BBBBB');
    assert.deepEqual(c.notice, []);
    assert.deepEqual(c.feedback, ['ui_confirm', 'splat_small']);
  }
});

test('screen transition, exit flag, and newer same-room click retire the old completion', async () => {
  const c = clipboard(), room = c.room('AAAAA');
  room.perform();
  c.owner.current = 'online'; // before destroy or DOM swap
  c.pending[0].reject(); await Promise.resolve();
  assert.equal(c.value(), '');
  c.owner.current = 'lobby';
  room.perform();
  c.owner._swapToken++; // navigation requested even if the old screen is still mounted
  c.pending[1].reject(); await Promise.resolve();
  assert.equal(c.value(), '');
  room.perform();
  room.perform();
  c.pending[2].reject(); await Promise.resolve();
  assert.equal(c.value(), '');
  c.pending[3].resolve(); await Promise.resolve();
  assert.equal(c.value(), 'AAAAA');
  room.perform();
  c.owner._leavingRoom = true;
  c.pending[4].resolve(); await Promise.resolve();
  assert.deepEqual(c.feedback, ['ui_confirm', 'splat_small'], 'an in-flight native write cannot be canceled, but obsolete UI feedback is suppressed');
});

test('current room still uses a synchronous fallback for native clipboard rejection or absence', async () => {
  for (const type of ['absent', 'throw', 'reject']) {
    const c = clipboard(), room = c.room('AAAAA');
    if (type === 'absent') delete c.navigator.clipboard;
    if (type === 'throw') c.throwSync();
    room.perform();
    if (type === 'reject') { c.pending[0].reject(); await Promise.resolve(); }
    assert.equal(c.value(), 'AAAAA');
    assert.deepEqual(c.feedback, ['ui_confirm', 'splat_small']);
  }
});

