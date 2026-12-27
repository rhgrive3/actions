// Resolve beside this module, including subdirectory and immutable-revision
// hosting. Both original source-derived packs ship and load on ordinary boot.
export const HISSEN_FALLBACK_VOLUME_URL = new URL('./assets/hissen-fallback/manifest.json', import.meta.url).href;
export const DEFAULT_INK_VOLUME_URLS = Object.freeze({
  roller: new URL('./assets/roller/manifest.json', import.meta.url).href,
  shooter: new URL('./assets/shooter/manifest.json', import.meta.url).href,
});
// Binary views stay backed by the single fetched buffer. No base64 in gameplay.
export function unpackVolumes(manifest, buffer) {
  if (manifest.schema !== 'inkwave-volume-v1' || !(buffer instanceof ArrayBuffer) || buffer.byteLength > 128 * 1024 * 1024 || buffer.byteLength !== manifest.byteLength || !Array.isArray(manifest.patterns) || manifest.patterns.length > 8) throw Error('Invalid volume binary');
  const view = (entry, Type) => {
    if (!entry || !Number.isInteger(entry.offset) || !Number.isInteger(entry.length) || entry.offset < 0 || entry.length < 0 || entry.offset % Type.BYTES_PER_ELEMENT || entry.offset + entry.length * Type.BYTES_PER_ELEMENT > buffer.byteLength) throw Error('Invalid volume buffer range');
    return new Type(buffer, entry.offset, entry.length);
  };
  const indices=(l,key)=>view(l[key],l.indexBytes===2?Uint16Array:l.indexBytes===4?Uint32Array:(()=>{throw Error('Invalid index format');})());
  return { schema: manifest.schema, ...(manifest.geometryOnly ? {geometryOnly:true} : {}), patterns: manifest.patterns.map(p => ({ width: p.width, height: p.height, meshAspect:p.meshAspect, fps: p.fps, frames: p.frames.map(f => ({ rgba: view(f.rgba, Uint8Array), levels: f.levels.map(l => ({ positions: view(l.positions, Float32Array), normals: view(l.normals, l.normalBytes===2?Int16Array:l.normalBytes===undefined||l.normalBytes===4?Float32Array:(()=>{throw Error('Invalid normal format');})()), uvs: view(l.uvs, Float32Array), indices: indices(l,'indices'), ...(l.opaqueIndices||l.fringeIndices ? {opaqueIndices:indices(l,'opaqueIndices'),fringeIndices:indices(l,'fringeIndices')}: {}) })) })) })) };
}
// Order of the value streams in a "mesh-v1" transport (see scripts/lib/inkwave-volume-transport.mjs).
export const VOLUME_STREAMS = Object.freeze(['rgba','dictLength','dictX','dictY','dictU','dictV','uOfX','vOfY','front','index','fringe','kind','ref','x','y','z','nx','ny','nz','u','v','backZ','backN']);
export const VOLUME_TRANSPORT_MAGIC = 0x31565749;
export const VOLUME_BACK_RATIO = .72;
/** Signed prediction of a back-face normal from its front-face partner, written to out. */
export function backNormal(normals, front, out) {
  let x = normals[front], y = normals[front + 1], z = normals[front + 2];
  if (z) {
    x *= VOLUME_BACK_RATIO; y *= VOLUME_BACK_RATIO;
    const scale = 32767 / Math.sqrt(x * x + y * y + z * z);
    x = Math.round(x * scale); y = Math.round(y * scale); z = -Math.round(z * scale);
  }
  out[0] = x; out[1] = y; out[2] = z;
}
export const frontNormalZ = (x, y) => Math.round(Math.sqrt(Math.max(0, 32767 * 32767 - x * x - y * y)));
const signed = n => (n >>> 1) ^ -(n & 1);
/** Rebuild the original pack byte for byte. The caller still verifies its SHA-256. */
export async function restoreVolumeTransport(manifest, bytes) {
  const head = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), names = VOLUME_STREAMS, s = {};
  if (bytes.byteLength < 4 + names.length * 8 || head.getUint32(0, true) !== VOLUME_TRANSPORT_MAGIC) throw Error('Invalid ink transport');
  let offset = 4 + names.length * 8;
  names.forEach((name, i) => {
    const count = head.getUint32(4 + i * 8, true), width = head.getUint32(8 + i * 8, true);
    if (![1, 2, 4].includes(width) || offset + count * width > bytes.byteLength) throw Error('Invalid ink transport stream');
    // Values are stored as byte planes: all low bytes, then all higher bytes.
    if (width === 1) s[name] = bytes.subarray(offset, offset + count);
    else {
      const values = new Uint8Array(count * width);
      for (let p = 0; p < width; p++) for (let j = p, end = count * width; j < end; j += width) values[j] = bytes[offset++];
      s[name] = width === 2 ? new Uint16Array(values.buffer) : new Uint32Array(values.buffer);
      return;
    }
    offset += count;
  });
  if (offset !== bytes.byteLength) throw Error('Invalid ink transport length');
  const at = Object.fromEntries(names.map(name => [name, 0])), buffer = new ArrayBuffer(manifest.byteLength), pack = unpackVolumes(manifest, buffer);
  const float = new Float32Array(1), bits = new Int32Array(float.buffer), n3 = [0, 0, 0];
  const dictionary = (name, length) => { const v = s[name].slice(at[name], at[name] += length); return new Float32Array(v.buffer, v.byteOffset, v.length); };
  // Only levels of the same frame refer to one another. Bound scratch space
  // by the largest frame, even if GC never runs between animation frames.
  const vertexCount = frame => frame.levels.reduce((n, l) => n + l.positions.length / 3, 0);
  let capacity = 0;
  for (const p of pack.patterns) for (const frame of p.frames) capacity = Math.max(capacity, vertexCount(frame));
  const P = new Float32Array(capacity * 3), Pbits = new Int32Array(P.buffer), N = new Int16Array(capacity * 3);
  const Q = new Uint32Array(capacity * 2), mate = new Int32Array(capacity);
  const channel = new MessageChannel(); let resume = null, slice = performance.now();
  channel.port1.onmessage = () => resume();
  try {
    for (const p of pack.patterns) {
      const [X, Y, U, V] = ['dictX', 'dictY', 'dictU', 'dictV'].map(name => dictionary(name, s.dictLength[at.dictLength++]));
      const uOfX = s.uOfX.subarray(at.uOfX, at.uOfX += X.length), vOfY = s.vOfY.subarray(at.vOfY, at.vOfY += Y.length);
      for (const frame of p.frames) {
        frame.rgba.set(s.rgba.subarray(at.rgba, at.rgba += frame.rgba.length));
        // Vertex records shared by every level of the frame.
        const total = vertexCount(frame);
        P.fill(0, 0, total * 3); N.fill(0, 0, total * 3); Q.fill(0, 0, total * 2);
        let base = 0, last = -1;
        for (const l of frame.levels) {
          const I = l.indices, triangles = I.length / 3, count = l.positions.length / 3, front = s.front[at.front++], corners = front * 3;
          // Faces: distance below the highest vertex used so far. The back shell
          // repeats the front triangles with reversed winding.
          mate.fill(-1, 0, count); let next = 0, i = 0;
          const first = front || triangles;
          for (; i < first * 3; i++) { const d = s.index[at.index++]; I[i] = next - d; if (!d) next++; }
          const frontCount = front ? next : count;
          if (front) {
            for (let t = 0; t < corners; t += 3) for (let k = 0; k < 3; k++) {
              const source = I[t + (k ? 3 - k : 0)];
              if (mate[source] < 0) { mate[source] = next; mate[next++] = source; }
              I[corners + t + k] = mate[source];
            }
            for (i = corners * 2; i < I.length; i++) { const d = s.index[at.index++]; I[i] = next - d; if (!d) next++; }
          }
          if (l.opaqueIndices) l.opaqueIndices.set(I);
          if (l.fringeIndices) for (let t = 0, k = 0; t < triangles; t++) {
            if (s.fringe[at.fringe + (t >> 3)] >> (t & 7) & 1) { const c = t * 3, F = l.fringeIndices; F[k++] = I[c]; F[k++] = I[c + 1]; F[k++] = I[c + 2]; }
          }
          at.fringe += Math.ceil(triangles / 8);
          let x = 0, y = 0, nx = 0, ny = 0;
          for (let v = 0; v < count; v++) {
            const kind = s.kind[at.kind++], g = base + v, g3 = g * 3;
            if (kind < 2) {
              const r = last + 1 + signed(s.ref[at.ref++]), r3 = r * 3; last = r;
              Pbits[g3] = Pbits[r3]; Pbits[g3 + 1] = Pbits[r3 + 1]; Pbits[g3 + 2] = Pbits[r3 + 2];
              N[g3] = N[r3]; N[g3 + 1] = N[r3 + 1]; N[g3 + 2] = N[r3 + 2];
              if (!kind) { Q[g * 2] = Q[r * 2]; Q[g * 2 + 1] = Q[r * 2 + 1]; }
              // Only a new UV needs the coordinate ids below.
            } else if (kind === 2) {
              const r = base + mate[v], r3 = r * 3;
              Pbits[g3] = Pbits[r3]; Pbits[g3 + 1] = Pbits[r3 + 1];
              float[0] = -VOLUME_BACK_RATIO * P[r3 + 2]; Pbits[g3 + 2] = bits[0] + signed(s.backZ[at.backZ++]);
              backNormal(N, r3, n3); for (let k = 0; k < 3; k++) N[g3 + k] = n3[k] + signed(s.backN[at.backN++]);
              Q[g * 2] = Q[r * 2]; Q[g * 2 + 1] = Q[r * 2 + 1];
            } else {
              x += signed(s.x[at.x++]); y += signed(s.y[at.y++]);
              P[g3] = X[x]; P[g3 + 1] = Y[y]; Pbits[g3 + 2] = s.z[at.z++];
              nx += signed(s.nx[at.nx++]); ny += signed(s.ny[at.ny++]);
              N[g3] = nx; N[g3 + 1] = ny; N[g3 + 2] = frontNormalZ(nx, ny) + signed(s.nz[at.nz++]);
              Q[g * 2] = uOfX[x] + signed(s.u[at.u++]); Q[g * 2 + 1] = vOfY[y] + signed(s.v[at.v++]);
            }
            // A side vertex keeps its partner's position; its UV is relative to that UV.
            if (kind === 1) { Q[g * 2] = Q[last * 2] + signed(s.u[at.u++]); Q[g * 2 + 1] = Q[last * 2 + 1] + signed(s.v[at.v++]); }
          }
          l.positions.set(P.subarray(base * 3, (base + count) * 3)); l.normals.set(N.subarray(base * 3, (base + count) * 3));
          for (let v = 0, q = base * 2; v < count; v++, q += 2) { l.uvs[v * 2] = U[Q[q]]; l.uvs[v * 2 + 1] = V[Q[q + 1]]; }
          base += count;
        }
        // Keep the loading screen responsive between frames of the animation.
        if (performance.now() - slice > 12) { await new Promise(done => { resume = done; channel.port2.postMessage(0); }); slice = performance.now(); }
      }
    }
  } finally {
    channel.port1.close(); channel.port2.close();
    // Drop private planes before the checksum and GPU copies overlap.
    // Single-byte streams are borrowed views of the caller's transport.
    for (const array of [P, N, Q, mate, ...Object.values(s)]) {
      if (array.buffer !== bytes.buffer) array.buffer.transfer?.(0);
    }
  }
  return buffer;
}
// Lossless transport changes delivered bytes only. The checksum is always checked
// against the original uncompressed pack, including every RGBA/geometry byte.
export async function decodeVolumeBinary(manifest, data) {
  if (!Number.isSafeInteger(manifest.byteLength) || manifest.byteLength < 0 || manifest.byteLength > 128 * 1024 * 1024) throw Error('Invalid volume size');
  if (!manifest.compression) return data;
  if (manifest.compression !== 'gzip' || typeof DecompressionStream !== 'function') throw Error('Unsupported ink compression');
  let byteLength = manifest.byteLength, transport = manifest.transport;
  if (transport !== undefined) {
    if (transport?.codec !== 'mesh-v1' || !Number.isSafeInteger(transport.byteLength) || transport.byteLength < 0 || transport.byteLength > manifest.byteLength) throw Error('Unsupported ink transport');
    // A device may still hold the earlier plain gzip of these same bytes under
    // the same content hash. Its trailer states the full size: keep using it.
    const size = data.byteLength >= 4 ? new DataView(data.buffer ?? data, (data.byteOffset ?? 0) + data.byteLength - 4, 4).getUint32(0, true) : 0;
    if (size === manifest.byteLength) transport = undefined; else byteLength = transport.byteLength;
  }
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')), reader = stream.getReader();
  const bytes = new Uint8Array(byteLength);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      if (value.byteLength > bytes.length - length) throw Error('Ink decompression exceeds declared size');
      bytes.set(value, length); length += value.byteLength;
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  if (length !== byteLength) throw Error('Ink decompression length mismatch');
  if (!transport) return bytes.buffer;
  try { return await restoreVolumeTransport(manifest, bytes); }
  finally { bytes.buffer.transfer?.(0); }
}
export async function loadVolumePack(url, { signal } = {}) {
  const response = await fetch(url, { signal }); if (!response.ok) throw Error('Ink pack HTTP ' + response.status);
  const manifest = await response.json();
  const binaryURL = new URL(manifest.binary, response.url);
  if (binaryURL.origin !== new URL(response.url).origin) throw Error('Ink binary must share the manifest origin');
  if (typeof manifest.binarySHA256 !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.binarySHA256)) throw Error('Missing ink binary checksum');
  // Two bundled packs use a bounded, content-addressed cache independent of
  // the existing 10 MiB startup snapshot. A later offline launch can reuse them
  // without redownloading or keeping a second copy for every code revision.
  const slot = ['roller','shooter'].includes(manifest.cacheSlot) ? manifest.cacheSlot : null;
  const key = slot ? new URL('/__inkwave_volume_cache__/' + slot + '/' + manifest.binarySHA256, response.url).href : null;
  let cache, cached;
  if (key && typeof caches !== 'undefined') try { cache = await caches.open('inkwave-ink-volume-v1'); cached = await cache.match(key); } catch { /* storage unavailable: normal fetch */ }
  let transported;
  const read = async data => {
    if (!data.ok) throw Error('Ink binary HTTP ' + data.status);
    transported = await data.arrayBuffer();
    if ((manifest.compression || slot) && transported.byteLength > 20 * 1024 * 1024) throw Error('Ink transport exceeds cache budget');
    const buffer = await decodeVolumeBinary(manifest, transported);
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    const hex = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
    if (hex !== manifest.binarySHA256) throw Error('Ink binary checksum mismatch');
    return unpackVolumes(manifest, buffer);
  };
  let pack;
  if (cached) try { pack = await read(cached); } catch {
    await cache.delete(key).catch(() => {}); cached = null;
  }
  if (!pack) pack = await read(await fetch(binaryURL, { signal }));
  if (cache && !cached) try {
    await cache.put(key, new Response(transported));
    const prefix = new URL('/__inkwave_volume_cache__/' + slot + '/', response.url).href;
    for (const request of await cache.keys()) if (request.url.startsWith(prefix) && request.url !== key) await cache.delete(request);
  } catch { /* a quota failure must not discard a verified, usable pack */ }
  return pack;
}
