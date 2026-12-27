import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../inkwave-public/vendor/three/build/three.module.js';
import {makeRows} from '../plan-inkwave-legacy-interior.mjs';
const box=Array.from(new THREE.BoxGeometry(2,2,2).toNonIndexed().attributes.position.array);
const face=[0,0,0,.4,0,0,0,.4,0];
function run({shell=box,triangle=face,target={},support={},layer=0}={}) {
  const p=Float32Array.from([...shell,...triangle]),n=shell.length/9;
  const depths=new Uint8Array(n+1);depths[0]=layer;
  const common={identity:true,side:0,alphaTest:0};
  return makeRows(p,[
    {...common,name:'props/props:metal',first:0,count:n,castShadow:true,...support},
    {...common,name:'props/props:paint~ns',first:n,count:1,castShadow:false,...target},
  ],depths);
}

test('an opaque sealed mesh can justify a different static bucket, even a cutout target',()=>{
  const {rows,info}=run({target:{alphaTest:.5}});
  assert.equal(info.interior,1);
  const [[text,peer]]=Object.values(rows['props:paint~ns']);
  assert.equal(text,'AA==');
  assert.equal(peer[0],'props:metal');
  assert.match(peer[1],/^36\//);
});

test('open, nonmanifold, inverted, disconnected and moved surfaces cannot justify deletion',()=>{
  const flipped=[...box];flipped.splice(0,6,...box.slice(3,6),...box.slice(0,3));
  for(const shell of [box.slice(9),[...box,...box.slice(0,9)],flipped,box.map(x=>-x)])
    assert.equal(run({shell}).info.interior,0);
  for(const support of [{identity:false},{instanced:true},{side:2},{alphaTest:.5},{layer:true},{name:'props:metal~ns~roof'},{name:'map3:test:metal'}])
    assert.equal(run({support}).info.interior,0);
  assert.equal(run({layer:1}).info.interior,0);
});

test('keep protrusions, near-clip risks, animated buckets and back-face shadow casters',()=>{
  for(const end of [.85,1,1.5]){
    const triangle=[0,0,0,.4,0,0,0,end,0];
    assert.equal(run({triangle}).info.interior,0);
  }
  assert.equal(run({target:{castShadow:true}}).info.shadowRetained,1);
  assert.equal(run({target:{name:'props:blink'}}).info.interior,0);
  assert.equal(run({target:{identity:false}}).info.interior,0);
});

test('a repeated position collapses even a shadow caster, nearly repeated positions are retained',()=>{
  const target={castShadow:true};
  assert.equal(run({target,triangle:[0,0,0,0,0,0,0,1,0]}).info.degenerate,1);
  assert.equal(run({target,triangle:[0,0,0,1e-8,0,0,0,1,0]}).info.degenerate,0);
});
