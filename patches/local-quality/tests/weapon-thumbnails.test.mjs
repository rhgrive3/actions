import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { WEAPONS } from '../../../inkwave-public/src/config.js';
import { ALTERNATE_WEAPON_KITS } from '../../splatoon3/runtime/alternate-weapon-kits-data.mjs';
import { MAIN_WEAPON_CATALOG } from '../../splatoon3/runtime/main-weapon-catalog-data.mjs';
import { qualityIdentity } from '../adapter.mjs';
import { parse } from '../../loading-cache/vendor/acorn.mjs';
import { decodePrecacheEntries, normalizeCacheAssets } from '../../../scripts/lib/inkwave-cache-manifest.mjs';

import { stockPhotoStudio } from '../../../scripts/lib/inkwave-stock-weapon-photo.mjs';

const recipeFile = new URL('../../../scripts/lib/inkwave-stock-weapon-photo-recipes.json', import.meta.url);
const recipes = JSON.parse(fs.readFileSync(recipeFile, 'utf8'));
const referenceBases = [
  's3-blaster-light', 's3-blaster-lightlong', 's3-blaster-lightshort', 's3-shooter-long',
  's3-brush-mini', 's3-brush-normal', 's3-brush-heavy',
  's3-roller-hunter', 's3-saber-normal',
  's3-shelter-normal', 's3-shelter-wide', 's3-shelter-compact', 's3-shelter-focus',
  'slosher', 's3-slosher-diffusion', 's3-slosher-launcher',
  's3-spinner-hypershort', 's3-stringer-explosion'
];
const dir = new URL('../assets/weapon-thumbnails/', import.meta.url);
const images = fs.readdirSync(dir).filter(file => file.endsWith('.png')).sort();
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

test('static weapon tiles have one bounded, revision-bound RGBA PNG per model or appearance', () => {
  const inventory = new Set([...Object.keys(WEAPONS), ...MAIN_WEAPON_CATALOG.records.map(record => record.id),
    ...ALTERNATE_WEAPON_KITS.map(kit => kit.id), 'support']);
  // The two scoped Charger IDs deliberately share the same scope artwork.
  assert(inventory.delete('charger_scope'));
  assert(inventory.has('s3-charger-normalscope'));
  assert.deepEqual(images, [...inventory].map(id => id + '.png').sort());
  let total = 0;
  const unique = new Set();
  const identity = qualityIdentity();
  for (const name of images) {
    const png = fs.readFileSync(new URL(name, dir));
    assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a', name);
    assert.equal(png.toString('ascii', 12, 16), 'IHDR', name);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25]], [192, 128, 8, 6], name);
    const digest = hash(png);
    assert(!unique.has(digest), 'Unintended identical art: ' + name);
    unique.add(digest);
    assert.equal(identity['assets/weapon-thumbnails/' + name], digest);
    total += png.length;
  }
  assert(total < 2_100_000, 'Weapon PNG pack exceeds its revision budget allocation: ' + total);
});

// Browser canvas PNGs and the lossless optimizer use RGBA8 non-interlaced
// output. Read the alpha channel of the checked-in images without a browser.
function thumbnailAlpha(png) {
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  assert.equal(png[28], 0, 'Expected non-interlaced RGBA thumbnail');
  const idat = [];
  for (let p = 8; p < png.length;) {
    const n = png.readUInt32BE(p), type = png.toString('ascii', p + 4, p + 8);
    if (type === 'IDAT') idat.push(png.subarray(p + 8, p + 8 + n));
    p += n + 12;
  }
  const stride = w * 4;
  const rows = inflateSync(Buffer.concat(idat), { maxOutputLength: (stride + 1) * h });
  assert.equal(rows.length, (stride + 1) * h);
  let prev = new Uint8Array(stride), next = new Uint8Array(stride);
  const alpha = new Uint8Array(w * h);
  function paeth(left, up, corner) {
    const target = left + up - corner;
    const a = Math.abs(target - left), b = Math.abs(target - up), c = Math.abs(target - corner);
    return a <= b && a <= c ? left : b <= c ? up : corner;
  }
  for (let y = 0, offset = 0; y < h; ++y) {
    const filter = rows[offset++];
    assert(filter <= 4);
    for (let x = 0; x < stride; ++x) {
      const left = x >= 4 ? next[x - 4] : 0, up = prev[x], corner = x >= 4 ? prev[x - 4] : 0;
      const base = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up :
        filter === 3 ? Math.floor((left + up) / 2) : paeth(left, up, corner);
      next[x] = rows[offset++] + base;
      if (x % 4 === 3) alpha[y * w + (x >> 2)] = next[x];
    }
    [prev, next] = [next, prev];
  }
  return { alpha, w, h };
}

test('reference camera recipes cover every supported non-replica kit in the selected 18 model lines', () => {
  const bases = new Set(referenceBases);
  assert.equal(bases.size, 18);
  const expected = [...referenceBases, ...ALTERNATE_WEAPON_KITS
    .filter(kit => bases.has(kit.baseId) && !/replica/i.test(kit.id)).map(kit => kit.id)].sort();
  assert.equal(expected.length, 44);
  assert.deepEqual(Object.keys(recipes).sort(), expected);
  const studio = fs.readFileSync(new URL('../menu-weapon-art.mjs', import.meta.url), 'utf8');
  assert.doesNotThrow(() => parse(stockPhotoStudio(studio, recipes), { ecmaVersion: 'latest', sourceType: 'module' }));
  assert.throws(() => stockPhotoStudio(studio, { 's3-brush-mini': { pose: 'brella-open' } }), /Invalid photo pose/);
  assert.throws(() => stockPhotoStudio(studio, { 's3-brush-mini': { camera: [0, 3, 0] } }), /Invalid photo view/);
  assert.throws(() => stockPhotoStudio(studio, { 's3-brush-mini': { rollDeg: 90 } }), /Invalid photo roll/);
});

test('retaken stock photos remain softly antialiased without clipped silhouettes', () => {
  const bases = new Set(MAIN_WEAPON_CATALOG.records.filter(r => r.modelKind === 'dualies').map(r => r.id));
  const kits = [...bases, ...ALTERNATE_WEAPON_KITS.filter(k => bases.has(k.baseId)).map(k => k.id)];
  assert.equal(kits.length, 15, 'Non-replica Dualies in the live catalog');
  for (const id of [...kits, 's3-slosher-bathtub', 's3-slosher-bathtub-01', ...Object.keys(recipes)]) {
    const { alpha, w, h } = thumbnailAlpha(fs.readFileSync(new URL(id + '.png', dir)));
    let clear = 0, solid = 0, partial = 0;
    for (let y = 0; y < h; ++y) {
      for (let x = 0; x < w; ++x) {
        const a = alpha[y * w + x];
        if (!a) { clear++; continue; }
        assert(x > 0 && x < w - 1 && y > 0 && y < h - 1, 'Clipped ' + id);
        if (a === 255) solid++;
        else partial++;
      }
    }
    assert(clear > w * h / 2 && solid > 1000 && partial > 25, 'Unreadable stock art: ' + id);
  }
});

const site = process.env.INKWAVE_TEST_SITE;
test('emitted startup keeps tiles optional but authenticates immutable PNGs', { skip: !site }, () => {
  const built = JSON.parse(fs.readFileSync(path.join(site, 'inkwave-build.json'), 'utf8'));
  const loading = built.build.loadingCache;
  const prefix = 'assets/wp/';
  const sourcePrefix = 'patches/local-quality/assets/weapon-thumbnails/';
  const revisionDir = '_versions/' + loading.revision + '/';
  const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
  const worker = fs.readFileSync(path.join(site, 'sw.js'), 'utf8');
  const ast = parse(worker, { ecmaVersion: 'latest' });
  const build = ast.body.flatMap(node => node.declarations || []).find(node => node.id.name === 'BUILD').init;
  const manifest = JSON.parse(worker.slice(build.start, build.end));
  assert.equal(manifest.revision, loading.revision);
  const assets = normalizeCacheAssets(manifest.assets);
  const cold = new Set(decodePrecacheEntries(manifest.precache, manifest.assets));
  assert.doesNotMatch(html, /assets\/(?:wp|weapon-thumbnails)\//);
  assert.deepEqual(Object.keys(assets).filter(key => key.startsWith(prefix)).sort(),
    images.map(name => prefix + name));
  assert(!Object.keys(assets).some(key => key.startsWith(sourcePrefix)), 'no second copy in the allowlist');
  assert(!fs.existsSync(path.join(site, sourcePrefix)), 'do not publish the long source path');
  assert(!fs.existsSync(path.join(site, revisionDir, sourcePrefix)), 'no old path in immutable revision');
  for (const name of images) {
    const key = prefix + name;
    const raw = fs.readFileSync(new URL(name, dir));
    const digest = hash(raw);
    assert.equal(built.files['local-quality/assets/weapon-thumbnails/' + name], digest, name);
    assert.equal(built.artifacts[key], digest, name);
    assert.equal(built.artifacts[revisionDir + key], digest, name);
    assert.equal(hash(fs.readFileSync(path.join(site, key))), digest, name);
    assert.equal(hash(fs.readFileSync(path.join(site, revisionDir, key))), digest, name);
    assert.deepEqual(assets[key], { bytes: raw.length, sha256: digest }, name);
    assert(!cold.has(key), 'no cold thumbnail request: ' + name);
  }
  assert(loading.workerBytes < loading.budget.worker);
  assert(loading.declaredBytes < loading.budget.revision);
});
