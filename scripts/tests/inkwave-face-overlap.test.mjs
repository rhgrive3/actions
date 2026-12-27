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
  for(const key of ['alpha','glass']){b[key]=true;assert.deepEqual(calc(),[]);b[key]=false;}
  for(const key of ['animated','dynamic','inkUnderlayMask','grate']){b.o[key]=true;assert.deepEqual(calc(),[]);b.o[key]=false;}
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
