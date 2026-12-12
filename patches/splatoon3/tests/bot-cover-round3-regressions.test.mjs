import test from 'node:test';
import assert from 'node:assert/strict';

import { readFileSync } from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { checkLiveMuzzleWallClip } from '../runtime/bot-cover-perception.mjs';
import { evaluateCoverPeek } from '../runtime/bot-cover-peek.mjs';
import { deriveCombatBallistics } from '../runtime/bot-cover-ballistics.mjs';
import { botCoverTailFireGuard } from '../runtime/bot-cover-combat.mjs';

function makeVec(x = 0, y = 0, z = 0) {
  return {
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
  };
}

test('R3-1: composed bots.js has no tautological Hook 11 wrapper and preserves bot-last-seen-tracking contract', () => {
  const raw = readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url), 'utf8');
  const composed = adaptBuildSource('src/game/bots.js', raw);
  assert.ok(!composed.includes('{ if (!this._targetHidden()) this._pathTo(this.target.pos, 0.6); }'));
  assert.ok(composed.includes('botCoverTailFireGuard(this, G, a, it, aimDist, dt);'));
});

test('R3-2: checkLiveMuzzleWallClip catches high-ground perch horizontal ledge-lip hits (point.y === actor.pos.y)', () => {
  const actor = {
    pos: makeVec(0, 4.0, 0),
    aimYaw: 0,
    aimPitch: -0.35,
    weapon: { id: 'shooter', family: 'shooter', range: 14 },
  };
  const brain = { aimYaw: 0, aimPitch: -0.35 };
  const snap = { hasTarget: true, visible: true, muzzleClear: true, pos: makeVec(0, 0.0, 10) };
  const G = {
    physics: {
      segment: (_a, _b, out) => {
        out.hit = true;
        out.dist = 1.4;
        out.block = 7;
        out.normal.set(0, 1, 0); // horizontal top face of perch
        out.point.set(0, 4.0, 1.4); // exact same Y as actor.pos.y
        return out;
      },
    },
  };
  const clipped = checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, 10, snap);
  assert.equal(clipped, true, 'must catch horizontal perch lip hit when shooting downward');
  assert.equal(snap.muzzleClear, true, 'must not mutate snap.muzzleClear cache');
});

test('R3-3: OPEN lateral fallback does not override dual-edge ledge/water rejection when blk >= 0', () => {
  const brain = { mode: 'fight', _coverState: null };
  const actor = {
    pos: makeVec(0, 4.0, 0),
    alive: true,
    hp: 100,
    ink: 100,
    weapon: { id: 'shooter', family: 'shooter', range: 14 },
  };
  const profile = deriveCombatBallistics(actor.weapon);
  const snap = {
    hasTarget: true,
    visible: false,
    muzzleClear: false,
    occluderBlock: 3,
    pos: makeVec(0, 4.0, 10),
    lastSeenAge: 0.1,
  };
  // Narrow bridge: block 3 exists, but both left and right edges drop into void (-Infinity)
  const G = {
    level: {
      blocks: [null, null, null, { x: 0, y: 4.5, z: 3, sx: 1.5, sy: 2, sz: 1.5, rotY: 0 }],
      groundHeight: (x) => (Math.abs(x) < 0.4 ? 4.0 : -Infinity),
    },
    physics: {
      bodyFits: () => true,
      los: () => false,
    },
  };
  const move = makeVec(0, 0, 0);
  const it = { fire: true };
  evaluateCoverPeek(brain, G, actor, 0.05, move, it, snap, profile, { isRanked: true, holdHighGround: true });
  assert.equal(move.x, 0, 'must NOT blindly step laterally off narrow bridge when selectPeekEdge rejected both sides');
  assert.equal(move.z, 0);
});

test('R3-4: Charge weapon hiding with low ink (< 0.25) refills in squid instead of forcing it.fire = true', () => {
  const brain = {
    mode: 'fight',
    _coverState: {
      state: 'HIDE',
      stateT: 0.1,
      lockT: 0.1,
      holdDuelLock: true,
      occluderBlock: 1,
      hasHide: true,
      hideX: 0,
      hideZ: 0,
      hasPeek: true,
      peekX: 2,
      peekZ: 0,
      edgeSide: 1,
      prevCharging: false,
      damagedEdgeT: 0,
      scanCooldown: 0,
      scanTick: 0,
    },
  };
  const actor = {
    pos: makeVec(0, 0, 0),
    alive: true,
    hp: 100,
    ink: 15, // 15% ink -> low ink recovery
    groundTeam: 1,
    weapon: { id: 'charger', family: 'charger', range: 20, chargeTime: 1.0 },
    weaponRunner: { charging: false, charge: 0 },
  };
  const profile = deriveCombatBallistics(actor.weapon);
  const snap = { hasTarget: true, visible: false, muzzleClear: false, pos: makeVec(0, 0, 15), lastSeenAge: 0.1 };
  const G = { PLAYER: { hp: 100, inkMax: 100 }, physics: {}, level: {} };
  const move = makeVec(0, 0, 0);
  const it = { fire: true, squid: false };
  evaluateCoverPeek(brain, G, actor, 0.05, move, it, snap, profile, { isRanked: true });
  assert.equal(it.fire, false, 'low-ink charger in HIDE must not force fire');
  assert.equal(it.squid, true, 'low-ink charger on own ink in HIDE must submerge to refill');
});

test('R3-5: Splatling streaming wall-cancel skips squid dip on enemy ink (groundTeam === 2) but allows neutral/own solid ground', () => {
  const actor = {
    pos: makeVec(0, 2, 0),
    groundTeam: 2, // enemy ink
    ground: { hit: true, grate: false, block: 1 },
    weapon: { id: 'heavy-splatling', family: 'splatling', range: 18, chargeTime: 1.2 },
    weaponRunner: { streaming: true, charging: false, charge: 0 },
  };
  const G = {
    physics: {
      segment: (_a, _b, out) => { out.hit = true; out.dist = 1.0; out.normal.set(0, 0, -1); out.point.set(0, 2.8, 1.0); return out; },
    },
    match: {},
  };
  const snap = { hasTarget: true, visible: false, pos: makeVec(0, 2, 2.0) };
  const brain = { mode: 'fight', aimYaw: 0, aimPitch: 0, _perception: snap, _streamWallClipT: 0.20 };

  const itEnemy = { fire: true, squid: false };
  botCoverTailFireGuard(brain, G, actor, itEnemy, 2.0);
  assert.equal(itEnemy.fire, false);
  assert.equal(itEnemy.squid, false, 'must not force squid dip on enemy ink');

  actor.groundTeam = 0; // neutral unpainted ground: cancel fire without slow dry-land squid
  const itNeutral = { fire: true, squid: false };
  botCoverTailFireGuard(brain, G, actor, itNeutral, 2.0);
  assert.equal(itNeutral.fire, false);
  assert.equal(itNeutral.squid, false, 'neutral unpainted ground must not flop into dry-land squid');

  actor.groundTeam = 1; // own ink: safe squid cancel
  const itOwn = { fire: true, squid: false };
  botCoverTailFireGuard(brain, G, actor, itOwn, 2.0);
  assert.equal(itOwn.fire, false);
  assert.equal(itOwn.squid, true, 'own solid ink safely cancels splatling wall stream');
});

test('R3-6: botCoverTailFireGuard in ranked mode allows clear objective fire when enemy occluded, but blocks live wall clip', () => {
  const mkPhysics = (hitWall) => ({
    segment(_a, _b, out) {
      if (hitWall) {
        out.hit = true;
        out.dist = 1.5;
        out.normal = { x: 0, y: 0, z: -1 };
        out.point = { x: 0, y: 1.0, z: 1.5 };
      } else {
        out.hit = false;
        out.dist = Infinity;
      }
      return out;
    },
  });
  const mkActor = () => ({
    pos: { x: 0, y: 0, z: 0 },
    yaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    weapon: { id: 'shooter', type: 'shooter', range: 14, projSpeed: 30, grav: 28 },
    weaponRunner: {},
  });
  const mkBrain = () => ({
    mode: 'ranked',
    aimYaw: 0,
    aimPitch: 0,
    _perception: {
      hasTarget: true,
      visible: false,
      pos: { x: 0, y: 0, z: 10 },
    },
  });

  // Clear objective fire (no wall before aimDist=6): must NOT suppress it.fire
  const itClear = { fire: true, squid: false };
  botCoverTailFireGuard(mkBrain(), { physics: mkPhysics(false) }, mkActor(), itClear, 6, 1 / 60);
  assert.equal(itClear.fire, true, 'clear objective fire in ranked mode must be preserved');

  // Solid wall at 1.5m before aimDist=6: must suppress it.fire
  const itBlocked = { fire: true, squid: false };
  botCoverTailFireGuard(mkBrain(), { physics: mkPhysics(true) }, mkActor(), itBlocked, 6, 1 / 60);
  assert.equal(itBlocked.fire, false, 'direct wall slam in ranked mode must be suppressed');

  // Rainmaker carrier (_rankedCarrier === true) must NEVER have its charge-hold aborted
  const carrierBrain = mkBrain();
  carrierBrain._rankedCarrier = true;
  const itCarrier = { fire: true, squid: false };
  botCoverTailFireGuard(carrierBrain, { physics: mkPhysics(true) }, mkActor(), itCarrier, 6, 1 / 60);
  assert.equal(itCarrier.fire, true, 'Rainmaker carrier charge-hold must never be aborted by tail fire guard');
});
