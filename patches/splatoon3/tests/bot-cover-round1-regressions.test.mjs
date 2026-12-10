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
    '    if (!a.alive) { it.move.set(0, 0, 0); it.fire = it.squid = it.sub = it.jump = it.special = false; this.path = null; this.target = null; this.hasLastSeen = false; this._wasDead = true; this.mvMag = 0; return; }',
    '      this._perceive();',
    '    if (this.target && this.seeTimer > 1 + 1e-9) { this.lastSeenPos.copy(this.target.pos); this.hasLastSeen = true; this._lastSeenForm = this.target.form; }',
    '    else if (!this.target) this.hasLastSeen = false;',
    '        _wctx.enemyVisible = enemyVisible;',
    '        const _weakAim = botWeakWeaponCombat(this, G, a, dt, move, _wctx);',
    '        if (_weakAim) { wantYaw = _weakAim.wantYaw; wantPitch = _weakAim.wantPitch; }',
    '        wantPitch = botApplyTurfCombatPaint(this, G, a, dt, move, wantMove, wantYaw, wantPitch, dist, range, inkFrac);',
    '        // retreat: swim away through own ink, keep eyes on the threat\n        it.squid = true;',
    '      }\n    }\n    this._tail(dt, move, wantYaw, wantPitch, aimDist, wantMove);\n  }',
    '  _pickRetreat() {\n    const a = this.a, t = this._trackedTarget();',
    "    g.pos.copy(this.lastSeenPos); g.vel.set(0, 0, 0); g.form = this._lastSeenForm === 'squid' ? 'human' : (this._lastSeenForm || 'kid');\n    return g;",
    '        const lastSeenFar = this.hasLastSeen && this.lastSeenPos.distanceTo(a.pos) > aw + 6;',
    '        if (this.lostTimer > 2.5 || lastSeenFar) this.target = null;',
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
  assert.ok(out.includes('Boolean(G.match?.ranked)'), 'must use G.match?.ranked (not rankedEngine)');
  assert.ok(!out.includes('rankedEngine'), 'must not reference nonexistent rankedEngine');
  assert.ok(
    out.includes('const lastSeenFar = this.hasLastSeen && this.lastSeenPos.distanceTo(a.pos) > aw + 6;') &&
    out.includes('if (this.lostTimer > 2.5 || lastSeenFar) this.target = null;'),
    '_perceive drop must never read live this.target.pos when !hasLastSeen'
  );
  // #2099 settled spec (G2 reverted): while seeTimer > 1 the sync copies the
  // live target pos/form EVERY tick; the cover adapter must not re-gate it
  // to _perceive ticks only.
  assert.ok(
    out.includes('if (this.target && this.seeTimer > 1 + 1e-9) { this.lastSeenPos.copy(this.target.pos); this.hasLastSeen = true; this._lastSeenForm = this.target.form; }'),
    'visible-window every-tick lastSeenPos sync must be preserved verbatim'
  );
  assert.ok(
    !out.includes('_coverLastSyncedPerceiveSeq'),
    'cover adapter must not perceive-gate the lastSeenPos sync (G2 was reverted in #2099)'
  );
});
