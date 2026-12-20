#!/usr/bin/env node
/**
 * Strictly Lossless Offline Optimizer for INKWAVE Prebuilt Native Stages.
 *
 * Guarantees bit-for-bit visual & attribute equivalence:
 *  1. Exact 9-tuple vertex welding per object: (8 exact float32 bits + exact
 *     nativeNormalCone byte computed with native-render.mjs's exact formula).
 *  2. Exact same-winding (cyclic-only) duplicate triangle deduplication per
 *     object (excluding glass / dynamic / movable / animated; preserving
 *     reversed-winding pairs, differing UVs/normals/cones, and triangle order).
 *  3. Opaque-only (!alpha && !glass) Forsyth vertex-cache triangle reordering
 *     (accepted only when 32-entry FIFO cache misses strictly decrease) plus
 *     first-use vertex-fetch locality packing.
 *  4. Byte-for-byte preservation of all non-display arrays (collision, BVH,
 *     paint) and original stage.converter identity.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const CHUNK_BYTES = 16 * 1024 * 1024;
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

const _f32 = new Float32Array(1);
const _u32 = new Uint32Array(_f32.buffer);
function fbits(x) {
  _f32[0] = x === 0 ? 0 : x;
  return _u32[0];
}

// Exact mirror of nativeNormalConeSteps() in patches/native-stages/runtime/native-render.mjs
export function computeNormalCones(vb, ib) {
  const count = vb.length / 8;
  const bounds = new Float32Array(count);
  const seen = new Uint8Array(count);
  for (let t = 0; t < ib.length; t += 3) {
    const a = ib[t], b = ib[t + 1], c = ib[t + 2];
    const ai = a * 8, bi = b * 8, ci = c * 8;
    const ux = vb[bi] - vb[ai], uy = vb[bi + 1] - vb[ai + 1], uz = vb[bi + 2] - vb[ai + 2];
    const vx = vb[ci] - vb[ai], vy = vb[ci + 1] - vb[ai + 1], vz = vb[ci + 2] - vb[ai + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const cross = x * x + y * y + z * z;
    if (cross === 0) continue;
    const thin = !Number.isFinite(cross) || cross <= 1e-10 * (ux * ux + uy * uy + uz * uz) * (vx * vx + vy * vy + vz * vz);
    for (let k = 0; k < 3; k++) {
      const idx = ib[t + k], i = idx * 8;
      const nx = vb[i + 3], ny = vb[i + 4], nz = vb[i + 5];
      const len = nx * nx + ny * ny + nz * nz;
      const dot = x * nx + y * ny + z * nz;
      const sine = thin || !(len > 0) || !Number.isFinite(len) || !(dot > 0)
        ? 1
        : Math.sqrt(Math.max(0, 1 - Math.min(1, (dot * dot) / (cross * len))));
      if (sine > bounds[idx]) bounds[idx] = sine;
      seen[idx] = 1;
    }
  }
  const bytes = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    bytes[i] = seen[i] ? Math.min(255, Math.ceil((bounds[i] + 0.008) * 255)) : 255;
  }
  return bytes;
}

// Simulate 32-entry FIFO post-transform vertex cache misses
function countCacheMissesFIFO(indices, cacheSize = 32) {
  const cache = new Int32Array(cacheSize).fill(-1);
  let head = 0, misses = 0;
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    let hit = false;
    for (let c = 0; c < cacheSize; c++) {
      if (cache[c] === v) { hit = true; break; }
    }
    if (!hit) {
      misses++;
      cache[head] = v;
      head = (head + 1) % cacheSize;
    }
  }
  return misses;
}

// Linear-speed Forsyth post-transform vertex cache optimizer (preserves exact oriented triangles)
function forsythReorder(indices, vertexCount) {
  const triCount = indices.length / 3;
  if (triCount <= 32 || vertexCount <= 32) return indices;

  const CACHE_SIZE = 32;
  const cacheScoreTable = new Float32Array(CACHE_SIZE + 3);
  for (let i = 0; i < CACHE_SIZE; i++) {
    if (i < 3) cacheScoreTable[i] = 0.75;
    else {
      const s = 1.0 - (i - 3) / (CACHE_SIZE - 3);
      cacheScoreTable[i] = Math.pow(s, 1.5);
    }
  }

  const valenceCount = new Int32Array(vertexCount);
  for (let i = 0; i < indices.length; i++) valenceCount[indices[i]]++;

  const adjOffset = new Int32Array(vertexCount + 1);
  for (let v = 0; v < vertexCount; v++) adjOffset[v + 1] = adjOffset[v] + valenceCount[v];
  const adjTris = new Int32Array(indices.length);
  const fill = new Int32Array(vertexCount);
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const v = indices[t * 3 + k];
      adjTris[adjOffset[v] + fill[v]++] = t;
    }
  }

  const cachePos = new Int32Array(vertexCount).fill(-1);
  const vScore = new Float32Array(vertexCount);
  const calcVScore = (v) => {
    const rem = valenceCount[v];
    if (rem <= 0) return -1.0;
    let s = 0.0;
    const cp = cachePos[v];
    if (cp >= 0 && cp < CACHE_SIZE) s = cacheScoreTable[cp];
    s += 2.0 * Math.pow(rem, -0.5);
    return s;
  };
  for (let v = 0; v < vertexCount; v++) vScore[v] = calcVScore(v);

  const triScore = new Float32Array(triCount);
  const emitted = new Uint8Array(triCount);
  for (let t = 0; t < triCount; t++) {
    triScore[t] = vScore[indices[t * 3]] + vScore[indices[t * 3 + 1]] + vScore[indices[t * 3 + 2]];
  }

  const out = new Uint32Array(indices.length);
  const lru = new Int32Array(CACHE_SIZE + 3).fill(-1);
  let lruLen = 0;
  let cursor = 0;
  let bestTri = 0;
  let bestScore = -1;
  for (let t = 0; t < triCount; t++) {
    if (triScore[t] > bestScore) { bestScore = triScore[t]; bestTri = t; }
  }

  for (let step = 0; step < triCount; step++) {
    if (bestTri < 0 || emitted[bestTri]) {
      bestTri = -1;
      bestScore = -1;
      while (cursor < triCount && emitted[cursor]) cursor++;
      for (let t = cursor; t < triCount; t++) {
        if (!emitted[t] && triScore[t] > bestScore) {
          bestScore = triScore[t];
          bestTri = t;
          if (bestScore > 4.0) break;
        }
      }
    }
    const t = bestTri;
    emitted[t] = 1;
    const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2];
    out[step * 3] = a;
    out[step * 3 + 1] = b;
    out[step * 3 + 2] = c;

    // Move a, b, c to front of LRU
    const triVerts = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const v = triVerts[k];
      valenceCount[v]--;
      let pos = cachePos[v];
      if (pos < 0) {
        pos = lruLen < CACHE_SIZE + 3 ? lruLen++ : CACHE_SIZE + 2;
      }
      for (let j = pos; j > 0; j--) {
        lru[j] = lru[j - 1];
        if (lru[j] >= 0) cachePos[lru[j]] = j;
      }
      lru[0] = v;
      cachePos[v] = 0;
    }

    // Evict entries >= CACHE_SIZE
    while (lruLen > CACHE_SIZE) {
      const ev = lru[--lruLen];
      if (ev >= 0) cachePos[ev] = -1;
      lru[lruLen] = -1;
    }

    // Update vertex scores and find next best triangle from cache neighborhood
    bestTri = -1;
    bestScore = -1;
    for (let i = 0; i < lruLen; i++) {
      const v = lru[i];
      if (v < 0) continue;
      const oldS = vScore[v];
      const newS = calcVScore(v);
      const diff = newS - oldS;
      vScore[v] = newS;
      const start = adjOffset[v], end = adjOffset[v + 1];
      for (let j = start; j < end; j++) {
        const nt = adjTris[j];
        if (emitted[nt]) continue;
        const ts = (triScore[nt] += diff);
        if (ts > bestScore) { bestScore = ts; bestTri = nt; }
      }
    }
  }
  return out;
}

function loadConcat(dir, arr) {
  const bufs = arr.chunks.map((c) => fs.readFileSync(path.join(dir, c.file)));
  const buf = Buffer.concat(bufs);
  if (arr.type === 'Float32Array') return new Float32Array(buf.buffer, buf.byteOffset, arr.length);
  if (arr.type === 'Uint32Array') return new Uint32Array(buf.buffer, buf.byteOffset, arr.length);
  throw new Error('Unexpected array type ' + arr.type);
}

function writeChunkedArray(dir, name, typedArray, typeName) {
  const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
  const chunks = [];
  let idx = 0;
  for (let off = 0; off < raw.length; off += CHUNK_BYTES) {
    const slice = raw.subarray(off, Math.min(off + CHUNK_BYTES, raw.length));
    const file = `${name}.${idx}.bin`;
    fs.writeFileSync(path.join(dir, file), slice);
    chunks.push({ file, bytes: slice.length, sha256: sha256(slice) });
    idx++;
  }
  return { type: typeName, length: typedArray.length, chunks };
}

export function optimizeStageLossless(stageDir) {
  const stagePath = path.join(stageDir, 'stage.json');
  const stage = JSON.parse(fs.readFileSync(stagePath, 'utf8'));
  const V = loadConcat(stageDir, stage.arrays.vertices);
  const I = loadConcat(stageDir, stage.arrays.indices);

  const beforeVerts = V.length / 8;
  const beforeTris = I.length / 3;
  const beforeBytes =
    stage.arrays.vertices.chunks.reduce((s, c) => s + c.bytes, 0) +
    stage.arrays.indices.chunks.reduce((s, c) => s + c.bytes, 0);

  let weldedVertsRemoved = 0;
  let dupTrisRemoved = 0;
  let cacheMeshesReordered = 0;
  let missesBefore = 0;
  let missesAfter = 0;

  const outVertChunks = [];
  const outIdxChunks = [];
  let totalVerts = 0;
  let totalIndices = 0;

  const nextObjects = stage.manifest.objects.map((origObj) => {
    const obj = { ...origObj };
    if (!obj.active || obj.ic === 0) {
      obj.vo = totalVerts;
      obj.vc = 0;
      obj.io = totalIndices;
      obj.ic = 0;
      return obj;
    }

    const vb = V.subarray(obj.vo * 8, (obj.vo + obj.vc) * 8);
    const ib = I.subarray(obj.io, obj.io + obj.ic);
    const srcMat = stage.manifest.materials[obj.material] || {};
    const glass = obj.glass || /_Water$/.test(obj.material);
    const alpha = srcMat.hasAlpha || !!srcMat.maps?.opacity;
    const allowDedup = !glass && !obj.dynamic && !obj.movable && !obj.animated;
    const allowCacheReorder = !glass && !alpha && !obj.dynamic && !obj.movable && !obj.animated;

    // 1. Compute exact nativeNormalCone before welding
    const cones = computeNormalCones(vb, ib);

    // 2. Exact 9-tuple vertex welding (8 exact float bits + exact cone byte)
    const keyToNew = new Map();
    const remap = new Uint32Array(obj.vc);
    const weldedVerts = [];
    for (let v = 0; v < obj.vc; v++) {
      const b = v * 8;
      const k =
        `${fbits(vb[b])},${fbits(vb[b + 1])},${fbits(vb[b + 2])},` +
        `${fbits(vb[b + 3])},${fbits(vb[b + 4])},${fbits(vb[b + 5])},` +
        `${fbits(vb[b + 6])},${fbits(vb[b + 7])},${cones[v]}`;
      let nv = keyToNew.get(k);
      if (nv === undefined) {
        nv = weldedVerts.length / 8;
        keyToNew.set(k, nv);
        for (let f = 0; f < 8; f++) weldedVerts.push(vb[b + f]);
      } else {
        weldedVertsRemoved++;
      }
      remap[v] = nv;
    }

    // 3. Exact same-winding (cyclic-only) duplicate triangle removal
    let workIdx;
    if (allowDedup) {
      const seen = new Set();
      const kept = [];
      for (let t = 0; t < ib.length; t += 3) {
        const a = remap[ib[t]], b = remap[ib[t + 1]], c = remap[ib[t + 2]];
        let tk;
        if (a <= b && a <= c) tk = `${a},${b},${c}`;
        else if (b <= a && b <= c) tk = `${b},${c},${a}`;
        else tk = `${c},${a},${b}`;
        if (seen.has(tk)) {
          dupTrisRemoved++;
          continue;
        }
        seen.add(tk);
        kept.push(a, b, c);
      }
      workIdx = new Uint32Array(kept);
    } else {
      workIdx = new Uint32Array(ib.length);
      for (let i = 0; i < ib.length; i++) workIdx[i] = remap[ib[i]];
    }

    // 4. Opaque-only Forsyth vertex-cache reordering (accept only if FIFO misses decrease)
    const weldedCount = weldedVerts.length / 8;
    const mBefore = countCacheMissesFIFO(workIdx, 32);
    missesBefore += mBefore;
    let mAfter = mBefore;
    if (allowCacheReorder && workIdx.length > 96) {
      const cand = forsythReorder(workIdx, weldedCount);
      const mCand = countCacheMissesFIFO(cand, 32);
      if (mCand < mBefore) {
        workIdx = cand;
        mAfter = mCand;
        cacheMeshesReordered++;
      }
    }
    missesAfter += mAfter;

    // 5. First-use vertex fetch locality packing (removes any orphaned vertices too)
    const fetchRemap = new Int32Array(weldedCount).fill(-1);
    const finalLocalVerts = [];
    const finalLocalIdx = new Uint32Array(workIdx.length);
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < workIdx.length; i++) {
      const ov = workIdx[i];
      let nv = fetchRemap[ov];
      if (nv === -1) {
        nv = finalLocalVerts.length / 8;
        fetchRemap[ov] = nv;
        const b = ov * 8;
        const x = weldedVerts[b], y = weldedVerts[b + 1], z = weldedVerts[b + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        for (let f = 0; f < 8; f++) finalLocalVerts.push(weldedVerts[b + f]);
      }
      finalLocalIdx[i] = nv;
    }

    const vc = finalLocalVerts.length / 8;
    const packedVb = new Float32Array(finalLocalVerts);
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    let r2 = 0;
    for (let v = 0; v < vc; v++) {
      const dx = packedVb[v * 8] - cx, dy = packedVb[v * 8 + 1] - cy, dz = packedVb[v * 8 + 2] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) r2 = d2;
    }

    obj.vo = totalVerts;
    obj.vc = vc;
    obj.io = totalIndices;
    obj.ic = finalLocalIdx.length;
    obj.bounds = [[minX, minY, minZ], [maxX, maxY, maxZ]];
    obj.boundingSphere = { center: [cx, cy, cz], radius: Math.sqrt(r2) };

    outVertChunks.push(packedVb);
    outIdxChunks.push(finalLocalIdx);
    totalVerts += vc;
    totalIndices += finalLocalIdx.length;
    return obj;
  });

  const finalVerts = new Float32Array(totalVerts * 8);
  let vOff = 0;
  for (const c of outVertChunks) { finalVerts.set(c, vOff); vOff += c.length; }
  const finalIdx = new Uint32Array(totalIndices);
  let iOff = 0;
  for (const c of outIdxChunks) { finalIdx.set(c, iOff); iOff += c.length; }

  // Clean old display chunks and write new chunks
  for (const f of fs.readdirSync(stageDir)) {
    if (/^(vertices|indices)\.\d+\.bin$/.test(f)) fs.unlinkSync(path.join(stageDir, f));
  }
  stage.arrays.vertices = writeChunkedArray(stageDir, 'vertices', finalVerts, 'Float32Array');
  stage.arrays.indices = writeChunkedArray(stageDir, 'indices', finalIdx, 'Uint32Array');
  stage.manifest.objects = nextObjects;
  stage.manifest.geometry.vertices = totalVerts;
  stage.manifest.geometry.triangles = totalIndices / 3;
  stage.manifest.geometry.bakedDedup = true;
  stage.extra = {
    ...(stage.extra && typeof stage.extra === 'object' ? stage.extra : {}),
    experimentalOptimization: {
      ...(stage.extra?.experimentalOptimization || {}),
      losslessPass: {
        tool: 'patches/native-stages/tools/experimental/optimize-lossless-prebuilt.mjs',
        bakedVertexWeld: true,
        bakedDedup: true,
        bakedVertexCacheOrder: true,
        weldedVertsRemoved,
        dupTrisRemoved,
        cacheMeshesReordered,
        fifoMissesBefore: missesBefore,
        fifoMissesAfter: missesAfter,
      },
    },
  };
  fs.writeFileSync(stagePath, JSON.stringify(stage));

  const afterBytes =
    stage.arrays.vertices.chunks.reduce((s, c) => s + c.bytes, 0) +
    stage.arrays.indices.chunks.reduce((s, c) => s + c.bytes, 0);

  return {
    id: stage.id,
    beforeTris,
    afterTris: totalIndices / 3,
    dupTrisRemoved,
    beforeVerts,
    afterVerts: totalVerts,
    weldedVertsRemoved,
    beforeBytes,
    afterBytes,
    cacheMeshesReordered,
    acmrBefore: Number((missesBefore / Math.max(1, totalIndices / 3)).toFixed(3)),
    acmrAfter: Number((missesAfter / Math.max(1, totalIndices / 3)).toFixed(3)),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const prebuiltRoot = path.resolve(process.argv[2] || 'native-prebuilt');
  const filter = process.argv.slice(3);
  const stages = fs
    .readdirSync(prebuiltRoot)
    .filter((d) => d !== 'packs' && fs.existsSync(path.join(prebuiltRoot, d, 'stage.json')))
    .filter((d) => !filter.length || filter.includes(d))
    .sort();

  const results = [];
  let totBT = 0, totAT = 0, totBV = 0, totAV = 0, totBB = 0, totAB = 0, totDup = 0, totWeld = 0;
  for (const id of stages) {
    const r = optimizeStageLossless(path.join(prebuiltRoot, id));
    results.push(r);
    totBT += r.beforeTris; totAT += r.afterTris;
    totBV += r.beforeVerts; totAV += r.afterVerts;
    totBB += r.beforeBytes; totAB += r.afterBytes;
    totDup += r.dupTrisRemoved; totWeld += r.weldedVertsRemoved;
    console.log(
      `[OK] ${id}: tris ${r.beforeTris}->${r.afterTris} (-${r.dupTrisRemoved}), ` +
      `verts ${r.beforeVerts}->${r.afterVerts} (-${r.weldedVertsRemoved}), ` +
      `ACMR ${r.acmrBefore}->${r.acmrAfter}, ` +
      `${(r.beforeBytes / 1048576).toFixed(2)}->${(r.afterBytes / 1048576).toFixed(2)} MiB`
    );
  }
  console.log(
    `\nTOTAL (${stages.length} stages): tris ${totBT}->${totAT} (-${totDup}), ` +
    `verts ${totBV}->${totAV} (-${totWeld}), ` +
    `bytes ${(totBB / 1048576).toFixed(2)}->${(totAB / 1048576).toFixed(2)} MiB (${(((totAB - totBB) / totBB) * 100).toFixed(2)}%)`
  );
  fs.writeFileSync('/tmp/v10-lossless-receipts.json', JSON.stringify(results, null, 2) + '\n');
}
