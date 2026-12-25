import test from 'node:test';
import assert from 'node:assert/strict';
import {watchProfileArm,releaseProfileArm} from '../../../inkwave-public/src/dev/profile-lab-lifecycle.mjs';
import {compare} from '../../../inkwave-public/src/dev/profile-lab-contract.mjs';
import {runArm} from '../../../inkwave-public/src/dev/profile-lab-run.mjs';
import {profileLabLinkTarget} from '../debug-ab-runtime.mjs';

test('canvas context loss irreversibly rejects this arm, not the next arm, and cannot produce an A/B delta',async()=>{
  const doc=new EventTarget();
  const a=watchProfileArm(doc), pending=a.race(new Promise(()=>{}));
  doc.dispatchEvent(new Event('webglcontextlost'));
  doc.dispatchEvent(new Event('webglcontextrestored'));
  await assert.rejects(pending,/webgl-context-lost/);
  assert.equal(a.observedBy,'canvas-event');
  assert.throws(()=>a.check(),/webgl-context-lost/);
  a.close();
  const b=watchProfileArm(doc);
  assert.equal(await b.race(Promise.resolve('captured')),'captured');
  const invalid=compare({factor:'profiler',arms:{A:{},B:{}}},{status:'captured'},{status:'unavailable',reason:'webgl-context-lost'});
  assert.notEqual(invalid.status,'matched');
  assert.equal(invalid.deltaBminusA,null);
  assert.ok(invalid.reasons.includes('B:webgl-context-lost'));
  b.close();
});

test('parent cancellation unwinds an awaited arm and is not mislabeled WebGL loss',async()=>{
  const doc=new EventTarget(),controller=new AbortController();
  const a=watchProfileArm(doc,controller.signal),never=a.race(new Promise(()=>{}));
  controller.abort('arm-timeout');
  await assert.rejects(never,/arm-timeout/);
  doc.dispatchEvent(new Event('webglcontextlost'));
  a.rendererLost();
  assert.equal(a.observedBy,'parent-abort');
  assert.throws(()=>a.check(),/arm-timeout/);
  a.close();
});

test('disposable arm cleanup orders ACK and match shutdown before GPU release',()=>{
  const order=[], workerStats={state:'running'};
  const record=name=>()=>order.push(name);
  const game={_matchFlow:{},platform:{driver:{stop:record('driver')}},
    debug:{fire:value=>{assert.equal(value,false);order.push('fire');}},
    match:{dispose(){assert.equal(game._matchFlow,null);workerStats.state='closed';order.push('match');}},
    _rangeFrameProbe:{dispose:record('profiler')},
    R:{renderer:{dispose:record('renderer'),getContext:()=>({isContextLost:()=>false}),forceContextLoss:record('gpu-release')}}};
  const result=releaseProfileArm({game,barrier:{dispose:record('ack')},
    worker:{terminate:record('worker-fallback')},workerStats,raf:4},id=>{assert.equal(id,4);order.push('raf');});
  assert.deepEqual(order,['raf','ack','driver','fire','match','profiler','renderer','gpu-release']);
  assert.deepEqual(result.errors,[]);
  assert.equal(result.contextReleaseRequested,true);
});

test('lost startup still stops its worker if match cleanup throws; never lose an already-lost context deliberately',()=>{
  let terminated=0, requested=0;
  const game={match:{dispose(){throw Error('disposed')}},R:{renderer:{getContext:()=>({isContextLost:()=>true}),
    forceContextLoss(){requested++;}}}};
  const out=releaseProfileArm({game,worker:{terminate(){terminated++;}},workerStats:{state:'wait-boot'}},()=>{});
  assert.equal(terminated,1);
  assert.equal(requested,0);
  assert.equal(out.contextAlreadyLost,true);
  assert.deepEqual(out.errors,['matchDisposed']);
});

test('link reuses only the offline attract menu tab, never active or online sessions',()=>{
  const world={mode:'menu',net:{state:'offline'}}, attract={attract:true}, click={button:0};
  assert.equal(profileLabLinkTarget(world,attract,click,true),'_self');
  for(const [w,m,e,top] of [
    [{...world,mode:'match'},attract,click,true],[world,{attract:false},click,true],
    [{...world,netm:{}},attract,click,true],[{...world,net:{state:'connected'}},attract,click,true],
    [world,{...attract,net:true},click,true],[world,attract,{...click,metaKey:true},true],
    [world,attract,click,false],[world,null,click,true],
  ]) assert.equal(profileLabLinkTarget(w,m,e,top),'_blank');
});

test('ordinary top-level game cannot enter the Lab runner even when it has the query flag',async()=>{
  const old=Object.getOwnPropertyDescriptor(globalThis,'window'), w={};
  w.parent=w;
  Object.defineProperty(globalThis,'window',{value:w,configurable:true});
  try { await assert.rejects(runArm(null,'A'),/not-isolated-diagnostic/); }
  finally { if(old)Object.defineProperty(globalThis,'window',old);else delete globalThis.window; }
});

test('already-lost boot renderer is detected and released before debug readiness',async()=>{
  const names=['window','location','document','__G'], old=new Map(names.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  const put=(k,value)=>Object.defineProperty(globalThis,k,{value,configurable:true});
  const doc=new EventTarget(), renderer={getContext:()=>({isContextLost:()=>true}),dispose(){this.disposed=true;}};
  const controller=new AbortController(), timeout=setTimeout(()=>controller.abort('fixture-timeout'),500);
  try{
    put('window',{parent:{}});put('location',{search:'?offlineProfileLab=1'});put('document',doc);
    put('__G',{renderer,game:{R:{_contextLost:true}}});
    const r=await runArm({stage:'range',arms:{A:{}}},'A',undefined,null,controller.signal);
    assert.equal(r.status,'unavailable');assert.equal(r.reason,'webgl-context-lost');
    assert.equal(r.failure.phase,'boot');assert.equal(r.failure.observedBy,'renderer-state');
    assert.equal(r.cleanup.rendererDisposed,true);assert.equal(renderer.disposed,true);
  }finally{
    clearTimeout(timeout);
    for(const [k,descriptor] of old)if(descriptor)Object.defineProperty(globalThis,k,descriptor);else delete globalThis[k];
  }
});

test('cleanup invalidates a pending profiler import even before a probe exists',async()=>{
  let resolveImport, installed=0;
  const game={platform:{profilerEnabled:true,profilerEpoch:1,disposeProfiler(){
    this.profilerEnabled=false;this.profilerEpoch++;
  }}};
  const startedAt=game.platform.profilerEpoch;
  const ready=new Promise(resolve=>{resolveImport=resolve;}).then(()=>{
    if(game.platform.profilerEnabled&&game.platform.profilerEpoch===startedAt)installed++;
  });
  const result=releaseProfileArm({game},()=>{});
  resolveImport();
  await ready;
  assert.equal(result.profilerDisposed,true);
  assert.equal(game.platform.profilerEpoch,2);
  assert.equal(installed,0);
});
