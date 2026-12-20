import test from 'node:test';
import assert from 'node:assert/strict';
import {adaptRefreshAwareDynRes} from '../refresh-aware-dynres-adapter.mjs';
import {installPlatformGame} from '../platform-game.mjs';
import vm from 'node:vm';

// Exact Game._dynRes 2026-10-28 e67 body, with existing platform adapter's
// dynamic-resolution threshold unchanged. Keep as literal for a causal A/B.
const source = `
  _dynRes(dt) {
    if (dt <= 0 || dt > 0.25) return;
    const d = this._dyn || (this._dyn = {
      acc: 0, n: 0, t: 0, good: 0, cooldown: 0, failures: 0, probe: false,
      match: null, quality: null,
    });
    const match = this.match;
    const quality = this.settings.quality;
    if (d.match !== match || d.quality !== quality) {
      d.acc = 0; d.n = 0; d.t = 0; d.good = 0; d.cooldown = 0; d.failures = 0; d.probe = false;
      d.match = match; d.quality = quality;
    }
    d.acc += dt; d.n++; d.t += dt;
    if (d.t < 4) return;
    const avg = d.acc / Math.max(1, d.n);
    d.acc = 0; d.n = 0; d.t = 0;
    const live = quality !== 'ultra' && !document.hidden && match && !match.attract && match.state === 'playing';
    if (!live) { d.good = 0; d.probe = false; return; }
    if (d.cooldown > 0) d.cooldown--;
    const s = this.R.dynScale || 1;
    const floor = this.mobile?.touch ? 0.6 : 0.75;
    const budget = dynamicResolutionBudget(this.settings.frameRate === 'auto'
      && this.mobile?.touch ? this._iwLastCap : 60);
    const overloaded = avg > budget.overloadFrameSeconds;
    const headroom = avg < budget.headroomFrameSeconds;
    if (overloaded && s > floor + 0.01) {
      if (d.probe) {
        d.failures = Math.min(3, d.failures + 1);
        d.cooldown = Math.min(8, 1 << d.failures);
      }
      this.R.setDynamicScale(Math.max(floor, s - 0.125));
      d.good = 0; d.probe = false;
      return;
    }
    if (headroom && s < 0.99 && d.cooldown === 0) {
      if (++d.good >= 3) {
        this.R.setDynamicScale(Math.min(1, s + 0.125));
        d.good = 0;
        d.probe = true;
      }
    } else if (!headroom) {
      d.good = 0;
    }
    if (d.probe && headroom && s >= 0.99) {
      d.probe = false;
      d.failures = Math.max(0, d.failures - 1);
    }
  }
`;
function replaceOnce(code, a, b, why) {const i=code.indexOf(a);assert.ok(i>=0,why);assert.equal(code.indexOf(a,i+1),-1,why);return code.slice(0,i)+b+code.slice(i+a.length);}
function fn(modified, {now=()=>0, document={hidden:false}, G={level:null}}={}) {
  const body=modified?adaptRefreshAwareDynRes('src/main.js',source,replaceOnce):source;
  return vm.runInNewContext(`({${body}})._dynRes`,{document,G,performance:{now},dynamicResolutionBudget: hz=>({overloadFrameSeconds:1/(hz*5/6),headroomFrameSeconds:1/(hz*58/60)})});
}
function simulate({modified=false,touch=true,hz=30,total=40,frameDt,workDt,gpuMs,gpuSample,frameRate='display',selectedCap=0}={}) {
  const transitions=[];let time=0;
  const run=fn(modified,{now:()=>time*1000});
  const R={dynScale:1,setDynamicScale(v){transitions.push({seconds:time,from:this.dynScale,to:v});this.dynScale=v;}};
  const g={R,mobile:{touch},settings:{quality:'high',frameRate},_iwLastCap:selectedCap,match:{state:'playing',attract:false}};
  // Timed windows must receive the same elapsed time as production, not a
  // synthetic count disconnected from the delivered rAF cadence.
  for(let i=0;time<total-1e-7;i++){
    const dt=frameDt?frameDt(R.dynScale,time):1/hz;
    assert.ok(dt>0&&dt<.25);time+=dt;
    if (workDt) {
      const w=workDt(R.dynScale,time);
      g._iwWorkAcc=(g._iwWorkAcc||0)+w;
      g._iwWorkN=(g._iwWorkN||0)+1;
    }
    if (gpuMs) {
      const ms = gpuMs(R.dynScale,time);
      // Seed the legacy (undated) field too, so the input patch sees the same
      // numerical evidence in before/after cases. Round 2 ignores this field.
      R.gpuMs = ms;
      R._iwGpuSceneSample = {ms, sampledAtMs:time*1000-1, scale:R.dynScale, match:g.match};
    }
    if (gpuSample) R._iwGpuSceneSample = gpuSample(R._iwGpuSceneSample,R.dynScale,time,g);
    run.call(g,dt);
    assert.ok(i<total*300,'no non-terminating loop');
  }
  return {scale:R.dynScale,transitions,game:g};
}
test('adapter only transforms main and uses unique anchors',()=>{
  assert.equal(adaptRefreshAwareDynRes('src/core/renderer.js',source,replaceOnce),source);
  const b=adaptRefreshAwareDynRes('src/main.js',source,replaceOnce);
  assert.equal((b.match(/_resolutionTrial = \{\s*avg, scale: s,/g)||[]).length,1);
  assert.equal((b.match(/const overloaded =/g)||[]).length,1);
  assert.ok(b.includes('A lower scale is provisional'));
});
for(const touch of [true,false]){
  test(`physical 30Hz (${touch?'touch':'desktop'}): unchanged refresh must not cause permanent quality loss`,()=>{
    const prior=simulate({hz:30,touch});const after=simulate({modified:true,hz:30,touch});
    assert.equal(prior.scale,touch?.6:.75);
    assert.equal(after.scale,1);
    assert.ok(after.transitions.some(x=>x.to<1),'real one-notch trial occurs');
    assert.ok(after.transitions.some(x=>x.to===1),'unproductive trial reverts');
    assert.ok(after.transitions.length<prior.transitions.length+8,'bounded rather than every frame');
  });
}
for(const hz of [60,90,120]){
  test(`unloaded ${hz}Hz: no render quality changes`,()=>{
    const prior=simulate({hz,total:32});const after=simulate({hz,total:32,modified:true});
    assert.equal(prior.scale,1);assert.equal(after.scale,1);
    assert.equal(after.transitions.length,0);
  });
}
test('genuine 60Hz GPU pressure: when a resolution reduction actually improves FPS, keep it',()=>{
  const after=simulate({modified:true,total:9,frameDt:scale=>scale<1?1/40:1/30});
  assert.ok(after.transitions.length>0);
  assert.ok(after.scale<1,`causal improvement should not be rolled back, got ${after.scale}`);
});
test('30fps CPU-bound workload: lowering pixel density cannot help and is reverted',()=>{
  const after=simulate({modified:true,total:15,frameDt:()=>1/30});
  assert.equal(after.scale,1);
});
test('new match resets a previous performance trial to avoid stale comparisons',()=>{
  const f=fn(true),g={R:{dynScale:1,setDynamicScale(v){this.dynScale=v;}},mobile:{touch:true},settings:{quality:'high'},match:{state:'playing'}};
  for(let i=0;i<121;i++)f.call(g,1/30);
  assert.ok(g._dyn._resolutionTrial);
  g.match={state:'playing'};
  f.call(g,1/30);
  assert.equal(g._dyn._resolutionTrial,null);
  assert.equal(g.R.dynScale,1,'new match must not retain the unproven scale');
  assert.equal(g._iwWorkAcc,0);
  assert.equal(g._iwWorkN,0);
});

for(const selectedCap of [45,48]){
  test(`intentional ${selectedCap}Hz Auto touch cap is not mistaken for a GPU overload`,()=>{
    const h=simulate({modified:true,frameRate:'auto',selectedCap,hz:selectedCap,touch:true,total:32});
    assert.equal(h.scale,1);assert.equal(h.transitions.length,0);
  });
}

test('bounded trial without GPU samples: step 1 stays at 30fps, step 2 improves delivered FPS and is retained',()=>{
  const after=simulate({
    modified:true,
    touch:true,
    total:12.1,
    frameDt:scale=>scale<=0.76?1/45:1/30,
    workDt:()=>0.008,
  });
  assert.deepEqual(after.transitions.map(x=>x.to),[0.875,0.75]);
  assert.equal(after.scale,0.75);
  assert.equal(after.game._dyn._noGainCount,0);
  assert.equal(after.game._dyn._noGainWindows,0);
  assert.equal(after.game._dyn._resolutionTrial,null);
  assert.ok(after.game._iwWorkN<=4,'work accumulator must reset on each 4s window');
});

test('physical 30Hz panel with low CPU work and no GPU timer: unsuccessful 2-step trial restores scale and enters cooldown',()=>{
  const after=simulate({
    modified:true,
    touch:true,
    total:13,
    frameDt:()=>1/30,
    workDt:()=>0.006,
  });
  assert.deepEqual(after.transitions.map(x=>x.to),[0.875,0.75,1]);
  assert.equal(after.scale,1);
  assert.equal(after.game._dyn._resolutionTrial,null);
  assert.equal(after.game._dyn._noGainCount,1);
  assert.equal(after.game._dyn._noGainWindows,4);
});

test('physical 30Hz with 6ms CPU and no GPU timer restores full quality without a repeat trial over 40s or 120s',()=>{
  for (const total of [40,120]) {
    const after=simulate({modified:true,touch:true,total,frameDt:()=>1/30,workDt:()=>0.006});
    assert.equal(after.scale,1);
    assert.deepEqual(after.transitions.map(x=>x.to),[0.875,0.75,1]);
    assert.ok(after.transitions.every(x=>x.to>0.6),'must never visit the floor without evidence');
    assert.ok(after.transitions[2].seconds-after.transitions[0].seconds<8.2,'an unsuccessful trial cannot silently linger');
  }
});

test('30Hz with fresh idle GPU samples: do not lower resolution without any signs of pressure',()=>{
  const after=simulate({modified:true,total:40,frameDt:()=>1/30,workDt:()=>0.006,gpuMs:s=>s<1?3:4});
  assert.deepEqual(after.transitions,[]);
  assert.equal(after.scale,1);
});

test('mid-trial CPU-bound spike (avgWork >= avg * 0.65): reverts after step 1 without attempting step 2',()=>{
  const after=simulate({
    modified:true,
    touch:true,
    total:9,
    frameDt:()=>1/30,
    workDt:scale=>scale<1?0.026:0.011,
  });
  assert.deepEqual(after.transitions.map(x=>x.to),[0.875,1]);
  assert.equal(after.scale,1);
  assert.equal(after.game._dyn._noGainCount,1);
  assert.equal(after.game._dyn._noGainWindows,4);
});

test('pure CPU-bound workload (avgWork >= avg * 0.65 or overload): pre-trial gate prevents unnecessary resizes',()=>{
  const after=simulate({
    modified:true,
    touch:true,
    total:32,
    frameDt:()=>1/30,
    workDt:()=>0.026,
  });
  assert.deepEqual(after.transitions,[]);
  assert.equal(after.scale,1);
});

test('verified FPS gains: converges on touch ladder to 0.6 with no 0.625 micro-step',()=>{
  const after=simulate({
    modified:true,
    touch:true,
    total:60,
    frameDt:s=>s>.875?1/30:s>.75?1/36:s>.6?1/43:1/48,
    workDt:()=>0.011,
  });
  assert.deepEqual(after.transitions.map(x=>x.to),[0.875,0.75,0.6]);
  assert.equal(after.scale,0.6);
  assert.ok(after.transitions.every(x=>x.to>=0.6),'floor must never drop below 0.6');
  assert.ok(!after.transitions.some(x=>Math.abs(x.to-0.625)<1e-6),'must never land on 0.625 micro-step');
  assert.ok(after.transitions.every(x=>x.to<x.from),'monotonic descent with zero reverts');
});

test('GPU-timer causal gain keeps reduction even when rAF remains VSync-snapped at 33.3ms',()=>{
  const after=simulate({
    modified:true,
    touch:true,
    total:9,
    frameDt:()=>1/30,
    gpuMs:scale=>scale<1?21:26,
  });
  assert.deepEqual(after.transitions.map(x=>x.to),[0.875]);
  assert.equal(after.scale,0.875);
});

test('GPU time stays high and unchanged: never keep an unproductive reduction',()=>{
  const after=simulate({modified:true,total:40,frameDt:()=>1/30,workDt:()=>0.006,gpuMs:()=>31});
  assert.equal(after.scale,1);
  assert.ok(after.transitions.every(x=>x.to>=0.75));
});

for (const [label,alter] of [
  ['stale',sample=>({...sample,sampledAtMs:sample.sampledAtMs-2000})],
  ['future-dated',sample=>({...sample,sampledAtMs:sample.sampledAtMs+1000})],
  ['wrong-scale',sample=>({...sample,scale:1})],
  ['wrong-match',sample=>({...sample,match:{state:'playing'}})],
  ['missing',()=>null],
]){
  test(`reject a seemingly lower GPU-time measurement when it is ${label}`,()=>{
    const after=simulate({
      modified:true,total:13,frameDt:()=>1/30,workDt:()=>0.006,
      gpuMs:s=>s<1?21:26,gpuSample:(sample,s)=>s<1?alter(sample):sample,
    });
    assert.equal(after.scale,1);
    assert.deepEqual(after.transitions.map(x=>x.to),[0.875,0.75,1]);
  });
}

test('no GPU-only retention if presented frame time became materially worse',()=>{
  const after=simulate({
    modified:true,total:13,frameDt:s=>s<1?1/24:1/30,workDt:()=>0.006,
    gpuMs:s=>s<1?21:26,
  });
  assert.equal(after.scale,1);
  assert.deepEqual(after.transitions.map(x=>x.to),[0.875,1]);
});

test('an ineffective final notch restores the last validated scale, not the floor or 1.0',()=>{
  const after=simulate({
    modified:true,total:30,frameDt:s=>s>.875?1/30:s>.75?1/36:1/43,workDt:()=>0.006,
  });
  assert.deepEqual(after.transitions.map(x=>x.to),[0.875,0.75,0.6,0.75]);
  assert.equal(after.scale,0.75);
});

for (const inBetween of ['pause','hide','level','cap','resize','quality','hidden-gap','context-loss']) {
  test(`do not compare a trial across ${inBetween}`,()=>{
    const document={hidden:false},G={level:{native:true}};
    let time=0;
    const f=fn(true,{now:()=>time,document,G});
    const g={R:{dynScale:1,setDynamicScale(v){this.dynScale=v;}},mobile:{touch:true},
      settings:{quality:'high',frameRate:'auto'},_iwLastCap:60,match:{state:'playing'}};
    const tick=()=>{time+=1000/30;f.call(g,1/30);};
    for(let i=0;i<121;i++) tick();
    assert.equal(g.R.dynScale,0.875);
    if(inBetween==='pause') g.match.paused=true;
    if(inBetween==='hide') document.hidden=true;
    if(inBetween==='level') G.level={native:true};
    if(inBetween==='cap') g._iwLastCap=30;
    if(inBetween==='resize') g.R._w=1200;
    if(inBetween==='quality') g.settings.quality='medium';
    if(inBetween==='hidden-gap') time+=1600;
    if(inBetween==='context-loss') {
      g.R._contextLost=true;
      tick();
      assert.equal(g.R.dynScale,0.875,'do not resize a lost context');
      g.R._contextLost=false;
    }
    tick();
    assert.equal(g.R.dynScale,1);
    assert.equal(g._dyn._resolutionTrial,null);
  });
}

test('single-frame 250ms hitch inside 60Hz windows is trimmed and causes zero false downscales',()=>{
  let frame=0;
  const after=simulate({
    modified:true,
    touch:true,
    total:32,
    frameDt:()=>{
      frame++;
      // Inject an isolated 249ms hitch once every ~120 frames (2 per 4s window)
      return frame%120===60 ? 0.249 : 1/60;
    },
    workDt:()=>0.008,
  });
  assert.deepEqual(after.transitions,[]);
  assert.equal(after.scale,1);
});

test('a materially different cadence can reopen a rejected trial without GPU timing',()=>{
  const after=simulate({
    modified:true,total:80,
    frameDt:(s,time)=>time<40?1/30:(s<1?1/36:1/24),
    workDt:()=>0.006,
  });
  assert.deepEqual(after.transitions.slice(0,3).map(x=>x.to),[0.875,0.75,1]);
  assert.ok(after.transitions.some(x=>x.seconds>40 && x.to===0.875));
  assert.equal(after.scale,0.875);
});

test('genuine new GPU pressure can reopen a rejected trial at the same delivered rate',()=>{
  const after=simulate({
    modified:true,total:80,frameDt:()=>1/30,workDt:()=>0.006,
    gpuMs:(s,time)=>time<40?0:s<1?21:26,
  });
  assert.deepEqual(after.transitions.slice(0,3).map(x=>x.to),[0.875,0.75,1]);
  assert.ok(after.transitions.some(x=>x.seconds>40 && x.to===0.875));
  assert.equal(after.scale,0.875);
});

test('unproductive trials in different regimes escalate cooldown up to 32 windows (128s) max',()=>{
  const f=fn(true);
  const g={
    R:{dynScale:1,setDynamicScale(v){this.dynScale=v;}},
    mobile:{touch:true},
    settings:{quality:'high',frameRate:'display'},
    _iwLastCap:60,
    match:{state:'playing',attract:false},
  };
  let dt=1/30;
  const stepWindow=()=>{ for(let i=0;i<Math.floor(4/dt)+1;i++) f.call(g,dt); };
  const expected=[4,8,16,32,32];
  for (const want of expected) {
    dt=dt===1/30?1/24:1/30;
    stepWindow(); // materially changed presentation -> step 1
    assert.equal(g.R.dynScale,0.875);
    stepWindow(); // no gain -> reverts & sets cooldown
    assert.equal(g.R.dynScale,1);
    assert.equal(g._dyn._noGainWindows,want);
    for (let w=0;w<want-1;w++) {
      stepWindow();
      assert.equal(g.R.dynScale,1,'must stay at 1.0 during cooldown');
    }
  }
  assert.equal(g._dyn._noGainCount,4);
});

test('platform-game: guards _iwLastCap=60 when frameRate()===0 and accumulates _iwWorkAcc/_iwWorkN only on live playing frames',()=>{
  function makeTarget(){
    const m=new Map();
    return {
      addEventListener(t,cb){ if(!m.has(t)) m.set(t,new Set()); m.get(t).add(cb); },
      removeEventListener(t,cb){ m.get(t)?.delete(cb); },
    };
  }
  let now=100;
  const rafs=new Map();
  let nextId=0;
  const document=Object.assign(makeTarget(),{hidden:false,documentElement:{lang:'en'},hasFocus:()=>true});
  const env=Object.assign(makeTarget(),{
    document,
    navigator:{},
    screen:{orientation:makeTarget()},
    performance:{now:()=>now},
    Date:{now:()=>now},
    console,
    requestAnimationFrame(cb){ const id=++nextId; rafs.set(id,cb); return id; },
    cancelAnimationFrame(id){ rafs.delete(id); },
    setTimeout(cb){ const id=++nextId; rafs.set(id,cb); return id; },
    clearTimeout(id){ rafs.delete(id); },
  });
  class FakeGame {
    constructor(){
      this.settings={quality:'high',frameRate:'display'};
      this.mobile={touch:false};
      this.match={state:'playing',attract:false,paused:false};
      this.R={dynScale:1};
      this.fpsAcc=0; this.fpsN=0;
      this.frameDurationMs=10;
    }
    _dynRes(){}
    _frame(){ now+=this.frameDurationMs; }
  }
  const G={mode:'match'};
  installPlatformGame(FakeGame,G,env);
  const game=new FakeGame();
  game._loop();

  const tick=(ts)=>{
    now=ts;
    const [[id,cb]]=[...rafs];
    rafs.delete(id);
    cb(ts);
  };
  // Frame 0: initial RAF establishes baseline (dt === 0 -> skipped by frameDt > 0 guard)
  tick(100);
  assert.equal(game._iwLastCap,60,'frameRate()===0 must guard _iwLastCap to 60');
  assert.equal(game._iwWorkN,undefined);

  // Frame 1: live playing (dt = 16ms -> valid, 10ms work -> 0.01s)
  tick(116);
  assert.equal(game._iwLastCap,60,'frameRate()===0 must guard _iwLastCap to 60');
  assert.equal(game._iwWorkN,1);
  assert.ok(Math.abs(game._iwWorkAcc-0.01)<1e-6);

  // Frame 2: paused -> must NOT accumulate work
  game.match.paused=true;
  tick(132);
  assert.equal(game._iwWorkN,1);

  // Frame 3: attract -> must NOT accumulate work
  game.match.paused=false;
  game.match.attract=true;
  tick(148);
  assert.equal(game._iwWorkN,1);

  // Frame 4: live again, 5ms work -> accumulates
  game.match.attract=false;
  game.frameDurationMs=5;
  tick(164);
  assert.equal(game._iwWorkN,2);
  assert.ok(Math.abs(game._iwWorkAcc-0.015)<1e-6);
  G.level={native:true};
  G.mode='lobby'; // Do not queue simulation debt in this renderer-only fixture.
  game._dynRes=fn(true,{now:()=>now,document,G});
  tick(180); // establish a live evidence window
  const nativeWork=game._iwWorkN;
  for(const t of [480,780,1080])tick(t);
  assert.equal(game._nativeSlowFrames?.count,3,'the real dynamic controller rejects isolated/initial >250ms gaps');
  assert.equal(game._iwWorkN,nativeWork,'ignored samples cannot become CPU-bound evidence');
  tick(1380);
  assert.equal(game._nativeSlowFrames?.count,4);
  assert.equal(game._iwWorkN,nativeWork+1,'on the sustained fourth gap the actual work sample is tracked');
  assert.ok(Math.abs(game._dyn._dts.at(-1)-.3)<1e-9,'uses the observed gap, not the simulation clamp');


  game.disposePlatform();
});

// In a complete checkout this also asserts the exact *composition order* of
// the current main + existing range-frame pacing adapter. The portable replay
// above runs in the source-only change-overlay used for offline review.
import fs from 'node:fs';
const mainUrl = new URL('../../../inkwave-public/src/main.js', import.meta.url);
const rangeUrl = new URL('../range-frame-pacing-adapter.mjs', import.meta.url);
test('full checkout: existing frame-pacing transform composes before 30Hz guard',
  {skip: !fs.existsSync(mainUrl) || !fs.existsSync(rangeUrl)},async()=>{
    const {adaptRangeFramePacing}=await import(rangeUrl.href);
    const source=fs.readFileSync(mainUrl,'utf8');
    const result=adaptRefreshAwareDynRes('src/main.js',adaptRangeFramePacing('src/main.js',source),replaceOnce);
    assert.ok(result.includes('const budget = dynamicResolutionBudget'));
    assert.match(result,/d\._resolutionTrial = \{\s*avg, scale: s,/);
    assert.ok(result.includes('createRefreshProbe'));
    assert.equal((result.match(/if \(d\._resolutionTrial\) \{/g)||[]).length,1);
  });
