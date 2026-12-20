import test from 'node:test';
import { createHash } from 'node:crypto';
import { nativeStageCatalog, placedNativeStage } from '../../../scripts/lib/inkwave-native-stages.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getNativeZFightingProfile } from '../runtime/native-zfighting-profiles.mjs';
import { nativeFixture } from './fixture.mjs';
import { isNativeNonCollidableDecor, classifyNativeDecorPolicy } from '../runtime/native-decor.mjs';
import { buildSourceBVH } from '../runtime/source-convert.mjs';
import { assertSourceTerrainObjects } from '../runtime/source-terrain-contract.mjs';

function makeQuad(x0, z0, x1, z1, y) {
  return [
    x0, y, z0, x0, y, z1, x1, y, z1,
    x0, y, z0, x1, y, z1, x1, y, z0,
  ];
}

function makeVerticalQuadX(x, y0, y1, z0, z1) {
  return [
    x, y0, z0, x, y1, z0, x, y1, z1,
    x, y0, z0, x, y1, z1, x, y0, z1,
  ];
}

function buildSyntheticStage(parts, { spawnPads, bounds }) {
  let triCount = 0;
  for (const p of parts) triCount += p.tris.length / 9;
  const triangles = new Float32Array(triCount * 9);
  const normals = new Float32Array(triCount * 3);
  const flags = new Uint8Array(triCount);
  const objectIds = new Int32Array(triCount);
  const triangleFace = new Int32Array(triCount).fill(-1);
  const objects = [];
  const faces = [];

  let t = 0;
  let maskLen = 0;
  for (let oi = 0; oi < parts.length; oi++) {
    const p = parts[oi];
    const count = p.tris.length / 9;
    let faceId = -1;
    if (p.face) {
      faceId = faces.length;
      const nu = p.face.nu ?? 4, nv = p.face.nv ?? 4;
      faces.push({
        n: [0, 1, 0],
        u: [1, 0, 0],
        v: [0, 0, 1],
        origin: p.face.origin,
        su: p.face.su,
        sv: p.face.sv,
        nu, nv,
        cu: p.face.su / nu,
        cv: p.face.sv / nv,
        grid: maskLen,
        bounds: p.bounds,
        triangles: Array.from({ length: count }, (_, k) => t + k),
      });
      maskLen += nu * nv;
    }
    objects.push({
      name: p.name,
      material: p.material,
      vo: 0, vc: 0, io: 0, ic: count * 3,
      bounds: p.bounds,
      collidable: p.collidable ?? true,
      paintable: p.paintable ?? false,
      grate: p.grate ?? false,
      glass: p.glass ?? false,
      alpha: false,
      background: false,
      active: true,
    });
    const f = 1 | (p.paintable ? 2 : 0) | (p.grate ? 4 : 0) | (p.glass ? 8 : 0);
    for (let k = 0; k < count; k++) {
      const base = k * 9;
      const ax = p.tris[base], ay = p.tris[base + 1], az = p.tris[base + 2];
      const bx = p.tris[base + 3], by = p.tris[base + 4], bz = p.tris[base + 5];
      const cx = p.tris[base + 6], cy = p.tris[base + 7], cz = p.tris[base + 8];
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      triangles.set([ax, ay, az, bx, by, bz, cx, cy, cz], t * 9);
      normals.set([nx, ny, nz], t * 3);
      flags[t] = f;
      objectIds[t] = oi;
      triangleFace[t] = faceId;
      t++;
    }
  }
  const bvh = buildSourceBVH(triangles);
  const mask = new Uint8Array(maskLen).fill(1);
  return {
    manifest: {
      id: 'synthetic-test',
      bounds,
      spawnPads,
      spawnBarrier: 1.5,
      objects,
      faces,
      materials: {},
    },
    triangles,
    normals,
    flags,
    objectIds,
    triangleFace,
    nodes: bvh.nodes,
    order: bvh.order,
    mask,
  };
}

test('isNativeNonCollidableDecor classifies foliage/decals and preserves structural terrain in explicit fixtures', () => {
  assert.equal(isNativeNonCollidableDecor('Fld_Upland03_grass3_1__GroundSealNukiSet_cp', 'Fld_Upland03_GroundSealNukiSet_cp'), true);
  assert.equal(isNativeNonCollidableDecor('Fld_Yagara_Grass34_1__GrassFloor00', 'Fld_Yagara_GrassFloor00'), true);
  assert.equal(isNativeNonCollidableDecor('Fld_Cross00_Decal_low12_1__FloorDecalPaintable00', 'Fld_Cross00_FloorDecalPaintable00'), true);
  assert.equal(isNativeNonCollidableDecor('Fld_Twist00_Decal00_Bolts10_1__Decal00', 'Fld_Twist00_Decal00'), true);
  assert.equal(isNativeNonCollidableDecor('Fld_Crank02_Stem01_1__Ivy00', 'Fld_Crank02_Ivy00'), true);
  assert.equal(isNativeNonCollidableDecor('Fld_Upland03_Tape2_1__SealTranslucentSet', 'Fld_Upland03_SealTranslucentSet'), true);

  // Structural ground, grates, and glass must NEVER be excluded
  assert.equal(isNativeNonCollidableDecor('Fld_Ruins03_Floor__GroundGrass', 'Fld_Ruins03_GroundGrass'), false);
  assert.equal(isNativeNonCollidableDecor('Fld_Ruins03_Floor__GroundGrassBase', 'Fld_Ruins03_GroundGrassBase'), false);
  assert.equal(isNativeNonCollidableDecor('Fld_Upland03_Ladder_1__Nukiami', 'Fld_Upland03_Nukiami'), false);
  assert.equal(isNativeNonCollidableDecor('Fld_Upland03_pCube_1__WallWindow', 'Fld_Upland03_WallWindow'), false);
  assert.equal(isNativeNonCollidableDecor('Fld_Upland03_Floor__GroundRepeat', 'Fld_Upland03_GroundRepeat'), false);

});

test('Native decor preserves structural terrain across all 25 pinned prebuilt stages', (ctx) => {
  const hydratedRoot = process.env.INKWAVE_PREBUILT_STAGE_MANIFESTS;
  const prebuiltDir = path.resolve(hydratedRoot || 'native-prebuilt');
  if (!hydratedRoot && !fs.existsSync(prebuiltDir)) {
    return ctx.skip('prebuilt metadata absent; asset-enabled CI runs the pinned-manifest contract');
  }
  const stages = fs.readdirSync(prebuiltDir)
    .filter(dir => fs.existsSync(path.join(prebuiltDir, dir, 'stage.json'))).sort();
  assert.equal(stages.length, 25, 'expected exactly one manifest for each prebuilt stage');
  const rows = stages.map(dir => [dir, fs.readFileSync(path.join(prebuiltDir, dir, 'stage.json'), 'utf8')]);
  const pointerCount = rows.filter(([, content]) => content.startsWith('version https://git-lfs.github.com/spec/v1')).length;
  if (!hydratedRoot && pointerCount === rows.length) {
    return ctx.skip('only Git LFS pointers checked out; asset-enabled CI requires all 25 manifests');
  }
  assert.equal(pointerCount, 0, 'missing verified stage manifest contents (Git LFS pointers are not JSON)');
  const repairs = JSON.parse(fs.readFileSync(new URL('../tools/experimental/display-repairs.json', import.meta.url)));
  const additions = JSON.parse(fs.readFileSync(new URL('../tools/experimental/placed-objects.json', import.meta.url)));
  assert.equal(Object.keys(additions).length, 22);
  const placed = nativeStageCatalog().unavailableStages.map(placedNativeStage).filter(Boolean);
  for (const [dir, content] of rows) {
    const stage = JSON.parse(content);
    const targets = getNativeZFightingProfile(dir).backToBackObjects;
    assert.ok(targets.length > 0, dir);
    assert.equal(new Set(targets).size, targets.length, dir);
    for (const name of targets) {
      assert.equal(stage.manifest.objects.filter(o=>o.name===name).length,1,dir+'/'+name);
    }
    const pin = placed.find(s=>s.id===dir);
    if (pin) {
      assert.equal(createHash('sha256').update(content).digest('hex'), pin.stageSha256);
      assert.deepEqual(stage.manifest.spawnPads, pin.spawnPads);
      assert.equal(stage.manifest.worldOffsetY,dir==='lemuria'?3:-10);
      if (dir==='mahi') {
        const water=stage.manifest.objects.find(o=>o.name.startsWith('FldObj_HiagariWater_'));
        assert.ok(water && !water.active && !water.collidable);
      }
      assert.equal(stage.extra.displayOptimization.method, 'v9-background-only');
    }
    const addition = additions[dir];
    if (addition) {
      const {objectCount,triangles,collisionTriangles,...pins} = stage.extra.placedObjects;
      assert.deepEqual(pins, addition);
      const parts = stage.manifest.objects.slice(-objectCount);
      assert.equal(parts.reduce((n,o)=>n+o.ic/3,0),triangles);
      assert.ok(collisionTriangles > 0 && collisionTriangles <= triangles);
      assert.deepEqual(new Set(parts.map(o=>o.name.split(/_\d{8,}__/)[0])),new Set(addition.roots));
      for (const o of parts) {
        assert.ok(o.active && !o.background && o.ic > 0);
        const material = stage.manifest.materials[o.material];
        for (const [role,file] of Object.entries({albedo:material.albedo,...material.maps}))
          if (file) assert.ok(stage.manifest.prebuiltTextures[file][role], dir+'/'+file);
      }
      if (dir==='crableg') {
        const hidden = stage.manifest.objects.filter(o=>o.name.startsWith('FldObj_Spider00_VlfElevator_'));
        assert.equal(hidden.length,2);
        assert.ok(hidden.every(o=>!o.active && !o.ic && !o.vc && !o.paintable && !o.collidable));
        const lifts = stage.manifest.objects.filter(o=>o.active && o.material.endsWith('_Elevator00'));
        assert.equal(lifts.length,2);
        assert.deepEqual(lifts.map(o=>Math.sign(o.bounds[0][0])).sort(),[-1,1]);
        assert.ok(lifts.every(o=>o.paintable && o.collidable));
      }
      if (dir==='shipshape' || dir==='sturgeon') {
        const root = dir==='shipshape'?'FldObj_Twist_AreaBridge_':'FldObj_Nagasaki03Area_';
        const surface = dir==='shipshape'?'_Floor00':'_GroundSteelPlate02';
        const deck = parts.find(o=>o.name.startsWith(root) && o.material.endsWith(surface));
        assert.ok(deck?.collidable && deck.paintable,dir+' missing elevated floor');
      }
      if (dir==='wahoo') {
        const deck = parts.filter(o=>o.name.startsWith('FldObj_CarouselRespawn_'));
        assert.equal(deck.length,24);
        assert.equal(deck.filter(o=>targets.includes(o.name)).length,2);
        assert.equal(deck.reduce((n,o)=>n+o.ic/3,0),6324);
        assert.ok(deck.some(o=>o.collidable && o.material.endsWith('_GroundWoodDeckDark')));
      }
      if (dir==='wahoo') {
        const {objects,geometry}=stage.manifest;
        const floor=objects.find(o=>o.name==='Fld_Carousel03_CenterDisk');
        const signs=objects.find(o=>o.name==='Fld_Carousel03_M_Graffiti3DKanbanSet02__Graffiti3DKanbanSet03');
        assert.ok(floor.active && floor.collidable && floor.paintable);
        assert.ok(signs.active && !signs.collidable && !signs.paintable);
        assert.equal(floor.material,signs.material);
        assert.equal(floor.ic,40*3);
        assert.equal(floor.ic+signs.ic,1812*3);
        assert.equal(floor.bounds[0][1],13);
        assert.equal(floor.bounds[1][1],13);
        assert.equal(geometry.collisionTriangles,130884+40);
        assert.equal(geometry.paintFaces,52407+4);
      }
      if (dir==='inkblot') {
        const display = parts.filter(o=>/^(Lft_UplandPartition|DObj_UplandSekko)_/.test(o.name));
        assert.equal(display.reduce((n,o)=>n+o.ic/3,0),3149);
        assert.ok(display.every(o=>o.collidable));
        assert.equal(display.filter(o=>o.paintable).length,2);
        assert.ok(display.find(o=>o.material.endsWith('_PegBoard')).paintable);
        assert.equal(stage.manifest.geometry.paintFaces,30108);
        assert.equal(stage.arrays.faceTriangles.length,41747);
        assert.equal(stage.manifest.gridCells,2236871);
        assert.ok(display.find(o=>o.material.endsWith('_UplandPartition')).paintable);
      }
    }
    const plan = repairs[dir];
    if (plan) assert.deepEqual(stage.extra.displayRepair, {
      baseStageSha256:plan.base, placedStageSha256:plan.source, faces:plan.faces.length,
    });
    assert.equal(stage.manifest?.id, dir, 'manifest must identify the expected stage');
    assertSourceTerrainObjects(stage.manifest);
    const mats = stage.manifest.materials || {};
    for (const o of stage.manifest.objects) {
      const matInfo = Object.prototype.hasOwnProperty.call(mats, o.material) ? mats[o.material] : undefined;
      if (o.collidable && classifyNativeDecorPolicy(o, matInfo)?.nonCollidable) {
        assert.doesNotMatch(o.material, /GroundGrass/i, `${dir}/${o.name} must not conflict with GroundGrass contract`);
      }
    }
  }
});

test('NativeLevel disables prebuilt foliage/decal collision without mutating source flags', async () => {
  const f = await nativeFixture({ includeCharacter: false });
  const { THREE } = f;
  const data = buildSyntheticStage([
    {
      name: 'Fld_Test_Floor__GroundRepeat',
      material: 'Fld_Test_GroundRepeat',
      tris: makeQuad(-6, -6, 6, 6, 0),
      bounds: [[-6, 0, -6], [6, 0, 6]],
      paintable: true,
      face: { origin: [-6, 0, -6], su: 12, sv: 12, nu: 12, nv: 12 },
    },
    {
      name: 'Fld_Upland03_grass3_1__GroundSealNukiSet_cp',
      material: 'Fld_Upland03_GroundSealNukiSet_cp',
      tris: makeVerticalQuadX(0, 0, 1.2, -2, 2),
      bounds: [[0, 0, -2], [0, 1.2, 2]],
      paintable: true,
    },
  ], {
    spawnPads: [[-3, 0, 0], [3, 0, 0]],
    bounds: { minX: -6, maxX: 6, minZ: -6, maxZ: 6 },
  });

  const flagsBefore = Uint8Array.from(data.flags);
  const L = new f.NativeLevel(data);
  const P = new f.NativePhysics(L);

  assert.deepEqual(data.flags, flagsBefore, 'source flags buffer remains immutable');
  assert.equal(data.manifest.objects[1].collidable, true, 'source manifest object remains immutable');

  // Horizontal ray through the grass blade at y=0.6 must pass unobstructed
  const hit = P.raycast(new THREE.Vector3(-2, 0.6, 0), new THREE.Vector3(1, 0, 0), 4);
  assert.equal(hit.hit, false, 'grass blade does not block raycasts');

  // Sphere sweep and capsule penetration must ignore the grass blade
  const sweep = L.triangleWorld.sweepSphere(new THREE.Vector3(-1, 0.6, 0), new THREE.Vector3(1, 0.6, 0), 0.35);
  assert.equal(sweep, null, 'grass blade does not block sphere sweeps');
  assert.equal(L.triangleWorld.capsulePenetration(new THREE.Vector3(0, 0.05, 0), 1.4, 0.35), 0, 'grass blade has zero capsule penetration');
});

test('NativePhysics.groundProbe inherits paintable floor under thin non-paintable tactile trim but not thick blocks or grates', async () => {
  const f = await nativeFixture({ includeCharacter: false });
  const data = buildSyntheticStage([
    {
      name: 'Fld_Test_Floor__GroundRepeat',
      material: 'Fld_Test_GroundRepeat',
      tris: makeQuad(-6, -6, 6, 6, 0),
      bounds: [[-6, 0, -6], [6, 0, 6]],
      paintable: true,
      face: { origin: [-6, 0, -6], su: 12, sv: 12, nu: 12, nv: 12 },
    },
    {
      // Thin tactile paving / trim 1.5 cm above floor
      name: 'Fld_Upland03_Trim__WallRepeat02_np',
      material: 'Fld_Upland03_WallRepeat02_np',
      tris: makeQuad(-1, -1, 1, 1, 0.015),
      bounds: [[-1, 0.015, -1], [1, 0.015, 1]],
      paintable: false,
    },
    {
      // Thick unpaintable block 20 cm above floor
      name: 'Fld_Upland03_Block__WallRepeat02_np',
      material: 'Fld_Upland03_WallRepeat02_np',
      tris: makeQuad(2, -1, 4, 1, 0.2),
      bounds: [[2, 0.2, -1], [4, 0.2, 1]],
      paintable: false,
    },
    {
      // Thin grate 2 cm above floor (must NOT inherit paint)
      name: 'Fld_Upland03_Grate__MeshFloor',
      material: 'Fld_Upland03_MeshFloor',
      tris: makeQuad(-4, -1, -2, 1, 0.02),
      bounds: [[-4, 0.02, -1], [-2, 0.02, 1]],
      paintable: false,
      grate: true,
    },
  ], {
    spawnPads: [[-5, 0, 0], [5, 0, 0]],
    bounds: { minX: -6, maxX: 6, minZ: -6, maxZ: 6 },
  });

  const L = new f.NativeLevel(data);
  const P = new f.NativePhysics(L);
  const g = new f.GroundHit();

  // Over thin tactile trim (0.015 m): keeps trim height, inherits floor face 0
  P.groundProbe(0, 0.015, 0, 0.35, 0.5, 0.3, g, false);
  assert.equal(g.hit, true);
  assert.ok(Math.abs(g.y - 0.015) < 1e-4, 'keeps physical trim height');
  assert.equal(g.face, 0, 'inherits paintable floor face beneath thin trim');
  assert.ok(Math.abs(g.u - 6) < 0.05 && Math.abs(g.v - 6) < 0.05, 'inherits exact floor UV');

  // Over thick unpaintable block (0.20 m): stays unpaintable (face = -1)
  P.groundProbe(3, 0.2, 0, 0.35, 0.5, 0.3, g, false);
  assert.equal(g.hit, true);
  assert.equal(g.face, -1, 'thick unpaintable block does not inherit floor paint');

  // Over grate (0.02 m, humanoid): stays unpaintable grate (face = -1)
  P.groundProbe(-3, 0.02, 0, 0.35, 0.5, 0.3, g, false);
  assert.equal(g.hit, true);
  assert.equal(g.grate, true);
  assert.equal(g.face, -1, 'grate does not inherit floor paint');

  // super.groundProbe fallback (wrapped physics.raycast) retains thin-trim paint inheritance
  const origRay = P.raycast.bind(P);
  P.raycast = (...args) => origRay(...args);
  P.groundProbe(0, 0.015, 0, 0.35, 0.5, 0.3, g, false);
  assert.equal(g.hit, true);
  assert.equal(g.face, 0, 'super.groundProbe fallback inherits paintable floor face beneath thin trim');
});

test('NativePhysics.groundProbe does not inherit paint through thin glass (flags & 8)', async () => {
  const f = await nativeFixture({ includeCharacter: false });
  const data = buildSyntheticStage([
    {
      name: 'Fld_Floor__GroundRepeat',
      material: 'Fld_Floor_GroundRepeat',
      tris: makeQuad(-6, -6, 6, 6, 0),
      bounds: [[-6, 0, -6], [6, 0, 6]],
      paintable: true,
      face: { origin: [-6, 0, -6], su: 12, sv: 12, nu: 12, nv: 12 },
    },
    {
      name: 'Fld_Skylight__WallWindow',
      material: 'Fld_Skylight_WallWindow',
      tris: makeQuad(-1, -1, 1, 1, 0.015),
      bounds: [[-1, 0.015, -1], [1, 0.015, 1]],
      paintable: false,
      glass: true,
    },
  ], {
    spawnPads: [[-5, 0, 0], [5, 0, 0]],
    bounds: { minX: -6, maxX: 6, minZ: -6, maxZ: 6 },
  });
  // Ensure flags & 8 is set on glass triangles
  for (let t = 0; t < data.objectIds.length; t++) if (data.objectIds[t] === 1) data.flags[t] |= 8;
  const L = new f.NativeLevel(data);
  const P = new f.NativePhysics(L);
  const g = new f.GroundHit();
  P.groundProbe(0, 0.015, 0, 0.35, 0.5, 0.3, g, false);
  assert.equal(g.hit, true);
  assert.equal(g.face, -1, 'walkable glass must not inherit floor paint');
  // Also verify on super.groundProbe fallback path
  const origRay = P.raycast.bind(P);
  P.raycast = (...args) => origRay(...args);
  P.groundProbe(0, 0.015, 0, 0.35, 0.5, 0.3, g, false);
  assert.equal(g.hit, true);
  assert.equal(g.face, -1, 'walkable glass must not inherit floor paint on super.groundProbe fallback');
});

test('buildNativeNav admits >3m cliff drops via L-shaped clearance while rejecting railings', async () => {
  const f = await nativeFixture({ includeCharacter: false });
  const data = buildSyntheticStage([
    // Upper deck at y = 4.1 for x in [0, 6]
    {
      name: 'Fld_Upper__GroundRepeat',
      material: 'Fld_Upper_GroundRepeat',
      tris: [
        ...makeQuad(0, -4, 6, 4, 4.1),
        // Vertical cliff wall at x = 0 from y = 1.0 to 4.1
        ...makeVerticalQuadX(0, 1.0, 4.1, -4, 4),
      ],
      bounds: [[0, 1.0, -4], [6, 4.1, 4]],
      paintable: true,
    },
    // Lower deck at y = 1.0 for x in [-6, 0]
    {
      name: 'Fld_Lower__GroundRepeat',
      material: 'Fld_Lower_GroundRepeat',
      tris: makeQuad(-6, -4, 0, 4, 1.0),
      bounds: [[-6, 1.0, -4], [0, 1.0, 4]],
      paintable: true,
    },
    // 1.0m railing along the cliff edge ONLY for z in [0, 4] (y = 4.1..5.1)
    {
      name: 'Fld_Railing__WallRepeat02_np',
      material: 'Fld_Railing_WallRepeat02_np',
      tris: makeVerticalQuadX(0, 4.1, 5.1, 0, 4),
      bounds: [[0, 4.1, 0], [0, 5.1, 4]],
      paintable: false,
    },
  ], {
    spawnPads: [[3, 4.1, -2], [-3, 1.0, -2]],
    bounds: { minX: -6, maxX: 6, minZ: -4, maxZ: 4 },
  });

  const L = new f.NativeLevel(data);
  const P = new f.NativePhysics(L);
  const N = new f.NavGraph(L, P);

  // Open cliff section (z < -0.5): must have drop edges from y=4.1 to y=1.0
  const openDrops = [];
  const railedDrops = [];
  for (const n of N.nodes) {
    if (!N.valid[n.id] || Math.abs(n.y - 4.1) > 0.2) continue;
    for (const e of n.nb) {
      if (e.type !== 'drop') continue;
      const m = N.nodes[e.to];
      if (Math.abs(m.y - 1.0) > 0.2) continue;
      if (n.z < -0.5) openDrops.push([n, m]);
      if (n.z > 0.5) railedDrops.push([n, m]);
    }
  }
  assert.ok(openDrops.length >= 2, 'open 3.1m cliff admits drop edges');
  assert.equal(railedDrops.length, 0, '1.0m railing blocks drop edges');
});

test('classifyNativeDecorPolicy protects opaque structural floors while matching alpha foliage and explicit decal sheets', () => {
  // Opaque foliage-named material without opacity/alpha must NOT be excluded (prevents floor holes)
  assert.equal(
    classifyNativeDecorPolicy({ name: 'Fld_Floor_1__PlantGround', material: 'Fld_PlantGround' }, { maps: {} }),
    null,
    'opaque PlantGround without opacity map stays solid'
  );
  assert.equal(
    classifyNativeDecorPolicy({ name: 'Fld_Floor_1__GrassFloor00', material: 'Fld_GrassFloor00' }, { maps: {} }),
    null,
    'opaque GrassFloor00 without opacity map stays solid'
  );
  // Opaque structural floor whose material name happens to end in Decal04 must NOT be excluded when mesh name is not a decal/sheet
  assert.equal(
    classifyNativeDecorPolicy({ name: 'Fld_MainFloor_1__Decal04', material: 'Fld_Decal04' }, { maps: {} }),
    null,
    'opaque non-decal mesh name stays solid'
  );
  // Explicit opaque sticker sheet (shipshape Decal04_sheet10) IS classified as non-collidable decor
  const sheetPol = classifyNativeDecorPolicy(
    { name: 'Fld_Twist00_Decal04_sheet10_1__Decal04', material: 'Fld_Twist00_Decal04' },
    { maps: {} }
  );
  assert.equal(sheetPol?.nonCollidable, true);
  assert.equal(sheetPol?.renderMesh, true);
  assert.equal(sheetPol?.suppressExclusivePaint, true);
  assert.equal(sheetPol?.suppressTurfScore, true);
  // Alpha-cutout foliage IS classified as non-collidable decor
  const foliagePol = classifyNativeDecorPolicy(
    { name: 'Fld_Yagara_Grass34_1__GrassFloor00', material: 'Fld_Yagara_GrassFloor00' },
    { maps: { opacity: 'textures/GrassFloor00_Opa.png' } }
  );
  assert.equal(foliagePol?.nonCollidable, true);
  // Structural Ground* terrain is always preserved even with opacity map
  assert.equal(
    classifyNativeDecorPolicy({ name: 'Fld_Terrain__GroundGrass', material: 'Fld_GroundGrass' }, { maps: { opacity: 'x.png' } }),
    null
  );
});

test('NativeLevel separates rendering, collision, ink splat, and Turf War area for non-collidable decor faces', async () => {
  const f = await nativeFixture({ includeCharacter: false });
  const data = buildSyntheticStage([
    {
      name: 'Fld_Floor__GroundRepeat',
      material: 'Fld_Floor_GroundRepeat',
      tris: makeQuad(-6, -6, 6, 6, 0),
      bounds: [[-6, 0, -6], [6, 0, 6]],
      paintable: true,
      face: { origin: [-6, 0, -6], su: 12, sv: 12, nu: 12, nv: 12 },
    },
    {
      // Exclusive non-collidable decor with a prebuilt paintable face
      name: 'Fld_Upland03_grass3_1__GroundSealNukiSet_cp',
      material: 'Fld_Upland03_GroundSealNukiSet_cp',
      tris: makeQuad(-2, -2, 2, 2, 0.35),
      bounds: [[-2, 0.35, -2], [2, 0.35, 2]],
      paintable: true,
      face: { origin: [-2, 0.35, -2], su: 4, sv: 4, nu: 4, nv: 4 },
    },
  ], {
    spawnPads: [[-4, 0, 0], [4, 0, 0]],
    bounds: { minX: -6, maxX: 6, minZ: -6, maxZ: 6 },
  });
  data.manifest.materials = {
    Fld_Floor_GroundRepeat: { maps: {} },
    Fld_Upland03_GroundSealNukiSet_cp: { maps: { opacity: 'textures/GroundSealNukiSet_Opa.png' } },
  };

  const L = new f.NativeLevel(data);
  // Floor face 0 remains paintable & turf; exclusive decor face 1 is excluded from paint/turf/hash
  assert.equal(L.faces[0].paintable, true);
  assert.equal(L.faces[0].turf, true);
  assert.equal(L.faces[1].paintable, false);
  assert.equal(L.faces[1].turf, false);
  assert.equal(L.blocks[1].nativeDecorExcluded, true);
  assert.equal(L.blocks[1].paint, false);
  // Spatial hash must not return the excluded decor face block
  const queried = L.queryBlocks(-2, -2, 2, 2, []);
  assert.ok(queried.includes(0), 'solid floor face block stays in spatial hash');
  assert.ok(!queried.includes(1), 'exclusive decor face block is excluded from spatial hash');
  // Paint layout & Turf War grid must only include the solid floor face
  const fakePaint = { level: L, size: 512, pad: 2, _tryPack() { return false; } };
  f.PaintSystem.prototype._layout.call(fakePaint, 8);
  f.PaintSystem.prototype._initGrid.call(fakePaint);
  assert.equal(fakePaint.paintFaces.length, 1);
  assert.equal(fakePaint.paintFaces[0].id, 0);
  assert.equal(fakePaint.turfTotal, 144);
});

test('buildNativeNav corrects lip-overhang drop edges to 2-cell landings using Actor footRadius', async () => {
  const f = await nativeFixture({ includeCharacter: false });
  // Grid step = 1.0, x0 = -5.5 -> node x values at -5.5, -4.5, ..., -0.5, +0.5, +1.5, ...
  // Upper deck at y = 5.0 extends from x = -0.35 to x = 6.0 (overhangs to x = -0.35, only 0.15m from node x = -0.5!).
  // Because PLAYER.footRadius = 0.30m > 0.15m, an Actor at x = -0.5 still stands on the y = 5.0 lip!
  // 2 cells away at x = -1.5 clears the lip cleanly and lands on y = 0.0.
  const data = buildSyntheticStage([
    {
      name: 'Fld_Upper__GroundRepeat',
      material: 'Fld_Upper_GroundRepeat',
      tris: [
        ...makeQuad(-0.35, -4, 6, 4, 5.0),
        ...makeVerticalQuadX(0.0, 0.0, 5.0, -4, 4),
      ],
      bounds: [[-0.35, 0.0, -4], [6, 5.0, 4]],
      paintable: true,
    },
    {
      name: 'Fld_Lower__GroundRepeat',
      material: 'Fld_Lower_GroundRepeat',
      tris: makeQuad(-6, -4, 0.0, 4, 0.0),
      bounds: [[-6, 0.0, -4], [0.0, 0.0, 4]],
      paintable: true,
    },
  ], {
    spawnPads: [[3, 5.0, 0], [-3, 0.0, 0]],
    bounds: { minX: -6, maxX: 6, minZ: -4, maxZ: 4 },
  });

  const L = new f.NativeLevel(data);
  const P = new f.NativePhysics(L);
  const N = new f.NavGraph(L, P);

  const edgeNodes = N.nodes.filter(n => N.valid[n.id] && Math.abs(n.y - 5.0) < 0.2 && Math.abs(n.x - 0.5) < 0.1);
  assert.ok(edgeNodes.length >= 2, 'upper edge nodes exist at x = 0.5');
  let oneCellLipDrops = 0, twoCellCorrectedDrops = 0;
  for (const n of edgeNodes) {
    for (const e of n.nb) {
      if (e.type !== 'drop') continue;
      const m = N.nodes[e.to];
      if (Math.abs(m.y - 0.0) > 0.2) continue;
      if (Math.abs(m.x - (-0.5)) < 0.1) oneCellLipDrops++;
      if (Math.abs(m.x - (-1.5)) < 0.1) twoCellCorrectedDrops++;
    }
  }
  assert.equal(oneCellLipDrops, 0, 'lip-caught 1-cell drop edge must not be admitted');
  assert.ok(twoCellCorrectedDrops >= 2, 'lip-overhang drop edge is corrected to 2-cell landing at x = -1.5');
});

test('NativeLevel handles mixed solid+decor faces with Uint32Array triangles without mutating source', async () => {
  const f = await nativeFixture({ includeCharacter: false });
  const { THREE } = f;
  const data = buildSyntheticStage([
    {
      name: 'Fld_Floor__GroundRepeat',
      material: 'Fld_Floor_GroundRepeat',
      tris: makeQuad(-6, -6, 6, 6, 0),
      bounds: [[-6, 0, -6], [6, 0, 6]],
      paintable: true,
      face: { origin: [-6, 0, -6], su: 12, sv: 12, nu: 12, nv: 12 },
    },
    {
      name: 'Fld_Upland03_grass3_1__GroundSealNukiSet_cp',
      material: 'Fld_Upland03_GroundSealNukiSet_cp',
      tris: makeQuad(-1, -1, 1, 1, 0.02),
      bounds: [[-1, 0.02, -1], [1, 0.02, 1]],
      paintable: true,
    },
  ], {
    spawnPads: [[-4, 0, 0], [4, 0, 0]],
    bounds: { minX: -6, maxX: 6, minZ: -6, maxZ: 6 },
  });
  data.manifest.materials = {
    Fld_Floor_GroundRepeat: { maps: {} },
    Fld_Upland03_GroundSealNukiSet_cp: { maps: { opacity: 'textures/Opa.png' } },
  };
  // Assign decor triangles (2, 3) to face 0 as a prebuilt Uint32Array subarray
  data.triangleFace[2] = 0;
  data.triangleFace[3] = 0;
  const origTris = Uint32Array.from([0, 1, 2, 3]);
  data.manifest.faces[0].triangles = origTris;

  const L = new f.NativeLevel(data);
  const P = new f.NativePhysics(L);
  // Face 0 is mixed: remains paintable & turf, filtered to solid triangles [0, 1] only
  assert.equal(L.faces[0].paintable, true);
  assert.equal(L.faces[0].turf, true);
  assert.ok(ArrayBuffer.isView(L.faces[0].triangles));
  assert.deepEqual(Array.from(L.faces[0].triangles), [0, 1]);
  // Source Uint32Array must never be mutated
  assert.deepEqual(Array.from(origTris), [0, 1, 2, 3]);
  // Collision ray passes through decor at y=0.02 and hits solid floor at y=0.00
  const hit = P.raycast(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0), 2);
  assert.equal(hit.hit, true);
  assert.ok(Math.abs(hit.point.y - 0.0) < 1e-4, 'raycast ignores non-collidable decor and hits solid floor');
});

test('buildNativeNav preserves shallow 0.52m drops and rejects 2-cell drops through grates or to level nodes', async () => {
  const f = await nativeFixture({ includeCharacter: false });
  // Case A: Shallow 0.52m drop (like crableg/umami) must NOT be falsely rejected as lip-caught
  const shallowData = buildSyntheticStage([
    {
      name: 'Fld_Upper__GroundRepeat',
      material: 'Fld_Upper_GroundRepeat',
      tris: [
        ...makeQuad(0.0, -3, 5, 3, 0.52),
        ...makeVerticalQuadX(0.0, 0.0, 0.52, -3, 3),
      ],
      bounds: [[0.0, 0.0, -3], [5, 0.52, 3]],
      paintable: true,
    },
    {
      name: 'Fld_Lower__GroundRepeat',
      material: 'Fld_Lower_GroundRepeat',
      tris: makeQuad(-5, -3, 0.0, 3, 0.0),
      bounds: [[-5, 0.0, -3], [0.0, 0.0, 3]],
      paintable: true,
    },
  ], {
    spawnPads: [[3, 0.52, 0], [-3, 0.0, 0]],
    bounds: { minX: -5, maxX: 5, minZ: -3, maxZ: 3 },
  });
  const Ls = new f.NativeLevel(shallowData);
  const Ps = new f.NativePhysics(Ls);
  const Ns = new f.NavGraph(Ls, Ps);
  const upperEdge = Ns.nodes.filter(n => Ns.valid[n.id] && Math.abs(n.y - 0.52) < 0.05 && Math.abs(n.x - 0.5) < 0.1);
  assert.ok(upperEdge.length >= 2);
  const shallowDrops = upperEdge.flatMap(n => n.nb.filter(e => e.type === 'drop' && Math.abs(Ns.nodes[e.to].x - (-0.5)) < 0.1));
  assert.ok(shallowDrops.length >= 2, 'shallow 0.52m 1-cell drop must not be falsely rejected by lip probe');

  // Case B: Overhanging lip with a chainlink grate wall at x=-0.5 must NOT admit 2-cell drop through the grate
  const grateData = buildSyntheticStage([
    {
      name: 'Fld_Upper__GroundRepeat',
      material: 'Fld_Upper_GroundRepeat',
      tris: [
        ...makeQuad(-0.35, -4, 6, 4, 5.0),
        ...makeVerticalQuadX(0.0, 0.0, 5.0, -4, 4),
      ],
      bounds: [[-0.35, 0.0, -4], [6, 5.0, 4]],
      paintable: true,
    },
    {
      name: 'Fld_GrateFence__Nukiami',
      material: 'Fld_GrateFence_Nukiami',
      tris: makeVerticalQuadX(-0.4, 5.0, 6.8, -4, 4),
      bounds: [[-0.4, 5.0, -4], [-0.4, 6.8, 4]],
      paintable: false,
      grate: true,
    },
    {
      name: 'Fld_Lower__GroundRepeat',
      material: 'Fld_Lower_GroundRepeat',
      tris: makeQuad(-6, -4, 0.0, 4, 0.0),
      bounds: [[-6, 0.0, -4], [0.0, 0.0, 4]],
      paintable: true,
    },
  ], {
    spawnPads: [[3, 5.0, 0], [-3, 0.0, 0]],
    bounds: { minX: -6, maxX: 6, minZ: -4, maxZ: 4 },
  });
  const Lg = new f.NativeLevel(grateData);
  const Pg = new f.NativePhysics(Lg);
  const Ng = new f.NavGraph(Lg, Pg);
  const grateEdge = Ng.nodes.filter(n => Ng.valid[n.id] && Math.abs(n.y - 5.0) < 0.2 && Math.abs(n.x - 0.5) < 0.1);
  const throughGrateDrops = grateEdge.flatMap(n => n.nb.filter(e => e.type === 'drop'));
  assert.equal(throughGrateDrops.length, 0, '2-cell drop must not pass through a chainlink grate fence');
});

test('body clearance ignores the same grass blades as the landing probe but rejects a solid overhang', async () => {
  const f = await nativeFixture({includeCharacter:false});
  const {THREE} = f;
  const position = new THREE.Vector3(0,4,0);
  for (const solid of [false,true]) {
    const material = solid ? 'Concrete' : 'Fld_Upland03_GroundSealNukiSet_cp';
    const data = buildSyntheticStage([
      {name:'Fld_Floor',material:'GroundGrassBase',tris:makeQuad(-4,-4,4,4,4),
       bounds:[[-4,4,-4],[4,4,4]],paintable:true,face:{origin:[-4,4,-4],su:8,sv:8}},
      {name:'Fld_Upland03_grass3_1__'+material,material,tris:makeQuad(-1,-1,1,1,4.6),
       bounds:[[-1,4.6,-1],[1,4.6,1]]},
    ],{spawnPads:[[-3,4,0],[3,4,0]],bounds:{minX:-4,maxX:4,minZ:-4,maxZ:4}});
    data.manifest.materials = {[material]:{hasAlpha:true}};
    const level = new f.NativeLevel(data), physics = new f.NativePhysics(level);
    assert.equal(physics.bodyFits(position,.35,.35,1.45),!solid);
    if (!solid) {
      const hit = physics.groundProbe(0,3.82,0,.625,.02,.24,physics.createGroundHit(),false);
      assert.equal(hit.hit,true);
      assert.equal(hit.y,4);
    }
  }
});
