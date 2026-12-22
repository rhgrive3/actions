// Kelpline's off-limits freight: stacked containers on the outer quay and one
// feeder ship moored past each spawn. Real cargo gives the grey terminal its
// colour. Static scenery only: no colliders, no lights, nothing in the arena.
import * as THREE from 'three';

// Weathered shipping-line colours, body then the darker corrugation line.
export const CONTAINER_COLORS = [
  ['#b4583d', '#8f422e'], ['#cf9f45', '#a87d30'], ['#3f7d79', '#2f605e'],
  ['#d3cfc0', '#aeab9d'], ['#3d5f7c', '#2d485f'], ['#8c4a41', '#6d3831'],
];
const FRAME = '#33454d', H = 2.6, W = 2.5, L = 6.4;

function flat(b, material, color, quads) {
  const p = quads.flat(2), g = new THREE.BufferGeometry(), index = [];
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  for (let i = 0; i < quads.length; i++) index.push(4 * i, 4 * i + 1, 4 * i + 2, 4 * i, 4 * i + 2, 4 * i + 3);
  g.setIndex(index); g.computeVertexNormals(); b.add(material, g, color); g.dispose();
}
// An upright rectangle on the plane facing `n` (±1 along x or z).
function plate(axis, n, plane, u0, u1, y0, y1) {
  const at = (u, y) => axis === 'x' ? [plane, y, u] : [u, y, plane];
  const pts = [at(u0, y0), at(u1, y0), at(u1, y1), at(u0, y1)];
  return (axis === 'x' ? -n : n) > 0 ? pts : pts.reverse();
}

/** One ISO box; `along` is its long axis, `y` its underside. */
function container(b, x, y, z, along, tone) {
  const [body, rib] = CONTAINER_COLORS[tone], onX = along === 'x';
  b.box('metal', body, x, y + H / 2, z, onX ? L : W, H - .04, onX ? W : L);
  const side = onX ? 'z' : 'x', end = onX ? 'x' : 'z', c = onX ? x : z, s = onX ? z : x;
  const ribs = [], frame = [];
  for (const n of [-1, 1]) {
    const face = s + n * (W / 2 + .02);
    for (let i = 0; i < 9; i++) {
      const u = c - L / 2 + .55 + i * (L - 1.1) / 8;
      ribs.push(plate(side, n, face, u - .11, u + .11, y + .3, y + H - .3));
    }
    for (const u of [c - L / 2 + .09, c + L / 2 - .09]) frame.push(plate(side, n, face, u - .09, u + .09, y, y + H - .04));
    // Doors: a centre joint and two locking bars on each end.
    const door = c + n * (L / 2 + .02);
    for (const u of [-.62, 0, .62]) frame.push(plate(end, n, door, s + u - .04, s + u + .04, y + .15, y + H - .2));
  }
  flat(b, 'metal', rib, ribs); flat(b, 'metal', FRAME, frame);
}

// Rows are [distance from the arena, z, long axis, tones bottom to top].
// They stand behind the benches and leave the ferry portal's view open.
const YARD = [
  [59, -70.5, 'z', [0, 3]], [61.8, -70.5, 'z', [4, 1, 5]], [59, -63.6, 'z', [2]], [61.8, -63.6, 'z', [1, 0]],
  [59.5, -8.2, 'z', [1, 4]], [59.5, -1.3, 'z', [0, 2, 3]], [59.5, 5.6, 'z', [5, 1]],
  [58.6, 32, 'z', [4, 0]], [61.4, 32, 'z', [2, 5, 1]], [58.6, 39, 'z', [3]], [61.4, 39, 'z', [0, 4]],
  [58.8, 53.5, 'z', [1, 2]], [61.6, 53.5, 'z', [5, 3, 0]], [61.6, 60.5, 'z', [4, 1]],
];

function yard(b, sign) {
  const ground = 2.49; // each box is inset .02 above its slot; quay top is 2.5
  b.scope(`kelpline-container-yard-${sign}`, 'exterior', () => {
    for (const [x, z, along, tones] of YARD)
      tones.forEach((tone, i) => container(b, sign * x, ground + i * H, sign * z, along, tone));
  });
}

// Moored broadside so its deck cargo closes the view from the far spawn.
function feederShip(b, sign) {
  const cz = sign * 98, dir = sign; // the bow points along +x on the + bank
  b.scope(`kelpline-feeder-${sign}`, 'exterior', () => {
    const hull = new THREE.Shape();
    hull.moveTo(-23, -4.6); hull.lineTo(14, -4.6); hull.lineTo(20, -2.9); hull.lineTo(24.5, 0);
    hull.lineTo(20, 2.9); hull.lineTo(14, 4.6); hull.lineTo(-23, 4.6); hull.closePath();
    for (const [color, y, depth, k] of [['#8c4a41', -2.5, 1.7, .97], ['#2f4c5b', -.8, 5.0, 1], ['#d9d4c3', 4.2, .5, 1.01]]) {
      const g = new THREE.ExtrudeGeometry(hull, { depth, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      b.add('metal', g, color, [0, y, cz], [k, 1, k], [0, dir > 0 ? 0 : Math.PI, 0]); g.dispose();
    }
    const deck = 4.7, X = u => dir * u;
    for (const [u, tones] of [[-9.6, [2, 0, 1]], [-2.9, [4, 3, 5]], [3.8, [0, 1, 4]], [10.5, [5, 2]]])
      for (const [k, dz] of [-1.35, 1.35].entries())
        tones.slice(k && u > 0 ? 1 : 0).forEach((t, i) => container(b, X(u), deck + i * H, cz + sign * dz, 'x', (t + k * 2) % 6));
    // Accommodation block, bridge windows, funnel and mast at the stern.
    b.box('metal', '#e2ddcc', X(-17.6), deck + 4.3, cz, 6.2, 8.6, 7.8);
    b.box('metal', '#e2ddcc', X(-17.4), deck + 9.7, cz, 5.2, 2.2, 9.2);
    const glass = [];
    for (const n of [-1, 1]) {
      const a = X(-19.6), c = X(-15.2);
      glass.push(plate('z', n, cz + n * 4.63, Math.min(a, c), Math.max(a, c), deck + 9.5, deck + 10.4));
      for (let row = 0; row < 3; row++) for (let i = 0; i < 4; i++) {
        const u = X(-19.8 + i * 1.45);
        glass.push(plate('z', n, cz + n * 3.93, u - .38, u + .38, deck + 1.4 + row * 2.5, deck + 2.3 + row * 2.5));
      }
      glass.push(plate('x', n, X(-17.4) + n * 2.63, cz - 4, cz + 4, deck + 9.5, deck + 10.4));
    }
    flat(b, 'metal', '#35535f', glass);
    b.box('metal', '#5e8586', X(-17.4), deck + 10.95, cz, 5.8, .3, 9.8);
    b.box('metal', '#b4583d', X(-19.0), deck + 12.6, cz, 2.0, 3.2, 2.6);
    b.box('metal', '#33454d', X(-19.0), deck + 14.4, cz, 2.2, .5, 2.8);
    b.box('metal', '#d9d4c3', X(-16.2), deck + 13, cz, .22, 4, .22);
    b.box('metal', '#d9d4c3', X(-16.2), deck + 13.8, cz, .16, .16, 3);
  });
}

// The sea wall opposite the arena: coping, piers, tyre fenders and ladders, in
// lengths short enough for the production build's culling regions.
function seaWall(b, sign, tyre) {
  const face = 46.5, top = 2.5, out = d => sign * (face - d / 2 + .02);
  b.scope(`kelpline-sea-wall-${sign}`, 'exterior', () => {
    for (let i = 0; i < 8; i++) {
      const z = sign * (-69.125 + i * 19.75);
      b.box('stone', '#c3c6bd', out(.30), top - .20, z, .34, .38, 19.75);
      b.box('metal', '#43525a', out(.12), top - .62, z, .16, .22, 19.75);
      for (const dz of [-6.6, 3.3]) b.box('stone', '#a7aba4', out(.22), -.2, z + sign * dz, .26, 4.4, .9);
      b.add('rubber', tyre, '#2d3437', [sign * (face - .14), .55, z - sign * 1.7], [1, 1, 1], [0, Math.PI / 2, 0]);
      if (i % 2) continue;
      for (const dz of [-.26, .26]) b.box('metal', '#d29b2f', out(.40), .7, z + sign * 7.6 + dz, .07, 3.8, .07);
      for (let k = 0; k < 7; k++) b.box('metal', '#d29b2f', out(.40), -.9 + k * .5, z + sign * 7.6, .05, .05, .5);
    }
  });
}

export function drawFreightYard(b) {
  const tyre = new THREE.TorusGeometry(.55, .17, 5, 10);
  for (const sign of [-1, 1]) seaWall(b, sign, tyre);
  tyre.dispose();
  for (const sign of [-1, 1]) { yard(b, sign); feederShip(b, sign); }
}
