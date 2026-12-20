// CPU form stability (owner report 2026-11-07: CPUs sometimes toggled
// squid -> human -> squid at very high speed).
//
// BotBrain recomputes intent.squid from scratch every tick from conditions
// such as the ink under its feet, the remaining path length and a firing
// pulse. At an ink edge, or when a one-tick fire pulse alternates with the
// travel rule, those conditions flip on consecutive ticks and the form
// followed them, each switch playing the form sound and splash.
//
// After a form change the CPU normally keeps the new form for BOT_FORM_HOLD
// seconds; qualified own-ink re-entry and tactical bypass use the shorter
// BOT_FORM_BYPASS_COOLDOWN. Leaving squid form for an action that needs the humanoid (fire,
// sub, special) stays immediate, as does every frame owned by a native-stage
// traversal (climb/drop/jump attach) and death, super jump and specials.
// INKWAVE bot behaviour, not a Splatoon 3 measurement.
import { specialAllowsMain } from './bot-special-movement.mjs';

export const BOT_FORM_HOLD = 0.3;
export const BOT_FORM_BYPASS_COOLDOWN = 0.08;

// Coming back onto an owned lane after a short dry strip is not a
// firing pulse. Shorten only a requested re-entry, never initiate a dive.
function safeOwnInkEntry(actor, it) {
  const b = actor.bot, wr = actor.weaponRunner;
  if (!b || !wr || !actor.grounded || actor.groundTeam !== 1 || actor.ground?.grate ||
      actor.specialActive || it.fire || it.jump || it.special || it.throw || actor.fireBuffer > 0 ||
      b.target || b._coolerPickupPending || b._turfHoldKid) return false;
  const s3 = actor.s3;
  if (s3?.squidSpawn || wr.s3InkRecoverRemaining > 0 || s3?.recoverStopRemaining > 0 || s3?.chargerInterruptRecover > 0 || s3?.chargerKeepRecover > 0 ||
      wr.s3DodgeInkRemaining > 0 || wr.s3SplatlingCancelRefillPending || wr.s3ChargerCancelRefillPending ||
      actor.lastFire < Math.max(actor.weapon?.inkRecoverStop ?? BOT_FORM_HOLD, s3?.inkRecoverStop || 0)) return false;
  // busy() may deliberately allow a dive with a burst or a stored charge.
  // A shorter travel hold must not take ownership of those transitions.
  const cs = wr.catalogState;
  if (wr.charging || wr.streaming || wr.rolling || wr.s3Stored || wr.s3ReleaseHold ||
      wr.cooldown > 0 || cs?.pending || cs?.melee || cs?.rounds > 0 || cs?.canopyOpen ||
      cs?.burst > 0 || cs?.stored || cs?.swingBuffer > 0 || cs?.saberReserve ||
      (cs?.canopy?.open && !cs.canopy.launched) || wr.busy?.()) return false;
  if (b.mode === 'refill') return b.refillUntil > 0;
  // Only the clear-lane case of turf transit, never an upcoming paint sector.
  const c = b._turfMultiCache;
  return b.mode === 'paint' && b._turfPaintNeedPaint === false && c?.multiActive &&
    c.nearOwn >= .72 && c.sampledMidOwn >= .68 && c.effEnemy < .04 &&
    c.shapeActiveCount === 0 && b._pathRemaining?.() > 5;
}

export function stabilizeBotForm(actor, dt, traversal = false, G = null) {
  const it = actor?.intent;
  const coverCancel = actor?._s3BotCoverCancel;
  if (coverCancel) actor._s3BotCoverCancel = null;
  const tacticalBypass = !!actor?._s3BotFormIntentBypass;
  if (actor && '_s3BotFormIntentBypass' in actor) actor._s3BotFormIntentBypass = false;
  const terrainExit = !!actor?._s3BotTerrainExit;
  if (terrainExit) actor._s3BotTerrainExit = false;
  const chargeCancel = !!actor?._s3BotChargeCancel;
  if (actor && '_s3BotChargeCancel' in actor) actor._s3BotChargeCancel = false;
  if (!it) return;
  const match = (G || actor?.world)?.match;
  if (match && typeof match.playing === 'function' && !match.playing()) {
    delete actor._s3BotForm;
    return;
  }
  const want = !!it.squid;
  const s = actor._s3BotForm || (actor._s3BotForm = { squid: want, t: Infinity });
  s.t += Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (!actor.alive || actor.superJumpState || actor.s3?.squidSpawn || !specialAllowsMain(actor) || actor.climbing || traversal) {
    s.squid = want; s.t = Infinity; return;
  }
  // Releasing a held sub with squid is a deliberate cancel, not travel.
  // Accept only this hold's release edge. Do not extend a one-frame tap
  // into a mandatory swim (especially when hopping off a grate).
  if (coverCancel && coverCancel === actor.weaponRunner?.s3SubReady &&
      !coverCancel.pending && actor._prevIntent?.sub && !it.sub && want &&
      !(actor.grounded && actor.ground?.grate)) {
    s.squid = true; s.t = Infinity; return;
  }
  // Keep humanoid form while aiming or releasing a sub weapon so squid intent
  // cannot silently drop sub aim or cancel subReleased on the following tick.
  if (it.sub || actor.weaponRunner?.aimingSub) {
    if (it.squid) it.squid = false;
    if (s.squid) { s.squid = false; s.t = 0; }
    return;
  }
  if (want === s.squid) return;
  const action = !want && (it.fire || it.sub || it.special || it.throw);
  // Entering swim to cancel a held charge (Zipcaster target loss or explicit cover wall-clip/HIDE/retreat cancel) must stay immediate.
  const cancelCharge = want && !it.fire && (
    (actor.specialActive?.id === 'zipcaster' && !!actor.weaponRunner?.charging) ||
    (chargeCancel && (!!actor.weaponRunner?.charging || !!actor.weaponRunner?.streaming || (actor.weaponRunner?.catalogState?.rounds > 0 && actor.weaponRunner?.catalogState?.pressed === true)) && !(actor.grounded && actor.ground?.grate))
  );
  // Never force squid form on grates or while aiming a Zipcaster hook in ready phase.
  const grateStand = !want && actor.grounded !== false && !!actor.ground?.grate;
  const zipState = actor._s3AllSpecialState?.id === 'zipcaster' ? actor._s3AllSpecialState : actor.specialActive;
  const zipHookAim = !want && actor.specialActive?.id === 'zipcaster' && (zipState?.phase == null || zipState.phase === 'ready');
  const requiredTerrainExit = terrainExit && !want && !it.jump && actor.grounded && actor.form === 'squid';
  if (action || cancelCharge || grateStand || requiredTerrainExit || zipHookAim || s.t >= BOT_FORM_HOLD ||
      (s.t >= BOT_FORM_BYPASS_COOLDOWN && (tacticalBypass || (want && safeOwnInkEntry(actor, it))))) {
    s.squid = want; s.t = 0; return;
  }
  it.squid = s.squid;
  // Holding squid form cancels nothing else; holding human form keeps the
  // humanoid move intent unchanged.
}
