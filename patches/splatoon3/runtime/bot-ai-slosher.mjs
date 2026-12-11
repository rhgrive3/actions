// Dedicated Splatoon 3 Slosher-family Bot AI module (combat & turf painting).
// Pure AI input, movement, spacing, ballistic pitch, and rhythm control — zero weapon stat edits,
// zero aimError cheats, zero wall-hack/live-target peeking behind cover.
// Designed for O(1) per-tick execution with zero hot-path allocations and natural human-like motion.
//
// Grounded in Splatoon 3 mechanics & main-weapon-catalog-data.mjs physics for all 6 Sloshers:
// - Tri-Slosher (ヒッセン, WeaponSlosherDiffusion):
//   Short range (11.0m), fast 23F cadence, 0.066 run speed, 5.7% ink, 62x2 2-hit kill,
//   massive 1.07m hitbox + ±15° 3-way fan. Aggressive close-range skirmisher: swim-closes into
//   4.0-7.5m, tight lateral strafing, forgiving fan aim tolerance, upward arc at 8-11m.
// - Slosher (バケットスロッシャー, WeaponSlosherStrong):
//   Mid range (14.5m), 29F cadence, slow 0.040 firing walk speed, 7.6% ink, 70x2 2-hit kill.
//   Arc-duelist: between-shot squid-step repositioning, ballistic pitch lift at 10-14.5m,
//   over-cover lobbing onto lastSeenPos, and 3-lane rhythmic turf painting.
// - Sloshing Machine (スクリュースロッシャー, WeaponSlosherLauncher):
//   Mid range (14.7m), 38F cadence, fastest 0.070 run speed, 9.2% ink, 76 direct + 38 spiral.
//   High-mobility mid-range kiter: crisp strafe weaving, between-shot squid-step, signature
//   over-cover spiral lobbing, and rhythmic sector turf painting.
// - Bloblobber (オーバーフロッシャー, WeaponSlosherBathtub):
//   Mid-long range (15.0m), 32F cadence, 0.050 run speed, 8.0% ink, 32x4 bouncing bubbles.
//   Lane-denial kiter: maintains 10.5-15.5m distance, low-bounce flat pitch at mid range and
//   elevated arc at far range, continuous rhythmic corridor pressure & bounce-around-cover.
// - Explosher (エクスプロッシャー, WeaponSlosherWashtub):
//   Long range (20.7m), 55F cadence, 25F post-delay, 11.7% ink, 70F ink lock, 55 direct + 35 blast.
//   Backline artillery: kites aggressively under 14m, aims slightly downward at 7-13m so shells
//   trigger 55+35=90 floor splash instead of sailing over heads, lifts pitch gently to 20.7m,
//   strict ink discipline & between-shot squid recovery.
// - Dread Wringer (モップリン, WeaponSlosherDouble):
//   Mid range (15.5m), 45F cadence, tiny 6F post-delay, 0.040 run speed, 9.0% ink, 48+42 twin waves
//   (Unit 1 delayed 8F with live aim). Guards the 8F 2nd-wave window before between-shot squid-step,
//   applies V-split 2nd-wave yaw kick in turf painting, and lobs twin waves over cover.

import { botRawWeaponFamily } from './bot-turf-paint.mjs';
import { specialAllowsMain } from './bot-special-movement.mjs';
import { botNoteThreat, botThreatReach } from './bot-engagement.mjs';

const EPS = 1e-6;

// DUEL-20261211-N12-EXPLOSHER-LANE (washtub only): submerged re-space along a
// probed rear own-ink lane. Margin = enemy kid closing speed (PLAYER.runSpeed
// 6.0, config.js) x worst trigger lag (perception think max 0.25s, bots.js,
// + 16F windup transform lock; measured lock remainder max 0.267s over base
// probe2 samples 2026-12-11, postShotLock unset on the catalog weapon).
// Exit gain = (swimSpeed 11.8 - runSpeed 6.0) x one 55F lob cycle: the swim
// replaces exactly one cycle of suppressed fire at best (upper bound; swim
// accel makes realized gain smaller - reported from candidate events).
const LANE_MARGIN_M = 6.0 * (0.25 + 16 / 60);
const LANE_EXIT_GAIN_M = (11.8 - 6.0) * (55 / 60);
const LANE_TIMEOUT_S = 110 / 60; // two 55F lob cycles, then emerge wherever we are
const LANE_OFF_LANE_ABORT_S = 0.5; // >0.5s swimming off own ink aborts (enemy-ink 20dps => ~10hp)
const LANE_PROBE_CD_S = 0.25; // one probe per perception cadence at most
const LANE_CLOSING_M = 1.0; // >1m closed per 0.5s window = sustained >2m/s closing
const LANE_CLOSING_WINDOW_S = 0.5;

export const SLOSHER_ARCHETYPES = Object.freeze({
  tri: Object.freeze({
    key: 'tri',
    defaultRange: 11.0,
    defaultInkCost: 0.057,
    sweetMinFrac: 0.36,
    sweetPrefFrac: 0.54,
    sweetMaxFrac: 0.72,
    reachFrac: 1.04,
    arcStartDist: 4.0,
    arcEndDist: 11.2,
    arcPitchNear: -0.02,
    arcPitchFar: 0.085,
    coverPitchLift: 0.14,
    coverShotCap: 2,
    coverMinInk: 0.10,
    coverLostMax: 1.35,
    kiteBackWeight: 0.55,
    kiteStrafeWeight: 0.88,
    sweetStrafeWeight: 0.96,
    combatStrafeFreq: 2.85,
    pushBias: 0.26,
    sloshAimOffTol: 0.26,
    swimBetweenShots: false,
    combatSwimCdMin: 0.22,
    secondWaveGuardS: 0,
    combatLowInk: 0.10,
    evadeJumpCd: 1.10,
    paintSectorStepRad: 0,
    paintSwimCdMin: 0.24,
  }),
  bucket: Object.freeze({
    key: 'bucket',
    defaultRange: 14.5,
    defaultInkCost: 0.076,
    sweetMinFrac: 0.56,
    sweetPrefFrac: 0.75,
    sweetMaxFrac: 0.94,
    reachFrac: 1.05,
    arcStartDist: 6.0,
    arcEndDist: 14.8,
    arcPitchNear: -0.02,
    arcPitchFar: 0.095,
    coverPitchLift: 0.16,
    coverShotCap: 3,
    coverMinInk: 0.12,
    coverLostMax: 1.60,
    kiteBackWeight: 0.80,
    kiteStrafeWeight: 0.68,
    sweetStrafeWeight: 0.86,
    combatStrafeFreq: 1.95,
    pushBias: 0.04,
    sloshAimOffTol: 0.21,
    swimBetweenShots: true,
    combatSwimCdMin: 0.14,
    secondWaveGuardS: 0,
    combatLowInk: 0.14,
    evadeJumpCd: 1.45,
    paintSectorStepRad: 0.54,
    paintSwimCdMin: 0.16,
  }),
  machine: Object.freeze({
    key: 'machine',
    defaultRange: 14.7,
    defaultInkCost: 0.092,
    sweetMinFrac: 0.64,
    sweetPrefFrac: 0.80,
    sweetMaxFrac: 0.96,
    reachFrac: 1.04,
    arcStartDist: 6.0,
    arcEndDist: 14.8,
    arcPitchNear: -0.03,
    arcPitchFar: 0.075,
    coverPitchLift: 0.18,
    coverShotCap: 3,
    coverMinInk: 0.14,
    coverLostMax: 1.75,
    kiteBackWeight: 0.84,
    kiteStrafeWeight: 0.70,
    sweetStrafeWeight: 0.94,
    combatStrafeFreq: 2.30,
    pushBias: 0.0,
    sloshAimOffTol: 0.19,
    swimBetweenShots: true,
    combatSwimCdMin: 0.16,
    secondWaveGuardS: 0,
    combatLowInk: 0.16,
    evadeJumpCd: 1.40,
    paintSectorStepRad: 0.36,
    paintSwimCdMin: 0.18,
  }),
  blob: Object.freeze({
    key: 'blob',
    defaultRange: 15.0,
    defaultInkCost: 0.080,
    sweetMinFrac: 0.68,
    sweetPrefFrac: 0.86,
    sweetMaxFrac: 1.04,
    reachFrac: 1.12,
    arcStartDist: 6.0,
    arcEndDist: 16.0,
    arcPitchNear: -0.04,
    arcPitchFar: 0.12,
    coverPitchLift: 0.08,
    coverShotCap: 3,
    coverMinInk: 0.12,
    coverLostMax: 1.65,
    kiteBackWeight: 0.88,
    kiteStrafeWeight: 0.62,
    sweetStrafeWeight: 0.84,
    combatStrafeFreq: 1.70,
    pushBias: -0.06,
    sloshAimOffTol: 0.20,
    swimBetweenShots: false,
    combatSwimCdMin: 0.22,
    secondWaveGuardS: 0,
    combatLowInk: 0.14,
    evadeJumpCd: 1.75,
    paintSectorStepRad: 0,
    paintSwimCdMin: 0.22,
  }),
  explosher: Object.freeze({
    key: 'explosher',
    defaultRange: 20.7,
    defaultInkCost: 0.117,
    sweetMinFrac: 0.72,
    sweetPrefFrac: 0.88,
    sweetMaxFrac: 0.99,
    reachFrac: 1.04,
    arcStartDist: 7.0,
    arcEndDist: 20.5,
    arcPitchNear: -0.08,
    arcPitchFar: 0.05,
    coverPitchLift: 0.12,
    coverShotCap: 2,
    coverMinInk: 0.18,
    coverLostMax: 1.75,
    kiteBackWeight: 0.92,
    kiteStrafeWeight: 0.54,
    sweetStrafeWeight: 0.76,
    combatStrafeFreq: 1.25,
    pushBias: -0.08,
    sloshAimOffTol: 0.22,
    swimBetweenShots: true,
    combatSwimCdMin: 0.20,
    secondWaveGuardS: 0,
    combatLowInk: 0.22,
    evadeJumpCd: 0,
    paintSectorStepRad: 0.34,
    paintSwimCdMin: 0.22,
  }),
  dread: Object.freeze({
    key: 'dread',
    defaultRange: 15.5,
    defaultInkCost: 0.090,
    sweetMinFrac: 0.60,
    sweetPrefFrac: 0.78,
    sweetMaxFrac: 0.96,
    reachFrac: 1.05,
    arcStartDist: 6.0,
    arcEndDist: 15.5,
    arcPitchNear: -0.02,
    arcPitchFar: 0.095,
    coverPitchLift: 0.16,
    coverShotCap: 2,
    coverMinInk: 0.14,
    coverLostMax: 1.60,
    kiteBackWeight: 0.94,
    kiteStrafeWeight: 0.66,
    sweetStrafeWeight: 0.84,
    combatStrafeFreq: 1.65,
    pushBias: 0.02,
    sloshAimOffTol: 0.22,
    swimBetweenShots: true,
    combatSwimCdMin: 0.14,
    secondWaveGuardS: 0.15,
    combatLowInk: 0.16,
    evadeJumpCd: 1.55,
    paintSectorStepRad: 0,
    paintSwimCdMin: 0.18,
  }),
});

const _slosherStates = new WeakMap();
const _slosherPaintAimOut = { wantYaw: NaN, wantPitch: NaN };

function clampVal(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function angleDiff(a, b) {
  let d = a - b;
  if (!Number.isFinite(d)) return 0;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function finite(v, fallback) {
  return Number.isFinite(v) ? v : fallback;
}

function humanWave(t, ph, freq) {
  return Math.sin(t * freq + ph) * 0.65 + Math.sin(t * freq * 1.73 + ph * 1.37) * 0.35;
}

function resolvePhase(brain, actor) {
  if (Number.isFinite(brain?.ph1)) return brain.ph1;
  const id = actor?.id;
  if (typeof id === 'number' && Number.isFinite(id)) return id * 1.618;
  return 0.73;
}

function setMoveXZ(move, x, z) {
  if (!move) return;
  if (typeof move.set === 'function') move.set(x, 0, z);
  else {
    move.x = x;
    move.z = z;
  }
}

function isNearWaterSafe(brain, actor, margin) {
  return typeof brain?._nearWater === 'function' && brain._nearWater(actor, margin);
}

function getSlosherState(brain, actor) {
  let st = _slosherStates.get(brain);
  if (!st) {
    st = {
      coverShots: 0,
      lastCoverTarget: null,
      combatJumpCd: 0,
      prevCombatCd: 0,
      secondWaveT: 0,
      combatRefillLatch: false,
      disengageT: 0,
      laneActive: false,
      laneT: 0,
      laneExitDist: 0,
      laneTarget: null,
      laneEpisodeTarget: null,
      laneUsed: false,
      laneHistT: null,
      laneHistDist: 0,
      laneHistPrevDist: 0,
      laneOffT: 0,
      laneProbeCd: 0,
      _laneStats: { own: 0, enemy: 0, empty: 0, n: 0 },
      life: null,
      _aimOut: { wantYaw: 0, wantPitch: 0 },
    };
    _slosherStates.set(brain, st);
  }
  const life = typeof actor?.netLife === 'number' && Number.isFinite(actor.netLife) ? actor.netLife : null;
  if (life !== null) {
    // m6-leak: #2092 life-reset was written for the target explosher only.
    // Non-target sloshers (e.g. s3-slosher-double) must keep the pre-#2092
    // behaviour where combat latch/edge state persists across lives.
    if (st.life !== null && st.life !== life && resolveSlosherArchetype(actor?.weapon)?.key === 'explosher') {
      // m6-r3fix (P4 R3 m3 L1): clear ALL explosher temporary state on life
      // change, matching sibling adapters. The brain-attached turf state is
      // reset here too because getSlosherState is the life-change detector
      // reached from both the combat and turf entries. Non-target sloshers
      // never enter this block, so their A behaviour is unchanged.
      st.disengageT = 0;
      st.combatRefillLatch = false;
      st.laneActive = false;
      st.laneT = 0;
      st.laneUsed = false;
      st.laneTarget = null;
      st.laneEpisodeTarget = null;
      st.laneHistT = null;
      st.laneOffT = 0;
      st.laneProbeCd = 0;
      st.prevCombatCd = 0;
      st.coverShots = 0;
      st.lastCoverTarget = null;
      st.combatJumpCd = 0;
      st.secondWaveT = 0;
      brain._slosherPrevCd = 0;
      brain._slosherSectorIdx = 0;
      brain._slosherRefillLatch = false;
    }
    st.life = life;
  }
  return st;
}

function isPostShotLocked(wr) {
  if (!wr) return false;
  if (wr.catalogState?.pending) return true;
  if (Number.isFinite(wr.s3SloshPostShot) && wr.s3SloshPostShot > EPS) return true;
  if (Number.isFinite(wr.slosh) && wr.slosh >= 0) return true;
  return false;
}

function getSlosherShotInkFrac(weapon, arch) {
  const catalogConsume = weapon?.catalogRecord?.parameters?.WeaponParam?.InkConsume;
  if (Number.isFinite(catalogConsume) && catalogConsume > 0 && catalogConsume <= 1) {
    return catalogConsume;
  }
  if (Number.isFinite(weapon?.inkPerShot) && weapon.inkPerShot > 0) {
    return weapon.inkPerShot > 1 ? weapon.inkPerShot / 100 : weapon.inkPerShot;
  }
  return arch ? arch.defaultInkCost : 0.076;
}

/**
 * O(1) classifier mapping any Slosher weapon record to its frozen archetype profile.
 */
export function resolveSlosherArchetype(weapon) {
  if (!weapon || typeof weapon !== 'object') return SLOSHER_ARCHETYPES.bucket;
  const actorName =
    weapon.sourceMainActor ||
    weapon.catalogRecord?.sourceActor ||
    weapon.catalogRecord?.sourceMainActor ||
    '';
  if (actorName === 'WeaponSlosherDiffusion') return SLOSHER_ARCHETYPES.tri;
  if (actorName === 'WeaponSlosherLauncher') return SLOSHER_ARCHETYPES.machine;
  if (actorName === 'WeaponSlosherBathtub') return SLOSHER_ARCHETYPES.blob;
  if (actorName === 'WeaponSlosherWashtub') return SLOSHER_ARCHETYPES.explosher;
  if (actorName === 'WeaponSlosherDouble') return SLOSHER_ARCHETYPES.dread;
  if (actorName === 'WeaponSlosherStrong') return SLOSHER_ARCHETYPES.bucket;

  const id = String(weapon.id || '').toLowerCase();
  if (id.includes('diffusion') || id.includes('tri')) return SLOSHER_ARCHETYPES.tri;
  if (id.includes('launcher') || id.includes('machine')) return SLOSHER_ARCHETYPES.machine;
  if (id.includes('bathtub') || id.includes('blob')) return SLOSHER_ARCHETYPES.blob;
  if (id.includes('washtub') || id.includes('explosher')) return SLOSHER_ARCHETYPES.explosher;
  if (id.includes('double') || id.includes('dread') || id.includes('moprin')) return SLOSHER_ARCHETYPES.dread;
  return SLOSHER_ARCHETYPES.bucket;
}

/**
 * Pure O(1) ballistic arc & over-cover pitch solver for Sloshers.
 * Preserves human pitch error (wantPitch - idealPitch) while centering on the true
 * gravity-compensated trajectory for the weapon's archetype and target distance.
 */
export function computeSlosherCombatPitch(dist, range, idealPitch, wantPitch, arch, isCoverLob = false) {
  const safeIdeal = finite(idealPitch, 0);
  const safeWant = finite(wantPitch, safeIdeal);
  const safeDist = Number.isFinite(dist) && dist >= 0 ? dist : 0;
  const a = arch || SLOSHER_ARCHETYPES.bucket;

  // Preserve steep vertical aim when firing up/down ledges
  if (safeIdeal <= -0.26 || safeIdeal >= 0.36) {
    return isCoverLob ? clampVal(safeWant + a.coverPitchLift * 0.5, -0.45, 0.45) : safeWant;
  }

  let arcComp;
  if (a.key === 'explosher') {
    // 60Hz ballistic landing fit for WeaponSlosherWashtub (SpawnSpeedGround=1.4105, GoStraight=8F, AddY=0.10):
    // flat-ground landing knots (dist -> pitch): 6m:-0.278, 8m:-0.233, 10m:-0.207, 12m:-0.186,
    // 14m:-0.163, 16m:-0.132, 18m:-0.087, 20m:0.000, 20.7m:+0.060 rad.
    let flatPitch;
    if (safeDist <= 4.0) flatPitch = -0.355;
    else if (safeDist <= 6.0) flatPitch = -0.355 + 0.077 * ((safeDist - 4.0) / 2.0);
    else if (safeDist <= 8.0) flatPitch = -0.278 + 0.045 * ((safeDist - 6.0) / 2.0);
    else if (safeDist <= 10.0) flatPitch = -0.233 + 0.026 * ((safeDist - 8.0) / 2.0);
    else if (safeDist <= 12.0) flatPitch = -0.207 + 0.021 * ((safeDist - 10.0) / 2.0);
    else if (safeDist <= 14.0) flatPitch = -0.186 + 0.023 * ((safeDist - 12.0) / 2.0);
    else if (safeDist <= 16.0) flatPitch = -0.163 + 0.031 * ((safeDist - 14.0) / 2.0);
    else if (safeDist <= 18.0) flatPitch = -0.132 + 0.045 * ((safeDist - 16.0) / 2.0);
    else if (safeDist <= 20.0) flatPitch = -0.087 + 0.087 * ((safeDist - 18.0) / 2.0);
    else if (safeDist <= 20.7) flatPitch = 0.000 + 0.060 * ((safeDist - 20.0) / 0.7);
    else flatPitch = 0.060;

    const flatIdeal = Math.atan2(-0.25, Math.max(safeDist, 1.0));
    const elevPitch = safeIdeal - flatIdeal;
    arcComp = flatPitch - flatIdeal;

    // Relative elevation adjustment (elevPitch === 0 on flat ground even at dist <= 4.16m):
    // attenuate negative arcComp on high-ground downward shots, lift slightly on upward ledge shots.
    if (elevPitch < -0.06 && arcComp < 0) {
      const downFactor = clamp01((-0.06 - elevPitch) / 0.20);
      arcComp *= 1 - 0.70 * downFactor;
    } else if (elevPitch > 0.08) {
      const upFactor = clamp01((elevPitch - 0.08) / 0.24);
      if (arcComp < 0) arcComp *= 1 - 0.55 * upFactor;
      arcComp += 0.06 * upFactor;
    }

    // Smoothly fade arcComp to 0 approaching steep-aim cutoffs (-0.26 / +0.36) for C0 continuity
    if (safeIdeal < -0.20) {
      arcComp *= clamp01((safeIdeal - (-0.26)) / 0.06);
    } else if (safeIdeal > 0.30) {
      arcComp *= clamp01((0.36 - safeIdeal) / 0.06);
    }
  } else {
    const u = clamp01((safeDist - a.arcStartDist) / Math.max(1.0, a.arcEndDist - a.arcStartDist));
    arcComp = a.arcPitchNear + (a.arcPitchFar - a.arcPitchNear) * u;
  }
  const pitchErr = clampVal(safeWant - safeIdeal, -0.18, 0.18);
  let targetPitch = safeIdeal + arcComp + pitchErr;

  if (isCoverLob) {
    targetPitch = Math.max(targetPitch + a.coverPitchLift, a.arcPitchFar + a.coverPitchLift * 0.65);
    return clampVal(targetPitch, -0.12, 0.36);
  }
  return clampVal(targetPitch, -0.45, 0.42);
}

/**
 * Dedicated O(1) zero-allocation Slosher combat AI.
 * Compatible with botWeakWeaponCombat(brain, G, actor, dt, move, ctx) contract.
 */
export function applySlosherCombat(brain, G, actor, dt, move, ctx) {
  if (!brain || !actor || !ctx) return null;
  const w = actor.weapon;
  if (botRawWeaponFamily(w, ctx.family) !== 'slosher') return null;

  const it = actor.intent;
  const wr = actor.weaponRunner;
  if (!it || !wr) return null;

  const st = getSlosherState(brain, actor);
  // m6-leak: the alive/mode early-return terms are #2092 target (explosher)
  // behaviour. Non-target sloshers keep the pre-#2092 guard exactly.
  const isExplosherGuard = resolveSlosherArchetype(w)?.key === 'explosher';
  if (
    (isExplosherGuard && actor.alive === false) ||
    actor.superJumpState ||
    actor.climbing ||
    !specialAllowsMain(actor) ||
    it.special ||
    (isExplosherGuard && brain.mode && brain.mode !== 'fight')
  ) {
    st.combatRefillLatch = false;
    st.secondWaveT = 0;
    st.disengageT = 0;
    st.laneActive = false;
    return null;
  }
  const arch = resolveSlosherArchetype(w);
  const subDist = Number.isFinite(ctx.dist) && ctx.dist >= 0 ? ctx.dist : Infinity;
  const suppressZeroDmgSub = Boolean(
    ctx.enemyVisible === true &&
    arch.key === 'explosher' &&
    w?.sub === 'pointSensor' &&
    subDist < 17.0
  );
  if (suppressZeroDmgSub && (it.sub || brain._bombAim || brain._releaseBomb)) {
    it.sub = false;
    brain._bombAim = false;
    brain._releaseBomb = false;
  } else if (it.sub || brain._bombAim || brain._releaseBomb) {
    it.fire = false;
    it.squid = false;
    return null;
  }
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
  st.combatJumpCd = Math.max(0, st.combatJumpCd - safeDt);
  st.disengageT = Math.max(0, (st.disengageT || 0) - safeDt);
  if (arch.key === 'explosher') {
    // Suppress involuntary damage-hop from bots.js:241 (heavy post-delay + lower air spawn speed)
    brain.dodgeCd = Math.max(finite(brain.dodgeCd, 0), 0.5);
    if (it.jump && finite(actor.lastDamage, 9) < 0.35) {
      it.jump = false;
    }
  }

  const safeDist = Number.isFinite(ctx.dist) && ctx.dist >= 0 ? ctx.dist : Infinity;
  const safeDx = finite(ctx.dx, 0);
  const safeDz = finite(ctx.dz, 0);
  const safeInk = finite(ctx.inkFrac, 0);
  const safeOff = finite(ctx.off, Infinity);
  const safeIdealPitch = finite(ctx.idealPitch, 0);
  const safeWantYaw = finite(ctx.wantYaw, 0);
  const safeWantPitch = finite(ctx.wantPitch, 0);
  const enemyVisible = ctx.enemyVisible === true;
  const aimed = ctx.aimed === true;

  const rawRange = Number.isFinite(ctx.range) && ctx.range > 0
    ? ctx.range
    : (Number.isFinite(w?.catalogRecord?.matchmakingRange)
      ? w.catalogRecord.matchmakingRange
      : (Number.isFinite(w?.range) && w.range > 0 ? w.range : arch.defaultRange));
  const safeRange = Math.max(5.0, rawRange);
  const reach = safeRange * arch.reachFrac;
  const minShotInk = Math.max(0.04, getSlosherShotInkFrac(w, arch));

  const t = finite(brain.t, 0);
  const ph = resolvePhase(brain, actor);
  const breathWave = humanWave(t, ph, 0.72);
  const strafeWave = humanWave(t, ph + 1.9, arch.combatStrafeFreq);

  const sweetMin = safeRange * (arch.sweetMinFrac + breathWave * 0.015);
  const sweetPref = safeRange * (arch.sweetPrefFrac + breathWave * 0.025);
  const sweetMax = safeRange * (arch.sweetMaxFrac + breathWave * 0.018);

  const invDist = Number.isFinite(safeDist) ? 1 / Math.max(safeDist, 0.01) : 0;
  const nx = safeDx * invDist;
  const nz = safeDz * invDist;
  const rawStrafe = Number.isFinite(brain.strafeS) && brain.strafeS !== 0
    ? brain.strafeS
    : (finite(brain.strafe, 1) * 0.65);
  const side = rawStrafe * (0.82 + 0.18 * strafeWave) + strafeWave * 0.18;

  const cooldown = Math.max(0, finite(wr.cooldown, 0));
  const postLocked = isPostShotLocked(wr);
  const onOwnInk = actor.groundTeam === 1;

  // Dread Wringer (WeaponSlosherDouble): detect newly launched 1st wave so we do not
  // duck into squid before the 8F (0.133s) delayed 2nd wave releases.
  if (arch.secondWaveGuardS > 0) {
    if (cooldown > 0.12 && st.prevCombatCd <= 0.05) {
      st.secondWaveT = arch.secondWaveGuardS;
    } else if (st.secondWaveT > 0) {
      st.secondWaveT = Math.max(0, st.secondWaveT - safeDt);
    }
    st.prevCombatCd = cooldown;
  } else {
    st.secondWaveT = 0;
  }
  const secondWavePending = st.secondWaveT > 0;

  // Reset cover-lob budget when enemy becomes visible again or target changes
  if (enemyVisible || st.lastCoverTarget !== brain.target) {
    st.coverShots = 0;
    st.lastCoverTarget = brain.target || null;
  }

  // 0L. Explosher submerged lane re-space (DUEL-20261211-N12-EXPLOSHER-LANE):
  // entry only on a confirmed tick (seeTimer>1) with noted threat reach,
  // closing (or already inside reach), own ink underfoot AND probed behind
  // (2m & 4m, own>0.6 mirroring _pickRefill). The probe certifies the entry
  // segment only, not the whole swim path; guards + off-lane abort + timeout
  // are the path protection. One entry per continuous target episode.
  if (arch.key === 'explosher') {
    const lane = brain._explosherLane || (brain._explosherLane = {
      entries: 0, ticks: 0, probePass: 0, probeFail: 0, finishSuppress: 0, exits: 0,
    });
    const laneTargetNow = brain.target || null;
    if (st.laneEpisodeTarget !== laneTargetNow) {
      st.laneEpisodeTarget = laneTargetNow;
      st.laneUsed = false;
      if (st.laneTarget !== laneTargetNow) st.laneActive = false;
    }
    const laneTNow = finite(brain.t, 0);
    if (st.laneHistT === null) {
      st.laneHistT = laneTNow;
      st.laneHistDist = safeDist;
      st.laneHistPrevDist = safeDist;
    } else if (laneTNow - st.laneHistT >= LANE_CLOSING_WINDOW_S) {
      st.laneHistPrevDist = st.laneHistDist;
      st.laneHistDist = safeDist;
      st.laneHistT = laneTNow;
    }
    const laneClosing = (st.laneHistPrevDist - safeDist) > LANE_CLOSING_M;
    st.laneProbeCd = Math.max(0, st.laneProbeCd - safeDt);
    const laneDy = Number.isFinite(ctx.dy)
      ? ctx.dy
      : (enemyVisible && actor?.pos && Number.isFinite(typeof brain._trackedTarget === 'function' ? brain._trackedTarget()?.pos?.y : brain.target?.pos?.y) ? (typeof brain._trackedTarget === 'function' ? brain._trackedTarget()?.pos?.y : brain.target?.pos?.y) - actor.pos.y : 0);
    // Entry guard includes the wall-stuck term (do not START a swim while
    // already stuck). Continuation guard excludes noProg: it is a nav-goal
    // progress timer, and a rearward lane swim deliberately moves away from
    // the nav goal, so noProg would truncate every episode at 15-34 ticks
    // (measured episodes2/3, 8/8 exits at noProg=0.267). A wall/corner during
    // continuation is bounded by the 110F timeout + off-lane abort +
    // nearWater guard instead (<=1.83s, never indefinite).
    const laneGuardsOk = laneDy > -0.9 && ctx?.preserveMove !== true
      && !isNearWaterSafe(brain, actor, 1.8) && (brain.noProg || 0) < 0.25;
    const laneContGuardsOk = laneDy > -0.9 && ctx?.preserveMove !== true
      && !isNearWaterSafe(brain, actor, 1.8);
    if (st.laneActive) {
      st.laneT += safeDt;
      if (!laneTargetNow || st.laneTarget !== laneTargetNow || !laneContGuardsOk) {
        st.laneActive = false;
      } else if (!onOwnInk) {
        st.laneOffT += safeDt;
        if (st.laneOffT > LANE_OFF_LANE_ABORT_S) st.laneActive = false;
      } else {
        st.laneOffT = 0;
      }
      if (st.laneActive && (safeDist >= st.laneExitDist || st.laneT >= LANE_TIMEOUT_S)) {
        st.laneActive = false;
      }
      if (!st.laneActive) lane.exits++;
    }
    if (!st.laneActive && !st.laneUsed && laneTargetNow && (brain.seeTimer || 0) > 1 + 1e-9) {
      botNoteThreat(brain);
      const noted = brain._threatTarget === laneTargetNow
        && laneTargetNow.weapon && Number.isFinite(laneTargetNow.weapon.range);
      if (noted && laneGuardsOk && onOwnInk && enemyVisible) {
        const reach = botThreatReach(brain);
        const trigger = Math.min(sweetMin, reach + LANE_MARGIN_M);
        if (safeDist < trigger && (laneClosing || safeDist < reach)) {
          const finishing = Number.isFinite(laneTargetNow.hp) && laneTargetNow.hp <= 90
            && cooldown <= EPS && aimed && safeInk >= minShotInk;
          if (finishing) {
            lane.finishSuppress++;
          } else if (st.laneProbeCd <= 0) {
            let probePass = false;
            const paint = G?.paint;
            if (paint && typeof paint.regionStats === 'function' && actor.pos && safeDist > 0.01) {
              probePass = true;
              for (const pd of [2, 4]) {
                paint.regionStats(actor.pos.x - nx * pd, actor.pos.y, actor.pos.z - nz * pd, 1.2, actor.team, st._laneStats);
                if (!st._laneStats.n || !(st._laneStats.own > 0.6)) { probePass = false; break; }
              }
            }
            if (probePass) {
              lane.probePass++;
              lane.entries++;
              st.laneActive = true;
              st.laneT = 0;
              st.laneOffT = 0;
              st.laneTarget = laneTargetNow;
              st.laneUsed = true;
              st.laneExitDist = clampVal(safeDist + LANE_EXIT_GAIN_M, sweetMin, sweetPref);
            } else {
              lane.probeFail++;
              st.laneProbeCd = LANE_PROBE_CD_S;
            }
          }
        }
      }
    }
    if (st.laneActive) {
      lane.ticks++;
      setMoveXZ(move, -nx, -nz);
      it.fire = false;
      it.squid = true;
      it.jump = false;
      return null;
    }
  }

  // 0. Explosher emergency rear squid disengage latch under close low-HP threat
  let lateralFallback = false;
  if (arch.key === 'explosher') {
    const hp = finite(actor.hp, 100);
    const recentHit = finite(actor.lastDamage, 9) < 0.8;
    const dyVal = Number.isFinite(ctx.dy)
      ? ctx.dy
      : (enemyVisible && actor?.pos && Number.isFinite(typeof brain._trackedTarget === 'function' ? brain._trackedTarget()?.pos?.y : brain.target?.pos?.y) ? (typeof brain._trackedTarget === 'function' ? brain._trackedTarget()?.pos?.y : brain.target?.pos?.y) - actor.pos.y : 0);
    const canDisengage = dyVal > -0.9 && ctx?.preserveMove !== true;
    const nearWater = isNearWaterSafe(brain, actor, 1.8);
    const wallStuck = (brain.noProg || 0) >= 0.25;
    if (
      canDisengage &&
      !nearWater &&
      !wallStuck &&
      enemyVisible &&
      onOwnInk &&
      !postLocked &&
      safeDist < 12.0 &&
      hp < 55 &&
      recentHit
    ) {
      st.disengageT = Math.max(st.disengageT, 0.75);
    }
    if (st.disengageT > 0) {
      if (!canDisengage || !onOwnInk || postLocked || safeDist >= 15.0 || hp >= 75) {
        st.disengageT = 0;
      } else if (nearWater || wallStuck) {
        // Near water or wall-trapped: fall back to lateral evasion instead of backing off-stage/into wall
        const latSign = side >= 0 ? 1 : -1;
        setMoveXZ(move, -nz * latSign, nx * latSign);
        st.disengageT = 0;
        lateralFallback = true;
      } else {
        const mvx = -nx * 0.94 - nz * side * 0.34;
        const mvz = -nz * 0.94 + nx * side * 0.34;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
        it.fire = false;
        it.squid = true;
        it.jump = false;
        return null;
      }
    }
  }

  // 1. Archetype-calibrated combat spacing & strafing
  if (lateralFallback) {
    // Preserve lateral wall/water evasion vector computed above
  } else if (safeDist < sweetMin) {
    // Too close: backpedal + lateral strafe (Tri-Slosher keeps high lateral weave; Explosher/Blob kite strongly)
    const mvx = -nx * arch.kiteBackWeight - nz * side * arch.kiteStrafeWeight;
    const mvz = -nz * arch.kiteBackWeight + nx * side * arch.kiteStrafeWeight;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
  } else if (safeDist > sweetMax) {
    // Outside optimal zone: close in (Tri-Slosher pushes aggressively with slight weave; others advance along path/vector)
    if (arch.key === 'tri') {
      const mvx = nx * 0.92 - nz * side * 0.38;
      const mvz = nz * 0.92 + nx * side * 0.38;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
    }
    if (onOwnInk && !postLocked && !secondWavePending && (!it.fire || cooldown > arch.combatSwimCdMin)) {
      it.squid = true;
    }
  } else {
    // Inside sweet spot: lateral strafe weave + gentle radial breathing
    const distErr = (safeDist - sweetPref) / Math.max(safeRange * 0.25, 1.0);
    const radial = clampVal(distErr * 0.42 + arch.pushBias, -0.38, 0.42);
    const sw = arch.sweetStrafeWeight;
    const mvx = nx * radial - nz * side * sw;
    const mvz = nz * radial + nx * side * sw;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
  }

  // 2. Combat ink micro-recovery latch (prevents dry-fire stalling on high-cost Sloshers)
  if (st.combatRefillLatch) {
    const resumeInk = Math.min(0.45, minShotInk * 2.5);
    if (safeInk >= resumeInk || !onOwnInk || safeDist < safeRange * 0.42) {
      st.combatRefillLatch = false;
    } else {
      it.fire = false;
      if (!postLocked && !secondWavePending) it.squid = true;
      return null;
    }
  } else if (
    safeInk < minShotInk &&
    onOwnInk &&
    !postLocked &&
    !secondWavePending &&
    safeDist > safeRange * 0.48
  ) {
    st.combatRefillLatch = true;
    it.fire = false;
    it.squid = true;
    return null;
  }

  let outPitch = safeWantPitch;
  let pitchAdjusted = false;

  // 3. Firing, between-shot squid-step, and ballistic arc pitch
  if (enemyVisible) {
    const canEngage =
      (brain.react || 0) <= 0 &&
      safeInk >= minShotInk - EPS &&
      safeInk > 0.03 &&
      safeDist < reach;

    const explosherPitch = arch.key === 'explosher'
      ? computeSlosherCombatPitch(safeDist, safeRange, safeIdealPitch, safeWantPitch, arch, false)
      : NaN;
    let sloshAimed;
    if (arch.key === 'explosher' && Number.isFinite(brain.aimYaw) && Number.isFinite(brain.aimPitch)) {
      const yawErr = Math.abs(angleDiff(brain.aimYaw, safeWantYaw));
      const pitchErrAim = Math.abs(brain.aimPitch - explosherPitch);
      sloshAimed = aimed || (safeDist < reach && Math.hypot(yawErr, pitchErrAim) < arch.sloshAimOffTol);
    } else {
      sloshAimed = aimed || (safeDist < reach && safeOff < arch.sloshAimOffTol);
    }

    if (postLocked || secondWavePending) {
      // Mid-windup or Dread Wringer 2nd wave: keep stance stable and track pitch
      it.fire = false;
      it.squid = false;
      outPitch = arch.key === 'explosher'
        ? explosherPitch
        : computeSlosherCombatPitch(safeDist, safeRange, safeIdealPitch, safeWantPitch, arch, false);
      pitchAdjusted = true;
    } else if (
      cooldown > arch.combatSwimCdMin &&
      arch.swimBetweenShots &&
      onOwnInk &&
      (safeDist < sweetMin || safeDist > sweetMax || safeInk < arch.combatLowInk || arch.key === 'bucket' || arch.key === 'dread')
    ) {
      // Between-shot squid-step: overcomes slow firing walk speed (Slosher/Dread/Explosher) and tops up ink
      it.fire = false;
      it.squid = true;
    } else if (canEngage && sloshAimed && cooldown <= EPS) {
      it.fire = true;
      it.squid = false;
      outPitch = arch.key === 'explosher'
        ? explosherPitch
        : computeSlosherCombatPitch(safeDist, safeRange, safeIdealPitch, safeWantPitch, arch, false);
      pitchAdjusted = true;
    } else if (canEngage && sloshAimed && cooldown > EPS) {
      // Waiting on short cooldown: keep aiming on ballistic arc without holding dry fire
      it.fire = false;
      outPitch = arch.key === 'explosher'
        ? explosherPitch
        : computeSlosherCombatPitch(safeDist, safeRange, safeIdealPitch, safeWantPitch, arch, false);
      pitchAdjusted = true;
    } else {
      it.fire = false;
      if (arch.key === 'explosher' && canEngage) {
        // Hold ballistic pitch while turning onto target so bots.js does not snap back to idealPitch
        outPitch = explosherPitch;
        pitchAdjusted = true;
      }
    }

    // 4. Evasive strafe-hop when under immediate fire at close-mid range
    if (
      arch.evadeJumpCd > 0 &&
      it.fire &&
      actor.grounded &&
      finite(actor.lastDamage, 9) < 0.25 &&
      st.combatJumpCd <= 0 &&
      safeDist < safeRange * 0.85 &&
      !isNearWaterSafe(brain, actor, 1.6)
    ) {
      it.jump = true;
      st.combatJumpCd = arch.evadeJumpCd * (0.9 + 0.2 * (0.5 + 0.5 * breathWave));
    }
  } else if (
    brain.target &&
    (brain.lostTimer || 0) > 0 &&
    (brain.lostTimer || 0) < arch.coverLostMax &&
    safeDist < reach &&
    safeInk >= Math.max(arch.coverMinInk, minShotInk) &&
    safeOff < 0.24
  ) {
    // 5. Over-cover lobbing ("壁裏・障害物越えの曲射"): lob elevated sloshes onto lastSeenPos
    // Strictly uses lastSeenPos (no wall-hack / live-target peeking).
    if (postLocked || secondWavePending) {
      it.fire = false;
      it.squid = false;
    } else if (cooldown > arch.combatSwimCdMin && arch.swimBetweenShots && onOwnInk) {
      it.fire = false;
      it.squid = true;
    } else if (st.coverShots < arch.coverShotCap && cooldown <= EPS) {
      if (actor.form === 'squid') {
        // Emerge cleanly before committing cover-lob budget
        it.fire = false;
        it.squid = false;
      } else {
        it.fire = true;
        it.squid = false;
        st.coverShots += 1;
        outPitch = computeSlosherCombatPitch(safeDist, safeRange, safeIdealPitch, safeWantPitch, arch, true);
        pitchAdjusted = true;
      }
    } else {
      it.fire = false;
    }
  }

  if (pitchAdjusted) {
    st._aimOut.wantYaw = safeWantYaw;
    st._aimOut.wantPitch = outPitch;
    return st._aimOut;
  }
  return null;
}

/**
 * Dedicated O(1) zero-allocation Slosher Turf War paint handler (9-arg Track A contract).
 * - Rhythmic inter-swing sector stepping for non-sweeping Sloshers (Slosher, Machine, Explosher)
 * - Dread Wringer 8F delayed 2nd-wave V-split yaw kick (±0.21 rad)
 * - High-cost ink hysteresis + between-swing squid-glide on own ink during long cooldowns
 */
export function applySlosherTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, ctx) {
  // Route through getSlosherState so a life change that lands while only the
  // turf adapter runs still triggers the explosher life-change reset.
  const stPaint = getSlosherState(brain, actor);
  stPaint.disengageT = 0;
  const it = actor.intent;
  const wr = actor.weaponRunner;
  const profile = ctx?.profile;
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const forceLatch = ctx?.forcePaintLatch === true;
  const validated = forceLatch || brain._turfPaintValidated === true;
  const minInk = Number.isFinite(profile?.minPaintInk) ? profile.minPaintInk : 0.10;

  if (!profile?.isTrackBCatalog) {
    if (validated && ctx?.wantPaintNow && (wr?.cooldown || 0) <= EPS) {
      it.fire = true;
    }
    return null;
  }

  const arch = resolveSlosherArchetype(actor.weapon);
  const cd = wr?.cooldown || 0;
  let aimOut = null;

  // 1. Dread Wringer (WeaponSlosherDouble) 8F (0.133s) delayed 2nd-wave V-split yaw kick
  if (profile.isMoprin || arch.key === 'dread') {
    const prevCd = brain._moprinPrevCd || 0;
    if (cd > 0.10 && prevCd <= 0.05) {
      brain._moprinWaveT = 0.15;
      brain._moprinKickSign = -(brain._moprinKickSign || 1);
    }
    brain._moprinPrevCd = cd;
    if ((brain._moprinWaveT || 0) > 0) {
      brain._moprinWaveT = Math.max(0, brain._moprinWaveT - safeDt);
      if (ctx?.preserveAim !== true && Number.isFinite(ctx?.currentWantYaw)) {
        _slosherPaintAimOut.wantYaw = ctx.currentWantYaw + (brain._moprinKickSign || 1) * 0.21;
        _slosherPaintAimOut.wantPitch = Number.isFinite(ctx.currentWantPitch) ? ctx.currentWantPitch : profile.pitch;
        aimOut = _slosherPaintAimOut;
      }
    }
  }

  // 2. Rhythmic inter-swing 3-lane sector stepping for non-sweeping Sloshers
  // (Standard Slosher, Sloshing Machine, Explosher) so consecutive swings coat fresh lanes.
  if (arch.paintSectorStepRad > 0) {
    const isExplosher = arch.key === 'explosher';
    const cycleMod = isExplosher ? 3 : 4;
    const prevCd = brain._slosherPrevCd || 0;
    if (cd > 0.10 && prevCd <= 0.05) {
      brain._slosherSectorIdx = ((brain._slosherSectorIdx || 0) + 1) % cycleMod;
    }
    brain._slosherPrevCd = cd;
    if (ctx?.preserveAim !== true && Number.isFinite(baseYaw)) {
      const lanePattern = isExplosher
        ? (brain._slosherSectorIdx === 1 ? 1 : (brain._slosherSectorIdx === 2 ? -1 : 0))
        : (brain._slosherSectorIdx === 1 ? 1 : (brain._slosherSectorIdx === 3 ? -1 : 0));
      const flankBias = ctx?.cache?.flankBias || 0;
      let targetYaw = baseYaw + lanePattern * arch.paintSectorStepRad + flankBias;
      if (isExplosher && ctx?.shapeActive && (ctx.shapeActiveCount || 0) > 0 && Number.isFinite(ctx.shapeCenterYaw)) {
        if (ctx.shapeActiveCount === 1) {
          targetYaw = ctx.shapeCenterYaw;
        } else if (Number.isFinite(ctx.shapeLeftYaw) && Number.isFinite(ctx.shapeRightYaw)) {
          const spanDelta = Math.atan2(Math.sin(ctx.shapeRightYaw - ctx.shapeLeftYaw), Math.cos(ctx.shapeRightYaw - ctx.shapeLeftYaw));
          const frac = lanePattern < 0 ? 0.12 : (lanePattern > 0 ? 0.88 : 0.50);
          targetYaw = ctx.shapeLeftYaw + spanDelta * frac;
        }
      }
      _slosherPaintAimOut.wantYaw = targetYaw;
      const baseP = Number.isFinite(ctx.currentWantPitch) ? ctx.currentWantPitch : profile.pitch;
      // Preserve G-2 high-ground downward guard; on flat ground keep full reach on sides
      // and dip center lane when near-mid has a gap.
      let outPitch = (arch.key === 'bucket' && baseP > -0.03 && lanePattern === 0) ? -0.03 : baseP;
      if (isExplosher && lanePattern === 0 && baseP > -0.06 &&
          (ctx?.cache?.nearOwn ?? 1) < 0.45 && (ctx?.cache?.sampledMidOwn ?? 0) > 0.65) {
        outPitch = -0.08;
      }
      _slosherPaintAimOut.wantPitch = outPitch;
      aimOut = _slosherPaintAimOut;
    }
  }

  // 3. High-cost ink hysteresis & planned squid-refill cycle on own ink
  if (minInk >= 0.15) {
    // m6-r1 E1: #2092 raised the Explosher paint-refill resume threshold to 0.86.
    // Fixed-harness paired 90s trace (freshEngine, seed-base 6000000, pairs2,
    // A vs D, 16 actors/build): refill-mode samples rose 3873 -> 5074
    // (242 -> 317 samples/actor, episodes 4.31 -> 5.94/actor, ~12.1 -> 15.9
    // s/actor), idle fraction 0.190 -> 0.220, while paint-mode idle stayed flat
    // (0.042 -> 0.039). The waste sits in the refill latch, not paint movement.
    // Revert Explosher to the pre-#2092 formula (cap 0.56) so the paint latch
    // resumes earlier; non-Explosher sloshers unchanged.
    // Regression input: _slosherRefillLatch=true, inkFrac=0.60, cd=0 -> expect
    // latch clears and fire=true (on D: still latched, fire=false, squid=true).
    const resumeInk = forceLatch
      ? Math.min(0.45, minInk + 0.10)
      : clampVal(minInk * 2.4, 0.36, 0.56);
    if (brain._slosherRefillLatch) {
      if (inkFrac >= resumeInk || actor.groundTeam !== 1) {
        brain._slosherRefillLatch = false;
      } else {
        it.fire = false;
        if (!brain._coolerPickupPending) {
          it.squid = true;
        }
        return aimOut;
      }
    } else if (inkFrac < minInk) {
      if (actor.groundTeam === 1) {
        brain._slosherRefillLatch = true;
        it.fire = false;
        if (!brain._coolerPickupPending) {
          it.squid = true;
        }
        return aimOut;
      }
      if (inkFrac < minInk * 0.65) {
        it.fire = false;
        return aimOut;
      }
    }
  }

  // 4. Rhythmic between-swing squid-glide on own ink during long cooldowns
  // For Explosher: scope holdKid strictly to post-shot lock so between-swing squid-glide
  // moves 3-4x faster to fresh unpainted turf without overlapping 20m shells.
  const dreadWaveActive = (brain._moprinWaveT || 0) > 0;
  const isExplosherPaint = arch.key === 'explosher';
  if (isExplosherPaint && ctx && !Object.isFrozen(ctx) && !it.squid && isPostShotLocked(wr)) {
    ctx.holdKid = true;
  }
  if (
    wantMove &&
    actor.groundTeam === 1 &&
    !brain._coolerPickupPending &&
    !dreadWaveActive &&
    !isPostShotLocked(wr) &&
    cd > arch.paintSwimCdMin &&
    (isExplosherPaint || inkFrac < 0.85)
  ) {
    it.fire = false;
    it.squid = true;
    return aimOut;
  }

  if (validated && ctx?.wantPaintNow && cd <= EPS) {
    it.fire = true;
  }
  return aimOut;
}
