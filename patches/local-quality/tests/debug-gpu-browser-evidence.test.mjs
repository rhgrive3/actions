import test from 'node:test';
import assert from 'node:assert/strict';
import {createPhaseAttribution} from '../debug-phase-attribution.mjs';
import {createGpuBrowserEvidence} from '../debug-gpu-browser-evidence.mjs';
import {createGpuRenderTimer,installHitchTracer} from '../range-hitch-tracer.mjs';

function fixture({timerExt=true}={}) {
  let time=1,serial=0,active=null,disjoint=false,ready=true,wait='TIMEOUT_EXPIRED';
  const caps={},rows=[], ops=[], issued=[],callbacks=new Map();
  const token={TIME_ELAPSED_EXT:2,GPU_DISJOINT_EXT:3};
  const gl={getExtension(n){assert.equal(n,'EXT_disjoint_timer_query_webgl2');return timerExt?token:null;},
    getParameter(x){assert.equal(x,3);const v=disjoint;disjoint=false;return v;},
    CURRENT_QUERY:7,getQuery(){return active;},QUERY_RESULT_AVAILABLE:4,QUERY_RESULT:5,
    beginQuery(x,q){assert.equal(active,null);active=q;},createQuery(){const q={ops:[]};issued.push(q);return q;},
    endQuery(){assert.ok(active);active=null;},deleteQuery(q){q.deleted=true;},
    getQueryParameter(q,n){if(n===4)return ready;assert.equal(n,5);assert.ok(ready);return q.ops.length*1250000;},
    SYNC_GPU_COMMANDS_COMPLETE:1,TIMEOUT_EXPIRED:2,ALREADY_SIGNALED:3,CONDITION_SATISFIED:4,
    fenceSync(c,f){assert.equal(c,1);assert.equal(f,0);return {};},
    clientWaitSync(h,flags,timeout){assert.equal(flags,0);assert.equal(timeout,0);return gl[wait];},
    deleteSync(h){h.deleted=true;}, texSubImage2D(){cmd('upload');},isContextLost(){return false;},
    finish(){assert.fail('forced GL sync');},flush(){assert.fail('forced flush');},
    compileShader(){assert.fail('unexpected new program');},linkProgram(){assert.fail('unexpected new link');},
  };
  function cmd(v){ops.push(v);active?.ops.push(v);time+=.1;}
  const scene={},camera={},fx={},stage={},player={}, paintScene={}, atlasTarget={}, otherRT={},otherScene={};
  class Renderer {renderBufferDirect(c,s,g,m,o){assert.equal(this,renderer);cmd(o.kind);return 'draw';}
    render(s){cmd(s===paintScene?'atlas':s===otherScene?'offscreen':'main');} }
  let target=null;
  const renderer=Object.assign(new Renderer(),{capabilities:{isWebGL2:true},getContext:()=>gl,getRenderTarget:()=>target,
    shadowMap:{enabled:true,needsUpdate:true,render(lights){cmd(lights.length?'shadows':'no-light');}},
    info:{memory:{textures:7,geometries:3},programs:[1,2]}});
  const tagList=['ao','bloom','grade','screenFx','fxaa'];
  const passes=Object.fromEntries(tagList.map(k=>[k,{enabled:true,render(){cmd(k);}}]));
  const R={renderer,scene,camera,gtao:passes.ao,grade:passes.grade,extraPass:passes.screenFx,bloom:passes.bloom,fxaa:passes.fxaa,
    composer:{passes:Object.values(passes)},render(){
      renderer.shadowMap.render([1]);for(const a of [{kind:'terrain',parent:stage},{kind:'character',parent:player},{kind:'skinned',isSkinnedMesh:true},{kind:'effect',parent:fx}])
        renderer.renderBufferDirect(camera,scene,null,null,a);
      for(const p of R.composer.passes)p.render();
    }};
  const G={actors:[{character:{root:player}}],fx:{root:fx},paint:{renderer,scene:paintScene,rt:atlasTarget},level:{manifest:{id:'unit'}},mode:'menu'};
  const sink={frameId:0,sampled:true,nextId:k=>k+ ++serial,record:r=>rows.push(r),capability:(k,v)=>{caps[k]=v;}};
  const game={_iwDebugTimeline:sink,R,nativeWorld:{display:{group:stage}},_frame(){
    this.R.render();target=atlasTarget;renderer.render(paintScene);
    target=otherRT;renderer.render(otherScene);target=null;gl.texSubImage2D();
  }};
  class O{static supportedEntryTypes=['resource','event','gc','long-animation-frame'];
    constructor(cb){this.cb=cb;}observe({type}){callbacks.set(type,this);}disconnect(){this.dead=true;}takeRecords(){return [];}}
  const env={__G:G,PerformanceObserver:O,performance:{memory:{usedJSHeapSize:123}}},now=()=>time;
  return {env,game,gl,sink,caps,rows,ops,issued,callbacks,renderer,G,now,setTime:v=>{time=v;},
    step:v=>{time+=v;},ready:v=>{ready=v;},disjoint:()=>{disjoint=true;},wait:v=>{wait=v;},
    frame:(tracer)=>{sink.frameId++;time+=16;const t=now();game._frame();tracer.record(t,now()-t,{frameRateHz:60});}};
}

test('all 13 real scope owners are sampled separately without changing work, legacy cadence or quality feed',()=>{
  const f=fixture(),t=installHitchTracer(f.game,{env:f.env,now:f.now,gpuEvery:7});
  const expect={shadow:'shadows',terrainDraw:'terrain',characterDraw:'character',skinnedDraw:'skinned',effectDraw:'effect',
    atlas:'atlas',ao:'ao',bloom:'bloom',grade:'grade',screenFx:'screenFx',fxaa:'fxaa',offscreenScene:'offscreen',textureUpload:'upload'};
  for(let i=0;i<325;i++)f.frame(t);
  const snap=t.snapshot(),e=snap.gpuBrowserEvidence;
  for(const [tag,op] of Object.entries(expect)) {
    assert.ok(e.coverage[tag].submitted>=1,tag);
    assert.equal(e.coverage[tag].submitted,e.coverage[tag].settled,tag);
    assert.ok(f.issued.some(q=>q.ops.length===1 && q.ops[0]===op),tag);
    assert.equal(e.metrics['gpu.detail.'+tag+'.elapsedMs'].p95,1.25,tag);
    const r=f.rows.find(r=>r.kind==='detail.'+tag);assert.equal(r.domain,'gpu');
    assert.equal(r.start,null);assert.equal(r.end,null);assert.equal(r.execution,true);assert.ok(r.frameId>0);
    assert.equal(r.durationMs,1.25);
    const issue=f.rows.find(x=>x.id===r.after?.[0]);assert.equal(issue.kind,'gpu.queryIssueObserved');
    const receipt=f.rows.find(x=>x.after?.[0]===r.id);assert.equal(receipt.kind,'gpu.queryAvailableObserved');
    assert.ok(issue.start<=receipt.start);assert.equal(issue.start,issue.end);assert.equal(receipt.execution,false);
  }
  assert.equal(f.ops.length,325*13);
  assert.equal(snap.gpuStats.shared.submitted,Math.floor(325/7));assert.equal(f.game.R._iwGpuSceneSample.ms,12.5);
  assert.ok(e.recentGpu.every(r=>r.gpuStartMs===null && r.submitObservedMs<=r.resultObservedMs));
  assert.equal(e.recentGpu.length,32);t.dispose();
});

test('legacy reserve independent of pending detail; disjoint poisons both; off keeps legacy cadence',()=>{
  const f=fixture(),drops=[], timer=createGpuRenderTimer(f.renderer,{every:7,maxPending:1,syncByFrameId:true,onDrop:(r,w)=>drops.push([r.tag,w])});
  assert.ok(timer.beginTagged(3,'detail.shadow'));timer.end();assert.ok(timer.begin(7));timer.end();
  assert.equal(timer.beginTagged(10,'detail.shadow'),false);assert.equal(timer.stats('details').droppedPending,1);
  assert.equal(timer.stats().submitted,1);f.ready(false);assert.deepEqual(timer.poll(),[]);
  f.disjoint();assert.deepEqual(timer.poll(),[]);assert.deepEqual(drops,[['detail.shadow','disjoint'],[null,'disjoint']]);
  assert.ok(f.issued.every(q=>q.deleted));timer.dispose();
  delete f.game._iwDebugTimeline;const t=installHitchTracer(f.game,{env:f.env,now:f.now,gpuEvery:7});for(let i=0;i<34;i++)f.frame(t);
  assert.equal(t.snapshot().gpuBrowserEvidence,undefined);assert.equal(t.snapshot().gpuStats.shared.submitted,4);t.dispose();
});

test('zero-timeout fence bounds are not CPU/GPU time, lifecycle disposes pending; unavailable is not zero',()=>{
  const f=fixture({timerExt:false}),c=createGpuBrowserEvidence(f.game,{env:f.env,now:f.now});
  c.resources(f.renderer,1); c.fenceTick(f.gl,1001,53);const initial=f.now();
  f.step(4);c.fenceTick(f.gl,1002,54);f.step(36);f.wait('CONDITION_SATISFIED');c.fenceTick(f.gl,1003,55);
  const s=c.snapshot();assert.deepEqual(s.fence.lastBounds,{frameId:1001,hostIssuedMs:initial,completionNotBeforeMs:initial+4,completionNotAfterMs:initial+40,polls:2,lateObservation:false});
  assert.ok(!f.rows.some(r=>r.partition==='wait'));assert.equal(s.fence.signaled,1);assert.equal(f.caps['gpu.fenceBound'].status,'estimated');
  c.fenceTick(f.gl,1004,106);c.releaseContext();assert.equal(c.snapshot().fence.retired,1);assert.equal(c.snapshot().fence.pending,0);
  c.fenceTick(null,1005,107);assert.equal(f.caps['gpu.fenceBound'].status,'unavailable');assert.equal(s.metrics['gpu.terrainDraw'],undefined);
  c.dispose();
});

test('browser observations carry no URL, names or main CPU partition; window stats vs totals, reset and unsupported',()=>{
  const f=fixture(),c=createGpuBrowserEvidence(f.game,{env:f.env,now:f.now,cap:3});
  c.arm(); const event=f.callbacks.get('event');
  for(let i=1;i<=6;i++)event.cb({getEntries:()=>[{startTime:10,name:'private input',duration:i,processingStart:11,processingEnd:12}]});
  c.browserEntry('long-animation-frame',{startTime:10,duration:60,styleAndLayoutStart:65});
  c.browserEntry('resource',{startTime:10,duration:13,transferSize:0,name:'https://private.test/secret'});
  c.resources(f.renderer,1);f.env.performance.memory.usedJSHeapSize=154;c.resources(f.renderer,62);
  c.glCall('compileLink',12,14);
  const s=c.snapshot(),m=s.metrics['browser.event.durationMs'];
  assert.deepEqual(m,{count:6,sampleCount:3,cumulative:21,mean:3.5,p50:5,p95:6,p99:6,max:6});
  assert.equal(s.heapDeltaBytes,31);assert.equal(s.metrics['browser.resource.disclosedTransferBytes'],undefined);
  assert.equal(s.metrics['browser.loaf.styleStartToEndMs'].max,5);assert.equal(s.metrics['gl.cpu.compileLink.ms'].count,1);
  assert.ok(f.rows.filter(r=>r.track==='browser-observer').every(r=>r.domain==='browser'&&!r.partition));
  assert.ok(!JSON.stringify([s,f.rows]).includes('private'));
  f.setTime(100);c.reset();event.cb({getEntries:()=>[{startTime:5,duration:10}]});assert.deepEqual(c.snapshot().metrics,{});
  c.dispose();assert.equal(event.dead,true);
});

test('wrappers preserve inherited properties, thrown application errors, live replacements, and nested contexts',()=>{
  const f=fixture(),c=createGpuBrowserEvidence(f.game,{env:f.env,now:f.now}),r=f.renderer;
  const timer=createGpuRenderTimer(r,{every:7,syncByFrameId:true,onDrop:c.drop}),old=r.renderBufferDirect;
  const undo=c.hook('terrainDraw',{id:1,gpuFrameId:3},r,timer,()=>f.G);
  assert.notEqual(r.renderBufferDirect,old);undo();assert.equal(r.renderBufferDirect,old);
  assert.equal(Object.hasOwn(r,'renderBufferDirect'),false);
  const sentinel=Error('real draw error'),p=f.game.R.bloom;p.render=()=>{throw sentinel;};
  const u=c.hook('bloom',{id:1,gpuFrameId:3},r,timer,()=>f.G);
  assert.throws(()=>p.render(),ex=>ex===sentinel);assert.equal(c.snapshot().coverage.bloom.failures.incomplete,1);
  const replacement=()=>13;p.render=replacement;u();assert.equal(p.render,replacement);timer.dispose();c.dispose();
});

test('scope that did not submit a draw is a coverage miss, not a GPU zero',()=>{
  const f=fixture(),c=createGpuBrowserEvidence(f.game,{env:f.env,now:f.now}),r=f.renderer;
  r.info.render={calls:0};r.renderBufferDirect=()=>{};
  const timer=createGpuRenderTimer(r,{every:7,syncByFrameId:true,onDrop:c.drop});
  const un=c.hook('terrainDraw',{id:1,gpuFrameId:3},r,timer,()=>f.G);
  r.renderBufferDirect(f.game.R.camera,f.game.R.scene,null,null,{parent:f.game.nativeWorld.display.group});
  un();assert.deepEqual(timer.poll(),[]);assert.equal(c.snapshot().coverage.terrainDraw.failures['no-draw-submitted'],1);
  assert.equal(c.snapshot().metrics['gpu.detail.terrainDraw.elapsedMs'],undefined);
  timer.dispose();c.dispose();
});

test('material is resolved at invocation: standalone and 3 fused effect/grade scopes never share a GPU series',()=>{
  const f=fixture(),c=createGpuBrowserEvidence(f.game,{env:f.env,now:f.now}),r=f.renderer,R=f.game.R;
  c.arm();const timer=createGpuRenderTimer(r,{every:7,syncByFrameId:true,onDrop:c.drop});
  const combo=R._extraGradeOutputMat={}, output=R._extraOutputMat={}, gradeOutput=R._gradeOutputMat={};
  let id=3;
  for(const [tag,desired,mat] of [['screenFx','grade+screenFx+output',combo],['screenFx','screenFx+output',output],
    ['screenFx','screenFx',{}],['grade','grade+output',gradeOutput],['grade','grade',{}]]){
    const p=tag==='grade'?R.grade:R.extraPass;
    const u=c.hook(tag,{id,gpuFrameId:id++},r,timer,()=>f.G);p.material=mat;p.render();u();
    const result=timer.poll()[0];assert.equal(result.tag,'detail.'+desired);c.settled(result);
  }
  assert.equal(c.snapshot().coverage.screenFx.settled,3);
  assert.equal(c.snapshot().coverage.grade.settled,2);
  assert.equal(Object.keys(c.snapshot().metrics).length,5);
  c.reset();assert.deepEqual(c.snapshot().metrics,{});assert.equal(f.caps['gpu.elapsed'].status,'not-sampled');
  timer.dispose();c.dispose();
});
test('a result submitted on a prior common sink cannot leak into a replacement session',()=>{
  const f=fixture(),c=createGpuBrowserEvidence(f.game,{env:f.env,now:f.now});c.arm();
  const previous=c.meta({commonFrameId:11}), nextRows=[];
  f.game._iwDebugTimeline={...f.sink,record:r=>nextRows.push(r)};
  c.settled({ms:1,tag:'detail.ao',meta:previous});
  assert.deepEqual(nextRows,[]);assert.deepEqual(c.snapshot().metrics,{});
  c.dispose();
});

test('sparse stage queries cover a stable list without issuing a second query or silently substituting a missing ordinal',()=>{
  const f=fixture(),c=createGpuBrowserEvidence(f.game,{env:f.env,now:f.now}),r=f.renderer;
  c.arm();const timer=createGpuRenderTimer(r,{every:7,syncByFrameId:true,onDrop:c.drop});
  const objects=Array.from({length:6},(_,i)=>({parent:f.game.nativeWorld.display.group,kind:'piece-'+i}));
  const captured=[];
  function frame(id,list){
    const before=f.issued.length,un=c.hook('terrainDraw',{id,gpuFrameId:id},r,timer,()=>f.G);
    for(const o of list)r.renderBufferDirect(f.game.R.camera,f.game.R.scene,null,null,o);
    un();for(const q of timer.poll())c.settled(q);
    assert.ok(f.issued.length-before<=1);
    if(f.issued.length>before)captured.push(f.issued.at(-1).ops[0]);
  }
  for(let i=0;i<6;i++)frame(i+1,objects);
  assert.deepEqual([...captured].sort(),objects.map(o=>o.kind));
  frame(7,objects);frame(8,[objects[0]]);
  const coverage=c.snapshot().coverage.terrainDraw;
  assert.equal(coverage.submitted,7);assert.equal(coverage.ordinalMisses,1);
  assert.equal(coverage.eligibleInvocations,43);assert.equal(c.snapshot().recentGpu[1].drawOrdinalZeroBased,5);
  timer.dispose();c.dispose();
});

test('fence attempts, polling and terminal handle outcomes reconcile; a bad phone never polls every frame forever',()=>{
  const f=fixture(),c=createGpuBrowserEvidence(f.game,{env:f.env,now:f.now});
  c.fenceTick(f.gl,0,53,false);assert.equal(c.snapshot().fence.issued,0);
  c.fenceTick(f.gl,1,53);for(let i=1;i<=180;i++){f.step(1);c.fenceTick(f.gl,i+1,200+i,false);}
  let x=c.snapshot().fence;
  assert(x.notSignaledPolls>1&&x.notSignaledPolls<6);
  assert.equal(x.issued,1);assert.equal(x.pending,1);assert.equal(x.issuedBalance,0);
  f.step(1001);c.fenceTick(f.gl,200,600,false);x=c.snapshot().fence;
  assert.equal(x.censored,1);assert.equal(x.pending,0);assert.equal(x.signaled,0);assert.equal(x.issuedBalance,0);
  assert.equal(x.lastBounds,null);assert.equal(x.retiredOrFailedReasons['observation-deadline'],1);
  c.fenceTick(f.gl,201,106);f.step(1200);f.wait('CONDITION_SATISFIED');c.fenceTick(f.gl,202,107);
  x=c.snapshot().fence;assert.equal(x.lateSignaled,1);assert.equal(x.signaled,1);assert.equal(x.issuedBalance,0);
  assert.equal(x.lastBounds.lateObservation,true);
  f.gl.fenceSync=()=>null;c.fenceTick(f.gl,203,159);x=c.snapshot().fence;
  assert.equal(x.attempts,3);assert.equal(x.issueFailures,1);assert.equal(x.issued,2);assert.equal(x.issuedBalance,0);
  c.reset();x=c.snapshot().fence;assert.equal(x.issued,0);assert.equal(x.polls,0);assert.deepEqual(x.retiredOrFailedReasons,{});c.dispose();
});

test('Worker-like between-frame atlas executions cover actual paint targets without consuming legacy frame or waiting',()=>{
  const f=fixture(),r=f.renderer,tracer=installHitchTracer(f.game,{env:f.env,now:f.now,gpuEvery:7});
  // Real paint runs the same renderer outside game._frame when a Worker reply
  // is presented. Capture that path without inventing a frame assignment.
  const start=f.issued.length,atlas=f.G.paint;
  atlas.rt={dry:false};const prior=r.getRenderTarget;r.getRenderTarget=()=>atlas.rt;
  r.render(atlas.scene); // outside _frame but still in its owned rAF callback
  assert.equal(f.issued.length,start);
  f.sink.frameId=null;
  r.render({}); // mismatch does not consume a sample
  r.render(atlas.scene);
  assert.equal(f.issued.length,start+1);
  assert.deepEqual(f.issued.at(-1).ops,['atlas']);
  r.getRenderTarget=prior;
  for(let i=0;i<7;i++)f.frame(tracer);
  const snap=tracer.snapshot(),c=snap.gpuBrowserEvidence.coverage.atlasOutsideFrame;
  assert.equal(c.submitted,1);assert.equal(c.settled,1);assert.equal(snap.gpuStats.shared.submitted,1);
  const x=f.rows.find(x=>x.kind==='detail.atlasOutsideFrame');
  assert.equal(x.frameId,undefined);assert.equal(x.start,null);assert.equal(x.durationMs,1.25);
  tracer.dispose();assert.equal(Object.hasOwn(r,'render'),false);
});

test('real existing API call at 246ms is distinguished from a same-length wholly unobserved renderer stall',()=>{
  const run=({driver,focus})=>{
    const f=fixture();f.env.location={search:focus?'?renderTrace=1':''};
    const actual=[];const g=f.gl;
    g.getActiveUniform=()=>{actual.push('reflection');if(driver)f.step(246);};
    g.drawElements=()=>{actual.push('draw');if(focus)f.step(38);};
    const real=function(){g.getActiveUniform();if(!driver)f.step(246);g.drawElements();};
    f.renderer.render=real;
    const p=createPhaseAttribution(f.game,{env:f.env,now:f.now});
    p.bindGL(g);p.render(focus?1:16,()=>f.renderer.render(f.game.R.scene),null,[]);
    const w=p.snapshot().render.attribution.slowFrames[0];
    assert.equal(f.renderer.render,real);
    assert.deepEqual(actual,['reflection','draw']);
    assert.equal(w.elapsedMs,focus?284:246);
    assert.equal(w.unobservedApiCalls,0);
    const row=w.retainedLongest.find(x=>x.kind==='gl.getActiveUniform');
    if(driver){assert.equal(row.durationMs,246);assert.equal(w.maxUnassignedInterval,null);}
    else {
      assert.equal(row,undefined);assert.equal(w.maxUnassignedInterval.end-w.maxUnassignedInterval.start,246);
      assert.match(f.rows.find(x=>x.kind==='render.unassigned').evidence,/cannot identify GC/);
    }
    if(focus)assert.equal(w.retainedLongest.find(x=>x.kind==='gl.drawElements').durationMs,38);
    p.dispose();
  };
  run({driver:true,focus:false});run({driver:false,focus:true});
});

test('default light mode leaves ordinary unsampled frames free of extra render wrappers and preserves unknown cause',()=>{
  const f=fixture(),p=createPhaseAttribution(f.game,{env:f.env,now:f.now});
  const render=f.renderer.render;p.bindGL(f.gl);
  const a=f.now();p.render(1,()=>{assert.equal(f.renderer.render,render);f.step(246);},null,[]);
  p.noteUnsampledRender(1,a,f.now());const d=p.snapshot().render.attribution;
  assert.equal(d.mode,'legacy-stride-pass-and-api');assert.equal(d.slowCount,0);assert.equal(d.unsampledSlowCount,1);
  assert.equal(d.unsampledSlowFrames[0].elapsedMs,246);assert.equal(d.unsampledSlowFrames[0].observedApiMs,null);
  assert.equal(d.unsampledSlowFrames[0].cause,null);p.dispose();
});

test('an elapsed-query result or loss from a previous capture epoch cannot populate new metrics, even if the sink object is reused',()=>{
  const f=fixture(),c=createGpuBrowserEvidence(f.game,{env:f.env,now:f.now});
  f.sink.captureEpoch=0;c.arm();const old=c.meta({commonFrameId:11});
  const attempt={ms:17,tag:'detail.atlas',meta:old};c.settled(attempt);
  assert.equal(c.snapshot().metrics['gpu.detail.atlas.elapsedMs'].count,1);
  f.sink.captureEpoch++;c.settled(attempt);c.drop(attempt,'context-lost');
  assert.deepEqual(c.snapshot().metrics,{});assert.equal(c.snapshot().coverage.atlas.dropped,0);
  const oldAgain=c.meta({commonFrameId:12});c.reset();c.settled({...attempt,meta:oldAgain});
  assert.deepEqual(c.snapshot().metrics,{});c.dispose();
});

test('a 246ms frame is kept as worst evidence even after 40 later moderate hitches',()=>{
  const f=fixture();f.env.location={search:'?renderTrace=1'};const fn=()=>f.step(246),slow=()=>f.step(13);
  const p=createPhaseAttribution(f.game,{env:f.env,now:f.now});
  p.bindGL(f.gl);
  p.render(1,fn,null,[]);for(let i=2;i<=41;i++)p.render(i,slow,null,[]);
  const w=p.snapshot().render.attribution;
  assert.equal(w.slowCount,41);assert.ok(w.slowFrames.length<=6);
  assert.equal(w.slowFrames.find(r=>r.frame===1).elapsedMs,246);
  assert.ok(w.slowFrames.some(r=>r.frame===41));p.dispose();
});
