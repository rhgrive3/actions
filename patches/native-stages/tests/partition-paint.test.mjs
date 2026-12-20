import test from 'node:test';
import assert from 'node:assert/strict';
import {addPartitionPaint} from '../tools/experimental/partition-paint.mjs';
import {unpackFaces} from '../runtime/prebuilt-format.mjs';

test('Inkblot adds the partition walls after the top charts and leaves glass and rail dry', () => {
  const objects = ['MPlate_1__PegBoard', 'GrassCase_1__GlassMirror', 'DactRail_1__UplandPartition_NP']
    .map(part => ({name:'Lft_UplandPartition_17489653454497578966__'+part, collidable:true, paintable:false}));
  const m = {objects, geometry:{paintFaces:0}, gridCells:0};
  const triangles = [], normals = [], objectIds = [];
  function panel(id, a, b, c, d, n) {
    triangles.push(...a,...b,...c,...a,...c,...d);
    normals.push(...n,...n);
    objectIds.push(id,id);
  }
  // Wall triangles come first in the source, but the old top IDs must survive.
  for (let i=0; i<18; i++) {
    const id = i<16 ? 0 : i-15;
    panel(id,[0,4,i],[1,4,i],[1,9,i],[0,9,i],[0,0,1]);
  }
  // Two adjacent tiles share the first of four horizontal planes.
  for (let i=0; i<5; i++) {
    const y = 10+Math.max(0,i-1);
    panel(0,[i,y,0],[i,y,1],[i+1,y,1],[i+1,y,0],[0,1,0]);
  }
  const data = {
    triangles:Float32Array.from(triangles), normals:Float32Array.from(normals),
    objectIds:Uint32Array.from(objectIds), flags:new Uint32Array(objectIds.length).fill(1),
    triangleFace:new Int32Array(objectIds.length).fill(-1), faceF64:new Float64Array(),
    faceI32:new Int32Array(), mask:new Uint8Array(), faceTriangleOffsets:new Uint32Array(1),
    faceTriangles:new Uint32Array(),
  };
  addPartitionPaint(data,m);
  const faces = unpackFaces(data.faceF64,data.faceI32,data.faceTriangleOffsets,data.faceTriangles);
  assert.deepEqual(objects.map(o=>o.paintable),[true,false,false]);
  assert.equal(faces.length,20);
  for (const [t,id] of objectIds.entries()) {
    const face = data.triangleFace[t];
    if (id!==0) {
      assert.equal(face,-1);
      assert.equal(data.flags[t],1);
      continue;
    }
    assert.equal(data.flags[t],3);
    assert.ok(normals[3*t+1] ? face>=0 && face<4 : face>=4);
    assert.ok(faces[face].triangles.includes(t));
    const {grid,nu,nv} = faces[face];
    assert.ok(data.mask.subarray(grid,grid+nu*nv).some(Boolean));
  }
});
