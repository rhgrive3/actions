import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';

test('Squeezer leaves short auto paint for a visible distant duel, not close fights or Jet', async () => {
  const f = await makeBotSpecialFixture(), { G, THREE } = f;
  const push = G.projectiles._push, shots = [];
  let tick;
  G.projectiles._push = function (p) {
    shots.push({ tick, key: p.catalog?.descriptor?.key });
    return push.call(this, p);
  };
  for (const hz of [60, 30, 120]) {
    for (const [id, dist] of [['s3-shooter-flash', 17], ['s3-shooter-flash', 9], ['s3-shooter-long', 17]]) {
      const dt = 1 / hz, label = id + ' ' + dist + 'm @ ' + hz;
      G.actors.length = f.rounds.length = shots.length = 0;
      G.projectiles.clear();
      G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .5 });
      G.paint.splat(new THREE.Vector3(), 3, 0, { seed: .5 });
      for (let i = 0; i < 20; i++) G.paint.advanceSimulation(dt);
      const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, 0], id);
      const enemy = f.make('trizooka', 1, [0, 0, 40]);
      const b = f.brain(a);
      a.ink = 100; a.special = enemy.special = 0; a.kidT = a.lastFire = 10;
      a._probeGround();
      enemy.hp = 10000;
      b._pathTo(new THREE.Vector3(0, 0, 14), .6);
      const acquire = Math.round(.6 * hz), lose = Math.round(1.3 * hz);
      for (tick = 0; tick < 2.1 * hz; tick++) {
        // Enter combat already holding automatic fire. Control only the
        // perception/starting pose; real steering, cooldown and hits follow.
        if (tick === acquire) {
          enemy.pos.copy(a.pos); enemy.pos.z += dist;
          b.target = enemy; b.seeTimer = 1.2;
          f.aim(a, b, enemy.pos);
        }
        if (tick === lose) {
          b.target = null; b.seeTimer = 0; enemy.pos.z = 40;
          b._pathTo(new THREE.Vector3(0, 0, 18), .6);
        }
        G.time = tick * dt;
        b.update(dt);
        stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
        if (tick >= acquire && tick < lose) {
          assert.equal(a.intent.squid, false, label + ': no swim pulse between taps');
          if (id === 's3-shooter-long') assert.ok(a.intent.fire, label + ': Jet holds');
        }
        a.update(dt);
        G.projectiles.update(dt);
        G.paint.advanceSimulation(dt);
      }
      const fight = shots.filter(s => s.tick >= acquire && s.tick < lose);
      assert.ok(fight.length >= 5 && enemy.hp < 10000, label + ': projectiles reach the target');
      if (id === 's3-shooter-flash') {
        assert.ok(shots.some(s => s.tick < acquire && s.key === 'variable'), label + ': auto paint');
        assert.ok(fight.every(s => s.key === (dist === 17 ? 'normal' : 'variable')), label);
        if (hz === 60) assert.ok(shots.some(s => s.tick >= lose && s.key === 'variable'), label + ': resume paint');
      }
    }
  }
});

test('Squeezer: cross-lane tracking, real wall occlusion and short-range boundary ink cost', async () => {
  const f = await makeBotSpecialFixture(), { G, THREE } = f;
  const id = 's3-shooter-flash';
  for (const hz of [30, 60, 120]) {
    const dt = 1 / hz, hide = Math.round(.6 * hz);
    let closeCost;
    for (const trial of ['cross', 'cover', 'close', 'edge', 'far']) {
      const z = trial === 'cover' ? 13 : 0;
      const dist = trial === 'cover' ? 15 : trial === 'cross' ? 17 : trial === 'far' ? 18 : 11.18;
      G.actors.length = f.rounds.length = 0;
      G.projectiles.clear();
      G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .5 });
      G.paint.splat(new THREE.Vector3(0, 0, z), 3, 0, { seed: .5 });
      for (let i = 0; i < 20; i++) G.paint.advanceSimulation(dt);
      const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, z], id);
      const e = f.make('trizooka', 1, [0, 0, z + dist]);
      const b = f.brain(a, e);
      b.think = 0;
      a.special = e.special = 0; a.ink = 100; a.kidT = a.lastFire = 10;
      e.hp = 10000;
      a._probeGround();
      f.aim(a, b, e.pos);
      let preCover = 0;
      for (let i = 0; i < hz * (trial === 'cover' ? 1.2 : 2); i++) {
        if (trial === 'far') {
          a.pos.set(0, 0, 0); a.vel.set(0, 0, 0);
        } else if (trial === 'cross') {
          e.pos.x = 3.5 * i * dt; e.vel.x = 3.5;
        } else if (trial === 'cover' && i === hide) {
          preCover = f.rounds.length;
          e.pos.z = 31.5; // behind the fixture wall at z = 29..30
          b.think = 0;
        } else if (trial === 'edge' || trial === 'close') {
          e.pos.copy(a.pos);
          e.pos.z += dist + (trial === 'close' ? -.1 : .08 * Math.sin((i + .5) * dt * 8 * Math.PI));
        }
        G.time = i * dt;
        b.update(dt);
        stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
        if (trial === 'cover' && i === hide) assert.ok(b._targetHidden());
        a.update(dt);
        G.projectiles.update(dt);
        G.paint.advanceSimulation(dt);
      }
      if (trial === 'cross') assert.ok(10000 - e.hp > 2 * 38, 'landing hits beyond the opening pair');
      if (trial === 'cover') assert.ok(preCover > 0 && f.rounds.length === preCover, 'stop when occluded');
      if (trial === 'close') closeCost = 100 - a.ink;
      if (trial === 'far') assert.ok(100 - a.ink <= closeCost + 1e-6 && f.rounds.length > 2,
        'do not buy repeated taps outside reliable reach');
      if (trial === 'edge') assert.ok(closeCost > 0 && Math.abs(100 - a.ink - closeCost) < 1e-6, 'avoid costly tap churn');
    }
  }
});
