// Build-only GPU waste removals (2026-12-18). Every transform keeps the
// rendered result, paint data and gameplay unchanged; they only stop the GPU
// from computing values that the final colour provably discards.
// Never edit inkwave-public/ directly.

// Legacy level surfaces (Tidewater, Kelpline, Halyard, Cargo and the practice
// range): where a paintable face is fully covered by floor ink (gInk == 1, no
// wall film, no stair or container relief kept under the ink) the shaded
// colour is `mix(base, gInkCol, 1.0)`, roughness and metalness use gInk == 1
// and the normal uses tStr == 0, so the texlib albedo/normal/ORM fetches feed
// nothing visible. The wet-ink evaluation is moved ahead of the surface so
// that the fetch can be skipped there. Its two writes to `base` (edge halo and
// the final ink mix) are recorded and applied after the surface, in the same
// order and with the same operands. Texture gradients are taken before the
// paint-dependent branch (textureGrad), so partially covered quads keep exact
// derivatives. Grates (alpha coverage from the albedo) and the native ink
// overlay (own specialisation) are left untouched.
// All stages: the per-draw ripple table drops ripples that cannot reach any
// fragment of the draw (see ink-ripple-presentation.mjs).
// Paired A/B replay (same page, same simulation state) can switch one removal
// off with ?iwGpuWasteDisable=<name>[,<name>]; the program cache key follows.
const GPU_WASTE_SWITCH_FN = String.raw`function iwGpuWasteDisabled(name) {
  const search = globalThis.location?.search;
  return typeof search === 'string' && new URLSearchParams(search).get('iwGpuWasteDisable')?.split(',').includes(name) === true;
}
`;

// On legacy surfaces the wet ink sets material.clearcoat to its coverage.
// Three still evaluates both clearcoat BRDFs and the final Fresnel on bare
// ground even though their contribution is multiplied by zero. Keep the base
// BRDF and all coverage gradients unconditional. Three's DFG_LUT has exactly
// one level with linear min/mag filtering. Use explicit level 0 to avoid
// implicit derivatives in the varying coverage branch at the edge of ink.
// Frozen replay proved RGB equality but no speedup on SwiftShader. Keep
// normal play on the existing program until an actual device confirms it.
const LEVEL_DRY_COAT_FN = String.raw`function iwTestDryCoat() {
  const search = globalThis.location?.search;
  return search?.includes('iwTestDryCoat=1') && new URLSearchParams(search).get('iwTestDryCoat') === '1';
}
function iwSkipDryCoat(fs) {
  const include = '#include <lights_physical_pars_fragment>';
  const pars = THREE.ShaderChunk.lights_physical_pars_fragment;
  const direct = 'clearcoatSpecularDirect += ccIrradiance * BRDF_GGX_Clearcoat(';
  const indirect = 'clearcoatSpecularIndirect += clearcoatRadiance * EnvironmentBRDF(';
  const lut = 'texture2D( dfgLUT, vec2( roughness, dotNV ) )';
  const compose = 'outgoingLight = outgoingLight * ( 1.0 - material.clearcoat * Fcc ) + ( clearcoatSpecularDirect + clearcoatSpecularIndirect ) * material.clearcoat;';
  if (!fs.includes('material.clearcoat = gInk;') || !fs.includes(include) || !fs.includes(compose)
      || !pars?.includes(direct) || !pars.includes(indirect) || !pars.includes(lut)) return fs;
  const guard = 'if ( material.clearcoat > 0.0 ) ';
  const guarded = pars.replace(direct, guard + direct).replace(indirect, guard + indirect)
    .replace(lut, 'textureLod( dfgLUT, vec2( roughness, dotNV ), 0.0 )');
  return fs.replace(include, guarded).replace(compose, guard + compose);
}
`;

const LEVEL_INK_SKIP_FN = String.raw`function iwSkipCoveredLevelTexlib(fs) {
  const inkStart = '  // ---- wet ink (src/world/inkShading.js) ----\n';
  const inkEnd = '\n  diffuseColor.rgb = base;\n}';
  const surfaceStart = '  float big, fine;\n';
  const fetch = '    TexlibSample ts = texlibSample(tAlbedo, tNormal, tOrm, tuv, tl.x, int(tl.z), int(tl.w));\n';
  const keepSet = '      gTexKeep = sp.z;\n';
  const haloFloor = '        base *= mix(vec3(1.0), team * 0.45 + 0.3, halo * 0.5);';
  const haloWall = '        base *= mix(vec3(1.0), team * 0.35 + 0.5, halo * 0.55);';
  const inkMix = '    base = mix(base, gInkCol, gInk);';
  const once = (s, k) => s.split(k).length === 2;
  if (![inkStart, inkEnd, surfaceStart, fetch, keepSet, haloFloor, haloWall, inkMix].every((k) => once(fs, k))) return fs;
  if (!fs.includes('TexlibSample texlibSampleGrad(')) return fs;
  const a = fs.indexOf(surfaceStart), b = fs.indexOf(inkStart), c = fs.indexOf(inkEnd), f = fs.indexOf(fetch), k = fs.indexOf(keepSet);
  if (!(a < k && k < f && f < b && b < c)) return fs;
  let ink = fs.slice(b, c);
  if (!ink.includes(haloFloor) || !ink.includes(haloWall) || !ink.includes(inkMix)) return fs;
  ink = ink.replace(haloFloor, '        iwHaloMul = mix(vec3(1.0), team * 0.45 + 0.3, halo * 0.5); iwHalo = true;')
    .replace(haloWall, '        iwHaloMul = mix(vec3(1.0), team * 0.35 + 0.5, halo * 0.55); iwHalo = true;')
    .replace(inkMix, '    iwInkMix = true;');
  // The hoisted block must not read anything the surface writes.
  if (/\b(base|rough|fu|eu|pattern|materialUv|fsz|big|fine)\b/.test(ink.replace(/\/\/[^\n]*/g, ''))) return fs;
  // gTexKeep (stair relief kept under ink) is final once the ramp frame is set up.
  const surface = fs.slice(a, b)
    .replace(fetch, '    bool iwInkCovers = vFaceData.y > 0.5 && gInk >= 1.0 && gInkKeep <= 0.0 && gTexKeep <= 0.0 && !(vFaceData.x > 4.5 && vFaceData.x < 5.5);\n    vec2 iwTgx = dFdx(tuv), iwTgy = dFdy(tuv);\n    TexlibSample ts = TexlibSample(vec4(0.0), vec3(0.0, 0.0, 1.0), vec4(1.0, 0.8, 0.0, 0.5));\n    if (!iwInkCovers) ts = texlibSampleGrad(tAlbedo, tNormal, tOrm, tuv, tl.x, int(tl.z), int(tl.w), iwTgx, iwTgy);\n');
  const pre = '  bool iwHalo = false, iwInkMix = false; vec3 iwHaloMul = vec3(1.0);\n' + ink + '\n';
  const post = '\n  if (iwHalo) base *= iwHaloMul;\n  if (iwInkMix) base = mix(base, gInkCol, gInk);';
  return fs.slice(0, a) + pre + surface + post + fs.slice(c);
}
`;

export function adaptGpuWaste20261218(rel, code, replaceOnce) {
  if (rel === 'src/core/renderer.js') {
    // The canvas itself only ever receives full-screen quads with the depth test off (last composer
    // pass, menu backdrop and overlay, pause picture), so its own depth buffer is never read. It
    // costs 4 bytes per pixel, and WebKit builds from February to September 2026 also tell the
    // garbage collector on every shown frame that the whole canvas, depth included, was newly
    // allocated (webkit.org/b/323411): without depth that false allocation is halved.
    code = replaceOnce(code, "new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false })",
      "new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false, depth: false })", 'gpu waste: canvas depth buffer');
    code = replaceOnce(
      code,
      'try { this.composer.render(); }',
      'try { this.composer.render(); discardCanvasDepth(this.renderer, this.composer); }',
      'renderer drops the unused canvas depth',
    );
    code = "import { discardCanvasDepth } from '../../patches/local-quality/resource-budget.mjs';\n" + code;
  }
  if (rel === 'src/world/levelMaterial.js') {
    code = replaceOnce(
      code,
      'export function createLevelMaterial(paintTexture, atlasSize, muralTexture = null, opts = {}) {',
      GPU_WASTE_SWITCH_FN + LEVEL_DRY_COAT_FN + LEVEL_INK_SKIP_FN + 'export function createLevelMaterial(paintTexture, atlasSize, muralTexture = null, opts = {}) {',
      'levelMaterial covered-ink texlib skip helper',
    );
    code = replaceOnce(
      code,
      "      .replace('#include <opaque_fragment>', `outgoingLight = min(outgoingLight, vec3(5.0));\n#include <opaque_fragment>`);\n  };\n  if (opts.grate) {",
      "      .replace('#include <opaque_fragment>', `outgoingLight = min(outgoingLight, vec3(5.0));\n#include <opaque_fragment>`);\n    if (!opts.grate && !opts.nativeInkOverlay && !iwGpuWasteDisabled('coveredInk')) {\n      const fs = sh.fragmentShader;\n      sh.fragmentShader = iwSkipCoveredLevelTexlib(fs);\n      mat.userData.iwCoveredInkSkip = sh.fragmentShader !== fs;\n    }\n    if (!opts.nativeInkOverlay && iwTestDryCoat()) sh.fragmentShader = iwSkipDryCoat(sh.fragmentShader);\n  };\n  if (opts.grate) {",
      'levelMaterial apply covered-ink texlib skip',
    );
    code = replaceOnce(
      code,
      "  mat.customProgramCacheKey = () => 'inkwave-level-v6-quality3-range1' + (opts.grate ? '-grate' : '') + (opts.nativeInkOverlay ? '-native-ink' : '');",
      "  mat.customProgramCacheKey = () => 'inkwave-level-v6-quality3-range1' + (opts.grate ? '-grate' : '') + (opts.nativeInkOverlay ? '-native-ink' : '') + (!opts.grate && !opts.nativeInkOverlay && iwGpuWasteDisabled('coveredInk') ? '-ink-skip-off' : '') + (!opts.nativeInkOverlay && iwTestDryCoat() ? '-dry-coat-on' : '');",
      'levelMaterial covered-ink program key',
    );
    // Hand the draw's camera to the ripple packer (off-screen ripple cull in
    // patches/local-quality/ink-ripple-presentation.mjs).
    code = replaceOnce(code, '  mat.onBeforeRender = (renderer) => {\n', '  mat.onBeforeRender = (renderer, scene, camera) => {\n', 'levelMaterial render hook camera');
    // inkShading.js keeps its reviewed text; the camera rides on the packed
    // count uniform (three.js uploads only .value).
    code = replaceOnce(code, '      inkBeforeRender(uniforms, P);\n', '      if (uniforms.uRipActiveCount) uniforms.uRipActiveCount.camera = camera;\n      inkBeforeRender(uniforms, P);\n', 'levelMaterial ripple camera');
  }
  return code;
}
