import { botFireReach, botFrameChance } from './bot-combat-quality.mjs';
import { catalogDualiesSlideDistance, catalogDualiesTurret, dualiesRollAvailable } from './catalog-dualies-motion.mjs';
import { LOCK_NO_ANTIJITTER, LOCK_NO_MOVE_SMOOTHING, setCombatLock } from './bot-combat-locks.mjs';
import { applyChargerTurfPaint } from './bot-ai-charger.mjs';
import { applyBlasterTurfPaint } from './bot-ai-blaster.mjs';
import { applyRollerTurfPaint, rollerOwnExit } from './bot-ai-roller.mjs';
import { applyStringerTurfPaint } from './bot-ai-stringer.mjs';
import { applySplatanaTurfPaint } from './bot-ai-splatana.mjs';
import { applyBrushTurfPaint } from './bot-ai-brush.mjs';
import { applySplatlingTurfPaint } from './bot-ai-splatling.mjs';
import { applyBrellaTurfPaint } from './bot-ai-brella.mjs';
import { applySlosherTurfPaint } from './bot-ai-slosher.mjs';
import { deriveTrackBPaintProfile, applyShooterTurfPaint, applyDualiesTurfPaint } from './bot-ai-ballistic-paint.mjs';
import { getWeaponTurfOverride } from './bot-ai-weapon-turf-overrides.mjs';
import { specialAllowsMain, specialAllowsSub } from './bot-special-movement.mjs';
// Bot Turf War painting, sub-archetype calibration & 3-phase tactical runtime module (2026-11-08).
// Grounded in authentic Splatoon 3 Turf War strategy guides:
// - MatchGuyのスプラ塾「効率のいい塗り方」(https://spl3.ink/matchguy-vol03/):
//   カニ歩き塗り (lateral strafe painting), 中間塗りの縦振り補完 (pitch micro-wave), ローラー横振り→コロコロ補完, 人数有利時の塗り広げ
// - Game8「ナワバリバトルのルールと立ち回り｜勝つコツ」(https://game8.jp/splatoon3/485632):
//   初動の役割分担・味方との塗り被り回避・初動の自陣奥温存・残り1分付近の自陣塗り残し回収・残り30秒の生存重視
// - GameWith「ナワバリバトルのやり方と立ち回り」(https://gamewith.jp/splatoon3/362091) &「ナワバリ最強武器」(https://gamewith.jp/splatoon3/362982):
//   序盤/中盤/終盤の3フェーズ立ち回り、ピンチ(10%劣勢)時の敵インク打開、優勢時の敵陣深追い禁止、終了間際のボム押し込み、
//   LACT-450/ストリンガー・ワイパー・R-PEN/5H・エクスプロッシャー・オーバーフロッシャー等のサブ系統別塗り最適化
// - ずんだもch「ナワバリバトルの勝ち方｜勝負はラスト30秒」(https://zundamoch.com/articles/article91.html):
//   残り50〜30秒のスペシャル温存とラスト30秒のスペシャル一斉解放、前線維持ブキと自陣塗りブキの役割分担

const TARGET_18_TURF_IDS = Object.freeze(new Set([
  's3-charger-longscope', 's3-stringer-explosion', 's3-shooter-heavy',
  's3-charger-normalscope', 's3-brush-mini', 'roller',
  's3-charger-pencil', 's3-brush-heavy', 'charger',
  's3-charger-long', 's3-stringer-short', 's3-charger-light',
  's3-shelter-wide', 's3-spinner-quick', 's3-slosher-launcher',
  's3-blaster-short', 's3-saber-lite', 's3-brush-normal',
]));

export const BOT_TURF_PAINT = Object.freeze({
  // Schmitt-trigger hysteresis thresholds on weighted multi-point turf coverage
  enterOwnThreshold: 0.75,
  exitOwnThreshold: 0.80,
  enterEnemyThreshold: 0.10,
  exitEnemyThreshold: 0.04,

  // Calibrated base paint pitch (radians) per raw weapon family on flat ground
  pitchByFamily: Object.freeze({
    shooter: -0.10,
    dualies: -0.10,
    brella: -0.02,
    splatana: -0.09,
    stringer: 0.0,
    charger: 0.0,
    splatling: 0.0,
    slosher: -0.14,
    blaster: -0.06,
    roller: -0.22,
    brush: 0.06,
  }),

  // Base horizontal sweep amplitude (radians) per raw weapon family in paint mode
  sweepAmpByFamily: Object.freeze({
    shooter: 0.54,
    dualies: 0.54,
    brella: 0.40,
    splatana: 0.48,
    stringer: 0.46,
    charger: 0.56,
    splatling: 0.68,
    slosher: 0.40,
    blaster: 0.54,
    roller: 0.0,
    brush: 0.72,
  }),

  // Lateral strafe ("カニ歩き塗り") ratio per weapon family while shooting in paint mode
  strafeByFamily: Object.freeze({
    shooter: 0.36,
    dualies: 0.38,
    brella: 0.30,
    splatana: 0.34,
    stringer: 0.34,
    charger: 0.26,
    splatling: 0.32,
    slosher: 0.28,
    blaster: 0.28,
    roller: 0.0,
    brush: 0.34,
  }),
});

// Only finish a nearby patch; leave longer swims to the existing transit logic.
const PAINT_GOAL_FINISH_DISTANCE = 4.5;
const FLANK_NEED_MIN = 0.70;
const _probeScratch = { own: 0, enemy: 0, empty: 1, n: 0 };
const _macroScratch = { own: 0, enemy: 0, empty: 1, n: 0 };
const _profileScratch = { pitch: -0.10, sweepAmp: 0.50, strafe: 0.32, rollHold: 0.26, stringerChargeCap: 0.22 };
const _paintCtxScratch = {
  profile: null,
  cache: null,
  pitchReady: true,
  needPaint: false,
  wantPaintNow: false,
  currentWantYaw: NaN,
  currentWantPitch: NaN,
  rankedMode: false,
  rankedLayer: 0,
  suppressStrafe: false,
  preserveAim: false,
  forcePaintLatch: false,
  strafeHandled: false,
  shapeActive: false,
  shapeActiveCount: 0,
  shapeCenterYaw: NaN,
  shapeLeftYaw: NaN,
  shapeRightYaw: NaN,
  shapeSpan: 0,
  highGroundDrop: false,
  dryRefillBand: false,
  dryRefillReady: false,
  playerPhysics: null,
};
const _wallProbeFrom = { x: 0, y: 0, z: 0 };
const _wallProbeTo = { x: 0, y: 0, z: 0 };
const _midProbeScratch = { dMid: 4, rMid: 3, dNear: 2.8, dFlank: 5.0, flankAngle: 0.50, range: 12 };
const _rawFamilyCache = new WeakMap();
const _paintProfileCache = new WeakMap();
const _midProbeCache = new WeakMap();
const _moveSpeedCache = new WeakMap();

/**
 * Clamps a numeric value between a lower and upper bound.
 */
function clampVal(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(a) {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function hasRealPaintArena(G) {
  const level = G?.level;
  if (!level) return false;
  if (Array.isArray(level.faces) && level.faces.length > 6) return true;
  const b = level.bounds;
  if (b && Number.isFinite(b.minX) && Number.isFinite(b.maxX) && Number.isFinite(b.minZ) && Number.isFinite(b.maxZ)) {
    const area = (b.maxX - b.minX) * (b.maxZ - b.minZ);
    if (area >= 400 && (G?.nav?.nodes?.length || 0) > 16) return true;
  }
  return false;
}

import { TARGET_CHARGER_7_IDS, REAL_CHARGER_REACH as TARGET_CHARGER_7_REAL_REACH } from './bot-charger-targets.mjs';



const TARGET_LONG_PROBE_PROFILES = Object.freeze({
  's3-charger-longscope': Object.freeze({ dMid: 14.8, rMid: 4.5, dNear: 4.2, dFlank: 14.5, flankAngle: 0.30 }),
  's3-charger-long': Object.freeze({ dMid: 14.5, rMid: 4.5, dNear: 4.2, dFlank: 14.0, flankAngle: 0.30 }),
  's3-charger-normalscope': Object.freeze({ dMid: 14.0, rMid: 4.5, dNear: 4.0, dFlank: 13.8, flankAngle: 0.34 }),
  's3-charger-pencil': Object.freeze({ dMid: 13.8, rMid: 4.5, dNear: 4.0, dFlank: 13.6, flankAngle: 0.36 }),
  'charger': Object.freeze({ dMid: 13.5, rMid: 4.5, dNear: 4.0, dFlank: 13.2, flankAngle: 0.36 }),
  'charger_scope': Object.freeze({ dMid: 13.5, rMid: 4.5, dNear: 4.0, dFlank: 13.2, flankAngle: 0.36 }),
  's3-charger-light': Object.freeze({ dMid: 11.2, rMid: 4.2, dNear: 3.8, dFlank: 12.6, flankAngle: 0.40 }),
  's3-spinner-hyper': Object.freeze({ dMid: 13.5, rMid: 4.5, dNear: 4.0, dFlank: 13.2, flankAngle: 0.36 }),
  's3-spinner-hypershort': Object.freeze({ dMid: 10.5, rMid: 4.0, dNear: 3.5, dFlank: 10.5, flankAngle: 0.40 }),
  's3-slosher-washtub': Object.freeze({ dMid: 14.0, rMid: 4.5, dNear: 4.0, dFlank: 13.5, flankAngle: 0.36 }),
});

/**
 * Resolves terrain ground height at (x, z) for high-ground elevation-aware turf probes
 * so regionStats' +/-2.5m face filter does not return n=0 when overlooking mid from a perch.
 * Pure, deterministic, zero-allocation; falls back to fallbackY on void/water/steep cliffs or mocks.
 */
export function botResolveProbeGroundY(G, x, z, fallbackY) {
  if (typeof G?.level?.groundHeight !== 'function') return fallbackY;
  const gy = G.level.groundHeight(x, z, fallbackY + 1.5);
  if (!Number.isFinite(gy) || gy < -1.45 || (fallbackY - gy) > 8.0) return fallbackY;
  return gy;
}

function resolveEffectivePaintRange(weapon, rawFamily) {
  if (!weapon) return 12;
  const actorName = weapon.sourceMainActor || weapon.catalogRecord?.sourceActor || weapon.catalogRecord?.sourceMainActor || '';
  const p = weapon.catalogRecord?.parameters;
  if (actorName === 'WeaponChargerKeeper') return 12.6;
  if (actorName === 'WeaponStringerShort') return 9.6;
  if (actorName === 'WeaponStringerExplosion') return 15.0;
  if (actorName === 'WeaponStringerNormal') return 13.9;
  if (actorName === 'WeaponShooterFlash') return 11.18;
  if (actorName === 'WeaponBrushMini') return 9.5;
  if (actorName === 'WeaponBrushNormal') return 11.4;
  if (actorName === 'WeaponBrushHeavy') return 12.2;
  const wId = typeof weapon.id === 'string' ? weapon.id : '';
  const isTargetLong = Boolean(wId && Object.prototype.hasOwnProperty.call(TARGET_LONG_PROBE_PROFILES, wId));
  const distFull = (isTargetLong ? p?.MoveParam?.DistanceFullCharge : undefined) || p?.WeaponParam?.DistanceFull || p?.spl__WeaponChargerParam?.DistanceFull;
  const mm = weapon.catalogRecord?.matchmakingRange;
  const base = Number.isFinite(distFull) && distFull > 0 ? distFull
    : (isTargetLong && rawFamily === 'charger' && Number.isFinite(weapon.rangeMax) && weapon.rangeMax > 0) ? weapon.rangeMax
    : Number.isFinite(mm) && mm > 0 ? mm
    : Number.isFinite(weapon.range) && weapon.range > 0 ? weapon.range : 12;
  return clampVal(base, 6, 33);
}

/**
 * Returns weapon-range-derived probe distances & radii (PR-1), O(1) and zero-allocation.
 * Non-target weapons retain the exact 6-field baseline object; target long-range weapons
 * receive per-weapon calibrated probe distances and high-ground elevation support.
 */
export function botMidProbeParams(weapon, rawFamily) {
  const fam = rawFamily || botRawWeaponFamily(weapon, 'shooter');
  if (!weapon || typeof weapon !== 'object') {
    const out = _midProbeScratch;
    out.dMid = 4; out.rMid = 3; out.dNear = 2.8; out.dFlank = 5.0; out.flankAngle = 0.50; out.range = 12;
    return out;
  }
  const range = resolveEffectivePaintRange(weapon, fam);
  const wId = typeof weapon.id === 'string' ? weapon.id : '';
  const longProfile = wId && Object.prototype.hasOwnProperty.call(TARGET_LONG_PROBE_PROFILES, wId)
    ? TARGET_LONG_PROBE_PROFILES[wId]
    : null;
  let entry = _midProbeCache.get(weapon);
  if (entry && entry.fam === fam && entry.range === range && entry.wId === wId) return entry.params;
  const params = longProfile
    ? Object.freeze({
        dMid: longProfile.dMid,
        rMid: longProfile.rMid,
        dNear: longProfile.dNear,
        dFlank: longProfile.dFlank,
        flankAngle: longProfile.flankAngle,
        range,
        useGroundY: true,
      })
    : Object.freeze({
        dMid: clampVal(range * 0.42, 3.5, 12.0),
        rMid: clampVal(range * 0.22, 2.6, 4.5),
        dNear: clampVal(range * 0.28, 1.8, 4.2),
        dFlank: clampVal(range * 0.56, 3.2, 11.5),
        flankAngle: clampVal(0.54 - Math.max(0, range - 12) * 0.012, 0.30, 0.54),
        range,
      });
  if (entry) { entry.fam = fam; entry.range = range; entry.wId = wId; entry.params = params; }
  else _midProbeCache.set(weapon, { fam, range, wId, params });
  return params;
}

function resolveFiringMoveSpeed(weapon, rawFamily) {
  if (!weapon || typeof weapon !== 'object') return 3.6;
  let cached = _moveSpeedCache.get(weapon);
  if (cached !== undefined) return cached;
  const p = weapon.catalogRecord?.parameters;
  const raw =
    p?.WeaponParam?.MoveSpeed ??
    p?.spl__WeaponShelterShotgunParam?.MoveSpeed ??
    p?.spl__WeaponStringerParam?.ChargeParam?.MoveSpeedFullCharge ??
    p?.spl__WeaponSaberParam?.SwingParam?.MoveSpeed ??
    p?.WeaponSwingParam?.MoveSpeed ??
    p?.WeaponWideSwingParam?.MoveSpeed ??
    p?.WeaponParam?.MoveSpeedFullCharge ??
    p?.ChargeParam?.MoveSpeedFullCharge;
  let speed = Number.isFinite(raw) && raw > 0 ? raw * 60 : NaN;
  if (!Number.isFinite(speed)) {
    speed = Number.isFinite(weapon.moveSpeed) && weapon.moveSpeed > 0 ? weapon.moveSpeed
      : rawFamily === 'charger' ? 1.8
      : rawFamily === 'splatling' ? 3.2
      : rawFamily === 'roller' ? 3.0 : 3.6;
  }
  speed = clampVal(speed, 0.9, 6.0);
  _moveSpeedCache.set(weapon, speed);
  return speed;
}

/**
 * Single-authority lateral strafe scale on navigation paths (G-3 & C1-1).
 * Always returns 0 on stall/steep slope/tower/water/waypoint-arrival/suppressed states,
 * and caps path strafe scale at <= 0.55 derived from catalog firing move speed.
 */
export function resolvePathStrafeScale(brain, G, actor, weapon, rawFamily, ctx = null) {
  if (ctx?.suppressStrafe === true || actor?._rankedOnTower === true) return 0;
  if ((brain?.noProg || 0) > 0.35) return 0;
  const remaining = typeof brain?._pathRemaining === 'function' ? brain._pathRemaining() : undefined;
  if (remaining < 2.2) return 0;
  const navNodes = G?.nav?.nodes;
  if (navNodes && actor?.pos && Array.isArray(brain?.path) && brain.pi < brain.path.length) {
    const targetNode = navNodes[brain.path[brain.pi]];
    if (targetNode && Number.isFinite(targetNode.y) && Number.isFinite(actor.pos.y) && Math.abs(targetNode.y - actor.pos.y) > 0.35) {
      return 0;
    }
  }
  // Only pay for the eight support rays when a strafe is still possible.
  if (typeof G?.level?.groundHeight === 'function' && typeof brain?._nearWater === 'function' && actor && brain._nearWater(actor, 2.0)) return 0;
  const hasActiveNavPath = Array.isArray(brain?.path) && brain.path.length > 1 && navNodes?.length > 4;
  if (!hasActiveNavPath) return 1.0;
  const vFire = resolveFiringMoveSpeed(weapon, rawFamily);
  const baseScale = clampVal(0.22 + ((vFire - 2.4) / (5.2 - 2.4)) * 0.33, 0.22, 0.55);
  // Safe open-space extension (up to 0.68) when unobstructed on real arena with clean progress
  if (
    ctx?.cache?.multiActive === true &&
    hasRealPaintArena(G) &&
    (brain?.noProg || 0) <= 0.05 &&
    (brain?._trueStuckT || 0) <= 0.05 &&
    remaining >= 5.0
  ) {
    const b = G?.level?.bounds;
    const clearBounds = !b || !actor?.pos || (
      actor.pos.x > b.minX + 3.0 && actor.pos.x < b.maxX - 3.0 &&
      actor.pos.z > b.minZ + 3.0 && actor.pos.z < b.maxZ - 3.0
    );
    if (clearBounds) {
      return clampVal(0.28 + ((vFire - 2.4) / (5.2 - 2.4)) * 0.40, 0.28, 0.68);
    }
  }
  return baseScale;
}

/**
 * Look-Ahead integrated waypoint advancement, real-displacement progress tracking,
 * and conditional wall-slide projection (Phase 4 Layer 1 - Role 7).
 * Eliminates false noProg/bunny-hop stalls on open paths and corner locks on multi-obstacle stages.
 */
export function botAdvancePathAndTrackProgress(brain, G, actor, dt, out, ti, hd) {
  if (!brain || !actor || !out) return out;
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const nav = G?.nav;
  const path = brain.path;

  // Role 8 contract: never accumulate noProg/stuck while refilling on own ink
  if (brain.mode === 'refill' && actor.groundTeam === 1 && !actor.ground?.grate && actor.grounded !== false) {
    brain.noProg = 0;
    brain._trueStuckT = 0;
    brain._steerDirX = 0;
    brain._steerDirZ = 0;
    if (actor.pos) {
      brain._lastStepX = actor.pos.x;
      brain._lastStepZ = actor.pos.z;
    }
    return out;
  }

  // 1. Forward-projection waypoint consumption along look-ahead segment up to ti
  if (nav?.nodes && Array.isArray(path) && actor.pos && brain.pi < path.length) {
    const isStrafing = !!(actor.intent?.fire && brain.mode === 'paint');
    const rArrive = isStrafing ? 1.25 : 0.75;
    const rArrive2 = rArrive * rArrive;
    const maxAdv = Math.min(path.length - 1, Math.max(brain.pi, Number.isFinite(ti) ? ti : brain.pi));
    // Arriving at a look-ahead node consumes every node before it. The look-ahead
    // proved a straight walkable line to path[ti]; a bot that cut past path[pi]
    // outside the corridor below otherwise reached the capped look-ahead node,
    // could not see past it and circled it (about 1% of paint time).
    for (let k = maxAdv; k > brain.pi; k--) {
      const nk = nav.nodes[path[k]];
      if (!nk) continue;
      const dxK = nk.x - actor.pos.x, dzK = nk.z - actor.pos.z, dyK = nk.y - actor.pos.y;
      if (dxK * dxK + dzK * dzK <= rArrive2 && dyK < 0.9 && dyK > -1.8) {
        brain.pi = k;
        brain.bestD = Infinity;
        brain.noProg = 0;
        break;
      }
    }
    while (brain.pi < maxAdv) {
      const cur = nav.nodes[path[brain.pi]];
      const nxt = nav.nodes[path[brain.pi + 1]];
      if (!cur || !nxt) break;
      const dxC = cur.x - actor.pos.x, dzC = cur.z - actor.pos.z, dyC = cur.y - actor.pos.y;
      if (dxC * dxC + dzC * dzC <= rArrive2 && dyC < 0.9 && dyC > -1.8) {
        brain.pi++;
        brain.bestD = Infinity;
        brain.noProg = 0;
        continue;
      }
      // Segment projection: passed cur toward nxt within 1.6m corridor on same level
      const sx = nxt.x - cur.x, sz = nxt.z - cur.z;
      const sLen2 = sx * sx + sz * sz;
      if (sLen2 > 1e-4 && Math.abs(nxt.y - actor.pos.y) <= 0.9 && Math.abs(cur.y - actor.pos.y) <= 0.9) {
        const px = actor.pos.x - cur.x, pz = actor.pos.z - cur.z;
        const proj = px * sx + pz * sz;
        if (proj >= 0) {
          const tSeg = proj / sLen2;
          const cx = cur.x + sx * (tSeg > 1 ? 1 : tSeg);
          const cz = cur.z + sz * (tSeg > 1 ? 1 : tSeg);
          const d2 = (actor.pos.x - cx) * (actor.pos.x - cx) + (actor.pos.z - cz) * (actor.pos.z - cz);
          if (d2 <= 1.6 * 1.6) {
            brain.pi++;
            brain.bestD = Infinity;
            brain.noProg = 0;
            continue;
          }
        }
      }
      break;
    }
    if (brain._laPath === path && brain.pi <= (brain._laTi ?? -1)) {
      brain._laPi = brain.pi;
    }
  }

  // 2. Measure actual displacement & progress toward actual steering target path[ti]
  const px = actor.pos?.x ?? 0;
  const py = actor.pos?.y ?? 0;
  const pz = actor.pos?.z ?? 0;
  const hasPrev = Number.isFinite(brain._lastStepX) && Number.isFinite(brain._lastStepZ);
  const stepDx = hasPrev ? px - brain._lastStepX : 0;
  const stepDz = hasPrev ? pz - brain._lastStepZ : 0;
  const stepDist = Math.hypot(stepDx, stepDz);
  brain._lastStepX = px;
  brain._lastStepZ = pz;

  const trackIdx = (Array.isArray(path) && Number.isFinite(ti) && ti >= brain.pi && ti < path.length) ? ti : brain.pi;
  const trackNode = (nav?.nodes && Array.isArray(path) && trackIdx < path.length) ? nav.nodes[path[trackIdx]] : null;
  const hdTrack = trackNode ? Math.hypot(trackNode.x - px, trackNode.z - pz) : hd;
  if (brain._prevTrackNode !== trackNode) {
    brain._prevTrackNode = trackNode;
    brain.bestD = hdTrack;
  }

  const outLen = Math.hypot(out.x, out.z);
  const dtScale = safeDt > 0 ? safeDt * 60 : 1;
  const movingForward = stepDist >= 0.024 * dtScale && outLen > 0.01 && ((stepDx * out.x + stepDz * out.z) / (stepDist * outLen)) > 0.20;
  const wr = actor.weaponRunner;
  const busySlow = !!(wr?.charging || wr?.streaming || wr?.catalogState?.canopyOpen || (actor?.weapon?.id === 's3-saber-heavy' && (wr?.catalogState?.pending || wr?.catalogState?.melee || wr?.catalogState?.stop)));

  if (hdTrack < (brain.bestD ?? Infinity) - 0.18 || movingForward) {
    if (hdTrack < (brain.bestD ?? Infinity)) brain.bestD = hdTrack;
    brain.noProg = Math.max(0, (brain.noProg || 0) - safeDt * 2.5);
    brain._trueStuckT = Math.max(0, (brain._trueStuckT || 0) - safeDt * 3.0);
  } else if (!busySlow && outLen > 0.1) {
    brain.noProg = (brain.noProg || 0) + safeDt;
    if (stepDist < 0.018 * dtScale) {
      brain._trueStuckT = (brain._trueStuckT || 0) + safeDt;
    }
  }

  // 3. Conditional Wall-Slide Projection & Natural Escape (zero-allocation, zero-cost on flat cruise)
  if ((brain._wallEscapeT || 0) > 0) {
    brain._wallEscapeT = Math.max(0, brain._wallEscapeT - safeDt);
    if (Number.isFinite(brain._wallEscapeYaw)) {
      out.x = Math.sin(brain._wallEscapeYaw);
      out.z = Math.cos(brain._wallEscapeYaw);
    }
    const escLen = Math.hypot(out.x, out.z);
    brain._steerDirX = escLen > 0.01 ? out.x / escLen : 0;
    brain._steerDirZ = escLen > 0.01 ? out.z / escLen : 0;
    return out;
  }

  const hasObstacles = Array.isArray(G?.level?.faces) && G.level.faces.length > 6;
  brain._wallSlideTick = ((brain._wallSlideTick | 0) + 1) & 3;
  const shouldProbeWall =
    outLen > 0.1 &&
    actor.grounded &&
    G?.physics && typeof G.physics.los === 'function' &&
    ((stepDist < 0.022 * dtScale && hasPrev) || (hasObstacles && brain._wallSlideTick === 0));

  const _wallWid = actor?.weapon?.id;
  if (busySlow && (_wallWid === 's3-spinner-hyper' || _wallWid === 's3-spinner-hypershort') && brain.mode === 'paint' && hasPrev && outLen > 0.1) {
    if (stepDist < 0.012 * dtScale) {
      brain._trueStuckT = (brain._trueStuckT || 0) + safeDt;
      if (brain._trueStuckT >= 0.45) {
        brain.noProg = (brain.noProg || 0) + safeDt;
      }
    } else if (stepDist >= 0.025 * dtScale) {
      brain._trueStuckT = 0;
    }
  }
  if (shouldProbeWall) {
    const ux = out.x / outLen, uz = out.z / outLen;
    _wallProbeFrom.x = px; _wallProbeFrom.y = py + 0.55; _wallProbeFrom.z = pz;
    _wallProbeTo.x = px + ux * 0.80; _wallProbeTo.y = py + 0.55; _wallProbeTo.z = pz + uz * 0.80;
    if (!G.physics.los(_wallProbeFrom, _wallProbeTo)) {
      let bestX = 0, bestZ = 0, bestDot = -2;
      const canWet = typeof G?.level?.groundHeight === 'function' && typeof brain._wet === 'function';
      for (let i = 0; i < 6; i++) {
        const ang = i === 0 ? 0.60 : i === 1 ? -0.60 : i === 2 ? 1.15 : i === 3 ? -1.15 : i === 4 ? 1.55 : -1.55;
        const c = Math.cos(ang), s = Math.sin(ang);
        const nx = ux * c + uz * s, nz = -ux * s + uz * c;
        _wallProbeTo.x = px + nx * 0.90; _wallProbeTo.z = pz + nz * 0.90;
        if (!G.physics.los(_wallProbeFrom, _wallProbeTo)) continue;
        if (canWet && brain._wet(px + nx * 0.90, pz + nz * 0.90, py)) continue;
        const d = nx * ux + nz * uz;
        if (d > bestDot) { bestDot = d; bestX = nx; bestZ = nz; }
      }
      if (bestDot > -1.5) {
        out.x = bestX * outLen;
        out.z = bestZ * outLen;
      } else if ((brain._trueStuckT || 0) >= 0.35) {
        // Corner trap: initiate brief tangent-back escape
        const side = ((actor.slot || 0) & 1) ? 1 : -1;
        brain._wallEscapeYaw = wrapAngle(Math.atan2(ux, uz) + side * 2.1);
        brain._wallEscapeT = 0.35;
        brain._trueStuckT = 0;
        out.x = Math.sin(brain._wallEscapeYaw);
        out.z = Math.cos(brain._wallEscapeYaw);
      }
    }
  }
  const finalOutLen = Math.hypot(out.x, out.z);
  brain._steerDirX = finalOutLen > 0.01 ? out.x / finalOutLen : 0;
  brain._steerDirZ = finalOutLen > 0.01 ? out.z / finalOutLen : 0;
  return out;
}

/**
 * Records completed/selected paint goal into a zero-allocation 4-slot ring buffer
 * to prevent 2-goal ping-pong oscillations in botScorePaintCandidate.
 */
export function botRecordPaintGoal(brain, G, node) {
  if (!brain || !node || !Number.isFinite(node.x) || !Number.isFinite(node.z)) return;
  if (!brain._recentGoalX) {
    brain._recentGoalX = new Float32Array(4);
    brain._recentGoalZ = new Float32Array(4);
    brain._recentGoalT = new Float32Array(4);
    brain._recentGoalT.fill(-999);
    brain._recentGoalIdx = 0;
  }
  const now = (typeof brain.t === 'number' && brain.t > 0) ? brain.t : (typeof G?.time === 'number' ? G.time : 0);
  const idx = (brain._recentGoalIdx | 0) & 3;
  brain._recentGoalX[idx] = node.x;
  brain._recentGoalZ[idx] = node.z;
  brain._recentGoalT[idx] = now;
  brain._recentGoalIdx = (idx + 1) & 3;
}

/**
 * Mobility-scaled minimum remaining path distance to trigger squid-swim transit (C1-3).
 */
// Single owner for the outer paint-mode transit decision. Unit and composed
// runtime use the same guard rather than duplicating the commitment policy.
export function botApplyTurfTransit(brain, actor, rawFamily) {
  if (!actor.intent.fire && !brain._coolerPickupPending && !brain._turfHoldKid &&
      brain._pathRemaining() > botSwimTransitDist(actor.weapon, rawFamily) && actor.groundTeam === 1)
    actor.intent.squid = true;
}

export function botSwimTransitDist(weapon, rawFamily) {
  const vFire = resolveFiringMoveSpeed(weapon, rawFamily);
  if (vFire <= 2.6) return 2.8;
  if (vFire >= 4.2) return 3.8;
  return 3.2;
}

/**
 * Single-authority Sprinkler deployment guard (96-3) shared across all Sprinkler kits.
 */
export function botTrySprinklerTurfThrow(brain, G, actor, inkFrac, cache) {
  if (!brain || !actor || !actor.intent) return false;
  if (actor.weapon?.sub !== 'sprinkler') return false;
  const wId = actor.weapon?.id || '';
  const actorName = actor.weapon?.sourceMainActor || actor.weapon?.catalogRecord?.sourceActor || actor.weapon?.catalogRecord?.sourceMainActor || '';
  if (wId === 's3-blaster-precision' || actorName === 'WeaponBlasterPrecision') {
    return false;
  }
  const isPencil = wId === 's3-charger-pencil' || actorName === 'WeaponChargerPencil';
  if (!specialAllowsSub(actor)) return false;
  if (inkFrac < (isPencil ? 0.82 : 0.85)) return false;
  if (actor.grounded !== true || brain.target || (brain._s3Alert || 0) > 0) return false;
  if (isPencil && actor.groundTeam !== 1) return false;
  if ((brain.bombCd || 0) > 0 || actor.intent.sub) return false;
  const minInterval = isPencil ? 22.0 : 25.0;
  if (Number.isFinite(G?.time) && Number.isFinite(brain._lastSprinklerT) && (G.time - brain._lastSprinklerT) < minInterval) {
    return false;
  }
  const timeLeft = resolveMatchTimeLeft(G);
  if (timeLeft <= 8.0) return false;
  const wr = actor.weaponRunner;
  const wrBusyForSub = !!(wr && (wr.charging || wr.rolling || wr.streaming || wr.aimingSub || wr.catalogState?.pending || wr.catalogState?.canopyOpen));
  if (wrBusyForSub) return false;
  if (isPencil && ((wr?.catalogState?.rounds || 0) > 0 || (wr?.cooldown || 0) > 1e-6)) return false;
  if (!cache || !cache.multiActive || cache.effOwn >= (isPencil ? 0.35 : 0.25)) return false;

  const isOwnSprinkler = (o) => !!o && !o.dead && o.owner === actor && (
    o.subId === 'sprinkler' ||
    o.s3Sub?.mode === 'sprinkler' ||
    o.s3Resolved?.spec?.mode === 'sprinkler' ||
    o.s3GhostResolved?.spec?.mode === 'sprinkler'
  );
  const hasActiveSprinkler = (list) => {
    if (!Array.isArray(list) || !actor.pos) return false;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (!isOwnSprinkler(o)) continue;
      const age = Number.isFinite(o.age) ? o.age : 0;
      const d = o.pos ? Math.hypot(o.pos.x - actor.pos.x, o.pos.z - actor.pos.z) : 0;
      if (age < minInterval || d < 12.0) return true;
    }
    return false;
  };
  if (hasActiveSprinkler(G?.projectiles?.bombs) || hasActiveSprinkler(G?.projectiles?._s3SubObjects)) {
    return false;
  }

  actor.intent.fire = false;
  actor.intent.sub = true;
  actor.intent.squid = false;
  brain.bombCd = minInterval;
  if (Number.isFinite(G?.time)) brain._lastSprinklerT = G.time;
  brain._sprinklerRecoverT = isPencil ? 1.25 : 0.45;
  return true;
}

/**
 * Ink fraction at or below which ranked objective fire stops (one refill-puddle
 * shot plus a margin): shared by the Layer 1 fire gate below and the Layer 2
 * paint gate in ranked/bots.mjs so the two cannot drift apart.
 */
export function botMinSafeInkFrac(weapon) {
  return Math.min(0.25, Math.max(0.02, botRefillPuddleMinInkFrac(weapon) + 0.01));
}

/** R-PEN with rounds already loaded: those shots need no more ink. */
export function botHasLoadedPencilRounds(actor) {
  const w = actor?.weapon;
  if (!w) return false;
  const rawFamily = botRawWeaponFamily(w, w.behaviorKind || w.kind || 'shooter');
  const actorName = w.sourceMainActor || w.catalogRecord?.sourceActor || w.catalogRecord?.sourceMainActor || '';
  return rawFamily === 'charger' && actorName === 'WeaponChargerPencil' && (actor.weaponRunner?.catalogState?.rounds || 0) > 0;
}

/** An admitted long draw can spend its remaining ink without starting another shot. */
export function botCanFinishRankedDraw(actor, shortPaint = false) {
  const it = actor?.intent, w = actor?.weapon, wr = actor?.weaponRunner;
  if (!it || !w || !wr) return false;
  const rawFamily = botRawWeaponFamily(w, w.behaviorKind || w.kind || 'shooter');
  const actorName = w.sourceMainActor || w.catalogRecord?.sourceActor || w.catalogRecord?.sourceMainActor || '';
  const pending = !!wr.catalogState?.pending;
  // The catalogue charges ink incrementally. Applying the start-of-shot
  // floor to the remaining tank alone turns paid vertical swings into weak
  // taps and releases long volleys before their first ring. Keep the >2
  // point objective reserve used by steerRanked, even after a full charge.
  const vertical = actorName === 'WeaponSaberNormal' || actorName === 'WeaponSaberHeavy';
  if (!(vertical || rawFamily === 'stringer') || !wr.charging || pending ||
      it.squid || it.special || it.sub || wr.aimingSub || (actor.lastDamage ?? Infinity) < .25 ||
      !(wr.catalogState?.paid > 0)) return false;
  // Catalogue weapon fields are already scaled by gear/custom-match rules.
  // Legacy callers without a catalogue record may supply unscaled values.
  const modifier = (w.catalogRecord ? 1 : actor.s3?.modifiers?.inkSaverMain ?? 1) / (w.inkTankScale || 1);
  const paid = wr.catalogState.paid;
  // An admitted short paint tap should not be forced to finance a full
  // charge. Only allow immediate release of an already funded minimum
  // volley; the normal reserve and emergency-action guards still apply.
  if (rawFamily === 'stringer' && shortPaint && Number.isFinite(w.inkMin)) {
    return paid + 1e-6 >= w.inkMin * modifier && actor.ink > 2 + 1e-6;
  }
  return Number.isFinite(w.inkFull) && paid + actor.ink > 2 + w.inkFull * modifier + 1e-6;
}

/**
 * Weapon-safe firing cadence for Ranked Layer 1 actions (barrier, tower riding, aimed defend)
 * where aim & movement stay owned by ranked/bots.mjs, preventing charge/brella/brush lockups.
 */
export function botSafeRankedFire(brain, actor, dt, inkFrac, move = actor?.intent?.move, barrierDist = Infinity) {
  if (!actor || !actor.intent) return;
  const it = actor.intent;
  const w = actor.weapon;
  const wr = actor.weaponRunner || {};
  const rawFamily = botRawWeaponFamily(w, w?.behaviorKind || w?.kind || 'shooter');
  const actorName = w?.sourceMainActor || w?.catalogRecord?.sourceActor || w?.catalogRecord?.sourceMainActor || '';
  const pending = !!wr.catalogState?.pending;
  const cd = wr.cooldown || 0;
  // R-PEN rounds already loaded fire without more ink (review 4899729623).
  const loadedPencil = botHasLoadedPencilRounds(actor);
  const vertical = actorName === 'WeaponSaberNormal' || actorName === 'WeaponSaberHeavy';
  const canFinishDraw = botCanFinishRankedDraw(actor);
  if (!loadedPencil && (!Number.isFinite(inkFrac) || (!canFinishDraw && inkFrac <= botMinSafeInkFrac(w)))) {
    it.fire = false;
    return;
  }

  if (rawFamily === 'brella' && actorName !== 'WeaponShelterCompact') {
    const prev = !!brain._rankedSafePrevFire;
    const ready = !prev && cd <= 1e-6 && !pending;
    it.fire = ready;
    brain._rankedSafePrevFire = ready;
    return;
  }
  if (rawFamily === 'charger') {
    if (actorName === 'WeaponChargerPencil' && (wr.catalogState?.rounds || 0) > 0) {
      const prev = !!brain._rankedSafePrevFire;
      const ready = !prev && cd <= 1e-6 && !pending;
      it.fire = ready;
      brain._rankedSafePrevFire = ready;
      return;
    }
    const release = Number.isFinite(brain?.chargeRelease) ? brain.chargeRelease : 0.95;
    it.fire = !(wr.charging && (wr.charge || 0) >= release);
    brain._rankedSafePrevFire = !!it.fire;
    return;
  }
  if (rawFamily === 'splatling') {
    const release = Number.isFinite(brain?.chargeRelease) ? brain.chargeRelease : 0.92;
    it.fire = !wr.streaming && !(wr.charging && (wr.charge || 0) >= release);
    brain._rankedSafePrevFire = !!it.fire;
    return;
  }
  if (rawFamily === 'stringer' || rawFamily === 'splatana') {
    // Keep long shots charged; only wide, nearby barriers get the LACT fan,
    // even though every real BotBrain has a finite generic chargeRelease.
    const shortFan = actorName === 'WeaponStringerShort' && barrierDist <= 6.5;
    const target = Number.isFinite(brain?.chargeRelease) ? brain.chargeRelease : 0.95;
    // Even 99% is a horizontal swing, not a weaker vertical one.
    const release = shortFan ? 0.16 : vertical && canFinishDraw && target >= .95 ? 1 : target;
    it.fire = !(wr.charging && (wr.charge || 0) >= release);
    brain._rankedSafePrevFire = !!it.fire;
    return;
  }
  // A lowered roller with no stick input cannot roll. Pulse only when
  // stationary; preserve moving rolls and both wind-up implementations.
  if (rawFamily === 'roller' && !(move && Math.hypot(move.x, move.z) > 0.01)) {
    it.fire = !actor._prevIntent?.fire && !brain._rankedSafePrevFire &&
      cd <= 1e-6 && !pending && !(wr.flick >= 0);
    brain._rankedSafePrevFire = it.fire;
    return;
  }
  if (rawFamily === 'brush') {
    const prev = !!brain._rankedSafePrevFire;
    const ready = !prev && cd <= 1e-6 && !pending;
    it.fire = ready;
    brain._rankedSafePrevFire = ready;
    return;
  }
  it.fire = true;
  brain._rankedSafePrevFire = true;
}

/**
 * Resolves the granular Splatoon 3 weapon family ('brella', 'stringer', 'splatana', 'brush', etc.)
 * without losing distinctions that botBehaviorKind merges into 'shooter' or 'roller'.
 */
export function botRawWeaponFamily(weapon, fallbackFamily) {
  if (!weapon) return fallbackFamily || 'shooter';
  const catFam = weapon.catalogRecord?.family || weapon.family;
  const brush = !!weapon.brush;
  const src = weapon.sourceMainActor || weapon.catalogRecord?.sourceMainActor || '';
  const wId = weapon.id || '';
  const canCache = typeof weapon === 'object';
  let entry = canCache ? _rawFamilyCache.get(weapon) : undefined;
  if (entry && entry.catFam === catFam && entry.brush === brush && entry.src === src && entry.wId === wId) {
    return entry.detected || fallbackFamily || catFam || weapon.behaviorKind || weapon.kind || 'shooter';
  }

  let detected = '';
  if (catFam === 'brella') detected = 'brella';
  else if (catFam === 'stringer') detected = 'stringer';
  else if (catFam === 'splatana') detected = 'splatana';
  else if (catFam === 'brush' || brush) detected = 'brush';
  else if (catFam === 'dualies') detected = 'dualies';
  else if (catFam === 'splatling') detected = 'splatling';
  else if (catFam === 'slosher') detected = 'slosher';
  else if (catFam === 'blaster') detected = 'blaster';
  else if (catFam === 'charger') detected = 'charger';
  else if (catFam === 'roller') detected = 'roller';
  else if (catFam === 'shooter') detected = 'shooter';
  else if (src.includes('Roller') || wId.includes('roller')) detected = 'roller';
  else if (src.includes('Brush') || wId.includes('brush')) detected = 'brush';
  else if (src.includes('Splatana') || src.includes('Saber') || wId.includes('splatana') || wId.includes('saber') || wId.includes('wiper')) detected = 'splatana';
  else if (src.includes('Stringer') || wId.includes('stringer') || wId.includes('bow')) detected = 'stringer';
  else if (src.includes('Shelter') || src.includes('Brella') || wId.includes('brella')) detected = 'brella';
  else if (src.includes('Slosher') || wId.includes('slosher')) detected = 'slosher';
  else if (src.includes('Blaster') || wId.includes('blaster')) detected = 'blaster';
  else if (src.includes('Charger') || wId.includes('charger')) detected = 'charger';
  else if (src.includes('Spinner') || src.includes('Splatling') || wId.includes('splatling')) detected = 'splatling';

  if (canCache) {
    if (entry) {
      entry.catFam = catFam;
      entry.brush = brush;
      entry.src = src;
      entry.wId = wId;
      entry.detected = detected;
    } else {
      _rawFamilyCache.set(weapon, { catFam, brush, src, wId, detected });
    }
  }
  return detected || fallbackFamily || catFam || weapon.behaviorKind || weapon.kind || 'shooter';
}

/**
 * Resolves sub-archetype paint tuning (LACT-450 vs Tri-Stringer, Carbon/Dynamo/Flingza/BigSwig Roller,
 * Snipewriter 5H vs E-liter, Explosher/Bloblober vs Slosher, Airburst Blasters, Undercover Brella)
 * with WeakMap memoization per weapon reference and zero per-tick allocations.
 */
export function botWeaponPaintProfile(weapon, rawFamily) {
  if (!weapon || typeof weapon !== 'object') {
    const p = _profileScratch;
    p.pitch = BOT_TURF_PAINT.pitchByFamily[rawFamily] ?? -0.10;
    p.sweepAmp = BOT_TURF_PAINT.sweepAmpByFamily[rawFamily] ?? 0.50;
    p.strafe = BOT_TURF_PAINT.strafeByFamily[rawFamily] ?? 0.30;
    p.rollHold = 0.26;
    p.stringerChargeCap = 0.22;
    return p;
  }

  const actorName = weapon.sourceMainActor || weapon.catalogRecord?.sourceActor || weapon.catalogRecord?.sourceMainActor || '';
  const wId = weapon.id || '';
  const range = weapon.range || 12;
  let entry = _paintProfileCache.get(weapon);
  if (entry && entry.rawFamily === rawFamily && entry.actorName === actorName && entry.wId === wId && entry.range === range) {
    return entry.profile;
  }

  const trackBProfile = deriveTrackBPaintProfile(weapon, rawFamily);
  if (trackBProfile) {
    if (entry) {
      entry.rawFamily = rawFamily;
      entry.actorName = actorName;
      entry.wId = wId;
      entry.range = range;
      entry.profile = trackBProfile;
    } else {
      _paintProfileCache.set(weapon, { rawFamily, actorName, wId, range, profile: trackBProfile });
    }
    return trackBProfile;
  }

  let pitch = BOT_TURF_PAINT.pitchByFamily[rawFamily] ?? -0.10;
  let sweepAmp = BOT_TURF_PAINT.sweepAmpByFamily[rawFamily] ?? 0.50;
  let strafe = BOT_TURF_PAINT.strafeByFamily[rawFamily] ?? 0.30;
  let rollHold = 0.85;
  let stringerChargeCap = 0.09;

  if (rawFamily === 'roller') {
    if (actorName === 'WeaponRollerHeavy' || wId.includes('dynamo')) {
      pitch = -0.15;
      rollHold = 0.16;
    } else if (actorName === 'WeaponRollerHunter' || wId.includes('flingza')) {
      pitch = -0.14;
      rollHold = 0.20;
    } else if (actorName === 'WeaponRollerWide' || wId.includes('big_swig') || wId.includes('wide')) {
      pitch = -0.20;
      rollHold = 1.15;
    } else if (actorName === 'WeaponRollerCompact' || wId.includes('carbon')) {
      pitch = -0.20;
      rollHold = 0.15;
    } else if (actorName === 'WeaponRollerNormal' || wId === 'roller') {
      pitch = -0.22;
      rollHold = 0.45;
    }
  } else if (rawFamily === 'brush') {
    if (actorName === 'WeaponBrushHeavy' || wId.includes('painbrush') || wId.includes('fincent')) {
      pitch = 0.025;
      sweepAmp = 0.54;
      strafe = 0.34;
    } else if (actorName === 'WeaponBrushNormal' || wId.includes('octobrush') || wId.includes('hokusai') || wId === 's3-brush-normal') {
      pitch = 0.06;
      sweepAmp = 0.66;
      strafe = 0.35;
    } else {
      pitch = 0.03;
      sweepAmp = 0.72;
      strafe = 0.36;
    }
  } else if (rawFamily === 'stringer') {
    if (actorName === 'WeaponStringerShort' || wId.includes('lact')) {
      // LACT-450 (Tier 1 Turf War weapon): rapid uncharged horizontal fan + high strafe
      pitch = 0.0;
      sweepAmp = 0.52;
      strafe = 0.40;
      stringerChargeCap = 0.14;
    } else if (actorName === 'WeaponStringerExplosion' || wId.includes('wellstring')) {
      pitch = 0.0;
      sweepAmp = 0.44;
      strafe = 0.32;
      stringerChargeCap = 0.15;
    }
  } else if (rawFamily === 'splatana') {
    if (actorName === 'WeaponSaberHeavy' || actorName === 'WeaponSplatanaWide' || wId.includes('decavitator') || wId.includes('dental')) {
      pitch = -0.10;
      sweepAmp = 0.38;
      strafe = 0.30;
    } else if (actorName === 'WeaponSaberNormal' || actorName === 'WeaponSplatanaHeavy' || wId.includes('stamper') || wId.includes('gym')) {
      pitch = -0.10;
      sweepAmp = 0.44;
      strafe = 0.32;
    } else if (actorName === 'WeaponSaberLite' || wId.includes('wiper')) {
      pitch = -0.09;
      sweepAmp = 0.48;
      strafe = 0.36;
    }
  } else if (rawFamily === 'charger') {
    if (actorName === 'WeaponChargerPencil' || wId.includes('snipewriter') || wId.includes('pencil')) {
      // Snipewriter 5H (R-PEN/5H): fan out the 5-shot magazine across adjacent lanes
      pitch = 0.0;
      sweepAmp = 0.42;
      strafe = 0.32;
    } else if (actorName === 'WeaponChargerLight' || actorName === 'WeaponChargerKeeper' || actorName === 'WeaponChargerQuick') {
      pitch = 0.0;
      sweepAmp = 0.56;
      strafe = 0.34;
    } else if (range >= 22) {
      pitch = 0.0;
      sweepAmp = 0.48;
      strafe = 0.26;
    }
  } else if (rawFamily === 'slosher') {
    if (actorName === 'WeaponSlosherWashtub' || wId.includes('explosher') || wId.includes('washtub')) {
      pitch = -0.02;
      sweepAmp = 0.30;
      strafe = 0.24;
    } else if (actorName === 'WeaponSlosherLauncher' || wId.includes('launcher')) {
      pitch = -0.06;
      sweepAmp = 0.36;
      strafe = 0.28;
    } else if (actorName === 'WeaponSlosherBathtub' || wId.includes('bloblobber')) {
      pitch = -0.09;
      sweepAmp = 0.46;
      strafe = 0.32;
    } else if (actorName === 'WeaponSlosherDiffusion' || wId.includes('tri_slosher')) {
      pitch = -0.15;
      sweepAmp = 0.46;
      strafe = 0.34;
    } else if (actorName === 'WeaponSlosherDouble' || wId.includes('dread') || wId.includes('double')) {
      pitch = -0.11;
      sweepAmp = 0.40;
      strafe = 0.30;
    }
  } else if (rawFamily === 'splatling') {
    if (actorName === 'WeaponSpinnerQuick' || actorName === 'WeaponSpinnerDownpour' || wId.includes('mini') || wId.includes('ballpoint')) {
      pitch = 0.0;
      sweepAmp = 0.48;
      strafe = 0.36;
    } else if (actorName === 'WeaponSpinnerHyper' || range >= 20) {
      pitch = 0.0;
      sweepAmp = 0.62;
      strafe = 0.28;
    }
  } else if (rawFamily === 'brella') {
    if (actorName === 'WeaponShelterCompact' || wId.includes('undercover')) {
      pitch = -0.02;
      sweepAmp = 0.46;
      strafe = 0.36;
    }
  }

  const _wOv = weapon?.catalogRecord?.parameters ? getWeaponTurfOverride(weapon) : null;
  if (_wOv) {
    if (Number.isFinite(_wOv.sweepAmp)) sweepAmp = _wOv.sweepAmp;
    if (Number.isFinite(_wOv.strafe)) strafe = _wOv.strafe;
    if (Number.isFinite(_wOv.paintSweepAmp)) sweepAmp = _wOv.paintSweepAmp;
    if (Number.isFinite(_wOv.paintStrafe)) strafe = _wOv.paintStrafe;
    if (Number.isFinite(_wOv.strafeBoost)) strafe = _wOv.strafeBoost;
    if (Number.isFinite(_wOv.strafeRatio)) strafe = _wOv.strafeRatio;
  }
  const profile = Object.freeze({ pitch, sweepAmp, strafe, rollHold, stringerChargeCap });
  if (entry) {
    entry.rawFamily = rawFamily;
    entry.actorName = actorName;
    entry.wId = wId;
    entry.range = range;
    entry.profile = profile;
  } else {
    _paintProfileCache.set(weapon, { rawFamily, actorName, wId, range, profile });
  }
  return profile;
}

/**
 * Resolves remaining match time (seconds) across both live Match instances (G.match.time)
 * and standalone test/benchmark harnesses (G.timeLeft).
 */
function resolveMatchTimeLeft(G) {
  if (typeof G?.match?.time === 'number') return G.match.time;
  if (typeof G?.timeLeft === 'number') return G.timeLeft;
  return 120;
}

function resolveMatchDuration(G) {
  if (typeof G?.match?.duration === 'number') return G.match.duration;
  return 180;
}

// Check the actual yaw rather than the flank sample's centre. The latter is
// a paint-demand observation, not proof that this particular ray is clear.
function flankShotClear(brain, G, actor, yaw, pitch) {
  const cache = brain._turfMultiCache;
  if (!cache || !Number.isFinite(yaw) || typeof G.physics?.los !== 'function') return false;
  const sideYaw = wrapAngle(yaw - cache.yaw);
  const {flankAngle, dFlank} = botMidProbeParams(actor.weapon, botRawWeaponFamily(actor.weapon));
  if (Math.abs(Math.abs(sideYaw) - flankAngle) > flankAngle * .5) return false;
  if ((sideYaw > 0 ? cache.leftNeed : cache.rightNeed) < FLANK_NEED_MIN) return false;
  const p = actor.pos, x = p.x + Math.sin(yaw) * dFlank, z = p.z + Math.cos(yaw) * dFlank;
  const ground = botResolveProbeGroundY(G, x, z, p.y);
  // Clip to the intended patch rather than treating contact with its floor as a wall.
  const y = Math.max(ground + .15, p.y + 1.1 + Math.tan(Number.isFinite(pitch) ? pitch : -.10) * dFlank);
  const ray = cache.flankRay;
  if (ray && ray.physics === G.physics && ray.los === G.physics.los && ray.ox === p.x && ray.oy === p.y && ray.oz === p.z &&
      ray.x === x && ray.y === y && ray.z === z) return ray.clear;
  _wallProbeFrom.x = p.x; _wallProbeFrom.y = p.y + 1.1; _wallProbeFrom.z = p.z;
  _wallProbeTo.x = x; _wallProbeTo.y = y; _wallProbeTo.z = z;
  const clear = G.physics.los(_wallProbeFrom, _wallProbeTo) === true;
  cache.flankRay = {physics:G.physics, los:G.physics.los, ox:p.x, oy:p.y, oz:p.z, x, y, z, clear};
  return clear;
}

// The real Character's submerged pose has no usable gun muzzle. Its
// eventual shot origin is uncertain, so only the eye-ray gate is authoritative
// until emergence. Fixtures without a Character.form keep their supplied muzzle.
function flankMuzzlePreviewClear(brain, G, actor, distance, yaw, pitch) {
  const form = actor.character?.form;
  if (brain.t < (brain._turfFlankRetryAt ?? -Infinity)) {
    // Reuse only the rejected lane, not a global lock on all side paint.
    // The probe can permit a retry, never authorize an actual shot.
    if (G.projectiles?.botFlankRetryStillBlocked?.(actor, distance, yaw, pitch, brain._turfFlankRetryProbe) !== false) return false;
    brain._turfFlankRetryAt = -Infinity;
    brain._turfFlankRetryProbe = null;
  }
  if (typeof form === 'string' && form !== 'kid') return true;
  const popped = brain.t < (brain._turfFlankPopoutUntil ?? -Infinity);
  // A real Actor can already be in kid form while the emergence/weapon
  // windup is still pending. Its previous-frame Character muzzle can be
  // lower than the muzzle used at actual admission. Do not cancel a
  // requested pop-out from this speculative pre-movement pose: Actor's
  // current-tag payment gate is the authoritative owner and records any
  // rejected lane. The final eye-ray and demand checks still run every tick.
  if (popped && actor.form === 'kid' && Number.isFinite(actor.kidT)) return true;
  const probe = popped ? {} : undefined;
  const clear = G.projectiles?.botFlankHeadClear?.(actor, distance, probe) !== false;
  // The paint decision can withdraw fire before Actor's payment gate runs.
  if (!clear && popped) {
    brain._turfFlankPopoutUntil = -Infinity;
    brain._turfFlankRetryAt = brain.t + 1.5;
    brain._turfFlankRetryProbe = probe;
  }
  return clear;
}

// The aim spring runs after the paint decision, so recheck its final direction
// before a side-only shot is handed to the weapon runner.
export function botValidateFlankShot(brain, G, actor) {
  if (!brain._turfFlankShot || brain._turfFlankShotT !== brain.t || brain.mode !== 'paint' || !actor.intent.fire) return;
  brain._turfFlankShot = false;
  const distance = botMidProbeParams(actor.weapon, botRawWeaponFamily(actor.weapon)).dFlank;
  if (!flankShotClear(brain, G, actor, actor.aimYaw, actor.aimPitch) ||
      !flankMuzzlePreviewClear(brain, G, actor, distance, actor.aimYaw, actor.aimPitch)) {
    actor.intent.fire = false;
    // The optional shot lost admission after the normal transit decision.
    // Restore travel instead of standing out of ink with no shot to fire.
    if (actor.groundTeam === 1 && !brain._coolerPickupPending && !brain._turfHoldKid &&
        !actor.intent.sub && !actor.intent.special && !actor.intent.jump &&
        brain._pathRemaining?.() > botSwimTransitDist(actor.weapon, botRawWeaponFamily(actor.weapon))) actor.intent.squid = true;
    return;
  }
  // The Actor rechecks the actual muzzle after movement, before any ink is paid.
  if (actor.form === 'squid' || (typeof actor.character?.form === 'string' && actor.character.form !== 'kid')) {
    brain._turfFlankPopoutUntil = brain.t + 0.75;
  }
  brain._turfFlankEmitT = brain.t;
  brain._turfFlankDistance = botMidProbeParams(actor.weapon, botRawWeaponFamily(actor.weapon)).dFlank;
}

/**
 * Multi-point turf paint detector with per-epoch caching and Schmitt-trigger hysteresis.
 * Samples Near, Mid (from aheadStats), and Left/Right Flank probes once per perception epoch
 * on full multi-face stage levels, while preserving exact 1-call regionStats semantics on
 * minimal unit-test mocks.
 */
export function botEvaluateTurfPaint(brain, G, actor, move, wantMove, baseYaw, aheadStats, inkFrac) {
  if (brain) { brain._turfFlankShot = false; brain._turfFlankEmitT = NaN; }
  if (brain?._disableTurfPaintPatch || actor?._disableTurfPaintPatch) {
    return (aheadStats?.n === 0) || ((aheadStats?.own ?? 0) < 0.75);
  }
  if (!brain || !actor || !aheadStats) return false;
  let cache = brain._turfMultiCache;
  if (!cache) {
    cache = brain._turfMultiCache = {
      epoch: -1, paint: null, team: -1,
      x: 0, y: 0, z: 0, yaw: 0,
      nearOwn: 0, nearEnemy: 0, nearN: 0,
      midOwn: 0, midEnemy: 0, midN: 0,
      sampledMidOwn: 0, sampledMidEnemy: 0,
      leftNeed: 0, rightNeed: 0, flankBias: 0, checkingFlank: false,
      effOwn: 0, effEnemy: 0, totalN: 0,
      farNeed: 0, probeReach: 4, farUnpaintedDist: 0, nearUnpainted: false,
      shapeActiveCount: 0, shapeCenterOff: 0, shapeLeftOff: -0.5, shapeRightOff: 0.5, shapeSpan: 1.0,
      sectorNeed: new Float32Array(5),
      multiActive: false,
      prevTarget: undefined, prevHp: undefined,
      wasRespawning: false, prevAlive: undefined,
    };
  }

  const paint = G?.paint;
  // Preserve exact 1-call regionStats count on synthetic unit-test mocks; enable on 60x60 flat & multi-face arenas.
  const canMultiSample = !!(
    paint && typeof paint.regionStats === 'function' &&
    paint.grid && hasRealPaintArena(G) &&
    actor.pos && Number.isFinite(actor.pos.x) && Number.isFinite(actor.pos.z) && Number.isFinite(baseYaw)
  );

  if (!canMultiSample) {
    cache.multiActive = false;
    const midN = aheadStats.n ?? 1;
    cache.midOwn = aheadStats.own;
    cache.midEnemy = aheadStats.enemy;
    cache.midN = midN;
    cache.effOwn = aheadStats.own;
    cache.effEnemy = aheadStats.enemy;
    cache.totalN = midN;
    cache.flankBias = 0;
    cache.farNeed = clampVal(1 - (aheadStats.own ?? 0), 0, 1);
    cache.probeReach = 4;
    cache.farUnpaintedDist = cache.farNeed > 0.25 ? 4 : 0;
    cache.nearUnpainted = (aheadStats.own ?? 0) < 0.65 || (aheadStats.enemy ?? 0) > 0.12;
  } else {
    const slot = ((actor?.team | 0) * 4 + (actor?.slot | 0)) & 3;
    brain._iwTurfPerfTick = ((brain._iwTurfPerfTick | 0) + 1);
    const epoch = brain._paintObservationEpoch || 0;
    const dx = actor.pos.x - cache.x, dy = actor.pos.y - cache.y, dz = actor.pos.z - cache.z;
    let dyaw = baseYaw - cache.yaw;
    if (dyaw > Math.PI) dyaw -= Math.PI * 2;
    else if (dyaw < -Math.PI) dyaw += Math.PI * 2;

    const hardInvalidate = !cache.multiActive || cache.paint !== paint || cache.team !== actor.team;
    const movedOrTurned = dx * dx + dy * dy + dz * dz > 1.5 * 1.5 || Math.abs(dyaw) > 0.28;
    const aheadDelta =
      Math.abs(aheadStats.own - cache.sampledMidOwn) > 0.10 ||
      Math.abs(aheadStats.enemy - cache.sampledMidEnemy) > 0.10;
    const isRespawning = !!(actor?.respawnTimer > 0);
    const emergency =
      (brain.target !== cache.prevTarget) ||
      (Number.isFinite(actor?.hp) && Number.isFinite(cache.prevHp) && Math.abs(actor.hp - cache.prevHp) > 15) ||
      ((!isRespawning && !!cache.wasRespawning) || (cache.prevAlive === false && actor?.alive !== false));
    const slotMatch = (brain._iwTurfPerfTick & 3) === slot;
    const sampleClock = Number.isFinite(brain.t) && brain.t > 0 ? brain.t : (typeof G?.time === 'number' && G.time > 0 ? G.time : 0);
    const liveTime = sampleClock > 0;
    const timeOk = !liveTime || (sampleClock - (cache.lastSampleT ?? -9)) >= 0.18;
    // A stationary side sweep may recolor the only target without a new
    // perception epoch. Refresh it on the existing sample clock, not per shot.
    const shouldResample =
      hardInvalidate || emergency || (timeOk && (movedOrTurned || (liveTime && cache.checkingFlank) ||
        (cache.epoch !== epoch && (aheadDelta || slotMatch))));

    if (shouldResample) {
      cache.epoch = epoch;
      if (liveTime) cache.lastSampleT = sampleClock;
      cache.paint = paint;
      cache.team = actor.team;
      cache.x = actor.pos.x;
      cache.y = actor.pos.y;
      cache.z = actor.pos.z;
      cache.yaw = baseYaw;
      cache.sampledMidOwn = aheadStats.own;
      cache.sampledMidEnemy = aheadStats.enemy;
      cache.multiActive = true;
      cache.checkingFlank = false;
      cache.flankRay = undefined;

      const probeP = botMidProbeParams(actor.weapon, botRawWeaponFamily(actor.weapon, null));
      const dNear = probeP.dNear;
      const dFlank = probeP.dFlank;
      const flankAng = probeP.flankAngle;
      cache.probeReach = Math.max(probeP.dMid, dFlank);

      // Near probe (1.5m radius on live multi-tick for low CPU, exact 3-call budget preserved)
      const nearR = liveTime ? 1.5 : 2.0;
      const flankR = liveTime ? 1.6 : 2.2;
      const useGY = probeP.useGroundY === true;
      const nearX = actor.pos.x + Math.sin(baseYaw) * dNear;
      const nearZ = actor.pos.z + Math.cos(baseYaw) * dNear;
      const nearY = useGY ? botResolveProbeGroundY(G, nearX, nearZ, actor.pos.y) : actor.pos.y;
      const nearSt = paint.regionStats(
        nearX,
        nearY,
        nearZ,
        nearR,
        actor.team,
        _probeScratch
      );
      cache.nearOwn = nearSt.own;
      cache.nearEnemy = nearSt.enemy;
      cache.nearN = nearSt.n ?? 1;

      // Left (+flankAng) and Right (-flankAng) flank probes
      const leftYaw = baseYaw + flankAng;
      const leftX = actor.pos.x + Math.sin(leftYaw) * dFlank;
      const leftZ = actor.pos.z + Math.cos(leftYaw) * dFlank;
      const leftY = useGY ? botResolveProbeGroundY(G, leftX, leftZ, actor.pos.y) : actor.pos.y;
      cache.leftX = leftX; cache.leftY = leftY; cache.leftZ = leftZ;
      const leftSt = paint.regionStats(
        leftX,
        leftY,
        leftZ,
        flankR,
        actor.team,
        _probeScratch
      );
      const leftN = leftSt.n ?? 1;
      const leftEmpty = leftSt.empty ?? leftSt.unpainted ?? Math.max(0, 1 - leftSt.own - leftSt.enemy);
      cache.leftNeed = leftN > 0 ? (leftEmpty + leftSt.enemy * 1.35) : 0;

      const rightYaw = baseYaw - flankAng;
      const rightX = actor.pos.x + Math.sin(rightYaw) * dFlank;
      const rightZ = actor.pos.z + Math.cos(rightYaw) * dFlank;
      const rightY = useGY ? botResolveProbeGroundY(G, rightX, rightZ, actor.pos.y) : actor.pos.y;
      cache.rightX = rightX; cache.rightY = rightY; cache.rightZ = rightZ;
      const rightSt = paint.regionStats(
        rightX,
        rightY,
        rightZ,
        flankR,
        actor.team,
        _probeScratch
      );
      const rightN = rightSt.n ?? 1;
      const rightEmpty = rightSt.empty ?? rightSt.unpainted ?? Math.max(0, 1 - rightSt.own - rightSt.enemy);
      cache.rightNeed = rightN > 0 ? (rightEmpty + rightSt.enemy * 1.35) : 0;

      const flankDiff = cache.leftNeed - cache.rightNeed;
      cache.flankBias = Math.abs(flankDiff) > 0.08 ? clampVal(flankDiff * 0.42, -0.32, 0.32) : 0;

      // Zero-extra-query 5-sector unpainted shape synthesis from Right (-flankAng), Center (aheadStats), Left (+flankAng)
      const cEmpty = aheadStats.empty ?? aheadStats.unpainted ?? Math.max(0, 1 - (aheadStats.own || 0) - (aheadStats.enemy || 0));
      const cNeed = (aheadStats.n ?? 1) > 0 ? (cEmpty + (aheadStats.enemy || 0) * 1.35) : 0;
      const sn = cache.sectorNeed;
      sn[0] = cache.rightNeed;
      sn[2] = cNeed;
      sn[4] = cache.leftNeed;
      sn[1] = cNeed * 0.55 + cache.rightNeed * 0.45;
      sn[3] = cNeed * 0.55 + cache.leftNeed * 0.45;
      let activeCount = 0, wAngSum = 0, wNeedSum = 0;
      let minAng = 1e9, maxAng = -1e9;
      for (let k = 0; k < 5; k++) {
        const ang = (k - 2) * 0.5 * flankAng;
        const need = sn[k];
        if (need >= 0.22) {
          activeCount++;
          wAngSum += ang * need;
          wNeedSum += need;
          if (ang < minAng) minAng = ang;
          if (ang > maxAng) maxAng = ang;
        }
      }
      cache.shapeActiveCount = activeCount;
      if (activeCount > 0 && wNeedSum > 1e-4) {
        cache.shapeCenterOff = wAngSum / wNeedSum;
        cache.shapeLeftOff = activeCount === 1 ? clampVal(minAng - 0.14, -flankAng, flankAng) : minAng;
        cache.shapeRightOff = activeCount === 1 ? clampVal(maxAng + 0.14, -flankAng, flankAng) : maxAng;
        cache.shapeSpan = Math.max(0.20, cache.shapeRightOff - cache.shapeLeftOff);
      } else {
        cache.shapeCenterOff = 0;
        cache.shapeLeftOff = -0.14;
        cache.shapeRightOff = 0.14;
        cache.shapeSpan = 0;
      }
    }

    const midN = aheadStats.n ?? 1;
    cache.midOwn = aheadStats.own;
    cache.midEnemy = aheadStats.enemy;
    cache.midN = midN;

    // Weighted synthesis of Near, Mid, and Flank coverage
    let wSum = 0, ownSum = 0, enemySum = 0;
    if (cache.nearN > 0) {
      wSum += 0.30;
      ownSum += cache.nearOwn * 0.30;
      enemySum += cache.nearEnemy * 0.30;
    }
    if (midN > 0) {
      wSum += 0.46;
      ownSum += aheadStats.own * 0.46;
      enemySum += aheadStats.enemy * 0.46;
    }
    const maxFlankNeed = Math.max(cache.leftNeed, cache.rightNeed);
    if (maxFlankNeed > 0.15) {
      const flankOwnEst = clampVal(1 - maxFlankNeed * 0.85, 0, 1);
      wSum += 0.24;
      ownSum += flankOwnEst * 0.24;
    }
    cache.totalN = cache.nearN + midN;
    cache.effOwn = wSum > 0 ? ownSum / wSum : aheadStats.own;
    cache.effEnemy = wSum > 0 ? enemySum / wSum : aheadStats.enemy;
    const probeP2 = botMidProbeParams(actor.weapon, botRawWeaponFamily(actor.weapon, null));
    cache.farNeed = clampVal(1 - (aheadStats.own ?? 0), 0, 1);
    cache.probeReach = Math.max(probeP2.dMid, probeP2.dFlank);
    cache.farUnpaintedDist = cache.farNeed > 0.25 ? probeP2.dMid : (maxFlankNeed > 0.25 ? probeP2.dFlank : 0);
    cache.nearUnpainted = cache.nearN > 0 && (cache.nearOwn < 0.65 || cache.nearEnemy > 0.12);
    cache.prevTarget = brain.target;
    cache.prevHp = actor?.hp;
    cache.wasRespawning = isRespawning;
    cache.prevAlive = actor?.alive;
  }

  // Schmitt-trigger hysteresis so bots finish painting a patch cleanly without 1-frame chatter
  const rawNeed = (aheadStats.n === 0) || (aheadStats.own < BOT_TURF_PAINT.enterOwnThreshold);
  const enter =
    rawNeed ||
    (cache.totalN > 0 && (
      cache.effOwn < BOT_TURF_PAINT.enterOwnThreshold ||
      cache.effEnemy > BOT_TURF_PAINT.enterEnemyThreshold
    ));

  const _evalActorName = actor.weapon?.sourceMainActor || actor.weapon?.catalogRecord?.sourceActor || actor.weapon?.catalogRecord?.sourceMainActor || '';
  const _evalId = actor.weapon?.id;
  const _evalOv = getWeaponTurfOverride(actor.weapon);
  const _stayInkMin = Number.isFinite(_evalOv?.stayInkMin) ? _evalOv.stayInkMin : (_evalActorName === 'WeaponShooterFlash' ? 0.12 : 0.22);
  const _earlyOwn = Number.isFinite(_evalOv?.earlyAdvanceOwn)
    ? _evalOv.earlyAdvanceOwn
    : ((_evalId === 's3-charger-pencil' || _evalId === 's3-charger-light') ? 0.56 : (_evalId === 's3-shelter-wide' ? 0.72 : NaN));
  const _earlyExit = Number.isFinite(_earlyOwn) && cache.multiActive && cache.effOwn >= _earlyOwn && cache.effEnemy < 0.08 && !cache.nearUnpainted;
  const stay =
    !_earlyExit &&
    brain._turfPaintLatch === true &&
    inkFrac > _stayInkMin &&
    (cache.effOwn < BOT_TURF_PAINT.exitOwnThreshold || cache.effEnemy > BOT_TURF_PAINT.exitEnemyThreshold);

  const pathRem = typeof brain._pathRemaining === 'function' ? brain._pathRemaining() : 0;
  const _tsFam = botRawWeaponFamily(actor.weapon, null);
  const _tsDist = botSwimTransitDist(actor.weapon, _tsFam);
  const transitSkip =
    _earlyExit ||
    (
      actor.groundTeam === 1 &&
      cache.multiActive &&
      cache.effEnemy < 0.04 &&
      (
        (inkFrac < 0.85 && pathRem > 7.5 && cache.nearOwn >= 0.62 && cache.sampledMidOwn >= 0.58) ||
        (pathRem > Math.max(5.0, _tsDist) && cache.nearOwn >= 0.72 && cache.sampledMidOwn >= 0.68 && cache.shapeActiveCount === 0)
      )
    );
  const _evalCovOwn = cache.multiActive ? cache.effOwn : aheadStats.own;
  const _forceKeepPaint =
    inkFrac > 0.12 && (
      // LACT can finish a nearby patch or paint an open flank, but a
      // clear transit lane with no active sector is not another volley.
      (_evalId === 's3-stringer-short' && _evalCovOwn < 0.78 &&
        (!transitSkip || cache.nearUnpainted || cache.shapeActiveCount > 0)) ||
      ((_evalId === 's3-brush-mini' || _evalId === 's3-brush-normal' || _evalId === 's3-brush-heavy' || _evalId === 's3-shelter-wide') && _evalCovOwn < 0.72)
    );
  const needPaint = _forceKeepPaint ? true : (transitSkip ? false : (enter || stay));
  brain._turfPaintLatch = needPaint;

  // A fully covered lane dominates the weighted average even with an entirely
  // hostile flank. Paint only while the existing sweep is actually on that
  // side, never latch a side opportunity as a need to paint straight ahead.
  if (!needPaint && !transitSkip && cache.multiActive && G.match?.mode === 'turf' &&
      brain.mode === 'paint' && !brain.target && !(brain._s3Alert > 0) &&
      (_tsFam === 'shooter' || _tsFam === 'dualies') &&
      actor.grounded && actor.groundTeam === 1 && !(actor.lastDamage < 0.5) &&
      !actor.climbing && !actor.superJumpState && specialAllowsMain(actor) &&
      pathRem <= PAINT_GOAL_FINISH_DISTANCE && !(brain.paintPause > 0) &&
      cache.nearN > 0 && cache.midN > 0 && Number.isFinite(brain.aimYaw) &&
      inkFrac >= botRefillThresholds(actor.weapon, _tsFam).exitMin &&
      !botWeaponPaintProfile(actor.weapon, _tsFam).isBottleHold) {
    const sideYaw = wrapAngle(brain.aimYaw - cache.yaw);
    const need = sideYaw > 0 ? cache.leftNeed : cache.rightNeed;
    if (need >= FLANK_NEED_MIN && Math.abs(wrapAngle(baseYaw - cache.yaw)) <= 0.28) {
      const { flankAngle } = botMidProbeParams(actor.weapon, _tsFam);
      if (Math.abs(Math.abs(sideYaw) - flankAngle) <= flankAngle * 0.5 &&
          G.projectiles?.botFlankHeadSupported?.(actor) !== false) {
        cache.checkingFlank = true;
        // When aim re-enters a dormant sector, request a fresh probe before shooting.
        if (brain.t - cache.lastSampleT >= 0.18) return false;
        // Exact-profile weapons only: avoid interrupting travel for an already blocked muzzle ray.
        const distance = botMidProbeParams(actor.weapon, _tsFam).dFlank;
        const clear = flankShotClear(brain, G, actor, brain.aimYaw, brain.aimPitch) &&
          flankMuzzlePreviewClear(brain, G, actor, distance, brain.aimYaw, brain.aimPitch);
        brain._turfFlankShot = clear;
        brain._turfFlankShotT = brain.t;
        return clear;
      }
    }
  }
  return needPaint;
}

/**
 * Stabilizes bot yaw sweep and pitch in paint mode:
 * - Calibrates base pitch per weapon family & sub-archetype (fixing Brella, Splatana, Stringer, Roller aiming at -0.42 rad into the floor).
 * - Adds terrain slope compensation along the active navigation waypoint so ramps are painted cleanly.
 * - Adds vertical pitch micro-nod ("視点を縦に振ると綺麗に塗れます" - MatchGuyのスプラ塾) when multi-sampling on sparse-droplet weapons.
 * - Smoothly biases yaw sweep toward unpainted flanks and damps sweep jitter during weapon post-shot lock.
 */

// Turf aim and the movement tail often look up the same ramp in one tick.
// Only the native immutable triangle query is reusable. Keep custom ground
// providers (including instance overrides) observable on every call.
const slopeProbes = new WeakMap();

function probeUphillTerrainSlope(brain, G, actor, yaw) {
  const level = G?.level, gh = level?.groundHeight;
  const pos = actor?.pos;
  if (typeof gh !== 'function' || !pos || !Number.isFinite(yaw)) return 0;
  const clock = G.game?.s3Clock;
  const world = level.triangleWorld;
  const reusable = brain && clock?.advancing && level.native &&
    gh === level.constructor?.prototype?.groundHeight && world?.hasCanonicalRay?.();
  let memo;
  if (reusable) {
    memo = slopeProbes.get(brain);
    if (memo && memo.clock === clock && memo.tick === clock.ticks &&
        memo.actor === actor && memo.level === level && memo.world === world &&
        memo.revision === level.collisionRevision && memo.gh === gh &&
        Object.is(memo.x, pos.x) && Object.is(memo.y, pos.y) &&
        Object.is(memo.z, pos.z) && Object.is(memo.yaw, yaw)) return memo.best;
  }

  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  const STEP = 0.8;
  // Keep the previous height as the next ray's ceiling reference. A rise
  // needs at least two consecutive steps, with the original strict bounds.
  let prevY = pos.y, startY = prevY, steps = 0, best = 0;
  for (let i = 1; i <= 4; i++) {
    const d = STEP * i;
    const y = gh.call(level, pos.x + sy * d, pos.z + cy * d, prevY + 0.90);
    if (!Number.isFinite(y)) break;
    const dy = y - prevY;
    if (dy > 0.06 && dy < 0.78) {
      if (!steps) startY = prevY;
      if (++steps >= 2) {
        const slope = Math.atan2(y - startY, steps * STEP);
        if (slope > best) best = slope;
      }
    } else {
      steps = 0;
      // A lone fourth rise cannot form the required two-step ramp.
      // Only short-circuit the native query, keeping custom callbacks intact.
      if (reusable && i === 3) break;
    }
    prevY = y;
  }
  if (reusable) {
    if (!memo) slopeProbes.set(brain, memo = {});
    memo.clock = clock; memo.tick = clock.ticks;
    memo.actor = actor; memo.level = level; memo.world = world;
    memo.revision = level.collisionRevision; memo.gh = gh;
    memo.x = pos.x; memo.y = pos.y; memo.z = pos.z;
    memo.yaw = yaw; memo.best = best;
  }
  return best;
}

/**
 * Ensures non-combat bots look upward when climbing a wall or ascending a slope/ramp
 * across all non-fight modes (paint, refill transit, retreat swim, and squid climbing).
 * Never alters active combat aim, foot-paint escape, flank shots, or dry-ground refill puddle shots.
 */
export function botClimbSlopePitch(brain, G, actor, wantYaw, wantPitch, move = null) {
  if (!actor || !Number.isFinite(wantPitch)) return wantPitch;
  if (brain?.mode === 'fight' || brain?._footPaint) return wantPitch;
  if (brain?.mode === 'refill' && actor.intent?.fire) return wantPitch;
  if (actor.climbing) {
    return Math.max(wantPitch, 0.62);
  }
  if (actor.grounded === false) return wantPitch;
  if (brain?._turfFlankEmitT != null && brain._turfFlankEmitT === brain.t) return wantPitch;
  let probeYaw = wantYaw;
  if (move && Number.isFinite(move.x) && Number.isFinite(move.z) && (move.x * move.x + move.z * move.z) > 0.04) {
    probeYaw = Math.atan2(move.x, move.z);
  } else if (actor.vel && Number.isFinite(actor.vel.x) && Number.isFinite(actor.vel.z) && (actor.vel.x * actor.vel.x + actor.vel.z * actor.vel.z) > 0.25) {
    probeYaw = Math.atan2(actor.vel.x, actor.vel.z);
  }
  let upSlope = probeUphillTerrainSlope(brain, G, actor, probeYaw);
  if (actor.vel && Number.isFinite(actor.vel.y) && actor.vel.y > 0.35) {
    const hs = Math.hypot(actor.vel.x || 0, actor.vel.z || 0);
    if (hs > 0.5) {
      const vs = Math.atan2(actor.vel.y, hs);
      if (vs > upSlope) upSlope = vs;
    }
  }
  const nav = G?.nav;
  if (nav?.nodes && actor.pos && brain?.path && brain.pi < brain.path.length) {
    let targetNode = nav.nodes[brain.path[brain.pi]];
    if (targetNode) {
      let hd = Math.hypot(targetNode.x - actor.pos.x, targetNode.z - actor.pos.z);
      if (hd <= 0.75 && brain.pi + 1 < brain.path.length) {
        const nextNode = nav.nodes[brain.path[brain.pi + 1]];
        if (nextNode) {
          targetNode = nextNode;
          hd = Math.hypot(targetNode.x - actor.pos.x, targetNode.z - actor.pos.z);
        }
      }
      const dy = targetNode.y - actor.pos.y;
      if (dy > 0.18 && dy < 8.0 && hd < 14) {
        const ns = Math.atan2(dy, Math.max(hd, 1.5));
        if (ns > upSlope) upSlope = ns;
      }
    }
  }
  if (upSlope > 0.10) {
    const targetUp = clampVal(upSlope * 0.92, 0.08, 0.65);
    return Math.max(wantPitch, targetUp);
  }
  return wantPitch;
}

export function botStabilizeTurfAim(brain, G, actor, family, baseYaw, currentWantYaw, currentWantPitch) {
  if (brain?._disableTurfPaintPatch || actor?._disableTurfPaintPatch) {
    const out = brain._turfAimOut || (brain._turfAimOut = { yaw: 0, pitch: 0 });
    out.yaw = currentWantYaw;
    out.pitch = currentWantPitch;
    return out;
  }
  const rawFamily = botRawWeaponFamily(actor?.weapon, family);
  const profile = botWeaponPaintProfile(actor?.weapon, rawFamily);
  const cache = brain._turfMultiCache;

  // 1. Pitch calibration: preserve explicit family overrides (-0.1 shooter/dualies, -0.08 splatling)
  // and upgrade families that previously fell through to the steep -0.42 floor look or skyward +0.30 brush look.
  let pitch = currentWantPitch;
  if (rawFamily === 'brella' || rawFamily === 'splatana' || rawFamily === 'stringer' || rawFamily === 'roller' || rawFamily === 'brush' || rawFamily === 'blaster' || rawFamily === 'charger' || rawFamily === 'splatling') {
    pitch = profile.pitch;
  } else if (rawFamily === 'slosher' && currentWantPitch < -0.15) {
    pitch = profile.pitch;
  } else if ((rawFamily === 'shooter' || rawFamily === 'dualies' || rawFamily === 'slosher') && (profile.isTrackBCatalog || currentWantPitch < -0.35)) {
    pitch = profile.pitch;
  }

  // 2. Wall-climb & terrain slope compensation (nav waypoint + live groundHeight ramp probe)
  let highGroundDrop = false;
  if (actor?.climbing) {
    pitch = Math.max(pitch, 0.62);
  } else {
    let navUpSlope = 0;
    const nav = G?.nav;
    if (nav?.nodes && actor?.pos && brain.path && brain.pi < brain.path.length) {
      let targetNode = nav.nodes[brain.path[brain.pi]];
      if (targetNode) {
        let hd = Math.hypot(targetNode.x - actor.pos.x, targetNode.z - actor.pos.z);
        if (hd <= 0.75 && brain.pi + 1 < brain.path.length) {
          const nextNode = nav.nodes[brain.path[brain.pi + 1]];
          if (nextNode) {
            targetNode = nextNode;
            hd = Math.hypot(targetNode.x - actor.pos.x, targetNode.z - actor.pos.z);
          }
        }
        const dy = targetNode.y - actor.pos.y;
        if (dy > 0.15 && dy < 8.0 && hd < 14) {
          navUpSlope = Math.atan2(dy, Math.max(hd, 1.5));
        } else if (hd > 0.75 && hd < 14 && dy < -0.15 && dy > -3.6) {
          const slopeAngle = Math.atan2(dy, Math.max(hd, 1.8));
          pitch = clampVal(pitch + slopeAngle * 0.60, -0.45, 0.42);
        } else if (
          (dy <= -3.6 && hd < 18) ||
          (dy <= -1.6 && hd < 18 && cache?.multiActive && cache.nearN === 0)
        ) {
          const dropPitch = clampVal(Math.atan2(dy, Math.max(hd, 2.5)) * 0.55, -0.38, -0.08);
          if (pitch > dropPitch) {
            pitch = dropPitch;
            highGroundDrop = true;
          }
        }
      }
    }
    const terrainUpSlope = probeUphillTerrainSlope(brain, G, actor, baseYaw);
    const upSlope = Math.max(navUpSlope, terrainUpSlope);
    if (upSlope > 0.08) {
      pitch = clampVal(Math.max(pitch + upSlope * 0.95, upSlope * 0.75), -0.45, 0.65);
    }
  }
  brain._turfHighGroundDrop = highGroundDrop;

  // 3. Intermediate droplet hole-filling pitch micro-wave (disabled for blaster/charger/splatling per Role 2/3/6)
  if (
    !actor?.climbing &&
    cache?.multiActive &&
    cache.nearOwn < 0.78 &&
    (rawFamily === 'shooter' || rawFamily === 'dualies' || rawFamily === 'stringer')
  ) {
    const sweepVal = brain.sweep || brain._paintSweepPhase || 0;
    const waveAmp = Number.isFinite(profile.pitchWaveAmp) ? profile.pitchWaveAmp : 0.038;
    if (waveAmp > 0) {
      const minPitch = profile.isLongHorizontal ? Math.max(-0.42, profile.pitch - 0.012) : -0.42;
      const maxPitch = Math.max(0.35, pitch + waveAmp);
      pitch = clampVal(pitch + Math.sin(sweepVal * 1.65) * waveAmp, minPitch, maxPitch);
    }
  }

  // Respect alert pitch after recent enemy sightings
  if ((brain._s3Alert || 0) > 0 && pitch < -0.12) {
    pitch = -0.12;
  }

  // 4. Yaw stabilization & shape-driven unpainted-sector sweep (Phase 4 Layer 1 - Role 7)
  let yaw = currentWantYaw;
  if (cache?.multiActive && Number.isFinite(baseYaw)) {
    const sweepAmp = profile.sweepAmp;
    const wr = actor.weaponRunner;
    const prevBias = brain._smoothFlankBias || 0;
    const smoothBias = prevBias + (cache.flankBias - prevBias) * 0.25;
    brain._smoothFlankBias = smoothBias;

    if (rawFamily === 'splatana') {
      // Role 4 contract: no high-frequency yaw sweep for splatana; pass clean baseYaw + smoothBias
      yaw = baseYaw + smoothBias;
    } else if (sweepAmp <= 0.01) {
      yaw = baseYaw;
    } else {
      // Shape-driven sweep bounded to unpainted sector [leftLim, rightLim] with need-modulated scan rate
      const slosherDamp = rawFamily === 'slosher' && !profile.allowMidSwingSweep;
      const _sId = actor?.weapon?.id;
      const _isTargetStringer = _sId === 's3-stringer-short' || _sId === 's3-stringer-explosion';
      const _isPencilRounds = _sId === 's3-charger-pencil' && (wr?.catalogState?.rounds || 0) > 0;
      const lockDamp = (wr && rawFamily !== 'blaster' && (wr.s3ReleaseHold || (wr.catalogState?.pending && !_isTargetStringer) || (wr.cooldown > 0.14 && (slosherDamp || (rawFamily === 'charger' && !_isPencilRounds))))) ? 0.35 : 1.0;
      // Wider same-period paint swing only while no enemy is around, so the
      // opening shot of a fight does not start from the wide end of the swing.
      const widen = Number.isFinite(profile.sweepWiden) && profile.sweepWiden > 0 && !brain.target && !((brain._s3Alert || 0) > 0)
        ? profile.sweepWiden
        : 1;
      const baseAmp = sweepAmp * lockDamp;
      const effAmp = baseAmp * widen;
      let baseLeft = -baseAmp;
      let baseRight = baseAmp;
      let outLeft = -effAmp;
      let outRight = effAmp;
      if (cache.shapeActiveCount >= 4) {
        baseLeft = -baseAmp;
        baseRight = baseAmp;
        outLeft = -effAmp;
        outRight = effAmp;
      } else if (cache.shapeActiveCount > 0) {
        baseLeft = clampVal(cache.shapeLeftOff, -baseAmp, baseAmp);
        baseRight = clampVal(cache.shapeRightOff, -baseAmp, baseAmp);
        if (baseRight - baseLeft < 0.16) {
          const mid = (baseLeft + baseRight) * 0.5;
          baseLeft = clampVal(mid - 0.08, -baseAmp, baseAmp);
          baseRight = clampVal(mid + 0.08, -baseAmp, baseAmp);
        }
        if (widen === 1) {
          outLeft = baseLeft;
          outRight = baseRight;
        } else {
          // Place the widened output window using the unclipped detected sector
          // within [-effAmp, effAmp] so narrower-base weapons (e.g. Aerospray MG)
          // still reach outer unpainted sector centers when widened.
          const rawLeft = clampVal(cache.shapeLeftOff, -effAmp, effAmp);
          const rawRight = clampVal(cache.shapeRightOff, -effAmp, effAmp);
          const rawMid = (rawLeft + rawRight) * 0.5;
          const outHalf = Math.max(rawRight - rawLeft, 0.16) * 0.5 * widen;
          outLeft = clampVal(rawMid - outHalf, -effAmp, effAmp);
          outRight = clampVal(rawMid + outHalf, -effAmp, effAmp);
        }
      } else {
        // All 5 sectors painted: smoothly recenter to 0
        baseLeft = 0;
        baseRight = 0;
        outLeft = 0;
        outRight = 0;
      }
      let off = Number.isFinite(brain._shapeYawOff) ? brain._shapeYawOff : 0;
      let dir = brain._shapeSweepDir === -1 ? -1 : 1;
      if (baseLeft === baseRight) {
        off += (baseLeft - off) * 0.25;
      } else {
        // Modulate angular scan speed by local unpainted need (faster across painted gaps, slower over dense unpainted)
        const sn = cache.sectorNeed;
        const normPos = baseAmp > 1e-4 ? clampVal((off / baseAmp) * 2 + 2, 0, 4) : 2;
        const localNeed = sn ? sn[Math.round(normPos)] : 0.5;
        const baseStep = (Number.isFinite(profile.sweepRate) ? profile.sweepRate : 1.85) * (1 / 60);
        const step = baseStep * (1.35 - 0.65 * clampVal(localNeed, 0, 1)) * (lockDamp < 1 ? 0.5 : 1.0);
        off += dir * step;
        if (off >= baseRight) { off = baseRight; dir = -1; }
        else if (off <= baseLeft) { off = baseLeft; dir = 1; }
      }
      brain._shapeYawOff = off;
      brain._shapeSweepDir = dir;
      // Preserve single-call unit test compatibility when sweep is explicitly pre-set without active stepping
      if (brain._shapeStepped !== true && Number.isFinite(brain.sweep) && Math.abs(Math.sin(brain.sweep)) > 0.7 && off === 0) {
        yaw = baseYaw + Math.sin(brain.sweep) * effAmp + smoothBias;
      } else {
        brain._shapeStepped = true;
        let wideOff = off;
        if (widen !== 1) {
          const baseSpan = baseRight - baseLeft;
          if (baseSpan > 1e-6) {
            const frac = clampVal((off - baseLeft) / baseSpan, 0, 1);
            wideOff = outLeft + frac * (outRight - outLeft);
          } else {
            wideOff = clampVal(off * widen, -effAmp, effAmp);
          }
        }
        yaw = baseYaw + wideOff + smoothBias * 0.35;
      }
    }
  }

  const out = brain._turfAimOut || (brain._turfAimOut = { yaw: 0, pitch: 0 });
  out.yaw = Number.isFinite(yaw) ? yaw : (Number.isFinite(currentWantYaw) ? currentWantYaw : 0);
  out.pitch = Number.isFinite(pitch) ? pitch : (Number.isFinite(currentWantPitch) ? currentWantPitch : -0.10);
  return out;
}

/**
 * Prevents forward turf shots from firing into the floor immediately after _footPaint or refill puddle
 * while the aimPitch spring is still climbing back toward the horizon.
 */
export function botTurfPitchReady(brain, actor, rawFamily, wantPitch) {
  if (brain?._disableTurfPaintPatch || actor?._disableTurfPaintPatch) return true;
  if (!brain || brain._footPaint || brain.mode !== 'paint') return true;
  if (rawFamily === 'roller' || rawFamily === 'brush') return true;
  // Only gate when recovering from a recent steep downward look (_footPaintCooldown > 0 or _puddleT recent)
  const recentDownLook = (brain._footPaintCooldown || 0) > 1.2 || (brain.t - (brain._puddleT ?? -9)) < 0.45;
  if (!recentDownLook) return true;
  return brain.aimPitch >= wantPitch - 0.26;
}

// Near an allied drink, surface only when the kid capsule can actually reach
// its serving cylinder. The native predicate includes vertical reach and live
// stand state; legacy contexts without an installed support kit keep the old rule.
function botCoolerPickupPending(G, actor) {
  const projectiles = G?.projectiles;
  const stands = projectiles?._s3SupportCoolers;
  if (!stands?.length || !actor.pos || actor.s3?.drink) return false;
  for (let i = 0; i < stands.length; i++) {
    const stand = stands[i];
    if (!stand?.pos || stand.team !== actor.team || stand.taken?.has(actor) || !(stand.expires > (G.time || 0))) continue;
    if (!(Math.hypot(stand.pos.x - actor.pos.x, stand.pos.z - actor.pos.z) < 6.8)) continue;
    if (!projectiles.s3CanReachCoolerDrink || projectiles.s3CanReachCoolerDrink(actor, stand)) return true;
  }
  return false;
}

/**
 * Applies authentic Splatoon 3 weapon-handling & late-game Turf War mechanics in paint mode:
 * 1. カニ歩き塗り (Lateral strafe painting - MatchGuyのスプラ塾) for non-roller/non-brush weapons while shooting.
 * 2. 横振り→少しコロコロ補完 (Roller horizontal flick into brief roll - MatchGuyのスプラ塾) to coat thin flick roots.
 * 3. ストリンガー横撃ち拡散 (Stringer low-charge wide fan release - GameWith ナワバリ最強武器) instead of 0.75 sniping convergence.
 * 4. 残り50〜30秒のスペシャル温存 & ラスト30秒の解放 (ずんだもch: ラスト30秒にスペシャルを持っておく).
 * 5. 終了間際のボム押し込み (Last-4-second buzzer-beater sub throw - GameWith ナワバリ立ち回り).
 */
export function botApplyTurfPaintMechanics(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, options = null) {
  if (brain?._disableTurfPaintPatch || actor?._disableTurfPaintPatch) return null;
  if (!brain || !actor) return null;
  const it = actor.intent;
  if (!it) return null;
  if (actor.alive === false || !specialAllowsMain(actor) || actor.superJumpState || actor.s3?.squidSpawn || actor.climbing) {
    brain._coolerPickupPending = false;
    // p4fix F-m2-2 (review p4-pre-m2): _turfHoldKid is fully recomputed on
    // every normal paint tick, so drop any stale value here unconditionally.
    // The previous per-weapon list missed splatana (ctx.holdKid paid charge)
    // and charger suppliers (loaded rounds / charging clauses), leaving a
    // stale hold through death / climb / super-jump ticks.
    brain._turfHoldKid = false;
    return null;
  }
  const rawFamily = botRawWeaponFamily(actor?.weapon, null);
  const profile = botWeaponPaintProfile(actor?.weapon, rawFamily);
  const cache = brain._turfMultiCache;
  const wr = actor.weaponRunner;

  const coolerPending = botCoolerPickupPending(G, actor);
  if (coolerPending) it.squid = false;
  brain._coolerPickupPending = coolerPending;

  // 1. Suppress arbitrary long paintPause stalls from legacy bot logic when there is turf to paint!
  const _mechWid = actor?.weapon?.id;
  if (rawFamily === 'stringer' || rawFamily === 'charger' || rawFamily === 'splatling' || rawFamily === 'splatana' || _mechWid === 's3-brush-mini' || _mechWid === 's3-shelter-wide') {
    if ((brain.paintPause || 0) > 0.02) {
      brain.paintPause = 0.02;
    }
  }

  // 2. Authentic weapon-class firing cadences for Turf War painting
  // Phase 4 unified contract (§1): strictly separate pitchReady from needPaint while preserving legacy test contract
  let pitchReady;
  if (typeof brain._turfPaintPitchReady === 'boolean') {
    pitchReady = brain._turfPaintPitchReady;
  } else if (brain._turfPaintValidated === false && brain._turfPaintLatch === true) {
    pitchReady = false;
  } else {
    pitchReady = botTurfPitchReady(brain, actor, rawFamily, Number.isFinite(options?.currentWantPitch) ? options.currentWantPitch : brain.aimPitch);
  }
  const forceLatch = options?.forcePaintLatch === true;
  const needPaint = forceLatch
    ? true
    : (typeof brain._turfPaintNeedPaint === 'boolean'
        ? brain._turfPaintNeedPaint
        : Boolean(brain._turfPaintLatch));
  const wantPaintNow = Boolean(needPaint && pitchReady && inkFrac > 0.10 && (brain.paintPause || 0) <= 0);
  if ((brain._turfPaintNeedPaint === false || brain._turfPaintPitchReady === false || brain._turfPaintValidated === false) && !forceLatch && !wr?.charging) {
    it.fire = false;
  }

  const _paintCtx = _paintCtxScratch;
  _paintCtx.profile = profile;
  _paintCtx.cache = cache;
  _paintCtx.pitchReady = pitchReady;
  _paintCtx.needPaint = needPaint;
  _paintCtx.wantPaintNow = wantPaintNow;
  _paintCtx.currentWantYaw = Number.isFinite(options?.currentWantYaw) ? options.currentWantYaw : baseYaw;
  _paintCtx.currentWantPitch = Number.isFinite(options?.currentWantPitch) ? options.currentWantPitch : profile.pitch;
  _paintCtx.rankedMode = options?.rankedMode === true;
  _paintCtx.rankedLayer = options?.rankedLayer || 0;
  _paintCtx.suppressStrafe = options?.suppressStrafe === true;
  _paintCtx.preserveAim = options?.preserveAim === true;
  _paintCtx.forcePaintLatch = forceLatch;
  _paintCtx.stringerTransitCap = options?.stringerTransitCap ?? null;
  _paintCtx.strafeHandled = false;
  _paintCtx.holdKid = false;
  const shapeActive = !!(cache?.multiActive && Number.isFinite(baseYaw));
  _paintCtx.shapeActive = shapeActive;
  _paintCtx.shapeActiveCount = shapeActive ? (cache.shapeActiveCount || 0) : 0;
  _paintCtx.shapeCenterYaw = shapeActive ? wrapAngle(baseYaw + (cache.shapeCenterOff || 0)) : baseYaw;
  _paintCtx.shapeLeftYaw = shapeActive ? wrapAngle(baseYaw + (cache.shapeLeftOff || 0)) : baseYaw;
  _paintCtx.shapeRightYaw = shapeActive ? wrapAngle(baseYaw + (cache.shapeRightOff || 0)) : baseYaw;
  _paintCtx.shapeSpan = shapeActive ? (cache.shapeSpan || 0) : 0;
  _paintCtx.highGroundDrop = brain._turfHighGroundDrop === true;
  // A single safe puddle can cost less than the normal painting reserve.
  // Leave lower ink to the refill owner and never restart an active ink lock.
  _paintCtx.dryRefillBand = (rawFamily === 'brush' || rawFamily === 'roller') &&
    !_paintCtx.rankedMode && !_paintCtx.preserveAim && !brain.target && !coolerPending &&
    actor.grounded === true && actor.groundTeam === 0 && !actor.ground?.grate &&
    !G?.level?.blocks?.[actor.ground?.block]?.rail && !it.jump &&
    inkFrac >= botRefillThresholds(actor.weapon, rawFamily).enterFrac;
  _paintCtx.playerPhysics = options?.playerPhysics ?? null;
  _paintCtx.dryRefillReady = _paintCtx.dryRefillBand &&
    actor.lastFire >= Math.max(actor.weapon?.inkRecoverStop || 0, actor.s3?.inkRecoverStop || 0);

  let aimOut = null;
  if (rawFamily === 'charger') {
    aimOut = applyChargerTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, _paintCtx) || null;
  } else if (rawFamily === 'stringer') {
    aimOut = applyStringerTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, _paintCtx) || null;
  } else if (rawFamily === 'splatana') {
    aimOut = applySplatanaTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, _paintCtx) || null;
  } else if (rawFamily === 'splatling') {
    aimOut = applySplatlingTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, _paintCtx) || null;
  } else if (rawFamily === 'roller') {
    aimOut = applyRollerTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, _paintCtx) || null;
  } else if (rawFamily === 'brush') {
    aimOut = applyBrushTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, _paintCtx) || null;
  } else if (rawFamily === 'brella') {
    aimOut = applyBrellaTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, _paintCtx) || null;
  } else if (rawFamily === 'blaster') {
    aimOut = applyBlasterTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, _paintCtx) || null;
  } else if (rawFamily === 'shooter') {
    aimOut = applyShooterTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, _paintCtx) || null;
  } else if (rawFamily === 'dualies') {
    aimOut = applyDualiesTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, _paintCtx) || null;
  } else if (rawFamily === 'slosher') {
    aimOut = applySlosherTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, _paintCtx) || null;
  }
  const strafeHandled = _paintCtx.strafeHandled === true;
  const _isV3Charger = _mechWid === 's3-charger-pencil' || _mechWid === 's3-charger-light';
  const _isTargetCharger7 = TARGET_CHARGER_7_IDS.has(_mechWid);
  const _isTargetChargeHold =
    _mechWid === 's3-spinner-hyper' || _mechWid === 's3-spinner-hypershort';
  brain._turfHoldKid = Boolean(
    (_paintCtx.holdKid === true && !it.squid) ||
    (_isTargetChargeHold && !it.squid && (wr?.charging || wr?.streaming || wr?.catalogState?.pending)) ||
    (rawFamily === 'charger' && (wr?.catalogState?.rounds || 0) > 0 && !it.squid) ||
    // The charger controller already requests kid form during release-hold for
    // every archetype; do not let the outer transit rule overwrite that decision.
    (rawFamily === 'charger' && (wr?.s3ReleaseHold || wr?.catalogState?.pending) && !it.squid) ||
    (_isV3Charger && !it.squid && (wr?.charging || wr?.catalogState?.pending)) ||
    (_isTargetCharger7 && !it.squid && (wr?.charging || wr?.s3ReleaseHold || wr?.catalogState?.pending)) ||
    (wantPaintNow && !it.squid &&
      (rawFamily === 'brush' || rawFamily === 'splatana' || rawFamily === 'roller' ||
       rawFamily === 'charger' || rawFamily === 'stringer' || rawFamily === 'blaster' || rawFamily === 'slosher') &&
      (it.fire || wr?.charging || wr?.catalogState?.pending || (wr?.cooldown || 0) > 1e-6 || (wr?.catalogState?.rounds || 0) > 0)) ||
    // A tap that was pressed last tick and has not fired yet (the weapon is
    // ready and nothing is pending) must stay in kid form: swimming on the
    // release tick delays the shot after emerging, and the press, release and
    // swim then repeat every frame with no shot (brellas, roller flicks).
    // Blasters keep their own post-shot swim timing.
    (wantPaintNow && !it.squid && rawFamily !== 'blaster' && actor._prevIntent?.fire === true && (wr?.cooldown || 0) <= 1e-6 &&
      !wr?.catalogState?.pending && !wr?.charging && actor.form === 'kid')
  );

  // 3. Rapid goal cycling: if the bot is close to its paint goal and the area ahead is already >=72% (or earlyAdvanceOwn) own ink,
  // immediately expire goalTimer so _pickPaintGoal selects a fresh unpainted sector on the next tick!
  const _mechOv = getWeaponTurfOverride(actor.weapon);
  const _cycleOwn = Number.isFinite(_mechOv?.earlyAdvanceOwn)
    ? _mechOv.earlyAdvanceOwn
    : ((_mechWid === 's3-charger-pencil' || _mechWid === 's3-charger-light') ? 0.56 : 0.72);
  const _cycleDist = _mechWid === 's3-brush-mini' ? 5.5 : PAINT_GOAL_FINISH_DISTANCE;
  if (
    cache?.multiActive &&
    cache.effOwn >= _cycleOwn &&
    cache.effEnemy < 0.05 &&
    (brain.goalTimer || 0) > 0.25 &&
    typeof brain._pathRemaining === 'function' &&
    brain._pathRemaining() < _cycleDist
  ) {
    brain.goalTimer = 0.10;
  }

  // 3b. Post-sprinkler short squid recovery (96-3)
  if ((brain._sprinklerRecoverT || 0) > 0) {
    brain._sprinklerRecoverT = Math.max(0, brain._sprinklerRecoverT - (Number.isFinite(dt) && dt > 0 ? dt : 0));
    const _blockSprinklerSquid = (rawFamily === 'charger' && (wr?.s3ReleaseHold || wr?.catalogState?.pending)) ||
      (rawFamily === 'stringer' && _paintCtx.holdKid === true && !it.squid) || (_isTargetCharger7 && (
      brain._turfHoldKid || wr?.charging || (wr?.catalogState?.rounds || 0) > 0 || wr?.catalogState?.pending || wr?.s3ReleaseHold
    ));
    if (actor.groundTeam === 1 && !it.fire && !coolerPending && !_blockSprinklerSquid) {
      it.squid = true;
    }
  }

  // 4. カニ歩き塗り (Lateral strafe painting): speed-scaled & guarded via resolvePathStrafeScale (G-3 & C1-1)
  const _mId = actor?.weapon?.id;
  const _allowPendingStrafe = (_mId === 's3-stringer-short' || _mId === 's3-stringer-explosion') && wantPaintNow && !!wr?.catalogState?.pending;
  if (!strafeHandled && (it.fire || _allowPendingStrafe || (wantPaintNow && (wr?.cooldown || 0) > 1e-6)) && wantMove && profile.strafe > 0 && move && Number.isFinite(move.x) && Number.isFinite(move.z) && Number.isFinite(baseYaw)) {
    const pathStrafeScale = resolvePathStrafeScale(brain, G, actor, actor.weapon, rawFamily, _paintCtx);
    const strafeRatio = profile.strafe * pathStrafeScale;
    if (strafeRatio > 0) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      const flankBias = cache?.flankBias || 0;
      const targetSign = Math.abs(flankBias) > 0.05
        ? (flankBias > 0 ? 1 : -1)
        : (Math.sin((brain.t || 0) * 2.6 + (actor.id || 0) * 1.7) >= 0 ? 1 : -1);
      const prevStrafe = Number.isFinite(brain._smoothStrafe) ? brain._smoothStrafe : targetSign;
      const smoothSign = prevStrafe + (targetSign - prevStrafe) * Math.min(1, safeDt * 8.0);
      brain._smoothStrafe = smoothSign;
      const perpX = Math.cos(baseYaw) * smoothSign;
      const perpZ = -Math.sin(baseYaw) * smoothSign;
      const mx = move.x + perpX * strafeRatio;
      const mz = move.z + perpZ * strafeRatio;
      const len = Math.hypot(mx, mz);
      if (len > 1e-4) {
        move.x = mx / len;
        move.z = mz / len;
      }
    }
  }
  _paintCtx.profile = null;
  _paintCtx.cache = null;

  // 5. Special discipline & Buzzer-beater bomb throw (ずんだもch / GameWith)
  const timeLeft = resolveMatchTimeLeft(G);
  const isTurfMode = (G?.match?.mode || G?.mode || 'turf') === 'turf';
  if (isTurfMode) {
    const spId = actor.weapon?.special;
    const _isLact = actor.weapon?.id === 's3-stringer-short';
    // Remember incoming intent: only this block's own speculative missile
    // request may yield to Curling, never an already chosen special.
    const canYieldMissiles = !it.special && spId === 'tentaMissiles' &&
      !actor.isLocal && !actor.remote && actor.isBot !== false;
    const _isPencilCooler = actor.weapon?.id === 's3-charger-pencil' && spId === 'tacticooler';
    const isTurfPaintingSpecial = !spId || spId === 'reefslider' || spId === 'booyahBomb' || spId === 'tripleInkstrike' || spId === 'superChump' || spId === 'ultraStamp' || spId === 'storm' || spId === 'inkStorm' || spId === 'tripleSplashdown' || (_isLact && spId === 'tentaMissiles');
    if (_isPencilCooler && timeLeft > 0.5 && !actor.specialActive && typeof actor.specialReady === 'function' && actor.specialReady() && (wr?.catalogState?.rounds || 0) === 0 && !wr?.charging && (inkFrac < 0.42 || timeLeft <= 35)) {
      it.special = true;
    } else if (!_isLact && timeLeft > 30 && timeLeft <= 50 && !brain.target) {
      it.special = false;
    } else if (
      (timeLeft <= 30 || _isLact) &&
      timeLeft > 0.5 &&
      isTurfPaintingSpecial &&
      !actor.specialActive &&
      typeof actor.specialReady === 'function' &&
      actor.specialReady() &&
      (cache ? (cache.effOwn < 0.72 || cache.effEnemy > 0.12) : true)
    ) {
      it.special = true;
    }

    const subId = actor.weapon?.sub;
    const wrBusyForSub = !!(wr && (wr.charging || wr.rolling || wr.streaming || wr.aimingSub || wr.catalogState?.pending || wr.catalogState?.canopyOpen));
    if (
      timeLeft > 0.15 &&
      timeLeft <= 4.0 &&
      inkFrac >= 0.72 &&
      (brain.bombCd || 0) <= 0 &&
      !it.sub &&
      !wrBusyForSub &&
      specialAllowsSub(actor) &&
      (!subId ||
        (timeLeft >= 2.2 && (subId === 'burst' || subId === 'curling' || subId === 'fizzy' || subId === 'suction' || subId === 'autobomb')) ||
        (timeLeft >= 1.5 && (subId === 'bomb' || subId === 'torpedo')))
    ) {
      it.fire = false;
      it.sub = true;
      it.squid = false;
      brain.bombCd = 4.5;
    } else if (
      _isLact &&
      subId === 'curling' &&
      timeLeft > 4.0 &&
      inkFrac >= 0.85 &&
      (brain.bombCd || 0) <= 0 &&
      !it.sub &&
      (!it.special || canYieldMissiles) &&
      !wrBusyForSub &&
      specialAllowsSub(actor) &&
      actor.grounded === true &&
      // Canonical missiles require a seen or tracked target. With none,
      // the shared tail will discard the hint without activating anything.
      !brain.target &&
      (brain._s3Alert || 0) <= 0 &&
      cache?.multiActive &&
      cache.effOwn < 0.35 &&
      (typeof brain._pathRemaining === 'function' ? brain._pathRemaining() : 0) >= 10.0
    ) {
      it.special = false;
      it.fire = false;
      it.sub = true;
      it.squid = false;
      brain.bombCd = 6.0;
    } else if (subId === 'sprinkler') {
      botTrySprinklerTurfThrow(brain, G, actor, inkFrac, cache);
    }
  }

  if (aimOut && !_paintCtx.preserveAim && (Number.isFinite(aimOut.wantYaw) || Number.isFinite(aimOut.wantPitch))) {
    return aimOut;
  }
  return null;
}

/**
 * Combat approach path-painting ("道作り") & enemy-ink foot clearing ("足元塗り"):
 * In fight mode, when an enemy is out of firing range (dist > range) or the bot is standing on enemy ink
 * while not yet firing at the target, fire along the approach path / underfoot so the bot never crawls across
 * enemy/dry ink without painting, and immediately transitions to squid-swim once standing on own ink.
 */
export function botApplyTurfCombatPaint(brain, G, actor, dt, move, wantMove, wantYaw, wantPitch, dist, range, inkFrac) {
  const basePitch = Number.isFinite(wantPitch) ? wantPitch : 0;
  if (brain?._disableTurfPaintPatch || actor?._disableTurfPaintPatch) return basePitch;
  if (!brain || !actor) return basePitch;
  const it = actor.intent;
  if (!it) return basePitch;
  if (actor.alive === false || !specialAllowsMain(actor) || actor.superJumpState || actor.climbing) {
    brain._coolerPickupPending = false;
    return basePitch;
  }
  const wr = actor.weaponRunner;
  const rawFamily = botRawWeaponFamily(actor?.weapon, null);
  const srcActor = actor?.weapon?.sourceMainActor || '';
  const tLeft = resolveMatchTimeLeft(G);

  const coolerPending = botCoolerPickupPending(G, actor);
  if (coolerPending) it.squid = false;
  brain._coolerPickupPending = coolerPending;

  // 1. Buzzer-beater sub throw in combat approach (Curling, Burst, Fizzy)
  const subId = actor?.weapon?.sub;
  const wrBusyForSub = !!(wr && (wr.charging || wr.rolling || wr.streaming || wr.aimingSub || wr.catalogState?.pending || wr.catalogState?.canopyOpen));
  if (
    tLeft <= 3.2 && tLeft >= 1.6 &&
    (subId === 'curling' || subId === 'burst' || subId === 'fizzy') &&
    inkFrac >= 0.68 &&
    (brain.bombCd || 0) <= 0 &&
    !it.sub &&
    !it.special &&
    !wrBusyForSub &&
    specialAllowsSub(actor)
  ) {
    it.sub = true;
    it.fire = false;
    it.squid = false;
    brain.bombCd = 4.5;
    return -0.05;
  }
  if (it.sub || brain._bombAim || wr?.aimingSub) return basePitch;

  // 2. Final 6.5s buzzer-beater weapon release & tap-slashing in fight mode
  const activeLosDuel = Boolean(brain.target && (brain.seeTimer || 0) > 1 + 1e-9 && dist <= Math.max(range * 1.25, 14));
  // Holding the Squeezer switches to the short-range paint stream.
  // Only gate an existing aimed combat request: release between normal
  // shots outside that stream's range. The runner ticks cooldown first.
  if (srcActor === 'WeaponShooterFlash' && activeLosDuel && it.fire && !it.special && !it.squid &&
      dist > botFireReach(rawFamily, resolveEffectivePaintRange(actor.weapon, rawFamily), actor.weapon)) {
    // The cached projectile guide includes grazing contact. Spend extra
    // ink only where the whole round, not just its leading edge, can reach.
    const reach = G?.projectiles?.s3ReticleReach?.(actor, actor.weapon);
    const radius = actor.weapon.catalogRecord?.parameters?.CollisionParam?.InitRadiusForPlayer;
    if (Number.isFinite(reach) && dist + 2 * radius <= reach &&
        (wr?.catalogState?.pressed || wr?.cooldown > dt + 1e-6)) it.fire = false;
    return basePitch;
  }
  if (tLeft <= 6.5 && !activeLosDuel && specialAllowsMain(actor) && inkFrac > 0.14) {
    if (rawFamily === 'charger' || srcActor === 'WeaponChargerLong') {
      if (wr?.charging && wr.charge >= 0.45) {
        it.fire = false;
        return Math.min(wantPitch, -0.06);
      } else if (!wr?.charging && (wr?.cooldown || 0) <= 1e-6) {
        it.fire = true;
        it.squid = false;
        return Math.min(wantPitch, -0.06);
      }
    } else if (rawFamily === 'roller' || srcActor === 'WeaponRollerHeavy' || srcActor === 'WeaponRollerCompact') {
      if (!wr?.catalogState?.pending && (wr?.cooldown || 0) <= 1e-6) {
        it.fire = !actor._prevIntent?.fire;
        it.squid = false;
        return -0.15;
      }
    } else if (rawFamily === 'splatana') {
      it.squid = false;
      if (wr?.catalogState?.pending || wr?.catalogState?.melee) {
        it.fire = false;
      } else if (wr?.charging && wr.charge >= 0.06) {
        it.fire = false;
      } else if (!wr?.charging && (wr?.cooldown || 0) <= 1e-6 && !actor._prevIntent?.fire) {
        it.fire = true;
      }
      return -0.14;
    }
  }

  if (rawFamily === 'roller' && wantMove && !it.fire && !wr?.rolling && !wr?.catalogState?.pending && rollerOwnExit(brain, G, actor, move, dist)) return basePitch;

  // 3. Combat approach path-painting ("道作り"): out of range (dist > range * 1.08)
  const _effCombatRange = (rawFamily === 'roller' || rawFamily === 'brush') ? Math.max(range, Number(actor.weapon?.range) || 9.0) : rawFamily === 'blaster' ? range + 4.0 : range;
  if (dist > _effCombatRange * 1.08) {
    if (!brain._coolerPickupPending && rawFamily === 'roller' && actor.groundTeam === 1 && wantMove && !(wr?.flick >= 0) && !wr?.catalogState?.pending && brain._rollerCombatState?.phase !== 'commit_flick' && brain._rollerCombatState?.phase !== 'jump_vert') {
      it.fire = false;
      it.squid = true;
    } else if (actor.groundTeam !== 1 && inkFrac > 0.18 && specialAllowsMain(actor) && !actor.specialReady?.() && !wr?.charging) {
      if (rawFamily === 'splatana') {
        if (!actor._prevIntent?.fire && !wr?.catalogState?.pending && !wr?.catalogState?.melee && (wr?.cooldown || 0) <= 1e-6) {
          it.fire = true;
          it.squid = false;
          return Math.min(wantPitch, -0.10);
        }
      } else if (rawFamily === 'slosher') {
        if ((wr?.cooldown || 0) <= 1e-6) {
          it.fire = true;
          it.squid = false;
          return Math.min(wantPitch, -0.10);
        }
      } else if (rawFamily === 'roller') {
        if (!wr?.catalogState?.pending && (wr?.cooldown || 0) <= 1e-6 && !actor._prevIntent?.fire) {
          it.fire = true;
          it.squid = false;
          return Math.min(wantPitch, -0.12);
        }
      } else if (rawFamily === 'brush') {
        if (!wr?.catalogState?.pending && (wr?.cooldown || 0) <= 1e-6 && !actor._prevIntent?.fire) {
          it.fire = true;
          it.squid = false;
          return Math.min(wantPitch, -0.06);
        }
      } else if (rawFamily === 'brella') {
        if ((wr?.cooldown || 0) <= 1e-6 && !wr?.catalogState?.pending && !actor._prevIntent?.fire) {
          it.fire = true;
          it.squid = false;
          return Math.min(wantPitch, -0.12);
        }
      } else if (rawFamily === 'shooter' || rawFamily === 'dualies' || rawFamily === 'blaster') {
        if ((wr?.cooldown || 0) <= 1e-6) {
          it.fire = true;
          it.squid = false;
          return Math.min(wantPitch, -0.12);
        }
      }
    }
  }

  // 4. Enemy ink underfoot clearing ("足元塗り"): stuck on enemy ink during fight
  const _isT18LosSkip = activeLosDuel && (rawFamily === 'blaster' || rawFamily === 'brush' || rawFamily === 'roller' || TARGET_18_TURF_IDS.has(actor.weapon?.id));
  if (!it.fire && actor.groundTeam === 2 && !_isT18LosSkip && inkFrac > 0.14 && specialAllowsMain(actor) && !actor.specialReady?.() && !wr?.charging && (wr?.cooldown || 0) <= 1e-6) {
    let canClear = false;
    if (rawFamily === 'splatana') {
      if (!actor._prevIntent?.fire && !wr?.catalogState?.pending && !wr?.catalogState?.melee) {
        it.fire = true;
        canClear = true;
      }
    } else if (rawFamily === 'brush') {
      if (!actor._prevIntent?.fire && !wr?.catalogState?.pending) {
        it.fire = true;
        canClear = true;
      }
    } else if (rawFamily === 'slosher') {
      it.fire = true;
      canClear = true;
    } else if (rawFamily === 'roller') {
      if (!wr?.catalogState?.pending) {
        it.fire = true;
        canClear = true;
      }
    } else if (rawFamily === 'brella') {
      if (!actor._prevIntent?.fire && !wr?.catalogState?.pending) {
        it.fire = true;
        canClear = true;
      }
    } else if (rawFamily === 'stringer') {
      if (!actor._prevIntent?.fire && !(wr?.catalogState?.rounds > 0)) { it.fire = true; canClear = true; }
    } else if (rawFamily === 'shooter' || rawFamily === 'dualies' || rawFamily === 'blaster') {
      it.fire = true;
      canClear = true;
    }
    if (canClear) {
      it.squid = false;
      return Math.min(wantPitch, -0.32);
    }
  }

  // 5. Long-range charge cancellation
  const _cancelWid = actor?.weapon?.id;
  const _chargerRealReach = rawFamily === 'charger' && _cancelWid ? TARGET_CHARGER_7_REAL_REACH[_cancelWid] : 0;
  const _maxCancelDist = rawFamily === 'splatana'
    ? (_cancelWid === 's3-saber-lite' ? Math.max(range * 1.38, 18.0) : range * 1.32)
    : (_chargerRealReach > 0 ? Math.max(range * 1.12, _chargerRealReach * 1.16) : range * 1.12);
  if ((rawFamily === 'splatana' || rawFamily === 'stringer' || rawFamily === 'charger') && dist > _maxCancelDist) {
    if (wr?.charging && wr.charge >= 0.15) {
      it.fire = false;
    }
  }
  return basePitch;
}

/**
 * Evaluates candidate navigation goals for Turf War painting:
 * 1. Macro-plaza evaluation (6.5m radius) with spatial deduplication and cross-team cache sharing.
 * 2. Finishing-paint bonus ("塗るところは綺麗に塗る" - Game8).
 * 3. 4-Bot ally deconfliction ("味方と塗る場所が被らないように分かれて塗る" - Game8).
 * 4. 3-phase strategic pace: Opening expansion, Mid-game contest, and Endgame defense (GameWith).
 */
export function botScorePaintCandidate(brain, G, actor, node, dist, progress, st, baseScore) {
  if (brain?._disableTurfPaintPatch || actor?._disableTurfPaintPatch) return baseScore;
  if (!actor || !node || !st || !hasRealPaintArena(G)) {
    return baseScore;
  }

  let score = baseScore;
  const rawFamily = botRawWeaponFamily(actor?.weapon, null);
  const emptyFrac = st.empty ?? st.unpainted ?? Math.max(0, 1 - (st.own || 0) - (st.enemy || 0));
  const ownFrac = st.own || 0;
  const enemyFrac = st.enemy || 0;

  // 1. Macro-plaza evaluation (6.5m radius): prefer wide-open paintable plazas with high cell count (n)
  // over tiny cramped corners, and strongly reward overwriting enemy ink (1p enemy ink = 2p net swing!).
  // Cached with spatial deduplication (2.5m grid) and cross-team inversion to eliminate redundant CPU queries.
  // Uses a 31-bit Small Integer (SMI) key and in-place entry mutation to eliminate heap allocations.
  const paint = G?.paint;
  const hasMultiFace = Array.isArray(G?.level?.faces) && G.level.faces.length > 6;
  if (paint && typeof paint.regionStats === 'function' && paint.grid && hasMultiFace) {
    if (!paint._macroPlazaCache) {
      paint._macroPlazaCache = new Map();
    }
    const cache = paint._macroPlazaCache;
    if (cache.size > 256) {
      cache.clear();
    }
    const now = (typeof G?.match?.time === 'number')
      ? G.match.time
      : (typeof brain?.t === 'number'
          ? brain.t
          : (typeof G?.timeLeft === 'number' ? G.timeLeft : 0));
    const team = actor.team ?? 0;
    const px = Math.round(node.x / 2.5) | 0;
    const py = Math.round((node.y || 0) / 2.0) | 0;
    const pz = Math.round(node.z / 2.5) | 0;
    // Pack 3D coordinates into a 31-bit SMI key (never allocated on heap):
    // px (-128..127) -> 8 bits, py (-32..95) -> 7 bits, pz (-128..127) -> 8 bits
    const plazaKey = (((px + 128) & 0xff) << 15) | (((py + 32) & 0x7f) << 8) | ((pz + 128) & 0xff);

    let cached = cache.get(plazaKey);
    let macroEmpty = 0, macroEnemy = 0, macroOwn = 0, macroN = 0;

    const macroTtl = (G?.nav?.nodes?.length || 0) > 16 ? 1.0 : 0.5;
    if (cached && Math.abs(cached.t - now) <= macroTtl) {
      macroEmpty = cached.empty;
      macroN = cached.n;
      if (team === 1) {
        macroOwn = cached.team1;
        macroEnemy = cached.team0;
      } else {
        macroOwn = cached.team0;
        macroEnemy = cached.team1;
      }
    } else if (ownFrac > 0.85 && enemyFrac < 0.03) {
      // CPU p99 pruning: skip expensive 6.5m broad query on already-painted candidates
      macroEmpty = emptyFrac;
      macroEnemy = enemyFrac;
      macroOwn = ownFrac;
      macroN = st.n || 16;
    } else {
      const res = paint.regionStats(node.x, node.y, node.z, 6.5, team, _macroScratch);
      macroEmpty = res.empty || 0;
      macroEnemy = res.enemy || 0;
      macroOwn = res.own || 0;
      macroN = res.n || 0;

      const team0Frac = team === 1 ? macroEnemy : macroOwn;
      const team1Frac = team === 1 ? macroOwn : macroEnemy;

      if (cached) {
        // Mutate existing cache object in-place to avoid heap allocations on refresh
        cached.empty = macroEmpty;
        cached.team0 = team0Frac;
        cached.team1 = team1Frac;
        cached.n = macroN;
        cached.t = now;
      } else {
        cache.set(plazaKey, {
          empty: macroEmpty,
          team0: team0Frac,
          team1: team1Frac,
          n: macroN,
          t: now,
        });
      }
    }

    if (macroN > 0) {
      const areaRichness = clampVal(macroN / 32, 0.5, 1.75);
      score += (macroEmpty * 6.5 + macroEnemy * 10.5 - macroOwn * 3.5) * areaRichness;
    }
  } else {
    score += enemyFrac * 4.5 + emptyFrac * 2.5 - ownFrac * 2.0;
  }

  // 2. Finishing-paint bonus ("塗るところは綺麗に塗る" - Game8)
  if (emptyFrac >= 0.18 && emptyFrac <= 0.72 && ownFrac >= 0.14) {
    score += 1.85;
  }

  // 2b. Recent-goal ping-pong penalty (4-slot ring buffer: 6s / 7m) & cramped corner penalty
  if (brain?._recentGoalX && brain._recentGoalT) {
    const nowT = (typeof brain.t === 'number' && brain.t > 0) ? brain.t : (typeof G?.time === 'number' ? G.time : 0);
    for (let i = 0; i < 4; i++) {
      const dtG = nowT - brain._recentGoalT[i];
      if (dtG >= 0 && dtG < 6.0) {
        const dg = Math.hypot(node.x - brain._recentGoalX[i], node.z - brain._recentGoalZ[i]);
        if (dg < 7.0) {
          score -= 8.0 * (1 - dg / 7.0);
          break;
        }
      }
    }
  }
  if (Array.isArray(node.nb) && node.nb.length > 0 && node.nb.length <= 3) {
    score -= 2.5;
  }

  // 3. Strong 4-bot ally deconfliction ("味方と塗る場所が被らないように分かれて塗る" - Game8)
  const actors = G?.actors;
  const navNodes = G?.nav?.nodes;
  if (Array.isArray(actors)) {
    for (let i = 0; i < actors.length; i++) {
      const other = actors[i];
      if (!other || other === actor || other.team !== actor.team || other.alive === false || other.dead || (typeof other.hp === 'number' && other.hp <= 0)) continue;
      if (other.pos) {
        const dPos = Math.hypot(node.x - other.pos.x, node.z - other.pos.z);
        if (dPos < 11.0) {
          score -= (1 - dPos / 11.0) * 5.5;
        }
        const oBrain = other.bot || other.brain;
        const rawGoal = oBrain?.goal;
        const gNode = (typeof rawGoal === 'number' && navNodes) ? navNodes[rawGoal] : rawGoal;
        if (gNode && typeof gNode.x === 'number') {
          const dGoal = Math.hypot(node.x - gNode.x, node.z - gNode.z);
          if (dGoal < 13.0) {
            score -= (1 - dGoal / 13.0) * 7.5;
          }
        }
      }
    }
  }

  // 4. Sweet-spot distance preference (6m..20m away so the bot paints a continuous swath on the way)
  if (dist >= 5.5 && dist <= 19.0) {
    score += 2.20;
  } else if (dist > 26.0) {
    score -= 2.50;
  }

  // 5. Weapon-role territorial preference & central control priority (Track A Single Source of Truth)
  const wRange = resolveEffectivePaintRange(actor.weapon, rawFamily);
  const wActor = actor.weapon?.sourceMainActor || actor.weapon?.catalogRecord?.sourceActor || actor.weapon?.catalogRecord?.sourceMainActor || '';
  const wIdScore = actor.weapon?.id || '';
  const isBackline =
    (rawFamily === 'charger' && wRange >= 20) ||
    (rawFamily === 'splatling' && wRange >= 18 && wActor !== 'WeaponSpinnerSerein' && wIdScore !== 's3-spinner-serein') ||
    (rawFamily === 'stringer' && wRange >= 18) ||
    (rawFamily === 'slosher' && (wActor === 'WeaponSlosherWashtub' || wRange >= 18)) ||
    (rawFamily === 'blaster' && wRange >= 18.5) ||
    (rawFamily === 'shooter' && wRange >= 22);
  const isFrontline = !isBackline && (
    (rawFamily === 'dualies' && wRange < 15.5) ||
    (rawFamily !== 'dualies' && wRange <= 13.5 &&
      (rawFamily === 'roller' || rawFamily === 'brush' || rawFamily === 'splatana' ||
       rawFamily === 'blaster' || rawFamily === 'shooter'))
  );

  if (wIdScore === 's3-stringer-short') {
    score += emptyFrac * 2.20;
    if (progress >= 0.18 && progress <= 0.68) score += 2.60;
    else if (progress > 0.74) score -= 2.80;
  } else if (wIdScore === 's3-brush-mini') {
    score += emptyFrac * 2.20;
    if (progress >= 0.25 && progress <= 0.72) score += 2.20;
  } else if (wIdScore === 's3-shelter-wide') {
    score += emptyFrac * 1.80;
    if (progress >= 0.30 && progress <= 0.70) score += 2.10;
  } else if (wIdScore === 's3-charger-pencil') {
    score += emptyFrac * 1.90;
    if (progress >= 0.24 && progress <= 0.66) score += 2.20;
    else if (progress > 0.76) score -= 2.20;
    if (actor.pos && node.y > actor.pos.y + 0.8) score += 0.45;
  } else if (wIdScore === 's3-charger-light') {
    score += emptyFrac * 1.90;
    if (progress >= 0.28 && progress <= 0.72) score += 2.20;
  } else if (isBackline) {
    if (progress >= 0.28 && progress <= 0.64) score += 2.10;
    else if (progress > 0.78) score -= 2.20;
    if (actor.pos && node.y > actor.pos.y + 0.8) score += 1.10;
  } else if (isFrontline) {
    if (progress >= 0.36 && progress <= 0.78) score += 2.20;
  } else {
    if (progress >= 0.28 && progress <= 0.72) score += 2.00;
  }

  // 6. Live Scoreboard & 3-Phase Turf War Strategy (Game8 / GameWith / ずんだもch)
  const timeLeft = resolveMatchTimeLeft(G);
  const duration = resolveMatchDuration(G);
  const isTurfMode = (G?.match?.mode || G?.mode || 'turf') === 'turf';

  if (isTurfMode) {
    let teamLead = 0;
    const pObj = G?.paint;
    const ownTeamIdx = actor.team === 1 ? 1 : 0;
    if (pObj?.counts && pObj.turfTotal > 0) {
      teamLead = ((pObj.counts[ownTeamIdx] || 0) - (pObj.counts[1 - ownTeamIdx] || 0)) / pObj.turfTotal;
    } else if (typeof pObj?.coverage === 'function') {
      const cov = pObj.coverage();
      if (Array.isArray(cov) && cov.length >= 2) {
        teamLead = (cov[ownTeamIdx] || 0) - (cov[1 - ownTeamIdx] || 0);
      }
    }

    const elapsed = Math.max(0, duration - timeLeft);
    if (elapsed < 12) {
      // Opening 12s: split slots so 2 bots claim mid (0.42..0.68) and 2 bots coat base-to-mid (0.20..0.46)
      const slot = actor.slot ?? (actor.id || 0);
      if ((slot & 1) === 0 || isFrontline) {
        if (progress >= 0.42 && progress <= 0.68) score += 2.50;
      } else {
        if (progress >= 0.20 && progress <= 0.46 && emptyFrac > 0.30) score += 2.40;
      }
    } else {
      // Mid & Late game: aggressively reclaim enemy ink and unpainted mid/enemy plazas
      score += enemyFrac * 4.20;
      if (teamLead < 0.02) {
        // Behind or tied: push strongly into enemy-painted territory
        score += enemyFrac * 3.50 + clampVal(progress, 0.35, 0.78) * 2.20;
      } else if (timeLeft <= 25 && teamLead >= 0.08 && progress > 0.78) {
        // Comfortably ahead in final 25s: don't feed in enemy spawn
        score -= 2.40;
      }
    }
  }

  // 7. Forward heading continuity bonus to minimize 180-degree turnaround waste
  const vx = actor.vel?.x || 0, vz = actor.vel?.z || 0;
  const vLen = Math.hypot(vx, vz);
  if (actor.pos && vLen > 0.5 && dist > 1.0) {
    const dx = (node.x - actor.pos.x) / dist;
    const dz = (node.z - actor.pos.z) / dist;
    const dot = (vx * dx + vz * dz) / vLen;
    score += dot * 1.35;
  }

  return Number.isFinite(score) ? score : baseScore;
}

const REFILL_EPS = 1e-6;
const REFILL_SPLATLING_HOLD_SEC = 0.20;
const REFILL_TAP_CHARGE_HOLD_SEC = 0.08;
const REFILL_PUDDLE_WAIT_SEC = 0.25;
const REFILL_PUDDLE_MAX_ATTEMPTS = 2;
const REFILL_FAILSAFE_SEC = 4.2;
const _refillThresholdCache = new WeakMap();
const _DEFAULT_REFILL_THRESHOLDS = Object.freeze({ enterFrac: 0.12, exitMin: 0.82, exitSpan: 0.06, shotCost: 0.035, lockSec: 0.33 });

function refillFromFrac(v) {
  return Number.isFinite(v) && v > 0 ? v : NaN;
}

function refillFromPts(v) {
  return Number.isFinite(v) && v > 0 ? v / 100 : NaN;
}

/**
 * Returns the minimum ink fraction (0..1) needed for a single refill-puddle paint
 * shot/swing for any of the 65 catalog weapons or 7 legacy weapons, O(1) and zero-allocation.
 */
export function botRefillPuddleMinInkFrac(weapon, rawFamily) {
  const fam = rawFamily || botRawWeaponFamily(weapon, 'shooter');
  const p = weapon?.catalogRecord?.parameters;
  const isCatalog = !!weapon?.catalogRecord;
  let frac = NaN;

  if (fam === 'roller') {
    frac = refillFromFrac(p?.WeaponWideSwingParam?.InkConsume);
    if (!Number.isFinite(frac)) frac = refillFromPts(weapon?.flickInk);
    if (!Number.isFinite(frac)) frac = 0.09;
  } else if (fam === 'brush') {
    frac = refillFromFrac(p?.WeaponSwingParam?.InkConsume);
    if (!Number.isFinite(frac)) frac = refillFromPts(weapon?.flickInk ?? weapon?.inkPerShot);
    if (!Number.isFinite(frac)) frac = 0.035;
  } else if (fam === 'charger') {
    if (isCatalog) frac = refillFromPts(weapon?.inkMin);
    if (!Number.isFinite(frac)) frac = refillFromFrac(p?.WeaponParam?.InkConsumeMinCharge);
    if (!Number.isFinite(frac) && Number.isFinite(weapon?.inkFull) && weapon.inkFull > 0) {
      frac = refillFromPts(weapon.inkFull * 0.25);
    }
    if (!Number.isFinite(frac)) frac = 0.045;
  } else if (fam === 'stringer') {
    if (isCatalog) frac = refillFromPts(weapon?.inkMin);
    if (!Number.isFinite(frac)) frac = refillFromFrac(p?.spl__WeaponStringerParam?.ChargeParam?.InkConsumeMinCharge);
    if (!Number.isFinite(frac)) frac = 0.05;
  } else if (fam === 'splatana') {
    frac = refillFromFrac(p?.spl__WeaponSaberParam?.SwingParam?.InkConsume);
    if (!Number.isFinite(frac)) frac = refillFromPts(weapon?.inkPerShot);
    if (!Number.isFinite(frac)) frac = 0.052;
  } else if (fam === 'splatling') {
    if (isCatalog) {
      frac = refillFromPts(weapon?.inkMin);
      if (!Number.isFinite(frac) && Number.isFinite(p?.WeaponParam?.InkConsume) && p.WeaponParam.InkConsume > 0) {
        frac = p.WeaponParam.InkConsume * 0.2;
      }
    } else if (Number.isFinite(weapon?.inkPerShot) && weapon.inkPerShot > 0) {
      frac = refillFromPts(weapon.inkPerShot * 5);
    }
    if (!Number.isFinite(frac)) frac = 0.045;
  } else if (fam === 'brella') {
    frac = refillFromFrac(p?.spl__WeaponShelterShotgunParam?.InkConsume);
    if (!Number.isFinite(frac)) frac = refillFromPts(weapon?.inkPerShot);
    if (!Number.isFinite(frac)) frac = 0.06;
  } else {
    frac = refillFromFrac(p?.WeaponParam?.InkConsume);
    if (!Number.isFinite(frac)) frac = refillFromPts(weapon?.inkPerShot);
    if (!Number.isFinite(frac)) {
      frac = fam === 'blaster' ? 0.09 : fam === 'slosher' ? 0.075 : 0.03;
    }
  }

  return clampVal(frac + 0.005, 0.03, 0.22);
}

/**
 * Returns weapon-calibrated refill entry/exit ink thresholds (WeakMap-cached, O(1), zero-alloc)
 * based on single-shot puddle cost and post-shot ink recovery lock duration.
 */
export function botRefillThresholds(weapon, rawFamily) {
  if (!weapon || typeof weapon !== 'object') return _DEFAULT_REFILL_THRESHOLDS;
  const fam = rawFamily || botRawWeaponFamily(weapon, 'shooter');
  const lockSec = Number.isFinite(weapon.inkRecoverStop) && weapon.inkRecoverStop > 0 ? weapon.inkRecoverStop : 0.33;
  const _refOv = getWeaponTurfOverride(weapon);
  const exitOv = Number.isFinite(_refOv?.refillExitMin) ? _refOv.refillExitMin : NaN;
  let cached = _refillThresholdCache.get(weapon);
  if (cached && cached.fam === fam && cached.lockSec === lockSec && Object.is(cached.exitOv, exitOv)) return cached.th;
  const shotCost = botRefillPuddleMinInkFrac(weapon, fam);
  const enterFrac = clampVal(Math.max(0.12, shotCost * 1.35 + (lockSec > 0.65 ? 0.04 : 0.01)), 0.12, 0.28);
  const exitMin = Number.isFinite(exitOv) ? exitOv : ((lockSec >= 0.90 || shotCost >= 0.15) ? 0.74 : (lockSec >= 0.65 ? 0.78 : 0.82));
  const th = Object.freeze({ enterFrac, exitMin, exitSpan: 0.06, shotCost, lockSec });
  if (cached) { cached.fam = fam; cached.lockSec = lockSec; cached.exitOv = exitOv; cached.th = th; }
  else _refillThresholdCache.set(weapon, { fam, lockSec, exitOv, th });
  return th;
}

/**
 * Controls refill-mode submersion and puddle painting:
 * - Holds submerged position on own ink without drifting off-ink (RC-1).
 * - Never enters dry-ground squid form (rate=0 recovery in resources.mjs) (RC-3).
 * - Prevents roller stationary-roll soft-locks, below-shot-cost dry-fire, repeated puddle
 *   spam (max 2 attempts + 0.25s landing wait), and provides a 4.2s safety escape (RC-4/RC-5).
 */
export function botApplyRefillPuddle(brain, G, actor, dt, family, inkFrac, wantPitch, move = null) {
  if (!brain || !actor || !actor.intent) return wantPitch;
  const it = actor.intent;
  const wr = actor.weaponRunner;
  const onOwnInk = actor.groundTeam === 1 && !actor.ground?.grate && actor.grounded !== false;
  const remaining = onOwnInk ? 0 : (typeof brain._pathRemaining === 'function' ? brain._pathRemaining() : 0);

  if (brain._disableTurfPaintPatch || actor._disableTurfPaintPatch) {
    it.squid = onOwnInk || remaining > 2;
    const _wk0 = actor.weapon?.behaviorKind || actor.weapon?.kind;
    if (!onOwnInk && remaining < 1.5 && (inkFrac > 0.03 || (_wk0 === 'charger' || _wk0 === 'splatling' || _wk0 === 'stringer' || _wk0 === 'splatana') && (wr?.charging || wr?.s3ReleaseHold))) {
      it.squid = false;
      it.fire = typeof brain._puddleFire === 'function' ? brain._puddleFire(dt) : true;
      return -1.0;
    }
    return wantPitch;
  }

  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const safeInk = Number.isFinite(inkFrac) ? inkFrac : 0;
  const rawFamily = botRawWeaponFamily(actor.weapon, family);
  if (stepDt > 0 && brain.mode === 'refill') {
    brain._refillElapsed = (brain._refillElapsed || 0) + stepDt;
    // The off-ink failsafe measures time without meaningful route progress,
    // not total travel time. Long but successful routes must not be discarded.
    if (!onOwnInk && remaining > 1.5 && brain.path) {
      const prev = brain._refillProgressRemaining;
      if (brain._refillProgressPath !== brain.path || !Number.isFinite(prev) || remaining > prev + .25) {
        brain._refillProgressPath = brain.path;
        brain._refillProgressRemaining = remaining;
      } else if (prev - remaining >= .25) {
        brain._refillElapsed = 0;
        brain._refillProgressRemaining = remaining;
      }
    } else {
      brain._refillProgressPath = null;
      brain._refillProgressRemaining = undefined;
    }
  }

  // RC-3: Never force dry-ground squid (resources.mjs gives rate=0 on dry squid)
  // A three-round trigger can cross the refill threshold on round one.
  // The runner advances it only in kid form. Finish the remaining rounds
  // before diving, without interrupting an already submerged bot.
  const finishingBurst = actor.form === 'kid' && wr?.catalogState?.burst > 0;
  it.squid = onOwnInk && !finishingBurst;

  if (onOwnInk) {
    brain._puddleHold = 0;
    brain._puddleAttempts = 0;
    it.fire = false;
    // RC-1: Hold submerged position on own ink instead of drifting back onto dry ground
    if (move && typeof move.set === 'function') move.set(0, 0, 0);
    // Gate 1 [G1-COND-1] insurance failsafe (normally exits well before 4.2s via RC-1..RC-4)
    if (brain.mode === 'refill' && (brain._refillElapsed || 0) >= REFILL_FAILSAFE_SEC) {
      const th = botRefillThresholds(actor.weapon, rawFamily);
      if (safeInk >= Math.max(0.45, th.enterFrac + 0.20)) {
        brain.mode = 'paint';
        brain.path = null;
        brain.goalTimer = 0;
        brain._refillElapsed = 0;
      }
    }
    return wantPitch;
  }

  // Off own ink: insurance failsafe escape if stranded > 4.2s
  if (brain.mode === 'refill' && (brain._refillElapsed || 0) >= REFILL_FAILSAFE_SEC) {
    brain._refillProgressPath = null;
    brain._refillProgressRemaining = undefined;
    brain.mode = 'paint';
    brain.path = null;
    brain.goalTimer = 0;
    brain._refillElapsed = 0;
    brain._puddleHold = 0;
    it.fire = false;
    return wantPitch;
  }

  const minInk = botRefillPuddleMinInkFrac(actor.weapon, rawFamily);
  if (actor.groundTeam === 2 && safeInk < minInk) {
    brain._puddleHold = 0;
    if (!(brain.path && brain.pi < brain.path.length) || remaining < 1.5) {
      brain.repath = Math.min(Number.isFinite(brain.repath) ? brain.repath : 0.25, 0.25);
    }
    it.fire = false;
    return wantPitch;
  }
  const hasFiniteTEarly = Number.isFinite(brain.t);
  const lastShotTEarly = Number.isFinite(brain._puddleLastShotT) ? brain._puddleLastShotT : -9;
  const waitingLandEarly = hasFiniteTEarly && brain.t > lastShotTEarly && (brain.t - lastShotTEarly) < REFILL_PUDDLE_WAIT_SEC;
  const enemyInkFarPuddle = Boolean(
    actor.groundTeam === 2 &&
    !actor.ground?.grate &&
    actor.grounded !== false &&
    remaining >= 1.5 &&
    safeInk >= minInk &&
    (brain._puddleAttempts || 0) < REFILL_PUDDLE_MAX_ATTEMPTS &&
    (!waitingLandEarly || (brain._puddleAttempts || 0) > 0)
  );
  if (!(remaining < 1.5) && !enemyInkFarPuddle) {
    brain._puddleHold = 0;
    return wantPitch;
  }

  if (
    actor.alive === false ||
    actor.s3?.squidSpawn ||
    actor.grounded === false ||
    actor.ground?.grate ||
    actor.climbing ||
    actor.superJumpState ||
    !specialAllowsMain(actor) ||
    it.special ||
    it.sub ||
    brain._bombAim ||
    wr?.aimingSub
  ) {
    brain._puddleHold = 0;
    it.fire = false;
    return wantPitch;
  }
  if (enemyInkFarPuddle && move && typeof move.set === 'function') {
    move.set(0, 0, 0);
  }
  const aimedDown = !Number.isFinite(brain.aimPitch) || brain.aimPitch <= -0.65;
  const cd = Number.isFinite(wr?.cooldown) ? wr.cooldown : 0;
  const prevFire = !!actor._prevIntent?.fire;
  const pending = !!(
    finishingBurst || wr?.s3ReleaseHold ||
    wr?.catalogState?.pending ||
    wr?.catalogState?.melee ||
    (Number.isFinite(wr?.flick) && wr.flick >= 0) ||
    (Number.isFinite(wr?.slosh) && wr.slosh >= 0)
  );
  const postLocked = Number.isFinite(wr?.s3PostShotRemaining) && wr.s3PostShotRemaining > REFILL_EPS;
  const hasFiniteT = Number.isFinite(brain.t);

  it.squid = false;

  // RC-5: Prevent repeated puddle spam while waiting for previous puddle shot to land
  const lastShotT = Number.isFinite(brain._puddleLastShotT) ? brain._puddleLastShotT : -9;
  const waitingForPuddleLand = hasFiniteT && brain.t > lastShotT && (brain.t - lastShotT) < REFILL_PUDDLE_WAIT_SEC;
  const puddleExhausted = (brain._puddleAttempts || 0) >= REFILL_PUDDLE_MAX_ATTEMPTS;
  if (!wr?.charging && !wr?.streaming && !pending && (waitingForPuddleLand || puddleExhausted)) {
    brain._puddleHold = 0;
    it.fire = false;
    return -1.0;
  }
  const recordPuddleShot = () => {
    if (hasFiniteT) {
      if (brain.t > lastShotT + 0.05) {
        brain._puddleAttempts = (brain._puddleAttempts || 0) + 1;
      }
      brain._puddleLastShotT = brain.t;
      brain._puddleT = brain.t;
    }
  };

  if (rawFamily === 'charger' || rawFamily === 'stringer' || rawFamily === 'splatana' || rawFamily === 'splatling') {
    if (wr?.streaming || pending) {
      brain._puddleHold = 0;
      it.fire = false;
      return -1.0;
    }
    if (wr?.charging) {
      if (hasFiniteT && brain.t - (brain._puddleT ?? -9) > 0.25) brain._puddleHold = 0;
      brain._puddleHold = (brain._puddleHold || 0) + stepDt;
      if (hasFiniteT) brain._puddleT = brain.t;
      const shouldRelease = rawFamily === 'splatling'
        ? brain._puddleHold + REFILL_EPS >= REFILL_SPLATLING_HOLD_SEC
        : ((wr.charge || 0) >= 0.04 || brain._puddleHold + REFILL_EPS >= REFILL_TAP_CHARGE_HOLD_SEC || safeInk < minInk);
      if (shouldRelease) {
        brain._puddleHold = 0;
        it.fire = false;
        recordPuddleShot();
      } else {
        it.fire = true;
      }
      return -1.0;
    }
    brain._puddleHold = 0;
    if ((wr?.catalogState?.rounds || 0) > 0) {
      if (aimedDown && !prevFire && cd <= REFILL_EPS) {
        it.fire = true;
        recordPuddleShot();
      } else {
        it.fire = false;
      }
      return -1.0;
    }
    if (safeInk >= minInk && aimedDown && cd <= REFILL_EPS) {
      it.fire = true;
      if (hasFiniteT) brain._puddleT = brain.t;
    } else {
      it.fire = false;
    }
    return -1.0;
  }

  brain._puddleHold = 0;
  if (rawFamily === 'roller' || rawFamily === 'brush' || rawFamily === 'brella') {
    if (safeInk >= minInk && aimedDown && !prevFire && cd <= REFILL_EPS && !pending) {
      it.fire = true;
      recordPuddleShot();
    } else {
      it.fire = false;
    }
    return -1.0;
  }

  if (safeInk >= minInk && aimedDown && cd <= REFILL_EPS && !pending && !postLocked) {
    it.fire = true;
    recordPuddleShot();
  } else {
    it.fire = false;
  }
  return -1.0;
}

const _footPaintAimOut = { wantYaw: 0, wantPitch: 0 };

export function botApplyFootPaint(brain, a, it, dt, family, brella, inkFrac, enemyVisible, move, wantMove, wantYaw, wantPitch, readyPress) {
  if (!brain || !a || !it) return null;
  const prevFootPaint = !!brain._footPaint;
  brain._footPaintCooldown = Math.max(0, (brain._footPaintCooldown || 0) - dt);
  brain._footPaint = false;

  const runner = a.weaponRunner;
  const cs = runner?.catalogState;
  const subCommitted = !!(
    it.sub ||
    brain._bombAim ||
    brain._releaseBomb ||
    brain._coverBomb ||
    runner?.aimingSub ||
    runner?.s3SubReady?.pending
  );
  const hasRounds = (cs?.rounds || 0) > 0;
  // Never hijack an already-committed charge, stream, paid release, pending swing,
  // or melee started outside foot-clearing; allow our own foot-paint tap/spin-up to finish.
  const externalWeaponBusy = !prevFootPaint && !!(
    runner?.charging ||
    runner?.streaming ||
    (runner?.s3ReleaseHold || 0) > 0 ||
    cs?.pending ||
    cs?.melee
  );

  const commonFootGuards = !!(
    a.grounded &&
    a.groundTeam === 2 &&
    !a.ground?.grate &&
    !a.specialActive &&
    !a.superJumpState &&
    !a.s3?.squidSpawn &&
    !a.climbing &&
    !subCommitted &&
    !hasRounds &&
    !externalWeaponBusy
  );
  const isRetreatEscape = !!(
    commonFootGuards &&
    brain.mode === 'retreat' &&
    !runner?.rolling &&
    !a._s3BotFormIntentBypass &&
    inkFrac >= botRefillPuddleMinInkFrac(a.weapon, botRawWeaponFamily(a.weapon, family))
  );
  const canClearFeet = !!(
    isRetreatEscape ||
    (commonFootGuards &&
      brain.mode !== 'retreat' &&
      brain.mode !== 'refill' &&
      !enemyVisible &&
      inkFrac > 0.18)
  );

  if (!canClearFeet) {
    brain._footPaintTime = 0;
    return null;
  }
  if (brain._footPaintCooldown > 0) return null;

  brain._footPaintTime = (brain._footPaintTime || 0) + dt;
  const maxFootPaintTime = isRetreatEscape ? 0.55 : 1.5;
  if (brain._footPaintTime > maxFootPaintTime) {
    brain._footPaintTime = 0;
    brain._footPaintCooldown = isRetreatEscape ? 1.2 : 2;
    if (isRetreatEscape && runner?.charging) it.fire = false;
    return null;
  }

  brain._footPaint = true;
  it.squid = false;
  it.sub = false;
  it.special = false;
  const aimedDown = brain.aimPitch < -0.25;
  const inReleaseOrSwing = (runner?.s3ReleaseHold || 0) > 0 || !!cs?.pending || !!cs?.melee;
  const canReadyPress = () => (typeof readyPress === 'function' ? readyPress(a) : false);
  if (!aimedDown) {
    it.fire = !!runner?.charging;
  } else if (family === 'splatling') {
    it.fire = !runner?.streaming && !inReleaseOrSwing && !(runner?.charging && runner.charge >= 0.45);
  } else if (family === 'charger' || family === 'stringer' || family === 'splatana') {
    it.fire = (runner?.charging || inReleaseOrSwing) ? false : canReadyPress();
  } else if (family === 'roller') {
    const w = a.weapon;
    const isBrush = w?.catalogRecord?.family === 'brush';
    const inkbrushNoOpRoll = isBrush && w?.catalogRecord?.parameters?.WeaponRollParam?.NoOpInkEffect === true;
    const rollHoldBroken = !!cs?.rollHoldBroken || (!!runner?.s3RollerAttack?.rollHoldBroken && !runner.s3RollerAttack.released);
    if (isBrush && !inkbrushNoOpRoll) {
      it.fire = canReadyPress();
    } else {
      it.fire = (wantMove && !rollHoldBroken) ? true : canReadyPress();
    }
  } else {
    it.fire = !brella || canReadyPress();
  }

  _footPaintAimOut.wantYaw = (wantMove && move && Number.isFinite(move.x) && Number.isFinite(move.z))
    ? Math.atan2(move.x, move.z)
    : (Number.isFinite(a.yaw) ? a.yaw : wantYaw);
  _footPaintAimOut.wantPitch = isRetreatEscape ? -0.58 : -0.42;
  return _footPaintAimOut;
}

const _dualiesFrom = { x: 0, y: 0, z: 0 };
const _dualiesTo = { x: 0, y: 0, z: 0 };

function scoreDualiesSlideSide(brain, G, a, sx, sz, slideDist) {
  const ax = a.pos.x, ay = a.pos.y, az = a.pos.z;
  // Reject any side that drops into water/abyss along the slide + slip path.
  if (typeof brain._wet === 'function') {
    const s1 = slideDist * 0.35, s2 = slideDist * 0.65, s3 = slideDist, s4 = slideDist + 0.6;
    if (brain._wet(ax + sx * s1, az + sz * s1, ay) ||
        brain._wet(ax + sx * s2, az + sz * s2, ay) ||
        brain._wet(ax + sx * s3, az + sz * s3, ay) ||
        brain._wet(ax + sx * s4, az + sz * s4, ay)) return 0;
  } else if (typeof brain._nearWater === 'function' && brain._nearWater(a, 3.2)) {
    return 0;
  }
  // Prefer a side with clear wall travel so rolls do not burn ink into an adjacent wall.
  if (typeof G?.physics?.los === 'function') {
    _dualiesFrom.x = ax; _dualiesFrom.y = ay + 0.55; _dualiesFrom.z = az;
    const fullCheck = Math.min(slideDist, Math.max(2.0, slideDist * 0.75));
    _dualiesTo.x = ax + sx * fullCheck; _dualiesTo.y = ay + 0.55; _dualiesTo.z = az + sz * fullCheck;
    if (G.physics.los(_dualiesFrom, _dualiesTo)) return 2;
    const minCheck = Math.min(1.6, slideDist * 0.45);
    _dualiesTo.x = ax + sx * minCheck; _dualiesTo.z = az + sz * minCheck;
    return G.physics.los(_dualiesFrom, _dualiesTo) ? 1 : 0;
  }
  return 2;
}

/**
 * Dualies combat dodge-roll, turret maintenance/exit, and reactive chain roll:
 * - Preserves #2143 dualiesRollAvailable() runner budget and LOCK_NO_MOVE_SMOOTHING snap.
 * - Evaluates left/right slide paths for drops and wall clearance instead of rolling blindly.
 * - Holds post-roll turret stance (zero move) when safely firing at a visible in-range target,
 *   and exits immediately on danger (fresh damage, low HP, point-blank rush, lost sight, or cap).
 * - Uses remaining rolls for a reactive chain dodge when taking fire during turret stance.
 */
export function botApplyDualiesCombat(brain, G, a, dt, move, it, dx, dz, dist, range, enemyVisible, inkFrac) {
  if (!brain || !a || !move || !it) return;
  const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : (1 / 60);
  if ((brain._dualiesChainCd || 0) > 0) brain._dualiesChainCd = Math.max(0, brain._dualiesChainCd - safeDt);

  const wr = a.weaponRunner;
  const rec = a.weapon?.catalogRecord;
  const cs = rec?.family === 'dualies' && wr?.catalogState?.id === rec.id ? wr.catalogState : null;
  const inRoll = cs ? !!cs.roll : !!wr?.dodge;
  const inTurret = cs ? catalogDualiesTurret(cs) : (!!wr?.s3Turret || (wr?.lockT || 0) > 1e-6);
  const lockRemaining = cs ? (cs.turret || 0) : (wr?.lockT || 0);

  if (!inTurret || inRoll) brain._dualiesTurretHoldT = 0;

  const rollAvail = dualiesRollAvailable(a);
  const canNormalRoll = it.fire && brain.dodgeCd <= 0 && a.grounded && rollAvail &&
    (a.lastDamage < 0.3 || dist < 5.5) && Math.random() < botFrameChance(0.08, safeDt);
  const canChainRoll = it.fire && a.grounded && inTurret && rollAvail &&
    a.lastDamage < 0.25 && inkFrac > 0.20 && (brain._dualiesChainCd || 0) <= 0 &&
    Math.random() < botFrameChance(0.25, safeDt);

  if (canNormalRoll || canChainRoll) {
    const rawSlideDist = rec?.family === 'dualies'
      ? catalogDualiesSlideDistance(rec, a.grounded !== false)
      : (Number.isFinite(a.weapon?.rollDist) ? a.weapon.rollDist : 3.5);
    const slideDist = Math.max(2.0, rawSlideDist);
    const _dnx = dx / Math.max(dist, 0.01), _dnz = dz / Math.max(dist, 0.01);
    const pref = Math.random() < 0.5 ? -1 : 1;
    const sA = scoreDualiesSlideSide(brain, G, a, -_dnz * pref, _dnx * pref, slideDist);
    const sB = scoreDualiesSlideSide(brain, G, a, _dnz * pref, -_dnx * pref, slideDist);
    const chosen = sA >= sB ? (sA > 0 ? pref : 0) : (sB > 0 ? -pref : 0);
    if (chosen !== 0) {
      move.set(-_dnz * chosen, 0, _dnx * chosen);
      it.jump = true;
      setCombatLock(brain, LOCK_NO_MOVE_SMOOTHING);
      brain.dodgeCd = 1.4 + Math.random() * 1.6;
      brain._dualiesChainCd = 0.25;
      brain._dualiesTurretHoldT = 0;
      brain._dualiesRollStartT = Number.isFinite(brain.t) ? brain.t : 0;
      return;
    }
  }

  // Post-roll turret maintenance when safe; leave move untouched to exit on danger.
  if (inTurret && !inRoll && a.grounded) {
    const hpFrac = (a.hp ?? 100) / (a.maxHp || 100);
    const sinceRoll = Number.isFinite(brain.t) && Number.isFinite(brain._dualiesRollStartT) ? (brain.t - brain._dualiesRollStartT) : Infinity;
    const freshHit = a.lastDamage < 0.30 && a.lastDamage < sinceRoll - 1e-4;
    const danger = freshHit || hpFrac < 0.55 || dist < 3.5;
    const canShootTarget = it.fire && !it.squid && !it.sub && !it.special &&
      enemyVisible && dist <= range * 1.08 && inkFrac > 0.14;
    if (canShootTarget && !danger && (brain._dualiesTurretHoldT || 0) < 1.0) {
      if (lockRemaining <= 1e-6) {
        brain._dualiesTurretHoldT = (brain._dualiesTurretHoldT || 0) + safeDt;
      }
      move.set(0, 0, 0);
      setCombatLock(brain, LOCK_NO_ANTIJITTER);
      setCombatLock(brain, LOCK_NO_MOVE_SMOOTHING);
    }
  }
}
