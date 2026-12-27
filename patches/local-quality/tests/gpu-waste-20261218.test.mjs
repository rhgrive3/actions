import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { updateRippleUniforms } from '../ink-ripple-presentation.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const read = (rel) => fs.readFileSync(new URL(`../../../inkwave-public/${rel}`, import.meta.url), 'utf8');
const rng = (seed) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
const uniforms = () => ({
  uInkClock: { value: 0 },
  uRip: { value: Array.from({ length: 24 }, () => new THREE.Vector4()) },
  uRipP: { value: Array.from({ length: 24 }, () => new THREE.Vector4()) },
  uRipActiveCount: { value: 0, packed: true },
});
const rows = (U) => Array.from({ length: U.uRipActiveCount.value }, (_, i) => [...U.uRip.value[i].toArray(), ...U.uRipP.value[i].toArray()]);
// JS mirror of the INK_SLOPE per-ripple gate: true when the ripple can touch a fragment at `p` with normal `nrm`.
const touches = (r, clock, p, nrm) => {
  const age = Math.fround(Math.fround(clock) - Math.fround(r[3]));
  if (age <= 0 || age >= Math.fround(r[7])) return false;
  const D = new THREE.Vector3(p.x - r[0], p.y - r[1], p.z - r[2]);
  const off = D.dot(nrm);
  if (Math.abs(off) > 0.4) return false;
  D.addScaledVector(nrm, -off);
  const front = r[6] * age, maxD = front + r[5] * 0.8 * 3;
  return !(maxD < 0 || D.lengthSq() > maxD * maxD);
};
const cameras = () => {
  const persp = new THREE.PerspectiveCamera(62, 4 / 3, 0.1, 160);
  persp.position.set(3, 7, -11); persp.lookAt(0, 0, 6); persp.updateMatrixWorld();
  const narrow = new THREE.PerspectiveCamera(30, 16 / 9, 0.5, 60);
  narrow.position.set(-20, 3, 4); narrow.lookAt(5, 0, 0); narrow.setViewOffset(1600, 900, 200, 50, 1200, 700); narrow.updateMatrixWorld();
  const ortho = new THREE.OrthographicCamera(-12, 12, 9, -9, 1, 80);
  ortho.position.set(0, 40, 0); ortho.lookAt(0, 0, 0); ortho.updateMatrixWorld();
  return [persp, narrow, ortho];
};

test('ripple cull: dropped ripples cannot reach the clip volume, survivors keep their order', () => {
  const r = rng(7);
  let culled = 0, total = 0, sampled = 0;
  for (const camera of cameras()) {
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    // Choose clip-space points independently of any ripple's influence sphere.
    const points = Array.from({ length: 24 }, () => new THREE.Vector3(
      r() * 1.98 - 0.99, r() * 1.98 - 0.99, r() * 1.98 - 0.99,
    ).unproject(camera));
    const normals = points.map((_, i) => new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(i % 2 ? 1 : 0.5));
    for (const p of points) assert.equal(frustum.containsPoint(p), true);
    // Positive control: an active wave centred on an interior fragment does contribute.
    const p = points[0];
    assert.equal(touches([p.x, p.y, p.z, 4.5, 0.02, 0.2, 1, 1], 5, p, normals[0]), true);
    for (let scene = 0; scene < 400; scene++) {
      const P = { clock: 5 + r() * 50, rip: new Float32Array(96), ripP: new Float32Array(96) };
      for (let i = 0; i < 24; i++) {
        P.rip.set([(r() - 0.5) * 120, (r() - 0.5) * 20, (r() - 0.5) * 120, P.clock - r() * 1.4], i * 4);
        P.ripP.set([0.005 + r() * 0.02, 0.1 + r() * 0.3, 0.5 + r() * 3, 0.4 + r() * 1.2], i * 4);
      }
      const all = uniforms(), cull = uniforms();
      updateRippleUniforms(all, P, 24);
      updateRippleUniforms(cull, P, 24, camera);
      const kept = rows(cull), every = rows(all);
      // Order-preserving subsequence of the uncamera'd table.
      let j = 0;
      for (const row of kept) { while (j < every.length && every[j].join() !== row.join()) j++; assert.ok(j < every.length, 'kept ripple out of order'); j++; }
      for (const row of every) {
        total++;
        if (kept.some((k) => k.join() === row.join())) continue;
        culled++;
        const age = Math.fround(Math.fround(P.clock) - Math.fround(row[3]));
        const maxD = Math.max(0, row[6] * age + row[5] * 0.8 * 3);
        const reach = Math.sqrt(maxD * maxD + 2 * 0.4 * 0.4);
        assert.equal(frustum.intersectsSphere(new THREE.Sphere(new THREE.Vector3(row[0], row[1], row[2]), reach)), false, 'culled ripple sphere intersects the frustum');
        for (let i = 0; i < points.length; i++) {
          sampled++;
          assert.equal(touches(row, P.clock, points[i], normals[i]), false);
        }
      }
    }
  }
  assert.ok(culled > total * 0.2 && culled < total, `cull rate ${culled}/${total}`);
  assert.equal(sampled, culled * 24, 'every culled ripple reaches the independent shader-gate checks');
});

test('ripple cull: no camera, unusable camera or the full-table variant keep the original table', () => {
  const P = { clock: 3, rip: new Float32Array(96), ripP: new Float32Array(96) };
  for (let i = 0; i < 24; i++) { P.rip.set([1000 + i, 0, 0, 2.5], i * 4); P.ripP.set([0.01, 0.2, 1, 1], i * 4); }
  const a = uniforms(); updateRippleUniforms(a, P, 24); assert.equal(a.uRipActiveCount.value, 24);
  const b = uniforms(); updateRippleUniforms(b, P, 24, {}); assert.deepEqual(rows(b), rows(a));
  const nan = new THREE.PerspectiveCamera(); nan.projectionMatrix.elements.fill(NaN);
  const c = uniforms(); updateRippleUniforms(c, P, 24, nan); assert.deepEqual(rows(c), rows(a));
  const full = uniforms(); full.uRipActiveCount.packed = false; updateRippleUniforms(full, P, 24, cameras()[0]); assert.equal(full.uRipActiveCount.value, 24);
  const d = uniforms(); updateRippleUniforms(d, P, 24, cameras()[0]); assert.equal(d.uRipActiveCount.value, 0);
});

test('composition hands the draw camera to the ripple packer without touching reviewed inkShading text', () => {
  const level = adaptBuildSource('src/world/levelMaterial.js', read('src/world/levelMaterial.js'));
  const ink = adaptBuildSource('src/world/inkShading.js', read('src/world/inkShading.js'));
  assert.equal(level.split('mat.onBeforeRender = (renderer, scene, camera) => {').length, 2);
  assert.equal(level.split('      if (uniforms.uRipActiveCount) uniforms.uRipActiveCount.camera = camera;\n      inkBeforeRender(uniforms, P);\n').length, 2);
  assert.equal(ink.split('export function inkBeforeRender(U, P) {\n  updateRippleUniforms(U, P, INK_RIPPLES);\n}').length, 2);
  // The packer picks the camera up from the count uniform.
  const P = { clock: 3, rip: new Float32Array(96), ripP: new Float32Array(96) };
  for (let i = 0; i < 24; i++) { P.rip.set([1000 + i, 0, 0, 2.5], i * 4); P.ripP.set([0.01, 0.2, 1, 1], i * 4); }
  const U = uniforms(); U.uRipActiveCount.camera = cameras()[0]; updateRippleUniforms(U, P, 24); assert.equal(U.uRipActiveCount.value, 0);
  U.uRipActiveCount.camera = undefined; updateRippleUniforms(U, P, 24); assert.equal(U.uRipActiveCount.value, 24);
});

function levelShaderFixture() {
  const level = adaptBuildSource('src/world/levelMaterial.js', read('src/world/levelMaterial.js'));
  const helper = level.slice(level.indexOf('function iwSkipCoveredLevelTexlib(fs) {'), level.indexOf('export function createLevelMaterial('));
  const skip = new Function(`${helper}; return iwSkipCoveredLevelTexlib;`)();
  // Real composed fragment shader of a legacy level surface.
  const ink = adaptBuildSource('src/world/inkShading.js', read('src/world/inkShading.js'));
  const inkApi = new Function('THREE', 'updateRippleUniforms', ink.replace(/^import .*;$/gm, '').replace(/^export /gm, '') + ';return {inkUniforms,inkBeforeRender,INK_PARS,INK_SLOPE,INK_COLOR,INK_ROUGH,INK_GEL,INK_EMISSIVE,INK_LIGHTS,INK_LIGHT_MAPS,INK_SHADE};')(THREE, updateRippleUniforms);
  const names = Object.keys(inkApi);
  const body = level.replace(/^import .*;$/gm, '').replace(/^export /gm, '');
  const factory = new Function('THREE', 'TEXLIB_GLSL', 'STAGE_SURFACES', 'FIRST_STAGE_SLOT', 'LAST_STAGE_SLOT', 'G', ...names, `${body};return createLevelMaterial;`)(THREE, 'struct TexlibSample { vec4 albedo; vec3 normal; vec4 orm; };\nTexlibSample texlibSampleGrad(', [], 28, 28, {}, ...names.map((k) => inkApi[k]));
  const compile = (opts) => {
    const mat = factory(null, 1024, null, opts);
    const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    mat.onBeforeCompile(sh);
    return { mat, fs: sh.fragmentShader };
  };
  return { compile, skip };
}

test('covered-ink texlib skip: legacy surface only, wet ink hoisted intact, gradients outside the branch', () => {
  const { compile, skip } = levelShaderFixture();
  const { mat, fs: out } = compile({});
  assert.equal(mat.userData.iwCoveredInkSkip, true);
  assert.match(out, /vec2 iwTgx = dFdx\(tuv\), iwTgy = dFdy\(tuv\);\n    TexlibSample ts = [^\n]*\n    if \(!iwInkCovers\) ts = texlibSampleGrad\(/);
  // Derivatives are taken before the paint-dependent branch.
  assert.ok(out.indexOf('dFdx(tuv)') < out.indexOf('if (!iwInkCovers)'));
  assert.ok(out.indexOf('// ---- wet ink (src/world/inkShading.js) ----') < out.indexOf('float big, fine;'));
  assert.ok(out.indexOf('if (iwHalo) base *= iwHaloMul;') < out.indexOf('if (iwInkMix) base = mix(base, gInkCol, gInk);'));
  // Same transform is a no-op on unrelated text and refuses to run twice.
  assert.equal(skip('void main() {}'), 'void main() {}');
  assert.equal(skip(out), out);
  for (const opts of [{ grate: true }, { nativeInkOverlay: true }]) {
    const { mat: m } = compile(opts);
    assert.notEqual(m.userData.iwCoveredInkSkip, true);
  }
});

test('the canvas has no depth buffer, and everything drawn straight to it is a quad without a depth test', () => {
  const renderer = adaptBuildSource('src/core/renderer.js', read('src/core/renderer.js'));
  assert.match(renderer, /new THREE\.WebGLRenderer\(\{ antialias: false, powerPreference: 'high-performance', stencil: false, depth: false \}\)/);
  assert.doesNotMatch(renderer, /renderer\.render\(|\br\.render\(/, 'the scene reaches the canvas through the composer only');
  // The target the scene is drawn into keeps its own.
  assert.match(renderer, /depthBuffer: true,/);
  const showcase = adaptBuildSource('src/game/showcase.js', read('src/game/showcase.js'));
  const composite = showcase.slice(showcase.indexOf('function makeCompositeMaterial() {')).split('\n}\n')[0];
  assert.match(composite, /depthTest: false/);
});

test('only in the opt-in test, bare stage fragments skip clearcoat only, including the single-level DFG lookup', () => {
  const { compile } = levelShaderFixture();
  // Explicit LOD 0 is equivalent only while the LUT has no mip chain and
  // both minification and magnification use the same linear filter.
  const vendor = fs.readFileSync(new URL('../../../inkwave-public/vendor/three/build/three.module.js', import.meta.url), 'utf8');
  const lut = vendor.slice(vendor.indexOf('function getDFGLUT()'), vendor.indexOf('return lut;', vendor.indexOf('function getDFGLUT()')));
  assert.match(lut, /lut.minFilter = LinearFilter;/);
  assert.match(lut, /lut.magFilter = LinearFilter;/);
  assert.match(lut, /lut.generateMipmaps = false;/);
  const had = Object.hasOwn(globalThis, 'location'), prev = globalThis.location;
  try {
    for (const opts of [{}, { grate: true }, { nativeInkOverlay: true }]) {
      globalThis.location = { search: '' };
      const reference = compile(opts), referenceKey = reference.mat.customProgramCacheKey();
      assert.ok(reference.fs.includes('#include <lights_physical_pars_fragment>'));
      globalThis.location = { search: '?iwTestDryCoat=1' };
      const { mat, fs: shader } = compile(opts);
      if (opts.nativeInkOverlay) {
        assert.equal(mat.customProgramCacheKey(), referenceKey);
        assert.equal(shader, reference.fs);
        continue;
      }
      assert.notEqual(mat.customProgramCacheKey(), referenceKey);
      // Undo the three gates and explicit LOD. The full original shader
      // must remain unchanged, including coverage, base light and shadows.
      const guard = 'if ( material.clearcoat > 0.0 ) ';
      let restored = shader;
      for (const expr of ['clearcoatSpecularDirect += ccIrradiance', 'clearcoatSpecularIndirect += clearcoatRadiance', 'outgoingLight = outgoingLight * ( 1.0 - material.clearcoat']) {
        assert.ok(shader.includes(guard + expr), expr);
        restored = restored.replace(guard + expr, expr);
      }
      restored = restored.replace('textureLod( dfgLUT, vec2( roughness, dotNV ), 0.0 )', 'texture2D( dfgLUT, vec2( roughness, dotNV ) )');
      assert.equal(restored, reference.fs.replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment));
    }
  } finally {
    if (had) globalThis.location = prev;
    else delete globalThis.location;
  }
});
