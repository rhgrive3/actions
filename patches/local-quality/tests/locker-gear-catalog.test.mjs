import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {adaptLockerGearCatalog} from '../locker-gear-catalog-adapter.mjs';
import {BUILD_ONLY_PATCH_MODULES} from '../../../scripts/lib/inkwave-build-only-modules.mjs';
import {qualityIdentity} from '../adapter.mjs';

const root = new URL('../../../', import.meta.url);
const raw = file => readFileSync(new URL('inkwave-public/' + file, root),'utf8');

test('gear catalogue is reachable from the real composed locker, not the immutable upstream or ability editor', () => {
  const rel='src/ui/menus.js', original=raw(rel), code=adaptBuildSource(rel, original);
  assert.doesNotMatch(original,/iw-lgear-dock/);
  const start=code.indexOf('  _scr_locker() {'), end=code.indexOf('  // ================================================================ SCREEN: loadout',start);
  const locker=code.slice(start,end);
  assert.match(locker,/const gearPageSize = 12/);
  assert.match(locker,/gearSlot\(sec.key\) \? 4/);
  assert.match(locker,/const first = isGear \? gearPage \* gearPageSize : 0/);
  assert.match(locker,/const last = isGear \? Math.min\(sec.count, first \+ gearPageSize\) : sec.count/);
  assert.match(locker,/silhouettes\[LOOK.HATS\[i\]\]/);
  assert.match(locker,/class="iw-lgear-silhouette"/);
  assert.match(locker,/gearSlot = key => key === 'hat' \|\| key === 'outfit'/);
  assert.match(locker,/CLOTHES & SHOES \(SET\)/);
  assert.doesNotMatch(code.slice(end),/iw-lgear-dock/);
  // These are exact fail-closed replacements, not a second parallel menu.
  assert.equal((locker.match(/let gearPage =/g)||[]).length,1);
  assert.equal((locker.match(/this\._saveStyle\(style\)/g)||[]).length,1);
  assert.doesNotMatch(locker,/gearPreviewRequested|gearPreviewTimer|'gear-preview'/);
  assert.match(locker,/gearPreviewArt.innerHTML = fallbackArt\(t._sec, t._i\)/);
  assert.match(locker,/icon.innerHTML = fallbackArt\(sec, style\[key\] \| 0\)/);
  assert.match(locker,/if \(gearSlot\(tabs\[tabIdx\].id\)\) return;\n      const col = teamColor/);
  assert.match(locker,/if \(sc.mode != null && sc.hide\) safeCall\(\(\) => sc.hide\(\)\)/);
  assert.match(locker,/else if \(sc.mode !== 'locker' && sc.showLocker\)/);
  assert.match(locker,/spinHint.hidden = isGear/);
  assert.match(locker,/if \(!gearSlot\(tabs\[tabIdx\].id\) && sc && sc.setStyle\) safeCall\(\(\) => sc.setStyle\(style, cause\)\)/);
  assert.match(locker,/if \(!same\(next, style\)\) clearGearPreview\(\);/);
  assert.match(locker,/gearTouchArmed !== t && !isOn\(t\)/);
  assert.match(locker,/e.pointerType === 'touch' \|\| e.pointerType === 'pen'/);
  assert.match(locker,/pointercancel'.*gearTouchArmed = null/);
  assert.match(locker,/src === 'mouse' && t._gearCanceled/);
  assert.match(locker,/pointerenter', e => e.stopImmediatePropagation\(\), \{ capture: true \}/);
  assert.match(locker,/pointermove'.*[\s\S]*?e.pointerType === 'mouse' && this._scr\?\.el === el && this._focus !== t/);
  assert.match(locker,/clearGearPreview\(\);\n      gearPage = gearSlot/);
  assert.match(locker,/destroy: \(\) => \{\n        clearGearPreview\(\);/);
});

test('gear-only 2D view and packaged stylesheet preserve showcase code and source identity', () => {
  const code=adaptBuildSource('src/game/showcase.js',raw('src/game/showcase.js'));
  assert.doesNotMatch(code,/_iwLockerGearCategory/);
  assert.equal(adaptLockerGearCatalog('src/game/showcase.js',raw('src/game/showcase.js')),raw('src/game/showcase.js'));
  const css=adaptBuildSource('styles/ui.css',raw('styles/ui.css'));
  assert.match(css,/Locker gear catalogue: apparel-specific presentation/);
  assert.match(css,/\.iw-locker--gear-catalogue \.iw-lgrid/);
  assert.match(css,/\.iw-lgear-preview-art :is\(canvas,svg\)/);
  const identity=qualityIdentity();
  for(const basename of ['locker-gear-catalog-adapter.mjs','locker-gear-catalog-style.mjs']){
    assert(BUILD_ONLY_PATCH_MODULES.has('patches/local-quality/'+basename));
    assert.match(identity[basename],/^[a-f0-9]{64}$/);
  }
  assert.equal(adaptLockerGearCatalog('src/game/player.js','untouched'),'untouched');
});
