// Runtime helpers for CPU #2 (packed Float64Array SoA splat filter) and
// CPU #5 (static turf-only CSR spatial index for regionStats).
// Zero external imports so this module loads cleanly in both Node VM realms
// and browser bundles.

const PROFILER_ORIG = Symbol.for('inkwave.profilerWrappedOriginal');

function getStaticLimit(level) {
  const sbc = level.staticBlockCount;
  const len = level.blocks.length;
  const hasStaticBlockCount = typeof sbc === 'number' && (sbc | 0) === sbc && sbc >= 0;
  return {
    hasStaticBlockCount,
    staticLimit: hasStaticBlockCount ? (sbc < len ? sbc : len) : len,
  };
}

const AABB_F32_PAD = 1e-4;

function aabbMinF32(v) {
  const f = Math.fround(v);
  const p = Math.fround(f - AABB_F32_PAD);
  return p <= v ? p : Math.fround(f - Math.abs(f) * 1e-6);
}

function aabbMaxF32(v) {
  const f = Math.fround(v);
  const p = Math.fround(f + AABB_F32_PAD);
  return p >= v ? p : Math.fround(f + Math.abs(f) * 1e-6);
}

function isDynamicBlock(b) {
  return !b || b.tag === 'ranked-tower' || b.tag === 'ranked-tower-pole' || b.tag === 'ranked-tower-grate' ||
    !!b.dynamic || !b.aabbMin || !b.aabbMax || !b.faces;
}

export function buildSplatIndex(paint) {
  const level = paint?.level;
  if (!level || !level.hash || !Array.isArray(level.blocks) || !Array.isArray(level.faces)) return null;
  const blocks = level.blocks;
  const faces = level.faces;
  const { staticLimit } = getStaticLimit(level);

  const blockAabb = new Float32Array(staticLimit * 6);
  const blockFaceOff = new Int32Array(staticLimit);
  const blockFaceCnt = new Uint8Array(staticLimit);

  let totalFaces = 0;
  for (let bid = 0; bid < staticLimit; bid++) {
    const b = blocks[bid];
    if (isDynamicBlock(b)) {
      blockFaceCnt[bid] = 0xFF;
      continue;
    }
    const bFaces = b.faces;
    let cnt = 0;
    let valid = true;
    for (let fi = 0; fi < 6; fi++) {
      const fid = bFaces[fi];
      if (fid < 0) continue;
      const f = faces[fid];
      if (!f || !f.atlas) continue;
      if (!f.origin || !f.n || !f.u || !f.v) {
        valid = false;
        break;
      }
      cnt++;
    }
    if (!valid) {
      blockFaceCnt[bid] = 0xFF;
      continue;
    }
    const aOff = bid * 6;
    blockAabb[aOff] = aabbMinF32(b.aabbMin.x);
    blockAabb[aOff + 1] = aabbMinF32(b.aabbMin.y);
    blockAabb[aOff + 2] = aabbMinF32(b.aabbMin.z);
    blockAabb[aOff + 3] = aabbMaxF32(b.aabbMax.x);
    blockAabb[aOff + 4] = aabbMaxF32(b.aabbMax.y);
    blockAabb[aOff + 5] = aabbMaxF32(b.aabbMax.z);
    blockFaceOff[bid] = totalFaces;
    blockFaceCnt[bid] = cnt;
    totalFaces += cnt;
  }

  const faceId = new Int32Array(totalFaces);
  const faceGeom = new Float64Array(totalFaces * 14);
  const faceFlags = new Uint8Array(totalFaces);
  const faceRef = new Array(totalFaces);

  let p = 0;
  for (let bid = 0; bid < staticLimit; bid++) {
    const cnt = blockFaceCnt[bid];
    if (cnt === 0 || cnt === 0xFF) continue;
    const bFaces = blocks[bid].faces;
    for (let fi = 0; fi < 6; fi++) {
      const fid = bFaces[fi];
      if (fid < 0) continue;
      const f = faces[fid];
      if (!f || !f.atlas) continue;
      faceId[p] = fid;
      faceRef[p] = f;
      faceFlags[p] = f.wall ? 1 : 0;
      const o = p * 14;
      faceGeom[o] = f.origin.x;
      faceGeom[o + 1] = f.origin.y;
      faceGeom[o + 2] = f.origin.z;
      faceGeom[o + 3] = f.n.x;
      faceGeom[o + 4] = f.n.y;
      faceGeom[o + 5] = f.n.z;
      faceGeom[o + 6] = f.u.x;
      faceGeom[o + 7] = f.u.y;
      faceGeom[o + 8] = f.u.z;
      faceGeom[o + 9] = f.v.x;
      faceGeom[o + 10] = f.v.y;
      faceGeom[o + 11] = f.v.z;
      faceGeom[o + 12] = f.su;
      faceGeom[o + 13] = f.sv;
      p++;
    }
  }

  const idx = {
    level,
    blocksRef: blocks,
    facesRef: faces,
    hashRef: level.hash,
    layoutVer: paint._layoutVersion || 0,
    staticLimit,
    blocksLen: blocks.length,
    blockAabb,
    blockFaceOff,
    blockFaceCnt,
    faceId,
    faceGeom,
    faceFlags,
    faceRef,
  };
  paint._splatIdx = idx;
  return idx;
}

export function ensureSplatIndex(paint) {
  const level = paint?.level;
  if (!level || !level.hash || !Array.isArray(level.blocks) || !Array.isArray(level.faces)) return null;
  const { hasStaticBlockCount, staticLimit } = getStaticLimit(level);
  const layoutVer = paint._layoutVersion || 0;
  const idx = paint._splatIdx;
  if (
    idx &&
    idx.level === level &&
    idx.blocksRef === level.blocks &&
    idx.facesRef === level.faces &&
    idx.hashRef === level.hash &&
    idx.layoutVer === layoutVer &&
    idx.staticLimit === staticLimit &&
    (hasStaticBlockCount || idx.blocksLen === level.blocks.length)
  ) {
    return idx;
  }
  return buildSplatIndex(paint);
}

function hasCustomSpatialQuery(level) {
  if (
    Object.prototype.hasOwnProperty.call(level, 'queryBlocks') ||
    Object.prototype.hasOwnProperty.call(level, 'queryBlocksBand') ||
    Object.prototype.hasOwnProperty.call(level, '_hxi') ||
    Object.prototype.hasOwnProperty.call(level, '_hzi')
  ) {
    return true;
  }
  // If a subclass overrode any spatial query method (not merely profiler-wrapped), fall back.
  const proto = Object.getPrototypeOf(level);
  const baseProto = proto ? Object.getPrototypeOf(proto) : null;
  if (baseProto) {
    for (const key of ['queryBlocks', 'queryBlocksBand', '_hxi', '_hzi']) {
      const pFn = proto[key];
      const bFn = baseProto[key];
      if (
        typeof bFn === 'function' &&
        typeof pFn === 'function' &&
        (pFn[PROFILER_ORIG] || pFn) !== (bFn[PROFILER_ORIG] || bFn)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function ensureTurfIndex(paint) {
  const level = paint?.level;
  if (
    !level ||
    !Array.isArray(level.hash) ||
    !Array.isArray(level.blocks) ||
    !Array.isArray(level.faces) ||
    typeof level._hxi !== 'function' ||
    typeof level._hzi !== 'function' ||
    !(level.hw > 0) ||
    !(level.hd > 0) ||
    level.hash.length !== level.hw * level.hd ||
    hasCustomSpatialQuery(level)
  ) {
    return null;
  }

  const { hasStaticBlockCount, staticLimit } = getStaticLimit(level);
  const layoutVer = paint._layoutVersion || 0;
  const existing = paint._turfIdx;
  if (
    existing &&
    existing.level === level &&
    existing.blocksRef === level.blocks &&
    existing.facesRef === level.faces &&
    existing.hashRef === level.hash &&
    existing.layoutVer === layoutVer &&
    existing.staticLimit === staticLimit &&
    (hasStaticBlockCount || existing.blocksLen === level.blocks.length)
  ) {
    return existing;
  }

  const blocks = level.blocks;
  const faces = level.faces;
  const hash = level.hash;
  const isNative = !!level.native;

  const blockTurfOff = new Int32Array(staticLimit);
  const blockTurfCnt = new Uint8Array(staticLimit);
  const dynamicBlockIds = [];

  let turfCount = 0;
  for (let bid = 0; bid < staticLimit; bid++) {
    const b = blocks[bid];
    if (isDynamicBlock(b)) {
      dynamicBlockIds.push(bid);
      continue;
    }
    const bFaces = b.faces;
    let cnt = 0;
    let valid = true;
    for (let fi = 0; fi < 6; fi++) {
      const fid = bFaces[fi];
      if (fid < 0) continue;
      const f = faces[fid];
      if (!f || !f.turf || !f.atlas || (isNative && f.nativeEmpty)) continue;
      if (!f.origin || !f.u || !f.v) {
        valid = false;
        break;
      }
      cnt++;
    }
    if (!valid) {
      dynamicBlockIds.push(bid);
      continue;
    }
    blockTurfOff[bid] = turfCount;
    blockTurfCnt[bid] = cnt;
    turfCount += cnt;
  }

  const turfGeom = new Float64Array(turfCount * 11);
  const turfMeta = new Int32Array(turfCount * 3);
  let ti = 0;
  for (let bid = 0; bid < staticLimit; bid++) {
    const cnt = blockTurfCnt[bid];
    if (cnt === 0) continue;
    const bFaces = blocks[bid].faces;
    for (let fi = 0; fi < 6; fi++) {
      const fid = bFaces[fi];
      if (fid < 0) continue;
      const f = faces[fid];
      if (!f || !f.turf || !f.atlas || (isNative && f.nativeEmpty)) continue;
      const gOff = ti * 11;
      turfGeom[gOff] = f.origin.x;
      turfGeom[gOff + 1] = f.origin.y;
      turfGeom[gOff + 2] = f.origin.z;
      turfGeom[gOff + 3] = f.u.x;
      turfGeom[gOff + 4] = f.u.y;
      turfGeom[gOff + 5] = f.u.z;
      turfGeom[gOff + 6] = f.v.x;
      turfGeom[gOff + 7] = f.v.y;
      turfGeom[gOff + 8] = f.v.z;
      turfGeom[gOff + 9] = f.cu;
      turfGeom[gOff + 10] = f.cv;
      const mOff = ti * 3;
      turfMeta[mOff] = f.nu;
      turfMeta[mOff + 1] = f.nv;
      turfMeta[mOff + 2] = f.grid;
      ti++;
    }
  }

  const cellCount = hash.length;
  const cellOff = new Int32Array(cellCount + 1);
  let totalRefs = 0;
  for (let c = 0; c < cellCount; c++) {
    cellOff[c] = totalRefs;
    const cell = hash[c];
    for (let i = 0; i < cell.length; i++) {
      const bid = cell[i];
      if (bid < staticLimit) totalRefs += blockTurfCnt[bid];
    }
  }
  cellOff[cellCount] = totalRefs;

  const cellFaces = new Int32Array(totalRefs);
  let write = 0;
  for (let c = 0; c < cellCount; c++) {
    const cell = hash[c];
    for (let i = 0; i < cell.length; i++) {
      const bid = cell[i];
      if (bid >= staticLimit) continue;
      const cnt = blockTurfCnt[bid];
      if (cnt === 0) continue;
      const base = blockTurfOff[bid];
      for (let k = 0; k < cnt; k++) cellFaces[write++] = base + k;
    }
  }

  const dynamicMask = new Uint8Array(staticLimit);
  for (let i = 0; i < dynamicBlockIds.length; i++) dynamicMask[dynamicBlockIds[i]] = 1;
  const idx = {
    level,
    blocksRef: blocks,
    facesRef: faces,
    hashRef: hash,
    layoutVer,
    staticLimit,
    blocksLen: blocks.length,
    hw: level.hw,
    cellOff,
    cellFaces,
    turfGeom,
    turfMeta,
    stamp: new Uint32Array(turfCount),
    stampVal: 0,
    dynamicBlockIds,
    dynamicMask,
    dynStamp: new Uint32Array(Math.max(blocks.length, 16)),
    dynStampVal: 0,
  };
  paint._turfIdx = idx;
  return idx;
}

function accumulateDynamicBlock(b, faces, isNative, dead, ignore, grid, x, y, z, radius, r2, own, out) {
  if (!b || !b.faces) return;
  const bFaces = b.faces;
  for (let fi = 0; fi < 6; fi++) {
    const fid = bFaces[fi];
    if (fid < 0) continue;
    const f = faces[fid];
    if (!f || !f.turf || !f.atlas || (isNative && f.nativeEmpty)) continue;
    const oy = f.origin.y;
    if (Math.abs(oy - y) > 2.5) continue;
    const dx = x - f.origin.x, dy = y - oy, dz = z - f.origin.z;
    const lu = dx * f.u.x + dy * f.u.y + dz * f.u.z;
    const lv = dx * f.v.x + dy * f.v.y + dz * f.v.z;
    const cu = f.cu, cv = f.cv, nu = f.nu, nv = f.nv, fGrid = f.grid;
    const i0 = Math.max(0, Math.floor((lu - radius) / cu));
    const i1 = Math.min(nu - 1, Math.floor((lu + radius) / cu));
    if (i0 > i1) continue;
    const j0 = Math.max(0, Math.floor((lv - radius) / cv));
    const j1 = Math.min(nv - 1, Math.floor((lv + radius) / cv));
    if (j0 > j1) continue;
    for (let j = j0; j <= j1; j += 2) {
      const dv = (j + 0.5) * cv - lv, dv2 = dv * dv;
      if (dv2 > r2) continue;
      const row = fGrid + j * nu;
      for (let i = i0; i <= i1; i += 2) {
        const du = (i + 0.5) * cu - lu;
        if (du * du + dv2 > r2) continue;
        const k = row + i;
        if (dead[k] || (ignore && ignore[k])) continue;
        const g = grid[k];
        out.n++;
        if (g === own) out.own++; else if (g) out.enemy++; else out.empty++;
      }
    }
  }
}

export function regionStatsFast(paint, x, y, z, radius, team, out) {
  const idx = ensureTurfIndex(paint);
  if (!idx) return null;
  out.own = out.enemy = out.empty = out.n = 0;

  const level = idx.level;
  const x0 = level._hxi(x - radius), x1 = level._hxi(x + radius);
  const z0 = level._hzi(z - radius), z1 = level._hzi(z + radius);
  if (!(x0 <= x1 && z0 <= z1)) return out;

  let st = (idx.stampVal + 1) >>> 0;
  if (st === 0) { idx.stamp.fill(0); st = 1; }
  idx.stampVal = st;

  const own = team + 1;
  const r2 = radius * radius;
  const dead = paint.dead;
  const ignore = paint.turfIgnore;
  const grid = paint.grid;
  const hw = idx.hw;
  const cellOff = idx.cellOff;
  const cellFaces = idx.cellFaces;
  const geom = idx.turfGeom;
  const meta = idx.turfMeta;
  const stamp = idx.stamp;

  for (let cz = z0; cz <= z1; cz++) {
    const rowBase = cz * hw;
    for (let cx = x0; cx <= x1; cx++) {
      const cIdx = rowBase + cx;
      const end = cellOff[cIdx + 1];
      for (let p = cellOff[cIdx]; p < end; p++) {
        const ti = cellFaces[p];
        if (stamp[ti] === st) continue;
        stamp[ti] = st;
        const gOff = ti * 11;
        const oy = geom[gOff + 1];
        if (Math.abs(oy - y) > 2.5) continue;
        const dx = x - geom[gOff];
        const dy = y - oy;
        const dz = z - geom[gOff + 2];
        const lu = dx * geom[gOff + 3] + dy * geom[gOff + 4] + dz * geom[gOff + 5];
        const lv = dx * geom[gOff + 6] + dy * geom[gOff + 7] + dz * geom[gOff + 8];
        const cu = geom[gOff + 9];
        const cv = geom[gOff + 10];
        const mOff = ti * 3;
        const nu = meta[mOff];
        const nv = meta[mOff + 1];
        const i0 = Math.max(0, Math.floor((lu - radius) / cu));
        const i1 = Math.min(nu - 1, Math.floor((lu + radius) / cu));
        if (i0 > i1) continue;
        const j0 = Math.max(0, Math.floor((lv - radius) / cv));
        const j1 = Math.min(nv - 1, Math.floor((lv + radius) / cv));
        if (j0 > j1) continue;
        const fGrid = meta[mOff + 2];
        for (let j = j0; j <= j1; j += 2) {
          const dv = (j + 0.5) * cv - lv, dv2 = dv * dv;
          if (dv2 > r2) continue;
          const row = fGrid + j * nu;
          for (let i = i0; i <= i1; i += 2) {
            const du = (i + 0.5) * cu - lu;
            if (du * du + dv2 > r2) continue;
            const k = row + i;
            if (dead[k] || (ignore && ignore[k])) continue;
            const g = grid[k];
            out.n++;
            if (g === own) out.own++; else if (g) out.enemy++; else out.empty++;
          }
        }
      }
    }
  }

  // Dynamic blocks (e.g. Ranked Tower) are scanned live strictly from the queried
  // level.hash cells so membership matches queryBlocks/queryBlocksBand bit-for-bit.
  const blocks = level.blocks;
  if (idx.dynamicBlockIds.length > 0 || blocks.length > idx.staticLimit) {
    const faces = level.faces;
    const isNative = !!level.native;
    const hash = level.hash;
    const staticLimit = idx.staticLimit;
    const dynMask = idx.dynamicMask;
    if (idx.dynStamp.length < blocks.length) idx.dynStamp = new Uint32Array(blocks.length);
    let dSt = (idx.dynStampVal + 1) >>> 0;
    if (dSt === 0) { idx.dynStamp.fill(0); dSt = 1; }
    idx.dynStampVal = dSt;
    const dynStamp = idx.dynStamp;
    for (let cz = z0; cz <= z1; cz++) {
      const rowBase = cz * hw;
      for (let cx = x0; cx <= x1; cx++) {
        const cell = hash[rowBase + cx];
        if (!cell) continue;
        for (let k = 0; k < cell.length; k++) {
          const bid = cell[k];
          if (bid < staticLimit && !dynMask[bid]) continue;
          if (bid < 0 || bid >= blocks.length) continue;
          if (dynStamp[bid] === dSt) continue;
          dynStamp[bid] = dSt;
          accumulateDynamicBlock(blocks[bid], faces, isNative, dead, ignore, grid, x, y, z, radius, r2, own, out);
        }
      }
    }
  }

  if (out.n) { out.own /= out.n; out.enemy /= out.n; out.empty /= out.n; }
  return out;
}

// Splashdown knows the stationary launch pad and fist targets well before
// impact. Cache only geometry, never visibility, ownership or the paint grid.
// Keys are private stamp vectors, so cancelling a slam releases unfinished work.
const slamPlans = new WeakMap();

export function prepareSlamStamp(paint, center, seed, radius, reachK, dripReach, outside) {
  const level = paint.level;
  if (!level?.native || !level.triangleWorld || !level.mask || !level.queryBlocksBand ||
      !paint._splatIdx || level.blocks.length !== level.staticBlockCount) return;
  const idx = paint._splatIdx;
  // Do not build or refresh a whole index on the flight tick.
  if (idx.level !== level || idx.hashRef !== level.hash || idx.blocksRef !== level.blocks ||
      idx.facesRef !== level.faces || idx.layoutVer !== (paint._layoutVersion || 0) ||
      idx.staticLimit !== level.staticBlockCount) return;
  const { x, y, z } = center;
  const mask = level.mask;
  const reach = radius * Math.max(3.2, reachK + .3);
  const ids = level.queryBlocksBand(x-reach, z-reach, x+reach, z+reach, [], y, reach, 0);
  if (ids.length > 8192) return;
  const entries = [], spans = [], ends = [];
  const { blockAabb: box, blockFaceOff, blockFaceCnt, faceGeom: geom, faceRef } = idx;
  let wall = false, work = 0;
  for (let b = 0; b < ids.length; b++) {
    const id = ids[b], count = blockFaceCnt[id];
    if (count === 255 || id >= idx.staticLimit) return;
    if (!count) continue;
    const a = id * 6;
    if (x < box[a]-reach || x > box[a+3]+reach || y < box[a+1]-reach ||
        y > box[a+4]+reach || z < box[a+2]-reach || z > box[a+5]+reach) continue;
    for (let p = blockFaceOff[id], end = p+count; p < end; p++) {
      const k = p*14, dx = x-geom[k], dy = y-geom[k+1], dz = z-geom[k+2];
      const dn = dx*geom[k+3] + dy*geom[k+4] + dz*geom[k+5];
      if (dn > radius || dn < -.12) continue;
      const u = dx*geom[k+6] + dy*geom[k+7] + dz*geom[k+8];
      const v = dx*geom[k+9] + dy*geom[k+10] + dz*geom[k+11];
      const r = Math.sqrt(Math.max(0, radius*radius - dn*dn)), ext = r*reachK;
      const f = faceRef[p];
      if (u < -ext || u > geom[k+12]+ext || v < -ext-(f.wall ? r*dripReach : 0) || v > geom[k+13]+ext) continue;
      if (f.wall && r > radius*.3) wall = true;
      // Keep every growth entry, even for a face with no body pixels.
      entries.push(f, u, v, dn, 0, 0, 0, r);
      const bound = r*1.5;
      const outer = bound*(1+1e-12), inner = r*(.68-1e-12);
      const outer2 = outer*outer, inner2 = inner*inner;
      const i0 = Math.max(0, Math.floor((u-bound)/f.cu)), i1 = Math.min(f.nu-1, Math.floor((u+bound)/f.cu));
      const j0 = Math.max(0, Math.floor((v-bound)/f.cv)), j1 = Math.min(f.nv-1, Math.floor((v+bound)/f.cv));
      if (r > .02 && i0 <= i1 && j0 <= j1) {
        work += (i1-i0+1)*(j1-j0+1);
        if (work > 65536) return;
        for (let j = j0; j <= j1; j++) {
          const py = (j+.5)*f.cv-v, py2 = py*py, row = f.grid+j*f.nu;
          if (py2 > outer2) continue;
          let start = -1;
          for (let i = i0; i <= i1; i++) {
            // Only omit holes in the immutable source mask. Current paint,
            // temporary dead cells and judge eligibility are read at impact.
            const px = (i+.5)*f.cu-u, d2 = px*px+py2;
            if (mask[row+i] && d2 <= outer2 && (d2 < inner2 || !outside(px, py, r, seed))) {
              if (start < 0) start = i;
            } else if (start >= 0) {
              spans.push(j, start, i-1);
              start = -1;
            }
          }
          if (start >= 0) spans.push(j, start, i1);
        }
      }
      ends.push(spans.length);
    }
  }
  slamPlans.set(center, { x, y, z, seed, idx, mask, query:level.queryBlocksBand, entries, spans, ends, wall });
}

export function takeSlamStamp(paint, center, seed) {
  const plan = slamPlans.get(center);
  if (!plan) return null;
  slamPlans.delete(center);
  const l = paint.level;
  return plan.x === center.x && plan.y === center.y && plan.z === center.z && plan.seed === seed &&
    plan.mask === l.mask && plan.query === l.queryBlocksBand && l.blocks.length === l.staticBlockCount &&
    plan.idx === ensureSplatIndex(paint) ? plan : null;
}

// Preserve row order and per-face floating point accumulation. A same-colour
// cell must still acquire the new order. Read dead and turfIgnore at impact.
export function applySlamStamp(paint, plan, team, order, state, noteMutation) {
  const {entries, spans, ends} = plan, val = team+1;
  const {grid, dead, counts} = paint;
  paint._preparePaintOwnership();
  let total = 0;
  for (let n = 0; n < ends.length; n++) {
    const f = entries[n*8];
    if (f.nativeEmpty) continue;
    if (entries[n*8+7] <= .02) { if (state) state.accepted = true; continue; }
    const cellA = f.cu*f.cv, end = ends[n];
    let changed = false, claimed = 0, at = n ? ends[n-1] : 0;
    while (at < end) {
      const j = spans[at], row = f.grid + j*f.nu;
      let first = -1, last = -1, dirty = 0;
      do {
        for (let i = spans[at+1], right = spans[at+2]; i <= right; i++) {
          const k = row+i;
          if (dead[k]) continue;
          const prev = grid[k];
          if (!paint._paintClaimPreparedCell(k, val, order, state) || prev === val) continue;
          grid[k] = val;
          changed = true;
          if (!paint._inkMarkRow) paint._inkMark?.(f, i, j);
          if (!f.turf) continue;
          if (first < 0) first = i;
          last = i;
          dirty++;
          claimed += cellA;
          if (!paint.turfIgnore?.[k]) {
            if (prev) counts[prev-1]--;
            counts[team]++;
          }
        }
        at += 3;
      } while (at < end && spans[at] === j);
      if (dirty) paint._inkMarkRow?.(f, first, last, j, dirty);
    }
    if (changed) noteMutation(paint, claimed > 0);
    total += claimed;
  }
  return total;
}
