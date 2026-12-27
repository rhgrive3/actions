import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from '../../inkwave-public/vendor/three/build/three.module.js';
import {planScene,encodeRuns} from '../plan-inkwave-legacy-depth.mjs';
import {summarizeOverlap} from '../audit-inkwave-legacy-overlap.mjs';

const data={};
const source=readFileSync('inkwave-public/src/world/legacy-depth.js','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const {installFaceRuns,faceSignature,applyLegacyDepth}=Function('THREE','DEPTH_RUNS',source+';return {installFaceRuns,faceSignature,applyLegacyDepth}')(THREE,data);
function plan(z) {
  const p=new Float32Array([0,0,0,4,0,0,0,4,0, 1,1,z,2,1,z,1,2,z]);
  const spans=['props:paint','props:gloss'].map((name,first)=>({name,first,count:1,side:0}));
  const pairs=[];
  summarizeOverlap(p,{spans},p=>pairs.push(p));
  assert.equal(pairs.length,1);
  return planScene(p,spans,pairs);
}

test('a partial sign and larger wall never share a layer, and separation follows physical depth',()=>{
  const tied=plan(0);
  assert.equal(tied.stats.coplanar,1);
  assert.notEqual(tied.levels[0],tied.levels[1]);
  assert.deepEqual([...plan(.001).levels],[1,0]);
  assert.deepEqual([...plan(-.001).levels],[0,1]);
});

test('only shared corners split, preserving every position, UV, normal and signed paint flag',()=>{
  const g=new THREE.PlaneGeometry(2,3);
  g.setAttribute('flags',new THREE.Int8BufferAttribute([-3,0,2,-1],1));
  const before=g.toNonIndexed();
  const key=faceSignature(g);
  data.test={level:{[key]:encodeRuns([0,1])}};
  const m=new THREE.Mesh(g,new THREE.MeshStandardMaterial());
  m.name='level';
  applyLegacyDepth('test',[m]);
  applyLegacyDepth('test',[m]);
  assert.equal(g.attributes.position.count,6);
  const after=g.toNonIndexed();
  for(const [k,v] of Object.entries(before.attributes)) assert.deepEqual(after.attributes[k].array,v.array);
  assert.equal(key,faceSignature(g));
  assert.deepEqual([...after.attributes.iwFaceDepth.array],[0,0,0,1,1,1]);
  const shader={vertexShader:'#include <project_vertex>'};
  m.material.onBeforeCompile(shader);
  assert.equal(shader.vertexShader.match(/attribute float iwFaceDepth/g).length,1);
  assert.ok(shader.vertexShader.includes('gl_Position.z +='));
  const other=new THREE.Mesh(new THREE.PlaneGeometry(3,3),m.material);
  other.name='level';
  applyLegacyDepth('test',[other]);
  assert.equal(other.geometry.attributes.iwFaceDepth,undefined);
  assert.deepEqual(m.material.defaultAttributeValues.iwFaceDepth,[0]);
});

test('packed runs round trip sparse, repeated and multi-byte values without changing unindexed geometry',()=>{
  const levels=new Uint8Array(400);
  levels.fill(2,35,280); levels[311]=1; levels[399]=5;
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(9*levels.length),3));
  installFaceRuns(g,encodeRuns(levels));
  assert.equal(g.index,null);
  for(let i=0;i<levels.length*3;i++)assert.equal(g.attributes.iwFaceDepth.getX(i),levels[Math.floor(i/3)]);
});
