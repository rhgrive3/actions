import test from 'node:test';
import assert from 'node:assert/strict';
import { geometryFixture } from './geometry-build-fixture.mjs';
import { extractScene } from '../../../scripts/audit-inkwave-legacy-overlap.mjs';
import { scanOverlap } from '../../../scripts/lib/inkwave-face-overlap.mjs';

const sceneFixture = geometryFixture().then(({ Environment, THREE }) => {
  const env = Object.assign(Object.create(Environment.prototype), {
    root: new THREE.Group(), U: { uNight: { value: 0 } }, moored: [], footprint: [], _foamShapes: [],
    _buildFoamField() {}, waterHeightAt() { return 0; },
    time: 0, bounds: { minX: -25, maxX: 25, minZ: -44, maxZ: 44 },
  });
  env._buildScenery();
  env._buildLife();
  return { env, THREE };
});

function check(THREE, object, doubleSided = false) {
  const { positions } = extractScene({ THREE, scene: { children: [object], visible: true,
    updateMatrixWorld() { object.updateMatrixWorld(true); } } });
  const overlaps = [];
  const stats = scanOverlap(positions, (a,b,kind,area,opposed) => {
    if (doubleSided || !opposed) overlaps.push([a,b,kind,area]);
  });
  assert.equal(stats.degenerate, 0, object.name);
  assert.equal(overlaps.length, 0, object.name + ' ' + JSON.stringify(overlaps.slice(0,3)));
  assert.ok(stats.triangles > 0);
  return stats.triangles;
}

test('the shared skyline, port and wheel have no competing same-facing surfaces', async () => {
  const { env, THREE } = await sceneFixture;
  const city = check(THREE, env.city), port = check(THREE, env.staticScenery);
  // Keep the building shader, all instanced containers and both complete rims.
  assert.ok(city < 26684 && city > 23000);
  assert.ok(port < 9760 + 145 * 12);
  assert.equal(env.city.geometry.attributes.bld.count, env.city.geometry.attributes.position.count);
  assert.equal(env.staticScenery.getObjectByName('FarScenery:containers').count, 145);
  for (const time of [0, 8, 23]) {
    env.time = time;
    env._animate();
    assert.equal(check(THREE, env.ferris), 2904);
  }
});

test('crane flanges cover the full original footprint once, with outward normals', async () => {
  const { env, THREE } = await sceneFixture;
  const g = env._craneGeo(0,0,0,0,'#e8927f');
  const { position, normal } = g.attributes;
  const area = [0,0];
  for (let i = 0; i < position.count; i += 3) {
    const v = offset => new THREE.Vector3().fromBufferAttribute(position,i+offset);
    const a = v(0), n = v(1).sub(a).cross(v(2).sub(a));
    const expected = new THREE.Vector3().fromBufferAttribute(normal,i);
    assert.ok(n.dot(expected) > 0, 'triangle ' + i/3);
    if (Math.abs(expected.y) !== 1 || Math.abs(Math.abs(a.y-38)-0.9) > 1e-5) continue;
    area[expected.y > 0 ? 0 : 1] += n.length()/2;
  }
  const expected = 2 * (20 + 16) * 1.6 - 4 * 1.6**2;
  for (const v of area) assert.ok(Math.abs(v - expected) < 0.0001, v);
  g.dispose();
});

test('flying and sailing meshes keep all instances and both sides with one copy of each sheet', async () => {
  const { env, THREE } = await sceneFixture;
  for (const [object,count,triangles] of [[env.gullInst,11,178],[env.sailInst,7,368]]) {
    assert.equal(object.count, count);
    assert.equal(object.material.side, THREE.DoubleSide);
    assert.equal(check(THREE, object, true), count * triangles);
  }
  assert.equal(env.gullInst.geometry.attributes.aPhase.count, 11);
});
