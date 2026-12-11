import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

const fixture = sourceLoadedActorFixture({
  sourceOnly: true,
  extraExports: "export {getHairStyle, HEAD_C} from './src/game/character-geo.js';",
});

test('Spike keeps three grafted, swept-back quiffs and a short scalp at every LOD', async () => {
  const { G, getHairStyle, HEAD_C } = await fixture;
  G.settings.quality = 'high';
  const endBounds = [];
  for (const [lod, budget] of [['hero', 9000], ['game', 6300], ['far', 2650]]) {
    const { geo, rest, meta } = getHairStyle({hair: 1, hat: 0, brows: 0}, lod);
    const { position: p, aHair, color } = geo.attributes;
    assert.equal(meta.length, 3, 'there are no duplicate under-crown spring chains');
    assert.ok(geo.index.count / 3 <= budget, `${lod}: triangle budget`);

    const isQuiff = i => aHair.getY(i) === -5;
    const isScalp = i => isQuiff(i) || (aHair.getY(i) === -6 && color.getZ(i) === 2);
    const indices = geo.index.array;
    const used = [...new Set(indices)].filter(isQuiff);
    assert.ok(used.length > 190, `${lod}: all the lobe tubes are emitted`);
    const peak = Math.max(...used.map(i => p.getY(i)));
    const back = Math.min(...used.map(i => p.getZ(i)));
    const spread = Math.max(...used.map(i => p.getX(i))) - Math.min(...used.map(i => p.getX(i)));
    assert.ok(peak > HEAD_C.y + 0.26 && peak < HEAD_C.y + 0.31, 'raise the crown, not a flat helmet');
    assert.ok(back < HEAD_C.z - 0.245 && spread > 0.25 && spread < 0.31, 'the last lobe overhangs a short scalp');
    endBounds.push({ peak, back });
    for (let si = 0; si < 3; si++) {
      const origin = rest[`hair${si}_0`], tip = rest[`hairTip${si}`];
      assert.ok(origin.z - tip.z > 0.25, 'each rigidly rooted chain sweeps backward');
      assert.ok(tip.y > HEAD_C.y + 0.16, 'these ends belong to the crown, not the nape');
    }

    // Collapse only double-written UV seam coordinates. Every exposed lobe edge
    // must meet two triangles; the single designed open rim is against head skin.
    const edgeUse = new Map();
    const point = i => [p.getX(i), p.getY(i), p.getZ(i)].map(v => Math.round(v * 1e6)).join(',');
    for (let row = 0; row < indices.length; row += 3) {
      const tri = [indices[row], indices[row + 1], indices[row + 2]];
      if (!tri.every(isScalp)) continue;
      for (let i = 0; i < 3; i++) {
        const a = tri[i], b = tri[(i + 1) % 3], A = point(a), B = point(b);
        if (A === B) continue;
        const key = A < B ? A + '/' + B : B + '/' + A;
        const entry = edgeUse.get(key) || { count: 0, lobe: false };
        entry.count++;
        entry.lobe ||= isQuiff(a) || isQuiff(b);
        edgeUse.set(key, entry);
      }
    }
    for (const { count, lobe } of edgeUse.values()) {
      assert.ok(count <= 2, `${lod}: closed graft does not overlap a neighboring root`);
      if (lobe) assert.equal(count, 2, `${lod}: no open tube or seam at a lobe root`);
    }
  }
  for (const b of endBounds.slice(1)) {
    assert.ok(Math.abs(b.peak - endBounds[0].peak) < 0.008, 'the crown does not pop between tiers');
    assert.ok(Math.abs(b.back - endBounds[0].back) < 0.008, 'the pointed rear ends survive simplification');
  }
});

test('Spike keeps the old hat-compatible low locks, not the new un-hatted crown', async () => {
  const { G, getHairStyle } = await fixture;
  G.settings.quality = 'high';
  for (const lod of ['hero', 'game', 'far']) for (const hat of [1, 2, 3, 4]) {
    const { geo, meta } = getHairStyle({ hair: 1, hat, brows: 0 }, lod);
    assert.ok(meta.length <= 3, 'hats do not get six overlapping moving strands');
    const { aHair } = geo.attributes;
    for (let i = 0; i < aHair.count; i++) assert.ok(aHair.getY(i) > -4.5, 'grafted quiffs cannot poke out through hats');
  }
});
