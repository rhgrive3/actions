import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveCombatBallistics,
  evaluateLobClearance,
  evaluateCoverBombTactic,
  applyAntiJitterDamping,
  computeRankedDuelMaxDist,
  canCatalogLobAtPitch,
} from '../runtime/bot-cover-ballistics.mjs';
import { MAIN_WEAPON_CATALOG } from '../runtime/main-weapon-catalog-data.mjs';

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

test('evaluateCoverBombTactic triggers at lastSeenAge=0.35s, clears cover, and rejects curling & 3.2m tall wall', () => {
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

  // 1. Triggers at lastSeenAge=0.35s over 1.6m wall (z in [4.5, 5.5]), target at z=10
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

  // 3. Rejects 3.2m tall wall
  const gTall = { physics: makeWallPhysics([{ minX: -3, maxX: 3, minY: 0, maxY: 3.2, minZ: 4.5, maxZ: 5.5 }]) };
  const brain3 = { bombCd: 0, _bombAim: false, _releaseBomb: false };
  const it3 = { fire: false, sub: false, special: false };
  const pitchTall = evaluateCoverBombTactic(brain3, gTall, makeActor('bomb'), snap1, it3, 1 / 60);
  assert.equal(pitchTall, null, 'Cover bomb must be rejected against 3.2m wall');
  assert.equal(it3.sub, false);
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

  // Visible + muzzleClear at 20m in Zones (baseDist=12) -> scaled to ~26.52m, anchorHoldOnly=true
  const res = computeRankedDuelMaxDist(12, chargerProfile, { visible: true, muzzleClear: true, dist: 20 }, 'paint');
  assert.ok(res.maxDist >= 26 && res.maxDist <= 28);
  assert.equal(res.anchorHoldOnly, true);

  // Inside baseDist (10m) -> anchorHoldOnly=false
  const resClose = computeRankedDuelMaxDist(12, chargerProfile, { visible: true, muzzleClear: true, dist: 10 }, 'paint');
  assert.equal(resClose.anchorHoldOnly, false);

  // Occluded (muzzleClear=false) -> falls back to baseDist
  const resOccluded = computeRankedDuelMaxDist(12, chargerProfile, { visible: true, muzzleClear: false, dist: 20 }, 'paint');
  assert.equal(resOccluded.maxDist, 12);
  assert.equal(resOccluded.anchorHoldOnly, false);

  // Objective-locked actions (carry, throw, barrier) -> always baseDist
  for (const act of ['carry', 'throw', 'barrier']) {
    const r = computeRankedDuelMaxDist(12, chargerProfile, { visible: true, muzzleClear: true, dist: 20 }, act);
    assert.equal(r.maxDist, 12, `action=${act} must keep baseDist`);
    assert.equal(r.anchorHoldOnly, false);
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
  // A charger family profile whose real (matchmaking) range is 9m while effectiveRange says 18m
  // (review 4898067678): the realRange cap must keep it at baseDist.
  const snap={visible:true,muzzleClear:true,dist:12.5};
  const r=computeRankedDuelMaxDist(12,{family:'charger',effectiveRange:18,realRange:9},snap,'paint',12.5);
  assert.equal(r.maxDist,12);
  assert.equal(r.anchorHoldOnly,false);
  // Positive control: the same profile with an 18m real range does anchor at 12.5m.
  const long=computeRankedDuelMaxDist(12,{family:'charger',effectiveRange:18,realRange:18},snap,'paint',12.5);
  assert.ok(long.maxDist>12);
  assert.equal(long.anchorHoldOnly,true);
});

test('airburst cover probes project the admitted pitch without extending diagonal range', () => {
  const actor = { pos: { x: 0, y: 5, z: 0 } };
  const profile = { isLobCapable: true, ballisticKind: 'airburst', effectiveRange: 10, blastRadius: 2, muzzleY: 1 };
  const target = pitch => ({ x: 6, y: 6 + 10 * Math.tan(pitch) - 1.2, z: 8 });
  for (const pitch of [-.4, 0, .4]) {
    const probes = [];
    const G = { physics: { los: (_a, b) => { probes.push({ ...b }); return true; } } };
    const result = evaluateLobClearance(G, actor, target(pitch), profile, {}, 0, 0);
    assert.equal(result.canLob, true);
    const p = probes[0];
    assert.ok(Math.abs(Math.hypot(p.x, p.y - 6, p.z) - 10) < 1e-8);
    assert.ok(Math.abs(Math.atan2(p.y - 6, Math.hypot(p.x, p.z)) - result.lobPitch) < 1e-8);
    G.physics.los = () => false;
    assert.equal(evaluateLobClearance(G, actor, target(pitch), profile, {}, 0, 0).canLob, false);
  }
  assert.equal(evaluateLobClearance({}, actor, target(.65), profile, {}, 0, 0).canLob, false,
    'an elevated target outside the splash radius cannot be reached via phantom horizontal travel');
});

function catalogSlosher(sourceActor) {
  const recs = Array.isArray(MAIN_WEAPON_CATALOG.records) ? MAIN_WEAPON_CATALOG.records : Object.values(MAIN_WEAPON_CATALOG.records);
  const r = recs.find((x) => x.sourceActor === sourceActor);
  assert.ok(r, `catalog has ${sourceActor}`);
  return { id: r.id, catalogRecord: r, sourceMainActor: r.sourceActor };
}

test('Explosher blast radius is read from the nested sourced BlastParam.BlastParam and stays a lob', () => {
  const w = catalogSlosher('WeaponSlosherWashtub');
  assert.ok(Array.isArray(w.catalogRecord.parameters.BlastParam.BlastParam.DistanceDamage), 'sourced shape is nested');
  const pr = deriveCombatBallistics(w);
  assert.equal(pr.blastRadius, 2.87);
  assert.equal(pr.ballisticKind, 'lob', 'the blast does not turn the lobbed glob into a blaster airburst');
  assert.ok(pr.lobPhysics);
  // Top-level (blaster-shaped) DistanceDamage is still read.
  const blaster = deriveCombatBallistics({ id: 'b', catalogRecord: { family: 'blaster', matchmakingRange: 10,
    parameters: { BlastParam: { DistanceDamage: [{ Distance: 1.0 }, { Distance: 2.5 }] } } } });
  assert.equal(blaster.blastRadius, 2.5);
});

test('Bloblobber catalog lob follows its floor rebounds and long flights; other sloshers unchanged', () => {
  const G = { time: NaN, physics: { los: () => true } };
  const blob = deriveCombatBallistics(catalogSlosher('WeaponSlosherBathtub'));
  assert.equal(blob.lobPhysics.floorContacts, 3, 'two floor rebounds, third floor contact ends the bubble');
  assert.equal(blob.lobPhysics.bounceMaxUpSpeed, null, 'unit 0 bounce row has no BounceAfterMaxSpeed');
  assert.ok(blob.lobPhysics.maxFlightFrames > 72);
  // Flat floor, level throw: the first floor contact is ~12 m, so a 14-16 m
  // target is reached only by the rebound.
  for (const hd of [14, 16]) {
    assert.equal(canCatalogLobAtPitch(G, { pos: { x: 0, y: 0, z: 0 } }, { x: 0, y: 0, z: hd }, blob, 0), true,
      `level bubble reaches ${hd} m on its rebound`);
  }
  // High-ground steep throw whose flight to the target takes ~80 frames
  // (> the old fixed 72-frame cap) on a single arc.
  assert.equal(canCatalogLobAtPitch(G, { pos: { x: 0, y: 4, z: 0 } }, { x: 0, y: 0, z: 16 }, blob, 1.0), true);
  // A tall wall in front of the target still rejects the rebounding lob.
  const walled = { time: NaN, physics: makeWallPhysics([{ minX: -3, maxX: 3, minY: 0, maxY: 3.2, minZ: 13, maxZ: 13.5 }]) };
  assert.equal(canCatalogLobAtPitch(walled, { pos: { x: 0, y: 0, z: 0 } }, { x: 0, y: 0, z: 16 }, blob, 0), false);
  // Non-bubble sloshers keep the single-arc model (no rebound, 72-frame cap).
  const bucket = deriveCombatBallistics(catalogSlosher('WeaponSlosherStrong'));
  assert.equal(bucket.lobPhysics.floorContacts, 0);
  assert.equal(bucket.lobPhysics.maxFlightFrames, 72);
  assert.equal(canCatalogLobAtPitch(G, { pos: { x: 0, y: 0, z: 0 } }, { x: 0, y: 0, z: 16 }, bucket, 0), false);
});
