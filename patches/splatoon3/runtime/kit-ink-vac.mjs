import { SnapshotPool } from './snapshot-pool.mjs';
// Only primitive transport IDs are cached; unusual values retain native string coercion.
const inhaleActorIdentities = new WeakMap();
function inhaleActorIdentity(actor) {
  const nid = actor.nid;
  if (nid === undefined) return actor;
  const owner = actor.owner;
  if (typeof owner !== 'string' || !Number.isSafeInteger(nid)) return `${owner}:${nid}`;
  let cached = inhaleActorIdentities.get(actor);
  if (!cached || cached.owner !== owner || cached.nid !== nid) {
    cached = { owner, nid, key: `${owner}:${nid}` }; inhaleActorIdentities.set(actor, cached);
  }
  return cached.key;
}
// Splat Charger special "Ink Vac" (Splatoon 3 SpBlower) for the public composed
// INKWAVE runtime. Owned by the freebuff-8 kit task. Native id: 'inkVac'.
//
// Pinned raw values (WeaponSpBlower.game__GameParameterTable.json, Leanny/splat3
// @7280ff9c 11.3.0):
//   InhaleParam.LengthMax 15 · RadiusMin{Low,Mid,High} .8/1.1/1.4
//                        · RadiusMax{Low,Mid,High} 3.3/3.8/4.3
//   ExhaleParam.DirectDamage 2200 · FlyGravity .003 · FlyPositionAirResist .01
//   ExhaleParam.SpawnSpeedZSpecUp{Low,Mid,High} .55 · SpawnSpeedZMaxCharge .7
//   ExhaleParam.SpawnBlastWaitFrame 50
//   WeaponParam.InhaleToExhaleWaitFrame 20 · ExhaleWaitFrame 150
//   ExhaleBlastParam{Min,Max}Charge.PaintRadius 6.0/11.0 · DistanceDamage.Damage 2200
//
// Damage uses the repository's established conversion rawDamageToHP "/10" (see
// profile.json calibration.unitConversions), so the pinned 2200 raw is 220 HP.
// That exceeds the 100 HP actor pool, i.e. the countershot splats on contact: a
// PHYSICAL SCALE LIMITATION of copying the raw Splatoon number into INKWAVE's HP
// pool, not a claim about the hardware. (rawToHp = 100/3000 is NOT used here.)
//
// The radius fields' spatial meaning remains an interpretation: this runtime reads
// RadiusMin/RadiusMax as the near/far ends of a widening frustum. Their Low/Mid/High
// values are Special Power Up tiers (not charge tiers); the source controls are
// evenly spaced, so the normalized profile gear curve resolves them exactly.
//
// REMOTE REPLAY: this module owns an explicit replay API (replayInkVac) that the
// parent wires into the native NetMatch transport. No native source, adapter,
// profile or network file is touched here; see INK_VAC_EVENTS below.

import { kitSubFor } from './kit-subs.mjs';
import { createVacVortex } from './special-motion.mjs';
import { withSpecialPresentation } from './special-presentation-owner.mjs';
import { BIG_BUBBLER_RAW, bigBubblerDomes, bigBubblerRemoteDomes, damageBigBubblerFromInkVac } from './kit-big-bubbler.mjs';
import {splashPaintFootprint} from './blaster-flight-paint.mjs';
import {startSpecialGauge,endSpecialGauge} from './tacticooler-gauge.mjs';
import { registerReplicaRetirement } from './replica-retirement.mjs';

let api = null;
const INSTALL = Symbol.for('inkwave.s3.kit-ink-vac.install.v1');
export const VAC_ID = 'inkVac';

const RAW_TO_HP = 10;             // repository conversion rawDamageToHP: "/10"
// #1090: S3 Ink Vac gauge is damage-equivalent (~1100 HP), not round count.
// 1100 is the Wiki's estimated approximate capacity; upper bound prevents infinite/NaN
// transport values, but is not proof of the remote projectile's damage.
const ABSORB_CAPACITY_HP = 1100;
const MAX_ACCEPTED_DAMAGE_HP = 220;
const SCREEN_ABSORB_DAMAGE_HP = 400; // pinned Chimney MoveParam.DamageValueForDamageTag 4000 /10
const INHALE_LENGTH = 15;         // pinned LengthMax
const OWNER_MOVE_SPEED_MIN_CHARGE = 0.09;   // pinned WeaponParam.MoveSpeedMinCharge (per 60 Hz frame)
const OWNER_MOVE_SPEED_FULL_CHARGE = 0.07;  // pinned WeaponParam.MoveSpeedFullCharge (per 60 Hz frame)
// S3mix 11.3.0 measures the distinct firing-mode speed as .72 DU/frame;
// INKWAVE uses 1/10 of that distance scale. It is not an inherited JSON default.
const OWNER_MOVE_SPEED_EXHALE = 0.072;
const INHALE_LENGTH_ADD_PER_FRAME = 0.3334; // pinned LengthAddPerFrame
const OBJECT_DAMAGE_PER_FRAME = 20 / RAW_TO_HP; // pinned DamagePerFrameByObject, raw -> HP
const INHALE_OBJECT_CAUSE = 'BlowerInhale'; // object-rate table row; exhale uses BlowerExhale_BombCore
const NEAR_LOW = 0.8, NEAR_MID = 1.1, NEAR_HIGH = 1.4; // pinned RadiusMin Low/Mid/High
const FAR_LOW = 3.3, FAR_MID = 3.8, FAR_HIGH = 4.3;    // pinned RadiusMax Low/Mid/High
const SPEED_LOW = 0.55, SPEED_HIGH = 0.7;// pinned SpawnSpeedZ (per frame)
const SPAWN_SPEED_Y = 0.08;      // pinned SpawnSpeedY and SpawnSpeedYMaxCharge
const MIN_PLAYER_RADIUS = 0.4;   // pinned ExhaleCollisionParam.RadiusForPlayerMinCharge
const MUZZLE_OFFSET = 1, MUZZLE_RADIUS = 1.2; // pinned InhaleParam.MuzzleCollision*
const FOOT_PAINT_FRAMES=20, FOOT_PAINT_WIDTH=1.5, FOOT_PAINT_DEPTH=2;
const FOOT_PAINT_SHAPE=Object.freeze(splashPaintFootprint({radius:FOOT_PAINT_WIDTH,stretch:FOOT_PAINT_DEPTH-1}));
const FLY_GRAVITY = 0.003;        // pinned per frame^2
const FLY_AIR_RESIST = 0.01;      // pinned per frame
const SPAWN_BLAST_WAIT = 50;      // pinned frames: native projectile LIFETIME before detonation
const INHALE_TO_EXHALE_WAIT = 20; // pinned frames
const EXHALE_WAIT = 150;           // pinned frames: maximum return-shot hold
const BLAST_MIN = 6.0, BLAST_MAX = 11.0;// pinned blast paint radius
// Bounded duplicate-proposal memory per owner: a proposal is keyed by
// source projectile + activation, and only the last PROPOSAL_MEMORY keys count.
const PROPOSAL_MEMORY = 64;
// Bounded release/dispose tombstones per replica: a delayed activation naming an
// ended serial must never resurrect a cone. Only the last TOMBSTONE_MEMORY end.
const TOMBSTONE_MEMORY = 32;
// An absorption key is a short transport token, never free-form text.
const MAX_KEY_LENGTH = 64;
const KEY_PATTERN = /^[A-Za-z0-9#._:-]{1,64}$/;

// The isolated receiver contact probe shares the native exhale constants and
// descriptor. It never joins the projectile pool or changes a live Vac state.
export function restoreNativeInkVacProbe(p) {
  if(p?.wid!==VAC_ID||p.type!=='blast'||!Number.isFinite(p.radius)||p.radius<BLAST_MIN-.011||p.radius>BLAST_MAX+.011)return false;
  const charge=clamp01((p.radius-BLAST_MIN)/(BLAST_MAX-BLAST_MIN));
  if(Math.abs(Math.hypot(p.vel.x,p.vel.y-SPAWN_SPEED_Y*60,p.vel.z)-exhaleSpeed(charge))>.025)return false;
  const descriptor=inkVacBlastDescriptor(charge);
  Object.assign(p,{s3SpecialWeapon:descriptor,s3Weapon:descriptor,damage:exhaleDamage(),
    size:charge<=1e-10?MIN_PLAYER_RADIUS:.2,life:SPAWN_BLAST_WAIT/60,delay:0,straight:0,
    grav:FLY_GRAVITY*3600,drag:FLY_AIR_RESIST*60});
  return true;
}

export const INK_VAC_CALIBRATION = Object.freeze({
  // #1149: ReceiveDamageForPlayer 15 raw /10 *60 = 90 HP-equivalent/s.
  actorContactDamagePerSecond: 90,
  objectContactDamagePerSecond: OBJECT_DAMAGE_PER_FRAME * 60,
  objectContactDamagePerSourceFrame: OBJECT_DAMAGE_PER_FRAME,
  // Pinned 11.3.0 PoisonMistForPlayer.SideStepInkConsumeRate. This multiplier
  // is explicit even though ordinary drain/speed defaults are absent.
  actorDodgeInkCostScale: 3.5,
  actorInkFractionPerSecond: .0022 * 60,
  actorMoveSpeedScale: .6,
  // #1149: PoisonMistForPlayer.SideStepInkConsumeRate 3.5 (Leanny/splat3 @7280ff9c,
  // WeaponSpBlower). Applied to the Dualies dodge-roll admission cost only.
  sideStepInkConsumeRate: 3.5,
  actorSuppressionStatus: 'Wiki 11.3.0 measurement: .22% tank/source frame; 60% movement cap remains engineering calibration; sparse PoisonMistForPlayer data omits these defaults',
  rawToHp: RAW_TO_HP,
  framesPerSecond: 60,
  breathOriginHeight: 1.0,   // intake origin above feet (kid chest) — calibration
  absorbCapacityDamage: ABSORB_CAPACITY_HP,
  absorbDamageLimit: MAX_ACCEPTED_DAMAGE_HP,
  screenAbsorbDamageLimit: SCREEN_ABSORB_DAMAGE_HP,
  absorbStatus: 'damage-proportional, 1100 community-estimated approximate S3 capacity, not an extracted exact value; remote source damage requires separate authoritative hit attestation',
  exhaleMoveSpeedStatus: 'S3mix 11.3.0 measured .72 DU/source frame, normalized .072 *60; distinct from pinned charge-dependent inhale speed',
  activationFrames: 17, inhaleStartHumanFrames: 12, inhaleStartSquidFrames: 18,
  inputTimingStatus: 'S3mix 11.3.0 measured startup 17F; human intake starts on13th held frame, squid on19th; retail input sampling unmeasured',
  inhaleLengthAddPerFrame: INHALE_LENGTH_ADD_PER_FRAME,
  inhaleLengthStatus: 'pinned LengthAddPerFrame .3334 and LengthMax 15; reach grows to maximum in about 45 gameplay frames',
  intakeRadiusTiers: Object.freeze({ near: Object.freeze([NEAR_LOW, NEAR_MID, NEAR_HIGH]), far: Object.freeze([FAR_LOW, FAR_MID, FAR_HIGH]) }),
  muzzleCollisionOffset: MUZZLE_OFFSET, muzzleCollisionRadius: MUZZLE_RADIUS,
  playerCollisionMinCharge: MIN_PLAYER_RADIUS,
  playerCollisionStatus: 'explicit min-charge radius .4; charged player-radius defaults are omitted, so other charges retain the prior calibrated .2 rather than inventing an endpoint',
  spawnSpeedY: SPAWN_SPEED_Y,
  footPaintFrames:FOOT_PAINT_FRAMES,
  footPaintStatus:'pinned PaintSplashSpanFrame20, offset(-.3,-.7,-.7), WidthHalf1.5 and DepthScale2; instantaneous native ground projection and actor-yaw/chest basis remain INKWAVE calibration',
  geometry: 'frustum grows from zero to LengthMax at LengthAddPerFrame; RadiusMin/RadiusMax are interpreted as near/far, with Low/Mid/High as Special Power Up tiers; projectile intake also includes the independent source muzzle sphere',
  geometryStatus: 'reach and Special Power Up control points pinned; near/far interpretation of RadiusMin/RadiusMax remains calibrated',
  speedStatus: 'pinned per-frame values multiplied by 60 to per-second',
  damageStatus: 'pinned raw 2200 with repository /10 conversion; exceeds the 100 HP pool (instakill) — physical scale limitation',
  objectDamageStatus: 'pinned InhaleParam.DamagePerFrameByObject 20 raw /10 = 2 HP per 60 Hz source frame (120 HP/s); Big Bubbler uses its own owner damage API and applies BarrierParam.DamgeRatio once',
  // #1042: S3 suction lasts up to 360F / 6 s. ExhaleWaitFrame is a
  // separate 150F / 2.5 s return-shot hold and must never cap suction.
  inhaleDurationSeconds: 6,
  inhaleDurationStatus: 'community-verified S3 suction cap: 360F / 6.0 s',
  exhaleHoldSeconds: EXHALE_WAIT / 60,
  exhaleHoldStatus: 'pinned ExhaleWaitFrame 150: post-suction return-shot hold / automatic-fire deadline',
  minInhaleSeconds: 0, // no artificial minimum;20F is the post-suction transition
  inhaleToExhaleSeconds: INHALE_TO_EXHALE_WAIT / 60,
  minInhaleStatus: 'no minimum inhale; pinned InhaleToExhaleWaitFrame 20 is the post-completion transition, before the150F shot window',
  burstLifetimeSeconds: SPAWN_BLAST_WAIT / 60,
  burstLifetimeStatus: 'pinned SpawnBlastWaitFrame 50 used as the native projectile lifetime; delay stays 0 so the native integrator runs immediately and bursts on the age>life deadline',
  proposalMemory: PROPOSAL_MEMORY,
  tombstoneMemory: TOMBSTONE_MEMORY,
  proposalKeyMaxLength: MAX_KEY_LENGTH,
  authorityStatus: 'the absorb branch validates the claimed sender against the transport-resolved actor, the installed peer-binding validator, team, liveness, the locally-owned live target and the exact live serial. WITHOUT a parent-installed validator the peer binding cannot be checked from a replayed payload and that gap is not papered over.',
  replicaStuckGuardSeconds: 11,
  replicaStuckGuardStatus: 'presentation-only failsafe: 6 s suction + 2x the pinned 2.5 s return-shot hold; owner release/dispose remains authoritative.',
  status: 'pinned geometry/ballistics/timings; origin height, the frustum field reading and foot-splash ground projection remain calibration',
});

const lerp = (a, b, t) => a + (b - a) * Math.max(0, Math.min(1, t));
const clamp01 = v => Math.max(0, Math.min(1, v));
const states = new WeakMap();
const liveStates = new Set();
const vacLife=a=>Math.max(Number.isSafeInteger(a?.netLife)?a.netLife:0,Number.isSafeInteger(a?.net?.lastLife)?a.net.lastLife:0);
const currentVacOwner=state=>state.actor.alive!==false&&!!state.actor.remote===state.remote
  &&state.actor.owner===state.authorityOwner&&vacLife(state.actor)===state.authorityLife
  &&state.game.match===state.match;
const ownsVacGauge=state=>!state.remote&&!state.actor.remote&&state.actor.owner===state.authorityOwner
  &&vacLife(state.actor)===state.authorityLife&&state.game.match===state.match;
function syncInkVacGauge(state){
  const a=state.actor,fraction=state.phase==='inhale'?clamp01(1-state.t/INK_VAC_CALIBRATION.inhaleDurationSeconds):0;
  if(a.specialActive?.id===VAC_ID)a.specialActive.gaugeFraction=fraction;
  if(ownsVacGauge(state))a.special=state.gaugeCost*fraction;
  return fraction;
}

// ---------------------------------------------------------------------------
// Remote replay contract.
//
// Native packEvent/unpackEvent only survive TOP-LEVEL scalars, [x,y,z] vectors
// and actors ({n: nid}) -- nested objects and any other array are dropped -- so
// every payload below is deliberately FLAT. Native `_onLocalEvent` and
// `_playEvent` both read `e.actor || e.victim`, so `actor` is the SHOOTER for an
// absorption proposal and the Vac OWNER for every owner-emitted event.
export const INK_VAC_EVENTS = Object.freeze({
  // { actor: owner, kit, serial, charge, power, nid? }
  activation: 'special:inkvac',
  // { actor: owner, kit, serial, charge }  owner-approved charge state
  charge: 'special:inkvac-charge',
  // { actor: shooter, target: vac owner, kit, serial, key, damage, sub?, special? } credit PROPOSAL
  absorb: 'special:inkvac-absorb',
  // { actor: owner, kit, serial, charge }  the countershot itself travels as a
  // native recProj/ghostProjectile packet, so this carries NO projectile.
  release: 'special:inkvac-release',
  // { actor: owner, kit, serial }
  dispose: 'special:inkvac-dispose',
});

const seenProposals = new WeakMap();
// Sender/peer ownership cannot be decided from a replayed payload alone: only the
// native transport knows which peer a packet arrived from. The parent installs
// that binding; until it does, this module records the gap instead of assuming it.
let senderValidator = null;
const tombstones = new WeakMap();
const KNOWN_EVENTS = new Set(Object.values(INK_VAC_EVENTS));
let actorIdentSeq = 0, activationSeq = 0, proposalSeq = 0;
const idents = new WeakMap();
const remoteSerials = new WeakMap();

// Stable identity for actors the transport cannot address by nid (bots, tests).
function identityOf(a) {
  let i = idents.get(a);
  if (i === undefined) { i = ++actorIdentSeq; idents.set(a, i); }
  return i;
}
/** Public, collision-free activation id: the real nid when the transport has one. */
export function activationKey(actor, serial) { return `${actor.nid !== undefined ? actor.nid : 'i' + identityOf(actor)}#${serial}`; }

function proposalLedger(owner) {
  let s = seenProposals.get(owner);
  if (!s) { s = { set: new Set(), order: [] }; seenProposals.set(owner, s); }
  return s;
}

/** Parent hook: fn(actor, fromPeerId) must be true only when the transport really
 *  delivered that packet from the peer that owns `actor`. */
export function installInkVacSenderValidator(fn) {
  senderValidator = typeof fn === 'function' ? fn : null;
  return senderValidator;
}

function tombstoneLedger(subject) {
  let s = tombstones.get(subject);
  if (!s) { s = { set: new Set(), order: [] }; tombstones.set(subject, s); }
  return s;
}
// Recorded even when no live replica state exists, so a release that overtakes its
// own activation still blocks the delayed activation.
function addTombstone(subject, serial) {
  const s = tombstoneLedger(subject);
  if (s.set.has(serial)) return false;
  s.set.add(serial); s.order.push(serial);
  while (s.order.length > TOMBSTONE_MEMORY) s.set.delete(s.order.shift());
  return true;
}
function hasTombstone(subject, serial) { return !!tombstones.get(subject)?.set.has(serial); }

function requireApi() { if (!api) throw new Error('INKWAVE kit-ink-vac not installed'); return api; }
export function inkVacState(actor) { return states.get(actor) || null; }
function remoteStateOf(actor) {
  const s = actor && states.get(actor);
  return s && s.remote ? s : null;
}

// The pinned Low/Mid/High radii use normalized Special Power Up gear progress.
// The middle values are exact midpoints, so lerp matches the canonical gear curve.
export function intakeNearRadius(specialPower) { return lerp(NEAR_LOW, NEAR_HIGH, specialPower); }
export function intakeFarRadius(specialPower) { return lerp(FAR_LOW, FAR_HIGH, specialPower); }
// Owner walking target while the Vac is held (inhale and the pre-release hold).
// Source endpoints are pinned; interpolation between them is INKWAVE's.
export function inkVacOwnerMoveSpeed(charge, phase = 'inhale') {
  if (phase === 'exhale') return OWNER_MOVE_SPEED_EXHALE * 60;
  return lerp(OWNER_MOVE_SPEED_MIN_CHARGE, OWNER_MOVE_SPEED_FULL_CHARGE, Math.max(0, Math.min(1, Number.isFinite(charge) ? charge : 0))) * 60;
}
export function blastRadius(charge) { return lerp(BLAST_MIN, BLAST_MAX, charge); }
export function exhaleDamage() { return 2200 / RAW_TO_HP; }
// Pinned per-frame spawn speed -> INKWAVE units/second.
export function exhaleSpeed(charge) { return lerp(SPEED_LOW, SPEED_HIGH, charge) * INK_VAC_CALIBRATION.framesPerSecond; }

// Resolved special-blast descriptor consumed by the native burst. The parent adapts
// native _blastBurst to `p.s3SpecialWeapon || WEAPONS.blaster`, so every field the
// native burst reads is supplied here with provenance. Both `damageBands` and
// `splashBands` are provided because the parent supports either.
export function inkVacBlastDescriptor(charge) {
  const radius = blastRadius(charge), damage = exhaleDamage();
  return Object.freeze({
    id: VAC_ID, name: 'Ink Vac', kind: 'special',
    splashRadius: radius, burstRadius: radius, impactRadius: radius,
    splashDamageMax: damage, splashDamageMin: damage,
    splashBands: Object.freeze([[0, damage], [radius, damage]]),
    damageBands: Object.freeze([[0, damage], [radius, damage]]),
    provenance: Object.freeze({
      blastRadius: 'ExhaleBlastParam{Min,Max}Charge.PaintRadius 6.0/11.0 (pinned)',
      damage: 'ExhaleParam.DirectDamage & DistanceDamage.Damage = 2200 raw via repository rawDamageToHP /10 = 220 HP (exceeds 100 HP pool; scale limitation)',
      chargeScale: 'blast radius lerps 6.0 -> 11.0 with charge; damage flat inside the pinned radius',
    }),
  });
}

// Full 3D aim-aligned forward (vertical included) and the intake origin. A zero
// aim vector (before the first update, or after a reset) must not degenerate the
// intake, so fall back to the actor's facing and then to +Z.
function forwardOf(a, out) {
  out.copy(a.aimDir);
  if (out.lengthSq() < 1e-12) {
    out.set(Math.sin(a.aimYaw ?? 0), 0, Math.cos(a.aimYaw ?? 0));
    if (out.lengthSq() < 1e-12) out.set(0, 0, 1);
  }
  return out.normalize();
}
function originOf(a, out) { return out.set(a.pos.x, a.pos.y + INK_VAC_CALIBRATION.breathOriginHeight, a.pos.z); }

// Shared launch snapshot. Reading it does not allocate a real projectile,
// advance the charge state, consume ink or emit a network record.
export function inkVacExhaleKinematics(actor,charge=0){
  const {THREE}=requireApi(),amount=clamp01(charge);
  const origin=originOf(actor,new THREE.Vector3());
  const velocity=forwardOf(actor,new THREE.Vector3()).multiplyScalar(exhaleSpeed(amount));
  velocity.y+=SPAWN_SPEED_Y*60;
  return {origin,velocity,charge:amount,life:240/INK_VAC_CALIBRATION.framesPerSecond,
    blastWaitSeconds:SPAWN_BLAST_WAIT/INK_VAC_CALIBRATION.framesPerSecond,
    straight:0,grav:FLY_GRAVITY*3600,drag:FLY_AIR_RESIST*60,
    size:MIN_PLAYER_RADIUS};
}

// Analytic first entry of segment start->end into the truncated frustum.
// Inside <=> 0 <= along(t) <= LengthMax AND F(t) <= 0, where
// F(t) = radial^2(t) - radius(along(t))^2 is a quadratic in t and along(t) is linear.
// The allowed t interval comes from the truncation, then the first F(t) <= 0 inside
// it is found from the quadratic roots. No sampling, no per-projectile allocation.
function firstEntry(state, start, end) {
  if(state.sucking===false||!currentVacOwner(state))return Infinity;
  const { _org: o, _fwd: f, _m: m, _e: e } = state;
  originOf(state.actor, o); forwardOf(state.actor, f);
  m.copy(start).sub(o);
  e.copy(end).sub(start);
  const segLen = e.length();
  const L = state.length, near = state.nearR, far = state.farR;
  if (!(L > 0)) return Infinity;
  const k = (far - near) / L;
  const a0 = m.dot(f), a1 = e.dot(f);

  // Allowed parameter interval from the truncated extent along the aim axis.
  let lo = 0, hi = 1;
  if (Math.abs(a1) < 1e-12) {
    if (a0 < -1e-9 || a0 > L + 1e-9) return Infinity;
  } else if (a1 > 0) {
    lo = Math.max(lo, -a0 / a1);
    hi = Math.min(hi, (L - a0) / a1);
  } else {
    lo = Math.max(lo, (L - a0) / a1);
    hi = Math.min(hi, -a0 / a1);
  }
  if (lo > hi) return Infinity;                       // the step never reaches the volume

  const M0 = m.lengthSq() - a0 * a0;
  const M1 = m.dot(e) - a0 * a1;
  const M2 = e.lengthSq() - a1 * a1;
  const C2 = M2 - k * k * a1 * a1;
  const C1 = 2 * (M1 - near * k * a1 - k * k * a0 * a1);
  const C0 = M0 - near * near - 2 * near * k * a0 - k * k * a0 * a0;
  const F = t => (C2 * t + C1) * t + C0;
  // A root that is analytically on the surface can land a few ulps outside after
  // rounding, so accept a small scale-relative tolerance instead of requiring F <= 0.
  const tol = 1e-9 * Math.max(1, Math.abs(C0), Math.abs(C1), Math.abs(C2));
  const inside = t => F(t) <= tol;

  if (segLen < 1e-9) return inside(lo) ? 0 : Infinity;   // degenerate segment: point test
  if (inside(lo)) return lo * segLen;                     // already inside at interval start
  const disc = C1 * C1 - 4 * C2 * C0;
  if (disc < 0) return Infinity;                           // never crosses the surface
  const sq = Math.sqrt(disc);
  let first,second,count=0;
  if(Math.abs(C2)>1e-12){
    first=(-C1-sq)/(2*C2);second=(-C1+sq)/(2*C2);count=2;
    // Match stable numeric sort, including unordered NaN pairs.
    if(second-first<0){const swap=first;first=second;second=swap;}
  }else if(Math.abs(C1)>1e-12){first=-C0/C1;count=1;}
  for(let index=0;index<count;index++){
    const t=index===0?first:second;
    if(t<lo-1e-9||t>hi+1e-9)continue;
    if(inside(t))return Math.max(lo,t)*segLen;
  }
  return Infinity;
}

// Independent source muzzle sphere, centred one source metre along the aim.
// Reuse the state's scratch vectors; return the same distance contract as wind.
function muzzleEntry(state, start, end) {
  if (state.sucking === false || !currentVacOwner(state) || !(state.length > 0)) return Infinity;
  const { _org: o, _fwd: f, _m: m, _e: e } = state;
  originOf(state.actor, o).addScaledVector(forwardOf(state.actor, f), MUZZLE_OFFSET);
  m.copy(start).sub(o); e.copy(end).sub(start);
  const c = m.lengthSq() - MUZZLE_RADIUS * MUZZLE_RADIUS;
  if (c <= 1e-10) return 0;
  const aa = e.lengthSq();
  if (!(aa > 1e-20)) return Infinity;
  const b = m.dot(e), discriminant = b * b - aa * c;
  if (discriminant < 0) return Infinity;
  const t = (-b - Math.sqrt(discriminant)) / aa;
  return t >= -1e-10 && t <= 1 + 1e-10 ? Math.max(0, t) * Math.sqrt(aa) : Infinity;
}

// ---------------------------------------------------------------------------
// Narrow candidate hook. Returns { distance, onHit } when the projectile enters
// the held intake, else null. Does not integrate or scan native projectiles.
export function inkVacAbsorbCandidate(actor, start, end, projectile) {
  const liveState=states.get(actor);
  // Query-only guides must not move the intake owner's scratch pose.
  const state=projectile?.s3Prediction&&liveState?{...liveState,
    _fwd:liveState._fwd.clone(),_org:liveState._org.clone(),_q:liveState._q.clone(),
    _m:liveState._m.clone(),_e:liveState._e.clone()}:liveState;
  if (!state || state.phase !== 'inhale' || !projectile) return null;
  if (projectile.team === actor.team) return null;
  if (projectile.s3InkVacAbsorbed) return null;
  const { G } = api;
  // The wind can shield a covered teammate from every direction (S3mix).
  // Direction alone must not reject a lateral/outgoing shot crossing the volume.
  // The source supplies a separate, larger muzzle collider as well as the wind.
  const distance = Math.min(firstEntry(state, start, end), muzzleEntry(state, start, end));
  if (!Number.isFinite(distance)) return null;
  // Line of sight at the first-contact point (an intervening wall blocks intake).
  const segmentLength=start.distanceTo(end);
  const q = state._q.copy(start).lerp(end, segmentLength > 0 ? distance / segmentLength : 0);
  if (G.physics?.los && !G.physics.los(originOf(actor, state._org), q)) return null;
  return { distance, kind: 'ink-vac', onHit: () => projectile.s3Prediction?false:absorb(liveState, projectile) };
}

// Credit the held local intake by its OWN calibration value. Only the owner may
// credit; a replica never calls this from a replayed packet.
export function inkVacChargeFromDamage(damage, capacity = INK_VAC_CALIBRATION.absorbCapacityDamage) {
  return Number.isFinite(damage) && Number.isFinite(capacity) && capacity > 0
    ? Math.max(0, Math.min(1, damage / capacity)) : 0;
}
// Native shots carry their authoritative damage in projectile.damage. If a
// special object has no such value, neutralise it without inventing credit.
function absorbedDamageEquivalent(projectile) {
  const raw = projectile?.damage;
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}
// The Vac owner does not trust an arbitrary damage amount from a client.
// Its independently known, authenticated shooter's weapon bounds proposals.
function proposalWeaponDamage(weapon) {
  if (!weapon) return 0;
  // The receiver's equipped weapon bounds the claimed projectile damage.
  // Chargers have a charge-dependent damageMax, not a fixed damage scalar.
  const damage=weapon.damage,max=weapon.damageMax,head=weapon.damageHead,direct=weapon.directDamage,
    flick=weapon.flickDamageNear,min=weapon.damageMin;
  if(Number.isFinite(damage)&&damage>0)return damage;
  if(Number.isFinite(max)&&max>0)return max;
  if(Number.isFinite(head)&&head>0)return head;
  if(Number.isFinite(direct)&&direct>0)return direct;
  if(Number.isFinite(flick)&&flick>0)return flick;
  return Number.isFinite(min)&&min>0?min:0;
}
// #1090: a thrown bomb retains its own sub identity. The main weapon's damage
// is not a bound for that separate attack (e.g. Suction Bomb 180 vs Shooter 36).
// Resolve the optional descriptor only against the receiver's authenticated kit
// and live registry; a packet cannot supply a damage table or choose another sub.
function proposalDamageLimit(actor, payload) {
  if (Object.hasOwn(payload, 'special')) {
    const id = payload.special;
    const admitted = ['trizooka', VAC_ID, 'tentaMissiles', 'inkjet', 'booyahBomb', 'ultraStamp', 'crabTank', 'splattercolorScreen'];
    if (Object.hasOwn(payload, 'sub') || !admitted.includes(id) || actor.weapon?.special !== id) return null;
    if(id==='splattercolorScreen')return api.SPECIALS?.[id] ? SCREEN_ABSORB_DAMAGE_HP : null;
    // The installed local registry owns these descriptors. No projectile data
    // or charge/radius supplied by the peer is used to construct the ceiling.
    const descriptor = api.SPECIALS?.[id]?.projectileDescriptor?.({});
    const damage = Math.max(descriptor?.directDamage || 0, descriptor?.splashDamageMax || 0);
    return Number.isFinite(damage) && damage > 0 ? Math.min(MAX_ACCEPTED_DAMAGE_HP, damage) : null;
  }
  if (!Object.hasOwn(payload, 'sub')) return proposalWeaponDamage(actor.weapon);
  const id = payload.sub;
  if (!['bomb','suction','burst','autobomb','fizzy','torpedo','inkMine','angleShooter','sprinkler'].includes(id)) return null;
  const sub = kitSubFor(actor.weapon, api.SUB);
  const damage = Math.max(sub?.damageMax || 0, sub?.directDamage || 0);
  if (sub?.id !== id || !Number.isFinite(damage) || damage <= 0) return null;
  return Math.min(MAX_ACCEPTED_DAMAGE_HP, damage);
}
// Use the projectile's damage BEFORE neutralising it. Native bombs may carry
// their damaging hitbox on the linked bomb rather than on their visual proxy.
function absorbDamageEquivalent(projectile) {
  const bomb = projectile?.s3InkVacBomb;
  const values = [projectile?.damage, bomb?.damage,
    projectile?.splashDamageMax, bomb?.splashDamageMax,
    projectile?.splashDamage, bomb?.splashDamage];
  const damage = values.find(v => Number.isFinite(v) && v > 0) ?? 0;
  const screen=projectile?.s3SpecialWeapon?.id==='splattercolorScreen'||projectile?.wid==='splattercolorScreen';
  return Math.min(screen?SCREEN_ABSORB_DAMAGE_HP:MAX_ACCEPTED_DAMAGE_HP, damage);
}
function creditCharge(state, damageEquivalent, projectile = true) {
  const delta = Number.isFinite(damageEquivalent) ? Math.max(0, damageEquivalent) : 0;
  if (!(delta > 0)) return state.charge;
  const capacity = INK_VAC_CALIBRATION.absorbCapacityDamage;
  state.absorbedDamage = Math.min(capacity, (state.absorbedDamage || 0) + delta);
  state.charge = inkVacChargeFromDamage(state.absorbedDamage, capacity);
  if (projectile) state.absorbed++;
  updateVisual(state);
  api.emit?.(INK_VAC_EVENTS.charge, { actor: state.actor, kit: VAC_ID, serial: state.serial, charge: state.charge });
  // Local presentation only: proposals are untrusted and actor contact credits
  // every frame. Play the intake one-shot only after an admitted projectile.
  if (projectile) api.emit?.('audio:inkvac-absorbed', { actor: state.actor, pos: state.actor.pos });
  return state.charge;
}

// Absorption PROPOSAL for a replica intake. The shooter is the authority over its
// own round, so it neutralises the shooter-authoritative damage at first contact
// and asks the owner to credit once. `actor` is the shooter and `target` the Vac
// owner, both flat actor references the native packer keeps.
function proposeAbsorption(state, projectile, damage) {
  const shooter = projectile.owner;
  if (!shooter || shooter.remote === true) return false;   // only a locally owned shooter may propose
  if (!Number.isInteger(state.serial)) return false;
  const key = `${shooter.nid !== undefined ? shooter.nid : 'i' + identityOf(shooter)}#p${++proposalSeq}`;
  const event = { actor: shooter, target: state.actor, kit: VAC_ID, serial: state.serial, key, damage };
  const bomb = projectile.s3InkVacBomb;
  if (bomb) event.sub = bomb.s3Sub?.id || bomb.s3Resolved?.spec?.id || 'bomb';
  else if (projectile.s3SpecialWeapon) event.special = projectile.s3SpecialWeapon.id || projectile.s3SpecialWeapon.wid;
  api.emit?.(INK_VAC_EVENTS.absorb, event);
  return true;
}

// Absorption side effects, guarded so one projectile is credited/neutralised once.
// A captured state that has been disposed (or already released) is stale: its
// onHit closure must be a no-op.
function absorb(state, projectile) {
  if (!projectile) return false;
  if (states.get(state.actor) !== state || state.phase !== 'inhale' || !currentVacOwner(state)) return false;  // stale / disposed
  const nativeBomb = projectile.s3InkVacBomb;
  if (projectile.s3InkVacAbsorbed || nativeBomb?.s3InkVacAbsorbed) return false;
  projectile.s3InkVacAbsorbed = true;
  if (nativeBomb) nativeBomb.s3InkVacAbsorbed = true; // #1118 native bomb lifetime owner consumes it
  // A net ghost is a replay of an authoritative shot: this module applies no
  // authority to it, so it may be consumed VISUALLY only -- no damage edit, no
  // charge, no proposal, no paint.
  if (projectile.ghost) return false;
  const damage = absorbDamageEquivalent(projectile);
  projectile.damage = 0;      // neutralise the shooter-authoritative damage here
  // A replica may not claim charge from a replayed ghost; it proposes instead.
  if (state.remote) return proposeAbsorption(state, projectile, damage);
  creditCharge(state, damage);
  return true;
}

// ---------------------------------------------------------------------------
// Presentation. Owned cone built with its apex at the origin so it can never
// extend behind the owner, oriented to the full 3D aim and visible while active.
function makeState(actor, opts = {}) {
  const remote = opts.remote === true;
  // #1010: suction geometry is selected by Special Power Up, not absorbed charge.
  const specialPower = clamp01(Number.isFinite(opts.specialPower)
    ? opts.specialPower : actor?.s3?.modifiers?.specialPower || 0);
  const state={ actor, remote, serial: opts.serial, t: 0, phase: 'inhale', charge: 0, absorbed: 0, specialPower, length: 0,
    authorityOwner:actor.owner,authorityLife:vacLife(actor),game:api.G,match:api.G.match,gaugeCost:actor.specialCost?.()||190,
    fireHeld: false, exhaleArmed: false, sucking:false, inhaleAge:0, activationAge:0, intakeHeld:false, intakeWarmup:0, intakeStep:0,
    footPaintAccum:0,_footHit:new api.Hit(),_footDown:new api.THREE.Vector3(0,-1,0),_foot:new api.THREE.Vector3(),_footForward:new api.THREE.Vector3(),
    _move:new api.THREE.Vector3(),
    nearR: intakeNearRadius(specialPower), farR: intakeFarRadius(specialPower), baseFar: FAR_HIGH,
    mesh: null, geo: null, mat: null,
    _fwd: new api.THREE.Vector3(), _org: new api.THREE.Vector3(), _q: new api.THREE.Vector3(),
    _m: new api.THREE.Vector3(), _e: new api.THREE.Vector3(), _axis: new api.THREE.Vector3(),
    _radial: new api.THREE.Vector3(), _contact: new api.THREE.Vector3(), _up: new api.THREE.Vector3(0, 1, 0) };
  liveStates.add(state);return state;
}

function createVisual(state) {
  const { THREE, G } = api;
  const scene = G.scene;
  if (!scene || typeof scene.add !== 'function' || typeof THREE?.Mesh !== 'function') return;
  const mesh=createVacVortex(state.actor.color || 0xffffff, state.length, state.nearR, state.farR, api.THREE);
  const geo=mesh.geometry,mat=mesh.material;
  mesh.position.copy(originOf(state.actor, state._org));
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), forwardOf(state.actor, state._fwd));
  mesh.visible = true;
  scene.add(mesh);
  state.mesh = mesh; state.geo = geo; state.mat = mat; state.baseFar = FAR_HIGH;
}
function disposeVisual(state) {
  if (!state) return;
  const { G } = api;
  if (state.mesh && G.scene && typeof G.scene.remove === 'function') G.scene.remove(state.mesh);
  if(state.geo&&!state.geo.userData.specialShared)state.geo.dispose(); state.mat?.dispose?.();
  state.mesh = state.geo = state.mat = null;
}

// Presentation advance, shared by the held local intake and by a replica cone.
function updateVisual(state) {
  state.length = Math.min(INHALE_LENGTH, (state.inhaleAge ?? state.t) * INK_VAC_CALIBRATION.framesPerSecond * INHALE_LENGTH_ADD_PER_FRAME);
  if (!state.mesh) return;
  state.mesh.visible=state.sucking!==false;
  if(!state.mesh.visible)return;
  const a = state.actor;
  state.mesh.position.copy(originOf(a, state._org));
  state.mesh.quaternion.setFromUnitVectors(state._up, forwardOf(a, state._fwd));
  state.mat.uniforms.near.value=state.nearR;
  state.mat.uniforms.far.value=state.farR;
  state.mat.uniforms.extent.value=state.length;
  state.mat.uniforms.age.value=state.t;
}

export function disposeInkVac(actor,{preserveGauge=false}={}) {
  const state = states.get(actor);
  if (!state) return;
  actor._s3InkVacSucking=false;
  disposeVisual(state);
  if (actor.specialActive && actor.specialActive.id === VAC_ID) actor.specialActive = null;
  state.s3Retired=true;endSpecialGauge(actor,VAC_ID,state);
  if(!preserveGauge&&ownsVacGauge(state))actor.special=0;
  states.delete(actor);liveStates.delete(state);
  // A locally owned activation must tell its replicas to drop the cone. A replayed
  // dispose never re-emits, so replay cannot loop.
  if (!state.remote && Number.isInteger(state.serial)) {
    api.emit?.(INK_VAC_EVENTS.dispose, { actor, kit: VAC_ID, serial: state.serial });
  }
}

// ---------------------------------------------------------------------------
// Release: queue the native type:'blast' countershot carrying the resolved
// descriptor. Native integrator and _blastBurst remain the authority for motion and
// detonation; this module applies no manual splash/paint. Errors are NOT swallowed.
// A replica NEVER reaches here: it only ever hides its presentation.
function beginExhale(state) {
  if (!state || state.phase !== 'inhale') return false;
  state.phase = 'exhale';state.sucking=false;state.actor._s3InkVacSucking=false;
  state.t = 0;
  // #1120: a ZR hold carried out of suction arms a later RELEASE edge; the
  // held level itself never authors the return shot.
  state.exhaleArmed = !!state.fireHeld;
  disposeVisual(state);
  const active = state.actor?.specialActive;
  if (active?.id === VAC_ID) {active.phase = 'exhale';active.gaugeFraction=0;}
  syncInkVacGauge(state);
  return true;
}
function release(state) {
  const a = state.actor, c = state.charge, { G, emit } = api;
  state.phase = 'done';
  a.specialActive = null;
  disposeVisual(state);
  let authored = false;
  if (!state.remote && !a.remote && G.projectiles?.fireInkVacExhale) {
    const projectile = G.projectiles.fireInkVacExhale(a, { charge: c, descriptor: inkVacBlastDescriptor(c) });
    authored = !!projectile;
  }
  // Flat payload: the countershot itself is a native recProj packet, so replicas
  // get it through ghostProjectile and this event allocates nothing for them.
  emit?.(INK_VAC_EVENTS.release, { actor: a, kit: VAC_ID, serial: state.serial, charge: c, authored });
  state.s3Retired=true;endSpecialGauge(a,VAC_ID,state);syncInkVacGauge(state);
  states.delete(a);liveStates.delete(state);
}

// Actor contact has no HP hit path. The Vac owner authors gauge; each victim
// owner authors its own tank and movement. Replica cones are geometry only.
export function inkVacActorContact(owner, victim) {
  const state = states.get(owner);
  if (!state || state.phase !== 'inhale' || (!state.remote && owner.specialActive?.id !== VAC_ID) ||
      !owner.alive || !victim?.alive || owner === victim || owner.team === victim.team) return false;
  const point = state._q;
  point.copy(victim.pos); point.y += victim.form === 'squid' ? .3 : 1;
  return Number.isFinite(firstEntry(state, point, point)) && !!api.G.physics?.los?.(state._org, point);
}
function actorInVortex(victim) {
  if(liveStates.size===0)return false;
  return !victim.remote && victim.alive && (api.G.actors || []).some(owner => inkVacActorContact(owner, victim));
}
// #1149: the Dualies dodge-roll cost (rollInk) is multiplied by the sourced
// SideStepInkConsumeRate while the Dualies owner is inside a live hostile cone.
// Admission-time only, matching the existing one-time rollInk payment.
export function inkVacSideStepScale(actor) {
  return actor?.weapon?.kind === 'dualies' && actorInVortex(actor) ? INK_VAC_CALIBRATION.sideStepInkConsumeRate : 1;
}
function suppressMovement(actor) {
  if (!actorInVortex(actor)) return;
  const base = actor.form === 'squid'
    ? (actor.submerged ? api.PLAYER.swimSpeed : api.PLAYER.squidDrySpeed)
    : actor.weaponRunner.moveSpeed();
  const speed = Math.hypot(actor.vel.x, actor.vel.z), cap = base * INK_VAC_CALIBRATION.actorMoveSpeedScale;
  if (speed > cap && cap >= 0) { actor.vel.x *= cap / speed; actor.vel.z *= cap / speed; }
}

// Test a deployed object's representative contact point against the same
// aim-aligned frustum used for projectile absorption. The shared object APIs
// retain their own team/HP/network checks; the callback supplies this geometric
// test so a large query radius cannot turn suction into radial damage.
function inkVacObjectContact(state, object) {
  const point = object?.pos;
  if (!point?.isVector3 || !Number.isFinite(firstEntry(state, point, point))) return false;
  return !api.G.physics?.los || !!api.G.physics.los(state._org, point);
}

// Detached receiver probe shares the native intake frustum and LOS owner.
// It does not enter liveStates or mutate a presentation/absorption state.
export function nativeInkVacObjectContact(actor,object,inhaleFrames,power=0){
 if(!api||!actor||!(inhaleFrames>0)||!Number.isFinite(inhaleFrames))return false;
 const V=api.THREE.Vector3,state={actor,remote:!!actor.remote,authorityOwner:actor.owner,
  authorityLife:vacLife(actor),game:api.G,match:api.G.match,sucking:true,
  length:Math.min(INHALE_LENGTH,inhaleFrames*INHALE_LENGTH_ADD_PER_FRAME),
  nearR:intakeNearRadius(power),farR:intakeFarRadius(power),_org:new V(),_fwd:new V(),_m:new V(),_e:new V()};
 return inkVacObjectContact(state,object);
}

// Big Bubbler is managed by kit-big-bubbler.mjs rather than the generic special
// object array. Find where its damageable shell meets the frustum: use the
// nearest point in the finite frustum and require the dome sphere to reach it.
function sphereConeContact(state, cx, cy, cz, sphereRadius) {
  originOf(state.actor, state._org); forwardOf(state.actor, state._fwd);
  state._m.set(cx - state._org.x, cy - state._org.y, cz - state._org.z);
  const along = state._m.dot(state._fwd);
  state._axis.copy(state._org).addScaledVector(state._fwd, along);
  state._radial.set(cx - state._axis.x, cy - state._axis.y, cz - state._axis.z);
  const radialDistance = state._radial.length();
  const axisAlong = Math.max(0, Math.min(state.length, along));
  const radius = state.nearR + (state.farR - state.nearR) * axisAlong / state.length;
  const radialOutside = Math.max(0, radialDistance - radius);
  if (Math.hypot(along - axisAlong, radialOutside) > sphereRadius) return null;
  state._contact.copy(state._org).addScaledVector(state._fwd, axisAlong);
  if (radialDistance > radius && radialDistance > 1e-12)
    state._contact.addScaledVector(state._radial, radius / radialDistance);
  else state._contact.add(state._radial);
  if (!Number.isFinite(firstEntry(state, state._contact, state._contact))) return null;
  if (api.G.physics?.los && !api.G.physics.los(state._org, state._contact)) return null;
  return state._contact;
}

function bubblerConeContact(state, dome) {
  const center = dome?.pos;
  if (!center?.isVector3 || !(state.length > 0)) return null;
  const fieldR = BIG_BUBBLER_RAW.fieldCollisionRadius;
  const baseHit = sphereConeContact(state, center.x, center.y + fieldR, center.z, fieldR);
  if (baseHit) return baseHit;
  if (dome.ignited && Number.isFinite(dome.emitterY)) {
    return sphereConeContact(state, center.x, center.y + dome.emitterY, center.z, fieldR);
  }
  return null;
}

function damageInhaleObjects(state, eligible, seen) {
  const actor = state.actor, projectiles = api.G.projectiles;
  if (!projectiles || actor.remote || state.remote || !actor.alive || !(eligible > 0)) return;
  const amount = OBJECT_DAMAGE_PER_FRAME * INK_VAC_CALIBRATION.framesPerSecond * eligible;
  const center = originOf(actor, state._org);
  const radius = Math.hypot(state.length, state.farR);
  const damageAtContact = (_distance, object) => {
    if (!object || seen.has(object) || object.team === actor.team || object.owner?.team === actor.team) return 0;
    if (!inkVacObjectContact(state, object)) return 0;
    seen.add(object);
    return amount;
  };
  projectiles.s3DamageSubObjects?.(actor, center, radius, damageAtContact, INHALE_OBJECT_CAUSE);
  projectiles.s3DamageSpecialObjects?.(actor, center, radius, damageAtContact, INHALE_OBJECT_CAUSE);

  const snapshots = state._bubblerSnapshots ||= new SnapshotPool();
  // Both rosters are captured before the first damage callback, as in the spread.
  const snapshot = snapshots.take(bigBubblerDomes(), bigBubblerRemoteDomes());
  try { for (const dome of snapshot) {
    if (!dome || seen.has(dome) || dome.team === actor.team || dome.owner?.team === actor.team) continue;
    const contact = bubblerConeContact(state, dome);
    if (!contact) continue;
    seen.add(dome);
    damageBigBubblerFromInkVac(dome, actor, amount, contact);
  } } finally { snapshots.release(snapshot); }
}

// Per-frame advance of a LOCALLY owned inhale. dt <= 0 is a strict no-op.
function paintInhaleFeet(state,eligible){
  if(!state.sucking){state.footPaintAccum=0;return;}
  state.footPaintAccum+=eligible;
  const interval=FOOT_PAINT_FRAMES/60,a=state.actor,{G}=api;
  while(state.footPaintAccum+1e-10>=interval){
    state.footPaintAccum-=interval;
    const yaw=Number.isFinite(a.yaw)?a.yaw:0,s=Math.sin(yaw),c=Math.cos(yaw);
    const from=state._foot.set(a.pos.x-.3*c-.7*s,a.pos.y+INK_VAC_CALIBRATION.breathOriginHeight-.7,a.pos.z+.3*s-.7*c);
    const hit=G.physics?.raycast?.(from,state._footDown,3.5,state._footHit,true);
    if(!hit?.hit)continue;
    const direction=state._footForward.set(s,0,c),shape=FOOT_PAINT_SHAPE;
    from.copy(hit.point).addScaledVector(hit.normal,.05).addScaledVector(direction,-shape.centreBack);
    const area=G.paint?.splat?.(from,shape.radius,a.team,{seed:Math.random(),stretch:direction,stretchAmt:shape.stretch,
      kind:'drop',claimOwner:a,claimMode:'no-special'});
    if(area!=null)a.addTurfNoSpecial?.(area);
  }
}
function inkVacUpdate(a, dt) {
  const state = states.get(a);
  if (!state || state.phase !== 'inhale' || !(dt > 0)) return;
  const eligible = Math.min(state.intakeStep??dt, Math.max(0, INK_VAC_CALIBRATION.inhaleDurationSeconds - state.t));
  if (state.sucking)state.inhaleAge+=eligible;else state.inhaleAge=0;
  if (!a.remote && !state.remote && state.sucking) {
    paintInhaleFeet(state,eligible);
    const seen = state._inhaleActorSeen ||= new Set();seen.clear(); let count = 0;
    for (const victim of api.G.actors || []) {
      const identity = inhaleActorIdentity(victim);
      if (seen.has(identity)) continue; seen.add(identity);
      if (inkVacActorContact(a, victim)) count++;
    }
    const amount = count * eligible * INK_VAC_CALIBRATION.actorContactDamagePerSecond;
    if (amount > 0) creditCharge(state, amount, false);
    const objectSeen=state._inhaleObjectSeen ||= new Set();objectSeen.clear();
    try{damageInhaleObjects(state, eligible, objectSeen);}finally{seen.clear();objectSeen.clear();}
  }else state.footPaintAccum=0;
  state.t += dt;
  updateVisual(state);
  if (state.t + 1e-10 >= INK_VAC_CALIBRATION.inhaleDurationSeconds ||
      state.charge >= 1 && state.t + 1e-10 >= INK_VAC_CALIBRATION.minInhaleSeconds) {
    beginExhale(state);
  }
}

// Per-frame advance of a REPLICA cone. Remote actors are driven by the native
// NetMatch applyRemote path rather than Actor.update, so the parent calls this
// (directly, or via the applyRemote wrapper installed below). Presentation only:
// it authors no projectile, paint, damage, gauge or refill.
export function advanceInkVacReplica(actor, dt) {
  const state = states.get(actor);
  if (!state || !state.remote || !(dt > 0)) return false;
  if(!currentVacOwner(state)){disposeInkVac(actor,{preserveGauge:true});return false;}
  state.t += dt;
  if (state.phase === 'inhale') {
    // Native samples carry the physical intake level in their existing firing
    // bit. Direct replay fixtures fall back to the explicit owner input.
    const flags=actor.net?.cur?.f;
    state.sucking=Number.isInteger(flags)?!!(flags&4096)&&!(flags&2):!!actor.intent?.fire&&!actor.intent?.squid;
    if(state.sucking)state.inhaleAge+=dt;else state.inhaleAge=0;
    updateVisual(state);
    if (state.t + 1e-10 >= INK_VAC_CALIBRATION.inhaleDurationSeconds ||
        state.charge >= 1 && state.t + 1e-10 >= INK_VAC_CALIBRATION.minInhaleSeconds) beginExhale(state);
  } else if (state.phase === 'exhale' && state.t >= INK_VAC_CALIBRATION.inhaleToExhaleSeconds+INK_VAC_CALIBRATION.exhaleHoldSeconds + 5) {
    state.phase = 'done';
    // The bounded lost-packet fallback must use the same resource/liveStates
    // retirement as an explicit release, including the native display token.
    disposeInkVac(actor,{preserveGauge:true});
  }
  return true;
}

// ---------------------------------------------------------------------------
// REMOTE REPLAY API.
//
// replayInkVac(eventName, actor, payload, opts) is the single entry point the
// parent calls from the native NetMatch transport. `actor` is whatever native
// _onLocalEvent/_playEvent resolve as `e.actor || e.victim`; for an absorption
// PROPOSAL that is the SHOOTER and the Vac owner arrives as payload.target, so a
// proposal can never be credited to the shooter by accident. `opts.from` is the
// peer the packet arrived from -- information this module cannot recover on its
// own, so the parent must pass it and install a sender validator
// (installInkVacSenderValidator) to bind a sender actor to its real owner.
//
// Validation order is deliberate: the event name, payload shape, kit tag, serial
// and subject are all checked BEFORE any state is touched, so a malformed or
// unknown packet can never mutate anything. Every branch returns a verdict
// instead of throwing:
//   { applied: true, ... } | { applied: false, reason }
export function replayInkVac(eventName, actor, payload, opts = {}) {
  const drop = reason => ({ applied: false, reason });
  if (!api) return drop('not-installed');
  const EV = INK_VAC_EVENTS;
  // 1. Unknown event names are refused before anything is read or written.
  if (!KNOWN_EVENTS.has(eventName)) return drop('unknown-event');
  // 2. Shape, tag, serial and subject.
  if (!actor || typeof actor !== 'object') return drop('missing-event-or-actor');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return drop('malformed-payload');
  if (payload.kit !== VAC_ID) return drop('not-inkvac');
  const serial = payload.serial;
  if (!Number.isSafeInteger(serial) || serial < 0) return drop('malformed-serial');
  const subject = eventName === EV.absorb ? payload.target : actor;
  if (!subject || typeof subject !== 'object') return drop('malformed-subject');

  if (eventName === EV.absorb) {
    // --- sender authority -------------------------------------------------
    // The claimed sender must BE the actor the transport resolved, must come
    // from the peer that really owns it, and must be a live enemy.
    if (payload.actor !== actor) return drop('sender-actor-mismatch');
    if (senderValidator) {
      if (opts.from === undefined || opts.from === null) return drop('no-peer-binding-for-sender');
      let owned = false;
      try { owned = senderValidator(actor, opts.from) === true; }
      catch { owned = false; }                     // a throwing validator never grants trust
      if (!owned) return drop('sender-not-owned-by-peer');
    }
    if (actor === subject) return drop('self-proposal');
    if (actor.team === subject.team) return drop('same-team-sender');
    if (actor.alive !== true) return drop('dead-sender');
    // --- target authority -------------------------------------------------
    // Only a live, LOCALLY owned actor holding this exact activation may credit.
    if (subject.remote === true) return drop('replica-is-not-an-authority');
    if (subject.alive !== true) return drop('dead-target');
    const state = states.get(subject);
    if (!state || state.remote) return drop('no-local-activation');
    if (state.phase !== 'inhale' || state.serial !== serial) return drop('stale-or-mismatched-serial');
    const key = payload.key;
    if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH || !KEY_PATTERN.test(key)) {
      return drop('malformed-proposal-key');
    }
    // Mandatory numerical proposal: old flat-count packets cannot regain the
    // removed 34% fallback. Peer binding/serial/dedup remain required above.
    const damage = payload.damage;
    const ceiling=payload.special==='splattercolorScreen'?SCREEN_ABSORB_DAMAGE_HP:MAX_ACCEPTED_DAMAGE_HP;
    if (!Number.isFinite(damage) || damage < 0 || damage > ceiling) {
      return drop('invalid-absorb-damage');
    }
    const limit = proposalDamageLimit(actor, payload);
    if (limit === null) return drop('invalid-absorb-attack');
    const ledger = proposalLedger(subject);
    if (ledger.set.has(key)) return drop('duplicate-proposal');
    ledger.set.add(key); ledger.order.push(key);
    while (ledger.order.length > PROPOSAL_MEMORY) ledger.set.delete(ledger.order.shift());
    // Keep fractional/partial-hit damage from the proposal, but NEVER credit
    // more than the sender's locally resolved attack can deliver. Main shots
    // retain their existing bound; missing main data still credits zero.
    creditCharge(state, Math.min(damage, limit));
    return { applied: true, serial, charge: state.charge };
  }

  // --- owner -> replica state; it may only present ------------------------
  if (subject.remote !== true) return drop('replica-events-need-a-remote-actor');

  if (eventName === EV.release || eventName === EV.dispose) {
    // The tombstone is recorded FIRST and unconditionally, so a release that
    // overtakes its own activation still blocks the delayed activation, and a
    // release for a serial that never reached us still cannot resurrect later.
    const fresh = addTombstone(subject, serial);
    const live = remoteStateOf(subject);
    if (subject.alive !== true) {
      if (live) disposeInkVac(subject);
      return { applied: false, reason: 'dead-actor', serial, tombstoned: fresh };
    }
    if (!live) return { applied: false, reason: 'no-replica-activation', serial, tombstoned: fresh };
    if (live.serial !== serial) return { applied: false, reason: 'stale-or-mismatched-serial', serial, tombstoned: fresh };
    disposeInkVac(subject);          // presentation only: no projectile, paint or damage
    return { applied: true, serial, ended: eventName };
  }

  if (eventName === EV.activation) {
    if (subject.alive !== true) return drop('dead-actor');
    if (hasTombstone(subject, serial)) return drop('activation-after-release-or-dispose');
    const last = remoteSerials.get(subject);
    if (Number.isSafeInteger(last) && serial <= last) return drop('duplicate-or-out-of-order-activation');
    const current = states.get(subject);
    if (current && current.serial === serial) return drop('duplicate-activation');
    if (current) disposeInkVac(subject);        // a newer activation supersedes an older cone
    const charge = Number.isFinite(payload.charge) ? clamp01(payload.charge) : 0;
    const power = Number.isFinite(payload.power) ? clamp01(payload.power) : 0;
    const state = makeState(subject, { remote: true, serial, specialPower: power });
    state.charge = charge;
    states.set(subject, state);
    remoteSerials.set(subject, serial);
    createVisual(state);
    updateVisual(state);
    return { applied: true, serial, charge };
  }

  // The only remaining event is EV.charge.
  const state = remoteStateOf(subject);
  if (subject.alive !== true) {
    if (state) disposeInkVac(subject);
    return drop('dead-actor');
  }
  if (!state) return drop('no-replica-activation');
  if (state.serial !== serial) return drop('stale-or-mismatched-serial');
  if (!Number.isFinite(payload.charge)) return drop('malformed-charge');
  // Charge is a high-water mark: a reordered packet can never walk a replica's
  // cone backwards, so a stale low value is refused rather than applied.
  const next = clamp01(payload.charge);
  if (next < state.charge) {
    return { applied: false, reason: 'charge-regression-rejected', serial, charge: state.charge };
  }
  state.charge = next;
  if (state.phase === 'inhale' && state.charge >= 1 &&
      state.t + 1e-10 >= INK_VAC_CALIBRATION.minInhaleSeconds) beginExhale(state);
  updateVisual(state);
  return { applied: true, serial, charge: state.charge };
}

// ---------------------------------------------------------------------------
export function installKitInkVac(context, _profile) {
  if (context === api && Object.hasOwn(api.Actor?.prototype || {}, INSTALL)) return api;
  api = context;
  const { Actor, THREE } = api;
  if (!Actor?.prototype || !THREE?.Vector3) throw new Error('Ink Vac requires the actual Actor and THREE');
  const proto = Actor.prototype;
  if (api.WeaponRunner?.prototype) {
    // Sample current contact once at dodge admission. The composed native
    // method uses this same cost for its availability check and payment.
    // No weapon registry mutation, post-debit correction or persistent debuff.
    api.WeaponRunner.prototype.inkVacDodgeInkCost = function (baseCost) {
      return actorInVortex(this.a) ? baseCost * INK_VAC_CALIBRATION.actorDodgeInkCostScale : baseCost;
    };
  }
  if (!Object.hasOwn(proto, INSTALL)) {
    Object.defineProperty(proto, INSTALL, { value: true });
    const update = proto.update, startSpecial = proto._startSpecial;
    const splat = proto.splat, reset = proto.reset;
    // Platform/menu cancellation ends a physical hold without requesting the
    // return shot. Preserve a previously accepted request and the 20F/150F
    // clocks; clearing the held level must not masquerade as a ZR release.
    const cancelInput = actor => {
      const state = states.get(actor);
      if (!state || state.remote || actor.remote || actor.specialActive?.id !== VAC_ID) return;
      state.fireHeld = state.exhaleArmed = false;
    };
    const cancelRunner = api.WeaponRunner?.prototype;
    if (cancelRunner) {
      const pending = cancelRunner.cancelPendingInput, hold = cancelRunner.cancelHold;
      cancelRunner.cancelPendingInput = function (...args) { cancelInput(this.a); return pending?.apply(this, args); };
      cancelRunner.cancelHold = function (fire, sub) { if (fire) cancelInput(this.a); return hold?.call(this, fire, sub); };
    }

    proto.update = function (dt) {
      const s = this.specialActive;
      const state = s && s.id === VAC_ID ? states.get(this) : null;
      if (!state) return update.call(this, dt);
      if(!state.remote&&(this.remote||this.owner!==state.authorityOwner||vacLife(this)!==state.authorityLife||api.G.match!==state.match)){
        disposeInkVac(this);return update.call(this,dt);
      }
      if (!this.alive) { disposeInkVac(this); return update.call(this, dt); }
      if (!(dt > 0)) return undefined;

      const it = this.intent;
      const fire = it.fire, sub = it.sub, squid = it.squid, jump=it.jump;
      const startupRemaining=Math.max(0,INK_VAC_CALIBRATION.activationFrames/60-state.activationAge);
      const activeDt=Math.max(0,dt-startupRemaining),startup=activeDt<=1e-10;
      state.activationAge+=dt;state.intakeStep=0;
      const held=state.phase==='inhale'&&!!fire&&!squid;
      if(!held){state.intakeHeld=false;state.intakeWarmup=0;}
      else if(activeDt>0){
        if(!state.intakeHeld){state.intakeHeld=true;state.intakeWarmup=(this.form==='squid'?INK_VAC_CALIBRATION.inhaleStartSquidFrames:INK_VAC_CALIBRATION.inhaleStartHumanFrames)/60;}
        const warm=Math.min(activeDt,state.intakeWarmup);state.intakeWarmup=Math.max(0,state.intakeWarmup-warm);state.intakeStep=activeDt-warm;
      }
      state.sucking=held&&state.intakeStep>1e-10;this._s3InkVacSucking=state.sucking;
      if(!state.sucking){state.inhaleAge=0;state.length=0;}
      this.fireBuffer=0; // Vac owns ZR; buffered main shots cannot escape the masked update
      if(this._prevIntent)this._prevIntent.sub=false; // no ordinary sub-release event while Vac owns R
      it.fire = false; it.sub = false; it.squid = !startup && state.phase === 'inhale' && !!squid;
      if(startup){state._move.copy(it.move);it.move.set(0,0,0);it.jump=false;}
      this.form = 'kid';
      this.specialActive = null;
      let result;
      try {
        result = withSpecialPresentation(this, s,
          () => this.alive && states.get(this) === state,
          () => update.call(this, dt));
      }
      finally {
        it.fire = fire; it.sub = sub; it.squid = squid;it.jump=jump;
        if(startup)it.move.copy(state._move);
        if (this.alive && states.get(this) === state && !this.specialActive) this.specialActive = s;
      }

      if (states.get(this) !== state || !this.alive) return result;
      if (state.phase === 'inhale') {
        // Keep the physical ZR level across the inhale→exhale boundary. A held
        // suction input may arm the future release edge but cannot fire here.
        state.fireHeld = !!fire;
        inkVacUpdate(this, dt);
      } else if (state.phase === 'exhale') {
        state.t += dt;
        // A held suction ZR is not a NEW shot request. It waits until release.
        // A fresh press or release requests the countershot; the20F source
        // inhale→exhale transition must finish before it can be authored.
        const freshPressEdge = !state.exhaleArmed && !state.fireHeld && !!fire;
        const releaseEdge = state.exhaleArmed && state.fireHeld && !fire;
        if (fire && !freshPressEdge) state.exhaleArmed = true;
        state.fireHeld = !!fire;
        if(freshPressEdge||releaseEdge)state.exhaleFireRequested=true;
        const ready=state.t+1e-10>=INK_VAC_CALIBRATION.inhaleToExhaleSeconds;
        if(ready&&(state.exhaleFireRequested||state.t+1e-10>=INK_VAC_CALIBRATION.inhaleToExhaleSeconds+INK_VAC_CALIBRATION.exhaleHoldSeconds))release(state);
      }
      if(states.get(this)===state)syncInkVacGauge(state);
      return result;
    };
    const vacUpdate = proto.update;
    proto.update = function (dt) {
      const contact = dt > 0 && actorInVortex(this), inkBefore = this.ink;
      const result = vacUpdate.call(this, dt);
      if (contact && actorInVortex(this)) {
        this.ink = Math.max(0, Math.min(this.ink, inkBefore) - api.PLAYER.inkMax * INK_VAC_CALIBRATION.actorInkFractionPerSecond * dt);
      }
      return result;
    };
    // Cap after native acceleration, and again at the collision entry used by
    // dodge slices. No persistent debuff survives exit/reset or modifies replicas.
    for (const key of ['_horizontal', '_integrateMovementStep']) {
      const original = proto[key]; if (typeof original !== 'function') continue;
      proto[key] = key === '_horizontal' ? function (...args) {
        const result = original.apply(this, args); suppressMovement(this); return result;
      } : function (...args) { suppressMovement(this); return original.apply(this, args); };
    }
    // The native equipped-cost hook above owns dodge admission and payment.
    // This wrapper owns only the Ink Vac user's movement speed.
    const runner = api.WeaponRunner?.prototype;
    if (runner && typeof runner.moveSpeed === 'function' && !Object.hasOwn(runner, INSTALL)) {
      Object.defineProperty(runner, INSTALL, { value: true });
      const ownerMoveSpeed = runner.moveSpeed;
      runner.moveSpeed = function (...args) {
        const state = states.get(this.a);
        if (state && !state.remote && this.a.form === 'kid' && (state.phase === 'inhale' || state.phase === 'exhale'))
          return inkVacOwnerMoveSpeed(state.charge, state.phase);
        return ownerMoveSpeed.apply(this, args);
      };
    }
    proto._startSpecial = function () {
      if (this.weapon.special !== VAC_ID) return startSpecial.call(this);
      // A genuine native activation, exactly once: alive, not already holding a
      // special, no live state (reentrancy), and the special actually ready.
      if (!this.alive || this.remote) return undefined;
      if (this.specialActive || states.has(this)) return undefined;
      if (typeof this.specialReady === 'function' && !this.specialReady()) return undefined;
      this.special = 0;
      this.stats.specials++;
      this.form = 'kid';
      this._setClimb(false);
      api.emit?.('special:use', { actor: this, id: VAC_ID });
      api.G.audio?.play('special_activate', { pos: this.isLocal ? undefined : this.pos, volume: this.isLocal ? 1 : 0.7 });
      const state = makeState(this, { remote: false, serial: ++activationSeq,
        specialPower: this.s3?.modifiers?.specialPower || 0 });
      states.set(this, state);this._s3InkVacSucking=false;
      this.specialActive = { id: VAC_ID, t: 0, phase: 'inhale', armor: false, gaugeFraction:1 };
      startSpecialGauge(this,api.G,VAC_ID,Infinity,state);
      syncInkVacGauge(state);
      this.ink = api.PLAYER.inkMax;                 // tank refill, once per activation
      createVisual(state);
      api.emit?.(INK_VAC_EVENTS.activation, { actor: this, kit: VAC_ID, serial: state.serial,
        charge: 0, power: state.specialPower, ...(this.nid !== undefined ? { nid: this.nid } : {}) });
      return undefined;
    };

    proto.splat = function (...args) {
      const state=states.get(this);if(state&&!state.remote)syncInkVacGauge(state);
      // The existing death/Saver owner must receive the remaining native points,
      // regardless of installer order. Disposal itself does not spend them here.
      disposeInkVac(this,{preserveGauge:true});return splat.apply(this,args);
    };
    proto.reset = function (...args) { disposeInkVac(this); return reset.apply(this, args); };
  }

  const { Projectiles } = api;
  if(Projectiles?.prototype&&!Object.hasOwn(Projectiles.prototype,INSTALL)){
    Object.defineProperty(Projectiles.prototype,INSTALL,{value:true});
    const clear=Projectiles.prototype.clear;
    const origImpact=Projectiles.prototype._impact;
    const origBlastBurst=Projectiles.prototype._blastBurst;
    const origUpdate=Projectiles.prototype.update;
    if(typeof origImpact==='function'){
      Projectiles.prototype._impact=function(p,hit,...args){
        if(p?.wid!==VAC_ID)return origImpact.call(this,p,hit,...args);
        p._s3VacTerrainHit=hit;
        try{return origImpact.call(this,p,hit,...args);}
        finally{delete p._s3VacTerrainHit;}
      };
    }
    if(typeof origBlastBurst==='function'){
      Projectiles.prototype._blastBurst=function(p,at,direct,...args){
        if(p?.wid===VAC_ID&&p._s3VacTerrainHit&&!direct){
          const hit=p._s3VacTerrainHit;
          const impactAt=at?.clone?at.clone():new THREE.Vector3(at.x,at.y,at.z);
          const normal=hit?.normal?.clone?hit.normal.clone():new THREE.Vector3(0,1,0);
          const waitSeconds=SPAWN_BLAST_WAIT/INK_VAC_CALIBRATION.framesPerSecond;
          const blastRad=p.s3SpecialWeapon?.burstRadius??p.burstRadius??p.radius??BLAST_MIN;
          const color=p.owner?.color??api.G.teamColors?.[p.team];
          const snapshot={
            type:p.type,wid:p.wid,owner:p.owner,team:p.team,ghost:!!p.ghost,
            s3SpecialWeapon:p.s3SpecialWeapon,damage:p.damage,radius:p.radius,
            splashRadius:p.splashRadius,splashDamageMax:p.splashDamageMax,
            splashDamageMin:p.splashDamageMin,burstRadius:p.burstRadius,
            damageBands:p.damageBands,pos:impactAt.clone(),
          };
          (this._s3InkVacPendingBlasts||=[]).push({p:snapshot,at:impactAt,remaining:waitSeconds});
          api.G.fx?.ring?.(impactAt.clone().addScaledVector(normal,0.05),normal,color,{radius:blastRad,life:waitSeconds});
          return undefined;
        }
        return origBlastBurst.call(this,p,at,direct,...args);
      };
    }
    if(typeof origUpdate==='function'){
      Projectiles.prototype.update=function(dt,...args){
        const res=origUpdate.call(this,dt,...args);
        if(dt>0&&this._s3InkVacPendingBlasts?.length&&typeof origBlastBurst==='function'){
          const list=this._s3InkVacPendingBlasts;
          for(let i=list.length-1;i>=0;i--){
            const entry=list[i];
            entry.remaining-=dt;
            if(entry.remaining<=1e-10){
              list.splice(i,1);
              this._blastBurst(entry.p,entry.at,null);
            }
          }
        }
        return res;
      };
    }
    Projectiles.prototype.clear=function(...args){
      this._s3InkVacPendingBlasts=[];
      for(const state of [...liveStates])if(state.game===api.G)disposeInkVac(state.actor);
      return clear.apply(this,args);
    };
  }
  if (Projectiles?.prototype && !Projectiles.prototype.fireInkVacExhale) {
    Projectiles.prototype.fireInkVacExhale = function (a, payload) {
      const p = this._new();
      const charge = payload.charge ?? 0;
      const flight=inkVacExhaleKinematics(a,charge),o=flight.origin;
      const d = payload.descriptor || inkVacBlastDescriptor(charge);
      Object.assign(p, {
        type: 'blast', owner: a, team: a.team,
        age: 0,                                     // native _step integrates from this clock
        wid: d.id,                                  // native splash cause id
        s3SpecialWeapon: d,                         // set BEFORE _push (parent preserves it)
        damage: exhaleDamage(),                     // direct damage travels on p.damage
        // Radius is the separately transported burst/paint radius. The native
        // actor sweep reads size. Only the zero-charge endpoint is explicit.
        size: Math.max(MIN_PLAYER_RADIUS, flight.size ?? MIN_PLAYER_RADIUS), vis: 0.2, radius: d.impactRadius,
        splashRadius: d.splashRadius, splashDamageMax: d.splashDamageMax,
        splashDamageMin: d.splashDamageMin, burstRadius: d.burstRadius,
        damageBands: d.damageBands,
        // pinned ballistics: per-frame spawn speed x60, per-frame^2 gravity x3600,
        // per-frame air resistance x60. SpawnBlastWaitFrame is the native LIFETIME
        // before detonation; delay stays 0 so the native integrator runs at once and
        // the native step bursts the projectile on the age > life deadline.
        vel: flight.velocity,
        life: flight.life,
        delay: 0,
        straight: flight.straight, grav: flight.grav, drag: flight.drag,
        trail: 0, trailEvery: 0,
      });
      p.pos.copy(o); p.prev.copy(o); p.start.copy(o);
      this._push(p);
      return p;
    };
  }

  // Native recProj already transports impact radius; it uniquely identifies the
  // charge-scaled 6..11 blast radius, so ghosts restore the same descriptor without
  // a second projectile packet or an authoritative release action.
  api.SPECIALS[VAC_ID] = { ...api.SPECIALS[VAC_ID], id: VAC_ID, name: 'Ink Vac', cost: 190,
    projectileDescriptor: p => inkVacBlastDescriptor(Number.isFinite(p.radius)
      ? clamp01((p.radius - BLAST_MIN) / (BLAST_MAX - BLAST_MIN)) : 0) };
  api.inkVacAbsorbCandidate = inkVacAbsorbCandidate;
  api.inkVacState = inkVacState;
  // Remote replay surface. The parent wires these into the native NetMatch
  // transport: add INK_VAC_EVENTS names to the native FORWARD list and call
  // api.replayInkVac(name, e.actor || e.victim, e) from the replay path.
  api.replayInkVac = replayInkVac;
  // The parent MUST bind the sender actor to the peer the packet came from:
  // installInkVacSenderValidator((actor, fromPeerId) => senderPeerId(actor) === fromPeerId)
  // and pass the peer id as replayInkVac(name, actor, payload, { from }).
  api.installInkVacSenderValidator = installInkVacSenderValidator;
  api.advanceInkVacReplica = advanceInkVacReplica;
  api.INK_VAC_EVENTS = INK_VAC_EVENTS;

  // Remote actors are driven by NetMatch.applyRemote, not Actor.update, so the
  // replica cone is advanced from there when the real NetMatch is available.
  const NM = api.NetMatch;
  if (NM?.prototype?.applyRemote && !NM.prototype[INSTALL]) {
    Object.defineProperty(NM.prototype, INSTALL, { value: true });
    const retirePeerState=actor=>{
      disposeInkVac(actor,{preserveGauge:true});
      remoteSerials.delete(actor);tombstones.delete(actor);seenProposals.delete(actor);
    };
    registerReplicaRetirement(api.G,retirePeerState);
    const leave=NM.prototype.onLeave;
    NM.prototype.onLeave=function(id,...args){
      for(const actor of this.byNid?.values?.()||[])if(actor.owner===id)retirePeerState(actor);
      return leave?.call(this,id,...args);
    };
    for(const name of ['_adopt','_remove']){
      const original=NM.prototype[name];if(typeof original!=='function')continue;
      NM.prototype[name]=function(actor,...args){retirePeerState(actor);return original.call(this,actor,...args);};
    }
    const applyRemote = NM.prototype.applyRemote;
    NM.prototype.applyRemote = function (a, dt) {
      const r = applyRemote.call(this, a, dt);
      advanceInkVacReplica(a, dt);
      return r;
    };
  }
  return api;
}
