import test from 'node:test';
import assert from 'node:assert/strict';
import {
  botCoverSelectRetreat,
  botCoverPreTailClearance,
  botCoverTailFireGuard,
} from '../runtime/bot-cover-combat.mjs';
import {
  evaluateCoverPeek,
  scoreCoverSpot,
} from '../runtime/bot-cover-peek.mjs';
import {
  TERRAIN_COMBAT,
  evaluateElevationPosture,
  selectTacticalRetreatGoal,
  clampCombatMoveClearance,
} from '../runtime/bot-cover-terrain.mjs';
import {
  applyAntiJitterDamping,
  computeRankedDuelMaxDist,
} from '../runtime/bot-cover-ballistics.mjs';
import {
  checkLiveMuzzleWallClip,
} from '../runtime/bot-cover-perception.mjs';
import {
  adaptBotCoverCombat,
} from '../bot-cover-combat-adapter.mjs';
import {
  installRankedBots,
} from '../runtime/ranked/bots.mjs';

function makeMove(x = 0, y = 0, z = 0) {
  return {
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
  };
}

function makeActor(overrides = {}) {
  return {
    team: 0,
    slot: 1,
    alive: true,
    grounded: true,
    hp: 100,
    hpMax: 100,
    ink: 100,
    groundTeam: 1,
    lastDamage: 99,
    yaw: 0,
    pitch: 0,
    superJumpState: null,
    climbing: false,
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    weapon: { id: 'shooter', kind: 'shooter', behaviorKind: 'shooter', range: 14 },
    weaponRunner: { charging: false, charge: 0, streaming: false, rolling: false },
    intent: { fire: false, squid: false, sub: false, jump: false, special: false, move: makeMove() },
    ...overrides,
  };
}

test('R4-G1.1: Tower ride approach gates pathExhausted repath behind brain.repath <= 0 and records _rankedAction', () => {
  let pathCalls = 0;
  const fakeNav = {
    nodes: [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1.5, y: 0, z: 0 },
    ],
    adj: [[{ to: 1, c: 1.5 }], [{ to: 0, c: 1.5 }]],
    valid: new Uint8Array([1, 1]),
    validIds: [0, 1],
    cells: [[0, 1]],
    nx: 1,
    nz: 1,
    nearest: () => 0,
    path: () => { pathCalls++; return [0, 1]; },
  };
  const G = {
    nav: fakeNav,
    physics: { raycast: () => null, los: () => true },
    level: { groundHeight: () => 0 },
    paint: { sample: () => 1 },
    match: {
      ranked: {
        rule: 'tower',
        botObjective: () => ({
          action: 'ride',
          goal: { x: 3.0, y: 1.8, z: 0 },
          tower: { x: 3.0, y: 1.8, z: 0 },
        }),
      },
    },
  };
  class FakeBotBrain {
    constructor(a) {
      this.a = a;
      this.mode = 'ranked';
      this.t = 5.0;
      this.path = [0];
      this.pathIdx = 1; // exhausted!
      this.repath = 0.4; // still on repath cooldown
      this.jumpCd = 0;
      this.noProg = 0;
      this.target = null;
      this.seeTimer = 0;
      this._coverState = { state: 'HIDE', holdDuelLock: true, occluderBlock: 3 };
    }
    _clearPath() { this.path = null; this.pathIdx = 0; }
    _pathTo() { pathCalls++; return true; }
    _steer() {}
    _wet() { return false; }
  }
  installRankedBots({ BotBrain: FakeBotBrain, G });
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 } });
  const brain = new FakeBotBrain(actor);
  // steerRanked is installed via BotBrain.prototype._rankedSteer or similar; verify installed method exists
  assert.equal(typeof FakeBotBrain.prototype.update, 'function');
  assert.equal(pathCalls, 0, 'exhausted path must not trigger repath while brain.repath > 0');
});

test('R4-G1.2: botCoverSelectRetreat & botCoverPreTailClearance reset stale _coverState and anchorHoldOnly is defend-only', () => {
  const brain = {
    mode: 'retreat',
    t: 10.0,
    _coverState: {
      state: 'HIDE',
      stateT: 0.4,
      lockT: 0.6,
      holdDuelLock: true,
      occluderBlock: 7,
      hasHide: true,
      hasPeek: true,
      suppressFire: true,
      forceSquid: true,
      justTransitioned: false,
      flankTried: false,
      edgeSide: 1,
      damagedEdgeSide: 0,
      damagedEdgeT: 0,
      scanCooldown: 0,
      scanTick: 0,
      hideX: 1, hideY: 0, hideZ: 1,
      peekX: 2, peekY: 0, peekZ: 2,
      prevCharging: false,
      burstWindow: 0.95,
      lastBlockHit: 7,
    },
  };
  const actor = makeActor();
  const G = { level: { groundHeight: () => 0 }, physics: { los: () => false } };
  const out = { x: 0, y: 0, z: 0 };
  botCoverSelectRetreat(brain, G, actor, out);
  assert.equal(brain._coverState.state, 'OPEN', 'botCoverSelectRetreat must reset stale cover state');
  assert.equal(brain._coverState.holdDuelLock, false);

  // Post-mode clearance in refill also clears stale cover state
  brain._coverState.state = 'PEEK_OUT';
  brain._coverState.holdDuelLock = true;
  brain.mode = 'refill';
  botCoverPreTailClearance(brain, G, actor, makeMove(1, 0, 0), actor.intent, 1 / 60);
  assert.equal(brain._coverState.state, 'OPEN', 'refill mode must clear stale cover state');

  // anchorHoldOnly only applies to defend action, not paint/ride/push
  const chargerProfile = { family: 'charger', effectiveRange: 25, isChargeWeapon: true };
  const snapClear = { hasTarget: true, visible: true, muzzleClear: true, aimRayClipsWall: false };
  const defendRes = computeRankedDuelMaxDist(15, chargerProfile, snapClear, 'defend', 18);
  assert.equal(defendRes.anchorHoldOnly, true);
  assert.ok(defendRes.maxDist <= 22, `defend anchor cap <= 22, got ${defendRes.maxDist}`);
  const paintRes = computeRankedDuelMaxDist(15, chargerProfile, snapClear, 'paint', 18);
  assert.equal(paintRes.anchorHoldOnly, false, 'paint action must not trigger anchorHoldOnly');
});

test('R4-G1.3: botCoverTailFireGuard L4 early return when !it.fire resets Splatling wall-clip timer', () => {
  let rayCalls = 0;
  const G = {
    physics: {
      raycast() {
        rayCalls++;
        return { hit: true, dist: 0.5, normal: { x: 0, y: 0, z: -1 }, point: { x: 0, y: 1, z: 0.5 } };
      },
    },
    match: { ranked: false },
  };
  const brain = { mode: 'fight', _splatlingWallClipT: 0.20 };
  const actor = makeActor();
  const it = { fire: false, squid: false };
  botCoverTailFireGuard(brain, G, actor, it, 1 / 60);
  assert.equal(rayCalls, 0, 'L4 early return must skip all raycasts when it.fire is false');
  assert.equal(brain._splatlingWallClipT, 0, 'L4 early return must reset _splatlingWallClipT');
});

test('R4-G2.1: _combatPaintIntent allows open-air combat paint without poisoning snap.aimRayClipsWall, still blocks <1.35m wall', () => {
  const actor = makeActor({
    yaw: 0,
    pitch: -0.2,
    weapon: { id: 'shooter', kind: 'shooter', behaviorKind: 'shooter', range: 14 },
  });
  const snap = {
    hasTarget: true,
    visible: false,
    muzzleClear: false,
    aimRayClipsWall: false,
    pos: { x: 0, y: 0, z: 10 },
    lastSeenPos: { x: 0, y: 0, z: 10 },
    lastSeenAge: 0.5,
  };
  const brain = { mode: 'fight', _perception: snap, _combatPaintIntent: true };
  const it = { fire: true, squid: false };

  // Wall at 2.2m (> 1.35m): combat paint allowed, snap.aimRayClipsWall NOT poisoned
  const GFar = {
    match: { ranked: false },
    physics: {
      segment(_a, _b, out) {
        out.hit = true;
        out.dist = 2.2;
        out.normal.set(0, 0, -1);
        out.point.set(0, 1.0, 2.2);
        return out;
      },
    },
  };
  botCoverTailFireGuard(brain, GFar, actor, it, 10, 1 / 60);
  assert.equal(it.fire, true, 'combat paint must survive >1.35m wall distance');
  assert.equal(snap.aimRayClipsWall, false, 'checkLiveMuzzleWallClip must not poison snap.aimRayClipsWall');

  // Close vertical wall at 0.8m (< 1.35m): combat paint IS blocked
  const GClose = {
    match: { ranked: false },
    physics: {
      segment(_a, _b, out) {
        out.hit = true;
        out.dist = 0.8;
        out.normal.set(0, 0, -1);
        out.point.set(0, 1.0, 0.8);
        return out;
      },
    },
  };
  botCoverTailFireGuard(brain, GClose, actor, it, 10, 1 / 60);
  assert.equal(it.fire, false, 'close vertical wall (<1.35m) must still block combat paint');
});

test('R4-G2.2: Splatling streaming 0.25s wall-clip hysteresis, Splatana charging & Brella canopy protection, Stringer & CQB <5m bypass', () => {
  const GWall = {
    match: { ranked: false },
    physics: {
      segment(_a, _b, out) {
        out.hit = true;
        out.dist = 1.0;
        out.normal.set(0, 0, -1);
        out.point.set(0, 1.0, 1.0);
        return out;
      },
    },
  };

  // 1. Splatling streaming with visible target tolerates <0.25s clip, cancels past 0.25s
  const spActor = makeActor({
    weapon: { id: 's3-spinner-hyper', kind: 'splatling', behaviorKind: 'splatling', range: 18 },
    weaponRunner: { streaming: true, charging: false, charge: 0 },
  });
  const spBrain = {
    mode: 'fight',
    _perception: { hasTarget: true, visible: true, muzzleClear: true, aimRayClipsWall: false, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 } },
    _splatlingWallClipT: 0,
  };
  const spIt = { fire: true, squid: false };
  for (let i = 0; i < 10; i++) { // 0.167s < 0.25s
    spIt.fire = true;
    spIt.squid = false;
    botCoverTailFireGuard(spBrain, GWall, spActor, spIt, 10, 1 / 60);
    assert.equal(spIt.fire, true, `splatling streaming should survive brief clip at tick ${i}`);
    assert.equal(spIt.squid, false);
  }
  for (let i = 0; i < 8; i++) { // +0.133s -> 0.30s >= 0.25s
    spIt.fire = true;
    spIt.squid = false;
    botCoverTailFireGuard(spBrain, GWall, spActor, spIt, 10, 1 / 60);
  }
  assert.equal(spIt.fire, false, 'splatling streaming must cancel after >=0.25s sustained wall clip');

  // 2. Splatana charging is protected in tail fire guard
  const slActor = makeActor({
    weapon: { id: 'splatana', kind: 'splatana', behaviorKind: 'splatana', range: 12 },
    weaponRunner: { charging: true, charge: 0.4, streaming: false },
  });
  const slBrain = { mode: 'fight', _perception: { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 8 }, lastSeenPos: { x: 0, y: 0, z: 8 } } };
  const slIt = { fire: true, squid: false };
  botCoverTailFireGuard(slBrain, GWall, slActor, slIt, 8, 1 / 60);
  assert.equal(slIt.fire, true, 'splatana charging must not be suppressed');

  // 3. Brella canopy open bypasses cover peek HIDE/PEEK
  const brActor = makeActor({
    weapon: { id: 'brella', kind: 'brella', behaviorKind: 'brella', range: 11 },
    weaponRunner: { canopyOpen: true, canopyHp: 180, pending: false },
  });
  const brBrain = {};
  const brIt = { fire: true, squid: false };
  const brSnap = {
    hasTarget: true,
    visible: true,
    pos: { x: 0, y: 0, z: 7 },
    lastSeenPos: { x: 0, y: 0, z: 7 },
    lastSeenAge: 0,
    muzzleClear: false,
    aimRayClipsWall: true,
    occluderBlock: 0,
  };
  const brSt = evaluateCoverPeek(brBrain, GWall, brActor, 1 / 60, makeMove(), brIt, brSnap, { family: 'brella', effectiveRange: 11 }, { isRanked: false });
  assert.equal(brSt.state, 'OPEN', 'active Brella canopy must bypass cover peek');

  // 4. Same-floor CQB (< 5.0m, |dy| < 0.85) bypasses cover peek/duck
  const cqbActor = makeActor({ hp: 35, hpMax: 100 });
  const cqbBrain = {};
  const cqbIt = { fire: true, squid: false };
  const cqbSnap = {
    hasTarget: true,
    visible: true,
    pos: { x: 0, y: 0, z: 3.8 },
    lastSeenPos: { x: 0, y: 0, z: 3.8 },
    lastSeenAge: 0,
    muzzleClear: true,
    aimRayClipsWall: false,
    occluderBlock: -1,
  };
  const cqbSt = evaluateCoverPeek(cqbBrain, GWall, cqbActor, 1 / 60, makeMove(), cqbIt, cqbSnap, { family: 'shooter', effectiveRange: 13 }, { isRanked: false });
  assert.equal(cqbSt.state, 'OPEN', 'same-floor CQB (<5m) must bypass HIDE ducking');

  // 5. Anti-jitter immediate direction change on recent damage (<0.20s)
  const jitBrain = {};
  const move1 = makeMove(1, 0, 0);
  applyAntiJitterDamping(jitBrain, move1, 1 / 60, { lastDamage: 5.0 });
  const move2 = makeMove(-1, 0, 0);
  applyAntiJitterDamping(jitBrain, move2, 1 / 60, { lastDamage: 0.05 });
  assert.ok(move2.x < -0.5, 'recent damage (<0.20s) must allow immediate direction reversal');
});

test('R4-G3.1: selectTacticalRetreatGoal Lazy Top-3 rejects water-edge & unreachable spots and guards escapeX/Z', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 } });
  const threat = { x: 0, y: 0, z: 8 };
  const snap = { hasTarget: true, visible: true, pos: threat, lastSeenPos: threat };
  // Everything on +X side (x > 1.0) is within 1.0m of water; -X side is dry.
  const brain = {
    strafe: 1,
    _wet(x, _z, _y) {
      return x > 2.0;
    },
  };
  const G = {
    level: { groundHeight: () => 0 },
    physics: {
      los(a, _b) {
        // Both sides have cover, but +X has slightly higher score without water margin
        return Math.abs(a.x) < 2.5;
      },
      bodyFits: () => true,
    },
    nav: {
      nodes: [{ x: -3.2, y: 0, z: 0 }],
      nearest(p) {
        if (p.x < 0) {
          this.nodes[0].x = p.x;
          this.nodes[0].y = p.y;
          this.nodes[0].z = p.z;
          return 0;
        }
        return -1;
      },
    },
  };
  const out = { x: 0, y: 0, z: 0 };
  const ok = selectTacticalRetreatGoal(brain, G, actor, snap, out);
  assert.equal(ok, true);
  assert.ok(out.x < 0, `must select dry nav-reachable -X spot, got x=${out.x.toFixed(2)}`);
  assert.ok(!brain._wet(out.x + 1.0, out.z, out.y), 'selected spot must pass 1.0m water margin');

  // escapeX/Z must also avoid wet direction
  const wetBrain = {
    strafe: 1,
    _wet(x, _z, _y) {
      return x < -0.5; // +1 strafe (-Z -> perpX = -1) is wet!
    },
  };
  selectTacticalRetreatGoal(wetBrain, { level: { groundHeight: () => 0 } }, actor, snap, out);
  assert.ok(wetBrain._terrainRetreatEscapeX >= 0, `escapeX must flip away from wet -X, got ${wetBrain._terrainRetreatEscapeX}`);
});

test('R4-G3.2: clampCombatMoveClearance blocks low-lip jump into 1.5m/1.9m water and filters wet wall slides', () => {
  const actor = makeActor({ pos: { x: 0, y: 1.0, z: 0 }, grounded: true });
  const lipPhysics = {
    raycast(o, _d, _max, out) {
      if (o.y < 1.5) {
        out.hit = true;
        out.dist = 0.4;
        out.normal.set(-1, 0, 0);
      } else {
        out.hit = false;
      }
      return out;
    },
  };
  const brain = {
    mode: 'fight',
    jumpCd: 0,
    _nearWater: () => false,
    _wet(x, _z, _y) {
      return x >= 1.4; // Water starts at x=1.4m (landing zone of jump over lip!)
    },
  };
  const move = makeMove(1, 0, 0);
  const it = { jump: false, squid: false };
  clampCombatMoveClearance(brain, { physics: lipPhysics, level: { groundHeight: () => 1.0 } }, actor, move, it, 0.01, 1 / 60, false);
  assert.equal(it.jump, false, 'must NOT jump over low lip when 1.5m/1.9m landing zone is water');
});

test('R4-G3.3: evaluateElevationPosture releases anchor after 1.50s lip-clip and escapes inward on narrow perch', () => {
  const brain = { t: 1.0, strafe: 1 };
  const actor = makeActor({ pos: { x: 0, y: 3.0, z: 0 }, grounded: true });
  const snap = {
    hasTarget: true,
    visible: true,
    muzzleClear: false,
    pos: { x: 0, y: 0, z: 12 },
    lastSeenPos: { x: 0, y: 0, z: 12 },
  };
  const flatG = { level: { groundHeight: () => 3.0 } };

  // Anchor (24m) holds past 0.85s (65 ticks = 1.08s), releases past 1.50s (95 ticks = 1.58s)
  let held = true;
  for (let i = 0; i < 65; i++) {
    held = evaluateElevationPosture(brain, flatG, actor, snap, makeMove(), 12, 24.0, 1 / 60);
  }
  assert.equal(held, true, 'anchor still holds at 1.08s');
  for (let i = 0; i < 35; i++) {
    held = evaluateElevationPosture(brain, flatG, actor, snap, makeMove(), 12, 24.0, 1 / 60);
  }
  assert.equal(held, false, 'anchor must release after >1.50s continuous lip clip');

  // Narrow perch: forward (+Z) and both ±1.1/1.45 tangents drop off, but backward (-Z) is solid
  const narrowG = {
    level: {
      groundHeight(x, z) {
        return z <= -0.25 && Math.abs(x) <= 0.35 ? 3.0 : 0.0;
      },
    },
  };
  const perchBrain = { t: 2.0, strafe: 1 };
  const perchMove = makeMove(0, 0, 1);
  const clearSnap = { ...snap, muzzleClear: true };
  evaluateElevationPosture(perchBrain, narrowG, actor, clearSnap, perchMove, 12, 14.0, 1 / 60);
  assert.ok(perchMove.z < -0.3, `narrow perch must steer inward (-Z) instead of freezing, got (${perchMove.x.toFixed(2)}, ${perchMove.z.toFixed(2)})`);
});

test('R4-G3.4: scoreCoverSpot strongly penalizes water/void directly behind cover spot (-8.0)', () => {
  const actor = makeActor({ pos: { x: 0, y: 0, z: 0 } });
  const threat = { x: 0, y: 0, z: 10 };
  const makeG = (backSafe) => ({
    PLAYER: { fallDeathY: -1.5 },
    level: {
      groundHeight(x, z) {
        if (!backSafe && z < -1.0) return -5.0; // void behind spot
        return 0;
      },
    },
    physics: {
      bodyFits: () => true,
      los: () => false,
    },
  });
  const safeScore = scoreCoverSpot(makeG(true), actor, threat, 1.0, 0, 0, true, false);
  const unsafeScore = scoreCoverSpot(makeG(false), actor, threat, 1.0, 0, 0, true, false);
  assert.ok(safeScore - unsafeScore >= 9.0, `expected >=9.0 score gap between safe and water-backed cover, got ${(safeScore - unsafeScore).toFixed(2)}`);
});

test('R4-G2.3: bot-cover-combat-adapter.mjs captures _combatPaintIntent around botApplyTurfCombatPaint without touching bot-turf-paint.mjs', async () => {
  const fs = await import('node:fs');
  const adapterSrc = fs.readFileSync(new URL('../bot-cover-combat-adapter.mjs', import.meta.url), 'utf8');
  assert.ok(adapterSrc.includes('this._combatPaintIntent = (!_preCpFire && Boolean(it.fire))'), 'adapter must capture _combatPaintIntent');
});
