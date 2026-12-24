import * as THREE from 'three';

// Index a merged, non-indexed scenery geometry. Only vertices whose every
// attribute has the same bits are shared and the triangle order is kept, so the
// rasterised result is unchanged; the GPU just shades each shared corner once.
export function shareExactVertices(geometry) {
  const names = Object.keys(geometry?.attributes || {});
  const count = geometry?.attributes?.position?.count || 0;
  if (geometry?.index || count < 3 || geometry.groups?.length || Object.keys(geometry.morphAttributes || {}).length) return geometry;
  const sources = [];
  for (const name of names) {
    const a = geometry.attributes[name];
    if (a.isInterleavedBufferAttribute || a.isInstancedBufferAttribute || a.count !== count) return geometry;
    const bytes = a.array.BYTES_PER_ELEMENT * a.itemSize;
    sources.push({ name, a, bytes, raw: new Uint8Array(a.array.buffer, a.array.byteOffset, count * bytes) });
  }
  let size = 1;
  while (size < count * 2) size *= 2;
  const table = new Int32Array(size).fill(-1), kept = new Uint32Array(count), index = new Uint32Array(count);
  let unique = 0;
  for (let v = 0; v < count; v++) {
    let hash = 2166136261;
    for (const { raw, bytes } of sources)
      for (let i = v * bytes, end = i + bytes; i < end; i++) hash = Math.imul(hash ^ raw[i], 16777619);
    let slot = (hash ^ (hash >>> 15)) & (size - 1), found = -1;
    for (; table[slot] >= 0; slot = (slot + 1) & (size - 1)) {
      const w = kept[table[slot]];
      if (sources.every(({ raw, bytes }) => {
        for (let i = 0; i < bytes; i++) if (raw[v * bytes + i] !== raw[w * bytes + i]) return false;
        return true;
      })) { found = table[slot]; break; }
    }
    if (found < 0) { found = table[slot] = unique; kept[unique++] = v; }
    index[v] = found;
  }
  if (unique === count) return geometry;
  for (const { name, a, bytes, raw } of sources) {
    const array = new a.array.constructor(unique * a.itemSize), out = new Uint8Array(array.buffer);
    for (let k = 0; k < unique; k++) out.set(raw.subarray(kept[k] * bytes, kept[k] * bytes + bytes), k * bytes);
    const next = new THREE.BufferAttribute(array, a.itemSize, a.normalized);
    next.usage = a.usage; next.gpuType = a.gpuType; next.name = a.name;
    geometry.setAttribute(name, next);
  }
  geometry.setIndex(new THREE.BufferAttribute(unique <= 65535 ? Uint16Array.from(index) : index, 1));
  return geometry;
}
