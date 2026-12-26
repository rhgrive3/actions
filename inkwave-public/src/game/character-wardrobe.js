// INKWAVE wardrobe assembly. Each named garment and shoe is constructed
// separately in the native bind pose. Existing rigs, shorts and accessories
// continue through the original save-preserving body and fit paths.
import * as THREE from 'three';
import { CS, MC, PART } from './character-mats.js';
import * as K from './character-geo.js';
import * as O from './character-outfit.js';
import { sstep, gauss, lerp, clamp, pos, replay } from './character-outfit.js';
import { WARDROBE_CUTS, wardrobeCut } from './wardrobe-cuts.js';
import { addAppleRinger } from './retail-apple-ringer.js';
import { addCoralBloomAloha } from './retail-coral-aloha.js';
import { addZekkoBaseballLS, addWhiteLayeredLS, addNavyStripedLS, addDuskwaveTee } from './retail-knit-cuts.js';
import { addDarkSplashShirt } from './retail-dark-splash.js';
import { addDustcloudHoodie, addNinetiesNylon } from './retail-outerwear.js';
import { addBarrelfishBaseballUni } from './retail-barrelfish.js';
import { attachNamedShoes, namedShoeRecipe } from './character-named-shoes.js';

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

// The mapping is deliberately in the saved numeric outfit order.
const GARMENTS = Object.freeze([
  addAppleRinger, addCoralBloomAloha, addZekkoBaseballLS, addWhiteLayeredLS, addNavyStripedLS,
  addDarkSplashShirt, addDustcloudHoodie, addDuskwaveTee, addBarrelfishBaseballUni, addNinetiesNylon,
]);

/** Each named outer garment uses its own authored pattern; lower base gear and saves remain intact. */
export function addWardrobe(B, level, outfit) {
  const lv = clamp(level | 0, 0, 4), cut = wardrobeCut(outfit);
  const slot = WARDROBE_CUTS.indexOf(cut), hem = cut.hem || {}, warp = hemWarp(hem), drop = hem.drop || 0;
  GARMENTS[slot](B, lv);
  replay(through(B, warp), 'harness|' + lv, (R) => O.addHarness(R, lv));
  const [k, d] = LEG_FIT[cut.legs] || LEG_FIT.short, cuffed = cut.legs === 'short';
  const shorts = through(B, shortsWarp(k, d), (o) => {
    if (partOf(o) === PART.cuff && !cuffed && o.ex === CS.team) o.ex = CS.shorts;                       // plain hem
    if ((partOf(o) === PART.cord || o.ex === CS.metal) && (drop > 0.008 || hem.band || slot === 4)) return null;   // cords stay under a long or gathered hem
    return o;
  });
  replay(shorts, 'shorts|' + lv, (R) => O.addShorts(R, lv));
  if (cut.tights) addTights(B, lv, cut.tights, cut.sock);
  const sock = cut.sock ?? O.SOCK.top;
  replay(B, 'socks' + sock + '|' + lv, (R) => O.addSocks(R, lv, sock));
  attachNamedShoes(B, namedShoeRecipe(lv, outfit));
  replay(B, 'tank|' + lv, (R) => O.addTank(R, lv));
}
