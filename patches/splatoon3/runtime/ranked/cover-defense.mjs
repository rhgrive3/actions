// Narrow recovery of #2095/#2100: use cover only after ranked steering
// has committed a native defensive duel. Turf War, objective carriers,
// charge weapons, open shots, refill and escape inputs keep main behavior.
// All target geometry comes from the bot's own confirmed sighting.
import { getActorMuzzlePos } from '../bot-cover-perception.mjs';
import { computeOccluderPeekEdges, scoreCoverSpot } from '../bot-cover-peek.mjs';
import { specialAllowsMain } from '../bot-special-movement.mjs';

const RANKED = new Set(['zones', 'tower', 'rainmaker', 'clams']);
const left = {}, right = {};
const body = { x: 0, y: 0, z: 0 };
const aim = { x: 0, y: 0, z: 0 };
const candidate = { x: 0, y: 0, z: 0 };
const opts = { brain: null, holdHighGround: true };
const finitePos = v => v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

function directSafeRoute(G, brain, actor, x, y, z) {
  const a = actor.pos;
  const distance = Math.hypot(x - a.x, z - a.z);
  if (!(distance > 0.2 && distance <= 2.2)) return false;
  const steps = Math.ceil(distance / 0.4);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const px = a.x + (x - a.x) * t, pz = a.z + (z - a.z) * t;
    const py = G.level.groundHeight(px, pz, a.y + 0.6);
    if (!Number.isFinite(py) || Math.abs(py - a.y) > 0.45
      || Math.abs(py - y) > 0.45 || (typeof brain._wet === 'function' && brain._wet(px, pz, py))) return false;
    body.x = px; body.y = py + 0.01; body.z = pz;
    if (!G.physics.bodyFits(body, 0.35, 0.32, 1.5, false, 0.01)) return false;
  }
  return true;
}

export function applyRankedCoverDefense(brain, G, engine, goal, nativeTail, { riding = false, refill = false, carrier = false, anchor = false } = {}) {
  // This is not an alternate objective planner. Never enter from native
  // Turf mode, offense/carry/collect/throw/ride, or a speculative tail.
  if (!RANKED.has(engine?.mode) || G?.match?.ranked !== engine || goal?.action !== 'defend'
    || riding || refill || carrier || anchor || brain?.mode !== 'fight') return false;
  const actor = brain.a, it = actor?.intent, wr = actor?.weaponRunner, move = nativeTail?.[1];
  if (!actor?.alive || !actor.grounded || actor.climbing || actor.superJumpState || actor.form === 'squid'
    || !it?.fire || it.special || it.sub || it.jump || it.squid || it.throw || brain._needJump
    || brain._bombAim || brain._releaseBomb || brain._footPaint || brain.noProg > 0.3
    || !wr || wr.aimingSub || wr.charging || wr.streaming || wr.rolling || wr.dodge
    || wr.catalogState?.pending || !specialAllowsMain(actor) || actor.specialActive
    || !(actor.ink >= 20) || !(actor.hp >= 55) || typeof move?.set !== 'function') return false;
  const w = actor.weapon;
  const family = w?.catalogRecord?.family || w?.family || w?.behaviorKind || w?.kind;
  // Do not touch charge/release, rolling, lobs, shield or dodge behaviors.
  if (family !== 'shooter') return false;
  const range = w?.range;
  const target = brain.lastSeenPos;
  // A remembered position is allowed, but a hidden enemy never authorizes
  // cover intervention. Check the existing perception gate and live eye LOS
  // to the remembered spot, without reading any target actor property.
  if (!brain.target || !brain.hasLastSeen || !(brain.seeTimer > 1 + 1e-9)
    || (typeof brain._targetHidden === 'function' && brain._targetHidden())
    || !finitePos(target) || !finitePos(actor.pos) || !Number.isFinite(range) || range <= 0) return false;
  const dx = target.x - actor.pos.x, dz = target.z - actor.pos.z;
  const distance = Math.hypot(dx, dz);
  if (distance < 5 || distance > range || Math.abs(target.y - actor.pos.y) > 0.85) return false;
  const physics = G.physics, level = G.level;
  if (typeof physics?.segment !== 'function' || typeof physics.los !== 'function'
    || typeof physics.bodyFits !== 'function' || typeof level?.groundHeight !== 'function'
    || !level.blocks) return false;
  // Let the native duel keep ownership unless its proposed movement is
  // physically obstructed. A blocked muzzle alone does not justify
  // overriding a usable strafe, a deliberate stationary shot or a retreat.
  const moveLen = Math.hypot(move.x, move.z);
  if (!(moveLen > 0.2)) return false;
  const probeX = actor.pos.x + move.x / moveLen * 0.65;
  const probeZ = actor.pos.z + move.z / moveLen * 0.65;
  const probeY = level.groundHeight(probeX, probeZ, actor.pos.y + 0.6);
  if (!Number.isFinite(probeY) || Math.abs(probeY - actor.pos.y) > 0.45
      || (typeof brain._wet === 'function' && brain._wet(probeX, probeZ, probeY))) return false;
  body.x = probeX; body.y = probeY + 0.01; body.z = probeZ;
  if (physics.bodyFits(body, 0.35, 0.32, 1.5, false, 0.01)) return false;
  const now = Number.isFinite(brain.t) ? brain.t : null;
  if (now !== null && brain._rankedCoverRetryTarget === brain.target && now < (brain._rankedCoverRetryAt || 0)) return false;
  // Use the same muzzle helper as the previously integrated cover version.
  aim.x = target.x; aim.y = target.y + (brain._lastSeenForm === 'squid' ? 0.30 : 0.85); aim.z = target.z;
  body.x = actor.pos.x; body.y = actor.pos.y + 1.25; body.z = actor.pos.z;
  if (!physics.los(body, aim)) return false;
  const muzzle = getActorMuzzlePos(actor, brain.aimYaw, w, undefined, undefined, G);
  const length = Math.hypot(aim.x - muzzle.x, aim.y - muzzle.y, aim.z - muzzle.z);
  if (!(length > 0.1)) return false;
  const hit = physics.segment(muzzle, aim, undefined, true);
  if (!hit?.hit || !(hit.dist < length - 0.08) || !Number.isInteger(hit.block) || hit.block < 0) return false;
  const block = level.blocks[hit.block];
  if (!block?.solid || block.grate || block.rail || block.tag === 'ranked-tower-pole'
    || !block.axes?.[0] || !block.axes?.[2] || !block.half || !block.center) return false;
  if (!computeOccluderPeekEdges(G, actor, target, hit.block, left, right)) return false;
  let best = -Infinity, bestX = 0, bestZ = 0;
  opts.brain = brain;
  try {
    for (const edge of [left, right]) {
      if (!edge.valid || Math.hypot(edge.x - actor.pos.x, edge.z - actor.pos.z) > 2.2) continue;
      const score = scoreCoverSpot(G, actor, target, edge.x, edge.y, edge.z, false, false, candidate, opts);
      if (!(score > best) || !directSafeRoute(G, brain, actor, candidate.x, candidate.y, candidate.z)) continue;
      best = score; bestX = candidate.x; bestZ = candidate.z;
    }
  } finally { opts.brain = null; }
  if (!Number.isFinite(best)) {
    if (now !== null) { brain._rankedCoverRetryTarget = brain.target; brain._rankedCoverRetryAt = now + 0.20; }
    return false;
  }
  const mx = bestX - actor.pos.x, mz = bestZ - actor.pos.z, d = Math.hypot(mx, mz);
  if (!(d > 0.2)) return false;
  // Exactly one ownership transfer for this committed native duel tick.
  // Preserve native fire, aim, charge, RNG and weapon stats.
  move.set(mx / d, 0, mz / d);
  nativeTail[5] = true;
  // Keep native fire: pellet spread and useful obstacle painting must not
  // be suppressed merely because one center ray hits geometry.
  return true;
}
