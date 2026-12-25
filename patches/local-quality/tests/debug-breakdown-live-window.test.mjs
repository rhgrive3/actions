import test from 'node:test';
import assert from 'node:assert/strict';
import { runBreakdown } from '../debug-breakdown.mjs';

function fixture({ pulse = 50, warmEffects = true } = {}) {
  let t = 0, processed = 0;
  const warmupMs = 350, blockMs = 2350;
  const metrics = {posted:0};
  const canvas = {width:100,height:50};
  const game = {
    R: { _w: 100, _h: 50, render() {}, renderer: {
      getContext:()=>({getExtension:()=>null}),getPixelRatio:()=>1,domElement:canvas,
      info:{render:{calls:1,triangles:1}},
    }},
    settings:{quality:'high'},s3Clock:{ticks:0},afterPaint:false,_iwWorkAcc:0,_iwWorkN:0,
    matchWorkerStats:{state:'running',sentTicks:0,ticks:0},_dynRes(){},
    platform:{driver:{afterPaint:()=>false,metrics}},
  };
  const match = {state:'playing',time:90}, world = {match,scene:{traverseVisible(){}}};
  const requestAnimationFrame = cb => setImmediate(() => {
    const cold = warmEffects && game.afterPaint && t % blockMs < warmupMs;
    t+=pulse;
    // The game callback finishes before the diagnostic gets its own rAF.
    game.s3Clock.ticks += cold ? 0 : 3;
    game._iwWorkAcc += (cold ? 95 : 5)/1000;
    game._iwWorkN++;
    if(game.afterPaint) metrics.posted++;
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
  assert.equal(b.live.liveAfter.blocks,6);
  for (const {live} of [b,a]) {
    assert.equal(live.liveAfter.jsMs,5);
    assert.equal(live.liveAfter.ticksPerSecond,60);
    assert.deepEqual(live.liveAfter.workerLagTicks,{mean:2,p95:2,n:240});
    assert.equal(live.liveAfter.postedFrames,240);
    assert.equal(live.live.postedFrames,0);
    assert.equal(live.liveAfter.observedMs,12000);
    assert.equal(live.liveAfter.gap.n,234);
  }
});

test('an arm with no rAF inside its post-warm-up window reports missing observations, not setup work',async()=>{
  const f=fixture({pulse:3000});
  const {live}=await runBreakdown(f.args);
  assert.equal(f.pulseCount(),18);
  assert.deepEqual([live.liveAfter.jsMs,live.liveAfter.ticksPerSecond,live.liveAfter.postedFrames,
    live.liveAfter.observedMs,live.liveAfter.workerLagTicks,live.liveAfter.gap],
    [null,null,null,null,null,null]);
});
