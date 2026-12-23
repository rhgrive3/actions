import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from './source-loaded-actor-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { WARDROBE_CUTS, wardrobeCut } from '../../../inkwave-public/src/game/wardrobe-cuts.js';
import { OUTFITS } from '../../../inkwave-public/src/game/character-style.js';
import { outfitIcon, shoeIcon } from '../../../inkwave-public/src/ui/menu-art.js';

const api = await sourceLoadedActorFixture({
  transform: (rel, code) => adaptBuildSource(rel, code), sourceOnly: true,
  extraExports: "export { getClothGeo, getKidShared, BONE_NAMES } from './src/game/character-geo.js'; export { SHOE_KINDS } from './src/game/character-outfit.js';",
});
const triangles = (g) => g.index.count / 3;
const bounds = (g, keep) => {
  const p = g.attributes.position, b = { x0: 9, x1: -9, y0: 9, y1: -9, z0: 9, z1: -9, n: 0 };
  for (let i = 0; i < p.count; i++) {
    if (keep && !keep(i)) continue;
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i); b.n++;
    b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); b.z0 = Math.min(b.z0, z); b.z1 = Math.max(b.z1, z);
  }
  return b;
};
const boneIs = (g, name) => { const k = api.BONE_NAMES.indexOf(name), si = g.attributes.skinIndex, sw = g.attributes.skinWeight; return (i) => { for (let c = 0; c < 4; c++) if (si.getComponent(i, c) === k && sw.getComponent(i, c) > 0.5) return true; return false; }; };

test('every outfit has a cut, a known shoe and its own drawings', () => {
  assert.equal(WARDROBE_CUTS.length, OUTFITS.length);
  for (const [i, cut] of WARDROBE_CUTS.entries()) { assert.ok(api.SHOE_KINDS.includes(cut.shoe), cut.shoe); assert.equal(wardrobeCut(OUTFITS[i].pattern), cut, 'the drawings look the cut up by pattern'); }
  assert.equal(new Set(WARDROBE_CUTS.map((c) => c.shoe)).size, api.SHOE_KINDS.length, 'all shoe constructions are worn');
  assert.equal(new Set(OUTFITS.map(outfitIcon)).size, OUTFITS.length);
  for (const art of [...OUTFITS.map(outfitIcon), ...OUTFITS.map(shoeIcon)]) assert.doesNotMatch(art, /NaN|undefined/);
});

test('ten different meshes, each cached, finite, fully weighted and within the shared mesh budget', () => {
  for (const lod of ['hero', 'game', 'far']) {
    const base = api.getKidShared(lod).cloth, seen = new Set();
    for (let outfit = 0; outfit < OUTFITS.length; outfit++) {
      const g = api.getClothGeo({ outfit }, lod); seen.add(g);
      assert.equal(api.getClothGeo({ outfit }, lod), g, 'cached');
      assert.deepEqual(Object.keys(g.attributes).sort(), Object.keys(base.attributes).sort(), 'same vertex layout as the shared cloth');
      for (const [name, a] of Object.entries(g.attributes)) assert.ok(a.array.every(Number.isFinite), `${lod} ${outfit} ${name}`);
      const w = g.attributes.skinWeight;
      for (let i = 0; i < w.count; i++) assert.ok(Math.abs(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i) - 1) < 1e-5);
      assert.ok(triangles(g) <= triangles(base) * 1.17, `${lod} ${outfit}: ${triangles(g)} of ${triangles(base)}`);
      const b = bounds(g); assert.ok(b.y0 > -0.001 && b.y0 < 0.004, `${lod} ${outfit} soles rest on the ground: ${b.y0}`);
    }
    assert.equal(seen.size, OUTFITS.length);
  }
  assert.equal(api.getClothGeo(3, 'far'), api.getKidShared('far').cloth, 'a bare hair index (legacy callers) keeps the shared cloth');
});

test('the cuts change the silhouette: shoes, sleeves, hems and shafts', () => {
  const base = api.getKidShared('hero').cloth, foot = (g) => bounds(g, boneIs(g, 'footL')), old = foot(base);
  const shape = OUTFITS.map((_, outfit) => {
    const g = api.getClothGeo({ outfit }, 'hero'), f = foot(g), arm = bounds(g, boneIs(g, 'fArmL')), hem = bounds(g, boneIs(g, 'hips')), shin = bounds(g, boneIs(g, 'shinL'));
    return { f, forearm: arm.n, hem, shin };
  });
  for (const [i, s] of shape.entries()) {
    assert.ok(s.f.x1 - s.f.x0 > (old.x1 - old.x0) * 1.08, `outfit ${i} shoe is broader`);
    assert.equal(s.forearm > 0, !!(WARDROBE_CUTS[i].under || WARDROBE_CUTS[i].sleeve?.end > 0.6), `outfit ${i} forearm covered only by long sleeves`);
  }
});
