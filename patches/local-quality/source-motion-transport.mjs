// Lossless "curves-v1" delivery of the source motion banks (encoder:
// scripts/lib/inkwave-source-motion-transport.mjs). The keys are integers held
// as float32 cubics whose segments join smoothly, so each segment's start value
// and slope follow from the previous one.
// source-motion-loader.mjs checks the rebuilt bank against the catalog's SHA-256.
export const MOTION_STREAMS = Object.freeze(['pose', 'head', 'step', 'c0', 'c1', 'c2', 'c3', 'escape']);
export const MOTION_TRANSPORT_MAGIC = 0x314d5749;
export const MOTION_ESCAPE = 65535;
const HEAD = 10, POSE = 10;

/** Integer predictions for the next cubic; both codec sides must share them. */
export function predictKey(data, j, k, step, previousStep, out) {
  if (!k) { out[0] = out[1] = 0; return; }
  const a = data[j - 4], b = data[j - 3], c = data[j - 2], d = data[j - 1], end = Math.round(a + b + c + d);
  const slope = Math.round((b + 2 * c + 3 * d) * (previousStep > 0 ? step / previousStep : 1));
  out[0] = Math.abs(end) <= 32767 ? end : 0; out[1] = Math.abs(slope) <= 32767 ? slope : 0;
}
/** Rebuild a bank of `meta.byteLength` bytes. */
export async function restoreSourceMotion(meta, buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer), s = {}, fail = () => { throw new Error('Invalid source motion transport'); };
  let offset = 4 + MOTION_STREAMS.length * 4;
  if (bytes.length < offset || view.getUint32(0, true) !== MOTION_TRANSPORT_MAGIC || meta.byteLength % 4) fail();
  // Byte planes: all low bytes of a stream, then the next higher bytes.
  MOTION_STREAMS.forEach((name, i) => {
    const count = view.getUint32(4 + i * 4, true), float = name === 'pose' || name === 'head' || name === 'escape', width = float ? 4 : 2, end = count * width;
    if (offset + end > bytes.length) fail();
    const values = new Uint8Array(end);
    for (let p = 0; p < width; p++) for (let j = p; j < end; j += width) values[j] = bytes[offset++];
    s[name] = float ? new Float32Array(values.buffer) : new Uint16Array(values.buffer);
  });
  if (offset !== bytes.length) fail();
  const data = new Float32Array(meta.byteLength / 4), bones = meta.bones.length, prediction = [0, 0];
  let pose = 0, head = 0, step = 0, key = 0, escape = 0, slice = Date.now();
  const read = (code, predicted) => code === MOTION_ESCAPE ? s.escape[escape++] : predicted + ((code >>> 1) ^ -(code & 1));
  for (const c of meta.clips) {
    for (let k = 0; k < POSE; k++) for (let i = 0; i < bones; i++) data[c.base + i * POSE + k] = s.pose[pose++];
    for (let k = 0; k < HEAD; k++) for (let i = 0; i < c.curveCount; i++) data[c.curves + i * HEAD + k] = s.head[head++];
    for (let i = 0; i < c.curveCount; i++) {
      const o = c.curves + i * HEAD, frames = data[o + 7], n = data[o + 8], keys = data[o + 9];
      if (!(n >= 1 && frames >= 0 && frames + n <= data.length && keys >= 0 && keys + n * 4 <= data.length)) fail();
      let at = 0, delta = 0;
      for (let k = 0; k < n; k++) { const v = read(s.step[step++], at + delta); delta = Math.round(v - at); at = Math.round(v); data[frames + k] = v; }
      for (let k = 0; k < n; k++, key++) {
        const j = keys + k * 4;
        predictKey(data, j, k, k + 1 < n ? data[frames + k + 1] - data[frames + k] : 0, k ? data[frames + k] - data[frames + k - 1] : 0, prediction);
        data[j] = read(s.c0[key], prediction[0]); data[j + 1] = read(s.c1[key], prediction[1]);
        data[j + 2] = read(s.c2[key], 0); data[j + 3] = read(s.c3[key], 0);
      }
    }
    // Banks arrive while the menu is live: never hold a frame for all clips.
    if (Date.now() - slice > 6) { await new Promise(resolve => setTimeout(resolve, 0)); slice = Date.now(); }
  }
  for (const name of MOTION_STREAMS) s[name].buffer.transfer?.(0);
  return data.buffer;
}
