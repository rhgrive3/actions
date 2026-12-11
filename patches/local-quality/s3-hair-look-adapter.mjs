// Splatoon 3 hair read for the tentacle hair (presentation only).
//
// Reference: the official Splatoon 3 site's Inkling and Octoling key art (splatoon.nintendo.com/en/world/, viewed
// 2026-12-11). Observed, not measured from game data:
//  * most tentacles have the ink colour outside and a lighter underside, so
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
// curtain keeps its six panels but narrows each one below the root. The sucker size and relief are authored for
// each hairstyle. Tide instead has a gray lining and contrasting distal rind, as seen when the
// Splatoon 3 Hippie rotates in the gear screen (everyday-star.com/game/spla3lookschange/#toc3).
// No extra bones or hit volumes are added; the material program key is unchanged.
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
// Twin's four cup stations (normalized along the whole tail). The mesh and
// the low-detail shader share the stations instead of switching to tiny dots.
const TWIN_CUPS = { first: 0.52, step: 0.125, count: 4, ratio: 0.43, angle: 0.30 };
const CREAM = `vec3(${S3_HAIR.cream.map((v) => v.toFixed(3)).join(', ')})`;
const PALE = S3_HAIR.pale.toFixed(2);
// Crest saucers are registered in bind-pose coordinates: x across the
// forehead, elevation on the cap, and u along the outside of the folded lock.
// One authoring table drives the shallow mesh relief and the colour mask.
const CREST_CAP_CUP = [-0.032, 1.02, 0.020, 0.122];
const CREST_OUTER_CUPS = [[0.015, 0.47, 0.015, 0.103], [-0.009, 0.68, 0.015, 0.073]];
function crestCupDistance([x, y, rx, ry], px, py, glsl = false) {
  const f = v => v.toFixed(3);
  const a = `(${px} - (${f(x)})) / ${f(rx)}`, b = `(${py} - ${f(y)}) / ${f(ry)}`;
  return glsl ? `length(vec2(${a}, ${b}))` : `Math.hypot(${a}, ${b})`;
}

const EDITS = {
  'src/game/character-mats.js': [
    ['saucers: isolate the moist lip from the underlying hair material',
      '        float iwSuck = 0.0; float iwGear = 0.0; float iwGearCls = 0.0; float iwH = 0.0; float iwTipK = 0.0; float iwAO = 1.0; float iwCup = 0.0;\n',
      '        float iwSuck = 0.0; float iwGear = 0.0; float iwGearCls = 0.0; float iwH = 0.0; float iwTipK = 0.0; float iwAO = 1.0; float iwCup = 0.0; float iwSaucerLip = 0.0; float iwTideLining = 0.0; float iwTideCoat = 0.0;\n'],
    ['shared: cream and cap rim masks',
      ' + EMBLEM + HAT_GLSL + GUMMY_PARS,\n',
      ' + EMBLEM + HAT_GLSL + GUMMY_PARS + /* glsl */`\n' +
      `        vec3 iwHairCream(vec3 tint) { return mix(tint, ${CREAM}, ${PALE}); }\n` +
      '        float iwHairFrontRim(vec3 p, float aboveLip) {\n' +
      '          vec2 q = p.xz - vec2(0.0, 0.012);\n' +
      '          float front = smoothstep(-0.15, 0.5, q.y / max(length(q), 1e-4));\n' +
      '          return 0.54 * (1.0 - smoothstep(0.02, 0.16, aboveLip)) * front;\n' +
      '        }\n' +
      '        float iwHairInner(float cs) { return 1.0 - smoothstep(-0.32, 0.12, cs); }\n' +
      '        vec3 iwTideContrast(vec3 tint) {\n' +
      '          float inkPeak = max(max(tint.r, tint.g), max(tint.b, 0.08));\n' +
      '          return 1.0 - clamp(tint / inkPeak, 0.0, 1.0);\n' +
      '        }\n' +
      '        float iwTideWarmPigment(vec3 tint) {\n' +
      '          // Relative channel differences keep the transition continuous across team colors.\n' +
      '          // Orange in S3 keeps a russet rind and rose-violet flecks. Yellow does not use this lobe.\n' +
      '          float peak = max(max(tint.r, tint.g), max(tint.b, 0.08));\n' +
      '          vec2 hue = (tint.rg - tint.gb) / peak;\n' +
      '          return smoothstep(0.43, 0.83, hue.x) * smoothstep(-0.06, 0.075, hue.y);\n' +
      '        }\n' +
      '        float iwTideFleck(vec2 q) {\n' +
      '          // Staggered, gently sheared marks are authored in ribbon coordinates, not imported art.\n' +
      '          vec2 a = (q - vec2(0.49, 0.40)) * vec2(45.0, 9.8); a.x += 0.19*a.y;\n' +
      '          vec2 b = (q - vec2(0.54, 0.67)) * vec2(40.0, 9.5); b.y -= 0.17*b.x;\n' +
      '          vec2 c = (q - vec2(0.62, 0.24)) * vec2(38.0, 8.8); c.x += 0.13*c.y;\n' +
      '          vec2 d = (q - vec2(0.65, 0.78)) * vec2(37.0, 11.0); d.y += 0.12*d.x;\n' +
      '          vec2 e = (q - vec2(0.70, 0.49)) * vec2(34.0, 8.2); e.y -= 0.12*e.x;\n' +
      '          vec2 f = (q - vec2(0.78, 0.76)) * vec2(32.0, 9.3); f.x -= 0.21*f.y;\n' +
      '          vec2 g = (q - vec2(0.81, 0.29)) * vec2(36.0, 8.8); g.y += 0.16*g.x;\n' +
      '          vec2 h = (q - vec2(0.90, 0.52)) * vec2(32.0, 8.0); h.x += 0.16*h.y;\n' +
      '          return min(min(min(dot(a,a), dot(b,b)), min(dot(c,c), dot(d,d))),\n' +
      '                     min(min(dot(e,e), dot(f,f)), min(dot(g,g), dot(h,h))));\n' +
      '        }\n' +
      '        `,\n'],
    ['twin: cream on the joined cap and tails without a sharp join',
      '            diffuseColor.rgb = mix(tc, core, 0.4);\n            iwGumOn = 1.0; iwGumThin = 0.12; iwGumTrans = tsat;\n',
      '            diffuseColor.rgb = mix(tc, core, 0.4);\n' +
      '            // aHair.y interpolates from the cap marker (-4) to the tube marker (-3).\n' +
      '            // The joined cap stores height above the lip in color.g; the tube stores its section cosine in uv.y.\n' +
      '            // Enable each mask only where it has meaning, then fade in the tube colour beyond the join.\n' +
      '            float capRim = iwHairFrontRim(vBindPos, vGearCol.g) * (1.0 - smoothstep(-3.9, -3.6, vHair.y));\n' +
      '            float tailInner = iwHairInner(vStrand.w) * smoothstep(-3.35, -3.05, vHair.y) * smoothstep(0.2, 0.42, vStrand.x);\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb, iwHairCream(tc), max(capRim, tailInner));\n' +
      '            iwGumOn = 1.0; iwGumThin = 0.12; iwGumTrans = tsat;\n'],
    ['twin: render the same four shallow discs at low detail',
      '            if (vHair.y > -3.5 && vStrand.y > 0.75 && vStrand.x > 0.58 && vStrand.w < -0.15) {\n' +
      '              float fa = fract(vStrand.z / 0.021 + (vSinA > 0.0 ? 0.5 : 0.0)) - 0.5;\n' +
      '              float d = length(vec2(fa * 1.2, (abs(vSinA) - 0.42) / 0.24));\n' +
      '              float w = max(fwidth(d), 1e-3);\n' +
      '              iwSuck = (1.0 - smoothstep(0.45-w, 0.45+w, d)) * smoothstep(-0.15, -0.5, vStrand.w);\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, light, iwSuck * 0.65);\n' +
      '              iwH += 0.00045 * iwSuck;\n' +
      '            }\n',
      '            if (vHair.y > -3.5 && vStrand.y > 0.75 && vStrand.w < -0.6) {\n' +
      `              float station = (vStrand.x - ${TWIN_CUPS.first}) / ${TWIN_CUPS.step};\n` +
      `              float along = (station - clamp(floor(station + 0.5), 0.0, ${(TWIN_CUPS.count-1).toFixed(1)})) / 0.24;\n` +
      `              float lateral = (vSinA - ${Math.sin(TWIN_CUPS.angle).toFixed(4)} * sign(vBindPos.x)) / 0.41;\n` +
      '              float d = length(vec2(along, lateral));\n' +
      '              float w = clamp(fwidth(d), 0.001, 0.33);\n' +
      '              iwSuck = (1.0 - smoothstep(1.0-w, 1.0+w, d)) * smoothstep(0.6, 0.84, -vStrand.w);\n' +
      '              float dish = (1.0 - smoothstep(0.38, 0.73, d)) * iwSuck;\n' +
      '              float rim = smoothstep(0.55 - w, 0.79 + w, d) * iwSuck;\n' +
      '              float resolved = 1.0 - smoothstep(0.12, 0.33, w);\n' +
      '              vec3 gel = mix(tc, iwHairCream(tc), 0.68);\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, gel, iwSuck * 0.68);\n' +
      '              diffuseColor.rgb *= 1.0 - 0.10 * dish;\n' +
      '              iwSaucerLip = rim * resolved;\n' +
      '              iwH += (0.00052 * rim - 0.00042 * dish) * resolved;\n' +
      '            }\n'],
    ['twin: a shallow saucer instead of a bright punched-out ring',
      '              vec3 rimC = mix(tc, vec3(1.0), 0.42);\n' +
      '              vec3 dish = mix(core * 0.38, core * 0.8, smoothstep(0.15, 0.6, ring));   // dark mouth → deep dish wall\n',
      '              bool twinDisc = vGearCol.b < 0.25;\n' +
      '              vec3 rimC = twinDisc ? mix(tc, iwHairCream(tc), 0.68) : mix(tc, vec3(1.0), 0.42);\n' +
      '              vec3 dish = twinDisc ? mix(rimC, tc, 0.14) * mix(0.90, 1.0, smoothstep(0.2, 0.7, ring)) : mix(core * 0.38, core * 0.8, smoothstep(0.15, 0.6, ring));\n'],
    ['twin: retain specular shape around the modeled rim',
      '              float cupLod = 1.0 - smoothstep(0.3, 0.7, fwidth(ring));\n',
      '              float cupLod = 1.0 - smoothstep(0.3, 0.7, fwidth(ring));\n' +
      '              if (twinDisc) iwSaucerLip = cupLod * smoothstep(0.62, 0.90, ring) * (1.0 - smoothstep(1.03, 1.27, ring));\n'],
    ['twin: retain enough dish tone under soft light',
      '              iwAO *= mix(1.0, ring < 1.0 ? mix(0.55, 1.0, smoothstep(0.1, 0.8, ring)) : mix(1.0, 0.5, smoothstep(1.12, 1.4, ring)), cupLod);\n',
      '              iwAO *= mix(1.0, ring < 1.0 ? mix(twinDisc ? 0.88 : 0.55, 1.0, smoothstep(0.1, 0.8, ring)) : mix(1.0, twinDisc ? 0.86 : 0.5, smoothstep(1.12, 1.4, ring)), cupLod);\n'],
    ['cap: brighter ink over the dark lip',
      '            diffuseColor.rgb = mix(mix(core, tc, 0.5), tc, 0.45 + 0.55 * edge);\n',
      '            diffuseColor.rgb = mix(mix(core, tc, 0.7), tc, 0.6 + 0.4 * edge);\n'],
    ['cap: pale rim along the hairline',
      '            diffuseColor.rgb *= mix(0.8, 1.0, vHair.z);\n            // Connected-panel undersides use their own continuous UVs. The\n',
      '            diffuseColor.rgb *= mix(0.8, 1.0, vHair.z);\n' +
      '            // S3 read: a clean pale rim where the cap rolls over the hairline (ink-tinted cream, not white)\n' +
      '            vec3 iwPale = iwHairCream(tc);\n' +
      '            float iwRim = iwHairFrontRim(vBindPos, vGearCol.g);\n' +
      '            // Crest continues into a front lock here: fade only the false rim across that shared join.\n' +
      '            if (vHair.x < -0.5) iwRim *= smoothstep(0.038, 0.066, abs(vBindPos.x));\n' +
      '            // Tide has a warm gray return at the bangs, not the silver lip of the other caps.\n' +
      '            vec3 lipTint = vHair.x > 0.5 ? mix(vec3(0.30, 0.27, 0.29), tc, 0.29) : iwPale;\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb, lipTint * mix(0.86, 1.0, vHair.z), iwRim);\n' +
      '            // Connected-panel undersides use their own continuous UVs. The\n'],
    ['tide: distinguish the mottled outer rind from the matte lining',
      '            if (panelInner > 0.0) {\n              float along = vStrand.z, across = vStrand.w;\n',
      '            // Hippie: the S3 gear-screen turn shows contrasting distal spots on the outside,\n' +
      '            // and a muted gray inside. The contrast is not the bright same-hue pattern from S2.\n' +
      '            // Only the two long Tide side ribbons carry a dedicated normalized coordinate.\n' +
      '            float tideU = vStrand.x;\n' +
      '            vec2 tideUV = vec2(tideU, vHair.x - 2.0);\n' +
      '            // All vertices of a scalp primitive take this branch. Evaluate derivatives before\n' +
      '            // choosing outer/inner and lower/upper regions, even for helper fragments.\n' +
      '            vec2 tideFootprint = fwidth(tideUV);\n' +
      '            if (vHair.x > 1.5 && tideU > 0.40 && panelInner < 0.001) {\n' +
      '              float stain = smoothstep(0.40, 0.69, tideU);\n' +
      '              float depth = smoothstep(0.55, 0.84, tideU);\n' +
      '              vec3 contrast = iwTideContrast(tc);\n' +
      '              vec3 pigment = contrast * contrast;\n' +
      '              // Keep the team ink through the shaft, then pass through a warm olive/umber\n' +
      '              // shoulder before the darker distal color. The flecks are dye, not enamel glare.\n' +
      '              vec3 shoulder = mix(vec3(0.145, 0.105, 0.087), tc * 0.38, 0.32);\n' +
      '              vec3 rind = vec3(0.073, 0.056, 0.076) + pigment * 0.034;\n' +
      '              float warmTint = iwTideWarmPigment(tc);\n' +
      '              shoulder = mix(shoulder, mix(vec3(0.243, 0.077, 0.063), tc * 0.44, 0.35), warmTint);\n' +
      '              rind = mix(rind, vec3(0.128, 0.060, 0.077), warmTint);\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, mix(shoulder, rind, depth), stain);\n' +
      '              iwTideCoat = tideU;\n' +
      '              if (tideU > 0.45) {\n' +
      '                float d = iwTideFleck(tideUV);\n' +
      '                float footprint = max(tideFootprint.x * 35.0, tideFootprint.y * 10.0);\n' +
      '                float aa = clamp(0.45 * footprint, 0.018, 0.56);\n' +
      '                float mark = (1.0 - smoothstep(0.71 - aa, 1.05 + aa, d)) * (1.0 - smoothstep(0.55, 1.65, footprint));\n' +
      '                mark *= smoothstep(0.45, 0.53, tideU) * (1.0 - smoothstep(0.965, 1.0, tideU));\n' +
      '                vec3 dye = vec3(0.132, 0.132, 0.150) + pigment * vec3(0.189, 0.137, 0.205);\n' +
      '                dye = mix(dye, vec3(0.249, 0.147, 0.197), warmTint);\n' +
      '                diffuseColor.rgb = mix(diffuseColor.rgb, dye, mark * mix(0.29, 0.92, smoothstep(0.48, 0.79, tideU)));\n' +
      '              }\n' +
      '            } else if (tideU < -0.38 && panelInner < 0.001) {\n' +
      '              // Short nape locks transition to quiet shadow/violet without distal print.\n' +
      '              vec3 napeTint = vec3(0.094, 0.086, 0.104) + iwTideContrast(tc) * 0.023;\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, napeTint, 0.89 * smoothstep(0.38, 0.91, -tideU));\n' +
      '            }\n' +
      '            if (panelInner > 0.0) {\n' +
      '              float along = vStrand.z, across = vStrand.w;\n' +
      '              // A slim warm meniscus at the long lock edges, not a white liner.\n' +
      '              float turn = smoothstep(0.01, 0.115, min(across, 1.0 - across));\n' +
      '              vec3 tissue = mix(vec3(0.158, 0.143, 0.151), tc, 0.07) * mix(0.86, 1.0, vHair.z);\n' +
      '              if (vHair.x > 1.5) tissue += (1.0 - turn) * vec3(0.065, 0.038, 0.020);\n' +
      '              else tissue *= 0.80;\n' +
      '              iwTideLining = panelInner * mix(0.90, 1.0, turn);\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, tissue, iwTideLining);\n'],
    ['tide: rounded inset suction cups, not flat spots',
      '              float row = across > 0.5 ? 0.5 : 0.0;\n' +
      '              float longitudinal = fract(along / 0.026 + row) - 0.5;\n' +
      '              float lateral = (abs(across - 0.5) - 0.24) / 0.13;\n' +
      '              float d = length(vec2(longitudinal * 1.2, lateral));\n' +
      '              float aa = max(fwidth(d), 0.001);\n' +
      '              float mask = panelInner * smoothstep(0.06, 0.10, along) * (1.0 - smoothstep(0.45-aa, 0.45+aa, d));\n' +
      '              float dish = (1.0 - smoothstep(0.15, 0.30, d)) * mask;\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, mix(tc, vec3(1.0), 0.45), mask * 0.8);\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, core * 0.6, dish * 0.55);\n' +
      '              iwSuck = max(iwSuck, mask);\n',
      '              if (vHair.x > 1.5) {\n' +
      '                // One shallow oval saucer on the inner paddle; mesh provides the relief.\n' +
      '                // The center/radii follow the same ribbon coordinates as the sculpted inset.\n' +
      '                vec2 insetUV = (vec2(tideU, across) - vec2(0.69, 0.50)) * vec2(8.6957, 3.8462);\n' +
      '                float insetD = dot(insetUV, insetUV);\n' +
      '                float detail = 1.0 - smoothstep(0.25, 0.70, max(tideFootprint.x * 8.6957, tideFootprint.y * 3.8462));\n' +
      '                float basin = (1.0 - smoothstep(0.07, 0.84, insetD)) * detail * panelInner;\n' +
      '                float ovalLip = smoothstep(0.53, 0.83, insetD) * (1.0 - smoothstep(0.89, 1.15, insetD)) * detail * panelInner;\n' +
      '                diffuseColor.rgb *= 1.0 - basin * 0.19;\n' +
      '                diffuseColor.rgb += tissue * (0.085 * ovalLip);\n' +
      '                iwSaucerLip = ovalLip * 0.14;\n' +
      '              } else { // Existing smaller nape lining treatment.\n' +
      '              float row = across > 0.5 ? 0.5 : 0.0;\n' +
      '              float longitudinal = fract(along / 0.034 + row) - 0.5;\n' +
      '              float lateral = (abs(across - 0.5) - 0.22) / 0.24;\n' +
      '              float size = mix(0.47, 0.31, smoothstep(0.16, 0.26, along));\n' +
      '              float d = length(vec2(longitudinal * 1.30, lateral)) / size;\n' +
      '              float aa = max(fwidth(d), 0.001);\n' +
      '              float fade = panelInner * smoothstep(0.095, 0.135, along) * (1.0 - smoothstep(0.245, 0.274, along));\n' +
      '              float mask = (1.0 - smoothstep(0.84 - aa, 1.0 + aa, d)) * fade;\n' +
      '              float dish = (1.0 - smoothstep(0.34 - aa, 0.62 + aa, d)) * mask;\n' +
      '              float rim = smoothstep(0.43 - aa, 0.63 + aa, d) * mask;\n' +
      '              float resolved = 1.0 - smoothstep(0.25, 0.85, aa);\n' +
      '              // Keep small, shallow details in the underside only; reference spots are separate.\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, tissue * 1.25, rim * 0.48);\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, tissue * 0.84, dish * 0.65);\n' +
      '              iwSaucerLip = rim * resolved * 0.40;\n' +
      '              iwH += (0.00048 * rim - 0.00035 * dish) * resolved;\n' +
      '              iwSuck = max(iwSuck, mask);\n' +
      '              }\n'],
    ['strands: pale inner face',
      '            diffuseColor.rgb = mix(diffuseColor.rgb, mix(base, light, 0.2), 0.22 * smoothstep(-0.3, -0.85, cs) * step(iwCup, 0.5));\n',
      '            diffuseColor.rgb = mix(diffuseColor.rgb, mix(base, light, 0.2), 0.22 * smoothstep(-0.3, -0.85, cs) * step(iwCup, 0.5));\n' +
      '            // S3 read: ink outside, pale ink-tinted cream on the inner (scalp-facing) face; the change sits at the\n' +
      '            // ribbon edges, so every lock is outlined by a light band. Brows (dark tint) keep their colour.\n' +
      '            // The eyebrow stroke has the dedicated authored tint -0.25 and no section UV.\n' +
      '            float iwInnerS = iwHairInner(cs) * step(0.001, abs(vTint + 0.25)) * step(iwCup, 0.5);\n' +
      '            vec3 iwPaleS = iwHairCream(base);\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb, iwPaleS * mix(0.86, 1.0, smoothstep(0.0, 0.3, t)), iwInnerS);\n'],
    ['crest: shallow cream-filled saucers on the same face as the mesh relief',
      "              // Three broad, recessed mouths on the crest's connected surface.\n              float d = 2.0;\n              if (vHair.y > 0.001) d = min(length(vec2(vBindPos.x, (vHair.y - 0.25) * 0.15)) / 0.021, length(vec2(vBindPos.x, (vHair.y - 0.60) * 0.15)) / 0.017);\n              else if (vHair.y > -0.001 && cos(az) > 0.0) {\n                d = length(vec2(vBindPos.x, (el - 0.98) * 0.17)) / 0.026;\n              }\n              float dish = 1.0 - smoothstep(0.58, 0.83, d);\n              float rim = smoothstep(0.57, 0.80, d) * (1.0 - smoothstep(0.94, 1.20, d));\n              if (vHair.y < 0.001) rim *= 0.75;\n              diffuseColor.rgb = mix(diffuseColor.rgb, core * 0.65, dish * 0.75);\n              diffuseColor.rgb = mix(diffuseColor.rgb, mix(tc, light, 0.55), rim * 0.7);\n              iwH += 0.0006 * rim - 0.001 * dish;\n              iwAO *= 1.0 - 0.25 * dish;\n            }\n",
      `              // Three shallow saucers: a pale dish, not a bright ring around a dark hole.
              float d = 2.0;
              if (vHair.y > 0.001) d = min(${CREST_OUTER_CUPS.map(cup => crestCupDistance(cup, 'vBindPos.x', 'vHair.y', true)).join(', ')});
              else if (vHair.y > -0.001 && cos(az) > 0.0) d = ${crestCupDistance(CREST_CAP_CUP, 'vBindPos.x', 'el', true)};
              float dish = 1.0 - smoothstep(0.72, 0.96, d);
              float rim = smoothstep(0.74, 0.92, d) * (1.0 - smoothstep(0.97, 1.11, d));
              float resolved = 1.0 - smoothstep(0.28, 0.85, fwidth(d));
              vec3 gel = mix(tc, iwPale, 0.62);
              vec3 cupBody = mix(gel, tc, 0.12) * mix(0.89, 1.0, smoothstep(0.11, 0.67, d));
              diffuseColor.rgb = mix(diffuseColor.rgb, cupBody, dish * 0.92);
              diffuseColor.rgb = mix(diffuseColor.rgb, mix(gel, iwPale, 0.20), rim * 0.72);
              iwSaucerLip = rim * resolved;
              iwH += (0.00060 * rim - 0.00032 * dish) * resolved;
              iwAO *= 1.0 - 0.06 * dish;
            }
`],
    ['cap: shaded bundle creases',
      '            iwAO *= (1.0 - 0.1 * groove) * vHair.z;\n',
      '            iwAO *= (1.0 - 0.32 * groove) * vHair.z;   // S3 read: the creases between bundles read as shadow\n'],
    ['gloss: softer base lobe',
      'roughness: 0.34, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, sheen: 1, sheenRoughness: 0.4',
      'roughness: 0.44, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, sheen: 1, sheenRoughness: 0.4'],
    ['gloss: broader, gentler clearcoat',
      'else { material.clearcoat = mix(1.0, 0.55, iwSuck * (1.0 - step(0.5, iwCup))) * mix(0.35, 1.0, iwAO); material.clearcoatRoughness = min((iwCup > 0.5 ? 0.09 : 0.06) + geometryRoughness, 1.0); }',
      'else { material.clearcoat = 0.6 * mix(1.0, 0.55, iwSuck * (1.0 - step(0.5, iwCup))) * mix(0.35, 1.0, iwAO); material.clearcoatRoughness = min((iwCup > 0.5 ? 0.2 : 0.18) + geometryRoughness, 1.0);\n' +
      '            if (iwTideLining > 0.0) {\n' +
      '              float lining = iwTideLining * (1.0 - iwHurtM);\n' +
      '              material.clearcoat *= mix(1.0, 0.43, lining);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness, min(0.30 + geometryRoughness, 1.0), lining);\n' +
      '            }\n' +
      '            if (iwTideCoat > 0.0) {\n' +
      '              // Moving, level-filtered clearcoat glint; neither the pigment nor emission carry it.\n' +
      '              float coat = smoothstep(0.40, 0.56, iwTideCoat) * (1.0 - iwHurtM);\n' +
      '              float wetTip = smoothstep(0.59, 0.80, iwTideCoat);\n' +
      '              material.clearcoat = mix(material.clearcoat, mix(0.47, 0.96, wetTip) * mix(0.76, 1.0, iwAO), coat);\n' +
      '              // A broader dielectric highlight underneath the clearcoat, both driven by actual normals/lights.\n' +
      '              material.roughness = mix(material.roughness, min(0.37 + geometryRoughness, 1.0), 0.62 * wetTip * coat);\n' +
      '              float satin = mix(0.205, 0.154, wetTip);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness, min(satin + geometryRoughness, 1.0), coat);\n' +
      '            }\n' +
      '            // The narrow rolled rim reflects more sharply than the bowl; no paint/emission highlight.\n' +
      '            float cupSpec = iwSaucerLip * (1.0 - iwHurtM);\n' +
      '            if (cupSpec > 0.001) {\n' +
      '              material.clearcoat = mix(material.clearcoat, 0.82 * mix(0.75, 1.0, iwAO), cupSpec);\n' +
      '              // Three normally uses the unperturbed normal for clearcoat: follow the rolled bump only here.\n' +
      '              clearcoatNormal = normalize(mix(clearcoatNormal, normal, 0.80 * cupSpec));\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness, min(0.125 + geometryRoughness, 1.0), cupSpec);\n' +
      '            }\n' +
      '          }'],
  ],
  'src/game/character-geo.js': [
    ['twin: taper and curl the weight of the hanging tails',
      '[0.218, -0.105, -0.121], [0.226, -0.180, -0.119], [0.226, -0.250, -0.105], [0.219, -0.310, -0.090], [0.210, -0.355, -0.077]], r0: 0.046, r1: 0.043, taper: 1.35, tipScale: 0.90, flat: 0.72',
      '[0.226, -0.105, -0.122], [0.241, -0.176, -0.112], [0.238, -0.241, -0.087], [0.216, -0.294, -0.063], [0.181, -0.329, -0.057]], r0: 0.046, r1: 0.033, taper: 1.10, tipScale: 0.82, flat: 0.72'],
    ['twin: match the hanging shape below hats',
      '[0.212, -0.140, -0.125], [0.220, -0.200, -0.115], [0.218, -0.265, -0.100], [0.210, -0.325, -0.082], [0.206, -0.355, -0.074]], r0: 0.045, r1: 0.042, taper: 1.35, tipScale: 0.90, flat: 0.72',
      '[0.221, -0.140, -0.125], [0.237, -0.199, -0.111], [0.235, -0.249, -0.087], [0.212, -0.299, -0.063], [0.181, -0.329, -0.057]], r0: 0.045, r1: 0.032, taper: 1.10, tipScale: 0.82, flat: 0.72'],
    ['twin: tag the two tails for the dedicated suction layout',
      'cupFrom: 0.58, curl: 0, noClub: true, twist: 0, pinRoot: true',
      'cupFrom: 0.58, twinTail: true, curl: 0, noClub: true, twist: 0, pinRoot: true', 2],
    ['twin: give the side-on tail some mass without puffing up the tie or tip',
      '  const flat = (t) => lerp(sd.flat * 0.62, Math.min(0.78, sd.flat + 0.24), sstep(0.5, 0.92, t));\n',
      '  const flat0 = (t) => lerp(sd.flat * 0.62, Math.min(0.78, sd.flat + 0.24), sstep(0.5, 0.92, t));\n' +
      '  const flat = sd.twinTail ? (t) => flat0(t) + 0.105 * sstep(0.32, 0.54, t) * (1 - sstep(0.83, 1.0, t)) : flat0;\n'],
    ['twin: blend the root into the actual centreline tangent',
      '        const end = next.sub(target).multiplyScalar(3);\n',
      '        const end = next.sub(target).normalize().multiplyScalar(delta.length() * 0.65);\n'],
    ['twin: consistent cup stations and low relief',
      '    const from = Math.max(sd.cupFrom ?? 0.3, tExit + 0.07);\n' +
      '    const cups = suctionCups(S, {\n' +
      '      rows: [{ th: Math.PI - 0.78, phase: 0 }, { th: Math.PI + 0.78, phase: 0.5 }], from, to: 0.95,\n' +
      '      size: (t) => Math.max(0.0018, 0.2 * sp.radius(t)), height: 0.22, gap: D.cups.gap, radial: D.cups.radial, prof: D.cups.prof,\n',
      `    const iwTwinCupRadius = sd.twinTail ? ${TWIN_CUPS.ratio} * sp.radius(0.67) : 0;\n` +
      `    const from = sd.twinTail ? ${TWIN_CUPS.first} : Math.max(sd.cupFrom ?? 0.3, tExit + 0.07);\n` +
      '    const cups = suctionCups(S, {\n' +
      `      rows: sd.twinTail ? [{ th: Math.PI + (sp.si === 0 ? -${TWIN_CUPS.angle} : ${TWIN_CUPS.angle}), phase: 0 }] : [{ th: Math.PI - 0.78, phase: 0 }, { th: Math.PI + 0.78, phase: 0.5 }],\n` +
      `      from, to: sd.twinTail ? ${(TWIN_CUPS.first + (TWIN_CUPS.count - 0.5) * TWIN_CUPS.step).toFixed(4)} : 0.95,\n` +
      `      size: (t) => sd.twinTail ? iwTwinCupRadius : Math.max(0.0018, 0.2 * sp.radius(t)), height: sd.twinTail ? 0.11 : 0.22, gap: sd.twinTail ? ${TWIN_CUPS.step} * S.len / (2.7 * iwTwinCupRadius) : D.cups.gap, radial: D.cups.radial, prof: D.cups.prof,\n`],
    ['twin: use the same cap-to-tail response for the far tail surface',
      'addTube(B, tube, { tm: (t) => t, len, suck, weights, occ, self: sp.occId, softEdge, unified });',
      'addTube(B, tube, { tm: (t) => t, len, suck, weights, occ, self: sp.occId, softEdge, unified: unified || !!sd.twinTail });'],
    ['twin: mark the geometric discs without affecting other hair or squid cups',
      '        color: (q, i) => _c.setRGB(cups.t[i], suck, 0.5),\n',
      '        color: (q, i) => _c.setRGB(cups.t[i], suck, sd.twinTail ? 0 : 0.5),\n'],
    ['twin: share identical skinning across shell and disc where the scalp is joined',
      '  const weights = (m) => { if(m.cap && m.si === undefined)return [[\'head\',1]];const t=m.t, fade=sstep(0.04,0.45,t),x=t*HAIR_SEGS-0.5,w=[]; for(let k=0;k<HAIR_SEGS;k++)w.push([`hair${m.si}_${k}`,1-sstep(0,1,Math.abs(x-k))]);if(x<0)w[0][1]=1;if(x>HAIR_SEGS-1)w[HAIR_SEGS-1][1]=1;const wt=sstep(0.84,0.95,t);if(wt>0){for(const e of w)e[1]*=1-wt;w.push([`hairTip${m.si}`,wt]);}for(const e of w)e[1]*=fade;w.push([\'head\',1-fade]);return w; };\n',
      '  const weights = (m) => m.cap && m.si === undefined ? [[\'head\', 1]] : iwTwinWeights(m.si, m.t);\n'],
    ['twin: reusable shell and suction skinning at a spine station',
      'function buildTwinJoinedCap(B, style, D, specs, hat, hatCtx) {\n',
      `function iwTwinWeights(si,t) { const fade=sstep(0.04,0.45,t),x=t*HAIR_SEGS-0.5,w=[]; for(let k=0;k<HAIR_SEGS;k++)w.push([\`hair\${si}_\${k}\`,1-sstep(0,1,Math.abs(x-k))]);if(x<0)w[0][1]=1;if(x>HAIR_SEGS-1)w[HAIR_SEGS-1][1]=1;const wt=sstep(0.84,0.95,t);if(wt>0){for(const e of w)e[1]*=1-wt;w.push([\`hairTip\${si}\`,wt]);}for(const e of w)e[1]*=fade;w.push([\'head\',1-fade]);return w; }\n` +
      'function buildTwinJoinedCap(B, style, D, specs, hat, hatCtx) {\n'],
    ['twin: follow the joined tail rather than a second rig parameter',
      '        weights: (q, i) => weights(cups.t[i]),\n',
      '        weights: (q, i) => sd.twinTail && skipTube ? iwTwinWeights(si, cups.t[i]) : weights(cups.t[i]),\n'],
    ['tide: carry the front lip mask in cap color.g',
      '  const vertex = (p, az, el, si = -1, u = 0, inner = false, across = 0, raised = false) => {\n',
      '  const vertex = (p, az, el, si = -1, u = 0, inner = false, across = 0, raised = false, lip = 1) => {\n'],
    ['tide: keep the mask on the rolled front edge only',
      '    vMeta.push({si,u,inner,across,fringe:f}); return vMeta.length-1;\n',
      '    vMeta.push({si,u,inner,across,fringe:f,lip}); return vMeta.length-1;\n'],
    ['tide: mark the visible front roll, not the nape or the hanging panels',
      "      row.push(vertex(headSurf(az,el,off,new V3()),az,el,-1,0,false,0,kind!=='in')); els.push(el);\n",
      "      row.push(vertex(headSurf(az,el,off,new V3()),az,el,-1,0,false,0,kind!=='in',iwSculptNear ? sstep(0.69,1.01,Math.abs(az)) : 1-sstep(-0.15,0.25,Math.cos(az)))); els.push(el);\n"],
    ['tide: supply cap lip mask to the existing hair shader',
      '  B.add(g,{ex:-0.08,uv:true,color:_c.setRGB(0,1,2),v3:(p,i)=>[0.012,vMeta[i].inner?-1:0,1],weights:(p,i)=>weights(vMeta[i])});\n',
      '  const iwTideSide = m => m.si===2 || m.si===3;\n' +
      '  B.add(g,{ex:-0.08,uv:true,\n' +
      '    color:(p,i)=>{ const m=vMeta[i]; return _c.setRGB(iwTideSide(m)?m.u:m.si>=0?-m.u:0,m.lip,2); },\n' +
      '    v3:(p,i)=>{ const m=vMeta[i]; return [iwTideSide(m)?2+(m.si===2?m.across:1-m.across):1,m.inner?-1:0,1]; },\n' +
      '    weights:(p,i)=>weights(vMeta[i])});\n'],
    ['crest: crown saucer registration',
      "        let d=1.4;\n        for (const [center,radius] of [[0.98,0.026]]) d=Math.min(d,Math.hypot(p.x,(el-center)*0.17)/radius);\n        const depth=0.0004*Math.exp(-(((d-0.88)/0.16)**2))-0.0015*(1-sstep(0.34,0.8,d));\n",
      `        const d = ${crestCupDistance(CREST_CAP_CUP, 'p.x', 'el')};
        const depth=0.00025*(sstep(0.74,0.90,d)-sstep(0.96,1.11,d))-0.0008*(1-sstep(0.53,0.92,d));
`],
    ['crest: two forelock saucers clear of the join and rounded tip',
      "      const d = Math.min(Math.hypot(q.x, (u-0.25)*0.15)/0.021, Math.hypot(q.x, (u-0.60)*0.15)/0.017);\n      const depth=0.0007*Math.exp(-(((d-0.88)/0.16)**2))-0.0035*(1-sstep(0.34,0.8,d));\n",
      `      const d = Math.min(${CREST_OUTER_CUPS.map(cup => crestCupDistance(cup, 'q.x', 'u')).join(', ')});
      const depth=0.00035*(sstep(0.74,0.90,d)-sstep(0.96,1.11,d))-0.0012*(1-sstep(0.53,0.92,d));
`],
    ['cap: pointed fringe edge',
      '  const line = swoop ? (az) => hairline(az) - 0.22 * Math.exp(-(((az + 0.48) / 0.7) ** 2)) - 0.97 * Math.exp(-(((az + 1.27) / 0.5) ** 2)) : hairline;\n',
      '  const iwLine0 = swoop ? (az) => hairline(az) - 0.22 * Math.exp(-(((az + 0.48) / 0.7) ** 2)) - 0.97 * Math.exp(-(((az + 1.27) / 0.5) ** 2)) : hairline;\n' +
      '  // S3 read: the fringe edge over the forehead is cut into points with V notches between them, not one smooth arc\n' +
      '  // (the far detail level has too few columns to carry the teeth and keeps the plain line)\n' +
      '  // round the sides and back the bundles end in rounded tips with notches cut up between them, on the same creases\n' +
      '  const iwPoleQ = new THREE.Quaternion().setFromUnitVectors(new V3(...(pole || [0, 1, 0])).normalize(), new V3(0, 1, 0));\n' +
      '  const line = D && D.lod === \'far\' ? iwLine0 : (az) => iwLine0(az) - S3_TEETH.depth * sstep(S3_TEETH.reach, S3_TEETH.reach - 0.35, Math.abs(az)) * iwTooth((az + S3_TEETH.phase) / S3_TEETH.period) + S3_NAPE.depth * sstep(S3_NAPE.from, S3_NAPE.full, Math.abs(az)) * iwNotch(iwPoleQ, az, iwLine0(az));\n'],
    ['swoop: keep the side fringe clear of the eyelid',
      '    return headSurf(az,el,off+nape,new V3());\n',
      // Apply after the groove and lip profile. Clear the raised eyelid in the
      // swept panel rather than lifting the entire scalp or removing any faces.
      '    const iwSwoopClearance = swoop && D?.lod !== "far" ? 0.0032 * sstep(-1.55,-1.11,az) * (1-sstep(-0.64,-0.38,az)) * (1-sstep(0.48,0.83,el)) : 0;\n' +
      '    return headSurf(az,el,off+nape+iwSwoopClearance,new V3());\n'],
    ['bob: pointed fringe edge',
      '  const line = bob ? (az) => { const a = Math.abs(az); return lerp(0.52 + 0.045 * Math.exp(-(((az + 0.18) / 0.13) ** 2)),',
      '  const line = bob ? (az) => { const a = Math.abs(az); return (D && D.lod === \'far\' ? 0 : -S3_TEETH.depth * sstep(0.62, 0.3, a) * iwTooth((az + S3_TEETH.phase) / S3_TEETH.period)) + lerp(0.52 + 0.045 * Math.exp(-(((az + 0.18) / 0.13) ** 2)),'],
    ['bob: sculpt the profile without touching the front or crown',
      '  const bobRows = [], bobMeta = [];\n',
      '  const iwBobProfile = bob && D?.lod !== "far" && !hat?.rim;\n' +
      '  const bobRows = [], bobMeta = [];\n'],
    ['bob: shape temples and rear lobes at the existing hem',
      '    const a0 = Math.abs(az);\n    const hang = bob ? sstep(0.55, 0.85, a0) * sstep(-0.08, -0.25, el) : 0;\n',
      '    const a0 = Math.abs(az);\n' +
      '    if (iwBobProfile) {\n' +
      '      // Keep the two cheek locks, but open the gap beside the ear and\n' +
      '      // stagger the lower back edge instead of ending it in a broad skirt.\n' +
      '      const lower = sstep(0.24, -0.46, el);\n' +
      '      el += lower * (0.16 * gauss(a0 - 1.53, 0.23) + 0.034 * gauss(a0 - 3.14, 0.35));\n' +
      '    }\n' +
      '    const hang = bob ? sstep(0.55, 0.85, a0) * sstep(-0.08, -0.25, el) : 0;\n'],
    ['bob: round the side locks and draw the back volume towards the neck',
      '      p.x += Math.sin(az) * (rear + side - valley); p.z += Math.cos(az) * (rear + side - valley);\n',
      '      p.x += Math.sin(az) * (rear + side - valley); p.z += Math.cos(az) * (rear + side - valley);\n' +
      '      if (iwBobProfile) {\n' +
      '        const lowerBand = sstep(0.32, -0.42, el);\n' +
      '        const cheek = gauss(a - 1.02, 0.38);\n' +
      '        p.x += Math.sign(az) * lowerBand * (0.013 * cheek - 0.016 * gauss(a - 2.18, 0.45));\n' +
      '        p.z += lowerBand * (0.008 * cheek + 0.011 * gauss(a - 2.50, 0.40));\n' +
      '        const templeClearance = 0.0046 * gauss(a - 0.81, 0.19) * gauss(el + 0.03, 0.24);\n' +
      '        p.x += Math.sin(az) * templeClearance; p.z += Math.cos(az) * templeClearance;\n' +
      '      }\n'],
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
    ['tide: lower the broad swept fringe without a protruding visor',
      '  const attachment = az => lerp(hairline(az), -0.10 + 0.035*Math.cos(6*az), sstep(1.4, 2.8, Math.abs(az)));\n',
      '  const iwSculptNear = D.lod !== \'far\' && !hat?.rim;\n' +
      '  const iwForeheadNotch = (az, center, inSlope, outSlope) => Math.max(0, 1-Math.abs(az-center)/(az<center?inSlope:outSlope));\n' +
      '  // The head carrier omits the cranium under the hairline. Keep the rear crown over it\n' +
      '  // before the short nape tips split, instead of opening a hole into the head.\n' +
      '  const attachment = az => lerp(hairline(az), -0.10 + 0.035*Math.cos(6*az), sstep(1.4, 2.8, Math.abs(az)))\n' +
      '    - 0.285*sstep(1.78,2.68,Math.abs(az)) - 0.082*sstep(2.66,3.14,Math.abs(az))\n' +
      '    - (iwSculptNear ? (0.130 + 0.036 * az - 0.038 * gauss(az-0.62,0.09)) * sstep(1.02,0.68,Math.abs(az)) : 0)\n' +
      '    + (iwSculptNear ? 0.08*iwForeheadNotch(az,-0.66,0.12,0.15) + 0.19*iwForeheadNotch(az,0.065,0.14,0.064) + 0.15*iwForeheadNotch(az,0.59,0.10,0.15) : 0);\n'],
    ['tide: soften the crown while keeping relief where each lock leaves it',
      '    return 0.012*Math.sin(Math.PI*across)**2*(1-sstep(0.03,0.60,el-attachment(az)));\n',
      '    const above = el-attachment(az);\n' +
      '    return Math.sin(Math.PI*across)**2*(0.0042*(1-sstep(0.015,0.24,above)));\n'],
    ['tide: smooth sweep sits against the head',
      '    if (f) p.addScaledVector(d, 0.026 * f);\n',
      '    if (f) p.addScaledVector(d, (iwSculptNear ? 0.004 : 0.026) * f);\n'],
    ['tide: two long temple locks and four shorter nape locks',
      '    const botY=bottomY(az);\n' +
      '    const curvePoint = (u) => new V3(mid.x,lerp(mid.y,botY,u),mid.z);\n',
      '    const botY=bottomY(az);\n' +
      '    const iwSideLock = si === 2 || si === 3;\n' +
      '    const iwFrontPanel = iwSculptNear && iwSideLock;\n' +
      '    const iwNape = si === 0 || si === 5;\n' +
      '    const iwTrim = iwSideLock ? 0 : iwNape ? 0.50 : 0.42;\n' +
      '    const iwCompact = iwSideLock ? 0 : iwNape ? 0.65 : 0.60;\n' +
      '    const iwRootT = innerStart / bodySteps;\n' +
      '    // Leave the closed roots in place. Remap progress monotonically on the same curve,\n' +
      '    // shortening the free part without creating a fold, including at far LOD.\n' +
      '    const iwTailProgress = v => {\n' +
      '      if (!iwTrim || v <= iwRootT) return v;\n' +
      '      const free = (v-iwRootT)/(1-iwRootT);\n' +
      '      const remap = free < 0.22 ? free*free/0.44 : free-0.11;\n' +
      '      return v - iwTrim * remap/0.89;\n' +
      '    };\n' +
      '    // Both near meshes and the far silhouette follow the same spine. Start past\n' +
      '    // the coarsest lined ring, so the sides cannot tear from the cap.\n' +
      '    const iwTailFlare = u => 0.021*sstep(0.53,0.87,u) - 0.011*sstep(0.68,0.94,u);\n' +
      '    const iwTailDrop = u => 0.214*sstep(0.37,1,u);\n' +
      '    const iwTailSweep = u => 0.046*sstep(0.37,0.65,u) + 0.020*sstep(0.57,0.82,u) - 0.008*sstep(0.86,1,u);\n' +
      '    const iwSide = si===2 ? -1 : 1;\n' +
      '    const curvePoint = (u) => {\n' +
      '      const p = new V3(mid.x,lerp(mid.y,botY,iwTailProgress(u) * (1-iwCompact*sstep(0.02,0.54,u))),mid.z);\n' +
      '      if (iwSideLock) { p.x += iwSide*iwTailFlare(u); p.y -= iwTailDrop(u); p.z += iwTailSweep(u); }\n' +
      '      return p;\n' +
      '    };\n'],
    ['tide: front ribbon follows a straighter vertical arc',
      '          const p2=p0.clone().addScaledVector(pathRadial,0.038).addScaledVector(side,0.025*bend); p2.y=bottomY(a)+0.075;\n' +
      '          const p3=p0.clone().addScaledVector(pathRadial,0.018).addScaledVector(side,0.007*bend); p3.y=bottomY(a);\n',
      '          const scalp = sstep(1.78,2.15,Math.abs(a));\n' +
      '          const iwRootCompact = (0.60 + 0.05*sstep(2.40,2.70,Math.abs(a)))*scalp;\n' +
      '          const iwTuck = iwCompact ? lerp(iwRootCompact,iwCompact,iwFreeSide) : 0;\n' +
      '          const iwReach = 1 - 0.64*iwTuck;\n' +
      '          const p2=p0.clone().addScaledVector(pathRadial,iwReach*(0.038-(iwFrontPanel ? 0.020*bend*sstep(0.27,0.63,u) : 0))).addScaledVector(side,iwReach*(0.025-(iwFrontPanel ? 0.013*sstep(0.27,0.63,u) : 0))*bend); p2.y=bottomY(a)+0.075;\n' +
      '          const p3=p0.clone().addScaledVector(pathRadial,0.018*iwReach).addScaledVector(side,0.007*bend*iwReach); p3.y=bottomY(a);\n'],
    ['tide: sample the shortened back locks without flattening their arc',
      '          const v=clamp(u/0.88,0,1), w=1-v;\n',
      '          const v=iwRun, w=1-v;\n'],
    ['tide: round the four nape tips above the shoulders',
      '          return p0.multiplyScalar(w*w*w).addScaledVector(p1,3*w*w*v).addScaledVector(p2,3*w*v*v).addScaledVector(p3,v*v*v);\n',
      '          const rootY = p0.y;\n' +
      '          const p = p0.multiplyScalar(w*w*w).addScaledVector(p1,3*w*w*v).addScaledVector(p2,3*w*v*v).addScaledVector(p3,v*v*v);\n' +
      '          // A continuous angular field keeps the profile identical where adjacent sectors\n' +
      '          // touch at the crown. The free tips then take on the individual strand shape.\n' +
      '          if (iwCompact) {\n' +
      '            const fall = Math.max(0, rootY-p.y);\n' +
      '            const free = fall < 0.02 ? fall*fall/0.04 : fall-0.01;\n' +
      '            p.y += iwTuck*free;\n' +
      '          }\n' +
      '          return p;\n'],
    ['tide: softly turn the broader sides toward the rear view at the tip',
      '        p.y=lerp(centerShell.y,shell.y,cap)-([0.026,0.034,0.022,0.022,0.034,0.026][si])*Math.sin(theta);\n',
      '        p.y=lerp(centerShell.y,shell.y,cap)-(iwSideLock ? 0.048 : iwNape ? 0.036 : 0.031)*Math.sin(theta);\n' +
      '        if (iwTurn) {\n' +
      '          const x=p.x-centerShell.x, z=p.z-centerShell.z;\n' +
      '          p.x=centerShell.x+iwCos*x+iwSin*z; p.z=centerShell.z-iwSin*x+iwCos*z;\n' +
      '        }\n'],
    ['tide: wider front locks turn inward at the softly slanted tip',
      '        const bulge=0.027*Math.sin(Math.PI*f)*sstep(0.17,0.58,u)*cap;\n',
      '        const bulge=(iwSideLock ? 0.020+0.024*sstep(0.52,0.83,u) : 0.024)*Math.sin(Math.PI*f)*sstep(0.17,0.58,u)*cap;\n'],
    ['tide: tip curl stays in the free portion, after the joined root',
      '        const inner=p.clone().addScaledVector(radial,-0.018*Math.sin(Math.PI*f)*sstep(0.05,0.35,u)*cap);\n',
      '        // Create a rounded outer dome without pushing the lining into the arms.\n' +
      '        // The pressure falls away along the front/back edges of the leaf.\n' +
      '        const dome = iwSideLock ? 0.040*iwEgg*Math.sqrt(Math.max(0,4*f*(1-f)))*cap : 0;\n' +
      '        if (iwSideLock) {\n' +
      '          p.z += (p.z-centerShell.z)*iwBladeDepth;\n' +
      '          const lateral = 1-0.19*sstep(0.45,0.76,u);\n' +
      '          p.x = centerShell.x+(p.x-centerShell.x)*lateral+iwSide*(iwTailFlare(u)+dome-0.012*iwEgg);\n' +
      '          p.y -= iwTailDrop(u) + 0.018*sstep(0.67,0.94,u)*(f-0.5)*iwSide*cap;\n' +
      '          p.z += iwTailSweep(u);\n' +
      '        } else if (u > splitStart) {\n' +
      '          // Tuck the free ends in under the cap and carry four separate lobes\n' +
      '          // down toward the neck. Do not move any of the shared root rings.\n' +
      '          const free = sstep(splitStart,0.93,u);\n' +
      '          p.y -= (iwNape ? 0.045 : 0.034)*free;\n' +
      '          p.addScaledVector(radial,-0.020*free);\n' +
      '        }\n' +
      '        const inner=p.clone(), thickness=iwSideLock ? 0.013+0.034*sstep(0.53,0.82,u) : 0.018;\n' +
      '        const depth=-thickness*Math.sin(Math.PI*f)*sstep(0.05,0.35,u)*cap;\n' +
      '        inner.x += depth*(radial.x*iwCos + radial.z*iwSin)-iwSide*dome;\n' +
      '        inner.z += depth*(-radial.x*iwSin + radial.z*iwCos);\n' +
      '        if (D.lod !== \'far\' && iwSideLock && iwEgg > 0) {\n' +
      '          // A shallow oval depression on the inner paddle only. Both the\n' +
      '          // untouched outer shell and the shared perimeter stay closed.\n' +
      '          const cupR = Math.hypot((u-0.69)/0.115,(f-0.50)/0.26);\n' +
      '          const dish=0.017*(1-sstep(0.22,0.95,cupR));\n' +
      '          const rim=0.0028*sstep(0.65,0.86,cupR)*(1-sstep(0.91,1.12,cupR));\n' +
      '          inner.x += iwSide*(dish-rim)*iwEgg;\n' +
      '        }\n'],
    ['tide: retain only the closed outer edges for normal welding',
      '  const roots = capRows[4];\n',
      '  const roots = capRows[4];\n' +
      '  const iwRootSeams = D.lod === \'far\' ? null : sectors.map(() => []);\n'],
    ['tide: do not weld the normals of the separated free edge',
      '      prevO=out;prevI=ins;\n',
      '      if (iwRootSeams && j <= innerStart) iwRootSeams[si].push([out[0],out.at(-1)]);\n' +
      '      prevO=out;prevI=ins;\n'],
    ['tide: weld normals across the coincident roots before skinning',
      '  const weights = (m) => {\n    if(m.si<0)',
      '  if (iwRootSeams) {\n' +
      '    const n = new V3(), other = new V3();\n' +
      '    for (let i=0;i<sectors.length;i++) {\n' +
      '      const next = (i+1)%sectors.length;\n' +
      '      if (sectors[i][1]%nA !== sectors[next][0]) continue;\n' +
      '      for (let j=0;j<innerStart;j++) {\n' +
      '        const a=iwRootSeams[i][j][1], b=iwRootSeams[next][j][0];\n' +
      '        n.fromBufferAttribute(N,a).add(other.fromBufferAttribute(N,b)).normalize();\n' +
      '        N.setXYZ(a,n.x,n.y,n.z); N.setXYZ(b,n.x,n.y,n.z);\n' +
      '      }\n' +
      '    }\n' +
      '  }\n' +
      '  const weights = (m) => {\n    if(m.si<0)'],
    ['tide: keep the crown joined up to the first lined ring',
      "  const innerStart = D.lod === 'far' ? 2 : 4;\n",
      "  const innerStart = D.lod === 'far' ? 2 : 4;\n" +
      "  const splitStart = 0.88 * innerStart / bodySteps; // root stays closed until both sides of each panel are rendered\n"],
    ['tide: taper each ring once',
      '      const out=[], ins=[]; let tip = -1;\n      for(let k=0;k<=count;k++) {\n',
      '      const out=[], ins=[]; let tip = -1;\n' +
      '      // The distant mesh has too few rings to resolve an earlier split without a visible open seam.\n' +
      '      const split = D.lod === \'far\' ? 0 : sstep(splitStart, 0.50, u);\n' +
      '      const iwRun=iwTailProgress(clamp(u/0.88,0,1));\n' +
      '      const iwFreeSide=iwCompact ? sstep(splitStart,0.86,u) : 0;\n' +
      '      // Thin upper stalk, wide lower leaf and a narrow point. The pitch in XZ\n' +
      '      // is eased out of the root so all viewpoints see the same section.\n' +
      '      const iwTurn=iwSideLock ? -iwSide*0.19*sstep(0.42,0.84,u) : 0;\n' +
      '      const iwCos=iwTurn ? Math.cos(iwTurn) : 1, iwSin=iwTurn ? Math.sin(iwTurn) : 0;\n' +
      '      const iwLeaf=1-0.56*sstep(splitStart,0.50,u)+0.99*sstep(0.52,0.79,u);\n' +
      '      // Widen in depth at the neck and shoulder, not sideways in the front view.\n' +
      '      const iwDepthShoulder = 0.49*sstep(splitStart,0.54,u)*(1-sstep(0.59,0.85,u));\n' +
      '      const iwBladeDepth=iwSideLock ? 0.145*sstep(0.53,0.78,u)+iwDepthShoulder : 0;\n' +
      '      const iwPoint=1-0.55*sstep(0.84,0.997,u);\n' +
      '      const iwEgg=sstep(0.45,0.72,u)*(1-sstep(0.77,1,u));\n' +
      `      const width=cap*(iwSideLock ? iwLeaf*iwPoint : lerp(1,iwNape ? 0.81 : ${S3_STRANDS.panel},split)*lerp(1,0.36,sstep(0.55,0.94,u)));\n` +
      '      for(let k=0;k<=count;k++) {\n'],
    ['tide: no per-vertex taper calculation',
      '        const part=sstep(0.60,0.94,u);\n        const width=lerp(1,0.62,part)*cap;\n', ''],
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
