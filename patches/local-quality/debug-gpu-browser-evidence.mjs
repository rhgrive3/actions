// Optional local diagnostics. Never read pixels, wait on a query, flush, inspect
// shader source, expose URLs or trigger layout. All GPU times are elapsed only.
const F = Number.isFinite;
const fmt = x => Math.round(x*1e5)/1e5;
function distribution(capacity) {
  const values = new Float64Array(capacity);
  let count=0,sum=0,max=-Infinity;
  return {
    add(x) { if(!F(x)||x<0)return; values[count++%capacity]=x; sum+=x; max=Math.max(max,x); },
    read() {
      const n=Math.min(count,capacity), a=values.slice(0,n).sort();
      const q=p=>n?fmt(a[Math.ceil(p*n)-1]):null;
      return {count,sampleCount:n,cumulative:fmt(sum),mean:count?fmt(sum/count):null,
        p50:q(.5),p95:q(.95),p99:q(.99),max:count?fmt(max):null};
    }
  };
}
const DETAIL = Object.freeze(['shadow','terrainDraw','characterDraw','skinnedDraw','effectDraw','atlas',
  'ao','bloom','grade','screenFx','fxaa','offscreenScene','textureUpload']);
// A coprime step visits each ordinal exactly once when the draw list is stable.
function ordinalStep(n) {
  let k=Math.max(1,Math.floor(n*.618));
  for(;k<n;k++){let a=n,b=k;while(b){const r=a%b;a=b;b=r;}if(a===1)return k;}
  return 1;
}
const under = (object,root) => {
  if(!root)return false;
  for(let n=object,i=0;n&&i++<96;n=n.parent) if(n===root)return true;
  return false;
};
function wrap(target,key,eligible,dispatch){
  if(!target)return;
  let original,own,wrapped;
  try {
    own=Object.getOwnPropertyDescriptor(target,key);
    if(own && (!('value' in own) || (!own.writable && !own.configurable)))return;
    original=target[key]; if(typeof original!=='function')return;
    wrapped=function(){
      if(eligible(this,arguments))return dispatch(original,this,arguments);
      return original.apply(this,arguments);
    };
    Object.defineProperty(target,key,own?{...own,value:wrapped}:{value:wrapped,writable:true,configurable:true});
  }catch{return;}
  return ()=>{try{if(Object.getOwnPropertyDescriptor(target,key)?.value!==wrapped)return;
    if(own)Object.defineProperty(target,key,own);else delete target[key];}catch{/* owner retired */}};
}
// Different frames measure different scopes. Never sum them to obtain a frame.
export function createGpuBrowserEvidence(game,{env,now,cap=120}) {
  let series=new Map(), coverage=new Map(), disposed=false;
  let sinkOwner=null;
  let serial=0, fence=null, fenceGL=null, lastBounds=null, observers=[];
  let resetAt=now(), lastHeap=null, firstHeap=null, lastResources=null;
  let recentCount=0, observedElapsed=false;
  const drawRotation=new Map();
  const recent=new Array(32), caps=Object.create(null), fenceCounts={issued:0,signaled:0,expired:0,failed:0,dropped:0};
  const sink=()=>game?._iwDebugTimeline;
  const active=()=>!disposed&&!!sink();
  function syncOwner(){
    const current=sink();if(current===sinkOwner || !current)return;
    if(sinkOwner)reset();sinkOwner=current;
  }
  function add(key,x){
    if(!F(x)||x<0)return;
    let s=series.get(key);if(!s){s=distribution(cap);series.set(key,s);}s.add(x);
  }
  function capability(key,status,reason) {
    if(!active())return;
    if(caps[key]===status+'|'+reason)return;
    caps[key]=status+'|'+reason;
    sink()?.capability?.(key,{status,reason});
  }
  const post=row=>{const s=sink();if(s?.record)s.record(row);};
  function probe(type,callback,opts={}) {
    const O=env?.PerformanceObserver;
    if(!O?.supportedEntryTypes?.includes(type)){capability('browser.'+type,'unavailable','entry type not exposed');return;}
    let ob;
    try {
      ob=new O(entries=>{if(active())for(const e of entries.getEntries())callback(e);});
      ob.observe({type,...opts});observers.push(ob);
      capability('browser.'+type,'not-sampled','observer armed; no qualifying entry yet');
    }catch{ob?.disconnect?.();capability('browser.'+type,'unavailable','cannot subscribe');}
  }
  function browserEntry(type,e){
    if(active())syncOwner();
    if(!active()||!F(e.startTime)||e.startTime<resetAt||!F(e.duration)||e.duration<0)return;
    const start=e.startTime,end=start+e.duration;
    capability('browser.'+type,'measured','browser-reported qualifying entries; not a complete browser trace');
    add('browser.'+type+'.durationMs',e.duration);
    // These can cover waiting, compositor, other scripts and/or our own frame.
    // Not partition evidence for main JS, a GPU wait, or an exclusive phase!
    const record=(kind,a,b)=>{if(F(a)&&F(b)&&b>=a)post({id:sink().nextId('be'),domain:'browser',track:'browser-observer',
      kind,start:a,end:b,clock:'main',basis:'measured',evidence:'browser entry; descriptive, no CPU budget attribution'});};
    if(type==='long-animation-frame'){
      record('browser.longAnimationFrame',start,end);
      if(F(e.styleAndLayoutStart)&&e.styleAndLayoutStart>0&&e.styleAndLayoutStart>=start&&e.styleAndLayoutStart<=end){
        // Includes other rendering work to end of frame; never call this layout duration.
        add('browser.loaf.styleStartToEndMs',end-e.styleAndLayoutStart);
      }
    }else if(type==='gc')record('browser.reportedGC',start,end);
    else if(type==='event'){
      if(F(e.processingStart)&&e.processingStart>=start)add('browser.event.inputDelayMs',e.processingStart-start);
      if(F(e.processingEnd)&&e.processingEnd>=e.processingStart&&F(e.processingStart)){
        add('browser.event.dispatchMs',e.processingEnd-e.processingStart);
        record('browser.event.dispatch',e.processingStart,e.processingEnd);
      }
    }else if(type==='resource'){
      if(F(e.transferSize)&&e.transferSize>0)add('browser.resource.disclosedTransferBytes',e.transferSize);
    }
  }
  let armed=false;
  function arm(){
    if(!active())return;syncOwner();if(armed)return;
    armed=true;
    capability('gpu.elapsed','not-sampled','no valid elapsed sample in this capture');
    capability('gpu.fenceBound','not-sampled','no signaled fence in this capture');
    capability('browser.jsHeapUsed','not-sampled','no heap sample in this capture');
    probe('event', e=>browserEntry('event',e),{durationThreshold:16});
    probe('resource',e=>browserEntry('resource',e)); // No URL/name retained.
    for(const t of ['gc','long-animation-frame'])
      capability('browser.'+t,env.PerformanceObserver?.supportedEntryTypes?.includes(t)?'not-sampled':'unavailable',
        'shared with existing phase observer; only delivered entries are evidence');
    for(const [k,why] of Object.entries({
      'gpu.absolute':'WebGL elapsed query has no portable CPU-aligned GPU endpoints',
      'gpu.queueResidence':'fence observation bounds combine queueing, execution and poll cadence',
      'gpu.skinningOnly':'a skinned draw includes geometry, skinning and fragment work',
      'gpu.shaderCompiler':'compile/link CPU call latency is not GPU or compiler execution duration',
      'browser.compositor':'no compositor thread timestamps exposed to page',
      'browser.layoutTotal':'LoAF and synchronous DOM reads are partial, not a full layout trace',
      'browser.processMemory':'no process/GPU memory byte accounting here; heap counter is non-standard and approximate',
    }))capability(k,'unavailable',why);
  }
  const qualify=(o,k)=>{let v=o.get(k);if(!v){v={targetFrames:0,hookedFrames:0,matchedFrames:0,submitted:0,settled:0,
    dropped:0,failures:{}};o.set(k,v);}return v;};
  function drop(item,why){
    if(!item?.tag?.startsWith('detail.'))return;
    const c=qualify(coverage,item.meta?.targetCategory||item.tag.slice(7));c.dropped++;c.failures[why]=(c.failures[why]||0)+1;
  }
  function meta(rec) {
    const s=sink();if(s)syncOwner();return s?{timelineSink:s,commonFrameId:rec?.commonFrameId??s.frameId,submitId:s.nextId('glsub'),submittedAt:now()}:null;
  }
  function settled(result) {
    if(!active()||!F(result.ms)||result.ms<0)return;
    syncOwner();if(result.meta?.timelineSink && result.meta.timelineSink!==sinkOwner)return;
    const tag=result.tag||'sceneWhole', detail=tag.startsWith('detail.');
    if(detail)qualify(coverage,result.meta?.targetCategory||tag.slice(7)).settled++;
    add('gpu.'+tag+'.elapsedMs',result.ms); observedElapsed=true;
    capability('gpu.elapsed','measured','async disjoint-checked GPU elapsed commands; never a CPU-aligned interval');
    const m=result.meta||{}, where=m.commonFrameId;
    // Query settlement is not the GPU's end and CPU submit isn't the GPU's start.
    const confirmedAt=now(),row={tag,frameId:where??null,drawOrdinalZeroBased:m.drawOrdinalZeroBased??null,submitId:m.submitId??null,submitObservedMs:m.submittedAt??null,
      resultObservedMs:confirmedAt,gpuStartMs:null,gpuEndMs:null,elapsedMs:result.ms};
    recent[recentCount++%32]=row;
    const s=sink(), gpuId=s.nextId('gpu'), anchored=m.submitId && F(m.submittedAt);
    if(anchored)post({id:m.submitId,domain:'main',track:'webgl-observation',kind:'gpu.queryIssueObserved',
      start:m.submittedAt,end:m.submittedAt,frameId:where??undefined,clock:'main',basis:'measured',execution:false,
      evidence:'host begins issuing the elapsed query; lower bound, not GPU start'});
    post({id:gpuId,domain:'gpu',track:'webgl.commands',kind:tag,start:null,end:null,
      durationMs:result.ms,execution:true,after:anchored?[m.submitId]:undefined,frameId:where??undefined,clock:'main',basis:'measured',
      evidence:'elapsed TIME_ELAPSED_EXT only; submit/availability host bounds in gpuBrowserEvidence'});
    post({id:s.nextId('globs'),domain:'main',track:'webgl-observation',kind:'gpu.queryAvailableObserved',
      start:confirmedAt,end:confirmedAt,after:[gpuId],clock:'main',basis:'measured',execution:false,
      evidence:'host observed result availability, upper bound only; no presentation or wait inference'});
  }
  function freeFence(reason){
    if(!fence)return;
    try{fenceGL?.deleteSync?.(fence.handle);}catch{}
    fence=null;
    if(reason)fenceCounts[reason]++;
  }
  function bind(gl){if(gl!==fenceGL){freeFence('dropped');fenceGL=gl;}}
  function pollFence(gl){
    if(!fence||!gl)return;
    if(++fence.polls>180){freeFence('dropped');return;}
    const t=now();let x;
    try{x=gl.clientWaitSync(fence.handle,0,0);}catch{freeFence('failed');return;}
    if(x===gl.TIMEOUT_EXPIRED){fence.low=t;fenceCounts.expired++;return;}
    if(x!==gl.ALREADY_SIGNALED&&x!==gl.CONDITION_SATISFIED){freeFence('failed');return;}
    const upper=now();lastBounds={frameId:fence.frameId,hostIssuedMs:fence.issued,
      completionNotBeforeMs:fence.low,completionNotAfterMs:upper,polls:fence.polls};
    add('gpu.fence.submitToObservedUpperBoundMs',upper-fence.issued);
    add('gpu.fence.completionWindowWidthMs',upper-fence.low);
    capability('gpu.fenceBound','estimated','ordered command completion lies between host observations, not queue wait');
    freeFence('signaled');
  }
  function fenceTick(gl,frameId,id){
    if(!active())return;arm();bind(gl);
    const capable=gl && typeof gl.fenceSync==='function'&&typeof gl.clientWaitSync==='function'&&typeof gl.deleteSync==='function'
      && gl.SYNC_GPU_COMMANDS_COMPLETE!=null && gl.TIMEOUT_EXPIRED!=null;
    if(!capable){capability('gpu.fenceBound','unavailable','WebGL2 fence API unavailable');return;}
    if(fence){pollFence(gl);return;}
    if(id%53!==0)return;
    const t=now();
    try{if(gl.isContextLost?.())return;
      const h=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
      if(h){fence={handle:h,issued:t,low:t,frameId:frameId??null,polls:0};fenceCounts.issued++;}
      else fenceCounts.failed++;
    }catch{fenceCounts.failed++;}
  }
  function resources(renderer,frame) {
    if(!active()||frame%61!==1)return;
    arm();
    const i=renderer?.info||{}, mem=i.memory||{}, keys={geometries:mem.geometries,textures:mem.textures,programs:i.programs?.length};
    const counts={}; for(const [k,v] of Object.entries(keys)){if(F(v)){add('render.resource.'+k,v);counts[k]=v;}}
    if(Object.keys(counts).length)lastResources=counts;
    let heap;
    try{heap=env.performance?.memory?.usedJSHeapSize;}catch{}
    if(F(heap)&&heap>=0){firstHeap??=heap;lastHeap=heap;add('browser.jsHeapUsedBytes',heap);
      capability('browser.jsHeapUsed','estimated','performance.memory.usedJSHeapSize; rounded and possibly shared across realms');}
    else capability('browser.jsHeapUsed','unavailable','nonstandard heap estimate not exposed');
  }
  const select=(id,legacyStride)=>active() && id%17===3 && id%legacyStride!==0 ? DETAIL[serial++%DETAIL.length] : null;
  function hook(tag,rec,renderer,timer,world) {
    if(!tag||!active())return null;
    const c=qualify(coverage,tag);c.targetFrames++;
    if(!timer||!renderer||timer.status==='unsupported'||timer.status==='context-lost')return null;
    let seen=false, eligible=true, eligibleCount=0;
    const isDraw=tag.endsWith('Draw'), prev=isDraw?drawRotation.get(tag):null;
    // Only a sparse dedicated draw slot walks matching submissions, *during*
    // actual traversal. No second scene walk, new render, or extra timer query.
    const prior=prev?.total||0, cycle=prev?.cycle||0, wanted=prior?cycle*ordinalStep(prior)%prior:0;
    const undos=[];
    const intercept=(o,k,when,label=()=>tag)=>{
      const un=wrap(o,k,(receiver,args)=>{
        if(!eligible||(!isDraw&&seen)||!when(receiver,args))return false;
        if(!isDraw)return true;
        const i=eligibleCount++;return !seen && i===wanted;
      },(fn,self,args)=>{
        seen=true;c.matchedFrames++;
        const started=timer.beginTagged(rec.gpuFrameId,'detail.'+label(),{id:rec.id,...meta(rec),targetCategory:tag,drawOrdinalZeroBased:isDraw?wanted:null});
        if(!started){drop({tag:'detail.'+tag},'not-admitted');return fn.apply(self,args);}
        c.submitted++;
        // A Three draw can bail out before submission (culled group, empty range,
        // disabled light). For single draws and shadow calls only, its existing
        // counter is monotone across this scope; no extra GL queries required.
        const checked=tag==='shadow'||tag.endsWith('Draw');
        const before=checked?renderer.info?.render?.calls:null;
        let done=false,reason='incomplete';
        try{const result=fn.apply(self,args);
          if(F(before)&&F(renderer.info?.render?.calls)&&renderer.info.render.calls===before)reason='no-draw-submitted';
          else done=true;
          return result;
        }finally{timer.end(done,reason);}
      });
      if(un)undos.push(un);
    };
    const R=game.R||{}, composer=R.composer;
    if(['ao','bloom','grade','screenFx','fxaa'].includes(tag)){
      const p=R[({ao:'gtao',screenFx:'extraPass'})[tag]||tag];
      if(composer?.passes?.includes(p))intercept(p,'render',()=>p.enabled!==false,()=>{
        // The renderer may fuse grading, screen effects, and output inside
        // render(); label the *active material at invocation*, not the slot.
        if(tag==='grade' && R._gradeOutputMat!=null && p.material===R._gradeOutputMat)return 'grade+output';
        if(tag==='screenFx' && R._extraGradeOutputMat!=null && p.material===R._extraGradeOutputMat)return 'grade+screenFx+output';
        if(tag==='screenFx' && R._extraOutputMat!=null && p.material===R._extraOutputMat)return 'screenFx+output';
        return tag;
      });
    }else if(tag==='shadow'){
      const s=renderer.shadowMap;intercept(s,'render',(_,a)=>s.enabled && (s.autoUpdate||s.needsUpdate)&&a[0]?.length>0);
    }else if(tag==='atlas'||tag==='offscreenScene'){
      if(typeof renderer.getRenderTarget==='function')intercept(renderer,'render',(_,a)=>{
        const target=renderer.getRenderTarget(), p=world()?.paint;
        if(tag==='atlas')return !!target&&p?.renderer===renderer&&target===p.rt&&a[0]===p.scene;
        return !!target && !(p?.rt===target) && a[0]!==R.scene; // an offscreen scene submission, not an exclusive pass total
      });
    }else if(tag==='textureUpload'){
      const gl=timer.context;
      for(const k of ['texImage2D','texImage3D','texSubImage2D','texSubImage3D','compressedTexImage2D','compressedTexImage3D','compressedTexSubImage2D','compressedTexSubImage3D'])
        intercept(gl,k,()=>true);
    }else{
      // WebGLRenderer.renderBufferDirect(camera,scene,geometry,material,object,group).
      // Match ownership, not display object names; count exactly one draw-group submission.
      const G=world()||{};
      const stage=game.nativeWorld?.display?.group||null,fx=G.fx?.root;
      const actors=tag==='characterDraw'?new Set((G.actors||[]).map(a=>a?.character?.root).filter(Boolean)):null;
      intercept(renderer,'renderBufferDirect',(_,args)=>{
        const o=args[4];if(!o||args[1]!==R.scene || args[0]!==R.camera)return false; // exclude shadow/secondary cameras
        if(tag==='terrainDraw')return o===game.levelMesh || o===game.grateMesh || under(o,stage);
        if(tag==='effectDraw')return under(o,fx);
        if(tag==='skinnedDraw')return o.isSkinnedMesh===true;
        if(actors)for(let n=o,d=0;n&&d++<96;n=n.parent)if(actors.has(n))return true;
        return false;
      });
    }
    if(undos.length)c.hookedFrames++;
    return ()=>{
      eligible=false;for(let i=undos.length-1;i>=0;--i)undos[i]();
      if(isDraw){
        c.eligibleInvocations=(c.eligibleInvocations||0)+eligibleCount;
        c.lastEligibleCount=eligibleCount;c.lastRequestedOrdinal=wanted;
        // A changed owner/count can remove the requested index: do not silently
        // take a different draw and pretend the intended one was measured.
        if(eligibleCount&&wanted>=eligibleCount)c.ordinalMisses=(c.ordinalMisses||0)+1;
        drawRotation.set(tag,{total:eligibleCount,cycle:eligibleCount===prior?cycle+1:1});
      }
    };
  }
  function reset(){
    freeFence();series.clear();coverage.clear();drawRotation.clear();serial=recentCount=0;recent.fill(undefined);observedElapsed=false;lastBounds=null;
    firstHeap=lastHeap=lastResources=null;resetAt=now();
    for(const k of Object.keys(fenceCounts))fenceCounts[k]=0;
    for(const ob of observers){ob.takeRecords?.();ob.disconnect?.();}
    observers=[];armed=false;for(const key of Object.keys(caps))delete caps[key];
  }
  return {enabled:active,arm,resources,select,hook,meta,settled,drop,fenceTick,available(status){
    if(status!=='sampling') {observedElapsed=false;capability('gpu.elapsed','unavailable',String(status));}
    else if(!observedElapsed)capability('gpu.elapsed','not-sampled','awaiting first async result');
  }, releaseContext(){freeFence('dropped');fenceGL=null;observedElapsed=false;}, browserEntry,
    glCall(group,a,b){
      if(!active()||!F(a)||!F(b)||b<a)return;
      add('gl.cpu.'+group+'.ms',b-a);
      const s=sink();if(s.sampled && (group==='compileLink'||group==='textureUpload'))post({id:s.nextId('glapi'),domain:'main',track:'gl-api',kind:group,
        start:a,end:b,clock:'main',frameId:s.frameId,basis:'measured',evidence:'host API call; elapsed CPU wall, not GPU execution or driver compilation'});
    },reset,
    snapshot(){
      if(!active())return undefined;
      arm();
      return {schema:1,scope:'GPU elapsed per single sampled scope; not a synchronized GPU clock. Different frames, draws and inclusive passes must not be added.',
        statistics:'mean/max/count/cumulative since reset; percentiles nearest rank over last '+cap+' samples. Count/bytes gauges not durations.',
        coverage:Object.fromEntries(DETAIL.map(k=>[k,coverage.get(k)||{targetFrames:0,hookedFrames:0,matchedFrames:0,submitted:0,settled:0,dropped:0,failures:{}}])),
        metrics:Object.fromEntries([...series].map(([k,v])=>[k,v.read()])),recentGpu:Array.from({length:Math.min(recentCount,32)},(_,i)=>recent[(Math.max(recentCount-32,0)+i)%32]),fence:{...fenceCounts,pending:fence?1:0,lastBounds},
        resourceCounts:lastResources,heapDeltaBytes:firstHeap!=null&&lastHeap!=null?lastHeap-firstHeap:null,
        limitations:'One rotating qualifying draw or first atlas/upload rather than all category GPU cost. Draw ordinal is zero-based; unstable lists can miss the requested ordinal. GPU driver compiler, scanout and queue residence are unavailable; fence window/coarse heap are estimates. Event entries thresholded; resources may hide transfer sizes. Buffer/program totals come from renderer.info, not device bytes.'};
    },
    dispose(){disposed=true;freeFence();for(const ob of observers)ob.disconnect?.();observers=[];}
  };
}
