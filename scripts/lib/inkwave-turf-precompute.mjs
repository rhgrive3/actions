import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {adaptBuildSource} from '../inkwave-source-composition.mjs';
import {validTurfPack} from '../../patches/native-stages/runtime/turf-precompute.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PATCH = path.join(ROOT, 'patches/native-stages/runtime');
export const TURF_PACK_ROOT = path.join(ROOT, 'patches/native-stages/tools/turf-packs');
export const turfFile = assetSha256 => 'turf-' + assetSha256 + '.bin';
export const contentSha = b => createHash('sha256').update(b).digest('hex');

// Stage record SHA binds all source geometry, placement, charts and config.
// This separate fingerprint binds the code which turns those inputs into a
// judge mask, warmed UV indices and ordered detail planes, not unrelated paint/display/simulation.
export function turfRulesSha(source = path.join(ROOT, 'inkwave-public')) {
  const parts = {};
  for (const file of [
    'native-level.mjs', 'native-physics.mjs', 'native-solid-plates.mjs', 'native-surface-policy.mjs', 'native-decor.mjs', 'native-paint-detail.mjs',
    'triangle-world.mjs', 'source-convert.mjs', 'source-terrain-contract.mjs',
    'prebuilt-format.mjs', 'turf-precompute.mjs',
  ]) parts[file] = contentSha(fs.readFileSync(path.join(PATCH, file)));
  for (const file of ['src/config.js', 'src/game/physics.js', 'src/world/level.js', 'src/world/maps.js']) {
    parts[file] = contentSha(adaptBuildSource(file, fs.readFileSync(path.join(source, file), 'utf8')));
  }
  for (const file of ['vendor/three/build/three.module.js', 'vendor/three/build/three.core.js']) {
    parts[file] = contentSha(fs.readFileSync(path.join(source, file)));
  }
  return contentSha(JSON.stringify(parts));
}

// Only nominate a pack for an already-admitted stage and exact reviewed
// runtime. A missing/stale/modified optimization must not disable a stage.
export function readTurfPack(id, stage, servedStageSha256, rules, root=TURF_PACK_ROOT) {
  const file = path.join(root, id);
  try {
    const spec = JSON.parse(fs.readFileSync(file+'.json','utf8'));
    if (!validTurfPack(spec) || spec.id!==id || spec.sourceStageSha256!==stage ||
        spec.rulesSha256!==rules) return null;
    const stat = fs.statSync(file+'.bin');
    if (!stat.isFile() || stat.size!==spec.assetBytes) return null;
    const data = fs.readFileSync(file+'.bin');
    if (data.length!==spec.assetBytes || contentSha(data)!==spec.assetSha256) return null;
    const plain=inflateSync(data,{maxOutputLength:spec.bytes});
    if(plain.length!==spec.bytes || contentSha(plain)!==spec.sha256)return null;
    return {data, spec: {...spec, stageSha256:servedStageSha256}};
  } catch { return null; }
}
