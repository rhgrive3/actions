import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  botCoverPostCombat,
  botCoverRankedDuelParams,
  botCoverTailFireGuard,
  botCoverResetSteerState,
} from '../runtime/bot-cover-combat.mjs';
import { evaluateCoverPeek } from '../runtime/bot-cover-peek.mjs';
import { evaluateElevationPosture, selectTacticalRetreatGoal } from '../runtime/bot-cover-terrain.mjs';
import { deriveCombatBallistics, applyAntiJitterDamping, evaluateLobClearance } from '../runtime/bot-cover-ballistics.mjs';

function makeVec(x = 0, y = 0, z = 0) {
  return {
    x,
    y,
    z,
    set(nx, ny, nz) {
      this.x = nx;
      this.y = ny;
      this.z = nz;
      return this;
    },
  };
}

test('R4-1: botCoverPostCombat preserves real Brella canopy schema, close visible melee, and does not pollute snap.muzzleClear', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      segment: (_a, _b, out) => {
        out.hit = true;
        out.dist = 1.5;
        out.normal.set(0, 0, -1);
        out.point.set(0, 1, 1.5);
        out.block = 2;
        return out;
      },
      los: () => false,
    },
    level: { groundHeight: () => 0 },
  };
  const snap = {
    hasTarget: true,
    visible: false,
    hidden: true,
    muzzleClear: true,
    occluderBlock: -1,
    pos: { x: 0, y: 0, z: 8 },
    lastSeenPos: { x: 0, y: 0, z: 8 },
    lastSeenAge: 0.3,
  };
  const brain = { mode: 'fight', _perception: snap, _coverTick: 1, aimYaw: 0, aimPitch: 0 };
  const brellaActor = {
    alive: true,
    grounded: true,
    hp: 100,
    ink: 80,
    pos: makeVec(0, 0, 0),
    weapon: { id: 's3-shelter-normal', family: 'brella', range: 11 },
    weaponRunner: { catalogState: { canopy: { open: true, launched: false } } },
  };
  const it = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(brain, G, brellaActor, 1 / 60, makeVec(0, 0, 0), it, 0, 0, 8, 11, true);
  assert.equal(snap.muzzleClear, true, 'must never overwrite snap.muzzleClear');
  assert.equal(it.fire, true, 'open unlaunched Brella canopy must not have fire suppressed');

  // Launched canopy is no longer shielding the actor and must be guarded normally
  const brellaLaunched = {
    ...brellaActor,
    weaponRunner: { catalogState: { canopy: { open: true, launched: true } } },
  };
  const itLaunched = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat({ mode: 'fight', _perception: { ...snap }, _coverTick: 2, aimYaw: 0, aimPitch: 0 }, G, brellaLaunched, 1 / 60, makeVec(0, 0, 0), itLaunched, 0, 0, 8, 11, true);
  assert.equal(itLaunched.fire, false, 'launched Brella canopy must not bypass direct-fire wall guard');

  // Close visible roller melee is allowed; hidden roller behind wall is blocked
  const rollerActor = {
    alive: true,
    grounded: true,
    hp: 100,
    ink: 80,
    pos: makeVec(0, 0, 0),
    weapon: { id: 'roller', family: 'roller', range: 6 },
    weaponRunner: {},
  };
  const itVisMelee = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(
    { mode: 'fight', _perception: { hasTarget: true, visible: true, hidden: false, muzzleClear: false, occluderBlock: 2, pos: { x: 0, y: 0, z: 4 }, lastSeenAge: 0 }, _coverTick: 3, aimYaw: 0, aimPitch: 0 },
    G, rollerActor, 1 / 60, makeVec(0, 0, 0), itVisMelee, 0, 0, 4, 6, true,
  );
  assert.equal(itVisMelee.fire, true, 'close visible roller melee must remain allowed');

  const itHidMelee = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(
    { mode: 'fight', _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 2, pos: { x: 0, y: 0, z: 4 }, lastSeenPos: { x: 0, y: 0, z: 4 }, lastSeenAge: 0.4 }, _coverTick: 4, aimYaw: 0, aimPitch: 0 },
    G, rollerActor, 1 / 60, makeVec(0, 0, 0), itHidMelee, 0, 0, 4, 6, true,
  );
  assert.equal(itHidMelee.fire, false, 'hidden roller behind solid wall must be suppressed');
});

test('R4-2: botCoverTailFireGuard preserves downward out-of-range paint and steep enemy-ink foot clearing while blocking shallow wall slams', () => {
  const wallPhysics = {
    segment: (_a, _b, out) => {
      out.hit = true;
      out.dist = 1.5;
      out.normal.set(0, 0, -1);
      out.point.set(0, 1, 1.5);
      out.block = 3;
      return out;
    },
  };
  const G = { physics: wallPhysics };
  const snap = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 20 } };
  const actor = {
    alive: true,
    groundTeam: 1,
    pos: makeVec(0, 0, 0),
    weapon: { id: 'shooter', family: 'shooter', range: 12 },
    weaponRunner: {},
  };

  // Out-of-range downward pathing paint (dist=20 > 12*1.12, aimPitch=-0.20)
  const brainPaint = { mode: 'ranked', _perception: snap, aimYaw: 0, aimPitch: -0.2 };
  const itPaint = { fire: true, squid: false };
  botCoverTailFireGuard(brainPaint, G, actor, itPaint, 6, 1 / 60);
  assert.equal(itPaint.fire, true, 'out-of-range downward pathing paint must not be suppressed');

  // Emergency steep enemy-ink foot clearing (groundTeam=2, aimPitch=-0.60)
  const actorEnemyInk = { ...actor, groundTeam: 2 };
  const snapClose = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 8 } };
  const brainFoot = { mode: 'fight', _perception: snapClose, aimYaw: 0, aimPitch: -0.60 };
  const itFoot = { fire: true, squid: false };
  botCoverTailFireGuard(brainFoot, G, actorEnemyInk, itFoot, 8, 1 / 60);
  assert.equal(itFoot.fire, true, 'steep downward enemy-ink foot clearing must not be suppressed');

  // Shallow downward shot on enemy ink (e.g. high-ground perch clip at -0.30) must STILL be blocked
  const brainShallow = { mode: 'fight', _perception: snapClose, aimYaw: 0, aimPitch: -0.30 };
  const itShallow = { fire: true, squid: false };
  botCoverTailFireGuard(brainShallow, G, actorEnemyInk, itShallow, 8, 1 / 60);
  assert.equal(itShallow.fire, false, 'shallow downward wall clip on enemy ink must remain blocked');

  // Direct combat wall slam still blocked
  const brainSlam = { mode: 'fight', _perception: snapClose, aimYaw: 0, aimPitch: 0 };
  const itSlam = { fire: true, squid: false };
  botCoverTailFireGuard(brainSlam, G, actor, itSlam, 8, 1 / 60);
  assert.equal(itSlam.fire, false, 'direct combat wall slam must remain blocked');
});

test('R4-3: Ranked active objective push (including throw) releases frontline high-ground hold (< 15m) while keeping long-range anchor (>= 15m)', () => {
  const G = { level: { groundHeight: () => 4.0 }, physics: { los: () => true } };
  const snap = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 10 } };
  const actor = { alive: true, grounded: true, hp: 100, hpMax: 100, pos: makeVec(0, 4, 0), vel: makeVec(0, 0, 0) };

  const brainFront = { strafe: 1 };
  const heldFront = evaluateElevationPosture(brainFront, G, actor, snap, makeVec(0, 0, 1), 10, 12.9, 1 / 60, false, true, 'paint');
  assert.equal(heldFront, false, 'frontline weapon (<15m) must not be clamped to high ground during Ranked paint push');

  const brainThrow = { strafe: 1 };
  const heldThrow = evaluateElevationPosture(brainThrow, G, actor, snap, makeVec(0, 0, 1), 10, 12.9, 1 / 60, false, true, 'throw');
  assert.equal(heldThrow, false, 'frontline weapon (<15m) must not be clamped to high ground during Clam Blitz throw');

  const brainAnchor = { strafe: 1 };
  const heldAnchor = evaluateElevationPosture(brainAnchor, G, actor, snap, makeVec(0, 0, 1), 10, 18.0, 1 / 60, false, true, 'paint');
  assert.equal(heldAnchor, true, 'long-range anchor (>=15m) should retain high-ground hold');
});

test('R4-4: selectTacticalRetreatGoal penalizes enemy ink and prefers own inked cover', () => {
  const G = {
    level: { groundHeight: () => 0 },
    physics: { los: () => false },
    paint: {
      regionStats(x, _y, _z, _r, _team, out) {
        out.n = 10;
        if (x > 0) {
          out.own = 0.9;
          out.enemy = 0.0;
        } else {
          out.own = 0.0;
          out.enemy = 0.9;
        }
        return out;
      },
    },
  };
  const brain = { strafe: 1 };
  const actor = { team: 0, yaw: 0, pos: makeVec(0, 0, 0) };
  const snap = { hasTarget: true, lastSeenPos: { x: 0, y: 0, z: 10 } };
  const out = makeVec(0, 0, 0);
  const ok = selectTacticalRetreatGoal(brain, G, actor, snap, out);
  assert.equal(ok, true);
  assert.ok(out.x > 0, `retreat should prefer own-inked side (x>0), got x=${out.x}`);
});

test('R4-5: botCoverRankedDuelParams excludes paint/collect from holdDuelLock, and botCoverResetSteerState clears stale cover state', () => {
  const brain = {
    _coverState: { state: 'HIDE', holdDuelLock: true, lockT: 0.5 },
    _terrainHoldHighGround: true,
    _perception: { hasTarget: true, visible: false, muzzleClear: false, pos: { x: 0, y: 0, z: 10 } },
  };
  const actor = { weapon: { id: 'shooter', family: 'shooter', range: 12 } };
  const paintRes = botCoverRankedDuelParams(brain, 12, 'paint', actor, 10);
  assert.equal(paintRes.holdDuelLock, false, 'paint action must not be held by holdDuelLock');
  const collectRes = botCoverRankedDuelParams(brain, 16, 'collect', actor, 10);
  assert.equal(collectRes.holdDuelLock, false, 'collect action must not be held by holdDuelLock');
  const defendRes = botCoverRankedDuelParams(brain, 12, 'defend', actor, 10);
  assert.equal(defendRes.holdDuelLock, true, 'defend action may still use bounded holdDuelLock');

  botCoverResetSteerState(brain);
  assert.equal(brain._terrainHoldHighGround, false);
  assert.equal(brain._coverState.state, 'OPEN');
  assert.equal(brain._coverState.holdDuelLock, false);
});

test('R4-6: applyAntiJitterDamping bypasses CQC (< 3.5m) and resets stale latSign on exit', () => {
  const brain = {};
  const actor = { pos: makeVec(0, 0, 0) };
  // Establish latSign = +1 at 6m
  const snapMid = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 6.0 } };
  applyAntiJitterDamping(brain, 1 / 60, makeVec(-1, 0, 0), snapMid, actor, false);
  assert.notEqual(brain._jitterState.latSign, 0);

  // Enter CQC (< 3.5m): must bypass AND clear latSign to 0
  const snapClose = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 2.5 } };
  const mv = makeVec(1, 0, 0);
  const dampedCqc = applyAntiJitterDamping(brain, 1 / 60, mv, snapClose, actor, false);
  assert.equal(dampedCqc, false, 'CQC (< 3.5m) lateral reversal must not be locked');
  assert.equal(brain._jitterState.latSign, 0, 'CQC bypass must clear stale latSign');
  assert.ok(mv.x > 0.9, 'CQC vector must be preserved');
});

test('R4-7: ranked/bots.mjs restricts NavGraph memos to active canonical withPathMemo and does not latch jump intent', () => {
  const src = readFileSync(new URL('../runtime/ranked/bots.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes('_nonNegGraphMemo = new WeakMap()'), 'must memoize standard NavGraph non-negativity');
  assert.ok(src.includes('_unreachableGraphMemo = new WeakMap()'), 'must memoize unreachable standard NavGraph pairs');
  assert.ok(src.includes("typeof nav.withPathMemo === 'function' && Array.isArray(nav._pathMemo)"), 'must restrict caching to active canonical NavGraph');
  assert.ok(!src.includes('savedIntentJump'), 'must not restore previous-tick jump intent across steerRanked');
  const ridingIdx = src.indexOf('const alreadyRiding = towerPlatformAction');
  const needPathIdx = src.indexOf('const needPath = !alreadyRiding &&');
  assert.ok(ridingIdx > 0 && needPathIdx > ridingIdx, 'alreadyRiding must be evaluated before needPath');
  assert.ok(src.includes('botCoverResetSteerState(this);'), 'steerRanked handoff must clear stale cover state');
});

test('R4-8: evaluateCoverPeek keeps lockT bounded in SHOOT, resets on failed re-peek, and drops stale distant hidePos', () => {
  const G = { PLAYER: { hp: 100, inkMax: 100 }, physics: { los: () => false }, level: { groundHeight: () => 0 } };
  const actor = { alive: true, hp: 100, ink: 100, pos: makeVec(0, 0, 0), weapon: { family: 'shooter' } };
  const profile = deriveCombatBallistics(actor.weapon);

  // 1. lockT is preserved during SHOOT
  const brain1 = {
    _coverState: {
      state: 'SHOOT', stateT: 0.1, lockT: 0.9,
      hasPeek: true, peekX: 0, peekZ: 0,
      hasHide: true, hideX: -1, hideZ: 0,
      occluderBlock: -1, edgeSide: 1, holdDuelLock: false, burstWindow: 0.65,
    },
  };
  const snapVis = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 8 }, lastSeenAge: 0 };
  const st1 = evaluateCoverPeek(brain1, G, actor, 1 / 60, makeVec(0, 0, 0), { fire: true }, snapVis, profile, { isRanked: true });
  assert.ok(st1.lockT >= 0.89, `SHOOT must not reset lockT to 0 (got ${st1.lockT})`);

  // 2. Re-occlusion in SHOOT with no valid peek edge resets to OPEN instead of deadlocking
  const brain2 = {
    _coverState: {
      state: 'SHOOT', stateT: 0.1, lockT: 0.2,
      hasPeek: true, peekX: 0, peekZ: 0,
      hasHide: true, hideX: -1, hideZ: 0,
      occluderBlock: -1, edgeSide: 1, holdDuelLock: false, burstWindow: 0.65,
    },
  };
  const snapBlocked = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: -1, pos: { x: 0, y: 0, z: 8 }, lastSeenPos: { x: 0, y: 0, z: 8 }, lastSeenAge: 0.2 };
  const st2 = evaluateCoverPeek(brain2, G, actor, 1 / 60, makeVec(0, 0, 0), { fire: true }, snapBlocked, profile, { isRanked: true });
  assert.equal(st2.state, 'OPEN', 'SHOOT re-occlusion without valid peek edge must reset to OPEN');

  // 3. Unpinned Ranked bot advancing > 4.5m from peek resets to OPEN instead of carrying stale hidePos 12m behind
  const brain3 = {
    _coverState: {
      state: 'SHOOT', stateT: 0.2, lockT: 0.2,
      hasPeek: true, peekX: 0, peekZ: -10,
      hasHide: true, hideX: 0, hideZ: -12,
      occluderBlock: -1, edgeSide: 1, holdDuelLock: false, burstWindow: 0.65,
    },
  };
  const st3 = evaluateCoverPeek(brain3, G, actor, 1 / 60, makeVec(0, 0, 1), { fire: true }, snapVis, profile, { isRanked: true });
  assert.equal(st3.state, 'OPEN', 'unpinned Ranked bot drifting > 4.5m from peek must reset to OPEN');
});

test('R4-9: Stringer blocked lob charge-hold is capped at 0.45s and clear Blaster lastSeenPos fire is allowed', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      segment: (_a, _b, out) => { out.hit = true; out.dist = 1.5; out.normal.set(0, 0, -1); out.point.set(0, 1, 1.5); out.block = 2; return out; },
      los: () => false,
    },
    level: { groundHeight: () => 0 },
  };
  const stringerActor = {
    alive: true, grounded: true, hp: 100, ink: 80, pos: makeVec(0, 0, 0),
    weapon: { id: 'stringer', family: 'stringer', range: 16, projSpeed: 22 },
    weaponRunner: { charging: true, charge: 0.6 },
  };
  const brain = {
    mode: 'fight',
    _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 2, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.2 },
    _coverTick: 1,
    aimYaw: 0,
    aimPitch: 0,
    _lobChargeHoldT: 0.46,
  };
  const it = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(brain, G, stringerActor, 1 / 60, makeVec(0, 0, 0), it, 0, 0, 10, 16, true);
  assert.equal(it.fire, false, 'blocked Stringer charge-hold must expire after 0.45s');

  // Blaster with muzzleClear === true and !visible (clear line to lastSeenPos) must not be suppressed
  const blasterActor = {
    alive: true, grounded: true, hp: 100, ink: 80, pos: makeVec(0, 0, 0),
    weapon: { id: 'blaster', family: 'blaster', range: 10, blastRadius: 2.5 },
    weaponRunner: {},
  };
  const itBlaster = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(
    { mode: 'fight', _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: true, occluderBlock: -1, pos: { x: 0, y: 0, z: 8 }, lastSeenPos: { x: 0, y: 0, z: 8 }, lastSeenAge: 0.2 }, _coverTick: 2, aimYaw: 0, aimPitch: 0 },
    G, blasterActor, 1 / 60, makeVec(0, 0, 0), itBlaster, 0, 0, 8, 10, true,
  );
  assert.equal(itBlaster.fire, true, 'Blaster with muzzleClear=true shooting clear lastSeenPos must not be blocked');
});

test('R4-10: Stringer preserves HIDE pre-charge behind cover while keeping 0.45s cap outside HIDE', () => {
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      segment: (_a, _b, out) => { out.hit = true; out.dist = 1.5; out.normal.set(0, 0, -1); out.point.set(0, 1, 1.5); out.block = 0; return out; },
      los: () => false,
    },
    level: {
      groundHeight: () => 0,
      blocks: [{ x: 0, y: 1.5, z: 2, w: 3, h: 3, d: 1 }],
    },
  };
  const stringerActor = {
    alive: true, grounded: true, hp: 100, ink: 80, pos: makeVec(0, 0, 0),
    weapon: { id: 'stringer', family: 'stringer', range: 16, projSpeed: 22 },
    weaponRunner: { charging: false, charge: 0 },
  };
  const brain = {
    mode: 'fight',
    _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.2 },
    _coverState: {
      state: 'HIDE', stateT: 0.1, lockT: 0.1,
      hasHide: true, hideX: 0, hideZ: 0,
      hasPeek: false, peekX: 0, peekZ: 0,
      occluderBlock: 0, edgeSide: 1, holdDuelLock: false, burstWindow: 0.65,
    },
    _coverTick: 1,
    aimYaw: 0,
    aimPitch: 0,
  };
  const it = { fire: true, sub: false, squid: false, jump: false };
  botCoverPostCombat(brain, G, stringerActor, 1 / 60, makeVec(0, 0, 0), it, 0, 0, 10, 16, true);
  assert.equal(brain._coverState.state, 'HIDE');
  assert.equal(it.fire, true, 'Stringer HIDE pre-charge must not be suppressed by blocked-lob gate');
});

test('R4-11: ranked/bots.mjs decays savedJumpCd by dt, excludes retreat from duel, and honors custom nav.path(start, start)', () => {
  const src = readFileSync(new URL('../runtime/ranked/bots.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes('this.jumpCd = Number.isFinite(savedJumpCd) ? savedJumpCd - dt : savedJumpCd;'), 'jumpCd must decay by dt on ranked steering ticks');
  assert.ok(src.includes("const duel = this.mode !== 'retreat' &&"), 'duel must exclude mode === retreat so objectiveLocked and retreat gates are respected');
  assert.ok(src.includes('if (id === start && isStandardGraph && nonNegativeRouteCosts)'), 'start === id shortcut must only apply to canonical standard NavGraph');
});

test('R4-12: perception invalidates _lobCache on target switch and findNearbyCoverSpot clears stale hasPeek', () => {
  const percSrc = readFileSync(new URL('../runtime/bot-cover-perception.mjs', import.meta.url), 'utf8');
  assert.ok(percSrc.includes('if (snap._lobCache) snap._lobCache.tick = -999;'), 'target switch must invalidate _lobCache');
  const peekSrc = readFileSync(new URL('../runtime/bot-cover-peek.mjs', import.meta.url), 'utf8');
  assert.ok(peekSrc.includes('st.hasHide = true;\n    st.hasPeek = false;'), 'findNearbyCoverSpot must clear stale hasPeek when switching cover blocks');
});

test('R4-13: ranked/bots.mjs avoids 30Hz suppressed-retreat oscillation, avoids 2.5s pacifist lockout, and avoids double-decaying _wallHoldT/_terrainStrafeFlipCd', async () => {
  const src = readFileSync(new URL('../runtime/ranked/bots.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes('if (Number.isFinite(brain._wallHoldT) && brain._wallHoldT > 0) brain._wallHoldT = Math.max(0, brain._wallHoldT - dt);'), 'must decay _wallHoldT exactly once in else branch when preTailClearance does not run');

  // Behavioral test: Tower rider at 28% HP with visible enemy must neither oscillate into retreat nor lock out duel fire
  const { installRankedBots } = await import('../runtime/ranked/bots.mjs');
  const enemy = { alive: true, team: 1, pos: makeVec(0, 0, 6) };
  const actor = {
    nid: 1, team: 0, slot: 0, alive: true, grounded: true, hp: 28, lastDamage: 0.1,
    pos: makeVec(0, 1, 0), intent: { move: makeVec(0, 0, 0), jump: false, fire: false },
    weapon: { family: 'shooter', range: 12 }, _rankedOnTower: true,
  };
  const G = {
    PLAYER: { hp: 100 },
    level: { blocks: [] },
    nav: { near: () => 0, path: () => [makeVec(0, 1, 0)], nodes: [{ x: 0, y: 1, z: 0 }] },
    match: {
      playing: () => true,
      ranked: {
        mode: 'tower',
        frame: { actors: [{ id: '1', team: 0, slot: 0, pos: [0, 1, 0], alive: true, grounded: true, onTower: true }], inputs: {} },
        rule: { botGoal: () => ({ action: 'ride', pos: [0, 1, 0], aim: [0, 1, 5] }) },
        state: { position: [0, 1, 0] },
      },
    },
  };
  let fireTrueTicks = 0;
  let retreatEntries = 0;
  function MockBrain() {
    this.a = actor;
    this.mode = 'fight';
    this.target = enemy;
    this.seeTimer = 1.2;
    this.retreatT = 0;
    this.diff = { fireDiscipline: 0.95 };
    this.mvMag = 0;
    this.noProg = 0;
  }
  MockBrain.prototype.update = function (dt) {
    if (this.mode === 'retreat') {
      this.retreatT -= dt;
      if (this.retreatT <= 0) this.mode = 'paint';
    } else if (this.target && this.seeTimer > 0 && (this.a.hp / 100) < 0.34 && this.diff.fireDiscipline > 0) {
      this.mode = 'retreat';
      this.retreatT = 2.5;
      this.path = [makeVec(0, 1, -2)];
      this.pi = 0;
      retreatEntries++;
    }
    const it = { fire: this.mode !== 'retreat', squid: this.mode === 'retreat' };
    this._tail(dt, makeVec(0, 0, 0), 0, 0, 6, false, it);
  };
  MockBrain.prototype._tail = function (_dt, _move, _yaw, _pitch, _dist, _moving, it) {
    if (it?.fire) fireTrueTicks++;
  };
  const uninstall = installRankedBots({ G, BotBrain: MockBrain });
  try {
    const brain = new MockBrain();
    for (let i = 0; i < 60; i++) brain.update(1 / 60);
    assert.equal(retreatEntries, 0, 'objectiveLocked Tower rider must not enter native retreat');
    assert.equal(fireTrueTicks, 60, 'objectiveLocked Tower rider must keep firing in duel across all 60 ticks');
  } finally {
    uninstall();
  }
});

test('R4-14: evaluateCoverPeek clears stale hasPeek/hasHide on occluder change & failed selectPeekEdge, and allows Stringer OPEN->PEEK_OUT fallback', () => {
  const peekSrc = readFileSync(new URL('../runtime/bot-cover-peek.mjs', import.meta.url), 'utf8');
  assert.ok(peekSrc.includes('if (st.occluderBlock !== occluderBlock) { st.hasPeek = false; st.hasHide = false; }'), 'occluder block switch must invalidate cached peek/hide');
  assert.ok(peekSrc.includes('if (scR === -Infinity && scL === -Infinity) { st.hasPeek = false; st.hasHide = false; return false; }'), 'failed selectPeekEdge must clear stale peek/hide');

  // Behavioral test: Stringer in OPEN with valid peek edge but invalid hide spot enters PEEK_OUT
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: (a, b) => Math.abs(a.x) >= 1.2 || Math.abs(b.x) >= 1.2,
    },
    level: {
      // Hide inset behind block (|x| < 1.0, z < 3.0) has a drop-off, while peek edges (|x| >= 1.2) are solid
      groundHeight: (x, z) => (Math.abs(x) < 0.65 && z > 2.55 && z < 3.2 ? -50 : 0),
      blocks: [{
        solid: true,
        center: { x: 0, y: 1.5, z: 4 },
        half: { x: 1.0, y: 1.5, z: 0.5 },
        axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
        aabbMax: { x: 1.0, y: 3.0, z: 4.5 },
      }],
    },
  };
  const actor = { alive: true, grounded: true, hp: 100, ink: 100, pos: makeVec(0, 0, 2.5), weapon: { family: 'stringer', range: 16 }, weaponRunner: { charging: false, charge: 0 } };
  const snap = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, canLobOverCover: false, occluderBlock: 0, pos: { x: 0, y: 0, z: 12.5 }, lastSeenPos: { x: 0, y: 0, z: 12.5 }, lastSeenAge: 0.2 };
  const brain = {};
  const profile = deriveCombatBallistics(actor.weapon);
  const st = evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(0, 0, 0), { fire: false }, snap, profile, { isRanked: true });
  assert.equal(st.state, 'PEEK_OUT', 'Stringer with no valid hide spot behind cover must fall back to PEEK_OUT');
});
