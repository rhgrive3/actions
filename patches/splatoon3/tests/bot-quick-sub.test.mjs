import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { readFileSync } from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

test('production quick-sub composition preserves the attack eligibility and frame-scaled chance', () => {
  const raw = readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url), 'utf8');
  const composed = adaptBuildSource('src/game/bots.js', raw);
  assert.ok(composed.includes('this.bombCd <= 0 && !this._quickSubDelay && botCanRandomAttackSub(a) && a.ink > selectedSubCost(a, SUB) + 8'));
  assert.ok(composed.includes('this.bombCd <= 0 && !this._quickSubDelay && !T.crab && botCanRandomAttackSub(a) && a.ink > selectedSubCost(a, SUB) + 10'));
  assert.ok(composed.includes('Math.random() < botFrameChance(0.02 * (1 + this.diff.fireDiscipline), dt)'));
  assert.ok(composed.includes('Math.random() < botFrameChance(0.025, dt)'));
});

const dt = 1 / 60;
async function setup(weapon = 'charger') {
  const f = await fixture({
    fullRuntime: true, productionComposition: true, realProjectiles: true,
    extraExports: `
      export { BotBrain } from './inkwave-public/src/game/bots.js';
      export { botTryQuickSub } from './patches/splatoon3/runtime/bot-combat-quality.mjs';`,
  });
  const a = f.make(weapon);
  a.isBot = true; a.alive = true; a.ink = 100; a.kidT = 2; a.form = 'kid';
  a.pos.set(0, 0, 0);
  const b = a.bot = new f.BotBrain(a);
  b.bombCd = 0;
  const attempt = () => f.botTryQuickSub(b, f.G, 8);
  // Exercise the actual Bot press/release tail and the native paid sub owner.
  function step() {
    b._tail(dt, new f.THREE.Vector3(), 0, 0, 8, false);
    f.tick(a);
  }
  return { f, a, b, wr: a.weaponRunner, attempt, step };
}

test('direct random R decision keeps a live charge, even when the ordinary bomb is affordable', async () => {
  const { f, a, b, wr, attempt } = await setup();
  a.intent.fire = true;
  f.tick(a, 15);
  const paid = a.ink, charged = wr.charge;
  assert.ok(wr.charging && charged > 0 && paid < 100 && paid > 78);
  assert.equal(attempt(), false);
  assert.equal(a.intent.fire, true);
  assert.equal(a.intent.sub, false);
  assert.equal(b._bombAim || b._releaseBomb, false);
  assert.equal(b.bombCd, 0);
  f.tick(a);
  assert.ok(wr.charge > charged);
  assert.equal(wr.s3ChargerCancelSubRemaining, 0);
});

test('Tenta: paid volley survives a random R request on either floor or air', async () => {
  const { f, a, b, wr, attempt } = await setup('s3-shelter-wide');
  assert.equal(a.weapon.sub, 'beakon');
  a.intent.fire = true;
  f.tick(a);
  a.intent.fire = false;
  assert.equal(a.ink, 89);
  const shot = wr.catalogState.pending;
  assert.ok(shot);
  for (const grounded of [true, false]) {
    a.grounded = grounded;
    assert.equal(attempt(), false);
    assert.equal(wr.catalogState.pending, shot);
    assert.equal(b.bombCd, 0);
    assert.equal(a.intent.sub, false);
  }
  let fired = 0;
  const fire = shot.fire;
  shot.fire = () => { fired++; return fire(); };
  f.tick(a, 16);
  assert.equal(fired, 1);
  assert.equal(f.G.projectiles._s3SubObjects?.length || 0, 0);
});

for (const [weapon, sub] of [['charger', 'bomb'], ['s3-shelter-wide', 'beakon']]) {
  test('valid quick '+sub+' commits exactly once, only on the paid release', async () => {
    const { f, a, b, attempt, step } = await setup(weapon);
    assert.equal(a.weapon.sub, sub);
    if (sub === 'beakon') a.isLocal = true; // local bot-owned (autopilot) dispatch
    a.grounded = false;
    if (sub === 'beakon') {
      assert.equal(attempt(), false);
      assert.equal(b.bombCd, 0);
      assert.equal(b._quickSubDelay, 0);
      a.grounded = true;
    }
    assert.equal(attempt(), true);
    step();
    assert.equal(a.ink, 100);
    assert.equal(b.bombCd, 0);
    assert.equal(b._releaseBomb, true);
    step();
    assert.equal(b._releaseBomb, false);
    assert.equal(a.intent.sub, false);
    for (let i = 0; i < 12 && a.ink === 100; i++) {
      assert.equal(b.bombCd, 0);
      step();
    }
    assert.ok(a.ink < 100);
    assert.equal(b.bombCd, 8);
    assert.equal(b._quickSubDelay, 0);
    assert.equal(attempt(), false);
    for (let i = 0; i < 5; i++) step();
    const list = sub === 'beakon' ? f.G.projectiles._s3SubObjects : f.G.projectiles.bombs;
    assert.equal(list.length, 1);
    if (sub === 'beakon') assert.equal(list[0].phase, 'deployed');
    b.reset();
    assert.equal(b._bombAim || b._releaseBomb, false);
    assert.equal(b._quickSubDelay, 0);
  });
}

test('world gates are checked before the random tap; no side effects on rejection', async () => {
  const { f, a, b, attempt } = await setup();
  a.weapon = { ...a.weapon, sub: 'inkMine' };
  f.G.level.blocks[0] = { grate: true }; a.ground.block = 0;
  assert.equal(attempt(), false);
  f.G.level.blocks[0].grate = false;
  const mine = f.G.projectiles.throwBomb(a);
  assert.equal(mine.phase, 'deployed');
  assert.equal(attempt(), false);
  a.weapon = { ...a.weapon, sub: 'torpedo' };
  const torpedo = f.G.projectiles.throwBomb(a);
  assert.ok(torpedo);
  assert.equal(attempt(), false);
  assert.equal(b._quickSubDelay, 0);
  assert.equal(a.intent.sub, false);
  torpedo.dead = true;
  assert.equal(attempt(), true);
});

test('a rejected release leaves no retry delay or queued input; reset and death are clean', async () => {
  const { f, a, b, wr, attempt, step } = await setup('s3-shelter-wide');
  assert.equal(attempt(), true);
  step();
  a.grounded = false;
  step();
  f.tick(a, 10);
  assert.equal(a.ink, 100);
  assert.equal(wr.aimingSub, false);
  assert.equal(wr.s3SubReady, null);
  assert.equal(b.bombCd, 0);
  // The ordinary BotBrain.update must reconcile a lost booking before
  // dispatching to the boss-specific action owner (no death/reset needed).
  f.G.boss = {};
  let entered = false;
  b._bossTick = () => { entered = true; assert.equal(b._quickSubDelay, 0); };
  b.update(dt);
  assert.equal(entered, true);
  assert.equal(b._quickSubDelay, 0);
  a.grounded = true;
  assert.equal(attempt(), true);
  a.alive = false;
  b.update(dt);
  assert.equal(b._quickSubDelay, 0);
  assert.equal(b._releaseBomb || b._bombAim || a.intent.sub, false);
  a.alive = a.grounded = true;
  assert.equal(attempt(), true);
  b.reset();
  assert.equal(b._quickSubDelay, 0);
  assert.equal(b._releaseBomb || b._bombAim, false);
});

test('one-tick decisions never erase other paid or pending actions, but re-arm when clear', async () => {
  const { wr, a, b, attempt } = await setup();
  for (const occupied of [
    { s3BlasterWindup: dt }, { lockT: dt }, { s3Stored: {} }, { s3ReleaseHold: true },
    { s3ShooterStreamActive: true, s3ShooterHeld: true }, { streaming: true }, { rolling: true },
    { flick: 0 }, { slosh: 0 }, { s3PostShotRemaining: dt }, { s3ChargerCancelSubRemaining: dt },
    { catalogState: { saberReserve: {} } }, { catalogState: { swingBuffer: dt } },
    { catalogState: { stop: dt }, a: { weapon: { catalogRecord: { family: 'splatana' } } } },
    { catalogState: { stored: {} } }, { catalogState: { rounds: 2 } },
    { catalogState: { canopy: { open: true, launched: false } } },
    { catalogState: { pending: {} } },
  ]) {
    a.weaponRunner = { ...wr, ...occupied };
    assert.equal(attempt(), false, JSON.stringify(occupied));
    assert.equal(b.bombCd, 0);
    assert.equal(a.intent.sub, false);
  }
  a.weaponRunner = wr;
  assert.equal(attempt(), true);
});

test('native dualies opening shot is not erased by an optional sub', async () => {
  const {f,a,wr,attempt} = await setup('dualies');
  a.intent.fire = true;
  f.tick(a);
  assert.ok(wr.s3DualiesHeld && wr.s3DualiesStart > 0);
  assert.equal(attempt(),false);
  assert.equal(a.intent.sub,false);
  const paid = a.ink;
  for (let i=0;i<20 && a.ink===paid;i++) f.tick(a);
  assert.ok(a.ink<paid,'the native first shot was paid');
  a.intent.fire=false;
  f.tick(a,30);
  assert.equal(attempt(),true,'sub may resume after the held sequence and its locks');
});
