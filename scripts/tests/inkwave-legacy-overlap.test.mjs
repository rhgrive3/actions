import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../inkwave-public/vendor/three/build/three.module.js';
import {extractScene, summarizeOverlap} from '../audit-inkwave-legacy-overlap.mjs';

function triangle(reverse = false) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0,0,0, 2,0,0, 0,2,0],3));
  geometry.setIndex(reverse ? [0,2,1] : [0,1,2]);
  return geometry;
}

test('legacy scanner respects material groups, draw ranges, visibility, instance transforms and LOD exclusion', () => {
  const scene = new THREE.Scene();
  const material = new THREE.MeshBasicMaterial();
  const hidden = material.clone();
  hidden.visible = false;
  const geometry = triangle();
  geometry.setIndex([0,1,2, 0,1,2, 0,1,2]);
  geometry.addGroup(0,3,0);
  geometry.addGroup(3,6,1);
  geometry.setDrawRange(0,6);
  const mesh = new THREE.InstancedMesh(geometry,[material,hidden],2);
  mesh.setMatrixAt(1,new THREE.Matrix4().makeTranslation(1,0,0));
  mesh.position.z = 1;
  const lod = new THREE.LOD();
  lod.position.y = 3;
  lod.addLevel(mesh,0);
  lod.addLevel(new THREE.Mesh(triangle(),material),100);
  const group = new THREE.Group();
  group.visible = false;
  group.add(new THREE.Mesh(triangle(),material));
  scene.add(lod,group);
  const data = extractScene({THREE,scene});
  assert.deepEqual(data.excluded,{hidden:1,material:2,lod:1});
  assert.deepEqual([...data.positions],[0,3,1, 2,3,1, 0,5,1, 1,3,1, 3,3,1, 1,5,1]);
  const result = summarizeOverlap(data.positions,data);
  assert.equal(result.byCategory.sameFacing.coplanar,1);
  assert.equal(result.byCategory.sameFacing.area,.5);
});

test('legacy scanner separates genuine duplicates, opposing faces, near layers and intentional overlays', () => {
  for (const [reverse,options,z,category,kind] of [
    [false,{},0,'sameFacing','exact'],
    [true,{},0,'opposed','exact'],
    [true,{side:THREE.DoubleSide},0,'opposedTwoSided','exact'],
    [false,{polygonOffset:true},0,'layer','exact'],
    [false,{transparent:true},.001,'layer','near'],
    [false,{},.001,'sameFacing','near'],
  ]) {
    const scene = new THREE.Scene();
    const other = new THREE.Mesh(triangle(reverse),new THREE.MeshBasicMaterial(options));
    other.position.z = z;
    scene.add(new THREE.Mesh(triangle()),other);
    const data = extractScene({THREE,scene});
    const result = summarizeOverlap(data.positions,data);
    assert.equal(result.triangles,2);
    assert.equal(result.byCategory[category][kind],1);
    assert.equal(result.byOwner[0].largest.area,2);
    assert.throws(()=>summarizeOverlap(data.positions,{spans:[]}),/Missing triangle span/);
  }
});
