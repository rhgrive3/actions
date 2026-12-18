import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  botCoverPostCombat,
  botCoverPreTailClearance,
  botCoverRankedDuelParams,
  botCoverTailFireGuard,
  botCoverResetSteerState,
  botCoverHoldCommittedBombAim,
  botCoverUpdatePerception,
} from '../runtime/bot-cover-combat.mjs';
import { evaluateCoverPeek } from '../runtime/bot-cover-peek.mjs';
import { fidelityThrowVelocity } from '../runtime/sub-special-fidelity.mjs';
import { evaluateElevationPosture, clampCombatMoveClearance, selectTacticalRetreatGoal } from '../runtime/bot-cover-terrain.mjs';
import { deriveCombatBallistics, applyAntiJitterDamping, evaluateLobClearance, canCatalogLobAtPitch, evaluateCoverBombTactic, computeRankedDuelMaxDist, cancelCoverBombHold, botCoverReapplySubCancel } from '../runtime/bot-cover-ballistics.mjs';
import { checkLiveMuzzleWallClip, updatePerceptionSnapshot, buildTrackedGhost } from '../runtime/bot-cover-perception.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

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
  assert.ok(src.includes('_navCostPropsCache = new WeakMap()'), 'must memoize standard NavGraph cost properties');
  assert.ok(src.includes('const useCache = nodes.length >= 64 && Array.isArray(nav.cells)'), 'must restrict caching to published canonical NavGraph');
  assert.ok(!src.includes('savedIntentJump'), 'must not restore previous-tick jump intent across steerRanked');
  const ridingIdx = src.indexOf('const alreadyRidingEarly = towerPlatformEarly');
  const needPathIdx = src.indexOf('const needPath = !(navFlags.reachability && alreadyRidingEarly)');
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
    alive: true, grounded: true, groundTeam: 1, hp: 100, ink: 80, pos: makeVec(0, 0, 0),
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
  assert.ok(src.includes('this.jumpCd = Number.isFinite(savedJumpCd) ? Math.max(0, savedJumpCd - dt) : savedJumpCd;'), 'jumpCd must decay by dt on ranked steering ticks');
  assert.ok(src.includes("const duel = this.mode !== 'retreat' &&"), 'duel must exclude mode === retreat so objectiveLocked and retreat gates are respected');
  assert.ok(src.includes('const costProps = getNavCostProps(nav);'), 'must check getNavCostProps before shortcutting or bounding nav paths');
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
    } else if (!this._rankedBlockNativeRetreat && this.target && this.seeTimer > 0 && (this.a.hp / 100) < 0.34 && this.diff.fireDiscipline > 0) {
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
    assert.equal(brain.diff.fireDiscipline, 0.95, 'rankedUpdate must never mutate brain.diff');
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

test('R4-15: computeRankedDuelMaxDist caps charger reach by realRange (prevents Squiffer out-of-range stall)', () => {
  const squiffer = {
    id: 's3-charger-quick',
    rangeMax: 16.765,
    catalogRecord: {
      family: 'charger',
      matchmakingRange: 18.5,
      parameters: { MoveParam: { DistanceFullCharge: 16.765 } },
    },
  };
  const profile = deriveCombatBallistics(squiffer);
  assert.equal(profile.realRange, 16.765);
  const res = computeRankedDuelMaxDist(16, profile, { visible: true, muzzleClear: true, dist: 18.0 }, 'paint', 18.0);
  assert.ok(res.maxDist <= 16.765 * 1.02 + 1e-6, `expected maxDist <= 17.10, got ${res.maxDist}`);
  assert.equal(res.anchorHoldOnly, false, 'target at 18.0m is beyond real range and must not hold position');
});

test('R4-16: open Brella canopy survives wall-clip guard, lob clearance syncs outPitch, and expired Stringer charge cancels via squid', () => {
  // 1. Open unlaunched Brella canopy must not be closed by peek shotBlocked guard
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: { los: () => false, segment: (_a, _b, out) => { out.hit = true; out.dist = 1.2; out.normal.set(0, 0, -1); return out; } },
    level: { groundHeight: () => 0, blocks: [] },
  };
  const brellaActor = {
    alive: true, grounded: true, hp: 100, ink: 100, pos: makeVec(0, 0, 0),
    weapon: { family: 'brella', range: 10, catalogRecord: { family: 'brella' } },
    weaponRunner: { catalogState: { canopy: { open: true, launched: false } } },
  };
  const itBrella = { fire: true, squid: false };
  const snapBrella = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, canLobOverCover: false, occluderBlock: -1, pos: makeVec(0, 0, 8), lastSeenPos: makeVec(0, 0, 8), lastSeenAge: 0.2 };
  botCoverPostCombat({ mode: 'fight', _coverTick: 1 }, G, brellaActor, 1 / 60, makeVec(0, 0, 0), itBrella, 0, 0, 8, 10, false);
  evaluateCoverPeek({}, G, brellaActor, 1 / 60, makeVec(0, 0, 0), itBrella, snapBrella, deriveCombatBallistics(brellaActor.weapon), { brellaCanopyOpen: true });
  assert.equal(itBrella.fire, true, 'open unlaunched Brella canopy must keep fire=true under muzzleClear=false');

  // 2. Slosher lob clearance syncs outPitch when muzzleClear=false
  const lobG = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: (a, b) => a.y > 1.5 || b.y > 1.5,
      segment: (a, b, out) => {
        const hitWall = (a.z < 4 && b.z > 4 && Math.min(a.y, b.y) < 1.5);
        if (out) { out.hit = hitWall; out.dist = hitWall ? 2 : 99; out.normal.set(0, 0, -1); }
        return { hit: hitWall };
      },
    },
    level: { groundHeight: () => 0 },
  };
  const slosherActor = { alive: true, grounded: true, hp: 100, ink: 100, pos: makeVec(0, 0, 2), weapon: { family: 'slosher', projSpeed: 18, grav: 28, range: 14, catalogRecord: { family: 'slosher', matchmakingRange: 14.5 } }, weaponRunner: {} };
  const slosherBrain = { mode: 'fight', _coverTick: 2, _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.1 } };
  const aimRes = botCoverPostCombat(slosherBrain, lobG, slosherActor, 1 / 60, makeVec(0, 0, 0), { fire: true, squid: false }, 0, 0.05, 8, 14, false);
  assert.ok(aimRes && aimRes.wantPitch >= 0.32, 'lob clearance must raise outPitch to verified lobPitch when muzzleClear=false');

  // 3. Stringer expired _lobChargeHoldT sets it.squid=true to cancel without firing into cover
  const stringerActor = { alive: true, grounded: true, groundTeam: 1, hp: 100, ink: 100, pos: makeVec(0, 0, 2), weapon: { family: 'stringer', projSpeed: 24, grav: 24, range: 16, catalogRecord: { family: 'stringer' } }, weaponRunner: { charging: true, charge: 0.4 } };
  const stringerBrain = { mode: 'fight', _coverTick: 3, _lobChargeHoldT: 0.50, _perception: { hasTarget: true, visible: false, hidden: true, muzzleClear: false, canLobOverCover: false, occluderBlock: 0, pos: makeVec(0, 0, 10), lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.1 } };
  const itStringer = { fire: true, squid: false };
  botCoverPostCombat(stringerBrain, G, stringerActor, 1 / 60, makeVec(0, 0, 0), itStringer, 0, 0, 8, 16, false);
  assert.equal(itStringer.fire, false);
  assert.equal(itStringer.squid, true, 'expired lob hold while charging must cancel via squid=true');
});

test('R4-17: botCoverPreTailClearance skips anti-jitter during path following, and _terrainStrafeFlipCd decays once per tick', () => {
  // 1. Path-following must not be damped
  const target = { id: 'e1' };
  const brain = {
    mode: 'fight',
    target,
    _combatDirectTarget: null,
    path: [1, 2, 3],
    pi: 0,
    _coverTick: 10,
    _perception: { hasTarget: true, pos: makeVec(0, 0, 10) },
    _jitterState: { hasPrev: true, dirX: 0, dirZ: 1, latSign: 1, dwellT: 0.1 },
  };
  const move = makeVec(0, 0, -1);
  botCoverPreTailClearance(brain, { physics: {}, level: {} }, { pos: makeVec(0, 0, 0), grounded: true }, 1 / 60, move, { jump: false });
  assert.equal(move.z, -1, 'path-following move reversal must not be overridden by anti-jitter damper');

  // 2. _terrainStrafeFlipCd single decay per tick across evaluateElevationPosture + clampCombatMoveClearance
  const brain2 = { _coverTick: 42, _terrainStrafeFlipCd: 0.25 };
  const snap2 = { visible: true, pos: makeVec(0, 0, 10) };
  const actor2 = { pos: makeVec(0, 4, 0), grounded: true };
  evaluateElevationPosture(brain2, {}, actor2, snap2, makeVec(0, 0, 1), 10, 14, 0.05, false, false, null);
  clampCombatMoveClearance(brain2, {}, actor2, makeVec(0, 0, 1), { jump: false }, 0.5, 0.05, false);
  assert.ok(Math.abs(brain2._terrainStrafeFlipCd - 0.20) < 1e-6, `expected 0.20s after 1 tick, got ${brain2._terrainStrafeFlipCd}`);
});

test('R4-18: evaluateCoverBombTactic checks grates (skipGrates=false) and checkLiveMuzzleWallClip checks next dualies hand', () => {
  // 1. Bomb grate check: los (skipGrates=true) passes, segment(..., false) hits grate
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: () => true,
      segment: (_a, _b, _out, skipGrates) => ({ hit: skipGrates === false }),
    },
  };
  const actor = { alive: true, grounded: true, ink: 100, pos: makeVec(0, 0, 0), weapon: { sub: 'bomb', subInkCost: 70 }, weaponRunner: {} };
  const snap = { hidden: true, lastSeenPos: makeVec(0, 0, 10), lastSeenAge: 0.3, muzzleClear: false, occluderBlock: 1 };
  const it = { sub: false, fire: false };
  const pitch = evaluateCoverBombTactic({ bombCd: 0 }, G, actor, snap, it, 1 / 60);
  assert.equal(pitch, null, 'cover bomb must not be thrown when grate blocks trajectory (skipGrates=false)');

  // 2. Dualies next-hand check (hand ^ 1)
  let checkedX = null;
  const dualG = {
    physics: {
      segment: (a) => { checkedX = a.x; return { hit: false }; },
    },
  };
  const dualActor = { pos: makeVec(0, 0, 0), yaw: 0, aimYaw: 0, aimPitch: 0, weapon: { family: 'dualies', range: 12 }, weaponRunner: { hand: 0 } };
  checkLiveMuzzleWallClip(dualG, dualActor, { aimYaw: 0, aimPitch: 0 }, dualActor.weapon, 8, null);
  // hand=0 -> next hand is 1 -> lat = -0.18 -> right=(1,0,0) -> x = -0.18 (with rx = -cos(0) = -1, x = +0.18)
  const dualActor1 = { ...dualActor, weaponRunner: { hand: 1 } };
  let checkedX1 = null;
  dualG.physics.segment = (a) => { checkedX1 = a.x; return { hit: false }; };
  checkLiveMuzzleWallClip(dualG, dualActor1, { aimYaw: 0, aimPitch: 0 }, dualActor1.weapon, 8, null);
  assert.ok(checkedX !== null && checkedX1 !== null && checkedX !== checkedX1, 'dualies muzzle check must alternate by next hand');
});

test('R4-19: towerApproachPath preserves enumeration tie-break order under lowerScore pruning', async () => {
  const { towerApproachPath } = await import('../runtime/ranked/bots.mjs');
  const actor = { team: 0, pos: { x: 0, y: 0, z: 0 } };
  const target = { x: 0, y: 0.45, z: 4.0 };
  // Both node 1 and node 2 have exact same position (0,0,2.0) -> identical lowerScore, routeCost=2 -> exact total score tie.
  // Even after sorting, node 1 (earlier order=0) must win over node 2 (order=1), and c.lowerScore == best.score must not break early.
  const nav = {
    _pathMemo: [],
    nodes: [
      { id: 0, x: 0, y: 0, z: 0, nb: [{ to: 1, cost: 2 }, { to: 2, cost: 2 }] },
      { id: 1, x: 0, y: 0, z: 2.0, nb: [{ to: 0, cost: 2 }] },
      { id: 2, x: 0, y: 0, z: 2.0, nb: [{ to: 0, cost: 2 }] },
    ],
    validIds: [0, 1, 2],
    nearest: () => 0,
    withPathMemo: (fn, self, dt) => fn.call(self, dt),
    path: (s, g) => [s, g],
  };
  const brain = { a: actor };
  const engine = { stage: { tower: { halfSize: 1.4, approachY: 0 } } };
  const ok = towerApproachPath(brain, target, engine, { nav }, null, 2.0, null);
  assert.equal(ok, true);
  assert.equal(brain.goal, 1, 'on exact score tie, earlier enumeration node (1) must win over later node (2)');
});

test('R4-20: rankedUpdate preserves native lateral dodge move+jump pair instead of overriding move toward objective', async () => {
  const { installRankedBots } = await import('../runtime/ranked/bots.mjs');
  const tailMoves = [];
  const actor = {
    id: '0:0', team: 0, slot: 0, alive: true, grounded: true, hp: 100, ink: 100,
    pos: makeVec(0, 0, 0), vel: makeVec(0, 0, 0), aimPoint: makeVec(0, 0, 6), yaw: 0, aimYaw: 0, aimPitch: 0,
    weapon: { family: 'dualies', range: 12 },
    intent: { move: makeVec(0, 0, 0), fire: false, sub: false, special: false, squid: false, jump: false, throw: false },
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    match: { ranked: { mode: 'rainmaker', frame: { actors: [{ id: '0:0', team: 0, alive: true, pos: [0, 0, 0] }], inputs: {} }, rule: { state: {}, botGoal: () => ({ action: 'barrier', pos: [0, 0, 10] }) } } },
  };
  function MockBrain() {
    this.a = actor;
    this.mode = 'fight';
    this.dodgeCd = 0;
    this.jumpCd = 0;
  }
  let simulateDodgeJump = true;
  MockBrain.prototype.update = function (dt) {
    if (simulateDodgeJump) {
      actor.intent.jump = true;
      this.dodgeCd = 2.0;
    } else {
      actor.intent.jump = false;
      this.dodgeCd = 0.25;
    }
    this._tail(dt, makeVec(1, 0, 0), 0, 0, 6, true, actor.intent);
  };
  MockBrain.prototype._steer = function () { const v = makeVec(0, 0, 1); v.lengthSq = () => v.x*v.x + v.y*v.y + v.z*v.z; return v; };
  MockBrain.prototype._tail = function (_dt, move, _yaw, _pitch, _dist, _moving, it) {
    tailMoves.push({ x: move.x, z: move.z, jump: Boolean(it?.jump) });
  };
  const uninstall = installRankedBots({ G, BotBrain: MockBrain });
  try {
    const brain = new MockBrain();
    brain.update(1 / 60);
    assert.equal(tailMoves.length, 1);
    assert.equal(tailMoves[0].x, 1, 'lateral dodge move.x must be preserved on dodgedThisTick');
    assert.equal(tailMoves[0].z, 0, 'objective forward move.z must not override lateral dodge');
    assert.equal(tailMoves[0].jump, true, 'dodge jump must be preserved');

    // Also verify dodgeCd bump without jump=true (e.g., .96 Gal dodge suppression) does NOT bypass objective steering
    tailMoves.length = 0;
    simulateDodgeJump = false;
    brain.dodgeCd = 0.1;
    brain.update(1 / 60);
    assert.equal(tailMoves.length, 1);
    assert.ok(tailMoves[0].z > 0.5, 'dodgeCd bump without jump=true must still steer toward objective');
  } finally {
    uninstall();
  }
});

test('R4-21: inter-perceive ticks never read hidden target pos/vel/form when _coverPerceiveSeq is unchanged', () => {
  const actor = {
    alive: true,
    pos: { x: 0, y: 0, z: 0 },
    yaw: 0,
    aimYaw: 0,
    slot: 0,
    weapon: { kind: 'shooter', range: 12 },
  };
  let trapArmed = false;
  const livePos = { x: 0, y: 0, z: 8 };
  const liveVel = { x: 4, y: 0, z: 0 };
  let liveForm = 'human';
  const target = {
    alive: true,
    get pos() { if (trapArmed) throw new Error('inter-perceive pos leak'); return livePos; },
    get vel() { if (trapArmed) throw new Error('inter-perceive vel leak'); return liveVel; },
    get form() { if (trapArmed) throw new Error('inter-perceive form leak'); return liveForm; },
  };
  const brain = {
    a: actor,
    target,
    seeTimer: 1.2,
    hasLastSeen: true,
    lastSeenPos: { x: 0, y: 0, z: 8 },
    aimYaw: 0,
    _coverPerceiveSeq: 1,
  };
  const G = { physics: { segment: (_a, _b, out) => { out.hit = false; return out; } } };

  // Perceive tick 1: legal read
  const snap1 = updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
  assert.equal(snap1.visible, true);
  assert.equal(snap1.lastSeenVel.x, 4);
  assert.equal(snap1.lastSeenForm, 'human');

  // Inter-perceive tick (seq unchanged, seeTimer still 1.2): target ducks behind cover, reverses vel, goes squid
  livePos.x = 1.5; livePos.z = 9.5;
  liveVel.x = -5;
  liveForm = 'squid';
  trapArmed = true;
  const snapMid = updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
  assert.equal(snapMid.visible, true);
  assert.equal(snapMid.lastSeenPos.x, 0, 'inter-perceive tick must keep last perceived pos');
  assert.equal(snapMid.lastSeenVel.x, 4, 'inter-perceive tick must keep last perceived vel');
  assert.equal(snapMid.lastSeenForm, 'human', 'inter-perceive tick must keep last perceived form');

  // Perceive tick 2: occlusion detected (seeTimer drops to 1.0) -> ghost must retain pre-cover velocity & form
  brain._coverPerceiveSeq = 2;
  brain.seeTimer = 1.0;
  updatePerceptionSnapshot(brain, G, actor, 1 / 60, actor.weapon);
  const ghost = buildTrackedGhost(brain, { pos: makeVec(), vel: makeVec(), form: 'human' });
  assert.equal(ghost.pos.x, 0);
  assert.ok(ghost.vel.x > 0, 'tracked ghost must preserve pre-cover velocity direction');
  assert.equal(ghost.form, 'human', 'tracked ghost must preserve pre-cover form');
});

test('R4-22: botCoverTailFireGuard runs after a.aimPoint.set and checkLiveMuzzleWallClip aligns with _aimFrom()', () => {
  const rawBots = readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url), 'utf8');
  const composed = adaptBuildSource('src/game/bots.js', rawBots);
  const aimPointIdx = composed.indexOf('a.aimPoint.set(');
  const guardIdx = composed.indexOf('botCoverTailFireGuard(this, G, a, it, aimDist, dt);');
  assert.ok(aimPointIdx > 0 && guardIdx > aimPointIdx, 'botCoverTailFireGuard must execute after a.aimPoint.set');

  // Corner wall at z=2.0; muzzle is at x=-0.25, aimPoint=(0, 1.1, 4.0) -> converged ray crosses z=2.0 around x=-0.137
  const makeCornerG = (wallTest) => ({
    physics: {
      segment(a, b, out) {
        if (a.z <= 2.0 && b.z >= 2.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (2.0 - a.z) / (b.z - a.z);
          const hx = a.x + (b.x - a.x) * t;
          if (wallTest(hx)) {
            out.hit = true;
            out.dist = Math.hypot((b.x - a.x) * t, (b.y - a.y) * t, (b.z - a.z) * t);
            out.block = 7;
            out.normal.set(0, 0, -1);
            out.point.set(hx, a.y + (b.y - a.y) * t, 2.0);
            return out;
          }
        }
        out.hit = false; out.dist = Infinity; out.block = -1; out.normal.set(0, 0, 0);
        return out;
      },
    },
  });
  // Dualies next hand 0 has muzzle.x = -0.18, z = 0.35:
  // - Normal stance (s3Turret falsy): fires parallel at x=-0.18 (weapons-fidelity.mjs:255-290)
  // - Post-roll turret stance (s3Turret truthy): converges to aimPoint=(0, 0.92, 4.0) -> crosses z=2.0 at hx ~ -0.099
  const actor = {
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    aimPitch: 0,
    aimPoint: { x: 0, y: 0.92, z: 4.0 },
    weapon: { kind: 'dualies', range: 12 },
    weaponRunner: { hand: 1, s3Turret: false },
  };
  const brain = { aimYaw: 0, aimPitch: 0 };

  // Normal Dualies stance: pillar at x in [-0.14, 0] is NOT hit by parallel hand-0 ray (x=-0.18)
  assert.equal(checkLiveMuzzleWallClip(makeCornerG((hx) => hx >= -0.14 && hx <= 0), actor, brain, actor.weapon, 4.0, null, true), false);
  // Post-roll turret Dualies stance: converged ray (x~-0.099) hits pillar at [-0.14, 0] and clears wall at x <= -0.14
  actor.weaponRunner.s3Turret = true;
  assert.equal(checkLiveMuzzleWallClip(makeCornerG((hx) => hx <= -0.14), actor, brain, actor.weapon, 4.0, null, true), false);
  assert.equal(checkLiveMuzzleWallClip(makeCornerG((hx) => hx >= -0.14), actor, brain, actor.weapon, 4.0, null, true), true);
  // Short aimPoint (< 2.0m from muzzle): falls back to eye-parallel ray (x=-0.18) matching weapons.js _aimFrom
  actor.aimPoint = { x: 0, y: 0.92, z: 1.2 };
  assert.equal(checkLiveMuzzleWallClip(makeCornerG((hx) => hx <= -0.14), actor, brain, actor.weapon, 4.0, null, true), true);
});

test('R4-23: catalog Slosher lob uses 60Hz 3-stage physics, preserves valid proposedPitch, rejects stalled walls, and waits for aim settle', () => {
  const slosherWeapon = {
    id: 'slosher',
    kind: 'catalog',
    sourceMainActor: 'WeaponSlosherStrong',
    catalogRecord: {
      family: 'slosher',
      sourceActor: 'WeaponSlosherStrong',
      matchmakingRange: 14,
      parameters: {
        UnitGroupParam: {
          Unit: [{
            SpawnSpeedGround: 1.22,
            AddSpawnSpeedYRateByXZ: 0.1,
            SpawnRotateXDegree: 0,
            MoveParam: {
              GoStraightToBrakeStateFrame: 2,
              GoStraightStateEndMaxSpeed: 10,
              BrakeToFreeStateFrame: 1,
              BrakeAirResist: 0.10,
              BrakeGravity: 0.04,
              FreeAirResist: 0.12,
              FreeGravity: 0.05,
              BrakeToFreeVelocityXZ: 20,
              BrakeToFreeVelocityY: 10,
            },
          }],
        },
      },
    },
  };
  const profile = deriveCombatBallistics(slosherWeapon);
  assert.ok(profile.lobPhysics, 'catalog slosher must extract 60Hz lobPhysics');
  assert.ok(Math.abs(profile.lobPhysics.spawnSpeed - 73.2) < 0.01);

  const makeBoxG = (wallZ, wallH) => ({
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= wallZ && Math.max(a.z, b.z) >= wallZ && Math.abs(b.z - a.z) > 1e-6) {
          const t = (wallZ - a.z) / (b.z - a.z);
          const yAt = a.y + (b.y - a.y) * t;
          if (yAt <= wallH) return false;
        }
        return true;
      },
    },
  });
  const actor = { alive: true, grounded: true, pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: slosherWeapon, weaponRunner: {} };

  // 1. Low wall (wallZ=3.0, wallH=1.0, dist=8.5): proposedPitch=0.18 already clears -> must NOT be overwritten to >=0.40
  const lowRes = evaluateLobClearance(makeBoxG(3.0, 1.0), actor, { x: 0, y: 0, z: 8.5 }, profile, { muzzleClear: false }, 0, 0.18);
  assert.equal(lowRes.canLob, true);
  assert.equal(lowRes.lobPitch, 0.18, 'calibrated proposedPitch that clears cover must be preserved');

  // 2. Far wall at dist=11m (wallZ=8.5, wallH=1.2): real 60Hz slosher stalls/hits wall -> must reject (no false positive)
  const stallRes = evaluateLobClearance(makeBoxG(8.5, 1.2), actor, { x: 0, y: 0, z: 11.0 }, profile, { muzzleClear: false }, 4, 0.22);
  assert.equal(stallRes.canLob, false, 'stalling/wall-clipping slosher arc must not return false-positive canLob');

  // 3. When lobPitch lifts aim above current brain.aimPitch, botCoverPostCombat holds fire until aim settles
  const brain = {
    mode: 'fight',
    aimYaw: 0,
    aimPitch: 0.0,
    _coverTick: 8,
    _perception: { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 8.0 }, muzzleClear: false, occluderBlock: 1, occluderDist: 2.5 },
  };
  const it = { fire: true, sub: false, special: false, squid: false };
  const liftG = makeBoxG(2.5, 1.55);
  const aimOut = botCoverPostCombat(brain, liftG, actor, 1 / 60, makeVec(0, 0, 0), it, 0, 0.05, 8.0, 12, false);
  assert.ok(aimOut && aimOut.wantPitch > 0.15, 'must request lifted lobPitch');
  assert.equal(it.fire, false, 'must hold fire while brain.aimPitch has not yet converged to lobPitch');
  // Once aimPitch converges, fire is allowed
  brain.aimPitch = aimOut.wantPitch;
  brain._coverTick = 9;
  it.fire = true;
  botCoverPostCombat(brain, liftG, actor, 1 / 60, makeVec(0, 0, 0), it, 0, 0.05, 8.0, 12, false);
  assert.equal(it.fire, true, 'must allow fire once brain.aimPitch converges to lobPitch');
});

test('R4-24: cover bomb holds target yaw/pitch until spring settles, keeps aim during s3SubReady, and refunds bombCd on cancel', () => {
  const gWall = {
    physics: {
      segment(a, b, out) {
        if (Math.min(a.z, b.z) <= 5.0 && Math.max(a.z, b.z) >= 5.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (5.0 - a.z) / (b.z - a.z);
          const yAt = a.y + (b.y - a.y) * t;
          if (yAt <= 2.2) return { hit: true, dist: 5 };
        }
        return { hit: false, dist: Infinity };
      },
    },
  };
  const actor = {
    alive: true, grounded: true, ink: 100, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 },
    weaponRunner: { rolling: false, streaming: false, aimingSub: false, s3SubReady: null, catalogState: {} },
  };
  const snap = { hasTarget: true, visible: false, hidden: true, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.35, muzzleClear: false, occluderBlock: 3 };
  const brain = { mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0, _perception: snap };
  const it = { fire: false, sub: false, special: false, squid: false };

  // The installed sub-ready owner uses null while idle and an object
  // for an occupied preparation, including before pending release.
  for (const pending of [false, true]) {
    const existing = { age: 0.1, pending, minimum: 0.1, useStartup: null };
    actor.weaponRunner.s3SubReady = existing;
    assert.equal(evaluateCoverBombTactic(brain, gWall, actor, snap, it, 1 / 60), null,
      'a separate sub preparation or release must not be replaced by cover aim');
    assert.equal(actor.weaponRunner.s3SubReady, existing);
    assert.equal(brain.bombCd, 0);
    assert.equal(it.sub, false);
    assert.ok(!brain._coverBomb);
  }
  actor.weaponRunner.s3SubReady = null;

  // Select frame: starts aim hold at 0.48 without setting _bombAim or consuming bombCd
  const a0 = botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.ok(a0 && Math.abs(a0.wantPitch - 0.48) < 1e-6);
  assert.equal(it.sub, true);
  assert.equal(brain._bombAim, undefined);
  assert.equal(brain.bombCd, 0);

  // Unsettled frame: continues holding sub & target pitch
  actor.weaponRunner.aimingSub = true;
  actor.weaponRunner.s3SubReady = { age: 0.1, pending: false, minimum: 0.1, useStartup: null };
  brain.aimPitch = 0.15;
  const a1 = botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.ok(a1 && Math.abs(a1.wantPitch - 0.48) < 1e-6);
  assert.equal(it.sub, true);
  assert.equal(brain.bombCd, 0);

  // Settled frame: releases sub, sets bombCd=5.5, keeps aim during s3SubReady.pending
  brain.aimPitch = 0.47;
  actor.weaponRunner.s3SubReady.pending = true;
  const a2 = botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.ok(a2 && Math.abs(a2.wantPitch - 0.48) < 1e-6);
  assert.equal(it.sub, false);
  assert.equal(brain.bombCd, 5.5);

  const a3 = botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.ok(a3 && Math.abs(a3.wantPitch - 0.48) < 1e-6, 'must keep pitch while s3SubReady.pending is true');
  actor.weaponRunner.s3SubReady = null;
  actor.weaponRunner.aimingSub = false;
  botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.equal(brain._coverBomb, null);

  // Timeout cancel must not consume bombCd
  brain.bombCd = 0;
  brain.aimPitch = 0;
  botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.ok(brain._coverBomb);
  brain._coverBomb.holdT = 0.46;
  botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.equal(brain._coverBomb, null);
  assert.equal(brain.bombCd, 0, 'cancelled cover bomb must not consume bombCd');
});

test('R4-25: Stringer charge-hold expiry guards squid cancel on enemy ink and grates', () => {
  const stringerWeapon = { id: 'stringer', kind: 'stringer', family: 'stringer', range: 16 };
  const wallG = { physics: { los: () => false, segment: (_a, _b, out) => { out.hit = true; out.dist = 1.5; out.block = 2; out.normal.set(0, 0, -1); return out; } } };
  const makeCase = (groundTeam, grate) => {
    const actor = {
      alive: true, grounded: true, groundTeam, climbing: false, ground: { hit: true, grate },
      pos: { x: 0, y: 1.6, z: 0 }, weapon: stringerWeapon, weaponRunner: { charging: true, charge: 0.8 },
    };
    const brain = {
      mode: 'fight', _lobChargeHoldT: 0.46, _coverTick: 0,
      _perception: { hasTarget: true, visible: false, hidden: true, pos: { x: 0, y: 1.6, z: 10 }, muzzleClear: false, occluderBlock: 2, occluderDist: 1.5 },
    };
    const it = { fire: true, sub: false, special: false, squid: false };
    const aim = botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), it, 0, 0, 10, 16, false);
    return { it, brain, aim };
  };

  // Own ink solid floor -> clean squid cancel
  const own = makeCase(1, false);
  assert.equal(own.it.fire, false);
  assert.equal(own.it.squid, true);

  // Enemy ink -> cannot squid cancel, extends hold up to 0.75s then pitches down to feet instead of wall-firing
  const enemy = makeCase(2, false);
  assert.equal(enemy.it.squid, false, 'must not set squid on enemy ink');
  assert.equal(enemy.it.fire, true, 'must hold charge instead of releasing into wall before 0.75s');
  const enemyActor = {
    alive: true, grounded: true, groundTeam: 2, climbing: false, ground: { hit: true, grate: false },
    pos: { x: 0, y: 0, z: 0 }, weapon: stringerWeapon, weaponRunner: { charging: true, charge: 0.8 },
  };
  const enemyBrain = {
    mode: 'fight', aimPitch: 0.0, _lobChargeHoldT: 0.76, _coverTick: 0,
    _perception: { hasTarget: true, visible: false, hidden: true, pos: { x: 0, y: 0, z: 10 }, muzzleClear: false, occluderBlock: 2, occluderDist: 1.5 },
  };
  const enemyIt = { fire: true, sub: false, special: false, squid: false };
  // Before actual aimPitch converges downward, must keep holding charge while pitching down to -0.45
  const enemyAimWait = botCoverPostCombat(enemyBrain, wallG, enemyActor, 1 / 60, makeVec(), enemyIt, 0, 0, 10, 16, false);
  assert.equal(enemyIt.squid, false);
  assert.equal(enemyIt.fire, true, 'must hold charge until aimPitch converges downward to feet');
  assert.ok(enemyAimWait && enemyAimWait.wantPitch <= -0.45, 'must request downward foot-paint pitch');
  // Once actual aimPitch reaches <= -0.35, release charge safely into feet
  enemyBrain.aimPitch = -0.40;
  const enemyAimRelease = botCoverPostCombat(enemyBrain, wallG, enemyActor, 1 / 60, makeVec(), enemyIt, 0, 0, 10, 16, false);
  assert.equal(enemyIt.squid, false);
  assert.equal(enemyIt.fire, false, 'must release charge once aimPitch has converged downward');
  assert.ok(enemyAimRelease && enemyAimRelease.wantPitch <= -0.45);

  // Grate -> must not squid-drop through grate
  const grate = makeCase(0, true);
  assert.equal(grate.it.squid, false, 'must not set squid on grate');
  assert.equal(grate.it.fire, true);
});

test('R4-26: grounded tower rider does not lose stationary hold when dodgedThisTick triggers from distant damage', async () => {
  const { installRankedBots } = await import('../runtime/ranked/bots.mjs');
  const tailCalls = [];
  const actor = {
    slot: 0, team: 0, alive: true, grounded: true, hp: 70, ink: 100,
    pos: { x: 0, y: 2, z: 0 },
    ground: { hit: true, block: 42 },
    weapon: { kind: 'shooter', range: 12 },
    weaponRunner: {},
    intent: { move: makeVec(0, 0, 0), fire: false, sub: false, special: false, squid: false, jump: false, throw: false },
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    match: {
      rankedWorld: { towerBlockId: 42 },
      ranked: {
        mode: 'tower',
        frame: { actors: [{ id: '0:0', team: 0, alive: true, pos: [0, 2, 0] }], inputs: {} },
        rule: { state: { tower: { x: 0, y: 2, z: 0 } }, botGoal: () => ({ action: 'ride', pos: [0, 2, 0] }) },
      },
    },
  };
  function MockBrain() {
    this.a = actor;
    this.mode = 'fight';
    this.dodgeCd = 0;
    this.jumpCd = 0;
    this.mvMag = 1;
    this.target = { alive: true, team: 1, pos: { x: 0, y: 2, z: 22 } };
    this.seeTimer = 1.2;
  }
  MockBrain.prototype.update = function (dt) {
    actor.intent.jump = true;
    this.dodgeCd = 2.5;
    this._tail(dt, makeVec(0.8, 0, 0.6), 0, 0, 22, true, actor.intent);
  };
  MockBrain.prototype._steer = function () { const v = makeVec(0, 0, 1); v.lengthSq = () => v.x*v.x + v.y*v.y + v.z*v.z; return v; };
  MockBrain.prototype._tail = function (_dt, move, _yaw, _pitch, _dist, moving, it) {
    tailCalls.push({ x: move.x, z: move.z, moving: Boolean(moving), jump: Boolean(it?.jump) });
  };
  const uninstall = installRankedBots({ G, BotBrain: MockBrain });
  try {
    const brain = new MockBrain();
    brain.update(1 / 60);
    assert.equal(tailCalls.length, 1);
    assert.equal(tailCalls[0].x, 0, 'grounded tower rider must not receive native dodge lateral move');
    assert.equal(tailCalls[0].z, 0, 'grounded tower rider must not receive native dodge forward move');
    assert.equal(tailCalls[0].jump, false, 'grounded tower rider must not jump on dodgedThisTick');
    assert.equal(actor.intent.jump, false);
    assert.equal(brain.mvMag, 0);
  } finally {
    uninstall();
  }
});

test('R4-27: rankedUpdate clears stale _rankedAction/_rankedObjectiveCarry when botGoal returns null and restores _terrainFlipDecayTick', async () => {
  const { installRankedBots } = await import('../runtime/ranked/bots.mjs');
  let currentGoal = { action: 'carry', pos: [0, 0, 10] };
  const observed = [];
  const actor = {
    slot: 0, team: 0, alive: true, grounded: true, hp: 100, ink: 100,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { kind: 'shooter', range: 12 },
    weaponRunner: {},
    intent: { move: makeVec(0, 0, 0), fire: false, sub: false, special: false, squid: false, jump: false, throw: false },
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    match: {
      ranked: {
        mode: 'clams',
        frame: { actors: [{ id: '0:0', team: 0, alive: true, pos: [0, 0, 0] }], inputs: {} },
        rule: { state: {}, botGoal: () => currentGoal },
      },
    },
  };
  function MockBrain() {
    this.a = actor;
    this.mode = 'fight';
    this.dodgeCd = 0;
    this.jumpCd = 0;
    this._terrainStrafeFlipCd = 0.25;
    this._terrainFlipDecayTick = 4;
  }
  MockBrain.prototype.update = function (dt) {
    observed.push({ action: this._rankedAction, carry: this._rankedObjectiveCarry });
    this._terrainStrafeFlipCd = 0.23;
    this._terrainFlipDecayTick = 5;
    this._tail(dt, makeVec(0, 0, 1), 0, 0, 6, true, actor.intent);
  };
  MockBrain.prototype._steer = function () { const v = makeVec(0, 0, 1); v.lengthSq = () => v.x*v.x + v.y*v.y + v.z*v.z; return v; };
  MockBrain.prototype._tail = function () {};
  const uninstall = installRankedBots({ G, BotBrain: MockBrain });
  try {
    const brain = new MockBrain();
    brain.update(1 / 60);
    assert.deepEqual(observed[0], { action: 'carry', carry: true });
    assert.equal(brain._terrainFlipDecayTick, 4, '_terrainFlipDecayTick must be restored before steerRanked');

    currentGoal = null;
    brain.update(1 / 60);
    assert.deepEqual(observed[1], { action: null, carry: false }, 'null botGoal must clear stale _rankedAction and _rankedObjectiveCarry');
    assert.equal(brain._rankedAction, null);
    assert.equal(brain._rankedObjectiveCarry, false);
  } finally {
    uninstall();
  }
});

test('R4-28: aborting a cover bomb hold releases the sub with squid held so an airborne/timeout abort cancels instead of throwing', () => {
  const gWall = { physics: { segment: () => ({ hit: false, dist: Infinity }) } };
  let cancelCalls = 0;
  const actor = {
    alive: true, grounded: true, ink: 100, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 },
    weaponRunner: {
      rolling: false, streaming: false, aimingSub: true,
      s3SubReady: { age: 0.16, pending: false, minimum: 0.1 },
      cancelPendingInput() {
        cancelCalls++;
        this.s3SubReady = null;
        this.aimingSub = false;
      },
      catalogState: {},
    },
  };
  const brain = {
    mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0,
    _coverBomb: { phase: 'hold', yaw: 0, pitch: 0.48, holdT: 0.1, releaseT: 0 },
    _perception: { hasTarget: true, visible: false, hidden: true, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.35, muzzleClear: false, occluderBlock: 3 },
  };
  const it = { fire: false, sub: true, special: false, squid: false };

  // Leaving ground while holding cover bomb must clear _coverBomb & it.sub via legal intent only (zero engine-state mutation)
  actor.grounded = false;
  botCoverPostCombat(brain, gWall, actor, 1 / 60, makeVec(), it, 0, 0, 10, 12, false);
  assert.equal(cancelCalls, 0, 'airborne abort must not call weaponRunner.cancelPendingInput()');
  assert.equal(it.sub, false);
  // sub-ready.mjs cancels a held sub only when the release comes with squid input
  // (S3: ZL while holding R, legal in mid-air); a bare release commits the throw.
  assert.equal(it.squid, true, 'airborne abort releases the sub with squid held, so it cancels instead of throwing');
  assert.equal(brain._coverBomb, null);
  assert.equal(brain.bombCd, 0);
});

test('R4-29: catalog Stringer lob uses charge-staged speed and invalidates _lobCache when charge stage changes', () => {
  const stringerWeapon = {
    id: 's3-stringer-normal',
    kind: 'catalog',
    sourceMainActor: 'WeaponStringerNormal',
    range: 25,
    projSpeed: 231,
    catalogRecord: {
      family: 'stringer',
      sourceActor: 'WeaponStringerNormal',
      matchmakingRange: 25,
      parameters: {
        spl__WeaponStringerParam: { ChargeParam: { ChargeFrameMinCharge: 8, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 60 } },
        spl__BulletStringerParam: {
          MoveParam: {
            SpawnSpeed: 0,
            SpawnSpeedMin: 1.5,
            SpawnSpeedMid: 2.1,
            SpawnSpeedMax: 3.85,
            GoStraightToBrakeStateFrame: 3,
            BrakeAirResist: 0.14,
            BrakeGravity: 0.08,
            FreeAirResist: 0.24,
            FreeGravity: 0.16,
            BrakeToFreeVelocityXZ: 0.2,
            BrakeToFreeVelocityY: 0.2,
          },
        },
      },
    },
  };
  const profile = deriveCombatBallistics(stringerWeapon);
  assert.equal(profile.lobPhysics.isStringer, true);
  assert.ok(Math.abs(profile.lobPhysics.spawnSpeedMid - 126) < 0.01);
  assert.ok(Math.abs(profile.lobPhysics.spawnSpeedMax - 231) < 0.01);

  const wallG = {
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= 8.0 && Math.max(a.z, b.z) >= 8.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (8.0 - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= 1.35) return false;
        }
        return true;
      },
    },
  };
  const snap = { muzzleClear: false };
  // Partial charge (charge=0.5 -> 126 m/s) cannot clear wall at z=8, h=2.4 to target at z=14
  const actor = { alive: true, grounded: true, pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: stringerWeapon, weaponRunner: { charging: true, charge: 0.5 } };
  const partialRes = evaluateLobClearance(wallG, actor, { x: 0, y: 0, z: 18.5 }, profile, snap, 0, 0.08);
  assert.equal(partialRes.canLob, false, 'partial-charge stringer must not be permitted using full-charge speed');

  // Same tick+1 (within 4-tick cache window), charge reaches 1.0 (231 m/s) -> cache invalidates via speedKey and clears wall
  actor.weaponRunner.charge = 1.0;
  const fullRes = evaluateLobClearance(wallG, actor, { x: 0, y: 0, z: 18.5 }, profile, snap, 1, 0.08);
  assert.equal(fullRes.canLob, true, 'full-charge stringer must invalidate _lobCache and allow valid lob');
});

test('R4-30: uncharged Stringer can start charging over low cover, holds through ramp-up, and cancels on impassable wall', () => {
  const stringerWeapon = {
    id: 's3-stringer-normal',
    kind: 'catalog',
    sourceMainActor: 'WeaponStringerNormal',
    range: 25,
    projSpeed: 231,
    catalogRecord: {
      family: 'stringer',
      sourceActor: 'WeaponStringerNormal',
      matchmakingRange: 25,
      parameters: {
        spl__WeaponStringerParam: { ChargeParam: { ChargeFrameMinCharge: 8, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 60 } },
        spl__BulletStringerParam: {
          MoveParam: {
            SpawnSpeed: 0,
            SpawnSpeedMin: 1.5,
            SpawnSpeedMid: 2.1,
            SpawnSpeedMax: 3.85,
            GoStraightToBrakeStateFrame: 3,
            BrakeAirResist: 0.14,
            BrakeGravity: 0.08,
            FreeAirResist: 0.24,
            FreeGravity: 0.16,
            BrakeToFreeVelocityXZ: 0.2,
            BrakeToFreeVelocityY: 0.2,
          },
        },
      },
    },
  };
  const profile = deriveCombatBallistics(stringerWeapon);
  const makeWallG = (wallH) => ({
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= 2.0 && Math.max(a.z, b.z) >= 2.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (2.0 - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= wallH) return false;
        }
        return true;
      },
      segment(_a, _b, out) {
        out.hit = true; out.dist = 2.0; out.block = 2; out.normal.set(0, 0, -1);
        return out;
      },
    },
  });

  // 1. Low cover (1.0m wall at z=2m, enemy at z=18m): uncharged Stringer evaluates full-charge potential and can start charging
  const lowWallG = makeWallG(1.0);
  const actor = {
    alive: true, grounded: true, groundTeam: 1, climbing: false, ground: { hit: true, grate: false },
    pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: stringerWeapon, weaponRunner: { charging: false, charge: 0 },
  };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 18 }, muzzleClear: false, occluderBlock: 2, occluderDist: 2.0 };
  const startLob = evaluateLobClearance(lowWallG, actor, snap.pos, profile, snap, 0, 0.10);
  const startPitch = startLob.lobPitch;
  assert.equal(startLob.canLob, true, 'uncharged Stringer must evaluate full-charge potential over low cover');

  const brain = { mode: 'fight', aimYaw: 0, aimPitch: startPitch, _coverTick: 1, _perception: snap };
  const itStart = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain, lowWallG, actor, 1 / 60, makeVec(), itStart, 0, startPitch, 18, 25, false);
  assert.equal(itStart.fire, true, 'uncharged Stringer must be allowed to press fire and start charging over low cover');

  // 2. Mid-charge (charge=0.4, past 0.45s hold): live speed cannot clear yet, but full-charge will -> must hold fire, not squid-cancel
  actor.weaponRunner = { charging: true, charge: 0.4 };
  brain._coverTick = 2;
  brain._lobChargeHoldT = 0.50;
  const itMid = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain, lowWallG, actor, 1 / 60, makeVec(), itMid, 0, startPitch, 18, 25, false);
  assert.equal(snap.canLobOverCover, false, 'mid-charge live speed must still report cannot-lob to prevent early wall release');
  assert.equal(itMid.fire, true, 'mid-charge Stringer must keep charging toward feasible full-charge lob');
  assert.equal(itMid.squid, false, 'must not squid-cancel a feasible Stringer charge halfway through');

  // 3. Full charge (charge=1.0): clears low cover cleanly
  actor.weaponRunner = { charging: true, charge: 1.0 };
  const fullLob = evaluateLobClearance(lowWallG, actor, snap.pos, profile, snap, 3, startPitch);
  assert.equal(fullLob.canLob, true, 'full-charge Stringer must clear low cover');

  // 4. Tall impassable wall (4.0m at z=2m): uncharged blocked AND mid-charge past 0.45s still squid-cancels
  const tallWallG = makeWallG(4.0);
  actor.weaponRunner = { charging: false, charge: 0 };
  const tallStart = evaluateLobClearance(tallWallG, actor, snap.pos, profile, snap, 4, 0.10);
  assert.equal(tallStart.canLob, false, 'impassable tall wall must still block uncharged Stringer');

  actor.weaponRunner = { charging: true, charge: 0.4 };
  brain._coverTick = 5;
  brain._lobChargeHoldT = 0.50;
  const itTall = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain, tallWallG, actor, 1 / 60, makeVec(), itTall, 0, 0.10, 18, 25, false);
  assert.equal(itTall.fire, false, 'impassable wall must still abort Stringer charge after 0.45s');
  assert.equal(itTall.squid, true, 'impassable wall on own ink must cleanly squid-cancel');
});

test('R4-31: Stringer unified catalog lob search covers elevated cover continuation, mid-charge-only arcs, and 71/72 -> 72/72 charge completion', () => {
  const triStringer = {
    id: 's3-stringer-normal',
    kind: 'catalog',
    sourceMainActor: 'WeaponStringerNormal',
    range: 25,
    projSpeed: 231,
    catalogRecord: {
      family: 'stringer',
      sourceActor: 'WeaponStringerNormal',
      matchmakingRange: 25,
      parameters: {
        spl__WeaponStringerParam: { ChargeParam: { ChargeFrameMinCharge: 8, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 72 } },
        spl__BulletStringerParam: {
          MoveParam: {
            SpawnSpeed: 0,
            SpawnSpeedMin: 1.5,
            SpawnSpeedMid: 2.1,
            SpawnSpeedMax: 3.85,
            GoStraightToBrakeStateFrame: 3,
            BrakeAirResist: 0.14,
            BrakeGravity: 0.08,
            FreeAirResist: 0.24,
            FreeGravity: 0.16,
            BrakeToFreeVelocityXZ: 0.2,
            BrakeToFreeVelocityY: 0.2,
          },
        },
      },
    },
  };
  const profile = deriveCombatBallistics(triStringer);
  const makeWallG = (wallZ, wallH) => ({
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= wallZ && Math.max(a.z, b.z) >= wallZ && Math.abs(b.z - a.z) > 1e-6) {
          const t = (wallZ - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= wallH) return false;
        }
        return true;
      },
      segment(_a, _b, out) {
        out.hit = true; out.dist = wallZ; out.block = 2; out.normal.set(0, 0, -1);
        return out;
      },
    },
  });

  // 1. Same muzzleY/distance/pitch search between uncharged start and mid-charge continuation (1.2m wall at 1m, target at 15.25m, +2m up)
  const g1 = makeWallG(1.0, 1.2);
  const actor1 = {
    alive: true, grounded: true, groundTeam: 1, climbing: false, ground: { hit: true, grate: false },
    pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: triStringer, weaponRunner: { charging: false, charge: 0 },
  };
  const snap1 = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 2.0, z: 15.25 }, muzzleClear: false, occluderBlock: 2, occluderDist: 1.0 };
  const start1 = evaluateLobClearance(g1, actor1, snap1.pos, profile, snap1, 0, 0.05);
  assert.equal(start1.canLob, true, 'uncharged Stringer finds elevated cover lob');
  actor1.weaponRunner = { charging: true, charge: 0.35 };
  const brain1 = { mode: 'fight', aimYaw: 0, aimPitch: 0.05, _coverTick: 1, _lobChargeHoldT: 0.50, _perception: snap1 };
  const it1 = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain1, g1, actor1, 1 / 60, makeVec(), it1, 0, 0.05, 15.25, 25, false);
  assert.equal(it1.fire, true, 'continuation must use identical muzzleY/pitch search and hold charge');
  assert.equal(it1.squid, false);

  // 2. Mid-charge-only lob (6m wall h=1.12m, target at 11m same height, pitch=0): full-charge overshoots, mid-charge clears
  const g2 = makeWallG(6.0, 1.12);
  const actor2 = {
    alive: true, grounded: true, groundTeam: 1, climbing: false, ground: { hit: true, grate: false },
    pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: triStringer, weaponRunner: { charging: false, charge: 0 },
  };
  const snap2 = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 11.0 }, muzzleClear: false, occluderBlock: 2, occluderDist: 6.0 };
  const start2 = evaluateLobClearance(g2, actor2, snap2.pos, profile, snap2, 0, 0);
  assert.equal(start2.canLob, true, 'uncharged Stringer must permit starting charge when mid-charge lob clears cover');

  // 3. 71/72 -> 72/72 continuity: charge=71/72 (> 0.98) must NOT squid-cancel 1 frame before full charge
  const g3 = makeWallG(1.0, 1.4);
  const actor3 = {
    alive: true, grounded: true, groundTeam: 1, climbing: false, ground: { hit: true, grate: false },
    pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: triStringer, weaponRunner: { charging: true, charge: 71 / 72 },
  };
  const snap3 = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 10.5, z: 27.0 }, muzzleClear: false, occluderBlock: 2, occluderDist: 1.0 };
  const brain3 = { mode: 'fight', aimYaw: 0, aimPitch: 0.178, _coverTick: 0, _lobChargeHoldT: 0.90, _perception: snap3 };
  const it3 = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain3, g3, actor3, 1 / 60, makeVec(), it3, 0, 0.178, 27.0, 25, false);
  assert.equal(snap3.canLobOverCover, false, '71/72 live speed does not clear yet');
  assert.equal(it3.fire, true, '71/72 charge must keep holding for final frame instead of cancelling at 98%');
  assert.equal(it3.squid, false);
  actor3.weaponRunner.charge = 1.0;
  const full3 = evaluateLobClearance(g3, actor3, snap3.pos, profile, snap3, 1, 0.178);
  assert.equal(full3.canLob, true, '72/72 full charge clears cover');
});

test('R4-32: Stringer releases cleanly during valid mid-charge-only lob window without overshooting into squid-cancel', () => {
  const triStringer = {
    id: 's3-stringer-normal',
    kind: 'catalog',
    sourceMainActor: 'WeaponStringerNormal',
    range: 25,
    projSpeed: 231,
    catalogRecord: {
      family: 'stringer',
      sourceActor: 'WeaponStringerNormal',
      matchmakingRange: 25,
      parameters: {
        spl__WeaponStringerParam: { ChargeParam: { ChargeFrameMinCharge: 8, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 72 } },
        spl__BulletStringerParam: {
          MoveParam: {
            SpawnSpeed: 0,
            SpawnSpeedMin: 1.5,
            SpawnSpeedMid: 2.1,
            SpawnSpeedMax: 3.85,
            GoStraightToBrakeStateFrame: 3,
            BrakeAirResist: 0.14,
            BrakeGravity: 0.08,
            FreeAirResist: 0.24,
            FreeGravity: 0.16,
            BrakeToFreeVelocityXZ: 0.2,
            BrakeToFreeVelocityY: 0.2,
          },
        },
      },
    },
  };
  const profile = deriveCombatBallistics(triStringer);
  const makeWallG = (wallZ, wallH) => ({
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= wallZ && Math.max(a.z, b.z) >= wallZ && Math.abs(b.z - a.z) > 1e-6) {
          const t = (wallZ - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= wallH) return false;
        }
        return true;
      },
      segment(_a, _b, out) {
        out.hit = true; out.dist = wallZ; out.block = 2; out.normal.set(0, 0, -1);
        return out;
      },
    },
  });

  // 11m target behind 6m wall (h=1.12m): mid-charge clears cover, full-charge overshoots
  const wallG = makeWallG(6.0, 1.12);
  const actor = {
    alive: true, grounded: true, groundTeam: 1, climbing: false, ground: { hit: true, grate: false },
    pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: triStringer, weaponRunner: { charging: false, charge: 0 },
  };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 11.0 }, muzzleClear: false, occluderBlock: 2, occluderDist: 6.0 };
  const brain = { mode: 'fight', aimYaw: 0, aimPitch: 0.16, _coverTick: 0, _perception: snap };

  let releasedAtFrame = -1;
  let squidCancelled = false;
  for (let f = 0; f <= 60; f++) {
    brain._coverTick = f;
    const it = { fire: true, sub: false, special: false, squid: false };
    const aim = botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), it, 0, 0, 11.0, 25, false);
    if (aim && Number.isFinite(aim.wantPitch)) {
      brain.aimPitch += (aim.wantPitch - brain.aimPitch) * 0.45;
    }
    if (it.squid) { squidCancelled = true; break; }
    if (!actor.weaponRunner.charging) {
      if (it.fire) { actor.weaponRunner.charging = true; actor.weaponRunner.charge = 1 / 72; }
    } else if (!it.fire) {
      assert.equal(canCatalogLobAtPitch(wallG, actor, snap.pos, profile, brain.aimPitch), true, 'release frame live trajectory must clear cover');
      releasedAtFrame = f;
      break;
    } else {
      actor.weaponRunner.charge = Math.min(1, actor.weaponRunner.charge + 1 / 72);
    }
  }
  assert.equal(squidCancelled, false, 'mid-charge-only Stringer lob must never overshoot into squid-cancel');
  assert.ok(releasedAtFrame >= 30 && releasedAtFrame <= 45, `expected clean mid-charge release around 30..45F, got ${releasedAtFrame}`);

  // Negative guards:
  // (a) Unconverged aimPitch at 30F must hold fire
  actor.weaponRunner = { charging: true, charge: 30 / 72 };
  brain.aimPitch = 0.0;
  brain._coverTick = 100;
  const itHold = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), itHold, 0, 0, 11.0, 25, false);
  assert.equal(itHold.fire, true, 'must hold charge while aimPitch is not converged');

  // (b) Unoccluded Stringer (muzzleClear === true) must not be early-released
  const openSnap = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 13.0 }, muzzleClear: true, occluderBlock: -1, occluderDist: Infinity };
  brain._perception = openSnap;
  brain.aimPitch = 0.08;
  brain._coverTick = 101;
  const itOpen = { fire: true, sub: false, special: false, squid: false };
  botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), itOpen, 0, 0.08, 13.0, 25, false);
  assert.equal(itOpen.fire, true, 'unoccluded Stringer must keep normal distance-based charge');
});

test('R4-33: botCoverPostCombat adopts lower verified lobPitch, waits when curPitch is too high, and enforces cached lobPitch', () => {
  const slosherWeapon = {
    id: 'slosher',
    kind: 'catalog',
    sourceMainActor: 'WeaponSlosherStrong',
    range: 14,
    catalogRecord: {
      family: 'slosher',
      sourceActor: 'WeaponSlosherStrong',
      matchmakingRange: 14,
      parameters: {
        UnitGroupParam: {
          Unit: [{
            SpawnSpeedGround: 1.22,
            AddSpawnSpeedYRateByXZ: 0.1,
            SpawnRotateXDegree: 0,
            MoveParam: {
              GoStraightToBrakeStateFrame: 2,
              GoStraightStateEndMaxSpeed: 10,
              BrakeToFreeStateFrame: 1,
              BrakeAirResist: 0.10,
              BrakeGravity: 0.04,
              FreeAirResist: 0.12,
              FreeGravity: 0.05,
              BrakeToFreeVelocityXZ: 20,
              BrakeToFreeVelocityY: 10,
            },
          }],
        },
      },
    },
  };
  const wallG = {
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= 2.5 && Math.max(a.z, b.z) >= 2.5 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (2.5 - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= 1.5) return false;
        }
        return true;
      },
      segment(_a, _b, out) {
        out.hit = true; out.dist = 2.5; out.block = 1; out.normal.set(0, 0, -1);
        return out;
      },
    },
  };
  const actor = { alive: true, grounded: true, pos: { x: 0, y: 0, z: 0 }, slot: 0, weapon: slosherWeapon, weaponRunner: {} };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 10.0 }, muzzleClear: false, occluderBlock: 1, occluderDist: 2.5 };
  const brain = { mode: 'fight', aimYaw: 0, aimPitch: 0.60, _coverTick: 0, _perception: snap };

  // Proposed wantPitch=0.60 fails; verified lower candidate 0.45 succeeds -> must adopt 0.45 and hold fire while curPitch settles down
  const itWait = { fire: true, sub: false, special: false, squid: false };
  const aimWait = botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), itWait, 0, 0.60, 10.0, 14, false);
  assert.ok(aimWait && Math.abs(aimWait.wantPitch - 0.45) < 1e-4, `must adopt lower verified lobPitch 0.45, got ${aimWait?.wantPitch}`);
  assert.equal(itWait.fire, false, 'must hold fire while curPitch (0.60) is above verified lobPitch (0.45)');
  assert.ok(brain._lobAimWaitT > 0);

  // Cache-hit tick (tick=1, age<4) with elevated wantPitch=0.60 still enforces cached 0.45 and waits until curPitch settles
  brain._coverTick = 1;
  const itCache = { fire: true, sub: false, special: false, squid: false };
  const aimCache = botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), itCache, 0, 0.60, 10.0, 14, false);
  assert.ok(aimCache && Math.abs(aimCache.wantPitch - 0.45) < 1e-4, 'cached lobPitch must override higher wantPitch');
  assert.equal(itCache.fire, false);

  // Once aimPitch converges downward to 0.45, fire is permitted
  brain.aimPitch = 0.45;
  brain._coverTick = 4;
  const itFire = { fire: true, sub: false, special: false, squid: false };
  const aimFire = botCoverPostCombat(brain, wallG, actor, 1 / 60, makeVec(), itFire, 0, 0.60, 10.0, 14, false);
  assert.ok(aimFire && Math.abs(aimFire.wantPitch - 0.45) < 1e-4);
  assert.equal(itFire.fire, true, 'fire permitted once curPitch converges downward to verified lobPitch');
  assert.equal(brain._lobAimWaitT, 0);
});

test('R4-34: uncommitted cover-bomb holds are cancelled by a squid-held release (intent only) on ranked reset, target loss, _footPaint, and aim-phase aborts while preserving confirmed release', () => {
  const makeState = (phase = 'aim', pending = false) => {
    let cancelCalls = 0;
    const intent = { fire: false, sub: true, special: false, squid: false };
    const actor = {
      alive: true, grounded: true, climbing: false, ink: 100, pos: { x: 0, y: 0, z: 0 },
      weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 },
      intent,
      weaponRunner: {
        aimingSub: true,
        s3SubReady: { age: 0.08, pending, minimum: 0.1 },
        cancelPendingInput() {
          cancelCalls++;
          this.s3SubReady = null;
          this.aimingSub = false;
        },
      },
    };
    const brain = {
      a: actor, mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0, target: { alive: true, pos: { x: 0, y: 0, z: 10 } },
      _coverTargetRef: null,
      _coverBomb: { phase, yaw: 0, pitch: 0.48, holdT: 0.05, releaseT: 0, targetX: 0, targetY: 0, targetZ: 10 },
      _perception: { hasTarget: true, visible: false, hidden: true, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.35 },
    };
    brain._coverTargetRef = brain.target;
    return { actor, brain, intent, getCancelCalls: () => cancelCalls };
  };

  // 1. Ranked objective handoff (botCoverResetSteerState) cancels uncommitted 'aim' hold via legal intent only
  const s1 = makeState('aim', false);
  botCoverResetSteerState(s1.brain);
  assert.equal(s1.getCancelCalls(), 0, 'botCoverResetSteerState must not call cancelPendingInput()');
  assert.equal(s1.brain._coverBomb, null);
  assert.equal(s1.intent.sub, false);
  assert.equal(s1.intent.squid, true, 'grounded solid-floor cancel must use legal human squid intent');

  // 2. Confirmed 'release' throw with pending=true must NOT be cancelled by same-tick botCoverPreTailClearance
  const s2 = makeState('release', true);
  s2.intent.sub = false;
  botCoverPreTailClearance(s2.brain, { physics: {} }, s2.actor, 1 / 60, makeVec(), s2.intent);
  assert.equal(s2.getCancelCalls(), 0, 'confirmed release throw must not be cancelled during normal duel tick');
  assert.equal(s2.actor.weaponRunner.s3SubReady.pending, true);

  // 3. Target loss in botCoverUpdatePerception cancels uncommitted 'aim' hold via legal intent only
  const s3 = makeState('aim', false);
  s3.brain._perception = null;
  s3.brain.target = null;
  botCoverUpdatePerception(s3.brain, { physics: { segment: (_a, _b, out) => { out.hit = false; return out; } } }, s3.actor, 1 / 60);
  assert.equal(s3.getCancelCalls(), 0, 'target loss must not call cancelPendingInput()');
  assert.equal(s3.brain._coverBomb, null);
  assert.equal(s3.intent.sub, false);
  assert.equal(s3.intent.squid, true);

  // 4. _footPaint clobbering it.sub = false before _tail clears uncommitted 'aim' hold in botCoverPreTailClearance
  const s4 = makeState('aim', false);
  s4.intent.sub = false;
  botCoverPreTailClearance(s4.brain, { physics: {} }, s4.actor, 1 / 60, makeVec(), s4.intent);
  assert.equal(s4.getCancelCalls(), 0, 'botCoverPreTailClearance must not call cancelPendingInput()');
  assert.equal(s4.brain._coverBomb, null);
  assert.equal(s4.intent.sub, false);

  // 5. Real 'aim'-phase abort on climbing/special in evaluateCoverBombTactic clears _coverBomb without engine mutation
  const s5 = makeState('aim', false);
  s5.actor.climbing = true;
  evaluateCoverBombTactic(s5.brain, { physics: {} }, s5.actor, s5.brain._perception, s5.intent, 1 / 60);
  assert.equal(s5.getCancelCalls(), 0, 'climbing abort must not call cancelPendingInput()');
  assert.equal(s5.brain._coverBomb, null);
  assert.equal(s5.intent.sub, false);
});

test('R4-35: cover bomb re-validates live release position, velocity, and throwVelocity before committing throw', () => {
  const gWall = {
    physics: {
      segment(a, b, out) {
        const r = out || { normal: makeVec() };
        if (Math.min(a.z, b.z) <= 5.0 && Math.max(a.z, b.z) >= 5.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (5.0 - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= 2.2) {
            r.hit = true; r.dist = 5.0; r.block = 3; r.normal.set(0, 0, -1);
            return r;
          }
        }
        r.hit = false; r.dist = Infinity; r.block = -1; r.normal.set(0, 0, 0);
        return r;
      },
    },
  };
  const makeBombCase = () => {
    let cancelCalls = 0;
    const actor = {
      alive: true, grounded: true, ink: 100, pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 },
      weapon: { id: 'shooter', sub: 'bomb', subInkCost: 70 },
      weaponRunner: {
        aimingSub: false, s3SubReady: null,
        cancelPendingInput() { cancelCalls++; this.s3SubReady = null; this.aimingSub = false; },
      },
    };
    const brain = {
      mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0,
      _perception: { hasTarget: true, visible: false, hidden: true, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.35, muzzleClear: false, occluderBlock: 3 },
    };
    const it = { fire: false, sub: false, special: false, squid: false };
    return { actor, brain, it, getCancelCalls: () => cancelCalls };
  };

  // Case A: Position shift closer to wall before release -> release arc clips wall -> abort & refund bombCd
  const cA = makeBombCase();
  const pA = evaluateCoverBombTactic(cA.brain, gWall, cA.actor, cA.brain._perception, cA.it, 1 / 60);
  assert.ok(Number.isFinite(pA) && cA.brain._coverBomb?.phase === 'aim');
  cA.actor.pos.z = 4.2; // moved right up against the 2.2m wall at z=5
  cA.actor.weaponRunner.aimingSub = true;
  cA.actor.weaponRunner.s3SubReady = { age: 0.1, pending: false };
  cA.brain.aimYaw = cA.brain._coverBomb.yaw;
  cA.brain.aimPitch = cA.brain._coverBomb.pitch;
  evaluateCoverBombTactic(cA.brain, gWall, cA.actor, cA.brain._perception, cA.it, 1 / 60);
  assert.equal(cA.getCancelCalls(), 0, 'moved-behind-wall abort must use legal intent only, never cancelPendingInput()');
  assert.equal(cA.it.sub, false);
  assert.equal(cA.it.squid, true);
  assert.equal(cA.brain._coverBomb, null);
  assert.equal(cA.brain.bombCd, 0, 'aborted release must not consume bombCd');

  // Case B: High lateral velocity at release -> landing shifts >3.2m off target -> abort via legal intent
  const cB = makeBombCase();
  const pB = evaluateCoverBombTactic(cB.brain, gWall, cB.actor, cB.brain._perception, cB.it, 1 / 60);
  assert.ok(Number.isFinite(pB) && cB.brain._coverBomb?.phase === 'aim');
  cB.actor.vel.x = 12; // lateral throw drift
  cB.actor.weaponRunner.aimingSub = true;
  cB.actor.weaponRunner.s3SubReady = { age: 0.1, pending: false };
  cB.brain.aimYaw = cB.brain._coverBomb.yaw;
  cB.brain.aimPitch = cB.brain._coverBomb.pitch;
  evaluateCoverBombTactic(cB.brain, gWall, cB.actor, cB.brain._perception, cB.it, 1 / 60);
  assert.equal(cB.getCancelCalls(), 0, 'velocity-shifted abort must use legal intent only, never cancelPendingInput()');
  assert.equal(cB.it.sub, false);
  assert.equal(cB.it.squid, true);
  assert.equal(cB.brain._coverBomb, null);
  assert.equal(cB.brain.bombCd, 0);
});

test('R4-36: rankedUpdate preserves adopted native movement/cooldown progress on dodgedThisTick while restoring before steerRanked on non-dodge ticks', async () => {
  const { installRankedBots } = await import('../runtime/ranked/bots.mjs');
  let steerCalls = 0;
  let observedBeforeSteer = null;
  let doDodge = true;
  const actor = {
    slot: 0, team: 0, alive: true, grounded: true, hp: 70, ink: 100,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { kind: 'shooter', range: 12 },
    weaponRunner: {},
    intent: { move: makeVec(0, 0, 0), fire: false, sub: false, special: false, squid: false, jump: false, throw: false },
  };
  const G = {
    PLAYER: { hp: 100, inkMax: 100 },
    match: {
      ranked: {
        mode: 'zones',
        frame: { actors: [{ id: '0:0', team: 0, alive: true, pos: [0, 0, 0] }], inputs: {} },
        rule: { state: {}, botGoal: () => ({ action: 'paint', pos: [0, 0, 15] }) },
      },
    },
  };
  function MockBrain() {
    this.a = actor;
    this.mode = 'fight';
    this.dodgeCd = 0;
    this.jumpCd = 0.50;
    this._lastStepX = 1.0;
    this._lastStepZ = 2.0;
    this.noProg = 0.15;
    this._wallEscapeT = 0.30;
    this._wallHoldT = 0.25;
    this._terrainStrafeFlipCd = 0.20;
    this._terrainFlipDecayTick = 9;
  }
  MockBrain.prototype.update = function (dt) {
    this._lastStepX = 1.5;
    this._lastStepZ = 2.5;
    this.noProg = 0;
    this._wallEscapeT = 0.25;
    this._wallHoldT = 0.20;
    this._terrainStrafeFlipCd = 0.15;
    this._terrainFlipDecayTick = 10;
    this.jumpCd = 0.35;
    if (doDodge) {
      this.dodgeCd = 2.0;
      actor.intent.jump = true;
    } else {
      actor.intent.jump = false;
    }
    this._tail(dt, makeVec(0.8, 0, 0.6), 0, 0, 10, true, actor.intent);
  };
  MockBrain.prototype._steer = function () {
    steerCalls++;
    observedBeforeSteer = {
      wallEscapeT: this._wallEscapeT,
      wallHoldT: this._wallHoldT,
      flipCd: this._terrainStrafeFlipCd,
      flipTick: this._terrainFlipDecayTick,
      jumpCd: this.jumpCd,
    };
    const v = makeVec(0, 0, 1); v.lengthSq = () => v.x*v.x + v.y*v.y + v.z*v.z; return v;
  };
  MockBrain.prototype._tail = function () {};
  const uninstall = installRankedBots({ G, BotBrain: MockBrain });
  try {
    // Tick 1: dodgedThisTick early return preserves adopted native progress & cooldowns
    const brain = new MockBrain();
    brain.update(0.05);
    assert.equal(steerCalls, 0, 'dodgedThisTick must skip steerRanked');
    assert.equal(brain._lastStepX, 1.5);
    assert.equal(brain._lastStepZ, 2.5);
    assert.equal(brain.noProg, 0);
    assert.equal(brain._wallEscapeT, 0.25);
    assert.equal(brain._wallHoldT, 0.20);
    assert.equal(brain._terrainStrafeFlipCd, 0.15);
    assert.equal(brain._terrainFlipDecayTick, 10);
    assert.equal(brain.jumpCd, 0.35);

    // Tick 2: non-dodge tick restores pre-native state before steerRanked (no double decay)
    doDodge = false;
    brain._wallEscapeT = 0.30;
    brain._wallHoldT = 0.25;
    brain._terrainStrafeFlipCd = 0.20;
    brain._terrainFlipDecayTick = 9;
    brain.jumpCd = 0.50;
    brain.update(0.05);
    assert.equal(steerCalls, 1);
    assert.equal(observedBeforeSteer.wallEscapeT, 0.30);
    assert.equal(observedBeforeSteer.wallHoldT, 0.25);
    assert.equal(observedBeforeSteer.flipCd, 0.20);
    assert.equal(observedBeforeSteer.flipTick, 9);
    assert.ok(Math.abs(observedBeforeSteer.jumpCd - 0.45) < 1e-6);
  } finally {
    uninstall();
  }
});

test('R4-37: open unlaunched Brella canopy stays protected during PEEK_OUT and SHOOT re-peek while preserving intentional release and launched suppression', () => {
  const G = {
    physics: {
      los: () => true,
      segment: (_a, _b, out) => { out.hit = false; out.dist = Infinity; return out; },
    },
    level: {
      blocks: [{ solid: true, center: { x: 0, y: 1.0, z: 2.0 }, half: { x: 0.8, y: 1.0, z: 0.3 }, axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }], aabbMax: { x: 0.8, y: 2.0, z: 2.3 } }],
      groundHeight: () => 0,
    },
  };
  const actor = { alive: true, grounded: true, hp: 100, ink: 80, pos: { x: 0, y: 0, z: 0 }, weaponRunner: {} };
  const profile = { family: 'brella', isChargeWeapon: false, isLobCapable: false, effectiveRange: 11 };
  const snap = { hasTarget: true, visible: true, hidden: false, pos: { x: 0, y: 0, z: 8 }, muzzleClear: false, occluderBlock: 0, occluderDist: 2.0 };
  const brain = { mode: 'fight' };

  // 1. OPEN -> PEEK_OUT tick 1 & tick 2 with open unlaunched canopy
  const it1 = { fire: true, sub: false, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(), it1, snap, profile, { brellaCanopyOpen: true });
  assert.equal(brain._coverState.state, 'PEEK_OUT');
  assert.equal(it1.fire, true);

  const it2 = { fire: true, sub: false, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(), it2, snap, profile, { brellaCanopyOpen: true });
  assert.equal(brain._coverState.state, 'PEEK_OUT');
  assert.equal(it2.fire, true, 'PEEK_OUT must keep open unlaunched Brella canopy raised');
  assert.equal(brain._coverState.suppressFire, false);

  // 2. SHOOT with shotBlocked must keep open unlaunched Brella canopy raised
  brain._coverState.state = 'SHOOT';
  brain._coverState.stateT = 0.05;
  const itShoot = { fire: true, sub: false, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(), itShoot, snap, profile, { brellaCanopyOpen: true });
  assert.equal(itShoot.fire, true, 'SHOOT re-peek must keep open unlaunched Brella canopy raised');
  assert.equal(brain._coverState.suppressFire, false);

  // 3. Weapon-intentional release (it.fire === false) must remain false
  const itRel = { fire: false, sub: false, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(), itRel, snap, profile, { brellaCanopyOpen: true });
  assert.equal(itRel.fire, false, 'must never force it.fire=true when weapon intentionally released');

  // 4. Launched/closed Brella (brellaCanopyOpen: false) is suppressed normally in PEEK_OUT
  const itClosed = { fire: true, sub: false, squid: false };
  evaluateCoverPeek(brain, G, actor, 1 / 60, makeVec(), itClosed, snap, profile, { brellaCanopyOpen: false });
  assert.equal(itClosed.fire, false, 'launched/closed Brella must still be wall-clip suppressed');
  assert.equal(brain._coverState.suppressFire, true);
});

test('R4-38: production S3 fidelityThrowVelocity cover bomb uses per-frame air drag so 5-17m cover throws succeed and re-validate', () => {
  const gS3 = {
    projectiles: {
      throwVelocity(actorProxy, speed, out) {
        return fidelityThrowVelocity(actorProxy, 'bomb', out, speed);
      },
    },
    physics: {
      segment(a, b) {
        // Low solid wall at z=6.0, height 2.2m (clears over top on lobbed bomb arc)
        if (Math.min(a.z, b.z) <= 6.0 && Math.max(a.z, b.z) >= 6.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (6.0 - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= 2.2) return { hit: true, dist: 1 };
        }
        return { hit: false, dist: Infinity };
      },
    },
  };

  for (const dist of [8.5, 11.5, 16.0]) {
    const actor = {
      alive: true, grounded: true, ink: 100,
      pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 },
      aimYaw: 0, aimPitch: 0,
      s3: { modifiers: { subPower: 1 } },
      weapon: { sub: 'bomb', subInkCost: 70 },
      weaponRunner: { rolling: false, streaming: false, aimingSub: false, catalogState: {} },
    };
    const brain = { mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0 };
    const snap = {
      hidden: true,
      lastSeenPos: { x: 0, y: 0, z: dist },
      lastSeenAge: 0.4,
      muzzleClear: false,
      occluderBlock: 1,
    };
    const it = { fire: false, sub: false, special: false, squid: false };

    const initPitch = evaluateCoverBombTactic(brain, gS3, actor, snap, it, 1 / 60);
    assert.ok(Number.isFinite(initPitch), `S3 cover bomb must initiate at dist=${dist}m`);
    assert.equal(it.sub, true);
    assert.equal(brain._coverBomb.phase, 'aim');

    // Converge aim and arm sub -> must pass release-time re-validation and release
    brain.aimYaw = brain._coverBomb.yaw;
    brain.aimPitch = initPitch;
    actor.weaponRunner.aimingSub = true;
    const relPitch = evaluateCoverBombTactic(brain, gS3, actor, snap, it, 1 / 60);
    assert.ok(Number.isFinite(relPitch), `S3 cover bomb must release after re-validation at dist=${dist}m`);
    assert.equal(it.sub, false);
    assert.equal(brain._coverBomb.phase, 'release');
    assert.equal(brain.bombCd, 5.5);
  }
});

test('R4-39: mid-charge-only Stringer checks actual firing curYaw clearance before releasing near adjacent tall wall', () => {
  const stringerWeapon = {
    id: 's3-stringer-normal',
    kind: 'catalog',
    sourceMainActor: 'WeaponStringerNormal',
    range: 25,
    projSpeed: 231,
    catalogRecord: {
      family: 'stringer',
      sourceActor: 'WeaponStringerNormal',
      matchmakingRange: 25,
      parameters: {
        spl__WeaponStringerParam: { ChargeParam: { ChargeFrameMinCharge: 8, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 60 } },
        spl__BulletStringerParam: {
          MoveParam: {
            SpawnSpeed: 0,
            SpawnSpeedMin: 1.5,
            SpawnSpeedMid: 2.1,
            SpawnSpeedMax: 3.85,
            GoStraightToBrakeStateFrame: 3,
            BrakeAirResist: 0.14,
            BrakeGravity: 0.08,
            FreeAirResist: 0.24,
            FreeGravity: 0.16,
            BrakeToFreeVelocityXZ: 0.2,
            BrakeToFreeVelocityY: 0.2,
          },
        },
      },
    },
  };
  const profile = deriveCombatBallistics(stringerWeapon);
  // Wall at z=6.0: low (h=1.9m) on straight line (x <= 0.35), tall (h=6.0m) on side (x > 0.35),
  // plus ceiling at z=6.0 (y >= 3.1m) so full-charge cannot lob while mid-charge along x=0 can.
  const gEdge = {
    physics: {
      los(a, b) {
        if (Math.min(a.z, b.z) <= 6.0 && Math.max(a.z, b.z) >= 6.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (6.0 - a.z) / (b.z - a.z);
          const xAt = a.x + (b.x - a.x) * t;
          const yAt = a.y + (b.y - a.y) * t;
          if (xAt > 0.35 && yAt <= 6.0) return false;
          if (yAt <= 1.9 || yAt >= 3.1) return false;
        }
        return true;
      },
    },
  };
  const actor = {
    alive: true, grounded: true, pos: { x: 0, y: 0, z: 0 }, slot: 0,
    weapon: stringerWeapon,
    weaponRunner: { charging: true, charge: 0.5 },
  };
  const targetPos = { x: 0, y: 0, z: 10.5 };
  // Along straight line (yaw=0), mid-charge pitch 0.24 clears the low wall; along curYaw=0.10 (xAt ~ 0.6m > 0.35), it hits the tall adjacent wall.
  assert.equal(canCatalogLobAtPitch(gEdge, actor, targetPos, profile, 0.20, 0), true, 'straight-line yaw=0 should clear low wall');
  assert.equal(canCatalogLobAtPitch(gEdge, actor, targetPos, profile, 0.20, 0.10), false, 'offset curYaw=0.10 must be blocked by adjacent tall wall');
});

test('R4-40: botCoverResetSteerState cancels an uncommitted release-phase cover bomb (squid-held release) before steerRanked overwrites aim', () => {
  let cancelCalls = 0;
  const actor = {
    alive: true, grounded: true, ink: 100,
    pos: { x: 0, y: 0, z: 0 },
    intent: { fire: false, sub: false, special: false, squid: false },
    weaponRunner: {
      aimingSub: true,
      s3SubReady: { age: 0.15, pending: false, minimum: 0.1 },
      cancelPendingInput() {
        cancelCalls++;
        this.s3SubReady = null;
        this.aimingSub = false;
      },
    },
  };
  const brain = {
    a: actor,
    bombCd: 5.5,
    _coverBomb: { phase: 'release', yaw: 0.1, pitch: 0.48, holdT: 0.12, releaseT: 0, targetX: 0, targetY: 0, targetZ: 12 },
  };

  actor.intent.sub = true;
  botCoverResetSteerState(brain);
  assert.equal(cancelCalls, 0, 'ranked handoff must never call weaponRunner.cancelPendingInput() or abort committed release');
  assert.equal(brain._coverBomb, null, 'non-pending release wrapper is cleared cleanly');
  assert.equal(actor.intent.sub, false);
  assert.equal(actor.intent.squid, true, 'the uncommitted release is cancelled before ranked steering takes the aim');
  assert.equal(brain.bombCd, 5.5, 'cancelling the release does not refund bombCd');

  // A release the engine already committed is left to finish.
  const committed = { ...actor, intent: { fire: false, sub: false, special: false, squid: false },
    weaponRunner: { ...actor.weaponRunner, s3SubReady: { age: 0.2, pending: true, minimum: 0.1 } } };
  const brain2 = { a: committed, bombCd: 5.5, _coverBomb: { phase: 'release', yaw: 0.1, pitch: 0.48, holdT: 0.12, releaseT: 0 } };
  botCoverResetSteerState(brain2);
  assert.notEqual(brain2._coverBomb, null, 'pending release keeps its wrapper');
  assert.equal(committed.intent.squid, false, 'pending release is not cancelled');

  // Thrown and finished (no sub-ready state): only the wrapper is cleared.
  const done = { ...actor, intent: { fire: false, sub: false, special: false, squid: false },
    weaponRunner: { ...actor.weaponRunner, s3SubReady: null } };
  const brain3 = { a: done, bombCd: 5.5, _coverBomb: { phase: 'release', yaw: 0.1, pitch: 0.48, holdT: 0.12, releaseT: 0 } };
  botCoverResetSteerState(brain3);
  assert.equal(brain3._coverBomb, null);
  assert.equal(done.intent.squid, false, 'no stray squid tap after the throw');
});

test('R4-41: S3 cover bomb applies per-sub speed/3-axis drag (fizzy/torpedo) and modifiers.subPower gear scaling', () => {
  const observedSpeeds = [];
  const gS3 = {
    projectiles: {
      throwVelocity(actorProxy, speed, out) {
        observedSpeeds.push(speed);
        return fidelityThrowVelocity(actorProxy, 'bomb', out, speed);
      },
    },
    physics: {
      segment(a, b, out) {
        if (out) { out.hit = false; out.dist = Infinity; }
        // Low solid wall at z=6.0, height 2.0m
        if (Math.min(a.z, b.z) <= 6.0 && Math.max(a.z, b.z) >= 6.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (6.0 - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= 2.0) {
            if (out) { out.hit = true; out.dist = 1; }
            return out || { hit: true, dist: 1 };
          }
        }
        return out || { hit: false, dist: Infinity };
      },
    },
  };

  // 1. Fizzy Bomb (base 81.6 m/s, 3-axis drag): at dist=14m, pitch=0.25 overshoots (~19.4m), must pick higher pitch (>= 0.72)
  const fizzyActor = {
    alive: true, grounded: true, ink: 100,
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 },
    aimYaw: 0, aimPitch: 0,
    s3: { modifiers: { subPower: 1 } },
    weapon: { sub: 'fizzy', subInkCost: 60 },
    weaponRunner: { rolling: false, streaming: false, aimingSub: false, catalogState: {} },
  };
  const fizzyBrain = { mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0 };
  const snap14 = { hidden: true, lastSeenPos: { x: 0, y: 0, z: 14.0 }, lastSeenAge: 0.4, muzzleClear: false, occluderBlock: 1 };
  const itFizzy = { fire: false, sub: false, special: false, squid: false };
  const fizzyPitch = evaluateCoverBombTactic(fizzyBrain, gS3, fizzyActor, snap14, itFizzy, 1 / 60);
  assert.ok(Number.isFinite(fizzyPitch), 'fizzy cover bomb must find valid pitch for 14m target');
  assert.ok(fizzyPitch >= 0.70, `fizzy at 14m must reject 0.25 overshoot and choose higher pitch, got ${fizzyPitch}`);
  assert.ok(observedSpeeds.some(s => Math.abs(s - 81.6) < 0.01), 'fizzy must pass 81.6 m/s to throwVelocity');

  // 2. Splat Bomb with Sub Power Up (modifiers.subPower = 1.35): must pass scaled speed (67.2 * 1.35)
  observedSpeeds.length = 0;
  const spuActor = {
    alive: true, grounded: true, ink: 100,
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 },
    aimYaw: 0, aimPitch: 0,
    s3: { modifiers: { subPower: 1.35 } },
    weapon: { sub: 'bomb', subInkCost: 70 },
    weaponRunner: { rolling: false, streaming: false, aimingSub: false, catalogState: {} },
  };
  const spuBrain = { mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0 };
  const itSpu = { fire: false, sub: false, special: false, squid: false };
  const spuPitch = evaluateCoverBombTactic(spuBrain, gS3, spuActor, snap14, itSpu, 1 / 60);
  assert.ok(Number.isFinite(spuPitch), 'Sub Power Up bomb must find steeper valid pitch for 14m target');
  assert.ok(spuPitch > 0.48, `Sub Power Up 1.35x at 14m must reject flat 0.25/0.48 overshoot, got ${spuPitch}`);
  assert.ok(observedSpeeds.some(s => Math.abs(s - 67.2 * 1.35) < 0.01), 'must scale throwSpeed by modifiers.subPower');

  // 3. pointSensor is excluded from cover bombs
  const psActor = { ...fizzyActor, weapon: { sub: 'pointSensor', subInkCost: 45 } };
  const psBrain = { mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0 };
  const itPs = { fire: false, sub: false, special: false, squid: false };
  assert.equal(evaluateCoverBombTactic(psBrain, gS3, psActor, snap14, itPs, 1 / 60), null, 'pointSensor must be excluded from cover bombs');
});

test('R4-42: S3 cover bomb rejects unreachable elevated targets and reuses scratch Hit in physics.segment', () => {
  const seenOuts = new Set();
  const gOpen = {
    projectiles: {
      throwVelocity(actorProxy, speed, out) {
        return fidelityThrowVelocity(actorProxy, 'bomb', out, speed);
      },
    },
    physics: {
      segment(_a, _b, out) {
        seenOuts.add(out);
        if (out) { out.hit = false; out.dist = Infinity; }
        return out || { hit: false, dist: Infinity };
      },
    },
  };
  const actor = {
    alive: true, grounded: true, ink: 100,
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 },
    aimYaw: 0, aimPitch: 0,
    s3: { modifiers: { subPower: 1 } },
    weapon: { sub: 'bomb', subInkCost: 70 },
    weaponRunner: { rolling: false, streaming: false, aimingSub: false, catalogState: {} },
  };

  // 1. Target at y=100m is physically unreachable at all candidate pitches -> must return null
  const bUnreach = { mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0 };
  const snapHigh = { hidden: true, lastSeenPos: { x: 0, y: 100.0, z: 14.0 }, lastSeenAge: 0.4, muzzleClear: false, occluderBlock: 1 };
  const itHigh = { fire: false, sub: false, special: false, squid: false };
  assert.equal(evaluateCoverBombTactic(bUnreach, gOpen, actor, snapHigh, itHigh, 1 / 60), null, 'unreachable y=100m target must be rejected');

  // 2. Target at y=11.0m, z=13.0m: pitch=0.25 apex is 9.21m (unreachable), must reject 0.25 and pick >= 0.48
  const bMid = { mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0 };
  const snapMid = { hidden: true, lastSeenPos: { x: 0, y: 11.0, z: 13.0 }, lastSeenAge: 0.4, muzzleClear: false, occluderBlock: 1 };
  const itMid = { fire: false, sub: false, special: false, squid: false };
  const midPitch = evaluateCoverBombTactic(bMid, gOpen, actor, snapMid, itMid, 1 / 60);
  assert.ok(Number.isFinite(midPitch) && midPitch >= 0.48, `elevated y=11m target must reject pitch=0.25 (apex 9.21m) and select >=0.48, got ${midPitch}`);

  // 3. physics.segment must receive a single reused non-undefined scratch Hit object (zero per-call Hit allocation)
  assert.equal(seenOuts.size, 1, 'isBombSegmentClear must reuse one module-level scratch Hit');
  assert.equal(seenOuts.has(undefined), false, 'isBombSegmentClear must never pass undefined to physics.segment');
});

test('R4-43: _bombHit scratch supports real Physics.raycast vector ops on wall hit and dragY applies after gravity', () => {
  let raycastWallHits = 0;
  const gRealHit = {
    projectiles: {
      throwVelocity(actorProxy, speed, out) {
        return fidelityThrowVelocity(actorProxy, 'bomb', out, speed);
      },
    },
    physics: {
      segment(a, b, out) {
        if (Math.min(a.z, b.z) <= 6.0 && Math.max(a.z, b.z) >= 6.0 && Math.abs(b.z - a.z) > 1e-6) {
          const t = (6.0 - a.z) / (b.z - a.z);
          if (a.y + (b.y - a.y) * t <= 8.0) {
            raycastWallHits++;
            // Mirrors inkwave-public/src/game/physics.js:69-70 exact call chain on solid hit
            out.hit = true;
            out.dist = 1.0;
            out.point.copy(a).addScaledVector({ x: 0, y: 0, z: 1 }, 1.0);
            out.normal.copy({ x: 0, y: 0, z: 1 }).multiplyScalar(-1);
            return out;
          }
        }
        out.hit = false;
        out.dist = Infinity;
        return out;
      },
    },
  };
  const actor = {
    alive: true, grounded: true, ink: 100,
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 },
    aimYaw: 0, aimPitch: 0,
    s3: { modifiers: { subPower: 1 } },
    weapon: { sub: 'bomb', subInkCost: 70 },
    weaponRunner: { rolling: false, streaming: false, aimingSub: false, catalogState: {} },
  };
  const brain = { mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0 };
  const snap = { hidden: true, lastSeenPos: { x: 0, y: 0, z: 14.0 }, lastSeenAge: 0.4, muzzleClear: false, occluderBlock: 1 };
  const it = { fire: false, sub: false, special: false, squid: false };
  // Must not throw TypeError when Physics.raycast writes hit.point / hit.normal via addScaledVector & multiplyScalar
  const pitch = evaluateCoverBombTactic(brain, gRealHit, actor, snap, it, 1 / 60);
  assert.ok(raycastWallHits > 0, 'test must exercise solid-block wall hit path');
  assert.ok(pitch === null || Number.isFinite(pitch));

  // Fizzy Bomb at y=11.2m (landingCenterY=11.47m) with 0.72 rad: gravity-before-drag reaches apex ~11.64m (passes),
  // whereas drag-before-gravity only reached ~11.42m (failed).
  const gOpen = {
    projectiles: gRealHit.projectiles,
    physics: {
      segment(_a, _b, out) {
        out.hit = false;
        out.dist = Infinity;
        return out;
      },
    },
  };
  const fizzyActor = { ...actor, weapon: { sub: 'fizzy', subInkCost: 60 } };
  const bFizzy = { mode: 'fight', bombCd: 0, aimYaw: 0, aimPitch: 0 };
  const snapElev = { hidden: true, lastSeenPos: { x: 0, y: 11.2, z: 12.0 }, lastSeenAge: 0.4, muzzleClear: false, occluderBlock: 1 };
  const itFizzy = { fire: false, sub: false, special: false, squid: false };
  const elevPitch = evaluateCoverBombTactic(bFizzy, gOpen, fizzyActor, snapElev, itFizzy, 1 / 60);
  assert.equal(elevPitch, 0.72, 'fizzy gravity-before-drag order must reach y=11.2m perch at pitch 0.72');
});

test('cover-bomb cancel on a grate keeps holding the sub until off the grate, then cancels with squid (review 4901475597)', () => {
  const actor = { alive: true, grounded: true, groundTeam: 0, ground: { hit: true, grate: true }, weaponRunner: { s3SubReady: { pending: false, age: 0.1 } } };
  const brain = { a: actor, _coverBomb: { phase: 'aim', yaw: 0, pitch: 0.3, holdT: 0.1 } };
  let it = { sub: false, fire: true, squid: false, special: false };
  assert.equal(cancelCoverBombHold(brain, actor, it), true);
  assert.equal(it.squid, false, 'no squid form on a grate');
  assert.equal(it.sub, true, 'the sub stays held so the release does not throw');
  assert.equal(brain._coverBomb?.phase, 'cancelHold');
  // Still on the grate next tick: keep holding.
  it = { sub: false, fire: false, squid: false, special: false };
  cancelCoverBombHold(brain, actor, it);
  assert.equal(it.sub, true); assert.equal(it.squid, false);
  // Off the grate: release with squid, which sub-ready treats as a cancel.
  actor.ground = { hit: true, grate: false };
  it = { sub: false, fire: false, squid: false, special: false };
  assert.equal(cancelCoverBombHold(brain, actor, it), true);
  assert.equal(brain._coverBomb, null);
  assert.equal(it.sub, false); assert.equal(it.squid, true);
  assert.equal(it.subCancelTap, true, 'the squid tap is marked for travel-form steering');
  // In the air above a grate the squid cancel is immediate.
  const air = { ...actor, grounded: false, ground: { hit: false, grate: true } };
  const airBrain = { a: air, _coverBomb: { phase: 'aim', yaw: 0, pitch: 0.3, holdT: 0.1 } };
  const airIt = { sub: false, fire: false, squid: false, special: false };
  cancelCoverBombHold(airBrain, air, airIt);
  assert.equal(airBrain._coverBomb, null); assert.equal(airIt.squid, true);
});

test('a grate cancel hops to cancel in the air; the hold is bounded in seconds at any frame rate and releases along the committed arc', () => {
  for (const hz of [30, 60, 120]) {
    const actor = { alive: true, grounded: true, groundTeam: 0, ground: { hit: true, grate: true }, aimYaw: 1, aimPitch: 0, weaponRunner: { s3SubReady: { pending: false, age: 0.1 } } };
    const brain = { a: actor, bombCd: 0, aimYaw: 1, aimPitch: 0, _coverBomb: { phase: 'aim', yaw: 0.4, pitch: 0.3, holdT: 0.1 } };
    const dt = 1 / hz;
    let it, t = 0;
    for (; t + dt < 1.5 - 1e-9; t += dt) {
      it = { sub: false, fire: true, squid: false, special: false, jump: false };
      cancelCoverBombHold(brain, actor, it, dt);
      assert.equal(brain._coverBomb?.phase, 'cancelHold', `${hz}Hz ${t.toFixed(3)}s still holding`);
      assert.equal(it.sub, true); assert.equal(it.fire, false); assert.equal(it.squid, false);
      assert.equal(it.jump, true, 'hops so the squid cancel happens in the air');
    }
    it = { sub: false, fire: true, squid: false, special: false, jump: true };
    cancelCoverBombHold(brain, actor, it, dt);
    assert.equal(brain._coverBomb?.phase, 'release', `${hz}Hz: released at about 1.5s`);
    assert.ok(Math.abs(t + dt - 1.5) <= dt + 1e-9, `${hz}Hz bound ${(t + dt).toFixed(3)}s`);
    assert.equal(it.sub, false); assert.equal(it.squid, false, 'no squid drop through the grate'); assert.equal(it.jump, false);
    assert.equal(actor.aimYaw, 0.4); assert.equal(actor.aimPitch, 0.3, 'aim pinned to the committed arc');
    assert.ok(brain.bombCd >= 5.5);
  }
  // Once the hop leaves the grate the squid cancel is immediate.
  const actor = { alive: true, grounded: true, groundTeam: 0, ground: { hit: true, grate: true }, weaponRunner: { s3SubReady: { pending: false, age: 0.1 } } };
  const brain = { a: actor, _coverBomb: { phase: 'aim', yaw: 0, pitch: 0.3, holdT: 0.1 } };
  cancelCoverBombHold(brain, actor, { sub: false, fire: true, squid: false, special: false }, 1 / 60);
  actor.grounded = false;
  const air = { sub: true, fire: false, squid: false, special: false };
  cancelCoverBombHold(brain, actor, air, 1 / 60);
  assert.equal(brain._coverBomb, null); assert.equal(air.sub, false); assert.equal(air.squid, true);
});

test('a grate last-resort release survives a reset and steering in the same update until the weapon books it', () => {
  const ready = { pending: false, age: 0.1 };
  const actor = { alive: true, grounded: true, groundTeam: 0, ground: { hit: true, grate: true }, aimYaw: 1, aimPitch: 0, weaponRunner: { s3SubReady: ready } };
  const brain = { a: actor, bombCd: 0, aimYaw: 1, aimPitch: 0, _coverBomb: { phase: 'cancelHold', yaw: 0.4, pitch: 0.3, cancelHeldT: 1.49 } };
  actor.intent = { sub: false, fire: true, squid: false, special: false, jump: true };
  cancelCoverBombHold(brain, actor, actor.intent, 1 / 60);
  assert.equal(brain._coverBomb?.phase, 'release');
  // Ranked objective steering resets cover state in the same update (botCoverResetSteerState).
  actor.intent.sub = true; actor.intent.squid = true; actor.intent.fire = true;
  brain.aimYaw = 2; actor.aimYaw = 2;
  assert.equal(cancelCoverBombHold(brain, actor, actor.intent, 1 / 60), false);
  assert.equal(brain._coverBomb?.phase, 'release', 'the reset does not turn the release back into a hold');
  assert.deepEqual([actor.intent.sub, actor.intent.squid, actor.intent.fire], [false, false, false]);
  assert.equal(actor.aimYaw, 0.4);
  actor.intent.sub = true; actor.intent.squid = true;
  assert.equal(botCoverReapplySubCancel(brain, actor.intent), true);
  assert.deepEqual([actor.intent.sub, actor.intent.squid], [false, false], 'steering keeps the release');
  brain.aimYaw = 2; actor.aimYaw = 2;
  assert.equal(botCoverHoldCommittedBombAim(brain, actor), true, 'aim held before the weapon books the throw');
  assert.equal(actor.aimYaw, 0.4); assert.equal(actor.aimPitch, 0.3);
  // The weapon books it: an ordinary committed release from here.
  ready.pending = true;
  assert.equal(cancelCoverBombHold(brain, actor, actor.intent, 1 / 60), false);
  assert.equal(brain._coverBomb.forcedRelease, false);
  assert.equal(botCoverHoldCommittedBombAim(brain, actor), true);
  // If the weapon never books it, the wrapper is dropped after a bounded number of calls.
  const stuck = { a: actor, _coverBomb: { phase: 'release', forcedRelease: true, forcedCalls: 0, yaw: 0.4, pitch: 0.3 } };
  ready.pending = false;
  let n = 0;
  while (stuck._coverBomb && n < 100) { botCoverReapplySubCancel(stuck, { sub: true }); n++; }
  assert.equal(stuck._coverBomb, null); assert.ok(n <= 13, `dropped after ${n} calls`);
  // Expiry inside cancelCoverBombHold on a grate does not re-hold the sub without a wrapper.
  const capped = { a: actor, _coverBomb: { phase: 'release', forcedRelease: true, forcedCalls: 12, yaw: 0.4, pitch: 0.3 } };
  const capIt = { sub: false, fire: true, squid: false, special: false, jump: false };
  assert.equal(cancelCoverBombHold(capped, actor, capIt, 1 / 60), false);
  assert.equal(capped._coverBomb, null);
  assert.deepEqual([capIt.sub, capIt.jump], [false, false], 'no orphaned grate hold');
  assert.equal(cancelCoverBombHold(capped, actor, capIt, 1 / 60), false);
});

test('ranked objective steering cannot undo a cover-bomb cancel (botCoverReapplySubCancel)', () => {
  const hold = { _coverBomb: { phase: 'cancelHold', yaw: 0, pitch: 0.3 } };
  const it = { sub: false, fire: true, squid: true, jump: false };
  assert.equal(botCoverReapplySubCancel(hold, it), true);
  assert.deepEqual([it.sub, it.fire, it.squid, it.jump], [true, false, false, true], 'grate hold and hop survive steering');
  const tap = { sub: true, fire: false, squid: false, subCancelTap: true };
  assert.equal(botCoverReapplySubCancel({ _coverBomb: null }, tap), true);
  assert.deepEqual([tap.sub, tap.squid], [false, true], 'the cancel tap survives steering');
  const none = { sub: false, fire: true, squid: false };
  assert.equal(botCoverReapplySubCancel({ _coverBomb: null }, none), false);
  assert.deepEqual([none.sub, none.fire, none.squid], [false, true, false]);
  const ranked = readFileSync(new URL('../runtime/ranked/bots.mjs', import.meta.url), 'utf8');
  assert.match(ranked, /botCoverReapplySubCancel\(brain, it\);\n  brain\._tail\(dt, move/, 'applied right before the steered tail');
});

test('cover-bomb hold timeout on a grate goes through the grate-safe cancel (no squid drop)', () => {
  const actor = { alive: true, grounded: true, groundTeam: 0, climbing: false, superJumpState: null, ground: { hit: true, grate: true },
    pos: { x: 0, y: 0, z: 0 }, weapon: { sub: 'splatBomb', subInkCost: 70 }, ink: 100, weaponRunner: { aimingSub: true, s3SubReady: { pending: false, age: 0.1 } } };
  const brain = { mode: 'fight', a: actor, bombCd: 0, _coverTick: 1, aimYaw: 2, aimPitch: 0, _coverBomb: { phase: 'aim', yaw: 0, pitch: 0.3, holdT: 0.5 } };
  const it = { sub: true, fire: false, squid: false, special: false };
  const gStub = { physics: { segment(_a, _b, out) { out.hit = false; out.dist = Infinity; return out; } } };
  assert.equal(evaluateCoverBombTactic(brain, gStub, actor, { hidden: true, lastSeenPos: { x: 0, y: 0, z: 8 }, lastSeenAge: 0.2 }, it, 1 / 60), null);
  assert.equal(brain._coverBomb?.phase, 'cancelHold', 'timeout on a grate holds instead of a squid cancel');
  assert.equal(it.squid, false); assert.equal(it.sub, true); assert.equal(it.jump, true);
});


test('an expired forced release cannot invalidate a later pooled ordinary cover bomb', () => {
  const G = { projectiles: { throwVelocity: (a, speed, out) => fidelityThrowVelocity(a, "bomb", out, speed) }, physics: { segment: () => ({ hit: false }) } };
  const actor = { alive: true, grounded: true, ground: { grate: true }, ink: 100, s3: { modifiers: { subPower: 1 } },
    pos: makeVec(), vel: makeVec(), weapon: { sub: 'bomb', subInkCost: 70 }, weaponRunner: {} };
  const brain = { a: actor, bombCd: 0 };
  const snap = { hidden: true, lastSeenAge: .4, lastSeenPos: makeVec(0, 0, 11.5), occluderBlock: 1 };
  const it = {};
  const tick = () => evaluateCoverBombTactic(brain, G, actor, snap, it, 1 / 60);
  assert.ok(Number.isFinite(tick()));
  const pool = brain._coverBomb;
  cancelCoverBombHold(brain, actor, it, 1.5);
  assert.equal(pool.forcedRelease, true);
  for (let i = 0; i < 13; i++) botCoverReapplySubCancel(brain, it);
  assert.equal(brain._coverBomb, null);
  brain.bombCd = 0;
  actor.ground.grate = false;
  brain.aimPitch = tick();
  assert.ok(Number.isFinite(brain.aimPitch));
  assert.equal(brain._coverBomb, pool);
  brain.aimYaw = pool.yaw;
  actor.weaponRunner.aimingSub = true;
  assert.ok(Number.isFinite(tick()));
  assert.equal(pool.phase, 'release');
  assert.equal(botCoverReapplySubCancel(brain, it), false);
  assert.equal(brain._coverBomb, pool, 'ordinary release must survive until the weapon books it');
  assert.equal(pool.forcedRelease, false);
  assert.equal(pool.forcedCalls, 0);
  actor.weaponRunner.s3SubReady = { pending: true };
  assert.equal(botCoverHoldCommittedBombAim(brain, actor), true);
});
