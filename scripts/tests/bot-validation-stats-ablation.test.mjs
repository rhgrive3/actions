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
} from '../benchmarks/bot-validation-ablation.mjs';
import { aggregateRunMetrics, clusterPairedBootstrap, computeAblationInteraction } from '../benchmarks/lib/bot-validation-stats.mjs';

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
    meta: { cohort: label, gitSha: `sha-${label}`, ...metaExtra },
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
  }));
  const byMode = {};
  for (const m of modes) {
    byMode[m] = { matchesPerSide: abbaRounds * 2, deltaPct, deltaCpuAuxPct };
  }
  return {
    schema: 1,
    meta: {
      mode: 'abba-cpu',
      cohort,
      split: 'dev',
      modes,
      durationSec: 15,
      workers,
      trace,
      smoke,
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
      meta: { cohort: 'ranked', scheduleVersion: 2, gitSha: deltaTurf === 0 ? 'base-sha-001' : 'cand-sha-002', ...metaExtra },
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
  // Synthetic evidence exercises the gate; it is not a product measurement.
  const validWin = {
    baseSha: 'base-sha-001', candSha: 'cand-sha-002',
    split: 'holdout', seedNamespace: 'holdout-direct-test', deltaWinRate: 0,
    byMode: Object.fromEntries(modes.map(mode => [mode, { pairedBlockCount: 16 }])),
  };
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
  const regressedWin = runCompare(baseHoldout, candHoldout, {
    abbaCpu: validAbba, revisionVsRevisionWinRate: { ...validWin, deltaWinRate: -0.03 }, iterations: 100,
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
    meta: { cohort: 'ranked', scheduleVersion: 2, split: 'holdout', seedNamespace: 'holdout-20261210', gitSha: sha },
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
      meta: { cohort: 'ranked', scheduleVersion: 2, split: 'holdout', seedNamespace: 'holdout-20261210', gitSha: sha },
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
      meta: {
        cohort: 'weak17',
        split: 'holdout',
        seedNamespace: 'holdout-weak17-test',
        pairing: 'symmetric',
        durationSec: 90,
        gitSha: sha,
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
