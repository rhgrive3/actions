import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

test('Bare Knot bends both free returns down without puffing the middle or pinching their tips', async () => {
  const { HEAD_C, getHairStyle, BONE_INDEX } = await sourceLoadedActorFixture({
    sourceOnly: true,
    extraExports: "export { HEAD_C, getHairStyle, BONE_INDEX } from './src/game/character-geo.js';"
  });

  for (const lod of ['hero', 'game']) {
    const { position, skinIndex, skinWeight, aHair } = getHairStyle({ hair: 6, hat: 0, brows: 0 }, lod).geo.attributes;
    for (const leaf of [0, 3]) {
      const bones = new Set([BONE_INDEX['hairTip' + leaf], ...[0, 1, 2].map(n => BONE_INDEX['hair' + leaf + '_' + n])]);
      const points = [];
      for (let i = 0; i < position.count; i++) {
        if (aHair.getY(i) !== -2.40625) continue;
        const owns = [0, 1, 2, 3].some(j => bones.has(skinIndex.array[4 * i + j]) && skinWeight.array[4 * i + j] > 0.001);
        if (owns) points.push({ depth: HEAD_C.z - position.getZ(i), y: position.getY(i) - HEAD_C.y });
      }
      const which = lod + (leaf === 3 ? ' lower' : ' upper');
      // Sample a narrow slab, not one loft ring: the two LODs have different
      // numbers of rings, and the free end is oblique to the inboard section.
      const band = depth => {
        const y = points.filter(p => Math.abs(p.depth - depth) < 0.009).map(p => p.y);
        assert.ok(y.length > 8, which + ' occupied section');
        const low = Math.min(...y), high = Math.max(...y);
        return { low, thickness: high - low };
      };
      const middle = band(0.25);
      const tip = band(Math.max(...points.map(p => p.depth)) - 0.019);
      assert.ok(middle.thickness > 0.08 && middle.thickness < (leaf === 3 ? 0.135 : 0.11), which + ' middle');
      assert.ok(tip.low < middle.low - 0.015, which + ' must curl down');
      assert.ok(tip.thickness > 0.5 * middle.thickness, which + ' must keep a rounded end');
    }
  }
});
