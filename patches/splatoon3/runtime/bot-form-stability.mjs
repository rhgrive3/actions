// CPU form stability (owner report 2026-11-07: CPUs sometimes toggled
// squid -> human -> squid at very high speed).
//
// BotBrain recomputes intent.squid from scratch every tick from conditions
// such as the ink under its feet, the remaining path length and a firing
// pulse. At an ink edge, or when a one-tick fire pulse alternates with the
// travel rule, those conditions flip on consecutive ticks and the form
// followed them, each switch playing the form sound and splash.
//
// After a form change the CPU keeps the new form for at least BOT_FORM_HOLD
// seconds. Leaving squid form for an action that needs the humanoid (fire,
// sub, special) stays immediate, as does every frame owned by a native-stage
// traversal (climb/drop/jump attach) and death, super jump and specials.
// INKWAVE bot behaviour, not a Splatoon 3 measurement.
import { specialAllowsMain } from './bot-special-movement.mjs';

export const BOT_FORM_HOLD = 0.3;
export const BOT_FORM_BYPASS_COOLDOWN = 0.08;

export function stabilizeBotForm(actor, dt, traversal = false, G = null) {
  const it = actor?.intent;
  const coverCancel = actor?._s3BotCoverCancel;
  if (coverCancel) actor._s3BotCoverCancel = null;
  const tacticalBypass = !!actor?._s3BotFormIntentBypass;
  if (actor && '_s3BotFormIntentBypass' in actor) actor._s3BotFormIntentBypass = false;
  if (!it) return;
  const match = (G || actor?.world)?.match;
  if (match && typeof match.playing === 'function' && !match.playing()) {
    delete actor._s3BotForm;
    return;
  }
  const want = !!it.squid;
  const s = actor._s3BotForm || (actor._s3BotForm = { squid: want, t: Infinity });
  s.t += Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (!actor.alive || actor.superJumpState || !specialAllowsMain(actor) || actor.climbing || traversal) {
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
  // Entering swim to cancel a held charge (Zipcaster target loss) must stay immediate.
  const cancelCharge = want && !it.fire && actor.specialActive?.id === 'zipcaster' && !!actor.weaponRunner?.charging;
  if (action || cancelCharge || (tacticalBypass && s.t >= BOT_FORM_BYPASS_COOLDOWN) || s.t >= BOT_FORM_HOLD) {
    s.squid = want; s.t = 0; return;
  }
  it.squid = s.squid;
  // Holding squid form cancels nothing else; holding human form keeps the
  // humanoid move intent unchanged.
}
