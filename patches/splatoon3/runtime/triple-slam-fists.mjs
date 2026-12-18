// Splatoon 3 Ver. 11.3.0 Triple Splashdown (ground activation): the two ink fists
// travel 6.54 source units, 30 degrees either side of the activation yaw, and
// travel for the extracted 15F BEFORE they begin their independent 60F rise.
// Inkipedia describes separate fist/player ascent and about 10F flat-ground
// descent. Community reference puts the flat-ground fist explosion at 87F.
// The exact 12F descent/engine event gap is unextracted, so 87F remains a
// bounded flat-ground calibration, not an official time constant.
//
// Sources: Splatoon Wiki "Triple Splashdown" (v11.3.0: fist distance 6.54,
// 220-damage radius 6.4, 60-damage radius 9.6, 0.25 s fist delay; ink-splatter
// radius 10 from v9.3.0) and Nintendo's 11.3.0 notes (fist travel +9%, reduced
// 100+ overlap area). Leanny's 11.3.0 WeaponSpPogo extraction confirms the
// 15F travel, 6.54 distance, 100 HP and 60F rise; 87F is the community total.
//
// Unverified and therefore not claimed: fist mesh/texture, the fists rising over slopes and short walls
// (LOS-blocking is an approximation), fist SFX/VFX, and remote presentation.
// Super Jump Slam never reaches _startSpecial, so it stays a single explosion.

import { gearCurve } from './gear.mjs';

const INSTALL = Symbol.for('inkwave.s3.triple-slam-fists');
const FIST_DEFENSE_INSTALL = Symbol.for('inkwave.s3.triple-slam-fists.defense');
export const FIST_HP = 100;
export const FIST_PROTECTED_AFTER_TRAVEL = 55 / 60;
const DEG = Math.PI / 180;
export const FIST_TRAVEL = 15 / 60; // Pogo BulletParam.MoveFrame, extracted
// Source-guided independent timeline: move for 15F, rise for 60F, then fall.
// The captured flat-ground 87F impact leaves ~12F for descent and event order.
// Its exact slope/height dependent fall law remains unknown, and this clock
// must NEVER wait for the human player's unrelated ground collision callback.
export const FIST_FLAT_RISE = 60 / 60;
export const FIST_FLAT_IMPACT = 87 / 60; // independent community flat-ground clock
export const FIST_ORPHAN_DEADLINE = FIST_FLAT_IMPACT; // death does not cancel fists
export const FIST_SOURCE_DISTANCE = 6.54;
export const FIST_SOURCE_ANGLE = 30 * DEG;
export const FIST_NEAR_RADIUS = 6.4;
export const FIST_FAR_RADIUS = 9.6;
export const FIST_PAINT_RADIUS = 10;
export const FIST_MOVE_COLLISION_HEIGHTS = Object.freeze([2.0, 1.5, 1.0, 0.5]); // WeaponSpPogo BulletParam.MoveCollisionHeight
export const FIST_PLANE_DAMAGE_MIN = -4.5; // WeaponSpPogo BlastParamNormal.PlaneDamage[0].Distance
export const FIST_PLANE_DAMAGE_MAX = 6.4;  // WeaponSpPogo BlastParamNormal.PlaneDamage[1].Distance
// Remote paint admission accepts radius <= 3.744 (network-replication PAINT_RADIUS_MAX, #522), so a
// 10-radius fist splat cannot be replicated as one row. It is emitted as a hex cluster of stamps at
// this radius instead. Each stamp is an ordinary paint row that every peer admits, so sender and
// receiver replay the same stamps. The cluster approximates the single 10-radius footprint; it is
// not the same shape (tests/issue-912-fist-paint-replication.test.mjs measures the area and coverage).
export const FIST_STAMP_RADIUS = 3.74;
// Hex spacing and stamp-centre inset were tuned on the logic footprint (not the game): 19 stamps per
// fist give ~1.12x the single 10-radius claimed area with ~95% of its cells covered.
const FIST_STAMP_SPACING = 1.0 * FIST_STAMP_RADIUS;
const FIST_STAMP_INSET = 1.5;
// Wire rows keep centre/radius to 2 dp and seed to 3 dp (netmatch recSplat). Quantising here means
// the sender's CPU turf uses the same values the receiver reconstructs.
const q2 = x => Math.round(x * 100) / 100;
const q3 = x => Math.round(x * 1000) / 1000;

const finite = x => typeof x === 'number' && Number.isFinite(x);

export function tripleSlamFistStamps(radius) {
  if (!finite(radius) || radius <= 0) return [];
  const s = FIST_STAMP_SPACING, dz = s * Math.sqrt(3) / 2;
  const rows = Math.ceil(radius / dz), cols = Math.ceil(radius / s);
  const stamps = [];
  for (let j = -rows; j <= rows; j++) {
    const z = j * dz, shift = (j & 1) ? s / 2 : 0;
    for (let i = -cols; i <= cols; i++) {
      const x = i * s + shift;
      if (Math.hypot(x, z) <= radius - FIST_STAMP_INSET) stamps.push({ dx: x, dz: z });
    }
  }
  return stamps;
}

export function tripleSlamFistCenters(origin, yaw, scale = 1) {
  if (!origin || ![origin.x, origin.y, origin.z, yaw, scale].every(finite) || scale <= 0)
    return [];
  const distance = FIST_SOURCE_DISTANCE * scale;
  return [-FIST_SOURCE_ANGLE, FIST_SOURCE_ANGLE].map(offset => {
    const angle = yaw + offset;
    return { x: origin.x + Math.sin(angle) * distance,
      y: origin.y, z: origin.z + Math.cos(angle) * distance };
  });
}

export function tripleSlamFistDamage(distance, scale = 1) {
  if (!finite(distance) || distance < 0 || !finite(scale) || scale <= 0) return 0;
  const near = FIST_NEAR_RADIUS * scale, far = FIST_FAR_RADIUS * scale;
  if (distance > far) return 0;
  if (distance <= near) return 220;
  // Nintendo 7.2.0 explicitly describes a 60-damage explosion region; the
  // verification wiki and 11.3.0 Pogo distance entries agree on two bands.
  // Interpolating here invented a lethal 100+ band outside the near radius.
  return 60;
}

function blast(actor, record, G, THREE) {
  if (!G?.projectiles?.applyHit || actor.remote || !record?.centers?.length) return;
  const ap = actor.s3?.abilityPoints?.specialPower || 0;
  const spuScale = gearCurve(ap, 1, 1.05, 1.1);
  const paintRadius = gearCurve(ap, FIST_PAINT_RADIUS, 11, 12) * record.scale;
  const damageScale = record.scale * spuScale;
  const v = new THREE.Vector3(), from = new THREE.Vector3(), stampAt = new THREE.Vector3();
  for (const center of record.centers) {
    const top = Number.isFinite(G.level?.groundHeight?.(center.x, center.z, center.y + 8))
      ? G.level.groundHeight(center.x, center.z, center.y + 8) : center.y;
    const pos = v.set(center.x, top + .12, center.z);
    // WeaponSpPogo BulletParam.MoveCollisionHeight = [2.0, 1.5, 1.0, 0.5]:
    // fists step over low walls/curbs up to 2.0 source units high, while taller walls block them.
    if (G.physics?.los) {
      let clear = false;
      const probe = new THREE.Vector3();
      for (const h of FIST_MOVE_COLLISION_HEIGHTS) {
        const yOff = h * record.scale;
        from.set(record.origin.x, record.origin.y + yOff, record.origin.z);
        probe.set(center.x, top + yOff, center.z);
        if (G.physics.los(from, probe)) { clear = true; break; }
      }
      if (!clear) continue;
    }
    if (G.paint?.splat) {
      // Same ownership split as the player's impact: painted area is personal
      // turf and never refills the special gauge. Each stamp is an admissible
      // remote row (radius <= FIST_STAMP_RADIUS); the cluster replaces one 10-radius splat.
      let area = 0;
      for (const stamp of tripleSlamFistStamps(paintRadius)) {
        const sx = q2(center.x + stamp.dx), sz = q2(center.z + stamp.dz);
        // Splitting a single impact changes only horizontal stamp placement.
        // Re-projecting each offset onto groundHeight would lift ink onto an
        // unrelated upper shelf (or lower it off a cliff), bypassing the old
        // splat's surface-side/height rejection. Keep the admitted fist plane.
        const at = stampAt.set(sx, q2(pos.y), sz);
        // A split centre must not cross solid cover and paint its back face.
        // The original single centre stayed on the admitted side of that wall.
        if (G.physics?.los && !G.physics.los(pos, at)) continue;
        const got = G.paint.splat(at, FIST_STAMP_RADIUS, actor.team,
          { seed: q3(Math.random()), claimOwner: actor, claimMode: 'no-special' });
        if (Number.isFinite(got) && got > 0) area += got;
      }
      if (area > 0) actor.addTurfNoSpecial?.(area);
    }
    for (const victim of G.actors || []) {
      if (!victim.alive || victim.team === actor.team || victim === actor) continue;
      const dy = victim.pos.y + .8 - pos.y;
      if (dy < FIST_PLANE_DAMAGE_MIN * damageScale || dy > FIST_PLANE_DAMAGE_MAX * damageScale) continue;
      const dist = Math.hypot(victim.pos.x - pos.x, dy, victim.pos.z - pos.z);
      const damage = tripleSlamFistDamage(dist, damageScale);
      if (!(damage > 0)) continue;
      const target = new THREE.Vector3(victim.pos.x, victim.pos.y + .8, victim.pos.z);
      if (G.physics?.los && !G.physics.los(pos, target)) continue;
      // Separate calls on purpose: overlapping explosions stack, and the
      // player's own blast is not deduplicated against these.
      G.projectiles.applyHit(actor, victim, damage, 'slam');
    }
    // Local presentation only. The special:slam event is deliberately not
    // emitted: the boss listener would apply its own 180/55 splash per fist.
    G.fx?.explosion?.(pos, actor.color, FIST_FAR_RADIUS * damageScale);
  }
}

function detachLegacyFists(fists, G) {
  const list = G?.projectiles?._catalogueFists;
  if (!Array.isArray(list) || !Array.isArray(fists) || !fists.length) return;
  for (let i = list.length - 1; i >= 0; i--) {
    if (fists.includes(list[i])) list.splice(i, 1);
  }
}

function updateLegacyFistPose(f) {
  const elapsed = f.age - FIST_TRAVEL;
  if (elapsed < 0) {
    const t = Math.min(1, Math.max(0, f.age / FIST_TRAVEL));
    f.pos.set(
      f.start.x + (f.target.x - f.start.x) * t,
      f.start.y + (f.target.y - f.start.y) * t,
      f.start.z + (f.target.z - f.start.z) * t,
    );
  } else {
    const y = elapsed < FIST_FLAT_RISE
      ? 6.5 * Math.sin(Math.min(1, elapsed) * Math.PI / 2)
      : Math.max(0, 6.5 - 39 * (elapsed - FIST_FLAT_RISE));
    f.pos.set(f.target.x, f.target.y + y + 1, f.target.z);
  }
}

function spawnLegacyFists(actor, origin, centers, yaw, scale, G, THREE) {
  const fists = centers.map((center, index) => {
    const top = Number.isFinite(G.level?.groundHeight?.(center.x, center.z, center.y + 8))
      ? G.level.groundHeight(center.x, center.z, center.y + 8) : center.y;
    const start = new THREE.Vector3(origin.x, origin.y + 1, origin.z);
    const target = new THREE.Vector3(center.x, top, center.z);
    const pos = new THREE.Vector3(start.x, start.y, start.z);
    return {
      owner: actor, index, yaw, origin: { ...origin }, start, target, pos, center,
      age: 0, hp: FIST_HP, dead: false, ghost: false, legacySlam: true, scale,
    };
  });
  if (G?.projectiles) {
    const list = (G.projectiles._catalogueFists ||= []);
    for (const f of fists) list.push(f);
  }
  return fists;
}

function hitLegacyFist(f, shooter, damage) {
  if (f.dead || f.age - FIST_TRAVEL >= FIST_PROTECTED_AFTER_TRAVEL ||
      shooter?.team === f.owner?.team || !finite(damage) || damage <= 0) return false;
  const amount = damage * (shooter?.s3?.modifiers?.objectShredder ? 1.1 : 1);
  f.hp -= amount;
  if (f.hp <= 0) f.dead = true;
  return true;
}

function ensureLegacyFistDefense(Projectiles, G) {
  // If catalogue.mjs already installed kitDefenseCandidate on Projectiles.prototype,
  // it already covers every object in _catalogueFists (including legacySlam fists).
  // Install a fallback wrapper only when Projectiles.prototype lacks the catalogue hook
  // (e.g. isolated unit tests that only call installTripleSlamFists).
  const target = Projectiles?.prototype || G?.projectiles;
  if (!target || target[FIST_DEFENSE_INSTALL]) return;
  const catalogueSym = Symbol.for('inkwave.catalogue.splashdown');
  if (Projectiles?.prototype?.[catalogueSym]) return;
  Object.defineProperty(target, FIST_DEFENSE_INSTALL, { value: true });
  const prev = target.kitDefenseCandidate;
  target.kitDefenseCandidate = function (p) {
    let best = typeof prev === 'function' ? prev.call(this, p) : undefined;
    if (Projectiles?.prototype?.[catalogueSym]) return best;
    if (!p?.owner || p.ghost || !p.prev || !p.pos || !this._catalogueFists?.length) return best;
    const dx = p.pos.x - p.prev.x, dy = p.pos.y - p.prev.y, dz = p.pos.z - p.prev.z;
    const length = Math.hypot(dx, dy, dz);
    if (!(length > 0)) return best;
    const ux = dx / length, uy = dy / length, uz = dz / length;
    for (const f of this._catalogueFists) {
      if (!f.legacySlam || f.dead || f.hp <= 0 || f.owner?.team === p.team || f.age - FIST_TRAVEL >= FIST_PROTECTED_AFTER_TRAVEL) continue;
      const tox = f.pos.x - p.prev.x, toy = f.pos.y - p.prev.y, toz = f.pos.z - p.prev.z;
      const at = Math.max(0, Math.min(length, tox * ux + toy * uy + toz * uz));
      const px = p.prev.x + ux * at, py = p.prev.y + uy * at, pz = p.prev.z + uz * at;
      if (Math.hypot(px - f.pos.x, py - f.pos.y, pz - f.pos.z) > 1 + (p.size || 0) || (best && best.distance <= at)) continue;
      best = { damageTarget: f, distance: at, point: { x: px, y: py, z: pz }, onHit: () => hitLegacyFist(f, p.owner, p.damage || 0) };
    }
    return best;
  };
}

export function tickTripleSlamFists(actor, dt, G, THREE) {
  const state = actor?._s3TripleSlamFists;
  if (!state || actor.remote || !finite(dt) || !(dt > 0)) return false;
  // Independent of the player's ground contact, death and whether the body
  // remains airborne. A later grounded body cannot indefinitely postpone fists.
  // This scalar 87F clock is a flat-terrain calibrated approximation: Nintendo's
  // elevation-adaptive fist path/LOS still needs an extracted controller or capture.
  state.age = (state.age || 0) + dt;
  if (Array.isArray(state.fists)) {
    let aliveCount = 0;
    for (const f of state.fists) {
      if (f.dead || f.hp <= 0) {
        f.dead = true;
        detachLegacyFists([f], G);
        continue;
      }
      f.age = state.age;
      updateLegacyFistPose(f);
      aliveCount++;
    }
    if (aliveCount === 0) {
      detachLegacyFists(state.fists, G);
      actor._s3TripleSlamFists = null;
      return false;
    }
  }
  if (state.age + 1e-10 < FIST_FLAT_IMPACT) return false;
  actor._s3TripleSlamFists = null;
  if (Array.isArray(state.fists)) {
    const surviving = state.fists.filter(f => !f.dead && f.hp > 0);
    detachLegacyFists(state.fists, G);
    if (!surviving.length) return false;
    blast(actor, { ...state, centers: surviving.map(f => f.center) }, G, THREE);
    return true;
  }
  blast(actor, state, G, THREE);
  return true;
}

export function installTripleSlamFists({ Actor, Projectiles, G, THREE }, profile) {
  if (!Actor || !G || !THREE || Actor.prototype[INSTALL]) return;
  Object.defineProperty(Actor.prototype, INSTALL, { value: true });
  ensureLegacyFistDefense(Projectiles, G);
  const scale = profile?.weaponsFidelityCompletion?.worldUnitsPerSourceUnit;
  const worldScale = finite(scale) && scale > 0 ? scale : 1;
  const start = Actor.prototype._startSpecial,
    update = Actor.prototype.update, reset = Actor.prototype.reset;

  Actor.prototype._startSpecial = function (...args) {
    const admitted = this.alive && !this.remote && !this.superJumpState && this.weapon?.special === 'slam';
    const origin = admitted ? { x: this.pos.x, y: this.pos.y, z: this.pos.z } : null;
    const yaw = this.yaw;
    const result = start.apply(this, args);
    if (admitted && this.specialActive?.id === 'slam') {
      ensureLegacyFistDefense(Projectiles, G);
      const centers = tripleSlamFistCenters(origin, yaw, worldScale);
      const fists = spawnLegacyFists(this, origin, centers, yaw, worldScale, G, THREE);
      this._s3TripleSlamFists = { origin, centers, fists, age: 0, scale: worldScale };
    }
    return result;
  };
  // Fists are scheduled at activation, not in _slamImpact. The fixed-step
  // wrapper advances both independent owners with the existing Actor clock.
  Actor.prototype.update = function (dt, ...args) {
    tickTripleSlamFists(this, dt, G, THREE);
    return update.call(this, dt, ...args);
  };
  if (typeof reset === 'function') Actor.prototype.reset = function (...args) {
    if (this._s3TripleSlamFists?.fists) detachLegacyFists(this._s3TripleSlamFists.fists, G);
    this._s3TripleSlamFists = null;
    return reset.apply(this, args);
  };
  if (Projectiles?.prototype && typeof Projectiles.prototype.clear === 'function') {
    const prevClear = Projectiles.prototype.clear;
    Projectiles.prototype.clear = function (...args) {
      if (Array.isArray(this._catalogueFists)) {
        for (let i = this._catalogueFists.length - 1; i >= 0; i--) {
          if (this._catalogueFists[i]?.legacySlam) this._catalogueFists.splice(i, 1);
        }
      }
      for (const a of G.actors || []) {
        if (a?._s3TripleSlamFists) a._s3TripleSlamFists = null;
      }
      return prevClear.apply(this, args);
    };
  }
}
