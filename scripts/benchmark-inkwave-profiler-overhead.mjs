#!/usr/bin/env node
// Diagnostic microbenchmark, not a browser/iPad test. Actual production
// profiler modules wrap an identical deterministic synthetic native workload,
// mock GPU query delays, and DOM counters. Render and gameplay costs are absent.
import { performance, PerformanceObserver } from 'node:perf_hooks';
import { setImmediate as yieldLoop } from 'node:timers/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const option=(name,fallback)=>{
  const i=process.argv.indexOf(name);
  if(i<0)return fallback;
  if(i===process.argv.length-1)throw Error('Missing value for '+name);
  return process.argv[i+1];
};
const base=option('--baseline',null), candidate=option('--candidate','.');
assert.ok(base,'Use --baseline <Round-1 repo> [--candidate <Round-2 repo>] [--out <file>]');
const frames=Number(option('--frames',3600)), warm=Number(option('--warmup',1200)), repeats=Number(option('--repeats',5));
assert.ok([frames,warm,repeats].every(Number.isSafeInteger)&&frames>=600&&frames<=30000&&warm>=120&&warm<=10000&&repeats>=3&&repeats<=15);
const modulePath='patches/local-quality/range-frame-profiler.mjs';
const getModule=root=>import(pathToFileURL(resolve(root,modulePath)).href);
const before=(await getModule(base)).createFrameTimingProbe;
const after=(await getModule(candidate)).createFrameTimingProbe;
const hashes=root=>Object.fromEntries([modulePath,'patches/local-quality/range-hitch-tracer.mjs'].map(p=>[p,
  createHash('sha256').update(readFileSync(resolve(root,p))).digest('hex')]));
const summarize=list=>{
  if(!list.length)return null;
  const a=[...list].sort((a,b)=>a-b),p=x=>a[Math.ceil(a.length*x)-1];
  return {n:a.length,mean:a.reduce((x,y)=>x+y,0)/a.length,
    p50:p(.5),p95:p(.95),p99:p(.99),max:a.at(-1)};
};

function fixture({hud,mockGpu,stack,capture}) {
  let step=0,virtual=100,stepStart=0, sink=0;
  const counts={sceneReads:0,hudWrites:0,paintOwnerReads:0,clockReads:0,
    queryStarts:0,queryPolls:0,disjointReads:0,stacksEnabled:stack};
  const start=()=>{
    step++;
    virtual=100+step*(1000/60);
    stepStart=performance.now();
    return virtual;
  };
  const now=()=>{counts.clockReads++;return virtual+performance.now()-stepStart;};
  const newNode=tag=>({
    style:{},dataset:{}, appendChild(){},setAttribute(){},addEventListener(){},remove(){},
    set textContent(v){if(tag==='pre')counts.hudWrites++;},
  });
  const document=hud?{body:newNode('body'),createElement:newNode}:undefined;
  const ext={TIME_ELAPSED_EXT:0x88bf,GPU_DISJOINT_EXT:0x8fbb};
  let active=null;
  const gl={
    QUERY_RESULT_AVAILABLE:0x8867, QUERY_RESULT:0x8866,
    getExtension(n){return n==='EXT_disjoint_timer_query_webgl2'?ext:null;},
    createQuery(){return {ready:Infinity};},
    beginQuery(_target,q){assert.equal(active,null);active=q;counts.queryStarts++;},
    endQuery(){active.ready=step+2;active=null;},
    getParameter(){counts.disjointReads++;return false;},
    getQueryParameter(q,param){counts.queryPolls++;return param===this.QUERY_RESULT_AVAILABLE?q.ready<=step:1800000;},
    deleteQuery(){},
  };
  const renderer={
    capabilities:{isWebGL2:mockGpu}, getContext:()=>gl,
    domElement:{width:850,height:518}, getPixelRatio:()=>1,
    info:{render:{calls:211,triangles:239000},memory:{geometries:360,textures:140}},
  };
  // Roughly the mesh-count scale in the supplied Umami benchmark. Use one
  // stable geometry/material here; this test exposes inspection frequency.
  const scene={isScene:true,children:[]};
  for(let i=0;i<340;i++){
    const geo={index:{count:600+i*3}},material={name:'Material-'+(i%23)};
    scene.children.push({parent:scene,isMesh:true,name:'Stage-'+i,material,
      get geometry(){counts.sceneReads++;return geo;}});
  }
  const world={queryCount:0,triangleTests:0,
    ray(){this.queryCount++;this.triangleTests+=7;return sink&15;},
    sweepSphere(){this.queryCount++;this.triangleTests+=3;return sink&7;},
    queryBox(){return sink&3;},_capsuleDistance(){return sink&31;},
  };
  const physics={raycast(){sink^=world.ray();},groundProbe(){world.sweepSphere();},
    _nativeContacts(){world.queryBox();for(let i=0;i<8;i++)world._capsuleDistance();}};
  const paint={flush(){for(let i=0;i<3;i++)this._drawQuads();}, _drawQuads(){sink++;}};
  const actors=Array.from({length:8},()=>({
    bot:{update(){for(let i=0;i<40;i++)physics.raycast();}},
    character:{update(){for(let i=0;i<5;i++)physics.groundProbe();}},
    update(){this.bot.update();this.character.update();for(let i=0;i<8;i++)physics._nativeContacts();},
  }));
  const game={
    match:{actors,update(){for(const a of actors)a.update();}},
    R:{scene,renderer,dynScale:.75,render(){sink=Math.imul(sink,33);}},
    _frame(){this.match.update();paint.flush();this.R.render();},
  };
  const env={document,__G:{level:{native:true,triangleWorld:world,layout:{id:'fixture'}},
    match:game.match,physics,get paint(){counts.paintOwnerReads++;return paint;}}};
  return {game,env,counts,start,now,sink:()=>sink,capture};
}

async function trial(setup, variant, sampling, timing) {
  let phase=0;
  const gc=[];
  const observer=new PerformanceObserver(list=>{
    for(const e of list.getEntries()) if(e.startTime>=measureStart && e.startTime<measureEnd)
      gc.push([e.detail?.kind??null,e.duration]);
  });
  let measureStart=Infinity,measureEnd=Infinity;
  observer.observe({entryTypes:['gc']});
  const savedStack=Error.stackTraceLimit;
  // The diagnostic ablation must not affect other processes or the source.
  if(!setup.stack)Error.stackTraceLimit=0;
  const f=fixture(setup);
  let probe;
  try {
    probe=variant==='off'?null:await setup.create({env:f.env,game:f.game,now:f.now});
    const tracer=await probe?.ready;
    if(probe)assert.ok(tracer);
    const one=(out=null)=>{
      const stamp=f.start();
      const start=performance.now();
      f.game._frame(1/60);
      const bodyMs=performance.now()-start;
      probe?.callback(1/60);
      probe?.record(stamp,bodyMs,{frameRateHz:60,phase:'battle',scale:.75});
      if(out){
        out.body.push(bodyMs);
        out.afterFrame.push(performance.now()-start-bodyMs);
        out.total.push(performance.now()-start);
      }
    };
    for(let i=0;i<warm;i++)one();
    const observedBefore={...f.counts};
    await yieldLoop();
    const heapBefore=process.memoryUsage().heapUsed;
    measureStart=performance.now();
    if(setup.capture&&tracer)tracer.startCapture();
    const out={body:[],afterFrame:[],total:[]};
    for(let i=0;i<frames;i++){
      one(out);
      if(i%120===119) await yieldLoop();
    }
    measureEnd=performance.now();
    const heapAfter=process.memoryUsage().heapUsed;
    await yieldLoop();
    await yieldLoop();
    const delta=Object.fromEntries(Object.entries(f.counts).filter(([,x])=>typeof x==='number')
      .map(([k,value])=>[k,value-observedBefore[k]]));
    const stamp=performance.now();
    const copied=probe?.report();
    const copyMs=performance.now()-stamp;
    if(probe) assert.equal(JSON.parse(copied).latest.bvh.queries,360);
    return {
      variant,group:sampling,repeat:timing, wallMs:measureEnd-measureStart,
      bodyMs:summarize(out.body), afterFrameMs:summarize(out.afterFrame), totalMs:summarize(out.total),
      heapDeltaBytes:heapAfter-heapBefore, gc:{count:gc.length,totalMs:gc.reduce((x,y)=>x+y[1],0)},
      copyMs:probe?copyMs:null, counters:delta, checksum:f.sink(),
    };
  } finally {
    probe?.dispose();
    Error.stackTraceLimit=savedStack;
    observer.disconnect();
  }
}
const configurations={
  standard:{hud:true,mockGpu:true,stack:true,capture:false},
  'no-hud':{hud:false,mockGpu:true,stack:true,capture:false},
  'no-gpu':{hud:true,mockGpu:false,stack:true,capture:false},
  'no-caller-stack':{hud:true,mockGpu:true,stack:false,capture:false},
  'explicit-capture':{hud:true,mockGpu:true,stack:true,capture:true},
};
const selection=(option('--groups','standard,no-hud,no-gpu,no-caller-stack,explicit-capture')).split(',');
assert.ok(selection.every(group=>Object.hasOwn(configurations,group)));
const runs=[];
for(const group of selection) {
  for(let repeat=0;repeat<repeats;repeat++){
    const order=['off','before','after'];
    for(let turn=0;turn<3;turn++){
      const variant=order[(turn+repeat)%3];
      runs.push(await trial({...configurations[group],create:variant==='before'?before:after},variant,group,repeat));
    }
    const triple=runs.slice(-3);
    assert.ok(triple.every(r=>r.checksum===triple[0].checksum),'workload must not change');
  }
}
const medianOf=(rows,metric,stat)=>summarize(rows.map(r=>r[metric]?.[stat]).filter(Number.isFinite))?.p50??null;
const summary=Object.fromEntries(selection.map(group=>[group,Object.fromEntries(['off','before','after'].map(variant=>{
  const rows=runs.filter(r=>r.group===group&&r.variant===variant);
  return [variant,{bodyP50Ms:medianOf(rows,'bodyMs','p50'),bodyP95Ms:medianOf(rows,'bodyMs','p95'),
    totalP50Ms:medianOf(rows,'totalMs','p50'),totalP95Ms:medianOf(rows,'totalMs','p95'),
    postFrameMaxMs:medianOf(rows,'afterFrameMs','max'),queryStarts:rows[0].counters.queryStarts,
    sceneGeometryReads:rows[0].counters.sceneReads,paintOwnerReads:rows[0].counters.paintOwnerReads,
    hudWrites:rows[0].counters.hudWrites,gcEvents:rows.reduce((n,r)=>n+r.gc.count,0)}];
}))]));
const results={schema:'inkwave-profiler-overhead-microbench-v1', node:process.version, frames,warm,repeats,
  fixedTimelineSeconds:frames/60,
  sources:{before:hashes(base),after:hashes(candidate)},summary,runs,
  limitations:'Actual profiler wrappers around synthetic work only. Mock DOM and mock asynchronous GPU timer. CPU timings are not gameplay, display FPS, real GPU wait time, layout overhead, or iPad measurements; heap delta is retained-plus-transient, not per-frame allocation.'};
const output=option('--out',null);
if(output)writeFileSync(output,JSON.stringify(results,null,2)+'\n');
console.log(JSON.stringify(output?summary:results,null,2));
