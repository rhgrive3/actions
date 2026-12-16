// Dedicated Splatoon 3 Brella (シェルター系) Bot AI module (turf painting & combat).
// Pure AI input, spacing, guard/purge timing, and tap-fire rhythm control —
// zero weapon stat edits, zero aimError manipulation, zero wall-hack peeking.
//
// Grounded in Splatoon 3 Wiki* & INKWAVE catalog 11.3.0 physics (BRELLA_MEASURED / main-weapon-catalog.mjs):
// - パラシェルター (s3-shelter-normal / WeaponShelterNormal):
//   https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%91%E3%83%A9%E3%82%B7%E3%82%A7%E3%83%AB%E3%82%BF%E3%83%BC
//   repeat 29F (0.483s), startup 10F, open 13F (0.217s), launch 107F (1.783s, total hold ~2.0s),
//   HP 500, ink 5.0%/shot & 30%/purge, naked 330F (5.5s). Preserves high-tempo tap-fire
//   for turf & combat, adding only brief post-hit reactive guard + strafe shift (射線ずらし).
// - キャンピングシェルター (s3-shelter-wide / WeaponShelterWide):
//   https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%82%AD%E3%83%A3%E3%83%B3%E3%83%94%E3%83%B3%E3%82%B0%E3%82%B7%E3%82%A7%E3%83%AB%E3%82%BF%E3%83%BC
//   repeat 51F (0.850s), startup 12F, open 46F (0.767s), launch 57F (0.950s, total hold ~1.92s),
//   HP 700 (0.6x launched dmg), ink 11.0%/shot & 23%/purge, naked 340F (5.67s), max 119 dmg (1-shot).
//   Uses wide canopy purges in open turf lanes & mid-range duels, squid steps between slow 51F shots,
//   and immediate close-range tap-fire for 1-shot kills.
// - スパイガジェット (s3-shelter-compact / WeaponShelterCompact):
//   https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%82%B9%E3%83%91%E3%82%A4%E3%82%AC%E3%82%B8%E3%82%A7%E3%83%83%E3%83%88
//   repeat 26F (0.433s), startup 10F, open 11F (0.183s), launch Infinity (IsCanopyShot=false),
//   HP 200, ink 3.7%/shot & 0%/open, naked 222F (3.7s), continuous auto-fire while canopy is open.
//   Holds fire for continuous shielded 26F firing + fast 0.72 strafing; kites defensively when canopy breaks.
// - 24式張替傘 (s3-shelter-focus / WeaponShelterFocus):
//   https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/24%E5%BC%8F%E5%BC%B5%E6%9B%BF%E5%82%98%E3%83%BB%E7%94%B2
//   repeat 34F (0.567s), startup 10F, open 11F (0.183s), launch 27F (0.450s, total hold ~0.80s),
//   HP 150, ink 6.0%/shot & 15%/purge, naked 130F (2.17s), tight 3.0 deg spread & 90 dmg (2-shot).
//   Weaves rapid low-cost purges for lane painting and mid-range skirmish pressure with longer spacing.

import { botRawWeaponFamily } from './bot-turf-paint.mjs';
import * as _turfPaintMod from './bot-turf-paint.mjs';

const HZ = 60;
import { specialAllowsMain } from './bot-special-movement.mjs';

const EPS = 1e-6;

// State machine modes (primitive ints for O(1), zero-allocation state updates)
const MODE_TAP = 0;
const MODE_GUARD = 1;
const MODE_PURGE = 2;
const MODE_RELEASE = 3;

// Reactive guard hold. The catalog runner (main-weapon-catalog.mjs brella())
// starts the canopy clock at -startup on the admitted press and opens it once
// the held clock reaches +open, so the hold has to cover startup + open before
// the canopy exists at all; the catch window is the time it then stays up.
const GUARD_CATCH_S = 0.14;
function withGuardHold(arch) {
  return Object.freeze({
    ...arch,
    combatGuardHoldS: arch.combatUseGuard ? arch.startupS + arch.openS + GUARD_CATCH_S : 0,
  });
}

const CTX_NONE = 0;
const CTX_PAINT = 1;
const CTX_COMBAT = 2;

export const BRELLA_ARCHETYPES = Object.freeze({
  normal: withGuardHold({
    key: 'normal',
    weaponId: 's3-shelter-normal',
    sourceActor: 'WeaponShelterNormal',
    repeatS: 29 / HZ,
    startupS: 10 / HZ,
    openS: 13 / HZ,
    launchS: 107 / HZ,
    nakedS: 330 / HZ,
    canopyHp: 500,
    continuousAutoFire: false,
    canPurge: true,
    // Turf painting: preserve high-performing pure tap-fire cadence (no slow 2.0s / 30% ink purges)
    paintUsePurge: false,
    paintPurgeMinInk: 1.0,
    paintPurgeMaxOwn: 0.0,
    paintPurgeCdS: 99,
    paintInkFloor: 0.10,
    paintStrafeBias: 0.0,
    // Combat: preserve tap-fire DPS, add brief reactive post-hit guard + strafe shift (射線ずらし)
    combatUseGuard: true,
    // combatGuardHoldS: (10 + 13) / 60 + 0.14 = 0.523s (withGuardHold); well below the 2.0s purge
    combatGuardMinInk: 0.32,
    combatGuardMinHp: 140,
    combatGuardCdS: 1.15,
    combatUsePurge: false,
    combatPurgeMinDistFrac: 0.0,
    combatPurgeMaxDistFrac: 0.0,
    combatPurgeMinInk: 1.0,
    combatPurgeCdS: 99,
    purgeMaxHoldS: 0.44,
    engageRangeFrac: 1.05,
    prefMinDistFrac: 0.42,
    prefMaxDistFrac: 0.72,
    combatSwimApproachFrac: 0.72,
    combatSwimBetweenShots: false,
    combatStrafeWeight: 0.72,
    nakedRetreatHp: 72,
  }),
  wide: Object.freeze({
    key: 'wide',
    weaponId: 's3-shelter-wide',
    sourceActor: 'WeaponShelterWide',
    repeatS: 51 / HZ,
    startupS: 12 / HZ,
    openS: 46 / HZ,
    launchS: 57 / HZ,
    nakedS: 340 / HZ,
    canopyHp: 700,
    continuousAutoFire: false,
    canPurge: true,
    // Turf painting: wide 2.4m-radius canopy purge (~47p) + squid steps between slow 51F shots
    paintUsePurge: true,
    paintPurgeMinInk: 0.74,
    paintPurgeMaxOwn: 0.62,
    paintPurgeCdS: 6.5,
    paintInkFloor: 0.11,
    paintStrafeBias: 0.0,
    // Combat: mid-range tent purge -> advance behind canopy -> close-range 119dmg 1-shot tap-fire
    combatUseGuard: false,       // 46F (0.767s) open is too slow for reactive micro-guard; commit to purge
    combatGuardHoldS: 0.0,
    combatGuardMinInk: 1.0,
    combatGuardMinHp: 200,
    combatGuardCdS: 99,
    combatUsePurge: true,
    combatPurgeMinDistFrac: 0.70,
    combatPurgeMaxDistFrac: 1.25,
    combatPurgeMinInk: 0.50,
    combatPurgeCdS: 2.4,
    purgeMaxHoldS: 2.05,         // (12 + 46 + 57) / 60 = 1.917s + 0.13s safety margin
    engageRangeFrac: 1.08,
    prefMinDistFrac: 0.34,
    prefMaxDistFrac: 0.54,
    combatSwimApproachFrac: 0.68,
    combatSwimBetweenShots: true,
    combatStrafeWeight: 0.55,
    nakedRetreatHp: 50,
  }),
  compact: Object.freeze({
    key: 'compact',
    weaponId: 's3-shelter-compact',
    sourceActor: 'WeaponShelterCompact',
    repeatS: 26 / HZ,
    startupS: 10 / HZ,
    openS: 11 / HZ,
    launchS: Infinity,
    nakedS: 222 / HZ,
    canopyHp: 200,
    continuousAutoFire: true,    // Unique: holds fire to auto-shoot at 26F while canopy stays open
    canPurge: false,
    // Turf painting: continuous shielded auto-fire + nimble lateral strafing
    paintUsePurge: false,
    paintPurgeMinInk: 1.0,
    paintPurgeMaxOwn: 0.0,
    paintPurgeCdS: 99,
    paintInkFloor: 0.22,
    paintStrafeBias: 0.0,
    // Combat: continuous shielded auto-fire while canopy intact; defensive kiting when canopy breaks
    combatUseGuard: false,
    combatGuardHoldS: 0.0,
    combatGuardMinInk: 1.0,
    combatGuardMinHp: 0,
    combatGuardCdS: 99,
    combatUsePurge: false,
    combatPurgeMinDistFrac: 0.0,
    combatPurgeMaxDistFrac: 0.0,
    combatPurgeMinInk: 1.0,
    combatPurgeCdS: 99,
    purgeMaxHoldS: 0.0,
    engageRangeFrac: 1.08,
    prefMinDistFrac: 0.42,
    prefMaxDistFrac: 0.74,
    combatSwimApproachFrac: 0.85,
    combatSwimBetweenShots: false,
    combatStrafeWeight: 0.88,
    nakedRetreatHp: 58,
  }),
  focus: withGuardHold({
    key: 'focus',
    weaponId: 's3-shelter-focus',
    sourceActor: 'WeaponShelterFocus',
    repeatS: 34 / HZ,
    startupS: 10 / HZ,
    openS: 11 / HZ,
    launchS: 27 / HZ,
    nakedS: 130 / HZ,
    canopyHp: 150,
    continuousAutoFire: false,
    canPurge: true,
    // Turf painting: rapid 0.80s / 15%-ink purges (2.17s rebuild) woven into tight tap-fire painting
    paintUsePurge: true,
    paintPurgeMinInk: 0.40,
    paintPurgeMaxOwn: 0.68,
    paintPurgeCdS: 1.8,
    paintInkFloor: 0.11,
    paintStrafeBias: 0.0,
    // Combat: longer mid-range spacing (tight 3 deg spread, 90 dmg) + fast purge & brief guard
    combatUseGuard: true,
    // combatGuardHoldS: (10 + 11) / 60 + 0.14 = 0.490s (withGuardHold); below the 0.80s launch
    combatGuardMinInk: 0.28,
    combatGuardMinHp: 60,
    combatGuardCdS: 0.95,
    combatUsePurge: true,
    combatPurgeMinDistFrac: 0.72,
    combatPurgeMaxDistFrac: 1.15,
    combatPurgeMinInk: 0.36,
    combatPurgeCdS: 3.00,
    purgeMaxHoldS: 0.92,         // (10 + 11 + 27) / 60 = 0.80s + 0.12s safety margin
    engageRangeFrac: 1.10,
    prefMinDistFrac: 0.72,
    prefMaxDistFrac: 1.02,
    combatSwimApproachFrac: 0.86,
    combatSwimBetweenShots: false,
    combatStrafeWeight: 0.78,
    nakedRetreatHp: 45,
  }),
});

const _archetypeCache = new WeakMap();

/**
 * Resolves a Brella weapon into its Splatoon 3 sub-archetype (normal / wide / compact / focus)
 * in O(1) with WeakMap caching and zero weapon mutation.
 */
export function resolveBrellaArchetype(weapon) {
  if (!weapon || typeof weapon !== 'object') return BRELLA_ARCHETYPES.normal;

  const cached = _archetypeCache.get(weapon);
  if (cached !== undefined) return cached;

  const src = weapon.sourceMainActor || weapon.catalogRecord?.sourceActor || weapon.catalogRecord?.sourceMainActor || '';
  const row = weapon.catalogRecord?.sourceRow || '';
  const id = typeof weapon.id === 'string' ? weapon.id : (typeof weapon.catalogRecord?.id === 'string' ? weapon.catalogRecord.id : '');

  let arch = null;
  if (src === 'WeaponShelterCompact' || row.indexOf('Compact') !== -1 || id.indexOf('compact') !== -1 || id.indexOf('undercover') !== -1) {
    arch = BRELLA_ARCHETYPES.compact;
  } else if (src === 'WeaponShelterWide' || row.indexOf('Wide') !== -1 || id.indexOf('wide') !== -1 || id.indexOf('tenta') !== -1 || id.indexOf('camp') !== -1) {
    arch = BRELLA_ARCHETYPES.wide;
  } else if (src === 'WeaponShelterFocus' || row.indexOf('Focus') !== -1 || id.indexOf('focus') !== -1 || id.indexOf('recycled') !== -1) {
    arch = BRELLA_ARCHETYPES.focus;
  } else if (src === 'WeaponShelterNormal' || row.indexOf('Normal') !== -1 || id.indexOf('normal') !== -1) {
    arch = BRELLA_ARCHETYPES.normal;
  } else {
    // Catalog parameter fallback (read-only)
    const cp = weapon.catalogRecord?.parameters?.spl__WeaponShelterCanopyParam;
    const sp = weapon.catalogRecord?.parameters?.spl__WeaponShelterShotgunParam;
    if (cp?.IsCanopyShot === false || (sp?.RepeatFrame || 0) >= 20) {
      arch = BRELLA_ARCHETYPES.compact;
    } else if ((cp?.CanopyNakedFrame || 0) > 0 && cp.CanopyNakedFrame <= 180) {
      arch = BRELLA_ARCHETYPES.focus;
    } else if ((sp?.InkConsume || 0) >= 0.09) {
      arch = BRELLA_ARCHETYPES.wide;
    } else {
      arch = BRELLA_ARCHETYPES.normal;
    }
  }

  _archetypeCache.set(weapon, arch);
  return arch;
}

function finite(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function resetBrellaState(st, life) {
  st.life = life;
  st.mode = MODE_TAP;
  st.lastCtx = CTX_NONE;
  st.holdT = 0;
  st.maxHoldT = 0;
  st.guardCd = 0;
  st.purgeCd = 0;
  st.releaseTicks = 0;
  st.prevFire = false;
  st.prevNaked = 0;
  st.strafeSign = 1;
  st.strafeFlipT = 0.45;
  st.followPurgeT = 0;
  st.combatFollowT = 0;
  st.purgeOriginX = 0;
  st.purgeOriginZ = 0;
  st.purgeDirX = 0;
  st.purgeDirZ = 0;
  st.purgeElapsed = 0;
  st.paintRefillLatch = false;
}

function clearBrellaHold(st) {
  st.mode = MODE_TAP;
  st.holdT = 0;
  st.maxHoldT = 0;
  st.releaseTicks = 0;
  st.prevFire = false;
  st.followPurgeT = 0;
  st.combatFollowT = 0;
  st.purgeOriginX = 0;
  st.purgeOriginZ = 0;
  st.purgeDirX = 0;
  st.purgeDirZ = 0;
  st.purgeElapsed = 0;
  st.paintRefillLatch = false;
}

function getBrellaState(brain, actor) {
  let st = brain._brellaAiState;
  if (!st) {
    st = brain._brellaAiState = {
      life: actor?.netLife,
      mode: MODE_TAP,
      lastCtx: CTX_NONE,
      holdT: 0,
      maxHoldT: 0,
      guardCd: 0,
      purgeCd: 0,
      releaseTicks: 0,
      prevFire: false,
      prevNaked: 0,
      strafeSign: 1,
      strafeFlipT: 0.45,
      followPurgeT: 0,
      combatFollowT: 0,
      purgeOriginX: 0,
      purgeOriginZ: 0,
      purgeDirX: 0,
      purgeDirZ: 0,
      purgeElapsed: 0,
      paintRefillLatch: false,
    };
  } else if (actor && actor.netLife !== undefined && st.life !== actor.netLife) {
    if (st.life !== undefined) {
      resetBrellaState(st, actor.netLife);
    } else {
      st.life = actor.netLife;
    }
  }
  return st;
}

function getBrellaShotInkFrac(weapon) {
  const catConsume = weapon?.catalogRecord?.parameters?.spl__WeaponShelterShotgunParam?.InkConsume;
  if (Number.isFinite(catConsume) && catConsume > 0 && catConsume < 1) {
    return catConsume;
  }
  const perShot = weapon?.inkPerShot;
  if (Number.isFinite(perShot) && perShot > 0) {
    const frac = perShot > 1 ? perShot / 100 : perShot;
    if (frac > 0 && frac < 1) return frac;
  }
  return 0.02;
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

function getPrevFire(actor, st) {
  if (actor._prevIntent && typeof actor._prevIntent.fire === 'boolean') {
    return actor._prevIntent.fire;
  }
  return st.prevFire;
}

function isCanopyReady(cs) {
  if (!cs) return true;
  if (finite(cs.naked, 0) > EPS) return false;
  if (cs.canopy && cs.canopy.launched) return false;
  return true;
}

function getCanopyHp(cs, arch) {
  if (cs && cs.canopy && Number.isFinite(cs.canopy.hp)) return cs.canopy.hp;
  if (cs && finite(cs.naked, 0) > EPS) return 0;
  return arch.canopyHp;
}

function enterRelease(st, it) {
  st.mode = MODE_RELEASE;
  st.holdT = 0;
  st.maxHoldT = 0;
  st.releaseTicks = 1;
  it.fire = false;
}

const _purgeFrom = { x: 0, y: 0, z: 0 };
const _purgeTo = { x: 0, y: 0, z: 0 };
const _fallbackBrellaTurfAim = { wantYaw: NaN, wantPitch: -0.02 };

function getBrellaTurfAimOut(brain, ctx, pitchReady, wantPaintNow, it, arch, baseYaw, actor) {
  if (!pitchReady || !wantPaintNow || it.squid || ctx?.preserveAim) return null;
  const baseProfilePitch = finite(ctx?.profile?.pitch, -0.12);
  if (Number.isFinite(ctx?.currentWantPitch) && ctx.currentWantPitch < baseProfilePitch - 0.08) {
    // Respect Track A high-ground downward fallback / steep downhill slope
    return null;
  }
  let out = brain?._brellaTurfAimOut;
  if (!out && brain) {
    out = brain._brellaTurfAimOut = { wantYaw: NaN, wantPitch: -0.02 };
  } else if (!out) {
    out = _fallbackBrellaTurfAim;
  }
  // On a one-sided unpainted lane retain the sector sweep already
  // computed in botStabilizeTurfAim instead of overwriting it with a sine.
  const oneSide = !ctx?.rankedMode && ctx?.shapeActive && ctx.shapeActiveCount > 0 &&
    (ctx.cache?.shapeLeftOff >= 0 || ctx.cache?.shapeRightOff <= 0) &&
    brain?._brellaAiState?.mode === MODE_TAP;
  if (arch?.key === 'wide' && Number.isFinite(baseYaw) && brain?._brellaAiState?.mode === MODE_PURGE) {
    // The held canopy follows aimDir and launches along it: keep it on the lane
    // that hasPurgeForwardClearance() checked instead of the +-0.78 rad sweep.
    out.wantYaw = baseYaw;
  } else if (arch?.key === 'wide' && Number.isFinite(baseYaw) && !oneSide) {
    const t = finite(brain?.t, 0);
    const id = finite(actor?.id, 0);
    out.wantYaw = baseYaw + Math.sin(t * 2.5 + id * 1.7) * 0.78;
  } else {
    out.wantYaw = NaN;
  }
  out.wantPitch = -0.02;
  return out;
}

function hasPurgeForwardClearance(G, actor, baseYaw, minDist) {
  if (!actor?.pos || !Number.isFinite(baseYaw) || !Number.isFinite(minDist) || minDist <= 0) return true;
  const losFn = G?.physics?.los;
  if (typeof losFn !== 'function') return true;
  const px = actor.pos.x;
  const py = actor.pos.y;
  const pz = actor.pos.z;
  if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) return true;
  _purgeFrom.x = px;
  _purgeFrom.y = py + 0.9;
  _purgeFrom.z = pz;
  _purgeTo.x = px + Math.sin(baseYaw) * minDist;
  _purgeTo.y = py + 0.9;
  _purgeTo.z = pz + Math.cos(baseYaw) * minDist;
  try {
    return losFn.call(G.physics, _purgeFrom, _purgeTo) !== false;
  } catch {
    return true;
  }
}

function resolveBrellaFallbackPathScale(brain, G, actor, ctx) {
  if (ctx?.suppressStrafe || Boolean(ctx?.rankedMode)) return 0;
  const hasActiveNavPath = Array.isArray(brain?.path) && brain.path.length > 1 && G?.nav?.nodes?.length > 4;
  if (!hasActiveNavPath) return 1.0;
  if (finite(brain?.noProg, 0) > 0.35) return 0;
  const pathRem = typeof brain?._pathRemaining === 'function' ? brain._pathRemaining() : Infinity;
  if (pathRem < 2.2) return 0;
  if (typeof brain?._nearWater === 'function' && brain._nearWater(actor, 2.0)) return 0;
  const nextNode = G?.nav?.nodes?.[brain.path?.[brain.pi]];
  if (nextNode && actor?.pos && Math.abs(finite(nextNode.y, actor.pos.y) - actor.pos.y) > 0.35) return 0;
  return 0.45;
}

function applyBrellaTurfStrafe(brain, G, actor, dt, move, wantMove, baseYaw, arch, cache, ctx) {
  if (ctx) ctx.strafeHandled = true;
  if (ctx?.suppressStrafe || Boolean(ctx?.rankedMode)) return;
  if (!wantMove || actor.intent?.squid || !move || !Number.isFinite(move.x) || !Number.isFinite(move.z) || !Number.isFinite(baseYaw)) {
    return;
  }
  const rawBaseStrafe = finite(ctx?.profile?.strafe, arch.continuousAutoFire ? 0.36 : 0.30);
  const baseStrafe = arch.key === 'wide' ? Math.max(rawBaseStrafe, 0.44) : rawBaseStrafe;
  if (baseStrafe <= 0) return;
  const pathScale = typeof _turfPaintMod.resolvePathStrafeScale === 'function'
    ? _turfPaintMod.resolvePathStrafeScale(brain, G, actor, actor.weapon, 'brella', ctx)
    : resolveBrellaFallbackPathScale(brain, G, actor, ctx);
  const strafeRatio = baseStrafe * finite(pathScale, 0);
  if (strafeRatio <= 1e-4) return;
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const flankBias = finite(cache?.flankBias, 0);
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
  if (len > 1e-4) setMoveXZ(move, mx / len, mz / len);
}

/**
 * Applies authentic Splatoon 3 Brella Turf War painting behavior per sub-archetype:
 * - Splat Brella (normal): preserves high-tempo tap-fire (never locks canopy open).
 * - Undercover Brella (compact): holds fire for continuous 26F shielded auto-fire + nimble strafing.
 * - Tenta Brella (wide): weaves wide canopy purges on open unpainted lanes + squid steps between 51F shots.
 * - Recycled Brella 24 (focus): weaves rapid 0.80s / 15%-ink purges with tight tap-fire painting.
 *
 * O(1) time, zero per-tick allocations.
 */
export function applyBrellaTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, ctx = {}) {
  if (!brain || !actor || !actor.intent) return;
  if (brain._disableTurfPaintPatch || actor._disableTurfPaintPatch) return;

  const rawFamily = botRawWeaponFamily(actor.weapon, null);
  if (rawFamily !== 'brella') return;

  const it = actor.intent;
  const wr = actor.weaponRunner;
  const cs = wr?.catalogState;
  const arch = resolveBrellaArchetype(actor.weapon);
  const st = getBrellaState(brain, actor);

  if (actor.alive === false) {
    resetBrellaState(st, actor.netLife);
    return;
  }
  if (actor.superJumpState || actor.climbing || !specialAllowsMain(actor)) {
    clearBrellaHold(st);
    return;
  }
  if (it.special) {
    if (st.mode === MODE_GUARD || st.mode === MODE_PURGE) enterRelease(st, it);
    st.prevFire = false;
    return;
  }
  if (it.sub || brain._bombAim || brain._releaseBomb) {
    if (st.mode === MODE_GUARD || st.mode === MODE_PURGE) enterRelease(st, it);
    else it.fire = false;
    it.squid = false;
    st.prevFire = false;
    return;
  }

  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / HZ;
  const safeInk = finite(inkFrac, 0);
  const minPaintInk = Math.max(arch.paintInkFloor, getBrellaShotInkFrac(actor.weapon));
  st.guardCd = Math.max(0, st.guardCd - safeDt);
  st.purgeCd = Math.max(0, st.purgeCd - safeDt);

  // Reset active combat holds cleanly when transitioning into paint context
  if (st.lastCtx !== CTX_PAINT) {
    if (st.mode === MODE_GUARD || st.mode === MODE_PURGE) {
      enterRelease(st, it);
    }
    // A combat canopy follow ends with the fight (shouldAllowCommonRetreat reads it).
    st.combatFollowT = 0;
    st.lastCtx = CTX_PAINT;
  }

  const cache = ctx.cache ?? brain._turfMultiCache;
  const pitchReady = typeof ctx.pitchReady === 'boolean'
    ? ctx.pitchReady
    : (typeof brain._turfPaintValidated === 'boolean' ? brain._turfPaintValidated : true);
  const wantPaintNow = typeof ctx.wantPaintNow === 'boolean'
    ? ctx.wantPaintNow
    : Boolean(brain._turfPaintLatch && pitchReady && safeInk > minPaintInk && (brain.paintPause || 0) <= 0);

  const cooldown = Math.max(0, finite(wr?.cooldown, 0));
  const pending = !!cs?.pending;
  const naked = Math.max(0, finite(cs?.naked, 0));
  const canopyLaunched = !!cs?.canopy?.launched;
  const canopyJustSpent = naked > EPS && st.prevNaked <= EPS;
  st.prevNaked = naked;

  const prevFire = getPrevFire(actor, st);
  const onOwnInk = actor.groundTeam === 1;
  const coolerPending = !!brain._coolerPickupPending;
  const timeLeft = resolveMatchTimeLeft(G);
  const isRanked = Boolean(ctx?.rankedMode);

  // Own lateral strafe for all Brellas so bot-turf-paint.mjs never double-adds (BREL-R2-3)
  if (ctx) ctx.strafeHandled = true;

  // 1. Undercover Brella (compact): continuous shielded auto-fire while holding trigger
  if (arch.continuousAutoFire) {
    st.mode = MODE_TAP;
    st.holdT = 0;
    if (wantPaintNow && pitchReady && safeInk > minPaintInk) {
      it.fire = true;
      it.squid = false;
    } else {
      it.fire = false;
      if (!coolerPending && onOwnInk && wantMove && (!wantPaintNow || safeInk <= minPaintInk)) {
        it.squid = true;
      }
    }

    if (it.fire) {
      applyBrellaTurfStrafe(brain, G, actor, dt, move, wantMove, baseYaw, arch, cache, ctx);
    }

    st.prevFire = !!it.fire;
    return getBrellaTurfAimOut(brain, ctx, pitchReady, wantPaintNow, it, arch, baseYaw, actor);
  }

  // 2. Non-continuous Brellas (normal / wide / focus):
  // Mandatory release pulse guarantees a clean rising edge and prevents canopy-stuck bugs.
  if (st.mode === MODE_RELEASE) {
    it.fire = false;
    st.releaseTicks -= 1;
    if (st.releaseTicks <= 0 && !prevFire) {
      st.mode = MODE_TAP;
    }
    st.prevFire = false;
    return;
  }

  // Active turf purge hold (wide / focus only)
  if (st.mode === MODE_PURGE) {
    st.holdT += safeDt;
    // BREL-R2-2: Aligned with InkConsumeUmbrella continuous drain (wide 34% / focus 21%)
    const minInkDuringPurge = 0.12;
    const launchedNow = canopyJustSpent || canopyLaunched;
    if (
      launchedNow ||
      naked > EPS ||
      st.holdT >= st.maxHoldT ||
      safeInk < minInkDuringPurge ||
      !pitchReady
    ) {
      st.purgeCd = arch.paintPurgeCdS;
      if (launchedNow && arch.key === 'wide' && !isRanked) {
        st.followPurgeT = 0.45;
      }
      enterRelease(st, it);
      st.prevFire = false;
      return;
    }
    it.fire = true;
    it.squid = false;
    st.prevFire = true;
    return getBrellaTurfAimOut(brain, ctx, pitchReady, wantPaintNow, it, arch, baseYaw, actor);
  }

  // BREL-R2-5: Tenta Brella (wide) brief swim-behind canopy follow on safe own ink
  if (st.followPurgeT > 0) {
    const canFollowPurge =
      !isRanked &&
      !brain.target &&
      onOwnInk &&
      wantMove &&
      !coolerPending &&
      safeInk < 0.92 &&
      timeLeft > 5.0 &&
      !(cache?.effEnemy >= 0.20);
    if (canFollowPurge) {
      st.followPurgeT = Math.max(0, st.followPurgeT - safeDt);
      it.fire = false;
      it.squid = true;
      st.prevFire = false;
      return;
    }
    st.followPurgeT = 0;
  }

  // Wide Brella: preemptive squid refill (0.23 -> 0.50) before 11%-shot drops below 0.12 common refill
  if (arch.key === 'wide') {
    if (st.paintRefillLatch) {
      if (safeInk >= 0.50 || !onOwnInk || coolerPending || timeLeft <= 4.0) {
        st.paintRefillLatch = false;
      } else {
        it.fire = false;
        it.squid = true;
        actor._s3BotFormIntentBypass = true;
        st.prevFire = false;
        return null;
      }
    } else if (safeInk < 0.23 && onOwnInk && !coolerPending && timeLeft > 5.0) {
      st.paintRefillLatch = true;
      it.fire = false;
      it.squid = true;
      actor._s3BotFormIntentBypass = true;
      st.prevFire = false;
      return null;
    }
  }

  // Decide whether to initiate a turf lane purge (wide / focus only; never normal)
  const effOwn = cache?.multiActive ? finite(cache.effOwn, 0) : 0;
  const purgeClearDist = arch.key === 'wide' ? 7.5 : 6.5;
  const hasPathRemFn = typeof brain._pathRemaining === 'function';
  const wideCorridorOk = arch.key !== 'wide' || (
    onOwnInk &&
    safeInk >= 0.78 &&
    effOwn < 0.35 &&
    (!hasPathRemFn || finite(brain._pathRemaining(), 0) >= 14.0)
  );
  const shouldStartPurge =
    arch.paintUsePurge &&
    arch.canPurge &&
    wideCorridorOk &&
    wantPaintNow &&
    pitchReady &&
    !pending &&
    cooldown <= EPS &&
    !prevFire &&
    isCanopyReady(cs) &&
    safeInk >= arch.paintPurgeMinInk &&
    effOwn < arch.paintPurgeMaxOwn &&
    st.purgeCd <= 0 &&
    timeLeft > 2.5 &&
    hasPurgeForwardClearance(G, actor, baseYaw, purgeClearDist);

  if (shouldStartPurge) {
    st.mode = MODE_PURGE;
    st.holdT = 0;
    st.maxHoldT = arch.purgeMaxHoldS;
    it.fire = true;
    it.squid = false;
    st.prevFire = true;
    return getBrellaTurfAimOut(brain, ctx, pitchReady, wantPaintNow, it, arch, baseYaw, actor);
  }

  // Default & Splat Brella (normal): strict tap-fire shotgun cadence (never locks canopy open)
  if (wantPaintNow && pitchReady && safeInk > minPaintInk && cooldown <= EPS && !pending && !prevFire) {
    it.fire = true;
    it.squid = false;
  } else {
    // Release for the next tap. The transit adapter already swims on long
    // own-ink paths; keep strafing on short paths during the 51F lockout.
    it.fire = false;
  }

  // BREL-R2-3: Apply single lateral strafe across tap-fire cadence (including cooldown frames)
  if (wantPaintNow && pitchReady && safeInk > minPaintInk && !it.squid) {
    applyBrellaTurfStrafe(brain, G, actor, dt, move, wantMove, baseYaw, arch, cache, ctx);
  }

  st.prevFire = !!it.fire;
  return getBrellaTurfAimOut(brain, ctx, pitchReady, wantPaintNow, it, arch, baseYaw, actor);
}

/**
 * Applies authentic Splatoon 3 Brella combat AI per sub-archetype:
 * - Splat Brella (normal): preserves high-K/D tap-fire cadence + brief post-hit reactive guard
 *   with lateral strafe shift (射線ずらし), strictly capped well below purge time.
 * - Undercover Brella (compact): continuous shielded 26F auto-fire + nimble 0.72 strafing;
 *   defensive kiting/withdrawal when canopy is broken.
 * - Tenta Brella (wide): mid-range tent purge into sheltered advance, close-range 1-shot tap-fire,
 *   and between-shot squid steps during slow 51F recovery.
 * - Recycled Brella 24 (focus): longer mid-range spacing (3 deg tight spread, 90 dmg) +
 *   fast 0.80s purge pressure & brief guard catches.
 *
 * Returns `null` (preserves natural human aimError / wantYaw untouched).
 * O(1) time, zero per-tick allocations.
 */
export function applyBrellaCombat(brain, G, actor, dt, move, ctx) {
  if (!brain || !actor || !ctx) return null;
  const w = actor.weapon;
  const rawFamily = botRawWeaponFamily(w, ctx.family);
  if (rawFamily !== 'brella') return null;

  const it = actor.intent;
  const wr = actor.weaponRunner;
  if (!it || !wr) return null;

  const {
    dist, range, dx, dz,
    enemyVisible, aimed, inkFrac,
  } = ctx;

  const cs = wr.catalogState;
  const arch = resolveBrellaArchetype(w);
  const st = getBrellaState(brain, actor);

  if (actor.alive === false) {
    resetBrellaState(st, actor.netLife);
    return null;
  }
  if (actor.superJumpState || actor.climbing || !specialAllowsMain(actor)) {
    clearBrellaHold(st);
    return null;
  }
  if (it.special) {
    if (st.mode === MODE_GUARD || st.mode === MODE_PURGE) enterRelease(st, it);
    st.prevFire = false;
    return null;
  }
  if (it.sub || brain._bombAim || brain._releaseBomb) {
    if (st.mode === MODE_GUARD || st.mode === MODE_PURGE) enterRelease(st, it);
    else it.fire = false;
    it.squid = false;
    st.prevFire = false;
    return null;
  }

  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / HZ;
  st.guardCd = Math.max(0, st.guardCd - safeDt);
  st.purgeCd = Math.max(0, st.purgeCd - safeDt);
  st.strafeFlipT -= safeDt;
  if (st.strafeFlipT <= 0) {
    st.strafeSign = -st.strafeSign;
    st.strafeFlipT = 0.55;
  }

  if (st.lastCtx !== CTX_COMBAT) {
    if (st.mode === MODE_GUARD || st.mode === MODE_PURGE) {
      enterRelease(st, it);
    }
    st.lastCtx = CTX_COMBAT;
  }

  const rawRange = Number.isFinite(range) && range > 0 ? range : (Number.isFinite(w?.range) && w.range > 0 ? w.range : 12.5);
  const safeRange = Math.max(4, rawRange);
  const safeDist = Number.isFinite(dist) && dist >= 0 ? dist : Infinity;
  const safeDx = finite(dx, 0);
  const safeDz = finite(dz, 0);
  const safeInk = finite(inkFrac, 0);
  const minShotInk = getBrellaShotInkFrac(w);
  const engageReach = safeRange * arch.engageRangeFrac;
  const prefMin = safeRange * arch.prefMinDistFrac;
  const prefMax = safeRange * arch.prefMaxDistFrac;

  const cooldown = Math.max(0, finite(wr.cooldown, 0));
  const pending = !!cs?.pending;
  const naked = Math.max(0, finite(cs?.naked, 0));
  const canopyLaunched = !!cs?.canopy?.launched;
  const canopyJustSpent = naked > EPS && st.prevNaked <= EPS;
  st.prevNaked = naked;

  const prevFire = getPrevFire(actor, st);
  const onOwnInk = actor.groundTeam === 1;
  const reactReady = (brain.react || 0) <= 0;
  const lastDamage = finite(actor.lastDamage, 9);
  const hp = finite(actor.hp, 100);

  // Unit direction to target (only used when enemyVisible; never peeks hidden enemies)
  const invDist = Number.isFinite(safeDist) ? 1 / Math.max(safeDist, 0.01) : 0;
  const nx = safeDx * invDist;
  const nz = safeDz * invDist;
  const strafeDir = Number.isFinite(brain.strafeS) && brain.strafeS !== 0
    ? (brain.strafeS > 0 ? 1 : -1)
    : st.strafeSign;

  // 1. Undercover Brella (compact): continuous shielded auto-fire
  if (arch.continuousAutoFire) {
    st.mode = MODE_TAP;
    st.holdT = 0;

    if (!enemyVisible) {
      it.fire = false;
      st.prevFire = false;
      return null;
    }

    const canopyBroken = naked > EPS;
    const lowHpRetreat = canopyBroken && hp < arch.nakedRetreatHp && safeDist < safeRange * 0.85;

    if (lowHpRetreat) {
      // Canopy broken & low HP: disengage briefly on own ink rather than trading naked
      it.fire = false;
      const mvx = -nx * 0.88 - nz * strafeDir * 0.48;
      const mvz = -nz * 0.88 + nx * strafeDir * 0.48;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
      if (onOwnInk) it.squid = true;
      st.prevFire = false;
      return null;
    }

    const shieldHoldOk = aimed || (prevFire && !canopyBroken && ((ctx.off ?? 1) < 0.55 || lastDamage < 0.40));
    if (reactReady && shieldHoldOk && safeInk >= Math.max(0.04, minShotInk) - EPS && safeDist < engageReach) {
      // Hold fire continuously so canopy stays deployed while auto-firing every 26F
      it.fire = true;
      it.squid = false;
    } else {
      it.fire = false;
      if (safeDist > safeRange * arch.combatSwimApproachFrac && !pending && onOwnInk) {
        it.squid = true;
      }
    }

    // Nimble 0.72 strafe & spacing (kite harder if canopy is broken)
    if (safeDist < prefMin || (canopyBroken && safeDist < prefMax)) {
      const backW = canopyBroken ? 0.75 : 0.55;
      const sideW = arch.combatStrafeWeight;
      const mvx = -nx * backW - nz * strafeDir * sideW;
      const mvz = -nz * backW + nx * strafeDir * sideW;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
    } else if (safeDist <= engageReach) {
      const sideW = arch.combatStrafeWeight;
      const mvx = -nz * strafeDir * sideW;
      const mvz = nx * strafeDir * sideW;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
    }

    st.prevFire = !!it.fire;
    return null;
  }

  // 2. Non-continuous Brellas (normal / wide / focus):
  // Never hold canopy open when target is out of sight (no wall-hack & no stuck shield)
  if (!enemyVisible) {
    // The follow window is wall-clock time; keep it running while sight is lost
    // so a stale value cannot keep blocking the common retreat.
    if (st.combatFollowT > 0) {
      st.combatFollowT = Math.max(0, st.combatFollowT - safeDt);
      st.purgeElapsed += safeDt;
    }
    if (st.mode === MODE_GUARD || st.mode === MODE_PURGE) {
      enterRelease(st, it);
    } else if (st.mode === MODE_RELEASE) {
      it.fire = false;
      st.releaseTicks -= 1;
      if (st.releaseTicks <= 0 && !prevFire) {
        st.mode = MODE_TAP;
      }
    } else if (prevFire) {
      it.fire = false;
    }
    st.prevFire = !!it.fire;
    return null;
  }

  // Mandatory release pulse after any guard/purge hold
  if (st.mode === MODE_RELEASE) {
    it.fire = false;
    st.releaseTicks -= 1;
    if (st.releaseTicks <= 0 && !prevFire) {
      st.mode = MODE_TAP;
    }
    st.prevFire = false;
    return null;
  }

  // Active brief reactive guard hold (normal / focus) with lateral strafe shift (射線ずらし)
  if (st.mode === MODE_GUARD) {
    st.holdT += safeDt;
    const canopyHp = getCanopyHp(cs, arch);
    if (
      canopyJustSpent ||
      canopyLaunched ||
      naked > EPS ||
      st.holdT >= st.maxHoldT ||
      canopyHp < arch.combatGuardMinHp * 0.65 ||
      safeInk < 0.18 ||
      safeDist > safeRange * 1.25
    ) {
      st.guardCd = arch.combatGuardCdS;
      enterRelease(st, it);
      st.prevFire = false;
      return null;
    }

    it.fire = true;
    it.squid = false;
    // Lateral strafe shift (射線ずらし) while guarding so enemy fire misses when canopy closes
    const mvx = -nz * st.strafeSign * 0.92 - nx * 0.25;
    const mvz = nx * st.strafeSign * 0.92 - nz * 0.25;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);

    st.prevFire = true;
    return null;
  }

  // Active combat purge hold (wide / focus)
  if (st.mode === MODE_PURGE) {
    st.holdT += safeDt;
    const minInkDuringPurge = arch.key === 'wide' ? 0.20 : 0.15;
    if (
      canopyJustSpent ||
      canopyLaunched ||
      naked > EPS ||
      st.holdT >= st.maxHoldT ||
      safeInk < minInkDuringPurge ||
      safeDist < safeRange * 0.32
    ) {
      if (arch.key === 'wide' && (canopyJustSpent || canopyLaunched)) {
        st.combatFollowT = 2.4;
        st.purgeOriginX = finite(actor.pos?.x, 0);
        st.purgeOriginZ = finite(actor.pos?.z, 0);
        st.purgeDirX = nx;
        st.purgeDirZ = nz;
        st.purgeElapsed = 0;
      }
      st.purgeCd = arch.combatPurgeCdS;
      enterRelease(st, it);
      st.prevFire = false;
      return null;
    }

    if (arch.key === 'wide' && (brain.dodgeCd || 0) < 0.25) {
      brain.dodgeCd = 0.25;
    }
    it.fire = true;
    it.squid = false;
    // Gentle lateral drift while deploying canopy before launch
    const mvx = -nz * strafeDir * 0.55 + nx * 0.20;
    const mvz = nx * strafeDir * 0.55 + nz * 0.20;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);

    st.prevFire = true;
    return null;
  }

  // 3. MODE_TAP: evaluate tactical purge / reactive guard triggers, otherwise execute crisp tap-fire
  const canopyReady = isCanopyReady(cs);
  const canopyHp = getCanopyHp(cs, arch);

  // 3a. Mid-range tactical canopy purge (Tenta Brella & Recycled Brella 24)
  const shouldCombatPurge =
    arch.combatUsePurge &&
    arch.canPurge &&
    reactReady &&
    aimed &&
    canopyReady &&
    !pending &&
    cooldown <= EPS &&
    !prevFire &&
    st.purgeCd <= 0 &&
    safeInk >= arch.combatPurgeMinInk &&
    safeDist >= safeRange * arch.combatPurgeMinDistFrac &&
    safeDist <= safeRange * arch.combatPurgeMaxDistFrac &&
    (arch.key === 'wide' || lastDamage < 0.30 || safeDist >= safeRange * 0.72);

  if (shouldCombatPurge) {
    st.mode = MODE_PURGE;
    st.holdT = 0;
    st.maxHoldT = arch.purgeMaxHoldS;
    if (arch.key === 'wide' && (brain.dodgeCd || 0) < 0.25) {
      brain.dodgeCd = 0.25;
    }
    it.fire = true;
    it.squid = false;
    st.prevFire = true;
    return null;
  }

  // 3b. Brief reactive post-hit canopy guard (Splat Brella & Recycled Brella 24)
  // Triggered right after taking damage while a shot has just fired (prevFire) or ready to fire,
  // capped well below purge duration so Splat Brella never stalls its tap-fire DPS.
  const shouldReactiveGuard =
    arch.combatUseGuard &&
    canopyReady &&
    canopyHp >= arch.combatGuardMinHp &&
    st.guardCd <= 0 &&
    lastDamage < 0.22 &&
    safeInk >= arch.combatGuardMinInk &&
    safeDist < safeRange * 1.15 &&
    (prevFire || (cooldown <= EPS && !pending && reactReady && aimed));

  if (shouldReactiveGuard) {
    st.mode = MODE_GUARD;
    st.holdT = 0;
    st.maxHoldT = arch.combatGuardHoldS;
    st.strafeSign = strafeDir;
    it.fire = true;
    it.squid = false;
    st.prevFire = true;
    return null;
  }

  // 3c. Core shotgun tap-fire (strict rising-edge fire so canopy never locks out shots)
  const wideCloseRange = arch.key === 'wide' && safeDist < safeRange * 0.56;
  const wideCloseAimed = wideCloseRange && finite(ctx.off, Infinity) < 0.16;
  if (wideCloseRange && (brain.dodgeCd || 0) < 0.25) {
    brain.dodgeCd = 0.25;
  }
  if (reactReady && (aimed || wideCloseAimed) && safeInk >= minShotInk - EPS && safeInk > 0.02 && safeDist < engageReach) {
    it.fire = cooldown <= EPS && !pending && !prevFire;
    if (it.fire) it.squid = false;
  } else if (it.fire && prevFire) {
    it.fire = false;
  } else {
    it.fire = false;
  }

  // 4. Spacing & between-shot squid mobility
  if (arch.key === 'wide') {
    if (st.combatFollowT > 0) {
      st.combatFollowT = Math.max(0, st.combatFollowT - safeDt);
      st.purgeElapsed += safeDt;
      if (safeDist > 5.0) {
        if (actor.pos && Number.isFinite(actor.pos.x) && Number.isFinite(actor.pos.z) && (st.purgeDirX !== 0 || st.purgeDirZ !== 0)) {
          const cX = st.purgeOriginX + st.purgeDirX * (4.6 * st.purgeElapsed);
          const cZ = st.purgeOriginZ + st.purgeDirZ * (4.6 * st.purgeElapsed);
          const tX = cX - st.purgeDirX * 1.8;
          const tZ = cZ - st.purgeDirZ * 1.8;
          const fx = tX - actor.pos.x;
          const fz = tZ - actor.pos.z;
          const fl = Math.hypot(fx, fz);
          if (fl > 0.15) setMoveXZ(move, fx / fl, fz / fl);
          else setMoveXZ(move, nx * 0.65 - nz * strafeDir * 0.55, nz * 0.65 + nx * strafeDir * 0.55);
        } else {
          const mvx = nx * 0.85 - nz * strafeDir * 0.45;
          const mvz = nz * 0.85 + nx * strafeDir * 0.45;
          const ml = Math.hypot(mvx, mvz);
          if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
        }
      } else {
        const mvx = -nz * strafeDir * 0.90 + nx * 0.15;
        const mvz = nx * strafeDir * 0.90 + nz * 0.15;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
      }
      // Respect 70F (1.17s) InkRecoverStop while sheltering behind launched canopy at range
      if (safeDist > 8.2 && safeInk < 0.45 && onOwnInk) {
        it.fire = false;
        it.squid = true;
        actor._s3BotFormIntentBypass = true;
      }
    } else if (naked > EPS && !canopyLaunched && hp < arch.nakedRetreatHp && safeDist > 7.5 && !it.fire) {
      // Naked retreat only when out of 1-shot range and not following a purged canopy
      const mvx = -nx * 0.80 - nz * strafeDir * 0.60;
      const mvz = -nz * 0.80 + nx * strafeDir * 0.60;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
      if (onOwnInk) {
        it.squid = true;
        actor._s3BotFormIntentBypass = true;
      }
    } else if (safeDist < prefMin) {
      const mvx = -nx * 0.45 - nz * strafeDir * 0.85;
      const mvz = -nz * 0.45 + nx * strafeDir * 0.85;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
    } else if (safeDist <= prefMax) {
      // Hold 5.1..8.1m 1-shot kill zone (overrides bots.js < 9.0m backpedal)
      const mvx = nx * 0.15 - nz * strafeDir * 0.90;
      const mvz = nz * 0.15 + nx * strafeDir * 0.90;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
    } else {
      const mvx = nx * 0.78 - nz * strafeDir * 0.55;
      const mvz = nz * 0.78 + nx * strafeDir * 0.55;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
    }
    if (arch.combatSwimBetweenShots && !it.fire && !pending && cooldown > 0.28 && onOwnInk) {
      it.squid = true;
      actor._s3BotFormIntentBypass = true;
    } else if (safeDist > safeRange * arch.combatSwimApproachFrac && !it.fire && !pending && onOwnInk) {
      it.squid = true;
    }
  } else if (arch.key === 'focus' && safeDist < prefMin && !it.fire) {
    // Recycled Brella 24: maintain tighter mid-range spacing (3 deg spread, 90 dmg)
    const mvx = -nx * 0.65 - nz * strafeDir * arch.combatStrafeWeight;
    const mvz = -nz * 0.65 + nx * strafeDir * arch.combatStrafeWeight;
    const ml = Math.hypot(mvx, mvz);
    if (ml > 0.01) setMoveXZ(move, mvx / ml, mvz / ml);
  } else if (safeDist > safeRange * arch.combatSwimApproachFrac && !it.fire && !pending && onOwnInk) {
    // Close distance in squid form on own ink (matches baseline Splat Brella approach)
    it.squid = true;
  }

  st.prevFire = !!it.fire;
  return null;
}
