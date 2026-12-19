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

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CATERRR_CATALOG_PATH = path.join(HERE, 'caterrr-source-catalog.json');
const F = Math.fround;
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

// Reuse classify() and paintCharts() verbatim from source-convert.mjs without
// editing runtime/source-convert.mjs (which would invalidate existing KiTrix
// prebuiltConverterIdentity hashes).
const CONVERT_SOURCE = fs.readFileSync(path.join(HERE, '../runtime/source-convert.mjs'), 'utf8');
const {classify: runtimeClassify, paintCharts: runtimePaintCharts} = (() => {
  const classifySlice = CONVERT_SOURCE.slice(
    CONVERT_SOURCE.indexOf('const any='),
    CONVERT_SOURCE.indexOf('export function parseSourceOBJ')
  );
  const paintSlice = CONVERT_SOURCE.slice(
    CONVERT_SOURCE.indexOf('const roundEven='),
    CONVERT_SOURCE.indexOf('export function parseSourceMaterials')
  );
  return new Function(`const F=Math.fround;\n${classifySlice}\n${paintSlice}\nreturn {classify, paintCharts};`)();
})();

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
          const cls = runtimeClassify(objName, semanticName, stageMeta.sourceSemantics, compiledSemantics);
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
      if (cls.collidable && span > maxPaintableSpan) {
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
  const bvh = buildSourceBVH(col.triangles, {compactCenters: compactBVHCenters});
  const charts = runtimePaintCharts(col, false);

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

export function writeMinimalPrebuilt(outDir, stageMeta, converted, {extractTextures = false, overwrite = false} = {}) {
  const {data, usedImages} = converted;
  const manifest = {...data.manifest};
  if (stageMeta.id !== manifest.id || (stageMeta.glbSha256 != null && stageMeta.glbSha256 !== manifest.sourceSha256) ||
      (stageMeta.glbBytes != null && stageMeta.glbBytes !== manifest.sourceBytes)) throw Error('Inconsistent GLB source metadata');
  const packed = packFaces(manifest.faces);
  manifest.faces = null;
  manifest.prebuiltFaces = manifest.geometry.paintFaces;

  const payload = {...data, ...packed};
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(stageMeta.id)) throw Error('Invalid stage id');
  const stageDir = path.join(outDir, stageMeta.id);
  fs.mkdirSync(outDir, {recursive: true});
  // Never delete an existing stage directory when preparing a trial conversion unless explicitly requested.
  if (overwrite) {
    fs.rmSync(stageDir, {recursive: true, force: true});
    fs.mkdirSync(stageDir, {recursive: true});
  } else {
    fs.mkdirSync(stageDir);
  }

  const arrays = {}, extra = {};
  for (const [key, value] of Object.entries(payload)) {
    if (key === 'manifest') continue;
    if (ArrayBuffer.isView(value)) arrays[key] = writeChunks(stageDir, key, value);
    else extra[key] = value;
  }

  if (extractTextures && usedImages.length) {
    for (const img of usedImages) {
      const target = path.join(stageDir, img.file);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, img.bytes);
    }
  }

  const record = {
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
  return {stageDir, stageJsonPath, record: JSON.parse(fs.readFileSync(stageJsonPath, 'utf8'))};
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
  let stageId = null, glbPath = null, outDir = null, keepNpc = false, extractTextures = false, overwrite = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--glb') glbPath = args[++i];
    else if (a === '--out') outDir = args[++i];
    else if (a === '--keep-npc') keepNpc = true;
    else if (a === '--extract-textures') extractTextures = true;
    else if (a === '--overwrite') overwrite = true;
    else if (!stageId) stageId = a;
    else throw Error('Unknown argument: ' + a);
  }
  if (!stageId) {
    console.error('Usage: node patches/native-stages/tools/caterrr-glb-convert.mjs <stage-id> [--glb file.glb] [--out dir] [--keep-npc] [--extract-textures]');
    process.exit(2);
  }
  const catalog = loadCaterrrCatalog();
  const baseStage = catalog.stages.find(s => s.id === stageId);
  if (!baseStage) throw Error('Unknown stage id in caterrr catalog: ' + stageId);
  const defPath = path.join(HERE, '../definitions', `${stageId}.json`);
  const def = fs.existsSync(defPath) ? JSON.parse(fs.readFileSync(defPath, 'utf8')) : null;
  const stage = def?.sourceSemantics ? {...baseStage, sourceSemantics: def.sourceSemantics} : baseStage;

  const t0 = Date.now();
  const cacheDir = path.join(process.env.INKWAVE_PREBUILT_WORK || path.join(os.tmpdir(), 'inkwave-caterrr'), 'glb');
  const resolvedGlb = glbPath ? path.resolve(glbPath) : fetchPinnedGlb(catalog, stage, cacheDir);
  const glbBytes = fs.readFileSync(resolvedGlb);

  const converted = convertCaterrrGLB(glbBytes, stage, {excludeNpc: !keepNpc});
  const m = converted.data.manifest;
  console.log(JSON.stringify({
    id: stage.id,
    caterrrSource: stage.caterrrSource,
    glbBytes: glbBytes.length,
    glbSha256: m.sourceSha256,
    geometry: m.geometry,
    activeObjects: m.objects.filter(o => o.active).length,
    materials: Object.keys(m.materials).length,
    usedImages: converted.usedImages.length,
    skippedNpcNodes: m.skippedNpcNodes,
    demotedOversizedBg: m.demotedOversizedBg,
    gridCells: m.gridCells,
    elapsedMs: Date.now() - t0,
  }, null, 2));

  if (outDir) {
    const res = writeMinimalPrebuilt(path.resolve(outDir), stage, converted, {extractTextures, overwrite});
    console.log('Wrote minimal prebuilt to:', res.stageDir);
  }
}
