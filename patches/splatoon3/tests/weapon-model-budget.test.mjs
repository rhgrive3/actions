import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';

let promise;
const runtime = () => promise ??= fixture({ fullRuntime: true, includeCharacter: true, productionComposition: true,
  extraExports: `export {getWeaponDef, trimWeaponDefs} from './inkwave-public/src/game/character-weapons.js';
export {farGeometry} from './inkwave-public/src/game/character-lod.js';` });
const ids = f => Object.keys(f.WEAPONS).filter(id => id.startsWith('s3-')).slice(0, 24);
const none = function* () {};

test('weapon models nobody carries are dropped beyond the sixteen most recent', async () => {
  const f = await runtime(), list = ids(f);
  assert.equal(list.length, 24);
  const defs = list.map(id => f.getWeaponDef(id));
  assert.equal(new Set(defs).size, 24, 'every id owns a model');
  const gone = new Set(), far = f.farGeometry(defs[1].body, 700);
  let farGone = false;
  far.addEventListener('dispose', () => { farGone = true; });
  defs.forEach((d, i) => d.body.addEventListener('dispose', () => gone.add(i)));
  assert.equal(f.getWeaponDef(list[2]), defs[2], 'a hit keeps identity');
  f.trimWeaponDefs(function* () { yield { def: defs[0], left: { def: defs[4], left: null } }; });
  // Held 0 and 4 and the just-used 2 stay; of the rest, the oldest go.
  assert.deepEqual([...gone].sort((a, b) => a - b), [1, 3, 5, 6, 7, 8]);
  assert.equal(farGone, far !== defs[1].body, 'the far version goes with its source');
  for (const i of [0, 2, 4, 9, 23]) assert.equal(f.getWeaponDef(list[i]), defs[i], list[i] + ' kept');
  const again = f.getWeaponDef(list[1]);
  assert.notEqual(again, defs[1]);
  for (const key of ['position', 'normal', 'color', 'aMat'])
    assert.deepEqual(again.body.attributes[key].array, defs[1].body.attributes[key].array, key + ' rebuilt the same');
  assert.deepEqual(again.muzzle.toArray(), defs[1].muzzle.toArray());
  f.trimWeaponDefs(none);
});

test('a separate left model is as recent as its right one', async () => {
  const f = await runtime(), list = ids(f).filter(id => id !== 's3-maneuver-dual');
  for (const id of list.slice(0, 16)) f.getWeaponDef(id);
  const right = f.getWeaponDef('s3-maneuver-dual'), left = f.getWeaponDef('s3-maneuver-dual', true);
  assert.notEqual(right, left);
  f.trimWeaponDefs(none);
  assert.equal(f.getWeaponDef('s3-maneuver-dual', true), left);
  assert.equal(f.getWeaponDef('s3-maneuver-dual'), right);
});

test('a character carries at most three weapon models and the models they use survive', async () => {
  const f = await runtime(), list = ids(f);
  const character = new f.Character({ color: new f.THREE.Color(1, .4, .1), seed: 4 });
  try {
    for (const id of list) {
      character.setWeapon(id);
      assert.equal(character.weapon.def, f.getWeaponDef(id), id);
      assert.ok(Object.values(character.weapons).includes(character.weapon), id + ' in hand');
      assert.ok(Object.keys(character.weapons).length <= 3);
    }
    // Back to the oldest one held, then to a new one: still three.
    character.setWeapon(Object.keys(character.weapons)[0]);
    character.setWeapon(list[0]);
    assert.equal(Object.keys(character.weapons).length, 3);
    let disposed = false;
    character.weapon.def.body.addEventListener('dispose', () => { disposed = true; });
    for (const id of list.slice(0, 20)) f.getWeaponDef(id);
    character._getWeapon(character.weaponAppearanceModel);
    const other = new f.Character({ color: new f.THREE.Color(.1, .4, 1), seed: 5 });
    other.setWeapon(list[21]); other.dispose();
    assert.equal(disposed, false, 'a carried model is never dropped');
  } finally { character.dispose(); }
});
