import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from '../../splatoon3/tests/source-fixture.mjs';
import {buildSourceBVH} from '../runtime/source-convert.mjs';
import {sphereTriangleEntry} from '../runtime/sphere-triangle-entry.mjs';

const f = await fixture({
  extraExports: `
    export {NativeLevel} from './patches/native-stages/runtime/engine.mjs';
  `,
});
const {THREE, NativeLevel} = f;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

function makeWorldData(tris, normals, flags, objectIds) {
  const triangles = new Float32Array(tris);
  const n = triangles.length / 9;
  const bvh = buildSourceBVH(triangles);
  return {
    triangles,
    normals: new Float32Array(normals),
    flags: new Uint32Array(flags),
    objectIds: new Uint32Array(objectIds),
    ...bvh,
    triangleFace: new Int32Array(n).fill(-1),
    mask: new Uint8Array(),
    manifest: {
      id: 'bvh-opt-parity',
      bounds: {minX: -50, maxX: 50, minZ: -50, maxZ: 50},
      spawnPads: [[0, 0, -10], [0, 0, 10]],
      spawnBarrier: 0,
      objects: [{collidable: false}],
      faces: [],
    },
  };
}

function makeLayeredFloors(heights) {
  const tris = [];
  const normals = [];
  const flags = [];
  const objectIds = [];
  for (let i = 0; i < heights.length; i++) {
    const y = heights[i];
    // 2 triangles covering [-10, 10] x [-10, 10] at height y
    tris.push(
      -10, y, -10, 10, y, 10, 10, y, -10,
      -10, y, -10, -10, y, 10, 10, y, 10,
    );
    normals.push(0, 1, 0, 0, 1, 0);
    flags.push(3, 3);
    objectIds.push(0, 0);
  }
  return makeWorldData(tris, normals, flags, objectIds);
}

// Legacy hasGroundAbove implementation before ray-length clamping
function legacyHasGroundAbove(level, x, z, yMax, minimumY) {
  if (!level.triangleWorld?.nodes || level.triangleWorld.nodes.length < 8) return false;
  const yMin = level.triangleWorld.nodes[1] - 1;
  if (yMax < yMin) return false;
  level._supportOptions.minHitY = minimumY;
  return !!level.triangleWorld.ray(
    level._probe.set(x, yMax + 0.001, z),
    V(0, -1, 0),
    yMax - yMin + 1,
    level._supportOptions,
  );
}

// Legacy sweepSphere implementation with _capsuleDistance & normal inside BVH loop
function legacySweepSphere(world, from, to, radius, {ignoreGrates = false, endRadius = radius} = {}, out = null) {
  if (!(radius >= 0) || !(endRadius >= 0) || !Number.isFinite(radius + endRadius) || !Number.isFinite(from.x + from.y + from.z + to.x + to.y + to.z) || world.nodes.length < 8) return null;
  const scratch = world._sphereSweep || (world._sphereSweep = {box: new THREE.Box3(), delta: V(), probe: V(), normal: V()});
  const {delta, probe, normal} = scratch;
  delta.subVectors(to, from);
  const lengthSquared = delta.lengthSq(), length = Math.sqrt(lengthSquared);
  const maxRadius = radius > endRadius ? radius : endRadius, change = endRadius - radius, bPad = maxRadius + 1e-9;
  let curMinX = (from.x < to.x ? from.x : to.x) - bPad, curMinY = (from.y < to.y ? from.y : to.y) - bPad, curMinZ = (from.z < to.z ? from.z : to.z) - bPad;
  let curMaxX = (from.x > to.x ? from.x : to.x) + bPad, curMaxY = (from.y > to.y ? from.y : to.y) + bPad, curMaxZ = (from.z > to.z ? from.z : to.z) + bPad;
  let best = Infinity, bestReference = null, bestTriangle = -1, bestTime = 0, px = 0, py = 0, pz = 0, nx = 0, ny = 0, nz = 0;
  world.queryCount++;
  const pad = maxRadius + 1e-6;
  const bMinX = curMinX, bMinY = curMinY, bMinZ = curMinZ, bMaxX = curMaxX, bMaxY = curMaxY, bMaxZ = curMaxZ;
  const a = world.nodes, flags = world.flags, order = world.order, stack = world._acquireStack();
  let top = 1;
  try {
    while (top) {
      const n = stack[--top] * 8;
      if (a[n] > curMaxX || a[n + 1] > curMaxY || a[n + 2] > curMaxZ || a[n + 3] < curMinX || a[n + 4] < curMinY || a[n + 5] < curMinZ) continue;
      const left = a[n + 6] | 0, right = a[n + 7] | 0;
      if (left >= 0) { stack[top++] = left; stack[top++] = right; continue; }
      const start = -left - 1;
      for (let k = start; k < start + right; k++) {
        const id = order[k];
        if (!(flags[id] & 1) || (ignoreGrates && (flags[id] & 4))) continue;
        if (!world.triangleOverlapsBounds(id, bMinX, bMinY, bMinZ, bMaxX, bMaxY, bMaxZ)) continue;
        world.triangleTests++;
        if (best < 1 && !world.triangleOverlapsBounds(id, curMinX, curMinY, curMinZ, curMaxX, curMaxY, curMaxZ)) continue;
        const tri = world.triangle(id);
        const time = sphereTriangleEntry(tri, from, delta, radius, change, probe, normal, lengthSquared, best < 1 ? best + 1e-7 : 1);
        if (time === Infinity) continue;
        // _sphereDistanceEntry was removed; tie-breaks now prefer the face most
        // opposed to delta, then the lower triangle ID deterministically.
        if (bestTriangle >= 0 && Math.abs(time - best) <= 1e-9) {
          const n = world.normals, i3 = id * 3, b3 = bestTriangle * 3;
          const dNew = n[i3] * delta.x + n[i3 + 1] * delta.y + n[i3 + 2] * delta.z;
          const dBest = n[b3] * delta.x + n[b3 + 1] * delta.y + n[b3 + 2] * delta.z;
          if (dNew > dBest + 1e-9 || (Math.abs(dNew - dBest) <= 1e-9 && id >= bestTriangle)) continue;
        } else if (time > best) continue;
        probe.copy(from).addScaledVector(delta, time);
        world._capsuleDistance(probe, probe, world.triangle(id));
        normal.subVectors(probe, world._bestp);
        if (normal.lengthSq() < 1e-20) { normal.fromArray(world.normals, id * 3); if (normal.dot(delta) > 0) normal.negate(); }
        else normal.normalize();
        if (time < best) best = time;
        bestTriangle = id; bestTime = time;
        px = world._bestp.x; py = world._bestp.y; pz = world._bestp.z;
        nx = normal.x; ny = normal.y; nz = normal.z;
        if (best < 1) {
          const tb = best + 1e-6 < 1 ? best + 1e-6 : 1;
          const tx = from.x + delta.x * tb, ty = from.y + delta.y * tb, tz = from.z + delta.z * tb;
          curMinX = (from.x < tx ? from.x : tx) - pad; curMaxX = (from.x > tx ? from.x : tx) + pad;
          curMinY = (from.y < ty ? from.y : ty) - pad; curMaxY = (from.y > ty ? from.y : ty) + pad;
          curMinZ = (from.z < tz ? from.z : tz) - pad; curMaxZ = (from.z > tz ? from.z : tz) + pad;
        }
      }
    }
  } finally { world._releaseStack(stack); }
  if (bestTriangle < 0) return null;
  if (!out) return {triangle: bestTriangle, time: bestTime, distance: bestTime * length, point: new THREE.Vector3(px, py, pz), normal: new THREE.Vector3(nx, ny, nz), flags: world.flags[bestTriangle], object: world.objectIds[bestTriangle]};
  out.triangle = bestTriangle; out.time = bestTime; out.distance = bestTime * length;
  out.point.set(px, py, pz); out.normal.set(nx, ny, nz); out.flags = world.flags[bestTriangle]; out.object = world.objectIds[bestTriangle];
  return out;
}

const sameHitBitwise = (a, b) => {
  if (a === null || b === null) {
    assert.equal(a, b);
    return;
  }
  assert.equal(a.triangle, b.triangle);
  assert.ok(Object.is(a.time, b.time), `time mismatch: ${a.time} vs ${b.time}`);
  assert.ok(Object.is(a.distance, b.distance), `distance mismatch: ${a.distance} vs ${b.distance}`);
  assert.ok(Object.is(a.point.x, b.point.x) && Object.is(a.point.y, b.point.y) && Object.is(a.point.z, b.point.z), `point mismatch: ${a.point.toArray()} vs ${b.point.toArray()}`);
  assert.ok(Object.is(a.normal.x, b.normal.x) && Object.is(a.normal.y, b.normal.y) && Object.is(a.normal.z, b.normal.z), `normal mismatch: ${a.normal.toArray()} vs ${b.normal.toArray()}`);
  assert.equal(a.flags, b.flags);
  assert.equal(a.object, b.object);
};

test('hasGroundAbove clamps ray reach for finite minimumY, matches legacy at boundaries, and reduces triangle tests', () => {
  // Deep stack of 400 floors from y=-200 to y=199 so clamping skips the lower half.
  const heights = [];
  for (let y = -200; y <= 199; y += 1) heights.push(y);
  const data = makeLayeredFloors(heights);
  const base = new NativeLevel(data);
  const opt = new NativeLevel(data);

  // Check exact boundary, just above, just below, yMax < floorY, -Infinity, NaN, undefined, Infinity.
  const boundaryCases = [
    // [x, z, yMax, minimumY]
    [0, 0, 10, 0],            // exact floor at 0
    [0, 0, 10, 0.000001],     // just above 0 -> floor at 0 rejected, hits 1..10
    [0, 0, 10, -0.000001],    // just below 0
    [0, 0, 0, 0],             // exact yMax == minimumY on floor 0
    [0, 0, 0, 0.0001],        // yMax < minimumY but within 1e-3 margin
    [0, 0, 0, 0.002],         // yMax < floorY -> immediate false (no ray cast)
    [0, 0, 10, 10],           // exact floor at yMax
    [0, 0, 10, 10.0005],      // yMax < minimumY, within 1e-3
    [0, 0, 10, 10.002],       // yMax < floorY -> immediate false
    [0, 0, 10, -Infinity],    // non-finite: legacy range
    [0, 0, 10, NaN],          // non-finite: legacy range
    [0, 0, 10, undefined],    // non-finite: legacy range
    [0, 0, 10, Infinity],     // non-finite: legacy range
    [0, 0, -205, -200],       // below all geometry
    [0, 0, -199, -199],       // lowest kept floor
    [0, 0, -199.0005, -199],  // just below lowest kept floor
  ];
  for (const [x, z, yMax, minY] of boundaryCases) {
    const expected = legacyHasGroundAbove(base, x, z, yMax, minY);
    const actual = opt.hasGroundAbove(x, z, yMax, minY);
    assert.equal(actual, expected, `mismatch for (${x},${z},${yMax},${minY})`);
  }

  // Immediate false check: queryCount must not increment when yMax < floorY.
  const qBefore = opt.triangleWorld.queryCount;
  assert.equal(opt.hasGroundAbove(0, 0, 5.0, 5.002), false);
  assert.equal(opt.triangleWorld.queryCount, qBefore, 'expected early return without calling ray()');

  // Verify non-finite minimumY preserves legacy ray far distance (yMax - yMin + 1).
  const capturedFar = [];
  const origRay = opt.triangleWorld.ray.bind(opt.triangleWorld);
  opt.triangleWorld.ray = (o, d, far, opts, out) => {
    capturedFar.push(far);
    return origRay(o, d, far, opts, out);
  };
  try {
    const yMin = opt.triangleWorld.nodes[1] - 1;
    opt.hasGroundAbove(0, 0, 10, -Infinity);
    opt.hasGroundAbove(0, 0, 10, NaN);
    opt.hasGroundAbove(0, 0, 10, undefined);
    opt.hasGroundAbove(0, 0, 10, 5);
    assert.equal(capturedFar[0], 10 - yMin + 1);
    assert.equal(capturedFar[1], 10 - yMin + 1);
    assert.equal(capturedFar[2], 10 - yMin + 1);
    const clampedFloor = Math.max(yMin, 5 - 1e-3);
    assert.equal(capturedFar[3], 10 - clampedFloor + 0.002);
    assert.ok(capturedFar[3] < capturedFar[0]);
  } finally {
    opt.triangleWorld.ray = origRay;
  }

  // Verify triangleTests decrease when minimumY skips lower floors (miss case above floorY).
  const missBase = new NativeLevel(data);
  const missOpt = new NativeLevel(data);
  // x=0, z=0 has floors at every integer; use x=20 (outside floors) to force full BVH traversal along y,
  // or query a region with only low floors below minimumY.
  const splitData = makeLayeredFloors([
    ...Array.from({length: 200}, (_, i) => -200 + i * 0.5),
  ]);
  const splitBase = new NativeLevel(splitData);
  const splitOpt = new NativeLevel(splitData);
  assert.equal(legacyHasGroundAbove(splitBase, 0, 0, 20, 0), false);
  assert.equal(splitOpt.hasGroundAbove(0, 0, 20, 0), false);
  assert.ok(
    splitOpt.triangleWorld.triangleTests < splitBase.triangleWorld.triangleTests,
    `expected fewer triangle tests: ${splitOpt.triangleWorld.triangleTests} vs ${splitBase.triangleWorld.triangleTests}`,
  );
  assert.equal(splitOpt.triangleWorld.triangleTests, 0);
  assert.ok(splitBase.triangleWorld.triangleTests > 0);
  void missBase;
  void missOpt;
});

test('sweepSphere matches legacy bitwise across multi-hit, tie-break, and degenerate-normal cases while reducing _capsuleDistance calls', () => {
  // Build a scene with:
  // 1) Multiple parallel planes stacked along Z so a sweep hits progressively closer planes.
  // 2) Coincident/tie-break planes at the exact same Z with different triangle IDs.
  // 3) Starting-inside plane where distance ~ 0 triggers degenerate normal fallback (normal.lengthSq() < 1e-20).
  const tris = [];
  const normals = [];
  const flags = [];
  const objectIds = [];
  const pushPlaneZ = (z, ny = 0, nz = -1, flag = 3, obj = 0) => {
    tris.push(-5, -5, z, 5, -5, z, 5, 5, z);
    normals.push(0, ny, nz);
    flags.push(flag);
    objectIds.push(obj);
  };

  // Stacked planes from far (z=9) to near (z=1) to encourage repeated best updates in BVH loop
  for (let i = 0; i < 30; i++) {
    const z = 9 - i * 0.25;
    pushPlaneZ(z, 0, i % 2 === 0 ? -1 : 1, i % 5 === 0 ? 7 : 3, i);
  }
  // Tie-break pair at exact z = 1.5
  pushPlaneZ(1.5, 0, -1, 3, 100);
  pushPlaneZ(1.5, 0, 1, 3, 101);
  // Degenerate normal case: plane at z = 0, sphere starts right on it
  pushPlaneZ(0, 0, 1, 3, 200);
  // Slanted triangle for edge/vertex contact
  tris.push(-2, -2, 2.2, 2, -1.5, 2.0, 0, 2, 2.5);
  normals.push(0, 0, -1);
  flags.push(3);
  objectIds.push(300);

  const data = makeWorldData(tris, normals, flags, objectIds);
  const baseLevel = new NativeLevel(data);
  const optLevel = new NativeLevel(data);
  const baseWorld = baseLevel.triangleWorld;
  const optWorld = optLevel.triangleWorld;

  let baseCalls = 0, optCalls = 0;
  const origBaseCap = baseWorld._capsuleDistance.bind(baseWorld);
  const origOptCap = optWorld._capsuleDistance.bind(optWorld);
  baseWorld._capsuleDistance = (...args) => { baseCalls++; return origBaseCap(...args); };
  optWorld._capsuleDistance = (...args) => { optCalls++; return origOptCap(...args); };

  const cases = [
    // Multi-hit sweep through all stacked planes
    [V(0, 0, 12), V(0, 0, -1), 0.2, {}],
    [V(0, 0, -5), V(0, 0, 10), 0.15, {}],
    // Changing radius
    [V(0, 0, 11), V(0, 0, 0.5), 0.1, {endRadius: 0.4}],
    [V(0, 0, 11), V(0, 0, 0.5), 0.4, {endRadius: 0.1}],
    // Ignore grates
    [V(0, 0, 12), V(0, 0, -1), 0.2, {ignoreGrates: true}],
    // Tie-break around z = 1.5
    [V(0.5, 0.5, 1.8), V(0.5, 0.5, 1.2), 0.25, {}],
    // Degenerate normal: starting directly on z = 0 plane (distance == 0)
    [V(0.2, 0.2, 0), V(0.2, 0.2, -1), 0.3, {}],
    [V(0.2, 0.2, 0), V(0.2, 0.2, 1), 0.3, {}],
    // Miss case
    [V(20, 20, 10), V(20, 20, -10), 0.2, {}],
  ];

  // Test both allocated hit and reused `out` object
  const baseOut = {point: V(), normal: V()};
  const optOut = {point: V(), normal: V()};
  for (const [from, to, radius, opts] of cases) {
    const expected = legacySweepSphere(baseWorld, from, to, radius, opts);
    const actual = optWorld.sweepSphere(from, to, radius, opts);
    sameHitBitwise(actual, expected);

    const expectedOut = legacySweepSphere(baseWorld, from, to, radius, opts, baseOut);
    const actualOut = optWorld.sweepSphere(from, to, radius, opts, optOut);
    sameHitBitwise(actualOut, expectedOut);
  }

  // Optimized sweepSphere must call _capsuleDistance fewer times than legacy
  assert.ok(
    optCalls < baseCalls,
    `expected fewer _capsuleDistance calls: opt=${optCalls} vs base=${baseCalls}`,
  );
  console.log(JSON.stringify({capsuleDistanceCallsLegacy: baseCalls, capsuleDistanceCallsOpt: optCalls}));
});

test('sweepSphere tie-break rejects NaN degenerate normals in favor of finite faces', () => {
  const data = makeWorldData(
    [-2, 0, -2, -2, 0, 2, 2, 0, 2,  -2, 0, -2, -2, 0, 2, 2, 0, 2],
    [0, 1, 0,  NaN, NaN, NaN],
    [1, 1],
    [0, 0]
  );
  const world = new NativeLevel(data).triangleWorld;
  const hit = world.sweepSphere(V(0, 2, 0), V(0, -1, 0), 0.25, 0.25);
  assert.ok(hit);
  assert.equal(hit.triangle, 0, 'finite normal face must beat NaN normal face');
  assert.ok(Number.isFinite(hit.normal.x) && Number.isFinite(hit.normal.y) && Number.isFinite(hit.normal.z));
});
