// Bot / replica Character visuals on fixed ticks the screen never shows.
//
// Gameplay runs on the S3 fixed 60 Hz clock (patches/splatoon3/runtime/clock.mjs).
// When a device draws below 60 fps, each drawn frame runs 2 (at 24-30 fps up to 3)
// ticks, and every tick ran the full Character.update of every kid: pose, source
// motion retargeting, feet, hair, face, materials and LOD. Only the last tick's
// result is drawn, and in a crowd this visual work is the largest single CPU cost
// of a frame (profiled: ~34 % of a crowded frame), so a slow device paid it 2-3x
// exactly when it could least afford it.
//
// For bots and network replicas this defers Character.update on ticks that are
// not the clock's final tick before a draw and runs it once on the final tick with
// the summed dt. Long catch-up debt is drained in native-safe 0.1 s steps,
// with bounded work and retained remainder. Ordinary 60 fps calls stay unchanged.
//
// Accepted, measured trade-off (user decision 2026-10-13): on a deferred tick an
// offline bot's rig-bone muzzle still reflects its arm pose from the last drawn
// tick (root position/rotation are owned by the engine and stay current), so a
// shot fired on that tick leaves from an arm pose at most one or two ticks old;
// Character-driven events (foot touch-down sounds) shift by up to the same ticks;
// spring/smoothing integration takes one summed step instead of two or three.
// The local player, the Practice Range, menus/showcase and anything outside the
// clock's advance keep the full per-tick update.
//
// Bots on a slow device (user decision 2026-12-21, measured on an Android phone
// at 2-3 drawn fps with 7 bots, where bot visuals were ~36 % of the update step):
// - a platform debt slice that is never drawn (platform-simulation-debt.mjs sets
//   game._iwDebtUndrawnSlice) defers their visuals on its last tick as well;
// - owed visual time is paid with one native update of at most the native 0.1 s
//   clamp instead of 0.1 s slices, so a draw gap above 0.1 s costs one update
//   per bot. The excess is dropped (counted in _itbDroppedDt): the bot's
//   animation clock runs late by it, its arm pose (muzzle) and foot events may
//   lag further. Ordinary frames at or below 0.1 s are unchanged.
// Network replicas keep the conserved 0.1 s slices.
//
// Match worker (2026-12-25): the page poses its own copy of every kid, so a pose
// computed in the worker is never drawn. It only places muzzles, throwing hands
// and rollers. There (G.poseUnseen) a procedural Turf bot waits up to 6 ticks,
// other unseen bots wait up to 4 ticks, and
// every gameplay read pays the owed ticks first, so a shot still leaves from the
// pose of the previous tick. A changed discrete state, a form change, a special,
// death and anything outside a running round update on their own tick.
const INSTALLED = Symbol.for('inkwave.local-quality.intermediate-tick-budget.v1');

/** true when this Character.update may be deferred to the clock's final tick. */
export function intermediateTickDeferred(ch, s, G) {
  if (!ch || !s || ch.s3IntermediateTickBudget === false) return false;
  const clock = G?.game?.s3Clock;
  if (!clock || clock.advancing !== true) return false;
  const local = isLocalCharacter(ch, s, G);
  if (local) { if (ch.s3LocalLazyVisual === false) return false; }
  else if (s.isBot !== true && s.remote !== true) return false;
  if (clock.finalTick !== false && !((s.isBot === true || local) && G.game._iwDebtUndrawnSlice === true)) return false;
  if (!G.match || G.match.opts?.range) return false;
  if (!ch.inWorld) return false;
  return true;
}

const UNSEEN_STRIDE = 4;
// A procedural bot may use the full native 0.1 s integration window.
const PROCEDURAL_STRIDE = 6;

/** true when no screen shows this bot's pose and it may wait for a reader. */
export function unseenPoseBot(ch, s, G) {
  if (G?.poseUnseen !== true || !ch || s?.isBot !== true || s.remote === true) return false;
  if (ch.s3UnseenPoseBudget === false || isLocalCharacter(ch, s, G)) return false;
  if (G.match?.state !== 'playing' || G.match.opts?.range || G.match.attract) return false;
  if (!ch.inWorld || !ch.rootInit || ch.lod?.force >= 0) return false;
  return s.alive !== false && s.dead !== true && !s.specialActive && (s.form || 'kid') === ch.form;
}

function isLocalCharacter(ch, s, G) {
  return !!(s.isLocal || ch.isLocal || (G.match?.local && s === G.match.local));
}

// Methods through which gameplay reads (or restarts) the local player's pose
// during a tick. Each first pays the visual time owed by deferred ticks, so a
// shot, bomb or roller contact always starts from the pose of the previous tick.
const LOCAL_POSE_READS = ['getMuzzle', 'getMuzzleHand', 'getAimMuzzle', 'aimReady', 'getHeadPosition', 'trigger', 'setWeapon', 'setVisible'];

// The discrete part of a deferred tick's state (firing, sub aim, rolling, form,
// grounded, ...: every boolean or string field, and whether a charge is held).
// Owed time is never integrated under a different discrete state: a change pays
// the owed ticks first, under the state they were deferred with, so the aim
// raise of a first shot or a landing starts on its own tick.
function discreteKey(s, out) {
  // Written over the last key: emptying the list first gives its memory back.
  let n = 0;
  for (const key in s) {
    const v = s[key];
    if (typeof v !== 'boolean' && typeof v !== 'string') continue;
    out[n++] = key;
    out[n++] = v;
  }
  out[n++] = 'charge';
  out[n++] = (s.charge ?? 0) > 0.001;
  if (out.length !== n) out.length = n;
  return out;
}
function sameKey(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function installIntermediateTickBudget(api, G) {
  const proto = api?.Character?.prototype;
  if (!proto || Object.hasOwn(proto, INSTALLED)) return false;
  Object.defineProperty(proto, INSTALLED, { value: true });
  const nativeUpdate = proto.update;
  proto._itbDeferredDt = 0;
  proto._itbDeferred = 0;   // observability only
  proto._itbDroppedDt = 0;  // bot visual time dropped above the 0.1 s clamp (observability)
  proto._itbLazyState = null; // local player: the state of the last deferred tick
  proto._itbFlushes = 0;      // local player: owed time paid early by a pose read (observability)
  proto._itbFlushing = false;
  proto._itbTick = 0;
  proto._itbUnseen = false;
  const pay = (ch, dt, s) => {
    const owed = ch._itbDeferredDt;
    ch._itbLazyState = null;
    if (owed > 0 && s?.isBot === true) {
      // One update per draw for bots: pay at most the native clamp.
      ch._itbDeferredDt = 0; dt = (Number.isFinite(dt) && dt > 0 ? dt : 0) + owed;
      if (dt > 0.1) { ch._itbDroppedDt += dt - 0.1; dt = 0.1; }
    } else if (owed > 0) {
      ch._itbDeferredDt = 0; dt = (Number.isFinite(dt) && dt > 0 ? dt : 0) + owed;
      // Character's 0.1 s stability clamp must not erase accumulated fixed
      // ticks after a long foreground frame. Ordinary frames remain one call.
      // Bound exceptional debt work; any remainder stays owned by this actor.
      if (Number.isFinite(dt)) {
        let slices = 0;
        while (dt > 0.1 && slices < 31) { nativeUpdate.call(ch, 0.1, s); dt -= 0.1; slices++; }
        if (dt > 0.1) { ch._itbDeferredDt = dt - 0.1; dt = 0.1; }
      }
    }
    return nativeUpdate.call(ch, dt, s);
  };
  /** Local player, and bots nobody sees: pay deferred visual time now (no-op when nothing is owed),
   *  under the discrete state the owed ticks were deferred with. */
  proto._itbFlush = function _itbFlush() {
    const s = this._itbLazyState;
    if (!s || this._itbFlushing || !(this._itbDeferredDt > 0)) return false;
    const key = this._itbLazyKey, now = discreteKey(s, this._itbKeyScratch ||= []);
    const restore = key && !sameKey(key, now);
    this._itbFlushing = true;
    try {
      if (restore) for (let i = 0; i < key.length - 2; i += 2) s[key[i]] = key[i + 1];
      pay(this, 0, s);
    } finally {
      if (restore) for (let i = 0; i < now.length - 2; i += 2) s[now[i]] = now[i + 1];
      this._itbFlushing = false;
    }
    this._itbFlushes++;
    return true;
  };
  for (const name of LOCAL_POSE_READS) {
    const method = proto[name];
    if (typeof method !== 'function') continue;
    proto[name] = function (...args) {
      if (this._itbLazyState) this._itbFlush();
      return method.apply(this, args);
    };
  }
  proto.update = function _itbUpdate(dt, s) {
    const lazy = this._itbLazyState === s && this._itbDeferredDt > 0;
    // A discrete state change: the owed ticks are paid under their own state.
    // A normal deferred pose used to enumerate the same animation fields up
    // to three times. Reuse only a confirmed match within this call. A flush
    // can run arbitrary pose hooks, so re-read after a state transition.
    const unchanged = lazy && sameKey(this._itbLazyKey, discreteKey(s, this._itbKeyScratch ||= []));
    if (lazy && !unchanged) this._itbFlush();
    const unseen = unseenPoseBot(this, s, G);
    // The distance throttle must not hold back a pose this budget has just paid.
    this._itbUnseen = unseen;
    const tick = (this._itbTick = (this._itbTick + 1) | 0);
    // Bots take turns, so their updates do not land on the same tick. The first
    // tick of a new discrete state is never owed.
    const stride = this.proceduralBotPose ? PROCEDURAL_STRIDE : UNSEEN_STRIDE;
    const waits = unseen && (tick + (this._dotSlot | 0)) % stride !== 0 &&
      this._itbDeferredDt + (dt > 0 ? dt : 0) <= stride / 60 + 1e-6 &&
      (unchanged || (!!this._itbLazyKey && sameKey(this._itbLazyKey, discreteKey(s, this._itbKeyScratch ||= []))));
    if (waits || intermediateTickDeferred(this, s, G)) {
      this._itbDeferredDt += Number.isFinite(dt) && dt > 0 ? dt : 0;
      this._itbDeferred++;
      if (unseen || isLocalCharacter(this, s, G)) {
        this._itbLazyState = s;
        if (!unchanged && !waits) this._itbLazyKey = discreteKey(s, this._itbLazyKey || []);
      }
      return undefined;
    }
    if (unseen && !unchanged) this._itbLazyKey = discreteKey(s, this._itbLazyKey || []);
    return pay(this, dt, s);
  };
  return true;
}
