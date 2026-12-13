import test from 'node:test';
import assert from 'node:assert/strict';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';
import { fixture } from './source-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

// Keep the production paint decision, travel fallback, Actor and WeaponRunner.
// Freeze navigation and paint samples to reproduce a long route over own ink.
const f = await fixture({
  fullRuntime: true, productionComposition: true, adaptRuntime: adaptBuildSource,
  realProjectiles: true, vmMathRandom: () => 0.5,
  extraExports: `export { BotBrain } from './inkwave-public/src/game/bots.js';
    export { botApplyTurfCombatPaint } from './patches/splatoon3/runtime/bot-turf-paint.mjs';`,
});
const { G } = f;
G.match.mode = 'turf';
G.match.time = 150;
G.nav = { nodes: [] };

function lane(id, hz, stabilize = false) {
  const a = f.make(id);
  G.actors = [a];
  G.projectiles._s3SupportCoolers = [];
  G.time = 0;
  a.isBot = true;
  a.groundTeam = 1;
  a.kidT = 5;
  a.invuln = 0;
  const b = a.bot = new f.BotBrain(a, 'normal');
  b._pathRemaining = () => 18;
  b._pickPaintGoal = () => {};
  b._steer = () => new f.THREE.Vector3(0, 0, 1);
  b._nearWater = () => false;
  b._edgeGuard = () => {};
  let own = 0;
  G.paint.regionStats = (_x, _y, _z, _r, _t, out = {}) =>
    Object.assign(out, { n: 20, own, empty: 1 - own, enemy: 0 });
  function tick() {
    G.time += 1 / hz;
    a.groundTeam = 1;
    b.update(1 / hz);
    if (stabilize) stabilizeBotForm(a, 1 / hz, !!b._nativeTraversalHandled, G);
    a.update(1 / hz);
  }
  return { a, b, wr: a.weaponRunner, tick, endPaint: () => { own = 1; } };
}

const spinners = ['splatling', 's3-spinner-downpour', 's3-spinner-quick',
  's3-spinner-serein', 's3-spinner-hyper', 's3-spinner-hypershort'];
const triples = ['s3-shooter-triplequick', 's3-shooter-triplemiddle'];
for (const hz of [30, 60, 120]) {
  for (const id of spinners) test(`${id} ${hz} Hz: paid spin becomes a stream, not a swim or a drink request`, () => {
    const { a, b, wr, tick } = lane(id, hz);
    for (let i = 0; i < 4 * hz; i++) {
      const charging = wr.charging;
      tick();
      if (!charging || wr.charging) continue;
      assert.equal(a.intent.fire, false);
      assert.equal(a.intent.squid, false);
      assert.equal(a.form, 'kid');
      assert.ok(wr.streaming, 'first release entered a real stream');
      tick();
      assert.equal(b._coolerPickupPending, false);
      assert.equal(a.intent.squid, false);
      assert.ok(wr.streaming);
      G.projectiles._s3SupportCoolers = [{ team: a.team, pos: a.pos.clone(), expires: G.time + 1 }];
      tick();
      assert.equal(b._coolerPickupPending, true, 'a live drink is still recognized');
      return;
    }
    assert.fail('no release');
  });
  for (const id of triples) test(`${id} ${hz} Hz: one trigger per burst, swim between bursts`, () => {
    // Test both the paint decision itself and the production form hold. The
    // latter can mask an early dive, but not a second press during emergence.
    for (const stabilize of [false, true]) {
      const { a, b, tick, endPaint } = lane(id, hz, stabilize);
      const gap = Math.ceil(a.weapon.catalogRecord.parameters.WeaponParam.RepeatFrame * hz / 60);
      const rounds = [];
      let presses = 0, swam = false;
      for (let i = 0; i < 2 * hz && rounds.length < 6; i++) {
        const ink = a.ink;
        tick();
        if (a.intent.fire) presses++;
        if (a.ink < ink) rounds.push(i);
        const between = rounds.length === 3 && i > rounds[2] && presses === 1;
        assert.equal(a.intent.squid, between, 'only the empty cooldown belongs to travel');
        assert.equal(a.form, between ? 'squid' : 'kid');
        if (between) swam = true;
      }
      assert.ok(swam, 'dive after the first three shots');
      assert.equal(presses, 2);
      assert.equal(rounds.length, 6);
      const next = rounds[3];
      assert.deepEqual(rounds, [0, gap, 2 * gap, next, next + gap, next + 2 * gap]);
      endPaint();
      for (let i = 0; i < hz && !a.intent.squid; i++) tick();
      assert.equal(b._turfHoldKid, false);
      assert.equal(a.intent.squid, true);
    }
  });
}

for (const id of triples) test(`${id}: finish the active burst when the lane fills, then dive during cooldown`, () => {
  const { a, b, wr, tick, endPaint } = lane(id, 60);
  tick();
  assert.equal(wr.catalogState.burst, 2);
  endPaint();
  const interval = a.weapon.catalogRecord.parameters.WeaponParam.RepeatFrame;
  const ticks = [0];
  for (let i = 1; i <= interval * 2; i++) {
    const ink = a.ink;
    tick();
    assert.equal(a.intent.fire, false);
    assert.equal(a.form, 'kid');
    if (a.ink < ink) ticks.push(i);
  }
  assert.deepEqual(ticks, [0, interval, 2 * interval]);
  assert.equal(wr.catalogState.burst, 0);
  assert.equal(b._turfPaintNeedPaint, false);
  tick();
  assert.ok(wr.cooldown > 0);
  assert.equal(a.intent.squid, true);
});

for (const hz of [30, 60, 120]) {
  test(`an allied cooler on another floor does not surface a travelling Bot at ${hz} Hz`, () => {
    for (const height of [-4, 4, 0, 1.2]) {
      G.projectiles.clear();
      const {a, b, tick, endPaint} = lane('shooter', hz);
      const reachable = height === 0 || height === 1.2;
      endPaint();
      a.form = 'squid';
      a.intent.squid = true;
      const stand = {team: a.team, pos: a.pos.clone(), expires: 10, taken: new Set()};
      stand.pos.y += height;
      G.projectiles._s3SupportCoolers.push(stand);
      let surfaced = false;
      for (let i = 0; i < hz / 2; ++i) {
        tick();
        surfaced ||= a.form === 'kid';
        G.projectiles.update(1 / hz);
      }
      assert.equal(stand.taken.has(a), reachable, `actual drink issued at offset ${height}m`);
      assert.equal(surfaced, reachable, `surfaced for pickup at offset ${height}m`);
      assert.equal(a.form, 'squid', 'resume swimming instead of holding kid form');
    }
  });
}

test('combat travel clears an obsolete pickup request as the actor changes floors', () => {
  G.projectiles.clear();
  const {a, b} = lane('roller', 60);
  const stand = {team: a.team, pos: a.pos.clone(), expires: 10, taken: new Set()};
  G.projectiles._s3SupportCoolers.push(stand);
  function approach(reachable) {
    a.intent.squid = true;
    f.botApplyTurfCombatPaint(b, G, a, 1 / 60, new f.THREE.Vector3(0, 0, 1), true, 0, 0, 15, 10, .8);
    assert.equal(b._coolerPickupPending, reachable);
    assert.equal(a.intent.squid, !reachable);
  }
  approach(true);
  a.pos.y = stand.pos.y + 4;
  approach(false);
  a.pos.y = stand.pos.y;
  approach(true);
  stand.taken.add(a);
  approach(false);
});
