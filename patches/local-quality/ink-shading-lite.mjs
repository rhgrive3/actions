// Level surface shading approximations (2026-12-19). Presentation only: paint
// data, coverage, colours and gameplay are untouched. Each transform replaces
// one exact text in the final fragment shader of the level materials (legacy
// level, grates and the native ink overlay) and leaves a shader without that
// text unchanged. ?iwGpuWasteDisable=<name>[,<name>] restores the original
// for paired A/B replays; the program cache key follows.
//
// inkGel — gel micro-surface lookup. The wet-ink swells are read from the
// texture-library normal array three mips coarser than the pixel footprint
// (gradients x 8). That sampler carries 16x anisotropic filtering for the stage
// surfaces, so on grazing floors the hardware takes up to 16 trilinear taps for
// a normal that only holds broad, already blurred swells (SwiftShader paired
// A/B, robo iPad high: 12-15% of the whole frame). The lite form takes one
// trilinear tap whose level of detail is the log2 of the geometric mean of the
// two footprint axes: the hardware choice for an isotropic footprint; at
// grazing angles blurrier across and sharper along the view than 16x AF. Only
// the exact position of the thin wet highlight lines moves; the swell pattern,
// scale, strength and drift stay.
//
// texHex — hex-tiled texture-library surfaces blend three rotated taps (albedo,
// normal and ORM each, anisotropic) with weights w^7 times a height factor in
// [0.43, 1.03], normalised. A tap whose raw weight is below 1/2458 of the
// largest therefore ends below 2.4/2458 < 1/1024 of the blend; it is skipped
// and the remaining weights renormalised. Every blended channel is in [0, 1]
// (normals in [-1, 1]), so each blended value (albedo, ORM, normal, normal
// length) moves by less than 2/1024 of full scale. The steps after the blend
// are not linear: the Toksvig roughness widening and the normal normalisation
// can enlarge that on glossy, bumpy texels (a review simulation found up to
// about 9/1024 of roughness). Textures are read with explicit gradients, so
// skipping a tap in a divergent branch leaves every other lookup unchanged.

const INK_GEL_FROM = 'vec3 gn = textureGrad(tNormal, vec3(gp, uGel), gx, gy).xyz * 2.0 - 1.0;';
const INK_GEL_TO = [
  // footprint axes of the x8 gradients in texels of the array's base level
  'vec2 iwGelSz = vec2(textureSize(tNormal, 0).xy);',
  'vec2 iwGelX = gx * iwGelSz, iwGelY = gy * iwGelSz;',
  'float iwGelL = 0.25 * log2(max(dot(iwGelX, iwGelX) * dot(iwGelY, iwGelY), 1e-20));',
  'vec3 gn = textureLod(tNormal, vec3(gp, uGel), iwGelL).xyz * 2.0 - 1.0;',
].join(' ');

const TEX_HEX_FROM = `    vec4 a1, a2, a3, q1, q2, q3; vec3 n1, n2, n3; float l1, l2, l3;
    texlib_tap(tA, tN, tO, R1 * (uv - c1) + c1 + o1, layer, gx, gy, R1, a1, n1, l1, q1);
    texlib_tap(tA, tN, tO, R2 * (uv - c2) + c2 + o2, layer, gx, gy, R2, a2, n2, l2, q2);
    texlib_tap(tA, tN, tO, R3 * (uv - c3) + c3 + o3, layer, gx, gy, R3, a3, n3, l3, q3);
    vec3 W = w * w; W *= W; W *= w * w * w;                   // w^7
    W *= mix(vec3(1.0), vec3(q1.a, q2.a, q3.a) + 0.05, 0.6);  // height-aware contrast blend
    W /= max(W.x + W.y + W.z, 1e-6);`;
const TEX_HEX_TO = `    vec4 a1 = vec4(0.0), a2 = vec4(0.0), a3 = vec4(0.0), q1 = vec4(0.0), q2 = vec4(0.0), q3 = vec4(0.0);
    vec3 n1 = vec3(0.0), n2 = vec3(0.0), n3 = vec3(0.0); float l1 = 0.0, l2 = 0.0, l3 = 0.0;
    vec3 W = w * w; W *= W; W *= w * w * w;                   // w^7
    // taps that would end below 1/1024 of the blend are not read (ink-shading-lite.mjs)
    vec3 iwHexKeep = vec3(greaterThanEqual(W, vec3(max(W.x, max(W.y, W.z)) * (1.0 / 2458.0))));
    if (iwHexKeep.x > 0.0) texlib_tap(tA, tN, tO, R1 * (uv - c1) + c1 + o1, layer, gx, gy, R1, a1, n1, l1, q1);
    if (iwHexKeep.y > 0.0) texlib_tap(tA, tN, tO, R2 * (uv - c2) + c2 + o2, layer, gx, gy, R2, a2, n2, l2, q2);
    if (iwHexKeep.z > 0.0) texlib_tap(tA, tN, tO, R3 * (uv - c3) + c3 + o3, layer, gx, gy, R3, a3, n3, l3, q3);
    W *= mix(vec3(1.0), vec3(q1.a, q2.a, q3.a) + 0.05, 0.6) * iwHexKeep;  // height-aware contrast blend
    W /= max(W.x + W.y + W.z, 1e-6);`;

// ripReach — ink ripples. Every inked fragment runs the ripple loop over the
// draw's live ripples (up to 24 in a busy match), and most of them are metres
// away. The shader only lets a ripple touch a fragment with |off| <= 0.4 and a
// tangential distance <= maxD; with a unit-or-shorter interpolated normal the
// full distance is then at most sqrt(maxD^2 + 2 * 0.4^2). updateRippleUniforms
// writes that squared reach (with a float margin) per packed row into uRipR, and
// the loop leaves a ripple at once when the fragment is farther. A fragment
// within reach runs the original statements on the original values, so the
// result is unchanged.
const RIP_REACH_FROM = `      vec4 Pr = uRip[i], Qr = uRipP[i];
      float age = uInkClock - Pr.w;
      if (age <= 0.0 || age >= Qr.w) continue;
      vec3 D = vWPos - Pr.xyz;`;
const RIP_REACH_TO = `      vec4 Pr = uRip[i];
      vec3 D = vWPos - Pr.xyz;
      if (dot(D, D) > uRipR[i >> 2][i & 3]) continue;    // beyond this ripple's reach (ink-shading-lite.mjs)
      vec4 Qr = uRipP[i];
      float age = uInkClock - Pr.w;
      if (age <= 0.0 || age >= Qr.w) continue;`;
const RIP_REACH_DECL_FROM = 'uniform vec4 uRipP[24];';
const RIP_REACH_DECL_TO = 'uniform vec4 uRipP[24];\nuniform vec4 uRipR[6];';
export const RIP_REACH_ROWS = 6;

export const SHADING_LITE_TRANSFORMS = Object.freeze([
  Object.freeze({ name: 'inkGel', from: INK_GEL_FROM, to: INK_GEL_TO }),
  Object.freeze({ name: 'texHex', from: TEX_HEX_FROM, to: TEX_HEX_TO }),
  Object.freeze({ name: 'ripReach', from: RIP_REACH_FROM, to: RIP_REACH_TO, decl: [RIP_REACH_DECL_FROM, RIP_REACH_DECL_TO] }),
]);

export function inkShadingLiteDisabled(name) {
  const search = globalThis.location?.search;
  return typeof search === 'string' && new URLSearchParams(search).get('iwGpuWasteDisable')?.split(',').includes(name) === true;
}

// Program cache key suffix: a material keeps one program per variant.
export function inkShadingLiteKey() {
  let key = '';
  for (const t of SHADING_LITE_TRANSFORMS) if (inkShadingLiteDisabled(t.name)) key += '-' + t.name + '-off';
  return key;
}

// Applied to a level material's final fragment shader. A transform whose text
// is missing (or not unique) leaves the shader as it is.
// `skip` names transforms the caller cannot support (ripReach needs uRipR).
export function applyInkShadingLite(fragmentShader, applied = null, skip = null) {
  if (typeof fragmentShader !== 'string') return fragmentShader;
  let out = fragmentShader;
  for (const t of SHADING_LITE_TRANSFORMS) {
    if (inkShadingLiteDisabled(t.name) || skip?.includes(t.name)) continue;
    const parts = out.split(t.from);
    if (parts.length !== 2) continue;
    if (t.decl && out.split(t.decl[0]).length !== 2) continue;
    out = parts.join(t.to);
    if (t.decl) out = out.replace(t.decl[0], t.decl[1]);
    applied?.push(t.name);
  }
  return out;
}

// Wraps a material's compile hook and program key. Materials that later
// replace the key (the native ink overlay) append userData.iwInkShadingLiteKey()
// there, so that runtime module needs no import of this file (its tests link
// it against fixed dependency maps).
export function installInkShadingLite(mat) {
  if (!mat || mat.userData?.iwInkShadingLite) return mat;
  const compile = mat.onBeforeCompile, key = mat.customProgramCacheKey;
  // Callers may invoke the hooks unbound (the native overlay wraps them).
  const U = mat.userData?.uniforms;
  if (U?.uRip && !U.uRipR) U.uRipR = { value: rippleReachRows() };
  mat.onBeforeCompile = (shader, renderer) => {
    compile?.call(mat, shader, renderer);
    const applied = [];
    // Without the reach rows the early exit would read zeros and drop every
    // ripple: leave the ripple loop as it is then.
    const canReach = !!(shader.uniforms && U?.uRipR);
    shader.fragmentShader = applyInkShadingLite(shader.fragmentShader, applied, canReach ? null : ['ripReach']);
    if (applied.includes('ripReach')) shader.uniforms.uRipR = U.uRipR;
    mat.userData.iwShadingLite = applied;
  };
  mat.customProgramCacheKey = () => (key ? key.call(mat) : '') + inkShadingLiteKey();
  mat.userData.iwInkShadingLite = true;
  mat.userData.iwInkShadingLiteKey = inkShadingLiteKey;
  return mat;
}

// Squared reaches, 4 per vec4, as one flat Float32Array (three.js uploads a
// flat array to a vec4[] uniform as it is). Until a table is packed every
// reach is unbounded, so the early exit never fires.
export function rippleReachRows() {
  return new Float32Array(RIP_REACH_ROWS * 4).fill(1e30);
}

// Squared reach of one packed ripple row, from the same float32 values the
// shader reads. A row that is not live, or any non-finite value, is unbounded
// (the shader's own age test then decides, as before).
export function rippleReach2(clock, birth, wavelength, speed, life) {
  const age = Math.fround(Math.fround(clock) - Math.fround(birth));
  if (!(age > 0 && age < Math.fround(life))) return 1e30;
  const maxD = Math.abs(Math.fround(speed) * age) + Math.abs(Math.fround(wavelength) * 0.8 * 3);
  const r = maxD * (1 + 1e-4) + 1e-4;
  const reach2 = r * r + 0.33;
  return Number.isFinite(reach2) ? reach2 : 1e30;
}
