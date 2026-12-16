#!/usr/bin/env node
/**
 * Emits a schema-valid INKWAVE prebuilt native stage directory for Eeltail V9
 * from a smudged base Eeltail prebuilt directory + V9 output buffers
 * (vertices_v9.bin, indices_v9.bin, objects_v9.json).
 *
 * Guarantees:
 *  - Every object has contiguous vertex range [vo, vo+vc) and local 0..vc-1 indices.
 *  - Per-object bounds and boundingSphere are recomputed from actual kept vertices.
 *  - vertices/indices are split into <=16 MiB chunks with exact bytes and sha256.
 *  - Collision, BVH, and paint arrays are copied byte-for-byte unchanged.
 *  - Does NOT modify default native-prebuilt/eeltail/ in the repository.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const CHUNK_BYTES = 16 * 1024 * 1024;
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--base-dir') args.baseDir = argv[++i];
    else if (k === '--v9-dir') args.v9Dir = argv[++i];
    else if (k === '--out-dir') args.outDir = argv[++i];
  }
  if (!args.baseDir || !args.v9Dir || !args.outDir) {
    console.error('Usage: node emit-prebuilt-eeltail-v9.mjs --base-dir <dir> --v9-dir <dir> --out-dir <dir>');
    process.exit(2);
  }
  return args;
}

function writeChunkedArray(outDir, name, typedArray, typeName) {
  const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
  const chunks = [];
  let idx = 0;
  for (let off = 0; off < raw.length; off += CHUNK_BYTES) {
    const slice = raw.subarray(off, Math.min(off + CHUNK_BYTES, raw.length));
    const file = `${name}.${idx}.bin`;
    fs.writeFileSync(path.join(outDir, file), slice);
    chunks.push({ file, bytes: slice.length, sha256: sha256(slice) });
    idx++;
  }
  return { type: typeName, length: typedArray.length, chunks };
}

function main() {
  const { baseDir, v9Dir, outDir } = parseArgs(process.argv);
  fs.mkdirSync(outDir, { recursive: true });

  const stage = JSON.parse(fs.readFileSync(path.join(baseDir, 'stage.json'), 'utf8'));
  const v9VertsBuf = fs.readFileSync(path.join(v9Dir, 'vertices_v9.bin'));
  const v9IdxBuf = fs.readFileSync(path.join(v9Dir, 'indices_v9.bin'));
  const v9Objects = JSON.parse(fs.readFileSync(path.join(v9Dir, 'objects_v9.json'), 'utf8'));

  const srcVerts = new Float32Array(v9VertsBuf.buffer, v9VertsBuf.byteOffset, v9VertsBuf.byteLength / 4);
  const srcIdx = new Uint32Array(v9IdxBuf.buffer, v9IdxBuf.byteOffset, v9IdxBuf.byteLength / 4);

  if (v9Objects.length !== stage.manifest.objects.length) {
    throw new Error(`Object count mismatch: v9=${v9Objects.length}, base=${stage.manifest.objects.length}`);
  }

  // Repack every object into contiguous vertex range [vo, vo+vc) with local 0..vc-1 indices.
  const outVertChunks = [];
  const outIdxChunks = [];
  let totalVerts = 0;
  let totalIndices = 0;

  const nextObjects = stage.manifest.objects.map((origObj, oi) => {
    const v9o = v9Objects[oi];
    const obj = { ...origObj };
    const ic = v9o.ic | 0;
    if (ic <= 0) {
      obj.vo = totalVerts;
      obj.vc = 0;
      obj.io = totalIndices;
      obj.ic = 0;
      obj.active = false;
      return obj;
    }

    const globalToLocal = new Map();
    const localVerts = [];
    const localIdx = new Uint32Array(ic);
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    for (let k = 0; k < ic; k++) {
      const gvi = srcIdx[v9o.io + k];
      let lvi = globalToLocal.get(gvi);
      if (lvi === undefined) {
        lvi = localVerts.length / 8;
        globalToLocal.set(gvi, lvi);
        const base = gvi * 8;
        const x = srcVerts[base], y = srcVerts[base + 1], z = srcVerts[base + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        for (let f = 0; f < 8; f++) localVerts.push(srcVerts[base + f]);
      }
      localIdx[k] = lvi;
    }

    const vc = localVerts.length / 8;
    const vb = new Float32Array(localVerts);
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    let r2 = 0;
    for (let v = 0; v < vc; v++) {
      const dx = vb[v * 8] - cx, dy = vb[v * 8 + 1] - cy, dz = vb[v * 8 + 2] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) r2 = d2;
    }

    obj.vo = totalVerts;
    obj.vc = vc;
    obj.io = totalIndices;
    obj.ic = ic;
    obj.bounds = [[minX, minY, minZ], [maxX, maxY, maxZ]];
    obj.boundingSphere = { center: [cx, cy, cz], radius: Math.sqrt(r2) };

    outVertChunks.push(vb);
    outIdxChunks.push(localIdx);
    totalVerts += vc;
    totalIndices += ic;
    return obj;
  });

  const finalVerts = new Float32Array(totalVerts * 8);
  let vOff = 0;
  for (const chunk of outVertChunks) {
    finalVerts.set(chunk, vOff);
    vOff += chunk.length;
  }
  const finalIdx = new Uint32Array(totalIndices);
  let iOff = 0;
  for (const chunk of outIdxChunks) {
    finalIdx.set(chunk, iOff);
    iOff += chunk.length;
  }

  // Copy all non-display arrays byte-for-byte unchanged.
  for (const [name, info] of Object.entries(stage.arrays)) {
    if (name === 'vertices' || name === 'indices') continue;
    for (const c of info.chunks) {
      fs.copyFileSync(path.join(baseDir, c.file), path.join(outDir, c.file));
    }
  }

  stage.arrays.vertices = writeChunkedArray(outDir, 'vertices', finalVerts, 'Float32Array');
  stage.arrays.indices = writeChunkedArray(outDir, 'indices', finalIdx, 'Uint32Array');
  stage.manifest.objects = nextObjects;
  stage.manifest.geometry.vertices = totalVerts;
  stage.manifest.geometry.triangles = totalIndices / 3;

  const stageJson = JSON.stringify(stage);
  fs.writeFileSync(path.join(outDir, 'stage.json'), stageJson);
  console.log(
    `Emitted valid prebuilt V9 Eeltail to ${outDir}: ` +
    `${totalVerts} vertices, ${totalIndices / 3} triangles, ` +
    `stageSha256=${sha256(Buffer.from(stageJson))}`
  );
}

main();
