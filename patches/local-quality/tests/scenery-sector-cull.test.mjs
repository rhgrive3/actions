import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadNative } from './prop-retention-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { parse } from '../../loading-cache/vendor/acorn.mjs';

const { THREE, G, SRC } = await loadNative(true);
const { installSectorCulling, installEnvironmentSectorCulling } = await import('../scenery-sector-cull.mjs');

// The production environment, built by its composed source. The constructor
// needs a renderer, so its mesh steps are replayed in the order it lists them.
async function environment() {
  let code = adaptBuildSource('src/world/environment.js', fs.readFileSync(SRC + 'src/world/environment.js', 'utf8'));
  const constructor = code.slice(code.indexOf('  constructor(renderer, scene'), code.indexOf('  _initUniforms() {'));
  const steps = [...constructor.matchAll(/^ {4}(this\._build(?:Sea|Scenery|Life)\(\);|installEnvironmentSectorCulling\(this\);)$/gm)].map((m) => m[1]);
  const names = [], edits = [];
  for (const node of parse(code, { ecmaVersion: 'latest', sourceType: 'module' }).body) {
    if (node.type === 'ImportDeclaration') {
      for (const s of node.specifiers) if (s.type === 'ImportSpecifier') names.push(s.local.name);
      edits.push([node.start, node.end]);
    } else if (node.type === 'ExportNamedDeclaration') edits.push([node.start, node.declaration?.start ?? node.end]);
  }
  for (const [start, end] of edits.reverse()) code = code.slice(0, start) + code.slice(end);
  const values = {
    ...(await import(pathToFileURL(SRC + 'src/world/render-bounds.js'))), ...(await import('../exact-vertex-share.mjs')),
    ...(await import('three/addons/utils/BufferGeometryUtils.js')), ...(await import(pathToFileURL(SRC + 'src/config.js'))),
    G, makeWaveData: () => new Uint8Array(256 * 256 * 4), installEnvironmentSectorCulling,
  };
  const build = new Function('THREE', ...names, `${code}\nreturn { Environment, replay(env) { (function () { ${steps.join('\n')} }).call(env); } };`)(THREE, ...names.map((n) => values[n]));
  const env = Object.create(build.Environment.prototype);
  Object.assign(env, { root: new THREE.Group(), bounds: { minX: -25, maxX: 25, minZ: -44, maxZ: 44 }, footprint: [], time: 0, moored: [],
    _foamShapes: [], _buildFoamField() {}, _renderReflection() {}, lhBeam: new THREE.Object3D() });
  env._initUniforms();
  build.replay(env);
  env.root.updateMatrixWorld(true);
  return env;
}

let seed = 7;
const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
function cameras(n) {
  return Array.from({ length: n }, (_, i) => {
    const c = new THREE.PerspectiveCamera(i % 3 ? 62 : 90, i % 5 ? 16 / 9 : 0.6, 0.1, 6000);
    c.position.set((random() - 0.5) * 60, i % 9 ? 0.5 + random() * 12 : 75, (random() - 0.5) * 120);
    const a = random() * Math.PI * 2;
    c.lookAt(c.position.x + Math.sin(a), c.position.y + (i % 9 ? random() * 1.2 - 0.7 : -3), c.position.z + Math.cos(a));
    c.updateMatrixWorld();
    return c;
  });
}
const key = (index, t) => `${index[t]},${index[t + 1]},${index[t + 2]}`;
const draw = (mesh, camera) => {
  mesh.onBeforeRender(null, null, camera, mesh.geometry, mesh.material, null);
  return mesh.geometry.drawRange;
};

const env = await environment();
const rings = [env.terrain, ...env.terrain.children, env.city, env.staticScenery, env.sea];
// Nothing is culled for an unknown camera, so this is each mesh's source order.
const sources = rings.map((mesh) => { draw(mesh, null); return mesh.geometry.index.array.slice(0, mesh.geometry.index.count); });

test('ring scenery draws only the directions that can reach the view', () => {
  assert.equal(rings.length, 7);
  const views = cameras(240);
  let submitted = 0, all = 0;
  rings.forEach((mesh, m) => {
    for (const c of views) { submitted += draw(mesh, c).count / 3; all += sources[m].length / 3; }
  });
  assert.ok(submitted < all * 0.6, `${Math.round(submitted / views.length)} of ${Math.round(all / views.length)} triangles per view`);
});

test('no triangle that may touch the view is left out, and the source order is kept', () => {
  const planes = new THREE.Frustum(), view = new THREE.Matrix4(), corner = new THREE.Vector3();
  rings.forEach((mesh, m) => {
    const source = sources[m], { index, attributes: { position: p } } = mesh.geometry, lift = mesh === env.sea ? 0.16 : 0;
    for (const c of cameras(40)) {
      const { start, count } = draw(mesh, c);
      assert.equal(start, 0);
      planes.setFromProjectionMatrix(view.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).multiply(mesh.matrixWorld));
      let at = 0;
      for (let t = 0; t < source.length; t += 3) {
        if (at < count && key(index.array, at) === key(source, t)) { at += 3; continue; }
        const outside = planes.planes.slice(0, 4).some((plane) => [0, 1, 2].every((k) => {
          corner.fromBufferAttribute(p, source[t + k]);
          return plane.distanceToPoint(corner) + Math.abs(plane.normal.y) * lift < 0;
        }));
        if (!outside) assert.fail(`${mesh.name}: triangle ${t / 3} is missing or out of order`);
      }
      assert.equal(at, count, `${mesh.name}: the drawn index is an ordered subset of the source`);
    }
  });
});

test('a small turn draws without uploading the index again', () => {
  const c = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 6000), mesh = env.staticScenery;
  const look = (deg) => { const a = deg * Math.PI / 180; c.position.set(3, 2, 5); c.lookAt(3 + Math.sin(a), 2, 5 + Math.cos(a)); c.updateMatrixWorld(); };
  let uploads = 0;
  for (let i = 0; i <= 360; i++) {
    look(i);
    const version = mesh.geometry.index.version;
    draw(mesh, c);
    if (i && mesh.geometry.index.version !== version) uploads++;
    const again = mesh.geometry.index.version;
    draw(mesh, c);
    assert.equal(mesh.geometry.index.version, again, 'the same view never uploads');
  }
  assert.ok(uploads > 0 && uploads < 60, `${uploads} uploads in a full turn of 360 steps`);
});

test('an upload covers exactly what is drawn, also for alternating cameras', () => {
  const [a, b] = [0, Math.PI].map((yaw) => { const c = new THREE.PerspectiveCamera(50, 1, 0.1, 6000); c.rotation.y = yaw; c.updateMatrixWorld(); return c; });
  const { geometry } = env.staticScenery;
  // Start from a filled GPU copy and apply only the ranges the renderer would send.
  draw(env.staticScenery, null);
  const gpu = geometry.index.array.slice();
  geometry.index.clearUpdateRanges();
  for (const c of [a, b, a, null, b, a]) {
    const { count } = draw(env.staticScenery, c);
    for (const u of geometry.index.updateRanges) gpu.set(geometry.index.array.subarray(u.start, u.start + u.count), u.start);
    geometry.index.clearUpdateRanges();
    assert.deepEqual(gpu.slice(0, count), geometry.index.array.slice(0, count));
  }
});

test('unknown cameras draw everything and unsupported geometry is left alone', () => {
  const mesh = new THREE.Mesh(new THREE.RingGeometry(5, 9, 3000).rotateX(-Math.PI / 2)), total = mesh.geometry.index.count;
  assert.ok(installSectorCulling(mesh));
  const narrow = new THREE.PerspectiveCamera(20, 1, 0.1, 50), broken = new THREE.PerspectiveCamera();
  narrow.position.set(0, 1, 0); narrow.updateMatrixWorld();
  broken.projectionMatrix.elements[0] = NaN;
  for (const c of [null, new THREE.ArrayCamera([]), broken]) {
    assert.ok(draw(mesh, narrow).count < total);
    assert.equal(draw(mesh, c).count, total);
  }
  assert.equal(installSectorCulling(new THREE.Mesh(new THREE.BufferGeometry())), null);
  const box = new THREE.BoxGeometry(), index = box.index;
  assert.equal(installSectorCulling(new THREE.Mesh(box)), null);
  assert.equal(box.index, index);
});
