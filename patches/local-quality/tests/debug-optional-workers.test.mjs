import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {reportWorkerCapabilities} from '../debug-worker-timeline.mjs';
import {adaptMuralAtlas} from '../mural-atlas-adapter.mjs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';

const read=rel=>readFileSync(new URL(rel,import.meta.url),'utf8');
const once=(source,pin,insert)=>{assert.equal(source.split(pin).length,2);return source.replace(pin,insert);};
function capture(){
 let time=1,id=0;
 const rows=[],caps=[],sink={captureEpoch:0,now:()=>++time,nextId:k=>k+ ++id,record:r=>rows.push(r),capability:(key,row)=>caps.push([key,row])};
 const env={__inkwaveDebugTimeline:sink};
 reportWorkerCapabilities(sink,env);
 return {sink,rows,caps,env};
}
test('optional worker queues are lifecycle spans, may be unavailable locally, and no payload can escape',()=>{
 const {sink,rows,caps}=capture();
 const x=sink.ownedWorker('service-cache');
 const req={session:'private-cookie',source:'https://example.invalid/?token=foobar'};
 x.sent(req,64);
 assert.equal(req._iwProbe,1);
 x.reply({_iwWorkerMs:11,secret:req},128);
 assert(rows.every(r=>r.execution===false&&!r.partition));
 assert.equal(rows.find(r=>r.domain==='worker').durationMs,11);
 assert.equal(rows.find(r=>r.domain==='worker').clock,null);
 assert.doesNotMatch(JSON.stringify(rows),/private-cookie|example\.invalid|foobar/);
 const grain=sink.ownedWorker('audio-grain');grain.sent({});
 grain.reply({_iwWorkerMs:4},12,'ok',false);
 assert.equal(rows.at(-1).execution,true);
 const stage=sink.ownedWorker('native-source');stage.sent({});
 stage.reply({_iwWorkerMs:50,_iwConvertMs:5,_iwPackMs:8},20);
 assert.deepEqual(rows.filter(r=>r.taskId==='own3'&&r.domain==='worker').map(r=>[r.durationMs,r.execution]),[[50,false],[5,true],[8,true]]);
 assert(caps.some(([k,v])=>k==='worker:service-background'&&v.status==='unavailable'));
});
test('low-rate audio sends and receipt cap/reset; no old capture record',()=>{
 const {sink,rows}=capture();
 const first=sink.ownedWorker('audio-render');
 first.sent({});
 for(let i=0;i<15;i++)assert.equal(sink.ownedWorker('audio-render'),null);
 assert(sink.ownedWorker('audio-render'));
 sink.captureEpoch++;
 const before=rows.length;first.reply({_iwWorkerMs:7},100);
 assert.equal(rows.length,before);
 assert(sink.ownedWorker('audio-render'));
 const pending=sink.ownedWorker('audio-grain');pending.sent({});
 for(let i=0;i<40;i++)pending.reply({_iwWorkerMs:2},4,'ok',false);
 assert.equal(rows.filter(r=>r.kind==='owned-worker-handler-to-reply').length,16);
});
function workerCode(source,globals){
 let nowReads=0;const replies=[];
 const self={postMessage:(payload,transfers)=>replies.push(structuredClone(payload,transfers?{transfer:transfers}:undefined))};
 vm.runInNewContext(source.replace(/^import .*;$/gm,''),{self,performance:{now:()=>++nowReads},...globals});
 return {send:data=>self.onmessage({data}),get nowReads(){return nowReads;},replies};
}
test('emitted wave owner asks the same job once; worker returns identical pixels and no clocks when off',async()=>{
 const location='src/world/wave-worker.js';
 const blob=read('../../../inkwave-public/'+location),emitted=adaptMuralAtlas(location,blob,once);
 const demo=workerCode(emitted,{makeWaveData:()=>Uint8Array.of(1,2,3)});
 demo.send({size:256,seed:11});assert.equal(demo.nowReads,0);
 demo.send({size:256,seed:11,_iwProbe:1});assert.equal(demo.nowReads,2);
 assert.equal(demo.replies[1]._iwWorkerMs,1);delete demo.replies[1]._iwWorkerMs;
 assert.deepEqual(demo.replies[0],demo.replies[1]);
 const {env,rows}=capture(),requests=[];
 const ownerPath='src/world/wave-prewarm.js';
 const owner=adaptMuralAtlas(ownerPath,read('../../../inkwave-public/'+ownerPath),once)
   .replace('export function','function').replace('import.meta.url',JSON.stringify('https://valid.invalid/wave'));
 const sandbox={...env,setTimeout,clearTimeout,ArrayBuffer,Uint8Array,URL};
 const run=vm.runInNewContext(owner+'\nprewarmWaveTexture',sandbox);
 for(let i=0;i<2;i++){
  if(i===1)delete sandbox.__inkwaveDebugTimeline;
  const out=await run({workerFactory:()=>({
    postMessage(request){requests.push(request);this.onmessage({data:{size:256,seed:11,buffer:new ArrayBuffer(262144),...request._iwProbe?{_iwWorkerMs:2}:{}}});},terminate(){},
  })});
  assert.equal(out.byteLength,262144);
 }
 assert.equal(requests[0]._iwProbe,1);assert.equal(requests[1]._iwProbe,undefined);
 assert.equal(rows.find(r=>r.kind==='owned-worker-handler-to-reply').durationMs,2);
});
test('DSP worker telemetry is inert for untouched requests; no PCM algorithms are run by test',()=>{
 const base='../../splatoon3/runtime/audio/';
 const specs=[
  ['render-worker.mjs',{WEAPON_AUDIO:{a:{}},KIT_AUDIO:{},renderSound:()=>new Float32Array(1)},{id:'a',key:'not logged',sampleRate:24000}],
  ['grain-worker.mjs',{TEX:{a:1},renderTexturePCM:()=>new Float32Array(1)},{sampleRate:24000,generation:1,kinds:['a']}],
  ['reverb-worker.mjs',{renderReverbPair:()=>[[new Float32Array(1),new Float32Array(1)]]},{sampleRate:24000,generation:1}],
  ['pitch-preserving-charge-worker.mjs',{stretchChargerPCM:()=>[new Float32Array(1)]},{key:'not logged',serial:1,sampleRate:24000}],
 ];
 for(const [file,stubs,request] of specs){
  const worker=workerCode(read(base+file),stubs);
  worker.send(request);assert.equal(worker.nowReads,0,file);
  worker.send({...request,_iwProbe:1});assert.equal(worker.nowReads,2,file);
  assert.equal(worker.replies[1]._iwWorkerMs,1,file);delete worker.replies[1]._iwWorkerMs;
  assert.deepEqual(worker.replies[1],worker.replies[0],file);
 }
});
test('cache lifespan is the actual owned event, opt-in adds only a number and no second message',async()=>{
 const text=read('../../loading-cache/sw.js');
 const code=text.slice(text.lastIndexOf("self.addEventListener('message'"));
 let handler,n=0,scans=0;
 vm.runInNewContext(code,{
  self:{addEventListener(_,fn){handler=fn;}},BUILD:{revision:'not copied'},complete:async()=>{scans++;return true;},performance:{now:()=>++n}
 });
 for(let i=0;i<2;i++){
  let promise,r;
  handler({waitUntil(x){promise=x;},data:{type:'INKWAVE_CACHE_STATUS',...(i?{_iwProbe:1}:{})},
    ports:[{postMessage(value){assert.equal(r,undefined);r=value;}}]});
  await promise;assert.equal(r.offlineReady,true);
  assert.equal(r._iwWorkerMs,i?1:undefined);
 }
 assert.equal(scans,2);assert.equal(n,2);
});
test('audio clock adds an exactly-once receipt to opt-in validation; it never starts the interval at 0',()=>{
 const path='src/audio/music.js';
 const amended=adaptBuildSource(path,read('../../../inkwave-public/'+path));
 const clause=amended.split("const src = 'let id=0;").at(-1).split("';")[0];
 assert.match(clause,/_iwClockAck/);
 const rows=[];let now=0,timers=0;
 const worker=vm.createContext({clearInterval(){},setInterval(){timers++;},postMessage:r=>rows.push(r),
  performance:{now:()=>++now},onmessage:null});
 vm.runInContext('let id=0;'+clause,worker);
 worker.onmessage({data:0});assert.equal(rows.length,0);assert.equal(now,0);
 worker.onmessage({data:{interval:0,_iwProbe:1}});assert.equal(rows.length,1);
 assert.equal(rows[0]._iwWorkerMs,1);assert.equal(timers,0);
});

test('KTX2 observes only real transcodes on the owning pool, with the original request, promise and buffers',async()=>{
 const source=read('../../native-stages/runtime/native-load.mjs');
 const snippet=source.slice(source.indexOf('let probedTexturePools;'),source.indexOf('function parseKtxTexture'));
 const c=capture();
 let calls=0,lastPromise;
 const pool={
  postMessage(request,transfer){
   calls++;assert.equal(this,pool);assert.equal(request.buffer,transfer[0]);
   assert.equal(request._iwProbe,undefined,'vendor message remains unchanged');
   return lastPromise=Promise.resolve({data:{type:request.type}});
  }
 };
 const install=vm.runInNewContext(snippet+'\nobserveNativeTexturePool',c.env);
 const original=pool.postMessage;
 install({workerPool:pool});install({workerPool:pool});
 assert.notEqual(pool.postMessage,original);
 const data=new ArrayBuffer(27);
 const one=pool.postMessage({type:'transcode',buffer:data},[data]);assert.equal(one,lastPromise);await one;
 await pool.postMessage({type:'init',buffer:data},[data]);
 const count=c.rows.length;
 await pool.postMessage({type:'transcode',buffer:data},[data]); // first of each sixteen only
 delete c.env.__inkwaveDebugTimeline;
 await pool.postMessage({type:'transcode',buffer:data},[data]);
 assert.equal(calls,4);assert.equal(c.rows.length,count);
 assert.match(c.rows.find(r=>r.kind==='owned-worker-request-admission').evidence,/bytes=27/);
 assert.match(c.rows.find(r=>r.kind==='owned-worker-request-to-handler').evidence,/not exposed/);
 assert(c.rows.every(r=>r.domain==='main'&&r.execution===false));
});
