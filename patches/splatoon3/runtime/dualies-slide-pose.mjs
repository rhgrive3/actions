// Dualies slide, frame by frame. The visible sequence was read at 60 fps from
// Nintendo's public weapon clips (Splatoon Base 0000863 f83-f128 / f290-f374,
// 0000865 f92-f161 / f185-f211 / f252-f283 / f404-f456):
//   4F  the whole body turns to the slide direction and coils, guns forward
//   12F dive -> hands and head to the floor -> back -> feet come through
//   then seated on the floor with both feet ahead, the body turning back to the
//   aim, and one knee tucking under into the low turret stance; rising after it.
// The angles and offsets below are read off those pictures and fitted to the
// INKWAVE rig. They are not Nintendo joint data, and nothing here moves the
// actor, the action clock, shot timing or the shot origin.
const clamp01 = x => Math.max(0, Math.min(1, x));
const ease = x => { x = clamp01(x); return x * x * (3 - 2 * x); };

export const SLIDE_ROLL_FRAMES = 12;       // key frames span one roll, whatever its duration
export const SLIDE_TURN_BACK = Object.freeze({ from: 9, to: 16 }); // body yaw back to the aim; ends at the first turret shot
export const SLIDE_RISE_FRAMES = 10;       // 0000863 f266-f276

// Columns. turn: forward somersault in degrees, lean: body pitch (rad, back is
// negative), y: kid group height, hips/spine/chest/neck: pose channels, head:
// look pitch, feet: [x, y, z, pitch], hand: [half width, y, z], gun: barrels up
// from the chest (rad). Feet are written for the left (+x) and right (-x) leg.
const K = (turn, lean, y, hips, spine, chest, neck, head, fL, fR, hand, gun) =>
  Object.freeze([turn, lean, y, hips, spine, chest, neck, head, ...fL, ...fR, ...hand, gun]);
export const SLIDE_CHANNELS = 20;
const COIL = K(0, 0, 0, -.2, .42, .24, -.1, .3, [.1, .085, .2, 0], [-.11, .14, -.24, .75], [.13, .88, .34], .62);
export const SLIDE_ROLL_KEYS = Object.freeze([
  COIL,
  K(26, 0, .035, -.1, .3, .16, -.12, .4, [.1, .1, .06, .35], [-.11, .15, -.27, 1.05], [.14, .94, .36], .8),
  K(66, 0, -.1, 0, .14, .08, -.12, .4, [.1, .15, -.12, 1.2], [-.11, .19, -.25, 1.3], [.15, 1.02, .34], .95),
  K(116, 0, .08, 0, .34, .26, .1, -.1, [.1, .22, -.2, 1.2], [-.11, .24, -.28, 1.3], [.15, 1.04, .3], .95),
  K(152, 0, -.04, 0, .56, .36, .26, -.4, [.1, .3, -.14, 1.1], [-.1, .28, -.24, 1.25], [.15, 1, .28], .75),
  K(173, 0, -.1, 0, .64, .38, .3, -.45, [.1, .38, -.02, .9], [-.1, .33, -.14, 1.1], [.15, .97, .28], .55),
  K(197, 0, -.117, 0, .66, .38, .28, -.45, [.1, .43, .1, .7], [-.1, .38, 0, .85], [.15, .96, .28], .4),
  K(224, 0, -.156, 0, .62, .36, .24, -.4, [.1, .44, .2, .45], [-.1, .42, .13, .55], [.15, .95, .28], .3),
  K(253, 0, -.197, 0, .54, .3, .18, -.32, [.11, .43, .29, .2], [-.11, .43, .22, .3], [.15, .95, .29], .32),
  K(281, -.09, -.27, 0, .46, .25, .12, -.25, [.12, .42, .34, 0], [-.12, .43, .29, .1], [.15, .94, .3], .45),
  K(308, -.18, -.4, 0, .38, .2, .08, -.2, [.13, .42, .37, -.1], [-.13, .44, .33, 0], [.14, .93, .3], .55),
  K(335, -.27, -.485, 0, .32, .16, .04, -.22, [.13, .42, .39, -.1], [-.13, .45, .36, -.05], [.14, .92, .3], .5),
  K(360, -.35, -.462, 0, .28, .14, 0, -.28, [.13, .425, .4, -.08], [-.13, .45, .38, -.05], [.14, .92, .3], .4),
]);
export const SLIDE_SEAT = SLIDE_ROLL_KEYS[SLIDE_ROLL_FRAMES];

export function sampleSlideRoll(frame, out = new Float64Array(SLIDE_CHANNELS)) {
  const f = Math.max(0, Math.min(SLIDE_ROLL_FRAMES, frame)), i = Math.min(SLIDE_ROLL_FRAMES - 1, Math.floor(f)), t = f - i;
  const a = SLIDE_ROLL_KEYS[i], b = SLIDE_ROLL_KEYS[i + 1];
  const p = SLIDE_ROLL_KEYS[Math.max(0, i - 1)], n = SLIDE_ROLL_KEYS[Math.min(SLIDE_ROLL_FRAMES, i + 2)];
  const t2 = t * t, t3 = t2 * t;
  for (let k = 0; k < SLIDE_CHANNELS; k++) out[k] = (2 * t3 - 3 * t2 + 1) * a[k] + (t3 - 2 * t2 + t) * (b[k] - p[k]) * .5
    + (-2 * t3 + 3 * t2) * b[k] + (t3 - t2) * (n[k] - a[k]) * .5;
  return out;
}

// Startup weight: the body is mostly turned after one frame (0000863 f83).
export function slideCoilWeight(progress) { const q = 1 - clamp01(progress); return 1 - q * q * q; }

// Share of the slide heading the body still keeps, by frames since the push-off.
export function slideHeadingWeight(frame) {
  return 1 - ease((frame - SLIDE_TURN_BACK.from) / (SLIDE_TURN_BACK.to - SLIDE_TURN_BACK.from));
}

// Seated skid -> one knee down. A sideways slide leaves the leg on the slide
// side stretched out (0000865 f113-f161) and gets there sooner; a slide along
// the aim keeps both feet ahead longer (0000863 f336-f356).
export function slideKneelWeight(frame, lateral) {
  const side = clamp01(lateral), from = 22 - 6 * side, to = 30 - 7 * side;
  return ease((frame - from) / (to - from));
}

export function slideKneelKey(lateral, rearLeft, out = new Float64Array(SLIDE_CHANNELS)) {
  const l = clamp01(lateral), s = rearLeft ? 1 : -1, front = [-s * .11, .09, .19 - .06 * l, 0];
  const rear = [s * (.12 + .22 * l), .145 - .012 * l, -.25 + .13 * l, 1.05 - .45 * l];
  const fL = rearLeft ? rear : front, fR = rearLeft ? front : rear;
  const key = [0, 0, 0, -.365 + .045 * l, .2, .08, 0, 0, ...fL, ...fR, 0, 0, 0, 0];
  for (let i = 0; i < SLIDE_CHANNELS; i++) out[i] = key[i];
  return out;
}

// Lay a sampled key over the native pose. `hands` is separate: in the turret
// stance the pistols belong to the aim, not to this table.
export function applySlideKey(P, C, v, weight, hands = weight, steady = 0) {
  const w = clamp01(weight), h = clamp01(hands);
  const mix = (i, x, k = w) => { P[i] += (x - P[i]) * k; };
  mix(C.MODEL + 1, v[2]); mix(C.MODELR, v[1]);
  mix(C.HIPS_P, 0); mix(C.HIPS_P + 1, v[3]); mix(C.HIPS_P + 2, 0);
  mix(C.HIPS, 0); mix(C.HIPS + 1, 0); mix(C.HIPS + 2, 0);
  mix(C.SPINE, v[4]); mix(C.SPINE + 1, 0); mix(C.CHEST, v[5]); mix(C.CHEST + 1, 0); mix(C.NECK, v[6]);
  // The stabilised look keeps the face level on the feet; inside the somersault
  // the head belongs to the spine.
  mix(C.STAB, .08 + (P[C.STAB] - .08) * clamp01(steady));
  P[C.HEAD] -= v[7] * w * (1 - clamp01(steady)); P[C.HLP] += v[7] * w * clamp01(steady);
  for (const [foot, rot, plant, at] of [[C.FOOTL, C.FOOTLR, C.WPL, 8], [C.FOOTR, C.FOOTRR, C.WPR, 12]]) {
    mix(foot, v[at]); mix(foot + 1, v[at + 1]); mix(foot + 2, v[at + 2]);
    mix(rot, v[at + 3]); mix(rot + 1, at === 8 ? .22 : -.22); mix(rot + 2, 0); mix(plant, 0);
  }
  if (h <= 0) return;
  for (const [anchor, rot, side] of [[C.ANC, C.ANCR, -1], [C.ANL, C.ANLR, 1]]) {
    mix(anchor, side * v[16], h); mix(anchor + 1, v[17], h); mix(anchor + 2, v[18], h);
    mix(rot, -v[19], h); mix(rot + 1, 0, h); mix(rot + 2, 0, h);
  }
  mix(C.AFOLT, 1, h); mix(C.AFOLR, 1, h);
  for (const [pole, side] of [[C.POLER, -1], [C.POLEL, 1]]) { mix(pole, side * .8, h); mix(pole + 1, -.5, h); mix(pole + 2, -.35, h); }
}
