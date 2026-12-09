import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CHARGER_7_IDS,
  NONCHARGER_10_IDS,
  WEAK_17_2088_IDS,
  REVERTED_6_2088_IDS,
  PRE_REGISTERED_CRITERIA,
  deterministicSeed,
  buildWeak17PairedSchedule,
  buildCatalog66Schedule,
  buildRankedSchedule,
  verifyScheduleIntegrity,
} from '../benchmarks/lib/bot-validation-cohorts.mjs';
import { runBench } from '../benchmarks/bot-validation-harness.mjs';
import { runCompare } from '../benchmarks/bot-validation-ablation.mjs';

test('WEAK_17_2088 cohort has 7 chargers + 10 non-chargers = 17 unique IDs and disjoint dev/holdout seeds', () => {
  assert.equal(CHARGER_7_IDS.length, 7);
  assert.equal(NONCHARGER_10_IDS.length, 10);
  assert.equal(WEAK_17_2088_IDS.length, 17);
  assert.equal(new Set(WEAK_17_2088_IDS).size, 17);
  for (const id of REVERTED_6_2088_IDS) {
    assert.ok(WEAK_17_2088_IDS.includes(id), `reverted weapon ${id} must be in WEAK_17_2088_IDS`);
  }
  const devTasks = buildWeak17PairedSchedule({ appearancesPerWeapon: 32, split: 'dev', durationSec: 90 });
  const holdoutTasks = buildWeak17PairedSchedule({ appearancesPerWeapon: 32, split: 'holdout', durationSec: 90 });
  assert.equal(devTasks.length, 136);
  assert.equal(holdoutTasks.length, 136);
  verifyScheduleIntegrity(devTasks);
  verifyScheduleIntegrity(holdoutTasks);

  const devSeeds = new Set(devTasks.map((t) => t.seed));
  for (const t of holdoutTasks) {
    assert.ok(!devSeeds.has(t.seed), `seed collision between dev and holdout: ${t.seed}`);
  }
  assert.ok(PRE_REGISTERED_CRITERIA.holdoutNamespace);
  assert.notEqual(
    deterministicSeed('dev', 'weak17', 'turf', 'tidewater', 0),
    deterministicSeed('holdout-20261208', 'weak17', 'turf', 'tidewater', 0),
  );
});

test('catalog 66 and ranked 4-mode schedules pass integrity checks', () => {
  const catalogIds = Array.from({ length: 65 }, (_, i) => `w_${i}`);
  const catTasks = buildCatalog66Schedule({ catalogIds, split: 'dev', durationSec: 90, rounds: 1 });
  assert.ok(catTasks.length >= 18);
  verifyScheduleIntegrity(catTasks);

  const rankedTasks = buildRankedSchedule({ split: 'dev', durationSec: 90 });
  assert.equal(rankedTasks.length, 40);
  verifyScheduleIntegrity(rankedTasks);
});

test('harness determinism (workers=1 vs 2), opt-in trace zero-impact, and compare CLI', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkwave-val-test-'));
  try {
    const baseOpts = {
      mode: 'sweep',
      cohort: 'weak17',
      split: 'dev',
      appearances: 8,
      pairing: 'mixed',
      seconds: 1,
      zonesSeconds: 1,
      smoke: true,
      repo: process.cwd(),
      abbaRounds: 1,
    };
    const w1Json = path.join(tmpDir, 'w1.json');
    const w1Csv = path.join(tmpDir, 'w1.csv');
    const w2Json = path.join(tmpDir, 'w2.json');
    const trJson = path.join(tmpDir, 'tr.json');

    const p1 = await runBench({ ...baseOpts, workers: 1, trace: false, outJson: w1Json, outCsv: w1Csv });
    const p2 = await runBench({ ...baseOpts, workers: 2, trace: false, outJson: w2Json, outCsv: null });
    const pt = await runBench({ ...baseOpts, workers: 1, trace: true, outJson: trJson, outCsv: null });

    const norm = (matches) => matches.map((m) => ({
      id: m.id,
      blockId: m.blockId,
      mode: m.mode,
      stage: m.stage,
      seed: m.seed,
      flip: m.flip,
      ticksRun: m.ticksRun,
      ranked: m.ranked ?? null,
      teamOwnedCells: m.teamOwnedCells,
      winnerTeam: m.winnerTeam,
      actors: m.actors.map((a) => ({
        team: a.team,
        weaponId: a.weaponId,
        engineStatsTurf: a.engineStatsTurf,
        splats: a.splats,
        deaths: a.deaths,
        specials: a.specials,
        aliveTicks: a.aliveTicks,
        totalTicks: a.totalTicks,
      })),
    }));

    assert.deepEqual(norm(p1.matches), norm(p2.matches), 'workers=1 and workers=2 must be bit-exact');
    assert.deepEqual(norm(p1.matches), norm(pt.matches), 'trace=false and trace=true must be bit-exact');
    assert.ok(fs.existsSync(w1Csv), 'CSV output must be written');
    assert.ok(pt.matches[0].actors[0].trace?.events, 'trace events must be populated when trace=true');
    assert.ok(Number.isFinite(pt.matches[0].actors[0].effectiveUptimeTicks), 'effectiveUptimeTicks must be populated');

    const cmpJson = path.join(tmpDir, 'cmp.json');
    const cmpMd = path.join(tmpDir, 'cmp.md');
    const cmp = runCompare({ basePath: w1Json, candPath: w2Json, outJson: cmpJson, outMd: cmpMd, iterations: 100 });
    assert.equal(cmp.regressionCount, 0); assert.equal(cmp.verdict, 'inconclusive');
    assert.ok(fs.existsSync(cmpMd));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parseArgs defaults repo to repoA in abba-cpu mode and supports holdout-namespace & ranked-pairs', async () => {
  const { parseArgs } = await import('../benchmarks/bot-validation-harness.mjs');
  const { buildRankedSchedule, verifyScheduleIntegrity } = await import('../benchmarks/lib/bot-validation-cohorts.mjs');
  const opts = parseArgs(['--mode', 'abba-cpu', '--repo-a', '/tmp/a', '--repo-b', '/tmp/b', '--split', 'holdout', '--holdout-namespace', 'holdout-20261209', '--cohort', 'ranked', '--ranked-pairs', '32']);
  assert.equal(opts.repo, opts.repoA);
  assert.equal(opts.workers, 1);
  assert.equal(opts.trace, false);
  assert.equal(opts.holdoutNamespace, 'holdout-20261209');
  assert.equal(opts.rankedPairs, 32);

  const sched = buildRankedSchedule({ split: 'holdout', holdoutNamespace: 'holdout-20261209', pairsPerMode: 32 });
  assert.equal(sched.length, 32 * 4 * 2);
  const check = verifyScheduleIntegrity(sched);
  assert.equal(check.ok, true);
  assert.equal(check.blockCount, 128);
});
