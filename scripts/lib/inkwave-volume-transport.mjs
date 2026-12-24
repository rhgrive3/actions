// Build-only encoder for the "mesh-v1" ink volume transport. The reviewed
// gzip pack stays the source of truth; only delivered bytes change. The runtime
// decoder (patches/local-quality/ink-volume/pack.mjs) rebuilds the original
// binary exactly, and this encoder refuses to emit anything that does not.
//
// The bake repeats itself: opaque faces equal the full face list, fringe faces
// are a subset of it, the back shell mirrors the front, side vertices copy
// their neighbours and both LODs share most vertices. gzip cannot see that.
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { VOLUME_STREAMS, VOLUME_TRANSPORT_MAGIC, VOLUME_BACK_RATIO, backNormal, frontNormalZ, unpackVolumes, decodeVolumeBinary } from '../../patches/local-quality/ink-volume/pack.mjs';

const zigzag = n => ((n << 1) ^ (n >> 31)) >>> 0;
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const arrayBuffer = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

/** Uncompressed transport bytes, or null when a pack has no such structure. */
export function encodeVolumeTransport(manifest, binary) {
  const pack = unpackVolumes(manifest, arrayBuffer(binary)), s = Object.fromEntries(VOLUME_STREAMS.map(name => [name, []]));
  const float = new Float32Array(1), bits = new Int32Array(float.buffer), floatBits = x => { float[0] = x; return bits[0]; }, n3 = [0, 0, 0];
  const rgba = [];
  for (const [pi, p] of pack.patterns.entries()) {
    const sets = [new Set(), new Set(), new Set(), new Set()];
    for (const frame of p.frames) for (const l of frame.levels) {
      if (!(l.normals instanceof Int16Array) || !l.opaqueIndices || !l.fringeIndices || !same(l.opaqueIndices, l.indices)) return null;
      for (let i = 0; i < l.positions.length; i += 3) { sets[0].add(l.positions[i]); sets[1].add(l.positions[i + 1]); }
      for (let i = 0; i < l.uvs.length; i += 2) { sets[2].add(l.uvs[i]); sets[3].add(l.uvs[i + 1]); }
    }
    const dictionaries = sets.map(set => Float32Array.from(set).sort()), id = dictionaries.map(d => new Map(Array.from(d, (v, i) => [v, i])));
    for (const [i, name] of ['dictX', 'dictY', 'dictU', 'dictV'].entries()) {
      s.dictLength.push(dictionaries[i].length);
      for (const v of dictionaries[i]) s[name].push(floatBits(v) >>> 0);
    }
    const uOfX = new Uint32Array(dictionaries[0].length), vOfY = new Uint32Array(dictionaries[1].length);
    for (const frame of p.frames) for (const l of frame.levels) for (let v = 0; v < l.positions.length / 3; v++) if (l.normals[v * 3 + 2]) {
      uOfX[id[0].get(l.positions[v * 3])] = id[2].get(l.uvs[v * 2]); vOfY[id[1].get(l.positions[v * 3 + 1])] = id[3].get(l.uvs[v * 2 + 1]);
    }
    for (const v of uOfX) s.uOfX.push(v); for (const v of vOfY) s.vOfY.push(v);
    for (const [fi, frame] of p.frames.entries()) {
      rgba.push(frame.rgba);
      const exact = new Map(), shape = new Map(), uvs = []; let base = 0, last = -1;
      for (const [li, l] of frame.levels.entries()) {
        const I = l.indices, triangles = I.length / 3, count = l.positions.length / 3, P = l.positions, N = l.normals;
        const sides = manifest.patterns[pi].frames[fi].levels[li].boundaryEdges * 2;
        let front = (triangles - sides) / 2; if (!(Number.isInteger(front) && front > 0)) front = 0;
        let mate = new Int32Array(count).fill(-1), next = 0;
        for (let i = 0; i < front * 3; i++) next = Math.max(next, I[i] + 1);
        for (let t = 0, c = front * 3; t < c && front; t += 3) for (let k = 0; k < 3; k++) {
          const source = I[t + (k ? 3 - k : 0)], target = I[c + t + k];
          if (mate[source] < 0 && target === next && next < count) { mate[source] = next; mate[next++] = source; }
          else if (mate[source] !== target) { front = 0; break; }
        }
        s.front.push(front);
        let high = 0, ordered = true;
        const face = i => { const d = high - I[i]; if (d < 0) ordered = false; s.index.push(d); if (!d) high++; };
         for (let i = 0; i < (front || triangles) * 3; i++) face(i);
        const frontCount = high;
        if (front) { high = next; for (let i = front * 6; i < I.length; i++) face(i); } else mate = new Int32Array(count).fill(-1);
        if (!ordered || high !== count) return null; // vertices must be numbered by first use
        let k = 0, byte = 0; const F = l.fringeIndices;
        for (let t = 0; t < triangles; t++) {
          if (k < F.length && F[k] === I[t * 3] && F[k + 1] === I[t * 3 + 1] && F[k + 2] === I[t * 3 + 2]) { byte |= 1 << (t & 7); k += 3; }
          if ((t & 7) === 7 || t === triangles - 1) { s.fringe.push(byte); byte = 0; }
        }
        if (k !== F.length) return null;
        let x = 0, y = 0, nx = 0, ny = 0;
        for (let v = 0; v < count; v++) {
          const v3 = v * 3, ids = [id[0].get(P[v3]), id[1].get(P[v3 + 1])], uv = [id[2].get(l.uvs[v * 2]), id[3].get(l.uvs[v * 2 + 1])];
          const shapeKey = [ids, floatBits(P[v3 + 2]), N[v3], N[v3 + 1], N[v3 + 2]].join(), key = shapeKey + ',' + uv, back = v >= frontCount ? mate[v] : -1;
          uvs.push(uv);
          let ref = exact.get(key), kind = 0;
          if (ref === undefined) { ref = shape.get(shapeKey); kind = 1; }
          if (ref === undefined) kind = back >= 0 && P[back * 3] === P[v3] && P[back * 3 + 1] === P[v3 + 1] && same(uvs[base + back], uv) ? 2 : 3;
          s.kind.push(kind);
          if (kind < 2) {
            s.ref.push(zigzag(ref - last - 1)); last = ref;
            if (kind) { s.u.push(zigzag(uv[0] - uvs[ref][0])); s.v.push(zigzag(uv[1] - uvs[ref][1])); }
          } else if (kind === 2) {
            s.backZ.push(zigzag(floatBits(P[v3 + 2]) - floatBits(-VOLUME_BACK_RATIO * P[back * 3 + 2])));
            backNormal(N, back * 3, n3); for (let c = 0; c < 3; c++) s.backN.push(zigzag(N[v3 + c] - n3[c]));
          } else {
            s.x.push(zigzag(ids[0] - x)); s.y.push(zigzag(ids[1] - y)); [x, y] = ids; s.z.push(floatBits(P[v3 + 2]) >>> 0);
            s.nx.push(zigzag(N[v3] - nx)); s.ny.push(zigzag(N[v3 + 1] - ny)); nx = N[v3]; ny = N[v3 + 1];
            s.nz.push(zigzag(N[v3 + 2] - frontNormalZ(nx, ny)));
            s.u.push(zigzag(uv[0] - uOfX[x])); s.v.push(zigzag(uv[1] - vOfY[y]));
          }
          exact.set(key, base + v); shape.set(shapeKey, base + v);
        }
        base += count;
      }
    }
  }
  s.rgba = Buffer.concat(rgba);
  const head = Buffer.alloc(4 + VOLUME_STREAMS.length * 8), parts = [head];
  head.writeUInt32LE(VOLUME_TRANSPORT_MAGIC, 0);
  for (const [i, name] of VOLUME_STREAMS.entries()) {
    const values = s[name]; let max = 0; for (const v of values) if (v > max) max = v;
    const width = name.startsWith('dict') && name !== 'dictLength' ? 4 : max < 256 ? 1 : max < 65536 ? 2 : 4;
    head.writeUInt32LE(values.length, 4 + i * 8); head.writeUInt32LE(width, 8 + i * 8);
    for (let plane = 0; plane < width; plane++) { const out = Buffer.alloc(values.length); for (let j = 0; j < values.length; j++) out[j] = values[j] >>> plane * 8; parts.push(out); }
  }
  return Buffer.concat(parts);
}

/** Re-encode one emitted pack in place. Returns null when it is left as it was. */
export async function compactVolumeAsset(directory) {
  const manifestFile = path.join(directory, 'manifest.json'), manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const file = path.join(directory, manifest.binary), original = fs.readFileSync(file);
  if (manifest.compression !== 'gzip' || manifest.transport) throw Error('Unreviewed volume compression: ' + directory);
  const binary = gunzipSync(original), encoded = encodeVolumeTransport(manifest, binary);
  if (!encoded) return null;
  const compressed = gzipSync(encoded, { level: 9 });
  if (compressed.length >= original.length) return null;
  const next = { ...manifest, transport: { codec: 'mesh-v1', byteLength: encoded.length } };
  if (!Buffer.from(await decodeVolumeBinary(next, arrayBuffer(compressed))).equals(binary)) throw Error('Ink transport round trip differs: ' + directory);
  fs.writeFileSync(file, compressed); fs.writeFileSync(manifestFile, JSON.stringify(next) + '\n');
  return { before: original.length, after: compressed.length };
}
