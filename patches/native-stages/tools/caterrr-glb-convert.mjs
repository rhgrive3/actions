#!/usr/bin/env node
// Minimal GLB -> INKWAVE native-stage converter for caterrr/spl3-xiaoyu-resources-pack.
//
// Reads a pinned caterrr GLB (from local path or CDN with byte-length + SHA-256
// verification), bakes glTF scene transforms into INKWAVE's Float32x8 vertex
// layout, runs the exact runtime collision / BVH / paintCharts pipeline, and
// writes 16 MiB-chunked payloads + stage.json metadata without modifying any
// existing KiTrix runtime or prebuilt converter identities.
//
// Usage:
//   node patches/native-stages/tools/caterrr-glb-convert.mjs <stage-id> [--glb file.glb] [--out dir] [--keep-npc] [--extract-textures]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {optimizeStageLossless} from './experimental/optimize-lossless-prebuilt.mjs';
import {collision, buildSourceBVH} from '../runtime/source-convert.mjs';
import {PREBUILT_CHUNK_BYTES, FACE_KEYS, FACE_F64, FACE_I32} from '../runtime/prebuilt-format.mjs';
import {assertOutputRoot, resolveStageMetadata, attachPlayableMetadata, encodeKtx2ForStage, buildProductionRecord} from './caterrr-ktx2-pack.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CATERRR_CATALOG_PATH = path.join(HERE, 'caterrr-source-catalog.json');
const F = Math.fround;
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

// Reuse classify() and paintCharts() verbatim from source-convert.mjs without
// editing runtime/source-convert.mjs (which would invalidate existing KiTrix
// prebuiltConverterIdentity hashes).
const CONVERT_SOURCE = fs.readFileSync(path.join(HERE, '../runtime/source-convert.mjs'), 'utf8');
const {
  classify: runtimeClassify,
  paintCharts: runtimePaintCharts,
  roundEven: runtimeRoundEven,
  cross: runtimeCross,
  sourceTrianglePreparedOverlap: runtimeTriangleOverlap,
} = (() => {
  const classifySlice = CONVERT_SOURCE.slice(
    CONVERT_SOURCE.indexOf('const any='),
    CONVERT_SOURCE.indexOf('export function parseSourceOBJ')
  );
  const paintSlice = CONVERT_SOURCE.slice(
    CONVERT_SOURCE.indexOf('const roundEven='),
    CONVERT_SOURCE.indexOf('export function parseSourceMaterials')
  );
  return new Function(
    `const F=Math.fround;\n${classifySlice}\n${paintSlice}\nreturn {classify, paintCharts, roundEven, cross, sourceTrianglePreparedOverlap};`
  )();
})();

// Fallback chart builder when two slightly non-coplanar triangles share the same
// quantized (normal, distance, 8m-cell) bucket at large world coordinates and
// exceed paintCharts' 0.005m plane-error invariant. Splits only offending groups
// into strictly coplanar sub-charts so zero paintable triangles are dropped and
// chartMaxPlaneError remains < 0.005m.
function paintChartsWithCoplanarSplit(data, maxPlaneTol = 0.004) {
  const {triangles: T, normals: N, flags, objectIds, areas} = data;
  const groups = new Map();
  const ordered = [];
  const count = flags.length;
  const triangleFace = new Int32Array(count).fill(-1);

  for (let i = 0; i < count; i++) {
    if (!(flags[i] & 2) || N[i * 3 + 1] <= -0.5 || areas[i] <= 0.0004) continue;
    const j = i * 9, k = i * 3;
    const nx = N[k], ny = N[k + 1], nz = N[k + 2];
    const distance = F(F(F(T[j] * nx) + F(T[j + 1] * ny)) + F(T[j + 2] * nz));
    const k0 = objectIds[i];
    const k1 = runtimeRoundEven(F(nx * 10000));
    const k2 = runtimeRoundEven(F(ny * 10000));
    const k3 = runtimeRoundEven(F(nz * 10000));
    const k4 = runtimeRoundEven(F(distance * 1000));
    const k5 = Math.floor(F(F(F(T[j] + T[j + 3]) + T[j + 6]) / 3) / 8);
    const k6 = Math.floor(F(F(F(T[j + 1] + T[j + 4]) + T[j + 7]) / 3) / 8);
    const k7 = Math.floor(F(F(F(T[j + 2] + T[j + 5]) + T[j + 8]) / 3) / 8);
    const hash = (
      Math.imul(k0, 73856093) ^ Math.imul(k1, 19349663) ^ Math.imul(k2, 83492791) ^
      Math.imul(k3, 49979687) ^ Math.imul(k4, 86028121) ^ Math.imul(k5, 104395301) ^
      Math.imul(k6, 122949829) ^ Math.imul(k7, 141650939)
    ) >>> 0;
    const bucket = groups.get(hash);
    let group;
    if (bucket) {
      for (const candidate of bucket) {
        const key = candidate.key;
        if (key[0] === k0 && key[1] === k1 && key[2] === k2 && key[3] === k3 &&
            key[4] === k4 && key[5] === k5 && key[6] === k6 && key[7] === k7) {
          group = candidate;
          break;
        }
      }
    }
    if (group) {
      group.ids.push(i);
    } else {
      group = {key: [k0, k1, k2, k3, k4, k5, k6, k7], ids: [i]};
      if (bucket) bucket.push(group);
      else groups.set(hash, [group]);
      ordered.push(group);
    }
  }
  ordered.sort((a, b) => {
    for (let k = 0; k < a.key.length; k++) {
      const d = a.key[k] - b.key[k];
      if (d) return d;
    }
    return 0;
  });

  const triPlaneErr = (triId, ax, ay, az, nx, ny, nz) => {
    let err = 0;
    for (let j = 0; j < 3; j++) {
      const k = triId * 9 + j * 3;
      const e = Math.abs((T[k] - ax) * nx + (T[k + 1] - ay) * ny + (T[k + 2] - az) * nz);
      if (e > err) err = e;
    }
    return err;
  };

  const splitOrdered = [];
  let splitCount = 0;
  for (const group of ordered) {
    const ids = group.ids;
    if (ids.length <= 1) {
      splitOrdered.push(ids);
      continue;
    }
    const seed = ids[0];
    const ax = T[seed * 9], ay = T[seed * 9 + 1], az = T[seed * 9 + 2];
    const nx = N[seed * 3], ny = N[seed * 3 + 1], nz = N[seed * 3 + 2];
    let needsSplit = false;
    for (let i = 1; i < ids.length; i++) {
      if (triPlaneErr(ids[i], ax, ay, az, nx, ny, nz) > maxPlaneTol) {
        needsSplit = true;
        break;
      }
    }
    if (!needsSplit) {
      splitOrdered.push(ids);
      continue;
    }
    splitCount++;
    const subs = [];
    for (const id of ids) {
      let placed = false;
      for (const sub of subs) {
        if (triPlaneErr(id, sub.ax, sub.ay, sub.az, sub.nx, sub.ny, sub.nz) <= maxPlaneTol) {
          sub.ids.push(id);
          placed = true;
          break;
        }
      }
      if (!placed) {
        subs.push({
          ax: T[id * 9], ay: T[id * 9 + 1], az: T[id * 9 + 2],
          nx: N[id * 3], ny: N[id * 3 + 1], nz: N[id * 3 + 2],
          ids: [id],
        });
      }
    }
    for (const sub of subs) splitOrdered.push(sub.ids);
  }

  const faces = [];
  const projection = new Float64Array(splitOrdered.length * 5);
  let grid = 0, maxError = 0;
  for (const ids of splitOrdered) {
    const n = Array.from(N.subarray(ids[0] * 3, ids[0] * 3 + 3));
    let u = Math.abs(n[1]) < 0.9 ? runtimeCross([0, 1, 0], n) : [1 - n[0] * n[0], -n[1] * n[0], -n[2] * n[0]];
    const len = Math.hypot(...u);
    u = u.map(x => x / len);
    let v = runtimeCross(n, u);
    if (Math.abs(n[1]) < 0.3 && v[1] < 0) {
      u = u.map(x => -x);
      v = v.map(x => -x);
    }
    const original = Array.from(T.subarray(ids[0] * 9, ids[0] * 9 + 3));
    const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    let area = 0;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      area += areas[id];
      for (let j = 0; j < 3; j++) {
        const k = id * 9 + j * 3;
        const px = T[k], py = T[k + 1], pz = T[k + 2];
        const dx = px - original[0], dy = py - original[1], dz = pz - original[2];
        const a = dx * u[0] + dy * u[1] + dz * u[2];
        const b = dx * v[0] + dy * v[1] + dz * v[2];
        lo[0] = Math.min(lo[0], a); lo[1] = Math.min(lo[1], b);
        hi[0] = Math.max(hi[0], a); hi[1] = Math.max(hi[1], b);
        min[0] = Math.min(min[0], px); min[1] = Math.min(min[1], py); min[2] = Math.min(min[2], pz);
        max[0] = Math.max(max[0], px); max[1] = Math.max(max[1], py); max[2] = Math.max(max[2], pz);
      }
    }
    const origin = original.map((x, k) => x + u[k] * lo[0] + v[k] * lo[1]);
    const su = hi[0] - lo[0], sv = hi[1] - lo[1];
    const nu = Math.max(1, Math.ceil(su / 0.25)), nv = Math.max(1, Math.ceil(sv / 0.25));
    const cu = su / nu, cv = sv / nv;
    if (nu * nv > 1000000 || !Number.isFinite(su + sv)) throw Error('Unsupported source chart extent');
    const at = faces.length * 5;
    projection[at] = original[0]; projection[at + 1] = original[1]; projection[at + 2] = original[2];
    projection[at + 3] = lo[0]; projection[at + 4] = lo[1];
    faces.push({origin, u, v, n, su, sv, nu, nv, cu, cv, grid, object: objectIds[ids[0]], triangles: ids, bounds: [min, max], area});
    grid += nu * nv;
  }
  if (!faces.length || grid > 20000000) throw Error('Unsupported source paint charts');

  const mask = new Uint8Array(grid);
  const xy = new Float64Array(6);
  const edges = new Float64Array(21);
  for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
    const face = faces[faceIndex];
    const {origin, u, v, n, nu, nv, cu, cv, grid: gOff, triangles: ids} = face;
    const at = faceIndex * 5;
    for (const id of ids) {
      triangleFace[id] = faceIndex;
      for (let j = 0; j < 3; j++) {
        const k = id * 9 + j * 3;
        const dx = T[k] - projection[at], dy = T[k + 1] - projection[at + 1], dz = T[k + 2] - projection[at + 2];
        xy[j * 2] = (dx * u[0] + dy * u[1] + dz * u[2]) - projection[at + 3];
        xy[j * 2 + 1] = (dx * v[0] + dy * v[1] + dz * v[2]) - projection[at + 4];
        const ex = T[k] - origin[0], ey = T[k + 1] - origin[1], ez = T[k + 2] - origin[2];
        maxError = Math.max(maxError, Math.abs(ex * n[0] + ey * n[1] + ez * n[2]));
      }
      const ax = xy[0], ay = xy[1], bx = xy[2], by = xy[3], cx = xy[4], cy = xy[5];
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(den) < 1e-12) continue;
      const minX = Math.min(ax, bx, cx), maxX = Math.max(ax, bx, cx);
      const minY = Math.min(ay, by, cy), maxY = Math.max(ay, by, cy);
      const x0 = Math.max(0, Math.trunc(minX / cu)), x1 = Math.min(nu, Math.trunc(maxX / cu) + 1);
      const y0 = Math.max(0, Math.trunc(minY / cv)), y1 = Math.min(nv, Math.trunc(maxY / cv) + 1);
      for (let edge = 0; edge < 3; edge++) {
        const ex = edge === 0 ? bx - ax : edge === 1 ? cx - bx : ax - cx;
        const ey = edge === 0 ? by - ay : edge === 1 ? cy - by : ay - cy;
        const enx = -ey, eny = ex, k = edge * 7;
        const a = ax * enx + ay * eny, b = bx * enx + by * eny, c = cx * enx + cy * eny;
        edges[k] = enx; edges[k + 1] = eny;
        edges[k + 2] = Math.max(a, b, c); edges[k + 3] = Math.min(a, b, c);
        edges[k + 4] = 1e-9 * (Math.abs(enx) + Math.abs(eny));
        edges[k + 5] = Math.abs(enx); edges[k + 6] = Math.abs(eny);
      }
      for (let j = y0; j < y1; j++) {
        for (let k = x0; k < x1; k++) {
          if (runtimeTriangleOverlap(minX, maxX, minY, maxY, k * cu, j * cv, (k + 1) * cu, (j + 1) * cv, edges)) {
            mask[gOff + j * nu + k] = 1;
          }
        }
      }
    }
  }
  if (maxError > 0.005) throw Error('Unsupported source paint charts');
  return {faces, mask, triangleFace, chartMaxPlaneError: maxError, splitCharts: splitCount};
}

const WORKER_SOURCE = fs.readFileSync(path.join(HERE, '../runtime/source-worker.mjs'), 'utf8');
const {compactInactiveDisplay, prepareDisplayTransport} = new Function(
  WORKER_SOURCE.slice(
    WORKER_SOURCE.indexOf('function compactInactiveDisplay'),
    WORKER_SOURCE.indexOf('self.onmessage')
  ) + '\nreturn {compactInactiveDisplay, prepareDisplayTransport};'
)();

const TYPE_COMPONENTS = {SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16};
const COMPONENT_SIZE = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4};

export function loadCaterrrCatalog(catalogPath = CATERRR_CATALOG_PATH) {
  return JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
}

export function caterrrGlbUrl(catalog, stage) {
  return catalog.cdnBase.replace(/\/+$/, '') + stage.glb;
}

export function parseGLB(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20) throw Error('GLB too short');
  if (view.getUint32(0, true) !== 0x46546c67) throw Error('Invalid GLB magic');
  const version = view.getUint32(4, true);
  if (version !== 2) throw Error('Unsupported GLB version: ' + version);
  const totalLength = view.getUint32(8, true);
  if (totalLength !== bytes.byteLength) throw Error(`Invalid GLB length: header=${totalLength}, actual=${bytes.byteLength}`);

  let offset = 12, gltf = null, bin = new Uint8Array(0);
  while (offset + 8 <= totalLength) {
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = start + chunkLen;
    if (end > totalLength) throw Error('Truncated GLB chunk');
    if (chunkType === 0x4e4f534a) {
      gltf = JSON.parse(new TextDecoder('utf-8').decode(bytes.subarray(start, end)));
    } else if (chunkType === 0x004e4942) {
      bin = bytes.subarray(start, end);
    }
    offset = end;
  }
  if (!gltf) throw Error('GLB missing JSON chunk');
  return {gltf, bin};
}

function readComponent(view, byteOffset, componentType, normalized) {
  let v;
  switch (componentType) {
    case 5126: return view.getFloat32(byteOffset, true);
    case 5125: v = view.getUint32(byteOffset, true); return normalized ? v / 4294967295 : v;
    case 5123: v = view.getUint16(byteOffset, true); return normalized ? v / 65535 : v;
    case 5122: v = view.getInt16(byteOffset, true); return normalized ? Math.max(v / 32767, -1) : v;
    case 5121: v = view.getUint8(byteOffset); return normalized ? v / 255 : v;
    case 5120: v = view.getInt8(byteOffset); return normalized ? Math.max(v / 127, -1) : v;
    default: throw Error('Unsupported glTF componentType: ' + componentType);
  }
}

function readAccessor(gltf, bin, index) {
  const acc = gltf.accessors?.[index];
  if (!acc) throw Error('Missing glTF accessor: ' + index);
  const numComp = TYPE_COMPONENTS[acc.type];
  const compSize = COMPONENT_SIZE[acc.componentType];
  if (!numComp || !compSize) throw Error(`Unsupported accessor type=${acc.type} componentType=${acc.componentType}`);
  if (acc.sparse) throw Error('Unsupported sparse accessor: ' + index);
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv || bv.buffer !== 0) throw Error('Expected embedded bufferView: ' + index);
  const count = acc.count, size = numComp * compSize;
  const start = bv.byteOffset ?? 0, offset = acc.byteOffset ?? 0, stride = bv.byteStride ?? size;
  if (![start, offset, stride, bv.byteLength, count].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !count || stride < size || start + bv.byteLength > bin.length ||
      offset + (count - 1) * stride + size > bv.byteLength) throw Error('Invalid accessor range: ' + index);
  const baseOffset = start + offset;
  const out = acc.componentType === 5126 || acc.normalized ? new Float32Array(count * numComp) : new Uint32Array(count * numComp);
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);

  if (stride === numComp * compSize && !acc.normalized) {
    if (acc.componentType === 5126 && ((bin.byteOffset + baseOffset) & 3) === 0) {
      out.set(new Float32Array(bin.buffer, bin.byteOffset + baseOffset, count * numComp));
      return out;
    }
    if (acc.componentType === 5123 && ((bin.byteOffset + baseOffset) & 1) === 0) {
      const src = new Uint16Array(bin.buffer, bin.byteOffset + baseOffset, count * numComp);
      for (let i = 0; i < src.length; i++) out[i] = src[i];
      return out;
    }
    if (acc.componentType === 5125 && ((bin.byteOffset + baseOffset) & 3) === 0) {
      out.set(new Uint32Array(bin.buffer, bin.byteOffset + baseOffset, count * numComp));
      return out;
    }
  }

  for (let i = 0; i < count; i++) {
    const row = baseOffset + i * stride;
    for (let c = 0; c < numComp; c++) {
      out[i * numComp + c] = readComponent(view, row + c * compSize, acc.componentType, !!acc.normalized);
    }
  }
  return out;
}

const IDENTITY_MAT4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mat4Mul(a, b) {
  const out = new Array(16);
  for (let col = 0; col < 4; col++) {
    const c = col * 4;
    const b0 = b[c], b1 = b[c + 1], b2 = b[c + 2], b3 = b[c + 3];
    out[c]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
    out[c + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
    out[c + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function nodeLocalMatrix(node) {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) return node.matrix;
  const [tx, ty, tz] = node.translation || [0, 0, 0];
  const [qx, qy, qz, qw] = node.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale || [1, 1, 1];
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

function normalMatrix3(m) {
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[4], a11 = m[5], a12 = m[6];
  const a20 = m[8], a21 = m[9], a22 = m[10];
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  const det = a00 * b01 + a01 * b11 + a02 * b21;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    throw Error('Singular or non-finite mesh transform');
  }
  const inv = 1 / det;
  return {
    det,
    mat: [
      b01 * inv, (-a22 * a01 + a02 * a21) * inv, (a12 * a01 - a02 * a11) * inv,
      b11 * inv, (a22 * a00 - a02 * a20) * inv, (-a12 * a00 + a02 * a10) * inv,
      b21 * inv, (-a21 * a00 + a01 * a20) * inv, (a11 * a00 - a01 * a10) * inv,
    ],
  };
}

// Normalize caterrr Banc node names so runtime classify() recognizes field
// objects (e.g. Lft_FldObj_WaveFloor00_... -> FldObj_WaveFloor00_...) while
// retaining submesh suffixes for decor/layer detection.
const stripBlenderSuffix = name => name.replace(/(?:\.\d{3,})+$/, '');

export function normalizeCaterrrObjectName(rootName, leafName) {
  const root = stripBlenderSuffix(rootName || '');
  const leaf = stripBlenderSuffix(leafName || '');
  const normalizedRoot = root.startsWith('Lft_FldObj_') ? root.slice(4) : root;
  if (!normalizedRoot) return leaf || 'Unnamed';
  if (!leaf || leaf === root) return normalizedRoot;
  return `${normalizedRoot}__${leaf}`;
}

export function isNpcNodeName(name) {
  return /^(?:Npc|Enemy|Amiibo)/i.test(name || '');
}

function extractMaterialsAndImages(gltf, bin) {
  const images = [];
  const rawImages = gltf.images || [];
  for (let i = 0; i < rawImages.length; i++) {
    const img = rawImages[i];
    if (img.bufferView === undefined) {
      images.push(null);
      continue;
    }
    const bv = gltf.bufferViews[img.bufferView];
    const start = bv.byteOffset || 0;
    const bytes = bin.subarray(start, start + bv.byteLength);
    const hash = sha256(bytes);
    const ext = img.mimeType === 'image/jpeg' ? '.jpg' : img.mimeType === 'image/webp' ? '.webp' : '.png';
    const file = `textures/${hash.slice(0, 24)}${ext}`;
    images.push({index: i, name: img.name || `image_${i}`, mimeType: img.mimeType || 'image/png', file, bytes, sha256: hash});
  }

  const texImageFile = texInfo => {
    if (!texInfo || texInfo.index === undefined) return null;
    const tex = gltf.textures?.[texInfo.index];
    if (!tex || tex.source === undefined) return null;
    return images[tex.source]?.file || null;
  };

  const materialNames = [];
  const materials = Object.create(null);
  const rawMaterials = gltf.materials || [];
  for (let i = 0; i < rawMaterials.length; i++) {
    const m = rawMaterials[i] || {};
    const baseName = stripBlenderSuffix(m.name || '') || `Material_${i}`;
    // Keep semantic suffixes (_np, _op, _Water, etc.) at the end, including
    // on the material key later inspected by the renderer and decor policy.
    let matName = baseName;
    for (let n = i; Object.hasOwn(materials, matName); n++) matName = `${n}__${baseName}`;
    materialNames[i] = matName;
    const pbr = m.pbrMetallicRoughness || {};
    const maps = {};
    const normal = texImageFile(m.normalTexture);
    const roughness = texImageFile(pbr.metallicRoughnessTexture);
    const emissive = texImageFile(m.emissiveTexture);
    if (normal) maps.normal = normal;
    if (roughness) maps.roughness = roughness;
    if (emissive) maps.emissive = emissive;
    const albedo = texImageFile(pbr.baseColorTexture);
    const entry = {maps, channels: {}};
    if (albedo) entry.albedo = albedo;
    if (Array.isArray(pbr.baseColorFactor) && pbr.baseColorFactor.length >= 3) {
      entry.diffuse = pbr.baseColorFactor.slice(0, 3).map(Number);
    }
    entry.hasAlpha = m.alphaMode === 'BLEND' || m.alphaMode === 'MASK';
    entry.inferSourceChannels = true;
    materials[matName] = entry;
  }

  return {images, materialNames, materials};
}

function buildCaterrrCharts(col) {
  try {
    return runtimePaintCharts(col, false);
  } catch (err) {
    if (err?.message === 'Unsupported source paint charts') {
      return paintChartsWithCoplanarSplit(col, 0.004);
    } else {
      throw err;
    }
  }
}

export function rebuildCaterrrPaint(col) {
  const {faces, mask, triangleFace, chartMaxPlaneError} = buildCaterrrCharts(col);
  return {mask, triangleFace, chartMaxPlaneError, ...packFaces(faces)};
}

function packFaces(faces) {
  const n = faces.length;
  const f64 = new Float64Array(n * FACE_F64);
  const i32 = new Int32Array(n * FACE_I32);
  const offsets = new Uint32Array(n + 1);
  let tris = 0;
  for (const f of faces) tris += f.triangles.length;
  const ids = new Uint32Array(tris);
  faces.forEach((f, i) => {
    const keys = Object.keys(f).join();
    if (keys !== FACE_KEYS) throw Error('Unexpected paint face layout: ' + keys);
    f64.set([...f.origin, ...f.u, ...f.v, ...f.n, f.su, f.sv, f.cu, f.cv, ...f.bounds[0], ...f.bounds[1], f.area], i * FACE_F64);
    i32.set([f.nu, f.nv, f.grid, f.object], i * FACE_I32);
    offsets[i + 1] = offsets[i] + f.triangles.length;
    ids.set(f.triangles, offsets[i]);
  });
  return {faceF64: f64, faceI32: i32, faceTriangleOffsets: offsets, faceTriangles: ids};
}

// The playable decks themselves span 208 m and 207 m respectively. Restrict
// the exception to the reviewed deck meshes within the local arena bounds.
// It never turns an inactive or non-collidable object into a solid surface.
export function isLongArenaFloor(id, name, min, max) {
  if (id === 'hammerhead') {
    return /^Fld_Kaisou04_\d+__ConcreteFloor(?:A_08_1__FloorA|A_09_1__FloorPanel|B_14_1__FloorTrim)$/.test(name) &&
      min[0] >= -30.01 && max[0] <= 30.01 && min[2] >= -104.01 && max[2] <= 104.01;
  }
  return id === 'urchin' && /^Fld_Crank02_\d+__Asphalt_1__AsphaltBace$/.test(name) &&
    min[0] >= -103.51 && max[0] <= 103.51 && min[2] >= -37.82 && max[2] <= 37.82;
}

// Shift before building charts and spatial indices. Preserve the original
// collision triangle order and normals, including cyclic display duplicates.
export function alignStaticDeck(data, meta) {
  const {manifest:m, vertices, triangles} = data;
  const dy = meta.worldOffsetY;
  if (!Number.isFinite(dy) || m.worldOffsetY != null || m.id !== meta.id) throw Error('Invalid deck translation');
  m.worldOffsetY = dy;
  for (let i=1; i<vertices.length; i+=8) vertices[i]+=dy;
  for (let i=1; i<triangles.length; i+=3) triangles[i]+=dy;
  // Float32 translation can slightly change the area of small triangles.
  // Match the corner order and rounding of collision() in source-convert.
  const f=Math.fround, t=triangles;
  const areas=data.areas=new Float32Array(t.length/9);
  for (let i=0; i<t.length; i+=9) {
    const x=f(t[i+3]-t[i]), y=f(t[i+4]-t[i+1]), z=f(t[i+5]-t[i+2]);
    const u=f(t[i+6]-t[i]), v=f(t[i+7]-t[i+1]), w=f(t[i+8]-t[i+2]);
    const a=f(f(y*w)-f(z*v)), b=f(f(z*u)-f(x*w)), c=f(f(x*v)-f(y*u));
    areas[i/9]=f(Math.sqrt(f(f(f(a*a)+f(b*b))+f(c*c))))*.5;
  }
  for (const o of m.objects) {
    for (const v of o.bounds) v[1]=Math.fround(v[1]+dy);
    if (o.boundingSphere) {
      const center = o.boundingSphere.center;
      center[1]+=dy;
      let r2=0;
      for (let i=o.vo*8; i<(o.vo+o.vc)*8; i+=8) {
        r2=Math.max(r2,(vertices[i]-center[0])**2+(vertices[i+1]-center[1])**2+(vertices[i+2]-center[2])**2);
      }
      o.boundingSphere.radius=Math.sqrt(r2);
    }
  }
  // Mahi is the static low-tide layout. The separate high-tide sheet at
  // source Y=12 covers its playable Y=10 deck. Use the game's own sea.
  if (m.id==='mahi') {
    const sheet=m.objects.filter(o=>/^FldObj_HiagariWater_\d+__FldObj_HiagariWater__Water$/.test(o.name));
    if (sheet.length!==1 || sheet[0].collidable) throw Error('Unexpected Mahi water sheet');
    sheet[0].active=false;
  }
}

export function convertCaterrrGLB(glbBuffer, stageMeta, options = {}) {
  const {
    excludeNpc = true,
    compactInactiveDisplay: doCompact = true,
    compactBVHCenters = false,
    maxPaintableSpan = 200,
  } = options;

  const sourceSha256 = sha256(glbBuffer instanceof ArrayBuffer ? new Uint8Array(glbBuffer) : glbBuffer);
  const sourceBytes = glbBuffer.byteLength;
  if ((stageMeta.glbSha256 != null || stageMeta.glbBytes != null) &&
      (stageMeta.glbBytes !== sourceBytes || stageMeta.glbSha256 !== sourceSha256)) {
    throw Error(`Pinned GLB mismatch for ${stageMeta.id}: bytes=${sourceBytes}, sha256=${sourceSha256}`);
  }
  const {gltf, bin} = parseGLB(glbBuffer);
  const {images, materialNames, materials: allMaterials} = extractMaterialsAndImages(gltf, bin);
  const sceneIdx = gltf.scene ?? 0;
  const rootNodes = gltf.scenes?.[sceneIdx]?.nodes || [];
  const compiledSemantics = Object.create(null);

  const primJobs = [];
  const visited = new Set();
  let totalVertices = 0, totalIndices = 0, skippedNpcNodes = 0, demotedOversizedBg = 0;

  const visit = (nodeIdx, parentMat, rootName) => {
    if (visited.has(nodeIdx)) throw Error('Repeated or cyclic scene node: ' + nodeIdx);
    visited.add(nodeIdx);
    const node = gltf.nodes?.[nodeIdx];
    if (!node) throw Error('Missing scene node: ' + nodeIdx);
    if (node.matrix && (node.translation || node.rotation || node.scale)) throw Error('Mixed matrix and TRS on node: ' + nodeIdx);
    for (const [field, count] of [['matrix', 16], ['rotation', 4], ['translation', 3], ['scale', 3]]) {
      const tuple = node[field];
      if (tuple !== undefined && (!Array.isArray(tuple) || tuple.length !== count || !tuple.every(Number.isFinite)))
        throw Error('Invalid transform on node: ' + nodeIdx);
    }
    const nodeName = node.name || `Node_${nodeIdx}`;
    const topName = rootName ?? nodeName;
    if (excludeNpc && isNpcNodeName(topName)) {
      skippedNpcNodes++;
      return;
    }
    const worldMat = mat4Mul(parentMat, nodeLocalMatrix(node));
    if (node.mesh !== undefined) {
      const mesh = gltf.meshes?.[node.mesh];
      if (mesh?.primitives?.length) {
        const nmat = normalMatrix3(worldMat);
        for (let pi = 0; pi < mesh.primitives.length; pi++) {
          const prim = mesh.primitives[pi];
          if ((prim.mode ?? 4) !== 4) continue;
          if (prim.attributes?.POSITION === undefined) continue;
          const posAcc = gltf.accessors[prim.attributes.POSITION];
          const vc = posAcc.count;
          const ic = prim.indices !== undefined ? gltf.accessors[prim.indices].count : vc;
          if (!vc || ic < 3 || ic % 3 || posAcc.type !== 'VEC3' || posAcc.componentType !== 5126)
            throw Error('Invalid triangle primitive: ' + nodeName);
          for (const [key, type] of [['NORMAL', 'VEC3'], ['TEXCOORD_0', 'VEC2']]) {
            if (prim.attributes[key] === undefined) continue;
            const acc = gltf.accessors[prim.attributes[key]];
            if (acc?.type !== type || acc.count !== vc) throw Error('Invalid ' + key + ': ' + nodeName);
          }
          if (prim.indices !== undefined) {
            const acc = gltf.accessors[prim.indices];
            if (acc.type !== 'SCALAR' || acc.normalized || ![5121, 5123, 5125].includes(acc.componentType))
              throw Error('Invalid index accessor: ' + nodeName);
          }
          const matName = prim.material !== undefined ? (materialNames[prim.material] || 'Default') : 'Default';
          const objName = normalizeCaterrrObjectName(topName, mesh.primitives.length > 1 ? `${stripBlenderSuffix(nodeName)}_p${pi}` : nodeName);
          const semanticName = stripBlenderSuffix(gltf.materials?.[prim.material]?.name || matName);
          // Wahoo's central floor and both bridge sections are placed as lifts.
          // Use their frozen pose for the trial. Keep names and material exclusions.
          const deck = stageMeta.id === 'wahoo' && /^Lft_Carousel(?:CircleFloorMove|BridgeMove[AB])_\d+__/.test(objName);
          const cls = runtimeClassify(deck ? 'FldObj_' + objName : objName, semanticName, stageMeta.sourceSemantics, compiledSemantics);
          if (/NoPaint/i.test(objName + ' ' + semanticName)) cls.paintable = false;
          const keep = !doCompact || cls.active;
          primJobs.push({prim, worldMat, nmat, vc, ic, matName, objName, cls, keep});
          if (keep) {
            totalVertices += vc;
            totalIndices += ic;
          }
        }
      }
    }
    for (const childIdx of node.children || []) visit(childIdx, worldMat, topName);
  };

  for (const r of rootNodes) visit(r, IDENTITY_MAT4, null);
  if (!primJobs.length) throw Error('No triangle primitives found in GLB');

  const vertices = new Float32Array(totalVertices * 8);
  const indices = new Uint32Array(totalIndices);
  const objects = [];
  let vo = 0, io = 0;

  for (const job of primJobs) {
    const {prim, worldMat: m, nmat, vc, ic, matName, objName, keep} = job;
    const cls = {...job.cls};
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    const pos = readAccessor(gltf, bin, prim.attributes.POSITION);
    const hasNorm = prim.attributes.NORMAL !== undefined;
    const norm = hasNorm ? readAccessor(gltf, bin, prim.attributes.NORMAL) : null;
    const hasUV = prim.attributes.TEXCOORD_0 !== undefined;
    const uv = hasUV ? readAccessor(gltf, bin, prim.attributes.TEXCOORD_0) : null;

    if (![pos, norm, uv].every(a => !a || a.every(Number.isFinite))) throw Error('Non-finite attribute: ' + objName);
    if (keep) {
      const nm = nmat.mat;
      for (let i = 0; i < vc; i++) {
        const px = pos[i * 3], py = pos[i * 3 + 1], pz = pos[i * 3 + 2];
        const wx = F(m[0] * px + m[4] * py + m[8]  * pz + m[12]);
        const wy = F(m[1] * px + m[5] * py + m[9]  * pz + m[13]);
        const wz = F(m[2] * px + m[6] * py + m[10] * pz + m[14]);
        if (!Number.isFinite(wx + wy + wz)) throw Error('Non-finite vertex: ' + objName);
        if (wx < min[0]) min[0] = wx; if (wx > max[0]) max[0] = wx;
        if (wy < min[1]) min[1] = wy; if (wy > max[1]) max[1] = wy;
        if (wz < min[2]) min[2] = wz; if (wz > max[2]) max[2] = wz;

        let nx = 0, ny = 1, nz = 0;
        if (norm) {
          const sx = norm[i * 3], sy = norm[i * 3 + 1], sz = norm[i * 3 + 2];
          // nm stores the inverse in column-major order. Multiply by its transpose.
          nx = nm[0] * sx + nm[1] * sy + nm[2] * sz;
          ny = nm[3] * sx + nm[4] * sy + nm[5] * sz;
          nz = nm[6] * sx + nm[7] * sy + nm[8] * sz;
          const len = Math.hypot(nx, ny, nz);
          if (len > 1e-8) { nx = F(nx / len); ny = F(ny / len); nz = F(nz / len); }
          else { nx = 0; ny = 1; nz = 0; }
        }
        const at = (vo + i) * 8;
        vertices[at] = wx; vertices[at + 1] = wy; vertices[at + 2] = wz;
        vertices[at + 3] = nx; vertices[at + 4] = ny; vertices[at + 5] = nz;
        vertices[at + 6] = uv ? F(uv[i * 2]) : 0;
        vertices[at + 7] = uv ? F(1 - uv[i * 2 + 1]) : 0;
      }

      // Distant horizon / sky / outer-ground submeshes bundled under Fld_* in
      // caterrr GLBs can span >200m and would exceed paintCharts' 1M-cell cap.
      // Keep them rendered as background, but exclude from collision/paint.
      const span = Math.max(max[0] - min[0], max[2] - min[2]);
      if (cls.collidable && span > maxPaintableSpan && !isLongArenaFloor(stageMeta.id, objName, min, max)) {
        cls.background = true;
        cls.collidable = false;
        cls.paintable = false;
        demotedOversizedBg++;
      }

      const flip = nmat.det < 0;
      if (prim.indices !== undefined) {
        const idx = readAccessor(gltf, bin, prim.indices);
        if (idx.some(value => value >= vc)) throw Error('Index outside primitive: ' + objName);
        for (let i = 0; i + 2 < ic; i += 3) {
          indices[io + i] = idx[i];
          indices[io + i + 1] = flip ? idx[i + 2] : idx[i + 1];
          indices[io + i + 2] = flip ? idx[i + 1] : idx[i + 2];
        }
      } else {
        for (let i = 0; i + 2 < ic; i += 3) {
          indices[io + i] = i;
          indices[io + i + 1] = flip ? i + 2 : i + 1;
          indices[io + i + 2] = flip ? i + 1 : i + 2;
        }
      }
      objects.push({name: objName, material: matName, vo, vc, io, ic, bounds: [min, max], sourceHasUV: hasUV, ...cls});
      vo += vc;
      io += ic;
    } else {
      objects.push({name: objName, material: matName, vo, vc: 0, io, ic: 0, bounds: [[0, 0, 0], [0, 0, 0]], sourceHasUV: hasUV, ...cls});
    }
  }

  const geometry = {vertices, indices, objects};
  const col = collision(geometry);
  const placement={id:stageMeta.id,objects};
  if (stageMeta.worldOffsetY) {
    const source={manifest:placement,vertices,triangles:col.triangles};
    alignStaticDeck(source,stageMeta);
    col.areas=source.areas;
  }
  const bvh = buildSourceBVH(col.triangles, {compactCenters: compactBVHCenters});
  const charts = buildCaterrrCharts(col);

  const activeMats = new Set(objects.filter(o => o.active).map(o => o.material));
  const materials = Object.create(null);
  for (const name of activeMats) {
    materials[name] = allMaterials[name] || {maps: {}, channels: {}, hasAlpha: false, inferSourceChannels: true};
  }

  const usedFiles = new Set();
  for (const m of Object.values(materials)) {
    for (const p of [m.albedo, ...Object.values(m.maps || {})]) if (p) usedFiles.add(p);
  }
  const textureIntegrity = {};
  const usedImages = [];
  for (const img of images) {
    if (!img || !usedFiles.has(img.file)) continue;
    if (!textureIntegrity[img.file]) {
      textureIntegrity[img.file] = {bytes: img.bytes.byteLength, sha256: img.sha256, mimeType: img.mimeType};
      usedImages.push(img);
    }
  }

  const manifest = {
    schema: 1,
    id: stageMeta.id,
    internal: stageMeta.internal,
    caterrrSource: stageMeta.caterrrSource || stageMeta.internal,
    name: stageMeta.name || stageMeta.id,
    sourceFormat: 'caterrr-glb',
    sourceSha256,
    sourceBytes,
    version1130Verified: false,
    coordinates: 'glTF 2.0 Y-up meters baked to world float32',
    ...(placement.worldOffsetY ? {worldOffsetY:placement.worldOffsetY} : {}),
    objects,
    materials,
    faces: charts.faces,
    textureIntegrity,
    gridCells: charts.mask.length,
    geometry: {
      vertices: vertices.length / 8,
      triangles: indices.length / 3,
      collisionTriangles: col.flags.length,
      bvhNodes: bvh.nodes.length / 8,
      paintFaces: charts.faces.length,
    },
    chartMaxPlaneError: charts.chartMaxPlaneError,
    cell: 0.25,
    skippedNpcNodes,
    demotedOversizedBg,
  };

  delete col.areas;
  let data = {
    ...col,
    ...bvh,
    vertices,
    indices,
    mask: charts.mask,
    triangleFace: charts.triangleFace,
    manifest,
  };
  attachPlayableMetadata(manifest, stageMeta, charts.faces);
  data = prepareDisplayTransport(compactInactiveDisplay(data));
  return {data, usedImages};
}

function writeChunks(dir, name, typed) {
  const bytes = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
  const chunks = [];
  for (let offset = 0, index = 0; offset < bytes.length || index === 0; offset += PREBUILT_CHUNK_BYTES, index++) {
    const part = bytes.subarray(offset, Math.min(bytes.length, offset + PREBUILT_CHUNK_BYTES));
    const file = `${name}.${index}.bin`;
    fs.writeFileSync(path.join(dir, file), part);
    chunks.push({file, bytes: part.length, sha256: sha256(part)});
    if (!bytes.length) break;
  }
  return {type: typed.constructor.name, length: typed.length, chunks};
}

export function writeMinimalPrebuilt(outDir, stageMeta, converted, {extractTextures = false, overwrite = false, productionRecord = false, packTables = false} = {}) {
  const {data, usedImages} = converted;
  const manifest = {...data.manifest};
  if (stageMeta.id !== manifest.id || (stageMeta.glbSha256 != null && stageMeta.glbSha256 !== manifest.sourceSha256) ||
      (stageMeta.glbBytes != null && stageMeta.glbBytes !== manifest.sourceBytes)) throw Error('Inconsistent GLB source metadata');
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(stageMeta.id)) throw Error('Invalid stage id');
  if (productionRecord && (packTables || extractTextures || !manifest.prebuiltTexturePacks?.length))
    throw Error('Full output needs KTX2 packs and separate array chunks');
  const root = assertOutputRoot(outDir, {productionRecord, extractTextures});
  const stageDir = path.join(root, stageMeta.id);
  const stageJsonPath = path.join(stageDir, 'stage.json');
  if (fs.existsSync(stageDir) && !overwrite) throw Object.assign(Error('Stage already exists'), {code: 'EEXIST'});

  // Optimize and read back the new record before replacing any previous files.
  // Use sibling directories so a failed rename can be rolled back on the same volume.
  const temp = fs.mkdtempSync(path.join(root, '.' + stageMeta.id + '-'));
  const next = path.join(temp, 'next'), previous = path.join(temp, 'previous');
  try {
    fs.mkdirSync(next);
    const record = writeTrialFiles(next, stageMeta, data, manifest, extractTextures ? usedImages : [], productionRecord);
    if (packTables) packTrialTables(next, record);
    if (overwrite && fs.existsSync(stageDir)) fs.renameSync(stageDir, previous);
    try {
      fs.renameSync(next, stageDir);
    } catch (error) {
      if (fs.existsSync(previous)) fs.renameSync(previous, stageDir);
      throw error;
    }
    fs.rmSync(previous, {recursive: true, force: true});
    return {stageDir, stageJsonPath, record};
  } finally {
    // Preserve the backup if the filesystem itself prevented rollback.
    if (!fs.existsSync(previous)) fs.rmSync(temp, {recursive: true, force: true});
  }
}

// Only call on a private staging directory. Small 32-bit tables share a
// single file. Keep the byte hash and length of every constituent slice.
export const TRIAL_TABLES = ['flags', 'objectIds', 'order', 'triangleFace',
  'faceI32', 'faceTriangleOffsets', 'faceTriangles'];

export function packTrialTables(dir, record) {
  if (record.schema !== 'inkwave-caterrr-glb-prep-v1') throw Error('Expected unpacked trial record');
  const parts = [];
  let offset = 0;
  for (const name of TRIAL_TABLES) {
    const chunks = record.arrays[name].chunks;
    if (chunks.length !== 1 || chunks[0].file !== name + '.0.bin') throw Error('Invalid trial table: ' + name);
    const chunk = chunks[0];
    const part = fs.readFileSync(path.join(dir, chunk.file));
    if (part.length !== chunk.bytes || sha256(part) !== chunk.sha256) throw Error('Trial table mismatch: ' + name);
    parts.push(part);
    chunks[0] = {...chunk, file:'tables.0.bin', offset};
    offset += part.length;
  }
  if (offset > PREBUILT_CHUNK_BYTES) throw Error('Trial tables exceed 16 MiB');
  const data = Buffer.concat(parts);
  record.schema = 'inkwave-caterrr-glb-prep-v2';
  record.tables = {file:'tables.0.bin', bytes:data.length, sha256:sha256(data)};
  fs.writeFileSync(path.join(dir, record.tables.file), data, {flag:'wx'});
  fs.writeFileSync(path.join(dir, 'stage.json'), JSON.stringify(record));
  for (const name of TRIAL_TABLES) fs.unlinkSync(path.join(dir, name + '.0.bin'));
}

function writeTrialFiles(stageDir, stageMeta, data, manifest, usedImages, productionRecord) {
  const packed = packFaces(manifest.faces);
  manifest.faces = null;
  manifest.prebuiltFaces = manifest.geometry.paintFaces;
  const payload = {...data, ...packed};
  const arrays = {}, extra = {};
  for (const [key, value] of Object.entries(payload)) {
    if (key === 'manifest') continue;
    if (ArrayBuffer.isView(value)) arrays[key] = writeChunks(stageDir, key, value);
    else extra[key] = value;
  }

  if (usedImages.length) {
    for (const img of usedImages) {
      const target = path.join(stageDir, img.file);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, img.bytes);
    }
  }

  const record = productionRecord ? buildProductionRecord(stageMeta, manifest, arrays, extra) : {
    schema: 'inkwave-caterrr-glb-prep-v1',
    id: stageMeta.id,
    internal: stageMeta.internal,
    caterrrSource: stageMeta.caterrrSource || stageMeta.internal,
    glbSha256: manifest.sourceSha256,
    glbBytes: manifest.sourceBytes,
    arrays,
    extra,
    manifest,
  };
  const stageJsonPath = path.join(stageDir, 'stage.json');
  fs.writeFileSync(stageJsonPath, JSON.stringify(record));
  // Repack only display buffers after collision and chart construction. Use the
  // recorded bounds and counts of the final welded buffers, not the input.
  optimizeStageLossless(stageDir);
  return JSON.parse(fs.readFileSync(stageJsonPath, 'utf8'));
}

function fetchPinnedGlb(catalog, stage, cacheDir) {
  fs.mkdirSync(cacheDir, {recursive: true});
  const local = path.join(cacheDir, `${stage.id}-${stage.glbSha256.slice(0, 16)}.glb`);
  const verify = () => {
    if (!fs.existsSync(local)) return false;
    const buf = fs.readFileSync(local);
    return buf.length === stage.glbBytes && sha256(buf) === stage.glbSha256;
  };
  if (!verify()) {
    const url = caterrrGlbUrl(catalog, stage);
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        execFileSync('curl', ['-sS', '--fail', '-L', '--retry', '3', '-o', local, url], {stdio: ['ignore', 'ignore', 'pipe']});
        if (verify()) break;
      } catch (err) {
        if (attempt === 3) throw err;
      }
    }
    if (!verify()) throw Error(`Pinned caterrr GLB mismatch for ${stage.id}`);
  }
  return local;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let stageId = null, glbPath = null, outDir = null, keepNpc = false, extractTextures = false, overwrite = false, encodeKtx2 = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--glb') glbPath = args[++i];
    else if (a === '--out') outDir = args[++i];
    else if (a === '--keep-npc') keepNpc = true;
    else if (a === '--extract-textures') extractTextures = true;
    else if (a === '--encode-ktx2') encodeKtx2 = true;
    else if (a === '--overwrite') overwrite = true;
    else if (!stageId) stageId = a;
    else throw Error('Unknown argument: ' + a);
  }
  if (!stageId) {
    console.error('Usage: node patches/native-stages/tools/caterrr-glb-convert.mjs <stage-id> [--glb file.glb] [--out dir] [--keep-npc] [--extract-textures] [--encode-ktx2] [--overwrite]');
    process.exit(2);
  }
  const catalog = loadCaterrrCatalog();
  const baseStage = catalog.stages.find(s => s.id === stageId);
  if (!baseStage) throw Error('Unknown stage id in caterrr catalog: ' + stageId);
  if (outDir) assertOutputRoot(outDir, {productionRecord:encodeKtx2, extractTextures});
  const stage = resolveStageMetadata(baseStage);

  const t0 = Date.now();
  const workDir = process.env.INKWAVE_PREBUILT_WORK || path.join(os.tmpdir(), 'inkwave-caterrr');
  const cacheDir = path.join(workDir, 'glb');
  const resolvedGlb = glbPath ? path.resolve(glbPath) : fetchPinnedGlb(catalog, stage, cacheDir);
  const glbBytes = fs.readFileSync(resolvedGlb);

  const converted = convertCaterrrGLB(glbBytes, stage, {excludeNpc: !keepNpc});
  let m = converted.data.manifest;
  let ktx2Stats = null;
  if (encodeKtx2 && outDir) {
    ktx2Stats = await encodeKtx2ForStage(path.resolve(outDir), stage.id, m, converted.usedImages, {workDir});
  }
  if (outDir) {
    const result = writeMinimalPrebuilt(path.resolve(outDir), stage, converted, {
      extractTextures, overwrite, productionRecord:encodeKtx2,
    });
    m = result.record.manifest;
  }
  console.log(JSON.stringify({
    id: stage.id,
    caterrrSource: stage.caterrrSource,
    glbBytes: glbBytes.length,
    glbSha256: m.sourceSha256,
    geometry: m.geometry,
    bounds: m.bounds,
    spawnPads: m.spawnPads,
    activeObjects: m.objects.filter(o => o.active).length,
    materials: Object.keys(m.materials).length,
    usedImages: converted.usedImages.length,
    ktx2: ktx2Stats,
    skippedNpcNodes: m.skippedNpcNodes,
    demotedOversizedBg: m.demotedOversizedBg,
    gridCells: m.gridCells,
    elapsedMs: Date.now() - t0,
  }, null, 2));
}
