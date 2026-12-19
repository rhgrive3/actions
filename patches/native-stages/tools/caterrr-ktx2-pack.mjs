// Production metadata (bounds/spawnPads) and KTX2 UASTC texture pack builder
// for caterrr GLB conversions, matching patches/native-stages/tools/prebuild-native.mjs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync, spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {PREBUILT_SCHEMA, PREBUILT_CHUNK_BYTES} from '../runtime/prebuilt-format.mjs';
import {nativeStageCatalog, nativeBrowserStageIntegrity} from '../../../scripts/lib/inkwave-native-stages.mjs';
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
const KTX2_GROUP = {albedo: 'color', opacity: 'color', normal: 'detail', roughness: 'detail', emissive: 'detail'};
const PIXEL_PY_SHA = sha256(fs.readFileSync(PIXEL_PY_PATH));
const ktx2EncodeTag = role => sha256(JSON.stringify([KTX2_ENCODE[role], PIXEL_PY_SHA, '-ktx2_zstandard_level 18 -mipmap'])).slice(0, 10);

export function resolveStageMetadata(baseStage) {
  const {stages: nativeStages} = nativeStageCatalog();
  const nativeStage = nativeStages.find(s => s.id === baseStage.id) || null;
  const defPath = path.join(HERE, '../definitions', `${baseStage.id}.json`);
  const def = fs.existsSync(defPath) ? JSON.parse(fs.readFileSync(defPath, 'utf8')) : null;
  return {
    ...baseStage,
    ...(nativeStage ? {
      name: nativeStage.name,
      bounds: nativeStage.bounds,
      spawnPads: nativeStage.spawnPads,
      spawnBarrier: nativeStage.spawnBarrier,
      sourceSemantics: nativeStage.sourceSemantics,
      version1130Verified: nativeStage.version1130Verified,
      sourceSha256: nativeStage.sourceSha256,
      integritySha256: nativeBrowserStageIntegrity(nativeStage),
    } : {}),
    ...(def ? {
      name: def.name || nativeStage?.name || baseStage.name,
      bounds: def.bounds || nativeStage?.bounds,
      spawnPads: def.spawnPads || nativeStage?.spawnPads,
      spawnBarrier: def.spawnBarrier ?? nativeStage?.spawnBarrier,
      sourceSemantics: def.sourceSemantics || nativeStage?.sourceSemantics,
    } : {}),
  };
}

export function attachPlayableMetadata(manifest, stageMeta, faces) {
  if (stageMeta.bounds) {
    manifest.bounds = stageMeta.bounds;
    if (stageMeta.boundsStatus) manifest.boundsStatus = stageMeta.boundsStatus;
  } else if (faces && faces.length) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const f of faces) {
      if (f.bounds[0][0] < minX) minX = f.bounds[0][0];
      if (f.bounds[1][0] > maxX) maxX = f.bounds[1][0];
      if (f.bounds[0][2] < minZ) minZ = f.bounds[0][2];
      if (f.bounds[1][2] > maxZ) maxZ = f.bounds[1][2];
    }
    const halfX = Math.max(20, Math.min(130, Math.ceil(Math.max(Math.abs(minX), Math.abs(maxX)))));
    const halfZ = Math.max(20, Math.min(130, Math.ceil(Math.max(Math.abs(minZ), Math.abs(maxZ)))));
    manifest.bounds = {minX: -halfX, minZ: -halfZ, maxX: halfX, maxZ: halfZ};
    manifest.boundsStatus = 'inferred from caterrr paintable geometry';
  }
  if (stageMeta.spawnPads) {
    manifest.spawnPads = stageMeta.spawnPads;
    if (stageMeta.spawnStatus) manifest.spawnStatus = stageMeta.spawnStatus;
  } else if (manifest.bounds) {
    const b = manifest.bounds;
    const alongZ = (b.maxZ - b.minZ) >= (b.maxX - b.minX);
    let bestY = 12;
    let bestDist = Infinity;
    const targetX = alongZ ? 0 : b.minX * 0.85;
    const targetZ = alongZ ? b.minZ * 0.85 : 0;
    for (const f of faces || []) {
      if (f.n[1] < 0.85) continue;
      const cx = (f.bounds[0][0] + f.bounds[1][0]) * 0.5;
      const cy = (f.bounds[0][1] + f.bounds[1][1]) * 0.5;
      const cz = (f.bounds[0][2] + f.bounds[1][2]) * 0.5;
      const d = Math.hypot(cx - targetX, cz - targetZ);
      if (d < bestDist) { bestDist = d; bestY = Math.round((cy + 0.5) * 100) / 100; }
    }
    const px = alongZ ? 0 : Math.round(b.minX * 0.85 * 100) / 100;
    const pz = alongZ ? Math.round(b.minZ * 0.85 * 100) / 100 : 0;
    manifest.spawnPads = [[px, bestY, pz], [-px, bestY, -pz]];
    manifest.spawnStatus = 'inferred from caterrr paintable geometry';
  }
  manifest.spawnBarrier = stageMeta.spawnBarrier ?? 2.5;
}

function collectTextureJobs(manifest) {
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
      if (size && size + bytes.length > PREBUILT_CHUNK_BYTES) flush();
      placed.set(name, {offset: size, bytes: bytes.length, sha256: sha256(bytes)});
      parts.push({name, bytes});
      size += bytes.length;
    }
    flush();
  }
  return {placed, packs};
}

export async function encodeKtx2ForStage(outDir, stageId, manifest, usedImages, {workDir, basisu = process.env.BASISU || 'basisu', jobs = Math.max(1, Number(process.env.INKWAVE_PREBUILT_JOBS) || 4)} = {}) {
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
    if (!img) continue;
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
    if (!img) continue;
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
    if (!img) continue;
    const entry = byKey.get(img.sha256);
    if (!entry) continue;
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
  return {
    schema: PREBUILT_SCHEMA,
    id: stageMeta.id,
    internal: stageMeta.internal,
    caterrrSource: stageMeta.caterrrSource || stageMeta.internal,
    sourceSha256: stageMeta.sourceSha256 || manifest.sourceSha256,
    stageIntegritySha256: stageMeta.integritySha256 || null,
    glbSha256: manifest.sourceSha256,
    glbBytes: manifest.sourceBytes,
    converter: prebuiltConverterIdentity(),
    arrays,
    extra,
    manifest,
  };
}
