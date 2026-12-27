import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture } from './source-fixture.mjs';
import { migrateAimProfiles, applyAimSettingsChange, persistSettingsChange } from '../../local-quality/aim-profile.mjs';
import { normalizeViewSettings } from '../../local-quality/view-settings.mjs';
import { initialGyroDefaults } from '../../local-quality/gyro-permission.mjs';
import { notePausedWorldChange } from '../../local-quality/idle-resources.mjs';
import { legacyPadToS3, s3PadMultiplier } from '../runtime/pad-sensitivity.mjs';
import { sanitizeSettings, sanitizeSettingsChange } from '../../../inkwave-public/src/core/save-validation.mjs';

const compose = rel => adaptBuildSource(rel, fs.readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8'));
const main = compose('src/main.js'), menu = compose('src/ui/menus.js');
function span(source, start, end) {
  const at = source.indexOf(start), until = source.indexOf(end, at);
  assert.ok(at >= 0 && until > at, `actual composed span ${start}`);
  assert.equal(source.indexOf(start, at + start.length), -1, `unique ${start}`);
  return source.slice(at, until);
}
async function settingsRig(saved) {
  const { DEFAULT_SETTINGS, QUALITY } = await fixture({ productionComposition: true });
  const storage = new Map(saved ? [['inkwave.settings', JSON.stringify(saved)]] : []);
  const G = { mode:'match' };
  const context = {
    DEFAULT_SETTINGS, G, migrateAimProfiles, applyAimSettingsChange, persistSettingsChange, initialGyroDefaults,
    // The real Settings view declares its lifetime owner outside the extracted reset span.
    // Preserve the live guard in the isolated callback rather than erasing it.
    destroyed: false,
    QUALITY, sanitizeSettings, sanitizeSettingsChange,
    legacyPadToS3, notePausedWorldChange, normalizeViewSettings,
    localStorage: { getItem:k=>storage.get(k) ?? null, setItem:(k,v)=>storage.set(k,v) },
    // Display/resource owners are irrelevant to settings storage and are inert.
    applyRuntimeWorldQuality(){}, refreshEnvironmentBudget(){}, effectiveQuality(){}, dressingFor(){}, THREE:{},
  };
  const persistence = span(main, 'function loadJSON(', 'const DEFAULT_PROFILE');
  const load = span(main, "    this.settings = G.settings = migrateAimProfiles(", "    this.profile = normalizeQueueProfile(");
  const set = span(main, '  _setSettings(partial) {', '\n  _applyAudioVolumes()');
  const Game = vm.runInNewContext(`${persistence}\nclass Game { bootSettings(){${load}} ${set} }; Game`, context);
  const make = () => { const game = new Game(); game.mobile={touch:false}; game._applyAudioVolumes=()=>{}; game.bootSettings(); return game; };
  const game = make(), calls = [], refreshed = new Map(), previewSynced = [];
  const controls = new Map(['padSensitivity','aimProfile','gyroSens','invertY'].map(k=>[k,{refresh:v=>refreshed.set(k,v)}]));
  const node = { classList:{add(){},remove(){}}, querySelector:()=>({textContent:''}) };
  let button;
  const ui = { _btn(options){button=options;return node;}, _sfx(){}, _settings:()=>game.settings, _accentExternal:true,
    api:{setSettings(p){calls.push(p);game._setSettings(p);}} };
  const resetStart = menu.includes('    let resetUntil = 0, resetEpoch = -1;')
    ? '    let resetUntil = 0, resetEpoch = -1;' : '    let resetArmed = 0;';
  const buildReset = vm.runInNewContext(`(function(){${span(menu,resetStart, "    const saved = h('div', { class: 'iw-saved'")}\n})`,
    {...context, LANG: 'en', tu:v=>v, settingsResetLifecycle:()=>({active:true,epoch:0}), performance:{now:()=>0}, GLYPHS:{reset:''}, tr:v=>v, safeCall:fn=>fn(), controls, rowsEl:{querySelectorAll:()=>[]}, restartAnim(){}, savedPulse(){},
     syncPreview:s=>previewSynced.push({aimProfile:s.aimProfile,padSensitivity:s.padSensitivity,gyroSens:s.gyroSens})});
  buildReset.call(ui);
  return {game, DEFAULT_SETTINGS, storage, calls, refreshed, previewSynced, reload:make, accept:()=>button.accept()};
}

test('#287 native Settings reset restores the same centered stick gain as fresh boot, including saved reload', async () => {
  const r = await settingsRig();
  assert.equal(r.game.settings.padSensitivity, 0);
  r.game._setSettings({padSensitivity:4, gyroSens:2});
  r.game._setSettings({aimProfile:'handheld', padSensitivity:-3, gyroSens:-2});
  r.accept();
  assert.equal(r.calls.length, 0, 'first click only arms native confirmation');
  assert.equal(r.previewSynced.length, 0, 'arming reset must not refresh the preview');
  assert.equal(r.game.settings.padSensitivity, -3);
  r.accept();
  assert.equal(r.calls.length, 1);
  assert.deepEqual(r.previewSynced, [{aimProfile:'tv',padSensitivity:0,gyroSens:0}],
    'confirmed reset forwards the applied defaults to the live preview owner');
  assert.equal(r.game.settings.aimProfile, 'tv');
  assert.equal(r.game.settings.padSensitivity, 0, 'legacy 1x must not be saved as S3 setting +1');
  for (const p of Object.values(r.game.settings.aimProfiles)) {
    assert.equal(p.padSensitivity, 0);
    assert.equal(p.gyroSens, 0);
  }
  assert.equal(r.refreshed.get('padSensitivity'), 0, 'visible control refreshes from actual settings');
  assert.equal(s3PadMultiplier(r.game.settings.padSensitivity), 1);
  const saved = JSON.parse(r.storage.get('inkwave.settings'));
  assert.equal(saved.padSensitivityScale, 's3');
  assert.equal(saved.padSensitivity, 0);
  assert.equal(r.reload().settings.padSensitivity, 0, 'reload never migrates an already-S3 reset twice');
  assert.equal(r.DEFAULT_SETTINGS.padSensitivity, 1, 'legacy boot default remains intact for old saves');
});

test('#287 real boot keeps each legacy and already-S3 profile choice until explicit reset', async () => {
  for (const saved of [
    {padSensitivity:1.5},
    {aimProfile:'handheld', aimProfiles:{tv:{padSensitivity:.75},handheld:{padSensitivity:2}}},
    {padSensitivityScale:'s3', aimProfile:'handheld', aimProfiles:{tv:{padSensitivity:-4},handheld:{padSensitivity:3.5}}},
  ]) {
    const r = await settingsRig(saved), modern = saved.padSensitivityScale === 's3';
    for(const mode of ['tv','handheld']) {
      const original = saved.aimProfiles?.[mode]?.padSensitivity ?? saved.padSensitivity;
      assert.equal(r.game.settings.aimProfiles[mode].padSensitivity, modern ? original : legacyPadToS3(original));
    }
    assert.equal(r.reload().settings.padSensitivity, r.game.settings.padSensitivity, 'migration is one-time');
    for(let i=0;i<4;i++) {
      r.accept(); r.accept();
      assert.equal(r.game.settings.padSensitivity, 0);
      assert.equal(r.previewSynced.length, i + 1, 'one preview refresh per confirmed reset');
      assert.equal(r.reload().settings.padSensitivity, 0);
    }
  }
});

test('composed settings hardening retains signed S3 profiles through switch, live changes and reload', async () => {
  const r = await settingsRig({padSensitivityScale:'s3',aimProfile:'tv',fovMode:'h',
    aimProfiles:{tv:{padSensitivity:0,gyroSens:-5},handheld:{padSensitivity:-5,gyroSens:5}}});
  assert.equal(r.game.settings.padSensitivity,0);
  assert.equal(r.game.settings.gyroSens,-5);
  r.game._setSettings({aimProfile:'handheld'});
  assert.equal(r.game.settings.padSensitivity,-5,'switch uses the destination profile, without resubmitting TV flat values');
  assert.equal(r.game.settings.gyroSens,5);
  for (const value of [-5,0,5]) {
    r.game._setSettings({padSensitivity:value,gyroSens:value,touchSens:value});
    assert.equal(r.game.settings.padSensitivity,value);
    assert.equal(r.game.settings.gyroSens,value);
    assert.equal(r.game.settings.touchSens,value);
    const saved=r.reload();
    assert.equal(saved.settings.padSensitivity,value);assert.equal(saved.settings.gyroSens,value);
    assert.equal(saved.settings.aimProfiles.tv.padSensitivity,0,'inactive centered profile survives');
  }
  for(const sensitivity of [.2,1,3]) {
    r.game._setSettings({sensitivity});assert.equal(r.reload().settings.sensitivity,sensitivity);
  }
  r.game._setSettings({padSensitivity:NaN,gyroSens:'bad',touchSens:Infinity,quality:'constructor'});
  assert.equal(r.game.settings.padSensitivity,5);assert.equal(r.game.settings.gyroSens,5);
  assert.equal(r.game.settings.touchSens,5);assert.equal(r.game.settings.quality,'high');
});

test('#287 out-of-range legacy gains persist per profile until that profile is edited or reset', async () => {
  const r = await settingsRig({aimProfile:'tv', aimProfiles:{tv:{padSensitivity:.2},handheld:{padSensitivity:3}}});
  const verify = (game, mode, gain, slider) => {
    game._setSettings({aimProfile:mode});
    assert.equal(game.settings.padSensitivity, slider);
    assert.equal(s3PadMultiplier(game.settings.padSensitivity, game.settings.padLegacyGain), gain);
  };
  verify(r.game, 'tv', .2, -5);
  verify(r.game, 'handheld', 3, 5);
  verify(r.reload(), 'tv', .2, -5);
  verify(r.reload(), 'handheld', 3, 5);
  r.game._setSettings({padSensitivity:5});
  assert.equal(s3PadMultiplier(r.game.settings.padSensitivity, r.game.settings.padLegacyGain), 2);
  verify(r.reload(), 'tv', .2, -5);
  verify(r.reload(), 'handheld', 2, 5);
  r.accept(); r.accept();
  verify(r.reload(), 'tv', 1, 0);
  verify(r.reload(), 'handheld', 1, 0);
});


test('#287 flat legacy values migrate to both profiles and unrelated edits keep the override', async () => {
  for (const gain of [.2, .49, 2.01, 3]) {
    const r = await settingsRig({padSensitivity:gain});
    for (const mode of ['tv','handheld']) {
      r.game._setSettings({aimProfile:mode, gyroSens:2});
      assert.equal(s3PadMultiplier(r.game.settings.padSensitivity, r.game.settings.padLegacyGain), gain);
      assert.equal(s3PadMultiplier(r.reload().settings.padSensitivity, r.reload().settings.padLegacyGain), gain);
    }
    r.game._setSettings({aimProfiles:{tv:{padSensitivity:0}}});
    assert.equal(r.game.settings.aimProfiles.tv.padLegacyGain, undefined);
    assert.equal(r.game.settings.aimProfiles.handheld.padLegacyGain, gain);
  }
});

test('#287 invalid or mismatched override cannot alter a modern profile', async () => {
  for (const [setting, gain] of [[0,.2],[-5,3],[5,.2],[-5,.1],[5,4]]) {
    const r = await settingsRig({padSensitivityScale:'s3',aimProfiles:{tv:{padSensitivity:setting,padLegacyGain:gain}}});
    assert.equal(r.game.settings.padLegacyGain, undefined);
    assert.equal(s3PadMultiplier(r.game.settings.padSensitivity, r.game.settings.padLegacyGain), s3PadMultiplier(setting));
  }
});
