// Local, no-network synthetic WebGL2 correctness/no-stall smoke. Run from repo root:
// CHROMIUM=/path/to/chromium node scripts/diagnose-inkwave-gpu-timeline.mjs > evidence.json
// Without CHROMIUM, uses the installed Playwright Chromium. Duration ~20 s on SwiftShader.
import http from 'node:http';
import fs from 'node:fs/promises';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const gameRoot=resolve(process.env.IW_GPU_REPO || '.');
const lane=process.env.IW_GPU_PATCH || gameRoot+'/patches/local-quality';
const require=createRequire(gameRoot+'/package.json');
const {chromium}=require('playwright');
const files=new Map([
 ...['range-hitch-tracer.mjs','debug-phase-attribution.mjs','debug-gpu-browser-evidence.mjs'].map(f=>['/'+f,lane+'/'+f]),
 ...['three.core.js','three.module.js'].map(f=>['/'+f,gameRoot+'/inkwave-public/vendor/three/build/'+f])
]);
const server=http.createServer(async(req,res)=>{
 const p=req.url.split('?')[0];
 if(p==='/'){res.setHeader('content-type','text/html');res.end('<canvas id="c" width="80" height="60"></canvas>');return;}
 if(!files.has(p)){res.writeHead(404);res.end();return;}
 try{res.setHeader('content-type','text/javascript');res.end(await fs.readFile(files.get(p)));}catch{res.writeHead(500);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM||chromium.executablePath(),args:['--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
 const page=await browser.newPage({viewport:{width:200,height:200}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 const result=await page.evaluate(async()=>{
  const [three,{installHitchTracer}]=await Promise.all([import('/three.module.js'),import('/range-hitch-tracer.mjs')]);
  const renderer=new three.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:false});
  renderer.setSize(80,60,false);const gl=renderer.getContext(),camera=new three.PerspectiveCamera(55,4/3,.1,20);camera.position.z=5;
  const scene=new three.Scene(),geo=new three.BoxGeometry(.75,.75,.75),mat=new three.MeshBasicMaterial({color:0xff0055});
  const roots=Array.from({length:3},()=>new three.Group());
  for(let i=0;i<roots.length;i++){const obj=new three.Mesh(geo,mat);obj.position.x=i-1;roots[i].add(obj);scene.add(roots[i]);}
  const R={renderer,scene,camera,dynScale:1,render(){renderer.render(scene,camera);}};
  const G={actors:[{character:{root:roots[1]}}],fx:{root:roots[2]},level:{manifest:{id:'synthetic'}},mode:'menu'};
  const game={R,nativeWorld:{display:{group:roots[0]}},_frame(){R.render();}};
  // Warm the same scene/program once; no music, third-party art, or stage loads.
  renderer.compile(scene,camera);renderer.render(scene,camera);
  const env=Object.create(null);
  Object.assign(env,{performance,PerformanceObserver,__G:G,innerWidth:200,innerHeight:200});
  const calls={compileShader:0,linkProgram:0,finish:0,flush:0},restores=[];
  for(const key of Object.keys(calls)){
    const original=gl[key],own=Object.getOwnPropertyDescriptor(gl,key);
    gl[key]=function(){calls[key]++;return original.apply(this,arguments)};
    restores.push(()=>{if(own)Object.defineProperty(gl,key,own);else delete gl[key];});
  }
  const raf=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  const seq=['off','legacy','full','full','legacy','off'];
  const by={}, lanes=[];
  for(const mode of seq){
    let serial=0;const rows=[],caps={};
    if(mode==='full')game._iwDebugTimeline={frameId:0,sampled:false,nextId:k=>k+ ++serial,record:r=>rows.push(r),capability:(k,v)=>{caps[k]=v;}};
    const tracer=mode!=='off' ? installHitchTracer(game,{env,now:()=>performance.now()}) : null;
    let tris=0,draw=0;
    for(let i=1;i<=160;i++){
      await raf();
      if(game._iwDebugTimeline)game._iwDebugTimeline.frameId=i;
      const start=performance.now();
      game._frame();
      tracer?.record(start,performance.now()-start,{frameRateHz:60});
      (by[mode]??=[]).push(performance.now()-start);
      tris+=renderer.info.render.triangles;draw+=renderer.info.render.calls;
    }
    // No synchronous query reads; copies retain outstanding rows as pending.
    const evidence=tracer?.snapshot()?.gpuBrowserEvidence;
    lanes.push({mode,draw,tris,active:!!evidence,coverage:evidence?.coverage||null,
      gpuRows:rows.filter(r=>r.domain==='gpu').length,alignedGPU:rows.some(r=>r.domain==='gpu'&&(r.start!=null||r.end!=null)),
      fence:evidence?.fence||null,elapsed:caps['gpu.elapsed']||null,compositor:caps['browser.compositor']||null,
      countWhole:tracer?.snapshot()?.gpuStats?.shared?.submitted??null});
    tracer?.dispose();delete game._iwDebugTimeline;
  }
  const getStats=a=>{const s=a.slice().sort((x,y)=>x-y);return {n:s.length,mean:s.reduce((a,b)=>a+b,0)/s.length,
     p50:s[Math.ceil(s.length*.5)-1],p95:s[Math.ceil(s.length*.95)-1],p99:s[Math.ceil(s.length*.99)-1],max:s.at(-1)};};
  const glError=gl.getError();
  restores.reverse().forEach(fn=>fn());geo.dispose();mat.dispose();renderer.dispose();
  return {lanes,calls,glError,cpuWallMs:Object.fromEntries(Object.entries(by).map(([k,a])=>[k,getStats(a)])),userAgent:navigator.userAgent};
 });
 assert.deepEqual(errors,[]);
 assert.ok(result.lanes.every(r=>r.draw===480&&r.tris===5760&&!r.alignedGPU));
 assert.equal(result.glError,0);
 for(const k of Object.keys(result.calls))assert.equal(result.calls[k],0,k);
 assert.ok(result.lanes.filter(r=>r.mode==='full').every(r=>r.fence.signaled>0));
 console.log(JSON.stringify(result));
} finally {await browser.close();await new Promise(r=>server.close(r));}
