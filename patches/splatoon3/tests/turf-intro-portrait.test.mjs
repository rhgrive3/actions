import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { installSquidSpawnPresentation } from '../runtime/squid-spawn-presentation.mjs';
import { beginTurfIntro, turfIntroMarkerVisible, updateTurfIntroCamera } from '../runtime/turf-intro-camera.mjs';
import { introInkWarmMesh, samplePortrait } from '../runtime/turf-intro-portrait.mjs';
import { sourceLoadedActorFixture } from './source-loaded-actor-fixture.mjs';

const node=()=>new THREE.Group();
function character() {
  const root=node(), model=node(), kid=node(), squidRoot=node(), pivot=node();
  root.add(model); model.add(kid,squidRoot); squidRoot.add(pivot);
  squidRoot.visible=false;
  return { root,model,kid,squidRoot,squid:{pivot},bones:{spine:node(),chest:node(),head:node()} };
}
function setup() {
  class Actor { update() {} }
  class NetMatch { applyRemote() {} }
  const actors=Array.from({length:8},(_,i)=>{
    const ch=character(),team=i>>2,slot=i%4;
    const pos=new THREE.Vector3(4+slot,4,team?20:-20);
    ch.root.position.copy(pos);
    return Object.assign(new Actor(),{pos,slot,team,isLocal:i===0,alive:true,
      s3:{squidSpawn:{initial:true,phase:'aim'}}, character:ch, form:'kid'});
  });
  const local=actors[0], match={actors,stateT:0,mode:'turf',local,state:'intro',unsubs:[]};
  const rig={camera:new THREE.PerspectiveCamera(55,16/9,.1,500),pivot:new THREE.Vector3()};
  const game={match,rig,_matchFlow:{},_playMusic(){}};
  const G={scene:new THREE.Scene(),actors,local,match,rig,game,
    level:{spawnPads:[new THREE.Vector3(4,0,-20),new THREE.Vector3(4,0,20)]}};
  installSquidSpawnPresentation({Actor,NetMatch,THREE,G,LANG:'en'});
  beginTurfIntro(game,G,THREE);
  const frame=n=>{match.stateT=n/60;return updateTurfIntroCamera(rig,G,THREE);};
  const root=G.scene.getObjectByName('s3SquidSpawn');
  return {actors,local,match,rig,game,G,frame,root,pod:root.children[0],marker:root.children[1],net:new NetMatch()};
}
function state(ch) {
  return [ch.root,ch.model,ch.kid,ch.squidRoot,ch.squid.pivot,ch.bones.spine,ch.bones.chest,ch.bones.head]
    .map(o=>[o.visible,o.rotation.order,...o.position.toArray(),...o.scale.toArray(),...o.quaternion.toArray()]);
}

test('opening caps occur in opposite sweeps; no hidden interpolation or reset between two renders',()=>{
  for (const [side,caps] of [[0,[64,60,50,44]],[1,[253,260,270,278]]]) {
    for (let slot=0;slot<4;slot++) {
      const sample=age=>samplePortrait(caps[slot]+age,slot,side,'shooter');
      assert.equal(sample(-1).squid,false);
      assert.ok(sample(0).squid && sample(0).ink && !sample(0).kid);
      assert.ok(sample(28).squid && !sample(28).kid);
      assert.ok(sample(39).squid && sample(39).kid);
      assert.ok(sample(65).kid && !sample(65).squid && sample(65).open===1);
      assert.equal(sample(90).ink,false);
      const ref=sample(49);
      for (const hz of [30,60,120]) {
        const out={};
        for (let f=0;f<=48;f+=60/hz) samplePortrait(caps[slot]+f,slot,side,'shooter',out);
        assert.deepEqual(samplePortrait(caps[slot]+49,slot,side,'shooter',out),ref);
      }
      assert.notEqual(sample(58).bow,samplePortrait(caps[slot]+58,slot,side,'roller').bow);
    }
  }
  const holds=[0,1,2,3].map(slot=>Array.from({length:46},(_,f)=>samplePortrait(163+f,slot,false,'shooter')));
  const span=h=>Math.max(...h.map(p=>p.y))-Math.min(...h.map(p=>p.y));
  assert.ok(span(holds[2])<span(holds[3])*.38,'brace is not a phase-shifted uniform sway');
  assert.equal(new Set(holds.map(h=>h[35].turn)).size,4);
});

test('zero tick first draw, paused repeats, direct spawn cut and remote update preserve original transforms',()=>{
  const {actors,frame,pod,marker,root,net}=setup();
  const saved=state(character());saved[0]=state(actors[0].character)[0];
  assert.equal(root.children.length,16);
  assert.ok(root.children.every(o=>!o.visible));
  frame(85);
  const ch=actors[0].character;
  assert.ok(ch.squidRoot.visible&&!ch.kid.visible&&ch.model.visible);
  const ink=pod.getObjectByName('iwIntroInk');
  assert.ok(ink?.visible&&ink.count>0&&ink.count<=32);
  assert.ok(ink.instanceMatrix.array.every(Number.isFinite));
  const initial=state(ch), matrices=ink.instanceMatrix.array.slice();
  for(let i=0;i<5;i++) frame(85);
  assert.deepEqual(state(ch),initial);
  assert.deepEqual(ink.instanceMatrix.array,matrices);
  frame(399);
  assert.deepEqual(state(ch),saved);
  assert.ok(pod.position.equals(actors[0].pos)&&!marker.visible);
  assert.equal(root.getObjectByName('iwIntroInk'),undefined);
  frame(300);
  const other=actors[7].character;
  assert.ok(other.squidRoot.visible&&!other.kid.visible);
  net.applyRemote(actors[7],1/60);
  assert.ok(!other.squidRoot.visible&&other.kid.visible&&other.model.position.length()===0);
  assert.ok(actors.every(a=>a.form==='kid'&&a.pos.equals(a.character.root.position)));
});

test('match loading gets the hidden fountain that the first portrait then uses',()=>{
  const {actors,local,frame,match,G}=setup();
  const spare=introInkWarmMesh(G,match);
  assert.equal(introInkWarmMesh(G,match),spare,'one per match');
  assert.ok(spare.isInstancedMesh&&!spare.visible&&!spare.frustumCulled&&spare.parent===G.scene);
  frame(85);
  const inks=[];G.scene.traverse(o=>{if(o.name==='iwIntroInk')inks.push(o);});
  assert.ok(inks.length>1&&inks.includes(spare)&&spare.visible&&spare.parent!==G.scene);
  assert.equal(new Set(inks.map(o=>o.material)).size,1,'team colour');
  assert.ok(inks.every(o=>o.geometry===spare.geometry));
  const unused=introInkWarmMesh(G,match);
  assert.notEqual(unused,spare);
  for(const fn of match.unsubs)fn();
  assert.equal(unused.parent,null,'an unused one leaves with its match');
  match.opts={range:true};assert.equal(introInkWarmMesh(G,match),null);
  match.opts=null;for(const a of actors)a.s3={};assert.equal(introInkWarmMesh(G,match),null);
  assert.equal(introInkWarmMesh({},match),null);
});

test('death, disconnect, character swap, skip into map and abort each retire the active portrait',()=>{
  for(const reason of ['death','disconnect','swap','map','abort','at-cut','late-abort']) {
    const {actors,local,frame,pod,marker,match,rig,root}=setup();
    const ch=local.character;
    frame(85);
    assert.ok(pod.getObjectByName('iwIntroInk')?.visible);
    if(reason==='death') local.alive=false;
    if(['disconnect','at-cut','late-abort'].includes(reason)) actors.shift();
    if(reason==='swap') {local.character=character();local.character.root.position.copy(local.pos);}
    if(reason==='map') {match.state='playing';rig.mapOpen=true;}
    if(reason==='at-cut') frame(399);
    if(reason==='abort'||reason==='late-abort'||reason==='at-cut') for(const fn of match.unsubs)fn();
    else frame(100);
    assert.equal(ch.model.position.length(),0,reason);
    assert.ok(ch.kid.visible&&!ch.squidRoot.visible,reason);
    if(reason==='swap') {
      assert.ok(local.character.model.position.length()>0);
      frame(399);
      assert.equal(local.character.model.position.length(),0);
    }
    if(['death','disconnect','abort','late-abort','at-cut'].includes(reason)) assert.ok(!pod.parent&&!marker.parent);
    if(reason==='abort') assert.equal(root.children.length,0);
    assert.equal(pod.getObjectByName('iwIntroInk'),undefined,reason);
  }
});

test('solo lineup centers on the portrait axis, supports family aliases and respects hidden models',()=>{
  const {local,actors,frame,pod,rig}=setup();
  actors.splice(1);
  local.weapon={behaviorKind:'brush'};local.character.weaponKind='roller';
  frame(121);
  const at=pod.position.clone().project(rig.camera);
  assert.ok(Math.abs(at.x)<1e-6);
  const brush=state(local.character);
  local.weapon.behaviorKind='roller';
  frame(121);
  assert.notDeepEqual(state(local.character),brush);
  local.character.root.visible=false;
  frame(85);assert.equal(pod.visible,false);
  frame(399);assert.equal(local.character.root.visible,false);
});

test('real loaded Character: attached hand/weapon, unit orientation, native form and rig restored after pose',async()=>{
  const f=await sourceLoadedActorFixture({extraExports:"export {presentIntroRoster} from './patches/splatoon3/runtime/turf-intro-portrait.mjs';"});
  const actor=await f.make(0),ch=actor.character;
  actor.slot=0;
  actor.s3 ||= {};
  actor.s3.squidSpawn={initial:true,phase:'aim'};
  const match=f.G.match;
  Object.assign(match,{mode:'turf',actors:[actor],state:'intro',stateT:0,local:actor});
  f.G.local=actor;
  const cam=new f.THREE.PerspectiveCamera(); cam.position.set(0,2,7);
  f.tick(actor);
  ch.u.uFlash.value.setRGB(.12,.11,.10);
  const flash=ch.u.uFlash.value.clone(), originalHip=ch.bones.hips.position.clone();
  const saved=state(ch), form=actor.form, pos=actor.pos.clone(), grip=ch.weapon.pivot.parent;
  const frame=n=>{match.stateT=n/60;f.presentIntroRoster(f.G,match,{name:n<399?'friendly':'spawn',team:0},cam,pos);};
  frame(84);assert.ok(ch.squidRoot.visible&&!ch.kid.visible);
  frame(122);assert.ok(!ch.squidRoot.visible&&ch.kid.visible);
  assert.ok(ch.bones.hips.position.y < originalHip.y-.03);
  assert.equal(ch.u.uFlash.value.r,0);
  assert.equal(actor.form,form);assert.ok(actor.pos.equals(pos));
  assert.equal(ch.weapon.pivot.parent,grip);
  assert.ok(Math.abs(ch.model.quaternion.length()-1)<1e-6);
  assert.notDeepEqual(state(ch)[6],saved[6]);
  frame(399);assert.deepEqual(state(ch),saved);
  assert.ok(ch.bones.hips.position.equals(originalHip)&&ch.u.uFlash.value.equals(flash));
  f.reset();
});


test('rear dolly stages the existing pods, clears the sightline, and restores simulation owners before aim', () => {
  for (const team of [0,1]) for (const rotation of [0, Math.PI/2, -1.1]) for (const slots of [[0,1,2,3],[1,2,3],[0,2],[3]]) {
    const {actors,rig,match,G,frame,root,net}=setup();
    const axis = new THREE.Vector3(0,1,0);
    for (const pad of G.level.spawnPads) pad.applyAxisAngle(axis,rotation);
    const own=actors.filter(a=>a.team===team && slots.includes(a.slot));
    match.local=G.local=own.at(-1);
    rig._turfIntro.team=team;
    actors.splice(0,actors.length,...actors.filter(a=>a.team!==team || slots.includes(a.slot)));
    const pods=own.map(a=>root.children[2*(team*4+a.slot)]);
    for (const a of actors) {
      a.isLocal=a===match.local;
      const angle=a.slot*Math.PI*.5+.6;
      a.pos.copy(G.level.spawnPads[a.team]).add(new THREE.Vector3(Math.cos(angle)*1.1,4.5,Math.sin(angle)*1.1));
      a.character.root.position.copy(a.pos);
      a.character.root.rotation.y=a.team*Math.PI; // physical spawn axes need not follow a rotated stage
    }
    // An actual owner tick before the cut updates the existing pod positions.
    for (const a of actors) a.update(1/60);
    const saved=own.map(a=>state(a.character));
    const held=own.map(a=>a.pos.clone());
    frame(398);frame(399);
    for (const [i,a] of own.entries()) assert.deepEqual(state(a.character), saved[i]);
    frame(416);
    const count=root.children.length;
    const heading=G.level.spawnPads[1-team].clone().sub(G.level.spawnPads[team]).normalize();
    const facesStage=o=>new THREE.Vector3(0,0,1).applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion())).dot(heading)>.99999;
    assert.ok(pods.every(facesStage));
    assert.ok(own.every(a=>facesStage(a.character.model)));
    const seats=pods.map(p=>p.position.clone().add(new THREE.Vector3(0,-.35,0)).project(rig.camera)).sort((a,b)=>a.x-b.x);
    assert.ok(seats.every(p=>Math.abs(p.x)<.9 && p.y<-.3 && p.y>-.95 && Math.abs(p.z)<1));
    for (let j=1;j<seats.length;++j) assert.ok(seats[j].x-seats[j-1].x>.19,'lateral row, not stacked columns');
    assert.ok(Math.max(...seats.map(s=>s.y))-Math.min(...seats.map(s=>s.y))<.29);
    assert.equal(own.filter(a=>a.character.model.visible).length,own.length-1);
    assert.equal(match.local.character.model.visible,false);
    for (const [j,a] of own.entries()) {
      const model=a.character.model;
      assert.ok(model.getWorldPosition(new THREE.Vector3()).distanceTo(pods[j].position)<1e-8);
      const pose=state(a.character); frame(416);assert.deepEqual(state(a.character),pose);
      net.applyRemote(a,1/60);assert.deepEqual(state(a.character),saved[j]);
      frame(416);assert.deepEqual(state(a.character),pose);
      assert.ok(a.pos.equals(held[j]) && a.character.root.position.equals(held[j]));
    }
    for(const n of [435,436,445,455])frame(n);
    frame(456);assert.equal(root.children.length,count);
    for(const [i,a] of own.entries()){
      assert.ok(pods[i].position.equals(held[i]) && a.pos.equals(held[i]));
      assert.deepEqual(state(a.character),saved[i]);
    }
    const eye=G.level.spawnPads[1-team].clone().sub(G.level.spawnPads[team]).normalize().multiplyScalar(2.5).add(match.local.pos);
    eye.y+=2.2;assert.ok(eye.distanceTo(rig.camera.position)<1e-9);
  }
});

test('second-team pod yaw survives local/remote updates, repeated draws, settle and first launch', () => {
  const {actors,rig,match,G,frame,root,net}=setup();
  const own=actors.filter(a=>a.team===1), pods=own.map(a=>root.children[2*(4+a.slot)]);
  match.local=G.local=own[1]; rig._turfIntro.team=1;
  for(const a of actors) a.isLocal=a===match.local;
  function check() {
    for(const pod of pods) {
      assert.equal(pod.rotation.x,0);
      assert.equal(pod.rotation.z,0);
      assert.ok(new THREE.Vector3(0,0,1).applyQuaternion(pod.quaternion).z<-.99999);
    }
  }
  for(const n of [398,399,400,416,455,456,457,577,578,581]) {
    if(n===578){
      match.state='playing';
      for (const a of own) a.s3.squidSpawn.phase='flight';
    }
    for(const a of own) {
      if(a.isLocal) a.update(1/60);
      else net.applyRemote(a,1/60);
    }
    check();
    frame(n);check();frame(n);check();
  }
});

test('rear name tags clip to the visible battle frame only until the first playing frame', () => {
  const {rig,match,frame}=setup();
  const show=(x,y,z=0,w=1280,h=720)=>turfIntroMarkerVisible(rig,match,{x,y,z},w,h);
  frame(398);assert.ok(show(0,-2));
  for (const n of [399,416,456,577]) {
    frame(n);
    assert.ok(show(0,0) && show(.76,.76));
    assert.ok(!show(0,-2) && !show(0,0,-2) && !show(0,0,1.01));
    assert.ok(!show(0,.8,0,1024,768) && show(0,.68,0,1024,768));
    assert.ok(!show(.9,0,0,1900,720) && show(.64,0,0,1900,720));
    assert.ok(turfIntroMarkerVisible(rig,{...match},{x:-2,y:0,z:0},1280,720));
  }
  match.state='playing';assert.ok(show(0,-2));
});

test('native Scorch Zones shows both pod lineups and restores the real launch pads', () => {
  const { G, match, root, frame, actors } = setup();
  G.level.native = true;
  G.level.layout = { id: 'scorch' };
  match.mode = 'zones';
  for (const [n, team] of [[155, 0], [345, 1]]) {
    frame(n);
    const pods = root.children.filter(c => c.name === 's3Spawner' && c.visible);
    assert.equal(pods.length, 4);
    for (const a of actors) assert.equal(a.character.model.visible, a.team === team);
  }
  frame(456);
  for (const a of actors) assert.equal(a.character.model.visible, true);
});
