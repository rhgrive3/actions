import { turfPoints } from '../../splatoon3/runtime/special-paint-rate.mjs';
import assert from 'node:assert/strict';
import { beginMaterialHandoff as beginNativeMaterialHandoff } from '../../local-quality/material-handoff.mjs';
import {claimPreloadedMusic,cancelPreloadedMusic} from '../../splatoon3/runtime/audio/music-preload-owner.mjs';
import fs from 'node:fs';
import { retireSupersededContextResult } from '../../local-quality/result-continuation.mjs';
import vm from 'node:vm';
import test from 'node:test';
import { adaptStart } from '../start-adapter.mjs';
import { adaptResults } from '../results-adapter.mjs';
import { adaptIntro } from '../intro-adapter.mjs';
import { adaptSource } from '../../splatoon3/adapter.mjs';
import { turfExperience } from '../../splatoon3/runtime/results-scoring.mjs';
import { adaptTouchLayout } from '../../touch-layout/adapter.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { safeWeaponId, validStartRoster, normalizeQueueProfile, settleProgression } from '../../network-replication/queue-recovery.mjs';
import { WEAPONS } from '../../../inkwave-public/src/config.js';
import { isRankedMode } from '../../splatoon3/runtime/ranked/engine.mjs';
import { adaptCompiledMain } from '../../loading-cache/adapter.mjs';
import { nativeStageRuleStatus } from '../../native-stages/runtime/rule-availability.mjs';
import { nativeStageEnabled,NATIVE_IDS,UNAVAILABLE_NATIVE_STAGES } from '../../native-stages/runtime/registry.mjs';

const RAW = fs.readFileSync(new URL('../../../inkwave-public/src/main.js', import.meta.url), 'utf8');
const BEFORE = adaptIntro('src/main.js', adaptResults('src/main.js', adaptTouchLayout('src/main.js', adaptSource('src/main.js', RAW))));
const AFTER = adaptStart('src/main.js', BEFORE);
const PRODUCTION = adaptBuildSource('src/main.js', RAW);
// Actual preceding results methods plus the current operation-aware start/quit
// methods reproduce the confirmed composition gap without inventing a judge.
const oldResults = section(BEFORE, '  async _bossResults() {', '\n  _fade(to, ms)')
  // The newer epoch guard independently closes part of this old race. Remove
  // it only in the explicit negative control so the missing operation owner is exercised.
  .replace("    if (this._s3JudgeEpoch !== judgeEpoch || this.match !== m || m.state !== 'judge') return;\n", '');
const RESULT_FLOW_BEFORE = AFTER.replace(section(AFTER, '  async _bossResults() {', '\n  _fade(to, ms)'), oldResults);
function section(source, start, end) {
  const at = source.indexOf(start), until = source.indexOf(end, at);
  assert.ok(at >= 0 && until > at, start);
  return source.slice(at, until);
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function boot(source, held = []) {
  const calls = [], resources = [], gates = {}, reached = {}, hooks = {};
  for (const phase of ['fade', 'audioReady', 'boss', 'world', 'warm']) { gates[phase] = deferred(); reached[phase] = deferred(); }
  const record = (name, ...args) => { calls.push([name, ...args]); hooks[name]?.(); };
  const phase = (name, value) => { record(name); reached[name].resolve(); return held.includes(name) ? gates[name].promise : Promise.resolve(value); };
  const resource = (kind, extra = {}) => {
    const r = { kind, disposed: 0, dispose() { this.disposed++; record('disposeResource', kind); }, ...extra };
    resources.push(r); return r;
  };
  const scene = {
    children: new Set(), add(...items) { for (const item of items) if (item) this.children.add(item); },
    remove(...items) { for (const item of items) this.children.delete(item); },
  };
  const maps = ['old', 'a', 'b', 'c'].map(id => ({ id, name: id }));
  class Level {
    constructor(layout) { this.id = layout.id; this.bounds = {}; this.faces = [{}]; this.blocks = []; this.layoutHash = 'good'; }
    buildGeometry() { return resource('geometry:' + this.id, { index: { count: 1 } }); }
    layoutLightmap() { this.lightSize = 64; }
  }
  class PropKit {
    constructor(parent) { this.scene = parent; this.group = { kind: 'propsGroup' }; this.disposed = 0; resources.push(this); parent?.add(this.group); }
    add() { return { colliders: [] }; }
    build() {}
    dispose() { this.disposed++; this.scene?.remove(this.group); record('disposeProps'); }
  }
  class Match {
    constructor(opts) { this.opts = opts; this.attract = !!opts.attract; this.state = 'init'; this.actors = []; this.local = { team: 0, yaw: 0 }; this.disposed = 0; }
    setup() { record('setup', this.attract); }
    start() { this.state = 'intro'; record('start', this.attract); }
    dispose() { this.disposed++; record('disposeMatch', this.attract); }
  }
  const G = {
    scene, renderer: { compileAsync: () => { record('compile'); return Promise.resolve(); } }, teamColors: [null, null],
    net: { tr: {}, state: 'starting', code: 'ABCDE', myId: 'me', isHost: true }, netm: null,
    audio: { init: () => record('audio'), duck: () => record('duck'),
      requireRecordedMainShot: weapon => { record('recordedShot', weapon); return phase('audioReady', true); } }, music: { stop: () => record('musicStop') },
    projectiles: { clear: () => record('clearProjectiles') }, fx: { clear: () => record('clearFx'), setLighting: () => record('lighting') },
    paint: resource('paint:old', { clear: () => record('clearPaint'), texture: {}, size: 64 }),
    level: { id: 'old' }, physics: { id: 'old' }, mode: 'menu',
    env: { setTheme: () => record('theme'), getSkyColors: () => ({}), rebuildForArena: () => record('arena') },
  };
  const sandbox = {
    // The source-consumer harness extracts Game methods, not their ESM imports.
    // Supply the real preload ownership functions required by composed main.js.
    claimPreloadedMusic,cancelPreloadedMusic,
    nativeStageEnabled,NATIVE_IDS,nativeStageRuleStatus,UNAVAILABLE_NATIVE_STAGES,
    releaseNativeWorld(game) { assert.equal(game.nativeWorld,undefined,'source worlds are exercised by the native stage fixture'); },
    isRankedMode, safeWeaponId, validStartRoster, normalizeQueueProfile, settleProgression, WEAPONS,
    beginMaterialHandoff: (game, previous, renderer) => beginNativeMaterialHandoff(game, previous, renderer, { setTimeout: () => 1, clearTimeout() {} }),
    // These fixtures use legacy maps; composed main also imports native-world helpers.
    nativeStageEnabled: false, NATIVE_IDS: [],
    buildNativeWorld() { throw new Error('Legacy fixture must not enter native world loading'); },
    releaseNativeWorld() { record('releaseNativeWorld'); },
    retireSupersededContextResult,
    console: { warn() {}, error(...args) { record('error', ...args); } }, Promise, G, Match, Level, PropKit,
    MAPS: maps, OFFLINE_MAPS: maps, MAP_LAYOUTS: Object.fromEntries(maps.map(m => [m.id, m])),
    mapOfflineOk: () => true, mapBossOk: () => true, mapNoBots: () => false, isRangeMap: () => false,
    DEV_STAGE: false, MATCH: { defaultDuration: 180 }, params: { has: () => false },
    mapTheme: (_map, time) => time, TEAM_PALETTES: [{}], COLORBLIND_PALETTE: {},
    effectiveQuality: () => ({ paintAtlas: 64 }), dressingFor: () => [{}],
    // MAP3 stages add authored collision bounds; this startup test only needs an array.
    map3ArtColliders: () => [],
    syncWorldTexlib: async () => ({ nextTexlib: null, oldTexlib: null }), updateLobbyTexlib() {}, STAGE_SURFACES: {},
    Physics: class { constructor(level) { this.id = level.id; } },
    PaintSystem: class { constructor(_renderer, level) { return resource('paint:' + level.id, { texture: {}, size: 64, clear() {} }); } },
    createLevelMaterial: () => resource('material'),
    SwimWake: class { reset() { record('wake'); } },
    Decor: class { constructor(parent) { this.scene = parent; this.group = {}; this.disposed = 0; parent.add(this.group); } dispose() { this.disposed++; this.scene.remove(this.group); } },
    NavGraph: class { constructor(level) { this.id = level.id; } },
    Minimap: class { constructor(level) { this.id = level.id; } setViewerTeam(team) { record('viewer', team); } },
    THREE: { Mesh: class { constructor(geometry, material) { this.geometry = geometry; this.material = material; } } },
    setTimeout: () => 1, clearTimeout: () => record('clearTimer'),
    t: text => text,   // i18n.t in English mode; main.js imports it at module scope
  };
  // When composed main injects legacy resource owners immediately before
  // _buildWorld, exercise those exact source methods as well. Both old raw
  // epochs lack the methods and retain their original test semantics.
  const legacyOwnerMethods = source.includes('  async _prepareLegacyPropRuntime(')
    ? section(source, '  async _prepareLegacyPropRuntime(', '  async _buildWorld(') : '';
  if (legacyOwnerMethods) assert.match(legacyOwnerMethods, /async _prepareLegacyMurals\(/);
  const methods = [
    legacyOwnerMethods,
    // The production attract/quit paths now own local-loop teardown. Keep the
    // actual helper in composed fixtures, without changing historical epochs.
    source.includes('  _stopLocalLoops() {') ? section(source, '  _stopLocalLoops() {', '\n  _updateLocalLoops(') : '',
    section(source, '  async _buildWorld(', '\n  // deck slabs over the sea:'),
    section(source, '  _startAttract() {', '\n  _attractShot() {'),
    source.includes('  _beginMatchFlow() {') ? section(source, '  _beginMatchFlow() {', '\n  async startMatch(') : '',
    section(source, '  async startMatch(', '\n  // ---- online (src/net/session.js'),
    section(source, '  async startNetMatch(', '\n  // the room went away mid-match'),
    section(source, '  async quitToMenu() {', '\n  // Boss Battle intro:'),
    section(source, '  async _bossResults() {', '\n  _fade(to, ms)'),
  ].join('\n');
  const context = vm.createContext(sandbox);
  const Game = vm.runInContext(`class Game {${methods}}; Game`, context);
  const game = new Game(), initial = new Match({ attract: true });
  Object.assign(game, {
    match: initial, mapDef: maps[0], layoutId: 'old', time: 'day', theme: 'day', _builtQuality: 'high', settings: { difficulty: 'normal', quality: 'high', matchLength: 180 },
    profile: { name: 'Player', weapon: 'shooter' }, PropKit,
    murals: { userData: { setStage: id => record('mural', id) } },
    rig: { follow: () => record('follow') },
    input: { requestLock: () => record('requestLock'), exitLock: () => record('exitLock'), mobile: { setVisible: value => record('mobile', value) } },
    menus: { current: 'main', show(screen) { this.current = screen; record('menu', screen); } },
    hud: { setVisible: value => record('hud', value), hideSplatted: () => record('hideSplatted') },
    showcase: { hide: () => record('showcase') }, minimap: { setViewerTeam: team => record('viewer', team) },
    _fade: to => to ? phase('fade') : Promise.resolve(record('fadeOut')),
    _loadBoss: () => phase('boss', { BOSS_MODE: { duration: 240 } }),
    _loadLightmap: () => phase('world', resource('lightmap')),
    _warmCharacters: () => phase('warm'),
    _applyNight: () => record('night'), _pickPalette: () => ({}), _setPalette: () => record('palette'),
    _startGyro: () => record('gyro'), _attractShot: () => record('attractShot'), _playMusic: track => record('music', track),
    _shadowRoots: () => record('shadow'), _footprint: () => [],
  });
  const nm = { bind(m) { G.netm = this; this.match = m; record('bind'); } };
  G.net.match = nm;
  G.net.leave = () => { G.net.tr = null; G.net.match = null; G.netm = null; G.net.state = 'offline'; record('leave'); };
  G.net.endMatch = () => { G.net.match = null; G.netm = null; record('endMatch'); };
  const cfg = { map: 'a', time: 'day', mode: 'boss', duration: 240, roster: [], palette: 0 };
  return {
    game, G, nm, cfg, maps, calls, resources, gates, reached, hooks, context, initial, phase,
    start(online) { return online ? game.startNetMatch(cfg, nm) : game.startMatch({ mapId: 'a', mode: 'boss' }); },
    count: name => calls.filter(c => c[0] === name).length,
    snapshot: () => ({ match: game.match, level: G.level, paint: G.paint, physics: G.physics, map: game.mapDef, layout: game.layoutId, mode: G.mode, menu: game.menus.current }),
  };
}

test('composed production startup uses real legacy preparation owners, not a fixture-only bypass', async () => {
  const h=boot(PRODUCTION);
  assert.equal(typeof h.game._prepareLegacyPropRuntime,'function');
  assert.equal(typeof h.game._prepareLegacyMurals,'function');
  assert.equal(await h.game._prepareLegacyPropRuntime('a',()=>true),true);
  assert.equal(await h.game._prepareLegacyMurals('a',()=>true),true);
  assert.equal(h.game.PropKit,h.context.PropKit);
  assert.equal(h.game.murals.userData!==undefined,true);
});

test('negative proof: raw online startup disposes a newer match after the first fade', async () => {
  const h = boot(RAW, ['fade']);
  const pending = h.start(true);
  h.game.match = { disposed: 0, dispose() { this.disposed++; } };
  const newer = h.game.match;
  h.G.net.tr = {};
  h.gates.fade.resolve(); await pending;
  assert.equal(newer.disposed, 1);
  assert.notEqual(h.game.match, newer);
});

function cancel(h, kind) {
  if (kind === 'match') h.game.match = { state: 'playing', dispose() { throw new Error('new match must survive'); } };
  if (kind === 'null match') h.game.match = null;
  if (kind === 'transport') h.G.net.tr = {}; // session and room code remain unchanged
  if (kind === 'session') h.G.net = { ...h.G.net };
  if (kind === 'network match') h.G.netm = {};
  if (kind === 'session match') h.G.net.match = {};
}

for (const online of [false, true]) {
  for (const phase of ['fade', 'boss', 'world', 'warm']) {
    for (const kind of ['match', 'null match', 'transport', 'session', 'network match', 'session match']) {
      test(`${online ? 'online' : 'offline'} ${phase} completion stops after changed ${kind}`, async () => {
        const h = boot(AFTER, [phase]);
        const pending = h.start(online);
        await h.reached[phase].promise;
        cancel(h, kind);
        const snapshot = h.snapshot(), at = h.calls.length;
        const tex = { disposed: 0, dispose() { this.disposed++; } };
        h.gates[phase].resolve(phase === 'world' ? tex : phase === 'boss' ? { BOSS_MODE: { duration: 240 } } : undefined);
        await pending;
        assert.deepEqual(h.snapshot(), snapshot, 'newer state remains unchanged');
        assert.deepEqual(h.calls.slice(at).filter(c => c[0] !== 'disposeProps'), [], 'no obsolete UI/game/global continuation');
        if (phase === 'world') assert.equal(tex.disposed, 1, 'only staged lightmap is disposed');
      });
    }
  }
  test(`${online ? 'online' : 'offline'} ordinary startup preserves call sequence and delivery`, async () => {
    const before = boot(BEFORE), after = boot(AFTER);
    await before.start(online); await after.start(online);
    const external = h => h.calls.filter(c => !['world', 'disposeResource', 'disposeProps'].includes(c[0]));
    assert.deepEqual(external(after), external(before));
    assert.equal(after.G.mode, 'match'); assert.equal(after.game.match.disposed, 0);
    assert.equal(after.game.layoutId, 'a'); assert.equal(after.G.level.id, 'a');
    assert.equal(after.game.match.opts.duration, before.game.match.opts.duration);
    assert.equal(after.count('bind'), Number(online));
    assert.equal(after.count('start'), Number(!online));
  });
  for (const phase of ['fade', 'boss', 'world', 'warm']) {
    test(`${online ? 'online' : 'offline'} active ${phase} error is propagated`, async () => {
      const h = boot(AFTER, [phase]);
      const pending = h.start(online);
      await h.reached[phase].promise;
      h.gates[phase].reject(new Error('active ' + phase));
      await assert.rejects(pending, new RegExp('active ' + phase));
      if (phase === 'world') assert.equal(h.resources.find(r => r instanceof h.game.PropKit).disposed, 1);
    });
  }
}

for (const older of [false, true]) {
  for (const newer of ['online', 'offline', 'quit']) {
    test(`${older ? 'online' : 'offline'} start loses ownership immediately to newer ${newer}`, async () => {
      const h = boot(AFTER, ['fade']);
      const oldPending = h.start(older);
      const oldGate = h.gates.fade;
      h.gates.fade = deferred(); // keep newer operation waiting without changing match identity yet
      const newPending = newer === 'quit' ? h.game.quitToMenu() : h.start(newer === 'online');
      const at = h.calls.length;
      oldGate.resolve(); await oldPending;
      assert.deepEqual(h.calls.slice(at), []);
      h.gates.fade.resolve(); await newPending;
      assert.equal(h.G.mode, newer === 'quit' ? 'menu' : 'match');
      assert.equal(h.game.match.attract, newer === 'quit');
    });
  }
}

for (const hook of ['audio', 'menu', 'showcase', 'setup', 'bind', 'start', 'palette']) {
  test(`synchronous ${hook} re-entry cannot finish obsolete startup`, async () => {
    const online = hook === 'bind';
    const h = boot(AFTER);
    h.hooks[hook] = () => { delete h.hooks[hook]; h.game._beginMatchFlow(); };
    await h.start(online);
    assert.equal(h.count('gyro'), 0);
    assert.equal(h.count('fadeOut'), 0);
    if (['audio', 'menu'].includes(hook)) assert.equal(h.count('fade'), 0);
    if (hook === 'showcase') assert.equal(h.initial.disposed, 0);
    if (hook === 'palette') assert.equal(h.count('setup'), 0);
  });
}

test('a stale NetMatch cannot reserve a new startup operation', async () => {
  const h = boot(AFTER);
  const current = h.game._beginMatchFlow();
  await h.game.startNetMatch(h.cfg, { bind() { throw new Error('stale bind'); } });
  assert.equal(h.game._matchFlow, current);
  assert.equal(h.calls.length, 0);
});

for (const online of [false, true]) {
  for (const sameLayout of [false, true]) {
    test(`ordinary ${online ? 'online' : 'offline'} turf start preserves ${sameLayout ? 'same' : 'changed'} layout behavior`, async () => {
      const before = boot(BEFORE), after = boot(AFTER), mapId = sameLayout ? 'old' : 'a';
      const start = h => online ? h.game.startNetMatch({ ...h.cfg, mode: 'turf', map: mapId }, h.nm) : h.game.startMatch({ mapId, mode: 'turf' });
      await start(before); await start(after);
      // The intentional transaction delays old-world disposal until lightmap load.
      // Compare external startup behavior; separate world tests assert disposal ownership.
      const external = h => h.calls.filter(c => !['world', 'disposeResource', 'disposeProps'].includes(c[0]));
      assert.deepEqual(external(after), external(before));
      assert.equal(after.game.match.opts.mode, 'turf');
      assert.equal(after.count('boss'), 0); assert.equal(after.count('world'), Number(!sameLayout));
      assert.equal(after.G.mode, 'match');
    });
  }
}

test('ordinary quit preserves upstream delivery despite intentional leave ownership changes', async () => {
  const before = boot(BEFORE), after = boot(AFTER);
  await before.game.quitToMenu(); await after.game.quitToMenu();
  assert.deepEqual(after.calls, before.calls);
  assert.equal(after.game.match.attract, true); assert.equal(after.G.mode, 'menu');
  assert.equal(after.game.menus.current, 'main');
});

test('rejoining synchronously from room leave invalidates quit instead of adopting the new room', async () => {
  const h = boot(AFTER);
  h.hooks.leave = () => { h.G.net.tr = {}; h.G.net.match = {}; h.G.net.state = 'connecting'; };
  await h.game.quitToMenu();
  assert.equal(h.count('exitLock'), 0); assert.equal(h.count('fade'), 0);
  assert.equal(h.initial.disposed, 0); assert.equal(h.game.menus.current, 'main');
});

for (const kind of ['match', 'null match', 'transport', 'session', 'network match', 'session match']) {
  test(`quit fade does not replace changed ${kind}`, async () => {
    const h = boot(AFTER, ['fade']);
    const pending = h.game.quitToMenu();
    cancel(h, kind);
    const before = h.snapshot(), at = h.calls.length;
    h.gates.fade.resolve(); await pending;
    assert.deepEqual(h.snapshot(), before); assert.deepEqual(h.calls.slice(at), []);
  });
}

test('new startup invalidates quit and room-return fade even before creating its match', async () => {
  for (const method of ['quitToMenu', 'netMatchEnd']) {
    const h = boot(AFTER, ['fade']);
    const pending = h.game[method]();
    const oldGate = h.gates.fade; h.gates.fade = deferred();
    const newer = h.start(false);
    const at = h.calls.length;
    oldGate.resolve(); await pending;
    assert.deepEqual(h.calls.slice(at), []);
    if (method === 'netMatchEnd') assert.equal(h.game._netEnding, false);
    h.gates.fade.resolve(); await newer;
    assert.equal(h.G.mode, 'match');
  }
});

test('ordinary room return preserves results-overlay behavior and rejected fade releases re-entrancy lock', async () => {
  const before = boot(BEFORE), after = boot(AFTER);
  await before.game.netMatchEnd(); await after.game.netMatchEnd();
  assert.deepEqual(after.calls, before.calls);
  assert.equal(after.game._netEnding, false); assert.equal(after.game.menus.current, 'lobby');
  const h = boot(AFTER, ['fade']), pending = h.game.netMatchEnd();
  const flow = h.game._matchFlow;
  await h.game.netMatchEnd(); assert.equal(h.game._matchFlow, flow, 'reentrant return cannot replace operation owner');
  h.gates.fade.reject(new Error('return fade failed'));
  await assert.rejects(pending, /return fade failed/); assert.equal(h.game._netEnding, false);
});

test('negative proof: raw old world completion overwrites a newer world and leaks its lightmap', async () => {
  const h = boot(RAW, ['world']);
  const old = h.game._buildWorld(h.maps[1]);
  const oldGate = h.gates.world;
  h.gates.world = deferred();
  const newer = h.game._buildWorld(h.maps[2]);
  const newTex = { disposed: 0, dispose() { this.disposed++; } };
  h.gates.world.resolve(newTex); await newer;
  const newPaint = h.G.paint;
  const oldTex = { disposed: 0, dispose() { this.disposed++; } };
  oldGate.resolve(oldTex); await old;
  assert.notEqual(h.G.paint, newPaint);
  assert.equal(h.game.stageLightmap, oldTex);
  assert.equal(newTex.disposed, 0, 'newer lightmap was overwritten without cleanup');
});

test('world replacement commits latest only; old staged cleanup cannot dispose newer resources', async () => {
  const h = boot(AFTER, ['world']);
  const originalPaint = h.G.paint;
  const old = h.game._buildWorld(h.maps[1]);
  assert.equal(h.game.layoutId, 'old'); assert.equal(h.G.level.id, 'old'); assert.equal(originalPaint.disposed, 0);
  const oldProps = h.resources.find(r => r instanceof h.game.PropKit);
  assert.equal(oldProps.scene, null); assert.equal(h.G.scene.children.has(oldProps.group), false);
  const oldGate = h.gates.world; h.gates.world = deferred();
  const newer = h.game._buildWorld(h.maps[2]);
  const newTex = { disposed: 0, dispose() { this.disposed++; } };
  h.gates.world.resolve(newTex); await newer;
  const snapshot = h.snapshot(), newProps = h.game.props;
  assert.equal(h.game.layoutId, 'b'); assert.equal(h.G.paint.kind, 'paint:b');
  assert.equal(newProps.scene, h.G.scene); assert.equal(h.G.scene.children.has(newProps.group), true);
  const oldTex = { disposed: 0, dispose() { this.disposed++; } };
  oldGate.resolve(oldTex); await old;
  assert.deepEqual(h.snapshot(), snapshot);
  assert.equal(h.game.stageLightmap, newTex); assert.equal(newTex.disposed, 0);
  assert.equal(oldTex.disposed, 1); assert.equal(oldProps.disposed, 1); assert.equal(newProps.disposed, 0);
});

test('cancelled world keeps old world intact and cleans rejected detached props', async () => {
  const h = boot(AFTER, ['world']);
  const before = h.snapshot(), paint = h.G.paint;
  const pending = h.game._buildWorld(h.maps[1]);
  h.gates.world.reject(new Error('lightmap failure'));
  await assert.rejects(pending, /lightmap failure/);
  assert.deepEqual(h.snapshot(), before); assert.equal(paint.disposed, 0);
  assert.equal(h.resources.find(r => r instanceof h.game.PropKit).disposed, 1);
});

test('boot world builds without an operation; newer start invalidates its pending world', async () => {
  const normal = boot(AFTER); await normal.game._buildWorld(normal.maps[1]);
  assert.equal(normal.G.level.id, 'a');
  const h = boot(AFTER, ['world']);
  const pending = h.game._buildWorld(h.maps[1]);
  h.game._beginMatchFlow();
  const tex = { disposed: 0, dispose() { this.disposed++; } };
  h.gates.world.resolve(tex); await pending;
  assert.equal(h.G.level.id, 'old'); assert.equal(tex.disposed, 1);
});

test('direct attract transition invalidates startup and world continuations', async () => {
  const h = boot(AFTER, ['world']);
  const pending = h.start(false); await h.reached.world.promise;
  h.game._startAttract(); const snapshot = h.snapshot();
  const tex = { disposed: 0, dispose() { this.disposed++; } };
  h.gates.world.resolve(tex); await pending;
  assert.deepEqual(h.snapshot(), snapshot); assert.equal(tex.disposed, 1);
});

test('returning to the already-current layout cancels an older pending replacement', async () => {
  const h = boot(AFTER, ['world']);
  const pending = h.game._buildWorld(h.maps[1]);
  await h.game._buildWorld(h.maps[0]);
  const tex = { disposed: 0, dispose() { this.disposed++; } };
  h.gates.world.resolve(tex); await pending;
  assert.equal(h.G.level.id, 'old'); assert.equal(tex.disposed, 1);
});

test('an already-cancelled flow cannot reserve or cancel a newer world build', async () => {
  const h = boot(AFTER, ['world']);
  const oldFlow = h.game._beginMatchFlow(); h.game._beginMatchFlow();
  const newer = h.game._buildWorld(h.maps[2]);
  const owner = h.game._worldBuild;
  await h.game._buildWorld(h.maps[1], oldFlow);
  assert.equal(h.game._worldBuild, owner);
  h.gates.world.resolve(null); await newer;
  assert.equal(h.game.layoutId, 'b');
});

test('selected pack loading preserves the active world on rejection and does not allocate replacement props', async () => {
  const h = boot(AFTER), gate = deferred(), before = h.snapshot(), paint = h.G.paint;
  h.game.preparePropPacks = (id, current) => { assert.equal(id, 'a'); assert.equal(current(), true); return gate.promise; };
  const pending = h.game._buildWorld(h.maps[1]);
  assert.deepEqual(h.snapshot(), before); assert.equal(h.resources.some(r => r instanceof h.game.PropKit), false);
  gate.reject(Error('optional pack failed')); await assert.rejects(pending, /optional pack failed/);
  assert.deepEqual(h.snapshot(), before); assert.equal(paint.disposed, 0);
});

test('a superseded selected pack continuation cannot allocate or publish a stale replacement', async () => {
  const h = boot(AFTER), gate = deferred(); let isCurrent;
  h.game.preparePropPacks = (id, current) => { if (id === 'a') { isCurrent = current; return gate.promise; } return Promise.resolve(true); };
  const old = h.game._buildWorld(h.maps[1]);
  await h.game._buildWorld(h.maps[2]); const snapshot = h.snapshot(), allocations = h.resources.length;
  assert.equal(isCurrent(), false); gate.resolve(true); await old;
  assert.deepEqual(h.snapshot(), snapshot); assert.equal(h.resources.length, allocations); assert.equal(h.game.layoutId, 'b');
});

test('actual upstream PropKit supports null scene and disposes detached geometry/material/texture ownership', async () => {
  const THREE = await import('../../../inkwave-public/vendor/three/build/three.module.js');
  const props = fs.readFileSync(new URL('../../../inkwave-public/src/world/props-core.js', import.meta.url), 'utf8');
  const builder = section(props, 'class Builder {', '\n// ------------------------------------------------------------------------------------------------ neon path helpers');
  const klass = section(props, 'export class PropKit {', '\nexport const PROP_TYPES').replace('export ', '');
  const PropKit = vm.runInNewContext(`${section(props, 'const TPL = new Map();', 'const kf =')}\n${builder}\n${klass}\nPropKit`, { THREE, Math });
  const kit = new PropKit(null, { quality: 'high', headless: true });
  assert.equal(kit.scene, null); assert.equal(kit.group.parent, null);
  assert.equal(kit.build(), kit);
  const disposed = { geometry: 0, template: 0, material: 0, texture: 0 };
  const geometry = new THREE.BoxGeometry(), template = new THREE.BoxGeometry(), material = new THREE.MeshBasicMaterial(), texture = new THREE.Texture();
  for (const [name, item] of [['geometry', geometry], ['template', template], ['material', material], ['texture', texture]]) item.addEventListener('dispose', () => disposed[name]++);
  const mesh = new THREE.Mesh(geometry, material);
  kit.group.add(mesh); kit._meshes.push(mesh); kit.mat = { paint: material }; kit._tpl.fixture = template; kit.atlas = texture;
  kit.dispose();
  assert.deepEqual(disposed, { geometry: 1, template: 1, material: 1, texture: 1 });
  assert.equal(kit.group.children.length, 0); assert.equal(kit._disposed, true);
  const attached = new PropKit(null, { headless: true }), scene = new THREE.Scene();
  attached.scene = scene; scene.add(attached.group);
  assert.equal(attached.group.parent, scene);
  attached.dispose(); assert.equal(attached.group.parent, null);
});

test('actual delayed boss warming skips disposed/superseded match and preserves active compilation', async () => {
  for (const stale of [false, true]) {
    const h = boot(AFTER), ready = deferred();
    delete h.game._warmCharacters;
    h.game.match = { actors: [], boss: { model: { ready: ready.promise }, warm: () => { h.calls.push(['bossWarm']); return [{}]; } } };
    const flow = h.game._beginMatchFlow();
    const pending = h.game._warmCharacters(h.game.match, flow);
    if (stale) h.game._beginMatchFlow();
    ready.resolve(); await pending;
    assert.equal(h.count('bossWarm'), Number(!stale)); assert.equal(h.count('compile'), Number(!stale));
  }
});

function resultFixture(source, boss, online = false, existingFlow = true) {
  const h = boot(source, ['fade']), judge = deferred(), timers = [];
  const config = fs.readFileSync(new URL('../../../inkwave-public/src/config.js', import.meta.url), 'utf8');
  const progressionAt = config.indexOf('export const PROGRESSION = {'), progressionEnd = config.indexOf('\n};', progressionAt);
  assert.ok(progressionAt >= 0 && progressionEnd > progressionAt);
  vm.runInContext(config.slice(progressionAt, progressionEnd + 3).replace('export ', '') + '\nglobalThis.PROGRESSION = PROGRESSION;', h.context);
  h.context.TEAM_NAMES = ['A', 'B'];
  h.context.turfExperience = turfExperience;
  h.context.turfPoints = turfPoints;
  h.context.saveJSON = (key, profile) => h.calls.push(['saveProfile', key, { ...profile }]);
  h.context.setTimeout = (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; };
  h.G.teamHex = ['#f80', '#05f']; h.G.teamColors = ['orange', 'blue'];
  h.G.audio.play = sound => h.calls.push(['resultSound', sound]);
  if (online) { h.G.netm = h.nm; h.nm.sendEnd = () => h.calls.push(['sendEnd']); }
  else { h.G.net = null; h.G.netm = null; }
  const actor = { team: 0, name: 'A', weaponId: 'shooter', stats: { turf: 10.4, splats: 1, deaths: 0, bossDmg: 125 }, character: { style: {} }, isLocal: true, slot: 0 };
  const match = h.game.match;
  Object.assign(match, {
    state: 'judge', local: actor, actors: [actor],
    result: { mode: boss ? 'boss' : 'turf', coverage: [.6, .4], winner: 0, boss: { win: true, name: 'Boss', hp: 0, maxHp: 500, time: 60, phase: 2 } },
    setState(state) { this.state = state; h.calls.push(['resultState', state]); },
  });
  h.game.profile = { name: 'Player', weapon: 'shooter', level: 1, xp: 1100, matches: 3, wins: 2, totalTurf: 45 };
  const initialProfile = { ...h.game.profile };
  h.game.palette = { names: ['A', 'B'] };
  h.game.rig.overview = () => h.calls.push(['overview']);
  h.game.hud.judge = () => judge.promise;
  h.game.showcase.showResults = (...args) => h.calls.push(['podium', ...args]);
  h.game.menus.showResults = data => h.calls.push(['resultData', data]);
  if (existingFlow) h.game._beginMatchFlow();
  return {
    ...h, judge, timers, initialProfile,
    async resolveResults(pending) {
      if (boss) timers.find(t => t.ms === 400).fn(); else judge.resolve();
      await pending;
    },
    fire(ms) { const timer = timers.find(t => t.ms === ms); assert.ok(timer, `result timer ${ms}`); timer.fn(); },
  };
}

function beginDeparture(h, operation) {
  if (operation === 'quit') return h.game.quitToMenu();
  if (operation === 'room return') return h.game.netMatchEnd();
  return h.start(operation === 'online start');
}

for (const boss of [false, true]) {
  for (const operation of ['quit', 'offline start', 'online start', 'room return']) {
    const online = operation === 'online start' || operation === 'room return';
    test(`negative composition proof: old ${boss ? 'boss' : 'turf'} results escape during actual ${operation} fade`, async () => {
      const h = resultFixture(RESULT_FLOW_BEFORE, boss, online);
      const originalMatch = h.game.match, pending = h.game._judge();
      const departure = beginDeparture(h, operation);
      assert.equal(h.game.match, originalMatch, 'fade has not replaced match');
      await h.resolveResults(pending);
      assert.equal(h.count('saveProfile'), Number(boss || !online)); assert.equal(h.count('resultData'), 1);
      assert.equal(h.game.menus.current, 'results');
      h.gates.fade.resolve(); await departure;
    });
    test(`${boss ? 'boss' : 'turf'} result continuation stops during actual ${operation} fade before match replacement`, async () => {
      const h = resultFixture(AFTER, boss, online);
      const originalMatch = h.game.match, pending = h.game._judge();
      const departure = beginDeparture(h, operation), at = h.calls.length;
      assert.equal(h.game.match, originalMatch);
      await h.resolveResults(pending);
      assert.deepEqual(h.game.profile, h.initialProfile);
      assert.deepEqual(h.calls.slice(at), [], 'no XP/UI/state/sound continuation');
      assert.equal(h.timers.some(t => t.ms === 2600 || t.ms === 12000), false);
      assert.equal(h.game.menus.current, null);
      h.gates.fade.resolve(); await departure;
      if (operation === 'room return') assert.equal(h.game._netEnding, false);
      assert.equal(h.G.mode, operation.includes('start') ? 'match' : 'menu');
    });
  }
  for (const existingFlow of [false, true]) {
    test(`normal ${boss ? 'boss' : 'turf'} results preserve scoring/delivery with ${existingFlow ? 'existing' : 'absent'} operation generation`, async () => {
      const before = resultFixture(RESULT_FLOW_BEFORE, boss, true, existingFlow), after = resultFixture(AFTER, boss, true, existingFlow);
      await before.resolveResults(before.game._judge()); await after.resolveResults(after.game._judge());
      assert.deepEqual(after.game.profile, before.game.profile);
      assert.deepEqual(JSON.parse(JSON.stringify(after.calls)), JSON.parse(JSON.stringify(before.calls)));
      assert.equal(after.count('saveProfile'), Number(boss)); assert.equal(after.count('resultData'), 1);
      let returning;
      const actualReturn = after.game.netMatchEnd;
      after.game.netMatchEnd = function () { return (returning = actualReturn.call(this)); };
      after.fire(12000); assert.equal(after.count('sendEnd'), 1);
      assert.equal(after.game._netEnding, true, 'legitimate room-end owns its new return flow');
      after.gates.fade.resolve();
      await returning;
      assert.equal(after.game._netEnding, false); assert.equal(after.game.menus.current, 'lobby');
    });
  }
  for (const operation of ['quit', 'offline start', 'online start', 'room return']) {
    test(`${boss ? 'boss' : 'turf'} delayed callbacks stop during actual ${operation} fade`, async () => {
      const h = resultFixture(AFTER, boss, true);
      await h.resolveResults(h.game._judge());
      const match = h.game.match, departure = beginDeparture(h, operation), at = h.calls.length;
      assert.equal(h.game.match, match); assert.equal(match.state, 'results');
      h.fire(12000); if (!boss) h.fire(2600);
      assert.deepEqual(h.calls.slice(at), [], 'old timers do not sendEnd/play music/begin another return');
      h.gates.fade.resolve(); await departure;
    });
  }
}

test('normal same-generation turf results still play their music', async () => {
  const h = resultFixture(AFTER, false);
  await h.resolveResults(h.game._judge()); h.fire(2600);
  assert.deepEqual(h.calls.find(c => c[0] === 'music'), ['music', 'results_win']);
});

for (const phase of ['fetch', 'metadata', 'PNG']) {
  test(`actual lightmap loader finishing ${phase} after world replacement disposes only old texture`, async () => {
    const h = boot(AFTER), gate = deferred(), reached = deferred();
    const tex = { disposed: 0, dispose() { this.disposed++; } };
    const metadata = { ppm: 5, size: 64, hash: 'good' };
    const response = { json: () => { if (phase === 'metadata') { reached.resolve(); return gate.promise; } return Promise.resolve(metadata); } };
    delete h.game._loadLightmap;
    h.context.fetch = () => { if (phase === 'fetch') { reached.resolve(); return gate.promise; } return Promise.resolve(response); };
    h.context.THREE.TextureLoader = class { loadAsync() { if (phase === 'PNG') { reached.resolve(); return gate.promise; } return Promise.resolve(tex); } };
    const pending = h.game._buildWorld(h.maps[1]); await reached.promise;
    const newerTex = { disposed: 0, dispose() { this.disposed++; } };
    h.game._loadLightmap = async () => newerTex;
    await h.game._buildWorld(h.maps[2]);
    gate.resolve(phase === 'fetch' ? response : phase === 'metadata' ? metadata : tex); await pending;
    assert.equal(tex.disposed, 1); assert.equal(newerTex.disposed, 0);
    assert.equal(h.game.stageLightmap, newerTex); assert.equal(h.G.level.id, 'b');
  });
}

test('start adapter is fail-closed, requires results predecessor and leaves unrelated modules unchanged', () => {
  assert.equal(adaptStart('src/net/session.js', BEFORE), BEFORE);
  assert.throws(() => adaptStart('src/main.js', ''), /start conflict/);
  assert.throws(() => adaptStart('src/main.js', RAW), /start conflict/);
  assert.throws(() => adaptStart('src/main.js', AFTER), /start conflict/);
  for (const anchor of ['  async startMatch(o = {}) {', '  async startNetMatch(cfg, nm) {', '  async _buildWorld(map) {', '  async quitToMenu() {', '  async _warmCharacters(m) {', '  _startAttract() {', '  async netMatchEnd() {', '  async _bossResults() {', '  async _judge() {']) {
    assert.throws(() => adaptStart('src/main.js', BEFORE.replace(anchor, 'changed upstream')), /start conflict/);
    assert.throws(() => adaptStart('src/main.js', BEFORE + '\n' + anchor), /start conflict/);
  }
  const closure = '    const resultsCurrent = () => this.match === m && G.netm === netm && G.net === net && net?.tr === room;';
  for (const [start, end] of [['  async _bossResults() {', '\n  async _judge() {'], ['  async _judge() {', '\n  _fade(to, ms)']]) {
    const original = section(BEFORE, start, end);
    assert.throws(() => adaptStart('src/main.js', BEFORE.replace(original, original.replace(closure, 'changed result owners'))), /start conflict/);
    assert.throws(() => adaptStart('src/main.js', BEFORE.replace(original, original.replace(closure, closure + '\n' + closure))), /start conflict/);
  }
});

function offlineUi(held = []) {
  const h = boot(PRODUCTION, held);
  Object.assign(h.G.net, { state:'offline', tr:null, match:null });
  return h;
}

function menuStart(h, source = PRODUCTION) {
  const line = source.match(/^      startMatch: \(o\) => self\.[^\n]+/m)?.[0];
  assert.ok(line,'actual composed menu API entry');
  const api = vm.runInNewContext(`({${line}})`,{self:h.game});
  return api.startMatch({mapId:'a',mode:'boss'});
}

for (const phase of ['audioReady','boss','world','warm']) test(`#1184 real menu API recovers current ${phase} rejection and permits retry`,async()=>{
  const h=offlineUi([phase]), toasts=[];
  h.game.menus.toast=(...args)=>toasts.push(args);
  const pending=menuStart(h);
  await h.reached[phase].promise;
  assert.equal(h.count('recordedShot'),1,'production recorded-audio gate was entered');
  assert.equal(h.count(phase),1,'the intended failing phase was reached');
  if(phase==='audioReady') assert.equal(h.count('boss'),0,'audio readiness blocks downstream startup');
  h.gates[phase].reject(new Error('temporary '+phase));
  await pending;
  assert.equal(h.G.mode,'menu'); assert.equal(h.game.menus.current,'main');
  assert.equal(h.game.match.attract,true); assert.equal(h.game.match.disposed,0);
  assert.equal(h.count('exitLock'),1); assert.equal(h.count('fadeOut'),1);
  assert.equal(toasts.length,1);
  h.gates[phase]=deferred();
  h.gates[phase].resolve(phase==='boss'?{BOSS_MODE:{duration:240}}:undefined);
  await menuStart(h);
  assert.equal(h.G.mode,'match',h.calls.filter(c=>c[0]==='error').map(c=>String(c.at(-1))).join('\n')); assert.equal(h.game.match.attract,false);
  assert.equal(toasts.length,1,'successful retry adds no failure message');
});

test('#1184 negative control: the old real menu entry propagates rejection and never uncovers or restores its menu',async()=>{
  const h=offlineUi(['boss']);
  const oldApi=PRODUCTION.replace('startMatch: (o) => self._startMenuMatch(o),','startMatch: (o) => self.startMatch(o),');
  assert.notEqual(oldApi,PRODUCTION);
  const pending=menuStart(h,oldApi); await h.reached.boss.promise;
  h.gates.boss.reject(new Error('network import failure'));
  await assert.rejects(pending,/network import failure/);
  assert.equal(h.game.menus.current,null); assert.equal(h.count('fade'),1); assert.equal(h.count('fadeOut'),0);
  assert.equal(h.initial.disposed,1,'startup had already retired the previous attract match');
});

for(const newer of ['retry','quit']) test(`#1184 stale rejection cannot replace a newer ${newer}`,async()=>{
  const h=offlineUi(['boss']),toasts=[];
  h.game.menus.toast=x=>toasts.push(x);
  const old=menuStart(h); await h.reached.boss.promise; const oldGate=h.gates.boss;
  h.gates.boss=deferred();h.gates.boss.resolve({BOSS_MODE:{duration:240}});
  await (newer==='retry'?menuStart(h):h.game.quitToMenu());
  const before=h.snapshot(),at=h.calls.length;
  oldGate.reject(new Error('obsolete load failure')); await old;
  assert.deepEqual(h.snapshot(),before); assert.deepEqual(h.calls.slice(at),[]); assert.equal(toasts.length,0);
});

test('#1184 synchronous re-entry and throw cannot give old UI recovery ownership of the replacement',async()=>{
  const h=offlineUi(),toasts=[];let replacement;
  h.game.menus.toast=x=>toasts.push(x);
  h.hooks.audio=()=>{delete h.hooks.audio;replacement=menuStart(h);throw new Error('obsolete synchronous failure');};
  await menuStart(h); await replacement;
  assert.equal(h.G.mode,'match'); assert.equal(h.game.match.attract,false);
  assert.equal(h.count('exitLock'),0);assert.equal(toasts.length,0);
});

test('#1184 repeated current failures each recover once and leave the main menu usable',async()=>{
  const h=offlineUi(['boss']),toasts=[];h.game.menus.toast=x=>toasts.push(x);
  for(let i=0;i<5;i++) {
    h.gates.boss=deferred(); h.reached.boss=deferred();
    const pending=menuStart(h); await h.reached.boss.promise;h.gates.boss.reject(new Error('attempt '+i));await pending;
    assert.equal(h.game.menus.current,'main');assert.equal(h.game.match.attract,true);
    assert.equal(h.game.match.disposed,0); assert.equal(h.game._matchFlow,null);
    assert.equal(h.count('exitLock'),i+1);assert.equal(h.count('fadeOut'),i+1);assert.equal(toasts.length,i+1);
  }
});

test('#1184 actual Boss loader retries rejected acquisition while coalescing pending/successful loads',async()=>{
  for(const baseline of [true,false]) {
    const code=section(baseline?RAW:PRODUCTION,'  async _loadBoss() {','\n  // lamps, signs');
    const gates=[];
    const Game=vm.runInNewContext(`class Game{${code}};Game`,{loadLazyModule:()=>{const gate=deferred();gates.push(gate);return gate.promise;}});
    const game=new Game(),p=game._loadBoss(),same=game._loadBoss();assert.equal(gates.length,1);
    gates[0].reject(new Error('temporary fetch failure'));
    await Promise.all([assert.rejects(p,/temporary/),assert.rejects(same,/temporary/)]);
    const retry=game._loadBoss();
    if(baseline){assert.equal(gates.length,1);await assert.rejects(retry,/temporary/);continue;}
    assert.equal(gates.length,2);const module={BOSS_MODE:{duration:240}};gates[1].resolve(module);
    assert.equal(await retry,module);assert.equal(await game._loadBoss(),module);assert.equal(gates.length,2);
  }
});

test('#1184 final loading-cache instrumentation still records the real menu attempt and only successful readiness',async()=>{
  const emitted=adaptCompiledMain(PRODUCTION).code;
  const h=boot(emitted,['boss']),marks=[],ready=[];
  Object.assign(h.G.net,{state:'offline',tr:null,match:null});
  h.context.__inkwaveStartup={mark:name=>marks.push(name),battleReady:game=>ready.push(game)};
  h.game.menus.toast=()=>{};
  const first=menuStart(h,emitted);await h.reached.boss.promise;
  h.gates.boss.reject(new Error('first load failed'));await first;
  assert.deepEqual(marks,['first-battle-request']);assert.equal(ready.length,0);
  h.gates.boss=deferred();h.gates.boss.resolve({BOSS_MODE:{duration:240}});
  await menuStart(h,emitted);
  assert.deepEqual(marks,['first-battle-request','first-battle-request']);
  assert.deepEqual(ready,[h.game]);assert.equal(h.game.match.attract,false);
});

test('recorded audio readiness holds the real menu startup before boss loading',async()=>{
  const h=offlineUi(['audioReady']);
  const pending=menuStart(h); await h.reached.audioReady.promise;
  await Promise.resolve();
  assert.deepEqual(h.calls.find(c=>c[0]==='recordedShot'),['recordedShot','shooter']);
  assert.equal(h.count('boss'),0); assert.notEqual(h.G.mode,'match');
  h.gates.audioReady.resolve(true); await pending;
  assert.equal(h.count('boss'),1); assert.equal(h.G.mode,'match');
});

test('negative control: missing recorded-audio contract recovers before boss startup',async()=>{
  const h=offlineUi(),toasts=[]; h.game.menus.toast=x=>toasts.push(x);
  delete h.G.audio.requireRecordedMainShot;
  await menuStart(h);
  assert.equal(h.G.mode,'menu'); assert.equal(h.game.menus.current,'main');
  assert.equal(h.count('boss'),0); assert.equal(h.count('recordedShot'),0);
  // Recovery may warm the replacement attract match; it must not enter boss startup.
  assert.equal(toasts.length,1);
  assert.ok(h.calls.some(c=>c[0]==='error' && c.some(x=>String(x).includes('Recorded weapon audio is not installed'))));
});

test('negative control: old menu entry propagates recorded-audio rejection without recovery',async()=>{
  const h=offlineUi(['audioReady']);
  const oldApi=PRODUCTION.replace('startMatch: (o) => self._startMenuMatch(o),','startMatch: (o) => self.startMatch(o),');
  assert.notEqual(oldApi,PRODUCTION);
  const pending=menuStart(h,oldApi); await h.reached.audioReady.promise;
  const rejected=assert.rejects(pending,/recorded MP3 unavailable/);
  h.gates.audioReady.reject(new Error('recorded MP3 unavailable')); await rejected;
  assert.equal(h.count('boss'),0); assert.equal(h.count('fadeOut'),0);
  assert.equal(h.game.menus.current,null);
});


function rematch(h) {const line=PRODUCTION.match(/^      rematch: \(\) => self\.[^\n]+/m)?.[0];assert.ok(line);return vm.runInNewContext(`({${line}})`,{self:h.game}).rematch();}
function resultRig(phase){const h=boot(PRODUCTION,phase?[phase]:[]);Object.assign(h.G.net,{state:'offline',tr:null,match:null});h.G.mode='match';h.game.match.attract=false;h.game.match.state='results';h.game.menus.current='loadout';h.game.lastMatchOpts={mapId:'a',mode:'turf'};return h;}
for (const phaseName of ['world','warm']) test('result rematch recovers '+phaseName+' rejection and permits retry',async()=>{
 const h=resultRig(phaseName),toasts=[];h.game.menus.toast=x=>toasts.push(x);const pending=rematch(h),caught=pending.catch(e=>e);await h.reached[phaseName].promise;assert.equal(h.game.menus.current,null);h.gates[phaseName].reject(Error('temporary '+phaseName));await caught;
 assert.equal(h.game.menus.current,'main');assert.equal(h.G.mode,'menu');assert.equal(toasts.length,1);assert.equal(h.game.match.attract,true);assert.equal(h.count('fadeOut'),1);
 h.gates[phaseName]=deferred();h.gates[phaseName].resolve();await rematch(h);assert.equal(h.G.mode,'match');assert.equal(h.game.match.attract,false);assert.equal(toasts.length,1);
});
test('late failed rematch cannot overwrite newer successful retry',async()=>{const h=resultRig('warm'),toasts=[];h.game.menus.toast=x=>toasts.push(x);const pending=rematch(h),caught=pending.catch(e=>e);await h.reached.warm.promise;const old=h.gates.warm;h.gates.warm=deferred();h.gates.warm.resolve();await rematch(h);const before=h.snapshot(),at=h.calls.length;old.reject(Error('old'));await caught;assert.deepEqual(h.snapshot(),before);assert.deepEqual(h.calls.slice(at),[]);assert.equal(toasts.length,0);});
test('direct core start still rejects instead of consuming caller error',async()=>{const h=resultRig('world');const pending=h.game.startMatch(h.game.lastMatchOpts);const caught=assert.rejects(pending,/core failure/);await h.reached.world.promise;h.gates.world.reject(Error('core failure'));await caught;assert.equal(h.game.menus.current,null);});
test('real rematch API preserves exact last options and returned promise',()=>{const line=PRODUCTION.match(/^      rematch: \(\) => self\.[^\n]+/m)?.[0];for(const opts of [{mapId:'a',duration:90,mode:'turf'},{mapId:'b',mode:'boss'},undefined]){const marker=Promise.resolve('normal'),calls=[],self={lastMatchOpts:opts,startMatch(o){calls.push(o);return marker;},_startMenuMatch(o){calls.push(o);return marker;}};const api=vm.runInNewContext(`({${line}})`,{self});assert.equal(api.rematch(),marker);assert.equal(calls.length,1);if(opts)assert.equal(calls[0],opts);else assert.equal(Object.keys(calls[0]).length,0);}});

test('試合 Worker の既定値は 公開版の原典ステージのオフラインナワバリに限定し、URL 指定を優先する', async () => {
  const run = async ({ query = '', mode = 'turf', native = true, online, range, unavailable, reject } = {}) => {
    const load = "import('../patches/splatoon3/runtime/match-owner.mjs')";
    assert.equal(PRODUCTION.split(load).length, 2);
    const h = boot(PRODUCTION.replace(load, 'loadMatchWorker()'));
    h.game.matchWorkerStats = { state: 'closed' };
    h.G.level.native = native;
    h.context.nativeSpawnYaw = () => 0;
    h.context.params = new URLSearchParams(query);
    if (range) h.context.isRangeMap = () => true;
    if (!unavailable) h.context.Worker = class {};
    let imports = 0, prepared = null;
    h.context.loadMatchWorker = async () => {
      imports++;
      if (reject) throw Error('offline chunk unavailable');
      return {
        setup(m) { m.setup(); },
        prepare(game, G, m, flow, selected) {
          assert.equal(flow.current(), true);
          assert.equal(m._simulationOwner, undefined);
          prepared = selected;
        },
      };
    };
    if (online) await h.game.startNetMatch({ ...h.cfg, mode, map: 'old', roster: [{ nid: 1, team: 0, slot: 0, owner: 'me', bot: false, weapon: 'shooter' }] }, h.nm);
    else await h.game.startMatch({ mapId: 'old', mode });
    assert.equal(h.game.match._simulationOwner, undefined);
    assert.equal(h.count('setup'), 1);
    assert.equal(h.count(online ? 'bind' : 'start'), 1);
    assert.equal(h.G.mode, 'match');
    const override = new URLSearchParams(query).get('matchWorker') ?? '1';
    const reason = online ? 'online' : range ? 'practice' : mode !== 'turf' ? 'non-turf' :
      !native ? 'non-native-stage' : ({ '1':'worker', '0':'disabled', verify:'verify' })[override] ?? 'invalid-override';
    assert.equal(h.game.matchWorkerAdmissionReason, reason);
    return { imports, prepared, state: h.game.matchWorkerStats?.state };
  };
  const main = { imports: 0, prepared: null, state: undefined };
  const worker = { imports: 1, prepared: '1', state: undefined };
  assert.deepEqual(await run(), worker);
  assert.deepEqual(await run({query:'matchWorker=1'}), worker);
  for (const value of ['0', '', 'false', 'bad']) assert.deepEqual(await run({query:'matchWorker='+value}), main);
  assert.deepEqual(await run({query:'matchWorker=verify'}), {...worker, prepared:'verify'});
  for (const options of [{online:true}, {range:true}, {native:false}, ...['tower','zones','rainmaker','clams','boss'].map(mode => ({mode}))]) {
    assert.deepEqual(await run(options), main, JSON.stringify(options));
    assert.deepEqual(await run({...options, query:'matchWorker=1'}), main, JSON.stringify(options));
  }
  assert.deepEqual(await run({unavailable:true}), {...main, state:'fallback'});
  assert.deepEqual(await run({reject:true}), {...main, imports:1, state:'fallback'});
});

test('production startup measures only its owned world and character awaits without altering flow order',async()=>{
  const h=boot(PRODUCTION,['world','warm']);
  let stamp=0;
  const observed=[];
  h.game._iwGameCpu={beginAsync(kind){
    observed.push([kind,'enter',stamp]);
    return {finish(returned){observed.push([kind,returned?'returned':'threw',stamp]);}};
  }};
  const pending=h.start(false);
  await h.reached.world.promise;
  assert.deepEqual(observed,[['game.readiness.world','enter',0]]);
  stamp=47;
  h.gates.world.resolve({dispose(){}});
  await h.reached.warm.promise;
  assert.deepEqual(observed,[
    ['game.readiness.world','enter',0],['game.readiness.world','returned',47],
    ['game.readiness.characters','enter',47],
  ]);
  stamp=81;h.gates.warm.resolve();await pending;
  assert.deepEqual(observed.at(-1),['game.readiness.characters','returned',81]);
  assert.ok(h.calls.some(x=>x[0]==='start'));
});
