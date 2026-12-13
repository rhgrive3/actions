import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isTargetStrictlyHidden,
  getActorMuzzlePos,
  updatePerceptionSnapshot,
  buildTrackedGhost,
} from '../runtime/bot-cover-perception.mjs';

function makeActor({ pos = [0, 0, 0], aimYaw = 0, aimDir = [0, 0, 1], slot = 0, weapon = { id: 'shooter', family: 'shooter', range: 12 }, hand = 0, character = null } = {}) {
  return {
    alive: true,
    team: 0,
    slot,
    pos: { x: pos[0], y: pos[1], z: pos[2] },
    yaw: aimYaw,
    aimYaw,
    aimDir: aimDir ? { x: aimDir[0], y: aimDir[1], z: aimDir[2] } : null,
    weapon,
    weaponRunner: { hand },
    character,
  };
}

function makeTrappedTarget({ pos = [0, 0, 8], vel = [4, 0, -2], form = 'squid', hp = 50, trapped = false } = {}) {
  const reads = [];
  const rawPos = { x: pos[0], y: pos[1], z: pos[2] };
  const rawVel = { x: vel[0], y: vel[1], z: vel[2] };
  let rawForm = form;
  let rawHp = hp;
  const target = {
    alive: true,
    team: 1,
    setTrapped(flag) { trapped = flag; },
    setRawPos(x, y, z) { rawPos.x = x; rawPos.y = y; rawPos.z = z; },
    setRawVel(x, y, z) { rawVel.x = x; rawVel.y = y; rawVel.z = z; },
    setRawForm(f) { rawForm = f; },
    get reads() { return reads; },
    get pos() {
      if (trapped) {
        reads.push('pos');
        throw new Error('Blind target leak: read live target.pos while occluded');
      }
      return rawPos;
    },
    get vel() {
      if (trapped) {
        reads.push('vel');
        throw new Error('Blind target leak: read live target.vel while occluded');
      }
      return rawVel;
    },
    get form() {
      if (trapped) {
        reads.push('form');
        throw new Error('Blind target leak: read live target.form while occluded');
      }
      return rawForm;
    },
    get hp() {
      if (trapped) {
        reads.push('hp');
        throw new Error('Blind target leak: read live target.hp while occluded');
      }
      return rawHp;
    },
  };
  return target;
}

function makeClearG() {
  let segmentCalls = 0;
  return {
    get segmentCalls() { return segmentCalls; },
    physics: {
      segment(_a, _b, out) {
        segmentCalls++;
        out.hit = false;
        out.dist = Infinity;
        out.block = -1;
        out.normal.set(0, 0, 0);
        return out;
      },
    },
  };
}

test('isTargetStrictlyHidden preserves legacy fixtures (seeTimer=1 without hasLastSeen) and flags occluded sightings', () => {
  const enemy = { alive: true };
  // Legacy unit-test fixture: seeTimer = 1, hasLastSeen = undefined -> NOT strictly hidden
  assert.equal(isTargetStrictlyHidden({ target: enemy, seeTimer: 1 }), false);
  assert.equal(isTargetStrictlyHidden({ target: enemy, seeTimer: 1, hasLastSeen: false }), false);
  // Real perception sighting lost on latest tick: hasLastSeen = true, seeTimer <= 1 -> strictly hidden
  assert.equal(isTargetStrictlyHidden({ target: enemy, seeTimer: 1.0, hasLastSeen: true }), true);
  assert.equal(isTargetStrictlyHidden({ target: enemy, seeTimer: 0.8, hasLastSeen: true }), true);
  assert.equal(isTargetStrictlyHidden({ target: enemy, seeTimer: 0.0, hasLastSeen: true }), true);
  // Confirmed sighting: seeTimer = 1.2 -> NOT hidden
  assert.equal(isTargetStrictlyHidden({ target: enemy, seeTimer: 1.2, hasLastSeen: true }), false);
  // No target
  assert.equal(isTargetStrictlyHidden({ target: null, seeTimer: 0, hasLastSeen: true }), false);
  assert.equal(isTargetStrictlyHidden(null), false);
});

test('Anti-cheat throwing-getter trap: zero live target.{pos,vel,form,hp} reads when seeTimer <= 1 (0.8, 0.4, 0.0)', () => {
  const G = makeClearG();
  const actor = makeActor({ pos: [0, 0, 0] });

  // 1. After a prior sighting (hasLastSeen = true)
  const target = makeTrappedTarget({ pos: [2, 0, 8], vel: [3, 0, -1], form: 'kid', hp: 40, trapped: false });
  const brain = {
    a: actor,
    target,
    seeTimer: 1.2,
    hasLastSeen: true,
    lastSeenPos: { x: 2, y: 0, z: 8 },
    aimYaw: 0,
  };
  // Sighting tick (visible)
  const snap = updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
  assert.equal(snap.visible, true);
  assert.equal(snap.hidden, false);

  // Enemy ducks behind cover: move live pos/vel/form and arm throwing getters
  target.setRawPos(15, 3.5, -10);
  target.setRawVel(-6, 0, 5);
  target.setRawForm('squid');
  target.setTrapped(true);

  for (const st of [0.8, 0.4, 0.0]) {
    brain.seeTimer = st;
    assert.doesNotThrow(() => {
      updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
    }, `updatePerceptionSnapshot must not read live target at seeTimer=${st}`);
    assert.doesNotThrow(() => {
      const ghost = buildTrackedGhost(brain);
      assert.equal(ghost.pos.x, 2);
      assert.equal(ghost.pos.y, 0);
      assert.equal(ghost.pos.z, 8);
      assert.equal(ghost.form, 'kid');
      assert.equal(ghost.alive, true);
    }, `buildTrackedGhost must not read live target at seeTimer=${st}`);
  }
  assert.equal(target.reads.length, 0);

  // 2. Without prior sighting (hasLastSeen = false) and seeTimer <= 1 -> pos must be null, zero reads
  const freshTarget = makeTrappedTarget({ pos: [5, 2, 5], vel: [1, 0, 1], form: 'squid', hp: 100, trapped: true });
  const freshBrain = { a: actor, target: freshTarget, seeTimer: 0.8, hasLastSeen: false, aimYaw: 0 };
  for (const st of [0.8, 0.4, 0.0]) {
    freshBrain.seeTimer = st;
    assert.doesNotThrow(() => {
      const s = updatePerceptionSnapshot(freshBrain, G, actor, 1 / 60, actor.weapon);
      assert.equal(s.visible, false);
      assert.equal(s.pos, null);
      buildTrackedGhost(freshBrain);
    }, `unseen occluded target must never read live fields at seeTimer=${st}`);
  }
  assert.equal(freshTarget.reads.length, 0);

  // 3. Fallback path in buildTrackedGhost BEFORE updatePerceptionSnapshot is ever called
  const directBrain = {
    a: actor,
    target: freshTarget,
    seeTimer: 0.6,
    hasLastSeen: true,
    lastSeenPos: { x: 1, y: 0.5, z: 4 },
  };
  assert.doesNotThrow(() => {
    const g = buildTrackedGhost(directBrain);
    assert.deepEqual([g.pos.x, g.pos.y, g.pos.z], [1, 0.5, 4]);
    assert.deepEqual([g.vel.x, g.vel.y, g.vel.z], [0, 0, 0]);
  });
});

test('Inertial velocity decay exp(-age/0.30), zeroed > 0.45s, lastSeenPos/Form freeze, and reset on re-sighting', () => {
  const G = makeClearG();
  const actor = makeActor({ pos: [0, 0, 0] });
  const target = makeTrappedTarget({ pos: [3, 1, 7], vel: [6, 0, -3], form: 'kid', trapped: false });
  const brain = { a: actor, target, seeTimer: 1.2, hasLastSeen: true, lastSeenPos: { x: 3, y: 1, z: 7 }, aimYaw: 0 };

  let snap = updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
  assert.equal(snap.visible, true);
  assert.equal(snap.lastSeenAge, 0);
  assert.deepEqual([snap.vel.x, snap.vel.z], [6, -3]);
  assert.equal(snap.form, 'kid');

  // Occlude target and arm traps
  target.setRawPos(20, 4, 20);
  target.setRawVel(-9, 0, 9);
  target.setRawForm('squid');
  target.setTrapped(true);
  brain.seeTimer = 0.8;

  // Advance 0.15s -> exp(-0.15 / 0.30) = exp(-0.5)
  snap = updatePerceptionSnapshot(brain, G, actor, 0.15, actor.weapon);
  assert.equal(snap.visible, false);
  assert.equal(snap.hidden, true);
  assert.ok(Math.abs(snap.lastSeenAge - 0.15) < 1e-9);
  assert.deepEqual([snap.pos.x, snap.pos.y, snap.pos.z], [3, 1, 7]);
  assert.equal(snap.form, 'kid');
  const expectedDecay = Math.exp(-0.15 / 0.30);
  assert.ok(Math.abs(snap.vel.x - 6 * expectedDecay) < 1e-6);
  assert.ok(Math.abs(snap.vel.z - (-3) * expectedDecay) < 1e-6);

  // Advance another 0.35s (total age 0.50s > 0.45s) -> velocity must be strictly 0
  snap = updatePerceptionSnapshot(brain, G, actor, 0.35, actor.weapon);
  assert.ok(snap.lastSeenAge > 0.45);
  assert.deepEqual([snap.vel.x, snap.vel.y, snap.vel.z], [0, 0, 0]);
  assert.deepEqual([snap.pos.x, snap.pos.y, snap.pos.z], [3, 1, 7]);
  assert.equal(snap.form, 'kid');

  // Re-sight target -> age resets to 0, live pos/vel/form refreshed
  target.setTrapped(false);
  brain.seeTimer = 1.2;
  snap = updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
  assert.equal(snap.visible, true);
  assert.equal(snap.lastSeenAge, 0);
  assert.deepEqual([snap.pos.x, snap.pos.y, snap.pos.z], [20, 4, 20]);
  assert.deepEqual([snap.vel.x, snap.vel.z], [-9, 9]);
  assert.equal(snap.form, 'squid');
});

test('getActorMuzzlePos applies exact per-family offsets and Dualies ±0.18m hand offset', () => {
  const out = { x: 0, y: 0, z: 0 };
  const baseActor = (weapon) => makeActor({ pos: [0, 0, 0], aimYaw: 0, weapon });

  // Facing +Z (yaw = 0): fwd = (0,0,1), right = (-1,0,0)
  getActorMuzzlePos(baseActor({ family: 'splatling' }), 0, null, out);
  assert.ok(Math.abs(out.y - 0.79) < 1e-9);

  getActorMuzzlePos(baseActor({ family: 'slosher' }), 0, null, out);
  assert.ok(Math.abs(out.y - 0.87) < 1e-9);

  getActorMuzzlePos(baseActor({ family: 'shooter' }), 0, null, out);
  assert.ok(Math.abs(out.y - 0.92) < 1e-9);

  getActorMuzzlePos(baseActor({ family: 'charger' }), 0, null, out);
  assert.ok(Math.abs(out.y - 0.97) < 1e-9 && Math.abs(out.z - 0.55) < 1e-9);

  getActorMuzzlePos(baseActor({ family: 'roller' }), 0, null, out);
  assert.ok(Math.abs(out.y - 1.30) < 1e-9 && Math.abs(out.z - 0.60) < 1e-9);

  // Dualies hand 0 vs hand 1 -> ±0.18m lateral separation (0.36m apart)
  const d0 = { x: 0, y: 0, z: 0 };
  const d1 = { x: 0, y: 0, z: 0 };
  const dualActor = baseActor({ kind: 'dualies', family: 'dualies' });
  getActorMuzzlePos(dualActor, 0, null, d0, 0);
  getActorMuzzlePos(dualActor, 0, null, d1, 1);
  assert.ok(Math.abs(d0.y - 0.92) < 1e-9 && Math.abs(d1.y - 0.92) < 1e-9);
  assert.ok(Math.abs(Math.abs(d0.x) - 0.18) < 1e-9);
  assert.ok(Math.abs(d0.x + d1.x) < 1e-9, 'dualies hands must be symmetric around centerline');
  assert.ok(Math.abs(Math.abs(d0.x - d1.x) - 0.36) < 1e-9);

  // Prefers character.getMuzzle / getMuzzleHand when finite
  const charActor = makeActor({
    pos: [0, 0, 0],
    weapon: { family: 'dualies' },
    character: {
      getMuzzleHand(dst, hand) { dst.x = hand === 0 ? 1.5 : -1.5; dst.y = 2.0; dst.z = 3.0; },
    },
  });
  getActorMuzzlePos(charActor, 0, null, d0, 0);
  getActorMuzzlePos(charActor, 0, null, d1, 1);
  assert.deepEqual([d0.x, d0.y, d0.z], [1.5, 2.0, 3.0]);
  assert.deepEqual([d1.x, d1.y, d1.z], [-1.5, 2.0, 3.0]);
});

test('Muzzle-vs-eye occlusion, Dualies dual-hand corner clip, and aimRayClipsWall vertical wall detection', () => {
  // 1. Waist-high wall at z=2.0 (top y=1.10): eye(+1.30) is clear, shooter muzzle(+0.92) hits!
  const waistWallG = {
    physics: {
      segment(a, b, out) {
        const dz = b.z - a.z;
        if (Math.abs(dz) > 1e-6 && a.z < 2.0 && b.z > 2.0) {
          const t = (2.0 - a.z) / dz;
          const hitY = a.y + (b.y - a.y) * t;
          if (hitY <= 1.10) {
            out.hit = true;
            out.dist = Math.hypot((b.x - a.x) * t, (b.y - a.y) * t, (b.z - a.z) * t);
            out.block = 7;
            out.normal.set(0, 0, -1);
            return out;
          }
        }
        out.hit = false; out.dist = Infinity; out.block = -1; out.normal.set(0, 0, 0);
        return out;
      },
    },
  };
  const actor = makeActor({ pos: [0, 0, 0], aimYaw: 0, aimDir: [0, 0, 1], weapon: { family: 'shooter', range: 12 } });
  const target = makeTrappedTarget({ pos: [0, 0, 8], vel: [0, 0, 0], form: 'kid' });
  const brain = { a: actor, target, seeTimer: 1.2, hasLastSeen: true, aimYaw: 0 };

  const snap = updatePerceptionSnapshot(brain, waistWallG, actor, 1 / 60, actor.weapon);
  assert.equal(snap.visible, true);
  assert.equal(snap.muzzleClear, false, 'muzzle at +0.92m must detect waist-high wall at y<=1.10m');
  assert.equal(snap.occluderBlock, 7);
  assert.ok(snap.occluderDist < 2.5);
  assert.equal(snap.aimRayClipsWall, true, 'vertical wall (normal.y=0 < 0.68) within 3.5m must flag aimRayClipsWall');

  // 2. Flat floor hit (normal.y = 1.0 >= 0.68) must NOT trigger aimRayClipsWall
  const floorOnlyG = {
    physics: {
      segment(_a, _b, out) {
        out.hit = true; out.dist = 1.5; out.block = 3; out.normal.set(0, 1, 0);
        return out;
      },
    },
  };
  brain._perception._forceProbe = true;
  const floorSnap = updatePerceptionSnapshot(brain, floorOnlyG, actor, 1 / 60, actor.weapon);
  assert.equal(floorSnap.muzzleClear, false);
  assert.equal(floorSnap.aimRayClipsWall, false, 'walkable floor normal.y>=0.68 must not count as vertical wall clip');

  // 3. Dualies dual-hand corner clip: pillar blocks x >= +0.10 at z = 2.0 (right/left hand difference)
  const cornerWallG = {
    physics: {
      segment(a, b, out) {
        const dz = b.z - a.z;
        if (Math.abs(dz) > 1e-6 && a.z < 2.0 && b.z > 2.0) {
          const t = (2.0 - a.z) / dz;
          const hitX = a.x + (b.x - a.x) * t;
          if (hitX >= 0.10) {
            out.hit = true;
            out.dist = Math.hypot((b.x - a.x) * t, (b.y - a.y) * t, (b.z - a.z) * t);
            out.block = 12;
            out.normal.set(0, 0, -1);
            return out;
          }
        }
        out.hit = false; out.dist = Infinity; out.block = -1; out.normal.set(0, 0, 0);
        return out;
      },
    },
  };
  // The runner flips hand before each shot, so the snapshot checks the next hand (hand ^ 1).
  const dualActor = makeActor({ pos: [0, 0, 0], aimYaw: 0, aimDir: [0, 0, 1], weapon: { kind: 'dualies', family: 'dualies', range: 12 }, hand: 1 });
  const dualBrain = { a: dualActor, target, seeTimer: 1.2, hasLastSeen: true, aimYaw: 0 };

  // Last shot from hand 1 -> next is hand 0 (x = -0.18), clear of pillar at x >= +0.10
  let dSnap = updatePerceptionSnapshot(dualBrain, cornerWallG, dualActor, 1 / 60, dualActor.weapon);
  assert.equal(dSnap.handChecked, 0);
  assert.equal(dSnap.muzzleClear, true);

  // Last shot from hand 0 -> next is hand 1 (x = +0.18), which clips the corner pillar
  dualActor.weaponRunner.hand = 0;
  dSnap._forceProbe = true;
  dSnap = updatePerceptionSnapshot(dualBrain, cornerWallG, dualActor, 1 / 60, dualActor.weapon);
  assert.equal(dSnap.handChecked, 1);
  assert.equal(dSnap.muzzleClear, false);
  assert.equal(dSnap.occluderBlock, 12);
  assert.equal(dSnap.aimRayClipsWall, true);

  // 4. Divergent aimDir clipping side wall within 3.5m while direct muzzle->target ray is clear
  const sideWallG = {
    physics: {
      segment(a, b, out) {
        if (b.x > 1.0) {
          out.hit = true; out.dist = 1.8; out.block = 9; out.normal.set(-1, 0, 0);
          return out;
        }
        out.hit = false; out.dist = Infinity; out.block = -1; out.normal.set(0, 0, 0);
        return out;
      },
    },
  };
  const lagActor = makeActor({ pos: [0, 0, 0], aimYaw: 0, aimDir: [0.8, 0, 0.6], weapon: { family: 'shooter', range: 12 } });
  const lagBrain = { a: lagActor, target, seeTimer: 1.2, hasLastSeen: true, aimYaw: 0 };
  const lagSnap = updatePerceptionSnapshot(lagBrain, sideWallG, lagActor, 1 / 60, lagActor.weapon);
  assert.equal(lagSnap.muzzleClear, true, 'direct muzzle->target ray is clear');
  assert.equal(lagSnap.aimRayClipsWall, true, 'divergent actual aimDir hits side wall within 3.5m');
});

test('CPU throttling (15Hz normal, 30Hz PEEK_OUT, out-of-range skip) and snapshot object reuse', () => {
  const G = makeClearG();
  const actor = makeActor({ pos: [0, 0, 0], slot: 0, weapon: { family: 'shooter', range: 12 } });
  const target = makeTrappedTarget({ pos: [0, 0, 8], vel: [1, 0, 0], form: 'kid' });
  const brain = { a: actor, target, seeTimer: 1.2, hasLastSeen: true, aimYaw: 0 };

  const snap0 = updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
  const ghost0 = buildTrackedGhost(brain);
  const refLastSeenPos = snap0.lastSeenPos;
  const refLastSeenVel = snap0.lastSeenVel;
  const refVel = snap0.vel;
  const refNormal = snap0.occluderNormal;
  const refPos = snap0.pos;

  // Run 15 more ticks (16 total at 15Hz = 4 probes: ticks 0, 4, 8, 12)
  for (let i = 0; i < 15; i++) {
    const s = updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
    const g = buildTrackedGhost(brain);
    assert.strictEqual(s, snap0, 'brain._perception must be reused with zero allocation');
    assert.strictEqual(g, ghost0, 'brain._trackedGhost must be reused with zero allocation');
    assert.strictEqual(s.lastSeenPos, refLastSeenPos);
    assert.strictEqual(s.lastSeenVel, refLastSeenVel);
    assert.strictEqual(s.vel, refVel);
    assert.strictEqual(s.occluderNormal, refNormal);
    assert.strictEqual(s.pos, refPos);
  }
  assert.equal(G.segmentCalls, 4, '16 ticks at 15Hz must issue exactly 4 segment probes');

  // Switch to PEEK_OUT -> 30Hz (every 2 ticks): 8 more ticks = +4 probes
  brain._coverState = { state: 'PEEK_OUT' };
  const callsBeforePeek = G.segmentCalls;
  for (let i = 0; i < 8; i++) {
    updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
  }
  assert.equal(G.segmentCalls - callsBeforePeek, 4, '8 ticks in PEEK_OUT (30Hz) must issue exactly 4 segment probes');

  // Move target out of effRange * 1.35 (12 * 1.35 = 16.2m) -> 0 segment probes
  target.setRawPos(0, 0, 25);
  const callsBeforeFar = G.segmentCalls;
  for (let i = 0; i < 8; i++) {
    const s = updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
    assert.equal(s.muzzleClear, true);
  }
  assert.equal(G.segmentCalls, callsBeforeFar, 'out-of-range targets (>1.35x effRange) must incur 0 segment calls');
});
