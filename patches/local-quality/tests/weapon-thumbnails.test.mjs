import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { WEAPONS } from '../../../inkwave-public/src/config.js';
import { ALTERNATE_WEAPON_KITS } from '../../splatoon3/runtime/alternate-weapon-kits-data.mjs';
import { MAIN_WEAPON_CATALOG } from '../../splatoon3/runtime/main-weapon-catalog-data.mjs';
import { qualityIdentity } from '../adapter.mjs';
import { parse } from '../../loading-cache/vendor/acorn.mjs';
import { decodePrecacheEntries, normalizeCacheAssets } from '../../../scripts/lib/inkwave-cache-manifest.mjs';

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
