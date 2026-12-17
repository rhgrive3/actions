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
import {
  classifyStringerArchetype,
  triStringerDirectLane,
  computeStringerCombatCharge,
  resolveStringerClusterChargeFrac,
  stringerCombatReleaseCharge,
  STRINGER_CLUSTER_MAX_DIST,
} from './bot-ai-stringer.mjs';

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
// first. Escape is the better choice when the enemy cannot keep landing hits (it is
// not confirmed in sight, or the Bot is already outside its remembered reach) or when
// the Bot cannot answer right away (no ink, or its next hit still needs a charge /
// recovery). Inside that reach with a ready hit, fleeing only hands over free shots,
// so the Bot keeps fighting. Shooter/dualies (reference behaviour) are
// not affected. Uses only own state, the confirmed sighting and the remembered,
// visible enemy weapon (never a hidden enemy's live state).
const ESCAPE_REACH_MARGIN = 0.5;
const ESCAPE_MIN_INK = 0.08;
// Families kept on the original retreat. Shooter/dualies are the reference. Roller and
// blaster were measured worse when fighting on (regression ID DUEL-20261211-RETREAT-ROLLER-
// BLASTER, d124d8f vs 7a502bf, 1v1 depot vs Splattershot, seeds 9101..9909 x both sides):
// Wide Roller 0.675 -> 0.449 K/D [-0.398, -0.069], Rapid Blaster Pro 0.702 -> 0.588
// [-0.214, -0.036]; seeds 9606..9909 alone (never used before) 0.51 -> 0.33 and 0.86 -> 0.77.
// Their damage arrives after a swing windup or a slow shot, so a short cooldown does not
// mean the next hit lands before the enemy's last shot.
// Brellas (regression ID DUEL-20261211-RETREAT-BRELLA): in 'retreat' bots.js keeps the aim on the
// threat but swims away through own ink without firing (bots.js:251-252). For the Splat Brella the
// escape measured better than fighting on (7a502bf vs 39823b0c3, N-ZAP85 without subs/specials, seeds
// 101..808 + 21101..21909 both sides: 1.198 -> 1.042 [-0.317, +0.003], deaths in fight mode 5 -> 48,
// opp-first engagements won 92 -> 84; CI 48735810729 dev -0.283 [-0.491, -0.077], holdout -0.16). The
// measurements establish the effect; why brellas gain more from the escape than other families is not
// established.
const RETREAT_UNCHANGED_FAMILIES = new Set(['shooter', 'dualies', 'roller', 'blaster', 'brella']);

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
  // Fighting on only pays when the next hit is ready now; a Bot that still has to
  // build a charge or sit out a long recovery loses the exchange as surely as the
  // escape, and the escape at least may break the sight line.
  return !botNextHitReady(actor, fam, dist, brain);
}

// Readiness of the Bot's own next damaging hit (own weapon state only).
// CI matrix (3485d86 vs 7a502bf): with fight-on regardless of readiness, weapons that
// must first charge regressed (Wellstring V -0.17 dev; Hydra -0.42 and Rapid Blaster
// Pro -0.38 on holdout seeds) while instant-hit families gained.
const READY_COOLDOWN_SEC = 0.25;
const READY_CHARGE = Object.freeze({ charger: 0.75, stringer: 0.5, splatling: 0.6 });
// Extremes of the inputs computeStringerCombatCharge varies its release charge by: a closing speed
// large enough for the full rush cut (0.14 inside 15.8 m) and the lowest per-shot noise (-1).
const STRINGER_READY_MAX_CLOSING = 1e3;
const STRINGER_READY_MIN_NOISE = -1;

export function botNextHitReady(actor, fam, dist = NaN, brain = null) {
  const wr = actor?.weaponRunner;
  if (!wr) return false;
  const family = fam || botRawWeaponFamily(actor.weapon, actor.weapon?.behaviorKind || actor.weapon?.kind || 'shooter');
  if (family === 'charger') {
    if ((wr.catalogState?.rounds || 0) > 0 || wr.s3Stored || wr.catalogState?.stored) return true;
    return Boolean(wr.charging) && (wr.charge || 0) >= READY_CHARGE.charger;
  }
  if (family === 'stringer') {
    // DUEL-20261211-FLUIDV-READY (PR #2110 review): the Wellstring V releases its direct volley at the
    // parallel-cluster draw (0.4125, bot-ai-stringer.mjs resolveStringerClusterChargeFrac) only when the
    // target is closer than STRINGER_CLUSTER_MAX_DIST (13.5 m); farther away (e.g. a charger's 27 m reach)
    // its combat code keeps drawing to >= 0.54, so the generic 0.5 stays. Requiring 0.5 inside the cluster
    // band made a Bot at 0.43 retreat instead of firing the volley its own combat code would release.
    // Unknown distance keeps the generic 0.5. Other stringers keep 0.5 (cluster frac is null).
    // DUEL-20261211-FLUIDV-READY-FAR (PR #2110 review): from 13.5 m out the generic 0.5 sat below the
    // charge the combat code releases at (e.g. ~0.70 at 16 m), so a Bot still drawing counted as ready and
    // fought on instead of retreating. Outside the cluster band the Wellstring V now needs the charge
    // applyStringerCombat releases at: with the brain, the same inputs it uses (confirmed-sighting
    // closing/lateral speed and this shot's noise; stringerCombatReleaseCharge); without one, the lowest
    // release over those inputs (largest closing-speed cut, noise -1). The cluster band (< 13.5 m) keeps
    // the measured min(0.5, cluster) rule. Direct-lane Tri-Stringer below
    // uses its own exact release policy (including its close-range tap).
    const triDirect = triStringerDirectLane(brain, actor, dist);
    if (triDirect && dist <= 8.5) {
      const needCharge = stringerCombatReleaseCharge(brain, actor, dist, 'normal');
      const charge = wr.charging ? (wr.charge || 0) : 0;
      if (wr.charging && charge >= needCharge) return true;
      const cp = actor.weapon?.catalogRecord?.parameters?.spl__WeaponStringerParam?.ChargeParam;
      const fullSec = Number.isFinite(actor.weapon?.chargeTime) && actor.weapon.chargeTime > 0
        ? actor.weapon.chargeTime
        : (Number.isFinite(cp?.ChargeFrameFullCharge) && cp.ChargeFrameFullCharge > 0 ? cp.ChargeFrameFullCharge / 60 : 72 / 60);
      const airMult = actor.grounded === false ? 3 : 1;
      const remChargeSec = Math.max(0, needCharge - charge) * fullSec * airMult;
      const cooldownSec = wr.charging ? 0 : Math.max(0, wr.cooldown || 0);
      return (cooldownSec + remChargeSec) <= READY_COOLDOWN_SEC + 1e-9;
    }
    if (!(wr.charging)) return false;
    const charge = wr.charge || 0;
    if (triDirect) return charge >= stringerCombatReleaseCharge(brain, actor, dist, 'normal');
    if (Number.isFinite(dist) && classifyStringerArchetype(actor.weapon) === 'explosion') {
      if (dist < STRINGER_CLUSTER_MAX_DIST) {
        const cluster = resolveStringerClusterChargeFrac(actor.weapon, 'explosion');
        if (cluster !== null) return charge >= Math.min(READY_CHARGE.stringer, cluster);
      } else {
        const release = brain
          ? stringerCombatReleaseCharge(brain, actor, dist, 'explosion')
          : computeStringerCombatCharge(
            actor.weapon, dist, NaN, 'explosion', STRINGER_READY_MAX_CLOSING, 0, STRINGER_READY_MIN_NOISE,
          );
        return charge >= Math.max(READY_CHARGE.stringer, release);
      }
    }
    return charge >= READY_CHARGE.stringer;
  }
  if (family === 'splatling') return Boolean(wr.streaming) || (Boolean(wr.charging) && (wr.charge || 0) >= READY_CHARGE.splatling);
  return (wr.cooldown || 0) <= READY_COOLDOWN_SEC;
}
