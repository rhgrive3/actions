import test from 'node:test';import assert from 'node:assert/strict';
import {nativeFixture,readStage} from './fixture.mjs';
import fs from 'node:fs';import path from 'node:path';
// Shader templates are unit-test input data; the hook under test comes from
// the real emitted engine in built mode. Browser replays exercise full linking.
import {ShaderLib as shaderTemplates} from '../../../inkwave-public/vendor/three/build/three.module.js';

test('native ink makes unpainted colour transparent after evaluating shading derivatives',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f,paint={texture:new THREE.Texture(),size:256},material=f.nativeInkMaterial(paint,new THREE.Texture());
 const base=shaderTemplates.physical,shader={uniforms:{},vertexShader:base.vertexShader,fragmentShader:base.fragmentShader};material.onBeforeCompile(shader);
 const clip=shader.fragmentShader.indexOf('if (texture2D(uPaint, vPaintUv).a < 0.015) diffuseColor.a = 0.0;');
 assert(clip>shader.fragmentShader.lastIndexOf('dFdx(normal)'),'early discard makes ink edge derivatives undefined');
 assert(clip<shader.fragmentShader.indexOf('#include <opaque_fragment>'));assert.equal(shader.uniforms.uPaint.value,paint.texture);assert.match(shader.vertexShader,/vFaceData = vec4\(0\.0, 1\.0, nativeFaceSize\)/);assert.match(shader.vertexShader,/vFaceFlags = vec3\(nativeWall, 0\.0, -1\.0\)/);assert.match(shader.fragmentShader,/if \(1\.0 > 0\.5\)/);assert.doesNotMatch(shader.fragmentShader,/\bvFaceData\.[xy]\b|\bvFaceFlags\.[yz]\b/);assert.match(shader.fragmentShader,/vFaceFlags\.x/,'wall orientation remains per face');assert.match(shader.fragmentShader,/vFaceData\.zw/,'face sizes remain per face');assert.doesNotMatch(shader.vertexShader,/attribute vec4 faceData/);assert.deepEqual(Array.from(material.defaultAttributeValues.color),[1,1,1]);assert.deepEqual(Array.from(material.defaultAttributeValues.lightUv),[-1,-1]);material.dispose();
});

test('native ink evaluates surface gradients before bypassing fully covered floor textures',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f,material=f.nativeInkMaterial({texture:new THREE.Texture(),size:256},new THREE.Texture());
 const shader={uniforms:{},vertexShader:shaderTemplates.physical.vertexShader,fragmentShader:shaderTemplates.physical.fragmentShader};
 material.onBeforeCompile(shader);const s=shader.fragmentShader;
 const gradients=s.indexOf('gNativeBaseDx=dFdx(tuv);gNativeBaseDy=dFdy(tuv);');
 const branch=s.indexOf('if(gInk<1.0||gInkKeep>0.0||gTexKeep>0.0)');
 assert.ok(gradients>0&&gradients<branch,'implicit coordinate derivatives must execute before the paint-dependent branch');
 assert.ok(s.indexOf('gInkCol = inkCol;')<branch,'coverage is known before deciding whether the substrate contributes');
 assert.ok(s.indexOf('    TexlibSample ts = texlibSample(',branch)>branch);
 assert.ok(s.indexOf('    float halo = smoothstep(',branch)>branch,'the original ink/edge composition follows the substrate');
 assert.match(s,/vec2 gx = gNativeBaseDx, gy = gNativeBaseDy;/,'partial fragments use explicit gradients');
 assert.doesNotMatch(s,/vec2 gx = dFdx\(uv\), gy = dFdy\(uv\);/);
 assert.doesNotMatch(s,/\bdiscard\s*;/,'zero-alpha output permits fixed-function rejection without killing derivative helpers');
 material.dispose();
});

test('native ink attributes retain source order, UVs and exact typed allocation',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f;
 const triangles=new Float32Array([
  0,0,0, 2,0,0, 0,0,1,
  4,1,5, 6,1,5, 4,1,6,
 ]);
 const face={
  triangles:[1,0],atlas:{x:3,y:5,pad:1,ppm:4},
  origin:new THREE.Vector3(),u:new THREE.Vector3(1,0,0),
  v:new THREE.Vector3(0,0,1),n:new THREE.Vector3(0,1,0),
  su:8,sv:7,wall:true,
 };
 const paint={paintFaces:[{...face,atlas:null},face],size:128};
 const g=f.nativeInkGeometry({data:{triangles}},paint);
 const expectedPositions=[4,1,5,6,1,5,4,1,6,0,0,0,2,0,0,0,0,1];
 assert.deepEqual(Array.from(g.getAttribute('position').array),expectedPositions);
 const sizes={position:3,normal:3,paintUv:2,faceUv:2,
  nativeFaceSize:2,nativeWall:1,faceTan:3};
 for(const [name,size] of Object.entries(sizes)){
  const attr=g.getAttribute(name);
  assert.equal(attr.count,6,name);
  assert.equal(attr.itemSize,size,name);
  const width=name==='nativeWall'?1:4;
  assert.equal(attr.array.byteLength,6*size*width,name+' allocated extra capacity');
  if(name==='nativeWall')assert.equal(attr.normalized,false,'binary walls must remain exact 0/1 shader values');
  // Source modules execute in a separate vm.SourceTextModule realm. instanceof
  // the host Float32Array rejects a genuine Float32Array created by that
  // realm. Keep the strict element type/stride/capacity check across realms.
  assert.equal(Object.prototype.toString.call(attr.array),name==='nativeWall'?'[object Uint8Array]':'[object Float32Array]',name);
  assert.equal(attr.array.BYTES_PER_ELEMENT,width,name+' element width');
 }
 assert.equal(g.getAttribute('color'),undefined);assert.equal(g.getAttribute('lightUv'),undefined);
 assert.deepEqual(Array.from(g.getAttribute('faceUv').array),[4,5,6,5,4,6,0,0,2,0,0,1]);
 assert.deepEqual(Array.from(g.getAttribute('paintUv').array),[
  20/128,26/128,28/128,26/128,20/128,30/128,
  4/128,6/128,12/128,6/128,4/128,10/128,
 ]);
 assert.deepEqual(Array.from(g.getAttribute('nativeWall').array),[1,1,1,1,1,1]);
 assert.deepEqual(Array.from(g.getAttribute('nativeFaceSize').array),Array.from({length:6},()=>[8,7]).flat());
 assert.equal(g.getAttribute('faceData'),undefined);assert.equal(g.getAttribute('faceFlags'),undefined);
 assert.equal(g.boundingSphere?.radius>0,true);
 g.dispose();
});

test('render chunks preserve crossing triangles and bound only their indexed vertices',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f,g=new THREE.BufferGeometry();
 // First triangle spans tiles; second is far away. The chunks share positions
 // but must never share the full-stage sphere, or culling silently stops working.
 g.setAttribute('position',new THREE.Float32BufferAttribute([-20,0,0,20,0,0,0,3,4, 100,0,100,103,0,100,100,0,103],3));
 g.setAttribute('paintUv',new THREE.Float32BufferAttribute([0,0,1,0,0,1, 0,0,1,0,0,1],2));
 const chunks=f.partitionNativeInk(g,16);assert.equal(chunks.length,2);
 assert.equal(chunks[0].getAttribute('position'),g.getAttribute('position'));
 assert.deepEqual(Array.from(chunks[0].index.array),[0,1,2]);assert.deepEqual(Array.from(chunks[1].index.array),[3,4,5]);
 assert(chunks[0].boundingSphere.radius<25);assert(chunks[1].boundingSphere.radius<3);
 for(const c of chunks)for(const i of c.index.array)assert(c.boundingBox.containsPoint(new THREE.Vector3().fromBufferAttribute(g.getAttribute('position'),i)));
 assert.throws(()=>f.partitionNativeInk(g,0),/Invalid/);
 const mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial()),old=mesh.chunks;
 // Runtime culling tiles own bounds only; exported drawable partitions above
 // still own their BufferGeometry and preserve the public API.
 for(let i=0;i<old.length;i++){
  assert.equal(old[i].isBufferGeometry,undefined);assert.equal(old[i].attributes,undefined);
  assert(old[i].boundingBox.equals(chunks[i].boundingBox));
  assert(old[i].boundingSphere.equals(chunks[i].boundingSphere));
  assert.equal(old[i].userData.nativeTile,chunks[i].userData.nativeTile);
 }
 let disposed=0;chunks.forEach(x=>x.addEventListener('dispose',()=>disposed++));chunks.forEach(x=>x.dispose());assert.equal(disposed,2);
 const next=g.clone().setIndex(null);next.setDrawRange(0,Infinity);g.dispose();mesh.geometry=next;
 assert.notEqual(mesh.chunks,old);assert.equal(mesh.geometry,next);assert.equal(mesh.chunks.length,2);
 const camera=new THREE.PerspectiveCamera(60,1,.1,80);camera.position.set(0,10,20);camera.lookAt(0,0,0);camera.updateMatrixWorld();mesh.updateMatrixWorld();mesh.selectVisible(camera);
 assert.equal(next.drawRange.count,3,'far tile culled, crossing triangle retained');assert.deepEqual(Array.from(next.index.array.subarray(0,3)),[0,1,2]);
 const version=next.index.version;mesh.selectVisible(camera);assert.equal(next.index.version,version,'unchanged visibility must not re-upload indices');
 camera.position.set(101,10,120);camera.lookAt(101,0,101);camera.updateMatrixWorld();mesh.selectVisible(camera);assert.equal(next.drawRange.count,3);assert.deepEqual(Array.from(next.index.array.subarray(0,3)),[3,4,5]);
 camera.position.set(1000,10,1000);camera.lookAt(1000,0,980);camera.updateMatrixWorld();mesh.selectVisible(camera);assert.equal(next.drawRange.count,0);
 camera.position.set(0,10,20);camera.lookAt(0,0,0);camera.updateMatrixWorld();mesh.selectVisible(camera);assert.equal(next.drawRange.count,3,'return from empty view restores the source draw');
 mesh.dispose();assert.equal(mesh.chunks.length,0);assert.equal(mesh.geometry,null);mesh.material.dispose();
});

const sourceIds=process.env.INKWAVE_NATIVE_STAGE_ASSETS?JSON.parse(fs.readFileSync(path.join(process.env.INKWAVE_NATIVE_STAGE_ASSETS,'catalog.json'),'utf8')).stages.map(s=>s.id):['scorch','hagglefish','inkblot','mako','brinewater'];
for(const id of sourceIds)test('source ink partition preserves every vertex, triangle and paint attribute: '+id,{skip:!process.env.INKWAVE_NATIVE_STAGE_ASSETS},async()=>{
 const f=await nativeFixture({renderOnly:true}),level=new f.NativeLevel(readStage(process.env.INKWAVE_NATIVE_STAGE_ASSETS,id));
 class Cpu extends f.PaintSystem{_initGPU(){this.quads=0;} _pushQuad(){}}
 const paint=new Cpu(null,level,{atlasSize:2048,maxDensity:4}),g=f.nativeInkGeometry(level,paint),chunks=f.partitionNativeInk(g),seen=new Uint8Array(g.getAttribute('position').count/3),p=g.getAttribute('position'),point=new f.THREE.Vector3();
 assert(chunks.length>1);
 for(const c of chunks){
  for(const [name,a] of Object.entries(g.attributes))assert.equal(c.getAttribute(name),a,name+' source attribute copied or changed');
  for(let j=0;j<c.index.count;j+=3){const i=c.index.getX(j);assert.equal(c.index.getX(j+1),i+1);assert.equal(c.index.getX(j+2),i+2);assert.equal(i%3,0);assert.equal(seen[i/3]++,0,'duplicate source triangle');}
  for(const i of c.index.array){point.fromBufferAttribute(p,i);assert(c.boundingBox.containsPoint(point));assert(c.boundingSphere.containsPoint(point));}
 }
 assert(seen.every(n=>n===1),'missing source triangle');chunks.forEach(c=>c.dispose());
 const mesh=new f.NativeInkMesh(g,new f.THREE.MeshBasicMaterial()),sphere=g.boundingSphere,r=Math.max(1,sphere.radius),camera=new f.THREE.OrthographicCamera(-2*r,2*r,2*r,-2*r,.1,10*r);
 camera.position.copy(sphere.center).add(new f.THREE.Vector3(0,5*r,0));camera.lookAt(sphere.center);camera.updateMatrixWorld();mesh.updateMatrixWorld();mesh.selectVisible(camera);
 assert.equal(g.drawRange.count,p.count);for(let i=0;i<p.count;i++)assert.equal(g.index.getX(i),i,'full view must retain exact original triangle order');
 // Painted-chart selection must bind to the exporter's chart order.
 paint.grid.fill(0);mesh.bindPaint(paint);
 const charts=paint.paintFaces.filter(c=>c.atlas&&c.triangles);assert.equal(mesh._facePainted?.length,charts.length,'source chart order not bound');
 mesh.selectVisible(camera);assert.equal(g.drawRange.count,0);
 let first=0;const k=Math.floor(charts.length/2);for(let i=0;i<k;i++)first+=charts[i].triangles.length;
 paint._pushQuad(charts[k],0,charts[k].su,0,charts[k].sv);mesh.selectVisible(camera);
 assert.equal(g.drawRange.count,charts[k].triangles.length*3);for(let i=0;i<g.drawRange.count;i++)assert.equal(g.index.getX(i),first*3+i);
 mesh.dispose();mesh.material.dispose();
});

test('native ink bulk runs retain interleaved transparent source triangle order', async () => {
 const f=await nativeFixture({renderOnly:true}), {THREE}=f, g=new THREE.BufferGeometry();
 // Source order is near, far, near. Tile-grouped packing would change it.
 g.setAttribute('position',new THREE.Float32BufferAttribute([
  0,0,0, 1,0,0, 0,1,0,
  100,0,100, 101,0,100, 100,1,100,
  2,0,0, 3,0,0, 2,1,0,
 ],3));
 const mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial());
 const camera=new THREE.PerspectiveCamera(60,1,.1,50);
 camera.position.set(1,4,12);camera.lookAt(1,0,0);camera.updateMatrixWorld();
 mesh.updateMatrixWorld();
 assert.equal(mesh.selectVisible(camera),1);
 assert.deepEqual(Array.from(mesh.geometry.index.array.slice(0,g.drawRange.count)),[0,1,2,6,7,8]);
 const version=mesh.geometry.index.version;
 camera.position.set(1.2,4,12);camera.lookAt(1,0,0);camera.updateMatrixWorld();
 assert.equal(mesh.selectVisible(camera),1);
 assert.equal(mesh.geometry.index.version,version,'moved camera with unchanged visible set avoids GPU writes');
 camera.position.set(50,2,50);camera.lookAt(51,0,50);camera.updateMatrixWorld();
 assert.equal(mesh.selectVisible(camera),0);
 camera.position.set(1,4,12);camera.lookAt(1,0,0);camera.updateMatrixWorld();
 assert.equal(mesh.selectVisible(camera),1);
 assert.deepEqual(Array.from(mesh.geometry.index.array.slice(0,g.drawRange.count)),[0,1,2,6,7,8]);
 mesh.dispose();mesh.material.dispose();
});

test('native ink culling respects stage world transforms and camera clip changes', async () => {
 const f=await nativeFixture({renderOnly:true}),{THREE}=f,g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute([
  0,0,0, 1,0,0, 0,1,0,
  100,0,100, 101,0,100, 100,1,100,
 ],3));
 const mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial()),camera=new THREE.PerspectiveCamera(60,1,.1,50);
 mesh.position.set(200,0,0);mesh.updateMatrixWorld();
 camera.position.set(200,3,10);camera.lookAt(200,0,0);camera.updateMatrixWorld();
 assert.equal(mesh.selectVisible(camera),1);
 assert.deepEqual(Array.from(g.index.array.slice(0,g.drawRange.count)),[0,1,2]);
 const version=g.index.version;
 assert.equal(mesh.selectVisible(camera),1);
 assert.equal(g.index.version,version);
 camera.far=3;camera.updateProjectionMatrix();
 assert.equal(mesh.selectVisible(camera),0,'projection change invalidates cached frustum');
 camera.far=50;camera.updateProjectionMatrix();
 assert.equal(mesh.selectVisible(camera),1);
 mesh.dispose();mesh.material.dispose();
});

test('native ink bulk path retains separated source runs without changing blend order', async () => {
 const f=await nativeFixture({renderOnly:true}),{THREE}=f,g=new THREE.BufferGeometry(),positions=[];
 const tri=(x,z)=>positions.push(x,0,z,x+0.7,0,z,x,0.7,z);
 for(let i=0;i<8;i++)tri(0+(i%4)*.2,i*.2);
 for(let i=0;i<8;i++)tri(120+(i%4)*.2,120+i*.2);
 for(let i=0;i<8;i++)tri(1+(i%4)*.2,i*.2);
 g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 const mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial());
 assert.equal(mesh._fragmentedRuns,false,'contiguous source runs use the bulk copy path');
 const camera=new THREE.PerspectiveCamera(60,1,.1,55);
 camera.position.set(1,3,15);camera.lookAt(1,0,0);camera.updateMatrixWorld();mesh.updateMatrixWorld();
 assert.equal(mesh.selectVisible(camera),1);
 const actual=Array.from(g.index.array.subarray(0,g.drawRange.count));
 const expected=[...Array.from({length:24},(_,i)=>i),...Array.from({length:24},(_,i)=>48+i)];
 assert.deepEqual(actual,expected,'the two separated near runs retain original source order');
 const version=g.index.version;mesh.selectVisible(camera);assert.equal(g.index.version,version);
 mesh.dispose();mesh.material.dispose();
});
test('signed projection zero is recognized by the cached view comparison', async () => {
 const f=await nativeFixture({renderOnly:true}), {THREE}=f, g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
 const mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial());
 const camera=new THREE.PerspectiveCamera(60,1,.1,40);mesh.updateMatrixWorld();
 mesh._view.identity();mesh._view.multiplyMatrices=function(){return this;};mesh._view.multiply=function(){return this;};
 let scans=0;const frustum=mesh._frustum.setFromProjectionMatrix;
 mesh._frustum.setFromProjectionMatrix=function(...args){scans++;return frustum.apply(this,args);};
 mesh.selectVisible(camera);assert.equal(scans,1);mesh.selectVisible(camera);assert.equal(scans,1);
 mesh._view.elements[1]=-0;mesh.selectVisible(camera);assert.equal(scans,2,'+0 to -0 invalidates the cached view');
 mesh.selectVisible(camera);assert.equal(scans,2,'the same signed zero keeps the cache');
 mesh._view.elements[1]=0;mesh.selectVisible(camera);assert.equal(scans,3,'-0 to +0 also invalidates the cached view');
 mesh.dispose();mesh.material.dispose();
});


test('native painted-only culling keeps crossing triangles, clears and restores the colour pass',async()=>{
 const f=await nativeFixture({renderOnly:true}), {THREE}=f, g=new THREE.BufferGeometry();
 // The giant source triangle is assigned by centroid, but paint hits an edge.
 g.setAttribute('position',new THREE.Float32BufferAttribute([
  -20,0,0, 20,0,0, 0,0,20,
  70,0,70, 72,0,70, 70,0,72
 ],3));
 const mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial()),originalPush=function(){return 7;},
       originalClear=function(){this.grid.fill(0);return 'cleared';};
 const paint={grid:new Uint8Array(4),_pushQuad:originalPush,clear:originalClear};
 mesh.bindPaint(paint);
 const camera=new THREE.OrthographicCamera(-100,100,100,-100,.1,300);
 camera.position.set(20,120,20);camera.lookAt(20,0,20);camera.updateMatrixWorld();mesh.updateMatrixWorld();
 assert.equal(mesh.selectVisible(camera),0,'never shade empty ink mesh');
 assert.equal(g.drawRange.count,0);
 const face={atlas:{pad:1,ppm:2},su:40,sv:20,
   origin:new THREE.Vector3(-20,0,0),u:new THREE.Vector3(1,0,0),v:new THREE.Vector3(0,0,1)};
 assert.equal(paint._pushQuad(face,1,2,1,2),7);
 assert.equal(mesh.selectVisible(camera),1,'source triangle must survive edge paint');
 assert.equal(g.drawRange.count,3);
 assert.deepEqual(Array.from(g.index.array.slice(0,3)),[0,1,2]);
 const version=g.index.version;
 mesh.onBeforeRender(null,{overrideMaterial:new THREE.MeshNormalMaterial()},camera);
 assert.equal(g.drawRange.count,0,'GTAO never writes opaque ink normals');
 mesh.onBeforeRender(null,{overrideMaterial:null},camera);
 assert.equal(g.drawRange.count,3,'same-camera colour pass must restore drawRange');
 assert.equal(g.index.version,version,'restoring GTAO must not reupload indices');
 assert.equal(paint.clear(),'cleared');
 assert.equal(mesh.selectVisible(camera),0,'clear makes every chunk unpainted again');
 assert.equal(g.drawRange.count,0);
 // Unexpected face-coordinate mismatch must not silently hide ink.
 paint._pushQuad({...face,origin:new THREE.Vector3(300,0,300)},1,2,1,2);
 assert.equal(mesh.selectVisible(camera),2,'unknown paint mapping fails open');
 assert.equal(g.drawRange.count,6);
 mesh.dispose();mesh.material.dispose();
 assert.equal(paint._pushQuad,originalPush,'disposing restores paint callbacks');
 assert.equal(paint.clear,originalClear);
});
test('painted-chart selection draws only reached charts, in source order, and fails open',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f;
 // Three charts in one 16m tile: A (2 triangles), B (1), C (1). Source order is A,B,C.
 const tri=(x)=>[x,0,0,x+1,0,0,x,0,1];
 const make=()=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([...tri(0),...tri(2),...tri(4),...tri(6)],3));return g;};
 const chart=(n,x)=>({atlas:{pad:1,ppm:2},triangles:Array.from({length:n},(_,i)=>i),su:2,sv:2,
  origin:new THREE.Vector3(x,0,0),u:new THREE.Vector3(1,0,0),v:new THREE.Vector3(0,0,1)});
 const A=chart(2,0),B=chart(1,4),C=chart(1,6),skipped={...chart(5,0),atlas:null};
 const camera=new THREE.OrthographicCamera(-20,20,20,-20,.1,100);camera.position.set(3,40,0);camera.lookAt(3,0,0);camera.updateMatrixWorld();
 const g=make(),mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial());mesh.updateMatrixWorld();
 const paint={grid:new Uint8Array(4),paintFaces:[A,skipped,B,C],_pushQuad(){},clear(){this.grid.fill(0);}};
 mesh.bindPaint(paint);
 const drawn=()=>Array.from(g.index.array.subarray(0,g.drawRange.count));
 assert.equal(mesh.selectVisible(camera),0);assert.equal(g.drawRange.count,0);
 paint._pushQuad(C,0,1,0,1);mesh.selectVisible(camera);
 assert.deepEqual(drawn(),[9,10,11],'unreached charts in a painted tile are not drawn');
 paint._pushQuad(A,0,1,0,1);mesh.selectVisible(camera);
 assert.deepEqual(drawn(),[0,1,2,3,4,5,9,10,11],'later paint keeps original triangle order');
 paint._pushQuad(B,5,6,5,6);mesh.selectVisible(camera);
 assert.deepEqual(drawn(),[0,1,2,3,4,5,9,10,11],'a quad clipped away from its chart reaches no texels');
 mesh.faceCulling=false;mesh.selectVisible(camera);assert.equal(g.drawRange.count,12,'diagnostic tile-only selection');
 mesh.faceCulling=true;mesh.selectVisible(camera);assert.equal(g.drawRange.count,9);
 paint.clear();mesh.selectVisible(camera);assert.equal(g.drawRange.count,0);
 paint._pushQuad(chart(1,4),0,1,0,1);mesh.selectVisible(camera);
 assert.equal(g.drawRange.count,12,'an unbound chart object fails open to tiles');
 mesh.dispose();
 // Chart list that disagrees with the geometry: tile-only, never hidden ink.
 const g2=make(),m2=new f.NativeInkMesh(g2,new THREE.MeshBasicMaterial());m2.updateMatrixWorld();
 const p2={grid:new Uint8Array(4),paintFaces:[A,B],_pushQuad(){},clear(){}};m2.bindPaint(p2);
 p2._pushQuad(B,0,1,0,1);m2.selectVisible(camera);assert.equal(g2.drawRange.count,12);m2.dispose();
 // Prepainted atlas: every chart is treated as reached.
 const g3=make(),m3=new f.NativeInkMesh(g3,new THREE.MeshBasicMaterial());m3.updateMatrixWorld();
 m3.bindPaint({grid:new Uint8Array([0,1]),paintFaces:[A,B,C],_pushQuad(){},clear(){}});m3.selectVisible(camera);
 assert.equal(g3.drawRange.count,12);m3.dispose();mesh.material.dispose();m2.material.dispose();m3.material.dispose();
});
test('prepainted binding fails open rather than hiding an existing ink atlas',async()=>{
 const f=await nativeFixture({renderOnly:true}), {THREE}=f, g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,0,1],3));
 const mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial());
 const paint={grid:new Uint8Array([1]),_pushQuad(){},clear(){}};
 mesh.bindPaint(paint);
 const camera=new THREE.PerspectiveCamera(60,1,.1,40);
 camera.position.set(0,5,12);camera.lookAt(0,0,0);camera.updateMatrixWorld();mesh.updateMatrixWorld();
 assert.equal(mesh.selectVisible(camera),1);
 assert.equal(g.drawRange.count,3);
 mesh.dispose();mesh.material.dispose();
});
test('native display excludes alpha and glass from AO without losing tiny-feature shadows',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f;
 const tri=(size)=>[[0,0,0],[size,0,0],[0,size,0]].flatMap((p)=>[...p,0,1,0,0,0]);
 const verts=new Float32Array([...tri(.01),...tri(1),...tri(1),...tri(1)]);
 const objects=['tiny','solid','glass','alpha'].map((name,i)=>({
  name,material:name==='tiny'?'solid':name,active:true,glass:name==='glass',
  collidable:true,vo:i*3,vc:3,io:i*3,ic:3
 }));
 const data={manifest:{objects,materials:{solid:{},glass:{},alpha:{maps:{opacity:'mask.png'}}}},
  vertices:verts,indices:new Uint32Array([0,1,2,0,1,2,0,1,2,0,1,2])};
 const d=f.nativeDisplay(data,new Map(),'balanced');
 const [tiny,solid,glass,alpha]=d.group.children;
 assert.equal(tiny.castShadow,false,'sub-5cm detail is the only omitted caster');
 assert.equal(solid.castShadow,true,'visible small and large shadows stay intact');
 assert.equal(glass.castShadow,false);
 assert.equal(alpha.castShadow,false);
 for(const mesh of [glass,alpha]){
  const before=mesh.geometry.drawRange.count;
  assert.equal(typeof mesh.onBeforeRender,'function');
  mesh.onBeforeRender(null,{overrideMaterial:new THREE.MeshNormalMaterial()});
  assert.equal(mesh.geometry.drawRange.count,0);
  mesh.onBeforeRender(null,{overrideMaterial:null});
  assert.equal(mesh.geometry.drawRange.count,before);
 }
 assert.equal(solid.onBeforeRender,THREE.Object3D.prototype.onBeforeRender);
 d.dispose();
});

test('#1671 face chunk lists mark exactly the chunks of a full scan, including moved faces',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f,proto=f.NativeInkMesh.prototype;
 let word=0x1671;const random=()=>{word=(Math.imul(word,1664525)+1013904223)>>>0;return word/4294967296;};
 const box=()=>{const x=(random()-.5)*120,y=(random()-.5)*20,z=(random()-.5)*120,s=1+random()*24;
  return {boundingBox:new THREE.Box3(new THREE.Vector3(x,y,z),new THREE.Vector3(x+s,y+s*random(),z+s))};};
 const unit=()=>new THREE.Vector3(random()-.5,random()-.5,random()-.5).normalize();
 for(let round=0;round<12;round++){
  const chunks=Array.from({length:40+Math.floor(random()*160)},box);
  // Same state machine twice: the subject uses face lists, the control scans every chunk.
  const make=list=>({chunks,_painted:new Uint8Array(chunks.length),_paintedCount:0,_lastViewValid:true,
   _faceChunks:list?proto._faceChunks:()=>null,_markPaintBounds:proto._markPaintBounds});
  const subject=make(true),control=make(false);
  const faces=Array.from({length:30},()=>{const u=unit(),v=new THREE.Vector3().crossVectors(u,unit()).normalize();
   return {atlas:{pad:1+Math.floor(random()*3),ppm:[2,4,32][Math.floor(random()*3)]},su:.2+random()*12,sv:.2+random()*12,
    origin:new THREE.Vector3((random()-.5)*120,(random()-.5)*20,(random()-.5)*120),u,v};});
  for(let i=0;i<600;i++){
   const face=faces[Math.floor(random()*faces.length)];
   if(random()<.02)face.origin.x+=(random()-.5)*30; // a moving (vehicle) face
   const a=face.atlas,pad=(a.pad-.5)/a.ppm;
   const u0=(random()-.2)*face.su*1.4,u1=u0+random()*face.su,v0=(random()-.2)*face.sv*1.4,v1=v0+random()*face.sv;
   const minU=Math.max(-pad,u0),maxU=Math.min(face.su+pad,u1),minV=Math.max(-pad,v0),maxV=Math.min(face.sv+pad,v1);
   if(!(minU<maxU&&minV<maxV))continue;
   subject._lastViewValid=control._lastViewValid=true;
   subject._markPaintBounds(face,minU,maxU,minV,maxV);control._markPaintBounds(face,minU,maxU,minV,maxV);
   assert.deepEqual(subject._painted,control._painted);
   assert.equal(subject._paintedCount,control._paintedCount);
   assert.equal(subject._lastViewValid,control._lastViewValid);
   if(control._paintedCount===chunks.length){subject._painted.fill(0);control._painted.fill(0);subject._paintedCount=control._paintedCount=0;}
  }
 }
});


test('native runtime runs are exact-sized typed arrays in original triangle order',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f;
 for(const order of [[],[0],[0,0,0],[0,1,0,1,2,2,0],Array.from({length:2000},(_,i)=>Math.floor(i/7)%31)]){
  const g=new THREE.BufferGeometry(),vertices=[];
  for(const tile of order){const x=tile*32;vertices.push(x,0,0,x+1,0,0,x,0,1);}
  g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  const mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial());
  const expected=[];for(let i=0;i<order.length;i++){if(!i||order[i]!==order[i-1])expected.push([mesh._triangleTile[i],i*3,(i+1)*3]);else expected.at(-1)[2]=(i+1)*3;}
  assert.equal(mesh._runTiles.length,expected.length);assert.equal(mesh._runStarts.length,expected.length);assert.equal(mesh._runEnds.length,expected.length);
  for(let i=0;i<expected.length;i++)assert.deepEqual([mesh._runTiles[i],mesh._runStarts[i],mesh._runEnds[i]],expected[i]);
  assert.equal(mesh._fragmentedRuns,expected.length>order.length/4);mesh.dispose();mesh.material.dispose();
 }
});

test('known-empty native binding skips only the explicitly fresh grid scan',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f,g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,0,1],3));
 const mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial());let scans=0;
 const paint={grid:{some(){scans++;return true;}},paintFaces:[],_pushQuad(){},clear(){}};
 mesh.bindPaint(paint,{knownEmpty:true});assert.equal(scans,0);assert.equal(mesh._paintedCount,0);
 mesh.bindPaint(paint);assert.equal(scans,1);assert.equal(mesh._paintedCount,mesh.chunks.length);
 mesh.dispose();mesh.material.dispose();
});

test('single-chunk painted faces hit O(1) _faceBoundChunk guard, invalidate on mutation, fail open out-of-bounds, and clean up',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f;
 const makeGeo=()=>{
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute([
   0,0,0, 2,0,0, 0,0,2,
   80,0,80, 82,0,80, 80,0,82,
  ],3));
  return g;
 };
 const makeFace=(x,z)=>({
  atlas:{pad:1,ppm:2},triangles:[0],su:2,sv:2,
  origin:new THREE.Vector3(x,0,z),u:new THREE.Vector3(1,0,0),v:new THREE.Vector3(0,0,1),
 });
 const g=makeGeo(),mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial());
 const A=makeFace(0,0),B=makeFace(80,80);
 const paint={grid:new Uint8Array(4),paintFaces:[A,B],_pushQuad(){},clear(){this.grid.fill(0);}};
 mesh.bindPaint(paint);
 assert.equal(mesh.chunks.length,2);
 assert.equal(mesh._faceBoundChunk?.length,2);
 assert.equal(mesh._faceBoundSnap?.length,0,'a fresh binding allocates no bounds pages');
 assert.deepEqual(Array.from(mesh._faceBoundChunk),[-1,-1]);

 let faceChunkCalls=0;
 const origFaceChunks=mesh._faceChunks.bind(mesh);
 mesh._faceChunks=function(face){faceChunkCalls++;return origFaceChunks(face);};

 // 1. First paint populates _faceBoundChunk[0]; second paint with different UVs hits O(1) guard.
 paint._pushQuad(A,0,0.5,0,0.5);
 assert.equal(faceChunkCalls,1);
 assert.equal(mesh._paintedCount,1);
 const chunkA=mesh._faceBoundChunk[0];
 assert.equal(mesh._faceBoundSnap[0].length,2*19,'the last page has only its existing chart slots');
 assert.ok(chunkA>=0&&mesh._painted[chunkA]===1);

 mesh._lastViewValid=true;
 paint._pushQuad(A,0.5,1.5,0.5,1.5);
 assert.equal(faceChunkCalls,1,'different UVs on same already-painted single-chunk face must skip _faceChunks');
 assert.equal(mesh._lastViewValid,true);
 // Direct caller without passing id also hits O(1) guard.
 mesh._markPaintBounds(A,0.2,0.8,0.2,0.8);
 assert.equal(faceChunkCalls,1,'direct _markPaintBounds call without id also hits O(1) guard');

 // 2. Mutating each transform/atlas scalar invalidates _faceBoundChunk[0] and falls through.
 const mutations=[
  ['u',()=>{A.u.x=1.01;}],
  ['v',()=>{A.v.z=1.01;}],
  ['su',()=>{A.su=2.1;}],
  ['sv',()=>{A.sv=2.1;}],
  ['atlas.pad',()=>{A.atlas.pad=2;}],
  ['atlas.ppm',()=>{A.atlas.ppm=4;}],
 ];
 for(let i=0;i<mutations.length;i++){
  const [label,mutate]=mutations[i],before=faceChunkCalls,d=i*0.05;
  mutate();
  paint._pushQuad(A,0.1+d,0.6+d,0.1+d,0.6+d);
  assert.equal(faceChunkCalls,before+1,`mutating ${label} must invalidate _faceBoundChunk and re-scan`);
  assert.equal(mesh._faceBoundChunk[0],chunkA);
 }
 // Moving origin into chunk 1 invalidates and marks chunk 1 painted.
 const beforeMove=faceChunkCalls;
 A.origin.set(80,0,80);
 paint._pushQuad(A,0.1,0.6,0.1,0.6);
 assert.equal(faceChunkCalls,beforeMove+1,'moving origin into another chunk must invalidate _faceBoundChunk');
 assert.equal(mesh._paintedCount,2);

 // 3. clearPainted() resets slots and releases backing storage.
 paint.clear();
 assert.equal(mesh._faceBoundSnap?.length,0);
 assert.deepEqual(Array.from(mesh._faceBoundChunk),[-1,-1]);
 assert.equal(mesh._paintedCount,0);
 A.origin.set(0,0,0);
 const beforeRebindPaint=faceChunkCalls;
 paint._pushQuad(A,0,0.5,0,0.5);
 assert.equal(faceChunkCalls,beforeRebindPaint+1,'after clearPainted, face re-scans and re-caches');
 assert.equal(mesh._paintedCount,1);
 assert.equal(mesh._faceBoundChunk[0],chunkA);

 // 4. Out-of-bounds UV outside cached chunk AABB must fall through conservatively (no false skip).
 const beforeOob=faceChunkCalls;
 mesh._lastViewValid=true;
 mesh._markPaintBounds(A,500,501,500,501);
 assert.equal(faceChunkCalls,beforeOob+1,'out-of-bounds UVs outside cached chunk AABB must not early-return');
 assert.equal(mesh._paintedCount,2,'conservative fail-open marks all chunks painted');
 assert.equal(mesh._lastViewValid,false);

 // 5. set geometry(next) and dispose() null _faceBoundChunk and _faceBoundSnap.
 const g2=makeGeo();
 mesh.geometry=g2;
 assert.equal(mesh._faceBoundChunk,null);
 assert.equal(mesh._faceBoundSnap,null);
 mesh.bindPaint(paint);
 assert.equal(mesh._faceBoundChunk?.length,2);
 assert.equal(mesh._faceBoundSnap?.length,0,'a fresh binding allocates no bounds pages');
 mesh.dispose();
 assert.equal(mesh._faceBoundChunk,null);
 assert.equal(mesh._faceBoundSnap,null);
 mesh.material.dispose();
});

test('bindPaint preserves _iwIssue570Aware flag on wrappedPush and forwards all 18 arguments',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f;
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,0,1],3));
 const mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial());

 let receivedArgs=null;
 const pushAware=function(){receivedArgs=Array.from(arguments);return 'ok';};
 pushAware._iwIssue570Aware=true;
 const paintAware={grid:new Uint8Array(4),paintFaces:[],_pushQuad:pushAware,clear(){}};
 mesh.bindPaint(paintAware);
 assert.equal(paintAware._pushQuad._iwIssue570Aware,true);
 const face={atlas:{pad:1,ppm:2},su:1,sv:1,origin:new THREE.Vector3(),u:new THREE.Vector3(1,0,0),v:new THREE.Vector3(0,0,1)};
 const args=[face,0,1,0,1,6,7,8,9,10,11,12,13,14,15,16,17,'mode-18'];
 assert.equal(paintAware._pushQuad(...args),'ok');
 assert.equal(receivedArgs.length,18);
 assert.equal(receivedArgs[17],'mode-18');

 const pushPlain=function(){};
 const paintPlain={grid:new Uint8Array(4),paintFaces:[],_pushQuad:pushPlain,clear(){}};
 mesh.bindPaint(paintPlain);
 assert.equal(paintPlain._pushQuad._iwIssue570Aware,false);

 mesh.dispose();mesh.material.dispose();
});

test('selectVisible rejects flat floor chunk whose bounding sphere hits frustum but AABB misses',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f;
 const g=new THREE.BufferGeometry();
 // Flat floor quad at y = 0 spanning [-8, 8] in X and Z (boundingSphere radius ~11.31, boundingBox y in [0, 0]).
 g.setAttribute('position',new THREE.Float32BufferAttribute([
  -8,0,-8, 8,0,-8, 8,0,8,
  -8,0,-8, 8,0,8, -8,0,8,
 ],3));
 const mesh=new f.NativeInkMesh(g,new THREE.MeshBasicMaterial(),32);
 const camera=new THREE.PerspectiveCamera(45,1,0.1,100);
 // Camera at y = 5 looking straight up-forward along -Z from z = 10: bottom plane stays above y = 1 at z in [-8, 8],
 // so the sphere (y up to +11.31) intersects the frustum while the flat AABB (y = 0) is strictly outside.
 camera.position.set(0,5,10);
 camera.lookAt(0,12,-10);
 camera.updateMatrixWorld();
 mesh.updateMatrixWorld();
 const view=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(mesh.matrixWorld);
 const frustum=new THREE.Frustum().setFromProjectionMatrix(view,camera.coordinateSystem,camera.reversedDepth);
 assert.equal(frustum.intersectsSphere(mesh.chunks[0].boundingSphere),true,'precondition: sphere intersects frustum');
 assert.equal(frustum.intersectsBox(mesh.chunks[0].boundingBox),false,'precondition: AABB misses frustum');
 assert.equal(mesh.selectVisible(camera),0,'AABB gate culls flat floor false positive');
 assert.equal(g.drawRange.count,0);
 mesh.dispose();mesh.material.dispose();
});

test('high-cov-stencil-bypass is OFF by default and bypasses stencil only when opted in at >= 72% turf coverage',async()=>{
 const f=await nativeFixture({renderOnly:true}),{THREE}=f;
 function makeMesh(counts,turfTotal){
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,0,1],3));
  g.setAttribute('paintUv',new THREE.Float32BufferAttribute([0,0,1,0,0,1],2));
  const mat=new THREE.MeshBasicMaterial();
  mat.userData={uniforms:{uPaint:{value:new THREE.Texture()}}};
  const mesh=new f.NativeInkMesh(g,mat);
  const rt={stencilBuffer:true};
  const renderer={getRenderTarget(){return rt;}};
  const paint={renderer,grid:new Uint8Array([1,1,1,1]),counts,turfTotal,_pushQuad(){},clear(){}};
  mesh.bindPaint(paint);
  const camera=new THREE.PerspectiveCamera(60,1,0.1,50);
  camera.position.set(0,5,5);camera.lookAt(0,0,0);camera.updateMatrixWorld();mesh.updateMatrixWorld();
  return {mesh,renderer,camera,paint};
 }
 // Default OFF: even at 80% turf coverage, stencil mask stays active.
 const def=makeMesh([400,400],1000);
 def.mesh.onBeforeRender(def.renderer,{},def.camera);
 assert.equal(def.mesh._stencilMask.material.visible,true,'default keeps stencil mask visible at 80%');
 assert.equal(def.mesh.material.stencilWrite,true,'default keeps stencilWrite active at 80%');
 def.mesh.dispose();def.mesh.material.dispose();

 // Opt-in experiment: active below 72%, bypassed at >= 72%.
 const exp=makeMesh([350,350],1000);
 exp.mesh._highCovStencilBypass=true;
 exp.mesh.onBeforeRender(exp.renderer,{},exp.camera);
 assert.equal(exp.mesh._stencilMask.material.visible,true,'experiment keeps stencil below 72% (70%)');
 assert.equal(exp.mesh.material.stencilWrite,true,'experiment keeps stencilWrite below 72%');
 exp.paint.counts[0]=360;exp.paint.counts[1]=360; // 72.0%
 exp.mesh.onBeforeRender(exp.renderer,{},exp.camera);
 assert.equal(exp.mesh._stencilMask.material.visible,false,'experiment hides stencil mask at >= 72%');
 assert.equal(exp.mesh.material.stencilWrite,false,'experiment disables stencilWrite at >= 72%');
 exp.mesh.dispose();exp.mesh.material.dispose();
});


test('native ink bounds storage grows only for touched pages and leaves atlas/source order intact', async () => {
 const f=await nativeFixture({renderOnly:true}),{THREE}=f,geometry=new THREE.BufferGeometry(),count=257;
 const positions=new Float32Array(count*9),faces=[];
 const u=new THREE.Vector3(1,0,0),v=new THREE.Vector3(0,0,1),atlas={pad:1,ppm:2};
 for(let i=0;i<count;i++){
  const x=i*32;
  positions.set([x,0,0,x+1,0,0,x,0,1],i*9);
  faces.push({atlas,triangles:[i],su:2,sv:2,origin:new THREE.Vector3(x,0,0),u,v});
 }
 geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
 const mesh=new f.NativeInkMesh(geometry,new THREE.MeshBasicMaterial(),16,{willBindPaint:true});
 const atlasOrder=[],paint={paintFaces:faces,grid:new Uint8Array(1),_pushQuad(face){atlasOrder.push(face.triangles[0]);},clear(){atlasOrder.length=0;}};
 const snapshotBytes=()=>{
  const cache=mesh._faceBoundSnap;
  return ArrayBuffer.isView(cache)?cache.byteLength:cache?.reduce((sum,page)=>sum+(page?.byteLength||0),0)||0;
 };
 const camera=new THREE.OrthographicCamera(-10000,10000,100,-100,.1,500);
 camera.position.set(0,70,15);camera.lookAt(0,0,0);camera.updateMatrixWorld();mesh.updateMatrixWorld();
 const selected=[256,0,66,17,255],expected=selected.slice().sort((a,b)=>a-b).flatMap(i=>[i*3,i*3+1,i*3+2]);
 try {
  mesh.bindPaint(paint,{knownEmpty:true});
  assert.equal(snapshotBytes(),0);
  assert.equal(mesh.selectVisible(camera),0);
  for(const id of selected)paint._pushQuad(faces[id],0,1,0,1);
  assert.deepEqual(atlasOrder,selected,'atlas calls pass through in insertion order');
  assert.equal(snapshotBytes(),(64*3+1)*19*8);
  assert.equal(mesh.selectVisible(camera),selected.length);
  assert.deepEqual(Array.from(geometry.index.array.subarray(0,geometry.drawRange.count)),expected,'transparent draw remains in source order');
  paint.clear();
  assert.equal(snapshotBytes(),0);
  assert.equal(mesh.selectVisible(camera),0);
  for(const id of selected)paint._pushQuad(faces[id],0,1,0,1);
  assert.deepEqual(atlasOrder,selected);
  mesh.selectVisible(camera);
  assert.deepEqual(Array.from(geometry.index.array.subarray(0,geometry.drawRange.count)),expected);

  // A replacement paint owner starts with no pages even though the old
  // owner still exists (for example while its previous stage tears down).
  const nextOrder=[];
  const nextPaint={paintFaces:faces,grid:new Uint8Array(1),_pushQuad(face){nextOrder.push(face.triangles[0]);},clear(){nextOrder.length=0;}};
  mesh.bindPaint(nextPaint,{knownEmpty:true});
  assert.equal(snapshotBytes(),0);
  assert.equal(mesh.selectVisible(camera),0);
  nextPaint._pushQuad(faces[256],0,1,0,1);
  assert.equal(snapshotBytes(),19*8,'the new owner allocates only the partial last page');
  paint.clear();
  assert.deepEqual(nextOrder,[256],'clearing the retired paint owner cannot clear the new atlas');
  assert.equal(mesh.selectVisible(camera),1);
  assert.deepEqual(Array.from(geometry.index.array.subarray(0,geometry.drawRange.count)),[768,769,770]);
  assert.equal(snapshotBytes(),19*8);
 } finally {mesh.dispose();mesh.material.dispose();}
 assert.equal(mesh._faceBoundSnap,null,'disposal releases the final replacement page');
});
