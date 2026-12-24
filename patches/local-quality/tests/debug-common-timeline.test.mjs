import assert from 'node:assert/strict';
import test from 'node:test';
import { createDebugTimeline, durationStats, instrumentFrameDriver, partitionFrame, packTimelineForCopy, expandTimelineEvents } from '../debug-common-timeline.mjs';
import { PlatformFrameDriver } from '../platform-lifecycle.mjs';

const e=(id,start,end,extra={})=>({id,domain:'main',track:'main',kind:id,clock:'main',start,end,basis:'measured',partition:'frame',...extra});
test('true zero and missing statistics differ; nearest-rank and total computed once from actual samples',()=>{
  assert.deepEqual(durationStats([undefined,null,NaN]),{samples:0,meanMs:null,p50Ms:null,p95Ms:null,p99Ms:null,maxMs:null,totalMs:null});
  assert.deepEqual(durationStats([1,3,7,0]),{samples:4,meanMs:2.75,p50Ms:1,p95Ms:7,p99Ms:7,maxMs:7,totalMs:11});
});
test('partitions conserve the interval without subtracting GPU, Worker, estimated or unproven waiting',()=>{
  const x=partitionFrame(0,20,[e('a',1,8),e('b',2,4),e('t',6,10,{partition:'outside'}),e('wait',8,13,{partition:'wait',blocking:true,evidence:'blocking source bracket'}),e('async',13,19,{partition:'wait',evidence:'nonblocking RAF request in flight'}),e('g',1,14,{domain:'gpu'}),e('w',0,20,{domain:'worker'}),e('est',13,17,{basis:'estimated'})]);
  assert.deepEqual([x.intervalMs,x.mainCallbackWallMs,x.outsideCallbackWallMs,x.confirmedWaitMs,x.unattributedMs,x.balanceErrorMs],[20,7,2,3,8,0]);
  assert.equal(partitionFrame(0,20,[]).confirmedWaitMs,null);
  assert.equal(partitionFrame(0,20,[e('realzero',3,3)]).mainCallbackWallMs,0);
});
test('random interval unions agree with independent unit occupancy oracle across 120 frames',()=>{
  let seed=1;const rand=()=>((seed=(1664525*seed+1013904223)>>>0)%53);
  for(let n=0;n<120;n++){const events=Array.from({length:30},(_,i)=>{let a=rand(),b=rand();return e(String(i),Math.min(a,b),Math.max(a,b),{partition:['outside','frame','wait'][rand()%3],blocking:true,evidence:'synchronous bracket'});});
    const bins=[0,0,0,0],keys=['frame','outside','wait'];for(let i=0;i<53;i++){const hit=keys.findIndex(k=>events.some(s=>s.partition===k&&s.start<=i&&s.end>=i+1));bins[hit<0?3:hit]++;}
    const x=partitionFrame(0,53,events);assert.deepEqual([x.mainCallbackWallMs??0,x.outsideCallbackWallMs??0,x.confirmedWaitMs??0,x.unattributedMs],bins);assert.equal(x.balanceErrorMs,0);}
});
test('uncalibrated worker duration survives; offset calibration frozen per accepted span, GPU time stays unlocated',()=>{
  const s=createDebugTimeline();const w=(id,a,b)=>e(id,a,b,{clock:'worker-1',domain:'worker',track:'match',execution:true,partition:null});
  s.record(w('old',0,2));s.clock('worker-1',{offsetMs:10,errorMs:1,method:'ping',samples:4});s.record(w('w',0,6));s.record(e('main',11,15));
  s.clock('worker-1',{offsetMs:200,errorMs:2});s.record(w('w2',0,1));
  s.record(e('gpu',null,null,{domain:'gpu',clock:'gpu',track:'gpu-command',partition:null,execution:true,durationMs:4}));
  s.record(e('missing',null,null,{basis:'unavailable'}));
  const r=s.report(), rows=Object.fromEntries(r.events.map(x=>[x.id,x]));
  assert.equal(rows.old.mainStart,null);assert.equal(rows.old.ms,2);
  assert.equal(rows.w.mainStart,10);assert.equal(rows.w2.mainStart,200);
  assert.equal(rows.gpu.ms,4);assert.equal(rows.gpu.mainStart,null);assert.equal(rows.missing.ms,null);
  const pair=r.parallel.observedPairs.find(p=>p.tracks.includes('worker:match'));assert.equal(pair.minMs,4);assert.equal(pair.maxMs,4);assert.ok(!r.parallel.observedPairs.some(p=>p.tracks.includes('gpu:gpu-command')));
});
test('exclusive time subtracts interval union of observed direct children only; cross-thread parents do not count',()=>{
  const s=createDebugTimeline();s.record(e('a',0,10));s.record(e('b',1,8,{parentId:'a'}));s.record(e('c',2,6,{parentId:'a'}));s.record(e('w',0,10,{domain:'worker',parentId:'a'}));s.record(e('async',0,30,{track:'game-async',execution:false,partition:null}));const a=s.report().aggregates.find(x=>x.kind==='a');
  assert.equal(a.inclusive.totalMs,10);assert.equal(a.exclusiveOfObservedChildren.totalMs,3);assert.equal(s.report().aggregates.find(x=>x.kind==='async').exclusiveOfObservedChildren.samples,0);
});
test('causal proof never bridges absent, reversed, uncertain or cyclic edges',()=>{
  const s=createDebugTimeline();s.clock('w',{offsetMs:0,errorMs:2});
  s.record(e('first',0,2));s.record(e('next',3,7,{after:['first','unknown']}));s.record(e('w',7,9,{clock:'w',domain:'worker',after:['next']}));s.record(e('bad',0,1,{after:['next']}));
  const c=s.report().causal;assert.deepEqual(c.eventIds,['first','next']);assert.equal(c.durationMs,6);assert.equal(c.audit.missing,1);assert.equal(c.audit.reversed,1);assert.equal(c.audit.ambiguousOrder,1);assert.equal(c.complete,false);
  s.record(e('c1',8,8,{after:['c2']}));s.record(e('c2',8,8,{after:['c1']}));assert.equal(s.report().causal.durationMs,null);assert.equal(s.report().causal.audit.cyclic,2);
});
test('anomaly preserves preceding/following callbacks across ring rotation; delayed Worker results obey trigger IDs',()=>{
  let t=0;const s=createDebugTimeline({now:()=>t,eventLimit:8,frameLimit:4,anomalyMs:20,anomalyEventLimit:16,mode:'light'});
  for(const start of [0,10,20,60,70,80,90,100,110,120]){t=start;const c=s.beginFrame(t);t+=2;s.endFrame(c);}
  s.record(e('late',null,null,{frameId:3,domain:'gpu',clock:'gpu',durationMs:4}));
  for(let i=0;i<12;i++)s.record(e('fill'+i,160+i,161+i));
  const r=s.report(),a=r.anomalies[0];assert.equal(a.frameId,3);assert.deepEqual(a.range,[1,5]);assert.equal(a.postWindowComplete,true);assert.ok(a.events.find(e=>e.id==='late'));assert.ok(a.events.find(e=>e.frameId===1));assert.ok(a.events.find(e=>e.frameId===5));assert.equal(r.events.length,8);assert.ok(r.coverage.recordsOverwritten>=14);assert.equal(r.budgets.at(-1).mainCallbackWallMs,2);
});
test('bounded input, distinct sample groups, duplicate IDs and invalid negative errors',()=>{
  const s=createDebugTimeline();assert.equal(s.record(e('a',3,2)),false);assert.equal(s.record(e('a',1,2)),'a');assert.equal(s.record(e('a',3,4)),false);assert.equal(s.record(e('b',2,4,{uncertaintyMs:-1})),false);
  assert.equal(s.capability('gc',{status:'unavailable',reason:'no observer'}),true);assert.equal(s.report().coverage.rejected,3);
  s.setComparisonReader(()=>({status:'verified'}));assert.deepEqual(s.report().comparison,{status:'verified'});s.setComparisonReader(null);assert.equal(s.report().comparison,undefined);
});
test('real PlatformFrameDriver deterministic schedule identical OFF/ON/despite disposal with pending timer',()=>{
  const run=on=>{
    let t=0,seq=0;const queue=[],delivered=[];const env={performance:{now:()=>t},Date:{now:()=>t},document:{hidden:false},
      requestAnimationFrame:fn=>{let id=++seq;queue.push({id,t:t+4,run:()=>fn(t)});return id;},
      setTimeout:(fn,wait)=>{let id=++seq;queue.push({id,t:t+wait,run:fn});return id;},clearTimeout(){},cancelAnimationFrame(){}};
    const owner={env,active:true,focused:true,subscribe(){return ()=>{};}};
    const d=new PlatformFrameDriver(owner,(dt,elapsed,stamp)=>{delivered.push([dt,elapsed,stamp]);t+=3;},()=>{},()=>60);
    const s=createDebugTimeline({now:()=>t}), original=d._callback;let restore=on?instrumentFrameDriver(d,s):()=>{};
    d.start();for(let i=0;i<18;i++){let o=queue.shift();t=o.t;o.run();if(i===10){restore();restore=()=>{};}}
    assert.equal(d._callback,original);assert.equal(d.env,env);return {delivered,r:s.report()};
  };
  const off=run(false),on=run(true);assert.deepEqual(on.delivered,off.delivered);assert.equal(off.r.events.length,0);
  for(const k of ['raf.request','raf.callback','raf.pending','fps.timer.pending','fps.timer.callback','fps.scheduleNext'])assert.ok(on.r.events.some(e=>e.kind===k),k);
  assert.ok(on.r.budgets.every(f=>f.balanceErrorMs===0&&f.confirmedWaitMs===null));assert.ok(on.r.budgets.some(f=>f.unattributedMs>5));
});

test('single JSON Copy compact table round-trips all fields, out-of-ring anomaly rows and null/true-zero',()=>{
  let t=0;const s=createDebugTimeline({now:()=>t,eventLimit:12,anomalyMs:8});s.clock('w',{offsetMs:-2.5,errorMs:0.4});
  for(let frame=0;frame<35;frame++){
    const f=s.beginFrame(t);s.record(e(s.nextId('local'),t,t+1,{kind:'game.step',frameId:f.id,parentId:f.span,stepId:frame,taskId:'task',evidence:'same evidence'}));
    s.record(e(s.nextId('worker'),t,t+1.5,{domain:'worker',clock:'w',track:'match',after:[f.span],execution:true,uncertaintyMs:0.1}));
    t+=2;s.endFrame(f);t+=frame===5?10:3;
  }
  s.record(e('no-sample',null,null,{basis:'unavailable'}));s.record(e('elapsed-zero',null,null,{domain:'gpu',clock:null,durationMs:0}));
  const raw=s.report(),packed=JSON.parse(JSON.stringify(packTimelineForCopy(raw)));
  assert.ok(packed.eventTable.rows.length>packed.eventTable.activeCount,'anomaly window held outside the active ring');
  assert.deepEqual(expandTimelineEvents(packed),JSON.parse(JSON.stringify(raw)));
  assert.ok(JSON.stringify(packed).length<JSON.stringify(raw).length);
});

test('unknown clocks never compare across Worker realms; nonexecuting/unknown-clock child never subtracts from occupied CPU',()=>{
 const s=createDebugTimeline();
 s.record(e('one',0,1,{domain:'worker',track:'w1',clock:null,execution:true}));
 s.record(e('two',2,4,{domain:'worker',track:'w2',clock:null,execution:true,after:['one']}));
 s.record(e('root',0,10,{execution:true}));
 s.record(e('async',2,8,{execution:false,parentId:'root',partition:null}));
 s.record(e('uncal',1,9,{clock:null,execution:true,parentId:'root'}));
 const r=s.report();assert.equal(r.causal.durationMs,null);assert.equal(r.causal.audit.unplaced,1);
 assert.equal(r.aggregates.find(x=>x.kind==='root').exclusiveOfObservedChildren.totalMs,10);
});

test('async asset envelope is never a parallel execution track, including older producers without execution flag',()=>{
 const s=createDebugTimeline();s.record(e('raf',0,4));
 s.record(e('source',0,15,{track:'worker:native-source',partition:'outside'}));
 assert.deepEqual(s.report().parallel.observedPairs,[]);
});

test('reset discards prior realm calibration; old callback registration cannot add wait spanning epochs',()=>{
 let t=0,cb;const env={performance:{now:()=>t},Date:{now:()=>t},document:{hidden:false},requestAnimationFrame(f){cb=f;return 2;},cancelAnimationFrame(){}};
 const owner={env,focused:true,active:true,subscribe:()=>()=>{}},d=new PlatformFrameDriver(owner,()=>{t+=2;});
 const s=createDebugTimeline({now:()=>t});s.clock('w',{offsetMs:5,errorMs:1});const release=instrumentFrameDriver(d,s);
 d.start();const old=s.captureEpoch;s.reset();assert.notEqual(old,s.captureEpoch);t=30;cb(t);
 const r=s.report();assert.deepEqual(r.clocks,{});assert.ok(!r.events.some(e=>e.kind==='raf.pending'));assert.equal(r.coverage.capabilities['raf.driver'].lastUpdatedEpoch,old);
 release();d.dispose();
});

test('retained external driver/host wrappers stay transparent after disposal; obsolete disposal cannot affect replacement',()=>{
 let t=0,reads=0,cb,timerCb,frames=0;
 const env={performance:{now:()=>t},Date:{now:()=>t},document:{hidden:false},requestAnimationFrame(f){cb=f;return 1;},cancelAnimationFrame(){},setTimeout(f){timerCb=f;return 2;},clearTimeout(){}};
 const d=new PlatformFrameDriver({env,active:true,focused:true,subscribe:()=>()=>{}},()=>{frames++;},()=>{},()=>60);
 const old=createDebugTimeline({now:()=>{reads++;return t;}}),current=createDebugTimeline({now:()=>t});
 const first=instrumentFrameDriver(d,old),captured=d._callback,oldView=d.env,oldSchedule=d._scheduleNext,oldReset=d.reset;
 const external=d._callback=function(...a){return captured.apply(this,a);};
 first();const n=reads,c=old.report().coverage.accepted;
 d.start();t=22;cb(t);oldSchedule.call(d,22);oldReset.call(d,'fixture');oldView.requestAnimationFrame(()=>{});oldView.cancelAnimationFrame(1);oldView.setTimeout(()=>{},2);oldView.clearTimeout(2);timerCb();
 assert.equal(reads,n);assert.equal(old.report().coverage.accepted,c);assert.ok(frames>=1);assert.equal(d._callback,external);
 const second=instrumentFrameDriver(d,current);const replacement=instrumentFrameDriver(d,createDebugTimeline({now:()=>t}));
 second();first();replacement();assert.equal(d.env,env);assert.equal(d._callback,external);d.dispose();
});

test('rAF delivered with no game frame is not a measured cap skip or a displayed frame',()=>{
 let t=0;const s=createDebugTimeline({now:()=>t});for(const outcome of [null,'game','skip',null]){const f=s.beginFrame(t);if(outcome==='game')s.markGameFrameReported();if(outcome==='skip')s.markSkip();t++;s.endFrame(f);t+=5;}
 const v=s.report();assert.deepEqual(v.budgets.map(f=>f.disposition),['no-game-frame-report','game-frame-reported','explicit-cap-skip']);assert.equal(v.scheduler.reportedSkipped,1);
});

test('copy costs appear exactly once on the next copy and never retroactively inflate the first',async()=>{
 const {createFrameTimingProbe}=await import('../range-frame-profiler.mjs');let t=4;
 const p=createFrameTimingProbe({game:{_frame(){}},env:{},now:()=>t++});try{
 const first=expandTimelineEvents(JSON.parse(p.report()).commonTimeline);
 assert.equal(first.events.filter(e=>e.kind==='profiler.export').length,0);
 const second=expandTimelineEvents(JSON.parse(p.report()).commonTimeline);
 const rows=second.events.filter(e=>e.kind==='profiler.export');assert.equal(rows.length,1);assert.equal(rows[0].partition,'outside');assert.ok(rows[0].ms>0);
 }finally{p.dispose();await p.ready;}
});

test('production asynchronous simulation-debt drain contributes to actual inter-callback work once',async()=>{
 const {createFrameTimingProbe}=await import('../range-frame-profiler.mjs');let t=0;const game={_frame(){}};
 const p=createFrameTimingProbe({game,env:{},now:()=>t});try{const s=game._iwDebugTimeline;
 const f=s.beginFrame(0);t=3;s.endFrame(f);p.recordDebtSlice('timer',5,9,2,.04,.01);
 t=16;s.beginFrame(t);const b=s.report().budgets[0];
 assert.equal(b.mainCallbackWallMs,3);assert.equal(b.outsideCallbackWallMs,4);assert.equal(b.unattributedMs,9);assert.equal(b.balanceErrorMs,0);
 }finally{p.dispose();await p.ready;}
});

test('measured capability evidence does not outlive the capture; stable attachment and API absence remain',()=>{
  const s=createDebugTimeline({now:()=>100});
  s.capability('worker:match',{status:'measured',reason:'sampled prior envelope'});
  s.capability('worker:match-clock',{status:'estimated',reason:'prior bounded fit'});
  s.capability('gpu.absolute',{status:'unavailable',reason:'no clock'});
  s.capability('raf.driver',{status:'measured',scope:'attachment',reason:'ownership hooked'});
  const old=s.report().captureEpoch;
  s.reset();
  const r=expandTimelineEvents(JSON.parse(JSON.stringify(packTimelineForCopy(s.report()))));
  assert.equal(r.events.length,0);
  const caps=r.coverage.capabilities;
  assert.equal(caps['worker:match'].status,'not-sampled');
  assert.equal(caps['worker:match'].lastUpdatedEpoch,old);
  assert.equal(caps['worker:match-clock'].status,'not-sampled');
  assert.equal(caps['gpu.absolute'].status,'unavailable');
  assert.equal(caps['raf.driver'].status,'measured');
  assert.match(caps['worker:match'].reason,/no current evidence/);
  s.capability('worker:match',{status:'measured',reason:'new envelope'});
  assert.equal(s.report().coverage.capabilities['worker:match'].lastUpdatedEpoch,s.captureEpoch);
  assert.equal(s.report().coverage.capabilities['worker:match'].status,'measured');
});
