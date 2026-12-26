import test from 'node:test';
import assert from 'node:assert/strict';
import { runBreakdown } from '../debug-breakdown.mjs';
import { createFrameFences, frameAheadSelector, PlatformFrameDriver } from '../platform-lifecycle.mjs';

function fixture({ pulse = 50, warmEffects = true } = {}) {
  let t = 0, processed = 0;
  const warmupMs = 350, blockMs = 2350;
  const metrics = {posted:0,ahead:0};
  const canvas = {width:100,height:50};
  const game = {
    R: { _w: 100, _h: 50, render() {}, renderer: {
      getContext:()=>({getExtension:()=>null}),getPixelRatio:()=>1,domElement:canvas,
      info:{render:{calls:1,triangles:1}},
    }},
    settings:{quality:'high'},s3Clock:{ticks:0},frameAhead:false,_iwWorkAcc:0,_iwWorkN:0,
    matchWorkerStats:{state:'running',sentTicks:0,ticks:0},_dynRes(){},
    platform:{driver:{afterPaint:()=>false,metrics}},
  };
  const match = {state:'playing',time:90}, world = {match,scene:{traverseVisible(){}}};
  const requestAnimationFrame = cb => setImmediate(() => {
    const cold = warmEffects && game.frameAhead && t % blockMs < warmupMs;
    t+=pulse;
    // The game callback finishes before the diagnostic gets its own rAF.
    game.s3Clock.ticks += cold ? 0 : 3;
    game._iwWorkAcc += (cold ? 95 : 5)/1000;
    game._iwWorkN++;
    if(game.frameAhead) { metrics.posted++; metrics.ahead++; }
    const w=game.matchWorkerStats;
    w.ticks += 3; w.sentTicks=w.ticks+(cold?19:2);
    game.R.render();
    processed++;
    cb(t);
  });
  return {args:{set:'pace',game,world,now:()=>t,env:{document:{hidden:false},requestAnimationFrame},liveMs:2000,liveSkipMs:warmupMs},
    pulseCount:()=>processed};
}

test('a slower transition into one pace arm does not alter equal steady-state JS, ticks or backlog', async()=>{
  const ordinary=fixture({warmEffects:false}), disrupted=fixture();
  const a=await runBreakdown(ordinary.args), b=await runBreakdown(disrupted.args);
  assert.equal(b.complete,true);
  assert.equal(disrupted.pulseCount(),ordinary.pulseCount(),'no additional frames requested');
  assert.equal(b.live.live.blocks,12);
  assert.equal(b.live.liveAhead.blocks,6);
  for (const {live} of [b,a]) {
    assert.equal(live.liveAhead.jsMs,5);
    assert.equal(live.liveAhead.ticksPerSecond,60);
    assert.deepEqual(live.liveAhead.workerLagTicks,{mean:2,p95:2,n:240});
    assert.equal(live.liveAhead.postedFrames,240);
    assert.equal(live.liveAhead.earlyFrames,240);
    assert.equal(live.live.earlyFrames,0);
    assert.equal(live.live.postedFrames,0);
    assert.equal(live.liveAhead.observedMs,12000);
    assert.equal(live.liveAhead.gap.n,234);
  }
});

test('an arm with no rAF inside its post-warm-up window reports missing observations, not setup work',async()=>{
  const f=fixture({pulse:3000});
  const {live}=await runBreakdown(f.args);
  assert.equal(f.pulseCount(),18);
  assert.deepEqual([live.liveAhead.jsMs,live.liveAhead.ticksPerSecond,live.liveAhead.postedFrames,
    live.liveAhead.earlyFrames,live.liveAhead.observedMs,live.liveAhead.workerLagTicks,live.liveAhead.gap],
    [null,null,null,null,null,null,null]);
});

test('a complete observed zero remains zero, while an absent or rolled-back early counter does not',async()=>{
  const zero=fixture({warmEffects:false});
  Object.defineProperty(zero.args.game.platform.driver.metrics,'ahead',{get:()=>0,set(){}});
  assert.equal((await runBreakdown(zero.args)).live.liveAhead.earlyFrames,0);
  const missing=fixture({warmEffects:false});
  Object.defineProperty(missing.args.game.platform.driver.metrics,'ahead',{get:()=>undefined,set(){}});
  assert.equal((await runBreakdown(missing.args)).live.liveAhead.earlyFrames,null);
  const rollback=fixture({warmEffects:false});
  Object.defineProperty(rollback.args.game.platform.driver.metrics,'ahead',{get:()=>10000-rollback.pulseCount(),set(){}});
  assert.equal((await runBreakdown(rollback.args)).live.liveAhead.earlyFrames,null);
});

// The real driver submits both early timers and MessageChannel tasks. Only
// display refreshes, CPU work and GPU completion are virtual; this is not FPS evidence.
async function runActualDriver() {
  let t=0,id=0,order=0,gpuFree=0,ratio=1,enabled=true;
  const queued=new Map(), arms=[], draws=[], earlyEvents=[], postedEvents=[];
  const at=(time,fn)=>{const k=++id;queued.set(k,{time,fn});return k;};
  const cancel=k=>queued.delete(k);
  const refresh=1000/60, nextRefresh=x=>Math.ceil((x+1e-6)/refresh)*refresh;
  const addObservation=()=>{
    const arm=arms.at(-1);if(arm) arm.observations.push({t,order:++order});
  };
  const env={ document:{hidden:false}, performance:{now:()=>t}, Date:{now:()=>t},
    requestAnimationFrame(cb){
      const gameRaf=cb===driver._rafCallback;
      const start=nextRefresh(Math.max(t,gpuFree));
      return at(start,()=>{if(!gameRaf)addObservation();cb(start);});
    },cancelAnimationFrame:cancel,
    setTimeout:(cb,delay)=>at(t+Math.max(1,delay),cb), clearTimeout:cancel,
    MessageChannel:class {
      constructor(){this.port1={close(){}};this.port2={postMessage:data=>at(t,()=>this.port1.onmessage?.({data})),close(){}};}
    },
  };
  const gl={SYNC_GPU_COMMANDS_COMPLETE:1,SYNC_STATUS:2,SIGNALED:3,
    getExtension:()=>null,flush(){},fenceSync:()=>({until:gpuFree}),deleteSync(){},
    getSyncParameter:f=>t>=f.until ? 3 : 4};
  const canvas={width:100,height:50};
  const R={_w:100,_h:50,render(){draws.push(++order);t+=8;gpuFree=Math.max(t,gpuFree)+15;},
    renderer:{domElement:canvas,getContext:()=>gl,getPixelRatio:()=>ratio,setPixelRatio:v=>{ratio=v;},
      info:{render:{calls:1,triangles:1}}}};
  const game={R,afterPaint:true,settings:{quality:'high'},s3Clock:{ticks:0},_iwWorkAcc:0,_iwWorkN:0};
  Object.defineProperty(game,'frameAhead',{get:()=>enabled,set(v){enabled=v;arms.push({v,t,order:++order,observations:[]});}});
  const driver=new PlatformFrameDriver({env,active:true,focused:true,subscribe:()=>()=>{}},()=>{
    game.s3Clock.ticks++;game._iwWorkAcc+=.005;game._iwWorkN++;R.render();
  });
  driver.ahead=frameAheadSelector(game,env);
  driver.afterPaint=()=>game.afterPaint;
  driver.fences=createFrameFences(()=>gl);
  game.platform={driver};
  const callback=driver._callback, post=driver._postFrame;
  driver._callback=function(stamp,generation,early){
    if(early)earlyEvents.push(++order);
    return callback.call(this,stamp,generation,early);
  };
  driver._postFrame=function(...args){
    const did=post.apply(this,args); if(did)postedEvents.push(++order); return did;
  };
  let done=false,result,error;
  const task=runBreakdown({set:'pace',game,world:{match:{state:'playing'},scene:{traverseVisible(){}}},
    env,now:()=>t,liveSkipMs:350,liveMs:2000}).then(value=>{result=value;done=true;},err=>{error=err;done=true;});
  driver.start();
  try {
    for (let i=0;!done && i<30000;i++) {
      const next=[...queued].sort(([ka,a],[kb,b])=>a.time-b.time||ka-kb)[0];
      assert.ok(next,'timeline stayed live');
      const [key,row]=next; queued.delete(key); t=Math.max(t,row.time); row.fn();
      await new Promise(setImmediate);
    }
    assert.ok(done,'the six full diagnostic rounds finished'); await task;
    if(error)throw error;
    return {game,result,arms,canvas,earlyEvents,postedEvents,draws};
  } finally {driver.dispose();}
}

test('real FrameAhead ownership, after-paint tasks and early counts use only the observed draw window',async()=>{
  const f=await runActualDriver(), {live,comparison,device}=f.result;
  assert.equal(comparison.status,'compared');
  assert.equal(device.afterPaint,true);
  assert.equal(f.game.frameAhead,true,'restore the outside setting after the six full A/B rounds');
  assert.deepEqual(f.arms.slice(0,3).map(a=>a.v),[false,true,false]);
  const windows=f.arms.slice(0,-1).map(a=>{
    const first=a.observations.find(c=>c.t>=a.t+350&&c.t<a.t+2350),last=a.observations.at(-1);
    assert.ok(first && last.t>first.t);
    const count=events=>events.filter(i=>i>first.order&&i<last.order).length;
    const warm=events=>events.filter(i=>i>a.order&&i<first.order).length;
    return {ahead:a.v,early:count(f.earlyEvents),posted:count(f.postedEvents),draws:count(f.draws),
      warmEarly:warm(f.earlyEvents),duration:last.t-first.t};
  });
  const sum=(rows,k)=>rows.reduce((n,x)=>n+x[k],0);
  const off=windows.filter(a=>!a.ahead),on=windows.filter(a=>a.ahead);
  assert.ok(sum(on,'warmEarly')>0,'the fixture would catch including actual warm-up early timers');
  assert.ok(sum(on,'early')>0,'the actual early callback route is not a mocked counter increment');
  for(const [report,rows] of [[live.live,off],[live.liveAhead,on]]){
    assert.equal(report.blocks,rows.length);
    assert.equal(report.earlyFrames,sum(rows,'early'));
    assert.equal(report.postedFrames,sum(rows,'posted'));
    assert.ok(Math.abs(report.observedMs-sum(rows,'duration'))<.01);
    assert.equal(report.cpu.n,sum(rows,'draws'));
    assert.equal(report.jsMs,5);
  }
  assert.equal(live.live.earlyFrames,0);
  assert.ok(live.live.postedFrames>0);
});
