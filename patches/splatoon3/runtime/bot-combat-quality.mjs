// Bot combat quality (owner request 2026-11-05). Bots are an INKWAVE feature
// with no Splatoon 3 counterpart; every value here is an INKWAVE calibration
// checked with scripts/measure-inkwave-bot-combat.mjs (headless logic runs),
// not a retail measurement. The rules mirror how a person uses each weapon:
//
//  - Alert pitch: after seeing an enemy, a painting Bot keeps its aim near the
//    horizon (not on the floor) for a few seconds, so a re-acquired target is
//    not shot at from below its feet while the aim spring climbs back.
//  - Blasters use their blast: a shell past its range bursts in the air at
//    range end, so a Blaster may fire out to range + most of the blast radius.
//    Aiming at the feet (a ground burst) was tried and measured worse against a
//    strafing target (scripts/measure-inkwave-bot-duel.mjs --target strafe:
//    Blaster kills 7 -> 3 of 9, hits per shell .88 -> .64), so it is off
//    (blasterFeetAim) and the body stays the aim point.
//  - No shots into walls: a Bot opens fire only with a line of sight confirmed
//    by its latest perception tick (Sloshers lob over cover and are exempt).
//  - Purposeful strafing: keep one strafe direction for 1-2.2 s and flip it
//    only some of the time, instead of a coin flip every 0.6-1.8 s.
//  - Cover bomb: a target that just broke line of sight within throwing range
//    gets a lobbed bomb at its last seen position instead of nothing.
import { specialAllowsSub } from './bot-special-movement.mjs';
import { chargerPostShotBlocksSub } from './weapon-gates.mjs';
import { hasActiveSpecialScreens, isSegmentBlockedByEnemyScreen } from './bot-cover-perception.mjs';
export { isSegmentBlockedByEnemyScreen };
const finite3 = p => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);

// Read-only world sub admission kept decoupled from all-subs.mjs so
// native-stages/runtime/engine.mjs never bundles runtime singletons (clock/movement).
function canRequestWorldSub(actor, projectiles, level) {
  const id = actor.weapon?.sub;
  if (id === 'beakon') return !!actor.grounded && finite3(actor.pos);
  if (id === 'inkMine') {
    if (!projectiles || !actor?.grounded || !finite3(actor.pos)) return false;
    if (level?.blocks?.[actor.ground?.block]?.grate) return false;
    const list = projectiles._s3SubObjects;
    return !list || !list.some(o => !o.dead && o.owner === actor && o.subId === 'inkMine' && o.phase === 'deployed' &&
      o.pos.distanceToSquared(actor.pos) <= o.spec.sensorRadius ** 2);
  }
  if (id === 'torpedo') {
    const list = projectiles?._s3SubObjects;
    return !list || !list.some(o => !o.dead && o.owner === actor && o.subId === 'torpedo' && o.phase !== 'ghostWait');
  }
  return true;
}

// Admission only: never interfere with an already committed throw.
export function botMainAllowsSub(wr) {
  if (!wr) return true;
  const s = wr.catalogState;
  if (wr.aimingSub || wr.s3SubReady || wr.charging || wr.streaming || wr.rolling ||
      wr.s3Stored || wr.s3ReleaseHold || wr.dodge || wr.lockT > 0 || wr.flick >= 0 || wr.slosh >= 0 ||
      s?.pending || s?.stored || s?.rounds > 0 || s?.burst > 0 || s?.roll || s?.melee ||
      s?.lunge || s?.saberReserve || s?.swingBuffer > 0 ||
      (s?.canopy && !s.canopy.launched && (s.canopy.open || s.canopy.preparing))) return false;
  // catalogSplatanaThrowBlocked uses the post-wave stop clock only on
  // Splatanas. Other families may legitimately use R during recovery.
  if (s?.stop > 1e-10 && wr.a?.weapon?.catalogRecord?.family === 'splatana') return false;
  if (wr.s3ShooterPendingFirst || (wr.s3ShooterHeld && wr.s3ShooterStreamActive) || wr.s3BlasterHeldRepeat || wr.s3BlasterWindup > 0 ||
      chargerPostShotBlocksSub(wr) || wr.s3ChargerCancelSubRemaining > 0 ||
      wr.s3FlickPostSub > 0 || wr.s3BlasterInterruptSub > 0 ||
      wr.s3PostShotRemaining > 0 || wr.s3SloshPostShot > 0 || wr.s3ShooterInterruptSub > 0 ||
      wr.s3DualiesHeld || wr.s3DualiesStart > 0 || wr.s3DualiesSwimStart != null ||
      wr.s3DualiesPostShot > 0 || wr.s3DualiesInterruptSub > 0) return false;
  return true;
}

// A random one-tick R tap is optional, unlike a deliberate weapon combo or
// cover release. Don't send it through a paid main action or a known R gate.
// Preserve the original RNG cadence by drawing the delay at the decision;
// only the native paid release commits that delay (see the build adapter).
export function botTryQuickSub(brain, world, delay) {
  const a = brain.a, wr = a.weaponRunner;
  if (!wr || brain.bombCd > 0 || brain._bombAim || brain._releaseBomb || brain._quickSubDelay ||
      brain._coverBomb || a.intent.sub || a.intent.special || a.intent.squid ||
      !a.alive || a.superJumpState || a.climbing || !specialAllowsSub(a)) return false;
  if (!botMainAllowsSub(wr) || !canRequestWorldSub(a, world.projectiles, world.level)) return false;
  brain._quickSubDelay = delay;
  a.intent.fire = false;
  brain._firing = false;
  brain._bombAim = a.intent.sub = true;
  return true;
}

export const BOT_COMBAT = Object.freeze({
  alertSeconds: 2.5, alertPitch: -0.12,
  blasterFeetAim: false, blasterDirectRange: 2.5, blasterFeetHeight: .1, blasterReachRadiusShare: .7, blasterDefaultRadius: 2.2,
  strafeMin: 1.0, strafeSpan: 1.2, strafeFlip: .35,
  coverBombMin: 4, coverBombMax: 13, coverBombLost: 1.4, coverBombChancePerSecond: .9, coverBombLift: .35,
});
const LOB_FAMILIES = new Set(['slosher']);
// Deployables, zero-gravity Angle Shooter, and ground-sliding Curling cannot be lobbed as cover bombs.
// Point Sensor stays allowed here to mark targets that just broke sight behind cover (aligned with botUtilitySub).
const NON_COVER_SUBS = new Set(['beakon', 'inkMine', 'splashWall', 'sprinkler', 'angleShooter', 'curling']);
const ATTACK_THROW_SUBS = new Set(['bomb', 'suction', 'burst', 'curling', 'autobomb', 'fizzy', 'torpedo']);
export function botCanRandomAttackSub(actor) {
  const wr = actor?.weaponRunner;
  return !!actor && specialAllowsSub(actor) && ATTACK_THROW_SUBS.has(actor.weapon?.sub || 'bomb')
    && !actor.intent?.special && !actor.intent?.sub && !actor._prevIntent?.sub
    && !wr?.charging && !wr?.rolling && !wr?.streaming && !wr?.aimingSub
    && !wr?.dodge && !(wr?.lockT > 0)
    // Catalogue Dualies keep the roll/turret in catalogState, not dodge/lockT.
    && !wr?.catalogState?.roll && !(wr?.catalogState?.turret > 0)
    && !wr?.catalogState?.pending && !wr?.catalogState?.canopyOpen;
}
export function botFrameChance(p60, dt) {
  return Number.isFinite(dt) && dt > 0 ? -Math.expm1(Math.log1p(-Math.min(1, Math.max(0, p60))) * dt * 60) : 0;
}

export function botNoteSighting(brain, target, now) {
  if (!brain || !target?.pos) return;
  brain._s3Alert = BOT_COMBAT.alertSeconds;
  brain._s3SeenAt = now;
  const last = brain._s3LastSeen || (brain._s3LastSeen = { x: 0, y: 0, z: 0 });
  last.x = target.pos.x; last.y = target.pos.y; last.z = target.pos.z;
}
export function botTickAlert(brain, dt) {
  if (!brain) return;
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const cur = Number.isFinite(brain._s3Alert) ? brain._s3Alert : 0;
  brain._s3Alert = Math.max(0, cur - step);
}
export function botAlertPitch(brain, wantPitch) {
  return brain?._s3Alert > 0 ? Math.max(wantPitch, BOT_COMBAT.alertPitch) : wantPitch;
}

/**
 * Line of sight confirmed by the latest perception tick (lob families exempt).
 * Native perception sets seeTimer = 1.2 on a sighting and lowers it by 0.2 on
 * every tick without one, so seeTimer > 1 means the last tick saw the target.
 */
const _screenShotFrom = { x: 0, y: 0, z: 0 };
const _screenShotTo = { x: 0, y: 0, z: 0 };
const _aimDegradeOut = { yaw: 0, pitch: 0, impaired: false };
const SCREEN_ACTIVE_START = 1;
const SCREEN_ACTIVE_END = 1 + 560 / 60;

export function botClearShot(brain, family, G = null, actor = null) {
  if (LOB_FAMILIES.has(family)) return true;
  if (!((brain?.seeTimer ?? 0) > 1 + 1e-9)) return false;
  if (brain?._perception && brain._perception.visible === false && brain._perception.hidden) return false;
  const a = actor || brain?.a;
  if (G && hasActiveSpecialScreens(G) && a?.pos && brain?.hasLastSeen && finite3(brain.lastSeenPos)) {
    _screenShotFrom.x = a.pos.x; _screenShotFrom.y = a.pos.y + 1.3; _screenShotFrom.z = a.pos.z;
    _screenShotTo.x = brain.lastSeenPos.x; _screenShotTo.y = brain.lastSeenPos.y + 0.85; _screenShotTo.z = brain.lastSeenPos.z;
    if (isSegmentBlockedByEnemyScreen(G, a, _screenShotFrom, _screenShotTo, brain.target)) return false;
  }
  return true;
}

export function botSplattercolorImpaired(actor, time) {
  if (!actor || !Number.isFinite(time)) return false;
  const s3 = Object.getOwnPropertyDescriptor(actor, 's3')?.value;
  const until = s3?.splattercolorUntil;
  return Number.isFinite(until) && until > time;
}

/**
 * Degrades bot aim/tracking accuracy while affected by Splattercolor Screen
 * (actor.s3.splattercolorUntil > time) using a smooth deterministic sway.
 */
export function botSplattercolorAimDegrade(brain, actor, time, wantYaw, wantPitch, out = _aimDegradeOut) {
  out.yaw = wantYaw;
  out.pitch = wantPitch;
  out.impaired = false;
  if (!botSplattercolorImpaired(actor, time)) return out;
  const seed = (Number.isFinite(actor?.slot) ? actor.slot : 0) * 1.9 + (brain?.acqSignY || 0);
  const yawOff = 0.16 * Math.sin(time * 3.7 + seed);
  const pitchOff = 0.08 * Math.cos(time * 2.9 + seed * 1.3);
  out.yaw = wantYaw + yawOff;
  out.pitch = Math.max(-1.1, Math.min(1.0, wantPitch + pitchOff));
  out.impaired = true;
  return out;
}

/**
 * Biases bot steering away from walking blindly through active enemy
 * Splattercolor Screen walls (kind === 'screen', deviceAge in [1, 1 + 560/60]).
 */
export function botScreenAvoidSteer(G, actor, move) {
  if (!hasActiveSpecialScreens(G) || !actor?.pos || !move) return false;
  const list = G.projectiles._s3AllSpecialObjects;
  const team = actor.team;
  const ap = actor.pos;
  let adjusted = false;
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (!o || o.dead || o.kind !== 'screen' || o.team === team || !o.pos) continue;
    const deviceAge = (Number.isFinite(o.age) ? o.age : 0) - (Number.isFinite(o.landedAt) ? o.landedAt : 0);
    if (deviceAge < SCREEN_ACTIVE_START || deviceAge > SCREEN_ACTIVE_END) continue;
    const height = Number.isFinite(o.height) && o.height > 0 ? o.height : 4.5;
    if (ap.y + 1.5 < o.pos.y || ap.y > o.pos.y + height) continue;
    const nx = Number.isFinite(o.normal?.x) ? o.normal.x : 0;
    const nz = Number.isFinite(o.normal?.z) ? o.normal.z : 1;
    const nLen = Math.hypot(nx, nz);
    if (!(nLen > 1e-6)) continue;
    const ux = nx / nLen, uz = nz / nLen;
    const tx = Number.isFinite(o.tangent?.x) ? o.tangent.x : -uz;
    const tz = Number.isFinite(o.tangent?.z) ? o.tangent.z : ux;
    const relX = ap.x - o.pos.x, relZ = ap.z - o.pos.z;
    const signedDist = relX * ux + relZ * uz;
    const absDist = Math.abs(signedDist);
    const halfW = (Number.isFinite(o.width) && o.width > 0 ? o.width : 12) * 0.5;
    const across = relX * tx + relZ * tz;
    if (absDist > 4.5 || Math.abs(across) > halfW + 1.5) continue;
    const side = signedDist >= 0 ? 1 : -1;
    const awayX = ux * side, awayZ = uz * side;
    const moveDotAway = (move.x || 0) * awayX + (move.z || 0) * awayZ;
    if (moveDotAway < 0.25) {
      // Remove inward component and bias steering away + laterally around the screen edge.
      if (moveDotAway < 0) {
        move.x -= awayX * moveDotAway;
        move.z -= awayZ * moveDotAway;
      }
      const weight = Math.max(0.35, 1 - absDist / 4.5);
      const latSign = across >= 0 ? 1 : -1;
      move.x += awayX * (0.75 * weight) + tx * latSign * (0.55 * weight);
      move.z += awayZ * (0.75 * weight) + tz * latSign * (0.55 * weight);
      const mag = Math.hypot(move.x, move.z);
      if (mag > 1) { move.x /= mag; move.z /= mag; }
      adjusted = true;
    }
  }
  return adjusted;
}

export function blasterRadius(w) {
  const p = w?.catalogRecord?.parameters?.BlastParam;
  const r = p?.DistanceDamage?.at?.(-1)?.Distance ?? w?.splashRadius;
  return Number.isFinite(r) && r > 0 ? r : BOT_COMBAT.blasterDefaultRadius;
}
/** Blaster feet aim (off by default, see header): the target's feet inside range, else unchanged. */
export function botBlasterAimPoint(family, target, dist, range, out, enabled = BOT_COMBAT.blasterFeetAim) {
  if (!enabled || family !== 'blaster' || !target || !out) return false;
  if (dist <= BOT_COMBAT.blasterDirectRange || dist > range || target.form === 'squid' || target.grounded === false) return false;
  out.y = target.pos.y + BOT_COMBAT.blasterFeetHeight;
  return true;
}
export function botFireReach(family, range, w) {
  if (family === 'blaster') return range + blasterRadius(w) * BOT_COMBAT.blasterReachRadiusShare;
  return range * 1.08;
}

export function botStrafePlan(brain, random = Math.random) {
  brain.strafeT = BOT_COMBAT.strafeMin + random() * BOT_COMBAT.strafeSpan;
  const keep = brain.strafe === 1 || brain.strafe === -1;
  brain.strafe = !keep ? (random() < .5 ? -1 : 1) : random() < BOT_COMBAT.strafeFlip ? -brain.strafe : brain.strafe;
  brain.strafeAmp = .55 + random() * .45;
}

/**
 * Cover bomb: a target lost behind cover moments ago, at throwing distance.
 * Sets brain._bombAim (the existing release path) and returns the extra pitch.
 */
export function botCoverBomb(brain, actor, dist, ink, cost, dt, random = Math.random) {
  if (!brain || !actor) return 0;
  const wr = actor.weaponRunner;
  if (actor.alive === false || !specialAllowsSub(actor) || actor.superJumpState || actor.climbing || actor.intent?.special) {
    if (brain._coverBombLiftActive) brain._coverBombLiftActive = false;
    return 0;
  }
  // Sustain lob pitch lift across the 6F sub-prep window until release completes.
  if (brain._coverBombLiftActive) {
    if (brain._bombAim || brain._releaseBomb || wr?.aimingSub || wr?.s3SubReady?.pending) {
      return BOT_COMBAT.coverBombLift;
    }
    brain._coverBombLiftActive = false;
  }
  if (brain._bombAim || brain._releaseBomb) return 0;
  if (!botMainAllowsSub(wr) || wr?.catalogState?.canopyOpen || brain._quickSubDelay) return 0;
  const subId = actor.weapon?.sub;
  if (subId && NON_COVER_SUBS.has(subId)) return 0;
  if (subId === 'pointSensor') {
    const now = Number.isFinite(brain._s3SeenAt) ? brain._s3SeenAt + (Number.isFinite(brain.lostTimer) ? brain.lostTimer : 0) : NaN;
    if (isAlreadyTeamMarked(brain.target, actor, now)) return 0;
  }
  if (brain.bombCd > 0 || !actor.grounded || brain.seeTimer > 1 + 1e-9 || !brain.target) return 0;
  if (!(brain.lostTimer > 0 && brain.lostTimer < BOT_COMBAT.coverBombLost)) return 0;
  if (!(dist >= BOT_COMBAT.coverBombMin && dist <= BOT_COMBAT.coverBombMax)) return 0;
  if (!Number.isFinite(ink) || !Number.isFinite(cost) || !(ink > cost + 8)) return 0;
  if (!Number.isFinite(dt) || dt <= 0) return 0;
  if (random() >= BOT_COMBAT.coverBombChancePerSecond * dt) return 0;
  brain._bombAim = true;
  brain._coverBombLiftActive = true;
  brain.bombCd = 5 + random() * 5;
  return BOT_COMBAT.coverBombLift;
}

// ---------------------------------------------------------------------------
// Utility subs. botCanRandomAttackSub keeps deployables and markers out of
// the random "throw at a body 5-14 m away" decision: a Splash Wall, Beakon or
// Ink Mine thrown that way is wasted, and Angle Shooter / Point Sensor are
// markers, not attacks. Each sub instead gets one small, low-frequency rule
// here. Every rule reads only what the Bot legitimately knows: its own pose,
// ink, recent damage and placed objects; a target in clear sight on the latest
// perception tick (seeTimer > 1); its remembered last-seen spot (the tracked
// distance while hidden); and the map's own spawn pads. The press goes through
// botTryQuickSub, so the bomb cooldown (bombCd, booked only on the paid
// release), the main-action locks and the world admission gates all apply.
// Point Sensor at a target that just broke sight stays with botCoverBomb.
// INKWAVE calibration, not a retail measurement.
const pair = (base, span) => Object.freeze({ base, span });
export const BOT_UTILITY = Object.freeze({
  retryAfterAttempt: 1.5,   // seconds before another utility press is tried
  kidHold: .3,              // a release in squid form cancels the throw
  splashWall: Object.freeze({ min: 8, max: 16, recentDamage: 1.5, chance: .5, inkMargin: 20, deployDist: 7.72, delay: pair(8, 6) }),
  angleShooter: Object.freeze({ min: 4, max: 22, chance: .35, inkMargin: 20, delay: pair(6, 5) }),
  pointSensor: Object.freeze({ min: 11, max: 24, rangeShare: .9, chance: .4, inkMargin: 20, markMargin: 1.5, delay: pair(7, 6) }),
  beakon: Object.freeze({ spacing: 14, padClear: 15, maxOwned: 3, chance: .15, inkMargin: 20, delay: pair(12, 8) }),
  inkMine: Object.freeze({ spacing: 6, maxOwned: 2, retreatChance: .8, ambushChance: .3, ambushMin: 4, ambushMax: 14,
    ambushLost: 2, inkMargin: 15, delay: pair(6, 6) }),
  // Fizzy Bomb: S3 adds a pop at 40F and 40F+80F of held R (all-subs.mjs).
  fizzyTwoPop: 41 / 60, fizzyThreePop: 121 / 60, fizzySlack: .25,
  fizzyShakePeriod: .1,
  fizzyThreatDamage: 1, fizzyCalmDamage: 3, fizzyThreatDistance: 7,
  fizzyLowHp: 50, fizzyLowHpDamage: 2,
});
const UTILITY_SUBS = new Set(['splashWall', 'angleShooter', 'pointSensor', 'beakon', 'inkMine']);
const PLACED_AT_FEET = new Set(['beakon', 'inkMine']);
const clearSight = brain => !!brain?.target && (brain.seeTimer ?? 0) > 1 + 1e-9;
const wrapAngle = d => Math.atan2(Math.sin(d), Math.cos(d));
const WALL_PROBE = { pos: { x: 0, y: 0, z: 0 } };
const WALL_FROM = { x: 0, y: 0, z: 0 };
const WALL_TO = { x: 0, y: 0, z: 0 };

// Read team-shared public mark (revealedUntil[team]) without triggering
// Proxy get traps on sealed unit-test targets.
function isAlreadyTeamMarked(target, actor, now, margin = BOT_UTILITY.pointSensor.markMargin) {
  const team = actor?.team;
  if (!target || !Number.isInteger(team) || team < 0 || team > 1 || !Number.isFinite(now)) return false;
  const s3 = Object.getOwnPropertyDescriptor(target, 's3')?.value;
  const until = s3?.revealedUntil?.[team];
  return Number.isFinite(until) && until > now + margin;
}

// Point Sensor drag-ballistic pitch matching support-sensor-flight.mjs
// (speed = 82.8 WU/s, spawnSpeedY = 14.4 WU/s, gravity = 57.6 WU/s^2, airResist = 0.05866, origin +1.35Y).
export function botPointSensorPitch(dist, dy = 0) {
  if (!Number.isFinite(dist) || dist <= 1) return 0;
  const step = 1 / 60, speed = 82.8, sy = 14.4, g = 57.6, airResist = 0.05866;
  const r = 1 - airResist, logR = Math.log(r), sInf = r / airResist;
  const norm = Math.hypot(speed, sy), offset = Math.atan2(sy, speed);
  const targetDy = (Number.isFinite(dy) ? dy : 0) + 0.7 - 1.35;
  // Cap solve distance to the drag-limited flight envelope (~18.8 WU); targets
  // farther out (up to 24 WU) are still covered by the 6 WU sensor radius.
  const effDist = Math.min(dist, 18.8);
  let pitch = 0.25;
  for (let i = 0; i < 3; i++) {
    const vx = Math.max(15, speed * Math.cos(pitch) - sy * Math.sin(pitch));
    const frac = Math.min(0.95, (effDist / (step * vx)) / sInf);
    const s = frac * sInf;
    const n = Math.min(108, Math.log(1 - frac) / logR);
    const drop = g * step * step * sInf * (n - s);
    const vyNeed = (targetDy + drop) / (step * s);
    const ratio = Math.max(-0.95, Math.min(0.95, vyNeed / norm));
    pitch = Math.max(-0.85, Math.min(0.9, Math.asin(ratio) - offset));
  }
  return pitch;
}

function splashWallLandingSafe(brain, world, actor, yaw) {
  const ap = actor?.pos;
  if (!finite3(ap) || !Number.isFinite(yaw)) return true;
  const sx = Math.sin(yaw), sz = Math.cos(yaw), d = BOT_UTILITY.splashWall.deployDist;
  if (typeof world?.physics?.los === 'function') {
    WALL_FROM.x = ap.x; WALL_FROM.y = ap.y + 1.0; WALL_FROM.z = ap.z;
    WALL_TO.x = ap.x + sx * (d - 1.2); WALL_TO.y = ap.y + 1.0; WALL_TO.z = ap.z + sz * (d - 1.2);
    if (world.physics.los(WALL_FROM, WALL_TO) !== true) return false;
  }
  const wx = ap.x + sx * d, wz = ap.z + sz * d;
  let wy = ap.y;
  if (typeof world?.level?.groundHeight === 'function') {
    const floor = world.level.groundHeight(wx, wz, ap.y + 1.0);
    if (!Number.isFinite(floor) || floor <= -100 || Math.abs(floor - ap.y) > 1.2) return false;
    wy = floor;
  }
  if (typeof brain?._nearWater === 'function') {
    WALL_PROBE.pos.x = wx; WALL_PROBE.pos.y = wy; WALL_PROBE.pos.z = wz;
    if (brain._nearWater(WALL_PROBE, 1.0)) return false;
  }
  return true;
}
function ownSubObjects(world, actor, id, near, radius) {
  const list = world?.projectiles?._s3SubObjects;
  let count = 0, close = false;
  if (Array.isArray(list)) for (const o of list) {
    if (!o || o.dead || o.owner !== actor || o.subId !== id) continue;
    count++;
    if (near && finite3(o.pos) && Math.hypot(o.pos.x - near.x, o.pos.z - near.z) < radius) close = true;
  }
  return { count, close };
}
function utilityWanted(brain, world, actor, id, dt, dist, range, idealYaw, idealPitch, random) {
  const seen = clearSight(brain), fight = brain.mode === 'fight';
  const off = Math.hypot(wrapAngle((brain.aimYaw ?? 0) - idealYaw), (brain.aimPitch ?? 0) - idealPitch);
  const aimed = Number.isFinite(off) && dist > 0 && off < Math.max(.05, Math.atan2(.55, dist)) * 1.5;
  if (id === 'splashWall') {
    const r = BOT_UTILITY.splashWall;
    // Trading at mid range: the wall lands at fixed ~7.72WU along yaw, between the two.
    if (!fight || !seen || !aimed || !(dist >= r.min && dist <= r.max)) return null;
    if (!(actor.lastDamage < r.recentDamage) && !brain._firing) return null;
    if (ownSubObjects(world, actor, id).count > 0) return null;
    if (!splashWallLandingSafe(brain, world, actor, idealYaw)) return null;
    return random() < r.chance * dt ? r : null;
  }
  if (id === 'angleShooter' || id === 'pointSensor') {
    const r = BOT_UTILITY[id];
    const min = id === 'pointSensor' ? Math.max(r.min, (range || 0) * r.rangeShare) : r.min;
    if (!fight || !seen || !aimed || !(dist >= min && dist <= r.max)) return null;
    if (id === 'pointSensor' && isAlreadyTeamMarked(brain.target, actor, world?.time)) return null;
    return random() < r.chance * dt ? r : null;
  }
  if (id === 'beakon') {
    const r = BOT_UTILITY.beakon;
    // Own turf with nobody around: a forward jump point for the team.
    if (brain.mode !== 'paint' || brain.target || brain.hasLastSeen || actor.groundTeam !== 1) return null;
    const pad = world?.level?.spawnPads?.[actor.team];
    if (finite3(pad) && Math.hypot(pad.x - actor.pos.x, pad.z - actor.pos.z) < r.padClear) return null;
    const own = ownSubObjects(world, actor, id, actor.pos, r.spacing);
    if (own.close || own.count >= r.maxOwned) return null;
    return random() < r.chance * dt ? r : null;
  }
  if (id === 'inkMine') {
    const r = BOT_UTILITY.inkMine;
    const own = ownSubObjects(world, actor, id, actor.pos, r.spacing);
    if (own.close || own.count >= r.maxOwned) return null;
    // Retreating from a threat, or covering the corner a target just left by.
    if (brain.mode === 'retreat' && brain.target) return random() < r.retreatChance * dt ? r : null;
    if (!fight || seen || !brain.hasLastSeen || !(brain.lostTimer > 0 && brain.lostTimer < r.ambushLost)) return null;
    if (!(dist >= r.ambushMin && dist <= r.ambushMax)) return null;
    return random() < r.ambushChance * dt ? r : null;
  }
  return null;
}

/**
 * Utility sub decision, once per turf update after the mode branches.
 * Returns the requested sub id, or '' when nothing was pressed.
 */
export function botUtilitySub(brain, world, actor, dt, dist, range, idealYaw, idealPitch, subCost, random = Math.random) {
  if (!brain || !actor?.intent) return '';
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const it = actor.intent, wr = actor.weaponRunner;
  if (brain._utilKidT > 0) {
    brain._utilKidT = Math.max(0, brain._utilKidT - step);
    if (brain._bombAim || brain._releaseBomb || wr?.aimingSub || wr?.s3SubReady) it.squid = false;
  }
  brain._utilSubCd = Math.max(0, (brain._utilSubCd || 0) - step);
  const id = actor.weapon?.sub;
  if (!UTILITY_SUBS.has(id) || !(step > 0) || brain._utilSubCd > 0 || brain.bombCd > 0 || brain._footPaint) return '';
  if (actor.alive === false || !actor.grounded || !finite3(actor.pos)) return '';
  const rule = utilityWanted(brain, world, actor, id, step, Number.isFinite(dist) ? dist : 0,
    range, Number.isFinite(idealYaw) ? idealYaw : 0, Number.isFinite(idealPitch) ? idealPitch : 0, random);
  if (!rule) return '';
  if (!Number.isFinite(actor.ink) || !Number.isFinite(subCost) || !(actor.ink > subCost + rule.inkMargin)) return '';
  brain._utilSubCd = BOT_UTILITY.retryAfterAttempt;
  // Placed subs stand up out of a swim; thrown ones wait for the next chance.
  const squid = it.squid;
  if (squid && PLACED_AT_FEET.has(id)) it.squid = false;
  if (!botTryQuickSub(brain, world, rule.delay.base + random() * rule.delay.span)) { it.squid = squid; return ''; }
  brain._utilKidT = BOT_UTILITY.kidHold;
  if (id === 'pointSensor' && Number.isFinite(dist) && dist > 1) {
    const dy = brain.hasLastSeen && finite3(brain.lastSeenPos) ? brain.lastSeenPos.y - actor.pos.y : dist * Math.tan(Number.isFinite(idealPitch) ? idealPitch : 0);
    brain._utilThrowPitch = botPointSensorPitch(dist, dy);
    brain._utilThrowPitchT = 0.22;
    brain._utilThrowReleaseT = 0;
  }
  return id;
}

/** Apply pending sub lob pitch (Point Sensor) while aiming, holding R, or awaiting sub-ready release. */
export function botSubAimPitch(brain, actor, wantPitch, dt = 0) {
  if (brain && Number.isFinite(brain._utilThrowPitch)) {
    const wr = actor?.weaponRunner;
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const holding = Boolean(brain._bombAim || brain._releaseBomb);
    const awaitingLaunch = !holding && Boolean(wr?.aimingSub || wr?.s3SubReady?.pending);
    if (actor?.alive !== false && !actor?.superJumpState && !actor?.intent?.special &&
        actor?.weapon?.sub === 'pointSensor' && (holding || awaitingLaunch)) {
      if (awaitingLaunch) {
        if (!(brain._utilThrowReleaseT > 0)) {
          brain._utilThrowPitch = NaN;
          brain._utilThrowPitchT = 0;
          brain._utilThrowReleaseT = 0;
          return wantPitch;
        }
        brain._utilThrowReleaseT = Math.max(0, brain._utilThrowReleaseT - step);
      }
      return brain._utilThrowPitch;
    }
    brain._utilThrowPitch = NaN;
    brain._utilThrowPitchT = 0;
    brain._utilThrowReleaseT = 0;
  }
  return wantPitch;
}

/** Danger that makes a Fizzy Bomb go out at once instead of being shaken. */
export function botFizzyThreat(brain, actor) {
  if (Number.isFinite(actor?.lastDamage) && actor.lastDamage < BOT_UTILITY.fizzyThreatDamage) return true;
  if (Number.isFinite(actor?.hp) && actor.hp < BOT_UTILITY.fizzyLowHp &&
      Number.isFinite(actor?.lastDamage) && actor.lastDamage < BOT_UTILITY.fizzyLowHpDamage) return true;
  if (!clearSight(brain) || !brain.hasLastSeen || !finite3(brain.lastSeenPos) || !finite3(actor?.pos)) return false;
  return Math.hypot(brain.lastSeenPos.x - actor.pos.x, brain.lastSeenPos.z - actor.pos.z) < BOT_UTILITY.fizzyThreatDistance;
}
/** Held-R seconds for this Fizzy throw: 0 (tap), two pops, or three when calm and unseen. */
export function botFizzyHoldGoal(brain, actor) {
  if (actor?.weapon?.sub !== 'fizzy' || botFizzyThreat(brain, actor)) return 0;
  // Boss Battle perceives through bTgt, not seeTimer, and dodges by diving: keep its plain tap throw.
  if (brain?.bTgt || brain?.mode === 'boss') return 0;
  const calm = !clearSight(brain) && !(actor.lastDamage < BOT_UTILITY.fizzyCalmDamage);
  return calm ? BOT_UTILITY.fizzyThreePop : BOT_UTILITY.fizzyTwoPop;
}
/**
 * Called by _tail on the frames after a sub press. True keeps R held (Fizzy
 * charge); false lets the ordinary one-frame release go out. The hold ends at
 * the goal, on any threat, or when the runner is no longer aiming the sub.
 */
export function botSubHoldStep(brain, actor, dt) {
  if (!brain || !actor) return false;
  const wr = actor.weaponRunner;
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  // Point Sensor: briefly hold R while the aim spring settles to the parabolic throw pitch,
  // then keep the pitch locked across sub-ready's pending startup frames until launch or cancel.
  if (actor.weapon?.sub === 'pointSensor' && Number.isFinite(brain._utilThrowPitch)) {
    brain._utilThrowPitchT = Math.max(0, (brain._utilThrowPitchT || 0) - step);
    const settled = Math.abs((actor.aimPitch ?? 0) - brain._utilThrowPitch) <= 0.05;
    const hit = Number.isFinite(actor.lastDamage) && actor.lastDamage < BOT_UTILITY.fizzyThreatDamage;
    const canLaunch = actor.alive !== false && !actor.superJumpState && !actor.intent?.special && Boolean(wr?.aimingSub);
    if (canLaunch && !settled && !hit && brain._utilThrowPitchT > 0) {
      if (actor.intent) actor.intent.squid = false;
      return true;
    }
    brain._utilThrowPitchT = 0;
    if (canLaunch) {
      brain._utilThrowReleaseT = 0.35;
      if (actor.intent) actor.intent.squid = false;
    } else {
      brain._utilThrowPitch = NaN;
      brain._utilThrowReleaseT = 0;
    }
    return false;
  }
  // Letting go of a Fizzy while the squid input is down cancels it, so a
  // release that is meant to throw (goal reached, threat, tap) stands up.
  const releaseThrows = () => {
    brain._fizzyShake = false;
    brain._fizzyShakeT = 0;
    if (actor.intent && wr?.aimingSub && actor.weapon?.sub === 'fizzy' && actor.alive !== false &&
        !actor.superJumpState && !actor.intent.special) actor.intent.squid = false;
    return false;
  };
  if (!(brain._subHoldGoal > 0)) {
    const goal = wr?.aimingSub ? botFizzyHoldGoal(brain, actor) : 0;
    if (!(goal > 0)) return releaseThrows();
    brain._subHoldGoal = goal; brain._subHoldT = 0; brain._fizzyShakeT = 0;
  }
  brain._subHoldT += step;
  const held = Number.isFinite(wr?.s3SubHold) ? wr.s3SubHold : brain._subHoldT;
  if (actor.alive === false || actor.superJumpState || actor.intent?.special || !wr?.aimingSub ||
      actor.weapon?.sub !== 'fizzy' || held + 1e-9 >= brain._subHoldGoal ||
      brain._subHoldT >= brain._subHoldGoal + BOT_UTILITY.fizzySlack || botFizzyThreat(brain, actor)) {
    brain._subHoldGoal = 0; brain._subHoldT = 0;
    return releaseThrows();
  }
  if (actor.intent) {
    actor.intent.squid = false;
    // Drive real FIZZY_ACCEL jump-rising-edge shake at a human, dt-based cadence (~10 Hz)
    // when safe from water hazards so charge rate is independent of tick rate.
    if (!brain._nearWater?.(actor, 1.2)) {
      const nextT = (Number.isFinite(brain._fizzyShakeT) ? brain._fizzyShakeT : 0) - step;
      if (nextT <= 1e-9) {
        actor.intent.jump = true;
        brain._fizzyShake = true;
        brain._fizzyShakeT = BOT_UTILITY.fizzyShakePeriod;
      } else {
        actor.intent.jump = false;
        brain._fizzyShake = false;
        brain._fizzyShakeT = nextT;
      }
    } else {
      actor.intent.jump = false;
      brain._fizzyShake = false;
    }
  }
  return true;
}
