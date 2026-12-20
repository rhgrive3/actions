// Usage: node restore-display-faces.mjs <hydrated lightweight root> <placed root> <fresh output root>
// Plan rows are [original collision face, placed object, placed local display face].
// Both records are pinned because triangle ordinals are meaningful only for those builds.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const plans = JSON.parse(fs.readFileSync(new URL('./display-repairs.json', import.meta.url)));
const hash = data => createHash('sha256').update(data).digest('hex');
const [base, placed, output] = process.argv.slice(2);

function read(root, id, expected) {
  const dir = path.join(root, id);
  const raw = fs.readFileSync(path.join(dir, 'stage.json'));
  assert.equal(hash(raw), expected, id);
  const stage = JSON.parse(raw);
  function array(name) {
    const info = stage.arrays[name];
    const bytes = Buffer.concat(info.chunks.map(c => {
      const b = fs.readFileSync(path.join(dir, c.file));
      assert.equal(hash(b), c.sha256);
      return b;
    }));
    const Type = globalThis[info.type];
    assert.equal(bytes.length, info.length * Type.BYTES_PER_ELEMENT);
    return new Type(bytes.buffer, bytes.byteOffset, info.length);
  }
  return {stage, array, vertices: array('vertices'), indices: array('indices')};
}

function restore(id, plan) {
  const old = read(base, id, plan.base), src = read(placed, id, plan.source);
  const {stage} = old, {objects, geometry} = stage.manifest;
  const triangles = old.array('triangles'), ids = old.array('objectIds');
  const changes = new Map();
  const seen = new Set();
  for (const [face, object, local] of plan.faces) {
    assert(!seen.has(face));
    seen.add(face);
    const target = objects[ids[face]], from = src.stage.manifest.objects[object];
    assert(target.active && target.ic && from.active && local >= 0 && local * 3 + 3 <= from.ic);
    assert(target.material.endsWith('_' + from.material.replace(/^(?:\d+__)?\d+_/, '')));
    const corners = [0,1,2].map(i => triangles.slice(face*9 + i*3, face*9 + i*3 + 3));
    const verts = [0,1,2].map(i => {
      const start = 8 * (from.vo + src.indices[from.io + local*3 + i]);
      return src.vertices.slice(start, start + 8);
    });
    // Accept cyclic permutations only. Snap sub-mm exporter rounding to the
    // local floor while retaining the placed asset's per-corner normals and UVs.
    const shift = [0,1,2].find(k => verts.every((v,i) =>
      Math.hypot(...corners[(i+k)%3].map((x,j) => x-v[j])) < .001));
    assert(shift !== undefined, id + ' winding or position mismatch: ' + face);
    if (!changes.has(target)) changes.set(target, []);
    verts.forEach((v,i) => {
      v.set(corners[(i+shift)%3]);
      changes.get(target).push(v);
    });
  }

  const extra = seen.size * 3;
  const vertices = new Float32Array(old.vertices.length + extra*8);
  const indices = new Uint32Array(old.indices.length + extra);
  let vo = 0, io = 0;
  for (const o of objects) {
    vertices.set(old.vertices.subarray(o.vo*8, (o.vo+o.vc)*8), vo*8);
    indices.set(old.indices.subarray(o.io, o.io+o.ic), io);
    o.vo = vo; o.io = io;
    if (changes.has(o)) {
      const key = v => Buffer.from(v.buffer,v.byteOffset,v.byteLength).toString('hex');
      const index = new Map();
      for (let i=0; i<o.vc; i++) index.set(key(vertices.subarray((vo+i)*8,(vo+i+1)*8)), i);
      for (const v of changes.get(o)) {
        const k = key(v);
        if (!index.has(k)) {
          vertices.set(v, (vo+o.vc)*8);
          index.set(k, o.vc++);
        }
        indices[io + o.ic++] = index.get(k);
        for (let i=0; i<3; i++) {
          o.bounds[0][i] = Math.min(o.bounds[0][i], v[i]);
          o.bounds[1][i] = Math.max(o.bounds[1][i], v[i]);
        }
      }
      const center = o.bounds[0].map((v,i) => (v+o.bounds[1][i])/2);
      let radius = 0;
      for (let j=vo; j<vo+o.vc; j++)
        radius = Math.max(radius, Math.hypot(...center.map((c,i) => vertices[j*8+i]-c)));
      o.boundingSphere = {center, radius};
    }
    vo += o.vc; io += o.ic;
  }
  assert.equal(io, indices.length);
  geometry.vertices = vo;
  geometry.triangles = io/3;
  stage.extra.displayRepair = {baseStageSha256: plan.base, placedStageSha256: plan.source, faces: seen.size};
  const dest = path.join(output,id);
  fs.mkdirSync(dest);
  for (const [name, data] of Object.entries({vertices:vertices.subarray(0,vo*8),indices})) {
    const info = stage.arrays[name];
    assert.equal(info.chunks.length, 1);
    assert(data.byteLength <= 16*1024**2);
    info.length = data.length;
    const chunk = info.chunks[0];
    chunk.bytes = data.byteLength;
    chunk.sha256 = hash(data);
    fs.writeFileSync(path.join(dest,chunk.file), data);
  }
  fs.writeFileSync(path.join(dest,'stage.json'),JSON.stringify(stage));
  console.log(id, seen.size, vo-old.vertices.length/8);
}
fs.mkdirSync(output);
for (const [id, plan] of Object.entries(plans)) restore(id, plan);
