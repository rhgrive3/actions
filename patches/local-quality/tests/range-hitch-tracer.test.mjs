import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createGpuRenderTimer, installHitchTracer } from '../range-hitch-tracer.mjs';
import { createFrameTimingProbe, buildCompactProfilerReport } from '../range-frame-profiler.mjs';
import { profileRangeAcceptanceSnapshot } from '../../../scripts/inkwave-range-profile-acceptance.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { FixedClock } from '../../splatoon3/runtime/clock.mjs';
import { installDebugAB } from '../debug-ab-runtime.mjs';
import { setup as setupNativePhysics } from '../../native-stages/tests/fixtures/bvh-query-fixture.mjs';

test('Copy trace reports a bounded Worker reason, not private exceptions or a pack fallback as a failed Worker', () => {
 const game={_frame(){}}, trace=installHitchTracer(game,{env:{__G:{}}});
 const copy=()=>JSON.parse(buildCompactProfilerReport(trace.snapshot())).matchWorker;
 try {
   assert.deepEqual(copy(),{state:'not-recorded'});
   game.matchWorkerStats={state:'fallback',error:'https://example.invalid/?token=private',failureStage:'wait-ready',failureReason:'worker-reported-error',failureType:'DataCloneError'};
   assert.deepEqual(copy().failure,{stage:'wait-ready',reason:'worker-reported-error',type:'DataCloneError'});
   game.matchWorkerStats.failureType='secret';game.matchWorkerStats.failureReason='secret';game.matchWorkerStats.failureStage='secret';
   const row=copy();
   assert.deepEqual(row.failure,{stage:'unknown',reason:'unknown'});
   assert.doesNotMatch(JSON.stringify(row),/secret|token|https:/);
   game.matchWorkerStats={state:'running',nativeTurfPack:'fallback',presented:1,presentMs:3,viewDelaySteps:6};
   assert.equal(copy().viewDelaySteps,6);
   assert.equal(copy().viewDelayStepsKind,'interpolation-target-not-observed-pose-age');
   assert.equal(copy().state,'running');assert.equal(copy().nativeTurfPack,'fallback');assert.equal(copy().failure,undefined);
   game.matchWorkerStats={state:'https://example.invalid/',maxPending:'private-payload',presented:'private-count'};
   const invalidShape=copy();
   assert.equal(invalidShape.state,'unknown');
   assert.equal(invalidShape.maxPending,undefined);assert.equal(invalidShape.presented,undefined);
   assert.doesNotMatch(JSON.stringify(invalidShape),/https:|private/);
 } finally { trace.dispose(); }
});

test('explicit 30-second capture retains every delivered frame beyond the rolling HUD window', () => {
 let clock=0, calls=0;
 const game={_frame(dt){ calls++; return dt; }};
 const env={__G:{level:{manifest:{id:'native-test'}}}};
 const original=game._frame;
 const trace=installHitchTracer(game,{env,now:()=>clock,maxFrames:30});
 try {
  assert.equal(trace.captureReport(),null,'normal profiling does not retain a full capture');
  trace.startCapture();
  for(let i=1;i<=1800;i++){
   clock=i*1000/60;
   assert.equal(game._frame(1/60),1/60);
   trace.record(clock,3,{phase:'battle',frameRateHz:60});
  }
  const capture=JSON.parse(trace.captureReport());
  assert.equal(capture.status,'stopped');
  assert.equal(capture.reason,'duration-limit');
  assert.equal(capture.recordedFrames,1799,'deadline frame is outside the half-open window');
  assert.equal(capture.frames[0].id,1);
  assert.equal(capture.frames.at(-1).id,1799);
  assert.ok(capture.frames.every(f=>f.stageId==='native-test'&&f.mode==='battle'));
  assert.equal(trace.snapshot().capturedFrames,30,'rolling HUD capacity is unchanged');
  assert.equal(JSON.parse(trace.report()).capture.recordedFrames,1799,'existing Copy trace includes the full capture');
  assert.equal(calls,1800,'capture never skips authoritative frame calls');
  const saved=trace.captureReport();
  clock+=10;game._frame(1/60);trace.record(clock,1);
  assert.equal(trace.captureReport(),saved,'completed capture is immutable');
 } finally { trace.dispose(); }
 assert.strictEqual(game._frame,original);
});

test('capture stops at frame and UTF-8 byte bounds without silently replacing early frames', () => {
 let clock=0;
 const game={_frame(){return 7;}};
 const env={__G:{level:{manifest:{id:'ステージ'.repeat(80)}}}};
 const trace=installHitchTracer(game,{env,now:()=>clock});
 try {
  trace.startCapture({frameLimit:2});
  for(let i=0;i<5;i++){clock++;game._frame();trace.record(clock,2);}
  let capture=JSON.parse(trace.captureReport());
  assert.equal(capture.reason,'frame-limit');
  assert.deepEqual(capture.frames.map(f=>f.id),[1,2]);
  trace.startCapture({byteLimit:8192});
  for(let i=0;i<30;i++){clock++;game._frame();trace.record(clock,2);}
  const bytes=new TextEncoder().encode(trace.captureReport()).byteLength;
  capture=JSON.parse(trace.captureReport());
  assert.equal(capture.reason,'byte-limit');
  assert.ok(bytes<=8192,'entire compact capture respects the advertised UTF-8 byte bound');
  assert.ok(capture.recordedFrames>0&&capture.recordedFrames<30);
  assert.equal(capture.observedFrames,capture.recordedFrames+1,'capacity rejection is explicit');
  assert.equal(capture.frames[0].id,6,'new capture starts fresh rather than reusing the rolling buffer');
 } finally {trace.dispose();}
});

test('capture validation, paused deadline, manual stop, reset and disposal are bounded', () => {
 let clock=0;
 const game={_frame(){}};
 const trace=installHitchTracer(game,{now:()=>clock});
 for(const opts of [{durationMs:0},{durationMs:30001},{durationMs:NaN},
   {frameLimit:4001},{frameLimit:1.1},{byteLimit:8191},{byteLimit:4194305}])
  assert.throws(()=>trace.startCapture(opts),RangeError);
 trace.startCapture();
 clock=31000;
 assert.equal(JSON.parse(trace.captureReport()).reason,'duration-limit','paused rendering can finish on export');
 trace.startCapture();trace.stopCapture();
 assert.equal(JSON.parse(trace.captureReport()).reason,'manual');
 trace.reset();
 assert.equal(trace.captureReport(),null,'reset releases full capture rows');
 trace.startCapture();trace.dispose();
 assert.equal(JSON.parse(trace.captureReport()).reason,'disposed');
 assert.throws(()=>trace.startCapture(),/disposed/);
});

test('native method counters expose zero-ray contact work and distinguish zero, one and twelve fixed ticks',()=>{
 let now=0,stamp=0,calls=0;
 const source={queryCount:0,triangleTests:0,queryBox(){calls++;return 11;},_capsuleDistance(){calls++;return 17;}};
 const physics={_nativeContacts(){assert.equal(source.queryBox(),11);assert.equal(source._capsuleDistance(),17);return 23;}};
 const game={s3Clock:new FixedClock(),match:{actors:[],update(){assert.equal(physics._nativeContacts(),23);}},_frame(dt){this.s3Clock.advance(dt,()=>this.match.update());return 29;}};
 const env={__G:{level:{native:true,triangleWorld:source},physics,match:game.match}};
 const originals=[source.queryBox,source._capsuleDistance,physics._nativeContacts,game.match.update,game._frame];
 const tracer=installHitchTracer(game,{env,now:()=>++now});
 try{
  for(const [dt,ticks]of [[0,0],[.2,12],[1/120,0],[1/120,1]]){
   const before=calls;assert.equal(game._frame(dt),29);tracer.record(++stamp,1,{frameRateHz:60});
   const row=tracer.snapshot().latest;
   assert(row.fixedClock&&row.methodCalls,'per-frame fixed-clock and method-count metadata must be present');
   assert.equal(row.fixedClock.elapsedSeconds,dt);assert.equal(row.fixedClock.ticks,ticks);
   assert.equal(row.methodCalls['source-box']||0,ticks);assert.equal(row.methodCalls['source-capsule-distance']||0,ticks);
   assert.equal(calls-before,2*ticks);assert.deepEqual(row.sourceBVH,{queries:0,triangleTests:0});
   assert.equal(row.stages['source-capsule-distance'],undefined,'deep capsule wrapper counts without extra timing calls');
  }
  const report=JSON.parse(tracer.report());assert.equal(report.latest.fixedClock.ticks,1);
  assert.match(report.latest.sourceBVHCounterCoverage,/box\/capsule work is in methodCalls/);
 }finally{tracer.dispose();}
 assert.deepEqual([source.queryBox,source._capsuleDistance,physics._nativeContacts,game.match.update,game._frame],originals);
});

test('native count-only wrapper preserves exceptions and restores the exact source method',()=>{
 const error=new Error('capsule fault'),source={queryCount:0,triangleTests:0,_capsuleDistance(){throw error;}};
 const game={_frame(){source._capsuleDistance();}},original=source._capsuleDistance;
 const tracer=installHitchTracer(game,{env:{__G:{level:{native:true,triangleWorld:source}}}});
 try{
  assert.throws(()=>game._frame(1/60),e=>e===error);tracer.record(1,1);
  const calls=tracer.snapshot().latest.methodCalls;
  assert(calls,'failed capsule attempts must still be counted');
  assert.equal(calls['source-capsule-distance'],1);
 }finally{tracer.dispose();}
 assert.equal(source._capsuleDistance,original);
});

test('native ray tracer samples real callsites without stacking a stack trace on every query',()=>{
 let clock=0;
 const source={queryCount:0,triangleTests:0,ray(){this.queryCount++;this.triangleTests+=3;return null;}};
 const driveRays=()=>{for(let i=0;i<1025;i++)source.ray({x:i,y:0,z:0},{x:0,y:-1,z:0},10);};
 const game={_frame(){driveRays();}};
 const env={__G:{level:{native:true,triangleWorld:source}}};
 const tracer=installHitchTracer(game,{env,now:()=>clock});
 try{
  const stamp=clock;game._frame();tracer.record(stamp,2,{frameRateHz:60});
  const row=tracer.snapshot().latest;
  assert.equal(row.methodCalls['source-ray'],1025);
  assert.deepEqual(row.sourceBVH,{queries:1025,triangleTests:3075});
  const samples=row.sourceCallers['source-ray'];
  assert.ok(samples?.length);
  assert.ok(samples.some(item=>/driveRays/.test(item.caller)),
    'sampled stack must identify the immediate function that requested native rays');
  assert.ok(samples.every(item=>item.sampleStride===512));
  const chains=row.sourceCallerChains['source-ray'];
  assert.ok(chains?.some(item=>/driveRays/.test(item.chain)),
    'sampled caller chain must retain the parent call path beyond the immediate ray wrapper');
  assert.ok(chains.every(item=>item.sampleStride===512));
  assert.ok(chains.every(item=>item.chain.split(' <- ').length<=5),
    'caller-chain depth stays bounded');
 }finally{tracer.dispose();}
 assert.strictEqual(source.ray.toString().includes('this.queryCount++'),true);
});

test('frame trace flags contradictory frame-work clocks instead of blaming CPU owners',()=>{
 let clock=0;
 const game={_frame(){clock+=344;}};
 const tracer=installHitchTracer(game,{now:()=>clock});
 try{
  const stamp=clock;game._frame(1/60);tracer.record(stamp,40,{frameRateHz:60});
  const row=tracer.snapshot().latest;
  assert.equal(row.workTiming.wrapperMeasuredMs,344);
  assert.equal(row.workTiming.frameOwnerReportedMs,40);
  assert.equal(row.workTiming.consistent,false);
  assert.equal(row.cause,'instrumentation timing mismatch');
 }finally{tracer.dispose();}
});

function fakeWebGL() {
  const events = [];
  let ready = false, disjoint = false, qid = 0;
  const ext = {TIME_ELAPSED_EXT:0x88BF,GPU_DISJOINT_EXT:0x8FBB};
  const gl = {
    QUERY_RESULT_AVAILABLE:0x8867,QUERY_RESULT:0x8866,
    getExtension(name) { return name==='EXT_disjoint_timer_query_webgl2' ? ext:null; },
    createQuery() { const q={id:++qid};events.push(['create',q.id]);return q; },
    beginQuery(_t,q) { events.push(['begin',q.id]); },
    endQuery() { events.push(['end']); },
    getParameter() {return disjoint;},
    getQueryParameter(q,name) {
      events.push(['query',q.id,name]);
      if(name===this.QUERY_RESULT_AVAILABLE)return ready;
      if(!ready)throw Error('blocking result fetched without ready!');
      return 9_000_000;
    },
    deleteQuery(q) {events.push(['delete',q.id]);},
  };
  return {gl,events,renderer:{capabilities:{isWebGL2:true},getContext:()=>gl},
    setReady(v){ready=v;},setDisjoint(v){disjoint=v;}};
}
test('GPU timer uses EXT_disjoint_timer_query_webgl2 only, does not read unavailable results or block',()=>{
  const f=fakeWebGL(),t=createGpuRenderTimer(f.renderer,{every:1,maxPending:2});
  assert.equal(t.status,'sampling');
  assert.equal(t.begin(17),true);t.end();
  assert.deepEqual(t.poll(),[]);
  assert.ok(!f.events.some(x=>x[0]==='query'&&x[2]===f.gl.QUERY_RESULT));
  assert.ok(!f.events.some(x=>x[0]==='finish'||x[0]==='readPixels'));
  f.setReady(true);
  assert.deepEqual(t.poll(),[{id:17,ms:9}]);
  assert.equal(f.events.filter(x=>x[0]==='delete').length,1);
  t.dispose();
});
test('GPU timer discards disjoint timing, bounds pending query count and degrades gracefully',()=>{
  const f=fakeWebGL(),t=createGpuRenderTimer(f.renderer,{every:1,maxPending:2});
  for(let i=0;i<3;i++){const ok=t.begin(i);if(ok)t.end();}
  assert.equal(f.events.filter(x=>x[0]==='create').length,2,'max pending bounds memory');
  f.setDisjoint(true);
  assert.deepEqual(t.poll(),[]);
  assert.equal(t.status,'disjoint');
  assert.equal(f.events.filter(x=>x[0]==='delete').length,2);
  f.setDisjoint(false);f.setReady(true);
  assert.equal(t.begin(100),true);t.end();
  assert.deepEqual(t.poll(),[{id:100,ms:9}]);
  t.dispose();
  assert.equal(createGpuRenderTimer({capabilities:{isWebGL2:false}}).status,'unsupported');
  assert.equal(createGpuRenderTimer({capabilities:{isWebGL2:true},getContext(){throw Error('context lost');}}).status,'unsupported');
});
function worldFixture() {
  let now=10;
  const order=[];
  const task=(name,ms=1)=>({
    update(dt){order.push([name,dt]);now+=ms;},
  });
  const G={projectiles:task('projectiles',.3),env:task('environment',.4),
    fx:task('fx',.5),paint:{flush(dt){order.push(['paint',dt]);now+=2;}}};
  const gl=fakeWebGL();gl.setReady(true);
  let rt = null;
  Object.assign(gl.renderer, { render() {}, getRenderTarget: () => rt });
  function bindAtlas(paint) {
    paint.scene = {}; paint.rt = {}; paint.renderer = gl.renderer;
    paint._submitAtlas = () => {
      rt = paint.rt;
      try { gl.renderer.render(paint.scene); } finally { rt = null; }
    };
  }
  bindAtlas(G.paint);
  G.paint._drawQuads = G.paint._submitAtlas;
  const flush = G.paint.flush;
  G.paint.flush = function (...args) { flush.apply(this, args); this._drawQuads(); };
  const game={
    _frame(dt) {
      this.match.update(dt);G.projectiles.update(dt);G.paint.flush(dt);
      G.env.update(dt);G.fx.update(dt);this.rig.update(dt);
      this.R.render();this.showcase.render();this._updateHud(dt);
    },
    match:task('simulation',4),
    rig:task('camera',.5),
    showcase:{render(){order.push(['showcase']);now+=.5;}},
    _updateHud(dt){order.push(['hud',dt]);now+=.6;},
    R:{renderer:gl.renderer,dynScale:1,
      render(){order.push(['render']);now+=7;},
      setDynamicScale(x){order.push(['resolution',x]);now+=5;this.dynScale=x;}
    },
  };
  const env={__G:G};
  return {game,env,gl,order,bindAtlas,now:()=>now,tick(ms){now+=ms;}};
}
test('native Game._frame runs in identical order with stage timing enabled and restores methods',()=>{
  const a=worldFixture(),b=worldFixture();
  const oldFrame=b.game._frame,oldRender=b.game.R.render,oldPaint=b.env.__G.paint.flush;
  const tracer=installHitchTracer(b.game,{env:b.env,now:b.now,gpuEvery:1});
  a.game._frame(.016);
  const frameStart = b.now();
  b.game._frame(.016);
  assert.deepEqual(b.order,a.order);
  tracer.record(frameStart,b.now()-frameStart,{frameRateHz:60,phase:'practice',scale:1});
  const result=tracer.snapshot();
  assert.equal(result.capturedFrames,1);
  assert.equal(result.gpu,'sampling');
  assert.ok(result.latest);
  assert.equal(result.latest.mode,'practice');
  assert.ok(result.latest.stages.simulation>=4);
  assert.ok(result.latest.stages.paint>=2);
  assert.ok(result.latest.stages.render>=7);
  assert.equal(result.latest.gpuCommandsMs,9);
  assert.equal(result.latest.gpuPaintCommandsMs,null,'whole-frame measurement leaves paint unmeasured');
  assert.equal(result.gpuPaintSamples,0);
  assert.match(result.latest.cause,/CPU/);
  const text=tracer.report();
  assert.match(text,/"source": "local debug capture, no upload"/);
  assert.ok(!text.includes('userAgent'));
  tracer.dispose();
  assert.strictEqual(b.game._frame,oldFrame);
  assert.strictEqual(b.game.R.render,oldRender);
  assert.strictEqual(b.env.__G.paint.flush,oldPaint);
});
test('renderer resize before Game._frame gets attributed on the next frame, not lost',()=>{
  const f=worldFixture();
  const tracer=installHitchTracer(f.game,{env:f.env,now:f.now});
  f.game._frame(.016);
  tracer.record(f.now(),18,{frameRateHz:60,phase:'practice'});
  f.game.R.setDynamicScale(.75);
  f.game._frame(.016);
  tracer.record(f.now(),18,{frameRateHz:60,phase:'practice',scale:.75});
  const rec=tracer.snapshot().latest;
  assert.equal(rec.scale,.75);
  assert.deepEqual(rec.events.map(e=>e.event),['render-target-resize']);
  assert.equal(rec.events[0].cpuMs,5);
  tracer.dispose();
});
test('long task observer is optional; sustained frame spikes are captured with bounded rings',()=>{
  const f=worldFixture();
  let cb;
  class LongTasks {
    static supportedEntryTypes=['longtask'];
    constructor(fn){cb=fn;}
    observe(){ }
    disconnect(){this.stopped=true;}
  }
  f.env.PerformanceObserver=LongTasks;
  const tracer=installHitchTracer(f.game,{env:f.env,now:f.now,maxFrames:30,gpuEvery:10});
  for(let i=0;i<90;i++){
    f.tick(17);
    f.game._frame(.016);
    tracer.record(f.now(),i===49?56:18,{frameRateHz:60,phase:'practice'});
  }
  cb({getEntries(){return[{startTime:f.now()-5,duration:65}];}});
  f.tick(17);f.game._frame(.016);tracer.record(f.now(),60,{frameRateHz:60,phase:'practice'});
  const report=tracer.snapshot();
  assert.equal(report.capturedFrames,30);
  assert.ok(report.hitchCount<=40);
  assert.equal(report.longTaskObserver,'available');
  assert.equal(report.longTaskCount,1);
  assert.ok(report.recentHitches.length<=12);
  tracer.reset();
  assert.equal(tracer.snapshot().capturedFrames,0);
  tracer.dispose();
});
test('opt-in profileRange=1 dynamically attaches tracer to existing page recorder, no normal runtime import',async()=>{
  const f=worldFixture();
  const nodes=[];
  const doc={body:{appendChild(x){nodes.push(x);}},documentElement:{lang:'en'},
    createElement(name){return {nodeName:name,style:{},dataset:{},children:[],setAttribute(){},
      appendChild(child){this.children.push(child);},
      addEventListener(event,fn){(this.listeners ||= {})[event]=fn;},
      remove(){this.removed=true;},focus(){},select(){}}}};
  f.env.document=doc;
  f.env.navigator={clipboard:{writeText:async text=>{f.copied=text;}}};
  const p=createFrameTimingProbe({env:f.env,game:f.game,now:f.now});
  const tracer=await p.ready;
  assert.ok(tracer, p.snapshot().traceError || 'frame tracer should initialize');
  const trialControls=nodes.find(n=>n.id==='inkwave-debug-ab-controls');
  const controlButtons=trialControls?.children.filter(n=>n.nodeName==='button');
  assert.deepEqual(controlButtons.map(n=>n.dataset.debugTrial).filter(Boolean),['idle','fire'],
    'existing A/B buttons remain on the on-device control bar');
  assert.deepEqual(controlButtons.map(n=>n.dataset.debugBreakdown).filter(Boolean),['full','parts','deep','pace','stall','worker'],'one button per automatic breakdown');
  assert.equal(controlButtons.length,8);
  const densitySelector=trialControls.children.find(n=>n.id==='inkwave-debug-density');
  assert.ok(densitySelector,'user can choose normal, 60% or 100% render density');
  assert.deepEqual(densitySelector.children.map(n=>n.value),['auto','low','high']);
  densitySelector.value='low';
  densitySelector.listeners.change();
  assert.equal(f.game.R.dynScale,.6,'diagnostic selector locks the actual render density');
  assert.equal(p.beginTrial('idle'),true,'idle capture can be requested from the opt-in profiler');
  f.game._frame(.016);
  p.record(f.now(),18,{phase:'practice',frameRateHz:60});
  const snap=p.snapshot();
  assert.equal(snap.trace.capturedFrames,1);
  assert.ok(snap.trace.latest.stages.paint>=2);
  assert.equal(typeof p.report(),'string');
  await nodes.find(n=>n.id==='inkwave-copy-frame-trace').listeners.click();
  assert.equal(JSON.parse(f.copied).schema,'inkwave-v1');
  assert.equal(nodes.filter(n=>n.nodeName==='button').length,1);
  p.dispose();
  assert.equal(f.game.R.dynScale,1,'closing Debug profiler restores the original render density');
  assert.equal(trialControls.removed,true,'A/B control bar is destroyed on disable');
  assert.strictEqual(f.env.__inkwaveRangePerf,undefined);
  const off=createFrameTimingProbe({env:{},now:f.now});
  assert.equal(await off.ready,null);
  assert.equal(off.snapshot().gpuTimeMs,'unmeasured');
});
test('final shipped main and platform override both connect the opt-in profiler',()=>{
  const raw=fs.readFileSync(new URL('../../../inkwave-public/src/main.js',import.meta.url),'utf8');
  const main=adaptBuildSource('src/main.js',raw);
  assert.match(main,/createFrameTimingProbe\(\{ env: globalThis, game: this \}\)/);
  assert.ok(main.includes("if (probeEnabled) import('../patches/local-quality/range-frame-profiler.mjs')"), 'live opt-in remains lazily loaded');
  assert.ok(main.includes('settings?.debugMode === true'), 'persisted setting gates the optional profiler');
  assert.match(main,/_iwProfilerEpoch === epoch/, 'stale async opt-in setup never revives a disabled profiler');
  assert.ok(!main.includes("from '../patches/local-quality/range-hitch-tracer.mjs'"),
    'GPU profiler must not enter static game imports');
  assert.doesNotThrow(()=>new vm.SourceTextModule(main));
  // The runtime replaces Game._loop; the original source-only gate missed
  // that the actual frame owner never started the opt-in profiler.
  const platform=fs.readFileSync(new URL('../platform-game.mjs',import.meta.url),'utf8');
  assert.ok(platform.includes('P._loop = function () { ensure(this).driver.start(); };'));
  assert.ok(platform.includes('game._rangeFrameProbe = createFrameTimingProbe({ env, game, retainedAB });'));
  assert.ok(platform.includes("import('./range-frame-profiler.mjs')"),
    'actual platform owner must lazy-load the opt-in profiler');
  assert.ok(platform.includes('r.syncProfiler = () => {'));
  assert.ok(platform.includes('game.settings?.debugMode === true'));
  assert.ok(platform.includes('r.disposeProfiler?.()'));
  assert.ok(platform.includes('probe.record(frameStart, frameEnd - frameStart, {') || platform.includes('probe.record(frameStart, env.performance.now() - frameStart, {'));
  assert.ok(!platform.includes('import { createFrameTimingProbe }'),
    'normal startup must not eagerly import profiling');
});

test('Playwright polls an entirely synchronous, completed Practice Range trace', () => {
  const source = fs.readFileSync(new URL('../../../scripts/check-inkwave-range.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes('page.waitForFunction(profileRangeAcceptanceSnapshot,'), 'browser gate must use synchronous inspector');
  assert.equal(profileRangeAcceptanceSnapshot.constructor.name, 'Function');
  assert.strictEqual(profileRangeAcceptanceSnapshot({}), false);
  const trace = { capturedFrames: 11, gpu: 'unsupported', gpuSamples: 0,
    latest: { id: 12, stages: { paint: 1.4, render: 3.6 } } };
  const env = {
    __G: { match: { range: {}, state: 'playing' } },
    __inkwaveRangePerf: { snapshot: () => ({ mode: 'practice', trace }),
      report: () => JSON.stringify({ schema: 'inkwave-frame-trace-v1' }) },
    document: { querySelector: () => ({}) },
    // Simulate a cached dynamic import absent from ResourceTiming.
    performance: { getEntriesByType: () => [] },
  };
  assert.strictEqual(profileRangeAcceptanceSnapshot(env), false, 'must wait for twelve frames');
  trace.capturedFrames = 12;
  const found = profileRangeAcceptanceSnapshot(env);
  assert.equal(found.collected, 12);
  assert.equal(found.reportSchema, 'inkwave-frame-trace-v1');
  assert.deepEqual(found.stageNames, ['paint', 'render']);
  assert.equal(found.profileButton, true);
  assert.equal(found.tracerRuntimeInstalled, true, 'tracer must produce actual attributed frames even with no ResourceTiming URL');
  trace.latest.id = undefined;
  assert.equal(profileRangeAcceptanceSnapshot(env).tracerRuntimeInstalled, false, 'a missing live frame id cannot fake a loaded tracer');
  trace.latest.id = 12;
  assert.equal(found.then, undefined, 'never return a Promise to Playwright waitForFunction');
  env.__G.match.state = 'intro';
  assert.strictEqual(profileRangeAcceptanceSnapshot(env), false, 'requires live playing range');
  env.__G.match.state = 'playing';
  env.__inkwaveRangePerf.snapshot = () => ({ traceError: 'failed dynamic import' });
  assert.deepEqual(profileRangeAcceptanceSnapshot(env), { traceError: 'failed dynamic import' });
});

test('native opt-in tracer counts actual BVH triangles and nested ground, brain and paint CPU without changing calls',()=>{
 const f=worldFixture(),G=f.env.__G;
 const source={
   queryCount:0,triangleTests:0,
   ray(){this.queryCount++;this.triangleTests+=37;f.tick(.6);},
   queryBox(){f.tick(.1);},sweepSphere(){f.tick(.1);}
 };
 G.level={native:true,triangleWorld:source};
 G.physics={
   raycast(){source.ray();f.tick(.2);},
   groundProbe(){this.raycast();f.tick(.3);},
   collideBody(){f.tick(.15);},_nativeContacts(){f.tick(.2);}
 };
 G.nav={path(){f.tick(.4);}};
 G.paint.splat=function(){f.tick(.5);};
 G.paint.regionStats=function(){f.tick(.2);};
 const actor={bot:{update(){G.physics.groundProbe();f.tick(.4);}},
   character:{update(){f.tick(.5);}},update(){this.character.update();f.tick(.25);}};
 f.game.match.actors=[actor];G.match=f.game.match;
 const originalBrain=actor.bot.update,originalRay=source.ray;
 f.game.match.update=function(dt){actor.bot.update(dt);actor.update(dt);G.nav.path();G.paint.splat();f.tick(.2);};
 const fixtureUpdate=f.game.match.update;
 const trace=installHitchTracer(f.game,{env:f.env,now:f.now,gpuEvery:4});
 f.game._frame(1/60);trace.record(f.now(),35,{frameRateHz:60,phase:'battle'});
 const last=trace.snapshot().latest;
 assert.deepEqual(last.sourceBVH,{queries:1,triangleTests:37});
 assert(last.stages['ground-ring']>=.9);
 assert(last.stages['source-ray']>=.5);
 assert(last.stages['brain-0']>=1.3);
 assert(last.stages['character-0']>=.4);
 assert(last.stages['paint-splat']>=.4);
 assert(last.topNativeScopes.some(x=>x.name==='brain-0'));
 assert.match(trace.report(),/"sourceBVH"/);
 trace.dispose();
 assert.strictEqual(actor.bot.update,originalBrain);
 assert.strictEqual(source.ray,originalRay);
 assert.strictEqual(f.game.match.update,fixtureUpdate,'tracer restores the match wrapper installed before profiling');
});

test('native profiler drops retired world and actor hooks after a stage switch without retaining owners',()=>{
 const f=worldFixture(),G=f.env.__G;
 const oldWorld={native:true,triangleWorld:{queryCount:0,triangleTests:0,ray(){}}};
 const actor={update(){},bot:{update(){}},character:{update(){}}};
 G.level=oldWorld; G.physics={groundProbe(){}};
 G.nav={path(){}};f.game.match.actors=[actor];G.match=f.game.match;
 const originalActor=actor.update,originalBrain=actor.bot.update;
 const tracer=installHitchTracer(f.game,{env:f.env,now:f.now});
 f.game._frame(.016);tracer.record(f.now(),18,{phase:'battle'});
 assert.notStrictEqual(actor.update,originalActor);
 assert.notStrictEqual(actor.bot.update,originalBrain);
 G.level={native:false};G.physics={groundProbe(){}};
 G.nav={path(){}};f.game.match.actors=[];
 f.game._frame(.016);tracer.record(f.now(),18,{phase:'battle'});
 assert.strictEqual(actor.update,originalActor,'retired actor hook must be removed');
 assert.strictEqual(actor.bot.update,originalBrain,'retired bot hook must be removed');
 assert.equal(tracer.snapshot().latest.sourceBVH,null);
 tracer.dispose();
});


test('deferred GPU results backfill a stopped capture even after its frames leave the HUD ring',()=>{
 const f=worldFixture();
 f.gl.setReady(false);
 const tracer=installHitchTracer(f.game,{env:f.env,now:f.now,maxFrames:30,gpuEvery:1,gpuMode:'pass-rotate'});
 try {
  tracer.startCapture();
  for(let i=0;i<100;i++){
   f.game._frame(1/60);
   tracer.record(f.now(),4,{frameRateHz:60,phase:'practice',scale:1});
  }
  const before=JSON.parse(tracer.captureReport());
  assert.equal(before.recordedFrames,100);
  assert.equal(before.frames[0].gpuCommandsMs,null);
  assert.equal(before.frames[0].gpuPaintCommandsMs,null);
  assert.equal(tracer.snapshot().gpuMaxMs,null,
    'no GPU samples is unknown, never the numeric 0ms');
  const originalCPU=before.frames[0].stages.render;
  tracer.stopCapture();
  f.gl.setReady(true);
  const after=JSON.parse(tracer.captureReport());
  assert.equal(after.status,'stopped');
  assert.equal(after.frames[0].gpuCommandsMs,9);
  assert.equal(after.frames[0].gpuPaintCommandsMs,null);
  assert.equal(after.frames[1].gpuPaintCommandsMs,9);
  assert.equal(after.frames[1].gpuCommandsMs,null);
  assert.equal(after.frames[0].stages.render,originalCPU,
    'CPU measurements remain frozen at record time');
  assert.equal(tracer.snapshot().gpuMaxMs,null,
    'old settled capture frames must not masquerade as samples in the current HUD ring');
 } finally { tracer.dispose(); }
});

test('GPU capture byte limit holds after deferred timer values replace nulls',()=>{
 const f=worldFixture();
 f.gl.setReady(false);
 const tracer=installHitchTracer(f.game,{env:f.env,now:f.now,gpuEvery:1});
 try {
  tracer.startCapture({byteLimit:8192});
  for(let i=0;i<120;i++){
   f.game._frame(1/60);
   tracer.record(f.now(),4,{frameRateHz:60,phase:'practice',scale:1});
  }
  f.gl.setReady(true);
  const report=tracer.captureReport();
  const capture=JSON.parse(report);
  assert.equal(capture.reason,'byte-limit');
  assert.ok(capture.recordedFrames>0);
  assert.ok(new TextEncoder().encode(report).byteLength<=8192);
 } finally { tracer.dispose(); }
});

test('Tier 0.1: rotate paint slot times one _drawQuads call, with no query nesting', () => {
  const f = worldFixture();
  const G = f.env.__G;
  let drawCalls = 0;
  G.paint = {
    flush() { f.order.push(['paint']); f.tick(1); },
    _drawQuads() { drawCalls++; this._submitAtlas(); f.tick(0.5); },
  };
  f.bindAtlas(G.paint);
  let nestedDuringRender = false;
  f.game.R.render = () => {
    if (nestedDuringRender) G.paint._drawQuads();
    f.tick(5);
  };
  f.game._frame = function (dt) {
    G.paint.flush(dt);
    G.paint._drawQuads();
    G.paint._drawQuads();
    G.paint._drawQuads();
    this.R.render();
  };
  f.gl.setReady(false);
  const tracer = installHitchTracer(f.game, { env: f.env, now: f.now, gpuEvery: 1, gpuMode: 'pass-rotate' });
  try {
    tracer.startCapture();
    // Slot one: whole render, including a paint call nested inside it.
    nestedDuringRender = true;
    f.game._frame(1 / 60);
    tracer.record(f.now(), 10, { frameRateHz: 60, phase: 'battle', scale: 1 });
    assert.equal(drawCalls, 4);
    assert.equal(f.gl.events.filter(e => e[0] === 'begin').length, 1);
    // Slot two: only the first _drawQuads, even with later repeated calls.
    f.gl.events.length = 0;
    f.game._frame(1 / 60);
    tracer.record(f.now(), 10, { frameRateHz: 60, phase: 'battle', scale: 1 });
    assert.equal(drawCalls, 8);
    let open = 0;
    for (const ev of f.gl.events) {
      if (ev[0] === 'begin') open++;
      if (ev[0] === 'end') open--;
      assert.ok(open >= 0 && open <= 1, 'TIME_ELAPSED_EXT queries must never overlap');
    }
    assert.equal(open, 0);
    assert.equal(f.gl.events.filter(e => e[0] === 'begin').length, 1);
    f.gl.setReady(true);
    const snap = tracer.snapshot();
    assert.equal(snap.latest.gpuPaintCommandsMs, 9);
    assert.equal(snap.gpuPaintSamples, 1);
    assert.equal(snap.latest.gpuCommandsMs, null);
    const cap = JSON.parse(tracer.captureReport());
    assert.equal(cap.frames[0].gpuCommandsMs, 9);
    assert.equal(cap.frames[0].gpuPaintCommandsMs, null);
    assert.equal(cap.frames[1].gpuPaintCommandsMs, 9, 'capture backfills the exact deferred paint sample');
  } finally {
    tracer.dispose();
  }
});

test('Tier 0.1/0.2: createGpuRenderTimer exposes active getter, frame-ID cadence, and defaults to odd every=7', () => {
  const f = fakeWebGL();
  const t = createGpuRenderTimer(f.renderer);
  assert.equal(t.active, false);
  // Frames 1..6: multiple calls per frame must NOT advance frame count prematurely
  for (let frameId = 1; frameId <= 6; frameId++) {
    assert.equal(t.begin(frameId), false);
    assert.equal(t.begin(frameId), false);
    assert.equal(t.active, false);
  }
  // Frame 7: sampled once, including sequential calls
  assert.equal(t.begin(7), true);
  assert.equal(t.active, true);
  assert.equal(t.begin(7), false, 'cannot nest begin while already active');
  t.end();
  assert.equal(t.active, false);
  assert.equal(t.begin(7), false, 'the one-frame query budget is spent even after end');
  // Frame 8: not sampled
  assert.equal(t.begin(8), false);
  t.dispose();
});

test('Tier 0.2: default gpuEvery=7 breaks halfRateShadow period-2 phase lock and records shadowUpdated before render', () => {
  const f = worldFixture();
  const shadowMap = { enabled: true, autoUpdate: false, needsUpdate: false };
  f.game.R.renderer.shadowMap = shadowMap;
  f.game.R.render = () => {
    // Three.js clears needsUpdate during render; tracer must capture it before render runs.
    shadowMap.needsUpdate = false;
    f.tick(5);
  };
  const tracer = installHitchTracer(f.game, { env: f.env, now: f.now });
  try {
    tracer.startCapture();
    for (let i = 1; i <= 14; i++) {
      shadowMap.needsUpdate = (i % 2 === 1);
      f.game._frame(1 / 60);
      tracer.record(f.now(), 8, { frameRateHz: 60, phase: 'battle', scale: 1 });
    }
    const cap = JSON.parse(tracer.captureReport());
    const sampled = cap.frames.filter(r => r.gpuCommandsMs !== null);
    assert.deepEqual(sampled.map(r => r.id), [7, 14], 'default gpuEvery=7 samples frames 7 and 14');
    assert.equal(sampled[0].shadowUpdated, true, 'frame 7 had shadowMap.needsUpdate=true before render');
    assert.equal(sampled[1].shadowUpdated, false, 'frame 14 had shadowMap.needsUpdate=false before render');
  } finally {
    tracer.dispose();
  }
});

test('Tier 0.3: inspectScene reads _composerUsesPackedTarget and debug-ab-runtime resolves effective bloom', () => {
  const f = worldFixture();
  f.game.R.scene = { isScene: true, visible: true, children: [] };
  f.game.R.composer = { passes: [], renderTarget1: { depthBuffer: false }, renderTarget2: { samples: 0 } };
  f.game.R._composerUsesPackedTarget = true;
  const tracer = installHitchTracer(f.game, { env: f.env, now: f.now });
  try {
    assert.equal(tracer.snapshot().scene.pipeline.rt.packed, true);
    f.game.R._composerUsesPackedTarget = false;
    f.game.R._composerPacked = true;
    assert.equal(tracer.snapshot().scene.pipeline.rt.packed, false, 'explicit _composerUsesPackedTarget=false takes precedence');
    delete f.game.R._composerUsesPackedTarget;
    assert.equal(tracer.snapshot().scene.pipeline.rt.packed, true, 'falls back to _composerPacked when absent');

    let clock = 0;
    f.game.settings = { quality: 'low', bloom: true, shadows: true };
    f.game.R.q = { bloom: false };
    const ab = installDebugAB({ probe: {}, tracer, game: f.game, env: f.env, now: () => clock });
    try {
      ab.start('idle');
      assert.equal(ab.comparison().idle, null);
      clock = 6500;
      ab.frame();
      // Finish with 1 frame so we can inspect meta
      f.game._frame(1 / 60);
      tracer.record(100, 5, { frameRateHz: 60 });
      f.game._frame(1 / 60);
      tracer.record(116, 5, { frameRateHz: 60 });
      clock = 0;
      ab.start('idle');
      clock = 1500;
      ab.frame();
      clock = 6500;
      ab.frame();
      assert.equal(ab.comparison().idle.meta.bloom, false, 'effective bloom is false when R.q.bloom is false');

      f.game.R.q = { bloom: true };
      clock = 0;
      ab.start('fire');
      clock = 1500;
      ab.frame();
      clock = 6500;
      ab.frame();
      assert.equal(ab.comparison().fire.meta.bloom, true, 'effective bloom is true when both R.q.bloom and settings.bloom are true');

      f.game.settings.bloom = false;
      clock = 0;
      ab.start('fire');
      clock = 1500;
      ab.frame();
      clock = 6500;
      ab.frame();
      assert.equal(ab.comparison().fire.meta.bloom, false, 'effective bloom is false when settings.bloom is false');

      delete f.game.R.q;
      f.game.settings.bloom = true;
      clock = 0;
      ab.start('fire');
      clock = 1500;
      ab.frame();
      clock = 6500;
      ab.frame();
      assert.equal(ab.comparison().fire.meta.bloom, true, 'falls back to settings.bloom when R.q is absent');
    } finally {
      ab.dispose();
    }
  } finally {
    tracer.dispose();
  }
});

test('Tier 0.4: profiler wrapping preserves canonical fast paths on native and legacy physics/world while rejecting real overrides', async () => {
  const ctx = await setupNativePhysics();
  const { level, world, physics } = ctx.make(false);
  const env = { __G: { level, physics } };
  let batchCalls = 0, singleRayCalls = 0;
  const origBatch = world.rayDownBatch;
  const game = { _frame() {} };
  const tracer = installHitchTracer(game, { env });
  try {
    // Trigger rebind() so profiler wraps world.ray, physics.raycast, level.queryBlocks
    game._frame(1 / 60);
    const sym = Symbol.for('inkwave.profilerWrappedOriginal');
    assert.equal(Object.prototype[sym], undefined, 'Object.prototype must not be polluted');
    assert.notStrictEqual(world.ray, ctx.CurrentWorld.prototype.ray, 'world.ray is wrapped by profiler');
    assert.equal(world.hasCanonicalRay(), true, 'TriangleWorld.hasCanonicalRay unwraps profiler wrapper');
    assert.notStrictEqual(physics.raycast, ctx.NativePhysics.prototype.raycast, 'physics.raycast is wrapped by profiler');

    // NativePhysics.groundProbe must still take the canonical rayDownBatch fast path
    world.rayDownBatch = function (...args) { batchCalls++; return origBatch.apply(this, args); };
    const gh = new ctx.GroundHit();
    physics.groundProbe(0, 3, 0, 0.5, 4, 0.35, gh);
    assert.equal(gh.hit, true);
    assert.equal(batchCalls > 0 || world.hasWalkableInBox != null, true, 'native groundProbe uses fast path');

    // NativePhysics.los must still use canonical boolean ray path instead of super.los -> physics.raycast
    let losRaycastCalls = 0;
    const origSuperLos = ctx.Physics.prototype.los;
    ctx.Physics.prototype.los = function (...args) { losRaycastCalls++; return origSuperLos.apply(this, args); };
    try {
      const clear = physics.los(ctx.V(0, 5, 0), ctx.V(1, 5, 0));
      assert.equal(clear, true);
      assert.equal(losRaycastCalls, 0, 'NativePhysics.los stays on canonical fast path when profiler-wrapped');
    } finally {
      ctx.Physics.prototype.los = origSuperLos;
    }

    // Legacy Level + Physics canonical guards must also unwrap profiler wrappers
    const legacyLayout = {
      bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
      spawnPads: [[0, 1, -5], [0, 1, 5]],
      spawnBarrier: 0,
      single: [{ kind: 'box', min: [-6, 0, -6], max: [6, 1, 6] }],
      half: [],
    };
    const legacyLevel = new ctx.Level(legacyLayout);
    const legacyPhysics = new ctx.Physics(legacyLevel);
    env.__G = { level: legacyLevel, physics: legacyPhysics };
    game._frame(1 / 60);
    assert.notStrictEqual(legacyLevel.queryBlocks, ctx.Level.prototype.queryBlocks);
    assert.notStrictEqual(legacyPhysics.raycast, ctx.Physics.prototype.raycast);
    assert.ok(legacyLevel.queryFaceBlock(0, []) !== null, 'Level.queryFaceBlock unwraps profiler wrapper');
    const cols = legacyLevel.queryGroundColumns(0, 0, 0.35, [[1, 0]], []);
    assert.ok(cols !== null, 'Level.queryGroundColumns unwraps profiler wrapper');
    assert.ok(legacyLevel.queryClearanceBlocks(0, 0, 0.4, []) !== null, 'Level.queryClearanceBlocks unwraps profiler wrapper');

    // Legacy Physics.groundProbe must still invoke level.queryGroundColumns
    let colCalls = 0;
    const origCols = legacyLevel.queryGroundColumns;
    legacyLevel.queryGroundColumns = function (...args) { colCalls++; return origCols.apply(this, args); };
    legacyPhysics.groundProbe(0, 1.5, 0, 0.5, 2, 0.35, new ctx.GroundHit());
    assert.equal(colCalls, 1, 'legacy Physics.groundProbe unwraps profiler-wrapped raycast');

    // Genuine user/test override must STILL return false / null even if wrapped by profiler
    const customRay = function (...args) { singleRayCalls++; return ctx.CurrentWorld.prototype.ray.apply(this, args); };
    world.ray = customRay;
    const customQuery = function (...args) { return ctx.Level.prototype.queryBlocks.apply(this, args); };
    legacyLevel.queryBlocks = customQuery;
    env.__G = { level, physics };
    game._frame(1 / 60);
    assert.equal(world.hasCanonicalRay(), false, 'real override on world.ray is NOT treated as canonical');
    const outputs = [new ctx.Hit(), new ctx.Hit()];
    world.rayDownBatch([ctx.V(0, 3, 0), ctx.V(1, 3, 0)], 5, {}, outputs);
    assert.equal(singleRayCalls, 2, 'rayDownBatch falls back to custom ray override');
    assert.equal(legacyLevel.queryFaceBlock(0, []), null, 'real override on level.queryBlocks is NOT treated as canonical');
    assert.equal(legacyLevel.queryGroundColumns(0, 0, 0.35, [[1, 0]], []), null);
    assert.equal(legacyLevel.queryClearanceBlocks(0, 0, 0.4, []), null);
  } finally {
    tracer.dispose();
  }
});

test('Wave 2: createGpuRenderTimer tracks stats counters and context-lost recovery', () => {
  const f = fakeWebGL();
  const t = createGpuRenderTimer(f.renderer, { every: 1, maxPending: 2 });
  assert.equal(t.begin(1), true);
  assert.equal(t.begin(1), false); // droppedActive
  t.end();
  assert.equal(t.begin(2), true);
  t.end();
  assert.equal(t.begin(3), false); // droppedPending (maxPending=2)
  let st = t.stats();
  assert.equal(st.targetFrames, 3);
  assert.equal(st.submitted, 2);
  assert.equal(st.settled, 0);
  assert.equal(st.droppedActive, 1);
  assert.equal(st.droppedPending, 1);
  assert.equal(st.pending, 2);

  f.setDisjoint(true);
  assert.deepEqual(t.poll(), []);
  st = t.stats();
  assert.equal(st.status, 'disjoint');
  assert.equal(st.disjoint, 2);
  assert.equal(st.pending, 0);

  f.setDisjoint(false);
  f.setReady(true);
  assert.equal(t.begin(4), true);
  t.end();
  assert.deepEqual(t.poll(), [{ id: 4, ms: 9 }]);
  assert.equal(t.stats().settled, 1);

  t.markContextLost();
  assert.equal(t.status, 'context-lost');
  assert.equal(t.stats().status, 'context-lost');
  assert.equal(t.begin(5), false);
  t.dispose();
});

test('Wave 2: webglcontextlost marks timers context-lost and webglcontextrestored recovers sampling', () => {
  const f = worldFixture();
  const listeners = new Map();
  f.game.R.renderer.domElement = {
    width: 800, height: 600,
    addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
    removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter(x => x !== fn)); },
  };
  const tracer = installHitchTracer(f.game, { env: f.env, now: f.now, gpuEvery: 1 });
  try {
    let s = f.now(); f.game._frame(1 / 60); tracer.record(s, f.now() - s, { frameRateHz: 60 });
    assert.equal(tracer.snapshot().gpu, 'sampling');
    assert.equal(tracer.snapshot().latest.gpuCommandsMs, 9);

    for (const fn of listeners.get('webglcontextlost') || []) fn();
    assert.equal(tracer.snapshot().gpu, 'context-lost');
    assert.equal(tracer.snapshot().gpuStats.scene.status, 'context-lost');
    s = f.now(); f.game._frame(1 / 60); tracer.record(s, f.now() - s, { frameRateHz: 60 });
    assert.equal(tracer.snapshot().latest.gpuCommandsMs, null, 'context-lost never records 0ms');

    for (const fn of listeners.get('webglcontextrestored') || []) fn();
    s = f.now(); f.game._frame(1 / 60); tracer.record(s, f.now() - s, { frameRateHz: 60 });
    assert.equal(tracer.snapshot().gpu, 'sampling', 'GPU timer recovers after webglcontextrestored');
    assert.equal(tracer.snapshot().latest.gpuCommandsMs, 9);
  } finally {
    tracer.dispose();
  }
});

test('Wave 2: delayed GPU and longtask settlement never overwrite instrumentation timing mismatch', () => {
  const f = worldFixture();
  f.gl.setReady(false);
  let ltCb = null;
  class LT {
    static supportedEntryTypes = ['longtask'];
    constructor(fn) { ltCb = fn; }
    observe() {}
    disconnect() {}
  }
  f.env.PerformanceObserver = LT;
  const tracer = installHitchTracer(f.game, { env: f.env, now: f.now, gpuEvery: 1 });
  try {
    const start = f.now();
    f.game._frame(1 / 60);
    // Report contradictory workMs (1ms vs ~15.8ms measured)
    tracer.record(start, 1, { frameRateHz: 60 });
    assert.equal(tracer.snapshot().latest.cause, 'instrumentation timing mismatch');

    // Now settle GPU query and fire async longtask callback
    f.gl.setReady(true);
    tracer.pollGpu();
    ltCb({ getEntries: () => [{ startTime: start, duration: 80 }] });
    const latest = tracer.snapshot().latest;
    assert.equal(latest.gpuCommandsMs, 9);
    assert.equal(latest.longTaskMs, 80);
    assert.equal(latest.cause, 'instrumentation timing mismatch', 'delayed settlement must not clobber timing mismatch');
  } finally {
    tracer.dispose();
  }
});

test('Wave 2: hitches align to 240-frame window, exclude event-only frames, and longTasks is null when unsupported', () => {
  const f = worldFixture();
  // No PerformanceObserver -> unsupported
  const tracer = installHitchTracer(f.game, { env: f.env, now: f.now, maxFrames: 300, gpuEvery: 7 });
  try {
    // 1 baseline frame + 50 hitch frames (> 40 old cap) + 5 within-budget event-only frames
    { const s0 = f.now(); f.game._frame(1 / 60); tracer.record(s0, f.now() - s0, { frameRateHz: 60 }); }
    for (let i = 0; i < 50; i++) {
      f.tick(50);
      const s = f.now();
      f.game._frame(1 / 60);
      tracer.record(s, f.now() - s, { frameRateHz: 60 });
    }
    for (let i = 0; i < 5; i++) {
      f.tick(1);
      f.game.R.setDynamicScale(i % 2 === 0 ? 0.75 : 1);
      const s = f.now();
      f.game._frame(1 / 60);
      tracer.record(s, 5, { frameRateHz: 60 }); // within budget, has event
    }
    const snap = tracer.snapshot();
    assert.equal(snap.longTaskObserver, 'unsupported');
    assert.equal(snap.longTaskCount, null, 'unsupported longtask observer reports null, never 0');
    assert.equal(snap.latest.longTaskMs, null);
    assert.equal(snap.hitchWindowFrames, 56);
    assert.equal(snap.hitchCount, 50, 'hitches are not capped at 40 and exclude event-only frames');
    assert.equal(snap.eventFrameCount, 5, 'event-only frames are tracked separately');
    assert.equal(snap.recentHitches.length, 12);
  } finally {
    tracer.dispose();
  }
});

test('Pass-rotate retains top-level cadence and keeps pass/paint results out of whole-frame GPU statistics', () => {
  const f = worldFixture();
  let drawPaint = false;
  f.env.__G.paint._drawQuads = () => { if (drawPaint) { f.env.__G.paint._submitAtlas(); f.tick(0.5); } };
  const passA = { enabled: true, name: 'PassA', render() {} };
  f.game.R.renderPass = passA;
  f.game.R.composer = { passes: [passA], render() { passA.render(); } };
  f.game.R.render = () => { f.game.R.composer.render(); f.tick(3); };
  f.game._frame = function () {
    if (drawPaint) f.env.__G.paint._drawQuads();
    this.R.render();
  };
  const tracer = installHitchTracer(f.game, { env: f.env, now: f.now, gpuEvery: 2, gpuMode: 'pass-rotate' });
  try {
    tracer.startCapture();
    // Every odd frame is unsampled. Even frames rotate whole, paint, scene.
    for (let i = 1; i <= 6; i++) {
      drawPaint = (i % 2 === 0); // paint only happens on even frames
      const s = f.now();
      f.game._frame(1 / 60);
      tracer.record(s, f.now() - s, { frameRateHz: 60 });
    }
    const cap = JSON.parse(tracer.captureReport());
    assert.equal(cap.frames[1].id, 2);
    assert.equal(cap.frames[1].gpuCommandsMs, 9, 'frame 2 whole-frame slot populates gpuCommandsMs');
    assert.equal(cap.frames[1].gpuPaintCommandsMs, null);
    assert.equal(cap.frames[3].id, 4);
    assert.equal(cap.frames[3].gpuCommandsMs, null);
    assert.equal(cap.frames[3].gpuPaintCommandsMs, 9, 'paint slot keeps even-frame cadence');
    assert.equal(cap.frames[5].gpuCommandsMs, null, 'individual pass does not pollute whole-frame timings');
    assert.equal(cap.frames[5].gpuPasses.scene, 9);
    assert.equal(cap.frames[5].gpuPaintCommandsMs, null);
    assert.ok(!f.gl.events.some(e => e[0] === 'finish' || e[0] === 'readPixels'));
  } finally {
    tracer.dispose();
  }
});

test('Wave 3: rebind cost is attributed to workTiming.rebindMs instead of causing false instrumentation timing mismatch', () => {
  let clock = 100;
  const game = {
    match: { update() {} },
    _frame() { clock += 10; },
  };
  let rebindSimulated = false;
  const env = {
    __G: {
      get level() {
        // Simulate a 15ms stall during rebind() on the first frame
        if (!rebindSimulated) { rebindSimulated = true; clock += 15; }
        return null;
      },
    },
  };
  const tracer = installHitchTracer(game, { env, now: () => clock });
  try {
    const stamp = clock; // 100
    game._frame(1 / 60); // rebind takes 15ms (100->115), body takes 10ms (115->125)
    tracer.record(stamp, clock - stamp, { frameRateHz: 60 }); // reported = 25ms
    const row = tracer.snapshot().latest;
    assert.equal(row.workTiming.consistent, true, 'rebind time accounted for; no false timing mismatch');
    assert.equal(row.workTiming.wrapperStartOffsetMs, 0);
    assert.equal(row.workTiming.rebindMs, 15);
    assert.equal(row.workTiming.wrapperMeasuredMs, 10);
    assert.equal(row.workTiming.frameOwnerReportedMs, 25);
    assert.notEqual(row.cause, 'instrumentation timing mismatch');
  } finally {
    tracer.dispose();
  }
});

test('Wave 3b: beginPreFrame/endPreFrame captures simulation-debt drain work, ticks, and scopes without instrumentation timing mismatch', () => {
  let clock = 1000;
  const simWorld = { queryCount: 10, triangleTests: 100 };
  const s3Clock = { ticks: 5, accumulator: 0.01 };
  const paint = { advanceSimulation() { clock += 40; } };
  const match = {
    state: 'playing',
    update() {
      s3Clock.ticks += 3;
      simWorld.queryCount += 120;
      simWorld.triangleTests += 2400;
      paint.advanceSimulation();
      clock += 10;
    },
  };
  const game = {
    match,
    s3Clock,
    R: { render() { clock += 6; } },
    _frame() {
      this.R.render();
    },
  };
  const tracer = installHitchTracer(game, { env: { __G: { match, paint, level: { native: true, triangleWorld: simWorld } } }, now: () => clock });

  // Simulate platform-game.mjs: frameStart -> beginPreFrame -> beforeFrame(drain) -> endPreFrame -> _frame -> record
  const frameStart = clock;
  tracer.beginPreFrame();
  match.update(); // 50ms of simulation-debt drain BEFORE _frame
  tracer.endPreFrame();
  game._frame(0.016); // 6ms of presentation render
  const frameEnd = clock;
  tracer.record(frameStart, frameEnd - frameStart, { frameRateHz: 60, phase: 'battle', scale: 1 });

  const snap = tracer.snapshot();
  assert.ok(snap.latest);
  assert.equal(snap.latest.workTiming.consistent, true);
  assert.equal(snap.latest.workTiming.preFrameMs, 50);
  assert.equal(snap.latest.workTiming.wrapperStartOffsetMs, 0);
  assert.equal(snap.latest.workTiming.durationDeltaMs, 0);
  assert.equal(snap.latest.fixedClock.ticks, 3);
  assert.equal(snap.latest.sourceBVH.queries, 120);
  assert.equal(snap.latest.sourceBVH.triangleTests, 2400);
  assert.notEqual(snap.latest.cause, 'instrumentation timing mismatch');
  assert.ok(snap.latest.cause.startsWith('CPU / '), `expected CPU cause, got ${snap.latest.cause}`);
  assert.equal(snap.latest.stages.simulation, 50);
  assert.equal(snap.latest.stages['paint-simulation'], 40);

  // Also verify abortPreFrame cleanly discards an aborted pre-frame without leaking state
  tracer.beginPreFrame();
  tracer.endPreFrame();
  tracer.abortPreFrame();
  const nextStart = clock;
  game._frame(0.016);
  tracer.record(nextStart, clock - nextStart, { frameRateHz: 60, phase: 'battle', scale: 1 });
  const snap2 = tracer.snapshot();
  assert.equal(snap2.latest.workTiming.consistent, true);
  assert.equal(snap2.latest.workTiming.preFrameMs, undefined);

  tracer.dispose();
});

test('delayed Long Tasks are attributed to the inter-frame gap even when they finish before the next frame', () => {
  let clock=100,deliver;
  class Observer {
    static supportedEntryTypes=['longtask'];
    constructor(callback){deliver=callback;}
    observe(){}
    disconnect(){}
  }
  const game={_frame(){clock+=2;}};
  const tracer=installHitchTracer(game,{env:{PerformanceObserver:Observer},now:()=>clock});
  const sample=at=>{clock=at;game._frame();tracer.record(at,2,{frameRateHz:60});};
  try {
    sample(100);sample(500);
    deliver({getEntries:()=>[{startTime:200,duration:150}]});
    const latest=tracer.snapshot().latest;
    assert.equal(latest.longTaskMs,0);
    assert.equal(latest.longTaskGapMs,150);
    assert.equal(latest.cause,'browser main-thread long task before frame');
  } finally { tracer.dispose(); }
});
test('aborting a wrapped frame clears its synchronous contribution instead of leaking into record()', () => {
  let clock=100,fail=true;
  const game={_frame(){clock+=2;if(fail)throw Error('frame failure');}};
  const tracer=installHitchTracer(game,{env:{},now:()=>clock});
  try {
    tracer.beginPreFrame();clock+=8;tracer.endPreFrame();
    assert.throws(()=>game._frame(),/frame failure/);
    tracer.abortPreFrame();
    tracer.record(100,10,{frameRateHz:60});
    assert.equal(tracer.snapshot().capturedFrames,0);
    fail=false;clock=200;
    tracer.beginPreFrame();clock+=1;tracer.endPreFrame();game._frame();
    tracer.record(200,3,{frameRateHz:60});
    const latest=tracer.snapshot().latest;
    assert.equal(tracer.snapshot().capturedFrames,1);
    assert.equal(latest.workMs,3);
    assert.equal(latest.workTiming.consistent,true);
  } finally {tracer.dispose();}
});

test('real Copy fallback distinguishes subscribed and denied shared GC/LoAF observers across reset',async()=>{
  for(const denied of [['gc','long-animation-frame'],['long-animation-frame']]){
    const f=worldFixture(),nodes=[],subscriptions=new Map();
    class Observer{
      static supportedEntryTypes=['gc','long-animation-frame','event','resource','longtask'];
      constructor(fn){this.fn=fn;}
      observe(opts){if(denied.includes(opts.type))throw Error('observer unavailable');subscriptions.set(opts.type,this.fn);}
      disconnect(){} takeRecords(){return [];}
    }
    const node=name=>({nodeName:name,style:{},dataset:{},children:[],listeners:{},setAttribute(){},
      appendChild(child){this.children.push(child);},
      addEventListener(type,fn){this.listeners[type]=fn;},
      remove(){},focus(){},select(){}});
    f.env.PerformanceObserver=Observer;
    f.env.document={body:{appendChild(x){x.parentNode=this;nodes.push(x);}},documentElement:{lang:'en'},createElement:node};
    f.env.navigator={clipboard:{writeText:async()=>{throw Error('clipboard unavailable');}}};
    const p=createFrameTimingProbe({env:f.env,game:f.game,now:f.now});
    try{
      assert.ok(await p.ready,p.snapshot().traceError || 'frame tracer should initialize');
      const button=nodes.find(n=>n.id==='inkwave-copy-frame-trace');
      const copy=async()=>{
        await button.listeners.click();
        assert.equal(button.textContent,'Select text to copy');
        return JSON.parse(nodes.find(n=>n.nodeName==='textarea').value);
      };
      const a=await copy(), caps=a.commonTimeline.coverage.capabilities;
      assert.equal(a.schema,'inkwave-v1');
      assert.equal(caps['browser.long-animation-frame'].status,'unavailable');
      assert.match(caps['browser.long-animation-frame'].reason,/cannot subscribe/i);
      assert.equal(caps['browser.gc'].status,denied.includes('gc')?'unavailable':'not-sampled');
      assert.equal(a.phases.gc.status,denied.includes('gc')?'unavailable':'observing');
      assert.equal(a.phases.gc.entryDuration,null);
      assert.equal(caps['browser.event'].status,'not-sampled');
      if(!denied.includes('gc')){
        f.tick(5);subscriptions.get('gc')({getEntries:()=>[{startTime:f.now(),duration:.2}]});
        const b=await copy();
        assert.equal(b.commonTimeline.coverage.capabilities['browser.gc'].status,'measured');
        assert.equal(b.phases.gc.entryDuration.n,1);
        p.reset();
        const after=await copy(), next=after.commonTimeline.coverage.capabilities;
        assert.equal(next['browser.gc'].status,'not-sampled');
        assert.equal(next['browser.long-animation-frame'].status,'unavailable');
        assert.equal(after.phases.gc.entryDuration,null);
      }
    }finally{p.dispose();await p.ready;}
  }
});
