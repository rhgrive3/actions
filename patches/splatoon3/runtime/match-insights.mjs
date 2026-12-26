import { turfPoints } from './special-paint-rate.mjs';

// Detailed result statistics (2026-11-05). Counts what this client actually
// simulates; nothing here changes gameplay.
//
//  attacks  - main-weapon attacks: one per 'weapon:fire' (a Brella volley, a
//             Blaster shell, a Charger release, a Roller flick each count 1).
//             An accepted Splatana blade hit may admit its swing before the wave.
//  landed   - attacks that produced at least one accepted damaging hit on an
//             enemy player. Projectile hits are attributed to the exact shot
//             that pushed the projectile (serial tagged at Projectiles._push,
//             read while that projectile is stepped or bursts). Roller/Brush
//             rolling contact has no weapon:fire event and adds hits and damage,
//             not accuracy for an unrelated flick. Splatana blade and wave still
//             share an attack even if the blade hits first.
//  hits     - accepted damaging main-weapon hits on enemy players (one shell
//             hitting two players is 2 hits, 1 landed attack).
//  damage   - accepted damage dealt to enemy players by any source.
//  subs     - sub weapons thrown/placed ('bomb:throw' for native bomb records,
//             'all:sub' spawn for the other sub owners).
// Kills, assists, deaths, specials and turf stay on Actor.stats (their
// existing owners). Remote proxies are not measured here: their attacks are
// simulated on their owner's client, so their fields are reported as null.

const INSTALLED = Symbol.for('inkwave.match-insights.v1');
const splatanaSerials = new WeakMap();
let splatanaAttack = null;
let rollContactOwner = null;

// Scope only the actual contact call, never the actor's general rolling
// stance: a live flick projectile may hit while its owner is now rolling.
export function isRollerMatchContact(actor) {
  return actor != null && rollContactOwner === actor;
}

// The native Roller and ordinary catalog entries (including alternate kits)
// share the body-contact statistic. Other catalog hits remain ordinary hits.
export function isRollerContactWeapon(weapon) {
  return weapon?.kind === 'roller' || (weapon?.kind === 'catalog'
    && (weapon.behaviorKind === 'roller' || weapon.behaviorKind === 'brush'));
}

export function withRollerMatchContact(actor, callback) {
  const previous = rollContactOwner;
  rollContactOwner = actor;
  try { return callback(); } finally { rollContactOwner = previous; }
}

// This per-swing owner is shared only while dealing the blade hit or
// emitting the associated wave. Damage delivery is still owned by combat.
export function withSplatanaMatchAttack(attack, callback) {
  const previous = splatanaAttack;
  splatanaAttack = attack;
  try { return callback(); } finally { splatanaAttack = previous; }
}

function splatanaSerial(actor, admit = false) {
  if (!actor || !splatanaAttack || splatanaAttack.owner !== actor) return 0;
  const ledger = actor.s3Insights;
  const recorded = splatanaSerials.get(splatanaAttack);
  if (recorded && recorded.ledger === ledger) return recorded.serial;
  if (!admit) return 0;
  const serial = recordAttack(actor);
  if (serial) splatanaSerials.set(splatanaAttack, { ledger: actor.s3Insights, serial });
  return serial;
}

export function blankInsights() {
  return { attacks: 0, landed: 0, hits: 0, damage: 0, subs: 0, serial: 0, landedBits: null };
}
export function insightsOf(actor) {
  if (!actor || actor.remote) return null;
  return actor.s3Insights || (actor.s3Insights = blankInsights());
}
export function resetInsights(actors) {
  for (const a of actors || []) if (a) {
    delete a._workerResultInsights;
    a.s3Insights = a.remote ? null : blankInsights();
  }
}
export function recordAttack(actor) {
  const s = insightsOf(actor);
  if (!s) return 0;
  s.attacks++; s.serial++;
  return s.serial;
}
export function recordSub(actor) {
  const s = insightsOf(actor);
  if (s) s.subs++;
}
/** Accepted damage: 0 uses the legacy latest fallback; null is untracked body contact. */
export function recordHit(attacker, victim, damage, weaponId, serial = 0) {
  const s = insightsOf(attacker);
  if (!s || !victim || victim.team === attacker.team || !(damage > 0)) return false;
  s.damage += damage;
  if (weaponId !== attacker.weaponId) return true;
  s.hits++;
  if (serial === null) return true;
  const shot = serial > 0 ? serial : s.serial;
  if (Number.isSafeInteger(shot) && shot > 0 && shot <= s.serial) {
    // Slow projectiles may hit again after many newer attacks have landed.
    // Retain one bit per admitted attack for this match, not a rolling list.
    const byte = Math.floor((shot - 1) / 8), bit = 1 << ((shot - 1) % 8);
    let bits = s.landedBits;
    if (!bits || byte >= bits.length) {
      const next = new Uint8Array(Math.max(byte + 1, (bits?.length ?? 4) * 2));
      if (bits) next.set(bits);
      bits = s.landedBits = next;
    }
    if (!(bits[byte] & bit)) {
      bits[byte] |= bit;
      s.landed++;
    }
  }
  return true;
}

/** Plain row for the result screen. null fields: not measured on this client. */
export function summarizeInsights(actor) {
  const st = actor?.stats || {};
  const base = {
    splats: st.splats || 0, assists: st.assists || 0, deaths: st.deaths || 0,
    specials: st.specials || 0, turf: turfPoints(st.turf || 0),
  };
  const s = actor && !actor.remote ? actor._workerResultInsights ?? actor.s3Insights : null;
  if (!s) return { ...base, measured: false, attacks: null, landed: null, accuracy: null, hits: null, damage: null, subs: null };
  return {
    ...base, measured: true,
    attacks: s.attacks, landed: s.landed, hits: s.hits, damage: Math.round(s.damage), subs: s.subs,
    accuracy: s.attacks > 0 ? Math.min(1, s.landed / s.attacks) : null,
  };
}

// The authoritative Worker owns the bitset and projectile identities. Only
// five already-counted fields per actor cross the realm, once at judging.
export function snapshotMatchInsights(actors) {
  return actors.map(a => {
    const s = a && !a.remote ? a.s3Insights : null;
    return s ? [s.attacks, s.landed, s.hits, s.damage, s.subs] : null;
  });
}
export function applyMatchInsights(actors, rows) {
  if (!Array.isArray(rows) || rows.length !== actors.length) return;
  const valid = row => row === null || (Array.isArray(row) && row.length === 5 &&
    row.every(Number.isFinite) && row.every(n => n >= 0) &&
    [0, 1, 2, 4].every(i => Number.isSafeInteger(row[i])) && row[1] <= row[0]);
  if (!rows.every(valid)) return;
  actors.forEach((actor, i) => {
    const row = rows[i];
    if (actor.remote || row === null) return;
    const [attacks, landed, hits, damage, subs] = row;
    actor._workerResultInsights = { attacks, landed, hits, damage, subs };
  });
}

export function installMatchInsights({ Projectiles, Match, G, on }) {
  const P = Projectiles?.prototype;
  if (!P || Object.hasOwn(P, INSTALLED)) return;
  Object.defineProperty(P, INSTALLED, { value: true });
  let current = null;
  const replaying = () => G?.match?._workerAuthorityInsights && G.match._presentingWorkerReply;
  const push = P._push;
  if (typeof push === 'function') P._push = function (p, ...rest) {
    const result = push.call(this, p, ...rest);
    const o = p?.owner;
    // The wrapped enqueue completes the native weapon ID first. Both native
    // and catalog launches emit weapon:fire after queuing the full volley.
    if (p) p.s3ShotSerial = o && !p.ghost && !o.remote && !p.s3SpecialWeapon && p.wid === o.weaponId
      ? splatanaSerial(o) || (o.s3Insights?.serial ?? 0) + 1 : 0;
    return result;
  };
  for (const name of ['_step', '_blastBurst']) {
    const native = P[name];
    if (typeof native !== 'function') continue;
    P[name] = function (p, ...rest) {
      const previous = current; current = p;
      try { return native.call(this, p, ...rest); } finally { current = previous; }
    };
  }
  on('weapon:fire', e => { if (!replaying() && !splatanaSerial(e?.actor, true)) recordAttack(e?.actor); });
  on('bomb:throw', e => { if (!replaying()) recordSub(e?.actor); });
  on('all:sub', e => { if (!replaying() && e?.phase === 'spawn' && !e.replay) recordSub(e.actor); });
  on('hit', e => {
    if (replaying()) return;
    const a = e?.attacker;
    const bodyContact = isRollerMatchContact(a)
      || (e?.victim?.remote === true && e.resultRollContact === true && isRollerContactWeapon(a?.weapon));
    let serial = bodyContact ? null
      : current && !current.ghost && current.owner === a && current.s3ShotSerial > 0 ? current.s3ShotSerial : 0;
    const victim = e?.victim;
    if (serial === 0 && a && e.weaponId === a.weaponId && victim && victim.team !== a.team && e.damage > 0)
      serial = splatanaSerial(a, true);
    recordHit(a, victim, e?.damage, e?.weaponId, serial);
  });
  const setup = Match?.prototype?.setup;
  if (typeof setup === 'function') Match.prototype.setup = function (...args) {
    const result = setup.apply(this, args);
    resetInsights(this.actors);
    return result;
  };
}
