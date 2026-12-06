import { ALL_19_SPECIALS } from './lib/bot-special-sim-contracts.mjs';
import { runStressScenario, runRealMapMatch, STRESS_TERRAINS } from './lib/bot-special-sim-scenarios.mjs';
import { createRealSimRuntime } from './lib/bot-special-sim-runtime.mjs';

function parseArgs(argv) {
  const opts = {
    mode: 'quick',
    specials: null,
    terrains: null,
    reportOnly: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--mode' && argv[i + 1]) opts.mode = argv[++i];
    else if (a === '--specials' && argv[i + 1]) opts.specials = argv[++i].split(',');
    else if (a === '--terrains' && argv[i + 1]) opts.terrains = argv[++i].split(',');
    else if (a === '--report-only') opts.reportOnly = true;
    else if (a === '--json') opts.json = true;
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const specials = opts.specials || ALL_19_SPECIALS;
  const terrains = opts.terrains || (opts.mode === 'full'
    ? Object.keys(STRESS_TERRAINS)
    : ['open-mid', 'cover-wall', 'cliff-water']);

  const results = [];
  const rtByTerrain = new Map();
  for (const tr of terrains) {
    rtByTerrain.set(tr, await createRealSimRuntime({ seed: 1337, levelSpec: STRESS_TERRAINS[tr].spec }));
  }
  for (const sp of specials) {
    for (const tr of terrains) {
      const rt = rtByTerrain.get(tr);
      const r = await runStressScenario({ special: sp, terrainName: tr, hz: 60, seed: 1337, runtime: rt });
      results.push(r);
      if (opts.mode === 'full' && tr === 'cliff-water') {
        results.push(await runStressScenario({ special: sp, terrainName: tr, hz: 30, seed: 2026, runtime: rt }));
      }
    }
  }

  // Layer B real map matches
  const mapRuns = opts.mode === 'full' ? ['halyard', 'tidewater', 'kelpline'] : ['halyard'];
  const mapResults = [];
  for (let i = 0; i < mapRuns.length; i++) {
    const mr = await runRealMapMatch({
      mapName: mapRuns[i],
      seed: 4242 + i * 111,
      durationSec: opts.mode === 'full' ? 28 : 18,
    });
    mapResults.push(mr);
  }

  const allRuns = [...results, ...mapResults];
  const failedRuns = allRuns.filter(r => !r.ok);

  if (opts.json) {
    console.log(JSON.stringify({
      ok: failedRuns.length === 0,
      totalRuns: allRuns.length,
      failedCount: failedRuns.length,
      results: allRuns.map(r => ({
        layer: r.layer,
        special: r.special || r.map,
        terrain: r.terrain || 'real-map',
        hz: r.hz,
        ok: r.ok,
        failures: r.failures,
        summary: r.summary,
      })),
    }, null, 2));
  } else {
    console.log(`\n=== Bot Special Real-Match Verification (${opts.mode}) ===`);
    console.log(`Total runs: ${allRuns.length} | Passed: ${allRuns.length - failedRuns.length} | Failed: ${failedRuns.length}\n`);
    for (const r of results) {
      const tag = r.ok ? 'PASS' : 'FAIL';
      const s = r.summary;
      const failStr = r.failures.length ? ` | ${r.failures.join(', ')}` : '';
      console.log(
        `[${tag}] ${r.special.padEnd(19)} @ ${r.terrain.padEnd(11)} (${r.hz}Hz) | ep=${r.episodes.length} ray=${s.meanRayPerTick}/${s.peakRayPerTick} gh=${s.peakGhPerTick} p95=${s.botUpdateP95Ms}ms${failStr}`
      );
    }
    console.log('');
    for (const m of mapResults) {
      const tag = m.ok ? 'PASS' : 'FAIL';
      const s = m.summary;
      const failStr = m.failures.length ? ` | ${m.failures.join(', ')}` : '';
      console.log(
        `[${tag}] MAP:${m.map.padEnd(15)} (${m.hz}Hz) | ep=${s.totalEpisodes} water=${s.waterDeaths} zeroOut=${s.zeroOutputEpisodes} ray=${s.meanRayPerTick}/${s.peakRayPerTick} p95=${s.botUpdateP95Ms}ms${failStr}`
      );
    }
  }

  if (!opts.reportOnly && failedRuns.length > 0) {
    process.exitCode = 1;
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
