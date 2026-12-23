// Dualies-only pose correction. Nintendo footage supplies the visible sequence,
// not joint curves or world units. The native rig, IK and shot impulses remain
// authoritative; gameplay state is only read here.
import { specialMotionAllowsAction, bombMotionAllowsAction, specialAllowsMainWeapon } from './action-admission.mjs';
import { clearRemoteDodgeClock, remoteDodgePresentation } from './remote-dodge-clock.mjs';
import { SLIDE_CHANNELS, SLIDE_RISE_FRAMES, SLIDE_ROLL_FRAMES, SLIDE_SEAT, SLIDE_TURN_BACK, applySlideKey, sampleSlideRoll,
  slideCoilWeight, slideHeadingWeight, slideKneelKey, slideKneelWeight } from './dualies-slide-pose.mjs';
const INSTALL = Symbol.for('inkwave.splatoon3.dualies-motion.v1');
const clamp01 = x => Math.max(0, Math.min(1, x));
// Startup (sourced ChargeFrame / legacy 4F): eased share of the effort face and
// squash the native pose adds while the body coils.
export function dualiesStartupProgress(dodge) {
  const total = dodge?.startupDur;
  if (!(total > 0)) return 1;
  const remaining = Number.isFinite(dodge.startup) ? dodge.startup : 0;
  const p = clamp01(1 - remaining / total);
  return p * p * (3 - 2 * p);
}
export function dualiesMotionSnapshot(ch) {
  const installation = ch?.constructor?.prototype?.[INSTALL];
  const s = installation?.states.get(ch);
  return s ? { phase: s.phase, progress: s.progress, direction: [s.x, s.z],
    tumble: ch.tumble, tumbleDrop: ch.tumbleDrop, lockWeight: ch.lockW,
    blockedRoll: !!s.blockedRoll } : null;
}

export function installDualiesMotion({ Character, WeaponRunner, CHARACTER_CHANNELS: C, CHARACTER_TIMERS: T }, _profile) {
  if (!Character || !C || !T) throw Error('Dualies motion requires actual Character pose channels and timers');
  const proto = Character.prototype;
  if (Object.hasOwn(proto, INSTALL)) return;
  const states = new WeakMap(), disposed = new WeakSet();
  Object.defineProperty(proto, INSTALL, { value: { states, disposed, admission } });
  const updateStates = proto._updateStates, buildPose = proto._buildPose, dodge = proto._poseDodge;
  const poseLook = proto._poseLook, hair = proto._updateHair;
  const poseWeapon = proto._poseWeapon, setWeapon = proto.setWeapon, dispose = proto.dispose;
  const setVisible = proto.setVisible;
  function state(ch) {
    let s = states.get(ch);
    if (!s) {
      s = { phase: null, progress: 0, x: 0, z: 1, blockedRoll: null, coil: 0, frame: 0, heading: 0, action: null,
        low: 0, sink: 0, back: 0, lowFrame: 0, lowHeading: 0, lateral: 0, rearLeft: false, landed: false };
      states.set(ch, s);
    }
    return s;
  }
  function enabled(ch) { return ch.s3DualiesMotionEnabled !== false && !disposed.has(ch) && ch.dual && ch.weaponKind === 'dualies'; }
  function allowed(ch, input, runner) {
    const a = ch._owner();
    let shown = true;
    for (let p = ch.root; p; p = p.parent) if (p.visible === false) { shown = false; break; }
    return shown && ch.kidForm && !ch.dance && a?.alive !== false && !a?.superJumpState
      && !(input?.subAim ?? runner?.aimingSub) && !ch.bombHeld
      && bombMotionAllowsAction(ch, ch.tr[T.T_THROW] >= .62) && ch.tr[T.T_SPAWN] >= 1.4
      && specialMotionAllowsAction(ch, specialAllowsMainWeapon(a) && ch.tr[T.T_LEAP] >= 1.9 && ch.tr[T.T_SLAM] >= 1.4);
  }
  function clear(ch) {
    ch.s3DualiesPlanted = false;
    states.delete(ch);
    ch.tumble = ch.tumbleDrop = ch.lockW = 0;
  }
  function prepare(ch, input, snapshot=true) {
    const s = state(ch), runner = ch._runner(input), actor = ch._owner();
    if (actor?.remote) {
      const presentation = remoteDodgePresentation(actor), clock = presentation?.clock || null;
      if (presentation) {
        const active = s.blockedRoll !== clock;
        s.phase = active ? presentation.phase : null;
        s.progress = active ? presentation.progress : 0;
        // A validated sender epoch owns visual admission even when the local
        // Character timer has expired (or the proxy Runner has not caught up).
        // A bare F.dodge bit never reaches this branch without a clock.
        s.managed = active;
        s.runner = runner;
        s.nativeFallback = false;
        s.remoteClock = active ? clock : null;
        return snapshot?{ s, runner, d: null, active }:undefined;
      }
      s.blockedRoll = null;
      const allowedPlant = allowed(ch, input, runner)
        && !runner?.dodge && ch.grounded && !!(runner && (runner.lockT > 0 || runner.s3Turret));
      s.phase = allowedPlant ? 'plant' : null;
      s.progress = allowedPlant ? 1 : 0;
      s.managed = false;
      s.runner = runner;
      s.nativeFallback = false;
      s.remoteClock = null;
      return snapshot?{ s, runner, d: null, active: allowedPlant }:undefined;
    }
    s.remoteClock = null;
    const d = runner?.dodge;
    const ok = allowed(ch, input, runner);
    if (!ok && d) s.blockedRoll = d;
    if (!d) s.blockedRoll = null;
    const active = ok && (!d || s.blockedRoll !== d);
    // A preview has no gameplay runner. Keep its native trigger usable without
    // treating an existing runner's cancelled roll as a preview animation.
    const previewAge = ch.tr[T.T_DODGE], preview = !runner && !ch._owner()?.weaponRunner;
    const mapped = !d || Number.isFinite(d.t) && Number.isFinite(d.dur) && d.dur > 0;
    const duration = d?.dur > 0 ? d.dur : ch.dodgeDur;
    s.progress = mapped ? clamp01((d ? d.t : previewAge) / duration) : 0;
    s.phase = mapped && active && (d || preview && previewAge < duration) ? 'roll'
      : active && ch.grounded && (runner ? runner.lockT > 0 || runner.s3Turret
        : preview && previewAge < duration + .5) ? 'plant' : null;
    s.managed = !!runner && mapped;
    s.runner = runner;
    s.nativeFallback = !mapped;
    return snapshot?{ s, runner, d, active }:undefined;
  }
  function admission(ch, runner) {
    const s = states.get(ch);
    const source = s?.runner || s?.remoteClock;
    if (!s?.managed || !source || runner !== undefined && s.runner && s.runner !== runner) return null;
    // State is prepared before calling the earlier/native hooks, then refreshed
    // after them. Helpers never allocate state or advance either action clock.
    return { lock: s.phase === 'plant' || s.phase === 'roll' && s.progress > .55,
      foot: s.phase !== 'roll' || s.progress > .86 };
  }
  const wrap = x => x - Math.PI * 2 * Math.round(x / (Math.PI * 2));
  const key = new Float64Array(SLIDE_CHANNELS), kneel = new Float64Array(SLIDE_CHANNELS);
  // Presentation clock of the slide: frames since the push-off, the heading the
  // body turns to, and how much of the low stance is still held. The runner (or
  // the remote epoch) stays the owner of every phase; this only follows it.
  function track(ch, s, dt) {
    const acting = s.phase === 'startup' || s.phase === 'roll';
    if (acting) {
      const token = s.remoteClock || s.runner?.dodge || ch, yaw = Math.atan2(s.x, s.z);
      if (s.action !== token) { s.action = token; s.heading = Math.abs(yaw) > Math.PI - 1e-6 ? Math.PI : yaw; }
      else s.heading += wrap(yaw - s.heading);
      const clock = s.remoteClock, d = clock ? null : s.runner?.dodge;
      s.coil = s.phase === 'roll' ? 1 : clock ? clamp01((clock.playbackTime - clock.epoch) / clock.startupDur)
        : d?.startupDur > 0 ? clamp01(1 - d.startup / d.startupDur) : 1;
      s.frame = s.phase === 'roll' ? s.progress * SLIDE_ROLL_FRAMES : 0;
      s.landed = false;
    } else if (s.phase === 'plant') {
      if (!s.landed) {
        s.landed = true; s.lateral = s.action ? Math.abs(Math.sin(s.heading)) : 0;
        s.rearLeft = s.lateral > .4 && Math.sin(s.heading) > 0;
        // A stance entered without its slide (late join, recycled actor) starts settled.
        s.lowFrame = s.action ? SLIDE_ROLL_FRAMES : SLIDE_ROLL_FRAMES * 3;
        s.lowHeading = s.action ? s.heading : 0;
      } else s.lowFrame += dt * 60;
      s.low = 1;
    } else {
      s.action = null; s.landed = false;
      s.low = ch.kidForm && ch.grounded && !ch.dance ? Math.max(0, s.low - dt * 60 / SLIDE_RISE_FRAMES) : 0;
    }
  }
  function poseLow(ch, s, P) {
    s.sink = s.back = 0;
    if (!(s.low > 0)) return;
    const height = P[C.MODEL + 1] + P[C.HIPS_P + 1];
    const settle = slideKneelWeight(s.lowFrame, s.lateral), hands = 1 - clamp01((s.lowFrame - SLIDE_ROLL_FRAMES) / 4);
    slideKneelKey(s.lateral, s.rearLeft, kneel);
    for (let i = 0; i < SLIDE_CHANNELS; i++) key[i] = SLIDE_SEAT[i] + (kneel[i] - SLIDE_SEAT[i]) * settle;
    const w = s.low * s.low * (3 - 2 * s.low), grip = w * hands * hands * (3 - 2 * hands);
    applySlideKey(P, C, key, w, grip, (s.lowFrame - SLIDE_TURN_BACK.from) / (SLIDE_TURN_BACK.to - SLIDE_TURN_BACK.from));
    // The pistols ride down with the chest; shot queries do not (see shotOrigin).
    // Sitting back also swings them up and back about the hips, by about .3 per rad.
    s.back = -key[1] * .3 * w;
    s.sink = P[C.MODEL + 1] + P[C.HIPS_P + 1] - height + s.back;
    // Leaning back must not lift the aim: take the lean out of both pistols.
    P[C.ANCR] -= key[1] * (w - grip); P[C.ANLR] -= key[1] * (w - grip);
    turnBody(P, s.lowHeading * slideHeadingWeight(s.lowFrame) * w, 1);
  }
  // Turn the whole body, while the face goes ahead of it to the aim.
  function turnBody(P, yaw, look) {
    P[C.MODELR + 1] += yaw;
    P[C.HLY] += Math.max(-1, Math.min(1, -yaw)) * look;
  }
  proto._updateStates = function (dt, input) {
    this.s3DualiesPlanted = false;
    const before = this.lockW;
    if (enabled(this)) prepare(this, input, false);
    const result = updateStates.call(this, dt, input);
    if (!enabled(this)) { states.delete(this); return result; }
    const { s, runner, d, active } = prepare(this, input);
    if (s.nativeFallback) return result;
    this.s3DualiesPlanted = s.phase === 'plant';
    const remoteDirection = s.remoteClock?.direction;
    if (remoteDirection && s.remoteClock.directionSpace === 'root') {
      const len = Math.hypot(remoteDirection.x, remoteDirection.z);
      if (len > 1e-6) { s.x = remoteDirection.x / len; s.z = remoteDirection.z / len; }
      else { s.x = this.dodgeX; s.z = this.dodgeZ; }
    } else if (remoteDirection || d && runner._dodgeDir && Number.isFinite(runner._dodgeDir.x) && Number.isFinite(runner._dodgeDir.z)) {
      // Re-express the authoritative world direction in the current root frame.
      // A camera/aim turn during a roll must not rotate the physical tumble axis.
      const yaw = this.root.rotation.y, cy = Math.cos(yaw), sy = Math.sin(yaw);
      const x = remoteDirection?.x ?? runner._dodgeDir.x;
      const z = remoteDirection?.z ?? runner._dodgeDir.z;
      const len = Math.hypot(x, z);
      if (len > 1e-6) { s.x = (x * cy - z * sy) / len; s.z = (x * sy + z * cy) / len; }
      else { s.x = this.dodgeX; s.z = this.dodgeZ; }
    } else { s.x = this.dodgeX; s.z = this.dodgeZ; }
    // Native lock admission also uses the old Character trigger age. Remove
    // that independent clock from action arbitration, keeping its blend rates.
    const target = s.phase === 'plant' ? 1 : s.phase === 'roll' && s.progress > .55 ? 1 : 0;
    this.lockW = active ? before + (target - before) * (1 - Math.exp(-(target ? 18 : 7) * dt)) : 0;
    if (s.phase !== 'roll') this.tumble = this.tumbleDrop = 0;
    track(this, s, dt);
    // Standing up in place is still part of the stance; walking off hands the
    // legs back to the locomotion at once and only blends the joints over.
    if (!s.phase && s.low > .02 && !(this.gv > .3)) this.s3DualiesPlanted = true;
    return result;
  };
  function poseCoil(ch, s, P) {
    // Out of a held turret stance, coil from that stance and not from standing.
    const before = P[C.MODELR + 1];
    if (s.low > 0) poseLow(ch, s, P);
    const w = slideCoilWeight(s.coil), held = P[C.MODELR + 1] - before;
    applySlideKey(P, C, sampleSlideRoll(0, key), w, w, 1);
    turnBody(P, (s.heading - held) * w, 0);
    ch.tumble = ch.tumbleDrop = 0;
  }
  proto._poseDodge = function (P, elapsed) {
    if (!enabled(this) || states.get(this)?.nativeFallback) return dodge.call(this, P, elapsed);
    const s = states.get(this);
    if (s) s.posed = true;
    if (s?.phase !== 'roll') {
      // Native D..D+.28 recovery was still layering foot/hip offsets over the
      // planted weapon pose and the first actual post-roll recoil impulses.
      this.tumble = this.tumbleDrop = 0;
      return;
    }
    // The native pose still supplies the effort face, ears and squash. The body
    // itself follows the frame table: heading first, then a forward somersault
    // about (up x slide direction). The root-local axis is reprojected from the
    // fixed world direction above, so camera yaw does not rotate the tumble.
    const motion = s.remoteClock ? null : s.runner?.dodge;
    const tucked = motion?.startupDur > 0 ? Math.max(s.progress, .1) : s.progress;
    const result = dodge.call(this, P, tucked * this.dodgeDur);
    sampleSlideRoll(s.frame, key);
    applySlideKey(P, C, key, 1, 1, (s.frame - SLIDE_TURN_BACK.from) / (SLIDE_TURN_BACK.to - SLIDE_TURN_BACK.from));
    turnBody(P, s.heading * slideHeadingWeight(s.frame), clamp01((s.frame - 7) / 2));
    this.tumble = s.progress < 1 ? key[0] * Math.PI / 180 : 0;
    this.tumbleDrop = 0;
    this.tumbleX = s.z; this.tumbleZ = -s.x;
    s.low = 0;
    return result;
  };
  // A 360 degree turn in 0.2 s winds the strand springs up to their limits, and
  // they then ring for over a second. In the footage the tentacles trail the
  // landing for about ten frames and hang again, so bleed off that extra swing.
  proto._updateHair = function (dt, ...rest) {
    const result = hair.call(this, dt, ...rest), s = states.get(this);
    if (!s || !this.hv || !(dt > 0)) return result;
    const calm = s.phase === 'roll' ? 9 : s.low > 0 && s.lowFrame < 34 ? 16 : 0;
    if (calm) { const k = Math.exp(-calm * dt); for (const v of [this.hv, this.tipV]) if (v) for (let i = 0; i < v.length; i++) v[i] *= k; }
    return result;
  };
  proto._buildPose = function (dt, input) {
    const s = states.get(this);
    if (s) s.posed = false;
    return buildPose.call(this, dt, input);
  };
  proto._poseLook = function (dt, input) {
    const s = states.get(this);
    // The native call site expires by Character's trigger age. A paused or
    // network runner can still be rolling after that visual window expires.
    // Keep the fallback at the native boundary before gaze/face/dance/life.
    // Applying it after _buildPose delayed effort and changed head composition.
    if (enabled(this) && s?.phase === 'roll' && !s.posed) this._poseDodge(this.P, 0);
    else if (enabled(this) && s && s.phase !== 'startup') poseLow(this, s, this.P);
    return poseLook.call(this, dt, input);
  };
  proto._poseWeapon = function (dt, input) {
    if (!enabled(this) || states.get(this)?.nativeFallback) return poseWeapon.call(this, dt, input);
    const s = states.get(this), lock = this.lockW;
    // The existing weapon-motion lane supplies the planted crouch. While it
    // is suppressed, native _poseWeapon must also leave other actions alone.
    if (!s?.phase) this.lockW = 0;
    try {
      const result = poseWeapon.call(this, dt, input);
      if (!s) return result;
      s.dx = s.dy = s.dz = 0;
      const h = this.hold;
      if (!h?.gripAim || !this.kidForm || s.phase === 'roll' || this.dance || this.wAim <= .001) return result;
      // Work in kid space, before limb IK. Keep independent per-hand recoil.
      const k = this.lockW, w = this.wAim * (1 - this.bombSwap);
      const pitch = Math.max(-.8, Math.min(1, this.aimP));
      const dy = w * ((h.gripAim[1] - h.aim.p[1]) * (1 - k) + (h.gripLock[1] - h.lock.p[1]) * k);
      const dz = w * ((h.gripAim[2] - h.aim.p[2]) * (1 - k) + (h.gripLock[2] - h.lock.p[2]) * k);
      s.dx = w * ((h.gripAim[0] - h.aim.p[0]) * (1 - k) + (h.gripLock[0] - h.lock.p[0]) * k);
      s.dy = dy * Math.cos(pitch) + dz * Math.sin(pitch);
      s.dz = dz * Math.cos(pitch) - dy * Math.sin(pitch);
      const p = this.P;
      p[C.ANC] += s.dx; p[C.ANL] -= s.dx;
      p[C.ANC+1] += s.dy; p[C.ANL+1] += s.dy;
      p[C.ANC+2] += s.dz; p[C.ANL+2] += s.dz;
      return result;
    }
    finally { this.lockW = lock; }
  };
  // Undo just the display translation for game queries. The actual mesh
  // remains available to the muzzle FX. Transform as a direction (w=0)
  // so turning, pitch and the kid scale are respected without allocations.
  function shotOrigin(ch, out, left) {
    const s = states.get(ch);
    if (s && (s.phase === 'startup' || s.phase === 'roll') && ch.form === 'kid' && ch.weapon?.left) {
      // Some Dualies fire inside the slide. The tumbling pistols pass through the
      // floor and behind the back there, so rounds leave from the turret-stance
      // hands instead; the muzzle FX is still connected to the drawn barrels.
      const m = ch.root.matrixWorld.elements, p = Math.max(-.8, Math.min(1, ch.aimP));
      const x = left ? .1 : -.1, y = .76 + .55 * Math.sin(p), z = .6 * Math.cos(p);
      return out.set(m[0]*x + m[4]*y + m[8]*z + m[12], m[1]*x + m[5]*y + m[9]*z + m[13], m[2]*x + m[6]*y + m[10]*z + m[14]);
    }
    if (!s || !(s.dx || s.dy || s.dz || s.sink) || ch.form !== 'kid' || !ch.weapon?.left) return out;
    // The low stance is a picture only: rounds leave from the height they always did.
    if (s.low > 0) {
      // Walking off, the locomotion rig takes the chest back up on its own .12 s blend.
      const m = ch.sourceMotion, k = m?.active ? 1 - clamp01(m.activationTime / .12) : 1;
      const w = k * k * (3 - 2 * k), yaw = ch.root.rotation.y;
      out.x += Math.sin(yaw) * s.back * w; out.y -= s.sink * w; out.z += Math.cos(yaw) * s.back * w;
    }
    if (!(s.dx || s.dy || s.dz)) return out;
    const m = ch.kid.matrixWorld.elements, x = left ? -s.dx : s.dx;
    out.x -= m[0]*x + m[4]*s.dy + m[8]*s.dz;
    out.y -= m[1]*x + m[5]*s.dy + m[9]*s.dz;
    out.z -= m[2]*x + m[6]*s.dy + m[10]*s.dz;
    return out;
  }
  const muzzle = proto.getMuzzle, handMuzzle = proto.getMuzzleHand;
  proto.getMuzzle = function(out) { return shotOrigin(this, muzzle.call(this, out), false); };
  proto.getMuzzleHand = function(out, hand) {
    const point = handMuzzle.call(this, out, hand);
    return hand === 1 ? shotOrigin(this, point, true) : point;
  };
  proto.setWeapon = function (...args) {
    if (args[0] !== this.weaponKind) {
      const actor = this._owner();
      if (actor?.remote) clearRemoteDodgeClock(actor);
      if (enabled(this)) clear(this);
    }
    return setWeapon.apply(this, args);
  };
  proto.setVisible = function (value) {
    if (!value && enabled(this)) {
      // Rendering may stop completely while hidden. Retire the pose now and
      // retain the owner action token so showing it cannot replay a roll.
      const s = state(this);
      s.blockedRoll = remoteDodgePresentation(this._owner())?.clock || this._runner()?.dodge || null;
      this.s3DualiesPlanted = false;
      s.phase = null; s.progress = 0;
      this.tumble = this.tumbleDrop = this.lockW = 0;
    }
    return setVisible.call(this, value);
  };
  proto.dispose = function (...args) {
    disposed.add(this);
    states.delete(this);
    return dispose.apply(this, args);
  };
  if (WeaponRunner) {
    const R = WeaponRunner.prototype, reset = R.reset;
    R.reset = function (...args) {
      const result = reset.apply(this, args), ch = this.a?.character;
      if (ch && enabled(ch)) clear(ch);
      return result;
    };
  }
}
