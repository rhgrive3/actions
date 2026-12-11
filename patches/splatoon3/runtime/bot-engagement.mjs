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
// Visible long-range special evasion.
// The 1v1 duel baseline (8 seeds x both sides, main 7a502bf) has the opponent's
// Trizooka scoring 28-34 kills per 16 matches against chargers, stringers and the
// Explosher (vs 19 in the Splattershot mirror), 55-70% of them while the victim
// stood charging at a median 11-14 m. A Trizooka shell leaves at 67.5 m/s
// (SpawnSpeed 1.125/F), so it cannot be dodged after the shot; a player denies the
// three 55F-spaced shots by not standing still in its sight line. The cue is
// visible (the enemy holds the launcher), so it is read only on a tick whose
// perception confirmed line of sight, then remembered for a short window.
const EVADE_SPECIALS = new Set(['trizooka']);
const EVADE_MEMORY_SEC = 0.9;       // ~one RepeatFrame (55F) after the last confirmed sighting
const EVADE_MIN_DIST = 5.0;         // closer than this the fight itself decides
const EVADE_MAX_DIST = 38.0;        // bot-special-ranged trizooka engagement band upper bound

function activeSpecialId(actor) {
  const sa = actor?.specialActive;
  if (sa && typeof sa.id === 'string') return sa.id;
  if (actor?.s3Trizooka?.active) return 'trizooka';
  return '';
}

/** True while a visible (or just-seen) enemy long-range special threatens this bot. */
export function botSpecialThreatActive(brain, now) {
  if (!brain) return false;
  const t = brain.target;
  if (t && (brain.seeTimer || 0) > 1 + 1e-9) {
    if (EVADE_SPECIALS.has(activeSpecialId(t))) {
      brain._specialThreatTarget = t;
      brain._specialThreatUntil = now + EVADE_MEMORY_SEC;
    } else if (brain._specialThreatTarget === t) {
      brain._specialThreatUntil = 0;   // seen without the special: threat over
    }
  }
  return !!t && brain._specialThreatTarget === t && (brain._specialThreatUntil || 0) > now;
}

/** A shot that can kill right now is better than evading (e.g. a held full charge). */
function lethalShotReady(actor, rawFamily) {
  const wr = actor?.weaponRunner;
  if (!wr) return false;
  if (rawFamily === 'charger') return (wr.charging && (wr.charge || 0) >= 1 - 1e-6) || Boolean(wr.s3Stored || wr.catalogState?.stored) || (wr.catalogState?.rounds || 0) > 0;
  if (rawFamily === 'splatling') return Boolean(wr.streaming);
  return false;
}

/**
 * Break the special's sight line: lateral swim/strafe away from the shooter, no
 * standing charge. Returns true when it took over this tick. Pure intent/move edit.
 */
export function botEvadeSpecialThreat(brain, G, actor, dt, move, ctx, rawFamily) {
  if (!brain || !actor || !ctx || !actor.intent) return false;
  const now = Number.isFinite(G?.time) ? G.time : (Number.isFinite(brain.t) ? brain.t : 0);
  if (!botSpecialThreatActive(brain, now)) { brain._evadeT = 0; return false; }
  const dist = Number.isFinite(ctx.dist) ? ctx.dist : 0;
  if (dist < EVADE_MIN_DIST || dist > EVADE_MAX_DIST) return false;
  if (actor.specialActive || actor.superJumpState || actor.climbing) return false;
  if (lethalShotReady(actor, rawFamily) && ctx.enemyVisible && (brain.seeTimer || 0) > 1 + 1e-9) return false;
  const it = actor.intent;
  const step = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
  brain._evadeT = (brain._evadeT || 0) + step;
  // Keep one side for ~one shot interval, then cut back the other way.
  if (!brain._evadeSide || brain._evadeT > 0.9) {
    brain._evadeSide = brain._evadeSide ? -brain._evadeSide : ((brain.strafeS || brain.strafe || 1) >= 0 ? 1 : -1);
    brain._evadeT = 0;
  }
  const inv = 1 / Math.max(dist, 0.01);
  const nx = (Number.isFinite(ctx.dx) ? ctx.dx : 0) * inv;
  const nz = (Number.isFinite(ctx.dz) ? ctx.dz : 0) * inv;
  const side = brain._evadeSide;
  const nearWater = typeof brain._nearWater === 'function' && brain._nearWater(actor, 2.0);
  if (move && typeof move.set === 'function' && !nearWater) {
    const mvx = -nx * 0.45 - nz * side * 0.9;
    const mvz = -nz * 0.45 + nx * side * 0.9;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
  }
  const wr = actor.weaponRunner;
  // A charger keeps ZR held so the dive stores (Charge Keep) or cancels the charge
  // instead of releasing a weak partial shot; everything else lets go of the trigger.
  it.fire = rawFamily === 'charger' && Boolean(wr?.charging);
  it.jump = false;
  it.squid = actor.groundTeam === 1;
  if (it.squid) actor._s3BotFormIntentBypass = true;
  return true;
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
