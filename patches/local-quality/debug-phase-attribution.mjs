// Loaded only by the explicitly enabled frame profiler. Durations are elapsed
// CPU-side wall milliseconds, not CPU cycles or GPU completion timestamps.
const round = n => Math.round(n * 1000) / 1000;
const finite = Number.isFinite;
let nextTag = 1;
function windowOf(cap) {
  const data = new Float64Array(cap); let total = 0;
  return {
    add(v) { if (finite(v) && v >= 0) data[total++ % cap] = v; },
    read() {
      const sorted = data.slice(0, Math.min(total, cap)).sort(), n = sorted.length;
      return { n, total, p50:n ? round(sorted[Math.ceil(n*.5)-1]) : null,
        p95:n ? round(sorted[Math.ceil(n*.95)-1]) : null, max:n ? round(sorted[n-1]) : null };
    }
  };
}
function ownDescriptor(obj, name) {
  for (let at=obj; at && at!==Object.prototype; at=Object.getPrototypeOf(at)) {
    const desc=Object.getOwnPropertyDescriptor(at,name);
    if (desc) return [at,desc];
  }
}
// Shadow on an instance, or replace a configurable prototype slot for the
// synchronous scope only. Never call host getters merely to enumerate them.
function intercept(target, key, kind, factory) {
  if (!target) return;
  const pair=ownDescriptor(target,key), own=Object.getOwnPropertyDescriptor(target,key);
  if (!pair || typeof pair[1][kind]!=='function' || own && !own.configurable) return;
  const desc=pair[1], wrapped=factory(desc[kind]);
  try {Object.defineProperty(target,key,{...desc,configurable:true,[kind]:wrapped});} catch { return; }
  return () => {
    if (Object.getOwnPropertyDescriptor(target,key)?.[kind]!==wrapped) return;
    try { if (own) Object.defineProperty(target,key,own); else delete target[key]; } catch { /* replacement owner is no longer configurable */ }
  };
}
const shaderGroup = name => /^(compileShader|linkProgram)$/.test(name) ? 'compileLink' :
  /^(getShaderParameter|getProgramParameter|getActiveUniform|getActiveAttrib|getUniformLocation|getAttribLocation|getShaderInfoLog|getProgramInfoLog)$/.test(name) ? 'reflection' :
  /^(compressedTex(Sub)?Image[23]D|tex(Sub)?Image[23]D)$/.test(name) ? 'textureUpload' : null;

export function createPhaseAttribution(game, {env, now, stride = 16, cap = 120, browserEntry, browserGL}) {
  const series = new Map(), pending=new Map(), subscriptions=[], capabilities={};
  let disposed=false;
  const put=(key,v)=>{if (disposed||!finite(v)||v<0) return; if (!series.has(key)) series.set(key,windowOf(cap)); series.get(key).add(v);};
  const list = prefix => Object.fromEntries([...series].filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k.slice(prefix.length),v.read()]));
  const absolute=t=>finite(env.performance?.timeOrigin) && finite(t) ? env.performance.timeOrigin+t : null;
  let issued=0,lostSamples=0,invalidClockPairs=0,accepted=0,lastWorker=null,lastRender=null;
  let glTarget=null,glUndo=[],glActive=null,glSkipped=0,glWrapped=0;
  function watch(type, callback) {
    const Observer=env.PerformanceObserver;
    if (!Observer?.supportedEntryTypes?.includes(type)) {capabilities[type]='unavailable';return;}
    let obs;
    try {
      obs=new Observer(ls=>{for(const e of ls.getEntries()) callback(e);});
      obs.observe({type}); subscriptions.push(obs);capabilities[type]='observing';
    } catch {obs?.disconnect?.();capabilities[type]='unavailable';}
  }
  watch('gc',e=>{put('gc.duration',e.duration);browserEntry?.('gc',e);});
  watch('long-animation-frame',e=>{
    browserEntry?.('long-animation-frame',e);
    const scripts=e.scripts;
    if (!Array.isArray(scripts)||!scripts.length||!scripts.every(s=>finite(s.forcedStyleAndLayoutDuration))) return;
    put('layout.longFrameScriptForcedStyleLayout',scripts.reduce((n,s)=>n+s.forcedStyleAndLayoutDuration,0));
  });
  const undoAll=a=>{for(let i=a.length-1;i>=0;i--)a[i]();a.length=0;};
  function bindGL(gl) {
    if(glTarget===gl)return;
    undoAll(glUndo);glTarget=gl;glWrapped=glSkipped=0;
    if(!gl) return;
    const seen=new Set();
    for(let at=gl;at && at!==Object.prototype;at=Object.getPrototypeOf(at)) {
      for(const name of Object.getOwnPropertyNames(at)) {
        if(name==='constructor'||seen.has(name))continue;
        seen.add(name);
        const desc=Object.getOwnPropertyDescriptor(at,name);
        if(typeof desc?.value!=='function')continue;
        const group=shaderGroup(name);
        const undo=intercept(gl,name,'value',fn=>function(){
          if(disposed || glTarget!==gl)return fn.apply(this,arguments);
          const row=glActive;
          if(!row&&!group) return fn.apply(this,arguments);
          const top=row && !row.depth;
          if(row)row.depth++;
          const begin=now();
          try{return fn.apply(this,arguments);}finally{
            const end=now(),elapsed=end-begin;
            if(row){row.depth--;row.calls++;if(top)row.apiMs+=elapsed;}
            if(group){put('gl.'+group,elapsed);browserGL?.(group,begin,end);}
          }
        });
        if(undo){glUndo.push(undo);glWrapped++;}else glSkipped++;
      }
    }
  }
  function observeHUD(hud,id,fn,self,args,commonSpan) {
    if(!hud||id%stride!==0)return fn.apply(self,args);
    const undos=[], stats={ms:0,reads:0,writes:0,writeMs:0}, mo=env.MutationObserver;
    let observer=null, observing=false;
    const timed=original=>function() {
      const t=now();try{return original.apply(this,arguments);}finally{stats.ms+=now()-t;stats.reads++;}
    };
    // Synchronous, scope-local, observational: no layout/style reads added.
    for(const [target,keys,kind] of [
      [env.HTMLElement?.prototype,['offsetWidth','offsetHeight','offsetLeft','offsetTop'],'get'],
      [env.Element?.prototype,['clientWidth','clientHeight','scrollWidth','scrollHeight'],'get'],
      [env.Element?.prototype,['getBoundingClientRect','getClientRects'],'value'],
    ]) for(const key of keys){const undo=intercept(target,key,kind,timed);if(undo)undos.push(undo);}
    const readHooks=undos.length;
    // HUD.update is synchronous. Observe only common DOM setters/methods it
    // actually calls; a no-op setter IS an API call but is not a mutation.
    let writeDepth=0;
    for(const [target,keys,kind] of [
      [env.Node?.prototype,['textContent'],'set'],
      [env.Element?.prototype,['className','innerHTML'],'set'],
      [env.Element?.prototype,['setAttribute','removeAttribute','replaceChildren','append','remove'],'value'],
      [env.DOMTokenList?.prototype,['add','remove','toggle','replace'],'value'],
      [env.CSSStyleDeclaration?.prototype,['setProperty','removeProperty'],'value'],
      [env.CSSStyleDeclaration?.prototype,['transform','opacity','display','width','height'],'set'],
    ]) for(const key of keys){
      const undo=intercept(target,key,kind,original=>function(){
        stats.writes++;
        if(writeDepth) return original.apply(this,arguments);
        writeDepth++;const start=now();try{return original.apply(this,arguments);}
        finally{stats.writeMs+=now()-start;writeDepth--;}
      });
      if(undo)undos.push(undo);
    }
    const writeHooks=undos.length-readHooks;
    try{
      if(mo && hud.el) {
        observer=new mo(()=>{});
        for(const el of new Set([hud.el,hud.overLayer].filter(Boolean)))
          observer.observe(el,{attributes:true,childList:true,characterData:true,subtree:true});
        observing=true;
      }
    } catch {observer?.disconnect();observing=false;}
    const begin=now();
    try{return fn.apply(self,args);}finally{
      put('hud.updateCall',now()-begin);
      if(readHooks){put('hud.geometryReadCall',stats.ms);put('hud.geometryReadCount',stats.reads);}
      if(writeHooks){put('hud.domWriteApiCall',stats.writeMs);put('hud.domWriteApiCount',stats.writes);}
      const records=observing?observer.takeRecords().length:null;
      if(observing)put('hud.domMutationRecords',records);
      if(commonSpan) commonSpan.evidence=[
        writeHooks&&'observedDomWriteMs='+round(stats.writeMs), writeHooks&&'writeCalls='+stats.writes,
        readHooks&&'existingGeometryGetterMs='+round(stats.ms), readHooks&&'geometryReads='+stats.reads,
        observing&&'mutationRecords='+records,
      ].filter(Boolean).join('; ');
      observer?.disconnect();undoAll(undos);
    }
  }
  function startPresent(world) {
    const undo=[], row={start:now(),matrixMs:0,matrixCalls:0,createMs:0,createCount:0};
    let depth=0;
    // Only methods actually reached while applying this reply. Exclude
    // recursively nested matrix calls rather than double counting children.
    for(const key of ['updateMatrix','updateMatrixWorld','updateWorldMatrix']){
      const pair=world?.scene && ownDescriptor(world.scene,key);
      const off=pair && intercept(pair[0],key,'value',fn=>function(){
        if(depth) return fn.apply(this,arguments);
        depth++;const t=now();try{return fn.apply(this,arguments);}
        finally{depth--;row.matrixMs+=now()-t;row.matrixCalls++;}
      });
      if(off)undo.push(off);
    }
    row.bound=undo.length;
    return { now,
      phase(name,start){put('present.'+name, now()-start);},
      paintReplay(paint,packet,replay) {
        // Account the real parser and its existing submissions, never a
        // second decode. Only a bounded prefix is timed on very large replies.
        if(!packet.length) return replay(paint,packet);
        const cleanup=[], limit=256;
        let count=0, elapsed=0, nesting=0;
        for(const key of ['_pushQuad','_drawQuads']){
          const undo=intercept(paint,key,'value',fn=>function(){
            if(nesting) return fn.apply(this,arguments);
            nesting++;let start;
            if(++count<=limit)start=now();
            try{return fn.apply(this,arguments);}
            finally{if(start!==undefined)elapsed+=now()-start;nesting--;}
          });
          if(undo)cleanup.push(undo);
        }
        const start=now();
        try{return replay(paint,packet);}finally{
          const wall=now()-start, complete=cleanup.length===2 && count<=limit;
          undoAll(cleanup);put('present.paintDecodeReplay',wall);
          put('present.paintSubmissionCallCount',count);
          put('present.paintReplayCoverageComplete',complete?1:0);
          if(complete){
            put('present.paintSubmission',elapsed);
            put('present.paintWalkerResidual',Math.max(0,wall-elapsed));
          }else if(count)put('present.paintSubmissionObservedPrefix',elapsed);
        }
      },
      created(start){row.createMs+=now()-start;row.createCount++;},
      finish() {
        const dur=now()-row.start;
        undoAll(undo);put('present.total',dur);
        if(row.bound){put('present.matrixUpdate',row.matrixMs);put('present.matrixRootCalls',row.matrixCalls);}
        put('present.newShotOrBomb',row.createMs);put('present.newShotOrBombCount',row.createCount);
      },
    };
  }
  function reset() {
    series.clear();pending.clear();issued=lostSamples=invalidClockPairs=accepted=0;
    lastRender=lastWorker=null;
    for(const obs of subscriptions) obs.takeRecords?.();
  }
  return {
    stampSend(msg, queuedAt) {
      if(++issued%stride!==0)return;
      const tag=nextTag++, t=now();
      if(pending.size>=8){pending.delete(pending.keys().next().value);lostSamples++;}
      // Stamp only a sampled envelope; never transfer buffers differently.
      msg.profilerTag=tag;
      if(finite(queuedAt)) put('worker.mailboxBeforePost',t-queuedAt);
      pending.set(tag,{id:msg.frames.at(-1).id,sent:t,epoch:absolute(t)});
    },
    get awaiting(){return pending.size>0;}, now,
    receive(data, arrival, accessEnd) {
      const v=data?.profilerTimes,p=v && pending.get(v.tag);
      if(!p)return false;pending.delete(v.tag);
      if(p.id!==data.id || !finite(arrival)||!finite(v.service)||v.service<0){lostSamples++;return false;}
      accepted++;
      put('worker.mainDataAccess',accessEnd-arrival);
      put('worker.roundTripToHandler',arrival-p.sent);
      put('worker.handlerToReplyPost',v.service);put('worker.simulation',v.sim);put('worker.replyAssembly',v.pack);
      const endEpoch=absolute(arrival);
      const legs=[['outboundToWorker',finite(p.epoch)&&finite(v.entryEpoch)?v.entryEpoch-p.epoch:null],
        ['inboundToMain',finite(endEpoch)&&finite(v.postEpoch)?endEpoch-v.postEpoch:null]];
      // Either leg must fit inside the measured round trip. Never turn an
      // incomparable/time-rounded negative span into a fictitious zero.
      for(const [key,delta] of legs){
        if(finite(delta) && delta>=0 && delta<=arrival-p.sent+0.001) put('worker.'+key,delta);
        else invalidClockPairs++;
      }
      lastWorker={id:data.id,ticks:data.count,handlerAtMs:round(arrival),dataBytes:(data.atlas?.byteLength||0)+(data.cells?.byteLength||0)};
      return true;
    },
    startPresent,
    bindGL, observeHUD,
    isFrameSample:id=>id%stride===0,
    render(id, fn, self, args){
      if(id%stride!==0 || !glTarget || !glWrapped)return fn.apply(self,args);
      const outer=glActive,row={apiMs:0,calls:0,depth:0};glActive=row;
      const begin=now();
      try{return fn.apply(self,args);} finally{
        const total=now()-begin;glActive=outer;
        put('render.scope',total);put('render.webglCall',row.apiMs);
        put('render.remaining',Math.max(0,total-row.apiMs));put('render.apiCalls',row.calls);
        lastRender={frame:id,atMs:round(begin),cpuMs:round(total),apiMs:round(row.apiMs),apiCalls:row.calls};
      }
    },
    snapshot() {
      const R=game.R,q=R?.q,r=R?.renderer,can=r?.domElement;
      const bloom=typeof R?.bloom?.enabled==='boolean' ? R.bloom.enabled :
        q?.bloom != null ? !!(q.bloom && (R.settings ?? game.settings)?.bloom) : null;
      return {stride,capacity:cap,sampling:{worker:'authoritative-envelope',render:'trace-frame-id',hud:'trace-frame-id',
          skippedHooks:'no-sample'},units:'ms unless count; nearest-rank rolling samples; timer precision may round short spans to zero; inclusive subscopes overlap',
        live:{quality:game.settings?.quality??null, effective:q?{msaa:q.msaa??null,ao:q.ao??null,bloom,paintAtlas:q.paintAtlas??null}:null,
          viewport:[env.innerWidth??null,env.innerHeight??null],devicePixelRatio:env.devicePixelRatio??null,
          renderScale:game.R?.dynScale??null,pixelRatio:r?.getPixelRatio?.()??null,drawingBuffer:[can?.width??null,can?.height??null]},
        worker:{status:accepted?'sampled':issued?'awaiting-sample':'no-step-envelopes',accepted,issued,lostSamples,invalidClockPairs,last:lastWorker,...list('worker.'),
          note:'post to handler includes cloning, transport and scheduling; mainDataAccess is only event.data getter, not browser deserialization; cross-realm legs require valid timeOrigin; sim/assembly are subsets of service'},
        present:{status:series.has('present.total')?'sampled':'no-sampled-presentation',...list('present.'),note:'paintDecodeReplay (nonempty atlas) includes submission; paintWalkerResidual excludes observed submissions only on fully covered replies (up to 256); includes argument reads, loop and wrapper overhead, not engine structured clone; transform/creation subsets overlap parent phases; newShotOrBomb does not cover all engine/JS allocations'},
        render:{status:!glWrapped?'unavailable':series.has('render.scope')?'sampled':'awaiting-sample',...list('render.'),last:lastRender,webglMethods:glWrapped,unwrapped:glSkipped,
          note:'render.scope minus observed core WebGL calls is residual, not pure engine CPU; excludes cached/extension calls, may include driver waits; not GPU execution'},
        shaderTexture:{status:glWrapped?'observing':'unavailable',compileLink:null,reflection:null,textureUpload:null,...list('gl.'),note:'CPU-side API calls while profiler owns context; not GPU compile/upload completion, not retroactive'},
        hud:{status:series.has('hud.updateCall')?'sampled':'no-sampled-update',...list('hud.'),...list('layout.'),longFrameAPI:capabilities['long-animation-frame'],
          note:'updateCall includes model reads/DOM writes; domWriteApiCall times covered synchronous write APIs; records count actual mutations; geometry getters may include forced layout. Long-frame forced style/layout is page-wide, not HUD-only'},
        gc:{status:capabilities.gc,entryDuration:series.get('gc.duration')?.read()??null,exactStopTheWorldMs:null,note:'Observed GC event duration only; no inferred main-thread stop or gap attribution'}};
    },
    reset,dispose(){disposed=true;reset();bindGL(null);for(const obs of subscriptions)obs.disconnect();subscriptions.length=0;},
  };
}
