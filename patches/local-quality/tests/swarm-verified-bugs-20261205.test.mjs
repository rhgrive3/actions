import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { validResultPacket } from '../../network-replication/result-admission.mjs';
import { installClock, installGame } from '../../splatoon3/runtime/clock.mjs';
import { readCustomMatch, writeCustomMatch } from '../../splatoon3/runtime/custom-match-rules.mjs';
import { installMusicPlatform } from '../platform-audio.mjs';
import { installMusicIdle } from '../music-idle.mjs';

const read = relative => fs.readFileSync(fileURLToPath(new URL('../../../' + relative, import.meta.url)), 'utf8');

// H1-1 + H3-1: renderer.js context restore rebakes GPU-only targets & match startup is terminal
function createRendererHarness({ match = null, mode = 'menu', netState = 'offline', matchFlow = null, menuCurrent = 'main' }) {
  const composed = adaptBuildSource('src/core/renderer.js', read('inkwave-public/src/core/renderer.js'));
  const start = composed.indexOf('export class Renderer {');
  const classSource = composed.slice(start).replace('export class Renderer {', 'class Renderer {') + '\nglobalThis.Renderer = Renderer;';
  const el = () => ({
    listeners: {}, children: [], style: {}, textContent: '', className: '',
    setAttribute() {}, append(...x) { this.children.push(...x); }, appendChild(x) { this.children.push(x); },
    addEventListener(k, fn) { this.listeners[k] = fn; }, remove() { this.removed = true; }, focus() {},
  });
  const canvas = el(), body = el(), container = el();
  const calls = { texlibRebake: 0, envSetTheme: [], lobbyRebake: 0, paintClear: 0, netLeave: 0 };
  const renderer = { domElement: canvas, debug: {}, info: {}, shadowMap: {}, setClearColor() {}, resetState() {} };
  const net = { active: netState !== 'offline', state: netState, leave() { calls.netLeave++; this.active = false; } };
  const env = { theme: 'sunset', envMap: { id: 'rebaked-env' }, setTheme(t) { calls.envSetTheme.push(t); } };
  const scene = { environment: null };
  const showcaseScene = { environment: null };
  const G = {
    mode, match, net, env, scene,
    paint: { clear() { calls.paintClear++; } },
    mobile: { touch: true },
    game: {
      _matchFlow: matchFlow,
      menus: { current: menuCurrent },
      texlib: { rebake() { calls.texlibRebake++; } },
      showcase: {
        scene: showcaseScene,
        _releasePortraitTargets() {},
        lob: { scene: { environment: null }, set: { environment: { id: 'rebaked-lobby-env' }, _rebakeEnv() { calls.lobbyRebake++; return this.environment; } } },
      },
    },
  };
  const timers = [];
  const ctx = vm.createContext({
    THREE: { WebGLRenderer: class { constructor() { return renderer; } }, SRGBColorSpace: 1, NeutralToneMapping: 2, PCFShadowMap: 3, HalfFloatType: 1016, UnsignedByteType: 1009 },
    G, window: { location: { reload() {} } }, document: { body, createElement: el },
    location: { search: '' }, URLSearchParams, console,
    setTimeout: (fn, ms) => { timers.push({ fn, ms, cleared: false }); return timers.length; },
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].cleared = true; },
    effectiveQuality: () => ({}), deviceProfile: () => ({ touch: true }),
    createComposer: () => ({}), createComposerRenderTarget: () => ({}), installPausedFrameRetention: () => {},
  });
  vm.runInContext(classSource, ctx);
  const unit = new ctx.Renderer(container, {});
  unit.scene = scene; unit.camera = {};
  unit._buildComposer = () => {};
  unit.resize = () => {};
  return { unit, canvas, body, G, calls, scene, showcaseScene };
}

test('H1-1: non-battle webglcontextrestored rebakes texlib, env, lobby envMap, and clears attract paint', () => {
  const f = createRendererHarness({ match: { paused: false, attract: true }, mode: 'menu', menuCurrent: 'main' });
  f.canvas.listeners.webglcontextlost({ preventDefault() {} });
  f.canvas.listeners.webglcontextrestored({});
  assert.equal(f.unit._contextLost, false);
  assert.equal(f.calls.texlibRebake, 1);
  assert.deepEqual(f.calls.envSetTheme, ['sunset']);
  assert.equal(f.scene.environment, f.G.env.envMap);
  assert.equal(f.showcaseScene.environment, f.G.env.envMap);
  assert.equal(f.calls.lobbyRebake, 1);
  assert.equal(f.G.game.showcase.lob.scene.environment, f.G.game.showcase.lob.set.environment);
  assert.equal(f.calls.paintClear, 1);
});

test('H1-1: composed texlib.js exposes rebake() guarded by disposed flag', () => {
  const composed = adaptBuildSource('src/world/texlib.js', read('inkwave-public/src/world/texlib.js'));
  assert.match(composed, /rebake\(\)\s*\{\s*if \(this\.disposed\) return;/);
});

test('H3-1: context loss during match startup (offline or online) is terminal so fade never soft-locks', () => {
  for (const cfg of [
    { match: null, netState: 'offline', matchFlow: {}, menuCurrent: null },
    { match: { attract: true }, netState: 'starting', matchFlow: {}, menuCurrent: null },
  ]) {
    const f = createRendererHarness(cfg);
    f.canvas.listeners.webglcontextlost({ preventDefault() {} });
    assert.equal(f.unit._contextLostInMatch, true);
    assert.equal(f.body.children.length, 1, 'terminal reload modal shown immediately');
    if (cfg.netState === 'starting') assert.equal(f.calls.netLeave, 1, 'online startup leaves net to prevent false READY');
    f.canvas.listeners.webglcontextrestored({});
    assert.equal(f.unit._contextLost, true, 'does not clear terminal flag on restore');
  }
});

// H2-1: setLoadout on static loadout screen hides showcase instead of constructing invisible 3D character
test('H2-1: composed main.js setLoadout calls showcase.hide() instead of showLoadout()', () => {
  const composed = adaptBuildSource('src/main.js', read('inkwave-public/src/main.js'));
  assert.ok(!composed.includes("if (self.menus?.current === 'loadout') self.showcase.showLoadout("));
  assert.ok(composed.includes("if (self.menus?.current === 'loadout') self.showcase.hide();"));
});

// H2-2: Showcase._bindDrag handles pointercancel, pointerId filtering, and _clear reset
test('H2-2: composed showcase.js handles pointercancel, pointerId filtering, and _clear() drag reset', () => {
  const composed = adaptBuildSource('src/game/showcase.js', read('inkwave-public/src/game/showcase.js'));
  assert.ok(composed.includes("addEventListener('pointercancel', this._iwPointerUp)"));
  assert.ok(composed.includes("globalThis.removeEventListener?.('pointercancel', this._iwPointerUp)"));
  assert.ok(composed.includes('id: e.pointerId ?? null'));
  assert.match(composed, /_clear\(\)\s*\{\s*this\.drag = null;/);
});

// H3-2: background guest disconnect latch resets when tab becomes visible again
test('H3-2: hidden guest disconnect works across multiple matches in the same tab', () => {
  const oldDoc = globalThis.document;
  const listeners = new Map();
  globalThis.document = {
    hidden: false,
    addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
  };
  try {
    let leaves = 0, aborts = 0;
    const net = { isHost: false, state: 'match', leave() { leaves++; this.state = 'offline'; } };
    const G = { net, netm: { id: 1 }, game: { netMatchAborted() { aborts++; } } };
    installClock({ G });
    class DummyGame { _loop() {} _frame() {} }
    installGame(DummyGame);
    const fire = () => { for (const fn of listeners.get('visibilitychange') || []) fn(); };

    // Match 1: hide -> leaves once; duplicate hide -> ignored
    globalThis.document.hidden = true; fire(); fire();
    assert.equal(leaves, 1); assert.equal(aborts, 1);

    // Return to foreground, join Match 2, hide again -> must leave again!
    globalThis.document.hidden = false; fire();
    net.state = 'match'; G.netm = { id: 2 };
    globalThis.document.hidden = true; fire();
    assert.equal(leaves, 2); assert.equal(aborts, 2);
  } finally {
    if (oldDoc === undefined) delete globalThis.document; else globalThis.document = oldDoc;
  }
});

// H4-1: opposing-growth flush radius includes stretchAmt
test('H4-1: composed paint.js opposing-growth flush radius accounts for stretchAmt', () => {
  const composed = adaptBuildSource('src/world/paint.js', read('inkwave-public/src/world/paint.js'));
  assert.ok(composed.includes('const gReach = REACH[g.kind] + 1.4 * Math.max(0, g.sAmt || 0);'));
  assert.ok(composed.includes('g.sAmt = Math.max(0, Number.isFinite(sAmt) ? sAmt : 0);'));
});

// H6-1: validResultPacket admits all 4 ranked modes while rejecting bogus modes
test('H6-1: validResultPacket accepts zones, tower, rainmaker, clams and still rejects bogus modes', () => {
  for (const mode of [undefined, 'turf', 'boss', 'zones', 'tower', 'rainmaker', 'clams']) {
    assert.equal(validResultPacket({ cov: [0.6, 0.4], win: 0, mode }), true, `mode=${String(mode)} should be valid`);
  }
  assert.equal(validResultPacket({ cov: [0.6, 0.4], win: 0, mode: 'bogus' }), false);
});

// H7-1: _armFileRecovery listens to touchend + click on NotAllowedError
test('H7-1: composed music.js _armFileRecovery listens on touchend and click for NotAllowedError', () => {
  const composed = adaptBuildSource('src/audio/music.js', read('inkwave-public/src/audio/music.js'));
  assert.ok(composed.includes("const gestureTypes = ['pointerdown', 'keydown', 'touchend', 'click'];"));
  assert.ok(composed.includes("for (const type of ['pointerdown', 'keydown', 'touchend', 'click']) listen(window, type);"));
});

// H7-2: installMusicPlatform rearms paused stream when ctx transitions to running via statechange
test('H7-2: installMusicPlatform rearms StreamedTrack on async AudioContext statechange to running', () => {
  const env = new EventTarget();
  env.document = new EventTarget();
  env.document.hidden = false;
  env.document.hasFocus = () => true;
  class MusicEngine {
    play() {}
    _startTimer() {}
    _tick() {}
    dispose() {}
  }
  installMusicPlatform(MusicEngine, env);
  const ctx = new EventTarget();
  ctx.state = 'suspended';
  ctx.currentTime = 1;
  let playCalls = 0;
  const media = { paused: true, ended: false, error: null, play() { playCalls++; this.paused = false; return Promise.resolve(); } };
  const m = new MusicEngine();
  m.ctx = ctx;
  m._desiredTrack = 'battle';
  m.current = { id: 'battle', element: media, disposed: false, failed: false, stopAt: Infinity };
  m.play('battle');
  assert.equal(playCalls, 0, 'cannot play while ctx is still suspended');
  ctx.state = 'running';
  ctx.dispatchEvent(new Event('statechange'));
  assert.equal(playCalls, 1, 'rearms immediately when ctx transitions to running');
  m.dispose();
});

// H7-3: music-idle guards preloadFile when muted and drops preloaded track on mute
test('H7-3: installMusicIdle skips preloadFile when muted and drops preloaded file on setMusicEnabled(false)', () => {
  let preloads = 0, dropped = 0;
  class MusicEngine {
    constructor() { this.players = []; this.current = null; this._pendingFilePrime = 'battle'; }
    preloadFile() { preloads++; }
    _dropPreload() { dropped++; }
    play() {}
    _startTimer() {}
    _tick() {}
    dispose() {}
  }
  installMusicIdle(MusicEngine);
  const m = new MusicEngine();
  m.setMusicEnabled(false);
  assert.equal(dropped, 1, 'drops primed preload on mute');
  assert.equal(m._pendingFilePrime, null);
  m.preloadFile('battle', { prime: true });
  assert.equal(preloads, 0, 'does not preload while muted');
  m.setMusicEnabled(true);
  m.preloadFile('battle', { prime: true });
  assert.equal(preloads, 1, 'preloads normally once unmuted');
});

// H8-1: custom-match functions do not throw when globalThis.localStorage getter throws SecurityError
test('H8-1: custom-match read/write/panel survive throwing globalThis.localStorage getter', () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { throw new DOMException('The operation is insecure.', 'SecurityError'); },
  });
  try {
    assert.doesNotThrow(() => readCustomMatch());
    assert.doesNotThrow(() => writeCustomMatch({}));
    const customMatchSrc = read('patches/splatoon3/runtime/custom-match.mjs');
    assert.ok(customMatchSrc.includes('export function buildCustomMatchPanel(mode, storage) {'));
    assert.ok(!customMatchSrc.includes('storage = globalThis.localStorage'));
  } finally {
    if (desc) Object.defineProperty(globalThis, 'localStorage', desc);
    else delete globalThis.localStorage;
  }
});
