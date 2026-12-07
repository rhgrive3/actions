import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { installWeaponAudioEngine } from '../../splatoon3/runtime/audio/engine.mjs';
import { installMatchRecordings, loadMatchRecording } from '../../splatoon3/runtime/audio/match-recordings.mjs';
import { updateAudioListener, disposeAudioListener } from '../runtime/audio-listener.mjs';
import { installMusicIdle } from '../music-idle.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readUpstream = (rel) => fs.readFileSync(path.join(ROOT, 'inkwave-public', rel), 'utf8');

function extractMethodSource(code, signature) {
  const start = code.indexOf(signature);
  assert.notEqual(start, -1, `missing method ${signature}`);
  const bodyStart = code.indexOf(') {', start) + 2;
  let depth = 0;
  for (let i = bodyStart; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}') {
      depth--;
      if (depth === 0) return code.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated method ${signature}`);
}

test('AU-1: composed src/audio/audio.js guards closed/non-running play() and immediately disposes stolen voices when suspended', () => {
  const composed = adaptBuildSource('src/audio/audio.js', readUpstream('src/audio/audio.js'));
  assert.match(composed, /if \(!this\.ctx \|\| this\.ctx\.state === 'closed'\) return null;/);
  assert.match(
    composed,
    /if \(!this\.offline && typeof this\.ctx\.state === 'string' && this\.ctx\.state !== 'running' && priority < 90\) return null;/,
  );
  assert.match(
    composed,
    /if \(!this\.offline && typeof this\.ctx\?\.state === 'string' && this\.ctx\.state !== 'running'\) \{ voice\.v\.dispose\(\); return; \}/,
  );

  // Execute the composed play() and _steal() methods directly against a suspended/closed fake AudioContext.
  const playSrc = extractMethodSource(composed, '  play(name, o = {}) {');
  const stealSrc = extractMethodSource(composed, '  _steal(voice, now) {');
  const Harness = new Function(
    'audioEmitterKey',
    'selectVictim',
    'validPos',
    'MAX_VOICES',
    'RESOLVE_WEAPON_OCCLUSION',
    `return class Harness {
      ${stealSrc}
      ${playSrc}
    };`,
  )(() => 'local', () => null, () => false, 48, Symbol.for('inkwave.weapon-audio.resolve-occlusion'));

  const makeEngine = (state, offline = false) => {
    let built = 0;
    const h = new Harness();
    h.ctx = { state, currentTime: 0 };
    h.offline = offline;
    h.counts = { played: 0, dropped: 0, stolen: 0 };
    h.last = new Map();
    h.byName = new Map();
    h.voices = [];
    h.rng = () => 0.5;
    h._sfxSilent = () => false;
    h._def = (name) => ({ gain: 0.5, priority: 35, build() { built++; } });
    h._voice = (def, t, pos, vol) => ({
      v: { dead: false, finish() {}, kill() {}, dispose() {} },
      out: { gain: { value: vol, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} } },
      vol,
    });
    return { h, getBuilt: () => built };
  };

  // Closed context always drops even high-priority UI sounds.
  {
    const { h, getBuilt } = makeEngine('closed');
    assert.equal(h.play('ui_click'), null);
    assert.equal(getBuilt(), 0);
  }

  // Suspended live context drops low-priority footstep/combat SFX, allows high-priority UI tap.
  {
    const { h, getBuilt } = makeEngine('suspended');
    assert.equal(h.play('step_ink'), null);
    assert.equal(getBuilt(), 0);
    assert.notEqual(h.play('ui_click'), null);
    assert.equal(getBuilt(), 1);
  }

  // Interrupted live context (iOS Safari) also drops low-priority SFX.
  {
    const { h, getBuilt } = makeEngine('interrupted');
    assert.equal(h.play('splat_small'), null);
    assert.equal(getBuilt(), 0);
  }

  // OfflineAudioContext (offline = true) is never blocked even if state !== 'running'.
  {
    const { h, getBuilt } = makeEngine('suspended', true);
    assert.notEqual(h.play('step_ink'), null);
    assert.equal(getBuilt(), 1);
  }

  // _steal() immediately disposes voice when live ctx is suspended, instead of scheduling kill().
  {
    const { h } = makeEngine('suspended');
    let disposed = 0, killed = 0;
    const voice = {
      v: { dead: false, dispose() { disposed++; this.dead = true; }, kill() { killed++; } },
      out: { gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} } },
      vol: 1,
    };
    h._steal(voice, 0);
    assert.equal(disposed, 1);
    assert.equal(killed, 0);
  }

  // _steal() keeps normal ramp + kill() when ctx is running.
  {
    const { h } = makeEngine('running');
    let disposed = 0, killed = 0;
    const voice = {
      v: { dead: false, dispose() { disposed++; this.dead = true; }, kill() { killed++; } },
      out: { gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} } },
      vol: 1,
    };
    h._steal(voice, 1);
    assert.equal(disposed, 0);
    assert.equal(killed, 1);
  }
});

test('AU-2: pending cold loopWeapon() handle is tracked by stopAll() and never starts a zombie loop after decode completes', async () => {
  class Engine {
    constructor(ctx) {
      this.ctx = ctx;
      this.offline = false;
      this.loopStarts = [];
      this.stopAllCalls = 0;
    }
    init() { return this; }
    _def() { return null; }
    play() { return null; }
    loop(name, opts) {
      const h = { name, opts, playing: true, stopped: false, set() {}, stop() { this.playing = false; this.stopped = true; } };
      this.loopStarts.push(h);
      return h;
    }
    stopAll() { this.stopAllCalls++; }
    stats() { return {}; }
  }
  installWeaponAudioEngine(Engine);

  const ctx = { state: 'running', sampleRate: 48000, currentTime: 1 };
  const engine = new Engine(ctx);
  const bank = engine.weaponBank();

  // Stub _realS3Loader with a controllable deferred promise.
  let resolveLoad;
  const cancelledOwners = [];
  engine._realS3Loader = {
    declares: () => true,
    retryPending: () => false,
    cancelOwner: (owner) => { cancelledOwners.push(owner); },
    ensure: (id, event) => new Promise((resolve) => {
      resolveLoad = () => {
        bank.authorized.byEvent.set(`${id}:${event}`, [{ id, event, variant: 0 }]);
        resolve({ loaded: 1 });
      };
    }),
  };

  // Start a cold special loop, then call stopAll() BEFORE decode completes.
  const handle = engine.loopWeapon('special:inkjet', 'spin', { volume: 0.4 });
  assert.ok(handle);
  assert.equal(handle.playing, true);

  engine.stopAll(0.05);
  assert.equal(engine.stopAllCalls, 1);
  assert.equal(handle.playing, false);
  assert.equal(cancelledOwners.length, 1);

  // Now the async decode resolves: zombie loop MUST NOT start.
  resolveLoad();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(engine.loopStarts.length, 0);

  // Contrast: without stopAll(), a cold loop starts once decoded.
  bank.authorized.byEvent.clear();
  const handle2 = engine.loopWeapon('special:inkjet', 'spin', { volume: 0.4 });
  resolveLoad();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(engine.loopStarts.length, 1);
  handle2.stop(0.05);
  assert.equal(engine.loopStarts[0].stopped, true);
});

test('AU-3: match-recordings guards _sfxSilent/non-finite inputs, cleans up on start() throw, and releases voices immediately on fade===0 or suspended', async () => {
  function makeContext({ state = 'running', throwOnStart = false } = {}) {
    const sources = [], gains = [];
    const param = () => ({ value: 1, cancelScheduledValues() {}, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; } });
    const ctx = {
      state,
      currentTime: 5,
      createGain() {
        const g = { gain: param(), connected: false, disconnected: false, connect() { this.connected = true; }, disconnect() { this.disconnected = true; } };
        gains.push(g);
        return g;
      },
      createBufferSource() {
        const s = {
          buffer: null,
          onended: null,
          connected: false,
          disconnected: false,
          stopped: false,
          connect() { this.connected = true; },
          disconnect() { this.disconnected = true; },
          start() { if (throwOnStart) throw new Error('start failed'); },
          stop() { this.stopped = true; },
        };
        sources.push(s);
        return s;
      },
      decodeAudioData: async () => ({ duration: 2.544, sampleRate: 48000 }),
    };
    return { ctx, sources, gains };
  }

  class Engine {
    constructor(ctx) {
      this.ctx = ctx;
      this.offline = false;
      this.sfxSilent = false;
      this.musicBus = { bus: 'music' };
      this.sfxIn = { bus: 'sfx' };
      this.synthCalls = [];
    }
    _sfxSilent() { return this.sfxSilent; }
    play(name) { this.synthCalls.push(name); return { synth: name }; }
    stopAll() {}
  }
  installMatchRecordings(Engine);

  // 1. _sfxSilent blocks judge_drumroll (sfx bus) without creating nodes; non-finite volume/at+delay return null.
  {
    const { ctx, sources } = makeContext();
    const e = new Engine(ctx);
    await loadMatchRecording(e, 'judge_drumroll', {
      fetcher: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(61677) }),
    });
    e.sfxSilent = true;
    assert.equal(e.play('judge_drumroll'), null);
    assert.equal(sources.length, 0);
    assert.equal(e.synthCalls.length, 0);

    e.sfxSilent = false;
    assert.equal(e.play('judge_drumroll', { volume: NaN }), null);
    assert.equal(e.play('judge_drumroll', { volume: Infinity }), null);
    assert.equal(e.play('judge_drumroll', { at: 1e308, delay: 1e308 }), null);
    assert.equal(sources.length, 0);
  }

  // 2. source.start() throw disconnects source+gain and does not leak into state.voices.
  {
    const { ctx, sources, gains } = makeContext({ throwOnStart: true });
    const e = new Engine(ctx);
    await loadMatchRecording(e, 'judge_drumroll', {
      fetcher: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(61677) }),
    });
    const warn = console.warn;
    console.warn = () => {};
    try {
      const fallback = e.play('judge_drumroll');
      assert.deepEqual(fallback, { synth: 'judge_drumroll' });
    } finally {
      console.warn = warn;
    }
    assert.equal(sources.length, 1);
    assert.equal(sources[0].disconnected, true);
    assert.equal(gains[0].disconnected, true);
    assert.equal(e._matchRecordings.voices.size, 0);
  }

  // 3. stopAll(0) and stopAll() on suspended context immediately release voices without waiting for onended.
  {
    const { ctx, sources, gains } = makeContext({ state: 'running' });
    const e = new Engine(ctx);
    await loadMatchRecording(e, 'judge_drumroll', {
      fetcher: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(61677) }),
    });
    const v1 = e.play('judge_drumroll');
    assert.equal(e._matchRecordings.voices.size, 1);
    e.stopAll(0);
    assert.equal(v1.done, true);
    assert.equal(e._matchRecordings.voices.size, 0);
    assert.equal(sources[0].disconnected, true);
    assert.equal(gains[0].disconnected, true);

    const v2 = e.play('judge_drumroll');
    ctx.state = 'suspended';
    e.stopAll(0.1);
    assert.equal(v2.done, true);
    assert.equal(e._matchRecordings.voices.size, 0);
    assert.equal(sources[1].disconnected, true);
  }
});

test('AU-4: disposeAudioListener removes statechange listener and composed audio.js dispose() calls it', () => {
  const composed = adaptBuildSource('src/audio/audio.js', readUpstream('src/audio/audio.js'));
  assert.match(composed, /import \{ updateAudioListener, disposeAudioListener \} from '\.\.\/\.\.\/patches\/local-quality\/runtime\/audio-listener\.mjs';/);
  assert.match(composed, /disposeAudioListener\(this\);/);

  const listeners = new Set();
  const calls = [];
  const listener = {};
  for (const name of ['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ']) {
    listener[name] = { setTargetAtTime(v) { calls.push({ name, v }); } };
  }
  const ctx = {
    state: 'running',
    currentTime: 1,
    listener,
    addEventListener(type, fn) { if (type === 'statechange') listeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'statechange') listeners.delete(fn); },
  };
  const engine = { ctx, L: { x: 0, y: 0, z: 0 } };
  updateAudioListener(engine, { x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
  assert.equal(listeners.size, 1);
  assert.equal(calls.length, 9);

  disposeAudioListener(engine);
  assert.equal(listeners.size, 0, 'statechange listener removed on dispose');
  // Idempotent second call
  disposeAudioListener(engine);
  assert.equal(listeners.size, 0);

  // Subsequent updateAudioListener syncs fresh after dispose.
  updateAudioListener(engine, { x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
  assert.equal(listeners.size, 1);
  assert.equal(calls.length, 18);
  disposeAudioListener(engine);
});

test('AU-5: music-idle setMusicEnabled(false) calls _cancelFileRetry() and restores wanted track on re-enable', () => {
  class FakeMusic {
    constructor() {
      this.ctx = { state: 'running', currentTime: 0 };
      this.offline = false;
      this.players = [];
      this.current = null;
      this.cancelledRetries = 0;
      this.droppedPreloads = 0;
      this.played = [];
    }
    _cancelFileRetry() { this.cancelledRetries++; }
    _dropPreload() { this.droppedPreloads++; }
    _startTimer() {}
    _tick() {}
    play(track, opts) { this.played.push({ track, opts }); this.current = { id: track, dispose() {} }; }
    preloadFile() {}
    dispose() {}
  }
  installMusicIdle(FakeMusic);

  const m = new FakeMusic();
  m.play('battle', { fade: 1.2 });
  assert.equal(m.played.length, 1);

  m.setMusicEnabled(false);
  assert.equal(m.cancelledRetries, 1, '_cancelFileRetry must be called on mute');
  assert.equal(m.droppedPreloads, 1);
  assert.equal(m.current, null);

  m.setMusicEnabled(true);
  assert.equal(m.played.length, 2);
  assert.equal(m.played[1].track, 'battle');
  assert.equal(m.played[1].opts.fade, 1.2);
});
