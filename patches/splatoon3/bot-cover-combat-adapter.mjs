// Build-only adapter wiring Track B's unified cover/high-ground/zero-leak combat module
// into src/game/bots.js with minimal surgical hooks. Applied after adaptBotWeakWeaponCombat.

const IMPORT =
  "import { botCoverUpdatePerception, botCoverTrackedTarget, botCoverSelectRetreat, botCoverPostCombat, botCoverPreTailClearance, botCoverTailFireGuard, botCoverResetState, botCoverDetectCombatPaintIntent } from '../../patches/splatoon3/runtime/bot-cover-combat.mjs';\n";

export function adaptBotCoverCombat(rel, code, replaceOnce) {
  if (rel !== 'src/game/bots.js') return code;
  if (code.includes(IMPORT)) throw new Error('INKWAVE bot cover combat: repeated bots.js transform');

  // 0. Reset Track B cover/terrain timers on death even in standalone Turf War
  code = replaceOnce(
    code,
    'this.hasLastSeen = false; this._wasDead = true; this.mvMag = 0; return; }\n',
    'this.hasLastSeen = false; this._wasDead = true; this.mvMag = 0; botCoverResetState(this, false, true); return; }\n',
    'bot cover death reset'
  );
  // 1a. Track real BotBrain.prototype._perceive() executions so inter-perceive ticks never read hidden target.pos/vel/form,
  // while preserving legacy unit tests that stub b._perceive = () => {} and drive seeTimer directly.
  code = replaceOnce(
    code,
    '    this.react -= 0.2;\n  }\n',
    '    this._coverPerceiveSeq = ((this._coverPerceiveSeq | 0) + 1) | 0;\n    this.react -= 0.2;\n  }\n',
    'bot cover perceive sequence counter'
  );
  code = replaceOnce(
    code,
    '    if (this.target && this.seeTimer > 1 + 1e-9) { this.lastSeenPos.copy(this.target.pos); this.hasLastSeen = true; this._lastSeenForm = this.target.form; }\n',
    '    if (this.target && this.seeTimer > 1 + 1e-9) {\n' +
    '      if (!Number.isInteger(this._coverPerceiveSeq) || this._coverPerceiveSeq !== this._coverLastSyncedPerceiveSeq || this._coverLastSyncedTarget !== this.target) {\n' +
    '        this.lastSeenPos.copy(this.target.pos); this.hasLastSeen = true; this._lastSeenForm = this.target.form;\n' +
    '        this._coverLastSyncedPerceiveSeq = this._coverPerceiveSeq; this._coverLastSyncedTarget = this.target;\n' +
    '      }\n' +
    '    }\n',
    'bot cover perceive-gated lastSeenPos sync'
  );

  // 1. Update zero-leak perception snapshot + per-frame react decay right after lastSeenPos sync
  code = replaceOnce(
    code,
    '    else if (!this.target) this.hasLastSeen = false;\n',
    '    else if (!this.target) { this.hasLastSeen = false; this._coverLastSyncedTarget = null; }\n' +
    '    botCoverUpdatePerception(this, G, a, dt);\n',
    'bot cover perception update'
  );

  // 2. Tighten _wctx.enemyVisible for weak-weapon combat (owned here instead of bot-weak-weapon-combat-adapter.mjs)
  code = replaceOnce(
    code,
    '_wctx.enemyVisible = enemyVisible;',
    '_wctx.enemyVisible = enemyVisible && !this._targetHidden() && (!this._perception || this._perception.visible);',
    'bot cover weak-weapon enemyVisible guard'
  );

  code = replaceOnce(code, '        const _weakAim = botWeakWeaponCombat(this, G, a, dt, move, _wctx);\n', '        this._coverShotReservation = null;\n        const _weakAim = botWeakWeaponCombat(this, G, a, dt, move, _wctx);\n', 'cover shot reservation reset');

  // 3. Post-combat tactical hook (lob clearance, cover/peek-shoot-hide, cover-bomb, elevation clamp)
  code = replaceOnce(
    code,
    '        if (_weakAim) { wantYaw = _weakAim.wantYaw; wantPitch = _weakAim.wantPitch; }\n',
    '        if (_weakAim) { wantYaw = _weakAim.wantYaw; wantPitch = _weakAim.wantPitch; }\n' +
    '        const _covAim = botCoverPostCombat(this, G, a, dt, move, it, wantYaw, wantPitch, dist, range, Boolean(G.match?.ranked));\n' +
    '        if (_covAim) { wantYaw = _covAim.wantYaw; wantPitch = _covAim.wantPitch; }\n',
    'bot cover post-combat hook'
  );

  // 3b. Detect botApplyTurfCombatPaint floor/path/buzzer paint intent without touching bot-turf-paint.mjs (#2090/#2092)
  code = replaceOnce(
    code,
    '        wantPitch = botApplyTurfCombatPaint(this, G, a, dt, move, wantMove, wantYaw, wantPitch, dist, range, inkFrac);\n',
    '        const _preCpFire = Boolean(it.fire), _preCpPitch = wantPitch;\n' +
    '        wantPitch = botApplyTurfCombatPaint(this, G, a, dt, move, wantMove, wantYaw, wantPitch, dist, range, inkFrac);\n' +
    '        this._combatPaintIntent = botCoverDetectCombatPaintIntent(this, G, a, it, _preCpFire, _preCpPitch, wantPitch, dist, range, inkFrac);\n',
    'bot cover combat paint intent capture'
  );

  // 4. Retreat ink discipline: only hold squid during retreat when standing on own ink
  code = replaceOnce(
    code,
    '        // retreat: swim away through own ink, keep eyes on the threat\n        it.squid = true;\n',
    '        // retreat: swim away through own ink, keep eyes on the threat\n        it.squid = a.groundTeam === 1;\n',
    'bot cover retreat squid discipline'
  );

  // 5. Event-driven wall/low-lip clearance + final anti-jitter damping right before _tail in update()
  code = replaceOnce(
    code,
    '      }\n    }\n    this._tail(dt, move, wantYaw, wantPitch, aimDist, wantMove);\n  }\n',
    '      }\n    }\n    botCoverPreTailClearance(this, G, a, dt, move, it);\n    this._tail(dt, move, wantYaw, wantPitch, aimDist, wantMove);\n  }\n',
    'bot cover pre-tail clearance'
  );

  // 6. Delegate _pickRetreat to zero-leak 8-sector real-groundHeight cover search
  code = replaceOnce(
    code,
    '  _pickRetreat() {\n    const a = this.a, t = this._trackedTarget();\n',
    '  _pickRetreat() {\n    const a = this.a;\n    if (botCoverSelectRetreat(this, G, a)) return;\n    const t = (this._targetHidden() || (this.target && this.seeTimer <= 1 + 1e-9)) ? (this.hasLastSeen ? ((this._retreatTargetScratch || (this._retreatTargetScratch = { pos: null })).pos = this.lastSeenPos, this._retreatTargetScratch) : null) : this.target;\n',
    'bot cover tactical retreat'
  );

  // 7. _trackedTarget: never read live hidden target.form; use frozen lastSeenForm + decayed velocity
  code = replaceOnce(
    code,
    "    g.pos.copy(this.lastSeenPos); g.vel.set(0, 0, 0); g.form = this._lastSeenForm === 'squid' ? 'human' : (this._lastSeenForm || 'kid');\n    return g;\n",
    '    return botCoverTrackedTarget(this, g);\n',
    'bot cover tracked target zero-leak'
  );

  // 8. _perceive drop check: already zero-leak in bots.js (hasLastSeen && lastSeenPos > aw + 6 via lastSeenFar); no hook needed.
  // 9. _steer teammate separation: add o.team !== a.team check (eliminates 52% of blind pos leaks!)
  code = replaceOnce(
    code,
    '      if (o === a || !o.alive || Math.abs(o.pos.y - a.pos.y) > 1.2) continue;\n',
    '      if (o === a || !o.alive || o.team !== a.team || Math.abs(o.pos.y - a.pos.y) > 1.2) continue;\n',
    'bot cover steer teammate-only separation'
  );

  // 10. _tail special driver: mask hidden target to prevent blind live vel/pos/form leaks in specials
  code = replaceOnce(
    code,
    '    const specialControl = driveCanonicalBotSpecial(a, it, dt, this.target, {\n',
    '    const specialControl = driveCanonicalBotSpecial(a, it, dt, (this._targetHidden() || (this._perception && !this._perception.visible)) ? null : this.target, {\n',
    'bot cover special hidden-target mask'
  );

  // 12. Exact post-aim-spring & post-aimPoint live muzzle wall-clip guard in _tail()
  code = replaceOnce(
    code,
    '        if (Number.isFinite(dropY)) this._chargerDropGroundY = NaN;\n      }\n    }\n',
    '        if (Number.isFinite(dropY)) this._chargerDropGroundY = NaN;\n      }\n    }\n    botCoverTailFireGuard(this, G, a, it, aimDist, dt);\n',
    'bot cover tail live muzzle wall-clip guard'
  );

  return IMPORT + code;
}
