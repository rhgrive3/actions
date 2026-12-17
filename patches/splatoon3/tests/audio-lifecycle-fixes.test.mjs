import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installWeaponAudioRuntime } from '../runtime/audio/runtime.mjs';
import { WEAPON_AUDIO } from '../runtime/audio/weapon-recipes.mjs';
import { installMusicPlatform } from '../../local-quality/platform-audio.mjs';
import { chargerRiseBuffer, playChargerRise } from '../runtime/audio/charger-charge-rise.mjs';
import { playProgressCharge } from '../runtime/audio/progress-charge-playback.mjs';
import { installChargeAudioLifecycle, stopChargeHandles, trackChargeHandle } from '../runtime/audio/charge-audio-lifecycle.mjs';
import { installWeaponAudioEngine } from '../runtime/audio/engine.mjs';
import { AudioEngine } from '../../../inkwave-public/src/audio/audio.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

function makeAudioParam(initial = 0) {
  return {
    value: initial,
    setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime(v) { this.value = v; },
    exponentialRampToValueAtTime(v) { this.value = v; },
    setTargetAtTime(v) { this.value = v; },
    cancelScheduledValues() {},
  };
}

function makeMockAudioContext({ state = 'running', failOn = null } = {}) {
  const nodes = [];
  const sources = [];
  let closed = false;
  let resumeCalls = 0;

  const trackNode = (node) => {
    node.disconnected = false;
    node.disconnect = () => { node.disconnected = true; };
    node.connect = (dest) => dest;
    nodes.push(node);
    return node;
  };

  const ctx = {
    sampleRate: 44100,
    currentTime: 2,
    get state() { return state; },
    set state(v) { state = v; },
    destination: { kind: 'destination' },
    get closed() { return closed; },
    get resumeCalls() { return resumeCalls; },
    resume() {
      resumeCalls += 1;
      return Promise.resolve();
    },
    close() {
      closed = true;
      state = 'closed';
      return Promise.resolve();
    },
    createGain() {
      if (failOn === 'createGain') throw new Error('simulated createGain failure');
      return trackNode({ kind: 'gain', gain: makeAudioParam(1) });
    },
    createConvolver() {
      if (failOn === 'createConvolver') throw new Error('simulated createConvolver failure');
      return trackNode({ kind: 'convolver', buffer: null });
    },
    createBiquadFilter() {
      if (failOn === 'createBiquadFilter') throw new Error('simulated createBiquadFilter failure');
      return trackNode({ kind: 'biquad', type: 'lowpass', frequency: makeAudioParam(1000), Q: makeAudioParam(1) });
    },
    createDynamicsCompressor() {
      if (failOn === 'createDynamicsCompressor') throw new Error('simulated createDynamicsCompressor failure');
      return trackNode({
        kind: 'compressor',
        threshold: makeAudioParam(-12),
        knee: makeAudioParam(8),
        ratio: makeAudioParam(3),
        attack: makeAudioParam(0.003),
        release: makeAudioParam(0.18),
      });
    },
    createPanner() {
      return trackNode({
        kind: 'panner',
        panningModel: 'HRTF',
        distanceModel: 'inverse',
        refDistance: 1,
        maxDistance: 100,
        rolloffFactor: 1,
        positionX: makeAudioParam(0),
        positionY: makeAudioParam(0),
        positionZ: makeAudioParam(0),
        setPosition() {},
      });
    },
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: (c) => data[c],
      };
    },
    createBufferSource() {
      const s = trackNode({
        kind: 'bufferSource',
        buffer: null,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        playbackRate: makeAudioParam(1),
        onended: null,
        started: false,
        stopped: false,
        start() { this.started = true; },
        stop() { this.stopped = true; },
      });
      sources.push(s);
      return s;
    },
    createOscillator() {
      const s = trackNode({
        kind: 'oscillator',
        type: 'sine',
        frequency: makeAudioParam(440),
        detune: makeAudioParam(0),
        onended: null,
        started: false,
        stopped: false,
        start() { this.started = true; },
        stop() { this.stopped = true; },
      });
      sources.push(s);
      return s;
    },
    async decodeAudioData() {
      const length = Math.round(1.82857 * 44100);
      return {
        duration: 1.82857,
        sampleRate: 44100,
        numberOfChannels: 2,
        length,
        getChannelData: () => new Float32Array(length),
      };
    },
  };

  return { ctx, nodes, sources };
}

test('B3-P1-1: special:use stops roller/brush rollLoop & loops.roll and splatana loops.charge while preserving charger wasCharge latch', () => {
  const listeners = new Map();
  const on = (event, fn) => {
    const arr = listeners.get(event) || [];
    arr.push(fn);
    listeners.set(event, arr);
    return () => {};
  };
  const emit = (event, payload) => {
    for (const fn of listeners.get(event) || []) fn(payload);
  };

  class WeaponRunner {
    update() {}
    reset() {}
  }

  const G = { audio: { ctx: { state: 'running' } } };
  class Actor { setWeapon() {} _startSpecial() {} }
  class Projectiles { throwBomb() {} _push() {} _blastBurst() {} }
  installWeaponAudioRuntime({ G, WeaponRunner, Actor, Projectiles, on });

  const makeStopSpy = () => {
    let stops = 0;
    return {
      playing: true,
      get stops() { return stops; },
      stop() { stops += 1; this.playing = false; },
    };
  };

  const rollerId = Object.keys(WEAPON_AUDIO).find((id) => WEAPON_AUDIO[id].family === 'roller');
  const brushId = Object.keys(WEAPON_AUDIO).find((id) => WEAPON_AUDIO[id].family === 'brush');
  const splatanaId = Object.keys(WEAPON_AUDIO).find((id) => WEAPON_AUDIO[id].family === 'splatana');
  const chargerId = Object.keys(WEAPON_AUDIO).find((id) => WEAPON_AUDIO[id].family === 'charger');
  assert.ok(rollerId && brushId && splatanaId && chargerId);

  // Roller
  const rollerNative = makeStopSpy();
  const rollerLoop = makeStopSpy();
  const rollerActor = {
    weapon: { id: rollerId },
    weaponRunner: {
      rollLoop: rollerNative,
      _mainAudioState: { loops: { roll: rollerLoop }, wasCharge: false },
    },
  };
  emit('special:use', { actor: rollerActor });
  assert.equal(rollerNative.stops, 1);
  assert.equal(rollerActor.weaponRunner.rollLoop, null);
  assert.equal(rollerLoop.stops, 1);
  assert.equal(rollerActor.weaponRunner._mainAudioState.loops.roll, undefined);

  // Brush
  const brushNative = makeStopSpy();
  const brushLoop = makeStopSpy();
  const brushActor = {
    weapon: { id: brushId },
    weaponRunner: {
      rollLoop: brushNative,
      _mainAudioState: { loops: { roll: brushLoop }, wasCharge: false },
    },
  };
  emit('special:use', { actor: brushActor });
  assert.equal(brushNative.stops, 1);
  assert.equal(brushActor.weaponRunner.rollLoop, null);
  assert.equal(brushLoop.stops, 1);
  assert.equal(brushActor.weaponRunner._mainAudioState.loops.roll, undefined);

  // Splatana
  const splatanaCharge = makeStopSpy();
  const splatanaActor = {
    weapon: { id: splatanaId },
    weaponRunner: {
      _mainAudioState: { loops: { charge: splatanaCharge }, wasCharge: true },
    },
  };
  emit('special:use', { actor: splatanaActor });
  assert.equal(splatanaCharge.stops, 1);
  assert.equal(splatanaActor.weaponRunner._mainAudioState.loops.charge, undefined);

  // Charger: chargeRise stopped, but wasCharge latch MUST stay intact
  const chargerRise = makeStopSpy();
  const chargerActor = {
    weapon: { id: chargerId },
    weaponRunner: {
      _mainAudioState: { chargeRise: chargerRise, loops: {}, wasCharge: true },
    },
  };
  emit('special:use', { actor: chargerActor });
  assert.equal(chargerRise.stops, 1);
  assert.equal(chargerActor.weaponRunner._mainAudioState.chargeRise, null);
  assert.equal(chargerActor.weaponRunner._mainAudioState.wasCharge, true);
});

test('B3-P1-2: trusted gesture rearm calls media.play() synchronously even when AudioContext is still suspended', async () => {
  const envListeners = new Map();
  const env = {
    addEventListener(type, fn) {
      const arr = envListeners.get(type) || [];
      arr.push(fn);
      envListeners.set(type, arr);
    },
    removeEventListener(type, fn) {
      const arr = envListeners.get(type) || [];
      envListeners.set(type, arr.filter((x) => x !== fn));
    },
  };
  env.document = { visibilityState: 'visible', hidden: false, addEventListener() {}, removeEventListener() {} };
  env.setInterval = setInterval;
  env.clearInterval = clearInterval;

  class MockMusic {
    constructor(ctx) {
      this.ctx = ctx;
      this.offline = false;
      this._desiredTrack = 'battle';
      this.current = null;
      this.players = [];
    }
    play() { return true; }
    _startTimer() {}
    _tick() {}
  }

  installMusicPlatform(MockMusic, env);

  const ctxListeners = new Map();
  let resumeCalls = 0;
  const ctx = {
    state: 'suspended',
    currentTime: 1,
    resume() {
      resumeCalls += 1;
      return Promise.resolve();
    },
    addEventListener(type, fn) { ctxListeners.set(type, fn); },
    removeEventListener(type) { ctxListeners.delete(type); },
  };

  let mediaPlayCalls = 0;
  const media = {
    paused: true,
    ended: false,
    error: null,
    play() {
      mediaPlayCalls += 1;
      this.paused = false;
      return Promise.resolve();
    },
  };

  const music = new MockMusic(ctx);
  music.current = {
    id: 'battle',
    disposed: false,
    failed: false,
    stopAt: Infinity,
    element: media,
  };

  // Untrusted rearm via play() while suspended must NOT call media.play()
  music.play();
  assert.equal(mediaPlayCalls, 0);
  assert.equal(resumeCalls, 0);

  // Trusted gesture (1st tap after tab switch) calls ctx.resume() AND media.play() synchronously
  const pointerdown = envListeners.get('pointerdown') || [];
  assert.ok(pointerdown.length > 0);
  pointerdown[0]();
  assert.equal(resumeCalls, 1);
  assert.equal(mediaPlayCalls, 1);
  assert.equal(music._platformMusic.mediaBlocked, false);

  // Closed context must NOT call media.play() even on trusted gesture
  ctx.state = 'closed';
  media.paused = true;
  pointerdown[0]();
  assert.equal(mediaPlayCalls, 1);
});

test('B3-P1-3: playChargerRise fallback is tracked by stopAll, and suspended stops immediately disconnect nodes & HRTF panners', async () => {
  // 1. playChargerRise fallback tracking + suspended immediate disconnect
  const mock1 = makeMockAudioContext({ state: 'running' });
  const fetcher = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(36571) });
  await chargerRiseBuffer(mock1.ctx, { fetcher });

  const panner1 = {
    disconnected: false,
    connect() {},
    disconnect() { this.disconnected = true; },
  };
  const audio1 = {
    ctx: mock1.ctx,
    offline: false,
    sfxIn: { kind: 'sfxIn' },
    _panner: () => panner1,
  };
  const fallbackHandle = playChargerRise(audio1, { volume: 0.6, pos: { x: 1, y: 2, z: 3 } });
  assert.ok(fallbackHandle?.playing);

  // Suspend context before stopAll() -> onended will never fire
  mock1.ctx.state = 'suspended';
  stopChargeHandles(audio1, 0.04);
  assert.equal(fallbackHandle.playing, false);
  assert.equal(panner1.disconnected, true);
  assert.equal(mock1.sources[0].disconnected, true);

  // 2. playProgressCharge suspended immediate panner + source + gain disconnect
  const mock2 = makeMockAudioContext({ state: 'running' });
  const buf = mock2.ctx.createBuffer(1, 44100, 44100);
  const panner2 = {
    disconnected: false,
    connect() {},
    disconnect() { this.disconnected = true; },
  };
  const audio2 = {
    ctx: mock2.ctx,
    offline: false,
    sfxIn: { kind: 'sfxIn' },
    _panner: () => panner2,
  };
  const progressHandle = playProgressCharge(audio2, buf, {
    offset: 0,
    length: 1,
    chargeTime: 1,
    progress: 0.25,
    volume: 0.6,
    pos: { x: 4, y: 1, z: -2 },
  });
  assert.ok(progressHandle?.playing);

  mock2.ctx.state = 'suspended';
  progressHandle.stop(0.04);
  assert.equal(progressHandle.playing, false);
  assert.equal(panner2.disconnected, true);
  assert.equal(mock2.sources[0].disconnected, true);

  // 3. AudioEngine.loop() suspended stop immediately disposes voice & panner
  const mock3 = makeMockAudioContext({ state: 'running' });
  const engine = new AudioEngine({ context: mock3.ctx, music: false });
  engine.init();
  const loopHandle = engine.loop('roll', { pos: { x: 2, y: 0, z: 3 }, volume: 0.5 });
  assert.ok(loopHandle?.playing);

  const panners = mock3.nodes.filter((n) => n.kind === 'panner');
  assert.equal(panners.length, 1);
  assert.equal(panners[0].disconnected, false);

  mock3.ctx.state = 'suspended';
  loopHandle.stop(0.15);
  assert.equal(loopHandle.playing, false);
  assert.equal(panners[0].disconnected, true);
});

test('B3-P1-4: deferred loopWeapon wrapper calls untrack() upon resolution so 24-slot owners pool does not leak', async () => {
  class MockAudioEngine {
    constructor(ctx) {
      this.ctx = ctx;
      this.loops = new Set();
      this.byName = new Map();
      this.createdLoops = [];
    }
    init() { return this; }
    play() { return null; }
    loop(name, opts) {
      let playing = true;
      const h = {
        name,
        opts,
        get playing() { return playing; },
        set() {},
        stop() { playing = false; },
      };
      this.loops.add(h);
      this.createdLoops.push(h);
      return h;
    }
    stopAll() {
      for (const h of [...this.loops]) h.stop();
      this.loops.clear();
    }
    dispose() {}
    stats() { return {}; }
  }

  installChargeAudioLifecycle(MockAudioEngine);
  installWeaponAudioEngine(MockAudioEngine);

  const { ctx } = makeMockAudioContext({ state: 'running' });
  const engine = new MockAudioEngine(ctx);

  const resolvers = [];
  const bank = {
    authorized: { byEvent: new Set() },
    name(id, event) { return `w:${id}:${event}`; },
    stats() { return {}; },
    dispose() {},
  };
  engine._weaponBank = bank;
  engine.weaponBank = () => bank;
  engine._realS3Loader = {
    retryPending: () => false,
    cancelOwner: () => {},
    ensure(id, event) {
      bank.authorized.byEvent.add(`${id}:${event}`);
      return new Promise((resolve) => {
        resolvers.push(resolve);
      });
    },
  };

  const weaponId = Object.keys(WEAPON_AUDIO).find((id) => WEAPON_AUDIO[id].events.includes('charge'));
  assert.ok(weaponId);

  // Start and resolve 26 deferred loopWeapon handles (exceeding the 24-slot owners pool)
  const handles = [];
  for (let i = 0; i < 26; i++) {
    bank.authorized.byEvent.delete(`${weaponId}:charge`);
    const h = engine.loopWeapon(weaponId, 'charge', { priority: 64 });
    handles.push(h);
    resolvers.shift()();
    await Promise.resolve();
    await Promise.resolve();
  }

  // Every resolved handle must still be playing (none evicted by the 24-slot cap)
  assert.equal(engine.createdLoops.length, 26);
  for (const h of handles) {
    assert.equal(h.playing, true);
  }

  // Registering a low-priority probe in owners must NOT be rejected or evict anything
  let probeStopped = false;
  const probe = { stop() { probeStopped = true; } };
  const untrackProbe = trackChargeHandle(engine, probe, 10);
  assert.equal(probeStopped, false);
  untrackProbe();

  // Cleanup
  for (const h of handles) h.stop();
});

test('B3-P1-5: AudioEngine.init() rolls back cleanly on partial failure and succeeds on retry; adaptBuildSource stays green', () => {
  const prevWindow = globalThis.window;
  let attempt = 0;
  const created = [];

  class FakeAudioContext {
    constructor() {
      attempt += 1;
      const mock = makeMockAudioContext({
        state: 'running',
        failOn: attempt === 1 ? 'createConvolver' : null,
      });
      created.push(mock);
      return mock.ctx;
    }
  }

  globalThis.window = { AudioContext: FakeAudioContext, addEventListener() {}, removeEventListener() {} };
  try {
    const engine = new AudioEngine({ music: false });

    // 1st init fails partway inside createConvolver
    engine.init();
    assert.equal(engine.ctx, null);
    assert.equal(engine.ready, false);
    assert.equal(engine.master, null);
    assert.equal(engine.sfxIn, null);
    assert.equal(created[0].ctx.closed, true);
    assert.ok(created[0].nodes.length > 0);
    for (const node of created[0].nodes) {
      assert.equal(node.disconnected, true);
    }

    // 2nd init succeeds cleanly without being permanently bricked
    engine.init();
    assert.ok(engine.ctx);
    assert.equal(engine.ready, true);
    assert.ok(engine.master);
    assert.ok(engine.sfxIn);
    assert.equal(created[1].ctx.closed, false);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }

  // Verify full build adapter pipeline on src/audio/audio.js
  const raw = fs.readFileSync(new URL('../../../inkwave-public/src/audio/audio.js', import.meta.url), 'utf8');
  const adapted = adaptBuildSource('src/audio/audio.js', raw);
  assert.equal(typeof adapted, 'string');
  assert.ok(adapted.length > raw.length);
});

test('PR #2145: stopping a resolved deferred loopWeapon does not delete a newer pending loop from owners before stopAll', async () => {
  class MockAudioEngine {
    constructor(ctx) {
      this.ctx = ctx;
      this.loops = new Set();
      this.createdLoops = [];
    }
    loop(name, opts) {
      let playing = true;
      const h = {
        name,
        opts,
        get playing() { return playing; },
        set() {},
        stop() { playing = false; },
      };
      this.loops.add(h);
      this.createdLoops.push(h);
      return h;
    }
    stopAll() {
      for (const h of [...this.loops]) h.stop();
      this.loops.clear();
    }
    dispose() {}
    stats() { return {}; }
  }

  installChargeAudioLifecycle(MockAudioEngine);
  installWeaponAudioEngine(MockAudioEngine);

  const { ctx } = makeMockAudioContext({ state: 'running' });
  const engine = new MockAudioEngine(ctx);

  const resolvers = [];
  const bank = {
    authorized: { byEvent: new Set() },
    name(id, event) { return `w:${id}:${event}`; },
    stats() { return {}; },
    dispose() {},
  };
  engine._weaponBank = bank;
  engine.weaponBank = () => bank;
  engine._realS3Loader = {
    retryPending: () => false,
    cancelOwner: () => {},
    ensure(id, event) {
      bank.authorized.byEvent.add(`${id}:${event}`);
      return new Promise((resolve) => { resolvers.push(resolve); });
    },
  };

  const weaponId = Object.keys(WEAPON_AUDIO).find((id) => WEAPON_AUDIO[id].events.includes('charge'));
  assert.ok(weaponId);

  // 1) Start deferred loop A and resolve it -> untrackA deletes loop A and removes rowsA from owners.
  bank.authorized.byEvent.delete(`${weaponId}:charge`);
  const loopA = engine.loopWeapon(weaponId, 'charge', { priority: 64 });
  resolvers.shift()();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(engine.createdLoops.length, 1);

  // 2) Start deferred loop B -> creates fresh rowsB in owners.
  bank.authorized.byEvent.delete(`${weaponId}:charge`);
  const loopB = engine.loopWeapon(weaponId, 'charge', { priority: 64 });

  // 3) Stop loop A -> calls untrackA a second time. Must NOT delete rowsB from owners!
  loopA.stop();

  // 4) Call stopAll() -> must cancel pending loop B.
  engine.stopAll();

  // 5) Resolve loop B -> must NOT start playback!
  resolvers.shift()();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(engine.createdLoops.length, 1, 'pending loop B must stay cancelled after stopAll');
  assert.equal(loopB.playing, false);
});

test('PR #2145: AudioEngine.init({ music: true }) rolls back music._init partial failure and recovers on retry', async () => {
  const { MusicEngine } = await import('../../../inkwave-public/src/audio/music.js');
  const prevWindow = globalThis.window;
  let attempt = 0;
  let convolverCount = 0;

  class FakeAudioContext {
    constructor() {
      attempt += 1;
      const mock = makeMockAudioContext({ state: 'running' });
      if (!mock.ctx.createDelay) mock.ctx.createDelay = () => ({ delayTime: { value: 0, setTargetAtTime() {} }, connect() {}, disconnect() {} });
      if (!mock.ctx.createStereoPanner) mock.ctx.createStereoPanner = () => ({ pan: { value: 0 }, connect() {}, disconnect() {} });
      const origCreateConvolver = mock.ctx.createConvolver.bind(mock.ctx);
      mock.ctx.createConvolver = () => {
        convolverCount += 1;
        // 1st convolver is AudioEngine plaza reverb; 2nd convolver is inside MusicEngine._init!
        if (attempt === 1 && convolverCount === 2) {
          throw new Error('simulated music._init createConvolver failure');
        }
        return origCreateConvolver();
      };
      return mock.ctx;
    }
  }

  globalThis.window = { AudioContext: FakeAudioContext, addEventListener() {}, removeEventListener() {} };
  try {
    const engine = new AudioEngine({ music: true });
    const musicEngine = new MusicEngine();
    engine.music = musicEngine;
    musicEngine._want = { track: 'menu', opts: { fade: 0 } };

    // 1st init fails partway inside MusicEngine._init (after music.ctx = ctx was set)
    engine.init();
    assert.equal(engine.ctx, null);
    assert.equal(engine.ready, false);
    assert.equal(musicEngine.ctx, null, 'music.ctx must be rolled back on partial _init failure');
    assert.deepEqual(musicEngine._want, { track: 'menu', opts: { fade: 0 } }, 'queued track must be preserved for retry');

    // 2nd init succeeds and initializes MusicEngine with the fresh context
    engine.init();
    assert.ok(engine.ctx);
    assert.equal(engine.ready, true);
    assert.equal(musicEngine.ctx, engine.ctx, 'music.ctx must bind to the new context on retry');
    musicEngine.dispose();
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }

  // Verify full build adapter pipeline on src/audio/music.js
  const rawMusic = fs.readFileSync(new URL('../../../inkwave-public/src/audio/music.js', import.meta.url), 'utf8');
  const adaptedMusic = adaptBuildSource('src/audio/music.js', rawMusic);
  assert.equal(typeof adaptedMusic, 'string');
  assert.ok(adaptedMusic.length > rawMusic.length);
});
