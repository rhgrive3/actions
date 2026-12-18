import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const readPublic = (rel) =>
  fs.readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8');

function extractBraceBlock(source, startIndex) {
  const openIdx = source.indexOf('{', startIndex);
  assert.notEqual(openIdx, -1, `Expected opening brace after index ${startIndex}`);
  let depth = 0;
  for (let i = openIdx; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(openIdx, i + 1);
    }
  }
  throw new Error(`Unclosed brace block starting at index ${openIdx}`);
}

function findAllPowCalls(source) {
  const calls = [];
  const re = /\bpow\s*\(/g;
  let match;
  while ((match = re.exec(source)) !== null) {
    // Skip JS Math.pow
    const prefix = source.slice(Math.max(0, match.index - 6), match.index);
    if (prefix.endsWith('Math.')) continue;
    let depth = 0;
    let end = match.index + match[0].length - 1;
    for (let i = end; i < source.length; i++) {
      if (source[i] === '(') depth++;
      else if (source[i] === ')') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    calls.push({
      index: match.index,
      text: source.slice(match.index, end + 1),
    });
  }
  return calls;
}

test('B3-P0-1 & B3-P0-2: composed character-mats.js has zero negative-base pow(..., 2.0) in face mask SDF, hairline, and character shaders', () => {
  const rel = 'src/game/character-mats.js';
  const raw = readPublic(rel);
  const composed = adaptBuildSource(rel, raw);

  // 1. Face mask SDF cap must use explicit squaring, not pow(el - ..., 2.0)
  assert.doesNotMatch(
    composed,
    /\bpow\s*\(\s*el\s*-/,
    'Face mask SDF cap must not call pow(el - ..., 2.0)'
  );
  assert.match(
    composed,
    /float capEl\s*=\s*el\s*-[^;]+;\s*float cap\s*=[^;]*\(capEl\s*\*\s*capEl\)/,
    'Face mask SDF cap should square capEl explicitly'
  );

  // 2. Hairline shader az expressions must use explicit squaring, not pow(az..., 2.0)
  assert.doesNotMatch(
    composed,
    /\bpow\s*\(\s*\(?\s*az\b/,
    'Hairline shader must not call pow() on signed az expressions'
  );
  assert.match(
    composed,
    /float iwAz0\s*=\s*az\s*\/\s*0\.50,\s*iwAz1\s*=\s*\(az\s*-\s*0\.48\)\s*\/\s*0\.70,\s*iwAz2\s*=\s*\(az\s*\+\s*0\.70\)\s*\/\s*0\.22;/,
    'Hairline shader should precompute iwAz0/iwAz1/iwAz2 for explicit squaring'
  );
  assert.match(
    composed,
    /exp\(-\(iwAz0\s*\*\s*iwAz0\)\)/,
    'Hairline shader should square iwAz0 explicitly'
  );
  assert.match(
    composed,
    /exp\(-\(iwAz1\s*\*\s*iwAz1\)\)/,
    'Hairline shader should square iwAz1 explicitly'
  );
  assert.match(
    composed,
    /exp\(-\(iwAz2\s*\*\s*iwAz2\)\)/,
    'Hairline shader should square iwAz2 explicitly'
  );

  // 3. Audit EVERY remaining GLSL pow(..., 2.0) call in composed character-mats.js
  const powCalls = findAllPowCalls(composed);
  const pow2Calls = powCalls.filter((c) => /,\s*2(?:\.0*)?\s*\)$/.test(c.text));
  for (const call of pow2Calls) {
    // Only allow provably non-negative bases (clamp(..., 0.0, ...), max(0.0, ...), abs(...))
    const safeNonNegative = /^pow\s*\(\s*(?:clamp\s*\(|max\s*\(\s*0\.0\b|abs\s*\()/.test(call.text);
    assert.ok(
      safeNonNegative,
      `Found potentially negative-base pow(..., 2.0) in composed character-mats.js: ${call.text}`
    );
  }
});

test('B3-P1-6: screenfx.js (raw and composed) has zero dFdx/dFdy/fwidth inside per-pixel branches', () => {
  const rel = 'src/fx/screenfx.js';
  const raw = readPublic(rel);
  const composed = adaptBuildSource(rel, raw);

  for (const [label, source] of [
    ['raw', raw],
    ['composed', composed],
  ]) {
    // Check every `if (m > 0.0)` block (uEdgeInk and uFlood)
    const mMatches = [...source.matchAll(/if\s*\(\s*m\s*>\s*0\.0\s*\)/g)];
    assert.equal(mMatches.length, 2, `${label} screenfx.js should have 2 if (m > 0.0) blocks`);
    for (const m of mMatches) {
      const block = extractBraceBlock(source, m.index);
      assert.doesNotMatch(
        block,
        /\b(?:dFdx|dFdy|fwidth)\s*\(/,
        `${label} screenfx.js must not call dFdx/dFdy/fwidth inside if (m > 0.0): ${block}`
      );
    }

    // Check `if (fs > 0.03)` block
    const fsMatch = source.match(/if\s*\(\s*fs\s*>\s*0\.03\s*\)/);
    assert.ok(fsMatch, `${label} screenfx.js should have if (fs > 0.03) block`);
    const fsBlock = extractBraceBlock(source, fsMatch.index);
    assert.doesNotMatch(
      fsBlock,
      /\b(?:dFdx|dFdy|fwidth)\s*\(/,
      `${label} screenfx.js must not call dFdx/dFdy/fwidth inside if (fs > 0.03)`
    );

    // Check `if (fw > 0.03)` block
    const fwMatch = source.match(/if\s*\(\s*fw\s*>\s*0\.03\s*\)/);
    assert.ok(fwMatch, `${label} screenfx.js should have if (fw > 0.03) block`);
    const fwBlock = extractBraceBlock(source, fwMatch.index);
    assert.doesNotMatch(
      fwBlock,
      /\b(?:dFdx|dFdy|fwidth)\s*\(/,
      `${label} screenfx.js must not call dFdx/dFdy/fwidth inside if (fw > 0.03)`
    );

    // Confirm hoisted derivatives exist outside the per-pixel branches
    assert.match(source, /vec2 hgtGrad = vec2\(dFdx\(hgt\), dFdy\(hgt\)\);/);
    assert.match(source, /float fsFw = fwidth\(Lc\.r \+ Lc\.g\);/);
    assert.match(source, /float fwFw = fwidth\(Lc\.b\);/);
  }
});
