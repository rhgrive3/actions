// Splat Brella hold, read by eye from Nintendo's official Splatoon 3 weapon movie
// ("S3 About videos 04 - Splat Brella", 0.0-2.1 s, 4.6 s, 6.6-8.9 s):
//   rest / walk: right hand only, beside the hip; the closed canopy trails BEHIND the
//                player, tip down (about 25-30 deg) and a little out to the right.
//   run:         the same trailing carry, close to level.
//   aim:         level, the right fist low at the right side, the left hand out along the shaft.
//   shot:        the canopy kicks up to about 65 deg over the head within 3-6 frames,
//                is about 25-30 deg up at 0.19 s, almost level at 0.29 s and settled at 0.45 s.
// Numbers are INKWAVE calibration for its own rig, not extracted retail joint data. Only the
// Splat Brella was seen; the other three share it (unverified).
//
// Presentation only. The native HOLD entry stays as it is, so aimReady / getAimMuzzle do not
// change, and brellaGameplayMuzzle takes the added display pose out of getMuzzle: shots, guides
// and bots keep the muzzle they had. See reports/inkwave-splatoon3-behavior-2026-10-02.md (2026-12-26).
const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const smooth = v => { v = clamp01(v); return v * v * (3 - 2 * v); };
const mix = (a, b, k) => a + (b - a) * k;
const DEG = Math.PI / 180;

export const BRELLA_HOLD = Object.freeze({
  // Weapon anchors in kid space. The pitch passes straight down on the way to the aim, as in the movie.
  carry: Object.freeze({ p: Object.freeze([-0.215, 0.665, 0.1]), r: Object.freeze([Math.PI - 28 * DEG, 0.3, 0]) }),
  run: Object.freeze({ p: Object.freeze([-0.22, 0.69, 0.08]), r: Object.freeze([Math.PI - 8 * DEG, 0.26, 0]) }),
  // Added to the native aim anchor (rotates with the camera pitch like it).
  aim: Object.freeze([-0.075, -0.045, -0.085]),
  clearance: 0.2,       // canopy tip height (anchor space, before the stance crouch) kept while it swings past the floor
});
export const BRELLA_KICK = Object.freeze({ angle: 65 * DEG, lift: 0.16, back: 0.05, rise: 0.055, hold: 0.09, fall: 0.3, settle: 0.48 });
const PIVOT = [-0.03, 0.93, 0.05];   // AIM_PIVOT in character.js

/** Muzzle climb (rad) and hand lift (0..1) `t` seconds after a shot; `scale` < 1 shortens it for fast repeats. */
export function brellaKick(t, scale = 1, out = { angle: 0, lift: 0 }) {
  const K = BRELLA_KICK; t = t / scale;
  if (!(t >= 0) || t >= K.settle) { out.angle = out.lift = 0; return out; }
  const up = smooth(t / K.rise), a = clamp01((t - K.hold) / K.fall);
  out.angle = K.angle * up * (1 - a) ** 2;
  out.lift = up * (1 - smooth((t - K.hold) / (K.settle - K.hold)));
  return out;
}

const states = new WeakMap(), kick = { angle: 0, lift: 0 };
/** Read-only view for regressions. */
export function brellaHoldSnapshot(ch) { const m = states.get(ch); return m ? { on: m.on, kick: m.kick, base: [...m.base], shown: [...m.shown] } : null; }

/** Turn the native shooter-kind anchor already in ch.P into the brella hold. `repeat` = seconds between shots. */
export function poseBrellaHold(ch, dt, C, { repeat = 0.8, allowed = true, open = false } = {}) {
  let m = states.get(ch);
  if (!m) states.set(ch, m = { on: false, open: 0, kick: 0, base: new Float64Array(6), shown: new Float64Array(6) });
  m.on = false; m.kick = 0;
  const H = ch.hold, P = ch.P;
  if (!allowed || !ch.kidForm || ch.dance || ch.showcase || !H?.carry || !H.aim) { m.open = 0; return m; }
  const w = clamp01(ch.wAim || 0), k = 1 - (1 - w) ** 2, rest = 1 - k, B = BRELLA_HOLD;
  const rk = clamp01((ch.gaitW || 0) * (ch.runW || 0)), run = H.run || H.carry;
  const pitch = Math.max(-0.8, Math.min(1, ch.aimP || 0)), cp = Math.cos(pitch), sp = Math.sin(pitch);
  for (let i = 0; i < 3; i++) { m.base[i] = P[C.ANC + i]; m.base[3 + i] = P[C.ANCR + i]; }
  // The shot throws the canopy up; a canopy that is opening has already come back to the front.
  m.open += ((open ? 1 : 0) - m.open) * (1 - Math.exp(-14 * Math.min(0.1, Math.max(0, dt || 0))));
  brellaKick(ch.lastShot ?? 9, Math.min(1, 0.92 * repeat / BRELLA_KICK.settle), kick);
  const up = kick.angle * w * (1 - m.open), lift = kick.lift * w * (1 - m.open);
  m.kick = up;
  // native nominal anchor → brella anchor, as an offset, so every native sway / breath / jump offset stays
  const n = H.aim, aim = i => PIVOT[i] + (i === 0 ? n.p[0] : i === 1 ? n.p[1] * cp + n.p[2] * sp : n.p[2] * cp - n.p[1] * sp);
  const d = B.aim, add = i => i === 0 ? d[0] : i === 1 ? d[1] * cp + d[2] * sp : d[2] * cp - d[1] * sp;
  for (let i = 0; i < 3; i++) {
    const from = mix(mix(H.carry.p[i], run.p[i], rk), aim(i), w), fromR = mix(mix(H.carry.r[i], run.r[i], rk), n.r[i], w);
    P[C.ANC + i] += mix(mix(B.carry.p[i], B.run.p[i], rk), aim(i) + add(i), k) - from;
    P[C.ANCR + i] += mix(mix(B.carry.r[i], B.run.r[i], rk), n.r[i], k) - fromR - (i === 0 ? (ch.aimP || 0) * (k - w) : 0);
  }
  P[C.ANCR] -= up; P[C.ANC + 1] += BRELLA_KICK.lift * lift; P[C.ANC + 2] -= BRELLA_KICK.back * lift;
  // the body gives way backwards with the kick
  const lean = up / BRELLA_KICK.angle;
  P[C.CHEST] -= 0.16 * lean; P[C.SPINE] -= 0.1 * lean; P[C.NECK] += 0.12 * lean;
  // keep the tip off the floor while the canopy swings down past the front
  const mz = ch.weapon?.def?.muzzle;
  if (mz) {
    const tip = P[C.ANC + 1] - Math.sin(P[C.ANCR]) * mz.z + Math.cos(P[C.ANCR]) * mz.y;
    if (tip < B.clearance && ch.grounded !== false) P[C.ANC + 1] += Math.min(0.4, B.clearance - tip);
  }
  // one-handed at rest: the left arm goes back to its own gait swing (the reverse of the native support offsets)
  if (rest > 1e-4) {
    const two = ch.wTwo || 0, free = two * rest, gw = clamp01(ch.gaitW || 0), rn = clamp01(ch.runW || 0), aL = ch.armL || 0;
    // Let go below half way: a grip out of reach would make the native shoulder protraction integrate up.
    P[C.IKL] *= smooth(2 * k - 1); ch.wTwo = two * k;
    if (!(P[C.IKL] > 0.001)) { P[C.IKL] = 0; ch.ikErrPre = 0; }
    ch.lReach = Math.min(ch.lReach || 0, 0.55 * k);   // and drop what it had already built up
    P[C.CLAVL + 1] += 0.28 * free; P[C.CLAVR + 1] -= 0.1 * free; P[C.CLAVL + 2] -= 0.04 * free;
    P[C.UARML] += aL * gw * free; P[C.FARML] -= (0.12 + 0.5 * rn * gw) * free;
  }
  for (let i = 0; i < 3; i++) { m.shown[i] = P[C.ANC + i]; m.shown[3 + i] = P[C.ANCR + i]; }
  m.on = true;
  return m;
}

/** A later layer (the sustained guard) replaced a share `k` of both anchors. */
export function shareBrellaHold(ch, P, C, k) {
  const m = states.get(ch);
  if (!m?.on) return;
  for (let i = 0; i < 6; i++) {
    const c = (i < 3 ? C.ANC : C.ANCR) + i % 3;
    m.base[i] = P[c] - (m.shown[i] - m.base[i]) * (1 - k); m.shown[i] = P[c];
  }
}

/** World-space muzzle without the display pose above. `out` is the drawn muzzle. */
export function createBrellaGameplayMuzzle(THREE) {
  const e = new THREE.Euler(0, 0, 0, 'YXZ'), q = new THREE.Quaternion(), r = new THREE.Quaternion(), c = new THREE.Quaternion(), i = new THREE.Quaternion();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), x = new THREE.Vector3();
  // Muzzle relative to the anchor, in the anchor's parent axes; leaves the drawn rotation in q.
  const arm = (ch, v, out) => {
    q.setFromEuler(e.set(v[3], v[4], v[5])).multiply(r.setFromEuler(e.set(-(ch.rcP || 0), 0, 0)));
    return out.copy(ch.weapon.def.muzzle).applyQuaternion(q);
  };
  return function (ch, out, C) {
    const m = states.get(ch);
    if (!m?.on || ch.form !== 'kid' || !ch.weapon?.def?.muzzle) return out;
    // Only for a pose that is still this one: a one-shot that took the anchor over owns its muzzle.
    if (Math.abs(ch.P[C.ANCR] - m.shown[3]) > 0.6 || Math.abs(ch.P[C.ANC + 1] - m.shown[1]) > 0.3) return out;
    arm(ch, m.base, b); arm(ch, m.shown, a); b.sub(a);
    // The rotated part goes through whatever turned the drawn weapon after the pose (chest follow, sway while
    // turning or jumping): read that rotation back from the weapon itself.
    ch.kid.getWorldQuaternion(i).invert().multiply(ch.weapon.off.getWorldQuaternion(r)).multiply(q.invert());
    b.applyQuaternion(i);
    // The anchor itself only rides with the chest, by the follow weight.
    a.set(m.base[0] - m.shown[0], m.base[1] - m.shown[1], m.base[2] - m.shown[2]);
    const w = ch.P[C.AFOLR];
    if (w > 0.001) { ch._kidXform(ch.bones.chest, x, c); a.applyQuaternion(i.identity().slerp(c, w)); }
    b.add(a);
    ch.kid.updateWorldMatrix(true, false);
    ch.kid.worldToLocal(out).add(b);
    return ch.kid.localToWorld(out);
  };
}
