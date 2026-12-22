// INKWAVE — wardrobe cuts: turns the shared garment builders of character-outfit.js into ten different silhouettes
// (hem length and width, long / layered sleeves, collars, hood, front closures, shorts fit, base layers, sock height,
// shoe construction). Colours and prints stay in the cloth shader; the cut list is wardrobe-cuts.js.
//
// Everything is authored in the native rest pose like the base outfit. Cuts that only reshape an existing part push it
// through a warp (positions + normals by the warp's Jacobian), so folds, harness grooves and skin weights are kept.
import * as THREE from 'three';
import { CS, MC, PART } from './character-mats.js';
import * as K from './character-geo.js';
import * as O from './character-outfit.js';
import { sstep, gauss, lerp, clamp, pos, n1, replay } from './character-outfit.js';
import { wardrobeCut } from './wardrobe-cuts.js';

const V3 = THREE.Vector3, TAU = Math.PI * 2;
const cl = (part, cls, param = 0) => [part, cls, param];

// ---- warp plumbing ---------------------------------------------------------------------------------------------------
/** Copy of g with positions through f and normals through the cofactor of f's Jacobian. */
function warpGeometry(g, f) {
  const P = g.attributes.position, N = g.attributes.normal, h = 1e-4;
  const out = new THREE.BufferGeometry(), np = new Float32Array(P.count * 3), nn = new Float32Array(P.count * 3);
  const p = new V3(), a = new V3(), b = new V3(), J = [new V3(), new V3(), new V3()], n = new V3();
  for (let i = 0; i < P.count; i++) {
    p.fromBufferAttribute(P, i);
    f(a.copy(p)).toArray(np, i * 3);
    for (let c = 0; c < 3; c++) {
      a.copy(p); a.setComponent(c, p.getComponent(c) + h); f(a);
      b.copy(p); b.setComponent(c, p.getComponent(c) - h); f(b);
      J[c].subVectors(a, b);
    }
    n.fromBufferAttribute(N, i);
    a.crossVectors(J[1], J[2]).multiplyScalar(n.x).addScaledVector(b.crossVectors(J[2], J[0]), n.y).addScaledVector(b.crossVectors(J[0], J[1]), n.z);
    a.normalize().toArray(nn, i * 3);
  }
  out.setAttribute('position', new THREE.BufferAttribute(np, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
  if (g.attributes.uv) out.setAttribute('uv', g.attributes.uv);
  if (g.index) out.setIndex(g.index);
  return out;
}
/** A Builder stand-in: warps every part (f) and lets `edit` rewrite or drop it; weights keep the unwarped position. */
function through(B, f, edit = null) {
  return {
    add(g, o) {
      if (edit) { o = edit({ ...o }); if (!o) return this; }
      if (!f) { B.add(g, o); return this; }
      const P = g.attributes.position, rest = new V3(), w = o.weights;
      B.add(warpGeometry(g, f), { ...o, weights: w ? (p, i) => w(rest.fromBufferAttribute(P, i), i) : undefined });
      return this;
    },
  };
}
const partOf = (o) => (Array.isArray(o.v3) ? o.v3[0] : -1);

// ---- tee body --------------------------------------------------------------------------------------------------------
/** The hem warp: lower and wider below the ribs; a blouson gathers back in above its band. */
function hemWarp({ drop = 0, wide = 0, band = false }) {
  return (p) => {
    if (p.y >= 0.86) return p;
    const y = p.y, u = clamp((0.8 - y) / (0.8 - 0.694), 0, 1.3), z0 = O.ttZ(y);
    let s = 1 + wide * sstep(0.86, 0.72, y);
    if (band) s += 0.05 * gauss(y - 0.728, 0.022) - (wide + 0.005) * sstep(0.716, 0.694, y);
    p.x *= s;
    p.z = z0 + (p.z - z0) * (p.z > z0 ? s : 1 + (s - 1) * 0.45);     // the tank rests on the back: grow less there
    p.y = y - drop * u * Math.sqrt(u);
    return p;
  };
}
/** Point on the finished tee surface (folds + warp) at ring angle al, height y, h above the cloth. */
function onTee(al, y, h, res, warp, out = new V3()) {
  O.teeBase(al, y, out);
  const n = O.teeNormal(out.x, out.z, y, new V3());
  out.addScaledVector(n, O.teeFold(out, res.fold, res.micro) + h);
  const fk = Math.max(0, Math.cos(al)); out.y -= O.neckDip(y, fk * fk);
  return warp(out);
}
const bodyWeights = (p) => { const w = O.teeWeights(p); const e = w[w.length - 1]; if (e && (e[0] === 'hemF' || e[0] === 'hemB') && p.y > 0.8) w.pop(); return w; };
/** A cloth panel lying on the tee: al0…al1 by y0…y1, h thick with a turned edge. */
function teePanel(B, res, warp, [al0, al1, y0, y1], h, nu, nv, ex, v3, shape = null) {
  const rows = [], rest = [];
  for (let j = -1; j <= nv + 1; j++) {
    const row = [];
    for (let i = -1; i <= nu + 1; i++) {
      const u = clamp(i / nu, 0, 1), v = clamp(j / nv, 0, 1), edge = i < 0 || j < 0 || i > nu || j > nv;
      const [du, dv] = shape ? shape(u, v) : [0, 0];
      const al = lerp(al0, al1, u) + du, y = lerp(y0, y1, v) + dv;
      row.push(onTee(al, y, edge ? -0.0006 : h, res, warp)); rest.push(new V3(O.teeBase(al, y, new V3()).x, y, O.teeBase(al, y, new V3()).z));
    }
    rows.push(row);
  }
  const g = K.gridGeo(rows, { wrapU: false, outward: (p, o) => o.set(0, p.y, O.ttZ(p.y)), uv: (i, j) => [clamp((i - 1) / nu, 0, 1), clamp((j - 1) / nv, 0, 1)] });
  B.add(g, { ex, uv: true, v3, weights: (p, i) => bodyWeights(rest[i]) });
}

// ---- sleeves ---------------------------------------------------------------------------------------------------------
/**
 * One-piece sleeve along the whole arm: hidden inside the shoulder lobe at the top like the short sleeve, bunched at
 * the elbow, bloused over a gathered cuff. `under` = a fitted layer that only appears below the short sleeve.
 */
function addArmSleeve(B, lv, s, { end, loose = 0.002, under = false }) {
  const res = O.bodyRes(lv), A = O.armSpec(s), sx = A.sx, fr = {}, c0 = new V3();
  const nTh = Math.max(8, Math.round(res.sleeve[0] * (under ? 0.8 : 1)));
  const s0 = under ? 0.05 : O.SLEEVE.s0, sEnd = A.sW * end, L = sEnd - s0;
  const nS = Math.max(5, Math.round(res.sleeve[1] * (0.55 + L / 0.26)));
  const seed = s === 'L' ? 3 : 8, long = end > 0.6;
  const radius = (th, x) => {
    const [a, b] = A.sec(th, Math.max(x, 0.0)), arm = Math.hypot(a, b);
    if (under) return arm + 0.0034 + 0.0009 * res.fold * Math.sin(x / 0.017 * TAU + 1.4 * n1(th * 1.4, seed)) * sstep(0.1, 0.16, x) * sstep(sEnd, sEnd - 0.02, x);
    const c = Math.cos(th), inner = pos(-c);
    // shoulder tube → loose forearm; the arm's own section pushes through where it is fuller
    let r = Math.max(arm + 0.0056, lerp(0.0478 + loose * sstep(0.03, 0.12, x), long ? 0.0375 + loose : 0.0478 + loose, sstep(0.09, A.sE + 0.06, x)));
    if (x < 0.03) r = Math.min(r, 0.0478);
    let D = -0.0035 * inner ** 4 * sstep(0, 0.04, x) * sstep(A.sE, A.sE - 0.06, x);
    D += 0.0022 * gauss(x - 0.06, 0.03) * inner ** 3 * Math.sin(x / 0.02 * TAU + 1.3);
    D += 0.0015 * gauss(x - 0.045, 0.035) * (gauss(th - 2.25, 0.2) + gauss(th - 4.05, 0.2));
    if (long) {
      D += 0.0021 * gauss(x - A.sE, 0.036) * Math.sin(x / 0.019 * TAU + 1.5 * n1(th * 1.5, seed)) * (0.55 + 0.45 * Math.sin(th));    // elbow bunching
      D += (0.0016 + 0.0034 * sstep(0.85, 0.93, end)) * gauss(x - (sEnd - 0.036), 0.02) * (0.8 + 0.2 * Math.sin(th * 5 + seed));           // blousing over the cuff
    } else D += 0.0014 * sstep(sEnd - 0.05, sEnd, x) * Math.sin(th * 5 + 0.8 * n1(th * 2, 11));                                     // hem ripple
    r += D * res.fold;
    if (long) r = lerp(r, arm + 0.0048, sstep(sEnd - 0.026, sEnd - 0.016, x));                                                     // gathered rib cuff
    return r;
  };
  const ringPt = (x, th, off) => {
    A.path.at(x, fr);
    const r = radius(th, x) + off;
    const p = fr.C.clone().addScaledVector(fr.l, r * Math.cos(th)).addScaledVector(fr.f, r * 0.97 * Math.sin(th));
    const lr = under ? 0 : O.LOBE_R(p.y);
    if (lr > 0) {
      O.lobeCenter(p.y, sx, c0);
      const dx = p.x - c0.x, dz = p.z - c0.z, rr = Math.hypot(dx, dz), base = r - 0.004;
      const lim = lr + Math.min(0, O.teeFold(p, res.fold, res.micro)) - 0.0016;
      const inside = x < 0.04 || Math.hypot(fr.C.x + fr.l.x * base * Math.cos(th) - c0.x, fr.C.z + fr.f.z * base * Math.sin(th) - c0.z) < lr + 0.0006;
      if (inside && x < 0.1 && rr > lim) { const k = Math.max(0, lim) / rr; p.x = c0.x + dx * k; p.z = c0.z + dz * k; }
    }
    return p;
  };
  const xs = K.densitySamples(nS, s0, sEnd, (x) => 1 + (under ? 0 : 1.2 * gauss(x - 0.035, 0.02)) + 1.3 * gauss(x - A.sE, 0.035) + 1.6 * gauss(x - sEnd + 0.01, 0.018));
  const rows = [], sv = [], ring = (x, off) => Array.from({ length: nTh }, (_, i) => ringPt(x, (i / nTh) * TAU, off));
  for (const x of xs) { rows.push(ring(x, 0)); sv.push(x); }
  for (const [dx, off] of [[0.0012, -0.0006], [0.0018, -0.0022], [0.0004, -0.0034], [-0.009, -0.0036]]) { rows.push(ring(sEnd + dx, off)); sv.push(sEnd + Math.abs(dx) * 0.4); }
  const cAt = (p, o) => { const k = clamp((A.sh.y - p.y) / Math.max(1e-6, A.sh.y - A.wr.y), 0, 1) * A.sW; A.path.at(k, fr); o.copy(fr.C); };
  A.path.at(s0 - 0.004, fr);
  const g = K.gridGeo(rows, { wrapU: true, poles: under ? {} : { start: fr.C.clone() }, outward: cAt, uv: (i, j) => [i / nTh, sv[j] - s0], poleUv: { start: [0, 0] } });
  const uv = g.attributes.uv;
  B.add(g, {
    ex: under ? CS.sock : CS.shirt, uv: true, v3: under ? cl(PART.hem, MC.jersey) : cl(PART.sleeve, MC.jersey, L),
    weights: (p, i) => {
      const x = uv.getY(i) + s0, k = under ? 1 : sstep(0.02, 0.065, x);
      const w = k < 1 ? O.teeWeights(p) : []; for (const e of w) e[1] *= 1 - k;
      const f = sstep(A.sE - 0.018, A.sE + 0.022, x);
      w.push(['uArm' + s, k * (1 - f)], ['fArm' + s, k * f]);
      return w;
    },
  });
}

// ---- collars ---------------------------------------------------------------------------------------------------------
const NECK_Y = 1.001, neckWeights = () => [['chest', 0.86], ['neck', 0.14]];
/** Closed band standing on the neckline; prof(al) → [[out, up], …] from the inside bottom over the top to the outside. */
function neckBand(B, res, nC, prof, ex, v3) {
  const cols = [];
  const zc = O.ttZ(NECK_Y);
  for (let i = 0; i < nC; i++) {
    const al = (i / nC) * TAU, b = onTee(al, NECK_Y, 0, res, (p) => p), o = new V3(b.x, 0, b.z - zc).normalize();
    cols.push(prof(Math.atan2(Math.sin(al), Math.cos(al))).map(([u, v]) => b.clone().addScaledVector(o, u).add(new V3(0, v, 0))));
  }
  const n = cols[0].length, rows = Array.from({ length: n }, (_, j) => cols.map((c) => c[j]));
  B.add(K.gridGeo(rows, { wrapU: true, outward: (p, o) => o.set(0, p.y - 0.01, zc), uv: (i, j) => [i / nC, j / (n - 1)] }), { ex, uv: true, v3, weights: neckWeights });
}
function addStandCollar(B, lv) {
  const res = O.bodyRes(lv), nC = Math.max(16, res.collar[0]);
  neckBand(B, res, nC, (a) => {
    const gap = gauss(a, 0.2), h = 0.0265 - 0.011 * gap, t = 0.0021, l = 0.05;           // open V at the zip
    return [[-t, -0.004], [-t - h * l, h * 0.5], [-t - h * l + gap * 0.006, h - t], [-h * l + gap * 0.006, h], [t - h * l + gap * 0.008, h - t], [t + 0.0012, h * 0.45], [t + 0.001, 0.0006], [0, -0.004]];
  }, CS.team, cl(PART.collar, MC.rib));
}
/** Camp collar: a low stand with a leaf folded over it, long points either side of the front opening. */
function addCampCollar(B, lv, warp) {
  const res = O.bodyRes(lv), nC = Math.max(20, res.collar[0] + 4), nL = lv >= 3 ? 6 : 3, zc = O.ttZ(NECK_Y);
  const as = []; const open = 0.13;                                          // columns run from one point round the back to the other
  for (let i = 0; i <= nC; i++) { const u = i / nC, d = u * 2 - 1; as.push(Math.PI + (Math.PI - open) * Math.sign(d) * (1 - (1 - Math.abs(d)) ** 1.25)); }
  const cols = as.map((al) => {
    const a = Math.abs(Math.atan2(Math.sin(al), Math.cos(al)));
    const b = onTee(al, NECK_Y, 0, res, warp), o = new V3(b.x, 0, b.z - zc).normalize();
    const at = (u, v) => b.clone().addScaledVector(o, u).add(new V3(0, v, 0));
    const up = 0.0135 * sstep(0.05, 0.5, a) + 0.003, len = 0.022 + 0.022 * gauss(a - 0.24, 0.24), slip = 0.16 * gauss(a - 0.2, 0.2) * Math.sign(Math.atan2(Math.sin(al), Math.cos(al)));
    const col = [at(-0.002, -0.004), at(-0.003, up * 0.6), at(-0.002, up), at(0.0015, up + 0.0016), at(0.005, up * 0.72)];
    for (let j = 1; j <= nL; j++) { const v = j / nL; col.push(onTee(al + slip * v, NECK_Y - 0.004 - len * v, lerp(0.0062, 0.0036, v), res, warp)); }
    col.push(onTee(al + slip, NECK_Y - 0.004 - len - 0.0006, 0.0016, res, warp), onTee(al + slip, NECK_Y - 0.003 - len, -0.0004, res, warp));
    return col;
  });
  const n = cols[0].length, rows = Array.from({ length: n }, (_, j) => cols.map((c) => c[j]));
  B.add(K.gridGeo(rows, { wrapU: false, outward: (p, o) => o.set(0, p.y - 0.012, zc), uv: (i, j) => [i / nC, j / (n - 1)] }), { ex: CS.shirt, uv: true, v3: cl(PART.hem, MC.twill), weights: (p) => { const w = bodyWeights(p), k = sstep(0.985, 1.004, p.y); for (const e of w) e[1] *= 1 - k; w.push(['chest', 0.86 * k], ['neck', 0.14 * k]); return w; } });
}
/** Hood worn down: a rolled opening around the neck and a pouch slumped on the upper back above the tank. */
function addHood(B, lv) {
  const res = O.bodyRes(lv), hi = lv >= 3, nU = hi ? 40 : lv >= 1 ? 20 : 12, nV = hi ? 16 : 8, zc = O.ttZ(NECK_Y);
  const rows = [];
  for (let j = 0; j < nV; j++) {
    const ps = (j / nV) * TAU, cp = Math.cos(ps), sp = Math.sin(ps), row = [];
    for (let i = 0; i <= nU; i++) {
      const f = (i / nU) * 2 - 1, al = Math.PI + f * 2.86, back = Math.cos(f * Math.PI / 2) ** 1.1;      // f 0 = back of the neck
      const b = onTee(al, 0.994, 0, res, (p) => p), o = new V3(b.x, 0, b.z - zc).normalize();
      const w = lerp(0.0052, 0.0235, back), h = lerp(0.0062, 0.0215, back);
      const drop = 0.012 * back * pos(-sp) * pos(cp + 0.3);                                               // the pouch sags outward
      const crease = 1 + 0.07 * res.fold * Math.sin(ps * 3 + f * 5) * back;
      row.push(b.clone().addScaledVector(o, w * 0.75 + w * cp * crease).add(new V3(0, 0.004 + 0.008 * back + h * sp * crease - drop, 0)));
    }
    rows.push(row);
  }
  rows.push(rows[0].map((p) => p.clone()));
  const mid = Array.from({ length: nU + 1 }, (_, i) => rows.slice(0, nV).reduce((a, r) => a.add(r[i]), new V3()).multiplyScalar(1 / nV));
  B.add(K.gridGeo(rows, { wrapU: false, outward: (p, o) => { let bd = 1e9; for (const m of mid) { const d = m.distanceToSquared(p); if (d < bd) { bd = d; o.copy(m); } } }, uv: (i, j) => [i / nU, j / nV] }),
    { ex: CS.shirt, uv: true, v3: cl(PART.hem, MC.jersey), weights: () => [['chest', 0.93], ['neck', 0.07]] });
  if (lv >= 1) for (const sx of [1, -1]) {                                                                // hood cords
    const at = (y, a, h) => onTee(sx * a, y, h, res, (p) => p);
    const sw = K.sweep([at(0.992, 0.34, 0.004), at(0.972, 0.33, 0.0042), at(0.94, 0.27, 0.0038), at(0.918, 0.26, 0.0034)], { seg: hi ? 12 : 5, radial: hi ? 7 : 4, capSteps: 2, radius: () => 0.0021, outward: (P, o) => o.set(0, 0, 1) });
    const len = sw.curve.getLength(), tA = sw.t, cA = sw.cs;
    B.add(sw.geo, { ex: CS.lace, uv: (i) => [tA[i] * len, cA[i]], v3: cl(PART.cord, MC.lace), weights: (p) => bodyWeights(p) });
  }
}

// ---- closures, pockets, blouson band -----------------------------------------------------------------------------------
function addFront(B, lv, warp, kind) {
  const res = O.bodyRes(lv), hi = lv >= 3;
  teePanel(B, res, warp, [-0.115, 0.115, 0.6965, 0.988], 0.0019, 2, hi ? 22 : 10, CS.shirt, cl(PART.hem, MC.twill));
  if (lv < 1) return;
  if (kind === 'zip') { teePanel(B, res, warp, [-0.036, 0.036, 0.699, 0.985], 0.0031, 1, hi ? 22 : 10, CS.metal, cl(PART.none, MC.metal)); return; }
  for (const y of [0.968, 0.927, 0.845, 0.8, 0.755, 0.715]) {
    const c = onTee(0, y, 0.0022, res, warp), n = O.teeNormal(0, O.teeBase(0, y, new V3()).z, y, new V3());
    const b = K.superEllipsoid(0.0047, 0.0047, 0.0014, 0.7, 1, hi ? 10 : 6, 4); b.lookAt(n); b.translate(c.x, c.y, c.z);
    const w = bodyWeights(new V3(0, y, O.teeBase(0, y, new V3()).z)); B.add(b, { ex: CS.white, v3: cl(PART.none, MC.plastic), weights: () => w.map((e) => e.slice()) });
  }
}
function addPockets(B, lv, warp) {
  const res = O.bodyRes(lv), hi = lv >= 3; if (lv < 1) return;
  for (const sx of [1, -1]) {
    const a = 0.3 * sx, b = 1.0 * sx;
    teePanel(B, res, warp, [a, b, 0.702, 0.748], 0.0042, hi ? 8 : 4, hi ? 6 : 3, CS.shirt, cl(PART.hem, MC.twill));
    teePanel(B, res, warp, [a - 0.03 * sx, b + 0.03 * sx, 0.734, 0.756], 0.0068, hi ? 8 : 4, 2, CS.trim, cl(PART.hem, MC.twill));
  }
}
function addBlousonBand(B, lv, warp) {
  const res = O.bodyRes(lv), n = res.tee[0], rows = [], rest = [];
  const ring = Array.from({ length: n }, (_, i) => O.teeBase((i / n) * TAU, 0.695, new V3()));
  for (const [dy, off] of [[0.012, -0.004], [0.003, 0.0004], [0.0, 0.0022], [-0.012, 0.0026], [-0.022, 0.0016], [-0.0245, -0.0006], [-0.022, -0.003], [-0.004, -0.0046]]) {
    rows.push(ring.map((r, i) => { const p = warp(r.clone()), al = (i / n) * TAU; p.x += Math.sin(al) * off; p.z += Math.cos(al) * off; p.y += dy; rest.push(r); return p; }));
  }
  B.add(K.gridGeo(rows, { wrapU: true, outward: (p, o) => o.set(0, p.y, O.ttZ(0.7)), uv: (i, j) => [i / n, j / 7] }), { ex: CS.trim, uv: true, v3: cl(PART.collar, MC.rib), weights: (p, i) => O.teeWeights(rest[Math.floor(i / (n + 1)) * n + (i % (n + 1)) % n]) });
}

// ---- legs ------------------------------------------------------------------------------------------------------------
/** Shorts leg fit: k = radius factor at the hem, d = how much further the hem reaches down. */
function shortsWarp(k, d) {
  const c = new V3(), top = O.SHX.yc, hem = O.SHX.yHem;
  return (p) => {
    if (p.y >= top) return p;
    const y = p.y, u = clamp((top - y) / (top - hem), 0, 1.2), sx = p.x >= 0 ? 1 : -1, s = lerp(1, k, sstep(0, 0.6, u));
    O.shLegC(y, sx, c);
    p.x = c.x + (p.x - c.x) * s; p.z = c.z + (p.z - c.z) * s + (k < 1 ? 0.0045 * sstep(0, 0.6, u) : 0); p.y = y - d * u * Math.sqrt(u);
    return p;
  };
}
/** Fitted base layer from under the shorts down the leg (same section and weights as the skin, a knit thicker). */
function addTights(B, lv, reach, sock = O.SOCK.top) {
  const [nTh, nS] = O.bodyRes(lv).leg;
  for (const s of ['L', 'R']) {
    const Lg = O.legSpec2(s), fr = {}, s0 = 0.085; let s1 = lerp(0.17, Lg.sA - 0.02, reach);
    // coarse tiers: skin and tights sample the leg at different heights, so the layer needs room for both chords
    const off0 = [0.0062, 0.005, 0.0046, 0.0021, 0.0021][lv];
    if (lv < 3) for (let x = Lg.sK; x < s1; x += 0.002) { Lg.path.at(x, fr); if (fr.C.y < sock - 0.002) { s1 = x; break; } }
    const ss = K.densitySamples(Math.max(6, Math.round(nS * (s1 - s0) / 0.5)), s0, s1, (x) => 1 + 1.4 * gauss(x - Lg.sK, 0.04) + 1.2 * gauss(x - s1, 0.012));
    const ring = (x, off) => { Lg.path.at(x, fr); return Array.from({ length: nTh }, (_, i) => { const th = (i / nTh) * TAU, [a, b] = Lg.sec(th, x), r = Math.hypot(a, b) || 1e-6, k = (r + off) / r; return fr.C.clone().addScaledVector(fr.l, a * k).addScaledVector(fr.f, b * k); }); };
    // tucked into the sock where the two overlap (the sock sits 2.4 mm off the skin)
    const tuck = (x) => { Lg.path.at(x, fr); return sstep(sock + 0.004, sock + 0.001, fr.C.y); };
    const rows = ss.map((x) => ring(x, lerp(off0 + 0.0006 * sstep(s1 - 0.014, s1 - 0.01, x), 0.0004, lv < 3 ? 0 : tuck(x)))), sv = ss.slice();
    for (const [dx, off] of [[0.0008, 0.0016], [0.0008, 0.0002], [-0.006, -0.0004]]) { rows.push(ring(s1 + dx, off)); sv.push(s1); }
    const cen = ss.map((x) => { Lg.path.at(x, fr); return fr.C.clone(); });
    const g = K.gridGeo(rows, { wrapU: true, outward: (p, o) => { let bd = 1e9; for (const c of cen) { const d = c.distanceToSquared(p); if (d < bd) { bd = d; o.copy(c); } } }, uv: (i, j) => [i / nTh, sv[j]] });
    const uv = g.attributes.uv;
    B.add(g, {
      ex: CS.strap, uv: true, v3: cl(PART.none, MC.jersey),
      weights: (p, i) => {
        const x = uv.getY(i), front = pos(Math.sin(uv.getX(i) * TAU)), wt = O.thighW(x);
        const wS = sstep(Lg.sK - lerp(0.016, 0.026, front), Lg.sK + lerp(0.016, 0.03, front), x);
        return [['hips', 1 - wt], ['thigh' + s, wt * (1 - wS)], ['shin' + s, wt * wS]];
      },
    });
  }
}

const LEG_FIT = { short: [1, 0], bike: [0.83, 0.012], long: [1.06, 0.052], cargo: [1.05, 0.034] };

/** Every garment of outfit `outfit` at body level `level`. */
export function addWardrobe(B, level, outfit) {
  const lv = clamp(level | 0, 0, 4), cut = wardrobeCut(outfit), hem = cut.hem || {}, warp = hemWarp(hem), drop = hem.drop || 0;
  const tee = through(B, warp, (o) => { if (partOf(o) === PART.tee) o.v3 = cl(PART.tee, MC.jersey, O.TEE_HEM - drop); return o; });
  O.addTeeParts(tee, lv, { crew: !cut.collar, sleeves: !cut.sleeve });
  if (cut.sleeve) for (const s of ['L', 'R']) addArmSleeve(B, lv, s, cut.sleeve);
  if (cut.under) for (const s of ['L', 'R']) addArmSleeve(B, lv, s, { ...cut.under, under: true });
  if (cut.collar === 'camp') addCampCollar(B, lv, (p) => p);
  else if (cut.collar === 'stand') addStandCollar(B, lv);
  else if (cut.collar === 'hood') addHood(B, lv);
  if (cut.front) addFront(B, lv, warp, cut.front);
  if (cut.pockets) addPockets(B, lv, warp);
  if (hem.band) addBlousonBand(B, lv, warp);
  replay(through(B, warp), 'harness|' + lv, (R) => O.addHarness(R, lv));
  const [k, d] = LEG_FIT[cut.legs] || LEG_FIT.short, cuffed = cut.legs === 'short';
  const shorts = through(B, shortsWarp(k, d), (o) => {
    if (partOf(o) === PART.cuff && !cuffed && o.ex === CS.team) o.ex = CS.shorts;                       // plain hem
    if ((partOf(o) === PART.cord || o.ex === CS.metal) && (drop > 0.008 || hem.band)) return null;   // cords stay under a long or gathered hem
    return o;
  });
  replay(shorts, 'shorts|' + lv, (R) => O.addShorts(R, lv));
  if (cut.tights) addTights(B, lv, cut.tights, cut.sock);
  const sock = cut.sock ?? O.SOCK.top;
  replay(B, 'socks' + sock + '|' + lv, (R) => O.addSocks(R, lv, sock));
  O.addShoes(B, lv, cut.shoe);
  replay(B, 'tank|' + lv, (R) => O.addTank(R, lv));
}
