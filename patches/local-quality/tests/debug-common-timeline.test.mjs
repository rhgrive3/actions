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

test('frozen rAF budget balances 50ms through 30k unrelated overwrites, delayed browser overlap and Copy',()=>{
  let t=0;const s=createDebugTimeline({now:()=>t,eventLimit:8,anomalyMs:48});
  const f=s.beginFrame(t);t=10;s.endFrame(f);
  s.record(e('outside',12,24,{partition:'outside',execution:true}));
  s.record(e('already-known',14,20,{partition:'outside',execution:true}));
  s.record(e('blocking',22,27,{partition:'wait',blocking:true,evidence:'synchronous blocking bracket'}));
  s.record(e('raf-pending',28,48,{track:'scheduler',partition:'wait',blocking:false,evidence:'nonblocking registration'}));
  t=50;s.beginFrame(t);
  const first=s.report().budgets[0], values=b=>[b.intervalMs,b.mainCallbackWallMs,b.outsideCallbackWallMs,b.confirmedWaitMs,b.unattributedMs,b.balanceErrorMs];
  assert.deepEqual(values(first),[50,10,12,3,25,0]);
  for(let i=0;i<30400;i++)
    s.record(e('spam'+i,50,51,{kind:'sampled-child',partition:'frame'}));
  s.record(e('too-late',28,34,{partition:'outside',execution:true}));
  s.observeBrowserEntry('longtask',{startTime:8,duration:44,name:'private'});
  s.observeBrowserEntry('event',{startTime:27,duration:64,processingStart:28,processingEnd:38,target:'private'});
  s.observeBrowserEntry('gc',{startTime:31,duration:5});
  const decoded=expandTimelineEvents(JSON.parse(JSON.stringify(packTimelineForCopy(s.report()))));
  assert.deepEqual(values(decoded.budgets[0]),values(first));
  assert.deepEqual(decoded.budgets[0].browserEvidenceOverUnknown,{unionMs:25,byTypeMs:{longtask:25,event:10,gc:5}});
  assert.equal(decoded.accounting.observedBudgetMeans.lateProofRecordsNotBackfilled,1);
  for(const [lane,x] of Object.entries(decoded.coverage.lanes))assert.equal(x.acceptedSinceReset,x.overwrittenSinceReset+x.records,lane);
  assert.ok(decoded.coverage.recordsOverwritten>=30397);
  assert.ok(!JSON.stringify(decoded.browserCorrelation).includes('private'));
});

test('budget mean reports equal per-window denominators without mistaking missing evidence for measured zero',()=>{
  let t=0;const s=createDebugTimeline({now:()=>t});
  let f=s.beginFrame(t);t=10;s.endFrame(f);
  s.record(e('outside',10,22,{partition:'outside',execution:true}));
  t=50;f=s.beginFrame(t);t=56;s.endFrame(f);
  t=70;s.beginFrame(t);
  const {accounting,budgets}=s.report(),a=accounting.observedBudgetMeans;
  assert.equal(a.denominator,2);
  assert.equal(budgets[1].outsideCallbackWallMs,null);
  assert.equal(accounting.summaries.outsideCallbackWallMs.samples,1);
  assert.deepEqual(a.ms,{intervalMs:35,mainCallbackWallMs:8,outsideCallbackWallMs:6,confirmedWaitMs:0,unattributedMs:21});
});

test('severe anomaly envelope and other lanes survive noisy main records and GPU delayed correlation',()=>{
  let t=0;const s=createDebugTimeline({now:()=>t,eventLimit:8,frameLimit:4,anomalyMs:24,anomalyEventLimit:18,anomalyLimit:1});
  for(const a of [0,10,20]){
    t=a;const f=s.beginFrame(t);t+=2;s.endFrame(f);
  }
  s.observeBrowserEntry('longtask',{startTime:14,duration:52});
  for(let i=0;i<1400;i++)s.record(e('pre'+i,21,22,{kind:'stress'}));
  for(const a of [80,90,100,110,135,145,155]){
    t=a;const f=s.beginFrame(t);t+=2;s.endFrame(f);
  }
  s.record(e('lateGPU',null,null,{domain:'gpu',track:'query',frameId:3,durationMs:4}));
  s.clock('worker-fit',{offsetMs:0,errorMs:1});
  s.record(e('crossing',78,83,{domain:'worker',track:'worker',clock:'worker-fit',execution:true,partition:null}));
  const {coverage,anomalies}=s.report(),a=anomalies[0];
  assert.equal(a.gapMs,60);
  assert.equal(a.postWindowComplete,true);
  assert.deepEqual(a.frameEnvelopes.map(f=>f.id),[1,2,3,4,5]);
  assert.ok(a.events.some(e=>e.id==='lateGPU'));
  assert.ok(a.events.some(e=>e.kind==='browser.longTask'));
  assert.ok(a.events.some(e=>e.id==='crossing'));
  assert.ok(a.retentionByLane.main.droppedOnBudget>0);
  assert.ok(a.retentionByLane.browser.retained>0);
  assert.equal(coverage.lowerPriorityAnomaliesNotRetained,1);
  assert.equal(a.candidates.largestOccupiedSpanPerTrack.find(f=>f.id==='crossing').nominalOverlapMs,2);
  assert.ok(a.events.length<=18);
});

test('LoAF reports actual optional duration properties and bounds plain data per entry and capture epoch',()=>{
  let t=50;const s=createDebugTimeline({now:()=>t});
  const script=()=>({startTime:68,duration:15,executionStart:70,forcedStyleAndLayoutDuration:3,sourceURL:'PRIVATE'});
  assert.equal(s.observeBrowserEntry('long-animation-frame',{startTime:44,duration:80}),false);
  assert.equal(s.observeBrowserEntry('long-animation-frame',{startTime:60,duration:80,styleAndLayoutStart:105,
    renderStart:85,styleDuration:6,layoutDuration:4,scripts:Array.from({length:10},script)}),true);
  assert.equal(s.observeBrowserEntry('long-animation-frame',{startTime:66,duration:72}),true);
  const first=s.report().browserCorrelation, [a,b]=first.entries;
  assert.deepEqual([a.detail.renderStartMs,a.detail.styleAndLayoutStartMs,a.detail.styleDurationMs,a.detail.layoutDurationMs],[85,105,6,4]);
  assert.equal(a.detail.scripts.length,8);assert.equal(first.counters['long-animation-frame'].scriptsOmitted,2);
  assert.equal(b.detail.styleDurationMs,null);assert.equal(b.detail.layoutDurationMs,null);
  assert.ok(!JSON.stringify(first).includes('PRIVATE'));
  t=140;s.reset();assert.equal(s.observeBrowserEntry('event',{startTime:130,duration:80,processingStart:150,processingEnd:151}),false);
  assert.equal(s.report().browserCorrelation.entries.length,0);
  assert.equal(s.report().browserCorrelation.counters.event.preCapture,1);
  assert.equal(s.report().coverage.capabilities['browser.long-animation-frame'].status,'not-sampled');
});

test('scheduler decomposition keeps signed timestamp offsets separate from measured registration and timer delays',()=>{
  let t=0,queued;
  const env={performance:{now:()=>t},Date:{now:()=>t},document:{hidden:false},
    requestAnimationFrame(fn){queued=fn;return 2;},cancelAnimationFrame(){}};
  const owner={env,active:true,focused:true,subscribe(){return ()=>{};}};
  const d=new PlatformFrameDriver(owner,()=>{t+=3;});const s=createDebugTimeline({now:()=>t});
  const release=instrumentFrameDriver(d,s);
  d.start();t=12;queued(9);t=26;queued(28);
  const [b]=s.report().budgets;
  assert.deepEqual(b.dispatch,{path:'direct-raf',requestToEntryMs:12,requestToRafTimestampMs:9,
    rafTimestampToEntryMs:3,browserRafEntryMs:12,requestToBrowserRafEntryMs:12,browserRafEntryToGameEntryMs:0,
    timerPendingMs:null,timerPastRequestedDelayMs:null,visible:true,focused:true});
  assert.equal(b.nextRafTimestamp,28);assert.equal(b.confirmedWaitMs,null);
  assert.equal(s.report().scheduler.timestampCadence.totalMs,19);
  t=40;queued(35);assert.equal(s.report().scheduler.timestampToEntrySigned.p50Ms,-2);
  release();d.dispose();
});

test('anomaly retains a long measured GL bracket after hundreds of earlier tiny same-lane spans',()=>{
  let t=0;const s=createDebugTimeline({now:()=>t,eventLimit:8,anomalyMs:40,anomalyEventLimit:16});
  const f=s.beginFrame(t);
  for(let i=0;i<280;i++)s.record(e('early'+i,1,1.005,{kind:'game.character.bone-palette',frameId:f.id}));
  s.record(e('slow-api',4,250,{kind:'reflection',domain:'main',track:'gl-api',partition:null,frameId:f.id}));
  t=252;s.endFrame(f);t=315;s.beginFrame(t);
  for(let i=0;i<2200;i++)s.record(e('churn'+i,315,316,{frameId:2}));
  const report=expandTimelineEvents(JSON.parse(JSON.stringify(packTimelineForCopy(s.report())))),a=report.anomalies[0];
  assert.equal(a.gapMs,315);
  assert.ok(report.events.every(e=>e.id!=='slow-api'));
  assert.ok(a.events.some(e=>e.id==='slow-api'));
  assert.equal(a.candidates.largestObservedBracketPerTrack.find(x=>x.id==='slow-api').nominalOverlapMs,246);
  assert.ok(!a.candidates.largestOccupiedSpanPerTrack.some(x=>x.id==='slow-api'));
  assert.equal(report.budgets[0].mainCallbackWallMs,252,'GL bracket never added a second time');
});

test('a much slower neighboring callback becomes the anomaly trigger and keeps both following envelopes',()=>{
  let t=0;const s=createDebugTimeline({now:()=>t,eventLimit:8,anomalyMs:50,anomalyLimit:1});
  const first=s.beginFrame(t);
  s.record(e('first-small-work',0,10,{frameId:first.id}));
  t=12;s.endFrame(first);t=55;const second=s.beginFrame(t);
  s.record(e('actual-worst-work',55,307,{frameId:second.id,execution:true}));
  t=308;s.endFrame(second);
  for(const a of [370,380,390,400]){t=a;const next=s.beginFrame(t);t+=2;s.endFrame(next);}
  const report=s.report(),v=report.anomalies[0];
  assert.equal(v.frameId,2);assert.equal(v.gapMs,315);assert.equal(v.maxObservedGapMs,315);
  assert.equal(v.overThresholdInCluster,2);assert.equal(report.coverage.neighborAnomaliesPromoted,1);
  assert.deepEqual(v.range,[1,4]);assert.deepEqual(v.frameEnvelopes.map(e=>e.id),[1,2,3,4]);
  assert.equal(v.candidates.largestOccupiedSpanPerTrack[0].id,'actual-worst-work');
});

test('late unaligned Match Worker reply keeps only local durations attached to a retained real RTT',async()=>{
  const {createMatchWorkerTimeline}=await import('../debug-worker-timeline.mjs');
  let t=0;const s=createDebugTimeline({now:()=>t,eventLimit:8,anomalyMs:48});
  const w=createMatchWorkerTimeline(s,{now:()=>t,timeOrigin:null});
  t=140;const f=s.beginFrame(t);t=145;s.endFrame(f);
  t=169;const message={frames:[{id:1}]};
  w.dispatch(message,[],{begin:0,queued:0,oldestQueued:0},()=>{});
  for(const start of [195,205,215,225]){
    t=start;const next=s.beginFrame(t);t+=3;s.endFrame(next);
  }
  t=610;
  const reply=w.receive({id:1,first:1,count:1,workerTimeline:{
    token:message.timelineTag,enter:5000,stepped:5036,post:5040,origin:null
  }},t,t);
  assert.equal(reply.measured.roundTripMs,441);
  assert.equal(reply.measured.deliveryUnassignedMs,401);
  assert.equal(reply.measured.enqueueToHandlerMs,610);
  s.record(e('unrelated-local',7000,7050,{domain:'worker',track:'worker:match',kind:'worker-simulate',
    clock:'unrelated:unaligned',partition:null,execution:true,taskId:'different-task'}));
  const r=expandTimelineEvents(JSON.parse(JSON.stringify(packTimelineForCopy(s.report())))), a=r.anomalies[0];
  assert.ok(a.events.some(x=>x.kind==='worker-round-trip'&&x.taskId===reply.sample));
  const local=a.events.filter(x=>x.domain==='worker');
  assert.deepEqual(local.map(x=>[x.kind,x.ms,x.mainStart,x.mainEnd,x.frameId]),[
    ['worker-simulate',36,null,null,null],['worker-pack-reply',4,null,null,null]
  ]);
  assert.equal(a.workerAttachedWithoutPlacement,2);
  assert.ok(!a.candidates.largestOccupiedSpanPerTrack.some(x=>x.domain==='worker'));
  assert.ok(!r.parallel.observedPairs.some(x=>x.tracks.some(k=>k.startsWith('worker:'))));
  assert.ok(r.budgets.every(b=>b.confirmedWaitMs===null));
});

test('a retired RTT releases its Worker quota for a subsequent retained task',()=>{
  let t=0;const s=createDebugTimeline({now:()=>t,eventLimit:16,anomalyMs:50,anomalyEventLimit:8});
  const rtt=(taskId,start,end)=>s.record({id:taskId+':rtt',taskId,domain:'main',track:'worker:match',
    kind:'worker-round-trip',clock:'main',basis:'measured',start,end,execution:false});
  const sim=(taskId,d)=>s.record({id:taskId+':sim',taskId,domain:'worker',track:'worker:match',
    kind:'worker-simulate',clock:taskId+':unaligned',basis:'measured',start:5000,end:5000+d,execution:true});
  const first=s.beginFrame(t);t=2;s.endFrame(first);
  t=40;rtt('A',1,40);sim('A',38);
  t=55;const next=s.beginFrame(t);t=57;s.endFrame(next);
  t=100;rtt('B',0,100);sim('B',4);
  const a=s.report().anomalies[0];
  assert.equal(a.retentionByLane.worker.capacity,1);
  assert.ok(a.events.some(x=>x.id==='B:rtt'));
  assert.equal(a.workerAttachmentsRetiredWithRtt,1);
  assert.deepEqual(a.events.filter(x=>x.domain==='worker').map(x=>[x.id,x.ms,x.mainStart]),[['B:sim',4,null]]);
});


function postedRafFixture({probe=true,posted=true,fps=0,attachLate=false}={}) {
  let t=0,id=0;
  const raf=new Map(),timers=new Map(),tasks=[],delivered=[];
  const env={performance:{now:()=>t},Date:{now:()=>t},document:{hidden:false},
    requestAnimationFrame(fn){raf.set(++id,fn);return id;},cancelAnimationFrame(id){raf.delete(id);},
    setTimeout(fn){timers.set(++id,fn);return id;},clearTimeout(id){timers.delete(id);},
    MessageChannel:class {
      constructor(){
        this.port1={close(){}};
        this.port2={close(){},postMessage:data=>tasks.push(()=>this.port1.onmessage?.({data}))};
      }
    }};
  const driver=new PlatformFrameDriver({env,active:true,focused:true,subscribe(){return ()=>{};}},
    (dt,elapsed,stamp)=>{delivered.push([t,dt,elapsed,stamp]);t+=3;},()=>{},()=>fps);
  driver.afterPaint=()=>posted;
  const timeline=createDebugTimeline({now:()=>t});
  const original=driver._deliver;
  if(attachLate)driver.start();
  const release=probe?instrumentFrameDriver(driver,timeline):()=>{};
  if(!attachLate)driver.start();
  const take=(queue,at,...args)=>{
    t=at;const [id,task]=queue.entries().next().value;queue.delete(id);task(...args);
  };
  return {timeline,delivered,driver,
    raf:(at,stamp)=>take(raf,at,stamp),
    timer:at=>take(timers,at),
    post:at=>{t=at;assert.ok(tasks.length);tasks.shift()();},
    stale:(at,stamp,generation)=>{t=at;driver._deliver(stamp,generation);},
    close:()=>{release();assert.equal(driver._deliver,original);assert.equal(Object.hasOwn(driver,'_deliver'),false);driver.dispose();}};
}

test('separate actual rAF arrival from posted game execution with and without a cap',()=>{
  for(const fps of [0,20])for(const posted of [true,false]){
    const observe=probe=>{
      const f=postedRafFixture({probe,posted,fps});
      f.raf(12,10);
      if(posted){f.post(17);f.post(22);}
      if(fps)f.timer(59);
      f.raf(70,68);
      if(posted){f.post(75);f.post(80);}
      const report=f.timeline.report();f.close();
      return {report,delivered:f.delivered};
    };
    const off=observe(false),on=observe(true),r=on.report;
    assert.deepEqual(on.delivered,off.delivered,'instrumentation must not move a simulation step');
    assert.equal(off.report.events.length,0);
    const first=r.budgets[0];
    assert.equal(first.dispatch.path,posted?'raf-posted-frame':'direct-raf');
    assert.deepEqual(
      [first.dispatch.requestToEntryMs,first.dispatch.browserRafEntryMs,first.dispatch.requestToBrowserRafEntryMs,
        first.dispatch.browserRafEntryToGameEntryMs,first.callbackEnd-first.start],
      [posted?22:12,12,12,posted?10:0,3]
    );
    const wait=r.events.filter(e=>e.kind==='raf.pending'||e.kind==='raf.posted-frame.pending');
    assert.deepEqual(wait.slice(0,posted?2:1).map(e=>[e.start,e.end,e.execution,e.partition]),
      posted?[[0,12,false,null],[12,22,false,null]]:[[0,12,false,null]]);
    assert.equal(first.confirmedWaitMs,null,'this bracket is not GPU wait, idle time or VSync');
    assert.equal(r.scheduler.postedFrameDelay.meanMs,posted?10:null);
    if(fps){
      assert.ok(r.events.some(e=>e.kind==='fps.timer.pending'));
      // The second callback hasn't closed its frame interval yet; close it
      // without losing the captured timer edge in the positive fixture below.
      const capped=postedRafFixture({posted,fps});
      capped.raf(12,10);if(posted){capped.post(17);capped.post(22);}
      capped.timer(59);capped.raf(70,68);if(posted){capped.post(75);capped.post(80);}
      capped.timer(108);capped.raf(120,118);if(posted){capped.post(125);capped.post(130);}
      const dispatch=capped.timeline.report().budgets[1].dispatch;
      assert.equal(dispatch.path,posted?'fps-timer-posted-frame':'fps-timer');
      assert.equal(dispatch.requestToBrowserRafEntryMs,11);
      capped.close();
    }
  }
});

test('capture boundaries never transfer old rAF arrival to the next epoch',()=>{
  for(const attachLate of [true,false]){
    const f=postedRafFixture({attachLate});
    f.raf(12,10);
    if(!attachLate)f.timeline.reset(); // discard a pending posted-frame rAF in the prior epoch
    f.post(17);f.post(22);
    f.raf(32,30);f.post(37);f.post(42);
    const r=f.timeline.report(), first=r.budgets[0].dispatch;
    assert.equal(first.requestToBrowserRafEntryMs,null);
    assert.equal(first.path,attachLate?'raf-posted-frame':'not-recorded');
    assert.equal(first.browserRafEntryToGameEntryMs,attachLate?10:null);
    assert.equal(r.events.some(e=>e.kind==='raf.posted-frame.pending'&&e.start===12),attachLate);
    assert.ok(r.events.some(e=>e.kind==='raf.posted-frame.pending'&&e.start===32),'a newly measured callback remains visible');
    f.close();
  }
});


test('a stale pre-reset generation cannot stamp the next parked callback',()=>{
  const f=postedRafFixture(), previous=f.driver.generation;
  f.driver.reset('fixture');f.driver.schedule();
  f.stale(5,4,previous);
  f.raf(12,10);f.post(17);f.post(22);
  f.raf(32,30);f.post(37);f.post(42);
  const report=f.timeline.report();
  assert.equal(report.budgets[0].dispatch.browserRafEntryMs,12);
  assert.ok(report.events.every(e=>e.kind!=='raf.posted-frame.pending'||e.start>=12));
  f.close();
});
