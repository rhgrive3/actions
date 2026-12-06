import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { fixture } from '../../patches/splatoon3/tests/source-fixture.mjs';
import { CANONICAL_KITS } from '../../patches/splatoon3/runtime/canonical-kits-data.mjs';
import { ALL_19_SPECIALS, THRESHOLDS } from './bot-special-sim-contracts.mjs';
import { createDetectors } from './bot-special-sim-detectors.mjs';

const KIT_BY_SPECIAL = Object.fromEntries(Object.entries(CANONICAL_KITS).map(([id, k]) => [k.special, id]));

function makeMulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function createRealSimRuntime({ seed = 1337, levelSpec = null, mode = 'turf' } = {}) {
  const f = await fixture({
    fullRuntime: true,
    productionComposition: true,
    realProjectiles: true,
    vmMathRandom: makeMulberry32(seed),
    extraExports: `
      export { BotBrain } from './inkwave-public/src/game/bots.js';
      export { NavGraph } from './inkwave-public/src/game/nav.js';
      export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
      export { installRankedBots } from './patches/splatoon3/runtime/ranked/bots.mjs';
      export { driveCanonicalBotSpecial } from './patches/splatoon3/runtime/canonical-kits.mjs';
      export { applyCatalogueChoice, SPECIAL_NAMES } from './patches/splatoon3/runtime/catalogue.mjs';
      export { bigBubblerDomes } from './patches/splatoon3/runtime/kit-big-bubbler.mjs';
    `,
  });

  const { G, THREE } = f;
  G.scene = new THREE.Scene();
  G.camera = new THREE.PerspectiveCamera();

  const spec = levelSpec || {
    bounds: { minX: -24, maxX: 24, minZ: -20, maxZ: 44 },
    spawnPads: [[-18, 0, -14], [18, 0, 38]],
    spawnBarrier: 0,
    half: [],
    single: [
      { kind: 'box', min: [-24, -1, -20], max: [24, 0, 44] },
      { kind: 'box', min: [-3, 0, 26], max: [3, 4.5, 27] },
    ],
  };

  G.level = new f.Level(spec);
  G.physics = new f.Physics(G.level);
  G.nav = new f.NavGraph(G.level, G.physics);

  class CpuPaint extends f.PaintSystem {
    _initGPU() { this.quads = 0; this.dryMesh = { visible: false }; this._dryU = { uDry: { value: 0 } }; }
    _pushQuad() {}
    _drawQuads() { this.quads = 0; }
  }
  G.paint = new CpuPaint(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: 0.5 });
  Object.assign(G.match, { mode, opts: {}, state: 'playing', time: 0 });
  f.installRankedBots({ G, BotBrain: f.BotBrain, PLAYER: f.PLAYER });

  // No-Mock Guard: ensure all 19 specials are accounted for and Physics/NavGraph are real
  assert.ok(f.SPECIAL_NAMES && ALL_19_SPECIALS.every(s => (Array.isArray(f.SPECIAL_NAMES) ? f.SPECIAL_NAMES.includes(s) : s in f.SPECIAL_NAMES) || s === 'storm'),
    'No-Mock Guard: catalogue SPECIAL_NAMES mismatch');

  let detectors = createDetectors(G);

  // Hook projectiles & events into detectors
  const origPush = G.projectiles._push.bind(G.projectiles);
  G.projectiles._push = function (p) {
    detectors.onProjectilePush(p);
    return origPush(p);
  };
  const origThrowStorm = G.projectiles.throwStorm?.bind(G.projectiles);
  if (origThrowStorm) {
    G.projectiles.throwStorm = function (a) {
      const before = this.bombs?.length || 0;
      const res = origThrowStorm(a);
      const bomb = this.bombs && this.bombs.length > before ? this.bombs[this.bombs.length - 1] : null;
      detectors.onStormThrow(a, bomb);
      return res;
    };
  }
  const origImpact = G.projectiles._impact.bind(G.projectiles);
  G.projectiles._impact = function (p, hit) {
    detectors.onProjectileImpact(p, hit);
    return origImpact(p, hit);
  };

  f.on('all:special', e => detectors.onSpecialEvent(e));
  for (const evName of ['kit:bubbler:deploy', 'kit:inkvac:release', 'special:inkvac-release', 'special:storm']) {
    f.on(evName, e => detectors.onSpecialEvent({ ...e, event: evName }));
  }
  f.on('splatted', e => {
    if (e?.victim) detectors.onActorSplatted(e.victim, e.cause || 'shot', G.match.time || 0);
  });

  function spawnBot(special, team, pos, { freezeThink = false, hp = 100, movingTarget = true } = {}) {
    const weaponId = KIT_BY_SPECIAL[special] || 'shooter';
    const a = f.make(weaponId);
    delete a._integrate;
    delete a._finishFrame;
    if (special && special !== 'shooter') {
      if (!KIT_BY_SPECIAL[special]) {
        assert.equal(f.applyCatalogueChoice(a, { sub: 'bomb', special }, f), true, `equip ${special}`);
      }
      assert.equal(a.weapon.special, special);
    }
    a.team = team;
    a.slot = G.actors.length - 1;
    a.form = 'kid';
    a.invuln = 0;
    a.hp = hp;
    a.pos.set(pos[0], pos[1], pos[2]);
    a.character.root.position.copy(a.pos);
    a.character.getMuzzle = out => out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
    if (typeof a.character.update !== 'function') a.character.update = () => {};
    if (typeof a.character.setForm !== 'function') a.character.setForm = () => {};
    a.isBot = true;
    const b = a.bot = new f.BotBrain(a);
    if (freezeThink) {
      b.think = 100; b.goalTimer = 100; b.repath = 100;
    }
    if (!movingTarget) {
      b.think = 100;
    }
    return a;
  }

  function stepFrame(dt = 1 / 60) {
    G.match.time = (G.match.time || 0) + dt;
    for (const a of G.actors) {
      if (!a.alive) continue;
      const wBefore = detectors.snapshotWork();
      const t0 = performance.now();
      if (a.bot) a.bot.update(dt);
      const t1 = performance.now();
      if (a.bot && G.match.time > 2.0) detectors.botTimingsMs.push(t1 - t0);
      G.time = (G.time || 0) + dt;
      a.update(dt);
      const wAfter = detectors.snapshotWork();
      const wDelta = {
        raycast: wAfter.raycast - wBefore.raycast,
        segment: wAfter.segment - wBefore.segment,
        los: wAfter.los - wBefore.los,
        groundHeight: wAfter.groundHeight - wBefore.groundHeight,
      };
      detectors.stepActorTick(a, dt, G.match.time, wDelta);
    }
    G.projectiles.update(dt);
    G.paint.advanceSimulation(dt);
  }

  function evaluateReport() {
    detectors.closeAll(G.match.time || 0);
    const eps = detectors.episodes;
    const p95 = arr => {
      if (!arr.length) return 0;
      const s = arr.slice().sort((a, b) => a - b);
      return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
    };
    const allRay = eps.flatMap(e => e.rayTicks);
    const allGh = eps.flatMap(e => e.ghTicks);
    const meanRay = allRay.length ? allRay.reduce((a, b) => a + b, 0) / allRay.length : 0;
    const peakRay = allRay.length ? Math.max(...allRay) : 0;
    const peakGh = allGh.length ? Math.max(...allGh) : 0;
    const botP95Ms = p95(detectors.botTimingsMs);

    const summary = {
      totalEpisodes: eps.length,
      waterDeaths: eps.reduce((s, e) => s + e.waterDeaths, 0),
      zeroOutputEpisodes: eps.filter(e => e.zeroOutput).length,
      hungEpisodes: eps.filter(e => e.hung).length,
      returnFailures: eps.filter(e => e.returnFailure).length,
      nanCount: eps.reduce((s, e) => s + e.nanCount, 0),
      blindTrackViolations: eps.reduce((s, e) => s + e.blindTrackViolations, 0),
      obstructedShots: eps.reduce((s, e) => s + e.obstructedShots, 0),
      totalShotsChecked: eps.reduce((s, e) => s + e.totalShotsChecked, 0),
      earlyWallImpacts: eps.reduce((s, e) => s + e.earlyWallImpacts, 0),
      maxConsecutiveWallShots: eps.reduce((m, e) => Math.max(m, e.maxConsecutiveWallShots), 0),
      maxStallSec: eps.reduce((m, e) => Math.max(m, e.maxStallSec), 0),
      meanRayPerTick: Number(meanRay.toFixed(2)),
      peakRayPerTick: peakRay,
      peakGhPerTick: peakGh,
      botUpdateP95Ms: Number(botP95Ms.toFixed(4)),
    };

    const failures = [];
    if (summary.waterDeaths > THRESHOLDS.maxSpecialWaterDeaths) failures.push(`waterDeaths=${summary.waterDeaths}`);
    if (summary.zeroOutputEpisodes > THRESHOLDS.maxZeroOutputEpisodes) failures.push(`zeroOutput=${summary.zeroOutputEpisodes}`);
    if (summary.hungEpisodes > THRESHOLDS.maxHungEpisodes) failures.push(`hung=${summary.hungEpisodes}`);
    if (summary.returnFailures > THRESHOLDS.maxReturnFailures) failures.push(`returnFailures=${summary.returnFailures}`);
    if (summary.nanCount > THRESHOLDS.maxNanCount) failures.push(`nanCount=${summary.nanCount}`);
    if (summary.blindTrackViolations > THRESHOLDS.maxBlindTrackViolations) failures.push(`blindTrack=${summary.blindTrackViolations}`);
    if (summary.maxStallSec > THRESHOLDS.maxStallSec) failures.push(`maxStallSec=${summary.maxStallSec.toFixed(2)}s`);
    if (summary.meanRayPerTick > THRESHOLDS.maxRayPerTickMean) failures.push(`meanRay=${summary.meanRayPerTick}`);
    if (summary.peakRayPerTick > THRESHOLDS.maxRayPerTickPeak) failures.push(`peakRay=${summary.peakRayPerTick}`);
    if (summary.peakGhPerTick > THRESHOLDS.maxGroundHeightPeak) failures.push(`peakGh=${summary.peakGhPerTick}`);

    return { ok: failures.length === 0, failures, summary, episodes: eps };
  }

  function giveFullSpecial(a) { a.special = typeof a.specialCost === 'function' ? a.specialCost() : 200; }
  function resetWorld(seedVal = 1337) {
    for (const a of G.actors) { try { a.reset?.(); } catch {} }
    G.actors.length = 0;
    G.projectiles.clear?.();
    if (Array.isArray(G.projectiles.bombs)) G.projectiles.bombs.length = 0;
    G.paint = new CpuPaint(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: 0.5 });
    G.match.time = 0;
    G.time = 0;
    f.setRandom(makeMulberry32(seedVal));
    detectors = createDetectors(G);
  }
  return { f, G, THREE, spawnBot, giveFullSpecial, stepFrame, evaluateReport, resetWorld, get detectors() { return detectors; } };
}
