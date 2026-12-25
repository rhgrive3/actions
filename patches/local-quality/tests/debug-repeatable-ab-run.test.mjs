import test from 'node:test';
import assert from 'node:assert/strict';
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
