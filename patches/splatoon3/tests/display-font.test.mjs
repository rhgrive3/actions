// Japanese display font (Dela Gothic One subset) added by the UI review of 2026-12-17
// (reports/inkwave-frontend-review-2026-12-17.md). Two defects were seen in the browser while adding it:
//  1. With 'font-weight: 400 900' the patch face never loaded: Chrome only merges same-family faces whose
//     descriptors equal the upstream 'IW JP Display' face (weight 400, normal style), so every heading kept
//     the system fallback and document.fonts reported the face as "unloaded".
//  2. A subset built only from .js/.mjs sources missed the kanji of stage names stored in JSON
//     (patches/native-stages/definitions/urchin.json "デカライン高架下": 架 fell back to a thin system glyph).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../../../', import.meta.url);
const read = rel => fs.readFileSync(new URL(rel, root), 'utf8');
const faces = (css, family) => [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(m => m[1])
  .filter(body => new RegExp(`font-family:\\s*'${family}'`).test(body));
const descriptor = (body, name) => body.match(new RegExp(`(?:^|[;{\\s])${name}:\\s*([^;]+);`))?.[1].trim() ?? null;

function inRange(range, cp) {
  return range.split(',').some(part => {
    const [a, b = a] = part.trim().replace(/^U\+/i, '').split('-').map(h => parseInt(h, 16));
    return cp >= a && cp <= b;
  });
}

const patchCss = read('patches/splatoon3/ui.css');
const [display] = faces(patchCss, 'IW JP Display');

test('patch display face ships the subset font with the upstream face descriptors', () => {
  assert.ok(display, "patches/splatoon3/ui.css declares an 'IW JP Display' @font-face");
  const [upstream] = faces(read('inkwave-public/styles/ui.css'), 'IW JP Display');
  assert.ok(upstream, 'upstream ui.css still declares the system-font face this one joins');
  for (const name of ['font-weight', 'font-style', 'font-stretch']) {   // all three default to 'normal'
    assert.equal(descriptor(display, name) ?? 'normal', descriptor(upstream, name) ?? 'normal',
      `${name} must equal the upstream face, otherwise Chrome never requests this face`);
  }
  const url = display.match(/url\('([^']+)'\)/)?.[1];
  assert.equal(url, '../local-quality/fonts/iw-jp-display.woff2');
  const bytes = fs.readFileSync(new URL('patches/local-quality/fonts/iw-jp-display.woff2', root));
  assert.equal(bytes.subarray(0, 4).toString('latin1'), 'wOF2');
  assert.match(read('patches/local-quality/fonts/OFL-DelaGothicOne.txt'), /SIL OPEN FONT LICENSE Version 1\.1/);
});

test('display subset range covers kana and every stage-name kanji, including names stored in JSON', () => {
  const range = descriptor(display, 'unicode-range');
  assert.ok(range, 'the subset face has an exact unicode-range');
  for (const ch of 'あアンー・！') assert.ok(inRange(range, ch.codePointAt(0)), `range covers ${ch}`);
  const dir = new URL('patches/native-stages/definitions/', root);
  const names = fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')).name).filter(Boolean);
  assert.ok(names.includes('デカライン高架下'), 'fixture: the stage that exposed the JSON gap is still defined');
  const missing = [...new Set(names.join(''))].filter(ch => /[\u4e00-\u9fff]/.test(ch) && !inRange(range, ch.codePointAt(0)));
  assert.deepEqual(missing, [], 'rebuild with scripts/build-inkwave-display-font.py (see its usage) when stage names add kanji');
  // negative control: the range is exact, not a blanket CJK block that would hide missing glyphs
  assert.equal(inRange(range, 0x9F98), false);
});
