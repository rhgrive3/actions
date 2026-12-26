import { privateTrackingOpacity } from './private-tracking.mjs';
import { enemyRevealedOnMap, MAP_REVEAL_DAMAGE, revealDeadline } from './map-reveal.mjs';
export { MAP_REVEAL_DAMAGE };
// Separate public information rules: the map damage threshold is NOT the
// temporary, line-of-sight-gated world health indicator (Nintendo Ver.11).
export const ENEMY_HEALTH_SECONDS = 3;
export function revealedTo(actor, viewer, now = 0) {
  const team = viewer?.team;
  if (!actor?.alive || !Number.isInteger(team) || team < 0 || team > 1 ||
      actor.team === team || !Number.isFinite(now)) return false;
  const until = revealDeadline(actor, team);
  return Number.isFinite(until) && until > now;
}
export function mapActorVisible(actor, viewer, hpMax = 100, now = 0) {
  if (!actor?.alive || !viewer || !Number.isInteger(viewer.team)) return false;
  if (actor === viewer || actor.team === viewer.team) return true;
  return enemyRevealedOnMap(actor, hpMax, viewer, now);
}
// Presentation-only hit clock for the enemy health window (#716). It advances
// when accepted damage or applied remote HP falls, so enemy-ink recovery
// clamps and regen timers (actor.lastDamage) cannot keep a bar alive. Death
// clears the record, and the respawn HP is the new baseline. Unverified: whether
// S3 counts enemy-ink HP ticks as qualifying damage (ink ticks refresh here).
const hpObserved = new WeakMap();
const HEALTH_OBSERVER = Symbol.for('inkwave.s3.health-hit-observer.v1');
function recordHealthLoss(actor, before, now) {
  if (!actor?.alive || !Number.isFinite(now) || !Number.isFinite(before) ||
      !(actor.hp > 0 && actor.hp < before - 1e-6)) return;
  let seen = hpObserved.get(actor);
  if (!seen) { seen = {}; hpObserved.set(actor, seen); }
  seen.hp = actor.hp; seen.life = actor.netLife ?? 0; seen.at = now;
}
// Observe completed authoritative operations, not HUD-frame net HP deltas.
// Healing followed by a smaller hit between renders must still refresh the bar.
// Remote observations run after normal admission/replay; rejected packets and
// repeated samples cannot create a hit. No gameplay state is written here.
export function installHealthHitObserver({ Actor, NetMatch, G }) {
  if (!G) return;
  // Install independently: a constrained boot may provide Actor before NetMatch.
  if (Actor?.prototype && !Object.hasOwn(Actor.prototype, HEALTH_OBSERVER)) {
    Object.defineProperty(Actor.prototype, HEALTH_OBSERVER, { value: true });
    const damage = Actor.prototype.damage, reset = Actor.prototype.reset;
    Actor.prototype.damage = function (...args) {
      const before = this.hp, result = damage.apply(this, args);
      recordHealthLoss(this, before, G.time);
      return result;
    };
    Actor.prototype.reset = function (...args) {
      const result = reset.apply(this, args);
      hpObserved.delete(this);
      return result;
    };
  }
  if (NetMatch?.prototype?.applyRemote && !Object.hasOwn(NetMatch.prototype, HEALTH_OBSERVER)) {
    Object.defineProperty(NetMatch.prototype, HEALTH_OBSERVER, { value: true });
    const apply = NetMatch.prototype.applyRemote, respawn = NetMatch.prototype._remoteRespawn;
    NetMatch.prototype.applyRemote = function (actor, ...args) {
      const before = actor.hp, life = actor.netLife, result = apply.call(this, actor, ...args);
      if (actor.netLife !== life) hpObserved.delete(actor);
      else recordHealthLoss(actor, before, G.time);
      return result;
    };
    if (respawn) NetMatch.prototype._remoteRespawn = function (actor, ...args) {
      const result = respawn.call(this, actor, ...args);
      hpObserved.delete(actor);
      return result;
    };
  }

}

// Only accepted, still relevant damage. Read the event's clock, not a net
// HP delta at the render frame (healing can hide the damage in that delta).
export function workerHealthHitAt(actor, now) {
  const seen = hpObserved.get(actor);
  return actor.alive && seen?.life === (actor.netLife ?? 0) &&
    Number.isFinite(seen.at) && seen.at <= now && seen.at > now - ENEMY_HEALTH_SECONDS
    ? seen.at : null;
}
const replicatedHitAt = new WeakMap();
export function setWorkerHealthHitAt(actor, at, now) {
  if (now === undefined) { replicatedHitAt.delete(actor); return; }
  replicatedHitAt.set(actor, Number.isFinite(at) && at <= now ? at : -Infinity);
}

export function healthHitAge(actor, now = 0) {
  if (!actor?.alive) { hpObserved.delete(actor); return Infinity; }
  if (replicatedHitAt.has(actor)) return now - replicatedHitAt.get(actor);
  const seen = hpObserved.get(actor);
  if (!seen || seen.life !== (actor.netLife ?? 0)) {
    hpObserved.set(actor, { hp: actor.hp, life: actor.netLife ?? 0, at: -Infinity }); return Infinity;
  }
  if (actor.hp < seen.hp - 1e-6) seen.at = now;
  seen.hp = actor.hp;
  return now - seen.at;
}
function healthActorDecision(actor, viewer, hpMax, now, visible) {
  const age = healthHitAge(actor, now);
  if (!actor?.alive || actor === viewer || !(actor.hp > 0 && actor.hp < hpMax)) return false;
  if (actor.team === viewer.team) return true;
  if (!(age >= 0 && age < ENEMY_HEALTH_SECONDS)) return false;
  const hidden = actor.submerged || actor.climbing || actor.anim?.form === 'swim' || actor.anim?.form === 'climb';
  if (revealedTo(actor, viewer, now) || privateTrackingOpacity(actor, viewer, now) > 0) return true;
  if (hidden) return false;
  return visible == null ? null : !!visible;
}
export function healthActorVisible(actor, viewer, { hpMax = 100, now = 0, visible = false } = {}) {
  return healthActorDecision(actor, viewer, hpMax, now, visible) === true;
}
export function buildHealthMarkers(game, G, PLAYER, THREE) {
  const out = game._hudHealth || (game._hudHealth = []), viewer = game.match.local;
  // Keep scalar marker rows separate from the visible list: clipping or the
  // damage window may empty that list without discarding its reusable rows.
  const pool = game._hudHealthPool || (game._hudHealthPool = []);
  const head = game._healthHead || (game._healthHead = new THREE.Vector3());
  const body = game._healthBody || (game._healthBody = new THREE.Vector3());
  let n = 0;
  for (const actor of game.match.actors) {
    let visible = healthActorDecision(actor, viewer, PLAYER.hp, G.time, null);
    if (visible === false) continue;
    if (actor.character.getHeadPosition && actor.form !== 'squid') { actor.character.getHeadPosition(head); head.y += .25; }
    else { if (actor.visualPos) actor.visualPos(head); else head.copy(actor.pos); head.y += actor.form === 'squid' ? .8 : 1.7; }
    head.project(G.camera);
    if (!Number.isFinite(head.x) || !Number.isFinite(head.y) || !Number.isFinite(head.z) ||
        head.z < -1 || head.z > 1 || Math.abs(head.x) >= 1 || Math.abs(head.y) >= 1) continue;
    // An offscreen bar cannot contribute pixels. Observe damage above for
    // every actor, but only perform world occlusion for an on-screen candidate.
    // Reveals and allies keep their existing occlusion-independent behavior.
    if (visible === null) {
      body.copy(actor.pos); body.y += actor.form === 'squid' ? .3 : .9;
      visible = healthActorDecision(actor, viewer, PLAYER.hp, G.time, !!G.physics?.los?.(G.camera.position, body));
    }
    if (!visible) continue;
    const row = pool[n] || (pool[n] = {});
    out[n] = row;
    row.x = (head.x * .5 + .5) * innerWidth; row.y = (-head.y * .5 + .5) * innerHeight;
    row.hp = Math.max(0, Math.min(1, actor.hp / PLAYER.hp)); row.color = G.teamHex[actor.team]; n++;
  }
  out.length = n; return out;
}
// Cache the rendered values by DOM node, not by mutable marker row: the producer
// reuses its rows, and pooled bars may represent another actor on the next frame.
const healthBarPaint = new WeakMap();
export function updateHealthBars(hud, rows = []) {
  const bars = hud._healthBars || (hud._healthBars = []);
  for (let i = 0; i < Math.max(rows.length, bars.length); i++) {
    const row = rows[i]; let bar = bars[i];
    if (!row || !Number.isFinite(row.x) || !Number.isFinite(row.y) || !Number.isFinite(row.hp)) {
      if (bar && bar.hidden !== true) bar.hidden = true;
      continue;
    }
    if (!bar) {
      bar = document.createElement('span'); bar.className = 'iw-health';
      bar.setAttribute('aria-hidden', 'true');
      bar.appendChild(document.createElement('i')); hud.markerLayer.appendChild(bar); bars[i] = bar;
    }
    if (bar.hidden !== false) bar.hidden = false;
    let paint = healthBarPaint.get(bar);
    if (!paint) { paint = {}; healthBarPaint.set(bar, paint); }
    const position = `translate3d(${row.x.toFixed(1)}px,${row.y.toFixed(1)}px,0)`;
    const color = row.color || '#fff', fill = `scaleX(${Math.max(0, Math.min(1, row.hp))})`;
    if (paint.position !== position) { bar.style.transform = position; paint.position = position; }
    if (paint.color !== color) { bar.style.setProperty('--health-color', color); paint.color = color; }
    if (paint.fill !== fill) { bar.firstChild.style.transform = fill; paint.fill = fill; }
  }
}
