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

function replaceCacheKey(code, replaceOnce, indent, baseKey, label) {
  const withStability = `${indent}m.customProgramCacheKey = () => '${baseKey}|visual-stability1';`;
  const plain = `${indent}m.customProgramCacheKey = () => '${baseKey}';`;
  if (code.includes(withStability)) {
    return replaceOnce(
      code,
      withStability,
      `${indent}m.customProgramCacheKey = () => '${baseKey}|visual-stability1' + (iwCharClearcoatIblDisabled() ? '-ccibl-off' : '');`,
      label,
    );
  }
  return replaceOnce(
    code,
    plain,
    `${indent}m.customProgramCacheKey = () => '${baseKey}' + (iwCharClearcoatIblDisabled() ? '-ccibl-off' : '');`,
    label,
  );
}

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
  code = replaceCacheKey(code, replaceOnce, '  ', 'iw-cloth4', 'character-mats cloth cache key for clearcoat IBL switch');
  code = replaceCacheKey(code, replaceOnce, '  ', 'iw-hair4', 'character-mats hair cache key for clearcoat IBL switch');
  code = replaceCacheKey(code, replaceOnce, '    ', 'iw-plastic3', 'character-mats plastic cache key for clearcoat IBL switch');
  return code;
}
