import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDetectors } from '../../../scripts/lib/bot-special-sim-detectors.mjs';

function makeMockG({ losVisible = true, groundY = 0, rayHitWall = false } = {}) {
  return {
    physics: {
      raycast: () => (rayHitWall ? { hit: true, distance: 0.7, normal: { x: 0, y: 0, z: -1 } } : { hit: false }),
      segment: () => ({ hit: false }),
      los: () => losVisible,
    },
    level: {
      groundHeight: () => groundY,
    },
    paint: {
      regionStats: () => ({}),
    },
  };
}

function makeActor(id = 1) {
  return {
    id,
    alive: true,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    aimPitch: 0,
    aimDir: { x: 0, y: 0, z: 1 },
    intent: { fire: false, sub: false },
    specialActive: { id: 'trizooka', phase: 'active' },
    weapon: { special: 'trizooka' },
    bot: { target: { alive: true, pos: { x: 0, y: 0, z: 12 } }, seeTimer: 1.0 },
  };
}

describe('bot-special-sim-detectors Mutation Self-Test', () => {
  it('1. catches obstructed wall shots and early wall impacts', () => {
    const G = makeMockG({ rayHitWall: true });
    const d = createDetectors(G);
    const a = makeActor();
    d.stepActorTick(a, 1 / 60, 1.0, { raycast: 1, segment: 0, los: 0, groundHeight: 0 });
    const proj = { owner: a, s3AllSpecial: true, pos: { x: 0, y: 1, z: 0 }, vel: { x: 0, y: 0, z: 20 } };
    d.onProjectilePush(proj);
    proj.pos = { x: 0, y: 1, z: 0.8 };
    d.onProjectileImpact(proj, { hit: true, normal: { x: 0, y: 0, z: -1 } });
    d.closeAll(1.1);
    assert.equal(d.episodes[0].obstructedShots, 1);
    assert.equal(d.episodes[0].earlyWallImpacts, 1);
  });

  it('2. catches water/fall deaths both via event and groundHeight -Infinity', () => {
    const G = makeMockG({ groundY: -Infinity });
    const d = createDetectors(G);
    const a = makeActor();
    a.specialActive = { id: 'ultraStamp', phase: 'active' };
    a.pos.y = -1.5;
    d.stepActorTick(a, 1 / 60, 1.0, { raycast: 0, segment: 0, los: 0, groundHeight: 0 });
    d.onActorSplatted(a, 'water', 1.05);
    d.closeAll(1.1);
    assert.ok(d.episodes[0].waterDeaths >= 2);
  });

  it('3. catches zero-output episodes, hung episodes (>16s), and inkjet return failures', () => {
    const G = makeMockG();
    const d = createDetectors(G);
    const a = makeActor();
    a.specialActive = { id: 'inkjet', phase: 'active' };
    d.stepActorTick(a, 1 / 60, 0.0, { raycast: 0, segment: 0, los: 0, groundHeight: 0 });
    // Move away and simulate superJump return failure when special ends
    a.pos.x = 12;
    a.specialActive = null;
    a.superJumpState = { active: true };
    // Fast-forward past 15s wait or close directly
    d.closeAll(15.5);
    assert.equal(d.episodes[0].zeroOutput, true);
    assert.equal(d.episodes[0].returnFailure, true);

    const a2 = makeActor(2);
    d.stepActorTick(a2, 1 / 60, 0.0, { raycast: 0, segment: 0, los: 0, groundHeight: 0 });
    d.stepActorTick(a2, 1 / 60, 16.5, { raycast: 0, segment: 0, los: 0, groundHeight: 0 });
    assert.equal(d.episodes[1].hung, true);
  });

  it('4. catches stalling and directional oscillation', () => {
    const G = makeMockG();
    const d = createDetectors(G);
    const a = makeActor();
    a.specialActive = { id: 'krakenRoyale', phase: 'active' };
    for (let i = 0; i < 60; i++) {
      d.stepActorTick(a, 1 / 60, i / 60, { raycast: 0, segment: 0, los: 0, groundHeight: 0 });
    }
    assert.ok(d.episodes[0].maxStallSec > 0.9);

    const a2 = makeActor(2);
    a2.specialActive = { id: 'krakenRoyale', phase: 'active' };
    for (let i = 0; i < 10; i++) {
      a2.pos.z = i % 2 === 0 ? 0 : 0.2;
      d.stepActorTick(a2, 1 / 60, i / 60, { raycast: 0, segment: 0, los: 0, groundHeight: 0 });
    }
    assert.ok(d.episodes[1].reversals >= 6);
  });

  it('5. catches NaN state and blind-tracking occluded targets', () => {
    const G = makeMockG({ losVisible: true });
    const d = createDetectors(G);
    const a = makeActor();
    a.specialActive = { id: 'killerWail', phase: 'active' };
    d.stepActorTick(a, 1 / 60, 0.1, { raycast: 0, segment: 0, los: 0, groundHeight: 0 });

    // Target moves behind wall (losVisible -> false) and shifts yaw by > 0.45 rad
    G.physics.los = () => false;
    a.bot.target.pos = { x: 10, y: 0, z: 10 }; // ~0.785 rad
    a.aimYaw = Math.atan2(10, 10);
    a.intent.fire = true;
    d.stepActorTick(a, 1 / 60, 0.2, { raycast: 0, segment: 0, los: 0, groundHeight: 0 });
    assert.equal(d.episodes[0].blindTrackViolations, 1);

    a.aimYaw = NaN;
    d.stepActorTick(a, 1 / 60, 0.3, { raycast: 0, segment: 0, los: 0, groundHeight: 0 });
    assert.equal(d.episodes[0].nanCount, 1);
  });

  it('6. accurately counts physics raycast/segment/los/groundHeight work', () => {
    const G = makeMockG();
    const d = createDetectors(G);
    G.physics.raycast();
    G.physics.raycast();
    G.physics.segment();
    G.level.groundHeight();
    const snap = d.snapshotWork();
    assert.equal(snap.raycast, 2);
    assert.equal(snap.segment, 1);
    assert.equal(snap.groundHeight, 1);
  });
});
