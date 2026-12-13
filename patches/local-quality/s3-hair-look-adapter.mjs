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
const PONY_BULB_CUP = { t: 0.394, along: 0.031, c: -0.615661, s: -0.788011, angular: 11.0 };
const CREST_CAP_CUP = [-0.032, 1.02, 0.020, 0.122];
const CREST_OUTER_CUPS = [[0.015, 0.47, 0.015, 0.103], [-0.009, 0.68, 0.015, 0.073]];
function crestCupDistance([x, y, rx, ry], px, py, glsl = false) {
  const f = v => v.toFixed(3);
  const a = `(${px} - (${f(x)})) / ${f(rx)}`, b = `(${py} - ${f(y)}) / ${f(ry)}`;
  return glsl ? `length(vec2(${a}, ${b}))` : `Math.hypot(${a}, ${b})`;
}

const EDITS = {
  'src/game/character-style.js': [
    ['swoop: the skin hairline follows the raised fringe',
      '  u.uIris.value.set(ir[0]); u.uIris2.value.set(ir[1]);\n}',
      '  u.uIris.value.set(ir[0]); u.uIris2.value.set(ir[1]);\n  // Bare Swoop (style 7, no hat) lifts its fringe higher on the brow.\n  if (u.uIwBrowLift) u.uIwBrowLift.value = st.hair === 7 && !st.hat ? 1 : 0;\n}'],
  ],
  'src/game/character-mats.js': [
    // Swoop's corrective lining normals are authored in bind-pose space. Carry the
    // vertex's model-view (and skinning) rotation so they turn with the character
    // and its bones instead of staying in the camera's frame (review 4901431990).
    ['swoop: bind-pose to view basis (vertex varyings)',
      '        attribute vec3 aHair; varying vec3 vHair;',
      '        attribute vec3 aHair; varying vec3 vHair; varying vec3 vIwB0; varying vec3 vIwB1; varying vec3 vIwB2;'],
    ['swoop: bind-pose to view basis (vertex)',
      "vGearCol = color; vHair = aHair;',",
      "vGearCol = color; vHair = aHair; { mat3 iwB = mat3(modelViewMatrix);\\n#ifdef USE_SKINNING\\niwB = iwB * mat3(skinMatrix);\\n#endif\\nvIwB0 = iwB[0]; vIwB1 = iwB[1]; vIwB2 = iwB[2]; }',"],
    ['swoop: bind-pose to view basis (fragment)',
      "'uniform vec3 uTeam; uniform vec3 uGlow; uniform vec3 uShirt; uniform vec3 uShorts; uniform vec3 uStrap; varying float vTint;",
      "'varying vec3 vIwB0; varying vec3 vIwB1; varying vec3 vIwB2; vec3 iwBindToView(vec3 d) { return mat3(normalize(vIwB0), normalize(vIwB1), normalize(vIwB2)) * d; } uniform vec3 uTeam; uniform vec3 uGlow; uniform vec3 uShirt; uniform vec3 uShorts; uniform vec3 uStrap; varying float vTint;"],
    ['swoop: the fringe lining faces down into the shell',
      "      fNormal: 'normal = iwBumpN(normal, iwH, -vViewPosition);',\n      fEmissive: 'totalEmissiveRadiance += uFlash + (1.0 - iwGear)",
      "      fNormal: 'normal = iwBumpN(normal, iwH, -vViewPosition); if (iwSwoopUnder > 0.0) normal = normalize(normal - 0.10 * iwSwoopUnder * normalize(iwBindToView(vec3(0.0, 1.0, 0.0)))); if (dot(iwSwoopSmoothN, iwSwoopSmoothN) > 0.0) normal = normalize(mix(normal, normalize(iwBindToView(iwSwoopSmoothN)), min(length(iwSwoopSmoothN), 1.0))); if (dot(iwSwoopTilt, iwSwoopTilt) > 0.0) normal = normalize(normal + iwBindToView(iwSwoopTilt));',\n      fEmissive: 'totalEmissiveRadiance += uFlash + (1.0 - iwGear)"],
    ['saucers: isolate the moist lip from the underlying hair material',
      '        float iwSuck = 0.0; float iwGear = 0.0; float iwGearCls = 0.0; float iwH = 0.0; float iwTipK = 0.0; float iwAO = 1.0; float iwCup = 0.0;\n',
      '        float iwSuck = 0.0; float iwGear = 0.0; float iwGearCls = 0.0; float iwH = 0.0; float iwTipK = 0.0; float iwAO = 1.0; float iwCup = 0.0; float iwSaucerLip = 0.0; float iwTideLining = 0.0; float iwTideCoat = 0.0; float iwTideNapeMatte = 0.0; float iwPonyWell = 0.0; float iwPonyDye = 0.0; float iwPonyBasin = 0.0; float iwSwoopCoat = 0.0; float iwBobWet = 0.0; float iwBobPlatedReturn = 0.0; float iwTwinTissue = 0.0; float iwSwoopUnder = 0.0; float iwSwoopEdge = 0.0; float iwSwoopEdgeOn = 0.0; vec3 iwSwoopTilt = vec3(0.0); vec3 iwSwoopSmoothN = vec3(0.0); vec3 iwSwoopEdgeDir = vec3(0.0);\n'],
    ['shared: cream and cap rim masks',
      ' + EMBLEM + HAT_GLSL + GUMMY_PARS,\n',
      ' + EMBLEM + HAT_GLSL + GUMMY_PARS + /* glsl */`\n' +
      `        vec3 iwHairCream(vec3 tint) { return mix(tint, ${CREAM}, ${PALE}); }\n` +
      '        float iwHairFrontRim(vec3 p, float aboveLip) {\n' +
      '          vec2 q = p.xz - vec2(0.0, 0.012);\n' +
      '          float front = smoothstep(-0.15, 0.5, q.y / max(length(q), 1e-4));\n' +
      '          return 0.54 * (1.0 - smoothstep(0.02, 0.16, aboveLip)) * front;\n' +
      '        }\n' +
      '        float iwHairInner(float cs) { return 1.0 - smoothstep(-0.32, 0.12, cs); }\nfloat iwPonyCell(float t,vec2 p,float at,vec2 axis,vec3 forma) {\n  float across=dot(p,vec2(-axis.y,axis.x));\n  float along=(t-at)*forma.x+forma.z*across;\n  return along*along+forma.y*(1.0-dot(p,axis));\n}\n' +
      '        // Ivory membrane in a shallow socket. Only the crest of the lip\n' +
      '        // receives the wet coat; the light direction remains a material input.\n' +
      '        vec3 iwPonyDish(vec3 skin, float radius, float resolved, float albedo) {\n' +
      '          float wet=smoothstep(0.47,0.69,radius)*(1.0-smoothstep(0.78,0.98,radius));\n' +
      '          float pool=1.0-smoothstep(0.32,0.59,radius);\n' +
      '          vec3 ivory=vec3(0.934,0.835,0.695);\n' +
      '          vec3 tissue=mix(vec3(0.502,0.439,0.359),ivory,0.94*pool+wet);\n' +
      '          return mix(skin,albedo*tissue,resolved*(1.0-smoothstep(0.86,1.10,radius)));\n' +
      '        }\n' +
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
      '          // Broad lower-plate clusters, not a repeated strip of large ovals.\n' +
      '          // Original ellipses in continuous ribbon coordinates, with mixed sizes.\n' +
      '          vec2 a = (q - vec2(0.490,0.425)) * vec2(51.0,13.4); a.x += 0.14*a.y;\n' +
      '          vec2 b = (q - vec2(0.555,0.650)) * vec2(47.0,14.3); b.y -= 0.26*b.x;\n' +
      '          vec2 c = (q - vec2(0.614,0.278)) * vec2(44.0,11.5); c.x += 0.10*c.y;\n' +
      '          vec2 d = (q - vec2(0.659,0.767)) * vec2(53.0,16.5); d.y += 0.18*d.x;\n' +
      '          vec2 e = (q - vec2(0.690,0.468)) * vec2(39.0,12.4); e.y -= 0.16*e.x;\n' +
      '          vec2 f = (q - vec2(0.755,0.690)) * vec2(37.5,10.6); f.x -= 0.17*f.y;\n' +
      '          vec2 g = (q - vec2(0.790,0.287)) * vec2(44.0,12.0); g.y += 0.24*g.x;\n' +
      '          vec2 h = (q - vec2(0.826,0.496)) * vec2(37.0,10.5); h.x += 0.19*h.y;\n' +
      '          vec2 i = (q - vec2(0.874,0.768)) * vec2(49.0,14.8); i.y -= 0.21*i.x;\n' +
      '          vec2 j = (q - vec2(0.908,0.322)) * vec2(41.0,11.0); j.y += 0.12*j.x;\n' +
      '          vec2 k = (q - vec2(0.928,0.570)) * vec2(29.5,8.0); k.x += 0.17*k.y;\n' +
      '          float high = min(min(dot(a,a),dot(b,b)), min(dot(c,c),dot(d,d)));\n' +
      '          float mid = min(min(dot(e,e),dot(f,f)), min(dot(g,g),dot(h,h)));\n' +
      '          float tip = min(dot(i,i),min(dot(j,j),dot(k,k)));\n' +
      '          return min(high,min(mid,tip));\n' +
      '        }\n' +
      '        `,\n'],
    ['spike: lining blend shared between dye and roughness',
      'float iwSuck = 0.0; float iwGear = 0.0;',
      'float iwSpikeLining = 0.0; float iwSuck = 0.0; float iwGear = 0.0;'],
    ['spike: all three front crowns stay ink-colored; only the swept tail turns muted',
      '          } else if (vHair.y < -2.5) {\n',
      '          } else if (vHair.y < -4.5) {\n' +
      '            float quiff = smoothstep(-5.65, -5.15, vHair.y); float closeBlade = step(1.25,vHair.z) * (1.0-step(0.01,abs(vHair.y+5.0)));\n' +
      '            float t = vStrand.x;\n' +
      '            float swept = 1.0-step(0.035,abs(vHair.y+4.875));\n' +
      '            float pigment = mix(quiff * smoothstep(mix(0.44,0.68,swept), mix(0.84,0.98,swept), t),smoothstep(mix(0.70,0.481,step(0.5,vStrand.y)),mix(0.88,0.720,step(0.5,vStrand.y)),t),closeBlade);\n' +
      '            vec3 frontInk = mix(tc, core, 0.16);\n' +
      '            float browH = (vBindPos.y - 1.214)/0.352;\n' +
      '            float browRoll = (1.0-quiff) * smoothstep(0.073,0.154,vBindPos.z) * (1.0-smoothstep(0.055,0.132,abs(vBindPos.x))) * smoothstep(0.274,0.355,browH) * (1.0-smoothstep(0.423,0.525,browH));\n' +
      '            frontInk *= 1.0 + 0.18*browRoll + 0.16*swept*(1.0-smoothstep(-0.61,-0.16,vStrand.w))*(1.0-smoothstep(0.42,0.75,t)); // Local diffuse only; no emission, roof or rear tint change.\n' +
      '            if (closeBlade>0.5) {\n' +
      '              float caughtShade = (1.0-step(0.5,vStrand.y))*smoothstep(0.40,0.50,t)*(1.0-smoothstep(0.57,0.75,t))*smoothstep(1.379,1.415,vBindPos.y)*(1.0-smoothstep(-0.75,-0.12,vStrand.w));\n' +
      '              frontInk *= 1.0-0.75*caughtShade;\n' +
      '            }\n' +
      '            vec3 dusk = mix(tc * 0.40, mix(vec3(0.145,0.108,0.173),vec3(0.146,0.066,0.112),closeBlade), mix(0.61,0.76,closeBlade));\n' +
      '            float under = 1.0-smoothstep(-0.16,0.61,vStrand.w);\n' +
      '            float rolledSide = smoothstep(0.45,0.78,t) * (1.0-smoothstep(0.48,1.06,vStrand.w));\n' +
      '            float sideBlade = smoothstep(0.35,0.60,t) * (1.0-smoothstep(0.38,0.76,vStrand.w)) * step(0.66,vStrand.y);\n' +
      '            iwSpikeLining = quiff * max(0.88*sideBlade, max(under * smoothstep(0.20,0.51,t), 0.93*rolledSide + 0.33*smoothstep(0.54,0.84,t)*(1.0-rolledSide)));\n' +
      '            float sweptRim = 0.69*smoothstep(0.62,0.97,t)*(1.0-smoothstep(-0.56,-0.11,vStrand.w));\n' +
      '            iwSpikeLining = mix(iwSpikeLining, sweptRim, swept); if (closeBlade>0.5) iwSpikeLining = mix(smoothstep(0.607,0.720,t - 0.115*smoothstep(0.005,0.055,abs(vBindPos.x)))*(1.0-smoothstep(-0.14,0.20,vStrand.w)),smoothstep(0.641,0.747,t)*(1.0-smoothstep(1.438,1.455,vBindPos.y+0.66*abs(vBindPos.x)+0.013*vStrand.w+0.009*vSinA*sign(vBindPos.x))),step(0.5,vStrand.y) );\n' +
      '            vec3 lining = mix(mix(vec3(0.247,0.226,0.166),vec3(0.54,0.51,0.44),closeBlade), mix(vec3(0.31,0.279,0.210),vec3(0.67,0.64,0.55),closeBlade), smoothstep(0.65,0.97,t));\n' +
      '            lining = mix(lining, mix(vec3(0.173,0.158,0.204),vec3(0.325,0.297,0.264),closeBlade), mix(0.61,0.11,closeBlade)*sideBlade);\n' +
      '            diffuseColor.rgb = mix(mix(frontInk, dusk, pigment), mix(lining*(1.0-0.17*pow(max(0.0,-vStrand.w),2.0)), tc, 0.028), iwSpikeLining);\n' +
      '            float p0 = length(vec2((t - 0.72) / 0.061, (vSinA + 0.28) / 0.21));\n' +
      '            float p1 = length(vec2((t - 0.82) / 0.052, (vSinA - 0.30) / 0.23));\n' +
      '            float p2 = length(vec2((t - 0.91) / 0.042, (vSinA + 0.13) / 0.17));\n' +
      '            float dotSDF = min(p0, min(p1,p2));\n' +
      '            if (closeBlade>0.5 && vStrand.y>0.5) {                 vec2 foldCoord = vec2(t,vSinA*sign(vBindPos.x));                 float a = length((foldCoord-vec2(0.605,0.58))/vec2(0.070,0.34));                 float b = length((foldCoord-vec2(0.728,0.90))/vec2(0.062,0.29));                 float c = length((foldCoord-vec2(0.801,0.35))/vec2(0.057,0.24));                 dotSDF = min(min(a,b),c);               }               float aa = clamp(fwidth(dotSDF), 0.02, 0.45);\n' +
      '            float spot = mix(pigment, quiff * smoothstep(0.56,0.69,t), closeBlade) * (1.0-iwSpikeLining) * (1.0-smoothstep(0.85-aa,1.05+aa,dotSDF));\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb, mix(dusk, mix(vec3(0.145,0.140,0.235),vec3(0.35,0.112,0.19),closeBlade), mix(0.72,0.88,closeBlade)), mix(0.65,0.88,closeBlade)*spot);\n' +
      '            iwGumOn = 1.0; iwGumThin = mix(0.11, 0.20, pigment); iwGumTrans = tsat;\n' +
      '          } else if (vHair.y < -2.5) {\n'],
    ['twin: cream on the joined cap and tails without a sharp join',
      '            diffuseColor.rgb = mix(tc, core, 0.4);\n            iwGumOn = 1.0; iwGumThin = 0.12; iwGumTrans = tsat;\n',
      '            diffuseColor.rgb = mix(tc, core, 0.4);\n' +
      '            // aHair.y interpolates from the cap marker (-4) to the tube marker (-3).\n' +
      '            // The joined cap stores height above the lip in color.g; the tube stores its section cosine in uv.y.\n' +
      '            // Enable each mask only where it has meaning, then fade in the tube colour beyond the join.\n' +
      '            float capRim = iwHairFrontRim(vBindPos, vGearCol.g) * (1.0 - smoothstep(-3.9, -3.6, vHair.y));\n' +
      '            float tailInner = iwHairInner(vStrand.w) * smoothstep(-3.35, -3.05, vHair.y) * smoothstep(0.2, 0.42, vStrand.x);\n' +
      '            bool foldedRibbon = vHair.y > -3.46 && vHair.z > 1.04;\n' +
      '            vec3 foldLining = mix(vec3(0.67, 0.637, 0.605), iwHairCream(tc), 0.10);\n' +
      '            float cheek = (1.0 - smoothstep(-0.9,-0.65,vHair.z)) * smoothstep(-3.42,-3.1,vHair.y);\n' +
      '            float nape = (1.0 - smoothstep(-0.9,-0.65,vHair.z)) * (1.0-smoothstep(-3.9,-3.66,vHair.y));\n' +
      '            nape *= (1.0-smoothstep(-0.14,-0.005,vBindPos.z)) * (1.0-smoothstep(1.25,1.31,vBindPos.y));\n' +
      '            // Angle and section cosine are signed; the absolute-normal marker is only a ribbon ID.\n' +
      '            float inwardSection = smoothstep(0.045, 0.55, -vStrand.w);\n' +
      '            float inwardTurn = smoothstep(0.37, 0.88, -vSinA * sign(vBindPos.x)) * (1.0 - smoothstep(-0.18, 0.38, vStrand.w));\n' +
      '            float foldInside = max(inwardSection, 0.82 * inwardTurn) * smoothstep(0.21, 0.42, vStrand.x);\n' +
      '            float cutEdge = 0.52 * smoothstep(0.90,0.99,vStrand.x) * (1.0-smoothstep(0.23,0.65,vStrand.w));\n' +
      '            foldInside = max(foldInside,cutEdge);\n' +
      '            float foldCrown = (1.0 - smoothstep(-0.75, -0.2, vStrand.x)) * (1.0 - smoothstep(-3.90, -3.57, vHair.y));\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb, foldedRibbon ? foldLining : iwHairCream(tc), max(0.30 * capRim * (1.0 - 0.86 * foldCrown), foldedRibbon ? 0.92 * foldInside : tailInner));\n' +
      '            float foldShadow = foldedRibbon ? smoothstep(0.25,0.53,vStrand.x) * (1.0-smoothstep(0.81,0.98,vStrand.x)) * smoothstep(-0.08,0.59,vStrand.w) : 0.0;\n' +
      '            float edgeStrip = foldedRibbon ? smoothstep(0.61,0.91,abs(vSinA)) * (1.0-smoothstep(0.43,0.90,abs(vStrand.w))) * smoothstep(0.23,0.50,vStrand.x) : 0.0;\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb,foldLining,0.29*edgeStrip);\n' +
      '            // The exposed distal wall keeps ink on a muted violet rind; cream belongs on the rolled return.\n' +
      '            float outerDye = foldedRibbon ? smoothstep(0.34,0.74,vStrand.x) * (1.0 - smoothstep(0.28,0.72,foldInside)) : 0.0;\n' +
      '            vec3 foldDye = mix(vec3(0.88,0.87,0.92), tc * 0.55, 0.06);\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb,foldDye,0.84*outerDye);\n' +
      '            // The main tail is the inked core (magenta to violet, dark spots); companion ribbons stay silver.\n' +
      '            if (foldedRibbon && vHair.z < 2.17) {\n' +
      '              float coreT = smoothstep(0.18,0.80,vStrand.x);\n' +
      '              vec3 coreDye = mix(mix(tc*0.92, vec3(0.70,0.50,0.74), smoothstep(0.22,0.30,vStrand.x)), vec3(0.93,0.91,0.96), smoothstep(0.28,0.42,vStrand.x));\n' +
      '              float coreSpot = iwNoise(vec3(vStrand.x*26.0, vSinA*3.0, vBindPos.x*40.0));\n' +
      '              coreDye = mix(coreDye, vec3(0.16,0.10,0.26), 0.0*smoothstep(0.62,0.74,coreSpot)*smoothstep(0.35,0.55,vStrand.x));\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, coreDye, 0.88*(1.0 - smoothstep(0.30,0.80,foldInside)));\n' +
      '            }\n' +
      '            if (foldedRibbon) {\n' +
      '              // Pink and violet patches mottle the inner faces of every curl.\n' +
      '              float iwMot = iwNoise(vec3(vStrand.x*8.0, vSinA*1.8, vBindPos.y*24.0 + vHair.z*1.7));\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.80,0.36,0.62),vec3(0.50,0.37,0.74),smoothstep(0.35,0.75,iwMot)), 0.42*smoothstep(0.56,0.70,iwMot)*smoothstep(0.30,0.42,vStrand.x));\n' +
      '            }\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb,mix(diffuseColor.rgb*0.65,vec3(0.245,0.215,0.265),0.49),0.61*foldShadow);\n' +
      '            iwTwinTissue = foldedRibbon ? smoothstep(0.32,0.56,vStrand.x) * max(0.86*foldInside,0.78*outerDye) : 0.0;\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb,diffuseColor.rgb*0.63,nape);\n' +
      '            vec3 sideTip = mix(tc*0.42,vec3(0.105,0.085,0.255),0.74);\n' +
      '            float bulbT = smoothstep(0.60,0.96,vStrand.x);\n' +
      '            float bulbSpot = min(min(length(vec2((vStrand.x-0.60)/0.062,(vSinA-0.40)/0.27)),length(vec2((vStrand.x-0.72)/0.040,(vSinA+0.18)/0.17))),\n' +
      '              min(min(length(vec2((vStrand.x-0.83)/0.050,(vSinA-0.52)/0.21)),length(vec2((vStrand.x-0.91)/0.032,(vSinA+0.48)/0.15))),length(vec2((vStrand.x-0.67)/0.028,(vSinA-0.95)/0.12))));\n' +
      '            float bulbAA = clamp(fwidth(bulbSpot),0.02,0.45);\n' +
      '            sideTip = mix(sideTip,vec3(0.40,0.33,0.62),0.32*(1.0-smoothstep(0.55-bulbAA,1.15+bulbAA,bulbSpot))*smoothstep(0.45,0.58,vStrand.x));\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb,sideTip,cheek*bulbT); iwAO = mix(iwAO, 1.0, cheek);\n' +
      '            // The side hair carries on down in front of the ear and darkens to violet at its rounded end.\n' +
      '            vec3 iwTq = vBindPos - vec3(0.0,1.214,0.012);\n' +
      '            float templeCap = (1.0 - smoothstep(-3.9,-3.6,vHair.y)) * smoothstep(0.105,0.125,abs(iwTq.x)) * smoothstep(0.010,0.030,iwTq.z);\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb, mix(tc*0.42,vec3(0.105,0.085,0.255),0.74), 0.92*templeCap*(1.0-smoothstep(0.020,0.070,iwTq.y)));\n' +
      '            float templeSpot = iwNoise(vec3(iwTq.y*70.0, iwTq.z*70.0, abs(iwTq.x)*30.0));\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30,0.27,0.52), 0.55*templeCap*smoothstep(0.66,0.76,templeSpot)*(1.0-smoothstep(-0.030,0.010,iwTq.y)));\n' +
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
      // The cup distance and its derivative are taken before the per-fragment branch.
      `            float iwCupStation = (vStrand.x - ${TWIN_CUPS.first}) / ${TWIN_CUPS.step};\n` +
      `            float iwCupD = length(vec2((iwCupStation - clamp(floor(iwCupStation + 0.5), 0.0, ${(TWIN_CUPS.count-1).toFixed(1)})) / 0.24, (vSinA - ${Math.sin(TWIN_CUPS.angle).toFixed(4)} * sign(vBindPos.x)) / 0.41));\n` +
      '            float iwCupW = clamp(fwidth(iwCupD), 0.001, 0.33);\n' +
      '            if (vHair.y > -3.5 && vStrand.y > 0.75 && vStrand.w < -0.6) {\n' +
      '              float d = iwCupD;\n' +
      '              float w = iwCupW;\n' +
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
      '            bool bobDye = vGearCol.r > 2.9 && vGearCol.r < 3.8;\n' +
      '            if (bobDye) lipTint = mix(vec3(0.234, 0.185, 0.259), tc, 0.19);\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb, lipTint * mix(0.86, 1.0, vHair.z), iwRim);\n' +
      '            if (bobDye) {\n' +
      '              // Haircut: the lower short clubs are colored jelly with quiet flat spots,\n' +
      '              // not dotted highlights and not protruding Octoling cup geometry.\n' +
      '              vec2 spotUV = vec2(abs(az), el);\n' +
      '              vec2 spotPixel = fwidth(spotUV);\n' +
      '              vec2 cuffUV = vec2((spotUV.x - 0.64) * 1.68, 1.0 - vGearCol.g);\n' +
      '              vec2 cuffFootprint = fwidth(cuffUV);\n' +
      '              vec2 rearCuffUV = vec2((vGearCol.b - 2.125) / 0.51, 1.0 - vGearCol.g);\n' +
      '              vec2 rearFootprint = fwidth(rearCuffUV);\n' +
      '              float cheek = smoothstep(0.59, 0.86, spotUV.x) * (1.0 - smoothstep(1.42, 1.72, spotUV.x));\n' +
      '              float rear = smoothstep(1.67, 2.19, spotUV.x);\n' +
      '              bool innerBobCuff = vGearCol.r > 3.25 && vGearCol.r < 3.41;\n' +
      '              float depth = vGearCol.r > 3.25 ? (1.0 - smoothstep(0.15, 0.77, vGearCol.g)) : max(cheek * (1.0 - smoothstep(-0.31, 0.29, el)), rear * (1.0 - smoothstep(-0.49, 0.16, el))) * 0.24;\n' +
      '              // A short axial path alone makes the visible upper nape face an\n' +
      '              // opaque purple bead; anchor the warmer crown transition in bind height.\n' +
      '              if (innerBobCuff) depth = min(depth, 1.0 - smoothstep(1.138, 1.175, vBindPos.y));\n' +
      '              if (depth > 0.018) {\n' +
      '                vec3 oppose = iwTideContrast(tc);\n' +
      '                vec3 shoulder = mix(vec3(0.171, 0.118, 0.188), tc * 0.54, 0.34);\n' +
      '                vec3 gel = vec3(0.118, 0.080, 0.170) + oppose * vec3(0.025, 0.015, 0.050);\n' +
      '                if (innerBobCuff) gel = mix(gel, mix(vec3(0.158, 0.105, 0.089), tc * 0.22, 0.29), 0.57);\n' +
      '                diffuseColor.rgb = mix(diffuseColor.rgb, mix(shoulder, gel, smoothstep(0.32, 0.85, depth)), depth * 0.97);\n' +
      '                float underside = smoothstep(3.537, 3.665, vGearCol.r) * smoothstep(0.36, 0.92, depth);\n' +
      '                iwBobWet = depth * (1.0 - 0.78 * underside);\n' +
      '                vec2 a = (spotUV - vec2(0.81, -0.33)) * vec2(10.5, 9.8); a.y += 0.18 * a.x;\n' +
      '                vec2 b = (spotUV - vec2(1.05, -0.49)) * vec2(9.0, 8.8); b.x += 0.15 * b.y;\n' +
      '                vec2 c = (spotUV - vec2(0.85, -0.66)) * vec2(10.5, 9.2);\n' +
      '                vec2 d = (spotUV - vec2(1.30, -0.47)) * vec2(9.7, 10.8);\n' +
      '                vec2 e = (spotUV - vec2(2.13, -0.42)) * vec2(10.5, 9.9);\n' +
      '                vec2 f = (spotUV - vec2(2.38, -0.58)) * vec2(8.5, 9.6);\n' +
      '                vec2 g = (spotUV - vec2(2.65, -0.43)) * vec2(11.6, 11.2);\n' +
      '                float markDistance = min(min(min(dot(a,a), dot(b,b)), min(dot(c,c), dot(d,d))), min(min(dot(e,e), dot(f,f)), dot(g,g)));\n' +
      '                float pixel = max(spotPixel.x, spotPixel.y) * 12.0;\n' +
      '                float mark = (1.0 - smoothstep(0.65 - min(pixel, 0.5), 1.0 + min(pixel, 0.5), markDistance)) * (1.0 - smoothstep(0.45, 1.40, pixel));\n' +
      '                if (vGearCol.r > 3.43 && spotUV.x < 1.44) {\n' +
      '                  // A small staggered cluster on each rounded cheek cuff, not one large spot.\n' +
      '                  vec2 a = (cuffUV - vec2(0.34, 0.60)) * vec2(13.8, 14.2); a.x += 0.15*a.y;\n' +
      '                  vec2 b = (cuffUV - vec2(0.55, 0.65)) * vec2(13.6, 15.7);\n' +
      '                  vec2 c = (cuffUV - vec2(0.43, 0.77)) * vec2(15.9, 14.5); c.y += 0.16*c.x;\n' +
      '                  vec2 d = (cuffUV - vec2(0.65, 0.81)) * vec2(14.4, 13.5);\n' +
      '                  vec2 e = (cuffUV - vec2(0.51, 0.91)) * vec2(17.0, 17.5);\n' +
      '                  float dp = min(min(dot(a,a),dot(b,b)),min(dot(c,c),min(dot(d,d),dot(e,e))));\n' +
      '                  float fw = max(cuffFootprint.x,cuffFootprint.y)*16.0;\n' +
      '                  float aa = clamp(fw*0.60, 0.018, 0.56);\n' +
      '                  mark = (1.0-smoothstep(0.75-aa, 1.0+aa, dp)) * (1.0-smoothstep(0.42,1.48,fw));\n' +
      '                }\n' +
      '                // Physically separate the patterned violet face from the gray terminal plate.\n' +
      '                // The side-paired rear coordinate follows the molded cuff around its own ring.\n' +
      '                bool rearBobCuff = vGearCol.b > 2.12 && vGearCol.r > 3.43;\n' +
      '                float rearPlumStrength = 0.0;\n' +
      '                if (rearBobCuff) {\n' +
      '                  float phase = mix(rearCuffUV.x,0.5-rearCuffUV.x,step(0.0,vBindPos.x));\n' +
      '                  phase = fract(phase+0.5)-0.5;\n' +
      '                  float stem = rearCuffUV.y;\n' +
      '                  float rearward = 1.0-smoothstep(0.115,0.230,abs(phase-0.073));\n' +
      '                  float pointProfile = max(0.0,1.0-abs(phase-0.137)/0.185);\n' +
      '                  float edge = mix(0.90,0.47+0.255*pointProfile,rearward);\n' +
      '                  iwBobPlatedReturn = smoothstep(edge-0.042,edge+0.061,stem);\n' +
      '                  rearPlumStrength = smoothstep(0.19,0.49,stem)*(1.0-iwBobPlatedReturn);\n' +
      '                  vec3 plumPlate = mix(vec3(0.112,0.067,0.113),vec3(0.073,0.050,0.099),smoothstep(0.39,0.73,stem));\n' +
      '                  diffuseColor.rgb = mix(diffuseColor.rgb,plumPlate,rearPlumStrength*0.80);\n' +
      '                  vec2 p = vec2(phase,stem);\n' +
      '                  vec2 a = (p-vec2(0.075,0.35))*vec2(26.0,13.2); a.x += 0.21*a.y;\n' +
      '                  vec2 b = (p-vec2(0.170,0.445))*vec2(24.0,12.8); b.y += 0.19*b.x;\n' +
      '                  vec2 c = (p-vec2(0.064,0.51))*vec2(29.5,15.7);\n' +
      '                  vec2 d = (p-vec2(0.23,0.34))*vec2(29.5,14.6);\n' +
      '                  vec2 e = (p-vec2(0.174,0.57))*vec2(31.2,17.1);\n' +
      '                  float dp = min(min(dot(a,a),dot(b,b)),min(dot(c,c),min(dot(d,d),dot(e,e))));\n' +
      '                  float fw = max(rearFootprint.x*24.0,rearFootprint.y*15.0);\n' +
      '                  float aa = clamp(fw*0.42,0.025,0.46);\n' +
      '                  mark = (1.0-smoothstep(0.34-aa,1.04+aa,dp))*(1.0-smoothstep(0.58,1.60,fw));\n' +
      '                  mark *= (1.0-smoothstep(0.13,0.70,iwBobPlatedReturn)) * smoothstep(0.22,0.40,stem);\n' +
      '                }\n' +
      '                vec3 fleck = mix(gel, rearBobCuff ? vec3(0.221,0.206,0.312)+tc*0.035 : vec3(0.258,0.205,0.287)+tc*0.07, 0.74);\n' +
      '                diffuseColor.rgb = mix(diffuseColor.rgb, fleck, mark * (rearBobCuff ? 0.88*rearPlumStrength : smoothstep(0.23,0.75,depth) * (innerBobCuff ? 0.20 : 0.78)));\n' +
      '                diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.34, 0.316, 0.301), tc, 0.09), 0.78 * underside);\n' +
      '                if (rearBobCuff) {\n' +
      '                  // Region only, not a second mesh or a view-dependent color.\n' +
      '                  vec3 warmStone = mix(vec3(0.194,0.188,0.173),tc,0.025);\n' +
      '                  float polish = mix(0.86,1.02,smoothstep(0.46,0.93,rearCuffUV.y));\n' +
      '                  diffuseColor.rgb = mix(diffuseColor.rgb, warmStone*polish, 0.92*iwBobPlatedReturn);\n' +
      '                }\n' +
      '              }\n' +
      '            }\n' +
      '            // Joined bare Swoop sends a dedicated lower-lock pigment coordinate.\n' +
      '            // Darker rounded end and quiet spots, not a change to the crown or gear.\n' +
      '            vec2 swoopUV = vec2(1.0 - smoothstep(0.935, 1.174, vBindPos.y), clamp((vGearCol.r - 1.40) / 0.92, 0.0, 1.0));\n' +
      '            vec2 swoopFoot = fwidth(swoopUV);\n' +
      '            if (vGearCol.r > 1.01 && vGearCol.r < 2.4 && swoopUV.x > 0.30) {\n' +
      '              float distal = smoothstep(0.30, 0.88, swoopUV.x) * smoothstep(0.075, 0.145, abs(vBindPos.x));\n' +
      '              vec3 rind = mix(vec3(0.072, 0.060, 0.080), tc * vec3(0.16, 0.14, 0.17), 0.26);\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, rind, distal);\n' +
      '              // Small original asymmetric group. Derivative is taken uniformly above this branch.\n' +
      '              vec2 a = (swoopUV - vec2(0.57, 0.35)) * vec2(23.0, 10.0);\n' +
      '              vec2 b = (swoopUV - vec2(0.67, 0.61)) * vec2(22.0, 9.5);\n' +
      '              vec2 c = (swoopUV - vec2(0.70, 0.31)) * vec2(20.0, 9.0);\n' +
      '              vec2 d = (swoopUV - vec2(0.79, 0.54)) * vec2(18.0, 8.0);\n' +
      '              vec2 e = (swoopUV - vec2(0.87, 0.38)) * vec2(19.5, 8.5);\n' +
      '              float dp = min(min(dot(a,a), dot(b,b)), min(dot(c,c), min(dot(d,d), dot(e,e))));\n' +
      '              float footprint = max(22.0 * swoopFoot.x, 10.0 * swoopFoot.y);\n' +
      '              float aa = clamp(0.48 * footprint, 0.018, 0.6);\n' +
      '              float dye = (1.0 - smoothstep(0.78 - aa, 1.0 + aa, dp)) * (1.0 - smoothstep(0.55, 1.65, footprint));\n' +
      '              vec3 fleck = mix(rind * vec3(1.45, 1.42, 1.53), vec3(0.12, 0.108, 0.136) + tc * 0.09, 0.38);\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, fleck, dye * distal * 0.83);\n' +
      '              float turn = distal * smoothstep(0.74, 0.96, swoopUV.y) * (1.0 - smoothstep(0.04, 0.24, vGearCol.g));\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.17, 0.147, 0.139), tc, 0.058), 0.63 * turn);\n' +
      '              iwSwoopCoat = (0.50 + 0.40 * distal) * smoothstep(0.36, 0.52, swoopUV.x) * smoothstep(0.075, 0.145, abs(vBindPos.x)) * (1.0 - turn);\n' +
      '            }\n' +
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
      '                float footprint = max(tideFootprint.x * 43.0, tideFootprint.y * 12.5);\n' +
      '                float aa = clamp(0.45 * footprint, 0.018, 0.56);\n' +
      '                float mark = (1.0 - smoothstep(0.55 - aa, 1.20 + aa, d)) * (1.0 - smoothstep(0.55, 1.65, footprint));\n' +
      '                mark *= smoothstep(0.45, 0.53, tideU) * (1.0 - smoothstep(0.965, 1.0, tideU));\n' +
      '                vec3 dye = vec3(0.132, 0.132, 0.150) + pigment * vec3(0.189, 0.137, 0.205);\n' +
      '                dye = mix(dye + 0.034*pigment*smoothstep(0.84,0.94,tideU), vec3(0.249, 0.147, 0.197), warmTint);\n' +
      '                diffuseColor.rgb = mix(diffuseColor.rgb, dye, mark * mix(0.29, 0.92, smoothstep(0.48, 0.79, tideU)));\n' +
      '              }\n' +
      '            } else if (vHair.x > 0.99 && vHair.x < 1.01 && tideU < -0.065 && panelInner < 0.001) {\n' +
      '              // Nape root and upper free section stay visible behind the lower scalp.\n' +
      '              float napeDepth = smoothstep(0.34,0.85,-tideU);\n' +
      '              float warmNape = iwTideWarmPigment(tc);\n' +
      '              float flatNape = smoothstep(0.065,0.49,-tideU);\n' +
      '              iwTideNapeMatte = flatNape * (1.0-warmNape);\n' +
      '              vec3 napeTint = mix(vec3(0.115,0.089,0.087),vec3(0.066,0.059,0.137),napeDepth) + iwTideContrast(tc) * 0.018;\n' +
      '              napeTint = mix(napeTint,vec3(0.094,0.086,0.104)+iwTideContrast(tc)*0.023,warmNape);\n' +
      '              diffuseColor.rgb = mix(diffuseColor.rgb, napeTint, mix(0.96*flatNape,0.89*smoothstep(0.38,0.91,-tideU),warmNape));\n' +
      '            }\n' +
      '            if (panelInner > 0.0) {\n' +
      '              float along = vStrand.z, across = vStrand.w;\n' +
      '              // A slim warm meniscus at the long lock edges, not a white liner.\n' +
      '              float turn = smoothstep(0.01, 0.115, min(across, 1.0 - across));\n' +
      '              vec3 tissue = mix(vec3(0.158, 0.143, 0.151), tc, 0.07) * mix(0.86, 1.0, vHair.z);\n' +
      '              if (vHair.x > 1.5) tissue += (1.0 - turn) * vec3(0.065, 0.038, 0.020);\n' +
      '              else tissue = mix(tissue*0.80,vec3(0.061,0.053,0.128),0.72*smoothstep(0.24,0.78,-tideU)*(1.0-iwTideWarmPigment(tc)));\n' +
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
      '            diffuseColor.rgb = mix(diffuseColor.rgb, mix(base, light, 0.2), 0.22 * (1.0-smoothstep(-0.85,-0.3, cs)) * step(iwCup, 0.5));\n' +
      '            // S3 read: ink outside, pale ink-tinted cream on the inner (scalp-facing) face; the change sits at the\n' +
      '            // ribbon edges, so every lock is outlined by a light band. Brows (dark tint) keep their colour.\n' +
      '            // The eyebrow stroke has the dedicated authored tint -0.25 and no section UV.\n' +
      '            float iwInnerS = iwHairInner(cs) * step(0.001, abs(vTint + 0.25)) * step(iwCup, 0.5);\n' +
      '            vec3 iwPaleS = iwHairCream(base);\n' +
      '            diffuseColor.rgb = mix(diffuseColor.rgb, iwPaleS * mix(0.86, 1.0, smoothstep(0.0, 0.3, t)), iwInnerS);\n' +
      `            if (abs(vHair.y+1.75)<0.001) {
              // The outer ink thins over warm, dark tissue. A folded silver
              // edge follows the inward section, not a painted reflection.
              float glaze=smoothstep(0.30,0.61,t);
              float turn=sign(vBindPos.x)*vSinA;
              float pearl=smoothstep(0.55,0.94,t)*mix(0.22,1.0,smoothstep(-0.54,0.04,turn));
              float lining=(1.0-smoothstep(0.34,0.61,cs))*smoothstep(0.05,0.58,turn);
              vec3 tissue=mix(mix(vec3(0.121,0.067,0.074),tc,0.075),vec3(0.341,0.297,0.264),pearl);
              vec3 shell=mix(base,core,0.37*deep);
              diffuseColor.rgb=mix(mix(shell,tissue,glaze),vec3(0.63,0.57,0.51),lining*smoothstep(0.39,0.69,t));
              iwTipK*=0.22;
            }
` +
      '            if (vHair.y < -2.12) { // geometric marker, exclusive to bare Pony/Knot lobes\n' +
      '              bool knotFold = vHair.y < -2.30;\n' +
      '              float innerFold = clamp(-on,0.0,1.0);\n' +
      '              vec3 gel = vec3(0.58,0.52,0.44);\n' +
      '              vec3 inkBody = mix(tc,core,0.22);\n' +
      '              if (knotFold) {\n' +
      '                bool knotCloseTissue = abs(vHair.y + 2.40625) < 0.002;\n' +
      '                vec3 knotCream = knotCloseTissue ? vec3(0.825,0.709,0.534) : gel;\n' +
      '                diffuseColor.rgb = mix(inkBody, mix(knotCream,tc,0.045), innerFold * smoothstep(0.06,0.28,t));\n' +
      '                // Distal colour marks, not cup rims or bumps. Keep the pale inner return unchanged.\n' +
      '                float outsideKnot = 1.0 - smoothstep(0.08, 0.40, innerFold);\n' +
      '                float upperKnot = smoothstep(1.41, 1.48, vBindPos.y);\n' +
      '                vec2 knotUV = vec2(t, abs(vSinA) + 0.045 * upperKnot + 0.025 * vSinA);\n' +
      '                vec2 knotFoot = fwidth(knotUV);\n' +
      '                // Unequal, soft spots ride on the existing two lofts instead of facing a fixed camera.\n' +
      '                vec2 ka = (knotUV - vec2(0.595,0.57)) * vec2(22.8,6.60); ka.x += 0.20 * ka.y;\n' +
      '                vec2 kb = (knotUV - vec2(0.678,0.82)) * vec2(18.5,5.80); kb.x -= 0.16 * kb.y;\n' +
      '                vec2 kc = (knotUV - vec2(0.738,0.59)) * vec2(21.2,6.35); kc.y += 0.12 * kc.x;\n' +
      '                vec2 kd = (knotUV - vec2(0.782,0.94)) * vec2(24.2,7.10);\n' +
      '                vec2 ke = (knotUV - vec2(0.848,0.31)) * vec2(20.8,5.50); ke.x -= 0.11 * ke.y;\n' +
      '                float knotD = min(min(dot(ka,ka),dot(kb,kb)),min(dot(kc,kc),min(dot(kd,kd),dot(ke,ke))));\n' +
      '                float knotFP = max(knotFoot.x * 21.0, knotFoot.y * 6.0);\n' +
      '                float knotAA = clamp(0.50 * knotFP,0.025,0.50);\n' +
      '                float knotFleck = (1.0-smoothstep(0.60-knotAA,1.17+knotAA,knotD)) * (1.0-smoothstep(0.57,1.52,knotFP));\n' +
      '                float knotDistal = smoothstep(0.51,0.92,t);\n' +
      '                vec3 knotInk = mix(inkBody * 0.51,vec3(0.124,0.066,0.082),0.33);\n' +
      '                diffuseColor.rgb = mix(diffuseColor.rgb,knotInk,0.78*knotDistal*outsideKnot);\n' +
      '                vec3 knotMauve = mix(inkBody * 0.48 + vec3(0.036,0.044,0.071),vec3(0.273,0.138,0.207),0.40);\n' +
      '                diffuseColor.rgb = mix(diffuseColor.rgb,knotMauve,0.79*knotFleck*outsideKnot*smoothstep(0.53,0.62,t));\n' +
      '              } else {\n' +
      '                // Warm dyed rind and a distinct, pale rolled return. Read the pattern in bind-space so it turns with the tip.\n' +
      '                bool sculptedPony = abs(vHair.y + 2.265625) < 0.00390625 || abs(vHair.y + 2.1953125) < 0.00390625;\n' +
      '                bool innerSpur = abs(vHair.y + 2.1953125) < 0.00390625;\n' +
      '                float rindStart=sculptedPony ? smoothstep(innerSpur ? 0.427 : 0.374,innerSpur ? 0.656 : 0.64,t) : smoothstep(0.47,0.73,t);\n' +
      '                vec3 leathery=mix(vec3(0.214,0.132,0.089),tc,0.04);\n' +
      '                float pale=0.94*innerFold*smoothstep(0.51,0.80,t);\n' +
      '                vec3 foldColor=mix(leathery,vec3(0.53,0.47,0.39),pale);\n' +
      '                if (sculptedPony) {\n' +
      '                  vec3 ash=vec3(0.568,0.503,0.413);\n' +
      '                  if (innerSpur) rindStart=max(rindStart,innerFold*(1.0-smoothstep(0.53,0.63,t))); iwPonyWell=max(iwPonyWell,0.24*rindStart);\n' +
      '                  foldColor=innerSpur ? mix(leathery,mix(ash,vec3(0.94,0.886,0.767),1.0-smoothstep(0.55,0.645,t)),innerFold*(1.0-smoothstep(0.72,0.87,t))) : mix(leathery,ash,innerFold*smoothstep(0.36,0.58,t));\n' +
      '                }\n' +
      '                diffuseColor.rgb=mix(inkBody,foldColor,rindStart);\n' +
      '                // Irregular circular pigment cells on the wide outer bulb, with a few larger soft rings below.\n' +
      '                // Cosine + sine preserve both profile sides and the seam as the actual rig turns.\n' +
      '                vec2 side=normalize(vec2(cs,vSinA)+vec2(1.0e-5,0.0));\n' +
      '                bool smallLobe = vHair.y > -2.21;\n' +
      '                vec2 phase = smallLobe ? mat2(0.276,0.961,-0.961,0.276)*side : side;\n' +
      '                float u = t + (smallLobe ? 0.045 : 0.0);\n' +
      '                float ring0 = sculptedPony ? iwPonyCell(u,phase,0.620,vec2(0.259,-0.966),vec3(18.6,13.3,0.89)) : ((u-0.53)/0.078)*((u-0.53)/0.078) + 6.4*(1.0-dot(phase,vec2(0.326,-0.946)));\n' +
      '                float ring1 = sculptedPony ? iwPonyCell(u,phase,0.635,vec2(-0.656,-0.755),vec3(24.8,23.5,-0.52)) : ((u-0.56)/0.090)*((u-0.56)/0.090) + 5.2*(1.0-dot(phase,vec2(-0.642,0.766)));\n' +
      '                float ring2 = sculptedPony ? iwPonyCell(u,phase,0.735,vec2(0.469,-0.883),vec3(15.9,9.10,-0.82)) : ((u-0.64)/0.073)*((u-0.64)/0.073) + 6.9*(1.0-dot(phase,vec2(-0.602,-0.799)));\n' +
      '                float ring3 = sculptedPony ? iwPonyCell(u,phase,0.703,vec2(-0.694,0.719),vec3(18.2,12.1,0.66)) : ((u-0.75)/0.060)*((u-0.75)/0.060) + 10.8*(1.0-dot(phase,vec2(-0.983,0.184)));\n' +
      '                float fleck0 = sculptedPony ? iwPonyCell(u,phase,0.592,vec2(-0.391,-0.921),vec3(28.5,41.2,-0.74)) : ((u-0.34)/0.059)*((u-0.34)/0.059) + 24.0*(1.0-dot(phase,vec2(-0.126,-0.992)));\n' +
      '                float fleck1 = sculptedPony ? iwPonyCell(u,phase,0.62,vec2(-0.418,0.908),vec3(18.1,22.0,0.71)) : ((u-0.41)/0.048)*((u-0.41)/0.048) + 28.0*(1.0-dot(phase,vec2(-0.258,0.966)));\n' +
      '                float fleck2 = sculptedPony ? iwPonyCell(u,phase,0.679,vec2(-0.961,-0.276),vec3(25.0,31.0,0.53)) : ((u-0.31)/0.043)*((u-0.31)/0.043) + 33.0*(1.0-dot(phase,vec2(-0.857,0.515)));\n' +
      '                float fleck3 = sculptedPony ? iwPonyCell(u,phase,0.707,vec2(-0.259,-0.966),vec3(23.6,37.0,0.78)) : ((u-0.45)/0.057)*((u-0.45)/0.057) + 26.0*(1.0-dot(phase,vec2(-0.978,-0.209)));\n' +
      '                float ring = min(min(ring0,ring1),min(ring2,ring3));\n' +
      '                float fleck = min(min(fleck0,fleck1),min(fleck2,fleck3));\n' +
      '                float fwr = fwidth(ring), fwf = fwidth(fleck);\n' +
      '                float aa = clamp(0.65*fwr,0.025,0.32), af=clamp(0.60*fwf,0.025,0.34);\n' +
      '                float ringMark = (1.0-smoothstep(0.77-aa,1.22+aa,ring))*(1.0-smoothstep(0.32,1.14,fwr));\n' +
      '                float ringCenter = 1.0-smoothstep(0.20-aa,0.48+aa,ring);\n' +
      '                float freckle = (1.0-smoothstep(0.55-af,1.18+af,fleck))*(1.0-smoothstep(0.30,1.10,fwf));\n' +
      '                float exterior = 1.0 - 0.85*innerFold*smoothstep(0.54,0.93,t);\n' +
      '                float rootFade = smoothstep(0.20,0.37,t);\n' +
      '                float tipWarm = smoothstep(0.38,0.67,t);\n' +
      '                vec3 slate=mix(inkBody*0.57,vec3(0.12,0.113,0.182),0.61);\n' +
      '                vec3 ringPigment=mix(slate,vec3(0.365,0.263,0.232),tipWarm);\n' +
      '                vec3 centerPigment=mix(slate*0.57,vec3(0.094,0.055,0.066),tipWarm);\n' +
      '                vec3 pigment=mix(ringPigment,centerPigment,ringCenter*0.95);\n' +
      '                if (sculptedPony) {\n' +
      '                  // Low-contrast cells follow the bulb tissue, not an opaque printed torus.\n' +
      '                  float cellTurn=1.0-smoothstep(0.48,0.82,abs(side.x));\n' +
      '                  pigment=mix(diffuseColor.rgb*0.85,pigment,0.42+0.16*cellTurn);\n' +
      '                  ringMark*=mix(0.66,0.81,cellTurn)*mix(1.0,0.53,smoothstep(0.75,0.94,t));\n' +
      '                }\n' +
      '                vec3 patchPony=sculptedPony ? mix(slate,mix(vec3(0.313,0.223,0.178),leathery,0.24),0.88*tipWarm) : slate;\n' +
      '                diffuseColor.rgb=mix(diffuseColor.rgb,patchPony,0.78*freckle*rootFade*exterior);\n' +
      '                diffuseColor.rgb=mix(diffuseColor.rgb,pigment,0.94*ringMark*rootFade*exterior);\n' +
      '                // Match the pale membrane where the actual short fold turns inward.\n' +
      '                // The phase follows the bind-space section, not the viewing direction.\n' +
      '                if (innerSpur) {\n' +
      '                  vec2 innerAxis=normalize(mix(vec2(-0.292,-0.956),vec2(-0.743,-0.669),smoothstep(0.52,0.72,t)));\n' +
      '                  float creamFace=smoothstep(0.84,0.98,dot(side,innerAxis))*smoothstep(0.62,0.96,innerFold);\n' +
      '                  float membrane=smoothstep(0.44,0.56,t)*(1.0-smoothstep(0.77,0.88,t))*creamFace;\n' +
      '                  vec3 paleMembrane=mix(vec3(0.431,0.405,0.363),iwHairCream(inkBody),0.14);\n' +
      '                  diffuseColor.rgb=mix(diffuseColor.rgb,paleMembrane,0.20*membrane);\n' +
      '                }\n' +
      '                if (sculptedPony) {\n' +
      '                  // Small flattened mottles on the posterior body, distinct from the raised dish.\n' +
      '                  float a0=iwPonyCell(t,side,0.594,vec2(-0.438,-0.899),vec3(29.5,27.0,-0.70));\n' +
      '                  float a1=iwPonyCell(t,side,0.690,vec2(-0.927,-0.375),vec3(30.5,32.0,0.61));\n' +
      '                  float cellDistance=min(a0,a1), px=fwidth(cellDistance);\n' +
      '                  float soften=clamp(0.59*px,0.022,0.34);\n' +
      '                  float lay=(1.0-smoothstep(0.48-soften,1.26+soften,cellDistance))*(1.0-smoothstep(0.55,1.50,px));\n' +
      '                  vec3 dapple=mix(leathery,vec3(0.297,0.214,0.173),0.64);\n' +
      '                  diffuseColor.rgb=mix(diffuseColor.rgb,dapple,0.48*lay*exterior);\n' +
      '                  // Outer posterior body: two irregular soft pigment cells below the separate physical cup.\n' +
      '                  float mainCell=iwPonyCell(t,side,0.658,vec2(0.469,-0.883),vec3(11.8,14.0,-0.44));\n' +
      '                  float companionCell=iwPonyCell(t,side,0.515,vec2(0.309,-0.951),vec3(19.5,26.5,0.30));\n' +
      '                  float bodyCell=min(mainCell,companionCell);\n' +
      '                  float bodyPx=fwidth(bodyCell);\n' +
      '                  float bodyAA=clamp(0.58*bodyPx,0.018,0.32);\n' +
      '                  float bodyInk=(1.0-smoothstep(0.79-bodyAA,1.14+bodyAA,bodyCell))*(1.0-smoothstep(0.45,1.40,bodyPx))*exterior;\n' +
      '                  float bodyCenter=1.0-smoothstep(0.12-bodyAA,0.34+bodyAA,bodyCell);\n' +
      '                  float bodyWarm=smoothstep(0.51,0.62,t);\n' +
      '                  float bodyIsMain=step(mainCell,companionCell);\n' +
      '                  vec3 bodyRing=mix(mix(inkBody*0.62,vec3(0.235,0.196,0.204),0.72),vec3(0.284,0.203,0.182),bodyWarm);\n' +
      '                  bodyRing=mix(bodyRing,vec3(0.394,0.288,0.255),bodyWarm*bodyIsMain*(1.0-smoothstep(-0.25,0.0,side.y)));\n' +
      '                  vec3 bodyCore=mix(mix(inkBody*0.47,vec3(0.110,0.083,0.101),0.57),vec3(0.124,0.083,0.078),bodyWarm);\n' +
      '                  float bodyGain=mix(0.56,0.78,bodyIsMain)*(1.0-smoothstep(-0.25,0.0,side.y));\n' +
      '                  diffuseColor.rgb=mix(diffuseColor.rgb,mix(bodyRing,bodyCore,bodyCenter),bodyGain*bodyInk*(1.0-smoothstep(0.280,0.298,-vBindPos.z)));\n' +
      '                  // The fold compresses the section UV on the outer and back faces.\n' +
      '                  // Project the large markings on the bind surface, so each keeps its\n' +
      '                  // radius around the bend and follows the skinned turn.\n' +
      '                  // Anchor each oval on its own rested surface, not above\n' +
      '                  // the skin: a displaced centre erases the core on the bend.\n' +
      '                  vec3 back=(vBindPos-vec3(0.041,1.454,-0.308))*vec3(31.0,23.0,29.0);\n' +
      '                  back.x-=0.41*back.y+0.07*back.y*back.y;\n' +
      '                  vec3 flank=(vBindPos-vec3(-0.096,1.466,-0.249))*vec3(33.0,31.0,35.0);\n' +
      '                  vec3 lower=(vBindPos-vec3(-0.048,1.430,-0.296))*vec3(47.0,39.0,45.0);\n' +
      '                  vec3 crown=(vBindPos-vec3(0.077,1.471,-0.254))*vec3(41.0,37.0,40.0);\n' +
      '                  vec3 speck=(vBindPos-vec3(-0.070,1.521,-0.210))*vec3(65.0,57.0,69.0);\n' +
      '                  vec3 fleckBack=(vBindPos-vec3(-0.040,1.482,-0.304))*vec3(57.0,54.0,58.0);\n' +
      '                  flank.z+=0.20*flank.y; fleckBack.x+=0.22*fleckBack.y;\n' +
      '                  float backD=dot(back,back), flankD=dot(flank,flank);\n' +
      '                  float patchD=innerSpur ? min(backD,dot(crown,crown)) : min(min(flankD,dot(lower,lower)),min(dot(speck,speck),dot(fleckBack,fleckBack)));\n' +
      '                  float pixel=fwidth(patchD), edge=clamp(pixel*0.47,0.025,0.22);\n' +
      '                  float fill=(1.0-smoothstep(0.67-edge,1.16+edge,patchD))*(1.0-smoothstep(0.58,1.5,pixel));\n' +
      '                  float center=1.0-smoothstep(0.083-edge,0.237+edge,patchD);\n' +
      '                  float warm=smoothstep(0.385,0.55,t);\n' +
      '                  vec3 spotRing=mix(mix(inkBody,vec3(0.19,0.15,0.26),0.71),vec3(0.414,0.257,0.194),warm);\n' +
      '                  vec3 spotHeart=mix(inkBody*0.50,vec3(0.172,0.086,0.069),warm);\n' +
      '                  float density=innerSpur ? mix(0.66,0.94,step(backD,patchD)) : mix(0.41,0.75,warm)*(1.0-0.36*step(flankD,patchD)-0.18*step(dot(fleckBack,fleckBack),patchD));\n' +
      '                  if (innerSpur) spotRing*=mix(1.0,1.14,step(backD,patchD));\n' +
      '                  iwPonyDye=density*fill*exterior;\n' +
      '                  diffuseColor.rgb=mix(diffuseColor.rgb,mix(spotRing,spotHeart,center),iwPonyDye);\n' +
      '                  iwPonyDye*=smoothstep(0.38,0.47,t);\n' +
      '                }\n' +
      `                if (abs(vHair.y + 2.1953125) < 0.00390625) {
                  // One upper outer plate observed in the retail 230–290 degree turn.
                  float v=(t-${PONY_BULB_CUP.t})/${PONY_BULB_CUP.along};
                  float facing=dot(side,vec2(${PONY_BULB_CUP.c},${PONY_BULB_CUP.s}));
                  float d=sqrt(max(0.0,v*v+${PONY_BULB_CUP.angular.toFixed(6)}*(1.0-facing)));
                  float res=1.0-smoothstep(0.26,0.91,fwidth(d));
                  float outer=(1.0-smoothstep(0.86,1.12,d))*res;
                  float cap=1.0-smoothstep(0.23,0.57,d);
                  float rim=smoothstep(0.49,0.70,d)*(1.0-smoothstep(0.82,1.05,d));
                  diffuseColor.rgb=iwPonyDish(diffuseColor.rgb,d,res,1.0);
                  iwSaucerLip=max(iwSaucerLip,0.88*rim*outer);
                  iwH+=(0.00062*rim-0.00028*cap)*outer;
                  iwPonyWell=max(iwPonyWell,cap*outer*0.72);
                }
` +
      '              }\n' +
      '            }\n'],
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
    ['spike: matte areas do not receive the general ink sheen',
      'material.sheenColor = iwGear > 0.5 ? (iwGearCls == 2.0 ? vec3(0.6) : iwGearCls > 3.5 ? mix(vec3(1.0), diffuseColor.rgb, 0.5) * 0.45 : vec3(0.0)) : mix(vec3(0.1), mix(uTeam, vec3(1.0), 0.6) * 0.22, iwTipK) * iwAO;',
      'material.sheenColor = iwGear > 0.5 ? (iwGearCls == 2.0 ? vec3(0.6) : iwGearCls > 3.5 ? mix(vec3(1.0), diffuseColor.rgb, 0.5) * 0.45 : vec3(0.0)) : mix(vec3(0.1), mix(uTeam, vec3(1.0), 0.6) * 0.22, iwTipK) * iwAO * mix(1.0,0.08,iwSpikeLining * (1.0-iwHurtM));'],
    ['gloss: softer base lobe',
      'roughness: 0.34, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, sheen: 1, sheenRoughness: 0.4',
      'roughness: 0.44, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, sheen: 1, sheenRoughness: 0.4'],
    ['gloss: broader, gentler clearcoat',
      'else { material.clearcoat = mix(1.0, 0.55, iwSuck * (1.0 - step(0.5, iwCup))) * mix(0.35, 1.0, iwAO); material.clearcoatRoughness = min((iwCup > 0.5 ? 0.09 : 0.06) + geometryRoughness, 1.0); }',
      'else { material.clearcoat = 0.6 * mix(1.0, 0.55, iwSuck * (1.0 - step(0.5, iwCup))) * mix(0.35, 1.0, iwAO); material.clearcoatRoughness = min((iwCup > 0.5 ? 0.2 : 0.18) + geometryRoughness, 1.0);\n' +
      '            if (vHair.y > -4.91 && vHair.y < -4.84) {\n' +
      '              // Clear lacquer only on the swept outer membrane. Real light travels along the surface;\n' +
      '              // inner tissue and pigment remain independent, so spots do not move with reflections.\n' +
      '              float shell = (1.0 - smoothstep(0.12, 0.58, iwSpikeLining)) * (1.0 - iwHurtM);\n' +
      '              material.clearcoat = mix(material.clearcoat, 0.90 * mix(0.74, 1.0, iwAO), shell);\n' +
      '              material.roughness = mix(material.roughness, min(0.38 + geometryRoughness, 1.0), shell * 0.72);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness, min(0.151 + geometryRoughness, 1.0), shell);\n' +
      '            }\n' +
      '            if (iwSpikeLining > 0.0) {\n' +
      '              float lining = iwSpikeLining * (1.0-iwHurtM);\n' +
      '              material.clearcoat *= mix(1.0,0.015,lining);\n' +
      '              material.specularColor *= mix(1.0,0.19,lining);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness,min(0.31+geometryRoughness,1.0),lining);\n' +
      '              material.roughness = mix(material.roughness,min(0.72+geometryRoughness,1.0),lining);\n' +
      '            }\n' +
      '            if (iwTideLining > 0.0) {\n' +
      '              float lining = iwTideLining * (1.0 - iwHurtM);\n' +
      '              material.clearcoat *= mix(1.0, 0.43, lining);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness, min(0.30 + geometryRoughness, 1.0), lining);\n' +
      '            }\n' +
      '            if (iwPonyWell > 0.0) {\n' +
      '              // Satin interior retains real lighting but does not read as a hard white sticker.\n' +
      '              material.clearcoat *= mix(1.0,0.49,iwPonyWell);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness,min(0.36+geometryRoughness,1.0),iwPonyWell);\n' +
      '            }\n' +
      '            if (iwPonyBasin > 0.0) {\n' +
      '              float membrane = iwPonyBasin * (1.0-iwHurtM);\n' +
      '              clearcoatNormal = normalize(mix(clearcoatNormal, normal, membrane));\n' +
      '              material.clearcoat = mix(material.clearcoat,0.89,membrane);\n' +
      '              material.clearcoatRoughness=mix(material.clearcoatRoughness,min(0.21+geometryRoughness,1.0),membrane);\n' +
      '              material.roughness=mix(material.roughness,min(0.32+geometryRoughness,1.0),membrane);\n' +
      '            }\n' +
      '            if (iwTideNapeMatte > 0.0) {\n' +
      '              float finish = iwTideNapeMatte * (1.0 - iwHurtM);\n' +
      '              material.clearcoat *= mix(1.0,0.49,finish);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness,min(0.29+geometryRoughness,1.0),finish);\n' +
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
      '            if (iwSwoopCoat > 0.0) {\n' +
      '              float finish = iwSwoopCoat * (1.0 - iwHurtM);\n' +
      '              material.clearcoat = mix(material.clearcoat, mix(0.72, 1.0, iwAO), finish);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness, min(0.105 + geometryRoughness, 1.0), finish);\n' +
      '            }\n' +
      '            if (iwTwinTissue > 0.0) {\n' +
      '              float satinFold = iwTwinTissue * (1.0 - iwHurtM);\n' +
      '              material.clearcoat *= mix(1.0, 0.62, satinFold);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness, min(0.26 + geometryRoughness, 1.0), satinFold);\n' +
      '            }\n' +
      '            // Bare frontal shell only. The paint and the established cuff finish are untouched.\n' +
      '            if (vGearCol.r > 2.99 && vGearCol.r < 3.01 && vGearCol.b > 2.001 && vGearCol.b < 2.10) {\n' +
      '              float capFilm = smoothstep(2.001,2.069,vGearCol.b) * (1.0 - iwHurtM);\n' +
      '              float rolled = 1.0 - smoothstep(0.06,0.46,vGearCol.g);\n' +
      '              material.roughness = mix(material.roughness, min(0.52 + geometryRoughness,1.0), capFilm * rolled);\n' +
      '              material.clearcoat = mix(material.clearcoat, mix(0.90,0.22,rolled) * mix(0.64,1.0,iwAO),capFilm);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness,min(mix(0.16,0.38,rolled)+geometryRoughness,1.0),capFilm);\n' +
      '            }\n' +
      '            if (iwBobWet > 0.01) {\n' +
      '              float bobFinish = iwBobWet * (1.0 - iwHurtM);\n' +
      '              bool backBobFinish = vGearCol.b > 2.12 || (vGearCol.r > 3.25 && vGearCol.r < 3.41);\n' +
      '              material.clearcoat = mix(material.clearcoat, (backBobFinish ? 0.50 : 0.64) * mix(0.6,1.0,iwAO), bobFinish);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness, min((backBobFinish ? 0.268 : 0.22) + geometryRoughness, 1.0), bobFinish);\n' +
      '            }\n' +
      '            if (iwBobPlatedReturn > 0.0) {\n' +
      '              float m = iwBobPlatedReturn * (1.0 - iwHurtM);\n' +
      '              material.clearcoat *= mix(1.0,0.40,m);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness,min(0.34+geometryRoughness,1.0),m);\n' +
      '            }\n' +
      '            if (iwSwoopUnder > 0.0) {\n' +
      '              float lining = iwSwoopUnder * (1.0 - iwHurtM);\n' +
      '              material.clearcoat *= mix(1.0,0.12,lining);\n' +
      '              material.roughness = mix(material.roughness,0.78,lining);\n' +
      '            }\n' +
      '            // Where the swoop shell is shaded as one smooth sheet its gloss follows that sheet too;\n' +
      '            // the clearcoat otherwise keeps the facet normal and shows the mesh as crumpled streaks.\n' +
      '            if (length(iwSwoopSmoothN) > 0.0) clearcoatNormal = normalize(mix(clearcoatNormal, normal, min(length(iwSwoopSmoothN), 1.0)));\n' +
      '            if (vHair.y < -2.30 && vHair.y > -2.47) {\n' +
      '              float matteReturn = clamp(-vStrand.y,0.0,1.0) * (1.0 - iwHurtM);\n' +
      '              material.clearcoat *= mix(1.0,0.37,matteReturn);\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness,min(0.28+geometryRoughness,1.0),matteReturn);\n' +
      '            }\n' +
      '            // The narrow rolled rim reflects more sharply than the bowl; no paint/emission highlight.\n' +
      '            if (vHair.x < -0.5 && vHair.y > 0.75) {\n' +
      '              float softDish = (1.0 - iwHurtM) * (1.0 - 0.45 * smoothstep(0.72,0.98,vGearCol.g));\n' +
      '              material.clearcoat *= 1.0 - 0.59 * softDish;\n' +
      '              material.clearcoatRoughness = mix(material.clearcoatRoughness,min(0.225+geometryRoughness,1.0),softDish);\n' +
      '              material.roughness = mix(material.roughness,min(0.445+geometryRoughness,1.0),softDish);\n' +
      '            }\n' +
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
    ['bob: join loft attributes',
      "import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';\n",
      "import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';\n"],
    ["spike: three swept quiffs instead of five bumps in the cap",
      "    // Crown lobes are part of one cap mesh and use three gently weighted spring bones.\n" +
      "    strands: [],",
      "    // Three rear wedges grow behind the three raised front ridges.\n" +
      "    // Front ridges belong to the scalp, not the rear hinge chains.\n" +
      "    strands: (() => {\n" +
      "      const side = { pts:[[-0.090,0.098,-0.062],[-0.106,0.138,-0.103],[-0.113,0.148,-0.139],[-0.115,0.127,-0.190],[-0.111,0.093,-0.245]], r0:0.058, r1:0.020, taper:3.02, tipScale:0.38, flat:0.85, K:2.8, G:0.30, noClub:true, curl:0, twist:0.36, pinRoot:true, spikeQuiff:true };\n" +
      "      const main = { pts:[[0,0.132,-0.067],[0,0.170,-0.103],[0,0.184,-0.145],[0,0.146,-0.209],[0,0.151,-0.272],[0,0.173,-0.321]], r0:0.076, r1:0.024, taper:3.73, tipScale:0.39, flat:0.90, K:2.8, G:0.30, noClub:true, curl:0, twist:0, pinRoot:true, spikeQuiff:true, spikeCenter:true };\n" +
      "      return [side, main, {...side, pts:mirror(side.pts).map(([x,y,z],i)=>[x,y+0.006*sstep(2,4,i),z-0.005*sstep(2,4,i)]), twist:-side.twist}];\n" +
      "    })(),"],
    ["spike: cut a smooth shallow scalp below the quiffs",
      "  // Spike's short sweeps are raised directly from the crown. Three broad,\n" +
      "  // soft ridges run from the forehead toward the rear and merge into the cap.\n" +
      "  // Cartesian coordinates remain well defined at the pole and avoid a cusp.\n" +
      "  const spikeDir = new V3(), spikePoint = new V3();\n" +
      "  const spikeLobes = [\n" +
      "    [-0.063, 0.132, 0.070, 0.054, 0.052, 0.067],\n" +
      "    [0, 0.142, 0.070, 0.059, 0.055, 0.070],\n" +
      "    [0.063, 0.132, 0.070, 0.054, 0.052, 0.067],\n" +
      "    [-0.075, 0.005, -0.130, 0.050, 0.100, 0.050],\n" +
      "    [0.075, 0.005, -0.130, 0.050, 0.100, 0.050],\n" +
      "  ];\n" +
      "  const spikeLift = (az, el) => {\n" +
      "    const d = dirAE(az, el, spikeDir);\n" +
      "    const base = headSurf(az, el, capOffset(az, el), spikePoint).sub(HEAD_C).length();\n" +
      "    const blend = 0.012;\n" +
      "    let lo=base, hi=base+0.13;\n" +
      "    // Twelve bisections resolve the surface within 0.032 mm, far below a pixel\n" +
      "    // at game distance, without per-vertex lobe objects or closures.\n" +
      "    for (let i=0;i<12;i++) {\n" +
      "      const r=(lo+hi)*0.5;\n" +
      "      let f=r-base;\n" +
      "      for (const l of spikeLobes) {\n" +
      "        const g=(Math.hypot((d.x*r-l[0])/l[3], (d.y*r-l[1])/l[4], (d.z*r-l[2])/l[5])-1)*Math.min(l[3],l[4],l[5]);\n" +
      "        const h=Math.max(blend-Math.abs(f-g),0)/blend;\n" +
      "        f=Math.min(f,g)-h*h*blend*0.25;\n" +
      "      }\n" +
      "      if(f<0) lo=r; else hi=r;\n" +
      "    }\n" +
      "    return (lo-base) * sstep(hairline(az) + 0.02, hairline(az) + 0.15, el);\n" +
      "  };\n",
      "  // Three broad, swept ridges on one closed cap. Parameterising in the true\n" +
      "  // head direction stays smooth through the pole; unlike a detached volume,\n" +
      "  // the trailing ridges cannot create a shelf or a switch of radial roots.\n" +
      "  const iwRollDir = new V3();\n" +
      "  const iwSpikeFrontRoll = (q, az, el) => {\n" +
      "    const d = iwRollDir.copy(q).sub(HEAD_C), rr = d.length(); d.multiplyScalar(1/rr);\n" +
      "    const seat = sstep(line(az)+0.009,line(az)+0.154,el) * sstep(0.50,0.79,d.y);\n" +
      "    if (seat <= 0) return q;\n" +
      "    const z=d.z, fade=sstep(-0.82,-0.52,z);\n" +
      "    const rollCenter = (0.109*gauss(z+0.465,0.38)+0.066*gauss(z-0.244,0.414))*gauss(d.x,0.237+0.085*sstep(-0.45,0.38,z));\n" +
      "    const lean=0.498-0.121*sstep(0.43,-0.48,z), w=0.198+0.072*sstep(-0.46,0.45,z);\n" +
      "    const rollSide = 0.080*gauss(z-0.087,0.66);\n" +
      "    const left=rollSide*gauss(d.x+lean,w), right=rollSide*gauss(d.x-lean,w);\n" +
      "    const m=Math.max(rollCenter,left,right), l=Math.min(rollCenter,left,right);\n" +
      "    const next=rollCenter+left+right-m-l, fillet=Math.max(0,1-(m-next)/0.038);\n" +
      "    const roll=m+0.012*fillet*fillet;\n" +
      "    const freeFront=D?.lod!=='far' ? sstep(0.20,0.63,z) : 0;\n" +
      "    q.addScaledVector(d, roll*seat*fade*(1-0.88*freeFront));\n" +
      "    // Round the center forelock toward the face without advancing the short temple edges.\n" +
      "    const xx=(q.x-HEAD_C.x)/0.352, hh=(q.y-HEAD_C.y)/0.352, zz=q.z-HEAD_C.z;\n" +
      "    const front=sstep(0.01,0.073,zz);\n" +
      "    const rounding=0.041*gauss(hh-0.50,0.29)*sstep(0.29,0.39,hh)*gauss(xx,0.34)*sstep(0.43,0.25,Math.abs(xx));\n" +
      "    const valley=0.0150*gauss(Math.abs(xx)-0.222,0.059)*gauss(hh-0.498,0.137)*sstep(0.35,0.48,hh);\n" +
      "    // The new forehead roundness must vanish smoothly where the rolled lip meets skin.\n" +
      "    const fringe=sstep(0.012,0.48,seat)*(0.87+0.13*sstep(0.40,0.51,hh));\n" +
      "    const ovoid=gauss(xx,0.20)*gauss(hh-0.533,0.117)*sstep(0.40,0.50,hh);\n" +
      "    q.z+=(rounding-valley+0.008*ovoid)*front*fringe*(1-freeFront);\n" +
      "    q.y-=0.006*ovoid*front*fringe*(1-freeFront);\n" +
      "    return q;\n" +
      "  };\n" +
      ""],
    ["spike: only the old textured caps get crown grooves",
      "    return q;\n  };\n" +
      "  // sculpted bundle grooves (the same field the shader bumps, about the style's groove pole), modelled where the grid\n" +
      "  // resolves them: rounded tentacle bundles break the crown's silhouette instead of a painted-on smooth shell\n" +
      "  const qp = new THREE.Quaternion().setFromUnitVectors(new V3(...(pole || [0, 1, 0])).normalize(), new V3(0, 1, 0));\n" +
      "  const gd = 0.00045 * sstep(50, 90, nA), dd = new V3();\n" +
      "  const groove = (az, el) => {\n" +
      "    if (gd <= 0) return 0;",
      "    return q;\n  };\n" +
      "  // sculpted bundle grooves (the same field the shader bumps, about the style's groove pole), modelled where the grid\n" +
      "  // resolves them: rounded tentacle bundles break the crown's silhouette instead of a painted-on smooth shell\n" +
      "  const qp = new THREE.Quaternion().setFromUnitVectors(new V3(...(pole || [0, 1, 0])).normalize(), new V3(0, 1, 0));\n" +
      "  const gd = 0.00045 * sstep(50, 90, nA), dd = new V3();\n" +
      "  const groove = (az, el) => {\n" +
      "    if (spike || gd <= 0) return 0;"],
    ['spike: remove superseded radial bump sampling from the scalp',
      '      const p=surface(az,el,off + (spike && kind !== \'in\' && kind !== \'lip0\' ? spikeLift(az, el) * (kind === \'lip1\' ? 0.15 : kind === \'lip2\' ? 0.6 : 1) : 0));\n',
      '      const p=surface(az,el,off);\n'],
    ['spike: keep smooth cap ring geometry below the graft',
      'capOffset(az, el) - groove(az, el) + (spike ? spikeLift(az, el) : 0)',
      'capOffset(az, el) - groove(az, el)'],
    ['spike: keep the smooth scalp pole below the graft',
      'capOffset(0, Math.PI / 2) + (spike ? spikeLift(0, Math.PI / 2) : 0)',
      'capOffset(0, Math.PI / 2)'],
    ['spike: the front ridges meet at the actual cap pole',
      '  if (crest) crestProfile(top);\n',
      '  if (spike) iwSpikeFrontRoll(top,0,Math.PI/2);\n  if (crest) crestProfile(top);\n'],
    ["spike: adapt existing joined cap mesh without changing Twin defaults",
      "function buildTwinJoinedCap(B, style, D, specs, hat, hatCtx) {\n" +
      "  const { geo: cap, col } = buildCap(style.cap?.pole, hat, D);",
      "function buildTwinJoinedCap(B, style, D, specs, hat, hatCtx, spike = false) {\n" +
      "  const { geo: cap, col } = buildCap(style.cap?.pole, hat, D, spike);"],
    ["spike: three disjoint narrower openings in the scalp grid",
      "  for (let si = 0; si < 2; si++) {\n" +
      "    const edge = D.lod === 'game' ? 6 : 8, half = edge / 2;\n" +
      "    const target = specs[si].surf.curve.getPointAt(0.17); let best = Infinity, ii = 0, jj = 0;",
      "  for (let si = 0; si < (spike ? 3 : 2); si++) {\n" +
      "    const edge = spike ? (D.lod === 'far' ? 2 : 4) : D.lod === 'game' ? 6 : 8, half = edge / 2;\n" +
      "    const target = specs[si].surf.curve.getPointAt(spike ? 0 : 0.17); let best = Infinity, ii = 0, jj = 0;"],
    ["spike: keep neighboring joins physically separate",
      "    for (let j = half + 3; j < rows - half - 1; j++) for (let i = half; i < nA - half; i++) {\n" +
      "      const d = vec.fromBufferAttribute(P, j * stride + i).distanceToSquared(target);",
      "    for (let j = half + 3; j < rows - half - 1; j++) for (let i = half; i < nA - half; i++) {\n" +
      "      if (spike && holes.some(h=>i-half<=h.i0+h.edge && i+half>=h.i0 && j-half<=h.j0+h.edge && j+half>=h.j0)) continue;\n" +
      "      const d = vec.fromBufferAttribute(P, j * stride + i).distanceToSquared(target);"],
    ["spike: smooth sweep stations; adapt the tube cost to visible size",
      "    const S = specs[si].surf, start = hatCtx ? Math.max(0.32, (hatCtx.cut[si]?.tExit || 0) + 0.02) : 0.32;\n" +
      "    const tube = tentacleTube(S, { radial, rings: Math.max(8, Math.round(D.ringsPerM * S.len * (1 - start))), tipSteps: D.tipSteps, t0: start, capStart: false });",
      "    const S = specs[si].surf, start = spike ? 0.10 : hatCtx ? Math.max(0.32, (hatCtx.cut[si]?.tExit || 0) + 0.02) : 0.32;\n" +
      "    const rings = spike ? (D.lod === 'far' ? 6 : D.lod === 'game' ? 14 : 19) : Math.max(8, Math.round(D.ringsPerM * S.len * (1 - start)));\n" +
      "    const tube = tentacleTube(S, { radial, rings, tipSteps: D.tipSteps, t0: start, capStart: false });"],
    ["spike: seal the shorter bridge at low detail without overshoot",
      "    for (let j = 1; j <= 5; j++) {\n" +
      "      const ring = [], a = j / 6, smooth = a*a*(3-2*a);",
      "    const joinRings = spike ? (D.lod === 'far' ? 1 : 4) : 5;\n" +
      "    for (let j = 1; j <= joinRings; j++) {\n" +
      "      const ring = [], a = j / (joinRings+1);"],
    ["spike: a tall central rear plane that narrows to the same point",
      "    for (let i = 0; i < TP.count; i++) { positions.push(TP.getX(i), TP.getY(i), TP.getZ(i)); uvs.push(tube.t[i] * S.len, tube.cs[i]); meta.push({cap:false,si,t:tube.t[i],cs:tube.cs[i],sn:tube.sn[i],th:tube.thick[i]}); }\n",
      "    for (let i = 0; i < TP.count; i++) {\n" +
      "      const t=tube.t[i], c=tube.cs[i];\n" +
      "      let x=TP.getX(i), y=TP.getY(i), z=TP.getZ(i);\n" +
      "      if (spike && si===1) {\n" +
      "        // The rear blade broadens near the shoulder, then thins into a falling edge.\n" +
      "        // Use true depth so two rings with different tilt still agree on that envelope.\n" +
      "        const depth=(HEAD_C.z-TP.getZ(i))/0.352;\n" +
      "        const roof=0.030*gauss(depth-0.611,0.103)-(D.lod==='far'?0.042:0.014)*sstep(0.705,0.949,depth);\n" +
      "        const base=-(D.lod==='far'?0.025:0.022)*sstep(0.30,0.46,depth)-(D.lod==='far'?0.012:-0.006)*sstep(0.76,0.94,depth);\n" +
      "        y+=lerp(base,roof,sstep(-0.65,0.60,c))*sstep(0.23,0.43,depth);\n" +
      "        if(D.lod!=='far') {\n" +
      "          // Slice one tilted V instead of presenting a rounded gray cylinder to the rear camera.\n" +
      "          const fold=sstep(0.43,0.68,depth)*(1-0.52*sstep(0.86,0.99,depth));\n" +
      "          const wing=sstep(0.019,0.058,Math.abs(x-HEAD_C.x));\n" +
      "          y+=fold*(0.023*wing-0.009*(1-wing))*(1-0.45*sstep(0.18,0.92,c));\n" +
      "          z+=fold*(0.025*wing-0.001*(1-wing));\n" +
      "        }\n" +
      "      } else if (spike) {\n" +
      "        // Side blades narrow inward and turn down; the space below a straight tube is part of this panel.\n" +
      "        const depth=(HEAD_C.z-TP.getZ(i))/0.352;\n" +
      "        const fall=0.024*sstep(0.32,0.51,depth)+0.024*sstep(0.60,0.70,depth);\n" +
      "        const underspan=0.031*sstep(0.32,0.50,depth)*(1-sstep(0.60,0.74,depth));\n" +
      "        if (D.lod==='far') {\n" +
      "          y-=Math.min(0.0105,0.20*fall+0.26*underspan*(1-sstep(-0.49,0.31,c)));\n" +
      "          x-=Math.sign(x-HEAD_C.x)*0.003*sstep(0.37,0.67,depth);\n" +
      "        } else {\n" +
      "          const rise=-Math.sign(x-HEAD_C.x)*tube.sn[i];\n" +
      "          y+=0.010*rise*sstep(0.35,0.62,depth)*(0.7+0.3*c);\n" +
      "          y+=0.010*sstep(0.72,0.99,t)*(1-sstep(-0.48,0.49,c)); // Lift only the residual hooked underside.\n" +
      "        }\n" +
      "      }\n" +
      "      if (spike && !hat?.rim && D.lod!=='far') {\n" +
      "        const blend=sstep(0.54,0.71,t), sn=tube.sn[i];\n" +
      "        const tipAngle=Math.max(0, Math.floor(i/radial)+1-tube.rings.length)*Math.PI/(2*D.tipSteps);\n" +
      "        const disk=Math.cos(tipAngle), reach=Math.sin(tipAngle);\n" +
      "        if (si===1) {\n" +
      "          const d=-z, roof=sstep(1.349,1.424,y);\n" +
      "          const extent=sstep(0.158,0.216-0.035*roof,d);\n" +
      "          const tip=sstep(0.239,0.315,d), width=sstep(0.018,0.062,Math.abs(x));\n" +
      "          const rise=0.132-0.021*tip-0.006*width;\n" +
      "          const arch=1.31+rise+(y-1.31)*(0.39-0.07*tip);\n" +
      "          const flare=sstep(0.36,0.475,t)*sstep(0.055,0.79,c);\n" +
      "          const span=0.051+0.242*t+0.018*sstep(0.72,1,t)+0.003*reach;\n" +
      "          z=lerp(z,-span,flare*(1-sstep(0.50,0.69,t)));\n" +
      "\n" +
      "          y=lerp(y,arch,Math.max(extent,flare*(1-sstep(0.56,0.67,t))));\n" +
      "          const riseFold=sstep(0.155,0.205,d)*(1-sstep(0.209,0.284,d));\n" +
      "          const baseFade=1-sstep(1.369,1.455,y);\n" +
      "          x*=1+(0.42-0.96*baseFade)*riseFold;\n" +
      "          z+=0.014*baseFade*riseFold;\n" +
      "          const bow=sstep(0.36,0.63,t)*(1-sstep(0.60,0.84,t));\n" +
      "          y+=0.031*sstep(-0.14,0.91,c)*bow;\n" +
      "          const lift=sstep(0.482,0.537,t)*(1-sstep(0.59,0.755,t));\n" +
      "          y+=0.085*(1-sstep(1.316,1.45,y))*lift;\n" +
      "          z+=0.028*sstep(0.38,0.49,t)*(1-sstep(0.55,0.745,t))*sstep(0.68,0.94,c)*sstep(1.425,1.468,y);\n" +
      "          y-=0.023*sstep(0.59,1,t);\n" +
      "          y+=0.014*(c-0.39)*sstep(0.64,0.77,t)*(1-sstep(0.81,1,t));\n" +
      "          x*=1-0.18*sstep(0.44,0.57,t)*(1-sstep(0.67,0.79,t))+0.20*sstep(0.68,0.82,t);\n" +
      "          const mantle=sstep(0.029,0.048,Math.abs(x))*(1-sstep(0.053,0.073,Math.abs(x)))*sstep(0.355,0.423,t)*(1-sstep(0.433,0.556,t));\n" +
      "          z+=0.028*mantle*sstep(1.413,1.455,y);\n" +
      "          y+=0.024*mantle*sstep(1.425,1.463,y);\n" +
      "          const roll=sstep(0.525,0.685,t)*(1-sstep(0.69,0.823,t));\n" +
      "          y-=0.019*roll;\n" +
      "          z-=0.004*roll;\n" +
      "          x*=1-0.12*roll;\n" +
      "          const apron=sstep(0.22,0.245,-z)*(1-sstep(0.267,0.306,-z));\n" +
      "          x*=1+0.56*apron;\n" +
      "        } else {\n" +
      "          const out=Math.sign(x);\n" +
      "          const stroke=sstep(0.42,1,t), r=(0.077+0.923*(1-sstep(0.73,1,t)))*disk;\n" +
      "          const xx=0.102+0.039*stroke+(out*sn*0.036+c*0.009)*r;\n" +
      "          const yy=1.464-0.100*stroke+(c*0.044-out*sn*0.014)*r;\n" +
      "          const back=0.058+0.179*t+0.009*stroke+0.004*reach;\n" +
      "          y=lerp(y,yy,blend);\n" +
      "          x=lerp(x,out*xx,blend);\n" +
      "          z=lerp(z,-back+(out*sn*0.008+c*0.004)*r,blend);\n" +
      "          const side=sstep(0.082,0.105,Math.abs(x))*sstep(0.337,0.525,t)*(1-sstep(0.54,0.69,t));\n" +
      "          y+=0.056*sstep(1.362,1.4,y)*side;\n" +
      "          const wing=sstep(0.33,0.56,t)*sstep(0.093,0.119,Math.abs(x))*(1-sstep(0.56,0.85,t));\n" +
      "          y+=0.025*wing*sstep(1.36,1.418,y);\n" +
      "          const joint=sstep(0.36,0.487,t)*(1-sstep(0.50,0.68,t))*sstep(0.089,0.121,Math.abs(x));\n" +
      "          y+=0.072*joint*(1-sstep(1.291,1.412,y));\n" +
      "          x-=out*0.023*joint*(1-sstep(1.327,1.413,y));\n" +
      "          const lip=sstep(0.53,0.68,t);\n" +
      "          const turn=sstep(0.45,0.61,t)*(1-sstep(0.6,0.84,t))*sstep(0.089,0.111,Math.abs(x));\n" +
      "          y+=0.052*turn*(1-sstep(1.324,1.435,y));\n" +
      "          x+=out*(0.003*lip-0.011*sstep(0.55,0.72,t)*(1-sstep(0.725,1,t))*(1-sstep(1.381,1.432,y)));\n" +
      "          y-=0.023*lip;\n" +
      "          const lean=sstep(0.53,0.73,t)*(1-sstep(0.73,0.965,t))*sstep(1.314,1.46,y);\n" +
      "          x-=out*0.035*lean;\n" +
      "          y+=0.014*lean;\n" +
      "          z+=0.017*sstep(0.59,1,t);\n" +
      "          // Roll a flattened fan across the existing shoulder, then curl the inner face below it.\n" +
      "          const plate=sstep(0.53,0.70,t), fan=sstep(0.68,1,t);\n" +
      "          const distal=sstep(0.57,0.675,t), heel=sstep(0.57,0.62,t);\n" +
      "          const flat=disk*(1-0.946*sstep(0.72,1,t));\n" +
      "          const row=lerp(0.104-0.003*distal,0.141,fan)+(out*sn*0.031+0.003*c)*flat;\n" +
      "          const arch=lerp(1.427-0.022*distal,1.383-0.053*distal,fan)+(c*(0.027+0.013*distal)-out*sn*(0.022+0.007*distal))*flat;\n" +
      "          const track=0.050+0.187*t+distal*(0.015-0.010*t)+0.004*reach;\n" +
      "          x=lerp(x,out*row,plate);\n" +
      "          y=lerp(y,arch,plate);\n" +
      "          z=lerp(z,-track,plate);\n" +
      "          const under=1-sstep(-0.90,-0.15,c);\n" +
      "          const roll=plate*(1-sstep(0.73,0.95,t));\n" +
      "          x+=out*roll*(0.010*sstep(1.41,1.455,y)-(0.018-0.011*distal)*under);\n" +
      "          y-=0.003*under*roll;\n" +
      "          const jointReturn=sstep(0.51,0.585,t)*(1-sstep(0.608,0.715,t))*under;\n" +
      "          y-=(0.052-0.030*heel)*jointReturn;\n" +
      "          z-=(0.002+0.005*heel)*jointReturn;\n" +
      "          y+=0.027*sstep(0.118,0.145,Math.abs(x))*sstep(0.35,0.47,t)*(1-sstep(0.47,0.62,t))*(1-sstep(1.38,1.44,y));\n" +
      "          const fold=sstep(0.105,0.143,Math.abs(x))*sstep(0.385,0.515,t)*(1-sstep(0.52,0.675,t));\n" +
      "          x+=out*0.008*fold;\n" +
      "          y+=0.004*fold*(1-sstep(1.392,1.42,y));\n" +
      "          const fillet=sstep(0.43,0.55,t)*(1-sstep(0.615,0.74,t));\n" +
      "          y+=0.038*sstep(0.073,0.095,Math.abs(x))*fillet*(1-sstep(1.329,1.395,y));\n" +
      "          // Sweep the low rim inward without moving the root or upper ridge.\n" +
      "          const rim=sstep(0.665,0.835,t)*(1-sstep(0.875,0.991,t));\n" +
      "          const inner=(1-sstep(-0.8,0.55,out*sn))*(1-sstep(-0.15,0.53,c));\n" +
      "          x-=out*0.041*rim*inner;\n" +
      "          y-=0.029*rim*inner;\n" +
      "          // Open the space between the low rims while keeping their shared root ring still.\n" +
      "          const rimBase=y+0.037*sstep(0.52,0.95,t);\n" +
      "          const cleave=sstep(0.65,0.82,t)*(1-sstep(1.353,1.418,rimBase));\n" +
      "          x+=out*0.77*cleave*Math.max(0,0.146-Math.abs(x));\n" +
      "        }\n" +
      "        // Carry the scalp's curvature across just the shoulder of the graft.\n" +
      "        const weight=sstep(0.08,0.113,t)*(si===1 ? 1-sstep(1.399,1.454,y) : 1-sstep(0.48,0.68,t));\n" +
      "        if (weight>0) iwSpikeJoinNormals.push([tubeBase+i,new V3(x,y-1.214,z).normalize(),weight]);\n" +
      "      }\n" +
      "      // Refine only the late rear pitch. Keep the proven sagittal reach and shared bind pose.\n" +
      "      if (spike && D.lod !== 'far') y += si === 1 ? 0.034*sstep(0.59,0.99,t) : 0.037*sstep(0.52,0.95,t);\n" +
      "      positions.push(x,y,z); uvs.push(t*S.len,c); meta.push({cap:false,si,t,cs:c,sn:tube.sn[i],th:tube.thick[i]});\n" +
      "    }\n"],
    ["spike: support the rear sweep on the natural scalp contour",
      "  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));g.setIndex(idx);g.computeVertexNormals();",
      "  if (spike && !hat?.rim && D.lod!=='far') {\n" +
      "    for (let i=0;i<meta.length;i++) {\n" +
      "      if (!meta[i].cap || meta[i].t>0.021) continue;\n" +
      "      const k=i*3,x=positions[k],y=positions[k+1],z=positions[k+2];\n" +
      "      if (z>=-0.010 || y<1.220 || y>1.425) continue;\n" +
      "      const weight=sstep(0.01,0.034,-z)*sstep(1.22,1.285,y)*(1-sstep(1.366,1.425,y));\n" +
      "      iwSpikeJoinNormals.push([i,new V3(x,y-1.214,z).normalize(),weight]);\n" +
      "    }\n" +
      "  }\n" +
      "  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));g.setIndex(idx);g.computeVertexNormals();"],
    ["spike: preserve the cap normal along the central shoulder",
      "  const holes = [], vec = new V3();\n",
      "  const holes = [], vec = new V3(), iwSpikeJoinNormals = [];\n"],
    ["spike: blend the rear shoulder normals without altering tapers",
      "  const weights = (m) => { if(m.cap && m.si === undefined)",
      "  if (spike) {\n" +
      "    const N = g.attributes.normal, q = new V3();\n" +
      "    for (const [v,capN,w] of iwSpikeJoinNormals) { q.fromBufferAttribute(N,v).lerp(capN,w).normalize(); N.setXYZ(v,q.x,q.y,q.z); }\n" +
      "  }\n" +
      "  const weights = (m) => { if(m.cap && m.si === undefined)"],
    ["spike: blend the central graft around the same crown surface",
      "        const q=origin.multiplyScalar(h00).addScaledVector(tangent,h10).addScaledVector(target,h01).addScaledVector(end,h11);\n",
      "        const q=origin.multiplyScalar(h00).addScaledVector(tangent,h10).addScaledVector(target,h01).addScaledVector(end,h11);\n" +
      "        // Zero displacement and slope at both banks keeps the attached center smooth.\n" +
      "        if (spike && si===1) {\n" +
      "          q.addScaledVector(n, 0.013*16*a*a*(1-a)*(1-a));\n" +
      "          if (j===1) iwSpikeJoinNormals.push([boundary[k],n,0.82]);\n" +
      "          iwSpikeJoinNormals.push([ring[k],n,0.74*(1-sstep(0.22,0.82,a))]);\n" +
      "        }\n"],
    ["spike: distinct material tags without introducing another draw",
      "  B.add(g,{ ex:(p,i)=>meta[i].cap?-0.08:0, uv:true, color:(p,i)=>{const m=meta[i];return m.cap?_c.setRGB(...m.c):_c.setRGB(m.t,m.si < 2 ? (D.cups ? 0.5 : 1) : 0,m.sn*0.5+0.5);}, v3:(p,i)=>{const m=meta[i];return m.cap?[0.012,-4,1]:[m.th,-3,1];}, weights:(p,i)=>weights(meta[i]) });",
      "  B.add(g,{ ex:(p,i)=>meta[i].cap?-0.08:0, uv:true, color:(p,i)=>{const m=meta[i];return m.cap?_c.setRGB(...m.c):_c.setRGB(m.t,spike ? (m.si === 1 ? 0 : 1) : m.si < 2 ? (D.cups ? 0.5 : 1) : 0,m.sn*0.5+0.5);}, v3:(p,i)=>{const m=meta[i];return m.cap?[0.012,spike?-6:-4,1]:[m.th,spike?-5:-3,1];}, weights:(p,i)=>weights(meta[i]) });"],
    ["spike: the joined scalp replaces just the uncapped variant",
      "  const D = styleIdx === 1 && !hat.rim && lod !== 'far' ? { ...baseD, cap: [Math.max(96, baseD.cap[0]), Math.max(22, baseD.cap[1])] } : baseD;",
      "  const spike = styleIdx === 1 && !hat.rim;\n" +
      "  const D = spike ? { ...baseD, cap: lod === 'far' ? [24,6] : lod === 'game' ? [64,15] : [84,20] } : baseD;"],
    ["spike: use the existing joined roots at each detail level",
      "  } else if (styleIdx === 2 && D.lod !== 'far') {\n" +
      "    buildTwinJoinedCap(B, style, D, specs, hat, hatCtx);",
      "  } else if (spike || styleIdx === 2 && D.lod !== 'far') {\n" +
      "    const shaped = spike && lod !== 'far' ? specs.map((old, si) => {\n" +
      "      const {sd} = old;\n" +
      "      // Mesh loft only. Shared bind pivots, spring metadata and all distant geometry\n" +
      "      // come from the unchanged specs below, even when switching LOD in a turn.\n" +
      "      const sign = si===0 ? -1 : 1;\n" +
      "      // The separate lower leaves fan up and out under the longer forehead folds.\n" +
      "      const pts = sd.spikeCenter\n" +
      "        ? [[0,0.132,-0.067],[0,0.170,-0.103],[0,0.184,-0.145],[0,0.153,-0.207],[0.002,0.166,-0.265],[0.004,0.169,-0.322]]\n" +
      "        : [[0.090,0.098,-0.062],[0.106,0.138,-0.103],[0.118,0.146,-0.145],[0.135,0.150,-0.192],[0.150,0.154,-0.245]]\n" +
      "          .map(([x,y,z],i)=>[sign*x,y+(sign>0?0.004*i/4:0),z-(sign>0?0.005*i/4:0)]);\n" +
      "      return strandSpec({...sd,pts,r1:sd.spikeCenter?0.018:0.016,tipScale:sd.spikeCenter?0.28:0.33},si,capCenter);\n" +
      "    }) : specs;\n" +
      "    buildTwinJoinedCap(B, style, D, shaped, hat, hatCtx, spike);\n" +
      "    if (spike && lod !== 'far') {\n" +
      "      // Each raised fold is one upswept leaf, from the round forehead through the\n" +
      "      // shoulder to the thin back edge. Sections are authored in crown widths.\n" +
      "      // The closed scalp remains behind them; they overlap it without a new draw.\n" +
      "      const w=0.352, [radial,count]=lod==='hero' ? [14,9] : [10,5];\n" +
      "      const main=[\n" +
      "        [0.475,0,0.429,0,0],[0.441,0,0.478,0.133,0.124],\n" +
      "        [0.360,0,0.532,0.212,0.208],[0.236,0,0.552,0.238,0.218],\n" +
      "        [0.091,0,0.553,0.221,0.210],[-0.050,0,0.572,0.188,0.184],\n" +
      "        [-0.201,0,0.602,0.153,0.133],[-0.325,0,0.628,0.105,0.053],\n" +
      "        [-0.422,0,0.681,0,0],\n" +
      "      ];\n" +
      "      const wing=[\n" +
      "        [0.373,0.351,0.416,0,0],[0.342,0.320,0.432,0.112,0.093],\n" +
      "        [0.282,0.320,0.478,0.172,0.140],[0.180,0.306,0.510,0.209,0.147],\n" +
      "        [0.067,0.295,0.518,0.204,0.125],[-0.055,0.282,0.531,0.181,0.096],\n" +
      "        [-0.172,0.259,0.553,0.154,0.071],[-0.289,0.232,0.585,0.098,0.035],\n" +
      "        [-0.404,0.202,0.638,0,0],\n" +
      "      ];\n" +
      "      const stations=[0,0.105,0.203,0.322,0.46,0.62,0.754,0.884,1];\n" +
      "      for (const side of [-1,1,0]) {\n" +
      "        const rail=side===0?main:wing, col=rail[0].map((_,i)=>rail.map(q=>q[i]));\n" +
      "        const seat=(u,i)=>interpTable(stations,col[i],u);\n" +
      "        const point=(x,y,z)=>new V3(HEAD_C.x+x*w,HEAD_C.y+y*w,HEAD_C.z+z*w);\n" +
      "        const kick=u=>(side===0?0.064:0.111)*sstep(0.47,0.96,u);\n" +
      "        const foreWing=u=>side===0?0:sstep(0.025,0.145,u)*(1-sstep(0.38,0.61,u));\n" +
      "        // The crown curls up from the front seat, then flares back over the hinge.\n" +
      "        // Sample one shared section field for the pole, rings, winding and LODs.\n" +
      "        const raised=side\n" +
      "          ? [0,0.021,0.043,0.058,0.058,0.061,0.047,0.020,0.002]\n" +
      "          : [0,0.025,0.046,0.061,0.065,0.059,0.049,0.035,0.019];\n" +
      "        const sweep=[0,-0.010,-0.013,-0.019,-0.016,-0.011,0.004,0.041,0.061];\n" +
      "        const roll=(q,u,c)=>{\n" +
      "          const end=sstep(side ? 0.69 : 0.90,1,u);\n" +
      "          const arch=lerp(side ? 0.5+0.5*c : (0.5+0.5*c)*sstep(-0.8,-0.1,c),1,end);\n" +
      "          q.y+=interpTable(stations,raised,u)*arch;\n" +
      "          q.x+=side ? side*interpTable(stations,sweep,u)*arch : q.x*0.25*arch;\n" +
      "          if(side){\n" +
      "            const zone=sstep(0.15,0.36,u)*(1-sstep(0.67,0.85,u));\n" +
      "            q.y-=zone*side*(q.x-side*0.095)*0.12*arch;\n" +
      "            q.x-=zone*side*0.008*(1-c*c);\n" +
      "          }\n" +
      "          if (side) q.z-=0.032*sstep(0.48,1,u);\n" +
      "          if (side && !hat?.rim) {\n" +
      "            const sweep=sstep(0.69,1,u)*sstep(0.103,0.12,Math.abs(q.x))*sstep(1.418,1.463,q.y)*sstep(-0.795,-0.25,c);\n" +
      "            q.z+=0.02*sweep;\n" +
      "            q.x+=side*0.007*sweep;\n" +
      "            q.y+=0.003*sweep;\n" +
      "            const cheek=sstep(1.448,1.459,q.y)*sstep(0.48,0.705,u)*(1-sstep(0.84,1,u))*sstep(0.132,0.144,Math.abs(q.x))*(1-sstep(-0.32,0.31,c));\n" +
      "            q.x+=side*0.020*cheek;\n" +
      "            q.y-=0.022*cheek;\n" +
      "          }\n" +
      "          return q;\n" +
      "        };\n" +
      "        const center=u=>roll(point(side*(seat(u,1)+0.019*foreWing(u)),seat(u,2)+kick(u)-0.042*foreWing(u),seat(u,0)),u,0);\n" +
      "        const vAt=j=>j<0?0:j>=count?1:(j+0.62)/(count+0.24);\n" +
      "        const rows=Array.from({length:count},(_,j)=>{\n" +
      "          const u=vAt(j), [z,x,y,rx,ry]=col.map((_,i)=>seat(u,i));\n" +
      "          const thin=sstep(0.41,0.89,u), bank=side*lerp(0.19,0.40,thin);\n" +
      "          return Array.from({length:radial},(_,i)=>{\n" +
      "            const a=i*TAU/radial, c=Math.cos(a), s=Math.sin(a);\n" +
      "            const belly=Math.max(0,-c), seatBlend=sstep(0.016,0.16,u)*(1-sstep(0.51,0.74,u));\n" +
      "            const breadth=foreWing(u);\n" +
      "            const dx=s*(rx+0.026*breadth)*(1-0.065*belly*seatBlend), dy=c*ry*(1-0.28*thin*s*s);\n" +
      "            const seatDrop=Math.min(0.052,Math.max(0,y+dy-0.305))*Math.pow(belly,1.1)*seatBlend;\n" +
      "            return roll(point(side*(x+0.019*breadth)+dx,y+dy+bank*dx+kick(u)-seatDrop-0.042*breadth,z-side*0.12*dx*thin),u,c);\n" +
      "          });\n" +
      "        });\n" +
      "        const g=gridGeo(rows,{wrapU:true,poles:{start:center(0),end:center(1)},\n" +
      "          outward:(p,o)=>{const z=(p.z-HEAD_C.z)/w; let a=0,b=1;\n" +
      "            for(let i=0;i<8;i++){const u=(a+b)*0.5;if(seat(u,0)>z)a=u;else b=u;}\n" +
      "            o.copy(center((a+b)*0.5));},\n" +
      "          uv:(i,j)=>[vAt(j),Math.cos(i*TAU/radial)],poleUv:{start:[0,1],end:[1,0]},\n" +
      "        });\n" +
      "        const uv=g.attributes.uv;\n" +
      "        B.add(g,{bone:'head',ex:-0.08,v3:[0.012,-4.875,1],uv:true,\n" +
      "          color:(q,i)=>_c.setRGB(sstep(0.26,0.996,uv.getX(i)),side===0?0:1,(Math.sin((i%(radial+1))*TAU/radial)+1)*0.5)});\n" +
      "      }\n" +
      "    }"],
    ["spike: joint rig shares the mesh already generated by the crown",
      "(joinedTwin && si < 2) || (styleIdx === 0 && !hat.rim), joinedTwin && si >= 2);",
      "spike || (joinedTwin && si < 2) || (styleIdx === 0 && !hat.rim), joinedTwin && si >= 2);"],
    ["spike: use real strand rest positions instead of dummy vertical springs",
      "  if (styleIdx === 1 && !hat.rim) {\n" +
      "    for (const x of [-0.063, 0, 0.063]) {\n" +
      "      const si = bi++;\n" +
      "      for (let k = 0; k < HAIR_SEGS; k++) rest[`hair${si}_${k}`] = HEAD_C.clone().add(new V3(x, 0.10 + k*0.02, 0.05));\n" +
      "      rest[`hairTip${si}`] = HEAD_C.clone().add(new V3(x, 0.16, 0.05));\n" +
      "      meta.push({ dir: new V3(0, 1, 0), len: 0.06, K: 3, G: 0.15 });\n" +
      "    }\n" +
      "  }\n",
      "  // Joined Spike quiffs use the actual strand rest positions above.\n"],
    ["pony: move the ruffle with its gathered root",
      "    tie: { at: [0, 0.15, -0.11] },\n",
      "    tie: { at: [0, 0.165, -0.104] },\n"],
    ['swoop: pack a lower bare-lock pigment marker without changing geometry or rig',
      "  for (let j = 0; j < rows.length; j++) for (let i = 0; i < nc; i++) { const k = j * nc + i; col[k * 3] = knotSides && j < 5 ? sideFall(meta[j][i % nA][0]) * [1,0.82,0.54,0.22,0][j] : 0; col[k * 3 + 1] = meta[j][i % nA][2]; col[k * 3 + 2] = 2.0; }\n",
      "  for (let j = 0; j < rows.length; j++) for (let i = 0; i < nc; i++) { const k = j * nc + i; col[k * 3] = knotSides && j < 5 ? sideFall(meta[j][i % nA][0]) * [1,0.82,0.54,0.22,0][j] : 0; col[k * 3 + 1] = meta[j][i % nA][2]; col[k * 3 + 2] = 2.0; }\n  // The cap uses color.r in [0,1] for the Knot sides and Tide progress.\n  // Bare Swoop tags its complete cap grid to avoid a color discontinuity across the low rows.\n  if (swoop && !hat?.rim) for (let j = 0; j < rows.length; j++) for (let i = 0; i < nc; i++) {\n    const k = j * nc + i, [az] = meta[j][i % nA], a = Math.abs(az);\n    col[k * 3] = 1.40 + 0.92 * clamp((a - 0.74)/1.13,0,1);\n  }\n"],
    ["folded tails: distinguish the tied finish from ordinary strand lining",
      "    v3: (q, i) => o.unified ? [hA[i], -3, 1] : [hA[i], o.softEdge ? -2 : 0, ao[i]],\n",
      "    v3: (q, i) => o.unified ? [hA[i], -3, 1] : [hA[i], o.ponyCheek ? -1.75 : o.tiedFinish ? (o.tiedFinish === 2 ? (o.knotSurfaceNear ? -2.40625 : -2.375) : o.tiedFinish === 3 ? (o.ponySculpt ? -2.1953125 : -2.1875) : o.ponySculpt ? -2.265625 : -2.25) : o.softEdge ? -2 : 0, ao[i]],\n"],
    ["swoop: keep the skinning centered on the longer panel",
      "const w = sstep(0.12, -0.62, el) * Math.exp(-(((az + 1.27) / 0.5) ** 4));",
      "const w = sstep(0.12, -0.62, el) * Math.exp(-(((az - 1.27) / 0.53) ** 4));"],
    ["swoop: place rig on the side of the reference part",
      "    strands: [{ pts: [O(-1.24, 0.24, -0.005), O(-1.25, 0.03, 0.002), O(-1.26, -0.22, 0.005), O(-1.26, -0.48, 0.01), O(-1.26, -0.7, 0.01)], r0: 0.04, r1: 0.025, flat: 0.5, K: 1.5, G: 0.7, suck: false, curl: 0, noClub: true, capOnly: true }],\n    cap: { pole: [0.52, 0.8, 0.3], swoop: true },",
      "    strands: [{ pts: [O(1.24, 0.24, -0.005), O(1.25, 0.03, 0.002), O(1.26, -0.22, 0.005), O(1.26, -0.48, 0.01), O(1.26, -0.7, 0.01)], r0: 0.04, r1: 0.025, flat: 0.5, K: 1.5, G: 0.7, suck: false, curl: 0, noClub: true, capOnly: true }],\n    cap: { pole: [-0.52, 0.8, 0.3], swoop: true },"],
    ["pony: compact the two drooping tail silhouettes around the original tie",
      "      // Two leaf-like lobes share a narrow gathered base and fan apart toward their rounded ends.\n      const main = { pts: [[0, 0.10, -0.075], [0, 0.15, -0.11], [-0.012, 0.205, -0.14], [-0.032, 0.258, -0.17], [-0.055, 0.30, -0.2], [-0.078, 0.32, -0.226]], r0: 0.034, r1: 0.048, taper: 1.0, tipScale: 0.9, flat: 0.72, K: 1.25, G: 0.8, suck: false, curl: 0, noClub: true, twist: 0 };\n      const back = { pts: [[0, 0.10, -0.075], [0, 0.15, -0.11], [0.013, 0.195, -0.155], [0.032, 0.225, -0.2], [0.06, 0.235, -0.245], [0.09, 0.232, -0.278]], r0: 0.029, r1: 0.040, taper: 1.0, tipScale: 0.9, flat: 0.72, K: 1.3, G: 0.8, suck: false, curl: 0, noClub: true, twist: 0 };\n      const side = { pts: [[0, 0.10, -0.075], [0, 0.15, -0.11], [-0.016, 0.18, -0.155], [-0.038, 0.193, -0.195], [-0.055, 0.196, -0.235]], r0: 0.026, r1: 0.035, taper: 1.0, tipScale: 0.88, flat: 0.7, K: 1.3, G: 0.8, suck: false, curl: 0, noClub: true, twist: 0 };\n      const lock = { pts: [IN(1.08, 0.85), S(1.17, 0.40, -0.009), S(1.24, 0.08, -0.008), [0.173, -0.018, 0.048], [0.169, -0.046, 0.057]], r0: 0.032, r1: 0.016, flat: 0.45, K: 1.8, G: 0.7, suck: false, curl: 0.08, twist: 0, noClub: true };\n      return [main, back, side, lock, { ...lock, pts: mirror(lock.pts) }];\n",
      "      // Compact two-lobe fold: the mass rises just past the tie and bends back down,\n      // not three separate stems standing away from the head.\n      const main = { pts: [[0, 0.10, -0.075], [0, 0.165, -0.104], [-0.018, 0.215, -0.146], [-0.029, 0.238, -0.202], [-0.022, 0.220, -0.261], [-0.038, 0.161, -0.303], [-0.036, 0.091, -0.312], [-0.031, 0.002, -0.308], [-0.063, -0.052, -0.287]], r0: 0.043, r1: 0.057, taper: 2.13, tipScale: 0.66, flat: 0.88, K: 1.75, G: 0.55, suck: false, curl: 0, noClub: true, twist: 0, tiedFinish: true };\n      const back = { pts: [[0, 0.10, -0.075], [0, 0.165, -0.104], [0.031, 0.193, -0.143], [0.052, 0.213, -0.174], [0.051, 0.181, -0.215], [0.046, 0.122, -0.245], [0.041, 0.072, -0.268], [0.044, 0.013, -0.266]], r0: 0.034, r1: 0.041, taper: 1.89, tipScale: 0.62, flat: 0.76, K: 1.70, G: 0.50, suck: false, curl: 0, noClub: true, twist: 0, tiedFinish: 3 };\n      // A broad temple grows into a narrow pendant, turning back under the ear.\n      // Use the original cheek rig, independent of both tied lobes and the brim cut.\n      const lock = { pts: [IN(1.08, 0.85), S(1.11, 0.50, -0.015), [0.155, 0.046, 0.068], [0.164, 0.009, 0.065], [0.165, -0.040, 0.061], [0.162, -0.081, 0.053], [0.170, -0.100, 0.035]], r0: 0.034, r1: 0.014, taper: 1.75, tipScale: 0.23, flat: 0.695, K: 1.8, G: 0.7, suck: false, curl: 0, twist: 0, noClub: true, ponyCheek: true };\n      return [main, back, lock, { ...lock, pts: mirror(lock.pts) }];\n"],
    ["knot: fold two lobes back from the joined cap neck",
      "      const bun = { pts: [[0, 0.16, -0.035], [0, 0.195, -0.035], [0, 0.24, -0.035], [0, 0.275, -0.035]], r0: 0.04, r1: 0.04, flat: 1, K: 3, G: 0.12, suck: false, curl: 0, noClub: true, bunEmbedded: true };\n",
      "      // The band hides the shared takeoff; the two flattened ends fold apart\n      // toward the rear rather than rising as a spherical bun.\n      const bun = { pts: [[-0.008, 0.149, -0.047], [-0.012, 0.188, -0.081], [-0.014, 0.240, -0.122], [-0.015, 0.273, -0.174], [-0.014, 0.269, -0.223], [-0.012, 0.247, -0.293], [-0.011, 0.218, -0.368]], r0: 0.034, r1: 0.069, taper: 1.55, tipScale: 0.84, flat: 0.45, K: 2.4, G: 0.42, suck: false, curl: 0, noClub: true, twist: .12, tiedFinish: 2 };\n      const fold = { ...bun, pts: [[0.009, 0.148, -0.046], [0.011, 0.177, -0.082], [0.009, 0.181, -0.134], [0.008, 0.169, -0.188], [0.009, 0.147, -0.245], [0.009, 0.125, -0.305], [0.008, 0.100, -0.354], [0.008, 0.093, -0.383]], r0: .032, r1: .074, flat: .45, twist: -.04, knotLower: true };\n"],
    ["knot: preserve side-rig slots and add second fold after them",
      "      return [bun, side, { ...side, pts: mirror(side.pts) }];",
      "      return [bun, side, { ...side, pts: mirror(side.pts) }, fold];"],
    ["knot: reserve the joined loft for the stem below the two lobes",
      "    const profile=[[0.176,0.060,0.005],[0.184,0.051,0.014],[0.194,0.047,0.026],[0.204,0.049,0.035],\n      [0.214,0.057,0.035],[0.226,0.064,0.035],[0.238,0.068,0.035],[0.250,0.066,0.035],\n      [0.261,0.059,0.035],[0.271,0.046,0.035],[0.278,0.029,0.035]];\n",
      "    const profile=[[0.167,0.064,0.006],[0.176,0.056,0.014],[0.185,0.050,0.023],[0.195,0.049,0.031],[0.204,0.042,0.035],[0.209,0.031,0.035]];\n"],
    ["knot: close the stem underneath the separate lobe roots",
      "  if (gathered) top.set(HEAD_C.x-0.010,HEAD_C.y+0.283,HEAD_C.z-0.035);",
      "  if (gathered) top.set(HEAD_C.x,HEAD_C.y+0.213,HEAD_C.z-0.035);"],
    ["knot: raise side hems around the ears without changing hatted styles",
      "        p.y-=0.085*k;\n        p.x+=Math.sign(az)*0.030*k;",
      "        p.y-=(hat?.rim ? 0.085 : 0.031)*k;\n        p.x+=Math.sign(az)*(hat?.rim ? 0.030 : 0.015)*k;"],
    ["swoop: carry the joined side lock below the jaw with rounded lateral steps",
      "        q.x -= 0.016 * sstep(-0.05, -0.62, el) * gauss(az + 1.27, 0.5);\n        pos.setXYZ(i, q.x, q.y, q.z);",
      "        const center = az - 1.27, lower = sstep(-0.05, -0.62, el);\n        const lw = lower * gauss(center, 0.55);\n        q.x += 0.016 * lw;\n        if (!hat.rim) {\n          const lobe = sstep(0.12, 0.79, lw), terminal = sstep(0.42, 0.86, lw);\n          const arc = Math.sin(4.0 * Math.PI * lw) * lobe;\n          // Preserve the graft at the temple, and rotate the hanging breadth\n          // toward the viewer rather than leaving a straight edge-on sheet.\n          q.y -= 0.147 * terminal;\n          q.x += 0.033 * lobe + 0.010 * arc + 0.062 * center * lobe;\n          q.z += 0.024 * lobe - 0.018 * terminal - 0.018 * center * terminal;\n        }\n        pos.setXYZ(i, q.x, q.y, q.z);"],
    ['twin: shape a high ribbon fold rather than a hanging tail',
      'O(1.95, 0.35, -0.045), [0.161, 0.010, -0.098], [0.202, -0.047, -0.112], [0.218, -0.105, -0.121], [0.226, -0.180, -0.119], [0.226, -0.250, -0.105], [0.219, -0.310, -0.090], [0.210, -0.355, -0.077]], r0: 0.046, r1: 0.043, taper: 1.35, tipScale: 0.90, flat: 0.72, K: 0.9, G: 1.0, suck: true',
      'O(1.96, 0.46, -0.026), [0.145, 0.050, -0.070], [0.176, 0.079, -0.090], [0.212, 0.113, -0.103], [0.241, 0.124, -0.146], [0.273, 0.110, -0.173], [0.281, 0.076, -0.187], [0.248, 0.027, -0.165], [0.227, -0.015, -0.141], [0.229, -0.053, -0.140], [0.248, -0.079, -0.168]], r0: 0.027, r1: 0.017, taper: 1.60, tipScale: 0.92, flat: 0.58, K: 2.2, G: 0.22, suck: false'],
    ['twin: drive shortened loops off their own contour frame',
      'G: 0.22, suck: false, cupFrom: 0.58, curl: 0, noClub: true, twist: 0, pinRoot: true };',
      'G: 0.22, suck: false, cupFrom: 0.58, twinTail: true, curl: 0, noClub: true, twist: 1.15, pinRoot: true, foldedRibbon: true, foldCant: -0.22, locks: [{ d: -0.032, h: 0.006, r: 0.78, len: 0.80, curl: -0.30, dy: -0.020, root: 0.26, tw: -0.8 }] };'],
    ['twin: flatten the bare cheek panel into a blunt angled edge',
      'O(1.12, 0.70, -0.040), O(1.16, 0.42, -0.018), [0.164, 0.024, 0.050], [0.169, -0.035, 0.058], [0.164, -0.081, 0.067]], r0: 0.031, r1: 0.023, taper: 1.2, tipScale: 0.9, flat: 0.60',
      'O(1.17, 0.72, -0.010), [0.130, 0.078, 0.042], [0.149, 0.052, 0.049], [0.155, 0.030, 0.053], [0.151, 0.013, 0.053]], r0: 0.018, r1: 0.016, taper: 0.80, tipScale: 1.0, flat: 0.95, twinCheek: true'],
    ['twin: add the distinct return ribbon behind each visible fold',
      'return [tail, { ...tail, pts: mirror(tail.pts) }, cheek, { ...cheek, pts: mirror(cheek.pts) }];\n    })(),\n    ties: [[0.207, -0.063, -0.115, 1], [-0.207, -0.063, -0.115, -1]],\n    noClip: true,\n    underHat: {',
      'const returnFold = { pts: [[0.130, 0.043, -0.057], [0.171, 0.073, -0.073], [0.227, 0.129, -0.067], [0.257, 0.119, -0.041], [0.269, 0.086, -0.059], [0.258, 0.052, -0.111], [0.224, 0.001, -0.144], [0.211, -0.032, -0.123], [0.214, -0.060, -0.118], [0.218, -0.090, -0.110]], r0: 0.024, r1: 0.017, taper: 1.70, tipScale: 0.91, flat: 0.60, K: 2.2, G: 0.18, suck: false, twinTail: true, curl: 0, noClub: true, twist: -1.41, pinRoot: true, foldedRibbon: true, foldCant: 0.71, locks: [{ d: 0.030, h: 0.004, r: 0.82, len: 0.82, curl: 0.35, dy: -0.016, root: 0.26, tw: 0.9 }] };\n      // A smaller offset return appears below the overlap instead of extending either large arm.\n      const lowFold = { pts: [[0.130, 0.067, -0.102], [0.183, 0.084, -0.121], [0.211, 0.079, -0.162], [0.226, 0.053, -0.186], [0.225, 0.017, -0.181], [0.214, -0.030, -0.156], [0.224, -0.071, -0.176], [0.205, -0.090, -0.190]], r0: 0.028, r1: 0.021, taper: 1.4, tipScale: 0.91, flat: 0.66, K: 2.25, G: 0.19, suck: false, twinTail: true, curl: 0, noClub: true, twist: 1.39, pinRoot: true, foldedRibbon: true, tuckedFold: true, foldCant: 0.53, locks: [{ d: -0.028, h: 0.005, r: 0.80, len: 0.82, curl: -0.40, dy: -0.018, root: 0.28, tw: -1.0 }] };\n      // Settle the folds against the head: less outward reach and a little more body,\n      // so the ties read as two gathered bunches rather than handles standing off the crown.\n      const settle = (sd) => ({ ...sd, r0: sd.r0 * 0.84, r1: sd.r1 * 0.88, flat: sd.flat * 0.62, locks: [...(sd.locks || []).map((L) => ({ ...L, flat: 1.0, curl: L.curl * 1.5 })), ...(sd.tuckedFold ? [] : sd.locks || []).map((L) => ({ ...L, d: -L.d * 0.85, flat: 1.0, h: -0.004, r: 0.70, len: 0.72, curl: -L.curl * 1.8, dy: 0.010, root: 0.32, tw: -L.tw }))], pts: sd.pts.map((q, i) => i < 1 || typeof q[0] !== "number" ? q : [Math.sign(q[0]) * (0.13 + (Math.abs(q[0]) - 0.13) * 0.96), q[1], q[2]]) });\n      return [tail, { ...tail, pts: mirror(tail.pts), twist: -1.15, foldCant: 0.57 }, cheek, { ...cheek, pts: mirror(cheek.pts) }, returnFold, { ...returnFold, pts: mirror(returnFold.pts), twist: 1.41, foldCant: -0.71 }, lowFold, { ...lowFold, pts: mirror(lowFold.pts), twist: -1.39, foldCant: -0.53 }].map((sd) => sd.foldedRibbon ? settle(sd) : sd);\n    })(),\n    ties: [[0.168, 0.079, -0.090, 1], [-0.168, 0.079, -0.090, -1]],\n    foldedPigtails: true,\n    noClip: true,\n    underHat: {\n      foldedPigtails: false,'],
    ['twin: keep small elastic ties, not floating bobbles, on the high folds',
      'const Rb = sec.r * 0.97 + 0.0065, Ro = sec.r * sec.flat * 1.12 + 0.0065, tube = 0.0075;',
      'const Rb = sec.r * 0.97 + 0.0065, Ro = sec.r * sec.flat * 1.12 + 0.0065, tube = style.foldedPigtails ? 0.0048 : 0.0075;'],
    ['twin: folded ties follow the same blended parent station',
      'B.add(g, { ex: GEAR.fabric, color: gcol(-2, 1.0), bone: hb(si, 0) });\n      const bead =',
      'B.add(g, { ex: GEAR.fabric, color: style.foldedPigtails ? gcol(-1, 1.05) : gcol(-2, 1.0), ...(style.foldedPigtails ? { weights: () => iwTwinWeights(si, t) } : { bone: hb(si, 0) }) });\n      if (style.foldedPigtails) {\n        /* The cap itself swells into each bunch root (see buildCap), so no separate knot mesh is added. */\n        continue;\n      }\n      const bead ='],
    ['twin: root joins the crown before the visible ribbon returns',
      'const S = specs[si].surf, start = spike ? 0.10 : hatCtx ? Math.max(0.32, (hatCtx.cut[si]?.tExit || 0) + 0.02) : 0.32;',
      'const S = specs[si].surf, rootJoin = style.foldedPigtails ? 0.24 : 0.32, start = spike ? 0.10 : hatCtx ? Math.max(rootJoin, (hatCtx.cut[si]?.tExit || 0) + 0.02) : rootJoin;'],
    ['twin: bevel the cut face without a pointed tube end',
      '    const tube = tentacleTube(S, { radial, rings, tipSteps: D.tipSteps, t0: start, capStart: false });',
      '    const tube = tentacleTube(S, { radial, rings, tipSteps: style.foldedPigtails ? 3 : D.tipSteps, t0: start, capStart: false, tipLen: spike ? 0.66 : style.foldedPigtails ? 0.64 : undefined });'],
    ['twin: use the actual hat variant for welded roots and smooth crown',
      'buildTwinJoinedCap(B, style, D, shaped, hat, hatCtx, spike);',
      'buildTwinJoinedCap(B, vs, D, shaped, hat, hatCtx, spike);'],
    ['twin: do not cut generic teeth into the small folded style',
      'function buildCap(pole = null, hat = null, D = null, spike = false, swoop = false, gathered = false, knotSides = false, crest = false) {',
      'function buildCap(pole = null, hat = null, D = null, spike = false, swoop = false, gathered = false, knotSides = false, crest = false, foldedPigtails = false) {'],
    ['twin: pass fold styling to the crown on every LOD',
      'const { geo: cap, col } = buildCap(style.cap?.pole, hat, D, spike);',
      'const { geo: cap, col } = buildCap(style.cap?.pole, hat, D, spike, false, false, false, false, !!style.foldedPigtails);'],
    ['twin: keep folded crown silhouette when far',
      'styleIdx === 6, styleIdx === 5 && !hat.rim);',
      'styleIdx === 6, styleIdx === 5 && !hat.rim, !!vs.foldedPigtails);'],
    ['twin: keep the smooth ink crown skin distinct from joined ribbon vertex data',
      'm.cap?_c.setRGB(...m.c):_c.setRGB',
      'm.cap?_c.setRGB(style.foldedPigtails ? -1 : m.c[0],m.c[1],m.c[2]):_c.setRGB'],
    ['twin: control joins and ring count for the short folded loops',
      " : Math.max(8, Math.round(D.ringsPerM * S.len * (1 - start)));",
      " : Math.max(8, Math.round(D.ringsPerM * S.len * (1 - start) * (style.foldedPigtails ? 0.56 : 1)));"] ,
    ['twin: short secondary folds do not increase the runtime triangle budget',
      'rings: Math.max(8, Math.round(D.ringsPerM * len * (1 - t0))), radial: D.radial, tipSteps: D.tipSteps, t0',
      'rings: Math.max(8, Math.round(D.ringsPerM * (sd.ponyCheek ? Math.min(len,0.205) : len) * (1 - t0) * (sd.tuckedFold ? 0.40 : sd.foldedRibbon ? 0.50 : sd.twinCheek ? 0.78 : 1))), radial: sd.foldedRibbon ? Math.max(8, Math.round(D.radial * 0.5)) : sd.twinCheek && D.lod === "game" ? 10 : D.radial, tipSteps: sd.foldedRibbon ? 3 : D.tipSteps, t0, tipLen: sd.foldedRibbon ? 0.64 : undefined'],
    ['twin: fanned companion ribbons ride the same fold bones',
      'const lt = tentacleTube(LS, { rings: Math.max(8, Math.round(D.ringsPerM * LS.len)), radial: D.radial, tipSteps: D.tipSteps });',
      'const lt = tentacleTube(LS, { rings: Math.max(8, Math.round(D.ringsPerM * LS.len * (sd.foldedRibbon ? 0.34 : 1))), radial: sd.foldedRibbon ? (D.lod === "hero" ? 8 : 6) : D.radial, tipSteps: sd.foldedRibbon ? 3 : D.tipSteps, tipLen: sd.foldedRibbon ? 0.64 : undefined });'],
    ['twin: companion ribbons carry the folded ribbon finish',
      'self: lk.occId, tint: lk.L.tint ?? 0 });',
      'self: lk.occId, tint: lk.L.tint ?? 0, unified: !!sd.foldedRibbon, foldedRibbon: !!sd.foldedRibbon, ribbonLock: !!sd.foldedRibbon });'],
    ['twin: mark the two welded folded ribbons, not the protected cheek strands',
      'return m.cap?[0.012,spike?-6:-4,1]:[m.th,spike?-5:-3,1];',
      'return m.cap?[0.012,spike?-6:-4,style.foldedPigtails ? -1 : 1]:[m.th,spike?-5:-3,style.foldedPigtails ? 1.1 + Math.abs(g.attributes.normal.getX(i)) : spike && !hat?.rim && D.lod!=="far" && m.t>0.18 ? 1.5 : 1];'],
    ['twin: mark independent folds without touching old cheek and brim materials',
      'v3: (q, i) => o.unified ? [hA[i], -3, 1] :',
      'v3: (q, i) => o.unified ? [hA[i], -3, o.foldedRibbon ? (o.ribbonLock ? 2.25 : 1.1) + Math.abs(N.getX(i)) : o.twinCheek ? -1 : 1] :'],
    ['twin: do not stamp cup circles onto a folded ribbon surface',
      'spike ? (m.si === 1 ? 0 : 1) : m.si < 2 ? (D.cups ? 0.5 : 1) : 0,m.sn*0.5+0.5',
      'spike ? (m.si === 1 ? 0 : 1) : specs[m.si].sd.suck ? (D.cups ? 0.5 : 1) : 0,m.sn*0.5+0.5'],
    ['twin: match the hanging shape below hats',
      '[0.212, -0.140, -0.125], [0.220, -0.200, -0.115], [0.218, -0.265, -0.100], [0.210, -0.325, -0.082], [0.206, -0.355, -0.074]], r0: 0.045, r1: 0.042, taper: 1.35, tipScale: 0.90, flat: 0.72',
      '[0.221, -0.140, -0.125], [0.237, -0.199, -0.111], [0.235, -0.249, -0.087], [0.212, -0.299, -0.063], [0.181, -0.329, -0.057]], r0: 0.045, r1: 0.032, taper: 1.10, tipScale: 0.82, flat: 0.72'],
    ['twin: retain dedicated suction layout below hats',
      'cupFrom: 0.58, curl: 0, noClub: true, twist: 0, pinRoot: true',
      'cupFrom: 0.58, twinTail: true, curl: 0, noClub: true, twist: 0, pinRoot: true'],
    ['twin: give the side-on tail some mass without puffing up the tie or tip',
      '  const flat = (t) => lerp(sd.flat * 0.62, Math.min(0.78, sd.flat + 0.24), sstep(0.5, 0.92, t));\n',
      '  const flat0 = (t) => lerp(sd.flat * 0.62, Math.min(0.78, sd.flat + 0.24), sstep(0.5, 0.92, t));\n' +
      '  const flat = sd.ponyCheek ? t => flat0(t)*(0.53+0.47*sstep(0.24,0.51,t)) : sd.foldedRibbon ? (t) => 1.30 * (sd.flat / 0.60) * (0.55 + 0.11 * sstep(0.08, 0.42, t) - 0.19 * gauss(t - 0.37, 0.19) - 0.14 * gauss(t - 0.64, 0.22) - 0.17 * sstep(0.74, 1.0, t)) : sd.twinCheek ? (t) => 0.42 + 0.22 * sstep(0.40, 0.80, t) : sd.twinTail ? (t) => flat0(t) + 0.105 * sstep(0.32, 0.54, t) * (1 - sstep(0.83, 1.0, t)) : flat0;\n'],
    ['twin: retained width on lower faces, narrow flag turn at the crest',
      '  const radius = (t) => rk * profile(t);',
      '  const radius = (t) => rk * profile(t) * (sd.foldedRibbon ? 1 - 0.16*gauss(t-0.34,0.16) + 0.15*gauss(t-0.72,0.16) : sd.twinCheek ? (0.45 + 0.55*sstep(0.05,0.50,t)) * (1 + 0.14*gauss(t-0.62,0.22)) : 1);'],
    ['twin: use a beveled ribbon cross-section only on the new bare locks',
      '  const section = fin\n',
      '  const section = sd.spikeQuiff ? (c, s, t) => {\n' +
      '    const lip = sstep(0.47,0.73,t), under=sstep(-0.25,-0.73,c);\n' +
      '    // The exposed tongue is a flat lower plaque with a narrow rolled edge, not a circular end cap.\n' +
      '    const face=-0.72+0.12*Math.pow(Math.abs(s),5);\n' +
      '    const width = 0.13 + (sd.spikeCenter ? 0.32*sstep(0.49,0.72,t)*(1-0.76*sstep(0.82,1,t)) : 0.11*sstep(0.46,0.69,t)*(1-sstep(0.84,1,t)));\n' +
      '    const depth = 1 + (sd.spikeCenter ? 0.45*sstep(0.52,0.73,t)*(1-0.54*sstep(0.91,1,t)) : 0);\n' +
      '    return [lerp(c,face,under*lip)*depth, s*(1+width*lip*(1-0.54*sstep(0.83,1,t)))];\n' +
      '  } : sd.foldedRibbon\n' +
      '    ? (c, s) => [c * (1 + 0.34 * s * s), s * (1 + 0.24 * c * c)]\n' +
      '    : fin\n'],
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
      'addTube(B, tube, { tm: (t) => t, len, suck, weights, occ, self: sp.occId, softEdge, unified: unified || !!sd.twinTail || !!sd.twinCheek, tiedFinish: sd.tiedFinish || 0, knotSurfaceNear: sd.tiedFinish === 2 && !hatCtx && D.lod !== "far", ponyCheek: !!sd.ponyCheek, ponyBulbCup: sd.ponySculpt === 2, ponySculpt: !!sd.ponySculpt, foldedRibbon: !!sd.foldedRibbon, twinCheek: !!sd.twinCheek });'],
    ['twin: mark the geometric discs without affecting other hair or squid cups',
      '        color: (q, i) => _c.setRGB(cups.t[i], suck, 0.5),\n',
      '        color: (q, i) => _c.setRGB(cups.t[i], suck, sd.twinTail ? 0 : 0.5),\n'],
    ['twin: share identical skinning across shell and disc where the scalp is joined',
      '  const weights = (m) => { if(m.cap && m.si === undefined)return [[\'head\',1]];const t=m.t, fade=sstep(0.04,0.45,t),x=t*HAIR_SEGS-0.5,w=[]; for(let k=0;k<HAIR_SEGS;k++)w.push([`hair${m.si}_${k}`,1-sstep(0,1,Math.abs(x-k))]);if(x<0)w[0][1]=1;if(x>HAIR_SEGS-1)w[HAIR_SEGS-1][1]=1;const wt=sstep(0.84,0.95,t);if(wt>0){for(const e of w)e[1]*=1-wt;w.push([`hairTip${m.si}`,wt]);}for(const e of w)e[1]*=fade;w.push([\'head\',1-fade]);return w; };\n',
      '  const weights = (m) => m.cap && m.si === undefined ? [[\'head\', 1]] : iwTwinWeights(m.si, m.t);\n'],
    ['twin: reusable shell and suction skinning at a spine station',
      'function buildTwinJoinedCap(B, style, D, specs, hat, hatCtx, spike = false) {\n',
      `function iwTwinWeights(si,t) { const fade=sstep(0.04,0.45,t),x=t*HAIR_SEGS-0.5,w=[]; for(let k=0;k<HAIR_SEGS;k++)w.push([\`hair\${si}_\${k}\`,1-sstep(0,1,Math.abs(x-k))]);if(x<0)w[0][1]=1;if(x>HAIR_SEGS-1)w[HAIR_SEGS-1][1]=1;const wt=sstep(0.84,0.95,t);if(wt>0){for(const e of w)e[1]*=1-wt;w.push([\`hairTip\${si}\`,wt]);}for(const e of w)e[1]*=fade;w.push([\'head\',1-fade]);return w; }\n` +
      'function buildTwinJoinedCap(B, style, D, specs, hat, hatCtx, spike = false) {\n'],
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
      '  const iwWaveNape = (az) => {\n' +
      '    const a = Math.atan2(Math.sin(az - Math.PI), Math.cos(az - Math.PI));\n' +
      '    return 0.12 * gauss(a + 0.54,0.13) + 0.17 * gauss(a + 0.19,0.12) + 0.15 * gauss(a - 0.15,0.13) + 0.11 * gauss(a - 0.48,0.13);\n' +
      '  };\n' +
      '  const iwLine0 = foldedPigtails ? (az) => hairline(az) + 0.035 * (1-sstep(0.35,1.1,Math.abs(az))) + 0.03 * sstep(1.7,2.8,Math.abs(az)) - 0.60 * Math.exp(-(((Math.abs(az) - 1.20) / 0.30) ** 4)) - 0.06 * Math.exp(-(((Math.abs(az) - 1.95) / 0.30) ** 2)) + 0.07 * Math.exp(-(((Math.PI - Math.abs(az)) / 0.45) ** 2)) : swoop ? (az) => hairline(az) - (hat?.rim ? 0 : iwWaveNape(az)) - 0.22 * Math.exp(-(((az - 0.48) / 0.7) ** 2)) - 1.03 * Math.exp(-(((az - 1.27) / 0.5) ** 2)) - 0.50 * Math.exp(-(((Math.abs(az) - 2.15) / 0.42) ** 2)) - 0.80 * Math.exp(-(((az + 1.20) / 0.17) ** 4)) - 0.56 * Math.exp(-(((az + 2.12) / 0.42) ** 2)) - 0.12 * Math.exp(-(((Math.abs(az) - 2.65) / 0.35) ** 2)) : crest ? (az) => hairline(az) - 0.20 * gauss(az + 0.11, 0.34) - 0.115 * gauss(Math.PI-Math.abs(az),0.30) - 0.14 * gauss(Math.abs(az)-1.98,0.26) + 0.07 * gauss(Math.abs(az)-2.45,0.22) - 0.15 * gauss(Math.PI-Math.abs(az),0.065) - 0.13 * gauss(Math.PI-Math.abs(az)-0.30,0.060) : hairline;\n' +
      '  // S3 read: the fringe edge over the forehead is cut into points with V notches between them, not one smooth arc\n' +
      '  // (the far detail level has too few columns to carry the teeth and keeps the plain line)\n' +
      '  // round the sides and back the bundles end in rounded tips with notches cut up between them, on the same creases\n' +
      '  const iwPoleQ = new THREE.Quaternion().setFromUnitVectors(new V3(...(pole || [0, 1, 0])).normalize(), new V3(0, 1, 0));\n' +
      '  const iwSpikeLine = az => hairline(az) + 0.048*sstep(1.10,0.70,Math.abs(az)) + 0.125*sstep(1.42,2.65,Math.abs(az));\n' +
      '  const line = spike ? iwSpikeLine : foldedPigtails || crest || swoop && !hat?.rim || D && D.lod === \'far\' ? iwLine0 : (az) => iwLine0(az) - S3_TEETH.depth * sstep(S3_TEETH.reach, S3_TEETH.reach - 0.35, Math.abs(az)) * iwTooth((az + S3_TEETH.phase) / S3_TEETH.period) + S3_NAPE.depth * sstep(S3_NAPE.from, S3_NAPE.full, Math.abs(az)) * iwNotch(iwPoleQ, az, iwLine0(az));\n'],
    ['twin: shallow contour grooves on the unbroken folded crown',
      'surface(az, el, capOffset(az, el) - groove(az, el))',
      'surface(az, el, capOffset(az, el) - groove(az, el) * (foldedPigtails ? 0.20 : 1) + (foldedPigtails ? 0.040 * Math.exp(-(((Math.abs(az) - 1.20) / 0.24) ** 2) - (((el - h - 0.10) / 0.20) ** 2)) + 0.026 * Math.exp(-(((Math.abs(az) - 2.08) / 0.30) ** 2) - (((el - 0.36) / 0.28) ** 2)) : 0))'],
    ['swoop: keep the side fringe clear of the eyelid',
      '    return headSurf(az,el,off+nape,new V3());\n',
      // Apply after the groove and lip profile. Clear the raised eyelid in the
      // swept panel rather than lifting the entire scalp or removing any faces.
      '    const iwSwoopClearance = swoop && D?.lod !== "far" ? 0.0032 * sstep(-1.55,-1.11,-az) * (1-sstep(-0.64,-0.38,-az)) * (1-sstep(0.48,0.83,el)) : 0;\n' +
      '    return headSurf(az,el,off+nape+iwSwoopClearance,new V3());\n'],
    ['bob: pointed fringe edge',
      '  const line = bob ? (az) => { const a = Math.abs(az); return lerp(0.52 + 0.045 * Math.exp(-(((az + 0.18) / 0.13) ** 2)),',
      '  const iwBobHaircut = bob && D?.lod !== "far" && !hat?.rim;\n' +
      '  const iwBobFront = iwBobHaircut && !hat?.rim;\n' +
      '  // One offset part and short temple shoulders; stop before the game cuff seam and its adjacent column.\n' +
      '  const iwBobBangs = (az) => 0.460 - 0.020 * az + 0.138 * sstep(-0.37, -0.21, az) * (1 - sstep(-0.21, -0.13, az)) + 0.028 * sstep(0.37, 0.52, az) + (iwBobFront ? (az < 0 ? 0.089 : 0.040) * sstep(0.416, 0.47, Math.abs(az)) * (1 - sstep(0.506, 0.548, Math.abs(az))) : 0);\n' +
      '  // Three cap-to-tip sectors per side, hand built from aggregate turntable proportions.\n' +
      '  // The coverage curve caps the deepest rear split below the common clipped skin.\n' +
      '  const iwBobHem = (a) => {\n' +
      '    const trim = 0.04 + 0.24 * gauss(a - 1.58, 0.23);\n' +
      '    return Math.min(trim, hairline(a) + 0.088) + 0.068 * sstep(2.95,3.13,a);\n' +
      '  };\n' +
      '  const line = bob ? (az) => { const a = Math.abs(az); if (iwBobHaircut) return lerp(iwBobBangs(az), iwBobHem(a), sstep(0.58, 0.83, a)); return (iwBobHaircut || D && D.lod === \'far\' ? 0 : -S3_TEETH.depth * sstep(0.62, 0.3, a) * iwTooth((az + S3_TEETH.phase) / S3_TEETH.period)) + lerp(iwBobHaircut ? iwBobBangs(az) : 0.52 + 0.045 * Math.exp(-(((az + 0.18) / 0.13) ** 2)),'],
    ['bob: sculpt the profile without touching the front or crown',
      '  const bobRows = [], bobMeta = [];\n',
      '  const iwBobProfile = bob && D?.lod !== "far" && !hat?.rim;\n' +
      '  const bobRows = [], bobMeta = [];\n'],
    ['bob: shape temples and rear lobes at the existing hem',
      '    const a0 = Math.abs(az);\n    const hang = bob ? sstep(0.55, 0.85, a0) * sstep(-0.08, -0.25, el) : 0;\n',
      '    const a0 = Math.abs(az);\n' +
      '    const hang = bob ? sstep(0.55, 0.85, a0) * sstep(-0.08, -0.25, el) : 0;\n'],
    ['bob: round the side locks and draw the back volume towards the neck',
      '      p.x += Math.sin(az) * (rear + side - valley); p.z += Math.cos(az) * (rear + side - valley);\n',
      '      p.x += Math.sin(az) * (rear + side - valley); p.z += Math.cos(az) * (rear + side - valley);\n' +
      '      if (iwBobProfile) {\n' +
      '        const temple = 0.0066 * gauss(a - 0.79, 0.20) * gauss(el + 0.03, 0.28);\n' +
      '        p.x += Math.sin(az) * temple; p.z += Math.cos(az) * temple;\n' +
      '      }\n'],
    ['bob: avoid broad back panel under the six smaller terminals',
      '      p.x += Math.sin(az) * (rear + side - valley); p.z += Math.cos(az) * (rear + side - valley);\n' +
      '      if (iwBobProfile) {',
      '      const rearBody = iwBobProfile ? 0.34 * rear + 0.62 * (side - valley) : rear + side - valley;\n' +
      '      p.x += Math.sin(az) * rearBody; p.z += Math.cos(az) * rearBody;\n' +
      '      if (iwBobProfile) {'],
    ["bob: retain a largely smooth crown region 1",
      "      const off = kind === 'in' ? -0.0048 : kind === 'lip0' ? -0.0006 : kind === 'lip1' ? T * 0.5 * lip : kind === 'lip2' ? T * 0.88 * lip : T * (0.9 + 0.1 * k) - groove(az, el);\n      const edge = !bob ?",
      "      const off = kind === 'in' ? -0.0048 : kind === 'lip0' ? -0.0006 : kind === 'lip1' ? T * 0.5 * lip : kind === 'lip2' ? T * 0.88 * lip : T * (0.9 + 0.1 * k) - groove(az, el) * (iwBobHaircut ? 0.29 : 1);\n      const edge = !bob ?"],
    ["bob: retain a largely smooth crown region 2",
      "      return [point(az, el, capOffset(az, el) - groove(az, el)), el, clamp((el - h) / 0.25, 0, 1)];\n    });\n  }\n  const top = headSurf(0, Math.PI / 2, capOffset(0, Math.PI / 2), new V3());\n  // under a dome hat the cap is never seen:",
      "      return [point(az, el, capOffset(az, el) - groove(az, el) * (iwBobHaircut ? 0.29 : 1)), el, clamp((el - h) / 0.25, 0, 1)];\n    });\n  }\n  const top = headSurf(0, Math.PI / 2, capOffset(0, Math.PI / 2), new V3());\n  // under a dome hat the cap is never seen:"],
    ['bob: tag just the connected Bob cap and its tips',
      '  for (let j = 0; j < bobRows.length; j++) for (let i = 0; i < nc; i++) { const k = j * nc + i; col[k * 3] = 0; col[k * 3 + 1] = bobMeta[j][i % nA][2]; col[k * 3 + 2] = 2.0; }\n' +
      '  if (!under) { const last = g.attributes.position.count - 1; col[last * 3 + 1] = 1; col[last * 3 + 2] = 2.0; }\n',
      '  const bobDyeMarker = bob ? 3 : 0;\n' +
      '  for (let j = 0; j < bobRows.length; j++) for (let i = 0; i < nc; i++) { const k = j * nc + i; col[k * 3] = bobDyeMarker; col[k * 3 + 1] = bobMeta[j][i % nA][2]; col[k * 3 + 2] = iwBobFront && Math.abs(bobMeta[j][i % nA][0]) < 0.61 ? 2.07 : 2.0; }\n' +
      '  if (!under) { const last = g.attributes.position.count - 1; col[last * 3] = bobDyeMarker; col[last * 3 + 1] = 1; col[last * 3 + 2] = 2.0; }\n'],
    ['bob: preserve the shell and replace only sector hem quads',
      "  const g = gridGeo(bobRows, { wrapU: true, poles: under ? {} : { end: top }, skip: under, outward: HEAD_C, uv: (i, j) => [bobMeta[j][i % nA][0], bobMeta[j][i % nA][1]], poleUv: { end: [0, Math.PI / 2] } });\n",
      "  const iwBobSectors = [];\n  if(iwBobHaircut) {\n    const sides = [\n      { center:1.00, half:0.38, x:0.161, y:-0.116, z:0.108, radius:0.0432, flatten:0.80 },\n      { center:1.99, half:0.29, x:0.176, y:-0.110, z:-0.068, radius:0.0405, flatten:0.84 },\n      { center:2.67, half:0.28, x:0.080, y:-0.081, z:-0.180, radius:0.034, flatten:0.72 },\n    ];\n    for (const side of [-1,1]) for (const shape of sides) {\n      const az=shape.center*side;\n      const li=Math.ceil((az-shape.half+Math.PI)*nA/TAU);\n      const hi=Math.floor((az+shape.half+Math.PI)*nA/TAU);\n      if (hi-li>=4) iwBobSectors.push({...shape, lo:li, hi, az, side});\n    }\n  }\n  const skipBob = iwBobHaircut ? (i,j) => j < 4 && iwBobSectors.some(r => i >= r.lo && i < r.hi) : under;\n  const g = gridGeo(bobRows, { wrapU: true, poles: under ? {} : { end: top }, skip: skipBob, outward: HEAD_C, uv: (i, j) => [bobMeta[j][i % nA][0], bobMeta[j][i % nA][1]], poleUv: { end: [0, Math.PI / 2] } });\n"],
    ['bob: round six closed terminal cuffs on shared cap roots',
      "  if (!under) { const last = g.attributes.position.count - 1; col[last * 3] = bobDyeMarker; col[last * 3 + 1] = 1; col[last * 3 + 2] = 2.0; }\n  return { geo: g, col };\n}\n",
      "  if (!under) { const last = g.attributes.position.count - 1; col[last * 3] = bobDyeMarker; col[last * 3 + 1] = 1; col[last * 3 + 2] = 2.0; }\n  if (iwBobHaircut) {\n    // Each cuff reuses a sector of the cap's true outer boundary. The return\n    // arc turns inside the scalp hull, allowing a continuous rounded underside.\n    const all = [g], cols = [col], vv = new V3(), nn = new V3(), bs = new V3();\n    const levels = D?.lod === \"hero\" ? [0.10,0.27,0.47,0.67,0.82,0.93,1.00] : [0.12,0.34,0.58,0.79,0.94,1.00];\n    for (const ring of iwBobSectors) {\n      const { lo, hi, az, side, x, z, y, radius, flatten } = ring;\n      const rearOuter = Math.abs(az)>1.4 && Math.abs(az)<2.35;\n      const radial = new V3(Math.sin(az),0,Math.cos(az));\n      const tangent = new V3(Math.cos(az),0,-Math.sin(az));\n      const root = bobRows[4].slice(lo,hi+1), steps = root.length - 1;\n      const first = root[0], last = root[steps];\n      const center = first.clone().lerp(last,0.5).addScaledVector(radial,-0.019);\n      const dest = new V3(HEAD_C.x + side*x, HEAD_C.y+y, HEAD_C.z+z);\n      const axis = dest.clone().sub(center).normalize();\n      const cross = tangent.clone().addScaledVector(axis,-tangent.dot(axis)).normalize();\n      const out = new V3().crossVectors(axis,cross).normalize(); if(out.dot(radial)<0) out.negate();\n      const origin = root.slice();\n      for(let j=1;j<steps;j++) {\n        const t = j/steps;\n        origin.push(last.clone().lerp(first,t).addScaledVector(radial,-0.046*Math.sin(Math.PI*t)));\n      }\n      const rows = [origin];\n      for(const u of levels) {\n        const c = center.clone().lerp(dest,u);\n        const exposedCuff = Math.abs(az) < 2.35;\n        // Only the bare posterior lower return carries a fuller rounded shoulder.\n        const fullness = rearOuter ? 1 + 0.13*sstep(0.50,0.65,u)*(1-sstep(0.76,0.95,u)) : 1;\n        const r = radius * fullness * ((0.76 + 0.29*sstep(0.0,exposedCuff ? 0.59 : 0.60,u)) * Math.sqrt(Math.max(0.06,1-sstep(exposedCuff ? 0.70 : 0.69,exposedCuff ? 1.066 : 1.049,u)**2)));\n        const line = [];\n        const blend = sstep(0.08,0.59,u);\n        for(let j=0;j<origin.length;j++){\n          const a=-Math.PI/2 + j/origin.length * TAU;\n          const target = c.clone().addScaledVector(out,Math.cos(a)*r*flatten).addScaledVector(cross,Math.sin(a)*r);\n          vv.copy(origin[j]).addScaledVector(bs.copy(dest).sub(center),u);\n          if (j<=steps && u<0.60) {\n            // The first visible ring follows the cap tangent as it leaves the root.\n            bs.copy(origin[j]).sub(bobRows[5][lo+j]).normalize();\n            const span = Math.max(0.020,center.y-dest.y);\n            nn.copy(origin[j]).addScaledVector(bs,u*span/Math.max(Math.abs(bs.y),0.54));\n            vv.lerp(nn, 1-sstep(0.08,0.60,u));\n          }\n          vv.lerp(target,blend);\n          if (rearOuter) {\n            // Extend only the inner return and the final ring, preserving the joined root.\n            const fold = sstep(0.10,0.74,-Math.cos(a));\n            const endShape = sstep(0.90,1.0,u);\n            const below = lerp(sstep(0.64,0.97,u)*fold,1.0,endShape);\n            vv.y -= 0.012*below; vv.x += side*0.007*below; vv.z += 0.002*below;\n            vv.addScaledVector(cross,0.0036*Math.sin(a)*fold*sstep(0.67,0.99,u)*(1-0.70*endShape));\n          }\n          line.push(vv.clone());\n        }\n        rows.push(line);\n      }\n      const end = dest.clone().addScaledVector(axis,Math.abs(az)<2.35 ? 0.006 : 0.010);\n      if (rearOuter){end.y-=0.012;end.x+=side*0.007;end.z+=0.002;}\n      const skin = gridGeo(rows, {\n        wrapU: true, poles: { end },\n        outward: (p,o) => o.copy(center).lerp(dest,clamp((p.y-center.y)/(dest.y-center.y),0,1)),\n      });\n      const P = skin.attributes.position, UV = skin.attributes.uv, N = skin.attributes.normal;\n      const normal = g.attributes.normal, lay = new Float32Array(P.count*3), stride = origin.length+1;\n      for (let j = 0; j < P.count; j++) {\n        vv.fromBufferAttribute(P,j).sub(HEAD_C).normalize().applyQuaternion(qp);\n        const d = Math.max(0.04,1+vv.y);\n        UV.setXY(j,vv.x/d,vv.z/d);\n        const row = Math.floor(j/stride);\n        const turn = Math.max(0,-Math.cos(-Math.PI/2 + (j % stride)/origin.length * TAU));\n        lay[j*3] = Math.abs(az)>2.35 ? 3.35 : 3.5 + (Math.abs(az)<1.4 ? 0.18*turn : 0); lay[j*3+1] = 1 - (row === 0 ? 0 : levels[row-1] ?? 1); lay[j*3+2] = Math.abs(az)>1.4 && Math.abs(az)<=2.35 ? 2.125 + 0.51 * (row > levels.length ? 0.25 : (j % stride) / origin.length) : 2; // Paint coordinate only on the outer rear cuff.\n      }\n      // Coincident outer boundary vertices share normals with the shell.\n      for(let j=0;j<=steps;j++) {\n        const k = 4*(nA+1) + lo+j;\n        vv.fromBufferAttribute(normal,k).multiplyScalar(0.64).addScaledVector(nn.fromBufferAttribute(N,j),0.36).normalize();\n        normal.setXYZ(k,vv.x,vv.y,vv.z);\n        col[k*3+1] = 1;\n        N.setXYZ(j,vv.x,vv.y,vv.z);\n        if(j===0) N.setXYZ(origin.length,vv.x,vv.y,vv.z);\n      }\n      all.push(skin); cols.push(lay);\n    }\n    const merge = mergeGeometries(all);\n    const color = new Float32Array(merge.attributes.position.count * 3);\n    let offset = 0; for (const a of cols) { color.set(a, offset); offset += a.length; }\n    for (const geom of all) geom.dispose();\n    return { geo: merge, col: color };\n  }\n  return { geo: g, col };\n}\n"],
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
      '        const bulge=(iwSideLock ? 0.020+0.024*sstep(0.52,0.83,u) : (0.024-(iwSculptNear ? 0.006*sstep(0.40,0.76,u) : 0)))*Math.sin(Math.PI*f)*sstep(0.17,0.58,u)*cap;\n'],
    ['tide: tip curl stays in the free portion, after the joined root',
      '        const inner=p.clone().addScaledVector(radial,-0.018*Math.sin(Math.PI*f)*sstep(0.05,0.35,u)*cap);\n',
      '        // Create a rounded outer dome without pushing the lining into the arms.\n' +
      '        // The pressure falls away along the front/back edges of the leaf.\n' +
      '        const dome = iwSideLock ? 0.040*iwEgg*Math.sqrt(Math.max(0,4*f*(1-f)))*cap : 0;\n' +
      '        if (iwSideLock) {\n' +
      '          // Shift the widest profile down the same lock rather than inflating its tip.\n' +
      '          const profileFit = iwSculptNear ? -0.12*gauss(u-0.695,0.087)+0.025*gauss(u-0.826,0.052) : 0;\n' +
      '          p.z += (p.z-centerShell.z)*(iwBladeDepth+profileFit);\n' +
      '          const lateral = 1-0.19*sstep(0.45,0.76,u);\n' +
      '          p.x = centerShell.x+(p.x-centerShell.x)*lateral+iwSide*(iwTailFlare(u)+dome-0.012*iwEgg);\n' +
      '          p.y -= iwTailDrop(u) + 0.018*sstep(0.67,0.94,u)*(f-0.5)*iwSide*cap;\n' +
      '          p.z += iwTailSweep(u);\n' +
      '        } else if (u > splitStart) {\n' +
      '          // Tuck the free ends in under the cap and carry four separate lobes\n' +
      '          // down toward the neck. Do not move any of the shared root rings.\n' +
      '          const free = sstep(splitStart,0.93,u);\n' +
      '          p.y -= (iwNape ? 0.045 : 0.034)*free;\n' +
      '          if (!hat?.rim) {\n' +
      '            // Shape the free nape independently of its welded scalp edge.\n' +
      '            const inset = sstep(0.24,0.69,u);\n' +
      '            // Map the original drop monotonically; adding a u-based lift\n' +
      '            // can reverse winding between the middle rings.\n' +
      '            const drop = Math.max(0,mid.y-(iwNape ? 0.024 : 0.052)-p.y);\n' +
      '            p.y += (iwNape ? 0.42 : 0.49)*drop*drop/(0.012+drop);\n' +
      '            const endEase = sstep(0.80,0.998,u)**2;\n' +
      '            p.x *= 1-(iwNape ? 0.26 : 0.34)*inset+(iwNape ? 0.23 : 0.10)*endEase;\n' +
      '            p.z += (iwNape ? 0.021 : 0.014)*inset*(1-0.84*endEase);\n' +
      '          }\n' +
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
      `      const width=cap*(iwSideLock ? iwLeaf*iwPoint : lerp(1,iwNape ? 0.81 : ${S3_STRANDS.panel},split)*lerp(1,0.36,sstep(0.55,0.94,u))*(1-(iwSculptNear ? (iwNape ? 0.105 : 0.135)*sstep(0.42,0.78,u) : 0)));\n` +
      '      for(let k=0;k<=count;k++) {\n'],
    ['tide: no per-vertex taper calculation',
      '        const part=sstep(0.60,0.94,u);\n        const width=lerp(1,0.62,part)*cap;\n', ''],
  ],
};

function iwCrestRange(code, start, end, replacement, label) {
  const a = code.indexOf(start), b = code.indexOf(end, a + start.length);
  if (a < 0 || b < 0 || code.indexOf(start, a + start.length) !== -1 || code.indexOf(end, b + end.length) !== -1)
    throw new Error(`INKWAVE Crest conflict (${label})`);
  return code.slice(0,a) + replacement + code.slice(b);
}
function iwAdaptCrest(rel, code) {
  if (rel === 'src/game/character-geo.js') {
    code = iwCrestRange(code, '  const crestProfile = p => {\n', '\n  const scal = (az)', `  // Overlapping ellipsoid envelopes share one continuous radial scalp.
  // Analytic intervals avoid iterative sampling; only connected hits can lift a ray.
  const iwCrestLobes = crest ? [
    // Front-top mass only; the crown and back are one rope of long rolls (iwCrestRope).
    // Fill under the front roll so it curls down to the brow instead of cantilevering.
    [-0.004,0.066,0.140,0.066,0.062,0.072],
    // Raised shoulder over the front roll, so the profile rises and then curls down to the coil.
    [-0.002,0.200,0.150,0.066,0.062,0.066],
    [-0.004,0.142,0.188,0.088,0.100,0.062,-0.98,0],
    // A braid of overlapping puffs from the crown to the nape, alternating sides.
    ...[0.86,1.36,1.86].map((th,i)=>{
      const R=0.198;
      return [0,R*Math.sin(th),R*Math.cos(th),0.104+0.016*sstep(1.3,1.9,th),0.094,0.094,th-Math.PI/2,0];
    }),
    // Behind the crown the braid turns into broad overlapping rolls, all
    // slanting the same way across the centre line, each tucked under the one above.
    ...[2.36,2.80,3.22].map((th,i)=>{
      const R=0.180-0.012*sstep(2.6,3.3,th), w=1-0.12*sstep(2.3,3.25,th);
      return [[0.016,-0.014,0.012][i],R*Math.sin(th),R*Math.cos(th),0.118*w,0.066,0.098*(1-0.18*sstep(2.7,3.3,th)),th-Math.PI/2,0.72];
    }),
  ].map(iwCrestLobe) : null;
  // Under the rolled tip the cap itself rounds forward, down to the hairline,
  // so the tip reads as a curl rather than a flat visor over the brow.
  const iwCrestBelly = crest ? [
    [-0.002,0.092,0.172,0.078,0.060,0.080],
  ].map(iwCrestLobe) : null;
  function iwCrestLobe([x0,y0,z0,sx,sy,sz,f,tw]){
    // Each envelope carries its own frame: across, along the arc, and radial.
    let e1=[1,0,0],e2=[0,1,0],e3=[0,0,1];
    if(f!==undefined){
      const t=[0,-Math.sin(f),-Math.cos(f)];e3=[0,Math.cos(f),-Math.sin(f)];
      const c=Math.cos(tw),s=Math.sin(tw);
      e1=[c,s*t[1],s*t[2]];e2=[-s,c*t[1],c*t[2]];
    }
    const dot=(e)=>e[0]*x0+e[1]*y0+e[2]*z0, x=dot(e1), y=dot(e2), z=dot(e3);
    const ix=1/(sx*sx), iy=1/(sy*sy), iz=1/(sz*sz);
    return [ix,iy,iz,ix*x,iy*y,iz*z,ix*x*x+iy*y*y+iz*z*z-1,e1,e2,e3];
  }
  const iwLobeRay = (lobes,dx,dy,dz,r) => {
    for(let j=0;j<lobes.length;j++) {
      const [ix,iy,iz,bx,by,bz,c,e1,e2,e3]=lobes[j];
      const qx=dx*e1[0]+dy*e1[1]+dz*e1[2], qy=dx*e2[0]+dy*e2[1]+dz*e2[2], qz=dx*e3[0]+dy*e3[1]+dz*e3[2];
      const aa=qx*qx*ix+qy*qy*iy+qz*qz*iz, bb=qx*bx+qy*by+qz*bz;
      const dd=bb*bb-aa*c;
      if(dd<=0) continue;
      const ddS=Math.sqrt(dd), near=(bb-ddS)/aa, far=(bb+ddS)/aa;
      if(far<=r||near>=r) continue;
      // Fade grazing intervals and late overlaps rather than forming detached islands.
      const overlap = sstep(0,0.038,r-near)*sstep(0,0.040,far-near);
      r+=(far-r)*overlap;
    }
    return r;
  };
  // Long rolls that run front to back over the crown and twist into a rope
  // behind it, narrowing to the nape. Height field over the scalp direction:
  // theta runs front (0) over the top (pi/2) to the nape; q is the normalized
  // lateral position inside the rope.
  const iwCrestRope = (dx,dy,dz) => {
    let th=Math.atan2(dy,dz); if(th<-1.0) th+=2*Math.PI;
    if(th<0.05||th>4.05) return 0;
    const psi=Math.asin(Math.max(-1,Math.min(1,dx)));
    const narrow=1-0.26*sstep(2.75,3.75,th);
    const q=psi/((0.54-0.05*sstep(0.9,1.6,th)+0.08*sstep(1.6,2.5,th))*narrow);
    if(Math.abs(q)>=1) return 0;
    const M=0.110*(1-0.36*sstep(1.7,3.0,th))*sstep(0.15,0.70,th)*(1-sstep(3.05,3.70,th))*(0.80+0.30*Math.exp(-(((th-0.85)/0.55)**2)));
    const env=Math.pow(1-Math.abs(q*q*q),0.5);
    // Three thick strands wound into one rope: the winding steepens behind the crown.
    const tr=Math.max(0,th-0.6), ta=Math.min(Math.max(th-2.0,0),1.2);
    const twist=1.15*tr+1.9*(ta*ta/2.4+Math.max(0,th-3.2));
    const v=q*1.5-twist+0.5, f=v-Math.round(v);
    const tube=Math.pow(0.5+0.5*Math.cos(2*Math.PI*f),0.75);
    const G=0.0*sstep(0.70,1.30,th);
    // Each winding bulges once, so the side outline reads as a row of rolls.
    const seg=0.5+0.5*Math.cos(2*Math.PI*2.0*(th-0.90));
    const S=1-0.76*sstep(0.85,1.25,th)+0.0*seg;
    return Math.max(0,M*env*S-G*(1-tube));
  };
  const iwRollSourceHeights = crest ? [0.08,0.10,0.13,0.16,0.19,0.22,0.25,0.28,0.315] : null;
  const iwRollTargetHeights = crest ? [0.080,0.087,0.105,0.126,0.143,0.173,0.220,0.268,0.315] : null;
  const crestProfile = (p,az,el) => {
    const x=p.x-HEAD_C.x,y=p.y-HEAD_C.y,z=p.z-HEAD_C.z;
    const base=Math.hypot(x,y,z);
    if(base<1e-7) return;
    const dx=x/base, dy=y/base, dz=z/base;
    const rL=iwLobeRay(iwCrestLobes,dx,dy,dz,base), rR=base+iwCrestRope(dx,dy,dz);
    const iwK=0.022, iwH=Math.min(1,Math.max(0,0.5+0.5*(rL-rR)/iwK));
    const r=rR+(rL-rR)*iwH+iwK*iwH*(1-iwH);
    const collar = sstep(0.018,0.160,el-line(az));
    let lift=(r-base)*(1-sstep(0.22,0.66,dz)*(1-collar));
    lift=Math.max(lift,(iwLobeRay(iwCrestBelly,dx,dy,dz,base)-base)*sstep(0.004,0.050,el-line(az)));
    let px=x+dx*lift;
    let py=y+dy*lift, pz=z+dz*lift;
    // Bend the outer roll over its stationary collar, without lifting the hairline.
    const laid=0.5*sstep(0.175,0.249,pz)*(1-sstep(0.074,0.132,Math.abs(px)));
    const bowed=interpTable(iwRollSourceHeights,iwRollTargetHeights,py);
    py=lerp(py,bowed,laid);
    pz-=0.017*laid*sstep(0.151,0.192,py)*(1-sstep(0.235,0.277,py));
    const u=(py-0.145)/0.071;
    const zLim=0.209+0.072*Math.sqrt(Math.max(0,1-u*u));
    pz-=0.80*laid*(1-sstep(0.184,0.222,py))*sstep(0.085,0.110,py)*Math.max(0,pz-zLim);
    // Complete the rolled face below its center rather than painting the
    // rosette onto an overhang. Keep the untouched collar inside this projection.
    const lowerTurn=0.043*gauss(py-0.105,0.028)*sstep(0.080,0.096,py)*(1-sstep(0.141,0.159,py));
    const innerRoll=(1-sstep(0.034,0.078,Math.abs(px-0.006)))*sstep(0.130,0.176,pz);
    const lowerDz=(py-0.141)/0.060;
    const lowerEnd=0.191+0.091*Math.sqrt(Math.max(0,1-lowerDz*lowerDz));
    pz += innerRoll*Math.min(lowerTurn,Math.max(0,lowerEnd-pz));
    // The outer rolling shoulder supports the lateral cup in a separate plane.
    // No change to the scalp collar, central spiral or C6 rear.
    const heelR=Math.hypot((px+0.067)/0.035,(py-0.123)/0.033,(pz-0.212)/0.043);
    const heel=0.023*(1-sstep(0.32,1.12,heelR))*sstep(0.176,0.203,pz);
    px-=0.754*heel; py-=0.657*heel;
    const sideDx=px+0.084, sideDy=py-0.108;
    const sideR=Math.hypot((pz-0.212)/0.016,(-0.657*sideDx+0.754*sideDy)/0.013);
    const sideSeat=(1-sstep(0.007,0.022,Math.abs(-0.754*sideDx-0.657*sideDy)))*sstep(0.168,0.186,pz);
    const sideRelief=(0.0023*sstep(0.47,0.69,sideR)*(1-sstep(0.86,1.14,sideR))-0.0017*(1-sstep(0.20,0.62,sideR)))*sideSeat;
    // Step the crown into separate rolled bundles: shallow grooves across the
    // top, curving back at the sides, between the front roll and the rear fold.
    if(py>0.020&&pz>-0.150&&pz<0.175&&Math.abs(px)<0.150){
      const phi=Math.atan2(pz,py)+3.0*px*px, rr=Math.hypot(px,py,pz);
      const gate=sstep(0.020,0.090,py)*(1-sstep(0.105,0.148,Math.abs(px)))*(1-sstep(0.140,0.172,pz))*sstep(0.0,0.30,phi+0.95);
      // Round fat rolls with deep creases between them, not thin wrinkles.
      const rollPhase=Math.abs(Math.sin(Math.PI*(phi-0.60)/0.36));
      const crown=0.0*(1-Math.sqrt(rollPhase))*gate;
      px-=crown*px/rr; py-=crown*py/rr; pz-=crown*pz/rr;
    }
    // Rear fronds are offset broad folds, not vertically stacked buttons.
    // Each crease is registered in bind-space; taper it before meeting the scalp.
    if(pz<-0.091&&py>-0.112&&py<0.219&&Math.abs(px)<0.125){
      const rear=0.22*sstep(0.096,0.147,-pz)*sstep(-0.111,-0.096,py)*(1-sstep(0.199,0.218,py));
      const a=py-(0.097-0.66*px-4.3*px*px);
      const b=py-(0.021-0.83*px-3.2*px*px);
      const c=py-(-0.056-1.02*px-2.6*px*px);
      const wa=sstep(-0.094,-0.067,px)*(1-sstep(0.047,0.081,px));
      const wb=sstep(-0.075,-0.055,px)*(1-sstep(0.032,0.061,px));
      const wc=sstep(-0.065,-0.046,px)*(1-sstep(0.017,0.047,px));
      const wr=(1-sstep(0.027,0.059,Math.abs(px+0.006)));
      const strand=0.12*(0.024*gauss(a,0.019)*wa+0.023*gauss(b,0.019)*wb+0.018*gauss(c,0.018)*wc);
      const lobes=0.005*gauss(a-0.024,0.019)*wa+0.006*gauss(b-0.024,0.020)*wb+0.003*gauss(c-0.024,0.018)*wc;
      const slim=0.009*gauss(py+0.034,0.040)*wr;
      const midSplay=0.014*gauss(px+0.056,0.026)*gauss(py-0.138,0.050);
      pz+=rear*(strand+slim-lobes-midSplay);
    }
    // Let the nape tips hang a little proud of the neck so they read as plump points.
    { const tipPuff=sstep(0.086,0.130,-py)*sstep(0.070,0.105,-pz)*(1-sstep(0.080,0.105,Math.abs(px)));
      pz-=0.012*tipPuff;
      pz+=0.030*sstep(0.095,0.150,-py)*sstep(0.060,0.100,-pz);
      const tuck=1-0.22*sstep(0.075,0.150,-py)*sstep(-0.02,0.04,-pz); px*=tuck; pz=pz<0?pz*tuck:pz; }
    // Separate the three nape hems by lifting the necks between them, while
    // retaining a single, joined scalp and leaving the sides above them alone.
    if(py<-0.079&&pz<-0.068&&Math.abs(px)<0.099){
      const endX=Math.abs(px);
      const napeGate=sstep(0.070,0.110,-pz)*(1-sstep(0.081,0.098,endX));
      const low=sstep(0.094,0.138,-py)*napeGate;
      const side=sstep(0.024,0.051,endX);
      const gap=gauss(px+0.028,0.009)+gauss(px-0.028,0.009);
      px+=Math.sign(px)*0.011*low*side;
      const oldY=py;
      py+=napeGate*(0.014*sstep(0.098,0.143,-oldY)+0.025*sstep(0.096,0.126,-oldY)*gap)
          -0.015*low*side*gauss(endX-0.052,0.023);
      pz+=napeGate*(0.025*gauss(oldY+0.122,0.030)*side
                  -0.021*sstep(0.081,0.094,-oldY)*gauss(oldY+0.111,0.033)*(1-sstep(0.015,0.037,endX)));
    }
    // Restore the rounded upper hood without moving the lower cup or collar.
    const hood=sstep(0.183,0.229,py)*sstep(0.145,0.212,pz)*(1-sstep(0.092,0.126,Math.abs(px)));
    px+=0.4*hood*(0.010+0.015*sstep(0.015,0.090,px));
    py-=0.010*hood;
    pz-=0.010*hood*gauss(py-0.255,0.058);
    const rollFace=(1-sstep(0.026,0.057,Math.abs(px-0.006)))*gauss(py-0.142,0.041)*sstep(0.213,0.246,pz);
    pz-=rollFace*(0.003+0.19*(px-0.006));
    // Roll the lip underneath, not forwards into a thin visor. Work in
    // scalp space so the bowl remains rounded in both side silhouettes.
    const liftAngle=el-line(az);
    if(Math.abs(az)<0.55 && liftAngle>0.001 && liftAngle<0.52){
      // A continuous half-ellipse, sampled from underside to crown. Its
      // breadth narrows at each temple without removing the undercut.
      const h=Math.max(0.0,liftAngle-0.016), phi=-1.50+6.45*h;
      const blend=sstep(0.001,0.035,liftAngle)*(1-sstep(0.31,0.51,liftAngle))*(1-sstep(0.31,0.55,Math.abs(az)));
      const lat=Math.sin(2.84*az), band=Math.cos(2.84*az);
      px=lerp(px,0.102*lat,blend);
      py=lerp(py,0.150+0.072*Math.sin(phi)*(0.23+0.77*band)+0.020*lat,blend);
      pz=lerp(pz,0.168+0.117*Math.cos(phi)*band-0.016*sstep(0.23,0.34,h)*band,blend);
    }
    const pocket=Math.hypot((px-0.009)/0.060,(py-0.159)/0.062);
    pz-=0.010*(1-sstep(0.36,1.16,pocket))*sstep(0.185,0.218,pz);
    // Round back the projecting lower snout, without moving the coil center
    // or the outer cup registrations in X/Y. The shell stays a continuous cap.
    if (D?.lod !== 'far') {
      const nose=sstep(0.215,0.281,pz)*gauss(py-0.155,0.083)*(1-sstep(0.080,0.121,Math.abs(px-0.005)));
      const shoulder=sstep(0.210,0.246,pz)*gauss(py-0.196,0.021)*(1-sstep(0.051,0.096,Math.abs(px-0.005)));
      pz-=Math.min(0.024,0.013*shoulder+0.024*nose);
    }
    // Hollow the front of the roll for its tucked return.
    const ux=(px-0.006)/0.048, uy=(py-0.140-0.03*(pz-0.263))/0.058;
    const coil=Math.hypot(ux,uy), k=sstep(0.198,0.236,pz)*sstep(0.012,0.040,lift);

    const lip=sstep(0.53,0.75,coil)*(1-sstep(0.88,1.11,coil));
    const basin=1-sstep(0.36,0.88,coil);
    const cup=Math.hypot((px-0.037)/0.022,(0.81*(py-0.236)-0.59*(pz-0.153))/0.023);
    const knob=(0.0042*sstep(0.45,0.69,cup)*(1-sstep(0.85,1.12,cup))-0.0011*(1-sstep(0.23,0.66,cup)) )*sstep(0.162,0.193,pz)*sstep(0.186,0.210,py);
    const relief=k*(0.0065*lip - 0.010*basin)+knob;
    p.set(HEAD_C.x+px+dx*relief-0.754*sideRelief,HEAD_C.y+py+dy*relief-0.657*sideRelief,HEAD_C.z+pz+dz*relief);
  };
  const rows = [], meta = [];
  const pushRow = (fn) => { const r = [], m = []; for (const az of azs) {const [p,el,g]=fn(az); if(crest) crestProfile(p,az,el); r.push(p);m.push([az,el,g]);} rows.push(r);meta.push(m); };
`, 'crown envelope');
    code = once(code, 'const scal = (az) => 0.5 + 0.5 * Math.cos(az * 11 + 0.4);', 'const scal = (az) => crest ? 0.78 : 0.5 + 0.5 * Math.cos(az * 11 + 0.4);', 'Crest avoids saw-pattern seam');
    const capStart = code.indexOf('function buildCap('), capEnd = code.indexOf('  const surface=(az,el,off)',capStart);
    if (capStart < 0 || capEnd < capStart) throw new Error('INKWAVE Crest cap scope');
    const cap = once(code.slice(capStart,capEnd), `const gd = ${S3_BUNDLES.depth} * sstep(50, 90, nA), dd = new V3();`, `const gd = crest ? 0 : ${S3_BUNDLES.depth} * sstep(50, 90, nA), dd = new V3();`, 'Crest uses envelope not cut grooves');
    code = code.slice(0,capStart)+cap+code.slice(capEnd);
    code = once(code, 'if (crest) crestProfile(top);', `if (crest) {
    // Retire alternate dense latitude rings immediately below the pole.
    // Do not redistribute the brow, temples, rear folds or nape samples.
    for(const offset of D.lod==='hero' ? [3,1] : D.lod==='game' ? [1] : []) {
      rows.splice(rows.length-offset,1);
      meta.splice(meta.length-offset,1);
    }
    crestProfile(top,0,Math.PI/2);
  }`, 'Crest pole and scroll budget');

    code = once(code, ' : crest ? (i,j) => j < 4 && Math.abs(-Math.PI + (i+0.5)*TAU/nA) < 0.35 : null;', ' : null;', 'Crest keeps the front hairline closed');
    code = iwCrestRange(code, '  if (!crest) return { geo: g, col };\n', '\n}\n\n// ------------------------------------------------------------------------------------------------\n// Headgear (style.hat).', '  return { geo: g, col };', 'retire separate forehead flap');
    code = iwCrestRange(code, '    const crestWeights = flap ? (q,i) => {\n', '\n  }\n  // ---- brows:', `    const iwCrest = styleIdx === 5 && !hat.rim;
    B.add(geo, { bone:'head', weights:knotWeights, ex:-0.08, uv:true,
      color:(q,i)=>_c.setRGB(col[i*3],col[i*3+1],col[i*3+2]),
      v3:(q,i)=>iwCrest?[-1,0,1]:[0.012,0,styleIdx===6?1:occ.ao(p.fromBufferAttribute(P,i),n.fromBufferAttribute(N,i))] });
    if (iwCrest && D.lod!=='far') {
      // Roll the free end through a full turn and back into the grey bed.
      // This is a tapering tube, not a spiral in the pigment or normal map.
      const hero=D.lod==='hero', steps=hero?24:13, sides=hero?9:6;
      const point=(x,y,z)=>new V3(HEAD_C.x+x,HEAD_C.y+y,HEAD_C.z+z);
      const roll=[], frames=[];
      for(let j=0;j<steps;j++){
        const t=j/(steps-1), angle=-0.28+9.14*t;
        const radius=0.043-0.0375*t;
        const x=0.014+radius*Math.cos(angle), y=0.145+radius*Math.sin(angle);
        const z=0.185+0.044*sstep(0.01,0.19,t)+0.006*sstep(0.40,0.74,t)-0.003*sstep(0.87,1,t);
        const width=0.0185-0.0141*t;
        const depth=0.025-0.006*t-0.008*sstep(0.84,1,t);
        const c=point(x,y,z);
        frames.push(c);
        roll.push(Array.from({length:sides},(_,i)=>{
          const a=TAU*i/sides, w=width*Math.cos(a);
          return point(x+w*Math.cos(angle),y+w*Math.sin(angle),z+depth*Math.sin(a));
        }));
      }
      const root=frames[0].clone().add(new V3(-0.009,-0.004,-0.020));
      const tip=frames[steps-1].clone().add(new V3(0.000,-0.004,-0.003));
      const loft=gridGeo(roll,{poles:{start:root,end:tip},outward:HEAD_C});
      B.add(loft,{bone:'head',ex:-0.08,uv:true,color:(q,i)=>_c.setRGB(0,loft.attributes.uv.getY(i),2),v3:[-1,0.5,1]});
      // A soft shoulder runs up to a raised lip; the entire centre is a
      // closed, recessed membrane. One on the crown, one under the flank.
      const dish=(c,axis,radius)=>{
        const n=axis.normalize(), u=new V3(0,0,1).cross(n).normalize(), v=n.clone().cross(u);
        const offset=h=>c.clone().addScaledVector(n,h);
        // The rim rolls out into a broad membrane. Recess the root so
        // the lip grows out of the hair instead of sitting on a dark peg.
        const profile=hero?[[0.78,-0.017],[0.95,-0.003],[1.0,0.004],[0.91,0.009],[0.76,0.007],[0.47,0.003]]
                          :[[0.78,-0.018],[1.0,0.004],[0.89,0.009],[0.53,0.004]];
        const count=hero?14:7;
        const shell=profile.map(([r,h])=>Array.from({length:count},(_,i)=>{
          const a=TAU*i/count;
          return offset(h).addScaledVector(u,r*radius*Math.cos(a)).addScaledVector(v,r*radius*Math.sin(a));
        }));
        const tissue=gridGeo(shell,{poles:{start:offset(-0.019),end:offset(0.002)},outward:c});
        B.add(tissue,{bone:'head',ex:-0.08,uv:true,color:(q,i)=>{
          const row=profile[Math.floor(i/(count+1))];
          // Signed rim coordinate separates the inked shoulder from the
          // recessed tissue even when both have the same geometric radius.
          const radial=row ? (row[1]<=0.004 && row[0]>=0.75 ? 2-row[0] : row[0]) : 0;
          return _c.setRGB(0,radial,2);
        },v3:[-1,1,1]});
      };
      dish(point(0.036,0.237,0.167),new V3(0.40,0.74,0.53),0.0305);
      dish(point(-0.095,0.1275,0.194),new V3(-0.92,-0.30,0.15),0.0205);
    }`, 'Crest scalp marker');
    return once(code, 'const { geo, col, flap } = style.cap?.bob', 'const { geo, col } = style.cap?.bob', 'remove unused flap binding');
  }
  if (rel === 'src/game/character-mats.js') {
    code = iwCrestRange(code, '            if (vHair.x < -0.5) {\n', '            iwGumOn = 1.0; iwGumThin', `            if (vHair.x < -0.5) {
              vec3 q = vBindPos - vec3(0.0,1.214,0.012);
              vec3 plum=mix(vec3(0.150,0.100,0.290),tc,0.04);
              float t=vGearCol.g;
              float resolved=1.0-smoothstep(0.20,0.58,fwidth(t));
              if(vHair.y>0.75){
                // The underside receives less direct light. Keep the two
                // membranes warm and satin; the outer lip takes the ink.
                float flank=1.0-step(0.0,q.x);
                float rim=smoothstep(0.72,0.93,t);
                float centre=1.0-smoothstep(0.19,0.69,t);
                vec3 tissue=mix(vec3(0.300,0.272,0.225),vec3(0.945,0.735,0.542),flank);
                vec3 lip=mix(mix(tc,vec3(0.126,0.106,0.080),0.68),mix(tc,vec3(0.265,0.202,0.153),0.80),flank);
                float crease=smoothstep(0.61,0.76,t)*(1.0-smoothstep(0.77,0.93,t));
                diffuseColor.rgb=mix(tissue*(1.0+0.37*centre),lip,rim)*(1.0-0.29*crease);
                float skirt=smoothstep(0.91,1.04,t);
                diffuseColor.rgb=mix(diffuseColor.rgb,mix(tc,vec3(0.185,0.14,0.095),0.51),skirt);
                iwSaucerLip = 0.23 * rim * resolved;
                iwH=0.0;
                iwAO=1.0-0.064*rim;
              }else if(vHair.y>0.25){
                // Pigment follows the rolled strand from the exposed ash
                // lining to its violet return, never the screen-space angle.
                vec3 ash=mix(vec3(0.22,0.18,0.15),tc,0.045);
                diffuseColor.rgb=mix(ash,vec3(0.115,0.068,0.19),smoothstep(0.34,0.50,t));
                diffuseColor.rgb=mix(diffuseColor.rgb,ash*0.54,smoothstep(0.88,1.0,t));
                iwH=0.0;
                iwAO=0.90;
              }else{
                float hood=length(vec2((q.x-0.012)/0.056,(q.y-0.146)/0.056));
                float forward=smoothstep(0.170,0.206,q.z);
                float under=forward*(1.0-smoothstep(0.123,0.189,q.y+0.40*q.x))*(1.0-smoothstep(0.070,0.112,abs(q.x)));
                diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.123,0.079,0.129),0.84*under);
                float bed=forward*(1.0-smoothstep(0.85,1.13,hood));
                diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.074,0.048,0.066),0.93*bed);
                iwAO*=1.0-0.22*bed;
              }
              float shaved=smoothstep(0.082,0.143,abs(q.x))*(1.0-smoothstep(0.094,0.158,q.y))
                           *smoothstep(-0.14,-0.07,q.z)*(1.0-smoothstep(0.080,0.150,q.z));
              float grain=(q.y+0.30*q.z+1.1*q.z*q.z)*510.0;
              diffuseColor.rgb*=1.0-0.10*shaved;
              float napeTip=(1.0-smoothstep(-0.112,-0.080,q.y))*smoothstep(0.040,0.080,-q.z);
              diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(0.46,0.38,0.60),vec3(0.70,0.66,0.80),(1.0-smoothstep(-0.168,-0.12,q.y))),0.97*napeTip);
              iwAO=mix(iwAO,1.0,napeTip);
              iwH+=0.00010*shaved*cos(grain)*(1.0-smoothstep(0.8,2.1,fwidth(grain)));
              // Deepest parts of the three overlapping rear folds are in shade,
              // painted at the same bind-space phases as the geometry.
              if(q.z<-0.091&&q.y>-0.112&&q.y<0.219&&abs(q.x)<0.125){
                float x=q.x, x2=x*x, y=q.y;
                vec3 ds=abs(y-vec3(0.097-0.66*x-4.3*x2,0.021-0.83*x-3.2*x2,-0.056-1.02*x-2.6*x2));
                vec3 aw=smoothstep(vec3(-0.094,-0.075,-0.065),vec3(-0.067,-0.055,-0.046),vec3(x))
                      *(1.0-smoothstep(vec3(0.047,0.032,0.017),vec3(0.081,0.061,0.047),vec3(x)));
                vec3 cov=(1.0-smoothstep(vec3(0.003),vec3(0.014,0.014,0.013),ds))*aw;
                float phase=dot(cov,vec3(0.16,0.17,0.13))*smoothstep(0.096,0.147,-q.z)*smoothstep(-0.111,-0.096,y)*(1.0-smoothstep(0.199,0.218,y));
                diffuseColor.rgb=mix(diffuseColor.rgb,mix(tc,plum,0.40),0.0*phase);
                iwAO*=1.0-0.0*phase;
              }
              // The three different matte hems keep their own muted warm tones
              // instead of inheriting the ink tint of the tied scalp above.
              float nape=smoothstep(0.090,0.139,-q.z)*(1.0-smoothstep(-0.106,-0.038,q.y))*(1.0-smoothstep(0.040,0.083,abs(q.x)));
              diffuseColor.rgb=mix(diffuseColor.rgb,mix(plum,tc,0.40),0.15*nape);
              float midPad=1.0-smoothstep(0.012,0.030,abs(q.x+0.001));
              float sidePad=1.0-smoothstep(0.013,0.027,abs(abs(q.x)-0.054));
              float pad=max(midPad,sidePad)*smoothstep(0.088,0.111,-q.z)*smoothstep(0.081,0.121,-q.y);
              vec3 ash=mix(vec3(0.500,0.420,0.660),vec3(0.600,0.540,0.740),smoothstep(0.099,0.131,-q.y));
              ash=mix(ash,vec3(0.560,0.500,0.680),0.30*midPad);
              diffuseColor.rgb=mix(diffuseColor.rgb,ash,0.0*pad);
            }
`, 'terminal coil pigment');
    return once(code, 'if (vHair.x < -0.5) iwRim *= smoothstep(0.038, 0.066, abs(vBindPos.x));', 'if (vHair.x < -0.5) iwRim *= 0.33;', 'no bright Crest scalp ring');
  }
  return code;
}

function iwAdaptPonyKnot(rel,code) {
  if (rel === 'src/game/character-geo.js') {
    // cosA follows the independent curve frame, not the dorsal/ventral face.
    // Negative sucker values are unused by normal strands: store the Knot's
    // stable bind-space ventral mask there. No new vertex stream is required.
    code = once(code, '  const N = tube.geo.attributes.normal, P = tube.geo.attributes.position;\n', `  const N = tube.geo.attributes.normal, P = tube.geo.attributes.position;
  if (o.ponySculpt) {
    // Recurve the late branch above the endpoint. Working on the generated
    // section positions leaves the gathered rig and cup station untouched.
    const previousNormals=o.tiedFinish!==3?null:N.array.slice();
    const turn=o.tiedFinish!==3?[-0.026,0.008,-0.010]:[-0.032,0.010,-0.016];
    for(let i=0;i<P.count;i++) {
      const t=tube.t[i],w=sstep(0.68,0.82,t)*(1-sstep(0.83,0.995,t));
      // The shorter return continues behind the main fold. A shallow depth
      // offset opens the opposite silhouette without lifting the shared root.
      const returnDepth=o.tiedFinish!==3?0:sstep(0.61,0.965,t);
      if(w>0||returnDepth>0)P.setXYZ(i,P.getX(i)+turn[0]*w-0.027*returnDepth,
        P.getY(i)+turn[1]*w,P.getZ(i)+turn[2]*w-0.006*returnDepth);
    }
    tube.geo.computeVertexNormals();
    // The original short lobe fitted its own section normals at the root.
    // Preserve those bytes where this late sweep did not touch the normal fan.
    if(previousNormals)for(let i=0;i<N.count;i++)if(tube.t[i]<=0.64) {
      N.setXYZ(i,previousNormals[3*i],previousNormals[3*i+1],previousNormals[3*i+2]);
    }
  }
`, 'closed Pony bulb dish relief and distal downward sweep');
    code = once(code, 'const tA = tube.t, cA = tube.cs, sA = tube.sn, hA = tube.thick;\n', `const tA = tube.t, cA = tube.cs, sA = tube.sn, hA = tube.thick;
  const knotVentral = i => {
    const t=-N.getY(i)+0.12*N.getZ(i), base=sstep(-0.38,0.22,t);
    if(!o.knotSurfaceNear)return base;
    const returnFace=sstep(-0.19,-0.68,cA[i])*sstep(-0.42,0.15,t);
    return Math.max(base,0.92*returnFace);
  };
  const ponyReturn = i => sstep(-0.08,0.55,N.getZ(i)+0.39*N.getX(i)+0.21*N.getY(i));
  // Slide the free end of the silver return under the outer taper, not the
  // shared shoulder. A shear across the unmodified Y/Z section leaves the
  // separation in profile and the original colour chart intact.
  let returnMask = null;
  if (o.ponySculpt && o.tiedFinish===3) {
    returnMask = new Float32Array(P.count);
    const before = N.array.slice();
    for (let i=0;i<P.count;i++) {
      returnMask[i] = -sstep(-0.12,0.54,N.getX(i)+0.10*N.getY(i));
      const depth = -P.getZ(i);
      if (depth < .277) continue;
      const slide = .016*sstep(.286,.326,depth)*sstep(1.357,1.325,P.getY(i));
      P.setX(i,P.getX(i)-slide);
    }
    tube.geo.computeVertexNormals();
    // Do not re-bake the authored normals above the adjacent one-ring.
    for (let i=0;i<P.count;i++) if (-P.getZ(i)<.277) {
      N.setXYZ(i,before[3*i],before[3*i+1],before[3*i+2]);
    }
  }
  // Preserve the contact shading from the original section, independently of
  // where the pale membrane runs. The pale end belongs on the inner long face,
  // not the short, rearward point. Neither branch changes its joint weights.
  let returnAO=null;
  if (o.ponySculpt) {
    const short=o.tiedFinish===3;
    if (!short) {
      returnAO=new Float32Array(P.count);
      returnMask=new Float32Array(P.count);
    }
    for (let i=0;i<P.count;i++) {
      const x=P.getX(i),y=P.getY(i),d=-P.getZ(i),t=tA[i];
      // Only the free lower edge may yaw inward. Leave the owner seam in place.
      const w=sstep(1.329,1.359,y)*(1-sstep(1.373,1.395,y))*sstep(.7,.76,t);
      const a=.005*sstep(.224,.254,d)*(1-sstep(.266,.288,d))*sstep(-.08,-.042,x);
      const b=.0115*sstep(.2708,.298,d)*(1-sstep(.311,.340,d));
      // Lift the open crown without moving the cuff or the root.
      const rise=.030*sstep(1.424,1.518,y-.6*x)*sstep(1.407,1.45,y)*sstep(.20,.29,t);
      // Unroll the two points in depth; retain a slight return on the longer one.
      const finish=Math.max((t-.85)/.15,0);
      const curl=short ? .021*sstep(.704,.912,t)+.018*finish*finish + .36*sstep(.78,.863,t)*(1-sstep(.91,.99,t))*(.322-.70*(y-1.322)-d) : .029*sstep(.206,.26,d)*sstep(.017,.052,-x);
      const shift=short ? 0:sstep(.789,.88,t)*(.019+1.58*(t-.898)*(t-.898)-curl);
      const z=-d+curl+shift;
      // Narrow the terminal section without moving or flattening its pole.
      const point=short ? .35*sstep(1.306,1.29,y)*(-.308+.25*(y-1.29)-z) : .82*sstep(1.300,1.274,y)*(-.264+.11*(y-1.275)-z);
      // Both tips lean inward together below the seam. A shared spatial
      // shear (not independent section translations) keeps their overlap.
      const across=x+w*(short ? -b:a), back=z+sstep(.85,.94,t)*point;
      const gather=.024*sstep(1.363,1.298,y+.58*across)*sstep(.181,.218,-back)
        *(1-.26*sstep(1.334,1.28,y));
      const taper=short ? 0 : .78*sstep(1.308,1.274,y)*sstep(.87,.93,t);
      P.setXYZ(i,lerp(across+gather,-.032,taper),y+rise,back);
    }
    // Two lanes leave one tight elastic. Each row is an evenly spaced
    // station from t=.20 to 1: X, height, depth, lateral and turning radius.
    // Keeping the arch cross section perpendicular to the turn leaves air
    // between the cuff and the falling tips, rather than a painted slit.
    const arch=short ? [
      [0,1.398,.118,.027,.025],
      [.006,1.444,.165,.030,.027],
      [.032,1.483,.199,.052,.048],
      [.034,1.488,.248,.055,.046],
      [.025,1.462,.289,.036,.027],
      [.004,1.413,.300,.031,.022],
      [-.024,1.36,.304,.016,.017],
      [-.033,1.322,.296,.012,.014],
      [-.033,1.293,.300,.002,.002]
    ] : [
      [0,1.398,.118,.047,.046],
      [-.011,1.447,.167,.048,.045],
      [-.034,1.467,.203,.058,.046],
      [-.035,1.474,.253,.062,.048],
      [-.032,1.45,.270,.042,.029],
      [-.043,1.401,.258,.043,.022],
      [-.041,1.354,.249,.022,.018],
      [-.036,1.319,.255,.009,.011],
      [-.032,1.282,.256,.001,.002]
    ];
    let last=-1, cx,cy,depth,width,height,cosB,sinB,cosR,sinR;
    function station(t){
      const k=t*10-2,j=Math.floor(k),f=k-j;
      const a=arch[Math.max(0,j-1)],b=arch[j],c=arch[j+1],d=arch[Math.min(8,j+2)];
      function component(i) {
        const u=(c[i]-a[i])*.5,v=a[i]-2.5*b[i]+2*c[i]-.5*d[i],w=1.5*(b[i]-c[i])+.5*(d[i]-a[i]);
        return b[i]+f*(u+f*(v+f*w));
      }
      cx=component(0); cy=component(1); depth=component(2); width=component(3); height=component(4);
      // The inner rail eases through a tighter turn without rolling
      // its underside back through itself near the hanging end.
      const bend=short ? 1.06-2.57*sstep(.285,.732,t) : .91-2.52*sstep(.265,.673,t);
      cosB=Math.cos(bend);sinB=Math.sin(bend);
      const roll=(short ? 1:-1)*Math.PI*.5*sstep(.46,.805,t);
      cosR=Math.cos(roll);sinR=Math.sin(roll);last=t;
    }
    for(let i=0;i<P.count;i++){
      const t=tA[i];
      if(t<=.20)continue;
      const sweep=.014*sstep(.43,.698,t);
      if(t>=(short ? .91:.975)) { P.setZ(i,P.getZ(i)-sweep); continue; }
      if(last!==t)station(t);
      const weight=sstep(.20,.256,t)*(1-sstep(short ? .758:.808,short ? .91:.975,t));
      const across=cA[i]*sinR+sA[i]*cosR,inward=cA[i]*cosR-sA[i]*sinR;
      // The parting rolls from lateral at the two crests to fore/aft
      // below the turn. This lets their rear silhouettes converge without
      // either skinned tube passing through its neighbour after separation.
      const outer=height+.017*sstep(.272,.402,t)*(1-sstep(.488,.704,t))*sstep(-.15,.85,-inward);
      const x=cx-width*across, y=cy-outer*inward*cosB, z=-depth-outer*inward*sinB;
      const turn=(1-sstep(1.38,1.493,y))*sstep(.181,.26,-z);
      const a=-.18+1.72*turn, nx=Math.cos(a), nz=-Math.sin(a);
      const sign=short ? 1:-1, gap=sign*(nx*(x-.011+.028*turn)+nz*(z+.274));
      const weightAtPart=sstep(.28,.373,t)*(1-sstep(.75,.87,t));
      const cheek=sign*.5*(.002-gap+Math.hypot(.004-gap,.009))*weightAtPart;
      P.setXYZ(i,lerp(P.getX(i),x+nx*cheek,weight),
        lerp(P.getY(i),y,weight),lerp(P.getZ(i),z+nz*cheek,weight)-sweep);
    }
    // Carry the turn forward from the crest instead of sweeping the
    // ends out behind the tie. Keep an ordered pair of points in profile
    // with one shared lateral return through the last fifth of the arch.
    for(let i=0;i<P.count;i++){
      const t=tA[i];
      if(t<=.455)continue;
      const y=P.getY(i), z=P.getZ(i), ease=short ? sstep(.60,.73,t):sstep(.51,.64,t);
      const height=y-.33*(z+(short ? .314:.264));
      const fold=short ? .061*sstep(1.462,1.324,height)+.003*sstep(1.34,1.29,y)
                       : .064*sstep(1.453,1.315,height)+.008*sstep(1.325,1.273,y);
      const side=.010*sstep(1.44,1.36,y)-.025*sstep(1.36,1.292,y);
      // Turn the two shoulders down and in without crushing their
      // sections. Keep the cup, both roots and lower taper intact.
      const shoulder=sstep(.455,.625,t)*(1-sstep(.625,.823,t));
      const lift=short ? .010*sstep(1.42,1.32,y)*ease:0;
      P.setXYZ(i,P.getX(i)+side*ease,y+lift-.016*shoulder,
        z+fold*ease+(short ? .020:.016)*shoulder);
    }
    tube.geo.computeVertexNormals();
    if (o.ponyBulbCup) {
      // A shallow signed relief on the closed tube; no overlapping disc or extra draw.
      const bead = new V3(), radial = new V3();
      for (let i=0;i<P.count;i++) {
        const u=(tube.t[i]-${PONY_BULB_CUP.t})/${PONY_BULB_CUP.along};
        const angle=tube.cs[i]*${PONY_BULB_CUP.c}+tube.sn[i]*${PONY_BULB_CUP.s};
        const d=Math.sqrt(Math.max(0,u*u+${PONY_BULB_CUP.angular}*(1-angle)));
        if (d>=1.13) continue;
        const lip=sstep(0.45,0.68,d)*(1-sstep(0.88,1.13,d));
        const bowl=1-sstep(0.16,0.62,d);
        bead.fromBufferAttribute(P,i); radial.fromBufferAttribute(N,i);
        bead.addScaledVector(radial,0.0038*lip-0.0031*bowl);
        P.setXYZ(i,bead.x,bead.y,bead.z);
      }
    }
    if (o.ponyBulbCup) tube.geo.computeVertexNormals();
    for(let i=0;i<P.count;i++){
      const t=tA[i];
      // The inside strip turns towards the cheek; in the rear view it is
      // mostly hidden by the warm exterior. Do not key pigment to the camera.
      if (short) {
        const edge=.32*sstep(.06,.62,N.getZ(i)-.42*N.getX(i));
        const seat=sstep(.55,.758,-N.getY(i))*sstep(-.19,.16,N.getX(i));
        returnMask[i]=-Math.max(edge,seat*sstep(.313,.366,t)*(1-sstep(.552,.65,t)));
      } else {
        const ventral=ponyReturn(i), face=sstep(-.08,.62,N.getX(i)+.38*N.getZ(i));
        returnAO[i]=ventral;
        returnMask[i]=-lerp(ventral,face,sstep(.39,.59,t));
      }
    }
  }
`, 'Knot return from bind-pose surface');
    // The tube colour may already read its mapped coordinate through the cached
    // mappedAt(i) helper (frozen geometry baselines); keep whichever form is present.
    const tubeT = code.includes('color: (q, i) => _c.setRGB(mappedAt(i), o.suck,') ? 'mappedAt(i)' : 'o.tm(tA[i])';
    code = once(code, `color: (q, i) => _c.setRGB(${tubeT}, o.suck, sA[i] * 0.5 + 0.5),`, `color: (q, i) => _c.setRGB(${tubeT}, o.tiedFinish === 2 ? -knotVentral(i) : returnMask ? returnMask[i] : o.tiedFinish === true ? -ponyReturn(i) : o.suck, sA[i] * 0.5 + 0.5),`, 'Knot scoped ventral mask');
    code = once(code, 'o.softEdge ? -2 : 0, ao[i]],', 'o.softEdge ? -2 : 0, o.tiedFinish === 2 ? lerp(ao[i],Math.max(ao[i],0.78),knotVentral(i)) : o.tiedFinish === true ? lerp(ao[i],Math.max(ao[i],0.85),returnAO ? returnAO[i] : ponyReturn(i)) : o.ponySculpt ? lerp(ao[i],Math.max(ao[i],0.96),-returnMask[i]) : ao[i]],', 'Knot underside retains contact shade at root');

    code = once(code,'  const profile = (t) => {\n    let r = lerp(sd.r0, sd.r1 * 0.92,', `  const profile = (t) => {
    if (sd.ponySculpt) {
      const main=sd.ponySculpt===1;
      const rootToBulb=sstep(0.075,main?0.45:0.29,t);
      const radius=lerp(sd.r0,sd.r1,rootToBulb);
      return radius*lerp(1,main?0.15:0.12,sstep(main?0.45:0.56,main?0.976:0.98,t));
    }
    if (sd.tiedFinish === true || sd.tiedFinish === 3) {
      const bulb=lerp(sd.r0,sd.r1*1.27,sstep(0.05,0.30,t));
      return bulb*lerp(1,0.24,sstep(0.43,0.99,t));
    }
    if (sd.tiedFinish === 2) {
      const span = lerp(sd.r0, sd.r1, sstep(0.03,0.43,t));
      const mid = sd.knotLower ? 0.014*gauss(t-0.60,0.23) + 0.010*gauss(t-0.79,0.18) : 0.020*gauss(t-0.63,0.23);
      return (span + mid) * lerp(1,sd.knotLower ? 0.67 : 0.64,sstep(sd.knotLower ? 0.71 : 0.72,1.0,t));
    }
    let r = lerp(sd.r0, sd.r1 * 0.92,`, 'Topknot broad leaves start near the tie');
    code = once(code,
      '  const outward = fin ? (P, o) => o.set(1, 0, 0) : (P, o) => o.copy(P).sub(capCenter).normalize();',
      '  const tiedFlat = sd.ponySculpt === 1 ? (t) => lerp(0.91,0.48,sstep(0.53,0.94,t)) : sd.ponySculpt === 2 ? (t) => lerp(0.64,0.43,sstep(0.51,0.92,t)) : sd.tiedFinish === 2 ? (t) => 0.38 + 0.26*sstep(0.17,0.55,t) - 0.06*sstep(0.83,1,t) + (sd.knotLower ? 0.08*gauss(t-0.82,0.14) : 0) : flat;\n' +
      '  const outward = fin ? (P, o) => o.set(1, 0, 0) : (P, o) => o.copy(P).sub(capCenter).normalize();',
      'Topknot leaf depth follows broadened middle');
    code = once(code,
      '  const surf = new TentacleSurface(pts, { radius, flat, twist, section, outward, transport: !fin });',
      '  const surf = new TentacleSurface(pts, { radius, flat: tiedFlat, twist, section, outward, transport: !fin });',
      'Topknot scoped leaf section');
    code = once(code,"function buildHair(styleIdx, hatIdx = 0, browIdx = 0, lod = 'hero') {",
`function iwCrestNapeTips(B, style, D) {
  // Four plump, separate points hang from the rolled nape. Their roots start
  // inside the cap shell, so only the soft cones below the hair are seen.
  const radial = D.lod === 'hero' ? 14 : D.lod === 'game' ? 10 : 6;
  const poleQuat = new THREE.Quaternion().setFromUnitVectors(new V3(...(style.cap?.pole || [0,1,0])).normalize(),new V3(0,1,0));
  const dir = new V3();
  const uvAt = (p) => {
    dir.subVectors(p,HEAD_C).normalize().applyQuaternion(poleQuat);
    const d=Math.max(1e-5,1+dir.y);return [dir.x/d,dir.z/d];
  };
  // centre x, splay, length scale
  for (const [cx,splay,len] of [[-0.064,-0.008,0.88],[-0.018,-0.002,1.04],[0.018,0.002,1.04],[0.064,0.008,0.88]]) {
    const prof = [
      // t, y, z, width half, depth half
      [0.00,-0.078,-0.108,0.018,0.012],
      [0.25,-0.101,-0.122,0.023,0.016],
      [0.50,-0.122,-0.120,0.022,0.016],
      [0.72,-0.140,-0.111,0.017,0.013],
      [0.88,-0.152,-0.102,0.010,0.008],
    ];
    const at = (t,y,z) => new V3(HEAD_C.x+cx+splay*t*t, HEAD_C.y-0.078+(y+0.078)*len, HEAD_C.z+z+(1-len)*0.012);
    const rows = (D.lod === 'far' ? prof.filter((_,j)=>j%2===0) : prof).map(([t,y,z,w,d]) => {
      const c = at(t,y,z);
      return Array.from({length:radial},(_,i)=>{ const a=i/radial*TAU; return new V3(c.x+w*Math.cos(a),c.y,c.z+d*Math.sin(a)); });
    });
    const root = at(0,-0.070,-0.100), toe = at(1,-0.161,-0.094), inside = at(0.4,-0.118,-0.112);
    const g = gridGeo(rows,{wrapU:true,poles:{start:root,end:toe},outward:inside,
      uv:(i,j)=>uvAt(rows[j][i%radial]),poleUv:{start:uvAt(root),end:uvAt(toe)}});
    B.add(g,{ex:-0.08,uv:true,bone:'head',color:_c.setRGB(0,0,2),v3:[-1,0,1]});
  }
}
function iwKnotOuterNape(B, style, D) {
  // Two shallow continuations of the nape. The base cap mesh and its skin
  // cover stay untouched; the upper rings start underneath its surface.
  const radial = D.lod === 'hero' ? 16 : D.lod === 'game' ? 12 : 8;
  const profile = [
    // center |x|, y from HEAD_C, z from HEAD_C, width half, depth half
    [0.086, -0.047, -0.135, 0.011, 0.0041],
    [0.086, -0.056, -0.132, 0.017, 0.0050],
    [0.087, -0.067, -0.140, 0.021, 0.0062],
    [0.087, -0.079, -0.134, 0.021, 0.0077],
    [0.087, -0.091, -0.124, 0.018, 0.0080],
    [0.085, -0.103, -0.116, 0.013, 0.0069],
    [0.082, -0.110, -0.111, 0.007, 0.0043],
  ];
  const poleQuat = new THREE.Quaternion().setFromUnitVectors(new V3(...(style.cap?.pole || [0,1,0])).normalize(),new V3(0,1,0));
  const dir = new V3();
  const uvAt = (p) => {
    dir.subVectors(p,HEAD_C).normalize().applyQuaternion(poleQuat);
    const d=Math.max(1e-5,1+dir.y);return [dir.x/d,dir.z/d];
  };
  for (const sx of [-1,1]) {
    const rows = (D.lod === 'far' ? profile.filter((_,j)=>j%2===0) : profile).map(([x,y,z,w,d]) =>
      Array.from({length:radial},(_,i)=>{
        const a=i/radial*TAU, dx=w*Math.cos(a);
        return new V3(HEAD_C.x+sx*(x+dx),HEAD_C.y+y,HEAD_C.z+z+0.42*dx+d*Math.sin(a));
      }));
    const root = HEAD_C.clone().add(new V3(sx*0.086,-0.043,-0.134));
    const toe = HEAD_C.clone().add(new V3(sx*0.081,-0.113,-0.109));
    const inside = HEAD_C.clone().add(new V3(sx*0.087,-0.081,-0.131));
    const g = gridGeo(rows,{wrapU:true,poles:{start:root,end:toe},outward:inside,
      uv:(i,j)=>uvAt(rows[j][i%radial]),poleUv:{start:uvAt(root),end:uvAt(toe)}});
    B.add(g,{ex:-0.08,uv:true,bone:'head',color:_c.setRGB(0,0,2),v3:[0.013,-0.35,1]});
  }
}
function buildHair(styleIdx, hatIdx = 0, browIdx = 0, lod = 'hero') {`, 'Knot closed nape continuations');
    code = once(code,'  addGear(B, vs, strandInfo, hatCtx, D);',
      '  if (styleIdx === 6 && !hat.rim) iwKnotOuterNape(B, vs, D);\n  if (styleIdx === 5 && !hat.rim) iwCrestNapeTips(B, vs, D);\n  addGear(B, vs, strandInfo, hatCtx, D);', 'bare Knot nape only');
    code = once(code,'v3:(q,i)=>iwCrest?[-1,0,1]:[0.012,0,styleIdx===6?1:', 'v3:(q,i)=>iwCrest?[-1,0,1]:[0.012,styleIdx===6&&!hat.rim?(D.lod==="far"?-0.35:-0.35546875):0,styleIdx===6?1:', 'Topknot nape pigment marker');
    code = once(code,'crest = false, foldedPigtails = false) {','crest = false, foldedPigtails = false, iwPony = false) {','Pony cap owner');
    code = once(code,'styleIdx === 5 && !hat.rim, !!vs.foldedPigtails);','styleIdx === 5 && !hat.rim, !!vs.foldedPigtails, styleIdx === 4 && !hat.rim);','Pony cap call');
    code = once(code,'const iwLine0 = foldedPigtails ?',`const iwLine0 = iwPony ? (az) => {
    const n = Math.atan2(Math.sin(az - Math.PI), Math.cos(az - Math.PI));
    const tips = 0.13*gauss(n+0.55,0.16) + 0.18*gauss(n+0.16,0.14) + 0.16*gauss(n-0.2,0.14) + 0.095*gauss(n-0.55,0.14);
    return hairline(az) + 0.04*gauss(az,0.8) - tips;
  } : foldedPigtails ?`,'smooth gathered Pony hairline and short nape lobes');
    code = once(code,'spike ? iwSpikeLine : foldedPigtails || crest ||', 'spike ? iwSpikeLine : iwPony || foldedPigtails || crest ||','Pony omits generic teeth');
    // Keep the existing rear/side bound responsible for nape sealing. Blend only
    // on the measured frontal window; the native rim has one low, shallow dip.
    code = once(code,
      '  const line = spike ? iwSpikeLine : iwPony ||',
      '  const capLine = spike ? iwSpikeLine : iwPony ||','isolated Topknot front contour');
    code = once(code,
      '  const nA = crest ? (D.lod',
      '  const topknotForehead = gathered && !hat?.rim;\n' +
      '  const knotCloseCap = topknotForehead && D?.lod !== "far";\n' +
      '  const knotFront = (az) => 1-sstep(0.49,knotCloseCap ? 1.66 : 1.06,Math.abs(az));\n' +
      '  const knotTempleFront = (az) => { const a=Math.abs(az); return sstep(0.56,0.79,a)*gauss(a-0.92,0.29)*(1-sstep(1.105,1.235,a)); };\n' +
      '  const line = topknotForehead ? (az) => lerp(capLine(az),hairline(az)-0.047*gauss(az,0.27),knotFront(az)) + (knotCloseCap ? 0.156*knotTempleFront(az) : 0) : capLine;\n' +
      '  const nA = crest ? (D.lod','Topknot nearly horizontal forehead with central dip');
    code = once(code,
      '  const specs = vs.strands.filter((sd) => !hat.rim || !sd.noHat).map((sd, si) => strandSpec(hatLocks(sd), si, capCenter));',
      `  const ponySculpt = styleIdx === 4 && !hat.rim && lod !== 'far';
  const ponyFold = (sd) => {
    // The long fold turns toward the face; the shorter one falls behind it.
    // Preserve the gathered centres and both skinned ends through the split.
    // Shared first two control points preserve the original elastic and embedded root.
    if (sd.tiedFinish === true) return {...sd, ponySculpt:1, r1:0.082, taper:2.22, tipScale:0.54,
      pts:[[0,0.100,-0.075],[0,0.165,-0.104],[-0.006,0.211,-0.146],[-0.016,0.230,-0.192],
        [-0.030,0.221,-0.235],[-0.039,0.193,-0.268],[-0.047,0.151,-0.279],[-0.047,0.107,-0.275],[-0.055,0.068,-0.307]]};
    if (sd.tiedFinish === 3) return {...sd, ponySculpt:2, r1:0.037, taper:2.32, tipScale:0.38,
      pts:[[0,0.100,-0.075],[0,0.165,-0.104],[0.019,0.207,-0.143],[0.030,0.220,-0.182],
        [0.029,0.200,-0.225],[0.027,0.165,-0.257],[0.008,0.119,-0.298],[-0.010,0.080,-0.351]]};
    return sd;
  };
  const specs = vs.strands.filter((sd) => !hat.rim || !sd.noHat).map((sd, si) => strandSpec(ponySculpt ? ponyFold(sd) : hatLocks(sd), si, capCenter));`, 'Pony sculpt only on visible hero and game tail sections');
    const knotCapStart=code.indexOf('function buildCap('), knotCapStop=code.indexOf('  const surface=(az,el,off)',knotCapStart);
    const knotCap = once(code.slice(knotCapStart,knotCapStop),
      'return Math.min(gd * (1 - Math.sqrt',
      'return Math.min(gd * (knotCloseCap ? lerp(0.10,0.66,sstep(1.24,2.75,Math.abs(az))) : topknotForehead ? 1-0.77*knotFront(az) : 1) * (1 - Math.sqrt',
      'Topknot front cap less scalloped without touching rear');
    code = code.slice(0,knotCapStart)+knotCap+code.slice(knotCapStop);
    const knotSurfaceStart = knotCapStart + knotCap.length;
    const knotSurfaceEnd = code.indexOf("  const iwWaveSteps",knotSurfaceStart);
    const knotSurface = once(code.slice(knotSurfaceStart,knotSurfaceEnd), 'const k = scal(az);\n      const h = line(az) +', 'const k = knotCloseCap ? lerp(0.78,scal(az),sstep(1.04,2.19,Math.abs(az))) : scal(az);\n      const h = line(az) +', 'Topknot hairline has no generic variation over brow and temple');
    const knotTrimmedSurface = once(knotSurface,'const p=surface(az,el,off);',
      "const localOff = knotCloseCap && kind!=='in' && kind!=='lip0' ? off-0.0056*knotTempleFront(az) : off;\n      const p=surface(az,el,localOff);",
      'Topknot remove the anterior rounded outer rim while keeping its scalp seat');
    code = code.slice(0,knotSurfaceStart)+knotTrimmedSurface+code.slice(knotSurfaceEnd);
    code = once(code, "p.y-=(hat?.rim ? 0.085 : 0.031)*k;\n        p.x+=Math.sign(az)*(hat?.rim ? 0.030 : 0.015)*k;",
      `// Bare Topknot terminates in a single slim lip in front of the ear.
        // Keep the cap fan, its UV/weights and the covered/remote rim intact.
        const a=Math.abs(az), d=Math.abs(a-1.275);
        // The seated end narrows continuously instead of ending in a block.
        // Those same rings merge into the cap above, with no second mesh.
        const narrowEar=(1-sstep(lerp(.070,.022,t),lerp(.122,.075,t),d))*sstep(1.13,1.22,a);
        const temple=(0.06*sideFall(az)+0.94*narrowEar)*t;
        p.y-=knotCloseCap ? 0.029*temple : (hat?.rim ? 0.085 : 0.031)*k;
        p.x+=Math.sign(az)*(knotCloseCap ? 0.0038*temple : (hat?.rim ? 0.030 : 0.015)*k);`,
      'Topknot less bulbous low temple edge without changing its rig');
    code = once(code, '    if (hatCtx) tuckUnderHat(tube.geo, hatCtx);\n    addTube(B, tube,', `    if (hatCtx) tuckUnderHat(tube.geo, hatCtx);
    if (sd.tiedFinish === 2 && !hatCtx && D.lod !== "far") {
      // Keep the tied proximal roots and the old shared rig; curve the
      // two late distal surfaces back into a compact, rising petal fan.
      const p = tube.geo.attributes.position;
      for (let i=0;i<p.count;i++) {
        const z=p.getZ(i)-HEAD_C.z, reach=sstep(-0.109,-0.408,z), rise=sstep(-0.146,-0.402,z);
        p.setY(i,p.getY(i)+(sd.knotLower?0.006:0.051)*rise);
        p.setZ(i,p.getZ(i)+(sd.knotLower?0.026:0.036)*reach);
        const t=tube.t[i], sole=sstep(-0.16,-0.74,tube.cs[i]);
        const broad=sstep(0.35,0.61,t)*(1-sstep(0.71,0.94,t));
        // Show the rounded lower floor at side angles, keeping the ink roof
        // and free terminal cut in place. Neither lobe is raised toward the
        // slot or enlarged radially around the scalp.
        p.setY(i,p.getY(i)-(sd.knotLower?0.022:0.005)*sole*broad);
      }
      // Hollow the middle of the real matte face rather than drawing a ring.
      // The narrow ends and the patterned exterior use the original section.
      const normals=tube.geo.attributes.normal, q=new V3(), n=new V3();
      for (let i=0;i<p.count;i++) {
        const u=(tube.t[i]-(sd.knotLower?0.65:0.63))/(sd.knotLower?0.25:0.22);
        const d=Math.sqrt(u*u+(sd.knotLower?3.75:4.30)*(1+tube.cs[i]));
        if(d>=1)continue;
        // Both leaf soles have a single shallow, broad dish. Open it
        // sideways on the face, not into the dorsal ink film or outer hem.
        const center=1-sstep(0.11,0.70,d);
        const lip=sstep(0.55,0.75,d)*(1-sstep(0.86,1.0,d));
        q.fromBufferAttribute(p,i); n.fromBufferAttribute(normals,i);
        q.addScaledVector(n,(sd.knotLower?0.0013:0.0011)*lip-(sd.knotLower?0.0113:0.0105)*center);
        p.setXYZ(i,q.x,q.y,q.z);
      }
      tube.geo.computeVertexNormals();
    }
    addTube(B, tube,`, 'Topknot compact original folded leaf ends with a shallow inset underside');

    code = once(code,'return headSurf(az,el,off+nape+iwSwoopClearance,new V3());',`const ponyCup = iwPony ? Math.hypot((Math.abs(az)-1.73)/0.229,(el-0.63)/0.183) : 2.0;
    const lip = (iwPony ? 0.0022 : 0) * (sstep(0.45,0.68,ponyCup)-sstep(0.88,1.13,ponyCup));
    const basin = (iwPony ? 0.0025 : 0) * (1-sstep(0.18,0.68,ponyCup));
    return headSurf(az,el,off+nape+iwSwoopClearance+lip-basin,new V3());`,'shallow circular tissue at Pony crown');
    code = once(code,"  if (swoop && !hat?.rim) for (let j = 0; j < rows.length; j++)", "  if (iwPony) for (let i=0;i<col.length;i+=3) col[i] = 2.60;\n  if (swoop && !hat?.rim) for (let j = 0; j < rows.length; j++)",'Pony crown marker');
    code = once(code,'const band=torus(0.048,0.0045,8,40); band.rotateX(Math.PI/2); band.scale(1,1,0.95); band.translate(HEAD_C.x,HEAD_C.y+0.194,HEAD_C.z-0.026);','const band=torus(lo?0.040:0.043,lo?0.0050:0.0074,8,40); band.rotateX(Math.PI*0.34); band.scale(1,1,0.95); band.translate(HEAD_C.x,HEAD_C.y+(lo?0.185:0.188),HEAD_C.z-(lo?0.073:0.076));','Knot tie follows gathered root');
    code = once(code,"B.add(band,{ex:GEAR.fabric,color:_c.setRGB(0.4,0.27,0.12),bone:'head'});", `const knotDye = (p, upper) => {
      const x=p.x-HEAD_C.x, z=p.z-HEAD_C.z;
      const a=Math.atan2(z+(upper?0.083:0.076),x);
      const cell=0.5+0.5*Math.sin(3*a+0.42*Math.sin(8*a+(upper?0.7:1.8))+(upper?1.3:-0.5));
      const gold=sstep(0.36,0.78,cell);
      // Irregular yellow cloth patches wrap both green bands without decals.
      return _c.setRGB(lerp(upper?0.49:0.37,0.82,gold),lerp(upper?0.73:0.66,0.64,gold),lerp(0.055,0.026,gold));
    };
    B.add(band,{ex:GEAR.fabric,color:lo?_c.setRGB(0.43,0.68,0.055):p=>knotDye(p,false),bone:'head'});
    const wrap=torus(lo?0.038:0.042,lo?0.0046:0.0068,8,32); wrap.rotateX(Math.PI*0.35); wrap.scale(1,1,0.96);
    wrap.translate(HEAD_C.x,HEAD_C.y+(lo?0.194:0.198),HEAD_C.z-(lo?0.080:0.083));
    B.add(wrap,{ex:GEAR.fabric,color:lo?_c.setRGB(0.56,0.72,0.073):p=>knotDye(p,true),bone:'head'});`, 'Knot contrasting doubled tie');
    code = once(code,'    const at = style.tie && new V3(...style.tie.at).add(HEAD_C);',`    const at = style.tie && new V3(...style.tie.at).add(HEAD_C);
    if (!hatCtx && !lo && info && at) {
      // The un-hatted near fold gathers above the scalp. Seat its original
      // cuff on the common stalk, before the short lobe leaves the fold.
      const elastic=ruffledRing(.047,.011,13,.0014,10,44);
      elastic.scale(1,.016/.011,.044/.047);
      elastic.rotateX(-.69);
      elastic.translate(-.002,1.416-.005*Math.cos(.69),-.137+.005*Math.sin(.69));
      B.add(elastic,{ex:GEAR.fabric,color:_c.setRGB(.04,.055,.11),bone:hb(0,0)});
      return;
    }`, 'Seat bare Pony cuff on the gathered stalk');
    code = once(code,'hatCtx ? 0.009 : 0.0135, 13, hatCtx ? 0.0018 : 0.0032','hatCtx ? 0.009 : 0.0075, 13, hatCtx ? 0.0018 : 0.0014','Pony modest gathering cuff');
    code = once(code,"B.add(g, { ex: GEAR.fabric, color: gcol(-2, 1.0), bone: hb(0, 0) });\n      // a small team-ink bead", "B.add(g, { ex: GEAR.fabric, color: hatCtx ? gcol(-2, 1.0) : _c.setRGB(0.04,0.055,0.11), bone: hb(0, 0) });\n      if (!hatCtx) return;\n      // a small team-ink bead", 'Pony keep cuff dark and remove exposed placeholder bead');
    return code;
  }
  if (rel === 'src/game/character-mats.js') {
    code = once(code, '            vec3 lipTint = vHair.x > 0.5 ?',
      '            if (vHair.y > -0.37 && vHair.y < -0.33) iwRim *= 1.0-0.82*smoothstep(0.045,0.119,vBindPos.z);\n' +
      '            if (abs(vHair.y + 0.35546875) < 0.001) {\n' +
      '              // Ink continues down the same narrow temple wall. Keep the cream\n' +
      '              // return elsewhere instead of a disconnected gray side stripe.\n' +
      '              float a=abs(az);\n' +
      '              float dyedTemple=smoothstep(0.51,0.78,a)*(1.0-smoothstep(1.42,1.65,a));\n' +
      '              iwRim *= 1.0-0.89*dyedTemple;\n' +
      '            }\n' +
      '            vec3 lipTint = vHair.x > 0.5 ?', 'Topknot frontal edge remains ink colored');
    code = once(code,
      'iwGumTrans = mix(tsat, mix(tsat, vec3(1.0), 0.15), iwTipK);',
      'iwGumTrans = mix(tsat, mix(tsat, vec3(1.0), 0.15), iwTipK);\n            if (vHair.y < -2.30 && vHair.y > -2.47) { float tissue = clamp(-on,0.0,1.0) * smoothstep(0.06,0.28,t); iwGumThin *= 1.0 - 0.81*tissue; iwGumTrans = mix(iwGumTrans,vec3(0.70,0.61,0.50),tissue); }\n            if (vHair.y < -2.12 && vHair.y > -2.30) { float rind=smoothstep(0.48,0.80,t); iwGumThin *= 1.0-0.75*rind; iwGumTrans=mix(iwGumTrans,vec3(0.44,0.29,0.23),0.9*rind); }\n            iwGumTrans=mix(iwGumTrans,vec3(0.43,0.31,0.24),iwPonyDye);\n            if(abs(vHair.y+1.75)<0.001) { float thinBack=smoothstep(0.35,0.69,t); iwGumThin*=1.0-0.83*thinBack; iwGumTrans=mix(iwGumTrans,vec3(0.40,0.30,0.28),thinBack); }','the ventral face is matte uncoloured tissue, not inked translucent gel');
    return once(code,'            // Connected-panel undersides use their own continuous UVs. The\n',`            if (vHair.y > -0.37 && vHair.y < -0.33) {
              vec3 head = vBindPos - vec3(0.0,1.214,0.012);
              float rear = smoothstep(0.075,0.136,-head.z) * (1.0-smoothstep(-0.082,-0.025,head.y));
              vec3 nape = mix(vec3(0.105,0.077,0.093),tc,0.24);
              diffuseColor.rgb = mix(diffuseColor.rgb,nape,rear*0.80);
            }
            if (vGearCol.r > 2.54 && vGearCol.r < 2.66) {
              vec3 head = vBindPos - vec3(0.0,1.214,0.012);
              float rawAz=abs(atan(head.x,head.z)), rawEl=atan(head.y,length(head.xz));
              float radius = length(vec2((rawAz-1.73)/0.229,(rawEl-0.63)/0.183));
              float fade = 1.0 - smoothstep(0.24,0.81,fwidth(radius));
              float bowl = (1.0-smoothstep(0.36,0.87,radius))*fade;
              float lip = (smoothstep(0.39,0.69,radius)-smoothstep(0.88,1.13,radius))*fade;
              // The wide head saucer has a more translucent rim than the outer fold.
              iwPonyBasin=fade*(1.0-smoothstep(0.66,0.97,radius));
              diffuseColor.rgb=iwPonyDish(diffuseColor.rgb,radius,fade,0.81)*mix(vec3(1.0),vec3(1.0,0.99,0.92),iwPonyBasin);
              // The head bowl subtends more pixels than the rounded tip.
              // Add a concave meniscus so the real key crosses the basin.
              iwH += 0.0015*lip - 0.0062*(1.0-smoothstep(0.01,0.56,radius))*fade;
              iwPonyWell=max(iwPonyWell,0.25*bowl);
              iwSaucerLip = max(iwSaucerLip, lip*0.96);
            }
            // Connected-panel undersides use their own continuous UVs. The
`,'Pony tissue shade independent of ink and other caps');
  }
  return code;
}

// The geometry edits anchor on the cap lines that the reviewed fdb74165 shape
// commit introduced. Test-only historical compositions still replay the source
// from before that commit, whose single-signature cap has no bob or swoop line
// to cut. Only that exact older cap passes through; any other shape still has
// to match every anchor once.
function iwAdaptSwoop(rel, code) {
  if (rel === 'src/game/character-geo.js') {
    code = iwCrestRange(code, '  const iwWaveNape = (az) => {', '  const iwLine0', `  const iwWave = swoop && !hat?.rim;
  const iwWaveA = 0.89, iwWaveB = 1.68;
  // The fringe is a lifted shell: its teal front edge stands off the brow and
  // the grey lining slopes back from that edge down to the hairline.
  // The edge is one smooth arch: no flat stretch joined to slopes, so it bends evenly.
  const iwWaveTop = (az) => 0.786 - 0.18 * az * az - 0.42 / (1 + Math.exp(-(az - 0.62) / 0.27)) - 0.30 / (1 + Math.exp((az + 0.70) / 0.32));
  // Crown rows follow the edge, one row on it and the rest closing in on it from both
  // sides, so the rolled edge is a single clean curve instead of zigzagging across rows.
  const iwWaveAlign = (az) => sstep(-1.75, -1.45, az) * (1 - sstep(0.78, 0.86, az));
  // The shell's peak is the edge, kept a little above the hairline with a rounded max and
  // never dipping into the sideburn's notch, so it runs as one smooth line down the temple.
  // In front of the ear the hairline bends down into the sideburn along a wide arc, so the
  // teal's inner edge runs on from the brow into the sideburn with no corner.
  // The short point rests in front of the ear. Lift the edge behind it
  // rather than stretching the whole short side down around the jaw.
  const iwWaveNotch = (az) => 0.344 * gauss(az + 1.16, az < -1.16 ? 0.186 : 0.246)
    - 0.098 * gauss(az + 1.57, 0.192);
  const iwWaveTemple = (az) => 0.07 * gauss(az + 0.70, 0.22);
  const iwWavePeak = (az) => {
    const top = iwWaveTop(az), floor = line(az) - iwWaveTemple(az) + 0.80 * iwWaveNotch(az) + 0.092 * (0.25 + 0.75 / (1 + Math.exp(-(az + 0.85) / 0.10)));
    return 0.5 * (top + floor + Math.sqrt((top - floor) ** 2 + 0.0016));
  };
  const iwWaveRow = (az, e0, k, n) => {
    const kt = Math.max(2, Math.round(0.42 * n)), eT = clamp(iwWavePeak(az), e0 + 0.02, 1.30);
    return k <= kt ? e0 + (eT - e0) * (1 - (1 - k / kt) ** 1.6) : eT + (1.5 - eT) * ((k - kt) / (n - kt)) ** 1.6;
  };
  const iwWaveShell = (az, el) => {
    // The lift eases in toward the temple with no change in curvature where it starts,
    // so the raised shell shows no crease along the side.
    const m = sstep(-1.35, -0.60, az) * (1 - sstep(0.86, 0.96, az));
    // The lift rises from the hairline to the peak and falls away above it with no jump,
    // so the side shows a rounded roll instead of a step.
    const h = line(az), peak = iwWavePeak(az), u = clamp((el - h) / Math.max(peak - h, 0.08), 0, 1);
    const t = el < peak ? u * u * (3 - 2 * u) : Math.exp(-(((el - peak) / 0.40) ** 2));
    // Press a tapering horizontal crease into the side of the same
    // closed cap. The upper lip rounds over the recessed lining.
    const toEar = sstep(-1.26,-0.99,az) * (1-sstep(-0.80,-0.48,az));
    const ridge = el - (0.606 - 0.075 * (az + 0.91));
    const tuck = 0.0030 * gauss(ridge - 0.054, 0.071) - 0.0046 * gauss(ridge + 0.030, 0.064);
    return 0.046 * m * t + toEar * tuck * sstep(0,0.064,el-h);
  };
`, 'Wave bare geometry owner');
    code = once(code,'(hat?.rim ? 0 : iwWaveNape(az)) - 0.22 * Math.exp(-(((az - 0.48) / 0.7) ** 2)) - 1.03 * Math.exp(-(((az - 1.27) / 0.5) ** 2))',
      '(iwWave ? 0.12 * gauss(Math.PI - Math.abs(az),0.98) - 0.12*gauss(Math.abs(az)-2.02,0.23) : 0) - (iwWave ? 0.11 : 0.22) * gauss(az-.48,.70) + (iwWave ? 0.18 * gauss(az,.50) : 0) - lerp(1.03*gauss(az-1.27,.50),0.43*gauss(az-1.27,.54),iwWave?sstep(.84,1.12,az):0) + (iwWave ? iwWaveTemple(az) : 0)', 'Wave retains the original eyelid fringe before the graft');
    code = once(code, '- 0.80 * Math.exp(-(((az + 1.20) / 0.17) ** 4)) - 0.56', '- 0.80 * (iwWave ? iwWaveNotch(az) : Math.exp(-(((az + 1.20) / 0.17) ** 4))) - 0.56', 'Wave sideburn bends down along a wide arc');
    code = once(code, 'const scal = (az) => crest ? 0.78 :', 'const scal = (az) => crest || iwWave ? 0.78 :', 'Wave smooth cap finish');
    code = once(code, 'const gd = crest ? 0 :', 'const gd = crest || iwWave ? 0 :', 'Wave smooth cap normals');
    const waveSurface = code.includes('iwSwoopClearance+lip-basin,new V3()') ? 'return headSurf(az,el,off+nape+iwSwoopClearance+lip-basin,new V3());' : 'return headSurf(az,el,off+nape+iwSwoopClearance,new V3());';
    code = once(code, waveSurface, `const p = ${waveSurface.slice('return '.length).replace('off+nape','off+nape+(iwWave ? 0.010*gauss(az-.80,.25)*gauss(el-.23,.38)+0.022*gauss(az-1.45,.35)*gauss(el-.30,.30)+iwWaveShell(az,el) : 0)')}
    if (iwWave && az>0 && az<0.89) {
      // Hold the fringe over the long side of the brow until it curls
      // down in front of the eye. Lift a continuous sheet, not its lip alone.
      const bridge=sstep(0,0.78,az)*(1-sstep(0.57,0.86,az));
      const bend=sstep(0.40,0.64,az)*(1-sstep(0.77,0.89,az))*gauss(el-0.06,0.27);
      p.y+=0.046*bridge*sstep(1.259,1.288,p.y)*(1-sstep(1.28,1.381,p.y));
      p.z+=0.010*bend;
      p.x-=0.010*bend;
      // The inner rim turns outward above the eyelid before curling back.
      // Preserve the lower lock and the graft on both sides of the roll.
      const recess=sstep(.33,.57,az)*(1-sstep(.66,.88,az))*sstep(1.246,1.286,p.y)*(1-sstep(1.295,1.350,p.y));
      const arch=sstep(1.265,1.296,p.y);
      p.x+=(.016+.0082*arch)*recess;
      p.z+=.016*(1-arch)*recess;
      // Return the hidden seat of the hem into the scalp. Without it,
      // the lift peels the inner row off the temple on the far side.
      if(off<-.004) {
        const seat=sstep(.12,.40,az)*(1-sstep(.67,.87,az))*sstep(1.205,1.251,p.y);
        p.z-=.035*seat;
      }
    }
    if (iwPony && D && D.lod!=='far' && p.z<-.009 && p.y>1.29) {
      // Gather the posterior hair surface towards the elastic. The forward
      // silhouette and skull are not part of this local hair-only lift.
      const up=p.y-1.378, back=p.z+.095;
      const radius=Math.hypot(p.x,.61*up+.79*back);
      const draw=.038*sstep(-.07,-.036,.79*up-.61*back)*(1-sstep(.03,.109,radius))
        *sstep(.009,.059,-p.z)*sstep(1.29,1.345,p.y);
      p.y+=.79*draw;
      p.z-=.61*draw;
    }
    return spike ? iwSpikeFrontRoll(p,az,el) : p;`, 'Wave nape thickness');
    code = once(code, 'const azs = knotSides ?', 'const azs = iwWave ? densitySamples(nA,-Math.PI,Math.PI,a=>1+1.5*gauss(a-1.26,0.48)+0.50*gauss(Math.PI-Math.abs(a),0.66)).slice(0,-1) : knotSides ?', 'Wave allocate cap samples to the graft and nape');
    const c0=code.indexOf('function buildCap('),c1=code.indexOf('  const top = headSurf(',c0);
    if(c0<0 || c1<c0) throw new Error('Swoop crown budget scope');
    let capScope=code.slice(c0,c1);
    capScope = once(capScope, '  for (let k = 1; k <= K; k++) {\n    pushRow((az) => {', `  const iwWaveSteps = D.lod === 'far' ? 8 : D.lod === 'game' ? 12 : 18;
  let iwWaveFirst = -1, iwWaveLast = -1;
  if(iwWave) {
    iwWaveFirst=azs.findIndex(az=>az>=iwWaveA);
    iwWaveLast=azs.findIndex(az=>az>=iwWaveB);
  }
  // The previous cap spent rows on sculpted grooves. Reuse that vertex
  // budget on the two faces of the lock instead of raising per-avatar cost.
  // The hero cap gets extra rows on top of that budget so the crown and temple outline
  // read as smooth curves in close-ups instead of a few straight segments.
  const padTris = D.lod==='far'?240:D.lod==='game'?560:640;
  const waveReserve = iwWave ? Math.ceil(((4*iwWaveSteps-10)*(iwWaveLast-iwWaveFirst)+padTris)/(2*nA)) : 0;
  const capLayers = iwWave ? (D.lod==='hero' ? K+14 : Math.min(K,Math.max(D.lod==='game'?13:6,K-waveReserve))) : K;
  for (let k = 1; k <= capLayers; k++) {
    pushRow((az) => {`, 'Wave reuse smooth crown geometry budget');
    capScope = once(capScope,'Math.pow(k / K, 1.15)', 'Math.pow(k / capLayers, iwWave ? 1.55 : 1.15)', 'Wave redistribute crown rows');
    capScope = once(capScope,'const el = lerp(e0, gathered ? 1.15 : 1.5, Math.pow(k / capLayers, iwWave ? 1.55 : 1.15));',
      'const elBase = lerp(e0, gathered ? 1.15 : 1.5, Math.pow(k / capLayers, iwWave ? 1.55 : 1.15));\n      const el = iwWave ? lerp(elBase, iwWaveRow(az, e0, k, capLayers), iwWaveAlign(az)) : elBase;', 'Wave crown rows follow the fringe edge');
    code=code.slice(0,c0)+capScope+code.slice(c1);
    code = once(code, '  const g = gridGeo(rows, { wrapU: true, poles: hat && hat.rim ? {} : { end: top }, skip: under,', `  const skip = iwWave ? (i,j)=>j<4 && i>=iwWaveFirst && i<iwWaveLast : under;
  const g = gridGeo(rows, { wrapU: true, poles: hat && hat.rim ? {} : { end: top }, skip,`, 'Wave remove old narrow scalp tip before lofting');
    code = once(code, '  return { geo: g, col };\n}\n\n// ------------------------------------------------------------------------------------------------\n// Headgear (style.hat).', `  if (iwWave) return iwSwoopLoft(g,col,nc,iwWaveFirst,iwWaveLast,iwWaveSteps);
  return { geo: g, col };
}

// Attached Wave-shaped webbed lock. The root uses the actual edge of the
// scalp grid; its opposite face terminates just under that edge. The ring
// sections create real thickness, not a translucent/double-sided cap strip.
function iwSwoopLoft(g, col, stride, first, last, n) {
  const p0 = g.attributes.position, uv0 = g.attributes.uv;
  const pos = Array.from(p0.array), uv = Array.from(uv0.array), colors = Array.from(col);
  const indices = Array.from(g.index.array), wave = new Array(p0.count).fill(0), acrossCount = last-first;
  colors[(p0.count-1)*3]=1.40;
  const root = Array.from({length:acrossCount+1},(_,i)=>4*stride+first+i);
  const base = root.map(i=>new V3().fromBufferAttribute(p0,i));
  const directions = root.map((i,k)=>base[k].clone().sub(new V3().fromBufferAttribute(p0,i+stride)).normalize());
  const innerRoot = root.map((i,k)=>k===0||k===acrossCount ? i : append(base[k].clone().add(new V3(-.015,.004,-.004)), k/acrossCount, 0, 0, i));
  // Original section profile informed by relative widths and tip spacing in
  // the neutral reference and gear-screen orbit. Entries are center x/y/z,
  // half paddle breadth, half section depth and radial sweep angle.
  const stations = [0,.15,.33,.49,.64,.76,.87,.96,1];
  const xs = [.167,.155,.160,.166,.169,.166,.162,.159,.157];
  const ys = [1.193,1.127,1.055,.983,.913,.863,.822,.798,.789];
  const zs = [.073,.042,.014,.010,.020,.034,.048,.058,.062];
  const ws = [.076,.062,.048,.040,.058,.088,.074,.042,0];
  const ds = [.021,.040,.046,.044,.044,.048,.042,.026,0];
  const ts = [1.28,1.25,1.20,1.15,1.10,1.05,1.00,.96,.96];
  const slope = (a,b) => a*b > 0 ? 2*a*b/(a+b) : 0;
  const at = (p,u) => {
    const i = Math.min(stations.length-2, stations.findIndex(v=>v>u)-1);
    const h = stations[i+1]-stations[i], t=(u-stations[i])/h, d=(p[i+1]-p[i])/h;
    const m0=i===0?d:slope(d,(p[i]-p[i-1])/(stations[i]-stations[i-1]));
    const m1=i===stations.length-2?d:slope(d,(p[i+2]-p[i+1])/(stations[i+2]-stations[i+1]));
    return lerp(p[i],p[i+1],t*t*(3-2*t)) + h*t*(1-t)*(m0*(1-t)-m1*t);
  };
  function append(p,f,u,lining,rootIndex) {
    const i = pos.length/3;
    pos.push(p.x,p.y,p.z);
    uv.push(uv0.getX(rootIndex),uv0.getY(rootIndex));
    colors.push(1.40+.92*f, 1+u, 2);
    wave.push(lining);
    return i;
  }
  let outside=root, inside=innerRoot;
  for (let j=1;j<n;j++) {
    const u=j/n, center=new V3(at(xs,u),at(ys,u),at(zs,u));
    const w=at(ws,u), d=at(ds,u), az=at(ts,u);
    const dx=Math.cos(az), dz=-Math.sin(az), nx=-dz, nz=dx;
    const attach=sstep(0,.29,u), outer=[], inner=[];
    for (let k=0;k<=acrossCount;k++) {
      const f=k/acrossCount, theta=Math.PI*(1-f), cross=Math.cos(theta), bulge=Math.sin(theta);
      const q = new V3(center.x+dx*cross*w, center.y + .012*cross*sstep(.24,.67,u)*(1-sstep(.84,1,u)), center.z+dz*cross*w);
      const r=base[k].clone().addScaledVector(directions[k],u*.33);
      const ob=q.clone().add(new V3(nx*d*bulge,0,nz*d*bulge));
      const ib=q.clone().add(new V3(-nx*d*bulge,0,-nz*d*bulge));
      outer.push(append(r.clone().lerp(ob,attach),f,u,0,root[k]));
      inner.push(k===0||k===acrossCount?outer[k]:append(r.clone().addScaledVector(new V3(-.015,.004,-.004),bulge).lerp(ib,attach),f,u,sstep(0,.2,u)*sstep(0,.4,bulge),root[k]));
    }
    for(let k=0;k<acrossCount;k++) {
      indices.push(outside[k+1],outside[k],outer[k],outside[k+1],outer[k],outer[k+1]);
      indices.push(inside[k],inside[k+1],inner[k],inside[k+1],inner[k+1],inner[k]);
    }
    outside=outer; inside=inner;
  }
  const end=append(new V3(xs.at(-1),ys.at(-1),zs.at(-1)),.5,1,0,root[Math.floor(acrossCount/2)]);
  for(let k=0;k<acrossCount;k++) indices.push(outside[k+1],outside[k],end,inside[k],inside[k+1],end);
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('normal',new THREE.Float32BufferAttribute(new Float32Array(pos.length),3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(indices); g.computeVertexNormals();
  // gridGeo duplicates its circular UV seam, so average those pairs again.
  const normal=g.attributes.normal,d=new V3(),e=new V3();
  for(let i=0;i+stride-1<p0.count;i+=stride) {
    if(p0.getX(i)!==p0.getX(i+stride-1)) throw new Error('Swoop atlas seam disagrees with cap');
    d.fromBufferAttribute(normal,i).add(e.fromBufferAttribute(normal,i+stride-1)).normalize();
    normal.setXYZ(i,d.x,d.y,d.z); normal.setXYZ(i+stride-1,d.x,d.y,d.z);
  }
  return { geo:g,col:new Float32Array(colors),wave };
}

// Short tissue tips under the external mantle, each a closed swept pad
// whose root starts within the volume of that same cap. All share its draw.
function iwBuildWaveNape(B,D) {
  const [seg,radial,capSteps]=D.lod==='far'?[3,6,1]:[D.lod==='game'?4:6,D.lod==='game'?8:10,2];
  const pads=[[-.66,.060,.044],[-.33,.110,.048],[0,.074,.048],[.33,.080,.046],[.66,.048,.042]];
  for(const [n,drop,r] of pads) {
    const az=Math.atan2(Math.sin(Math.PI+n),Math.cos(Math.PI+n));
    const cx=Math.sin(az),cz=Math.cos(az);
    const root=headSurf(az,-.18,-.037,new V3());
    const belly=headSurf(az,-.56,-.004,new V3());
    const end=belly.clone().add(new V3(-cx*.004,-drop,cz*.007));
    const intermediate=belly.clone().lerp(end,.40).add(new V3(cx*.006,0,cz*.007));
    const g=sweep([root,belly,intermediate,end],{
      seg,radial,capSteps, radius:t=>r*(.55+.45*sstep(.12,.42,t))*(1-.70*sstep(.45,1,t)),
      flat:t=>.62, outward:(p,o)=>o.set(cx,0,cz),
    });
    B.add(g.geo,{bone:'head',ex:-.08,color:_c.setRGB(1.40,0.45,2),v3:(p,i)=>[0.012,2+g.t[i],1]});
  }
}

// ------------------------------------------------------------------------------------------------
// Headgear (style.hat).`, 'Wave joined closed paddle with original section loft');
    code = once(code, 'const { geo, col } = style.cap?.bob', 'const { geo, col, wave } = style.cap?.bob', 'Wave metadata ownership');
    code = once(code, '    if (style.cap?.swoop) {\n      const pos = geo.attributes.position, q = new V3(), dir = new V3();', '    if (style.cap?.swoop && !wave) {\n      const pos = geo.attributes.position, q = new V3(), dir = new V3();', 'Wave hatted legacy warp only');
    code = once(code, 'const panelWeights = (q) => {', `const panelWeights = (q,i) => {
      if (wave) {
        const u=Math.max(0,col[3*i+1]-1);
        const w=sstep(0,.48,u), a=sstep(.24,.57,u), b=sstep(.55,.90,u), end=sstep(.84,1,u);
        return [['head',1-w],['hair0_0',w*(1-a)],['hair0_1',w*a*(1-b)],['hair0_2',w*a*b*(1-end)],['hairTip0',w*a*b*end]];
      }`, 'Wave geometry-matched skin interpolation');
    code = once(code,'v3:(q,i)=>iwCrest?[-1,0,1]:[0.012,','v3:(q,i)=>iwCrest?[-1,0,1]:[0.012,wave?wave[i]:','Wave mark inward facing tissue only when present');
    code = once(code,'\n  }\n  // ---- brows: tapered ink strokes','\n    if(wave) iwBuildWaveNape(B,D);\n  }\n  // ---- brows: tapered ink strokes','Wave add closed rear pads in the same actor mesh');
    return code;
  }
  if (rel === 'src/game/character-mats.js') {
    code = once(code, '    uFreckle: { value: 0 },\n', '    uFreckle: { value: 0 },\n    uIwBrowLift: { value: 0 },\n', 'Wave brow lift uniform');
    code = once(code, "for (const k of ['uHurt', 'uHurtSeed', 'uFlash', 'uMouth', 'uTeam', 'uFreckle']) shader.uniforms[k] = u[k];",
      "for (const k of ['uHurt', 'uHurtSeed', 'uFlash', 'uMouth', 'uTeam', 'uFreckle']) shader.uniforms[k] = u[k];\n    shader.uniforms.uIwBrowLift = u.uIwBrowLift || { value: 0 };", 'Wave brow lift skin uniform');
    code = once(code, 'uniform float uFreckle; uniform float uSkinLum;', 'uniform float uFreckle; uniform float uSkinLum; uniform float uIwBrowLift;', 'Wave brow lift skin declaration');
    // The painted skin hairline sits just under the raised Swoop fringe edge,
    // so no teal paint shows between the lifted lining and the forehead. It follows the
    // hairline's rise at the bare temple too, or that stripe of paint shows as a glossy plate.
    code = once(code, 'float hs = el - iwHairline(az) + 0.004;',
      'float hs = el - iwHairline(az) - uIwBrowLift * 0.16 * smoothstep(0.72,0.93,az) * (1.0-smoothstep(1.08,1.24,az)) - uIwBrowLift * 0.415 * smoothstep(0.0,0.75,az) * (1.0-smoothstep(0.56,0.91,az)) - uIwBrowLift * max(0.0, 0.18 * exp(-pow(az / 0.50, 2.0)) - 0.11 * exp(-pow((az - 0.48) / 0.70, 2.0)) - 0.012) - uIwBrowLift * 0.04 * smoothstep(-0.92, -0.40, az) * (1.0 - smoothstep(0.86, 0.96, az)) - uIwBrowLift * 0.07 * exp(-pow((az + 0.70) / 0.22, 2.0)) + 0.004;', 'Wave brow lift painted hairline');
    code = once(code, 'float capShadow = smoothstep(-0.09, 0.0, hs) * (1.0 - iwHairP);', 'float capShadow = smoothstep(-0.09 + 0.05 * uIwBrowLift, 0.0, hs) * (1.0 - iwHairP);', 'Wave brow lift narrow contact shadow');
    // Across the brow the hairline under the lifted fringe is the lining's own shaded edge,
    // not a thin teal line between the grey and the skin.
    code = once(code, 'diffuseColor.rgb = mix(diffuseColor.rgb, uTeam * 0.55, iwHairP);',
      'diffuseColor.rgb = mix(diffuseColor.rgb, mix(uTeam * 0.55, vec3(0.36, 0.33, 0.30), uIwBrowLift * smoothstep(-0.95, -0.80, az) * (1.0 - smoothstep(0.80, 0.95, az))), iwHairP);', 'Wave brow lift lining-toned painted hairline');
    code = once(code, 'float groove = pow(1.0 - abs(bundles), 4.0) * crown;', 'float groove = pow(1.0 - abs(bundles), 4.0) * crown;\n            bool swoopCap = vGearCol.r > 1.01 && vGearCol.r < 2.40;\n            if (swoopCap) groove *= 0.08;', 'Wave crown is one smooth mantle');
    code = once(code, '            float iwRim = iwHairFrontRim(vBindPos, vGearCol.g);', `            float iwRim = iwHairFrontRim(vBindPos, vGearCol.g);
            if(swoopCap) {
              vec3 p = vBindPos - vec3(0.0,1.214,0.012);
              float az0=atan(p.x,p.z);
              // Only the true forehead line rolls over. Do not paint the welded
              // edge behind the temple as a pale seam on the continuous panel.
              iwRim*=smoothstep(-0.88,-0.58,az0)*(1.0-smoothstep(.60,.80,az0));
            }`, 'Wave join optically uninterrupted');
    const waveNext = [
      '            if (vHair.y > -0.37 && vHair.y < -0.33)',
      '            if (vGearCol.r > 2.54 && vGearCol.r < 2.66)',
      '            // Connected-panel undersides use their own continuous UVs. The',
    ].find(anchor=>code.includes(anchor));
    return iwCrestRange(code, '            // Joined bare Swoop sends', waveNext, `            // The side lock has continuous loft coordinates and real inside normals.
            vec2 swoopUV = vec2(max(0.0,vGearCol.g-1.0),clamp((vGearCol.r-1.40)/0.92,0.0,1.0));
            vec2 swoopFoot=fwidth(swoopUV);
            if (swoopCap) {
              // liningTan is the lining albedo: a warm pale tan that reads as the reference's pale underside under the lining's dim matte light.
              vec3 liningTan=mix(vec3(0.85,0.71,0.54),tc,0.04);
              vec3 head=vBindPos-vec3(0.0,1.214,0.012);
              float ang=atan(head.x,head.z), elev=atan(head.y,length(head.xz));
              // The silver underside follows the hairline arch: a thin line at the far
              // temple that widens across the brow toward the side that sweeps down.
              float sweep=1.0/(1.0+exp(-(ang-0.62)/0.27)), temple=1.0/(1.0+exp((ang+0.70)/0.32));
              float topEl=0.80-0.18*ang*ang-0.42*sweep-0.30*temple;
              float roll=(1.0-smoothstep(topEl-0.004,topEl+0.014,elev))*smoothstep(-0.80,-0.72,ang)*(1.0-smoothstep(0.86,0.93,ang))*(1.0-smoothstep(1.02,1.10,vGearCol.g));
              roll*=1.0-smoothstep(-0.02,0.0,vGearCol.g-mix(0.0,0.90,smoothstep(-0.90,-0.15,ang)));
              // The lining edge is where the teal outside turns over into the inside, so
              // it is a hard fold, not a gradient: a signed distance into the lining (m).
              float iwWpp=max(max(length(dFdx(vBindPos)),length(dFdy(vBindPos))),1e-5);
              // The teal rolls over the crest and a little way underneath before the fold.
              float hr=length(head);
              float kT=(-0.36*ang-0.42*sweep*(1.0-sweep)/0.27+0.30*temple*(1.0-temple)/0.32)/max(cos(elev),0.2);
              float dT=(topEl-0.22-0.06*(1.0-smoothstep(-0.30,0.20,ang))+0.10*smoothstep(0.20,0.60,ang)-elev)*hr/sqrt(1.0+kT*kT);
              // The lining reaches up to the shell's peak, which stays a little above the
              // hairline, so its edge sits on the fold and not partway up the rise.
              // Toward the temple it narrows to a point well above the brow, as the reference does.
              float dG=(0.10*smoothstep(-0.98,-0.42,ang)-vGearCol.g)*0.25*hr;
              dT=mix(0.5*(dT+dG+sqrt((dT-dG)*(dT-dG)+0.04*hr*hr)),dG,1.0-smoothstep(-0.95,-0.62,ang));
              float dL=(ang+0.92)*length(head.xz);
              float dA=(mix(0.0,0.90,smoothstep(-0.90,-0.15,ang))+0.16*smoothstep(0.55,0.75,ang)-vGearCol.g-0.01)*hr;
              // Toward the lock's root the lining keeps a steady strip above the hairline,
              // so it runs on into the lock's own lining instead of pinching out.
              float dS=(mix(0.075,0.110,smoothstep(0.88,1.04,ang))-vGearCol.g)*hr-0.05*(1.0-smoothstep(0.70,0.88,ang));
              float dTa=dT-0.03*smoothstep(0.84,1.00,ang), dTh=clamp(0.5+0.5*(dTa-dS)/0.030,0.0,1.0);
              float dTS0=mix(dS,dTa,dTh)+0.030*dTh*(1.0-dTh);
              // In front of the ear the lining ends in a rounded corner, not a straight cut.
              // Below the cheekbone the fringe lining runs on into the side lock's, so
              // there it ends on the same line as the lock's lining instead of its own.
              float lockW=(1.0-smoothstep(-0.25,0.30,elev))*smoothstep(0.60,0.80,ang);
              float capCut=0.166+0.016*(1.0-smoothstep(1.02,1.193,vBindPos.y))-0.024*(1.0-smoothstep(0.84,0.98,vBindPos.y))-0.018-0.008*smoothstep(0.98,1.08,vBindPos.y)+0.020*smoothstep(1.02,1.19,vBindPos.y)-0.010*smoothstep(1.04,1.11,vBindPos.y);
              // Beside the eye the lining is only a sliver along the face; its face-side edge
              // runs on diagonally into the cheek's outline instead of ending in a step.
              float capFace=vBindPos.x-0.120-0.027*(1.0-smoothstep(1.04,1.09,vBindPos.y)), capOut=capCut-vBindPos.x;
              // Low on the cheek the face-side edge follows the lock's own (front of the tube),
              // so the grey runs on into the lock's grey without a step.
              float capZc=mix(0.058,0.010,smoothstep(0.78,0.98,vBindPos.y))+smoothstep(1.02,1.193,vBindPos.y)*0.063;
              capFace=mix(capFace,vBindPos.z-capZc-0.016,1.0-smoothstep(1.06,1.16,vBindPos.y));
              float capHf=clamp(0.5+0.5*(capFace-capOut)/0.006,0.0,1.0), capSide=mix(capFace,capOut,capHf)-0.006*capHf*(1.0-capHf);
              dA=mix(dA,0.2,lockW);
              float dE=mix((mix(0.80,1.00,smoothstep(0.25,0.50,elev))-0.24*smoothstep(0.45,0.75,elev)-ang)*length(head.xz),capSide,lockW), dEh=clamp(0.5+0.5*(dE-dTS0)/0.045,0.0,1.0);
              // The fringe's grey turns into the lock's grey around a wide rounded corner.
              float dTS=mix(dE,dTS0,dEh)-0.045*dEh*(1.0-dEh);
              // Rounded union of the limits, so the lining's shading has no creases where one gives way to another.
              float dAh=clamp(0.5+0.5*(dA-dTS)/0.020,0.0,1.0), dTA=mix(dA,dTS,dAh)-0.020*dAh*(1.0-dAh);
              float dLh=clamp(0.5+0.5*(dL-dTA)/0.010,0.0,1.0);
              float dIn=mix(dL,dTA,dLh)-0.010*dLh*(1.0-dLh);
              // World direction in which dIn grows, for analytic edge normals.
              vec3 gEl=vec3(-sin(elev)*sin(ang),cos(elev),-sin(elev)*cos(ang));
              vec3 gAz=vec3(cos(ang),0.0,-sin(ang));
              // At the cap's face/outer crossing the lock direction passes through zero;
              // fall back to -gAz there so normalize never sees a zero vector.
              vec3 lockDir=mix(-gAz,vec3(mix(1.0,-1.0,capHf),0.0,0.0),lockW);
              lockDir=dot(lockDir,lockDir)>1e-8?lockDir:-gAz;
              vec3 dTSdir=normalize(mix(normalize(lockDir),mix(-gEl,normalize(kT*gAz-gEl),dTh),dEh));
              iwSwoopEdgeDir=normalize(mix(gAz,mix(-gEl,dTSdir,dAh),dLh));
              float capOn=(1.0-smoothstep(1.22,1.26,ang))*(1.0-smoothstep(1.02,1.10,vGearCol.g))*smoothstep(-1.05,-0.97,ang);
              roll=smoothstep(-0.6*iwWpp,0.6*iwWpp,dIn)*capOn;
              // The long side turns in a rounded quarter arc, not a
              // diagonal capped by a square corner. Distances in bind space.
              float browTurn=smoothstep(-0.32,0.13,ang)*(1.0-smoothstep(1.01,1.24,ang))*smoothstep(1.165,1.242,vBindPos.y);
              float ridgeX=(vBindPos.x-0.025)/0.096;
              float outerBrow=smoothstep(0.072,0.115,vBindPos.x);
              float arcY=1.370-0.050*ridgeX*ridgeX-0.012*outerBrow;
              float dy=(arcY-vBindPos.y)/sqrt(1.0+1.085*ridgeX*ridgeX);
              float dx=0.121-vBindPos.x-0.007*(1.0-smoothstep(1.22,1.31,vBindPos.y));
              float turn=clamp(0.5+0.5*(dy-dx)/0.033,0.0,1.0);
              float swept=min(mix(dy,dx,turn)-0.033*turn*(1.0-turn),vBindPos.z-0.114);
              dIn=mix(dIn,swept,browTurn);
              iwSwoopEdgeDir=normalize(mix(iwSwoopEdgeDir,normalize(mix(vec3(-1.042*ridgeX,-1.0,0.0),vec3(-1.0,0.0,0.0),turn)),browTurn));
              roll=smoothstep(-0.6*iwWpp,0.6*iwWpp,dIn)*capOn;
              // Screen-left is the short temple. Define its two edge distances
              // on the head, not in screen space: a tapered return runs back
              // above the eye before the upper and lower surfaces rejoin.
              // Fade out behind the ear: atan wraps at the nape, where
              // neither side of the cap should inherit the temple normal.
              float leftK=smoothstep(-2.10,-1.80,ang)*(1.0-smoothstep(-0.66,-0.39,ang));
              float reach=smoothstep(-1.19,-0.64,ang);
              float seamY=1.328-0.013*(ang+0.89);
              float halfLip=0.005*reach;
              float wedge=min(halfLip-abs(vBindPos.y-seamY),(ang+1.18)*hr);
              float returnY=seamY+halfLip+0.023*smoothstep(-0.83,-0.34,ang);
              float edgeY=returnY-vBindPos.y;
              float underCut=(ang+0.73)*hr-0.98*(seamY-vBindPos.y);
              float junction=clamp(0.5+0.5*(wedge-min(edgeY,underCut))/0.007,0.0,1.0);
              float intoFold=mix(min(edgeY,underCut),wedge,junction)+0.007*junction*(1.0-junction);
              float shortMask=smoothstep(-0.75*iwWpp,0.75*iwWpp,intoFold);
              // The return narrows into the crease, where the teal
              // shoulder occludes ambient light on the inner tissue.
              float pocket=1.0-smoothstep(-1.04,-0.74,ang);
              shortMask*=smoothstep(-1.19,-1.06,ang);
              roll=mix(roll,shortMask,leftK);
              float lipKeep=leftK*smoothstep(-1.20,-0.93,ang)*(1.0-smoothstep(0.001,0.007,abs(intoFold)));
              iwSwoopEdge=mix(dIn,intoFold,leftK);
              iwSwoopEdgeDir=normalize(mix(iwSwoopEdgeDir,-gEl,leftK));
              iwSwoopEdgeOn=mix(capOn*smoothstep(-0.97,-0.90,ang),reach,leftK);
              vec3 foldLining=mix(vec3(2.15,1.60,1.13),vec3(0.67,0.56,0.48),pocket);
              diffuseColor.rgb=mix(diffuseColor.rgb,foldLining,0.96*roll);
              // Deeper under the shell the lining falls into shade, measured from the smooth top line
              // so the shade runs as one gradient instead of following the coarse mesh.
              diffuseColor.rgb*=mix(1.0,mix(1.0,0.86,max(smoothstep(0.007,0.028,min(dTa,dL)),(1.0-smoothstep(-0.60,-0.45,ang))*(1.0-smoothstep(1.32,1.345,vBindPos.y)))),roll);
              // The lining is shaded as one smooth sheet, not by the shell's uneven facets.
              iwSwoopSmoothN=roll*normalize(normalize(vec3(head.x,0.0,head.z))+vec3(0.0,0.05,0.0));
              // The grey is the inside of the shell where the fringe lifts off the brow:
              // matte, and shaded deepest just under the teal lip.
              float under=roll*smoothstep(topEl-0.24,topEl-0.02,elev);
              diffuseColor.rgb*=mix(1.0,0.90,roll*smoothstep(topEl-0.04,topEl-0.012,elev))*mix(1.0,0.88,roll*smoothstep(0.20,0.70,ang));
              // The lining is the shell's smooth inside: none of the outside's per-bundle
              // creases or vertex shade, which showed through as vertical stripes.
              iwAO=mix(iwAO,1.0,roll); iwH*=1.0-roll;
              iwAO*=mix(1.0,0.92,under);
              iwBobPlatedReturn=max(iwBobPlatedReturn,roll);
              iwSwoopUnder=roll;
              // The short-side lock in front of the ear ends in a violet tip.
              float sideLock=smoothstep(-2.75,-2.50,ang)*(1.0-smoothstep(-1.02,-0.86,ang))*(1.0-smoothstep(1.02,1.10,vGearCol.g));
              diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(0.38,0.30,0.58),vec3(0.62,0.56,0.78),(1.0-smoothstep(-0.140,-0.090,head.y))),0.90*sideLock*(1.0-smoothstep(-0.080,-0.020,head.y)));
              vec3 rind=mix(vec3(0.150,0.112,0.228),tc*0.25,0.12);
              vec3 outside=mix(diffuseColor.rgb,rind,smoothstep(.40,.62,swoopUV.x));
              float inner=smoothstep(0.04,0.86,vHair.y)*smoothstep(.06,.17,swoopUV.x);
              if (swoopUV.x > .50 && inner < .36) {
                // Small, uneven flecks on the outside cross-section, not an embossed cup
                // or a white reflection. Dorsal UVs follow the closed loft through a turn.
                vec2 wa=(swoopUV-vec2(.564,.706))*vec2(31.4,13.8); wa.x+=.18*wa.y;
                vec2 wb=(swoopUV-vec2(.631,.432))*vec2(24.4,10.1); wb.y+=.19*wb.x;
                vec2 wc=(swoopUV-vec2(.667,.622))*vec2(20.9,7.65); wc.x-=.08*wc.y;
                vec2 wd=(swoopUV-vec2(.695,.888))*vec2(30.1,12.9);
                vec2 we=(swoopUV-vec2(.759,.484))*vec2(21.4,10.5); we.y-=.17*we.x;
                vec2 wf=(swoopUV-vec2(.766,.757))*vec2(20.5,8.95); wf.x-=.19*wf.y;
                vec2 wg=(swoopUV-vec2(.846,.563))*vec2(25.5,10.2); wg.y+=.16*wg.x;
                vec2 wh=(swoopUV-vec2(.818,.905))*vec2(29.6,12.2); wh.x+=.17*wh.y;
                vec2 wi=(swoopUV-vec2(.891,.760))*vec2(23.1,9.75);
                vec2 wj=(swoopUV-vec2(.919,.442))*vec2(28.3,12.1); wj.y-=.11*wj.x;
                // Unequal shears avoid a stamped grid; the dye follows the
                // longitudinal and circumferential coordinates of this lobe.
                wa.y+=.16*wa.x; wb.x+=.19*clamp(wb.y*wb.y,0.0,1.0);
                wc.x+=.32*clamp(wc.y*wc.y,0.0,1.0); wc.y-=.22*wc.x;
                wd.y+=.24*wd.x; wf.y+=.24*clamp(wf.x*wf.x,0.0,1.0);
                wh.y-=.38*wh.x; wi.x+=.26*wi.y;
                float waveD=min(min(min(dot(wa,wa),dot(wb,wb)),min(dot(wc,wc),dot(wd,wd))),
                  min(min(dot(we,we),dot(wf,wf)),min(min(dot(wg,wg),dot(wh,wh)),min(dot(wi,wi),dot(wj,wj)))));
                float waveFoot=max(swoopFoot.x*24.4,swoopFoot.y*10.6);
                float waveAA=clamp(.45*waveFoot,.018,.53);
                float waveFleck=(1.0-smoothstep(.16-waveAA,1.14+waveAA,waveD))*(1.0-smoothstep(.58,1.68,waveFoot));
                vec3 waveAsh=mix(vec3(.355,.390,.490),tc*.35,.20);
                vec3 waveLilac=mix(vec3(.475,.460,.620),tc*.38,.14);
                vec3 fleck=mix(waveAsh,waveLilac,smoothstep(.71,.88,swoopUV.x)*.71+.14);
                // One broad, softly edged lavender mark is distinct from its quieter neighbors.
                float primaryFleck=1.0-smoothstep(.22-waveAA,1.07+waveAA,dot(wc,wc));
                vec3 primaryDye=mix(vec3(.425,.429,.515),tc*.30,.14);
                fleck=mix(fleck,primaryDye,.67*primaryFleck);
                float waveOuter=1.0-smoothstep(.04,.36,inner);
                // The broader patches carry more pigment but keep their soft fringes.
                float dyeGain=mix(.21,.41,primaryFleck);
                outside=mix(outside,fleck,dyeGain*waveFleck*waveOuter*smoothstep(.50,.64,swoopUV.x));
              }
              float tailZc=mix(0.058,0.010,smoothstep(0.78,0.98,vBindPos.y))+smoothstep(1.02,1.193,vBindPos.y)*0.063;
              diffuseColor.rgb=mix(outside,mix(liningTan,rind,0.39*smoothstep(.72,.96,swoopUV.x)),0.92*inner);
              // Only the front half of the lining shows silver; the back stays teal.
              float tailCx=0.166+0.016*(1.0-smoothstep(1.02,1.193,vBindPos.y))-0.024*(1.0-smoothstep(0.84,0.98,vBindPos.y));
              float tailCut=tailCx-0.018-0.008*smoothstep(0.98,1.08,vBindPos.y)+0.020*smoothstep(1.02,1.19,vBindPos.y)-0.010*smoothstep(1.04,1.11,vBindPos.y)-0.060*smoothstep(0.45,0.82,swoopUV.x);
              // The lining is only the front of the lock's face side: where the tube turns
              // back past its face-side edge the teal closes over it again, so from a
              // three-quarter view the grey is bounded by a teal lip on both sides.
              float tailEx=tailCut-vBindPos.x, tailEz=vBindPos.z-tailZc-0.016;
              float tailHz=clamp(0.5+0.5*(tailEz-tailEx)/0.012,0.0,1.0);
              float tailE=mix(tailEz,tailEx,tailHz)-0.012*tailHz*(1.0-tailHz);
              float tailSilver=smoothstep(-0.6*iwWpp,0.6*iwWpp,tailE);
              // The lining narrows to a point and sinks into the violet tip; the teal
              // rim only bounds its outer side.
              float tipIn=1.0-smoothstep(.74,.84,swoopUV.x);
              diffuseColor.rgb=mix(diffuseColor.rgb,outside,(1.0-tailSilver*tipIn)*step(0.0,vBindPos.x)*smoothstep(.04,.14,swoopUV.x));
              // The face-side half of the lock keeps the tan lining down to the spotted bulb,
              // continuing the band from the brow; only the outer rim is teal.
              float tailTopW=max(swoopFoot.x,1e-4);
              float tailFront=tailSilver*smoothstep(.004-tailTopW,.004+tailTopW,swoopUV.x)*tipIn*step(0.0,vBindPos.x);
              diffuseColor.rgb=mix(diffuseColor.rgb,mix(liningTan,outside,0.55*smoothstep(.50,.80,swoopUV.x)),0.86*tailFront);
              // The side lock's lining is folded the same way along its outer rim.
              float tailEdgeOn=step(0.0,vBindPos.x)*smoothstep(.00,.06,swoopUV.x)*(1.0-smoothstep(.74,.84,swoopUV.x));
              if (tailEdgeOn>iwSwoopEdgeOn) { iwSwoopEdge=tailE; iwSwoopEdgeOn=tailEdgeOn; iwSwoopEdgeDir=normalize(mix(vec3(0.0,0.0,1.0),vec3(-1.0,0.0,0.0),tailHz)); }
              // Derivative taken before the per-fragment edge branch.
              float iwSwoopEPx=clamp(fwidth(iwSwoopEdge),iwWpp,4.0*iwWpp);
              if (iwSwoopEdgeOn>0.0) {
                float e=iwSwoopEdge;
                // Rounded teal bead just outside the fold, then the lining drops away under it.
                // Height profile across the fold: a rounded bead outside, a drop inside.
                // Its slope bends the normal analytically (no screen-space bump steps).
                float lockK=(1.0-smoothstep(-0.75,-0.35,iwSwoopEdgeDir.x));
                // The pixel width comes from the view angle, not from fwidth of the fold distance:
                // that jumps from one triangle to the next and broke the lip's gloss into specks.
                float iwFacing=abs(dot(normalize((viewMatrix*vec4(normalize(head),0.0)).xyz),normalize(vViewPosition)));
                float ePx=clamp(iwWpp/max(iwFacing,0.25),iwWpp,4.0*iwWpp);
                float bw=mix(0.0040,0.0058,lockK), sw=max(mix(0.0060,0.0085,lockK),3.0*iwWpp/max(iwFacing,0.06)), ts=clamp(e/sw,0.0,1.0);
                // The slope is the height profile's change across the whole pixel, not its value at
                // the pixel's centre: where the bead is about a pixel wide, a point sample lands on its
                // crest in one pixel and its flank in the next, and the lip breaks into dots.
                float slW=max(max(ePx,1.5*iwSwoopEPx),0.0008), eA=e-0.5*slW, eB=e+0.5*slW;
                vec2 beadE=(vec2(eA,eB)+bw)/bw, foldT=clamp(vec2(eA,eB)/sw,0.0,1.0);
                vec2 slH=0.0028*max(1.0-beadE*beadE,0.0)*vec2(lessThan(vec2(eA,eB),vec2(0.0)))-0.0026*foldT*foldT*(3.0-2.0*foldT);
                float slope=(slH.y-slH.x)/slW;
                iwSwoopTilt-=(1.0-0.75*browTurn)*iwSwoopEdgeOn*clamp(slope,-1.6,1.6)*iwSwoopEdgeDir;
                // Widths never drop under a few pixels, so where the fold is seen steeply
                // the lip and crease still show instead of collapsing to a hairline.
                float inside=smoothstep(-0.6*ePx,0.6*ePx,e);
                // Deep crease in the lining tucked under the bead; a lit crest on the bead.
                // The lining sits in the fold's shade: a dark contact line, a lit sheen just under the lip,
                // then deeper shadow the further it runs in under the shell.
                float lineShade=mix(0.42,1.0,smoothstep(0.0,max(0.0030,2.5*ePx),e))*mix(1.0,mix(0.80,1.0,smoothstep(0.004,0.030,e)),lockK);
                diffuseColor.rgb*=mix(1.0,lineShade,inside*iwSwoopEdgeOn);
                // The bead is shaded as a rolled tube: lit on its outer shoulder with a narrow
                // gloss line, turning dark as it curls under toward the fold.
                float lipW=max(2.0*bw*mix(1.0,1.25,mix(smoothstep(0.40,0.60,abs(ang)),1.0,lockK)),5.0*ePx*(1.0-lockK));
                float lipU=clamp(-e/lipW,0.0,1.0);
                float lipOn=(1.0-inside)*(1.0-smoothstep(0.85,1.0,lipU))*iwSwoopEdgeOn;
                diffuseColor.rgb*=mix(1.0,mix(0.58,1.12,smoothstep(0.05,0.55,lipU)),lipOn);
                // The gloss line is never thinner than about a pixel, so it stays one unbroken streak.
                float glossW=max(0.11,1.1*ePx/lipW*(1.0-lockK));
                float glossX=(lipU-0.60)/glossW;
                float lipGloss=(1.0-0.91*browTurn)*exp(-glossX*glossX)*sqrt(0.11/glossW)*(1.0-0.88*leftK);
                diffuseColor.rgb+=vec3(0.30,0.36,0.34)*lipGloss*lipOn;
                // Near the fold the shell is one smooth rolled tube: no surface ripple there.
                float foldNear=iwSwoopEdgeOn*(1.0-smoothstep(0.012,0.040,abs(e)));
                iwH*=1.0-foldNear;
                iwSwoopSmoothN=mix(0.55*(1.0-lockK)*foldNear*normalize(vec3(head.x,head.y-0.02,head.z)),normalize(0.5*normalize(vec3(head.x,0.0,head.z))-vec3(0.0,1.0,0.0)),inside*foldNear);
                // The lining faces back under the fold: inward for the lock, down for the fringe.
                iwSwoopTilt+=inside*iwSwoopEdgeOn*(vBindPos.x>0.0&&vGearCol.g>1.0?vec3(-0.40,0.0,-0.10):vec3(0.0,-0.10,0.0));
              }
              // Over the lock's root the teal shell is one smooth rounded surface: its facets
              // showed through as a crumpled vertical fold with broken highlights from the side.
              float rootK=step(0.0,vBindPos.x)*smoothstep(0.42,0.66,ang)*(1.0-smoothstep(1.18,1.34,ang))*smoothstep(-0.40,-0.20,elev)*(1.0-iwSwoopUnder)*(1.0-smoothstep(1.02,1.10,vGearCol.g));
              iwSwoopSmoothN=mix(iwSwoopSmoothN,0.97*normalize(head),rootK*(1.0-min(length(iwSwoopSmoothN),1.0)));
              iwH*=1.0-rootK; iwSwoopTilt*=1.0-rootK;
              // At the temple the shell's front face and its rim are one rounded band, not two
              // ribbons with a crease between them: shade both with one smooth normal.
              float templeK=step(vBindPos.x,0.0)*(1.0-smoothstep(-0.80,-0.62,ang))*smoothstep(-2.10,-1.80,ang)*smoothstep(0.05,0.20,elev)*(1.0-iwSwoopUnder)*(1.0-lipKeep);
              iwSwoopSmoothN=mix(iwSwoopSmoothN,0.97*normalize(head),templeK);
              iwH*=1.0-templeK; iwSwoopTilt*=1.0-templeK;
              // The lower tail settles into a smoky grey-violet toward the tip.
              if (vBindPos.x > 0.0) diffuseColor.rgb*=mix(vec3(1.0),vec3(0.74,0.70,0.70),smoothstep(.34,.80,swoopUV.x));
              // Two suckers wrap round toward the face side of the bulb.
              if (swoopUV.x > .55) {
                vec2 fa=(swoopUV-vec2(.705,.345))*vec2(24.0,10.0);
                vec2 fc=(swoopUV-vec2(.845,.335))*vec2(23.0,9.5);
                float faceD=min(dot(fa,fa),dot(fc,fc));
                float faceAA=clamp(.45*max(swoopFoot.x*24.0,swoopFoot.y*10.0),.018,.53);
                float faceSpot=1.0-smoothstep(.54-faceAA,1.20+faceAA,faceD);
                diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.410,.380,.550),tc*.34,.15),.21*faceSpot);
              }
              float back=smoothstep(0.055,0.121,-vBindPos.z)*(1.0-smoothstep(1.055,1.181,vBindPos.y));
              diffuseColor.rgb=mix(diffuseColor.rgb,rind,back*0.18);
              if(vHair.y>=2.0) diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(0.300,0.240,0.500),tc*0.30,0.06),.88*smoothstep(2.52,2.95,vHair.y));
              iwSwoopCoat=(.62+.38*smoothstep(.55,.76,swoopUV.x))*smoothstep(.04,.16,swoopUV.x)*(1.0-.55*inner);
              iwSwoopUnder=max(iwSwoopUnder,tailFront);
              // The lock's lining is matte and shaded as one rounded sheet, not by its facets.
              iwSwoopCoat*=1.0-0.9*tailFront;
              iwAO=mix(iwAO,1.0,tailFront); iwH*=1.0-tailFront;
              if (tailFront>0.0) iwSwoopSmoothN=tailFront*normalize(vec3(vBindPos.x-tailCx-0.010,0.0,vBindPos.z-tailZc));
              if(vHair.y>=2.0) iwSwoopCoat=.80;
              // The tuck shares the outer ink and its light response. Keep
              // the underside matte, with just a narrow turned shoulder.
              if (leftK>0.0) {
                float onSkin=leftK*(1.0-roll);
                iwSwoopSmoothN=mix(iwSwoopSmoothN,0.92*normalize(head),onSkin*(1.0-0.18*lipKeep));
                iwSwoopTilt*=1.0-0.90*onSkin;
                iwSwoopUnder*=1.0-0.28*lipKeep;
                iwSwoopCoat=max(iwSwoopCoat,0.34*lipKeep*(1.0-pocket));
                iwH*=1.0-leftK;
              }
            }
`, 'Wave authentic opaque lining and broad distal tissue');
  }
  return code;
}

const PRE_SHAPE_CAP = 'function buildCap(pole = null, hat = null, D = null) {\n';

export function adaptS3HairLook(rel, code) {
  if (rel === 'src/game/character-hair.js') {
    const bevel = once(code,
      '  const ring = (t, scale, shift) => {',
      '  const ring = (t, scale, shift, cant = 0) => {',
      'twin: revised terminal plane');
    const tapered = once(bevel,
      '      pos.push(P.x + O.x * x + B.x * y + T.x * shift, P.y + O.y * x + B.y * y + T.y * shift, P.z + O.z * x + B.z * y + T.z * shift);',
      '      const endOffset = cant ? shift + cant * (0.48 * x + 0.66 * y) : shift;\n' +
      '      pos.push(P.x + O.x * x + B.x * y + T.x * endOffset, P.y + O.y * x + B.y * y + T.y * endOffset, P.z + O.z * x + B.z * y + T.z * endOffset);',
      'twin: offset a cut plane, not the strand centerline');
    return once(tapered,
    '  for (let j = 1; j < tipSteps; j++) { const a = (j / tipSteps) * Math.PI * 0.5; ring(ts[ts.length - 1], Math.cos(a), tipLen * Math.sin(a)); rings++; }\n  pole(ts[ts.length - 1], tipLen);',
    '  if (opts.bluntTip) {\n' +
    '    ring(ts[ts.length - 1], 0.95, r1 * 0.13, (opts.tipCant ?? 0) * 0.60); rings++;\n' +
    '    ring(ts[ts.length - 1], 0.78, r1 * 0.21, opts.tipCant ?? 0); rings++;\n' +
    '    pole(ts[ts.length - 1], r1 * 0.21);\n' +
    '  } else {\n' +
    '    for (let j = 1; j < tipSteps; j++) { const a = (j / tipSteps) * Math.PI * 0.5; ring(ts[ts.length - 1], Math.cos(a), tipLen * Math.sin(a)); rings++; }\n' +
    '    pole(ts[ts.length - 1], tipLen);\n' +
    '  }',
    'twin: compact bevel, oblique terminal face');
  }
  const edits = EDITS[rel];
  if (!edits) return code;
  if (rel === 'src/game/character-geo.js' && code.includes(PRE_SHAPE_CAP) && !code.includes('function buildBobCap(')) return code;
  for (const [label, before, after, count = 1] of edits) code = count === 1 ? once(code, before, after, label) : times(code, before, after, count, label);
  return iwAdaptSwoop(rel, iwAdaptPonyKnot(rel, iwAdaptCrest(rel, code)));
}
