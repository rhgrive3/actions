// Bot combat quality (runtime/bot-combat-quality.mjs). Applied after the other
// bots.js passes; every anchor is the final composed text.
const IMPORT = "import { botNoteSighting, botTickAlert, botAlertPitch, botClearShot, botBlasterAimPoint, botFireReach, botStrafePlan, botCoverBomb, botTryQuickSub, botUtilitySub, botSubHoldStep, botSubAimPitch } from '../../patches/splatoon3/runtime/bot-combat-quality.mjs';\n";
export function adaptBotCombatQuality(rel, code, replaceOnce) {
  if (rel === 'src/game/weapons.js') {
    // This is the single paid dispatch for thrown AND placed subs. No
    // arbitration or input changes in the player/WeaponRunner path.
    return replaceOnce(code, '        G.projectiles.throwBomb(a);',
      '        G.projectiles.throwBomb(a);\n        if (a.bot?._quickSubDelay > 0 && a.bot.a === a && !a.remote) { a.bot.bombCd = a.bot._quickSubDelay; a.bot._quickSubDelay = 0; }',
      'bot quick sub cooldown on paid dispatch');
  }
  if (rel !== 'src/game/bots.js') return code;
  code = replaceOnce(code, '    this.bombCd = 3 + Math.random() * 4;',
    '    this.bombCd = 3 + Math.random() * 4; this._quickSubDelay = 0; this._bombAim = this._releaseBomb = false;',
    'bot quick sub reset');
  const lifecycle = '    if (!a.alive || a.superJumpState || !G.match?.playing()) resetBotSpecialMemory(a);';
  code = replaceOnce(code, lifecycle, lifecycle + `
    if (this._quickSubDelay && (!a.alive || a.superJumpState || !G.match?.playing() ||
        (!a.weaponRunner.aimingSub && !a.weaponRunner.s3SubReady))) {
      this._quickSubDelay = 0;
      this._bombAim = this._releaseBomb = false;
    }`, 'bot discard rejected quick sub without cooldown');
  // The kit-rescue pass owns the remaining attack-sub eligibility and
  // frame-scaled chance. Insert the pending gate at the fight branch's
  // stable cooldown prefix without replacing either of those conditions.
  code = replaceOnce(code, '\n          if (this.bombCd <= 0 && ',
    '\n          if (this.bombCd <= 0 && !this._quickSubDelay && ', 'bot fight quick sub in flight');
  code = replaceOnce(code, 'this.bombCd <= 0 && !T.crab',
    'this.bombCd <= 0 && !this._quickSubDelay && !T.crab', 'bot boss quick sub in flight');
  code = replaceOnce(code,
    '            it.sub = true; this.bombCd = 5 + Math.random() * 6;\n            this._bombAim = true;',
    '            botTryQuickSub(this, G, 5 + Math.random() * 6);', 'bot fight quick sub');
  code = replaceOnce(code,
    'it.sub = true; this.bombCd = 6 + Math.random() * 6; this._bombAim = true;',
    'botTryQuickSub(this, G, 6 + Math.random() * 6);', 'bot boss quick sub');
  if (code.includes(IMPORT)) throw new Error('INKWAVE bot combat quality: repeated bots.js transform');
  code = replaceOnce(code, '    this.acqT += dt; this.t += dt;\n',
    '    this.acqT += dt; this.t += dt;\n    botTickAlert(this, dt);\n', 'bot alert clock');
  // _perceive itself stays native (other tests extract it); the sighting is
  // read right after the perception tick.
  code = replaceOnce(code, '      this._perceive();\n    }\n',
    '      this._perceive();\n      if (this.target && this.seeTimer >= 1.2 - 1e-9) botNoteSighting(this, this.target, G.time);\n    }\n', 'bot sighting record');
  code = replaceOnce(code,
    "      _v.set(t.pos.x + t.vel.x * lead, t.pos.y + (t.smoothY || 0) + (t.form === 'squid' ? 0.3 : 0.85), t.pos.z + t.vel.z * lead);\n",
    "      _v.set(t.pos.x + t.vel.x * lead, t.pos.y + (t.smoothY || 0) + (t.form === 'squid' ? 0.3 : 0.85), t.pos.z + t.vel.z * lead);\n      botBlasterAimPoint(family, t, dist, range, _v);\n",
    'bot Blaster ground-burst aim');
  code = replaceOnce(code,
    '        if (this.strafeT <= 0) { this.strafeT = 0.6 + Math.random() * 1.2; this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeAmp = 0.5 + Math.random() * 0.5; }',
    '        if (this.strafeT <= 0) botStrafePlan(this);', 'bot purposeful strafe');
  code = replaceOnce(code,
    '        if (enemyVisible && this.react <= 0 && aimed && inkFrac > 0.02) {',
    '        if (enemyVisible && this.react <= 0 && aimed && inkFrac > 0.02 && botClearShot(this, family)) {', 'bot no shots into walls');
  code = replaceOnce(code,
    '            it.fire = dist < range * 1.08 && (!brella || botReadyPress(a));',
    '            it.fire = dist < botFireReach(family, range, w) && (!brella || botReadyPress(a));', 'bot Blaster burst reach');
  code = replaceOnce(code,
    '        } else this._chargeAimWait = 0;\n',
    '        } else this._chargeAimWait = 0;\n        if (!it.fire && !a.weaponRunner.charging) wantPitch += botCoverBomb(this, a, dist, a.ink, selectedSubCost(a, SUB), dt);\n',
    'bot cover bomb');
  // Utility subs (Splash Wall, Angle Shooter, Point Sensor, Beakon, Ink Mine):
  // one decision after the mode branches, through the same quick-sub press.
  code = replaceOnce(code, '    // Repaint a short escape route when it is safe;',
    '    botUtilitySub(this, G, a, dt, fightDist, (this.mode === \'fight\' || this.mode === \'retreat\') && this.target ? this._range() : 0, idealYaw, idealPitch, selectedSubCost(a, SUB));\n    // Repaint a short escape route when it is safe;',
    'bot utility subs');
  // Fizzy Bomb: keep R held for its charge when nothing threatens the Bot.
  code = replaceOnce(code,
    '    if (this._bombAim) { it.sub = true; this._bombAim = false; this._releaseBomb = true; }\n    else if (this._releaseBomb) { it.sub = false; this._releaseBomb = false; }',
    '    if (this._bombAim) { it.sub = true; this._bombAim = false; this._releaseBomb = true; this._subHoldGoal = 0; }\n    else if (this._releaseBomb) { if (botSubHoldStep(this, a, dt)) it.sub = true; else { it.sub = false; this._releaseBomb = false; } }',
    'bot Fizzy charge hold');
  code = replaceOnce(code, '    wantPitch = clamp(wantPitch, -1.1, 1.0);',
    '    wantPitch = botSubAimPitch(this, a, wantPitch, dt);\n    wantPitch = clamp(wantPitch, -1.1, 1.0);',
    'bot sub throw pitch');
  code = replaceOnce(code,
    "      const aheadStats = this._observePaintRegion('turf',",
    "      wantPitch = botAlertPitch(this, wantPitch);\n      const aheadStats = this._observePaintRegion('turf',", 'bot alert pitch while painting');
  return IMPORT + code;
}
