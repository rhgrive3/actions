const any=(s,words)=>words.some(w=>s.includes(w));
const NON_COLLIDABLE_DECOR_MATS=['plantation','plantground','smallprant','insectplant','tropicalplants','flower0','ivy0','plantivy','grassfloor','groundseal','sealtranslucent','sealfont','sealobject','nukiflier','nukiset','floordecal','wallconcretedecal','grafitti'];
const NON_COLLIDABLE_DECOR_KEEP=['grate','coppernet','chainlink','meshfloor','waffledplate','glass','window','nukiami'];
const NON_COLLIDABLE_DECAL_RE=/(?:^|_)decal\d/;

/** Foliage blades, flowers, ivy and alpha-cutout floor/wall decals are visual
 * props, never solid colliders. Structural GroundGrass* terrain is preserved. */
export function isNativeNonCollidableDecor(name,material){
 const m=(material||'').toLowerCase();
 if(!m||any(m,NON_COLLIDABLE_DECOR_KEEP)||m.includes('groundgrass'))return false;
 return any(m,NON_COLLIDABLE_DECOR_MATS)||NON_COLLIDABLE_DECAL_RE.test(m);
}
