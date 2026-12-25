// Small-on-screen version of an ink volume.
//
// The packed "far" level has as many triangles as the near one (up to 43,000
// for one flying roller drop), so a drop a few dozen pixels tall was drawn
// with many triangles in every pixel. Merge the vertices that share one cell
// of a grid with SCREEN_CELLS steps over the volume's height, and use that
// level only while CELLS_PER_PIXEL cells still fit in one pixel: picking it by
// projected height keeps the picture, whatever the distance or ink size.
//
// Position and source UV are averaged with the same weights, so the artwork
// stays registered to the shape; alpha still draws the outline. A coarser
// second level was tried and left out: it covered 2 to 7 % less.
export const SCREEN_CELLS = 88;
export const CELLS_PER_PIXEL = 1.5;

const OFFSET = 2048;

export function screenLodEnabled() {
  const search = globalThis.location?.search;
  return !(typeof search === 'string' && new URLSearchParams(search).get('nativePerfDisable')?.split(',').includes('ink-volume-lod'));
}
/** @returns mesh data in the packed format, or null when it would not help. */
export function clusterInkMesh(data, cells = SCREEN_CELLS) {
  const { positions: P, normals: N, uvs: U } = data, count = P.length / 3;
  const ids = new Uint32Array(count), slots = new Map();
  for (let i = 0; i < count; i++) {
    const x = Math.floor(P[i * 3] * cells) + OFFSET, y = Math.floor(P[i * 3 + 1] * cells) + OFFSET;
    if (!(x >= 0 && y >= 0 && x < 2 * OFFSET && y < 2 * OFFSET)) return null;
    // Front and back of the shell never merge: it stays closed.
    const key = (y * 2 * OFFSET + x) * 2 + (P[i * 3 + 2] < 0 ? 1 : 0);
    let id = slots.get(key); if (id === undefined) slots.set(key, id = slots.size);
    ids[i] = id;
  }
  const n = slots.size, unit = N instanceof Int16Array ? 1 / 32767 : 1;
  // The side wall borrows the UV of inner pixels, so averaging it in would
  // draw the edge too solid: only vertices of faces with some area seen from
  // the front or back count, or all of them in a cell holding only side wall.
  const weight = new Uint8Array(count);
  const opaque = data.opaqueIndices || data.indices, fringe = data.fringeIndices || data.indices;
  for (const I of fringe === opaque ? [opaque] : [opaque, fringe]) for (let i = 0; i < I.length; i += 3) {
    const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
    if (Math.abs((P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[c] - P[a])) > 1e-12) weight[I[i]] = weight[I[i + 1]] = weight[I[i + 2]] = 1;
  }
  const total = new Float64Array(n);
  for (let i = 0; i < count; i++) total[ids[i]] += weight[i];
  for (let i = 0; i < count; i++) if (!total[ids[i]]) weight[i] = 1;
  total.fill(0);
  const p = new Float64Array(n * 3), u = new Float64Array(n * 2), m = new Float64Array(n * 3);
  for (let i = 0; i < count; i++) {
    const k = ids[i], w = weight[i]; total[k] += w;
    for (let a = 0; a < 3; a++) { p[k * 3 + a] += P[i * 3 + a] * w; m[k * 3 + a] += N[i * 3 + a] * unit * w; }
    u[k * 2] += U[i * 2] * w; u[k * 2 + 1] += U[i * 2 + 1] * w;
  }
  const positions = new Float32Array(n * 3), normals = new (N.constructor)(n * 3), uvs = new Float32Array(n * 2);
  for (let k = 0; k < n; k++) {
    let x = m[k * 3], y = m[k * 3 + 1], z = m[k * 3 + 2], l = Math.hypot(x, y, z);
    if (!(l > total[k] * 1e-6)) { x = y = 0; z = p[k * 3 + 2] < 0 ? -1 : 1; l = 1; }
    const s = 1 / (l * unit), put = unit === 1 ? v => v * s : v => Math.round(v * s);
    normals[k * 3] = put(x); normals[k * 3 + 1] = put(y); normals[k * 3 + 2] = put(z);
    for (let a = 0; a < 3; a++) positions[k * 3 + a] = p[k * 3 + a] / total[k];
    uvs[k * 2] = u[k * 2] / total[k]; uvs[k * 2 + 1] = u[k * 2 + 1] / total[k];
  }
  const Index = n <= 65535 ? Uint16Array : Uint32Array;
  const reduce = I => {
    const out = [], seen = new Set();
    for (let i = 0; i < I.length; i += 3) {
      let a = ids[I[i]], b = ids[I[i + 1]], c = ids[I[i + 2]];
      if (a === b || b === c || c === a) continue;
      while (a > b || a > c) { const t = a; a = b; b = c; c = t; }
      const key = (a * n + b) * n + c;
      if (seen.has(key)) continue;
      seen.add(key); out.push(a, b, c);
    }
    return Index.from(out);
  };
  const o = reduce(opaque), f = fringe === opaque ? o : reduce(fringe);
  if ((o.length + f.length) * 2 > opaque.length + fringe.length) return null;
  return { positions, normals, uvs, indices: o, opaqueIndices: o, fringeIndices: f };
}
