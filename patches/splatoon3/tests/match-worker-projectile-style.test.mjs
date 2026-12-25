import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import * as bridge from '../runtime/match-bridge.mjs';
import { fixture } from './source-fixture.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const worker = read('../runtime/match-simulation.mjs');
const consumer = read('../runtime/match-view.mjs');
const frame = worker.slice(worker.indexOf('function actorFields('), worker.indexOf('export function listen('));
const projectiles = consumer.slice(consumer.indexOf('function projectiles('), consumer.indexOf('function bombs('));

test('Worker generic ink draws preserve the authored shape and zero-size suppression', async (t) => {
  const f = await fixture({ productionComposition: true, realProjectiles: true, extraExports: `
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
    [p('s3-slosher-bathtub'), null], // dedicated/native draw stays outside this fallback
    [p('s3-slosher-diffusion'), 4], // Tri-Slosher wide/flat ink
    [p('s3-slosher-launcher', 1), null], // an invisible Sloshing Machine companion
    [p('stock-control'), -5], // ordinary round, existing visual size
    [p('charger'), null], // dedicated/native draw remains outside this fallback
  ];
  const { port1, port2 } = new MessageChannel();
  const w = vm.createContext({ ...bridge,
    G: { match: { actors: [owner], local: owner, state: 'playing' }, game: {}, rig: {}, input: {},
      actors: [owner], paint: { counts: [0, 0], _workerDirty: new Set() },
      projectiles: { list: [], bombs: [], inkFlight: { time: 0 } } },
    events: [], deadline: null, wakes: new Map(), step() {}, beginAtlas() {}, resetAtlas() {},
    finishAtlas() { return new Float64Array(); }, shotId: () => 7,
    self: { postMessage: (data, transfer) => port1.postMessage(data, transfer) }, performance
  });
  vm.runInContext(frame, w);
  const render = vm.runInNewContext(projectiles + '\nprojectiles;', { ...bridge, THREE });
  const draw = list => {
    system.list = list;
    system._draw();
    const m = new THREE.Matrix4();
    return Array.from({ length: system.blobs.count }, (_, i) => {
      system.blobs.getMatrixAt(i, m);
      return { look: Array.from(system.blobInkLook.array.slice(i * 4, i * 4 + 4)),
        shape: Array.from(system.blobShape.array.slice(i * 4, i * 4 + 4)),
        matrix: m.toArray() };
    });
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
      assert.equal(message.shots[0].body.vis, round.vis);
      assert.equal('catalogVisual' in message.shots[0].body, false);
      system.list = [];
      render(G, message);
      const mirrored = system.list[0];
      assert.deepEqual(mirrored.pos.toArray(), pos);
      assert.equal(mirrored.size, oldSize);
      assert.equal(mirrored.catalog, undefined, 'never inject a pretend gameplay descriptor');
      assert.deepEqual(draw([mirrored]), direct, round.wid);
    });
    await t.test('malformed and old rows erase the previous visual override', () => {
      const stock = cases[3][0], direct = draw([stock]);
      w.G.projectiles.list = [stock];
      w.frame([{ id: 2, count: 1 }]);
      const message = receiveMessageOnPort(port2).message;
      const row = message.shots[0];
      system.list = [];
      row.catalogStyle = 'sheet';
      render(G, message);
      const shot = system.list[0];
      assert.equal(shot._workerCatalogStyle, 'sheet');
      for (const bad of [{ style: 'rod' }, 'unknown', undefined]) {
        row.catalogStyle = bad;
        render(G, message);
        assert.equal(system.list[0], shot, 'test must exercise the reused Worker shot');
        assert.deepEqual(draw(system.list), direct);
      }
    });
  } finally { port1.close(); port2.close(); }
});
