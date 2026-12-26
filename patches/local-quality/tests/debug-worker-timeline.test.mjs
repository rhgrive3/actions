import { snapshotWorkerWorldModels } from '../../splatoon3/runtime/match-world-models.mjs';
import { snapshotWeaponCanopies } from '../../splatoon3/runtime/match-weapon-view.mjs';
import { specialGaugeFraction } from '../../splatoon3/runtime/storm-effects.mjs';
import { snapshotFlyingEffects } from '../../splatoon3/runtime/match-flying-view.mjs';
import { dirtyCells, fields } from '../../splatoon3/runtime/match-bridge.mjs';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createDebugTimeline,packTimelineForCopy,expandTimelineEvents} from '../debug-common-timeline.mjs';
import {createFrameTimingProbe} from '../range-frame-profiler.mjs';
import {createMailbox} from '../../splatoon3/runtime/match-bridge.mjs';
import { workerClockAnchor, workerClockFit, createMatchWorkerTimeline, reportWorkerCapabilities } from '../debug-worker-timeline.mjs';

test('repeat asymmetric ping anchors bound clock offset, one possible ping is not alignment', () => {
  // Worker performance.now() is main now - 100. Unequal transport per leg.
  const a=workerClockAnchor(1000,1012,903,904,50_000,50_100);
  const b=workerClockAnchor(2000,2009,1907,1908,50_000,50_100);
  assert.equal(workerClockFit([a],2010),null);
  const pair=workerClockFit([a,b],2010);
  assert.equal(pair.samples,2);
  assert(pair.offsetMs-pair.errorMs<=100 && pair.offsetMs+pair.errorMs>=100);
  assert.equal(workerClockFit([a,b],20_000),null,'not stale calibration');
  assert.equal(workerClockFit([a,{...b,lower:500,upper:501}],2010),null,'contradiction');
  assert.equal(workerClockFit([a,{...b,base:b.base+0.1}],2010),null,'clock discontinuity');
  assert.equal(workerClockAnchor(1,250,2,3,1,1),null,'false precision on slow delivery');
  assert.equal(workerClockAnchor(1,2,5,9,1,1),null,'impossible service duration');
  assert.equal(workerClockAnchor(1,2,1,2,undefined,1),null,'origin unavailable');
  assert.equal(workerClockAnchor(11100,11100,11000,11000,50_000,50_080),null,'clock collapsed inside a reported roundtrip');
  assert.equal(workerClockAnchor(11100,11105,11001,11002,50_000,50_080),null,'inconsistent exposed time origins');
  const coarse=[workerClockAnchor(1000,1020,900,920,2500,2600),workerClockAnchor(1200,1220,1100,1120,2500,2600)];
  assert(coarse.every(Boolean),'individually timestamp windows look precise');
  assert.equal(workerClockFit(coarse,1220),null,'coarse clocks must not claim 100±1 ms, which could exclude true 106.7 ms');
});
function setup() {
  let t=1000;
  const events=[],calibrations=[],states=[],pings=[];
  const sink={record: e=>events.push(e),clock: (id,info)=>calibrations.push([id,info]),
    capability: (k,v)=>states.push([k,v])};
  const trace=createMatchWorkerTimeline(sink,{now:()=>t,timeOrigin:50_000,stride:1});
  const time=v=>t=v;
  const idlePing=(at,bootstrap=false)=>{time(at);trace.calibrate(message=>pings.push(message),bootstrap);};
  const send=(id,sentAt,{clone=false,packet={id}}={})=>{
    time(sentAt);
    trace.dispatch(packet,[new ArrayBuffer(40)],{begin:sentAt-4,queued:sentAt-3,
      ...(clone?{cloneStart:sentAt-2,cloneEnd:sentAt-1}:{})},
    ()=>time(sentAt+1));
    return packet.timelineTag;
  };
  const ackPing=(received,workerEnter,workerPost,origin=50_100)=>trace.clockReply(
    {id:pings.at(-1).id,origin,rx:workerEnter,tx:workerPost},received);
  const reply=(id, token, sentAt,extra={},delay=13)=>{
    const data={id,first:id,count:1,cells:new Uint8Array(new ArrayBuffer(40),0,16),
      atlas:new Float32Array(new ArrayBuffer(80),0,10),deadline:{cells:new Uint8Array(5)},
      workerTimeline:{token,origin:50_100,enter:sentAt-97,stepped:sentAt-95,post:sentAt-93,replacementBytes:80,...extra}};
    return trace.receive(data,sentAt+delay,sentAt+delay+1);
  };
  return {trace,events,calibrations,states,pings,time,send,idlePing,ackPing,reply,snapshot:()=>sink.matchWorkerTelemetry()};
}
test('mailbox/clone, transfer capacity, Worker service and local apply/ACK stay distinct', () => {
  const h=setup(), p=h.send(1,1000,{clone:true});
  const row=h.reply(1,p,1000);
  h.trace.present(row,1014,1017);h.trace.ack(row,1017,1018);
  const get=k=>h.events.find(e=>e.kind===k);
  assert.equal(get('worker-mailbox-js-clone').end-get('worker-mailbox-js-clone').start,1);
  assert.equal(get('worker-main-post-api').end-get('worker-main-post-api').start,1);
  assert.match(get('worker-main-post-api').evidence,/CapacityBytes=40/);
  assert.match(get('worker-pack-reply').evidence,/CapacityBytes=120; paintViewBytes=56; clonedDeadlineViewBytes=5; finalReplacementBytes=80/);
  assert.equal(get('worker-simulate').end-get('worker-simulate').start,2);
  assert.equal(get('worker-simulate').execution,true);
  assert.equal(get('worker-mailbox-wait').execution,false);
  assert.equal(get('worker-main-apply').track,'main');
  assert.equal(get('worker-main-apply').partition,'outside');
  assert.equal(get('worker-main-apply').end-get('worker-main-apply').start,3);
  assert.equal(get('worker-mailbox-local-ack').end-get('worker-mailbox-local-ack').start,1);
  assert.equal(h.events.some(e=>e.kind.includes('delivery')),false);
  assert.equal(h.calibrations.length,0);
  assert.equal(h.reply(1,p,1000),null,'duplicate receipt ignored');
});
test('controlled delays map only repeat-anchored data; reject wrong clock and sequence',()=>{
  const h=setup();
  assert(h.reply(1,h.send(1,1000),1000));assert.deepEqual(h.pings,[]);
  h.idlePing(1100);assert.equal(h.pings.length,1);h.ackPing(1110,1004,1006);
  h.idlePing(1111,true);assert.equal(h.pings.length,2);h.ackPing(1121,1017,1019);
  const p3=h.send(3,3000);
  assert.equal(h.pings.length,2,'busy dispatch never contributes an extra ping');
  assert(h.reply(3,p3,3000));
  assert.equal(h.calibrations.length,1);
  const out=h.events.filter(e=>e.kind==='worker-outbound-delivery');
  const inbound=h.events.filter(e=>e.kind==='worker-inbound-delivery');
  assert.equal(out.length,1);assert.equal(inbound.length,1);
  assert.equal(out[0].basis,'estimated');
  assert(out[0].uncertaintyMs>0);
  const aligned=h.events.filter(e=>e.taskId===out[0].taskId);
  assert(aligned.find(e=>e.kind==='worker-simulate').after.includes(aligned.find(e=>e.kind==='worker-main-dispatch-entry').id));
  assert(aligned.find(e=>e.kind==='worker-main-event-data-api').after.includes(aligned.find(e=>e.kind==='worker-pack-reply').id));
  const p4=h.send(4,4000);assert(h.reply(4,p4,4000,{origin:50_101}));
  assert.equal(h.calibrations.length,1,'wrong epoch keeps durations local');
  const p5=h.send(5,5000);assert.equal(h.reply(6,p5,5000),null);
  assert.equal(h.reply(5,p5,5000),null,'bad ID consumes inert debug token only');
  const p6=h.send(6,6000);
  // Each endpoint can map into the measured RTT under a *different* feasible
  // offset, but no single offset maps 14 ms of Worker service within 10 ms.
  assert(h.reply(6,p6,6000,{enter:5898,stepped:5904,post:5912},10));
  assert.equal(h.calibrations.length,1,'reject impossible whole Worker interval');
  const health=h.snapshot();
  assert.equal(health.lastAlignment,'worker-service-exceeds-round-trip');
  assert.equal(health.last.deliveryUnassignedMs,null);
  assert.equal(health.last.workerServiceMs,14);
  assert(health.counts.invalidSamples>=1);
  const lastSim=h.events.filter(e=>e.kind==='worker-simulate').at(-1);
  assert.match(lastSim.clock,/:unaligned$/);assert.equal(lastSim.end-lastSim.start,6);
  h.trace.close();assert.equal(h.trace.awaiting,false);
  assert.equal(h.trace.wants(7),false);
});
test('bounded pending telemetry, SAB support is not inferred match use or actual clone latency',()=>{
  const h=setup();
  for(let id=1;id<=11;id++)h.send(id,1000+id);
  assert.equal(h.reply(1,'nonexistent',1001),null);
  h.trace.close();assert.equal(h.trace.awaiting,false);
  const fields=[];
  reportWorkerCapabilities({capability:(k,v)=>fields.push([k,v])},{SharedArrayBuffer:class{},crossOriginIsolated:true});
  assert.match(fields.find(([k])=>k==='worker:shared-memory')[1].reason,/transferred ArrayBuffers/);
  assert.equal(fields.find(([k])=>k==='worker:engine-delivery-breakdown')[1].status,'unavailable');
});

const readMatchRuntime = file =>
  readFileSync(new URL('../../splatoon3/runtime/' + file, import.meta.url), 'utf8');
const plainRuntime = code => code.replace(/^import [^;]+;\n/gm, '').replace(/^export /gm, '');

function runMatchWorkerListener(worker, code, env) {
  // The handler is extracted from the real Worker, so its new boot side effect
  // needs the real rule installer as well. The existing simulation/timer probes
  // are synthetic, but the installer and its rules run in each separate realm.
  const installerPath = worker.match(/^import \{ installCustomMatch \} from '\.\/((?:custom-match|custom-match-install)\.mjs)';$/m)?.[1];
  assert.ok(installerPath, 'Worker rule installer import');
  const owner = readMatchRuntime(installerPath);
  // The standalone owner has no screen code. Also support the prior combined
  // source while comparing the fixture against the failing revision.
  const screen = owner.indexOf('// ---------------------------------------------------------------- settings UI');
  const installer = plainRuntime(owner.slice(0, screen < 0 ? owner.length : screen)
    .replace(/^export \* from [^;]+;\n/gm, ''));
  const gear = readMatchRuntime('gear.mjs').match(
    /^const gearFinalizers = new Set\(\);\n[^]*?^export function addGearFinalizer[^\n]+/m)?.[0];
  assert.ok(gear, 'actual gear finalizer registration');
  return vm.runInNewContext([
    'const { installCustomMatch, gearFinalizers } = (() => {',
    plainRuntime(readMatchRuntime('custom-match-rules.mjs')),
    plainRuntime(gear),
    installer,
    'return { installCustomMatch, gearFinalizers }; })();',
    `class Match { setup() { this.actors = []; } }
class Projectiles { applyHit(_attacker, _victim, damage) { return damage; } }
const WEAPONS = {}, initialRules = new WeakMap();
G.projectiles = Object.assign(new Projectiles(), { inkFlight: { time: 0 }, list: [], bombs: [] });`,
    code,
    `listen();
const selected = new Match();
initialRules.set(selected, { mutators: { damage: 2 } });
selected.setup();
if (selected.s3Custom?.mutators.damage !== 2 ||
    G.projectiles.applyHit(null, null, 3) !== 6 || gearFinalizers.size !== 1)
  throw Error('match timeline fixture did not install the actual Worker rules');`,
  ].join('\n'), env);
}

test('real Worker frame/handler preserve reply/step order byte for byte; off sends no probe and reads no timer', async () => {
  const code=readFileSync(new URL('../../splatoon3/runtime/match-simulation.mjs',import.meta.url),'utf8');
  const frame=code.slice(code.indexOf('function frame('),code.indexOf('export function listen()'));
  const listen=code.slice(code.indexOf('export function listen()')).replace('export function','function');
  const experiment=async enabled=>{
    const calls=[], replies=[];let clocks=0;
    const G={ game:{}, match:{state:'playing',actors:[],local:{team:0}}, paint:{_workerDirty:new Set(),grid:new Uint8Array(),counts:[0,0]}, input:{}, rig:{} };
    const self={postMessage(data,transfer){replies.push(structuredClone(data,transfer ? {transfer}:undefined));}};
    const result=runMatchWorkerListener(code,frame+listen,{
      G, self, performance:{timeOrigin:50_000,now:()=>++clocks},
      beginAtlas:()=>calls.push('atlas'), step:(packet,hidden)=>calls.push([packet.id,hidden]),
      resetAtlas:()=>calls.push('reset'), finishAtlas:()=>new Float64Array(), verify:false, dirtyCells, fields, snapshotWeaponCanopies, specialGaugeFraction, snapshotFlyingEffects, snapshotWorkerWorldModels, shotId:p=>p.id,
      deadline:null,events:[],wakes:new Set()
    });
    assert.equal(result,undefined);
    const d={type:'steps', frames:[{id:1,count:2},{id:2,count:1}]};
    if(enabled)d.timelineTag='sample';
    await self.onmessage({data:d});
    const snapshot=replies.at(-1);assert.equal(snapshot.type,'frame',snapshot.message);const instrumentation=snapshot.workerTimeline;
    delete snapshot.workerTimeline;
    return {calls,replies,clocks,instrumentation,self};
  };
  const off=await experiment(false),on=await experiment(true);
  assert.equal(off.clocks,0);
  assert.equal(off.instrumentation,undefined);
  assert.equal(on.clocks,3,'only sampled Worker frame entry, sim finish and pre-post');
  assert.deepEqual(off.calls,on.calls);
  assert.deepEqual(off.replies,on.replies);
  await on.self.onmessage({data:{type:'debug-match-clock',id:'once'}});
  assert.equal(on.replies.at(-1).type,'debug-match-clock-ack');
  assert.equal(on.replies.at(-1).id,'once');
});


test('actual Match Worker replies: historical calibration can outlive all aligned records; heavy tail explains its own unplaced spans', async () => {
  const code=readFileSync(new URL('../../splatoon3/runtime/match-simulation.mjs',import.meta.url),'utf8');
  const entry=code.slice(code.indexOf('function frame(')).replace('export function','function');
  const base=120088.5,tm0=1_700_000_000_000;
  let main=121000,worker=main-base,reads=0,response,physics=36,assembly=4;
  const G={ game:{}, match:{state:'playing',actors:[],local:{team:0}}, paint:{_workerDirty:new Set(),grid:new Uint8Array(),counts:[0,0]}, input:{}, rig:{} };
  const self={postMessage(message,transfer){response=structuredClone(message,transfer?{transfer}:undefined);}};
  runMatchWorkerListener(code,entry,{
    G,self,performance:{timeOrigin:tm0+base,now:()=>{reads++;return worker;}},
    beginAtlas(){},step(){worker+=physics;},finishAtlas(){worker+=assembly;return new Float64Array();}, verify:false, dirtyCells, fields, snapshotWeaponCanopies, specialGaugeFraction, snapshotFlyingEffects, snapshotWorkerWorldModels, shotId:p=>p.id,
    resetAtlas(){},deadline:null,events:[],wakes:new Set()
  });
  assert.equal(response.type,'boot');assert.equal(reads,0);
  const sink=createDebugTimeline({now:()=>main,eventLimit:64,frameLimit:16});
  const tracer=createMatchWorkerTimeline(sink,{now:()=>main,timeOrigin:tm0,stride:1});
  async function ping(at,bootstrap=false){
    main=at;tracer.calibrate(message=>{response=message;},bootstrap);
    const request=response;assert.equal(request.type,'debug-match-clock');
    worker=at+1-base;
    await self.onmessage({data:request});main=at+2;
    assert.equal(response.type,'debug-match-clock-ack');
    assert.equal(tracer.clockReply(response,main),true);
  }
  async function envelope(id,at,outbound,inbound,lead=0){
    main=at;const packet={type:'steps',frames:[{id,count:1}]};
    tracer.dispatch(packet,[],{begin:at-lead-1,queued:at-lead},()=>{});
    worker=at+outbound-base;await self.onmessage({data:packet});
    assert.equal(response.type,'frame',response.message);assert.equal(response.id,id);
    // Simulated transport/scheduling is causal; Worker timing fields come
    // from the actual production handler, never a handwritten result.
    main=worker+base+inbound;
    const row=tracer.receive(response,main,main);
    assert(row);tracer.present(row,main,main+1);tracer.ack(row,main+1,main+2);
    return sink.report();
  }
  await ping(121000);await ping(121003,true);
  const aligned=await envelope(1,121010,1,1);
  assert.equal(aligned.coverage.lanes.worker.mainPlaced,2);
  assert.equal(Object.values(aligned.clocks)[0].offsetMs,120088.5);
  for(let i=0;i<68;i++)sink.record({id:'busy:'+i,domain:'main',track:'main',kind:'busy',clock:'main',basis:'measured',start:122000+i,end:122000+i});
  for(let i=0;i<5;i++)await envelope(i+2,141000+i*650,201,200,169);
  const tail=sink.report(),health=sink.matchWorkerTelemetry();
  assert.equal(tail.coverage.lanes.worker.mainPlaced,0);
  assert.equal(tail.coverage.lanes.worker.records,10);
  assert(Object.keys(tail.clocks).some(id=>id.endsWith(':realm')),'registry is historical');
  const unpacked=expandTimelineEvents(packTimelineForCopy(tail));
  assert(unpacked.events.filter(r=>r.domain==='worker').every(r=>r.clock.endsWith(':unaligned')));
  assert.equal(health.counts.alignedReceipts,1);
  assert.equal(health.counts.locallyTimedOnly,5);
  assert.equal(health.last.roundTripMs,441);
  assert.equal(health.last.enqueueToHandlerMs,610);
  assert.equal(health.last.workerServiceMs,40);
  assert.deepEqual(health.summary.workerServiceMs,
    {samples:6,count:6,meanMs:40,p50Ms:40,p95Ms:40,p99Ms:40,maxMs:40,cumulativeMs:240});
  assert.equal(health.last.deliveryUnassignedMs,401);
  assert.equal(health.last.localAckWorkMs,1);
  assert.equal(health.lastAlignment,'insufficient-fresh-bounds');
  assert.deepEqual(tail.parallel.observedPairs,[]);
  // Distinct slow envelopes with opposite delayed legs can bound the offset
  // even when neither envelope's RTT is individually short. No active ping.
  await envelope(7,160000,1,400);
  const recovered=await envelope(8,160700,400,1);
  assert(recovered.coverage.lanes.worker.mainPlaced>=2);
  assert.equal(sink.matchWorkerTelemetry().lastAlignment,'aligned');
  assert.equal(sink.matchWorkerTelemetry().counts.sentPings,2);
});


test('actual Copy retains the bounded match Worker summary; resetting excludes old receipts and an already-open nest',async()=>{
 const game={_frame(){}}, env={performance:{timeOrigin:50000}}, now=()=>t;
 let t=1000;
 const profile=createFrameTimingProbe({game,env,now});
 await profile.ready;
 const send=probe=>{const packet={id:1};
   probe.dispatch(packet,[],{begin:t-1,queued:t},()=>{});
   return packet.timelineTag;};
 let trace=game._iwDebugTimeline.createMatchWorker();
 const reply=(probe,token)=>probe.receive({id:1,count:1,workerTimeline:{token,origin:50100,enter:t-99,stepped:t-97,post:t-96}},t+8,t+8);
 const a=reply(trace,send(trace));
 const ack=trace.beginAck(a);t+=1;trace.ack(a,ack,t);
 const r=JSON.parse(profile.report()).commonTimeline;
 assert.equal(r.workerTransport.last.workerSimulationMs,2);
 assert.equal(r.workerTransport.last.deliveryUnassignedMs,5);
 assert.equal(r.workerTransport.counts.sampledReceipts,1);
 const pending=send(trace);
 profile.reset();
 assert.equal(reply(trace,pending),null);
 assert.equal(JSON.parse(profile.report()).commonTimeline.workerTransport,null);
 trace=game._iwDebugTimeline.createMatchWorker();
 const fresh=JSON.parse(profile.report()).commonTimeline.workerTransport;
 assert.equal(fresh.counts.sampledReceipts,0);
 assert.deepEqual(fresh.summary.deliveryUnassignedMs,
  {samples:0,count:0,meanMs:null,p50Ms:null,p95Ms:null,p99Ms:null,maxMs:null,cumulativeMs:null});
 profile.dispose();
});


test('the real mailbox can tag a later packet; its delay does not replace oldest-batch age',()=>{
  let t=0,message;
  const sink=createDebugTimeline({now:()=>t});
  const trace=createMatchWorkerTimeline(sink,{now:()=>t,timeOrigin:500,stride:16});
  const timing=new Map(),batch=sink.beginFrame(0);
  t=2;sink.endFrame(batch);
  const mailbox=createMailbox((pack,buffers)=>{
    const sampled=pack.frames.find(f=>timing.has(f.id)&&trace.wants(f.id));
    if(!sampled)return;
    const stamp=timing.get(sampled.id);
    stamp.oldestQueued=timing.get(pack.frames[0].id).queued;
    trace.dispatch(pack,buffers,stamp,()=>{message=structuredClone(pack);t=31;});
  });
  for(let id=1;id<=13;id++){
    mailbox.put({id,count:1});
    if(id<12)mailbox.complete(id,id,[]);
  }
  t=5;timing.set(14,{queued:t});mailbox.put({id:14,count:1});
  t=10;timing.set(15,{queued:t});mailbox.put({id:15,count:1});
  t=20;timing.set(16,{begin:17,queued:t});
  mailbox.put({id:16,count:1},frame=>{
    const stamp=timing.get(16);stamp.cloneStart=t;
    const copy=structuredClone(frame);t=22;stamp.cloneEnd=t;return copy;
  });
  t=30;mailbox.complete(12,12,[]);
  assert.deepEqual(message.frames.map(f=>f.id),[14,15,16]);
  assert.equal(t,31);
  t=61;trace.receive({first:14,id:16,count:3,workerTimeline:{
    token:message.timelineTag,origin:500,enter:35,stepped:46,post:52}},60,61);
  t=64;sink.beginFrame(64);
  const receipt=expandTimelineEvents(JSON.parse(JSON.stringify(packTimelineForCopy(sink.report()))));
  const summary=sink.matchWorkerTelemetry().last;
  const event=kind=>receipt.events.find(e=>e.kind===kind);
  const early=event('worker-batch-enqueue-to-dispatch'), later=event('worker-mailbox-wait');
  assert.deepEqual([summary.mailboxMs,summary.sampledPacketMailboxMs,summary.enqueueToHandlerMs],[25,8,55]);
  assert.deepEqual([early.start,early.end,early.ms,early.execution,early.partition],[5,30,25,false,'wait']);
  assert.deepEqual([later.start,later.end,later.ms,later.execution,later.partition],[22,30,8,false,'wait']);
  assert.ok(event('worker-main-dispatch-entry').after.includes(later.id));
  assert.ok(!event('worker-main-dispatch-entry').after.includes(early.id),'do not add the overlapping oldest age to a tagged packet chain');
  assert.equal(receipt.budgets[0].outsideCallbackWallMs,7,'only admission, clone, post and receipt access count as outside main work');
  assert.equal(receipt.budgets[0].confirmedWaitMs,null);
  assert.equal(receipt.accounting.maxAbsBalanceErrorMs,0);
  mailbox.close();
});

test('zero mailbox wait is measured; contradictory oldest input does not affect tagged wait',()=>{
  for(const [older,batched] of [[undefined,false],[101,false],[undefined,true]]){
    let t=100;
    const sink=createDebugTimeline({now:()=>t});
    const trace=createMatchWorkerTimeline(sink,{now:()=>t,timeOrigin:500});
    const m=batched?{frames:[{id:15},{id:16}]}:{id:16};
    trace.dispatch(m,[],{begin:98,queued:100,oldestQueued:older},()=>{});
    t=112;trace.receive({first:batched?15:16,id:16,count:batched?2:1,workerTimeline:{
      token:m.timelineTag,origin:500,enter:102,stepped:105,post:109}},110,112);
    const row=sink.matchWorkerTelemetry().last;
    assert.equal(row.sampledPacketMailboxMs,0);
    const batchAgeKnown=!batched&&older===undefined;
    assert.equal(row.mailboxMs,batchAgeKnown?0:null);
    assert.equal(row.enqueueToHandlerMs,batchAgeKnown?10:null);
    assert.equal(sink.report().events.some(x=>x.kind==='worker-batch-enqueue-to-dispatch'),batchAgeKnown);
  }
});
