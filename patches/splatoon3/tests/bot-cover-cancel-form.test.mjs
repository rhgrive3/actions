import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';

const setup = () => fixture({
  fullRuntime: true, productionComposition: true, realProjectiles: true,
  extraExports: `
    export { BotBrain } from './inkwave-public/src/game/bots.js';
    export { cancelCoverBombHold, botCoverReapplySubCancel } from './patches/splatoon3/runtime/bot-cover-ballistics.mjs';
    export { stabilizeBotForm } from './patches/splatoon3/runtime/bot-form-stability.mjs';`,
});

// Use the real Bot tail (including travel form) and release edge in Actor.update.
// Only placement/collision are held fixed; no injected aimingSub/pending state.
function hold(f, hz = 60) {
  const a = f.make('shooter'), dt = 1 / hz;
  a.alive = a.isBot = true; a.kidT = 2; a.form = 'kid'; a.ink = 100;
  const b = a.bot = new f.BotBrain(a), i = a.intent, wr = a.weaponRunner;
  const tick = () => { f.G.time += dt; a.update(dt); };
  const stable = () => f.stabilizeBotForm(a, dt);
  const tail = () => b._tail(dt, new f.THREE.Vector3(), 0, 0, 8, false);
  i.sub = true;
  stable(); tick();
  assert.ok(wr.aimingSub && wr.s3SubReady && !wr.s3SubReady.pending && a._prevIntent.sub);
  b._coverBomb = { phase: 'aim', yaw: 0, pitch: .2, holdT: .1 };
  const cancel = () => f.cancelCoverBombHold(b, a, i, dt);
  const settle = () => {
    for (let n = 0; n < Math.ceil(hz * .35); n++) {
      i.squid = i.sub = false; stable(); tick();
    }
  };
  return { a, b, i, wr, cancel, tail, stable, tick, settle };
}

test('explicit cover cancel survives steering and stabilization, without committing a throw', async () => {
  const f = await setup();
  for (const hz of [30, 60, 120]) for (const mode of ['ground', 'grate-hop', 'ranked']) {
    const { a, b, i, wr, cancel, tail, stable, tick, settle } = hold(f, hz);
    if (mode === 'grate-hop') {
      a.ground.grate = true;
      cancel(); tail(); stable(); tick();
      assert.ok(i.sub && !i.squid && wr.aimingSub);
      a.grounded = false;
    }
    assert.ok(cancel());
    if (mode === 'ranked') {
      i.squid = false; i.sub = true;
      assert.ok(f.botCoverReapplySubCancel(b, i));
    }
    tail();
    assert.equal(i.subCancelTap, false);
    assert.ok(i.squid && !i.sub);
    stable(); tick(); settle();
    assert.equal(a.ink, 100, mode + ' @ ' + hz);
    assert.equal(wr.s3SubReady, null);
    assert.equal(wr.aimingSub, false);
    assert.equal(f.G.projectiles.bombs.length, 0);
  }
});

test('ordinary travel cannot turn an intended release into a cancel', async () => {
  const f = await setup();
  for (const mode of ['travel', 'committed', 'replacement']) {
    const { a, b, i, wr, cancel, tail, stable, tick, settle } = hold(f);
    if (mode === 'replacement') {
      cancel(); tail();
      wr.reset(); i.sub = true; i.squid = false; tick();
      assert.ok(wr.aimingSub);
    }
    if (mode === 'committed') {
      i.sub = false; tick();
      assert.ok(wr.s3SubReady.pending);
      b._coverBomb.phase = 'release';
      assert.equal(cancel(), false);
    }
    i.sub = false; i.squid = true; stable();
    assert.equal(i.squid, false);
    tick(); settle();
    assert.ok(a.ink < 100);
  }
  assert.equal(f.G.projectiles.bombs.length, 3);
});
