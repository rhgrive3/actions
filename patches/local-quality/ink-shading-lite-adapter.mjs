// Build-only wiring for patches/local-quality/ink-shading-lite.mjs.
// Never edit inkwave-public/ directly.
export function adaptInkShadingLite(rel, code, replaceOnce) {
  if (rel === 'src/world/levelMaterial.js') {
    code = "import { installInkShadingLite } from '../../patches/local-quality/ink-shading-lite.mjs';\n" + code;
    // The last statement of createLevelMaterial: every level, grate and native
    // overlay material passes here after its own hooks and program key are set.
    // typeof: source-level tests evaluate this module with its imports removed.
    code = replaceOnce(code, '\n  return mat;\n}', "\n  if (typeof installInkShadingLite === 'function') installInkShadingLite(mat);\n  return mat;\n}", 'levelMaterial ink shading lite');
  }
  return code;
}
