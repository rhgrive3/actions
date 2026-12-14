import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture } from './bot-special-fixture.mjs';

test('LACT keeps swimming on clear routes, but still covers gaps and short goals', async () => {
  const f = await makeBotSpecialFixture();
  const { G } = f;
  for (const [near, flank, length, ink, paint] of [
    [.72, .79, 18, 100, false],
    [.72, .79, 18, 70, false],
    [.72, .79, 4, 100, true],
    [.72, .67, 18, 70, true],
    [.62, .79, 18, 70, true],
  ]) {
    G.actors.length = 0;
    const a = f.make('tentaMissiles', 0, [0, 0, 0], 's3-stringer-short');
    const b = f.brain(a);
    a.special = 0;
    a.groundTeam = 1;
    a.ink = ink;
    assert.ok(b._pathTo(new f.THREE.Vector3(0, 0, length), .3));
    G.paint.regionStats = (_x, _y, _z, r, _t, out = {}) => {
      const own = r === 1.5 ? near : r === 1.6 ? flank : .79;
      return Object.assign(out, { n: 100, own, enemy: 0, empty: 1 - own });
    };
    f.tick(a, b);
    const cache = b._turfMultiCache;
    assert.ok(cache.multiActive && cache.effOwn < .78);
    assert.equal(cache.shapeActiveCount === 0, flank === .79);
    assert.equal(b._turfPaintNeedPaint, paint);
    assert.equal(a.intent.fire, paint);
    assert.equal(a.intent.squid, !paint);
    assert.equal(a.form, paint ? 'kid' : 'squid');
  }
});
