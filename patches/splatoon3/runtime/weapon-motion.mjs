// State/timing connections for the actual public Character. Existing joint
// curves and glow intensities are visual calibration, not extracted Nintendo
// animation parameters. Aim/admission/timing stay unchanged; the retimed
// Slosher muzzle additionally requires a full-segment birth obstruction guard.
import { specialAllowsMainWeapon } from './special-presentation-owner.mjs';
const muzzleInstalled = new WeakSet();
const installed = new WeakSet(), resetInstalled = new WeakSet(), states = new WeakMap(), views = new WeakMap();
const EPS = 1e-10;
// The native .25 key is raised/forward, inside the full heave plateau.
// .13 is its low/back windup key, not the release pose. No new joint angles.
const LEGACY_SLOSH_RELEASE = .25, LEGACY_SLOSH_END = .66;
function state(ch) {
  let s = states.get(ch);
  if (!s) { s = { slosh: null, thrown: false }; states.set(ch, s); }
  return s;
}
export function slosherMotionTime(elapsed, windup, interval) {
  if (!(windup > 0 && interval > windup)) return elapsed;
  return elapsed <= windup ? elapsed / windup * LEGACY_SLOSH_RELEASE
    : LEGACY_SLOSH_RELEASE + (elapsed - windup) / (interval - windup) * (LEGACY_SLOSH_END - LEGACY_SLOSH_RELEASE);
}
export function slosherMotionSnapshot(ch) {
  const a = states.get(ch)?.slosh;
  return a ? { elapsed: a.elapsed, windup: a.windup, interval: a.interval, released: a.released, visualAge: slosherMotionTime(a.elapsed, a.windup, a.interval) } : null;
}
function clear(ch, timers) {
  if (!ch?.tr) return;
  states.set(ch, { slosh: null, thrown: false });
  ch.lockW = ch.spinW = ch.streamW = ch.charge = ch.fullT = ch.chargeFlash = 0;
  ch.lastShot = ch.lastRelease = 99;
  ch.bombHeld = false; ch.wSub = ch.bombSwap = 0; ch._subPrev = false;
  ch.tumble = ch.tumbleDrop = 0;
  // These are exact exported source indices; do not infer private timer order.
  for (const name of ['T_SHOOT', 'T_SHOOTL', 'T_THROW', 'T_SLOSH', 'T_REL', 'T_DODGE'])
    if (Number.isInteger(timers?.[name])) ch.tr[timers[name]] = 99;
  for (const w of Object.values(ch.weapons || {})) for (let x = w; x; x = x.left) {
    x.spinW = 0; x.spinA = 0;
    if (x.parts?.barrels) x.parts.barrels.rotation.z = 0;
  }
}
export function installWeaponMotion({ Character, WeaponRunner, CHARACTER_TIMERS: timers, CHARACTER_CHANNELS: channels, on, Projectiles, THREE, Hit, G }, profile) {
  if (!Character || !channels) throw Error('Weapon motion requires the actual Character and its exact pose channels');
  if (Projectiles && !muzzleInstalled.has(Projectiles.prototype)) {
    muzzleInstalled.add(Projectiles.prototype);
    const muzzle = Projectiles.prototype._muzzle, origin = new THREE.Vector3(), delta = new THREE.Vector3(), hit = new Hit();
    const blocked = end => {
      delta.copy(end).sub(origin);
      const distance = delta.length();
      return distance > EPS && G.physics.raycast(origin, delta.multiplyScalar(1 / distance), distance, hit, true).hit;
    };
    Projectiles.prototype._muzzle = function (actor, out) {
      muzzle.call(this, actor, out);
      // Added Sloshers use kind='catalog' but need the same last-segment
      // obstruction guard. Preserve the original legacy-only pose timing.
      if (actor.weapon?.kind !== 'slosher' && actor.weapon?.catalogRecord?.family !== 'slosher') return out;
      // Native LOS omits its last .05 WU. The retimed bucket may otherwise
      // spawn inside that omitted wall sliver. Use the actual full segment,
      // keeping the native emitter and its existing fallback in free space.
      origin.copy(actor.pos); origin.y += actor.form === 'squid' ? .4 : 1.05;
      if (blocked(out)) {
        out.copy(origin).addScaledVector(actor.aimDir, .3);
        if (blocked(out)) out.copy(origin);
      }
      return out;
    };
  }
  if (WeaponRunner && !resetInstalled.has(WeaponRunner.prototype)) {
    resetInstalled.add(WeaponRunner.prototype);
    const reset = WeaponRunner.prototype.reset;
    WeaponRunner.prototype.reset = function (...args) {
      const result = reset.apply(this, args);
      if (this.a.character?.s3WeaponMotionEnabled !== false) clear(this.a.character, timers);
      return result;
    };
  }
  const C = Character.prototype;
  if (installed.has(C)) return;
  installed.add(C);
  // Both local fire and accepted remote replay emit this existing event.
  // Presentation must not wait for a later remote slosh-flag snapshot.
  on?.('weapon:fire', ({ actor, weapon }) => {
    const ch = actor?.character, w = actor?.weapon;
    const sourcedSlosh = w?.catalogRecord?.family === 'slosher' && weapon === w.catalogRecord.id;
    if ((weapon !== 'slosher' && !sourcedSlosh) || !ch || ch.s3WeaponMotionEnabled === false || ch.weaponKind !== 'slosher' ||
        !actor.alive || actor.form !== 'kid' || actor.weaponRunner?.aimingSub || !specialAllowsMainWeapon(actor)) return;
    if (!(w.windup > 0 && w.fireInterval > w.windup)) return;
    const m = state(ch);
    if (!m.slosh || m.slosh.released || m.slosh.releasePending) return;
    m.slosh.releasePending = true;
    ch.tr[timers.T_SLOSH] = w.windup;
  });
  const runner = C._runner, updateStates = C._updateStates, trigger = C.trigger;
  const slosh = C._poseSlosh, dodge = C._poseDodge, throwing = C._poseThrow;
  const setWeapon = C.setWeapon, materials = C._updateMaterials, poseWeapon = C._poseWeapon;
  C._runner = function (s) {
    const r = runner.call(this, s);
    const remoteTurret = this.s3RemoteTurretPose === true;
    const catalog = r?.a?.weapon?.catalogRecord?.family === 'dualies' ? r.catalogState : null;
    const pose = this._workerDualiesPose;
    if (this.s3WeaponMotionEnabled === false || !this.dual || !r) return r;
    if (pose ? !(pose.dodge || pose.planted || pose.lock || r.dodge || r.lockT || r.s3Turret || catalog?.roll || catalog?.turret > 0 || catalog?.turretHeld)
      : !(r.s3Turret || remoteTurret || catalog?.roll || catalog?.turret > 0 || catalog?.turretHeld)) return r;
    // Character already has the correct stationary dualies stance. Its old
    // lockT-only input misses continued turret fire after movement unlocks.
    // Remote state is a Character-only view, never a gameplay-runner mutation.
    const cached = views.get(this);
    let view = cached?.runner === r ? cached.view : null;
    if (!view) {
      const character = this;
      view = new Proxy(r, { get(target, name) {
        const workerPose = character._workerDualiesPose;
        if (workerPose) {
          if (name === 'dodge') return workerPose.dodge;
          if (name === '_dodgeDir') return workerPose.direction;
          if (name === 's3Turret') return workerPose.planted;
          if (name === 'lockT') return workerPose.planted ? Math.max(EPS, workerPose.lock) : workerPose.lock;
        }
        const value = Reflect.get(target, name, target);
        // Catalogue Dualies own a separate physical roll/turret state. Expose it
        // only to Character pose reads, never mutate the gameplay runner.
        const cs=target.a?.weapon?.catalogRecord?.family === 'dualies' ? target.catalogState : null;
        if (name === 'dodge' && cs?.roll) return cs.roll;
        if (name === '_dodgeDir' && cs?.roll) return cs.roll.direction;
        if (name === 's3Turret' && (character.s3RemoteTurretPose === true || cs?.turret > 0 || cs?.turretHeld)) return true;
        return name === 'lockT' && (target.s3Turret || character.s3RemoteTurretPose === true || cs?.turret > 0 || cs?.turretHeld)
          ? Math.max(EPS, value || 0) : value;
      } });
      views.set(this, { runner: r, view });
    }
    return view;
  };
  C.trigger = function (name, arg) {
    const result = trigger.call(this, name, arg);
    if (this.s3WeaponMotionEnabled === false) return result;
    const m = state(this);
    if (name === 'slosh') {
      const w = this._owner()?.weapon || profile?.weapons?.[this.weaponKind];
      m.slosh = w?.windup > 0 && w.fireInterval > w.windup
        ? { elapsed: 0, previousElapsed: 0, windup: w.windup, interval: w.fireInterval, released: false } : null;
    }
    if (name === 'throw') m.thrown = true;
    return result;
  };
  C._updateStates = function (dt, s) {
    if (this.s3WeaponMotionEnabled !== false) {
      const m = state(this), r = runner.call(this, s), a = m.slosh;
      if (a) {
        a.previousElapsed = a.elapsed;
        const owner = this._owner();
        if (!this.kidForm || this.weaponKind !== 'slosher' || owner?.alive === false || r?.aimingSub || !specialAllowsMainWeapon(owner) || this.dance || !this.visible) m.slosh = null;
        else if (a.releasePending) { a.elapsed = Math.max(a.windup, a.previousElapsed + dt); a.released = true; a.releasePending = false; }
        else if (r && r.slosh >= 0 && !a.released) a.elapsed = r.slosh;
        else if (r && !a.released) { a.elapsed = a.windup; a.released = true; }
        else a.elapsed += dt;
      }
    }
    return updateStates.call(this, dt, s);
  };
  C._poseSlosh = function (P, elapsed) {
    if (this.s3WeaponMotionEnabled === false) return slosh.call(this, P, elapsed);
    const m = state(this).slosh;
    if (!m && this._owner()?.weaponRunner) return;
    if (!m) return slosh.call(this, P, elapsed);
    const age = slosherMotionTime(m.elapsed, m.windup, m.interval);
    // Secondary spring impulses cross the same retimed curve once per tick.
    const dt = this._dt;
    this._dt = age - slosherMotionTime(m.previousElapsed, m.windup, m.interval);
    try { return slosh.call(this, P, age); }
    finally { this._dt = dt; }
  };
  C._poseDodge = function (P, elapsed) {
    const r = this._runner();
    if (this.s3WeaponMotionEnabled !== false && r && !r.dodge && !(r.lockT > 0) && !r.s3Turret
        && this.s3RemoteTurretPose !== true) {
      this.tumble = this.tumbleDrop = 0; return;
    }
    return dodge.call(this, P, elapsed);
  };
  C._poseWeapon = function (dt, s) {
    const result = poseWeapon.call(this, dt, s), r = this._runner(s);
    if (this.s3WeaponMotionEnabled === false || !this.dual || !this.kidForm || !this.grounded || this.dance || r?.dodge) return result;
    // The forward foot takes the weight. Retain the native .05 bend and
    // only a small additional drop so the recovery does not read as a squat.
    const k = this.lockW, drop = (this.rest.hips.y - this.rest.footL.y) * .12;
    this.P[channels.HIPS_P + 1] -= drop * k;
    this.P[channels.SPINE] += .055 * k;
    // Both pistol IK targets follow the lowered chest with existing aim rotations.
    this.P[channels.AFOLT] += (1 - this.P[channels.AFOLT]) * k;
    return result;
  };
  C._poseThrow = function (P, elapsed) {
    if (this.s3WeaponMotionEnabled !== false && this._owner()?.weaponRunner && !state(this).thrown) return;
    return throwing.call(this, P, elapsed);
  };
  C.setWeapon = function (...args) {
    if (this.s3WeaponMotionEnabled !== false && args[0] !== this.weaponKind) clear(this, timers);
    return setWeapon.apply(this, args);
  };
  C._updateMaterials = function (dt, s) {
    const result = materials.call(this, dt, s);
    if (this.s3WeaponMotionEnabled !== false && this._owner()?.s3?.flow?.active) {
      // Reuse the public character's calibrated team-colour glow. Nintendo's
      // clip also has exterior aura particles; those remain unimplemented.
      const pulse = .5 + .5 * Math.sin(this.t * Math.PI * 2 * 1.6);
      this.u.uGlow.value.copy(this.color).multiplyScalar(.35 + .45 * pulse);
    }
    return result;
  };
}
