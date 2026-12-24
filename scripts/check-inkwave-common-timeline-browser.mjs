// Bounded release smoke: actual emitted profiler, production PlatformFrameDriver and
// real browser scheduler/clipboard. The game body is a no-media fixture, not phone FPS.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';

const root=path.resolve(process.argv[2]||'_site'),output=process.argv[3];
const manifest=JSON.parse(await readFile(path.join(root,'inkwave-build.json'),'utf8'));
const required=['range-frame-profiler','range-hitch-tracer','debug-common-timeline','debug-game-cpu','debug-gpu-browser-evidence','debug-worker-timeline','debug-ab-runtime','debug-phase-attribution','platform-lifecycle'].map(k=>'patches/local-quality/'+k+'.mjs');
const lab=['profile-lab.html','styles/profile-lab.css',...['run','child','page','contract'].map(x=>'src/dev/profile-lab-'+x+'.mjs')];
const prefix='_versions/'+manifest.build.revision+'/';
const wur='match-worker/patches/splatoon3/runtime/match-simulation.mjs';
for(const f of [...required,...lab,wur]){
 for(const n of [f,prefix+f])assert.equal(createHash('sha256').update(await readFile(path.join(root,n))).digest('hex'),manifest.artifacts[n],n+' emitted manifest binding');
}
const workerSource=await readFile(path.join(root,prefix+wur),'utf8');
const seedImport=workerSource.match(/import\((["'])([^"']+profile-lab-contract\.mjs)\1\)/)?.[2];
assert.ok(seedImport,'immutable worker diagnostic import');
assert.equal(path.posix.normalize(path.posix.join(path.posix.dirname(wur),seedImport)),'src/dev/profile-lab-contract.mjs','actual served Worker URL resolves to verified lab module');
const ordinaryHtml=await readFile(path.join(root,'index.html'),'utf8');
const preloads=[...ordinaryHtml.matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map(m=>m[1]);
assert.ok(!preloads.some(f=>/profile-lab|debug-common-timeline|debug-game-cpu|debug-worker-timeline|debug-gpu-browser|range-hitch-tracer|range-frame-profiler/.test(f)),'no new diagnostic eager loads');
let browser;const requests=[];
const server=createServer(async(req,res)=>{
 const p=new URL(req.url,'http://localhost').pathname;
 if(p==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><html lang="ja"><title>INKWAVE local debug smoke</title><body></body></html>');return;}
 if(!/^\/patches\/local-quality\/[a-z0-9-]+\.mjs$/.test(p)){res.writeHead(404);res.end();return;}
 try{const buf=await readFile(path.join(root,p));requests.push(p);res.setHeader('Content-Type','text/javascript');res.end(buf);}catch{res.writeHead(404);res.end();}
});
try {
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({executablePath:process.env.INKWAVE_CHROMIUM_EXECUTABLE||undefined,timeout:15000,args:['--no-sandbox','--disable-dev-shm-usage','--mute-audio']});
 const ctx=await browser.newContext({viewport:{width:844,height:390},hasTouch:true,isMobile:true,permissions:['clipboard-read','clipboard-write']});
 const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 await page.goto(origin+'/?timelineMode=forensic');
 await page.evaluate(async()=>{
   const {PlatformFrameDriver}=await import('/patches/local-quality/platform-lifecycle.mjs');
   const owner={env:window,active:true,focused:true,subscribe:()=>()=>{}};
   let hits=0,probe=null;
   const game={settings:{quality:'low'},match:{update(){hits++;return 7;}},_frame(dt){return this.match.update(dt);}};
   const originalFrame=game._frame;
   const d=new PlatformFrameDriver(owner,(dt,elapsed)=>{
     const n=performance.now();probe?.callback(elapsed);
     if(game._frame(dt)!==7)throw Error('game return value corrupted');
     probe?.record(n,performance.now()-n,{phase:'practice',frameRateHz:12,rafGapSeconds:elapsed});
   },()=>{},()=>12);
   const originalCallback=d._callback;game.platform={driver:d};d.start();
   window.fixture={
     async enable(){const {createFrameTimingProbe}=await import('/patches/local-quality/range-frame-profiler.mjs');probe=createFrameTimingProbe({env:window,game});if(!await probe.ready)throw Error('attribution install failed');},
     get frames(){return hits;},
     stopSampling(){d.stop();},
     async finish(){
       const copy=await navigator.clipboard.readText(),log=JSON.parse(copy);
       const {expandTimelineEvents}=await import('/patches/local-quality/debug-common-timeline.mjs');
       const v=expandTimelineEvents(log.commonTimeline);
       const stages=v.aggregates.map(m=>m.kind);
       probe.dispose();const restored=game._frame===originalFrame && d._callback===originalCallback && d.env===window && !window.__inkwaveDebugTimeline && !game._iwDebugTimeline && !document.querySelector('#inkwave-copy-frame-trace');
       d.dispose();return {schema:log.schema,nativeGpu:log.gpu?.scene??null,legacyPhases:!!log.phases,browserEvidence:!!log.gpuBrowserEvidence,restored,
         samples:v.events.length,frames:v.budgets.length,anomalies:v.anomalies.length,completeWindows:v.anomalies.filter(a=>a.postWindowComplete).length,copyBytes:new TextEncoder().encode(copy).byteLength,
         allConserved:v.budgets.every(b=>Math.abs(b.intervalMs-(b.mainCallbackWallMs??0)-(b.outsideCallbackWallMs??0)-(b.confirmedWaitMs??0)-b.unattributedMs)<1e-7),
         unknownWaitNotZero:v.budgets.every(b=>b.confirmedWaitMs===null),stages,workerInventory:Object.keys(v.coverage.capabilities).some(c=>c==='worker:match'),cpuRoot:stages.includes('game.frame')};
     }
   };
 });
 await page.waitForFunction(()=>window.fixture.frames>=2);
 const offRequests=requests.filter(p=>p.includes('debug-')||p.includes('profiler')||p.includes('tracer'));
 await page.evaluate(()=>window.fixture.enable());await page.waitForFunction(()=>window.fixture.frames>=14);
 await page.evaluate(()=>window.fixture.stopSampling());await page.locator('#inkwave-copy-frame-trace').click();
 await page.waitForFunction(()=>document.querySelector('#inkwave-copy-frame-trace')?.textContent==='Trace copied');
 const r=await page.evaluate(()=>window.fixture.finish());
 const checks={offLazy:offRequests.length===0,noPageError:errors.length===0,legacy:r.schema==='inkwave-v1'&&r.legacyPhases,newEvidence:r.browserEvidence&&r.workerInventory,
   restored:r.restored,account:r.frames>=8&&r.allConserved&&r.unknownWaitNotZero,scopes:r.cpuRoot&&r.stages.includes('raf.request')&&r.stages.includes('raf.callback')&&r.stages.includes('fps.timer.callback'),
   anomalies:r.completeWindows>0};
 const result={scope:'Chromium release/clipboard fixture; real rAF + real deadline timer and emitted game instrumentation; no WebGL scene, device FPS or actual iOS/Android hardware.',revision:manifest.build.revision,browser:browser.version(),checks,...r};
 if(output)await writeFile(output,JSON.stringify(result,null,2));console.log(JSON.stringify(result));assert.ok(Object.values(checks).every(Boolean),'emitted evidence gate failed: '+JSON.stringify(checks));
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
