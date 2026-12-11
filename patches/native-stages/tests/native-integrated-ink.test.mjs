import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from '../../splatoon3/tests/source-fixture.mjs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';

test('experimental integrated ink preserves source streams, chart seams and fallback ownership',async()=>{
 const f=await fixture({productionComposition:true,compositionOptions:{},adaptRuntime:adaptBuildSource,extraExports:`
 export {convertSource} from './patches/native-stages/runtime/source-convert.mjs';
 export {NativeLevel} from './patches/native-stages/runtime/native-level.mjs';
 export {nativeInkGeometry,nativeInkMaterial,nativeDisplay,specializeNativeInkSurface} from './patches/native-stages/runtime/native-render.mjs';
 export {NativeInkMesh} from './patches/native-stages/runtime/native-ink-chunks.mjs';
 export {planIntegratedInkSteps,createIntegratedMaterial,attachIntegratedAttributes,refreshIntegratedAtlas,makeIntegratedActivation} from './patches/native-stages/runtime/native-integrated-ink.mjs';
 export {consumeNativeWork} from './patches/native-stages/runtime/native-work.mjs';
 `});
 const {THREE}=f,lines=[];let n=0;
 function obj(name,positions,indices){
  lines.push('o '+name,'usemtl Concrete00');
  for(const p of positions)lines.push('v '+p.join(' '),'vn 0 1 0','vt '+p[0]/10+' '+p[2]/10);
  for(let k=0;k<indices.length;k+=3)lines.push('f '+indices.slice(k,k+3).map(i=>{const j=n+i+1;return j+'/'+j+'/'+j;}).join(' '));
  n+=positions.length;
 }
 const quad=x=>[[x,0,0],[x,0,2],[x+2,0,0],[x+2,0,2]];
 obj('Fld_Floor',[[6,0,0],[6,0,2],[8,0,0],[8,0,2],[10,0,0],[10,0,2]],[0,1,2,2,1,3,2,3,4,4,3,5]);
 obj('Fld_Blocked',quad(20),[0,1,2,2,1,3]);
 obj('Fld_Graffiti_A',[[20,.005,0],[20,.005,2],[22,.005,0]],[0,1,2]);
 obj('Fld_DuplicateA',quad(30),[0,1,2]);
 obj('Fld_DuplicateB',quad(30),[2,0,1]);
 obj('Fld_Degenerate',quad(50),[0,0,1,0,1,2,2,1,3]);
 const data=f.convertSource({id:'integration-test',bounds:{minX:0,maxX:60,minZ:0,maxZ:3},spawnPads:[[1,0,1],[59,0,1]],spawnBarrier:0},lines.join('\n'),'newmtl Concrete00\nKd 1 1 1\n',{});
 // Real converter chart membership; explicit known underlay fixture avoids
 // depending on unrelated name heuristics when testing admission.
 const objects=data.manifest.objects,find=name=>objects.find(o=>o.name===name);
 const decal=find('Fld_Graffiti_A');assert.ok(decal);decal.inkUnderlayMask=new Uint8Array([1]);
 const faces=data.manifest.faces.map((face,id)=>({...face,id,origin:new THREE.Vector3(...face.origin),u:new THREE.Vector3(...face.u),v:new THREE.Vector3(...face.v),n:new THREE.Vector3(...face.n),wall:Math.abs(face.n[1])<.3,turf:face.n[1]>.7,atlas:{x:10+id*64,y:20+id*64,pad:2,ppm:12}}));
 const level={data,faces},paint={level,paintFaces:faces,size:1024,ppm:12,texture:new THREE.Texture(),clock:0};
 const plan=f.consumeNativeWork(f.planIntegratedInkSteps(level,paint));
 assert.ok(plan);assert.ok(plan.objects.has(find('Fld_Floor')));assert.ok(!plan.objects.has(find('Fld_Blocked')));
 assert.ok(!plan.objects.has(find('Fld_DuplicateA')));assert.ok(!plan.objects.has(find('Fld_DuplicateB')));
 assert.ok(plan.metrics.candidateBytes<plan.metrics.baselineBytes);
 for(const [o,r] of plan.objects)for(let k=0;k<o.ic;k++){
  const a=(o.vo+data.indices[o.io+k])*8,b=r.index[k]*8;
  assert.deepEqual(Array.from(r.vertices.subarray(b,b+8)),Array.from(data.vertices.subarray(a,a+8)));
  const c=r.cornerMap[r.index[k]];if(c<0)continue;
  const face=faces[data.triangleFace[Math.floor(c/3)]],p=c*3;
  const dx=data.triangles[p]-face.origin.x,dy=data.triangles[p+1]-face.origin.y,dz=data.triangles[p+2]-face.origin.z;
  const u=dx*face.u.x+dy*face.u.y+dz*face.u.z,v=dx*face.v.x+dy*face.v.y+dz*face.v.z;
  assert.equal(r.attrs.paintUv[r.index[k]*2],Math.fround((face.atlas.x+face.atlas.pad+u*face.atlas.ppm)/paint.size));
  assert.equal(r.attrs.paintUv[r.index[k]*2+1],Math.fround((face.atlas.y+face.atlas.pad+v*face.atlas.ppm)/paint.size));
 }
 const corrupt={...data,triangles:data.triangles.slice()};corrupt.triangles[0]+=1;
 assert.equal(f.consumeNativeWork(f.planIntegratedInkSteps({data:corrupt,faces},paint)),null);
 const before=f.nativeInkGeometry(level,paint);level.nativeIntegratedFaces=plan.faces;
 const after=f.nativeInkGeometry(level,paint);
 assert.equal((before.attributes.position.count-after.attributes.position.count)/3,plan.metrics.paintTriangles);
 const inkMat=f.nativeInkMaterial(paint,null,null);
 const config={...plan,hasDetail:!!inkMat.userData.nativePaintDetail,createMaterial:p=>f.createIntegratedMaterial(plan,inkMat,null,p),attachAttributes:f.attachIntegratedAttributes,refreshAtlas:()=>f.refreshIntegratedAtlas(plan),makeActivation:()=>f.makeIntegratedActivation(plan)};
 const display=f.nativeDisplay(data,new Map(),'balanced',config);
 const fused=display.group.children.filter(m=>m.userData.nativeIntegratedInk);
 assert.equal(fused.length,plan.objects.size);
 for(const m of fused)assert.ok(!m.material.isMeshPhysicalMaterial);
 paint.nativeIntegratedActivation=display.activation;
 display.activation.withAll(()=>{for(const m of fused){
  const shader={vertexShader:THREE.ShaderLib.physical.vertexShader,fragmentShader:THREE.ShaderLib.physical.fragmentShader,uniforms:{}};
  m.material.onBeforeCompile(shader);
  assert.ok(shader.vertexShader.includes('nativeInkAllowed'));
  assert.ok(shader.fragmentShader.includes('iwOriginalInk'));
  assert.ok(shader.fragmentShader.includes('iwSourceBase'));
 }});
 for(const m of fused)assert.ok(!m.material.isMeshPhysicalMaterial);
 paint.size=2048;for(const face of faces)face.atlas.x+=11;
 data.vertices=null;data.indices=null;display.refreshIntegratedInk();
 for(const r of plan.objects.values())for(let i=0;i<r.cornerMap.length;i++){
  const c=r.cornerMap[i];if(c<0)continue;
  const face=faces[data.triangleFace[Math.floor(c/3)]],p=c*3;
  const dx=data.triangles[p]-face.origin.x,dy=data.triangles[p+1]-face.origin.y,dz=data.triangles[p+2]-face.origin.z;
  assert.equal(r.geometry.attributes.paintUv.array[i*2],Math.fround((face.atlas.x+face.atlas.pad+(dx*face.u.x+dy*face.u.y+dz*face.u.z)*face.atlas.ppm)/paint.size));
 }
 const mesh=new f.NativeInkMesh(after,inkMat,16,{willBindPaint:true});
 let pushes=0;Object.assign(paint,{grid:new Uint8Array(10),_pushQuad(){pushes++;},clear(){}});
 mesh.bindPaint(paint,{knownEmpty:true});paint._pushQuad([...plan.faces][0],0,1,0,1);
 assert.equal(pushes,1);assert.equal(mesh._paintedCount,0);
 assert.equal(plan.metrics.activeObjects,1);
 assert.equal(fused.filter(m=>m.material.isMeshPhysicalMaterial).length,1);
 paint._pushQuad(faces.find(face=>!plan.faces.has(face)),0,1,0,1);
 assert.equal(pushes,2);assert.ok(mesh._paintedCount>0);
 paint.clear();assert.equal(plan.metrics.activeObjects,0);
 for(const m of fused)assert.ok(!m.material.isMeshPhysicalMaterial);
 mesh.dispose();display.dispose();inkMat.dispose();before.dispose();paint.texture.dispose();
});
