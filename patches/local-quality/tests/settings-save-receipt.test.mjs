import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { adaptSource } from '../../splatoon3/adapter.mjs';
import { adaptReliability } from '../../reliability/adapter.mjs';
import { adaptTouchLayout } from '../../touch-layout/adapter.mjs';
import { adaptQualitySource, replaceOnce } from '../adapter.mjs';
import { adaptSettingsHudQueue } from '../settings-hud-queue-adapter.mjs';
import { applyAimSettingsChange, createDefaultAimProfiles } from '../aim-profile.mjs';
import { normalizeViewSettings } from '../view-settings.mjs';
import { persistSettingsChange } from '../aim-profile.mjs';

const compose = rel => {
  const raw = readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8');
  return adaptSettingsHudQueue(rel, adaptQualitySource(rel, adaptReliability(rel, adaptTouchLayout(rel, adaptSource(rel, raw)))), replaceOnce);
};
const main = compose('src/main.js'), menus = compose('src/ui/menus.js');
function before(source, start, end) {
  const at = source.indexOf(start), stop = source.indexOf(end, at + start.length);
  assert.ok(at >= 0 && stop > at, start);
  return source.slice(at, stop);
}

function fixture(lang = 'en') {
  const settingsKey = 'inkwave.settings', initial = {lang, quality: 'high'};
  const stored = new Map([[settingsKey, JSON.stringify(initial)]]);
  let deny = true, reloads = 0, now = 1000, id = 0, writes = 0, reads = 0;
  const timers = new Map(), renders = [], notices = [], refreshes = [];
  function advance(ms) {
    const until = now + ms;
    for (;;) {
      const due = [...timers].filter(([,t]) => t.when <= until).sort((a,b) => a[1].when - b[1].when)[0];
      if (!due) break;
      const [key, t] = due;
      timers.delete(key); now = t.when; t.fn();
    }
    now = until;
  }
  // Use the emitted Game setting application and original single writer, plus
  // the Menus setter and actual footer/onSetting closure. No media or renderer.
  const src = `(() => {
    ${main.match(/^function saveJSON.*$/m)[0]}
    class Game { ${before(main,'  _setSettings(partial) {','  _applyAudioVolumes()')} }
    class Menus { ${before(menus,'  _setSetting(key, value) {','  _profile()')} }
    function footer(saved) {
      let destroyed = false, savedTimer = null, lastSavedPulse = -Infinity;
      const P = {}, controls = new Map();
      ${before(menus,'    const savedPulse = () => {','    const panel = this._panel(\'iw-settings__panel')}
      return ({ ${before(menus,'      onSetting: (key, value) => {','      onNav:')} });
    }
    return { Game, Menus, footer };
  })()`;
  const {Game, Menus, footer} = vm.runInNewContext(src, {
    G: {mode: 'match'}, LANG: lang, tr: x => x, restartAnim() {},
    safeCall: fn => fn(), applyAimSettingsChange, normalizeViewSettings, persistSettingsChange,
    notePausedWorldChange() {}, applyRuntimeWorldQuality() {}, refreshEnvironmentBudget() {},
    effectiveQuality() {}, dressingFor() {}, THREE: {},
    performance: {now: () => now},
    setTimeout(fn, ms) { timers.set(++id, {when: now + ms, fn}); return id; },
    clearTimeout(i) { timers.delete(i); }, location: {reload() { reloads++; }},
    localStorage: {
      setItem(k, s) { writes++; if (deny) throw Error('denied'); stored.set(k,s); },
      getItem(k) { reads++; return stored.get(k) ?? null; },
    },
  });
  const game = new Game(), menu = new Menus(), saved = {lastChild: {}, isConnected: true};
  game.settings = {...initial, aimProfile: 'tv', aimProfiles: createDefaultAimProfiles()};
  game.R = {applySettings(s) { renders.push(s.quality); }};
  menu.api = {setSettings: p => game._setSettings(p), settingsSaveSucceeded: () => game._settingsSaveSucceeded};
  menu._settings = () => game.settings;
  menu.toast = (message, options) => notices.push([message, options.kind]);
  menu._scr = {...footer.call(menu, saved), refreshControl: k => refreshes.push([k, game.settings[k]])};
  return {menu, game, saved, renders, notices, refreshes, advance,
    confirmed: () => JSON.parse(stored.get(settingsKey)),
    writes: () => writes, reads: () => reads, reloads: () => reloads, allow: () => { deny = false; }, deny: () => { deny = true; },
  };
}

for (const [lang, other] of [['en','ja'], ['ja','en']]) test(`denied language write (${lang}) cannot trigger a reload or change the active value`, () => {
  const f = fixture(lang);
  f.menu._setSetting('lang', other);
  f.advance(250);
  assert.equal(f.reloads(), 0);
  assert.equal(f.writes(), 1);
  assert.equal(f.confirmed().lang, lang);
  assert.equal(f.game.settings.lang, lang);
  assert.deepEqual(f.refreshes, [['lang',lang]]);
  assert.equal(f.notices[0]?.[1], 'error');
  f.allow();
  f.menu._setSetting('lang', other);
  f.advance(250);
  assert.equal(f.reloads(), 1);
  assert.equal(f.writes(), 2);
  assert.equal(f.reads(), f.writes(), 'one read per write; receipt checks do not reread');
  assert.equal(f.confirmed().lang, other);
});

test('a later failed language gesture cannot inherit an earlier reload timer', () => {
  const f = fixture();
  f.allow();
  f.menu._setSetting('lang', 'ja');
  f.advance(60);
  f.deny();
  f.menu._setSetting('lang', 'en');
  f.advance(250);
  assert.equal(f.reloads(), 0);
  assert.equal(f.confirmed().lang, 'ja', 'the previous good preference was not rewritten');
  assert.equal(f.game.settings.lang, 'ja');
  assert.equal(f.writes(), 2);
  assert.equal(f.reads(), f.writes(), 'one read per write; receipt checks do not reread');
});

test('quality still updates live, but storage failure never pulses Saved or reloads the page', () => {
  const f = fixture();
  f.allow();
  f.menu._setSetting('quality', 'balanced');
  assert.equal(f.saved.lastChild.textContent, 'Saved!');
  f.deny();
  f.menu._setSetting('quality', 'low');
  assert.equal(f.confirmed().quality, 'balanced');
  assert.equal(f.game.settings.quality, 'low');
  assert.deepEqual(f.renders, ['balanced','low']);
  assert.equal(f.saved.lastChild.textContent, 'Not saved · this tab only');
  f.advance(2500);
  assert.equal(f.saved.lastChild.textContent, 'Not saved · this tab only', 'the prior success timeout cannot erase the failure notice');
  assert.equal(f.reloads(), 0);
  f.allow();
  f.menu._setSetting('quality', 'high');
  assert.equal(f.confirmed().quality, 'high');
  assert.equal(f.saved.lastChild.textContent, 'Saved!');
  assert.equal(f.writes(), 3);
  assert.equal(f.reads(), f.writes(), 'one read per write; receipt checks do not reread');
});
