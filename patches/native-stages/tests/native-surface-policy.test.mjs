import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {SOURCE_SURFACE_RULES,applyNativeSurfacePolicy} from '../runtime/native-surface-policy.mjs';
import {BASE_SOURCE_STAGES} from '../runtime/source-catalog.mjs';
import {unpackFaces} from '../runtime/prebuilt-format.mjs';
import {fixture} from '../../splatoon3/tests/source-fixture.mjs';
const DIR=fileURLToPath(new URL('../../../native-prebuilt/inkblot',import.meta.url));
const ready=fs.existsSync(path.join(DIR,'stage.json'))&&fs.statSync(path.join(DIR,'stage.json')).size>1024;
const real={skip:!ready&&'needs hydrated Inkblot prebuilt'};
const faceIds=[16757,16758,16759,16760,16860,16861,16862,16863,16864,16865,16905,16906,16907,16908];
function load(){
 const rec=JSON.parse(fs.readFileSync(path.join(DIR,'stage.json'))), data={...rec.extra, manifest:rec.manifest};
 for(const [key,spec] of Object.entries(rec.arrays)){
  const bytes=Buffer.concat(spec.chunks.map(s=>{const b=fs.readFileSync(path.join(DIR,s.file));assert.equal(createHash('sha256').update(b).digest('hex'),s.sha256);return b;}));data[key]=new globalThis[spec.type](Uint8Array.from(bytes).buffer);
 }
 data.manifest.faces=unpackFaces(data.faceF64,data.faceI32,data.faceTriangleOffsets,data.faceTriangles);
 return data;
}
test('source receipt binds exact object and both lossless component signatures; unknown revision is not applied',()=>{
 assert.deepEqual(SOURCE_SURFACE_RULES.inkblot.groups[0].keys,['340ec42ac5b390cb026fe3318979496089ebcd0a18d0000b7022e05784aecc90','f4f3f8a24464fdb72d237d269c7da8bb56d1b2a5e9ec5a45c1e8c02682b231db']);
 for(const [id,rule] of Object.entries(SOURCE_SURFACE_RULES)){const stage=BASE_SOURCE_STAGES.find(x=>x.id===id);assert.equal(stage?.sourceSha256,rule.source);assert.equal(stage?.tree,rule.tree);}
 assert.equal(applyNativeSurfacePolicy({manifest:{id:'museum'}}),null);
 assert.equal(applyNativeSurfacePolicy({manifest:{id:'inkblot',sourceSha256:'new'}}),null);
 assert.throws(()=>applyNativeSurfacePolicy({manifest:{id:'inkblot',sourceSha256:'new'}},{audit:true}),/Unreviewed source/);
});
test('exact placed data: no damage outside two complete components; buffers are idempotent',real,()=>{
 const d=load(),common={...d},orig=applyNativeSurfacePolicy(d,{audit:true});
 assert.deepEqual(applyNativeSurfacePolicy({...common},{audit:true,digest:bytes=>createHash('sha256').update(bytes).digest('hex')}),orig);
 assert.equal(orig.triangles.size,20);assert.deepEqual([...orig.faces].sort((a,b)=>a-b),faceIds);
 const cooked={...common,sourceMetrics:{prebuilt:true,sourceStageSha256:SOURCE_SURFACE_RULES.inkblot.cooked}};
 assert.deepEqual(applyNativeSurfacePolicy(cooked,{audit:true}),orig,'cooked receipt must cover the same full edge components as the source traversal');
 assert.deepEqual(cooked.flags,d.flags);assert.deepEqual(cooked.mask,d.mask);assert.deepEqual(cooked.triangleFace,d.triangleFace);
 assert.deepEqual(applyNativeSurfacePolicy(cooked),orig,'cooked Worker packet already has cleared triangle charts');
 assert.equal(d.triangles,common.triangles);assert.equal(d.objectIds,common.objectIds);
 let flags=0,charts=0,mask=0;
 for(let i=0;i<d.flags.length;i++){
  if(d.flags[i]!==common.flags[i]){flags++;assert.ok(orig.triangles.has(i));assert.equal(d.flags[i]^common.flags[i],2);}
  if(d.triangleFace[i]!==common.triangleFace[i]){charts++;assert.ok(orig.faces.has(common.triangleFace[i]));assert.equal(d.triangleFace[i],-1);}
 }
 const spans=faceIds.map(i=>{const f=d.manifest.faces[i];return [f.grid,f.grid+f.nu*f.nv];});
 for(let i=0;i<d.mask.length;i++)if(d.mask[i]!==common.mask[i]){mask++;assert.ok(spans.some(([a,b])=>i>=a&&i<b));assert.equal(d.mask[i],0);}
 assert.deepEqual([flags,charts,mask],[20,20,1694]);const {flags:f,triangleFace:t,mask:m}=d;
 assert.deepEqual(applyNativeSurfacePolicy(d),orig);assert.equal(d.flags,f);assert.equal(d.triangleFace,t);assert.equal(d.mask,m);
 // Perturbing one vertex invalidates one component; the other may not be applied alone.
 const changed={...common,triangles:common.triangles.slice()},t0=[...orig.triangles][0];
 changed.triangles[t0*9]+=.0001;assert.throws(()=>applyNativeSurfacePolicy(changed),/source component/);assert.equal(changed.flags,common.flags);assert.equal(changed.mask,common.mask);
 const one=common.manifest.faces[16862];const mixed={...common,manifest:{...common.manifest,faces:common.manifest.faces.map((f,i)=>i===16862?{...one,triangles:Uint32Array.from([...one.triangles,0])}:f)}};
 assert.throws(()=>applyNativeSurfacePolicy(mixed),/mixed chart/);assert.equal(mixed.flags,common.flags);
 // Reversing triangle order and winding must not depend on collision IDs or export order.
 const faces=common.manifest.faces,rev={...common,manifest:{...common.manifest,faces:faces.map(f=>({...f,triangles:Uint32Array.from(f.triangles,t=>common.flags.length-1-t)}))},triangles:common.triangles.slice(),objectIds:common.objectIds.slice().reverse(),flags:common.flags.slice().reverse(),triangleFace:common.triangleFace.slice().reverse()};
 for(let ti=0;ti<common.flags.length;ti++)for(let k=0;k<3;k++)rev.triangles.set(common.triangles.subarray(ti*9+k*3,ti*9+k*3+3),(common.flags.length-1-ti)*9+(2-k)*3);
 const reversed=applyNativeSurfacePolicy(rev);
 assert.deepEqual([...reversed.faces],[...orig.faces]);assert.deepEqual(new Set([...reversed.triangles].map(i=>common.flags.length-1-i)),orig.triangles);
});
test('baked gameplay: ground and projectiles still collide, no trim inheritance, no atlas/score; brick and pavement keep ink',real,async()=>{
 const f=await fixture({fullRuntime:true,extraExports:`export {NativeLevel,NativePhysics,initNativeGrid,layoutNativePaint} from './patches/native-stages/runtime/engine.mjs';`});
 const data=load(),originalCharts=data.triangleFace,level=new f.NativeLevel(data),physics=new f.NativePhysics(level),down=new f.THREE.Vector3(0,-1,0);
 const paint={level,size:2048};f.layoutNativePaint(paint,4);f.initNativeGrid(paint);
 for(const id of faceIds){
  const face=level.faces[id];assert.equal(face.paintable,false);assert.equal(face.turf,false);assert.equal(face.atlas,null);
  assert.ok(paint.dead.subarray(face.grid,face.grid+face.nu*face.nv).every(x=>x===1));
 }
 for(const s of [-1,1]){
  for(let i=0;i<7;i++)for(let j=0;j<7;j++){
   const x=s*(8.9+i*.67),z=s*(17.8+j*1.07),h=physics.raycast(new f.THREE.Vector3(x,8,z),down,10);
   assert.ok(h.hit);assert.equal(h.face,-1);assert.ok(level._nativeDryTriangles.has(h.triangle));assert.equal(h.block,originalCharts[h.triangle]);assert.equal(level.blocks[h.block].paint,false);assert.equal(level.blocks[h.block].solid,true);
   const g=physics.groundProbe(x,h.point.y+.02,z,.4,1,.01,physics.createGroundHit());assert.ok(g.hit);assert.equal(g.block,h.block);assert.equal(g.face,-1);assert.ok(Math.abs(g.y-h.point.y)<.001);
  }
  for(const [x,z,y] of [[17.8,-7.1,3],[10.5,16.85,4.5],[11,25.5,7.5]]){
   const h=physics.raycast(new f.THREE.Vector3(s*x,y,s*z),down,1.6);assert.ok(h.hit);assert.ok(h.face>=0);const face=level.faces[h.face];assert.ok(face.paintable&&face.turf&&face.atlas);
  }
 }
});
