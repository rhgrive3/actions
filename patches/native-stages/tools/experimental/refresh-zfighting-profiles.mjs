// Run from a hydrated checkout. Default to a read-only reproducibility check.
// Only the back-to-back targets can be inferred safely. Preserve the reviewed
// hide, trim and decal choices. Never invent occluders for a placed surface.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {separateBackToBackTriangles} from '../../runtime/native-zfighting.mjs';
import {NATIVE_ZFIGHTING_PROFILES as current} from '../../runtime/native-zfighting-profiles.mjs';

const file = new URL('../../runtime/native-zfighting-profiles.mjs', import.meta.url);
const root = 'native-prebuilt';
const ids = fs.readdirSync(root).filter(id=>id!=='packs'&&id!=='caterrr').sort();
assert.equal(ids.length, 25);
for (const id of Object.keys(current)) assert(ids.includes(id), id);

const profiles = {};
for (const id of ids) {
  const dir = path.join(root,id);
  const {manifest,arrays,extra} = JSON.parse(fs.readFileSync(path.join(dir,'stage.json')));
  assert.equal(manifest.id,id);
  function load(name,Type) {
    const spec = arrays[name];
    assert.equal(spec.type,Type.name);
    const data = Buffer.concat(spec.chunks.map(chunk=>{
      const bytes = fs.readFileSync(path.join(dir,chunk.file));
      assert.equal(createHash('sha256').update(bytes).digest('hex'),chunk.sha256);
      return bytes;
    }));
    assert.equal(data.length,spec.length*Type.BYTES_PER_ELEMENT);
    return new Type(data.buffer,data.byteOffset,spec.length);
  }
  const vertices = load('vertices',Float32Array), indices = load('indices',Uint32Array);
  const profile = profiles[id] = {...(current[id] || {
    hideObjects:[], dedupPairs:[], biasObjects:[], backToBackSeparate:true,
    backToBackObjects:[], selfDedup:true,
  })};
  // The renderer indexes overrides by name. A repeated GLB label must
  // never cause one mesh to receive another mesh's vertices or indices.
  const names = new Set(), ambiguous = new Set();
  for (const o of manifest.objects) {
    if (names.has(o.name)) ambiguous.add(o.name);
    names.add(o.name);
  }
  // Legacy meshes may have reviewed exceptions (e.g. Barnacle frame after
  // trimming). Keep those choices verbatim, rebuild only for placed geometry.
  const placed = extra?.placedObjects?.objectCount ??
    (extra?.displayOptimization?.baseStageSha256 ? manifest.objects.length : 0);
  assert(Number.isInteger(placed) && placed >= 0 && placed <= manifest.objects.length);
  const start = manifest.objects.length - placed;
  const legacy = new Set(manifest.objects.slice(0,start).map(o=>o.name));
  const targets = profile.backToBackObjects.filter(name=>legacy.has(name));
  let count = 0;
  for (const o of manifest.objects.slice(start)) {
    if (!o.active || ambiguous.has(o.name) || profile.hideObjects.includes(o.name)) continue;
    // Leave the two new stages' V9 background simplification inputs independent
    // of the output profile. Ghost proxies are skipped by nativeDisplaySteps.
    if (o.background && extra?.displayOptimization?.baseStageSha256) continue;
    const result = separateBackToBackTriangles(
      vertices.subarray(8*o.vo,8*(o.vo+o.vc)), indices.subarray(o.io,o.io+o.ic));
    if (result) {
      targets.push(o.name);
      count += result.separatedTriangles;
    }
  }
  assert.equal(new Set(targets).size,targets.length,id);
  profile.backToBackObjects = targets;
  console.log(id,targets.length,count);
}
const original = fs.readFileSync(file,'utf8');
const body = JSON.stringify(current,null,2);
assert(original.includes(body));
const updated = original.replace(body,()=>JSON.stringify(profiles,null,2));
if (process.argv.includes('--write')) fs.writeFileSync(file,updated);
else assert(original===updated,'Run refresh-zfighting-profiles.mjs --write');
