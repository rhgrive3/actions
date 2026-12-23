// Optional, build-verified derived data. It is never authoritative until the
// prebuilt loader authenticates both the stage and the bounded sidecar.
export const TURF_PACK_SCHEMA = 2;
const MAX_DETAIL_PLANES = 65535;
const MAX_TURF_PACK_BYTES = 2 * 1024 * 1024;
const HEX = /^[0-9a-f]{64}$/;
const packs = new WeakMap();
const restored = new WeakSet();
const workerDonors = new WeakMap();
const WORKER_TURF_DIGEST_BUDGET_MS = 125;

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

export function rememberTurfPack(data, spec, packed, shareWithWorker = true) {
  if (validTurfPack(spec) && packed instanceof Uint8Array && packed.length === spec.bytes)
    packs.set(data, {spec, packed, shareWithWorker});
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


// Only NativeLevel calls this after restoring the entire admitted pack. Keep
// the page payload private, tied to this published source/level, never to a
// mutable map id or an unverified copy of live Turf output.
export function noteRestoredTurfPack(level, {spec, packed, shareWithWorker}) {
  restored.add(level);
  if (!shareWithWorker) return;
  workerDonors.set(level, {
    spec: Object.freeze({...spec}), packed, data: level.data,
    manifest: level.manifest, faces: level.faces, turfIgnore: level.turfIgnore,
    optimization: level._nativeOptimization,
  });
}
export const usedTurfPack = level => restored.has(level);

function expectedWorkerPack(build, data) {
  const {id, sourceSha256} = data?.manifest || {};
  const stages = build?.prebuilt?.stages;
  if (typeof id !== 'string' || !stages || !Object.hasOwn(stages, id)) return null;
  const entry = stages[id], spec = entry?.turf;
  const source = build?.stages?.find?.(stage => stage.id === id);
  if (!validTurfPack(spec) || !HEX.test(sourceSha256) || source?.sourceSha256 !== sourceSha256 ||
      spec.id !== id || !HEX.test(spec.rulesSha256) || !HEX.test(spec.sourceStageSha256) ||
      !HEX.test(spec.stageSha256) || spec.stageSha256 !== entry.stageSha256 ||
      !(data.mask instanceof Uint8Array) || data.mask.length !== spec.cells ||
      !Array.isArray(data.manifest.faces) || data.manifest.faces.length !== spec.faces) return null;
  return spec;
}
// Include any newer canonical schema fields without a parallel list of Turf
// layout rules. The receiver trusts only metadata already admitted by build.
function sameSpec(a, b) {
  return !!a && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(b).every(key => Object.hasOwn(a, key) && Object.is(a[key], b[key]));
}

export function workerTurfPack(level, projection, build) {
  const donor = workerDonors.get(level);
  if (!donor || level.data !== donor.data || level.manifest !== donor.manifest ||
      level.faces !== donor.faces || level.turfIgnore !== donor.turfIgnore ||
      !Object.is(level.nativeWaterY, donor.spec.waterY) ||
      !Object.is(level._nativeOptimization, donor.optimization) ||
      projection?.manifest?.id !== level.manifest.id ||
      projection.manifest.sourceSha256 !== level.manifest.sourceSha256 ||
      projection.mask !== level.data.mask || projection.triangles !== level.data.triangles ||
      projection.triangleFace !== level.data.triangleFace || level.faces.length !== donor.spec.faces) return null;
  const spec = expectedWorkerPack(build, projection);
  if (!spec || !sameSpec(donor.spec, spec) || donor.packed.length !== spec.bytes) return null;
  // Transfer only this bounded copy. The existing page owner (including a
  // future rematch on the same level) and its authenticated bytes stay live.
  try {
    return {spec: donor.spec, sourceSha256: level.manifest.sourceSha256,
      optimization: donor.optimization, packed: donor.packed.slice()};
  } catch {
    return null;
  }
}

export async function admitWorkerTurfPack(data, packet, build, optimization) {
  const spec = expectedWorkerPack(build, data);
  if (!spec || !packet || !sameSpec(packet.spec, spec) ||
      packet.sourceSha256 !== data.manifest.sourceSha256 ||
      !Object.is(packet.optimization, optimization) ||
      !(packet.packed instanceof Uint8Array) || packet.packed.byteOffset !== 0 ||
      packet.packed.byteLength !== spec.bytes || packet.packed.buffer.byteLength !== spec.bytes ||
      !(packet.packed.buffer instanceof ArrayBuffer) || !globalThis.crypto?.subtle) return false;
  let timer;
  try {
    const deadline = performance.now() + WORKER_TURF_DIGEST_BUDGET_MS;
    const digest = await Promise.race([
      globalThis.crypto.subtle.digest('SHA-256', packet.packed),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), WORKER_TURF_DIGEST_BUDGET_MS); }),
    ]);
    // An unusually delayed verifier cannot hold up the authoritative stage
    // build or register anything after the ordinary constructor has begun.
    if (!digest || performance.now() > deadline) return false;
    const hex = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
    if (hex !== spec.sha256) return false;
    // A Worker is a receiver, not another retained source for a rematch.
    rememberTurfPack(data, spec, packet.packed, false);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
