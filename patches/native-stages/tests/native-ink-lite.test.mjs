import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import * as nativeWork from '../runtime/native-work.mjs';

const RUNTIME_DIR = fileURLToPath(new URL('../runtime/', import.meta.url));
const WORLD_DIR = fileURLToPath(new URL('../../../inkwave-public/src/world/', import.meta.url));

// The shipped shader text is the build's composition, not the raw source.
const composed = file => {
  const source = fs.readFileSync(file, 'utf8');
  const rel = path.relative(path.join(WORLD_DIR, '../..'), file).split(path.sep).join('/');
  return rel.startsWith('src/') ? adaptBuildSource(rel, source) : source;
};

async function loadModules({ withDetail = false, search = '' } = {}) {
  const context = vm.createContext({
    console, performance, Math, Number, Object, Array, Map, Set, WeakMap, URLSearchParams,
    location: { search },
    Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array, Int32Array, ArrayBuffer,
    Error, TypeError, RangeError, Infinity, NaN, isFinite,
  });
  const cache = new Map();
  const makeSynth = values => new vm.SyntheticModule(Object.keys(values), function () {
    for (const [k, v] of Object.entries(values)) this.setExport(k, v);
  }, { context });

  const threeMod = makeSynth(THREE);
  const workMod = makeSynth(nativeWork);
  const noDetailMod = makeSynth({ enableNativePaintDetail: Object.assign(() => null, { planes: () => null }) });
  const ctxMod = makeSynth({ G: { camera: null } });
  const surfMod = makeSynth({ addStageSurface() {} });

  async function resolve(specifier, parentPath) {
    if (specifier === 'three') return threeMod;
    if (specifier === './native-work.mjs') return workMod;
    if (specifier.endsWith('/ctx.js')) return ctxMod;
    if (specifier.endsWith('/surfaces.mjs')) return surfMod;
    if (specifier === './native-paint-detail.mjs' && !withDetail) return noDetailMod;

    let absPath;
    if (specifier === '../../../src/world/levelMaterial.js') {
      absPath = path.join(WORLD_DIR, 'levelMaterial.js');
    } else if (specifier.startsWith('../../patches/')) {
      absPath = path.join(WORLD_DIR, '../../..', specifier.slice(6));
    } else if (specifier.startsWith('.')) {
      absPath = path.resolve(path.dirname(parentPath), specifier);
    } else {
      throw new Error(`Unexpected import ${specifier} from ${parentPath}`);
    }
    if (cache.has(absPath)) return cache.get(absPath);
    const mod = new vm.SourceTextModule(composed(absPath), { context, identifier: absPath });
    cache.set(absPath, mod);
    await mod.link(child => resolve(child, absPath));
    await mod.evaluate();
    return mod;
  }

  const [renderMod, chunksMod, levelMatMod] = await Promise.all([
    resolve('./native-render.mjs', path.join(RUNTIME_DIR, 'entry.mjs')),
    resolve('./native-ink-chunks.mjs', path.join(RUNTIME_DIR, 'entry.mjs')),
    resolve('../../../src/world/levelMaterial.js', path.join(RUNTIME_DIR, 'entry.mjs')),
  ]);

  return {
    ...renderMod.namespace,
    NativeInkMesh: chunksMod.namespace.NativeInkMesh,
    createLevelMaterial: levelMatMod.namespace.createLevelMaterial,
  };
}

const NAMES = ['ink-light', 'ink-contour', 'ink-ripples'];
async function compile(search = '') {
  const mods = await loadModules({ withDetail: true, search });
  const paint = {
    level: { native: true, faces: [], data: { triangles: new Float32Array() } },
    renderer: { getContext: () => ({}), initRenderTarget() {}, getRenderTarget: () => null, setRenderTarget() {}, getClearColor: c => c.set(0),
      getClearAlpha: () => 1, setClearColor() {}, getViewport: o => o.set(0, 0, 256, 256), getScissor: o => o.set(0, 0, 256, 256),
      setViewport() {}, setScissor() {}, getScissorTest: () => false, setScissorTest() {}, clear() {}, render() {}, autoClear: true },
    size: 256, ppm: 10, texture: new THREE.Texture(), mat: new THREE.ShaderMaterial(), _pushQuad() {}, _emitGrowth() {}, clear() {},
  };
  const mat = mods.nativeInkMaterial(paint, new THREE.Texture());
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  mat.onBeforeCompile(shader);
  const out = { mods, uniforms: shader.uniforms, fragment: shader.fragmentShader, applied: Array.from(mat.userData.nativeInkLite), key: mat.customProgramCacheKey() };
  paint.nativeDetail?.dispose?.();
  mat.dispose();
  return out;
}
const count = (s, a) => s.split(a).length - 1;

test('the composed ink overlay takes every light-weight path, and each switch restores its original text and program', async () => {
  const on = await compile(), off = await compile('?nativePerfDisable=' + NAMES.join(','));
  assert.deepEqual(on.applied, NAMES, 'a changed shader text must not silently drop an optimisation');
  assert.deepEqual(off.applied, []);
  const keys = new Set([on.key, off.key]);
  for (const name of NAMES) {
    const one = await compile('?nativePerfDisable=' + name);
    assert.deepEqual(one.applied, NAMES.filter(n => n !== name));
    keys.add(one.key);
  }
  assert.equal(keys.size, 5, 'every combination owns its program');
});

test('solid ink takes the base coat from the clear coat reads; ink edges keep the full material', async () => {
  const { fragment } = await compile(), { fragment: original } = await compile('?nativePerfDisable=ink-light');
  assert.match(fragment, /if \( gInk < 1\.0 \) iblRadiance = getIBLRadiance\( geometryViewDir, geometryNormal, material\.roughness \);/);
  assert.match(fragment, /if \( gInk < 1\.0 \) material\.dfg = textureLod\( dfgLUT,/);
  assert.match(fragment, /iwInkMirror = clearcoatRadiance; \}/);
  const edge = fragment.indexOf('if ( gInk < 1.0 ) {\n#if defined( RE_IndirectDiffuse )'), solid = fragment.indexOf('} else {\n vec2 iwCoat', edge);
  assert.ok(edge > 0 && solid > edge);
  assert.ok(fragment.slice(edge, solid).includes('RE_IndirectSpecular( radiance, iblIrradiance, clearcoatRadiance,'));
  // The sun, the sky irradiance and the wet mirror read stay per pixel.
  assert.equal(count(fragment, 'iblIrradiance += getIBLIrradiance( geometryNormal );'), count(original, 'iblIrradiance += getIBLIrradiance( geometryNormal );'));
  assert.equal(count(fragment, 'clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );'), 1);
  // The shortcut is valid only while solid ink has this weak base coat and one shared normal.
  assert.match(fragment, /material\.specularColor \*= 1\.0 - 0\.97 \* gInk;/);
  assert.match(fragment, /material\.specularF90 = mix\(material\.specularF90, 0\.02, gInk\);/);
  assert.match(fragment, /clearcoatNormal = normal;/);
});

test('splat rims read each of their four points once and keep the strength limits', async () => {
  const { fragment } = await compile(), { fragment: original } = await compile('?nativePerfDisable=ink-contour');
  const rim = f => f.slice(f.indexOf('vec2 gTn = vec2(0.0)'), f.indexOf('float gTnl = length(gTn);'));
  assert.equal(rim(original).match(/iwPaintLod\( iwPaintUv [+-] d[uv], 1\.0\)/g)?.length, 4, 'four boxes of four reads');
  assert.deepEqual(rim(fragment).match(/iwPaintSample0\( iwPaintUv ([+-] d[uv])\)/g)?.length, 4);
  assert.doesNotMatch(rim(fragment), /iwPaintLod\(/);
  assert.match(rim(fragment), /if \(gInk > 0\.0 && near > 0\.0 && abs\(l2\.b \/ max\(l2\.a, 1e-3\) - tone\) > 0\.0015\)/);
  // Everything after the reads (slope, wetness limit) is untouched.
  const tail = f => rim(f).slice(rim(f).indexOf('gTn = vec2(t0.b'));
  assert.equal(tail(fragment), tail(original));
  assert.match(tail(fragment), /gTw = max\(gTw,/);
});

test('unknown shader text is left alone', async () => {
  const { fragment, mods, uniforms } = await compile();
  for (const f of [mods.specializeNativeInkLight, mods.specializeNativeInkContour, mods.specializeNativeInkRipples]) {
    assert.equal(f('void main() {}', uniforms), 'void main() {}');
    assert.equal(f(fragment, uniforms), fragment, 'never applied twice');
  }
});

test('ripple slabs hand each fragment every ripple within reach, in the original order', async () => {
  const { fragment, uniforms, mods } = await compile(), { fragment: original, uniforms: before } = await compile('?nativePerfDisable=ink-ripples');
  assert.equal(before.uNativeRipSlabs, undefined);
  // The loop header is all that changes: reach test, age test and sums keep their text.
  const body = f => f.slice(f.indexOf('vec4 Pr = uRip[i];'), f.indexOf('float rl = length(rS);'));
  assert.equal(body(fragment), body(original));
  assert.match(fragment, /uint nativeRows = nativeRippleRows\(\);/);
  assert.match(fragment, /\(vWPos\.xz-grid\.xy\)\*grid\.zw/);
  assert.match(fragment, /if \(gInk > 0\.01 && rFar > 0\.0\) \{/);

  const f = Math.fround, words = new Float32Array(1), bits = new Uint32Array(words.buffer);
  // GLSL nativeRippleRows() and the lowest-bit walk, in float32.
  const visit = (slabs, x, z) => {
    const grid = new Float32Array(slabs.buffer, 0, 4);
    const at = (v, axis) => Math.min(32, Math.max(-1, Math.floor(f(f(f(v) - grid[axis]) * grid[2 + axis]))));
    const a = at(x, 0), b = at(z, 1), out = [];
    if (Math.min(a, b) < 0 || Math.max(a, b) > 31) return out;
    let rows = (slabs[4 + a] & slabs[36 + b]) >>> 0;
    for (let k = 0; k < 24 && rows; k++) {
      const low = (rows & (~rows + 1)) >>> 0; rows = (rows ^ low) >>> 0;
      words[0] = low; out.push((bits[0] >>> 23) - 127);
    }
    return out;
  };
  let seed = 41; const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const U = uniforms;
  // Reuse the same upload buffer across trails in both directions and a field.
  // A point 0.2 m outside a row's reach along the narrow axis used to visit it.
  U.uRipActiveCount.value = 24;
  for (const [dx, dz] of [[1, 0], [0, 1], [1, .5]]) {
    for (let i = 0; i < 24; i++) {
      U.uRip.value[i].set(i * dx, 0, i * dz, 0);
      U.uRipR.value[i] = 1;
    }
    const slabs = U.uNativeRipSlabs.value;
    const grid = new Float32Array(slabs.buffer, 0, 4);
    assert.equal(grid[2], f(30 / (dx ? 25 : 2)));
    assert.equal(grid[3], f(30 / (dz ? 25 : 2)));
    if (!dx || !dz) assert.ok(!visit(slabs, 1.2 * dz, 1.2 * dx).includes(0));
    for (let i = 0; i < 24; i++) {
      for (const sign of [-1, 1]) {
        const x = i * dx, z = i * dz;
        assert.ok(visit(slabs, x + sign, z).includes(i));
        assert.ok(visit(slabs, x, z + sign).includes(i));
      }
    }
  }
  let near = 0, visited = 0, walked = 0;
  for (let k = 0; k < 400; k++) {
    const n = Math.floor(rnd() * 25), span = [2, 12, 60, 0][k & 3], ox = (rnd() - .5) * 200, oz = (rnd() - .5) * 200;
    U.uRipActiveCount.value = n;
    const spanX = (k & 15) === 6 ? 2 : span, spanZ = (k & 15) === 14 ? 2 : span;
    for (let i = 0; i < n; i++) { U.uRip.value[i].set(f(ox + (rnd() - .5) * spanX), rnd() * 4, f(oz + (rnd() - .5) * spanZ), 0); U.uRipR.value[i] = (.6 + rnd() * 1.6) ** 2; }
    const slabs = U.uNativeRipSlabs.value;
    for (let q = 0; q < 200; q++) {
      const i = n ? Math.floor(rnd() * n) : 0, c = U.uRip.value[i], r = Math.sqrt(U.uRipR.value[i]), angle = rnd() * 6.2832;
      // half the samples sit on the very rim of a reach
      const x = f(q & 1 ? c.x + Math.cos(angle) * r : ox + (rnd() - .5) * (span + 6)), z = f(q & 1 ? c.z + Math.sin(angle) * r : oz + (rnd() - .5) * (span + 6));
      const rows = visit(slabs, x, z);
      assert.deepEqual(rows, [...rows].sort((a, b) => a - b), 'original order');
      assert.ok(rows.every(row => row < n));
      for (let j = 0; j < n; j++) {
        const p = U.uRip.value[j];
        if ((x - p.x) ** 2 + (z - p.z) ** 2 > U.uRipR.value[j]) continue;
        near++; assert.ok(rows.includes(j), `case ${k}/${q}: row ${j} is within reach`);
      }
      if ((k & 3) === 2) { visited += rows.length; walked += n; }
    }
  }
  assert.ok(near > 20000, `reach samples ${near}`);
  assert.ok(visited < walked * .15, `spread ripples visit ${visited} of ${walked} rows`);

  // A row without a finite reach (dead, or not packed yet) is offered to every fragment.
  U.uRipActiveCount.value = 24; U.uRipR.value[3] = 1e30;
  for (const [x, z] of [[0, 0], [-500, 900]]) assert.deepEqual(visit(U.uNativeRipSlabs.value, x, z), Array.from({ length: 24 }, (_, i) => i));
  U.uRip.value[2].x = NaN; U.uRipR.value[3] = 1;
  assert.equal(visit(U.uNativeRipSlabs.value, 0, 0).length, 24);
  U.uRipActiveCount.value = 0;
  assert.deepEqual(visit(U.uNativeRipSlabs.value, 0, 0), []);
  // Without packed rows the original loop stays.
  assert.equal(mods.specializeNativeInkRipples(original, { ...before, uRipActiveCount: { value: 24, packed: false } }), original);
});
