import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeFixture} from './fixture.mjs';

test('same native atlas repack retains only previously marked charts, including visual-only ink',async()=>{
 const {THREE,NativeInkMesh}=await nativeFixture({renderOnly:true});
 const v=(x,y,z)=>new THREE.Vector3(x,y,z);
 function geometry(){
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,0,1,2,0,0,3,0,0,2,0,1],3));
  return g;
 }
 const faces=[0,2].map((x,i)=>({origin:v(x,0,0),u:v(1,0,0),v:v(0,0,1),su:1,sv:1,triangles:[i],atlas:{ppm:30,pad:2}}));
 const paint={_pushQuad(){},clear(){},paintFaces:faces,grid:new Uint8Array(32)};
 const material=new THREE.MeshBasicMaterial(), mesh=new NativeInkMesh(geometry(),material,16,{willBindPaint:true});
 const camera=new THREE.OrthographicCamera(-3,3,3,-3,.1,20);
 camera.position.set(1,6,0);camera.up.set(0,0,-1);camera.lookAt(1,0,0);camera.updateMatrixWorld();
 const draw=()=>{mesh.selectVisible(camera);return Array.from(mesh.geometry.index.array.slice(0,mesh.geometry.drawRange.count));};
 function repack(){
  // Actual quality caller snapshots before geometry replacement and rebinds
  // after the same PaintSystem has received its newly packed atlas.
  const coverage=mesh.capturePaintCoverage?.(paint);
  mesh.geometry.dispose();mesh.geometry=geometry();
  mesh.bindPaint(paint,{coverage});
 }
 try{
  mesh.bindPaint(paint,{knownEmpty:true});repack();assert.deepEqual(draw(),[]);
  paint._pushQuad(faces[1],.2,.8,.2,.8);assert.deepEqual(draw(),[3,4,5]);
  assert.equal(paint.grid.some(Boolean),false);
  repack();assert.deepEqual(draw(),[3,4,5],'do not hide cosmetic chart or wake the other chart in its tile');
  repack();assert.deepEqual(draw(),[3,4,5],'second resize retains the same exact original indices');
  paint.clear();repack();assert.deepEqual(draw(),[]);
  paint._pushQuad(faces[0],.2,.8,.2,.8);assert.deepEqual(draw(),[0,1,2]);
  const different={...paint,grid:new Uint8Array(32)};
  mesh.bindPaint(different,{coverage:mesh.capturePaintCoverage?.(paint),knownEmpty:true});
  assert.deepEqual(draw(),[],'a new paint owner must not inherit old chart marks');
 }finally{mesh.dispose();material.dispose();}
});

test('an atlas repack with equal tile bounds but changed triangle ownership uses safe visibility',async()=>{
 const {THREE,NativeInkMesh}=await nativeFixture({renderOnly:true});
 const v=(x,y,z)=>new THREE.Vector3(x,y,z);
 const tri=(x,z,s)=>[x,0,z,x+s,0,z,x,0,z+s];
 function geometry(x){
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute([...tri(0,0,2),...tri(20,0,2),...tri(x,.4,.5)],3));
  return g;
 }
 const faces=[0,20,.4].map((x,i)=>({origin:v(x,0,i===2?.4:0),u:v(1,0,0),v:v(0,0,1),su:2,sv:2,triangles:[i],atlas:{ppm:30,pad:2}}));
 const paint={_pushQuad(){},clear(){},paintFaces:faces,grid:new Uint8Array(4)};
 const camera=new THREE.OrthographicCamera(-16,16,4,-4,.1,12);
 camera.position.set(11,6,0);camera.up.set(0,0,-1);camera.lookAt(11,0,0);camera.updateMatrixWorld();
 const material=new THREE.MeshBasicMaterial(),mesh=new NativeInkMesh(geometry(.4),material,16,{willBindPaint:true});
 const draw=()=>{mesh.selectVisible(camera);return Array.from(mesh.geometry.index.array.slice(0,mesh.geometry.drawRange.count));};
 const bounds=()=>mesh.chunks.map(c=>[c.userData.nativeTile,c.boundingBox.min.toArray(),c.boundingBox.max.toArray()]);
 try{
  mesh.bindPaint(paint,{knownEmpty:true}); paint._pushQuad(faces[2],.1,.4,.1,.4);
  assert.deepEqual(draw(),[6,7,8]);
  const originalBounds=bounds(),coverage=mesh.capturePaintCoverage?.(paint);
  faces[2].origin.x=20.4;mesh.geometry.dispose();mesh.geometry=geometry(20.4);
  assert.deepEqual(bounds(),originalBounds,'the bounding boxes do not detect the remap');
  mesh.bindPaint(paint,{coverage});
  assert.deepEqual(draw(),[6,7,8],'fall back to all tiles but retain exact known chart');
  const previous=mesh.capturePaintCoverage?.(paint);paint.clear();
  mesh.geometry.dispose();mesh.geometry=geometry(20.4);mesh.bindPaint(paint,{coverage:previous});
  assert.deepEqual(draw(),[],'a clear invalidates marked count even after coverage capture');
  assert.equal(mesh._paintedCount,0);
 }finally{mesh.dispose();material.dispose();}
});
