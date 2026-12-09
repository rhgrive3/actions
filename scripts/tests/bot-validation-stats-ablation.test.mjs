import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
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

function makeSyntheticReceipt(label, matches) {
  return {
    schema: 1,
    meta: { cohort: label, gitSha: `sha-${label}` },
    matches,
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
  const fewMatches = [0, 1, 2, 3].map((i) => makeMatch({
    taskId: `p_${i}`,
    stageId: 'scorch',
    seed: 10 + i,
    team0Bots: [{ weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 1 }],
    team1Bots: [{ weaponId: 'charger', engineStatsTurf: 500, splats: 1, deaths: 1 }],
  }));
  const fewCand = [0, 1, 2, 3].map((i) => makeMatch({
    taskId: `p_${i}`,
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
    stages.map((stageId, i) => makeMatch({
      taskId: `ab_${i}`,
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
    const mkMatches = (turfCharger) => stages.map((st, i) => makeMatch({
      taskId: `cli_${i}`,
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
  const m = (id, winner) => ({...makeMatch({taskId:id,stageId:'cargo',seed:1,team0Bots:[{weaponId:'charger',engineStatsTurf:600}],team1Bots:[{weaponId:'shooter',engineStatsTurf:1000}]}),mode:'tower',ranked:{winner}});
  const b=[m('b1',0),m('b2',null)],c=[m('b1',null),m('b2',1)];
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
  const m=(id,turf)=>makeMatch({taskId:id,stageId:'cargo',seed:1,team0Bots:[{weaponId:'charger',engineStatsTurf:turf}],team1Bots:[{weaponId:'shooter',engineStatsTurf:1000}]});
  const base=makeSyntheticReceipt('base',[m('b1',600)]);
  const a=makeSyntheticReceipt('a',[m('b2',600)]);
  const ab=makeSyntheticReceipt('ab',[m('b1',300)]);
  const r=runAblation(base,a,base,ab,{iterations:10});
  assert.equal(r.interactionAvailable,false);
  assert.equal(r.combinedAvailable,true);
  assert.ok(r.negativeCombined.some(w=>w.weaponId==='charger'));
});

test('one common completed ranked block is insufficient for a win-rate confidence interval', async () => {
  const {clusterPairedBootstrap}=await import('../benchmarks/lib/bot-validation-stats.mjs');
  const m=(i,winner,turf)=>({...makeMatch({taskId:'b'+i,stageId:'cargo',seed:i,team0Bots:[{weaponId:'charger',engineStatsTurf:turf}],team1Bots:[{weaponId:'shooter',engineStatsTurf:1000}]}),mode:'tower',ranked:{winner}});
  const b=Array.from({length:20},(_,i)=>m(i,i===0?0:null,600));
  const c=Array.from({length:20},(_,i)=>m(i,i===0?1:null,700));
  const w=clusterPairedBootstrap(b,c,{iterations:100}).byWeapon.charger;
  assert.equal(w.deltaWinRate.mean,-1);
  assert.equal(w.deltaWinRate.ciLow,null);
  assert.equal(w.deltaWinRate.ciHigh,null);
  assert.deepEqual(w.winSampleAdequacy,{blockCount:1,inconclusive:true});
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
        for (const flip of [0, 1]) {
          out.push(makeMatch({
            taskId: `r_${mode}_${idx}_f${flip}`,
            blockId: `r_${mode}_${idx}`,
            mode,
            stageId: stage,
            seed: 5000 + idx,
            flip,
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
        }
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
  const mk = (shooterTurf, chargerTurf) => Array.from({ length: 18 }, (_, i) => [0, 1].map((flip) => makeMatch({
    taskId: `v_${i}_f${flip}`,
    blockId: `v_${i}`,
    stageId: ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'][i % 5],
    seed: 9000 + i,
    flip,
    durationSec: 90,
    team0Bots: [
      { weaponId: 'shooter', engineStatsTurf: shooterTurf, splats: 2, deaths: 2 },
      { weaponId: 'charger', engineStatsTurf: chargerTurf, splats: 2, deaths: 2 },
    ],
    team1Bots: [
      { weaponId: 'shooter', engineStatsTurf: shooterTurf, splats: 2, deaths: 2 },
      { weaponId: 's3-brush-mini', engineStatsTurf: chargerTurf, splats: 2, deaths: 2 },
    ],
  }))).flat();

  const reg = runCompare(makeSyntheticReceipt('base', mk(1000, 600)), makeSyntheticReceipt('cand', mk(940, 450)), { seed: 11, iterations: 200 });
  assert.equal(reg.diagnosticVerdict, 'regressed');
  assert.equal(reg.verdict, 'regressed');

  const zeroBoot = clusterPairedBootstrap(mk(1000, 600), mk(1000, 700), { iterations: 0 });
  assert.equal(zeroBoot.cohort.deltaTurf.ciLow, null);
  assert.equal(zeroBoot.cohort.deltaTurf.significantPositive, false);
});

test('runMultiAblation computes N-way interaction and rejects zero-gain PRs', () => {
  const mk = (chargerTurf) => Array.from({ length: 18 }, (_, i) => [0, 1].map((flip) => makeMatch({
    taskId: `m_${i}_f${flip}`,
    blockId: `m_${i}`,
    stageId: ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'][i % 5],
    seed: 12000 + i,
    flip,
    durationSec: 90,
    team0Bots: [
      { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2 },
      { weaponId: 'charger', engineStatsTurf: chargerTurf, splats: 2, deaths: 2 },
    ],
    team1Bots: [
      { weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2 },
      { weaponId: 's3-brush-mini', engineStatsTurf: chargerTurf, splats: 2, deaths: 2 },
    ],
  }))).flat();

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
    for (const flip of [false, true]) {
      baseMatches.push({
        id: `${bid}-${flip ? 'b' : 'a'}`,
        blockId: bid,
        mode: 'zones',
        stage: stages[i],
        seed: 1000 + i,
        flip,
        durationSec: 90,
        teamOwnedCells: [4000, 4000],
        ranked: { winner: 0, counts: [50, 80], penalties: [0, 0] },
        actors: [
          { team: 0, slot: 0, weaponId: 'shooter', engineStatsTurf: 500, splats: 2, deaths: 2 },
          { team: 1, slot: 0, weaponId: 's3-charger-normal', engineStatsTurf: 400, splats: 2, deaths: 2 },
        ],
      });
      candMatches.push({
        id: `${bid}-${flip ? 'b' : 'a'}`,
        blockId: bid,
        mode: 'zones',
        stage: stages[i],
        seed: 1000 + i,
        flip,
        durationSec: 90,
        teamOwnedCells: [4000 + deltas[i] * 10, 4000],
        ranked: { winner: 0, counts: [40, 80], penalties: [0, 0] },
        actors: [
          { team: 0, slot: 0, weaponId: 'shooter', engineStatsTurf: 500, splats: 2, deaths: 2 },
          { team: 1, slot: 0, weaponId: 's3-charger-normal', engineStatsTurf: 400 + deltas[i], splats: 2, deaths: 2 },
        ],
      });
    }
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
  const cmpCpu = runCompare(baseRec, baseRec, { iterations: 20, abbaCpu: { abba: { deltaPct: 12.5 } } });
  assert.ok(cmpCpu.admission.failedGates.includes('independentAbbaCpu'), 'Nested abbaCpu.abba.deltaPct must be evaluated');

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
  const mk = (bid, seed, extraWeapon, extraTurf) => ({
    id: `${bid}-0`, blockId: bid, mode: 'turf', stage: 'tidewater', seed, flip: false, durationSec: 90,
    teamOwnedCells: [4000, 4000],
    actors: [
      { team: 0, slot: 0, weaponId: 'shooter', engineStatsTurf: 500, splats: 2, deaths: 2 },
      { team: 1, slot: 0, weaponId: extraWeapon, engineStatsTurf: extraTurf, splats: 2, deaths: 2 },
    ],
  });
  const base = [mk('b0', 1, 'rare_w', 400), mk('b1', 2, 'common_w', 400), mk('b2', 3, 'common_w', 410), mk('b3', 4, 'common_w', 420)];
  const cand = [mk('b0', 1, 'rare_w', 350), mk('b1', 2, 'common_w', 400), mk('b2', 3, 'common_w', 410), mk('b3', 4, 'common_w', 420)];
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
      for (const flip of [false, true]) {
        base.push({
          id: `${bid}-${flip ? 'b' : 'a'}`, blockId: bid, mode: 'zones', stage: stages[i % 5], seed: 500 + i, flip, durationSec: 90,
          teamOwnedCells: [4000, 4000], ranked: { winner: 0, counts: [50, 80], penalties: [0, 0] },
          actors: [
            { team: 0, slot: 0, weaponId: 'shooter', engineStatsTurf: 1000, splats: 2, deaths: 2 },
            { team: 1, slot: 0, weaponId: 's3-charger-normal', engineStatsTurf: 600, splats: 2, deaths: 2 },
          ],
        });
        cand.push({
          id: `${bid}-${flip ? 'b' : 'a'}`, blockId: bid, mode: 'zones', stage: stages[i % 5], seed: 500 + i, flip, durationSec: 90,
          teamOwnedCells: [4000, 4000], ranked: { winner: 0, counts: [45, 80], penalties: [0, 0] },
          actors: [
            { team: 0, slot: 0, weaponId: 'shooter', engineStatsTurf: 1000 + shooterDelta, splats: 2, deaths: 2 },
            { team: 1, slot: 0, weaponId: 's3-charger-normal', engineStatsTurf: 600 + targetDelta, splats: 2, deaths: 2 },
          ],
        });
      }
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
