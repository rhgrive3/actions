// Optional ?profileRange=1 attribution. Not imported by ordinary gameplay.
// No gl.finish/readPixels, no blocking GPU queries, no uploaded telemetry.
// GPU timing measures sampled WebGL scene/compositor commands, NOT display presentation.
export function createGpuRenderTimer(renderer, { every = 7, maxPending = 3 } = {}) {
  let gl = null, ext = null, enabled = false, active = null, count = 0, lastFrameId = null, sampleThisFrame = false;
  const pending = [];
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
  const discard = (item) => { try { gl.deleteQuery(item.query); } catch {} };
  return {
    get status() { return status; },
    get active() { return !!active; },
    shouldSample(id) {
      if (!enabled || active) return false;
      if (id !== lastFrameId) {
        lastFrameId = id;
        sampleThisFrame = (++count % every === 0);
      }
      return sampleThisFrame && pending.length < maxPending;
    },
    beginTagged(id, tag = null) {
      if (!enabled || active || !sampleThisFrame || pending.length >= maxPending) return false;
      let query = null;
      try {
        query = gl.createQuery();
        if (!query) return false;
        gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
        active = { id, tag, query };
        return true;
      } catch {
        if (query) discard({ query });
        status = 'error';
        enabled = false;
        return false;
      }
    },
    begin(id, tag = null) {
      if (!enabled || active) return false;
      if (id !== lastFrameId) {
        lastFrameId = id;
        sampleThisFrame = (++count % every === 0);
      }
      if (!sampleThisFrame || pending.length >= maxPending) return false;
      let query = null;
      try {
        query = gl.createQuery();
        if (!query) return false;
        gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
        active = { id, tag, query };
        return true;
      } catch {
        if (query) discard({ query });
        status = 'error';
        enabled = false;
        return false;
      }
    },
    end() {
      if (!active) return;
      const item = active;
      active = null;
      try {
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        pending.push(item);
      } catch {
        discard(item);
        enabled = false;
        status = 'error';
      }
    },
    poll() {
      if (!enabled || !pending.length) return [];
      const results = [];
      try {
        // GPU disjoint means timing values cannot be trusted.
        if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
          for (const p of pending) discard(p);
          pending.length = 0;
          status = 'disjoint';
          return results;
        }
        // Results are read ONLY after QUERY_RESULT_AVAILABLE. No wait on GPU.
        while (pending.length) {
          const p = pending[0];
          if (!gl.getQueryParameter(p.query, gl.QUERY_RESULT_AVAILABLE)) break;
          pending.shift();
          const nanos = gl.getQueryParameter(p.query, gl.QUERY_RESULT);
          discard(p);
          if (Number.isFinite(nanos) && nanos >= 0) {
            results.push(p.tag != null ? { id: p.id, tag: p.tag, ms: nanos / 1e6 } : { id: p.id, ms: nanos / 1e6 });
            status = 'sampling';
          }
        }
      } catch {
        for (const p of pending) discard(p);
        pending.length = 0;
        enabled = false;
        status = 'error';
      }
      return results;
    },
    dispose() {
      if (active) { try { gl?.endQuery(ext.TIME_ELAPSED_EXT); } catch {} discard(active); active = null; }
      for (const p of pending) discard(p);
      pending.length = 0;
      enabled = false;
    },
  };
}

const round = n => Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
const utf8Bytes = text => new TextEncoder().encode(text).byteLength;
const installedTracers = new WeakMap();
const PROFILER_ORIG = Symbol.for('inkwave.profilerWrappedOriginal');
// Compatibility labels refer to one measured call, not nested instrumentation.
const nativeScopeAliases = Object.freeze({
  'physics-ray': 'world-ray',
  'paint-splat': 'paint-stamp',
});

export function installHitchTracer(game, {
  env = globalThis, now = () => performance.now(), maxFrames = 360, gpuEvery = 7,
} = {}) {
  if (!game || typeof game._frame !== 'function') throw new TypeError('Game._frame required');
  if (!Number.isInteger(maxFrames) || maxFrames < 30 || maxFrames > 2000) throw new RangeError('invalid frame capacity');
  if (installedTracers.has(game)) return installedTracers.get(game);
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
  let gpuTimer = null, paintGpuTimer = null, gpuPassSampleToggle = 0; const pendingEvents = [];
  const timeline = [];
  let lastScreen = undefined, lastStage = undefined;
  let glPeak = { geo: 0, tex: 0, calls: 0, tris: 0, progs: 0, w: 0, h: 0, pr: 0 };
  let rebindSig = null;
  const lifecycleCleanups = [];
  const stageState = new Map();
  const SOURCE_CALLER_SAMPLE_STRIDE = 512;
  let nestedFrameCalls = 0;
  const readGlStats = () => {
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
    if (tris > glPeak.tris) glPeak.tris = tris;
    if (progs != null && progs > glPeak.progs) glPeak.progs = progs;
    if (w) glPeak.w = w;
    if (h) glPeak.h = h;
    if (pr != null) glPeak.pr = pr;
    return { calls, tris, geo, tex, ...(progs != null ? { progs } : {}), ...(w ? { w, h } : {}), ...(pr != null ? { pr } : {}) };
  };
  const readMemStats = () => {
    const out = {};
    const sc = game.showcase;
    if (sc?._pcache) out.pcache = sc._pcache.size;
    if (sc?._pflight) out.pflight = sc._pflight;
    const used = env?.performance?.memory?.usedJSHeapSize;
    if (Number.isFinite(used)) out.heapMB = round(used / 1048576);
    return Object.keys(out).length ? out : null;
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
    if (active) active.events.push(item);
    else pendingEvents.push(item);
    pushTimeline(event, data);
  };
  const canvasEl = game.R?.renderer?.domElement;
  if (canvasEl?.addEventListener) {
    const onLost = () => note('webglcontextlost', { inMatch: !!(getWorld().match && !getWorld().match.attract) });
    const onRestored = () => note('webglcontextrestored', {});
    canvasEl.addEventListener('webglcontextlost', onLost);
    canvasEl.addEventListener('webglcontextrestored', onRestored);
    lifecycleCleanups.push(() => { canvasEl.removeEventListener('webglcontextlost', onLost); canvasEl.removeEventListener('webglcontextrestored', onRestored); });
  }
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
    const G = getWorld(), actors = G.match?.actors || [];
    const sig = [game.match, G.level, Boolean(G.level?.native), G.paint, G.env, G.fx, G.projectiles, G.projectiles?.inkFlight, G.physics, G.nav, G.audio, game.rig, game.R, game.showcase, game.menus, actors.length, actors[0], actors[actors.length - 1]];
    if (rebindSig && rebindSig.length === sig.length && rebindSig.every((v, i) => v === sig[i])) {
      let intact = true;
      for (const prior of stageState.values()) if (prior.owner?.[prior.method] !== prior.wrapper) { intact = false; break; }
      if (intact) return;
    }
    rebindSig = sig;
    const owners = stageOwners();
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
    for (const [name, owner, method] of owners) {
      if (!owner || typeof owner[method] !== 'function' || stageState.has(name)) continue;
      const original = owner[method];
      const binding = { owner, method, original, enabled: true,
        descriptor: Object.getOwnPropertyDescriptor(owner, method) };
      const wrapper = function (...args) {
        if (!binding.enabled || disposed) return original.apply(this, args);
        const rec = active;
        if (!rec) return original.apply(this, args);
        const countOnly = name === 'source-capsule-distance' || name === 'block-query';
        // Stack capture is sampled 1/512 calls (plus the first call), and only
        // for the native ray/sweep methods while the user has opted in.
        const callIndex = (rec.calls[name] || 0) + 1;
        const sampledCaller = (name === 'source-ray' || name === 'source-sweep') &&
          (callIndex === 1 || callIndex % SOURCE_CALLER_SAMPLE_STRIDE === 0)
          ? callerFramesFromStack(new Error().stack) : null;
        const caller = sampledCaller?.[0] || null;
        const callerChain = sampledCaller?.length ? sampledCaller.join(' <- ') : null;
        const t = rec && !countOnly ? now() : 0;
        const paintGpuStage = typeof getWorld().paint?._drawQuads === 'function' ? 'paint-atlas-submit' : 'paint';
        if (rec && name === 'render') {
          const r = game.R?.renderer;
          rec.shadowUpdated = Boolean(rec.shadowUpdated) || Boolean(r?.shadowMap?.enabled && (r.shadowMap.autoUpdate || r.shadowMap.needsUpdate));
        }
        let gpuStarted = false, timer = null;
        const passCleanups = [];
        if (rec && (name === 'render' || name === paintGpuStage)) {
          if (name === 'render') {
            if (!gpuTimer) gpuTimer = createGpuRenderTimer(game.R?.renderer, { every: gpuEvery, maxPending: 24 });
            timer = gpuTimer;
          } else {
            if (!paintGpuTimer) paintGpuTimer = createGpuRenderTimer(game.R?.renderer, { every: gpuEvery, maxPending: 12 });
            timer = paintGpuTimer;
          }
          if (!(gpuTimer?.active || paintGpuTimer?.active)) {
            const comp = name === 'render' ? game.R?.composer : null;
            const passes = Array.isArray(comp?.passes) && comp.passes.length ? comp.passes : null;
            if (passes && (gpuPassSampleToggle & 1) === 1 && timer.shouldSample(rec.id)) {
              gpuPassSampleToggle++;
              const r = game.R?.renderer;
              const sm = r?.shadowMap;
              for (let pi = 0; pi < passes.length; pi++) {
                const pass = passes[pi];
                if (!pass || pass.enabled === false || typeof pass.render !== 'function') continue;
                const origPassRender = pass.render;
                const isMainRender = pass === game.R?.renderPass;
                const label = isMainRender ? 'scene' : passNameOf(pass);
                pass.render = function (...pArgs) {
                  let started = false;
                  let origSmRender = null;
                  if (isMainRender && sm && typeof sm.render === 'function') {
                    origSmRender = sm.render;
                    sm.render = function (...sArgs) {
                      const wasActive = started && timer.active;
                      if (wasActive) { timer.end(); started = false; }
                      const shStarted = timer.beginTagged(rec.id, 'shadow');
                      try { return origSmRender.apply(this, sArgs); }
                      finally {
                        if (shStarted) timer.end();
                        if (wasActive) started = timer.beginTagged(rec.id, 'scene');
                      }
                    };
                  }
                  started = timer.beginTagged(rec.id, label);
                  try { return origPassRender.apply(this, pArgs); }
                  finally {
                    if (origSmRender) sm.render = origSmRender;
                    if (started) timer.end();
                  }
                };
                passCleanups.push(() => { pass.render = origPassRender; });
              }
            } else {
              gpuStarted = timer.begin(rec.id);
              if (gpuStarted && passes) gpuPassSampleToggle++;
            }
          }
        }
        try {
          return original.apply(this, args);
        } finally {
          for (let ci = passCleanups.length - 1; ci >= 0; ci--) passCleanups[ci]();
          if (gpuStarted) timer.end();
          if (rec) {
            rec.calls[name] = (rec.calls[name] || 0) + 1;
            if (caller) {
              const bucket = rec.sourceCallers[name] || (rec.sourceCallers[name] = Object.create(null));
              const sample = bucket[caller] || (bucket[caller] = { samples: 0, lastQuerySize: null });
              sample.samples++;
              const size = args[2];
              sample.lastQuerySize = Number.isFinite(size) ? round(size) : null;
              const chains = rec.sourceCallerChains[name] || (rec.sourceCallerChains[name] = Object.create(null));
              const chain = chains[callerChain] || (chains[callerChain] = { samples: 0 });
              chain.samples++;
            }
            if (!countOnly) rec.cpu[name] = (rec.cpu[name] || 0) + Math.max(0, now() - t);
          }
        }
      };
      wrapper[PROFILER_ORIG] = original;
      owner[method] = wrapper;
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

  // PerformanceObserver entries can be delivered one or more frames late.
  try {
    const Observer = env?.PerformanceObserver;
    if (Observer && (!Observer.supportedEntryTypes ||
      Observer.supportedEntryTypes.includes('longtask'))) {
      observer = new Observer((list) => {
        for (const item of list.getEntries()) {
          longTasks++;
          recentTasks.push({ at: item.startTime, ms: item.duration });
          if (recentTasks.length > 60) recentTasks.shift();
          // Browser longtask observations are asynchronous; attach them to
          // already-recorded frames too, not only the next callback.
          for (const rec of current) {
            if (item.startTime < rec.start - 2 || item.startTime > rec.end + 2) continue;
            rec.longTaskMs = Math.max(rec.longTaskMs || 0, item.duration);
            rec.cause = classify(rec);
          }
        }
      });
      observer.observe({ entryTypes: ['longtask'] });
      longTaskSupported = true;
    }
  } catch { observer?.disconnect?.(); observer = null; }

  const wrappedFrame = function (...args) {
    if (disposed) return originalFrame.apply(this, args);
    rebind();
    const parentFrame = active;
    if (parentFrame) parentFrame.nestedFrameCalls = (parentFrame.nestedFrameCalls || 0) + 1;
    const priorActive = active;
    const rec = { id: ++nextId, start: now(), cpu: Object.create(null), calls: Object.create(null),
      sourceCallers: Object.create(null), sourceCallerChains: Object.create(null), nestedFrameCalls: 0,
      events: pendingEvents.splice(0), gpuMs: null, gpuPaintMs: null, shadowUpdated: null };
    // Read the existing ray/sphere-sweep counters in O(1), without graphics sync.
    // Box queries and capsule-distance work are separate opt-in method counters
    // installed above; the capsule wrapper counts calls without per-call timing.
    const sourceWorld = getWorld().level?.triangleWorld;
    const beforeTicks = game.s3Clock?.ticks || 0;
    const beforeQueued = game.s3Clock?.accumulator || 0;
    const beforeQueries = sourceWorld?.queryCount || 0;
    const beforeTriangles = sourceWorld?.triangleTests || 0;
    active = rec;
    try { return originalFrame.apply(this, args); }
    finally {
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
        for (const [alias, canonical] of Object.entries(rec.scopeAliases)) {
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
      rec.gl = readGlStats();
      rec.mem = readMemStats();
      rec.wrapperWorkMs = round(rec.end - rec.start);
      last = rec;
    }
  };
  game._frame = wrappedFrame;

  const classify = rec => {
    const budget = 1000 / Math.max(1, rec.targetHz || 60);
    const worst = Object.entries(rec.cpu).sort((a,b)=>b[1]-a[1])[0];
    if (rec.workMs > budget * 0.85) {
      return worst ? 'CPU / '+worst[0] : 'CPU / unclassified';
    }
    if (rec.gpuPaintMs !== null && rec.gpuPaintMs > budget * 0.85) return 'GPU paint atlas (sampled)';
    if (rec.gpuMs !== null && rec.gpuMs > budget * 0.85) return 'GPU scene/compositor (sampled)';
    if (rec.longTaskMs >= 50) return 'browser main-thread long task';
    if (rec.frameGapMs > Math.max(34, budget * 1.6)) return 'GPU / compositor / scheduling (undetermined)';
    return 'within budget';
  };
  const attachGpu = () => {
    for (const [timer, field] of [[gpuTimer,'gpuMs'],[paintGpuTimer,'gpuPaintMs']]) {
      for (const result of timer?.poll?.() || []) {
        const rec = current.find(f=>f.id===result.id) || hitches.find(f=>f.id===result.id);
        // A bounded capture retains its own serialized CPU snapshot, including
        // frames already evicted from the HUD ring. GPU timestamps arrive later.
        const captured = capture?.rowById?.get(result.id);
        if (captured) {
          const capField = field === 'gpuMs' ? 'gpuCommandsMs' : 'gpuPaintCommandsMs';
          captured[capField] = round((captured[capField] || 0) + result.ms);
        }
        if (rec) {
          if (field === 'gpuMs' && result.tag) {
            const gp = rec.gpuPasses || (rec.gpuPasses = Object.create(null));
            gp[result.tag] = round((gp[result.tag] || 0) + result.ms);
          } else {
            rec[field] = round((rec[field] || 0) + result.ms);
          }
          rec.cause = classify(rec);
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
    rec.frameGapMs = previousStamp ? round(stamp - previousStamp) : null;
    const durationDelta = round((rec.wrapperWorkMs ?? ms) - ms);
    const startOffset = round(rec.start - stamp);
    const timingTolerance = Math.max(2, Math.abs(ms) * 0.05);
    rec.workTiming = {
      wrapperMeasuredMs: rec.wrapperWorkMs ?? null,
      frameOwnerReportedMs: round(ms),
      durationDeltaMs: durationDelta,
      wrapperStartOffsetMs: startOffset,
      nestedFrameCalls: rec.nestedFrameCalls || 0,
      consistent: Number.isFinite(durationDelta) && Number.isFinite(startOffset) &&
        Math.abs(durationDelta) <= timingTolerance && Math.abs(startOffset) <= 2,
    };
    previousStamp = stamp;
    rec.scale = round(data.scale ?? game.R?.dynScale ?? 1);
    rec.mode = data.phase || 'unknown';
    rec.longTaskMs = 0;
    for (const task of recentTasks) {
      if (task.at >= rec.start - 2 && task.at <= rec.end + 2)
        rec.longTaskMs = Math.max(rec.longTaskMs, task.ms);
    }
    rec.cause = rec.workTiming?.consistent === false
      ? 'instrumentation timing mismatch' : classify(rec);
    current.push(rec);
    if (current.length > maxFrames) current.shift();
    const budget = 1000 / rec.targetHz;
    if ((rec.frameGapMs != null && rec.frameGapMs > Math.max(34,budget*1.6)) ||
        rec.workMs > Math.max(24,budget*1.3) || rec.events.length) {
      hitches.push(rec);
      if (hitches.length > 40) hitches.shift();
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
        // Reserve at least 4 KiB for metadata and 48 UTF-8 bytes per frame
        // for two pending GPU numbers replacing null; never exceed byteLimit.
        const size = utf8Bytes(JSON.stringify(row)) + (capture.rows.length ? 1 : 0) + 48;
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
  const serialize = (rec) => ({
    id:rec.id, mode:rec.mode, screen:rec.screen ?? null, stage:rec.stage ?? null, gapMs:round(rec.frameGapMs),
    workMs:round(rec.workMs), targetHz:rec.targetHz, scale:rec.scale,
    gpuCommandsMs:rec.gpuMs, gpuPaintCommandsMs:rec.gpuPaintMs, shadowUpdated:rec.shadowUpdated, longTaskMs:round(rec.longTaskMs),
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
    topNativeScopes: rec.sourceBVH
      ? Object.entries(rec.cpu).filter(([k])=>!['simulation','render','paint','projectiles'].includes(k) && !rec.scopeAliases?.[k])
          .sort((a,b)=>b[1]-a[1]).slice(0,5)
          .map(([name,ms])=>({name,ms:round(ms)}))
      : [],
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
    const actorRoots = new Set((G.match?.actors || []).map(a => a?.character?.root).filter(Boolean));
    const classifyRoot = (obj) => {
      for (let cur = obj; cur; cur = cur.parent) {
        if (actorRoots.has(cur)) return 'characters';
        if (cur === G.fx?.root) return 'fx';
        if (cur === G.env?.group || cur === G.env?.sky || cur === G.env?.sea) return 'env';
        if (cur === G.level?.group) return 'level';
        if (cur === game.showcase?.scene) return 'showcase';
        if (cur.name && /^(FX_|fx)/i.test(cur.name)) return 'fx';
        if (cur.name && /prop|decor|dock|scenery|sea|sky|boat|buoy/i.test(cur.name)) return 'env_props';
      }
      if (obj.isSkinnedMesh) return 'characters';
      return 'other';
    };
    let visibleMeshes = 0, visibleTris = 0, shadowCasters = 0, shadowTris = 0, skinnedMeshes = 0, skinnedTris = 0;
    const byGroup = Object.create(null);
    const byMat = Object.create(null);
    const chars = Object.create(null);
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
        if (obj.castShadow) { shadowCasters++; shadowTris += tris; }
        if (obj.isSkinnedMesh) { skinnedMeshes++; skinnedTris += tris; }
        const grp = classifyRoot(obj);
        byGroup[grp] = (byGroup[grp] || 0) + tris;
        const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        const matKey = mat?.name || mat?.type || 'unknown';
        const bm = byMat[matKey] || (byMat[matKey] = { n: 0, tris: 0 });
        bm.n++; bm.tris += tris;
        if (grp === 'characters') {
          const nm = obj.name || '';
          const tier = nm.endsWith(':hero') ? 'hero' : nm.endsWith(':game') ? 'game' : nm.endsWith(':far') ? 'far' : 'other';
          const ch = chars[tier] || (chars[tier] = { n: 0, tris: 0 });
          ch.n++; ch.tris += tris;
        }
        items.push({
          name: meshLabel(obj),
          grp,
          tris,
          ...(inst > 1 ? { inst, baseTris } : {}),
          ...(obj.castShadow ? { shadow: true } : {}),
          ...(obj.isSkinnedMesh ? { skin: true } : {}),
          ...(obj.frustumCulled === false ? { noCull: true } : {}),
          mat: mat?.name || mat?.type || undefined,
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
    return {
      visibleMeshes, visibleTris,
      shadowCasters, shadowTris,
      skinnedMeshes, skinnedTris,
      byGroup: Object.fromEntries(Object.entries(byGroup).sort((a, b) => b[1] - a[1])),
      byMat: Object.fromEntries(Object.entries(byMat).sort((a, b) => b[1].tris - a[1].tris)),
      ...(Object.keys(chars).length ? { chars } : {}),
      topTris: items.slice(0, 12),
      pipeline,
    };
  };
  const result = {
    // Access the exact latest recorded frame without scanning or sorting the
    // rolling history on every sample. Used by the on-device A/B comparator.
    lastFrameMetrics() { return current.length ? current[current.length - 1] : null; },
    pollGpu() { attachGpu(); },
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
    captureReport() { attachGpu(); return captureJSON(); },
    snapshot() {
      // Completed, nonblocking GPU queries are available to reporting even if
      // no new RAF arrived after the final capture frame.
      attachGpu();
      const sample=current.slice(-240);
      const percent=(key,p)=>{
        const v=sample.map(x=>x[key]).filter(Number.isFinite).sort((a,b)=>a-b);
        return v.length?round(v[Math.min(v.length-1,Math.ceil(v.length*p)-1)]):null;
      };
      return {
        gpu:gpuTimer?.status || 'unavailable',
        gpuPaint:paintGpuTimer?.status || 'unavailable',
        gpuSamples:sample.filter(f=>f.gpuMs!==null).length,
        gpuPaintSamples:sample.filter(f=>f.gpuPaintMs!==null).length,
        latestGPUPaintMs:[...sample].reverse().find(f=>f.gpuPaintMs!==null)?.gpuPaintMs??null,
        gpuP95Ms:percent('gpuMs',.95),
        gpuMaxMs:sample.some(r=>Number.isFinite(r.gpuMs))
          ? Math.max(...sample.filter(r=>Number.isFinite(r.gpuMs)).map(r=>r.gpuMs)) : null,
        latestGPUCommandsMs: [...sample].reverse().find(f=>f.gpuMs!==null)?.gpuMs??null,
        gpuPasses: (() => {
          const buckets = Object.create(null);
          for (const f of sample) {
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
        longTaskCount:longTasks,
        capturedFrames:sample.length, hitchCount:hitches.length,
        pacing: sample.length ? {
          gapP50: percent('frameGapMs', .5), gapP95: percent('frameGapMs', .95), gapP99: percent('frameGapMs', .99),
          workP50: percent('workMs', .5), workP95: percent('workMs', .95), workP99: percent('workMs', .99),
        } : undefined,
        glPeak: (glPeak.geo || glPeak.tex || glPeak.calls || glPeak.tris) ? { ...glPeak } : undefined,
        scene: (() => { try { return inspectScene(); } catch { return undefined; } })(),
        timeline: timeline.length ? timeline.slice(-24) : undefined,
        recentHitches:hitches.slice(-12).map(serialize),
        latest:sample.length?serialize(sample.at(-1)):null,
      };
    },
    report() {
      const s=this.snapshot();
      const summary = JSON.stringify({ schema:'inkwave-frame-trace-v1',
        source:'local debug capture, no upload',
        gpuCaveat:'sampled GPU paint atlas and scene/compositor commands; not presentation or swap delay',
        ...s },null,2);
      const full = captureJSON();
      return full ? summary.slice(0, -2) + ',\n  "capture": ' + full + '\n}' : summary;
    },
    reset() {
      current.length=0; hitches.length=0; recentTasks.length=0; pendingEvents.length=0;
      timeline.length=0; lastScreen=undefined; lastStage=undefined; rebindSig=null;
      glPeak={ geo: 0, tex: 0, calls: 0, tris: 0, progs: 0, w: 0, h: 0, pr: 0 };
      capture = null;
      gpuTimer?.dispose?.();paintGpuTimer?.dispose?.();
      gpuTimer=null;paintGpuTimer=null;
      previousStamp=0;longTasks=0;last=null;
    },
    record:frameReport,
    dispose() {
      if (disposed) return;
      finishCapture('disposed');
      disposed=true;
      restoreBinding({ owner: game, method: '_frame', wrapper: wrappedFrame,
        original: originalFrame, descriptor: originalFrameDescriptor });
      for(const item of stageState.values()) restoreBinding(item);
      if (installedTracers.get(game) === result) installedTracers.delete(game);
      stageState.clear();
      rebindSig = null;
      for (const cleanup of lifecycleCleanups) try { cleanup(); } catch {}
      lifecycleCleanups.length = 0;
      observer?.disconnect?.();
      gpuTimer?.dispose?.();
      paintGpuTimer?.dispose?.();
    },
  };
  installedTracers.set(game, result);
  return result;
}
