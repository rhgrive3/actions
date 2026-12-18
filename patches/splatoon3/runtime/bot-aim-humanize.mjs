// Bot aim humanizing for the Normal difficulty (owner report 2026-12-18: on Normal the enemy
// Bots' aim felt unfair). Two human limits the Bot did not have, each opt-in per difficulty
// (config DIFFICULTY.<id>.leadLag / .trackLag / .reacquire). A difficulty without them keeps the previous
// behavior exactly, including its Math.random draws.
//
//  leadLag (seconds): the Bot leads a moving target with the velocity it has watched settle over
//    this time (exponential), not the target's instant velocity. A strafe reversal is then
//    predicted late, the way a player's aim catches up. A new target starts at rest.
//  trackLag (seconds): the Bot's aim trails a moving target by the distance it covers in this
//    time (using the same perceived velocity), the way a player's crosshair follows a strafing
//    target from slightly behind. A standing target is unaffected.
//  reacquire (x reaction): when the same target comes back into sight after at least
//    REACQUIRE_HIDDEN_S out of sight (a peek from cover), the Bot gets a fresh reaction delay of
//    reaction x reacquire and a first-look flick error scaled by the same factor. Before this
//    the Bot fired on a re-peek with no reaction at all.
//
// Only Bot perception/aim is touched: no weapon stat, damage, range or physics change, and the
// Bot never reads anything it could not see (the lead uses the same target state as before).

export const REACQUIRE_HIDDEN_S = 0.4;

export function botPerceivedVel(brain, t, dt) {
  const lag = brain?.diff?.leadLag;
  if (!(lag > 0) || !t) return t?.vel;
  let pv = brain._aimPv;
  if (!pv) pv = brain._aimPv = { x: 0, y: 0, z: 0, of: null };
  if (pv.of !== brain.target) { pv.x = 0; pv.z = 0; pv.of = brain.target; }
  const k = 1 - Math.exp(-(dt > 0 ? dt : 0) / lag);
  const vx = Number.isFinite(t.vel?.x) ? t.vel.x : 0, vz = Number.isFinite(t.vel?.z) ? t.vel.z : 0;
  pv.x += (vx - pv.x) * k; pv.z += (vz - pv.z) * k;
  return pv;
}

const _off = { x: 0, z: 0 };
// Horizontal aim-point offset from the target's position: lead x velocity, minus the tracking trail.
// Without leadLag/trackLag this is exactly the old t.vel * lead.
export function botAimLeadOffset(brain, t, dt, lead) {
  const d = brain?.diff;
  if (!(d?.leadLag > 0) && !(d?.trackLag > 0)) { _off.x = t.vel.x * lead; _off.z = t.vel.z * lead; return _off; }
  const v = d.leadLag > 0 ? botPerceivedVel(brain, t, dt) : t.vel;
  const k = lead - (d.trackLag > 0 ? d.trackLag : 0);
  _off.x = v.x * k; _off.z = v.z * k;
  return _off;
}

export function botAimBeforePerceive(brain) {
  if (!(brain?.diff?.reacquire > 0)) return;
  brain._aimPreHidden = brain.target && brain.seeTimer <= 1 + 1e-9 ? brain.target : null;
  brain._aimPreLost = brain.lostTimer || 0;
}

export function botAimAfterPerceive(brain) {
  const f = brain?.diff?.reacquire;
  if (!(f > 0)) return;
  const was = brain._aimPreHidden;
  brain._aimPreHidden = null;
  if (!was || brain.target !== was || !(brain.seeTimer >= 1.2 - 1e-9) || !(brain._aimPreLost >= REACQUIRE_HIDDEN_S - 1e-9)) return;
  const r = brain.diff.reaction * f * (0.7 + Math.random() * 0.6);
  if (!(brain.react >= r)) brain.react = r;
  brain.acqT = 0;
  brain.acqSignY = (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.5) * f;
  brain.acqSignP = (Math.random() - 0.5) * 1.2 * f;
}

// A difficulty with reacquire also makes a held charge (Chargers) wait out the reaction delay
// before release; without it, the release logic is unchanged.
export function botHoldForReaction(brain) {
  return brain?.diff?.reacquire > 0 && (brain.react || 0) > 0;
}
