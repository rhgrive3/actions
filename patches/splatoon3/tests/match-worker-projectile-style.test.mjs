import { packedKeys } from '../runtime/match-bridge.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import { workerViewDeps } from './match-worker-vm-deps.mjs';
import * as weapon from '../runtime/match-weapon-view.mjs';
import * as bridge from '../runtime/match-bridge.mjs';
import { fixture } from './source-fixture.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const worker = read('../runtime/match-simulation.mjs');
const consumer = read('../runtime/match-view.mjs');
const frame = worker.slice(worker.indexOf('function packSpawnArmor('), worker.indexOf('export function listen('));
// The composed view owns pooled scratch outside projectiles(); carry that exact
// declaration into the isolated production-function fixture as well.
const shotScratch = consumer.match(/^const _oldShots = createPrior\('_workerShot'\);$/m)[0];
const projectiles = consumer.slice(consumer.indexOf('function projectiles('), consumer.indexOf('function bombs('));

test('Worker generic ink draws preserve the authored shape and zero-size suppression', async (t) => {
  const f = await fixture({ productionComposition: true, realProjectiles: true, extraExports: `
    export { installS3ProjectileShapes, s3ShapeKind } from './patches/splatoon3/runtime/s3-projectile-shapes.mjs';
    export { projectileVisualKind } from './patches/splatoon3/runtime/projectile-visuals.mjs';
    export { catalogVisualSpec, updateCatalogVisual } from './patches/splatoon3/runtime/projectile-presentation.mjs';
    export { MAIN_WEAPON_CATALOG } from './patches/splatoon3/runtime/main-weapon-catalog-data.mjs';
  ` });
  const { G, THREE } = f, system = G.projectiles, owner = { color: new THREE.Color(0xffaa11), anim: { localMove: { x: 0, y: 0 } },
    character: { root: new THREE.Object3D() } };
  G.actors = [owner];
  G.camera = new THREE.PerspectiveCamera();
  G.camera.position.set(0, 3, 1);
  const p = (id, unit = 0, index = 0) => {
    const record = f.MAIN_WEAPON_CATALOG.records.find(w => w.id === id);
    const row = { _probeID: id, owner, team: 0, type: 'shot', wid: id,
      age: 5 / 60, life: 1, head: false, size: .31, tail0: 2.5, vis: .8,
      delay: 0, seed: .25, pos: new THREE.Vector3(0, 3, 6),
      start: new THREE.Vector3(0, 3, 1), vel: new THREE.Vector3(0, 0, 60) };
    if (record) {
      row.catalogVisual = f.catalogVisualSpec(record, { unit, b: {}, c: {} }, index);
      f.updateCatalogVisual(row);
    }
    return row;
  };
  const cases = [
    [p('s3-slosher-bathtub'), 1], // round bubble in the generic fallback
    [p('s3-slosher-diffusion'), 4], // Tri-Slosher wide/flat ink
    [p('s3-slosher-launcher', 1), null], // an invisible Sloshing Machine companion
    [p('stock-control'), -5], // ordinary round, existing visual size
    [p('charger'), -5], // the rod retains its normal shape
  ];
  const { port1, port2 } = new MessageChannel();
  const w = vm.createContext({ ...bridge, ...weapon, verify: false,
    specialGaugeFraction: () => null, readWorkerHudActor: () => false, snapshotSpecial() {},
    snapshotFlyingEffects() {}, snapshotWorkerWorldModels() {},
    G: { match: { actors: [owner], local: owner, state: 'playing' }, game: {}, rig: {}, input: {},
      actors: [owner], paint: { counts: [0, 0], _workerDirty: new Set() },
      projectiles: { list: [], bombs: [], inkFlight: { time: 0 } } },
    events: [], deadline: null, wakes: new Map(), step() {}, beginAtlas() {}, resetAtlas() {},
    finishAtlas() { return new Float64Array(); }, shotId: () => 7,
    self: { postMessage: (data, transfer) => port1.postMessage(data, transfer) }, performance
  });
  vm.runInContext(frame, w);
  const render = vm.runInNewContext(shotScratch + '\n' + projectiles + '\nprojectiles;', { ...bridge, ...workerViewDeps, THREE });
  const snapshot = () => {
    const m = new THREE.Matrix4();
    return [system.blobs, system.blobsLow].flatMap((mesh, bucket) => Array.from({ length: mesh.count }, (_, i) => {
      mesh.getMatrixAt(i, m);
      return { bucket, look: Array.from(mesh.geometry.getAttribute('aInkLook').array.slice(i * 4, i * 4 + 4)),
        shape: Array.from(mesh.geometry.getAttribute('aShape').array.slice(i * 4, i * 4 + 4)),
        matrix: m.toArray() };
    }));
  };
  const draw = list => {
    system.list = list;
    system._draw();
    return snapshot();
  };
  try {
    for (const [round, spike] of cases) await t.test(round.wid, () => {
      const pos = round.pos.toArray(), oldSize = round.size;
      const direct = draw([round]);
      assert.equal(direct.length, spike === null ? 0 : 1, 'expected generic draw count');
      if (spike !== null) assert.equal(direct[0].look[1], spike);
      w.G.projectiles.list = [round];
      w.frame([{ id: 1, count: 1 }]);
      const message = receiveMessageOnPort(port2).message;
      const { keys: table, values } = message.shots[0].body;
      const keys = packedKeys(table);
      assert.equal(values[keys.indexOf('vis')], round.vis);
      assert.equal(keys.includes('catalogVisual'), false);
      system.list = [];
      render(G, G.match, message);
      const mirrored = system.list[0];
      assert.deepEqual(mirrored.pos.toArray(), pos);
      assert.equal(mirrored.size, oldSize);
      assert.ok(!mirrored.catalog, 'never inject a pretend gameplay descriptor');
      assert.deepEqual(draw([mirrored]), direct, round.wid);
    });
    await t.test('malformed and old rows erase the previous visual override', () => {
      const stock = cases[3][0], direct = draw([stock]);
      w.G.projectiles.list = [stock];
      w.frame([{ id: 2, count: 1 }]);
      const message = receiveMessageOnPort(port2).message;
      const row = message.shots[0];
      system.list = [];
      row.weaponVisual = []; row.weaponVisual[8] = 'sheet';
      render(G, G.match, message);
      const shot = system.list[0];
      assert.equal(shot.catalogVisual?.style, 'sheet');
      for (const bad of [{ style: 'rod' }, 'unknown', undefined]) {
        row.weaponVisual[8] = bad;
        render(G, G.match, message);
        assert.equal(system.list[0], shot, 'test must exercise the reused Worker shot');
        assert.deepEqual(draw(system.list), direct);
      }
    });

    await t.test('production dedicated selection survives the Worker wire and fallback retains its style', () => {
      f.installS3ProjectileShapes(f);
      const workerProjectiles = new f.Projectiles(new THREE.Scene());
      // Same bootstrap ordering: skip all mesh draws in the sim realm, but
      // the true ProjectileVisualRuntime knows which owner would draw each shot.
      workerProjectiles._draw = () => {};
      for (const [id, unit, ownerKind, fallbackSpikes] of [
        ['s3-slosher-bathtub', 0, 'bubble', [1]],
        ['s3-slosher-launcher', 1, 'machine', []],
      ]) {
        const round = p(id, unit);
        const record = f.MAIN_WEAPON_CATALOG.records.find(r => r.id === id);
        round.catalog = { r: record, descriptor: { key: 'slosh', unit, index: 0 }, index: 0 };
        round.prev = round.start.clone();
        assert.equal(f.s3ShapeKind(round), ownerKind);
        workerProjectiles.projectileVisuals.recordPhysicsPoint(round, round.age - 1 / 60);
        assert.equal(round._iwVisualKind, undefined, 'native branch owns the authoritative shot');
        assert.equal(round.s3Shape, undefined, 'the Worker never runs the native drawing pass');
        w.G.projectiles.list = [round];
        w.frame([{ id: 3, count: 1 }]);
        const message = receiveMessageOnPort(port2).message;
        system.list = [];
        render(G, G.match, message);
        const shot = system.list[0];
        assert.equal(f.s3ShapeKind(shot), ownerKind);
        shot.catalog = null;
        assert.equal(f.s3ShapeKind(shot), null);
        draw([shot]);
        const spikes = snapshot().map(row => row.look[1]);
        assert.deepEqual(spikes, fallbackSpikes, id);
      }
    });
  } finally { port1.close(); port2.close(); }
});
