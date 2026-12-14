import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture, STEP } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';

test('boss refill: tap on real dry turf, release loaded pencil, stop retrying on an unpaintable footprint', async () => {
  const f = await makeBotSpecialFixture(), { G } = f;
  G.boss = { hz: { threat: () => ({ ringIn: -1, level: 0 }) }, crabs: new Map(), segHit: () => null };
  let shots = 0;
  f.on('weapon:fire', () => shots++);
  for (const dry of [false, true]) {
    for (const id of ['roller', 's3-roller-wide', 's3-brush-mini', 's3-brush-normal', 's3-brush-heavy', 's3-charger-pencil']) {
      G.actors.length = 0;
      G.projectiles.clear();
      G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .5 });
      if (dry) G.paint.sample = () => 0;
      const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, 0], id);
      const b = a.bot = new f.BotBrain(a);
      b.think = b.repath = b.goalTimer = b.bombCd = 100;
      b._puddleAttempts = 2; // a previous refill is not this refill's budget
      a.special = 0;
      const pencil = id === 's3-charger-pencil';
      if (pencil) {
        a.update(STEP); // initialise the production runner's catalogue state
        a.weaponRunner.catalogState.rounds = 4;
      }
      a.ink = 9.9;
      let presses = 0;
      shots = 0;
      for (let i = 0; i < 180 && a.ink < 80; i++) {
        G.time = i * STEP;
        b.update(STEP);
        a.update(STEP);
        G.projectiles.update(STEP);
        G.paint.advanceSimulation(STEP);
        if (a.intent.fire) presses++;
        assert.equal(a.weaponRunner.rolling, false, id);
      }
      assert.ok(presses > 0 && presses <= 2, id);
      assert.ok(shots >= 1 && shots <= 2, id);
      if (!dry) {
        assert.equal(a.groundTeam, 1, id);
        assert.ok(a.ink > 60, id);
      }
      if (pencil) assert.equal(a.weaponRunner.catalogState.rounds, dry ? 2 : 3);
    }
  }
});
