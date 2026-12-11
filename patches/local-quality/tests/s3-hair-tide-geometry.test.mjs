import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

const apiPromise = sourceLoadedActorFixture({
  sourceOnly: true,
  extraExports: `export {getHairStyle, BONE_INDEX} from './src/game/character-geo.js';
    export {hairDetail} from './src/game/character-hair.js';`,
});

test('Tide only opens gaps where the inner lining exists; closed roots stay pinned to the head', async () => {
  const { G, THREE, BONE_INDEX, getHairStyle, hairDetail } = await apiPromise;
  const sectors = [[0, 11], [11, 21], [21, 32], [64, 75], [75, 85], [85, 96]];
  const joins = [[0, 1], [1, 2], [3, 4], [4, 5], [5, 0]];
  for (const quality of ['low', 'high', 'ultra']) {
    G.settings.quality = quality;
    for (const lod of ['hero', 'game']) {
      const { geo } = getHairStyle({ hair: 0, hat: 0, brows: 0 }, lod);
      const { position, normal, skinIndex, skinWeight } = geo.attributes;
      const used = new Set(geo.index.array);
      // No hat: crown rows + top pole, then 21 dual-surface rings and one tip per panel.
      let base = 96 * (5 + hairDetail(lod).cap[1]) + 1;
      const rings = sectors.map(([a, b]) => {
        const num = b - a + 1;
        const panelBase = base;
        base += 21 * 2 * num + 1;
        return (row, last, inner) => panelBase + (row - 1) * 2 * num + 2 * (last ? num - 1 : 0) + inner;
      });
      const dist = (a, b) => new THREE.Vector3().fromBufferAttribute(position, a)
        .distanceTo(new THREE.Vector3().fromBufferAttribute(position, b));
      for (const [left, right] of joins) {
        for (let row = 1; row <= 4; row++) {
          const a = rings[left](row, true, 0), b = rings[right](row, false, 0);
          assert.ok(used.has(a) && used.has(b), `${quality}/${lod}: seam endpoints are rendered`);
          assert.ok(dist(a, b) < 1e-6, `${quality}/${lod}: crown gap at panel ${left} row ${row}`);
          assert.deepEqual([normal.getX(a), normal.getY(a), normal.getZ(a)],
            [normal.getX(b), normal.getY(b), normal.getZ(b)], 'closed root is smooth across panel boundaries');
          for (const id of [a, b]) {
            assert.equal(skinIndex.getX(id), BONE_INDEX.head, 'root pinned on both sides of each seam');
            assert.equal(skinWeight.getX(id), 1);
          }
        }
        for (const [row, min] of [[5, 0.002], [8, 0.025]]) {
          const a = rings[left](row, true, 0), b = rings[right](row, false, 0);
          assert.ok(dist(a, b) > min, 'tips are still clearly separate tentacles');
          assert.ok(used.has(rings[left](row, true, 1)) && used.has(rings[right](row, false, 1)),
            'the open section has a rendered underside on both panels');
        }
      }
    }
  }
});

test('Tide far mesh retains its complete pre-PR geometry and skinning', async () => {
  const { G, getHairStyle } = await apiPromise;
  G.settings.quality = 'high';
  const { geo } = getHairStyle({ hair: 0, hat: 0, brows: 0 }, 'far');
  const { position, normal, skinIndex, skinWeight } = geo.attributes;
  const hash = createHash('sha256');
  for (const { array } of [position, normal, skinIndex, skinWeight, geo.index])
    hash.update(Buffer.from(array.buffer, array.byteOffset, array.byteLength));
  // Captured against the base with no S3 hair adapter (6f79388), not from the candidate.
  assert.equal(hash.digest('hex'), '1be17bd622a2c30b4c14f8a81ae521b88c29c9d90deb4756f4895db717095fec');
});
