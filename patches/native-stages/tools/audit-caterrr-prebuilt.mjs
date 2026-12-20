// Offline audit of full KTX2 and local trial records. Requires hydrated LFS files, never source GLBs.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildSourceBVH, collision} from '../runtime/source-convert.mjs';
import {KTX2_GROUP, caterrrStageIntegrity, collectTextureJobs, resolveDeckMetadata, resolveStageMetadata} from './caterrr-ktx2-pack.mjs';
import {PREBUILT_SCHEMA, PREBUILT_CHUNK_BYTES} from '../runtime/prebuilt-format.mjs';
import {loadCaterrrCatalog, rebuildCaterrrPaint, TRIAL_TABLES} from './caterrr-glb-convert.mjs';

const layout = {
  vertices: Float32Array, indices: Uint32Array, triangles: Float32Array, normals: Float32Array,
  objectIds: Uint32Array, flags: Uint32Array, nodes: Float32Array, order: Uint32Array,
  mask: Uint8Array, triangleFace: Int32Array, faceTriangles: Uint32Array,
  faceTriangleOffsets: Uint32Array, faceF64: Float64Array, faceI32: Int32Array,
};
const bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const hash = b => createHash('sha256').update(b).digest('hex');

function readArrays(dir, record) {
  const arrays = {}, files = ['stage.json'];
  let tables;
  if (record.schema === 'inkwave-caterrr-glb-prep-v2') {
    const pack = record.tables;
    assert.equal(pack.file, 'tables.0.bin');
    assert.ok(pack.bytes <= PREBUILT_CHUNK_BYTES);
    tables = fs.readFileSync(path.join(dir, pack.file));
    assert.equal(tables.length, pack.bytes);
    assert.equal(hash(tables), pack.sha256, pack.file);
    files.push(pack.file);
    let end = 0;
    for (const name of TRIAL_TABLES) {
      const chunks = record.arrays[name].chunks;
      assert.equal(chunks.length, 1);
      assert.equal(chunks[0].file, pack.file);
      assert.equal(chunks[0].offset, end, name);
      end += chunks[0].bytes;
    }
    assert.equal(end, pack.bytes);
  }
  assert.deepEqual(Object.keys(record.arrays).sort(), Object.keys(layout).sort());
  for (const [name, Type] of Object.entries(layout)) {
    const a = record.arrays[name];
    assert.equal(a.type, Type.name, name);
    const data = Buffer.concat(a.chunks.map((c, i) => {
      assert.ok(Number.isSafeInteger(c.bytes) && c.bytes >= 0 && c.bytes <= PREBUILT_CHUNK_BYTES, c.file);
      const packed = tables && TRIAL_TABLES.includes(name);
      if (!packed) {
        assert.equal(c.file, name + '.' + i + '.bin');
        files.push(c.file);
      }
      const b = packed ? tables.subarray(c.offset, c.offset + c.bytes) : fs.readFileSync(path.join(dir, c.file));
      assert.equal(b.length, c.bytes, c.file);
      assert.equal(hash(b), c.sha256, c.file);
      return b;
    }));
    assert.equal(data.length, a.length * Type.BYTES_PER_ELEMENT, name);
    arrays[name] = new Type(data.buffer, data.byteOffset, a.length);
    if (Type === Float32Array || Type === Float64Array) assert.ok(arrays[name].every(Number.isFinite), name);
  }
  const textures = path.join(dir, 'textures');
  if (record.schema !== PREBUILT_SCHEMA && fs.existsSync(textures)) {
    // Optional for external trials only. Keep full LFS records free of source pixels.
    assert.ok(fs.lstatSync(textures).isDirectory());
    const entries = Object.entries(record.manifest.textureIntegrity);
    assert.ok(entries.length);
    const names = [];
    for (const [file, info] of entries) {
      assert.match(file, /^textures\/[a-f0-9]{24}\.(png|jpg|webp)$/);
      assert.ok(file.startsWith('textures/' + info.sha256.slice(0, 24) + '.'));
      const target = path.join(dir, file);
      assert.ok(fs.lstatSync(target).isFile(), file);
      const data = fs.readFileSync(target);
      assert.equal(data.length, info.bytes, file);
      assert.equal(hash(data), info.sha256, file);
      names.push(path.basename(file));
    }
    assert.deepEqual(fs.readdirSync(textures).sort(), names.sort());
    files.push('textures');
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), files.sort());
  return arrays;
}

// Cyclic rotations preserve winding. The display optimizer may reorder or
// weld vertices and remove exact duplicates without changing collision IDs.
function key(t, i) {
  const a = t[i]+','+t[i+1]+','+t[i+2], b = t[i+3]+','+t[i+4]+','+t[i+5], c = t[i+6]+','+t[i+7]+','+t[i+8];
  if (a < b && a < c) return [a,b,c].join('/');
  return (b < c ? [b,c,a] : [c,a,b]).join('/');
}

// Match the Float32 steps of collision() in the original corner order.
// Cyclic display deduplication can change the last bits of the area.
function sourceArea(t, i) {
  const f = Math.fround;
  const x = f(t[i+3]-t[i]), y = f(t[i+4]-t[i+1]), z = f(t[i+5]-t[i+2]);
  const u = f(t[i+6]-t[i]), v = f(t[i+7]-t[i+1]), w = f(t[i+8]-t[i+2]);
  const a = f(f(y*w)-f(z*v)), b = f(f(z*u)-f(x*w)), c = f(f(x*v)-f(y*u));
  return f(Math.sqrt(f(f(f(a*a)+f(b*b))+f(c*c)))) * 0.5;
}

function compareSurfaces(m, a) {
  const display = collision({objects:m.objects, vertices:a.vertices, indices:a.indices});
  const areas = new Float32Array(a.flags.length);
  let i = 0, j = 0;
  for (const [id, object] of m.objects.entries()) {
    const unique = new Map();
    while (display.objectIds[i] === id) {
      unique.set(key(display.triangles, i*9), i++);
    }
    const seen = new Set();
    while (a.objectIds[j] === id) {
      const k = key(a.triangles, j*9), index = unique.get(k);
      assert.ok(index !== undefined, 'Missing display triangle ' + j + ' in ' + object.name);
      seen.add(k);
      assert.equal(a.flags[j], display.flags[index], object.name);
      areas[j] = sourceArea(a.triangles, 9*j);
      assert.ok(Math.abs(Math.hypot(a.normals[3*j], a.normals[3*j+1], a.normals[3*j+2])-1) < 1e-5);
      j++;
    }
    assert.equal(seen.size, unique.size, 'Missing collision in ' + object.name);
  }
  assert.equal(i, display.flags.length);
  assert.equal(j, a.flags.length);
  return areas;
}

// Probe the existing local pad locations independently of the renderer.
// A matching collision table alone cannot catch a whole missing floor.
function hasPadSupport([x,y,z], {triangles:t, normals, triangleFace}) {
  for (let i = 0; i < triangleFace.length; i++) {
    if (triangleFace[i] < 0 || normals[3*i+1] <= .68) continue;
    const j = 9*i, dx = x-t[j], dz = z-t[j+2];
    const bx = t[j+3]-t[j], bz = t[j+5]-t[j+2];
    const cx = t[j+6]-t[j], cz = t[j+8]-t[j+2];
    const det = bx*cz - bz*cx;
    if (Math.abs(det) < 1e-9) continue;
    const u = (dx*cz - dz*cx)/det, v = (dz*bx - dx*bz)/det;
    if (u < -1e-6 || v < -1e-6 || u+v > 1.000001) continue;
    const height = t[j+1] + u*(t[j+4]-t[j+1]) + v*(t[j+7]-t[j+1]);
    if (Math.abs(height-y) < .12) return true;
  }
  return false;
}

export function auditTrial(root, pin, pads = []) {
  const dir = path.join(root, pin.id);
  const raw = fs.readFileSync(path.join(dir, 'stage.json'));
  assert.ok(raw.length <= PREBUILT_CHUNK_BYTES);
  const record = JSON.parse(raw), m = record.manifest, g = m.geometry;
  assert.ok([PREBUILT_SCHEMA, 'inkwave-caterrr-glb-prep-v1', 'inkwave-caterrr-glb-prep-v2'].includes(record.schema));
  for (const k of ['id','internal','caterrrSource','glbBytes','glbSha256']) assert.equal(record[k], pin[k], k);
  assert.equal(m.id, pin.id);
  assert.equal(m.sourceSha256, pin.glbSha256);
  assert.equal(m.sourceBytes, pin.glbBytes);
  const a = readArrays(dir, record);
  assert.equal(g.vertices * 8, a.vertices.length);
  assert.equal(g.triangles * 3, a.indices.length);
  assert.equal(g.collisionTriangles * 9, a.triangles.length);
  assert.equal(g.collisionTriangles * 3, a.normals.length);
  assert.equal(a.objectIds.length, g.collisionTriangles);
  assert.equal(a.flags.length, g.collisionTriangles);
  assert.equal(g.bvhNodes * 8, a.nodes.length);
  assert.equal(g.paintFaces + 1, a.faceTriangleOffsets.length);
  assert.equal(m.gridCells, a.mask.length);
  assert.ok(g.paintFaces > 0 && a.mask.includes(1) && m.chartMaxPlaneError < 0.005);
  let count = 0;
  for (const o of m.objects) {
    assert.ok([o.vo,o.vc,o.io,o.ic].every(x => Number.isSafeInteger(x) && x >= 0));
    assert.ok(o.vo+o.vc <= g.vertices && o.io+o.ic <= a.indices.length && o.ic%3 === 0);
    assert.ok(a.indices.subarray(o.io,o.io+o.ic).every(x => x < o.vc), o.name);
    assert.ok(!o.collidable || o.active && !o.background, o.name);
    assert.ok(!o.paintable || o.collidable && !o.glass && !o.grate, o.name);
    if (o.active) assert.ok(Object.hasOwn(m.materials, o.material), o.name);
    count += o.ic;
  }
  assert.equal(count, a.indices.length);
  const areas = compareSurfaces(m, a);
  const {chartMaxPlaneError, ...paint} = rebuildCaterrrPaint({...a, areas});
  assert.equal(m.chartMaxPlaneError, chartMaxPlaneError);
  for (const [k, expected] of Object.entries({...buildSourceBVH(a.triangles), ...paint})) {
    assert.ok(bytes(a[k]).equals(bytes(expected)), 'Rebuild mismatch: ' + k);
  }
  for (const pad of pads) assert.ok(hasPadSupport(pad, a), 'Missing paintable support at ' + pad);
  return {id:m.id, spawnProbes:pads.length, display:g.triangles, collision:g.collisionTriangles, faces:g.paintFaces,
    cells:a.mask.reduce((s,x)=>s+x,0), chartMaxPlaneError};
}

export function auditKtx2(root, m) {
  const packs = new Map(), variants = new Set();
  let references = 0;
  for (const info of m.prebuiltTexturePacks) {
    assert.match(info.sha256, /^[a-f0-9]{64}$/);
    assert.equal(info.file, 'packs/' + info.sha256.slice(0,32) + '.bin');
    assert.ok(!packs.has(info.file) && info.bytes > 0 && info.bytes <= PREBUILT_CHUNK_BYTES);
    const data = fs.readFileSync(path.join(root, info.file));
    assert.equal(data.length, info.bytes);
    assert.equal(hash(data), info.sha256, info.file);
    packs.set(info.file, {data, group:info.group, slices:new Map()});
  }
  assert.ok(packs.size);
  for (const [file, roles] of collectTextureJobs(m).uses) {
    for (const role of roles) assert.ok(m.prebuiltTextures[file]?.[role], file + ' ' + role);
  }
  for (const [file, roles] of Object.entries(m.prebuiltTextures)) {
    assert.ok(Object.hasOwn(m.textureIntegrity, file), file);
    for (const [role, v] of Object.entries(roles)) {
      const pack = packs.get(v.pack);
      assert.ok(pack && pack.group === KTX2_GROUP[role]);
      assert.ok(Number.isSafeInteger(v.offset) && v.offset >= 0 && Number.isSafeInteger(v.bytes) &&
        v.bytes >= 104 && v.offset + v.bytes <= pack.data.length);
      const data = pack.data.subarray(v.offset, v.offset + v.bytes);
      assert.equal(hash(data), v.sha256, file);
      assert.equal(data.subarray(0,12).toString('hex'), 'ab4b5458203230bb0d0a1a0a');
      assert.ok(v.width > 0 && v.height > 0);
      assert.equal(data.readUInt32LE(20), v.width);
      assert.equal(data.readUInt32LE(24), v.height);
      assert.equal(data.readUInt32LE(44), 2, 'Zstd');
      assert.equal(data[data.readUInt32LE(48) + 12], 166, 'UASTC');
      const levels = data.readUInt32LE(40);
      assert.ok(levels > 0 && 80 + levels*24 <= data.length);
      for (let j = 80; j < 80 + levels*24; j+=24) {
        const start = data.readBigUInt64LE(j), size = data.readBigUInt64LE(j+8);
        assert.ok(start >= BigInt(80 + levels*24) && size > 0n && start + size <= BigInt(data.length));
      }
      if (pack.slices.has(v.offset)) assert.equal(pack.slices.get(v.offset), v.bytes);
      pack.slices.set(v.offset, v.bytes);
      variants.add(v.sha256);
      references++;
    }
  }
  for (const {data, slices} of packs.values()) {
    let end = 0;
    for (const [offset, len] of [...slices].sort(([x],[y])=>x-y)) {
      assert.equal(offset, end);
      end += len;
    }
    assert.equal(end, data.length);
  }
  return {packs:packs.size, references, uniqueTextures:variants.size};
}

export function auditCaterrr(root, pin) {
  const record = JSON.parse(fs.readFileSync(path.join(root, pin.id, 'stage.json')));
  assert.equal(record.schema, PREBUILT_SCHEMA, 'Full KTX2 record required');
  assert.equal(record.internal, pin.internal);
  assert.equal(record.glbSha256, pin.glbSha256);
  assert.equal(record.glbBytes, pin.glbBytes);
  const m = record.manifest;
  const meta = m.worldOffsetY === undefined ? resolveStageMetadata(pin) : resolveDeckMetadata(pin);
  assert.equal(m.worldOffsetY,meta.worldOffsetY);
  assert.equal(m.sourceFormat, 'caterrr-glb');
  assert.equal(record.sourceSha256, pin.glbSha256);
  assert.equal(record.stageIntegritySha256, caterrrStageIntegrity(meta));
  assert.equal(record.sourceCommit, loadCaterrrCatalog().commit);
  for (const key of ['bounds','spawnPads','spawnBarrier','sourceNavigation']) {
    // JSON serialization canonicalizes -0 in mirrored spawn positions.
    const expected = meta[key] === undefined ? undefined : JSON.parse(JSON.stringify(meta[key]));
    assert.deepEqual(m[key], expected, key);
  }
  return {...auditTrial(root, pin, meta.spawnPads), ...auditKtx2(root, m)};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const trial = process.argv[2] === '--trial';
  const root = trial ? path.resolve(process.argv[3] || 'native-prebuilt/caterrr')
                     : path.resolve(process.argv[2] || 'native-prebuilt-caterrr');
  for (const pin of loadCaterrrCatalog().stages) {
    try {
      const result = trial ? auditTrial(root, pin, resolveStageMetadata(pin).spawnPads) : auditCaterrr(root, pin);
      console.log(JSON.stringify(result));
    }
    catch (error) { console.error(pin.id, error.message); process.exitCode = 1; }
  }
}
