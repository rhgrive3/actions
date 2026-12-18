// Build-only adapter wiring Track B's unified cover/high-ground/zero-leak combat module
// into src/game/bots.js with minimal surgical hooks. Applied after adaptBotWeakWeaponCombat.
import { withBotCombatLocksImport } from './bot-combat-locks-adapter.mjs';

const IMPORT =
  "import { botCoverReset, botCoverUpdatePerception, botCoverTrackedTarget, botCoverSelectRetreat, botCoverPostCombat, botCoverPreTailClearance, botCoverTailFireGuard } from '../../patches/splatoon3/runtime/bot-cover-combat.mjs';\nimport { brakeTurfPaintChargeAtEnemyInk } from '../../patches/splatoon3/runtime/bot-ai-splatling.mjs';\n";

export function adaptBotCoverCombat(rel, code, replaceOnce) {
  if (rel !== 'src/game/bots.js') return code;
  if (code.includes(IMPORT)) throw new Error('INKWAVE bot cover combat: repeated bots.js transform');

  // 0. Reset cover combat state cleanly on BotBrain.prototype.reset()
  code = replaceOnce(
    code,
    '    this.retreatT = 0; this._firing = false;',
    '    this.retreatT = 0; this._firing = false; botCoverReset(this);',
    'bot cover reset hook'
  );

  // 1a. Track real BotBrain.prototype._perceive() executions so inter-perceive ticks never read hidden target.pos/vel/form,
  // while preserving legacy unit tests that stub b._perceive = () => {} and drive seeTimer directly.
  code = replaceOnce(
    code,
    '    this.react -= 0.2;\n  }\n',
    '    this._coverPerceiveSeq = ((this._coverPerceiveSeq | 0) + 1) | 0; this._coverPerceivedThisTick = true;\n    this.react -= 0.2;\n  }\n',
    'bot cover perceive sequence counter'
  );
  // A real perception pass already froze the winner in the public BotBrain.
  // Retain compatibility only for synthetic tests that never run _perceive.
  code = replaceOnce(
    code,
    '    if (!this.target) this.hasLastSeen = false;\n',
    '    if (this.target && this.seeTimer > 1 + 1e-9 && !(this._coverPerceiveSeq > 0)) {\n' +
    '      this.lastSeenPos.copy(this.target.pos); this.hasLastSeen = true; this._lastSeenForm = this.target.form;\n' +
    '    } else if (!this.target) { this.hasLastSeen = false; }\n' +
    '    botCoverUpdatePerception(this, G, a, dt);\n',
    'bot cover perception update'
  );

  // 2. Keep _wctx.enemyVisible aligned with bots.js (which already masks hidden targets via _trackedTarget())
  // so dedicated weapon AIs never split-brain with native charge/release during brief 0 < seeTimer <= 1 blinks.

  code = replaceOnce(code, '        const _weakAim = botWeakWeaponCombat(this, G, a, dt, move, _wctx);\n', '        this._coverShotReservation = null;\n        _wctx.deferSblastJump = true; _wctx.sblastJumpCd = 0;\n        const _weakAim = botWeakWeaponCombat(this, G, a, dt, move, _wctx);\n', 'cover shot reservation reset');

  // 3. Post-combat tactical hook (lob clearance, cover/peek-shoot-hide, cover-bomb, elevation clamp)
  code = replaceOnce(
    code,
    '        if (_weakAim) { wantYaw = _weakAim.wantYaw; wantPitch = _weakAim.wantPitch; }\n',
    '        if (_weakAim) { wantYaw = _weakAim.wantYaw; wantPitch = _weakAim.wantPitch; }\n' +
    '        const _covAim = botCoverPostCombat(this, G, a, dt, move, it, wantYaw, wantPitch, dist, range, Boolean(G.match?.ranked));\n' +
    '        if (_wctx.sblastJumpCd > 0 && it.fire) { it.jump = true; this._blasterAiState.combatJumpCd = _wctx.sblastJumpCd; }\n' +
    '        if (_covAim) { wantYaw = _covAim.wantYaw; wantPitch = _covAim.wantPitch; }\n',
    'bot cover post-combat hook'
  );
  code = replaceOnce(
    code,
    '        if (!it.fire && !a.weaponRunner.charging && !this._brushHoldKid && dist > range * 1.15 && a.groundTeam === 1) it.squid = true;\n',
    '        if (!it.fire && !it.sub && !this._coverBomb && !a.weaponRunner.charging && !a.weaponRunner.streaming && !a.weaponRunner.aimingSub && !(a.weaponRunner.catalogState?.rounds > 0) && !this._brushHoldKid && !hasCombatLock(this, LOCK_NO_AUTO_SQUID) && dist > range * 1.15 && a.groundTeam === 1) it.squid = true;\n',
    'bot cover out-of-range swim guard for cover bomb, loaded rounds and committed roller flicks'
  );

  // 3b. Allow Ranked mode to suppress native retreat cleanly without mutating this.diff
  code = replaceOnce(
    code,
    '    } else if (this.target && this.seeTimer > 0 && (',
    '    } else if (!this._rankedBlockNativeRetreat && this.target && this.seeTimer > 0 && (',
    'bot cover ranked native retreat block'
  );

  // 4. Retreat ink discipline: only hold squid during retreat when standing on own ink
  code = replaceOnce(
    code,
    '        // retreat: swim away through own ink, keep eyes on the threat\n        it.squid = true;\n',
    '        // retreat: swim away through own ink, keep eyes on the threat\n        it.squid = a.groundTeam === 1;\n        if (it.squid && !a.ground?.grate) { if (a.weaponRunner?.charging || a.weaponRunner?.streaming || (a.weaponRunner?.catalogState?.rounds > 0 && a.weaponRunner?.catalogState?.pressed === true)) a._s3BotChargeCancel = true; else a._s3BotFormIntentBypass = true; }\n',
    'bot cover retreat squid discipline'
  );

  // 5. Event-driven wall/low-lip clearance + final anti-jitter damping right before _tail in update()
  code = replaceOnce(
    code,
    '      }\n    }\n    this._tail(dt, move, wantYaw, wantPitch, aimDist, wantMove);\n  }\n',
    '      }\n    }\n    botCoverPreTailClearance(this, G, a, dt, move, it);\n    this._tail(dt, move, wantYaw, wantPitch, aimDist, wantMove);\n    brakeTurfPaintChargeAtEnemyInk(this, G, a, dt, PLAYER);\n    this._coverPerceivedThisTick = false;\n  }\n',
    'bot cover pre-tail clearance'
  );

  // 5b. Wake cover-holding retreat immediately on re-hit without waiting for repath timer
  code = replaceOnce(
    code,
    "    } else if (this.mode === 'retreat') {\n      if (this.repath <= 0) this._pickRetreat();",
    "    } else if (this.mode === 'retreat') {\n      if (this.repath <= 0 || (this._retreatHoldingCover && a.lastDamage < 0.35)) this._pickRetreat();",
    'bot cover retreat immediate re-hit wake'
  );

  // 6. Delegate _pickRetreat to zero-leak 8-sector real-groundHeight cover search
  code = replaceOnce(
    code,
    '  _pickRetreat() {\n    const a = this.a, t = this._trackedTarget();\n',
    '  _pickRetreat() {\n    const a = this.a;\n    if (botCoverSelectRetreat(this, G, a)) return;\n    const t = this._trackedTarget();\n',
    'bot cover tactical retreat'
  );

  // 7. _trackedTarget: never read live hidden target.form; use frozen lastSeenForm + decayed velocity
  code = replaceOnce(
    code,
    "    g.pos.copy(this.lastSeenPos); g.vel.set(0, 0, 0); g.form = this._lastSeenForm === 'squid' ? 'human' : (this._lastSeenForm || 'kid');\n    return g;\n",
    '    return botCoverTrackedTarget(this, g);\n',
    'bot cover tracked target zero-leak'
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

  return withBotCombatLocksImport(IMPORT + code);
}
