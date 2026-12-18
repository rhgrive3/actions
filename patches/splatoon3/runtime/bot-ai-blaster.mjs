// Dedicated Splatoon 3 Blaster-family Bot AI module (turf painting & combat).
// Pure AI input, movement, spacing, pitch, and rhythm control — zero weapon stat edits,
// zero aimError cheats, zero wall-hack/live-target peeking behind cover.
// Designed for O(1) per-tick execution with zero hot-path allocations and natural human-like motion.
//
// Grounded in Splatoon 3 Wiki, Inkipedia & strategy guides:
// - ブラスター属 (https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%96%E3%83%A9%E3%82%B9%E3%82%BF%E3%83%BC%E5%B1%9E):
//   Airburst paint is far larger than terrain-impact paint; aim near-horizontal so shells
//   detonate mid-air close to the floor without hitting terrain; space shots so tip-blast
//   circles do not overlap; fight around the airburst distance and blast behind cover.
// - ノヴァブラスター (https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%8E%E3%83%B4%E3%82%A1%E3%83%96%E3%83%A9%E3%82%B9%E3%82%BF%E3%83%BC):
//   Short range, wide airburst radius (3.9), 40F cadence, 7.5% ink, fast weight & low 5.5° jump swerve;
//   excels at close-range corner blasting and snappy lateral cutbacks.
// - ホットブラスター (https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%9B%E3%83%83%E3%83%88%E3%83%96%E3%83%A9%E3%82%B9%E3%82%BF%E3%83%BC):
//   50F cadence with short 22F post-shot lock (28F window) enabling between-shot squid movement;
//   0° ground spread vs 10° jump spread; reliable 2-hit airburst (50-70 dmg).
// - ロングブラスター (https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%AD%E3%83%B3%E3%82%B0%E3%83%96%E3%83%A9%E3%82%B9%E3%82%BF%E3%83%BC):
//   Heavy 11% ink consumption, 60F cadence, 30F post-shot lock, 70F ink lock; demands patient
//   long-range single-shot airburst placement, disciplined ink economy, and deliberate between-shot swim.
// - クラッシュブラスター (https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%82%AF%E3%83%A9%E3%83%83%E3%82%B7%E3%83%A5%E3%83%96%E3%83%A9%E3%82%B9%E3%82%BF%E3%83%BC):
//   Fast 20F cadence (= 20F post-shot lock), light 4% ink, widest 4.085 blast radius, fast 0.068 run speed;
//   sustains continuous strafe-chasing pressure without squid-startup overhead.
// - ラピッドブラスター (https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%A9%E3%83%94%E3%83%83%E3%83%89%E3%83%96%E3%83%A9%E3%82%B9%E3%82%BF%E3%83%BC):
//   35F cadence, 7% ink, 0.055 run speed, 85 direct + 35 blast (2-hit combo, no 1-shot direct);
//   kites at mid-long range with rhythmic 2-shot pressure and 3-4 shot paint recovery cycles.
// - Rブラスターエリート (https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/R%E3%83%96%E3%83%A9%E3%82%B9%E3%82%BF%E3%83%BC%E3%82%A8%E3%83%AA%E3%83%BC%E3%83%88):
//   Longest blaster range (19.2), 40F cadence, 9.12% ink, 60F ink lock, 85+35 2-hit combo;
//   enforces strict long-range kiting and grounded 0° precision without wasteful jump shots.
// - S-BLAST92 (https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/S-BLAST92):
//   55F cadence, 9.5% ink; dual-mode grounded long fast narrow blast (1.7 speed, 2.035 radius, 0° spread)
//   vs jump short wide blast (0.92 speed, 3.635 radius, 3.7 paint drop).
// - MatchGuyのスプラ塾「効率のいい塗り方」(https://spl3.ink/matchguy-vol03/):
//   Lateral strafe painting ("カニ歩き塗り") for blasters to paint wide lanes cleanly.
import { botRawWeaponFamily } from './bot-turf-paint.mjs';
import * as turfPaint from './bot-turf-paint.mjs';

import { specialAllowsMain } from './bot-special-movement.mjs';
import { getWeaponTurfOverride } from './bot-ai-weapon-turf-overrides.mjs';

const EPS = 1e-6;

export const BLASTER_ARCHETYPES = Object.freeze({
  clash: Object.freeze({
    key: 'clash',
    sweetMinFrac: 0.70,
    sweetPrefFrac: 0.85,
    sweetMaxFrac: 0.98,
    defaultSplashRadius: 2.9,
    paintBurstShots: 8,
    burstJitter: 1.5,
    inkRecoverTrigger: 0.28,
    inkRecoverTarget: 0.58,
    inkRecoverLockS: 0.67,
    sweepStepRad: 0.34,
    paintStrafe: 0.40,
    paintStrafeFreq: 2.55,
    swimBetweenShots: false,
    combatSwimCdMin: 0.16,
    jumpPaintChance: 0,
    combatJumpClose: false,
    oneShotDirect: false,
    minAirburstPitch: -0.09,
    minCombatAirburstPitch: -0.14,
    flatAirburstPitch: -0.020,
    burstDistM: 9.4,
    burstTargetScan: true,
    burstSampleM: 9.0,
    burstScanR: 2.07,
    tileStepRad: 0.34,
    tileHalfSpan: 0.54,
    kiteBackWeight: 0.82,
    kiteStrafeWeight: 0.64,
    sweetStrafeWeight: 0.94,
    combatStrafeFreq: 2.60,
    pushBias: 0.18,
    blastAimOffTol: 0.20,
    coverShotCap: 3,
    coverMinInk: 0.10,
    coverLostMax: 1.65,
    evadeJumpCd: 1.45,
  }),
  nova: Object.freeze({
    key: 'nova',
    sweetMinFrac: 0.58,
    sweetPrefFrac: 0.84,
    sweetMaxFrac: 1.00,
    defaultSplashRadius: 2.8,
    paintBurstShots: 5,
    burstJitter: 1.0,
    inkRecoverTrigger: 0.24,
    inkRecoverTarget: 0.58,
    inkRecoverLockS: 0.92,
    sweepStepRad: 0.54,
    paintStrafe: 0.38,
    paintStrafeFreq: 2.35,
    swimBetweenShots: true,
    combatSwimCdMin: 0.24,
    jumpPaintChance: 0,
    combatJumpClose: false,
    oneShotDirect: true,
    minAirburstPitch: -0.07,
    minCombatAirburstPitch: -0.12,
    flatAirburstPitch: -0.025,
    burstDistM: 8.2,
    burstTargetScan: true,
    burstSampleM: 7.5,
    burstScanR: 3.19,
    tileStepRad: 0.44,
    tileHalfSpan: 0.60,
    kiteBackWeight: 0.82,
    kiteStrafeWeight: 0.68,
    sweetStrafeWeight: 0.96,
    combatStrafeFreq: 2.35,
    pushBias: 0.14,
    blastAimOffTol: 0.22,
    coverShotCap: 3,
    coverMinInk: 0.12,
    coverLostMax: 1.55,
    evadeJumpCd: 0,
  }),
  hot: Object.freeze({
    key: 'hot',
    sweetMinFrac: 0.74,
    sweetPrefFrac: 0.90,
    sweetMaxFrac: 1.00,
    defaultSplashRadius: 2.6,
    paintBurstShots: 4,
    burstJitter: 0.85,
    inkRecoverTrigger: 0.34,
    inkRecoverTarget: 0.66,
    inkRecoverLockS: 0.95,
    sweepStepRad: 0.48,
    paintStrafe: 0.32,
    paintStrafeFreq: 1.95,
    swimBetweenShots: true,
    combatSwimCdMin: 0.16,
    jumpPaintChance: 0,
    combatJumpClose: false,
    oneShotDirect: true,
    minAirburstPitch: -0.06,
    minCombatAirburstPitch: -0.11,
    flatAirburstPitch: -0.020,
    burstDistM: 12.2,
    burstTargetScan: true,
    burstSampleM: 10.0,
    burstScanR: 2.66,
    tileStepRad: 0.36,
    tileHalfSpan: 0.48,
    kiteBackWeight: 0.85,
    kiteStrafeWeight: 0.62,
    sweetStrafeWeight: 0.88,
    combatStrafeFreq: 1.85,
    pushBias: 0,
    blastAimOffTol: 0.19,
    coverShotCap: 2,
    coverMinInk: 0.14,
    coverLostMax: 1.35,
    evadeJumpCd: 0,
  }),
  long: Object.freeze({
    key: 'long',
    sweetMinFrac: 0.78,
    sweetPrefFrac: 0.93,
    sweetMaxFrac: 1.03,
    defaultSplashRadius: 2.5,
    paintBurstShots: 3,
    burstJitter: 0.70,
    inkRecoverTrigger: 0.38,
    inkRecoverTarget: 0.70,
    inkRecoverLockS: 1.17,
    sweepStepRad: 0.42,
    paintStrafe: 0.28,
    paintStrafeFreq: 1.35,
    swimBetweenShots: true,
    combatSwimCdMin: 0.18,
    jumpPaintChance: 0,
    combatJumpClose: false,
    oneShotDirect: true,
    minAirburstPitch: -0.05,
    minCombatAirburstPitch: -0.10,
    flatAirburstPitch: 0.005,
    burstDistM: 16.0,
    // Turf paint: pick the yaw whose airburst footprint (measured flat burst
    // 13.5 m, drop paint radius 3.14) covers the most unpainted/enemy floor,
    // and hold fire when every candidate lands on own ink.
    burstTargetScan: true,
    burstSampleM: 13.5,
    burstScanR: 2.6,
    tileStepRad: 0.30,
    tileHalfSpan: 0.40,
    kiteBackWeight: 0.90,
    kiteStrafeWeight: 0.54,
    sweetStrafeWeight: 0.78,
    combatStrafeFreq: 1.15,
    pushBias: -0.05,
    blastAimOffTol: 0.13,
    coverShotCap: 2,
    coverMinInk: 0.22,
    coverLostMax: 1.20,
    evadeJumpCd: 0,
  }),
  rapid: Object.freeze({
    key: 'rapid',
    sweetMinFrac: 0.80,
    sweetPrefFrac: 0.95,
    sweetMaxFrac: 1.05,
    defaultSplashRadius: 2.5,
    paintBurstShots: 4,
    burstJitter: 0.90,
    inkRecoverTrigger: 0.32,
    inkRecoverTarget: 0.65,
    inkRecoverLockS: 0.78,
    sweepStepRad: 0.38,
    paintStrafe: 0.32,
    paintStrafeFreq: 1.85,
    swimBetweenShots: true,
    combatSwimCdMin: 0.16,
    jumpPaintChance: 0,
    combatJumpClose: false,
    oneShotDirect: false,
    minAirburstPitch: -0.05,
    minCombatAirburstPitch: -0.10,
    flatAirburstPitch: 0.005,
    burstDistM: 17.8,
    burstTargetScan: true,
    burstSampleM: 15.0,
    burstScanR: 2.32,
    tileStepRad: 0.32,
    tileHalfSpan: 0.44,
    kiteBackWeight: 0.96,
    kiteStrafeWeight: 0.48,
    sweetStrafeWeight: 0.84,
    combatStrafeFreq: 1.70,
    pushBias: -0.06,
    blastAimOffTol: 0.16,
    coverShotCap: 2,
    coverMinInk: 0.14,
    coverLostMax: 1.35,
    evadeJumpCd: 0,
  }),
  rapid_pro: Object.freeze({
    key: 'rapid_pro',
    sweetMinFrac: 0.82,
    sweetPrefFrac: 0.96,
    sweetMaxFrac: 1.06,
    defaultSplashRadius: 2.4,
    paintBurstShots: 3,
    burstJitter: 0.75,
    inkRecoverTrigger: 0.36,
    inkRecoverTarget: 0.68,
    inkRecoverLockS: 1.00,
    sweepStepRad: 0.34,
    paintStrafe: 0.28,
    paintStrafeFreq: 1.30,
    swimBetweenShots: true,
    combatSwimCdMin: 0.16,
    jumpPaintChance: 0,
    combatJumpClose: false,
    oneShotDirect: false,
    minAirburstPitch: -0.04,
    minCombatAirburstPitch: -0.09,
    flatAirburstPitch: 0.010,
    burstDistM: 20.8,
    burstTargetScan: true,
    burstSampleM: 17.5,
    burstScanR: 2.32,
    tileStepRad: 0.26,
    tileHalfSpan: 0.36,
    kiteBackWeight: 1.00,
    kiteStrafeWeight: 0.36,
    sweetStrafeWeight: 0.76,
    combatStrafeFreq: 1.25,
    pushBias: -0.10,
    blastAimOffTol: 0.14,
    coverShotCap: 2,
    coverMinInk: 0.18,
    coverLostMax: 1.25,
    evadeJumpCd: 0,
  }),
  sblast: Object.freeze({
    key: 'sblast',
    sweetMinFrac: 0.74,
    sweetPrefFrac: 0.92,
    sweetMaxFrac: 1.02,
    defaultSplashRadius: 2.4,
    paintBurstShots: 3,
    burstJitter: 0.80,
    inkRecoverTrigger: 0.36,
    inkRecoverTarget: 0.68,
    inkRecoverLockS: 1.00,
    sweepStepRad: 0.46,
    paintStrafe: 0.30,
    paintStrafeFreq: 1.75,
    swimBetweenShots: true,
    combatSwimCdMin: 0.16,
    jumpPaintChance: 0.65,
    combatJumpClose: true,
    oneShotDirect: true,
    minAirburstPitch: -0.06,
    minCombatAirburstPitch: -0.10,
    flatAirburstPitch: 0.005,
    jumpAirburstPitch: -0.015,
    burstDistM: 14.3,
    burstTargetScan: true,
    burstSampleM: 14.4,
    burstScanR: 1.66,
    jumpBurstDistM: 7.5,
    tileStepRad: 0.28,
    jumpTileStepRad: 0.40,
    tileHalfSpan: 0.40,
    kiteBackWeight: 0.84,
    kiteStrafeWeight: 0.60,
    sweetStrafeWeight: 0.84,
    combatStrafeFreq: 1.65,
    pushBias: 0,
    blastAimOffTol: 0.11,
    closeBlastAimOffTol: 0.18,
    coverShotCap: 2,
    coverMinInk: 0.16,
    coverLostMax: 1.35,
    evadeJumpCd: 0,
  }),
});

/**
 * Classifies a blaster weapon into its Splatoon 3 sub-archetype without mutating weapon stats.
 */
const _blasterArchetypeCache = new WeakMap();

export function getBlasterArchetype(weapon) {
  if (!weapon || typeof weapon !== 'object') return BLASTER_ARCHETYPES.hot;
  const cached = _blasterArchetypeCache.get(weapon);
  if (cached) return cached;
  const id = String(weapon.id || weapon.catalogRecord?.id || '').toLowerCase();
  const actorName = String(weapon.sourceMainActor || weapon.catalogRecord?.sourceMainActor || '');
  const row = String(weapon.catalogRecord?.sourceRow || '');

  let arch;
  if (row.includes('LightShort') || actorName.includes('LightShort') || id.includes('lightshort') || id.includes('clash')) {
    arch = BLASTER_ARCHETYPES.clash;
  } else if (row.includes('LightLong') || actorName.includes('LightLong') || id.includes('lightlong') || id.includes('rapid_pro') || id.includes('elite')) {
    arch = BLASTER_ARCHETYPES.rapid_pro;
  } else if (row.includes('Light') || actorName.includes('Light') || id.includes('blaster-light') || id.includes('rapid')) {
    arch = BLASTER_ARCHETYPES.rapid;
  } else if (row.includes('Precision') || actorName.includes('Precision') || id.includes('precision') || id.includes('sblast') || id.includes('s-blast')) {
    arch = BLASTER_ARCHETYPES.sblast;
  } else if (row.includes('Long') || actorName.includes('Long') || id.includes('blaster-long') || id.includes('range_blaster') || id.includes('long_blaster')) {
    arch = BLASTER_ARCHETYPES.long;
  } else if (row.includes('Short') || actorName.includes('Short') || id.includes('blaster-short') || id.includes('luna') || id.includes('nova')) {
    arch = BLASTER_ARCHETYPES.nova;
  } else if (row.includes('Middle') || actorName.includes('Middle') || id === 'blaster') {
    arch = BLASTER_ARCHETYPES.hot;
  } else {
    // Fallback heuristic based on read-only weapon specs
    const fireInterval = weapon.fireInterval || 0.78;
    const range = weapon.range || 10.5;
    if (fireInterval <= 0.42) arch = BLASTER_ARCHETYPES.clash;
    else if (range >= 15.5) arch = (weapon.directDamage || 125) < 100 ? BLASTER_ARCHETYPES.rapid_pro : BLASTER_ARCHETYPES.long;
    else if (range <= 8.8) arch = BLASTER_ARCHETYPES.nova;
    else arch = BLASTER_ARCHETYPES.hot;
  }
  _blasterArchetypeCache.set(weapon, arch);
  return arch;
}

/**
 * Lightweight O(1) non-repeating human-like oscillation in [-1, 1] seeded by bot phase & clock.
 */
function humanWave(t, ph, freq) {
  const x = t * freq + ph;
  return Math.sin(x) * 0.62 + Math.sin(x * 1.73 + 0.9) * 0.38;
}

function finite(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function resolvePhase(brain, actor) {
  if (Number.isFinite(brain.ph1)) return brain.ph1;
  return ((finite(actor?.id, 0)) * 1.73) % 20;
}

function resetBlasterState(st, life) {
  st.life = life;
  st.prevCooldown = 0;
  st.burstShots = 0;
  st.microRecover = false;
  st.microRecoverT = 0;
  st.coverShots = 0;
  st.lastCoverTarget = null;
  st.sweepDir = 1;
  st.combatJumpCd = 0;
  st.paintJumpCd = 0;
  st.tileYawOff = 0;
  st.lastShotYaw = NaN;
  st.scanT = -9;
  st.scanYaw = NaN;
  st.scanNeed = -1;
  st.sblastCloseMode = null;
}

function getBlasterState(brain, actor) {
  let st = brain._blasterAiState;
  if (!st) {
    st = brain._blasterAiState = {
      life: actor?.netLife,
      prevCooldown: 0,
      burstShots: 0,
      microRecover: false,
      microRecoverT: 0,
      coverShots: 0,
      lastCoverTarget: null,
      sweepDir: 1,
      combatJumpCd: 0,
      paintJumpCd: 0,
      tileYawOff: 0,
      lastShotYaw: NaN,
      scanT: -9,
      scanYaw: NaN,
      scanNeed: -1,
      sblastCloseMode: null,
      _aimOut: { wantYaw: 0, wantPitch: 0 },
    };
  } else if (actor && actor.netLife !== undefined && st.life !== actor.netLife) {
    if (st.life !== undefined) {
      resetBlasterState(st, actor.netLife);
    } else {
      st.life = actor.netLife;
    }
  }
  return st;
}

const _blasterHorizPitchCache = new WeakMap();

/**
 * Physics-based flat airburst pitch check ([BLK-5]):
 * Computes whether a blaster's BurstFrame x Speed shell drops into the floor (<= 0.15m from 1.05m muzzle)
 * at the legacy -0.06 rad flat pitch. Short-range blasters (Nova/Hot/Clash) detonate cleanly at -0.06 rad
 * and stay untouched; long-range blasters (Long/Rapid/Rapid Pro/S-BLAST grounded) lift to 0.0 rad.
 */
function needsHorizontalAirburstPitch(weapon, arch) {
  if (weapon && typeof weapon === 'object') {
    const cached = _blasterHorizPitchCache.get(weapon);
    if (cached !== undefined) return cached;
    const params = weapon.catalogRecord?.parameters;
    const mp = params?.MoveParam || params?.WeaponParam?.MoveParam;
    const bp = params?.BlastParam || params?.WeaponParam;
    const burstFrame = finite(bp?.BurstFrame ?? mp?.BurstFrame ?? mp?.GoStraightToBrakeStateFrame, NaN);
    const speed = finite(mp?.InitVel ?? mp?.SpawnSpeed ?? mp?.GoStraightStateEndMaxSpeed, NaN);
    let result;
    if (Number.isFinite(burstFrame) && Number.isFinite(speed) && burstFrame > 0 && speed > 0) {
      // Flat travel distance = speed * burstFrame; downward drop at -0.06 rad from y0=1.05m
      const dist = speed * burstFrame;
      const yBurst = 1.05 - dist * Math.sin(0.06);
      result = yBurst <= 0.15;
    } else {
      result = arch.key === 'long' || arch.key === 'rapid' || arch.key === 'rapid_pro' || arch.key === 'sblast';
    }
    _blasterHorizPitchCache.set(weapon, result);
    return result;
  }
  return arch.key === 'long' || arch.key === 'rapid' || arch.key === 'rapid_pro' || arch.key === 'sblast';
}

function wrapBlasterAngle(a) {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function clampBlaster(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * O(1) distance from actor position along `yaw` to arena boundary wall.
 * Returns Infinity when bounds are unavailable.
 */
function blasterWallClearance(pos, yaw, bounds) {
  if (!pos || !bounds || !Number.isFinite(yaw)) return Infinity;
  const sx = Math.sin(yaw);
  const cz = Math.cos(yaw);
  let best = Infinity;
  if (sx > 1e-4 && Number.isFinite(bounds.maxX)) {
    const t = (bounds.maxX - pos.x) / sx;
    if (t >= 0 && t < best) best = t;
  } else if (sx < -1e-4 && Number.isFinite(bounds.minX)) {
    const t = (bounds.minX - pos.x) / sx;
    if (t >= 0 && t < best) best = t;
  }
  if (cz > 1e-4 && Number.isFinite(bounds.maxZ)) {
    const t = (bounds.maxZ - pos.z) / cz;
    if (t >= 0 && t < best) best = t;
  } else if (cz < -1e-4 && Number.isFinite(bounds.minZ)) {
    const t = (bounds.minZ - pos.z) / cz;
    if (t >= 0 && t < best) best = t;
  }
  return best;
}

function getBlasterPathStrafeScale(brain, G, actor, weapon, ctx) {
  if (typeof ctx?.resolvePathStrafeScale === 'function') {
    return ctx.resolvePathStrafeScale(brain, G, actor, weapon, 'blaster', ctx);
  }
  if (typeof turfPaint.resolvePathStrafeScale === 'function') {
    return turfPaint.resolvePathStrafeScale(brain, G, actor, weapon, 'blaster', ctx);
  }
  if (ctx?.suppressStrafe || (brain?.noProg || 0) > 0.35) return 0;
  const pathRem = typeof brain?._pathRemaining === 'function' ? finite(brain._pathRemaining(), 99) : 99;
  if (pathRem < 2.2) return 0;
  if (typeof G?.level?.groundHeight === 'function' && isNearWaterSafe(brain, actor, 2.0)) return 0;
  if (Math.abs(finite(actor?.vel?.y, 0)) > 0.35) return 0;
  return 0.35;
}

function isPostShotLocked(wr) {
  if (!wr) return false;
  return finite(wr.s3PostShotRemaining, 0) > EPS ||
    finite(wr.s3BlasterInterruptSquid, 0) > EPS ||
    finite(wr.s3BlasterWindup, 0) > EPS ||
    !!wr.s3BlasterCancelLatch ||
    !!wr.catalogState?.pending;
}

function getBlasterShotInkFrac(weapon) {
  const catConsume = weapon?.catalogRecord?.parameters?.WeaponParam?.InkConsume;
  if (Number.isFinite(catConsume) && catConsume > 0 && catConsume < 1) {
    return catConsume;
  }
  const perShot = weapon?.inkPerShot;
  if (Number.isFinite(perShot) && perShot > 0) {
    const frac = perShot > 1 ? perShot / 100 : perShot;
    if (frac > 0 && frac < 1) return frac;
  }
  return 0.04;
}

function setMoveXZ(move, x, z) {
  if (!move || !Number.isFinite(x) || !Number.isFinite(z)) return;
  if (typeof move.set === 'function') move.set(x, 0, z);
  else {
    move.x = x;
    move.z = z;
  }
}

function resolveMatchTimeLeft(G) {
  if (Number.isFinite(G?.match?.time)) return G.match.time;
  if (Number.isFinite(G?.timeLeft)) return G.timeLeft;
  return 120;
}

function isNearWaterSafe(brain, actor, radius) {
  if (typeof brain?._nearWater === 'function') {
    return !!brain._nearWater(actor, radius);
  }
  return false;
}

/**
 * Applies Splatoon 3 authentic Blaster Turf War painting behavior:
 * 1. Airburst pitch discipline: avoids wasting shots into the floor (terrain-impact paint is <40% area).
 * 2. Organic shot-spacing sweep stepping: advances horizontal sweep after each shell with subtle human
 *    variation so tip-blast circles tile cleanly without robotic fixed increments.
 * 3. Between-shot squid swim ("1発ごとのイカ移動"): releases fire after each shot and swims on own ink once
 *    post-shot lock expires, turning slow 40F-60F cooldowns into fast repositioning & forward advance.
 * 4. Organic burst micro-recovery: dips briefly in own ink before hitting the 12% refill cliff with
 *    natural per-bot burst rhythm variation instead of a rigid shot counter.
 * 5. S-BLAST '92/'91 short-range wide-blast jump painting with organic cadence on safe flat ground.
 * 6. Archetype-tuned lateral strafe painting ("カニ歩き塗り") with smooth sinusoidal flow.
 */
const BURST_SCAN_OFFSETS = Object.freeze([0, -0.25, 0.25, -0.5, 0.5, -0.8, 0.8, -1.15, 1.15]);
const _scanOrigin = { x: 0, y: 0, z: 0 };
const _scanDir = { x: 0, y: 0, z: 0 };
const _scanVec = () => ({ x: 0, y: 0, z: 0, copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }, addScaledVector(v, k) { this.x += v.x * k; this.y += v.y * k; this.z += v.z * k; return this; }, multiplyScalar(k) { this.x *= k; this.y *= k; this.z *= k; return this; } });
const _scanHit = { hit: false, dist: 0, block: -1, face: -1, point: _scanVec(), normal: _scanVec() };
const _scanStats = { own: 0, enemy: 0, empty: 0, n: 0 };

// Airburst paint target (turf mode, Range Blaster): sample the floor under the
// burst point of each candidate yaw. A wall closer than the burst point turns
// the shot into a collision burst (smaller paint), so that yaw samples the
// floor in front of the wall and scores lower. Returns the best need in
// [0, ~1.35] and writes st.scanYaw; -1 when the paint grid is unavailable.
function scanBlasterBurstTarget(G, actor, st, arch, baseYaw) {
  const paint = G?.paint;
  if (!paint || typeof paint.regionStats !== 'function' || !actor?.pos || !Number.isFinite(baseYaw)) return -1;
  const px = actor.pos.x, py = actor.pos.y || 0, pz = actor.pos.z;
  const reach = arch.burstSampleM || arch.burstDistM || 12;
  const rayOwner = typeof G?.physics?.raycast === 'function' ? G.physics : null;
  const bounds = G?.level?.bounds;
  const aimYaw = Number.isFinite(actor.aimYaw) ? actor.aimYaw : baseYaw;
  let best = -1, bestYaw = NaN;
  // Candidate -1 is the current aim: firing there costs no turn, so it wins near-ties.
  for (let k = -1; k < BURST_SCAN_OFFSETS.length; k++) {
    const off = k < 0 ? wrapBlasterAngle(aimYaw - baseYaw) : BURST_SCAN_OFFSETS[k];
    if (k < 0 && Math.abs(off) > 1.3) continue;
    const yaw = wrapBlasterAngle(baseYaw + off);
    const sx = Math.sin(yaw), cz = Math.cos(yaw);
    let wall = blasterWallClearance(actor.pos, yaw, bounds);
    if (rayOwner) {
      _scanOrigin.x = px; _scanOrigin.y = py + 1.05; _scanOrigin.z = pz;
      _scanDir.x = sx; _scanDir.y = 0; _scanDir.z = cz;
      _scanHit.hit = false;
      const rc = rayOwner.raycast(_scanOrigin, _scanDir, reach + 1, _scanHit, true);
      if (rc?.hit && Number.isFinite(rc.dist) && rc.dist < wall) wall = rc.dist;
    }
    const d = Math.max(2, Math.min(reach, wall - 1.2));
    const tx = px + sx * d, tz = pz + cz * d;
    let ty = py;
    if (typeof G?.level?.groundHeight === 'function') {
      const gy = G.level.groundHeight(tx, tz, py + 1.5);
      if (Number.isFinite(gy) && gy > -1.45 && py - gy < 8) ty = gy;
    }
    const s = paint.regionStats(tx, ty, tz, arch.burstScanR || 2.6, actor.team ?? 0, _scanStats);
    if (!s || !(s.n > 0)) continue;
    const empty = Number.isFinite(s.empty) ? s.empty : Math.max(0, 1 - s.own - s.enemy);
    let need = empty + 1.35 * (s.enemy || 0);
    if (wall < reach - 0.5) need *= 0.55;
    need -= Math.abs(off) * 0.06 + Math.abs(wrapBlasterAngle(yaw - aimYaw)) * 0.10;
    if (need > best) { best = need; bestYaw = yaw; }
  }
  st.scanYaw = bestYaw;
  return best;
}

export function applyBlasterTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, ctx = {}) {
  if (!brain || !actor || !actor.intent) return;
  if (brain._disableTurfPaintPatch || actor._disableTurfPaintPatch) return;

  const rawFamily = botRawWeaponFamily(actor.weapon, null);
  if (rawFamily !== 'blaster') return;

  const it = actor.intent;
  const wr = actor.weaponRunner;
  const arch = getBlasterArchetype(actor.weapon);
  const st = getBlasterState(brain, actor);

  if (actor.alive === false) {
    resetBlasterState(st, actor.netLife);
    return;
  }
  if (actor.superJumpState || actor.climbing) {
    st.microRecover = false;
    st.microRecoverT = 0;
    return;
  }
  if (!specialAllowsMain(actor) || it.special) {
    st.microRecover = false;
    st.microRecoverT = 0;
    return;
  }
  if (it.sub || brain._bombAim || brain._releaseBomb) {
    st.microRecover = false;
    st.microRecoverT = 0;
    it.fire = false;
    it.squid = false;
    return;
  }

  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
  const safeInk = finite(inkFrac, 0);
  const minPaintInk = Math.max(0.10, getBlasterShotInkFrac(actor.weapon));
  st.paintJumpCd = Math.max(0, st.paintJumpCd - safeDt);

  const t = finite(brain.t, 0);
  const ph = resolvePhase(brain, actor);
  const rhythmWave = humanWave(t, ph, 0.58);

  const cache = ctx.cache ?? brain._turfMultiCache;
  const pitchReady = typeof ctx.pitchReady === 'boolean'
    ? ctx.pitchReady
    : (typeof brain._turfPaintValidated === 'boolean' ? brain._turfPaintValidated : true);
  const wantPaintNow = typeof ctx.wantPaintNow === 'boolean'
    ? ctx.wantPaintNow
    : Boolean(brain._turfPaintLatch && pitchReady && safeInk > minPaintInk && (brain.paintPause || 0) <= 0);

  const cooldown = Math.max(0, finite(wr?.cooldown, 0));
  const postLocked = isPostShotLocked(wr);
  const onOwnInk = actor.groundTeam === 1;
  const onEnemyInk = actor.groundTeam === 2;
  const coolerPending = !!brain._coolerPickupPending;
  const timeLeft = resolveMatchTimeLeft(G);
  const isEndgamePush = timeLeft > 0 && timeLeft <= 6.5;

  // Resolve unpainted 5-sector shape window relative to baseYaw (Layer 1 contract)
  const hasShape = Number.isFinite(ctx?.shapeSpan) && ctx.shapeSpan > 0
    && Number.isFinite(ctx?.shapeLeftYaw) && Number.isFinite(ctx?.shapeRightYaw)
    && Number.isFinite(baseYaw);
  const _blOv = getWeaponTurfOverride(actor.weapon);
  const maxHalfSpan = arch.key === 'nova'
    ? Math.max(arch.tileHalfSpan || 0.74, Number.isFinite(_blOv?.tileHalfSpan) ? _blOv.tileHalfSpan : 0)
    : (Number.isFinite(_blOv?.tileHalfSpan) ? _blOv.tileHalfSpan : (arch.tileHalfSpan || 0.44));
  let winLeft = -maxHalfSpan;
  let winRight = maxHalfSpan;
  if (hasShape) {
    const lOff = wrapBlasterAngle(ctx.shapeLeftYaw - baseYaw);
    const rOff = wrapBlasterAngle(ctx.shapeRightYaw - baseYaw);
    const lo = Math.min(lOff, rOff);
    const hi = Math.max(lOff, rOff);
    winLeft = clampBlaster(lo, -maxHalfSpan * 1.45, maxHalfSpan * 1.45);
    winRight = clampBlaster(hi, -maxHalfSpan * 1.45, maxHalfSpan * 1.45);
    if (winRight - winLeft < 0.14) {
      const mid = 0.5 * (winLeft + winRight);
      winLeft = clampBlaster(mid - 0.14, -maxHalfSpan * 1.45, maxHalfSpan * 1.45);
      winRight = clampBlaster(mid + 0.14, -maxHalfSpan * 1.45, maxHalfSpan * 1.45);
    }
  }

  // Detect fresh shot emission (cooldown jumped upward) to advance tile angle & count burst shots
  if (cooldown > st.prevCooldown + 0.08) {
    st.burstShots += 1;
    if (Number.isFinite(actor.aimYaw)) {
      st.lastShotYaw = actor.aimYaw;
    } else if (Number.isFinite(baseYaw)) {
      st.lastShotYaw = baseYaw + st.tileYawOff;
    }
    const flankBias = cache?.flankBias || 0;
    const atRightWall = st.tileYawOff >= winRight - 0.02;
    const atLeftWall = st.tileYawOff <= winLeft + 0.02;
    if (Math.abs(flankBias) > 0.10 && !(flankBias > 0 && atRightWall) && !(flankBias < 0 && atLeftWall)) {
      st.sweepDir = flankBias > 0 ? 1 : -1;
    } else if (Math.abs(humanWave(t, ph + 4.1, 0.37)) > 0.78) {
      st.sweepDir = humanWave(t, ph + 1.3, 0.29) >= 0 ? 1 : -1;
    }
    const stepScale = 1 + 0.18 * humanWave(t, ph, 1.35);
    if (Number.isFinite(brain.sweep)) {
      brain.sweep += arch.sweepStepRad * stepScale * st.sweepDir;
    }
    // Edge-to-edge blast circle tiling step (natural 15-26 deg step instead of 62-77 deg whiplash)
    const isJumpShort = arch.key === 'sblast' && (actor.grounded === false || it.jump);
    const tileStep = (isJumpShort && arch.jumpTileStepRad ? arch.jumpTileStepRad : (arch.tileStepRad || 0.32)) * stepScale;
    let nextOff = st.tileYawOff + tileStep * st.sweepDir;
    if (nextOff > winRight) {
      nextOff = winRight;
      st.sweepDir = -1;
    } else if (nextOff < winLeft) {
      nextOff = winLeft;
      st.sweepDir = 1;
    }
    st.tileYawOff = nextOff;
  }
  st.prevCooldown = cooldown;

  // Suppress legacy arbitrary paintPause stalls when actively painting
  if ((brain.paintPause || 0) > 0.02 && wantPaintNow) {
    brain.paintPause = 0.02;
  }

  // 1. Organic burst micro-recovery on own ink (coordinated with Layer 2 botRefillThresholds)
  const refillTh = typeof turfPaint.botRefillThresholds === 'function'
    ? turfPaint.botRefillThresholds(actor.weapon, 'blaster')
    : null;
  const refillEnterFloor = refillTh ? Math.min(0.32, refillTh.enterFrac + 0.03) : 0.22;
  const dynRecoverTrigger = Math.max(arch.inkRecoverTrigger, refillEnterFloor) + rhythmWave * 0.015;
  const dynRecoverTarget = arch.inkRecoverTarget + rhythmWave * 0.015;
  const dynBurstLimit = Math.max(2, arch.paintBurstShots + rhythmWave * arch.burstJitter);

  if (st.microRecover) {
    st.microRecoverT += safeDt;
    const maxRecoverTime = arch.inkRecoverLockS + 0.65;
    if (
      isEndgamePush ||
      !onOwnInk ||
      coolerPending ||
      safeInk >= dynRecoverTarget ||
      st.microRecoverT >= maxRecoverTime
    ) {
      st.microRecover = false;
      st.microRecoverT = 0;
      st.burstShots = 0;
    } else {
      it.fire = false;
      it.squid = true;
      if (move && typeof brain._pathRemaining === 'function' && brain._pathRemaining() < 2.0) {
        setMoveXZ(move, 0, 0);
      }
      if (ctx) ctx.strafeHandled = true;
      return null;
    }
  } else if (
    !isEndgamePush &&
    !coolerPending &&
    onOwnInk &&
    !postLocked &&
    (safeInk < dynRecoverTrigger || (st.burstShots >= dynBurstLimit && safeInk < 0.56))
  ) {
    st.microRecover = true;
    st.microRecoverT = 0;
    it.fire = false;
    it.squid = true;
    if (ctx) ctx.strafeHandled = true;
    return null;
  }

  // 2. Guard against firing into the floor (terrain-impact blast shrinks paint radius from ~0.5-0.6 to 0.3)
  const aimPitch = finite(brain.aimPitch, arch.minAirburstPitch);
  const floorRisk = !brain._footPaint && !onEnemyInk && aimPitch < -0.22;

  // 2b. Airburst paint target (Range Blaster): choose the burst yaw over unpainted floor and
  //     hold fire when the whole fan would land on own ink (the bot moves on instead of spending 11% ink).
  const scanning = Boolean(arch.burstTargetScan) && !ctx?.preserveAim && !brain._footPaint && !onEnemyInk &&
    !(arch.key === 'sblast' && (it.jump || actor.grounded === false)) &&
    ctx?.highGroundDrop !== true && Number.isFinite(baseYaw);
  if (!scanning) {
    st.scanNeed = -1;
    st.scanYaw = NaN;
  } else if (cooldown < 0.35 && t - st.scanT >= 0.15) {
    st.scanT = t;
    st.scanNeed = scanBlasterBurstTarget(G, actor, st, arch, baseYaw);
  }
  // S-BLAST '92/'91: jump short-range wide-blast (3.7u paint radius, 3.42x area vs 2.0u grounded)
  // is preferred across open unpainted areas & close enemy ink; grounded long-range mode (14.4u)
  // remains primary when pushing a far unpainted lane over already-inked turf.
  let wantSblastJumpPaint = false;
  if (arch.jumpPaintChance > 0) {
    const nearUnpainted = Boolean(cache?.nearUnpainted);
    const effOwn = finite(cache?.effOwn, 1);
    const farNeed = finite(cache?.farNeed, 0);
    const closeEnemyInk = finite(cache?.effEnemy, 0) > 0.12;
    const openUnpainted = !cache
      || (nearUnpainted && effOwn < 0.58)
      || (effOwn < 0.45 && farNeed < 0.60)
      || closeEnemyInk;
    wantSblastJumpPaint = openUnpainted &&
      !(ctx?.rankedMode && ctx?.preserveAim) &&
      actor.grounded &&
      actor.form !== 'squid' &&
      st.paintJumpCd <= 0 &&
      !onEnemyInk &&
      !isNearWaterSafe(brain, actor, 1.8);
  }
  const scanBlocks = scanning && st.scanNeed >= 0 && st.scanNeed < 0.18 && !isEndgamePush && !wantSblastJumpPaint;
  const yawReady = !scanning || wantSblastJumpPaint || !Number.isFinite(st.scanYaw) || !Number.isFinite(actor.aimYaw) ||
    Math.abs(wrapBlasterAngle(actor.aimYaw - st.scanYaw)) < 0.22;

  // 3. Shot cadence & between-shot squid swim (1発ごとのイカ移動キャンセル/飛沫ライン追従)
  if (postLocked) {
    // Release fire during post-shot lock so weapon-gates does not latch held-repeat cancel penalty
    it.fire = false;
    it.squid = false;
  } else if (cooldown > (arch.key === 'nova' ? 0.26 : 0.14)) {
    if (arch.swimBetweenShots) {
      // Between-shot window: release trigger and swim through own ink to cover distance at ~4x run speed
      it.fire = false;
      if (!coolerPending && onOwnInk && wantMove) {
        it.squid = true;
      } else if (!onOwnInk && wantMove && move && Number.isFinite(st.lastShotYaw) && !ctx?.suppressStrafe) {
        // Gently pull onto the fresh paint trail only when forward-aligned with nav move (prevents 0.5s reversals)
        const tx = Math.sin(st.lastShotYaw);
        const tz = Math.cos(st.lastShotYaw);
        const fwdDot = tx * move.x + tz * move.z;
        if (fwdDot > 0.45) {
          const mx = move.x + tx * 0.18;
          const mz = move.z + tz * 0.18;
          const len = Math.hypot(mx, mz);
          if (len > 1e-4) {
            setMoveXZ(move, mx / len, mz / len);
          }
        }
      }
    } else {
      // Clash Blaster (20F cadence): keep continuous firing cadence without squid-form startup overhead
      it.fire = wantPaintNow && !floorRisk && !scanBlocks && yawReady && safeInk > Math.max(0.12, minPaintInk);
      if (it.fire) it.squid = false;
    }
  } else if (wantPaintNow && pitchReady && !floorRisk && !scanBlocks && yawReady && safeInk >= minPaintInk - EPS && safeInk > 0.10) {
    // Ready to fire next airburst paint shell
    it.fire = true;
    it.squid = false;

    if (wantSblastJumpPaint) {
      it.jump = true;
      st.paintJumpCd = 0.55 + 0.18 * (0.5 + 0.5 * humanWave(t, ph, 0.92));
    }
  } else {
    it.fire = false;
    if (!coolerPending && onOwnInk && wantMove && (!wantPaintNow || floorRisk || scanBlocks)) {
      it.squid = true;
    }
  }

  // 4. Lateral strafe painting ("カニ歩き塗り") with arch.paintStrafe priority & Track A resolvePathStrafeScale
  if ((it.fire || postLocked) && wantMove && move && Number.isFinite(move.x) && Number.isFinite(move.z) && Number.isFinite(baseYaw)) {
    const hasActiveNavPath = Array.isArray(brain.path) && brain.path.length > 1 && (G?.nav?.nodes?.length || 0) > 4;
    const baseStrafe = arch.key === 'nova'
      ? Math.max(arch.paintStrafe || 0.42, finite(_blOv?.paintStrafe, 0))
      : finite(arch.paintStrafe, finite(ctx?.profile?.strafe, 0.28));
    const strafeMod = 1 + 0.18 * humanWave(t, ph + 2.4, 0.85);
    const pathScale = ctx?.suppressStrafe
      ? 0
      : (hasActiveNavPath ? getBlasterPathStrafeScale(brain, G, actor, actor.weapon, ctx) : 1.0);
    // Keep short-range blasters from drifting too far off their own trail on neutral ground
    const neutralDamp = (!onOwnInk && arch.swimBetweenShots) ? 0.65 : 1.0;
    const strafeRatio = baseStrafe * pathScale * strafeMod * neutralDamp;
    if (strafeRatio > 0) {
      const flankBias = finite(cache?.flankBias, 0);
      const navFreq = hasActiveNavPath ? Math.min(arch.paintStrafeFreq, 1.15) : arch.paintStrafeFreq;
      const targetSign = Math.abs(flankBias) > 0.14
        ? (flankBias > 0 ? 1 : -1)
        : humanWave(t, ph, navFreq);
      const prevStrafe = finite(brain._smoothStrafe, targetSign);
      const smoothSign = prevStrafe + (targetSign - prevStrafe) * Math.min(1, safeDt * 3.2);
      brain._smoothStrafe = smoothSign;
      const perpX = Math.cos(baseYaw) * smoothSign;
      const perpZ = -Math.sin(baseYaw) * smoothSign;
      const mx = move.x + perpX * strafeRatio;
      const mz = move.z + perpZ * strafeRatio;
      const len = Math.hypot(mx, mz);
      if (len > 1e-4) {
        setMoveXZ(move, mx / len, mz / len);
      }
    }
    if (ctx) ctx.strafeHandled = true;
  } else if (ctx?.suppressStrafe && ctx) {
    ctx.strafeHandled = true;
  }

  // 5. Optimal airburst pitch + shape-driven tile yaw + wall-impact avoidance:
  //    Strictly yield to Layer 1 high-ground downward fallback (ctx.highGroundDrop === true).
  if (ctx?.highGroundDrop === true) {
    return null;
  }
  if (!ctx?.preserveAim && !brain._footPaint && !onEnemyInk) {
    const isSblastJump = arch.key === 'sblast' && (it.jump || actor.grounded === false);
    const targetPitch = isSblastJump && Number.isFinite(arch.jumpAirburstPitch)
      ? arch.jumpAirburstPitch
      : (Number.isFinite(_blOv?.flatAirburstPitch) ? _blOv.flatAirburstPitch : (Number.isFinite(arch.flatAirburstPitch) ? arch.flatAirburstPitch : (needsHorizontalAirburstPitch(actor.weapon, arch) ? 0.0 : -0.025)));

    let outYaw = NaN;
    if (scanning && !isSblastJump && Number.isFinite(st.scanYaw)) {
      outYaw = st.scanYaw;
    } else if (Number.isFinite(baseYaw)) {
      const clampedOff = clampBlaster(st.tileYawOff, winLeft, winRight);
      let candYaw = wrapBlasterAngle(baseYaw + clampedOff);

      // Wall-impact prevention: if wall is closer than 85% of airburst distance, deflect toward open floor
      const bounds = G?.level?.bounds;
      const effBurstDist = isSblastJump && Number.isFinite(arch.jumpBurstDistM)
        ? arch.jumpBurstDistM
        : (arch.burstDistM || 12.0);
      if (bounds && actor.pos) {
        const curClear = blasterWallClearance(actor.pos, candYaw, bounds);
        if (curClear < effBurstDist * 0.85) {
          const preferSign = (cache?.flankBias || 0) >= 0 ? 1 : -1;
          let bestYaw = candYaw;
          let bestClear = curClear;
          // Evaluate 4 symmetric open-floor deflection angles (zero-alloc unrolled check)
          const y1 = wrapBlasterAngle(candYaw + preferSign * 0.48);
          const c1 = blasterWallClearance(actor.pos, y1, bounds);
          if (c1 > bestClear + 0.5) { bestClear = c1; bestYaw = y1; }
          const y2 = wrapBlasterAngle(candYaw - preferSign * 0.48);
          const c2 = blasterWallClearance(actor.pos, y2, bounds);
          if (c2 > bestClear + 0.5) { bestClear = c2; bestYaw = y2; }
          if (bestClear < effBurstDist * 0.85) {
            const y3 = wrapBlasterAngle(candYaw + preferSign * 0.96);
            const c3 = blasterWallClearance(actor.pos, y3, bounds);
            if (c3 > bestClear + 0.5) { bestClear = c3; bestYaw = y3; }
            const y4 = wrapBlasterAngle(candYaw - preferSign * 0.96);
            const c4 = blasterWallClearance(actor.pos, y4, bounds);
            if (c4 > bestClear + 0.5) { bestClear = c4; bestYaw = y4; }
          }
          candYaw = bestYaw;
        }
      }
      outYaw = candYaw;
    }

    st._aimOut.wantYaw = outYaw;
    st._aimOut.wantPitch = targetPitch;
    return st._aimOut;
  }
  return null;
}

// A cover-aware caller owns the final fire decision, so it also owns the
// paired jump. Standalone combat has no later veto and applies it directly.
function requestSblastJump(ctx, it, st, cd) {
  if (ctx.deferSblastJump) {
    ctx.sblastJumpCd = cd;
  } else {
    it.jump = true;
    st.combatJumpCd = cd;
  }
}

/**
 * Applies Splatoon 3 authentic Blaster combat AI:
 * 1. Sub-archetype airburst sweet-spot spacing & breathing feel (Luna/Hot/Long/Clash/Rapid/Pro/S-BLAST).
 * 2. Between-shot squid steps (引き撃ち / 追い撃ち / 横ステップ) during post-lock cooldown windows
 *    strictly guarded by `cooldown > arch.combatSwimCdMin` (>= 0.16s) to avoid emergeDelay collisions.
 * 3. S-BLAST '92/'91 natural mode switching: jump-shot wide short blast up close (and close cover),
 *    grounded 0° precision fast long blast at mid/far range.
 * 4. Extended airburst firing reach (range + splashRadius * 0.82) and anti-ground-impact pitch lift
 *    (preserves wantYaw / human aimError untouched, zero allocation via reusable aim output struct).
 * 5. Archetype-calibrated cover corner-blasting ("障害物裏の角撃ち"): up to 2-3 airburst shells at
 *    lastSeenPos after LOS break without peeking live hidden positions.
 *
 * Returns `{ wantYaw, wantPitch }` when pitch adjustment applies, or `null`.
 */
function calcCatalogBurstDist(moveParam, burstParam) {
  if (!moveParam || !burstParam) return null;
  const sp = moveParam.SpawnSpeed;
  const sf = moveParam.GoStraightToBrakeStateFrame;
  // Sparse Splatoon 3 catalog records (e.g. Hot Blaster) omit default BurstFrame = 13
  const bf = Number.isFinite(burstParam.BurstFrame) ? burstParam.BurstFrame : 13;
  if (!Number.isFinite(sp) || !Number.isFinite(sf) || !Number.isFinite(bf)) return null;
  const endSp = Number.isFinite(moveParam.GoStraightStateEndMaxSpeed) ? moveParam.GoStraightStateEndMaxSpeed : sp;
  const brakeAir = Number.isFinite(moveParam.BrakeAirResist) ? moveParam.BrakeAirResist : 0.36;
  const brakeF = Math.max(0, bf - sf);
  // Matches exact 0.30m muzzle forward spawn offset in main-weapon-catalog.mjs
  let d = sp * sf + 0.30;
  let v = endSp;
  for (let i = 0; i < brakeF; i++) {
    v *= (1 - brakeAir);
    d += v;
  }
  return d >= 4.0 && d <= 26.0 ? d : null;
}

/**
 * Computes yaw lead delta (radians) to account for blaster PreDelay windup (8-10F human,
 * 12-15F squid) and mode-specific projectile speed (e.g. S-BLAST92 jump 55.2 vs ground 102)
 * without touching bots.js or altering human aimError. Strictly zero-leak: only reads
 * visible tracked target velocity when enemyVisible is true.
 */
function calcBlasterLeadDeltaYaw(brain, actor, wr, weapon, isSblastCloseMode, safeDist, safeDx, safeDz, enemyVisible) {
  if (!enemyVisible || typeof brain._trackedTarget !== 'function' || !Number.isFinite(safeDist) || safeDist < 0.8 || safeDist > 26) return 0;
  const tgt = brain._trackedTarget();
  if (!tgt?.vel) return 0;
  const vx = Number.isFinite(tgt.vel.x) ? tgt.vel.x : 0;
  const vz = Number.isFinite(tgt.vel.z) ? tgt.vel.z : 0;
  if (vx * vx + vz * vz < 0.0625) return 0;

  const params = weapon?.catalogRecord?.parameters;
  const wp = params?.WeaponParam;
  const mp = isSblastCloseMode && params?.MoveJumpParam ? params.MoveJumpParam : params?.MoveParam;
  const bp = isSblastCloseMode && params?.BlasterBurstJumpParam ? params.BlasterBurstJumpParam : params?.BlasterBurstParam;

  const pending = wr?.catalogState?.pending;
  let preDelaySec;
  if (pending && Number.isFinite(pending.remaining)) {
    preDelaySec = Math.max(0, pending.remaining);
  } else {
    const preDelayF = actor.form === 'squid'
      ? finite(wp?.PreDelayFrame_SquidShot, finite(wp?.PreDelayFrame_HumanShot, 10))
      : finite(wp?.PreDelayFrame_HumanShot, 10);
    preDelaySec = Math.max(0, preDelayF) / 60;
  }

  const catalogSpeed = Number.isFinite(mp?.SpawnSpeed) && mp.SpawnSpeed > 0 ? mp.SpawnSpeed * 60 : NaN;
  const legacySpeed = Number.isFinite(weapon?.projSpeed) && weapon.projSpeed > 0 ? weapon.projSpeed : 30;
  const effSpeed = Number.isFinite(catalogSpeed) ? catalogSpeed : legacySpeed;

  const burstFrame = Number.isFinite(bp?.BurstFrame) ? bp.BurstFrame : 13;
  const maxFlightSec = Math.max(0.05, burstFrame / 60);
  const flightSec = Math.min(safeDist / effSpeed, maxFlightSec);
  const newLead = Math.min(0.55, preDelaySec + flightSec);
  const oldLead = safeDist / legacySpeed;

  if (Math.abs(newLead - oldLead) < 0.01) return 0;

  const oldX = safeDx + vx * oldLead;
  const oldZ = safeDz + vz * oldLead;
  const newX = safeDx + vx * newLead;
  const newZ = safeDz + vz * newLead;
  if (oldX * oldX + oldZ * oldZ < 0.09 || newX * newX + newZ * newZ < 0.09) return 0;

  const oldYaw = Math.atan2(oldX, oldZ);
  const newYaw = Math.atan2(newX, newZ);
  return clampBlaster(wrapBlasterAngle(newYaw - oldYaw), -0.35, 0.35);
}

function readCatalogOuterBlast(blastParam) {
  const dd = blastParam?.DistanceDamage;
  if (!Array.isArray(dd) || dd.length === 0) return null;
  const r = dd[dd.length - 1]?.Distance;
  return Number.isFinite(r) && r > 0 ? r : null;
}

export function applyBlasterCombat(brain, G, actor, dt, move, ctx) {
  if (!brain || !actor || !ctx) return null;
  const w = actor.weapon;
  const rawFamily = botRawWeaponFamily(w, ctx.family);
  if (rawFamily !== 'blaster') return null;

  const it = actor.intent;
  const wr = actor.weaponRunner;
  if (!it || !wr) return null;

  const {
    dist, range, dx, dz,
    enemyVisible, aimed, off,
    inkFrac, idealPitch,
    wantYaw, wantPitch,
  } = ctx;

  const arch = getBlasterArchetype(w);
  const st = getBlasterState(brain, actor);

  if (actor.alive === false) {
    resetBlasterState(st, actor.netLife);
    return null;
  }
  if (actor.superJumpState || actor.climbing || !specialAllowsMain(actor) || it.special) {
    st.microRecover = false;
    st.microRecoverT = 0;
    return null;
  }
  if (it.sub || brain._bombAim || brain._releaseBomb) {
    it.fire = false;
    it.squid = false;
    return null;
  }

  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
  st.combatJumpCd = Math.max(0, st.combatJumpCd - safeDt);

  const safeDist = Number.isFinite(dist) && dist >= 0 ? dist : Infinity;
  const safeDx = finite(dx, 0);
  const safeDz = finite(dz, 0);
  const safeInk = finite(inkFrac, 0);
  const safeOff = finite(off, Infinity);
  const safeIdealPitch = finite(idealPitch, 0);
  const safeWantYaw = finite(wantYaw, 0);
  const safeWantPitch = finite(wantPitch, 0);
  const minShotInk = Math.max(0.04, getBlasterShotInkFrac(w));

  const t = finite(brain.t, 0);
  const ph = resolvePhase(brain, actor);
  const breathWave = humanWave(t, ph, 0.72);
  const strafeWave = humanWave(t, ph + 1.9, arch.combatStrafeFreq);

  const rawRange = Number.isFinite(range) && range > 0 ? range : (Number.isFinite(w?.range) && w.range > 0 ? w.range : 10.5);
  const safeRange = Math.max(4, rawRange);
  let splashRadius = Number.isFinite(w?.splashRadius) && w.splashRadius > 0 ? w.splashRadius : arch.defaultSplashRadius;
  const cr = w?.catalogRecord;
  const params = cr?.parameters;
  let effRange = safeRange;
  const groundBurst = calcCatalogBurstDist(params?.MoveParam, params?.BlasterBurstParam);
  if (groundBurst != null) {
    effRange = groundBurst;
  } else if (cr && Number.isFinite(cr.shotSpeed) && Number.isFinite(cr.shotStraightFrame)) {
    const calc = cr.shotSpeed * cr.shotStraightFrame * 0.1;
    if (calc >= 4.0 && calc <= 26.0) effRange = calc;
  }
  const groundOuterR = readCatalogOuterBlast(params?.BlastParam);
  if (groundOuterR != null) splashRadius = groundOuterR;

  const jumpBurst = arch.combatJumpClose ? calcCatalogBurstDist(params?.MoveJumpParam, params?.BlasterBurstJumpParam) : null;
  const jumpOuterR = arch.combatJumpClose ? readCatalogOuterBlast(params?.BlastJumpParam) : null;

  // S-BLAST close-range mode with hysteresis (close->far > 11.4m, far->close < 10.6m)
  // Eliminates 10.32-11.55m whiff zone & boundary oscillation across jump (4.28-11.55m) vs ground (12.33-16.40m).
  const sblastCloseDist = arch.combatJumpClose
    ? (jumpBurst != null ? jumpBurst + (jumpOuterR ?? splashRadius) * (0.55 + breathWave * 0.04) : effRange * (0.68 + breathWave * 0.03))
    : 0;
  const isSblastCloseMode = arch.combatJumpClose && safeDist <= sblastCloseDist;
  const activeEffRange = isSblastCloseMode && jumpBurst != null ? jumpBurst : effRange;
  const activeSplash = isSblastCloseMode && jumpOuterR != null ? jumpOuterR : splashRadius;

  const blastReach = activeEffRange + activeSplash * 0.82;
  const deadZone = Math.max(0, activeEffRange - activeSplash * 1.15);
  let sweetMin = activeEffRange * (arch.sweetMinFrac + breathWave * 0.012);
  const sweetPref = activeEffRange * (arch.sweetPrefFrac + breathWave * 0.025);
  let sweetMax = activeEffRange * (arch.sweetMaxFrac + breathWave * 0.015);

  const hpFrac = Number.isFinite(actor.hp) ? actor.hp / 100 : 1.0;

  const invDist = Number.isFinite(safeDist) ? 1 / Math.max(safeDist, 0.01) : 0;
  const nx = safeDx * invDist;
  const nz = safeDz * invDist;
  const rawStrafe = Number.isFinite(brain.strafeS) && brain.strafeS !== 0
    ? brain.strafeS
    : (finite(brain.strafe, 1) * 0.65);
  // Blend bot's eased strafe with archetype-paced organic weave (keeps direction sign & natural cutbacks)
  const side = rawStrafe * (0.82 + 0.18 * strafeWave) + strafeWave * 0.16;
  const cooldown = Math.max(0, finite(wr.cooldown, 0));
  const postLocked = isPostShotLocked(wr);
  const onOwnInk = actor.groundTeam === 1;

  // Reset cover-shot budget when enemy is visible again or target changes
  if (enemyVisible || st.lastCoverTarget !== brain.target) {
    st.coverShots = 0;
    st.lastCoverTarget = brain.target || null;
  }

  const leadDeltaYaw = calcBlasterLeadDeltaYaw(brain, actor, wr, w, isSblastCloseMode, safeDist, safeDx, safeDz, enemyVisible);
  let outYaw = safeWantYaw;
  let yawAdjusted = false;
  if (Math.abs(leadDeltaYaw) > 0.005) {
    outYaw = wrapBlasterAngle(safeWantYaw + leadDeltaYaw);
    yawAdjusted = true;
  }
  let outPitch = safeWantPitch;
  let pitchAdjusted = false;


  // Suppress involuntary mid-air dodge-hop bloom on grounded-precision blasters
  if (
    enemyVisible &&
    (arch.key === 'nova' || arch.key === 'rapid_pro' || arch.key === 'long' || arch.key === 'rapid' || arch.key === 'hot' || (arch.key === 'sblast' && !isSblastCloseMode)) &&
    (brain.dodgeCd || 0) < 0.25
  ) {
    brain.dodgeCd = 0.25;
  }

  // 1. Spacing & movement (爆風距離の維持・引き撃ち・追い撃ち・硬直明けイカステップ)
  const emergencyKite = enemyVisible && (
    arch.key === 'nova'
      ? (hpFrac < 0.22 && safeDist < sweetMin * 0.85 && cooldown > 0.25)
      : (hpFrac < 0.32 && safeDist < sweetMin * 0.95)
  );
  if (safeDist < sweetMin || emergencyKite) {
    // Too close: airburst would overshoot behind enemy -> backpedal + lateral strafe (引き撃ち)
    const backWeight = arch.kiteBackWeight;
    const strafeWeight = arch.kiteStrafeWeight;
    const mvx = -nx * backWeight - nz * side * strafeWeight;
    const mvz = -nz * backWeight + nx * side * strafeWeight;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
  } else if (safeDist > sweetMax) {
    // Out of optimal airburst zone: swim in on own ink when not firing (追い撃ち)
    if (onOwnInk && !postLocked && (!it.fire || cooldown > arch.combatSwimCdMin)) {
      it.squid = true;
    }
  } else {
    // Inside airburst sweet spot: archetype-calibrated lateral weave + gentle radial breathing
    const distErr = (safeDist - sweetPref) / Math.max(safeRange * 0.25, 1.0);
    const radial = Math.max(-0.35, Math.min(0.35, distErr * 0.4 + arch.pushBias));
    const sw = arch.sweetStrafeWeight;
    const mvx = nx * radial - nz * side * sw;
    const mvz = nz * radial + nx * side * sw;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
  }

  // 2. Firing & between-shot squid step discipline
  if (enemyVisible) {
    const canEngage = (brain.react || 0) <= 0 && safeInk >= minShotInk - EPS && safeInk > 0.04 && safeDist < blastReach;
    // Archetype-specific angular tolerance in airburst zone (narrow for S-BLAST long & Range, wide for Luna/Clash)
    const offTol = isSblastCloseMode && arch.closeBlastAimOffTol
      ? arch.closeBlastAimOffTol
      : arch.blastAimOffTol;
    let effectiveOff = safeOff;
    if (yawAdjusted && Number.isFinite(brain.aimYaw) && Number.isFinite(ctx.idealYaw)) {
      const reLedYawErr = Math.abs(wrapBlasterAngle(wrapBlasterAngle(ctx.idealYaw + leadDeltaYaw) - brain.aimYaw));
      const pitchErr = Number.isFinite(brain.aimPitch) ? Math.abs(safeIdealPitch - brain.aimPitch) : 0;
      effectiveOff = Math.hypot(reLedYawErr, pitchErr);
    }
    const blastAimed = aimed || (safeDist >= (isSblastCloseMode ? 0 : Math.min(sweetMin, deadZone)) && safeDist < blastReach && effectiveOff < offTol);

    if (actor.grounded !== false || isSblastCloseMode || safeDist <= 11.6) {
      st.farAirWaitT = 0;
    }
    if (postLocked) {
      it.fire = false;
      it.squid = false;
    } else if (cooldown > arch.combatSwimCdMin && arch.swimBetweenShots) {
      // Post-shot lock finished with ample cooldown (> emergeDelay): quick squid step to dodge & space
      it.fire = false;
      const novaHitEvade = arch.key === 'nova' && finite(actor.lastDamage, 9) < 0.45;
      if (onOwnInk && (safeDist < sweetMin || safeDist > sweetMax || novaHitEvade)) {
        it.squid = true;
        if (novaHitEvade) actor._s3BotFormIntentBypass = true;
      }
    } else if (canEngage && blastAimed) {
      it.fire = true;
      it.squid = false;
      if (isSblastCloseMode && actor.grounded && st.combatJumpCd <= 0 &&
          cooldown <= 0.08 && !isNearWaterSafe(brain, actor, 1.6)) {
        requestSblastJump(ctx, it, st, 0.68 + 0.18 * (0.5 + 0.5 * breathWave));
      }
    } else if (!canEngage || safeDist >= blastReach) {
      it.fire = false;
    }

    // 3. Anti-ground-impact pitch discipline:
    // On flat ground within airburst zone, lift overly low pitch so the shell explodes mid-air (50-70 dmg)
    // instead of hitting the floor early (25-35 dmg). Uses activeEffRange so close S-BLAST jump shots (4.5m+) qualify.
    if (
      it.fire &&
      safeDist >= activeEffRange * 0.55 &&
      safeDist < blastReach &&
      safeIdealPitch > -0.22 &&
      safeWantPitch < arch.minCombatAirburstPitch
    ) {
      outPitch = arch.minCombatAirburstPitch;
      pitchAdjusted = true;
    }

    // 4. Evasive jump-shot only under immediate fire at close/mid range (respecting grounded 0° accuracy otherwise)
    if (
      !arch.combatJumpClose &&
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
    safeDist < blastReach &&
    safeInk > Math.max(arch.coverMinInk, minShotInk) &&
    safeOff < 0.22
  ) {
    // 5. Splash-around-cover ("障害物裏の角撃ち"): fire archetype-calibrated airburst shells at lastSeenPos
    if (postLocked) {
      it.fire = false;
      it.squid = false;
    } else if (cooldown > arch.combatSwimCdMin && arch.swimBetweenShots) {
      it.fire = false;
      if (onOwnInk) it.squid = true;
    } else if (st.coverShots < arch.coverShotCap && cooldown <= EPS) {
      if (actor.form === 'squid') {
        // Emerge before committing cover-shot budget so emergeDelay does not swallow shots
        it.fire = false;
        it.squid = false;
      } else {
        it.fire = true;
        it.squid = false;
        st.coverShots += 1;
        brain._coverShotReservation = st;
        // S-BLAST uses short wide jump-blast for close cover corners, grounded long blast for far corners
        if (
          isSblastCloseMode &&
          actor.grounded &&
          st.combatJumpCd <= 0 &&
          !isNearWaterSafe(brain, actor, 1.6)
        ) {
          requestSblastJump(ctx, it, st, 0.75);
        }
        // Keep cover-blast shells airborne so they detonate past the obstacle corner
        if (safeWantPitch < -0.04 && safeIdealPitch > -0.22) {
          outPitch = -0.04;
          pitchAdjusted = true;
        }
      }
    } else {
      it.fire = false;
    }
  }

  if (pitchAdjusted || yawAdjusted) {
    st._aimOut.wantYaw = outYaw;
    st._aimOut.wantPitch = outPitch;
    return st._aimOut;
  }
  return null;
}
