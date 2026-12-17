// Dedicated Splatoon 3 Brush (フデ系) Bot AI module (Turf War painting & combat).
// Purely operates on bot intent, movement, spacing, and rhythm decisions with zero weapon stat edits,
// zero aimError zeroing, zero wall-hack vision, zero per-frame allocations, and zero extra raycasts.
//
// Grounded in authentic Splatoon 3 Wiki specifications & playstyle guides:
// - フデ属 (Brush family): https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%95%E3%83%87%E5%B1%9E
//   Tap ZR for wide fan swings (fresh edge required per swing in INKWAVE catalog), hold ZR after a swing
//   to brush-roll across uninked/enemy terrain; narrow roll width is for mobility/escape rather than turf area.
// - パブロ (Inkbrush / s3-brush-mini / WeaponBrushMini):
//   https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%91%E3%83%96%E3%83%AD
//   7F cadence, 1F windup, 2.0% ink/swing (50 swings), 1.98 DU/F fastest roll with NoOpInkEffect=true
//   (completely ignores enemy ink slow/slip while rolling). Excels at wide fan turfing, zigzag evasion,
//   flanking/harassment, and rapid brush-roll escapes.
// - ホクサイ (Octobrush / s3-brush-normal / WeaponBrushNormal):
//   https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%9B%E3%82%AF%E3%82%B5%E3%82%A4
//   11F cadence, 1F windup, 2.7% ink/swing (37 swings), widest horizontal hitbox, 1.68 DU/F roll
//   (affected by enemy ink, quick 17F swing-to-roll transition). Prefers squid-swim approach, wide lateral
//   strafing in close 3-shot range, and short tactical roll transitions.
// - フィンセント (Painbrush / s3-brush-heavy / WeaponBrushHeavy):
//   https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%95%E3%82%A3%E3%83%B3%E3%82%BB%E3%83%B3%E3%83%88
//   14F sustained cadence, heavy 23F initial SwingFrame windup (1F on chained swings), 4.8% ink/swing
//   (20 swings), 50F ink lock, 1.80 DU/F roll (10.8%/s, affected by enemy ink). Mid-range 2-3 shot
//   powerhouse: never whiff outside reach, commit through initial 23F windup without squid-canceling,
//   chain swings once engaged, disengage if enemy escapes range, and use burst painting with ink recovery.

import { specialAllowsMain } from './bot-special-movement.mjs';
import { dryRefillLaneAhead, dryRefillGrateAhead } from './bot-ai-roller.mjs';
import { resolvePathStrafeScale } from './bot-turf-paint.mjs';

const EPS = 1e-6;
const _archetypeCache = new WeakMap();

/**
 * Per-archetype Splatoon 3 Brush tuning profiles (mini / normal / heavy).
 */
export const BRUSH_ARCHETYPES = Object.freeze({
  mini: Object.freeze({
    id: 'mini',
    sourceActor: 'WeaponBrushMini',
    weaponId: 's3-brush-mini',
    // Turf painting (real-engine peak 35.0m² at 0.00..+0.04 rad, 9.7m reach, 7F cadence)
    paintPitch: 0.03,
    paintSweepAmp: 0.80,
    paintSweepFreq: 3.4,
    paintStrafe: 0.32,
    paintBurstSwings: 14,
    paintCadenceJitter: 0,
    sectorDoneOwn: 0.52,
    // Brush roll mobility
    ignoresEnemyInkOnRoll: true, // WeaponRollParam.NoOpInkEffect === true
    rollHoldPaintMax: 0.42,
    rollHoldCombatMax: 0.95,
    rollMinInk: 0.16,
    rollSwimGapOwn: 0.20,
    // Ink discipline (2.0% / swing, 30F = 0.50s lock -> recover deeper to cut 30F lock frequency)
    minPaintInk: 0.10,
    inkRecoverTrigger: 0.16,
    inkRecoverTarget: 0.68,
    minCombatInk: 0.05,
    // Combat spacing & engagement (1.3-line 4-shot, 1.5-line effective)
    killDist: 4.6,
    maxReach: 7.0,
    preferredDist: 2.4,
    aimTolerance: 0.46, // Wide fan forgiveness
    preBufferCd: 0.05,
    zigzagFreq: 1.85,
    zigzagAmp: 1.08,
    retreatHpFrac: 0.34,
    hasHeavyWindup: false,
    elevPitchBias: 0.03,
  }),
  normal: Object.freeze({
    id: 'normal',
    sourceActor: 'WeaponBrushNormal',
    weaponId: 's3-brush-normal',
    // Turf painting (real-engine peak 35.0m² / 11.59m reach / ov 1.43 at +0.06 rad, 11F cadence)
    paintPitch: 0.06,
    paintSweepAmp: 0.70,
    paintSweepFreq: 2.8,
    paintStrafe: 0.34,
    paintBurstSwings: 10,
    paintCadenceJitter: 0,
    sectorDoneOwn: 0.58,
    // Brush roll mobility (1.68 DU/F, affected by enemy ink -> sealed in flat turf painting)
    ignoresEnemyInkOnRoll: false,
    rollHoldPaintMax: 0.38,
    rollHoldCombatMax: 0.45,
    rollMinInk: 0.24,
    rollSwimGapOwn: 0.24,
    // Ink discipline (2.7% / swing, 30F = 0.50s lock)
    minPaintInk: 0.12,
    inkRecoverTrigger: 0.22,
    inkRecoverTarget: 0.64,
    minCombatInk: 0.06,
    // Combat spacing & engagement (1.4-line 3-shot, 1.9-line effective)
    killDist: 5.8,
    maxReach: 8.6,
    preferredDist: 3.5,
    aimTolerance: 0.48, // Widest horizontal spread in the game
    preBufferCd: 0.07,
    zigzagFreq: 1.25,
    zigzagAmp: 0.95,
    retreatHpFrac: 0.38,
    hasHeavyWindup: false,
    elevPitchBias: 0.04,
  }),
  heavy: Object.freeze({
    id: 'heavy',
    sourceActor: 'WeaponBrushHeavy',
    weaponId: 's3-brush-heavy',
    // Turf painting (4.8% / swing, 23F init + 14F chain, 50F = 0.83s lock -> long chain + single deep dive)
    paintPitch: 0.035,
    paintSweepAmp: 0.72,
    paintSweepFreq: 2.9,
    paintStrafe: 0.26,
    paintBurstSwings: 8,
    paintCadenceJitter: 0,
    sectorDoneOwn: 0.60,
    // Brush roll mobility (10.8%/s, 23F startup -> completely sealed in flat turf painting)
    ignoresEnemyInkOnRoll: false,
    rollHoldPaintMax: 0.26,
    rollHoldCombatMax: 0.34,
    rollMinInk: 0.34,
    rollSwimGapOwn: 0.32,
    // Ink discipline (26% -> 76% clean dive past 50F lock without over-camping; preserves <30% test at 0.24)
    minPaintInk: 0.16,
    inkRecoverTrigger: 0.26,
    inkRecoverTarget: 0.76,
    minCombatInk: 0.10,
    // Combat spacing & engagement (1.5-line 2-shot, 2.4-line 3-shot, 2.5-line effective)
    killDist: 8.8,
    maxReach: 11.4,
    preferredDist: 6.8,
    aimTolerance: 0.24, // Narrower fan than Inkbrush/Octobrush; avoid 23F whiff
    preBufferCd: 0.08,
    zigzagFreq: 0.92,
    zigzagAmp: 0.68,
    retreatHpFrac: 0.38,
    hasHeavyWindup: true, // 23F initial SwingFrame windup; 1F on chained swings
    elevPitchBias: 0.06,  // Lobbing / arc attacks over ledges & cover
  }),
});

function clampVal(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(a) {
  if (!Number.isFinite(a)) return 0;
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/**
 * O(1) deterministic triangle wave in [-1, +1] with zero trig calls and zero allocations.
 */
function triWave(x) {
  const f = x - Math.floor(x);
  return f < 0.5 ? 4 * f - 1 : 3 - 4 * f;
}

function setMove(move, x, z) {
  if (!move) return;
  if (typeof move.set === 'function') {
    move.set(x, 0, z);
  } else {
    move.x = x;
    move.z = z;
  }
}

function resolveMatchTimeLeft(G, ctx) {
  if (Number.isFinite(ctx?.timeLeft)) return ctx.timeLeft;
  if (Number.isFinite(G?.match?.time)) return G.match.time;
  if (Number.isFinite(G?.timeLeft)) return G.timeLeft;
  return 120;
}

function resolveActorLife(actor) {
  if (Number.isSafeInteger(actor?.netLife)) return actor.netLife;
  if (Number.isSafeInteger(actor?.net?.lastLife)) return actor.net.lastLife;
  return null;
}

function resolveBrushPhase(brain, actor) {
  if (Number.isFinite(brain?.ph1)) return brain.ph1;
  const id = actor?.id;
  if (typeof id === 'number' && Number.isFinite(id)) return id * 0.37;
  if (typeof id === 'string' && id.length > 0) {
    let h = 2166136261;
    for (let i = 0; i < id.length; i++) {
      h ^= id.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 6283) * 0.001;
  }
  return 0;
}

function resetBrushTransientState(st, brain) {
  // _brushHoldKid lives on the brain (not st) and is only cleared at combat
  // entry, so a death/life change that bypasses combat would leak the
  // previous life's kid-form hold into the new life's paint ticks.
  if (brain) brain._brushHoldKid = false;
  st.paintSwings = 0;
  st.paintRecovering = false;
  st.dryRefillAim = false;
  st.dryRefillHoldForGrate = false;
  st.paintPauseT = 0;
  st.rollT = 0;
  st.swimGapT = 0;
  st.wantRollTransition = false;
  st.sweepPhase = 0;
  st.smoothSweepYaw = 0;
  st.smoothStrafeSign = 0;
  st.combatChaining = false;
  st.combatRollT = 0;
  st.combatRollTransition = false;
  st.emergeStuckFrames = 0;
  st.combatEmergeFrames = 0;
}

function ensureBrushState(brain, actor) {
  let st = brain._brushAI;
  const life = resolveActorLife(actor);
  if (!st) {
    st = brain._brushAI = {
      // Paint state
      paintSwings: 0,
      paintRecovering: false,
      dryRefillAim: false,
      dryRefillHoldForGrate: false,
      paintPauseT: 0,
      rollT: 0,
      swimGapT: 0,
      wantRollTransition: false,
      sweepPhase: 0,
      smoothSweepYaw: 0,
      smoothStrafeSign: 0,
      // Combat state
      combatChaining: false,
      combatRollT: 0,
      combatRollTransition: false,
      emergeStuckFrames: 0,
      combatEmergeFrames: 0,
      // Life epoch tracking across respawns
      lastLife: life,
      // Reusable aim output (zero per-frame allocations)
      aimOut: { wantYaw: 0, wantPitch: 0 },
    };
  } else if (life !== null && st.lastLife !== null && st.lastLife !== life) {
    resetBrushTransientState(st, brain);
    st.lastLife = life;
  } else if (life !== null && st.lastLife === null) {
    st.lastLife = life;
  }
  return st;
}

/**
 * Resolves the specific Splatoon 3 Brush archetype ('mini' = パブロ, 'normal' = ホクサイ, 'heavy' = フィンセント).
 * Uses WeakMap memoization for zero per-frame allocations.
 */
export function resolveBrushArchetype(weapon) {
  if (!weapon || typeof weapon !== 'object') return BRUSH_ARCHETYPES.normal;
  const actorName =
    weapon.sourceMainActor ||
    weapon.catalogRecord?.sourceActor ||
    weapon.catalogRecord?.sourceMainActor ||
    '';
  const wId = typeof weapon.id === 'string' ? weapon.id : '';
  const noOpInk = weapon.catalogRecord?.parameters?.WeaponRollParam?.NoOpInkEffect === true;
  const swingFrame = weapon.catalogRecord?.parameters?.WeaponSwingParam?.SwingFrame || 0;

  const cached = _archetypeCache.get(weapon);
  if (
    cached &&
    cached.actorName === actorName &&
    cached.wId === wId &&
    cached.noOpInk === noOpInk &&
    cached.swingFrame === swingFrame
  ) {
    return cached.arch;
  }

  let arch = BRUSH_ARCHETYPES.normal;
  const lowerId = wId.toLowerCase();
  if (
    actorName === 'WeaponBrushHeavy' ||
    lowerId.includes('brush-heavy') ||
    lowerId.includes('brush_heavy') ||
    lowerId.includes('painbrush') ||
    lowerId.includes('fincent') ||
    swingFrame >= 15
  ) {
    arch = BRUSH_ARCHETYPES.heavy;
  } else if (
    actorName === 'WeaponBrushMini' ||
    lowerId.includes('brush-mini') ||
    lowerId.includes('brush_mini') ||
    lowerId.includes('inkbrush') ||
    lowerId.includes('pablo') ||
    noOpInk
  ) {
    arch = BRUSH_ARCHETYPES.mini;
  } else if (
    actorName === 'WeaponBrushNormal' ||
    lowerId.includes('brush-normal') ||
    lowerId.includes('brush_normal') ||
    lowerId.includes('octobrush') ||
    lowerId.includes('hokusai')
  ) {
    arch = BRUSH_ARCHETYPES.normal;
  }

  _archetypeCache.set(weapon, { actorName, wId, noOpInk, swingFrame, arch });
  return arch;
}

/**
 * Returns the effective combat reach for a Brush weapon, breaking the legacy roller=6m cap.
 * DUEL-20261211-BRUSH-EFFREACH (scoped to Octobrush only): for the normal
 * (Octobrush) archetype this returns the pre-existing archetype maxReach (8.6m,
 * blame 33531def6b "1.9-line effective") as a Bot DECISION threshold for starting
 * combat flicks, instead of the legacy Math.max(arch.maxReach, weapon.range*1.04)
 * (=10.92m at the catalog range 10.5). This is not catalog physics: brush
 * weapon.range derives from MainEffectiveRangeUpParam.BaseDistance, swing
 * packets fly range=Infinity, and catalog damage falls off smoothly well past
 * 8.6m (normal 40dmg@3.3m -> 20dmg@14.3m in SwingUnitGroupParam), so a landed
 * 9-10m flick still deals ~30dmg. The threshold is supported only by measured
 * Bot hit rates in logic-only duels (base 8f1c018, seeds 13101..13808, harness
 * combat volleys): Octobrush 8-9m 11/24=46% (11.8 dmg/volley), 9-10m 10/30=33%
 * (9.9), 10-11m 7/33=21% (4.8), 9-12m band 20/81=25% (6.0 dmg/volley) vs 7-8m
 * 17/27=63% (21.6). On an independent set (101..808, reviewer re-parse) the
 * 9-10m bin instead hit 59% in base, so the threshold is a probability/exposure
 * trade-off whose net duel effect for Octobrush was measured positive
 * (+0.171 K/D on 13101..13808, +0.201 on 101..808; reports/inkwave-bot-weapon-duel-20261211.md), not a reach
 * limit. Inkbrush had no consistent net effect (+0.048 / -0.143 on those sets)
 * and Painbrush's legacy formula already equals its cap (max(11.4, 10.5*1.04)
 * =11.4), so mini/heavy keep the legacy formula byte-for-byte in decisions.
 * Regression test: patches/splatoon3/tests/bot-brush-20261211.test.mjs.
 */
export function resolveBrushCombatRange(weapon) {
  const arch = resolveBrushArchetype(weapon);
  if (arch.id === 'normal') return arch.maxReach;
  const wr = Number.isFinite(weapon?.range) && weapon.range > 0 ? weapon.range : arch.maxReach;
  return Math.max(arch.maxReach, wr * 1.04);
}

/**
 * Suppresses the common 2.2-3.6s defenseless retreat when a Brush bot has an active
 * visible target inside its killDist with enough ink and HP to finish the duel.
 */
export function shouldBrushAllowCommonRetreat(brain, actor, hpFrac, inkFrac) {
  if (!brain || !actor) return true;
  const seeTimer = Number.isFinite(brain.seeTimer) ? brain.seeTimer : 0;
  if (!brain.target || seeTimer <= 0) return true;
  const tgtPos = seeTimer > 1 + 1e-9
    ? brain.target.pos
    : (brain.hasLastSeen && brain.lastSeenPos ? brain.lastSeenPos : null);
  if (!tgtPos || !actor.pos) return true;
  const dx = tgtPos.x - actor.pos.x;
  const dz = tgtPos.z - actor.pos.z;
  const dist = Math.hypot(dx, dz);
  const arch = resolveBrushArchetype(actor.weapon);
  const safeInk = Number.isFinite(inkFrac) ? inkFrac : 0;
  const safeHp = Number.isFinite(hpFrac) ? hpFrac : 1;
  const commitDist = Math.min(arch.killDist, arch.preferredDist * 1.30);
  if (dist <= commitDist && safeInk >= arch.minCombatInk && safeHp >= 0.24) {
    return false;
  }
  return true;
}

/**
 * Applies authentic, human-like, lightweight Splatoon 3 Brush Turf War painting AI:
 * - Preserves the existing test contract: on enemy ink (groundTeam === 2) when not actively rolling,
 *   enforces a strict fresh rising edge (!actor._prevIntent?.fire) for brush swings.
 * - Inkbrush (パブロ): wide fan swings with relaxed human cadence wobble; uses enemy-ink-immune
 *   fast brush-roll with O(1) triangle-wave zigzag when actively rolling across uninked/enemy turf.
 * - Octobrush (ホクサイ): wide fan painting with periodic ink-recovery dives and brief roll transitions.
 * - Painbrush (フィンセント): respects 23F initial windup (never squid-cancels pending), uses disciplined
 *   4-swing bursts with squid ink recovery to avoid 50F ink-lock exhaustion.
 */
export function applyBrushTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, ctx) {
  const it = actor?.intent;
  if (!brain || !it) return null;
  const wr = actor.weaponRunner;
  const st = ensureBrushState(brain, actor);
  if (actor.alive === false || actor.superJumpState || actor.s3?.squidSpawn) {
    resetBrushTransientState(st, brain);
    it.fire = false;
    it.squid = false;
    return null;
  }
  if (!specialAllowsMain(actor)) {
    resetBrushTransientState(st, brain);
    return null;
  }
  if (it.special || it.sub || wr?.aimingSub) {
    st.dryRefillAim = false;
    st.dryRefillHoldForGrate = false;
    st.rollT = 0;
    st.wantRollTransition = false;
    st.combatRollT = 0;
    st.combatChaining = false;
    it.fire = false;
    it.squid = false;
    return null;
  }
  if (actor.climbing) {
    st.dryRefillAim = false;
    st.dryRefillHoldForGrate = false;
    st.rollT = 0;
    st.wantRollTransition = false;
    st.combatRollT = 0;
    st.combatChaining = false;
    it.fire = false;
    return null;
  }

  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
  inkFrac = Number.isFinite(inkFrac) ? clampVal(inkFrac, 0, 1) : 0;
  const safeBaseYaw = Number.isFinite(baseYaw)
    ? baseYaw
    : (Number.isFinite(actor.yaw) ? actor.yaw : 0);
  const arch = resolveBrushArchetype(actor.weapon);
  const cache = ctx?.cache || brain._turfMultiCache || null;
  const timeLeft = resolveMatchTimeLeft(G, ctx);
  const coolerPending = !!brain._coolerPickupPending;
  const onOwnInk = actor.groundTeam === 1;
  const onEnemyInk = actor.groundTeam === 2;
  const pending = !!wr?.catalogState?.pending;
  const rolling = !!wr?.rolling;
  const cooldown = Number.isFinite(wr?.cooldown) ? wr.cooldown : 0;
  const prevFire = !!actor._prevIntent?.fire;
  const wantPaintNow =
    typeof ctx?.wantPaintNow === 'boolean'
      ? ctx.wantPaintNow
      : Boolean(brain._turfPaintLatch && inkFrac > 0.10 && (brain.paintPause || 0) <= 0);
  const t = Number.isFinite(brain?.t) ? brain.t : 0;
  const ph1 = resolveBrushPhase(brain, actor);
  const suppressStrafe = Boolean(ctx?.suppressStrafe);
  const preserveAim = Boolean(ctx?.preserveAim);
  const isRankedMode = Boolean(ctx?.rankedMode);
  const pathRem = typeof brain._pathRemaining === 'function' ? brain._pathRemaining() : 0;
  const wantRollNow = shouldEnterBrushRoll(
    arch, brain, cache, pathRem, actor, wantMove, wantPaintNow, onOwnInk, onEnemyInk, inkFrac, timeLeft, coolerPending
  );

  // Reset combat-only timers when in turf-paint mode
  st.combatChaining = false;
  st.combatRollT = 0;

  if (st.paintPauseT > 0) {
    st.paintPauseT = Math.max(0, st.paintPauseT - stepDt);
  }

  // 1. Mid-windup (especially Painbrush 23F initial SwingFrame): never interrupt with squid.
  //    Hold fire ONLY when intentionally transitioning into brush-roll so rollHoldBroken stays false.
  //    Maintain continuous sweep aimOut during windup so projectiles release along the smooth fan!
  if (pending) {
    if (st.wantRollTransition && wantRollNow) {
      it.fire = true;
      it.squid = false;
      return null;
    }
    st.wantRollTransition = false;
    it.fire = false;
    it.squid = false;
    if (ctx && !Object.isFrozen(ctx)) ctx.holdKid = true;
    if (st.dryRefillAim && !preserveAim && !isRankedMode && !brain.target && !coolerPending) {
      // The dry refill shot is paid at press but uses the live aim at the
      // end of Painbrush's windup. Do not turn it into a normal sweep.
      if (st.dryRefillHoldForGrate) {
        if (ctx && !Object.isFrozen(ctx)) ctx.suppressStrafe = true;
        brain._dryRefillBrakeAt = brain.t;
        setMove(move, 0, 0);
      }
      st.aimOut.wantYaw = safeBaseYaw;
      st.aimOut.wantPitch = -0.71;
      return st.aimOut;
    }
    applyBrushPaintStrafe(brain, G, actor, arch, st, cache, ctx, move, wantMove, safeBaseYaw, stepDt, ph1, suppressStrafe);
    return computeBrushSweepAim(st, arch, safeBaseYaw, cache, ctx, stepDt, t, ph1, preserveAim);
  }

  st.dryRefillAim = false;
  st.dryRefillHoldForGrate = false;
  // 2. Active brush-roll mobility (ZR held after swing -> wr.rolling === true)
  if (rolling) {
    st.wantRollTransition = false;
    st.rollT += stepDt;
    const areaAlreadyOwn =
      cache?.multiActive &&
      (cache.effOwn >= 0.65 || (cache.sampledMidOwn || 0) >= 0.65) &&
      cache.effEnemy < 0.04 &&
      onOwnInk;
    const keepRolling =
      wantMove &&
      inkFrac > arch.rollMinInk &&
      st.rollT < arch.rollHoldPaintMax &&
      !areaAlreadyOwn &&
      (arch.ignoresEnemyInkOnRoll ? (onEnemyInk || (!onOwnInk && !wantPaintNow)) : false);

    if (keepRolling) {
      it.fire = true;
      it.squid = false;
      if (ctx) ctx.strafeHandled = true;
      // Gentle O(1) triangle-wave weave while rolling so movement is human, never a rigid straight line
      if (!suppressStrafe && move && typeof move.x === 'number') {
        const weave = triWave(t * arch.zigzagFreq * 0.50 + ph1) * (arch.ignoresEnemyInkOnRoll ? 0.14 : 0.12);
        const fx = Math.sin(safeBaseYaw);
        const fz = Math.cos(safeBaseYaw);
        const rx = Math.cos(safeBaseYaw);
        const rz = -Math.sin(safeBaseYaw);
        const mx = fx + rx * weave;
        const mz = fz + rz * weave;
        const ml = Math.hypot(mx, mz);
        if (ml > 1e-4) setMove(move, mx / ml, mz / ml);
      }
      return null;
    }

    // End roll cleanly and transition to squid swim recovery if on own ink
    st.rollT = 0;
    st.swimGapT = onOwnInk ? arch.rollSwimGapOwn : 0;
    it.fire = false;
    if (!coolerPending && onOwnInk && wantMove) {
      it.squid = true;
    }
    return null;
  }
  st.rollT = 0;

  // 3. Post-roll squid recovery gap (skip if suddenly standing on enemy ink)
  if (st.swimGapT > 0) {
    st.swimGapT = Math.max(0, st.swimGapT - stepDt);
    if (!onEnemyInk) {
      it.fire = false;
      if (!coolerPending && onOwnInk && wantMove) it.squid = true;
      return null;
    }
    st.swimGapT = 0;
  }

  // 4. Existing test contract: enemy-ink movement foot clearing ALWAYS enforces a strict fresh edge
  //    when not actively rolling and not in normal turf-painting latch (except Inkbrush long enemy-ink roll).
  if (!wantPaintNow && onEnemyInk && wantMove && inkFrac > 0.08) {
    if (wantRollNow) {
      if (actor.form === 'squid') {
        actor._s3BotFormIntentBypass = true;
        it.fire = false;
        it.squid = false;
        return null;
      }
      if (st.wantRollTransition) {
        it.fire = true;
        it.squid = false;
        return null;
      }
      if (cooldown <= EPS && !prevFire) {
        st.wantRollTransition = true;
        it.fire = true;
        it.squid = false;
        return null;
      }
      it.fire = false;
      it.squid = false;
      return null;
    }
    st.wantRollTransition = false;
    it.fire = cooldown <= EPS && !prevFire;
    if (it.fire) it.squid = false;
    return null;
  }

  const resumeLatePaint = timeLeft <= 6.5 && inkFrac >= arch.minPaintInk;
  // A recovering Painbrush with an active route can walk off the grate;
  // a dry swing from its top cannot refill the ink below its feet.
  if (st.paintRecovering && arch.hasHeavyWindup && !isRankedMode && !preserveAim &&
      !brain.target && !coolerPending && actor.ground?.grate && wantMove && inkFrac < arch.inkRecoverTrigger && !resumeLatePaint) {
    it.fire = false;
    it.squid = false;
    return null;
  }

  // 5. Ink recovery hysteresis (critical for Painbrush 4.8% & 50F lock, and Octobrush 2.7%)
  if (st.paintRecovering) {
    if (inkFrac >= arch.inkRecoverTarget || resumeLatePaint) {
      st.paintRecovering = false;
      st.paintSwings = 0;
      st.emergeStuckFrames = 0;
    } else if (onOwnInk) {
      it.fire = false;
      if (!coolerPending) it.squid = true;
      // Slow drift for heavy/mini so they stay on own ink; Octobrush keeps swim mobility in contested mid
      if (arch.id !== 'normal' && pathRem <= 3.5 && move && typeof move.x === 'number') setMove(move, move.x * 0.20, move.z * 0.20);
      return null;
    } else if (inkFrac >= arch.minPaintInk || (arch.hasHeavyWindup && ctx?.dryRefillBand)) {
      // Painbrush's 16% reserve is for sustained painting, not a single
      // recovery swing. Otherwise the 12–16% dry band repeatedly drops the latch.
      if (inkFrac < arch.minPaintInk && (!ctx.dryRefillReady || (wantMove && dryRefillLaneAhead(brain, G, actor, move)))) {
        it.fire = false;
        it.squid = false;
        return null;
      }
      // Sliding off the refill lane used to clear the Octobrush recovery
      // latch. Below the entry threshold that caused a no-action loop:
      // re-enter recovery on dry ground, immediately abandon it, repeat.
      // Clear footing with a fresh swing. Octobrush keeps its route aim;
      // the other two brushes keep their existing downward pitch.
      if (actor.form === 'squid') {
        actor._s3BotFormIntentBypass = true;
        it.fire = false;
        it.squid = false;
        return null;
      }
      if (!prevFire && cooldown <= EPS) {
        const dryRefillAim = !preserveAim && arch.hasHeavyWindup && ctx?.dryRefillReady &&
          inkFrac < arch.minPaintInk && !isRankedMode && !brain.target && !coolerPending;
        const grate = dryRefillAim ? dryRefillGrateAhead(G, actor, move, stepDt, ctx?.playerPhysics) : 0;
        it.fire = grate !== 2;
        it.squid = false;
        if (grate === 2 || preserveAim || arch.id === 'normal') return null;
        st.dryRefillAim = dryRefillAim;
        st.dryRefillHoldForGrate = grate === 1;
        if (st.dryRefillHoldForGrate) {
          if (ctx && !Object.isFrozen(ctx)) ctx.suppressStrafe = true;
          brain._dryRefillBrakeAt = brain.t;
          setMove(move, 0, 0);
        }
        const out = st.aimOut;
        out.wantYaw = safeBaseYaw;
        out.wantPitch = st.dryRefillAim ? -0.71 : -0.35;
        return out;
      }
      it.fire = false;
      it.squid = false;
      return null;
    } else {
      // Below single-swing ink on dry ground: release to bots.js refill pathing
      st.paintRecovering = false;
      it.fire = false;
      it.squid = false;
      return null;
    }
  } else if (
    inkFrac < arch.inkRecoverTrigger &&
    !(onEnemyInk && inkFrac > 0.08) &&
    !resumeLatePaint
  ) {
    st.paintRecovering = true;
    st.paintSwings = 0;
    st.emergeStuckFrames = 0;
    it.fire = false;
    if (!coolerPending && onOwnInk) {
      it.squid = true;
      if (arch.id !== 'normal' && pathRem <= 3.5 && move && typeof move.x === 'number') setMove(move, move.x * 0.20, move.z * 0.20);
    }
    return null;
  }

  // 6. Sector-done early squid transit: only skip painting when near & mid turf are genuinely painted
  //    (>= 70% effOwn and >= 68% near/mid with <= 1 unpainted sector) for mini/heavy; normal preserves PR#2086 gate.
  const effectiveDoneOwn = Math.max(arch.sectorDoneOwn, 0.70);
  const effectivePatchOwn = 0.68;
  const sectorDone = cache?.multiActive
    ? (arch.id === 'normal'
      ? cache.effOwn >= arch.sectorDoneOwn
      : (
          cache.effOwn >= effectiveDoneOwn &&
          (cache.nearOwn ?? 1) >= effectivePatchOwn &&
          (cache.sampledMidOwn ?? 1) >= effectivePatchOwn &&
          !cache.nearUnpainted &&
          (ctx?.shapeActiveCount ?? 0) <= 1
        ))
    : false;
  if (
    !isRankedMode &&
    onOwnInk &&
    wantMove &&
    pathRem > 5.5 &&
    cache?.multiActive &&
    sectorDone &&
    cache.effEnemy < 0.04 &&
    timeLeft > 6.5
  ) {
    st.paintSwings = 0;
    st.wantRollTransition = false;
    it.fire = false;
    if (!coolerPending) it.squid = true;
    return null;
  }

  // 7. No paint needed right now -> tactical brush-roll on long dry travel (mini/normal), else squid swim
  if (!wantPaintNow || inkFrac <= 0.08) {
    if (wantRollNow && inkFrac > 0.08) {
      if (actor.form === 'squid') {
        actor._s3BotFormIntentBypass = true;
        it.fire = false;
        it.squid = false;
        return null;
      }
      if (st.wantRollTransition) {
        it.fire = true;
        it.squid = false;
        return null;
      }
      if (cooldown <= EPS && !prevFire) {
        st.wantRollTransition = true;
        it.fire = true;
        it.squid = false;
        return null;
      }
      it.fire = false;
      it.squid = false;
      return null;
    }
    st.wantRollTransition = false;
    it.fire = false;
    const canSwimTransit = typeof brain._pathRemaining !== 'function' || pathRem > 4.5;
    if (!coolerPending && onOwnInk && wantMove && canSwimTransit) it.squid = true;
    return null;
  }

  // 8. Tap-swing execution with strict fresh edge (!prevFire) and human rhythm micro-variation
  if (actor.form === 'squid') {
    actor._s3BotFormIntentBypass = true;
    st.wantRollTransition = false;
    if (st.emergeStuckFrames >= 1) {
      // Frame 2+ still submerged (e.g., outer transit rule overwrote it.squid=true when !it.fire):
      // issue a 1-frame fire pulse so action-emerge breaks the squid deadlock immediately.
      st.emergeStuckFrames = 0;
      it.fire = true;
      it.squid = false;
      applyBrushPaintStrafe(brain, G, actor, arch, st, cache, ctx, move, wantMove, safeBaseYaw, stepDt, ph1, suppressStrafe);
      return computeBrushSweepAim(st, arch, safeBaseYaw, cache, ctx, stepDt, t, ph1, preserveAim);
    }
    // Frame 1: emerge cleanly before firing so the 1-frame rising edge is not swallowed by emergeDelay
    st.emergeStuckFrames = 1;
    it.fire = false;
    it.squid = false;
    if (ctx && !Object.isFrozen(ctx)) ctx.holdKid = true;
    return null;
  }
  st.emergeStuckFrames = 0;
  if (prevFire || cooldown > (arch.preBufferCd ?? 0.05)) {
    if (st.wantRollTransition && wantRollNow) {
      it.fire = true;
      it.squid = false;
      return null;
    }
    st.wantRollTransition = false;
    it.fire = false;
    // Keep kid form during rapid tap cadence and maintain continuous sweep aimOut + coordinated strafe
    it.squid = false;
    if (ctx && !Object.isFrozen(ctx)) ctx.holdKid = true;
    applyBrushPaintStrafe(brain, G, actor, arch, st, cache, ctx, move, wantMove, safeBaseYaw, stepDt, ph1, suppressStrafe);
    return computeBrushSweepAim(st, arch, safeBaseYaw, cache, ctx, stepDt, t, ph1, preserveAim);
  }

  // Small human cadence jitter in calm turfing (bypassed in enemy ink or final 6.5s rush)
  if (!onEnemyInk && timeLeft > 6.5 && st.paintPauseT > EPS) {
    it.fire = false;
    it.squid = false;
    applyBrushPaintStrafe(brain, G, actor, arch, st, cache, ctx, move, wantMove, safeBaseYaw, stepDt, ph1, suppressStrafe);
    return computeBrushSweepAim(st, arch, safeBaseYaw, cache, ctx, stepDt, t, ph1, preserveAim);
  }

  it.fire = true;
  it.squid = false;
  st.paintSwings++;
  // Schedule next subtle human micro-pause (0 .. paintCadenceJitter) using O(1) triangle wave
  const wave01 = 0.5 + 0.5 * triWave(t * 2.1 + ph1 * 1.7 + st.paintSwings * 0.29);
  st.paintPauseT = wave01 * arch.paintCadenceJitter;

  // 9. Continuous shape-driven horizontal sweep aim + coordinated lateral strafe (zero allocation)
  applyBrushPaintStrafe(brain, G, actor, arch, st, cache, ctx, move, wantMove, safeBaseYaw, stepDt, ph1, suppressStrafe);
  return computeBrushSweepAim(st, arch, safeBaseYaw, cache, ctx, stepDt, t, ph1, preserveAim);
}

/**
 * Computes a continuous, shape-driven horizontal fan sweep (reusing st.aimOut, zero allocation).
 * Eliminates the 1-frame aimOut vs botStabilizeTurfAim oscillator clash and per-swing phase jumps.
 */
function computeBrushSweepAim(st, arch, safeBaseYaw, cache, ctx, stepDt, t, ph1, preserveAim) {
  st.sweepPhase += stepDt * (arch.paintSweepFreq || 2.0);
  const sweepNorm = triWave((st.sweepPhase + ph1) * (1 / (Math.PI * 2)));
  const maxAmp = arch.paintSweepAmp;
  let targetOff;

  if (
    ctx?.shapeActive &&
    (ctx.shapeActiveCount || 0) > 0 &&
    Number.isFinite(ctx.shapeLeftYaw) &&
    Number.isFinite(ctx.shapeRightYaw)
  ) {
    const rawL = wrapAngle(ctx.shapeLeftYaw - safeBaseYaw);
    const rawR = wrapAngle(ctx.shapeRightYaw - safeBaseYaw);
    const lo = clampVal(Math.min(rawL, rawR), -maxAmp, maxAmp);
    const hi = clampVal(Math.max(rawL, rawR), -maxAmp, maxAmp);
    const span = hi - lo;
    if (span > 0.10) {
      targetOff = lo + span * (0.5 + 0.5 * sweepNorm);
    } else {
      const centerOff = Number.isFinite(ctx.shapeCenterYaw)
        ? clampVal(wrapAngle(ctx.shapeCenterYaw - safeBaseYaw), -maxAmp, maxAmp)
        : 0.5 * (lo + hi);
      targetOff = clampVal(centerOff + sweepNorm * maxAmp * 0.38, -maxAmp, maxAmp);
    }
  } else if (cache?.multiActive) {
    const leftNeed = clampVal(cache.leftNeed || 0, 0, 1);
    const rightNeed = clampVal(cache.rightNeed || 0, 0, 1);
    const flankDiff = leftNeed - rightNeed;
    const maxFlank = Math.max(leftNeed, rightNeed);
    let dynAmp = maxAmp;
    let centerBias = 0;
    if (Math.abs(flankDiff) > 0.18) {
      dynAmp = maxAmp * 0.55;
      centerBias = flankDiff * maxAmp * 0.65;
    } else if (maxFlank < 0.22) {
      dynAmp = maxAmp * 0.38;
    }
    targetOff = clampVal(centerBias + sweepNorm * dynAmp, -maxAmp, maxAmp);
  } else {
    const flankBias = Number.isFinite(cache?.flankBias) ? clampVal(cache.flankBias, -0.32, 0.32) : 0;
    targetOff = clampVal(sweepNorm * maxAmp * 0.78 + flankBias, -maxAmp, maxAmp);
  }

  const alpha = Math.min(1, stepDt * 12);
  st.smoothSweepYaw += (targetOff - st.smoothSweepYaw) * alpha;
  if (preserveAim) return null;

  const pitchWobble = Math.sin(t * 1.1 + ph1 * 0.6) * 0.010;
  let wantPitch = arch.paintPitch + pitchWobble;
  if (ctx?.highGroundDrop) {
    const dropClamp = Number.isFinite(ctx.currentWantPitch) ? ctx.currentWantPitch : -0.08;
    wantPitch = Math.min(wantPitch, dropClamp);
  }
  const out = st.aimOut;
  out.wantYaw = safeBaseYaw + st.smoothSweepYaw;
  out.wantPitch = wantPitch;
  return out;
}

/**
 * Coordinates lateral strafe ("レーンずらし塗り") with unpainted flank geometry via Track A's
 * resolvePathStrafeScale (capped <= 0.55, zeroed on noProg / slope / water) and marks ctx.strafeHandled.
 */
function applyBrushPaintStrafe(brain, G, actor, arch, st, cache, ctx, move, wantMove, safeBaseYaw, stepDt, ph1, suppressStrafe) {
  if (ctx) ctx.strafeHandled = true;
  if (suppressStrafe || !wantMove || !move || typeof move.x !== 'number') return;
  const pathScale = typeof resolvePathStrafeScale === 'function'
    ? resolvePathStrafeScale(brain, G, actor, actor.weapon, 'brush', ctx)
    : 0.18;
  const strafeRatio = arch.paintStrafe * pathScale;
  if (strafeRatio <= 1e-4) return;

  let targetSign = 0;
  if (cache?.multiActive) {
    const leftNeed = cache.leftNeed || 0;
    const rightNeed = cache.rightNeed || 0;
    const flankDiff = leftNeed - rightNeed;
    if (Math.abs(flankDiff) > 0.16) {
      targetSign = clampVal(flankDiff * 1.15, -0.85, 0.85);
    } else if (Math.max(leftNeed, rightNeed) > 0.30) {
      targetSign = triWave((Number.isFinite(brain?.t) ? brain.t : 0) * 0.45 + ph1) * 0.65;
    }
  }
  st.smoothStrafeSign += (targetSign - st.smoothStrafeSign) * Math.min(1, stepDt * 2.5);
  if (Math.abs(st.smoothStrafeSign) < 0.04) return;

  const perpX = Math.cos(safeBaseYaw) * st.smoothStrafeSign;
  const perpZ = -Math.sin(safeBaseYaw) * st.smoothStrafeSign;
  const nx = move.x + perpX * strafeRatio;
  const nz = move.z + perpZ * strafeRatio;
  const nl = Math.hypot(nx, nz);
  if (nl > 1e-4) setMove(move, nx / nl, nz / nl);
}

function shouldEnterBrushRoll(
  arch, brain, cache, pathRem, actor, wantMove, wantPaintNow, onOwnInk, onEnemyInk, inkFrac, timeLeft, coolerPending
) {
  if (!wantMove || coolerPending || actor.grounded === false) return false;
  if (inkFrac < arch.rollMinInk + 0.08 || timeLeft <= 5.0) return false;
  if ((brain?.noProg || 0) >= 0.25) return false;
  // Never trigger brush-roll while actively flat-painting calm turf (R2 C6-R1 / C6-8)
  if (wantPaintNow && !onEnemyInk && pathRem <= 10.0) return false;
  // Painbrush (heavy) and Octobrush (normal) stay on wide fan swings + fast squid transit
  if (arch.id === 'heavy' || arch.id === 'normal') return false;
  if (arch.id === 'mini') {
    // Tap-swing paints faster than rolling; use 11.3m/s roll on long non-painting enemy-ink or dry unpainted transit
    if (onEnemyInk && !wantPaintNow && pathRem > 8.5) return true;
    const aheadOwn = cache?.multiActive
      ? Math.max(cache.effOwn || 0, cache.sampledMidOwn || 0)
      : 0;
    return !onOwnInk && !wantPaintNow && pathRem > 10.5 && (!cache?.multiActive || aheadOwn < 0.30) && inkFrac > 0.38;
  }
  return false;
}

/** Change Inkbrush locomotion only after the existing AI has selected retreat. */
export function applyInkbrushRetreatRoll(brain, actor, inkFrac, wantMove) {
  const it = actor?.intent;
  const wr = actor?.weaponRunner;
  if (!brain || !it || !wr || brain.mode !== 'retreat' || !wantMove ||
      actor.alive === false || actor.superJumpState || actor.climbing ||
      !specialAllowsMain(actor) || it.sub || it.special || wr.aimingSub ||
      brain._bombAim || brain._releaseBomb ||
      actor.groundTeam !== 2 || !Number.isFinite(inkFrac)) return false;
  const arch = resolveBrushArchetype(actor.weapon);
  if (!arch.ignoresEnemyInkOnRoll || inkFrac <= arch.rollMinInk) return false;
  // Emerge, then use a fresh Fire edge. Holding a legal swing leads to rolling.
  actor._s3BotFormIntentBypass = true;
  brain.dodgeCd = Math.max(brain.dodgeCd || 0, 0.25);
  it.squid = false;
  const prevFire = !!actor._prevIntent?.fire;
  if (actor.form === 'squid' || actor.grounded === false) {
    it.fire = false;
  } else if (wr.rolling || (prevFire && (wr.catalogState?.pending || wr.cooldown > EPS))) {
    it.fire = true;
  } else {
    it.fire = !prevFire && !wr.catalogState?.pending && (wr.cooldown || 0) <= EPS;
  }
  return true;
}

/**
 * Applies authentic, human-like, lightweight Splatoon 3 Brush combat AI:
 * - Zero cheats: preserves ctx.wantYaw/wantPitch aimError, never peeks hidden targets, never mutates weapon stats.
 * - Inkbrush (パブロ): zigzag flanking approach (squid on own ink, enemy-ink-immune roll if rolling on enemy ink),
 *   rapid close-range swings, and evasive disengage at low HP.
 * - Octobrush (ホクサイ): squid-swim ambush/approach, wide lateral strafe-swings in 3-shot range to break
 *   enemy tracking while landing wide horizontal splashes.
 * - Painbrush (フィンセント): strict reach/aim discipline before committing the 23F initial SwingFrame windup;
 *   never squid-cancels during pending windup; chains fast 14F follow-up swings while target stays in reach;
 *   cuts swings early and resets if enemy escapes range or ink runs low.
 */
export function applyBrushCombat(brain, G, actor, dt, move, ctx) {
  const it = actor?.intent;
  const wr = actor?.weaponRunner;
  if (!brain || !it || !wr) return null;
  brain._brushHoldKid = false;

  const st = ensureBrushState(brain, actor);
  if (actor.alive === false || actor.superJumpState) {
    resetBrushTransientState(st, brain);
    it.fire = false;
    it.squid = false;
    return null;
  }
  if (!specialAllowsMain(actor)) {
    resetBrushTransientState(st, brain);
    return null;
  }
  if (it.special || it.sub || wr.aimingSub) {
    st.rollT = 0;
    st.combatRollT = 0;
    st.combatChaining = false;
    it.fire = false;
    it.squid = false;
    return null;
  }
  if (actor.climbing) {
    st.rollT = 0;
    st.combatRollT = 0;
    st.combatChaining = false;
    it.fire = false;
    return null;
  }

  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
  const arch = resolveBrushArchetype(actor.weapon);

  const dist = Number.isFinite(ctx?.dist) && ctx.dist >= 0 ? ctx.dist : 6;
  const dx = Number.isFinite(ctx?.dx) ? ctx.dx : 0;
  const dz = Number.isFinite(ctx?.dz) ? ctx.dz : 1;
  const dy = Number.isFinite(ctx?.dy) ? ctx.dy : 0;
  const enemyVisible = !!ctx?.enemyVisible;
  const aimed = !!ctx?.aimed;
  const off = Number.isFinite(ctx?.off) ? ctx.off : (aimed ? 0.06 : 0.45);
  const inkFrac = typeof ctx?.inkFrac === 'number'
    ? (Number.isFinite(ctx.inkFrac) ? clampVal(ctx.inkFrac, 0, 1) : 0)
    : 1;
  const wantYaw = Number.isFinite(ctx?.wantYaw)
    ? ctx.wantYaw
    : (Number.isFinite(brain.aimYaw) ? brain.aimYaw : 0);
  const wantPitch = Number.isFinite(ctx?.wantPitch)
    ? ctx.wantPitch
    : (Number.isFinite(brain.aimPitch) ? brain.aimPitch : 0);

  const horizLen = Math.hypot(dx, dz);
  const denom = Math.max(dist, horizLen, 0.01);
  const nx = dx / denom;
  const nz = dz / denom;
  const onOwnInk = actor.groundTeam === 1;
  const onEnemyInk = actor.groundTeam === 2;
  const hpFrac = Number.isFinite(actor.hp) ? actor.hp / 100 : 1;
  const pending = !!wr.catalogState?.pending;
  const rolling = !!wr.rolling;
  const cooldown = Number.isFinite(wr.cooldown) ? wr.cooldown : 0;
  const prevFire = !!actor._prevIntent?.fire;
  const reactReady = (Number.isFinite(brain.react) ? brain.react : 0) <= 0;
  const t = Number.isFinite(brain?.t) ? brain.t : 0;
  const ph1 = resolveBrushPhase(brain, actor);

  // Reset turf-only timers on combat entry
  brain._brushHoldKid = false;
  st.rollT = 0;
  st.swimGapT = 0;
  st.wantRollTransition = false;
  st.smoothSweepYaw = 0;
  st.smoothStrafeSign = 0;
  st.paintRecovering = false;
  st.dryRefillAim = false;
  st.dryRefillHoldForGrate = false;
  st.emergeStuckFrames = 0;


  // Single source of truth for sections 2/3/3b/5/6/8 below
  // (DUEL-20261211-BRUSH-EFFREACH: wired through
  // resolveBrushCombatRange instead of duplicating arch.maxReach inline;
  // Octobrush-only threshold, mini/heavy legacy — see that function's comment
  // for the honest hit-rate justification). Navigation is untouched: the
  // dispatcher still derives its managed window from weapon.range directly.
  // Decision only; weapon stats untouched.
  const maxReach = resolveBrushCombatRange(actor.weapon);

  // O(1) human zigzag lateral sign & amplitude modulation
  const baseSide =
    Number.isFinite(brain.strafeS) && brain.strafeS !== 0
      ? brain.strafeS
      : (Number.isFinite(brain.strafe) && brain.strafe !== 0 ? brain.strafe : 0.75);
  const zigWave = triWave(t * arch.zigzagFreq + ph1);
  // Blend brain's strafe direction with smooth triangle-wave oscillation for natural evasiveness
  const lateralSign = (baseSide >= 0 ? 1 : -1) * (0.20 + 0.80 * zigWave);

  // 1. Mid-windup (critical for Painbrush 23F initial windup):
  //    NEVER cancel with squid; release fire so we don't accidentally drop into roll; step/strafe gently.
  if (pending) {
    brain._brushHoldKid = true;
    if (arch.hasHeavyWindup) {
      brain.dodgeCd = Math.max(brain.dodgeCd || 0, 0.25);
    }
    if (st.combatRollTransition && arch.ignoresEnemyInkOnRoll && onEnemyInk && inkFrac > arch.rollMinInk) {
      it.fire = true;
      it.squid = false;
      return null;
    }
    st.combatRollTransition = false;
    it.fire = false;
    it.squid = false;
    const fwd = arch.hasHeavyWindup ? (dist > arch.preferredDist + 1.0 ? 0.0 : -0.35) : (dist > arch.preferredDist ? 0.55 : -0.15);
    const mvx = nx * fwd - nz * lateralSign * 0.80;
    const mvz = nz * fwd + nx * lateralSign * 0.80;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 1e-4) setMove(move, mvx / ml, mvz / ml);
    st.combatChaining = true;
    return null;
  }

  // 2. Low-HP disengage / reset when outside immediate kill distance (stricter when outranged past maxReach)
  const disengageDist = arch.hasHeavyWindup ? arch.preferredDist * 0.85 : arch.killDist * 0.85;
  const effRetreatHp = dist > maxReach + 0.5
    ? (arch.id === 'mini' ? 0.54 : arch.id === 'heavy' ? 0.44 : arch.retreatHpFrac)
    : arch.retreatHpFrac;
  if (hpFrac < effRetreatHp && enemyVisible && dist > disengageDist) {
    st.combatChaining = false;
    // Evade diagonally away with zigzag wobble
    const mvx = -nx * 0.76 - nz * lateralSign * 0.65;
    const mvz = -nz * 0.76 + nx * lateralSign * 0.65;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 1e-4) setMove(move, mvx / ml, mvz / ml);

    if (rolling && arch.ignoresEnemyInkOnRoll && !onOwnInk && inkFrac > arch.rollMinInk && st.combatRollT < arch.rollHoldCombatMax) {
      // Inkbrush: keep high-speed enemy-ink-immune roll to escape cleanly
      st.combatRollT += stepDt;
      brain._brushHoldKid = true;
      brain.dodgeCd = Math.max(brain.dodgeCd || 0, 0.25);
      it.fire = true;
      it.squid = false;
    } else if (arch.ignoresEnemyInkOnRoll && onEnemyInk && inkFrac > arch.rollMinInk && st.combatRollT < arch.rollHoldCombatMax) {
      // Inkbrush: initiate enemy-ink-immune roll escape even if not yet rolling
      brain._brushHoldKid = true;
      brain.dodgeCd = Math.max(brain.dodgeCd || 0, 0.25);
      it.squid = false;
      if (actor.form === 'squid') {
        actor._s3BotFormIntentBypass = true;
        st.combatRollTransition = false;
        it.fire = false;
      } else if (st.combatRollTransition) {
        it.fire = true;
      } else if (cooldown <= EPS && !prevFire) {
        st.combatRollTransition = true;
        it.fire = true;
      } else {
        it.fire = false;
      }
    } else {
      st.combatRollTransition = false;
      st.combatRollT = 0;
      it.fire = false;
      if (onOwnInk) it.squid = true;
    }
    return null;
  }

  // 3. Active brush-roll in combat:
  //    - Inkbrush can zigzag-roll across enemy/uninked turf to close distance until inside killDist.
  //    - Octobrush / Painbrush exit rolling quickly to swing or squid-reposition (Painbrush has 23F restart!).
  if (rolling) {
    st.combatRollTransition = false;
    st.combatRollT += stepDt;
    const wantContinueRoll =
      arch.ignoresEnemyInkOnRoll &&
      enemyVisible &&
      !onOwnInk &&
      dist > arch.killDist * 0.92 &&
      dist < maxReach + 7.5 &&
      inkFrac > arch.rollMinInk &&
      st.combatRollT < arch.rollHoldCombatMax;

    if (wantContinueRoll) {
      brain._brushHoldKid = true;
      brain.dodgeCd = Math.max(brain.dodgeCd || 0, 0.25);
      it.fire = true;
      it.squid = false;
      const mvx = nx * 0.68 - nz * lateralSign * arch.zigzagAmp;
      const mvz = nz * 0.68 + nx * lateralSign * arch.zigzagAmp;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 1e-4) setMove(move, mvx / ml, mvz / ml);
      return null;
    }

    // Lift brush to return to swings or squid swim
    st.combatRollT = 0;
    it.fire = false;
    it.squid = false;
    return null;
  }
  st.combatRollT = 0;

  // 3b. Inkbrush spontaneous enemy-ink flank roll approach (closes into 4-shot killDist at 1.98 DU/F)
  if (
    arch.ignoresEnemyInkOnRoll &&
    enemyVisible &&
    onEnemyInk &&
    dist > arch.killDist + 0.6 &&
    dist < maxReach + 6.5 &&
    inkFrac > arch.rollMinInk + 0.10
  ) {
    brain._brushHoldKid = true;
    brain.dodgeCd = Math.max(brain.dodgeCd || 0, 0.25);
    const flankDir = ((ph1 >= 3.14 ? 1 : -1) * (baseSide >= 0 ? 1 : -1));
    const mvx = nx * 0.46 - nz * flankDir * 0.89;
    const mvz = nz * 0.46 + nx * flankDir * 0.89;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 1e-4) setMove(move, mvx / ml, mvz / ml);
    it.squid = false;
    if (actor.form === 'squid') {
      actor._s3BotFormIntentBypass = true;
      st.combatRollTransition = false;
      it.fire = false;
      return null;
    }
    if (st.combatRollTransition) {
      it.fire = true;
      return null;
    }
    if (cooldown <= EPS && !prevFire) {
      st.combatRollTransition = true;
      it.fire = true;
      return null;
    }
    it.fire = false;
    return null;
  }
  st.combatRollTransition = false;

  // 4. Target not visible: never wall-hack or peek live target positions; reposition/recover cleanly
  if (!enemyVisible) {
    st.combatChaining = false;
    it.fire = false;
    if (onOwnInk && dist > arch.preferredDist) {
      it.squid = true;
    }
    return null;
  }

  // 5. Determine whether we are in effective swing engagement range & aim envelope
  const inKillZone = dist <= arch.killDist;
  const inReach = dist <= maxReach;
  // Painbrush: stricter initial commitment (don't eat 23F windup out of range), looser once chaining swings
  const aimOk = aimed || off < (arch.hasHeavyWindup && !st.combatChaining ? arch.aimTolerance * 0.85 : arch.aimTolerance);
  const canSwing =
    reactReady &&
    inReach &&
    aimOk &&
    inkFrac >= arch.minCombatInk &&
    // Painbrush: if target fled past effective reach while chaining, stop swinging and reset
    (!arch.hasHeavyWindup || dist <= maxReach);

  // 6. Combat movement: evasive zigzag approach or lateral strafe-dueling (never straight-line robotic charge)
  if (dist > arch.preferredDist + 1.1) {
    // Closing distance on a dynamic zigzag vector
    const fwdWeight = dist > maxReach ? 0.78 : 0.62;
    const sideWeight = dist > maxReach ? arch.zigzagAmp * 0.78 : arch.zigzagAmp;
    const mvx = nx * fwdWeight - nz * lateralSign * sideWeight;
    const mvz = nz * fwdWeight + nx * lateralSign * sideWeight;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 1e-4) setMove(move, mvx / ml, mvz / ml);
  } else if (dist < arch.preferredDist * 0.55 && arch.hasHeavyWindup) {
    // Painbrush: backpedal slightly while strafing so enemy doesn't slip behind narrow close-up sector
    const mvx = -nx * 0.38 - nz * lateralSign * 0.88;
    const mvz = -nz * 0.38 + nx * lateralSign * 0.88;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 1e-4) setMove(move, mvx / ml, mvz / ml);
  } else {
    // Inside preferred combat zone: active lateral weaving to throw off enemy aim
    const fwdWeight = inKillZone
      ? 0.18
      : (arch.id === 'mini' ? 0.68 : arch.id === 'normal' ? 0.62 : 0.38);
    const mvx = nx * fwdWeight - nz * lateralSign * arch.zigzagAmp;
    const mvz = nz * fwdWeight + nx * lateralSign * arch.zigzagAmp;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 1e-4) setMove(move, mvx / ml, mvz / ml);
  }

  // 7. Execute combat tap-swings (fresh rising edge required every swing)
  if (canSwing) {
    brain._brushHoldKid = true;
    if (actor.form === 'squid') {
      actor._s3BotFormIntentBypass = true;
      if (st.combatEmergeFrames >= 1) {
        // Frame 2+ still submerged (e.g., dist > 6.9m legacy roller range overwrote it.squid=true):
        // pulse fire so action-emerge immediately pops into kid form.
        st.combatEmergeFrames = 0;
        it.fire = true;
        it.squid = false;
        return null;
      }
      // Frame 1: emerge cleanly before firing so the 1-frame rising edge is not swallowed by emergeDelay
      st.combatEmergeFrames = 1;
      it.fire = false;
      it.squid = false;
      return null;
    }
    st.combatEmergeFrames = 0;
    if (prevFire || cooldown > (arch.preBufferCd ?? 0.05)) {
      it.fire = false;
      it.squid = false;
      return null;
    }


    it.fire = true;
    it.squid = false;
    st.combatChaining = true;


    // Lobbing pitch assist when target is elevated (preserving ctx.wantYaw/wantPitch aimError verbatim!)
    if (dy > 0.65 && arch.elevPitchBias > 0) {
      const out = st.aimOut;
      out.wantYaw = wantYaw;
      out.wantPitch = clampVal(wantPitch + arch.elevPitchBias, -0.45, 0.55);
      return out;
    }
    return null;
  }

  // 8. Out of reach or low ink: stop swinging, swim on own ink to close gap or recover ink
  st.combatChaining = false;
  it.fire = false;
  if (onOwnInk && (dist > maxReach || inkFrac < arch.minCombatInk + 0.06)) {
    it.squid = true;
  } else if (onEnemyInk && inkFrac > 0.14 && (dist > maxReach || !aimOk) && cooldown <= EPS && !prevFire) {
    // Stuck on enemy ink while closing in or re-acquiring aim: fresh-edge foot-clearing flick.
    // DUEL-20261211-BRUSH-EFFREACH: this section-8 paint flick is deliberately
    // NOT gated by the combat-flick threshold above (section 7) for any archetype —
    // on enemy ink the brush cannot swim, so flicking forward paints its own footing
    // to move/swim on; it is not a damaging attack attempt. Suppressing it beyond
    // 8.6m for Octobrush only (Variant B, tested and rejected) changed exploration
    // K/D by -0.014 vs this behaviour (hit% 66.6->62.7, 9-12m band damage 483->92
    // on seeds 13101..13808; reports/inkwave-bot-weapon-duel-20261211.md), so the paint flick stays. Claims about
    // the 8.6m threshold therefore say "combat flick" (section 7), never "no flick".
    it.fire = true;
    it.squid = false;
  }

  return null;
}
