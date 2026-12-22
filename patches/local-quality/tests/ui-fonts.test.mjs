import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { frontUiFonts, UI_FONT_RANGE } from '../ui-fonts-adapter.mjs';

const root = new URL('../../../', import.meta.url);
const read = rel => fs.readFileSync(new URL(rel, root), 'utf8');
const inRange = ch => UI_FONT_RANGE.split(',').some(part => {
  const [a, b = a] = part.trim().slice(2).split('-').map(h => parseInt(h, 16));
  return ch.codePointAt(0) >= a && ch.codePointAt(0) <= b;
});

test('every CSS font stack starts with a ZEVANT UI font', () => {
  for (const rel of ['styles/ui.css', 'styles/hud.css', 'styles/mobile.css', 'patches/splatoon3/ui.css']) {
    const css = adaptBuildSource(rel, read(rel.startsWith('patches/') ? rel : 'inkwave-public/' + rel));
    for (const [at] of css.matchAll(/.{0,24}['"]?(?:Titan One|Rubik)['"]?\s*,/g)) {
      assert.match(at, /'ZV (?:Display|Text)', '(?:Titan One|Rubik)',$/, `${rel}: ${at}`);
    }
  }
});

test('the faces are declared once and the earlier families keep their own files', () => {
  const css = adaptBuildSource('styles/ui.css', read('inkwave-public/styles/ui.css'));
  for (const [family, file] of [['ZV Display', 'zv-display'], ['ZV Text', 'zv-text']]) {
    assert.equal(css.split(`@font-face { font-family: '${family}'; src: url('../patches/local-quality/fonts/${file}.woff2')`).length, 2);
    assert.equal(fs.readFileSync(new URL(`patches/local-quality/fonts/${file}.woff2`, root)).subarray(0, 4).toString('latin1'), 'wOF2');
  }
  assert.ok(css.includes("@font-face { font-family: 'Titan One'; src: url('../assets/fonts/TitanOne-latin.woff2')"));
  assert.ok(css.includes("@font-face { font-family: 'Rubik'; src: url('../assets/fonts/Rubik-latin.woff2')"));
  assert.equal(frontUiFonts("@font-face { font-family: 'Rubik'; }"), "@font-face { font-family: 'Rubik'; }");
  assert.match(read('patches/local-quality/fonts/OFL-RocknRollOne.txt'), /SIL OPEN FONT LICENSE Version 1\.1/i);
});

test('the subset covers kana, figures and every stage name', () => {
  const dir = new URL('patches/native-stages/definitions/', root);
  const names = fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')).name).filter(Boolean);
  assert.ok(names.length);
  const missing = [...new Set('あアンー・！0123456789AZaz%:' + names.join(''))].filter(ch => !inRange(ch));
  assert.deepEqual(missing, [], 'rebuild with scripts/build-inkwave-ui-fonts.py');
  assert.equal(inRange('\u9f98'), false);   // the range is exact, not a blanket block
});
