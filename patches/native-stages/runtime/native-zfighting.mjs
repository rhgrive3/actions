import { FACE_LAYERS } from './native-face-layers.mjs';
import { getNativeZFightingProfile } from './native-zfighting-profiles.mjs';
export { NATIVE_INK_TOPOLOGY_PROFILES } from './native-zfighting-profiles.mjs';

const NORMAL_DOT_MIN = 0.998;
const DEDUP_PLANE_GAP = 0.015;
const B2B_PLANE_GAP = 0.008;
export const B2B_PUSH = 0.004;
const MIN_OVERLAP_AREA = 1e-4;
const MIN_TRI_AREA = 1e-6;
// Keep the original triangle whenever coverage is uncertain or overly complex.
const MAX_REMAINDERS = 32;
const B2B_NORM_QUANT = 16;
const B2B_DIST_QUANT = 1 / 0.015;
const DEDUP_NORM_QUANT = 16;
const DEDUP_DIST_QUANT = 1 / 0.015;

// Scratch buffers for 2D Sutherland-Hodgman triangle clipping (max 9 vertices).
const clipA = new Float64Array(20);
const clipB = new Float64Array(20);

function clipPolyAgainstEdge(inBuf, inCount, outBuf, ax, ay, bx, by, sign) {
  let outCount = 0;
  const ex = bx - ax, ey = by - ay;
  let sx = inBuf[(inCount - 1) * 2], sy = inBuf[(inCount - 1) * 2 + 1];
  let sSide = ((sx - ax) * ey - (sy - ay) * ex) * sign;
  for (let i = 0; i < inCount; i++) {
    const px = inBuf[i * 2], py = inBuf[i * 2 + 1];
    const pSide = ((px - ax) * ey - (py - ay) * ex) * sign;
    const pIn = pSide <= 1e-9;
    const sIn = sSide <= 1e-9;
    if (pIn !== sIn) {
      const denom = sSide - pSide;
      if (Math.abs(denom) > 1e-12) {
        const t = sSide / denom;
        outBuf[outCount * 2] = sx + (px - sx) * t;
        outBuf[outCount * 2 + 1] = sy + (py - sy) * t;
        outCount++;
      }
    }
    if (pIn) {
      outBuf[outCount * 2] = px;
      outBuf[outCount * 2 + 1] = py;
      outCount++;
    }
    sx = px; sy = py; sSide = pSide;
  }
  return outCount;
}

function overlapArea2D(ax0, ay0, ax1, ay1, ax2, ay2, bx0, by0, bx1, by1, bx2, by2) {
  // Orient B consistently so interior is on the left/right side.
  const crossB = (bx1 - bx0) * (by2 - by0) - (bx2 - bx0) * (by1 - by0);
  if (Math.abs(crossB) < 1e-12) return 0;
  const sign = crossB > 0 ? 1 : -1;

  clipA[0] = ax0; clipA[1] = ay0;
  clipA[2] = ax1; clipA[3] = ay1;
  clipA[4] = ax2; clipA[5] = ay2;
  let n = clipPolyAgainstEdge(clipA, 3, clipB, bx0, by0, bx1, by1, sign);
  if (n < 3) return 0;
  n = clipPolyAgainstEdge(clipB, n, clipA, bx1, by1, bx2, by2, sign);
  if (n < 3) return 0;
  n = clipPolyAgainstEdge(clipA, n, clipB, bx2, by2, bx0, by0, sign);
  if (n < 3) return 0;

  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area2 += clipB[i * 2] * clipB[j * 2 + 1] - clipB[j * 2] * clipB[i * 2 + 1];
  }
  return Math.abs(area2) * 0.5;
}

function buildTriangleTable(vb, ib) {
  const triCount = Math.floor(ib.length / 3);
  const nx = new Float32Array(triCount);
  const ny = new Float32Array(triCount);
  const nz = new Float32Array(triCount);
  const dist = new Float32Array(triCount);
  const area = new Float32Array(triCount);
  const cx = new Float32Array(triCount);
  const cy = new Float32Array(triCount);
  const cz = new Float32Array(triCount);
  const minX = new Float32Array(triCount);
  const minY = new Float32Array(triCount);
  const minZ = new Float32Array(triCount);
  const maxX = new Float32Array(triCount);
  const maxY = new Float32Array(triCount);
  const maxZ = new Float32Array(triCount);

  for (let t = 0; t < triCount; t++) {
    const k = t * 3;
    const i0 = ib[k] * 8, i1 = ib[k + 1] * 8, i2 = ib[k + 2] * 8;
    const x0 = vb[i0], y0 = vb[i0 + 1], z0 = vb[i0 + 2];
    const x1 = vb[i1], y1 = vb[i1 + 1], z1 = vb[i1 + 2];
    const x2 = vb[i2], y2 = vb[i2 + 1], z2 = vb[i2 + 2];

    const e1x = x1 - x0, e1y = y1 - y0, e1z = z1 - z0;
    const e2x = x2 - x0, e2y = y2 - y0, e2z = z2 - z0;
    const px = e1y * e2z - e1z * e2y;
    const py = e1z * e2x - e1x * e2z;
    const pz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(px, py, pz);
    if (len > MIN_TRI_AREA * 2) {
      const inv = 1 / len;
      const fnx = px * inv, fny = py * inv, fnz = pz * inv;
      nx[t] = fnx; ny[t] = fny; nz[t] = fnz;
      dist[t] = fnx * x0 + fny * y0 + fnz * z0;
      area[t] = len * 0.5;
    }
    cx[t] = (x0 + x1 + x2) / 3;
    cy[t] = (y0 + y1 + y2) / 3;
    cz[t] = (z0 + z1 + z2) / 3;
    minX[t] = Math.min(x0, x1, x2); maxX[t] = Math.max(x0, x1, x2);
    minY[t] = Math.min(y0, y1, y2); maxY[t] = Math.max(y0, y1, y2);
    minZ[t] = Math.min(z0, z1, z2); maxZ[t] = Math.max(z0, z1, z2);
  }
  return { triCount, nx, ny, nz, dist, area, cx, cy, cz, minX, minY, minZ, maxX, maxY, maxZ, vb, ib };
}

function projectOverlap(tabA, tA, tabB, tB) {
  const anx = Math.abs(tabA.nx[tA]), any = Math.abs(tabA.ny[tA]), anz = Math.abs(tabA.nz[tA]);
  const dropAxis = anx >= any && anx >= anz ? 0 : (any >= anz ? 1 : 2);
  const u = dropAxis === 0 ? 1 : 0;
  const v = dropAxis === 2 ? 1 : 2;
  const kA = tA * 3, kB = tB * 3;
  const a0 = tabA.ib[kA] * 8, a1 = tabA.ib[kA + 1] * 8, a2 = tabA.ib[kA + 2] * 8;
  const b0 = tabB.ib[kB] * 8, b1 = tabB.ib[kB + 1] * 8, b2 = tabB.ib[kB + 2] * 8;
  const va = tabA.vb, vb = tabB.vb;
  const ov2d = overlapArea2D(
    va[a0 + u], va[a0 + v], va[a1 + u], va[a1 + v], va[a2 + u], va[a2 + v],
    vb[b0 + u], vb[b0 + v], vb[b1 + u], vb[b1 + v], vb[b2 + u], vb[b2 + v],
  );
  if (ov2d <= 0) return 0;
  const dominant = dropAxis === 0 ? anx : (dropAxis === 1 ? any : anz);
  return dominant > 1e-6 ? ov2d / dominant : ov2d;
}

function indexKeepPlanes(tab) {
  const buckets = new Map();
  for (let t = 0; t < tab.triCount; t++) {
    if (tab.area[t] < MIN_TRI_AREA) continue;
    const qx = Math.round(tab.nx[t] * DEDUP_NORM_QUANT);
    const qy = Math.round(tab.ny[t] * DEDUP_NORM_QUANT);
    const qz = Math.round(tab.nz[t] * DEDUP_NORM_QUANT);
    const qd = Math.round(tab.dist[t] * DEDUP_DIST_QUANT);
    const key = `${qx},${qy},${qz},${qd}`;
    let list = buckets.get(key);
    if (!list) { list = []; buckets.set(key, list); }
    list.push(t);
  }
  return buckets;
}

function projectedTriangle(tab, t, u, v) {
  const points = [];
  for (let j = 0; j < 3; j++) {
    const at = tab.ib[3 * t + j] * 8;
    points.push([tab.vb[at + u], tab.vb[at + v]]);
  }
  return points;
}

function side(a, b, p) {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}

// Split a convex remainder along each edge. Only the inside part proceeds
// to the next edge, so outside pieces are disjoint and duplicate covers
// cannot count the same area twice. No new render vertices are introduced.
function subtractTriangle(pieces, cover) {
  const sign = Math.sign(side(cover[0], cover[1], cover[2]));
  if (!sign) return pieces;
  const result = [];
  for (let poly of pieces) {
    for (let edge = 0; edge < 3 && poly.length >= 3; edge++) {
      const a = cover[edge], b = cover[(edge + 1) % 3];
      const inside = [], outside = [];
      let prev = poly[poly.length - 1], d = sign * side(a, b, prev);
      for (const point of poly) {
        const e = sign * side(a, b, point);
        if ((d < 0) !== (e < 0)) {
          const f = d / (d - e);
          const cut = [prev[0] + f * (point[0] - prev[0]), prev[1] + f * (point[1] - prev[1])];
          inside.push(cut);
          outside.push(cut);
        }
        (e < 0 ? outside : inside).push(point);
        prev = point;
        d = e;
      }
      if (outside.length >= 3) result.push(outside);
      if (result.length > MAX_REMAINDERS) return null;
      poly = inside;
    }
  }
  return result;
}

function uncoveredArea(pieces) {
  let twice = 0;
  for (const p of pieces) {
    for (let j = 2; j < p.length; j++) twice += Math.abs(side(p[0], p[j - 1], p[j]));
  }
  return twice / 2;
}

function withinPlane(trim, t, keep, k) {
  for (let j = 0; j < 3; j++) {
    const i = trim.ib[3 * t + j] * 8;
    const gap = keep.nx[k] * trim.vb[i] + keep.ny[k] * trim.vb[i + 1] +
      keep.nz[k] * trim.vb[i + 2] - keep.dist[k];
    if (Math.abs(gap) > DEDUP_PLANE_GAP) return false;
  }
  return true;
}

/**
 * Trim triangles from `trimTab` that are coplanar and same-winding overlapping
 * with `keepTab` (using pre-indexed `keepBuckets`). Marks dropped triangles in `dropped` (Uint8Array).
 */
export function markDedupOverlapTriangles(keepTab, keepBuckets, trimTab, dropped) {
  let removed = 0;
  for (let t = 0; t < trimTab.triCount; t++) {
    if (dropped[t] || trimTab.area[t] < MIN_TRI_AREA) continue;
    const tnx = trimTab.nx[t], tny = trimTab.ny[t], tnz = trimTab.nz[t];
    const qx = Math.round(tnx * DEDUP_NORM_QUANT);
    const qy = Math.round(tny * DEDUP_NORM_QUANT);
    const qz = Math.round(tnz * DEDUP_NORM_QUANT);
    const qd = Math.round(trimTab.dist[t] * DEDUP_DIST_QUANT);

    let pieces = null;
    const ax = Math.abs(tnx), ay = Math.abs(tny), az = Math.abs(tnz);
    const axis = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
    const u = axis === 0 ? 1 : 0, v = axis === 2 ? 1 : 2;
    let shouldDrop = false;
    const tMinX = trimTab.minX[t] - DEDUP_PLANE_GAP, tMaxX = trimTab.maxX[t] + DEDUP_PLANE_GAP;
    const tMinY = trimTab.minY[t] - DEDUP_PLANE_GAP, tMaxY = trimTab.maxY[t] + DEDUP_PLANE_GAP;
    const tMinZ = trimTab.minZ[t] - DEDUP_PLANE_GAP, tMaxZ = trimTab.maxZ[t] + DEDUP_PLANE_GAP;
    const tolerance = Math.min(1e-7, trimTab.area[t] * Math.max(ax, ay, az) * 1e-6);

    planes: for (let dd = -1; dd <= 1 && !shouldDrop; dd++) {
      const list = keepBuckets.get(`${qx},${qy},${qz},${qd + dd}`);
      if (!list) continue;
      for (let idx = 0; idx < list.length; idx++) {
        const k = list[idx];
        if (keepTab.maxX[k] < tMinX || keepTab.minX[k] > tMaxX) continue;
        if (keepTab.maxY[k] < tMinY || keepTab.minY[k] > tMaxY) continue;
        if (keepTab.maxZ[k] < tMinZ || keepTab.minZ[k] > tMaxZ) continue;
        const dot = keepTab.nx[k] * tnx + keepTab.ny[k] * tny + keepTab.nz[k] * tnz;
        if (dot < NORMAL_DOT_MIN) continue;
        if (!withinPlane(trimTab, t, keepTab, k)) continue;
        if (projectOverlap(trimTab, t, keepTab, k) <= MIN_OVERLAP_AREA) continue;
        pieces ??= [projectedTriangle(trimTab, t, u, v)];
        pieces = subtractTriangle(pieces, projectedTriangle(keepTab, k, u, v));
        if (!pieces) break planes;
        if (uncoveredArea(pieces) <= tolerance) {
          shouldDrop = true;
          break;
        }
      }
    }
    if (shouldDrop) {
      dropped[t] = 1;
      removed++;
    }
  }
  return removed;
}

/**
 * Separate opposite-winding coplanar triangle pairs within the same object by
 * pushing only the canonical positive-hemisphere triangle +B2B_PUSH along its
 * own geometric normal (single-sided push: preserves exact relative separation
 * while halving vertex duplication and GPU VBO growth).
 * Unshares only flagged triangle vertices so unflagged neighbours stay intact.
 */
export function separateBackToBackTriangles(vb, ib, push = B2B_PUSH) {
  const tab = buildTriangleTable(vb, ib);
  if (tab.triCount < 2) return null;

  const buckets = new Map();
  for (let t = 0; t < tab.triCount; t++) {
    if (tab.area[t] < MIN_TRI_AREA) continue;
    let fnx = tab.nx[t], fny = tab.ny[t], fnz = tab.nz[t], fd = tab.dist[t];
    let sign = 1;
    if (fnx < -1e-4 || (Math.abs(fnx) <= 1e-4 && (fny < -1e-4 || (Math.abs(fny) <= 1e-4 && fnz < 0)))) {
      fnx = -fnx; fny = -fny; fnz = -fnz; fd = -fd; sign = -1;
    }
    const qx = Math.round(fnx * B2B_NORM_QUANT);
    const qy = Math.round(fny * B2B_NORM_QUANT);
    const qz = Math.round(fnz * B2B_NORM_QUANT);
    const qd = Math.round(fd * B2B_DIST_QUANT);
    const key = `${qx},${qy},${qz},${qd}`;
    let entry = buckets.get(key);
    if (!entry) { entry = { pos: [], neg: [] }; buckets.set(key, entry); }
    if (sign > 0) entry.pos.push(t);
    else entry.neg.push(t);
  }

  const flagged = new Uint8Array(tab.triCount);
  let flaggedCount = 0;
  for (const [key, { pos }] of buckets.entries()) {
    if (!pos.length) continue;
    const parts = key.split(',');
    const qx = parts[0], qy = parts[1], qz = parts[2], qd = Number(parts[3]);
    for (let dd = -1; dd <= 1; dd++) {
      const nb = buckets.get(`${qx},${qy},${qz},${qd + dd}`);
      if (!nb || !nb.neg.length) continue;
      const neg = nb.neg;
      for (let i = 0; i < pos.length; i++) {
        const a = pos[i];
        if (flagged[a]) continue;
        const aMinX = tab.minX[a] - B2B_PLANE_GAP, aMaxX = tab.maxX[a] + B2B_PLANE_GAP;
        const aMinY = tab.minY[a] - B2B_PLANE_GAP, aMaxY = tab.maxY[a] + B2B_PLANE_GAP;
        const aMinZ = tab.minZ[a] - B2B_PLANE_GAP, aMaxZ = tab.maxZ[a] + B2B_PLANE_GAP;
        for (let j = 0; j < neg.length; j++) {
          const b = neg[j];
          if (tab.maxX[b] < aMinX || tab.minX[b] > aMaxX) continue;
          if (tab.maxY[b] < aMinY || tab.minY[b] > aMaxY) continue;
          if (tab.maxZ[b] < aMinZ || tab.minZ[b] > aMaxZ) continue;
          const dot = tab.nx[a] * tab.nx[b] + tab.ny[a] * tab.ny[b] + tab.nz[a] * tab.nz[b];
          if (dot > -NORMAL_DOT_MIN) continue;
          const gap = Math.abs(tab.nx[a] * tab.cx[b] + tab.ny[a] * tab.cy[b] + tab.nz[a] * tab.cz[b] - tab.dist[a]);
          if (gap > B2B_PLANE_GAP) continue;
          if (projectOverlap(tab, a, tab, b) > MIN_OVERLAP_AREA) {
            flagged[a] = 1;
            flaggedCount++;
            break;
          }
        }
      }
    }
  }
  if (!flaggedCount) return null;

  const baseVertCount = Math.floor(vb.length / 8);
  const outVb = new Float32Array((baseVertCount + flaggedCount * 3) * 8);
  outVb.set(vb);
  const outIb = new Uint32Array(ib.length);
  outIb.set(ib);
  let nextVert = baseVertCount;

  for (let t = 0; t < tab.triCount; t++) {
    if (!flagged[t]) continue;
    const dx = tab.nx[t] * push, dy = tab.ny[t] * push, dz = tab.nz[t] * push;
    const k = t * 3;
    for (let c = 0; c < 3; c++) {
      const srcV = ib[k + c];
      const dstV = nextVert++;
      const so = srcV * 8, doff = dstV * 8;
      outVb[doff] = vb[so] + dx;
      outVb[doff + 1] = vb[so + 1] + dy;
      outVb[doff + 2] = vb[so + 2] + dz;
      outVb[doff + 3] = vb[so + 3];
      outVb[doff + 4] = vb[so + 4];
      outVb[doff + 5] = vb[so + 5];
      outVb[doff + 6] = vb[so + 6];
      outVb[doff + 7] = vb[so + 7];
      outIb[k + c] = dstV;
    }
  }
  // Slots retain their original triangle order; only flagged corners are
  // replaced by consecutive copies in the original corner order.
  return { vb: outVb, ib: outIb, separatedTriangles: flaggedCount, shiftedSlots: flagged };
}

/**
 * Push all vertices of a decal/overlay object along their vertex normal (falling
 * back to face normal when a vertex normal is degenerate).
 */
export function applyNormalBiasToVertices(vb, ib, normalBias) {
  if (!(normalBias > 0)) return vb;
  const outVb = new Float32Array(vb);
  const vCount = Math.floor(vb.length / 8);
  const shifted = new Uint8Array(vCount);
  for (let i = 0; i < vCount; i++) {
    const o = i * 8;
    const nx = outVb[o + 3], ny = outVb[o + 4], nz = outVb[o + 5];
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-4) {
      const inv = normalBias / len;
      outVb[o] += nx * inv;
      outVb[o + 1] += ny * inv;
      outVb[o + 2] += nz * inv;
      shifted[i] = 1;
    }
  }
  const triCount = Math.floor(ib.length / 3);
  for (let t = 0; t < triCount; t++) {
    const k = t * 3, a = ib[k], b = ib[k + 1], c = ib[k + 2];
    if (shifted[a] && shifted[b] && shifted[c]) continue;
    const ao = a * 8, bo = b * 8, co = c * 8;
    const e1x = vb[bo] - vb[ao], e1y = vb[bo + 1] - vb[ao + 1], e1z = vb[bo + 2] - vb[ao + 2];
    const e2x = vb[co] - vb[ao], e2y = vb[co + 1] - vb[ao + 1], e2z = vb[co + 2] - vb[ao + 2];
    const px = e1y * e2z - e1z * e2y, py = e1z * e2x - e1x * e2z, pz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(px, py, pz);
    if (!(len > 1e-8)) continue;
    const inv = normalBias / len;
    for (const vi of [a, b, c]) {
      if (shifted[vi]) continue;
      const vo = vi * 8;
      outVb[vo] += px * inv;
      outVb[vo + 1] += py * inv;
      outVb[vo + 2] += pz * inv;
      shifted[vi] = 1;
    }
  }
  return outVb;
}

/**
 * Prepare display-only Z-fighting mitigation plan for a native stage manifest.
 * Never mutates the input manifest, vertices, or indices.
 */
export function prepareNativeZFightingPlan(manifest, vertices, indices, explicitProfile = null, options = null) {
  const gen = prepareNativeZFightingPlanSteps(manifest, vertices, indices, explicitProfile, options);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

export function* prepareNativeZFightingPlanSteps(manifest, vertices, indices, explicitProfile = null, options = null) {
  const profile = explicitProfile || getNativeZFightingProfile(manifest?.id);
  const empty = {
    active: false,
    hiddenObjects: new Set(),
    biasByObject: new Map(),
    overrideByObject: new Map(),
    stats: {
      hiddenObjects: 0,
      dedupPairsChecked: 0,
      dedupTrianglesRemoved: 0,
      backToBackTrianglesSeparated: 0,
      biasedObjects: 0,
    },
  };
  if (!profile || !manifest?.objects?.length || !vertices || !indices) return empty;

  const hiddenObjects = new Set(profile.hideObjects || []);
  const biasByObject = new Map();
  for (const entry of profile.biasObjects || []) {
    if (Array.isArray(entry)) {
      const [name, normalBias = 0.004, polygonOffsetFactor = -1, polygonOffsetUnits = -1] = entry;
      biasByObject.set(name, { normalBias, polygonOffsetFactor, polygonOffsetUnits });
    } else if (entry?.name) {
      biasByObject.set(entry.name, {
        normalBias: entry.normalBias ?? 0.004,
        polygonOffsetFactor: entry.polygonOffsetFactor ?? -1,
        polygonOffsetUnits: entry.polygonOffsetUnits ?? -1,
      });
    }
  }

  const objByName = new Map();
  for (const o of manifest.objects) {
    if (!o.active) continue;
    // Name-based legacy operations are valid only for unique labels. Keep
    // repeated names out of these maps so an override for one source stream
    // cannot replace a sibling. Baked layers use the manifest index below.
    objByName.set(o.name, objByName.has(o.name) ? null : o);
  }
  for (const [name,o] of objByName) if (!o) {
    objByName.delete(name);
    hiddenObjects.delete(name);
    biasByObject.delete(name);
  }

  const stats = {
    hiddenObjects: 0,
    dedupPairsChecked: 0,
    dedupTrianglesRemoved: 0,
    backToBackTrianglesSeparated: 0,
    biasedObjects: 0,
  };
  for (const name of hiddenObjects) {
    if (objByName.has(name)) stats.hiddenObjects++;
  }

  const getSlice = o => ({
    vb: new Float32Array(vertices.buffer, vertices.byteOffset + o.vo * 32, o.vc * 8),
    ib: new Uint32Array(indices.buffer, indices.byteOffset + o.io * 4, o.ic),
  });

  // 1. Cross-object coplanar same-winding deduplication (dedupPairs)
  const dedupByTrim = new Map();
  for (const pair of profile.dedupPairs || []) {
    const keepName = Array.isArray(pair) ? pair[0] : pair.keep;
    const trimName = Array.isArray(pair) ? pair[1] : pair.trim;
    if (!keepName || !trimName || keepName === trimName) continue;
    if (hiddenObjects.has(keepName) || hiddenObjects.has(trimName)) continue;
    if (!objByName.has(keepName) || !objByName.has(trimName)) continue;
    const keep = objByName.get(keepName);
    const material = manifest.materials?.[keep.material];
    // A cutout, moving surface or skipped ghost cannot guarantee coverage.
    if (keep.glass || keep.grate || keep.movable || keep.animated || keep.dynamic ||
        keep.inkUnderlayMask || /_Water$/.test(keep.material) || material?.hasAlpha ||
        material?.maps?.opacity || options?.skipOccluders?.has(keepName)) continue;
    let keeps = dedupByTrim.get(trimName);
    if (!keeps) { keeps = []; dedupByTrim.set(trimName, keeps); }
    keeps.push(keepName);
  }

  const keepCache = new Map();
  const overrideByObject = new Map();
  for (const [trimName, keepNames] of dedupByTrim.entries()) {
    const trimObj = objByName.get(trimName);
    const { vb: trimVb, ib: trimIb } = getSlice(trimObj);
    const trimTab = buildTriangleTable(trimVb, trimIb);
    if (trimTab.triCount === 0) continue;
    const dropped = new Uint8Array(trimTab.triCount);
    let totalRemoved = 0;
    for (const keepName of keepNames) {
      if (hiddenObjects.has(keepName)) continue;
      stats.dedupPairsChecked++;
      let cached = keepCache.get(keepName);
      if (!cached) {
        const ko = objByName.get(keepName);
        const { vb: kvb, ib: kib } = overrideByObject.get(keepName) || getSlice(ko);
        const ktab = buildTriangleTable(kvb, kib);
        cached = { tab: ktab, buckets: indexKeepPlanes(ktab) };
        keepCache.set(keepName, cached);
      }
      totalRemoved += markDedupOverlapTriangles(cached.tab, cached.buckets, trimTab, dropped);
    }
    if (totalRemoved > 0) {
      stats.dedupTrianglesRemoved += totalRemoved;
      const keptCount = trimTab.triCount - totalRemoved;
      keepCache.delete(trimName);
      if (keptCount === 0) {
        if (!hiddenObjects.has(trimName)) { hiddenObjects.add(trimName); stats.hiddenObjects++; }
      } else {
        const outIb = new Uint32Array(keptCount * 3);
        let outPos = 0;
        for (let t = 0; t < trimTab.triCount; t++) {
          if (dropped[t]) continue;
          const k = t * 3;
          outIb[outPos++] = trimIb[k];
          outIb[outPos++] = trimIb[k + 1];
          outIb[outPos++] = trimIb[k + 2];
        }
        overrideByObject.set(trimName, { vb: trimVb, ib: outIb, dropped });
      }
    }
    yield;
  }

  // 2. Intra-object opposite-winding back-to-back separation (for DoubleSide safety)
  if (profile.backToBackSeparate !== false) {
    const b2bTargets = Array.isArray(profile.backToBackObjects) ? new Set(profile.backToBackObjects) : null;
    const skipSet = options?.skipBackToBack instanceof Set ? options.skipBackToBack : null;
    const skipFn = typeof options?.skipBackToBack === 'function' ? options.skipBackToBack : null;
    for (const o of manifest.objects) {
      if (!o.active || hiddenObjects.has(o.name) || objByName.get(o.name)!==o) continue;
      if (b2bTargets && !b2bTargets.has(o.name)) continue;
      if (skipSet && skipSet.has(o.name)) continue;
      if (skipFn && skipFn(o, manifest.materials?.[o.material])) continue;
      const cur = overrideByObject.get(o.name) || getSlice(o);
      const sep = separateBackToBackTriangles(cur.vb, cur.ib, B2B_PUSH);
      if (sep) {
        overrideByObject.set(o.name, {
          vb: sep.vb, ib: sep.ib, dropped: cur.dropped || null,
          b2bShiftedSlots: cur.dropped ? null : sep.shiftedSlots,
        });
        stats.backToBackTrianglesSeparated += sep.separatedTriangles;
      }
      yield;
    }
  }

  // 3. Decal / overlay normal bias
  for (const [name, bias] of biasByObject.entries()) {
    const o = objByName.get(name);
    if (!o || hiddenObjects.has(name)) continue;
    if (bias.normalBias > 0) {
      const cur = overrideByObject.get(name) || getSlice(o);
      const biasedVb = applyNormalBiasToVertices(cur.vb, cur.ib, bias.normalBias);
      // Bias only changes positions. Preserve the separator's original-order
      // provenance for the floor raster verifier, never a trimmed ordinal.
      overrideByObject.set(name, {
        vb: biasedVb, ib: cur.ib, dropped: cur.dropped || null,
        b2bShiftedSlots: cur.dropped ? null : cur.b2bShiftedSlots,
      });
      stats.biasedObjects++;
      yield;
    }
  }

  // The offline rows refer only to the immutable, baked display stream.
  // Neither converted geometry nor custom plans use these triangle numbers.
  const rows = FACE_LAYERS[manifest.id];
  let layers,interiors;
  if (!explicitProfile && manifest.geometry?.bakedDedup && rows && rows[0] === manifest.sourceSha256) {
    layers = decodeFaceLayers(manifest.objects, rows[1], overrideByObject);
    // The certificates are for the exact baked object streams only. A
    // supporting shell must still be visible, fully opaque and unmoved.
    if (rows[2] && layers) {
      interiors = new Map();
      const stable = o => o?.active && !o.dynamic && !o.movable && !o.animated && !o.glass &&
        !o.inkUnderlayMask && !/_Water$/.test(o.material) && !hiddenObjects.has(o.name) &&
        !options?.skipOccluders?.has(o.name) && !overrideByObject.has(o.name) && !biasByObject.has(o.name);
      for (const [supports, text] of rows[2]) {
        if (!supports.every(i => {
          const o=manifest.objects[i], mat=manifest.materials?.[o?.material];
          return stable(o) && mat && !mat.hasAlpha && !mat.maps?.opacity && (o.background || (o.collidable && !o.grate));
        })) continue;
        for (const [o,row] of decodeFaceLayers(manifest.objects,text) || []) {
          if (!stable(o) || row[1] !== o.ic) continue;
          if (!interiors.has(o)) interiors.set(o,[]);
          for (let i=2;i<row.length;i++) interiors.get(o).push(row[i]>>>8);
        }
      }
    }
  }
  return {
    layers, interiors,
    active: true,
    hiddenObjects,
    biasByObject,
    overrideByObject,
    stats,
  };
}

// Only the active stage expands its runs. The high bits of each edit are
// a triangle ordinal in the original source stream. Layers 5–14 and 16+ are side-
// dependent, 15 means redundant. A subsequently split ink underlay needs
// the original ordinals here, before the renderer selects its opaque part.
export function decodeFaceLayers(objects, text, overrides) {
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const layers=new Map();
  let cursor=0,owner=0;
  const read=()=>{
    let value=0;
    for(let shift=0;shift<30;shift+=5){
      const c=alphabet.indexOf(text[cursor++]);
      if(c<0)break;
      value|=(c&31)<<shift;
      if(c<32)return value;
    }
    throw Error('Invalid baked face layer');
  };
  while(cursor<text.length){
    owner+=read();
    const o=objects[owner],count=read(),row=[owner,count*3];
    let next=0;
    for(let header=read();header;header=read()){
      const code=header-1;
      next+=code>>>3;
      const tag=code&6,layer=tag===0?1:tag===2?13:tag===4?14:read(),run=code&1?read():1;
      if(!layer||layer>240||!run||next+run>count)return null;
      for(let end=next+run;next<end;next++)row.push(next*256+layer);
    }
    if(!o?.active||o.dynamic||o.animated||o.movable)continue;
    const current=overrides?.get(o.name),dropped=current?.dropped;
    if(dropped){
      if(dropped.length!==count)continue;
      let cursor=0,skipped=0,dst=2;
      for(let k=2;k<row.length;k++){
        const t=row[k]>>>8;
        while(cursor<t)if(dropped[cursor++])skipped++;
        if(!dropped[t])row[dst++]=row[k]-skipped*256;
      }
      row.length=dst;
      row[1]=current.ib.length;
    }
    layers.set(o,row);
  }
  return layers;
}
