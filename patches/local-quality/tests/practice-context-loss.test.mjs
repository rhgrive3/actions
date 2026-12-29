import assert from 'node:assert/strict';import test, { afterEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { compose } from './idle-fixture.mjs';
import { installPlatformGame } from '../platform-game.mjs';
import {createFlightLog,createPracticeGraphicsDiagnostics,lastPracticeContextLoss} from '../flight-log.mjs';
import {watchNativeContextLoss} from '../../native-stages/runtime/native-gpu-budget.mjs';
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
  else delete globalThis.localStorage;
});
function fixture({reuse=false,blocked=false}={}) {
  let at=0, seq=0, activeTimers=new Map(), listeners=new Map(), buttons=[], copied=null;
  const store=new Map([['inkwave.nativeGpuLoss',JSON.stringify({at:100,stage:'inkblot',tier:1})],['inkwave.nativeGpuSafety','unchanged']]);Object.defineProperty(globalThis,'localStorage',{value:{getItem:(k)=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},configurable:true});
  const env={localStorage:globalThis.localStorage,performance:{timeOrigin:100000,now:()=>at},Date:{now:()=>100000+at},
    setInterval:f=>{activeTimers.set(++seq,f);return seq;},clearInterval:id=>activeTimers.delete(id),navigator:{clipboard:{writeText:async text=>{copied=JSON.parse(text);}}},
    document:{hidden:false,documentElement:{lang:'ja'},
      createElement:tagName=>({tagName,style:{},addEventListener(k,f){if(k==='click')this.click=f;}}),
      querySelector:()=>({
        querySelector:selector=>buttons.find(b=>selector==='button'||b.className===selector.split('.')[1]),
        insertBefore:el=>{if(el.tagName==='button')buttons.push(el);},
      }),
    }};
  if(blocked)Object.defineProperty(env,'localStorage',{get(){throw Error('blocked');}});
  const on=(n,f)=>{let m=listeners.get(n);if(!m)listeners.set(n,m=new Set());m.add(f);return ()=>m.delete(f);};
  const emit=(n,e)=>{for(const f of listeners.get(n)||[])f(e);};
  const match={opts:{range:true},state:'playing'},G={match:null,level:{layout:{id:'range'}},renderer:{info:{render:{calls:5,triangles:1500},memory:{textures:15,geometries:9},programs:[]}}},game=G.game={platform:{driver:{metrics:{frames:0,longest:0}}}};
  const borrowedRows=[[1],[3],[9],[10]];
  if(reuse)game.flightLog={sample:()=>{game.count=(game.count||0)+1;},rows:()=>borrowedRows.slice(),start(){throw Error('duplicate timer');}};
  const diag=createPracticeGraphicsDiagnostics({game,G,env,on});
  return {diag,env,store,game,G,match,emit,buttons,copied:()=>copied,at:n=>{at=n;},tick:n=>{at=n;game.platform.driver.metrics.frames+=40;for(const f of activeTimers.values())f();},size:()=>activeTimers.size, listeners,borrowedRows};
}
const enter=f=>{f.G.match=f.match;f.emit('match:state',{match:f.match,state:'playing'});};
test('no practice incident or sampler for non-range; native data and tier stay byte-identical',()=>{
  const f=fixture();f.G.match={opts:{mode:'turf'},state:'playing'};f.emit('match:state',{match:f.G.match,state:'playing'});f.diag.lost();
  assert.equal(f.size(),0);assert.equal(lastPracticeContextLoss(f.env),null);assert.equal(JSON.parse(f.store.get('inkwave.nativeGpuLoss')).stage,'inkblot');assert.equal(f.store.get('inkwave.nativeGpuSafety'),'unchanged');f.diag.dispose();
});
test('range holds latest own incident, captures pre-loss samples/markers, exposes one click copy, restoration retains id',async()=>{
  const f=fixture();enter(f);f.tick(1000);f.tick(2000);f.at(2100);f.emit('hit',{killed:false,victim:{rangeTarget:true}});f.emit('hit',{killed:true,victim:{rangeTarget:true}});f.at(2117);f.emit('splatted',{victim:{rangeTarget:true}});f.at(2160);f.diag.lost();
  const loss=lastPracticeContextLoss(f.env);assert.equal(loss.mode,'practice');assert.equal(loss.stage,'range');assert.ok(loss.log.length>=2);assert.deepEqual(loss.events,[[2100,'target-lethal-hit'],[2117,'target-splat']]);assert.equal(f.buttons.length,1);await f.buttons[0].click();assert.equal(f.copied().lossId,loss.lossId);assert.equal(f.store.get('inkwave.nativeGpuSafety'),'unchanged');
  f.at(2200);f.diag.restored();assert.equal(lastPracticeContextLoss(f.env).restoredMs,2200);assert.equal(lastPracticeContextLoss(f.env).lossId,loss.lossId);f.diag.dispose();assert.equal(f.size(),0);assert.ok([...f.listeners.values()].every(x=>x.size===0));
});
test('an immediate practice loss records frames rendered since entry before the first timer tick', () => {
  const f=fixture();
  f.game.platform.driver.metrics.frames=200;
  enter(f);
  f.game.platform.driver.metrics.frames+=2;
  f.env.document.baseURI='https://game.test/_versions/'+'0123456789abcdef'.repeat(4)+'/';
  f.at(35); f.diag.lost();
  const {columns,log,revision}=lastPracticeContextLoss(f.env);
  assert.equal(revision,'0123456789ab','the build that was running');
  assert.equal(log.length,1);
  assert.deepEqual(['frames','calls','textures'].map(key=>log[0][columns.indexOf(key)]),[2,5,15]);
  f.diag.dispose();
});
test('bounded 24 events, 12 seconds; ignores retired match, reuses existing flight ring',()=>{
  const f=fixture({reuse:true});f.at(10000);enter(f);assert.equal(f.size(),0);
  for(let i=100;i<140;i++){f.at(i*100);f.emit('splatted',{victim:{isLocal:true}});}f.borrowedRows.push([10],[11],[12]);f.at(14000);f.diag.lost();const first=lastPracticeContextLoss(f.env);assert.equal(first.events.length,24);assert.equal(first.events[0][0],11600);assert.equal(f.game.count,1);assert.deepEqual(first.log,[[11],[12]]);
  f.diag.restored();f.emit('match:dispose',{match:f.match});f.diag.lost();assert.equal(lastPracticeContextLoss(f.env).lossId,first.lossId);f.G.match={...f.match};f.emit('match:state',{match:f.G.match,state:'playing'});f.at(31000);f.emit('splatted',{victim:{isLocal:true}});f.at(32000);f.diag.lost();const next=lastPracticeContextLoss(f.env);assert.notEqual(next.lossId, first.lossId);assert.deepEqual(next.events,[[31000,'local-splat']]);f.diag.dispose();
});
test('the row the shared recorder just took for this loss is not followed by an empty one',()=>{
  const f=fixture();f.at(0);const log=f.game.flightLog=createFlightLog({world:()=>f.G,env:f.env}),run=(ms,frames)=>{f.at(ms);f.game.platform.driver.metrics.frames+=frames;log.sample();};
  run(0,0);run(1000,40);enter(f);for(let s=2;s<6;s++)run(s*1000,40);
  f.game.platform.driver.metrics.longest=1.4;run(7400,12);const taken=log.rows().at(-1);
  f.at(7401);f.diag.lost();const loss=lastPracticeContextLoss(f.env);
  assert.deepEqual(loss.log.at(-1),taken);assert.equal(loss.log.at(-1)[1],12);assert.equal(loss.log.at(-1)[2],1400);assert.equal(log.rows().length,6);
  f.diag.dispose();
});
test('storage blocked still exposes local copy and does not modify native budget',async()=>{
  const f=fixture({blocked:true}); enter(f);
  f.at(2100); f.diag.lost();
  assert.equal(f.buttons.length,1);
  f.at(2500); f.diag.restored();
  await f.buttons[0].click();
  assert.equal(f.copied().stage,'range');
  assert.equal(f.copied().restoredMs,2500);
  assert.equal(lastPracticeContextLoss(f.env),null);
  assert.equal(f.store.get('inkwave.nativeGpuSafety'),'unchanged');
  f.diag.dispose();
});

test('restoration updates this tab’s copy without overwriting a newer incident from another tab',async()=>{
  const f=fixture(); enter(f);
  f.at(100); f.diag.lost();
  const incident=lastPracticeContextLoss(f.env);
  const other={...incident,lossId:'other-tab'};
  f.store.set('inkwave.practiceGpuLoss',JSON.stringify(other));
  f.at(300); f.diag.restored();
  await f.buttons[0].click();
  assert.deepEqual(f.copied(),{...incident,restoredMs:300});
  assert.deepEqual(lastPracticeContextLoss(f.env),other);
  f.diag.dispose();
});

test('duplicate terminal loss cannot desync copy and storage, even after context restoration',async()=>{
  const f=fixture();enter(f);f.game.R={_contextLost:true,_contextLostInMatch:true};f.at(1000);f.diag.lost();const one=lastPracticeContextLoss(f.env).lossId;assert.equal(f.size(),0);
  f.at(1200);f.diag.lost();assert.equal(lastPracticeContextLoss(f.env).lossId,one);f.at(1400);f.diag.restored();f.at(1600);f.diag.lost();
  assert.equal(lastPracticeContextLoss(f.env).lossId,one);assert.equal(f.buttons.length,1);await f.buttons[0].click();assert.equal(f.copied().lossId,one);f.diag.dispose();
});

test('native listener runs with exactly unchanged record and safety when the shared practice diagnostic is attached',()=>{
  const f=fixture();f.G.match={opts:{mode:'turf'},state:'playing'};f.G.level.native=true;
  const store=f.env.localStorage;store.setItem('inkwave.nativeGpuSafety',JSON.stringify({v:2,tier:1,at:100000}));f.at(1100);
  const canvas=new EventTarget();
  canvas.addEventListener('webglcontextlost',()=>f.diag.lost());
  watchNativeContextLoss(canvas,()=>true,{env:{...f.env,document:{hidden:false}},now:()=>101100,shownAt:()=>null,describe:()=>({stage:'inkblot'})});
  canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(JSON.parse(store.getItem('inkwave.nativeGpuSafety')).tier,2);
  assert.deepEqual(JSON.parse(store.getItem('inkwave.nativeGpuLoss')),{at:101100,revision:null,background:false,hidden:false,sinceShownS:null,pageAgeS:1,tier:2,tierBefore:1,requestedTier:2,tierStatus:'saved',stage:'inkblot',native:true,message:null,
    earlier:[[100,'inkblot',null,null,null,null,null,1,null]]});
  assert.equal(lastPracticeContextLoss(f.env),null);f.diag.dispose();
});

test('a practice loss is recorded once for the user: one copy button, with the knockouts and the memory in the general record',()=>{
  const f=fixture();enter(f);f.at(2100);f.emit('hit',{killed:true,victim:{rangeTarget:true}});f.at(2200);
  f.game.practiceGraphics=f.diag;
  const nodes=[{tagName:'button',className:''}],matches=(n,sel)=>sel==='button'||(sel.startsWith('button')&&n.tagName!=='button'?false:n.className===sel.split('.')[1]);
  const overlay={querySelector:sel=>nodes.find(n=>matches(n,sel))||null,insertBefore:(n,before)=>nodes.splice(nodes.indexOf(before),0,n)};
  f.env.document={hidden:false,documentElement:{lang:'ja'},createElement:tagName=>({tagName,className:'',style:{},addEventListener(){}}),querySelector:()=>overlay};
  const canvas=new EventTarget();
  const stop=watchNativeContextLoss(canvas,()=>false,{env:f.env,world:()=>f.G,now:()=>101100,shownAt:()=>null});
  // One short spike between adjacent 1 Hz samples, at the time of the hit.
  f.G.fx={inkVolumes:{metrics:{active:0},uploadedShapeBytes:0}};
  for(let i=0;i<125;i++){
    f.G.fx.inkVolumes.metrics.active=i===120?40:0;
    f.G.fx.inkVolumes.uploadedShapeBytes=i<120?0:8192;
    f.G.renderer.info.memory.geometries=i===120?250:9;
    f.game.flightLog.frame(180+i*16,0.016);
  }
  f.at(2180);
  canvas.addEventListener('webglcontextlost',()=>f.diag.lost());
  canvas.dispatchEvent(new Event('webglcontextlost'));
  const loss=JSON.parse(f.store.get('inkwave.nativeGpuLoss'));
  assert.equal(loss.native,false);assert.equal(loss.tierStatus,'skipped-not-native');
  assert.deepEqual(loss.events,[[2100,'target-lethal-hit']]);
  const {columns,rows}=loss.recentFrames;
  assert.equal(rows.length,120);
  assert.equal(rows[0][0],260);
  const spike=rows.find(row=>row[0]===2100);
  assert.deepEqual(['geometries','inkInstances','inkShapeBytesTotal'].map(k=>spike[columns.indexOf(k)]),[250,40,8192]);
  assert.equal(rows.at(-1)[columns.indexOf('geometries')],9);
  assert.equal(f.store.get('inkwave.nativeGpuSafety'),'unchanged');
  assert.deepEqual(lastPracticeContextLoss(f.env).events,loss.events);
  assert.deepEqual(nodes.filter(n=>n.tagName==='button').map(n=>n.className),['iw-native-gpu-note','']);
  stop();f.diag.dispose();
});

test('actual borrowed 1 Hz ring excludes pre-entry rows that round up and the mixed first interval',()=>{
  const f=fixture();const time=()=>f.env.performance.now();f.game.flightLog=createFlightLog({world:()=>f.G,env:f.env,now:time});
  f.at(8800);f.game.flightLog.sample();f.game.platform.driver.metrics.frames=250;
  f.at(9800);f.game.flightLog.sample();assert.equal(f.game.flightLog.rows()[0][0],10);
  f.at(10000);enter(f);assert.deepEqual(f.diag.rows(),[]);
  f.at(10800);f.game.platform.driver.metrics.frames=290;f.game.flightLog.sample();assert.deepEqual(f.diag.rows(),[]);
  f.at(11800);f.game.platform.driver.metrics.frames=330;f.game.flightLog.sample();assert.deepEqual(f.diag.rows().map(x=>x.slice(0,2)),[[12,40]]);f.diag.dispose();
});

test('production composition injects the real game bus without requiring a site root in source tests', () => {
  const raw = readFileSync(new URL('../../../inkwave-public/src/main.js', import.meta.url), 'utf8');
  assert.equal(typeof installPlatformGame, 'function');
  assert.match(raw, /^import\s*\{[^}]*\bon\b[^}]*\}\s*from '\.\/core\/ctx\.js';/m);
  const emitted = compose('src/main.js');
  assert.equal(emitted.split('installPlatformGame(Game, G, globalThis, { onGameplayEvent: on })').length, 2);
});

test('shared terminal Range listener records browser restoration without releasing the lost platform', async () => {
  const f=fixture();
  const canvas=new EventTarget();canvas.setAttribute=()=>{};canvas.removeAttribute=()=>{};
  let glLost=false,gpuCalls=0;
  const gl={isContextLost:()=>glLost};
  const renderer={
    _contextLost:false,_contextLostInMatch:false,
    _onContextLost(){this._contextLost=true;this._contextLostInMatch=true;},
    renderer:{domElement:canvas,getContext:()=>gl,resetState(){gpuCalls++;}},
    resize(){gpuCalls++;},
  };
  canvas.addEventListener('webglcontextlost',()=>renderer._onContextLost());
  f.env.requestAnimationFrame=()=>1;f.env.cancelAnimationFrame=()=>{};
  class FakeGame {
    constructor(){this.R=renderer;this.settings={};}
    _dynRes(){}
    _frame(){}
  }
  const on=(name,fn)=>{
    let set=f.listeners.get(name);
    if (!set) f.listeners.set(name,set=new Set());
    set.add(fn); return ()=>set.delete(fn);
  };
  f.diag.dispose(); // Only the platform should own a practice listener here.
  installPlatformGame(FakeGame,f.G,f.env,{onGameplayEvent:on});
  const game=f.G.game=new FakeGame();
  game._loop();
  try {
    enter(f);
    f.at(1200);glLost=true;canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));
    const before=lastPracticeContextLoss(f.env);
    assert.ok(before?.lossId);
    assert.equal(f.buttons.length,1);
    const restored=()=>canvas.dispatchEvent(new Event('webglcontextrestored'));
    const seen=()=>lastPracticeContextLoss(f.env)?.restoredMs;
    f.at(1300);restored();
    assert.equal(seen(),undefined,'physical context is still lost');
    f.at(1400);glLost=false;game.R={};restored();game.R=renderer;
    assert.equal(seen(),undefined,'old canvas cannot mark restoration after losing ownership');
    f.at(1600);restored();
    assert.equal(seen(),1600,'browser restore must be recorded even while play stays terminal');
    assert.equal(game.platform.rendererLost,true);
    assert.ok(game.platform.owner.snapshot().blockers.includes('webgl'));
    assert.equal(renderer._contextLostInMatch,true);
    assert.equal(gpuCalls,0,'terminal restoration never reinitializes GPU resources');
    f.at(1700);restored();canvas.dispatchEvent(new Event('webglcontextlost'));
    assert.equal(seen(),1600,'duplicate restore does not rewrite the timestamp');
    assert.equal(lastPracticeContextLoss(f.env).lossId,before.lossId);
    await f.buttons[0].click();
    assert.equal(f.copied().tierStatus,'skipped-not-native');
    assert.equal(f.copied().restoredMs,1600);
    assert.equal(f.copied().lossId,before.lossId);
    assert.equal(f.store.get('inkwave.nativeGpuSafety'),'unchanged');
  } finally { game.disposePlatform(); }
});
