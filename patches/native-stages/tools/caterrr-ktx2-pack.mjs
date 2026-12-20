// Production metadata (bounds/spawnPads) and KTX2 UASTC texture pack builder
// for caterrr GLB conversions, matching patches/native-stages/tools/prebuild-native.mjs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync, spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {PREBUILT_SCHEMA, PREBUILT_CHUNK_BYTES} from '../runtime/prebuilt-format.mjs';
import {nativeStageCatalog} from '../../../scripts/lib/inkwave-native-stages.mjs';
import {prebuiltConverterIdentity} from '../../../scripts/lib/inkwave-native-prebuilt.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PIXEL_PY_PATH = path.join(HERE, 'prebuild_textures.py');
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

const KTX2_ENCODE = {
  albedo: ['-uastc_level', '2', '-uastc_rdo_l', '1.0', '-mip_srgb'],
  emissive: ['-uastc_level', '2', '-uastc_rdo_l', '1.0', '-mip_srgb'],
  opacity: ['-uastc_level', '3', '-linear', '-mip_linear'],
  roughness: ['-uastc_level', '3', '-linear', '-mip_linear'],
  normal: ['-uastc_level', '3', '-normal_map', '-mip_linear'],
};
export const KTX2_GROUP = {albedo: 'color', opacity: 'color', normal: 'detail', roughness: 'detail', emissive: 'detail'};
const PIXEL_PY_SHA = sha256(fs.readFileSync(PIXEL_PY_PATH));
const ktx2EncodeTag = role => sha256(JSON.stringify([KTX2_ENCODE[role], PIXEL_PY_SHA, '-ktx2_zstandard_level 18 -mipmap'])).slice(0, 10);

// Local static poses for the pinned export. Do not carry over the OBJ identity
// or infer spawns from extrema of background geometry.
const localPlacement = {
  lemuria: {
    bounds: {minX:-41, maxX:49, minZ:-49, maxZ:49},
    spawnPads: [[2,3.83,-46],[2,3.83,46]],
    sourceNavigation: {wallClimb:true, highDrops:true},
  },
  mahi: {
    bounds: {minX:-77, maxX:77, minZ:-36, maxZ:36},
    spawnPads: [[-64,19.58,-25],[64,19.58,25]],
  },
  flounder: {bounds:{minX:-44, maxX:44, minZ:-82.45, maxZ:82.45}},
  inkblot: {spawnPads:[[17.5,15.08,-55.5],[-17.5,15.08,55.5]]},
  wahoo: {bounds:{minX:-119.75, maxX:119.75, minZ:-46.5, maxZ:46.5}},
};

export function resolveStageMetadata(baseStage) {
  const {stages, unavailableStages} = nativeStageCatalog();
  const def = [...stages, ...unavailableStages].find(s => s.id === baseStage.id);
  if (!def || def.internal !== baseStage.internal) throw Error('Unknown native stage ' + baseStage.id);
  const local = localPlacement[baseStage.id];
  return {
    ...baseStage, name:def.name, sourceSha256:baseStage.glbSha256, version1130Verified:false,
    bounds:def.bounds, spawnPads:def.spawnPads, spawnBarrier:def.spawnBarrier ?? 2.5,
    sourceSemantics:def.sourceSemantics, sourceNavigation:def.sourceNavigation,
    ...local,
  };
}

// Both the full comparison archive and the small trial archive keep raw
// GLB coordinates. Only the low-tide release builds opt into this transform.
export function resolveDeckMetadata(baseStage) {
  const meta=resolveStageMetadata(baseStage);
  const dy=meta.id==='lemuria'?3:meta.id==='mahi'?-10:0;
  if (!dy) throw Error('No deck placement for '+meta.id);
  return {...meta,worldOffsetY:dy,spawnPads:meta.spawnPads.map(([x,y,z])=>[x,Math.round((y+dy)*100)/100,z])};
}

export function attachPlayableMetadata(manifest, stageMeta) {
  if (!stageMeta.bounds || !stageMeta.spawnPads) return;
  manifest.bounds = stageMeta.bounds;
  manifest.spawnPads = stageMeta.spawnPads;
  manifest.spawnBarrier = stageMeta.spawnBarrier ?? 2.5;
  manifest.boundsStatus = manifest.spawnStatus = 'local static GLB placement, retail unverified';
  if (stageMeta.sourceNavigation) manifest.sourceNavigation = stageMeta.sourceNavigation;
}

const catalog = JSON.parse(fs.readFileSync(path.join(HERE, 'caterrr-source-catalog.json')));
export function caterrrStageIntegrity(meta) {
  return sha256(JSON.stringify(['caterrr-glb-v1', catalog.commit, meta.id, meta.internal,
    meta.glbSha256, meta.glbBytes, meta.sourceSemantics, meta.sourceNavigation,
    meta.bounds, meta.spawnPads, meta.spawnBarrier, ...(meta.worldOffsetY ? [meta.worldOffsetY] : [])]));
}

export function collectTextureJobs(manifest) {
  const active = new Set(manifest.objects.filter(o => o?.active).map(o => o.material));
  const materials = Object.entries(manifest.materials).filter(([name]) => active.has(name)).map(([, m]) => m);
  const jobs = new Map(), uses = new Map();
  for (const src of materials) {
    const roles = {
      albedo: src.albedo,
      opacity: src.maps?.opacity,
      normal: src.maps?.normal,
      roughness: src.maps?.roughness,
      emissive: src.maps?.emissive,
    };
    for (const [role, file] of Object.entries(roles)) {
      if (!file) continue;
      jobs.set(file, role);
      if (!uses.has(file)) uses.set(file, new Set());
      uses.get(file).add(role);
    }
  }
  const matched = new Map();
  for (const m of materials) {
    for (const file of new Set([m.albedo, ...Object.values(m.maps || {})])) {
      if (!jobs.has(file)) continue;
      if (!matched.has(file)) matched.set(file, []);
      matched.get(file).push(m);
    }
  }
  return {jobs, uses, matched};
}

function runPool(tasks, limit) {
  let next = 0, failed = null;
  const worker = async () => {
    while (next < tasks.length && !failed) {
      const task = tasks[next++];
      try { await task(); } catch (e) { failed ||= e; }
    }
  };
  return Promise.all(Array.from({length: Math.min(limit, tasks.length)}, worker)).then(() => { if (failed) throw failed; });
}

function runBasisu(basisuBin, png, role, out) {
  return new Promise((resolve, reject) => {
    const args = ['-uastc', ...KTX2_ENCODE[role], '-ktx2', '-ktx2_zstandard_level', '18', '-mipmap', '-file', png, '-output_file', out];
    const child = spawn(basisuBin, args, {stdio: ['ignore', 'ignore', 'pipe']});
    let err = '';
    child.stderr.on('data', d => { err += d; });
    child.on('error', reject);
    child.on('close', code => (code === 0 && fs.existsSync(out) ? resolve() : reject(Error('basisu failed for ' + png + ': ' + err.slice(-400)))));
  });
}

function writeKtx2Packs(outDir, cacheDir, encoded) {
  const placed = new Map(), packs = [], packDir = path.join(outDir, 'packs');
  fs.mkdirSync(packDir, {recursive: true});
  for (const group of ['color', 'detail']) {
    let parts = [], size = 0;
    const flush = () => {
      if (!parts.length) return;
      const bytes = Buffer.concat(parts.map(p => p.bytes));
      const hash = sha256(bytes);
      const file = `packs/${hash.slice(0, 32)}.bin`;
      fs.writeFileSync(path.join(outDir, file), bytes);
      packs.push({file, group, bytes: bytes.length, sha256: hash});
      for (const p of parts) placed.get(p.name).pack = file;
      parts = []; size = 0;
    };
    for (const name of [...encoded.keys()].filter(n => encoded.get(n) === group).sort()) {
      const bytes = fs.readFileSync(path.join(cacheDir, name));
      if (!bytes.length || bytes.length > PREBUILT_CHUNK_BYTES) throw Error('Invalid KTX2 size: ' + name);
      if (size && size + bytes.length > PREBUILT_CHUNK_BYTES) flush();
      placed.set(name, {offset: size, bytes: bytes.length, sha256: sha256(bytes)});
      parts.push({name, bytes});
      size += bytes.length;
    }
    flush();
  }
  return {placed, packs};
}

export function assertOutputRoot(outDir, {productionRecord, extractTextures}) {
  const production = path.resolve(HERE, '../../../native-prebuilt');
  const checkRoot = dir => {
    const full = production + '-caterrr';
    if (dir === full || dir.startsWith(full + path.sep)) {
      if (extractTextures) throw Error('Raw textures require an external directory');
      if (dir !== full || !productionRecord) throw Error('Full caterrr output requires KTX2');
      return;
    }
    if (dir !== production && !dir.startsWith(production + path.sep)) return;
    if (productionRecord || dir !== path.join(production, 'caterrr')) throw Error('Trial records cannot replace production native-prebuilt');
    if (extractTextures) throw Error('Raw textures require an external directory');
  };
  const target = path.resolve(outDir);
  checkRoot(target);
  // Check the existing parent before creating any missing directories via a symlink.
  let parent = target;
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  checkRoot(path.resolve(fs.realpathSync(parent), path.relative(parent, target)));
  fs.mkdirSync(target, {recursive:true});
  return fs.realpathSync(target);
}

export async function encodeKtx2ForStage(outDir, stageId, manifest, usedImages, {workDir, basisu = process.env.BASISU || 'basisu', jobs = Math.max(1, Number(process.env.INKWAVE_PREBUILT_JOBS) || 4)} = {}) {
  outDir = assertOutputRoot(outDir, {productionRecord:true});
  const packDir = path.join(outDir, 'packs');
  if (fs.existsSync(packDir) && fs.realpathSync(packDir) !== packDir) throw Error('Unexpected KTX2 pack symlink');
  try { execFileSync(basisu, ['-version'], {stdio: 'ignore'}); }
  catch { throw Error('basisu not found (set BASISU or install basis_universal)'); }

  const {jobs: roleJobs, uses, matched} = collectTextureJobs(manifest);
  const byFile = new Map(usedImages.map(img => [img.file, img]));
  const scratch = path.join(workDir, 'pixels', stageId);
  const srcDir = path.join(scratch, 'src');
  fs.rmSync(scratch, {recursive: true, force: true});
  fs.mkdirSync(srcDir, {recursive: true});

  const byHash = new Map();
  const nonPngToConvert = [];
  for (const [file, roles] of uses) {
    const img = byFile.get(file);
    if (!img) throw Error('Missing texture input: ' + file);
    const key = img.sha256;
    const existing = byHash.get(key);
    if (existing) {
      for (const r of roles) if (!existing.roles.includes(r)) existing.roles.push(r);
    } else {
      const pngPath = path.join(srcDir, `${key}.png`);
      if (img.mimeType === 'image/png') {
        fs.writeFileSync(pngPath, img.bytes);
      } else {
        const rawPath = path.join(srcDir, `${key}.raw`);
        fs.writeFileSync(rawPath, img.bytes);
        nonPngToConvert.push([rawPath, pngPath]);
      }
      byHash.set(key, {png: pngPath, roles: [...roles], out: scratch, key});
    }
  }
  if (nonPngToConvert.length) {
    const convScript = path.join(scratch, 'to_png.py');
    fs.writeFileSync(convScript, 'import json, sys\nfrom PIL import Image\nfor src, dst in json.load(sys.stdin):\n    Image.open(src).convert("RGBA").save(dst, "PNG", compress_level=1)\n');
    execFileSync('python3', [convScript], {input: JSON.stringify(nonPngToConvert), maxBuffer: 1 << 26});
  }

  const pyJobs = [...byHash.values()];
  const inferred = pyJobs.length
    ? JSON.parse(execFileSync('python3', [PIXEL_PY_PATH], {input: JSON.stringify(pyJobs), maxBuffer: 1 << 28}).toString())
    : [];
  const byKey = new Map(inferred.map(r => [r.key, r]));

  for (const [file, role] of roleJobs) {
    const img = byFile.get(file);
    if (!img) throw Error('Missing texture input: ' + file);
    const info = byKey.get(img.sha256)?.roles?.[role];
    if (!info) continue;
    for (const m of matched.get(file) || []) {
      if (role === 'albedo' && m.albedo === file) m.hasAlpha = info.hasAlpha;
      if (role === 'normal') m.normalEncoding = info.normalEncoding;
      if (role === 'roughness' || role === 'opacity') m.channels[role] = info.channel;
    }
  }

  const cacheDir = path.join(workDir, 'ktx2');
  fs.mkdirSync(cacheDir, {recursive: true});
  const prebuiltTextures = {}, encodeTasks = [], encoded = new Map();
  for (const [file, roles] of uses) {
    const img = byFile.get(file);
    if (!img) throw Error('Missing texture input: ' + file);
    const entry = byKey.get(img.sha256);
    if (!entry) throw Error('Missing pixel metadata: ' + file);
    prebuiltTextures[file] = {};
    for (const role of roles) {
      const name = `${img.sha256}.${role}.${ktx2EncodeTag(role)}.ktx2`;
      const target = path.join(cacheDir, name);
      prebuiltTextures[file][role] = {name, width: entry.width, height: entry.height};
      if (!encoded.has(name)) {
        encoded.set(name, KTX2_GROUP[role]);
        if (!fs.existsSync(target)) {
          encodeTasks.push(() => runBasisu(basisu, entry.roles[role].png, role, target + '.tmp').then(() => fs.renameSync(target + '.tmp', target)));
        }
      }
    }
  }
  await runPool(encodeTasks, jobs);
  const {placed, packs} = writeKtx2Packs(outDir, cacheDir, encoded);
  for (const roles of Object.values(prebuiltTextures)) {
    for (const variant of Object.values(roles)) {
      Object.assign(variant, placed.get(variant.name));
      delete variant.name;
    }
  }
  manifest.prebuiltTextures = prebuiltTextures;
  manifest.prebuiltTexturePacks = packs;
  fs.rmSync(scratch, {recursive: true, force: true});
  return {encodedCount: encodeTasks.length, variantCount: encoded.size, packs: packs.length};
}

export function buildProductionRecord(stageMeta, manifest, arrays, extra) {
  if (!stageMeta.glbSha256 || stageMeta.glbSha256 !== manifest.sourceSha256 ||
      stageMeta.glbBytes !== manifest.sourceBytes || stageMeta.id !== manifest.id ||
      !stageMeta.bounds || stageMeta.spawnPads?.length !== 2) throw Error('Invalid caterrr source or placement');
  return {
    schema: PREBUILT_SCHEMA,
    id: stageMeta.id,
    internal: stageMeta.internal,
    caterrrSource: stageMeta.caterrrSource || stageMeta.internal,
    sourceSha256: manifest.sourceSha256,
    sourceCommit: catalog.commit,
    stageIntegritySha256: caterrrStageIntegrity(stageMeta),
    glbSha256: manifest.sourceSha256,
    glbBytes: manifest.sourceBytes,
    converter: prebuiltConverterIdentity(),
    arrays,
    extra,
    manifest,
  };
}
