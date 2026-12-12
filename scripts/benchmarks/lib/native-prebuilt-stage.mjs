// Node loader for a prebuilt native stage (native-prebuilt/<id>/stage.json, Git LFS).
//
// Same record the browser reads through patches/native-stages/runtime/prebuilt-load.mjs
// (loadPrebuiltSource), read from disk with the same per-chunk SHA-256 check.
// Needs `git lfs pull --include="native-prebuilt/<id>/*"` first.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { PREBUILT_SCHEMA, unpackFaces } from '../../../patches/native-stages/runtime/prebuilt-format.mjs';
import { admitPrebuiltStages } from '../../lib/inkwave-native-prebuilt.mjs';
import { nativeStageCatalog, nativeBrowserStageIntegrity } from '../../lib/inkwave-native-stages.mjs';

const TYPES = { Float32Array, Float64Array, Uint32Array, Int32Array, Uint8Array };
const FACE_ARRAYS = ['faceF64', 'faceI32', 'faceTriangleOffsets', 'faceTriangles'];

export function nativePrebuiltAvailable(repoRoot, id) {
  const file = path.join(repoRoot, 'native-prebuilt', id, 'stage.json');
  if (!fs.existsSync(file)) return false;
  const head = Buffer.alloc(40);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head, 0, 40, 0); } finally { fs.closeSync(fd); }
  return !head.toString().startsWith('version https://git-lfs');
}

const RUNNING_ADMISSION = { admitPrebuiltStages, nativeStageCatalog, nativeBrowserStageIntegrity };

/**
 * The admission code of the checkout under test (--repo): its stage definitions,
 * converter identity and native-prebuilt/ belong together. null when that
 * checkout has no such modules.
 */
export async function loadNativeAdmission(repoRoot) {
  try {
    const [prebuilt, stages] = await Promise.all([
      import(pathToFileURL(path.join(repoRoot, 'scripts/lib/inkwave-native-prebuilt.mjs')).href),
      import(pathToFileURL(path.join(repoRoot, 'scripts/lib/inkwave-native-stages.mjs')).href),
    ]);
    return {
      admitPrebuiltStages: prebuilt.admitPrebuiltStages,
      nativeStageCatalog: stages.nativeStageCatalog,
      nativeBrowserStageIntegrity: stages.nativeBrowserStageIntegrity,
    };
  } catch {
    return null;
  }
}

/** The checkout under test's own rule availability (static stage configuration). */
export async function loadNativeRuleStatus(repoRoot) {
  try {
    const m = await import(pathToFileURL(path.join(repoRoot, 'patches/native-stages/runtime/rule-availability.mjs')).href);
    return m.nativeStageRuleStatus;
  } catch {
    return null;
  }
}

/**
 * The game's own admission (scripts/lib/inkwave-native-prebuilt.mjs): 'admitted'
 * when the record was produced by the current converter for the current stage
 * definition. A 'stale' record still loads here, but the live game ignores it
 * and converts the source in the browser, so its geometry may differ.
 */
export function nativePrebuiltAdmission(repoRoot, id, admission = RUNNING_ADMISSION) {
  if (!admission) return 'unknown';
  const stage = admission.nativeStageCatalog().stages.find((s) => s.id === id);
  if (!stage) return 'unknown';
  const r = admission.admitPrebuiltStages([{ ...stage, integritySha256: admission.nativeBrowserStageIntegrity(stage) }], path.join(repoRoot, 'native-prebuilt'));
  return r.admitted[id] ? 'admitted' : r.stale.includes(id) ? 'stale' : 'missing';
}

export function readNativePrebuiltStage(repoRoot, id) {
  const dir = path.join(repoRoot, 'native-prebuilt', id);
  if (!nativePrebuiltAvailable(repoRoot, id)) {
    throw new Error(`native-prebuilt/${id} is missing or an LFS pointer: git lfs pull --include="native-prebuilt/${id}/*"`);
  }
  const record = JSON.parse(fs.readFileSync(path.join(dir, 'stage.json'), 'utf8'));
  if (record.schema !== PREBUILT_SCHEMA || record.id !== id) throw new Error(`unsupported prebuilt stage: ${id}`);
  const data = { ...record.extra, manifest: record.manifest };
  for (const [name, spec] of Object.entries(record.arrays)) {
    const Type = Object.hasOwn(TYPES, spec.type) ? TYPES[spec.type] : null;
    if (!Type) throw new Error(`unknown prebuilt array type: ${spec.type}`);
    const total = spec.chunks.reduce((n, c) => n + c.bytes, 0);
    if (total !== spec.length * Type.BYTES_PER_ELEMENT) throw new Error(`prebuilt array size mismatch: ${id}/${name}`);
    const buffer = new ArrayBuffer(total);
    let offset = 0;
    for (const chunk of spec.chunks) {
      const bytes = fs.readFileSync(path.join(dir, chunk.file));
      if (bytes.byteLength !== chunk.bytes) throw new Error(`prebuilt integrity mismatch: ${id}/${chunk.file}`);
      if (crypto.createHash('sha256').update(bytes).digest('hex') !== chunk.sha256) {
        throw new Error(`prebuilt integrity mismatch: ${id}/${chunk.file}`);
      }
      new Uint8Array(buffer, offset, chunk.bytes).set(bytes);
      offset += chunk.bytes;
    }
    data[name] = new Type(buffer);
  }
  if (data.faceF64) {
    data.manifest.faces = unpackFaces(data.faceF64, data.faceI32, data.faceTriangleOffsets, data.faceTriangles);
    for (const name of FACE_ARRAYS) delete data[name];
  }
  if (data.manifest.faces?.length !== data.manifest.prebuiltFaces) throw new Error(`prebuilt paint faces incomplete: ${id}`);
  data.sourceMetrics = { cached: false, prebuilt: true, recipe: record.sourceRecipe };
  return data;
}
