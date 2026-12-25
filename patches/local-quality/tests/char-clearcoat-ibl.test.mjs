import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

test('adaptCharClearcoatIbl guards clearcoat getIBLRadiance on character-mats.js and preserves default cache keys', () => {
  const raw = fs.readFileSync('inkwave-public/src/game/character-mats.js', 'utf8');
  const composed = adaptBuildSource('src/game/character-mats.js', raw);
  assert.match(composed, /function iwCharClearcoatIblDisabled\(\)/);
  assert.match(composed, /if \( material\.clearcoat > 0\.0 \) /);
  assert.match(composed, /iw-cloth4\|visual-stability1'\s*\+\s*\(iwCharClearcoatIblDisabled\(\)\s*\?\s*'-ccibl-off'\s*:\s*''\)/);
  assert.match(composed, /iw-hair4\|visual-stability1'\s*\+\s*\(iwCharClearcoatIblDisabled\(\)\s*\?\s*'-ccibl-off'\s*:\s*''\)/);
  assert.match(composed, /iw-plastic3\|visual-stability1'\s*\+\s*\(iwCharClearcoatIblDisabled\(\)\s*\?\s*'-ccibl-off'\s*:\s*''\)/);
});

test('adaptCharClearcoatIbl supports characterVisualStability: false builds', () => {
  const raw = fs.readFileSync('inkwave-public/src/game/character-mats.js', 'utf8');
  const composed = adaptBuildSource('src/game/character-mats.js', raw, { characterVisualStability: false });
  assert.match(composed, /iw-cloth4'\s*\+\s*\(iwCharClearcoatIblDisabled\(\)\s*\?\s*'-ccibl-off'\s*:\s*''\)/);
  assert.match(composed, /iw-hair4'\s*\+\s*\(iwCharClearcoatIblDisabled\(\)\s*\?\s*'-ccibl-off'\s*:\s*''\)/);
  assert.match(composed, /iw-plastic3'\s*\+\s*\(iwCharClearcoatIblDisabled\(\)\s*\?\s*'-ccibl-off'\s*:\s*''\)/);
});

test('iwCharClearcoatIblDisabled toggles only on ?iwGpuWasteDisable=charClearcoatIBL', () => {
  const raw = fs.readFileSync('inkwave-public/src/game/character-mats.js', 'utf8');
  const composed = adaptBuildSource('src/game/character-mats.js', raw);
  const match = composed.match(/function iwCharClearcoatIblDisabled\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(match, 'helper function must be emitted');
  const fn = new Function(`${match[0]}; return iwCharClearcoatIblDisabled();`);

  const prev = globalThis.location;
  try {
    globalThis.location = { search: '' };
    assert.equal(fn(), false);
    globalThis.location = { search: '?iwGpuWasteDisable=otherFlag' };
    assert.equal(fn(), false);
    globalThis.location = { search: '?iwGpuWasteDisable=charClearcoatIBL' };
    assert.equal(fn(), true);
    globalThis.location = { search: '?foo=1&iwGpuWasteDisable=seaFrag,charClearcoatIBL' };
    assert.equal(fn(), true);
  } finally {
    if (prev === undefined) delete globalThis.location;
    else globalThis.location = prev;
  }
});
