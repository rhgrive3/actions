import test from 'node:test';
import assert from 'node:assert/strict';
import { brakeTurfPaintChargeAtEnemyInk as brake } from '../runtime/bot-ai-splatling.mjs';

function vector(x, y, z) {
  return { x, y, z, clone() { return vector(this.x, this.y, this.z); },
    set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } };
}
const physics = { runDecel: 58, runDecelMin: 0.4, stepUp: 0.35, stepDown: 0.45 };
function scene(team, family = 'splatling', id = 's3-spinner-quick') {
  const brain = { mode: 'paint', noProg: 0.5, _trueStuckT: 0.3, stuck: 0.5 };
  const a = { team, grounded: true, form: 'kid', groundTeam: 1, ground: { grate: false },
    charge: 0.3, pos: vector(0, 2, 0), vel: vector(4, 0, 0),
    weapon: { catalogRecord: { family, id } }, weaponRunner: { charging: true },
    intent: { fire: true, squid: false, move: vector(1, 0, 0) } };
  const sim = { match: { mode: 'turf' }, physics: {
    raycast(o, down, range, out, skipGrates) {
      assert.equal(down.y, -1);
      assert.ok(Math.abs(o.y - 2.35) < 1e-8);
      assert.equal(skipGrates, false);
      assert.ok(range < 1);
      out.hit = true; out.face = 1; out.normal.y = 1; out.u = o.x;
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
  sim.physics.raycast = (_, __, ___, out) => Object.assign(out, { hit: false });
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
  sim.physics.raycast = () => assert.fail('must skip probe');
  assert.equal(brake(brain, sim, a, 1/60, physics), false);
  assert.equal(a.intent.move.x, 1);
  assert.equal(brain.noProg, 0.5);
});
