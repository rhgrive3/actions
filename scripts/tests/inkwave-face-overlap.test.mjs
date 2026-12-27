import assert from 'node:assert/strict';
import test from 'node:test';
import { scanOverlap } from '../lib/inkwave-face-overlap.mjs';
import { encodeLayers, faceLayers } from '../lib/inkwave-face-layers.mjs';
import { decodeFaceLayers } from '../../patches/native-stages/runtime/native-zfighting.mjs';
import { FACE_LAYERS } from '../../patches/native-stages/runtime/native-face-layers.mjs';

test('the spatial scan includes cross-split pairs and excludes shared edges and degenerate faces', () => {
  const tri=[0,0,0, 2,0,0, 0,2,0];
  const check=(other,kind,area,opposite=false)=>{
    const positions=[...tri,...other,...new Array(9).fill(0)];
    for(let t=1;t<=50;t++) positions.push(...tri.map((v,i)=>i%3===0?v+10*t:v));
    const pairs=[];
    const result=scanOverlap(new Float32Array(positions),(...args)=>pairs.push(args));
    assert.equal(result.degenerate,1);
    assert.equal(pairs.length,kind?1:0);
    if(!kind)return;
    assert.deepEqual(pairs[0].slice(0,3),[0,1,kind]);
    assert.equal(pairs[0][4],opposite);
    assert(Math.abs(pairs[0][3]-area)<1e-7);
  };
  check([0,2,0,2,0,0,0,0,0],'exact',2,true);
  check([1,0,0,3,0,0,1,2,0],'coplanar',0.5);
  check([0,0,.001,2,0,.001,0,2,.001],'near',2);
  check([2,0,0,2,2,0,0,2,0],null);
  check([0,0,.003,2,0,.003,0,2,.003],null);
  check([0,0,0,2,0,0,0,2,.01],null);
});

test('preserve cutouts, opposite sides, near faces and distinct UVs, remove only redundant corners', () => {
  const make=(index,opts={})=>({o:{active:true,io:index*3,material:'stone',name:'surface'+index},offset:'0,0',
    i:[0,1,2],v:[0,0,0,0,0,1,0,0, 2,0,0,0,0,1,1,0, 0,2,0,0,0,1,0,1],...opts});
  const a=make(0),b=make(1),c=make(2);
  const calc=(kind='exact',opposite=false)=>faceLayers({objects:[a.o,b.o]},[a,b],[[0,0,1,0,kind,2,opposite]]);
  assert.deepEqual(calc(),[[1,3,15]]);
  b.alpha=true;assert.deepEqual(calc(),[[1,3,1]]);b.alpha=false;
  b.glass=true;assert.deepEqual(calc(),[]);b.glass=false;
  for(const key of ['animated','dynamic','inkUnderlayMask']){b.o[key]=true;assert.deepEqual(calc(),[]);b.o[key]=false;}
  b.o.grate=true;assert.deepEqual(calc(),[[1,3,1]]);b.o.grate=false;
  assert.deepEqual(calc('near'),[]);assert.deepEqual(calc('exact',true),[]);
  b.v[6]=1;
  assert.deepEqual(calc(),[[1,3,1]]);
  c.o.material='floor';
  assert.deepEqual(faceLayers({objects:[a.o,b.o,c.o]},[a,b,c],
    [[0,0,1,0,'exact',2,false],[1,0,2,0,'exact',2,false],[0,0,2,0,'exact',2,false]]),[[1,3,1],[2,3,2]]);
});

test('all 25 sparse tables decode losslessly and never refer outside a display stream',()=>{
  assert.equal(Object.keys(FACE_LAYERS).length,25);
  const objects=Array.from({length:10000},()=>({active:true}));
  for(const [sha,text] of Object.values(FACE_LAYERS)){
    assert.match(sha,/^[0-9a-f]{64}$/);
    const decoded=decodeFaceLayers(objects,text);
    assert(decoded.size>0);
    assert.equal(encodeLayers([...decoded.values()]),text);
  }
});

test('side-dependent depths use geometric order through stacks and smooth shading',()=>{
  const make=(index,z,back=false)=>({o:{active:true,io:index*3,material:'stone',name:'face'+index},offset:'0,0',
    i:back?[2,1,0]:[0,1,2],v:[0,0,z,0,0,back?-1:1,0,0, 2,0,z,0,0,back?-1:1,1,0, 0,2,z,0,0,back?-1:1,0,1]});
  const a=make(0,0),back=make(1,0,true),above=make(1,.001),top=make(2,.002);
  const near=[0,0,1,0,'near',2,false],opposite=[0,0,1,0,'exact',2,true];
  const run=(entries,pairs)=>faceLayers({objects:entries.map(x=>x.o)},entries,pairs);
  assert.deepEqual(run([a,back],[opposite]),[[0,3,13],[1,3,13]]);
  assert.deepEqual(run([a,above],[near]),[[0,3,14],[1,3,13]]);
  assert.deepEqual(run([a,above,top],[near,[1,0,2,0,'near',2,false]]),[[0,3,6],[1,3,1],[2,3,5]]);
  above.v[2]=-.001;
  assert.deepEqual(run([a,above],[near]),[[0,3,14],[1,3,13]]);
  back.v[3]=.001;
  assert.deepEqual(run([a,back],[opposite]),[[0,3,13],[1,3,13]]);
});

test('duplicate scenery requires matched bounds and complete material records, including cutout maps',()=>{
  const make=i=>({o:{io:i*3,active:true,name:'tree'+i,material:'leaf'+i,background:true,bounds:[[0,0,0],[1,1,0]]},
    i:[0,1,2],v:[0,0,0,0,0,1,0,0, 1,0,0,0,0,1,1,0, 0,1,0,0,0,1,0,1],alpha:true,offset:'0,0'});
  const a=make(0),b=make(1),materials={leaf0:{maps:{opacity:'a'}},leaf1:{maps:{opacity:'a'}}};
  const run=()=>faceLayers({materials,objects:[a.o,b.o]},[a,b],[[0,0,1,0,'exact',.5,false]]);
  assert.deepEqual(run(),[[1,3,15]]);
  materials.leaf1.maps.opacity='b';
  assert.deepEqual(run(),[[1,3,1]]);
  materials.leaf1.maps.opacity='a';b.o.bounds[1][2]=1;
  assert.deepEqual(run(),[[1,3,1]]);
});

test('source face ordinals survive optional trim and keep the original ink mask independent',()=>{
  const object={active:true,name:'deck',inkUnderlayMask:new Uint8Array([0,1,0,0])};
  const text=encodeLayers([[0,12,1,269,526,769]]);
  assert.deepEqual(decodeFaceLayers([object],text).get(object),[0,12,1,269,526,769]);
  const overrides=new Map([['deck',{ib:new Uint32Array(6),dropped:new Uint8Array([1,0,1,0])}]]);
  assert.deepEqual(decodeFaceLayers([object],text,overrides).get(object),[0,6,13,257]);
});

test('positive overlap from the shared scan has no second area cutoff',()=>{
  const plane=i=>({o:{io:3*i,name:'sliver'+i,active:true,material:'m'+i},i:[0,1,2],offset:'0,0'});
  const a=plane(0),b=plane(1),tiny=[0,0,1,0,'coplanar',1e-9,false];
  const classification=new Map();
  assert.deepEqual(faceLayers({objects:[a.o,b.o]},[a,b],[tiny],classification),[[1,3,1]]);
  assert.equal(classification.get(tiny),'ranked');
});

test('repeated Lemuria labels use distinct source streams and retain edits by manifest index',()=>{
  const name='Fld_AutoWalk00_7924516346491925994__Prop_AutoWalkTemporaryEnclosure_0__TemporaryEnclosure00';
  const make=(i,back)=>({o:{active:true,io:i*3,name,material:'m'+i},offset:'0,0',i:back?[2,1,0]:[0,1,2],
    v:[0,0,0,0,0,1,0,0, 1,0,0,0,0,1,1,0, 0,1,0,0,0,1,0,1]});
  const entries=[make(0,false),make(1,false),make(2,false)],objects=entries.map(e=>e.o);
  const rows=faceLayers({id:'lemuria',objects},entries,[[0,0,2,0,'exact',.5,false]]);
  const layers=decodeFaceLayers(objects,encodeLayers(rows));
  assert.equal(layers.has(objects[0]),false);
  assert.equal(layers.has(objects[1]),false);
  assert.deepEqual(layers.get(objects[2]),[2,3,1]);
});
