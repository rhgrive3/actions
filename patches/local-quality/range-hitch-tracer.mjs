// Optional ?profileRange=1 attribution. Not imported by ordinary gameplay.
// No gl.finish/readPixels, no blocking GPU queries, no uploaded telemetry.
// GPU timing measures sampled WebGL commands, NOT display presentation.
import { createPhaseAttribution } from './debug-phase-attribution.mjs';
import { createGpuBrowserEvidence } from './debug-gpu-browser-evidence.mjs';
import { createGameCpuSpans, gameCpuOwners } from './debug-game-cpu.mjs';
const gpuCounters = () => ({
  targetFrames: 0, submitted: 0, settled: 0, droppedPending: 0, droppedActive: 0, droppedIncomplete: 0, disjoint: 0, errors: 0, pending: 0,
});
const noGpuResults = Object.freeze([]);
// Copy trace is shareable. Emit only known codes, never an exception message,
// stack, filename, URL or arbitrary exception name from the device.
const failureStages = new Set(['admission','owner-import','construct','wait-boot','send-init','wait-ready','accept-ready','active']);
const failureReasons = new Set(['api-unavailable','import-failed','exception','startup-timeout','worker-error-event','message-decode','worker-reported-error','offline-setup-unconfirmed','reply-timeout','aim-backlog-limit','verify-backlog']);
const failureTypes = new Set(['AbortError','DataCloneError','Error','EvalError','InvalidStateError','NetworkError','NotSupportedError','QuotaExceededError','RangeError','ReferenceError','SecurityError','SyntaxError','TypeError']);
const turfPackStates = new Set(['not-sent','sent','used','fallback']);
const workerStates = new Set(['loading','verifying','running','closed','fallback','error']);
const workerCount = n => Number.isSafeInteger(n) && n >= 0 ? n : undefined;
const gpuGroup = tag => tag === 'paint' ? 'paint' : 'scene';
const gpuTargets = Object.freeze(['whole', 'paint', 'scene', 'grade', 'fxaa']);

export function createGpuRenderTimer(renderer, { every = 7, maxPending = 3, syncByFrameId = false, onDrop = null } = {}) {
  let gl = null, ext = null, enabled = false, active = null, count = 0;
  let lastFrameId = null, sampleThisFrame = false, attemptedThisFrame = false;
  const pending = [];
  const counters = { shared: gpuCounters(), scene: gpuCounters(), paint: gpuCounters(), details: gpuCounters() };
  let status = 'unsupported';
  try {
    if (renderer?.capabilities?.isWebGL2 === true) {
      gl = renderer.getContext();
      ext = gl?.getExtension?.('EXT_disjoint_timer_query_webgl2');
      enabled = !!(ext && typeof gl.createQuery === 'function'
        && typeof gl.beginQuery === 'function' && typeof gl.getQueryParameter === 'function');
    }
    if (enabled) status = 'sampling';
  } catch { enabled = false; status = 'unsupported'; }
  const increment = (field, group, by = 1) => {
    if (group !== 'details') counters.shared[field] += by; // retain legacy HUD/quality sample counters
    counters[group][field] += by;
  };
  const discard = query => { try { gl.deleteQuery(query); } catch {} };
  const discardPending = (disjoint = false, reason = 'retired') => {
    for (const item of pending) {
      if (disjoint) increment('disjoint', item.group);
      onDrop?.(item, disjoint ? 'disjoint' : reason);
      increment('pending', item.group, -1);
      discard(item.query);
    }
    pending.length = 0;
  };
  const loseContext = () => {
    if (active) { onDrop?.(active,'context-lost'); discard(active.query); active = null; }
    discardPending(false,'context-lost');
    enabled = false;
    status = 'context-lost';
  };
  const fail = group => {
    increment('errors', group);
    discardPending(false,'query-error');
    status = 'error';
    enabled = false;
  };
  const checkFrame = (id, tag) => {
    const detail = typeof tag === 'string' && tag.startsWith('detail.');
    if (!Number.isInteger(id) || (lastFrameId !== null && id < lastFrameId)) return false;
    if (id !== lastFrameId) {
      lastFrameId = id;
      attemptedThisFrame = false;
      sampleThisFrame = detail || (syncByFrameId ? id > 0 && id % every === 0 : ++count % every === 0);
      if (sampleThisFrame) increment('targetFrames',detail?'details':gpuGroup(tag));
    }
    return sampleThisFrame;
  };
  const begin = (id, tag = null, meta = null, asynchronous = false) => {
    if (!enabled || (!asynchronous && !checkFrame(id, tag))) return false;
    const group = typeof tag === 'string' && tag.startsWith('detail.') ? 'details' : gpuGroup(tag);
    if (active) { increment('droppedActive', group); return false; }
    if (!asynchronous && attemptedThisFrame) return false;
    // Claim the slot before any GL API call. Missing or failed queries must
    // not cause later paint draws or composer passes to create another query.
    if (!asynchronous) attemptedThisFrame = true;
    if (asynchronous ? pending.some(item=>item.tag==='detail.atlasOutsideFrame') : group === 'details' ? pending.some(item=>item.group==='details'&&item.tag!=='detail.atlasOutsideFrame') : counters.shared.pending >= maxPending) { increment('droppedPending', group); return false; }
    let query = null;
    try {
      if (gl.isContextLost?.()) { loseContext(); return false; }
      // Debug tools outside this tracer can also own TIME_ELAPSED_EXT. Do not
      // start an invalid query or end their owner’s active WebGL query.
      if (gl.getQuery?.(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) {
        increment('droppedActive', group);
        return false;
      }
      query = gl.createQuery();
      if (!query) { fail(group); return false; }
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      active = { id, tag, query, group, meta };
      increment('submitted', group);
      return true;
    } catch {
      if (query) discard(query);
      fail(group);
      return false;
    }
  };
  return {
    get context() { return gl; },
    get status() { return status; },
    get active() { return !!active; },
    stats(group = 'shared') { return { status, ...counters[group] }; },
    shouldSample(id, tag = null) {
      return enabled && checkFrame(id, tag) && !active && !attemptedThisFrame;
    },
    beginTagged: (id,tag,meta)=>begin(id,tag,meta),
    beginAtlasOutsideFrame: meta=>begin(null,'detail.atlasOutsideFrame',meta,true),
    begin,
    end(complete = true, dropReason = 'incomplete') {
      if (!active) return;
      const item = active;
      active = null;
      try {
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        if (complete) {
          pending.push(item);
          increment('pending', item.group);
        } else {
          increment('droppedIncomplete', item.group);
          onDrop?.(item,dropReason);
          discard(item.query);
        }
      } catch {
        onDrop?.(item,'end-error');
        discard(item.query);
        fail(item.group);
      }
    },
    poll(checkIdleDisjoint = false) {
      if (!enabled || active || (!pending.length && !checkIdleDisjoint)) return noGpuResults;
      let results = noGpuResults;
      let failedGroup = pending[0]?.group || 'scene';
      try {
        if (gl.isContextLost?.()) { loseContext(); return noGpuResults; }
        // One check and one queue for the renderer's WebGL context. A disjoint
        // event invalidates every unsettled scene, paint, and pass result.
        if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
          discardPending(true);
          status = 'disjoint';
          return noGpuResults;
        }
        while (pending.length) {
          const item = pending[0];
          failedGroup = item.group;
          // QUERY_RESULT is read only after availability; never wait on GPU.
          if (!gl.getQueryParameter(item.query, gl.QUERY_RESULT_AVAILABLE)) break;
          const nanos = gl.getQueryParameter(item.query, gl.QUERY_RESULT);
          pending.shift();
          increment('pending', item.group, -1);
          discard(item.query);
          if (Number.isFinite(nanos) && nanos >= 0) {
            increment('settled', item.group);
            if (results === noGpuResults) results = [];
            const result = { id: item.id, ms: nanos / 1e6 };
            if (item.tag !== null) result.tag = item.tag;
            if (item.meta !== null) result.meta = item.meta;
            results.push(result);
            status = 'sampling';
          } else { increment('errors',item.group); onDrop?.(item,'invalid-result'); }
        }
      } catch {
        fail(failedGroup);
        return noGpuResults;
      }
      return results;
    },
    markContextLost: loseContext,
    dispose() {
      if (active) {
        onDrop?.(active,'retired');
        try { gl.endQuery(ext.TIME_ELAPSED_EXT); } catch {}
        discard(active.query);
        active = null;
      }
      discardPending();
      enabled = false;
    },
  };
}

const round = n => Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
let captureEncoder;
const utf8Bytes = text => (captureEncoder ||= new TextEncoder()).encode(text).byteLength;
const installedTracers = new WeakMap();
const PROFILER_ORIG = Symbol.for('inkwave.profilerWrappedOriginal');
// Compatibility labels refer to one measured call, not nested instrumentation.
const nativeScopeAliases = Object.freeze({
  'physics-ray': 'world-ray',
  'paint-splat': 'paint-stamp',
});
const nativeScopeAliasEntries = Object.entries(nativeScopeAliases);
const emptyFrameEvents = Object.freeze([]);

export function installHitchTracer(game, {
  env = globalThis, now = () => performance.now(), maxFrames = 360, gpuEvery = 7, gpuMode = 'whole-frame',
} = {}) {
  if (!game || typeof game._frame !== 'function') throw new TypeError('Game._frame required');
  if (!Number.isInteger(maxFrames) || maxFrames < 30 || maxFrames > 2000) throw new RangeError('invalid frame capacity');
  if (installedTracers.has(game)) return installedTracers.get(game);
  let phases;
  // Pending GL samples may outlive a stage or application renderer. Keep only
  // non-owning identity receipts in the queue, not their resource graphs.
  const gpuScenePins = new WeakMap();
  const gpuScenePin = object => {
    if (!object || typeof object !== 'object') return object;
    let pin = gpuScenePins.get(object);
    if (!pin) { pin = Symbol(); gpuScenePins.set(object, pin); }
    return pin;
  };
  const gpuBrowser = createGpuBrowserEvidence(game,{env,now,getPhaseBrowserStatus:type=>phases?.browserObserverStatus(type)});
  phases = createPhaseAttribution(game, {env, now, browserEntry:gpuBrowser.browserEntry, browserGL:gpuBrowser.glCall});
  game._iwDebugPhases = phases;
  const cpuSink=()=>game._iwDebugTimeline ?? env?.__inkwaveDebugTimeline ?? null;
  const gameCpu=createGameCpuSpans(cpuSink);
  game._iwGameCpu=gameCpu;
  const bindPhaseContext = renderer => {
    let gl; try { gl=renderer?.getContext?.(); } catch {}
    phases.bindGL(gl || null);
  };
  const current = [], hitches = [], recentTasks = [];
  // Explicit, opt-in capture is separate from the small rolling HUD sample.
  // Store immutable record-time snapshots so delayed GPU/long-task delivery
  // cannot silently grow the byte budget after admission.
  let capture = null;
  const finishCapture = reason => {
    if (capture?.status === 'recording') {
      capture.status = 'stopped';
      capture.reason = reason;
      capture.elapsedMs = round(Math.max(0, now() - capture.startedAt));
    }
  };
  const captureJSON = () => {
    if (capture?.status === 'recording' && now() - capture.startedAt >= capture.durationMs)
      finishCapture('duration-limit');
    return capture ? JSON.stringify({
      schema: 'inkwave-bounded-frame-capture-v1',
      status: capture.status, reason: capture.reason,
      durationLimitMs: capture.durationMs, elapsedMs: capture.elapsedMs,
      frameLimit: capture.frameLimit, byteLimit: capture.byteLimit,
      recordedFrames: capture.rows.length, observedFrames: capture.observedFrames,
      sampling: 'every recorded Game._frame; capped rAF callbacks excluded; no resampling',
      timing: 'CPU snapshots at record time; only asynchronous GPU timer results can settle later, never forced or fabricated',
      byteScope: 'UTF-8 bytes of this compact capture object; excludes outer rolling report',
      frames: capture.rows,
    }) : null;
  };
  const originalFrame = game._frame;
  const originalFrameDescriptor = Object.getOwnPropertyDescriptor(game, '_frame');
  let active = null, last = null, previousStamp = 0, nextId = 0, disposed = false;
  let longTasks = 0, longTaskSupported = false, observer = null;
  const debtSlices = [];
  const recordDebtSlice = (source, start, end, ticks, before, after) => {
    if (disposed || !Number.isFinite(start) || !Number.isFinite(end) || end < start) return;
    debtSlices.push({ source, startMs:round(start), workMs:round(end - start), ticks,
      beforeSeconds:round(before), afterSeconds:after === null ? null : round(after) });
    if (debtSlices.length > 24) debtSlices.shift();
  };
  let gpuTimer = null, gpuFrameId = 0, gpuPassRotateIndex = 0, gpuContextLost = false, gpuModeEpoch = 0;
  let gpuRenderer = null, restoreAtlas = null, removeGpuListeners = null, gpuSceneOwner = null, gpuSceneSample = null;
  let activeGpuMode = gpuMode === 'pass-rotate' ? 'pass-rotate' : 'whole-frame';
  const pendingEvents = [];
  const timeline = [];
  let lastScreen = undefined, lastStage = undefined;
  let glPeak = { geo: 0, tex: 0, calls: 0, tris: 0, progs: 0, w: 0, h: 0, pr: 0 };
  let rebindValid = false;
  const rebindSig = [], nextRebindSig = [];
  const lifecycleCleanups = [];
  const stageState = new Map();
  const SOURCE_CALLER_SAMPLE_STRIDE = 512;
  let nestedFrameCalls = 0;
  const readGlStats = (rec = null) => {
    const r = game.R?.renderer;
    if (!r) return null;
    const info = r.info, dom = r.domElement;
    const calls = info?.render?.calls ?? 0, tris = info?.render?.triangles ?? 0;
    const geo = info?.memory?.geometries ?? 0, tex = info?.memory?.textures ?? 0;
    const progs = Array.isArray(info?.programs) ? info.programs.length : undefined;
    const w = dom?.width || 0, h = dom?.height || 0;
    const pr = typeof r.getPixelRatio === 'function' ? round(r.getPixelRatio()) : undefined;
    if (geo > glPeak.geo) glPeak.geo = geo;
    if (tex > glPeak.tex) glPeak.tex = tex;
    if (calls > glPeak.calls) glPeak.calls = calls;
    if (tris > glPeak.tris) {
      glPeak.tris = tris;
      if (rec) {
        glPeak.atFrameId = rec.id;
        if (rec.screen != null) glPeak.atScreen = rec.screen;
        else delete glPeak.atScreen;
        if (rec.stage != null) glPeak.atStage = rec.stage;
        else delete glPeak.atStage;
      }
    }
    if (progs != null && progs > glPeak.progs) glPeak.progs = progs;
    if (w) glPeak.w = w;
    if (h) glPeak.h = h;
    if (pr != null) glPeak.pr = pr;
    return { calls, tris, geo, tex, ...(progs != null ? { progs } : {}), ...(w ? { w, h } : {}), ...(pr != null ? { pr } : {}) };
  };
  const readMemStats = () => {
    let out = null;
    const sc = game.showcase;
    if (sc?._pcache) (out ||= {}).pcache = sc._pcache.size;
    if (sc?._pflight) (out ||= {}).pflight = sc._pflight;
    const used = env?.performance?.memory?.usedJSHeapSize;
    if (Number.isFinite(used)) (out ||= {}).heapMB = round(used / 1048576);
    return out;
  };
  const pushTimeline = (ev, extra = null) => {
    const G = getWorld();
    const rInfo = game.R?.renderer?.info;
    const entry = {
      atMs: round(now()), ev,
      screen: game.menus?.current ?? null,
      stage: G.level?.manifest?.id ?? G.level?.layout?.id ?? null,
      ...(rInfo?.memory ? { geo: rInfo.memory.geometries, tex: rInfo.memory.textures } : {}),
      ...(extra || {}),
    };
    timeline.push(entry);
    if (timeline.length > 32) timeline.shift();
  };

  const callerFramesFromStack = stack => String(stack || '').split('\n').slice(1)
    .filter(value => !/range-hitch-tracer\.mjs|(?:TriangleWorld\.)?ray\s*\(|NativePhysics\.(?:raycast|los)\s*\(/.test(value))
    .map(value => value.trim().replace(/^at\s+/, '').slice(0, 180))
    .filter(Boolean).slice(0, 5);
  const callerFromStack = stack => callerFramesFromStack(stack)[0] || 'unknown';
  const getWorld = () => env?.__G || {};
  const passNameOf = (p) => {
    if (!p) return 'Pass';
    if (p === game.R?.renderPass) return 'Render';
    if (p === game.R?.gtao) return 'GTAO';
    if (p === game.R?.bloom) return 'Bloom';
    if (p === game.R?.grade) return p.material === game.R?._gradeOutputMat ? 'Grade+Out' : 'Grade';
    if (p === game.R?.extraPass) return p.material === game.R?._extraGradeOutputMat ? 'Grade+ScreenFX+Out' : (p.material === game.R?._extraOutputMat ? 'ScreenFX+Out' : 'ScreenFX');
    if (p === game.R?.outputPass) return 'Output';
    if (p === game.R?.fxaa) return 'FXAA';
    return p.name || p.material?.name || p.constructor?.name || 'Pass';
  };
  const stageOwners = () => {
    const G = getWorld();
    const owners = [
      ['simulation', game.match, 'update'],
      ['projectiles', G.projectiles, 'update'],
      ['paint', G.paint, 'flush'],
      ['environment', G.env, 'update'],
      ['fx', G.fx, 'update'],
      ['camera', game.rig, 'update'],
      ['render', game.R, 'render'],
      ['showcase', game.showcase, 'render'],
      ['showcase-update', game.showcase, 'update'],
      ['portrait-step', game.showcase, '_portraitStep'],
      ['menus', game.menus, 'update'],
      ['hud', game, '_updateHud'],
      ['hud-dom', game.hud, 'update'],
    ];
    // Opt-in live Shooter/paint diagnosis, including the normal Practice Range.
    // Inclusive nested scopes are NOT additive. Count very hot block queries
    // without per-call clocks to avoid adding profiler overhead to every ray.
    owners.push(
      ['shooter-fire', G.projectiles, 'fireShooter'],
      ['shooter-hud-preview', G.projectiles, 'muzzleBlockFeedback'],
      ['shooter-impact-preview', G.projectiles, 's3ShooterImpact'],
      ['projectile-step', G.projectiles, '_step'],
      ['ink-head-step', G.projectiles?.inkFlight, 'stepHead'],
      ['ink-detached-drops', G.projectiles?.inkFlight, 'updateDrops'],
      ['paint-stamp', G.paint, 'splat'],
      ['paint-cpu-grid', G.paint, '_cpuSplat'],
      ['paint-atlas-submit', G.paint, '_drawQuads'],
      ['paint-simulation', G.paint, 'advanceSimulation'],
      ['world-ray', G.physics, 'raycast'],
      ['world-segment', G.physics, 'segment'],
      ['block-query', G.level, 'queryBlocks'],
      ['fx-droplets', G.fx, '_updateDrops'],
      ['fx-muzzle', G.fx, 'muzzle'],
      ['audio-voice', G.audio, 'play']
    );
    // Deep attribution runs ONLY in the existing opt-in ?profileRange=1.
    // Inclusive nested timings deliberately overlap: a bot/character call
    // is part of simulation, a ground ray is part of physics, etc.
    if (G.level?.native) {
      const w = G.level.triangleWorld, physics = G.physics, nav = G.nav;
      owners.push(
        ['source-ray', w, 'ray'], ['source-box', w, 'queryBox'],
        ['source-sweep', w, 'sweepSphere'],
        ['source-capsule-distance', w, '_capsuleDistance'],
        ['native-contact', physics, '_nativeContacts'],
        ['body-collision', physics, 'collideBody'],
        ['ground-ring', physics, 'groundProbe'],
        ['route-search', nav, 'path'],
        ['paint-region', G.paint, 'regionStats']
      );
      const actors = G.match?.actors || [];
      for (let i = 0; i < actors.length; i++) {
        const a = actors[i];
        owners.push(['actor-'+i, a, 'update'], ['brain-'+i, a.bot, 'update'],
          ['character-'+i, a.character, 'update']);
      }
    }
    return owners;
  };
  const note = (event, data) => {
    const item = { event, atMs: active ? round(now() - active.start) : null, ...(data || {}) };
    if (active) {
      if (active.events === emptyFrameEvents) active.events = [];
      active.events.push(item);
    } else pendingEvents.push(item);
    pushTimeline(event, data);
  };
  const clearGpuSceneSample = () => {
    if (gpuSceneOwner && gpuSceneOwner._iwGpuSceneSample === gpuSceneSample) delete gpuSceneOwner._iwGpuSceneSample;
    gpuSceneOwner = gpuSceneSample = null;
  };
  const clearGpuTimer = () => {
    gpuBrowser.releaseContext();
    gpuTimer?.dispose();
    gpuTimer = null;
    clearGpuSceneSample();
  };
  const syncGpuRenderer = () => {
    const renderer = game.R?.renderer ?? null;
    if (gpuRenderer === renderer) return renderer;
    clearGpuTimer();
    removeGpuListeners?.();
    removeGpuListeners = null;
    restoreAtlas?.();restoreAtlas=null;
    gpuRenderer = renderer;
    if(gpuBrowser.enabled()&&renderer)restoreAtlas=gpuBrowser.installOutsideAtlas(renderer,getWorld,()=>active!=null,()=>{
      if(gpuContextLost||renderer!==gpuRenderer)return null;
      if(gpuTimer?.context && gpuTimer.context!==renderer.getContext?.())clearGpuTimer();
      return gpuTimer ||= createGpuRenderTimer(renderer,{every:gpuEvery,maxPending:24,syncByFrameId:true,onDrop:gpuBrowser.drop});
    });
    bindPhaseContext(renderer);
    gpuContextLost = false;
    const canvas = renderer?.domElement;
    if (canvas?.addEventListener) {
      const onLost = () => {
        gpuContextLost = true;
        gpuBrowser.releaseContext('context-lost');
        phases.bindGL(null);
        gpuTimer?.markContextLost();
        clearGpuSceneSample();
        note('webglcontextlost', { inMatch: !!(getWorld().match && !getWorld().match.attract) });
      };
      const onRestored = () => {
        gpuContextLost = false;
        bindPhaseContext(renderer);
        clearGpuTimer();
        note('webglcontextrestored', {});
      };
      canvas.addEventListener('webglcontextlost', onLost);
      canvas.addEventListener('webglcontextrestored', onRestored);
      removeGpuListeners = () => {
        canvas.removeEventListener('webglcontextlost', onLost);
        canvas.removeEventListener('webglcontextrestored', onRestored);
      };
    }
    return renderer;
  };
  syncGpuRenderer();
  const syncGpuContext = (renderer, syncPhases = false) => {
    if (gpuContextLost || (!syncPhases && !gpuTimer?.context)) return;
    // Detailed GL CPU timings do not require GPU timer-query support. Check
    // for a silent replacement on sampled frames even without a GPU timer.
    let ctx;
    try { ctx = renderer?.getContext?.(); } catch {}
    if (gpuTimer?.context && gpuTimer.context !== ctx) { clearGpuTimer(); syncPhases = true; }
    if (syncPhases) phases.bindGL(ctx || null);
  };
  const temporarilyWrapRender = (owner, makeWrapper) => {
    if (typeof owner?.render !== 'function') return null;
    const original = owner.render, descriptor = Object.getOwnPropertyDescriptor(owner, 'render');
    const wrapped = makeWrapper(original);
    try { owner.render = wrapped; } catch { return null; }
    return () => {
      if (owner.render !== wrapped) return; // preserve a legitimate replacement
      if (descriptor) Object.defineProperty(owner, 'render', descriptor);
      else delete owner.render;
    };
  };
  const runGpuScope = (timer, started, original, receiver, args) => {
    if (!started) return original.apply(receiver, args);
    let complete = false;
    try {
      const value = original.apply(receiver, args);
      complete = true;
      return value;
    } finally { timer.end(complete); }
  };
  const wrapGpuPass = (owner, pass, expected, timer, id, recordId) => {
    if (!owner?.composer?.passes?.includes(pass)) return null;
    return temporarilyWrapRender(pass, original => function (...args) {
      const label = expected === 'scene' ? 'scene' : passNameOf(pass);
      // Fusion changes grade ownership/material inside R.render(); name the
      // actual pass and material at submission, not a pre-render guess.
      const eligible = pass.enabled !== false && (expected !== 'fused-grade' || label === 'Grade+ScreenFX+Out');
      const started = eligible && timer.beginTagged(id, label, { id: recordId, ...gpuBrowser.meta(active) });
      return runGpuScope(timer, started, original, this, args);
    });
  };
  const wrapPaintGpu = (renderer, timer, rec) => {
    if (!timer?.shouldSample(rec.gpuFrameId, 'paint') || typeof renderer.getRenderTarget !== 'function') return null;
    return temporarilyWrapRender(renderer, original => function (...args) {
      const paint = getWorld().paint;
      // PaintSystem._drawQuads may be empty or deferred by tick batching. Only
      // the live atlas scene submitted to its own target consumes the slot;
      // empty mip rebuilds and other effects cannot impersonate the paint draw.
      const eligible = Boolean(paint?.scene && paint.rt && paint.renderer === renderer &&
        args[0] === paint.scene && renderer.getRenderTarget() === paint.rt);
      const started = eligible && timer.beginTagged(rec.gpuFrameId, 'paint', { id: rec.id, ...gpuBrowser.meta(rec) });
      return runGpuScope(timer, started, original, this, args);
    });
  };
  if (env?.document?.addEventListener) {
    const onVis = () => pushTimeline(env.document.hidden ? 'page-hidden' : 'page-visible');
    env.document.addEventListener('visibilitychange', onVis);
    lifecycleCleanups.push(() => env.document.removeEventListener('visibilitychange', onVis));
  }
  const restoreBinding = prior => {
    // Other extensions may retain a wrapper in their own closure. Retired
    // wrappers must become transparent even when they cannot be unlinked.
    prior.enabled = false;
    if (prior.owner?.[prior.method] !== prior.wrapper) return;
    // An extension can freeze an object after instrumentation. A disabled
    // retained wrapper is still transparent; failure to unlink it must not
    // abort cleanup of all the other owners, timers and observer.
    try {
      if (prior.descriptor) Object.defineProperty(prior.owner, prior.method, prior.descriptor);
      else delete prior.owner[prior.method];
    } catch {}
  };
  const rebind = () => {
    const G = getWorld(), actors = G.match?.actors;
    const sig = nextRebindSig;
    // Reuse the comparison buffer, not a per-frame tuple or closure. Check
    // intermediate actors as well: a character swap need not resize a roster.
    sig[0]=game.match; sig[1]=G.level; sig[2]=Boolean(G.level?.native);
    sig[3]=G.paint; sig[4]=G.env; sig[5]=G.fx; sig[6]=G.projectiles;
    sig[7]=G.projectiles?.inkFlight; sig[8]=G.physics; sig[9]=G.nav;
    sig[10]=G.audio; sig[11]=game.rig; sig[12]=game.R;
    sig[13]=game.showcase; sig[14]=game.menus;
    sig[15]=game.hud;
    const withCommonCpu=Boolean(cpuSink());
    sig[16]=withCommonCpu;
    let length=17;
    if (withCommonCpu) {
      sig[length++]=game.s3Clock; sig[length++]=game.R?.scene; sig[length++]=game.R?.camera;
      sig[length++]=game.minimap;
    }
    if (sig[2] || withCommonCpu) {
      for (let i=0; i<(actors?.length || 0); i++) {
        const a=actors[i];
        sig[length++]=a; sig[length++]=a?.bot; sig[length++]=a?.character;
        if (withCommonCpu && i<16) {
          sig[length++]=a?.character?.skeleton; sig[length++]=a?.character?.sourceMotion;
        }
      }
    }
    sig.length=length;
    let intact = rebindValid && rebindSig.length === length;
    if (intact) {
      for (let i=0; i<length; i++) if (rebindSig[i] !== sig[i]) { intact=false; break; }
    }
    if (intact) {
      for (const prior of stageState.values()) if (prior.owner?.[prior.method] !== prior.wrapper) { intact = false; break; }
      if (intact) return;
    }
    rebindSig.length = length;
    for (let i=0; i<length; i++) rebindSig[i]=sig[i];
    rebindValid = true;
    const owners = stageOwners();
    if (withCommonCpu) owners.push(...gameCpuOwners(game,G));
    // World swaps replace stage/actor owners. Do not retain old native actor
    // objects (and their complete Character graphs) just because the debug
    // recorder stays open across several matches.
    const next = new Map(owners.map(entry => [entry[0], entry]));
    // Restore every stale slot before installing any replacement. Otherwise
    // actor reordering can capture another slot's still-installed wrapper.
    for (const [name, prior] of stageState) {
      if (name === 'dynamicScale') continue;
      const entry = next.get(name);
      if (entry && entry[1] === prior.owner && entry[2] === prior.method &&
          prior.owner?.[prior.method] === prior.wrapper) continue;
      restoreBinding(prior);
      stageState.delete(name);
    }
    for (const [name, owner, method, cpuOnly] of owners) {
      if (!owner || typeof owner[method] !== 'function' || stageState.has(name)) continue;
      const original = owner[method];
      const binding = { owner, method, original, enabled: true,
        descriptor: Object.getOwnPropertyDescriptor(owner, method) };
      const countOnly = name === 'source-capsule-distance' || name === 'block-query';
      const samplesCallers = name === 'source-ray' || name === 'source-sweep';
      const commonKind=cpuOnly||gameCpu.legacyScope(name);
      // Timed CPU scopes are hot and cannot issue a GPU query. Exclude GPU
      // setup, scene-owner lookups, temporary arrays, and stack decisions from
      // their common path; count-only scopes also avoid both clock reads.
      const wrapper = cpuOnly ? function () {
        if (!binding.enabled || disposed || !gameCpu.selected) return original.apply(this, arguments);
        const token=gameCpu.begin(commonKind);
        try {
          if (token && name==='cpu-clock' && typeof arguments[1]==='function') {
            const args=Array.from(arguments), tick=args[1], clock=this;
            args[1]=function(){return gameCpu.runTick(tick,this,arguments,clock.ticks);};
            return original.apply(this,args);
          }
          return original.apply(this,arguments);
        } finally { gameCpu.end(token); }
      } : name === 'render' ? function (...args) {
        if (!binding.enabled || disposed || !active) return original.apply(this, args);
        const rec = active, t = now();
        let gpuStarted = false, timer = null, restorePass = null, restoreFused = null;
        if (name === 'render') {
          const r = game.R?.renderer;
          rec.shadowUpdated = Boolean(rec.shadowUpdated) || Boolean(r?.shadowMap?.enabled && (r.shadowMap.autoUpdate || r.shadowMap.needsUpdate));
          if (rec.gpuSlot && rec.gpuSlot !== 'paint' && gpuTimer && !gpuContextLost) {
            timer = gpuTimer;
            const R = game.R, id = rec.gpuFrameId;
            if (rec.gpuSlot === 'whole') {
              if (timer.shouldSample(id)) gpuStarted = timer.begin(id, null, {
                id: rec.id, ...gpuBrowser.meta(rec), sampledAtMs: now(), scale: R.dynScale ?? 1, epoch: gpuModeEpoch,
                matchPin: gpuScenePin(game.match), levelPin: gpuScenePin(getWorld().level), ownerPin: gpuScenePin(R),
              });
            } else if (timer.shouldSample(id, rec.gpuSlot)) {
              if (rec.gpuSlot === 'scene') restorePass = wrapGpuPass(R, R.renderPass, 'scene', timer, id, rec.id);
              else if (rec.gpuSlot === 'fxaa') restorePass = wrapGpuPass(R, R.fxaa, 'fxaa', timer, id, rec.id);
              else {
                restorePass = wrapGpuPass(R, R.grade, 'grade', timer, id, rec.id);
                restoreFused = wrapGpuPass(R, R.extraPass, 'fused-grade', timer, id, rec.id);
              }
            }
          }
        }
        let complete = false;
        const cpuSpan=gameCpu.selected ? gameCpu.begin(commonKind) : null;
        try {
          const result = phases.render(rec.id, original, this, args, cpuSpan);
          complete = true;
          return result;
        } finally {
          gameCpu.end(cpuSpan);
          if (gpuStarted) timer.end(complete);
          restoreFused?.();
          restorePass?.();
          rec.calls[name] = (rec.calls[name] || 0) + 1;
          const end=now();rec.cpu[name] = (rec.cpu[name] || 0) + Math.max(0,end-t);
          if(end-t>=12)phases.noteUnsampledRender(rec.id,t,end);
        }
      } : samplesCallers ? function (...args) {
        if (!binding.enabled || disposed || !active) return original.apply(this, args);
        const rec = active;
        // Preserve the first and every 512th call-stack sample in each ray/sweep
        // scope. Exact CPU durations and method counts remain per-call.
        const callIndex = (rec.calls[name] || 0) + 1;
        const sampled = callIndex === 1 || callIndex % SOURCE_CALLER_SAMPLE_STRIDE === 0
          ? callerFramesFromStack(new Error().stack) : null;
        const caller = sampled?.[0];
        const callerChain = caller ? sampled.join(' <- ') : null;
        const t = now();
        const cpuSpan=gameCpu.selected ? gameCpu.begin(commonKind) : null;
        try { return original.apply(this, args); }
        finally {
          gameCpu.end(cpuSpan);
          rec.calls[name] = (rec.calls[name] || 0) + 1;
          if (caller) {
            const callers = rec.sourceCallers ||= Object.create(null);
            const bucket = callers[name] ||= Object.create(null);
            const sample = bucket[caller] || (bucket[caller] = { samples: 0, lastQuerySize: null });
            sample.samples++;
            const size = args[2];
            sample.lastQuerySize = Number.isFinite(size) ? round(size) : null;
            const chainGroups = rec.sourceCallerChains ||= Object.create(null);
            const chains = chainGroups[name] ||= Object.create(null);
            const chain = chains[callerChain] || (chains[callerChain] = { samples: 0 });
            chain.samples++;
          }
          rec.cpu[name] = (rec.cpu[name] || 0) + Math.max(0, now() - t);
        }
      } : function () {
        if (!binding.enabled || disposed) return original.apply(this,arguments);
        if (!active) return name==='audio-voice'
          ? gameCpu.outsideAudio(original,this,arguments) : original.apply(this,arguments);
        const rec = active;
        const t = countOnly ? 0 : now();
        const cpuSpan=gameCpu.selected ? gameCpu.begin(commonKind) : null;
        try { return name === 'hud-dom' ? phases.observeHUD(this, rec.id, original, this, arguments, cpuSpan) : original.apply(this, arguments); }
        finally {
          gameCpu.end(cpuSpan);
          rec.calls[name] = (rec.calls[name] || 0) + 1;
          if (!countOnly) rec.cpu[name] = (rec.cpu[name] || 0) + Math.max(0, now() - t);
        }
      };
      wrapper[PROFILER_ORIG] = original;
      try { owner[method] = wrapper; } catch(error) { if (!cpuOnly) throw error; else continue; }
      binding.wrapper = wrapper;
      stageState.set(name, binding);
    }
    const owner = game.R, method = 'setDynamicScale', name = 'dynamicScale';
    const prior = stageState.get(name);
    if (prior && (owner !== prior.owner || owner?.[method] !== prior.wrapper)) {
      restoreBinding(prior);
      stageState.delete(name);
    }
    if (owner && typeof owner[method] === 'function' && !stageState.has(name)) {
      const original = owner[method];
      const binding = { owner, method, original, enabled: true,
        descriptor: Object.getOwnPropertyDescriptor(owner, method) };
      const wrapper = function (scale) {
        if (!binding.enabled || disposed) return original.apply(this, arguments);
        const old = this.dynScale;
        const t = now();
        try { return original.apply(this, arguments); }
        finally {
          if (old !== this.dynScale) {
            note('render-target-resize', { from: round(old), to: round(this.dynScale),
              cpuMs: round(now() - t) });
          }
        }
      };
      wrapper[PROFILER_ORIG] = original;
      owner[method] = wrapper;
      binding.wrapper = wrapper;
      stageState.set(name, binding);
    }
  };

  // Existing longTaskMs remains the duration of a task starting in a frame.
  const applyLongTask = (rec, task) => {
    if (task.at >= rec.start - 2 && task.at <= rec.end + 2)
      rec.longTaskMs = Math.max(rec.longTaskMs, task.ms);
    if (rec.previousFrameEnd != null) {
      const overlap = Math.min(rec.stamp, task.at + task.ms) - Math.max(rec.previousFrameEnd, task.at);
      rec.longTaskGapMs = Math.max(rec.longTaskGapMs, overlap);
    }
  };
  // PerformanceObserver entries can be delivered one or more frames late.
  try {
    const Observer = env?.PerformanceObserver;
    if (Observer && (!Observer.supportedEntryTypes ||
      Observer.supportedEntryTypes.includes('longtask'))) {
      observer = new Observer((list) => {
        if(disposed)return;
        for (const item of list.getEntries()) {
          cpuSink()?.observeBrowserEntry?.('longtask',item);
          if (!Number.isFinite(item.startTime) || !Number.isFinite(item.duration) || item.duration < 0) continue;
          longTasks++;
          const task = { at: item.startTime, ms: item.duration };
          recentTasks.push(task);
          if (recentTasks.length > 60) recentTasks.shift();
          // Browser longtask observations are asynchronous; attach them to
          // already-recorded frames too, not only the next callback.
          for (const rec of current) {
            const before = rec.longTaskMs, beforeGap = rec.longTaskGapMs;
            applyLongTask(rec, task);
            if (before !== rec.longTaskMs || beforeGap !== rec.longTaskGapMs) rec.cause = classify(rec);
          }
        }
      });
      observer.observe({ entryTypes: ['longtask'] });
      longTaskSupported = true;
    }
  } catch { observer?.disconnect?.(); observer = null; }
  cpuSink()?.capability?.('browser.longtask', longTaskSupported
    ? {status:'not-sampled',reason:'Existing Long Tasks observer armed; only qualifying entries will be observed.'}
    : {status:'unavailable',reason:'Long Tasks observer unavailable.'});

  let preFrameRec = null;
  const beginPreFrame = () => {
    if (disposed || active) return;
    const entryAt = now();
    rebind();
    const rebindDoneAt = now();
    const sourceWorld = getWorld().level?.triangleWorld;
    preFrameRec = {
      id: ++nextId, frameEntryAt: entryAt, rebindMs: round(Math.max(0, rebindDoneAt - entryAt)),
      preFrameMs: 0, start: rebindDoneAt, cpu: Object.create(null), calls: Object.create(null),
      sourceCallers: null, sourceCallerChains: null, nestedFrameCalls: 0,
      events: pendingEvents.length ? pendingEvents.splice(0) : emptyFrameEvents,
      gpuModeEpoch, gpuMs: null, gpuPaintMs: null, shadowUpdated: null,
      _pre: {
        startedAt: rebindDoneAt, sourceWorld,
        beforeTicks: game.s3Clock?.ticks || 0,
        beforeQueued: game.s3Clock?.accumulator || 0,
        beforeQueries: sourceWorld?.queryCount || 0,
        beforeTriangles: sourceWorld?.triangleTests || 0,
      },
    };
    const cpuPre=gameCpu.beginFrame('game.pre-frame-debt');
    if(cpuPre) preFrameRec._cpuPre=cpuPre;
    active = preFrameRec;
  };
  const endPreFrame = () => {
    if (!preFrameRec) return;
    preFrameRec.preFrameMs = round(Math.max(0, now() - preFrameRec._pre.startedAt));
    if(preFrameRec._cpuPre) {gameCpu.end(preFrameRec._cpuPre);delete preFrameRec._cpuPre;}
    if (active === preFrameRec) active = null;
  };
  const abortPreFrame = () => {
    if(preFrameRec?._cpuPre) gameCpu.end(preFrameRec._cpuPre,'aborted');
    if (active === preFrameRec) active = null;
    preFrameRec = null;
    last = null;
  };

  const wrappedFrame = function (...args) {
    if (disposed) return originalFrame.apply(this, args);
    const frameEntryAt = now();
    rebind();
    const rebindDoneAt = now();
    const extraRebindMs = Math.max(0, rebindDoneAt - frameEntryAt);
    const parentFrame = active;
    if (parentFrame) parentFrame.nestedFrameCalls = (parentFrame.nestedFrameCalls || 0) + 1;
    const priorActive = active;
    const adopted = !parentFrame ? preFrameRec : null;
    if (adopted) preFrameRec = null;
    const rec = adopted || { id: ++nextId, frameEntryAt, rebindMs: round(extraRebindMs),
      preFrameMs: 0, start: rebindDoneAt, cpu: Object.create(null), calls: Object.create(null),
      sourceCallers: null, sourceCallerChains: null, nestedFrameCalls: 0,
      events: pendingEvents.length ? pendingEvents.splice(0) : emptyFrameEvents, gpuModeEpoch, gpuMs: null, gpuPaintMs: null, shadowUpdated: null };
    if (!parentFrame) {
      const renderer = syncGpuRenderer();
      rec.gpuFrameId = ++gpuFrameId;
      if(gpuBrowser.enabled()) {
        rec.commonFrameId=game._iwDebugTimeline.frameId;
        gpuBrowser.resources(renderer,gpuFrameId);
        rec.detailSlot=renderer&&!gpuContextLost ? gpuBrowser.select(gpuFrameId,gpuEvery) : null;
      }
      const gpuFrame = renderer && !gpuContextLost && gpuFrameId % gpuEvery === 0;
      if (renderer && (gpuFrame || rec.detailSlot || phases.isFrameSample(rec.id))) syncGpuContext(renderer, true);
      if (gpuFrame || rec.detailSlot) {
        gpuTimer ||= createGpuRenderTimer(renderer, { every: gpuEvery, maxPending: 24, syncByFrameId: true, onDrop:gpuBrowser.drop });
        if (gpuBrowser.enabled()) gpuBrowser.available(gpuTimer.status);
      }
      if (gpuFrame) {
        rec.gpuSlot = activeGpuMode === 'whole-frame' ? 'whole' : gpuTargets[gpuPassRotateIndex];
        if (activeGpuMode === 'pass-rotate') gpuPassRotateIndex = (gpuPassRotateIndex + 1) % gpuTargets.length;
        gpuTimer.shouldSample(rec.gpuFrameId, rec.gpuSlot);
      }
    }
    // Read the existing ray/sphere-sweep counters in O(1), without graphics sync.
    // Box queries and capsule-distance work are separate opt-in method counters
    // installed above; the capsule wrapper counts calls without per-call timing.
    const pre = adopted?._pre || null;
    if (adopted) delete adopted._pre;
    const currentWorld = getWorld().level?.triangleWorld;
    const sameWorld = pre && pre.sourceWorld === currentWorld;
    const sourceWorld = currentWorld;
    const beforeTicks = pre ? pre.beforeTicks : (game.s3Clock?.ticks || 0);
    const beforeQueued = pre ? pre.beforeQueued : (game.s3Clock?.accumulator || 0);
    const beforeQueries = sameWorld ? pre.beforeQueries : (sourceWorld?.queryCount || 0);
    const beforeTriangles = sameWorld ? pre.beforeTriangles : (sourceWorld?.triangleTests || 0);
    const restoreDetail=rec.detailSlot ? gpuBrowser.hook(rec.detailSlot,rec,gpuRenderer,gpuTimer,getWorld) : null;
    const restorePaint = rec.gpuSlot === 'paint' ? wrapPaintGpu(gpuRenderer, gpuTimer, rec) : null;
    const cpuFrame=gameCpu.beginFrame('game.frame');
    active = rec;
    try { return originalFrame.apply(this, args); }
    finally {
      if(cpuFrame) gameCpu.end(cpuFrame,sourceWorld &&
        Number.isFinite(sourceWorld.queryCount) && Number.isFinite(sourceWorld.triangleTests)
        ? 'bvhQueries='+Math.max(0,sourceWorld.queryCount-beforeQueries)+
          '; bvhTriangles='+Math.max(0,sourceWorld.triangleTests-beforeTriangles) : '');
      restorePaint?.(); restoreDetail?.();
      if(!parentFrame && gpuBrowser.enabled() && !gpuContextLost)
        gpuBrowser.fenceTick(gpuTimer?.context,rec.commonFrameId,rec.gpuFrameId,(rec.calls.render||0)>0);
      rec.end = now();
      rec.fixedClock = { elapsedSeconds: Number.isFinite(args[0]) ? args[0] : null,
        ticks: Math.max(0, (game.s3Clock?.ticks || 0) - beforeTicks),
        queuedBeforeSeconds: beforeQueued, queuedAfterSeconds: game.s3Clock?.accumulator || 0 }; 
      if (sourceWorld) {
        rec.sourceBVH = {
          queries: Math.max(0, sourceWorld.queryCount-beforeQueries),
          triangleTests: Math.max(0, sourceWorld.triangleTests-beforeTriangles),
        };
      }
      // Copy compatibility labels once per frame, never once per ray/stamp.
      // Counts and inclusive durations intentionally reference the same work.
      rec.scopeAliases = getWorld().level?.native ? nativeScopeAliases : null;
      if (rec.scopeAliases) {
        for (const [alias, canonical] of nativeScopeAliasEntries) {
          if (canonical in rec.calls) rec.calls[alias] = rec.calls[canonical];
          if (canonical in rec.cpu) rec.cpu[alias] = rec.cpu[canonical];
        }
      }
      active = priorActive;
      const curScreen = game.menus?.current ?? null;
      const curStage = getWorld().level?.manifest?.id ?? getWorld().level?.layout?.id ?? null;
      if (lastScreen !== undefined && curScreen !== lastScreen) pushTimeline('screen', { from: lastScreen, to: curScreen });
      if (lastStage !== undefined && curStage !== lastStage) pushTimeline('stage', { from: lastStage, to: curStage });
      lastScreen = curScreen; lastStage = curStage;
      rec.screen = curScreen;
      rec.stage = curStage;
      rec.gl = readGlStats(rec);
      rec.mem = readMemStats();
      rec.wrapperWorkMs = round(rec.end - rec.start);
      last = rec;
    }
  };
  game._frame = wrappedFrame;

  const isHitchFrame = rec => {
    const budget = 1000 / Math.max(1, rec.targetHz || 60);
    return (rec.frameGapMs != null && rec.frameGapMs > Math.max(34, budget * 1.6)) ||
      rec.workMs > Math.max(24, budget * 1.3);
  };
  const classify = rec => {
    if (rec.workTiming?.consistent === false) return 'instrumentation timing mismatch';
    const budget = 1000 / Math.max(1, rec.targetHz || 60);
    if (rec.workMs > budget * 0.85) {
      let worst = null, ms = -Infinity;
      // Equal timings retain the first observed scope, as with stable sort.
      for (const key in rec.cpu) {
        const v = rec.cpu[key];
        if (v > ms) { worst = key; ms = v; }
      }
      return worst ? 'CPU / '+worst : 'CPU / unclassified';
    }
    if (rec.gpuPaintMs !== null && rec.gpuPaintMs > budget * 0.85) return 'GPU paint atlas (sampled)';
    if (rec.gpuMs !== null && rec.gpuMs > budget * 0.85) return 'GPU render commands (sampled)';
    if (rec.longTaskMs != null && rec.longTaskMs >= 50) return 'browser main-thread long task';
    if (rec.longTaskGapMs != null && rec.longTaskGapMs >= 50) return 'browser main-thread long task before frame';
    if (rec.frameGapMs > Math.max(34, budget * 1.6)) return 'GPU / compositor / scheduling (undetermined)';
    return 'within budget';
  };
  const attachGpu = (checkIdleDisjoint = false) => {
    if (!gpuTimer) return;
    syncGpuContext(syncGpuRenderer());
    if (!gpuTimer) return;
    if (gpuSceneSample && (game.R !== gpuSceneOwner || game.match !== gpuSceneSample.match ||
        getWorld().level !== gpuSceneSample.level || (game.R?.dynScale ?? 1) !== gpuSceneSample.scale)) clearGpuSceneSample();
    const settled = gpuTimer.poll(checkIdleDisjoint && Boolean(gpuSceneSample));
    if (gpuTimer.status !== 'sampling') clearGpuSceneSample();
    for (const result of settled) {
      gpuBrowser.settled(result);
      if(result.tag?.startsWith('detail.'))continue; // never feed a one-draw query to dynres or a whole-frame HUD
      // Query IDs count top-level frames; a nested _frame may advance the trace ID.
      const recordId = result.meta.id;
      const rec = current.find(f=>f.id===recordId) || hitches.find(f=>f.id===recordId);
      const captured = capture?.rowById?.get(recordId);
      const isPaint = result.tag === 'paint';
      const field = isPaint ? 'gpuPaintMs' : 'gpuMs';
      const detail = Boolean(result.tag && !isPaint);
      const ms = round(result.ms);
      if (captured) {
        if (detail) captured.gpuPasses = { [result.tag]: ms };
        else captured[isPaint ? 'gpuPaintCommandsMs' : 'gpuCommandsMs'] = ms;
      }
      if (rec) {
        if (detail) rec.gpuPasses = { [result.tag]: ms };
        else rec[field] = ms;
        rec.cause = classify(rec);
      }
      const m = result.meta;
      if (!result.tag && m.epoch === gpuModeEpoch && result.ms > 0) {
        const owner = game.R, match = game.match, level = getWorld().level;
        if (owner && m.ownerPin === gpuScenePin(owner) && m.matchPin === gpuScenePin(match) &&
            m.levelPin === gpuScenePin(level) && m.scale === (owner.dynScale ?? 1)) {
          clearGpuSceneSample();
          gpuSceneOwner = owner;
          gpuSceneSample = { ms: result.ms, sampledAtMs: m.sampledAtMs, scale: m.scale, match, level };
          owner._iwGpuSceneSample = gpuSceneSample;
        }
      }
    }
  };
  const frameReport = (stamp, ms, data = {}) => {
    if (disposed) return;
    // Register the current frame before polling completed GPU samples.
    // A fast query can already be available in this very first record call.
    if (!last) return;
    const rec = last;
    last = null;
    rec.stamp = stamp; rec.workMs = round(ms); rec.targetHz = data.frameRateHz || 60;
    rec.rafGapMs = Number.isFinite(data.rafGapSeconds) && data.rafGapSeconds > 0 ? round(data.rafGapSeconds * 1000) : null;
    const previous = current.at(-1);
    rec.previousFrameEnd = previous ? previous.stamp + previous.workMs : null;
    rec.frameGapMs = previousStamp ? round(stamp - previousStamp) : null;
    const rebindMs = rec.rebindMs ?? 0;
    const preFrameMs = rec.preFrameMs ?? 0;
    const durationDelta = round(((rec.wrapperWorkMs ?? ms) + rebindMs) - ms);
    const startOffset = round((rec.frameEntryAt ?? rec.start) - stamp);
    const timingTolerance = Math.max(2, Math.abs(ms) * 0.05);
    rec.workTiming = {
      wrapperMeasuredMs: rec.wrapperWorkMs ?? null,
      frameOwnerReportedMs: round(ms),
      durationDeltaMs: durationDelta,
      wrapperStartOffsetMs: startOffset,
      ...(rebindMs > 0 ? { rebindMs } : {}),
      ...(preFrameMs > 0 ? { preFrameMs } : {}),
      nestedFrameCalls: rec.nestedFrameCalls || 0,
      consistent: Number.isFinite(durationDelta) && Number.isFinite(startOffset) &&
        Math.abs(durationDelta) <= timingTolerance && Math.abs(startOffset) <= 2,
    };
    previousStamp = stamp;
    rec.scale = round(data.scale ?? game.R?.dynScale ?? 1);
    rec.mode = data.phase || 'unknown';
    rec.longTaskMs = longTaskSupported ? 0 : null;
    rec.longTaskGapMs = longTaskSupported && rec.previousFrameEnd != null ? 0 : null;
    if (longTaskSupported) for (const task of recentTasks) applyLongTask(rec, task);
    rec.cause = classify(rec);
    current.push(rec);
    if (current.length > maxFrames) current.shift();
    if (isHitchFrame(rec)) {
      hitches.push(rec);
      if (hitches.length > maxFrames) hitches.shift();
    }
    attachGpu();
    if (capture?.status === 'recording') {
      const elapsed = Math.max(0, now() - capture.startedAt);
      capture.elapsedMs = round(elapsed);
      // Half-open capture window: the frame completing at/after the deadline
      // ends the capture and is not attributed to the preceding 30 seconds.
      if (elapsed >= capture.durationMs) finishCapture('duration-limit');
      else {
        capture.observedFrames++;
        const row = {elapsedMs:capture.elapsedMs,
          stageId:getWorld().level?.manifest?.id ?? getWorld().level?.layout?.id ?? null,
          ...serialize(rec)};
        // Reserve at least 4 KiB for metadata and 64 UTF-8 bytes per frame
        // for pending GPU numbers or a single pass-rotated tag replacing null; never exceed byteLimit.
        const size = utf8Bytes(JSON.stringify(row)) + (capture.rows.length ? 1 : 0) + 64;
        if (capture.rowBytes + size > capture.byteLimit - 4096) finishCapture('byte-limit');
        else {
          capture.rows.push(row);
          capture.rowById.set(rec.id,row);
          capture.rowBytes += size;
          if (capture.rows.length >= capture.frameLimit) finishCapture('frame-limit');
        }
      }
    }
  };
  // No scope rows/strings are created until the exact caller asks for
  // these diagnostics. Maintain order and alias/parent rules for both paths.
  const parentScopes = new Set(['simulation','render','paint','projectiles']);
  const topNativeScopes = (rec, limit) => {
    if (!rec?.sourceBVH) return [];
    const top = [];
    for (const name in rec.cpu) {
      if (parentScopes.has(name) || rec.scopeAliases?.[name]) continue;
      const ms = rec.cpu[name];
      let i = top.length;
      while (i > 0 && ms > top[i - 1].ms) i--;
      if (i >= limit) continue;
      const entry = {name, ms};
      if (i === top.length) top.push(entry);
      else {
        for (let k = Math.min(top.length, limit - 1); k > i; k--) top[k] = top[k - 1];
        top[i] = entry;
      }
    }
    for (const row of top) row.ms = round(row.ms);
    return top;
  };
  const serialize = (rec) => ({
    id:rec.id, mode:rec.mode, screen:rec.screen ?? null, stage:rec.stage ?? null, gapMs:round(rec.frameGapMs),
    workMs:round(rec.workMs), startMs:round(rec.stamp), rafGapMs:rec.rafGapMs, targetHz:rec.targetHz, scale:rec.scale,
    gpuCommandsMs:rec.gpuMs, gpuPaintCommandsMs:rec.gpuPaintMs,
    ...(rec.gpuPasses ? { gpuPasses: { ...rec.gpuPasses } } : {}),
    shadowUpdated:rec.shadowUpdated, longTaskMs:rec.longTaskMs != null ? round(rec.longTaskMs) : null,
    longTaskGapMs:rec.longTaskGapMs != null ? round(rec.longTaskGapMs) : null,
    stages:Object.fromEntries(Object.entries(rec.cpu).map(([k,v])=>[k,round(v)])),
    sourceBVH: rec.sourceBVH || null,
    sourceCallers: Object.fromEntries(Object.entries(rec.sourceCallers || {}).map(([method, callers]) => [
      method, Object.entries(callers).sort((a,b)=>b[1].samples-a[1].samples).slice(0,12)
        .map(([caller,value])=>({caller,samples:value.samples,sampleStride:SOURCE_CALLER_SAMPLE_STRIDE,lastQuerySize:value.lastQuerySize}))
    ])),
    sourceCallerChains: Object.fromEntries(Object.entries(rec.sourceCallerChains || {}).map(([method, chains]) => [
      method, Object.entries(chains).sort((a,b)=>b[1].samples-a[1].samples).slice(0,12)
        .map(([chain,value])=>({chain,samples:value.samples,sampleStride:SOURCE_CALLER_SAMPLE_STRIDE}))
    ])),
    workTiming: rec.workTiming || null,
    sourceBVHCounterCoverage: rec.sourceBVH ? 'ray and sphere-sweep only; box/capsule work is in methodCalls' : null,
    methodCalls: { ...rec.calls },
    scopeAliases: rec.scopeAliases || null,
    fixedClock: rec.fixedClock || null,
    // Exclude inclusive parent groups so the user can see which native
    // method family dominates without mistaking nested totals for a sum.
    topNativeScopes: topNativeScopes(rec, 5),
    gl:rec.gl || undefined, mem:rec.mem || undefined,
    events:rec.events, cause:rec.cause,
  });
  const meshLabel = (obj) => {
    const parts = [];
    let cur = obj;
    for (let d = 0; cur && d < 4; d++, cur = cur.parent) {
      if (cur.isScene) break;
      if (cur.name) parts.push(cur.name);
    }
    if (parts.length) return parts.reverse().join('/');
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const matName = mat?.name || mat?.type || 'mat';
    const geoName = obj.geometry?.name || obj.geometry?.type || 'geo';
    return geoName + ':' + matName;
  };
  const inspectScene = () => {
    const G = getWorld();
    const activeScene = (game.showcase?.mode && game.showcase?.scene)
      ? [game.R?.scene || G.scene, game.showcase.scene].filter(Boolean)
      : [game.R?.scene || G.scene].filter(Boolean);
    if (!activeScene.length) return undefined;
    const actorRootMap = new Map();
    for (const a of (G.match?.actors || [])) {
      if (a?.character?.root) actorRootMap.set(a.character.root, a.character);
    }
    const lodSuffixOf = (name) => {
      if (!name) return null;
      if (name.endsWith(':hero')) return 'hero';
      if (name.endsWith(':game')) return 'game';
      if (name.endsWith(':far')) return 'far';
      return null;
    };
    const classifyRoot = (obj) => {
      for (let cur = obj; cur; cur = cur.parent) {
        if (actorRootMap.has(cur)) return { grp: 'characters', actorChar: actorRootMap.get(cur) };
        if (cur === G.fx?.root) return { grp: 'fx', actorChar: null };
        if (cur === G.env?.group || cur === G.env?.sky || cur === G.env?.sea) return { grp: 'env', actorChar: null };
        if (cur === G.level?.group) return { grp: 'level', actorChar: null };
        if (cur === game.showcase?.scene) return { grp: 'showcase', actorChar: null };
        if (cur.name && /^(FX_|fx)/i.test(cur.name)) return { grp: 'fx', actorChar: null };
        if (cur.name && /prop|decor|dock|scenery|sea|sky|boat|buoy/i.test(cur.name)) return { grp: 'env_props', actorChar: null };
      }
      if (obj.isSkinnedMesh) return { grp: 'characters', actorChar: null };
      return { grp: 'other', actorChar: null };
    };
    let visibleMeshes = 0, visibleTris = 0, shadowCasterCandidates = 0, shadowCandidateTris = 0, skinnedMeshes = 0, skinnedTris = 0;
    let noCullMeshes = 0, noCullTris = 0, physicalClearcoatMeshes = 0, physicalClearcoatTris = 0;
    const shadowDynamic = { n: 0, tris: 0 };
    const shadowStatic = { n: 0, tris: 0 };
    const scDynamic = game.R?.shadowCache?.dynamic || G.shadowCache?.dynamic;
    const byGroup = Object.create(null);
    const byMat = Object.create(null);
    const chars = Object.create(null);
    const charsSkinned = Object.create(null);
    const charsUntagged = { n: 0, tris: 0 };
    const items = [];
    const seen = new Set();
    for (const root of activeScene) {
      const stack = [root];
      while (stack.length) {
        const obj = stack.pop();
        if (!obj || obj.visible === false || seen.has(obj)) continue;
        seen.add(obj);
        if (obj.children?.length) {
          for (let i = obj.children.length - 1; i >= 0; i--) stack.push(obj.children[i]);
        }
        if (!(obj.isMesh || obj.isInstancedMesh) || !obj.geometry) continue;
        const g = obj.geometry;
        const rawCount = g.index ? g.index.count : (g.attributes?.position?.count || 0);
        const drStart = Math.max(0, g.drawRange?.start || 0);
        const drCount = g.drawRange?.count;
        const drEnd = Number.isFinite(drCount) ? Math.min(rawCount, drStart + Math.max(0, drCount)) : rawCount;
        const baseTris = Math.floor(Math.max(0, drEnd - drStart) / 3);
        const inst = obj.isInstancedMesh
          ? Math.max(0, obj.count | 0)
          : (g.isInstancedBufferGeometry ? Math.max(0, Number.isFinite(g.instanceCount) ? g.instanceCount : 0) : 1);
        const tris = baseTris * inst;
        if (tris <= 0) continue;
        visibleMeshes++;
        visibleTris += tris;
        const { grp, actorChar } = classifyRoot(obj);
        if (obj.castShadow) {
          shadowCasterCandidates++; shadowCandidateTris += tris;
          const isDynShadow = !!(obj.isSkinnedMesh || obj.customDepthMaterial || obj.morphTargetInfluences || grp === 'characters' || scDynamic?.has?.(obj));
          const sBucket = isDynShadow ? shadowDynamic : shadowStatic;
          sBucket.n++; sBucket.tris += tris;
        }
        if (obj.isSkinnedMesh) { skinnedMeshes++; skinnedTris += tris; }
        if (obj.frustumCulled === false) { noCullMeshes++; noCullTris += tris; }
        byGroup[grp] = (byGroup[grp] || 0) + tris;
        const hasClearcoat = m => !!(m && (m.isMeshPhysicalMaterial || m.type === 'MeshPhysicalMaterial') && m.clearcoat > 0);
        let itemMatLabel;
        if (Array.isArray(obj.material) && Array.isArray(g.groups) && g.groups.length) {
          const seenMats = new Set();
          let countedClearcoat = false;
          for (const grpDef of g.groups) {
            const gStart = Math.max(drStart, grpDef.start || 0);
            const gEnd = Math.min(drEnd, (grpDef.start || 0) + Math.max(0, grpDef.count || 0));
            const gTris = Math.floor(Math.max(0, gEnd - gStart) / 3) * inst;
            if (gTris <= 0) continue;
            const m = obj.material[grpDef.materialIndex] ?? obj.material[0];
            const mk = m?.name || m?.type || 'unknown';
            const bm = byMat[mk] || (byMat[mk] = { n: 0, tris: 0 });
            if (!seenMats.has(mk)) { bm.n++; seenMats.add(mk); }
            bm.tris += gTris;
            if (hasClearcoat(m)) {
              if (!countedClearcoat) { physicalClearcoatMeshes++; countedClearcoat = true; }
              physicalClearcoatTris += gTris;
            }
          }
          if (seenMats.size === 0) {
            const m = obj.material[0];
            const mk = m?.name || m?.type || 'unknown';
            const bm = byMat[mk] || (byMat[mk] = { n: 0, tris: 0 });
            bm.n++; bm.tris += tris;
            if (hasClearcoat(m)) { physicalClearcoatMeshes++; physicalClearcoatTris += tris; }
            itemMatLabel = m?.name || m?.type || undefined;
          } else {
            itemMatLabel = seenMats.size === 1 ? [...seenMats][0] : [...seenMats].join('+');
          }
        } else {
          const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
          const matKey = mat?.name || mat?.type || 'unknown';
          const bm = byMat[matKey] || (byMat[matKey] = { n: 0, tris: 0 });
          bm.n++; bm.tris += tris;
          if (hasClearcoat(mat)) { physicalClearcoatMeshes++; physicalClearcoatTris += tris; }
          itemMatLabel = mat?.name || mat?.type || undefined;
        }
        if (grp === 'characters') {
          let explicitTier = null;
          for (let cur = obj, d = 0; cur && d < 6; d++, cur = cur.parent) {
            explicitTier = lodSuffixOf(cur.name);
            if (explicitTier || cur === actorChar?.root || cur.isScene) break;
          }
          let tier = explicitTier;
          if (!tier) {
            charsUntagged.n++;
            charsUntagged.tris += tris;
            const actorTier = actorChar?.lodTier;
            tier = (actorTier === 'hero' || actorTier === 'game' || actorTier === 'far') ? actorTier : 'other';
          }
          const ch = chars[tier] || (chars[tier] = { n: 0, tris: 0 });
          ch.n++; ch.tris += tris;
          if (obj.isSkinnedMesh) {
            const sk = charsSkinned[tier] || (charsSkinned[tier] = { n: 0, tris: 0 });
            sk.n++; sk.tris += tris;
          }
        }
        items.push({
          name: meshLabel(obj),
          grp,
          tris,
          ...(inst > 1 ? { inst, baseTris } : {}),
          ...(obj.castShadow ? { shadow: true } : {}),
          ...(obj.isSkinnedMesh ? { skin: true } : {}),
          ...(obj.frustumCulled === false ? { noCull: true } : {}),
          mat: itemMatLabel,
        });
      }
    }
    items.sort((a, b) => b.tris - a.tris);
    const r = game.R?.renderer;
    const comp = game.R?.composer;
    const passes = Array.isArray(comp?.passes)
      ? comp.passes.map(p => ({ name: passNameOf(p), on: p?.enabled !== false }))
      : undefined;
    const sc = game.shadowCache;
    const pm = G.paint?._iwPaintRegionalMips;
    const pd = G.paint?._iwPaintDryRegions;
    const pipeline = {
      ...(passes ? { passes } : {}),
      shadow: r?.shadowMap ? {
        on: !!r.shadowMap.enabled,
        auto: !!r.shadowMap.autoUpdate,
        size: G.env?.sun?.shadow?.mapSize?.x || undefined,
        ...(sc ? {
          cache: {
            on: !!sc.enabled,
            dirty: !!sc.dirty,
            rebuilds: sc.stats?.rebuilds || 0,
            static: sc.stats?.lastStatic || 0,
            skipped: sc.stats?.skippedActors || 0,
          },
        } : {}),
      } : undefined,
      rt: comp ? {
        packed: !!(game.R?._composerUsesPackedTarget ?? game.R?._composerPacked),
        samples: comp.renderTarget2?.samples ?? 0,
        srgb8: !!game.R?._composerPostTargetSrgb8,
        rt1Type: comp.renderTarget1?.texture?.type ?? null,
        rt2Type: comp.renderTarget2?.texture?.type ?? null,
        rt1Depth: !!comp.renderTarget1?.depthBuffer,
      } : undefined,
      ...(r?.domElement ? {
        res: {
          w: r.domElement.width || 0,
          h: r.domElement.height || 0,
          pr: typeof r.getPixelRatio === 'function' ? round(r.getPixelRatio()) : undefined,
          dynScale: round(game.R?.dynScale ?? 1),
          rtW: comp?.renderTarget1?.width || 0,
          rtH: comp?.renderTarget1?.height || 0,
        },
      } : {}),
      ...(G.env ? {
        refl: {
          marina: !!G.env._marina,
          on: !!(G.env.U?.uReflOn?.value > 0.5),
          w: G.env._reflRT?.width || 0,
          h: G.env._reflRT?.height || 0,
        },
      } : {}),
      ...(game.levelMesh?.material || G.levelMesh?.material ? (() => {
        const lm = game.levelMesh?.material || G.levelMesh?.material;
        return {
          level: {
            a2c: !!lm.alphaToCoverage,
            clearcoat: round(lm.clearcoat ?? 0),
            env: !!G.scene?.environment,
          },
        };
      })() : {}),
      ...(G.paint ? {
        paintMips: pm
          ? { on: true, partial: pm.partial || 0, full: pm.full || 0, dirty: pm.dirtyCount || 0, size: pm.size || 0 }
          : { on: false, rebuilds: G.paint._mipRebuildCount || 0 },
        paintDry: pd
          ? {
            on: true,
            sparse: pd.counters?.sparsePasses || 0,
            full: pd.counters?.fullPasses || 0,
            live: pd.tracker?.live || 0,
            rects: pd.tracker?.count || 0,
            coveredPct: pd.counters?.baselinePixels ? round((pd.counters.coveredPixels / pd.counters.baselinePixels) * 100) : 0,
          }
          : { on: false },
        paintInfo: {
          size: G.paint.size || 0,
          usedH: G.paint.usedHeight || 0,
          growing: G.paint.growing?.length || 0,
        },
      } : {}),
    };
    const shadowMapEnabled = !!r?.shadowMap?.enabled;
    return {
      visibleMeshes, visibleTris,
      sceneGraphVisibleTris: visibleTris,
      submittedGlTris: r?.info?.render?.triangles ?? null,
      submittedGlCalls: r?.info?.render?.calls ?? null,
      shadowMapEnabled,
      shadowCasters: shadowMapEnabled ? shadowCasterCandidates : 0,
      shadowTris: shadowMapEnabled ? shadowCandidateTris : 0,
      shadowCasterCandidates, shadowCandidateTris,
      ...(shadowMapEnabled && shadowCasterCandidates > 0 ? { shadowDynamic, shadowStatic } : {}),
      skinnedMeshes, skinnedTris,
      ...(noCullMeshes > 0 ? { noCull: { n: noCullMeshes, tris: noCullTris } } : {}),
      ...(physicalClearcoatMeshes > 0 ? { physicalClearcoat: { n: physicalClearcoatMeshes, tris: physicalClearcoatTris } } : {}),
      byGroup: Object.fromEntries(Object.entries(byGroup).sort((a, b) => b[1] - a[1])),
      byMat: Object.fromEntries(Object.entries(byMat).sort((a, b) => b[1].tris - a[1].tris)),
      ...(Object.keys(chars).length ? { chars } : {}),
      ...(Object.keys(charsSkinned).length ? { charsSkinned } : {}),
      ...(charsUntagged.n > 0 ? { charsUntagged } : {}),
      topTris: items.slice(0, 12),
      pipeline,
    };
  };
  const gpuStatus = () => gpuTimer?.status || (gpuContextLost ? 'context-lost' : 'unavailable');
  const gpuPaintStatus = () => activeGpuMode === 'whole-frame' ? 'not-selected' : gpuStatus();
  const result = {
    // Access the exact latest recorded frame without scanning or sorting the
    // rolling history on every sample. Used by the on-device A/B comparator.
    lastFrameMetrics() { return current.length ? current[current.length - 1] : null; },
    pollGpu() { attachGpu(true); },
    setGpuMode(mode) {
      if (mode !== 'whole-frame' && mode !== 'pass-rotate') return false;
      if (activeGpuMode !== mode) {
        gpuModeEpoch++;
        clearGpuSceneSample();
      }
      activeGpuMode = mode;
      gpuPassRotateIndex = 0;
      return true;
    },
    get gpuMode() { return activeGpuMode; },
    startCapture({ durationMs = 30000, frameLimit = 4000, byteLimit = 4 * 1024 * 1024 } = {}) {
      if (disposed) throw new Error('tracer has been disposed');
      if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 30000)
        throw new RangeError('capture duration must be within 30 seconds');
      if (!Number.isInteger(frameLimit) || frameLimit < 1 || frameLimit > 4000)
        throw new RangeError('capture frame limit must be within 4000');
      if (!Number.isInteger(byteLimit) || byteLimit < 8192 || byteLimit > 4 * 1024 * 1024)
        throw new RangeError('capture byte limit must be 8192..4194304');
      capture = { startedAt: now(), durationMs, frameLimit, byteLimit,
        elapsedMs: 0, status: 'recording', reason: null, observedFrames: 0,
        rows: [], rowById:new Map(), rowBytes: 0 };
    },
    stopCapture() { finishCapture('manual'); },
    captureReport() { attachGpu(true); return captureJSON(); },
    // record() already polls GPU completions. This once-per-second HUD reads
    // only the fields it consumes, without a scene walk, full row
    // serialization, percentile sorts, or an extra WebGL query status poll.
    hudSummary() {
      const rec = current.at(-1);
      let latestGPUCommandsMs = null, latestGPUPaintMs = null, lastHitchCause = null;
      for (let i=current.length-1, end=Math.max(0,current.length-240); i>=end; i--) {
        const frame = current[i];
        if (latestGPUCommandsMs == null) latestGPUCommandsMs = frame.gpuMs;
        if (latestGPUPaintMs == null) latestGPUPaintMs = frame.gpuPaintMs;
        if (lastHitchCause == null && isHitchFrame(frame)) lastHitchCause = frame.cause;
        if (latestGPUCommandsMs != null && latestGPUPaintMs != null && lastHitchCause != null) break;
      }
      return {
        gpu:gpuStatus(),
        gpuPaint:gpuPaintStatus(),
        latestGPUCommandsMs, latestGPUPaintMs, lastHitchCause,
        longTaskObserver:longTaskSupported ? 'available' : 'unsupported',
        longTaskCount:longTaskSupported ? longTasks : null,
        latest:rec ? { gl:rec.gl, screen:rec.screen, sourceBVH:rec.sourceBVH,
          methodCalls:rec.calls, fixedClock:rec.fixedClock, topNativeScopes:topNativeScopes(rec,3) } : null,
      };
    },
    snapshot() {
      // Completed, nonblocking GPU queries are available to reporting even if
      // no new RAF arrived after the final capture frame.
      attachGpu(true);
      const sample=current.slice(-240);
      const percentOf=(values,p)=>{
        const v=values.filter(Number.isFinite).sort((a,b)=>a-b);
        return v.length?round(v[Math.min(v.length-1,Math.ceil(v.length*p)-1)]):null;
      };
      const percent=(key,p)=>percentOf(sample.map(x=>x[key]),p);
      const windowHitches = sample.filter(isHitchFrame);
      const windowEventFrames = sample.filter(r => r.events?.length > 0 && !isHitchFrame(r));
      const topHitches = [...windowHitches]
        .sort((a, b) => Math.max(b.workMs || 0, b.frameGapMs || 0) - Math.max(a.workMs || 0, a.frameGapMs || 0))
        .slice(0, 12)
        .sort((a, b) => a.id - b.id);
      const emptyGpuStats = (status = gpuContextLost ? 'context-lost' : 'unavailable') => ({ status, ...gpuCounters() });
      const paintStats = activeGpuMode === 'whole-frame'
        ? emptyGpuStats(gpuPaintStatus())
        : (gpuTimer?.stats('paint') || emptyGpuStats());
      const gpuSample = sample.filter(f => f.gpuModeEpoch === gpuModeEpoch);
      const gpuSceneVals = gpuSample.map(x => x.gpuMs).filter(Number.isFinite);
      return {
        gpu:gpuStatus(),
        gpuPaint:gpuPaintStatus(),
        gpuMode: activeGpuMode,
        gpuStats: {
          mode: activeGpuMode,
          shared: gpuTimer?.stats() || emptyGpuStats(),
          scene: gpuTimer?.stats('scene') || emptyGpuStats(),
          paint: paintStats,
        },
        gpuSamples:gpuSceneVals.length,
        gpuPaintSamples:activeGpuMode === 'whole-frame' ? 0 : gpuSample.filter(f=>f.gpuPaintMs!==null).length,
        gpuSampleEvery:gpuEvery,
        latestGPUPaintMs:activeGpuMode === 'whole-frame' ? null : ([...gpuSample].reverse().find(f=>f.gpuPaintMs!==null)?.gpuPaintMs??null),
        gpuP50Ms:percentOf(gpuSceneVals,.5),
        gpuP95Ms:percentOf(gpuSceneVals,.95),
        gpuMaxMs:gpuSceneVals.length ? Math.max(...gpuSceneVals) : null,
        latestGPUCommandsMs: [...gpuSample].reverse().find(f=>f.gpuMs!==null)?.gpuMs??null,
        gpuPasses: activeGpuMode === 'whole-frame' ? undefined : (() => {
          const buckets = Object.create(null);
          for (const f of gpuSample) {
            if (f.gpuPasses) {
              for (const [k, v] of Object.entries(f.gpuPasses)) {
                if (Number.isFinite(v)) (buckets[k] || (buckets[k] = [])).push(v);
              }
            }
            if (Number.isFinite(f.gpuPaintMs)) (buckets.paint || (buckets.paint = [])).push(f.gpuPaintMs);
          }
          const out = Object.create(null);
          for (const [k, arr] of Object.entries(buckets)) {
            arr.sort((a, b) => a - b);
            const sum = arr.reduce((a, b) => a + b, 0);
            out[k] = {
              n: arr.length,
              mean: round(sum / arr.length),
              p50: round(arr[Math.min(arr.length - 1, Math.ceil(arr.length * 0.5) - 1)]),
              p95: round(arr[Math.min(arr.length - 1, Math.ceil(arr.length * 0.95) - 1)]),
              max: round(arr[arr.length - 1]),
            };
          }
          return Object.keys(out).length ? out : undefined;
        })(),
        longTaskObserver:longTaskSupported?'available':'unsupported',
        longTaskCount:longTaskSupported?longTasks:null,
        capturedFrames:sample.length,
        hitchCount:windowHitches.length,
        hitchWindowFrames:sample.length,
        eventFrameCount:windowEventFrames.length,
        phases: phases.snapshot(),
        gpuBrowserEvidence:gpuBrowser.snapshot(),
        matchWorker: game.matchWorkerStats ? (() => {
          const s = game.matchWorkerStats, state=workerStates.has(s.state) ? s.state : 'unknown';
          const presented=workerCount(s.presented);
          return {
            note:'present runs between frames and is not part of frame work',
            state,
            ...(s.closeReason === 'webgl-context-lost' ? {closeReason: s.closeReason} : {}),
            ...(workerCount(s.parkedPausedTicks) !== undefined ? {parkedPausedTicks: s.parkedPausedTicks} : {}),
            ...((state === 'fallback' || state === 'error') ? { failure: {
              stage: failureStages.has(s.failureStage) ? s.failureStage : 'unknown',
              reason: failureReasons.has(s.failureReason) ? s.failureReason : 'unknown',
              ...(failureTypes.has(s.failureType) ? {type: s.failureType} : {}),
            } } : {}),
            ...(turfPackStates.has(s.nativeTurfPack) ? {nativeTurfPack: s.nativeTurfPack} : {}),
            ...(workerCount(s.worldModelRowDrops) !== undefined ? {worldModelRowDrops: s.worldModelRowDrops} : {}),
            maxAckMs: round(s.maxAckMs), maxPending: workerCount(s.maxPending),
            droppedSeconds: round(s.droppedSeconds), viewDelaySteps: round(s.viewDelaySteps),
            viewDelayStepsKind: 'interpolation-target-not-observed-pose-age',
            presented, presentMeanMs: presented ? round(s.presentMs / presented) : 0,
            presentMaxMs: round(s.maxPresentMs),
          };
        })() : {state:'not-recorded'},
        simulationDebt: debtSlices.length ? {
          note:'frame slices already count toward frame work; timer slices are separate; compare monotonic startMs',
          recent: debtSlices.map(row => ({ ...row })),
        } : undefined,
        pacing: sample.length ? (() => {
          const gmw = [];
          for (let i = 1; i < sample.length; i++) {
            const gap = sample[i].frameGapMs, prevWork = sample[i - 1].workMs;
            if (Number.isFinite(gap) && Number.isFinite(prevWork)) gmw.push(gap - prevWork);
          }
          const tks = sample.map(x => x.fixedClock?.ticks).filter(Number.isFinite);
          return {
            gapP50: percent('frameGapMs', .5), gapP95: percent('frameGapMs', .95), gapP99: percent('frameGapMs', .99),
            workP50: percent('workMs', .5), workP95: percent('workMs', .95), workP99: percent('workMs', .99),
            ...(gmw.length ? {
              gapMinusWorkP50: percentOf(gmw, .5),
              gapMinusWorkP95: percentOf(gmw, .95),
              gapMinusWorkMax: round(Math.max(...gmw)),
            } : {}),
            ...(tks.length ? {
              ticksP50: percentOf(tks, .5),
              ticksP95: percentOf(tks, .95),
              ticksMax: Math.max(...tks),
            } : {}),
            // Render-first (render-first-adapter.mjs): whether a presentation is
            // pending now, any forced mode, and the measured automatic policy.
            ...(typeof game.renderFirstMode === 'function' ? (() => {
              const a = game._iwRenderFirstAuto;
              return { renderFirst: {
                split: !!game._iwPendingPresent,
                forced: typeof game.renderFirst === 'boolean' ? game.renderFirst : (game._iwRenderFirstQuery ?? null),
                auto: a ? { on: a.on, kept: a.kept, rejected: a.rejected,
                  baseMs: a.base ? round(a.base * 1000) : null, coolS: a.cool > 0 ? round(a.cool) : 0 } : null,
              } };
            })() : {}),
            // Early GPU submission (early-flush-adapter.mjs): on/off and flush count.
            ...(game._iwEarlyFlushQuery !== undefined || typeof game.earlyFlush === 'boolean' ? { earlyFlush: {
              on: typeof game.earlyFlush === 'boolean' ? game.earlyFlush : !!game._iwEarlyFlushQuery,
              flushes: game._iwEarlyFlushes || 0,
            } } : {}),
          };
        })() : undefined,
        glPeak: (glPeak.geo || glPeak.tex || glPeak.calls || glPeak.tris) ? { ...glPeak } : undefined,
        glPeakInWindow: (() => {
          const wp = { geo: 0, tex: 0, calls: 0, tris: 0, progs: 0, w: 0, h: 0, pr: 0 };
          for (const f of sample) {
            const g = f.gl;
            if (!g) continue;
            if (g.geo > wp.geo) wp.geo = g.geo;
            if (g.tex > wp.tex) wp.tex = g.tex;
            if (g.calls > wp.calls) wp.calls = g.calls;
            if (g.tris > wp.tris) wp.tris = g.tris;
            if (g.progs != null && g.progs > wp.progs) wp.progs = g.progs;
            if (g.w) wp.w = g.w;
            if (g.h) wp.h = g.h;
            if (g.pr != null) wp.pr = g.pr;
          }
          return (wp.geo || wp.tex || wp.calls || wp.tris) ? wp : undefined;
        })(),
        scene: (() => { try { return inspectScene(); } catch { return undefined; } })(),
        timeline: timeline.length ? timeline.slice(-24) : undefined,
        recentHitches:topHitches.map(serialize),
        latest:sample.length?serialize(sample.at(-1)):null,
      };
    },
    report() {
      const s=this.snapshot();
      const summary = JSON.stringify({ schema:'inkwave-frame-trace-v1',
        source:'local debug capture, no upload',
        gpuCaveat:'sampled GPU commands only; paint is the first atlas submission, not the frame paint total; excludes presentation/swap delay',
        ...s },null,2);
      const full = captureJSON();
      return full ? summary.slice(0, -2) + ',\n  "capture": ' + full + '\n}' : summary;
    },
    reset() {
      phases.reset();
      current.length=0; hitches.length=0; recentTasks.length=0; pendingEvents.length=0; debtSlices.length=0;
      timeline.length=0; lastScreen=undefined; lastStage=undefined; rebindValid=false; rebindSig.length=nextRebindSig.length=0;
      glPeak={ geo: 0, tex: 0, calls: 0, tris: 0, progs: 0, w: 0, h: 0, pr: 0 };
      capture = null;
      clearGpuTimer();
      gpuBrowser.reset();
      syncGpuContext(syncGpuRenderer(), true);
      gpuPassRotateIndex=0;
      previousStamp=0;longTasks=0;last=null;abortPreFrame();
    },
    beginPreFrame, endPreFrame, abortPreFrame, recordDebtSlice,
    record:frameReport,
    dispose() {
      if (disposed) return;
      finishCapture('disposed');
      disposed=true;
      phases.dispose();
      gpuBrowser.dispose();
      if (game._iwDebugPhases === phases) delete game._iwDebugPhases;
      if (game._iwGameCpu === gameCpu) delete game._iwGameCpu;
      abortPreFrame();
      gameCpu.clear();
      restoreBinding({ owner: game, method: '_frame', wrapper: wrappedFrame,
        original: originalFrame, descriptor: originalFrameDescriptor });
      for(const item of stageState.values()) restoreBinding(item);
      if (installedTracers.get(game) === result) installedTracers.delete(game);
      stageState.clear();
      rebindValid = false; rebindSig.length=nextRebindSig.length=0;
      for (const cleanup of lifecycleCleanups) try { cleanup(); } catch {}
      lifecycleCleanups.length = 0;
      observer?.disconnect?.();
      clearGpuTimer();
      removeGpuListeners?.();
      removeGpuListeners = null;
      restoreAtlas?.();restoreAtlas=null;
    },
  };
  installedTracers.set(game, result);
  return result;
}
