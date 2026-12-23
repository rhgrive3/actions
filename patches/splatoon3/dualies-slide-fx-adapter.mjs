// Dualies slide push-off, matched to Nintendo's public clip at 60 fps
// (Splatoon Base 0000865 f92-f103): nothing is thrown up during the four coil
// frames. On the frame the body leaves the floor a white star lights at the
// feet, ink shoots back low along the floor, and a thin upright hoop opens in
// the slide plane; star and hoop are gone about five frames later. Sizes are
// read off the picture. Presentation only: paint, damage and clocks are untouched.
export function adaptDualiesSlideFx(rel, code, replaceOnce) {
  if (rel === 'src/fx/fx.js') {
    return replaceOnce(code, `    this._shell(_v2, col, 0.12, 0.5, 0.06, 0.2, 0.95, 0, 0, 0.2, UP, 1);
    this._ripple(_v2, 0.008, 0.15, 1.6, 0.8, UP, col);
  }
  // Mid-roll`, `    const rx = dir.z, rz = -dir.x, jets = Math.max(5, Math.round(20 * this.q));
    for (let i = 0; i < jets; i++) {
      const side = (rand() - 0.5) * 2, sp = 1.5 + rand() * 6.5;
      this._spawnDrop(_v2.x + dir.x * 0.25 + rx * side * 0.18, _v2.y + 0.03 + rand() * 0.06, _v2.z + dir.z * 0.25 + rz * side * 0.18,
        -dir.x * sp + rx * side * 1.5, 0.4 + rand() * 1.3, -dir.z * sp + rz * side * 1.5, col, 0.02 + rand() * 0.02, 0.5, 0.8, 2.6, F_QUIET);
    }
    this._shell(_v2, col, 0.12, 0.5, 0.06, 0.2, 0.95, 0, 0, 0.2, UP, 1);
    this._ripple(_v2, 0.008, 0.15, 1.6, 0.8, UP, col);
    this._colB.copy(col).lerp(_white, 0.75).multiplyScalar(3);
    this._sprite(this.glows, _v2.x - dir.x * 0.1, _v2.y + 0.16, _v2.z - dir.z * 0.1, 0, 0, 0, this._colB, 0.8, 0.3, 0.13, 1, 0, 0, G_STAR + 3, 0, 0);
    this._colB.copy(col).lerp(_white, 0.45);
    _v1.set(rx, 0, rz); _v2.y += 0.55;
    this._ringRaw(_v2, _v1, this._colB, 0.66, 0.15, R_THIN, 0.85, 1.2, dir.x * 1.2, 0, dir.z * 1.2);
  }
  // Mid-roll`, 'Dualies push-off star, floor jets and hoop');
  }
  if (rel === 'src/fx/fxHooks.js') {
    // Catalogue Dualies keep their roll on the catalogue state and emit no
    // position, so they used to slide with no ink effect at all.
    code = replaceOnce(code, '    if (!a || !a.alive || !e.pos || !e.dir) return;\n    const s = this._state(a);\n    s.dodgeDir',
      '    if (!a || !a.alive || !e.dir) return;\n    const s = this._state(a), at = e.pos || a.pos;\n    s.dodgeDir', 'every Dualies slide has a position');
    code = replaceOnce(code, `    if (!this._near(e.pos, 34)) return;
    this.fx.dodgeSplash?.(e.pos, s.dodgeDir, a.color);`, `    // The startup is attached to the roll after this event, so the frame loop
    // decides when the body actually leaves the floor.
    if (a.weaponRunner?.dodge || a.weaponRunner?.catalogState?.roll) { s.dodgeKick = true; return; }
    if (!this._near(at, 34)) return;
    this.fx.dodgeSplash?.(at, s.dodgeDir, a.color);`, 'Dualies push-off waits for the coil');
    code = replaceOnce(code, `        if (wr.dodge) {
          if (!s.dodging)`, `        const roll = wr.dodge || wr.catalogState?.roll;
        if (roll) {
          if (!s.dodging)`, 'native and catalogue Dualies roll');
    code = replaceOnce(code, `          fx.dodgeSkid?.(pos, s.dodgeDir, col, wr.dodge.dur ? wr.dodge.t / wr.dodge.dur : 0);
`, `          if (!(roll.startup > 1e-6)) {
            if (s.dodgeKick) { s.dodgeKick = false; fx.dodgeSplash?.(pos, s.dodgeDir, col); this._bump('dodge'); }
            fx.dodgeSkid?.(pos, s.dodgeDir, col, roll.dur ? roll.t / roll.dur : 0);
          }
`, 'Dualies skid starts with the roll');
    code = replaceOnce(code, `          s.dodging = false;
          fx.dodgePlant`, `          s.dodging = s.dodgeKick = false;
          fx.dodgePlant`, 'Dualies push-off retires with the roll');
  }
  return code;
}
