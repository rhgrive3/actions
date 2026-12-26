import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { installSpecialModels } from '../runtime/special-presentation.mjs';
import { drawWorkerFlyingEffects, restoreFlyingEffects, retireWorkerFlyingEffects, snapshotFlyingEffects } from '../runtime/match-flying-view.mjs';

function beam() {
  const u={uT:{},uLife:{},uCharge:{value:.75},uLen:{},uSeed:{value:42},uWidth:{},uColor:{value:new THREE.Color(.1,.2,.3)}};
  const m=new THREE.Object3D();
  m.position.set(2,4,6);m.quaternion.setFromAxisAngle(new THREE.Vector3(0,1,0),1);
  m.scale.set(.075,.075,24);m.material={uniforms:u,color:new THREE.Color()};
  return m;
}
test('Worker links exact native charger and Storm visual state without launching gameplay',()=>{
  const native={beams:[{mesh:beam(),t:.2,life:.38,th:.075}],clouds:[{team:0,t:.7,group:new THREE.Group()}]};
  const owner=native.clouds[0].group;
  owner.position.set(-1,4.6,-2);owner.scale.setScalar(.8);owner.add(new THREE.Object3D());owner.children[0].position.y=.41;
  let next=0, retired=0, created=0;
  const id=new WeakMap();
  const capture=()=>structuredClone(snapshotFlyingEffects(native,x=>{
    if(id.has(x))return id.get(x);
    id.set(x,++next);return next;
  }));
  const p={beams:[],clouds:[],beamPool:[],scene:new THREE.Scene(),_beamMesh(){if(this.beamPool.length)return this.beamPool.pop();const m=beam();this.scene.add(m);return m;},
    _s3StormCloudVisualFactory(){created++;const g=new THREE.Group();g.add(new THREE.Object3D());return g;},
    _releaseCloud(c){retired++;this.scene.remove(c.group);}};
  const match={}, nextMatch={};
  restoreFlyingEffects(p,match,capture());
  assert.equal(p.scene.children.length,2);assert.equal(created,1);
  assert.deepEqual([p.beams,p.clouds],[[],[]],'page never owns live cloud/audio or beam gameplay arrays');
  const [r,cloud]=p.scene.children;
  assert.deepEqual(r.position.toArray(),[2,4,6]);assert.deepEqual(r.quaternion.toArray(),native.beams[0].mesh.quaternion.toArray());
  assert.equal(r.material.uniforms.uLen.value,24);
  assert.equal(r.material.uniforms.uSeed.value,42);
  assert.equal(r.material.uniforms.uT.value,.2);
  assert.deepEqual(r.material.uniforms.uColor.value.toArray(),[.1,.2,.3]);
  assert.equal(cloud.children[0].position.y,.41);
  p._viewLag=16;drawWorkerFlyingEffects(p,match);assert.equal(r.visible,false,'no beam before displayed birth');
  p._viewLag=6;drawWorkerFlyingEffects(p,match);assert.equal(r.visible,true);assert.equal(r.material.uniforms.uT.value,.1);
  native.clouds[0].group.position.z=9;restoreFlyingEffects(p,match,capture());
  assert.equal(created,1);assert.equal(cloud.position.z,9);
  restoreFlyingEffects(p,nextMatch,capture());
  assert.equal(retired,1,'successor acquires a new lease on the shared projectile system');
  drawWorkerFlyingEffects(p,match);retireWorkerFlyingEffects(p,match);
  assert.equal(r.visible,true,'retiring the old match leaves its successor visible');
  retireWorkerFlyingEffects(p,nextMatch);retireWorkerFlyingEffects(p,nextMatch);
  assert.deepEqual([retired,p.beamPool.length,r.visible],[2,1,false]);
  assert.deepEqual(p.scene.children,[r],'pooled hidden beam remains, cloud is absent');
});

test('Worker special round mesh follows displayed pose with no draw or authority before birth',()=>{
  class Projectiles {constructor(){this.list=[];} update(){} clear(){this.list.length=0;}}
  const scene=new THREE.Scene(), p=new Projectiles(), paint=[], match={}, nextMatch={};
  installSpecialModels({THREE,G:{scene,time:0,teamColors:[new THREE.Color(.1,.2,.3)],paint:{splat(...args){paint.push(args);}}},Projectiles});
  for(const wid of ['tentaMissiles','ultraStamp','booyahBomb']){
    const shot={wid,seed:3,pos:new THREE.Vector3(1,2,3),vel:new THREE.Vector3(3,0,1),age:.4,size:.33,
      vis:wid==='booyahBomb'?.33:1e-4,sats:0,s3AllSpecial:wid,_viewHidden:true};
    p.list=[shot];p.syncWorkerSpecialRounds(match);
    const model=scene.children[0];
    assert.equal(model.userData.s3SpecialRound,wid);
    assert.equal(model.visible,false);
    shot._viewHidden=false;shot.pos.x=8;
    p.syncWorkerSpecialRounds(match);p.syncWorkerSpecialRounds(match);
    assert.equal(model.visible,true);assert.equal(model.position.x,8);assert.equal(scene.children.length,1);
    assert.equal(shot.vis,wid==='booyahBomb'?.33:1e-4,'never override authority or the presented blob radius');
    if(wid==='ultraStamp')assert.equal(model.children[0].rotation.x,3.6,'repeat draws cannot advance spin');
    p.syncWorkerSpecialRounds(nextMatch);
    p.retireWorkerSpecialRounds(match);
    assert.equal(scene.children.length,1,'old match cannot clear successor projectile models');
    p.list=[];p.syncWorkerSpecialRounds(nextMatch);
    assert.equal(scene.children.length,0);
  }
  assert.deepEqual(paint,[]);
});
