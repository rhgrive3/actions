import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installDebugAB } from '../debug-ab-runtime.mjs';
import { buildCompactProfilerReport } from '../range-frame-profiler.mjs';
import { adaptRangeFramePacing } from '../range-frame-pacing-adapter.mjs';
import { adaptRefreshAwareDynRes } from '../refresh-aware-dynres-adapter.mjs';
import { dynamicResolutionBudget } from '../range-frame-pacing.mjs';

const raw=await readFile(new URL('../../../inkwave-public/src/main.js',import.meta.url),'utf8');
const replaceOnce=(source,old,replacement,label)=>{
  assert.equal(source.split(old).length,2,label);
  return source.replace(old,()=>replacement);
};
const compiled=adaptRefreshAwareDynRes('src/main.js',adaptRangeFramePacing('src/main.js',raw),replaceOnce);
const dynMethod=compiled.slice(compiled.indexOf('  _dynRes(dt) {'),compiled.indexOf('\n  _frame(dt)'));
assert.ok(dynMethod.includes('d.t < 4')&&dynMethod.includes('stepDown(s)'));

function harness() {
  let t=0,last=null,counters={};
  const handlers=new Map();
  const element=()=>({children:[],style:{},dataset:{},addEventListener(){},appendChild(n){this.children.push(n);},remove(){}});
  const doc={hidden:false,body:element(),documentElement:{lang:'ja'},createElement:element,
    addEventListener(type,fn){handlers.set(type,fn);},removeEventListener(type){handlers.delete(type);}};
  const row={id:'inkblot'},m={state:'playing',mode:'turf',actors:[],local:{weapon:{id:'splatshot'}}};
  const G={match:m,level:{layout:row,native:true}};
  const canvas={width:991,height:575};
  const R={_w:1133,_h:658,dynScale:.875,basePixelRatio:1,q:{bloom:true},
    renderer:{domElement:canvas,getPixelRatio(){return R.dynScale*R.basePixelRatio;}},
    setDynamicScale(s){const pr=s*this.basePixelRatio;this.dynScale=s;
      canvas.width=Math.floor(this._w*pr);canvas.height=Math.floor(this._h*pr);}};
  const original=new Function('document','G','dynamicResolutionBudget','globalThis','return ({'+dynMethod+'})._dynRes')(
    doc,G,dynamicResolutionBudget,{performance:{now:()=>t}});
  const game={_dynRes:original,_iwLastCap:60,R,match:m,mobile:{touch:true},
    settings:{quality:'low',frameRate:'auto',bloom:true}};
  const tracer={lastFrameMetrics:()=>last,gpuMode:'whole-frame'};
  const debug=installDebugAB({probe:{},tracer,game,env:{document:doc,__G:G},now:()=>t});
  const next=(ms=25)=>{
    t+=ms;game._dynRes(ms/1000);game.perf=counters;last={scale:R.dynScale,frameGapMs:ms,workMs:3,cpu:{render:1}};
    debug.frame();
  };
  const run=(ms,period)=>{for(let i=0;i*ms<period;i++) next(ms);};
  const trial=(kind,ms)=>{assert.ok(debug.start(kind));run(ms,6000);};
  const status=()=>doc.body.children[0].children.at(-1).textContent;
  return {doc,handlers,game,G,R,original,tracer,debug,next,run,trial,status, counters(v){ counters=v; }};
}

test('same scene under a real dynamic-resolution overload remains comparable at the captured density',()=>{
  const h=harness();
  h.trial('idle',16);
  assert.equal(h.game._dynRes,h.original);
  h.trial('fire',40);
  const c=h.debug.comparison();
  assert.equal(c.status,'compared',JSON.stringify({idle:c.idle?.scaleRange,fire:c.fire?.scaleRange,cautions:c.cautions}));
  assert.deepEqual(c.idle.scaleRange,[.875,.875]);
  assert.deepEqual(c.fire.scaleRange,[.875,.875]);
  assert.equal(c.fire.gpuSceneCommandsMs,null);
  assert.ok(c.cautions.some(x=>x.startsWith('GPU scene timer')));
  assert.equal(c.fire.pairedScale,.875);
  assert.equal(h.game._dynRes,h.original);
  h.run(40,4100);assert.equal(h.R.dynScale,.75,'the production controller is still active outside capture');
  h.debug.dispose();
});

test('second arm matches the first even if automatic density moved between windows; restores it after',()=>{
  const h=harness();
  h.trial('idle',16);
  h.run(40,4100);
  assert.equal(h.R.dynScale,.75);
  assert.ok(h.debug.start('fire'));assert.equal(h.R.dynScale,.875);
  h.run(40,6000);
  const c=h.debug.comparison();
  assert.equal(c.status,'compared');
  assert.deepEqual(c.fire.meta.drawingBuffer,c.idle.meta.drawingBuffer);
  assert.equal(h.R.dynScale,.75);
  assert.equal(h.game._dynRes,h.original);
  h.debug.dispose();
});

test('logical viewport and real scene differences remain invalid with visible and exported values',()=>{
  const h=harness();
  h.trial('idle',20);
  h.R._h=620;h.R.setDynamicScale(h.R.dynScale);
  h.trial('fire',30);
  const c=h.debug.comparison();
  assert.equal(c.status,'conditions-differ');assert.equal(c.delta,null);
  assert.deepEqual(c.conditionChanges.find(x=>x.field==='viewport'),
    {field:'viewport',before:[1133,658],after:[1133,620]});
  assert.match(h.status(),/表示領域: 1133 × 658 → 1133 × 620/);
  const report=JSON.parse(buildCompactProfilerReport(null,c));
  assert.equal(report.schema,'inkwave-v1');
  assert.deepEqual(report.ab.conditions,c.conditionChanges);
  h.R._h=658;h.R.setDynamicScale(h.R.dynScale);
  h.G.match.local.weapon.id='squelcher';
  h.trial('fire',30);
  const next=h.debug.comparison();
  assert.deepEqual(next.conditionChanges.find(x=>x.field==='weapon'),
    {field:'weapon',before:'splatshot',after:'squelcher'});
  h.debug.dispose();
});

test('transient viewport change before measurement is accepted; real mid-arm change preserves earlier valid runs',()=>{
  const h=harness();
  h.trial('idle',20);h.trial('fire',30);
  const completed=h.debug.comparison().fire;
  h.debug.start('fire');
  h.R._h=600;h.R.setDynamicScale(h.R.dynScale);h.run(25,500);
  h.R._h=658;h.R.setDynamicScale(h.R.dynScale);h.run(25,5500);
  assert.equal(h.debug.comparison().status,'compared','ignore the warm-up, not the measured frames');
  h.debug.start('fire');h.run(20,1150);
  h.R._h=600;h.R.setDynamicScale(h.R.dynScale);h.next();
  assert.equal(h.debug.comparison().lastAttempt.reason,'conditions-changed');
  assert.deepEqual(h.debug.comparison().fire.meta,completed.meta,'bad retake does not delete previous valid arm');
  assert.match(h.status(),/計測中に条件が変化/);
  assert.equal(h.game._dynRes,h.original);
  h.debug.dispose();
});

test('hidden and disposed release diagnostic-only density and retain completed arms',()=>{
  const h=harness();
  h.trial('idle',20);
  h.R.setDynamicScale(.75);
  h.debug.start('fire');assert.equal(h.R.dynScale,.875);
  h.doc.hidden=true;h.handlers.get('visibilitychange')();
  assert.equal(h.R.dynScale,.75);assert.equal(h.game._dynRes,h.original);
  assert.equal(h.debug.comparison().idle.status,'ok');
  assert.equal(h.debug.comparison().lastAttempt.reason,'page-hidden');
  h.doc.hidden=false;h.debug.start('fire');assert.equal(h.R.dynScale,.875);
  h.debug.dispose();assert.equal(h.R.dynScale,.75);
  assert.equal(h.game._dynRes,h.original);assert.equal(h.handlers.size,0);
});

test('manual 60%/100% sweep still requires all four arms and restored automatic density',()=>{
  const h=harness();
  assert.ok(h.debug.setResolution('low'));h.trial('idle',20);h.trial('fire',30);
  assert.equal(h.debug.resolutionComparison().completed,2);
  assert.ok(h.debug.setResolution('high'));h.trial('idle',20);h.trial('fire',30);
  const c=h.debug.resolutionComparison();
  assert.equal(c.status,'compared');assert.equal(c.completed,4);
  assert.deepEqual(c.windows.low.fire.scaleRange,[.6,.6]);
  assert.deepEqual(c.windows.high.fire.scaleRange,[1,1]);
  h.debug.setResolution('auto');assert.equal(h.R.dynScale,.875);
  assert.equal(h.game._dynRes,h.original);
  h.debug.dispose();
});

test('a retake with no eligible frame is reported as too few, not a successful previous capture',()=>{
  const h=harness();
  h.trial('idle',20);h.trial('fire',30);
  const prior=h.debug.comparison().fire;
  h.debug.start('fire');h.next(6001);
  const c=h.debug.comparison();
  assert.equal(c.lastAttempt.reason,'too-few-frames');
  assert.equal(c.lastAttempt.frames,0);
  assert.deepEqual(c.fire,prior);
  assert.match(h.status(),/フレーム不足/);
  assert.equal(h.game._dynRes,h.original);
  h.debug.dispose();
});

test('60%/100% sweep rejects DPR change between same-density idle and fire at unchanged CSS size',()=>{
  const h=harness();
  h.debug.setResolution('low');h.trial('idle',20);
  h.R.basePixelRatio=1.15;h.R.setDynamicScale(.6);
  h.trial('fire',30);
  h.debug.setResolution('high');h.trial('idle',20);h.trial('fire',30);
  const x=h.debug.resolutionComparison();
  assert.equal(x.status,'conditions-differ',JSON.stringify({status:x.status,
    lowIdle:x.windows.low.idle.meta.drawingBuffer,lowFire:x.windows.low.fire.meta.drawingBuffer}));
  assert.equal(x.sensitivity,'inconclusive');
  assert.equal(x.phases.fire.highMinusLowFrameGapP95Ms,null);
  assert.deepEqual(x.windows.low.idle.meta.viewport,x.windows.low.fire.meta.viewport);
  assert.ok(x.drawConditions.some(d=>d.pair==='low/idle-fire'&&d.field==='drawingBuffer'));
  assert.match(h.status(),/解像度計測の条件不一致/);
  const copy=JSON.parse(buildCompactProfilerReport(null,h.debug.comparison()));
  assert.deepEqual(copy.ab.resolution.conditions,x.drawConditions);
  h.debug.dispose();
});

test('60%/100% sweep rejects a DPI change between low and high even if both pairs match',()=>{
  const h=harness();
  h.debug.setResolution('low');h.trial('idle',20);h.trial('fire',30);
  h.R.basePixelRatio=1.15;
  h.debug.setResolution('high');h.trial('idle',20);h.trial('fire',30);
  const x=h.debug.resolutionComparison();
  assert.equal(x.status,'conditions-differ');
  assert.ok(x.drawConditions.every(d=>d.pair.startsWith('low-high/')));
  assert.ok(x.drawConditions.some(d=>d.pair==='low-high/fire'&&d.field==='drawingBuffer'));
  h.debug.dispose();
});

test('fixed sweep allows normal backing-pixel rounding at fractional device density',()=>{
  const h=harness();
  h.R.basePixelRatio=1.197;
  for (const mode of ['low','high']) {
    h.debug.setResolution(mode);h.trial('idle',20);h.trial('fire',30);
  }
  const x=h.debug.resolutionComparison();
  assert.equal(x.status,'compared');
  assert.deepEqual(x.drawConditions,[]);
  assert.ok(Number.isFinite(x.phases.fire.highMinusLowFrameGapP95Ms));
  h.debug.dispose();
});

test('a missing draw counter does not appear as an A/B improvement, while measured zero is valid',()=>{
  for(const [idle,fire,delta] of [
    [{calls:160,tris:320000},{},[null,null]],
    [{},{calls:160,tris:320000},[null,null]],
    [{calls:160,tris:320000},{calls:0,tris:0},[-160,-320000]],
    [{calls:160,tris:320000},{calls:160},[0,null]],
  ]){
    const h=harness();
    try{
      h.counters(idle);h.trial('idle',20);
      h.counters(fire);h.trial('fire',30);
      const row=h.debug.comparison();
      assert.equal(row.status,'compared');
      assert.deepEqual([row.delta.avgDrawCalls,row.delta.avgTriangles],delta);
      const report=JSON.parse(buildCompactProfilerReport(null,row));
      assert.deepEqual([report.ab.delta.avgDrawCalls,report.ab.delta.avgTriangles],delta);
    }finally{h.debug.dispose();}
  }
});
