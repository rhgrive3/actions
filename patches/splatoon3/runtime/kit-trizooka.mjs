// Trizooka — Splatoon 3 special for Splattershot (issue 177, lane freebuff-2).
//
// Primary source, verified by SHA before any value was used:
//   Leanny/splat3 @ 7280ff9cde8bb1c5dcef46c700c326471584d2e6
//   data/parameter/1130/weapon/WeaponSpUltraShot.game__GameParameterTable.json
//   sha256 b088c9df476ed786a4a9e76c1fd3d7166885adf0dcffd563b36d1d20b9995d22
// WeaponInfoSpecial maps BaseShooter_Normal_00 -> SpUltraShot at 200 p.
//
// The quarantined freebuff-3 draft was built from the UltraStamp hammer table
// (570F duration). None of its values are used here. Its harness structure was
// reviewed; its numbers were discarded, not ported.
//
// Authority: the native single projectile list, `Projectiles._push`,
// `Projectiles._step` and `Projectiles._blastBurst` stay the only owners of
// flight, collision, paint, damage and the network record. This module adds no
// second list and no second integrator.
//
// Lifecycle: the native `Actor` owns gauge, stats, intent edges and the special
// state machine. This module wraps `_startSpecial` / `_updateSpecial` / `reset`
// / `splat` on the native prototype and delegates everything it does not own.
// No adapter or native source edit is required.
//
// Parent descriptor contract (candidate 7691dc7):
//   - `p.s3SpecialWeapon` is preserved before `_push` and reset in `_new`.
//   - `_blastBurst` reads the descriptor's splashBands / burstRadius / impactRadius.
//   - `SPECIALS[wid].projectileDescriptor(p)` restores the descriptor for ghosts.
//
// Conversions are the ones already recorded in profile.calibration:
// framesToSeconds /60, perFrameVelocityToPerSecond *60,
// perFrameGravityToPerSecondSquared *3600, rawDamageToHP /10.

import { configureTrizookaNative, kitTrizookaBirth, trizookaBirthLife, installTrizookaPierce } from './trizooka-collision.mjs';
import { gearCurve } from './gear.mjs';
import { withSpecialPresentation } from './special-presentation-owner.mjs';

const FRAME = 1 / 60;
const rawDamage = (v) => (v == null ? null : v / 10);
const frames = (v) => (v == null ? null : v * FRAME);
const perSecond = (v) => (v == null ? null : v * 60);

export const TRIZOOKA_SOURCE = {
  repository: 'Leanny/splat3',
  ref: '7280ff9cde8bb1c5dcef46c700c326471584d2e6',
  path: 'data/parameter/1130/weapon/WeaponSpUltraShot.game__GameParameterTable.json',
  sha256: 'b088c9df476ed786a4a9e76c1fd3d7166885adf0dcffd563b36d1d20b9995d22',
  verifiedAt: '2026-10-04',
};

export const TRIZOOKA_ID = 'trizooka';
export const TRIZOOKA_KIT_COST = 200;   // WeaponInfoSpecial: BaseShooter_Normal_00 -> SpUltraShot

// ---- spec -------------------------------------------------------------------

export const TRIZOOKA = {
  id: TRIZOOKA_ID,
  name: 'Trizooka',
  // spl__WeaponSpUltraShotParam
  maxFireActions: 3,             // three firing actions per activation
  startDelay: frames(5),         // StartDelayFrame 5
  repeatFrame: frames(55),       // RepeatFrame 55, and HoldAimFrame 55
  shotDelay: frames(15),         // ShotDelayFrame 15
  // S3mix's measured full activation lock (includes the shared weapon switch),
  // distinct from the extracted weapon-local StartDelayFrame 5.
  activationDelay: frames(20),
  activationDelayStatus: 'S3 9.0.0+ activation lock: 20F, includes shared weapon switch; separate from StartDelayFrame',
  reqShotInStartDelay: true,     // IsReqShotInStartDelay
  duration: frames(330),         // SpecialDurationFrame.Low, AP 0. NOT the Stamp 570.
  durationMid: frames(405),      // SpecialDurationFrame.Mid
  durationHigh: frames(480),     // SpecialDurationFrame.High
  moveSpeed: perSecond(0.07),    // MoveSpeed 0.07
  moveSpeedInCharge: perSecond(0.04),   // MoveSpeedInCharge 0.04
  // MoveParam — the three flight states
  spawnSpeed: perSecond(1.125),  // SpawnSpeed 1.125
  goStraightFrames: frames(16),  // GoStraightToBrakeStateFrame 16
  brakeFrames: frames(10),       // BrakeToFreeStateFrame 10
  brakeGravity: 0.09 * 3600,     // BrakeGravity 0.09
  brakeAirResist: 0.09,          // BrakeAirResist 0.09 (per-frame retention)
  brakeVelocityXZ: 1.0,          // BrakeToFreeVelocityXZ
  brakeVelocityY: -0.1,          // BrakeToFreeVelocityY
  freeGravity: 0.0190565 * 3600, // FreeGravity 0.0190565
  freeAirResist: 0.01985,        // FreeAirResist 0.01985
  goStraightMaxSpeed: 1.0,       // GoStraightStateEndMaxSpeed
  // UltraShotMoveParam — the spiraling orbit
  orbitalRadiusEnd: 1.0,         // OrbitalRadiusEnd
  orbitalTransitionFrames: frames(10),   // OrbitalRadiusTransitionFrame 10
  // DamageParam / BlastParam
  directHitDamage: rawDamage(2200),       // DirectHitDamage 2200 -> 220 HP
  splashBands: [[2.5, rawDamage(530)], [4.0, rawDamage(350)]],   // 53 HP @2.5, 35 HP @4.0
  paintRadius: 3.2,              // BlastParam.PaintRadius (= SubSpecialSpecUpList PaintRadius Low)
  paintRadiusMid: 3.6,           // BlastParam.SubSpecialSpecUpList[PaintRadius].Mid
  paintRadiusHigh: 4.0,          // BlastParam.SubSpecialSpecUpList[PaintRadius].High
  knockBack: { accel: 470, bias: 0.8, distance: 8.0 },
  // CollisionParam — the variable hit sphere
  collision: {
    initRadiusField: 0.01, initRadiusPlayer: 0.01,
    endRadiusField: 0.3, endRadiusPlayer: 0.75,
    framesField: frames(20), framesPlayer: frames(10),
  },
  status: 'extracted',
};

// Special Power Up resolves the extracted control points from canonical 0..57
// actor-local equipment AP. Distance rates never change HP damage values.
export const TRIZOOKA_SPEC_UP = {
  apDomain: [0, 57],
  duration: [TRIZOOKA.duration, TRIZOOKA.durationMid, TRIZOOKA.durationHigh],
  // BlastParam.SubSpecialSpecUpList PaintRadius Low/Mid/High: the burst's ink radius.
  paintRadius: [TRIZOOKA.paintRadius, TRIZOOKA.paintRadiusMid, TRIZOOKA.paintRadiusHigh],
  // DistanceDamageDistanceRate, applied to DISTANCE only
  distanceRate: [1.0, 1.15, 1.3],
  outerBandDistance: 4.0,            // the outermost damage band, before AP
  status: 'extracted-control-points-canonical-gear-curve-activation-snapshot',
};

export function apOf(actor) {
  return boundedSpecialPowerAP(actor?.s3?.abilityPoints?.specialPower);
}
export function boundedSpecialPowerAP(ap) {
  return Number.isFinite(ap) ? Math.max(0, Math.min(57, ap)) : 0;
}

// The AP-scaled damage bands: the RATE stretches the distance, never the damage.
export function splashBandsFor(ap) {
  const rate = gearCurve(boundedSpecialPowerAP(ap), ...TRIZOOKA_SPEC_UP.distanceRate);
  return TRIZOOKA.splashBands.map(([r, d]) => [r * rate, d]);
}

// The outer radius that actually damages is the outer band distance x the rate,
// NOT PaintRadius: the paint/FX radius and the damage radius are distinct.
export function splashRadiusFor(ap) {
  const rate = gearCurve(boundedSpecialPowerAP(ap), ...TRIZOOKA_SPEC_UP.distanceRate);
  return TRIZOOKA_SPEC_UP.outerBandDistance * rate;
}

// The burst's ink radius (BlastParam.PaintRadius with its Special Power Up
// control points). Distinct from the damage radius above.
export function paintRadiusFor(ap) {
  return gearCurve(boundedSpecialPowerAP(ap), ...TRIZOOKA_SPEC_UP.paintRadius);
}

export function durationFor(ap) {
  return gearCurve(boundedSpecialPowerAP(ap), ...TRIZOOKA_SPEC_UP.duration);
}

// Cartridge visuals are recorded from spl__WeaponSpUltraShotParam; the eject mesh
// itself is not yet driven, so this is calibration data, not claimed behaviour.
// When the three firing actions are spent the weapon has no ammo left, so the
// special returns control after a short tail rather than holding the body until
// the full 330F duration expires. The table states no such delay: the end frame
// is when the last shot leaves the barrel, so this is an explicit CALIBRATION,
// not an extracted value. Set to 0 to hold until the AP duration instead.
export const TRIZOOKA_END_DELAY = frames(40);
export const TRIZOOKA_END_DELAY_STATUS = 'calibration-not-extracted';

export const TRIZOOKA_CARTRIDGE = {
  ejectFrame: 30, fadeOutFrame: 5, lifeTimeFrame: 60, initSpeed: 5,
  angular: { x: 35, y: 0, z: 20 }, hideBeforeEject: 1,
  knockBack: { airBreakRt: 0.8, impactValue: 0.04, stickDownRt: 5.0 },
  status: 'extracted-not-driven',
};

// ---- calibrated volley -------------------------------------------------------

// The primary table states no per-volley projectile count and no spread angle.
// They are therefore SIMULATION CALIBRATION, chosen to read as the weapon's
// three-lobed burst and marked as such. They are deliberately non-null: a null
// count produced zero projectiles, which is not the weapon.
//
// Every glob owns collision and paint. The S3mix verified specification caps
// damage to the strongest contact per firing action, including an upgrade from
// an earlier splash to a later direct hit. Keep native per-glob collision
// records and share a separate damage ledger across this action's three globs.
export const VOLLEY_CONFIG = {
  lobes: 3,
  lobesStatus: 'simulation-calibration-not-extracted',
  spreadDeg: 0,
  spreadStatus: 'shared launch axis; three globs separate through the orbital radius, not a widening fan',
  damageCarriers: 3,
  damageStatus: 'independent-authoritative-projectiles-with-shared-strongest-contact',
  // retained as the deterministic centre-lobe index for spread/aim calibration
  damageLobeIndex: 0,
  lobeInterval: 4 / 60,
  lobeIntervalStatus: 'S3mix community verification: one glob is emitted every 4 source frames',
  launchSnapshotStatus: 'existing INKWAVE muzzle/aim snapshot retained for the committed action; per-glob retail resampling unverified',
};

export const TRIZOOKA_SWIM_CALIBRATION = Object.freeze({
  multiplier: 1.82 / 1.92,
  status: 'S3mix approximate 1.82 DU/F inferred from 12 lines in 330F, relative to ordinary 1.92; exact reduction and weight interaction remain unverified, not an extracted parameter',
});

export function volleysPerAction() {
  return TRIZOOKA.maxFireActions;
}

// ---- descriptor -------------------------------------------------------------

// The projectile descriptor the parent's `_blastBurst` and ghost restore read.
// Every number comes from the table above; nothing is invented per projectile.
export function trizookaSpecialWeapon(ap = 0) {
  const bands = splashBandsFor(ap);
  const damageMax = bands[0][1];
  const damageMin = bands[bands.length - 1][1];
  // The damaging radius is the OUTER BAND DISTANCE x rate, while ink/FX radius
  // follows its own extracted Special Power Up control points.
  const splashRadius = splashRadiusFor(ap);
  return {
    kind: 'trizooka',
    wid: TRIZOOKA_ID,
    // read by the native blast
    splashBands: bands,
    splashRadius,
    burstRadius: splashRadius,
    // impactRadius is the radius the native burst/terrain contact PAINTS with.
    impactRadius: paintRadiusFor(ap),
    paintRadius: paintRadiusFor(ap),
    specialPowerAP: boundedSpecialPowerAP(ap),
    damageMax,
    damageMin,
    splashDamageMax: damageMax,
    splashDamageMin: damageMin,
    directDamage: TRIZOOKA.directHitDamage,
    // flight
    type: 'blast',
    grav: TRIZOOKA.freeGravity,
    drag: TRIZOOKA.freeAirResist,
    s3StageFrames: [TRIZOOKA.goStraightFrames, TRIZOOKA.brakeFrames],
    s3Orbit: { end: TRIZOOKA.orbitalRadiusEnd, frames: TRIZOOKA.orbitalTransitionFrames },
    s3Collision: TRIZOOKA.collision,
    status: TRIZOOKA.status,
  };
}

// Replay/ghost path: the parent restores the descriptor from SPECIALS[wid].
export function trizookaProjectileDescriptor(p) {
  return trizookaSpecialWeapon(p?.s3TrizookaAP);
}

// ---- volley -----------------------------------------------------------------

// Fires one volley through the native throw velocity and the native list.
// `System` must be the real Projectiles instance so `_push` records the packet.
// Returns the real projectile objects that entered the one native list.
export function trizookaLaunchGeometry(System,actor,origin,direction){
  const muzzle=System._muzzle(actor,origin)||origin;
  if(muzzle!==origin)origin.copy(muzzle);
  const aim=System._aimFrom(actor,origin,direction)||direction;
  if(aim!==direction)direction.copy(aim);
  return {origin,direction};
}

export function throwVolley(System, actor, descriptor) {
  const count = VOLLEY_CONFIG.lobes;
  // The camera-ray aim path, exactly as the native shooter uses it: the muzzle
  // anchor from native `_muzzle`, the 3D direction from native `_aimFrom` (which
  // falls back to aimDir when the aim point is too close or behind). The
  // Trizooka is NOT a lobbed bomb, so the native bomb throw tilt, pitch clamp and
  // carry term are deliberately NOT used here.
  // The scratch vectors come from the native pool, so no new vector type and no
  // extra import is needed.
  const seed = System._new();
  const {origin:muzzle,direction}=trizookaLaunchGeometry(System,actor,seed.pos,seed.vel);
  const aim = direction.clone();
  const fired = [];
  const volleyDamage = new Map();
  const spread = VOLLEY_CONFIG.spreadDeg * Math.PI / 180;
  // Adding a signed zero can change -0 even with no spread. Keep the original
  // expression for that boundary and for non-finite custom aim inputs.
  const lateral=spread!==0||Object.is(aim.x,-0)||Object.is(aim.y,-0)||Object.is(aim.z,-0)||
    !Number.isFinite(aim.x)||!Number.isFinite(aim.y)||!Number.isFinite(aim.z)?perpendicularBasis(aim):null;
  for (let i = 0; i < count; i++) {
    const p = i === 0 ? seed : System._new();
    // The calibrated fan stays symmetric about lobe 0. Authority is independent
    // of that visual/aim index: all three local globs are full Trizooka rounds.
    const k = i === VOLLEY_CONFIG.damageLobeIndex ? 0 : (i === 1 ? -1 : 1);
    const vol = System.vols ? System.vols[System.volI = (System.volI + 1) % System.vols.length] : null;
    if (vol) vol.hits.length = 0;
    Object.assign(p, {
      type: descriptor.type,
      wid: descriptor.wid,                    // native cause id, used by ghost restore
      owner: actor,
      team: actor.team,
      age: 0,
      delay: i * VOLLEY_CONFIG.lobeInterval,
      s3TrizookaBirthPending: i > 0,
      s3TrizookaBirthLife: trizookaBirthLife(actor),
      s3TrizookaBirthOwner: actor.owner,
      s3TrizookaBirthRemote: !!actor.remote,
      life: TRIZOOKA.duration,
      straight: TRIZOOKA.goStraightFrames,
      damage: descriptor.directDamage,
      damageOwner: true,
      radius: descriptor.impactRadius,
      size: 0.22,
      grav: descriptor.grav,
      drag: descriptor.drag,
      vol,
      s3TrizookaVolleyDamage: volleyDamage,
      trail: 0,
      trailEvery: 0,
      trailRadius: 0,
      s3PierceActors: true,
      seed: (i * 0.37 + 0.11) % 1,
    });
    // the ONLY deviation from the native aim ray is the calibrated lateral lobe
    // fan: the native `_spread` is random, this one is deterministic so a volley
    // is reproducible and so a test can assert the carrier is on the ray
    p.vel.copy(aim);
    if(lateral)p.vel.addScaledVector(lateral.u,Math.sin(k*spread));
    p.vel.normalize().multiplyScalar(TRIZOOKA.spawnSpeed);
    p.pos.copy(muzzle);
    p.prev.copy(p.pos); p.start.copy(p.pos);
    p.s3SpecialWeapon = descriptor;            // parent preserves this before _push
    p.s3Weapon = descriptor;
    p.s3VolleyIndex = i;
    p.s3SizeBase = p.size;             // the native sweep grows on top of this
    p.s3Yaw = actor.aimYaw;               // stable orbit basis before the first step
    p.s3ActionIndex = descriptor.actionIndex ?? 0;
    p.ghost = false;
    System._push(p);                           // the one native list, the one native record
    fired.push(p);
  }
  return fired;
}

// A stable orthonormal basis perpendicular to a direction, built from the
// smallest component so the cross product never degenerates. Used both for the
// lobe fan and for the orbit, which must spin around the FLIGHT axis rather than
// around world Y.
export function perpendicularBasis(dir) {
  const ax = Math.abs(dir.x), ay = Math.abs(dir.y), az = Math.abs(dir.z);
  const helper = ax <= ay && ax <= az ? { x: 1, y: 0, z: 0 }
    : ay <= az ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
  // u = normalize(helper x dir)
  let ux = helper.y * dir.z - helper.z * dir.y;
  let uy = helper.z * dir.x - helper.x * dir.z;
  let uz = helper.x * dir.y - helper.y * dir.x;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  // v = dir x u  (already unit when dir and u are unit and perpendicular)
  return {
    u: { x: ux, y: uy, z: uz },
    v: { x: dir.y * uz - dir.z * uy, y: dir.z * ux - dir.x * uz, z: dir.x * uy - dir.y * ux },
  };
}

// ---- charge / lifecycle state machine ---------------------------------------

export function newTrizookaState(ap = 0) {
  return {
    active: true,
    t: 0,
    ap,
    shots: 0,
    gateAt: TRIZOOKA.activationDelay,
    repeatAt: Infinity,
    pendingShotAt: null,
    fireHeld: false,
    armed: false,
    bufferedShot: false,
    duration: durationFor(ap),
    descriptor: trizookaSpecialWeapon(ap),
    events: [],
  };
}

export function trizookaState(actor) {
  return actor?.s3Trizooka ?? null;
}

export function trizookaIsActive(actor) {
  return !!actor?.s3Trizooka?.active;
}
export function trizookaGaugeFraction(actor) {
  const s = actor?.s3Trizooka;
  if (!s?.active || !(s.duration > 0)) return 0;
  return Math.max(0, Math.min(1, 1 - s.t / s.duration));
}
function syncTrizookaGauge(actor) {
  const cost = typeof actor?.specialCost === 'function' ? actor.specialCost() : actor?.weapon?.specialCost;
  if (Number.isFinite(cost) && cost >= 0) actor.special = cost * trizookaGaugeFraction(actor);
}

// Activation guards. Dead, super-jumping, already-active or not-ready is refused.
export function canActivateTrizooka(actor) {
  if (!actor?.alive) return false;
  if (actor.superJumpState) return false;
  if (actor.specialActive) return false;
  if (trizookaIsActive(actor)) return false;
  if (typeof actor.specialReady === 'function' && !actor.specialReady()) return false;
  return true;
}

let matchIsPlaying = () => true;
export function setTrizookaMatchCheck(fn) { matchIsPlaying = typeof fn === 'function' ? fn : () => true; }

// Applies the Trizooka movement window while the special owns the body:
// MoveSpeed normally, MoveSpeedInCharge before the first volley. Mirrors the
// native storm branch: horizontal damp, gravity unless grounded, native resolve.
function stepMovement(actor, dt, charging) {
  const cap = charging ? TRIZOOKA.moveSpeedInCharge : TRIZOOKA.moveSpeed;
  const mv = actor.intent?.move;
  const tx = mv ? mv.x * cap : 0;
  const tz = mv ? mv.z * cap : 0;
  const k = 1 - Math.exp(-10 * dt);
  actor.vel.x += (tx - actor.vel.x) * k;
  actor.vel.z += (tz - actor.vel.z) * k;
  const stick = actor.grounded;
  if (!stick) actor.vel.y -= gravityFor(actor) * dt; else actor.vel.y = 0;
  const py = actor.pos.y;
  actor.pos.addScaledVector(actor.vel, dt);
  actor._resolve?.(false, py, stick);
}

// the real configured gravity, resolved the way the native code resolves it
function gravityFor(actor) {
  if (typeof actor?.gravity === 'number' && Number.isFinite(actor.gravity)) return actor.gravity;
  const P = currentPlayerConfig();
  return P?.gravity ?? 25;
}

let currentPlayerConfig = () => null;
export function setTrizookaPlayerConfig(PLAYER) { currentPlayerConfig = () => PLAYER; }

// Advances the special by one frame. Consumes the NATIVE fire intent edge, so
// nothing fires unless the player actually presses fire.
// Returns the events produced this frame.
export function stepTrizooka(actor, dt, System, movementOwned = false) {
  const s = actor?.s3Trizooka;
  if (!s?.active) return [];
  // dt 0 is a strict no-op: no time, no gate change, no shot, no event.
  if (!(dt > 0)) return [];
  if (!actor.alive || actor.superJumpState || !matchIsPlaying()) { endTrizooka(actor, !actor.alive ? 'death' : actor.superJumpState ? 'superjump' : 'match-end'); return []; }

  s.t += dt;
  // #1030: use the authoritative Trizooka lifetime as the active special meter.
  syncTrizookaGauge(actor);
  const events = [];
  const intent = actor.intent;
  const held = !!intent?.fire && actor.form !== 'squid';
  const pressed = held && !s.fireHeld;
  s.fireHeld = held;

  // The shared activation lock precedes the weapon's 15F shot windup. A press
  // during activation may request the first shot, but cannot bypass either.
  if (pressed && !s.armed) s.bufferedShot = true;
  if (!s.armed && s.t + 1e-10 >= TRIZOOKA.activationDelay) s.armed = true;
  const fired3 = s.shots >= TRIZOOKA.maxFireActions;
  if (!fired3 && s.pendingShotAt === null && s.armed &&
      s.t + 1e-10 >= s.gateAt && (held || s.bufferedShot)) {
    // Held repeats use the scheduled gate rather than accumulating tick error.
    // A fresh idle press begins its own windup on this input sample.
    const requestedAt = pressed && !s.bufferedShot ? s.t : s.gateAt;
    s.pendingShotAt = requestedAt + TRIZOOKA.shotDelay;
    s.gateAt = requestedAt + TRIZOOKA.repeatFrame;
    s.repeatAt = s.gateAt;
    s.bufferedShot = false;
  }

  if (!fired3 && s.pendingShotAt !== null && s.pendingShotAt <= s.duration + 1e-10 &&
      s.t + 1e-10 >= s.pendingShotAt) {
    s.shots += 1;
    s.pendingShotAt = null;
    // ammo is spent: schedule the bounded return instead of holding to timeout
    if (s.shots >= TRIZOOKA.maxFireActions) s.endAt = s.t + TRIZOOKA_END_DELAY;
    s.descriptor.actionIndex = s.shots;
    const fired = throwVolley(System, actor, s.descriptor);
    events.push({ type: 'volley', shot: s.shots, projectiles: fired });
  }

  if (!movementOwned) stepMovement(actor, dt, s.shots === 0);

  // bounded return: once the three actions are spent, control comes back after the
  // calibrated end delay; otherwise the AP duration is the hard ceiling
  const endAt = s.endAt != null ? Math.min(s.endAt, s.duration) : s.duration;
  if (s.t >= endAt) {
    endTrizooka(actor, s.shots >= TRIZOOKA.maxFireActions ? 'ammo' : 'duration');
    events.push({ type: 'end', reason: s.endReason });
  }
  s.events = events;
  return events;
}

// Ends the special and clears any buffered main/sub shot so the frame the
// control returns cannot fire the weapon on the same frame.
export function endTrizooka(actor, reason = 'done') {
  const s = actor?.s3Trizooka;
  if (!s) return null;
  s.active = false;
  s.endedAt = s.t;
  s.endReason = reason;
  actor.special = 0;
  if (actor.specialActive?.id === TRIZOOKA_ID) actor.specialActive = null;
  actor.fireBuffer = 0;
  disposeTrizooka(actor);
  return s;
}

// Death, reset, weapon change and disposal drop the token permanently.
export function disposeTrizooka(actor) {
  if (!actor) return;
  if (actor.specialActive?.id === TRIZOOKA_ID) actor.specialActive = null;
  actor.s3Trizooka = null;
}

// Activation. The gauge and the stats counter are consumed by the native
// `_startSpecial`, which the lifecycle wrapper calls exactly once — this
// function only installs the token, so it can never double-spend.
export function startTrizooka(actor) {
  if (!canActivateTrizooka(actor)) return null;
  actor.s3Trizooka = newTrizookaState(apOf(actor));
  return actor.s3Trizooka;
}

// ---- per-native-step selectors (parent hooks) -------------------------------
//
// Parent authorisation: the native `Projectiles._step` keeps its SINGLE
// integration and its chronological `p.prev -> p.pos` collision segment, and
// calls these selectors around that integration. Nothing here integrates, and
// nothing here owns a projectile list.
//
// Drag conversion: the table states per-frame drag as a retention factor, while
// native `_step` applies `vel *= 1 - drag * dt` with `drag` in 1/s. The linear
// equivalent is `perFrame * 60` (0.09 -> 5.4, 0.01985 -> 1.191). That linearisation
// is slightly lossy next to the exact exponential `1 - (1 - perFrame)^(60*dt)`;
// both are exported so the parent can choose. FLAGGED: which of the two matches
// the retail integrator is unverified.

export const TRIZOOKA_DRAG = {
  brakePerFrame: TRIZOOKA.brakeAirResist,     // 0.09
  freePerFrame: TRIZOOKA.freeAirResist,       // 0.01985
  brakePerSecond: TRIZOOKA.brakeAirResist * 60,     // 5.4, linear equivalent
  freePerSecond: TRIZOOKA.freeAirResist * 60,       // 1.191, linear equivalent
  brakeRetention: 1 - TRIZOOKA.brakeAirResist,       // 0.91 per frame
  freeRetention: 1 - TRIZOOKA.freeAirResist,         // 0.98015 per frame
  status: 'per-frame-to-per-second-linearisation-flagged-unverified-against-retail',
};

// Drag coefficient for native `_step`'s `vel *= 1 - drag * dt`.
//
//   linear (default): the per-frame retention times 60 — 0.09 -> 5.4.
//   exact:            the coefficient c such that (1 - c*dt) reproduces the
//                     per-frame retention over dt seconds, i.e.
//                     c = (1 - (1 - perFrame)^(60*dt)) / dt.
//                     At dt = 1/60 this converges to perFrame * 60, so the two
//                     agree at 60Hz and diverge at other frame intervals.
export function trizookaDragPerSecond(stage, exact = false, dt = FRAME) {
  const perFrame = stage === 'straight' ? 0
    : stage === 'brake' ? TRIZOOKA.brakeAirResist : TRIZOOKA.freeAirResist;
  if (!perFrame) return 0;
  if (!exact) return perFrame * 60;
  const step = dt > 0 ? dt : FRAME;
  return (1 - Math.pow(1 - perFrame, 60 * step)) / step;
}

// Plain-flight stage selection: 16F straight, 10F brake, then free.
export function selectTrizookaFlight(p, dt) {
  const age = p?.age ?? 0;
  const straight = TRIZOOKA.goStraightFrames;
  const brakeEnd = straight + TRIZOOKA.brakeFrames;
  let stage = age >= brakeEnd ? 'free' : age >= straight ? 'brake' : 'straight';
  // gravity is NOT left at the launch value: straight flight is genuinely
  // gravity-free, and the free stage starts from the table's FreeGravity
  const grav = stage === 'straight' ? 0
    : stage === 'brake' ? TRIZOOKA.brakeGravity : TRIZOOKA.freeGravity;
  const drag = stage === 'straight' ? 0 : TRIZOOKA_DRAG[`${stage}PerSecond`];
  // Did we just cross into this stage? This is a PROPERTY of the stage, not a
  // window around the boundary: a symmetric `|age - boundary| <= dt` test is
  // true on BOTH frames that straddle the boundary, so the brake transition ran
  // twice and a slow frame could run it again on either side. The caller pairs
  // this with its own last-stage memory (`p.s3AppliedStage`) and applies the
  // transition exactly once, on entry.
  const straightFrames = straight > 0 ? straight / FRAME : 0;
  const transition = stage === 'brake' || stage === 'free';
  const boundaryAge = stage === 'brake' ? straight : stage === 'free' ? brakeEnd : 0;
  return {
    kind: TRIZOOKA_ID,
    stage,
    age,
    ageFrames: age / FRAME,
    stageFrames: straightFrames,
    brakeEndFrames: brakeEnd / FRAME,
    grav,
    drag,
    dragPerFrame: stage === 'straight' ? 0 : stage === 'brake' ? TRIZOOKA.brakeAirResist : TRIZOOKA.freeAirResist,
    transition,
    boundaryAge,
    transitionNote: 'transition means "this stage has a transition action"; apply it once, on entry to the stage (see p.s3AppliedStage)',
    // raw transition velocities, unscaled by the unit conversions
    brakeVelocityXZ: TRIZOOKA.brakeVelocityXZ,
    brakeVelocityY: TRIZOOKA.brakeVelocityY,
    goStraightMaxSpeed: TRIZOOKA.goStraightMaxSpeed,
    interpretation: 'FLAGGED AS INTERPRETATION: the brake transition clamps horizontal speed to BrakeToFreeVelocityXZ and sets vertical to BrakeToFreeVelocityY; the table gives no easing curve, so the clamp is applied at the transition frame',
  };
}

// Per-projectile collision radii. The table gives a separate actor and world
// sphere that grow from ~0 to their end radius over their own frame windows.
// The parent queries these for its actor and world contact tests.
export function selectTrizookaCollision(p) {
  const age = p?.age ?? 0;
  const c = TRIZOOKA.collision;
  const lerpRadius = (init, end, window) => {
    if (!(window > 0)) return end;
    return init + (end - init) * Math.min(1, age / window);
  };
  return {
    kind: TRIZOOKA_ID,
    age,
    actorRadius: lerpRadius(c.initRadiusPlayer, c.endRadiusPlayer, c.framesPlayer),
    worldRadius: lerpRadius(c.initRadiusField, c.endRadiusField, c.framesField),
    playerRadius: lerpRadius(c.initRadiusPlayer, c.endRadiusPlayer, c.framesPlayer),
    fieldRadius: lerpRadius(c.initRadiusField, c.endRadiusField, c.framesField),
    status: 'table states init and end radii plus two frame windows; the interpolation between them is a linear reading and is flagged as interpretation',
  };
}

// The spiraling orbit, expressed as a DISPLACEMENT applied to the projectile's
// position after the native integration and before the native contact queries.
// The projectile's centreline is still the native centreline: this returns an
// offset, never a new position and never a second integration.
// FLAGGED CALIBRATION: the table gives OrbitalRadiusEnd (1) and
// OrbitalRadiusTransitionFrame (10F) but no start radius and no angular rate.
export const TRIZOOKA_ORBIT = {
  endRadius: TRIZOOKA.orbitalRadiusEnd,
  transitionFrames: TRIZOOKA.orbitalTransitionFrames,
  startRadius: 0,            // Leaves the muzzle, grows to OrbitalRadiusEnd over 10F.
  turnRate: 6.0,             // CALIBRATION: radians/second around the FLIGHT axis
  lobePhase: Math.PI * 2 / 3,// CALIBRATION: three lobes 120 degrees apart
  status: 'end-radius-and-transition-extracted-start-radius-and-turn-rate-are-calibration',
};

// Returns {x,y,z} the parent ADDS to p.pos after the native integration. The
// circle is built in the plane PERPENDICULAR to the projectile's own flight
// axis, so the spiral orbits the trajectory instead of circling world Y.
export function trizookaOrbitOffset(p, dt) {
  const age = p?.age ?? 0;
  const w = TRIZOOKA_ORBIT.transitionFrames > 0 ? TRIZOOKA_ORBIT.transitionFrames : 1;
  const k = Math.min(1, age / w);
  const radius = TRIZOOKA_ORBIT.startRadius + (TRIZOOKA_ORBIT.endRadius - TRIZOOKA_ORBIT.startRadius) * k;
  // The 4F birth stagger must not stagger the orbit clock too: all three
  // lobes remain 120 degrees apart at the same volley time.
  const index=p?.s3VolleyIndex ?? 0;
  const phase = TRIZOOKA_ORBIT.turnRate * (age+index*VOLLEY_CONFIG.lobeInterval) + index * TRIZOOKA_ORBIT.lobePhase;
  // the flight axis: the launch velocity, falling back to the yaw so the basis
  // stays stable before the native step has moved anything
  const axis = (p?.vel && p.vel.lengthSq() > 1e-9)
    ? { x: p.vel.x, y: p.vel.y, z: p.vel.z }
    : { x: Math.sin(p?.s3Yaw ?? 0), y: 0, z: Math.cos(p?.s3Yaw ?? 0) };
  const len = Math.hypot(axis.x, axis.y, axis.z) || 1;
  const dir = { x: axis.x / len, y: axis.y / len, z: axis.z / len };
  const { u, v } = perpendicularBasis(dir);
  const c = Math.cos(phase) * radius;
  const s = Math.sin(phase) * radius;
  return {
    x: u.x * c + v.x * s,
    y: u.y * c + v.y * s,
    z: u.z * c + v.z * s,
    radius, phase, axis: dir,
  };
}

// Fields the parent must clear in native `_new` and reconstruct for a ghost.
export const TRIZOOKA_PROJECTILE_FIELDS = [
  's3SpecialWeapon', 's3Weapon', 's3VolleyIndex', 's3ActionIndex', 'damageOwner', 's3OrbitPhase', 's3Yaw',
  's3Stage', 's3StageFrames', 's3StageTransition', 's3AppliedStage', 's3ActorRadius', 's3WorldRadius', 's3SizeBase',
  's3OrbitApplied', 's3TrizookaAP', 's3TrizookaVolleyDamage', 's3TrizookaBirthPending', 's3TrizookaBirthLife', 's3TrizookaBirthOwner', 's3TrizookaBirthRemote', 's3TrizookaBirthCancelled', 's3PierceActors', 's3TrizookaPiercedActors',
];

export function trizookaClearProjectile(p) {
  for (const k of TRIZOOKA_PROJECTILE_FIELDS) delete p[k];
  return p;
}

export function trizookaApplyProjectile(p, { descriptor, actionIndex = 0, volleyIndex = 0, damageOwner = true } = {}) {
  p.s3SpecialWeapon = descriptor ?? trizookaSpecialWeapon();
  p.s3Weapon = p.s3SpecialWeapon;
  p.s3ActionIndex = actionIndex;
  p.s3VolleyIndex = volleyIndex;
  p.s3OrbitPhase = volleyIndex * TRIZOOKA_ORBIT.lobePhase;
  p.damageOwner = damageOwner;
  return p;
}

// Registered on SPECIALS.trizooka so the parent can look the selectors up by wid.
export const TRIZOOKA_SELECTORS = {
  flight: selectTrizookaFlight,
  collision: selectTrizookaCollision,
  orbitOffset: trizookaOrbitOffset,
  clearProjectile: trizookaClearProjectile,
  applyProjectile: trizookaApplyProjectile,
  drag: TRIZOOKA_DRAG,
  fields: TRIZOOKA_PROJECTILE_FIELDS,
  orbit: TRIZOOKA_ORBIT,
};

// ---- flat replay state ------------------------------------------------------
//
// These are the state transitions a net replay handler needs. They only move
// replay state: they author no remote damage, no remote gauge refill and no
// countershot. A replayed activation is idempotent — a duplicate packet cannot
// restart a live special.

export function newTrizookaReplayState() {
  return { active: false, actionIndex: 0, t: 0, seenActions: [], ended: false, reason: null };
}

export function trizookaReplayActivate(state, payload = {}) {
  const s = state ?? newTrizookaReplayState();
  // Reusing a state requires an authenticated, monotonically increasing epoch.
  // Anonymous legacy calls remain valid for one activation; their caller must
  // create a fresh state to avoid accepting a delayed fire from an older one.
  const activation = payload.activation;
  if (activation !== undefined && (!Number.isSafeInteger(activation) || activation < 0)) return s;
  if (s.activation !== undefined && (activation === undefined || activation <= s.activation)) return s;
  if (s.ended && activation === undefined) return s;
  if (s.active) return s;                       // idempotent
  if (activation !== undefined) s.activation = activation;
  s.seenActions.length = 0;
  s.active = true;
  s.ended = false;
  s.reason = null;
  s.actionIndex = 0;
  s.t = 0;
  s.ap = boundedSpecialPowerAP(payload.specialPowerAP);
  s.duration = durationFor(s.ap);
  return s;
}

export function trizookaReplayFire(state, payload = {}) {
  const s = state ?? newTrizookaReplayState();
  if (!s.active || s.ended) return s;
  if (s.activation !== undefined && payload.activation !== s.activation) return s;
  const index = payload.actionIndex === undefined ? s.actionIndex + 1 : payload.actionIndex;
  if (!Number.isSafeInteger(index) || index < 1 || index > TRIZOOKA.maxFireActions) return s;
  if (s.seenActions.includes(index)) return s;  // duplicate packet, no second volley
  if (s.actionIndex >= TRIZOOKA.maxFireActions || s.seenActions.length >= TRIZOOKA.maxFireActions) return s;
  s.actionIndex = index;
  s.t = Number.isFinite(payload.t) ? payload.t : s.t;
  s.seenActions.push(index);
  return s;
}

export function trizookaReplayEnd(state, payload = {}) {
  const s = state ?? newTrizookaReplayState();
  if (s.activation !== undefined && payload.activation !== s.activation) return s;
  if (s.ended) return s;
  s.active = false;
  s.ended = true;
  s.reason = payload.reason ?? 'done';
  return s;
}

// ---- lifecycle wiring -------------------------------------------------------
//
// The native Actor keeps ownership of the gauge, the stats counter, the intent
// edges and the special state. These wrappers call the native implementation
// first and only add Trizooka behaviour, so an un-composed build stays
// byte-identical to native.

let wrapped = null;

const trizookaFrameNoop=()=>{},trizookaFrameFalse=()=>false;
const trizookaRunnerCallbacks=new WeakMap();
function runnerCallbacks(state){
  let callbacks=trizookaRunnerCallbacks.get(state);
  if(!callbacks){callbacks={moveSpeed:()=>state.pendingShotAt!==null||state.shots===0?TRIZOOKA.moveSpeedInCharge:TRIZOOKA.moveSpeed,
    busy:()=>state.pendingShotAt!==null};trizookaRunnerCallbacks.set(state,callbacks);}
  return callbacks;
}
export function installTrizookaLifecycle(api) {
  const { Actor, G, PLAYER } = api || {};
  if (!Actor?.prototype) throw new Error('INKWAVE trizooka patch needs Actor');
  setTrizookaMatchCheck(() => G?.match?.playing?.() ?? true);
  setTrizookaPlayerConfig(PLAYER);

  const proto = Actor.prototype;
  if (wrapped) {
    // already wrapped: only re-point the match check
    wrapped.api = api;
    return wrapped.restore;
  }

  const originalStartSpecial = proto._startSpecial;
  const originalUpdate = proto.update;
  const originalUpdateSpecial = proto._updateSpecial;
  const originalReset = proto.reset;
  const originalSplat = proto.splat;

  // The guard MUST run BEFORE the native call. Native _startSpecial zeroes the
  // gauge and increments stats.specials unconditionally, so delegating first and
  // rejecting afterwards would spend the gauge and bump the counter on a dead,
  // super-jumping, not-ready, already-active or re-entrant call. For the
  // Trizooka we therefore check every condition first and refuse without ever
  // entering native. Every other special id is passed straight through.
  proto._startSpecial = function _startSpecial(...args) {
    if (this.weapon?.special !== TRIZOOKA_ID) return originalStartSpecial.apply(this, args);
    if (!canActivateTrizooka(this)) return undefined;      // no spend, no counter
    if (!matchIsPlaying()) return undefined;
    if (trizookaIsActive(this)) return undefined;          // re-entrant

    const specialsBefore = this.stats?.specials ?? 0;
    const r = originalStartSpecial.apply(this, args);     // the one native call
    // the token is installed only if native really did activate it exactly once
    if (this.stats.specials !== specialsBefore + 1) return r;
    this.s3Trizooka = newTrizookaState(apOf(this));
    this.specialActive = { id: TRIZOOKA_ID, t: 0, phase: 'charge', armor: false };
    syncTrizookaGauge(this);
    return r;
  };

  // A paused frame must not mutate anything. Native update() writes _prevIntent,
  // fireBuffer and several timers before it reaches _updateSpecial, so stepping
  // it with dt <= 0 would still advance the intent edges. The whole frame is
  // skipped instead, which is the only way to make dt 0 a true no-op.
  proto.update = function update(dt, ...rest) {
    const token = this.specialActive, state = this.s3Trizooka;
    if (token?.id !== TRIZOOKA_ID || !state?.active) return originalUpdate.call(this, dt, ...rest);
    if (!(dt > 0)) return undefined;
    // Reuse the ordinary Actor form/surface/swim/climb/jump/collision owner.
    // Only weapon admission is masked; ZR still participates in native
    // squid/fire press ordering, so a fresh ZR pops out and a later ZL dives.
    const runner = this.weaponRunner, it = this.intent;
    const runUpdate = runner.update, runSpeed = runner.moveSpeed, busy = runner.busy, tryDodge = runner.tryDodge;
    const finish = this._finishFrame;
    const sub = it.sub, special = it.special;
    const swim = PLAYER.swimSpeed;
    const callbacks=runnerCallbacks(state);
    runner.update = trizookaFrameNoop; // no main or sub action while the special owns ZR
    runner.moveSpeed = callbacks.moveSpeed;
    runner.busy = callbacks.busy;
    runner.tryDodge = trizookaFrameFalse;
    this._finishFrame = trizookaFrameNoop;
    PLAYER.swimSpeed = swim * TRIZOOKA_SWIM_CALIBRATION.multiplier;
    it.sub = false; it.special = false; this.specialActive = null;
    let result;
    try {
      result = withSpecialPresentation(this, token, () => this.alive && this.s3Trizooka === state,
        () => originalUpdate.call(this, dt, ...rest));
    } finally {
      runner.update = runUpdate; runner.moveSpeed = runSpeed; runner.busy = busy; runner.tryDodge = tryDodge;
      this._finishFrame = finish;
      PLAYER.swimSpeed = swim; it.sub = sub; it.special = special;
      if (this.alive && this.s3Trizooka === state && !this.specialActive) this.specialActive = token;
    }
    this.fireBuffer = 0;
    if (this.alive && this.s3Trizooka === state) {
      token.t += dt;
      stepTrizooka(this, dt, G.projectiles, true);
    }
    if (this.alive) this._finishFrame(dt);
    return result;
  };

  proto._updateSpecial = function _updateSpecial(dt, ...rest) {
    const s = this.specialActive;
    if (s?.id !== TRIZOOKA_ID || !this.s3Trizooka?.active) {
      return originalUpdateSpecial.call(this, dt, ...rest);
    }
    if (s.t !== undefined) s.t += dt;                       // native owns the clock
    stepTrizooka(this, dt, G.projectiles);
    return undefined;
  };

  proto.reset = function reset(...args) {
    disposeTrizooka(this);
    return originalReset.apply(this, args);
  };

  proto.splat = function splat(...args) {
    disposeTrizooka(this);
    return originalSplat.apply(this, args);
  };

  const restore = () => {
    proto._startSpecial = originalStartSpecial;
    proto.update = originalUpdate;
    proto._updateSpecial = originalUpdateSpecial;
    proto.reset = originalReset;
    proto.splat = originalSplat;
    wrapped = null;
  };
  wrapped = { api, restore, originalStartSpecial, originalUpdate, originalUpdateSpecial, originalReset, originalSplat };
  return restore;
}

export function trizookaUninstall() {
  wrapped?.restore();
}

// ---- install ----------------------------------------------------------------

export function installKitTrizooka(api, profile) {
  const { SPECIALS, Projectiles, PLAYER } = api || {};
  if (!SPECIALS || !Projectiles) throw new Error('INKWAVE trizooka patch needs SPECIALS and Projectiles');
  // the native-pipeline helpers need the real PLAYER radius and the registry
  configureTrizookaNative({ PLAYER, SPECIALS, G: api.G });
  installTrizookaPierce(Projectiles, api.G, PLAYER);
  const nativeTag = Symbol.for('inkwave.s3.trizooka-native-birth.v1');
  if (!Projectiles.prototype[nativeTag]) {
    Object.defineProperty(Projectiles.prototype, nativeTag, { value: true });
    const step = Projectiles.prototype._step;
    Projectiles.prototype._step = function (p, dt) {
      if (p.s3TrizookaBirthCancelled) return true;
      if (p.s3TrizookaBirthPending) {
        if (p.delay > 1e-10) return false;
        kitTrizookaBirth(this, p);
        if (p.s3TrizookaBirthCancelled) return true;
      }
      return step.call(this, p, dt);
    };
  }

  const existing = SPECIALS[TRIZOOKA_ID] || { id: TRIZOOKA_ID, name: 'Trizooka' };
  Object.assign(existing, {
    id: TRIZOOKA_ID,
    cost: TRIZOOKA_KIT_COST,
    duration: TRIZOOKA.duration,
    maxFireActions: TRIZOOKA.maxFireActions,
    projectileDescriptor: trizookaProjectileDescriptor,
    selectors: TRIZOOKA_SELECTORS,
    replayState: newTrizookaReplayState,
    trizooka: true,
  });
  SPECIALS[TRIZOOKA_ID] = existing;

  installTrizookaLifecycle(api);

  return {
    installKitTrizooka, installTrizookaLifecycle, trizookaUninstall,
    trizookaSpecialWeapon, trizookaProjectileDescriptor,
    startTrizooka, stepTrizooka, endTrizooka, canActivateTrizooka, disposeTrizooka,
    trizookaState, trizookaIsActive, trizookaGaugeFraction, newTrizookaState, newTrizookaReplayState,
    trizookaReplayActivate, trizookaReplayFire, trizookaReplayEnd,
    throwVolley, volleysPerAction, apOf, durationFor, VOLLEY_CONFIG,
    selectTrizookaFlight, selectTrizookaCollision, trizookaOrbitOffset,
    trizookaDragPerSecond, trizookaClearProjectile, trizookaApplyProjectile,
    TRIZOOKA_SELECTORS, TRIZOOKA_DRAG, TRIZOOKA_ORBIT, TRIZOOKA_PROJECTILE_FIELDS,
  };
}

export default installKitTrizooka;
