import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';
import { qualityIdentity } from '../adapter.mjs';
import { BUILD_ONLY_PATCH_MODULES } from '../../../scripts/lib/inkwave-build-only-modules.mjs';

test('bare Knot lower cup: a sloped rim has a recessed centre across the middle return', async () => {
  const { getHairStyle, BONE_INDEX } = await sourceLoadedActorFixture({
    extraExports: "export { getHairStyle, BONE_INDEX } from './src/game/character-geo.js';",
  });
  const lower = new Set([0, 1, 2].map(i => BONE_INDEX['hair3_' + i]));
  for (const lod of ['hero', 'game']) {
    const { geo } = getHairStyle({ hair: 6, hat: 0, brows: 0 }, lod);
    const { aHair, uv, color, position, skinIndex, skinWeight } = geo.attributes;
    const rows = new Map();
    for (let i = 0; i < position.count; ++i) {
      const t = color.getX(i);
      if (aHair.getY(i) !== -2.40625 || t < 0.54 || t > 0.65 || uv.getY(i) > -0.89) continue;
      if (![0, 1, 2, 3].some(j => lower.has(skinIndex.array[4*i+j]) && skinWeight.array[4*i+j] > 0)) continue;
      const ring = rows.get(t) ?? [[], []];
      ring[uv.getY(i) < -0.99 ? 0 : 1].push(position.getY(i));
      rows.set(t, ring);
    }
    // Average the opposing lip samples to cancel the natural bank of the blade.
    // The old shallow dimple was less than 0.003 WU here in both tiers.
    const recessed = [...rows].filter(([, [center, lip]]) => {
      if (center.length !== 1 || lip.length !== 2) return false;
      const depth = center[0] - 0.5 * (lip[0] + lip[1]);
      return depth > 0.004 && depth < 0.014;
    }).map(([t]) => t);
    assert.ok(recessed.length >= 3, lod + ': retain a broad physical recess');
    assert.ok(Math.max(...recessed) - Math.min(...recessed) > 0.05, lod + ': not a one-ring crease');
  }
});

test('Knot ventral geometry and pigment are a hashed build input, not a runtime module', () => {
  const name = 'knot-ventral-seat-adapter.mjs';
  assert.ok(BUILD_ONLY_PATCH_MODULES.has('patches/local-quality/' + name));
  const sha = createHash('sha256').update(readFileSync(new URL('../' + name, import.meta.url))).digest('hex');
  assert.equal(qualityIdentity()[name], sha);
});

