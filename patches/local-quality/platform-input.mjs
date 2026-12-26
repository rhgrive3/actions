// Only boundary resets and held-pad suppression. No action buffering changes.
import { getPlatformLifecycle } from './platform-lifecycle.mjs';
const INSTALLED = Symbol.for('inkwave.platform.input.v1');
// Axis gates use true for "waiting on both", 1 for move only, 2 for look
// only, and false once every held stick has returned to its own deadzone.
const padAxesMask = held => held === true ? 3 : held | 0;
export function releaseCenteredPadAxes(held, axes) {
  let mask = padAxesMask(held);
  if ((mask & 1) && Math.hypot(axes[0] || 0, axes[1] || 0) <= .14) mask &= ~1;
  if ((mask & 2) && Math.hypot(axes[2] || 0, axes[3] || 0) <= .11) mask &= ~2;
  return mask === 3 ? true : mask || false;
}
export function padAxisIsBlocked(held, i) {
  const bit = i === 0 || i === 1 ? 1 : i === 2 || i === 3 ? 2 : 0;
  return !!(padAxesMask(held) & bit);
}
export function padHasStickActivity(axes, takeover, platform) {
  const blocked = padAxesMask(takeover) | padAxesMask(platform);
  return (!(blocked & 1) && (Math.abs(axes[0]) > .3 || Math.abs(axes[1]) > .3)) ||
    (!(blocked & 2) && (Math.abs(axes[2]) > .3 || Math.abs(axes[3]) > .3));
}
export function resetPlatformInput(input, controller) {
  if (!input) return;
  input.keys?.clear(); input.pressed?.clear(); input.padPressed?.clear(); input.padMenuPressed?.clear();
  if (input.mouse) Object.assign(input.mouse, { dx: 0, dy: 0, left: false, right: false, leftPressed: false, rightPressed: false });
  input.mobile?.reset?.(); input.mobile?.gyro?.resync?.();
  // HID angular rates are held samples too; a platform boundary retires them.
  try { input.s3ControllerMotionReader?.discard?.(); } catch {}
  input._platformPadRebase = true; input._platformPadAxes = true;
  // A screen reset can keep the same physical pad identity. Reset the
  // controller's smoothed look as well as rearming both physical sticks.
  input._padEpoch = (input._padEpoch || 0) + 1;
  input._platformInputResetEpoch = (input._platformInputResetEpoch || 0) + 1;
  // Neutralize analog trigger authority until a physical release after resume.
  input._platformPadHeldTriggers?.clear();
  input.padPrev = []; input.pad = null; input.padMenuBlocked?.clear();
  if (!controller) return;
  controller.clearRespawnNavigation?.();
  controller.padMapOpen = controller.mapHeld = false; controller.edgeT = 0;
  if (controller.padLook) controller.padLook.x = controller.padLook.y = 0;
  if (controller.assist) Object.assign(controller.assist, { target: null, has: false, prevValid: false });
  if (controller._gyro) controller._gyro.yaw = controller._gyro.pitch = 0;
  const actor = controller.a;
  if (actor?.intent) {
    actor.intent.move?.set(0, 0, 0);
    for (const key of ['fire', 'jump', 'squid', 'sub', 'special', 'throw', 'specialPressed']) actor.intent[key] = false;
    actor.intent.subTouchEnd = 0;
  }
  if (actor) {
    // A network tick can precede the next Actor update on resume. Retire the
    // derived command and any transport-refused one-shot at the same boundary
    // as physical input, rather than broadcasting the previous frame again.
    if (actor._rankedInput) actor._rankedInput.fire = actor._rankedInput.throw = false;
    actor._rankedThrowPending = actor._rankedThrowHeld = actor._rankedTouchThrowHeld = false;
    for (const key of ['jumpBuffer', 'fireBuffer']) if (key in actor) actor[key] = 0;
    const weapon = actor.weaponRunner;
    if (weapon?.charging) {
      weapon.charging = false; weapon.charge = 0; weapon.chargeDinged = false;
      weapon.chargeLoop?.stop?.(.05); weapon.chargeLoop = null;
    }
    if (weapon) weapon.aimingSub = false;
    // Deferred shots are derived from the input just neutralized; do not let
    // them survive a platform boundary and synthesize a later fire (#991).
    weapon?.cancelPendingInput?.();
    if (actor._prevIntent) for (const key of ['fire', 'jump', 'squid', 'sub', 'special', 'throw']) actor._prevIntent[key] = false;
  }
}
export function installInputPlatform(Input, env = globalThis) {
  const P = Input.prototype;
  if (Object.hasOwn(P, INSTALLED)) return;
  Object.defineProperty(P, INSTALLED, { value: true });
  const owner = getPlatformLifecycle(env), initialBlur = owner.metrics.blurs, initiallyFocused = owner.focused;
  P._listenPlatform = function (target, type, callback, options) {
    target.addEventListener(type, callback, options);
    (this._platformInputListeners ||= []).push({ target, type, callback,
      capture: typeof options === 'boolean' ? options : !!options?.capture });
  };
  P.disposePlatform = function () {
    if (this._platformInputDisposed) return;
    this._platformInputDisposed = true;
    for (const { target, type, callback, capture } of this._platformInputListeners || [])
      target.removeEventListener(type, callback, capture);
    this._platformInputListeners = null;
    // A deferred pointer-lock rejection must not retry for this retired owner.
    this.enabled = false;
    this._pointerLockCancelled = true;
    if (this._pointerLockPending) this._pointerLockPending.cancelled = true;
    this.onKey = this.onDevice = this.onUnlock = null;
    this.mobile?.destroy?.();
  };
  const poll = P.pollPad, axis = P.padAxis, stick = P.padStick, value = P.padValue, button = P.padButton;
  P.pollPad = function (...args) {
    // Remember initial unfocus even if focus arrives before the first poll.
    if (this._platformPadBlurEpoch === undefined && !initiallyFocused) {
      this._platformPadBlurEpoch = initialBlur;
      this._padEpoch = (this._padEpoch || 0) + 1;
      this._platformPadFocusRebase = true;
      this._platformPadRebase = this._platformPadAxes = true;
    }
    // Visible blur does not suspend simulation. Retire pad authority for the
    // whole unfocused interval, including new input after the initial reset.
    if ((this._platformPadBlurEpoch ?? initialBlur) !== owner.metrics.blurs) {
      this._platformPadBlurEpoch = owner.metrics.blurs;
      this._padEpoch = (this._padEpoch || 0) + 1;
      this._platformPadFocusRebase = true;
    }
    if (!owner.focused) {
      this.pad = null; if (!this.padPrev) this.padPrev = []; else this.padPrev.length = 0;
      this.padPressed.clear(); this.padMenuPressed?.clear(); this.padMenuBlocked?.clear();
      this._platformPadRebase = this._platformPadAxes = true;
      return;
    }
    const result = poll.apply(this, args);
    if (this._platformPadRebase) {
      this._platformPadRebase = false;
      this._platformPadHeldTriggers ||= new Set();
      this._platformPadHeldTriggers.clear();
      this.padPressed.clear(); this.padMenuPressed?.clear();
      // Match the canonical trigger threshold used by Input.pollPad and gameplay.
      const held = (button, i) => i === 6 || i === 7 ? button.value > 0.3 : !!button.pressed;
      this.padPrev = this.pad ? this.pad.buttons.map(held) : [];
      this.pad?.buttons.forEach((button, i) => {
        if (!held(button, i)) return;
        this.padMenuBlocked.add(i);
        if (i === 6 || i === 7) this._platformPadHeldTriggers.add(i);
      });
    }
    // `padValue` drives FIRE/SQUID directly and bypasses padPrev/menu edge masking.
    // Keep a pre-resume trigger inert until its canonical analog value is neutral.
    const heldTriggers = this._platformPadHeldTriggers;
    if (heldTriggers) for (const i of heldTriggers) {
      if (!(this.pad?.buttons?.[i]?.value > 0.3)) this._platformPadHeldTriggers.delete(i);
    }
    if (this._platformPadAxes) this._platformPadAxes = this.pad ? releaseCenteredPadAxes(this._platformPadAxes, this.pad.axes) : false;
    return result;
  };
  P.padButton = function (i) {
    if ((i === 6 || i === 7) && this._platformPadHeldTriggers?.has(i)) return false;
    return button.call(this, i);
  };
  P.padValue = function (i) {
    if ((i === 6 || i === 7) && this._platformPadHeldTriggers?.has(i)) return 0;
    return value.call(this, i);
  };
  P.padAxis = function (i) { return this._platformPadAxes && padAxisIsBlocked(this._platformPadAxes, i) ? 0 : axis.call(this, i); };
  P.padStick = function (x, y, out, ...args) {
    if (this._platformPadAxes && (padAxisIsBlocked(this._platformPadAxes, x) || padAxisIsBlocked(this._platformPadAxes, y))) { out.x = out.y = out.mag = 0; return out; }
    return stick.call(this, x, y, out, ...args);
  };
}
