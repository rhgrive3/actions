// A scored cell must show ink. Only the outer splashes (rays, beads, satellites)
// are exercised; the shapes are measured here independently of the runtime test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const file = process.env.INKWAVE_PAINT_OWNERSHIP || new URL('../runtime/paint-ownership.mjs', import.meta.url);
const source = fs.readFileSync(file, 'utf8');
const runtime = await import('data:text/javascript;base64,' + Buffer.from(
  source.replace(/from '(\.\/[^']+)'/g, (_, rel) => 'from ' + JSON.stringify(new URL('../runtime/' + rel, import.meta.url).href)) +
  '\nexport { claimAncillaryCells, ensureOwnershipState };\n').toString('base64'));

const contract = {
  kind: { speck: 7 },
  shapes: [[5, 0, 0, 3], [3, 0, 0, 2], [7, 0, 0, 4], [10, 0, 0, 5], [3, 0, 0, 2], [2, 0, 0, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
  reach: [2.8, 3, 2.8, 2.8, 3, 2.8, 1, 1], dripReach: 4,
};
const N = 128, CELL = 0.25, AT_U = 16, AT_V = 20;

function signedDistance(piece, x, y) {
  if (piece.type === 0) {
    const bx = piece.bx - piece.ax, by = piece.by - piece.ay, l2 = Math.max(bx * bx + by * by, 1e-8);
    const h = Math.min(1, Math.max(0, ((x - piece.ax) * bx + (y - piece.ay) * by) / l2));
    return Math.hypot(x - piece.ax - bx * h, y - piece.ay - by * h) - (piece.ra * (1 - h) + piece.rb * h);
  }
  let qx = x - piece.x, qy = y - piece.y;
  if (piece.type === 2) {
    const shrink = (qx * piece.ux + qy * piece.uy) * (1 - 1 / piece.el);
    qx -= piece.ux * shrink; qy -= piece.uy * shrink;
  }
  return Math.hypot(qx, qy) - piece.radius;
}
function inked(mask, face, x, y) {
  const at = (px, py, piece) => {
    const along = px * mask.sdu + py * mask.sdv;
    const pull = mask.sa > 0 ? along / (along > 0 ? 1 + mask.sa : 1 + 0.25 * mask.sa) - along : 0;
    return signedDistance(piece, px + mask.sdu * pull, py + mask.sdv * pull) < -mask.margin;
  };
  const d = CELL * 0.32, samples = [[0, 0], [-d, -d], [d, -d], [-d, d], [d, d]];
  return mask.pieces.some(piece => samples.some(([sx, sy]) => at(x + sx, y + sy, piece)) || !!runtime.paintDotCellWitness(mask, face, x, y, piece));
}

test('ancillary paint only owns cells whose own ink is visible', () => {
  let owned = 0;
  const blank = [];
  for (const wall of [false, true]) for (const kind of [0, 1, 2, 3, 4, 5]) for (const seed of [0.11, 0.37, 0.72, 0.99999])
    for (const sa of [0, 0.35, 1.2]) for (const tn of [0.6, 1.1, 3]) {
      const paint = { level: { native: false }, grid: new Uint8Array(N * N), dead: new Uint8Array(N * N), counts: [0, 0], version: 0 };
      runtime.ensureOwnershipState(paint);
      paint._paintOrderRecords = [null, { clock: 1, peer: 'a', seq: 1 }];
      const face = { atlas: { ppm: 64 }, su: 32, sv: 32, nu: N, nv: N, cu: CELL, cv: CELL, grid: 0, wall, turf: !wall };
      const g = { R: 2.7, seed, kind, team: 0, paintOrder: 1, entries: [face, AT_U, AT_V, 0, 0.6, 0.8, sa], dripDur: 0 };
      runtime.claimAncillaryCells(paint, g, tn, 1, contract);
      const mask = runtime.preparePaintAncillary(g, face, AT_U, AT_V, 0, 0.6, 0.8, sa, tn, 1, contract);
      for (let i = 0; i < paint.grid.length; i++) if (paint.grid[i]) {
        owned++;
        const x = (i % N + 0.5) * CELL - AT_U, y = (Math.floor(i / N) + 0.5) * CELL - AT_V;
        if (!inked(mask, face, x, y)) blank.push({ wall, kind, seed, sa, tn, x, y });
      }
    }
  assert(owned > 1000, 'the probe must claim real splash cells: ' + owned);
  assert.equal(blank.length, 0, `${blank.length}/${owned} owned cells show no ink, first ${JSON.stringify(blank[0])}`);
});

test('overlapping local coordinates in separate faces stay independent at visit serial wrap', () => {
  const n = N * N;
  const paint = { level: {}, grid: new Uint8Array(100 * n), dead: new Uint8Array(100 * n), counts: [0, 0], version: 0 };
  runtime.ensureOwnershipState(paint);
  paint._paintOrderRecords.push(1);
  const entries = [2, 98].flatMap(k => [
    { atlas: { ppm: 64 }, su: 32, sv: 32, nu: N, nv: N, cu: CELL, cv: CELL, grid: k * n, wall: false, turf: true },
    AT_U, AT_V, 0, 0.6, 0.8, 0
  ]);
  const stamp = () => runtime.claimAncillaryCells(paint,
    { R: 2.7, seed: .37, kind: 0, team: 0, paintOrder: 1, entries, dripDur: 0 }, 1, 1, contract);
  stamp();
  const expected = paint.grid.slice(2 * n, 3 * n);
  assert.ok(expected.some(Boolean));
  assert.ok(paint._paintVisitStamp.byteLength <= n * 2);
  paint.grid.fill(0);
  paint._paintOwnershipOrder.fill(0);
  paint._paintVisitStamp.fill(1);
  paint._paintVisitSerial = 65534;
  stamp();
  assert.equal(paint._paintVisitSerial, 1);
  for (const k of [2, 98]) assert.deepEqual(paint.grid.subarray(k * n, (k + 1) * n), expected);
});
