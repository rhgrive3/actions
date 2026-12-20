import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installMatchInsights, resetInsights, summarizeInsights } from '../runtime/match-insights.mjs';
import { fixture } from './source-fixture.mjs';

const DT = 1 / 60;
const weapons = [
  ['roller', 125], ['s3-roller-compact', 70], ['s3-brush-mini', 20],
  ['s3-brush-normal', 25], ['s3-brush-heavy', 30],
];
let setup;

async function getArena() {
  const f = await fixture({
    fullRuntime: true, productionComposition: true, realProjectiles: true,
    extraExports: `
      export { installMatchInsights, resetInsights } from './patches/splatoon3/runtime/match-insights.mjs';
      export { attachResultDetails, detailCells } from './patches/splatoon3/runtime/results-detail.mjs';
      export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
      export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
    `,
  });
  const { G, THREE, Level, Physics } = f;
  const layout = f.MAP_LAYOUTS.tidewater;
  G.level = new Level(layout, f.map3ArtColliders(layout));
  G.physics = new Physics(G.level);
  G.camera = { position: new THREE.Vector3(0, 20, 0) };
  f.installMatchInsights(f);
  return f;
}

for (const [weapon, damage] of weapons) for (const missedFlick of [false, true]) {
  test(`${weapon}: body roll never credits a different, ended flick (prior miss=${missedFlick})`, async () => {
    const f = await (setup ||= getArena()), { G, THREE } = f;
    G.actors = [];
    G.time = 0;
    G.projectiles.clear();
    G.paint = { sample: () => 1, splat: () => 0 };
    const actor = f.make(weapon), victim = f.make('shooter');
    // Exercise the real Actor input cadence, resources and collision.
    delete actor._integrate;
    actor.isLocal = true;
    actor.name = 'roller';
    actor.spawnAt(new THREE.Vector3(0.5, -1, 0.5), 0);
    actor.s3.squidSpawn = null;
    actor.invuln = 0;
    actor.kidT = 5;
    victim.team = 1;
    victim.invuln = 0;
    victim.pos.set(45, 5, 45);
    f.resetInsights([actor, victim]);

    const shots = [], acceptedHits = [];
    const offFire = f.on('weapon:fire', e => { if (e.actor === actor) shots.push(e); });
    const offHit = f.on('hit', e => { if (e.attacker === actor) acceptedHits.push(e); });
    try {
      const cells = () => {
        const data = { players: [{ name: actor.name, team: actor.team, weapon }] };
        f.attachResultDetails(data, { actors: [actor] });
        return Array.from(f.detailCells(data.players[0], f.WEAPONS)).slice(6, 10);
      };
      const step = (fire, move) => {
        G.time += DT;
        actor.intent.fire = fire;
        actor.intent.move.set(0, 0, +move);
        actor.update(DT);
        G.projectiles.update(DT);
      };
      if (missedFlick) {
        step(true, false);
        for (let i = 0; i < 180; i++) step(false, false);
        assert.equal(shots.length, 1);
        assert.equal(G.projectiles.list.length, 0, 'all earlier flick pellets have expired');
        assert.equal(acceptedHits.length, 0);
      }
      const attempts = missedFlick ? '1' : '0';
      const accuracy = missedFlick ? '0%' : '—';
      assert.deepEqual(cells(), [attempts, accuracy, '0', '0']);

      // A separate cold ZR hold at zero ink does not emit any flick. Wait
      // stationary while passive recovery makes the rolling contact payable.
      actor.ink = 0;
      actor.lastFire = 0;
      for (let i = 0; i < 81; i++) step(true, false);
      assert.equal(shots.length, +missedFlick);
      assert.equal(acceptedHits.length, 0);
      victim.pos.copy(actor.pos).z += 0.85;
      for (let i = 0; i < 20 && !acceptedHits.length; i++) step(true, true);
      assert.equal(shots.length, +missedFlick, 'the later ZR hold emitted no flick');
      assert.equal(G.projectiles.list.length, 0);
      assert.equal(acceptedHits.length, 1);
      assert.equal(acceptedHits[0].damage, damage, 'normal contact damage is not changed');
      assert.equal(victim.hp, 100 - damage);
      assert.deepEqual(cells(), [attempts, accuracy, '1', String(damage)]);
    } finally {
      offFire();
      offHit();
    }
  });
}

test('a tagged old flick still counts as landed while its owner is rolling', () => {
  const handlers = new Map();
  const emit = (type, payload) => handlers.get(type)?.(payload);
  const enemy = { team: 1 }, actor = { team: 0, weaponId: 'roller', weaponRunner: { rolling: false } };
  class Projectiles {
    _push(p) { return p; }
    _step(p) { emit('hit', { attacker: p.owner, victim: enemy, damage: 25, weaponId: p.wid }); }
  }
  installMatchInsights({ Projectiles, on: (type, fn) => handlers.set(type, fn) });
  resetInsights([actor]);
  const system = new Projectiles();
  const oldFlick = system._push({ owner: actor, wid: 'roller' });
  emit('weapon:fire', { actor });
  actor.weaponRunner.rolling = true;
  system._push({ owner: actor, wid: 'roller' });
  emit('weapon:fire', { actor });
  system._step(oldFlick);
  assert.equal(actor.s3Insights.landedBits[0], 1, 'old flick owns its exact serial, not the latest attack');
  assert.deepEqual(
    [summarizeInsights(actor).accuracy, summarizeInsights(actor).hits, summarizeInsights(actor).damage],
    [0.5, 1, 25],
  );
});
