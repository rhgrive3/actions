// Splatoon 3 hair read for the tentacle hair (presentation only).
//
// Reference: the official Splatoon 3 site's Inkling and Octoling key art (splatoon.nintendo.com/en/world/, viewed
// 2026-12-11). Observed, not measured from game data:
//  * every tentacle is two-tone: the ink colour on the outer face, a pale cream on the inner (scalp-facing) face, so
//    each lock and the fringe are outlined by a light band where the ribbon turns under;
//  * the fringe ends in a crisp pale rim where it turns under, instead of darkening into it (only toward the face;
//    around the sides and nape a pale line on a flush hairline reads as a seam);
//  * the ink colour itself reads bright and clean; the dark, dense interior only shows deep in the crevices.
// INKWAVE keeps its own version of the idea: the pale side is a cream tinted by the team ink (never plain white), and
// the shapes, cups and translucency are the existing INKWAVE hair. Geometry, bones, hit volumes and the material's
// program key are untouched.
//
// Each anchor must occur exactly once in the composed source; anything else fails the build closed.

function once(code, before, after, label) {
  const at = code.indexOf(before);
  if (at < 0 || code.indexOf(before, at + before.length) !== -1)
    throw new Error(`INKWAVE S3 hair look conflict (${label}): expected one connection`);
  return code.slice(0, at) + after + code.slice(at + before.length);
}

// The cream the inner side and the rim blend toward, and how far (0 = ink colour, 1 = cream).
const S3_HAIR = { cream: [1.0, 0.965, 0.92], pale: 0.8 };
const CREAM = `vec3(${S3_HAIR.cream.map((v) => v.toFixed(3)).join(', ')})`;
const PALE = S3_HAIR.pale.toFixed(2);

const EDITS = {
  'src/game/character-mats.js': [
    ['cap: brighter ink over the dark lip',
      '            diffuseColor.rgb = mix(mix(core, tc, 0.5), tc, 0.45 + 0.55 * edge);\n',
      '            diffuseColor.rgb = mix(mix(core, tc, 0.7), tc, 0.6 + 0.4 * edge);\n'],
    ['cap: pale rim along the hairline',
      '            diffuseColor.rgb *= mix(0.8, 1.0, vHair.z);\n            // Connected-panel undersides use their own continuous UVs. The\n',
      '            diffuseColor.rgb *= mix(0.8, 1.0, vHair.z);\n' +
      '            // S3 read: a clean pale rim where the cap rolls over the hairline (ink-tinted cream, not white)\n' +
      `            vec3 iwPale = mix(tc, ${CREAM}, ${PALE});\n` +
      '            // only toward the face: around the sides and nape the cap meets the scalp flush, and a pale line there reads\n' +
      '            // as a seam rather than a fringe turning under\n' +
      '            vec2 iwHq = vBindPos.xz - vec2(0.0, 0.012);\n' +
      '            float iwFront = smoothstep(-0.15, 0.5, iwHq.y / max(length(iwHq), 1e-4));\n' +
      '            float iwRim = (1.0 - smoothstep(0.02, 0.2, vGearCol.g)) * iwFront;\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb, iwPale * mix(0.86, 1.0, vHair.z), iwRim);\n' +
      '            // Connected-panel undersides use their own continuous UVs. The\n'],
    ['cap: pale panel undersides',
      '            if (panelInner > 0.0) {\n              float along = vStrand.z, across = vStrand.w;\n',
      '            if (panelInner > 0.0) {\n              diffuseColor.rgb = mix(diffuseColor.rgb, iwPale * mix(0.86, 1.0, vHair.z), panelInner);\n              float along = vStrand.z, across = vStrand.w;\n'],
    ['strands: pale inner face',
      '            diffuseColor.rgb = mix(diffuseColor.rgb, mix(base, light, 0.2), 0.22 * smoothstep(-0.3, -0.85, cs) * step(iwCup, 0.5));\n',
      '            diffuseColor.rgb = mix(diffuseColor.rgb, mix(base, light, 0.2), 0.22 * smoothstep(-0.3, -0.85, cs) * step(iwCup, 0.5));\n' +
      '            // S3 read: ink outside, pale ink-tinted cream on the inner (scalp-facing) face; the change sits at the\n' +
      '            // ribbon edges, so every lock is outlined by a light band. Brows (dark tint) keep their colour.\n' +
      '            float iwInnerS = (1.0 - smoothstep(-0.32, 0.12, cs)) * step(-0.5, vTint);\n' +
      `            vec3 iwPaleS = mix(base, ${CREAM}, ${PALE});\n` +
      '            diffuseColor.rgb = mix(diffuseColor.rgb, iwPaleS * mix(0.86, 1.0, smoothstep(0.0, 0.3, t)), iwInnerS);\n'],
  ],
};

export function adaptS3HairLook(rel, code) {
  const edits = EDITS[rel];
  if (!edits) return code;
  for (const [label, before, after] of edits) code = once(code, before, after, label);
  return code;
}
