// Build-only encoder for the "curves-v1" source motion transport. The committed
// gzip parts stay the source of truth. Output is accepted only after the runtime
// decoder rebuilds every coefficient byte of the catalogued bank.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { MOTION_STREAMS, MOTION_TRANSPORT_MAGIC, MOTION_ESCAPE, predictKey, restoreSourceMotion } from '../../patches/local-quality/source-motion-transport.mjs';

const PART_BYTES = 512 * 1024;
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const arrayBuffer = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

export function encodeSourceMotion(meta, binary) {
  const data = new Float32Array(arrayBuffer(binary)), s = Object.fromEntries(MOTION_STREAMS.map(name => [name, []])), prediction = [0, 0];
  const write = (name, value, predicted) => {
    const d = value - predicted;
    if (Number.isInteger(value) && !Object.is(value, -0) && Math.abs(d) <= 32767) s[name].push(((d << 1) ^ (d >> 31)) >>> 0);
    else { s[name].push(MOTION_ESCAPE); s.escape.push(value); }
  };
  for (const c of meta.clips) {
    for (let k = 0; k < 10; k++) for (let i = 0; i < meta.bones.length; i++) s.pose.push(data[c.base + i * 10 + k]);
    for (let k = 0; k < 10; k++) for (let i = 0; i < c.curveCount; i++) s.head.push(data[c.curves + i * 10 + k]);
    for (let i = 0; i < c.curveCount; i++) {
      const o = c.curves + i * 10, frames = data[o + 7], n = data[o + 8], keys = data[o + 9];
      if ((data[o + 1] >> 4) & 7) throw Error('Source motion transport supports cubic curves only: ' + c.name);
      let at = 0, delta = 0;
      for (let k = 0; k < n; k++) { const v = data[frames + k]; write('step', v, at + delta); delta = Math.round(v - at); at = Math.round(v); }
      for (let k = 0; k < n; k++) {
        const j = keys + k * 4;
        predictKey(data, j, k, k + 1 < n ? data[frames + k + 1] - data[frames + k] : 0, k ? data[frames + k] - data[frames + k - 1] : 0, prediction);
        write('c0', data[j], prediction[0]); write('c1', data[j + 1], prediction[1]); write('c2', data[j + 2], 0); write('c3', data[j + 3], 0);
      }
    }
  }
  const head = Buffer.alloc(4 + MOTION_STREAMS.length * 4), parts = [head]; head.writeUInt32LE(MOTION_TRANSPORT_MAGIC, 0);
  for (const [i, name] of MOTION_STREAMS.entries()) {
    const float = ['pose', 'head', 'escape'].includes(name), values = float ? new Float32Array(s[name]) : new Uint16Array(s[name]);
    head.writeUInt32LE(values.length, 4 + i * 4);
    const raw = new Uint8Array(values.buffer), width = values.BYTES_PER_ELEMENT;
    for (let p = 0; p < width; p++) { const plane = Buffer.alloc(values.length); for (let j = 0; j < values.length; j++) plane[j] = raw[j * width + p]; parts.push(plane); }
  }
  return Buffer.concat(parts);
}

/** Re-encode the two large banks of one emitted source-motion directory. */
export async function compactSourceMotion(directory, variants = ['Player00', 'Player01']) {
  const file = path.join(directory, 'manifest.json'), manifest = JSON.parse(fs.readFileSync(file, 'utf8')), read = names => Buffer.concat(names.map(name => fs.readFileSync(path.join(directory, name))));
  if (manifest.schema !== 'inkwave-source-motion-gzip-parts-v1') throw Error('Unreviewed source motion manifest');
  const catalog = JSON.parse(gunzipSync(read(manifest.catalog.parts))), summary = {};
  for (const variant of variants) {
    const entry = manifest.variants[variant], meta = catalog.variants[variant], original = read(entry.parts);
    if (entry.transport || sha(original) !== entry.gzipSha256) throw Error('Unverified source motion bank: ' + variant);
    const binary = gunzipSync(original); if (sha(binary) !== meta.sha256) throw Error('Unverified source motion bank: ' + variant);
    const encoded = encodeSourceMotion(meta, binary), compressed = gzipSync(encoded, { level: 9 });
    if (!Buffer.from(await restoreSourceMotion(meta, arrayBuffer(encoded))).equals(binary)) throw Error('Source motion round trip differs: ' + variant);
    if (compressed.length >= original.length) throw Error('Source motion transport did not shrink: ' + variant);
    for (const name of entry.parts) fs.unlinkSync(path.join(directory, name));
    const parts = [];
    for (let at = 0; at < compressed.length; at += PART_BYTES) {
      const name = `${variant}.curves.gz.part${String(parts.length).padStart(2, '0')}`;
      fs.writeFileSync(path.join(directory, name), compressed.subarray(at, at + PART_BYTES)); parts.push(name);
    }
    manifest.variants[variant] = { parts, gzipSha256: sha(compressed), compressedBytes: compressed.length, transport: 'curves-v1' };
    summary[variant] = { before: original.length, after: compressed.length };
  }
  fs.writeFileSync(file, JSON.stringify(manifest));
  return summary;
}
