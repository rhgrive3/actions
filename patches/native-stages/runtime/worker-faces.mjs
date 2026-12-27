import {FACE_F64, FACE_I32} from './prebuilt-format.mjs';
// The reverse of unpackFaces for the match Worker's start packet: a clone of 30,000 rows of small
// arrays costs 24 MB on the page alone, the columns 6 MB that can be transferred.
// null when a row does not survive the columns exactly; the caller sends the rows.
export function packFaces(faces) {
  const n = faces.length, f64 = new Float64Array(n * FACE_F64), i32 = new Int32Array(n * FACE_I32), offsets = new Uint32Array(n + 1);
  let size = 0;
  for (let i = 0; i < n; i++) {
    if (!(faces[i].triangles instanceof Uint32Array)) return null;
    offsets[i + 1] = size += faces[i].triangles.length;
  }
  const ids = new Uint32Array(size);
  for (let i = 0; i < n; i++) {
    const f = faces[i], a = i * FACE_F64, b = i * FACE_I32, [lo, hi] = f.bounds;
    f.origin.toArray(f64, a); f.u.toArray(f64, a + 3); f.v.toArray(f64, a + 6); f.n.toArray(f64, a + 9);
    f64[a + 12] = f.su; f64[a + 13] = f.sv; f64[a + 14] = f.cu; f64[a + 15] = f.cv; f64[a + 22] = f.area;
    for (let k = 0; k < 3; k++) { f64[a + 16 + k] = lo[k]; f64[a + 19 + k] = hi[k]; }
    i32[b] = f.nu; i32[b + 1] = f.nv; i32[b + 2] = f.grid; i32[b + 3] = f.object;
    if (lo.length !== 3 || hi.length !== 3 || typeof f.su !== 'number' || typeof f.sv !== 'number' || typeof f.cu !== 'number' ||
        typeof f.cv !== 'number' || typeof f.area !== 'number' || !Object.is(i32[b], f.nu) || !Object.is(i32[b + 1], f.nv) ||
        !Object.is(i32[b + 2], f.grid) || !Object.is(i32[b + 3], f.object)) return null;
    ids.set(f.triangles, offsets[i]);
  }
  return [f64, i32, offsets, ids];
}
