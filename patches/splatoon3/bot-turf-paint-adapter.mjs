// Bot Turf War painting & aim stabilization adapter (2026-11-08).
// Applied after adaptBotPaintPitch on src/game/bots.js; preserves all upstream
// and earlier adapter anchors.
const IMPORT = "import { botEvaluateTurfPaint, botValidateFlankShot, botStabilizeTurfAim, botTurfPitchReady, botApplyTurfPaintMechanics, botApplyTurfCombatPaint, botRefillThresholds, botApplyRefillPuddle, botApplyFootPaint, botScorePaintCandidate, botRawWeaponFamily, botMidProbeParams, botResolveProbeGroundY, botSwimTransitDist, botApplyTurfTransit, botAdvancePathAndTrackProgress, botRecordPaintGoal, botApplyDualiesCombat, botClimbSlopePitch } from '../../patches/splatoon3/runtime/bot-turf-paint.mjs';\n";

/**
 * Transforms src/game/bots.js with authentic Splatoon 3 Turf War painting,
 * aim stabilization, combat approach path-painting, and strategic candidate selection.
 */
import { withBotCombatLocksImport } from './bot-combat-locks-adapter.mjs';


export function adaptBotTurfPaint(rel, code, replaceOnce) {
  if (rel !== 'src/game/bots.js') return code;
  if (code.includes(IMPORT)) throw new Error('INKWAVE bot turf paint: repeated bots.js transform');

  // 1. Reset multi-point cache and hysteresis latch in reset()
  code = replaceOnce(
    code,
    '    this._paintObservation = null; this._paintObservationEpoch = 0;\n',
    '    this._paintObservation = null; this._paintObservationEpoch = 0; this._turfPaintLatch = false; this._brushHoldKid = false; this._turfPaintNeedPaint = false; this._turfPaintPitchReady = true; this._turfPaintValidated = false; this._coolerPickupPending = false; this._rollerRollTime = 0; this._rollerSwimGap = 0; this._smoothStrafe = null; this._smoothFlankBias = 0; this._shapeYawOff = 0; this._shapeSweepDir = 1; this._shapeStepped = false; this._turfHighGroundDrop = false; this._trueStuckT = 0; this._wallEscapeT = 0; this._wallEscapeYaw = 0; this._lastStepX = NaN; this._lastStepZ = NaN; this._prevTrackNode = null; this._pathMode = null; this._steerDirX = 0; this._steerDirZ = 0; this._refillElapsed = 0; this._puddleAttempts = 0; this._puddleLastShotT = -9; this._puddleT = -9; this._puddleHold = 0; this._turfHoldKid = false; this._sprinklerRecoverT = 0; this._rankedSafePrevFire = false; this._rankedZoneScanT = -9; this._rankedZoneTargetYaw = NaN; this._rankedZoneMoveX = 0; this._rankedZoneMoveZ = 0; this._dualiesTurretHoldT = 0; this._dualiesChainCd = 0; if (this._turfMultiCache) this._turfMultiCache.epoch = -1;\n',
    'bot turf paint reset state'
  );

  // 1b. Wire combat approach path-painting ("道作り") & retreat foot-clearing ("足元塗り")
  code = replaceOnce(
    code,
    "        // out of range with own ink underfoot: swim in (fast, hard to hit) instead of walking\n" +
    "        if (!it.fire && !a.weaponRunner.charging && dist > range * 1.15 && a.groundTeam === 1) it.squid = true;",
    "        // out of range with own ink underfoot: swim in (fast, hard to hit) instead of walking\n" +
    "        if (!it.fire && !a.weaponRunner.charging && !this._brushHoldKid && dist > range * 1.15 && a.groundTeam === 1) it.squid = true;\n" +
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
    "      const _midX = a.pos.x + Math.sin(_basePaintYaw) * _midP.dMid;\n" +
    "      const _midZ = a.pos.z + Math.cos(_basePaintYaw) * _midP.dMid;\n" +
    "      const _midY = _midP.useGroundY ? botResolveProbeGroundY(G, _midX, _midZ, a.pos.y) : a.pos.y;\n" +
    "      const aheadStats = this._observePaintRegion('turf', _midX, _midY, _midZ, _midP.rMid);\n" +
    "      const _rawNeedPaint = aheadStats.n === 0 || aheadStats.own < 0.75;\n" +
    "      const _needPaint = botEvaluateTurfPaint(this, G, a, move, wantMove, _basePaintYaw, aheadStats, inkFrac);\n" +
    "      const _turfAim = botStabilizeTurfAim(this, G, a, family, _basePaintYaw, wantYaw, wantPitch);\n" +
    "      wantYaw = _turfAim.yaw; wantPitch = _turfAim.pitch;\n" +
    "      const _pitchReady = botTurfPitchReady(this, a, _rawFam, wantPitch);\n" +
    "      this._turfPaintNeedPaint = _needPaint; this._turfPaintPitchReady = _pitchReady;\n" +
    "      const needPaint = _needPaint && _pitchReady;\n" +
    "      this._turfPaintValidated = needPaint;",
    'bot turf multi-point paint and aim stabilization'
  );

  // 3. Wire strafe painting ("カニ歩き塗り"), roller flick-roll combo, stringer wide-fan release, and buzzer-beater sub throw
  code = replaceOnce(
    code,
    '      // travel as a squid through own ink when not painting\n' +
    '      if (!it.fire && this._pathRemaining() > 5 && a.groundTeam === 1) it.squid = true;',
    '      const _mechOpts = this._mechOpts || (this._mechOpts = { currentWantYaw: 0, currentWantPitch: 0, playerPhysics: PLAYER });\n' +
    '      _mechOpts.currentWantYaw = wantYaw; _mechOpts.currentWantPitch = wantPitch;\n' +
    '      const _mechAim = botApplyTurfPaintMechanics(this, G, a, dt, move, wantMove, _basePaintYaw, inkFrac, _mechOpts);\n' +
    '      if (_mechAim) { if (Number.isFinite(_mechAim.wantYaw)) wantYaw = _mechAim.wantYaw; if (Number.isFinite(_mechAim.wantPitch)) wantPitch = _mechAim.wantPitch; }\n' +
    '      // travel as a squid through own ink when not painting\n' +
    '      botApplyTurfTransit(this, a, _rawFam);',
    'bot turf paint mechanics hook'
  );

  // 4. Wire territorial, ally-deconfliction, and 3-phase strategy scoring into _pickPaintGoal
  code = replaceOnce(
    code,
    '      let score = (st.empty + st.enemy * 1.25) * 12 - d * 0.18 + clamp(progress, 0, 0.8) * 4 + Math.random() * 2.5;',
    '      let score = botScorePaintCandidate(this, G, a, n, d, progress, st, (st.empty + st.enemy * 1.25) * 12 - d * 0.18 + clamp(progress, 0, 0.8) * 4 + Math.random() * 2.5);',
    'bot turf goal candidate scoring'
  );

  // Dualies combat dodge-roll, turret maintenance/exit, and reactive chain roll
  // (preserves #2143 dualiesRollAvailable runner budget and LOCK_NO_MOVE_SMOOTHING snap).
  code = replaceOnce(
    code,
    "          const wr = a.weaponRunner;\n" +
    "          if (it.fire && this.dodgeCd <= 0 && a.grounded && !wr.dodge && wr.rollsLeft > 0 && (a.lastDamage < 0.3 || dist < 5.5) && Math.random() < 0.08 * dt * 60) {\n" +
    "            const side = Math.random() < 0.5 ? -1 : 1;\n" +
    "            if (!this._nearWater(a, 3.2)) { move.set(-nz * side, 0, nx * side); it.jump = true; this.dodgeCd = 1.4 + Math.random() * 1.6; }\n" +
    "          }",
    "          botApplyDualiesCombat(this, G, a, dt, move, it, dx, dz, dist, range, enemyVisible, inkFrac);",
    "bot dualies combat slide turret and chain roll"
  );

  // 5. Clear refill puddle timer/hold on death so respawn never inherits stale pitch-gate state
  code = replaceOnce(
    code,
    '    if (!a.alive) { this._paintObservation = null; it.move.set(0, 0, 0); it.fire = it.squid = it.sub = it.jump = it.special = false; this.path = null; this.target = null; this.hasLastSeen = false; this._wasDead = true; this.mvMag = 0; return; }',
    '    if (!a.alive) { this._paintObservation = null; this.mode = "paint"; this.refillUntil = 0; this.retreatT = 0; this._refillElapsed = 0; this._puddleAttempts = 0; this._puddleLastShotT = -9; this._trueStuckT = 0; this._wallEscapeT = 0; this._dualiesTurretHoldT = 0; this._dualiesChainCd = 0; this._dualiesRollStartT = -9; this._puddleT = -9; this._puddleHold = 0; it.move.set(0, 0, 0); it.fire = it.squid = it.sub = it.jump = it.special = false; this.path = null; this.target = null; this.hasLastSeen = false; this._wasDead = true; this.mvMag = 0; return; }',
    'bot turf refill puddle clear on death'
  );

  // 5b. Guard BotBrain.update during s3.squidSpawn (mirrors a.superJumpState guard)
  code = replaceOnce(
    code,
    '    if (a.superJumpState) { this._paintObservation = null; it.move.set(0, 0, 0); it.fire = it.squid = it.sub = it.jump = it.special = false; this.mvMag = 0; return; }',
    '    if (a.superJumpState || a.s3?.squidSpawn) { this._paintObservation = null; it.move.set(0, 0, 0); it.fire = it.squid = it.sub = it.jump = it.special = false; this.mvMag = 0; return; }',
    'bot squidSpawn update guard'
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
    "      wantPitch = botApplyRefillPuddle(this, G, a, dt, family, inkFrac, wantPitch, move);\n" +
    "    }",
    'bot turf refill puddle control'
  );

  // 6a. Boss refill: never force squid form off own ink (matches Turf/Ranked RC-3)
  code = replaceOnce(
    code,
    "    if (this.mode === 'refill') {\n" +
    "      const onOwnInk = a.groundTeam === 1;\n" +
    "      const remaining = onOwnInk ? 0 : this._pathRemaining();\n" +
    "      it.squid = onOwnInk || remaining > 2;\n",
    "    if (this.mode === 'refill') {\n" +
    "      const onOwnInk = a.groundTeam === 1;\n" +
    "      const remaining = onOwnInk ? 0 : this._pathRemaining();\n" +
    "      it.squid = onOwnInk;\n",
    'boss refill no dry/enemy squid'
  );

  // 6b. Weapon-calibrated refill entry/exit + immediate stale path clear (RC-3/RC-4)
  code = replaceOnce(
    code,
    "    if (this.mode !== 'refill' && this.mode !== 'retreat' && inkFrac < 0.12 && !(this.target && this.seeTimer > 0 && family !== 'roller' && inkFrac > 0.05)) {\n" +
    "      this.mode = 'refill'; this.refillUntil = 0.85 + Math.random() * 0.1;\n" +
    "    }\n" +
    "    if (this.mode === 'refill' && inkFrac >= this.refillUntil) { this.mode = 'paint'; this.goalTimer = 0; this.repath = 0; }",
    "    const _refTh = botRefillThresholds(w, botRawWeaponFamily(w, family));\n" +
    "    const _rollerSwingInk = w?.catalogRecord?.parameters?.WeaponWideSwingParam?.InkConsume;\n" +
    "    const _rollerMinInk = Number.isFinite(_rollerSwingInk) && _rollerSwingInk > 0 ? Math.max(_rollerSwingInk, 0.05) : 0.085;\n" +
    "    const _allowCombatLowInk = family !== 'roller' ? inkFrac > 0.05 : ((w?.brush || w?.catalogRecord?.family === 'brush') ? inkFrac > 0.05 : inkFrac > _rollerMinInk);\n" +
    "    const _pendingFamily = w?.catalogRecord?.family;\n" +
    "    if (this.mode !== 'refill' && this.mode !== 'retreat' && inkFrac < _refTh.enterFrac && !(this.target && this.seeTimer > 0 && _allowCombatLowInk) && !(a.weaponRunner?.catalogState?.rounds > 0) && !a.weaponRunner?.charging && !((_pendingFamily === 'splatana' || _pendingFamily === 'stringer' || _pendingFamily === 'roller' || _pendingFamily === 'brush') && a.weaponRunner?.catalogState?.pending)) {\n" +
    "      this.mode = 'refill'; this.refillUntil = _refTh.exitMin + Math.random() * _refTh.exitSpan;\n" +
    "      this.path = null; this.repath = 0; this._refillElapsed = 0; this._refillProgressPath = null; this._refillProgressRemaining = undefined; this._puddleAttempts = 0; this._puddleLastShotT = -9;\n" +
    "    }\n" +
    "    if (this.mode === 'refill' && inkFrac >= this.refillUntil) {\n" +
    "      this.mode = 'paint'; this.path = null; this.goalTimer = 0; this._refillElapsed = 0; this._puddleAttempts = 0;\n" +
    "    }",
    'bot turf calibrated refill entry/exit'
  );

  // 6c. Hold own-ink submersion during refill instead of repathing onto dry ground every 1.2s (RC-1)
  code = replaceOnce(
    code,
    "    } else if (this.mode === 'refill') {\n" +
    "      if (this.repath <= 0) this._pickRefill();",
    "    } else if (this.mode === 'refill') {\n" +
    "      if (a.groundTeam === 1 && !a.ground?.grate && a.grounded) { this.path = null; }\n" +
    "      else if (this.repath <= 0) this._pickRefill();",
    'bot turf refill hold on own ink'
  );

  // 6d. Guard _pickRefill() against water/arena-edge slip-offs (RC-2b)
  code = replaceOnce(
    code,
    "      _v.set(a.pos.x + Math.cos(ang) * r, a.pos.y, a.pos.z + Math.sin(ang) * r);\n" +
    "      const st = G.paint.regionStats(_v.x, _v.y, _v.z, 1.2, a.team, _stats);\n" +
    "      if (st.n && st.own > 0.6 && r < bd) { bd = r; bestP = (this._bestGoalPosition || (this._bestGoalPosition = new THREE.Vector3())).copy(_v); }",
    "      _v.set(a.pos.x + Math.cos(ang) * r, a.pos.y, a.pos.z + Math.sin(ang) * r);\n" +
    "      if (this._wet(_v.x, _v.z, _v.y) || this._wet(_v.x + 1.8, _v.z, _v.y) || this._wet(_v.x - 1.8, _v.z, _v.y) || this._wet(_v.x, _v.z + 1.8, _v.y) || this._wet(_v.x, _v.z - 1.8, _v.y)) continue;\n" +
    "      const _mst = r > 2.5 ? G.paint.regionStats((a.pos.x + _v.x) * 0.5, a.pos.y, (a.pos.z + _v.z) * 0.5, 1.1, a.team, _stats) : null;\n" +
    "      const _effR = r + (_mst && _mst.n > 0 && _mst.enemy > 0.45 && _mst.own < 0.2 ? 12 : 0);\n" +
    "      const st = G.paint.regionStats(_v.x, _v.y, _v.z, 1.2, a.team, _stats);\n" +
    "      if (st.n && st.own > 0.6 && _effR < bd) { bd = _effR; bestP = (this._bestGoalPosition || (this._bestGoalPosition = new THREE.Vector3())).copy(_v); }",
    'bot turf refill safe edge filter'
  );


  // 7. Wire Look-Ahead waypoint consumption, real-displacement noProg, and conditional wall-slide into _steer()
  code = replaceOnce(
    code,
    '    // progress tracking toward the current waypoint (used by the stuck recovery)\n' +
    '    if (hd < this.bestD - 0.2) { this.bestD = hd; this.noProg = 0; } else this.noProg += dt;\n' +
    '    return out;',
    '    // progress tracking toward the current waypoint + look-ahead consumption & wall-slide\n' +
    '    return botAdvancePathAndTrackProgress(this, G, a, dt, out, ti, hd);',
    'bot turf look-ahead progress and wall-slide'
  );

  code = replaceOnce(code, '    // ---------------- smooth the move command:', '    botValidateFlankShot(this, G, a);\n    // ---------------- smooth the move command:', 'validate final side shot ray');
  // 8. Wire 2-mode critically-damped aim spring + smooth reversal slew + ledge-only stuck jump in _tail()
  code = replaceOnce(
    code,
    '    const om = fighting ? (this.diff.aimOmega ?? 13) : 8;\n' +
    '    const maxRate = fighting ? (this.diff.aimTurn ?? 10) : 6;',
    '    const _highResp = fighting || a.lastDamage < 0.35 || this._footPaint || (this._wallEscapeT || 0) > 0;\n' +
    '    const om = fighting ? (this.diff.aimOmega ?? 13) : _highResp ? 11.5 : 7.5;\n' +
    '    const maxRate = fighting ? (this.diff.aimTurn ?? 10) : _highResp ? 9.0 : 5.2;',
    'bot turf 2-mode aim spring'
  );
  code = replaceOnce(
    code,
    '    wantPitch = clamp(wantPitch, -1.1, 1.0);',
    '    if (!fighting) wantPitch = botClimbSlopePitch(this, G, a, wantYaw, wantPitch, move);\n    wantPitch = clamp(wantPitch, -1.1, 1.0);',
    'bot climb and uphill slope upward pitch'
  );

  // The frame a Dualies slide is issued, the runner reads intent.move as the
  // roll direction: snap heading and magnitude for that one frame only.
  code = replaceOnce(
    code,
    '    const ml = Math.min(1, move.length());\n' +
    '    if (ml > 0.01) {\n' +
    '      const des = Math.atan2(move.x, move.z);\n' +
    '      const d = angleDiff(this.mvYaw, des);\n' +
    '      if (this.mvMag < 0.05) this.mvYaw = des;\n',
    '    const ml = Math.min(1, move.length());\n' +
    '    const _slideSnap = hasCombatLock(this, LOCK_NO_MOVE_SMOOTHING);\n' +
    '    if (ml > 0.01) {\n' +
    '      const des = Math.atan2(move.x, move.z);\n' +
    '      const d = angleDiff(this.mvYaw, des);\n' +
    '      if (this.mvMag < 0.05 || _slideSnap) this.mvYaw = des;\n',
    'bot dualies slide heading snap'
  );
  code = replaceOnce(
    code,
    '    this.mvMag += (ml - this.mvMag) * (1 - Math.exp(-14 * dt));\n',
    '    if (Number.isFinite(this._dryRefillBrakeAt) && this._dryRefillBrakeAt === this.t && !it.jump && !this._needJump) this.mvMag = 0;\n' +
    '    else if (_slideSnap) this.mvMag = ml; else this.mvMag += (ml - this.mvMag) * (1 - Math.exp(-14 * dt));\n',
    'bot dualies slide magnitude snap'
  );

  code = replaceOnce(
    code,
    '      else if (Math.abs(d) > 2.1) { this.mvYaw = des; this.mvMag *= 0.35; }      // reversal: let the body plant and reverse',
    '      else if (Math.abs(d) > 2.1) { this.mvYaw += clamp(d, -16 * dt, 16 * dt); this.mvMag *= Math.max(0.55, 1 - 4 * dt); } // smooth reversal slew',
    'bot turf smooth reversal slew'
  );

  code = replaceOnce(
    code,
    '    this.path = p; this.pi = Math.min(1, p.length - 1); this.goal = g; this.bestD = Infinity; this.noProg = 0;',
    '    const _prevWp = Array.isArray(this.path) && this.pi < this.path.length ? this.path[this.pi] : -1;\n' +
    '    const _newPi = Math.min(1, p.length - 1);\n' +
    '    const _sameStep = _prevWp >= 0 && p[_newPi] === _prevWp && this._pathMode === this.mode && (g === this.goal || this.mode === \'fight\' || this.mode === \'retreat\');\n' +
    '    this.path = p; this.pi = _newPi; this.goal = g; this._pathMode = this.mode;\n' +
    '    if (!_sameStep) { this.bestD = Infinity; this.noProg = 0; this._trueStuckT = 0; }',
    'bot pathTo preserve stall progress on same-obstacle repath'
  );

  code = replaceOnce(
    code,
    '    const trying = this.path && wantMove && !(family === \'charger\' && a.weaponRunner.charging);\n    if (!trying) this.noProg = 0;',
    '    const _steerX = this._steerDirX || 0, _steerZ = this._steerDirZ || 0;\n' +
    '    const _pathAligned = this.mode !== \'fight\' || (_steerX * _steerX + _steerZ * _steerZ <= 0.01) || (move.x * _steerX + move.z * _steerZ) > 0.25 * ml;\n' +
    '    const trying = this.path && ml > 0.01 && _pathAligned && !(family === \'charger\' && a.weaponRunner.charging);\n' +
    '    if (!trying) { this.noProg = 0; this._trueStuckT = 0; }',
    'bot tail trying respects intentional stops and combat overrides'
  );

  code = replaceOnce(
    code,
    '    if (this.noProg > 0.7 && this.jumpCd <= 0 && a.grounded && !this._nearWater(a, 1.2)) { it.jump = true; this.jumpCd = 1.0; }',
    '    const _jNode = this.path && this.pi < this.path.length ? G.nav?.nodes?.[this.path[this.pi]] : null;\n' +
    '    const _isLedge = !!(_jNode && _jNode.y - a.pos.y > 0.30);\n' +
    '    if (((_isLedge && this.noProg > 0.7) || this.noProg > 1.35) && this.jumpCd <= 0 && a.grounded && !this._nearWater(a, 1.2)) { it.jump = true; this.jumpCd = 1.0; }',
    'bot turf ledge-only stuck jump'
  );



  // Recheck after the real tail adds navigation and stuck-recovery jumps.
  code = replaceOnce(code,
    '    if (this._needJump && this.jumpCd <= 0 && a.grounded) { it.jump = true; this.jumpCd = 0.6; this._needJump = false; }',
    '    if (this._needJump && this.jumpCd <= 0 && a.grounded) { it.jump = true; this.jumpCd = 0.6; this._needJump = false; }\n    if (this._dryRefillFlickAt === this.t && it.jump) it.fire = false;',
    'dry refill horizontal flick yields to path jump');

  // 8b. Guard foot-clearing against refill, committed weapon states, subs, and brush/roller stalls
  code = replaceOnce(
    code,
    "    this._footPaintCooldown = Math.max(0, this._footPaintCooldown - dt);\n" +
    "    this._footPaint = false;\n" +
    "    const subCommitted = !!(it.sub || this._bombAim || this._releaseBomb || this._coverBomb || a.weaponRunner?.aimingSub || a.weaponRunner?.s3SubReady?.pending);\n" +
    "    const canClearFeet = a.grounded && a.groundTeam === 2 && this.mode !== 'retreat' && !enemyVisible && !a.specialActive &&\n" +
    "      !a.superJumpState && !a.s3?.squidSpawn && !a.climbing && !subCommitted && inkFrac > 0.18;\n" +
    "    if (!canClearFeet) this._footPaintTime = 0;\n" +
    "    else if (this._footPaintCooldown <= 0) {\n" +
    "      this._footPaintTime += dt;\n" +
    "      if (this._footPaintTime > 1.5) { this._footPaintTime = 0; this._footPaintCooldown = 2; }\n" +
    "      else {\n" +
    "        this._footPaint = true;\n" +
    "        wantPitch = -0.42; wantYaw = wantMove ? Math.atan2(move.x, move.z) : a.yaw;\n" +
    "        it.squid = false; it.sub = false; it.special = false;\n" +
    "        const runner = a.weaponRunner, aimedDown = this.aimPitch < -0.25;\n" +
    "        if (!aimedDown) it.fire = !!runner.charging;\n" +
    "        else if (family === 'splatling') it.fire = !runner.streaming && !(runner.charging && runner.charge >= 0.45);\n" +
    "        else if (family === 'charger' || family === 'stringer' || family === 'splatana')\n" +
    "          it.fire = runner.charging ? false : botReadyPress(a);\n" +
    "        else if (family === 'roller') it.fire = wantMove ? true : botReadyPress(a);\n" +
    "        else it.fire = !brella || botReadyPress(a);\n" +
    "      }\n" +
    "    }",
    "    {\n" +
    "      const _fpAim = botApplyFootPaint(this, a, it, dt, family, brella, inkFrac, enemyVisible, move, wantMove, wantYaw, wantPitch, botReadyPress);\n" +
    "      if (_fpAim) {\n" +
    "        wantYaw = _fpAim.wantYaw; wantPitch = _fpAim.wantPitch;\n" +
    "      }\n" +
    "    }",
    'bot foot-paint refill and weapon-state guard'
  );

  // 9. Record paint goals in ring buffer to prevent 2-goal ping-pong
  code = replaceOnce(
    code,
    '      if (this._pathTo(n, 0.3, choice.id)) return;',
    '      if (this._pathTo(n, 0.3, choice.id)) { botRecordPaintGoal(this, G, n); return; }',
    'bot turf recent goal ring buffer'
  );

  return withBotCombatLocksImport(IMPORT + code);
}

// Attach the bot-only pre-payment forecast to the reviewed native sources.
export function adaptBotFlankEmission(rel, code, replaceOnce) {
  if (rel === 'src/game/weapons.js') {
    // Existing weapons fidelity adapter already installs advanceInkFrame and INK_LENGTH_SCALE.
    code = replaceOnce(code, "const _chargerPlanar = new THREE.Vector3();", "const _chargerPlanar = new THREE.Vector3();\nconst _flankPreview = {pos:new THREE.Vector3(),vel:new THREE.Vector3(),inkFrame:0,inkPhase:0,age:0};\nconst _flankPrev = new THREE.Vector3(), _flankDir = new THREE.Vector3();\nconst _flankHit = new Hit();", 'flank prediction scratch');
    code = replaceOnce(code, "  fireShooter(a, w, spreadDeg) {", `  // AI-only nominal head forecast. Same current muzzle, correction, fixed-tick
  // integrator and terrain collision as the emitted shot. No random numbers,
  // ink payment, target-actor reads, projectiles or presentation side effects.
  botFlankHeadSupported(a) { return !!profileFor(a.weapon); }
  botFlankHeadClear(a, distance, rejectedProbe) {
    const w=a.weapon, runner=a.weaponRunner;
    if (!Number.isFinite(distance) || distance<=0 || !w) return false;
    const dualies=w.kind==='dualies'||w.catalogRecord?.family==='dualies';
    const profile=profileFor(w), charge=(runner?.charge||0)*(w.chargeTime||0);
    // The additional optional side shot is admitted only for an exact source
    // InkFlight profile. Other catalog ballistic families retain baseline paint.
    if (!profile) return false;
    const speed=launchSpeed(profile,charge);
    if (!(speed>0)) return false;
    const p=_flankPreview, minFloorDistance=Math.max(0,distance-2.2);
    if(rejectedProbe) Object.assign(rejectedProbe,{physics:G.physics,weapon:w,distance,yaw:a.aimYaw,pitch:a.aimPitch,ox:a.pos.x,oy:a.pos.y,oz:a.pos.z});
    // Check both hands: the runner may emit several alternating rounds in a tick.
    for(let hand=0;hand<(dualies?2:1);hand++){
      const m=dualies?this._muzzleHand(a,hand,p.pos):this._muzzle(a,p.pos);
      const target=dualies?fidelityDualiesAimTarget(this,a,m,hand):a.aimPoint;
      const dir=this._aimFrom(a,m,_flankDir,target);
      const plan=dualies?fidelityDualiesLaunchPlan(this,a,w,m,target,dir):null;
      if(!plan) correctInkAim(profile,m,dir,target,speed,Math.min(w.range,referenceReach(profile,charge)));
      p.vel.copy(dir).multiplyScalar(plan?.speed??speed);p.inkFrame=p.inkPhase=p.age=0;
      let reached=false;
      for(let i=0;i<180;i++){
        _flankPrev.copy(p.pos);
        advanceInkFrame(p,profile);
        const hit=this.inkFlight.world(_flankPrev,p.pos,profile.collision.field*INK_LENGTH_SCALE,_flankHit);
        if(hit.hit){
          // Landing on walkable floor in the sampled patch is desirable;
          // an intervening wall or early floor landing is not.
          reached=hit.normal.y>.65&&Math.hypot(hit.point.x-a.pos.x,hit.point.z-a.pos.z)>=minFloorDistance;
          if(!reached&&rejectedProbe){
            // Retain only the failed terrain segment, not the humanoid pose.
            // Pad along its direction so tiny pose changes at a wall do not
            // make a continuous obstacle appear open.
            const segX=p.pos.x-_flankPrev.x,segY=p.pos.y-_flankPrev.y,segZ=p.pos.z-_flankPrev.z;
            const pad=.35/Math.max(1e-6,Math.hypot(segX,segY,segZ));
            rejectedProbe.from=[_flankPrev.x-a.pos.x-segX*pad,_flankPrev.y-a.pos.y-segY*pad,_flankPrev.z-a.pos.z-segZ*pad];
            rejectedProbe.to=[p.pos.x-a.pos.x+segX*pad,p.pos.y-a.pos.y+segY*pad,p.pos.z-a.pos.z+segZ*pad];
            rejectedProbe.radius=profile.collision.field*INK_LENGTH_SCALE;
          }
          break;
        }
        if(Math.hypot(p.pos.x-a.pos.x,p.pos.z-a.pos.z)>=distance){reached=true;break;}
        if(p.pos.y<PLAYER.waterY-1.8)break;
      }
      if(!reached)return false;
    }
    return true;
  }

  // A translated/rotated rejected segment is a cheap conservative retry
  // hint even when the Character has no humanoid muzzle. Actual admission
  // still uses botFlankHeadClear after emergence and before spending ink.
  botFlankRetryStillBlocked(a,distance,yaw,pitch,probe){
    if(!probe||probe.physics!==G.physics||probe.weapon!==a.weapon||probe.distance!==distance)return false;
    const angle=yaw-probe.yaw;
    const delta=Math.atan2(Math.sin(angle),Math.cos(angle));
    const nextPitch=pitch??probe.pitch, pitchDelta=nextPitch-probe.pitch;
    if(!Number.isFinite(delta)||!Number.isFinite(pitchDelta)||Math.abs(delta)>.25||
       Math.abs(pitchDelta)>.18||Math.abs(a.pos.y-probe.oy)>.4)return false;
    if(!probe.from||!probe.to)return Math.hypot(a.pos.x-probe.ox,a.pos.z-probe.oz)<4;
    const c=Math.cos(delta),s=Math.sin(delta);
    const forwardX=Math.sin(probe.yaw),forwardZ=Math.cos(probe.yaw);
    // Estimate the vertical displacement at each old segment endpoint from
    // the change in aim slope. This is only a retry hint, not a new ballistic
    // forecast: a cleared segment permits emergence, never ink payment.
    const slopeDelta=Math.tan(nextPitch)-Math.tan(probe.pitch);
    if(!Number.isFinite(slopeDelta))return false;
    const set=(out,v)=>out.set(a.pos.x+v[0]*c+v[2]*s,
      a.pos.y+v[1]+(v[0]*forwardX+v[2]*forwardZ)*slopeDelta,a.pos.z+v[2]*c-v[0]*s);
    set(_flankPrev,probe.from);set(_flankDir,probe.to);
    return this.inkFlight.world(_flankPrev,_flankDir,probe.radius,_flankHit).hit;
  }

  fireShooter(a, w, spreadDeg) {`, 'flank projectile forecast');
  } else if (rel === 'src/game/actor.js') {
    code = replaceOnce(code, "    this.weaponRunner.update(dt, { fire, firePressed: pressed, sub: intent.sub && !isSquid, subReleased: subReleased && !isSquid });", "    // Only opportunistic side-paint inputs are subject to this pre-payment gate.\n    // Movement and aim are now final for this tick, including actual muzzle pose.\n    const flankBot = !this.remote && this.bot?.a === this ? this.bot : null;\n    const currentFlankDistance = intent.fire && flankBot && Number.isFinite(flankBot._turfFlankEmitT) &&\n        flankBot._turfFlankEmitT === flankBot.t && flankBot.mode === 'paint' ? flankBot._turfFlankDistance : null;\n    const flankDistance = intent.fire ? currentFlankDistance : this._s3FlankBufferedDistance;\n    const rejectedProbe = fire && Number.isFinite(currentFlankDistance) ? {} : undefined;\n    if (fire && Number.isFinite(flankDistance) &&\n        (currentFlankDistance !== flankDistance || G.projectiles.botFlankHeadClear?.(this, flankDistance, rejectedProbe) === false)) {\n      if (flankBot && Number.isFinite(currentFlankDistance)) {\n        flankBot._turfFlankRetryAt = flankBot.t + 1.5;\n        flankBot._turfFlankRetryProbe = rejectedProbe;\n        flankBot._turfFlankPopoutUntil = -Infinity;\n        if (this.groundTeam === 1 && !intent.sub && !intent.special && !intent.jump) {\n          intent.squid = true;\n          if (this._s3BotForm) { this._s3BotForm.squid = true; this._s3BotForm.t = 0; }\n        }\n      }\n      fire = pressed = intent.fire = false;\n      this.fireBuffer = 0;\n    }\n    // A successful current-tag admission consumes the pop-out marker.\n    // Later blocked previews are not a failed emergence of this shot.\n    if (fire && Number.isFinite(currentFlankDistance)) flankBot._turfFlankPopoutUntil = -Infinity;\n    this._s3FlankBufferedDistance = this.fireBuffer > 0 && Number.isFinite(flankDistance) ? flankDistance : null;\n    this.weaponRunner.s3InputFlankDistance = intent.fire ? currentFlankDistance : null;\n    this.weaponRunner.update(dt, { fire, firePressed: pressed, sub: intent.sub && !isSquid, subReleased: subReleased && !isSquid });", 'flank pre-payment gate');
  }
  return code;
}
