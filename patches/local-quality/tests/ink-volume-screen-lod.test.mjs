import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { SCREEN_CELLS, CELLS_PER_PIXEL, clusterInkMesh, screenLodEnabled } from '../ink-volume/lod.mjs';
import { DEFAULT_INK_VOLUME_URLS, decodeVolumeBinary, unpackVolumes } from '../ink-volume/pack.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

// Map the runtime's bare 'three' import to the vendored build.
const THREE_URL = new URL('../../../inkwave-public/vendor/three/build/three.module.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export async function resolve(specifier, context, nextResolve) {
  return specifier === 'three' ? { url: ${JSON.stringify(THREE_URL)}, shortCircuit: true } : nextResolve(specifier, context);
}`)}`);
const { InkVolumes } = await import('../ink-volume/runtime.mjs');

async function shipped(name) {
  const url = DEFAULT_INK_VOLUME_URLS[name], manifest = JSON.parse(fs.readFileSync(new URL(url)));
  return unpackVolumes(manifest, await decodeVolumeBinary(manifest, fs.readFileSync(new URL(manifest.binary, url))));
}
const roller = await shipped('roller');
const light = { sunDir: new THREE.Vector3(0, 1, 0), sunCol: new THREE.Color(1, 1, 1), sky: new THREE.Color(1, 1, 1), ground: new THREE.Color(.2, .2, .2) };
const drawn = d => ((d.opaqueIndices || d.indices).length + (d.fringeIndices || d.indices).length) / 3;
// Coverage seen from the front, weighted by the artwork's alpha, at the tallest size the screen level serves.
function coverage(d, pattern, rgba) {
  const scale = SCREEN_CELLS / CELLS_PER_PIXEL * 4, N = Math.ceil(scale * 1.3), P = d.positions, U = d.uvs, cover = new Float32Array(N * N);
  for (const I of new Set([d.opaqueIndices || d.indices, d.fringeIndices || d.indices])) for (let i = 0; i < I.length; i += 3) {
    const [a, b, c] = [I[i], I[i + 1], I[i + 2]].map(k => [(P[k * 3] + .65) * scale, (P[k * 3 + 1] + .65) * scale, U[k * 2], U[k * 2 + 1]]);
    const D = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (!(D > 0)) continue;
    for (let y = Math.floor(Math.min(a[1], b[1], c[1])); y <= Math.max(a[1], b[1], c[1]); y++) for (let x = Math.floor(Math.min(a[0], b[0], c[0])); x <= Math.max(a[0], b[0], c[0]); x++) {
      const X = x + .5 - a[0], Y = y + .5 - a[1], w1 = (X * (c[1] - a[1]) - Y * (c[0] - a[0])) / D, w2 = ((b[0] - a[0]) * Y - (b[1] - a[1]) * X) / D;
      if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
      const u = a[2] + w1 * (b[2] - a[2]) + w2 * (c[2] - a[2]), v = a[3] + w1 * (b[3] - a[3]) + w2 * (c[3] - a[3]);
      const sx = Math.min(pattern.width - 1, Math.max(0, Math.floor(u * pattern.width))), sy = Math.min(pattern.height - 1, Math.max(0, Math.floor((1 - v) * pattern.height)));
      cover[y * N + x] = Math.max(cover[y * N + x], rgba[(sy * pattern.width + sx) * 4 + 3] / 255);
    }
  }
  return cover.reduce((sum, x) => sum + x, 0);
}

test('the screen level of the shipped roller art keeps its shape, artwork and covered area', () => {
  for (const pattern of roller.patterns) for (const frame of pattern.frames) {
    const source = frame.levels.at(-1), data = clusterInkMesh(source), count = data.positions.length / 3;
    assert(drawn(data) < drawn(source) * .6, 'far fewer triangles');
    for (const x of data.positions) assert(Number.isFinite(x));
    for (const x of data.uvs) assert(x >= 0 && x <= 1);
    for (let i = 0; i < count; i++) assert(Math.abs(Math.hypot(...data.normals.subarray(i * 3, i * 3 + 3)) / (data.normals instanceof Int16Array ? 32767 : 1) - 1) < .001);
    for (const x of data.indices) assert(x < count);
    // The artwork stays registered: x/y and the source UV keep one affine relation.
    for (let i = 0; i < count; i++) {
      assert(Math.abs(data.positions[i * 3 + 1] - (data.uvs[i * 2 + 1] - .5)) < 2 / SCREEN_CELLS);
      assert(Math.abs(data.positions[i * 3] - (data.uvs[i * 2] - .5) * pattern.width / pattern.height) < 2 / SCREEN_CELLS);
    }
    const ratio = coverage(data, pattern, frame.rgba) / coverage(source, pattern, frame.rgba);
    assert(ratio > .985 && ratio < 1.015, 'ink is as easy to see: ' + ratio);
  }
});

test('meshes that would not halve keep the packed level', () => {
  const small = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), uvs: new Float32Array([0, 0, 1, 0, 0, 1]), indices: new Uint16Array([0, 1, 2]) };
  assert.equal(clusterInkMesh(small), null);
});

function rig(search) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { value: { search }, configurable: true });
  try {
    const volumes = new InkVolumes(new THREE.Group(), light, { capacity: 16 });
    volumes.register('roller', roller);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, .1, 100); camera.updateMatrixWorld();
    volumes.pixelHeight = 658;
    const submit = (distances, x = 0) => {
      volumes.begin(camera);
      const ok = distances.map(z => volumes.submit('roller', { age: 0, owner: { color: new THREE.Color(1, 0, 0) }, pos: new THREE.Vector3(x, 0, -z), vel: new THREE.Vector3(0, 0, -1) }, 1));
      volumes.end();
      return { ok, tris: volumes.activeBatches.map(b => b.triangles), names: volumes.activeBatches.map(b => +b.mesh.name.split(':').at(-1)) };
    };
    return { volumes, camera, submit };
  } finally { if (had) Object.defineProperty(globalThis, 'location', had); else delete globalThis.location; }
}

test('the level follows the height on screen, not the distance alone', () => {
  const { volumes, camera, submit } = rig('');
  assert.deepEqual(submit([3]).names, [0], 'close: packed near level');
  assert.deepEqual(submit([14]).names, [2], 'medium: screen level');
  assert.deepEqual(submit([40]).names, [2], 'small: screen level');
  volumes.pixelHeight = 658 * 6;
  assert.deepEqual(submit([14]).names, [0], 'more pixels need the full shape');
  assert.deepEqual(submit([40]).names, [1], 'and the packed far level');
  volumes.pixelHeight = 658; camera.zoom = 6; camera.updateProjectionMatrix();
  assert.deepEqual(submit([14]).names, [0], 'so does a zoomed view');
  volumes.pixelHeight = 0; camera.zoom = 1; camera.updateProjectionMatrix();
  assert.deepEqual(submit([40]).names, [1], 'unknown drawing size keeps the packed levels');
  assert(CELLS_PER_PIXEL >= 1);
});

test('turning the view does not change the level: size follows view depth', () => {
  const { submit } = rig(''), centred = z => submit([z]).names[0];
  assert.equal(centred(9), 0); assert.equal(centred(14), 2);
  assert.deepEqual(submit([9], 8.4).names, [0], 'at the edge a drop is as tall as in the centre');
  assert.deepEqual(submit([14], 12).names, [2]);
});

test('the crowd budget decides from the packed levels as before', () => {
  const after = rig(''), before = rig('?nativePerfDisable=ink-volume-lod');
  assert.equal(after.volumes.screenLod, true); assert.equal(before.volumes.screenLod, false);
  const crowd = Array.from({ length: 16 }, (_, i) => 10 + i);
  for (const r of [after, before]) r.volumes.triangleBudget = 200000;
  const a = after.submit(crowd), b = before.submit(crowd);
  assert(a.ok.includes(false)); assert.deepEqual(a.ok, b.ok);
  assert.equal(after.volumes.metrics.triangles, before.volumes.metrics.triangles);
  assert(before.volumes.activeBatches.every(x => x.mesh.name.match(/:[01]$/)));
  assert.equal(before.volumes.assets.get('roller').batches.length, 64, 'the switch also builds nothing extra');
  for (const r of [after, before]) { r.volumes.dispose(); assert.equal(r.volumes.metrics.bytes, 0); }
});

test('the switch is read by exact name and the renderer gives the drawing height', () => {
  assert.equal(screenLodEnabled(), true);
  const source = fs.readFileSync(new URL('../../../inkwave-public/src/game/weapons.js', import.meta.url), 'utf8');
  const composed = String(adaptBuildSource('src/game/weapons.js', source));
  assert.match(composed, /volumes\.pixelHeight = G\.renderer\?\.domElement\?\.height \|\| 0;\n\s*volumes\?\.begin\(G\.camera\)/);
});
