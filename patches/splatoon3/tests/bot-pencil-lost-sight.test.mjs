import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture } from './bot-special-fixture.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';
import { applyChargerCombat } from '../runtime/bot-ai-charger.mjs';

test('R-PEN: hold the loaded round through cover, then hand it to the next action', async t => {
  const f = await makeBotSpecialFixture();
  const { G, THREE } = f;
  const id = 's3-charger-pencil';
  for (const hz of [30, 60, 120]) for (const action of ['reacquire', 'expire', 'retreat', 'refill']) {
    const { a, b, enemy } = f.scenario(f.WEAPONS[id].special, { weaponId: id });
    const dt = 1 / hz;
    // The scenario has a real wall at -3..3, z=29. Move the target behind
    // it between two samples, with a loaded follow-up already pressed.
    a.pos.set(0, 0, 13);
    a.special = 0;
    a.kidT = 4;
    enemy.pos.set(5, 0, 31);
    f.aim(a, b, enemy.pos);
    for (let x = -5; x <= 10; x++) for (let z = 6; z <= 38; z++) {
      G.paint.splat(new THREE.Vector3(x, 0, z), 1, 0, { seed: .5 });
    }
    for (let i = 0; i < 20; i++) G.paint.advanceSimulation(dt);
    const wr = a.weaponRunner;
    const step = () => {
      G.time += dt;
      b.update(dt);
      stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
      a.update(dt);
      G.projectiles.update(dt);
      G.paint.advanceSimulation(dt);
    };
    let frame = 0;
    while (frame < 2 * hz && !(wr.catalogState?.rounds === 4 && wr.catalogState.pressed)) {
      step(); frame++;
    }
    assert.equal(wr.catalogState.rounds, 4);
    assert.ok(wr.catalogState.pressed);
    enemy.pos.x = 2;
    const hp = enemy.hp, turf = a.stats.turf;
    for (let i = 0; i < 3; i++) {
      b._perceive();
      assert.ok(b._targetHidden());
      for (let j = 0; j < hz / 5; j++) step();
    }

    assert.ok(b.lostTimer > .48);
    assert.equal(wr.catalogState.rounds, 4);
    assert.equal(enemy.hp, hp);
    assert.equal(a.stats.turf, turf);
    if (action === 'expire') {
      // Keep the opponent occluded until the bot abandons pursuit. A
      // transition to paint must not release toward the previous sighting.
      for (let k = 0; k < hz * 3 && b.target; ++k) {
        if (k % (hz / 5) === 0) b._perceive();
        step();
      }
      assert.equal(b.target, null);
      assert.equal(b.mode, 'paint');
      assert.equal(wr.catalogState.rounds, 4);
      assert.equal(a.stats.turf, turf);
      for (let k = 0; k < hz && wr.catalogState.rounds === 4; ++k) step();
      assert.equal(wr.catalogState.rounds, 3, 'not an unbounded hold');
      for (let k = 0; k < hz / 5; ++k) step();
      assert.equal(wr.catalogState.rounds, 3);
      assert.ok(a.stats.turf > turf, 'the first round spent after pursuit actually paints');
      t.diagnostic(JSON.stringify({ hz, action, gain: a.stats.turf - turf }));
      continue;
    }
    if (action === 'retreat' || action === 'refill') {
      if (action === 'retreat') {
        a.hp = 10; a.lastDamage = 0;
        // The fixture's fixed random draw selects retreat at 30 Hz.
        // At 60/120 enter the retreat mode directly, then exercise
        // every production input/actor gate without forcing an intent.
        if (hz !== 30) { b.mode = 'retreat'; b.retreatT = 2.5; }
      } else {
        b.mode = 'refill'; b.refillUntil = .9; a.ink = 1;
      }
      const before = a.ink;
      step();
      assert.equal(b.mode, action);
      assert.equal(a.submerged, true);
      assert.equal(wr.catalogState.rounds, 4);
      assert.ok(a.ink > before);
      continue;
    }
    enemy.pos.x = 5;
    b._perceive();
    assert.ok(!b._targetHidden());
    step();
    assert.equal(wr.catalogState.rounds, 3, 'fire as soon as the target is seen again');
    for (let i = 0; i < hz / 5; i++) step();
    assert.ok(enemy.hp < hp, 'the recovered shot actually hit');
  }
});

test('R-PEN: neither start a fresh press nor force kid form after the brief hold', () => {
  for (const pressed of [false, true]) {
    const actor = {
      weapon: { id: 's3-charger-pencil' }, intent: { fire: !pressed, squid: true },
      weaponRunner: { catalogState: { rounds: 3, pressed } },
    };
    applyChargerCombat({ seeTimer: .6, lostTimer: .6 }, {}, actor, 1 / 60, null,
      { enemyVisible: true, range: 26, dist: 16, aimed: true });
    assert.equal(actor.intent.fire, pressed);
    assert.equal(actor.intent.squid, true);
  }
});


test('R-PEN combat uses already-scaled magazine cost with low remaining ink', () => {
  for (const hz of [30, 60, 120]) for (const [paid, damage, dist, keep] of [
    [20, 1, 20, false], // 25 < 28.125; old double scaling incorrectly continued
    [24, 1, 20, true],  // 29 >= 28.125
    [24, .1, 20, false], // emergency release after recent damage
    [24, 1, 4, false], // emergency release near the opponent
  ]) {
    const actor = {
      alive: true, grounded: true, groundTeam: 0, hp: 100, lastDamage: damage, ink: 5,
      weapon: { id: 's3-charger-pencil', kind: 'charger', sourceMainActor: 'WeaponChargerPencil',
        range: 26, rangeMax: 26, inkFull: 28.125, inkTankScale: 1,
        catalogRecord: { family: 'charger' } },
      s3: { modifiers: { inkSaverMain: .75 } },
      intent: { fire: true, squid: false },
      weaponRunner: { charging: true, charge: .7, cooldown: 0, catalogState: { paid, rounds: 0 } },
    };
    const brain = { seeTimer: 1.2, react: 0, target: { weapon: { range: 10 } } };
    applyChargerCombat(brain, {}, actor, 1 / hz, null,
      { enemyVisible: true, aimed: true, inkFrac: .05, range: 26, dist, dz: dist, off: 0 });
    assert.equal(actor.intent.fire, keep, JSON.stringify({ hz, paid, damage, dist }));
  }
});
