const finite = (v, fallback = 0) => Number.isFinite(v) ? v : fallback;

/** Exact integral of an exponentially filtered, constant input over one step.
 * Returns displacement in input-seconds and updates state[axis]. No allocation.
 * The 60/s filter and response curve are existing INKWAVE tuning, not extracted
 * Nintendo constants. Unlike endpoint * dt, this has the semigroup property.
 */
export function integrateLookAxis(state, axis, target, dt, rate = 60) {
  if (!(Number.isFinite(dt) && dt > 0)) return 0;
  target = Math.max(-1, Math.min(1, finite(target)));
  const old = finite(state[axis]);
  if (!(Number.isFinite(rate) && rate > 0)) { state[axis] = target; return target * dt; }
  // Exact neutral integration has zero state and displacement for every positive
  // finite dt/rate. Keep nonzero decay and invalid-rate behavior untouched.
  if (old === 0 && target === 0) { state[axis] = 0; return 0; }
  const k = -Math.expm1(-rate * dt);
  state[axis] = old + (target - old) * k;
  return target * dt + (old - target) * k / rate;
}
