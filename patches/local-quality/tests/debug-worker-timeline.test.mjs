import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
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
});
function setup() {
  let t=1000;
  const events=[],calibrations=[],states=[],pings=[];
  const sink={record: e=>events.push(e),clock: (id,info)=>calibrations.push([id,info]),
    capability: (k,v)=>states.push([k,v])};
  const trace=createMatchWorkerTimeline(sink,{now:()=>t,timeOrigin:50_000,stride:1});
  const time=v=>t=v;
  const send=(id,sentAt,{clone=false,packet={id}}={})=>{
    time(sentAt);
    trace.dispatch(packet,[new ArrayBuffer(40)],{begin:sentAt-4,queued:sentAt-3,
      ...(clone?{cloneStart:sentAt-2,cloneEnd:sentAt-1}:{})},
    ()=>time(sentAt+1),p=>pings.push(p));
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
  return {trace, events,calibrations,states,pings,time,send,ackPing,reply};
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
  const p2=h.send(2,2000);assert.equal(h.pings.length,1);
  h.ackPing(2010,1904,1906);assert(h.reply(2,p2,2000));
  const p3=h.send(3,3000);assert.equal(h.pings.length,2);
  h.ackPing(3010,2906,2908);assert(h.reply(3,p3,3000));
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

test('real Worker frame/handler preserve reply/step order byte for byte; off sends no probe and reads no timer', async () => {
  const code=readFileSync(new URL('../../splatoon3/runtime/match-simulation.mjs',import.meta.url),'utf8');
  const frame=code.slice(code.indexOf('function frame('),code.indexOf('export function listen()'));
  const listen=code.slice(code.indexOf('export function listen()')).replace('export function','function');
  const experiment=async enabled=>{
    const calls=[], replies=[];let clocks=0;
    const G={match:{state:'playing'},paint:{_workerDirty:new Set()}};
    const self={postMessage(data,transfer){replies.push(structuredClone(data,transfer ? {transfer}:undefined));}};
    const result=vm.runInNewContext(frame+listen+'\nlisten()',{
      G, self, performance:{timeOrigin:50_000,now:()=>++clocks},
      beginAtlas:()=>calls.push('atlas'), step:(packet,hidden)=>calls.push([packet.id,hidden]),
      resetAtlas:()=>calls.push('reset'), proof:()=>[true,'playing',6.5,true],m:new Map(),
      deadline:null,events:[],wakes:new Set()
    });
    assert.equal(result,undefined);
    const d={type:'steps', frames:[{id:1,count:2,random:[]},{id:2,count:1,random:[]} ]};
    if(enabled)d.timelineTag='sample';
    await self.onmessage({data:d});
    const snapshot=replies.at(-1);const instrumentation=snapshot.workerTimeline;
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
