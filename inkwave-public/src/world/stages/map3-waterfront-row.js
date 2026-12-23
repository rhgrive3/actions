// The off-limits building row across the water from each MAP3 arena.
// Tidewater gets a harbour terrace of narrow pitched townhouses; Kelpline gets
// freight sheds, a harbour office and a silo store. Broad walls stay quiet and
// openings are flat quads, so the varied skyline costs less than the repeated
// office blocks it replaces. Static scenery only: no colliders, no lights.
import * as THREE from 'three';

const UV_SCALE = 1 / 4; // stone grain repeats every 4 WU, joints every 2 WU

// Collects flat polygons per material/colour; each pair becomes one art part.
class Sheets {
  constructor() { this.sets = new Map(); }
  poly(material, color, points, uvs) {
    const key = `${material}|${color}`;
    if (!this.sets.has(key)) this.sets.set(key, { material, color, position: [], uv: [], index: [] });
    const s = this.sets.get(key), first = s.position.length / 3;
    points.forEach((p, i) => { s.position.push(...p); s.uv.push(...uvs[i]); });
    for (let i = 1; i < points.length - 1; i++) s.index.push(first, first + i, first + i + 1);
  }
  flush(b) {
    for (const s of this.sets.values()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(s.position, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(s.uv, 2));
      g.setIndex(s.index); g.computeVertexNormals(); // polygons never share vertices
      b.add(s.material, g, s.color); g.dispose();
    }
  }
}

// A vertical wall plane: u runs right as seen from outside, v is world height,
// d is relief toward the viewer. [nx, nz] is the outward normal.
function wallFrame(sheets, ox, oz, nx, nz) {
  const at = (u, v, d = 0) => [ox + u * nz + d * nx, v, oz - u * nx + d * nz];
  const poly = (material, color, pts, d) =>
    sheets.poly(material, color, pts.map(([u, v]) => at(u, v, d)), pts.map(([u, v]) => [u * UV_SCALE, v * UV_SCALE]));
  const rect = (material, color, u, v0, w, h, d) =>
    poly(material, color, [[u - w / 2, v0], [u + w / 2, v0], [u + w / 2, v0 + h], [u - w / 2, v0 + h]], d);
  return { at, poly, rect };
}

// Awning sloping out from the wall, with a short straight valance.
function awning(sheets, f, color, u, v, w, reach = 1.1) {
  const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
  sheets.poly('canopy', color, [f.at(u - w / 2, v - .55, reach), f.at(u + w / 2, v - .55, reach),
    f.at(u + w / 2, v, .1), f.at(u - w / 2, v, .1)], uv);
  f.rect('canopy', color, u, v - .82, w, .27, reach);
}

const GLASS = '#3d5a63';
const TOWNHOUSES = [
  // Width share, storeys, roof, wall and roof colour, optional shutters/awning.
  [{ w: .38, n: 3, gable: true, wall: '#e6d3b1', roof: '#a9604a', shutter: '#4f807b' },
    { w: .62, n: 2, wall: '#d9a184', roof: '#8f5344', awning: '#e9dcc0' }],
  [{ w: .55, n: 3, wall: '#e9e0cb', roof: '#56716f', awning: '#c8674d' },
    { w: .45, n: 4, gable: true, wall: '#8fb0a6', roof: '#4a6664' }],
  [{ w: .33, n: 2, wall: '#e0bd83', roof: '#a9604a', awning: '#3f7f78' },
    { w: .34, n: 3, gable: true, wall: '#efe5d0', roof: '#8f5344', shutter: '#b0674c' },
    { w: .33, n: 2, wall: '#cfd6c6', roof: '#56716f' }],
];
const TRIM = '#f3ead6', PLINTH = '#8d8373';

function townhouse(b, sheets, sign, x, top, z, width, depthX, spec) {
  const storey = 3.1, eaves = top + .9 + spec.n * storey, frontX = x - sign * depthX / 2;
  const f = wallFrame(sheets, frontX, z, -sign, 0);
  b.box('stone', spec.wall, x, (top + eaves) / 2, z, depthX, eaves - top, width);
  f.rect('stone', PLINTH, 0, top, width, .7, .05);
  f.rect('stone', TRIM, 0, top + .55 + storey, width, .22, .07);
  // Pitched roof. A gable faces the water; the others run along the terrace.
  const rise = spec.gable ? width * .42 : 2.5, over = .32, h = width / 2 + over;
  const far = sign * (depthX + over), near = -sign * over;
  const P = (dx, y, dz) => [frontX + dx, y, z + dz], uv = [[0, 0], [2, 0], [2, 2], [0, 2]];
  const slab = pts => sheets.poly('canopy', spec.roof, pts, uv);
  if (spec.gable) {
    const low = eaves - rise * over / (width / 2), ridge = eaves + rise;
    for (const s of [-1, 1]) {
      const pts = [P(near, low, s * h), P(far, low, s * h), P(far, ridge, 0), P(near, ridge, 0)];
      slab(s * sign > 0 ? pts : pts.reverse());
    }
    for (const nx of [-sign, sign]) {
      const g = nx === -sign ? f : wallFrame(sheets, x + sign * depthX / 2, z, sign, 0);
      g.poly('stone', spec.wall, [[-width / 2, eaves], [width / 2, eaves], [0, ridge]], 0);
    }
    f.rect('metal', GLASS, 0, eaves + rise * .2, .9, 1.05, .08);
  } else {
    const ridge = eaves + rise, mid = sign * depthX / 2;
    const front = [P(near, eaves - .12, -h), P(near, eaves - .12, h), P(mid, ridge, h), P(mid, ridge, -h)];
    const back = [P(far, eaves - .12, -h), P(far, eaves - .12, h), P(mid, ridge, h), P(mid, ridge, -h)];
    slab(sign > 0 ? front : front.reverse()); slab(sign > 0 ? back.reverse() : back);
    for (const nz of [-1, 1]) wallFrame(sheets, x, z + nz * width / 2, 0, nz)
      .poly('stone', spec.wall, [[-depthX / 2, eaves], [depthX / 2, eaves], [0, ridge]], 0);
    b.box('stone', PLINTH, x - sign * 1.6, ridge + .1, z + sign * width * .28, 1.0, 2.2, 1.3);
  }
  // Upper windows: one pale surround, one pane, one glazing bar.
  const bays = Math.max(2, Math.round(width / 3)), pitch = width / bays;
  for (let n = 1; n < spec.n; n++) for (let i = 0; i < bays; i++) {
    const u = (i + .5 - bays / 2) * pitch, v = top + 1.35 + n * storey;
    f.rect('stone', TRIM, u, v - .15, 1.4, 1.95, .05);
    f.rect('metal', GLASS, u, v, 1.1, 1.65, .10);
    f.rect('stone', TRIM, u, v, .10, 1.65, .14);
    if (spec.shutter) for (const s of [-1, 1]) f.rect('wood', spec.shutter, u + s * .98, v, .52, 1.65, .09);
  }
  // Ground floor: a shopfront under an awning, or a door between arched lights.
  if (spec.awning) {
    const w = width - 1.6;
    f.rect('stone', TRIM, 0, top + .5, w + .4, 2.55, .06);
    f.rect('metal', GLASS, 0, top + .75, w, 2.1, .11);
    for (let i = 1; i < bays; i++) f.rect('stone', TRIM, (i / bays - .5) * w, top + .75, .14, 2.1, .15);
    awning(sheets, f, spec.awning, 0, top + 3.35, w + .5);
  } else for (let i = 0; i < bays; i++) {
    const u = (i + .5 - bays / 2) * pitch, door = i === bays >> 1, v0 = top + (door ? .05 : 1.1);
    const arch = r => [[u - r, v0], [u + r, v0], [u + r, top + 2.35], [u + r * .7, top + 2.35 + r * .7],
      [u, top + 2.35 + r], [u - r * .7, top + 2.35 + r * .7], [u - r, top + 2.35]];
    f.poly('stone', TRIM, arch(.82), .08);
    f.poly(door ? 'wood' : 'metal', door ? spec.shutter || '#7b5a44' : GLASS, arch(.62), .13);
  }
}

// Kelpline: wide sheds with large doors, so the row reads as a working port.
function freightShed(b, sheets, sign, x, top, z, width, depthX, { wall, band, roof }) {
  const eaves = top + 7.2, rise = 2.6, frontX = x - sign * depthX / 2;
  const f = wallFrame(sheets, frontX, z, -sign, 0), half = width / 2;
  b.box('metal', wall, x, (top + eaves) / 2, z, depthX, eaves - top, width);
  const over = .4, near = -sign * over, far = sign * (depthX + over);
  const P = (dx, y, dz) => [frontX + dx, y, z + dz], ridge = eaves + rise;
  for (const s of [-1, 1]) {
    const pts = [P(near, eaves - .1, s * (half + over)), P(far, eaves - .1, s * (half + over)), P(far, ridge, 0), P(near, ridge, 0)];
    sheets.poly('metal', roof, s * sign > 0 ? pts : pts.reverse(), [[0, 0], [3, 0], [3, 2], [0, 2]]);
  }
  for (const nx of [-sign, sign]) wallFrame(sheets, nx === -sign ? frontX : x + sign * depthX / 2, z, nx, 0)
    .poly('metal', wall, [[-half, eaves], [half, eaves], [0, ridge]], 0);
  f.rect('metal', band, 0, eaves - 1.25, width, .95, .05);
  f.rect('stone', '#8f958f', 0, top, width, .8, .05);
  for (const u of [-half * .62, 0, half * .62]) {
    f.rect('metal', '#33484f', u, top, 4.3, 4.7, .08);
    f.rect('metal', '#8fa0a1', u, top, 3.8, 4.4, .13);
    for (let k = 1; k < 5; k++) f.rect('metal', '#5f7378', u, top + k * .88, 3.8, .09, .17);
  }
  // Louvred ridge vent in the gable.
  f.rect('metal', '#33484f', 0, eaves + .45, 2.6, 1.0, .06);
  for (let k = 0; k < 3; k++) f.rect('metal', '#8fa0a1', 0, eaves + .6 + k * .3, 2.4, .10, .10);
}

function harbourOffice(b, sheets, sign, x, top, z, width, depthX, { wall, accent, dark }) {
  const height = 10.6, frontX = x - sign * depthX / 2, f = wallFrame(sheets, frontX, z, -sign, 0);
  b.box('stone', wall, x, top + height / 2, z, depthX, height, width);
  b.box('metal', dark, x, top + height + .15, z, depthX + .6, .3, width + .6);
  f.rect('metal', dark, 0, top, width - 2, 2.6, .06);
  f.rect('metal', accent, 0, top + 2.85, width, .5, .08);
  for (let n = 0; n < 2; n++) {
    const v = top + 4.4 + n * 3.1;
    f.rect('metal', GLASS, 0, v, width - 1.6, 1.6, .07);
    for (let i = 1; i < 6; i++) f.rect('stone', wall, (i / 6 - .5) * (width - 1.6), v, .2, 1.6, .12);
    f.rect('metal', dark, 0, v - .22, width - 1.2, .16, .14);
    for (const nz of [-1, 1]) wallFrame(sheets, x, z + nz * width / 2, 0, nz)
      .rect('metal', GLASS, 0, v, depthX - 3, 1.6, .07);
  }
  // Glazed harbourmaster's lookout, offset so the roofline is not symmetrical.
  const lz = z + sign * width * .24, ly = top + height + .3, lx = x - sign * 2;
  b.box('stone', wall, lx, ly + .5, lz, 5, 1.0, 5.4);
  b.box('metal', GLASS, lx, ly + 1.8, lz, 4.7, 1.6, 5.1);
  b.box('metal', accent, lx, ly + 2.8, lz, 6, .4, 6.4);
  b.box('metal', dark, lx + sign * 1.2, ly + 5, lz, .16, 4.2, .16);
  b.box('metal', dark, lx + sign * 1.2, ly + 5.9, lz, .12, .12, 2.2);
}

function siloStore(b, sheets, sign, x, top, z, width, depthX, { wall, accent, dark }) {
  const frontX = x - sign * depthX / 2, f = wallFrame(sheets, frontX, z, -sign, 0);
  b.box('stone', wall, x, top + 2.3, z, depthX, 4.6, width);
  b.box('metal', dark, x, top + 4.72, z, depthX + .4, .24, width + .4);
  f.rect('metal', '#33484f', -width * .22, top, 4.4, 3.4, .06);
  f.rect('metal', '#8fa0a1', -width * .22, top, 3.9, 3.1, .11);
  f.rect('metal', GLASS, width * .24, top + 1.7, 5.2, 1.3, .06);
  const r = width / 6 - .15;
  for (const i of [-1, 0, 1]) {
    const cz = z + i * width / 3;
    b.cylinder('stone', wall, x, top + 9.1, cz, r, 8.6);
    b.cylinder('metal', accent, x, top + 12.5, cz, r + .05, .8);
    b.cylinder('metal', dark, x, top + 13.52, cz, r + .12, .24);
  }
  // Conveyor gallery ties the three silo heads into one machine.
  b.box('metal', accent, x, top + 14.5, z, 2.2, 1.7, width * .86);
  b.box('metal', dark, x, top + 15.45, z, 2.6, .2, width * .86 + .4);
}

/** One side of the row. `front` is |x| of the facades; `sign` picks the bank. */
export function drawWaterfrontRow(b, sign, front, top) {
  const p = b.palette, tide = b.stage.id === 'tidewater', depthX = 11;
  const x = sign * (front + depthX / 2);
  for (let i = 0; i < 6; i++) {
    // One set per building: the production build sorts parts into culling
    // regions by their centre, so a part must not span the whole quay.
    const sheets = new Sheets();
    const z = sign * (-65 + i * 25), width = 17 + i % 2 * 3;
    if (tide) {
      let edge = -width / 2;
      for (const spec of TOWNHOUSES[i % 3]) {
        const w = width * spec.w;
        townhouse(b, sheets, sign, x, top, z + sign * (edge + w / 2), w, depthX, spec);
        edge += w;
      }
    } else {
      const colors = { wall: p.stone, accent: p.accent, dark: p.dark };
      if (i % 3 === 0) freightShed(b, sheets, sign, x, top, z, width, depthX,
        i ? { wall: '#6f9793', band: p.warm, roof: '#4c636b' } : { wall: '#b06a50', band: '#e0d2ae', roof: '#5d4a47' });
      else if (i % 3 === 1) harbourOffice(b, sheets, sign, x, top, z, width, depthX, colors);
      else siloStore(b, sheets, sign, x, top, z, width, depthX, colors);
    }
    sheets.flush(b);
  }
}
