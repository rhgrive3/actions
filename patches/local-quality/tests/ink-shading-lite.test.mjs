import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { SHADING_LITE_TRANSFORMS, applyInkShadingLite, inkShadingLiteKey, installInkShadingLite } from '../ink-shading-lite.mjs';

const read = (rel) => fs.readFileSync(new URL(`../../../inkwave-public/${rel}`, import.meta.url), 'utf8');
const T = Object.fromEntries(SHADING_LITE_TRANSFORMS.map((t) => [t.name, t]));
const withSearch = (search, fn) => {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'location'), prev = globalThis.location;
  globalThis.location = { search };
  try { return fn(); } finally { if (had) globalThis.location = prev; else delete globalThis.location; }
};

test('each replaced text occurs exactly once in the composed shader sources', () => {
  const ink = adaptBuildSource('src/world/inkShading.js', read('src/world/inkShading.js'));
  const texlib = adaptBuildSource('src/world/texlib.js', read('src/world/texlib.js'));
  assert.equal(ink.split(T.inkGel.from).length, 2, 'gel lookup in INK_GEL');
  assert.equal(texlib.split(T.texHex.from).length, 2, 'hex blend in TEXLIB_GLSL');
  assert.equal(ink.split(T.texHex.from).length + texlib.split(T.inkGel.from).length, 2, 'no cross matches');
});

test('applies both transforms, each can be switched off, and the program key follows', () => {
  const fsText = `a\n${T.inkGel.from}\nb\n${T.texHex.from}\nc`;
  const applied = [];
  const lite = applyInkShadingLite(fsText, applied);
  assert.deepEqual(applied, ['inkGel', 'texHex']);
  assert.ok(lite.includes(T.inkGel.to) && lite.includes(T.texHex.to));
  assert.ok(!lite.includes(T.inkGel.from) && !lite.includes(T.texHex.from));
  assert.equal(inkShadingLiteKey(), '');
  withSearch('?iwGpuWasteDisable=inkGel', () => {
    const out = applyInkShadingLite(fsText);
    assert.ok(out.includes(T.inkGel.from) && out.includes(T.texHex.to));
    assert.equal(inkShadingLiteKey(), '-inkGel-off');
  });
  withSearch('?iwGpuWasteDisable=coveredInk,texHex,inkGel', () => {
    assert.equal(applyInkShadingLite(fsText), fsText);
    assert.equal(inkShadingLiteKey(), '-inkGel-off-texHex-off');
  });
  // missing or duplicated text: unchanged
  assert.equal(applyInkShadingLite('x'), 'x');
  const twice = `${T.inkGel.from}\n${T.inkGel.from}`;
  assert.equal(applyInkShadingLite(twice), twice);
});

test('the gel lookup keeps its inputs and takes one explicit-LOD tap', () => {
  const to = T.inkGel.to;
  assert.equal((to.match(/textureLod\(/g) || []).length, 1);
  assert.equal((to.match(/textureGrad\(|dFdx|dFdy|fwidth/g) || []).length, 0, 'no derivatives inside the coverage branch');
  assert.match(to, /textureLod\(tNormal, vec3\(gp, uGel\), iwGelL\)\.xyz \* 2\.0 - 1\.0;$/);
  // LOD = log2 of the geometric mean of the two footprint lengths (texels)
  const lod = (gx, gy, size) => 0.25 * Math.log2(Math.max((gx[0] ** 2 + gx[1] ** 2) * size * size * (gy[0] ** 2 + gy[1] ** 2) * size * size, 1e-20));
  assert.ok(Math.abs(lod([1 / 64, 0], [0, 1 / 64], 1024) - 4) < 1e-12, 'isotropic: log2(footprint)');
  assert.ok(Math.abs(lod([1 / 16, 0], [0, 1 / 256], 1024) - 4) < 1e-12, '16:1 footprint: between both axes');
});

test('skipped hex taps move every blended channel by less than 2/1024', () => {
  // Mirrors TEX_HEX_FROM / TEX_HEX_TO in double precision.
  let seed = 12345;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  let worst = 0, skipped = 0;
  for (let k = 0; k < 200000; k++) {
    // barycentric weights, biased toward cell edges and corners
    let w = [rnd(), rnd(), rnd()].map((x) => x ** (1 + 3 * rnd()));
    const s = w[0] + w[1] + w[2]; w = w.map((x) => x / s);
    const qa = [rnd(), rnd(), rnd()], val = [rnd(), rnd(), rnd()];
    const raw = w.map((x) => x ** 7), h = qa.map((a) => 0.4 + 0.6 * (a + 0.05));
    const exactW = raw.map((r, i) => r * h[i]), es = Math.max(exactW[0] + exactW[1] + exactW[2], 1e-6);
    const exact = exactW.reduce((acc, x, i) => acc + x / es * val[i], 0);
    const m = Math.max(...raw) / 2458, keep = raw.map((r) => (r >= m ? 1 : 0));
    skipped += 3 - keep[0] - keep[1] - keep[2];
    const liteW = raw.map((r, i) => r * h[i] * keep[i]), ls = Math.max(liteW[0] + liteW[1] + liteW[2], 1e-6);
    const lite = liteW.reduce((acc, x, i) => acc + x / ls * val[i], 0);
    worst = Math.max(worst, Math.abs(lite - exact));
  }
  assert.ok(worst < 2 / 1024, `worst ${worst}`);
  assert.ok(skipped > 100000, `taps skipped ${skipped}`);
});

test('composed level material installs the hook last; the native overlay key follows the switches', () => {
  const code = adaptBuildSource('src/world/levelMaterial.js', read('src/world/levelMaterial.js'));
  const at = code.indexOf("  if (typeof installInkShadingLite === 'function') installInkShadingLite(mat);\n  return mat;\n}");
  assert.ok(at > 0 && code.indexOf('installInkShadingLite(mat);', at + 80) < 0);
  assert.ok(code.lastIndexOf('mat.customProgramCacheKey =', at) > 0 && code.lastIndexOf('mat.onBeforeCompile =', at) > 0);
  assert.equal(adaptBuildSource('src/world/levelMaterial.js', read('src/world/levelMaterial.js'), { inkShadingLite: false }).includes('installInkShadingLite'), false);
  const native = fs.readFileSync(new URL('../../native-stages/runtime/native-render.mjs', import.meta.url), 'utf8');
  assert.match(native, /mat\.customProgramCacheKey=\(\)=> 'native-ink-overlay-v12'[^\n]*\+\(mat\.userData\?\.iwInkShadingLiteKey\?\.\(\)\|\|''\);return mat;/);
  // Runtime tests link native-render.mjs against fixed dependency maps.
  assert.doesNotMatch(native, /ink-shading-lite\.mjs/);
});

test('installed hooks work unbound, keep the original hook first and record what applied', () => {
  const calls = [];
  const mat = { userData: {}, onBeforeCompile(sh) { calls.push(this === mat); sh.fragmentShader += `\n${T.inkGel.from}`; }, customProgramCacheKey() { return 'k:' + (this === mat); } };
  installInkShadingLite(mat);
  assert.equal(installInkShadingLite(mat), mat);
  assert.equal(mat.userData.iwInkShadingLiteKey, inkShadingLiteKey);
  const { onBeforeCompile, customProgramCacheKey } = mat;
  const sh = { fragmentShader: 'void main(){}' };
  onBeforeCompile(sh);
  assert.deepEqual(calls, [true]);
  assert.ok(sh.fragmentShader.includes(T.inkGel.to));
  assert.deepEqual(mat.userData.iwShadingLite, ['inkGel']);
  assert.equal(customProgramCacheKey(), 'k:true');
  withSearch('?iwGpuWasteDisable=inkGel', () => assert.equal(customProgramCacheKey(), 'k:true-inkGel-off'));
});

test('ripple reach: every fragment the original loop lets through lies within the packed reach', async () => {
  const { rippleReach2, rippleReachRows } = await import('../ink-shading-lite.mjs');
  const { updateRippleUniforms } = await import('../ink-ripple-presentation.mjs');
  let seed = 777;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const f = Math.fround;
  let inside = 0;
  for (let k = 0; k < 300000; k++) {
    const P = [rnd() * 40 - 20, rnd() * 6, rnd() * 40 - 20], clock = 100 + rnd() * 10, birth = clock - rnd() * 1.5;
    const wl = 0.1 + rnd() * 0.15, speed = 0.85 + rnd() * 1.1, life = 0.55 + rnd() * 0.8;
    // fragment near the ripple, normal unit or shortened by interpolation
    const F = P.map((x) => x + (rnd() - 0.5) * 4.5);
    let n = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]; const nl = Math.hypot(...n) / (0.6 + 0.4 * rnd()); n = n.map((x) => x / nl);
    // original GLSL statements (float32 where the shader reads float32 values)
    const age = f(f(clock) - f(birth));
    if (age <= 0 || age >= f(life)) continue;
    let D = F.map((x, i) => x - f(P[i]));
    const off = D[0] * n[0] + D[1] * n[1] + D[2] * n[2];
    if (Math.abs(off) > 0.4) continue;
    const full2 = D[0] * D[0] + D[1] * D[1] + D[2] * D[2];
    D = D.map((x, i) => x - n[i] * off);
    const front = f(speed) * age, sg = f(wl) * 0.8, maxD = front + sg * 3, minD = front - f(wl) * 4, d2 = D[0] * D[0] + D[1] * D[1] + D[2] * D[2];
    if (maxD < 0 || d2 > maxD * maxD || (minD > 0 && d2 < minD * minD)) continue;
    inside++;
    assert.ok(full2 <= rippleReach2(clock, birth, wl, speed, life), `fragment ${k} beyond reach`);
  }
  assert.ok(inside > 5000, `contributing samples ${inside}`);
  // dead rows are unbounded; packing writes one reach per kept row, in order
  assert.equal(rippleReach2(10, 10, 0.15, 1.2, 0.7), 1e30);
  assert.equal(rippleReach2(10, 9, 0.15, 1.2, 0.7), 1e30);
  const vec = () => ({ x: 0, y: 0, z: 0, w: 0, set(x, y, z, w) { Object.assign(this, { x, y, z, w }); return this; } });
  const U = { uInkClock: { value: 0 }, uRipActiveCount: { value: 0, packed: true }, uRip: { value: Array.from({ length: 24 }, vec) }, uRipP: { value: Array.from({ length: 24 }, vec) }, uRipR: { value: rippleReachRows() } };
  const Pt = { clock: 5, rip: new Float32Array(96), ripP: new Float32Array(96) };
  for (let i = 0; i < 24; i++) { Pt.rip.set([i, 0, 0, i % 3 ? 4.6 : 9], i * 4); Pt.ripP.set([0.006, 0.14, 1.2, 0.7], i * 4); }
  updateRippleUniforms(U, Pt, 24);
  assert.equal(U.uRipActiveCount.value, 16);
  for (let j = 0; j < 16; j++) assert.equal(U.uRipR.value[j], Math.fround(rippleReach2(5, 4.6, 0.14, 1.2, 0.7)));
  assert.ok(U.uRipR.value[16] >= 1e29, 'rows past the count stay unbounded');
});

test('ripple reach transform keeps the original statements after the early exit and declares its rows', () => {
  const t = T.ripReach;
  const fsText = `uniform vec4 uRip[24];\nuniform vec4 uRipP[24];\nvoid main(){\n${t.from}\n}`;
  const out = applyInkShadingLite(fsText);
  assert.ok(out.includes('uniform vec4 uRipR[6];'));
  const body = out.slice(out.indexOf('void main'));
  const exit = body.indexOf('if (dot(D, D) > uRipR[i >> 2][i & 3]) continue;');
  assert.ok(exit > body.indexOf('vec3 D = vWPos - Pr.xyz;') && exit < body.indexOf('float age = uInkClock - Pr.w;'));
  for (const line of t.from.split('\n').slice(1)) assert.ok(body.includes(line.trim()), line);
  // composed INK_SLOPE carries the exact text once
  const ink = adaptBuildSource('src/world/inkShading.js', read('src/world/inkShading.js'));
  assert.equal(ink.split(t.from).length, 2);
  assert.equal(ink.split('uniform vec4 uRipP[${INK_RIPPLES}];').length, 2);
});

test('ripReach is left out when the material cannot pass its reach rows', () => {
  const t = T.ripReach;
  const base = `uniform vec4 uRipP[24];\nvoid main(){\n${t.from}\n}`;
  const noRows = { userData: {}, onBeforeCompile(sh) { sh.fragmentShader = base; } };
  installInkShadingLite(noRows);
  const a = { uniforms: {}, fragmentShader: '' };
  noRows.onBeforeCompile(a);
  assert.equal(a.fragmentShader, base);
  assert.equal(a.uniforms.uRipR, undefined);
  const withRows = { userData: { uniforms: { uRip: { value: [] } } }, onBeforeCompile(sh) { sh.fragmentShader = base; } };
  installInkShadingLite(withRows);
  const b = { uniforms: {}, fragmentShader: '' };
  withRows.onBeforeCompile(b);
  assert.ok(b.fragmentShader.includes('uniform vec4 uRipR[6];'));
  assert.equal(b.uniforms.uRipR, withRows.userData.uniforms.uRipR);
  assert.equal(b.uniforms.uRipR.value.length, 24);
  assert.deepEqual(withRows.userData.iwShadingLite, ['ripReach']);
});
