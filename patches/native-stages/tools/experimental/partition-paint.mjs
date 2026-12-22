import assert from 'node:assert/strict';
import {FACE_I32} from '../../runtime/prebuilt-format.mjs';
import {rebuildCaterrrPaint} from '../caterrr-glb-convert.mjs';

function append(a,b){
  const result=new a.constructor(a.length+b.length);
  result.set(a); result.set(b,a.length); return result;
}
export function addPartitionPaint(data,m){
  const oid=m.objects.findIndex(o=>o.name==='Lft_UplandPartition_17489653454497578966__MPlate_1__PegBoard');
  assert(oid>=0 && m.objects[oid].collidable && !m.objects[oid].paintable);
  // Keep the existing four top charts and their grid offsets stable. The
  // vertical panels share the same object, unlike the glass and NP rail.
  appendCharts(data,m,oid,(ny,y)=>ny>=.98 && y>=9.4,10,4);
  appendCharts(data,m,oid,ny=>Math.abs(ny)<=.2,32,16);
  m.objects[oid].paintable=true;
}

function appendCharts(data,m,oid,include,triangleCount,chartCount){
  const flags=new Uint32Array(data.flags.length),areas=new Float32Array(flags.length);
  for(let t=0;t<flags.length;t++){
    if(data.objectIds[t]!==oid || !include(data.normals[3*t+1],data.triangles[t*9+1]))continue;
    assert.equal(data.flags[t],1);
    assert.equal(data.triangleFace[t],-1);
    flags[t]=data.flags[t]=3;
    const [x,y,z,a,b,c,l,h,n]=data.triangles.subarray(9*t,9*t+9);
    areas[t]=Math.hypot((b-y)*(n-z)-(c-z)*(h-y),(c-z)*(l-x)-(a-x)*(n-z),(a-x)*(h-y)-(b-y)*(l-x))/2;
  }
  const paint=rebuildCaterrrPaint({...data,flags,areas});
  assert.equal(paint.faceTriangles.length,triangleCount);
  assert.equal(paint.faceI32.length/FACE_I32,chartCount);
  for(const t of paint.faceTriangles)data.triangleFace[t]=m.geometry.paintFaces+paint.triangleFace[t];
  for(let i=2;i<paint.faceI32.length;i+=FACE_I32)paint.faceI32[i]+=m.gridCells;
  paint.faceTriangleOffsets=paint.faceTriangleOffsets.slice(1).map(v=>v+data.faceTriangles.length);
  for(const k of ['mask','faceTriangleOffsets','faceTriangles','faceF64','faceI32'])data[k]=append(data[k],paint[k]);
  m.gridCells=data.mask.length;
  m.prebuiltFaces=m.geometry.paintFaces=data.faceI32.length/FACE_I32;
  m.chartMaxPlaneError=Math.max(m.chartMaxPlaneError||0,paint.chartMaxPlaneError||0);
}
