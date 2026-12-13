import test from 'node:test';
import assert from 'node:assert/strict';

import {
  evaluateElevationPosture,
  selectTacticalRetreatGoal,
} from '../runtime/bot-cover-terrain.mjs';
import {
  applyAntiJitterDamping,
  computeRankedDuelMaxDist,
  deriveCombatBallistics,
  evaluateCoverBombTactic,
} from '../runtime/bot-cover-ballistics.mjs';
import { checkLiveMuzzleWallClip } from '../runtime/bot-cover-perception.mjs';
import { adaptBotCoverCombat } from '../bot-cover-combat-adapter.mjs';
import { evaluateCoverPeek } from '../runtime/bot-cover-peek.mjs';
import { botCoverReset, botCoverPostCombat } from '../runtime/bot-cover-combat.mjs';

function makeMove(x = 0, z = 0) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
  };
}

test('Round 1 regression: _terrainAnchorY never ratchets airborne, ignores phantom (0,0,0), and bypasses Tower riders', () => {
  const brain = { strafe: 1 };
  const actor = { pos: { x: 0, y: 2.0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, grounded: true, alive: true, hp: 100, hpMax: 100 };
  const snap = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 10 } };
  const G = { level: { groundHeight: () => 2.0 } };
  const move = makeMove(0, 1);

  assert.equal(evaluateElevationPosture(brain, G, actor, snap, move, 10, 16, 1 / 60, false), true);
  assert.equal(brain._terrainAnchorY, 2.0);

  // Jump apex (airborne): must NOT ratchet _terrainAnchorY up to 3.4
  actor.pos.y = 3.4;
  actor.grounded = false;
  evaluateElevationPosture(brain, G, actor, snap, move, 10, 16, 1 / 60, false);
  assert.equal(brain._terrainAnchorY, 2.0, 'airborne jump apex must not ratchet anchorY');

  // Tower rider bypass
  actor.pos.y = 2.0;
  actor.grounded = true;
  assert.equal(evaluateElevationPosture(brain, G, actor, snap, move, 10, 16, 1 / 60, true), false);
  assert.equal(brain._terrainHoldHighGround, false);

  // Phantom (0,0,0) lastSeenPos when hasTarget === false must not produce a threat
  const emptySnap = { hasTarget: false, visible: false, pos: null, lastSeenPos: { x: 0, y: 0, z: 0 } };
  assert.equal(evaluateElevationPosture(brain, G, actor, emptySnap, move, 10, 16, 1 / 60, false), false);

  // selectTacticalRetreatGoal respects brain._wet()
  const wetBrain = { strafe: 1, _wet: () => true };
  assert.equal(selectTacticalRetreatGoal(wetBrain, G, actor, snap, { x: 0, y: 0, z: 0 }), false);
});

test('Round 1 regression: applyAntiJitterDamping cleanly commits 180-deg reversal after dwell and blocks lateral sign flips < 0.70s', () => {
  const brain = {};
  const actor = { pos: { x: 0, y: 0, z: 0 } };
  const snap = { hasTarget: true, visible: true, pos: { x: 0, y: 0, z: 10 } };

  const m1 = makeMove(1, 0); // strafe right (+R)
  applyAntiJitterDamping(brain, 0.016, m1, snap, actor);
  assert.ok(m1.x > 0.9);

  // Multi-step lateral sign flip (-R with forward component) within < 0.70s must be held on +R
  const m2 = makeMove(-0.6, 0.8);
  const damped = applyAntiJitterDamping(brain, 0.10, m2, snap, actor);
  assert.equal(damped, true);
  assert.ok(m2.x > 0, 'rapid lateral flip must stay on previous lateral sign');

  // After dwell >= 0.70s, an exact 180-deg reversal must commit cleanly to (-1, 0) (not snap back to +1!)
  const m3 = makeMove(-1, 0);
  const dampedAfter = applyAntiJitterDamping(brain, 0.75, m3, snap, actor);
  assert.equal(dampedAfter, false);
  assert.ok(m3.x < -0.9, '180-deg reversal after dwell must commit to new direction');
});

test('Round 1 regression: computeRankedDuelMaxDist accepts 5th arg distArg and evaluateCoverBombTactic checks specialAllowsSub', () => {
  const charger = deriveCombatBallistics({ family: 'charger', rangeMax: 24 });
  const snap = { visible: true, muzzleClear: true }; // note: no snap.dist
  const res = computeRankedDuelMaxDist(16, charger, snap, 'defend', 20);
  assert.equal(res.anchorHoldOnly, true, 'distArg=20 > baseDist=16 must set anchorHoldOnly=true');

  // Active special that disallows sub (e.g., ultraStamp) must block cover bomb
  const brain = { bombCd: 0 };
  const actor = {
    pos: { x: 0, y: 0, z: 0 },
    alive: true,
    grounded: true,
    ink: 100,
    specialActive: true,
    specialId: 'ultraStamp',
    weapon: { sub: 'bomb', subInkCost: 70 },
  };
  const bombSnap = { hidden: true, lastSeenPos: { x: 0, y: 0, z: 10 }, lastSeenAge: 0.35 };
  const G = { physics: { los: () => true } };
  const it = { sub: false, fire: false, special: false };
  assert.equal(evaluateCoverBombTactic(brain, G, actor, bombSnap, it, 1 / 60), null);
});

test('Round 1 regression: checkLiveMuzzleWallClip catches early horizontal ledge-lip without mutating snap.muzzleClear', () => {
  const actor = { pos: { x: 0, y: 0, z: 0 }, yaw: 0, aimYaw: 0, aimPitch: -0.1, weapon: { family: 'shooter', range: 12 } };
  const brain = { aimYaw: 0, aimPitch: -0.1 };
  const snap = { visible: true, muzzleClear: true, aimRayClipsWall: false, occluderBlock: -1, occluderDist: Infinity };
  const G = {
    physics: {
      segment(_a, _b, out) {
        out.hit = true;
        out.dist = 1.5;
        out.block = 7;
        out.point.set(0, 0.65, 1.5);
        out.normal.set(0, 1, 0); // horizontal ledge top face!
        return out;
      },
    },
  };
  const clipped = checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, 10, snap);
  assert.equal(clipped, true, 'early horizontal ledge lip above actor feet must block shot');
  assert.equal(snap.muzzleClear, true, 'checkLiveMuzzleWallClip must not poison 15Hz snap.muzzleClear cache');
});

test('Round 1 regression: adaptBotCoverCombat uses G.match.ranked and closes !hasLastSeen _perceive drop leak', () => {
  const fakeCode = [
    '    this.retreatT = 0; this._firing = false;',
    '      this._perceive();',
    '    if (this.target && this.seeTimer > 1 + 1e-9) { this.lastSeenPos.copy(this.target.pos); this.hasLastSeen = true; this._lastSeenForm = this.target.form; }',
    '    else if (!this.target) this.hasLastSeen = false;',
    '        _wctx.enemyVisible = enemyVisible;',
    '        const _weakAim = botWeakWeaponCombat(this, G, a, dt, move, _wctx);',
    '        if (_weakAim) { wantYaw = _weakAim.wantYaw; wantPitch = _weakAim.wantPitch; }',
    '        if (!it.fire && !a.weaponRunner.charging && !this._brushHoldKid && dist > range * 1.15 && a.groundTeam === 1) it.squid = true;',
    '        } else if (this.target && this.seeTimer > 0 && (a.hp < 34)) {',
    '        // retreat: swim away through own ink, keep eyes on the threat\n        it.squid = true;',
    '      }\n    }\n    this._tail(dt, move, wantYaw, wantPitch, aimDist, wantMove);\n  }',
    '  _pickRetreat() {\n    const a = this.a, t = this._trackedTarget();',
    "    g.pos.copy(this.lastSeenPos); g.vel.set(0, 0, 0); g.form = this._lastSeenForm === 'squid' ? 'human' : (this._lastSeenForm || 'kid');\n    return g;",
    '        const lastSeenFar = this.hasLastSeen && this.lastSeenPos.distanceTo(a.pos) > aw + 6;\n        if (this.lostTimer > 2.5 || lastSeenFar) this.target = null;',
    '    this.react -= 0.2;\n  }',
    '      if (o === a || !o.alive || Math.abs(o.pos.y - a.pos.y) > 1.2) continue;',
    '    const specialControl = driveCanonicalBotSpecial(a, it, dt, this.target, {',
    'this._pathTo(this.target.pos, 0.6);',
    '    a.aimYaw = this.aimYaw; a.aimPitch = this.aimPitch;',
    '        if (Number.isFinite(dropY)) this._chargerDropGroundY = NaN;\n      }\n    }',
  ].join('\n') + '\n';

  const replaceOnce = (src, from, to, label) => {
    const idx = src.indexOf(from);
    assert.notEqual(idx, -1, `missing ${label}`);
    return src.slice(0, idx) + to + src.slice(idx + from.length);
  };
  const out = adaptBotCoverCombat('src/game/bots.js', fakeCode, replaceOnce);
  assert.ok(out.includes('botCoverReset(this)'), 'must wire botCoverReset in BotBrain.prototype.reset()');
  assert.ok(out.includes('Boolean(G.match?.ranked)'), 'must use G.match?.ranked (not rankedEngine)');
  assert.ok(!out.includes('rankedEngine'), 'must not reference nonexistent rankedEngine');
  assert.ok(out.includes('!this._coverBomb') && out.includes('catalogState?.rounds > 0'), 'must guard out-of-range swim for cover-bomb and loaded rounds');
  // Assert on what the adapter generates (review 4898067658): the lastSeenFar line is
  // input text and passes unmodified, so it cannot catch a regression here.
  assert.ok(
    out.includes('this._coverPerceivedThisTick = true;'),
    'real _perceive() runs must bump the perceive sequence counter'
  );
  assert.ok(
    out.includes('this._coverPerceiveSeq !== this._coverLastSyncedPerceiveSeq'),
    'lastSeenPos must only sync from target.pos once per real _perceive()'
  );
  assert.ok(
    out.includes('else if (!this.target) { this.hasLastSeen = false; }\n    botCoverUpdatePerception(this, G, a, dt);'),
    'the perception snapshot must update right after the lastSeen sync'
  );
});


test('Round 3/4 regression: Splatling high-ground rush/lip release, mid-stream PEEK_OUT guard, Splatana CQC melee, and botCoverReset hygiene', () => {
  // 1. Splatling (catalog family='splatling') releases high-ground hold when rushed (dist < 0.55 * effRange)
  const brainHG = { strafe: 1 };
  const hydraActor = {
    alive: true,
    grounded: true,
    hp: 100,
    hpMax: 100,
    pos: { x: 0, y: 3.0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-spinner-hyper', catalogRecord: { family: 'splatling', range: 24.5 } },
    weaponRunner: { charging: false, streaming: true },
  };
  const snapClose = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 10 } };
  const Gflat = { level: { groundHeight: () => 3.0 } };
  assert.equal(evaluateElevationPosture(brainHG, Gflat, hydraActor, snapClose, makeMove(0, -1), 10, 24.5, 1 / 60), false, 'rushed splatling must release high ground');

  // 2. Splatling lip-clip releases after 0.30s instead of 1.25s and kites laterally rather than stepping forward
  const snapClip = { hasTarget: true, visible: true, muzzleClear: false, pos: { x: 0, y: 0, z: 18 } };
  const moveLip = makeMove(0, 0);
  const held1 = evaluateElevationPosture(brainHG, Gflat, hydraActor, snapClip, moveLip, 18, 24.5, 0.10);
  assert.equal(held1, true);
  assert.ok(Math.abs(moveLip.x) > 0.5 && Math.abs(moveLip.z) < 0.1, 'splatling lip unstick must strafe laterally, not step forward');
  const held2 = evaluateElevationPosture(brainHG, Gflat, hydraActor, snapClip, moveLip, 18, 24.5, 0.25);
  assert.equal(held2, false, 'splatling lip-clip must release high-ground hold after 0.30s');

  // 3. evaluateCoverPeek: positive control enters PEEK_OUT, while streaming splatling & close splatana melee do not
  const Gblk = {
    PLAYER: { hp: 100, inkMax: 100 },
    physics: {
      los: () => true,
      sphereCast: () => ({ hit: false }),
      raycast: () => ({ hit: false }),
    },
    level: {
      groundHeight: () => 0,
      fallDeathY: -1.5,
      blocks: [{
        solid: true,
        center: { x: 0, y: 1.5, z: 4 },
        half: { x: 1.0, y: 1.5, z: 0.5 },
        axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
      }],
    },
  };
  const snapBlk = { hasTarget: true, visible: true, muzzleClear: false, occluderBlock: 0, pos: { x: 0, y: 0, z: 16 } };

  // Positive control: standard shooter MUST enter PEEK_OUT on Gblk (proves Gblk geometry is valid)
  const brainCtrl = { strafe: 1 };
  const ctrlActor = {
    alive: true, grounded: true, hp: 100, ink: 80, groundTeam: 1,
    pos: { x: 0, y: 0, z: 2.0 },
    weapon: { id: 's3-shooter-normal', catalogRecord: { family: 'shooter', range: 13 } },
    weaponRunner: { charging: false, streaming: false, charge: 0 },
  };
  const ctrlProfile = deriveCombatBallistics(ctrlActor.weapon);
  const itCtrl = { fire: true, squid: false };
  const stCtrl = evaluateCoverPeek(brainCtrl, Gblk, ctrlActor, 1 / 60, makeMove(0, 1), itCtrl, snapBlk, ctrlProfile, { turfPeekOnly: true });
  assert.equal(stCtrl.state, 'PEEK_OUT', 'positive control: blocked shooter must enter PEEK_OUT');

  // Active splatling streaming: must NOT be hijacked into PEEK_OUT from OPEN or Ranked SHOOT
  const brainPeek = { strafe: 1 };
  const streamActor = {
    alive: true, grounded: true, hp: 100, ink: 80, groundTeam: 1,
    pos: { x: 0, y: 0, z: 2.0 },
    weapon: { id: 's3-spinner-hyper', catalogRecord: { family: 'splatling', range: 24.5 } },
    weaponRunner: { charging: false, streaming: true, charge: 0 },
  };
  const splatProfile = deriveCombatBallistics(streamActor.weapon);
  const itStream = { fire: true, squid: false };
  const stStream = evaluateCoverPeek(brainPeek, Gblk, streamActor, 1 / 60, makeMove(0, -1), itStream, snapBlk, splatProfile, { turfPeekOnly: true });
  assert.notEqual(stStream.state, 'PEEK_OUT', 'active splatling stream must not be hijacked into PEEK_OUT from OPEN');
  stStream.state = 'SHOOT';
  stStream.stateT = 0.1;
  evaluateCoverPeek(brainPeek, Gblk, streamActor, 1 / 60, makeMove(0, -1), itStream, snapBlk, splatProfile, { isRanked: true });
  assert.notEqual(stStream.state, 'PEEK_OUT', 'active splatling stream must not be hijacked into PEEK_OUT from Ranked SHOOT');
  assert.equal(itStream.fire, true, 'active splatling stream fire must not be suppressed');

  // 4. Splatana close melee (<= 7.5m) is not hijacked into PEEK_OUT from OPEN or Ranked SHOOT
  const brainSaber = { strafe: 1 };
  const saberActor = {
    alive: true, grounded: true, hp: 100, ink: 80, groundTeam: 1,
    pos: { x: 0, y: 0, z: 2.0 },
    weapon: { id: 's3-saber-lite', catalogRecord: { family: 'splatana', range: 11 } },
    weaponRunner: { charging: false, streaming: false, charge: 0 },
  };
  const saberProfile = deriveCombatBallistics(saberActor.weapon);
  const snapCloseSaber = { hasTarget: true, visible: true, muzzleClear: false, occluderBlock: 0, pos: { x: 0, y: 0, z: 7.0 } };
  const itSaber = { fire: true, squid: false };
  const stSaber = evaluateCoverPeek(brainSaber, Gblk, saberActor, 1 / 60, makeMove(0, 1), itSaber, snapCloseSaber, saberProfile, { turfPeekOnly: true });
  assert.notEqual(stSaber.state, 'PEEK_OUT', 'close-range splatana melee must not be hijacked into PEEK_OUT from OPEN');
  stSaber.state = 'SHOOT';
  stSaber.stateT = 0.1;
  evaluateCoverPeek(brainSaber, Gblk, saberActor, 1 / 60, makeMove(0, 1), itSaber, snapCloseSaber, saberProfile, { isRanked: true });
  assert.notEqual(stSaber.state, 'PEEK_OUT', 'close-range splatana melee must not be hijacked into PEEK_OUT from Ranked SHOOT');

  // 5. evaluateCoverBombTactic passes a Vec3 with .dot() to Physics.raycast (real Physics.raycast contract)
  let dotCalled = false;
  const Gbomb = {
    PLAYER: { inkMax: 100 },
    SUBS: { splatbomb: { ink: 70, kind: 'bomb', speed: 16, gravity: 24 } },
    physics: {
      raycast(orig, dir) {
        assert.equal(typeof dir.dot, 'function', '_bombDir passed to physics.raycast must support .dot()');
        dotCalled = true;
        return { hit: false, t: 10 };
      },
    },
  };
  const bombBrain = { _coverBomb: null, _coverBombFailCd: 0, bombCd: 0 };
  const bombActor = {
    alive: true, grounded: true, ink: 90, pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-shooter-normal', sub: 'splatbomb', catalogRecord: { family: 'shooter', range: 13 } },
  };
  const bombSnap = { hasTarget: true, visible: false, hidden: true, muzzleClear: false, occluderBlock: 0, lastSeenAge: 0.4, lastSeenPos: { x: 0, y: 0, z: 10 }, pos: { x: 0, y: 0, z: 10 } };
  const bombIt = { fire: false, sub: false, squid: false };
  evaluateCoverBombTactic(bombBrain, Gbomb, bombActor, bombSnap, bombIt, 1 / 60, ctrlProfile);
  assert.equal(dotCalled, true, 'evaluateCoverBombTactic must call physics.raycast with Vec3 dir');

  // 6. Charger with empty ink (< 2) does NOT bypass direct-fire wall-clip gate via isChargeSpinStart (with positive control)
  const makeChargerInkTest = (ink) => {
    const b = {
      mode: 'fight',
      aimYaw: 0,
      aimPitch: 0,
      _perception: { hasTarget: true, visible: false, muzzleClear: true, pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 }, lastSeenAge: 0.3 },
    };
    const a = {
      alive: true, grounded: true, hp: 100, ink, groundTeam: 1,
      pos: { x: 0, y: 0, z: 0 },
      weapon: { id: 's3-charger-pencil', catalogRecord: { family: 'charger', range: 22 } },
      weaponRunner: { charging: false, streaming: false, charge: 0 },
    };
    const itC = { fire: true, sub: false, squid: false };
    botCoverPostCombat(b, Gblk, a, 1 / 60, makeMove(0, 0), itC, 0, 0, 12, 22, false);
    return itC;
  };
  assert.equal(makeChargerInkTest(50).fire, true, 'positive control: charger with usable ink (>= 2) may start spin-up');
  assert.equal(makeChargerInkTest(0.5).fire, false, 'empty-ink charger (< 2) must not bypass wall-clip gate to spin-start');

  // 6b. Charger in HIDE with empty ink (< 2) and charging=true must drop to squid to refill, never force it.fire=true
  const brainHideEmpty = { strafe: 1, _coverState: { state: 'HIDE', stateT: 0.1, lockT: 0, occluderBlock: 0, edgeSide: 1, hasHide: true, hideX: 0, hideY: 0, hideZ: 2, hasPeek: false, peekX: 0, peekY: 0, peekZ: 0, flankTried: false, damagedEdgeSide: 0, damagedEdgeT: 0, scanCooldown: 0, scanTick: 0, suppressFire: false, forceSquid: false, justTransitioned: false, prevCharging: true, burstWindow: 0.95, lastBlockHit: -1, failCd: 0, failBlock: -1, failX: 0, failZ: 0 } };
  const actorHideEmpty = {
    alive: true, grounded: true, hp: 100, ink: 0.5, groundTeam: 1,
    pos: { x: 0, y: 0, z: 2.0 },
    weapon: { id: 's3-charger-pencil', catalogRecord: { family: 'charger', range: 22 } },
    weaponRunner: { charging: true, streaming: false, charge: 0.5 },
  };
  const chargerProf = deriveCombatBallistics(actorHideEmpty.weapon);
  const itHideEmpty = { fire: true, squid: false };
  evaluateCoverPeek(brainHideEmpty, Gblk, actorHideEmpty, 1 / 60, makeMove(0, 0), itHideEmpty, snapBlk, chargerProf, { isRanked: true });
  assert.equal(itHideEmpty.fire, false, 'empty-ink charger in HIDE must not force it.fire=true');
  assert.equal(itHideEmpty.squid, true, 'empty-ink charger in HIDE on own ink must drop to squid to refill');

  // 7. Splatling cornered on high ground above lethal water/void drop must clamp move to (0,0,0), never walk into water
  const brainWater = { strafe: 1 };
  const waterSplatling = {
    alive: true, grounded: true, hp: 60, hpMax: 100,
    pos: { x: 0, y: 3.0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-spinner-hypershort', catalogRecord: { family: 'splatling', range: 16 } },
    weaponRunner: { charging: false, streaming: false },
  };
  const Gwater = {
    level: {
      fallDeathY: -1.5,
      groundHeight: (x, z) => (Math.hypot(x, z) < 0.25 ? 3.0 : -5.0),
    },
  };
  const moveWater = makeMove(0, 1);
  const snapWater = { hasTarget: true, visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 10 } };
  const heldWater = evaluateElevationPosture(brainWater, Gwater, waterSplatling, snapWater, moveWater, 10, 16, 1 / 60);
  assert.equal(heldWater, true, 'splatling above lethal water drop must stay clamped');
  assert.equal(moveWater.x, 0);
  assert.equal(moveWater.z, 0);

  // 8. botCoverReset clears caches & cooldowns cleanly
  const brainReset = {
    a: { _coverMuzzleCache0: { x: 1, y: 2, z: 3 }, _coverMuzzleCache1: { x: 4, y: 5, z: 6 }, _strFullLobCache: { res: true }, intent: {} },
    _perception: { visible: true },
    _coverBombFailCd: 0.2,
    _ledgeSafeValid: true,
    _wallMissCd: 0.1,
    _chargeHoldWallT: 0.3,
    _streamWallClipT: 0.15,
    _lobChargeHoldT: 0.2,
    _coverTargetRef: {},
    _rankedDuelDwellT: 0.6,
    _rankedNoGoalGraceT: 0.4,
    _rankedDuelTargetRef: {},
  };
  botCoverReset(brainReset);
  assert.equal(brainReset._perception, null);
  assert.equal(brainReset._coverBombFailCd, 0);
  assert.equal(brainReset._ledgeSafeValid, false);
  assert.equal(brainReset._wallMissCd, 0);
  assert.equal(brainReset._chargeHoldWallT, 0);
  assert.equal(brainReset._streamWallClipT, 0);
  assert.equal(brainReset._lobChargeHoldT, 0);
  assert.equal(brainReset._coverTargetRef, null);
  assert.equal(brainReset._rankedDuelDwellT, 0);
  assert.equal(brainReset._rankedNoGoalGraceT, 0);
  assert.equal(brainReset._rankedDuelTargetRef, null);
  assert.equal(brainReset.a._coverMuzzleCache0, null);
  assert.equal(brainReset.a._coverMuzzleCache1, null);
  assert.equal(brainReset.a._strFullLobCache, null);
});
