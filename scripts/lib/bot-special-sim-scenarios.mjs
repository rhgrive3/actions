import { ALL_19_SPECIALS, THRESHOLDS } from './bot-special-sim-contracts.mjs';
import { createRealSimRuntime } from './bot-special-sim-runtime.mjs';

export const STRESS_TERRAINS = {
  'open-mid': {
    spec: {
      bounds: { minX: -24, maxX: 24, minZ: -20, maxZ: 44 },
      spawnPads: [[-18, 0, -14], [18, 0, 38]],
      spawnBarrier: 0,
      half: [],
      single: [
        { kind: 'box', min: [-24, -1, -20], max: [24, 0, 44] },
        { kind: 'box', min: [-2.5, 0, 11], max: [2.5, 1.8, 13] },
      ],
    },
    botPos: [0, 0, 2],
    enemyPos: [0, 0, 18],
    allyPos: [-3, 0, 0],
  },
  'cover-wall': {
    spec: {
      bounds: { minX: -24, maxX: 24, minZ: -20, maxZ: 44 },
      spawnPads: [[-18, 0, -14], [18, 0, 38]],
      spawnBarrier: 0,
      half: [],
      single: [
        { kind: 'box', min: [-24, -1, -20], max: [24, 0, 44] },
        // Tall opaque wall right in front of the bot between z=6.2 and z=7.6
        { kind: 'box', min: [-5, 0, 6.2], max: [5, 4.5, 7.6] },
      ],
    },
    botPos: [0, 0, 4.5],
    enemyPos: [0, 0, 14.5],
    allyPos: [-2.5, 0, 2.5],
  },
  'cliff-water': {
    spec: {
      bounds: { minX: -20, maxX: 20, minZ: -16, maxZ: 36 },
      spawnPads: [[-12, 0, -10], [12, 0, 30]],
      spawnBarrier: 0,
      half: [],
      single: [
        // Narrow central bridge (x in [-4.5, 4.5]) surrounded by water/void
        { kind: 'box', min: [-4.5, -1, -16], max: [4.5, 0, 36] },
        // Side island with enemy across water gap
        { kind: 'box', min: [9, -1, 10], max: [17, 0, 22] },
      ],
    },
    botPos: [1.5, 0, 4],
    enemyPos: [2.8, 0, 14],
    allyPos: [-1.5, 0, 2],
  },
  'elevation': {
    spec: {
      bounds: { minX: -24, maxX: 24, minZ: -20, maxZ: 44 },
      spawnPads: [[-18, 0, -14], [18, 0, 38]],
      spawnBarrier: 0,
      half: [],
      single: [
        { kind: 'box', min: [-24, -1, -20], max: [24, 0, 44] },
        // Elevated platform where enemy stands
        { kind: 'box', min: [-6, 0, 14], max: [6, 3.2, 24] },
        // Overhead bridge/ceiling near bot
        { kind: 'box', min: [-6, 3.8, 3], max: [6, 4.8, 8] },
      ],
    },
    botPos: [0, 0, 4],
    enemyPos: [0, 3.2, 18],
    allyPos: [-3, 0, 1],
  },
};

export async function runStressScenario({
  special,
  terrainName = 'open-mid',
  seed = 1337,
  hz = 60,
  durationSec = 12.0,
  runtime = null,
} = {}) {
  const terrain = STRESS_TERRAINS[terrainName];
  if (!terrain) throw new Error(`Unknown terrain: ${terrainName}`);

  const rt = runtime || await createRealSimRuntime({ seed, levelSpec: terrain.spec });
  if (runtime) runtime.resetWorld(seed);
  const bot = rt.spawnBot(special, 0, terrain.botPos, { hp: special === 'bubbler' ? 85 : 220 });
  const ally = rt.spawnBot('shooter', 0, terrain.allyPos, { hp: 500, movingTarget: true });
  const enemy1 = rt.spawnBot('shooter', 1, terrain.enemyPos, { hp: 500, movingTarget: true });
  const enemy2 = rt.spawnBot('shooter', 1, [terrain.enemyPos[0] + 2.5, terrain.enemyPos[1], terrain.enemyPos[2] + 1.5], { hp: 500, movingTarget: true });
  // Ensure bot special is ready shortly after match starts
  rt.giveFullSpecial(bot);
  bot.bot.target = enemy1;
  bot.bot.seeTimer = 1.5;

  // Keep allies/enemies from prematurely killing the test bot before it finishes its special,
  // while still allowing enemy bots to move & shoot realistically.
  ally.special = 0;
  enemy1.special = 0;
  enemy2.special = 0;

  const dt = 1 / hz;
  const steps = Math.round(durationSec * hz);
  for (let i = 0; i < steps; i++) {
    ally.special = 0; enemy1.special = 0; enemy2.special = 0;
    if (bot.alive && bot.hp < (special === 'bubbler' ? 50 : 120)) bot.hp = special === 'bubbler' ? 85 : 220;
    if (enemy1.alive && enemy1.hp < 120) enemy1.hp = 200;
    if (enemy2.alive && enemy2.hp < 120) enemy2.hp = 200;
    rt.stepFrame(dt);
  }

  const report = rt.evaluateReport();
  const botEpisodes = report.episodes.filter(e => e.special === special && e.actorId === (bot.id ?? bot.slot ?? 0));
  const failures = [...report.failures];

  // Layer A stricter obstructed shot check
  const obRate = report.summary.totalShotsChecked > 0
    ? report.summary.obstructedShots / report.summary.totalShotsChecked
    : 0;
  if (obRate > THRESHOLDS.obstructedShotRateLayerA) {
    failures.push(`obstructedShots=${report.summary.obstructedShots}/${report.summary.totalShotsChecked}`);
  }
  if (report.summary.maxConsecutiveWallShots > THRESHOLDS.maxConsecutiveWallShots) {
    failures.push(`maxConsecutiveWallShots=${report.summary.maxConsecutiveWallShots}`);
  }
  if (botEpisodes.length === 0) {
    failures.push(`neverActivated(${special})`);
  }

  return {
    layer: 'A',
    special,
    terrain: terrainName,
    hz,
    seed,
    ok: failures.length === 0,
    failures,
    summary: report.summary,
    episodes: botEpisodes,
  };
}

export async function runRealMapMatch({
  mapName = null,
  seed = 4242,
  hz = 60,
  durationSec = 24,
  specialPool = ALL_19_SPECIALS,
} = {}) {
  // Probe MAP_LAYOUTS from a temporary runtime if mapName not fixed, or pass null first
  const probe = await createRealSimRuntime({ seed });
  const mapKeys = Object.keys(probe.f.MAP_LAYOUTS || {});
  const chosenKey = mapName && probe.f.MAP_LAYOUTS[mapName] ? mapName : (mapKeys[0] || null);
  const levelSpec = chosenKey ? probe.f.MAP_LAYOUTS[chosenKey] : null;

  const rt = await createRealSimRuntime({ seed, levelSpec, mode: 'turf' });
  const pads = rt.G.level.spawnPads || [[-12, 0, -12], [12, 0, 12]];
  const toArr = p => Array.isArray(p) ? p : [p.x, p.y, p.z];
  const team0Pad = pads[0] ? toArr(pads[0]) : [-12, 0, -12];
  const team1Pad = pads[1] ? toArr(pads[1]) : [12, 0, 12];

  const bots = [];
  for (let i = 0; i < 4; i++) {
    const sp0 = specialPool[(i * 2) % specialPool.length];
    const sp1 = specialPool[(i * 2 + 1) % specialPool.length];
    const b0 = rt.spawnBot(sp0, 0, [team0Pad[0] + (i - 1.5) * 1.8, team0Pad[1], team0Pad[2]]);
    const b1 = rt.spawnBot(sp1, 1, [team1Pad[0] + (i - 1.5) * 1.8, team1Pad[1], team1Pad[2]]);
    b0.special = (b0.specialCost?.() || 180) * 0.85;
    b1.special = (b1.specialCost?.() || 180) * 0.85;
    bots.push(b0, b1);
  }

  const dt = 1 / hz;
  const steps = Math.round(durationSec * hz);
  for (let i = 0; i < steps; i++) {
    // Gentle special charge trickle so bots actually trigger specials in 24s real match
    if (i % hz === 0) {
      for (const b of bots) {
        const cost = b.specialCost?.() || 180;
        if (b.alive && !b.specialActive && b.special < cost) {
          b.special = Math.min(cost, b.special + cost * 0.14);
        }
      }
    }
    rt.stepFrame(dt);
  }

  const report = rt.evaluateReport();
  const failures = [...report.failures];
  const earlyRate = report.summary.totalShotsChecked > 0
    ? report.summary.earlyWallImpacts / report.summary.totalShotsChecked
    : 0;
  if (earlyRate > THRESHOLDS.earlyWallImpactRateLayerB) {
    failures.push(`earlyWallImpactRate=${(earlyRate * 100).toFixed(1)}%`);
  }

  return {
    layer: 'B',
    map: chosenKey || 'default',
    hz,
    seed,
    ok: failures.length === 0,
    failures,
    summary: report.summary,
    episodes: report.episodes,
  };
}
