import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

test('Twin sweeps inward at the tip and carries four well-spaced cups per tail', async () => {
  const { getHairStyle, G } = await sourceLoadedActorFixture({
    extraExports: "export {getHairStyle} from './src/game/character-geo.js';",
  });
  G.settings.quality = 'high';
  const style = { hair: 2, brows: 0, hat: 0 };
  const { geo, rest } = getHairStyle(style, 'hero');
  const { position, color, aHair, skinWeight } = geo.attributes;
  const left = new Set(), right = new Set();
  const isDisc = (a, c, i) => a.getY(i) >= 1 && c.getY(i) === 0.5 && c.getZ(i) === 0;
  for (let i = 0; i < position.count; i++) {
    if (!isDisc(aHair, color, i)) continue;
    const x = position.getX(i);
    assert.ok(Math.abs(x) > 0.13, 'only the tails carry these cups');
    (x < 0 ? left : right).add(Math.round(color.getX(i) * 1000));
    assert.ok(Number.isFinite(skinWeight.getX(i)) && skinWeight.getX(i) > 0, 'cup remains bound to its tail');
  }
  for (const side of [left, right]) assert.deepEqual([...side].sort((a, b) => a-b), [520, 645, 770, 895]);
  for (const si of [0, 1]) {
    const shoulder = rest[`hair${si}_2`], tip = rest[`hairTip${si}`];
    assert.ok(Math.abs(tip.x) < Math.abs(shoulder.x) - 0.005, 'tip turns inward from the broad sweep');
    assert.ok(tip.z > shoulder.z + 0.01 && tip.y < shoulder.y, 'tip sweeps forward as it drops');
  }
  for (const lod of ['game', 'far']) {
    const { geo } = getHairStyle(style, lod);
    const { aHair, color, position } = geo.attributes;
    let printedSurface = 0;
    for (let i = 0; i < position.count; i++) {
      if (aHair.getY(i) === -3 && color.getY(i) === 1 && color.getX(i) > 0.58) printedSurface++;
      assert.ok(!isDisc(aHair, color, i), 'the simplified path does not double up on geometry');
    }
    assert.ok(printedSurface, `${lod} uses the tail shader for the same layout`);
  }
});
