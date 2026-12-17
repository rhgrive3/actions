import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SPECIES, SPECIES_NAMES, normalizeSpecies, randomStyle, resolveStyle, withCharacterSpecies,
} from '../../../inkwave-public/src/game/character-style.js';
import {
  validMeUpdate, validNetworkAppearance, validLobbySnapshot,
} from '../../reliability/session-admission.mjs';

test('character species is a stable stored ID distinct from a customisation index', () => {
  assert.deepEqual(SPECIES, ['inkling', 'octoling']);
  assert.deepEqual(SPECIES_NAMES, ['Inkling', 'Octoling']);
  const saved = { hair: 3, skin: 4, outfit: 7, eyes: 2, hat: 0, brows: 1, species: 'octoling' };
  assert.deepEqual(resolveStyle(JSON.parse(JSON.stringify(saved)), 279), saved);
  assert.equal(withCharacterSpecies(saved).species, 'octoling');
  assert.notEqual(withCharacterSpecies(saved), saved);
});

test('legacy, missing and invalid species are Inkling; existing look is not re-rolled', () => {
  const legacy = { hair: 3, skin: 4, outfit: 7, eyes: 2, hat: 0, brows: 1, extension: 'keep' };
  assert.deepEqual(resolveStyle(legacy, 279), { ...legacy, species: 'inkling' });
  assert.equal(Object.hasOwn(legacy, 'species'), false);
  for (const bad of [undefined, null, 0, 1, true, 'OCTOLING', 'octopus', { name: 'octoling' }, ['octoling']]) {
    assert.equal(normalizeSpecies(bad), 'inkling');
    assert.equal(resolveStyle({ ...legacy, species: bad }).species, 'inkling');
  }
  for (const raw of [null, undefined, [], 30, false]) {
    assert.equal(resolveStyle(raw, 202).species, 'inkling');
  }
});

test('bot walks and the default style roll use the same existing RNG sequence', () => {
  const points = [0.323, 0.411, 0.812, 0.215, 0.3, 0.92, 0.332];
  let i = 0;
  assert.deepEqual(randomStyle(() => points[i++]), {
    species: 'inkling', hair: 2, skin: 3, outfit: 8, eyes: 1, hat: 3, brows: 1,
  });
  assert.equal(i, points.length);
});

test('existing relay admission keeps canonical octoling in JSON profiles and lobby snapshots', () => {
  const style = resolveStyle({ species: 'octoling', hair: 2 });
  const weapons = { shooter: {} };
  const player = { id: 'a', name: 'Case', team: 0, weapon: 'shooter', style };
  assert.ok(validNetworkAppearance(style));
  assert.ok(validMeUpdate(JSON.parse(JSON.stringify({ style })), weapons));
  assert.ok(validLobbySnapshot({
    map: 'arena', time: 'day', duration: 180, bots: true, difficulty: 'normal', players: [player],
  }, [{ id: 'arena' }], weapons, 1));
  const carried = withCharacterSpecies(JSON.parse(JSON.stringify(player)).style);
  assert.equal(carried.species, 'octoling');
  assert.equal(carried.hair, 2);
});
