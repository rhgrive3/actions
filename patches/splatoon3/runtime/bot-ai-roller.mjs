// Dedicated Splatoon 3 Roller Bot AI module (Turf War painting & combat).
// Purely operates on bot intent/movement/aim decisions with zero weapon stat cheats,
// zero aimError removal, and zero wall-hack vision.
// All hot paths are O(1) and zero-allocation (reusable per-brain aimOut objects).
//
// Grounded in authentic Splatoon 3 Roller guides & frame data:
// - Splatoon 3 Wiki* Roller family: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%AD%E3%83%BC%E3%83%A9%E3%83%BC%E5%B1%9E
// - Splat Roller:    https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%82%B9%E3%83%97%E3%83%A9%E3%83%AD%E3%83%BC%E3%83%A9%E3%83%BC
// - Carbon Roller:   https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%82%AB%E3%83%BC%E3%83%9C%E3%83%B3%E3%83%AD%E3%83%BC%E3%83%A9%E3%83%BC
// - Dynamo Roller:   https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%80%E3%82%A4%E3%83%8A%E3%83%A2%E3%83%AD%E3%83%BC%E3%83%A9%E3%83%BC
// - Flingza Roller:  https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%B4%E3%82%A1%E3%83%AA%E3%82%A2%E3%83%96%E3%83%AB%E3%83%AD%E3%83%BC%E3%83%A9%E3%83%BC
// - Big Swig Roller: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%AF%E3%82%A4%E3%83%89%E3%83%AD%E3%83%BC%E3%83%A9%E3%83%BC
// - MatchGuy Turf Painting Guide: https://spl3.ink/matchguy-vol03/

import { specialAllowsMain, specialAllowsSub } from './bot-special-movement.mjs';
import { getWeaponTurfOverride } from './bot-ai-weapon-turf-overrides.mjs';
import { LOCK_NO_AUTO_SQUID, LOCK_NO_HIT_HOP, stampCombatLock } from './bot-combat-locks.mjs';

const EPS = 1e-6;
const GOLDEN_ANGLE = 2.399963229728653;
const _archetypeCache = new WeakMap();

/**
 * Per-archetype Splatoon 3 Roller tuning profiles.
 * Preserves the WeaponRollerCompact rollHold = 0.15 test contract.
 */
export const ROLLER_ARCHETYPES = Object.freeze({
  normal: Object.freeze({
    id: 'normal',
    rollHold: 0.45,
    swimGapOwn: 0.22,
    swimGapDry: 0.04,
    paintPitch: -0.09,
    paintStyle: 'flick_roll', // Splat Roller: horizontal flick primary + situational roll
    horizKillDist: 7.2, // 1.4-line 1-shot horizontal flick
    horizMaxDist: 8.4,
    vertMinDist: 6.8,
    vertMaxDist: 13.5, // 3.2-line vertical flick
    preferredCombatDist: 4.5,
    keepDistMin: 2.4,
    elevVertDy: 0.75, // Proactive jump-vertical flick against ledge/high-ground foes
    canCrushKill: true, // 125 roll damage
    preferVerticalCombat: false,
    stealthApproach: false,
    minFlickInk: 0.09,
    minHorizFlickInk: 0.09,
    minVertFlickInk: 0.09,
    minPaintInk: 0.11,
    inkRecoverFloor: 0.24,
    vertPitchBias: -0.05,
    rollJitterAmp: 0.10,
    swimJitterAmp: 0.12,
    strafeFreq: 2.35,
    approachSideBias: 0.78,
    cooldownSwimMin: 0.12,
  }),
  compact: Object.freeze({
    id: 'compact',
    rollHold: 0.15, // Preserves WeaponRollerCompact existing test contract
    swimGapOwn: 0.22,
    swimGapDry: 0.04,
    paintPitch: -0.02,
    paintStyle: 'flick_roll', // Carbon Roller: rapid flick + brief roll + fast squid burst
    horizKillDist: 5.2, // 1.0-line 1-shot horizontal flick (31F cadence)
    horizMaxDist: 6.4,
    vertMinDist: 4.8, // Agile jump-vertical flick (42F) bridges short horizontal reach
    vertMaxDist: 11.2, // 2.7-line vertical reach
    preferredCombatDist: 3.2,
    keepDistMin: 1.8,
    elevVertDy: 0.70,
    canCrushKill: false, // 70 roll damage: bounces off full-HP targets
    preferVerticalCombat: false,
    stealthApproach: true, // Lightweight sharking / angled squid ambush
    minFlickInk: 0.05,
    minHorizFlickInk: 0.05,
    minVertFlickInk: 0.06,
    minPaintInk: 0.08,
    inkRecoverFloor: 0.16,
    vertPitchBias: -0.04,
    rollJitterAmp: 0.08, // Clamped <= maxRollHold to honor 0.15s ceiling
    swimJitterAmp: 0.14,
    strafeFreq: 3.30, // Snappy lightweight juking
    approachSideBias: 0.78, // Deeper flank angle when sharking in
    cooldownSwimMin: 0.06, // Re-submerges rapidly between swings
  }),
  heavy: Object.freeze({
    id: 'heavy',
    rollHold: 0.16,
    swimGapOwn: 0.22,
    swimGapDry: 0.04,
    paintPitch: 0.16,
    paintStyle: 'horiz_flick', // Dynamo: heavy horizontal flick suppression (far better than slow roll)
    horizKillDist: 11.8, // 2.1-line 1-shot horizontal flick (66F)
    horizMaxDist: 13.8, // 3.6-line splash pressure
    vertMinDist: 11.5,
    vertMaxDist: 19.5, // 4.8-line long vertical suppression (85F)
    preferredCombatDist: 9.5,
    keepDistMin: 6.8, // Avoids over-committing into point-blank duels
    elevVertDy: 0.85,
    canCrushKill: true, // 125 roll damage
    preferVerticalCombat: false,
    stealthApproach: false,
    minFlickInk: 0.21, // 21% ink per swing
    minHorizFlickInk: 0.21,
    minVertFlickInk: 0.21,
    minPaintInk: 0.22,
    inkRecoverFloor: 0.42, // Refills to a 2-swing margin (42% = 2 x 21%) while preserving existing 0.42 recovery test contract
    vertPitchBias: -0.04,
    rollJitterAmp: 0.08,
    swimJitterAmp: 0.15,
    strafeFreq: 1.45, // Deliberate heavyweight spacing
    approachSideBias: 0.56,
    cooldownSwimMin: 0.07, // Uses long post-swing downtime to recover ink in own turf
  }),
  hunter: Object.freeze({
    id: 'hunter',
    rollHold: 0.20,
    swimGapOwn: 0.22,
    swimGapDry: 0.04,
    paintPitch: -0.14,
    paintStyle: 'vert_flick', // Flingza: 5.2-line vertical flick turf coverage + fast close horizontal flick
    horizKillDist: 6.8, // 1.4-line fast horizontal flick (40F, 8% ink)
    horizMaxDist: 8.0,
    vertMinDist: 6.5,
    vertMaxDist: 16.5, // 4.1-line combat / 5.2-line paint vertical flick (72F, 12% ink)
    preferredCombatDist: 8.2,
    keepDistMin: 3.6,
    elevVertDy: 0.75,
    canCrushKill: true, // 125 roll damage
    preferVerticalCombat: false,
    stealthApproach: false,
    minFlickInk: 0.12, // 12% vertical
    minHorizFlickInk: 0.08, // 8% horizontal: still allows close defensive flick when ink is 8-12%
    minVertFlickInk: 0.12,
    minPaintInk: 0.14,
    inkRecoverFloor: 0.28,
    vertPitchBias: -0.06,
    rollJitterAmp: 0.10,
    swimJitterAmp: 0.14,
    strafeFreq: 2.15,
    approachSideBias: 0.64,
    cooldownSwimMin: 0.09,
  }),
  wide: Object.freeze({
    id: 'wide',
    rollHold: 1.15,
    swimGapOwn: 0.22,
    swimGapDry: 0.04,
    paintPitch: -0.02,
    paintStyle: 'wide_roll', // Big Swig: wide horizontal flick + guarded roll turfing
    horizKillDist: 3.4, // Horizontal flick max 70 dmg (no 1-shot); emergency close sweep only
    horizMaxDist: 7.2,
    vertMinDist: 3.2, // Vertical flick is the only 1-shot (1.6-line) and strong 2-shot (3.9-line, 50F)
    vertMaxDist: 15.5,
    preferredCombatDist: 7.5,
    keepDistMin: 4.0,
    elevVertDy: 0.70,
    canCrushKill: false, // 70 roll damage
    preferVerticalCombat: true,
    stealthApproach: false,
    minFlickInk: 0.09,
    minHorizFlickInk: 0.09,
    minVertFlickInk: 0.09,
    minPaintInk: 0.10,
    inkRecoverFloor: 0.22,
    vertPitchBias: -0.05,
    rollJitterAmp: 0.12,
    swimJitterAmp: 0.14,
    strafeFreq: 2.10,
    approachSideBias: 0.62,
    cooldownSwimMin: 0.10,
  }),
});

function clampVal(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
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

/**
 * Computes a deterministic lightweight O(1) phase seed from actor identity.
 */
function computeActorSeed(actor) {
  const id = actor?.id;
  if (typeof id === 'number' && Number.isFinite(id)) {
    return ((id * 2654435761) >>> 0) % 6283 * 0.001;
  }
  if (typeof id === 'string' && id.length > 0) {
    let h = 2166136261;
    for (let i = 0; i < id.length; i++) {
      h ^= id.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 6283) * 0.001;
  }
  return 0.73;
}

/**
 * Lightweight O(1) quasi-periodic phase jitter in [-1, 1] with zero allocations.
 */
function phaseWave(seed, step) {
  const a = seed + step * GOLDEN_ANGLE;
  return Math.sin(a) * 0.7 + Math.sin(a * 0.47 + 1.13) * 0.3;
}

/**
 * Resolves the specific Splatoon 3 Roller archetype (Carbon, Dynamo, Flingza, Big Swig, Splat).
 */
export function resolveRollerArchetype(weapon) {
  if (!weapon || typeof weapon !== 'object') return ROLLER_ARCHETYPES.normal;
  const actorName =
    weapon.sourceMainActor ||
    weapon.catalogRecord?.sourceActor ||
    weapon.catalogRecord?.sourceMainActor ||
    '';
  const wId = typeof weapon.id === 'string' ? weapon.id : '';
  const cached = _archetypeCache.get(weapon);
  if (cached && cached.actorName === actorName && cached.wId === wId) {
    return cached.arch;
  }

  const lowerId = wId.toLowerCase();
  let arch = ROLLER_ARCHETYPES.normal;
  if (actorName === 'WeaponRollerHeavy' || lowerId.includes('dynamo') || lowerId.includes('heavy')) {
    arch = ROLLER_ARCHETYPES.heavy;
  } else if (actorName === 'WeaponRollerHunter' || lowerId.includes('flingza') || lowerId.includes('hunter')) {
    arch = ROLLER_ARCHETYPES.hunter;
  } else if (actorName === 'WeaponRollerWide' || lowerId.includes('big_swig') || lowerId.includes('wide')) {
    arch = ROLLER_ARCHETYPES.wide;
  } else if (actorName === 'WeaponRollerCompact' || lowerId.includes('carbon') || lowerId.includes('compact')) {
    arch = ROLLER_ARCHETYPES.compact;
  }

  _archetypeCache.set(weapon, { actorName, wId, arch });
  return arch;
}

/**
 * Checks whether the roller is currently mid-swing windup (works for both native and catalog rollers).
 */
function isRollerSwinging(wr) {
  if (!wr) return false;
  if (typeof wr.flick === 'number' && wr.flick >= 0) return true;
  if (wr.catalogState?.pending) return true;
  return false;
}

/**
 * Checks whether the post-roll-stop main lock (16F in roller.mjs) is currently active.
 */
function isRollStopMainLocked(wr, G) {
  const lock = wr?.s3RollStop;
  if (!lock) return false;
  const now = typeof G?.time === 'number' ? G.time : 0;
  return typeof lock.main === 'number' && now + EPS < lock.main;
}

/**
 * Checks whether the post-roll-stop squid lock (6F in roller.mjs) or post-flick squid lock is active.
 */
function isSquidLocked(wr, G) {
  if (!wr) return false;
  if ((wr.s3FlickPostSquid || 0) > EPS) return true;
  const lock = wr.s3RollStop;
  if (lock && typeof lock.squid === 'number') {
    const now = typeof G?.time === 'number' ? G.time : 0;
    if (now + EPS < lock.squid) return true;
  }
  return false;
}

function syncRollerLife(brain, actor) {
  const life = resolveActorLife(actor);
  if (life === null) return;
  if (brain._rollerLife !== undefined && brain._rollerLife !== null && brain._rollerLife !== life) {
    resetRollerTransientState(brain);
  }
  brain._rollerLife = life;
}

function ensureCombatState(brain, actor) {
  let st = brain._rollerCombatState;
  if (!st) {
    st = brain._rollerCombatState = {
      phase: 'idle', // 'idle' | 'prep_release' | 'jump_vert' | 'commit_flick'
      timer: 0,
      wantVertical: false,
      lastDist: 0,
      tempoTime: 0,
      seed: computeActorSeed(actor),
      recoveringInk: false,
      aimOut: { wantYaw: 0, wantPitch: 0 },
    };
  }
  syncRollerLife(brain, actor);
  return st;
}

function ensurePaintState(brain, actor) {
  let st = brain._rollerPaintState;
  if (!st) {
    st = brain._rollerPaintState = {
      phase: 'idle', // 'idle' | 'prep_release' | 'jump_vert' | 'commit_flick'
      timer: 0,
      flickCount: 0,
      rollCycles: 0,
      seed: computeActorSeed(actor),
      recoveringInk: false,
      dryRefillYaw: null,
      aimOut: { wantYaw: 0, wantPitch: 0 },
    };
  }
  syncRollerLife(brain, actor);
  return st;
}

function resetRollerTransientState(brain) {
  brain._rollerRollTime = 0;
  brain._rollerSwimGap = 0;
  const p = brain._rollerPaintState;
  if (p) {
    p.phase = 'idle';
    p.timer = 0;
    p.recoveringInk = false;
    p.dryRefillYaw = null;
  }
  const c = brain._rollerCombatState;
  if (c) {
    c.phase = 'idle';
    c.timer = 0;
    c.wantVertical = false;
    c.recoveringInk = false;
  }
}

function setAimOut(aimOut, wantYaw, wantPitch) {
  aimOut.wantYaw = wantYaw;
  aimOut.wantPitch = wantPitch;
  return aimOut;
}

/**
 * Computes natural, non-robotic swim-recovery duration after a roll cycle.
 * Preserves the exact baseline contract (arch.swimGapOwn) on the initial cycle (rollCycles === 0).
 */
function computeNaturalSwimGap(arch, pState, onOwnInk, inkFrac, timeLeft) {
  const baseGap = onOwnInk ? arch.swimGapOwn : arch.swimGapDry;
  if (pState.rollCycles <= 0) return baseGap;
  const jitter = 1 + phaseWave(pState.seed, pState.rollCycles + 3.1) * arch.swimJitterAmp;
  // Recover slightly longer when ink is getting low; hurry up during the final 10 seconds
  let contextScale = 1.0;
  if (onOwnInk && inkFrac < 0.35) {
    contextScale = arch.id === 'heavy' ? 1.45 : 1.25;
  } else if (timeLeft <= 10.0 && inkFrac > 0.30) {
    contextScale = 0.78;
  }
  return clampVal(baseGap * jitter * contextScale, onOwnInk ? 0.12 : 0.02, 0.42);
}

/**
 * Applies authentic Splatoon 3 Roller Turf War painting mechanics:
 * - Splat / Carbon / Big Swig: horizontal flick -> calibrated roll hold (covering flick root gaps
 *   and overriding long flick ink-lock with shorter roll ink-lock) -> squid swim recovery.
 *   Never aborts flick-to-roll transition during post-flick cooldown when rollHold has not expired.
 * - Dynamo: heavy horizontal flick cadence with ink recovery hysteresis (avoids depleted swings).
 * - Flingza: jump-vertical flick cadence for 5.2-line turf coverage, falling back to quick roll on dry feet.
 * - Big Swig: wide roll turfing with gentle organic weave and early stop on already-painted sectors.
 * - Preserves WeaponRollerCompact rollHold = 0.15 and _rollerRollTime / _rollerSwimGap state contracts.
 */
// Wide Roller's job in Turf War is territorial coverage rather than chasing
// a stale sighting across the map. A distant, confirmed-lost target can be
// retained in perception memory while the bot resumes painting. Never consult
// target.pos/vel/form/alive; those may be hidden or otherwise inaccessible.
export function shouldWideRollerResumePaint(brain, G, actor) {
  if (actor?.weapon?.id !== 's3-roller-wide' || G?.match?.mode !== 'turf' || G.match.ranked
    || G.boss || !actor.alive || !actor.grounded || actor.climbing || actor.superJumpState
    || actor.specialActive || actor.groundTeam !== 1 || !(actor.hp >= 70)
    || !(actor.lastDamage >= 0.8) || !(actor.ink >= 25) || (brain?._s3Alert || 0) > 0
    || !brain?.target || !brain.hasLastSeen || !(brain.lostTimer >= 0.4)
    || !Number.isFinite(brain.seeTimer) || brain.seeTimer > 1 + 1e-9
    || typeof brain._targetHidden !== 'function' || !brain._targetHidden()) return false;
  const p = brain.lastSeenPos, a = actor.pos;
  if (!p || !a || ![p.x,p.y,p.z,a.x,a.y,a.z].every(Number.isFinite)) return false;
  return Math.hypot(p.x - a.x, p.z - a.z) > 9;
}

// Called at the native mode-selection boundary. Keep the original target
// and sighting so a subsequent confirmed sighting can immediately fight.
export function selectWideRollerPaintMode(brain, G, actor) {
  if (actor?.weapon?.id !== 's3-roller-wide') return false;
  const resume = shouldWideRollerResumePaint(brain, G, actor);
  if (resume && brain.mode !== 'paint') {
    brain.path = null;
    brain.goalTimer = 0;
    brain.repath = 0;
  }
  if (!resume && brain._widePaintDisengaged && brain.target) brain.repath = 0;
  brain._widePaintDisengaged = resume;
  return resume;
}

const _laneFrom = { x: 0, y: 0, z: 0 };
const _laneEnd = { x: 0, y: 0, z: 0 };

// A short route alone is not evidence of a short paint lane. Only trade
// the vertical cast for a ground fan if a tall wall blocks the whole sweep.
function blockedFlingzaLane(G, pos, yaw) {
  if (!pos || !Number.isFinite(yaw) || typeof G?.physics?.los !== 'function') return false;
  const from = _laneFrom, end = _laneEnd;
  from.x = pos.x;
  from.z = pos.z;
  from.y = end.y = pos.y + 3;
  for (let side = -1; side <= 1; side++) {
    const angle = yaw + side * 0.30;
    end.x = pos.x + Math.sin(angle) * 4.5;
    end.z = pos.z + Math.cos(angle) * 4.5;
    if (G.physics.los(from, end) !== false) return false;
  }
  // Avoid mistaking a low ceiling or a suspended catwalk for a wall.
  from.y = end.y = pos.y + 0.9;
  end.x = pos.x + Math.sin(yaw) * 4.5;
  end.z = pos.z + Math.cos(yaw) * 4.5;
  if (G.physics.los(from, end) !== false) return false;
  // At point blank the fan hits the wall too; keep the original cast.
  end.x = pos.x + Math.sin(yaw) * 2;
  end.z = pos.z + Math.cos(yaw) * 2;
  return G.physics.los(from, end) === true;
}

export function applyRollerTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, ctx = {}) {
  const it = actor?.intent;
  if (!brain || !it) return null;
  const wr = actor.weaponRunner;
  const pState = ensurePaintState(brain, actor);
  if (actor.alive === false || actor.superJumpState || actor.s3?.squidSpawn) {
    resetRollerTransientState(brain);
    it.fire = false;
    it.jump = false;
    it.squid = false;
    return null;
  }
  if (!specialAllowsMain(actor)) {
    resetRollerTransientState(brain);
    return null;
  }
  if (it.special || it.sub || wr?.aimingSub) {
    pState.dryRefillYaw = null;
    pState.phase = 'idle';
    pState.timer = 0;
    brain._rollerRollTime = 0;
    it.fire = false;
    it.jump = false;
    it.squid = false;
    return null;
  }
  if (actor.climbing) {
    pState.dryRefillYaw = null;
    pState.phase = 'idle';
    pState.timer = 0;
    brain._rollerRollTime = 0;
    it.fire = false;
    return null;
  }

  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
  const safeInkFrac = Number.isFinite(inkFrac) ? clampVal(inkFrac, 0, 1) : 0;
  inkFrac = safeInkFrac;
  const arch = resolveRollerArchetype(actor.weapon);
  const cache = ctx?.cache || brain._turfMultiCache || null;
  const timeLeft = resolveMatchTimeLeft(G, ctx);
  const coolerPending = !!brain._coolerPickupPending;
  const maxRollHold =
    Number.isFinite(ctx?.profile?.rollHold) && ctx.profile.rollHold > 0
      ? ctx.profile.rollHold
      : arch.rollHold;
  const swinging = isRollerSwinging(wr);
  const rolling = !!wr?.rolling;
  if (actor.grounded === false && !rolling && !swinging && pState.phase !== 'jump_vert' && pState.phase !== 'commit_flick') {
    pState.phase = 'idle';
    pState.timer = 0;
    brain._rollerRollTime = 0;
    it.fire = false;
    return null;
  }
  const cooldown = Number.isFinite(wr?.cooldown) ? wr.cooldown : 0;
  const onOwnInk = actor.groundTeam === 1;
  const onEnemyInk = actor.groundTeam === 2;
  const isRankedMode = Boolean(ctx?.rankedMode);
  const preserveAim = Boolean(ctx?.preserveAim);
  const suppressStrafe = Boolean(ctx?.suppressStrafe);
  const distantLostWide = arch.id === 'wide' && brain._widePaintDisengaged === true && shouldWideRollerResumePaint(brain, G, actor);
  const enemyThreat = Boolean((brain.target && !distantLostWide) || (brain._s3Alert || 0) > 0);
  const wideFrontlineFlick =
    arch.id === 'wide' &&
    (onEnemyInk || (cache?.multiActive && cache.effEnemy >= 0.20) || isRankedMode);
  const needPaint = Boolean(brain._turfPaintLatch || !onOwnInk || (timeLeft <= 6.5 && inkFrac > 0.18));
  const pathRem = typeof brain._pathRemaining === 'function' ? brain._pathRemaining() : 0;
  const wantLongCorridorNormalRoll =
    arch.id === 'normal' &&
    wantMove &&
    !isRankedMode &&
    !enemyThreat &&
    !onEnemyInk &&
    inkFrac > 0.45 &&
    (brain.noProg || 0) < 0.20 &&
    pathRem >= 10.0 &&
    cache?.multiActive === true &&
    cache.effOwn < 0.20;

  // Clear combat commit state when back in paint mode
  if (brain._rollerCombatState && brain._rollerCombatState.phase !== 'idle') {
    brain._rollerCombatState.phase = 'idle';
    brain._rollerCombatState.timer = 0;
    brain._rollerCombatState.wantVertical = false;
  }

  // 1. Track active roll duration (preserves existing _rollerRollTime / _rollerSwimGap contract)
  if (rolling) {
    brain._rollerRollTime = (Number.isFinite(brain._rollerRollTime) ? brain._rollerRollTime : 0) + stepDt;
    pState.phase = 'idle';
    pState.timer = 0;
    pState.latchedYaw = NaN;
  } else {
    brain._rollerRollTime = 0;
  }
  if (!Number.isFinite(brain._rollerSwimGap)) {
    brain._rollerSwimGap = 0;
  }

  // Compute natural roll hold with lightweight phase jitter (after initial cycle) and turf context.
  // Always honors the WeaponRollerCompact maxRollHold ceiling (0.15s) and initial cycle contract.
  let effectiveRollHold = maxRollHold;
  if (pState.rollCycles > 0) {
    const wave = phaseWave(pState.seed, pState.rollCycles * 1.37);
    let scaledHold = maxRollHold * (1 + wave * arch.rollJitterAmp);
    if (cache?.multiActive && cache.effEnemy >= 0.25 && inkFrac > 0.28) {
      // Lean into rolling slightly longer when sweeping through enemy turf
      scaledHold *= 1.12;
    } else if (inkFrac < 0.25) {
      scaledHold *= 0.85;
    }
    effectiveRollHold = arch.id === 'compact'
      ? Math.min(maxRollHold, Math.max(0.11, scaledHold))
      : clampVal(scaledHold, 0.12, maxRollHold * 1.18);
  }

  if (wantLongCorridorNormalRoll) {
    effectiveRollHold = Math.max(effectiveRollHold, 0.90);
  }

  // Big Swig safe-turf staged roll extension (WD-1: strictly guarded against wall stall & overlap)
  if (
    arch.id === 'wide' &&
    !isRankedMode &&
    !enemyThreat &&
    (brain.noProg || 0) < 0.25 &&
    cache?.multiActive &&
    cache.effOwn < 0.48 &&
    cache.effEnemy < 0.08 &&
    !onEnemyInk &&
    inkFrac > 0.25
  ) {
    effectiveRollHold = Math.min(2.0, Math.max(effectiveRollHold, 1.75));
  }

  // If the area ahead is already well painted in own ink and has no enemy ink, finish wide rolls early
  // so the bot swims quickly to the next unpainted sector instead of rolling over own ink.
  if (
    rolling &&
    cache?.multiActive &&
    cache.effOwn >= 0.80 &&
    cache.effEnemy < 0.04 &&
    onOwnInk &&
    maxRollHold > 0.25
  ) {
    effectiveRollHold = Math.min(effectiveRollHold, 0.25);
  }

  // 2. Active squid-swim gap after completing a roll cycle (restores ink & covers distance fast)
  if ((brain._rollerSwimGap || 0) > 0) {
    brain._rollerSwimGap = Math.max(0, brain._rollerSwimGap - stepDt);
    it.fire = false;
    it.jump = false;
    pState.phase = 'idle';
    pState.timer = 0;
    if (!coolerPending && onOwnInk && wantMove && !isSquidLocked(wr, G)) {
      it.squid = true;
    }
    return null;
  }

  // 3. Roll-hold expiry -> transition cleanly to squid swim recovery
  if ((brain._rollerRollTime || 0) >= effectiveRollHold) {
    brain._rollerRollTime = 0;
    brain._rollerSwimGap = computeNaturalSwimGap(arch, pState, onOwnInk, inkFrac, timeLeft);
    pState.rollCycles++;
    it.fire = false;
    it.jump = false;
    pState.phase = 'idle';
    pState.timer = 0;
    if (!coolerPending && onOwnInk && wantMove && !isSquidLocked(wr, G)) {
      it.squid = true;
    }
    return null;
  }

  // 4. Mid-swing handling (preserve catalogState.pending fire suppression for non-wide rollers; unblock Big Swig rolling)
  if (wr?.catalogState?.pending) {
    pState.phase = 'idle';
    pState.timer = 0;
    it.fire = false;
    it.squid = false;
    it.jump = false;
    if (Number.isFinite(pState.dryRefillYaw) && !enemyThreat && !preserveAim && !isRankedMode && !coolerPending) {
      if (ctx && !Object.isFrozen(ctx)) ctx.suppressStrafe = true;
      brain._dryRefillBrakeAt = brain.t;
      setMove(move, 0, 0);
      return setAimOut(pState.aimOut, pState.dryRefillYaw, -0.81);
    }
    pState.dryRefillYaw = null;
    return Number.isFinite(pState.latchedYaw)
      ? setAimOut(pState.aimOut, pState.latchedYaw, Number.isFinite(pState.latchedPitch) ? pState.latchedPitch : arch.paintPitch)
      : null;
  }
  pState.dryRefillYaw = null;
  if (swinging) {
    pState.phase = 'idle';
    pState.timer = 0;
    it.squid = false;
    it.jump = false;
    const wantFollowupRoll =
      !wideFrontlineFlick &&
      (arch.id === 'normal'
        ? (cache?.multiActive ? wantLongCorridorNormalRoll : (brain.noProg || 0) < 0.25 && !onOwnInk)
        : (arch.id === 'wide' || (arch.paintStyle === 'flick_roll' && !onOwnInk)));
    const followupMinInk = arch.id === 'normal' ? 0.12 : 0.08;
    it.fire = wantFollowupRoll && wantMove && inkFrac > followupMinInk;
    return Number.isFinite(pState.latchedYaw)
      ? setAimOut(pState.aimOut, pState.latchedYaw, Number.isFinite(pState.latchedPitch) ? pState.latchedPitch : arch.paintPitch)
      : null;
  }

  // 5. Continue active roll smoothly until effectiveRollHold expires (avoid triggering 16F rollStop lock!)
  if (rolling) {
    if (!wideFrontlineFlick && wantMove && inkFrac > 0.06 && (needPaint || (brain._rollerRollTime || 0) < effectiveRollHold)) {
      it.fire = true;
      it.squid = false;
      it.jump = false;
      if (ctx) ctx.strafeHandled = true;
      // Big Swig wide-roll整地: apply a subtle organic weave when rolling over unpainted turf (WD-2 kept, suppressed on tower/carry)
      if (arch.paintStyle === 'wide_roll' && !suppressStrafe && move && (brain._rollerRollTime || 0) > 0.28) {
        const mx = move.x || 0;
        const mz = move.z || 0;
        const ml = Math.hypot(mx, mz);
        if (ml > 0.01) {
          const weave = Math.sin((brain._rollerRollTime || 0) * 3.1 + pState.seed) * 0.16;
          const nx = mx / ml;
          const nz = mz / ml;
          const wx = nx - nz * weave;
          const wz = nz + nx * weave;
          const wl = Math.hypot(wx, wz);
          if (wl > 0.01) setMove(move, wx / wl, wz / wl);
        }
      }
    } else {
      brain._rollerRollTime = 0;
      brain._rollerSwimGap = computeNaturalSwimGap(arch, pState, onOwnInk, inkFrac, timeLeft);
      pState.rollCycles++;
      it.fire = false;
      if (!coolerPending && onOwnInk && wantMove && !isSquidLocked(wr, G)) it.squid = true;
    }
    return null;
  }

  // 6. Respect post-roll-stop lock: swim if possible instead of spamming blocked fire inputs
  if (isRollStopMainLocked(wr, G)) {
    it.fire = false;
    if (!coolerPending && onOwnInk && wantMove && !isSquidLocked(wr, G)) {
      it.squid = true;
    }
    return null;
  }

  // 7. Low ink discipline with hysteresis (Dynamo 21% / Flingza 12% / Big Swig frontline flick 9%)
  const minPaintInk = wideFrontlineFlick ? 0.18 : arch.minPaintInk;
  const inkRecoverFloor = wideFrontlineFlick ? 0.35 : arch.inkRecoverFloor;
  if (inkFrac < minPaintInk) {
    pState.recoveringInk = true;
  } else if (
    pState.recoveringInk &&
    (inkFrac >= inkRecoverFloor || onEnemyInk || timeLeft <= 5.5)
  ) {
    pState.recoveringInk = false;
  }
  if (pState.recoveringInk) {
    it.fire = false;
    pState.phase = 'idle';
    pState.timer = 0;
    if (!coolerPending && onOwnInk && !isSquidLocked(wr, G)) {
      it.squid = true;
    } else if (arch.paintStyle === 'vert_flick' && ctx?.dryRefillReady && !enemyThreat &&
        inkFrac >= arch.minHorizFlickInk && inkFrac < minPaintInk && cooldown <= EPS && !actor._prevIntent?.fire &&
        !(wantMove && dryRefillLaneAhead(brain, G, actor, move))) {
      // A grounded flick makes a refill patch without spending the vertical
      // painting reserve or walking dry until the recovery latch clears.
      const grate = !isRankedMode && !preserveAim && !coolerPending
        ? dryRefillGrateAhead(G, actor, move, stepDt, ctx?.playerPhysics) : 0;
      if (grate === 2) {
        it.squid = false;
        return null;
      }
      brain._dryRefillFlickAt = brain.t;
      it.fire = true;
      it.squid = false;
      if (grate === 1) {
        if (ctx && !Object.isFrozen(ctx)) ctx.suppressStrafe = true;
        brain._dryRefillBrakeAt = brain.t;
        // The floor below a grate can be painted but is not a refill
        // surface for the actor on top. Keep the current floor during windup.
        pState.dryRefillYaw = Number.isFinite(baseYaw) ? baseYaw : (Number.isFinite(actor.yaw) ? actor.yaw : 0);
        setMove(move, 0, 0);
        return setAimOut(pState.aimOut, pState.dryRefillYaw, -0.81);
      }
    }
    return null;
  }

  // 8. If area ahead doesn't need paint, swim swiftly to the next unpainted sector
  // (In Ranked mode, allow stationary flicks when wantMove is false; rolling stays gated by wantMove at L558/L564.)
  if (!needPaint || (!wantMove && !isRankedMode)) {
    it.fire = false;
    pState.phase = 'idle';
    pState.timer = 0;
    if (!coolerPending && onOwnInk && wantMove && !isSquidLocked(wr, G)) {
      it.squid = true;
    }
    return null;
  }

  if (
    arch.id === 'normal' &&
    actor.weapon?.sub === 'curling' &&
    !isRankedMode &&
    !enemyThreat &&
    cache?.multiActive &&
    cache.effOwn < 0.30 &&
    !rolling &&
    !swinging &&
    cooldown <= EPS &&
    !actor._prevIntent?.fire &&
    inkFrac >= 0.85 &&
    Number.isFinite(brain.bombCd) &&
    brain.bombCd <= 0 &&
    specialAllowsSub(actor) &&
    pathRem >= 10.0 &&
    timeLeft > 8.0
  ) {
    it.sub = true;
    it.fire = false;
    it.squid = false;
    brain.bombCd = 5.5;
    return null;
  }

  // 9. Archetype-specific turf-painting cadence
  // 9a. Flingza Roller (WeaponRollerHunter): vertical flick turf painting (5.2-line reach + side droplets)
  if (arch.paintStyle === 'vert_flick' && !onEnemyInk && timeLeft > 3.5) {
    if (pState.phase === 'commit_flick') {
      pState.timer += stepDt;
      if (cooldown > 0.02 || pState.timer >= 0.16) {
        pState.phase = 'idle';
        pState.timer = 0;
        it.fire = false;
      } else {
        it.fire = true;
        it.squid = false;
      }
      return preserveAim ? null : setAimOut(
        pState.aimOut,
        computePaintYaw(baseYaw, cache, pState.flickCount, pState.seed, 0.26),
        arch.paintPitch,
      );
    }
    if (pState.phase === 'jump_vert') {
      pState.timer += stepDt;
      if (!actor.grounded || pState.timer >= 0.08) {
        it.fire = true;
        it.squid = false;
        it.jump = false;
        pState.phase = 'commit_flick';
        pState.timer = 0;
        pState.flickCount++;
      } else {
        it.fire = false;
        it.squid = false;
        it.jump = true;
      }
      return preserveAim ? null : setAimOut(
        pState.aimOut,
        computePaintYaw(baseYaw, cache, pState.flickCount, pState.seed, 0.26),
        arch.paintPitch,
      );
    }
    if (cooldown > EPS) {
      it.fire = false;
      if (!coolerPending && onOwnInk && cooldown > 0.07 && !isSquidLocked(wr, G)) {
        it.squid = true;
      }
      return null;
    }
    if (actor._prevIntent?.fire) {
      it.fire = false;
      it.squid = false;
      return null;
    }
    const blocked = actor.grounded && !it.jump && !isRankedMode && !preserveAim &&
      !enemyThreat && !ctx?.highGroundDrop && pathRem > 0 && pathRem < 4.5 &&
      blockedFlingzaLane(G, actor.pos, baseYaw);
    if (actor.grounded !== false && !blocked) {
      it.jump = true;
      it.fire = false;
      it.squid = false;
      pState.phase = 'jump_vert';
      pState.timer = 0;
    } else {
      it.fire = true;
      it.squid = false;
      pState.phase = 'commit_flick';
      pState.timer = 0;
      pState.flickCount++;
    }
    const vertYaw = computePaintYaw(baseYaw, cache, pState.flickCount, pState.seed, 0.30);
    pState.latchedYaw = vertYaw;
    pState.latchedPitch = arch.paintPitch;
    return preserveAim ? null : setAimOut(pState.aimOut, vertYaw, arch.paintPitch);
  }

  // 9b. Dynamo Roller (all turf!) & Big Swig frontline/enemy-ink/ranked horizontal flick mode (WD-3)
  if (arch.paintStyle === 'horiz_flick' || wideFrontlineFlick) {
    const _rOv = getWeaponTurfOverride(actor.weapon);
    const fanMax = wideFrontlineFlick ? 0.28 : (Number.isFinite(_rOv?.fanMax) ? _rOv.fanMax : 0.58);
    const flickPitch = wideFrontlineFlick ? -0.05 : (Number.isFinite(_rOv?.paintPitch) ? _rOv.paintPitch : arch.paintPitch);
    pState.latchedPitch = flickPitch;
    if (pState.phase === 'commit_flick') {
      pState.timer += stepDt;
      if (cooldown > 0.02 || pState.timer >= 0.16) {
        pState.phase = 'idle';
        pState.timer = 0;
        it.fire = false;
      } else {
        it.fire = true;
        it.squid = false;
      }
      return preserveAim ? null : setAimOut(
        pState.aimOut,
        computePaintYaw(baseYaw, cache, pState.flickCount, pState.seed, fanMax),
        flickPitch,
      );
    }
    if (cooldown > EPS) {
      // Pre-buffer next wide-fan flick inside the engine's 0.16s swingBuffer window for zero dead frames
      if (cooldown <= 0.12 && !actor._prevIntent?.fire && inkFrac >= arch.minFlickInk && !isSquidLocked(wr, G)) {
        it.fire = true;
        it.squid = false;
        pState.flickCount++;
        const bufYaw = computePaintYaw(baseYaw, cache, pState.flickCount, pState.seed, fanMax);
        pState.latchedYaw = bufYaw;
        pState.latchedPitch = flickPitch;
        return preserveAim ? null : setAimOut(pState.aimOut, bufYaw, flickPitch);
      }
      it.fire = false;
      if (!coolerPending && onOwnInk && cooldown > 0.14 && !isSquidLocked(wr, G)) {
        it.squid = true;
      }
      return null;
    }
    if (actor._prevIntent?.fire) {
      it.fire = false;
      it.squid = false;
      return null;
    }
    it.fire = true;
    it.squid = false;
    pState.phase = 'commit_flick';
    pState.timer = 0;
    pState.flickCount++;
    const dynYaw = computePaintYaw(baseYaw, cache, pState.flickCount, pState.seed, fanMax);
    pState.latchedYaw = dynYaw;
    pState.latchedPitch = flickPitch;
    return preserveAim ? null : setAimOut(pState.aimOut, dynYaw, flickPitch);
  }

  // 9c. Splat / Carbon / Big Swig (and dry-foot fallback for Dynamo/Flingza):
  // Horizontal flick into calibrated roll hold.
  // Clear any stale Flingza/Dynamo phase if we fell through after stepping off own ink or into endgame.
  pState.phase = 'idle';
  pState.timer = 0;
  // Early post-flick cooldown (> 0.25s): glide forward in squid on own ink to cover fresh ground & recover ink
  // instead of walking slowly in kid form over already-flicked turf (eliminates overlap & refill soft-lock).
  const wantSustainWideRoll = false; // Big Swig horizontal flick fan (13 droplets) out-paints slow roll & avoids open-field deaths
  const wantSustainNormalRoll = arch.id === 'normal' && wantMove && inkFrac > 0.12 && !wr?.s3RollerAttack?.rollHoldBroken && (cache?.multiActive ? wantLongCorridorNormalRoll : true);
  const _rOv9c = getWeaponTurfOverride(actor.weapon);
  const sweepStep = Number.isFinite(_rOv9c?.sweepStep) ? _rOv9c.sweepStep : (arch.id === 'wide' ? 0.48 : (arch.id === 'normal' ? 0.58 : 0.48));
  const fanScale = arch.id === 'normal' ? 0.86 : 0.72;

  if (wantSustainWideRoll || wantSustainNormalRoll) {
    // Hold fire continuously through post-swing cooldown into rolling so rollHoldBroken stays false!
    if (cooldown > EPS || (actor._prevIntent?.fire && !rolling)) {
      it.fire = true;
      it.squid = false;
      return Number.isFinite(pState.latchedYaw)
        ? setAimOut(pState.aimOut, pState.latchedYaw, Number.isFinite(pState.latchedPitch) ? pState.latchedPitch : arch.paintPitch)
        : null;
    }
  }

  if (cooldown > EPS) {
    // Pre-buffer next horizontal flick inside 0.14s swingBuffer window for rapid Carbon/Splat turf painting
    if (cooldown <= 0.14 && !actor._prevIntent?.fire && inkFrac >= arch.minFlickInk) {
      it.fire = true;
      it.squid = false;
      pState.flickCount++;
      const bufYaw = computePaintYaw(baseYaw, cache, pState.flickCount, pState.seed, sweepStep, fanScale);
      pState.latchedYaw = bufYaw;
      pState.latchedPitch = arch.paintPitch;
      return preserveAim ? null : setAimOut(pState.aimOut, bufYaw, arch.paintPitch);
    }
    if (cooldown > (arch.id === 'wide' ? 0.16 : 0.22) && onOwnInk && !coolerPending && !isSquidLocked(wr, G) && (arch.id === 'wide' || !cache?.multiActive || cache.effOwn >= 0.42)) {
      it.fire = false;
      it.squid = true;
    } else {
      it.fire = false;
      it.squid = false;
    }
    if (!preserveAim && arch.id === 'normal' && Number.isFinite(pState.latchedYaw)) {
      return setAimOut(pState.aimOut, pState.latchedYaw, Number.isFinite(pState.latchedPitch) ? pState.latchedPitch : arch.paintPitch);
    }
    return null;
  }

  if (actor._prevIntent?.fire && cooldown <= EPS && !rolling) {
    // Reset edge once if stuck with fire held and not rolling
    it.fire = false;
    it.squid = false;
    return null;
  }

  it.fire = true;
  it.squid = false;
  pState.flickCount++;
  const flickYaw = computePaintYaw(baseYaw, cache, pState.flickCount, pState.seed, sweepStep, fanScale);
  pState.latchedYaw = flickYaw;
  pState.latchedPitch = arch.paintPitch;
  return preserveAim ? null : setAimOut(pState.aimOut, flickYaw, arch.paintPitch);
}

function computePaintYaw(baseYaw, cache, flickCount, seed, maxOffset, fanScale = 0.72) {
  if (!Number.isFinite(baseYaw)) return 0;
  const flankBias = Number.isFinite(cache?.flankBias) ? cache.flankBias : 0;
  // Smooth quasi-periodic fan using golden-angle progression (avoids robotic 3-step loop)
  const fan = phaseWave(seed, flickCount) * maxOffset * fanScale;
  if (Math.abs(flankBias) > 0.05) {
    return baseYaw + clampVal(flankBias * 0.75 + fan * 0.35, -maxOffset, maxOffset);
  }
  return baseYaw + clampVal(fan, -maxOffset, maxOffset);
}

// A far-away target cannot justify a flick, but escaping a large enemy
// puddle still can. Only skip if the next step and its runout are painted.
// Both the family AI and generic approach painter must respect this.
export function rollerOwnExit(brain, G, actor, move, dist) {
  if (actor.groundTeam !== 2 || !actor.grounded || actor.ground?.grate ||
      !(dist > resolveRollerArchetype(actor.weapon).vertMaxDist)) return false;
  return hasOwnInkRunout(brain, G, actor, move, 0.20, 3);
}

// A short dry seam is cheaper to walk across than to restart the refill
// lock. Require a second own-ink sample beyond the first reachable cell.
const dryLaneScratch = new WeakMap();
function getDryLaneScratch(actor) {
  let scratch = dryLaneScratch.get(actor);
  if (!scratch) {
    const p = actor.pos;
    scratch = { from: p.clone(), dir: p.clone(),
      wall: { point: p.clone(), normal: p.clone() }, floor: { normal: p.clone() } };
    dryLaneScratch.set(actor, scratch);
  }
  return scratch;
}
function probeDryRefillGrate(physics, p, g, floor, x, z, PLAYER) {
  const n = g.normal;
  const y = g.y - (x * (n?.x || 0) + z * (n?.z || 0)) / Math.max(0.35, n?.y || 1);
  physics.groundProbe(p.x + x, y, p.z + z, PLAYER.stepUp, PLAYER.stepDown, PLAYER.footRadius, floor, false);
  return floor.hit && floor.grate;
}
// 0: no grate, 1: stop on the current paintable floor, 2: momentum
// would reach the grate even with neutral input, so cross before swinging.
// Called only when admitting a dry-reserve swing, never for ordinary transit.
export function dryRefillGrateAhead(G, actor, move, dt, PLAYER) {
  const physics = G?.physics, g = actor.ground, p = actor.pos;
  if (!PLAYER || !physics?.groundProbe || !p?.clone || !g?.hit || g.grate || !Number.isFinite(g.y)) return 0;
  const moveSpeed = Math.hypot(move?.x, move?.z);
  const vx = actor.vel?.x || 0, vz = actor.vel?.z || 0;
  const speed = Math.hypot(vx, vz);
  if (!Number.isFinite(speed) || !(moveSpeed > 0.1 || speed > 0.1)) return 0;
  const scratch = getDryLaneScratch(actor);
  const { floor } = scratch;
  const mx = move?.x || 0, mz = move?.z || 0;
  const now = G?.time;
  const hasClock = Number.isFinite(now);
  const nx = g.normal?.x || 0, ny = g.normal?.y ?? 1, nz = g.normal?.z || 0;
  const moveActive = moveSpeed > 0.1, speedActive = speed > 0.1;
  const cache = scratch.grateCache;
  if (hasClock && cache && cache.physics === physics && now >= cache.time && now - cache.time <= 0.05 &&
      cache.moveActive === moveActive && cache.speedActive === speedActive &&
      Math.abs(p.x - cache.px) < 0.08 && Math.abs(p.y - cache.py) < 0.08 && Math.abs(p.z - cache.pz) < 0.08 &&
      Math.abs(g.y - cache.gy) < 0.02 &&
      Math.abs(nx - cache.nx) < 0.03 && Math.abs(ny - cache.ny) < 0.03 && Math.abs(nz - cache.nz) < 0.03 &&
      (!speedActive || (Math.abs(speed - cache.speed) < 0.15 && (vx * cache.vx + vz * cache.vz) > 0.96 * speed * cache.speed)) &&
      (!moveActive || (mx * cache.mx + mz * cache.mz) > 0.96 * moveSpeed * cache.moveSpeed)) {
    return cache.result;
  }
  let result = 0;
  if (speed > 0.1) {
    // Same grounded kid braking law as Actor._horizontal (no movement input).
    // Use max 120 Hz steps for a bounded prediction, sampling the footprint
    // along the stopping path with footprint-overlapping stride and endpoint-first early exit.
    const stepDt = Math.max(1 / 120, Math.min(1 / 30, dt || 1 / 60));
    let left = speed, distance = 0;
    for (let i = 0; i < 64 && left > 1e-4; i++) {
      const u = Math.min(1, left / PLAYER.runDecelKnee);
      left = Math.max(0, left - PLAYER.runDecel *
        (PLAYER.runDecelMin + (1 - PLAYER.runDecelMin) * u * u * (3 - 2 * u)) * stepDt);
      if (left <= 0) break;
      distance += left * stepDt;
    }
    const footR = Number.isFinite(PLAYER.footRadius) && PLAYER.footRadius > 0 ? PLAYER.footRadius : 0;
    const stride = Math.max(0.10, Math.min(0.35, footR * 1.1));
    const steps = Math.min(32, Math.ceil(distance / stride));
    if (steps > 0) {
      const endAlong = distance / speed;
      if (probeDryRefillGrate(physics, p, g, floor, vx * endAlong, vz * endAlong, PLAYER)) {
        result = 2;
      } else {
        for (let i = 1; i < steps; i++) {
          const along = i * distance / (steps * speed);
          if (probeDryRefillGrate(physics, p, g, floor, vx * along, vz * along, PLAYER)) { result = 2; break; }
        }
      }
    }
  }
  if (!result && Number.isFinite(moveSpeed) && moveSpeed > 0.1) {
    for (let i = 1; i <= 2; i++) {
      const dist = i * 0.45 / moveSpeed;
      if (probeDryRefillGrate(physics, p, g, floor, mx * dist, mz * dist, PLAYER)) { result = 1; break; }
    }
  }
  if (hasClock) {
    if (cache) {
      cache.physics = physics; cache.time = now;
      cache.px = p.x; cache.py = p.y; cache.pz = p.z; cache.gy = g.y;
      cache.nx = nx; cache.ny = ny; cache.nz = nz;
      cache.vx = vx; cache.vz = vz; cache.speed = speed; cache.speedActive = speedActive;
      cache.mx = mx; cache.mz = mz; cache.moveSpeed = moveSpeed; cache.moveActive = moveActive;
      cache.result = result;
    } else {
      scratch.grateCache = {
        physics, time: now, px: p.x, py: p.y, pz: p.z, gy: g.y,
        nx, ny, nz, vx, vz, speed, speedActive, mx, mz, moveSpeed, moveActive, result,
      };
    }
  }
  return result;
}
export function dryRefillLaneAhead(brain, G, actor, move) {
  const physics = G?.physics, g = actor.ground, p = actor.pos;
  const face = G?.level?.faces?.[g?.face], n = g?.normal;
  const speed = Math.hypot(move?.x, move?.z);
  if (brain.noProg > 0.35 || !physics?.raycast || !physics.groundProbe ||
      !p?.clone || !g?.hit || g.grate || G.level?.blocks?.[g.block]?.rail || !face || !G.paint?.sample ||
      !(speed > 0.1) || !(n?.y >= 0.68) || !Number.isFinite(g.y)) return false;
  const dx = move.x / speed, dz = move.z / speed;
  const rise = -(n.x * dx + n.z * dz) / n.y;
  if (!Number.isFinite(rise)) return false;
  const { from, dir, wall, floor } = getDryLaneScratch(actor);
  // Re-probe center support without letting an uphill ring sample replace it.
  // Actual center coverage is still mandatory, so ring-only ledge support
  // cannot masquerade as a continuous ramp.
  physics.groundProbe(p.x, g.y, p.z, 0.4, 0.35, 0.24, floor, false, Infinity);
  if (!floor.hit || !floor.center || floor.grate || floor.face !== g.face ||
      !(floor.u > 0 && floor.u < face.su && floor.v > 0 && floor.v < face.sv)) return false;
  const centerY = floor.y;
  for (let i = 1; i <= 2; i++) {
    const step = i * 0.45, expectedY = centerY + rise * step;
    physics.groundProbe(p.x + dx * step, expectedY, p.z + dz * step, 0.4, 0.35, 0.24, floor, false, Infinity);
    if (!floor.hit || !floor.center || floor.grate || floor.face !== g.face ||
        Math.abs(floor.y - expectedY) > 0.05 ||
        !(floor.u > 0 && floor.u < face.su && floor.v > 0 && floor.v < face.sv) ||
        G.paint.sample(floor.face, floor.u, floor.v) !== actor.team + 1) return false;
  }
  // Ray follows the slope at body height and includes rails/grates.
  from.copy(p);
  from.y = centerY + 0.4;
  dir.set(dx, rise, dz).normalize();
  if (physics.raycast(from, dir, 0.90 * Math.hypot(1, rise), wall, false, null, true).hit) return false;
  return true;
}

function hasOwnInkRunout(brain, G, actor, move, firstStep, samples) {
  if (brain.noProg > 0.35) return false;
  const g = actor.ground, face = G?.level?.faces?.[g?.face];
  const speed = Math.hypot(move?.x, move?.z);
  if (!g?.hit || !face?.u || !face.v || !(speed > 0.1) || !G.paint?.sample) return false;
  const du = (move.x * face.u.x + move.z * face.u.z) / speed;
  const dv = (move.x * face.v.x + move.z * face.v.z) / speed;
  // Never sample beyond the face edge: the paint sampler clamps its UVs.
  for (let i = 0; i < samples; i++) {
    const step = firstStep + i * 0.45;
    const u = g.u + step * du, v = g.v + step * dv;
    if (!(u > 0 && u < face.su && v > 0 && v < face.sv) ||
        G.paint.sample(g.face, u, v) !== actor.team + 1) return false;
  }
  return true;
}

// Generic bots.js passes that run after this AI on the same tick (the
// out-of-range auto-squid and the damage hop) must not break a committed
// swing: a squid press during the jump-vertical take-off swallows the flick,
// and a hop on the press frame, inside the buffered press or the provisional
// grounded window or the post-swing delay turns a horizontal swing vertical
// (Carbon, Dynamo, Flingza, Big Swing all admit an airborne press as a
// vertical swing). Each lock holds only for the brain tick it was stamped on
// (bot-combat-locks.mjs).
function stampRollerCombatLocks(brain, actor, wr) {
  const it = actor.intent, phase = brain._rollerCombatState?.phase;
  const swinging = isRollerSwinging(wr);
  const flick = phase === 'jump_vert' || phase === 'commit_flick';
  const pressed = !!it.fire && !actor._prevIntent?.fire;
  const buffered = (wr.catalogState?.swingBuffer || 0) > 0 || (wr.s3RollerFlickBuffer || 0) > 0;
  // The post-swing delay is part of the swing cycle: a hop there leaves the
  // next press airborne, which the runner admits as a vertical swing.
  const recovering = (Number.isFinite(wr.cooldown) ? wr.cooldown : 0) > EPS;
  stampCombatLock(brain, LOCK_NO_AUTO_SQUID, swinging || flick);
  stampCombatLock(brain, LOCK_NO_HIT_HOP, swinging || phase === 'commit_flick' || pressed || buffered || recovering);
}

/**
 * Applies authentic Splatoon 3 Roller combat AI:
 * - Preserves Round 1 emergeDelay protection (commit_flick holds fire through emergeDelay without squid chatter).
 * - Differentiates all 5 rollers with O(1) zero-allocation logic:
 *   * Carbon: rapid angled squid sharking, agile mid-close jump-vertical flicks, fast re-submerge.
 *   * Splat: horizontal 1-shot spacing + ledge/elevation jump-vertical flicks + point-blank crush.
 *   * Dynamo: mid-range heavy horizontal suppression, spacing discipline, and combat ink recovery.
 *   * Flingza: fast 8%-ink close horizontal defense + long 12%-ink mid-range vertical flicks.
 *   * Big Swig: vertical-flick primary combat (only 1-shot & strong 2-shot) + close wide sweep fallback.
 * - Uses lightweight O(1) phase modulation for human-like strafe/spacing rhythm while preserving full aimError.
 */
export function applyRollerCombat(brain, G, actor, dt, move, ctx = {}) {
  const res = rollerCombatStep(brain, G, actor, dt, move, ctx);
  if (brain && actor?.intent && actor.weaponRunner) stampRollerCombatLocks(brain, actor, actor.weaponRunner);
  return res;
}

function rollerCombatStep(brain, G, actor, dt, move, ctx) {
  const it = actor?.intent;
  const wr = actor?.weaponRunner;
  if (!brain || !it || !wr) return null;

  const cState = ensureCombatState(brain, actor);
  if (brain._rollerPaintState) brain._rollerPaintState.dryRefillYaw = null;
  if (actor.alive === false || actor.superJumpState) {
    resetRollerTransientState(brain);
    it.fire = false;
    it.jump = false;
    it.squid = false;
    return null;
  }
  if (!specialAllowsMain(actor)) {
    resetRollerTransientState(brain);
    return null;
  }
  if (it.special || it.sub || wr.aimingSub) {
    cState.phase = 'idle';
    cState.timer = 0;
    cState.wantVertical = false;
    brain._rollerRollTime = 0;
    it.fire = false;
    it.jump = false;
    it.squid = false;
    return null;
  }
  if (actor.climbing) {
    cState.phase = 'idle';
    cState.timer = 0;
    cState.wantVertical = false;
    brain._rollerRollTime = 0;
    it.fire = false;
    return null;
  }

  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
  const arch = resolveRollerArchetype(actor.weapon);
  cState.tempoTime += stepDt;

  const dist = Number.isFinite(ctx?.dist) && ctx.dist >= 0 ? ctx.dist : 6;
  const dx = Number.isFinite(ctx?.dx) ? ctx.dx : 0;
  const dz = Number.isFinite(ctx?.dz) ? ctx.dz : 1;
  const enemyVisible = !!ctx?.enemyVisible;
  const dy = Number.isFinite(ctx?.dy)
    ? ctx.dy
    : (enemyVisible && Number.isFinite(typeof brain._trackedTarget === 'function' ? brain._trackedTarget()?.pos?.y : brain.target?.pos?.y) && Number.isFinite(actor.pos?.y)
      ? (typeof brain._trackedTarget === 'function' ? brain._trackedTarget()?.pos?.y : brain.target?.pos?.y) - actor.pos.y
      : 0);
  const aimed = !!ctx?.aimed;
  const off = Number.isFinite(ctx?.off) ? ctx.off : (aimed ? 0.05 : 0.4);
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
  const baseSide =
    Number.isFinite(brain.strafeS) && brain.strafeS !== 0
      ? brain.strafeS
      : (Number.isFinite(brain.strafe) && brain.strafe !== 0 ? brain.strafe : 0.65);
  // Subtle human tempo wave modulates strafe amplitude smoothly without sudden robotic reversals
  const tempoWave = Math.sin(cState.tempoTime * arch.strafeFreq + cState.seed);
  const side = baseSide * (1 + tempoWave * 0.14);
  const onOwnInk = actor.groundTeam === 1;
  const onEnemyInk = actor.groundTeam === 2;
  const hpFrac = Number.isFinite(actor.hp) ? actor.hp / 100 : 1;
  const swinging = isRollerSwinging(wr);
  const rolling = !!wr.rolling;
  const cooldown = Number.isFinite(wr.cooldown) ? wr.cooldown : 0;
  const reactReady = (Number.isFinite(brain.react) ? brain.react : 0) <= 0;

  if (arch.id === 'normal' && (dist <= 7.5 || swinging || cState.phase === 'commit_flick')) {
    brain.dodgeCd = Math.max(Number.isFinite(brain.dodgeCd) ? brain.dodgeCd : 0, 0.25);
  }

  // Reset paint roll tracking when entering combat
  brain._rollerRollTime = 0;
  brain._rollerSwimGap = 0;
  cState.lastDist = dist;

  // 1. Mid-swing: NEVER interrupt with squid! Release fire during windup so we don't accidentally
  //    drop into slow rolling (and incur 16F rollStop lock) unless crushing at point-blank.
  if (swinging) {
    cState.phase = 'idle';
    cState.timer = 0;
    it.squid = false;
    it.jump = false;
    it.fire = Boolean(enemyVisible && arch.canCrushKill && dist < 2.2 && inkFrac > 0.04);
    // Archetype-calibrated step during swing: Dynamo holds spacing; Carbon/Splat step into 1-shot zone
    let fwd = dist > arch.horizKillDist * 0.65 ? 0.85 : 0.25;
    if (arch.id === 'heavy' && dist < arch.keepDistMin) {
      fwd = -0.25;
    } else if (arch.id === 'compact' && dist > arch.preferredCombatDist) {
      fwd = 0.92;
    }
    const mvx = nx * fwd - nz * side * 0.45;
    const mvz = nz * fwd + nx * side * 0.45;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 0.01) setMove(move, mvx / ml, mvz / ml);
    return null;
  }

  // 2. Active rolling in combat: only keep rolling for an immediate point-blank crush!
  if (rolling) {
    const canCrushNow =
      enemyVisible &&
      inkFrac > 0.02 &&
      ((arch.canCrushKill && dist < 2.6) || (!arch.canCrushKill && dist < 1.6));
    if (canCrushNow) {
      it.fire = true;
      it.squid = false;
      it.jump = false;
      setMove(move, nx, nz);
      return null;
    }
    // Otherwise lift the drum immediately (must return with fire=false for 1 tick to exit rolling)
    it.fire = false;
    it.squid = false;
    it.jump = false;
    cState.phase = 'idle';
    cState.timer = 0;
    return null;
  }

  // 3. Ongoing flick commitment (survives squid -> kid emergeDelay without 1-frame tap drop!)
  if (cState.phase === 'commit_flick') {
    cState.timer += stepDt;
    if (cooldown > 0.02 || cState.timer >= 0.16 || inkFrac < 0.03 || isRollStopMainLocked(wr, G)) {
      cState.phase = 'idle';
      cState.timer = 0;
      cState.wantVertical = false;
      it.fire = false;
    } else {
      it.fire = true;
      it.squid = false;
      it.jump = false;
      if (cState.wantVertical && actor.grounded !== true) {
        return setAimOut(cState.aimOut, wantYaw, clampVal(wantPitch + arch.vertPitchBias, -1.1, 1.0));
      }
      return null;
    }
  }

  // 4. Ongoing jump-to-vertical flick transition (B -> air ZR edge)
  if (cState.phase === 'jump_vert') {
    cState.timer += stepDt;
    if (
      inkFrac < arch.minVertFlickInk ||
      isRollStopMainLocked(wr, G) ||
      (!enemyVisible && (brain.lostTimer || 0) > 0.45)
    ) {
      cState.phase = 'idle';
      cState.timer = 0;
      cState.wantVertical = false;
      it.fire = false;
      it.jump = false;
    } else if (!actor.grounded) {
      // Airborne: press ZR now to commit vertical flick!
      it.fire = true;
      it.squid = false;
      it.jump = false;
      cState.phase = 'commit_flick';
      cState.timer = 0;
      return setAimOut(cState.aimOut, wantYaw, clampVal(wantPitch + arch.vertPitchBias, -1.1, 1.0));
    } else if (cState.timer >= 0.08) {
      // Jump failed to take off (e.g. ceiling or grounded lock): abort vertical flick cleanly
      // instead of firing a grounded horizontal flick with vertical pitch bias.
      cState.phase = 'idle';
      cState.timer = 0;
      cState.wantVertical = false;
      it.fire = false;
      it.jump = false;
      return null;
    } else {
      it.fire = false;
      it.squid = false;
      it.jump = true;
      return setAimOut(cState.aimOut, wantYaw, clampVal(wantPitch + arch.vertPitchBias, -1.1, 1.0));
    }
  }

  // 5. Edge-reset frame when previous intent held fire
  if (cState.phase === 'prep_release') {
    cState.phase = 'idle';
    cState.timer = 0;
  }

  // 6. Determine combat attack decision (horizontal 1-shot vs jump-vertical mid-range vs corner pre-flick)
  const rollStopLocked = isRollStopMainLocked(wr, G);
  const canBufferNormalHoriz =
    arch.id === 'normal' &&
    !rollStopLocked &&
    cooldown > EPS &&
    cooldown <= 0.14 &&
    !actor._prevIntent?.fire &&
    inkFrac >= arch.minHorizFlickInk &&
    dist <= arch.horizKillDist;
  const canHorizFlick = !rollStopLocked && (cooldown <= EPS || canBufferNormalHoriz) && inkFrac >= arch.minHorizFlickInk;
  const canVertFlick = !rollStopLocked && cooldown <= EPS && inkFrac >= arch.minVertFlickInk;

  // Heavy roller (Dynamo) combat ink discipline: when ink is depleted outside emergency range,
  // briefly recover in own ink instead of stalling dry mid-fight.
  if (arch.id === 'heavy') {
    if (inkFrac < arch.minFlickInk) {
      cState.recoveringInk = true;
    } else if (cState.recoveringInk && (inkFrac >= 0.30 || dist < 6.5)) {
      cState.recoveringInk = false;
    }
  } else {
    cState.recoveringInk = false;
  }

  let wantAttack = false;
  let wantVertical = false;

  if (enemyVisible && reactReady && !cState.recoveringInk && (canHorizFlick || canVertFlick)) {
    const elevatedTarget = dy > arch.elevVertDy && dist <= arch.vertMaxDist;
    const inHorizKill = dist <= arch.horizKillDist;
    const inHorizMax = dist <= arch.horizMaxDist;
    const inVertZone = dist >= arch.vertMinDist && dist <= arch.vertMaxDist;

    // Wider aim tolerance for fan-shaped horizontal flick; tighter for narrow vertical flick
    const horizAimOk = aimed || off < 0.34;
    const vertAimOk = aimed || off < 0.20;

    if (elevatedTarget && vertAimOk && canVertFlick) {
      wantAttack = true;
      wantVertical = true;
    } else if (arch.preferVerticalCombat) {
      // Big Swig: vertical flick is the only 1-shot and main mid-range 2-shot tool;
      // use wide horizontal flick at point-blank (< 3.2m) or when enemy strafes wide.
      if (inVertZone && vertAimOk && canVertFlick) {
        wantAttack = true;
        wantVertical = true;
      } else if (inHorizMax && horizAimOk && canHorizFlick) {
        wantAttack = true;
        wantVertical = false;
      }
    } else if (arch.id === 'compact') {
      // Carbon: lethal close horizontal flick (31F), agile jump-vertical flick at 4.8-11.2m;
      // when sharking in own ink at far vertical fringe (> 8.8m) without tight aim, prefer closing silently first.
      if (inHorizKill && horizAimOk && canHorizFlick) {
        wantAttack = true;
        wantVertical = false;
      } else if (inVertZone && vertAimOk && canVertFlick && (dist <= 8.8 || !onOwnInk || aimed)) {
        wantAttack = true;
        wantVertical = true;
      } else if (inHorizMax && horizAimOk && canHorizFlick) {
        wantAttack = true;
        wantVertical = false;
      }
    } else if (arch.id === 'hunter') {
      // Flingza: crisp 40F horizontal flick at close range (even down to 8% ink),
      // long 4.1-line vertical flick at mid-range (6.5-16.5m).
      if (inHorizKill && horizAimOk && canHorizFlick) {
        wantAttack = true;
        wantVertical = false;
      } else if (inVertZone && vertAimOk && canVertFlick) {
        wantAttack = true;
        wantVertical = true;
      } else if (inHorizMax && horizAimOk && canHorizFlick) {
        wantAttack = true;
        wantVertical = false;
      }
    } else if (arch.id === 'normal') {
      // Splat Roller: prioritize 1-shot horizontal flick <= 7.2m; on own ink in 7.2..11.5m,
      // prefer angled squid approach over exposed standing flicks unless lined up dead-on.
      const normalVertOk = !onOwnInk
        ? vertAimOk
        : (aimed && off < 0.08 && hpFrac >= 0.70 && dist <= 11.2);
      if (inHorizKill && horizAimOk && canHorizFlick) {
        wantAttack = true;
        wantVertical = false;
      } else if (inVertZone && normalVertOk && canVertFlick) {
        wantAttack = true;
        wantVertical = true;
      } else if (inHorizMax && !onOwnInk && horizAimOk && canHorizFlick) {
        wantAttack = true;
        wantVertical = false;
      }
    } else {
      // Dynamo: horizontal 1-shot/suppression in primary zone, jump-vertical at long range
      if (inHorizKill && horizAimOk && canHorizFlick) {
        wantAttack = true;
        wantVertical = false;
      } else if (inVertZone && vertAimOk && canVertFlick) {
        wantAttack = true;
        wantVertical = true;
      } else if (inHorizMax && horizAimOk && canHorizFlick) {
        wantAttack = true;
        wantVertical = false;
      }
    }
  } else if (
    // Corner / cover pre-flick right after target breaks LOS (uses lastSeenPos, zero wall-hack)
    !enemyVisible &&
    brain.target &&
    (brain.lostTimer || 0) > 0 &&
    (brain.lostTimer || 0) < 0.75 &&
    canHorizFlick &&
    !cState.recoveringInk &&
    dist <= arch.horizMaxDist &&
    inkFrac >= arch.minHorizFlickInk + 0.08 &&
    off < 0.28
  ) {
    wantAttack = true;
    wantVertical = false;
  }

  if (
    !wantAttack &&
    arch.id === 'normal' &&
    enemyVisible &&
    reactReady &&
    aimed &&
    actor.weapon?.sub === 'curling' &&
    dist >= 8.5 &&
    dist <= 14.0 &&
    !swinging &&
    !rolling &&
    cooldown <= EPS &&
    !actor._prevIntent?.fire &&
    inkFrac >= 0.72 &&
    Number.isFinite(brain.bombCd) &&
    brain.bombCd <= 0 &&
    specialAllowsSub(actor)
  ) {
    it.sub = true;
    it.fire = false;
    it.squid = false;
    brain.bombCd = 4.2;
    return null;
  }

  // 7. Execute attack initiation
  if (wantAttack) {
    if (actor._prevIntent?.fire) {
      // Must drop fire for 1 tick to generate a clean firePressed rising edge on the next tick
      it.fire = false;
      it.squid = false;
      it.jump = false;
      cState.phase = 'prep_release';
      cState.timer = 0;
      cState.wantVertical = wantVertical;
      return null;
    }

    if (wantVertical && actor.grounded !== false) {
      // Step 1 of jump-vertical flick: jump first (B), then fire in air (ZR)
      it.jump = true;
      it.fire = false;
      it.squid = false;
      cState.phase = 'jump_vert';
      cState.timer = 0;
      cState.wantVertical = true;
      return setAimOut(cState.aimOut, wantYaw, clampVal(wantPitch + arch.vertPitchBias, -1.1, 1.0));
    }

    // Commit horizontal flick (or airborne vertical flick) and hold through emergeDelay
    it.fire = true;
    it.squid = false;
    it.jump = false;
    cState.phase = 'commit_flick';
    cState.timer = 0;
    cState.wantVertical = wantVertical;
    if (arch.id === 'heavy' && dist < arch.horizMaxDist * 0.85) {
      const mvx = -nx * 0.55 - nz * side * 0.82;
      const mvz = -nz * 0.55 + nx * side * 0.82;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.01) setMove(move, mvx / ml, mvz / ml);
    }
    return wantVertical
      ? setAimOut(cState.aimOut, wantYaw, clampVal(wantPitch + arch.vertPitchBias, -1.1, 1.0))
      : null;
  }

  // 8. Non-firing combat movement: stealth angled approach, spacing, or low-HP reposition
  it.fire = false;

  // 8a. Low-HP spotted outside lethal horizontal range: disengage diagonally into own ink to reset
  if (hpFrac < 0.42 && enemyVisible && dist > (arch.id === 'heavy' ? 5.5 : arch.id === 'normal' ? arch.horizKillDist : 4.2)) {
    const mvx = -nx * 0.78 - nz * side * 0.62;
    const mvz = -nz * 0.78 + nx * side * 0.62;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 0.01) setMove(move, mvx / ml, mvz / ml);
    if (onOwnInk && !isSquidLocked(wr, G)) it.squid = true;
    return null;
  }

  // 8b. Enemy ink underfoot while out of lethal range: clear feet instead of crawling in squid
  if (onEnemyInk && canHorizFlick && dist > arch.horizKillDist && !rollerOwnExit(brain, G, actor, move, dist)) {
    if (!actor._prevIntent?.fire) {
      it.fire = true;
      it.squid = false;
      cState.phase = 'commit_flick';
      cState.timer = 0;
      cState.wantVertical = false;
      return setAimOut(cState.aimOut, wantYaw, Math.min(wantPitch, -0.26));
    }
  }

  // 8c. Spacing & evasive angled approach (calibrated per archetype + gentle tempo rhythm)
  if (dist > arch.preferredCombatDist + 1.2) {
    // Close distance on an angled vector instead of walking straight into gunfire
    const fastNormalClose = arch.id === 'normal' && onOwnInk && dist > arch.horizKillDist && dist <= 11.5;
    const fwdWeight = dist > arch.vertMaxDist ? 0.86 : (fastNormalClose ? 0.82 : (arch.stealthApproach ? 0.70 : 0.74));
    const sideWeight = dist > arch.vertMaxDist ? 0.50 : (fastNormalClose ? 0.68 : arch.approachSideBias);
    const mvx = nx * fwdWeight - nz * side * sideWeight;
    const mvz = nz * fwdWeight + nx * side * sideWeight;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 0.01) setMove(move, mvx / ml, mvz / ml);

    // Swim in own ink ONLY when not mid-commit and outside immediate 1-shot range (or waiting on cooldown/ink)
    const shouldSwimApproach =
      onOwnInk &&
      !isSquidLocked(wr, G) &&
      (dist > arch.horizKillDist || cooldown > arch.cooldownSwimMin || cState.recoveringInk);
    if (shouldSwimApproach) {
      it.squid = true;
      if (arch.id === 'normal') actor._s3BotFormIntentBypass = true;
    }
  } else if (dist < arch.keepDistMin && enemyVisible && (arch.id === 'heavy' || arch.preferVerticalCombat)) {
    // Dynamo & Big Swig: backstep diagonally out of point-blank range to preserve sweet-spot spacing
    const mvx = -nx * 0.55 - nz * side * 0.82;
    const mvz = -nz * 0.55 + nx * side * 0.82;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 0.01) setMove(move, mvx / ml, mvz / ml);
    if (onOwnInk && (cooldown > arch.cooldownSwimMin || cState.recoveringInk) && !isSquidLocked(wr, G)) {
      it.squid = true;
    }
  } else {
    // Inside close combat zone while waiting for cooldown: weave laterally with organic rhythm
    const fwdWeight = (dist > arch.preferredCombatDist * 0.6 ? 0.35 : -0.15) + tempoWave * 0.08;
    const mvx = nx * fwdWeight - nz * side * 0.90;
    const mvz = nz * fwdWeight + nx * side * 0.90;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 0.01) setMove(move, mvx / ml, mvz / ml);
    if (onOwnInk && (cooldown > arch.cooldownSwimMin || cState.recoveringInk) && !isSquidLocked(wr, G)) {
      it.squid = true;
    }
  }

  return null;
}
