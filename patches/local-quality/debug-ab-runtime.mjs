// Optional on-device debug UI. Imported ONLY while user enables Debug profiler.
// Never writes to the network or persists a recording. All samples are bounded.
const round = x => Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null;
const stats = values => {
  const arr = values.filter(Number.isFinite).sort((a,b) => a-b);
  if (!arr.length) return null;
  const at = p => arr[Math.min(arr.length - 1, Math.max(0, Math.ceil(arr.length*p)-1))];
  return {n:arr.length, mean:round(arr.reduce((a,b)=>a+b,0)/arr.length),
    p50:round(at(.5)), p95:round(at(.95)), max:round(arr[arr.length-1])};
};
const TRIAL_MS=6000, WARM_MS=1000, MAX_FRAMES=1000, MIN_FRAMES=20;
const SAME_SCENE=['stage','weapon','actors','bots','matchMode','matchState','quality','frameRate','shadows','bloom','viewport','gpuMode'];
const SAME_DRAW=[...SAME_SCENE,'pixelRatio','drawingBuffer'];
const equal=(a,b)=>a===b || Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((x,i)=>x===b[i]);
function changes(before,after,keys=SAME_DRAW) {
  return keys.filter(k=>!equal(before[k],after[k])).map(field=>({field,before:before[field],after:after[field]}));
}
// Same-tab navigation is opt-in via the link click, and only when it
// abandons an offline attract scene, never a game in progress or a room.
export function profileLabLinkTarget(world, currentMatch, event, topLevel) {
  const plain=event?.button===0&&!event.defaultPrevented&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey;
  return plain&&topLevel&&world?.mode==='menu'&&currentMatch?.attract===true&&
    !currentMatch.net&&!world.netm&&(!world.net||world.net.state==='offline') ? '_self' : '_blank';
}
export function installDebugAB({ probe, tracer, game, env=globalThis,
  now=()=>performance.now(), retainedAB=null } = {}) {
  if (!probe || !tracer || typeof tracer.lastFrameMetrics!=='function')
    throw new TypeError('A/B diagnostic requires the opted-in frame tracer');
  const {trials={idle:null,fire:null}, identities=new WeakMap(),
    resolutionTrials={low:{idle:null,fire:null},high:{idle:null,fire:null}}} = retainedAB?.completed ?? {};
  if (retainedAB) delete retainedAB.completed;
  // Only the active arm needs strong world references. Weak keys preserve exact
  // owner identity across a temporary profiler detach without retaining old worlds.
  const identity=value=>{
    if (value===null || typeof value!=='object' && typeof value!=='function') return value;
    let id=identities.get(value);
    if (id===undefined) identities.set(value,id=Symbol());
    return id;
  };
  // Voluntary four-window sensitivity probe: idle/fire at 60% and 100% render density.
  // It does NOT estimate GPU milliseconds, and never changes normal gameplay defaults.
  const densities={low:0.6,high:1};
  let lockedMode=null, priorScale=null, restoreDynRes=null;
  let active=null, disposed=false, lastUI=0, notice='', lastAttempt=null;
  const G=()=>env?.__G || {};
  const match=()=>G().match || game?.match || null;
  const resources=()=>{
    const g=G(), r=game?.R?.renderer || g.renderer, info=r?.info || {};
    return { geometries:info.memory?.geometries ?? null,
      textures:info.memory?.textures ?? null, programs:info.programs?.length ?? null,
      paintAtlasSize:g.paint?.size ?? null, liveProjectiles:g.projectiles?.list?.length ?? null,
      detachedDrops:g.projectiles?.inkFlight?.drops?.length ?? null,
      paintGrowthRecords:g.paint?.growing?.length ?? null };
  };
  const metadata=()=>{
    const g=G(),m=match(),settings=game?.settings || {};
    const R=game?.R,renderer=R?.renderer;
    let bots=0;
    for (const a of Array.isArray(m?.actors) ? m.actors : [])
      if (a && (Boolean(a.bot) || (!a.isLocal && a.isBot === true && !('bot' in a)))) bots++;
    return {stage:g.level?.layout?.id || g.level?.manifest?.id || game?.mapDef?.id || null,
      weapon:m?.local?.weapon?.id || m?.local?.weaponId || null,
      actors:m?.actors?.length || 0, bots, matchMode:m?.mode || null, matchState:m?.state || null,
      gpuMode:tracer.gpuMode ?? null,
      quality:settings.quality ?? null, frameRate:settings.frameRate ?? null,
      shadows:settings.shadows ?? null, bloom:typeof R?.bloom?.enabled==='boolean' ? R.bloom.enabled :
        R?.q?.bloom != null ? !!(R.q.bloom && (R.settings ?? settings).bloom) : (settings.bloom ?? null),
      viewport:[game?.R?._w ?? null,game?.R?._h ?? null],
      pixelRatio:round(renderer?.getPixelRatio?.()),
      drawingBuffer:[renderer?.domElement?.width ?? null,renderer?.domElement?.height ?? null]};
  };
  // Only hold normal dynamic resolution across each measured arm. Restore
  // the controller between arms, including when cancelling or hiding Safari.
  function holdAutoDensity(target) {
    const R=game?.R, original=game?._dynRes, before=R?.dynScale, q=R?.q;
    if (!Number.isFinite(before) || typeof R.setDynamicScale!=='function' ||
        typeof original!=='function' || R._contextLost) return null;
    const owned=Object.prototype.hasOwnProperty.call(game,'_dynRes');
    let held=before;
    const wrapper=function(...args) {
      if (game.R===R && R.q===q) return;
      return original.apply(this,args);
    };
    const release=()=>{
      if (game._dynRes===wrapper) {
        if (owned) game._dynRes=original;
        else delete game._dynRes;
      }
      if (game.R===R && R.q===q && !R._contextLost && R.dynScale===held && before!==held) {
        try { R.setDynamicScale(before); } catch { /* do not block teardown */ }
      }
    };
    try {
      game._dynRes=wrapper;
      if (Number.isFinite(target) && target!==before) R.setDynamicScale(target);
      held=R.dynScale;
      return {scale:held,release};
    } catch {
      held=R.dynScale;
      release();
      return null;
    }
  }
  function releaseScale() {
    if (lockedMode===null) return;
    lockedMode=null;
    const previous=priorScale;
    priorScale=null;
    try {
      if (Number.isFinite(previous) && typeof game?.R?.setDynamicScale==='function')
        game.R.setDynamicScale(previous);
    } finally {
      restoreDynRes?.();
      restoreDynRes=null;
    }
  }
  function setResolution(mode='auto') {
    if (disposed || !['auto','low','high'].includes(mode)) return false;
    if (active) finish('resolution-changed');
    if (mode==='auto') {
      releaseScale();
      notice=ja?'自動解像度に戻しました':'Adaptive resolution restored';
      refresh(true);
      return true;
    }
    if (typeof game?.R?.setDynamicScale!=='function' || !Number.isFinite(game.R.dynScale))
      return false;
    if (lockedMode===null) {
      priorScale=game.R.dynScale;
      game._nativeSlowFrames=null;
      const original=game._dynRes;
      if (typeof original==='function') {
        const owned=Object.prototype.hasOwnProperty.call(game,'_dynRes');
        const wrapper=function (...args) {
          if (lockedMode!==null) return;
          return original.apply(this,args);
        };
        game._dynRes=wrapper;
        restoreDynRes=()=>{
          if (game._dynRes===wrapper) {
            if (owned) game._dynRes=original;
            else delete game._dynRes;
          }
        };
      }
    }
    lockedMode=mode;
    try { game.R.setDynamicScale(densities[mode]); }
    catch (error) { releaseScale(); throw error; }
    notice=(ja?'解像度固定 ':'Render density locked ')+Math.round(densities[mode]*100)+'%';
    refresh(true);
    return true;
  }
  function finish(reason='complete') {
    if (!active) return;
    const w=active;active=null;w.finishedAt=now();w.reason=reason;w.resourcesAtEnd=resources();
    w.hold?.release();w.hold=null;
    const ended=reason==='complete'||reason==='frame-limit';
    const complete=ended && w.frames.length>0;
    const good=ended && w.frames.length>=MIN_FRAMES;
    if (complete) {
      const receipt={
        matchId:identity(w.matchRef),levelId:identity(w.levelRef),rendererId:identity(w.rendererRef),
        frames:w.frames,meta:w.meta,reason:w.reason,resolutionMode:w.resolutionMode,
        pairedScale:w.pairedScale,resourcesAtStart:w.resourcesAtStart,resourcesAtEnd:w.resourcesAtEnd
      };
      if (good || !(trials[w.kind]?.frames.length>=MIN_FRAMES)) trials[w.kind]=receipt;
      if (w.resolutionMode) {
        const pair=resolutionTrials[w.resolutionMode];
        if (good || !(pair[w.kind]?.frames.length>=MIN_FRAMES)) pair[w.kind]=receipt;
      }
    }
    lastAttempt={kind:w.kind,reason:good?reason:ended?'too-few-frames':reason,
      frames:w.frames.length, ...(w.changes?.length?{changes:w.changes}:{})};
    notice=(w.kind==='idle'?'待機':'連射')+' '+w.frames.length+' frames ('+reason+')';
    refresh(true);
  }
  function start(kind) {
    if (disposed || !['idle','fire'].includes(kind)) return false;
    if (active) finish('interrupted');
    const mate=trials[kind==='idle'?'fire':'idle'];
    const matchRef=match(), rendererRef=game?.R, levelRef=G().level;
    const compatible=mate?.resolutionMode===null && mate.matchId===identity(matchRef) &&
      mate.rendererId===identity(rendererRef) && mate.levelId===identity(levelRef) &&
      !changes(mate.meta,metadata(),SAME_SCENE).length;
    const hold=lockedMode===null ? holdAutoDensity(compatible ? mate.pairedScale : null) : null;
    active={kind,startedAt:now(),finishedAt:0,frames:[],meta:null,
      resolutionMode:lockedMode,matchRef,rendererRef,levelRef,hold,
      pairedScale:hold?.scale??null,resourcesAtStart:resources()};
    notice='';
    refresh(true);
    return true;
  }
  function frame() {
    if (disposed || !active) return;
    if (env?.document?.hidden) { finish('page-hidden'); return; }
    if (match()!==active.matchRef) { finish('match-changed');return; }
    if (G().level!==active.levelRef) { finish('stage-changed');return; }
    if (game?.R!==active.rendererRef || game?.R?._contextLost) { finish('renderer-changed');return; }
    if (active.matchRef?.paused && !G().netm) { finish('match-paused');return; }
    const elapsed=now()-active.startedAt;
    if (elapsed>=WARM_MS && elapsed<TRIAL_MS && active.frames.length<MAX_FRAMES) {
      const rec=tracer.lastFrameMetrics();
      if (rec && rec.frameGapMs>0) {
        const sample=metadata();
        const differences=active.meta ? changes(active.meta,sample) : [];
        if (differences.length) {
          active.changes=differences;finish('conditions-changed');return;
        }
        active.meta??=sample;
        const perf=game?.perf || {}, heap=env?.performance?.memory?.usedJSHeapSize;
        // Completed frame snapshot. No extra GL query or blocking readback.
        rec.drawCalls=Number.isFinite(perf.calls)?perf.calls:null;
        rec.triangles=Number.isFinite(perf.tris)?perf.tris:null;
        rec.jsHeapMiB=Number.isFinite(heap)?heap/1048576:null;
        active.frames.push(rec);
      }
    }
    if (elapsed>=TRIAL_MS || active.frames.length>=MAX_FRAMES)
      finish(elapsed>=TRIAL_MS?'complete':'frame-limit');
    else refresh();
  }
  function summary(w) {
    if (!w) return null;
    const frames=w.frames;
    const gaps=stats(frames.map(r=>r.frameGapMs));
    const aliases=new Set();
    for (const row of frames) {
      if (row.scopeAliases) for (const key of Object.keys(row.scopeAliases)) aliases.add(key);
    }
    const ownerKeys=new Set(),callKeys=new Set();
    for (const row of frames) {
      for (const key of Object.keys(row.cpu||{})) if (!aliases.has(key)) ownerKeys.add(key);
      for (const key of Object.keys(row.calls||{})) if (!aliases.has(key)) callKeys.add(key);
    }
    const ownerMeanMs={}, callsPerFrame={}, ownerP95Ms={};
    for (const key of ownerKeys) {
      const sample=stats(frames.map(row=>row.cpu?.[key]||0));
      ownerMeanMs[key]=sample?.mean ?? 0;
      ownerP95Ms[key]=sample?.p95 ?? 0;
    }
    for (const key of callKeys)
      callsPerFrame[key]=round(frames.reduce((n,r)=>n+(r.calls?.[key]||0),0)/frames.length);
    const scales=frames.map(r=>r.scale).filter(Number.isFinite);
    const gpuScene=stats(frames.map(r=>r.gpuMs));
    const gpuPaint=stats(frames.map(r=>r.gpuPaintMs));
    const ticks=stats(frames.map(r=>r.fixedClock?.ticks));
    const bvhQueries=stats(frames.map(r=>r.sourceBVH?.queries));
    const bvhTris=stats(frames.map(r=>r.sourceBVH?.triangleTests));
    const gmwVals=[];
    for (let i=1;i<frames.length;i++) {
      const gap=frames[i].frameGapMs, prevWork=frames[i-1].workMs;
      if (Number.isFinite(gap) && Number.isFinite(prevWork)) gmwVals.push(gap - prevWork);
    }
    const gapMinusWorkMs=stats(gmwVals);
    return {status:frames.length>=MIN_FRAMES?'ok':'too-few-frames',
      frames:frames.length, meta:w.meta, stopReason:w.reason,
      warmupExcludedMs:WARM_MS, pairedScale:w.pairedScale??null,
      frameGapMs:gaps,
      observedFPS:gaps?.mean>0?round(1000/gaps.mean):null,
      medianFPS:gaps?.p50>0?round(1000/gaps.p50):null,
      gameFrameWorkMs:stats(frames.map(r=>r.workMs)),
      gapMinusWorkMs,
      ticks, bvhQueries, bvhTris,
      drawCalls:stats(frames.map(r=>r.drawCalls)),
      triangles:stats(frames.map(r=>r.triangles)),
      jsHeapMiB:stats(frames.map(r=>r.jsHeapMiB)),
      resourcesAtStart:w.resourcesAtStart || null, resourcesAtEnd:w.resourcesAtEnd || null,
      ownerMeanMs,ownerP95Ms,callsPerFrame,
      gpuSceneCommandsMs:gpuScene,gpuPaintCommandsMs:gpuPaint,
      gpuSceneSamples:gpuScene?.n??0,gpuPaintSamples:gpuPaint?.n??0,
      scaleRange:scales.length?[round(Math.min(...scales)),round(Math.max(...scales))]:null};
  }
  function resolutionComparison() {
    // A/B across two FIXED drawing densities, not a hardware-GPU timer.
    const windows={low:{idle:summary(resolutionTrials.low.idle),fire:summary(resolutionTrials.low.fire)},
      high:{idle:summary(resolutionTrials.high.idle),fire:summary(resolutionTrials.high.fire)}};
    const completed=Object.values(windows).flatMap(w=>[w.idle,w.fire]).filter(w=>w?.status==='ok').length;
    if (completed<4)
      return {status:'incomplete',completed,total:4,windows,
        instruction:'Collect idle and continuous fire at both 60% and 100% using the selector.'};
    const cautions=[];
    const origin=windows.low.idle.meta;
    for (const mode of ['low','high']) for (const phase of ['idle','fire']) {
      const w=windows[mode][phase];
      const sample=resolutionTrials[mode][phase], first=resolutionTrials.low.idle;
      if (sample.matchId!==first.matchId || sample.levelId!==first.levelId || sample.rendererId!==first.rendererId)
        cautions.push('Conditions differ: '+mode+'/'+phase+'/match or renderer');
      for (const d of changes(origin,w.meta,SAME_SCENE))
        cautions.push('Conditions differ: '+mode+'/'+phase+'/'+d.field);
      if (w.scaleRange && (w.scaleRange[0]!==w.scaleRange[1] ||
          Math.abs(w.scaleRange[0]-densities[mode])>.015))
        cautions.push('Render density changed: '+mode+'/'+phase);
    }
    const drawConditions=[];
    function differ(field,before,after,pair,expected) {
      drawConditions.push({field,before,after,pair,...(expected!=null?{expected}:{})});
      cautions.push('Conditions differ: '+pair+'/'+field);
    }
    // Idle/fire at a given density must really render the same target.
    // CSS dimensions can stay unchanged across a display-DPR change.
    for (const mode of ['low','high'])
      for (const d of changes(windows[mode].idle.meta,windows[mode].fire.meta,['pixelRatio','drawingBuffer']))
        differ(d.field,d.before,d.after,mode+'/idle-fire');
    // Across densities compare the same phase and normalize only the intended
    // 60% vs 100% factor. Allow one backing pixel for floor/rounding, and
    // 0.002 in effective DPR after normalizing the 3-decimal snapshot.
    const relative=densities.low/densities.high;
    for (const phase of ['idle','fire']) {
      const a=windows.low[phase].meta,b=windows.high[phase].meta,pair='low-high/'+phase;
      const lo=a.drawingBuffer,hi=b.drawingBuffer,expect=hi.map(n=>n*relative);
      if (![...lo,...hi].every(n=>Number.isFinite(n)&&n>0) || hi.some((n,i)=>n<=lo[i]) ||
          lo.some((n,i)=>Math.abs(n-expect[i])>1))
        differ('drawingBuffer',lo,hi,pair);
      if (Number.isFinite(a.pixelRatio) && Number.isFinite(b.pixelRatio) &&
          Math.abs(a.pixelRatio/relative-b.pixelRatio)>.002)
        differ('pixelRatio',a.pixelRatio,b.pixelRatio,pair,round(b.pixelRatio*relative));
    }
    const invalid=cautions.length>0;
    const phases={};
    for (const phase of ['idle','fire']) {
      const low=windows.low[phase],high=windows.high[phase];
      phases[phase]={
        lowFPS:low.observedFPS,highFPS:high.observedFPS,
        highMinusLowFrameGapP50Ms:invalid?null:round(high.frameGapMs.p50-low.frameGapMs.p50),
        highMinusLowFrameGapP95Ms:invalid?null:round(high.frameGapMs.p95-low.frameGapMs.p95),
        highMinusLowGameWorkMeanMs:invalid?null:round(high.gameFrameWorkMs.mean-low.gameFrameWorkMs.mean),
        lowDrawingBuffer:low.meta.drawingBuffer,highDrawingBuffer:high.meta.drawingBuffer
      };
    }
    const diff=phases.fire.highMinusLowFrameGapP50Ms;
    const cpu=phases.fire.highMinusLowGameWorkMeanMs;
    const sensitivity=invalid?'inconclusive':
      diff>=2 && diff>Math.max(1,Math.abs(cpu)*1.5)?'resolution-sensitive':
      Math.abs(diff)<=1?'no-clear-resolution-dependence':'inconclusive';
    return {status:invalid?'conditions-differ':'compared',completed,total:4,
      windows,phases,sensitivity,cautions,drawConditions,
      directlyMeasuredGPU:false,
      limitations:[
        'Resolution sensitivity implicates pixel-dependent rendering/compositing, not verified GPU time.',
        'CPU, browser scheduling, refresh caps, thermal throttling and camera/input differences can confound this experiment.',
        'Keep stage, camera, gunfire, effects, lighting and quality identical across all four windows.'
      ]};
  }
  function comparison() {
    // Read only completed asynchronous WebGL queries; never call gl.finish().
    tracer.pollGpu?.();
    const idle=summary(trials.idle),fire=summary(trials.fire);
    if (!idle || !fire) return {status:'incomplete',active:active?.kind||null,idle,fire,lastAttempt,
      resolutionSweep:resolutionComparison()};
    const conditionChanges=changes(idle.meta,fire.meta);
    const {idle:iw,fire:fw}=trials;
    if (iw.matchId!==fw.matchId) conditionChanges.push({field:'match',before:'idle-match',after:'different-match'});
    if (iw.levelId!==fw.levelId) conditionChanges.push({field:'level',before:'idle-level',after:'different-level'});
    if (iw.rendererId!==fw.rendererId) conditionChanges.push({field:'renderer',before:'idle-renderer',after:'different-renderer'});
    if (iw.resolutionMode!==fw.resolutionMode)
      conditionChanges.push({field:'densityMode',before:iw.resolutionMode??'auto',after:fw.resolutionMode??'auto'});
    const a=idle.scaleRange,b=fire.scaleRange;
    if (a && b && (a[0]!==a[1]||b[0]!==b[1]||a[0]!==b[0]))
      conditionChanges.push({field:'renderScale',before:a,after:b});
    const cautions=conditionChanges.map(d=>'Conditions differ: '+d.field);
    if (idle.status!=='ok'||fire.status!=='ok')
      cautions.push('Insufficient frames');
    if (!idle.gpuSceneCommandsMs || !fire.gpuSceneCommandsMs)
      cautions.push('GPU scene timer is unsupported or has no settled samples');
    if (!idle.gpuPaintCommandsMs || !fire.gpuPaintCommandsMs)
      cautions.push('GPU paint timer is unsupported or has no settled samples');
    if ((idle.meta?.bots || 0) > 0)
      cautions.push('AI bots active (' + idle.meta.bots + '); idle baseline includes bot activity');
    const diff=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?round(a-b):null;
    if (!idle.drawCalls || !fire.drawCalls || !idle.triangles || !fire.triangles)
      cautions.push('Draw counters have missing samples in one or both captures');
    const scopes=new Set([...Object.keys(idle.ownerMeanMs),...Object.keys(fire.ownerMeanMs)]);
    const extra=Object.fromEntries([...scopes].map(k=>[
      k,round((fire.ownerMeanMs[k]||0)-(idle.ownerMeanMs[k]||0))
    ]).sort((a,b)=>b[1]-a[1]));
    const callKeys=new Set([...Object.keys(idle.callsPerFrame),...Object.keys(fire.callsPerFrame)]);
    const callsDelta=Object.fromEntries([...callKeys]
      .map(k=>[k,round((fire.callsPerFrame[k]||0)-(idle.callsPerFrame[k]||0))])
      .filter(([,v])=>v!==null && v!==0)
      .sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]))
      .slice(0,10));
    const conditionsDiffer = conditionChanges.length>0;
    const insufficientFrames = idle.status!=='ok' || fire.status!=='ok';
    const status = conditionsDiffer ? 'conditions-differ' : (insufficientFrames ? 'too-few-frames' : 'compared');
    return {status,
      idle,fire,lastAttempt,conditionChanges,resolutionSweep:resolutionComparison(),
      delta:status==='compared' ? {fps:round(fire.observedFPS-idle.observedFPS),
        medianFrameGapMs:round((fire.frameGapMs?.p50||0)-(idle.frameGapMs?.p50||0)),
        p95FrameGapMs:round((fire.frameGapMs?.p95||0)-(idle.frameGapMs?.p95||0)),
        avgGameFrameWorkMs:round((fire.gameFrameWorkMs?.mean||0)-(idle.gameFrameWorkMs?.mean||0)),
        avgGapMinusWorkMs:diff(fire.gapMinusWorkMs?.mean,idle.gapMinusWorkMs?.mean),
        avgDrawCalls:diff(fire.drawCalls?.mean,idle.drawCalls?.mean),
        avgTriangles:diff(fire.triangles?.mean,idle.triangles?.mean),
        gpuSceneMeanMs:diff(fire.gpuSceneCommandsMs?.mean,idle.gpuSceneCommandsMs?.mean),
        gpuSceneP50Ms:diff(fire.gpuSceneCommandsMs?.p50,idle.gpuSceneCommandsMs?.p50),
        gpuPaintMeanMs:diff(fire.gpuPaintCommandsMs?.mean,idle.gpuPaintCommandsMs?.mean),
        avgTicks:diff(fire.ticks?.mean,idle.ticks?.mean),
        avgBvhQueries:diff(fire.bvhQueries?.mean,idle.bvhQueries?.mean),
        ownerExtraMeanMs:extra,
        ...(Object.keys(callsDelta).length ? { callsDelta } : {})} : null,
      cautions, limitations:[
        'Inclusive timings overlap (e.g. paint-stamp is inside simulation or projectiles). Never add them.',
        'Browser JS wall times may include WebGL driver waiting. GPU command times require extension support.',
        'Observed FPS is calculated from mean requestAnimationFrame start gaps (1000/mean), not photons displayed; medianFPS uses 1000/p50.',
        'Both 6 s trials exclude the first second and hold paired render density when supported.',
        'Normal dynamic resolution resumes between/after captures; these are matched-density measurements.',
        'Human-fired A/B is observational, not a deterministic camera/physics replay.'
      ]};
  }
  const doc=env?.document, ja=(doc?.documentElement?.lang||'ja').toLowerCase().startsWith('ja');
  let bar=null,status=null;
  const reasonText={
    'page-hidden':'画面が非表示','match-changed':'試合が切り替わった','stage-changed':'ステージが切り替わった',
    'renderer-changed':'描画が切り替わった','match-paused':'一時停止','conditions-changed':'計測中に条件が変化',
    'too-few-frames':'フレーム不足','resolution-changed':'解像度設定が変化','interrupted':'収録を中断'
  };
  const fieldLabels={stage:'ステージ',weapon:'武器',actors:'人数',bots:'ボット',matchMode:'ルール',matchState:'試合状態',
    quality:'画質',frameRate:'FPS設定',shadows:'影',bloom:'Bloom',viewport:'表示領域',gpuMode:'GPU計測モード',
    pixelRatio:'描画ピクセル比',drawingBuffer:'描画サイズ',match:'試合',level:'ステージ',renderer:'描画',
    densityMode:'解像度モード',renderScale:'描画倍率'};
  const fmt=v=>Array.isArray(v)?v.join(' × '):v??'—';
  const describe=d=>d ? (ja?fieldLabels[d.field]??d.field:d.field)+': '+fmt(d.before)+' → '+fmt(d.after) : '';
  const onVisibility=()=>{if (doc?.hidden && active) finish('page-hidden');};
  doc?.addEventListener?.('visibilitychange',onVisibility);
  function refresh(force=false) {
    if (!status) return;
    const t=now();
    if (!force && t-lastUI<700) return;
    lastUI=t;
    if (active) {
      status.textContent=(ja?(active.kind==='idle'?'待機':'連射'):'Capturing')+
        ' '+Math.min(6,(t-active.startedAt)/1000).toFixed(1)+'/6s'+
        (active.pairedScale!=null?' | '+Math.round(active.pairedScale*100)+'%':'');
    } else if (lastAttempt && !['complete','frame-limit'].includes(lastAttempt.reason)) {
      const d=lastAttempt.changes?.[0];
      status.textContent=(ja?'今回の収録は未採用: ':'This capture was not used: ')+
        (ja?reasonText[lastAttempt.reason]??lastAttempt.reason:lastAttempt.reason)+
        (d?' | '+describe(d):'')+(ja?'。条件をそろえて再収録。':' Retry with matching conditions.');
    } else if (lockedMode) {
      const sweep=resolutionComparison();
      if (sweep.status==='conditions-differ') {
        const first=sweep.drawConditions?.[0];
        status.textContent=(ja?'解像度計測の条件不一致: ':'Resolution conditions differ: ')+
          (first?describe(first):sweep.cautions[0])+
          (ja?'。条件をそろえて再収録。':' Match the settings and retry.');
        return;
      }
      const pair=resolutionTrials[lockedMode];
      const idle=summary(pair.idle),fire=summary(pair.fire);
      status.textContent=(ja?'解像度':'Density')+' '+Math.round(densities[lockedMode]*100)+
        '% | '+sweep.completed+'/4 | '+(idle?.observedFPS??'?')+
        ' → '+(fire?.observedFPS??'?')+' FPS';
    } else if (trials.idle && trials.fire) {
      const c=comparison();
      if (c.status==='conditions-differ') {
        const first=c.conditionChanges[0];
        status.textContent=(ja?'条件不一致: ':'Conditions differ: ')+describe(first)+
          (c.conditionChanges.length>1?' +'+(c.conditionChanges.length-1):'')+
          (ja?'。そろえて再収録。':' Match the settings and retry.');
      } else if (c.status==='too-few-frames') {
        status.textContent=ja?'フレーム不足（比較無効）':'Too few frames (invalid)';
      } else {
        const a=c.idle,b=c.fire;
        status.textContent=(ja?'待機 ':'Idle ')+(a?.observedFPS??'?')+' → '+
          (ja?'連射 ':'Fire ')+(b?.observedFPS??'?')+' FPS | '+
          round((b?.frameGapMs?.p50||0)-(a?.frameGapMs?.p50||0))+'ms';
      }
    } else status.textContent=notice || (ja?'待機→連射の順に各6秒':'Idle then fire, 6 seconds each');
  }
  // A partial DOM (test hosts, embedded/no-document environments) must not
  // disable the core profiler merely because the optional A/B toolbar cannot
  // mount. Actual browsers expose appendChild on created elements.
  const canMountToolbar = !!(doc?.body && typeof doc.body.appendChild === 'function' &&
    typeof doc.createElement === 'function' &&
    typeof doc.createElement('div').appendChild === 'function');
  if (canMountToolbar) {
    bar=doc.createElement('div');
    bar.id='inkwave-debug-ab-controls';
    bar.style.cssText='position:fixed;top:48px;right:6px;z-index:10001;display:flex;flex-wrap:wrap;gap:5px;max-width:54vw;max-height:calc(100% - 56px);overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;justify-content:flex-end;pointer-events:auto';
    bar.addEventListener('pointerdown',e=>e.stopPropagation());
    const select=doc.createElement('select');
    select.id='inkwave-debug-density';
    select.setAttribute?.('aria-label',ja?'描画解像度の診断':'Render resolution diagnosis');
    select.style.cssText='font:12px sans-serif;padding:7px;background:#20252a;color:#fff;border:1px solid #bbc1c8;border-radius:5px;touch-action:manipulation';
    for (const [value,label] of [
      ['auto',ja?'標準（計測中のみ固定）':'Normal (matched while capturing)'],
      ['low',ja?'診断 60%':'Probe 60%'],
      ['high',ja?'診断 100%':'Probe 100%']]) {
      const option=doc.createElement('option');
      option.value=value;option.textContent=label;select.appendChild(option);
    }
    select.value='auto';
    select.addEventListener('change',()=>{
      if (!setResolution(select.value)) {
        select.value='auto';
        notice=ja?'この環境では固定解像度を使えません':'Fixed render density unavailable';
        refresh(true);
      }
    });
    bar.appendChild(select);
    const lab=doc.createElement('a');
    lab.textContent=ja?'固定条件A/B':'Fixed A/B';lab.target='_blank';lab.rel='noopener';
    lab.href='./profile-lab.html'; // from versioned base, use the active game's canonical sibling
    if (env.location?.href) lab.href=new URL('./profile-lab.html',env.location.href).href;
    lab.style.cssText='font:12px sans-serif;padding:7px;color:white;background:#292d3b';
    lab.title=ja?'オフラインメニューではこのタブ、試合中は別のタブで開く':'Same tab in an offline menu; separate tab during a match';
    lab.addEventListener('click',event=>{lab.target=profileLabLinkTarget(G(),match(),event,env?.parent===env);});
    bar.appendChild(lab);
    if (typeof tracer.setGpuMode === 'function') {
      const gpuSelect=doc.createElement('select');
      gpuSelect.id='inkwave-debug-gpu-mode';
      gpuSelect.setAttribute?.('aria-label',ja?'GPU計測モード':'GPU timing mode');
      gpuSelect.style.cssText='font:12px sans-serif;padding:7px;background:#20252a;color:#fff;border:1px solid #bbc1c8;border-radius:5px;touch-action:manipulation';
      for (const [value,label] of [
        ['whole-frame',ja?'GPU: 全フレーム':'GPU: Whole'],
        ['pass-rotate',ja?'GPU: パス別':'GPU: Pass-rotate']]) {
        const option=doc.createElement('option');
        option.value=value;option.textContent=label;gpuSelect.appendChild(option);
      }
      gpuSelect.value=tracer.gpuMode==='pass-rotate'?'pass-rotate':'whole-frame';
      gpuSelect.addEventListener('change',()=>{
        const ok=typeof probe.setGpuMode==='function'
          ? probe.setGpuMode(gpuSelect.value) : tracer.setGpuMode(gpuSelect.value);
        if (!ok) {
          gpuSelect.value=tracer.gpuMode==='pass-rotate'?'pass-rotate':'whole-frame';
          notice=ja?'GPU計測モードを切り替えられませんでした':'GPU timing mode unavailable';
        } else {
          notice=(ja?'GPU計測: ':'GPU mode: ')+(gpuSelect.value==='pass-rotate'?(ja?'パス別':'pass-rotate'):(ja?'全フレーム':'whole-frame'));
        }
        refresh(true);
      });
      bar.appendChild(gpuSelect);
    }
    for (const [kind,label] of [['idle',ja?'① 待機6秒':'① Idle 6s'],
      ['fire',ja?'② 連射6秒':'② Fire 6s']]) {
      const btn=doc.createElement('button');
      btn.type='button';btn.textContent=label;btn.dataset.debugTrial=kind;
      btn.style.cssText='font:12px sans-serif;padding:7px 8px;background:#20252a;border:1px solid #bbc1c8;border-radius:5px;color:#fff;touch-action:manipulation';
      btn.addEventListener('click',e=>{e.stopPropagation();start(kind);});
      bar.appendChild(btn);
    }
    for (const [set,label] of [['full',ja?'★ 全部まとめて計測（約2分・これだけでOK）':'★ Measure everything (2 min)'],
      ['parts',ja?'③ 自動で内訳（約1分）':'③ Auto breakdown (1 min)'],
      ['deep',ja?'④ インクと待ち時間（約1分）':'④ Ink and waiting (1 min)'],
      ['pace',ja?'⑤ 合図を待たずに描く比較（遊びながら約45秒）':'⑤ Early frame start, while playing (45 s)'],
      ['stall',ja?'⑥ カクつきの内訳（遊びながら約45秒）':'⑥ What the stalls are, while playing (45 s)'],
      ['worker',ja?'⑦ 試合Worker詳細（遊びながら約45秒）':'⑦ Match Worker details (45 s)']]) {
    const breakdown=doc.createElement('button');
    breakdown.type='button';breakdown.dataset.debugBreakdown=set;
    breakdown.textContent=label;
    breakdown.style.cssText='font:12px sans-serif;padding:7px 8px;background:#1f4d3a;border:1px solid #bbc1c8;border-radius:5px;color:#fff;touch-action:manipulation';
    breakdown.addEventListener('click',async e=>{
      e.stopPropagation();
      try {
        const {openBreakdown}=await import('./debug-breakdown.mjs');
        const result=await openBreakdown({set,game,env,world:G()});
        if (result.status==='blocked') { notice=result.reason;refresh(true); }
      } catch (error) { notice=String(error?.message||error).slice(0,120);refresh(true); }
    });
    bar.appendChild(breakdown);
    }
    status=doc.createElement('div');
    status.style.cssText='width:100%;box-sizing:border-box;border-radius:4px;background:rgba(0,0,0,.78);color:#fff;font:11px/1.35 sans-serif;text-align:right;padding:4px';
    bar.appendChild(status);doc.body.appendChild(bar);refresh(true);
  }
  return {start,frame,setResolution,resolutionComparison,comparison,dispose({preserveCompleted=false}={}){
    if (disposed) return;
    disposed=true;active?.hold?.release();active=null;
    doc?.removeEventListener?.('visibilitychange',onVisibility);
    try { releaseScale(); } catch { /* teardown must never block profiler disposal */ }
    if (preserveCompleted && retainedAB) {
      // Preserve completed samples, not a pending arm, its density lock, or its
      // currently attached tracer. No aggregation or GPU polling on suspension.
      retainedAB.completed={identities,trials:{...trials},
        resolutionTrials:{low:{...resolutionTrials.low},high:{...resolutionTrials.high}}};
    }
    trials.idle=trials.fire=null;
    for (const pair of Object.values(resolutionTrials)) pair.idle=pair.fire=null;
    bar?.remove();bar=null;status=null;
  }};
}
