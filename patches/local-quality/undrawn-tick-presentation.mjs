// Projectile presentation on fixed ticks the screen never shows.
//
// Projectiles.update ends every 60 Hz tick with presentation: _draw() rewrites
// the instanced ink-blob matrices, colours and shape data of every projectile
// (plus the S3 shape and splatana wave layers wrapped around it), and
// _updateBeams() re-places each charging actor's laser sight from its muzzle
// with a physics ray. When a device draws below 60 fps only the last tick of an
// advance is drawn, so on the other ticks this work was thrown away. Reading a
// local player's muzzle for the sight also forced its deferred visual update
// (intermediate-tick-budget.mjs) on every tick of a charge.
//
// On a tick that is not drawn (the clock's non-final ticks and an undrawn
// platform debt slice) both are skipped; the drawn tick runs them on the current
// projectile state, and the frame still re-places visible sights after its final
// camera and aim (charger-sight.mjs). Flight, collision, paint, beam lifetimes
// and sight visibility decisions are unchanged: only instance buffers and the
// sight ribbon's transform wait for the tick that is drawn. Outside the clock
// (menus, tests, the 60 fps path) every call runs as before.
// The HUD shot guide follows the same rule (weapons-fidelity.mjs updateShotGuide).
const INSTALLED = Symbol.for('inkwave.local-quality.undrawn-tick-presentation.v1');

/** true on a fixed tick whose result the screen never shows: a non-final tick
 *  of the fixed clock's advance, or the last tick of a platform debt slice
 *  that is not drawn (platform-simulation-debt.mjs). */
export function undrawnTick(G) {
  const clock = G?.game?.s3Clock;
  if (!clock || clock.advancing !== true) return false;
  return clock.finalTick === false || G.game._iwDebtUndrawnSlice === true;
}

export function installUndrawnTickPresentation(api, G) {
  const P = api?.Projectiles?.prototype;
  if (!P || typeof P._draw !== 'function' || Object.hasOwn(P, INSTALLED)) return false;
  Object.defineProperty(P, INSTALLED, { value: true });
  P._utpSkipped = 0; // observability only
  const draw = P._draw;
  P._draw = function (...args) {
    if (undrawnTick(G)) { this._utpSkipped++; return undefined; }
    return draw.apply(this, args);
  };
  const place = P._placeSight;
  if (typeof place === 'function') P._placeSight = function (...args) {
    if (undrawnTick(G)) return undefined;
    return place.apply(this, args);
  };
  return true;
}
