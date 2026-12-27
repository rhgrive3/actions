import { VARIANT_BASE_WEAPON } from '../alternate-weapon-kits-data.mjs';

const COMPACT = 's3-shelter-compact';
const isCompact = id => id === COMPACT || (
  typeof id === 'string' && Object.hasOwn(VARIANT_BASE_WEAPON, id) && VARIANT_BASE_WEAPON[id] === COMPACT
);

// In an authoritative Worker, the page mirrors poses but never runs the
// WeaponRunner audio wrapper. Record real Spy Gadget family aperture edges where
// they happen; a batch can contain both before the next page-side snapshot.
export function trackWorkerCompactCanopy(actor, emit) {
  if (!isCompact(actor?.weapon?.id) || actor.remote) return;
  const runner = actor.weaponRunner, update = runner.update, reset = runner.reset;
  let wasOpen = false;
  runner.reset = function () {
    wasOpen = false;
    return reset.apply(this, arguments);
  };
  runner.update = function () {
    const result = update.apply(this, arguments);
    if (!isCompact(actor.weapon?.id) || !actor.alive || actor.remote ||
        actor.form === 'squid' || actor.specialActive || actor.superJumpState) {
      wasOpen = false;
      return result;
    }
    const canopy = runner.catalogState?.canopy;
    const open = canopy?.open === true && !canopy.launched;
    if (open !== wasOpen && !canopy?.launched) {
      emit('weapon:canopy', { actor, event: open ? 'open' : 'close',
        pos: open ? canopy.pos : actor.pos, volume: open ? .7 : .6 });
    }
    wasOpen = open;
    return result;
  };
}
