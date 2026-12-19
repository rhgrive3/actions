import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import * as nativeWork from '../runtime/native-work.mjs';

const RUNTIME_DIR = fileURLToPath(new URL('../runtime/', import.meta.url));
const WORLD_DIR = fileURLToPath(new URL('../../../inkwave-public/src/world/', import.meta.url));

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
    } else if (specifier.startsWith('.')) {
      absPath = path.resolve(path.dirname(parentPath), specifier);
    } else {
      throw new Error(`Unexpected import ${specifier} from ${parentPath}`);
    }
    if (cache.has(absPath)) return cache.get(absPath);
    const mod = new vm.SourceTextModule(fs.readFileSync(absPath, 'utf8'), { context, identifier: absPath });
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

test('Lane 4: nativeInkMaterial disables alphaToCoverage, skips unpainted substrate, uses gNativeNormalOnly, and drops redundant iwPaintSample when detail is active', async () => {
  const { nativeInkMaterial, specializeNativeInkSurface, createLevelMaterial } = await loadModules({ withDetail: true });
  const renderer = {
    getContext: () => ({}),
    initRenderTarget() {},
    getRenderTarget: () => null,
    setRenderTarget() {},
    getClearColor: c => c.set(0),
    getClearAlpha: () => 1,
    setClearColor() {},
    getViewport: o => o.set(0, 0, 256, 256),
    getScissor: o => o.set(0, 0, 256, 256),
    setViewport() {},
    setScissor() {},
    getScissorTest: () => false,
    setScissorTest() {},
    clear() {},
    render() {},
    autoClear: true,
  };
  const paint = {
    level: { native: true, faces: [], data: { triangles: new Float32Array() } },
    renderer,
    size: 256,
    ppm: 10,
    texture: new THREE.Texture(),
    mat: new THREE.ShaderMaterial(),
    _pushQuad() {},
    clear() {},
  };
  const mat = nativeInkMaterial(paint, new THREE.Texture());
  assert.equal(mat.alphaToCoverage, false, 'transparent ink overlay must explicitly disable alphaToCoverage');
  assert.equal(mat.transparent, true);
  assert.equal(mat.depthWrite, false);

  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.physical.vertexShader,
    fragmentShader: THREE.ShaderLib.physical.fragmentShader,
  };
  mat.onBeforeCompile(shader);
  const s = shader.fragmentShader;

  // Unpainted-region early skip around substrate evaluation
  assert.match(s, /if\(amt>0\.002\|\|l2\.a>0\.002\)\{/);
  // Wall full-coverage normal-only fetch optimization
  assert.match(s, /bool gNativeNormalOnly=false;/);
  assert.match(s, /gNativeNormalOnly = gInk >= 1\.0 && int\(tl\.z\) != TEXLIB_HEX;/);
  assert.match(s, /a = gNativeNormalOnly \? vec4\(0\.0\) : textureGrad\(tA,/);
  assert.match(s, /o = gNativeNormalOnly \? vec4\(1\.0, 0\.8, 0\.0, 0\.5\) : textureGrad\(tO,/);

  // Redundant iwPaintSample before #include <opaque_fragment> is removed
  const opaqueIdx = s.indexOf('#include <opaque_fragment>');
  const tailSlice = s.slice(Math.max(0, opaqueIdx - 200), opaqueIdx);
  assert.doesNotMatch(tailSlice, /iwPaintSample/, 'redundant iwPaintSample before opaque_fragment must be removed');
  assert.match(tailSlice, /diffuseColor\.a \*= gInk;/);

  // Direct unit check on specializeNativeInkSurface
  const raw = createLevelMaterial(paint.texture, paint.size, new THREE.Texture(), { paint, nativeInkOverlay: true });
  const rawShader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  raw.onBeforeCompile(rawShader);
  const spec = specializeNativeInkSurface(rawShader.fragmentShader);
  assert.ok(spec.includes('if(amt>0.002||l2.a>0.002){'));
  assert.ok(spec.includes('gNativeNormalOnly = gInk >= 1.0 && int(tl.z) != TEXLIB_HEX;'));

  paint.nativeDetail?.dispose?.();
  mat.dispose();
  raw.dispose();
});

test('Lane 6: background receiveShadow uses 3-theme oblique shadow frustums + 1m pad and keeps oblique-frustum objects', async () => {
  const { nativeDisplay } = await loadModules();
  const makeBoxVerts = (x0, y0, z0, x1, y1, z1) => [
    x0, y0, z0, 0, 1, 0, 0, 0,
    x1, y0, z0, 0, 1, 0, 1, 0,
    x0, y1, z1, 0, 1, 0, 0, 1,
  ];
  const verts = new Float32Array([
    // 0: Oblique-frustum background object: outside bounds +/- 6m (x=-45, z=-35), but inside sunset oblique frustum
    ...makeBoxVerts(-45, 5, -35, -43, 7, -33),
    // 1: Far-away background object: outside all 3 themes' oblique shadow frustums (+1m pad)
    ...makeBoxVerts(250, 0, 250, 252, 2, 252),
    // 2: Non-background object far away: must still keep receiveShadow = true
    ...makeBoxVerts(250, 0, 250, 252, 2, 252),
  ]);
  const indices = new Uint32Array([0, 1, 2, 0, 1, 2, 0, 1, 2]);
  const manifest = {
    sourceMode: 'browser-direct',
    bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
    materials: { bgMat: { tint: '#888888' } },
    objects: [
      { name: 'FldBG_ObliqueIn', active: true, background: true, collidable: false, material: 'bgMat', vo: 0, vc: 3, io: 0, ic: 3, bounds: [[-45, 5, -35], [-43, 7, -33]] },
      { name: 'FldBG_FarOut', active: true, background: true, collidable: false, material: 'bgMat', vo: 3, vc: 3, io: 3, ic: 3, bounds: [[250, 0, 250], [252, 2, 252]] },
      { name: 'Fld_FarPlayable', active: true, background: false, collidable: true, material: 'bgMat', vo: 6, vc: 3, io: 6, ic: 3, bounds: [[250, 0, 250], [252, 2, 252]] },
    ],
  };
  const display = nativeDisplay({ manifest, vertices: verts, indices }, new Map(), 'balanced');
  const byName = Object.fromEntries(display.group.children.map(m => [m.name, m]));
  assert.equal(byName.FldBG_ObliqueIn.receiveShadow, true, 'background object inside oblique sun frustum must keep receiveShadow=true');
  assert.equal(byName.FldBG_FarOut.receiveShadow, false, 'background object outside all 3 theme frustums must disable receiveShadow');
  assert.equal(byName.Fld_FarPlayable.receiveShadow, true, 'non-background object must keep receiveShadow=true');
  assert.equal(display.group.children.length, 3, 'different receiveShadow values must never batch together');
  display.dispose();
});

test('Lane 7 (render): 2-hit camera slots (max 4), static shadow fullIndex + lazy shadowSlot, and g.dispose() cleanup', async () => {
  const { installNativeDisplayCulling } = await loadModules();
  const positions = [];
  for (const x of [-100, 0, 100]) positions.push(x - 1, -1, -10, x + 1, -1, -10, x, 1, -10);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(Array.from({ length: 9 }, (_, i) => i));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
  const culler = installNativeDisplayCulling(mesh, 16, 1);

  const mkCam = x => {
    const c = new THREE.PerspectiveCamera(50, 1, 0.1, 60);
    c.position.set(x, 0, 0);
    c.lookAt(x, 0, -10);
    c.updateMatrixWorld();
    return c;
  };
  const renderer = { isWebGLRenderer: true };
  const camA = mkCam(0), camB = mkCam(100), shadowCam = mkCam(-100);

  const primaryIdx = g.index;
  mesh.onBeforeRender(renderer, null, camA);
  assert.equal(g.index, primaryIdx);
  const firstVersion = primaryIdx.version;
  const firstRanges = Array.from(primaryIdx.updateRanges, range => [range.start, range.count]);
  mesh.onBeforeRender(renderer, null, camA);
  const slotAIdx = g.index;
  assert.equal(slotAIdx, primaryIdx, 'stable main camera keeps its first BufferAttribute');
  assert.equal(slotAIdx.version, firstVersion);
  assert.deepEqual(Array.from(slotAIdx.updateRanges, range => [range.start, range.count]), firstRanges, 'promotion preserves pending uploads');
  assert.deepEqual([...slotAIdx.array.slice(0, g.drawRange.count)], [3, 4, 5]);

  mesh.onBeforeRender(renderer, null, camB);
  const slotBIdx = g.index;
  assert.notEqual(slotBIdx, slotAIdx);
  mesh.onBeforeRender(renderer, null, camB);
  assert.equal(g.index, slotBIdx, 'secondary camera also promotes without a new full index');
  assert.deepEqual([...slotBIdx.array.slice(0, g.drawRange.count)], [6, 7, 8]);

  // Alternating stationary camA <-> camB causes 0 bufferSubData updates
  slotAIdx.clearUpdateRanges();
  slotBIdx.clearUpdateRanges();
  const verA = slotAIdx.version, verB = slotBIdx.version;
  for (let i = 0; i < 6; i++) {
    mesh.onBeforeRender(renderer, null, camA);
    assert.equal(g.index, slotAIdx);
    assert.equal(slotAIdx.version, verA);
    assert.equal(slotAIdx.updateRanges.length, 0);
    mesh.onBeforeRender(renderer, null, camB);
    assert.equal(g.index, slotBIdx);
    assert.equal(slotBIdx.version, verB);
    assert.equal(slotBIdx.updateRanges.length, 0);
  }

  // Shadow pass: 1st hit uses static fullIndex (all 9 indices, 0 dynamic writes);
  // 2nd hit with stationary shadowCam lazily creates shadowSlot.
  mesh.onBeforeShadow(renderer, mesh, camA, shadowCam);
  const fullIdx = g.index;
  assert.equal(g.drawRange.count, Infinity);
  assert.equal(fullIdx.usage, THREE.StaticDrawUsage);
  mesh.onBeforeShadow(renderer, mesh, camA, shadowCam);
  const shadowSlotIdx = g.index;
  assert.notEqual(shadowSlotIdx, fullIdx);
  assert.equal(g.drawRange.count, 3);

  // Max 4 camera slots cap
  const extraCams = [mkCam(-100), mkCam(0), mkCam(100), mkCam(-100)];
  const extraIndices = extraCams.map(c => {
    mesh.onBeforeRender(renderer, null, c);
    const first = g.index;
    mesh.onBeforeRender(renderer, null, c);
    assert.equal(g.index, first);
    return first;
  });
  assert.equal(new Set([slotAIdx, slotBIdx, ...extraIndices]).size, 5);
  assert.equal(extraIndices[2], extraIndices[3], 'fifth and sixth cameras reuse the one overflow slot');
  assert.notEqual(extraIndices[2], slotAIdx, 'an overflow camera cannot overwrite the steady main view');
  mesh.onBeforeRender(null, null, camA);
  assert.equal(g.index, slotAIdx, 'diagnostic selection of known camera requires no new buffer');
  assert.deepEqual([...slotAIdx.array.slice(0, g.drawRange.count)], [3, 4, 5]);

  // g.dispose() must expose every sub-buffer in attributes during dispose event so WebGLAttributes frees all of them
  const disposedAttrs = new Set();
  g.addEventListener('dispose', () => {
    if (g.index) disposedAttrs.add(g.index);
    for (const k in g.attributes) disposedAttrs.add(g.attributes[k]);
  });
  culler.dispose();
  g.dispose();
  for (const attr of [slotAIdx, slotBIdx, fullIdx, shadowSlotIdx, ...extraIndices]) {
    assert.ok(disposedAttrs.has(attr), 'g.dispose() must include every sub-buffer for WebGL cleanup');
  }
  mesh.material.dispose();
});

test('Lane 7 (ink-chunks): fallback path uses writeIdentityDiff and _identityIntact to eliminate redundant uploads', async () => {
  const { NativeInkMesh } = await loadModules();
  const pos = new Float32Array([
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    100, 0, 0, 101, 0, 0, 100, 1, 0,
  ]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mesh = new NativeInkMesh(g, new THREE.MeshBasicMaterial());
  mesh.updateMatrixWorld();

  const wide = new THREE.OrthographicCamera(-200, 200, 200, -200, 0.1, 300);
  wide.position.set(0, 50, 50); wide.lookAt(0, 0, 0); wide.updateMatrixWorld();

  const right = new THREE.OrthographicCamera(80, 120, 20, -20, 0.1, 300);
  right.position.set(0, 50, 50); right.lookAt(0, 0, 0); right.updateMatrixWorld();

  // First full view builds identity and marks _identityIntact = true
  assert.equal(mesh.selectVisible(wide), 2);
  assert.equal(mesh._identityIntact, true);
  g.index.clearUpdateRanges();

  // Switch to right tile: writes [3,4,5] at index 0..2 -> dirty range [0, 3)
  assert.equal(mesh.selectVisible(right), 1);
  assert.equal(mesh._identityIntact, false);
  assert.equal(g.index.updateRanges[0].start, 0);
  assert.equal(g.index.updateRanges[0].count, 3);
  g.index.clearUpdateRanges();

  // Return to full view: only [0, 3) differs from identity; [3, 6) is already intact!
  assert.equal(mesh.selectVisible(wide), 2);
  assert.equal(mesh._identityIntact, true);
  assert.equal(g.index.updateRanges.length, 1);
  assert.equal(g.index.updateRanges[0].start, 0);
  assert.equal(g.index.updateRanges[0].count, 3, 'writeIdentityDiff must upload only changed prefix');

  mesh.dispose();
  mesh.material.dispose();
});

test('Lane 8: material program grouping, Safe Static Batching with receiveShadow key, 16-bit limit, DoubleSide, and glass 2-pass', async () => {
  const { nativeDisplay, nativeMaterialProgramSignature } = await loadModules();
  assert.equal(typeof nativeMaterialProgramSignature, 'function');

  const tri = (ox, oy, oz) => [
    ox, oy, oz, 0, 1, 0, 0, 0,
    ox + 1, oy, oz, 0, 1, 0, 1, 0,
    ox, oy + 1, oz, 0, 1, 0, 0, 1,
  ];
  const verts = new Float32Array([
    ...tri(0, 0, 0),
    ...tri(2, 0, 0),
    ...tri(250, 0, 250),
    ...tri(0, 0, 2),
  ]);
  const indices = new Uint32Array([0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2]);
  const manifest = {
    sourceMode: 'browser-direct',
    bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
    materials: {
      concrete: { tint: '#cccccc' },
      glassMat: { tint: '#88ccff' },
    },
    objects: [
      { name: 'StaticA', active: true, collidable: true, material: 'concrete', vo: 0, vc: 3, io: 0, ic: 3, bounds: [[0, 0, 0], [1, 1, 0]] },
      { name: 'StaticB', active: true, collidable: true, material: 'concrete', vo: 3, vc: 3, io: 3, ic: 3, bounds: [[2, 0, 0], [3, 1, 0]] },
      { name: 'FldBG_Far', active: true, background: true, collidable: true, material: 'concrete', vo: 6, vc: 3, io: 6, ic: 3, bounds: [[250, 0, 250], [251, 1, 250]] },
      { name: 'GlassPane', active: true, glass: true, collidable: true, material: 'glassMat', vo: 9, vc: 3, io: 9, ic: 3, bounds: [[0, 0, 2], [1, 1, 2]] },
    ],
  };
  const display = nativeDisplay({ manifest, vertices: verts, indices }, new Map(), 'high');
  assert.equal(display.group.children.length, 3, 'StaticA + StaticB batch into 1; FldBG_Far (receiveShadow=false) and GlassPane stay separate');

  const [batched, bgMesh, glassMesh] = display.group.children;
  assert.equal(batched.receiveShadow, true);
  assert.equal(batched.geometry.index.count, 6);
  assert.equal(batched.material.side, THREE.DoubleSide);
  assert.equal(bgMesh.receiveShadow, false);
  assert.equal(bgMesh.material.side, THREE.DoubleSide);
  assert.equal(glassMesh.material.transparent, true);
  assert.equal(glassMesh.material.depthWrite, false);
  assert.equal(glassMesh.material.side, THREE.DoubleSide);

  // Verify 16-bit vertex limit (< 65535) splits large batches safely
  const vCount = 40000;
  const bigVerts = new Float32Array(vCount * 2 * 8);
  const bigIdx = new Uint32Array([0, 1, 2, 0, 1, 2]);
  const bigManifest = {
    materials: { concrete: {} },
    objects: [
      { name: 'Big1', active: true, collidable: true, material: 'concrete', vo: 0, vc: vCount, io: 0, ic: 3 },
      { name: 'Big2', active: true, collidable: true, material: 'concrete', vo: vCount, vc: vCount, io: 3, ic: 3 },
    ],
  };
  const bigDisplay = nativeDisplay({ manifest: bigManifest, vertices: bigVerts, indices: bigIdx }, new Map(), 'balanced');
  assert.equal(bigDisplay.group.children.length, 2, 'batches must split to stay strictly < 65535 vertices');

  bigDisplay.dispose();
  display.dispose();
});

test('Lane 4 (GLSL order): gNativeNormalOnly is declared before void texlib_tap in real texlib.js source', async () => {
  const { specializeNativeInkSurface } = await loadModules();
  const texlibSrc = fs.readFileSync(new URL('../../../inkwave-public/src/world/texlib.js', import.meta.url), 'utf8');
  const tapIdx = texlibSrc.indexOf('void texlib_tap(');
  const sampleIdx = texlibSrc.indexOf('TexlibSample texlibSample(', tapIdx);
  assert.ok(tapIdx > 0 && sampleIdx > tapIdx, 'real texlib.js defines texlib_tap before texlibSample');
  const texlibSnippet = texlibSrc.slice(tapIdx, sampleIdx + 240);
  const fragment = [
    texlibSnippet,
    '  float big = fbm(vWPos.xz);',
    '#ifdef USE_TEXLIB',
    '  {',
    '    vec2 tuv = vWPos.xz;',
    '    TexlibSample ts = texlibSample(tA, tN, tO, tuv, tl.x, int(tl.z), 0);',
    '    ts.normal = vec3(ts.normal.x, ts.normal.y, ts.normal.z);',
    '  }',
    '#endif',
    '  // ---- wet ink',
    '    float halo = smoothstep(0.0, 1.0, gInk);',
  ].join('\n');
  const out = specializeNativeInkSurface(fragment);
  const declPos = out.indexOf('bool gNativeNormalOnly=false;');
  const tapPos = out.indexOf('void texlib_tap(');
  const usePos = out.indexOf('gNativeNormalOnly ? vec4(0.0)');
  assert.ok(declPos >= 0 && tapPos > declPos && usePos > tapPos, 'bool gNativeNormalOnly=false; must be declared before void texlib_tap(');
});

test('GPU #1 & #5: reuseLighting and vertexPageMask default ON and respect ?nativePerfDisable=lighting and ?nativeInkPageMask=0', async () => {
  const mkPaint = () => {
    const renderer = {
      getContext: () => ({}), initRenderTarget() {}, getRenderTarget: () => null, setRenderTarget() {},
      getClearColor: c => c.set(0), getClearAlpha: () => 1, setClearColor() {},
      getViewport: o => o.set(0, 0, 256, 256), getScissor: o => o.set(0, 0, 256, 256),
      setViewport() {}, setScissor() {}, getScissorTest: () => false, setScissorTest() {},
      clear() {}, render() {}, autoClear: true,
    };
    return {
      level: { native: true, faces: [], data: { triangles: new Float32Array() } },
      renderer, size: 256, ppm: 10, texture: new THREE.Texture(),
      mat: new THREE.ShaderMaterial(), _pushQuad() {}, _emitGrowth() {}, clear() {}, flush() {}, dispose() {},
    };
  };

  const defMods = await loadModules({ withDetail: true, search: '' });
  const defPaint = mkPaint();
  const defMat = defMods.nativeInkMaterial(defPaint, new THREE.Texture());
  assert.equal(defMat.userData.nativeLightingReuse, true, 'reuseLighting must default ON');
  assert.equal(defPaint.nativeDetail.vertexPageMask, true, 'vertexPageMask must default ON');
  assert.match(defMat.customProgramCacheKey(), /-reuse-lighting/);
  assert.match(defMat.customProgramCacheKey(), /-page-mask/);
  defPaint.nativeDetail?.dispose?.();
  defMat.dispose();

  const offMods = await loadModules({ withDetail: true, search: '?nativePerfDisable=lighting&nativeInkPageMask=0' });
  const offPaint = mkPaint();
  const offMat = offMods.nativeInkMaterial(offPaint, new THREE.Texture());
  assert.equal(offMat.userData.nativeLightingReuse, false, '?nativePerfDisable=lighting must disable reuseLighting');
  assert.equal(offPaint.nativeDetail.vertexPageMask, false, '?nativeInkPageMask=0 must disable vertexPageMask');
  assert.doesNotMatch(offMat.customProgramCacheKey(), /-reuse-lighting/);
  assert.doesNotMatch(offMat.customProgramCacheKey(), /-page-mask/);
  offPaint.nativeDetail?.dispose?.();
  offMat.dispose();
});
