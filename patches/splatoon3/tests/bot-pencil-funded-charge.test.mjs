import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { applyChargerCombat } from '../runtime/bot-ai-charger.mjs';

const contact = {
  dist: 16, range: 23.4, dx: 0, dz: 16, enemyVisible: true, aimed: true, off: 0.01,
  idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
};

test('R-PEN: a funded charge survives low remaining ink and supplies a second shot', async () => {
  const f = await fixture({ productionComposition: true, fullRuntime: true, realProjectiles: true });
  for (const start of [40, 36, 100]) {
    const actor = f.make('s3-charger-pencil');
    f.G.actors = [actor];
    actor.ink = start;
    actor.kidT = 4;
    const brain = { seeTimer: 1.2, react: 0 };
    const runner = actor.weaponRunner;
    const step = () => {
      applyChargerCombat(brain, f.G, actor, 1 / 60, null, { ...contact, inkFrac: actor.ink / 100 });
      f.G.time += 1 / 60;
      actor.update(1 / 60);
    };
    let held = 0;
    do {
      step();
      if (actor.intent.fire) held++;
    } while (actor.intent.fire && held < 90);
    if (start === 36) {
      assert.ok(held < 72, 'underfunded: retain emergency release');
      assert.equal(runner.catalogState.rounds, 0);
      continue;
    }
    assert.equal(held, 72, 'full charge using the unmodified production runner');
    assert.equal(runner.catalogState.rounds, 4);
    const afterFirst = actor.ink;
    for (let i = 0; i < 25 && runner.catalogState.rounds === 4; i++) step();
    assert.equal(runner.catalogState.rounds, 3, 'loaded follow-up was emitted');
    assert.ok(actor.ink >= afterFirst - 1e-6, 'the magazine is paid for once');
  }
});

test('R-PEN: compare the actual modified full-charge cost with partial payment plus balance', () => {
  for (const [inkSaverMain, inkTankScale, expected] of [[1, 1, false], [0.8, 1, true], [1, 1.25, true]]) {
    const actor = {
      weapon: { id: 's3-charger-pencil', inkFull: 37.5, inkTankScale },
      weaponRunner: { charging: true, charge: 0.90, catalogState: { paid: 27 } },
      intent: {}, s3: { modifiers: { inkSaverMain } }, ink: 3,
    };
    applyChargerCombat({}, {}, actor, 1 / 60, null, { ...contact, inkFrac: 0.03 });
    assert.equal(actor.intent.fire, expected);
  }
});

test('R-PEN: retain emergency release under pressure; no low-ink exception on a lost sighting', () => {
  for (const scene of [
    { dist: 6, lastDamage: 2, enemyVisible: true },
    { dist: 16, lastDamage: 0.1, enemyVisible: true },
    { dist: 16, lastDamage: 2, enemyVisible: false },
  ]) {
    const actor = {
      weapon: { id: 's3-charger-pencil', inkFull: 37.5 },
      weaponRunner: { charging: true, charge: 0.90, catalogState: { paid: 34 } },
      intent: { fire: true }, ink: 4, lastDamage: scene.lastDamage,
    };
    const brain = { seeTimer: scene.enemyVisible ? 1.2 : 0 };
    if (!scene.enemyVisible) brain.target = { get weapon() { throw Error('hidden opponent'); } };
    applyChargerCombat(brain, {}, actor, 1 / 60, null, {
      ...contact, dist: scene.dist, dz: scene.dist, enemyVisible: scene.enemyVisible, inkFrac: 0.04,
    });
    assert.equal(actor.intent.fire, false);
  }
});
