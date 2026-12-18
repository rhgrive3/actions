/**
 * Rest-space fit for a local character preview. No assets, renderer, rig, I/O,
 * or game code are loaded here. The caller selects the garment/neck geometry.
 */

const COLLAR_BAND = [0.855, 1.026];
const BASE_RISE = [0.92, 0.955];
const BASE_RELEASE = [0.99, 1.068];
const PINCH_RISE = [0.945, 1.013];
const PINCH_RELEASE = [1.045, 1.075];
const UPPER_SEAM = [1.01, 1.075];
const FLARED_COLLAR_WIDTH = [0.048, 0.175];
const FLARED_PINCH_RELEASE = [1.072, 1.11];
const WAIST_RISE = [1.052, 1.097];
const WAIST_RELEASE = [1.1, 1.133];
const FLARE_RISE = [0.986, 1.016];
const FLARE_RELEASE = [1.043, 1.083];

function ramp(y, [lo, hi]) {
  if (y <= lo) return [0, 0];
  if (y >= hi) return [1, 0];
  const t = (y - lo) / (hi - lo);
  return [t * t * (3 - 2 * t), 6 * t * (1 - t) / (hi - lo)];
}

function window(y, rise, release) {
  const [a, da] = ramp(y, rise);
  const [b, db] = ramp(y, release);
  return [a * (1 - b), da * (1 - b) - a * db];
}

function checkedNumber(value, lo, hi, label) {
  if (!Number.isFinite(value) || value < lo || value > hi) {
    throw new RangeError(`${label} must be between ${lo} and ${hi}`);
  }
  return value;
}

function maxSlope([lo, hi]) {
  return 1.5 / (hi - lo);
}

/**
 * Compile a local fit. Units are metres in the router's native y-up rest
 * space, not camera pixels/posed bone space.
 *
 * collarLift: lift of upper garment only (lower torso is fixed).
 * neckBaseLift: optional matching motion through the native neck base.
 * neckPinch: fractional narrowing of the middle neck, 0 at base and seam.
 * seamOffset: rest-space target-minus-current translation at the head seat;
 *             pass an independently registered measurement, not a pixel gap.
 */
export function makeCharacterNeckFit({
  collarLift = 0.026,
  neckBaseLift = collarLift * 0.75,
  neckPinch = 0.26,
  seamOffset = [0, 0, 0],
} = {}) {
  return compileFit(collarLift, neckBaseLift, neckPinch, seamOffset, false);
}

/**
 * Local preview preset matching the tested flared neck and centered collar.
 * For this preset the native neck mesh has already been cropped/attached to
 * the actor; its lower ring receives the original preset's constant base lift.
 * Does not select, crop or move any head, eye, hair or brow geometry.
 */
export function makeCharacterNeckFlareFit({ collarLift = 0.027, seamOffset = [0, 0, 0] } = {}) {
  return compileFit(collarLift, collarLift * 0.75, 0.26, seamOffset, true);
}

function compileFit(collarLift, neckBaseLift, neckPinch, seamOffset, flarePreset) {
  const lift = checkedNumber(collarLift, -0.055, 0.09, 'collarLift');
  const base = checkedNumber(neckBaseLift, -0.015, 0.055, 'neckBaseLift');
  const pinch = checkedNumber(neckPinch, 0, 0.45, 'neckPinch');
  if (!Array.isArray(seamOffset) || seamOffset.length !== 3) {
    throw new TypeError('seamOffset must be an [x,y,z] array');
  }
  const [sx, sy, sz] = seamOffset.map((value, i) =>
    checkedNumber(value, -0.06, 0.09, `seamOffset[${i}]`),
  );

  // Negative base lift shrinks only the lower rise (before the seam).
  // Positive base lift can shrink its release while a negative seam ramp
  // also shrinks; use a conservative lower bound in the shared y band.
  const baseLoss = base >= 0 ? base * maxSlope(BASE_RELEASE)
    : flarePreset ? 0 : -base * maxSlope(BASE_RISE);
  const seamLoss = Math.max(0, -sy) * maxSlope(UPPER_SEAM);
  const neckLoss = base < 0 ? Math.max(baseLoss, seamLoss) : baseLoss + seamLoss;
  if (1 + Math.min(0, lift) * maxSlope(COLLAR_BAND) <= 0.12 ||
      1 - neckLoss <= 0.12) {
    throw new RangeError('fit collapses or reverses rest-space height; reduce the offsets');
  }

  return Object.freeze({
    sample(role, y, x = 0) {
      if (role === 'collar') {
        const [w, dw] = ramp(y, COLLAR_BAND);
        const [outward, doutward] = flarePreset ? ramp(Math.abs(x), FLARED_COLLAR_WIDTH) : [0, 0];
        const near = 1 - 0.74 * outward;
        return {
          scale: 1, dscale: 0, dx: 0, ddx: 0,
          dy: lift * w * near, ddy: lift * dw * near,
          dyDx: -0.74 * lift * w * doutward * Math.sign(x), dz: 0, ddz: 0,
        };
      }
      if (role !== 'neck') throw new RangeError(`unknown fit role: ${role}`);
      const smoothBase = flarePreset ? ramp(y, BASE_RELEASE) : null;
      const [keep, dkeep] = smoothBase ? [1 - smoothBase[0], -smoothBase[1]]
        : window(y, BASE_RISE, BASE_RELEASE);
      const [narrow, dnarrow] = window(y, PINCH_RISE, flarePreset ? FLARED_PINCH_RELEASE : PINCH_RELEASE);
      const [seat, dseat] = ramp(y, UPPER_SEAM);
      const waistY = y + base * keep;
      const dywaist = 1 + base * dkeep;
      const [waist, dwaist] = flarePreset ? window(waistY, WAIST_RISE, WAIST_RELEASE) : [0, 0];
      const [flare, dflare] = flarePreset ? window(waistY, FLARE_RISE, FLARE_RELEASE) : [0, 0];
      const dscale = -pinch * dnarrow + (-0.24 * dwaist + 0.31 * dflare) * dywaist;
      return {
        scale: 1 - pinch * narrow - 0.24 * waist + 0.31 * flare, dscale: dscale || 0,
        dx: sx * seat, ddx: sx * dseat,
        dy: base * keep + sy * seat, ddy: base * dkeep + sy * dseat, dyDx: 0,
        dz: sz * seat + 0.01 * (waist - flare),
        ddz: sz * dseat + 0.01 * (dwaist - dflare) * dywaist,
      };
    },
  });
}

function checkPacked(values, label) {
  if (!(values instanceof Float32Array || values instanceof Float64Array) || values.length % 3 !== 0) {
    throw new TypeError(`${label} must be a packed Float32Array or Float64Array of xyz triples`);
  }
}

/**
 * Return transformed copies of local rest-space positions and optional normals;
 * neither source array is modified. Keep indices, UVs and skin influences in
 * the caller's geometry. Role must name a garment or neck buffer only.
 */
export function mapCharacterNeckBuffer(fit, role, positions, normals) {
  checkPacked(positions, 'positions');
  if (normals !== undefined) {
    checkPacked(normals, 'normals');
    if (normals.length !== positions.length) throw new RangeError('normal/position lengths differ');
  }
  // Check the role even for an empty buffer.
  fit.sample(role, 0);
  const out = positions.slice();
  const outNormals = normals?.slice();
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new RangeError('positions must be finite');
    }
    const p = fit.sample(role, y, x);
    if (p.scale !== 1 || p.dx !== 0) out[i] = x * p.scale + p.dx;
    if (p.dy !== 0) out[i + 1] = y + p.dy;
    if (p.dz !== 0) out[i + 2] = z + p.dz;
    if (!normals) continue;
    const nx = normals[i], ny = normals[i + 1], nz = normals[i + 2];
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) {
      throw new RangeError('normals must be finite');
    }
    // Inverse-transpose of [[s,x*s'+dx',0],[dyDx,1+dy',0],[0,dz',1]].
    if (p.scale === 1 && p.dscale === 0 && p.ddx === 0 && p.ddy === 0 && p.dyDx === 0 && p.ddz === 0) continue;
    const shear = x * p.dscale + p.ddx;
    const vertical = 1 + p.ddy;
    const py = ny - p.ddz * nz;
    const det = p.scale * vertical - shear * p.dyDx;
    const u = (vertical * nx - p.dyDx * py) / det;
    const v = (p.scale * py - shear * nx) / det;
    const len = Math.hypot(u, v, nz);
    if (len === 0) continue;
    outNormals[i] = u / len;
    outNormals[i + 1] = v / len;
    outNormals[i + 2] = nz / len;
  }
  return { positions: out, normals: outNormals };
}
