// Kelpline's built structure: channel beams round every open deck edge,
// stringers under the ramps, wall piers, copings and plinths. Everything here
// has real thickness so decks and walls read as assembled steel and masonry.
//
// Relief stands at most RELIEF proud of a face (quay fittings over open water
// at most QUAY_RELIEF). That is well inside an actor's own radius, so nothing
// needs a collider: feet, shots and ink still meet the unchanged surfaces.
import * as THREE from 'three';

export const RELIEF = .15, QUAY_RELIEF = .30, GIRDER_DEPTH = .10;
// Weathered red lead, kept well below the saturation of any team ink.
const OXIDE = '#80605a', NAVY = '#43525a', DARK = '#33444a', ZINC = '#8f9d97';
const EPS = .02, STEP = .25;

const within = (r, x, z) => x > r[0] && x < r[1] && z > r[2] && z < r[3];
const rampTop = (r, x, z) => {
  const [x0, x1, z0, z1] = r.rect, t = r.axis === 'x' ? (x - x0) / (x1 - x0) : (z - z0) / (z1 - z0);
  return r.y0 + (r.y1 - r.y0) * t;
};

// What stands just outside an edge at height y: `null` when something meets
// the edge there, otherwise the height of the surface below it.
function openBelow(site, x, z, y) {
  let base = site.waterY;
  for (const f of site.floors) if (within(f.rect, x, z)) {
    if (f.y >= y - .3 && f.bottom < y - .05) return null;
    if (f.y < y) base = Math.max(base, f.y);
  }
  for (const r of site.ramps) if (within(r.rect, x, z)) {
    const top = rampTop(r, x, z);
    if (top >= y - .3 && top - .6 < y) return null;
    if (top < y) base = Math.max(base, top);
  }
  for (const s of site.solids) if (within(s.rect, x, z) && s.y0 < y - .3 && s.y1 > y - .3) return null;
  return base;
}

// The four sides of a rectangle; `u` runs along the side, `n` points outward.
const sides = ([x0, x1, z0, z1]) => [
  { a: z0, b: z1, n: -1, plane: x0, alongX: false }, { a: z0, b: z1, n: 1, plane: x1, alongX: false },
  { a: x0, b: x1, n: -1, plane: z0, alongX: true }, { a: x0, b: x1, n: 1, plane: z1, alongX: true },
];
// A bar from `v0` to `v1` in height standing `out` proud of a side. Only the
// faces that can be seen are built (never the one against the wall): `faces`
// picks from front, top, bottom and the two ends.
const FULL = 'ftbe', BEAM = 'ftb', POST = 'fe', LEDGE = 'fte', PLATE = 'f';
let pending = new Map();
function bar(mat, color, s, u0, u1, v0, v1, out, faces = FULL) {
  const key = `${mat}|${color}`;
  if (!pending.has(key)) pending.set(key, { mat, color, position: [], uv: [], index: [] });
  const g = pending.get(key), d = s.plane + s.n * out, w = s.plane - s.n * EPS;
  const at = (u, v, a) => s.alongX ? [u, v, a] : [a, v, u];
  // Seen from outside, +u runs right on one pair of sides and left on the other.
  const flip = s.alongX ? s.n < 0 : s.n > 0;
  const quad = (pts, uv, mirrored = flip) => {
    const first = g.position.length / 3;
    pts.forEach((p, i) => { g.position.push(...at(...p)); g.uv.push(uv[i][0] / 4, uv[i][1] / 4); });
    for (const t of mirrored ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) g.index.push(first + t);
  };
  if (faces.includes('f')) quad([[u0, v0, d], [u1, v0, d], [u1, v1, d], [u0, v1, d]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
  const depth = [[u0, 0], [u1, 0], [u1, out], [u0, out]], rise = [[0, v0], [out, v0], [out, v1], [0, v1]];
  if (faces.includes('t')) quad([[u0, v1, d], [u1, v1, d], [u1, v1, w], [u0, v1, w]], depth);
  if (faces.includes('b')) quad([[u0, v0, w], [u1, v0, w], [u1, v0, d], [u0, v0, d]], depth);
  if (faces.includes('e')) {
    quad([[u1, v0, d], [u1, v0, w], [u1, v1, w], [u1, v1, d]], rise);
    quad([[u0, v0, w], [u0, v0, d], [u0, v1, d], [u0, v1, w]], rise);
  }
}
// One upright plate with sloping edges, on the same side frame as `bar`.
function slopedPlate(color, s, u0, u1, l0, l1, h0, h1, out) {
  const key = `metal|${color}`;
  if (!pending.has(key)) pending.set(key, { mat: 'metal', color, position: [], uv: [], index: [] });
  const g = pending.get(key), d = s.plane + s.n * out, first = g.position.length / 3;
  for (const [u, v] of [[u0, l0], [u1, l1], [u1, h1], [u0, h0]]) { g.position.push(...(s.alongX ? [u, v, d] : [d, v, u])); g.uv.push(u / 4, v / 4); }
  for (const t of (s.alongX ? s.n < 0 : s.n > 0) ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) g.index.push(first + t);
}
function flushBars(b) {
  for (const s of pending.values()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(s.position, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(s.uv, 2));
    g.setIndex(s.index); g.computeVertexNormals(); b.add(s.mat, g, s.color); g.dispose();
  }
  pending = new Map();
}
const spread = (a, b, pitch) => {
  const n = Math.max(1, Math.round((b - a) / pitch));
  return Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
};

// Consecutive samples of `probe` along a floor's sides. A slope stays one run;
// only a real step (or a gap) starts a new one, whichever way it is scanned.
function edgeRuns(floor, probeAt) {
  const out = [];
  for (const s of sides(floor.rect)) {
    const n = Math.round((s.b - s.a) / STEP), step = (s.b - s.a) / n;
    const probe = u => s.alongX ? probeAt(u, s.plane + s.n * .12) : probeAt(s.plane + s.n * .12, u);
    let run = null;
    for (let i = 0; i < n; i++) {
      const u = s.a + (i + .5) * step, base = probe(u);
      if (base === null) { run = null; continue; }
      if (run && Math.abs(run.last - base) < .5) { run.u1 = u + step / 2; run.last = base; run.low = Math.min(run.low, base); run.high = Math.max(run.high, base); }
      else out.push(run = { ...s, u0: u - step / 2, u1: u + step / 2, last: base, low: base, high: base, probe });
    }
  }
  return out.filter(e => e.u1 - e.u0 > .45);
}
/** Open stretches of a floor edge, with what lies below them. */
export const openEdges = (site, floor) => edgeRuns(floor, (x, z) => {
  const base = openBelow(site, x, z, floor.y);
  return base === null || floor.y - base < .55 ? null : base;
});
// A solid quay whose top joins a thin deck still shows its wall underneath.
const deckAt = (site, x, z, y) => site.floors.find(f => within(f.rect, x, z) && f.bottom > 0 && f.bottom < y - .05 && f.y >= y - .3);
const coveredWalls = (site, floor) => floor.bottom > 0 ? [] : edgeRuns(floor, (x, z) => {
  const deck = deckAt(site, x, z, floor.y), base = deck ? openBelow(site, x, z, deck.bottom) : null;
  return base === null || deck.bottom - base < 1.4 ? null : base;
});

function pier(e, u, base, top, color, bracket) {
  bar('metal', color, e, u - .17, u + .17, base, top, .10, POST);
  bar('metal', DARK, e, u - .20, u + .20, base, base + .34, .125, LEDGE);
  if (bracket) bar('metal', color, e, Math.max(e.u0, u - .36), Math.min(e.u1, u + .36), top - .16, top, .125, 'fbe');
}
const pierRow = (e, ends) => ends || e.u1 - e.u0 < 3 ? [e.u0 + .2, e.u1 - .2] : spread(e.u0 + .2, e.u1 - .2, 4.2);
const baseAt = (e, u) => e.probe(Math.min(Math.max(u, e.u0 + .13), e.u1 - .13)) ?? e.low;

function deckEdge(b, floor, e, color, corners, { printed, web }) {
  const y = floor.y, slab = Math.min(.6, y - floor.bottom), under = y - slab;
  // Flanges turn an open corner; elsewhere they stop at the joining deck.
  const u0 = e.u0 - (corners(e, 0) ? RELIEF - .01 : 0), u1 = e.u1 + (corners(e, 1) ? RELIEF - .01 : 0);
  bar('metal', b.palette.trim, e, u0, u1, y - .11, y - .012, RELIEF - .01);
  if (web) bar('metal', color, e, e.u0, e.u1, under + .1, y - .11, .04, PLATE);
  bar('metal', color, e, u0, u1, under, under + .1, RELIEF - .01);
  if (e.u1 - e.u0 > 1.4) for (const u of spread(e.u0 + .1, e.u1 - .1, 1.9)) bar('metal', color, e, u - .045, u + .045, under + .1, y - .11, .12, POST);
  // A solid quay carries the beam on piers standing on a plinth.
  const wet = e.high <= b.stage.waterY + .01;
  if (!wet && e.high - e.low < .05 && floor.bottom <= e.low + .3 && under - e.high >= .55)
    bar('stone', DARK, e, e.u0, e.u1, e.low, e.low + .24, .07, LEDGE);
  for (const u of pierRow(e, printed)) {
    const base = baseAt(e, u);
    if (floor.bottom <= base + .3 && under - base >= .55) pier(e, u, wet ? base - .5 : base, under, color, !printed);
  }
}
function coveredWall(site, e, color) {
  const mid = (e.u0 + e.u1) / 2, across = e.plane + e.n * .12;
  const deck = e.alongX ? deckAt(site, mid, across, e.top) : deckAt(site, across, mid, e.top);
  if (!deck) return;
  if (e.high - e.low < .05 && e.low > site.waterY + .01) bar('stone', DARK, e, e.u0, e.u1, e.low, e.low + .24, .07, LEDGE);
  for (const u of pierRow(e)) if (deck.bottom - baseAt(e, u) > .9) pier(e, u, baseAt(e, u), deck.bottom, color, true);
}

// Service pipes and tyre fenders on the walls that drop straight into water.
function quayFittings(b, e, y, tyre) {
  const length = e.u1 - e.u0, at = (u, v, d) => e.alongX ? [u, v, e.plane + e.n * d] : [e.plane + e.n * d, v, u];
  if (length < 5) return;
  const turn = e.alongX ? [0, 0, Math.PI / 2] : [Math.PI / 2, 0, 0], mid = (e.u0 + e.u1) / 2;
  if (y > .5) for (const [v, r, d, color] of [[y - .86, .075, .19, ZINC], [y - 1.06, .05, .17, OXIDE]])
    b.cylinder('metal', color, ...at(mid, v, d), r, length - .8, turn);
  for (const u of spread(e.u0 + 2.2, e.u1 - 2.2, 7)) {
    if (y > .5) bar('metal', DARK, e, u - .06, u + .06, y - 1.18, y - .72, .27);
    b.add('rubber', tyre, '#2d3437', at(u + (y > .5 ? 1.1 : 0), y > .5 ? y - 1.45 : y - .95, .10), [1, 1, 1], [0, e.alongX ? 0 : Math.PI / 2, 0]);
  }
}

// Lines of one world grid (a half-turn maps it onto itself), so girders run on
// from deck to deck.
const gridLines = (a, b, pitch) => {
  const out = [];
  for (let k = Math.ceil((a + .3) / pitch); k * pitch <= b - .3; k++) out.push(k * pitch);
  return out;
};
function deckGirders(b, site, floor) {
  if (floor.bottom <= 0 || floor.y - floor.bottom < .3) return;
  const [x0, x1, z0, z1] = floor.rect, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
  if (site.floors.some(f => f !== floor && within(f.rect, cx, cz) && Math.abs(f.y - floor.bottom) < .05 || f !== floor && within(f.rect, cx, cz) && f.y > floor.bottom && f.y < floor.y)) return;
  const y = floor.bottom - GIRDER_DEPTH / 2;
  for (const z of gridLines(z0, z1, 2.6)) b.box('metal', NAVY, cx, y, z, w - .1, GIRDER_DEPTH, .24);
  for (const x of gridLines(x0, x1, 4.4)) b.box('metal', OXIDE, x, y + .012, cz, .18, GIRDER_DEPTH - .024, d - .1);
}

// A straight bar following a slope from (u0, y0) to (u1, y1).
function slopeBar(b, color, alongX, across, width, u0, y0, u1, y1, height) {
  const angle = Math.atan2(y1 - y0, u1 - u0), length = Math.hypot(u1 - u0, y1 - y0), u = (u0 + u1) / 2, y = (y0 + y1) / 2;
  if (alongX) b.add('metal', UNIT, color, [u, y, across], [length, height, width], [0, 0, angle]);
  else b.add('metal', UNIT, color, [across, y, u], [width, height, length], [-angle, 0, 0]);
}
const UNIT = new THREE.BoxGeometry(1, 1, 1);

function rampStringers(b, site, ramp, color) {
  const [x0, x1, z0, z1] = ramp.rect, alongX = ramp.axis === 'x';
  const [a, c] = alongX ? [x0, x1] : [z0, z1], at = u => ramp.y0 + (ramp.y1 - ramp.y0) * (u - a) / (c - a);
  const count = Math.round((c - a) / STEP), step = (c - a) / count;
  for (const s of sides(ramp.rect).filter(e => e.alongX === alongX)) {
    let run = null; const runs = [];
    for (let i = 0; i < count; i++) {
      const u = a + (i + .5) * step, p = s.plane + s.n * .12, top = at(u);
      // Near the foot the floor itself is within the .3 joining band.
      const base = lowSide(site, alongX ? u : p, alongX ? p : u, top);
      if (base === null) { run = null; continue; }
      const piece = { u0: u - step / 2, u1: u + step / 2, base };
      if (run) run.push(piece); else runs.push(run = [piece]);
    }
    for (const run of runs) {
      const u0 = run[0].u0, u1 = run[run.length - 1].u1;
      if (u1 - u0 < .7) continue;
      const out = d => s.plane + s.n * (d - EPS) / 2, wide = RELIEF - .015;
      slopeBar(b, b.palette.trim, alongX, out(wide), wide + EPS, u0, at(u0) - .07, u1, at(u1) - .07, .10);
      // The web tapers into the floor; the lower flange stops where it lands.
      let low = null;
      const flange = () => { if (low && low[1] - low[0] > .3) slopeBar(b, color, alongX, out(wide), wide + EPS, low[0], at(low[0]) - .53, low[1], at(low[1]) - .53, .09); low = null; };
      // Straight stretches (all clear of the floor, or all standing on the same
      // level) become one plate.
      const kind = q => Math.min(at(q.u0), at(q.u1)) - .53 >= q.base ? 'clear' : Math.max(at(q.u0), at(q.u1)) - .53 <= q.base ? q.base.toFixed(3) : NaN;
      const merged = [];
      for (const q of run) {
        const prev = merged[merged.length - 1], k = kind(q);
        if (prev && prev.kind === k) prev.u1 = q.u1; else merged.push({ ...q, kind: k });
      }
      for (const { u0: l, u1: r, base } of merged) {
        const foot = u => Math.min(Math.max(at(u) - .53, base), at(u) - .02);
        slopedPlate(color, s, l, r, foot(l), foot(r), at(l) - .02, at(r) - .02, .08);
        if (Math.min(at(l), at(r)) - .575 > base) { if (low) low[1] = r; else low = [l, r]; } else flange();
      }
      flange();
    }
  }
  // Cross ribs carry the open underside of a suspended ramp.
  if (ramp.solid) return;
  const width = (alongX ? z1 - z0 : x1 - x0) - .12, mid = alongX ? (z0 + z1) / 2 : (x0 + x1) / 2;
  for (const u of spread(a + .7, c - .7, 2)) {
    const under = at(u) - .62, clear = [-.4, 0, .4].every(k => {
      const x = alongX ? u : mid + k * width, z = alongX ? mid + k * width : u;
      return under - surfaceBelow(site, x, z, under, ramp) > 1.1;
    });
    if (clear) slopeBar(b, NAVY, alongX, mid, width, u - .1, at(u - .1) - .63, u + .1, at(u + .1) - .63, .10);
  }
}
const lowSide = (site, x, z, top) => {
  const under = surfaceBelow(site, x, z, top);
  if (top - under < .12) return null;
  // Anything rising to the slope hides its side; a floor just below does not.
  if (site.solids.some(o => within(o.rect, x, z) && o.y0 < top - .3 && o.y1 > top - .3)) return null;
  if (site.floors.some(f => within(f.rect, x, z) && f.y >= top - .06 && f.bottom < top - .05)) return null;
  if (site.ramps.some(r => { const t = within(r.rect, x, z) ? rampTop(r, x, z) : -99; return t >= top - .12 && t - .6 < top; })) return null;
  return under;
};
// Highest walkable surface under `y`; solid ground hides everything below it.
function surfaceBelow(site, x, z, y, skip) {
  let base = site.waterY;
  for (const f of site.floors) if (within(f.rect, x, z) && f.y < y) base = Math.max(base, f.y);
  for (const r of site.ramps) if (r !== skip && within(r.rect, x, z)) { const t = rampTop(r, x, z); if (t < y) base = Math.max(base, t); }
  return base;
}

// Building walls: corner piers, bay piers, a coping that overhangs and a plinth.
function wallStructure(wall, { pier, cap, plinth, bays = null, coping = true }) {
  const { rect, y0, y1 } = wall, top = coping ? y1 - .2 : y1;
  for (const s of sides(rect)) {
    bar('stone', plinth, s, s.a - .08, s.b + .08, y0, y0 + .32, .08, LEDGE);
    if (coping) {
      bar('stone', cap, s, s.a - RELIEF + .01, s.b + RELIEF - .01, y1 - .2, y1 - .012, RELIEF - .01);
      bar('metal', pier, s, s.a - .06, s.b + .06, y1 - .34, y1 - .2, .07, 'fbe');
    }
    for (const [u, k] of [[s.a, 1], [s.b, -1]]) bar('metal', pier, s, Math.min(u - k * .11, u + k * .28), Math.max(u - k * .11, u + k * .28), y0 + .32, top, .11, POST);
    if (!bays || s.b - s.a < 5) continue;
    for (const u of bays(s)) {
      bar('metal', pier, s, u - .15, u + .15, y0 + .32, top, .11, POST);
      bar('metal', pier, s, u - .30, u + .30, top - .34, top - .14, .135, FULL);
    }
  }
}
// Bay piers of the brick warehouse. Its sign, screen and tape share the middle
// of each long face, on the same hand as map3-art.js puts them.
function warehouseBays(wall) {
  const team = wall.id.startsWith('A_') ? 1 : -1;
  return s => {
    const inner = s.n === team, hand = inner ? 1 : -1, mid = (s.a + s.b) / 2;
    return [-2.15, 4.4].map(x => mid - s.n * hand * x);
  };
}
// Sills under the high transoms of the freight sheds, one per existing bay.
function transomSills(b, wall) {
  const s = sides(wall.rect), h = wall.y1 - wall.y0;
  for (const side of s.filter(e => e.b - e.a > 12)) {
    const n = 5, pitch = (side.b - side.a - .24) / n, mid = (side.a + side.b) / 2;
    for (let i = 0; i < n; i++) {
      const u = mid + (i + .5 - n / 2) * pitch;
      bar('metal', ZINC, side, u - pitch / 2 + .3, u + pitch / 2 - .3, wall.y0 + h - 1.28, wall.y0 + h - 1.17, .14);
    }
  }
}

// ISO frame: corner posts and rails stand proud of the corrugated sides.
function containerFrame(b, o) {
  for (const s of sides(o.rect)) {
    for (const [v0, v1] of [[o.y0, o.y0 + .16], [o.y1 - .16, o.y1 - .012]]) bar('metal', NAVY, s, s.a - .06, s.b + .06, v0, v1, .06);
    for (const [u, k] of [[s.a, 1], [s.b, -1]]) bar('metal', NAVY, s, Math.min(u - k * .07, u + k * .15), Math.max(u - k * .07, u + k * .15), o.y0, o.y1 - .012, .07, 'fte');
  }
}

function octagonFrame(b, wall, { color, skip = [], cap = .2, drop = 0 }) {
  const { center: [cx, cz], radius } = wall.shape, apothem = radius * Math.cos(Math.PI / 8), half = radius * Math.sin(Math.PI / 8);
  for (let i = 0; i < 8; i++) {
    const yaw = i * Math.PI / 4, dx = Math.sin(yaw), dz = Math.cos(yaw), y1 = wall.y1 - (i % 2 ? drop : 0);
    const face = (mat, col, v0, v1, out) => b.box(mat, col, cx + (apothem + (out - EPS) / 2) * dx, (v0 + v1) / 2, cz + (apothem + (out - EPS) / 2) * dz,
      2 * (half + out * Math.tan(Math.PI / 8)), v1 - v0, out + EPS, yaw);
    if (!skip.includes(i)) {
      face('metal', b.palette.trim, y1 - .13, y1 - .012, RELIEF - .01);
      face('metal', color, y1 - .13 - cap, y1 - .13, .10);
    }
    const a = yaw + Math.PI / 8, r = radius - .02, x = cx + r * Math.sin(a), z = cz + r * Math.cos(a);
    b.box('metal', color, x, (wall.y0 + y1 - .13) / 2, z, .34, y1 - .13 - wall.y0, .24, a);
  }
}

/** The two diagonal ramps onto the island: channel stringers on both sides. */
function islandRampStringers(b, wall) {
  const { center: [cx, cz], radius, yLow, yTop, dir, run, width } = wall.shape;
  const l = Math.hypot(...dir), dx = dir[0] / l, dz = dir[1] / l, start = radius * Math.cos(Math.PI / 8);
  const q = new THREE.Quaternion(), m = new THREE.Matrix4(), pitch = Math.atan2(yLow - yTop, run), length = Math.hypot(run, yTop - yLow);
  const f = new THREE.Vector3(dx * Math.cos(pitch), Math.sin(pitch), dz * Math.cos(pitch)), side = new THREE.Vector3(-dz, 0, dx);
  m.makeBasis(side, new THREE.Vector3().crossVectors(f, side), f); q.setFromRotationMatrix(m);
  for (const n of [-1, 1]) for (const [color, out, down, h] of [[b.palette.trim, .13, .09, .12], [OXIDE, .08, .32, .36], [OXIDE, .13, .53, .09]]) {
    const lateral = n * (width / 2 + (out - EPS) / 2), t = start + run / 2;
    b.add('metal', UNIT, color, [cx + dx * t + side.x * lateral, (yLow + yTop) / 2 - down, cz + dz * t + side.z * lateral], [out + EPS, h, length], q);
  }
}

/** The terrain records that decide which edges are open. */
export function kelplineSite(layout) {
  const play = layout.map3Playable;
  return { floors: play.floors.filter(f => !f.shape), ramps: play.ramps, waterY: layout.map3.waterY,
    solids: [...layout.map3Architecture.walls.filter(w => !w.shape), ...(layout.map3Obstacles || layout.map3.obstacles)] };
}

export function drawKelplineStructure(b, layout) {
  const play = layout.map3Playable, walls = layout.map3Architecture.walls, site = kelplineSite(layout);
  const floors = play.floors.filter(f => !f.shape && f.material !== 'grate');
  const relief = (id, run) => b.scope(`${id}:structure`, 'kelpline-relief', () => { run(); flushBars(b); });
  const passenger = /boarding|departure|high_gantry|concourse_approach/;
  const tyre = new THREE.TorusGeometry(.30, .10, 5, 9);
  try {
    for (const floor of floors) relief(floor.id, () => {
      const edges = openEdges(site, floor), color = passenger.test(floor.id) ? OXIDE : NAVY;
      const corners = (e, end) => {
        const u = end ? e.u1 : e.u0, limit = end ? e.b : e.a;
        if (Math.abs(u - limit) > .01) return false;
        // The side round the corner must be open right up to it as well.
        return edges.some(o => o.alongX !== e.alongX && Math.abs(o.plane - u) < .01 && o.n === (end ? 1 : -1)
          && (e.n > 0 ? Math.abs(o.u1 - e.plane) : Math.abs(o.u0 - e.plane)) < .01);
      };
      for (const e of edges) deckEdge(b, floor, e, color, corners,
        { printed: /departure_terrace$/.test(floor.id), web: e.alongX || !/_high_gantry$/.test(floor.id) });
      for (const e of coveredWalls(site, floor)) coveredWall(site, { ...e, top: floor.y }, color);
      deckGirders(b, site, floor);
    });
    for (const floor of floors) b.scope(`${floor.id}:quay-fittings`, 'kelpline-quay-relief', () => {
      if (floor.bottom > b.stage.waterY || floor.y > 2.5) return;
      for (const e of openEdges(site, floor)) if (e.high <= b.stage.waterY + .01) quayFittings(b, e, floor.y, tyre);
      flushBars(b);
    });
    for (const ramp of play.ramps) relief(ramp.id, () =>
      rampStringers(b, site, ramp, /boarding|gantry|departure|main_descent|concourse/.test(ramp.id) ? OXIDE : NAVY));
    for (const wall of walls) relief(wall.id, () => {
      if (/_gantry_warehouse_side$/.test(wall.id)) wallStructure(wall, { pier: DARK, cap: '#d9ddd3', plinth: '#8c908c', bays: warehouseBays(wall) });
      else if (/_concourse_approach_facade$/.test(wall.id)) wallStructure(wall, { pier: OXIDE, cap: '#d9ddd3', plinth: DARK });
      else if (/_cargo_warehouse_(side|return)$/.test(wall.id)) {
        wallStructure(wall, { pier: NAVY, cap: DARK, plinth: '#8c908c' }); transomSills(b, wall);
      } else if (/_terminal_ground_wall_|_service_kiosk_pier$/.test(wall.id)) wallStructure(wall, { pier: NAVY, plinth: DARK, coping: false });
      else if (wall.shape?.kind === 'octagon') octagonFrame(b, wall, wall.walkable ? { color: OXIDE, skip: [3, 7], cap: .26 } : { color: NAVY, cap: .12, drop: .1 });
      else if (wall.shape?.kind === 'octramp') islandRampStringers(b, wall);
    });
    for (const o of layout.map3Obstacles || layout.map3.obstacles) if (/_(gantry_cargo|quay_cargo|cargo_stack)$/.test(o.id))
      relief(o.id, () => containerFrame(b, o));
  } finally { tyre.dispose(); pending = new Map(); }
}
