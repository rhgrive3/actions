import { createDebugTimeline, instrumentFrameDriver, packTimelineForCopy } from './debug-common-timeline.mjs';
// Each rolling array is copied/sorted once per snapshot, not once per
// percentile. Keep the original nearest-rank definition unchanged.
const percentile = (sorted, pct) => sorted.length
  ? sorted[Math.min(sorted.length-1, Math.ceil(pct * sorted.length)-1)] : 0;

const topEntries = (value, limit=12) => Object.fromEntries(Object.entries(value || {})
  .filter(([,n])=>Number.isFinite(n) && n!==0).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,limit));
const TRIVIAL_ONCE_CALLS = new Set(['simulation','projectiles','paint','environment','fx','camera','render','showcase','showcase-update','portrait-step','menus','hud']);
const nonEmptyObj = obj => obj && Object.keys(obj).length ? obj : undefined;
const compactFrame = row => {
  const calls = Object.fromEntries(Object.entries(row.methodCalls || {}).filter(([key,v])=>v && !row.scopeAliases?.[key] && !(v === 1 && TRIVIAL_ONCE_CALLS.has(key))));
  const stages = Object.fromEntries(Object.entries(row.stages || {}).filter(([key,v])=>!row.scopeAliases?.[key] && Number.isFinite(v) && v > 0).sort((a,b)=>b[1]-a[1]).slice(0,8));
  const scopes = row.topNativeScopes?.length ? row.topNativeScopes.slice(0,5) : undefined;
  const callers = nonEmptyObj(row.sourceCallers);
  const events = row.events?.length ? row.events : undefined;
  return {
    id:row.id, mode:row.mode || undefined, screen:row.screen || undefined, stage:row.stage || undefined,
    scale:row.scale != null && row.scale !== 1 ? row.scale : undefined,
    longTaskGapMs:row.longTaskGapMs > 0 ? row.longTaskGapMs : undefined,
    gap:row.gapMs, rafGapMs:row.rafGapMs ?? undefined, startMs:row.startMs ?? undefined, work:row.workMs, cause:row.cause,
    gl:row.gl || undefined, mem:row.mem || undefined,
    bvh:row.sourceBVH || undefined,
    calls:nonEmptyObj(calls),
    stages:nonEmptyObj(stages),
    scopes,
    callers,
    ev:events,
    preFrameMs:row.workTiming?.preFrameMs > 0 ? row.workTiming.preFrameMs : undefined,
    timing:row.workTiming?.consistent===false ? row.workTiming : undefined,
    ticks:row.fixedClock ? {n:row.fixedClock.ticks,queued:row.fixedClock.queuedAfterSeconds} : undefined,
  };
};
const RES_DELTA_KEYS = ['geometries','textures','programs','liveProjectiles','paintGrowthRecords'];
const resourceDelta = (start, end) => {
  if (!start || !end) return undefined;
  const out = {};
  for (const k of RES_DELTA_KEYS) {
    if (Number.isFinite(start[k]) && Number.isFinite(end[k])) {
      const d = end[k] - start[k];
      if (d !== 0) out[k] = d;
    }
  }
  return nonEmptyObj(out);
};
const compactByMat = (byMat, limit = 16) => {
  if (!byMat) return undefined;
  const entries = Object.entries(byMat);
  if (entries.length <= limit) return byMat;
  const kept = entries.slice(0, limit);
  let restN = 0, restTris = 0;
  for (let i = limit; i < entries.length; i++) {
    restN += entries[i][1]?.n || 0;
    restTris += entries[i][1]?.tris || 0;
  }
  return Object.fromEntries([...kept, ['_other', { n: restN, mats: entries.length - limit, tris: restTris }]]);
};
const compactOwnerDelta = obj => nonEmptyObj(Object.fromEntries(
  Object.entries(obj || {})
    .filter(([,n]) => Number.isFinite(n) && Math.abs(n) >= 0.05)
    .sort((a,b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 12)));
const compactDelta = delta => delta ? ({
  ...delta,
  ownerExtraMeanMs: compactOwnerDelta(delta.ownerExtraMeanMs),
  ...(delta.callsDelta ? { callsDelta: nonEmptyObj(topEntries(delta.callsDelta, 10)) } : {}),
}) : null;
const compactTrial = trial => {
  if (!trial) return null;
  const sr = trial.scaleRange;
  const resDelta = resourceDelta(trial.resourcesAtStart, trial.resourcesAtEnd);
  return {
    status:trial.status, frames:trial.frames, fps:trial.observedFPS,
    ...(trial.medianFPS != null ? { medianFps: trial.medianFPS } : {}),
    gap:trial.frameGapMs, work:trial.gameFrameWorkMs,
    draw:trial.drawCalls, tris:trial.triangles,
    meta:trial.meta,
    ...(trial.pairedScale != null ? { pairedScale:trial.pairedScale } : {}),
    ...(sr && (sr[0] !== sr[1] || sr[0] !== 1) ? { scaleRange: sr } : {}),
    ...(trial.jsHeapMiB ? { heapMiB: trial.jsHeapMiB } : {}),
    ...(resDelta ? { resDelta } : {}),
    gpuScene:trial.gpuSceneCommandsMs, gpuPaint:trial.gpuPaintCommandsMs,
    ...(trial.gpuSceneSamples != null || trial.gpuPaintSamples != null
      ? { gpuSamples: { scene: trial.gpuSceneSamples ?? 0, paint: trial.gpuPaintSamples ?? 0 } } : {}),
    ...(trial.ticks ? { ticks: trial.ticks } : {}),
    ...(trial.bvhQueries ? { bvhQueries: trial.bvhQueries } : {}),
    ...(trial.bvhTris ? { bvhTris: trial.bvhTris } : {}),
    ...(trial.gapMinusWorkMs ? { gapMinusWorkMs: trial.gapMinusWorkMs } : {}),
    owners:topEntries(trial.ownerMeanMs),
    ...(nonEmptyObj(topEntries(trial.ownerP95Ms, 8)) ? { ownersP95: topEntries(trial.ownerP95Ms, 8) } : {}),
    calls:topEntries(trial.callsPerFrame),
  };
};

// Share/export format: retain diagnostic evidence, remove repeated aliases,
// empty counters, verbose prose and the duplicate full per-frame capture.
export function buildCompactProfilerReport(raw, shooterAB = null, commonTimeline = null) {
  const hitches = raw?.recentHitches || raw?.trace?.recentHitches || [];
  const ranked = [...hitches].sort((a,b) =>
    Math.max(b.workMs || 0, b.gapMs || 0) - Math.max(a.workMs || 0, a.gapMs || 0));
  const unique = new Map();
  for (const row of ranked) if (!unique.has(row.id)) unique.set(row.id,row);
  const chosen = [...unique.values()].slice(0,8).sort((a,b)=>a.id-b.id);
  const src = raw?.gpu ? raw : (raw?.trace || null);
  const gStats = src?.gpuStats, timerStats = gStats?.shared ?? gStats?.scene;
  const gpu = src ? {
    scene:src.gpu, paint:src.gpuPaint, samples:src.gpuSamples,
    paintSamples:src.gpuPaintSamples,
    ...(src.gpuSampleEvery != null ? { sampleEvery: src.gpuSampleEvery } : {}),
    ...(src.gpuP50Ms !== undefined ? { p50: src.gpuP50Ms } : {}),
    p95:src.gpuP95Ms,
    max:src.gpuMaxMs, latest:src.latestGPUCommandsMs,
    latestPaint:src.latestGPUPaintMs,
    ...(src.gpuMode ? { mode: src.gpuMode } : {}),
    ...(timerStats ? {
      targetFrames: timerStats.targetFrames,
      submitted: timerStats.submitted,
      settled: timerStats.settled,
      unsettled: timerStats.pending,
      dropped: (timerStats.droppedPending || 0) + (timerStats.droppedActive || 0) + (timerStats.droppedIncomplete || 0),
      disjoint: timerStats.disjoint,
    } : {}),
    ...(gStats?.paint ? { paintStats: gStats.paint } : {}),
    ...(src.gpuPasses ? { passes: src.gpuPasses } : {}),
    caveat: 'GPU command execution time (sampled); paint is first atlas submission only; excludes display presentation/swap wait',
  } : undefined;
  const frameSrc = raw?.capturedFrames != null ? raw : (raw?.trace || null);
  const totalHitches = frameSrc?.hitchCount ?? hitches.length;
  const hitchesShown = chosen.length;
  const hitchesOmitted = Math.max(0, totalHitches - hitchesShown);
  const latest = raw?.latest || raw?.trace?.latest;
  const latestInHitches = latest != null && chosen.some(r => r.id === latest.id);
  const frameStats = frameSrc ? {
    captured:frameSrc.capturedFrames,
    hitches:frameSrc.hitchCount,
    windowFrames:frameSrc.hitchWindowFrames ?? frameSrc.capturedFrames,
    hitchesInWindow:totalHitches,
    hitchesShown,
    hitchesOmitted,
    ...(latestInHitches ? { latestInHitches: true } : {}),
    ...(frameSrc.eventFrameCount != null ? { eventFrames: frameSrc.eventFrameCount } : {}),
    longTasks:frameSrc.longTaskObserver === 'unsupported' ? null : frameSrc.longTaskCount,
    observer:frameSrc.longTaskObserver,
  } : undefined;
  const ab = shooterAB || raw?.shooterAB;
  const pacing = raw?.pacing || raw?.trace?.pacing || undefined;
  const glPeak = raw?.glPeak || raw?.trace?.glPeak || undefined;
  const glPeakInWindow = raw?.glPeakInWindow || raw?.trace?.glPeakInWindow || undefined;
  const rawScene = raw?.scene || raw?.trace?.scene || undefined;
  const scene = rawScene ? (rawScene.byMat ? { ...rawScene, byMat: compactByMat(rawScene.byMat) } : rawScene) : undefined;
  const timeline = raw?.timeline || raw?.trace?.timeline || undefined;
  const out = {
    v:1, schema:"inkwave-v1",
    ...(commonTimeline ? {commonTimeline:packTimelineForCopy(commonTimeline)} : {}),
    ...(src?.gpuBrowserEvidence ? {gpuBrowserEvidence:src.gpuBrowserEvidence} : {}),
    ...(raw?.frameTracer ? {frameTracer:raw.frameTracer} : {}),
    gpu, pacing, glPeak, ...(glPeakInWindow ? { glPeakInWindow } : {}), scene, frames:frameStats,
    latest:latest ? compactFrame(latest) : undefined,
    phases:raw?.phases || raw?.trace?.phases || undefined,
    matchWorker:raw?.matchWorker || raw?.trace?.matchWorker || undefined,
    simulationDebt:raw?.simulationDebt || raw?.trace?.simulationDebt || undefined,
    hitches:chosen.map(compactFrame),
    timeline:timeline?.length ? timeline.slice(-24) : undefined,
    ab:ab ? (ab.status === 'unavailable' ? { status: ab.status } : {
      status:ab.status,
      idle:compactTrial(ab.idle), fire:compactTrial(ab.fire),
      ...(ab.conditionChanges?.length ? { conditions:ab.conditionChanges } : {}),
      ...(ab.lastAttempt ? { lastAttempt:ab.lastAttempt } : {}),
      delta:ab.status === 'compared' ? compactDelta(ab.delta) : null,
      resolution:ab.resolutionSweep ? {
        status:ab.resolutionSweep.status,
        completed:ab.resolutionSweep.completed,
        phases:ab.resolutionSweep.phases,
        sensitivity:ab.resolutionSweep.sensitivity,
        cautions:ab.resolutionSweep.cautions,
        ...(ab.resolutionSweep.drawConditions?.length ? { conditions:ab.resolutionSweep.drawConditions } : {}),
      } : undefined,
      cautions:ab.cautions,
    }) : undefined,
    // Shared text must still say where the capture lives (one short line).
    debugModePrivacy:'Device-local only; no automatic upload or retained log.',
  };
  return JSON.stringify(out);
}

export function createFrameTimingProbe({ now = () => performance.now(), env = globalThis, maxSamples = 240, game = null, retainedAB = null } = {}) {
  if (!Number.isInteger(maxSamples) || maxSamples < 24 || maxSamples > 2000) throw new RangeError('frame buffer limit');
  const delivered = new Float32Array(maxSamples);
  const callbacks = new Float32Array(maxSamples);
  const cpu = new Float32Array(maxSamples);
  let dc = 0, cc = 0, nc = 0, prev=0, lastText=0, skipped=0;
  let mode = 'other', cap=60, displayHz=0, dynScale=1, perf=null;
  let tracer = null, traceError = null, disposed = false, ab = null;
  let traceModuleLoaded = false, traceStatus = game ? 'loading' : 'not-requested';
  const params = game ? new URLSearchParams(env?.location?.search || '') : null;
  const timeline = game ? createDebugTimeline({now,mode:params.get('timelineMode')==='forensic'?'forensic':'light'}) : null;
  let releaseTimeline = null;
  if(timeline){
    game._iwDebugTimeline=timeline;
    if(env)env.__inkwaveDebugTimeline=timeline;
    releaseTimeline=instrumentFrameDriver(game.platform?.driver,timeline);
  }
  const disposeTimeline=()=>{
    releaseTimeline?.();releaseTimeline=null;
    if(game && game._iwDebugTimeline===timeline)delete game._iwDebugTimeline;
    if(env && env.__inkwaveDebugTimeline===timeline)delete env.__inkwaveDebugTimeline;
  };
  const insert = (arr, count, value) => {
    arr[count % arr.length] = value;
    return count + 1;
  };
  // Scratch never escapes, and sorting the copy preserves the circular window.
  const scratch = new Float32Array(maxSamples);
  const sorted = (arr,count) => {
    const view = scratch.subarray(0,Math.min(arr.length,count));
    view.set(arr.subarray(0,view.length));
    return view.sort();
  };
  const timing = () => {
    const d=sorted(delivered,dc);
    const frameP50Ms=percentile(d,.5), frameP95Ms=percentile(d,.95),
      frameP99Ms=percentile(d,.99), frameMaxMs=d.at(-1)??0;
    const threshold = 1000 / Math.max(1, cap) * 1.5;
    let framesOverBudget=0, framesOver50Ms=0;
    for (let i=0; i<d.length; i++) {
      const n=d[i];
      if (n>threshold) framesOverBudget++;
      if (n>=50) framesOver50Ms++;
    }
    const rafP99Ms=percentile(sorted(callbacks,cc),.99);
    const c=sorted(cpu,nc);
    return { frameP50Ms, frameP95Ms, frameP99Ms, frameMaxMs, rafP99Ms,
      workP95Ms:percentile(c,.95), workMaxMs:c.at(-1)??0, framesOverBudget, framesOver50Ms };
  };
  const basicPacing = () => {
    const n = { frameGaps:Math.min(dc,maxSamples), frameWork:Math.min(nc,maxSamples),
      platformCallbackGaps:Math.min(cc,maxSamples) };
    const t = timing();
    return {
      source:'frame-owner',
      samples:n,
      gapP50:n.frameGaps ? t.frameP50Ms : null,
      gapP95:n.frameGaps ? t.frameP95Ms : null,
      gapP99:n.frameGaps ? t.frameP99Ms : null,
      gapMax:n.frameGaps ? t.frameMaxMs : null,
      workP95:n.frameWork ? t.workP95Ms : null,
      workMax:n.frameWork ? t.workMaxMs : null,
      platformCallbackGapP99:n.platformCallbackGaps ? t.rafP99Ms : null,
      gapLimitMs:1000,
      caveat:'Observed game callback intervals and work only; gaps of 1000ms or more excluded. Platform callback is not physical rAF cadence or display presentation.',
    };
  };
  const snapshot = () => {
    const trace = tracer?.snapshot() ?? null;
    return {
      mode, autoCapHz:cap, detectedRefreshHz:displayHz, dynamicScale:dynScale,
      presented:dc, rafCallbacks:cc, capSkips:skipped,
      ...timing(),
      cpuStageAverageMs:perf?.sim??null, renderStageAverageMs:perf?.render??null,
      gpuTimeMs: trace?.latestGPUCommandsMs ?? 'unmeasured', battery:'unmeasured',
      trace,
      traceError,
      // Date/user-agent/IP are deliberately absent; capture stays on device.
    };
  };
  const probe = {
    callback(dt) {
      if (Number.isFinite(dt) && dt > 0) cc=insert(callbacks,cc,dt*1000);
    },
    skipped() { skipped++; timeline?.markSkip(); },
    beginPreFrame() { tracer?.beginPreFrame?.(); },
    endPreFrame() { tracer?.endPreFrame?.(); },
    abortPreFrame() { tracer?.abortPreFrame?.(); },
    recordDebtSlice(source,start,end,ticks,before,after) {
      tracer?.recordDebtSlice(source,start,end,ticks,before,after);
      // The platform already measured the exact synchronous debt drain boundary.
      // Reuse those timestamps; a zero-delay timer's pending interval is never CPU.
      if(timeline && !disposed && (source==='timer'||source==='frame') && Number.isFinite(start) && Number.isFinite(end) && end>=start){
        const inFrame=timeline.frameId!==null;
        timeline.record({id:timeline.nextId('debt'),domain:'main',track:'main',kind:'game.simulation.debt.'+source,
          clock:'main',start,end,frameId:timeline.frameId,parentId:timeline.frameSpanId,basis:'measured',execution:true,
          partition:inFrame?'frame':'outside',evidence:'Platform debt drain; fixed ticks='+ticks+'; source='+source});
      }
    },
    record(stamp, duration, {frameRateHz=60, refreshHz=0, scale=1, phase='other', stages=null, rafGapSeconds=null}={}) {
      if (!Number.isFinite(stamp) || !Number.isFinite(duration)) return;
      timeline?.markGameFrameReported();
      cap=frameRateHz||60;displayHz=refreshHz;dynScale=scale;mode=phase;perf=stages;
      if (prev>0 && stamp>=prev && stamp-prev<1000) dc=insert(delivered,dc,stamp-prev);
      prev=stamp;
      nc=insert(cpu,nc,Math.max(0,duration));
      tracer?.record(stamp,duration,{frameRateHz:cap,phase:mode,scale:dynScale,rafGapSeconds});
      ab?.frame();
      if (label && stamp-lastText>=1000) {
        lastText=stamp;
        const s=timing(), hud=tracer?.hudSummary();
        const text =
          'INKWAVE frame diagnostic (local only)\n' +
          'Mode '+mode+' | '+cap+'Hz cap | panel '+(displayHz||'?')+'Hz\n' +
          'Frame p95 / p99 / max: '+s.frameP95Ms.toFixed(1)+' / '+s.frameP99Ms.toFixed(1)+' / '+s.frameMaxMs.toFixed(1)+'ms\n' +
          'JS work p95: '+s.workP95Ms.toFixed(1)+'ms | rAF p99: '+s.rafP99Ms.toFixed(1)+'ms\n' +
          'Long frames: '+s.framesOverBudget+'/'+Math.min(dc,maxSamples)+' | scale '+dynScale.toFixed(2) +
          (hud?.latest?.gl ? '\nWebGL: '+hud.latest.gl.calls+' draws / '+hud.latest.gl.tris+' tris | geo '+hud.latest.gl.geo+' / tex '+hud.latest.gl.tex+(hud.latest.gl.w ? ' | '+hud.latest.gl.w+'x'+hud.latest.gl.h : '')+(hud.latest.screen ? ' | '+hud.latest.screen : '') : '') +
          (hud ? '\nGPU cmd paint / render: '+(hud.latestGPUPaintMs != null ? hud.latestGPUPaintMs.toFixed(1)+'ms' : (hud.gpuPaint === 'sampling' ? 'pending' : hud.gpuPaint))+' / '+(hud.latestGPUCommandsMs != null ? hud.latestGPUCommandsMs.toFixed(1)+'ms' : (hud.gpu === 'sampling' ? 'pending' : hud.gpu))+' ('+hud.gpuPaint+' / '+hud.gpu+')'+
            ' | long tasks: '+(hud.longTaskObserver === 'unsupported' ? 'unsupported' : (hud.longTaskCount ?? 'n/a'))+'\nLast hitch: '+(hud.lastHitchCause || 'none')+
            (hud.latest?.sourceBVH ? '\nSource BVH: '+hud.latest.sourceBVH.queries+
              ' ray/sweep queries / '+hud.latest.sourceBVH.triangleTests+' ray/sweep triangles'+
              ' | box '+(hud.latest.methodCalls?.['source-box'] ?? '?')+
              ' | capsule '+(hud.latest.methodCalls?.['source-capsule-distance'] ?? '?')+
              ' | fixed ticks '+(hud.latest.fixedClock?.ticks ?? '?')+
              '\nNative CPU: '+hud.latest.topNativeScopes.slice(0,3).map(x=>x.name+' '+x.ms+'ms').join(' | ') : '') : '');
        // Replacing identical text invalidates layout/accessibility needlessly.
        if (text !== priorHudText) label.textContent = priorHudText = text;
      }
    },
    reset() { dc=cc=nc=0; prev=0; skipped=0; lastText=0; tracer?.reset(); timeline?.reset(); },
    snapshot,
    getGpuMode() { return tracer?.gpuMode ?? null; },
    setGpuMode(mode) { return tracer?.setGpuMode?.(mode) ?? false; },
    beginTrial(kind) { return ab?.start(kind) || false; },
    comparison() { return ab?.comparison() || {status:'unavailable'}; },
    report() {
      // Compact Copy intentionally excludes the full bounded capture. Do not
      // serialize and immediately parse that potentially multi-MiB payload.
      const start=timeline?.now(),epoch=timeline?.captureEpoch;
      try{
        const raw=tracer ? tracer.snapshot() : { pacing:basicPacing() };
        // The user-facing export never serializes dynamic import URLs or errors.
        raw.frameTracer = disposed ? 'disposed' : traceStatus;
        const common=timeline?.report();
        if(common)common.workerTransport=timeline.matchWorkerTelemetry?.()??null;
        return buildCompactProfilerReport(raw, ab?.comparison() || {status:'unavailable'},common);
      }finally{
        // The last byte cannot be timed before it has been serialized. This span
        // belongs in the NEXT capture, never fabricated in the current export.
        if(timeline && !disposed && epoch===timeline.captureEpoch)timeline.record({
          id:timeline.nextId('export'),domain:'main',track:'main',kind:'profiler.export',clock:'main',
          start,end:timeline.now(),frameId:timeline.frameId,parentId:timeline.frameSpanId,
          partition:timeline.frameId===null?'outside':'frame',execution:true,basis:'measured',
          evidence:'Profiler snapshot and JSON serialization. Clipboard promise and physical display excluded.'});
      }
    },
    dispose({preserveCompleted=false}={}) { disposed = true; disposeTimeline(); copyEpoch++; dump?.remove?.(); dump=null; ab?.dispose({preserveCompleted}); ab=null; tracer?.dispose(); label?.remove?.(); copyButton?.remove?.(); if (env?.__inkwaveRangePerf===probe) delete env.__inkwaveRangePerf; },
  };
  let label=null, copyButton=null, dump=null, copyEpoch=0, priorHudText='';
  const doc=env?.document;
  if (doc?.body && typeof doc.createElement==='function') {
    label=doc.createElement('pre');
    label.id='inkwave-range-frame-diagnostic';
    label.setAttribute('role','status');
    label.style.cssText='position:fixed;left:6px;top:6px;z-index:10000;pointer-events:none;max-width:calc(100vw - 12px);margin:0;padding:6px;border-radius:5px;white-space:pre-wrap;font:11px/1.35 monospace;color:#fff;background:rgba(0,0,0,.75);text-shadow:0 1px 2px #000';
    label.textContent='INKWAVE frame diagnostic: collecting frames...';
    doc.body.appendChild(label);
  }
  if (env) env.__inkwaveRangePerf=probe;
  // Loaded only when Debug profiler or ?profileRange=1 is enabled. GPU/CPU
  // attribution layer is a further lazy import, never a normal game import.
  probe.ready = game
    ? import('./range-hitch-tracer.mjs').then(async ({installHitchTracer}) => {
        if (disposed) return null;
        traceModuleLoaded = true;
        // These helpers have no gameplay import edge. Failure of an optional source
        // is an explicit coverage gap and does not disable the rest of the tracer.
        if(timeline){
          try{
            const {createMatchWorkerTimeline,reportWorkerCapabilities}=await import('./debug-worker-timeline.mjs');
            if(disposed)return null;
            timeline.createMatchWorker=()=>createMatchWorkerTimeline(timeline,{now,timeOrigin:env?.performance?.timeOrigin});
            reportWorkerCapabilities(timeline,env);
          }catch{timeline.capability('worker.instrumentation',{status:'unavailable',reason:'Optional Worker timing module unavailable'});}
        }
        if(disposed)return null;
        timeline?.beginBrowserCapture();
        const requestedGpuMode = params.get('gpuMode');
        const gpuMode = requestedGpuMode === 'pass-rotate' ? 'pass-rotate' : 'whole-frame';
        tracer = installHitchTracer(game,{env,now,gpuMode});
        traceStatus = 'ready';
        // A/B controls are a second optional layer. If they cannot mount in a
        // particular WebView, retain the already working frame tracer.
        try {
          const {installDebugAB} = await import('./debug-ab-runtime.mjs');
          if (disposed) { tracer?.dispose(); tracer=null; return null; }
          ab = installDebugAB({probe,tracer,game,env,now,retainedAB});
        } catch (error) {
          ab?.dispose(); ab=null;
          traceError = String(error?.message || error);
        }
        return tracer;
      }).catch(error => {
        ab?.dispose();tracer?.dispose();tracer=null;
        traceStatus = traceModuleLoaded ? 'setup-failed' : 'module-load-failed';
        traceError = String(error?.message || error);
        return null;
      })
    : Promise.resolve(null);
  if (game && doc?.body && typeof doc.createElement === 'function') {
    copyButton = doc.createElement('button');
    copyButton.id = 'inkwave-copy-frame-trace';
    copyButton.type = 'button';
    copyButton.textContent = 'Copy trace / A-B';
    copyButton.style.cssText = 'position:fixed;top:6px;right:6px;z-index:10001;padding:7px 10px;border:1px solid #aaa;border-radius:5px;background:#181818;color:#fff;font:12px sans-serif;cursor:pointer';
    copyButton.addEventListener?.('click', async () => {
      if (disposed) return;
      const request = ++copyEpoch, report = probe.report();
      try {
        if (!env.navigator?.clipboard?.writeText) throw Error('clipboard unavailable');
        await env.navigator.clipboard.writeText(report);
        if (disposed || request !== copyEpoch) return;
        dump?.remove?.(); dump=null;
        copyButton.textContent = 'Trace copied';
      } catch {
        // Plain text fallback for WebViews that deny clipboard permission.
        if (disposed || request !== copyEpoch) return;
        if (!dump) dump = doc.createElement('textarea');
        dump.value = report;
        dump.style.cssText = 'position:fixed;inset:40px 5px 5px 5px;z-index:10002;width:calc(100vw - 10px);height:70vh';
        if (!dump.parentNode) doc.body.appendChild(dump);
        dump.focus?.(); dump.select?.();
        copyButton.textContent = 'Select text to copy';
      }
    });
    doc.body.appendChild(copyButton);
  }
  return probe;
}
