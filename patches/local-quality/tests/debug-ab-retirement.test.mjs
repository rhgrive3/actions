import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { installDebugAB } from '../debug-ab-runtime.mjs';
import { runBreakdown } from '../debug-breakdown.mjs';
import { installPlatformGame } from '../platform-game.mjs';

const flush=()=>new Promise(resolve=>setImmediate(resolve));
const turn=()=>({state:'playing',mode:'turf',actors:[],local:{weaponId:'shooter'}});
function fixture() {
  let t=100, serial=0, ratio=1;
  const listener={addEventListener(){},removeEventListener(){}};
  const env={...listener,document:{...listener,hidden:false,hasFocus:()=>true,body:{children:[]}},
    location:{search:''},navigator:{},screen:{orientation:listener},
    performance:{now:()=>t},Date:{now:()=>t},
    requestAnimationFrame(){return 1;},cancelAnimationFrame(){}};
  const G=env.__G={mode:'match',match:turn(),level:{layout:{id:'inkblot'}},scene:{traverseVisible(){}}};
  class Game {
    _setSettings(value){Object.assign(this.settings,value);}
    _frame(){}
    _dynRes(){}
  }
  const game=new Game();
  const makeRenderer=()=>({dynScale:1,_w:400,_h:300,q:{},composer:{setPixelRatioAndSize(){}},
    _fxaaTexel(){},render(){},renderer:{domElement:{...listener,width:400,height:300},
      setPixelRatio(v){ratio=v;},getPixelRatio(){return ratio;},
      info:{reset(){},render:{}},getContext(){return {getExtension:()=>null};}},
    setDynamicScale(v){this.dynScale=v;this.renderer.setPixelRatio(v);
      this.renderer.domElement.width=Math.round(400*v);this.renderer.domElement.height=Math.round(300*v);}});
  Object.assign(game,{R:makeRenderer(),match:G.match,settings:{debugMode:true},menus:{setPlatformDriven(){}},fpsAcc:0,fpsN:0,
    debug:{freeze(){game.frozen=true;},unfreeze(){game.frozen=false;}}});
  installPlatformGame(Game,G,env,{importProfiler:async()=>({createFrameTimingProbe({retainedAB}){
    const tracer={lastFrameMetrics:()=>({id:++serial,frameGapMs:16,workMs:3,scale:game.R.dynScale,gpuMs:2})};
    const ab=installDebugAB({probe:{},tracer,game,env,now:()=>t,retainedAB});
    return {ab,dispose(options){ab.dispose(options);}};
  }})});
  game._loop();
  const tick=(ms=16)=>{t+=ms;game._rangeFrameProbe?.ab.frame();};
  const ab=()=>game._rangeFrameProbe?.ab;
  const trial=(kind,n=30)=>{assert.equal(ab().start(kind),true);tick(1000);
    for(let i=1;i<n;i++)tick();tick(6000);};
  const breakdown=async options=>{
    env.requestAnimationFrame=cb=>{setImmediate(()=>cb(t+=16));return 1;};
    return runBreakdown({game,world:G,env,now:()=>t,liveRounds:0,frozenRounds:1,frames:4,skipFrames:0,...options});
  };
  return {G,game,makeRenderer,tick,ab,trial,breakdown};
}

test('a completed idle/fire and resolution sweep survives a real auto breakdown and a cancelled retake',async()=>{
  const f=fixture();await flush();
  for(const mode of ['low','high']){
    assert.equal(f.ab().setResolution(mode),true);
    f.trial('idle');f.trial('fire');
  }
  f.ab().setResolution('auto');
  f.trial('idle');f.trial('fire');
  const before=f.ab().comparison(), prev=f.ab();
  assert.equal(before.status,'compared');
  assert.equal(before.resolutionSweep.status,'compared');
  // An interrupted arm is not promoted; only already completed measurements survive.
  f.ab().start('fire');f.tick(1100);
  await assert.rejects(f.breakdown({signal:AbortSignal.abort()}),/中止/);
  await flush();assert.notEqual(f.ab(),prev);assert.equal(prev.start('fire'),false);
  const afterCancel=f.ab().comparison();
  assert.deepEqual(afterCancel.idle,before.idle);
  assert.deepEqual(afterCancel.fire,before.fire);
  assert.deepEqual(afterCancel.resolutionSweep,before.resolutionSweep);
  assert.equal(afterCancel.active,undefined);
  const report=await f.breakdown({onProgress(){assert.equal(f.game._rangeFrameProbe,null);}});
  assert.equal(report.complete,true);
  await flush();
  assert.deepEqual(f.ab().comparison().delta,before.delta);
  f.game.disposePlatform();
});

test('owner identity remains exact through detach, and a short retake does not replace a good one',async()=>{
  const f=fixture();await flush();
  f.trial('idle');
  await assert.rejects(f.breakdown({signal:AbortSignal.abort()}),/中止/);await flush();
  f.trial('fire');assert.equal(f.ab().comparison().status,'compared');
  f.trial('fire',1);assert.equal(f.ab().comparison().fire.frames,30);
  // Metadata exactly identical, but each owner has been separately replaced.
  f.G.level={layout:{id:'inkblot'}};
  f.game.R=f.makeRenderer();
  f.game.match=f.G.match=turn();
  f.trial('fire');
  assert.deepEqual(f.ab().comparison().conditionChanges.map(d=>d.field),['match','level','renderer']);
  assert.equal(f.ab().comparison().delta,null);
  f.game.disposePlatform();
});

test('OFF and platform replacement end the session even while the profiler is temporarily detached',async()=>{
  for(const replace of [false,true]){
    const f=fixture();await flush();f.trial('idle');
    const old=f.game.platform;
    old.profilerSuspended=true;old.syncProfiler();
    if(replace){
      f.game.disposePlatform();old.profilerSuspended=false;assert.equal(old.syncProfiler(),null);
      f.game._loop();
    }else{
      f.game._setSettings({debugMode:false});
      old.profilerSuspended=false;old.syncProfiler();
      assert.equal(f.game._rangeFrameProbe,null);
      f.game._setSettings({debugMode:true});
    }
    await flush();
    assert.equal(f.ab().comparison().idle,null);
    f.game.disposePlatform();
  }
});

test('completed receipts do not retain retired match, level or renderer even across suspension',()=>{
  const url=new URL('../debug-ab-runtime.mjs',import.meta.url);
  const source='import {installDebugAB} from '+JSON.stringify(url.href)+';'+`
    import assert from 'node:assert/strict';
    const retainedAB={};
    const game={},G={},env={__G:G};let t=100;
    const install=()=>installDebugAB({game,env,retainedAB,probe:{},now:()=>t,
      tracer:{lastFrameMetrics:()=>({frameGapMs:16,workMs:3})}});
    const replace=()=>{
      game.R={};G.match={state:'playing',actors:[]};G.level={layout:{id:'inkblot'}};
      return [game.R,G.match,G.level].map(x=>new WeakRef(x));
    };
    const control=replace(), refs=replace(), first=install();
    first.start('idle');t+=1000;for(let i=0;i<30;i++){first.frame();t+=16;}t+=6000;first.frame();
    assert.equal(first.comparison().idle.frames,30);
    replace();
    const collect=async()=>{for(let i=0;i<6;i++){await new Promise(resolve=>setImmediate(resolve));globalThis.gc();}};
    await collect();
    assert.deepEqual(control.map(ref=>ref.deref()),[undefined,undefined,undefined]);
    assert.deepEqual(refs.map(ref=>ref.deref()),[undefined,undefined,undefined]);
    first.dispose({preserveCompleted:true});
    const second=install();assert.equal(second.comparison().idle.frames,30);
    second.dispose();
  `;
  const outcome=spawnSync(process.execPath,['--expose-gc','--input-type=module','-e',source],{encoding:'utf8'});
  assert.equal(outcome.status,0,outcome.stderr);
});
