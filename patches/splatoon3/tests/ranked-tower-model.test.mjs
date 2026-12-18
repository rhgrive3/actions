import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { createTowerModel, SPLATOON3_TOWER_DIMENSIONS as D } from '../runtime/ranked/tower-model.mjs';

test('default model uses exact Splatoon 3 v11.3.0 Obj_VictoryLift3M dimensions', () => {
  const mesh = createTowerModel(THREE);
  assert.equal(mesh.isMesh, true);
  assert.equal(mesh.children.length, 0);
  assert.equal(mesh.material.vertexColors, true);
  assert.equal(mesh.material.transparent, false);
  const geometry = mesh.geometry, p = geometry.attributes.position;
  assert.ok(geometry.index.count / 3 < 2000, `tri count ${geometry.index.count / 3}`);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    assert.ok([x, y, z].every(Number.isFinite));
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    if (y > 0.0065) {
      // Above deck stays within official M_Guard01 beacon envelope (0.5150m)
      assert.ok(Math.abs(x) <= D.beaconHalf + 1e-4 && Math.abs(z) <= D.beaconHalf + 1e-4,
        `above-deck vertex (${x.toFixed(4)}, ${y.toFixed(4)}, ${z.toFixed(4)}) exceeds official beaconHalf`);
    }
  }
  assert.ok(Math.abs(maxX - D.outerHalfX) < 1e-4 && Math.abs(minX + D.outerHalfX) < 1e-4, `X bounds [${minX}, ${maxX}]`);
  assert.ok(Math.abs(maxZ - D.outerHalfZ) < 1e-4 && Math.abs(minZ + D.outerHalfZ) < 1e-4, `Z bounds [${minZ}, ${maxZ}]`);
  assert.ok(Math.abs(minY + D.defaultPedestalHeight) < 1e-4, `pedestal bottom ${minY}`);
  assert.ok(Math.abs(maxY - D.finialTopY) < 1e-4, `finial top ${maxY}`);
  assert.ok(Math.abs((maxY - minY) - D.totalHeight3M) < 1e-3, `3M total height ${maxY - minY} vs ${D.totalHeight3M}`);
  assert.equal(geometry.attributes.normal.count, p.count);
  assert.equal(geometry.attributes.color.count, p.count);
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test('2M, 3M, and 4M official Splatoon 3 pedestal variants match ActorInfo.json heights', () => {
  for (const [label, pedH, expectedTotal] of [
    ['2M', D.pedestalHeights['2M'], D.totalHeight2M],
    ['3M', D.pedestalHeights['3M'], D.totalHeight3M],
    ['4M', D.pedestalHeights['4M'], 4.0 + D.finialTopY],
  ]) {
    const mesh = createTowerModel(THREE, D.outerHalfX, D.outerHalfZ, pedH);
    const p = mesh.geometry.attributes.position;
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < p.count; i++) {
      minY = Math.min(minY, p.getY(i));
      maxY = Math.max(maxY, p.getY(i));
    }
    assert.ok(Math.abs(minY + pedH) < 1e-4, `${label} minY=${minY}`);
    assert.ok(Math.abs((maxY - minY) - expectedTotal) < 1e-3, `${label} total=${maxY - minY} vs ${expectedTotal}`);
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
});

test('compact stage overrides stay bounded inside requested halfSize and pedestalHeight', () => {
  for (const [half, pedH] of [[0.8, 0.36], [1.2, 1.16], [1.4, 0.36]]) {
    const mesh = createTowerModel(THREE, half, half, pedH);
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      assert.ok([x, y, z].every(Number.isFinite));
      assert.ok(y >= -pedH - 1e-5, `y=${y} below -${pedH}`);
      assert.ok(Math.abs(x) <= half + 1e-4 && Math.abs(z) <= half + 1e-4, `(${x},${z}) exceeds ${half}`);
    }
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
});

test('instances own resources and can be disposed without affecting a later match', () => {
  const a = createTowerModel(THREE), b = createTowerModel(THREE);
  assert.notEqual(a.geometry, b.geometry);
  assert.notEqual(a.material, b.material);
  let geo = 0, mat = 0;
  a.geometry.addEventListener('dispose', () => geo++);
  a.material.addEventListener('dispose', () => mat++);
  a.geometry.dispose();
  a.material.dispose();
  assert.equal(geo, 1);
  assert.equal(mat, 1);
  assert.ok(b.geometry.attributes.position.count > 0);
  b.geometry.dispose();
  b.material.dispose();
});

test('perimeter trim clears the deck without covering the paint layer at y = 0.009', () => {
  const mesh = createTowerModel(THREE), p = mesh.geometry.attributes.position;
  let trimTop = 0;
  for (let i = 0; i < p.count; i++) {
    if (Math.abs(p.getX(i)) > D.beaconHalf + 0.01 || Math.abs(p.getZ(i)) > D.beaconHalf + 0.01) {
      const y = p.getY(i);
      assert.notEqual(y, 0, 'no coplanar decorative top at the deck surface');
      if (y > 0) {
        trimTop++;
        assert.ok(y >= 0.002 && y < 0.009, `rim top y=${y} must stay below paint layer`);
      }
    }
  }
  assert.ok(trimTop > 0);
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test('chamfered corner caps have outward +Y top normals and -Y bottom normals with zero inverted faces', () => {
  const mesh = createTowerModel(THREE);
  const p = mesh.geometry.attributes.position;
  const n = mesh.geometry.attributes.normal;
  let topCaps = 0, botCaps = 0;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ny = n.getY(i);
    if (Math.abs(x) >= D.pedestalHalf - 1e-4 && Math.abs(z) >= D.pedestalHalf - 1e-4) {
      if (y > 0.005 && Math.abs(ny) > 0.5) {
        topCaps++;
        assert.ok(ny > 0.99, `corner cap top normal inverted: ny=${ny} at (${x.toFixed(3)},${y.toFixed(4)},${z.toFixed(3)})`);
      } else if (Math.abs(y - D.grateUndersideY) < 1e-3 && Math.abs(ny) > 0.5) {
        botCaps++;
        assert.ok(ny < -0.99, `corner cap bottom normal inverted: ny=${ny} at (${x.toFixed(3)},${y.toFixed(4)},${z.toFixed(3)})`);
      }
    }
  }
  assert.ok(topCaps >= 12, `expected >= 12 corner-cap top vertices, got ${topCaps}`);
  assert.ok(botCaps >= 12, `expected >= 12 corner-cap bottom vertices, got ${botCaps}`);
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test('exact official grateUndersideY (-0.2802) and spireMidY (2.4980) vertices are emitted unclamped', () => {
  const mesh = createTowerModel(THREE);
  const p = mesh.geometry.attributes.position;
  let hasGrateBot = false, hasSpireMid = false;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (Math.abs(y - D.grateUndersideY) < 1e-4) hasGrateBot = true;
    if (Math.abs(y - D.spireMidY) < 1e-4) hasSpireMid = true;
  }
  assert.equal(hasGrateBot, true, 'expected exact grateUndersideY vertex');
  assert.equal(hasSpireMid, true, 'expected exact spireMidY vertex');
  mesh.geometry.dispose();
  mesh.material.dispose();
});
