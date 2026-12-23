// Ten outfit silhouettes. character-geo.js hands every style the same cloth mesh;
// this points its style-aware getter at the wardrobe builder (character-wardrobe.js),
// one cached mesh per outfit, LOD tier and body level. The shared mesh stays as the
// occluder the skin AO is baked against. Runs after the body-proportion pass: the
// cloth is mapped to the same proportions first, then its contact AO is baked against
// the (already mapped) shared skin.
export const WARDROBE_REL = 'src/game/character-geo.js';

export function adaptWardrobe(rel, code, replaceOnce) {
  if (rel !== WARDROBE_REL) return code;
  code = replaceOnce(code, "export function getClothGeo(st, lod = 'hero') { return getKidShared(lod).cloth; }",
    `export function getClothGeo(st, lod = 'hero') {
  if (!st || typeof st !== 'object') return getKidShared(lod).cloth;
  const level = bodyLevel(lod), n = WARDROBE_CUTS.length, outfit = ((Math.trunc(st.outfit) || 0) % n + n) % n, key = outfit + '|' + lod + '|' + level;
  let cloth = _wardrobe.get(key);
  if (!cloth) {
    const B = new Builder();
    addWardrobe(B, level, outfit);
    cloth = s3ProportionGeometry(B.build('aEx', 'aCloth'), BONE_NAMES);
    bakeBodyAO(getKidShared(lod).skin, cloth, level, true);
    _wardrobe.set(key, cloth);
  }
  return cloth;
}
const _wardrobe = new Map();`, 'wardrobe cloth getter');
  code = replaceOnce(code, 'import { s3ProportionKid, s3ProportionRest }', 'import { s3ProportionKid, s3ProportionRest, s3ProportionGeometry }', 'wardrobe proportion import');
  return "import { addWardrobe } from './character-wardrobe.js';\nimport { WARDROBE_CUTS } from './wardrobe-cuts.js';\n" + code;
}
