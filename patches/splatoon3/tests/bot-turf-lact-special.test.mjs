import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture } from './bot-special-fixture.mjs';

const f = await makeBotSpecialFixture();
const { G } = f;
function lane({ target = false, full = true, length = 18, time = 140 } = {}) {
  const { a, b } = f.scenario('tentaMissiles', { weaponId: 's3-stringer-short' });
  if (!target) {
    G.actors.splice(1);
    b.target = null;
    b.seeTimer = 0;
  }
  if (!full) a.special = 0;
  G.match.time = time;
  b.bombCd = 0;
  assert.ok(b._pathTo(new f.THREE.Vector3(0, 0, length), .3));
  b.repath = 100;
  return { a, b };
}

for (const hz of [30, 60, 120]) {
  function tick(a, b) {
    const dt = 1 / hz;
    b.update(dt);
    assert.ok(!(a.intent.special && a.intent.sub), 'admit only one action');
    G.time += dt;
    a.update(dt);
    G.projectiles.update(dt);
    G.paint.advanceSimulation(dt);
  }
  for (const full of [true, false]) test(`LACT ${hz} Hz: ${full ? 'ready' : 'empty'} gauge allows a long clear lane to receive one Curling`, () => {
    const { a, b } = lane({ full });
    const gauge = a.special, ink = a.ink;
    assert.ok(b._pathRemaining() >= 10);
    tick(a, b);
    assert.equal(b.mode, 'paint');
    assert.ok(b._turfMultiCache.multiActive && b._turfMultiCache.effOwn < .35);
    assert.equal(a.intent.sub, true);
    assert.equal(a.weaponRunner.aimingSub, true);
    for (let i = 0; i < hz && !G.projectiles.bombs.length; i++) tick(a, b);
    assert.equal(G.projectiles.bombs.length, 1);
    assert.equal(G.projectiles.bombs[0].s3Sub.id, 'curling');
    assert.equal(a.ink, ink - f.SUB.curling.inkCost);
    assert.equal(a.special, gauge);
    assert.equal(a.stats.specials, 0);
  });
  test(`LACT ${hz} Hz: a recognized target admits real missiles instead of Curling`, () => {
    const { a, b } = lane({ target: true });
    tick(a, b);
    assert.equal(a.specialActive?.id, 'tentaMissiles');
    assert.equal(a.stats.specials, 1);
    // Searching holds the ready gauge; the real lock/fire edge spends it.
    assert.equal(a.special, a.specialCost());
    for (let i = 0; i < hz && !G.projectiles.list.some(p => p.s3AllSpecial === 'tentaMissiles'); i++) {
      tick(a, b);
      assert.equal(a.weaponRunner.aimingSub, false);
      assert.equal(G.projectiles.bombs.length, 0);
    }
    assert.ok(G.projectiles.list.some(p => p.s3AllSpecial === 'tentaMissiles'), 'the recognized enemy receives a real missile lock and launch');
    assert.equal(a._s3AllSpecialState.phase,'launching');
    assert.ok(a.special < a.specialCost(),'the missile launch starts draining the gauge');
    assert.ok(b.bombCd <= 0);
  });
  test(`LACT ${hz} Hz: a short route still saves the sub`, () => {
    const { a, b } = lane({ length: 4 });
    assert.ok(b._pathRemaining() < 10);
    tick(a, b);
    assert.equal(a.intent.sub, false);
    assert.equal(a.stats.specials, 0);
    assert.ok(b.bombCd <= 0);
  });
}

test('LACT: a special already requested before turf logic still wins', async () => {
  const { botApplyTurfPaintMechanics } = await import('../runtime/bot-turf-paint.mjs');
  const { a, b } = lane();
  b._turfMultiCache = { multiActive: true, effOwn: 0 };
  a.intent.special = true;
  botApplyTurfPaintMechanics(b, G, a, 1 / 60, new f.THREE.Vector3(0, 0, 1), true, 0, 1);
  assert.equal(a.intent.special, true);
  assert.equal(a.intent.sub, false);
  assert.equal(b.bombCd, 0);
});
