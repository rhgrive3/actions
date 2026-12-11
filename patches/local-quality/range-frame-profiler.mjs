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
  const stages = Object.fromEntries(Object.entries(row.stages || {}).filter(([,v])=>Number.isFinite(v) && v > 0).sort((a,b)=>b[1]-a[1]).slice(0,8));
  const scopes = row.topNativeScopes?.length ? row.topNativeScopes.slice(0,5) : undefined;
  const callers = nonEmptyObj(row.sourceCallers);
  const events = row.events?.length ? row.events : undefined;
  return {
    id:row.id, mode:row.mode || undefined, screen:row.screen || undefined, stage:row.stage || undefined,
    scale:row.scale != null && row.scale !== 1 ? row.scale : undefined,
    gap:row.gapMs, work:row.workMs, cause:row.cause,
    gl:row.gl || undefined, mem:row.mem || undefined,
    bvh:row.sourceBVH || undefined,
    calls:nonEmptyObj(calls),
    stages:nonEmptyObj(stages),
    scopes,
    callers,
    ev:events,
    timing:row.workTiming?.consistent===false ? row.workTiming : undefined,
    ticks:row.fixedClock ? {n:row.fixedClock.ticks,queued:row.fixedClock.queuedAfterSeconds} : undefined,
  };
};
const compactTrial = trial => trial ? ({
  status:trial.status, frames:trial.frames, fps:trial.observedFPS,
  gap:trial.frameGapMs, work:trial.gameFrameWorkMs,
  draw:trial.drawCalls, tris:trial.triangles,
  meta:trial.meta,
  gpuScene:trial.gpuSceneCommandsMs, gpuPaint:trial.gpuPaintCommandsMs,
  owners:topEntries(trial.ownerMeanMs),
  calls:topEntries(trial.callsPerFrame),
}) : null;

// Share/export format: retain diagnostic evidence, remove repeated aliases,
// empty counters, verbose prose and the duplicate full per-frame capture.
export function buildCompactProfilerReport(raw, shooterAB = null) {
  const hitches = raw?.recentHitches || raw?.trace?.recentHitches || [];
  const ranked = [...hitches].sort((a,b) =>
    Math.max(b.workMs || 0, b.gapMs || 0) - Math.max(a.workMs || 0, a.gapMs || 0));
  const unique = new Map();
  for (const row of ranked) if (!unique.has(row.id)) unique.set(row.id,row);
  const chosen = [...unique.values()].slice(0,8).sort((a,b)=>a.id-b.id);
  const gpu = raw?.gpu ? {
    scene:raw.gpu, paint:raw.gpuPaint, samples:raw.gpuSamples,
    paintSamples:raw.gpuPaintSamples, p95:raw.gpuP95Ms,
    max:raw.gpuMaxMs, latest:raw.latestGPUCommandsMs,
    latestPaint:raw.latestGPUPaintMs,
    ...(raw.gpuPasses ? { passes: raw.gpuPasses } : {}),
  } : raw?.trace ? {
    scene:raw.trace.gpu, paint:raw.trace.gpuPaint,
    samples:raw.trace.gpuSamples, paintSamples:raw.trace.gpuPaintSamples,
    p95:raw.trace.gpuP95Ms, max:raw.trace.gpuMaxMs,
    latest:raw.trace.latestGPUCommandsMs, latestPaint:raw.trace.latestGPUPaintMs,
    ...(raw.trace.gpuPasses ? { passes: raw.trace.gpuPasses } : {}),
  } : undefined;
  const frameStats = raw?.capturedFrames != null ? {
    captured:raw.capturedFrames, hitches:raw.hitchCount,
    longTasks:raw.longTaskCount, observer:raw.longTaskObserver,
  } : raw?.trace ? {
    captured:raw.trace.capturedFrames, hitches:raw.trace.hitchCount,
    longTasks:raw.trace.longTaskCount, observer:raw.trace.longTaskObserver,
  } : undefined;
  const latest = raw?.latest || raw?.trace?.latest;
  const ab = shooterAB || raw?.shooterAB;
  const pacing = raw?.pacing || raw?.trace?.pacing || undefined;
  const glPeak = raw?.glPeak || raw?.trace?.glPeak || undefined;
  const scene = raw?.scene || raw?.trace?.scene || undefined;
  const timeline = raw?.timeline || raw?.trace?.timeline || undefined;
  const out = {
    v:1, schema:"inkwave-v1",
    gpu, pacing, glPeak, scene, frames:frameStats,
    latest:latest ? compactFrame(latest) : undefined,
    hitches:chosen.map(compactFrame),
    timeline:timeline?.length ? timeline.slice(-24) : undefined,
    ab:ab ? (ab.status === 'unavailable' ? { status: ab.status } : {
      status:ab.status,
      idle:compactTrial(ab.idle), fire:compactTrial(ab.fire),
      delta:ab.delta,
      resolution:ab.resolutionSweep ? {
        status:ab.resolutionSweep.status,
        completed:ab.resolutionSweep.completed,
        phases:ab.resolutionSweep.phases,
        sensitivity:ab.resolutionSweep.sensitivity,
        cautions:ab.resolutionSweep.cautions,
      } : undefined,
      cautions:ab.cautions,
    }) : undefined,
    // Shared text must still say where the capture lives (one short line).
    debugModePrivacy:'Device-local only; no automatic upload or retained log.',
  };
  return JSON.stringify(out);
}

export function createFrameTimingProbe({ now = () => performance.now(), env = globalThis, maxSamples = 240, game = null } = {}) {
  if (!Number.isInteger(maxSamples) || maxSamples < 24 || maxSamples > 2000) throw new RangeError('frame buffer limit');
  const delivered = new Float32Array(maxSamples);
  const callbacks = new Float32Array(maxSamples);
  const cpu = new Float32Array(maxSamples);
  let dc = 0, cc = 0, nc = 0, at=0, prev=0, lastText=0, skipped=0;
  let mode = 'other', cap=60, displayHz=0, dynScale=1, perf=null;
  let tracer = null, traceError = null, disposed = false, ab = null;
  const insert = (arr, count, value) => {
    arr[count % arr.length] = value;
    return count + 1;
  };
  const values = (arr,count) => Array.from(arr.subarray(0,Math.min(arr.length,count)));
  const snapshot = () => {
    const d=values(delivered,dc).sort((a,b)=>a-b),
      r=values(callbacks,cc).sort((a,b)=>a-b), c=values(cpu,nc).sort((a,b)=>a-b);
    const trace = tracer?.snapshot() ?? null;
    const budget = 1000 / Math.max(1, cap);
    return {
      mode, autoCapHz:cap, detectedRefreshHz:displayHz, dynamicScale:dynScale,
      presented:dc, rafCallbacks:cc, capSkips:skipped,
      frameP50Ms:percentile(d,.5), frameP95Ms:percentile(d,.95), frameP99Ms:percentile(d,.99),
      frameMaxMs:d.length?d[d.length-1]:0,
      rafP99Ms:percentile(r,.99), workP95Ms:percentile(c,.95),
      workMaxMs:c.length?c[c.length-1]:0,
      framesOverBudget:d.filter(x=>x>budget*1.5).length,
      framesOver50Ms:d.filter(x=>x>=50).length,
      cpuStageAverageMs:perf?.sim??null, renderStageAverageMs:perf?.render??null,
      gpuTimeMs: trace?.latestGPUCommandsMs ?? 'unmeasured', battery:'unmeasured',
      trace,
      traceError,
      // Date/user-agent/IP are deliberately absent; capture stays on device.
    };
  };
  const probe = {
    callback(dt) {
      if (Number.isFinite(dt) && dt > 0 && dt < 1) cc=insert(callbacks,cc,dt*1000);
    },
    skipped() { skipped++; },
    record(stamp, duration, {frameRateHz=60, refreshHz=0, scale=1, phase='other', stages=null}={}) {
      if (!Number.isFinite(stamp) || !Number.isFinite(duration)) return;
      cap=frameRateHz||60;displayHz=refreshHz;dynScale=scale;mode=phase;perf=stages;
      if (prev>0 && stamp>=prev && stamp-prev<1000) dc=insert(delivered,dc,stamp-prev);
      prev=stamp;
      nc=insert(cpu,nc,Math.max(0,duration));
      tracer?.record(stamp,duration,{frameRateHz:cap,phase:mode,scale:dynScale});
      ab?.frame();
      if (stamp-lastText>=1000) {
        lastText=stamp;
        const s=snapshot();
        if (label) label.textContent =
          'INKWAVE frame diagnostic (local only)\n' +
          'Mode '+s.mode+' | '+s.autoCapHz+'Hz cap | panel '+(s.detectedRefreshHz||'?')+'Hz\n' +
          'Frame p95 / p99 / max: '+s.frameP95Ms.toFixed(1)+' / '+s.frameP99Ms.toFixed(1)+' / '+s.frameMaxMs.toFixed(1)+'ms\n' +
          'JS work p95: '+s.workP95Ms.toFixed(1)+'ms | rAF p99: '+s.rafP99Ms.toFixed(1)+'ms\n' +
          'Long frames: '+s.framesOverBudget+'/'+Math.min(dc,maxSamples)+' | scale '+s.dynamicScale.toFixed(2) +
          (s.trace?.latest?.gl ? '\nWebGL: '+s.trace.latest.gl.calls+' draws / '+s.trace.latest.gl.tris+' tris | geo '+s.trace.latest.gl.geo+' / tex '+s.trace.latest.gl.tex+(s.trace.latest.gl.w ? ' | '+s.trace.latest.gl.w+'x'+s.trace.latest.gl.h : '')+(s.trace.latest.screen ? ' | '+s.trace.latest.screen : '') : '') +
          (s.trace ? '\nGPU paint / render: '+(s.trace.latestGPUPaintMs?.toFixed(1) ?? '?')+' / '+(s.trace.latestGPUCommandsMs?.toFixed(1) ?? '?')+'ms ('+s.trace.gpuPaint+' / '+s.trace.gpu+')'+
            ' | long tasks: '+s.trace.longTaskCount+'\nLast hitch: '+(s.trace.recentHitches.at(-1)?.cause || 'none')+
            (s.trace.latest?.sourceBVH ? '\nSource BVH: '+s.trace.latest.sourceBVH.queries+
              ' ray/sweep queries / '+s.trace.latest.sourceBVH.triangleTests+' ray/sweep triangles'+
              ' | box '+(s.trace.latest.methodCalls?.['source-box'] ?? '?')+
              ' | capsule '+(s.trace.latest.methodCalls?.['source-capsule-distance'] ?? '?')+
              ' | fixed ticks '+(s.trace.latest.fixedClock?.ticks ?? '?')+
              '\nNative CPU: '+s.trace.latest.topNativeScopes.slice(0,3).map(x=>x.name+' '+x.ms+'ms').join(' | ') : '') : '');
      }
    },
    reset() { dc=cc=nc=0; prev=0; skipped=0; lastText=0; tracer?.reset(); },
    snapshot,
    beginTrial(kind) { return ab?.start(kind) || false; },
    comparison() { return ab?.comparison() || {status:'unavailable'}; },
    report() {
      const raw=tracer ? JSON.parse(tracer.report()) : snapshot();
      return buildCompactProfilerReport(raw, ab?.comparison() || {status:'unavailable'});
    },
    dispose() { disposed = true; copyEpoch++; dump?.remove?.(); dump=null; ab?.dispose(); ab=null; tracer?.dispose(); label?.remove?.(); copyButton?.remove?.(); if (env?.__inkwaveRangePerf===probe) delete env.__inkwaveRangePerf; },
  };
  let label=null, copyButton=null, dump=null, copyEpoch=0;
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
        tracer = installHitchTracer(game,{env,now});
        // A/B controls are a second optional layer. If they cannot mount in a
        // particular WebView, retain the already working frame tracer.
        try {
          const {installDebugAB} = await import('./debug-ab-runtime.mjs');
          if (disposed) { tracer?.dispose(); tracer=null; return null; }
          ab = installDebugAB({probe,tracer,game,env,now});
        } catch (error) {
          ab?.dispose(); ab=null;
          traceError = String(error?.message || error);
        }
        return tracer;
      }).catch(error => {
        ab?.dispose();tracer?.dispose();tracer=null;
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
