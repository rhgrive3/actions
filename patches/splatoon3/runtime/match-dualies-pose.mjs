// Dedicated match Worker presentation only. Never clone a mutable Runner,
// its action records or their references to gameplay/paint.
import { isDualiesWeapon, dualiesNetworkAction, dualiesNetworkDirection, catalogDualiesTurret } from './catalog-dualies-motion.mjs';

const ids = new WeakMap(), decoded = new WeakMap();
let nextActionId = 0;
const idle = Object.freeze([0, 0, false]);

export function packDualiesPose(actor) {
  if (!isDualiesWeapon(actor)) return undefined;
  const runner = actor.weaponRunner;
  if (!runner) return undefined;
  const catalog = actor.weapon?.catalogRecord?.family === 'dualies';
  const planted = catalog ? catalogDualiesTurret(runner.catalogState) : !!runner.s3Turret;
  const lock = catalog ? 0 : runner.lockT || 0;
  const action = dualiesNetworkAction(actor);
  if (!action) return planted || lock > 0 ? [0, lock, planted] : idle;
  let id = ids.get(action);
  if (id === undefined) ids.set(action, id = ++nextActionId);
  const direction = dualiesNetworkDirection(actor);
  return [id, lock, planted, action.t, action.dur, action.startup ?? 0, action.startupDur ?? 0, direction?.x, direction?.z];
}

// Keep one action identity across replies: the native motion owner uses it to
// avoid restarting a rollout and to keep a hidden/cancelled rollout blocked.
export function unpackDualiesPose(character, row) {
  if (!Array.isArray(row) || !Number.isSafeInteger(row[0]) || row[0] < 0 ||
      !Number.isFinite(row[1]) || row[1] < 0 || typeof row[2] !== 'boolean') return undefined;
  const [id, lock, planted, t, dur, startup, startupDur, x, z] = row;
  if (id === 0 ? row.length !== 3
    : row.length !== 9 || !Number.isFinite(t) || t < 0 || !Number.isFinite(dur) || dur <= 0 ||
      !Number.isFinite(startup) || !Number.isFinite(startupDur) ||
      (x !== undefined || z !== undefined) && (!Number.isFinite(x) || !Number.isFinite(z))) return undefined;
  let view = decoded.get(character);
  if (!view) decoded.set(character, view = { dodge: null, direction: { x: 0, z: 0 }, lock: 0, planted: false });
  if (!id) view.dodge = null;
  else {
    if (view.dodge?.id !== id) view.dodge = { id };
    Object.assign(view.dodge, { t, dur, startup, startupDur });
    view.direction.x = x; view.direction.z = z;
  }
  view.lock = lock; view.planted = planted;
  return view;
}
