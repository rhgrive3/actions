// Per-record ancillary templates must preserve non-drip, non-pruned-spatter
// pieces identically, while wall drips (type === 3) and sub-cell spatter dots
// are skipped on CPU. cellIsSolidlyVisible uses fast 1-point center sampling
// with clamped dot radius and must stay safe on nonfinite/degenerate inputs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../runtime/paint-ownership.mjs', import.meta.url), 'utf8');
const load = code => import('data:text/javascript;base64,' + Buffer.from(code.replace(/from '(\.\/[^']+)'/g, (_, rel) => 'from ' + JSON.stringify(new URL('../runtime/' + rel, import.meta.url).href)) + '\nexport {prepareAncillary,cellIsSolidlyVisible};\n').toString('base64'));
const current = await load(source);
const baseline = await import('data:text/javascript;base64,' + Buffer.from(fs.readFileSync(new URL('./fixtures/paint-piece-ownership-baseline.mjs', import.meta.url), 'utf8') + '\nexport {prepareAncillary};\n').toString('base64'));

function expectedNonDripPieces(mask, face, rayCount) {
  if (!mask) return [];
  const pixel = 1 / Math.max(face.atlas?.ppm || 1, 1);
  const cu = face.cu || 0, cv = face.cv || 0;
  const spatterCutoff = Math.max(pixel * 1.5, Math.min(cu, cv) * 0.35);
  const out = [];
  for (let i = 0; i < mask.pieces.length; i++) {
    const p = mask.pieces[i];
    if (p.type === 3) continue;
    // Spatter dots are type === 1 pieces emitted after rays (indices >= rayCount * 2).
    if (p.type === 1 && i >= rayCount * 2 && p.radius <= spatterCutoff) continue;
    out.push(p);
  }
  return out;
}

const sameFields = (actual, expected) => actual.map((p, i) =>
  Object.fromEntries(Object.keys(expected[i]).map(k => [k, p[k]]))
);

test('1-point cellIsSolidlyVisible safely handles nonfinite, degenerate, and drip inputs', () => {
  for (const type of [0, 1, 2, 3]) for (const key of ['x', 'y', 'cu', 'cv', 'pieceX', 'pieceY'])
    for (const value of [NaN, Infinity, -Infinity, 0, -0.1]) {
      const face = { cu: 0.1, cv: 0.1 }, mask = { sa: 0, sdu: 0.6, sdv: 0.8, margin: 0.01, seed: 0.53, dT: 1 };
      const piece = { type, ax: -0.05, ay: 0, bx: 0.05, by: 0, ra: 0.05, rb: 0.02, x: 0, y: 0, radius: 0.1, ux: 1, uy: 0, el: 1, minX: -0.2, maxX: 0.2, minY: -0.2, maxY: 0.2 };
      let x = 100, y = 100;
      if (key === 'x') x = value;
      else if (key === 'y') y = value;
      else if (key === 'pieceX') piece.x = value;
      else if (key === 'pieceY') piece.y = value;
      else face[key] = value;
      const result = current.cellIsSolidlyVisible(mask, face, x, y, piece);
      assert.equal(typeof result, 'boolean');
      if (type === 3) assert.equal(result, false, 'wall drips are never claimed on CPU');
      if (x === 100 && y === 100) assert.equal(result, false, 'distant cell stays dry');
    }
});

test('one growth record reuses its template without changing any retained piece', () => {
  const full = Array.from({ length: 8 }, () => [4, 3, 3, 3]);
  const drips = full.map(s => [0, 0, 0, s[3]]);
  let word = 0x51f15e, calls = 0;
  const random = () => { word = (Math.imul(word, 1664525) + 1013904223) >>> 0; return word / 4294967296; };
  for (const seed of [0, 0.37, 0.99999]) {
    const g = { R: 2.7, kind: 3, seed, dripDur: 3 };
    for (let i = 0; i < 400; i++) {
      const wall = random() < 0.5, sa = [0, 0, 0.4, 1.7, NaN][Math.floor(random() * 5)];
      const sdu = [0.6, 0.6, -0.8, NaN][Math.floor(random() * 4)], sdv = 0.8;
      const dn = random() * 2.8, tn = random() * 3, dT = Math.min(1, tn / 3);
      const contract = { shapes: random() < 0.3 ? drips : full };
      const face = { wall, cu: 0.25, cv: 0.25, atlas: { ppm: [16, 32][Math.floor(random() * 2)] } };
      const baseMask = baseline.prepareAncillary({ ...g }, face, 10, 12, dn, sdu, sdv, sa, tn, dT, contract);
      const actualMask = current.prepareAncillary(g, face, 10, 12, dn, sdu, sdv, sa, tn, dT, contract);
      const expectedPieces = expectedNonDripPieces(baseMask, face, contract.shapes[g.kind][0]);
      const actualPieces = actualMask ? actualMask.pieces : [];
      assert.equal(actualPieces.length, expectedPieces.length, JSON.stringify({ seed, i, wall, sa, sdu, dn, tn }));
      assert.deepEqual(sameFields(actualPieces, expectedPieces), expectedPieces, JSON.stringify({ seed, i, wall, sa, sdu, dn, tn }));
      calls++;
    }
    g.seed = seed + 0.125;
    const face = { wall: true, cu: 0.25, cv: 0.25, atlas: { ppm: 32 } };
    const baseMask = baseline.prepareAncillary({ ...g }, face, 0, 0, 0.3, 0, 0, 0, 1, 0.5, { shapes: full });
    const actualMask = current.prepareAncillary(g, face, 0, 0, 0.3, 0, 0, 0, 1, 0.5, { shapes: full });
    const expectedPieces = expectedNonDripPieces(baseMask, face, full[g.kind][0]);
    assert.deepEqual(sameFields(actualMask.pieces, expectedPieces), expectedPieces);
  }
  assert.equal(calls, 1200);
});

test('1-point center test matches clamped dot core with cell-half padding for unstretched and stretched dots', () => {
  for (const type of [1, 2]) for (const sa of [0, 0.6]) {
    const face = { cu: 0.25, cv: 0.25 };
    const mask = { sa, sdu: 0.6, sdv: 0.8, margin: 0.05, seed: 0.4, dT: 1 };
    const piece = { type, x: 0.5, y: 0.5, radius: 0.2, ux: 0.6, uy: -0.8, el: 1.5, minX: 0, maxX: 1, minY: 0, maxY: 1 };
    const along = piece.x * mask.sdu + piece.y * mask.sdv;
    const scale = sa > 0 ? (along > 0 ? 1 + sa : 1 + 0.25 * sa) : 1;
    const cx = piece.x + mask.sdu * along * (scale - 1);
    const cy = piece.y + mask.sdv * along * (scale - 1);
    assert.equal(current.cellIsSolidlyVisible(mask, face, cx, cy, piece), true, `center hit type=${type} sa=${sa}`);
    assert.equal(current.cellIsSolidlyVisible(mask, face, cx + 5, cy + 5, piece), false, `distant miss type=${type} sa=${sa}`);
  }
});

test('rays (type 0) are claimed near their center and rejected outside margin', () => {
  const face = { cu: 0.25, cv: 0.25 };
  const mask = { sa: 0, sdu: 1, sdv: 0, margin: 0.02, seed: 0.2, dT: 1 };
  const ray = { type: 0, ax: 0, ay: 0, bx: 1, by: 0, ra: 0.2, rb: 0.1, minX: -0.2, maxX: 1.2, minY: -0.2, maxY: 0.2 };
  assert.equal(current.cellIsSolidlyVisible(mask, face, 0.5, 0, ray), true, 'midpoint of ray is visible');
  assert.equal(current.cellIsSolidlyVisible(mask, face, 0.5, 0.5, ray), false, 'cell outside ray stays dry');
});

test('drip hashes are deferred until a network wall needs them', () => {
  const g = { R: 2, kind: 0, seed: .375, dripDur: 3 };
  const face = { wall: true, cu: .25, cv: .25, atlas: { ppm: 32 } };
  const prepare = () => current.prepareAncillary(g, face, 0, 0, 0, 0, 0, 0, 1, .5, { shapes: [[0, 0, 0, 3]] });
  prepare();
  const template = g._s3AncillaryTemplate;
  assert.equal(template.drips, null);
  g.netOrderId = 1;
  const first = prepare();
  assert.ok(first.pieces.some(p => p.type === 3));
  const hashes = template.drips;
  assert.equal(hashes.length, 18);
  prepare();
  assert.equal(g._s3AncillaryTemplate.drips, hashes);
});
