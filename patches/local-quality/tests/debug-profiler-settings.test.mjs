import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {adaptSettingsUi} from '../settings-ui-adapter.mjs';
import {adaptRangeFramePacing} from '../range-frame-pacing-adapter.mjs';
import {installDebugAB} from '../debug-ab-runtime.mjs';
import {createFrameTimingProbe} from '../range-frame-profiler.mjs';

const read = path => fs.readFileSync(fileURLToPath(new URL('../../../'+path,import.meta.url)),'utf8');
function once(source,before,after,label) {
  const at=source.indexOf(before);
  if(at<0||source.indexOf(before,at+before.length)!==-1)throw Error('source anchor '+label);
  return source.slice(0,at)+after+source.slice(at+before.length);
}
test('debug setting defaults off; repeated injection fails closed',()=>{
  const src=read('inkwave-public/src/config.js');
  const output=adaptSettingsUi('src/config.js',src,once);
  assert.match(output,/showFps: false,\s*debugMode: false,/);
  assert.throws(()=>adaptSettingsUi('src/config.js',output,once),/already installed/);
});
test('instrumentation toggles live and tears down without repeated URL allocations',()=>{
  const src=read('inkwave-public/src/main.js');
  const output=adaptRangeFramePacing('src/main.js',src);
  for(const symbol of ['settings?.debugMode === true','_iwProfilerEpoch === epoch',
    '_rangeFrameProbe?.dispose?.()','_iwProfilerQueryFlag ??='])
    assert.ok(output.includes(symbol),symbol);
});
function makeFixture() {
  let time=0, latest=null;
  const game={settings:{quality:'low',shadows:false,bloom:false,frameRate:'display'},
    match:{mode:'practice',actors:[{}],local:{weapon:{id:'shooter'}}},
    R:{_w:400,_h:300,renderer:{info:{memory:{geometries:3,textures:4},programs:[1]}}},
    perf:{calls:10,tris:300}};
  const env={__G:{level:{layout:{id:'range'}},match:game.match,paint:{size:2048}}};
  const ab=installDebugAB({probe:{},tracer:{lastFrameMetrics:()=>latest,pollGpu(){}},
    game,env,now:()=>time});
  const run=(kind,dt)=>{
    assert.equal(ab.start(kind),true);
    for(let i=0;i<Math.ceil(6100/dt);i++){
      time+=dt;
      latest={frameGapMs:dt,workMs:kind==='idle'?7:18,scale:1,
        cpu:{render:2,projectiles:kind==='fire'?3:0,
          'shooter-hud-preview':kind==='fire'?2:0.1,
          'paint-atlas-submit':kind==='fire'?4:0},
        calls:{'shooter-fire':kind==='fire'?1:0,'paint-stamp':kind==='fire'?3:0},
        gpuMs:null,gpuPaintMs:null};
      ab.frame();
    }
  };
  return {game,ab,run};
}
test('idle and firing receive equal instrumentation and correct 5-second receipts',()=>{
  const {ab,run}=makeFixture();
  run('idle',12.5);run('fire',25);
  const c=ab.comparison();
  assert.equal(c.status,'compared');
  assert.equal(c.idle.observedFPS,80);
  assert.equal(c.fire.observedFPS,40);
  assert.equal(c.delta.medianFrameGapMs,12.5);
  assert.ok(c.idle.frames>300 && c.fire.frames>150);
  assert.equal(c.fire.callsPerFrame['paint-stamp'],3);
  assert.equal(c.fire.resourcesAtStart.paintAtlasSize,2048);
  assert.ok(c.cautions.some(s=>s.includes('GPU')));
  ab.dispose();assert.equal(ab.start('idle'),false);
});
test('changing graphic quality invalidates strict A/B parity',()=>{
  const {game,ab,run}=makeFixture();
  run('idle',12.5);
  game.settings.quality='high';run('fire',25);
  assert.equal(ab.comparison().status,'conditions-differ');
  ab.dispose();
});
test('disabled measurement adds no game probe and reports unavailable timers',async()=>{
  const probe=createFrameTimingProbe({env:{},game:null});
  assert.equal(await probe.ready,null);
  assert.equal(probe.beginTrial('fire'),false);
  const data=JSON.parse(probe.report());
  assert.equal(data.ab.status,'unavailable');
  assert.match(data.debugModePrivacy,/Device-local/);
  probe.dispose();
});

import { installPlatformGame } from '../platform-game.mjs';

function platformFixture(search='') {
  let frames=0, installed=0, disposed=0;
  const pending=[], active=[], warnings=[];
  const listener={addEventListener(){},removeEventListener(){}};
  const env={
    ...listener,document:{...listener,hidden:false,hasFocus(){return true}},
    location:{search},navigator:{},screen:{orientation:listener},
    performance:{now:()=>0},Date:{now:()=>0},
    requestAnimationFrame(){return 1;},cancelAnimationFrame(){},
    console:{warn:(...args)=>warnings.push(args)},
  };
  class Game {
    _setSettings(partial){Object.assign(this.settings,partial);return 'settings-applied';}
    _frame(){frames++;}
    _dynRes(){}
  }
  const G={mode:'menu'};
  installPlatformGame(Game,G,env,{
    importProfiler:()=>new Promise((resolve,reject)=>pending.push({resolve,reject}))
  });
  const game=new Game();
  game.settings={debugMode:false,frameRate:'display'};
  game.fpsAcc=0;game.fpsN=0;
  game.menus={setPlatformDriven(){}};
  const createFrameTimingProbe=()=>{
    installed++;
    const probe={callback(){},skipped(){},record(){},dispose(){disposed++;}};
    active.push(probe);
    return probe;
  };
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  const deliver=async()=>{
    assert.ok(pending.length>0,'the lazy profiler import is requested');
    pending.shift().resolve({createFrameTimingProbe});
    await flush();
  };
  const counters=()=>({frames,installed,disposed,pending:pending.length,warnings:warnings.length});
  return {game,env,pending,flush,deliver,counters};
}

test('platform-owned profiler enable/disable is immediate while paused and disposes all hooks',async()=>{
  const f=platformFixture();
  f.game._loop();
  assert.equal(f.game._rangeFrameProbe,null,'OFF never imports or installs instrumentation');
  await f.flush();assert.equal(f.counters().pending,0);
  assert.equal(f.game._setSettings({debugMode:true}),'settings-applied');
  await f.flush();assert.equal(f.counters().pending,1);
  f.game._setSettings({debugMode:false});
  await f.deliver();
  assert.deepEqual(f.counters(),{frames:0,installed:0,disposed:0,pending:0,warnings:0},
    'stale import must not reactivate the disabled profiler');
  f.game._setSettings({debugMode:true});
  await f.flush();await f.deliver();
  assert.equal(f.counters().installed,1);
  assert.ok(f.game._rangeFrameProbe);
  f.game._setSettings({debugMode:false});
  assert.deepEqual([f.game._rangeFrameProbe,f.counters().disposed],[null,1],
    'OFF immediately releases the current profiler before a new frame');
  f.game.disposePlatform();
  assert.equal(f.counters().disposed,1,'teardown is idempotent');
});

test('legacy profileRange opt-in remains available, but explicit OFF has priority',async()=>{
  const f=platformFixture('?profileRange=1');
  f.game._loop();
  await f.flush();assert.equal(f.counters().pending,1);
  await f.deliver();assert.equal(f.counters().installed,1);
  f.game._setSettings({debugMode:false});
  assert.equal(f.game.platform.profilerUrlOptIn,false);
  assert.equal(f.counters().disposed,1);
  assert.equal(f.game._rangeFrameProbe,null);
  f.game.platform.syncProfiler();
  await f.flush();assert.equal(f.counters().pending,0,'OFF must not retry URL opt-in');
  f.game._setSettings({debugMode:true});
  await f.flush();await f.deliver();
  assert.equal(f.counters().installed,2,'turning the setting ON still works');
  f.game.disposePlatform();
  assert.equal(f.counters().disposed,2);
});

test('disposing a platform invalidates pending imports across new runtime ownership',async()=>{
  const f=platformFixture();
  f.game.settings.debugMode=true;
  f.game._loop();
  await f.flush();assert.equal(f.counters().pending,1);
  f.game.disposePlatform();
  await f.deliver();
  assert.equal(f.counters().installed,0,'disposed owner must reject imported module');
  f.game._loop();
  await f.flush();assert.equal(f.counters().pending,1);
  await f.deliver();
  assert.equal(f.counters().installed,1,'new owner may opt in after reinstallation');
  f.game.disposePlatform();
  assert.equal(f.counters().disposed,1);
});

test('failed lazy import is reported once rather than retried every RAF',async()=>{
  const f=platformFixture();
  f.game._loop();
  f.game._setSettings({debugMode:true});
  await f.flush();
  assert.equal(f.pending.length,1);
  f.pending.shift().reject(new Error('offline import'));
  await f.flush();
  assert.equal(f.counters().warnings,1);
  assert.match(f.game.platform.profilerLoadError,/offline import/);
  for(let i=0;i<20;i++)f.game.platform.syncProfiler();
  await f.flush();
  assert.equal(f.pending.length,0,'no repeated dynamic imports while enabled');
  f.game._setSettings({debugMode:false});
  f.game._setSettings({debugMode:true});
  await f.flush();
  assert.equal(f.pending.length,1,'a new deliberate ON retries after failure');
  await f.deliver();
  assert.equal(f.counters().installed,1);
  f.game.disposePlatform();
  assert.equal(f.counters().disposed,1);
});


function makeResolutionFixture() {
  let time=0,latest=null,dynResCalls=0;
  const canvas={width:750,height:450};
  const renderer={domElement:canvas,getPixelRatio(){return game.R.dynScale;}};
  const game={
    settings:{quality:'medium',shadows:true,bloom:true,frameRate:'display'},
    match:{mode:'practice',actors:[{}],local:{weapon:{id:'shooter'}}},
    R:{_w:750,_h:450,dynScale:.75,renderer,
      setDynamicScale(next) {
        this.dynScale=next;
        canvas.width=Math.round(1000*next);
        canvas.height=Math.round(600*next);
      }},
    _dynRes(){dynResCalls++;},
    perf:{calls:50,tris:200000}
  };
  const originalDynRes=game._dynRes;
  const env={__G:{level:{layout:{id:'range'}},match:game.match,paint:{size:2048}}};
  const ab=installDebugAB({probe:{},tracer:{lastFrameMetrics:()=>latest,pollGpu(){}},
    game,env,now:()=>time});
  const run=(kind,step,work=4)=>{
    assert.equal(ab.start(kind),true);
    for(let i=0;i<Math.ceil(6100/step);i++){
      time+=step;
      latest={frameGapMs:step,workMs:work,scale:game.R.dynScale,
        cpu:{simulation:work/2,render:work/2},calls:{render:1},
        gpuMs:null,gpuPaintMs:null};
      ab.frame();
    }
  };
  return {ab,game,run,originalDynRes,getDynCalls:()=>dynResCalls};
}

test('mobile fixed-density diagnosis captures four trials and never invents GPU milliseconds',()=>{
  const f=makeResolutionFixture();
  assert.equal(f.ab.setResolution('low'),true);
  f.game._dynRes();
  assert.equal(f.getDynCalls(),0,'adaptive scaler pauses only for an explicit diagnostic lock');
  f.run('idle',16.7);
  f.run('fire',18);
  assert.equal(f.ab.resolutionComparison().completed,2);
  assert.equal(f.ab.setResolution('high'),true);
  f.run('idle',18.5);
  f.run('fire',30);
  const sweep=f.ab.resolutionComparison();
  assert.equal(sweep.status,'compared');
  assert.equal(sweep.completed,4);
  assert.equal(sweep.sensitivity,'resolution-sensitive');
  assert.equal(sweep.directlyMeasuredGPU,false,'sensitivity does not equal measured GPU time');
  assert.equal(sweep.phases.fire.lowDrawingBuffer[0],600);
  assert.equal(sweep.phases.fire.highDrawingBuffer[0],1000);
  assert.equal(sweep.phases.fire.highMinusLowFrameGapP50Ms,12);
  assert.equal(f.ab.comparison().resolutionSweep.status,'compared');
  assert.equal(f.ab.setResolution('auto'),true);
  assert.equal(f.game.R.dynScale,.75,'original render scale restored exactly');
  assert.strictEqual(f.game._dynRes,f.originalDynRes);
  f.game._dynRes();
  assert.equal(f.getDynCalls(),1);
  f.ab.dispose();
});

test('invalid modes, interrupted trials and disposal do not leak a render-density lock',()=>{
  const f=makeResolutionFixture();
  assert.equal(f.ab.setResolution('banana'),false);
  assert.equal(f.ab.setResolution('low'),true);
  assert.equal(f.ab.start('idle'),true);
  assert.equal(f.ab.setResolution('high'),true,'change cancels unfinished trial');
  assert.equal(f.ab.resolutionComparison().completed,0);
  f.game.settings.quality='ultra';
  f.run('fire',16.7);
  assert.equal(f.ab.resolutionComparison().status,'incomplete');
  f.ab.dispose();
  assert.equal(f.game.R.dynScale,.75);
  assert.strictEqual(f.game._dynRes,f.originalDynRes);
  assert.equal(f.ab.setResolution('low'),false,'disposed UI must not re-enable work');
});

test('Wave 2: observedFPS uses mean gap (with medianFPS additive), and invalid A/B comparisons suppress delta', () => {
  let time = 0, latest = null;
  const game = {
    settings: { quality: 'medium', shadows: false, bloom: false, frameRate: 'display' },
    match: { mode: 'turf', actors: [{}, {}], local: { weapon: { id: 's3-slosher-bathtub' } } },
    R: { _w: 1133, _h: 691, renderer: { info: { memory: { geometries: 10, textures: 5 }, programs: [1] } } },
    perf: { calls: 100, tris: 200000 },
  };
  const env = { __G: { level: { layout: { id: 'umami' } }, match: game.match, paint: { size: 2048 } } };
  const ab = installDebugAB({ probe: {}, tracer: { lastFrameMetrics: () => latest, pollGpu() {} }, game, env, now: () => time });
  try {
    // Bimodal idle: 60% at 16ms, 40% at 50ms -> p50=16 (medianFPS=62.5), mean=29.6 (observedFPS=33.784)
    ab.start('idle');
    time = 1000;
    for (let i = 0; i < 50; i++) {
      const dt = (i % 5 < 3) ? 16 : 50;
      time += dt;
      latest = { frameGapMs: dt, workMs: 8, scale: 1, cpu: { render: 4 }, calls: { render: 1 }, gpuMs: null, gpuPaintMs: null };
      ab.frame();
    }
    time += 6000;
    ab.frame();

    // Too-few-frames fire (< 20 frames)
    ab.start('fire');
    time += 1000;
    for (let i = 0; i < 5; i++) {
      time += 25;
      latest = { frameGapMs: 25, workMs: 12, scale: 1, cpu: { render: 6 }, calls: { render: 1 }, gpuMs: null, gpuPaintMs: null };
      ab.frame();
    }
    time += 6000;
    ab.frame();

    const tooFew = ab.comparison();
    assert.equal(tooFew.status, 'too-few-frames', 'insufficient frames must never be marked compared');
    assert.equal(tooFew.delta, null, 'too-few-frames suppresses delta');
    assert.equal(tooFew.idle.medianFPS, 62.5);
    assert.ok(Math.abs(tooFew.idle.observedFPS - 33.784) < 0.05, 'observedFPS uses mean gap, not p50');

    // Now collect >=20 fire frames under different quality -> conditions-differ with delta: null
    game.settings.quality = 'low';
    ab.start('fire');
    time += 1000;
    for (let i = 0; i < 30; i++) {
      time += 25;
      latest = { frameGapMs: 25, workMs: 12, scale: 1, cpu: { render: 6 }, calls: { render: 1 }, gpuMs: null, gpuPaintMs: null };
      ab.frame();
    }
    time += 6000;
    ab.frame();

    const diff = ab.comparison();
    assert.equal(diff.status, 'conditions-differ');
    assert.equal(diff.delta, null, 'conditions-differ must suppress delta');
  } finally {
    ab.dispose();
  }
});

test('Wave 3: A/B deduplicates scopeAliases, tracks ticks/BVH/gapMinusWork/callsDelta, flags AI bots, and toggles GPU mode from toolbar', async () => {
  const { installDebugAB } = await import('../debug-ab-runtime.mjs');
  let time = 0, latest = null, currentGpuMode = 'whole-frame';
  const listeners = new Map();
  const makeEl = tag => {
    const el = {
      tag, id: '', value: '', textContent: '', style: {}, dataset: {}, children: [],
      setAttribute() {},
      appendChild(c) { this.children.push(c); return c; },
      addEventListener(ev, fn) { listeners.set(this.id || `${tag}:${ev}`, fn); },
      remove() {},
    };
    return el;
  };
  const body = makeEl('body');
  const doc = { documentElement: { lang: 'en' }, body, createElement: makeEl };
  const game = {
    match: {
      mode: 'turf',
      local: { isLocal: true, weaponId: 'slosher' },
      actors: [
        { isLocal: true, weaponId: 'slosher' },
        { isLocal: false, isBot: true },
        { isLocal: false, bot: {} },
      ],
    },
    settings: { quality: 'high', frameRate: 'auto', shadows: true, bloom: false },
    perf: { calls: 200, tris: 300000 },
    R: { _w: 1133, _h: 658, dynScale: 1, setDynamicScale(s) { this.dynScale = s; },
      renderer: { getPixelRatio: () => 1, domElement: { width: 1133, height: 658 } } },
  };
  const tracer = {
    get gpuMode() { return currentGpuMode; },
    setGpuMode(mode) { if (mode !== 'whole-frame' && mode !== 'pass-rotate') return false; currentGpuMode = mode; return true; },
    lastFrameMetrics: () => latest,
    pollGpu() {},
  };
  const probe = {
    setGpuMode: mode => tracer.setGpuMode(mode),
  };
  const ab = installDebugAB({ probe, tracer, game, env: { document: doc, __G: { match: game.match } }, now: () => time });
  try {
    // Toolbar GPU mode select switches whole-frame -> pass-rotate
    const gpuSelect = body.children[0].children.find(c => c.id === 'inkwave-debug-gpu-mode');
    assert.ok(gpuSelect, 'GPU mode selector mounted in toolbar');
    assert.equal(gpuSelect.value, 'whole-frame');
    gpuSelect.value = 'pass-rotate';
    listeners.get('inkwave-debug-gpu-mode')();
    assert.equal(currentGpuMode, 'pass-rotate');

    const aliases = { 'physics-ray': 'world-ray', 'paint-splat': 'paint-stamp' };
    ab.start('idle');
    time += 1000;
    for (let i = 0; i < 25; i++) {
      time += 50;
      latest = {
        frameGapMs: 50, workMs: 20, scale: 1, gpuMs: 22, gpuPaintMs: null,
        fixedClock: { ticks: 3 }, sourceBVH: { queries: 500, triangleTests: 8000 },
        cpu: { simulation: 10, 'world-ray': 2, 'physics-ray': 2, 'paint-stamp': 3, 'paint-splat': 3 },
        calls: { 'world-ray': 100, 'physics-ray': 100, 'paint-stamp': 10, 'paint-splat': 10 },
        scopeAliases: aliases,
      };
      ab.frame();
    }
    time += 6000;
    ab.frame();

    ab.start('fire');
    time += 1000;
    for (let i = 0; i < 25; i++) {
      time += 70;
      latest = {
        frameGapMs: 70, workMs: 32, scale: 1, gpuMs: 27, gpuPaintMs: null,
        fixedClock: { ticks: 4 }, sourceBVH: { queries: 900, triangleTests: 16000 },
        cpu: { simulation: 15, 'world-ray': 4, 'physics-ray': 4, 'paint-stamp': 2, 'paint-splat': 2 },
        calls: { 'world-ray': 300, 'physics-ray': 300, 'paint-stamp': 8, 'paint-splat': 8 },
        scopeAliases: aliases,
      };
      ab.frame();
    }
    time += 6000;
    ab.frame();

    const cmp = ab.comparison();
    assert.equal(cmp.status, 'compared', 'bot caution is informational and preserves compared status');
    assert.equal(cmp.idle.meta.bots, 2);
    assert.ok(cmp.cautions.some(c => /AI bots active \(2\)/.test(c)));
    assert.equal(cmp.idle.ownerMeanMs['physics-ray'], undefined, 'alias excluded from ownerMeanMs');
    assert.equal(cmp.idle.callsPerFrame['paint-splat'], undefined, 'alias excluded from callsPerFrame');
    assert.equal(cmp.delta.ownerExtraMeanMs['physics-ray'], undefined);
    assert.equal(cmp.delta.gpuSceneMeanMs, 5);
    assert.equal(cmp.delta.avgTicks, 1);
    assert.equal(cmp.delta.avgBvhQueries, 400);
    assert.equal(cmp.delta.avgGapMinusWorkMs, 8);
    assert.equal(cmp.delta.callsDelta['world-ray'], 200);
    assert.equal(cmp.delta.callsDelta['physics-ray'], undefined);
  } finally {
    ab.dispose();
  }
});
