import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

test('native overlay only admits authentic final display topology and keeps per-face culling on rebuild', async () => {
  const f = await fixture({ fullRuntime: true, extraExports: `
    export { nativeDisplay, nativeInkGeometry, bindNativeInkTopology } from './patches/native-stages/runtime/native-render.mjs';
    export { NATIVE_INK_TOPOLOGY_PROFILES as profiles } from './patches/native-stages/runtime/native-zfighting-profiles.mjs';
    export { NativeInkMesh } from './patches/native-stages/runtime/native-ink-chunks.mjs';` });
  const profile=f.profiles.inkblot,p=profile.owners[0],T=f.THREE,objects=Array.from({length:p.owner+1},()=>({active:false}));
  const material='opaque-floor';
  objects[p.owner]={active:true,name:p.name,material,collidable:true,paintable:true,vo:0,io:0,vc:p.display.length*3,ic:(p.display.at(-1)[0]+1)*3};
  const vertices=new Float32Array(p.display.length*24), indices=new Uint32Array(objects[p.owner].ic);
  for(const [i,[local,xyz]] of p.display.entries())for(let k=0;k<3;k++){
    const at=i*3+k;
    vertices.set([...xyz.slice(k*3,k*3+3),0,1,0,0,0],at*8);
    indices[local*3+k]=at;
  }
  const max=p.rows.at(-1)[0]+1,triangles=new Float32Array(max*9),objectIds=new Uint32Array(max);
  const faces=[];
  for(const [tri,id,xyz] of p.rows){
    triangles.set(xyz,tri*9);objectIds[tri]=p.owner;
    faces[id]??={id,turf:true,paintable:true,wall:false,triangles:[],atlas:{x:40+id%31,y:90,pad:2,ppm:12},
      su:24,sv:24,origin:new T.Vector3(-14,4,-12),n:new T.Vector3(0,1,0),
      u:new T.Vector3(1,0,0),v:new T.Vector3(0,0,1)};
    faces[id].triangles.push(tri);
  }
  const d={manifest:{id:'inkblot',bounds:{minX:-18,maxX:18,minZ:-16,maxZ:16},
    materials:{[material]:{tint:'#777777'}}, geometry:{bakedDedup:true}, objects},
    sourceMetrics:{stageSha256:"served-stage-sha",sourceStageSha256:profile.stageSha},vertices,indices,triangles,objectIds};
  // Preserve the authored sparse face IDs; paintFaces only lists packed charts.
  const level={data:d,faces};
  const opts={captureInkDisplayPositions:true}, create=()=>f.nativeDisplay(d,new Map(),'low',opts);
  const display=create();
  assert.equal(display.inkTopology,profile);
  assert(f.bindNativeInkTopology(level,display.inkTopology));
  const paint={size:256,paintFaces:faces.filter(Boolean),_pushQuad(){},clear(){}};
  // Build the same owner twice; geometry is rebuilt without recapturing the
  // display or moving any of the authoritative chart membership arrays.
  const before=triangles.slice(), geo=f.nativeInkGeometry(level,paint),again=f.nativeInkGeometry(level,paint);
  assert.equal(geo.getAttribute('position').count,p.rows.reduce((n,row)=>n+row[3].length,0)*3);
  assert.deepEqual(again.getAttribute('position').array,geo.getAttribute('position').array);
  assert(geo.getAttribute('nativeInkLift').array.some(y=>y>.02));
  assert.deepEqual(again.getAttribute('paintUv').array,geo.getAttribute('paintUv').array);
  assert.deepEqual(before,triangles);
  const materialObj=new T.MeshBasicMaterial(), mesh=new f.NativeInkMesh(geo,materialObj).bindPaint(paint,{knownEmpty:true});
  assert.equal(mesh._faceIndex.size,paint.paintFaces.length,'mapped faces keep sparse culling');
  assert.equal(mesh._faceStart.at(-1),geo.getAttribute('position').count/3);
  assert.equal(paint.paintFaces.reduce((n,f)=>n+f.triangles.length,0),p.rows.length);
  d.sourceMetrics.sourceStageSha256='not-the-authenticated-stage';
  const wrongHash=create();assert.equal(wrongHash.inkTopology,null);
  d.sourceMetrics.sourceStageSha256=profile.stageSha;
  vertices[0]+=.001;
  const wrongDisplay=create();assert.equal(wrongDisplay.inkTopology,null);
  const collisionAt=p.rows[0][0]*9;
  triangles[collisionAt]+=.001;
  assert.equal(f.bindNativeInkTopology(level,profile),false);
  const fallback=f.nativeInkGeometry(level,paint);
  assert.equal(fallback.getAttribute('position').count,p.rows.length*3);
  assert.equal(fallback.getAttribute('nativeInkLift'),undefined);
  mesh.dispose();geo.dispose();again.dispose();fallback.dispose();materialObj.dispose();
  display.dispose();wrongHash.dispose();wrongDisplay.dispose();
});
