import test from 'node:test';
import assert from 'node:assert/strict';

import { makeBotSpecialFixture } from './bot-special-fixture.mjs';
import { applyBlasterCombat } from '../runtime/bot-ai-blaster.mjs';
import { applyChargerCombat } from '../runtime/bot-ai-charger.mjs';
import { botWeakWeaponCombat, shouldAllowCommonRetreat } from '../runtime/bot-weak-weapon-combat.mjs';

const RATES = [30, 60, 120];

const fx = await makeBotSpecialFixture();
const { WEAPONS, G, BotBrain } = fx;

function makeMove(x = 0, z = 1) {
  return {
    x,
    y: 0,
    z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
    normalize() {
      const l = Math.hypot(this.x, this.y, this.z);
      if (l > 1e-6) { this.x /= l; this.y /= l; this.z /= l; }
      return this;
    },
  };
}

function setupBotPair(weaponId, dist, { groundTeam = 1, ink = 100 } = {}) {
  G.projectiles.clear();
  G.actors.length = 0;
  const w = WEAPONS[weaponId];
  assert.ok(w, `weapon ${weaponId} must exist in catalog`);
  const a = fx.make(w.special || 'trizooka', 0, [0, 0, 0], weaponId);
  const enemy = fx.make('trizooka', 1, [0, 0, dist]);
  enemy.hp = 10000;
  enemy.special = 0;
  a.special = 0;
  a.ink = ink;
  a.groundTeam = groundTeam;
  a.grounded = true;
  const b = new BotBrain(a);
  a.bot = b;
  b.target = enemy;
  b.seeTimer = 1.2;
  b.lostTimer = 0;
  b.think = 100;
  b.react = 0;
  b.acqT = 100;
  b.goalTimer = 100;
  b.repath = 100;
  b.bombCd = 100;
  b.dodgeCd = 100;
  b.mode = 'fight';
  fx.aim(a, b, enemy.pos);
  return { a, b, enemy, w };
}

test('H1-A: Splatlings do not auto-squid cancel active stream at dist > range * 1.15 on own ink (30/60/120Hz)', () => {
  const splatlings = [
    'splatling',
    's3-spinner-quick',
    's3-spinner-hyper',
    's3-spinner-downpour',
    's3-spinner-serein',
    's3-spinner-hypershort',
  ];
  for (const hz of RATES) {
    const dt = 1 / hz;
    for (const id of splatlings) {
      const range = WEAPONS[id].range;
      const dist = range * 1.17;
      const { a, b } = setupBotPair(id, dist, { groundTeam: 1, ink: 100 });
      a.weaponRunner.charging = false;
      a.weaponRunner.streaming = true;
      a.weaponRunner.charge = 0;
      if (a.weaponRunner.catalogState) {
        a.weaponRunner.catalogState.stream = 25;
        a.weaponRunner.catalogState.streamTime = 2.0;
        a.weaponRunner.catalogState.streamElapsed = 0.2;
      }
      b.update(dt);
      assert.equal(
        a.intent.squid,
        false,
        `${id} @${hz}Hz must not trigger auto-squid while streaming at dist=${dist.toFixed(2)} > 1.15*range`
      );
    }
  }
});

test('H1-C control: Scoped chargers still cancel preBand charge on own ink beyond real range', () => {
  for (const [id, dist] of [['s3-charger-longscope', 31.98], ['s3-charger-normalscope', 29.69]]) {
    const w = WEAPONS[id];
    const actor = {
      id: 99, hp: 100, weapon: w, pos: { x: 0, y: 0, z: 0 },
      intent: { fire: false, squid: false, jump: false, sub: false },
      weaponRunner: { charging: true, charge: 1.0, cooldown: 0 },
      groundTeam: 1, grounded: true, ground: { grate: false },
    };
    const brain = { react: 0, seeTimer: 1.2, lostTimer: 0, _chargerPreHold: 2.0, _chargerPreAborted: true };
    applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), {
      family: 'charger', dist, range: w.range, dx: 0, dz: dist,
      enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.9,
      idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
    });
    assert.equal(actor.intent.squid, true, `${id} keeps preBand dive-cancel on own ink beyond real range`);
    assert.equal(actor.intent.fire, false, `${id} scope does not hold fire during dive-cancel`);
  }
});

test('H2-A: S-BLAST92 jump-mode sweet spot does not backpedal and grounded mode respects real catalog reach (30/60/120Hz)', () => {
  const sblast = WEAPONS['s3-blaster-precision'];
  assert.ok(sblast?.catalogRecord?.parameters?.MoveJumpParam, 'S-BLAST92 catalog MoveJumpParam present');

  for (const hz of RATES) {
    const dt = 1 / hz;
    const actorClose = {
      id: 1,
      hp: 100,
      weapon: sblast,
      pos: { x: 0, y: 0, z: 0 },
      intent: { fire: false, squid: false, jump: false, sub: false },
      weaponRunner: { cooldown: 0, charging: false, catalogState: { stop: 0 } },
      groundTeam: 1,
      grounded: true,
    };
    const brainClose = { react: 0, strafeS: 0.3, target: { id: 2 }, t: 1.0, ph1: 0.2, _nearWater: () => false };
    const moveClose = makeMove(0, 1);
    applyBlasterCombat(brainClose, {}, actorClose, dt, moveClose, {
      family: 'blaster',
      dist: 8.3,
      range: sblast.range,
      dx: 0,
      dz: 8.3,
      enemyVisible: true,
      aimed: true,
      off: 0.02,
      inkFrac: 0.8,
      idealYaw: 0,
      idealPitch: 0,
      wantYaw: 0,
      wantPitch: 0,
    });
    assert.equal(actorClose.intent.jump, true, `S-BLAST92 @${hz}Hz uses jump-blast at 8.3m`);
    assert.ok(
      moveClose.z > -0.5,
      `S-BLAST92 @${hz}Hz must not hard-backpedal away from 8.3m jump-burst sweet spot (got move.z=${moveClose.z.toFixed(3)})`
    );

    const actorFar = {
      id: 2,
      hp: 100,
      weapon: sblast,
      pos: { x: 0, y: 0, z: 0 },
      intent: { fire: false, squid: false, jump: false, sub: false },
      weaponRunner: { cooldown: 0, charging: false, catalogState: { stop: 0 } },
      groundTeam: 1,
      grounded: true,
    };
    const brainFar = { react: 0, strafeS: 0.3, target: { id: 3 }, t: 1.0, ph1: 0.2, _nearWater: () => false };
    applyBlasterCombat(brainFar, {}, actorFar, dt, makeMove(0, 1), {
      family: 'blaster',
      dist: 17.8,
      range: sblast.range,
      dx: 0,
      dz: 17.8,
      enemyVisible: true,
      aimed: true,
      off: 0.01,
      inkFrac: 0.8,
      idealYaw: 0,
      idealPitch: 0,
      wantYaw: 0,
      wantPitch: 0,
    });
    assert.equal(actorFar.intent.fire, false, `S-BLAST92 @${hz}Hz must not whiff at 17.8m beyond real reach 16.89m`);
  }
});

test('H2-B: All blasters retain combat movement on flat & high ground while preserving upper-floor nav & common retreat (30/60/120Hz)', () => {
  const blasters = [
    'blaster',
    's3-blaster-short',
    's3-blaster-long',
    's3-blaster-lightshort',
    's3-blaster-light',
    's3-blaster-lightlong',
    's3-blaster-precision',
  ];
  for (const hz of RATES) {
    const dt = 1 / hz;
    for (const id of blasters) {
      const w = WEAPONS[id];
      const dist = Math.min(w.range * 0.65, 7.0);
      const actorHG = {
        id: 10,
        hp: 100,
        weapon: w,
        pos: { x: 0, y: 2.0, z: 0 },
        intent: { fire: false, squid: false, jump: false, sub: false },
        weaponRunner: { cooldown: 0, charging: false, catalogState: { stop: 0 } },
        groundTeam: 1,
        grounded: true,
      };
      const brainHG = {
        react: 0,
        seeTimer: 1.2,
        strafeS: 0.4,
        target: { id: 20, pos: { x: 0, y: 0, z: dist } },
        path: [0, 1],
        pi: 0,
        _combatDirectTarget: null,
        _nearWater: () => false,
      };
      const moveHG = makeMove(0, 1);
      const ctxHG = {
        family: 'blaster',
        dist,
        range: w.range,
        dx: 0,
        dz: dist,
        dy: -2.0,
        enemyVisible: true,
        aimed: true,
        off: 0.02,
        inkFrac: 0.8,
        idealYaw: 0,
        idealPitch: -0.25,
        wantYaw: 0,
        wantPitch: -0.25,
      };
      botWeakWeaponCombat(brainHG, {}, actorHG, dt, moveHG, ctxHG);
      assert.equal(ctxHG.preserveMove, false, `${id} @${hz}Hz holds high-ground move ownership`);

      const moveUp = makeMove(0, 1);
      const ctxUp = { ...ctxHG, dy: 2.5, preserveMove: undefined };
      const brainUp = { ...brainHG, target: { id: 21, pos: { x: 0, y: 4.5, z: dist } } };
      botWeakWeaponCombat(brainUp, {}, actorHG, dt, moveUp, ctxUp);
      assert.equal(ctxUp.preserveMove, true, `${id} @${hz}Hz yields to nav when enemy is on upper floor`);
    }
  }

  for (const id of ['blaster', 's3-blaster-long', 's3-blaster-light', 's3-blaster-precision']) {
    const a = { hp: 35, weapon: WEAPONS[id], weaponRunner: { charging: false, cooldown: 0.5 }, pos: { x: 0, y: 0, z: 0 } };
    const allow = shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 14 } } }, a);
    assert.equal(allow, true, `${id} keeps common retreat behavior unchanged`);
  }
});

test('H3-A: All rollers allow combat swings above real ink cost and never refill mid-pending (30/60/120Hz)', () => {
  const lowInkCombatCases = [
    { id: 'roller', ink: 11, belowCostInk: 5 },
    { id: 'roller-01', ink: 11, belowCostInk: 5 },
    { id: 's3-roller-compact', ink: 9, belowCostInk: 2 },
    { id: 's3-roller-hunter', ink: 11, belowCostInk: 5 },
    { id: 's3-roller-wide', ink: 11, belowCostInk: 6 },
    { id: 's3-roller-heavy', ink: 25, belowCostInk: 15 },
  ];

  for (const hz of RATES) {
    const dt = 1 / hz;
    for (const c of lowInkCombatCases) {
      const { b } = setupBotPair(c.id, 6.0, { groundTeam: 1, ink: c.ink });
      b.update(dt);
      assert.equal(
        b.mode,
        'fight',
        `${c.id} @${hz}Hz with ink=${c.ink}% (> swing cost) must stay in fight, not refill`
      );

      const { b: bLow } = setupBotPair(c.id, 6.0, { groundTeam: 1, ink: c.belowCostInk });
      bLow.update(dt);
      assert.equal(
        bLow.mode,
        'refill',
        `${c.id} @${hz}Hz with ink=${c.belowCostInk}% (< swing cost) must enter refill`
      );
    }

    const pendingCases = [
      { id: 's3-roller-heavy', ink: 8 },
      { id: 's3-roller-hunter', ink: 6 },
      { id: 's3-brush-heavy', ink: 8.2 },
    ];
    for (const pc of pendingCases) {
      const { a, b } = setupBotPair(pc.id, 6.0, { groundTeam: 2, ink: pc.ink });
      if (!a.weaponRunner.catalogState) a.weaponRunner.catalogState = { id: pc.id };
      a.weaponRunner.catalogState.pending = { remaining: 0.3, kind: 'swing' };
      b.update(dt);
      assert.equal(
        b.mode,
        'fight',
        `${pc.id} @${hz}Hz mid-pending windup must stay in fight (got mode=${b.mode})`
      );
      assert.ok(
        a.aimPitch > -0.7,
        `${pc.id} @${hz}Hz mid-pending must not slam aimPitch into floor (got ${a.aimPitch.toFixed(2)})`
      );
    }
  }
});
