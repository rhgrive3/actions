// Optional, build-verified derived data. It is never authoritative until the
// prebuilt loader authenticates both the stage and the bounded sidecar.
export const TURF_PACK_SCHEMA = 1;
const MAX_TURF_PACK_BYTES = 2 * 1024 * 1024;
const HEX = /^[0-9a-f]{64}$/;
const packs = new WeakMap();

export const bitBytes = n => Math.ceil(n / 8);
export const bitAt = (bits, i, offset = 0) => (bits[offset + (i >>> 3)] >>> (i & 7)) & 1;
export function validTurfPack(spec) {
  return spec?.schema === TURF_PACK_SCHEMA &&
    Number.isSafeInteger(spec.cells) && spec.cells > 0 &&
    Number.isSafeInteger(spec.faces) && spec.faces > 0 &&
    Number.isFinite(spec.waterY) &&
    Number.isSafeInteger(spec.assetBytes) && spec.assetBytes > 0 && spec.assetBytes <= MAX_TURF_PACK_BYTES &&
    spec.bytes === bitBytes(spec.cells) + bitBytes(spec.faces) && spec.bytes <= MAX_TURF_PACK_BYTES &&
    HEX.test(spec.sha256) && HEX.test(spec.assetSha256);
}

export function rememberTurfPack(data, spec, packed) {
  if (validTurfPack(spec) && packed instanceof Uint8Array && packed.length === spec.bytes)
    packs.set(data, {spec, packed});
}

export function takeTurfPack(data, level) {
  const pack = packs.get(data);
  if (!pack) return null;
  packs.delete(data);
  const {spec} = pack;
  return spec.cells === level.mask.length && spec.faces === level.faces.length &&
    Object.is(spec.waterY, level.nativeWaterY) ? pack : null;
}

export function packTurfLevel(level) {
  const {turfIgnore, faces} = level;
  const cells = turfIgnore.length, offset = bitBytes(cells), packed = new Uint8Array(offset + bitBytes(faces.length));
  for (let i = 0; i < cells; i++) if (turfIgnore[i]) packed[i >>> 3] |= 1 << (i & 7);
  for (const face of faces) if (face._uvIndex) packed[offset + (face.id >>> 3)] |= 1 << (face.id & 7);
  return packed;
}
