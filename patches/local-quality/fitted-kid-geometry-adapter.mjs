// Build-only: local-hair/mount.mjs shares its fitted body, garment and hair
// geometry between characters (see fitted-kid-geometry.mjs).
export function adaptFittedKidGeometry(rel, code, replaceOnce) {
  if (rel !== 'local-hair/mount.mjs') return code;
  const patch = (before, after, label) => { code = replaceOnce(code, before, after, 'fitted kid geometry: ' + label); };
  patch("import {farGeometry} from '../src/game/character-lod.js';",
    "import {farGeometry} from '../src/game/character-lod.js';\nimport {acquireFittedGeometry,cloneForFit,releaseFittedGeometry} from '../patches/local-quality/fitted-kid-geometry.mjs';", 'import');
  patch(' const ownedGeo=new Set(),ownedMat=new Set(),ownedTex=new Set();\n const release=()=>{\n',
    ' const ownedGeo=new Set(),ownedMat=new Set(),ownedTex=new Set();\n' +
    ' // One row per use: a character pins the same shared fit once per tier that shows it.\n' +
    ' const fittedGeo=[];\n' +
    ' const fitted=(stock,key,build)=>{const g=acquireFittedGeometry(T,stock,key,build);fittedGeo.push(g);return g;};\n' +
    ' const releaseFitted=(g)=>{const i=fittedGeo.indexOf(g);if(i<0)return false;fittedGeo.splice(i,1);releaseFittedGeometry(g);return true;};\n' +
    ' const release=()=>{\n  while(fittedGeo.length)releaseFittedGeometry(fittedGeo.pop());\n', 'leases');
  // The builders below own their clone until the pool takes it.
  patch(' const clone=(g)=>{const v=g.clone();ownedGeo.add(v);return v;},', ' const clone=(g)=>{const v=g.clone();ownedGeo.add(v);return v;},cloneFit=(g,...written)=>cloneForFit(T,g,written),', 'plain clone');
  patch(' function fittedNativeHair(source,tier){', ' function fittedNativeHair(source,tier){\n' +
    '  const flat=hatId>=1&&hatId<=3 ? nativeHairEntry(tier)?.geo??source : source;\n' +
    "  return fitted(flat,'hair|'+hatId+'|'+octoling,()=>buildNativeHair(flat));\n }\n function buildNativeHair(flat){", 'hair fit');
  patch('  const embedded=hatId>=1&&hatId<=3;\n  const flat=embedded ? nativeHairEntry(tier)?.geo??source : source;\n', '  const embedded=hatId>=1&&hatId<=3;\n', 'hair source');
  patch('const result=clone(flat),selected=[]', 'const result=cloneFit(flat,\'position\'),selected=[]', 'hair clone');
  patch(' function fittedSkin(st){\n', " function fittedSkin(st){return fitted(st,'skin|'+axisMm,()=>buildSkin(st));}\n function buildSkin(st){\n", 'skin fit');
  patch('ng=clone(st),np=', "ng=cloneFit(st,'position','normal','skinIndex','skinWeight'),np=", 'skin clone');
  patch(' const cg=clone(C.geometry),fit=makeCharacterNeckFlareFit();\n', ' const fit=makeCharacterNeckFlareFit();\n', 'garment clone');
  patch(" const sg=fittedSkin(S.geometry);form(cg,'collar');\n",
    " const fittedCloth=(st)=>fitted(st,'cloth|'+axisMm+'|'+length,()=>{const g=cloneFit(st,'position','normal');form(g,'collar');return g;});\n" +
    ' const sg=fittedSkin(S.geometry),cg=fittedCloth(C.geometry);\n', 'garment fit');
  patch('skinGeo=fittedSkin(skin.geometry),clothGeo=clone(cloth.geometry);\n   form(clothGeo,\'collar\');\n',
    'skinGeo=fittedSkin(skin.geometry),clothGeo=fittedCloth(cloth.geometry);\n', 'tier garment fit');
  patch('   if(g&&g!==brows&&ownedGeo.delete(g))g.dispose();', '   if(g&&g!==brows)releaseFitted(g);', 'tier release');
  return code;
}
