import test from 'node:test';
import assert from 'node:assert/strict';
import {specialNativeProducer} from './special-native-producer-fixture.mjs';
import {WAIL_PAIR_WARNING_FRAMES} from '../../splatoon3/runtime/wail-speakers.mjs';

for(const renderElapsed of [null,110/60])test(`Wail warning gives way to actual native peer contacts at each pair clock (${renderElapsed===null?'normal':'render catch-up'})`,async t=>{
 // The catch-up drains all three locks within one render advance, but
 // production FixedClock still issues a separate gameplay step for each tick.
 const x=await specialNativeProducer(t,'killerWail',{frames:340,targetZ:20,renderElapsed,configure:x=>{x.target.pos.y=.1;}});
 const lock=x.events.filter(e=>e[5]?.id==='killerWail'&&e[5]?.action==='target');
 const pulses=x.events.filter(e=>e[5]?.id==='killerWail'&&e[5]?.action==='laser');
 const use=x.events.find(e=>e[2]==='special:use');
 assert.ok(use);
 assert.deepEqual(lock.map(e=>[e[5].index,e.at(-2)-use.at(-2)]),[[0,36],[1,72],[2,108]],'each scheduled lock has its own native source tick even when a render frame catches up');
 for(let pair=0;pair<3;pair++){
  const rows=pulses.filter(e=>Math.floor(e[5].index/2)===pair);
  assert.equal(rows.length,72,'two speaker pulses at a time over 180F');
  assert.deepEqual(rows.filter(e=>e[5].tick===0).map(e=>e.at(-2)-lock[pair].at(-2)),[WAIL_PAIR_WARNING_FRAMES,WAIL_PAIR_WARNING_FRAMES],'both speakers start on the exact authored warning boundary');
  rows.forEach(e=>assert.ok(Math.abs(e.at(-2)-lock[pair].at(-2)-(WAIL_PAIR_WARNING_FRAMES+5*e[5].tick))<=1,'later pulses preserve the bounded wire timestamp rounding'));
 }
 assert.equal(x.claims.length,216);
 const at=x.target.pos.clone();
 assert.equal(x.packets.flatMap(p=>x.deliver(p,undefined,undefined,()=>x.target.pos.copy(at))).filter(o=>o.damage>0).length,216);
});

test('Chump native peer receives all twelve scheduled births and pays each observed contact',async t=>{
 const x=await specialNativeProducer(t,'superChump',{frames:400,targetZ:20.7,randomSeed:7,configure:x=>{x.target.pos.x=.24;},step:x=>{x.attacker.intent.fire=true;}});
 const births=x.events.filter(e=>e[5]?.id==='superChump'&&e[5].action==='deploy');
 assert.equal(births.length,12);
 for(let i=0;i<births.length;i++){
  const p=births[i][5];
  assert.equal(p.index,i);assert.equal(p.object,i+1);
  assert.equal(p.duration,Math.round((318/60+i/11*(48/60))*1000)/1000);
 }
 t.diagnostic(JSON.stringify({target:x.target.pos.toArray(),births:births.map(e=>e[5].target),contact:x.claims.map(e=>e[5].sourceIndex)}));
 assert.deepEqual(x.claims.map(e=>e[5].sourceIndex),[2,8,9]);
 const at=x.target.pos.clone();
 const seen=new Set(),paid=[];
 for(const packet of x.packets){
  paid.push(...x.deliver(packet,undefined,undefined,()=>x.target.pos.copy(at)).filter(o=>o.damage>0));
  for(const object of x.f.projectiles._s3AllSpecialObjects||[])
   if(object.owner===x.attacker&&object.kind==='decoy'&&object.remote)seen.add(object.index);
 }
 assert.deepEqual([...seen].sort((a,b)=>a-b),births.map(e=>e[5].index),'peer world recreates each genuine decoy');
 assert.deepEqual(paid.map(o=>o.event[5].sourceIndex),x.claims.map(e=>e[5].sourceIndex));
});
