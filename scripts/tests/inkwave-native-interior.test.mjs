import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeInterior, nativeInteriorFace } from '../lib/inkwave-native-interior.mjs';
import { FACE_LAYERS } from '../../patches/native-stages/runtime/native-face-layers.mjs';
import { decodeFaceLayers, prepareNativeZFightingPlan } from '../../patches/native-stages/runtime/native-zfighting.mjs';
import { encodeLayers } from '../lib/inkwave-face-layers.mjs';

function box() {
  const faces=[];
  for(let k=0;k<3;k++)for(const side of [-1,1]){
    const point=(x,y)=>{
      const p=[side,side,side];
      p[(k+1)%3]=x;p[(k+2)%3]=y;
      return p;
    };
    for(const triangle of [
      [point(-1,-1),point(1,-1),point(1,1)],
      [point(-1,-1),point(1,1),point(-1,1)],
    ])faces.push({...nativeInteriorFace(triangle,true,true),owner:k});
  }
  return faces;
}

test('two-sided closed shell certifies a whole interior face but not a wall, a near-plane risk or a protruding tip',()=>{
  const shell=box();
  const target=x=>nativeInteriorFace([[0,0,0],[0,.25,.1],[x,0,.15]],false,true);
  const inner=target(.5),near=target(.86),through=target(1.01);
  const result=nativeInterior([...shell,inner,near,through]);
  assert.equal(result.stats.closed,1);
  assert.deepEqual([...result.hidden],[[inner,[0,1,2]]]);
  shell[0].solid=false;
  assert.equal(nativeInterior([...shell,inner]).hidden.size,0,'an alpha cutout opens the shell');
  shell[0].solid=true;
  assert.equal(nativeInterior([...shell,inner,shell[0]]).hidden.size,0,'non-manifold edges are unsafe');
  shell[0]=nativeInteriorFace(shell[0].p.map(([x,y,z])=>[x+1e-7,y,z]),true,true);
  assert.equal(nativeInterior([...shell,inner]).hidden.size,0,'near coincident seams must not be welded');
});

test('a triangle inside a tetrahedron bounding box can still cross the shell or lie outside',()=>{
  const [a,b,c,d]=[[0,0,0],[10,0,0],[0,10,0],[0,0,10]];
  const shell=[[a,b,c],[a,b,d],[a,c,d],[b,c,d]].map(p=>nativeInteriorFace(p,true,false));
  const targets=[1,4,6].map(k=>nativeInteriorFace([[k,k,k],[1+k,k,k],[k,1+k,k]],false,true));
  const crossing=nativeInteriorFace([[1,1,1],[8,1,2],[1,2,1]],false,true);
  const result=nativeInterior([...shell,...targets,crossing]);
  assert.deepEqual([...result.hidden.keys()],[targets[0]]);
});

test('all native interior rows round-trip and never remove a face with another depth edit',()=>{
  const objects=Array.from({length:10000},()=>({active:true}));
  assert.equal(Object.keys(FACE_LAYERS).length,25);
  let count=0;
  for(const [,encoded,groups=[]] of Object.values(FACE_LAYERS)){
    const reserved=new Set();
    for(const [id,,...edits] of decodeFaceLayers(objects,encoded).values())
      for(const e of edits)reserved.add(id+','+(e>>>8));
    for(const [supports,text] of groups){
      for(const id of supports)assert.ok(objects[id]);
      const rows=[...decodeFaceLayers(objects,text).values()];
      assert.equal(encodeLayers(rows),text);
      for(const [id,,...edits] of rows)for(const e of edits){
        const key=id+','+(e>>>8);
        assert.ok(!reserved.has(key));
        reserved.add(key);count++;
      }
    }
  }
  assert.ok(count>0);
});

test('changed geometry, a stale source SHA or a non-opaque supporting object disables the certificate',()=>{
  const id='barnacle',[sourceSha256,,groups]=FACE_LAYERS[id], [supports,text]=groups[0];
  const objects=Array.from({length:512},(_,i)=>({active:true,collidable:true,material:'m',name:'test'+i,ic:0,vc:0,io:0,vo:0}));
  const rows=decodeFaceLayers(objects,text);
  assert.ok(supports.length&&rows.size);
  const [target,edits]=rows.entries().next().value;
  target.ic=edits[1];
  const m={id,sourceSha256,objects,materials:{m:{}},geometry:{bakedDedup:true}};
  const current=()=>prepareNativeZFightingPlan(m,new Float32Array(8),new Uint32Array(target.ic)).interiors?.has(target);
  assert.equal(current(),true);
  target.ic+=3;assert.equal(current(),false);target.ic-=3;
  const supporter=objects[supports[0]];
  supporter.inkUnderlayMask=new Uint8Array(1);assert.equal(current(),false);delete supporter.inkUnderlayMask;
  supporter.dynamic=true;assert.equal(current(),false);delete supporter.dynamic;
  m.materials.m.hasAlpha=true;assert.equal(current(),false);delete m.materials.m.hasAlpha;
  assert.equal(current(),true);
  m.sourceSha256+='x';assert.equal(current(),undefined);
});
