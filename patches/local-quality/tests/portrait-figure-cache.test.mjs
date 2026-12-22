import test from 'node:test';
import assert from 'node:assert/strict';
import { cachePortrait, portraitPixels, PORTRAIT_PIXELS } from '../resource-budget.mjs';

const canvas = (n) => ({ width: n, height: n });

test('walking through the weapon list keeps two full figures and every small tile', () => {
  const owner = { _pcache: new Map(), mode: 'locker' };
  for (let i = 0; i < 40; i++) assert.equal(cachePortrait(owner, 'tile' + i, canvas(224), false, 0), true);
  const figures = Array.from({ length: 12 }, () => canvas(1024));
  figures.forEach((c, i) => assert.equal(cachePortrait(owner, 'figure' + i, c, false, 0), true));
  const keys = [...owner._pcache.keys()];
  assert.deepEqual(keys.filter((k) => k.startsWith('figure')), ['figure10', 'figure11']);
  assert.equal(keys.filter((k) => k.startsWith('tile')).length, 40);
  assert.equal(figures[0].width, 0, 'dropped figures release their pixels');
  assert.ok(portraitPixels(owner._pcache) <= PORTRAIT_PIXELS.desktop);
});
