import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PACK_HAIR_STYLES, NATIVE_PACK_HAIR_SLOTS, playerHairLabel, playerSpeciesLabel } from '../../inkwave-public/src/game/player-look-labels.js';
import { hasLocalReferenceHair, hasLocalReferenceHeadInstaller, registerLocalReferenceHeadInstaller } from '../../inkwave-public/src/game/octoling-local-model.js';
import { resolveStyle } from '../../inkwave-public/src/game/character-style.js';

const catalog = JSON.parse(readFileSync(new URL('../../inkwave-public/local-hair/catalog.json', import.meta.url), 'utf8'));

test('all 24 locker choices use the same source slots and localized names as the gallery', () => {
  assert.equal(playerSpeciesLabel('inkling', 'ja-JP'), 'インクリング');
  assert.equal(playerSpeciesLabel('octoling', 'ja-JP'), 'オクトリング');
  assert.equal(playerSpeciesLabel('octoling', 'en'), 'Octoling');
  for (const [species, key, count] of [['inkling', 'ink', 16], ['octoling', 'oct', 8]]) {
    const rows = PACK_HAIR_STYLES[species];
    assert.equal(rows.length, count);
    assert.equal(new Set(rows.map(row => row.slot)).size, count);
    assert.equal(NATIVE_PACK_HAIR_SLOTS[species].length, 8);
    assert(NATIVE_PACK_HAIR_SLOTS[species].every(slot => rows.some(row => row.slot === slot)));
    for (const row of rows) {
      const gallery = catalog[key].find(entry => entry.slot === row.slot);
      assert.equal(gallery.guide, row.guide);
      assert.equal(gallery.fallback, row.fallback);
      assert.equal(playerHairLabel(species, row.slot, 'ja-JP'), row.ja);
      assert.equal(playerHairLabel(species, row.slot, 'en-US'), row.en);

      const saved = resolveStyle({ species, hair: row.fallback, eyes: 6,
        referenceHair: row.slot, referenceHairSpecies: species, referenceHairFallback: row.fallback });
      const loaded = resolveStyle(JSON.parse(JSON.stringify(saved)));
      assert.equal(loaded.eyes, 6);
      assert.equal(loaded.referenceHair, row.slot);
      assert(hasLocalReferenceHair(loaded));
      assert(!hasLocalReferenceHair({ ...loaded, species: species === 'inkling' ? 'octoling' : 'inkling' }));
      assert(!hasLocalReferenceHair({ ...loaded, hair: (loaded.hair + 1) % 8 }));
    }
  }
  assert.equal(playerHairLabel('octoling', '015', 'en'), '');
});

test('stock and model-pack availability are independent by species', () => {
  assert(!hasLocalReferenceHeadInstaller('inkling'));
  assert(!hasLocalReferenceHeadInstaller('octoling'));
  registerLocalReferenceHeadInstaller('octoling', () => null);
  assert(!hasLocalReferenceHeadInstaller('inkling'));
  assert(hasLocalReferenceHeadInstaller('octoling'));
});
