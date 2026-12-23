import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {
  admitWorkerTurfPack, noteRestoredTurfPack, rememberTurfPack,
  takeTurfPack, usedTurfPack, workerTurfPack, TURF_PACK_SCHEMA,
} from '../runtime/turf-precompute.mjs';

const rawPack = TURF_PACK_SCHEMA === 2 ? [3, 1, 1, 0, 0] : [3, 1];
const packed = Uint8Array.from(rawPack), sourceSha256 = 'a'.repeat(64), stageSha256 = 'b'.repeat(64);
const spec = {
  schema:TURF_PACK_SCHEMA, ...(TURF_PACK_SCHEMA === 2 ? { planes:1 } : {}), id:'reviewed', stageSha256, sourceStageSha256:stageSha256, rulesSha256:'c'.repeat(64),
  cells:4, faces:1, waterY:-1.6, bytes:packed.length, assetBytes:10, assetSha256:'d'.repeat(64),
  sha256:createHash('sha256').update(packed).digest('hex'),
};
const build = {
  stages:[{id:'reviewed',sourceSha256}],
  prebuilt:{stages:{reviewed:{stageSha256,turf:spec}}},
};
const data = () => ({
  manifest:{id:'reviewed',sourceSha256,faces:[{}]},
  mask:Uint8Array.of(1,1,1,1), triangles:new Float32Array(9), triangleFace:new Int32Array(1),
});
const level = d => ({
  native:true, data:d, manifest:d.manifest, faces:d.manifest.faces.slice(), mask:d.mask, nativeWaterY:-1.6,
  turfIgnore:Uint8Array.of(1,1,0,0), _nativeOptimization:false,
});
const project = l => ({...l.data,manifest:{...l.manifest,faces:l.faces.slice()}});
function donor(){
  const d = data(), l = level(d);
  rememberTurfPack(d,spec,packed);
  assert.equal(workerTurfPack(l,project(l),build),null,'unconsumed verified data is not a donor');
  const chosen = takeTurfPack(d,l);
  assert.ok(chosen);
  assert.equal(workerTurfPack(l,project(l),build),null,'taking without applying is not sufficient');
  noteRestoredTurfPack(l,chosen);
  return l;
}

test('a restored exact level hands off a transferable copy, not its retained cache', async () => {
  const l = donor();
  for(let round=0;round<2;round++){
    const projection=project(l), packet=workerTurfPack(l,projection,build);
    assert.ok(packet);
    assert.notEqual(packet.packed.buffer,packed.buffer,'transfer cannot detach the page ownership');
    const received=structuredClone({level:projection,packet},{transfer:[packet.packed.buffer]});
    assert.equal(packet.packed.byteLength,0);
    assert.deepEqual(l.turfIgnore,Uint8Array.of(1,1,0,0));
    const worker=level(received.level);
    assert.equal(usedTurfPack(worker),false);
    assert.equal(await admitWorkerTurfPack(received.level,received.packet,build,false),true);
    const chosen=takeTurfPack(received.level,worker);
    assert.deepEqual(chosen.packed,packed);
    assert.equal(takeTurfPack(received.level,worker),null);
    noteRestoredTurfPack(worker,chosen);
    assert.equal(usedTurfPack(worker),true);
    assert.equal(workerTurfPack(worker,project(worker),build),null,'worker does not keep a rematch donor');
  }
  assert.deepEqual(packed,Uint8Array.from(rawPack));
});

test('a replacement level, source, mask, geometry, or options cannot borrow the donor', () => {
  for(const alter of [
    (l,p)=>{l.faces=l.faces.slice();},
    (l,p)=>{l.turfIgnore=l.turfIgnore.slice();},
    (l,p)=>{l.nativeWaterY=-1.7;},
    (l,p)=>{l._nativeOptimization=true;},
    (l,p)=>{p.mask=p.mask.slice();},
    (l,p)=>{p.triangles=p.triangles.slice();},
    (l,p)=>{p.manifest.sourceSha256='f'.repeat(64);},
    (l,p)=>{p.manifest.faces=[];},
  ]){
    const l=donor(),p=project(l);alter(l,p);
    assert.equal(workerTurfPack(l,p,build),null);
  }
  const l=donor();
  assert.equal(workerTurfPack({...l},project(l),build),null);
  assert.equal(workerTurfPack(l,project(l),null),null);
});

test('Worker rejects invalid canonical metadata, corrupt bytes and incompatible stage shapes without registering anything', async () => {
  const edits = [
    (d,p)=>{p.spec={...p.spec,schema:999};},
    (d,p)=>{p.spec={...p.spec,stageSha256:'e'.repeat(64)};},
    (d,p)=>{p.spec={...p.spec,sourceStageSha256:'e'.repeat(64)};},
    (d,p)=>{p.spec={...p.spec,rulesSha256:'e'.repeat(64)};},
    (d,p)=>{p.packed[0]^=128;},
    (d,p)=>{p.packed=Uint8Array.of(3);},
    (d,p)=>{p.packed=Uint8Array.of(0,...rawPack).subarray(1);},
    (d,p)=>{p.packed=new Uint8Array(new SharedArrayBuffer(packed.length));},
    (d,p)=>{p.optimization=true;},
    (d,p)=>{p.sourceSha256='e'.repeat(64);},
    (d,p)=>{d.manifest.id='unreviewed';},
    (d,p)=>{d.manifest.sourceSha256='e'.repeat(64);},
    (d,p)=>{d.manifest.faces=[];},
    (d,p)=>{d.mask=d.mask.slice(1);},
  ];
  const l=donor();
  for(const edit of edits){
    const d=data(), p=workerTurfPack(l,project(l),build);
    edit(d,p);
    assert.equal(await admitWorkerTurfPack(d,p,build,false),false);
    assert.equal(takeTurfPack(d,level(d)),null);
  }
  const d=data(), p=workerTurfPack(l,project(l),build);
  assert.equal(await admitWorkerTurfPack(d,p,{...build,stages:[]},false),false);
  assert.equal(await admitWorkerTurfPack(d,null,build,false),false);
  assert.equal(takeTurfPack(d,level(d)),null);
});

test('delayed Worker verification falls back and cannot register after its optional deadline', async () => {
  const l=donor(), d=data(), p=workerTurfPack(l,project(l),build);
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'crypto');
  const correct=await globalThis.crypto.subtle.digest('SHA-256',p.packed);
  let complete;
  const delayed=new Promise(resolve=>{complete=resolve;});
  Object.defineProperty(globalThis,'crypto',{configurable:true,value:{subtle:{digest:()=>delayed}}});
  try {
    assert.equal(await admitWorkerTurfPack(d,p,build,false),false);
    assert.equal(takeTurfPack(d,level(d)),null);
    complete(correct);
    await delayed;
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(takeTurfPack(d,level(d)),null,'late digest has no side effects');
  } finally {
    Object.defineProperty(globalThis,'crypto',descriptor);
  }
});
