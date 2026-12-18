import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const builtSite = process.env.INKWAVE_BUILT_SITE && resolve(process.env.INKWAVE_BUILT_SITE);
// Fail on missing emitted files instead of silently exercising source modules.
const vendorUrl = pathToFileURL(resolve(builtSite || resolve(root, 'inkwave-public'), 'vendor/three/build/three.module.js'));
const helperUrl = pathToFileURL(resolve(builtSite || root, 'patches/splatoon3/runtime/crab-tank-splash-visual.mjs'));
const [THREE, { crabSplashProgramKeeper, updateCrabSplashVisuals, clearCrabSplashVisuals }] = await Promise.all([
  import(vendorUrl.href),
  import(helperUrl.href),
]);

test('crabSplashProgramKeeper builds a minimal-capacity off-scene InstancedMesh with matching geometry, material, and instanceColor', () => {
  const keeper = crabSplashProgramKeeper(THREE);
  assert.ok(keeper instanceof THREE.InstancedMesh);
  assert.ok(keeper.geometry instanceof THREE.SphereGeometry);
  assert.ok(keeper.material instanceof THREE.MeshPhysicalMaterial);
  assert.ok(keeper.instanceColor instanceof THREE.InstancedBufferAttribute);

  assert.equal(keeper.name, 'keeper:s3-crab-detached-splashes');
  assert.equal(keeper.count, 0);
  assert.equal(keeper.visible, true);
  assert.equal(keeper.parent, null);
  assert.equal(keeper.castShadow, false);
  assert.equal(keeper.receiveShadow, false);

  assert.equal(keeper.instanceMatrix.count, 1);
  assert.equal(keeper.instanceMatrix.array.length, 16);
  assert.equal(keeper.instanceMatrix.usage, THREE.DynamicDrawUsage);
  assert.equal(keeper.instanceColor.count, 1);
  assert.equal(keeper.instanceColor.itemSize, 3);
  assert.equal(keeper.instanceColor.array.length, 3);
  assert.equal(keeper.instanceColor.usage, THREE.DynamicDrawUsage);
  assert.equal(keeper.userData.crabSplashVisual?.capacity, 1);

  assert.equal(keeper.material.color.getHex(), 0xffffff);
  assert.equal(keeper.material.roughness, 0.22);
  assert.equal(keeper.material.metalness, 0);
  assert.equal(keeper.material.clearcoat, 0.65);
  assert.equal(keeper.material.clearcoatRoughness, 0.14);
  assert.equal(keeper.material.transparent, false);
  assert.equal(keeper.material.transmission, 0);
});

test('crabSplashProgramKeeper caches per THREE instance via WeakMap and rejects invalid inputs', () => {
  assert.equal(crabSplashProgramKeeper(null), null);
  assert.equal(crabSplashProgramKeeper(undefined), null);
  assert.equal(crabSplashProgramKeeper({}), null);

  const first = crabSplashProgramKeeper(THREE);
  const second = crabSplashProgramKeeper(THREE);
  assert.strictEqual(second, first);

  const otherThree = { ...THREE };
  const otherFirst = crabSplashProgramKeeper(otherThree);
  const otherSecond = crabSplashProgramKeeper(otherThree);
  assert.ok(otherFirst instanceof THREE.InstancedMesh);
  assert.strictEqual(otherSecond, otherFirst);
  assert.notStrictEqual(otherFirst, first);
  assert.notStrictEqual(otherFirst.geometry, first.geometry);
  assert.notStrictEqual(otherFirst.material, first.material);
  assert.equal(otherFirst.instanceMatrix.count, 1);
  assert.equal(otherFirst.count, 0);
  assert.equal(otherFirst.visible, true);
  assert.equal(otherFirst.parent, null);
});

test('crabSplashProgramKeeper stays off-scene and does not disturb runtime pools or normal 512 capacity', () => {
  const scene = new THREE.Scene();
  const keeper = crabSplashProgramKeeper(THREE);
  assert.equal(keeper.parent, null);
  assert.equal(scene.children.length, 0);

  let keeperDisposed = 0;
  const onDispose = () => { keeperDisposed++; };
  keeper.addEventListener('dispose', onDispose);

  const system = {
    _s3SplashDrops: [{
      spec: { crabMode: 'cannon', noSpecial: true },
      team: 0,
      owner: { color: new THREE.Color(0x00ff00) },
      pos: new THREE.Vector3(1, 2, 3),
    }],
  };
  const game = {
    scene,
    teamColors: [new THREE.Color(0xff3300), new THREE.Color(0x2244ff)],
  };

  try {
    assert.equal(updateCrabSplashVisuals(system, game, THREE), 1);
    assert.equal(scene.children.length, 1);

    const liveMesh = scene.getObjectByName('s3-crab-detached-splashes');
    assert.ok(liveMesh instanceof THREE.InstancedMesh);
    assert.notStrictEqual(liveMesh, keeper);
    assert.equal(liveMesh.parent, scene);
    assert.equal(liveMesh.instanceMatrix.count, 512);
    assert.equal(liveMesh.instanceColor.count, 512);
    assert.equal(liveMesh.userData.crabSplashVisual?.capacity, 512);
    assert.equal(liveMesh.count, 1);
    assert.equal(liveMesh.visible, true);

    // Shader-relevant geometry/material/shadow setup matches the live pool.
    assert.equal(keeper.geometry.type, liveMesh.geometry.type);
    assert.deepEqual(keeper.geometry.parameters, liveMesh.geometry.parameters);
    assert.equal(keeper.material.type, liveMesh.material.type);
    assert.equal(keeper.material.roughness, liveMesh.material.roughness);
    assert.equal(keeper.material.metalness, liveMesh.material.metalness);
    assert.equal(keeper.material.clearcoat, liveMesh.material.clearcoat);
    assert.equal(keeper.material.clearcoatRoughness, liveMesh.material.clearcoatRoughness);
    assert.equal(keeper.material.transparent, liveMesh.material.transparent);
    assert.equal(keeper.castShadow, liveMesh.castShadow);
    assert.equal(keeper.receiveShadow, liveMesh.receiveShadow);

    // Keeper remains off-scene with its minimal capacity untouched.
    assert.equal(scene.getObjectByName('keeper:s3-crab-detached-splashes'), undefined);
    assert.equal(keeper.parent, null);
    assert.equal(keeper.count, 0);
    assert.equal(keeper.visible, true);
    assert.equal(keeper.instanceMatrix.count, 1);

    assert.equal(clearCrabSplashVisuals(system, game), true);
    assert.equal(scene.children.length, 0);
    assert.equal(keeperDisposed, 0);
    assert.strictEqual(crabSplashProgramKeeper(THREE), keeper);
    assert.equal(keeper.parent, null);
  } finally {
    keeper.removeEventListener('dispose', onDispose);
    clearCrabSplashVisuals(system, game);
  }
});
