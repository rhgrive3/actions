// Behaviour-family hold calibration, applied over the native HOLD entry and
// every per-model override (registry weaponHold), so per-weapon offsets keep
// their relative tuning. Values are INKWAVE kid-space metres, read from the
// official Nintendo weapon movies by eye, not extracted retail joint data:
//   shooter: y7Zl26Zl12n 8.4-11.1 s - the Splattershot fires from the right
//            cheek, elbows bent, the gun pulled in beside the face; INKWAVE held
//            it at the chest with the arms almost straight.
//   blaster: 3RVDozgk6XQ 0.5-6.5 s - the Blaster's rear reservoir sits beside
//            the cheek, the barrel level with the eyes.
// Moving the aim pose moves the rendered muzzle, which is where INKWAVE spawns
// shots. See reports/inkwave-weapon-hold-motion-2026-10-17.md.
export const FAMILY_HOLD_SHIFT = Object.freeze({
  shooter: Object.freeze({ aim: Object.freeze([-0.15, 0.12, -0.09]) }),
  blaster: Object.freeze({ aim: Object.freeze([-0.14, 0.1, -0.06]) }),
});

/** A copy of `hold` with each listed pose position shifted (rotations untouched). */
export function shiftHold(hold, shift) {
  const out = { ...hold };
  for (const [pose, d] of Object.entries(shift)) {
    const h = hold[pose];
    if (!h?.p) continue;
    out[pose] = { ...h, p: [h.p[0] + d[0], h.p[1] + d[1], h.p[2] + d[2]] };
  }
  return out;
}

// Model size per behaviour family, about the right-hand grip (kit.mjs scaleWeaponDef).
// 2026-10-17 owner review: shooters, dualies and brushes read about 30% too small
// against the official movies. The muzzle scales with the model, so shot spawn
// points move outward with it (reports/inkwave-weapon-hold-motion-2026-10-17.md).
// 2026-10-18 owner review: the sloshers read far too small (official Slosher movie xnGkyA7kgWr at
// rest: the pail mouth is wider than the face; INKWAVE's was about 0.6 of it). One family factor for
// now; per-model sizes are not measured.
export const FAMILY_MODEL_SCALE = Object.freeze({ shooter: 1.3, dualies: 1.3, brush: 1.3, slosher: 1.6 });

// Full-figure menu portraits only. Kid-space grip position, YXZ Euler angles
// (pitch, yaw, roll) and elbow poles. These are visual fits, not retail joints.
// Use the real model's gripL for two-handed holds. In particular a brush is
// built on a roller rig and a bow on a charger rig, but neither rests like it.
export const PORTRAIT_HOLDS = Object.freeze({
  shooter: { p: [-.13, .77, .16], r: [.31, .88, -.12], two: true,
    right: [-.5, -.9, -.32], left: [.44, -.9, -.3] },
  brush: { p: [-.24, .85, .17], r: [-.75, -1.85, .55], two: true,
    right: [-.3, -1, -.35], left: [.35, -1, -.1] },
  roller: { p: [-.095, .82, .26], r: [-2.50, .04, 1], two: true,
    right: [-.74, -.6, -.35], left: [.6, -.75, -.22] },
  brella: { p: [-.23, .70, .10], r: [Math.PI * 152 / 180, .46, 0],
    right: [-.58, -.68, -.55] },
  splatana: { p: [-.23, .76, .14], r: [.39, -1.38, -.22],
    right: [-.65, -.68, -.4] },
  stringer: { p: [-.26, .73, .14], r: [.13, .78, -.08],
    right: [-.7, -.78, -.45] },
});
