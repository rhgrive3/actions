import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhaseAttribution } from '../debug-phase-attribution.mjs';
import { createFrameTimingProbe } from '../range-frame-profiler.mjs';

function fixture({cap=3,stride=1,observers=false}={}) {
  let t=10;
  const watched=new Map();
  class Observer {
    static supportedEntryTypes=['gc','long-animation-frame'];
    constructor(cb){this.cb=entries=>cb({getEntries:()=>entries});}
    observe({type}){watched.set(type,this);}
    disconnect(){this.disconnected=true;}
    takeRecords(){return [];}
  }
  const game={settings:{quality:'high'},R:{q:{msaa:0,ao:false,paintAtlas:2048},dynScale:.75,
    renderer:{domElement:{width:780,height:360},getPixelRatio(){return 1.25;}}}};
  const env={performance:{timeOrigin:1000},devicePixelRatio:2,innerWidth:844,innerHeight:390};
  if(observers)env.PerformanceObserver=Observer;
  const now=()=>t, probe=createPhaseAttribution(game,{env,now,stride,cap});
  return {probe,game,env,now,add(n){t+=n;},watched};
}
test('Worker sample is envelope-specific; mailbox, service, assembly and two delivery legs use correct clock domains',()=>{
  const x=fixture({stride:2}), p=x.probe;
  const msg=id=>({type:'steps',frames:[{id}],buffers:[]});
  let d=msg(1);p.stampSend(d,0);assert.equal('profilerTag' in d,false);
  d=msg(4);p.stampSend(d,6);
  const result={id:4,count:2,profilerTimes:{tag:d.profilerTag,sim:3,pack:1,service:4,entryEpoch:1012,postEpoch:1016},atlas:{byteLength:128}};
  assert.equal(p.receive(result,19,20),true);assert.equal(p.receive(result,19,20),false);
  let w=p.snapshot().worker;
  for(const [k,n] of Object.entries({mailboxBeforePost:4,mainDataAccess:1,roundTripToHandler:9,
    handlerToReplyPost:4,simulation:3,replyAssembly:1,outboundToWorker:2,inboundToMain:3}))assert.equal(w[k].p50,n,k);
  assert.equal(w.last.dataBytes,128);assert.equal(w.invalidClockPairs,0);
  assert.equal(w.oneWayBasis,'estimated-exposed-time-origin-only');
  p.stampSend(msg(5));d=msg(6);p.stampSend(d);
  assert.equal(p.receive({...result,id:6,profilerTimes:{...result.profilerTimes,tag:d.profilerTag,entryEpoch:null,postEpoch:1050}},20,20),true);
  w=p.snapshot().worker;assert.equal(w.invalidClockPairs,2);assert.equal(w.inboundToMain.n,1);
  p.stampSend(msg(7));d=msg(8);p.stampSend(d);
  assert.equal(p.receive({id:8,profilerTimes:{tag:d.profilerTag,sim:3,pack:1,service:4,entryEpoch:1011,postEpoch:1017}},20,20),true);
  w=p.snapshot().worker;assert.equal(w.invalidClockPairs,4);
  assert.equal(w.outboundToWorker.n,1,'do not accept independently plausible legs that contradict the matched service duration');
  p.reset();assert.equal(p.awaiting,false);assert.equal(p.snapshot().worker.accepted,0);p.dispose();
});
test('render incl/excl CPU and compile/upload record only actual calls; preserve receiver/error and restore identity',()=>{
  const x=fixture({cap:3}),p=x.probe;
  class GL{drawArrays(){assert.ok(this instanceof GL);x.add(2);}
    compileShader(){x.add(4);} texSubImage2D(){x.add(3);} finish(){throw Error('unexpected GPU sync');}}
  const gl=new GL();p.bindGL(gl);
  gl.compileShader();
  for(let i=0;i<5;i++) {
    const val=p.render(i, function(){x.add(5);gl.drawArrays();gl.texSubImage2D();return i;}, {}, []);
    assert.equal(val,i);
  }
  let s=p.snapshot();assert.equal(s.render.scope.p50,10);assert.equal(s.render.webglCall.p50,5);
  assert.equal(s.render.remaining.p50,5);assert.equal(s.render.scope.n,3);assert.equal(s.render.scope.total,5);
  assert.equal(s.shaderTexture.compileLink.max,4);assert.equal(s.shaderTexture.textureUpload.max,3);
  assert.throws(()=>p.render(5,()=>{throw new Error('pass');},null,[]),/pass/);
  p.bindGL(null);assert.equal(Object.hasOwn(gl,'drawArrays'),false);
  assert.equal(s.live.effective.ao,false);assert.deepEqual(s.live.drawingBuffer,[780,360]);p.dispose();
});
test('present tracks non-overlapping recursive matrix roots, explicit object creation, phase and cleanup',()=>{
  const x=fixture(),p=x.probe;
  class Object3D {
    updateMatrix(){x.add(1);}
    updateMatrixWorld(){this.updateMatrix();this.child?.updateMatrixWorld();x.add(3);}
  }
  const fn=Object3D.prototype.updateMatrixWorld,scene=new Object3D();scene.child=new Object3D();
  const h=p.startPresent({scene});const t=x.now();scene.updateMatrixWorld();
  h.phase('actorStateApply',t);const n=x.now();x.add(2);h.created(n);h.finish();
  assert.equal(Object3D.prototype.updateMatrixWorld,fn);
  const r=p.snapshot().present;assert.equal(r.actorStateApply.p50,8);assert.equal(r.matrixUpdate.p50,8);
  assert.equal(r.matrixRootCalls.p50,1);assert.equal(r.newShotOrBombCount.max,1);assert.equal(r.total.max,10);
  p.dispose();
});
test('HUD reads only during original call; mutation scope, layout capability, GC absence and dispose',()=>{
  const x=fixture({observers:true}),p=x.probe;let reads=0,disconnected=false;
  class HTMLElement{get offsetWidth(){reads++;x.add(2);return 7;}}
  class MO{observe(){}disconnect(){disconnected=true;}takeRecords(){return ['attribute','text'];}}
  x.env.HTMLElement=HTMLElement;x.env.MutationObserver=MO;
  const orig=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'offsetWidth').get,hud={el:new HTMLElement()};
  const v=p.observeHUD(hud,1,function(){x.add(4);return this.el.offsetWidth;},hud,[]);
  assert.equal(v,7);assert.equal(reads,1);assert.ok(disconnected);
  assert.equal(Object.getOwnPropertyDescriptor(HTMLElement.prototype,'offsetWidth').get,orig);
  x.watched.get('gc').cb([{duration:3.5}]);x.watched.get('long-animation-frame').cb([{scripts:[{forcedStyleAndLayoutDuration:3},{forcedStyleAndLayoutDuration:1}]}]);
  let s=p.snapshot();assert.equal(s.hud.updateCall.p50,6);assert.equal(s.hud.geometryReadCall.p50,2);assert.equal(s.hud.geometryReadCount.max,1);
  assert.equal(s.hud.domMutationRecords.max,2);assert.equal(s.hud.longFrameScriptForcedStyleLayout.max,4);
  assert.equal(s.gc.entryDuration.max,3.5);assert.equal(s.gc.exactStopTheWorldMs,null);
  p.dispose();assert.ok(x.watched.get('gc').disconnected);
  const y=fixture();assert.equal(y.probe.snapshot().gc.status,'unavailable');assert.equal(y.probe.snapshot().gc.entryDuration,null);y.probe.dispose();
});
test('original Copy/v1 path includes additional phases only with tracer, uninstalls on disposal',async()=>{
  const game={_frame(){},settings:{quality:'low'},R:{render(){}}};
  const probe=createFrameTimingProbe({env:{},game,now:()=>1});
  await probe.ready;
  assert.ok(game._iwDebugPhases);
  const report=JSON.parse(probe.report());assert.equal(report.schema,'inkwave-v1');
  assert.equal(report.phases.live.quality,'low');assert.equal(report.phases.gc.status,'unavailable');
  probe.dispose();assert.equal(game._iwDebugPhases,undefined);
});

test('actual replay walker is not duplicated; bound inner submit clocks, do not invent a decoder on partial coverage',async()=>{
  const {replayPaint}=await import('../../splatoon3/runtime/match-bridge.mjs');
  const x=fixture(), p=x.probe, detail=p.startPresent({});
  const args=[], paint={level:{faces:['floor']},_pushQuad(...a){args.push(a);x.add(2);},
    _drawQuads(){x.add(3);},_dryU:{uDry:{}},dryMesh:{}};
  const old=paint._pushQuad, atlas=[0,...Array.from({length:17},(_,i)=>i),-1,.5];
  detail.paintReplay(paint,atlas,replayPaint);
  assert.equal(paint._pushQuad,old);assert.deepEqual(args,[['floor',...atlas.slice(1,18)]]);
  let r=p.snapshot().present;assert.equal(r.paintDecodeReplay.max,5);assert.equal(r.paintSubmission.max,5);
  assert.equal(r.paintWalkerResidual.max,0);assert.equal(r.paintReplayCoverageComplete.max,1);
  detail.paintReplay(paint,Array(280).fill([-1,.1]).flat(),replayPaint);
  r=p.snapshot().present;assert.equal(r.paintSubmissionObservedPrefix.max,256*3);
  assert.equal(r.paintWalkerResidual.n,1);assert.equal(r.paintSubmissionCallCount.max,280);
  assert.equal(paint.dryMesh.visible,false);detail.finish();p.dispose();
});

test('covered DOM setters are timed once, not inferred from records; others stay untouched',()=>{
  const x=fixture(),p=x.probe;let stored;
  class Node{set textContent(value){stored=value;x.add(3);}}
  x.env.Node=Node;
  const hud={el:new Node()},original=Object.getOwnPropertyDescriptor(Node.prototype,'textContent').set;
  p.observeHUD(hud,1,()=>{hud.el.textContent='scored';},hud,[]);
  const r=p.snapshot().hud;assert.equal(stored,'scored');assert.equal(r.domWriteApiCall.max,3);assert.equal(r.domWriteApiCount.max,1);
  assert.equal(Object.getOwnPropertyDescriptor(Node.prototype,'textContent').set,original);p.dispose();
});

test('production worker frame: no debug fields/extra clocks/transfer by default; tagged service equals sim + reply',async()=>{
  const {readFile}=await import('node:fs/promises'),{runInNewContext}=await import('node:vm');
  const text=await readFile(new URL('../../splatoon3/runtime/match-simulation.mjs',import.meta.url),'utf8');
  const code=text.slice(text.indexOf('function frame(frames'),text.indexOf('export function listen()'));
  const seen=[],clocks=[];let tick=0;
  const ctx={G:{match:{},paint:{_workerDirty:new Set()}},events:[],wakes:new Map(),deadline:null,beginAtlas(){},resetAtlas(){},
    verify:true,step(frame){tick+=frame.count;return [tick];},performance:{timeOrigin:100,now(){clocks.push(0);return 3*clocks.length;}},
    self:{postMessage(m,t){seen.push({m:JSON.parse(JSON.stringify(m)),t:Array.from(t)});}}};
  runInNewContext(code,ctx);
  ctx.frame([{id:1,baseTick:0,count:1,random:true}],[]);
  assert.deepEqual(seen[0],{m:{id:1,first:1,type:'frame',count:1,baseTick:0,proofs:[1]},t:[]});assert.equal(clocks.length,0);
  tick=0;ctx.frame([{id:1,baseTick:0,count:1,random:true}],[],32);
  const {profilerTimes,...rest}=seen[1].m;assert.deepEqual(rest,seen[0].m);assert.deepEqual(seen[1].t,seen[0].t);
  assert.deepEqual(profilerTimes,{tag:32,sim:3,pack:3,service:6,entryEpoch:103,postEpoch:109});
});

test('same renderer silently swapping GL contexts still records API calls without GPU timer support',async()=>{
  const {installHitchTracer}=await import('../range-hitch-tracer.mjs');
  let now=0;
  const gl1={draw(){now+=1;},compileShader(){now+=2;}}, gl2={draw(){now+=3;},compileShader(){now+=9;}};
  const original=gl1.draw;
  let gl=gl1;
  const renderer={capabilities:{isWebGL2:false},getContext:()=>gl};
  const game={R:{renderer,render(){gl.draw();}},_frame(){this.R.render();}};
  const trace=installHitchTracer(game,{env:{},now:()=>now,gpuEvery:17});
  try{
    assert.notEqual(gl1.draw,original);
    trace.reset();
    gl=gl2;
    // Frame 16 is a detailed sample, not a GPU timer-query candidate.
    for(let i=0;i<16;i++){now+=16;game._frame();trace.record(now,3);}
    gl2.compileShader();
    const r=trace.snapshot().phases;
    assert.equal(gl1.draw,original);
    assert.equal(r.render.webglCall.max,3);
    assert.equal(r.render.remaining.max,0);
    assert.equal(r.shaderTexture.compileLink.max,9);
  }finally{trace.dispose();}
});

test('effective Bloom follows live pass or renderer settings, not quality allowance alone',()=>{
  const {game,probe}=fixture();
  game.R.q.bloom=true;game.settings.bloom=false;
  assert.equal(probe.snapshot().live.effective.bloom,false);
  game.settings.bloom=true;
  assert.equal(probe.snapshot().live.effective.bloom,true);
  game.R.settings={bloom:false};
  assert.equal(probe.snapshot().live.effective.bloom,false);
  game.R.bloom={enabled:true};
  assert.equal(probe.snapshot().live.effective.bloom,true);
  game.R.bloom.enabled=false;
  assert.equal(probe.snapshot().live.effective.bloom,false);
  delete game.R.bloom;game.R.q.bloom=false;game.R.settings.bloom=true;
  assert.equal(probe.snapshot().live.effective.bloom,false);
  probe.dispose();
});

test('render and HUD sample the same frame IDs; missing hooks are not shifted or counted as zero',()=>{
  const {now,add,env,game}=fixture(),probe=createPhaseAttribution(game,{env,now});
  const gl={draw(){add(2);}};
  const hud={},update=()=>add(1),render=()=>gl.draw();
  probe.bindGL(gl);
  for(let id=1;id<=17;id++){
    if(id===16) continue; // No HUD or render work on this sampled frame.
    probe.observeHUD(hud,id,update,hud,[]);
    probe.render(id,render,null,[]);
  }
  let chart=probe.snapshot();
  assert.deepEqual(chart.sampling,{worker:'authoritative-envelope',render:'trace-frame-id',hud:'trace-frame-id',skippedHooks:'no-sample'});
  assert.equal(chart.hud.updateCall,undefined);assert.equal(chart.render.scope,undefined);
  probe.observeHUD(hud,32,update,hud,[]);probe.render(32,render,null,[]);
  chart=probe.snapshot();
  assert.equal(chart.hud.updateCall.n,1);assert.equal(chart.hud.updateCall.max,1);
  assert.equal(chart.render.scope.n,1);assert.equal(chart.render.last.frame,32);
  probe.dispose();
});
