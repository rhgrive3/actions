// node add-placed-objects.mjs <hydrated lightweight root> <placed root> <fresh output root> [ids...]
// Append a reviewed static pose. Never reclassify existing geometry or reassign
// its triangle / paint IDs. Only the acceleration structure spans both sets.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {collision, buildSourceBVH} from '../../runtime/source-convert.mjs';
import {PREBUILT_CHUNK_BYTES, FACE_I32} from '../../runtime/prebuilt-format.mjs';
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

function add(id,plan) {
  const old = read(base,id,plan.base), glb = read(placed,id,plan.placed);
  const dest = old.record.manifest, src = glb.record.manifest;
  const objects = [], materials = new Set(), roots = new Set(plan.roots);
  const selected = new Set(), vv = [], ii = [];
  const vertices = glb.array('vertices'), indices = glb.array('indices');
  let vc=0, ic=0;
  for (const o of src.objects) {
    const root = o.name.split(/_\d{8,}__/)[0];
    if (!roots.has(root) || !o.active || !o.ic) continue;
    const subset = plan.materials?.[root];
    if (subset && !subset.includes(o.material.replace(/^(?:\d+__)?\d+_/,''))) continue;
    assert(!o.background && !dest.objects.some(x=>x.name.startsWith(root+'_')));
    selected.add(root);
    // Only explicitly reviewed lift/prop families become solid in this static
    // layout. Keep glass, grates, NP boxes, display pieces and soft cover dry.
    const part = {...o,vo:vc,io:ic};
    if (/^(Lft_|DObj_)/.test(root)) {
      part.collidable = true;
      part.grate ||= root==='Lft_UplandNet';
      part.paintable = !part.glass && !part.grate && !/DObj_|NP$|Sculpture|HangingSign/.test(root) &&
        !/(_np$|NoPaint|NotPaint|Glass|Net|PegBoard)/i.test(o.material);
    }
    materials.add(o.material);
    objects.push(part);
    vv.push(vertices.subarray(o.vo*8,(o.vo+o.vc)*8));
    ii.push(indices.subarray(o.io,o.io+o.ic));
    vc+=o.vc; ic+=o.ic;
  }
  assert.deepEqual(selected,roots);
  const mesh = {objects,vertices:new Float32Array(vc*8),indices:new Uint32Array(ic)};
  objects.forEach((o,j)=>{mesh.vertices.set(vv[j],o.vo*8);mesh.indices.set(ii[j],o.io);});
  const col = collision(mesh);
  for (let i=0;i<col.objectIds.length;i++) col.objectIds[i]+=dest.objects.length;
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
  for (const key of Object.keys(old.record.arrays)) old.record.arrays[key]=writeArray(out,data[key],key);
  for (const o of objects) {
    o.vo+=g.vertices; o.io+=g.triangles*3;
    dest.objects.push(o);
  }
  dest.gridCells=data.mask.length;
  dest.chartMaxPlaneError=Math.max(dest.chartMaxPlaneError||0,paint.chartMaxPlaneError||0);
  dest.prebuiltFaces=data.faceI32.length/FACE_I32;
  Object.assign(g,{vertices:data.vertices.length/8,triangles:data.indices.length/3,
    collisionTriangles:data.flags.length,paintFaces:dest.prebuiltFaces,bvhNodes:data.nodes.length/8});
  copyTextures(dest,src,materials);
  old.record.extra.placedObjects = {...plan,objectCount:objects.length,triangles:ic/3,collisionTriangles:col.flags.length};
  fs.writeFileSync(path.join(out,'stage.json'),JSON.stringify(old.record));
  console.log(id,objects.length,ic/3,col.flags.length,paint.faceI32.length/FACE_I32,dest.chartMaxPlaneError);
}
fs.mkdirSync(output);
fs.mkdirSync(path.join(output,'packs'));
for (const id of selected.length ? selected : Object.keys(plans)) add(id,plans[id]);
