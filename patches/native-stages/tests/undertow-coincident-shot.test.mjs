import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeFixture} from './fixture.mjs';

test('reviewed Undertow shot lands only on a near-coincident solid chart with a live turf cell',async()=>{
 const {THREE,NativeLevel}=await nativeFixture({renderOnly:true});
 const v=(x,y,z)=>new THREE.Vector3(x,y,z);
 const face={paintable:true,atlas:{},turf:true,origin:v(0,0,0),u:v(1,0,0),v:v(0,0,1),grid:0,cu:.25,cv:.25,nu:4,nv:4};
 const mask=new Uint8Array(16).fill(1);
 const stage=Object.assign(Object.create(NativeLevel.prototype),{
  layout:{id:'undertow'},manifest:{objects:[
   {name:'FldObj_Temple01_PntSet_pCube22110_1__PillarBase00'},
   {name:'FldObj_Temple01_PntSet_mesh01_low143_1__Object00'}, {name:'other raised slab'},
  ]},faces:[face],data:{triangleFace:new Int32Array([-1,0,-1])},mask,
  turfIgnore:new Uint8Array(16),triangleWorld:{
   objectIds:new Uint32Array([0,1,2]),flags:new Uint32Array([3,3,3]),normals:new Float32Array([0,-1,0,0,1,0,0,1,0]),
   queryBox(_min,_max,fn){for(const i of [2,0,1])fn(i);},
   triangle(id){assert.equal(id,1);return new THREE.Triangle(v(0,0,0),v(0,0,1),v(1,0,0));},
  },
 });
 const hit={hit:true,face:-1,triangle:0,point:v(.3,0,.3),normal:v(0,1,0)};
 const admit=(over={})=>stage.paintFaceForCoincidentShot?.({...hit,...over});
 const untouched=hit.point.toArray();
 assert.equal(admit(),0);
 assert.deepEqual(hit.point.toArray(),untouched);assert.equal(hit.face,-1);assert.equal(hit.triangle,0);
 for(const control of [
  {hit:false}, {triangle:-1}, {triangle:2}, {face:0}, {normal:v(1,0,0)},
  {point:v(.3,.0011,.3)}, {point:v(.8,0,.8)}, {point:v(.500005,0,.500005)},
 ])assert.equal(admit(control),-1);
 stage.layout.id='scorch';assert.equal(admit(),-1);stage.layout.id='undertow';
 stage.turfIgnore[5]=1;assert.equal(admit(),-1);stage.turfIgnore[5]=0;
 mask[5]=0;assert.equal(admit(),-1);mask[5]=1;
 face.atlas=null;assert.equal(admit(),-1);face.atlas={};
 stage.triangleWorld.flags[0]=7;assert.equal(admit(),-1);stage.triangleWorld.flags[0]=3;
 stage.triangleWorld.flags[1]=11;assert.equal(admit(),-1);
});
