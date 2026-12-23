// Dualies slide: body heading, somersault, low turret stance and the push-off
// effect, in the composed production Actor/Character at 30/60/120 Hz. The
// expected sequence was read from Nintendo's public 60 fps clips (Splatoon Base
// 0000863 / 0000865). Logic only: not a measurement of the retail game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from './source-loaded-actor-fixture.mjs';
import { SLIDE_CHANNELS, SLIDE_ROLL_FRAMES, SLIDE_ROLL_KEYS, SLIDE_SEAT, sampleSlideRoll, slideHeadingWeight, slideKneelWeight } from '../runtime/dualies-slide-pose.mjs';
import { adaptDualiesSlideFx } from '../dualies-slide-fx-adapter.mjs';
import { replaceOnce } from '../adapter.mjs';
import fs from 'node:fs';

test('the slide table is one forward somersault that ends seated, feet ahead', () => {
  assert.equal(SLIDE_ROLL_KEYS.length, SLIDE_ROLL_FRAMES + 1);
  for (const key of SLIDE_ROLL_KEYS) assert.equal(key.length, SLIDE_CHANNELS);
  assert.deepEqual([...sampleSlideRoll(0)], [...SLIDE_ROLL_KEYS[0]]);
  assert.deepEqual([...sampleSlideRoll(99)], [...SLIDE_SEAT]);
  assert.ok(SLIDE_SEAT[10] > .3 && SLIDE_SEAT[14] > .3, 'both feet ahead of the hips');
  assert.equal(slideHeadingWeight(9), 1);
  assert.equal(slideHeadingWeight(16), 0, 'faces the aim by the first turret round');
  assert.ok(slideKneelWeight(20, 1) > .5 && slideKneelWeight(20, 0) === 0, 'a sideways slide kneels sooner');
});

test('the body leads with its heading, stays off the aim hands and stands up without a pop', async () => {
  const f = await sourceLoadedActorFixture({ random: () => .5 }), { G, THREE } = f, landed = [];
  for (const hz of [30, 60, 120]) {
    f.reset();
    const a = await f.make(); a.setWeapon('dualies');
    const c = a.character, b = c.bones, dt = 1 / hz;
    const at = node => node.getWorldPosition(new THREE.Vector3()).sub(a.pos);
    const forward = () => new THREE.Vector3(0, 0, 1).transformDirection(b.hips.matrixWorld);
    const step = fire => { a.intent.fire = fire; a.ink = 100; G.time += dt; a.update(dt); G.projectiles.update(dt); };
    for (let i = 0; i < hz; i++) step(true);
    const origin = c.getMuzzle(new THREE.Vector3()).sub(a.pos);
    assert.equal(a.weaponRunner.tryDodge(new THREE.Vector3(1, 0, 0)), true);
    for (let i = 0; i < Math.round(hz / 15); i++) step(true);
    assert.ok(forward().x > .9, hz + ' the whole body turns to the slide before it leaves');
    let inverted = false, low = Infinity;
    for (let i = 0; i < hz && a.weaponRunner.dodge; i++) {
      step(true);
      inverted ||= at(b.head).y < at(b.hips).y;
      for (const hand of [0, 1]) low = Math.min(low, c.getMuzzleHand(new THREE.Vector3(), hand).y - a.pos.y);
    }
    assert.ok(inverted, hz + ' the head goes under the hips');
    assert.ok(low > .5, hz + ' no round can leave from the floor: ' + low);
    assert.ok(at(b.hips).y < .2, hz + ' lands seated');
    for (let i = 0; i < Math.round(hz * .3); i++) step(true);
    const shot = c.getMuzzle(new THREE.Vector3()).sub(a.pos);
    assert.ok(Math.abs(shot.y - origin.y) < .14, hz + ' the low stance keeps the shot height');
    assert.ok(at(c.weapon.muzzle).y < shot.y - .1, hz + ' while the drawn pistols are low');
    assert.ok(forward().z > .95 && at(b.hips).y < .34, hz + ' kneels toward the aim');
    landed.push(at(b.hips).y);
    // Walk off: the hips return over several frames, not in one.
    for (let i = 0; i < hz && c.s3DualiesPlanted; i++) step(false);
    let previous = at(b.hips).y, jump = 0;
    a.intent.move.set(0, 0, 1);
    for (let i = 0; i < hz; i++) { step(false); const y = at(b.hips).y; jump = Math.max(jump, Math.abs(y - previous) / dt); previous = y; }
    assert.ok(previous > .48, hz + ' stands again');
    assert.ok(jump < 5, hz + ' hips never pop: ' + jump);
  }
  assert.ok(Math.max(...landed) - Math.min(...landed) < .02, 'same stance at every tick rate: ' + landed);
});

test('the push-off effect waits for the coil on native and catalogue rolls', async () => {
  const root = new URL('../../../inkwave-public/src/fx/', import.meta.url);
  const hooks = adaptDualiesSlideFx('src/fx/fxHooks.js', fs.readFileSync(new URL('fxHooks.js', root), 'utf8'), replaceOnce);
  assert.match(hooks, /const roll = wr\.dodge \|\| wr\.catalogState\?\.roll;/);
  assert.ok(hooks.indexOf('roll.startup > 1e-6') < hooks.indexOf('fx.dodgeSkid'));
  const fx = adaptDualiesSlideFx('src/fx/fx.js', fs.readFileSync(new URL('fx.js', root), 'utf8'), replaceOnce);
  const body = fx.slice(fx.indexOf('  dodgeSplash('), fx.indexOf('  // Mid-roll'));
  assert.match(body, /G_STAR/); assert.match(body, /R_THIN/); assert.match(body, /F_QUIET/, 'floor jets never paint');
});
