import {matchIdentity, startScenarioMatch} from './match.mjs';
import {buildPattern, credentials, endpoint, errorText, keys, pause, serve} from './protocol.mjs';

const here = new URL(location.href);
const build = here.pathname.split('/').at(-2);
const root = new URL('../', here);
const storageKey = 'inkwave.remote:' + root.pathname;
const fragment = new URLSearchParams(here.hash.slice(1));
if (fragment.has('token')) {
  const session = {relay: fragment.get('relay'), room: fragment.get('room'), token: fragment.get('token')};
  endpoint(session.relay, session.room);
  credentials('browser', session.token);
  here.hash = '';
  history.replaceState(null, '', here.href);
  sessionStorage.setItem(storageKey, JSON.stringify(session));
}
const session = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
if (session && buildPattern.test(build) && here.pathname.endsWith('/qa.html')) {
  connect().catch(error => console.error('Remote QA: ' + errorText(error)));
}

async function connect() {
  const logs = [];
  let errors = 0;
  const boot = crypto.randomUUID();
  const installationKey = storageKey + ':installation';
  const installation = localStorage.getItem(installationKey) || crypto.randomUUID();
  localStorage.setItem(installationKey, installation);
  const record = (type, message) => {
    if (type !== 'warn') errors++;
    logs.push({type, message: errorText(message).replaceAll(session.token, '[redacted]'), time: Date.now()});
    if (logs.length > 64) logs.shift();
  };
  addEventListener('error', event => record('error', event.message || event.target?.tagName || 'Resource error'), true);
  addEventListener('unhandledrejection', event => record('rejection', event.reason));
  for (const level of ['warn', 'error']) {
    const original = console[level];
    console[level] = function (...args) {
      record(level, args.map(arg => errorText(arg)).join(' '));
      return original.apply(this, args);
    };
  }
  const manifest = await verifyBuild(here, build);
  let navigation, navigationSignal, prepared, resetRandom, pendingWork;
  const badge = document.createElement('button');
  badge.type = 'button';
  badge.style.cssText = 'position:fixed;bottom:0;left:0;z-index:2147483647;font:12px sans-serif;padding:4px';
  badge.textContent = 'Remote QA · connecting · Stop';
  const enableAudio = document.createElement('button');
  enableAudio.type = 'button';
  enableAudio.textContent = 'Tap to enable QA audio';
  enableAudio.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;min-height:44px;font:13px sans-serif;padding:8px';
  const audioState = () => globalThis.__G?.audio?.ctx?.state ?? null;
  const audioRequired = () => typeof globalThis.__G?.audio?.requireRecordedMainShot === 'function';
  const refreshAudio = () => { enableAudio.hidden = audioState() === 'running'; };
  let audioContext;
  enableAudio.onclick = () => {
    const audio = globalThis.__G?.audio;
    if (!audio) {
      enableAudio.textContent = 'Game loading · tap again when ready';
      return;
    }
    try {
      // Safari requires a real gesture in this document. Start resume within
      // the click handler, before any await or WebSocket round trip.
      audio.init();
      const context = audio.ctx;
      if (context && context !== audioContext) {
        audioContext?.removeEventListener('statechange', refreshAudio);
        audioContext = context;
        context.addEventListener('statechange', refreshAudio);
      }
      context?.resume()?.then(refreshAudio, refreshAudio);
    } catch (error) { record('warn', error); }
    enableAudio.textContent = 'Tap to enable QA audio';
    refreshAudio();
  };
  document.body.append(badge, enableAudio);
  document.addEventListener('visibilitychange', refreshAudio);
  refreshAudio();
  let active;
  badge.onclick = () => {
    sessionStorage.removeItem(storageKey);
    active?.abort();
    location.reload();
  };

  const status = () => ({
    ...manifest, boot, audioState: audioState(), audioRequired: audioRequired(), ready: !!globalThis.__inkwave?.debug, visible: !document.hidden,
    environment: {
      installation, userAgent: navigator.userAgent, platform: navigator.platform,
      hardwareConcurrency: navigator.hardwareConcurrency ?? null, deviceMemoryGiB: navigator.deviceMemory ?? null,
      viewport: [innerWidth, innerHeight], dpr: devicePixelRatio, screen: [screen.width, screen.height],
    },
  });

  async function handle(action, args = {}, signal) {
    if (pendingWork) throw Error('Previous browser operation is still unwinding');
    const work = execute(action, args, signal);
    pendingWork = work;
    try { return await work; } finally { pendingWork = null; }
  }

  async function execute(action, args, signal) {
    if (action === 'status') return status();
    if (action === 'logs') return [...logs];
    if (action === 'reload' || action === 'switch') {
      navigation = action === 'switch' ? new URL(args.build + '/qa.html', root) : here;
      if (action === 'switch') await verifyBuild(navigation, args.build);
      navigationSignal = signal;
      return {build: args.build || build, navigating: true};
    }
    const game = await waitFor(() => globalThis.__inkwave?.debug && globalThis.__inkwave, signal, 85_000, 'Game boot');
    if (document.hidden) throw Error('Keep the test tab in the foreground');
    if (action === 'screenshot') return captureNextRender(game, signal);
    if (action === 'prepare') {
      prepared?.game.debug.unfreeze();
      prepared = null;
      resetRandom?.();
      const {DEFAULT_SETTINGS} = await import(new URL('src/config.js', document.baseURI).href);
      const config = normalizeConfig(args, game, DEFAULT_SETTINGS);
      const G = globalThis.__G;
      if (audioRequired() && audioState() !== 'running') {
        refreshAudio();
        throw Error('Audio is not running (' + (audioState() ?? 'uninitialized') + '). Tap “Tap to enable QA audio” in the foreground QA tab, then retry.');
      }
      const restoreRandom = resetRandom = seedRandom(config.seed);
      try {
        game.api.setSettings(config.settings);
        game.api.setLoadout({weapon: config.weapon});
        game.menus?.wipe?.cancel();
        game.R.setDynamicScale?.(1);
        const {match, actual} = await startScenarioMatch(game, G, config, signal);
        prepared = {config, match, game};
        return {config, actual, actors: actual.actors, ...status()};
      } catch (error) { if (resetRandom === restoreRandom) { restoreRandom(); resetRandom = null; } throw error; }
    }
    if (action === 'run') {
      if (!prepared || prepared.match !== game.match) throw Error('Prepare a fresh scenario before each run');
      const {config, match} = prepared;
      prepared = null;
      game.debug.unfreeze();
      badge.hidden = true;
      try {
        const previousErrors = errors;
        const result = await run(game, match, args, signal);
        return {...result, ...status(), config, actual: matchIdentity(game, globalThis.__G), errorCount: errors - previousErrors};
      } finally {
        badge.hidden = false;
        resetRandom?.();
        resetRandom = null;
      }
    }
    throw Error('Unsupported browser action');
  }

  handle.navigate = async () => {
    // Give the acknowledgement a bounded chance to leave Safari before unload.
    await pause(250);
    if (!navigationSignal.aborted) {
      if (navigation.href === here.href) location.reload();
      else location.assign(navigation.href);
    }
  };

  let delay = 500;
  for (;;) {
    if (!sessionStorage.getItem(storageKey)) return;
    if (document.hidden) {
      await new Promise(resolve => document.addEventListener('visibilitychange', resolve, {once: true}));
      continue;
    }
    active = new AbortController();
    const abort = () => active.abort(Error('Test tab left the foreground'));
    const hide = () => { if (document.hidden) abort(); };
    document.addEventListener('visibilitychange', hide);
    addEventListener('pagehide', abort, {once: true});
    const socket = new WebSocket(endpoint(session.relay, session.room), credentials('browser', session.token));
    active.signal.addEventListener('abort', () => socket.close(), {once: true});
    serve(socket, handle, active.signal);
    socket.addEventListener('open', () => {
      delay = 500;
      badge.textContent = 'Remote QA · connected · Stop';
    });
    await new Promise(resolve => socket.addEventListener('close', resolve, {once: true}));
    active.abort(Error('Relay disconnected'));
    document.removeEventListener('visibilitychange', hide);
    removeEventListener('pagehide', abort);
    resetRandom?.();
    resetRandom = null;
    prepared?.game.debug.unfreeze();
    prepared = null;
    badge.textContent = 'Remote QA · reconnecting · Stop';
    await pause(delay);
    delay = Math.min(delay * 2, 10_000);
  }
}

async function verifyBuild(page, expected) {
  if (!buildPattern.test(expected)) throw Error('Invalid build ID');
  const response = await fetch(new URL('remote-build.json', page), {cache: 'no-store', redirect: 'error'});
  if (!response.ok) throw Error('Build is unavailable');
  const manifest = await response.json();
  if (manifest.build !== expected || !buildPattern.test(manifest.gameRevision)) throw Error('Build identity mismatch');
  if (page.href === here.href && !new URL(document.baseURI).pathname.includes('/_versions/' + manifest.gameRevision + '/')) {
    throw Error('Loaded game revision mismatch');
  }
  return manifest;
}

function seedRandom(seed) {
  const original = Math.random;
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return () => { Math.random = original; };
}

function normalizeConfig(args, game, defaults) {
  const {mapId = 'tidewater', weapon = 'shooter', mode = 'turf', time = 'day', difficulty = 'easy',
    seed = 20261004, bots = true, settings = {}} = args;
  if (!game.api.maps.some(map => map.id === mapId) || !Object.hasOwn(game.api.weapons, weapon) ||
      !['turf', 'boss', 'zones', 'tower', 'rainmaker', 'clams'].includes(mode) ||
      !['day', 'dusk'].includes(time) || !Object.hasOwn(game.api.difficulties, difficulty) ||
      !Number.isSafeInteger(seed) || typeof bots !== 'boolean') throw Error('Invalid match configuration');
  const choices = {
    quality: ['low', 'medium', 'high', 'ultra'],
    frameRate: ['auto', 'display', 60],
    lang: ['ja', 'en'],
    stickMode: ['float', 'fixed'],
  };
  const ranges = {
    sensitivity: [0.2, 3], padSensitivity: [0.2, 3], fov: [65, 100], cameraShake: [0, 1],
    master: [0, 1], music: [0, 1], sfx: [0, 1], rumble: [0, 1], aimAssist: [0, 1],
    gyroSens: [-5, 5], touchSens: [-5, 5], touchScale: [0.7, 1.4], touchOpacity: [0.25, 1],
  };
  for (const [name, value] of Object.entries(settings)) {
    const range = ranges[name];
    const valid = Object.hasOwn(choices, name) ? choices[name].includes(value) :
      Object.hasOwn(ranges, name) ? Number.isFinite(value) && value >= range[0] && value <= range[1] :
        Object.hasOwn(defaults, name) && typeof defaults[name] === 'boolean' && typeof value === 'boolean';
    if (!valid || (['gyro', 'debugMode'].includes(name) && value)) throw Error('Unsupported setting: ' + name);
  }
  return {mapId, weapon, mode, time, difficulty, seed, bots, duration: 180, settings: {...defaults, ...settings, gyro: false}};
}

function ensureForeground(signal) {
  if (signal.aborted) throw signal.reason;
  if (document.hidden) throw Error('Test interrupted by background tab');
}

async function waitPhase(ms, signal) {
  ensureForeground(signal);
  await new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, {once: true});
  });
}

async function waitFor(check, signal, timeout, label) {
  const until = performance.now() + timeout;
  do {
    ensureForeground(signal);
    const result = check();
    if (result) return result;
    if (performance.now() >= until) break;
    await waitPhase(80, signal);
  } while (true);
  throw Error(label + ' timed out');
}

function wrap(object, method, invoke) {
  const original = object[method];
  const own = Object.hasOwn(object, method);
  object[method] = function (...args) { return invoke(() => original.apply(this, args)); };
  return () => { if (own) object[method] = original; else delete object[method]; };
}

function summarize(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = p => sorted[Math.ceil(p * sorted.length) - 1];
  return {n: sorted.length, mean: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), max: sorted.at(-1)};
}

function gpuTimer(gl, enabled) {
  const ext = enabled && gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const pending = [], samples = [];
  let discarded = 0;
  return {
    supported: Boolean(ext),
    get discarded() { return discarded; },
    samples,
    render(call, index) {
      if (!ext || index % 8) return call();
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        discarded += pending.length + samples.length;
        samples.length = 0;
        for (const query of pending.splice(0)) gl.deleteQuery(query);
      }
      while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
        const query = pending.shift();
        samples.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
        gl.deleteQuery(query);
      }
      if (pending.length >= 4 || gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) return call();
      const query = gl.createQuery();
      if (!query) return call();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      try { return call(); } finally { gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push(query); }
    },
    close() {
      if (ext && gl.getParameter(ext.GPU_DISJOINT_EXT)) { discarded += samples.length; samples.length = 0; }
      for (const query of pending) gl.deleteQuery(query);
      discarded += pending.length;
    },
  };
}

async function run(game, match, args, signal) {
  const {detail = false, warmupMs = 1000, minDistance = 0, minInkSpent = 0, phases} = args;
  if (typeof detail !== 'boolean' || !Number.isFinite(warmupMs) || warmupMs < 0 || warmupMs > 8000 ||
      !Number.isFinite(minDistance) || minDistance < 0 || !Number.isFinite(minInkSpent) || minInkSpent < 0 ||
      !Array.isArray(phases) || phases.length < 1 || phases.length > 16) throw Error('Invalid scenario');
  let duration = 0;
  for (const phase of phases) {
    if (!Number.isInteger(phase.ms) || phase.ms < 100 || !Array.isArray(phase.keys) ||
        !phase.keys.every(key => keys.includes(key)) || typeof phase.fire !== 'boolean') throw Error('Invalid input phase');
    duration += phase.ms;
  }
  if (duration > 30_000) throw Error('Scenario is limited to 30 seconds');
  await waitPhase(warmupMs, signal);
  ensureForeground(signal);
  if (!(match.state === 'playing' && !match.paused)) throw Error('Match is not playing');
  const actor = match.local;
  const start = actor.pos.clone();
  const startScale = game.R.dynScale || 1;
  const startInk = actor.ink;
  let minInk = startInk, minScale = startScale, maxScale = startScale;
  const frames = [], inputToSubmit = [], scopes = {};
  const gl = globalThis.__G.renderer.getContext();
  const gpu = gpuTimer(gl, detail);
  const restorers = [];
  if (detail) {
    for (const [name, object, method] of [
      ['game._frame', game, '_frame'], ['match.update', match, 'update'],
      ['match.updateController', match, 'updateController'], ['paint.flush', globalThis.__G.paint, 'flush'],
    ]) {
      const values = scopes[name] = [];
      restorers.push(wrap(object, method, call => {
        const begin = performance.now();
        try { return call(); } finally { values.push(performance.now() - begin); }
      }));
    }
  }
  const renderCpu = [];
  let previous, inputAt, renderCount = 0;
  restorers.push(wrap(game.R, 'render', call => {
    const begin = performance.now();
    renderCount++;
    if (previous !== undefined) frames.push(begin - previous);
    previous = begin;
    minInk = Math.min(minInk, actor.ink);
    const scale = game.R.dynScale || 1;
    minScale = Math.min(minScale, scale);
    maxScale = Math.max(maxScale, scale);
    let submitted;
    const result = gpu.render(() => {
      const renderStart = detail ? performance.now() : 0;
      const value = call();
      if (detail || inputAt !== undefined) submitted = performance.now();
      if (detail) renderCpu.push(submitted - renderStart);
      return value;
    }, frames.length);
    if (inputAt !== undefined) {
      const end = submitted;
      inputToSubmit.push(end - inputAt); inputAt = undefined;
    }
    return result;
  }));
  const release = () => {
    for (const key of keys) game.debug.key(key, false);
    game.debug.fire(false);
  };
  signal.addEventListener('abort', release, {once: true});
  const phaseTimingMs = [], phaseRenderCounts = [];
  const renderDeadline = performance.now() + duration + 30_000;
  try {
    for (const [index, phase] of phases.entries()) {
      ensureForeground(signal);
      release();
      const phaseStart = performance.now();
      const firstRender = renderCount;
      if (phase.keys.length || phase.fire) inputAt = phaseStart;
      for (const key of phase.keys) game.debug.key(key, true);
      game.debug.fire(phase.fire);
      await waitPhase(phase.ms, signal);
      // With render-first the first submission may show work prepared before
      // this input. Keep the input through a second submission on slow devices.
      await waitFor(() => renderCount >= firstRender + 2,
        signal, renderDeadline - performance.now(), 'Render observation for input phase ' + (index + 1));
      phaseTimingMs.push(performance.now() - phaseStart);
      phaseRenderCounts.push(renderCount - firstRender);
      ensureForeground(signal);
      if (match !== game.match || !(match.state === 'playing' && !match.paused) || gl.isContextLost()) throw Error('Game or renderer stopped during scenario');
    }
  } finally {
    release();
    signal.removeEventListener('abort', release);
    for (const restore of restorers.reverse()) restore();
    gpu.close();
  }
  if (frames.length < 2) throw Error('Too few rendered frames');
  const frameMs = summarize(frames);
  const distance = actor.pos.distanceTo(start);
  const inkSpent = startInk - minInk;
  return {
    scenario: {phases, detail, warmupMs, minDistance, minInkSpent}, phaseTimingMs, phaseRenderCounts,
    checks: {passed: distance >= minDistance && inkSpent >= minInkSpent, distance, inkSpent, alive: actor.alive},
    metrics: {renderFps: 1000 / frameMs.mean, renderFrameMs: frameMs,
      cpuScopeWallMs: detail ? {...Object.fromEntries(Object.entries(scopes).map(([key, values]) => [key, summarize(values)])),
        'renderer.render': summarize(renderCpu)} : null,
      gpuRenderMs: summarize(gpu.samples), gpuTimerQuery: detail ? (gpu.supported ? 'supported' : 'unavailable') : 'disabled', gpuSamplesDiscarded: gpu.discarded,
      injectedInputToRenderReturnMs: summarize(inputToSubmit),
      jsHeapUsedBytes: performance.memory?.usedJSHeapSize ?? null,
      rendererObjects: {...globalThis.__G.renderer.info.memory}, scale: {min: minScale, max: maxScale}},
    unavailable: ['physicalInputToDisplay', 'displayedFps', 'deviceTemperature', 'processMemory', 'systemProfiler'],
  };
}

async function captureNextRender(game, signal) {
  let image;
  const restore = wrap(game.R, 'render', call => {
    const result = call();
    if (!image) {
      const source = globalThis.__G.renderer.domElement;
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1024 / Math.max(source.width, source.height));
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
      image = canvas.toDataURL('image/jpeg', 0.75).split(',')[1];
    }
    return result;
  });
  try {
    await waitFor(() => image, signal, 12_000, 'Canvas screenshot');
    return {mediaType: 'image/jpeg', scope: 'game-canvas', base64: image};
  } finally { restore(); }
}
