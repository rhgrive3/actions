import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture, STEP } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';
import { resolveSlosherArchetype } from '../runtime/bot-ai-slosher.mjs';

test('outer slosher turn: no one-tick dive before the swing, keep legitimate close-in swims', async () => {
  const f = await makeBotSpecialFixture();
  const { G, THREE } = f;
  for (let x = -4; x <= 4; x++) for (let z = -3; z <= 23; z++) {
    G.paint.splat(new THREE.Vector3(x, 0, z), 1, 0, { seed: .5 });
  }
  for (let i = 0; i < 20; ++i) G.paint.advanceSimulation(STEP);

  function trace(id, { velocity = -2, ink = 100, beyond = false } = {}) {
    G.actors.length = 0; G.projectiles.clear(); f.rounds.length = 0;
    const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, 0], id);
    const arch = resolveSlosherArchetype(a.weapon);
    const dist = a.weapon.range * (beyond ? arch.reachFrac + .1 : (arch.sweetMaxFrac + arch.reachFrac) / 2);
    const enemy = f.make('trizooka', 1, [0, 0, dist]);
    const b = f.brain(a, enemy);
    b.mode = 'fight'; b.strafeS = .6; b.ph1 = .4; b.t = 2;
    a.ink = ink; a.special = 0; a.lastFire = 10; a.weaponRunner.cooldown = STEP;
    a._probeGround();
    f.aim(a, b, enemy.pos);
    b.aimYaw = a.aimYaw = arch.sloshAimOffTol + .001;
    b.aimYawV = velocity;
    stabilizeBotForm(a, STEP, false, G);
    const rows = [];
    for (let frame = 1; frame <= 10; frame++) {
      G.time = frame * STEP;
      b.update(STEP);
      stabilizeBotForm(a, STEP, !!b._nativeTraversalHandled, G);
      a.update(STEP);
      rows.push({ submerged: a.submerged, fire: a.intent.fire, spent: a.ink < ink });
    }
    return rows;
  }

  for (const id of ['s3-slosher-diffusion', 'slosher', 's3-slosher-launcher',
    's3-slosher-bathtub', 's3-slosher-washtub', 's3-slosher-double']) {
    const rows = trace(id);
    const swing = rows.findIndex(r => r.fire);
    assert.ok(swing === 1 || swing === 2, id + ' actual aim still gates the swing');
    assert.equal(rows.slice(0, swing).some(r => r.submerged), false, id + ' pre-swing pulse');
    assert.equal(rows.findIndex(r => r.spent), swing, id + ' no form-change delay on the paid swing');
  }
  assert.ok(trace('s3-slosher-diffusion', { velocity: 2 })[0].submerged, 'still turning away');
  assert.ok(trace('s3-slosher-diffusion', { beyond: true })[0].submerged, 'out of reach');
  assert.ok(trace('s3-slosher-diffusion', { ink: 2 })[0].submerged, 'refill');
});
