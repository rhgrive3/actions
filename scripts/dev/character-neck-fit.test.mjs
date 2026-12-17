import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCharacterNeckFit, makeCharacterNeckFlareFit, mapCharacterNeckBuffer } from './character-neck-fit.mjs';

function close(a, b, tol = 1e-10) {
  assert.ok(Math.abs(a - b) < tol, `${a} != ${b}`);
}
function point(fit, role, xyz, normal) {
  return mapCharacterNeckBuffer(fit, role, Float64Array.from(xyz),
    normal ? Float64Array.from(normal) : undefined);
}

test('collar lift keeps lower torso fixed and reproduces the trial top height', () => {
  const fit = makeCharacterNeckFit();
  const x = 0.081, z = 0.034;
  assert.deepEqual([...point(fit, 'collar', [x, 0.845, z]).positions], [x, 0.845, z]);
  close(point(fit, 'collar', [x, (0.855 + 1.026) / 2, z]).positions[1], (0.855 + 1.026) / 2 + 0.013);
  for (const y of [1.026, 1.036]) {
    const p = point(fit, 'collar', [x, y, z]).positions;
    close(p[1], y + 0.026);
    assert.equal(p[0], x);
    assert.equal(p[2], z);
  }
});

test('no twist or pinch reaches a fully seated upper seam', () => {
  const requestedOffset = [-0.003, 0.014, 0.006];
  const fit = makeCharacterNeckFit({ seamOffset: requestedOffset });
  requestedOffset[0] = 0.08; // Construction takes a value snapshot.
  const y = 1.075, z = 0.027, x = 0.038;
  const { positions, normals } = point(fit, 'neck', [x, y, z], [0.6, 0.8, 0]);
  close(positions[0], x - 0.003);
  close(positions[1], y + 0.014);
  close(positions[2], z + 0.006);
  assert.deepEqual([...normals], [0.6, 0.8, 0]);
  assert.equal(fit.sample('neck', y).dscale, 0);
  assert.equal(fit.sample('neck', y).ddy, 0);
});

test('ring stays mirror symmetric with fixed lower endpoint when seam x is zero', () => {
  const fit = makeCharacterNeckFit({ seamOffset: [0, 0.01, 0.007] });
  const lower = point(fit, 'neck', [0.051, 0.919, 0.02]).positions;
  assert.deepEqual([...lower], [0.051, 0.919, 0.02]);
  for (let i = 0; i < 500; i++) {
    const y = 0.92 + i * 0.00035;
    const p = point(fit, 'neck', [0.052, y, 0.034]).positions;
    const q = point(fit, 'neck', [-0.052, y, 0.034]).positions;
    assert.equal(p[0], -q[0]);
    assert.equal(p[1], q[1]);
    assert.equal(p[2], q[2]);
  }
  close(point(fit, 'neck', [0.05, 1.02, 0]).positions[0], 0.037);
});

test('inverse-transpose normals are unit and orthogonal to transformed tangents', () => {
  const fit = makeCharacterNeckFit({ seamOffset: [0.004, 0.014, 0.008] });
  const normal = [1, 2, -3];
  const dot = (u, v) => u.reduce((s, x, i) => s + x * v[i], 0);
  const normalize = n => n.map(x => x / Math.hypot(...n));
  const n = normalize(normal);
  const ax = [-2, 1, 0], bx = [3, 0, 1];
  const e = 1e-6;
  close(dot(ax, n), 0);
  close(dot(bx, n), 0);
  for (const role of ['collar', 'neck']) {
    for (const y of [0.9, 0.943, 0.967, 1.013, 1.037, 1.065, 1.08]) {
      const p = [0.043, y, 0.025];
      const fitted = point(fit, role, p, n).normals;
      close(Math.hypot(...fitted), 1);
      for (const t of [ax, bx]) {
        const p0 = point(fit, role, p.map((x, i) => x - t[i] * e)).positions;
        const p1 = point(fit, role, p.map((x, i) => x + t[i] * e)).positions;
        const tangent = p1.map((x, i) => (x - p0[i]) / (2 * e));
        close(dot(tangent, fitted), 0, 2e-5);
      }
    }
  }
});

test('accepted opposing offsets preserve a positive rest-space Jacobian', () => {
  const options = [
    {},
    { collarLift: -0.05, neckBaseLift: -0.012, seamOffset: [0.008, -0.02, -0.004] },
    { collarLift: 0.044, neckBaseLift: 0.032, neckPinch: 0.39, seamOffset: [-0.04, -0.01, 0.04] },
  ];
  for (const opts of options) {
    const fit = makeCharacterNeckFit(opts);
    for (const role of ['collar', 'neck']) {
      let previous = -Infinity;
      for (let i = 0; i < 4096; i++) {
        const y = 0.83 + i / 10000;
        const p = fit.sample(role, y);
        assert.ok(p.scale * (1 + p.ddy) > 0.1, `${role}: y=${y}`);
        assert.ok(y + p.dy > previous);
        previous = y + p.dy;
      }
    }
  }
});

test('identity is exact and repeated runs do not mutate shared input', () => {
  const a = new Float32Array([0, 0.94, 0, 0.03, 1.023, 0.047, -0.03, 1.023, 0.047]);
  const n = new Float32Array([0, 1, 0, 1, 0, 0, -1, 0, 0]);
  const before = a.slice(), beforeNormals = n.slice();
  const off = makeCharacterNeckFit({ collarLift: 0, neckPinch: 0 });
  for (const role of ['collar', 'neck']) {
    const copy = mapCharacterNeckBuffer(off, role, a, n);
    assert.notStrictEqual(copy.positions, a);
    assert.notStrictEqual(copy.normals, n);
    assert.deepEqual(copy, { positions: before, normals: beforeNormals });
  }
  const fit = makeCharacterNeckFit();
  const first = mapCharacterNeckBuffer(fit, 'neck', a, n);
  assert.deepEqual(first, mapCharacterNeckBuffer(fit, 'neck', a, n));
  assert.deepEqual(a, before);
  assert.deepEqual(n, beforeNormals);
  assert.ok(first.positions instanceof Float32Array);
});

test('invalid inputs fail before aliases can be modified', () => {
  assert.throws(() => makeCharacterNeckFit({ collarLift: NaN }), RangeError);
  assert.throws(() => makeCharacterNeckFit({ seamOffset: [0, 0] }), TypeError);
  assert.throws(() => makeCharacterNeckFit({ seamOffset: [0, -0.06, 0] }), /reverses/);
  assert.throws(() => makeCharacterNeckFit({ neckBaseLift: 0.05, seamOffset: [0, -0.02, 0] }), /reverses/);
  const fit = makeCharacterNeckFit();
  assert.throws(() => mapCharacterNeckBuffer(fit, 'unknown', new Float32Array(0)), /unknown/);
  assert.throws(() => mapCharacterNeckBuffer(fit, 'collar', [0, 0, 0]), TypeError);
  assert.throws(() => mapCharacterNeckBuffer(fit, 'collar', new Float32Array(2)), TypeError);
  assert.throws(() => mapCharacterNeckBuffer(fit, 'collar', new Float32Array(3), new Float32Array(6)), RangeError);
  assert.throws(() => mapCharacterNeckBuffer(fit, 'collar', new Float32Array([0, NaN, 0])), RangeError);
});

test('flared preset matches the original preview rest-space positions', () => {
  const smooth = (x, lo, hi) => {
    if (x <= lo) return 0;
    if (x >= hi) return 1;
    const t = (x - lo) / (hi - lo);
    return t * t * (3 - 2 * t);
  };
  const raise = 0.027;
  const fit = makeCharacterNeckFlareFit();
  for (let i = 0; i <= 500; i++) {
    const y = 0.82 + i * 0.00066;
    for (const x of [-0.19, -0.086, -0.037, 0, 0.038, 0.098, 0.18]) {
      const z = 0.028;
      const collar = point(fit, 'collar', [x, y, z]).positions;
      const near = 0.26 + 0.74 * (1 - smooth(Math.abs(x), 0.048, 0.175));
      close(collar[1], y + raise * smooth(y, 0.855, 1.026) * near);
      assert.equal(collar[0], x);
      assert.equal(collar[2], z);
      const neck = point(fit, 'neck', [x, y, z]).positions;
      const wt = smooth(y, 0.945, 1.013) * (1 - smooth(y, 1.072, 1.11));
      const yy = y + raise * (1 - smooth(y, 0.99, 1.068)) * 0.75;
      const waist = smooth(yy, 1.052, 1.097) * (1 - smooth(yy, 1.1, 1.133));
      const flare = smooth(yy, 0.986, 1.016) * (1 - smooth(yy, 1.043, 1.083));
      close(neck[0], x * (1 - 0.26 * wt - 0.24 * waist + 0.31 * flare));
      close(neck[1], yy);
      close(neck[2], z + 0.01 * waist - 0.01 * flare);
      for (const role of ['collar', 'neck']) {
        const s = fit.sample(role, y, x);
        const d = s.scale * (1 + s.ddy) - (x * s.dscale + s.ddx) * s.dyDx;
        assert.ok(d >= 0.4, `${role}: ${x},${y}`);
      }
    }
  }
  const mid = point(fit, 'collar', [0, 1.03, 0]).positions;
  const shoulder = point(fit, 'collar', [0.2, 1.03, 0]).positions;
  close(mid[1] - 1.03, 0.027);
  close(shoulder[1] - 1.03, 0.00702);
});

test('flared collar normal follows lateral lift and preserves symmetry', () => {
  const fit = makeCharacterNeckFlareFit();
  const y = 0.97, x = 0.115, z = 0.03, epsilon = 0.000001;
  const a = point(fit, 'collar', [x, y, z], [0, 1, 0]);
  const b = point(fit, 'collar', [-x, y, z], [0, 1, 0]);
  close(a.normals[0], -b.normals[0]);
  close(a.normals[1], b.normals[1]);
  assert.ok(Math.abs(a.normals[0]) > 0.05);
  for (const t of [[1, 0, 0], [0, 0, 1]]) {
    const xyz = [x, y, z];
    const p = point(fit, 'collar', xyz.map((v, i) => v+t[i]*epsilon)).positions;
    const q = point(fit, 'collar', xyz.map((v, i) => v-t[i]*epsilon)).positions;
    close(p.reduce((s, v, i) => s+(v-q[i])*a.normals[i]/(2*epsilon),0), 0, 1e-6);
  }
});
