import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { installNativeDrawRuns } from '../native-draw-runs.mjs';

// Three's side reduced to what the fast path relies on: a tracked vertex array,
// per-material properties and texture units. `log` is what really reaches GL.
function fixture() {
  const log = [], bound = { vao: null, units: {} }, queries = { n: 0 };
  const gl = {
    VERTEX_ARRAY_BINDING: 1, ELEMENT_ARRAY_BUFFER: 2, BUFFER_SIZE: 3, TEXTURE_2D: 4, TEXTURE0: 100, TRIANGLES: 5, UNSIGNED_SHORT: 6, UNSIGNED_INT: 7,
    bindVertexArray(v) { bound.vao = v; },
    getParameter: () => { queries.n++; return bound.vao; }, getBufferParameter: () => bound.vao.bytes,
    drawElements(mode, count, type, offset) { log.push({ fast: true, vao: bound.vao.name, map: bound.units[100], count, type, offset }); },
  };
  const program = { getUniforms: () => ({ map: { map: { cache: [0] } } }) };
  let tracked = null;
  const makeProperties = () => { const m = new WeakMap(); return { get(o) { let p = m.get(o); if (!p) m.set(o, p = {}); return p; } }; };
  const renderer = {
    properties: makeProperties(), info: { calls: 0, update() { this.calls++; } }, getContext: () => gl,
    state: { bindTexture(type, t, unit) { bound.units[unit] = t; }, setPolygonOffset(...a) { bound.offset = a; } },
    setRenderTarget() {}, body: null,
    renderBufferDirect(camera, scene, geometry, material) {
      assert.equal(bound.vao, tracked, 'Three meets the vertex array it believes is bound');
      const p = this.properties.get(material);
      Object.assign(p, { currentProgram: material.program || program, __version: material.version, lightsStateVersion: 1 });
      if (material.map) { const t = this.properties.get(material.map); t.__webglTexture ||= material.map.name; t.__version = material.map.version; bound.units[100] = t.__webglTexture; }
      tracked = bound.vao = geometry.vao; geometry.uploaded = geometry.index.version;
      log.push({ fast: false, vao: bound.vao.name, map: bound.units[100], count: geometry.index.count });
    },
    render() { this.body(); },
  };
  const group = new THREE.Group(); group.name = 'native-source-display';
  const mesh = (name, options = {}, width = 2) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    geometry.setIndex(new THREE.BufferAttribute(width === 4 ? new Uint32Array(6) : new Uint16Array(6), 1));
    geometry.vao = { name, bytes: 6 * width };
    const map = new THREE.Texture(); map.name = 'tex-' + name;
    const o = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map, ...options })); group.add(o); return o;
  };
  const camera = {}, scene = {};
  const frame = (...list) => { log.length = 0; renderer.body = () => { for (const o of list) renderer.renderBufferDirect(camera, scene, o.geometry, o.material, o, null); }; renderer.render(); return log.map(l => l.fast); };
  return { queries, renderer, mesh, frame, log, bound, group, restored: () => bound.vao === tracked, makeProperties, camera, scene };
}

test('equal neighbours only change textures and vertex array, with the same draws', () => {
  const f = fixture(), a = f.mesh('a'), b = f.mesh('b', {}, 4), c = f.mesh('c');
  const runs = installNativeDrawRuns(f.renderer);
  assert.equal(installNativeDrawRuns(f.renderer), runs);
  assert.deepEqual(f.frame(a, b, c), [false, false, false]);
  assert.deepEqual(f.frame(a, b, c), [false, true, true]);
  assert.deepEqual(f.log.map(l => [l.vao, l.map, l.count]), [['a', 'tex-a', 6], ['b', 'tex-b', 6], ['c', 'tex-c', 6]]);
  assert.deepEqual(f.log.map(l => l.type), [undefined, 7, 6]);
  assert.equal(f.renderer.info.calls, 2);
  assert(f.restored() && f.bound.units[100] === 'tex-a', 'the leader is bound again');
  Object.assign(b.material, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  assert.deepEqual(f.frame(a, b), [false, true]); assert.deepEqual(f.bound.offset, [true, -1, -2]);
  b.geometry.setDrawRange(3, Infinity); f.frame(a, b);
  assert.deepEqual([f.log[1].offset, f.log[1].count], [12, 3]);
});

test('every differing state, moved mesh, rewritten index or new texture takes the full path', () => {
  const cases = {
    roughness: b => { b.material.roughness = 0.1; }, color: b => { b.material.color.set(0x123456); },
    side: b => { b.material.side = THREE.DoubleSide; }, blending: b => { b.material.blending = THREE.AdditiveBlending; },
    program: (b, f) => { f.renderer.properties.get(b.material).currentProgram = {}; },
    lights: (b, f) => { f.renderer.properties.get(b.material).lightsStateVersion = 0; },
    needsUpdate: b => { b.material.needsUpdate = true; }, texture: b => { b.material.map.needsUpdate = true; },
    offset: b => { b.material.map.offset.x = 0.5; }, maps: b => { b.material.alphaMap = b.material.map; },
    matrix: b => { b.matrixWorld.makeTranslation(1, 0, 0); }, shadow: b => { b.receiveShadow = true; },
    index: b => { b.geometry.index.needsUpdate = true; }, newIndex: b => { b.geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(6), 1)); },
    transparent: b => { b.material.transparent = true; }, parent: (b) => { new THREE.Group().add(b); },
    override: (b, f) => { const own = b.material; b.material = new THREE.MeshStandardMaterial(); b.override = own; },
  };
  for (const [name, change] of Object.entries(cases)) {
    const f = fixture(), a = f.mesh('a'), b = f.mesh('b');
    installNativeDrawRuns(f.renderer); f.frame(a, b);
    assert.deepEqual(f.frame(a, b), [false, true], name + ' control');
    change(b, f);
    assert.deepEqual(f.frame(a, b), [false, false], name); assert(f.restored());
  }
});

test('a material edited after it was drawn no longer leads; other draws and targets end a run', () => {
  const f = fixture(), a = f.mesh('a'), b = f.mesh('b'), c = f.mesh('c');
  installNativeDrawRuns(f.renderer); f.frame(a, b, c);
  f.renderer.body = () => { const d = o => f.renderer.renderBufferDirect(f.camera, f.scene, o.geometry, o.material, o, null);
    f.log.length = 0; d(a); a.material.needsUpdate = true; d(b); d(c); f.renderer.setRenderTarget(null); assert(f.restored()); d(b); };
  f.renderer.render();
  assert.deepEqual(f.log.map(l => l.fast), [false, false, true, false]);
  const other = f.mesh('other'); f.group.remove(other); f.frame(a, b, c);
  assert.deepEqual(f.frame(a, b, other, c), [false, true, false, false]);
});

test('a restored context forgets its vertex arrays, and an exception still restores the leader', () => {
  const f = fixture(), a = f.mesh('a'), b = f.mesh('b');
  const runs = installNativeDrawRuns(f.renderer); f.frame(a, b); f.frame(a, b);
  f.renderer.properties = f.makeProperties();
  assert.deepEqual(f.frame(a, b), [false, false]); assert.deepEqual(f.frame(a, b), [false, true]);
  f.renderer.body = () => { for (const o of [a, b]) f.renderer.renderBufferDirect(f.camera, f.scene, o.geometry, o.material, o, null); throw Error('x'); };
  assert.throws(() => f.renderer.render(), /x/); assert(f.restored());
  runs.setEnabled(false); assert.deepEqual(f.frame(a, b), [false, false]);
});

test('a shadow draw with its own index and program keeps the display binding', () => {
  const f = fixture(), a = f.mesh('a'), b = f.mesh('b');
  installNativeDrawRuns(f.renderer);
  const display = b.geometry.index, shadow = new THREE.BufferAttribute(new Uint16Array(6), 1), vao = b.geometry.vao;
  const depth = new THREE.MeshDepthMaterial(); depth.program = { getUniforms: () => ({ map: {} }) };
  f.frame(a, b); const asked = f.queries.n;
  for (let i = 0; i < 3; i++) {
    b.geometry.setIndex(shadow); b.geometry.vao = { name: 'b-shadow', bytes: 12 };
    f.renderer.body = () => f.renderer.renderBufferDirect(f.camera, f.scene, b.geometry, depth, b, null); f.renderer.render();
    b.geometry.setIndex(display); b.geometry.vao = vao;
    assert.deepEqual(f.frame(a, b), [false, true]);
  }
  assert.equal(f.queries.n, asked, 'no more state queries');
});

test('materials with uniforms this path does not compare never join a run', () => {
  for (const key of ['envMap', 'lightMap', 'aoMap', 'bumpMap', 'displacementMap', 'metalnessMap']) {
    const f = fixture(), shared = new THREE.Texture(), a = f.mesh('a', { [key]: shared }), b = f.mesh('b', { [key]: shared });
    installNativeDrawRuns(f.renderer); f.frame(a, b);
    assert.deepEqual(f.frame(a, b), [false, false], key);
  }
  const f = fixture(), a = f.mesh('a'), b = f.mesh('b');
  for (const o of [a, b]) o.material = new THREE.MeshPhysicalMaterial({ map: o.material.map });
  installNativeDrawRuns(f.renderer); f.frame(a, b);
  assert.deepEqual(f.frame(a, b), [false, false]);
});

test('enabling again never reuses an index binding from before', () => {
  const f = fixture(), a = f.mesh('a'), b = f.mesh('b');
  const runs = installNativeDrawRuns(f.renderer); f.frame(a, b); assert.deepEqual(f.frame(a, b), [false, true]);
  runs.setEnabled(false); f.frame(a, b); runs.setEnabled(true);
  assert.deepEqual(f.frame(a, b), [false, false]); assert.deepEqual(f.frame(a, b), [false, true]); assert(f.restored());
});

test('each compared field alone, on the material or in what Three stored for it, ends the run', () => {
  const material = ['opacity', 'roughness', 'metalness', '_alphaTest', 'emissiveIntensity', 'envMapIntensity', 'envMap', 'lightMap', 'aoMap', 'bumpMap',
    'displacementMap', 'metalnessMap', 'side', 'transparent', 'blending', 'blendSrc', 'blendDst', 'blendEquation', 'blendSrcAlpha', 'blendDstAlpha',
    'blendEquationAlpha', 'blendAlpha', 'depthFunc', 'depthTest', 'depthWrite', 'colorWrite', 'alphaToCoverage', 'premultipliedAlpha', 'stencilWrite',
    'dithering', 'wireframe', 'fog', 'toneMapped', 'vertexColors', 'flatShading', 'clipShadows', 'clipIntersection', 'normalMapType',
    'map', 'alphaMap', 'normalMap', 'roughnessMap', 'emissiveMap'];
  const stored = ['lightsStateVersion', 'outputColorSpace', 'environment', 'envMap', 'fog', 'toneMapping', 'needsLights', 'numClippingPlanes',
    'numIntersection', 'lightProbeGrid', 'receiveShadow'];
  for (const [list, of] of [[material, (f, b) => b.material], [stored, (f, b) => f.renderer.properties.get(b.material)]]) for (const key of list) {
    const f = fixture(), a = f.mesh('a'), b = f.mesh('b');
    installNativeDrawRuns(f.renderer); f.frame(a, b);
    assert.deepEqual(f.frame(a, b), [false, true], key + ' control');
    const owner = of(f, b), value = owner[key];
    owner[key] = typeof value === 'boolean' ? !value : typeof value === 'number' ? value + 0.25 : value ? null : new THREE.Texture();
    assert.deepEqual(f.frame(a, b), [false, false], key); assert(f.restored());
  }
});
