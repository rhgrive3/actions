#!/usr/bin/env node
/**
 * Experimental V9 Display Mesh Optimizer Prototype for INKWAVE Native Stages.
 *
 * Combines:
 *  1. Playable-arena cubemap visibility culling (vis_cull.cpp, DoubleSide-safe)
 *  2. Distant (>22m / >45m) non-collidable micro-clutter culling
 *  3. Connected-component-aware meshoptimizer simplification with hard-edge normal
 *     guards, small-prop / thin-sheet protection, and per-component bbox drift guards.
 *
 * Requires `meshoptimizer` (WASM) installed in the runtime environment.
 * Does NOT modify collision, BVH, or paint-face buffers.
 *
 * Use --reviewed-static for the additional stages in reviewed-static.json.
 * Airport static-only pass (meshoptimizer@1.3.0, no visibility culler):
 * From this directory, BASE is the hydrated native-prebuilt/airport at 5543770.
 * node optimize-display-mesh-v9.mjs --airport-static --stage-dir "$BASE" --out-dir "$WORK/v9"
 * node emit-prebuilt-eeltail-v9.mjs --base-dir "$BASE" --v9-dir "$WORK/v9" --out-dir "$WORK/airport"
 * INKWAVE_AIRPORT_BASE="$BASE" node --test ../../tests/airport-static.test.mjs
 */

import fs from 'fs';
import { createHash } from 'node:crypto';
import os from 'os';
import { computeNormalCones } from './optimize-lossless-prebuilt.mjs';
import path from 'path';
import { execFileSync } from 'child_process';
import { pathToFileURL } from 'url';
const { MeshoptSimplifier } = await import(process.env.MESHOPTIMIZER_PATH ? pathToFileURL(process.env.MESHOPTIMIZER_PATH).href : 'meshoptimizer');

function parseArgs(argv) {
  const args = { res: 256 };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--stage-dir') args.stageDir = argv[++i];
    else if (k === '--out-dir') args.outDir = argv[++i];
    else if (k === '--vis-cull-bin') args.visCullBin = argv[++i];
    else if (k === '--airport-static') args.airportStatic = true;
    else if (k === '--reviewed-static') args.reviewedStatic = true;
    else if (k === '--background-only') args.backgroundOnly = true;
    else if (k === '--res') args.res = Number(argv[++i]) || 256;
  }
  if (!args.stageDir || !args.outDir || (args.backgroundOnly && !args.visCullBin) ||
      [args.visCullBin, args.airportStatic, args.reviewedStatic].filter(Boolean).length !== 1) {
    console.error('Usage: node optimize-display-mesh-v9.mjs --stage-dir <dir> --out-dir <dir> (--vis-cull-bin <path> [--res 256] [--background-only] | --airport-static | --reviewed-static)');
    process.exit(2);
  }
  return args;
}

function loadConcatBin(dir, arrInfo) {
  const bufs = arrInfo.chunks.map(c => fs.readFileSync(path.join(dir, c.file)));
  const total = Buffer.concat(bufs);
  if (arrInfo.type === 'Float32Array') return new Float32Array(total.buffer, total.byteOffset, arrInfo.length);
  if (arrInfo.type === 'Uint32Array') return new Uint32Array(total.buffer, total.byteOffset, arrInfo.length);
  throw new Error('Unsupported array type: ' + arrInfo.type);
}

function distToBoundsXZ(x, z, b) {
  const dx = x < b.minX ? b.minX - x : (x > b.maxX ? x - b.maxX : 0);
  const dz = z < b.minZ ? b.minZ - z : (z > b.maxZ ? z - b.maxZ : 0);
  return Math.hypot(dx, dz);
}

function generateGameplayProbes(stageDir, stage) {
  const b = stage.manifest.bounds;
  const collTris = loadConcatBin(stageDir, stage.arrays.triangles);
  const collNorms = loadConcatBin(stageDir, stage.arrays.normals);
  const numColl = collNorms.length / 3;

  const cell = 10.0;
  const cells = new Map();
  let globalMaxY = -Infinity;

  for (let i = 0; i < numColl; i++) {
    if (collNorms[i * 3 + 1] < 0.65) continue;
    const base = i * 9;
    const cx = (collTris[base] + collTris[base + 3] + collTris[base + 6]) / 3;
    const cy = (collTris[base + 1] + collTris[base + 4] + collTris[base + 7]) / 3;
    const cz = (collTris[base + 2] + collTris[base + 5] + collTris[base + 8]) / 3;
    if (cx < b.minX || cx > b.maxX || cz < b.minZ || cz > b.maxZ) continue;
    if (cy < -20 || cy > 50) continue;
    const gx = Math.floor(cx / cell);
    const gz = Math.floor(cz / cell);
    const key = `${gx},${gz}`;
    let entry = cells.get(key);
    if (!entry) {
      entry = { x: (gx + 0.5) * cell, z: (gz + 0.5) * cell, minY: cy, maxY: cy };
      cells.set(key, entry);
    } else {
      if (cy < entry.minY) entry.minY = cy;
      if (cy > entry.maxY) entry.maxY = cy;
    }
    if (cy > globalMaxY) globalMaxY = cy;
  }

  const probes = [];
  let idx = 0;
  for (const e of cells.values()) {
    probes.push([e.x, e.minY + 1.8, e.z]);
    if (e.maxY - e.minY > 2.8) probes.push([e.x, e.maxY + 1.8, e.z]);
    if (idx % 2 === 0) probes.push([e.x, e.maxY + 5.5, e.z]);
    idx++;
  }
    const pos = Array.isArray(sp) ? sp : sp.pos;

  for (const sp of stage.manifest.spawnPads || []) {
    if (Array.isArray(pos) && pos.length === 3) {
      probes.push([sp.pos[0], sp.pos[1] + 2.0, sp.pos[2]]);
      probes.push([sp.pos[0], sp.pos[1] + 10.0, sp.pos[2]]);
    }
  }

  const midX = (b.minX + b.maxX) / 2, midZ = (b.minZ + b.maxZ) / 2;
  const spanX = b.maxX - b.minX, spanZ = b.maxZ - b.minZ;
  for (const fx of [-0.35, 0, 0.35]) {
    for (const fz of [-0.35, 0, 0.35]) {
      probes.push([midX + fx * spanX, globalMaxY + 14, midZ + fz * spanZ]);
    }
  }
  return probes;
}

function runVisCull(visCullBin, verts, globalIndices, objects, probes, res) {
  const numVerts = verts.length / 8;
  const numTris = globalIndices.length / 3;
  const pos = new Float32Array(numVerts * 3);
  for (let i = 0; i < numVerts; i++) {
    pos[i * 3] = verts[i * 8];
    pos[i * 3 + 1] = verts[i * 8 + 1];
    pos[i * 3 + 2] = verts[i * 8 + 2];
  }

  const isOcc = new Uint8Array(numTris);
  const objRanges = [];
  for (const obj of objects) {
    if (obj.ic <= 0) continue;
    const triStart = obj.io / 3;
    const triCount = obj.ic / 3;
    // Rule-layer objects (Pnt/Tcl/Var/etc.) are excluded from occluders so mode switches never expose culled faces.
    const solidOccluder = !obj.alpha && !obj.grate && !obj.glass && obj.active !== false && !obj.ruleLayer;
    if (solidOccluder) isOcc.fill(1, triStart, triStart + triCount);
    const b0 = obj.bounds[0], b1 = obj.bounds[1];
    objRanges.push({
      triStart, triCount,
      minX: b0[0], minY: b0[1], minZ: b0[2],
      maxX: b1[0], maxY: b1[1], maxZ: b1[2],
    });
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkwave-viscull-'));
  const inBin = path.join(tmpDir, 'in.bin');
  const outBin = path.join(tmpDir, 'out.bin');

  try {
    const header = Buffer.alloc(16);
    header.writeUInt32LE(numVerts, 0);
    header.writeUInt32LE(numTris, 4);
    header.writeUInt32LE(objRanges.length, 8);
    header.writeUInt32LE(probes.length, 12);

    const objBuf = Buffer.alloc(objRanges.length * 32);
    for (let i = 0; i < objRanges.length; i++) {
      const o = objRanges[i];
      const off = i * 32;
      objBuf.writeUInt32LE(o.triStart, off);
      objBuf.writeUInt32LE(o.triCount, off + 4);
      objBuf.writeFloatLE(o.minX, off + 8);
      objBuf.writeFloatLE(o.minY, off + 12);
      objBuf.writeFloatLE(o.minZ, off + 16);
      objBuf.writeFloatLE(o.maxX, off + 20);
      objBuf.writeFloatLE(o.maxY, off + 24);
      objBuf.writeFloatLE(o.maxZ, off + 28);
    }

    const probeBuf = Buffer.alloc(probes.length * 12);
    for (let i = 0; i < probes.length; i++) {
      probeBuf.writeFloatLE(probes[i][0], i * 12);
      probeBuf.writeFloatLE(probes[i][1], i * 12 + 4);
      probeBuf.writeFloatLE(probes[i][2], i * 12 + 8);
    }

    const fd = fs.openSync(inBin, 'w');
    fs.writeSync(fd, header);
    fs.writeSync(fd, Buffer.from(pos.buffer, pos.byteOffset, pos.byteLength));
    fs.writeSync(fd, Buffer.from(globalIndices.buffer, globalIndices.byteOffset, globalIndices.byteLength));
    fs.writeSync(fd, isOcc);
    fs.writeSync(fd, objBuf);
    fs.writeSync(fd, probeBuf);
    fs.closeSync(fd);

    const out = execFileSync(visCullBin, [inBin, outBin, String(res)], { encoding: 'utf8' });
    console.log(out.trim());
    return new Uint8Array(fs.readFileSync(outBin));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function splitComponents(verts, triGlobalIndices) {
  const numTris = triGlobalIndices.length / 3;
  if (numTris === 0) return [];
  const parent = new Int32Array(numTris);
  for (let i = 0; i < numTris; i++) parent[i] = i;
  const find = (x) => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const posMap = new Map();
  for (let t = 0; t < numTris; t++) {
    for (let k = 0; k < 3; k++) {
      const vi = triGlobalIndices[t * 3 + k];
      const key = `${Math.round(verts[vi * 8] * 1000)},${Math.round(verts[vi * 8 + 1] * 1000)},${Math.round(verts[vi * 8 + 2] * 1000)}`;
      const prev = posMap.get(key);
      if (prev === undefined) posMap.set(key, t);
      else union(prev, t);
    }
  }
  const groups = new Map();
  for (let t = 0; t < numTris; t++) {
    const r = find(t);
    let g = groups.get(r);
    if (!g) { g = []; groups.set(r, g); }
    g.push(t);
  }
  return [...groups.values()];
}

function simplifyComponent(verts, compGlobalIdx, { targetRatio, maxError, normalWeight, lockBorder, maxDrift, strict = false }) {
  const numTris = compGlobalIdx.length / 3;
  if (numTris <= 4) return compGlobalIdx;

  const localMap = new Map();
  const globalOf = [];
  const localIdx = new Uint32Array(compGlobalIdx.length);
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < compGlobalIdx.length; i++) {
    const gi = compGlobalIdx[i];
    let li = localMap.get(gi);
    if (li === undefined) {
      li = globalOf.length;
      localMap.set(gi, li);
      globalOf.push(gi);
      const x = verts[gi * 8], y = verts[gi * 8 + 1], z = verts[gi * 8 + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    localIdx[i] = li;
  }

  const vCount = globalOf.length;
  const pos = new Float32Array(vCount * 3);
  const attrs = new Float32Array(vCount * 5);
  for (let i = 0; i < vCount; i++) {
    const gi = globalOf[i];
    pos[i * 3] = verts[gi * 8];
    pos[i * 3 + 1] = verts[gi * 8 + 1];
    pos[i * 3 + 2] = verts[gi * 8 + 2];
    attrs[i * 5] = verts[gi * 8 + 3];
    attrs[i * 5 + 1] = verts[gi * 8 + 4];
    attrs[i * 5 + 2] = verts[gi * 8 + 5];
    attrs[i * 5 + 3] = verts[gi * 8 + 6];
    attrs[i * 5 + 4] = verts[gi * 8 + 7];
  }

  const targetIndices = Math.max(6, Math.floor((compGlobalIdx.length * targetRatio) / 3) * 3);
  const flags = strict ? ['ErrorAbsolute'] : ['Permissive', 'ErrorAbsolute'];
  if (lockBorder) flags.push('LockBorder');

  const uvWeight = strict ? 0.2 : 0.02;
  const [resIdx] = MeshoptSimplifier.simplifyWithAttributes(
    localIdx, pos, 3, attrs, 5,
    [normalWeight, normalWeight, normalWeight, uvWeight, uvWeight],
    null, targetIndices, maxError, flags
  );

  if (resIdx.length === 0 || resIdx.length >= compGlobalIdx.length) return compGlobalIdx;

  let nMinX = Infinity, nMinY = Infinity, nMinZ = Infinity;
  let nMaxX = -Infinity, nMaxY = -Infinity, nMaxZ = -Infinity;
  for (let i = 0; i < resIdx.length; i++) {
    const li = resIdx[i];
    const x = pos[li * 3], y = pos[li * 3 + 1], z = pos[li * 3 + 2];
    if (x < nMinX) nMinX = x; if (x > nMaxX) nMaxX = x;
    if (y < nMinY) nMinY = y; if (y > nMaxY) nMaxY = y;
    if (z < nMinZ) nMinZ = z; if (z > nMaxZ) nMaxZ = z;
  }
  const drift = Math.max(
    Math.abs(nMinX - minX), Math.abs(nMaxX - maxX),
    Math.abs(nMinY - minY), Math.abs(nMaxY - maxY),
    Math.abs(nMinZ - minZ), Math.abs(nMaxZ - maxZ)
  );
  if (drift > maxDrift) return compGlobalIdx;

  const out = new Uint32Array(resIdx.length);
  for (let i = 0; i < resIdx.length; i++) out[i] = globalOf[resIdx[i]];
  return out;
}

await MeshoptSimplifier.ready;
const args = parseArgs(process.argv);
const stageBytes = fs.readFileSync(path.join(args.stageDir, 'stage.json'));
const stage = JSON.parse(stageBytes);
// Airport's prebuilt flags every active object as alpha. These four static sandbag
// assemblies have opaque prebuilt materials, no rule layers or depth fixes.
// Pin this reviewed input so a later export or a repeated pass fails closed.
const airport = {
  sha256: '198ced7192d608850b04a7b68d9e033f012dff38b3bebe0c6767bd46017f08e4',
  duplicates: [],
  simplify: [
    'Fld_Propeller00_HihgeB_low3_1__SideFloorParts00',
    'Fld_Propeller00_Prop_ConstructionSandbag_0_10__SandbagRubberMat',
    'Fld_Propeller00_Prop_Ruins03FireproofMortar_0_10__FireproofMortar',
    'Fld_Propeller00_sandBag01_low10_1__Props03',
  ],
};
const plans = args.reviewedStatic
  ? JSON.parse(fs.readFileSync(new URL('./reviewed-static.json', import.meta.url), 'utf8')) : {};
const plan = args.airportStatic ? airport : plans[stage.id];
const simplify = new Set(plan?.simplify);
if (args.reviewedStatic && !plan) throw Error('No reviewed static parts for ' + stage.id);
if (plan) {
  const sha = data => createHash('sha256').update(data).digest('hex');
  if (sha(stageBytes) !== plan.sha256)
    throw Error('Expected the reviewed ' + (args.airportStatic ? 'Airport' : stage.id) + ' prebuilt');
  for (const array of Object.values(stage.arrays)) for (const chunk of array.chunks) {
    if (sha(fs.readFileSync(path.join(args.stageDir, chunk.file))) !== chunk.sha256)
      throw Error(stage.id + ' payload mismatch: ' + chunk.file);
  }
}
const verts = loadConcatBin(args.stageDir, stage.arrays.vertices);
const rawIndices = loadConcatBin(args.stageDir, stage.arrays.indices);
const objects = stage.manifest.objects;
const bounds = stage.manifest.bounds;

// Compare oriented faces, including authored normals, UVs and the derived
// shading cone. A second export can have different vertex and face ordering.
function backgroundRemainder(keep, drop) {
  function mesh(o) {
    const vb = verts.subarray(o.vo * 8, (o.vo + o.vc) * 8);
    const ib = rawIndices.subarray(o.io, o.io + o.ic);
    const cones = computeNormalCones(vb, ib);
    const bytes = Buffer.from(vb.buffer, vb.byteOffset, vb.byteLength);
    const keys = Array.from(cones, (cone, i) => bytes.toString('hex', i * 32, i * 32 + 32) + ':' + cone);
    const faces = [];
    for (let i = 0; i < ib.length; i += 3) {
      const a = keys[ib[i]], b = keys[ib[i + 1]], c = keys[ib[i + 2]];
      faces.push([a + ',' + b + ',' + c, b + ',' + c + ',' + a, c + ',' + a + ',' + b].sort()[0]);
    }
    return { vb, ib, cones, faces };
  }
  const known = new Set(mesh(keep).faces);
  const { vb, ib, cones, faces } = mesh(drop);
  const rest = ib.filter((_, i) => !known.has(faces[Math.floor(i / 3)]));
  const next = computeNormalCones(vb, rest);
  if (rest.length === ib.length || rest.some(v => next[v] !== cones[v]))
    throw Error('Background overlap or shading changed: ' + drop.name);
  return rest.map(i => i + drop.vo);
}

const replacementIndices = new Map();
if (plan) {
  const { getNativeZFightingProfile } = await import('../../runtime/native-zfighting-profiles.mjs');
  const profile = JSON.stringify(getNativeZFightingProfile(stage.id) || {});
  const material = o => stage.manifest.materials[o.material];
  function reviewed(name) {
    const matches = objects.filter(o => o.name === name);
    const o = matches[0];
    if (matches.length !== 1 || !o.active || !o.ic || o.dynamic || o.movable || o.animated ||
        o.ruleLayer || o.grate || o.glass || o.inkUnderlayMask || /_Water$/.test(o.material) ||
        material(o).hasAlpha || material(o).maps?.opacity || profile.includes(JSON.stringify(name)))
      throw Error('Unsafe static part: ' + name);
    return o;
  }
  for (const name of simplify) reviewed(name);
  const paired = new Set();
  for (const [keep, drop] of plan.duplicates) {
    const a = reviewed(keep), b = reviewed(drop);
    if (a === b || [a, b].some(o => paired.has(o.name) || simplify.has(o.name) ||
        !o.background || o.collidable || o.paintable) ||
        JSON.stringify(material(a)) !== JSON.stringify(material(b)))
      throw Error('Mismatched background duplicate: ' + drop);
    paired.add(keep);
    paired.add(drop);
    if (JSON.stringify(a.bounds) !== JSON.stringify(b.bounds))
      throw Error('Background objects must cover the same bounds: ' + drop);
    // Keep the few unique faces in the first draw, without welding their
    // vertices into its normal cones. The object table retains both slots.
    const rest = backgroundRemainder(a, b);
    const merged = new Uint32Array(a.ic + rest.length);
    merged.set(rawIndices.subarray(a.io, a.io + a.ic).map(i => i + a.vo));
    merged.set(rest, a.ic);
    replacementIndices.set(keep, merged);
    replacementIndices.set(drop, new Uint32Array(0));
  }
}

const globalIndices = new Uint32Array(rawIndices.length);
for (const obj of objects) {
  for (let i = obj.io; i < obj.io + obj.ic; i++) {
    globalIndices[i] = obj.vo + rawIndices[i];
  }
}

const maxPx = plan ? null : runVisCull(args.visCullBin, verts, globalIndices, objects,
  generateGameplayProbes(args.stageDir, stage), args.res);

const newObjects = [];
const outIndicesChunks = [];
let totalOutIndices = 0;

for (const obj of objects) {
  const triStart = obj.io / 3;
  const triCount = obj.ic / 3;
  if (replacementIndices.has(obj.name)) {
    const rest = replacementIndices.get(obj.name);
    newObjects.push({ ...obj, io: totalOutIndices, ic: rest.length, vo: 0 });
    outIndicesChunks.push(rest);
    totalOutIndices += rest.length;
    continue;
  }
  if (triCount === 0) {
    newObjects.push({ ...obj, io: totalOutIndices, ic: 0, vo: 0, vc: 0 });
    continue;
  }

  const objGlobalIdx = globalIndices.subarray(obj.io, obj.io + obj.ic);
  // Foreground stays in the visibility probes but its triangles are preserved.
  const protectedObject = args.backgroundOnly && (!obj.background || obj.collidable || obj.paintable);
  if (protectedObject || (plan && !simplify.has(obj.name))) {
    newObjects.push({ ...obj, io: totalOutIndices, vo: 0 });
    outIndicesChunks.push(objGlobalIdx);
    totalOutIndices += obj.ic;
    continue;
  }
  // Crossing native-render's 512/2048 triangle culling thresholds can
  // make a smaller mesh submit more faces. Keep its batching class too.
  const floor = args.reviewedStatic ? [4096, 2048, 512].find(n => n <= triCount) || 0 : 0;
  const targetRatio = Math.max(0.55, floor * 1.02 / triCount);
  const comps = splitComponents(verts, objGlobalIdx);
  const objOut = [];

  for (const comp of comps) {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let compMaxPx = 0;
    for (const localT of comp) {
      const px = maxPx?.[triStart + localT] ?? 0;
      if (px > compMaxPx) compMaxPx = px;
      for (let k = 0; k < 3; k++) {
        const vi = objGlobalIdx[localT * 3 + k];
        const x = verts[vi * 8], y = verts[vi * 8 + 1], z = verts[vi * 8 + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
    }
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const minDim = Math.min(maxX - minX, maxY - minY, maxZ - minZ);
    const maxDim = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
    const dist = distToBoundsXZ(cx, cz, bounds);

    let zone = 'in';
    if (dist > 45) zone = 'far';
    else if (dist > 22) zone = 'mid';
    else if (dist > 2) zone = 'near';

    if (!plan && !obj.collidable && !obj.paintable) {
      if ((zone === 'far' && (maxDim < 1.5 || compMaxPx <= 1)) ||
          (zone === 'mid' && (maxDim < 0.7 || compMaxPx <= 1))) {
        continue;
      }
    }

    let keptLocalTris;
    if (plan) {
      keptLocalTris = comp;
    } else if (zone === 'in' && comp.length <= 14) {
      if (compMaxPx === 0) continue;
      keptLocalTris = comp;
    } else {
      const minPxReq = (zone === 'far' && !obj.collidable && !obj.paintable) ? 2 : 1;
      keptLocalTris = [];
      for (const localT of comp) {
        if (maxPx[triStart + localT] >= minPxReq) keptLocalTris.push(localT);
      }
      if (keptLocalTris.length === 0) continue;
    }

    const compIndices = new Uint32Array(keptLocalTris.length * 3);
    for (let i = 0; i < keptLocalTris.length; i++) {
      const lt = keptLocalTris[i];
      compIndices[i * 3] = objGlobalIdx[lt * 3];
      compIndices[i * 3 + 1] = objGlobalIdx[lt * 3 + 1];
      compIndices[i * 3 + 2] = objGlobalIdx[lt * 3 + 2];
    }

    let result = compIndices;
    const isSpecial = (obj.alpha || obj.grate || obj.glass);

    if (plan) {
      if (keptLocalTris.length > 14 && minDim >= 0.03) {
        result = simplifyComponent(verts, compIndices, {
          targetRatio, maxError: 0.015, normalWeight: plan.normalWeight ?? 0.045, lockBorder: true, maxDrift: 0.015, strict: true
        });
      }
    } else if (zone === 'in') {
      if (keptLocalTris.length > 14 && minDim >= 0.03 && !isSpecial) {
        result = simplifyComponent(verts, compIndices, obj.paintable
          ? { targetRatio: 0.55, maxError: 0.020, normalWeight: 0.06, lockBorder: false, maxDrift: 0.025 }
          : { targetRatio: 0.50, maxError: 0.030, normalWeight: 0.08, lockBorder: false, maxDrift: 0.04 });
      }
    } else if (zone === 'near') {
      if (keptLocalTris.length > 10 && minDim >= 0.03 && !isSpecial) {
        result = simplifyComponent(verts, compIndices, {
          targetRatio: 0.45, maxError: 0.055, normalWeight: 0.13, lockBorder: false, maxDrift: 0.08
        });
      }
    } else if (zone === 'mid') {
      if (keptLocalTris.length > 6 && !obj.glass) {
        result = simplifyComponent(verts, compIndices, {
          targetRatio: 0.35, maxError: 0.16, normalWeight: 0.25, lockBorder: false, maxDrift: 0.30
        });
      }
    } else if (keptLocalTris.length > 4) {
      result = simplifyComponent(verts, compIndices, {
        targetRatio: 0.22, maxError: 0.40, normalWeight: 0.50, lockBorder: false, maxDrift: 0.65
      });
    }

    objOut.push(result);
  }

  let objIc = 0;
  for (const c of objOut) objIc += c.length;
  if (args.reviewedStatic && (objIc >= obj.ic || objIc < floor * 3))
    throw Error('No reduction within culling and batching limits: ' + obj.name);
  if (objIc === 0 && obj.collidable && objGlobalIdx.length > 0) {
    objOut.push(objGlobalIdx);
    objIc = objGlobalIdx.length;
  }
  const merged = new Uint32Array(objIc);
  let off = 0;
  for (const c of objOut) { merged.set(c, off); off += c.length; }
  outIndicesChunks.push(merged);
  newObjects.push({ ...obj, io: totalOutIndices, ic: objIc, vo: 0 });
  totalOutIndices += objIc;
}

const finalGlobalIdx = new Uint32Array(totalOutIndices);
let off = 0;
for (const c of outIndicesChunks) { finalGlobalIdx.set(c, off); off += c.length; }

const vRemap = new Int32Array(verts.length / 8).fill(-1);
let newVCount = 0;
for (let i = 0; i < finalGlobalIdx.length; i++) {
  const oldV = finalGlobalIdx[i];
  if (vRemap[oldV] === -1) vRemap[oldV] = newVCount++;
  finalGlobalIdx[i] = vRemap[oldV];
}
const newVerts = new Float32Array(newVCount * 8);
for (let oldV = 0; oldV < vRemap.length; oldV++) {
  const nv = vRemap[oldV];
  if (nv === -1) continue;
  newVerts.set(verts.subarray(oldV * 8, oldV * 8 + 8), nv * 8);
}

fs.mkdirSync(args.outDir, { recursive: true });
fs.writeFileSync(path.join(args.outDir, 'vertices_v9.bin'), Buffer.from(newVerts.buffer));
fs.writeFileSync(path.join(args.outDir, 'indices_v9.bin'), Buffer.from(finalGlobalIdx.buffer));
fs.writeFileSync(path.join(args.outDir, 'objects_v9.json'), JSON.stringify(newObjects));

console.log(`Done: ${globalIndices.length / 3} -> ${totalOutIndices / 3} tris (${((totalOutIndices / 3 - globalIndices.length / 3) / (globalIndices.length / 3) * 100).toFixed(1)}%), ${verts.length / 8} -> ${newVCount} verts`);
