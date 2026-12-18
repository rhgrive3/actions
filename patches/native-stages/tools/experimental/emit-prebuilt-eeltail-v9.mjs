#!/usr/bin/env node
/**
 * Emits a schema-valid INKWAVE prebuilt native stage directory for Eeltail V9
 * from a smudged base Eeltail prebuilt directory + V9 output buffers
 * (vertices_v9.bin, indices_v9.bin, objects_v9.json).
 *
 * Guarantees:
 *  - Output directory is strictly separate from both input directories.
 *  - Strict input validation: buffer alignment, object count/order/name/material
 *    parity, multiple-of-3 index counts, in-range index and vertex bounds, and
 *    finite float32 vertex attributes.
 *  - Every object has contiguous vertex range [vo, vo+vc) and local 0..vc-1 indices.
 *  - Per-object bounds and boundingSphere are recomputed from actual kept vertices.
 *  - vertices/indices are split into <=16 MiB chunks with exact bytes and sha256.
 *  - Collision, BVH, and paint arrays are copied byte-for-byte unchanged.
 *  - Original stage.converter is preserved and experimental provenance is recorded
 *    under stage.extra.experimentalOptimization.
 *  - Does NOT modify default native-prebuilt/eeltail/ in the repository.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const CHUNK_BYTES = 16 * 1024 * 1024;
const VERTEX_FLOATS = 8;
const VERTEX_BYTES = VERTEX_FLOATS * 4;
const INDEX_BYTES = 4;
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function canonicalPath(p) {
  const abs = path.resolve(p);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

function pathsOverlap(a, b) {
  const relAB = path.relative(a, b);
  const relBA = path.relative(b, a);
  return (
    relAB === '' ||
    (!relAB.startsWith('..') && !path.isAbsolute(relAB)) ||
    (!relBA.startsWith('..') && !path.isAbsolute(relBA))
  );
}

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

export function emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir }) {
  if (!baseDir || !v9Dir || !outDir) {
    throw new Error('baseDir, v9Dir, and outDir are all required');
  }
  const baseAbs = canonicalPath(baseDir);
  const v9Abs = canonicalPath(v9Dir);
  const outAbs = canonicalPath(outDir);
  if (pathsOverlap(baseAbs, outAbs)) {
    throw new Error(`outDir (${outAbs}) must not equal or overlap baseDir (${baseAbs})`);
  }
  if (pathsOverlap(v9Abs, outAbs)) {
    throw new Error(`outDir (${outAbs}) must not equal or overlap v9Dir (${v9Abs})`);
  }

  const baseStageRaw = fs.readFileSync(path.join(baseAbs, 'stage.json'));
  const stage = JSON.parse(baseStageRaw.toString('utf8'));
  const v9VertsBuf = fs.readFileSync(path.join(v9Abs, 'vertices_v9.bin'));
  const v9IdxBuf = fs.readFileSync(path.join(v9Abs, 'indices_v9.bin'));
  const v9ObjectsRaw = fs.readFileSync(path.join(v9Abs, 'objects_v9.json'));
  const v9Objects = JSON.parse(v9ObjectsRaw.toString('utf8'));

  if (v9VertsBuf.byteLength % VERTEX_BYTES !== 0) {
    throw new Error(`vertices_v9.bin byteLength (${v9VertsBuf.byteLength}) is not a multiple of ${VERTEX_BYTES}`);
  }
  if (v9IdxBuf.byteLength % INDEX_BYTES !== 0) {
    throw new Error(`indices_v9.bin byteLength (${v9IdxBuf.byteLength}) is not a multiple of ${INDEX_BYTES}`);
  }
  if (!Array.isArray(stage?.manifest?.objects)) {
    throw new Error('Base stage.json is missing manifest.objects array');
  }
  if (!Array.isArray(v9Objects)) {
    throw new Error('objects_v9.json must be a JSON array');
  }
  if (v9Objects.length !== stage.manifest.objects.length) {
    throw new Error(`Object count mismatch: v9=${v9Objects.length}, base=${stage.manifest.objects.length}`);
  }

  const srcVerts = new Float32Array(v9VertsBuf.buffer, v9VertsBuf.byteOffset, v9VertsBuf.byteLength / 4);
  const srcIdx = new Uint32Array(v9IdxBuf.buffer, v9IdxBuf.byteOffset, v9IdxBuf.byteLength / 4);
  const srcVertexCount = srcVerts.length / VERTEX_FLOATS;

  // Validate and repack every object into contiguous vertex range [vo, vo+vc) with local 0..vc-1 indices.
  const outVertChunks = [];
  const outIdxChunks = [];
  let totalVerts = 0;
  let totalIndices = 0;

  const nextObjects = stage.manifest.objects.map((origObj, oi) => {
    const v9o = v9Objects[oi];
    if (!v9o || typeof v9o !== 'object') {
      throw new Error(`objects_v9[${oi}] is not an object`);
    }
    if (origObj.name !== undefined && v9o.name !== origObj.name) {
      throw new Error(`Object name/order mismatch at index ${oi}: v9="${v9o.name}" vs base="${origObj.name}"`);
    }
    if (origObj.material !== undefined && v9o.material !== origObj.material) {
      throw new Error(`Object material mismatch at index ${oi} (${origObj.name ?? oi}): v9="${v9o.material}" vs base="${origObj.material}"`);
    }
    if (!Number.isInteger(v9o.io) || !Number.isInteger(v9o.ic)) {
      throw new Error(`Object [${oi}] (${origObj.name ?? oi}) has non-integer io/ic: io=${v9o.io}, ic=${v9o.ic}`);
    }
    if (v9o.io < 0 || v9o.ic < 0) {
      throw new Error(`Object [${oi}] (${origObj.name ?? oi}) has negative io/ic: io=${v9o.io}, ic=${v9o.ic}`);
    }
    if (v9o.ic % 3 !== 0) {
      throw new Error(`Object [${oi}] (${origObj.name ?? oi}) ic (${v9o.ic}) is not a multiple of 3`);
    }
    if (v9o.io + v9o.ic > srcIdx.length) {
      throw new Error(
        `Object [${oi}] (${origObj.name ?? oi}) index range [${v9o.io}, ${v9o.io + v9o.ic}) exceeds indices_v9 length (${srcIdx.length})`
      );
    }

    const obj = { ...origObj };
    const ic = v9o.ic;
    if (ic === 0) {
      if (origObj.collidable) {
        throw new Error(`Collidable object [${oi}] (${origObj.name ?? oi}) cannot be emptied (ic=0)`);
      }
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
      if (gvi >= srcVertexCount) {
        throw new Error(
          `Object [${oi}] (${origObj.name ?? oi}) index ${v9o.io + k} references out-of-range vertex ${gvi} (vertexCount=${srcVertexCount})`
        );
      }
      let lvi = globalToLocal.get(gvi);
      if (lvi === undefined) {
        lvi = localVerts.length / VERTEX_FLOATS;
        globalToLocal.set(gvi, lvi);
        const base = gvi * VERTEX_FLOATS;
        for (let f = 0; f < VERTEX_FLOATS; f++) {
          const val = srcVerts[base + f];
          if (!Number.isFinite(val)) {
            throw new Error(
              `Object [${oi}] (${origObj.name ?? oi}) vertex ${gvi} attribute[${f}] is non-finite (${val})`
            );
          }
          localVerts.push(val);
        }
        const x = srcVerts[base], y = srcVerts[base + 1], z = srcVerts[base + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      localIdx[k] = lvi;
    }

    const vc = localVerts.length / VERTEX_FLOATS;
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

  const finalVerts = new Float32Array(totalVerts * VERTEX_FLOATS);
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

  // Only create output directory and write files after all validation succeeds.
  fs.mkdirSync(outAbs, { recursive: true });

  // Copy all non-display arrays byte-for-byte unchanged.
  for (const [name, info] of Object.entries(stage.arrays)) {
    if (name === 'vertices' || name === 'indices') continue;
    for (const c of info.chunks) {
      fs.copyFileSync(path.join(baseAbs, c.file), path.join(outAbs, c.file));
    }
  }

  stage.arrays.vertices = writeChunkedArray(outAbs, 'vertices', finalVerts, 'Float32Array');
  stage.arrays.indices = writeChunkedArray(outAbs, 'indices', finalIdx, 'Uint32Array');
  stage.manifest.objects = nextObjects;
  stage.manifest.geometry.vertices = totalVerts;
  stage.manifest.geometry.triangles = totalIndices / 3;
  stage.extra = {
    ...(stage.extra && typeof stage.extra === 'object' ? stage.extra : {}),
    experimentalOptimization: {
      tool: 'patches/native-stages/tools/experimental/emit-prebuilt-eeltail-v9.mjs',
      variant: `${stage.manifest.id || stage.id || 'stage'}-v9-experimental`,
      baseConverter: stage.converter ?? null,
      baseStageSha256: sha256(baseStageRaw),
      inputs: {
        verticesV9Sha256: sha256(v9VertsBuf),
        indicesV9Sha256: sha256(v9IdxBuf),
        objectsV9Sha256: sha256(v9ObjectsRaw),
      },
    },
  };

  const stageJson = JSON.stringify(stage);
  const stageSha256 = sha256(Buffer.from(stageJson));
  fs.writeFileSync(path.join(outAbs, 'stage.json'), stageJson);
  return {
    outDir: outAbs,
    vertices: totalVerts,
    triangles: totalIndices / 3,
    stageSha256,
  };
}

function main() {
  const args = parseArgs(process.argv);
  const result = emitPrebuiltEeltailV9(args);
  console.log(
    `Emitted valid prebuilt V9 Eeltail to ${result.outDir}: ` +
    `${result.vertices} vertices, ${result.triangles} triangles, ` +
    `stageSha256=${result.stageSha256}`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
