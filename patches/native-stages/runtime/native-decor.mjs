const any=(s,words)=>words.some(w=>s.includes(w));
// Foliage blades, flowers, ivy and hanging cutout sheets: require an opacity /
// alpha signal when material metadata is present so an opaque structural floor
// can never be misclassified as non-collidable decor.
const NON_COLLIDABLE_FOLIAGE_MATS=['plantation','plantground','smallprant','insectplant','tropicalplants','flower0','ivy0','plantivy','grassfloor','nukiflier','nukiset'];
// Floor/wall decals and stickers: alpha-cutout or explicitly named decal/sheet.
const NON_COLLIDABLE_DECAL_MATS=['groundseal','sealtranslucent','sealfont','sealobject','floordecal','wallconcretedecal','grafitti'];
const NON_COLLIDABLE_DECAL_RE=/(?:^|_)decal\d/;
const NON_COLLIDABLE_OPAQUE_DECAL_NAME_RE=/(?:decal|sheet|seal|tape|sticker|grafitti|arrow|bolts|paper|flier)/i;
// Structural grates, glass and terrain floors must never be excluded as decor.
const NON_COLLIDABLE_DECOR_KEEP=['grate','coppernet','chainlink','meshfloor','waffledplate','glass','window','nukiami'];
const STRUCTURAL_GROUND_RE=/(?:^|_)ground(?!seal)/;

const NON_COLLIDABLE_DECOR_POLICY=Object.freeze({
 nonCollidable:true,
 renderMesh:true,
 inkUnderlayEligible:true,
 suppressExclusivePaint:true,
 suppressTurfScore:true,
});

function hasAlphaSignal(matInfo,objInfo){
 return Boolean(matInfo?.maps?.opacity||matInfo?.transparent||matInfo?.hasAlpha||objInfo?.alpha);
}

/** Multi-signal decor classifier separating rendering, collision, ink splat,
 * and Turf War scoring policies while protecting opaque structural floors. */
export function classifyNativeDecorPolicy(objInfo,matInfo){
 if(!objInfo)return null;
 const m=(objInfo.material||'').toLowerCase();
 if(!m||any(m,NON_COLLIDABLE_DECOR_KEEP)||STRUCTURAL_GROUND_RE.test(m))return null;
 const isFoliage=any(m,NON_COLLIDABLE_FOLIAGE_MATS);
 const isDecal=any(m,NON_COLLIDABLE_DECAL_MATS)||NON_COLLIDABLE_DECAL_RE.test(m);
 if(!isFoliage&&!isDecal)return null;
 if(matInfo!==undefined){
  const alpha=hasAlphaSignal(matInfo,objInfo);
  if(isFoliage&&!isDecal&&!alpha)return null;
  const meshName=(objInfo.name||'').split('__')[0];
  if(isDecal&&!alpha&&!NON_COLLIDABLE_OPAQUE_DECAL_NAME_RE.test(meshName))return null;
 }
 return NON_COLLIDABLE_DECOR_POLICY;
}

/** Foliage blades, flowers, ivy and alpha-cutout floor/wall decals are visual
 * props, never solid colliders. Structural Ground* terrain is preserved. */
export function isNativeNonCollidableDecor(name,material,matInfo,objInfo){
 return !!classifyNativeDecorPolicy({...(objInfo||null),name,material},matInfo);
}
