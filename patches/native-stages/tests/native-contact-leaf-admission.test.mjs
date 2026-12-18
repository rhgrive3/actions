import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';

const ctx=vm.createContext({Math});
const three=new vm.SyntheticModule(Object.keys(THREE),function(){
 for(const [key,value] of Object.entries(THREE)) this.setExport(key,value);
},{context:ctx});
const config=new vm.SyntheticModule(['PLAYER'],function(){this.setExport('PLAYER',{});},{context:ctx});
async function source(path,deps={}){
 const file=new URL(path,import.meta.url);
 const m=new vm.SourceTextModule(fs.readFileSync(file,'utf8'),{context:ctx,identifier:file.href});
 await m.link(key=>{
  if(key==='three')return three;
  if(deps[key])return deps[key];
  throw Error('Unexpected test dependency: '+key);
 });
 await m.evaluate();return m;
}
const physics=await source('../../../inkwave-public/src/game/physics.js');
const kernel=await source('../runtime/sphere-triangle-entry.mjs');
const {namespace:{TriangleWorld}}=await source('../runtime/triangle-world.mjs',{'./sphere-triangle-entry.mjs':kernel});
const {namespace:{NativePhysics}}=await source('../runtime/native-physics.mjs',{
 '../../../src/game/physics.js':physics,'../../../src/config.js':config,
});
const {makeContacts}=physics.namespace;
const V=(x,y,z)=>new THREE.Vector3(x,y,z);
const A=[-.25,-1,-1,-.25,2,0,-.25,-1,1];
const B=[.32,-1,-.05,.33,2,0,.35,-1,.15];
const pack=b=>[...b.min.toArray(),...b.max.toArray()];

function run({separate=true,iterations=2,flagB=1,skipGrates=false}={}){
 const tris=[A,B].map(p=>new THREE.Triangle(V(...p.slice(0,3)),V(...p.slice(3,6)),V(...p.slice(6))));
 const [a,b]=tris.map(t=>new THREE.Box3().setFromPoints([t.a,t.b,t.c]));
 const merged=a.clone().union(b);
 const nodes=separate ? [...pack(merged),1,2,...pack(a),-1,1,...pack(b),-2,1] : [...pack(merged),-1,2];
 const world=new TriangleWorld({triangles:Float64Array.from([...A,...B]),nodes:Float64Array.from(nodes),
  normals:Float64Array.from(tris.flatMap(t=>t.getNormal(V()).toArray())),
  order:Uint32Array.of(0,1),flags:Uint8Array.of(1,flagB),objectIds:Int32Array.of(0,1)});
 const visits=[],rawQuery=world.queryBox.bind(world);
 world.queryBox=(min,max,fn)=>{
  const ids=[];visits.push(ids);
  return rawQuery(min,max,id=>{ids.push(id);return fn(id);});
 };
 const accepted=[],level={triangleWorld:world,blocks:[{},{}],faces:[],staticBlockCount:2,
  blockForTriangle(id){accepted.push(id);return id;}};
 const body=new NativePhysics(level),p=V(0,0,0),out=makeContacts();
 body.collideBody(p,.3,0,1,out,true,skipGrates,iterations);
 return {position:p.toArray(),accepted,visits:visits.map(ids=>ids.sort((x,y)=>x-y)),
  wall:out.wall,wallBlock:out.wallBlock,wallNormal:out.wallNormal.toArray()};
}
function close(got,expected){
 assert.equal(got.length,expected.length);
 got.forEach((x,i)=>assert.ok(Math.abs(x-expected[i])<1e-12,'component '+i+': '+x+' vs '+expected[i]));
}
test('native capsule only admits leaves that intersect the pass-start AABB',()=>{
 // Pass 1 overlaps only A's leaf. Its correction makes B reachable, but B
 // is admitted in pass 2. A single expanded query changes that sequence and
 // pushes twice on both walls, distorting final position and wall normal.
 const result=run();
 assert.deepEqual(result.visits,[[0],[0,1]]);
 assert.deepEqual(result.accepted,[0,1]);
 assert.equal(result.wall,true);
 assert.equal(result.wallBlock,1);
 close(result.position,[.02582204323551246,0,.0025090235346117355]);
 close(result.wallNormal,[-.9947022274229684,0,.10279824298004929]);
});
test('leaf admission preserves one-pass bounds and same-leaf sequential contacts',()=>{
 const separate=run({iterations:1});
 assert.deepEqual(separate.visits,[[0]]);
 assert.deepEqual(separate.accepted,[0]);
 close(separate.position,[.0501,0,0]);
 const shared=run({iterations:1,separate:false});
 assert.deepEqual(shared.visits,[[0,1]]);
 assert.deepEqual(shared.accepted,[0,1]);
 close(shared.position,[.02582204323551246,0,.0025090235346117355]);
});
test('admission does not bypass the existing optional grate mask',()=>{
 const result=run({flagB:5,skipGrates:true});
 assert.deepEqual(result.visits,[[0],[0,1]]);
 assert.deepEqual(result.accepted,[0]);
 close(result.position,[.0501,0,0]);
});
