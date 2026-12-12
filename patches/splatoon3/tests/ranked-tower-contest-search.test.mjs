import test from 'node:test';
import assert from 'node:assert/strict';
import { towerContestSearchMove } from '../runtime/ranked/bots.mjs';

// A contested Tower stops until one team clears the deck. A rider who cannot
// see the other rider behind the pole must circle it rather than stand still,
// whatever else it can see (a remembered rider, an enemy beyond duel range).
const tower = (riders) => ({
  mode: 'tower',
  stage: { tower: { halfSize: 1.4 } },
  rule: { state: { riders, position: { x: 0, y: 3, z: 0 } } },
});
const rider = (extra = {}) => ({ team: 0, pos: { x: 0.9, y: 3, z: 0.9 }, ...extra });

test('a rider on a contested deck circles the pole', () => {
  const out = { x: 0, y: 0, z: 0 };
  assert.equal(towerContestSearchMove(rider(), tower([1, 1]), null, out), true);
  assert.ok(Math.hypot(out.x, out.z) > 0.1);
});

test('the search ignores what the rider can see; only the public contest matters', () => {
  const out = { x: 0, y: 0, z: 0 };
  // A visible enemy 18 units away on the floor, beyond the 16-unit duel range,
  // must not make the rider hold still: the search does not read targets.
  const a = rider({ _target: { team: 1, pos: { x: 18, y: 0, z: 0.9 } } });
  assert.equal(towerContestSearchMove(a, tower([1, 1]), null, out), true);
});

test('no search when the deck is not contested, outside Tower, or in a special', () => {
  const out = { x: 0, y: 0, z: 0 };
  assert.equal(towerContestSearchMove(rider(), tower([1, 0]), null, out), false);
  assert.equal(towerContestSearchMove(rider(), { ...tower([1, 1]), mode: 'zones' }, null, out), false);
  assert.equal(towerContestSearchMove(rider({ specialActive: true }), tower([1, 1]), null, out), false);
});
