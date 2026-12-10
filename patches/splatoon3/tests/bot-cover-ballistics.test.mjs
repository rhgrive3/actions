import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveCombatBallistics,
  evaluateLobClearance,
  evaluateCoverBombTactic,
  applyAntiJitterDamping,
  computeRankedDuelMaxDist,
} from '../runtime/bot-cover-ballistics.mjs';

// Simple deterministic AABB wall helper for physics.los mocks
function makeWallPhysics(walls) {
  return {
    los(a, b) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      for (const w of walls) {
        let tmin = 0;
        let tmax = 1;
        const axes = [
          [a.x, dx, w.minX, w.maxX],
          [a.y, dy, w.minY, w.maxY],
          [a.z, dz, w.minZ, w.maxZ],
        ];
        let hit = true;
        for (const [o, d, lo, hi] of axes) {
          if (Math.abs(d) < 1e-9) {
            if (o < lo || o > hi) { hit = false; break; }
          } else {
            let t1 = (lo - o) / d;
            let t2 = (hi - o) / d;
            if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
            if (t1 > tmin) tmin = t1;
            if (t2 < tmax) tmax = t2;
            if (tmin > tmax) { hit = false; break; }
          }
        }
        if (hit && tmax >= 0 && tmin <= 1) return false;
      }
      return true;
    },
  };
}

test('deriveCombatBallistics extracts accurate physics across all weapon families and uses effectiveRange >= 11 for high ground', () => {
  const charger = {
    id: 'charger',
    catalogRecord: {
      family: 'charger',
      matchmakingRange: 26,
      parameters: { MoveParam: { DistanceFullCharge: 24.0 }, WeaponParam: { ChargeFrameFullCharge: 60 } },
    },
  };
  const splatling = {
    id: 'splatling',
    catalogRecord: {
      family: 'splatling',
      matchmakingRange: 21,
      parameters: { WeaponParam: { ChargeFrameSecond: 75 } },
    },
  };
  const slosher = {
    id: 'slosher',
    projSpeed: 18,
    grav: 28,
    catalogRecord: { family: 'slosher', matchmakingRange: 14.5 },
  };
  const blaster = {
    id: 'blaster',
    catalogRecord: {
      family: 'blaster',
      matchmakingRange: 13.3,
      parameters: { BlastParam: { DistanceDamage: [{ Damage: 700, Distance: 1.0 }, { Damage: 500, Distance: 3.385 }] } },
    },
  };
  const dynamo = {
    id: 's3-roller-heavy',
    catalogRecord: { family: 'roller', matchmakingRange: 18.5 },
  };
  const carbon = {
    id: 's3-roller-compact',
    catalogRecord: { family: 'roller', matchmakingRange: 9.5 },
  };
  const dualies = {
    id: 'dualies',
    catalogRecord: { family: 'dualies', matchmakingRange: 12.5 },
  };
  const shortShooter = {
    id: 's3-shooter-short',
    catalogRecord: { family: 'shooter', matchmakingRange: 8.2 },
  };
  const stringer = {
    id: 's3-stringer-normal',
    catalogRecord: { family: 'stringer', matchmakingRange: 25, parameters: { spl__WeaponStringerParam: { ChargeFrameMax: 66 } } },
  };

  const pCharger = deriveCombatBallistics(charger);
  assert.equal(pCharger.ballisticKind, 'hitscan');
  assert.equal(pCharger.isChargeWeapon, true);
  assert.equal(pCharger.isLobCapable, false);
  assert.equal(pCharger.effectiveRange, 26);
  assert.equal(pCharger.canHoldHighGround, true);
  // WeakMap caching returns identical reference
  assert.equal(deriveCombatBallistics(charger), pCharger);

  const pSplatling = deriveCombatBallistics(splatling);
  assert.equal(pSplatling.ballisticKind, 'direct');
  assert.equal(pSplatling.isChargeWeapon, true);
  assert.ok(pSplatling.chargeDurationSec >= 1.2);
  assert.equal(pSplatling.canHoldHighGround, true);

  const pSlosher = deriveCombatBallistics(slosher);
  assert.equal(pSlosher.ballisticKind, 'lob');
  assert.equal(pSlosher.isLobCapable, true);
  assert.equal(pSlosher.canHoldHighGround, true);

  const pBlaster = deriveCombatBallistics(blaster);
  assert.equal(pBlaster.ballisticKind, 'airburst');
  assert.equal(pBlaster.isLobCapable, true);
  assert.ok(Math.abs(pBlaster.blastRadius - 3.385) < 1e-6);

  const pDynamo = deriveCombatBallistics(dynamo);
  const pCarbon = deriveCombatBallistics(carbon);
  assert.equal(pDynamo.isLobCapable, true);
  assert.equal(pDynamo.canHoldHighGround, true, 'Dynamo (18.5m) must be allowed to hold high ground');
  assert.equal(pCarbon.canHoldHighGround, false, 'Carbon (9.5m) must not camp high ground');

  const pDualies = deriveCombatBallistics(dualies);
  assert.equal(pDualies.ballisticKind, 'direct');
  assert.equal(pDualies.isLobCapable, false);
  assert.equal(pDualies.canHoldHighGround, true);

  const pShortShooter = deriveCombatBallistics(shortShooter);
  assert.equal(pShortShooter.canHoldHighGround, false, 'Short shooter (8.2m) must not camp high ground');

  const pStringer = deriveCombatBallistics(stringer);
  assert.equal(pStringer.ballisticKind, 'lob');
  assert.equal(pStringer.isLobCapable, true);
  assert.equal(pStringer.canHoldHighGround, true);
});

test('evaluateLobClearance passes 0.75m parapet & 2.0m low-to-high ledge; rejects 2.7m/3.2m tall wall and 1.2m close wall slam', () => {
  const slosherWeapon = { id: 'slosher', projSpeed: 18, grav: 28, catalogRecord: { family: 'slosher', matchmakingRange: 14.5 } };
  const profile = deriveCombatBallistics(slosherWeapon);
  const actor = { slot: 0, pos: { x: 0, y: 0, z: 0 } };

  // 1. 0.75m parapet at z in [4.5, 5.5], target at z=9, y=0 -> PASS
  const gParapet = { physics: makeWallPhysics([{ minX: -3, maxX: 3, minY: 0, maxY: 0.75, minZ: 4.5, maxZ: 5.5 }]) };
  const resParapet = evaluateLobClearance(gParapet, actor, { x: 0, y: 0, z: 9 }, profile, { muzzleClear: false }, 0);
  assert.equal(resParapet.canLob, true, 'Slosher should clear 0.75m parapet');
  assert.ok(resParapet.lobPitch >= 0.32);

  // 2. 2.0m low-to-high ledge (front z=5.0, top y=2.0), target on ledge at z=8.0, y=2.0 -> PASS
  const gLedge = { physics: makeWallPhysics([{ minX: -3, maxX: 3, minY: 0, maxY: 2.0, minZ: 5.0, maxZ: 9.0 }]) };
  const resLedge = evaluateLobClearance(gLedge, actor, { x: 0, y: 2.0, z: 8.0 }, profile, { muzzleClear: false }, 4);
  assert.equal(resLedge.canLob, true, 'Slosher should clear 2.0m low-to-high ledge');

  // 3. 2.7m and 3.2m tall walls at z in [4.5, 5.5], target at z=9, y=0 -> REJECT
  for (const wallH of [2.7, 3.2]) {
    const gTall = { physics: makeWallPhysics([{ minX: -3, maxX: 3, minY: 0, maxY: wallH, minZ: 4.5, maxZ: 5.5 }]) };
    const resTall = evaluateLobClearance(gTall, actor, { x: 0, y: 0, z: 9 }, profile, { muzzleClear: false }, 8);
    assert.equal(resTall.canLob, false, `Slosher must reject ${wallH}m tall wall`);
  }

  // 4. Close 1.2m wall face (z in [1.2, 1.8], height 1.8m), target at z=8 -> REJECT (too close to climb)
  const gClose = { physics: makeWallPhysics([{ minX: -3, maxX: 3, minY: 0, maxY: 1.8, minZ: 1.2, maxZ: 1.8 }]) };
  const resClose = evaluateLobClearance(gClose, actor, { x: 0, y: 0, z: 8 }, profile, { muzzleClear: false }, 12);
  assert.equal(resClose.canLob, false, 'Slosher must reject close 1.2m wall face slam');

  // 5. 15Hz throttle cache reuse on non-stagger tick
  let losCalls = 0;
  const gCount = {
    physics: {
      los(a, b) { losCalls++; return gParapet.physics.los(a, b); },
    },
  };
  const snap = { muzzleClear: false };
  evaluateLobClearance(gCount, actor, { x: 0, y: 0, z: 9 }, profile, snap, 16);
  const callsAfterFirst = losCalls;
  assert.ok(callsAfterFirst > 0);
  const cached = evaluateLobClearance(gCount, actor, { x: 0, y: 0, z: 9 }, profile, snap, 17);
  assert.equal(losCalls, callsAfterFirst, 'Non-stagger tick must reuse 15Hz cached result with 0 raycasts');
  assert.equal(cached.canLob, true);
});

test('evaluateCoverBombTactic triggers at lastSeenAge=0.35s, clears cover with S3 physics, and rejects curling & 5.5m tall wall', () => {
  const makeActor = (sub = 'bomb') => ({
    alive: true,
    grounded: true,
    superJumpState: null,
    climbing: false,
    ink: 100,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 'shooter', sub },
    weaponRunner: { rolling: false, streaming: false, aimingSub: false, catalogState: {} },
  });

  // 1. Triggers at lastSeenAge=0.35s over 1.6m wall (z in [4.5, 5.5]), target at z=13 (S3 Splat Bomb band)
  const gLow = { physics: makeWallPhysics([{ minX: -3, maxX: 3, minY: 0, maxY: 1.6, minZ: 4.5, maxZ: 5.5 }]) };
  const actor1 = makeActor('bomb');
  const brain1 = { bombCd: 0, _bombAim: false, _releaseBomb: false, aimYaw: 0, aimPitch: 0 };
  const it1 = { fire: true, sub: false, special: false };
  const snap1 = { hidden: true, lastSeenAge: 0.35, lastSeenPos: { x: 0, y: 0, z: 10 } };
  const pitch1 = evaluateCoverBombTactic(brain1, gLow, actor1, snap1, it1, 1 / 60);
  assert.ok(Number.isFinite(pitch1), 'Should select cover bomb at lastSeenAge=0.35s');
  assert.equal(it1.sub, true);
  assert.equal(it1.fire, false);
  assert.equal(brain1._coverBomb?.phase, 'aim');
  assert.equal(brain1.bombCd, 0, 'Must not consume bombCd before aim converges and sub releases');
  // Hold while aimPitch has not converged yet
  actor1.weaponRunner.aimingSub = true;
  const pitchHold = evaluateCoverBombTactic(brain1, gLow, actor1, snap1, it1, 1 / 60);
  assert.equal(pitchHold, pitch1);
  assert.equal(it1.sub, true, 'Must keep holding sub until aimPitch converges');
  assert.equal(brain1.bombCd, 0);
  // Release once aimPitch converges to candidate pitch
  brain1.aimPitch = pitch1;
  const pitchRelease = evaluateCoverBombTactic(brain1, gLow, actor1, snap1, it1, 1 / 60);
  assert.equal(pitchRelease, pitch1);
  assert.equal(it1.sub, false, 'Must release sub once aim converges');
  assert.ok(brain1.bombCd > 0, 'Must set bombCd upon actual release');

  // 2. Rejects curling sub-weapon over cover
  const brain2 = { bombCd: 0, _bombAim: false, _releaseBomb: false };
  const it2 = { fire: false, sub: false, special: false };
  const pitchCurling = evaluateCoverBombTactic(brain2, gLow, makeActor('curling'), snap1, it2, 1 / 60);
  assert.equal(pitchCurling, null, 'Curling bomb must be rejected for over-cover lobs');
  assert.equal(it2.sub, false);

  // 3. Rejects 5.5m tall wall that blocks all S3 cover-bomb arcs at z=13
  const gTall = { physics: makeWallPhysics([{ minX: -3, maxX: 3, minY: 0, maxY: 5.5, minZ: 4.5, maxZ: 5.5 }]) };
  const brain3 = { bombCd: 0, _bombAim: false, _releaseBomb: false };
  const it3 = { fire: false, sub: false, special: false };
  const pitchTall = evaluateCoverBombTactic(brain3, gTall, makeActor('bomb'), snap1, it3, 1 / 60);
  assert.equal(pitchTall, null, 'Cover bomb must be rejected against 5.5m wall');
  assert.equal(it3.sub, false);
});

test('allint regression: isBombSegmentClear scratch survives integrated segment producers that write via point.copy/addScaledVector', () => {
  // The merged weapons-collision/native segment wrappers write hits through
  // out.point.copy(...).addScaledVector(...) and
  // out.normal.copy(...).multiplyScalar(...) (full Vector3 mutator surface).
  // The cover-bomb scratch must offer those methods or rankedUpdate throws
  // `out.point.copy is not a function` (ranked-nav-reachability E2E).
  const walls = [{ minX: -3, maxX: 3, minY: 0, maxY: 1.6, minZ: 4.5, maxZ: 5.5 }];
  const losFn = makeWallPhysics(walls).los;
  const segPhysics = {
    segment(a, b, out) {
      const o = out || { hit: false, dist: Infinity, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 } };
      const blocked = !losFn(a, b);
      o.hit = blocked;
      if (blocked) {
        o.dist = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 2;
        o.point.copy(a).addScaledVector({ x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, 0.5);
        o.normal.copy({ x: 0, y: 1, z: 0 }).multiplyScalar(1);
      }
      return o;
    },
  };
  const actor = {
    alive: true, grounded: true, superJumpState: null, climbing: false, ink: 100,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 'shooter', sub: 'bomb' },
    weaponRunner: { rolling: false, streaming: false, aimingSub: false, catalogState: {} },
  };
  const brain = { bombCd: 0, _bombAim: false, _releaseBomb: false, aimYaw: 0, aimPitch: 0 };
  const it = { fire: true, sub: false, special: false };
  const snap = { hidden: true, lastSeenAge: 0.35, lastSeenPos: { x: 0, y: 0, z: 10 } };
  const pitch = evaluateCoverBombTactic(brain, { physics: segPhysics }, actor, snap, it, 1 / 60);
  assert.ok(Number.isFinite(pitch), 'cover bomb must still trigger with integrated-style segment producer');
  assert.equal(it.sub, true);
});

test('applyAntiJitterDamping blocks rapid <0.70s 180-deg lateral reversals while preserving normal movement & cover transitions', () => {
  const brain = {};
  const snap = { hasTarget: true };
  const dt = 1 / 60;

  // Frame 1: establish right strafe (+1, 0)
  const mv = { x: 1, y: 0, z: 0 };
  assert.equal(applyAntiJitterDamping(brain, dt, mv, snap), false);
  assert.ok(mv.x > 0.9);

  // Frames 2..30 (0.48s < 0.70s): attempt hard 180° flip (-1, 0) -> must be damped back to +1
  let dampedCount = 0;
  for (let i = 0; i < 30; i++) {
    mv.x = -1; mv.z = 0;
    if (applyAntiJitterDamping(brain, dt, mv, snap)) dampedCount++;
    assert.ok(mv.x > 0.9, 'Rapid reversal inside 0.70s dwell must be suppressed');
  }
  assert.equal(dampedCount, 30);

  // Advance past 0.70s dwell -> reversal now allowed cleanly
  for (let i = 0; i < 20; i++) {
    mv.x = 1; mv.z = 0;
    applyAntiJitterDamping(brain, dt, mv, snap);
  }
  mv.x = -1; mv.z = 0;
  const dampedAfterDwell = applyAntiJitterDamping(brain, dt, mv, snap);
  assert.equal(dampedAfterDwell, false, 'Reversal after >=0.70s dwell must be allowed');

  // Intentional PEEK_OUT / HIDE transition bypasses dwell lock immediately
  brain._coverState = { justTransitioned: true };
  mv.x = 1; mv.z = 0;
  assert.equal(applyAntiJitterDamping(brain, dt, mv, snap), false);
  assert.equal(mv.x, 1, 'Intentional cover transition must not be damped');
});

test('computeRankedDuelMaxDist scales for visible muzzle-clear Charger with anchorHoldOnly and respects carry/throw/barrier & occlusion', () => {
  const chargerProfile = deriveCombatBallistics({
    id: 'charger',
    catalogRecord: { family: 'charger', matchmakingRange: 26 },
  });

  // Visible + muzzleClear at 20m in defend (baseDist=12) -> scaled up to 22m, anchorHoldOnly=true
  const res = computeRankedDuelMaxDist(12, chargerProfile, { visible: true, muzzleClear: true, dist: 20 }, 'defend');
  assert.ok(res.maxDist >= 20 && res.maxDist <= 22);
  assert.equal(res.anchorHoldOnly, true);

  // Inside baseDist (10m) -> anchorHoldOnly=false
  const resClose = computeRankedDuelMaxDist(12, chargerProfile, { visible: true, muzzleClear: true, dist: 10 }, 'defend');
  assert.equal(resClose.anchorHoldOnly, false);

  // Occluded (muzzleClear=false) -> falls back to baseDist
  const resOccluded = computeRankedDuelMaxDist(12, chargerProfile, { visible: true, muzzleClear: false, dist: 20 }, 'defend');
  assert.equal(resOccluded.maxDist, 12);
  assert.equal(resOccluded.anchorHoldOnly, false);

  // Objective-locked actions (carry, throw, barrier) -> always baseDist
  for (const act of ['carry', 'throw', 'barrier']) {
    const r = computeRankedDuelMaxDist(12, chargerProfile, { visible: true, muzzleClear: true, dist: 20 }, act);
    assert.equal(r.maxDist, 12, `action=${act} must keep baseDist`);
    assert.equal(r.anchorHoldOnly, false);
  }
  // Active objective actions (paint, ride, collect) -> scale range for visible muzzle-clear long-range duels without anchorHoldOnly freeze
  for (const act of ['paint', 'ride', 'collect']) {
    const r = computeRankedDuelMaxDist(12, chargerProfile, { visible: true, muzzleClear: true, dist: 20 }, act);
    assert.ok(r.maxDist >= 20 && r.maxDist <= 22, `action=${act} must preserve range scaling`);
    assert.equal(r.anchorHoldOnly, false, `action=${act} must not freeze movement with anchorHoldOnly`);
  }
});

test('cover bomb can land on flat floor without ignoring a tall intervening wall', () => {
  const actor={alive:true,grounded:true,ink:100,pos:{x:0,y:0,z:0},weapon:{sub:'bomb',subInkCost:70},weaponRunner:{}};
  const snap={hidden:true,lastSeenPos:{x:0,y:0,z:10},lastSeenAge:0.35};
  const run=height=>evaluateCoverBombTactic({bombCd:0},{physics:{los(a,b){
    if (a.y<=0 || b.y<=0) return false;
    if (Math.min(a.z,b.z)<=5 && Math.max(a.z,b.z)>=5 && Math.abs(b.z-a.z)>1e-9) {
      if (a.y+(b.y-a.y)*(5-a.z)/(b.z-a.z)<=height) return false;
    }
    return true;
  }}},actor,snap,{fire:false,sub:false},1/60);
  assert.ok(Number.isFinite(run(1)));
  assert.equal(run(3.2),null);
});
test('short weapon cannot enter long-range anchor mode using matchmaking range', () => {
  const r=computeRankedDuelMaxDist(12,{family:'brush',effectiveRange:18},{visible:true,muzzleClear:true,dist:12.5},'paint',12.5);
  assert.equal(r.maxDist,12);
  assert.equal(r.anchorHoldOnly,false);
});
