import os from 'node:os';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { WEAK_17_2088_IDS } from '../benchmarks/lib/bot-validation-cohorts.mjs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  runCompare,
  runAblation,
  runMultiAblation,
  renderMarkdownReport,
  MIN_PAIRS_FOR_CONCLUSIVE,
  validateAndComputeRevisionWinRate,
} from '../benchmarks/bot-validation-ablation.mjs';
import { aggregateRunMetrics, clusterPairedBootstrap, computeAblationInteraction } from '../benchmarks/lib/bot-validation-stats.mjs';
import { createTracingPaintClass } from '../benchmarks/lib/bot-trace.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ABLATION_CLI = path.resolve(__dirname, '../benchmarks/bot-validation-ablation.mjs');

function makeMatch({
  taskId,
  blockId,
  mode = 'turf',
  stageId,
  seed,
  durationSec = 90,
  flip = 0,
  msPerTick = 3.1,
  team0Bots,
  team1Bots,
  teamOwnedCells = [1200, 1000],
  snapshot45 = null,
}) {
  const actors = [
    ...team0Bots.map((b, slot) => ({ team: 0, slot, ...b })),
    ...team1Bots.map((b, slot) => ({ team: 1, slot, ...b })),
  ];
  return {
    id: taskId,
    freshEnginePerMatch: true,
    blockId: blockId ?? taskId,
    mode,
    stage: stageId,
    seed,
    flip,
    durationSec,
    ticksRun: durationSec * 60,
    msPerTick,
    teamOwnedCells,
    actors,
    ...(snapshot45 ? { snapshot45 } : {}),
  };
}

function makeSyntheticReceipt(label, matches, metaExtra = {}) {
  return {
    schema: 1,
    meta: { freshEnginePerMatch: true, cohort: label, gitSha: `sha-${label}`, gitDirty: false, ...metaExtra },
    matches,
  };
}

function makeFlippedPair({
  blockId,
  mode = 'turf',
  stageId,
  seed,
  durationSec = 90,
  msPerTick = 3.1,
  team0Bots,
  team1Bots,
  teamOwnedCells = [1200, 1000],
  ranked = null,
  snapshot45 = null,
}) {
  const f0 = makeMatch({
    taskId: `${blockId}_f0`,
    blockId,
    mode,
    stageId,
    seed,
    durationSec,
    flip: 0,
    msPerTick,
    team0Bots,
    team1Bots,
    teamOwnedCells,
    snapshot45,
  });
  const f1 = makeMatch({
    taskId: `${blockId}_f1`,
    blockId,
    mode,
    stageId,
    seed,
    durationSec,
    flip: 1,
    msPerTick,
    team0Bots: team1Bots,
    team1Bots: team0Bots,
    teamOwnedCells: [teamOwnedCells[1], teamOwnedCells[0]],
    snapshot45: snapshot45 ? {
      actors: snapshot45.actors.map((a) => ({ ...a, team: 1 - a.team })),
    } : null,
  });
  if (ranked) {
    f0.ranked = { ...ranked };
    f1.ranked = {
      ...ranked,
      winner: ranked.winner === 0 ? 1 : (ranked.winner === 1 ? 0 : ranked.winner),
      counts: Array.isArray(ranked.counts) ? [ranked.counts[1], ranked.counts[0]] : ranked.counts,
      penalties: Array.isArray(ranked.penalties) ? [ranked.penalties[1], ranked.penalties[0]] : ranked.penalties,
    };
  }
  return [f0, f1];
}


function makeValidRevisionWinRateReceipt({
  baseSha = 'base-sha-001',
  candSha = 'cand-sha-002',
  modes = ['zones', 'tower', 'rainmaker', 'clams'],
  pairsPerMode = 16,
  split = 'holdout',
  seedNamespace = 'holdout-h2h-20261210',
  cohort = 'ranked',
  baseGitDirty = false,
  candGitDirty = false,
  stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'],
  candWinAt = (_mode, _p, flip) => flip === 0,
  unresolvedAt = () => false,
} = {}) {
  const matches = [];
  const r0 = ['shooter', 'charger', 's3-roller-wide', 's3-brush-normal'];
  const r1 = ['shooter', 's3-charger-long', 's3-slosher-washtub', 's3-stringer-short'];
  let seedCursor = 900000;
  for (const mode of modes) {
    for (let p = 0; p < pairsPerMode; p++) {
      const seed = seedCursor++;
      const stage = stages[p % stages.length];
      const blockId = `h2h_${mode}_b${p}`;
      for (const flip of [0, 1]) {
        const candTeam = flip === 0 ? 1 : 0;
        const baseTeam = 1 - candTeam;
        const teams = [r0, r1];
        const teamRevisions = flip === 0 ? [baseSha, candSha] : [candSha, baseSha];
        const isUnresolved = unresolvedAt(mode, p, flip);
        let winnerTeam;
        let ranked = null;
        let teamOwnedCells = [4000, 4000];
        if (isUnresolved && mode !== 'turf') {
          winnerTeam = null;
          ranked = { winner: null, counts: [50, 50], penalties: [0, 0] };
          // Deliberately bias cells toward candidate to prove ranked never falls back to cells
          teamOwnedCells = candTeam === 0 ? [5000, 3000] : [3000, 5000];
        } else {
          const outcome = candWinAt(mode, p, flip);
          if (outcome === 'draw' && mode === 'turf') {
            winnerTeam = -1;
            teamOwnedCells = [4000, 4000];
          } else {
            winnerTeam = outcome ? candTeam : baseTeam;
            if (mode !== 'turf') {
              ranked = { winner: winnerTeam, counts: winnerTeam === 0 ? [0, 80] : [80, 0], penalties: [0, 0] };
            } else {
              teamOwnedCells = winnerTeam === 0 ? [4500, 3500] : [3500, 4500];
            }
          }
        }
        matches.push({
          id: `${blockId}_f${flip}`,
          blockId,
          mode,
          stage,
          seed,
          flip,
          durationSec: 90,
          candTeam,
          baseTeam,
          teamRevisions,
          teams,
          winnerTeam,
          teamOwnedCells,
          ranked,
        });
      }
    }
  }
  return {
    schema: 1,
    baseSha,
    candSha,
    baseGitDirty,
    candGitDirty,
    split,
    seedNamespace,
    cohort,
    smoke: false,
    matches,
  };
}

function makeValidAbbaPayload({
  baseSha,
  candSha,
  deltaCpuAuxPct = 0.2,
  deltaPct = 0.1,
  cohort = 'ranked',
  modes = ['zones', 'tower', 'rainmaker', 'clams'],
  abbaRounds = 1,
  workers = 1,
  trace = false,
  smoke = false,
  repoADirty = false,
  repoBDirty = false,
  legSides = null,
  scheduleVersion = cohort === 'ranked' ? 2 : 1,
  harnessBundleSha256 = undefined,
}) {
  const pattern = legSides ?? Array.from({ length: abbaRounds * 4 }, (_, i) => ['A', 'B', 'B', 'A'][i % 4]);
  const legs = pattern.map((side, i) => ({
    leg: i + 1,
    side,
    gitSha: side === 'A' ? baseSha : candSha,
    gitDirty: side === 'A' ? repoADirty : repoBDirty,
    totalMatches: modes.length * 2,
    meanMsPerTick: 2.0,
    meanCpuAuxMsPerTick: 1.5,
    // Producer-faithful raw matches: tick-weighted delta equals deltaCpuAuxPct.
    matches: Array.from({ length: modes.length * 2 }, (_, j) => ({
      id: `leg${i + 1}_m${j}`,
      freshEnginePerMatch: true,
      mode: modes[j % modes.length],
      ticksRun: 100,
      cpuAuxMsPerTick: side === 'A' ? 1 : 1 + deltaCpuAuxPct / 100,
      msPerTick: 2,
    })),
  }));
  const byMode = {};
  for (const m of modes) {
    byMode[m] = { matchesPerSide: abbaRounds * 2, deltaPct, deltaCpuAuxPct };
  }
  return {
    schema: 1,
    meta: {
      mode: 'abba-cpu',
      freshEnginePerMatch: true,
      cohort,
      split: 'dev',
      modes,
      durationSec: 15,
      workers,
      trace,
      smoke,
      scheduleVersion,
      ...(harnessBundleSha256 !== undefined ? { harnessBundleSha256 } : {}),
    },
    abba: {
      repoA: { gitSha: baseSha, gitDirty: repoADirty },
      repoB: { gitSha: candSha, gitDirty: repoBDirty },
      abbaRounds,
      deltaPct,
      deltaCpuAuxPct,
      legs,
      byMode,
    },
  };
}

test('H1: detects denominatorShifted warning when dynamic shooter ratio rises only because shooter dropped', () => {
  const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
  const baseMatches = stages.map((stageId, i) => makeMatch({
    taskId: `m_${i}`,
    stageId,
    seed: 100 + i,
    team0Bots: [
      { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1, aliveTicks: 4800 },
      { weaponId: 'charger', engineStatsTurf: 500, splats: 1, deaths: 1, aliveTicks: 5000 },
    ],
    team1Bots: [
      { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1, aliveTicks: 4800 },
      { weaponId: 's3-brush-mini', engineStatsTurf: 600, splats: 1, deaths: 2, aliveTicks: 4400 },
    ],
  }));

  const candMatches = stages.map((stageId, i) => makeMatch({
    taskId: `m_${i}`,
    stageId,
    seed: 100 + i,
    team0Bots: [
      { weaponId: 'shooter', engineStatsTurf: 900, splats: 2, deaths: 1, aliveTicks: 4800 },
      { weaponId: 'charger', engineStatsTurf: 500, splats: 1, deaths: 1, aliveTicks: 5000 },
    ],
    team1Bots: [
      { weaponId: 'shooter', engineStatsTurf: 900, splats: 2, deaths: 1, aliveTicks: 4800 },
      { weaponId: 's3-brush-mini', engineStatsTurf: 600, splats: 1, deaths: 2, aliveTicks: 4400 },
    ],
  }));

  const report = runCompare(
    makeSyntheticReceipt('base', baseMatches),
    makeSyntheticReceipt('cand', candMatches),
    { seed: 42, iterations: 200 },
  );

  assert.equal(report.denominatorAudit.denominatorShifted, true);
  assert.ok(report.denominatorAudit.shooterDeltaPct < -2.0);
  const chargerRow = report.perWeapon.find((r) => r.weaponId === 'charger');
  assert.equal(chargerRow.deltaTurf, 0);
  assert.equal(chargerRow.deltaFixedRatio, 0);
  assert.ok(chargerRow.deltaDynRatio > 0, 'dynamic ratio falsely appears improved');
});

test('H2: detects P25 and worstWeapons regressions even when mean turf rises', () => {
  const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
  const baseMatches = stages.map((stageId, i) => makeMatch({
    taskId: `h2_${i}`,
    stageId,
    seed: 200 + i,
    team0Bots: [
      { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1 },
      { weaponId: 'charger', engineStatsTurf: 400, splats: 1, deaths: 1 },
      { weaponId: 's3-roller-wide', engineStatsTurf: 800, splats: 2, deaths: 1 },
      { weaponId: 's3-stringer-short', engineStatsTurf: 700, splats: 1, deaths: 2 },
    ],
    team1Bots: [
      { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1 },
      { weaponId: 's3-brush-mini', engineStatsTurf: 600, splats: 1, deaths: 1 },
      { weaponId: 's3-saber-lite', engineStatsTurf: 650, splats: 1, deaths: 1 },
      { weaponId: 'blaster', engineStatsTurf: 750, splats: 2, deaths: 1 },
    ],
  }));

  const candMatches = stages.map((stageId, i) => makeMatch({
    taskId: `h2_${i}`,
    stageId,
    seed: 200 + i,
    team0Bots: [
      { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1 },
      { weaponId: 'charger', engineStatsTurf: 900, splats: 2, deaths: 1 },
      { weaponId: 's3-roller-wide', engineStatsTurf: 650, splats: 1, deaths: 2 },
      { weaponId: 's3-stringer-short', engineStatsTurf: 580, splats: 1, deaths: 3 },
    ],
    team1Bots: [
      { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1 },
      { weaponId: 's3-brush-mini', engineStatsTurf: 610, splats: 1, deaths: 1 },
      { weaponId: 's3-saber-lite', engineStatsTurf: 660, splats: 1, deaths: 1 },
      { weaponId: 'blaster', engineStatsTurf: 760, splats: 2, deaths: 1 },
    ],
  }));

  const report = runCompare(
    makeSyntheticReceipt('base', baseMatches),
    makeSyntheticReceipt('cand', candMatches),
    { seed: 7, iterations: 200 },
  );

  assert.ok(report.quantiles.deltaTurfMean > 0);
  assert.ok(report.quantiles.deltaTurfP25 < 0, 'P25 should expose lower-quartile regression');
  assert.equal(report.worstWeapons[0].weaponId, 's3-roller-wide');
  const regIds = report.regressions.map((r) => r.weaponId);
  assert.ok(regIds.includes('s3-roller-wide'));
  assert.ok(regIds.includes('s3-stringer-short'));
});

test('K/D sum ratio and smoothed geometric mean stay finite with 0 kills and 0 deaths', () => {
  const mBase = [
    makeMatch({
      taskId: 'z_0',
      stageId: 'scorch',
      seed: 1,
      team0Bots: [
        { weaponId: 'charger', engineStatsTurf: 400, splats: 0, deaths: 0 },
        { weaponId: 'shooter', engineStatsTurf: 1000, splats: 3, deaths: 0 },
      ],
      team1Bots: [
        { weaponId: 's3-brush-mini', engineStatsTurf: 500, splats: 0, deaths: 3 },
        { weaponId: 'shooter', engineStatsTurf: 1000, splats: 0, deaths: 0 },
      ],
    }),
  ];
  const report = runCompare(
    makeSyntheticReceipt('base', mBase),
    makeSyntheticReceipt('cand', mBase),
    { seed: 11, iterations: 100 },
  );

  for (const row of report.perWeapon) {
    assert.ok(Number.isFinite(row.baseKdSum));
    assert.ok(Number.isFinite(row.candKdSum));
    assert.ok(Number.isFinite(row.deltaKdGeo));
    assert.ok(Number.isFinite(row.deltaKdMedian));
    assert.ok(Number.isFinite(row.deltaKdArith));
  }
  assert.ok(Number.isFinite(report.overallKd.baseKdGeoMean));
  assert.ok(Number.isFinite(report.overallKd.baseKdSumRatio));
});

test('Cluster paired bootstrap is deterministic for same seed and flags inconclusive below MIN_PAIRS_FOR_CONCLUSIVE', () => {
  assert.ok(MIN_PAIRS_FOR_CONCLUSIVE >= 16);
  const fewMatches = [0, 1, 2, 3].flatMap((i) => makeFlippedPair({
    blockId: `p_${i}`,
    stageId: 'scorch',
    seed: 10 + i,
    team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1 }],
    team1Bots: [{ weaponId: 'charger', engineStatsTurf: 500, splats: 1, deaths: 1 }],
  }));
  const fewCand = [0, 1, 2, 3].flatMap((i) => makeFlippedPair({
    blockId: `p_${i}`,
    stageId: 'scorch',
    seed: 10 + i,
    team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1 }],
    team1Bots: [{ weaponId: 'charger', engineStatsTurf: 560, splats: 1, deaths: 1 }],
  }));

  const r1 = runCompare(makeSyntheticReceipt('b', fewMatches), makeSyntheticReceipt('c', fewCand), { seed: 999, iterations: 300 });
  const r2 = runCompare(makeSyntheticReceipt('b', fewMatches), makeSyntheticReceipt('c', fewCand), { seed: 999, iterations: 300 });

  assert.deepEqual(r1.bootstrap, r2.bootstrap);
  assert.equal(r1.verdict, 'inconclusive');
  assert.match(r1.inconclusiveReason, /^insufficient_pairs:/);
});

test('Ablation detects negative interaction I = (AB - Base) - ((A - Base) + (B - Base))', () => {
  const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
  const build = (label, chargerTurf, brushTurf) => makeSyntheticReceipt(
    label,
    stages.flatMap((stageId, i) => makeFlippedPair({
      blockId: `ab_${i}`,
      stageId,
      seed: 500 + i,
      team0Bots: [
        { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1 },
        { weaponId: 'charger', engineStatsTurf: chargerTurf, splats: 2, deaths: 1 },
      ],
      team1Bots: [
        { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1 },
        { weaponId: 's3-brush-mini', engineStatsTurf: brushTurf, splats: 2, deaths: 1 },
      ],
    })),
  );

  const abReport = runAblation(
    build('base', 400, 600),
    build('a', 500, 600),
    build('b', 400, 750),
    build('ab', 460, 700),
    { seed: 123, iterations: 200 },
  );

  assert.equal(abReport.negativeInteractionCount, 2);
  const chargerInt = abReport.perWeaponInteraction.find((r) => r.weaponId === 'charger');
  const brushInt = abReport.perWeaponInteraction.find((r) => r.weaponId === 's3-brush-mini');
  assert.equal(chargerInt.interaction_turf, -40);
  assert.equal(brushInt.interaction_turf, -50);

  const md = renderMarkdownReport(abReport);
  assert.match(md, /Negative Interactions/);
  assert.match(md, /charger/);
});

test('snapshot45 aggregation, msPerTick CPU, and missingWeapons are surfaced accurately', () => {
  const mk = (charger45, charger90, extraWeapon = null) => [
    makeMatch({
      taskId: 's_0',
      stageId: 'scorch',
      seed: 701,
      durationSec: 90,
      msPerTick: 3.25,
      team0Bots: [
        { weaponId: 'shooter', engineStatsTurf: 1200, splats: 2, deaths: 1 },
        { weaponId: 'charger', engineStatsTurf: charger90, splats: 2, deaths: 1 },
      ],
      team1Bots: [
        { weaponId: 'shooter', engineStatsTurf: 1200, splats: 2, deaths: 1 },
        { weaponId: extraWeapon || 's3-brush-mini', engineStatsTurf: 700, splats: 1, deaths: 1 },
      ],
      snapshot45: {
        actors: [
          { team: 0, weaponId: 'shooter', engineStatsTurf: 650 },
          { team: 0, weaponId: 'charger', engineStatsTurf: charger45 },
          { team: 1, weaponId: 'shooter', engineStatsTurf: 650 },
          { team: 1, weaponId: extraWeapon || 's3-brush-mini', engineStatsTurf: 380 },
        ],
      },
    }),
  ];

  // Matched roster: at 45s cand charger is +100, by 90s cand charger falls behind (-50) -> flippedNegativeAt90s
  const matched = runCompare(
    makeSyntheticReceipt('base', mk(300, 600, 's3-brush-mini')),
    makeSyntheticReceipt('cand', mk(400, 550, 's3-brush-mini')),
    { seed: 55, iterations: 100 },
  );

  assert.equal(matched.baseSha, 'sha-base');
  assert.equal(matched.overallCpuMs.candMean, 3.25);
  assert.equal(matched.durationComparison.source, 'snapshot45');
  assert.ok(matched.durationComparison.deltaTurf45s > 0);
  assert.ok(matched.durationComparison.deltaTurf90s < 0);
  assert.equal(matched.durationComparison.flippedNegativeAt90s, true);
  assert.equal(matched.missingWeaponCount, 0);

  // Mismatched roster: rejected by paired pairing check (durationComparison null) and surfaced in missingWeapons
  const mismatched = runCompare(
    makeSyntheticReceipt('base', mk(300, 600, 's3-brush-mini')),
    makeSyntheticReceipt('cand', mk(400, 550, 's3-saber-heavy')),
    { seed: 55, iterations: 100 },
  );
  assert.equal(mismatched.durationComparison, null);
  assert.equal(mismatched.missingWeaponCount, 2);
  assert.deepEqual(mismatched.missingWeapons.map((m) => m.weaponId).sort(), ['s3-brush-mini', 's3-saber-heavy']);
});

test('CLI --mode compare writes non-empty JSON, multi-row CSV, and Markdown files', () => {
  fs.mkdirSync('/tmp/inkwave-c', { recursive: true });
  const tmpDir = fs.mkdtempSync('/tmp/inkwave-c/ablation-cli-');
  try {
    const baseFile = path.join(tmpDir, 'base.json');
    const candFile = path.join(tmpDir, 'cand.json');
    const outJson = path.join(tmpDir, 'out.json');
    const outCsv = path.join(tmpDir, 'out.csv');
    const outMd = path.join(tmpDir, 'out.md');

    const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
    const mkMatches = (turfCharger) => stages.flatMap((st, i) => makeFlippedPair({
      blockId: `cli_${i}`,
      stageId: st,
      seed: 800 + i,
      team0Bots: [
        { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1 },
        { weaponId: 'charger', engineStatsTurf: turfCharger, splats: 2, deaths: 1 },
      ],
      team1Bots: [
        { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1 },
        { weaponId: 's3-brush-mini', engineStatsTurf: 650, splats: 1, deaths: 1 },
      ],
    }));

    fs.writeFileSync(baseFile, JSON.stringify(makeSyntheticReceipt('base', mkMatches(450))));
    fs.writeFileSync(candFile, JSON.stringify(makeSyntheticReceipt('cand', mkMatches(520))));

    const r = spawnSync(
      process.execPath,
      [
        ABLATION_CLI,
        '--mode', 'compare',
        '--base', baseFile,
        '--cand', candFile,
        '--out-json', outJson,
        '--out-csv', outCsv,
        '--out-md', outMd,
        '--bootstrap', '100',
      ],
      { encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);

    const parsedJson = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    assert.equal(parsedJson.mode, 'compare');
    assert.ok(parsedJson.perWeapon.length >= 3);

    const csvLines = fs.readFileSync(outCsv, 'utf8').trim().split('\n');
    assert.ok(csvLines.length >= 4, `CSV must include header + __COHORT__ + weapons, got ${csvLines.length} lines`);
    assert.match(csvLines[1], /^__COHORT__,/);

    const md = fs.readFileSync(outMd, 'utf8');
    assert.match(md, /Bot Validation Comparison Report/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('mismatched paired seed, stage, duration, mode, flip or roster cannot support a verdict', () => {
  const base = makeMatch({
    taskId: 'identity', stageId: 'kelpline', seed: 12,
    team0Bots: [{weaponId:'shooter', engineStatsTurf: 100}],
    team1Bots: [{weaponId:'charger', engineStatsTurf: 50}],
  });
  for (const bad of [
    {seed: 13}, {stage: 'cargo'}, {durationSec: 45},
    {mode: 'zones'}, {flip: 1},
    {actors: base.actors.map((a,i) => i === 1 ? {...a,weaponId:'roller'} : a)},
  ]) {
    const report = runCompare(makeSyntheticReceipt('base', [base]),
      makeSyntheticReceipt('candidate', [{...base,...bad}]), {iterations: 20});
    assert.equal(report.verdict, 'inconclusive');
    assert.equal(report.inconclusiveReason, 'unmatched_or_inconsistent_pairs');
  }
});

test('ranked bootstrap excludes non-overlapping completed games; unobserved weapon interactions are null', async () => {
  const {clusterPairedBootstrap,aggregateRunMetrics,computeAblationInteraction} = await import('../benchmarks/lib/bot-validation-stats.mjs');
  const m = (id, winner) => makeFlippedPair({blockId:id,mode:'tower',stageId:'cargo',seed:1,team0Bots:[{weaponId:'charger',engineStatsTurf:600}],team1Bots:[{weaponId:'shooter',engineStatsTurf:1000}],ranked:{winner}});
  const b=[...m('b1',0),...m('b2',null)],c=[...m('b1',null),...m('b2',1)];
  assert.equal(clusterPairedBootstrap(b,c,{iterations:20}).byWeapon.charger.deltaWinRate.mean,null);
  const a=aggregateRunMetrics(b,{targetWeaponIds:['charger','s3-spinner-hyper']});
  assert.equal(computeAblationInteraction(a,a,a,a).byWeapon['s3-spinner-hyper'].turfMean,null);
});
test('mixed ranked durations cannot imply a duration effect', () => {
  const m=(id,mode,durationSec)=>({...makeMatch({taskId:id,stageId:'cargo',seed:1,durationSec,team0Bots:[{weaponId:'charger',engineStatsTurf:600}],team1Bots:[{weaponId:'shooter',engineStatsTurf:1000}]}),mode,ranked:{winner:null}});
  const b=makeSyntheticReceipt('base',[m('b1','zones',45),m('b2','tower',90)]);
  assert.equal(runCompare(b,b,{iterations:10}).durationComparison,null);
});
test('AB regressions remain visible when a separate A comparison is unpaired', () => {
  const m=(id,turf)=>makeFlippedPair({blockId:id,stageId:'cargo',seed:1,team0Bots:[{weaponId:'charger',engineStatsTurf:turf}],team1Bots:[{weaponId:'shooter',engineStatsTurf:1000}]});
  const base=makeSyntheticReceipt('base',m('b1',600));
  const a=makeSyntheticReceipt('a',m('b2',600));
  const ab=makeSyntheticReceipt('ab',m('b1',300));
  const r=runAblation(base,a,base,ab,{iterations:10});
  assert.equal(r.interactionAvailable,false);
  assert.equal(r.combinedAvailable,true);
  assert.ok(r.negativeCombined.some(w=>w.weaponId==='charger'));
});

test('one common completed ranked block is insufficient for a win-rate confidence interval', async () => {
  const {clusterPairedBootstrap}=await import('../benchmarks/lib/bot-validation-stats.mjs');
  const m=(i,winner,turf)=>makeFlippedPair({blockId:'b'+i,mode:'tower',stageId:'cargo',seed:i,team0Bots:[{weaponId:'charger',engineStatsTurf:turf}],team1Bots:[{weaponId:'shooter',engineStatsTurf:1000}],ranked:{winner}});
  const b=Array.from({length:20},(_,i)=>m(i,i===0?0:null,600)).flat();
  const c=Array.from({length:20},(_,i)=>m(i,i===0?1:null,700)).flat();
  const w=clusterPairedBootstrap(b,c,{iterations:100}).byWeapon.charger;
  assert.equal(w.deltaWinRate.mean,-1);
  assert.equal(w.deltaWinRate.ciLow,null);
  assert.equal(w.deltaWinRate.ciHigh,null);
  assert.equal(w.winSampleAdequacy.blockCount,1);
  assert.equal(w.winSampleAdequacy.inconclusive,true);
});

test('ranked 4-mode stratification emits per-mode 95% CIs and explicit 32-pair shortfall', () => {
  const modes = ['zones', 'tower', 'rainmaker', 'clams'];
  const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
  const mk = (bonusZones) => {
    const out = [];
    let idx = 0;
    for (const mode of modes) {
      for (const stage of stages) {
        const bonus = mode === 'zones' ? bonusZones : 0;
        out.push(...makeFlippedPair({
          blockId: `r_${mode}_${idx}`,
          mode,
          stageId: stage,
          seed: 5000 + idx,
          durationSec: 90,
          team0Bots: [
            { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2 },
            { weaponId: 'charger', engineStatsTurf: 500 + bonus, splats: 2, deaths: 1 },
          ],
          team1Bots: [
            { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2 },
            { weaponId: 's3-brush-normal', engineStatsTurf: 600 + bonus, splats: 1, deaths: 2 },
          ],
        }));
        idx++;
      }
    }
    return out;
  };
  const report = runCompare(makeSyntheticReceipt('base', mk(0)), makeSyntheticReceipt('cand', mk(120)), { seed: 77, iterations: 200 });
  assert.equal(report.verdict, 'inconclusive');
  for (const m of modes) {
    assert.equal(report.byMode[m].observedPairs, 5);
    assert.equal(report.byMode[m].targetPairs, 32);
    assert.equal(report.byMode[m].shortfall, 27);
  }
  assert.equal(report.referenceSeparation.externalReference.source, 'stat.ink');
  assert.equal(report.referenceSeparation.externalReference.status, 'unpinned_in_repo');
});

test('verdict reports regressed before denominator_contaminated and zero-iteration bootstrap is non-significant', () => {
  const mk = (shooterTurf, chargerTurf) => Array.from({ length: 18 }, (_, i) => makeFlippedPair({
    blockId: `v_${i}`,
    stageId: ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'][i % 5],
    seed: 9000 + i,
    durationSec: 90,
    team0Bots: [
      { weaponId: 'shooter', engineStatsTurf: shooterTurf, splats: 2, deaths: 2 },
      { weaponId: 'charger', engineStatsTurf: chargerTurf, splats: 2, deaths: 2 },
    ],
    team1Bots: [
      { weaponId: 'shooter', engineStatsTurf: shooterTurf, splats: 2, deaths: 2 },
      { weaponId: 's3-brush-mini', engineStatsTurf: chargerTurf, splats: 2, deaths: 2 },
    ],
  })).flat();

  const reg = runCompare(makeSyntheticReceipt('base', mk(1000, 600)), makeSyntheticReceipt('cand', mk(940, 450)), { seed: 11, iterations: 200 });
  assert.equal(reg.diagnosticVerdict, 'regressed');
  assert.equal(reg.verdict, 'regressed');

  const zeroBoot = clusterPairedBootstrap(mk(1000, 600), mk(1000, 700), { iterations: 0 });
  assert.equal(zeroBoot.cohort.deltaTurf.ciLow, null);
  assert.equal(zeroBoot.cohort.deltaTurf.significantPositive, false);
});

test('runMultiAblation computes N-way interaction and rejects zero-gain PRs', () => {
  const mk = (chargerTurf) => Array.from({ length: 18 }, (_, i) => makeFlippedPair({
    blockId: `m_${i}`,
    stageId: ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'][i % 5],
    seed: 12000 + i,
    durationSec: 90,
    team0Bots: [
      { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2 },
      { weaponId: 'charger', engineStatsTurf: chargerTurf, splats: 2, deaths: 2 },
    ],
    team1Bots: [
      { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2 },
      { weaponId: 's3-brush-mini', engineStatsTurf: chargerTurf, splats: 2, deaths: 2 },
    ],
  })).flat();

  const res = runMultiAblation({
    base: makeSyntheticReceipt('base', mk(500)),
    singles: [
      { id: 'prA', receipt: makeSyntheticReceipt('prA', mk(560)) },
      { id: 'prNoGain', receipt: makeSyntheticReceipt('prNoGain', mk(500)) },
    ],
    composite: { id: 'prA+prNoGain', receipt: makeSyntheticReceipt('comp', mk(530)) },
    seed: 19,
    iterations: 200,
  });
  assert.equal(res.singles[1].adoptDecision, 'reject_no_gain');
  assert.equal(res.interaction.negativeInterference, true);
});


test('Round-1 regression: singleton (mode, stage) strata fall back to mode-level resampling without zero-width CI collapse', () => {
  const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
  const baseMatches = [];
  const candMatches = [];
  const deltas = [5, 15, 25, 35, 45];
  for (let i = 0; i < 5; i++) {
    const bid = `zones-pair-${i}`;
    baseMatches.push(...makeFlippedPair({
      blockId: bid,
      mode: 'zones',
      stageId: stages[i],
      seed: 1000 + i,
      durationSec: 90,
      teamOwnedCells: [4000, 4000],
      ranked: { winner: 0, counts: [50, 80], penalties: [0, 0] },
      team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 500, splats: 2, deaths: 2 }],
      team1Bots: [{ weaponId: 's3-charger-normal', engineStatsTurf: 400, splats: 2, deaths: 2 }],
    }));
    candMatches.push(...makeFlippedPair({
      blockId: bid,
      mode: 'zones',
      stageId: stages[i],
      seed: 1000 + i,
      durationSec: 90,
      teamOwnedCells: [4000 + deltas[i] * 10, 4000],
      ranked: { winner: 0, counts: [40, 80], penalties: [0, 0] },
      team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 500, splats: 2, deaths: 2 }],
      team1Bots: [{ weaponId: 's3-charger-normal', engineStatsTurf: 400 + deltas[i], splats: 2, deaths: 2 }],
    }));
  }
  const boot = clusterPairedBootstrap(baseMatches, candMatches, { iterations: 300, seed: 77 });
  assert.equal(boot.resamplingStrataMode, 'mode');
  assert.ok(boot.cohort.deltaTurf.ciHigh > boot.cohort.deltaTurf.ciLow, 'Cohort CI must not collapse to zero width');
  assert.ok(boot.byMode.zones.deltaTurf.ciHigh > boot.byMode.zones.deltaTurf.ciLow, 'byMode CI must not collapse to zero width');
});

test('Round-1 regression: zero paired blocks return null metrics and runMultiAblation guards unpaired interaction & abbaCpu unwrap', () => {
  const emptyBoot = clusterPairedBootstrap([], [], { iterations: 50, seed: 11 });
  assert.equal(emptyBoot.pairedBlockCount, 0);
  assert.equal(emptyBoot.cohort.deltaTurf.mean, null);
  assert.equal(emptyBoot.cohort.deltaTurf.ciLow, null);
  assert.equal(emptyBoot.cohort.deltaShooterAnchorTurf.mean, null);

  const agg = aggregateRunMetrics([{
    id: 'm0', mode: 'tower', stage: 'tidewater', seed: 1, flip: false, durationSec: 90,
    teamOwnedCells: [1000, 1000],
    actors: [{ team: 0, slot: 0, weaponId: 'shooter', engineStatsTurf: 500, splats: 1, deaths: 1 }],
  }]);
  assert.equal(agg.byMode.tower.unresolvedMatches, 1);
  assert.equal(agg.byMode.tower.resolvedMatches, 0);

  const baseRec = { label: 'base', sha: 'aaaa1111', matches: [{
    id: 'b0', blockId: 'blk0', mode: 'zones', stage: 'tidewater', seed: 1, flip: false, durationSec: 90,
    teamOwnedCells: [4000, 4000], ranked: { winner: 0, counts: [50, 80], penalties: [0, 0] },
    actors: [{ team: 0, slot: 0, weaponId: 'shooter', engineStatsTurf: 500, splats: 2, deaths: 2 }],
  }] };
  const candMismatch = { label: 'cand', sha: 'bbbb2222', matches: [{
    id: 'c0', blockId: 'blk_other', mode: 'zones', stage: 'tidewater', seed: 2, flip: false, durationSec: 90,
    teamOwnedCells: [4100, 4000], ranked: { winner: 0, counts: [40, 80], penalties: [0, 0] },
    actors: [{ team: 0, slot: 0, weaponId: 'shooter', engineStatsTurf: 520, splats: 2, deaths: 2 }],
  }] };
  const validAbbaFail = makeValidAbbaPayload({
    baseSha: 'aaaa1111',
    candSha: 'aaaa1111',
    deltaCpuAuxPct: 12.5,
    deltaPct: -1.0,
    cohort: 'custom',
    modes: ['zones'],
  });
  const cmpCpu = runCompare(baseRec, baseRec, { iterations: 20, abbaCpu: validAbbaFail });
  assert.ok(cmpCpu.admission.failedGates.includes('independentAbbaCpu'), 'Valid abbaCpu.abba.deltaCpuAuxPct > 2% must fail independentAbbaCpu');

  const multi = runMultiAblation({
    base: baseRec,
    singles: [{ id: 'pr-x', receipt: candMismatch }],
    composite: { id: 'comp-x', receipt: candMismatch },
    iterations: 20,
  });
  assert.equal(multi.singles[0].adoptDecision, 'invalid_pairing');
  assert.equal(multi.interaction.interactionAvailable, false);
  assert.equal(multi.interaction.interactionDeltaTurf, null);
  const md = renderMarkdownReport(multi);
  assert.match(md, /Multi-PR Integration & Ablation Report/);
  assert.match(md, /invalid_pairing/);
});


test('Round-2 regression: single-block weapon (K=1) gets null CI (not significant), unobserved weapon gets null mean, and empty-arm ablation returns null cohort', () => {
  const mk = (bid, seed, extraWeapon, extraTurf) => makeFlippedPair({
    blockId: bid, mode: 'turf', stageId: 'tidewater', seed, durationSec: 90,
    teamOwnedCells: [4000, 4000],
    team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 500, splats: 2, deaths: 2 }],
    team1Bots: [{ weaponId: extraWeapon, engineStatsTurf: extraTurf, splats: 2, deaths: 2 }],
  });
  const base = [...mk('b0', 1, 'rare_w', 400), ...mk('b1', 2, 'common_w', 400), ...mk('b2', 3, 'common_w', 410), ...mk('b3', 4, 'common_w', 420)];
  const cand = [...mk('b0', 1, 'rare_w', 350), ...mk('b1', 2, 'common_w', 400), ...mk('b2', 3, 'common_w', 410), ...mk('b3', 4, 'common_w', 420)];
  const boot = clusterPairedBootstrap(base, cand, { iterations: 100, seed: 42, targetWeaponIds: ['rare_w', 'common_w', 'missing_w'] });
  assert.equal(boot.byWeapon.rare_w.sampleAdequacy.blockCount, 1);
  assert.equal(boot.byWeapon.rare_w.deltaTurf.ciLow, null);
  assert.equal(boot.byWeapon.rare_w.deltaTurf.significantNegative, false);
  assert.equal(boot.byWeapon.missing_w.deltaTurf.mean, null);
  assert.equal(boot.byWeapon.missing_w.deltaKdSumRatio.mean, null);

  const emptyAgg = aggregateRunMetrics([]);
  const popAgg = aggregateRunMetrics(base);
  const inter = computeAblationInteraction(emptyAgg, popAgg, popAgg, popAgg);
  assert.equal(inter.cohort.macroTurfMean, null);
});

test('Round-2 regression: runMultiAblation preserves regressed > denominator_contaminated precedence and keeps underpowered positive runs inconclusive', () => {
  const mkRanked = (pairs, shooterDelta, targetDelta) => {
    const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
    const base = [];
    const cand = [];
    for (let i = 0; i < pairs; i++) {
      const bid = `z-${i}`;
      base.push(...makeFlippedPair({
        blockId: bid, mode: 'zones', stageId: stages[i % 5], seed: 500 + i, durationSec: 90,
        teamOwnedCells: [4000, 4000], ranked: { winner: 0, counts: [50, 80], penalties: [0, 0] },
        team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2 }],
        team1Bots: [{ weaponId: 's3-charger-normal', engineStatsTurf: 600, splats: 2, deaths: 2 }],
      }));
      cand.push(...makeFlippedPair({
        blockId: bid, mode: 'zones', stageId: stages[i % 5], seed: 500 + i, durationSec: 90,
        teamOwnedCells: [4000, 4000], ranked: { winner: 0, counts: [45, 80], penalties: [0, 0] },
        team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000 + shooterDelta, splats: 2, deaths: 2 }],
        team1Bots: [{ weaponId: 's3-charger-normal', engineStatsTurf: 600 + targetDelta, splats: 2, deaths: 2 }],
      }));
    }
    return { base: { label: 'base', sha: '1111', matches: base }, cand: { label: 'cand', sha: '2222', matches: cand } };
  };
  const regAndDenom = mkRanked(18, -60, -150);
  const m1 = runMultiAblation({ base: regAndDenom.base, singles: [{ id: 'reg', receipt: regAndDenom.cand }], iterations: 100 });
  assert.equal(m1.singles[0].adoptDecision, 'reject_regression');

  const underPos = mkRanked(5, 0, 80);
  const m2 = runMultiAblation({ base: underPos.base, singles: [{ id: 'under', receipt: underPos.cand }], iterations: 100 });
  assert.equal(m2.singles[0].adoptDecision, 'inconclusive');
});

test('PR#2096 Threads 1/12/21: unmeasured mandatory gates block adoption until valid independent evidence is present', () => {
  const modes = ['zones', 'tower', 'rainmaker', 'clams'];
  const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
  const mkRanked = (deltaTurf, deltaCells, metaExtra = {}) => {
    const out = [];
    let idx = 0;
    for (const mode of modes) {
      for (let p = 0; p < 16; p++) {
        out.push(...makeFlippedPair({
          blockId: `h_${mode}_${p}`,
          mode,
          stageId: stages[p % 5],
          seed: 30000 + idx,
          durationSec: 90,
          teamOwnedCells: [4000 + deltaCells, 4000 + deltaCells],
          ranked: { winner: 0, counts: [40, 80], penalties: [0, 0] },
          team0Bots: [
            { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 4800 },
            { weaponId: 'charger', engineStatsTurf: 500 + deltaTurf, splats: 2, deaths: 2, aliveTicks: 4800 },
          ],
          team1Bots: [
            { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 4800 },
            { weaponId: 's3-brush-normal', engineStatsTurf: 600 + deltaTurf, splats: 2, deaths: 2, aliveTicks: 4800 },
          ],
        }));
        idx++;
      }
    }
    return {
      schema: 1,
      meta: { freshEnginePerMatch: true, cohort: 'ranked', scheduleVersion: 2, gitDirty: false, gitSha: deltaTurf === 0 ? 'base-sha-001' : 'cand-sha-002', ...metaExtra },
      matches: out,
    };
  };

  const holdoutMeta = { split: 'holdout', seedNamespace: 'holdout-20261210' };
  const baseHoldout = mkRanked(0, 0, holdoutMeta);
  const candHoldout = mkRanked(80, 200, holdoutMeta);
  const validAbba = makeValidAbbaPayload({
    baseSha: 'base-sha-001',
    candSha: 'cand-sha-002',
    deltaCpuAuxPct: 0.5,
    deltaPct: 12.0,
    cohort: 'ranked',
    modes,
  });

  // Missing ABBA -> inconclusive, never adopt_candidate
  const noAbbaMulti = runMultiAblation({
    base: baseHoldout,
    singles: [{ id: 'no-abba', receipt: candHoldout, abbaCpu: null }],
    iterations: 200,
    seed: 101,
  });
  assert.equal(noAbbaMulti.singles[0].verdict, 'inconclusive');
  assert.equal(noAbbaMulti.singles[0].admissionPassed, false);
  assert.equal(noAbbaMulti.singles[0].adoptDecision, 'inconclusive');
  assert.ok(noAbbaMulti.singles[0].unmeasuredGates.includes('independentAbbaCpu'));

  // Passing self-play holdout and ABBA is insufficient without the primary
  // direct revision-vs-revision win-rate gate.
  const pendingWin = runMultiAblation({
    base: baseHoldout,
    singles: [{ id: 'missing-win', receipt: candHoldout, abbaCpu: validAbba }],
    iterations: 200,
    seed: 101,
  });
  assert.equal(pendingWin.singles[0].diagnosticVerdict, 'improved');
  assert.equal(pendingWin.singles[0].verdict, 'inconclusive');
  assert.equal(pendingWin.singles[0].admissionPassed, false);
  assert.equal(pendingWin.singles[0].adoptDecision, 'inconclusive');
  assert.ok(pendingWin.singles[0].unmeasuredGates.includes('revisionVsRevisionWinRate'));
  // Synthetic raw head-to-head receipt exercises the gate; it is not a product measurement.
  const validWin = makeValidRevisionWinRateReceipt({
    baseSha: 'base-sha-001',
    candSha: 'cand-sha-002',
    modes,
    pairsPerMode: 16,
    seedNamespace: 'holdout-direct-test',
    candWinAt: (_mode, _p, flip) => flip === 0, // 50% cand win rate -> deltaWinRate = 0
  });
  const passMulti = runMultiAblation({
    base: baseHoldout,
    singles: [{ id: 'good-pr', receipt: candHoldout, abbaCpu: validAbba, revisionVsRevisionWinRate: validWin }],
    iterations: 200,
    seed: 101,
  });
  assert.equal(passMulti.singles[0].verdict, 'improved');
  assert.equal(passMulti.singles[0].admissionPassed, true);
  assert.equal(passMulti.singles[0].adoptDecision, 'adopt_candidate');
  assert.deepEqual(passMulti.singles[0].unmeasuredGates, []);
  const mismatchedWin = runCompare(baseHoldout, candHoldout, {
    abbaCpu: validAbba, revisionVsRevisionWinRate: { ...validWin, candSha: 'other-sha' }, iterations: 100,
  });
  assert.equal(mismatchedWin.admission.passed, false);
  assert.ok(mismatchedWin.admission.unmeasuredGates.includes('revisionVsRevisionWinRate'));
  const regressedRawWin = makeValidRevisionWinRateReceipt({
    baseSha: 'base-sha-001',
    candSha: 'cand-sha-002',
    modes,
    pairsPerMode: 16,
    seedNamespace: 'holdout-direct-reg',
    // Candidate wins 0.4375 of matches (7/16 per flip -> deltaWinRate = -0.0625 < -0.02)
    candWinAt: (_mode, p, flip) => (flip === 0 ? p < 7 : p < 7),
  });
  const regressedWin = runCompare(baseHoldout, candHoldout, {
    abbaCpu: validAbba, revisionVsRevisionWinRate: regressedRawWin, iterations: 100,
  });
  assert.equal(regressedWin.admission.passed, false);
  assert.ok(regressedWin.admission.failedGates.includes('revisionVsRevisionWinRate'));

  // Dev split -> diagnosticVerdict='improved' but holdoutSplit unmeasured -> inconclusive, never adopt_candidate
  const devMeta = { split: 'dev', seedNamespace: 'dev' };
  const devMulti = runMultiAblation({
    base: mkRanked(0, 0, devMeta),
    singles: [{ id: 'dev-pr', receipt: mkRanked(80, 200, devMeta), abbaCpu: validAbba }],
    iterations: 200,
    seed: 101,
  });
  assert.equal(devMulti.singles[0].diagnosticVerdict, 'improved');
  assert.equal(devMulti.singles[0].verdict, 'inconclusive');
  assert.equal(devMulti.singles[0].adoptDecision, 'inconclusive');
  assert.ok(devMulti.singles[0].unmeasuredGates.includes('holdoutSplit'));
  assert.equal(devMulti.singles[0].report.splitAudit.holdoutEligible, false);

  // Split mismatch throws
  assert.throws(() => runCompare(baseHoldout, mkRanked(80, 200, devMeta), { iterations: 20 }), /split mismatch/);
  // Schedule version mismatch throws (Thread 6)
  assert.throws(
    () => runCompare(mkRanked(0, 0, { ...holdoutMeta, scheduleVersion: 1 }), candHoldout, { iterations: 20 }),
    /scheduleVersion mismatch/,
  );
});

test('PR#2096 Threads 4/5: ABBA gate uses deltaCpuAuxPct exclusively and rejects mismatched SHA/order/config/modes', () => {
  const modes = ['zones', 'tower'];
  const mkPair = (sha, bonus) => ({
    schema: 1,
    meta: { freshEnginePerMatch: true, cohort: 'ranked', scheduleVersion: 2, split: 'holdout', seedNamespace: 'holdout-20261210', gitSha: sha, gitDirty: false },
    matches: modes.flatMap((mode, mi) => makeFlippedPair({
      blockId: `a_${mode}_0`,
      mode,
      stageId: 'tidewater',
      seed: 100 + mi,
      teamOwnedCells: [4000 + bonus, 4000],
      ranked: { winner: 0, counts: [50, 80], penalties: [0, 0] },
      team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2 }],
      team1Bots: [{ weaponId: 'charger', engineStatsTurf: 500 + bonus, splats: 2, deaths: 2 }],
    })),
  });
  const base = mkPair('sha-base-1', 0);
  const cand = mkPair('sha-cand-2', 50);

  // #2094-like: wall -5.96% (looks fine), cpuAux +6.22% (>2.0%) -> MUST FAIL
  const cpuFail = runCompare(base, cand, {
    iterations: 20,
    abbaCpu: makeValidAbbaPayload({ baseSha: 'sha-base-1', candSha: 'sha-cand-2', deltaPct: -5.96, deltaCpuAuxPct: 6.22, modes }),
  });
  assert.equal(cpuFail.abbaAudit.valid, true);
  assert.equal(cpuFail.abbaAudit.passed, false);
  assert.ok(cpuFail.admission.failedGates.includes('independentAbbaCpu'));

  // #2090-like: wall +21.45% (host jitter), cpuAux -0.14% (<=2.0%) -> MUST PASS
  const cpuPass = runCompare(base, cand, {
    iterations: 20,
    abbaCpu: makeValidAbbaPayload({ baseSha: 'sha-base-1', candSha: 'sha-cand-2', deltaPct: 21.45, deltaCpuAuxPct: -0.14, modes }),
  });
  assert.equal(cpuPass.abbaAudit.valid, true);
  assert.equal(cpuPass.abbaAudit.passed, true);
  assert.ok(!cpuPass.admission.failedGates.includes('independentAbbaCpu'));

  // Invalid ABBA payloads must be rejected into unmeasuredGates (Thread 5)
  const badAbbas = [
    makeValidAbbaPayload({ baseSha: 'sha-cand-2', candSha: 'sha-base-1', modes }), // swapped A/B
    makeValidAbbaPayload({ baseSha: 'sha-base-1', candSha: 'sha-wrong-9', modes }), // wrong SHA
    makeValidAbbaPayload({ baseSha: 'sha-base-1', candSha: 'sha-cand-2', repoBDirty: true, modes }), // dirty
    makeValidAbbaPayload({ baseSha: 'sha-base-1', candSha: 'sha-cand-2', workers: 2, modes }), // multi-worker
    makeValidAbbaPayload({ baseSha: 'sha-base-1', candSha: 'sha-cand-2', trace: true, modes }), // traced
    makeValidAbbaPayload({ baseSha: 'sha-base-1', candSha: 'sha-cand-2', smoke: true, modes }), // smoke
    makeValidAbbaPayload({ baseSha: 'sha-base-1', candSha: 'sha-cand-2', cohort: 'weak17', modes }), // cohort mismatch
    makeValidAbbaPayload({ baseSha: 'sha-base-1', candSha: 'sha-cand-2', modes: ['zones'] }), // missing tower mode
    makeValidAbbaPayload({ baseSha: 'sha-base-1', candSha: 'sha-cand-2', legSides: ['A', 'B', 'A', 'B'], modes }), // non-ABBA order
  ];
  for (const bad of badAbbas) {
    const r = runCompare(base, cand, { iterations: 20, abbaCpu: bad });
    assert.equal(r.abbaAudit.valid, false);
    assert.ok(r.abbaAudit.errors.length > 0);
    assert.ok(r.admission.unmeasuredGates.includes('independentAbbaCpu'));
  }
});

test('PR#2096 Thread 9: single-match flip=0 blocks are diagnostic-only and unmirrored flip=0/1 blocks are rejected', () => {
  const singleBase = [0, 1, 2].map((i) => makeMatch({
    taskId: `s_${i}`, blockId: `s_${i}`, stageId: 'tidewater', seed: 10 + i, flip: 0,
    team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000 }],
    team1Bots: [{ weaponId: 'charger', engineStatsTurf: 500 }],
  }));
  const singleCand = [0, 1, 2].map((i) => makeMatch({
    taskId: `s_${i}`, blockId: `s_${i}`, stageId: 'tidewater', seed: 10 + i, flip: 0,
    team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000 }],
    team1Bots: [{ weaponId: 'charger', engineStatsTurf: 580 }],
  }));
  const rSingle = runCompare(makeSyntheticReceipt('b', singleBase), makeSyntheticReceipt('c', singleCand), { iterations: 50 });
  assert.equal(rSingle.bootstrap.nPairs, 0);
  assert.equal(rSingle.bootstrap.diagnosticOnlyBlockCount, 3);
  assert.equal(rSingle.bootstrap.missingPairCount, 0);
  assert.equal(rSingle.verdict, 'inconclusive');
  assert.equal(rSingle.inconclusiveReason, 'diagnostic_only_unflipped_blocks');
  assert.ok(rSingle.perWeapon.some((w) => w.weaponId === 'charger' && w.deltaTurf === 80));

  // Unmirrored flip=0/1 (same team0/team1 on both flips) must fail pairing
  const unmirrored = [0, 1].map((flip) => makeMatch({
    taskId: `u_${flip}`, blockId: 'u_0', stageId: 'tidewater', seed: 99, flip,
    team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000 }],
    team1Bots: [{ weaponId: 'charger', engineStatsTurf: 500 }],
  }));
  const bootUnmirrored = clusterPairedBootstrap(unmirrored, unmirrored, { iterations: 20 });
  assert.equal(bootUnmirrored.pairedBlockCount, 0);
  assert.equal(bootUnmirrored.missingPairCount, 1);
});

test('PR#2096 Thread 10: weapon with 1 observation per mode falls back to pooled strata without zero-width CI collapse', () => {
  const modes = ['zones', 'tower', 'rainmaker', 'clams'];
  const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
  const rareDeltas = [-5, -10, -15, -20];
  const base = [];
  const cand = [];
  let idx = 0;
  for (let mi = 0; mi < modes.length; mi++) {
    for (let p = 0; p < 6; p++) {
      const isRare = p === 0;
      const w1 = isRare ? 'rare_comp_w' : 'common_comp_w';
      const d = isRare ? rareDeltas[mi] : 0;
      base.push(...makeFlippedPair({
        blockId: `s10_${modes[mi]}_${p}`,
        mode: modes[mi],
        stageId: stages[p % 5],
        seed: 50000 + idx,
        team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000 }],
        team1Bots: [{ weaponId: w1, engineStatsTurf: 500 }],
      }));
      cand.push(...makeFlippedPair({
        blockId: `s10_${modes[mi]}_${p}`,
        mode: modes[mi],
        stageId: stages[p % 5],
        seed: 50000 + idx,
        team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000 }],
        team1Bots: [{ weaponId: w1, engineStatsTurf: 500 + d }],
      }));
      idx++;
    }
  }
  const boot = clusterPairedBootstrap(base, cand, { iterations: 300, seed: 42 });
  assert.equal(boot.resamplingStrataMode, 'mode');
  assert.equal(boot.byWeapon.rare_comp_w.sampleAdequacy.blockCount, 4);
  assert.equal(boot.byWeapon.rare_comp_w.sampleAdequacy.resamplingStrataMode, 'pooled');
  assert.ok(boot.byWeapon.rare_comp_w.deltaTurf.ciHigh > boot.byWeapon.rare_comp_w.deltaTurf.ciLow);
});

test('PR#2096 Thread 11: runAblation computes winRate deltas and interaction strictly on 4-way common resolved matches', () => {
  const mkArm = (label, w0, w1) => makeSyntheticReceipt(label, [
    ...makeFlippedPair({
      blockId: 'w_0', mode: 'tower', stageId: 'cargo', seed: 1,
      team0Bots: [{ weaponId: 'charger', engineStatsTurf: 600 }],
      team1Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000 }],
      ranked: { winner: w0, counts: [50, 80], penalties: [0, 0] },
    }),
    ...makeFlippedPair({
      blockId: 'w_1', mode: 'tower', stageId: 'cargo', seed: 2,
      team0Bots: [{ weaponId: 'charger', engineStatsTurf: 600 }],
      team1Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000 }],
      ranked: { winner: w1, counts: [50, 80], penalties: [0, 0] },
    }),
  ]);
  // Base resolves both (1W, 1L -> 0.5), A/B/AB only resolve block w_0 where Base won and AB lost
  const rep = runAblation(
    mkArm('base', 0, 1),
    mkArm('a', 0, null),
    mkArm('b', 0, null),
    mkArm('ab', 1, null),
    { iterations: 50, seed: 7 },
  );
  const ch = rep.perWeaponInteraction.find((r) => r.weaponId === 'charger');
  assert.equal(ch.deltaA_winRate, 0);
  assert.equal(ch.deltaB_winRate, 0);
  assert.equal(ch.deltaAB_winRate, -1);
  assert.equal(ch.interaction_winRate, -1);
  assert.equal(ch.commonResolvedWinMatchCount, 2);

  // Empty 4-way common resolved set -> all winRate fields null
  const repEmpty = runAblation(
    mkArm('base', 0, null),
    mkArm('a', null, 0),
    mkArm('b', 0, null),
    mkArm('ab', 0, null),
    { iterations: 50, seed: 7 },
  );
  const chEmpty = repEmpty.perWeaponInteraction.find((r) => r.weaponId === 'charger');
  assert.equal(chEmpty.deltaAB_winRate, null);
  assert.equal(chEmpty.interaction_winRate, null);
  assert.equal(chEmpty.commonResolvedWinMatchCount, 0);
});

test('PR#2096 Thread 14: noisy negative interaction point estimate with CI crossing 0 does not set negativeInterference', () => {
  const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
  // Block-level interaction values alternate [-40, +35, -40, +35, -40, +35, -40, +35]: mean = -2.5 (negative point estimate), CI spans 0
  const mkArm = (label, fnDelta) => makeSyntheticReceipt(
    label,
    Array.from({ length: 8 }, (_, i) => makeFlippedPair({
      blockId: `n_${i}`,
      stageId: stages[i % 5],
      seed: 60000 + i,
      team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000 }],
      team1Bots: [{ weaponId: 'charger', engineStatsTurf: 500 + fnDelta(i) }],
    })).flat(),
  );
  const res = runMultiAblation({
    base: mkArm('base', () => 0),
    singles: [
      { id: 'prA', receipt: mkArm('prA', () => 60) },
      { id: 'prB', receipt: mkArm('prB', () => 60) },
    ],
    composite: { id: 'comp', receipt: mkArm('comp', (i) => 120 + (i % 2 === 0 ? -40 : 35)) },
    iterations: 400,
    seed: 99,
  });
  assert.equal(res.interaction.interactionAvailable, true);
  assert.equal(res.interaction.negativePointEstimate, true);
  assert.ok(res.interaction.ci95High >= 0, 'CI should span zero for noisy alternating interaction');
  assert.equal(res.interaction.significantNegativeInterference, false);
  assert.equal(res.interaction.negativeInterference, false);
});

test('PR#2096 CLI: supports --abba-cpu, --iterations, --mode multi-ablation --manifest, and rejects conflicting --bootstrap/--iterations', () => {
  fs.mkdirSync('/tmp/inkwave-c', { recursive: true });
  const tmpDir = fs.mkdtempSync('/tmp/inkwave-c/ablation-cli-v2-');
  try {
    const mk = (sha, bonus) => ({
      schema: 1,
      meta: { freshEnginePerMatch: true, cohort: 'ranked', scheduleVersion: 2, split: 'holdout', seedNamespace: 'holdout-20261210', gitSha: sha, gitDirty: false },
      matches: makeFlippedPair({
        blockId: 'c_0', mode: 'zones', stageId: 'tidewater', seed: 77,
        team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000 }],
        team1Bots: [{ weaponId: 'charger', engineStatsTurf: 500 + bonus }],
        ranked: { winner: 0, counts: [50, 80], penalties: [0, 0] },
      }),
    });
    const baseFile = path.join(tmpDir, 'base.json');
    const candFile = path.join(tmpDir, 'cand.json');
    const abbaFile = path.join(tmpDir, 'abba.json');
    const manifestFile = path.join(tmpDir, 'manifest.json');
    const cmpOut = path.join(tmpDir, 'cmp.json');
    const multiOut = path.join(tmpDir, 'multi.json');
    const multiMd = path.join(tmpDir, 'multi.md');

    fs.writeFileSync(baseFile, JSON.stringify(mk('sha-b', 0)));
    fs.writeFileSync(candFile, JSON.stringify(mk('sha-c', 40)));
    fs.writeFileSync(abbaFile, JSON.stringify(makeValidAbbaPayload({
      baseSha: 'sha-b', candSha: 'sha-c', deltaCpuAuxPct: 0.4, deltaPct: 0.2, modes: ['zones'],
    })));
    fs.writeFileSync(manifestFile, JSON.stringify({
      base: 'base.json',
      singles: [{ id: 'pr-c', receipt: 'cand.json', abbaCpu: 'abba.json' }],
      composite: { id: 'comp-c', receipt: 'cand.json', abbaCpu: 'abba.json' },
    }));

    const rCmp = spawnSync(process.execPath, [
      ABLATION_CLI, '--mode', 'compare', '--base', baseFile, '--cand', candFile,
      '--abba-cpu', abbaFile, '--iterations', '50', '--out-json', cmpOut,
    ], { encoding: 'utf8' });
    assert.equal(rCmp.status, 0, rCmp.stderr);
    const cmpJson = JSON.parse(fs.readFileSync(cmpOut, 'utf8'));
    assert.equal(cmpJson.abbaAudit.provided, true);
    assert.equal(cmpJson.abbaAudit.valid, true);

    const rMulti = spawnSync(process.execPath, [
      ABLATION_CLI, '--mode', 'multi-ablation', '--manifest', manifestFile,
      '--iterations', '50', '--out-json', multiOut, '--out-md', multiMd,
    ], { encoding: 'utf8' });
    assert.equal(rMulti.status, 0, rMulti.stderr);
    const multiJson = JSON.parse(fs.readFileSync(multiOut, 'utf8'));
    assert.equal(multiJson.mode, 'multi-ablation');
    assert.match(fs.readFileSync(multiMd, 'utf8'), /Unmeasured Gates/);

    const rBad = spawnSync(process.execPath, [
      ABLATION_CLI, '--mode', 'compare', '--base', baseFile, '--cand', candFile,
      '--bootstrap', '100', '--iterations', '200',
    ], { encoding: 'utf8' });
    assert.notEqual(rBad.status, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PR#2096 Devin follow-up: weak17 runMultiAblation with targetWeaponIds=null excludes shooter from interaction bootstrap', () => {
  const mkWeak17 = (targetTurf, shooterTurf, sha) => {
    const matches = [];
    for (let b = 0; b < 8; b++) {
      const w = WEAK_17_2088_IDS[b % WEAK_17_2088_IDS.length];
      for (const flip of [0, 1]) {
        const t0 = flip === 0 ? ['shooter', 'shooter', w, w] : [w, w, 'shooter', 'shooter'];
        const t1 = flip === 0 ? [w, w, 'shooter', 'shooter'] : ['shooter', 'shooter', w, w];
        const actors = [...t0, ...t1].map((wid, idx) => ({
          id: `b${idx}`,
          team: idx < 4 ? 0 : 1,
          weaponId: wid,
          turf: wid === 'shooter' ? shooterTurf : targetTurf,
          kills: 3,
          deaths: 3,
          aliveTicks: 5000,
          ticksRun: 5400,
          turf45: wid === 'shooter' ? shooterTurf * 0.5 : targetTurf * 0.5,
        }));
        matches.push({
          id: `w17_b${b}_f${flip}`,
          freshEnginePerMatch: true,
          blockId: `w17_b${b}`,
          mode: 'turf',
          stage: 'tidewater',
          seed: 7000 + b,
          flip,
          durationSec: 90,
          ticksRun: 5400,
          msPerTick: 1.0,
          teamOwnedCells: [1000, 1000],
          winnerTeam: 0,
          teams: [t0, t1],
          actors,
        });
      }
    }
    return {
      meta: { freshEnginePerMatch: true,
        cohort: 'weak17',
        split: 'holdout',
        seedNamespace: 'holdout-weak17-test',
        pairing: 'symmetric',
        durationSec: 90,
        gitSha: sha,
        gitDirty: false,
      },
      matches,
    };
  };
  const base = mkWeak17(1000, 1000, 'base-sha');
  const armA = mkWeak17(1010, 1000, 'armA-sha');
  const armB = mkWeak17(1010, 1000, 'armB-sha');
  // Shooter drops by -10 (-1%, below 2% denominator threshold) only in composite, while target weak17 weapons are strictly additive (+20 = +10 + +10)
  const comp = mkWeak17(1020, 990, 'comp-sha');
  const res = runMultiAblation({
    base,
    singles: [{ id: 'A', receipt: armA }, { id: 'B', receipt: armB }],
    composite: { id: 'AB', receipt: comp },
    iterations: 200,
    seed: 20261209,
    targetWeaponIds: null,
  });
  assert.equal(res.interaction.sumOfSingleDeltas, 20);
  assert.equal(res.interaction.compositeDelta, 20);
  assert.equal(res.interaction.interactionDeltaTurf, 0);
  assert.equal(res.interaction.negativeInterference, false);
});

test('PR#2096 raw head-to-head gate: recomputes win rate from raw flipped receipts and fails closed on summary/namespace/scope/tampering/unresolved shortfalls', () => {
  const modes = ['zones', 'tower'];
  const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
  const mkRanked = (deltaTurf, deltaCells, sha) => {
    const out = [];
    let idx = 0;
    for (const mode of modes) {
      for (let p = 0; p < 16; p++) {
        out.push(...makeFlippedPair({
          blockId: `h2h_self_${mode}_${p}`,
          mode,
          stageId: stages[p % 5],
          seed: 55000 + idx,
          durationSec: 90,
          teamOwnedCells: [4000 + deltaCells, 4000 + deltaCells],
          ranked: { winner: 0, counts: [40, 80], penalties: [0, 0] },
          team0Bots: [
            { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 4800 },
            { weaponId: 'charger', engineStatsTurf: 500 + deltaTurf, splats: 2, deaths: 2, aliveTicks: 4800 },
          ],
          team1Bots: [
            { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 4800 },
            { weaponId: 's3-brush-normal', engineStatsTurf: 600 + deltaTurf, splats: 2, deaths: 2, aliveTicks: 4800 },
          ],
        }));
        idx++;
      }
    }
    return {
      schema: 1,
      meta: { freshEnginePerMatch: true,
        cohort: 'ranked',
        scheduleVersion: 2,
        split: 'holdout',
        seedNamespace: 'holdout-20261210',
        gitSha: sha,
        gitDirty: false,
      },
      matches: out,
    };
  };

  const baseHoldout = mkRanked(0, 0, 'base-sha-h2h');
  const candHoldout = mkRanked(80, 200, 'cand-sha-h2h');
  const validAbba = makeValidAbbaPayload({
    baseSha: 'base-sha-h2h',
    candSha: 'cand-sha-h2h',
    deltaCpuAuxPct: 0.4,
    cohort: 'ranked',
    modes,
  });

  const baseRawH2h = makeValidRevisionWinRateReceipt({
    baseSha: 'base-sha-h2h',
    candSha: 'cand-sha-h2h',
    modes,
    pairsPerMode: 16,
    seedNamespace: 'holdout-h2h-independent',
    candWinAt: (_mode, p, flip) => (flip === 0 ? p < 9 : p < 8), // 17/32 = 0.53125 -> delta = +0.03125
  });

  // Positive control: genuine improvement with valid raw receipt passes cleanly
  const passCmp = runCompare(baseHoldout, candHoldout, {
    abbaCpu: validAbba,
    revisionVsRevisionWinRate: baseRawH2h,
    iterations: 100,
    seed: 77,
  });
  assert.equal(passCmp.verdict, 'improved');
  assert.equal(passCmp.admission.passed, true);
  assert.deepEqual(passCmp.admission.unmeasuredGates, []);
  assert.deepEqual(passCmp.admission.failedGates, []);
  assert.equal(passCmp.revisionWinRateAudit.valid, true);
  assert.equal(passCmp.revisionWinRateAudit.source, 'raw_matches');
  assert.equal(passCmp.revisionWinRateAudit.deltaWinRate, 0.0313);

  // (1) Self-reported summary-only receipts (without raw matches or with empty matches) are rejected
  const summaryOnly = {
    baseSha: 'base-sha-h2h',
    candSha: 'cand-sha-h2h',
    baseGitDirty: false,
    candGitDirty: false,
    split: 'holdout',
    seedNamespace: 'holdout-h2h-independent',
    deltaWinRate: 0.1,
    byMode: { zones: { pairedBlockCount: 16 }, tower: { pairedBlockCount: 16 } },
  };
  for (const stub of [summaryOnly, { ...summaryOnly, matches: [] }]) {
    const r = runCompare(baseHoldout, candHoldout, {
      abbaCpu: validAbba,
      revisionVsRevisionWinRate: stub,
      iterations: 40,
      seed: 77,
    });
    assert.equal(r.admission.passed, false);
    assert.equal(r.verdict, 'inconclusive');
    assert.ok(r.admission.unmeasuredGates.includes('revisionVsRevisionWinRate'));
    assert.equal(r.revisionWinRateAudit.valid, false);
    assert.ok(r.revisionWinRateAudit.errors.includes('missing_raw_matches'));
  }

  // (2) Devin PRRT_kwDOUbp58s7B2jpY: same seedNamespace as self-play & dev/dev-* namespaces rejected
  for (const badNs of ['holdout-20261210', 'HOLDOUT-20261210', 'dev', 'DEV', 'dev-h2h', ' holdout-h2h ', '']) {
    const r = runCompare(baseHoldout, candHoldout, {
      abbaCpu: validAbba,
      revisionVsRevisionWinRate: { ...baseRawH2h, seedNamespace: badNs },
      iterations: 40,
      seed: 77,
    });
    assert.equal(r.admission.passed, false, `namespace ${JSON.stringify(badNs)} must fail closed`);
    assert.equal(r.verdict, 'inconclusive');
    assert.ok(r.admission.unmeasuredGates.includes('revisionVsRevisionWinRate'));
    assert.equal(r.revisionWinRateAudit.valid, false);
  }
  const devSplitCmp = runCompare(baseHoldout, candHoldout, {
    abbaCpu: validAbba,
    revisionVsRevisionWinRate: { ...baseRawH2h, split: 'dev' },
    iterations: 40,
    seed: 77,
  });
  assert.equal(devSplitCmp.admission.passed, false);
  assert.ok(devSplitCmp.admission.unmeasuredGates.includes('revisionVsRevisionWinRate'));

  // (3) Devin PRRT_kwDOUbp58s7B2jt1: out-of-scope mode cannot pad target-mode regression; missing mode rejected
  const outOfScopeReceipt = makeValidRevisionWinRateReceipt({
    baseSha: 'base-sha-h2h',
    candSha: 'cand-sha-h2h',
    modes: ['zones', 'tower', 'clams'],
    pairsPerMode: 16,
    seedNamespace: 'holdout-h2h-oos',
    // Candidate loses zones & tower (0.4375) but wins 100% of out-of-scope clams
    candWinAt: (mode, p) => (mode === 'clams' ? true : p < 7),
  });
  const oosCmp = runCompare(baseHoldout, candHoldout, {
    abbaCpu: validAbba,
    revisionVsRevisionWinRate: outOfScopeReceipt,
    iterations: 40,
    seed: 77,
  });
  assert.equal(oosCmp.admission.passed, false);
  assert.equal(oosCmp.verdict, 'inconclusive');
  assert.ok(oosCmp.admission.unmeasuredGates.includes('revisionVsRevisionWinRate'));
  assert.ok(oosCmp.revisionWinRateAudit.errors.some((e) => e.includes('out_of_scope_mode:clams')));

  const missingModeReceipt = makeValidRevisionWinRateReceipt({
    baseSha: 'base-sha-h2h',
    candSha: 'cand-sha-h2h',
    modes: ['zones'],
    pairsPerMode: 16,
    seedNamespace: 'holdout-h2h-missing-mode',
  });
  const mmCmp = runCompare(baseHoldout, candHoldout, {
    abbaCpu: validAbba,
    revisionVsRevisionWinRate: missingModeReceipt,
    iterations: 40,
    seed: 77,
  });
  assert.equal(mmCmp.admission.passed, false);
  assert.ok(mmCmp.admission.unmeasuredGates.includes('revisionVsRevisionWinRate'));
  assert.ok(mmCmp.revisionWinRateAudit.errors.some((e) => e.includes('insufficient_resolved_pairs:tower')));

  // (4) Structural & provenance tampering cases
  const cloneMatches = () => baseRawH2h.matches.map((m) => ({ ...m, teams: m.teams.map((t) => [...t]), teamRevisions: [...m.teamRevisions] }));
  const badReceipts = [
    ['null', null],
    ['unflipped', { ...baseRawH2h, matches: cloneMatches().slice(0, -1) }],
    ['comp_swapped_with_revision', {
      ...baseRawH2h,
      matches: cloneMatches().map((m, i) => (i === 1 ? { ...m, teams: [baseRawH2h.matches[0].teams[1], baseRawH2h.matches[0].teams[0]] } : m)),
    }],
    ['conflicting_nested_repoB_sha', {
      ...baseRawH2h,
      meta: { repoA: { gitSha: 'base-sha-h2h', gitDirty: false }, repoB: { gitSha: 'other-sha', gitDirty: false } },
    }],
    ['conflicting_nested_repoB_dirty', {
      ...baseRawH2h,
      meta: { repoA: { gitSha: 'base-sha-h2h', gitDirty: false }, repoB: { gitSha: 'cand-sha-h2h', gitDirty: true } },
    }],
    ['same_candTeam', {
      ...baseRawH2h,
      matches: cloneMatches().map((m, i) => (i === 1 ? { ...m, candTeam: baseRawH2h.matches[0].candTeam, baseTeam: baseRawH2h.matches[0].baseTeam, teamRevisions: [...baseRawH2h.matches[0].teamRevisions] } : m)),
    }],
    ['seed_mismatch_across_flip', {
      ...baseRawH2h,
      matches: cloneMatches().map((m, i) => (i === 1 ? { ...m, seed: m.seed + 999 } : m)),
    }],
    ['duplicate_block_flip', { ...baseRawH2h, matches: [...cloneMatches(), { ...cloneMatches()[0] }] }],
    ['duplicate_seed_flip', {
      ...baseRawH2h,
      matches: cloneMatches().map((m, i) => (i === 2 ? { ...m, seed: baseRawH2h.matches[0].seed, stage: baseRawH2h.matches[0].stage } : m)),
    }],
    ['sha_mismatch', { ...baseRawH2h, candSha: 'wrong-sha' }],
    ['dirty_base', { ...baseRawH2h, baseGitDirty: true }],
    ['dirty_cand', { ...baseRawH2h, candGitDirty: true }],
    ['tampered_reported_delta', { ...baseRawH2h, deltaWinRate: 0.45 }],
  ];
  for (const [label, bad] of badReceipts) {
    const r = runCompare(baseHoldout, candHoldout, {
      abbaCpu: validAbba,
      revisionVsRevisionWinRate: bad,
      iterations: 40,
      seed: 77,
    });
    assert.equal(r.admission.passed, false, `bad receipt ${label} must not pass`);
    assert.equal(r.verdict, 'inconclusive', `bad receipt ${label} must be inconclusive`);
    assert.ok(r.admission.unmeasuredGates.includes('revisionVsRevisionWinRate'), `bad receipt ${label} must mark gate unmeasured`);
    assert.equal(r.revisionWinRateAudit.valid, false, `bad receipt ${label} must have valid=false`);
  }

  // (5) Unresolved matches: (a) 16 pairs with 1 unresolved -> 15 resolved < 16 -> inconclusive (never fake fail/pass)
  const unresolvedShortfall = makeValidRevisionWinRateReceipt({
    baseSha: 'base-sha-h2h',
    candSha: 'cand-sha-h2h',
    modes,
    pairsPerMode: 16,
    seedNamespace: 'holdout-h2h-unres-short',
    candWinAt: () => true,
    unresolvedAt: (mode, p, flip) => mode === 'zones' && p === 0 && flip === 0,
  });
  const unresShortCmp = runCompare(baseHoldout, candHoldout, {
    abbaCpu: validAbba,
    revisionVsRevisionWinRate: unresolvedShortfall,
    iterations: 40,
    seed: 77,
  });
  assert.equal(unresShortCmp.admission.passed, false);
  assert.equal(unresShortCmp.verdict, 'inconclusive');
  assert.ok(unresShortCmp.admission.unmeasuredGates.includes('revisionVsRevisionWinRate'));
  assert.deepEqual(unresShortCmp.admission.failedGates, []);
  assert.equal(unresShortCmp.revisionWinRateAudit.byMode.zones.resolvedPairedBlocks, 15);
  assert.equal(unresShortCmp.revisionWinRateAudit.byMode.zones.partialUnresolvedBlocks, 1);

  // (5b) 17 pairs with 1 unresolved pair -> 16 complete resolved pairs -> passes cleanly
  const unresolvedSufficient = makeValidRevisionWinRateReceipt({
    baseSha: 'base-sha-h2h',
    candSha: 'cand-sha-h2h',
    modes,
    pairsPerMode: 17,
    seedNamespace: 'holdout-h2h-unres-ok',
    candWinAt: (_mode, _p, flip) => flip === 0, // 50% -> deltaWinRate = 0 >= -0.02
    unresolvedAt: (mode, p) => mode === 'zones' && p === 0,
  });
  const unresOkCmp = runCompare(baseHoldout, candHoldout, {
    abbaCpu: validAbba,
    revisionVsRevisionWinRate: unresolvedSufficient,
    iterations: 100,
    seed: 77,
  });
  assert.equal(unresOkCmp.verdict, 'improved');
  assert.equal(unresOkCmp.admission.passed, true);
  assert.deepEqual(unresOkCmp.admission.unmeasuredGates, []);
  assert.equal(unresOkCmp.revisionWinRateAudit.byMode.zones.resolvedPairedBlocks, 16);
  assert.equal(unresOkCmp.revisionWinRateAudit.byMode.zones.unresolvedBlocks, 1);
});

test('PR#2096 CLI --revision-win-rate & multi-ablation manifest accept valid raw receipts and reject summary-only stubs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkwave-h2h-cli-'));
  try {
    const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
    const mk = (deltaTurf, deltaCells, sha) => {
      const out = [];
      for (let p = 0; p < 16; p++) {
        out.push(...makeFlippedPair({
          blockId: `cli_z_${p}`,
          mode: 'zones',
          stageId: stages[p % 5],
          seed: 66000 + p,
          durationSec: 90,
          teamOwnedCells: [4000 + deltaCells, 4000 + deltaCells],
          ranked: { winner: 0, counts: [40, 80], penalties: [0, 0] },
          team0Bots: [
            { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 4800 },
            { weaponId: 'charger', engineStatsTurf: 500 + deltaTurf, splats: 2, deaths: 2, aliveTicks: 4800 },
          ],
          team1Bots: [
            { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 4800 },
            { weaponId: 's3-brush-normal', engineStatsTurf: 600 + deltaTurf, splats: 2, deaths: 2, aliveTicks: 4800 },
          ],
        }));
      }
      return {
        schema: 1,
        meta: { freshEnginePerMatch: true, cohort: 'ranked', scheduleVersion: 2, split: 'holdout', seedNamespace: 'holdout-cli-self', gitSha: sha, gitDirty: false },
        matches: out,
      };
    };
    const baseJson = mk(0, 0, 'cli-base-sha');
    const candJson = mk(80, 200, 'cli-cand-sha');
    const abbaJson = makeValidAbbaPayload({
      baseSha: 'cli-base-sha',
      candSha: 'cli-cand-sha',
      deltaCpuAuxPct: 0.2,
      cohort: 'ranked',
      modes: ['zones'],
    });
    const h2hValid = makeValidRevisionWinRateReceipt({
      baseSha: 'cli-base-sha',
      candSha: 'cli-cand-sha',
      modes: ['zones'],
      pairsPerMode: 16,
      seedNamespace: 'holdout-cli-h2h',
      candWinAt: (_m, _p, flip) => flip === 0,
    });
    const h2hSummaryOnly = {
      baseSha: 'cli-base-sha',
      candSha: 'cli-cand-sha',
      baseGitDirty: false,
      candGitDirty: false,
      split: 'holdout',
      seedNamespace: 'holdout-cli-h2h',
      deltaWinRate: 0.05,
      byMode: { zones: { pairedBlockCount: 16 } },
    };

    const write = (name, obj) => {
      const fp = path.join(tmpDir, name);
      fs.writeFileSync(fp, JSON.stringify(obj));
      return fp;
    };
    const basePath = write('base.json', baseJson);
    const candPath = write('cand.json', candJson);
    const abbaPath = write('abba.json', abbaJson);
    const h2hValidPath = write('h2h-valid.json', h2hValid);
    const h2hStubPath = write('h2h-stub.json', h2hSummaryOnly);
    const manifestPath = write('manifest.json', {
      base: 'base.json',
      singles: [{ id: 'pr-good', receipt: 'cand.json', abbaCpu: 'abba.json', revisionVsRevisionWinRate: 'h2h-valid.json' }],
    });

    const cliPath = path.join(process.cwd(), 'scripts/benchmarks/bot-validation-ablation.mjs');

    // 1) --mode compare with valid raw receipt -> improved & admission.passed=true
    const cmpOkOut = path.join(tmpDir, 'cmp-ok.json');
    const rOk = spawnSync(process.execPath, [
      cliPath, '--mode', 'compare',
      '--base', basePath, '--cand', candPath,
      '--abba-cpu', abbaPath, '--revision-win-rate', h2hValidPath,
      '--iterations', '100', '--seed', '42', '--out-json', cmpOkOut,
    ], { encoding: 'utf8' });
    assert.equal(rOk.status, 0, rOk.stderr);
    const cmpOk = JSON.parse(fs.readFileSync(cmpOkOut, 'utf8'));
    assert.equal(cmpOk.verdict, 'improved');
    assert.equal(cmpOk.admission.passed, true);
    assert.deepEqual(cmpOk.admission.unmeasuredGates, []);
    assert.equal(cmpOk.revisionWinRateAudit.valid, true);

    // 2) --mode compare with summary-only stub -> inconclusive & gate unmeasured
    const cmpStubOut = path.join(tmpDir, 'cmp-stub.json');
    const rStub = spawnSync(process.execPath, [
      cliPath, '--mode', 'compare',
      '--base', basePath, '--cand', candPath,
      '--abba-cpu', abbaPath, '--revision-win-rate', h2hStubPath,
      '--iterations', '40', '--seed', '42', '--out-json', cmpStubOut,
    ], { encoding: 'utf8' });
    assert.equal(rStub.status, 0, rStub.stderr);
    const cmpStub = JSON.parse(fs.readFileSync(cmpStubOut, 'utf8'));
    assert.equal(cmpStub.verdict, 'inconclusive');
    assert.equal(cmpStub.admission.passed, false);
    assert.ok(cmpStub.admission.unmeasuredGates.includes('revisionVsRevisionWinRate'));

    // 3) --mode multi-ablation --manifest with valid raw receipt -> adopt_candidate
    const multiOut = path.join(tmpDir, 'multi.json');
    const rMulti = spawnSync(process.execPath, [
      cliPath, '--mode', 'multi-ablation',
      '--manifest', manifestPath,
      '--iterations', '100', '--seed', '42', '--out-json', multiOut,
    ], { encoding: 'utf8' });
    assert.equal(rMulti.status, 0, rMulti.stderr);
    const multi = JSON.parse(fs.readFileSync(multiOut, 'utf8'));
    assert.equal(multi.singles[0].adoptDecision, 'adopt_candidate');
    assert.equal(multi.singles[0].admissionPassed, true);
    assert.deepEqual(multi.singles[0].unmeasuredGates, []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PR#2096 Devin follow-up: head-to-head gate rejects rounding boundary below -0.02 (407/848)', () => {
  // 424 pairs = 848 matches; 407 cand wins -> cwr = 407/848 = 0.47995283..., delta = -0.02004717 < -0.02
  // round4(-0.02004717) === -0.02, so comparing rounded deltaWinRate would falsely pass.
  let winsRemaining = 407;
  const boundaryReceipt = makeValidRevisionWinRateReceipt({
    baseSha: 'base-sha-b',
    candSha: 'cand-sha-b',
    modes: ['zones'],
    pairsPerMode: 424,
    seedNamespace: 'holdout-h2h-boundary',
    candWinAt: () => {
      if (winsRemaining > 0) {
        winsRemaining--;
        return true;
      }
      return false;
    },
  });
  const audit = validateAndComputeRevisionWinRate(boundaryReceipt, {
    baseReceipt: { sha: 'base-sha-b' },
    candReceipt: { sha: 'cand-sha-b' },
    baseCohort: 'ranked',
    baseModes: ['zones'],
    candModes: ['zones'],
    baseSeedNamespace: 'holdout-self-b',
    candSeedNamespace: 'holdout-self-b',
  });
  assert.equal(audit.valid, true);
  assert.equal(audit.deltaWinRate, -0.02);
  assert.equal(audit.passed, false);
});


test('PR#2096 HeyDeer follow-up: diagnostic-only singles excluded from admission, ABBA rejects extra modes/v1/bundle mismatch, H2H rejects baseTeam/teamRevisions conflict, weak17 runAblation excludes shooter, and iterations=1 never flags significance', () => {
  // 1. Diagnostic-only single-match block mixed with >=16 valid flipped pairs must NOT alter admission/verdict
  const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
  const baseMatches = [];
  const candMatches = [];
  for (let p = 0; p < 16; p++) {
    baseMatches.push(...makeFlippedPair({
      blockId: `z_pair_${p}`,
      mode: 'zones',
      stageId: stages[p % stages.length],
      seed: 91000 + p,
      durationSec: 90,
      teamOwnedCells: [4000, 4000],
      ranked: { winner: 0, counts: [40, 80], penalties: [0, 0] },
      team0Bots: [
        { weaponId: 'shooter', engineStatsTurf: 1000, splats: 3, deaths: 2, aliveTicks: 5000 },
        { weaponId: 'charger', engineStatsTurf: 600, splats: 3, deaths: 2, aliveTicks: 5000 },
      ],
      team1Bots: [
        { weaponId: 'shooter', engineStatsTurf: 1000, splats: 3, deaths: 2, aliveTicks: 5000 },
        { weaponId: 's3-brush-normal', engineStatsTurf: 650, splats: 3, deaths: 2, aliveTicks: 5000 },
      ],
    }));
    candMatches.push(...makeFlippedPair({
      blockId: `z_pair_${p}`,
      mode: 'zones',
      stageId: stages[p % stages.length],
      seed: 91000 + p,
      durationSec: 90,
      teamOwnedCells: [4250, 4250],
      ranked: { winner: 0, counts: [20, 80], penalties: [0, 0] },
      team0Bots: [
        { weaponId: 'shooter', engineStatsTurf: 1000, splats: 3, deaths: 2, aliveTicks: 5000 },
        { weaponId: 'charger', engineStatsTurf: 720, splats: 3, deaths: 2, aliveTicks: 5000 },
      ],
      team1Bots: [
        { weaponId: 'shooter', engineStatsTurf: 1000, splats: 3, deaths: 2, aliveTicks: 5000 },
        { weaponId: 's3-brush-normal', engineStatsTurf: 770, splats: 3, deaths: 2, aliveTicks: 5000 },
      ],
    }));
  }
  // Inject a poisoned diagnostic-only single-match (flip=0 only) block with huge death/survival/shooter collapse in cand
  const poisonBase = makeMatch({
    taskId: 'diag_single_0',
    blockId: 'diag_single_0',
    mode: 'zones',
    stageId: 'tidewater',
    seed: 99999,
    durationSec: 90,
    flip: 0,
    teamOwnedCells: [4000, 4000],
    team0Bots: [
      { weaponId: 'shooter', engineStatsTurf: 1000, splats: 3, deaths: 2, aliveTicks: 5000 },
      { weaponId: 'charger', engineStatsTurf: 600, splats: 3, deaths: 2, aliveTicks: 5000 },
    ],
    team1Bots: [
      { weaponId: 'shooter', engineStatsTurf: 1000, splats: 3, deaths: 2, aliveTicks: 5000 },
      { weaponId: 's3-brush-normal', engineStatsTurf: 650, splats: 3, deaths: 2, aliveTicks: 5000 },
    ],
  });
  const poisonCand = makeMatch({
    taskId: 'diag_single_0',
    blockId: 'diag_single_0',
    mode: 'zones',
    stageId: 'tidewater',
    seed: 99999,
    durationSec: 90,
    flip: 0,
    teamOwnedCells: [4000, 4000],
    team0Bots: [
      { weaponId: 'shooter', engineStatsTurf: 100, splats: 0, deaths: 200, aliveTicks: 100 },
      { weaponId: 'charger', engineStatsTurf: 50, splats: 0, deaths: 200, aliveTicks: 100 },
    ],
    team1Bots: [
      { weaponId: 'shooter', engineStatsTurf: 100, splats: 0, deaths: 200, aliveTicks: 100 },
      { weaponId: 's3-brush-normal', engineStatsTurf: 50, splats: 0, deaths: 200, aliveTicks: 100 },
    ],
  });
  const baseRec = {
    schema: 1,
    meta: { freshEnginePerMatch: true, cohort: 'ranked', scheduleVersion: 2, split: 'holdout', seedNamespace: 'holdout-hd-1', gitSha: 'base-hd', gitDirty: false, harnessBundleSha256: 'bundle-v2-aaa' },
    matches: [...baseMatches, poisonBase],
  };
  const candRec = {
    schema: 1,
    meta: { freshEnginePerMatch: true, cohort: 'ranked', scheduleVersion: 2, split: 'holdout', seedNamespace: 'holdout-hd-1', gitSha: 'cand-hd', gitDirty: false, harnessBundleSha256: 'bundle-v2-aaa' },
    matches: [...candMatches, poisonCand],
  };
  const validZonesAbba = makeValidAbbaPayload({
    baseSha: 'base-hd',
    candSha: 'cand-hd',
    deltaCpuAuxPct: 0.4,
    cohort: 'ranked',
    modes: ['zones'],
    scheduleVersion: 2,
    harnessBundleSha256: 'bundle-v2-aaa',
  });
  const validZonesH2H = makeValidRevisionWinRateReceipt({
    baseSha: 'base-hd',
    candSha: 'cand-hd',
    modes: ['zones'],
    seedNamespace: 'h2h-hd-zones-1',
    cohort: 'ranked',
    pairsPerMode: 16,
    candWinAt: () => true,
  });
  const cmpClean = runCompare(baseRec, candRec, {
    iterations: 100,
    seed: 123,
    abbaCpu: validZonesAbba,
    revisionVsRevisionWinRate: validZonesH2H,
  });
  assert.equal(cmpClean.bootstrap.diagnosticOnlyBlockCount, 1);
  assert.equal(cmpClean.verdict, 'improved', 'Diagnostic-only single match must not poison verdict');
  assert.equal(cmpClean.admission.passed, true, 'Diagnostic-only single match must not fail admission gates');
  assert.equal(cmpClean.denominatorAudit.gateDenominatorShifted, false);
  assert.deepEqual(cmpClean.admission.failedGates, []);
  const multiClean = runMultiAblation({
    base: baseRec,
    singles: [{ id: 'clean-with-diag', receipt: candRec, abbaCpu: validZonesAbba, revisionVsRevisionWinRate: validZonesH2H }],
    iterations: 100,
    seed: 123,
  });
  assert.equal(multiClean.singles[0].admissionPassed, true);
  assert.equal(multiClean.singles[0].adoptDecision, 'adopt_candidate', 'Diagnostic-only single match must not cause reject_denominator_shift in runMultiAblation');

  // 2. ABBA with out-of-scope modes (4-mode ABBA passed to zones-only comparison) must fail closed
  const extraModesAbba = makeValidAbbaPayload({
    baseSha: 'base-hd',
    candSha: 'cand-hd',
    deltaCpuAuxPct: -1.0,
    cohort: 'ranked',
    modes: ['zones', 'tower', 'rainmaker', 'clams'],
    scheduleVersion: 2,
    harnessBundleSha256: 'bundle-v2-aaa',
  });
  const cmpExtraAbba = runCompare(baseRec, candRec, {
    iterations: 100,
    seed: 123,
    abbaCpu: extraModesAbba,
    revisionVsRevisionWinRate: validZonesH2H,
  });
  assert.equal(cmpExtraAbba.abbaAudit.valid, false);
  assert.ok(cmpExtraAbba.abbaAudit.errors.some((e) => e.startsWith('extra_mode_in_abba:')));
  assert.ok(cmpExtraAbba.admission.unmeasuredGates.includes('independentAbbaCpu'));

  // 3. ABBA with v1 scheduleVersion or mismatched harnessBundleSha256 must fail closed
  const v1Abba = makeValidAbbaPayload({
    baseSha: 'base-hd',
    candSha: 'cand-hd',
    deltaCpuAuxPct: 0.1,
    cohort: 'ranked',
    modes: ['zones'],
    scheduleVersion: 1,
    harnessBundleSha256: 'bundle-v2-aaa',
  });
  const cmpV1Abba = runCompare(baseRec, candRec, {
    iterations: 100,
    seed: 123,
    abbaCpu: v1Abba,
    revisionVsRevisionWinRate: validZonesH2H,
  });
  assert.equal(cmpV1Abba.abbaAudit.valid, false);
  assert.ok(cmpV1Abba.abbaAudit.errors.some((e) => e.startsWith('schedule_version_mismatch:')));

  const wrongBundleAbba = makeValidAbbaPayload({
    baseSha: 'base-hd',
    candSha: 'cand-hd',
    deltaCpuAuxPct: 0.1,
    cohort: 'ranked',
    modes: ['zones'],
    scheduleVersion: 2,
    harnessBundleSha256: 'bundle-v1-stale',
  });
  const cmpWrongBundle = runCompare(baseRec, candRec, {
    iterations: 100,
    seed: 123,
    abbaCpu: wrongBundleAbba,
    revisionVsRevisionWinRate: validZonesH2H,
  });
  assert.equal(cmpWrongBundle.abbaAudit.valid, false);
  assert.ok(cmpWrongBundle.abbaAudit.errors.some((e) => e.startsWith('harness_bundle_sha_mismatch:')));

  // 4. H2H receipt with candTeam omitted and conflicting baseTeam vs teamRevisions must fail closed
  const conflictH2H = structuredClone(validZonesH2H);
  delete conflictH2H.matches[0].candTeam;
  conflictH2H.matches[0].baseTeam = 0;
  conflictH2H.matches[0].teamRevisions = ['cand', 'base'];
  const conflictAudit = validateAndComputeRevisionWinRate(conflictH2H, {
    baseReceipt: { sha: 'base-hd' },
    candReceipt: { sha: 'cand-hd' },
    baseCohort: 'ranked',
    baseModes: ['zones'],
    candModes: ['zones'],
    baseSeedNamespace: 'holdout-hd-1',
    candSeedNamespace: 'holdout-hd-1',
    thresholdMinDelta: -0.02,
    minPairsPerMode: 16,
  });
  assert.equal(conflictAudit.valid, false);
  assert.ok(conflictAudit.errors.some((e) => e.includes('baseTeam_candTeam_conflict')));

  // 5. weak17 runAblation with targetWeaponIds omitted must exclude shooter from 4-way winRate interaction
  const mkWeak17 = (deltaW, shooterWin) => {
    const ms = [];
    for (let p = 0; p < 4; p++) {
      ms.push(...makeFlippedPair({
        blockId: `w17_b${p}`,
        mode: 'turf',
        stageId: 'tidewater',
        seed: 95000 + p,
        durationSec: 90,
        teamOwnedCells: shooterWin ? [4500, 3500] : [3500, 4500],
        team0Bots: [
          { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 5000 },
          { weaponId: 'charger', engineStatsTurf: 500 + deltaW, splats: 2, deaths: 2, aliveTicks: 5000 },
        ],
        team1Bots: [
          { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 5000 },
          { weaponId: 's3-brush-normal', engineStatsTurf: 600 + deltaW, splats: 2, deaths: 2, aliveTicks: 5000 },
        ],
      }));
    }
    return { schema: 1, meta: { freshEnginePerMatch: true, cohort: 'weak17', split: 'dev', seedNamespace: 'dev' }, matches: ms };
  };
  const ablW17 = runAblation(mkWeak17(0, true), mkWeak17(50, true), mkWeak17(50, true), mkWeak17(100, false), { iterations: 50 });
  assert.ok(!ablW17.perWeaponInteraction.some((r) => r.weaponId === 'shooter'), 'shooter must not leak into weak17 2x2 ablation');
  assert.ok(!ablW17.negativeInteractions.some((r) => r.weaponId === 'shooter'));
  assert.ok(!ablW17.negativeCombined.some((r) => r.weaponId === 'shooter'));

  // 6. iterations=1 must NEVER mark negative interference statistically significant
  const mkArm = (delta) => ({
    schema: 1,
    meta: { freshEnginePerMatch: true, cohort: 'ranked', scheduleVersion: 2, split: 'dev', seedNamespace: 'dev' },
    matches: [0, 1, 2, 3].flatMap((p) => makeFlippedPair({
      blockId: `iter1_${p}`,
      mode: 'zones',
      stageId: 'tidewater',
      seed: 96000 + p,
      durationSec: 90,
      teamOwnedCells: [4000, 4000],
      ranked: { winner: 0, counts: [40, 80], penalties: [0, 0] },
      team0Bots: [
        { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 5000 },
        { weaponId: 'charger', engineStatsTurf: 500 + delta, splats: 2, deaths: 2, aliveTicks: 5000 },
      ],
      team1Bots: [
        { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 5000 },
        { weaponId: 's3-brush-normal', engineStatsTurf: 600 + delta, splats: 2, deaths: 2, aliveTicks: 5000 },
      ],
    })),
  });
  const multiIter1 = runMultiAblation({
    base: mkArm(0),
    singles: [
      { id: 'A', receipt: mkArm(80) },
      { id: 'B', receipt: mkArm(80) },
    ],
    composite: { id: 'AB', receipt: mkArm(10) },
    iterations: 1,
    seed: 7,
  });
  assert.equal(multiIter1.interaction.ci95Low, null);
  assert.equal(multiIter1.interaction.ci95High, null);
  assert.equal(multiIter1.interaction.significantNegativeInterference, false);
  assert.equal(multiIter1.interaction.negativeInterference, false);
});

test('PR#2096 HeyDeer follow-up: _traceDelayedOwnership weights enemy vs neutral area by per-face cell area (cu*cv)', () => {
  class MockPaintBase {
    constructor() {
      this.grid = new Uint8Array(2);
      this.dead = new Uint8Array(2);
      this.counts = [0, 1];
      // cell 0 on smallFace (0.2*0.2 = 0.04) is enemy (team1 => value 2)
      // cell 1 on bigFace (0.6*0.6 = 0.36) is neutral (0)
      this.grid[0] = 2;
      this.grid[1] = 0;
    }
    _finishSplatOwnership(g) {
      // Team 0 claims both cells: 0.04 enemy + 0.36 neutral = 0.40 total
      this.grid[0] = 1;
      this.grid[1] = 1;
      this.counts[0] = 2;
      this.counts[1] = 0;
      return 0.40;
    }
  }
  const TracedPaint = createTracingPaintClass(MockPaintBase);
  const paint = new TracedPaint();
  const recorded = [];
  paint._tracer = {
    onSplatCellStats(owner, stats) {
      recorded.push({ owner, ...stats });
    },
  };
  const smallFace = { turf: true, grid: 0, nu: 1, nv: 1, cu: 0.2, cv: 0.2 };
  const bigFace = { turf: true, grid: 1, nu: 1, nv: 1, cu: 0.6, cv: 0.6 };
  const g = {
    team: 0,
    paintOwner: { id: 'bot0' },
    entryStride: 7,
    entries: [
      smallFace, 0, 0, 0, 0, 0, 0,
      bigFace, 0, 0, 0, 0, 0, 0,
    ],
  };
  const claimed = paint._finishSplatOwnership(g);
  assert.equal(claimed, 0.40);
  assert.equal(recorded.length, 1);
  assert.ok(Math.abs(recorded[0].enemyClaimed - 0.04) < 1e-9, `expected enemyClaimed=0.04, got ${recorded[0].enemyClaimed}`);
  assert.ok(Math.abs(recorded[0].neutralClaimed - 0.36) < 1e-9, `expected neutralClaimed=0.36, got ${recorded[0].neutralClaimed}`);
});

test('ext10 4869992776: cell gate evidence requires both flips with finite cells in both arms', () => {
  const bots = () => [
    { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 4800 },
    { weaponId: 'charger', engineStatsTurf: 500, splats: 1, deaths: 1, aliveTicks: 4800 },
  ];
  const mkBlock = (bid, cellsByFlip) => [0, 1].map((flip) => {
    const m = makeMatch({
      taskId: `${bid}_f${flip}`, blockId: bid, mode: 'turf', stageId: 'tidewater',
      seed: 777, durationSec: 90, flip,
      team0Bots: bots(), team1Bots: bots(),
      teamOwnedCells: cellsByFlip[flip] ?? [0, 0],
    });
    if (cellsByFlip[flip] === null) delete m.teamOwnedCells;
    return m;
  });
  const arm = (n, candMissingFlip0From = Infinity) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      const complete = { 0: [60, 40], 1: [180, 120] }; // flip totals 100 and 300
      const cells = i >= candMissingFlip0From ? { 0: null, 1: [180, 120] } : complete;
      out.push(...mkBlock(`cells_blk_${i}`, cells));
    }
    return out;
  };
  const unmeasured = { mean: null, ciLow: null, ciHigh: null };

  // Every candidate block loses flip-0 cells: comparing cand flip-1-only mean
  // (300) against base both-flip mean (200) would fabricate a +100 gain.
  const allMissing = clusterPairedBootstrap(arm(8), arm(8, 0), { iterations: 200, seed: 5 });
  assert.deepEqual(
    { mean: allMissing.cohort.deltaTeamOwnedCells.mean, ciLow: allMissing.cohort.deltaTeamOwnedCells.ciLow, ciHigh: allMissing.cohort.deltaTeamOwnedCells.ciHigh },
    unmeasured,
    'incomplete flip coverage must be unmeasured, not a fabricated gain',
  );

  // One incomplete block out of eight still makes the gate evidence incomplete.
  const oneMissing = clusterPairedBootstrap(arm(8), arm(8, 7), { iterations: 200, seed: 5 });
  assert.equal(oneMissing.cohort.deltaTeamOwnedCells.ciLow, null, 'partial coverage must be unmeasured');

  // Control: complete coverage in both arms still measures (identical arms -> 0).
  const complete = clusterPairedBootstrap(arm(8), arm(8), { iterations: 200, seed: 5 });
  assert.equal(complete.cohort.deltaTeamOwnedCells.mean, 0);
  assert.equal(complete.cohort.deltaTeamOwnedCells.ciLow, 0);
});

function mkExt10Ranked({
  deltaTurf = 0, deltaCells = 0, formalModes = ['zones', 'tower', 'rainmaker', 'clams'],
  formalPairs = 16, diagnosticModes = [], metaExtra = {}, sha = 'base-sha-001', stripAlive = false,
} = {}) {
  const stages = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];
  const out = [];
  let idx = 0;
  for (const mode of formalModes) {
    for (let p = 0; p < formalPairs; p++) {
      out.push(...makeFlippedPair({
        blockId: `x10_${mode}_${p}`, mode, stageId: stages[p % 5], seed: 40000 + idx,
        durationSec: 90,
        teamOwnedCells: [4000 + deltaCells, 4000 + deltaCells],
        ranked: { winner: 0, counts: [40, 80], penalties: [0, 0] },
        team0Bots: [
          { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 4800 },
          { weaponId: 'charger', engineStatsTurf: 500 + deltaTurf, splats: 2, deaths: 2, aliveTicks: 4800 },
        ],
        team1Bots: [
          { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 4800 },
          { weaponId: 's3-brush-normal', engineStatsTurf: 600 + deltaTurf, splats: 2, deaths: 2, aliveTicks: 4800 },
        ],
      }));
      idx++;
    }
  }
  for (const mode of diagnosticModes) {
    for (let p = 0; p < 4; p++) {
      out.push(makeMatch({
        taskId: `x10_diag_${mode}_${p}_f0`, blockId: `x10_diag_${mode}_${p}`, mode,
        stageId: stages[p % 5], seed: 41000 + p, durationSec: 90, flip: 0,
        team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2, aliveTicks: 4800 }],
        team1Bots: [{ weaponId: 's3-brush-normal', engineStatsTurf: 600, splats: 2, deaths: 2, aliveTicks: 4800 }],
      }));
    }
  }
  if (stripAlive) {
    for (const m of out) for (const a of m.actors) delete a.aliveTicks;
  }
  return {
    schema: 1,
    meta: { freshEnginePerMatch: true, cohort: 'ranked', scheduleVersion: 2, gitSha: sha, gitDirty: false, ...metaExtra },
    matches: out,
  };
}

test('ext10 4869992747: sweep floor counts compared modes with zero formal pairs', () => {
  const holdoutMeta = { split: 'holdout', seedNamespace: 'holdout-20261210' };
  const base = mkExt10Ranked({ formalModes: ['zones'], diagnosticModes: ['tower'], metaExtra: holdoutMeta });
  const cand = mkExt10Ranked({ deltaTurf: 80, deltaCells: 200, formalModes: ['zones'], diagnosticModes: ['tower'], metaExtra: holdoutMeta, sha: 'cand-sha-002' });
  const validAbba = makeValidAbbaPayload({
    baseSha: 'base-sha-001', candSha: 'cand-sha-002', deltaCpuAuxPct: 0.5, deltaPct: 0.5,
    cohort: 'ranked', modes: ['tower', 'zones'],
  });
  const validWin = makeValidRevisionWinRateReceipt({
    baseSha: 'base-sha-001', candSha: 'cand-sha-002', modes: ['zones', 'tower'], pairsPerMode: 16,
    seedNamespace: 'holdout-direct-test', candWinAt: (_m, _p, flip) => flip === 0,
  });
  const report = runCompare(base, cand, { abbaCpu: validAbba, revisionVsRevisionWinRate: validWin, iterations: 200 });
  assert.equal(report.diagnosticVerdict, 'inconclusive', 'tower compared but 0 formal pairs must block conclusive verdict');
  assert.ok(String(report.inconclusiveReason).includes('tower=0<16'), `reason must name tower shortfall, got ${report.inconclusiveReason}`);
  assert.equal(report.admission.passed, false);
});

test('ext10 4869992757: survival gate is unmeasured when either aliveRate is unavailable', () => {
  const holdoutMeta = { split: 'holdout', seedNamespace: 'holdout-20261210' };
  const base = mkExt10Ranked({ metaExtra: holdoutMeta, stripAlive: true });
  const cand = mkExt10Ranked({ deltaTurf: 80, deltaCells: 200, metaExtra: holdoutMeta, sha: 'cand-sha-002', stripAlive: true });
  const validAbba = makeValidAbbaPayload({
    baseSha: 'base-sha-001', candSha: 'cand-sha-002', deltaCpuAuxPct: 0.5, deltaPct: 0.5, cohort: 'ranked',
  });
  const validWin = makeValidRevisionWinRateReceipt({
    baseSha: 'base-sha-001', candSha: 'cand-sha-002', modes: ['zones', 'tower', 'rainmaker', 'clams'],
    pairsPerMode: 16, seedNamespace: 'holdout-direct-test', candWinAt: (_m, _p, flip) => flip === 0,
  });
  const report = runCompare(base, cand, { abbaCpu: validAbba, revisionVsRevisionWinRate: validWin, iterations: 200 });
  assert.ok(report.admission.unmeasuredGates.includes('survivalRate'), `survivalRate must be unmeasured, got ${JSON.stringify(report.admission)}`);
  assert.equal(report.admission.passed, false, 'admission must not pass without survival evidence');
});

test('ext10 4869992740: holdout eligibility requires verified clean sweep receipts', () => {
  const holdoutMeta = { split: 'holdout', seedNamespace: 'holdout-20261210' };
  const base = mkExt10Ranked({ metaExtra: holdoutMeta });
  const dirtyCand = mkExt10Ranked({
    deltaTurf: 80, deltaCells: 200, sha: 'cand-sha-002',
    metaExtra: { ...holdoutMeta, gitDirty: true },
  });
  const validAbba = makeValidAbbaPayload({
    baseSha: 'base-sha-001', candSha: 'cand-sha-002', deltaCpuAuxPct: 0.5, deltaPct: 0.5, cohort: 'ranked',
  });
  const validWin = makeValidRevisionWinRateReceipt({
    baseSha: 'base-sha-001', candSha: 'cand-sha-002', modes: ['zones', 'tower', 'rainmaker', 'clams'],
    pairsPerMode: 16, seedNamespace: 'holdout-direct-test', candWinAt: (_m, _p, flip) => flip === 0,
  });
  const dirtyReport = runCompare(base, dirtyCand, { abbaCpu: validAbba, revisionVsRevisionWinRate: validWin, iterations: 200 });
  assert.equal(dirtyReport.splitAudit.holdoutEligible, false, 'dirty candidate sweep must not be holdout-eligible');
  assert.ok(dirtyReport.admission.unmeasuredGates.includes('holdoutSplit'));
  assert.equal(dirtyReport.admission.passed, false, 'dirty sweep paint gain must not contribute to admission');

  const cleanCand = mkExt10Ranked({ deltaTurf: 80, deltaCells: 200, sha: 'cand-sha-002', metaExtra: holdoutMeta });
  const cleanReport = runCompare(base, cleanCand, { abbaCpu: validAbba, revisionVsRevisionWinRate: validWin, iterations: 200 });
  assert.equal(cleanReport.splitAudit.holdoutEligible, true, 'clean holdout sweeps remain eligible');
});

test('ext10 4869992734: ABBA admission recomputes the CPU delta from raw leg matches', () => {
  const holdoutMeta = { split: 'holdout', seedNamespace: 'holdout-20261210' };
  const base = mkExt10Ranked({ metaExtra: holdoutMeta });
  const cand = mkExt10Ranked({ deltaTurf: 80, deltaCells: 200, metaExtra: holdoutMeta, sha: 'cand-sha-002' });
  const validWin = makeValidRevisionWinRateReceipt({
    baseSha: 'base-sha-001', candSha: 'cand-sha-002', modes: ['zones', 'tower', 'rainmaker', 'clams'],
    pairsPerMode: 16, seedNamespace: 'holdout-direct-test', candWinAt: (_m, _p, flip) => flip === 0,
  });

  // Summary claims +0.5% (passing) but raw B-leg matches show +6% cpuAux.
  const staleSummary = makeValidAbbaPayload({
    baseSha: 'base-sha-001', candSha: 'cand-sha-002', deltaCpuAuxPct: 0.5, deltaPct: 0.5, cohort: 'ranked',
  });
  for (const leg of staleSummary.abba.legs) {
    if (leg.side === 'B') for (const m of leg.matches) m.cpuAuxMsPerTick = 1.06;
  }
  const report = runCompare(base, cand, { abbaCpu: staleSummary, revisionVsRevisionWinRate: validWin, iterations: 200 });
  assert.equal(report.abbaAudit.valid, true);
  assert.ok(Math.abs(report.abbaAudit.recomputedCpuAuxDeltaPct - 6) < 0.01,
    `recomputed delta must come from raw legs, got ${report.abbaAudit.recomputedCpuAuxDeltaPct}`);
  assert.equal(report.abbaAudit.passed, false, 'stale summary must not pass the gate');
  assert.ok(report.admission.failedGates.includes('independentAbbaCpu'));

  // No raw leg match evidence -> unmeasured, never passed on the summary alone.
  const bare = makeValidAbbaPayload({
    baseSha: 'base-sha-001', candSha: 'cand-sha-002', deltaCpuAuxPct: 0.5, deltaPct: 0.5, cohort: 'ranked',
  });
  for (const leg of bare.abba.legs) delete leg.matches;
  const bareReport = runCompare(base, cand, { abbaCpu: bare, revisionVsRevisionWinRate: validWin, iterations: 200 });
  assert.equal(bareReport.abbaAudit.valid, false);
  assert.ok(bareReport.abbaAudit.errors.includes('missing_raw_leg_match_evidence'));
  assert.ok(bareReport.admission.unmeasuredGates.includes('independentAbbaCpu'));
});

test('2102: null or absent CPU samples cannot pass the ABBA gate', () => {
  const metaExtra = { split: 'holdout', seedNamespace: 'holdout-20261210' };
  const base = mkExt10Ranked({ metaExtra });
  const cand = mkExt10Ranked({ metaExtra, sha: 'cand-sha-002', deltaTurf: 80, deltaCells: 200 });
  for (const missing of [null, undefined, '0', 0, -1]) {
    const receipt = makeValidAbbaPayload({
      baseSha: 'base-sha-001', candSha: 'cand-sha-002', deltaCpuAuxPct: 0.5, deltaPct: 0.5, cohort: 'ranked',
    });
    for (const leg of receipt.abba.legs) {
      if (leg.side === 'B') for (const m of leg.matches) m.cpuAuxMsPerTick = missing;
    }
    const report = runCompare(base, cand, { abbaCpu: receipt, iterations: 50 });
    assert.equal(report.abbaAudit.valid, false);
    assert.equal(report.abbaAudit.recomputedCpuAuxDeltaPct, null);
    assert.ok(report.admission.unmeasuredGates.includes('independentAbbaCpu'));
  }
});

test('2102: a single missing targeted survival sample makes the gate unmeasured', () => {
  const metaExtra = { split: 'holdout', seedNamespace: 'holdout-20261210' };
  const base = mkExt10Ranked({ metaExtra });
  const cand = mkExt10Ranked({ metaExtra, sha: 'cand-sha-002', deltaTurf: 80, deltaCells: 200 });
  const complete = runCompare(base, cand, { iterations: 50 });
  assert.ok(!complete.admission.unmeasuredGates.includes('survivalRate'), 'complete normalized receipts must measure survival');
  const targeted = cand.matches[0].actors.find(a => a.weaponId === 'charger');
  assert.ok(targeted, 'fixture must contain a targeted weapon');
  delete targeted.aliveTicks;
  delete targeted.aliveSec;
  const report = runCompare(base, cand, { iterations: 50 });
  assert.ok(report.admission.unmeasuredGates.includes('survivalRate'));
  assert.equal(report.admission.passed, false);
});

test('historical or partially isolated receipts cannot authorize admission',()=>{
  const metaExtra = { split: 'holdout', seedNamespace: 'holdout-20261210' };
  const base = mkExt10Ranked({ metaExtra });
  const cand = mkExt10Ranked({ metaExtra, sha:'cand-sha-002', deltaTurf:80, deltaCells:200 });
  const cpu = makeValidAbbaPayload({baseSha:'base-sha-001',candSha:'cand-sha-002'});
  assert.ok(!runCompare(base,cand,{abbaCpu:cpu,iterations:50}).admission.unmeasuredGates.includes('matchIsolation'));
  delete cand.meta.freshEnginePerMatch;
  assert.ok(runCompare(base,cand,{abbaCpu:cpu,iterations:50}).admission.unmeasuredGates.includes('matchIsolation'));
  cand.meta.freshEnginePerMatch=true;
  delete cand.matches[0].freshEnginePerMatch;
  assert.ok(runCompare(base,cand,{abbaCpu:cpu,iterations:50}).admission.unmeasuredGates.includes('matchIsolation'));
  cand.matches[0].freshEnginePerMatch=true;
  delete cpu.abba.legs[0].matches[0].freshEnginePerMatch;
  assert.ok(runCompare(base,cand,{abbaCpu:cpu,iterations:50}).admission.unmeasuredGates.includes('independentAbbaCpu'));
});
