// Bot engagement judgment helpers (2026-12-11, owner request: weak-weapon combat AI).
//
// INKWAVE bots are an INKWAVE feature with no Splatoon 3 counterpart. These are
// pure decision helpers: they never change weapon stats, aim error or perception.
//
// Fair-play contract (same as bot-ai-hidden-truth.test.mjs): every value here is
// either the bot's own state or something a player sees on screen. The enemy's
// main weapon is visible while the enemy is in sight, so its reach is recorded
// only on a perception tick that confirmed line of sight (seeTimer > 1). While
// the target is hidden the bot keeps using that remembered value and never reads
// the live actor.
//
// Threat reach = the distance inside which the remembered enemy weapon lands
// hits reliably. The family factors are INKWAVE calibrations from the 1v1 duel
// measurements (scripts/benchmarks/bot-duel-1v1.mjs, depot, normal bots): the
// reference Splattershot (range 12.9) hits 63-72% of its volleys inside 5 m,
// 30% at 7-9 m, 12% at 9-12 m and 5% at 12-16 m, i.e. reliable inside ~0.72 x range.
import { botRawWeaponFamily } from './bot-turf-paint.mjs';

const REACH_FACTOR = Object.freeze({
  shooter: 0.72,
  dualies: 0.72,
  brella: 0.72,
  blaster: 0.85,
  roller: 0.62,
  brush: 0.62,
  splatana: 0.7,
  slosher: 0.78,
  splatling: 0.8,
  stringer: 0.8,
  charger: 1.0,
});
export const DEFAULT_THREAT_REACH = 9.5;

/** Effective reach (m) of a weapon a player can see. Pure; never reads a live actor. */
export function weaponThreatReach(weapon) {
  if (!weapon) return DEFAULT_THREAT_REACH;
  const fam = botRawWeaponFamily(weapon, weapon.behaviorKind || weapon.kind || 'shooter');
  const base = fam === 'charger'
    ? (Number.isFinite(weapon.rangeMax) && weapon.rangeMax > 0 ? weapon.rangeMax : weapon.range)
    : weapon.range;
  if (!Number.isFinite(base) || base <= 0) return DEFAULT_THREAT_REACH;
  return base * (REACH_FACTOR[fam] ?? 0.72);
}

/**
 * Remember the visible target's weapon reach. Reads the target only on a tick whose
 * perception confirmed line of sight; returns the remembered reach.
 */
export function botNoteThreat(brain) {
  if (!brain) return DEFAULT_THREAT_REACH;
  const t = brain.target;
  if (t && (brain.seeTimer || 0) > 1 + 1e-9) {
    const w = t.weapon;
    if (brain._threatWeaponRef !== w || brain._threatTarget !== t) {
      brain._threatWeaponRef = w;
      brain._threatTarget = t;
      brain._threatReach = weaponThreatReach(w);
    }
  }
  return botThreatReach(brain);
}

/** Remembered reach of the current target (default when it was never seen). */
export function botThreatReach(brain) {
  if (!brain || !brain.target || brain._threatTarget !== brain.target) return DEFAULT_THREAT_REACH;
  const r = brain._threatReach;
  return Number.isFinite(r) && r > 0 ? r : DEFAULT_THREAT_REACH;
}

// ---------------------------------------------------------------------------
// Low-HP retreat: only when the escape can work.
// bots.js enters 'retreat' at hpFrac < 0.34 (or < 0.2 unconditionally) and turns the
// Bot's back on the target for 2.2-3.6 s. 1v1 duel baseline (depot, 8 seeds x both
// sides, main 7a502bf, 17 weak weapons): of the HP<34 moments in sight and inside the
// Splattershot's reach, 680/775 ended in the Bot's death within 3 s and the Bot traded
// first in only 49; with the retreat disabled (same seeds) 631/714 died and 79 traded
// first. Escape is the better choice only when the enemy cannot keep landing hits:
// it is not confirmed in sight, or the Bot is already outside its remembered reach,
// or the Bot has no ink to fight back. Inside that reach, fleeing only hands over
// free shots, so the Bot keeps fighting. Shooter/dualies (reference behaviour) are
// not affected. Uses only own state, the confirmed sighting and the remembered,
// visible enemy weapon (never a hidden enemy's live state).
const ESCAPE_REACH_MARGIN = 0.5;
const ESCAPE_MIN_INK = 0.08;
const RETREAT_UNCHANGED_FAMILIES = new Set(['shooter', 'dualies']);

/** False when turning to retreat would only hand the visible enemy free hits. */
export function botLowHpRetreatWorthwhile(brain, actor) {
  if (!brain || !actor) return true;
  const fam = botRawWeaponFamily(actor.weapon, actor.weapon?.behaviorKind || actor.weapon?.kind || 'shooter');
  if (RETREAT_UNCHANGED_FAMILIES.has(fam)) return true;
  const t = brain.target;
  if (!t || !((brain.seeTimer || 0) > 1 + 1e-9) || !t.pos || !actor.pos) return true;
  const reach = botNoteThreat(brain);
  const dist = Math.hypot(t.pos.x - actor.pos.x, t.pos.z - actor.pos.z);
  if (!(dist <= reach + ESCAPE_REACH_MARGIN)) return true;
  const inkMax = Number.isFinite(actor.inkMax) && actor.inkMax > 0 ? actor.inkMax : 100;
  const inkFrac = Number.isFinite(actor.ink) ? actor.ink / inkMax : 1;
  if (inkFrac < ESCAPE_MIN_INK) return true;
  return false;
}
