import test from 'node:test';
import assert from 'node:assert/strict';
import {specialNativeProducer} from './special-native-producer-fixture.mjs';
import {WAIL_PAIR_WARNING_FRAMES} from '../../splatoon3/runtime/wail-speakers.mjs';
import {SPECIAL_VFX_CALIBRATION} from '../../splatoon3/runtime/special-vfx.mjs';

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

for(const [ap,beamRows] of [[0,216],[57,288]])test(`native Wail warnings reach the observing peer before its damage beams at AP ${ap}`,async t=>{
 const x=await specialNativeProducer(t,'killerWail',{frames:400,targetZ:20,includePresentation:true,
  configure:x=>{x.target.pos.y=.1;x.attacker.s3.abilityPoints={...x.attacker.s3.abilityPoints,specialPower:ap};},
  step:(x,i)=>{x.owner.pos.x=.001*(i%36);}});
 const fx=x.f.G.fx=new x.f.FX(new x.f.THREE.Scene(),{quality:.25});fx.setCollider(()=>null);
 const director=fx.s3SpecialVfx;
 assert.ok(director,'actual remote replay has a presentation director');
 t.after(()=>fx.dispose());
 const warnings=[],visibleWarnings=[],freshWarnings=[],positionedWarnings=[],starts=[],pulses=[];
 const lastWarningTime=new Map(),maxLength=SPECIAL_VFX_CALIBRATION.killerWail.maxLength;
 const play=director.event;
 director.event=function(event){
  // The fixture replays queue packets without render frames; use their real
  // match time so a stale beam cannot pass a later same-speaker warning.
  if(event.actor===x.attacker&&event.id==='killerWail'&&event.action==='telegraph')this.time=x.f.G.time;
  const result=play.call(this,event);
  if(event.actor===x.attacker&&event.id==='killerWail'){
   if(event.action==='telegraph'){
    warnings.push([event.index,event.tick]);
    const owner=this.wailActorIds?.get(event.actor);
    const key=`warn:${owner}:${event.activation}:${event.index}`;
    const beam=this.lasers.get(key);
    visibleWarnings.push(beam?.actor===event.actor&&beam.telegraph===true);
    freshWarnings.push(beam?.seen===this.time&&this.time>(lastWarningTime.get(key)??-Infinity));
    lastWarningTime.set(key,this.time);
    const from=new x.f.THREE.Vector3(...event.pos),to=new x.f.THREE.Vector3(...event.target);
    const distance=from.distanceTo(to);
    if(distance>maxLength)to.sub(from).multiplyScalar(maxLength/distance).add(from);
    positionedWarnings.push(!!beam&&beam.from.distanceToSquared(from)<1e-12&&beam.to.distanceToSquared(to)<1e-12);
   }else if(event.action==='laserStart')starts.push(event.index);
   else if(event.action==='laser')pulses.push([event.index,event.tick]);
  }
  return result;
 };
 const expected=action=>x.events.filter(e=>e[5]?.id==='killerWail'&&e[5].action===action);
 const expectedWarnings=expected('telegraph');
 assert.equal(expectedWarnings.length,24,'source emits four warnings for each of six speakers');
 for(let i=0;i<6;i++)assert.equal(new Set(expectedWarnings.filter(e=>e[5].index===i).map(e=>e[5].target.join(','))).size,4,'ordinary target movement changes every warning endpoint');
 assert.equal(expected('laserStart').length,3,'source starts three pairs exactly once');
 assert.equal(expected('laser').length,beamRows);
 const at=x.target.pos.clone();
 const paid=x.packets.flatMap(p=>x.deliver(p,undefined,undefined,()=>x.target.pos.copy(at))).filter(o=>o.damage>0);
 t.diagnostic(JSON.stringify({ap,warnings:warnings.length,drawnWarnings:visibleWarnings.filter(Boolean).length,freshWarnings:freshWarnings.filter(Boolean).length,positionedWarnings:positionedWarnings.filter(Boolean).length,starts:starts.length,pulses:pulses.length,paid:paid.length}));
 assert.equal(visibleWarnings.filter(Boolean).length,24,'each received warning draws its own activation and speaker beam');
 assert.equal(freshWarnings.filter(Boolean).length,24,'every warning refreshes its own beam at a distinct packet time');
 assert.equal(positionedWarnings.filter(Boolean).length,24,'each beam uses the current accepted origin and endpoint');
 for(const [received,action] of [[warnings,'telegraph'],[pulses,'laser']])
  assert.deepEqual(received,expected(action).map(e=>[e[5].index,e[5].tick]),action+' rows keep their legitimate peer order');
 assert.deepEqual(starts,[0,1,2],'the observing peer receives one start marker per pair');
 assert.equal(paid.length,beamRows,'presentation admission does not affect real hits');
 const beams=[...director.lasers.values()].filter(beam=>beam.actor===x.attacker);
 assert.equal(beams.filter(beam=>beam.telegraph).length,0,'actual firing replaces the warning rendering');
 assert.equal(beams.length,6);
});
