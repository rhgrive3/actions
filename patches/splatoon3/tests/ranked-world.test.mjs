import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { convertSource } from '../../native-stages/runtime/source-convert.mjs';

const f = await fixture({
  fullRuntime: true,
  productionComposition: true,
  adaptRuntime: adaptBuildSource,
  extraExports: `
    export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
    export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
    export { LAYOUT as BLOCKOUT_SCORCH } from './patches/splatoon3/stage/scorch-layout.mjs';
    export { createRankedStage, RankedWorld } from './patches/splatoon3/runtime/ranked/world.mjs';
    export { NativeLevel, NativePhysics } from './patches/native-stages/runtime/engine.mjs';
    export { NativeInkMesh } from './patches/native-stages/runtime/native-ink-chunks.mjs';
    export { nativeInkGeometry } from './patches/native-stages/runtime/native-render.mjs';
    export { Match } from './inkwave-public/src/game/match.js';
    export { installRanked } from './patches/splatoon3/runtime/ranked/install.mjs';
    export { RankedEngine } from './patches/splatoon3/runtime/ranked/engine.mjs';
    export { ZonesRule } from './patches/splatoon3/runtime/ranked/zones.mjs';
  `,
});

const MAP_IDS = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
const closeTo = (a, b, epsilon = 1e-5) => Math.abs(a - b) <= epsilon;

function makeMap(id) {
  // A production build replaces the scorch layout with an empty native-stage
  // loading descriptor. This suite exercises the five blockout geometries;
  // the native descriptor requires its separate asynchronous world loader.
  const layout = id === 'scorch' && f.MAP_LAYOUTS[id].nativeSource ? f.BLOCKOUT_SCORCH : f.MAP_LAYOUTS[id];
  const level = new f.Level(layout, f.map3ArtColliders(layout));
  const physics = new f.Physics(level);
  Object.assign(f.G, { level, physics, scene: new f.THREE.Scene(), time: 0 });
  return { level, physics, stage: f.createRankedStage(f.G) };
}

function objectivePoints(stage) {
  return [
    ...stage.zones.map(zone => zone.center),
    stage.rainmaker.center,
    ...stage.rainmaker.checkpoints.flat(),
    ...stage.rainmaker.goals,
    ...stage.clams.spawns,
    ...stage.clams.goals,
  ];
}

function assertMirrorPairs(team0, team1, label) {
  assert.equal(team0.length, team1.length, `${label} count`);
  for (let i = 0; i < team0.length; i++) {
    assert.ok(closeTo(team0[i][0], -team1[i][0]), `${label} x mirror at ${i}`);
    assert.ok(closeTo(team0[i][2], -team1[i][2]), `${label} z mirror at ${i}`);
  }
}

function assertSymmetric(points, label) {
  for (const point of points) {
    assert.ok(points.some(other => closeTo(point[0], -other[0]) && closeTo(point[2], -other[2])),
      `${label} contains the 180-degree mirror of ${point}`);
  }
}

function assertTowerSweepClear(level, stage) {
  const path = stage.tower.path;
  const half = stage.tower.halfSize;
  const point = new f.THREE.Vector3();
  const query = [];
  for (let segment = 1; segment < path.length; segment++) {
    const a = path[segment - 1], b = path[segment];
    const distance = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const steps = Math.max(1, Math.ceil(distance / 0.2));
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const length = Math.hypot(dx, dz) || 1;
    for (let step = 0; step <= steps; step++) {
      const t = step / steps;
      const x = a[0] + dx * t, y = a[1] + (b[1] - a[1]) * t, z = a[2] + dz * t;
      for (const side of [-1, 0, 1]) for (const forward of [-1, 0, 1]) {
        const localX = side * half, localZ = forward * half;
        const px = x + localX * dz / length + localZ * dx / length;
        const pz = z - localX * dx / length + localZ * dz / length;
        for (const lift of [0.005, 0.12, 0.235]) {
          point.set(px, y - 0.12 + lift, pz);
          const ids = level.queryBlocks(px - 0.01, pz - 0.01, px + 0.01, pz + 0.01, query);
          const blocking = ids.find(id => level.pointInBlock(level.blocks[id], point, 0));
          assert.equal(blocking, undefined,
            `${stage.id} tower deck intersects ${level.blocks[blocking]?.tag || blocking} at ${px.toFixed(2)},${point.y.toFixed(2)},${pz.toFixed(2)}`);
        }
      }
    }
  }
}

test('ranked stage coordinates use reachable live floors, symmetric routes, and clear swept tower volumes', () => {
  assert.ok(f.MAP_LAYOUTS.range, 'practice range remains registered outside battle stage selection');
  // Inkbox Depot is the 2v2 / 1v1 mode's own stage, registered outside MAPS like the range.
  assert.ok(f.MAP_LAYOUTS.depot, 'Inkbox Depot remains registered outside battle stage selection');
  for (const id of MAP_IDS) assert.ok(f.MAP_LAYOUTS[id], `${id} remains registered`);
  for (const [id, layout] of Object.entries(f.MAP_LAYOUTS)) {
    if (id !== 'range' && id !== 'depot' && !MAP_IDS.includes(id)) assert.equal(layout.nativeSource, true, `${id} is a native loading descriptor`);
  }
  for (const id of MAP_IDS) {
    const { level, physics, stage } = makeMap(id);
    assert.equal(stage.id, id);
    assert.match(stage.calibration, /not retail stage collision data/);
    assert.ok(stage.tower.path.length > 2);
    assert.ok(stage.tower.centerIndex > 0 && stage.tower.centerIndex < stage.tower.path.length - 1);
    assert.ok(stage.tower.path.at(-1)[2] > stage.tower.path[0][2], `${id} team 0 advances toward +Z`);
    assertMirrorPairs(stage.rainmaker.checkpoints[0], stage.rainmaker.checkpoints[1], `${id} Rainmaker checkpoints`);
    assertMirrorPairs([stage.rainmaker.goals[0]], [stage.rainmaker.goals[1]], `${id} Rainmaker goals`);
    assertSymmetric(stage.clams.spawns, `${id} clam spawns`);

    for (const [index, point] of objectivePoints(stage).entries()) {
      assert.ok(Number.isFinite(level.groundHeight(point[0], point[2])), `${id} objective ${index} has live floor`);
      const hit = new f.GroundHit();
      physics.groundProbe(point[0], point[1] + 0.2, point[2], 0.8, 0.5, 0.3, hit, false);
      assert.equal(hit.hit, true, `${id} objective ${index} is reachable by the live ground probe`);
    }
    assertTowerSweepClear(level, stage);
  }
});

function paintRenderer(THREE) {
  const state = { target: null, viewport: [0, 0, 1024, 1024], scissor: [0, 0, 1024, 1024], scissorTest: false };
  return {
    state,
    scissorClears: [],
    capabilities: { getMaxAnisotropy: () => 1 },
    getRenderTarget: () => state.target,
    setRenderTarget(target) { state.target = target; },
    getViewport: out => out.set(...state.viewport),
    setViewport(...args) { state.viewport = args; },
    getScissor: out => out.set(...state.scissor),
    setScissor(...args) { state.scissor = args; },
    getScissorTest: () => state.scissorTest,
    setScissorTest(enabled) { state.scissorTest = enabled; },
    getClearColor: color => color.setHex(0),
    getClearAlpha: () => 1,
    setClearColor() {},
    clear() { if (state.scissorTest) this.scissorClears.push(state.scissor.slice()); },
    render() {}, // CPU fixture: GPU draw calls do not alter the live paint grid.
    THREE,
  };
}

test('zone capture uses the live paint grid and reaches full exposed turf coverage', () => {
  const { level, stage } = makeMap('kelpline');
  const paint = new f.PaintSystem(paintRenderer(f.THREE), level, { atlasSize: 1024, cell: 0.5 });
  f.G.paint = paint;
  const world = new f.RankedWorld({ G: f.G, THREE: f.THREE, Hit: f.Hit }, { mode: 'zones', actors: [] }, stage);

  assert.ok(world._zoneCells.every(cells => cells.length > 0));
  assert.ok(world._zoneCells.every(cells => cells.every(entry => entry.face.n.y > 0.7 && !paint.dead[entry.cell])));
  world.captureZone(0, 0);
  world.captureZone(1, 1);
  const coverage = world.zoneCoverage();
  assert.ok(coverage[0][0] >= 0.7, `team 0 captures ${coverage[0][0] * 100}% of zone 0`);
  assert.ok(coverage[1][1] >= 0.7, `team 1 captures ${coverage[1][1] * 100}% of zone 1`);
  assert.equal(world.towerBlock, undefined, 'zones mode has no physical tower');
  assert.equal(world.zoneGroup.children.length, stage.zones.length);
  world.dispose();
  paint.dispose?.();
});

test('a calibrated floor band excludes box tops and other storeys from zone scoring and capture paint', () => {
  const { level, stage } = makeMap('kelpline');
  stage.zones = [{ center: [0, 0, 0], size: [13, 11] }];
  const paint = new f.PaintSystem(paintRenderer(f.THREE), level, { atlasSize: 1024, cell: 0.5 });
  f.G.paint = paint;
  const api = { G: f.G, THREE: f.THREE, Hit: f.Hit };
  const projected = new f.RankedWorld(api, { mode: 'zones', actors: [] }, stage);
  const otherFloors = projected._zoneCells[0].filter(cell => Math.abs(cell.center.y - stage.zones[0].center[1]) > 0.75)
    .map(cell => cell.cell);
  assert.ok(otherFloors.length > 0, 'the unbounded projected area really contains elevated geometry');
  projected.dispose();
  stage.zones[0].heightTolerance = 0.75;
  const band = new f.RankedWorld(api, { mode: 'zones', actors: [] }, stage);
  assert.ok(band._zoneCells[0].every(cell => Math.abs(cell.center.y - stage.zones[0].center[1]) <= 0.75));
  band.captureZone(0, 0);
  assert.ok(band.zoneCoverage()[0][0] >= 0.99);
  assert.ok(otherFloors.every(cell => paint.grid[cell] === 0), 'capturing the marked floor must not paint another storey');
  band.dispose(); paint.dispose?.();
});

test('moving tower paint face fits every map atlas and follows a Physics support face', () => {
  for (const id of MAP_IDS) {
    const { level, physics, stage } = makeMap(id);
    const paint = new f.PaintSystem(paintRenderer(f.THREE), level, { atlasSize: 1024, maxDensity: 18, cell: 0.25 });
    f.G.paint = paint;
    const world = new f.RankedWorld({ G: f.G, THREE: f.THREE, Physics: f.Physics, Hit: f.Hit }, { mode: 'tower', actors: [] }, stage);
    assert.equal(world.towerPaintReady, true, `${id} has a dynamic tower paint region`);
    const atlas = world.towerPaintFace.atlas;
    for (const face of paint.paintFaces) {
      if (face === world.towerPaintFace || !face.atlas) continue;
      const other = face.atlas;
      const overlaps = atlas.x < other.x + other.w && atlas.x + atlas.w > other.x
        && atlas.y < other.y + other.h && atlas.y + atlas.h > other.y;
      assert.equal(overlaps, false, `${id} dynamic atlas rectangle does not overwrite static face ${face.id}`);
    }
    const p = world.towerBlock.center;
    const support = new f.GroundHit();
    physics.groundProbe(p.x, world._towerDeckTop, p.z, 0.4, 0.5, 0.2, support, false);
    assert.equal(support.hit, true, `${id} tower deck is a Physics floor`);
    assert.equal(support.block, world.towerBlockId);
    assert.equal(support.face, world.towerPaintFace.id, `${id} floor contact resolves to the dynamic paint face`);
    world.dispose();
    paint.dispose?.();
    f.G.paint = null;
  }
});

test('tower world installs a live moving collider and carries only riders inside its deck volume', () => {
  const { level, physics, stage } = makeMap('tidewater');
  const renderer = paintRenderer(f.THREE);
  // The smallest production paint atlas (config.js low/medium: 2048, main.js
  // density 18). The 1024 fixture is not a shipped size, and the 2026-12
  // Tidewater terraces filled its last free rows.
  const paint = new f.PaintSystem(renderer, level, { atlasSize: 2048, maxDensity: 18, cell: 0.25 });
  f.G.paint = paint;
  const actor = {
    nid: 'rider-1', team: 0, slot: 0, alive: true, grounded: true,
    pos: new f.THREE.Vector3(), ground: new f.GroundHit(), smoothY: 0,
    character: { root: { position: new f.THREE.Vector3() } },
  };
  const match = { mode: 'tower', actors: [actor] };
  const world = new f.RankedWorld({ G: f.G, THREE: f.THREE, Physics: f.Physics, Hit: f.Hit }, match, stage);
  assert.equal(world.towerPaintReady, true, 'the tower top is registered as a native paintable turf face');
  assert.equal(level.faces[world.towerPaintFace.id], world.towerPaintFace);
  assert.ok(paint.paintFaces.includes(world.towerPaintFace));
  assert.ok(world.towerInkMesh.visible, 'the dynamic deck samples the native PaintSystem atlas');
  assert.ok(world.towerPaintFace.atlas.h <= paint.size - world.towerPaintFace.atlas.y,
    'the dynamic face uses the unused atlas strip without moving static rectangles');

  const initial = stage.tower.path[stage.tower.centerIndex];
  const face = world.towerPaintFace;
  const splatAt = face.origin.clone()
    .addScaledVector(face.u, face.su * 0.5 + 0.68)
    .addScaledVector(face.v, face.sv * 0.5)
    .addScaledVector(face.n, 0.06);
  const owned = paint.splat(splatAt, 0.58, 0, { face: face.id, seed: 0.37, kind: 'blast', instant: true });
  assert.ok(owned > 0, 'native PaintSystem.splat claims turf cells on the moving floor');
  assert.equal(paint.sampleWorld(face.id, splatAt), 1, 'face sampling sees team ownership');
  assert.ok(paint.coverage()[0] > 0, 'the moving floor contributes to native team turf totals');

  const poleId = world.towerPoleBlockId;
  assert.equal(level.blocks[poleId].tag, 'ranked-tower-pole');
  const poleCenter = level.blocks[poleId].center;
  const poleRay = physics.segment(
    new f.THREE.Vector3(poleCenter.x - 0.6, poleCenter.y, poleCenter.z),
    new f.THREE.Vector3(poleCenter.x + 0.6, poleCenter.y, poleCenter.z),
    new f.Hit(), false,
  );
  assert.equal(poleRay.hit, true, 'the visible central pole has a live Physics collider');
  assert.equal(poleRay.block, poleId);
  assert.equal(level.blocks[poleId].faces.every(id => id === -1), true, 'the pole collider itself is not paintable');

  actor.pos.set(initial[0], initial[1], initial[2] + 0.2);
  physics.groundProbe(actor.pos.x, actor.pos.y + 0.2, actor.pos.z, 0.8, 0.5, 0.3, actor.ground, false);
  assert.equal(actor.ground.hit, true);
  assert.equal(actor.ground.block, world.towerBlockId);
  actor._rankedOnTower = true;

  const targetIndex = Math.min(stage.tower.path.length - 1, stage.tower.centerIndex + 4);
  const target = stage.tower.path[targetIndex];
  const engine = { rule: { state: { position: target.slice(), progress: targetIndex / (stage.tower.path.length - 1) } } };
  world.beforeActors(engine, 1 / 60);
  assert.ok(closeTo(actor.pos.z, target[2] + 0.2, 1e-4), 'the moving deck displaces a grounded rider');
  assert.equal(actor._rankedOnTower, true);
  const movedSplatAt = face.origin.clone()
    .addScaledVector(face.u, face.su * 0.5 + 0.68)
    .addScaledVector(face.v, face.sv * 0.5)
    .addScaledVector(face.n, 0.06);
  assert.equal(paint.sampleWorld(face.id, movedSplatAt), 1, 'ink ownership stays on the same local floor cells as the tower moves');

  actor.grounded = false;
  actor.ground.hit = false;
  const jumpTarget = stage.tower.path[Math.min(stage.tower.path.length - 1, targetIndex + 2)];
  engine.rule.state.position = jumpTarget.slice();
  engine.rule.state.progress = Math.min(1, (targetIndex + 2) / (stage.tower.path.length - 1));
  world.beforeActors(engine, 1 / 60);
  assert.equal(actor._rankedOnTower, true, 'jump latch persists while the actor stays over the deck');

  actor.pos.x = jumpTarget[0] + stage.tower.halfSize + 1;
  const beforeExit = actor.pos.clone();
  world.beforeActors(engine, 1 / 60);
  assert.equal(actor._rankedOnTower, false, 'jump latch clears after leaving the deck volume');
  assert.ok(actor.pos.distanceTo(beforeExit) < 1e-6, 'an actor outside the deck is not carried');

  const blockId = world.towerBlockId;
  const oldFaceCount = level.faces.length - 1;
  const oldPaintCellCount = paint.grid.length - face.nu * face.nv;
  world.dispose();
  assert.equal(level.blocks.some(block => block.id === blockId && block.tag === 'ranked-tower' && block.solid), false);
  assert.equal(level.blocks.some(block => block.tag === 'ranked-tower-pole' && block.solid), false);
  assert.equal(level.faces.length, oldFaceCount, 'disposing the moving world unregisters its dynamic face');
  assert.equal(paint.grid.length, oldPaintCellCount, 'disposing the moving world restores the prior native paint grid');
  assert.ok(renderer.scissorClears.some(rect => rect[0] === face.atlas.x && rect[1] === face.atlas.y
    && rect[2] === face.atlas.w && rect[3] === face.atlas.h), 'disposal clears the dynamic ink atlas region for a rematch');
  paint.dispose?.();
  f.G.paint = null;
});

test('objective visuals stay mode-specific and Rainmaker markers reflect rule state', () => {
  const { level, stage } = makeMap('tidewater');
  const rainmaker = new f.RankedWorld({ G: f.G, THREE: f.THREE }, { mode: 'rainmaker', actors: [] }, stage);
  rainmaker.update({ rule: { state: {
    pos: stage.rainmaker.center.slice(), carrier: null, dropped: false,
    barrier: { active: true, health: 0, max: 1000, team: 1 },
    checkpoint: { passed: [true, false], choice: [0, null], goalOpen: [false, true] },
  } } }, 1 / 60);
  assert.equal(rainmaker.towerBlock, undefined);
  assert.equal(rainmaker.zoneGroup.children.length, 0);
  assert.equal(rainmaker.rainmakerMarkers.checkpoints.length, 2);
  assert.equal(rainmaker.rainmakerMarkers.goals.length, 2);
  assert.equal(rainmaker.rainmakerCore.position.y, 1);
  assert.ok(rainmaker.rainmakerShield.scale.x > 1, 'a pressured barrier grows to its collision radius');
  assert.equal(rainmaker.rainmakerShield.material.color.getHex(), rainmaker.teamInk[1]);
  assert.equal(rainmaker.rainmakerMarkers.checkpoints[0].group.userData.passed, true);
  assert.equal(rainmaker.rainmakerMarkers.goals[1].group.userData.open, true);
  assert.equal(rainmaker.rainmakerCarrier.visible, false);
  const holder = { nid: 'marker-holder', alive: true, team: 0, pos: new f.THREE.Vector3(2, 0, 3) };
  rainmaker.match.actors.push(holder);
  const held = { pos: [2, 0, 3], carrier: holder.nid, holderRemaining: 58.2, barrier: { active: false } };
  rainmaker.update({ rule: { state: held } }, 1 / 60);
  assert.equal(rainmaker.rainmakerCarrier.visible, true);
  assert.equal(rainmaker.rainmakerCarrier.userData.symbol, 'anchor-shield');
  assert.equal(rainmaker.rainmakerCarrier.material.uniforms.uSeconds.value, 59);
  held.holderRemaining = 12; holder.pos.x = 4;
  rainmaker.update({ rule: { state: held } }, 1 / 120);
  assert.equal(rainmaker.rainmakerCarrier.material.uniforms.uSeconds.value, 12);
  assert.equal(rainmaker.rainmakerCarrier.position.x, 4);
  held.carrier = null; rainmaker.update({ rule: { state: held } }, 1 / 30);
  assert.equal(rainmaker.rainmakerCarrier.visible, false);
  rainmaker.dispose();

  const clams = new f.RankedWorld({ G: f.G, THREE: f.THREE }, { mode: 'clams', actors: [] }, stage);
  clams.update({ rule: { state: { clams: [{ id: 'c1', kind: 'small', pos: [1, 0, 1], carrier: null }], inventories: {}, baskets: [] } } }, 1 / 60);
  assert.ok(clams.baskets.length === 2);
  assert.equal(clams.rainmaker, undefined);
  assert.equal(clams.towerBlock, undefined);
  assert.equal(clams._clamMarkers.get('c1').mesh.visible, true);
  clams.dispose();
  assert.equal(level.blocks.some(block => block.tag === 'ranked-tower' && block.solid), false);
});


test('non-Tower teardown retains live spatial query order across five stages and wrap', () => {
  for (const id of MAP_IDS) for (const mode of ['zones', 'rainmaker', 'clams']) {
    const { level } = makeMap(id);
    Object.assign(f.G, { level, physics: new f.Physics(level), paint: null, scene: new f.THREE.Scene() });
    const stage = f.createRankedStage(f.G, mode);
    const world = new f.RankedWorld({ G: f.G, THREE: f.THREE, Hit: f.Hit }, { mode, actors: [] }, stage);
    const B = level.bounds, queries = [];
    for (let x = B.minX; x <= B.maxX; x += 5) for (let z = B.minZ; z <= B.maxZ; z += 5) queries.push([x - 3, z - 3, x + 3, z + 3]);
    const before = queries.map(q => Array.from(level.queryBlocks(...q, [])));
    const buffer = level.blockStamp;
    world.dispose();
    assert.equal(level.blockStamp, buffer, id + ' ' + mode + ' retains owned buffer');
    assert.deepEqual(queries.map(q => Array.from(level.queryBlocks(...q, []))), before);
    level._stamp = 0xffffffff;
    assert.deepEqual(queries.map(q => Array.from(level.queryBlocks(...q, []))), before, 'safe native stamp wrap');
  }
});

test('Rainmaker snapshot refresh does not advance spin and keeps immediate presentation', () => {
  const {stage}=makeMap('tidewater');
  for(const hz of [30,60,120]){
    const actor={nid:7,team:0,pos:new f.THREE.Vector3(3,4,5)};
    const world=new f.RankedWorld({G:f.G,THREE:f.THREE},{mode:'rainmaker',actors:[actor]},stage);
    const state={pos:[1,2,3],carrier:null,barrier:{active:true,health:1000,max:1000,team:1},checkpoint:{passed:[false,false],choice:[null,null],goalOpen:[false,false]}};
    const engine={rule:{state}},before=JSON.stringify(engine);
    for(let frame=0;frame<hz;frame++){world.update(engine,1/hz);if(frame%6===0)world.update(engine,0);}
    assert.ok(Math.abs(world.rainmaker.rotation.y-1.08)<1e-12);
    assert.equal(JSON.stringify(engine),before,'presentation never mutates rule state');
    const rotation=world.rainmaker.rotation.y;
    for(const dt of [0,-1,NaN,Infinity])world.update(engine,dt);
    assert.equal(world.rainmaker.rotation.y,rotation);
    state.pos=[9,8,7];state.barrier.health=0;world.update(engine,0);
    assert.deepEqual([...world.rainmaker.position.toArray()],[9,8,7]);
    assert.ok(world.rainmakerShield.scale.x>1);
    assert.equal(world.rainmaker.rotation.y,rotation);
    state.carrier=7;world.update(engine,0);
    assert.equal(world.rainmaker.rotation.y,0);
    assert.deepEqual([...world.rainmaker.position.toArray()],[3,4,5]);
    world.dispose();
  }
});

test('tower outer grate lets squids and skipGrates shots pass through while carrying standing human riders', () => {
  const { level, physics, stage } = makeMap('tidewater');
  const paint = new f.PaintSystem(paintRenderer(f.THREE), level, { atlasSize: 2048, maxDensity: 18, cell: 0.25 });
  f.G.paint = paint;
  const actor = {
    id: 'grate-rider',
    alive: true,
    team: 0,
    pos: new f.THREE.Vector3(),
    grounded: true,
    ground: { hit: false, block: -1, face: -1, y: 0, grate: false },
  };
  const world = new f.RankedWorld({ G: f.G, THREE: f.THREE, Hit: f.Hit }, { mode: 'tower', actors: [actor] }, stage);
  const start = stage.tower.path[0].slice();
  const engine = { rule: { state: { position: start.slice(), progress: 0, owner: 0, phase: 'moving', riders: [0, 0] } } };
  world.beforeActors(engine, 1 / 60);

  // Core vs grate geometry & paint face coverage
  assert.equal(world.towerBlock.grate, false, 'central tower core is solid');
  assert.equal(world.towerGrateBlocks.length, 4, 'four outer grate strips surround the solid core');
  for (const gb of world.towerGrateBlocks) {
    assert.equal(gb.grate, true, 'outer grate strip has grate=true');
    assert.equal(gb.paint, false, 'outer grate strip is non-inkable');
    assert.equal(gb.tag, 'ranked-tower-grate');
  }
  assert.ok(Math.abs(world.towerPaintFace.su - world._towerCoreHalfW * 2) < 1e-4, 'paint face width matches solid core only');
  assert.ok(Math.abs(world.towerPaintFace.sv - world._towerCoreHalfL * 2) < 1e-4, 'paint face length matches solid core only');

  const topY = world._towerDeckTop;
  const ax = world.towerBlock.axes[0];
  const az = world.towerBlock.axes[2];
  const worldPt = (lx, lz) => new f.THREE.Vector3(
    world.towerBlock.center.x + ax.x * lx + az.x * lz,
    topY,
    world.towerBlock.center.z + ax.z * lx + az.z * lz,
  );

  // Solid center core supports both human and squid, and blocks skipGrates rays
  const corePt = worldPt(world._towerCoreHalfW * 0.5, 0);
  const coreHuman = new f.GroundHit();
  physics.groundProbe(corePt.x, topY + 0.05, corePt.z, 0.4, 0.6, 0.12, coreHuman, false);
  assert.equal(coreHuman.hit, true);
  assert.equal(coreHuman.block, world.towerBlockId);
  assert.equal(coreHuman.grate, false);

  const coreSquid = new f.GroundHit();
  physics.groundProbe(corePt.x, topY + 0.05, corePt.z, 0.4, 0.6, 0.12, coreSquid, true);
  assert.equal(coreSquid.hit, true, 'squid stays supported on the solid central core');
  assert.equal(coreSquid.block, world.towerBlockId);
  assert.equal(coreSquid.grate, false);

  const coreRay = new f.Hit();
  physics.raycast(new f.THREE.Vector3(corePt.x, topY + 1.0, corePt.z), new f.THREE.Vector3(0, -1, 0), 1.5, coreRay, true);
  assert.equal(coreRay.hit, true, 'skipGrates ray hits the solid central core');
  assert.equal(coreRay.block, world.towerBlockId);

  // All 4 outer grate strips: human stands on them, squid & skipGrates rays pass straight through
  const grateMidX = (world._towerCoreHalfW + world._towerHalfWidth) * 0.5;
  const grateMidZ = (world._towerCoreHalfL + world._towerHalfLength) * 0.5;
  const grateSamples = [
    [0, +grateMidZ],
    [0, -grateMidZ],
    [+grateMidX, 0],
    [-grateMidX, 0],
  ];
  for (const [lx, lz] of grateSamples) {
    const pt = worldPt(lx, lz);
    const humanG = new f.GroundHit();
    physics.groundProbe(pt.x, topY + 0.05, pt.z, 0.4, 0.6, 0.12, humanG, false);
    assert.equal(humanG.hit, true, `human stands on outer grate (${lx.toFixed(2)}, ${lz.toFixed(2)})`);
    assert.equal(humanG.grate, true, 'human ground hit reports grate=true');
    assert.ok(world.towerGrateBlockIds.includes(humanG.block), 'hit block is one of the tower grate strips');
    assert.ok(Math.abs(humanG.y - topY) < 0.03, 'grate top matches deck top');

    const squidG = new f.GroundHit();
    physics.groundProbe(pt.x, topY + 0.05, pt.z, 0.4, 0.35, 0.12, squidG, true);
    assert.equal(squidG.hit && world.towerGrateBlockIds.includes(squidG.block), false, 'squid groundProbe ignores outer grate');
    assert.ok(!squidG.hit || squidG.y < topY - 0.18, 'squid falls through outer grate without support at deck height');

    // Capsule collision: human is pushed up onto the grate, squid passes straight through
    const capOut = { groundNormal: new f.THREE.Vector3(), wallNormal: new f.THREE.Vector3() };
    const humanCapPos = new f.THREE.Vector3(pt.x, topY - 0.08, pt.z);
    physics.collideCapsule(humanCapPos, 0.22, 0.9, capOut, 3, false);
    assert.equal(capOut.ground, true, 'human capsule collides with outer grate as ground');
    assert.ok(world.towerGrateBlockIds.includes(capOut.groundBlock), 'human capsule groundBlock is an outer grate strip');
    const squidCapPos = new f.THREE.Vector3(pt.x, topY - 0.08, pt.z);
    physics.collideCapsule(squidCapPos, 0.22, 0.45, capOut, 3, true);
    assert.equal(capOut.ground, false, 'squid capsule ignores outer grate');
    assert.ok(Math.abs(squidCapPos.y - (topY - 0.08)) < 1e-6, 'squid capsule passes straight through outer grate');

    // skipGrates ray (ink/shots) passes straight through the outer grate
    const shotRay = new f.Hit();
    physics.raycast(new f.THREE.Vector3(pt.x, topY + 0.5, pt.z), new f.THREE.Vector3(0, -1, 0), 0.9, shotRay, true);
    assert.equal(shotRay.hit && world.towerGrateBlockIds.includes(shotRay.block), false, 'skipGrates ray passes through outer grate');
  }

  // Human rider standing on an outer grate strip is carried as the Tower moves
  const ridePt = worldPt(0, +grateMidZ);
  const rideHit = new f.GroundHit();
  physics.groundProbe(ridePt.x, topY + 0.05, ridePt.z, 0.4, 0.6, 0.12, rideHit, false);
  actor.pos.set(ridePt.x, rideHit.y, ridePt.z);
  actor.grounded = true;
  actor.ground = { hit: true, block: rideHit.block, face: rideHit.face, y: rideHit.y, grate: rideHit.grate };
  world.beforeActors(engine, 1 / 60);
  const beforePos = actor.pos.clone();

  const nextIdx = Math.min(stage.tower.path.length - 1, 2);
  engine.rule.state.position = stage.tower.path[nextIdx].slice();
  engine.rule.state.progress = nextIdx / (stage.tower.path.length - 1);
  world.beforeActors(engine, 1 / 60);
  assert.equal(actor._rankedOnTower, true, 'human standing on outer grate is latched as a rider');
  assert.ok(actor.pos.distanceTo(beforePos) > 0.1, 'human standing on outer grate is carried with the moving tower');
  assert.equal(world.isTowerSurfaceBlock(world.towerBlockId), true);
  assert.equal(world.isTowerSurfaceBlock(rideHit.block), true);
  assert.equal(world.isTowerSurfaceBlock(world.towerPoleBlockId), false);

  // Turning into a squid on the outer grate unlatches immediately instead of being carried 0.32m below deck
  actor.form = 'squid';
  actor.grounded = false;
  actor.ground.hit = false;
  actor.pos.y = world._towerDeckTop - 0.04;
  actor.vel = new f.THREE.Vector3(0, -1.5, 0);
  const fallingPos = actor.pos.clone();
  const nextIdx2 = Math.min(stage.tower.path.length - 1, nextIdx + 2);
  engine.rule.state.position = stage.tower.path[nextIdx2].slice();
  engine.rule.state.progress = nextIdx2 / (stage.tower.path.length - 1);
  world.beforeActors(engine, 1 / 60);
  assert.equal(actor._rankedOnTower, false, 'squid falling through outer grate unlatches immediately');
  assert.ok(actor.pos.distanceTo(fallingPos) < 1e-6, 'squid falling through outer grate is not carried laterally');

  // Disposal removes all 4 grate blocks cleanly from level.blocks and level.hash
  const grateIds = world.towerGrateBlockIds.slice();
  world.dispose();
  assert.equal(level.blocks.some(b => b.tag === 'ranked-tower-grate' && b.solid), false, 'disposal removes all tower grate blocks');
  for (const gid of grateIds) {
    assert.equal(level.hash.some(bucket => bucket.includes(gid)), false, `hash buckets cleared for grate block ${gid}`);
  }
  paint.dispose?.();
  f.G.paint = null;
});

test('native zone capture excludes duplicate judge cells without changing grid ownership or the floor band',()=>{
  const {Vector3}=f.THREE;
  const face=(grid,y=0)=>({turf:true,grid,nu:2,nv:2,cu:.5,cv:.5,
    origin:new Vector3(0,y,0),n:new Vector3(0,1,0),u:new Vector3(1,0,0),v:new Vector3(0,0,1)});
  const stage={zones:[{center:[.5,0,.5],size:[1,1],heightTolerance:.3}]};
  const grid=new Uint8Array([1,1,1,2, 2,2,2,2, 2,2,2,2]);
  const paint={grid,paintFaces:[face(0),face(4),face(8,3)],version:1,
    dead:new Uint8Array([0,0,0,1, 0,0,0,0, 0,0,0,0])};
  const world=Object.assign(Object.create(f.RankedWorld.prototype),{THREE:f.THREE,stage,paint});
  world._buildZoneIndex();
  assert.deepEqual([...world.zoneCoverage()[0]],[3/7,4/7],'ordinary map without judge mask is unchanged');
  paint.turfIgnore=new Uint8Array([0,0,0,0, 1,1,1,1, 0,0,0,0]);
  const old=grid.slice();
  world._buildZoneIndex();
  assert.deepEqual([...world.zoneCoverage()[0]],[1,0]);
  const rule=new f.ZonesRule({winner:null},stage);
  rule.update(0,{zoneCoverage:world.zoneCoverage()});
  assert.equal(rule.state.zones[0].team,0);
  assert.deepEqual(grid,old,'ignored cells retain their paint ownership');
});

test('tower atlas fallback returns the first largest square with exact chart clipping', () => {
  const find = (size, rectangles) => {
    const result = f.RankedWorld.prototype._findFreePaintSquare(size, rectangles.map(atlas => ({ atlas })));
    return result && { ...result };
  };
  assert.deepEqual(find(7, [{ x: 2, y: 0, w: 3, h: 7 }]), { x: 0, y: 0, size: 2 }, 'ties prefer first row, then leftmost column');
  assert.deepEqual(find(5, [{ x: 0, y: 0, w: 5, h: 5 }]), null);
  assert.deepEqual(find(5, []), { x: 0, y: 0, size: 5 });
  const brute = (n, rectangles) => {
    for (let side = n; side > 0; side--) {
      for (let y = 0; y + side <= n; y++) {
        for (let x = 0; x + side <= n; x++) {
          if (!rectangles.some(r => x < Math.ceil(r.x + r.w) && y < Math.ceil(r.y + r.h)
            && x + side > Math.floor(r.x) && y + side > Math.floor(r.y))) return { x, y, size: side };
        }
      }
    }
    return null;
  };
  for (let bits = 0; bits < 512; bits++) {
    const rectangles = [];
    for (let p = 0; p < 9; p++) {
      if (bits & (1 << p)) rectangles.push({ x: p % 3, y: p / 3 | 0, w: 1, h: 1 });
    }
    assert.deepEqual(find(3, rectangles), brute(3, rectangles), `3x3 chart mask ${bits}`);
  }
  let seed = 42;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 400; i++) {
    const n = 4 + Math.floor(next() * 15);
    const rectangles = Array.from({ length: Math.floor(next() * 24) }, () => ({
      x: -0.75 + next() * n, y: -0.75 + next() * n,
      w: 1 + next() * n / 2, h: 1 + next() * n / 2,
    }));
    assert.deepEqual(find(n, rectangles), brute(n, rectangles), `overlapping rectangles seed case ${i}`);
  }
});

function makeNativeDuplicateZone() {
  const { G, THREE } = f, rows = [], floors = [
    ['Fld_Base', 0], ['Fld_Duplicate', .001], ['Fld_UpperFloor', 1.5],
  ];
  for (const [n, [name, y]] of floors.entries()) {
    const a = 4 * n + 1, b = a + 1, c = a + 2, d = a + 3;
    rows.push(`o ${name}`, 'usemtl Concrete00',
      `v -2 ${y} -2`, `v -2 ${y} 2`, `v 2 ${y} -2`, `v 2 ${y} 2`,
      'vn 0 1 0', 'vn 0 1 0', 'vn 0 1 0', 'vn 0 1 0', `f ${a}//${a} ${b}//${b} ${c}//${c}`,
      `f ${c}//${c} ${b}//${b} ${d}//${d}`);
  }
  const data = convertSource({ id: 'zone-duplicate-test', internal: 'Vss_Test',
    bounds: { minX: -4, maxX: 4, minZ: -4, maxZ: 4 },
    spawnPads: [[-1, .08, -1], [1, .08, 1]], spawnBarrier: 0 },
  rows.join('\n'), 'newmtl Concrete00\nKd 1 1 1\n', {});
  const level = new f.NativeLevel(data), physics = new f.NativePhysics(level);
  Object.assign(G, { level, physics, scene: new THREE.Scene(), time: 0, netm: null, actors: [] });
  const paint = G.paint = new f.PaintSystem(paintRenderer(THREE), level, { atlasSize: 512, cell: .25 });
  const stage = { zones: [{ center: [0, .06, 0], size: [4, 4], heightTolerance: .4 }] };  return { level, physics, paint, stage };
}

test('native Tower paint never retires static chart selection or loses the moving ink write', () => {
  const { G, THREE } = f;
  const { level, paint } = makeNativeDuplicateZone();
  const geometry = f.nativeInkGeometry(level, paint);
  const mesh = new f.NativeInkMesh(geometry, new THREE.MeshBasicMaterial()).bindPaint(paint, { knownEmpty: true });
  const camera = new THREE.OrthographicCamera(-8, 8, 8, -8, .1, 80);
  camera.position.set(0, 10, 12); camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(); mesh.updateMatrixWorld();
  const stage = { tower: { path: [[-18, 3, 0], [0, 3, 0], [18, 3, 0]], centerIndex: 1, halfSize: 1.2 } };
  const makeTower = () => new f.RankedWorld({ G, THREE, Hit: f.Hit }, { mode: 'tower', actors: [] }, stage);
  const toward = (face, u, v) => face.origin.clone().addScaledVector(face.u, u).addScaledVector(face.v, v);
  const floor = paint.paintFaces.find(face => face.turf && face.atlas &&
    level.manifest.objects[face.object]?.name === 'Fld_UpperFloor');
  assert.ok(floor);
  const draw = () => { mesh.selectVisible(camera); return Array.from(geometry.index.array.slice(0, geometry.drawRange.count)); };
  let world;
  try {
    const ground = toward(floor, floor.su / 2, floor.sv / 2);
    assert.ok(paint.splat(ground, .3, 1, { face: floor.id, seed: .71, instant: true }) > 0);
    assert.equal(paint.sampleWorld(floor.id, ground), 2);
    const groundOnly = draw();
    assert.ok(groundOnly.length > 0);
    for (let generation = 0; generation < 2; generation++) {
      world = makeTower();
      const face = world.towerPaintFace;
      assert.ok(world.towerPaintReady && world.towerInkMesh.visible && !face.triangles);
      let point;
      for (let v = 0; v < face.nv && !point; v++) for (let u = 0; u < face.nu && !point; u++) {
        if (!paint.dead[face.grid + v * face.nu + u]) point = toward(face, (u + .5) * face.cu, (v + .5) * face.cv);
      }
      assert.ok(point, 'a paintable tower deck cell exists');
      const mask = mesh._faceIndex;
      assert.ok(mask?.size > 1);
      assert.ok(paint.splat(point, .32, 0, { face: face.id, seed: .71, instant: true }) > 0);
      assert.equal(paint.sampleWorld(face.id, point), 1, 'the ordinary tower atlas author remains active');
      assert.equal(world.towerInkMaterial.uniforms.uPaint.value, paint.texture);
      assert.equal(mesh._faceIndex, mask, 'the separate old/new tower does not discard the stage index');
      assert.deepEqual(draw(), groundOnly, 'only genuinely painted native floor triangles enter the draw range');
      const u = point.clone().sub(face.origin).dot(face.u), v = point.clone().sub(face.origin).dot(face.v);
      for (const progress of [0, 1]) {
        world.beforeActors({ rule: { state: { position: stage.tower.path[progress * 2], progress } } }, 1 / 60);
        const moved = toward(face, u, v);
        assert.ok(moved.distanceTo(point) > 16, 'the same paint chart crossed a native tile width');
        assert.equal(paint.sampleWorld(face.id, moved), 1, 'the moving deck retains its original ink');
        assert.deepEqual(draw(), groundOnly, 'moving the tower never marks new static tiles or loses floor ink');
      }
      world.dispose(); world = null;
      assert.equal(level.faces[face.id], undefined, 'the retired tower no longer owns a face');
    }
    const unknown = { ...floor, triangles: undefined };
    paint._pushQuad(unknown, 0, .1, 0, .1, .1, 0, 0, 0, 0, 0, 1, false, 1, 0, 0, 0, 0);
    assert.equal(mesh._faceIndex, null, 'an unregistered chart still falls open even without triangles');
    assert.ok(draw().length >= groundOnly.length, 'unknown chart data remains conservative');
    paint.clear();
    assert.deepEqual(draw(), [], 'paint reset removes static stamps too');
  } finally {
    world?.dispose(); mesh.dispose(); mesh.material.dispose(); paint.dispose();
  }
});

test('ordinary native zone capture paints the duplicate floor selected by groundProbe without counting it', () => {
  const { G, THREE } = f;
  const { level, physics, paint, stage } = makeNativeDuplicateZone();
  const facesOf = name => paint.paintFaces.filter(face => level.manifest.objects[face.object]?.name === name);
  const duplicate = facesOf('Fld_Duplicate'), upper = facesOf('Fld_UpperFloor');
  assert.ok(duplicate.length && upper.length, 'converted source supplies both separate floor charts');
  const excluded = duplicate.flatMap(face => Array.from({ length: face.nu * face.nv }, (_, i) => face.grid + i))
    .filter(i => paint.turfIgnore[i] && !paint.dead[i]);
  assert.ok(excluded.length > 100, 'native judge really excludes the duplicate, not the physical floor');
  const deadCell = excluded[0];
  paint.dead[deadCell] = 1;
  f.context.structuredClone = structuredClone;
  f.installRanked({ ...f.installedRuntime, G, structuredClone });
  const events = [];
  const match = G.match = Object.assign(Object.create(f.Match.prototype), {
    mode: 'zones', state: 'playing', actors: [], rankedBarrierHits: [], rankedGains: [0, 0],
    rankedEffects: { event(event) { events.push(event.kind); }, update() {} },
    ranked: new f.RankedEngine('zones', stage),
  });
  const world = match.rankedWorld = new f.RankedWorld({ G, THREE, Hit: f.Hit }, match, stage);
  const surface = f.make(), update = () => match.advanceRanked(1 / 60);
  const cells = world._zoneCells[0];
  assert.ok(cells.length > 100 && cells.every(e => !duplicate.includes(e.face) && !upper.includes(e.face) && !paint.dead[e.cell]));
  const points = [];
  for (let x = -1.25; x <= 1.25; x += .5) for (let z = -1.25; z <= 1.25; z += .5) points.push([x, z]);
  const sample = ([x, z]) => {
    surface.pos.set(x, .08, z);
    surface._probeGround();
    assert.ok(duplicate.some(face => face.id === surface.ground.face), 'native contact selects the upper duplicate');
    return paint.sample(surface.ground.face, surface.ground.u, surface.ground.v);
  };
  try {
    const filled = Math.floor(cells.length * .85);
    for (let n = 0; n < filled; n++) paint.grid[cells[n].cell] = 1;
    const before = world.zoneCoverage()[0];
    assert.ok(Math.abs(before[0] - filled / cells.length) < 1e-8 && before[1] === 0, 'duplicate is absent from the denominator');
    assert.ok(points.map(sample).every(owner => owner === 0), 'the selected duplicate starts dry');
    update();
    assert.equal(match.ranked.rule.state.zones[0].team, 0);
    assert.equal(events.filter(kind => kind === 'zone-capture').length, 1);
    const owners = points.map(sample);
    assert.deepEqual(owners, points.map(() => 1), 'capturing repaints every tested actual support point');
    assert.equal(surface.groundTeam, 1, 'the actor now recognizes the support as swimmable own ink');
    assert.deepEqual([...world.zoneCoverage()[0]], [1, 0]);
    assert.equal(paint.grid[deadCell], 0, 'dead duplicate cell remains unpainted');
    assert.ok(upper.every(face => paint.grid.slice(face.grid, face.grid + face.nu * face.nv).every(v => v === 0)), 'floor outside the height band remains unpainted');

    // A normal opponent splat can still change the duplicate without counting
    // toward neutralization. The next genuine takeover recolors both charts.
    const hitPos = new THREE.Vector3();
    surface.pos.set(.25, .08, .25); surface._probeGround();
    hitPos.set(.25, surface.ground.y + .06, .25);
    paint.splat(hitPos, .35, 1, { face: surface.ground.face, kind: 'blast', seed: .5, instant: true });
    assert.equal(sample([.25, .25]), 2, 'ordinary enemy paint still applies to the duplicate');
    assert.deepEqual([...world.zoneCoverage()[0]], [1, 0], 'duplicate enemy paint is not counted');
    update();
    assert.equal(match.ranked.rule.state.zones[0].team, 0);
    for (const e of cells) paint.grid[e.cell] = 2;
    paint.version++;
    update(); update();
    assert.equal(match.ranked.rule.state.zones[0].team, 1);
    assert.equal(events.filter(kind => kind === 'zone-capture').length, 2);
    assert.ok(points.map(sample).every(owner => owner === 2), 'recapture colors the support for the other team');
    assert.equal(surface.groundTeam, 2);
    assert.deepEqual([...world.zoneCoverage()[0]], [0, 1]);
    assert.equal(paint.grid[deadCell], 0);

    const retained = paint.grid.slice();
    for (let n = 0; n < Math.ceil(cells.length / 2); n++) paint.grid[cells[n].cell] = 1;
    paint.version++; update();
    assert.equal(match.ranked.rule.state.zones[0].team, -1);
    for (const e of cells) paint.grid[e.cell] = 2;
    paint.version++; update();
    assert.equal(match.ranked.rule.state.zones[0].team, 1);
    assert.equal(events.filter(kind => kind === 'zone-capture').length, 3);
    assert.deepEqual(paint.grid, retained, 'recapturing for the same team leaves identical ownership');

    stage.zones = [{ center: [20, .06, 20], size: [1, 1], heightTolerance: .4 }];
    world._buildZoneIndex();
    world.captureZone(0, 0);
    assert.deepEqual(paint.grid, retained, 'a rebuilt empty zone cannot use the previous capture targets');
    assert.deepEqual([...world.zoneCoverage()[0]], [0, 0]);
  } finally {
    world.dispose(); paint.dispose();
  }
});

test('online native zone capture replays legitimate duplicate support paint for the guest', () => {
  const { G, THREE } = f;
  f.context.structuredClone = structuredClone;
  f.installRanked({ ...f.installedRuntime, G, structuredClone });
  const roster = [['host', 'Host'], ['guest', 'Guest'], ['member', 'Member']];
  function makePeer(id) {
    const { level, physics, paint, stage } = makeNativeDuplicateZone();
    const side = Object.assign(Object.create(f.Match.prototype), {
      mode: 'zones', state: 'playing', follower: id !== 'host', actors: [],
      rankedBarrierHits: [], rankedGains: [0, 0],
      rankedEffects: { event() {}, update() {} },
      ranked: new f.RankedEngine('zones', stage),
    });
    const net = new f.NetMatch({
      myId: id, hostId: 'host', isHost: id === 'host', _members: new Map(roster),
      tr: { sendTo() {}, broadcast() {} },
    }, { id: 'native-zone-duplicate-online', map: level.layout.id, difficulty: 'normal' });
    function activate() { Object.assign(G, { level, physics, paint, match: side, netm: net, time: 0 }); }
    activate();
    net.match = side;
    side.rankedWorld = new f.RankedWorld({ G, THREE, Hit: f.Hit }, side, stage);
    const score = side.rankedWorld._zoneCells[0], filled = Math.floor(score.length * .85);
    for (let i = 0; i < filled; i++) paint.grid[score[i].cell] = 1;
    const duplicateCells = new Set();
    for (const face of paint.paintFaces) if (level.manifest.objects[face.object]?.name === 'Fld_Duplicate') {
      for (let i = face.grid; i < face.grid + face.nu * face.nv; i++)
        if (paint.turfIgnore[i] && !paint.dead[i]) duplicateCells.add(i);
    }
    return { side, paint, net, activate, duplicateCells };
  }
  const host = makePeer('host'), guest = makePeer('guest');
  const receive = (from, row) => {
    const event = JSON.parse(JSON.stringify(row));
    event._netTick = event.at(-2); event._netSeq = event.at(-1);
    guest.net._peer(from); guest.net._play(from, event);
  };
  const packets = [], record = host.net._rec;
  host.net._rec = function (event) {
    const row = record.call(this, event);
    // Observe the real row before the production outbound queue hands it to transport.
    if (row?.[1] === 's') packets.push(row);
    return row;
  };
  try {
    host.activate(); host.side.advanceRanked(1 / 60);
    assert.equal(host.side.ranked.rule.state.zones[0].team, 0);
    const duplicatePacket = packets.find(row => host.duplicateCells.has(row[14]?.[4]?.[4]));
    assert.ok(duplicatePacket, 'real host capture records supplemental duplicate stamps');

    guest.activate();
    const dry = guest.paint.grid.slice(), clock = guest.net._paintClockState.clock;
    receive('member', duplicatePacket);
    assert.deepEqual(guest.paint.grid, dry, 'non-host member does not apply a host-owned stamp');
    assert.equal(guest.net._paintClockState.clock, clock, 'non-host does not reserve a paint timestamp');
    for (const row of packets) receive('host', row);
    const actor = f.make();
    for (let x = -1.25; x <= 1.25; x += .5) for (let z = -1.25; z <= 1.25; z += .5) {
      actor.pos.set(x, .08, z); actor._probeGround();
      assert.ok(actor.ground.hit);
      assert.equal(actor.groundTeam, 1, 'guest uses the duplicate support as own ink after host capture');
    }
    assert.deepEqual(guest.paint.grid, host.paint.grid, 'host and guest retain byte-identical paint grids');
    assert.deepEqual([...guest.side.rankedWorld.zoneCoverage()[0]], [1, 0], 'scoring still excludes duplicate cells');
  } finally {
    host.side.rankedWorld.dispose(); guest.side.rankedWorld.dispose();
    host.paint.dispose(); guest.paint.dispose();
  }
});
