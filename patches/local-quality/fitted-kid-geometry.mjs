// Shared, compact geometry for the fitted body, garment and hair of the local
// reference heads (local-hair/mount.mjs).
//
// The mount used to clone the whole stock body, garment and hair geometry for
// every character and LOD tier. The fit depends only on the stock geometry and
// a few constants, so characters with the same stock part got byte-identical
// copies. The fit also crops the stock head and hair by dropping triangles, but
// every cropped vertex stayed in the buffers.
//
// Here one fitted geometry serves every character that asks for the same fit,
// and only vertices that a kept triangle uses are stored. Vertex values, vertex
// order and triangle order are unchanged, so each drawn pixel is unchanged.

/** Drop vertices no triangle uses, in place, before the first upload. Bounds are kept as they are. */
export function dropUnusedVertices(T, geometry) {
  const index = geometry.index, position = geometry.attributes.position;
  if (!index || !position || geometry.groups.length || Object.keys(geometry.morphAttributes).length) return geometry;
  const count = position.count, attributes = Object.entries(geometry.attributes);
  if (attributes.some(([, a]) => a.isInterleavedBufferAttribute || a.isInstancedBufferAttribute || a.count !== count)) return geometry;
  const from = index.array, next = new Int32Array(count).fill(-1);
  for (let i = 0; i < from.length; i++) next[from[i]] = 0;
  if (!from.length) next[0] = 0; // nothing is drawn, but keep the buffers non-empty
  let kept = 0;
  for (let v = 0; v < count; v++) if (next[v] === 0) next[v] = kept++;
  if (kept === count) return geometry;
  for (const [name, a] of attributes) {
    const size = a.itemSize, source = a.array, array = new source.constructor(kept * size);
    for (let v = 0; v < count; v++) {
      const to = next[v] * size;
      if (to >= 0) for (let k = 0; k < size; k++) array[to + k] = source[v * size + k];
    }
    const attribute = new T.BufferAttribute(array, size, a.normalized);
    attribute.usage = a.usage; attribute.gpuType = a.gpuType; attribute.name = a.name;
    geometry.setAttribute(name, attribute);
  }
  const to = kept <= 65535 ? new Uint16Array(from.length) : new Uint32Array(from.length);
  for (let i = 0; i < from.length; i++) to[i] = next[from[i]];
  geometry.setIndex(new T.BufferAttribute(to, 1));
  return geometry;
}

const pool = new WeakMap();    // stock geometry -> Map(fit key -> entry)
const entries = new WeakMap(); // fitted geometry -> entry

/** Pin the fit `key` of `stock`, building it on first use. Every acquire needs one release. */
export function acquireFittedGeometry(T, stock, key, build) {
  let fits = pool.get(stock);
  if (!fits) pool.set(stock, fits = new Map());
  let entry = fits.get(key);
  if (!entry) {
    const geometry = dropUnusedVertices(T, build());
    entry = { geometry, fits, key, users: 0 };
    fits.set(key, entry); entries.set(geometry, entry);
  }
  entry.users++;
  return entry.geometry;
}

/** Drop one pin; the last one disposes the geometry. */
export function releaseFittedGeometry(geometry) {
  const entry = entries.get(geometry);
  if (!entry || entry.users <= 0) throw new Error('Fitted geometry released more often than acquired');
  if (--entry.users > 0) return false;
  entry.fits.delete(entry.key); entries.delete(geometry);
  geometry.dispose();
  return true;
}
