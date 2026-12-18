import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture } from './bot-special-fixture.mjs';

const f = await makeBotSpecialFixture();
const { G } = f;
const blades = ['s3-saber-normal', 's3-saber-lite', 's3-saber-heavy'];
const bows = ['s3-stringer-normal', 's3-stringer-short', 's3-stringer-explosion'];

// Real Actor/WeaponRunner: an ally has finished painting the next band
// by the time our first drawing input reaches its release decision.
for (const id of [...blades, ...bows]) for (const hz of [30, 60, 120]) {
  test(`${id} at ${hz} Hz releases a paid draw once before resuming turf transit`, () => {
    G.actors.length = 0;
    G.projectiles.clear();
    G.match.time = 120;
    const a = f.make(f.WEAPONS[id].special, 0, [0, 0, 0], id);
    const b = f.brain(a);
    const wr = a.weaponRunner;
    a.special = 0;
    a.kidT = 5;
    const dt = 1 / hz;
    assert.ok(b._pathTo(new f.THREE.Vector3(0, 0, 18), .3));
    G.paint.regionStats = (_x, _y, _z, _r, _t, out = {}) =>
      Object.assign(out, { n: 20, own: 1, empty: 0, enemy: 0 });
    a.intent.fire = true;
    a.update(dt);
    assert.ok(wr.charging && wr.catalogState.paid > 0);
    let swimming = false;
    for (let i = 0; i < hz / 2; i++) {
      G.time += dt;
      a.groundTeam = 1;
      b.update(dt);
      assert.equal(b._turfPaintNeedPaint, false);
      assert.equal(a.intent.fire, false);
      if (wr.charging) {
        assert.equal(a.intent.squid, false, 'retain kid form through any minimum draw timer');
        assert.equal(b._turfHoldKid, true);
      } else {
        assert.equal(b._turfHoldKid, false);
        swimming ||= a.intent.squid;
      }
      a.update(dt);
    }
    assert.ok(swimming, 'transit resumes after release');
    assert.equal(G.projectiles.list.length, blades.includes(id) ? 1 : id === 's3-stringer-explosion' ? 5 : 3);
  });
}
