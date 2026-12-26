import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {workerOwnerDeps} from '../../splatoon3/tests/match-worker-vm-deps.mjs';
import {plan,compare} from '../../../inkwave-public/src/dev/profile-lab-contract.mjs';
import {runArm} from '../../../inkwave-public/src/dev/profile-lab-run.mjs';
// Contract fixture, NOT a renderer/device performance benchmark. Real rAF ordering is tested separately.
test('each opt-in arm runs exactly its ticks, samples actual owner/setting, and balances synchronous scope even on errors',async()=>{
 const prior=new Map(),put=(k,v)=>{prior.set(k,Object.getOwnPropertyDescriptor(globalThis,k));Object.defineProperty(globalThis,k,{value:v,configurable:true});};
 const p=plan({factor:'profiler',seed:27,stage:'tidewater',frames:30,warm:2});
 const v=(x=0,y=0,z=0)=>({x,y,z,toArray(){return [this.x,this.y,this.z];}});
 async function arm(tag,forceFailure=false){
   const trace=[];let active=null,extra=null,calls=0,startCalls=0,resolveReady;
   const deferReady=forceFailure==='abort-during-ready';
   const probeReady=deferReady?new Promise(resolve=>{resolveReady=resolve;}):Promise.resolve(true);
   const timeline={capability(){},beginFrame(){assert.equal(active,null);active={};trace.push('start');return active;},
     endFrame(t){assert.equal(t,active);active=null;trace.push('end');},setComparisonReader(fn){extra=fn;}};
   const G={mode:'menu',time:0,actors:[],paint:{counts:[0,0],grid:new Uint8Array(8)},level:{layout:{id:'tidewater'}},
     projectiles:{list:[]},camera:{position:v(),quaternion:{toArray:()=>[0,0,0,1]}},teamHex:[1,2]};
   const a={pos:v(),vel:v(),team:0,weaponId:'shooter',hp:100,ink:100,alive:true,grounded:true,stats:{turf:0},intent:{fire:false}};
   const g=G.game={settings:{quality:'high',frameRate:60},profile:{weapon:'shooter'},mapDef:{id:'tidewater'},
     input:{keys:new Set(),mouse:{left:false}},debug:{freeze(){g.frozen=true;},fire(x){g.input.mouse.left=x;}},rig:{yaw:0,pitch:0},mobile:{touch:false},
     s3Clock:{ticks:7},R:{_w:384,_h:216,dynScale:1,q:{bloom:false},renderer:{shadowMap:{enabled:true},getPixelRatio(){return 1;},domElement:{width:384,height:216}},setDynamicScale(s){this.dynScale=s;}},
     platform:{driver:{stop(){},frame(){
       assert.equal(!!active,tag==='B');calls++;g.s3Clock.ticks++;G.match.time-=1/60;
       if(calls===2)G.match.state='playing';a.intent.fire=g.input.mouse.left;a.pos.x+=Math.random();
       if(a.intent.fire){a.ink--;G.paint.grid[calls%8]=1;G.paint.counts[0]++;}if(calls===5&&forceFailure)throw Error('expected-stop');
     }},syncProfiler(){this.profilerEnabled=this.profilerUrlOptIn;if(this.profilerEnabled){g._iwDebugTimeline=timeline;g._rangeFrameProbe={ready:probeReady,dispose(){trace.push('probe-dispose');},report(){return JSON.stringify({comparison:extra?.()});}}}}},
     async startMatch(o){startCalls++;calls=0;g._iwABFixture.setup(()=>{a.pos.x=Math.random();});g._iwABFixture.setupObserved=true;
      G.mode='match';G.match={state:'intro',opts:{difficulty:o.difficulty},mode:o.mode,paused:false,actors:[a],local:a,time:o.duration,events:[]};}};
   globalThis.__G=G;
   if(deferReady){
     const cancel=new AbortController(), task=runArm(p,tag,undefined,null,cancel.signal);
     await new Promise(resolve=>setImmediate(resolve));
     assert.ok(g._rangeFrameProbe,'profiler installed and still pending');
     cancel.abort('cancelled');
     const stopped=await task;
     assert.equal(stopped.status,'unavailable');assert.equal(stopped.reason,'cancelled');
     assert.equal(stopped.failure.phase,'setup');assert.ok(stopped.cleanup.profilerDisposed);
     assert.equal(startCalls,0);
     resolveReady(true);
     await new Promise(resolve=>setImmediate(resolve));
     assert.equal(startCalls,0,'late profiler readiness must not restart a discarded arm');
     assert.equal(g._matchFlow,null);
     return;
   }
   if(forceFailure){const abandoned=await runArm(p,tag);assert.equal(abandoned.status,'unavailable');
     assert.equal(abandoned.reason,'expected-stop');assert.equal(abandoned.failure.phase,'measure');
     assert.equal(abandoned.failure.capturedFrames,0);assert.equal(abandoned.cleanup.driverStopped,true);assert.equal(active,null);return;}
   const r=await runArm(p,tag);assert.equal(calls,34);assert.equal(r.sampleCount,30);assert.equal(r.metrics.fixtureOutsideMs.count,30);
   if(tag==='B'){assert.equal(trace.filter(x=>x==='start'||x==='end').length,68);
     assert.equal(trace.at(-1),'probe-dispose');assert.equal(r.profile.comparison.arm,'B');assert.equal(extra,null);}
   assert.equal(active,null);return r;
 }
 try{put('window',{parent:{},devicePixelRatio:1});put('location',{search:'?offlineProfileLab=1'});put('document',Object.assign(new EventTarget(),{hidden:false,baseURI:'https://example.test/_versions/'+'b'.repeat(64)+'/'}));put('__G',null);Object.defineProperty(globalThis,'__G',{writable:true});put('requestAnimationFrame',cb=>setImmediate(()=>cb(performance.now())));
   const a=await arm('A'),b=await arm('B');assert.equal(a.finalState,b.finalState);assert.deepEqual(a.checkpoints,b.checkpoints);assert.deepEqual(compare(p,a,b).reasons,[]);assert.equal(a.metrics.frameIssueGapMs.count,29);
   await arm('B',true);
   await arm('B','abort-during-ready');
 }finally{for(const [k,d] of prior){if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];}}
});


test('the fixed profile lab keeps the real Worker admission failure before the ACK guard', async()=>{
 const read=rel=>readFileSync(new URL(rel,import.meta.url),'utf8');
 const raw=read('../../../inkwave-public/src/main.js');
 const main=adaptBuildSource('src/main.js',raw);
 const start='    let matchThread;', end='} else if (matchThread) matchThread.setup(m); else m.setup();';
 const last=main.indexOf(end);
 assert.ok(main.indexOf(start)>=0&&last>main.indexOf(start),'production offline admission slice');
 const admission=main.slice(main.indexOf(start),last+end.length);
 const ownerPath='../runtime/match-owner.mjs';
 const importOwner="await import('../patches/splatoon3/runtime/match-owner.mjs')";
 assert.equal(admission.split(importOwner).length,2,'only substitute the existing module load boundary');
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 const startOffline=new AsyncFunction('m','G','params','flow','Worker','owner',
   admission.replace(importOwner,'owner'));
 const owner=read('../../splatoon3/runtime/match-owner.mjs').replace(/^import [^;]+;/gm,'')
   .replaceAll('export function','function').replaceAll('export const','const')
   .replace('import.meta.url',JSON.stringify('https://fixture.invalid/patches/splatoon3/runtime/match-owner.mjs'));
 const p=plan({factor:'worker',frames:20,warm:0});
 const v=()=>({x:0,y:0,z:0,toArray(){return [0,0,0];}});
 const prior=new Map(), put=(key,value)=>{
   prior.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
   Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
 };
 const privateValue='private-owner-internal';
 async function arm(tag,{api=false,observe=true,ack=false,untrusted=false}={}) {
   let thread,calls=0, init;
   class Thread extends EventTarget {
     constructor(){super();thread=this;}
     terminate(){this.stopped=true;}
     postMessage(data){if(data.type==='init')init=data;}
     receive(data){this.onmessage({data});this.dispatchEvent(new MessageEvent('message',{data}));}
   }
   const host=vm.runInNewContext(owner+'\n({setup,prepare})',{
     ...workerOwnerDeps,Worker:Thread,URL,performance,setTimeout,clearTimeout,structuredClone,
     withRandom:(_rng,fn)=>fn(),fields:x=>x??{},workerCustomRules:()=>({mutators:{speed:1}}),
     characterThrottleSlot:()=>null,cameraSample:()=>({}),NativeLevel:{workerTurfPack:()=>null},nativeStageBuild:{},
     createMailbox:()=>({close(){}}),createSmoother:()=>({settle(){}}),on:()=>()=>{},
     forwardMap:()=>({close(){}}),mirrorTargets:()=>()=>{},console:{warn(){}},
   },{filename:ownerPath});
   const a={pos:v(),vel:v(),team:0,weaponId:'shooter',hp:100,ink:100,alive:true,grounded:true,stats:{turf:0},intent:{fire:false}};
   const G={mode:'menu',time:0,nav:{},paint:{counts:[0,0],grid:new Uint8Array(8)},projectiles:{list:[]},
     level:{native:true,faces:[],layout:{id:'inkblot'}},camera:{position:v(),quaternion:{toArray:()=>[0,0,0,1]}},teamHex:[1,2]};
   const g=G.game={settings:{quality:'high',frameRate:60},profile:{weapon:'shooter'},mapDef:{id:'inkblot'},s3Clock:{ticks:0},rig:{yaw:0,pitch:0},
     input:{keys:new Set(),mouse:{left:false}},mobile:{touch:false},debug:{freeze(){g.frozen=true;},fire(x){g.input.mouse.left=x;}},
     R:{_w:384,_h:216,dynScale:1,q:{bloom:false},renderer:{shadowMap:{enabled:true},getPixelRatio:()=>1,domElement:{width:384,height:216}},setDynamicScale(s){this.dynScale=s;}},
     platform:{driver:{stop(){},frame(){calls++;g.s3Clock.ticks++;G.match.time-=1/60;if(calls===2)G.match.state='playing';a.intent.fire=g.input.mouse.left;}},
       syncProfiler(){this.profilerEnabled=this.profilerUrlOptIn;if(this.profilerEnabled)g._rangeFrameProbe={ready:Promise.resolve(true),dispose(){},report:()=>JSON.stringify({})};}},
     async startMatch(opts){
       const m={state:'intro',opts,mode:opts.mode,paused:false,actors:[a],local:a,time:opts.duration,events:[],setup(){a.pos.x=Math.random();}};
       const params=new URLSearchParams({matchWorker:p.arms[tag].worker?'1':'0',offlineProfileLab:'1'});
       const flow={current:()=>true};
       g.match=G.match=m;G.settings=g.settings;
       await startOffline.call(g,m,G,params,flow,api?Thread:undefined,host);
       if(api&&p.arms[tag].worker){
         // The production adapter discards its loading sentinel before real owner preparation.
         delete m._simulationOwner;
         if(!observe)g._iwABFixture.bindWorker=undefined;
         const ready=host.prepare(g,G,m,flow,'1');
         thread.receive({type:'boot'});
         assert.ok(init.offlineSetup,'actual configured INIT requires acknowledgement');
         thread.receive({type:'ready',...(ack?{offlineSetup:true}:{})});
         await ready;
         if(!ack)assert.equal(thread.stopped,true,'real refusal retires the owner before gameplay');
       }
       if(g.matchWorkerStats){
         g.matchWorkerStats.error=privateValue;
         g.matchWorkerStats.failureType=privateValue;
         if(untrusted)g.matchWorkerStats.failureStage=g.matchWorkerStats.failureReason=privateValue;
       }
       G.mode='match';
     }};
   globalThis.__G=G;
   const result=await runArm(p,tag);
   assert.doesNotMatch(JSON.stringify(result),new RegExp(privateValue));
   return {result,stats:g.matchWorkerStats,calls};
 }
 try{
   put('window',{parent:{},devicePixelRatio:1});
   put('location',{search:'?offlineProfileLab=1'});
   put('document',Object.assign(new EventTarget(),{hidden:false,baseURI:'https://fixture.invalid/_versions/'+'a'.repeat(64)+'/'}));
   put('__G',null);put('requestAnimationFrame',cb=>setImmediate(()=>cb(performance.now())));put('cancelAnimationFrame',clearImmediate);
   const off=await arm('A');
   assert.equal(off.result.status,'captured');assert.equal(off.result.context.worker,false);assert.equal(off.result.sampleCount,20);
   const noApi=await arm('B');
   assert.equal(noApi.stats.failureReason,'api-unavailable');
   assert.equal(noApi.result.reason,'worker-not-admitted:api-unavailable');
   assert.deepEqual(noApi.result.failure.workerFailure,{stage:'admission',reason:'api-unavailable'});
   assert.equal(noApi.result.failure.capturedFrames,0);
   const invalid=compare(p,off.result,noApi.result);
   assert.deepEqual(invalid.reasons,['B:worker-not-admitted:api-unavailable']);
   assert.equal(invalid.deltaBminusA,null);
   for(const observe of [false,true]){
     const denied=await arm('B',{api:true,observe});
     assert.equal(denied.stats.state,'fallback');assert.equal(denied.stats.failureReason,'offline-setup-unconfirmed');
     assert.equal(denied.result.reason,'worker-not-admitted:offline-setup-unconfirmed');
     assert.deepEqual(denied.result.failure.workerFailure,{stage:'accept-ready',reason:'offline-setup-unconfirmed'});
     assert.equal(denied.calls,0);
   }
   const admitted=await arm('B',{api:true,observe:false,ack:true});
   assert.equal(admitted.stats.state,'running');
   assert.equal(admitted.result.reason,'worker-ack-observer-unavailable');
   assert.equal(admitted.result.failure.workerFailure,null);
   assert.equal(admitted.result.failure.capturedFrames,0);
   const unknown=await arm('B',{untrusted:true});
   assert.equal(unknown.result.reason,'worker-not-admitted:fallback');
   assert.deepEqual(unknown.result.failure.workerFailure,{stage:null,reason:null});
 }finally{for(const [k,d] of prior){if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];}}
});
