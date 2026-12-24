import * as nativeWork from '../runtime/native-work.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';

const read = (name) => fs.readFileSync(new URL('../runtime/' + name, import.meta.url), 'utf8');
const source = read('native-ink-chunks.mjs').replace(/^import .*;$/gm, '').replaceAll('export function ', 'function ').replace('export class ', 'class ');
const { NativeInkMesh, shareNativeInkCorners } = new Function('THREE', 'consumeNativeWork', 'consumeNativeWorkAsync',
  source + '\nreturn {NativeInkMesh,shareNativeInkCorners};')(THREE, nativeWork.consumeNativeWork, nativeWork.consumeNativeWorkAsync);

const FACES = 40, QUADS = 9;
/** Charts of quads, the layout nativeInkGeometry emits: corners repeat inside a chart, never across charts. */
function geometry(fragmented = false) {
  const triangles = FACES * QUADS * 2, n = triangles * 3;
  const a = { position: new Float32Array(n * 3), normal: new Float32Array(n * 3), paintUv: new Float32Array(n * 2), nativeWall: new Uint8Array(n), nativeDetailPlane: new Uint16Array(n) };
  let v = 0;
  for (let f = 0; f < FACES; f++) for (let q = 0; q < QUADS; q++) for (const [dx, dz] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
    const x = (fragmented ? (q % 2) * 30 : f % 8 * 3 + q) + dx, z = Math.floor(f / 8) * 4 + dz;
    a.position.set([x, 0, z], v * 3); a.normal.set([0, f % 2 ? 1 : -1, 0], v * 3);
    a.paintUv.set([(f * 20 + q + dx) / 1000, dz / 1000], v * 2); a.nativeWall[v] = f % 2; a.nativeDetailPlane[v] = f; v++;
  }
  const g = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['paintUv', 2], ['nativeWall', 1], ['nativeDetailPlane', 1]]) g.setAttribute(name, new THREE.BufferAttribute(a[name], size));
  return g;
}
function paintable(mesh) {
  mesh.updateMatrixWorld();
  mesh._facePainted = new Uint8Array(FACES); mesh._paintedFaceWords = new Uint32Array(Math.ceil(FACES / 32));
  mesh._faceStart = Uint32Array.from({ length: FACES + 1 }, (_, i) => i * QUADS * 2);
  return mesh;
}
/** Bytes the GPU reads for the current draw, corner by corner. */
function drawn(mesh, gpuIndex = mesh.geometry.index.array) {
  const g = mesh.geometry, count = g.drawRange.count, out = {};
  for (const [name, a] of Object.entries(g.attributes)) {
    const s = a.itemSize, array = new a.array.constructor(count * s);
    for (let i = 0; i < count; i++) for (let k = 0; k < s; k++) array[i * s + k] = a.array[gpuIndex[i] * s + k];
    out[name] = Buffer.from(array.buffer).toString('hex');
  }
  return out;
}
const size = (g) => Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, 0);

test('every distinct vertex is stored once and every source corner still reads its own bytes', () => {
  const plain = geometry(), shared = geometry(), corners = shareNativeInkCorners(shared);
  const count = plain.attributes.position.count;
  assert.equal(corners.length, count);
  for (const [name, a] of Object.entries(plain.attributes)) {
    const b = shared.attributes[name], s = a.itemSize;
    for (let i = 0; i < count; i++) for (let k = 0; k < s; k++) assert.ok(Object.is(a.array[i * s + k], b.array[corners[i] * s + k]), name);
  }
  assert.equal(shared.attributes.position.count, FACES * QUADS * 4 - FACES * (QUADS - 1) * 2, 'corners repeat only inside a chart');
  assert.ok(size(shared) < size(plain) / 2);
  // -0 and +0, and one different material byte, are different vertices.
  const odd = geometry(); odd.attributes.position.array[1] = -0; odd.attributes.nativeWall.array[1] = 7;
  assert.equal(shareNativeInkCorners(odd).length, count);
  assert.equal(odd.attributes.position.count, shared.attributes.position.count + 2);
  const unique = new THREE.BufferGeometry(); unique.setAttribute('position', new THREE.BufferAttribute(Float32Array.from({ length: 9 }, (_, i) => i), 3));
  assert.equal(shareNativeInkCorners(unique), null);
});

for (const fragmented of [false, true]) test(`selection draws the same corners in the same order (${fragmented ? 'fragmented' : 'contiguous'} tiles)`, async () => {
  const make = async (shareCorners) => paintable(await NativeInkMesh.create(geometry(fragmented), new THREE.MeshBasicMaterial(), 16, { shareCorners }));
  const plain = await make(false), shared = await make(true);
  assert.ok(shared.geometry.attributes.position.count < plain.geometry.attributes.position.count);
  assert.deepEqual(shared.chunks.map((c) => c.boundingBox), plain.chunks.map((c) => c.boundingBox));
  const camera = new THREE.OrthographicCamera(-10, 10, 40, -40, .1, 300);
  let gpu = null, version = -1;
  for (let frame = 0; frame < 400; frame++) {
    for (const m of [plain, shared]) {
      if (frame % 31 === 0) { m._facePainted.fill(0); m._paintedFaceWords.fill(0); }
      if (frame % 7 === 0) m.faceCulling = !m.faceCulling;
      const face = frame * 7 % FACES; m._facePainted[face] = 1; m._paintedFaceWords[face >>> 5] |= 1 << (face & 31); m._faceDirty = true;
      camera.position.set([0, 25, 1000][Math.floor(frame / 4) % 3], 50, 10); camera.lookAt(camera.position.x, 0, 10); camera.updateMatrixWorld();
      if (frame % 50 === 9) { camera.left = -100; camera.right = 100; } else { camera.left = -10; camera.right = 10; }
      camera.updateProjectionMatrix();
      m.selectVisible(camera);
    }
    assert.equal(shared.geometry.drawRange.count, plain.geometry.drawRange.count);
    // Replay the partial uploads the renderer would do.
    const index = shared.geometry.index;
    if (!gpu) gpu = index.array.slice();
    else if (index.version !== version) for (const r of index.updateRanges.length ? index.updateRanges : [{ start: 0, count: index.array.length }]) gpu.set(index.array.subarray(r.start, r.start + r.count), r.start);
    index.clearUpdateRanges(); version = index.version;
    assert.deepEqual(drawn(shared, gpu), drawn(plain));
  }
  // A quality change replaces the geometry through the setter.
  for (const m of [plain, shared]) { m.geometry.dispose(); m.geometry = geometry(fragmented); paintable(m); m.faceCulling = false; m.selectVisible(camera); }
  assert.ok(shared.geometry.attributes.position.count < plain.geometry.attributes.position.count);
  assert.deepEqual(drawn(shared), drawn(plain));
  for (const m of [plain, shared]) m.dispose();
});

test('the stage ink mesh asks for shared corners', () => {
  assert.equal(read('native-world.mjs').split('{willBindPaint:true,shareCorners:true}').length, 3);
});
