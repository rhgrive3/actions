// node add-placed-objects.mjs <hydrated lightweight root> <placed root> <fresh output root> [ids...]
// Append a reviewed static pose. Preserve legacy triangle / paint IDs except
// when explicitly removing a hidden, collidable rule variant before the append.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {addPartitionPaint} from './partition-paint.mjs';
import {collision, buildSourceBVH} from '../../runtime/source-convert.mjs';
import {PREBUILT_CHUNK_BYTES, FACE_I32, FACE_F64} from '../../runtime/prebuilt-format.mjs';
import {rebuildCaterrrPaint} from '../caterrr-glb-convert.mjs';

const plans = JSON.parse(fs.readFileSync(new URL('./placed-objects.json', import.meta.url)));
const hash = b => createHash('sha256').update(b).digest('hex');
const [base, placed, output, ...selected] = process.argv.slice(2);
function read(dir, id, digest) {
  const raw = fs.readFileSync(path.join(dir,id,'stage.json'));
  assert.equal(hash(raw), digest);
  const record = JSON.parse(raw);
  assert.equal(record.id, id);
  function array(name) {
    const spec = record.arrays[name];
    const bytes = Buffer.concat(spec.chunks.map(c => {
      const data = fs.readFileSync(path.join(dir,id,c.file));
      assert.equal(hash(data),c.sha256);
      return data;
    }));
    return new globalThis[spec.type](bytes.buffer, bytes.byteOffset, spec.length);
  }
  return {record,array};
}
function append(original, extra) {
  const out = new original.constructor(original.length + extra.length);
  out.set(original); out.set(extra,original.length);
  return out;
}
function writeArray(dir, data, name) {
  const bytes = Buffer.from(data.buffer,data.byteOffset,data.byteLength), chunks = [];
  for (let at=0; at<bytes.length; at+=PREBUILT_CHUNK_BYTES) {
    const buf = bytes.subarray(at,at+PREBUILT_CHUNK_BYTES);
    const file = name+'.'+chunks.length+'.bin';
    fs.writeFileSync(path.join(dir,file),buf);
    chunks.push({file,bytes:buf.length,sha256:hash(buf)});
  }
  return {type:data.constructor.name,length:data.length,chunks};
}

// Copy only referenced compressed slices. Shared bunker materials have identical
// payloads across maps, so keep their content-addressed packs reusable.
function copyTextures(dest, source, materials) {
  const used = new Set();
  for (const key of materials) {
    const material = source.materials[key];
    assert(!Object.hasOwn(dest.materials,key));
    dest.materials[key] = material;
    for (const f of [material.albedo,...Object.values(material.maps)]) if (f) used.add(f);
  }
  const groups = new Map();
  const refs = new Map(source.prebuiltTexturePacks.map(p=>[p.file,p]));
  for (const file of [...used].sort()) {
    const variants = source.prebuiltTextures[file];
    assert(variants);
    const roles = dest.prebuiltTextures[file] ??= {};
    for (const [role,variant] of Object.entries(variants)) {
      if (roles[role]) { assert.equal(roles[role].sha256,variant.sha256); continue; }
      const {pack,offset,bytes,sha256} = variant;
      const data = Buffer.alloc(bytes);
      const fd = fs.openSync(path.join(placed,pack),'r');
      try { assert.equal(fs.readSync(fd,data,0,bytes,offset),bytes); }
      finally { fs.closeSync(fd); }
      assert(bytes<=PREBUILT_CHUNK_BYTES && hash(data)===sha256);
      const group = refs.get(pack).group;
      if (!groups.has(group)) groups.set(group,[]);
      const slice = roles[role] = {...variant};
      groups.get(group).push({data,slice});
    }
  }
  for (const [group,items] of groups) {
    let pending = [], total = 0;
    function flush() {
      if (!pending.length) return;
      const data = Buffer.concat(pending.map(x=>x.data));
      const sha256 = hash(data), file = 'packs/'+sha256.slice(0,32)+'.bin';
      const out = path.join(output,file);
      if (!fs.existsSync(out)) fs.writeFileSync(out,data);
      for (const {slice} of pending) slice.pack=file;
      dest.prebuiltTexturePacks.push({file,group,bytes:total,sha256});
      pending = [];
      total = 0;
    }
    for (const item of items) {
      if (total+item.data.length>PREBUILT_CHUNK_BYTES) flush();
      item.slice.offset = total;
      pending.push(item);
      total += item.data.length;
    }
    flush();
  }
}

// Crableg had a second elevator overlapping the left one. The renderer hid it,
// but its old BVH, paint charts and nav support were still live. Remove its
// contiguous ranges together. Rebuilding collision from the optimized display
// would lose collision-only triangles on unrelated meshes.
function removeHiddenElevator(old, names) {
  const m = old.record.manifest;
  assert.equal(m.id,'crableg');
  const ids = names.map(name=>m.objects.findIndex(o=>o.name===name));
  assert.equal(ids.length,2);
  assert(ids[0]>=0 && ids[1]===ids[0]+1);
  const [first,last] = ids.map(i=>m.objects[i]);
  assert.equal(first.vo+first.vc,last.vo);
  assert.equal(first.io+first.ic,last.io);
  const data = Object.fromEntries(Object.keys(old.record.arrays).map(k=>[k,old.array(k)]));
  const {faceI32,faceTriangleOffsets:offsets,objectIds} = data;
  const start = objectIds.indexOf(ids[0]), end = objectIds.lastIndexOf(ids[1])+1;
  const faceObjects = faceI32.filter((_,i)=>i%FACE_I32===3);
  const lo = faceObjects.indexOf(ids[0]), hi = faceObjects.lastIndexOf(ids[1])+1;
  for (const [objects,a,b] of [[objectIds,start,end],[faceObjects,lo,hi]]) {
    assert(a>=0 && b>a);
    assert(objects.every((o,j)=>ids.includes(o)===(j>=a && j<b)));
  }
  const cut = (key,a,b,stride=1)=>{
    const values = data[key];
    data[key] = append(values.subarray(0,a*stride),values.subarray(b*stride));
  };
  const released = offsets[hi]-offsets[lo];
  const gridStart = faceI32[lo*FACE_I32+2], gridEnd = faceI32[hi*FACE_I32+2];
  assert(gridEnd>gridStart);
  cut('mask',gridStart,gridEnd);
  cut('faceTriangles',offsets[lo],offsets[hi]);
  cut('faceTriangleOffsets',lo,hi);
  cut('faceF64',lo,hi,FACE_F64);
  cut('faceI32',lo,hi,FACE_I32);
  for(let i=lo;i<data.faceTriangleOffsets.length;i++)data.faceTriangleOffsets[i]-=released;
  for(let i=lo*FACE_I32+2;i<data.faceI32.length;i+=FACE_I32)data.faceI32[i]-=gridEnd-gridStart;
  for(const [key,stride] of Object.entries({triangles:9,normals:3,flags:1,objectIds:1,triangleFace:1}))
    cut(key,start,end,stride);
  const remap = (list,a,b)=>{
    for(let i=0;i<list.length;i++){
      assert(list[i]<a || list[i]>=b);
      if(list[i]>=b)list[i]-=b-a;
    }
  };
  remap(data.triangleFace,lo,hi);
  remap(data.faceTriangles,start,end);
  cut('vertices',first.vo,last.vo+last.vc,8);
  cut('indices',first.io,last.io+last.ic);
  const vc = first.vc+last.vc, ic = first.ic+last.ic;
  for(const o of m.objects.slice(ids[1]+1)){o.vo-=vc;o.io-=ic;}
  for(const o of [first,last]){
    assert(o.name.startsWith('FldObj_Spider00_VlfElevator_'));
    Object.assign(o,{active:false,collidable:false,paintable:false,vo:first.vo,io:first.io,ic:0,vc:0});
  }
  Object.assign(m.geometry,{triangles:data.indices.length/3,vertices:data.vertices.length/8,
    collisionTriangles:data.objectIds.length,paintFaces:data.faceI32.length/FACE_I32});
  m.gridCells=data.mask.length;
  old.record.arrays.faceTriangles.length=data.faceTriangles.length;
  old.array = key=>data[key];
}

// A single GLB primitive can contain distant copies (including boards at the
// spawn pads). The plan identifies complete islands by half-open triangle
// ranges in the pinned input. Retain only used vertices with their original UVs.
function subsetMesh(part, vb, ib, ranges) {
  if (!ranges) return [vb,ib];
  const vertices = [], indices = [], remap = new Map();
  const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity];
  let previous = 0;
  for (const [start,end] of ranges) {
    assert(Number.isInteger(start) && Number.isInteger(end) &&
      start>=previous && start<end && end*3<=ib.length);
    previous = end;
    for(let i=start*3;i<end*3;i++){
      const index = ib[i];
      assert(index*8+8<=vb.length);
      if (!remap.has(index)) {
        remap.set(index,remap.size);
        vertices.push(...vb.subarray(index*8,index*8+8));
        for (let j=0;j<3;j++) {
          min[j]=Math.min(min[j],vb[index*8+j]);
          max[j]=Math.max(max[j],vb[index*8+j]);
        }
      }
      indices.push(remap.get(index));
    }
  }
  assert(indices.length);
  const center = min.map((x,j)=>(x+max[j])/2);
  let radius = 0;
  for(let i=0;i<vertices.length;i+=8)
    radius=Math.max(radius,Math.hypot(vertices[i]-center[0],vertices[i+1]-center[1],vertices[i+2]-center[2]));
  Object.assign(part,{vc:remap.size,ic:indices.length,bounds:[min,max],boundingSphere:[...center,radius]});
  return [Float32Array.from(vertices),Uint32Array.from(indices)];
}

// Wahoo's solid centre disk shares its draw object with signs all over the
// stage. Split just its fan into the last lightweight object, before the GLB
// additions. Keep all existing base IDs and reuse the original UVs and paint.
function splitCarouselFloor(old) {
  const m=old.record.manifest, list=m.objects;
  const source=list.find(o=>o.name==='Fld_Carousel03_M_Graffiti3DKanbanSet02__Graffiti3DKanbanSet03');
  assert(source?.active && !source.collidable && source.ic===1812*3);
  const vertices=old.array('vertices'), indices=old.array('indices');
  const {vo,vc,io,ic}=source;
  const vb=vertices.slice(vo*8,(vo+vc)*8), ib=indices.slice(io,io+ic);
  const floor={...source,name:'Fld_Carousel03_CenterDisk',collidable:true,paintable:true};
  const [fv,fi]=subsetMesh(floor,vb,ib,[[624,664]]);
  const [sv,si]=subsetMesh(source,vb,ib,[[0,624],[664,ic/3]]);
  assert.equal(floor.vc,41);
  assert.equal(floor.vc+source.vc,vc);
  for(let i=0;i<fv.length;i+=8){
    assert.equal(fv[i+1],13);
    assert(Math.hypot(fv[i],fv[i+2])<5.16);
  }
  vertices.set(sv,vo*8);
  indices.set(si,io);
  vertices.copyWithin((vo+source.vc)*8,(vo+vc)*8);
  indices.copyWithin(io+source.ic,io+ic);
  for(const o of list.slice(list.indexOf(source)+1)){o.vo-=floor.vc;o.io-=floor.ic;}
  floor.vo=vertices.length/8-floor.vc;
  floor.io=indices.length-floor.ic;
  vertices.set(fv,floor.vo*8);
  indices.set(fi,floor.io);
  const id=list.push(floor)-1;
  const read=old.array;
  old.array=k=>k==='vertices'?vertices:k==='indices'?indices:read(k);
  const col=collision({objects:[floor],vertices,indices});
  assert.equal(col.flags.length,40);
  assert(col.areas.every((area,t)=>area>2 && area<2.1 && col.normals[3*t+1]>.999));
  col.objectIds.fill(id);
  return col;
}

function add(id,plan) {
  const old = read(base,id,plan.base), glb = read(placed,id,plan.placed);
  if(plan.removeHiddenElevator)removeHiddenElevator(old,plan.removeHiddenElevator);
  const dest = old.record.manifest, src = glb.record.manifest;
  const objects = [], materials = new Set(), roots = new Set(plan.roots);
  const selected = new Set(), vv = [], ii = [];
  const vertices = glb.array('vertices'), indices = glb.array('indices');
  let vc=0, ic=0;
  for (const o of src.objects) {
    const root = o.name.split(/_\d{8,}__/)[0];
    if (!roots.has(root) || !o.active || !o.ic) continue;
    const placement = plan.instances?.[root];
    if (placement && !o.name.startsWith(root+'_'+placement+'__')) continue;
    const subset = plan.materials?.[root];
    if (subset && !subset.includes(o.material.replace(/^(?:\d+__)?\d+_/,''))) continue;
    assert(!o.background && !dest.objects.some(x=>x.name.startsWith(root+'_')));
    selected.add(root);
    // Append PegBoard top and wall charts last to preserve existing face IDs.
    // Only explicitly reviewed lift/prop families become solid in this static
    // layout. Keep glass, grates, NP boxes, display pieces and soft cover dry.
    const part = {...o,vo:vc,io:ic};
    if (/^(Lft_|DObj_)/.test(root)) {
      part.collidable = true;
      part.grate ||= root==='Lft_UplandNet';
      part.paintable = !part.glass && !part.grate && !/DObj_|NP$|Sculpture|HangingSign/.test(root) &&
        !/(_np$|NoPaint|NotPaint|Glass|Net|PegBoard)/i.test(o.material);
    }
    // The matching left-hand lift uses a solid paintable static pose.
    if (root==='DObj_FldObj_Spider00_Elevator') {
      assert(part.bounds[0][0]>0);
      part.paintable=true;
    }
    materials.add(o.material);
    objects.push(part);
    const [vb,ib] = subsetMesh(part,vertices.subarray(o.vo*8,(o.vo+o.vc)*8),
      indices.subarray(o.io,o.io+o.ic),plan.triangleRanges?.[o.name]);
    vv.push(vb);
    ii.push(ib);
    vc+=part.vc; ic+=part.ic;
  }
  assert.deepEqual(selected,roots);
  for(const key of Object.keys(plan.triangleRanges || {}))
    assert.equal(objects.filter(o=>o.name===key).length,1,key);
  const mesh = {objects,vertices:new Float32Array(vc*8),indices:new Uint32Array(ic)};
  objects.forEach((o,j)=>{mesh.vertices.set(vv[j],o.vo*8);mesh.indices.set(ii[j],o.io);});
  const disk = id==='wahoo' ? splitCarouselFloor(old) : null;
  const col = collision(mesh);
  for (let i=0;i<col.objectIds.length;i++) col.objectIds[i]+=dest.objects.length;
  const placedCollisionCount=col.flags.length;
  if (disk) for (const key of Object.keys(disk)) col[key]=append(col[key],disk[key]);
  const g = dest.geometry;
  const paint = col.flags.some(f=>f&2) ? rebuildCaterrrPaint(col) : {
    triangleFace:new Int32Array(col.flags.length).fill(-1), mask:new Uint8Array(),
    faceF64:new Float64Array(),faceI32:new Int32Array(),faceTriangles:new Uint32Array(),
    faceTriangleOffsets:Uint32Array.of(0),
  };
  for (let i=0; i<paint.triangleFace.length; i++)
    if (paint.triangleFace[i]>=0) paint.triangleFace[i]+=g.paintFaces;
  for (let i=0;i<paint.faceTriangles.length;i++) paint.faceTriangles[i]+=g.collisionTriangles;
  for (let i=2;i<paint.faceI32.length;i+=FACE_I32) paint.faceI32[i]+=dest.gridCells;
  paint.faceTriangleOffsets = paint.faceTriangleOffsets.slice(1).map(v=>v+old.record.arrays.faceTriangles.length);
  const data = {};
  for (const key of ['vertices','indices']) data[key] = append(old.array(key),mesh[key]);
  for (const key of ['triangles','normals','flags','objectIds']) data[key] = append(old.array(key),col[key]);
  for (const key of ['triangleFace','mask','faceF64','faceI32','faceTriangleOffsets','faceTriangles'])
    data[key] = append(old.array(key),paint[key]);
  Object.assign(data,buildSourceBVH(data.triangles));
  const out = path.join(output,id);
  fs.mkdirSync(out);
  for (const o of objects) {
    o.vo+=g.vertices; o.io+=g.triangles*3;
    dest.objects.push(o);
  }
  dest.gridCells=data.mask.length;
  dest.chartMaxPlaneError=Math.max(dest.chartMaxPlaneError||0,paint.chartMaxPlaneError||0);
  dest.prebuiltFaces=data.faceI32.length/FACE_I32;
  Object.assign(g,{vertices:data.vertices.length/8,triangles:data.indices.length/3,
    collisionTriangles:data.flags.length,paintFaces:dest.prebuiltFaces,bvhNodes:data.nodes.length/8});
  if (id==='inkblot') addPartitionPaint(data,dest);
  for (const key of Object.keys(old.record.arrays)) old.record.arrays[key]=writeArray(out,data[key],key);
  copyTextures(dest,src,materials);
  old.record.extra.placedObjects = {...plan,objectCount:objects.length,triangles:ic/3,collisionTriangles:placedCollisionCount};
  fs.writeFileSync(path.join(out,'stage.json'),JSON.stringify(old.record));
  console.log(id,objects.length,ic/3,col.flags.length,paint.faceI32.length/FACE_I32,dest.chartMaxPlaneError);
}
fs.mkdirSync(output);
fs.mkdirSync(path.join(output,'packs'));
for (const id of selected.length ? selected : Object.keys(plans)) add(id,plans[id]);
