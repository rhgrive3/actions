import test from 'node:test';
import assert from 'node:assert/strict';
import { brakeTurfPaintChargeAtEnemyInk as brake } from '../runtime/bot-ai-splatling.mjs';
import { fixture } from './source-fixture.mjs';

function vector(x, y, z) {
  return { x, y, z, clone() { return vector(this.x, this.y, this.z); },
    set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } };
}
const physics = { runDecel: 58, runDecelMin: 0.4, stepUp: 0.35, stepDown: 0.45, footRadius: 0.24 };
function scene(team, family = 'splatling', id = 's3-spinner-quick') {
  const brain = { mode: 'paint', noProg: 0.5, _trueStuckT: 0.3, stuck: 0.5 };
  const a = { team, grounded: true, form: 'kid', groundTeam: 1, ground: { grate: false },
    charge: 0.3, pos: vector(0, 2, 0), vel: vector(4, 0, 0),
    weapon: { catalogRecord: { family, id } }, weaponRunner: { charging: true },
    intent: { fire: true, squid: false, move: vector(1, 0, 0) } };
  const sim = { match: { mode: 'turf' }, physics: {
    groundProbe(x, y, z, up, down, foot, out, skipGrates) {
      assert.deepEqual([y, up, down, foot, skipGrates], [2, 0.35, 0.45, 0.24, false]);
      out.hit = true; out.face = 1; out.normal.y = 1; out.u = x; out.v = z;
      return out;
    },
  }, paint: { sample: (_, u) => u >= 0.32 ? 2 - team : 1 + team } };
  return { brain, a, sim };
}

for (const [family, id] of [
  ['splatling', 's3-spinner-quick'], ['splatling', 'splatling'], ['splatling', 's3-spinner-hyper'],
  ['splatling', 's3-spinner-downpour'], ['splatling', 's3-spinner-serein'], ['splatling', 's3-spinner-hypershort'],
  ['charger', 's3-charger-long'], ['charger', 's3-charger-longscope'],
  ['charger', 's3-charger-pencil'], ['stringer', 's3-stringer-explosion'],
]) for (const team of [0, 1]) for (const hz of [30, 60, 120]) {
  test(`${id} team ${team} at ${hz}Hz brakes at the enemy boundary without mutating fire/form/charge`, () => {
    const { brain, a, sim } = scene(team, family, id);
    assert.equal(brake(brain, sim, a, 1/hz, physics), true);
    assert.deepEqual([a.intent.move.x, a.intent.move.y, a.intent.move.z], [0, 0, 0]);
    assert.deepEqual([brain.noProg, brain._trueStuckT, brain.stuck], [0, 0, 0]);
    assert.deepEqual([a.weaponRunner.charging, a.charge, a.intent.fire, a.intent.squid], [true, 0.3, true, false]);
  });
}
test('does not stall safe travel, and releases the brake as soon as ink is repainted', () => {
  const { brain, a, sim } = scene(0);
  assert.equal(brake(brain, sim, a, 1/60, physics), true);
  sim.paint.sample = () => 1;
  a.intent.move.set(1, 0, 0);
  assert.equal(brake(brain, sim, a, 1/60, physics), false);
  assert.equal(a.intent.move.x, 1);
  sim.paint.sample = () => 0;
  assert.equal(brake(brain, sim, a, 1/60, physics), false);
  sim.paint.sample = () => 2;
  sim.physics.groundProbe = (...args) => Object.assign(args[6], { hit: false });
  assert.equal(brake(brain, sim, a, 1/60, physics), false);
});
const bypasses = {
  'visible fight': (b) => { b.mode = 'fight'; },
  'refill': (b) => { b.mode = 'refill'; },
  'ranked': (_b,_a,g) => { g.match.mode = 'zones'; },
  'jump': (_b,a) => { a.intent.jump = true; },
  'airborne': (_b,a) => { a.grounded = false; },
  'already in enemy ink': (_b,a) => { a.groundTeam = 2; },
  'charge keep': (_b,a) => { a.intent.squid = true; },
  'grate': (_b,a) => { a.ground.grate = true; },
  'fire release': (_b,a) => { a.intent.fire = false; },
  'stream': (_b,a) => { a.weaponRunner.streaming = true; },
  'minimum charge pending release': (_b,a) => { a.weaponRunner.catalogState = { pending: { remaining: 0.01 } }; },
  'multi-shot loaded rounds': (_b,a) => { a.weapon.catalogRecord = { family: 'charger', id: 's3-charger-pencil' }; a.weaponRunner.catalogState = { rounds: 4 }; },
  'Squiffer': (_b,a) => { a.weapon.catalogRecord = { family: 'charger', id: 's3-charger-quick' }; },
  'Splat Charger': (_b,a) => { a.weapon.catalogRecord = { family: 'charger', id: 'charger' }; },
  'Splatterscope': (_b,a) => { a.weapon.catalogRecord = { family: 'charger', id: 's3-charger-normalscope' }; },
  'Bamboozler': (_b,a) => { a.weapon.catalogRecord = { family: 'charger', id: 's3-charger-light' }; },
  'Goo Tuber': (_b,a) => { a.weapon.catalogRecord = { family: 'charger', id: 's3-charger-keeper' }; },
  'LACT tap draw': (_b,a) => { a.weapon.catalogRecord = { family: 'stringer', id: 's3-stringer-short' }; },
  'Tri-Stringer': (_b,a) => { a.weapon.catalogRecord = { family: 'stringer', id: 's3-stringer-normal' }; },
  'other weapons': (_b,a) => { a.weapon.catalogRecord.family = 'brella'; },
};
for (const [name, set] of Object.entries(bypasses)) test(`no brake for ${name}`, () => {
  const { brain, a, sim } = scene(0);
  set(brain,a,sim);
  sim.physics.groundProbe = () => assert.fail('must skip probe');
  assert.equal(brake(brain, sim, a, 1/60, physics), false);
  assert.equal(a.intent.move.x, 1);
  assert.equal(brain.noProg, 0.5);
});

for (const field of ['move', 'vel']) test(`no probe or throw without ${field}`, () => {
  const { brain, a, sim } = scene(0);
  delete (field === 'move' ? a.intent : a)[field];
  sim.physics.groundProbe = () => assert.fail('must skip probe');
  assert.equal(brake(brain, sim, a, 1/60, physics), false);
  assert.equal(brain.noProg, 0.5);
});

test('real native foothold: brake before a 20 cm enemy-ink step catches the toe', async () => {
  const { G, THREE, PLAYER, NativePhysics, TriangleWorld, brakeInFixture, make } = await fixture({
    fullRuntime: true, productionComposition: true, extraExports: `
      export { NativePhysics } from './patches/native-stages/runtime/native-physics.mjs';
      export { TriangleWorld } from './patches/native-stages/runtime/triangle-world.mjs';
      export { brakeTurfPaintChargeAtEnemyInk as brakeInFixture } from './patches/splatoon3/runtime/bot-ai-splatling.mjs';
    `,
  });
  const floor = (x, y, r) => [
    x,y,-2, x,y,2, r,y,-2, r,y,-2, x,y,2, r,y,2,
  ];
  const V = (x,y,z) => new THREE.Vector3(x,y,z);
  const world = new TriangleWorld({
    triangles: Float64Array.from([...floor(-2,0,2),...floor(0,.20,2)]),
    nodes: Float64Array.of(-2,0,-2,2,.20,2,-1,4),
    normals: Float64Array.from(Array.from({length:4},()=>[0,1,0]).flat()),
    order: Uint32Array.of(0,1,2,3), flags: Uint8Array.of(3,3,3,3), objectIds: Int32Array.of(0,0,1,1),
  });
  const surface = {origin: V(0,0,0),u: V(1,0,0),v: V(0,0,1)};
  G.level = {native:true,triangleWorld:world,staticBlockCount:2,blocks:[{},{}],
    faces:[surface,surface],data:{triangleFace:[0,0,1,1]},blockForTriangle:i=>i<2?0:1,
    queryDynamicBlocks:()=>[],queryBlocks:()=>[],
  };
  G.physics = new NativePhysics(G.level);
  G.match = {mode:'turf'};
  const a = make('splatling');
  for (const hz of [30,60,120]) for (const team of [0,1]) {
    const dt = 1/hz;
    // Half a frame's unbraked travel before the ring meets the step.
    const x = -PLAYER.footRadius - dt*.5;
    for (const enemy of [false,true]) {
      a.team=team; a.pos.set(x,0,0); a.vel.set(1,0,0); a.grounded=true;
      a.groundTeam=1; a.form='kid'; a.intent.fire=true; a.intent.move.set(1,0,0);
      a.weaponRunner.charging=true;
      G.paint = {sample:(face)=>!(face===1&&enemy)?1+team:2-team};
      a._resolve(false,0,true,dt);
      assert.equal(a.ground.face,0);
      const b={mode:'paint'}, current={...a.ground};
      const braked=brakeInFixture(b,G,a,dt,PLAYER);
      assert.deepEqual({...a.ground},current,'probe must not change the active Actor ground');
      a._horizontal(dt,false,false);
      a.pos.addScaledVector(a.vel,dt);
      a._resolve(false,0,true,dt);
      assert.equal(braked,enemy,`brake at ${hz}Hz team ${team} enemy=${enemy}, committed face=${a.ground.face}`);
      assert.equal(a.ground.face,enemy?0:1,`committed support at ${hz}Hz team ${team}`);
      assert.equal(a.ground.center,!enemy ? false : true);
    }
  }
});
