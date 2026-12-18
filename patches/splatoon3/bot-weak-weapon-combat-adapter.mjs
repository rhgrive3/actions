// Weak-weapon Bot combat AI adapter (2026-11-25).
// Applied after adaptBotTurfPaint on src/game/bots.js; leaves strong families
// (shooter, dualies, slosher) completely untouched except isolated Target 18 overrides.
import { withBotCombatLocksImport } from './bot-combat-locks-adapter.mjs';

const IMPORT = "import { botWeakWeaponCombat, shouldAllowCommonRetreat, botShooterHitHopBlocked } from '../../patches/splatoon3/runtime/bot-weak-weapon-combat.mjs';\nimport { botLowHpRetreatWorthwhile } from '../../patches/splatoon3/runtime/bot-engagement.mjs';\nimport { applyInkbrushRetreatRoll } from '../../patches/splatoon3/runtime/bot-ai-brush.mjs';\n";

export function adaptBotWeakWeaponCombat(rel, code, replaceOnce) {
  if (rel !== 'src/game/bots.js') return code;
  if (code.includes(IMPORT)) throw new Error('INKWAVE bot weak-weapon combat: repeated bots.js transform');

  // Allow Brush bots to retreat at low HP like other frontline weapons (only true Rollers stay aggressive),
  // while guarding Target 18 weapons from aborting lethal finishes / ready charges / loaded R-PEN magazines.
  // G5 (PR2099 external review): the R-PEN loaded-rounds valve (hp < 50, close) and the
  // hypershort charging valve (hp < 45, close) in shouldAllowCommonRetreat were unreachable
  // above hpFrac 0.34 because this entry gate short-circuited first. Reflect those two
  // valves at the entry for those weapons only; the shared hpFrac < 0.34 gate remains for
  // every other weapon, a.lastDamage < 0.8 still applies to all paths, and
  // shouldAllowCommonRetreat still makes the final HP/distance decision.
  code = replaceOnce(
    code,
    "hpFrac < 0.34 && family !== 'roller' && a.lastDamage < 0.8",
    "((hpFrac < 0.34 && (family !== 'roller' || brush)) || (a.weapon?.id === 's3-charger-pencil' && hpFrac < 0.50 && (a.weaponRunner?.catalogState?.rounds || 0) > 0) || (a.weapon?.id === 's3-spinner-hypershort' && hpFrac < 0.45 && a.weaponRunner?.charging && (a.weaponRunner?.charge || 0) >= 0.45)) && a.lastDamage < 0.8 && shouldAllowCommonRetreat(this, a)",
    'bot brush allow retreat'
  );
  // The critical-HP (< 20%) retreat used to bypass every check. It now also requires a
  // feasible or necessary escape (enemy not confirmed in sight, outside its remembered
  // reach, no ink to fight back, or the Bot's next hit not ready yet); shooter/dualies
  // keep the original behaviour.
  // Evidence: bot-engagement.mjs botLowHpRetreatWorthwhile; regression
  // patches/splatoon3/tests/bot-weak-weapon-engagement.test.mjs.
  code = replaceOnce(
    code,
    "&& shouldAllowCommonRetreat(this, a)) || hpFrac < 0.2) && Math.random()",
    "&& shouldAllowCommonRetreat(this, a)) || (hpFrac < 0.2 && botLowHpRetreatWorthwhile(this, a))) && Math.random()",
    'bot critical retreat escape feasibility'
  );

  // Tri-Stringer has a long-range charge weapon's acquisition envelope, but
  // still uses the existing LOS, swim-stealth and difficulty checks.
  code = replaceOnce(code,
    "else if (_wid === 's3-charger-light') _wAw = 23.5;",
    "else if (_wid === 's3-charger-light') _wAw = 23.5;\n      else if (_wid === 's3-stringer-normal') _wAw = 30.5;",
    'tri-stringer visible target acquisition');

  // Tri's air draw penalty makes random damage-hop during a committed draw
  // expensive. Preserve deliberate vertical shots and obstacle jumps.
  // A Roller's swing press / windup likewise yields: a hop there turns the
  // horizontal swing vertical (bot-ai-roller.mjs stamps LOCK_NO_HIT_HOP).
  // The hop is drawn every tick while lastDamage < 0.25: botFrameChance keeps
  // the per-second rate of the 60 Hz 0.3 draw at any frame rate.
  code = replaceOnce(code,
    "a.grounded && family !== 'charger' && Math.random() < 0.3",
    "a.grounded && family !== 'charger' && !hasCombatLock(this, LOCK_NO_HIT_HOP) && !botShooterHitHopBlocked(w, it, enemyVisible) && !(w.id === 's3-stringer-normal' && enemyVisible && (a.weaponRunner.charging || it.fire) && !it.sub && !it.special) && Math.random() < botFrameChance(0.3, dt)",
    'tri-stringer and roller swing suppress hit-hop');

  // Wire weak-weapon combat hook right after the fight-mode fire & cover-bomb block
  code = replaceOnce(
    code,
    "        if (!it.fire && !a.weaponRunner.charging) wantPitch += botCoverBomb(this, a, dist, a.ink, selectedSubCost(a, SUB), dt);\n",
    "        if (!it.fire && !a.weaponRunner.charging) wantPitch += botCoverBomb(this, a, dist, a.ink, selectedSubCost(a, SUB), dt);\n" +
    "        const _wctx = this._weakCombatCtx || (this._weakCombatCtx = { family: '', dist: 0, range: 0, dx: 0, dz: 0, dy: 0, enemyVisible: false, aimed: false, aimTol: 0, off: 0, inkFrac: 0, idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0 });\n" +
    "        _wctx.family = family; _wctx.dist = dist; _wctx.range = range; _wctx.dx = dx; _wctx.dz = dz; _wctx.dy = t.pos.y - a.pos.y; _wctx.enemyVisible = enemyVisible; _wctx.aimed = aimed; _wctx.aimTol = tol; _wctx.off = off; _wctx.inkFrac = inkFrac; _wctx.idealYaw = idealYaw; _wctx.idealPitch = idealPitch; _wctx.wantYaw = wantYaw; _wctx.wantPitch = wantPitch;\n" +
    "        const _weakAim = botWeakWeaponCombat(this, G, a, dt, move, _wctx);\n" +
    "        if (_weakAim) { wantYaw = _weakAim.wantYaw; wantPitch = _weakAim.wantPitch; }\n",
    'bot weak-weapon combat hook'
  );

  // Wide Roller: replace only the native fight/paint selection. Keep
  // refill, retreat, target acquisition and the aim-error model untouched.
  code = replaceOnce(code,
    "    if (this.mode !== 'refill' && this.mode !== 'retreat') this.mode = this.target ? 'fight' : 'paint';",
    "    if (this.mode !== 'refill' && this.mode !== 'retreat') { const _wideResumePaint = selectWideRollerPaintMode(this, G, a); this.mode = this.target && !_wideResumePaint ? 'fight' : 'paint'; } else this._widePaintDisengaged = false;",
    'wide roller legal stale sighting paint recovery'
  );
  code = replaceOnce(code,
    '    this._chargerDropGroundY = NaN;\n',
    '    this._chargerDropGroundY = NaN; this._widePaintDisengaged = false;\n',
    'wide roller paint recovery reset'
  );

  // Keep the existing retreat route and timing; only change Inkbrush locomotion.
  code = replaceOnce(
    code,
    "        // retreat: swim away through own ink, keep eyes on the threat\n        it.squid = true;\n",
    "        // retreat: swim away through own ink, keep eyes on the threat\n        it.squid = true;\n        if (brush) applyInkbrushRetreatRoll(this, a, inkFrac, wantMove);\n",
    'bot inkbrush retreat mobility'
  );

  // Speed up splatling sweep while streaming so full-charge bursts cover wide turf instead of overpainting
  code = replaceOnce(
    code,
    "      this.sweep += dt * (family === 'charger' ? 0.8 : 2.1);\n",
    "      this.sweep += dt * (family === 'charger' ? 1.8 : family === 'splatling' && a.weaponRunner.streaming ? 3.2 : 2.1);\n",
    'bot charger/splatling paint sweep cadence'
  );

  return withBotCombatLocksImport("import { selectWideRollerPaintMode } from '../../patches/splatoon3/runtime/bot-ai-roller.mjs';\n" + IMPORT + code);
}
