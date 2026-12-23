// Optional, build-verified derived data. It is never authoritative until the
// prebuilt loader authenticates both the stage and the bounded sidecar.
export const TURF_PACK_SCHEMA = 2;
const MAX_DETAIL_PLANES = 65535;
const MAX_TURF_PACK_BYTES = 2 * 1024 * 1024;
const HEX = /^[0-9a-f]{64}$/;
const packs = new WeakMap();

export const bitBytes = n => Math.ceil(n / 8);
export const bitAt = (bits, i, offset = 0) => (bits[offset + (i >>> 3)] >>> (i & 7)) & 1;
const planeOffset = (cells, faces) => bitBytes(cells) + bitBytes(faces);
const packBytes = (cells, faces, planes) => planeOffset(cells, faces) + faces * 2 + bitBytes(planes);
export function validTurfPack(spec) {
  return spec?.schema === TURF_PACK_SCHEMA &&
    Number.isSafeInteger(spec.cells) && spec.cells > 0 &&
    Number.isSafeInteger(spec.faces) && spec.faces > 0 &&
    Number.isSafeInteger(spec.planes) && spec.planes >= 0 && spec.planes <= Math.min(spec.faces, MAX_DETAIL_PLANES) &&
    Number.isFinite(spec.waterY) &&
    Number.isSafeInteger(spec.assetBytes) && spec.assetBytes > 0 && spec.assetBytes <= MAX_TURF_PACK_BYTES &&
    spec.bytes === packBytes(spec.cells, spec.faces, spec.planes) && spec.bytes <= MAX_TURF_PACK_BYTES &&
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

// The fixed-width little-endian face column can follow odd-length bitsets.
export function turfPlaneColumns(spec, packed) {
  const offset = planeOffset(spec.cells, spec.faces);
  return {
    membership: new DataView(packed.buffer, packed.byteOffset + offset, spec.faces * 2),
    horizontal: packed.subarray(offset + spec.faces * 2),
  };
}

export function packTurfLevel(level, byFace) {
  const {turfIgnore, faces} = level;
  const cells = turfIgnore.length, offset = bitBytes(cells);
  let planes = 0;
  for (const plane of byFace.values()) {
    if (!Number.isInteger(plane.id) || plane.id < 1 || plane.id > MAX_DETAIL_PLANES)
      throw Error('Unsupported Turf detail plane id');
    planes = Math.max(planes, plane.id);
  }
  if (planes > faces.length) throw Error('Unsupported Turf detail plane count');
  const packed = new Uint8Array(packBytes(cells, faces.length, planes));
  const {membership, horizontal} = turfPlaneColumns({cells, faces: faces.length}, packed);
  for (let i = 0; i < cells; i++) if (turfIgnore[i]) packed[i >>> 3] |= 1 << (i & 7);
  const encountered = [null];
  let represented = 0;
  for (let i = 0; i < faces.length; i++) {
    const face = faces[i];
    if (face.id !== i) throw Error('Unsupported Turf face order');
    if (face._uvIndex) packed[offset + (i >>> 3)] |= 1 << (i & 7);
    const plane = byFace.get(face);
    if (!plane) continue;
    const id = plane.id;
    if (encountered[id] !== plane) {
      // Distinct groups can have identical numeric bases. Reuse only the
      // exact group object, and require the first member to be its basis.
      if (id !== encountered.length)
        throw Error('Unsupported Turf detail plane order');
      encountered[id] = plane;
      const horiz = plane.n !== face.n;
      if (!horiz && (plane.u !== face.u || plane.v !== face.v))
        throw Error('Unsupported Turf detail plane basis');
      if (horiz) horizontal[(id - 1) >>> 3] |= 1 << ((id - 1) & 7);
    }
    represented++;
    membership.setUint16(i * 2, id, true);
  }
  if (represented !== byFace.size) throw Error('Unsupported Turf detail plane membership');
  return {packed, planes};
}
