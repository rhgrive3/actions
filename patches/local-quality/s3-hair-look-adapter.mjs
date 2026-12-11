// Splatoon 3 hair read for the tentacle hair (presentation only).
//
// Reference: the official Splatoon 3 site's Inkling and Octoling key art (splatoon.nintendo.com/en/world/, viewed
// 2026-12-11). Observed, not measured from game data:
//  * every tentacle is two-tone: the ink colour on the outer face, a pale cream on the inner (scalp-facing) face, so
//    each lock and the fringe are outlined by a light band where the ribbon turns under;
//  * the fringe ends in a crisp pale rim where it turns under, instead of darkening into it (only toward the face;
//    around the sides and nape a pale line on a flush hairline reads as a seam);
//  * the ink colour itself reads bright and clean; the dark, dense interior only shows deep in the crevices;
//  * the fringe edge over the forehead is cut into a few points with V notches between them, not one smooth arc;
//  * the gloss is a broad, soft sheen with only small crisp spots, not a hard plastic coat;
//  * the silhouette is not one smooth helmet: the hair hugs the round skull and breaks into rounded tentacle bundles
//    that radiate from the crown, with creases between them and the nape splitting between the bundles;
//  * long hair hangs as separate, tapering tentacles with gaps between them, not one continuous curtain.
// INKWAVE keeps its own version of the idea: the pale side is a cream tinted by the team ink (never plain white), the
// points are INKWAVE's own cap line with a shallow tooth profile (front only; the far detail level keeps the plain
// line), the bundles deepen INKWAVE's existing eight grooves (game detail only, clamped above the skin), the long
// curtain keeps its six panels but narrows each one below the root, and the cups and translucency are the existing
// INKWAVE hair. Bones, hit volumes and the material's program key are untouched.
//
// Each anchor must occur exactly once in the composed source; anything else fails the build closed.

function once(code, before, after, label) {
  const at = code.indexOf(before);
  if (at < 0 || code.indexOf(before, at + before.length) !== -1)
    throw new Error(`INKWAVE S3 hair look conflict (${label}): expected one connection`);
  return code.slice(0, at) + after + code.slice(at + before.length);
}

function times(code, before, after, count, label) {
  if (code.split(before).length - 1 !== count)
    throw new Error(`INKWAVE S3 hair look conflict (${label}): expected ${count} connections`);
  return code.split(before).join(after);
}

// The cream the inner side and the rim blend toward, and how far (0 = ink colour, 1 = cream).
const S3_HAIR = { cream: [1.0, 0.965, 0.92], pale: 0.8 };
// Fringe teeth: depth (radians of elevation the points drop below the hairline), tooth width and phase (radians of
// azimuth), and how far round from the front they reach.
const S3_TEETH = { depth: 0.13, period: 0.62, phase: 0.31, reach: 0.95 };
// Tentacle bundles: total relief (m) between a bundle's crown and the crease beside it, how much of that relief rises
// above the plain cap, and the least clearance (m) a crease keeps above the skin.
const S3_BUNDLES = { depth: 0.016, rise: 0.45, skin: 0.0022 };
// Nape: V notches cut up between the bundle ends (radians of elevation), from the sides round to the back, and how
// sharp the notch is (higher = narrower notch, broader rounded tips).
// Long hair: width of each hanging panel below its root, as a share of its sector.
const S3_STRANDS = { panel: 0.74 };
const S3_NAPE = { depth: 0.32, from: 1.2, full: 2.0, sharp: 1.2 };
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
    ['cap: shaded bundle creases',
      '            iwAO *= (1.0 - 0.1 * groove) * vHair.z;\n',
      '            iwAO *= (1.0 - 0.32 * groove) * vHair.z;   // S3 read: the creases between bundles read as shadow\n'],
    ['gloss: softer base lobe',
      'roughness: 0.34, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, sheen: 1, sheenRoughness: 0.4',
      'roughness: 0.44, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, sheen: 1, sheenRoughness: 0.4'],
    ['gloss: broader, gentler clearcoat',
      'else { material.clearcoat = mix(1.0, 0.55, iwSuck * (1.0 - step(0.5, iwCup))) * mix(0.35, 1.0, iwAO); material.clearcoatRoughness = min((iwCup > 0.5 ? 0.09 : 0.06) + geometryRoughness, 1.0); }',
      'else { material.clearcoat = 0.6 * mix(1.0, 0.55, iwSuck * (1.0 - step(0.5, iwCup))) * mix(0.35, 1.0, iwAO); material.clearcoatRoughness = min((iwCup > 0.5 ? 0.2 : 0.18) + geometryRoughness, 1.0); }'],
  ],
  'src/game/character-geo.js': [
    ['cap: pointed fringe edge',
      '  const line = swoop ? (az) => hairline(az) - 0.22 * Math.exp(-(((az + 0.48) / 0.7) ** 2)) - 0.97 * Math.exp(-(((az + 1.27) / 0.5) ** 2)) : hairline;\n',
      '  const iwLine0 = swoop ? (az) => hairline(az) - 0.22 * Math.exp(-(((az + 0.48) / 0.7) ** 2)) - 0.97 * Math.exp(-(((az + 1.27) / 0.5) ** 2)) : hairline;\n' +
      '  // S3 read: the fringe edge over the forehead is cut into points with V notches between them, not one smooth arc\n' +
      '  // (the far detail level has too few columns to carry the teeth and keeps the plain line)\n' +
      '  // round the sides and back the bundles end in rounded tips with notches cut up between them, on the same creases\n' +
      '  const iwPoleQ = new THREE.Quaternion().setFromUnitVectors(new V3(...(pole || [0, 1, 0])).normalize(), new V3(0, 1, 0));\n' +
      '  const line = D && D.lod === \'far\' ? iwLine0 : (az) => iwLine0(az) - S3_TEETH.depth * sstep(S3_TEETH.reach, S3_TEETH.reach - 0.35, Math.abs(az)) * iwTooth((az + S3_TEETH.phase) / S3_TEETH.period) + S3_NAPE.depth * sstep(S3_NAPE.from, S3_NAPE.full, Math.abs(az)) * iwNotch(iwPoleQ, az, iwLine0(az));\n'],
    ['bob: pointed fringe edge',
      '  const line = bob ? (az) => { const a = Math.abs(az); return lerp(0.52 + 0.045 * Math.exp(-(((az + 0.18) / 0.13) ** 2)),',
      '  const line = bob ? (az) => { const a = Math.abs(az); return (D && D.lod === \'far\' ? 0 : -S3_TEETH.depth * sstep(0.62, 0.3, a) * iwTooth((az + S3_TEETH.phase) / S3_TEETH.period)) + lerp(0.52 + 0.045 * Math.exp(-(((az + 0.18) / 0.13) ** 2)),'],
    ['cap: tooth profile helper',
      'function buildBobCap(pole = null, hat = null, D = null, bob = true) {\n',
      `const S3_TEETH = ${JSON.stringify(S3_TEETH)};\n` +
      'function iwTooth(u) { const f = u - Math.floor(u); return 1 - Math.abs(2 * f - 1); }\n' +
      `const S3_NAPE = ${JSON.stringify(S3_NAPE)};\n` +
      '// 1 on a bundle crease (the same field as the cap grooves, about the style\'s groove pole), 0 mid-bundle\n' +
      'const _iwNd = new V3();\n' +
      'function iwNotch(q, az, el) { dirAE(az, el, _iwNd).applyQuaternion(q); const a = Math.atan2(_iwNd.x, _iwNd.z), e = Math.asin(clamp(_iwNd.y, -1, 1)); return Math.pow(1 - Math.abs(Math.sin(a * 4 + 0.2 * Math.sin(e * 5))), S3_NAPE.sharp); }\n' +
      'function buildBobCap(pole = null, hat = null, D = null, bob = true) {\n'],
    ['cap: rounded tentacle bundles',
      '  const gd = 0.00045 * sstep(50, 90, nA), dd = new V3();\n',
      `  const gd = ${S3_BUNDLES.depth} * sstep(50, 90, nA), dd = new V3();   // S3 read: bundles that break the silhouette\n`, 2],
    ['cap: rounded bundle profile',
      '    return gd * Math.pow(1 - Math.abs(Math.sin(a * 4 + 0.2 * Math.sin(e * 5))), 4) * sstep(1.45, 0.9, e) * sstep(line(az) + 0.03, line(az) + 0.14, el);\n',
      // rounded tubes: the bundle crowns rise above the plain cap and the creases sink toward (never into) the skin
      `    return Math.min(gd * (1 - Math.sqrt(Math.abs(Math.sin(a * 4 + 0.2 * Math.sin(e * 5)))) - ${S3_BUNDLES.rise}) * sstep(1.45, 0.9, e) * sstep(line(az) - 0.02, line(az) + 0.1, el), capOffset(az, el) - ${S3_BUNDLES.skin});\n`, 2],
    ['tide: separate hanging tentacles',
      '        const width=lerp(1,0.62,part)*cap;\n',
      '        // S3 read: below the root each hanging panel narrows inside its sector, so the curtain parts into tentacles\n' +
      `        const width=lerp(1,${S3_STRANDS.panel},sstep(0.02,0.4,u))*lerp(1,0.62,part)*cap;\n`],
  ],
};

// The geometry edits anchor on the cap lines that the reviewed fdb74165 shape
// commit introduced. Test-only historical compositions still replay the source
// from before that commit, whose single-signature cap has no bob or swoop line
// to cut. Only that exact older cap passes through; any other shape still has
// to match every anchor once.
const PRE_SHAPE_CAP = 'function buildCap(pole = null, hat = null, D = null) {\n';

export function adaptS3HairLook(rel, code) {
  const edits = EDITS[rel];
  if (!edits) return code;
  if (rel === 'src/game/character-geo.js' && code.includes(PRE_SHAPE_CAP) && !code.includes('function buildBobCap(')) return code;
  for (const [label, before, after, count = 1] of edits) code = count === 1 ? once(code, before, after, label) : times(code, before, after, count, label);
  return code;
}
