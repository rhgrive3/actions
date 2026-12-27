import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from '../../inkwave-public/vendor/three/build/three.module.js';
import {planScene,encodeRuns} from '../plan-inkwave-legacy-depth.mjs';
import {summarizeOverlap} from '../audit-inkwave-legacy-overlap.mjs';

const data={},interiors={};
const source=readFileSync('inkwave-public/src/world/legacy-depth.js','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const {installFaceRuns,faceSignature,interiorSignature,applyLegacyDepth}=Function('THREE','DEPTH_RUNS','INTERIOR_RUNS',source+';return {installFaceRuns,faceSignature,interiorSignature,applyLegacyDepth}')(THREE,data,interiors);
function plan(z,deployed) {
  const p=new Float32Array([0,0,0,4,0,0,0,4,0, 1,1,z,2,1,z,1,2,z]);
  const spans=['props:paint','props:gloss'].map((name,first)=>({name,first,count:1,side:0}));
  const pairs=[];
  summarizeOverlap(p,{spans},p=>pairs.push(p));
  assert.equal(pairs.length,1);
  return planScene(p,spans,pairs,deployed);
}

test('a partial sign and larger wall never share a layer, and separation follows physical depth',()=>{
  const tied=plan(0);
  assert.equal(tied.stats.coplanar,1);
  assert.notEqual(tied.levels[0],tied.levels[1]);
  assert.deepEqual([...plan(.001).levels],[1,0]);
  assert.deepEqual([...plan(-.001).levels],[0,1]);
});

test('surviving depth constraints reject collisions and reversals but allow retained sparse ranks',()=>{
  assert.doesNotThrow(()=>plan(.001,[4,1]));
  assert.throws(()=>plan(0,[1,1]),/lost separation/);
  assert.throws(()=>plan(.001,[0,1]),/inverted deployed depth/);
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

function bucket(name='props:metal',indexed=true) {
  const g = new THREE.PlaneGeometry(2,3);
  g.setAttribute('flags',new THREE.Int8BufferAttribute([-3,1,2,-1],1,true));
  const m = new THREE.Mesh(indexed ? g : g.toNonIndexed(),new THREE.MeshStandardMaterial());
  m.name=name;
  return m;
}

test('compact in original order after depth splits, preserving raw flags, UVs, bounds and material',()=>{
  for (const indexed of [true,false]) {
    const m=bucket('props:metal',indexed), g=m.geometry;
    const expanded=indexed ? g.toNonIndexed() : g.clone();
    const key=interiorSignature(expanded.attributes.position.array);
    assert.equal(interiorSignature(g),key);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    const box=g.boundingBox.clone(), ball=g.boundingSphere.clone();
    data.prune={[m.name]:{[faceSignature(g)]:encodeRuns([2,4])}};
    interiors.prune={[m.name]:{[key]:encodeRuns([1,0])}};
    applyLegacyDepth('prune',[m],'high',false);
    assert.equal(g.attributes.iwFaceDepth.count,6);
    applyLegacyDepth('prune',[m]);
    const vertexArray=g.attributes.position.array;
    applyLegacyDepth('prune',[m]);
    assert.equal(vertexArray,g.attributes.position.array);
    assert.equal(g.attributes.position.count,3);
    assert.equal(Boolean(g.index),indexed);
    if(indexed) assert.equal(g.index.count,3);
    assert.deepEqual(g.boundingBox,box);
    assert.deepEqual(g.boundingSphere,ball);
    const after=indexed ? g.toNonIndexed() : g;
    assert.deepEqual([...after.attributes.iwFaceDepth.array],[4,4,4]);
    for (const [k,a] of Object.entries(expanded.attributes)) {
      assert.deepEqual(after.attributes[k].array,a.array.slice(3*a.itemSize));
      assert.equal(after.attributes[k].normalized,a.normalized);
    }
  }
});

test('full stream signature admits signed zero but rejects single-bit drift in unsampled corners',()=>{
  const g=new THREE.PlaneGeometry(2,3,10,10).toNonIndexed();
  const p=g.attributes.position.array,key=interiorSignature(g), sampled=faceSignature(g);
  p[5]=-0;
  assert.equal(interiorSignature(g),key);
  p[5]=2**-25;
  assert.equal(faceSignature(g),sampled);
  assert.notEqual(interiorSignature(g),key);
});

test('peer masks check every original bucket before editing and fail closed on incomplete scenes',()=>{
  for(const change of ['none','missing','stale','alpha','shadow','moved','hidden','partial','shared','dynamic','ambiguous','quality','roof']){
    const target=bucket(), peer=bucket(change==='roof'?'props:wood~ns~roof':'props:wood');
    peer.castShadow=true;
    const scene=new THREE.Group();
    scene.add(peer,target);
    const k=interiorSignature(peer.geometry);
    const runs=encodeRuns([0,1]);
    interiors.peers={
      [peer.name]:{[k]:runs},
      [target.name]:{[k+':high']:[runs,[peer.name,k]]},
    };
    if(change==='missing') scene.remove(peer);
    if(change==='stale') peer.geometry.attributes.position.array[1]+=0.001;
    if(change==='alpha') peer.material.alphaTest=.5;
    if(change==='shadow') target.castShadow=true;
    if(change==='moved') peer.position.x=1;
    if(change==='hidden') peer.visible=false;
    if(change==='partial') target.geometry.setDrawRange(0,3);
    if(change==='shared') scene.add(new THREE.Mesh(target.geometry));
    if(change==='dynamic') target.geometry.attributes.position.setUsage(THREE.DynamicDrawUsage);
    if(change==='ambiguous') scene.add(bucket(target.name));
    applyLegacyDepth('peers',[scene],change==='quality'?'low':'high');
    assert.equal(target.geometry.index.count,change==='none'?3:6,change);
    if(change==='none') assert.equal(peer.geometry.index.count,6);
  }
});

test('a casting mesh only drops triangles with identical corners',()=>{
  const m=bucket(),g=m.geometry;
  m.castShadow=true;
  g.index.array[1]=g.index.array[0];
  interiors.caster={[m.name]:{[interiorSignature(g)]:encodeRuns([1,0])}};
  applyLegacyDepth('caster',[m]);
  assert.equal(g.index.count,3);
  assert.equal(g.attributes.position.count,3);
});
