import { notePaintMutation } from './scoring.mjs';
const STEP = 1 / 60;
const EPS = 1e-10;
const INSTALLED = Symbol.for('inkwave.issue264.paint-ownership-installed');

// Keep the existing RNG draw at the caller while using one recorded mask seed
// for a catalogue special's core and its larger-radius continuation.
export function projectileBurstPaintSeed(projectile, randomSeed) {
  return projectile?.s3AllSpecial && Number.isFinite(projectile.seed) ? projectile.seed : randomSeed;
}


// Keep ordinary clocks numeric on the wire. Decimal strings carry only values
// beyond the safe-integer range, so an accepted causal jump cannot exhaust the
// next local emission or lose precision. Canonical encoding avoids alias IDs.
export function isPaintOrderClock(value) {
  return Number.isSafeInteger(value) && value >= 0
    || typeof value === 'string' && /^[1-9][0-9]*$/.test(value)
      && BigInt(value) > BigInt(Number.MAX_SAFE_INTEGER);
}
export function nextPaintOrderClock(value) {
  if (!isPaintOrderClock(value)) throw new Error('Invalid network paint clock');
  return typeof value === 'number' && value < Number.MAX_SAFE_INTEGER
    ? value + 1 : (BigInt(value) + 1n).toString();
}
export function paintClockComesAfter(a, b) {
  return typeof a === 'number' && typeof b === 'number' ? a > b : BigInt(a) > BigInt(b);
}

const clamp = (x, lo, hi) => x <= lo ? +lo : x >= hi ? +hi : x;
const fract = x => x - Math.floor(x);
const f32 = Math.fround;
const smoothstep = (lo, hi, x) => {
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};
// The ancillary mask must not depend on driver-specific sin() or amplified
// floating-point rounding. Quantize once on the CPU, then carry the exact 16-bit
// word in aGrow.w. Every hash intermediate is an integer below 2^24, so highp
// IEEE float arithmetic, including fused multiply/add, gives identical results.
// The power-of-two modulus and byte swap are exact as well. The native body
// wobble and cosmetic tone keep their existing source formulas.
export function paintShapeSeed(seed) { return Math.floor(fract(f32(seed)) * 65536); }
export function paintShapeHash(word, stream, index) {
  let x = (word + stream * 4099 + index * 131) % 65536;
  x = (x * 251 + 13849) % 65536;
  x = (x % 256) * 256 + Math.floor(x / 256);
  x = (x * 251 + 13849) % 65536;
  return x / 65536;
}
export const PAINT_SHAPE_HASH_GLSL = `float paintShapeHash(float word, float stream, float index) {
  float x = mod(word + stream * 4099.0 + index * 131.0, 65536.0);
  x = mod(x * 251.0 + 13849.0, 65536.0);
  x = mod(x, 256.0) * 256.0 + floor(x / 256.0);
  x = mod(x * 251.0 + 13849.0, 65536.0);
  return x / 65536.0;
}`;
// Preserve the original power evaluation and operation order: multiplication
// chains can move ancillary mask coordinates across strict ownership boundaries.
const wobble = (a, s) => 1 + 0.12 * Math.sin(3 * a + s * 6.2831) + 0.08 * Math.sin(5 * a + s * 17.0) +
  0.05 * Math.sin(7 * a + s * 41.0) + 0.03 * Math.sin(11 * a + s * 73.0) +
  0.018 * Math.sin(17 * a + s * 29.0) + 0.17 * Math.pow(Math.max(Math.cos(a - s * 37.7), 0), 28) +
  0.12 * Math.pow(Math.max(Math.cos(a - s * 53.3 - 2.1), 0), 36);

function sdRay(px, py, ax, ay, bx, by, ra, rb) {
  const pax = px - ax, pay = py - ay, bax = bx - ax, bay = by - ay;
  const b2 = bax * bax + bay * bay;
  const h = clamp((pax * bax + pay * bay) / (b2 > 1e-8 ? b2 : 1e-8), 0, 1);
  return Math.hypot(px - ax - bax * h, py - ay - bay * h) - (ra * (1 - h) + rb * h);
}

const EMPTY_SHAPES = [0, 0, 0, 0];
const EMPTY_F64 = new Float64Array(0);
function counts(kind, shapes) { return shapes[kind] || EMPTY_SHAPES; }

const _ancillaryPiecePool = [];
const _ancillaryPieces = [];
const _ancillaryMask = { pieces: _ancillaryPieces, sa: 0, sdu: 0, sdv: 0, margin: 0, seed: 0, dT: 0 };
function allocPiece(idx) {
  let p = _ancillaryPiecePool[idx];
  if (!p) {
    p = { type: 0, ax: 0, ay: 0, bx: 0, by: 0, ra: 0, rb: 0, x: 0, y: 0, radius: 0, ux: 0, uy: 0, el: 0, x0: 0, yTop: 0, len: 0, w: 0, h2: 0, k: 0, r: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 };
    Object.defineProperty(p, 'bulbR', { value: 0, writable: true, enumerable: false, configurable: true });
    _ancillaryPiecePool[idx] = p;
  }
  _ancillaryPieces[idx] = p;
  return p;
}

// #1671: hashes, angles, their cos/sin and the body wobble of each piece
// depend only on the seed, the shape counts, sa and the travel angle, never on
// the face, dn or tn. A growth record asks for them for every face entry on
// every tick; build them once per record with the same expressions and reuse
// them while those inputs are identical (NaN equal to NaN). A group with no
// pieces (the settled pass's drip-only contract) reads none of its values.
const sameTemplateValue = (a, b) => a === b || (a !== a && b !== b);
function ancillaryTemplate(g, seed, word, sa, dirAng, spread, rayCount, satelliteCount, spatterCount) {
  const templates=g._s3AncillaryTemplates ||= [];
  for(const t of templates)if(sameTemplateValue(t.seed,seed)&&sameTemplateValue(t.sa,sa)&&sameTemplateValue(t.dirAng,dirAng)
      &&(!rayCount||t.rayCount===rayCount)&&(!satelliteCount||t.satelliteCount===satelliteCount)&&(!spatterCount||t.spatterCount===spatterCount))return (g._s3AncillaryTemplate=t);
  const wobbles = g._s3Wobble && g._s3WobbleSeed === seed ? g._s3Wobble : (g._s3WobbleSeed = seed, g._s3Wobble = new Map());
  const rays = rayCount ? new Float64Array(rayCount * 10) : EMPTY_F64, sats = satelliteCount ? new Float64Array(satelliteCount * 7) : EMPTY_F64;
  const spats = spatterCount ? new Float64Array(spatterCount * 7) : EMPTY_F64;
  for (let k = 0; k < rayCount; k++) {
    const h1 = paintShapeHash(word, 0, k), h2 = paintShapeHash(word, 1, k), h3 = paintShapeHash(word, 2, k);
    const a = sa > 0 ? dirAng + (h1 - 0.5) * spread : (k + 0.35 + 0.6 * h1) / rayCount * 6.2831 + seed * 6.2831;
    let w = wobbles.get(a);
    if (w === undefined) { w = wobble(a, seed); wobbles.set(a, w); }
    const at=k*6;rays[at]=Math.cos(a);rays[at+1]=Math.sin(a);rays[at+2]=w;rays[at+3]=h1;rays[at+4]=h2;rays[at+5]=h3;
  }
  for (let k = 0; k < satelliteCount; k++) {
    const h1 = paintShapeHash(word, 3, k), h2 = paintShapeHash(word, 4, k), h3 = paintShapeHash(word, 5, k);
    const a = sa > 0 ? dirAng + (h1 - 0.5) * spread : h1 * 6.2831;
    const ux = Math.cos(a), uy = Math.sin(a);
    const nx = ux * 0.68, ny = uy * 0.68 - 0.32; const l = Math.hypot(nx, ny) || 1;
    const at=k*7;sats[at]=h1;sats[at+1]=h2;sats[at+2]=h3;sats[at+3]=ux;sats[at+4]=uy;sats[at+5]=nx/l;sats[at+6]=ny/l;
  }
  for (let k = 0; k < spatterCount; k++) {
    const h1 = paintShapeHash(word, 6, k), h2 = paintShapeHash(word, 7, k), h3 = paintShapeHash(word, 8, k);
    const a = sa > 0 ? dirAng + (h1 - 0.5) * spread * 1.15 : h1 * 6.2831;
    const ux = Math.cos(a), uy = Math.sin(a);
    const nx = ux * 0.75, ny = uy * 0.75 - 0.25; const l = Math.hypot(nx, ny) || 1;
    const at=k*7;spats[at]=h1;spats[at+1]=h2;spats[at+2]=h3;spats[at+3]=ux;spats[at+4]=uy;spats[at+5]=nx/l;spats[at+6]=ny/l;
  }
  const template={seed,sa,dirAng,rayCount,satelliteCount,spatterCount,rays,sats,spats,drips:null};
  if(templates.length>=8)templates.shift();templates.push(template);return (g._s3AncillaryTemplate=template);
}

// Conservative box of every ray (spike and bead) of an unstretched stamp, in
// units of the face radius: the same tip expressions as prepareAncillary, padded
// by more than the widest base (.115) or bead (.072). The pixel-sized bead floor
// is added per face. Kept behind the template's ray values, one box per ray.
function ancillaryRayBoxes(g, tn, rayCount) {
  const seed = f32(g.seed), T = ancillaryTemplate(g, seed, paintShapeSeed(seed), 0, 0, 6.2831, rayCount, 0, 0), rays = T.rays;
  const grow = 0.4 + 0.6 * (1 - ease4(1 - clamp(tn, 0, 1))), spike = 1 - ease3(1 - clamp(tn * 1.4, 0, 1));
  for (let k = 0; k < rayCount; k++) {
    const q = k * 6, b = rayCount * 6 + k * 4, ux = rays[q], uy = rays[q + 1], h2 = rays[q + 4];
    const edge = grow * rays[q + 2], len = (0.04 + 0.16 * h2 * h2 * h2) * spike, side = len * 0.18 * (rays[q + 3] - 0.5);
    const ax = ux * edge * 0.72, ay = uy * edge * 0.72, tx = ux * (edge + len) - uy * side, ty = uy * (edge + len) + ux * side;
    rays[b] = Math.min(ax, tx) - 0.116; rays[b + 1] = Math.max(ax, tx) + 0.116;
    rays[b + 2] = Math.min(ay, ty) - 0.116; rays[b + 3] = Math.max(ay, ty) + 0.116;
  }
  return rays;
}

// Every face of a stamp asks for the same two eased growth values in one tick.
const easeMemo = power => {
  let at = NaN, value = 0;
  return x => x === at ? value : (at = x, value = Math.pow(x, power));
};
const ease4 = easeMemo(4), ease3 = easeMemo(3);

// Box, in the unstretched space the pieces are built in, of every sample that
// cellMayBeVisible can take for the cell centers [x0,x1]x[y0,y1]. A ray, bead
// or satellite whose own box lies outside fails that test for all those cells,
// so it can be dropped before it is built. The inverse stretch is linear on
// each side of the travel axis and leaves the axis fixed: the corner images,
// plus the corners themselves when the axis is crossed, bound the image.
const _cellWindow = new Float64Array(4);
function ancillaryCellWindow(x0, x1, y0, y1, face, sdu, sdv, sa) {
  let a0 = x0, a1 = x1, b0 = y0, b1 = y1;
  if (sa > 0) {
    let ahead = false, behind = false;
    a0 = b0 = Infinity; a1 = b1 = -Infinity;
    for (let c = 0; c < 4; c++) {
      const x = c & 1 ? x1 : x0, y = c & 2 ? y1 : y0, along = x * sdu + y * sdv;
      if (along > 0) ahead = true; else behind = true;
      const delta = along / (along > 0 ? 1 + sa : 1 + 0.25 * sa) - along;
      const sx = x + sdu * delta, sy = y + sdv * delta;
      if (sx < a0) a0 = sx; if (sx > a1) a1 = sx;
      if (sy < b0) b0 = sy; if (sy > b1) b1 = sy;
    }
    if (ahead && behind) {
      if (x0 < a0) a0 = x0; if (x1 > a1) a1 = x1;
      if (y0 < b0) b0 = y0; if (y1 > b1) b1 = y1;
    }
  }
  const margin = 1.5 / Math.max(face.atlas?.ppm || 1, 1) + 1e-6;
  const px = face.cu * 0.5 + margin, py = face.cv * 0.5 + margin;
  _cellWindow[0] = a0 - px; _cellWindow[1] = a1 + px; _cellWindow[2] = b0 - py; _cellWindow[3] = b1 + py;
  return _cellWindow;
}

// cells: optional ancillaryCellWindow. Pieces that cannot touch it are omitted.
function prepareAncillary(g, face, lu, lv, dn, sdu, sdv, sa, tn, dT, contract, cells = null, radius = null) {
  const R = g.R, r2 = R * R - dn * dn;
  if (r2 <= 0 || R <= 0) return null;
  const r = radius ?? Math.sqrt(r2), fall = clamp(r / Math.max(R, 1e-3), 0, 1);
  const kind = g.kind, [rayCount, satelliteCount, spatterCount, dripCount] = counts(kind, contract.shapes);
  if (rayCount + satelliteCount + spatterCount + dripCount === 0) return null;
  let pIdx = 0;
  const wx0 = cells ? cells[0] : -Infinity, wx1 = cells ? cells[1] : Infinity;
  const wy0 = cells ? cells[2] : -Infinity, wy1 = cells ? cells[3] : Infinity;
  const seed = f32(g.seed), word = paintShapeSeed(seed), pixel = 1 / Math.max(face.atlas?.ppm || 1, 1);
  const dirAng = sa > 0 ? Math.atan2(sdv, sdu) : 0;
  const spread = 6.2831 + (2.5 - 6.2831) * clamp(sa * 1.2, 0, 1);
  const big = kind > 1.5 && kind < 3.5;
  const bodyGrow = 0.4 + 0.6 * (1 - ease4(1 - clamp(tn, 0, 1)));
  const T = ancillaryTemplate(g, seed, word, sa, dirAng, spread, rayCount, satelliteCount, spatterCount);

  const tsp = 1 - ease3(1 - clamp(tn * 1.4, 0, 1));
  for (let k = 0; k < rayCount; k++) {
    const q = k * 6, ux = T.rays[q], uy = T.rays[q + 1], edge = r * bodyGrow * T.rays[q + 2];
    const h1 = T.rays[q + 3], h2 = T.rays[q + 4], h3 = T.rays[q + 5];
    // Same edge-spike length as the composed paint shader (adapter.mjs, paint.js).
    const len = r * (0.04 + 0.16 * h2 * h2 * h2) * tsp;
    const wB = r * (0.055 + 0.06 * h3), tipR = Math.max(r * (0.012 + 0.012 * h3), pixel * 0.45);
    const ax = ux * edge * 0.72, ay = uy * edge * 0.72;
    const tipX = ux * (edge + len) - uy * len * 0.18 * (h1 - 0.5);
    const tipY = uy * (edge + len) + ux * len * 0.18 * (h1 - 0.5);
    const rx0 = (ax < tipX ? ax : tipX) - wB, rx1 = (ax > tipX ? ax : tipX) + wB;
    const ry0 = (ay < tipY ? ay : tipY) - wB, ry1 = (ay > tipY ? ay : tipY) + wB;
    if (!(rx0 > wx1 || rx1 < wx0 || ry0 > wy1 || ry1 < wy0)) {
      const p0 = allocPiece(pIdx++);
      p0.type = 0; p0.ax = ax; p0.ay = ay; p0.bx = tipX; p0.by = tipY; p0.ra = wB; p0.rb = tipR;
      p0.minX = rx0; p0.maxX = rx1; p0.minY = ry0; p0.maxY = ry1;
    }
    const headR = tipR * (1.6 + 1.4 * h2);
    if (tipX - headR > wx1 || tipX + headR < wx0 || tipY - headR > wy1 || tipY + headR < wy0) continue;
    const p1 = allocPiece(pIdx++);
    p1.type = 1; p1.x = tipX; p1.y = tipY; p1.radius = headR;
    p1.minX = tipX - headR; p1.maxX = tipX + headR; p1.minY = tipY - headR; p1.maxY = tipY + headR;
  }

  for (let k = 0; k < satelliteCount; k++) {
    const q = k * 7, h2 = T.sats[q + 1], h3 = T.sats[q + 2];
    const tl = 0.28 + 0.95 * h2, land = smoothstep(tl, tl + 0.2, tn);
    if (land <= 0) continue;
    const ux = face.wall ? T.sats[q + 5] : T.sats[q + 3], uy = face.wall ? T.sats[q + 6] : T.sats[q + 4];
    const dist = r * (1.1 + (big ? 1.05 : 0.8) * h2 * h2);
    const rad = r * (0.028 + 0.085 * h3) * fall * (1 - 0.4 * h2) * (big ? 0.8 : 1) * land;
    const el = 1 + (0.5 + 1.6 * sa) * h2;
    const extent = rad * el;
    if (ux * dist - extent > wx1 || ux * dist + extent < wx0 || uy * dist - extent > wy1 || uy * dist + extent < wy0) continue;
    const p2 = allocPiece(pIdx++);
    p2.type = 2; p2.x = ux * dist; p2.y = uy * dist; p2.ux = ux; p2.uy = uy; p2.el = el; p2.radius = rad;
    p2.minX = ux * dist - extent; p2.maxX = ux * dist + extent; p2.minY = uy * dist - extent; p2.maxY = uy * dist + extent;
  }

  for (let k = 0; k < spatterCount; k++) {
    const q = k * 7, h2 = T.spats[q + 1], h3 = T.spats[q + 2];
    if (tn < 0.45 + 0.95 * h2) continue;
    const ux = face.wall ? T.spats[q + 5] : T.spats[q + 3], uy = face.wall ? T.spats[q + 6] : T.spats[q + 4];
    const rad = Math.max(r * (0.011 + 0.02 * h3) * fall, pixel * 0.9), dist = r * (1.3 + 1.2 * h2);
    if (rad <= Math.max(pixel * 1.5, Math.min(face.cu, face.cv) * 0.35)) continue;
    const x = ux * dist, y = uy * dist;
    if (x - rad > wx1 || x + rad < wx0 || y - rad > wy1 || y + rad < wy0) continue;
    const p1 = allocPiece(pIdx++);
    p1.type = 1; p1.x = x; p1.y = y; p1.radius = rad;
    p1.minX = x - rad; p1.maxX = x + rad; p1.minY = y - rad; p1.maxY = y + rad;
  }

  // Network draw rectangles are clipped to owned cells, including drips.
  // Local games draw the full mask without needing drip ownership.
  if (g.netOrderId && face.wall && fall > 0.3 && dripCount > 0) {
    if (!T.drips) {
      const drips = T.drips = new Float64Array(6 * 3);
      for (let k = 0; k < 6; k++) {
        drips[k * 3] = paintShapeHash(word, 9, k);
        drips[k * 3 + 1] = paintShapeHash(word, 10, k);
        drips[k * 3 + 2] = paintShapeHash(word, 11, k);
      }
    }
    const nD = Math.min(6, dripCount + Math.floor(R * 1.2));
    for (let k = 0; k < nD; k++) {
      const h1 = T.drips[k * 3], h2 = T.drips[k * 3 + 1], h3 = T.drips[k * 3 + 2];
      if (k > 1 && h3 < 0.3) continue;
      const x0 = (h1 * 2 - 1) * r * 0.72;
      const c = Math.sqrt(Math.max(1 - (x0 / r) * (x0 / r), 0));
      const yTop = -c * r * 0.7;
      const len = c * r * 0.25 + r * (0.3 + 2.3 * h2 * h2) * fall * dT;
      const w = r * (0.042 + 0.04 * h3) * (0.75 + 0.35 * fall);
      const p3 = allocPiece(pIdx++);
      p3.type = 3; p3.x0 = x0; p3.yTop = yTop; p3.len = len; p3.w = w; p3.h2 = h2; p3.k = k; p3.r = r;
      p3.bulbR = w * (1.2 + 0.35 * h2) * (0.6 + 0.4 * dT);
      p3.minX = x0 - w * 2; p3.maxX = x0 + w * 2; p3.minY = yTop - len - w * 2; p3.maxY = yTop + w * 2;
    }
  }
  // Retain V8 elements capacity while exposing only the current live prefix.
  _ancillaryPieces.length = pIdx;
  if (!pIdx) return null;
  _ancillaryMask.sa = sa; _ancillaryMask.sdu = sdu; _ancillaryMask.sdv = sdv;
  _ancillaryMask.margin = pixel * 1.5; _ancillaryMask.seed = seed; _ancillaryMask.dT = dT;
  return _ancillaryMask;
}

function pointInsideAncillary(mask, x, y, seed, p) {
  let px = x, py = y;
  if (mask.sa > 0 && p.type !== 3) {
    const along = px * mask.sdu + py * mask.sdv;
    const scale = along > 0 ? 1 + mask.sa : 1 + 0.25 * mask.sa;
    const perpX = px - along * mask.sdu, perpY = py - along * mask.sdv;
    const stretchedAlong = along / scale;
    px = perpX + mask.sdu * stretchedAlong; py = perpY + mask.sdv * stretchedAlong;
  }
  const sx = p.type === 3 ? x : px, sy = p.type === 3 ? y : py;
  if (sx < p.minX - mask.margin || sx > p.maxX + mask.margin || sy < p.minY - mask.margin || sy > p.maxY + mask.margin) return false;
  if (p.type === 0 && sdRay(sx, sy, p.ax, p.ay, p.bx, p.by, p.ra, p.rb) < -mask.margin) return true;
  // Keep the signed-distance comparison. Squaring radius - margin changes
  // floating-point rounding at the boundary, including inside/outside decisions.
  if (p.type === 1) {
    const dx = sx - p.x, dy = sy - p.y, rHi = p.radius * (1 + 1e-5) + 1e-8;
    if (!(dx * dx + dy * dy > rHi * rHi) && Math.hypot(dx, dy) - p.radius < -mask.margin) return true;
  }
  if (p.type === 2) {
    let qx = sx - p.x, qy = sy - p.y, along = qx * p.ux + qy * p.uy;
    qx -= p.ux * along * (1 - 1 / p.el); qy -= p.uy * along * (1 - 1 / p.el);
    const rHi = p.radius * (1 + 1e-5) + 1e-8;
    if (!(qx * qx + qy * qy > rHi * rHi) && Math.hypot(qx, qy) - p.radius < -mask.margin) return true;
  }
  if (p.type === 3) {
    let qx = sx - p.x0;
    const qy = sy - p.yTop, margin = mask.margin;
    const bulbR = p.bulbR !== undefined ? p.bulbR : p.w * (1.2 + 0.35 * p.h2) * (0.6 + 0.4 * mask.dT);
    const rHi = bulbR * (1 + 1e-5) + 1e-8;
    const tqy = (qy + p.len - p.w * 0.3) * 0.8;
    if (margin >= 0 && p.w >= 0) {
      const xHi = ((bulbR > p.w ? bulbR : p.w) + p.w * 0.35) * (1 + 1e-5) + 1e-8;
      if (Math.abs(qx) > xHi) return false;
      if ((qy >= -margin || -p.len - qy >= -margin) && Math.abs(tqy) > rHi) return false;
    }
    const ty = clamp(-qy / (p.len > 1e-4 ? p.len : 1e-4), 0, 1);
    qx += Math.sin(qy / p.r * 9 + seed * 20 + p.k * 2.3) * p.w * 0.35 * ty;
    const wt = p.w * (1 + (0.6 - 1) * smoothstep(0.05, 0.85, ty));
    const stream = Math.max(Math.abs(qx) - wt, Math.max(qy, -p.len - qy));
    if (stream < -margin) return true;
    if (!(qx * qx + tqy * tqy > rHi * rHi) && Math.hypot(qx, tqy) - bulbR < -margin) return true;
  }
  return false;
}

// A sub-cell dot can miss every fixed sample. Find a real point of its
// opaque core inside the cell instead. The circle/ellipse and directional
// stretch are affine on each side of the travel axis; minimize their SDF on
// the clipped rectangle edges. The returned witness is also GPU-testable.
const dotWitness = new Float64Array(2);
export function paintDotCellWitness(mask, face, x, y, piece) {
  if (piece.type !== 1 && piece.type !== 2) return null;
  const radius = piece.radius - (mask.margin < piece.radius * 0.5 ? mask.margin : piece.radius * 0.5);
  if (!(radius > 0)) return null;
  const x0 = x - face.cu * 0.5, x1 = x + face.cu * 0.5;
  const y0 = y - face.cv * 0.5, y1 = y + face.cv * 0.5;
  const du = mask.sdu, dv = mask.sdv, stretched = mask.sa > 0;
  const along = piece.x * du + piece.y * dv;
  const scale = stretched ? (along > 0 ? 1 + mask.sa : 1 + mask.sa * 0.25) : 1;
  const cx = piece.x + du * along * (scale - 1), cy = piece.y + dv * along * (scale - 1);
  if (cx >= x0 && cx < x1 && cy >= y0 && cy < y1) {
    dotWitness[0] = cx; dotWitness[1] = cy; return dotWitness;
  }
  const radHi = radius * (1 + 1e-5) + 1e-8, radHiSq = radHi * radHi;
  // These affine factors belong to the piece, not to a rectangle edge. Keep
  // the original division and subtraction order at ownership boundaries.
  const frontInv = stretched ? 1 / (1 + mask.sa) : 1;
  const backInv = stretched ? 1 / (1 + mask.sa * 0.25) : 1;
  const ellipseScale = piece.type === 2 ? 1 / piece.el - 1 : 0;
  for (let side = 0; side < 4; side++) {
    const ax = side === 0 || side === 3 ? x0 : x1, ay = side < 2 ? y0 : y1;
    const bx = side < 2 ? x1 : x0, by = side === 0 || side === 3 ? y0 : y1;
    for (let branch = 0; branch < (stretched ? 2 : 1); branch++) {
      let lo = 0, hi = 1;
      if (stretched) {
        const a = (ax * du + ay * dv) * (branch ? 1 : -1);
        const b = (bx * du + by * dv) * (branch ? 1 : -1);
        if (a < 0 && b < 0) continue;
        if (a < 0) lo = a / (a - b);
        if (b < 0) hi = a / (a - b);
      }
      const invScale = branch ? frontInv : backInv;
      let qx = ax + (bx - ax) * lo, qy = ay + (by - ay) * lo;
      let vx = (bx - ax) * (hi - lo), vy = (by - ay) * (hi - lo);
      let a = qx * du + qy * dv, b = vx * du + vy * dv;
      qx += du * a * (invScale - 1); qy += dv * a * (invScale - 1);
      vx += du * b * (invScale - 1); vy += dv * b * (invScale - 1);
      qx -= piece.x; qy -= piece.y;
      if (piece.type === 2) {
        a = (qx * piece.ux + qy * piece.uy) * ellipseScale;
        b = (vx * piece.ux + vy * piece.uy) * ellipseScale;
        qx += piece.ux * a; qy += piece.uy * a;
        vx += piece.ux * b; vy += piece.uy * b;
      }
      const v2 = vx * vx + vy * vy;
      const t = clamp(-(qx * vx + qy * vy) / (v2 > 1e-30 ? v2 : 1e-30), 0, 1);
      const rx = qx + t * vx, ry = qy + t * vy;
      if (rx * rx + ry * ry > radHiSq || Math.hypot(rx, ry) >= radius) continue;
      const at = lo + t * (hi - lo);
      dotWitness[0] = ax + (bx - ax) * at; dotWitness[1] = ay + (by - ay) * at;
      return dotWitness;
    }
  }
  return null;
}

// The shader-visible rule: the center or one of four interior samples lies
// inside the drawn mask, or a sub-cell dot has a real opaque point in the cell.
function cellHasVisibleInk(mask, face, x, y, piece) {
  const dx = face.cu * 0.32, dy = face.cv * 0.32;
  for (let i = 0; i < 5; i++) {
    const sx = x + (i === 1 || i === 3 ? -dx : i > 1 ? dx : 0);
    const sy = y + (i === 1 || i === 2 ? -dy : i > 2 ? dy : 0);
    if (pointInsideAncillary(mask, sx, sy, mask.seed, piece)) return true;
  }
  return !!paintDotCellWitness(mask, face, x, y, piece);
}

function cellIsSolidlyVisible(mask, face, x, y, piece) {
  if (piece.type === 3) {
    const dx = face.cu * 0.32, dy = face.cv * 0.32;
    if (x + dx < piece.minX || x - dx > piece.maxX || y + dy < piece.minY || y - dy > piece.maxY) return false;
    return cellHasVisibleInk(mask, face, x, y, piece);
  }
  // The padded single-point test rejects nearly every cell cheaply, but its
  // half-cell padding also admits cells with no visible ink. Only its few hits
  // pay for the exact rule, so the score never counts turf that looks unpainted.
  return cellMayBeVisible(mask, face, x, y, piece) && cellHasVisibleInk(mask, face, x, y, piece);
}

function cellMayBeVisible(mask, face, x, y, piece) {
  let sx = x, sy = y;
  if (mask.sa > 0) {
    const along = x * mask.sdu + y * mask.sdv;
    const scale = along > 0 ? 1 + mask.sa : 1 + 0.25 * mask.sa;
    const delta = along / scale - along;
    sx = x + mask.sdu * delta;
    sy = y + mask.sdv * delta;
  }
  const margin = mask.margin, hcu = face.cu * 0.5, hcv = face.cv * 0.5;
  if (piece.type === 1) {
    if (sx + hcu < piece.minX - margin || sx - hcu > piece.maxX + margin || sy + hcv < piece.minY - margin || sy - hcv > piece.maxY + margin) return false;
    const effR = piece.radius - (margin < piece.radius * 0.5 ? margin : piece.radius * 0.5);
    if (!(effR > 0)) return false;
    const cx = piece.x < sx - hcu ? sx - hcu : (piece.x > sx + hcu ? sx + hcu : piece.x);
    const cy = piece.y < sy - hcv ? sy - hcv : (piece.y > sy + hcv ? sy + hcv : piece.y);
    const dx = piece.x - cx, dy = piece.y - cy;
    return dx * dx + dy * dy < effR * effR;
  }
  if (piece.type === 2) {
    if (sx + hcu < piece.minX - margin || sx - hcu > piece.maxX + margin || sy + hcv < piece.minY - margin || sy - hcv > piece.maxY + margin) return false;
    const effR = piece.radius - (margin < piece.radius * 0.5 ? margin : piece.radius * 0.5);
    if (!(effR > 0)) return false;
    let qx = sx - piece.x, qy = sy - piece.y;
    if (Math.abs(qx) <= hcu && Math.abs(qy) <= hcv) return true;
    const along = qx * piece.ux + qy * piece.uy;
    qx -= piece.ux * along * (1 - 1 / piece.el);
    qy -= piece.uy * along * (1 - 1 / piece.el);
    const r = effR + (face.cu + face.cv) * 0.25;
    return qx * qx + qy * qy <= r * r;
  }
  if (piece.type === 0) {
    if (sx + hcu < piece.minX - margin || sx - hcu > piece.maxX + margin || sy + hcv < piece.minY - margin || sy - hcv > piece.maxY + margin) return false;
    return sdRay(sx, sy, piece.ax, piece.ay, piece.bx, piece.by, piece.ra, piece.rb) < (face.cu + face.cv) * 0.12 - margin;
  }
  return false;
}

function ensureOwnershipState(paint) {
  const owners = paint._paintOwnershipOrder;
  if (!(owners instanceof Uint16Array || owners instanceof Uint32Array) || owners.length !== paint.grid.length) {
    paint._paintOwnershipOrder = new Uint16Array(paint.grid.length);
    paint._paintOwnershipSequence = 0;
    paint._paintOrderRecords = [null];
    paint._paintOrderIds = new Map();
  }
  if (!Array.isArray(paint._paintOrderRecords)) paint._paintOrderRecords = [null];
  if (!(paint._paintOrderIds instanceof Map)) paint._paintOrderIds = new Map();
  if (!(paint._paintOrderRunScratch instanceof Float64Array)) paint._paintOrderRunScratch = new Float64Array(64);
  if (!Number.isFinite(paint._paintSimulationAccumulator)) paint._paintSimulationAccumulator = 0;
}

function paintOrderId(paint, order, prepared=false) {
  if(!prepared)ensureOwnershipState(paint);
  const clock = order?.clock ?? order?.tick;
  const validNetworkOrder = order && isPaintOrderClock(clock)
    && typeof order.peer === 'string' && order.peer.length > 0
    && Number.isSafeInteger(order.seq) && order.seq >= 1;
  let key, record;
  if (validNetworkOrder) {
    record = { clock, epoch: typeof order.epoch === 'string' ? order.epoch : '', peer: order.peer, seq: order.seq,
      tie: typeof order.tie === 'string' ? order.tie : '', legacy: order.legacy === true };
    key = JSON.stringify([record.legacy, record.epoch, record.clock, record.peer, record.seq, record.tie]);
    const existing = paint._paintOrderIds.get(key);
    if (existing) return existing;
  } else {
    paint._paintOwnershipSequence = (paint._paintOwnershipSequence + 1) >>> 0;
    if (paint._paintOwnershipSequence === 0) paint._paintOwnershipSequence = 1;
    // Local metadata needs only the wrapping sequence. Keep the stable record
    // index/returned ID, without retaining one object per local stamp. Network
    // metadata and deduplicated receipt identities remain unchanged.
    record = paint._paintOwnershipSequence;
  }
  const id = paint._paintOrderRecords.length;
  // Cells store the local record index, never the network clock. Widen once
  // before publishing the first ID that won't fit, preserving delayed stamps.
  if (id > 0xffff && paint._paintOwnershipOrder instanceof Uint16Array)
    paint._paintOwnershipOrder = new Uint32Array(paint._paintOwnershipOrder);
  paint._paintOrderRecords.push(record);
  // Local stamps always receive a fresh ID; only network orders are deduplicated.
  if (validNetworkOrder) paint._paintOrderIds.set(key, id);
  return id;
}

function paintOrderComesAfter(paint, nextId, previousId) {
  if (nextId === previousId) return true;
  const records = paint._paintOrderRecords;
  const a = records[nextId], b = records[previousId];
  if (!paint._paintOrderIds?.size && typeof a === 'number' && typeof b === 'number') return a > b;
  if (!a) return false;
  if (!b) return true;
  const aLocal = typeof a === 'number' || a.local, bLocal = typeof b === 'number' || b.local;
  if (aLocal || bLocal) {
    if (aLocal && bLocal) return (typeof a === 'number' ? a : a.seq) > (typeof b === 'number' ? b : b.seq);
    return !aLocal;
  }
  if (a.legacy !== b.legacy) return !a.legacy;
  if (a.clock !== b.clock) return paintClockComesAfter(a.clock, b.clock);
  if (a.peer !== b.peer) return a.peer > b.peer;
  if (a.seq !== b.seq) return a.seq > b.seq;
  return a.tie > b.tie;
}

function claimPaintCell(paint, index, value, orderId, orderState = null) {
  if (paint.level?.native && paint.dead[index]) return false;
  const current = orderId || paint._paintCurrentOrder || 0;
  const previous = paint._paintOwnershipOrder[index] || 0;
  if (current && previous === current) return false;
  if (current && previous && !paintOrderComesAfter(paint, current, previous)) return false;
  if (current) paint._paintOwnershipOrder[index] = current;
  paint._workerDirty?.add(index);
  if (orderState) orderState.accepted = true;
  return true;
}

// Face-space (x, y) box of one ancillary piece. Rays, beads and satellites are
// defined in the stretched space pointInsideAncillary maps samples into; drips
// (type 3) are tested unstretched. The stretch map is linear on each side of the
// travel axis, so the images of the box corners under both scales, together
// with the original corners (the axis crossing maps to itself), bound the image.
const _cellBox = new Float64Array(4);
function pieceCellBox(mask, p, pad) {
  let x0 = p.minX, x1 = p.maxX, y0 = p.minY, y1 = p.maxY;
  if (mask.sa > 0 && p.type !== 3) {
    const ux = mask.sdu, uy = mask.sdv, ahead = 1 + mask.sa, behind = 1 + 0.25 * mask.sa;
    for (let c = 0; c < 4; c++) {
      const cx = c & 1 ? p.maxX : p.minX, cy = c & 2 ? p.maxY : p.minY;
      const along = cx * ux + cy * uy, s = (along > 0 ? ahead : behind) - 1;
      const mx = cx + ux * along * s, my = cy + uy * along * s;
      if (mx < x0) x0 = mx; if (mx > x1) x1 = mx;
      if (my < y0) y0 = my; if (my > y1) y1 = my;
    }
  }
  _cellBox[0] = x0 - pad; _cellBox[1] = x1 + pad; _cellBox[2] = y0 - pad; _cellBox[3] = y1 + pad;
  return _cellBox;
}

// A fresh stamp is issued per face. Only the cells in that chart can
// collide, even when several charts share the same local coordinates.
function nextVisitStamp(paint, face) {
  const size = face.nu * face.nv;
  if (!paint._paintVisitStamp || paint._paintVisitStamp.length < size) {
    let capacity = 256;
    while (capacity < size) capacity *= 2;
    paint._paintVisitStamp = new Uint16Array(capacity);
    paint._paintVisitSerial = 0;
  }
  if (++paint._paintVisitSerial > 0xffff) {
    paint._paintVisitStamp.fill(0);
    paint._paintVisitSerial = 1;
  }
  return paint._paintVisitSerial;
}

// Per-cell replay cache (cellCacheSlot / 34-element Float64Array key) removed:
// with wall drips skipped on CPU and 1-point center visibility tests, direct
// evaluation is faster and avoids per-entry cache allocations and comparisons.

// Status bits: 1 cacheable/visited, 2 changed ownership, 4 awarded turf area.
function visitAncillaryCell(paint,g,face,mask,visit,stamp,value,order,index,x,y,piece){
 const cellOffset = index - face.grid;
 const previousOrder=paint._paintOwnershipOrder[index]||0;
 if(previousOrder&&order&&!paintOrderComesAfter(paint,order,previousOrder)){visit[cellOffset]=stamp;return 1;}
 const previous=paint.grid[index];
 if(previous===value&&previousOrder===order){visit[cellOffset]=stamp;return 1;}
 if(!cellIsSolidlyVisible(mask,face,x,y,piece))return 0;
 visit[cellOffset]=stamp;
 if(previous===value){claimPaintCell(paint,index,value,order);return 1;}
 if(!claimPaintCell(paint,index,value,order))return 1;
 paint.grid[index]=value;
 if(paint._inkMark){const cell=index-face.grid,j=Math.floor(cell/face.nu);paint._inkMark(face,cell-j*face.nu,j);}
 if(face.turf&&!paint.dead[index]){
  // Match the direct stamp: judge eligibility does not change personal area.
  if(!paint.turfIgnore?.[index]){if(previous)paint.counts[previous-1]--;paint.counts[g.team]++;}
  return 7;
 }
 return 3;
}

// Native charts are often only a few live cells. Once the body or a later
// stamp owns that whole rectangle, none of its ancillary pieces can write it:
// claimPaintCell rejects the same order and any older order. Inspect the live
// owner/dead arrays for every face, before preparing masks and piece boxes.
// Large charts keep the existing sparse piece walk instead of a full scan.
function nativeAncillaryRectBlocked(paint,face,order,i0,i1,j0,j1,limit=64){
  const count=(i1-i0+1)*(j1-j0+1);
  if(!order||!Number.isSafeInteger(count)||count<1||count>limit)return false;
  const owners=paint._paintOwnershipOrder,dead=paint.dead;
  if(!owners||!dead)return false;
  for(let j=j0;j<=j1;j++){
    const row=face.grid+j*face.nu;
    for(let i=i0;i<=i1;i++){
      const index=row+i;
      if(dead[index])continue;
      const previous=owners[index]||0;
      if(!previous||previous!==order&&paintOrderComesAfter(paint,order,previous))return false;
    }
  }
  return true;
}

const _dripContractCache = new WeakMap();
function dripOnlyContract(contract) {
  let entry = _dripContractCache.get(contract);
  if (!entry || entry.shapes !== contract.shapes) {
    entry = {
      shapes: contract.shapes,
      value: { ...contract, shapes: contract.shapes.map(s => (s ? [0, 0, 0, s[3]] : s)) },
    };
    _dripContractCache.set(contract, entry);
  }
  return entry.value;
}

// Same local K_BOMB stamp as catalogue.burst. Replicated stamps retain
// their original mask caching and order checks.
function isLocalSlam(g) {
  return g.paintOrder > 0 && !g.netOrderId && g.kind === 3 && g.R === 3.74;
}

function claimAncillaryCells(paint, g, tn, dT, contract) {
  const E = g.entries;
  if (g.R <= 0.02 || !Array.isArray(E) || !E.length || g.kind === contract.kind.speck) return 0;
  const sh = counts(g.kind, contract.shapes); if (sh[0] + sh[1] + sh[2] + sh[3] === 0) return 0;
  const settleTn = (sh[1] === 0 && sh[2] === 0) ? 1 : 1.45;
  const value = g.team + 1, order = g.paintOrder || 0, isNative = Boolean(paint.level?.native);
  // Growth records can be reused or acquire extra faces: do not let a stale
  // completion marker silently suppress a newly paintable surface.
  const settledGeometry = E.length === g._ancillaryDoneEntries && g.R === g._ancillaryDoneRadius;
  if (order > 0 && tn >= settleTn && settledGeometry && g._ancillaryAllDone === order && g.age >= g._ancillaryDoneAge && g._ancillaryDoneSeed === g.seed && g._ancillaryDoneKind === g.kind && g._ancillaryDoneTeam === g.team && g._ancillaryDoneDripDur === g.dripDur && g._ancillaryDoneNative === isNative) return 0;
  const floorSettled = order > 0 && tn >= settleTn && E.length === g._ancillaryFloorEntries && g.R === g._ancillaryFloorRadius && g._ancillaryFloorDone === order && g.age >= g._ancillaryFloorDoneAge && g._ancillaryFloorSeed === g.seed && g._ancillaryFloorKind === g.kind && g._ancillaryFloorTeam === g.team && g._ancillaryFloorDripDur === g.dripDur && g._ancillaryFloorNative === isNative;
  const dripOffsets = floorSettled && Array.isArray(g._ancillaryDripOffsets) ? g._ancillaryDripOffsets : null;
  const nextDripOffsets = g.netOrderId && !floorSettled && order > 0 && tn >= settleTn && g.dripDur > 0 && sh[3] > 0 ? [] : null;
  const localSlam = isNative && isLocalSlam(g);
  // For any drip, w <= r * (.042 + .04) * (.75 + .35). The widest
  // point of a stream or bulb still needs to exceed the pixel margin.
  const dripDepth = localSlam && floorSettled ? .0902 * Math.max(1, 1.55 * (.6 + .4 * dT)) : 0;
  const raysOnly = !floorSettled && sh[0] > 0 && sh[1] + sh[2] === 0;
  let rayBoxes = null;
  const activeContract = floorSettled ? dripOnlyContract(contract) : contract;
  const cachedProjection = g.entryStride === 8 && Object.is(g.entryRadius, g.R);
  let claimed = 0, changed = false, dripIdx = 0;
  const entryStride = g.entryStride === 8 ? 8 : 7;
  for (let n = 0; n < E.length; n += entryStride) {
    if (dripOffsets) {
      if (dripIdx >= dripOffsets.length) break;
      n = dripOffsets[dripIdx++];
    }
    const face = E[n], lu = E[n + 1], lv = E[n + 2], dn = E[n + 3], sdu = E[n + 4], sdv = E[n + 5], sa = E[n + 6];
    if (!face?.atlas || dn >= g.R || face.cu <= 0 || face.cv <= 0) continue;
    if (floorSettled && (!face.wall || !g.dripDur)) continue;
    const r = cachedProjection ? E[n + 7] : Math.sqrt(Math.max(0, g.R * g.R - dn * dn));
    if (r <= 0.02) continue;
    const reach = contract.reach[g.kind] || 1;
    const ext = r * (reach + 1.4 * sa);
    const down = g.netOrderId && face.wall && g.dripDur ? r * contract.dripReach : 0;
    let i0 = Math.max(0, Math.floor((lu - ext) / face.cu)), i1 = Math.min(face.nu - 1, Math.floor((lu + ext) / face.cu));
    let j0 = Math.max(0, Math.floor((lv - (ext > down ? ext : down)) / face.cv)), j1 = Math.min(face.nv - 1, Math.floor((lv + ext) / face.cv));
    // The reach above also covers stretch and satellites. A plain stamp has only
    // its few rays: keep the cells near a ray box, usually none of a small chart.
    // Network walls also build drips, with or without a drip time.
    if (raysOnly && sa === 0 && !(g.netOrderId && face.wall)) {
      const B = rayBoxes || (rayBoxes = ancillaryRayBoxes(g, tn, sh[0])), cu = face.cu, cv = face.cv;
      const pad = (cu > cv ? cu : cv) * 0.5 + 2.9 / Math.max(face.atlas.ppm || 1, 1) + 1e-6;
      const x0 = (i0 + 0.5) * cu - lu - pad, x1 = (i1 + 0.5) * cu - lu + pad, y0 = (j0 + 0.5) * cv - lv - pad, y1 = (j1 + 0.5) * cv - lv + pad;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (let b = sh[0] * 6, end = b + sh[0] * 4; b < end; b += 4) {
        const u0 = B[b] * r, u1 = B[b + 1] * r, v0 = B[b + 2] * r, v1 = B[b + 3] * r;
        if (u0 > x1 || u1 < x0 || v0 > y1 || v1 < y0) continue;
        if (u0 < a0) a0 = u0; if (u1 > a1) a1 = u1;
        if (v0 < b0) b0 = v0; if (v1 > b1) b1 = v1;
      }
      if (a1 < a0) continue;
      i0 = Math.max(i0, Math.ceil((a0 - pad + lu) / cu - 0.5)); i1 = Math.min(i1, Math.floor((a1 + pad + lu) / cu - 0.5));
      j0 = Math.max(j0, Math.ceil((b0 - pad + lv) / cv - 0.5)); j1 = Math.min(j1, Math.floor((b1 + pad + lv) / cv - 0.5));
    }
    if (i1 < i0 || j1 < j0) continue;
    if (nextDripOffsets && face.wall && (r / Math.max(g.R, 1e-3)) > 0.3) nextDripOffsets.push(n);
    if (localSlam) {
      if (floorSettled && r * dripDepth + 1e-10 < 1.5 / Math.max(face.atlas.ppm || 1, 1)) continue;
      // Overlapping stamps frequently own even the larger charts.
      if ((i1-i0+1)*(j1-j0+1) > 64 && nativeAncillaryRectBlocked(paint,face,order,i0,i1,j0,j1,4096)) continue;
    }
    if (paint.level?.native && order && nativeAncillaryRectBlocked(paint,face,order,i0,i1,j0,j1)) continue;
    const cellArea = face.cu * face.cv;
    const cells = ancillaryCellWindow((i0 + 0.5) * face.cu - lu, (i1 + 0.5) * face.cu - lu,
      (j0 + 0.5) * face.cv - lv, (j1 + 0.5) * face.cv - lv, face, sdu, sdv, sa);
    const mask = prepareAncillary(g, face, lu, lv, dn, sdu, sdv, sa, tn, dT, activeContract, cells, r);
    if (!mask || !mask.pieces.length) continue;
    // Visit only cells overlapping a piece box. Dot cores use a clamped
    // effective radius plus cell-half padding, so include the full half-cell.
    const stamp = nextVisitStamp(paint, face);
    const visit = paint._paintVisitStamp;
    const cu = face.cu, cv = face.cv, nu = face.nu, fGrid = face.grid, hcu = cu * 0.5, hcv = cv * 0.5;
    const basePad = (cu > cv ? cu : cv) * 0.5 + mask.margin * (1 + (sa > 0 ? sa : 0)) + 1e-9;
    const yLo = -(ext > down ? ext : down);
    for (let n2 = 0; n2 < mask.pieces.length; n2++) {
      const piece = mask.pieces[n2];
      if (floorSettled && piece.type !== 3) continue;
      const box = pieceCellBox(mask, piece, basePad);
      const bi0 = Math.max(i0, Math.ceil((box[0] + lu) / cu - 0.5)), bi1 = Math.min(i1, Math.floor((box[1] + lu) / cu - 0.5));
      const bj0 = Math.max(j0, Math.ceil((box[2] + lv) / cv - 0.5)), bj1 = Math.min(j1, Math.floor((box[3] + lv) / cv - 0.5));
      if (bi1 < bi0 || bj1 < bj0) continue;
      for (let j = bj0; j <= bj1; j++) {
        const y = (j + 0.5) * cv - lv;
        if (y + hcv < yLo || y - hcv > ext) continue;
        const row = fGrid + j * nu;
        for (let i = bi0; i <= bi1; i++) {
          const x = (i + 0.5) * cu - lu;
          if (x + hcu < -ext || x - hcu > ext) continue;
          const idx = row + i;
          if (visit[idx - fGrid] === stamp) continue;
          const status=visitAncillaryCell(paint,g,face,mask,visit,stamp,value,order,idx,x,y,piece);
          if(status&2)changed=true;if(status&4)claimed+=cellArea;
        }
      }
    }
  }
  if (order > 0 && tn >= settleTn) {
    g._ancillaryFloorDone = order;
    g._ancillaryFloorDoneAge = g.age;
    g._ancillaryFloorEntries = E.length;
    g._ancillaryFloorRadius = g.R;
    g._ancillaryFloorSeed = g.seed;
    g._ancillaryFloorKind = g.kind;
    g._ancillaryFloorTeam = g.team;
    g._ancillaryFloorDripDur = g.dripDur;
    g._ancillaryFloorNative = isNative;
    if (!floorSettled) g._ancillaryDripOffsets = nextDripOffsets && nextDripOffsets.length ? nextDripOffsets : null;
    if (dT >= 1 || !g.dripDur || !g._ancillaryDripOffsets) {
      g._ancillaryAllDone = order;
      g._ancillaryDoneAge = g.age;
      g._ancillaryDoneEntries = E.length;
      g._ancillaryDoneRadius = g.R;
      g._ancillaryDoneSeed = g.seed;
      g._ancillaryDoneKind = g.kind;
      g._ancillaryDoneTeam = g.team;
      g._ancillaryDoneDripDur = g.dripDur;
      g._ancillaryDoneNative = isNative;
    }
  }
  if (changed) notePaintMutation(paint, claimed > 0);
  if (claimed > 0 && g.paintOwner && !g.paintOwner.remote) {
    if (g.paintCreditMode === 1) g.paintOwner.addTurfNoSpecial?.(claimed);
    else g.paintOwner.addTurf?.(claimed);
  }
  return claimed;
}

export function installIssue264PaintOwnership(PaintSystem, contract) {
  const proto = PaintSystem?.prototype;
  if (!proto || typeof proto.splat !== 'function' || typeof proto.flush !== 'function' || typeof proto._emitGrowth !== 'function') {
    throw new TypeError('Issue #264 paint ownership requires native splat, flush, and growth methods');
  }
  if (proto[INSTALLED]) return false;
  const nativeSplat = proto.splat, nativeFlush = proto.flush, nativeClear = proto.clear, nativeDispose = proto.dispose;
  const nativeEmitGrowth = proto._emitGrowth;
  // One retained presentation per authoritative stamp, not one quad per face
  // per hidden frame. Growth records and their entry arrays are pooled, so the
  // snapshot must own its entries before a finished record is released/reused.
  proto._emitGrowth = function hiddenAwarePaintGrowth(g, tn, dT, dripOnly, bodyOnly = false) {
    if (!globalThis.document?.hidden || !g.paintOrder) {
      return nativeEmitGrowth.call(this, g, tn, dT, dripOnly, bodyOnly);
    }
    const pending = this._hiddenPaintGrowth || (this._hiddenPaintGrowth = new Map());
    let row = pending.get(g.paintOrder);
    if (!row) {
      row = { g: { ...g, entries: g.entries.slice(), paintOwner: null }, tn, dT, dripOnly, bodyOnly };
      pending.set(g.paintOrder, row);
      this._hiddenPaintInsertions = (this._hiddenPaintInsertions || 0) + 1;
      if (pending.size >= 128 && this._hiddenPaintInsertions >= 64) {
        // Network rendering is already clipped to authoritative owner cells.
        // Only those records may be pruned: local sub-cell visual ink is
        // intentionally retained even if it has never claimed a grid cell.
        // Future growth may re-add a network stamp when it gains a cell.
        const missing = new Set();
        for(const [id,snapshot] of pending)if(snapshot.g.netOrderId)missing.add(id);
        for(let i=0;i<this._paintOwnershipOrder.length&&missing.size;i++)missing.delete(this._paintOwnershipOrder[i]);
        for(const id of missing)pending.delete(id);
        this._hiddenPaintInsertions = 0;
      }

    } else {
      row.tn = tn; row.dT = dT; row.dripOnly = dripOnly; row.bodyOnly = bodyOnly;
    }
    // A final drip-only pass still needs to reconstruct the body which was
    // never submitted while hidden. Emitting the full current mask is safe:
    // chronological replay and the network owner clips preserve later ink.
    row.dripOnly = false;
  };
  proto._resumePaintPresentation = function resumePaintPresentation() {
    if (globalThis.document?.hidden) return;
    const quads = this._hiddenQuads;
    this._hiddenQuads = null;
    if (quads) for (const args of quads) this._pushQuad(...args);
    if (!this._hiddenPaintGrowth?.size) return;
    const pending = this._hiddenPaintGrowth;
    this._hiddenPaintGrowth = null;
    for (const row of pending.values()) nativeEmitGrowth.call(this, row.g, row.tn, row.dT, row.dripOnly, row.bodyOnly);
  };


  proto._paintOrderId = function issue264PaintOrderId(order) { return paintOrderId(this, order); };
  proto._paintOrderComesAfter = function issue264PaintOrderAfter(nextId, previousId) {
    ensureOwnershipState(this);
    return paintOrderComesAfter(this, nextId, previousId);
  };
  proto._preparePaintOwnership=function(){ensureOwnershipState(this);};
  proto._paintClaimPreparedCell=function(index,value,orderId,orderState){
    if(this.level?.native&&this.dead[index])return false;
    const current=orderId||this._paintCurrentOrder||0;
    const owners=this._paintOwnershipOrder;
    const previous=owners[index]||0;
    if(current&&previous===current)return false;
    if(current&&previous&&!paintOrderComesAfter(this,current,previous))return false;
    if(current)owners[index]=current;
    this._workerDirty?.add(index);
    if(orderState)orderState.accepted=true;
    return true;
  };
  proto._paintClaimCell = function issue264ClaimPaintCell(index, value, orderId, orderState) {
    ensureOwnershipState(this);
    return claimPaintCell(this, index, value, orderId, orderState);
  };
  proto._paintOrderRuns = function issue264PaintOrderRuns(face, orderId, u0, u1, v0, v1) {
    ensureOwnershipState(this);
    const padM = (face.atlas.pad - 0.5) / face.atlas.ppm;
    const i0 = Math.max(0, Math.floor(Math.max(0, u0) / face.cu));
    const i1 = Math.min(face.nu - 1, Math.floor(Math.min(face.su, u1) / face.cu));
    const j0 = Math.max(0, Math.floor(Math.max(0, v0) / face.cv));
    const j1 = Math.min(face.nv - 1, Math.floor(Math.min(face.sv, v1) / face.cv));
    let scratch = this._paintOrderRunScratch, runCount = 0;
    // Only rectangles from the immediately preceding row can extend into
    // this row. Their x intervals are sorted; merge with a linear cursor.
    // A reverse scan of all output rectangles is both quadratic and wrong
    // when a newer, already-ended rectangle hides an older continuing one.
    const capacity = Math.max(1, Math.ceil((i1 - i0 + 1) / 2));
    if (!this._paintOrderRunRows || this._paintOrderRunRows[0].length < capacity) {
      this._paintOrderRunRows = [new Uint32Array(capacity), new Uint32Array(capacity)];
    }
    let previous = this._paintOrderRunRows[0], current = this._paintOrderRunRows[1], previousCount = 0;
    for (let j = j0; j <= j1; j++) {
      const row = face.grid + j * face.nu, owners = this._paintOwnershipOrder;
      let i = i0, previousCursor = 0, currentCount = 0;
      while (i <= i1) {
        while (i <= i1 && owners[row + i] !== orderId) i++;
        if (i > i1) break;
        const start = i++;
        while (i <= i1 && owners[row + i] === orderId) i++;
        const end = i - 1;
        let x0 = Math.max(u0, start * face.cu), x1 = Math.min(u1, (end + 1) * face.cu);
        let y0 = Math.max(v0, j * face.cv), y1 = Math.min(v1, (j + 1) * face.cv);
        if (start === 0) x0 = Math.max(u0, -padM);
        if (end === face.nu - 1) x1 = Math.min(u1, face.su + padM);
        if (j === 0) y0 = Math.max(v0, -padM);
        if (j === face.nv - 1) y1 = Math.min(v1, face.sv + padM);
        if (x1 > x0 && y1 > y0) {
          while (previousCursor < previousCount && scratch[previous[previousCursor]] < x0) previousCursor++;
          const prior = previousCursor < previousCount ? previous[previousCursor] : -1;
          if (prior >= 0 && scratch[prior] === x0 && scratch[prior + 1] === x1 && scratch[prior + 3] === y0) {
            scratch[prior + 3] = y1;
            current[currentCount++] = prior;
            continue;
          }
          const offset = runCount * 4;
          if (offset + 4 > scratch.length) {
            const grown = new Float64Array(Math.max(scratch.length * 2, offset + 4));
            grown.set(scratch); this._paintOrderRunScratch = scratch = grown;
          }
          scratch[offset] = x0; scratch[offset + 1] = x1;
          scratch[offset + 2] = y0; scratch[offset + 3] = y1;
          current[currentCount++] = offset;
          runCount++;
        }
      }
      const swap = previous; previous = current; current = swap; previousCount = currentCount;
    }
    return runCount;
  };

  proto.splat = function issue264SplatContext(center, radius, team, opts = {}) {
    if (opts.cosmetic) return nativeSplat.call(this, center, radius, team, opts);
    ensureOwnershipState(this);
    const candidate = opts.claimOwner ?? this._paintNextOwner;
    this._paintNextOwner = null;
    const owner = candidate && !candidate.remote && typeof candidate.addTurf === 'function' ? candidate : null;
    const mode = opts.claimMode === 'no-special' ? 1 : 0;
    const order = paintOrderId(this, opts.__netOrder,true);
    const previousOrder = this._paintCurrentOrder, previousContext = this._paintOwnerContext;
    const ctxDepth = this._paintOwnerDepth || 0, ctxPool = this._paintOwnerPool || (this._paintOwnerPool = []);
    const ctx = ctxPool[ctxDepth] || (ctxPool[ctxDepth] = { owner: null, mode: 0, order: 0, accepted: false });
    let callOpts = opts, pooledOpts = null;
    if ('claimOwner' in opts || 'claimMode' in opts) {
      let extra = false;
      for (const k in opts) {
        if (!Object.hasOwn(opts, k)) continue;
        if (k !== 'claimOwner' && k !== 'claimMode' &&
            k !== 'seed' && k !== 'kind' && k !== 'stretch' && k !== 'stretchAmt' &&
            k !== 'instant' && k !== 'cosmetic' && k !== 'face' && k !== 'footprint' &&
            k !== '__netOrder' && k !== 'kitPaint' && k !== 'normal') {
          extra = true;
          break;
        }
      }
      if (!extra) {
        const optsPool = this._paintCallOptsPool || (this._paintCallOptsPool = []);
        pooledOpts = optsPool[ctxDepth] || (optsPool[ctxDepth] = {
          seed: undefined, kind: undefined, stretch: undefined, stretchAmt: undefined,
          instant: undefined, cosmetic: undefined, face: undefined, footprint: undefined,
          __netOrder: undefined, kitPaint: undefined, normal: undefined,
        });
        pooledOpts.seed = opts.seed;
        pooledOpts.kind = opts.kind;
        pooledOpts.stretch = opts.stretch;
        pooledOpts.stretchAmt = opts.stretchAmt;
        pooledOpts.instant = opts.instant;
        pooledOpts.cosmetic = opts.cosmetic;
        pooledOpts.face = opts.face;
        pooledOpts.footprint = opts.footprint;
        pooledOpts.__netOrder = opts.__netOrder;
        pooledOpts.kitPaint = opts.kitPaint;
        pooledOpts.normal = opts.normal;
        callOpts = pooledOpts;
      } else {
        callOpts = {};
        for (const k in opts) {
          if (Object.hasOwn(opts, k) && k !== 'claimOwner' && k !== 'claimMode') callOpts[k] = opts[k];
        }
      }
    }
    ctx.owner = owner; ctx.mode = mode; ctx.order = order; ctx.accepted = false;
    this._paintOwnerDepth = ctxDepth + 1;
    this._paintCurrentOrder = order;
    this._paintOwnerContext = ctx;
    try { return nativeSplat.call(this, center, radius, team, callOpts); }
    finally {
      if (pooledOpts) {
        pooledOpts.stretch = undefined;
        pooledOpts.footprint = undefined;
        pooledOpts.__netOrder = undefined;
        pooledOpts.kitPaint = undefined;
        pooledOpts.normal = undefined;
      }
      ctx.owner = null; this._paintOwnerDepth = ctxDepth; this._paintCurrentOrder = previousOrder; this._paintOwnerContext = previousContext;
    }
  };

  proto._advanceSplatOwnership = function issue264AdvanceOwnership(g, phase, dripPhase) {
    if (!g || g.kind === contract.kind.speck || g.R <= 0.02) return 0;
    const tn = phase === undefined ? Math.min(3, Math.max(0, g.age / Math.max(g.dur, 1e-6))) : phase;
    const td = g.dripDur ? Math.min(1, g.age / g.dripDur) : 1;
    const dT = dripPhase === undefined ? (g.dripDur ? 1 - Math.pow(1 - td, 2.2) : 1) : dripPhase;
    return claimAncillaryCells(this, g, tn, dT, contract);
  };
  proto._finishSplatOwnership = function issue264FinishOwnership(g) {
    if (!g || g.kind === contract.kind.speck || g.R <= 0.02) return 0;
    return claimAncillaryCells(this, g, 3, 1, contract);
  };
  proto._clearPaintOwnership = function issue264ClearOwnership() {
    if (this._paintOwnershipOrder) this._paintOwnershipOrder.fill(0);
    this._paintOwnershipSequence = 0;
    this._paintOrderRecords = [null];
    this._paintOrderIds?.clear();
    this._paintSimulationAccumulator = 0;
    this._hiddenPaintGrowth = null;
    this._hiddenPaintInsertions = 0;
    this._paintOwnerContext = null;
    this._paintOwnerDepth = 0;
    this._paintCurrentOrder = 0;
  };
  proto.useFixedPaintClock = function issue264UseFixedPaintClock() {
    // A delegated view consumes Worker deltas and never claims cells itself.
    // Advancing its clock does not need an ownership grid.
    if (!Number.isFinite(this._paintSimulationAccumulator)) this._paintSimulationAccumulator = 0;
    this._paintUsesFixedClock = true;
  };
  proto.advanceSimulation = function issue264AdvanceSimulation(elapsed) {
    if (!Number.isFinite(elapsed) || elapsed < 0) throw new RangeError('Invalid paint simulation interval');
    this.useFixedPaintClock();
    this._paintSimulationAccumulator += elapsed;
    let count = 0;
    while (this._paintSimulationAccumulator + EPS >= STEP && count < 240) {
      nativeFlush.call(this, STEP);
      this._paintSimulationAccumulator = Math.max(0, this._paintSimulationAccumulator - STEP);
      count++;
    }
    return count;
  };
  proto.flush = function issue264RenderFlush(dt) {
    this._resumePaintPresentation();
    if (!this._paintUsesFixedClock) return nativeFlush.call(this, dt);
    this._drawQuads();
  };
  const nativeReleaseSplatGrowth = typeof proto._releaseSplatGrowth === 'function' ? proto._releaseSplatGrowth : null;
  if (nativeReleaseSplatGrowth) proto._releaseSplatGrowth = function issue264ReleaseSplatGrowth(g) {
    if (g) {
      g._ancillaryDoneSeed = g._ancillaryFloorSeed = 0;
      g._ancillaryDoneKind = g._ancillaryFloorKind = 0;
      g._ancillaryDoneTeam = g._ancillaryFloorTeam = 0;
      g._ancillaryDoneDripDur = g._ancillaryFloorDripDur = 0;
      g._ancillaryDoneNative = g._ancillaryFloorNative = false;
      g._ancillaryDripOffsets = null;
    }
    return nativeReleaseSplatGrowth.call(this, g);
  };
  if (nativeClear) proto.clear = function issue264Clear(...args) {
    const result = nativeClear.apply(this, args);
    this._clearPaintOwnership();
    return result;
  };
  if (nativeDispose) proto.dispose = function issue264Dispose(...args) {
    const result = nativeDispose.apply(this, args);
    this._clearPaintOwnership();
    this._paintVisitStamp = null;
    this._paintOwnershipOrder = null;
    this._paintOrderRecords = null;
    this._paintOrderIds = null;
    this._paintOrderRunRows = null;
    this._paintCallOptsPool = null;
    this._nativeMaskPool = null;
    this._ancillaryDepth = 0;
    return result;
  };
  Object.defineProperty(proto, INSTALLED, { value: true });
  return true;
}

export { prepareAncillary as preparePaintAncillary };
