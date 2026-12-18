import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../../inkwave-public/src/game/showcase.js', import.meta.url), 'utf8');
const start = source.indexOf('  portrait(req, cb) {');
const helper = source.lastIndexOf('  _lockerPortraitKey(req) {', start);
const methods = source.slice(helper < 0 ? start : helper, source.indexOf('\n  _portraitStep() {', start));

test('desktop locker body portrait cache distinguishes appearance of the same weapon', () => {
  const weapon = 's3-shooter-heavy', seen = [];
  let appearance = weapon;
  const Showcase = new Function('selectedWeaponAppearance', 'copyCanvas', `return class { ${methods} }`)(
    key => { seen.push(key); return appearance; }, canvas => ({ ...canvas }),
  );
  const studio = Object.assign(new Showcase(), {
    _pcache: new Map(), _pq: [], _c2: { set: () => ({ getHexString: () => 'abcdef' }) },
  });
  const request = { locker: true, kind: 'body', size: 320, weapon, style: { species: 'inkling' } };
  const received = [];
  const receive = canvas => received.push(canvas);
  const settle = (expected) => {
    const pending = studio._pq.shift();
    assert.ok(pending, 'new appearance must schedule an uncached portrait');
    studio._pcache.set(pending.key, { appearance: expected });
    for (const deliver of pending.cbs) deliver({ appearance: expected });
    return pending.key;
  };

  assert.ok(studio.portrait(request, receive));
  const oldKey = settle(appearance);
  assert.equal(studio.portrait(request, receive), null, 'same appearance reuses cache');
  appearance = 'Shooter_Heavy_02';
  assert.ok(studio.portrait(request, receive), 'same weapon with another appearance must not reuse old pixels');
  assert.notEqual(settle(appearance), oldKey);
  assert.deepEqual(received.map(canvas => canvas.appearance), [weapon, weapon, appearance]);
  appearance = weapon;
  assert.equal(studio.portrait(request, receive), null, 'returning to base reuses its own correct pixels');
  studio.portrait({ ...request, locker: false }, receive);
  assert.deepEqual(seen, [weapon, weapon, weapon, weapon], 'non-locker preview does not consult local appearance');
});
