const materialPath = 'src/game/character-mats.js';
const anchor = '                diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.34, 0.316, 0.301), tc, 0.09), 0.78 * underside);';
const addition = '\n' + [
  '                // A narrow roll catches light on the existing inside cheek-rim face.',
  '                // Bare front cuffs carry b=2 and r=3.5–3.68; rear, hatted and far do not.',
  '                if (vGearCol.b < 2.10 && vGearCol.r > 3.47 && vGearCol.r < 3.58) {',
  '                  float templeY = smoothstep(1.149,1.182,vBindPos.y) * (1.0-smoothstep(1.258,1.275,vBindPos.y));',
  '                  float templeX = 1.0-smoothstep(0.002,0.007,abs(abs(vBindPos.x)-0.116));',
  '                  float templeZ = smoothstep(0.117,0.133,vBindPos.z);',
  '                  float templePhase = smoothstep(0.24,0.44,vGearCol.g) * (1.0-smoothstep(0.92,0.99,vGearCol.g));',
  '                  vec3 rolledEdge = mix(vec3(0.34,0.302,0.278), tc, 0.09);',
  '                  diffuseColor.rgb = mix(diffuseColor.rgb, rolledEdge, 0.46*templeX*templeY*templeZ*templePhase);',
  '                }',
].join('\n');
export function adaptBobTempleRim(rel, code, replaceOnce) {
  if (rel !== materialPath) return code;
  return replaceOnce(code, anchor, anchor + addition, 'Bob temple lip');
}
