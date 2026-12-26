// Fine motion calibrated against Nintendo's normal Slosher / Splat Charger /
// Heavy Splatling / Blaster clips. These are this rig's visual curves, never
// claimed to be unpublished Nintendo joint parameters. Gameplay is read only.
import { specialMotionAllowsAction, specialAllowsMainWeapon } from './action-admission.mjs';
import { BLASTER_MECHANISM, blasterMechanismCycle } from './blaster-mechanism.mjs';
import { slosherMotionSnapshot } from './weapon-motion.mjs';
const INSTALLED = Symbol.for('inkwave.weapon-detail-motion.installed');
const RESET_INSTALLED = Symbol.for('inkwave.weapon-detail-motion.runner-reset-installed');
const RUNNER_SHOT_INSTALLED = Symbol.for('inkwave.weapon-detail-motion.blaster-runner-shot-installed');
const PROJECTILE_SHOT_INSTALLED = Symbol.for('inkwave.weapon-detail-motion.blaster-projectile-shot-installed');
const NETPLAY_SHOT_INSTALLED = Symbol.for('inkwave.weapon-detail-motion.blaster-netplay-shot-installed');
const tracks = new WeakMap(), fills = new WeakMap(), reaches = new WeakMap(), disposed = new WeakSet();
const activeBlasterEmissions = new WeakMap(), acceptedRemoteBlasterEmission = new WeakMap();
const remoteBlasterNetState = new WeakMap();
const emissionSlots = new WeakMap(), rememberHeads = new WeakMap();
const recoilOverlayStates = new WeakMap(), spreadSymbols = new WeakMap(), EMPTY_SYMBOLS = Object.freeze([]);
const TAU = Math.PI * 2;
const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const smooth = x => { x = clamp(x); return x * x * (3 - 2 * x); };
function registry(ch) {
  return ch?.[INSTALLED];
}
const trackMap = ch => registry(ch)?.tracks ?? tracks;
export const WEAPON_DETAIL_CALIBRATION = Object.freeze({
  bucketDepth: .012, bucketDrawFrames: 3, bucketTiltLimit: .28,
  chargerReturnStart: .10, chargerReturnEnd: .38,
  splatlingCoastRate: 18, splatlingStopSpeed: .15,
});
const recoil = Object.freeze({
  shooter: { kick: .045, back: .022, hz: 11, z: .93, jit: .012 },
  blaster: { kick: .24, back: .045, hz: 5.2, z: .85, jit: .016 },
  charger: { kick: .36, back: .047, hz: 5.6, z: .84, jit: .006 },
  splatling: { kick: .022, back: .012, hz: 10, z: .92, jit: .006 },
});
function track(ch) {
  const map = trackMap(ch);
  let m = map.get(ch);
  if (!m) { m = { slosh: null, release: null, mech: null }; map.set(ch, m); }
  return m;
}
function enabled(ch) { return !!ch && ch.s3WeaponDetailMotionEnabled !== false && ch.s3WeaponMotionEnabled !== false
  && !registry(ch)?.disposed?.has(ch); }
// Cache per-record symbol-key lists; each overlay belongs to one Character
// and nesting depth, and refreshes string keys and values from live records.
function enumerableSymbols(source) {
  if (source == null || (typeof source !== 'object' && typeof source !== 'function')) return EMPTY_SYMBOLS;
  let symbols = spreadSymbols.get(source);
  if (!symbols) { symbols = Object.getOwnPropertySymbols(source); spreadSymbols.set(source, symbols); }
  return symbols;
}
function refreshOverlayRecord(slot, targetField, symbolField, source, extra) {
  const target = slot[targetField];
  const prevSymbols = slot[symbolField];
  const symbols = enumerableSymbols(source);
  const extraSymbols = enumerableSymbols(extra);
  for (const key in target) {
    if (Object.hasOwn(target, key) && !(source != null && Object.hasOwn(source, key)) && !(extra != null && Object.hasOwn(extra, key))) {
      delete target[key];
    }
  }
  for (let i = 0; i < prevSymbols.length; i++) {
    const sym = prevSymbols[i];
    if (!(source != null && Object.prototype.propertyIsEnumerable.call(source, sym)) &&
        !(extra != null && Object.prototype.propertyIsEnumerable.call(extra, sym))) {
      delete target[sym];
    }
  }
  slot[symbolField] = extraSymbols.length ? (symbols.length ? [...symbols, ...extraSymbols] : extraSymbols) : symbols;
  if (source != null) {
    for (const key in source) if (Object.hasOwn(source, key)) {
      const value = source[key];
      if (key === '__proto__') Object.defineProperty(target, key, { value, writable: true, configurable: true, enumerable: true });
      else target[key] = value;
    }
    for (let i = 0; i < symbols.length; i++) {
      const key = symbols[i];
      if (Object.prototype.propertyIsEnumerable.call(source, key)) target[key] = source[key];
    }
  }
  if (extra != null) {
    for (const key in extra) if (Object.hasOwn(extra, key)) {
      const value = extra[key];
      if (key === '__proto__') Object.defineProperty(target, key, { value, writable: true, configurable: true, enumerable: true });
      else target[key] = value;
    }
    for (let i = 0; i < extraSymbols.length; i++) {
      const key = extraSymbols[i];
      if (Object.prototype.propertyIsEnumerable.call(extra, key)) target[key] = extra[key];
    }
  }
  return target;
}
function recoilOverlayState(ch) {
  let state = recoilOverlayStates.get(ch);
  if (!state) { state = { depth: 0, slots: [] }; recoilOverlayStates.set(ch, state); }
  return state;
}
function recoilOverlaySlot(state, depth) {
  let slot = state.slots[depth];
  if (!slot) {
    slot = { hold: {}, rc: {}, holdSymbols: EMPTY_SYMBOLS, rcSymbols: EMPTY_SYMBOLS };
    state.slots[depth] = slot;
  }
  return slot;
}
function activeSpecial(ch, T) {
  return !specialMotionAllowsAction(ch, !(!specialAllowsMainWeapon(ch._owner()) ||
    Number.isInteger(T.T_SLAM) && ch.tr[T.T_SLAM] < 1.4 ||
    Number.isInteger(T.T_LEAP) && ch.tr[T.T_LEAP] < 1.9));
}
function withRecoil(ch, fn, a, b, args) {
  const original = ch.hold, tune = recoil[ch.weaponKind];
  if (!enabled(ch) || !tune || !original) return args ? fn.apply(ch, args) : fn.call(ch, a, b);
  if (ch.proceduralBotPose) {
    // Only the impulse and the spring coefficients need the tuned values.
    // The Worker rig reads all remaining fields from its native hold.
    const previous = ch._botRecoil;
    ch._botRecoil = tune;
    try { return args ? fn.apply(ch, args) : fn.call(ch, a, b); }
    finally { ch._botRecoil = previous; }
  }
  const state = recoilOverlayState(ch), depth = state.depth;
  state.depth = depth + 1;
  try {
    const overlay = recoilOverlaySlot(state, depth);
    // Re-read native fields on every entry so mutable records and weapon
    // changes stay visible; a nested call gets another slot and finally puts
    // back the exact hold identity that was installed on entry.
    const rc = refreshOverlayRecord(overlay, 'rc', 'rcSymbols', original.rc, tune);
    const hold = refreshOverlayRecord(overlay, 'hold', 'holdSymbols', original, null);
    hold.rc = rc;
    ch.hold = hold;
    try { return args ? fn.apply(ch, args) : fn.call(ch, a, b); } finally { ch.hold = original; }
  } finally { state.depth = depth; }
}
function boundedRemember(set, order, key, limit = 1024) {
  if (set.has(key)) return false;
  set.add(key);
  if (order.length < limit) order.push(key);
  else if (limit > 0) {
    const head = rememberHeads.get(order) || 0;
    set.delete(order[head]); order[head] = key;
    rememberHeads.set(order, (head + 1) % limit);
  } else set.delete(key);
  return true;
}
function remoteNetState(net) {
  let state = remoteBlasterNetState.get(net);
  if (!state) {
    state = { projectiles: new Set(), projectileOrder: [], triggers: new Set(), triggerOrder: [], pending: new Map() };
    remoteBlasterNetState.set(net, state);
  }
  return state;
}
// Integrate the exponential motor's angle as well as velocity. Updating angle
// with the end-of-step velocity produces different coast at 30 and 120 Hz.
export function splatlingMotorStep(speed, angle, target, dt, out = {}) {
  dt = Math.max(0, Number.isFinite(dt) ? dt : 0);
  if (!dt) { out.speed = speed; out.angle = angle; return out; }
  const rate = target === 0 ? WEAPON_DETAIL_CALIBRATION.splatlingCoastRate : target > speed ? 5 : 1.6;
  let elapsed = dt;
  if (!target) elapsed = speed > WEAPON_DETAIL_CALIBRATION.splatlingStopSpeed
    ? Math.min(dt, Math.log(speed / WEAPON_DETAIL_CALIBRATION.splatlingStopSpeed) / rate) : 0;
  const decay = Math.exp(-rate * elapsed);
  angle = (angle + target * elapsed + (speed - target) * (1 - decay) / rate) % TAU;
  speed = !target && elapsed < dt ? 0 : target + (speed - target) * decay;
  if (!target && speed <= WEAPON_DETAIL_CALIBRATION.splatlingStopSpeed * (1 + 1e-10)) speed = 0;
  out.speed = speed; out.angle = angle; return out;
}
export function bucketDrain(age, recovery) {
  if (age == null || age < 0 || !(recovery > 0) || age >= recovery) return 0;
  const draw = Math.min(WEAPON_DETAIL_CALIBRATION.bucketDrawFrames / 60, recovery / 3);
  return age < draw ? smooth(age / draw) : 1 - smooth((age - draw) / (recovery - draw));
}
// Bounds of the actual drawn vertices, including drawRange and index buffer.
// Unused vertices and geometry bounding boxes cannot describe the visible fill.
function fillRest(mesh) {
  if (!mesh?.geometry) return null;
  let rest = fills.get(mesh);
  const g = mesh.geometry, p = g.getAttribute('position'), ix = g.index;
  const count = ix ? ix.count : p.count, start = Math.max(0, g.drawRange.start || 0);
  const end = Math.min(count, start + g.drawRange.count);
  if (rest?.geometry === g && rest.start === start && rest.end === end) return rest;
  let bottom = Infinity, top = -Infinity;
  for (let i = start; i < end; i++) {
    const y = p.getY(ix ? ix.getX(i) : i); bottom = Math.min(bottom, y); top = Math.max(top, y);
  }
  rest = { bottom, top, y: rest?.y ?? mesh.position.y, scaleY: rest?.scaleY ?? mesh.scale.y, geometry: g, start, end };
  fills.set(mesh, rest); return rest;
}
function fillDepthLimit(mesh) {
  const r = fillRest(mesh);
  return r && r.top > r.bottom ? (r.top - r.bottom) * .5 * r.scaleY : 0;
}
function lowerFill(mesh, depth) {
  const r = fillRest(mesh);
  if (!r || !(r.top > r.bottom)) return;
  const scale = 1 - Math.min(depth / r.scaleY, (r.top - r.bottom) * .5) / (r.top - r.bottom);
  mesh.scale.y = r.scaleY * scale;
  mesh.position.y = r.y + r.bottom * r.scaleY * (1 - scale);
}
function clear(ch) {
  const map = trackMap(ch);
  if (!map.has(ch)) return; // an opted-out character has no owned parts to restore
  map.delete(ch);
  reaches.delete(ch);
  for (const w of Object.values(ch.weapons || {})) {
    if (w.def.kind === 'slosher') {
      const surface = w.parts?.surface;
      if (surface) { surface.position.copy(surface.userData.rest); surface.scale.set(1, 1, 1); surface.rotation.set(0, 0, 0); }
      lowerFill(w.ink, 0); lowerFill(w.inkFar, 0);
      if (w.parts?.lever) w.parts.lever.rotation.x = 0;
    }
    if (w.def.kind === 'splatling') {
      w.spinW = w.spinA = 0;
      if (w.parts?.barrels) w.parts.barrels.rotation.z = 0;
    }
    if (w.def.kind === 'blaster') {
      w.pump = 0;
      if (w.parts?.pump) w.parts.pump.position.copy(w.parts.pump.userData.rest);
      if (w.parts?.lever) w.parts.lever.rotation.set(0, 0, 0);   // #915 S3 mechanism channels
      if (w.parts?.front) w.parts.front.position.copy(w.parts.front.userData.rest);
    }
  }
}
export function weaponDetailMotionSnapshot(ch) {
  const m = ch && trackMap(ch).get(ch), w = ch?.weapon, a = m?.slosh;
  return Object.freeze({ kind: ch?.weaponKind ?? null, enabled: !!ch && enabled(ch),
    sloshElapsed: a?.elapsed ?? null, sloshReleaseAge: a?.releaseAge ?? null,
    bucketDrain: a ? bucketDrain(a.releaseAge, a.recovery) : 0,
    bucketSurfaceY: w?.parts?.surface?.position.y ?? null,
    barrelSpeed: w?.def.kind === 'splatling' ? w.spinW || 0 : null,
    barrelAngle: w?.def.kind === 'splatling' ? w.spinA || 0 : null,
    chargerReleaseAge: m?.release ?? null, gripCorrection: m?.gripCorrection ?? 0, pump: w?.pump || 0,
    blasterMechAge: m?.mech ?? null });
}
export function installWeaponDetailMotion({ Character, WeaponRunner, Projectiles, NetMatch, G, THREE, CHARACTER_CHANNELS: C, CHARACTER_TIMERS: T }) {
  if (!Character || !WeaponRunner || !Projectiles || !NetMatch || !THREE || !C || !Number.isInteger(T?.T_SLOSH)) throw Error('Weapon detail motion requires actual Character, WeaponRunner, Projectiles, NetMatch, Three, channels and slosh timer');
  if (!Object.hasOwn(Projectiles.prototype, PROJECTILE_SHOT_INSTALLED)) {
    Object.defineProperty(Projectiles.prototype, PROJECTILE_SHOT_INSTALLED, { value: true });
    const push = Projectiles.prototype._push;
    Projectiles.prototype._push = function (p, ...args) {
      const result = push.call(this, p, ...args);
      const ch = p?.owner?.character, emission = ch && activeBlasterEmissions.get(ch);
      if (emission?.actor === p.owner && p?.type === 'blast' && !p.ghost) emission.pending++;
      return result;
    };
  }
  if (!Object.hasOwn(WeaponRunner.prototype, RUNNER_SHOT_INSTALLED)) {
    Object.defineProperty(WeaponRunner.prototype, RUNNER_SHOT_INSTALLED, { value: true });
    const auto = WeaponRunner.prototype._auto;
    WeaponRunner.prototype._auto = function (dt, input, w) {
      if (w?.kind !== 'blaster' || !this.a?.character) return auto.call(this, dt, input, w);
      const ch = this.a.character, previous = activeBlasterEmissions.get(ch);
      let slots = emissionSlots.get(ch);
      if (!slots) { slots = { depth: 0, values: [] }; emissionSlots.set(ch, slots); }
      const depth = slots.depth++;
      const emission = slots.values[depth] || (slots.values[depth] = { actor: null, pending: 0 });
      emission.actor = this.a; emission.pending = 0;
      activeBlasterEmissions.set(ch, emission);
      try { return auto.call(this, dt, input, w); }
      finally {
        if (previous) activeBlasterEmissions.set(ch, previous);
        else activeBlasterEmissions.delete(ch);
        emission.actor = null; emission.pending = 0; slots.depth = depth;
      }
    };
  }
  if (!Object.hasOwn(NetMatch.prototype, NETPLAY_SHOT_INSTALLED)) {
    Object.defineProperty(NetMatch.prototype, NETPLAY_SHOT_INSTALLED, { value: true });
    const play = NetMatch.prototype._play;
    NetMatch.prototype._play = function (from, e, ...args) {
      const actor = e && this.byNid?.get(e[2]);
      if (!actor?.remote || actor.character?.weaponKind !== 'blaster') return play.call(this, from, e, ...args);
      const state = remoteNetState(this), actorKey = `${String(from)}\u001f${String(e[2])}`;
      const time = Number(e[0]);
      if (e[1] === 'p' && e[3] === 'blast') {
        const projectiles = G.projectiles;
        const before = projectiles?.list?.length || 0;
        const result = play.call(this, from, e, ...args);
        // Only a ghost actually admitted by the production owner/sequence/ID
        // gates is evidence. Rejected packets must not authorize a later trigger.
        let admitted = false;
        const list = projectiles?.list, end = list?.length || 0;
        for (let i = before; i < end; i++) {
          const p = list[i];
          if (p.ghost && p.owner === actor && p.type === 'blast') { admitted = true; break; }
        }
        if (!admitted) return result;
        const key = `${actorKey}\u001f${String(e[0])}\u001f${JSON.stringify(e.slice(3))}`;
        if (!boundedRemember(state.projectiles, state.projectileOrder, key)) return result;
        const queue = state.pending.get(actorKey) || [];
        queue.push({ time, key });
        if (queue.length > 16) queue.shift();
        state.pending.set(actorKey, queue);
        return result;
      }
      if (e[1] === 'tr' && e[3] === 'shoot') {
        const key = `${actorKey}\u001f${String(e[0])}\u001f${JSON.stringify(e[4] ?? null)}`;
        if (!boundedRemember(state.triggers, state.triggerOrder, key)) return;
        const queue = state.pending.get(actorKey) || [];
        let match = -1, distance = Infinity;
        for (let i = 0; i < queue.length; i++) {
          const d = Math.abs(queue[i].time - time);
          if (d <= .1 && d < distance) { match = i; distance = d; }
        }
        const authorized = match >= 0;
        if (authorized) queue.splice(match, 1);
        else if (Number.isFinite(time)) {
          for (let i = queue.length - 1; i >= 0; i--) if (time - queue[i].time > .1) queue.splice(i, 1);
        }
        if (!queue.length) state.pending.delete(actorKey);
        else state.pending.set(actorKey, queue);
        if (!authorized) return play.call(this, from, e, ...args);
        const ch = actor.character;
        acceptedRemoteBlasterEmission.set(ch, key);
        try { return play.call(this, from, e, ...args); }
        finally { acceptedRemoteBlasterEmission.delete(ch); }
      }
      return play.call(this, from, e, ...args);
    };
  }
  if (WeaponRunner && !Object.hasOwn(WeaponRunner.prototype, RESET_INSTALLED)) {
    Object.defineProperty(WeaponRunner.prototype, RESET_INSTALLED, { value: true });
    const reset = WeaponRunner.prototype.reset;
    WeaponRunner.prototype.reset = function (...args) { const result = reset.apply(this, args); if (this.a.character) clear(this.a.character); return result; };
  }
  const P = Character.prototype;
  if (Object.hasOwn(P, INSTALLED)) return;
  Object.defineProperty(P, INSTALLED, { value: Object.freeze({ tracks, disposed }) });
  const trigger = P.trigger, updateStates = P._updateStates, poseWeapon = P._poseWeapon;
  const poseSlosh = P._poseSlosh, animWeapon = P._animWeapon, nativeRecoil = P._recoil;
  const setWeapon = P.setWeapon, setVisible = P.setVisible, dispose = P.dispose;
  const solveLimb = P._solveLimb, chargerReaches = new WeakMap();
  P._solveLimb = function (limb, target, pole, endQuat, weight, slot) {
    const A = this.P;
    // Native Charger landing can exhaust the existing clavicle retries while
    // both hands still own their real sockets. Preserve those retries and the
    // first-error feedback; only the remaining unreachable weapon translation
    // is corrected, without changing sockets, limb lengths or the shared IK.
    const chargerHeld = this.weaponKind === 'charger' && enabled(this) &&
      (limb === this.limbs.armR || limb === this.limbs.armL) &&
      this.kidForm && !this.dual && !this.dance &&
      this.sourceMotion?.active && !this.sourceMotion.sourceUpper &&
      A[C.IKR] > .99 && A[C.IKL] > .99 && (A[C.LTW] || 0) < .001 &&
      !activeSpecial(this, T);
    if (chargerHeld && limb === this.limbs.armR) {
      let x = chargerReaches.get(this);
      if (!x) {
        x = { right: new THREE.Vector3(), left: new THREE.Vector3(), delta: new THREE.Vector3(),
          rightTarget: new THREE.Vector3(), rightPole: new THREE.Vector3(),
          leftTarget: new THREE.Vector3(), leftPole: new THREE.Vector3(),
          rightQ: new THREE.Quaternion(), leftQ: new THREE.Quaternion(), parentQ: new THREE.Quaternion() };
        chargerReaches.set(this, x);
      }
      x.valid = !!endQuat && weight > .99 && slot === 1;
      x.weapon = this.weapon; x.leftSolves = 0; x.used = false;
      x.clavicleY = this.bones.clavL.rotation.y;
      x.rightWeight = weight; x.rightPole.copy(pole);
    } else if (chargerHeld && limb === this.limbs.armL && endQuat && weight > .99 && slot === 0) {
      const x = chargerReaches.get(this);
      if (x?.valid && x.weapon === this.weapon && !x.used) {
        x.leftSolves++;
        // Match the native three-retry / .55-radian stop, not a new IK budget.
        const exhausted = x.leftSolves >= 4 || this.bones.clavL.rotation.y <= x.clavicleY - .55;
        if (exhausted) {
          const R = this.limbs.armR, L = this.limbs.armL;
          const minL = Math.abs(L.a - L.b) + .001, maxL = (L.a + L.b) * .9995;
          const minR = Math.abs(R.a - R.b) + .001, maxR = (R.a + R.b) * .9995;
          this._kidXform(L.up, x.left, x.parentQ);
          x.delta.subVectors(target, x.left);
          const distance = x.delta.length();
          if (Number.isFinite(distance) && distance > maxL + .0005 && maxL > minL) {
            x.delta.multiplyScalar((maxL - .000001) / distance - 1);
            this._kidXform(R.up, x.right, x.parentQ);
            this._kidXform(R.end, x.rightTarget, x.rightQ);
            x.rightTarget.add(x.delta);
            const rightDistance = x.rightTarget.distanceTo(x.right);
            if (rightDistance >= minR && rightDistance <= maxR) {
              // Save native scratch arguments before the one additional right
              // solve; the original final left solve still runs exactly once.
              x.leftTarget.copy(target).add(x.delta);
              x.leftPole.copy(pole); x.leftQ.copy(endQuat); x.used = true;
              solveLimb.call(this, R, x.rightTarget, x.rightPole, x.rightQ, x.rightWeight, 1);
              return solveLimb.call(this, limb, x.leftTarget, x.leftPole, x.leftQ, weight, slot);
            }
          }
        }
      }
    }
    if (limb === this.limbs.armR && endQuat && weight > .99 &&
      (this.weaponKind === 'slosher' || this.weaponKind === 'splatling' || this.weaponKind === 'blaster') &&
      this.kidForm && !this.dance && enabled(this) && !activeSpecial(this, T)) {
      let x = reaches.get(this);
      if (!x) { x = { right: new THREE.Vector3(), left: new THREE.Vector3(), delta: new THREE.Vector3(),
        leftCenter: new THREE.Vector3(), point: new THREE.Vector3(), original: new THREE.Vector3(),
        parentQ: new THREE.Quaternion(), weaponQ: new THREE.Quaternion() }; reaches.set(this, x); }
      const R = this.limbs.armR, L = this.limbs.armL, d = this.weapon.def;
      this._kidXform(R.up.parent, x.right, x.parentQ);
      x.right.add(x.delta.copy(R.up.position).applyQuaternion(x.parentQ));
      this._kidXform(L.up.parent, x.left, x.parentQ);
      x.left.add(x.delta.copy(L.up.position).applyQuaternion(x.parentQ));
      x.weaponQ.copy(d.handR.quat).invert().premultiply(endQuat);
      x.delta.subVectors(d.handL.pos, d.handR.pos).applyQuaternion(x.weaponQ);
      x.leftCenter.copy(x.left).sub(x.delta);
      x.original.copy(target); x.point.copy(target);
      // Project the held right grip into its actual arm sphere. A fully held
      // support hand adds the second sphere; a detached throwing hand does not.
      // The native solver still performs both limbs and reports its real
      // residual; no arm scaling, synthetic reach receipt or second IK solver.
      const rRight = (R.a + R.b) * .9995 - .002, rLeft = (L.a + L.b) * .9995 - .002;
      const support = A[C.IKL] > .99 && (A[C.LTW] || 0) < .001;
      for (let i = 0; i < (support ? 8 : 1); i++) {
        x.delta.subVectors(x.point, x.right);
        let length = x.delta.length();
        if (length > rRight) x.point.copy(x.right).addScaledVector(x.delta, rRight / length);
        if (support) {
          x.delta.subVectors(x.point, x.leftCenter); length = x.delta.length();
          if (length > rLeft) x.point.copy(x.leftCenter).addScaledVector(x.delta, rLeft / length);
        }
      }
      // Bomb's native release sampler evaluates the rig with _dt=0 inside a
      // transaction. Scratch vectors may be reused, but no visual track or
      // per-frame diagnostic advances during that read-only pose evaluation.
      const m = tracks.get(this);
      if (m && this._dt > 0) m.gripCorrection = Math.max(m.gripCorrection || 0, x.point.distanceTo(x.original));
      return solveLimb.call(this, limb, x.point, pole, endQuat, weight, slot);
    }
    return solveLimb.call(this, limb, target, pole, endQuat, weight, slot);
  };
  P._recoil = function (...args) { return withRecoil(this, nativeRecoil, undefined, undefined, args); };
  P.trigger = function (name, ...args) {
    const owner = name === 'shoot' && this.weaponKind === 'blaster' ? this._owner() : null;
    const canAnimateBlaster = name === 'shoot' && this.weaponKind === 'blaster' && this.kidForm && !this.dance
      && this.visible && owner && owner.form === 'kid' && owner.alive !== false;
    const emission = canAnimateBlaster ? activeBlasterEmissions.get(this) : null;
    const acceptedLocalEmission = emission?.actor === owner && emission.pending > 0;
    const acceptedRemoteEmission = canAnimateBlaster && acceptedRemoteBlasterEmission.has(this);
    if (acceptedLocalEmission) emission.pending--;
    const result = trigger.call(this, name, ...args);
    if (!enabled(this)) return result;
    const m = track(this);
    if (name === 'slosh') {
      const w = this._owner()?.weapon;
      m.slosh = w?.windup > 0 && w.fireInterval > w.windup ? { elapsed: 0, windup: w.windup,
        recovery: w.fireInterval - w.windup, releaseAge: null } : null;
    }
    if (name === 'charge_release' && this.weaponKind === 'charger') m.release = 0;
    // #915: the mechanism is owned by the ACTUAL emission event. For the
    // Blaster this trigger fires only from WeaponRunner._auto after a real
    // projectile (never on held ZR, dry fire or windup), and remote proxies
    // replay the identical trigger through NetMatch, so every accepted shot
    // starts exactly one lever + spring-front cycle locally and remotely.
    if (name === 'shoot' && this.weaponKind === 'blaster' && (acceptedLocalEmission || acceptedRemoteEmission)) m.mech = 0;
    return result;
  };
  P._updateStates = function (dt, s) {
    s = s || {};
    const result = updateStates.call(this, dt, s);
    if (!enabled(this)) return result;
    const m = track(this), runner = this._runner(s);
    m.gripCorrection = 0;
    if (!this.kidForm || this.dance || !this.visible || this._owner()?.alive === false) {
      clear(this);
      return result;
    }
    const a = m.slosh;
    if (a && this.weaponKind === 'slosher') {
      if (runner?.aimingSub || activeSpecial(this, T)) { m.slosh = null; return result; }
      const before = a.elapsed, accepted = slosherMotionSnapshot(this);
      if (a.releaseAge == null && accepted?.released) { a.releaseAge = Math.max(0, accepted.elapsed - a.windup, before + dt - a.windup); a.elapsed = a.windup + a.releaseAge; }
      else if (a.releaseAge == null && runner?.slosh >= 0) a.elapsed = runner.slosh;
      else if (a.releaseAge == null && runner && runner.slosh < 0 && before < a.windup) {
        // The actual runner already emitted its wave. Preserve any variable-dt
        // overshoot without advancing a second visual attack clock.
        a.releaseAge = Math.max(0, before + dt - a.windup);
        a.elapsed = a.windup + a.releaseAge;
      } else if (a.releaseAge != null) { a.releaseAge += dt; a.elapsed = a.windup + a.releaseAge; }
    }
    if (m.release != null && this.weaponKind === 'charger') {
      m.release += dt;
      if (runner?.charging || runner?.s3Stored || (s.charge ?? 0) > .01) m.release = null;
      else this.wAim = Math.min(this.wAim,
        1 - smooth((m.release - WEAPON_DETAIL_CALIBRATION.chargerReturnStart) /
          (WEAPON_DETAIL_CALIBRATION.chargerReturnEnd - WEAPON_DETAIL_CALIBRATION.chargerReturnStart)));
    }
    if (m.mech != null && this.weaponKind === 'blaster') {
      // Event-owned mechanism age advanced by the simulation step only, so the
      // peak stays tied to the emission frame regardless of render partitioning.
      // Form/death/hide/swap clear the track (above) and restore rest poses.
      m.mech += dt;
      if (m.mech >= BLASTER_MECHANISM.settle) m.mech = null;
    }
    return result;
  };
  P._poseWeapon = function (dt, s) {
    s = s || {};
    if (this.weaponKind === 'blaster' && this.weapon && enabled(this)) this.weapon.pump = 0;
    // A partially detached sub-throw hand is not trying to reach the foregrip.
    // Its raw partial-IK error must not build next frame's gun-shoulder reach.
    if (this.wSub > .05 && (this.weaponKind === 'blaster' || this.weaponKind === 'slosher') && enabled(this)) this.ikErrPre = 0;
    const result = withRecoil(this, poseWeapon, dt, s);
    const gun = this.weapon;
    if (gun?.s3CarryGrip) gun.def.handL.pos.copy(gun.s3CarryGrip);
    if ((this.weaponKind !== 'blaster' && this.weaponKind !== 'splatling') ||
      !this.kidForm || this.dance || this.wSub > .05 || !enabled(this) || activeSpecial(this, T)) return result;
    const A = this.P, r = this._runner(s), k = this.wAim;
    if (this.weaponKind === 'blaster') {
      const span = this.rest.hips.y - this.rest.footL.y;
      A[C.HIPS_P + 1] -= span * .12 * k * (1 - this.wAir);
      A[C.AFOLT] += (1 - A[C.AFOLT]) * k;
      const delay = this._owner()?.weapon.preDelay;
      if (r?.s3BlasterWindup > 0 && delay > 0) A[C.ANCR] += .10 * smooth(r.s3BlasterWindup / delay) * k;
    }
    if (this.weaponKind === 'splatling' && r) {
      // Official Heavy keeps the cluster low and nearly level while winding;
      // reduce this rig's exaggerated 0.42-rad low-to-level charge sweep.
      A[C.ANCR] -= .30 * (1 - smooth(r.charge || 0)) * this.spinW * k;
      A[C.ANC + 1] -= .045 * k;
      // The heavy cluster hangs to the right of the lead leg. Cap the
      // overlapping charge/burst weights so release cannot double the bend.
      const hold = Math.min(1, this.spinW + this.streamW) * k * (1 - this.bombSwap);
      if (hold > 0 && gun?.def?.handL) {
        // Give this instance its own moving socket. The reach solver, native
        // hand IK and handoff must all use the very same top handle position.
        if (!gun.s3CarryGrip) {
          const { handL } = gun.def;
          gun.s3CarryGrip = handL.pos;
          gun.def = { ...gun.def, handL: { ...handL, pos: handL.pos.clone() } };
        }
        gun.def.handL.pos.y += .16 * hold;
        gun.def.handL.pos.z -= .06 * hold;
      }
      A[C.ANC] -= .145 * hold;
      A[C.ANC + 1] -= .165 * hold;
      A[C.SPINE] += .48 * hold;
      A[C.NECK] -= .24 * hold;
      A[C.ANCR] += .08 * hold;
      const brace = this.streamW * k * (1 - this.wAir);
      A[C.HIPS_P + 1] -= (this.rest.hips.y - this.rest.footL.y) * .08 * brace;
      A[C.AFOLT] += (1 - A[C.AFOLT]) * brace;
    }
    return result;
  };
  P._poseSlosh = function (A, ...args) {
    const support = A[C.IKL], x = A[C.ANC], y = A[C.ANC + 1], z = A[C.ANC + 2];
    const result = poseSlosh.call(this, A, ...args);
    // Nintendo's normal bucket holds both hands through the heave. Native art
    // still places the support hand on its lower bar; no matching handle claim.
    if (enabled(this) && track(this).slosh && this.kidForm && !activeSpecial(this, T)) {
      if (this.wSub < .05) A[C.IKL] = Math.max(A[C.IKL], support);
      // Native windup translates down .22 and back .34, an exaggerated sweep
      // for this short arm rig. The official hands stay near the waist.
      // Keep the retimed rotational heave and secondary impulse, calibrating
      // only its overly large translation to this shorter arm rig.
      A[C.ANC] = x + (A[C.ANC] - x) * .8;
      A[C.ANC + 1] = y + (A[C.ANC + 1] - y) * .45;
      A[C.ANC + 2] = z + (A[C.ANC + 2] - z) * .6;
    }
    return result;
  };
  P._animWeapon = function (dt, s, w) {
    s = s || {};
    const oldSpeed = w.spinW || 0, oldAngle = w.spinA || 0;
    const result = animWeapon.call(this, dt, s, w);
    if (!enabled(this)) return result;
    const m = track(this), r = this._runner(s), parts = w.parts || {};
    if (w.def.kind === 'slosher') {
      const a = m.slosh, drain = a && this.kidForm ? bucketDrain(a.releaseAge, a.recovery) : 0;
      const shallowPool = w.def.modelId === 's3-slosher-double';
      const maxDepth = WEAPON_DETAIL_CALIBRATION.bucketDepth;
      // The Wringer's thin tray cannot use the deep bucket's draw. Scale the
      // whole curve by the shared drawable range, not individual frame dips.
      const depth = (shallowPool ? Math.min(maxDepth, fillDepthLimit(w.ink), fillDepthLimit(w.inkFar)) : maxDepth) * drain;
      if (parts.surface) {
        parts.surface.position.y = parts.surface.userData.rest.y - depth;
        parts.surface.scale.set(1 - .025 * drain, 1, 1 - .025 * drain);
        // The tray is a shallow film: a tilted skin would cut through the
        // flat fill even after the vertical displacement is synchronized.
        const tilt = shallowPool ? 0 : WEAPON_DETAIL_CALIBRATION.bucketTiltLimit;
        parts.surface.rotation.x = clamp(parts.surface.rotation.x, -tilt, tilt);
        parts.surface.rotation.z = clamp(parts.surface.rotation.z, -tilt, tilt);
      }
      lowerFill(w.ink, depth); lowerFill(w.inkFar, depth);
      if (parts.lever) parts.lever.rotation.x = 0; // no supported original thumb-lever mechanism
    }
    if (w.def.kind === 'blaster') {
      w.pump = 0;
      if (parts.pump) parts.pump.position.copy(parts.pump.userData.rest);
      // #915 S3 mechanism: left lever pulls down, centre spring throws the front
      // section forward, one rest→peak→rest cycle per actual emission. These two
      // channels are written only here from the event-owned age; generic
      // whole-weapon recoil (withRecoil) stays additive and never drives them,
      // and the suppressed pump stroke above remains at rest.
      const age = m.mech;
      if (parts.lever) parts.lever.rotation.z = age == null ? 0
        : -BLASTER_MECHANISM.leverPeak * blasterMechanismCycle(age, BLASTER_MECHANISM.lever);
      if (parts.front) parts.front.position.z = parts.front.userData.rest.z + (age == null ? 0
        : BLASTER_MECHANISM.frontPeak * blasterMechanismCycle(age, BLASTER_MECHANISM.front));
    }
    if (w.def.kind === 'splatling') {
      const target = this.kidForm && this.visible && !this.dance && this._owner()?.alive !== false ? r ? r.charging ? 14 + 46 * (r.charge || 0) : r.streaming ? 64 : 0
        : s.firing ? 30 + 30 * (s.charge || 0) : 0 : 0;
      const motor = splatlingMotorStep(oldSpeed, oldAngle, target, Math.max(0, Math.min(.1, dt || 0)), m.motor || (m.motor = {}));
      w.spinW = motor.speed; w.spinA = motor.angle;
      if (parts.barrels) parts.barrels.rotation.z = w.spinA;
    }
    return result;
  };
  P.setWeapon = function (...args) { if (args[0] !== this.weaponKind) clear(this); return setWeapon.apply(this, args); };
  P.setVisible = function (value) { if (!value) clear(this); return setVisible.call(this, value); };
  P.dispose = function (...args) { clear(this); disposed.add(this); return dispose.apply(this, args); };
}
