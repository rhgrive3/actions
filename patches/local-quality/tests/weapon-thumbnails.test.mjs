import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { WEAPONS } from '../../../inkwave-public/src/config.js';
import { ALTERNATE_WEAPON_KITS } from '../../splatoon3/runtime/alternate-weapon-kits-data.mjs';
import { MAIN_WEAPON_CATALOG } from '../../splatoon3/runtime/main-weapon-catalog-data.mjs';
import { qualityIdentity } from '../adapter.mjs';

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
  const prefix = 'patches/local-quality/assets/weapon-thumbnails/';
  const dir = '_versions/' + loading.revision + '/';
  const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
  const worker = fs.readFileSync(path.join(site, 'sw.js'), 'utf8');
  assert.doesNotMatch(html, /assets\/weapon-thumbnails\//);
  for (const name of images) {
    const key = prefix + name;
    const out = fs.readFileSync(path.join(site, dir, key));
    assert.equal(hash(out), built.artifacts[key], name);
    assert.equal(hash(out), built.artifacts[dir + key], name);
    assert(worker.includes(key), 'SW integrity allowlist: ' + name);
  }
  assert(loading.workerBytes < loading.budget.worker);
  assert(loading.declaredBytes < loading.budget.revision);
});
