// Late-stage override locks (brain._combatLocks).
//
// A weapon AI that has committed to an input (a Roller swing, a Splatana
// step-lunge snap, a Dualies slide) can ask the generic stages that run after
// it in bots.js / botCoverPreTailClearance not to overwrite that input:
//   LOCK_NO_AUTO_SQUID      out-of-range "swim in" (it.squid = true)
//   LOCK_NO_HIT_HOP         random strafe-hop after taking a hit
//   LOCK_NO_ANTIJITTER      final anti-jitter strafe damper
//   LOCK_NO_MOVE_SMOOTHING  _tail() heading/magnitude slew of the move command
//
// A lock holds either for the current brain tick (stamped with brain.t, the
// clock bots.js advances once per update) or for a duration in seconds of the
// same clock. Brains without a finite t (unit-test stubs) use clock 0.

export const LOCK_NO_AUTO_SQUID = 'noAutoSquid';
export const LOCK_NO_HIT_HOP = 'noHitHop';
export const LOCK_NO_ANTIJITTER = 'noAntiJitter';
export const LOCK_NO_MOVE_SMOOTHING = 'noMoveSmoothing';

const LOCKS = [LOCK_NO_AUTO_SQUID, LOCK_NO_HIT_HOP, LOCK_NO_ANTIJITTER, LOCK_NO_MOVE_SMOOTHING];

function lockClock(brain) {
  return Number.isFinite(brain?.t) ? brain.t : 0;
}

function lockSet(brain) {
  let set = brain._combatLocks;
  if (!set) {
    set = {};
    for (const id of LOCKS) set[id] = { tick: NaN, until: -Infinity };
    brain._combatLocks = set;
  }
  return set;
}

function entry(brain, lock) {
  const e = lockSet(brain)[lock];
  if (!e) throw new Error(`unknown bot combat lock: ${lock}`);
  return e;
}

/** Lock `lock` for the current tick, or for `seconds` (> 0) from now. */
export function setCombatLock(brain, lock, seconds = 0) {
  if (!brain) return;
  const e = entry(brain, lock);
  const now = lockClock(brain);
  if (Number.isFinite(seconds) && seconds > 0) e.until = Math.max(e.until, now + seconds);
  else e.tick = now;
}

/** Drop the current-tick stamp of `lock` (a duration lock keeps running). */
export function clearCombatLock(brain, lock) {
  if (!brain?._combatLocks) return;
  entry(brain, lock).tick = NaN;
}

/** Set (`on`) or clear the current-tick stamp of `lock`. */
export function stampCombatLock(brain, lock, on) {
  if (on) setCombatLock(brain, lock);
  else clearCombatLock(brain, lock);
}

export function hasCombatLock(brain, lock) {
  const e = brain?._combatLocks?.[lock];
  if (!e) return false;
  const now = lockClock(brain);
  return e.tick === now || now < e.until;
}

/** hasCombatLock, then consume the current-tick stamp (one-shot request). */
export function takeCombatLock(brain, lock) {
  const held = hasCombatLock(brain, lock);
  if (brain?._combatLocks) entry(brain, lock).tick = NaN;
  return held;
}

