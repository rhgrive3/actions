import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {adaptLockerGearCatalog} from '../locker-gear-catalog-adapter.mjs';
import {BUILD_ONLY_PATCH_MODULES} from '../../../scripts/lib/inkwave-build-only-modules.mjs';
import {qualityIdentity} from '../adapter.mjs';

const root = new URL('../../../', import.meta.url);
const read = file => readFileSync(new URL(file, root),'utf8');

test('character-only locker retains the real gear catalogue and never overwrites a choice on shuffle or preset', () => {
  const rel='src/ui/menus.js', original=read('inkwave-public/'+rel), code=adaptBuildSource(rel,original);
  const start=code.indexOf('  _scr_locker() {'), end=code.indexOf('  // ================================================================ SCREEN: loadout',start);
  const locker=code.slice(start,end);
  assert.match(locker,/LOCKER_TABS\.filter\(t => t.id !== 'hat' && t.id !== 'outfit'\)/);
  assert.match(locker,/const presetStyle = .*hat: style.hat, outfit: style.outfit/);
  assert.match(locker,/const roll = .*hat: style.hat, outfit: style.outfit/);
  assert.match(locker,/sc\.showLocker\(style/);
  assert.match(code,/hat: \{ key: 'hat'.*names: L.HAT_NAMES/);
  assert.match(code,/outfit: \{ key: 'outfit'.*names: L.OUTFIT_NAMES/);
  assert.doesNotMatch(locker,/iw-lgear|gearCandidate/);
});

test('gear is built into the weapon board and only explicit confirmation saves cosmetic state', () => {
  const board=read('patches/local-quality/weapon-board.mjs');
  assert.match(board,/p\.piece === 1 \? 'hat' : 'outfit'/);
  assert.match(board,/iw-wgrid s3-wgrid iw-cosmetic-grid/);
  assert.match(board,/accept: \(\) => previewGear\(i\)/);
  assert.match(board,/id: 'cosmetic-equip'[\s\S]*?menus\._saveStyle\(\{ \.\.\.style, \[key\]: selected \}\)/);
  assert.equal((board.match(/menus\._saveStyle\(/g)||[]).length,1);
  assert.match(board,/id: 'cosmetic-abilities'/);
  assert.match(board,/originalHidden/);
  const css=adaptBuildSource('styles/ui.css',read('inkwave-public/styles/ui.css'));
  assert.match(css,/Loadout cosmetic catalogue/);
  assert.match(css,/\.is-gear-board \.iw-loadout__hero \{ display: none/);
  assert.equal(adaptLockerGearCatalog('src/game/showcase.js','untouched'),'untouched');
  const identity=qualityIdentity();
  for(const basename of ['locker-gear-catalog-adapter.mjs','locker-gear-catalog-style.mjs']){
    assert(BUILD_ONLY_PATCH_MODULES.has('patches/local-quality/'+basename));
    assert.match(identity[basename],/^[a-f0-9]{64}$/);
  }
});
