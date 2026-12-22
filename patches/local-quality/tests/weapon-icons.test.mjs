import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { WEAPON_CLASS_ICONS, adaptWeaponIcons } from '../weapon-icons-adapter.mjs';

const classes = ['shooter', 'roller', 'charger', 'blaster', 'dualies', 'slosher', 'splatling', 'brush', 'brella', 'stringer', 'splatana'];
const raw = readFileSync(new URL('../../../inkwave-public/src/ui/ui-icons.js', import.meta.url), 'utf8');

test('every weapon class has its own picture that takes the team ink', () => {
  assert.deepEqual(Object.keys(WEAPON_CLASS_ICONS).sort(), [...classes].sort());
  assert.equal(new Set(Object.values(WEAPON_CLASS_ICONS)).size, classes.length);
  for (const [id, svg] of Object.entries(WEAPON_CLASS_ICONS)) {
    assert.match(svg, /^<svg class="iw-ico iw-wico" viewBox="0 0 64 64" aria-hidden="true">/, id);
    assert.match(svg, /currentColor/, id + ' follows the team');
    assert.match(svg, /stroke="#fff"/, id + ' has its light cut line');
    assert.doesNotMatch(svg, /undefined|NaN|\bid=|href=/, id);
    assert.equal(svg.match(/<g/g).length, svg.match(/<\/g>/g).length, id);
  }
});

test('the composed icon module uses them and keeps the class lookup', () => {
  const code = adaptBuildSource('src/ui/ui-icons.js', raw);
  assert.equal(code.split('Object.assign(WEAPON_ICONS, ').length, 2);
  assert.ok(code.indexOf('Object.assign(WEAPON_ICONS, ') > code.indexOf('WEAPON_ICONS.brella = '), 'after the older list icons');
  assert.ok(code.indexOf('Object.assign(WEAPON_ICONS, ') < code.indexOf('export const weaponIcon = '));
  assert.equal(adaptWeaponIcons('src/ui/menus.js', 'x'), 'x');
  assert.throws(() => adaptWeaponIcons('src/ui/ui-icons.js', 'x'), /anchor changed/);
});
