// Bot Turf War painting & aim stabilization adapter (2026-11-08).
// Applied after adaptBotPaintPitch on src/game/bots.js; preserves all upstream
// and earlier adapter anchors.
const IMPORT = "import { botEvaluateTurfPaint, botStabilizeTurfAim, botTurfPitchReady, botApplyTurfPaintMechanics, botApplyTurfCombatPaint, botApplyRefillPuddle, botScorePaintCandidate, botRawWeaponFamily, botMidProbeParams, botSwimTransitDist } from '../../patches/splatoon3/runtime/bot-turf-paint.mjs';\n";

/**
 * Transforms src/game/bots.js with authentic Splatoon 3 Turf War painting,
 * aim stabilization, combat approach path-painting, and strategic candidate selection.
 */
export function adaptBotTurfPaint(rel, code, replaceOnce) {
  if (rel !== 'src/game/bots.js') return code;
  if (code.includes(IMPORT)) throw new Error('INKWAVE bot turf paint: repeated bots.js transform');

  // 1. Reset multi-point cache and hysteresis latch in reset()
  code = replaceOnce(
    code,
    '    this._paintObservation = null; this._paintObservationEpoch = 0;\n',
    '    this._paintObservation = null; this._paintObservationEpoch = 0; this._turfPaintLatch = false; this._turfPaintValidated = false; this._coolerPickupPending = false; this._rollerRollTime = 0; this._rollerSwimGap = 0; this._smoothStrafe = null; this._smoothFlankBias = 0; this._puddleT = -9; this._puddleHold = 0; this._sprinklerRecoverT = 0; this._rankedSafePrevFire = false; if (this._turfMultiCache) this._turfMultiCache.epoch = -1;\n',
    'bot turf paint reset state'
  );

  // 1b. Wire combat approach path-painting ("道作り") & retreat foot-clearing ("足元塗り")
  code = replaceOnce(
    code,
    "        // out of range with own ink underfoot: swim in (fast, hard to hit) instead of walking\n" +
    "        if (!it.fire && !a.weaponRunner.charging && dist > range * 1.15 && a.groundTeam === 1) it.squid = true;",
    "        // out of range with own ink underfoot: swim in (fast, hard to hit) instead of walking\n" +
    "        if (!it.fire && !a.weaponRunner.charging && dist > range * 1.15 && a.groundTeam === 1) it.squid = true;\n" +
    "        wantPitch = botApplyTurfCombatPaint(this, G, a, dt, move, wantMove, wantYaw, wantPitch, dist, range, inkFrac);",
    'bot turf combat approach paint'
  );

  // 2. Wire multi-point paint evaluation with hysteresis + aim stabilization in paint mode
  code = replaceOnce(
    code,
    "      wantPitch = botAlertPitch(this, wantPitch);\n" +
    "      const aheadStats = this._observePaintRegion('turf', a.pos.x + Math.sin(wantYaw) * 4, a.pos.y, a.pos.z + Math.cos(wantYaw) * 4, 3);\n" +
    "      const needPaint = aheadStats.n === 0 || aheadStats.own < 0.75;",
    "      const _basePaintYaw = wantMove ? Math.atan2(move.x, move.z) : a.yaw;\n" +
    "      const _rawFam = botRawWeaponFamily(w, family);\n" +
    "      const _midP = botMidProbeParams(w, _rawFam);\n" +
    "      wantPitch = botAlertPitch(this, wantPitch);\n" +
    "      const aheadStats = this._observePaintRegion('turf', a.pos.x + Math.sin(wantYaw) * _midP.dMid, a.pos.y, a.pos.z + Math.cos(wantYaw) * _midP.dMid, _midP.rMid);\n" +
    "      const _rawNeedPaint = aheadStats.n === 0 || aheadStats.own < 0.75;\n" +
    "      const _turfAim = botStabilizeTurfAim(this, G, a, family, _basePaintYaw, wantYaw, wantPitch);\n" +
    "      wantYaw = _turfAim.yaw; wantPitch = _turfAim.pitch;\n" +
    "      const needPaint = botEvaluateTurfPaint(this, G, a, move, wantMove, _basePaintYaw, aheadStats, inkFrac) && botTurfPitchReady(this, a, botRawWeaponFamily(w, family), wantPitch);\n" +
    "      this._turfPaintValidated = needPaint;",
    'bot turf multi-point paint and aim stabilization'
  );

  // 3. Wire strafe painting ("カニ歩き塗り"), roller flick-roll combo, stringer wide-fan release, and buzzer-beater sub throw
  code = replaceOnce(
    code,
    '      // travel as a squid through own ink when not painting\n' +
    '      if (!it.fire && this._pathRemaining() > 5 && a.groundTeam === 1) it.squid = true;',
    '      const _mechOpts = this._mechOpts || (this._mechOpts = { currentWantYaw: 0, currentWantPitch: 0 });\n' +
    '      _mechOpts.currentWantYaw = wantYaw; _mechOpts.currentWantPitch = wantPitch;\n' +
    '      const _mechAim = botApplyTurfPaintMechanics(this, G, a, dt, move, wantMove, _basePaintYaw, inkFrac, _mechOpts);\n' +
    '      if (_mechAim) { if (Number.isFinite(_mechAim.wantYaw)) wantYaw = _mechAim.wantYaw; if (Number.isFinite(_mechAim.wantPitch)) wantPitch = _mechAim.wantPitch; }\n' +
    '      // travel as a squid through own ink when not painting\n' +
    '      if (!it.fire && !this._coolerPickupPending && this._pathRemaining() > botSwimTransitDist(w, _rawFam) && a.groundTeam === 1) it.squid = true;',
    'bot turf paint mechanics hook'
  );

  // 4. Wire territorial, ally-deconfliction, and 3-phase strategy scoring into _pickPaintGoal
  code = replaceOnce(
    code,
    '      let score = (st.empty + st.enemy * 1.25) * 12 - d * 0.18 + clamp(progress, 0, 0.8) * 4 + Math.random() * 2.5;',
    '      let score = botScorePaintCandidate(this, G, a, n, d, progress, st, (st.empty + st.enemy * 1.25) * 12 - d * 0.18 + clamp(progress, 0, 0.8) * 4 + Math.random() * 2.5);',
    'bot turf goal candidate scoring'
  );

  // Fix upstream block-scoping of nx/nz in Dualies combat dodge-roll
  code = replaceOnce(
    code,
    "if (!this._nearWater(a, 3.2)) { move.set(-nz * side, 0, nx * side); it.jump = true; this.dodgeCd = 1.4 + Math.random() * 1.6; }",
    "if (!this._nearWater(a, 3.2)) { const _dnx = dx / Math.max(dist, 0.01), _dnz = dz / Math.max(dist, 0.01); move.set(-_dnz * side, 0, _dnx * side); it.jump = true; this.dodgeCd = 1.4 + Math.random() * 1.6; }",
    "bot dualies dodge-roll nx/nz scope fix"
  );

  // 5. Clear refill puddle timer/hold on death so respawn never inherits stale pitch-gate state
  code = replaceOnce(
    code,
    '    if (!a.alive) { this._paintObservation = null; it.move.set(0, 0, 0); it.fire = it.squid = it.sub = it.jump = it.special = false; this.path = null; this.target = null; this.hasLastSeen = false; this._wasDead = true; this.mvMag = 0; return; }',
    '    if (!a.alive) { this._paintObservation = null; this._puddleT = -9; this._puddleHold = 0; it.move.set(0, 0, 0); it.fire = it.squid = it.sub = it.jump = it.special = false; this.path = null; this.target = null; this.hasLastSeen = false; this._wasDead = true; this.mvMag = 0; return; }',
    'bot turf refill puddle clear on death'
  );

  // 6. Wire weapon-aware refill puddle painting (prevents roller stationary-roll soft-locks & low-ink dry-fire)
  code = replaceOnce(
    code,
    "    } else if (this.mode === 'refill') {\n" +
    "      const onOwnInk = a.groundTeam === 1;\n" +
    "      const remaining = onOwnInk ? 0 : this._pathRemaining();\n" +
    "      it.squid = onOwnInk || remaining > 2;\n" +
    "      const _wk0 = w.behaviorKind || w.kind;\n" +
    "      if (!onOwnInk && remaining < 1.5 && (inkFrac > 0.03 || (_wk0 === 'charger' || _wk0 === 'splatling' || _wk0 === 'stringer' || _wk0 === 'splatana') && (a.weaponRunner.charging || a.weaponRunner.s3ReleaseHold))) {\n" +
    "        // no ink here: paint a puddle to swim in\n" +
    "        it.squid = false; it.fire = this._puddleFire(dt);\n" +
    "        wantPitch = -1.0;\n" +
    "      }\n" +
    "    }",
    "    } else if (this.mode === 'refill') {\n" +
    "      wantPitch = botApplyRefillPuddle(this, G, a, dt, family, inkFrac, wantPitch);\n" +
    "    }",
    'bot turf refill puddle control'
  );

  return IMPORT + code;
}
