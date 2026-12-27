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
      GPU_WASTE_SWITCH_FN + LEVEL_INK_SKIP_FN + 'export function createLevelMaterial(paintTexture, atlasSize, muralTexture = null, opts = {}) {',
      'levelMaterial covered-ink texlib skip helper',
    );
    code = replaceOnce(
      code,
      "      .replace('#include <opaque_fragment>', `outgoingLight = min(outgoingLight, vec3(5.0));\n#include <opaque_fragment>`);\n  };\n  if (opts.grate) {",
      "      .replace('#include <opaque_fragment>', `outgoingLight = min(outgoingLight, vec3(5.0));\n#include <opaque_fragment>`);\n    if (!opts.grate && !opts.nativeInkOverlay && !iwGpuWasteDisabled('coveredInk')) {\n      const fs = sh.fragmentShader;\n      sh.fragmentShader = iwSkipCoveredLevelTexlib(fs);\n      mat.userData.iwCoveredInkSkip = sh.fragmentShader !== fs;\n    }\n  };\n  if (opts.grate) {",
      'levelMaterial apply covered-ink texlib skip',
    );
    code = replaceOnce(
      code,
      "  mat.customProgramCacheKey = () => 'inkwave-level-v6-quality3-range1' + (opts.grate ? '-grate' : '') + (opts.nativeInkOverlay ? '-native-ink' : '');",
      "  mat.customProgramCacheKey = () => 'inkwave-level-v6-quality3-range1' + (opts.grate ? '-grate' : '') + (opts.nativeInkOverlay ? '-native-ink' : '') + (!opts.grate && !opts.nativeInkOverlay && iwGpuWasteDisabled('coveredInk') ? '-ink-skip-off' : '');",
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
