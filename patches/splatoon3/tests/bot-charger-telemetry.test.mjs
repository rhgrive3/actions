import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createChargerTelemetrySink,
  recordChargerTelemetryTick,
  recordChargerTelemetryEvent,
  resetChargerTelemetryMatchState,
  summarizeChargerTelemetry,
} from '../runtime/bot-charger-telemetry.mjs';
import { fixture } from './source-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeHeadlessRenderer(THREE) {
  return {
    capabilities: { isWebGL2: false },
    getContext: () => ({}),
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    getClearColor: (c) => (c ? c.set(0x000000) : new THREE.Color(0)),
    getClearAlpha: () => 0,
    setClearColor: () => {},
    clear: () => {},
    render: () => {},
    readRenderTargetPixels: () => {},
  };
}

test('Opt-in telemetry: null/undefined sink is a strict no-op and never throws', () => {
  assert.doesNotThrow(() => {
    recordChargerTelemetryTick(null, null, null, null, null, null, 1 / 60);
    recordChargerTelemetryTick(undefined, {}, {}, {}, {}, {}, 1 / 60);
    recordChargerTelemetryEvent(null, 'charger', 'combatRangeHookCancelled', 1);
  });
  const empty = summarizeChargerTelemetry(null);
  assert.deepEqual(empty, { byWeapon: {}, bySlot: {}, globalEvents: {} });
});

test('Opt-in telemetry: accurately aggregates wastedCharge, canFireNotFiring, stall, chargeHist, stomps, modes, and detect-to-attack latency', () => {
  const sink = createChargerTelemetrySink();
  const dt = 1 / 60;
  const enemy = { pos: { x: 0, y: 0, z: 12 } };
  const weapon = Object.freeze({ id: 's3-charger-normalscope', rangeMax: 26, catalogRecord: { id: 's3-charger-normalscope' } });

  const actor = {
    nid: '0:2',
    alive: true,
    form: 'kid',
    ink: 80,
    inkMax: 100,
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    weapon,
  };
  const brain = { mode: 'paint', target: null, seeTimer: 0, _range: () => 23.4 };
  const runner = { charging: false, charge: 0, cooldown: 0, s3ChargerPostShot: 0, s3ReleaseHold: false, catalogState: { pending: false, rounds: 0 } };
  const intent = { fire: false, squid: false };

  // Tick 1: alive, kid, plenty ink, paint mode, not firing, speed=0 -> canFireNotFiring + stall
  recordChargerTelemetryTick(sink, actor, brain, weapon, runner, intent, dt);

  // Tick 2-3: charge to 0.40 then cancel without firing -> wastedChargeCount = 1
  runner.charging = true;
  runner.charge = 0.40;
  intent.fire = true;
  actor.vel.x = 1.0;
  recordChargerTelemetryTick(sink, actor, brain, weapon, runner, intent, dt);

  runner.charging = false;
  runner.charge = 0;
  intent.fire = false;
  recordChargerTelemetryTick(sink, actor, brain, weapon, runner, intent, dt);

  // Tick 4-5: acquire enemy in range -> charge to 0.98 -> fire shot (detect-to-attack latency = 1*dt)
  brain.mode = 'fight';
  brain.target = enemy;
  brain.seeTimer = 1.2;
  runner.charging = true;
  runner.charge = 0.98;
  intent.fire = true;
  recordChargerTelemetryTick(sink, actor, brain, weapon, runner, intent, dt);

  runner.charging = false;
  runner.charge = 0;
  runner.cooldown = 0.12;
  intent.fire = false;
  recordChargerTelemetryTick(sink, actor, brain, weapon, runner, intent, dt);

  // Tick 6: releaseHoldStomped + pendingStomped + lowInk + inkEmpty + outOfRangeCombat + retreat
  brain.mode = 'retreat';
  enemy.pos.z = 30; // > 23.4m
  actor.ink = 4;
  runner.cooldown = 0;
  runner.s3ReleaseHold = true;
  runner.catalogState.pending = true;
  intent.squid = true;
  recordChargerTelemetryTick(sink, actor, brain, weapon, runner, intent, dt);

  // Tick 7: reengage back into fight
  brain.mode = 'fight';
  runner.s3ReleaseHold = false;
  runner.catalogState.pending = false;
  intent.squid = false;
  recordChargerTelemetryTick(sink, actor, brain, weapon, runner, intent, dt);

  // Explicit hook event
  recordChargerTelemetryEvent(sink, 's3-charger-normalscope', 'combatRangeHookCancelled', 2);

  const summary = summarizeChargerTelemetry(sink);
  const w = summary.byWeapon['s3-charger-normalscope'];
  assert.ok(w, 'weapon summary must exist');
  assert.equal(w.ticks, 7);
  assert.equal(w.aliveTicks, 7);
  assert.equal(w.wastedChargeCount, 1);
  assert.equal(w.shotsFired, 1);
  assert.ok(Math.abs(w.avgChargeAtRelease - 0.98) < 1e-9);
  assert.deepEqual(w.chargeHist, [0, 0, 0, 0, 1]);
  assert.equal(w.canFireNotFiringTicks >= 1, true);
  assert.equal(w.stallTicks >= 1, true);
  assert.equal(w.releaseHoldStomped, 1);
  assert.equal(w.pendingStomped, 1);
  assert.equal(w.combatRangeHookCancelled, 2);
  assert.equal(w.lowInkTicks, 2);
  assert.equal(w.inkEmptyTicks, 2);
  assert.equal(w.outOfRangeCombatTicks, 2);
  assert.equal(w.retreatCount, 1);
  assert.equal(w.reengageCount, 1);
  assert.equal(w.modeSwitches, 3); // paint->fight->retreat->fight
  assert.equal(w.detectToAttackLatency.count, 1);
  assert.ok(Math.abs(w.detectToAttackLatency.meanSec - dt) < 1e-9);
  assert.equal(summary.bySlot['0:2'].shotsFired, 1);
});

test('Opt-in telemetry: real-engine 10s 4v4 match produces bit-identical turf, K/D, and positions with sink=null vs enabled sink', async () => {
  async function runShortMatch(enableTelemetry) {
    const f = await fixture({
      fullRuntime: true,
      productionComposition: true,
      realProjectiles: true,
      adaptNative: adaptBuildSource,
      adaptRuntime: adaptBuildSource,
      vmMathRandom: mulberry32(77701),
      extraExports: `
        export { Match } from './inkwave-public/src/game/match.js';
        export { BotBrain } from './inkwave-public/src/game/bots.js';
        export { NavGraph } from './inkwave-public/src/game/nav.js';
        export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
        export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
      `,
    });

    class HeadlessPaint extends f.PaintSystem {
      _initGPU() {
        this.quads = 0;
        this.dryMesh = { visible: false };
        this._dryU = { uDry: { value: 0 } };
      }
      _pushQuad() {}
      _drawQuads() { this.quads = 0; }
    }

    const { G, THREE } = f;
    const layout = f.MAP_LAYOUTS.tidewater;
    const colliders = f.map3ArtColliders(layout);
    const level = new f.Level(layout, colliders);
    const physics = new f.Physics(level);
    const nav = new f.NavGraph(level, physics);

    f.VM_MATH.random = mulberry32(77701);
    G.level = level;
    G.physics = physics;
    G.nav = nav;
    G.scene = new THREE.Scene();
    G.camera = { position: new THREE.Vector3(0, 24, 0) };
    G.time = 0;
    G.actors = [];
    if (!G.projectiles) G.projectiles = new f.Projectiles(G.scene);
    G.projectiles.clear();
    G.paint = new HeadlessPaint(makeHeadlessRenderer(THREE), level, { atlasSize: 1024, cell: 0.5 });

    const durationSec = 10;
    G.match = {
      mode: 'turf',
      opts: {},
      state: 'playing',
      duration: durationSec,
      time: durationSec,
      actors: G.actors,
      ranked: null,
      playing: () => G.match.state === 'playing',
      canRespawn: () => G.match.state === 'playing',
    };

    const sink = enableTelemetry ? createChargerTelemetrySink() : null;
    const lineups = [
      ['shooter', 'shooter', 'charger', 's3-charger-normalscope'],
      ['shooter', 'shooter', 's3-charger-long', 's3-charger-light'],
    ];

    const bots = [];
    for (let team = 0; team < 2; team++) {
      const pad = level.spawnPads[team];
      for (let slot = 0; slot < 4; slot++) {
        const weaponId = lineups[team][slot];
        const a = f.make(weaponId);
        delete a._integrate;
        delete a._finishFrame;
        delete a._spawnBarrier;
        a.team = team;
        a.slot = slot;
        a.nid = `${team}:${slot}`;
        a.isBot = true;
        a.alive = true;
        a.form = 'kid';
        const ang = (slot / 4) * Math.PI * 2 + 0.6;
        const sx = (pad.x ?? pad[0]) + Math.cos(ang) * 1.2;
        const sz = (pad.z ?? pad[2]) + Math.sin(ang) * 1.2;
        const sy = level.groundHeight?.(sx, sz);
        a.spawnAt(new THREE.Vector3(sx, Number.isFinite(sy) ? sy : (pad.y ?? pad[1]), sz), team === 0 ? 0 : Math.PI);
        a.invuln = 0;
        a.kidT = 5;
        if (a.character) {
          a.character.actor = a;
          a.character.update = () => {};
          a.character.getMuzzle = (out) =>
            out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
        }
        const b = new f.BotBrain(a, 'normal');
        a.bot = b;
        bots.push({ a, b, weaponId });
      }
    }

    const step = 1 / 60;
    const totalTicks = durationSec * 60;
    for (let tick = 0; tick < totalTicks; tick++) {
      G.time += step;
      G.match.time = Math.max(0, durationSec - G.time);
      for (let i = 0; i < bots.length; i++) {
        bots[i].b.update(step);
      }
      for (let i = 0; i < bots.length; i++) {
        bots[i].a.update(step);
      }
      G.projectiles.update(step);
      for (let i = 0; i < bots.length; i++) {
        const { a, b } = bots[i];
        recordChargerTelemetryTick(sink, a, b, a.weapon, a.weaponRunner, a.intent, step);
      }
    }

    const snapshot = bots.map(({ a, weaponId }) => ({
      nid: a.nid,
      weaponId,
      turf: a.stats?.turf ?? 0,
      kills: a.stats?.splats ?? a.stats?.kills ?? 0,
      deaths: a.stats?.deaths ?? 0,
      pos: [a.pos.x, a.pos.y, a.pos.z],
    }));

    return { snapshot, summary: summarizeChargerTelemetry(sink) };
  }

  const offRun = await runShortMatch(false);
  const onRun = await runShortMatch(true);

  assert.deepEqual(
    onRun.snapshot,
    offRun.snapshot,
    'Enabling opt-in telemetry must produce bit-identical turf, K/D, and positions for all 8 actors'
  );

  // Verify real-engine match actually recorded meaningful telemetry for chargers
  for (const wid of ['charger', 's3-charger-normalscope', 's3-charger-long', 's3-charger-light']) {
    const w = onRun.summary.byWeapon[wid];
    assert.ok(w, `Real-engine telemetry must include ${wid}`);
    assert.equal(w.ticks, 600, `${wid} must record all 600 ticks`);
    assert.ok(w.aliveTicks > 0, `${wid} must have positive aliveTicks`);
  }
});

test('Phase 4 R1: R-PEN magazine cancel counts as wastedCharge (not fake shots), NaN coords safe, and resetChargerTelemetryMatchState clears slot state', () => {
  const sink = createChargerTelemetrySink();
  const actor = {
    nid: '0:0',
    alive: true,
    form: 'kid',
    pos: { x: 0, y: 0, z: 0 },
    ink: 100,
    maxInk: 100,
    groundTeam: 1,
    team: 0,
  };
  const weapon = { id: 's3-charger-pencil', rangeMax: 26.04 };
  const brain = { mode: 'paint', seeTimer: 0, target: null };
  const wr = { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 5 } };
  const intent = { fire: false, squid: false };

  // Tick 1: magazine has 5 rounds
  recordChargerTelemetryTick(sink, actor, brain, weapon, wr, intent, 1 / 60);
  // Tick 2: magazine cancelled (rounds drops 5 -> 0 with cooldown=0, postShot=0)
  wr.catalogState.rounds = 0;
  recordChargerTelemetryTick(sink, actor, brain, weapon, wr, intent, 1 / 60);

  let s = summarizeChargerTelemetry(sink).byWeapon['s3-charger-pencil'];
  assert.equal(s.shotsFired, 0, 'Magazine cancel without cooldown/postShot must NOT count as shotsFired');
  assert.equal(s.wastedChargeCount, 1, 'Magazine cancel must increment wastedChargeCount');

  // Tick 3: NaN enemy coords must not corrupt engageDistSum
  actor.pos = { x: NaN, y: 0, z: 0 };
  brain.mode = 'attack';
  brain.seeTimer = 1;
  brain.target = { pos: { x: 10, y: 0, z: 10 } };
  recordChargerTelemetryTick(sink, actor, brain, weapon, wr, intent, 1 / 60);
  s = summarizeChargerTelemetry(sink).byWeapon['s3-charger-pencil'];
  assert.equal(s.outOfRangeCombatTicks, 0, 'NaN coords must not poison outOfRangeCombatTicks');

  // Reset match state clears per-actor slot tracking without losing accumulated match counters
  resetChargerTelemetryMatchState(sink);
  const st = sink._slots.get('0:0');
  assert.equal(st.prevMode, null, 'resetChargerTelemetryMatchState must clear transient prevMode');
  assert.equal(st.detectTargetRef, null, 'resetChargerTelemetryMatchState must clear transient detectTargetRef');
  assert.equal(st.prevRounds, 0, 'resetChargerTelemetryMatchState must clear transient prevRounds');
});

// m7 F1 (p4fix): out-of-range combat ticks must use the last-seen (tracked)
// target position, not the live target position, while the enemy is not
// strictly visible (seeTimer<=1). The live pos of a barely/lost target is
// true-state information the brain cannot legitimately use.
test('p4fix F1: outOfRange uses last-seen position, not live target pos', () => {
  const sink = createChargerTelemetrySink();
  const dt = 1 / 60;
  const enemy = { pos: { x: 0, y: 0, z: 12 } }; // in range (23.4) when strictly seen
  const weapon = Object.freeze({ id: 's3-charger-normalscope', rangeMax: 26, catalogRecord: { id: 's3-charger-normalscope' } });
  const actor = {
    nid: '0:2', alive: true, form: 'kid', ink: 80, inkMax: 100,
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, weapon,
  };
  const brain = { mode: 'fight', target: enemy, seeTimer: 1.2, _range: () => 23.4 };
  const runner = { charging: false, charge: 0, cooldown: 0, s3ChargerPostShot: 0, s3ReleaseHold: false, catalogState: { pending: false, rounds: 0 } };
  const intent = { fire: false, squid: false };

  // Tick 1: strictly visible (seeTimer>1) at 12m -> last-seen recorded, in range.
  recordChargerTelemetryTick(sink, actor, brain, weapon, runner, intent, dt);
  // Tick 2: no longer strictly visible (seeTimer=0.5, enemyVisible still true);
  // live target position jumps to 30m (true state only). Must NOT count.
  brain.seeTimer = 0.5;
  enemy.pos.z = 30;
  recordChargerTelemetryTick(sink, actor, brain, weapon, runner, intent, dt);

  const w = summarizeChargerTelemetry(sink).byWeapon['s3-charger-normalscope'];
  assert.ok(w, 'weapon summary must exist');
  assert.equal(w.outOfRangeCombatTicks, 0, 'live pos of a not-strictly-visible target must not drive out-of-range counting');
});
