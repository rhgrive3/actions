// Bot Splat Brella / Recycled Brella 24 reactive guard against the production
// catalog runner: the guard hold must outlast the canopy's startup + open clock,
// otherwise the bot holds fire without ever deploying a canopy.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './source-fixture.mjs';
import {makePaintWorld} from './paint-authority-fixture.mjs';
import { applyBrellaCombat } from '../runtime/bot-ai-brella.mjs';

for (const id of ['s3-shelter-normal', 's3-shelter-focus']) for (const hz of [60, 120]) {
  test(`${id} bot reactive guard opens the real catalog canopy at ${hz} Hz`, async () => {
    const f = await fixture({fullRuntime: true, productionComposition: true, realProjectiles: true});
    makePaintWorld(f); f.G.settings = {}; f.setRandom(() => .37);
    const a = f.make(id); a.form = 'kid'; a.pos.set(0, 0, 0); a.aimDir.set(0, 0, 1); a.aimPoint.set(0, 1.05, 100);
    a.character.getMuzzle = out => out.copy(a.pos).add(new f.THREE.Vector3(0, 1.05, .3));
    a.lastDamage = 0.05;
    const brain = {react: 0, strafeS: 1};
    const move = {x: 0, y: 0, z: 1, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }};
    let prev = false, held = 0, openTicks = 0;
    for (let i = 0; i < hz; i++) {
      a.intent.fire = false;
      applyBrellaCombat(brain, f.G, a, 1 / hz, move, {family: 'brella', dist: 8, range: a.weapon.range, dx: 0, dz: 8,
        enemyVisible: true, aimed: true, off: 0.02, inkFrac: a.ink / 100});
      const fire = !!a.intent.fire;
      a.weaponRunner.update(1 / hz, {fire, firePressed: fire && !prev});
      a._prevIntent = {fire};
      prev = fire;
      if (fire) held++;
      if (a.weaponRunner.catalogState?.canopy?.open) openTicks++;
      if (held > 0 && !fire) break;
    }
    assert.ok(held > 0, 'guard engaged');
    assert.ok(openTicks / hz >= 0.12, `canopy open for ${openTicks} ticks of a ${held}-tick guard`);
    assert.equal(a.weaponRunner.catalogState?.canopy?.launched ?? false, false, 'guard never launches the canopy');
  });
}
