// Build-only GPU optimization: guard clearcoat getIBLRadiance in character
// materials (cloth, hair/gear, weapon plastic) so pixels with material.clearcoat == 0
// skip the PMREM cubeUV lookup. Matches levelMaterial's proven guard.
// Paired A/B switch: ?iwGpuWasteDisable=charClearcoatIBL
// Never edit inkwave-public/ directly.

const SWITCH_FN = String.raw`function iwCharClearcoatIblDisabled() {
  const search = globalThis.location?.search;
  return typeof search === 'string' && new URLSearchParams(search).get('iwGpuWasteDisable')?.split(',').includes('charClearcoatIBL') === true;
}
`;

export function adaptCharClearcoatIbl(rel, code, replaceOnce) {
  if (rel !== 'src/game/character-mats.js') return code;
  code = replaceOnce(
    code,
    'function inject(shader, o) {',
    SWITCH_FN + 'function inject(shader, o) {',
    'character-mats clearcoat IBL disable switch helper',
  );
  code = replaceOnce(
    code,
    '  if (o.fOpaque) f = f.replace(\'#include <opaque_fragment>\', o.fOpaque + \'\\n#include <opaque_fragment>\');\n  shader.vertexShader = v; shader.fragmentShader = f;',
    '  if (o.fOpaque) f = f.replace(\'#include <opaque_fragment>\', o.fOpaque + \'\\n#include <opaque_fragment>\');\n' +
    '  if (!iwCharClearcoatIblDisabled() && f.includes(\'#include <lights_fragment_maps>\')) {\n' +
    '    const lfm = THREE.ShaderChunk.lights_fragment_maps;\n' +
    '    const needle = \'clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );\';\n' +
    '    if (lfm && lfm.includes(needle)) {\n' +
    '      f = f.replace(\'#include <lights_fragment_maps>\', lfm.replace(needle, \'if ( material.clearcoat > 0.0 ) \' + needle));\n' +
    '    }\n' +
    '  }\n' +
    '  shader.vertexShader = v; shader.fragmentShader = f;',
    'character-mats guard clearcoat getIBLRadiance when material.clearcoat == 0',
  );
  code = replaceOnce(
    code,
    "  m.customProgramCacheKey = () => 'iw-cloth4|visual-stability1';",
    "  m.customProgramCacheKey = () => 'iw-cloth4|visual-stability1' + (iwCharClearcoatIblDisabled() ? '-ccibl-off' : '');",
    'character-mats cloth cache key for clearcoat IBL switch',
  );
  code = replaceOnce(
    code,
    "  m.customProgramCacheKey = () => 'iw-hair4|visual-stability1';",
    "  m.customProgramCacheKey = () => 'iw-hair4|visual-stability1' + (iwCharClearcoatIblDisabled() ? '-ccibl-off' : '');",
    'character-mats hair cache key for clearcoat IBL switch',
  );
  code = replaceOnce(
    code,
    "    m.customProgramCacheKey = () => 'iw-plastic3|visual-stability1';",
    "    m.customProgramCacheKey = () => 'iw-plastic3|visual-stability1' + (iwCharClearcoatIblDisabled() ? '-ccibl-off' : '');",
    'character-mats plastic cache key for clearcoat IBL switch',
  );
  return code;
}
