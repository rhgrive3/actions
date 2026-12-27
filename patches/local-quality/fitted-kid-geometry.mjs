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

const borrowed = new WeakSet(); // arrays that still belong to a stock geometry

/**
 * A geometry to fit: private copies of the `written` attributes only. The rest
 * reads the stock arrays through its own attribute objects, so GL buffers and
 * their disposal stay separate. Nothing may write to those arrays afterwards.
 */
export function cloneForFit(T, stock, written) {
  const attributes = Object.entries(stock.attributes);
  if (Object.keys(stock.morphAttributes).length ||
    attributes.some(([, a]) => a.isInterleavedBufferAttribute || a.isInstancedBufferAttribute)) return stock.clone();
  const borrow = (a) => {
    const b = new T.BufferAttribute(a.array, a.itemSize, a.normalized);
    b.usage = a.usage; b.gpuType = a.gpuType; b.name = a.name;
    borrowed.add(a.array);
    return b;
  };
  const geometry = new T.BufferGeometry();
  geometry.name = stock.name; geometry.userData = stock.userData;
  if (stock.index) geometry.setIndex(borrow(stock.index));
  for (const [name, a] of attributes) geometry.setAttribute(name, written.includes(name) ? a.clone() : borrow(a));
  for (const { start, count, materialIndex } of stock.groups) geometry.addGroup(start, count, materialIndex);
  geometry.boundingBox = stock.boundingBox && stock.boundingBox.clone();
  geometry.boundingSphere = stock.boundingSphere && stock.boundingSphere.clone();
  geometry.setDrawRange(stock.drawRange.start, stock.drawRange.count);
  return geometry;
}

/** Drop vertices no triangle uses, in place, before the first upload. Bounds are kept as they are. */
export function dropUnusedVertices(T, geometry) {
  const index = geometry.index, position = geometry.attributes.position;
  if (!index || !position || geometry.groups.length || Object.keys(geometry.morphAttributes).length) return geometry;
  const count = position.count, attributes = Object.entries(geometry.attributes);
  if (attributes.some(([, a]) => a.isInterleavedBufferAttribute || a.isInstancedBufferAttribute || a.count !== count)) return geometry;
  const from = index.array, whole = attributes.map(([, a]) => a.array), next = new Int32Array(count).fill(-1);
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
  // The whole copies were never uploaded. Do not leave them to the collector.
  for (const array of [from, ...whole]) if (!borrowed.has(array) && array.buffer.byteLength) array.buffer.transfer?.(0);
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
