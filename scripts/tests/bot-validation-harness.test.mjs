import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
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
import { runBench, applyActorSoftPush, createSourceSnapshot, throwBenchmarkFailures } from '../benchmarks/bot-validation-harness.mjs';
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

test('PR#2096 Thread 6: buildRankedSchedule balanced rotation covers all 4 comps & all stages at 5 pairs/mode and 1 pair/mode', async () => {
  const { buildRankedSchedule, summarizeScheduleCoverage, RANKED_SCHEDULE_VERSION } = await import('../benchmarks/lib/bot-validation-cohorts.mjs');

  const sched5 = buildRankedSchedule({ pairsPerMode: 5 });
  assert.equal(sched5.every((t) => t.scheduleVersion === RANKED_SCHEDULE_VERSION), true);
  const cov5 = summarizeScheduleCoverage(sched5);
  assert.deepEqual(cov5.compIndices, [0, 1, 2, 3]);
  assert.deepEqual(cov5.missingComps, []);
  assert.equal(cov5.stages.length, 5);
  // Each mode at 5 pairs must cover all 5 stages and all 4 compositions
  for (const mode of ['zones', 'tower', 'rainmaker', 'clams']) {
    const modeTasks = sched5.filter((t) => t.mode === mode && t.flip === 0);
    assert.equal(new Set(modeTasks.map((t) => t.stage)).size, 5, `${mode} must cover all 5 stages`);
    assert.equal(new Set(modeTasks.map((t) => t.compIndex)).size, 4, `${mode} must cover all 4 comps`);
  }
  // Across all 4 modes x 5 pairs = 20 pairs: all 20 (stage, comp) pairs appear exactly once
  const pairKeys = sched5.filter((t) => t.flip === 0).map((t) => `${t.stage}:${t.compIndex}`);
  assert.equal(new Set(pairKeys).size, 20, 'all 20 (stage, comp) combinations must appear once across 4 modes x 5 pairs');

  // ABBA 1 pair/mode across 4 modes covers 4 distinct stages and all 4 comps
  const sched1 = buildRankedSchedule({ pairsPerMode: 1 });
  const cov1 = summarizeScheduleCoverage(sched1);
  assert.deepEqual(cov1.compIndices, [0, 1, 2, 3]);
  assert.equal(cov1.stages.length, 4);

  // GCD > 1 case: 4 stages x 4 comps at 16 pairs/mode covers all 16 (stage, comp) combinations
  const schedGcd = buildRankedSchedule({
    modes: ['zones'],
    stages: ['tidewater', 'kelpline', 'halyard', 'cargo'],
    pairsPerMode: 16,
  });
  const gcdKeys = schedGcd.filter((t) => t.flip === 0).map((t) => `${t.stage}:${t.compIndex}`);
  assert.equal(new Set(gcdKeys).size, 16);
});

test('PR#2096 Thread 17: parallel execution is bit-exact across isolated same-stage matches (workers=1 vs 2)', async () => {
  const { runBench } = await import('../benchmarks/bot-validation-harness.mjs');
  fs.mkdirSync('/tmp/inkwave-c', { recursive: true });
  const tmpDir = fs.mkdtempSync('/tmp/inkwave-c/reuse-det-');
  try {
    const baseOpts = {
      mode: 'sweep',
      cohort: 'ranked',
      split: 'dev',
      modes: ['zones'],
      stages: ['tidewater'],
      rankedPairs: 1,
      seconds: 1,
      zonesSeconds: 1,
      smoke: false,
      trace: false,
      repo: process.cwd(),
    };
    const r1 = await runBench({ ...baseOpts, workers: 1, outJson: path.join(tmpDir, 'w1.json'), outCsv: null });
    const r2 = await runBench({ ...baseOpts, workers: 2, outJson: path.join(tmpDir, 'w2.json'), outCsv: null });

    assert.equal(r1.matches.length, 2);
    assert.equal(r2.matches.length, 2);
    // Before the fresh-VM fix a single worker's second match reused its
    // predecessor's cached stage; this assertion fails on the old harness.
    for (const run of [r1,r2]) {
      assert.equal(run.meta.freshEnginePerMatch,true);
      assert.ok(run.matches.every(m=>m.freshEnginePerMatch===true && m.stageCold===true),
        'every sweep task must boot a new VM and stage');
    }
    assert.ok(r1.matches.every((m) => m.mode === 'zones' && m.stage === 'tidewater'));
    assert.deepEqual(r1.matches.map((m) => m.flip).sort(), [0, 1]);
    assert.equal(r1.meta.scheduleVersion, 2);
    assert.ok(r1.meta.coverage && r1.meta.coverage.modes.includes('zones'));

    const stripTiming = (ms) => ms.map((m) => ({
      id: m.id,
      blockId: m.blockId,
      mode: m.mode,
      stage: m.stage,
      seed: m.seed,
      flip: m.flip,
      ticksRun: m.ticksRun,
      teamOwnedCells: m.teamOwnedCells,
      winnerTeam: m.winnerTeam,
      ranked: m.ranked,
      actors: m.actors.map((a) => ({
        team: a.team,
        slot: a.slot,
        weaponId: a.weaponId,
        engineStatsTurf: a.engineStatsTurf,
        splats: a.splats,
        deaths: a.deaths,
        specials: a.specials,
        aliveTicks: a.aliveTicks,
        totalTicks: a.totalTicks,
      })),
    }));
    assert.deepEqual(stripTiming(r1.matches), stripTiming(r2.matches), '1-worker isolated matches must match 2 isolated workers');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PR#2096 Threads 7/8/15/16/19/20: runMatchCore and runMatchTraced match bit-for-bit (including final actor state) and record true per-tick P95', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = `
    import assert from 'node:assert/strict';
    import { bootEngine, runMatchCore, runMatchTraced } from './scripts/benchmarks/bot-validation-harness.mjs';
    const { f: fCore, stageCache: stageCacheCore } = await bootEngine(process.cwd());
    const { f: fTraced, stageCache: stageCacheTraced } = await bootEngine(process.cwd());
    const tasks = [
      {
        id: 'parity_turf',
        blockId: 'parity_turf',
        mode: 'turf',
        stage: 'tidewater',
        seed: 424242,
        flip: 0,
        durationSec: 5,
        team0: ['shooter', 'charger', 's3-roller-wide', 's3-brush-normal'],
        team1: ['shooter', 's3-charger-long', 's3-slosher-washtub', 's3-stringer-short'],
      },
      {
        id: 'parity_zones',
        blockId: 'parity_zones',
        mode: 'zones',
        stage: 'tidewater',
        seed: 424243,
        flip: 0,
        durationSec: 5,
        team0: ['shooter', 'charger', 's3-roller-wide', 's3-brush-normal'],
        team1: ['shooter', 's3-charger-long', 's3-slosher-washtub', 's3-stringer-short'],
      },
    ];
    const snapshotActors = (f) => f.G.actors.map((a) => ({
      nid: a.nid, x: a.pos.x, y: a.pos.y, z: a.pos.z, alive: a.alive, hp: a.hp, ink: a.ink,
    }));
    for (const task of tasks) {
      const coreRes = runMatchCore(fCore, stageCacheCore, task);
      const coreActorsState = snapshotActors(fCore);
      const tracedRes = await runMatchTraced(fTraced, stageCacheTraced, task);
      const tracedActorsState = snapshotActors(fTraced);
      assert.equal(coreRes.ticksRun, tracedRes.ticksRun, task.id + ' ticksRun mismatch');
      assert.deepEqual(coreRes.teamOwnedCells, tracedRes.teamOwnedCells, task.id + ' teamOwnedCells mismatch');
      assert.equal(coreRes.winnerTeam, tracedRes.winnerTeam, task.id + ' winnerTeam mismatch');
      assert.deepEqual(coreRes.ranked, tracedRes.ranked, task.id + ' ranked mismatch');
      assert.deepEqual(coreActorsState, tracedActorsState, task.id + ' final actor pos/hp/ink/alive mismatch');
      assert.ok(coreRes.tickMsMean > 0 && coreRes.tickMsMedian > 0 && coreRes.tickMsP95 >= coreRes.tickMsMedian);
      assert.ok(tracedRes.tickMsMean > 0 && tracedRes.tickMsMedian > 0 && tracedRes.tickMsP95 >= tracedRes.tickMsMedian);
      assert.ok(
        coreRes.tickMsP95 !== coreRes.tickMsMedian || coreRes.tickMsMedian !== coreRes.tickMsMean,
        task.id + ' tick quantiles must reflect real per-tick distribution',
      );
      const ev = tracedRes.trace.actors[0].events;
      assert.ok(Number.isInteger(ev.blindTargetPosReadTicks));
      assert.ok(Number.isInteger(ev.blindTargetElevationMismatchTicks));
      assert.equal(ev.blindTargetLeakTicks, ev.blindTargetPosReadTicks);
    }
  `;
  const r = spawnSync(process.execPath, ['--experimental-vm-modules', '--input-type=module', '-e', script], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

test('ext10 4869992760: applyActorSoftPush separates coincident actors (production parity)', () => {
  const PLAYER = { radius: 0.38 };
  const calls = [];
  const spy = (_physics, _player, actor, dx, dz) => calls.push({ actor, dx, dz });
  const mk = (x, y = 0, z = 0, extra = {}) => ({ pos: { x, y, z }, alive: true, ...extra });
  const push = (actors) => applyActorSoftPush({ actors, physics: {} }, PLAYER, spy);

  const a = mk(0); const b = mk(0);
  push([a, b]);
  assert.equal(calls.length, 2, 'coincident actors must both be pushed');
  const r = PLAYER.radius * 1.7;
  const pa = calls.find((c) => c.actor === a);
  const pb = calls.find((c) => c.actor === b);
  assert.ok(Math.abs(pa.dx - (-r * 0.5)) < 1e-9 && pa.dz === 0, `a pushed -X by half, got dx=${pa.dx} dz=${pa.dz}`);
  assert.ok(Math.abs(pb.dx - (r * 0.5)) < 1e-9 && pb.dz === 0, `b pushed +X by half, got dx=${pb.dx} dz=${pb.dz}`);

  calls.length = 0;
  const c = mk(0); const d = mk(0.00005);
  push([c, d]);
  assert.equal(calls.length, 2, 'sub-epsilon separation must still push');
  const pc = calls.find((x) => x.actor === c);
  const pd = calls.find((x) => x.actor === d);
  assert.ok(pc.dx < 0 && pc.dz === 0 && pd.dx > 0 && pd.dz === 0);

  calls.length = 0;
  const e = mk(0); const f2 = mk(0.3);
  push([e, f2]);
  assert.equal(calls.length, 2, 'ordinary separation unchanged');
  assert.ok(calls.find((x) => x.actor === f2).dx > 0);

  calls.length = 0;
  push([mk(0, 0), mk(0, 2)]);
  assert.equal(calls.length, 0, 'vertical separation still suppresses push');

  calls.length = 0;
  push([mk(0, 0, 0, { remote: true }), mk(0, 0, 0, { remote: true })]);
  assert.equal(calls.length, 0, 'both-remote pair still skipped');
});

test('2102: clean and dirty source snapshots are isolated from caller edits', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'inkwave-snapshot-test-'));
  const git = (...args) => {
    const result = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  let clean, dirty;
  try {
    git('init', '-q');
    const file = path.join(repo, 'game.mjs');
    fs.writeFileSync(file, 'export const speed = 1;\n');
    git('add', 'game.mjs');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
    const sha = git('rev-parse', 'HEAD');
    clean = createSourceSnapshot(repo);
    assert.equal(clean.identity.gitSha, sha);
    assert.equal(clean.identity.gitDirty, false);
    fs.writeFileSync(file, 'export const speed = 2;\n');
    fs.writeFileSync(path.join(repo, 'new.mjs'), 'export const extra = true;\n');
    dirty = createSourceSnapshot(repo);
    assert.equal(dirty.identity.gitDirty, true);
    assert.match(dirty.identity.snapshotSha256, /^[0-9a-f]{64}$/);
    fs.writeFileSync(file, 'export const speed = 1;\n');
    fs.unlinkSync(path.join(repo, 'new.mjs'));
    assert.equal(fs.readFileSync(path.join(clean.repo, 'game.mjs'), 'utf8'), 'export const speed = 1;\n');
    assert.equal(fs.readFileSync(path.join(dirty.repo, 'game.mjs'), 'utf8'), 'export const speed = 2;\n');
    assert.ok(fs.existsSync(path.join(dirty.repo, 'new.mjs')));
  } finally {
    if (clean) clean.cleanup();
    if (dirty) dirty.cleanup();
    fs.rmSync(repo, { recursive: true, force: true });
  }
  assert.ok(!fs.existsSync(clean.repo));
  assert.ok(!fs.existsSync(dirty.repo));
});

test('clean benchmark snapshot skips network-dependent LFS smudging', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'inkwave-lfs-snapshot-'));
  let snapshot;
  const git = (...args) => {
    const result = spawnSync('git',['-C',tmp,...args],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
  };
  try {
    git('init','-q'); git('config','user.email','test@example.invalid'); git('config','user.name','fixture');
    fs.writeFileSync(path.join(tmp,'.gitattributes'),'asset.bin filter=lfs\n');
    fs.writeFileSync(path.join(tmp,'asset.bin'),'pointer-data\n');
    git('config','filter.lfs.clean','cat');
    git('config','filter.lfs.smudge','test "$GIT_LFS_SKIP_SMUDGE" = 1 && cat');
    git('config','filter.lfs.required','true');
    git('add','.'); git('commit','-qm','fixture');
    snapshot=createSourceSnapshot(tmp);
    assert.equal(fs.readFileSync(path.join(snapshot.repo,'asset.bin'),'utf8'),'pointer-data\n');
    assert.equal(snapshot.identity.gitDirty,false);
  } finally {
    try { snapshot?.cleanup(); } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
  }
});

test('clean benchmark snapshot fills requested native stages and their packs from the local LFS store', (t) => {
  if (spawnSync('git', ['lfs', 'version'], { stdio: 'ignore' }).status !== 0) { t.skip('git-lfs is not installed'); return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'inkwave-lfs-native-'));
  let snapshot, plain;
  const git = (...args) => {
    const result = spawnSync('git',['-C',tmp,...args],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
  };
  try {
    git('init','-q'); git('config','user.email','test@example.invalid'); git('config','user.name','fixture');
    git('lfs','install','--local');
    fs.writeFileSync(path.join(tmp,'.gitattributes'),'native-prebuilt/** filter=lfs diff=lfs merge=lfs -text\n');
    const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(tmp,rel)),{recursive:true}); fs.writeFileSync(path.join(tmp,rel),text); };
    const stage = JSON.stringify({ id: 'demo', manifest: { prebuiltTexturePacks: [{ file: 'packs/used.bin' }] } });
    write('native-prebuilt/demo/stage.json', stage);
    write('native-prebuilt/demo/chunk.bin', 'chunk');
    write('native-prebuilt/other/stage.json', '{"id":"other"}');
    write('native-prebuilt/packs/used.bin', 'used pack');
    write('native-prebuilt/packs/unused.bin', 'unused pack');
    git('add','.'); git('commit','-qm','fixture');
    snapshot = createSourceSnapshot(tmp, { nativeStages: ['demo'] });
    const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(read(snapshot.repo,'native-prebuilt/demo/stage.json'), stage);
    assert.equal(read(snapshot.repo,'native-prebuilt/demo/chunk.bin'), 'chunk');
    assert.equal(read(snapshot.repo,'native-prebuilt/packs/used.bin'), 'used pack');
    // Stages and packs that were not requested stay pointers.
    assert.match(read(snapshot.repo,'native-prebuilt/other/stage.json'), /^version https:\/\/git-lfs/);
    assert.match(read(snapshot.repo,'native-prebuilt/packs/unused.bin'), /^version https:\/\/git-lfs/);
    assert.equal(snapshot.identity.gitDirty,false);
    plain = createSourceSnapshot(tmp);
    assert.match(read(plain.repo,'native-prebuilt/demo/stage.json'), /^version https:\/\/git-lfs/);
  } finally {
    try { snapshot?.cleanup(); plain?.cleanup(); } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
  }
});

test('benchmark failures preserve primary error and all cleanup failures',()=>{
  const primary=new Error('worker failed'), cleanup=new Error('cleanup failed'), cleanup2=new Error('second cleanup failed');
  assert.throws(()=>throwBenchmarkFailures(true,primary,[]),e=>e===primary);
  assert.throws(()=>throwBenchmarkFailures(false,undefined,[cleanup]),e=>e===cleanup);
  assert.throws(()=>throwBenchmarkFailures(true,primary,[cleanup,cleanup2]),e=>e instanceof AggregateError
    && e.cause===primary && e.errors.length===3 && e.errors[0]===primary && e.errors[1]===cleanup && e.errors[2]===cleanup2);
  assert.doesNotThrow(()=>throwBenchmarkFailures(false,undefined,[]));
});

test('ranked schedules accept original-source stages named native:<id> and still reject unknown stages', () => {
  const tasks = buildRankedSchedule({ split: 'dev', durationSec: 90, modes: ['zones'], stages: ['native:manta', 'tidewater'], pairsPerMode: 2 });
  verifyScheduleIntegrity(tasks);
  assert.ok(tasks.some((t) => t.stage === 'native:manta'));
  for (const stage of ['atlantis', 'native:', 'native:../manta', 'native:Manta']) {
    const bad = buildRankedSchedule({ split: 'dev', durationSec: 90, modes: ['zones'], stages: [stage], pairsPerMode: 1 });
    assert.throws(() => verifyScheduleIntegrity(bad), /unknown stage/, stage);
  }
  // A non-string that stringifies to a native id is still an unknown stage.
  const odd = buildRankedSchedule({ split: 'dev', durationSec: 90, modes: ['zones'], stages: ['native:manta'], pairsPerMode: 1 });
  for (const t of odd) t.stage = { toString: () => 'native:manta' };
  assert.throws(() => verifyScheduleIntegrity(odd), /unknown stage/);
});

test('native prebuilt loader refuses LFS pointers and missing stages with the pull command', async () => {
  const { readNativePrebuiltStage, nativePrebuiltAvailable } = await import('../benchmarks/lib/native-prebuilt-stage.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'native-prebuilt-'));
  try {
    fs.mkdirSync(path.join(root, 'native-prebuilt', 'manta'), { recursive: true });
    fs.writeFileSync(path.join(root, 'native-prebuilt', 'manta', 'stage.json'),
      'version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 1\n');
    assert.equal(nativePrebuiltAvailable(root, 'manta'), false);
    assert.throws(() => readNativePrebuiltStage(root, 'manta'), /git lfs pull --include="native-prebuilt\/manta\/\*"/);
    assert.throws(() => readNativePrebuiltStage(root, 'museum'), /missing or an LFS pointer/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Needs `git lfs pull --include="native-prebuilt/museum/*"`; skipped on checkouts without it.
const museumPrebuilt = (await import('../benchmarks/lib/native-prebuilt-stage.mjs')).nativePrebuiltAvailable(process.cwd(), 'museum');
test('native ranked match starts on the spawn deck (not on a roof found by a top-down ground probe)', { skip: !museumPrebuilt && 'native-prebuilt/museum not pulled' }, async () => {
  const { spawnSync } = await import('node:child_process');
  const script = `
    import assert from 'node:assert/strict';
    import { bootEngine, runMatchTraced } from './scripts/benchmarks/bot-validation-harness.mjs';
    const { f, stageCache } = await bootEngine(process.cwd());
    const task = { id: 'native_museum', blockId: 'native_museum', mode: 'zones', stage: 'native:museum', stageId: 'native:museum',
      seed: 515151, flip: 0, durationSec: 1 / 60,
      team0: ['shooter', 'charger', 's3-roller-wide', 's3-brush-normal'],
      team1: ['shooter', 's3-charger-long', 's3-slosher-washtub', 's3-stringer-short'] };
    const res = await runMatchTraced(f, stageCache, task);
    assert.equal(res.ticksRun, 1);
    const pads = f.G.level.spawnPads;
    for (const a of f.G.actors) assert.ok(Math.abs(a.pos.y - pads[a.team].y) < 0.6, a.nid + ' y ' + a.pos.y + ' vs deck ' + pads[a.team].y);
    assert.ok(res.actors[0].trace.motion, 'motion audit rows');
  `;
  const r = spawnSync(process.execPath, ['--experimental-vm-modules', '--input-type=module', '-e', script], { cwd: process.cwd(), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

// Needs `git lfs pull --include="native-prebuilt/hagglefish/*"`; skipped on checkouts without it.
const hagglefishPrebuilt = (await import('../benchmarks/lib/native-prebuilt-stage.mjs')).nativePrebuiltAvailable(process.cwd(), 'hagglefish');
test('a native stage without a supported Tower refuses its first Tower match (no leftover G.match mode)', { skip: !hagglefishPrebuilt && 'native-prebuilt/hagglefish not pulled' }, async () => {
  const { spawnSync } = await import('node:child_process');
  const script = `
    import assert from 'node:assert/strict';
    import { bootEngine, runMatchTraced } from './scripts/benchmarks/bot-validation-harness.mjs';
    const { f, stageCache } = await bootEngine(process.cwd());
    const base = { blockId: 'native_hagglefish', stage: 'native:hagglefish', stageId: 'native:hagglefish', seed: 515151, flip: 0, durationSec: 1 / 60,
      team0: ['shooter', 'charger', 's3-roller-wide', 's3-brush-normal'],
      team1: ['shooter', 's3-charger-long', 's3-slosher-washtub', 's3-stringer-short'] };
    f.G.match = null;
    await assert.rejects(runMatchTraced(f, stageCache, { ...base, id: 't1', mode: 'tower' }), (e) => e.code === 'NATIVE_TOWER_SOURCE_CLEARANCE_UNSUPPORTED');
    const ok = await runMatchTraced(f, stageCache, { ...base, id: 'z1', mode: 'zones' });
    assert.equal(ok.ticksRun, 1);
  `;
  const r = spawnSync(process.execPath, ['--experimental-vm-modules', '--input-type=module', '-e', script], { cwd: process.cwd(), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

test('native prebuilt admission matches the game: an older converter record is stale, an absent stage missing', async () => {
  const { nativePrebuiltAdmission } = await import('../benchmarks/lib/native-prebuilt-stage.mjs');
  const { nativeStageCatalog, nativeBrowserStageIntegrity } = await import('../lib/inkwave-native-stages.mjs');
  const { PREBUILT_SCHEMA } = await import('../../patches/native-stages/runtime/prebuilt-format.mjs');
  const stage = nativeStageCatalog().stages.find((s) => s.id === 'manta');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'native-admission-'));
  try {
    fs.mkdirSync(path.join(root, 'native-prebuilt', 'manta'), { recursive: true });
    fs.writeFileSync(path.join(root, 'native-prebuilt', 'manta', 'stage.json'), JSON.stringify({
      schema: PREBUILT_SCHEMA, id: 'manta', sourceSha256: stage.sourceSha256,
      stageIntegritySha256: nativeBrowserStageIntegrity(stage), converter: { sha256: '0'.repeat(64) },
      manifest: {}, arrays: {},
    }));
    assert.equal(nativePrebuiltAdmission(root, 'manta'), 'stale');
    assert.equal(nativePrebuiltAdmission(root, 'museum'), 'missing');
    assert.equal(nativePrebuiltAdmission(root, 'atlantis'), 'unknown');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a default ranked schedule drops unsupported native rules by whole blocks; an explicit mode is refused', async () => {
  const { excludeUnsupportedNativeRules } = await import('../benchmarks/bot-validation-harness.mjs');
  const { nativeStageRuleStatus } = await import('../../patches/native-stages/runtime/rule-availability.mjs');
  const task = (stage, mode, flip) => ({ id: `${stage}_${mode}_${flip}`, blockId: `${stage}_${mode}`, stage, mode, flip });
  const tasks = ['native:hagglefish', 'native:scorch'].flatMap((stage) => ['zones', 'tower'].flatMap((mode) => [task(stage, mode, 0), task(stage, mode, 1)]));
  const r = excludeUnsupportedNativeRules(tasks, nativeStageRuleStatus);
  assert.deepEqual(r.excluded, [{ stage: 'native:hagglefish', mode: 'tower', status: 'source-route-unverified' }]);
  assert.deepEqual(r.tasks.map((t) => t.id), tasks.filter((t) => !(t.stage === 'native:hagglefish' && t.mode === 'tower')).map((t) => t.id));
  assert.throws(() => excludeUnsupportedNativeRules(tasks, nativeStageRuleStatus, { explicitModes: true }), /native:hagglefish tower/);
  assert.equal(excludeUnsupportedNativeRules(tasks.filter((t) => t.stage === 'native:scorch'), nativeStageRuleStatus, { explicitModes: true }).tasks.length, 4);
});

test('the checkout\'s rule status covers stages defined in definitions/*.json (mincemeat, humpback)', async () => {
  const { excludeUnsupportedNativeRules } = await import('../benchmarks/bot-validation-harness.mjs');
  const { loadNativeRuleStatus } = await import('../benchmarks/lib/native-prebuilt-stage.mjs');
  const ruleStatus = await loadNativeRuleStatus(process.cwd());
  const tasks = ['native:mincemeat', 'native:humpback'].flatMap((stage) => [0, 1].map((flip) => ({ id: `${stage}_${flip}`, blockId: stage, stage, mode: 'tower', flip })));
  const r = excludeUnsupportedNativeRules(tasks, ruleStatus);
  assert.deepEqual(r.excluded.map((e) => e.stage), ['native:mincemeat', 'native:humpback']);
  assert.equal(r.tasks.length, 0);
  assert.throws(() => excludeUnsupportedNativeRules(tasks, ruleStatus, { explicitModes: true }), /native:mincemeat tower/);
});

test('a checkout whose native modules fail to load is an error, not a skipped check', async () => {
  const { loadNativeAdmission, loadNativeRuleStatus } = await import('../benchmarks/lib/native-prebuilt-stage.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'broken-native-'));
  try {
    assert.equal(await loadNativeRuleStatus(root), null);
    fs.mkdirSync(path.join(root, 'scripts/lib'), { recursive: true });
    fs.writeFileSync(path.join(root, 'scripts/lib/inkwave-native-prebuilt.mjs'), 'export const x = ;');
    fs.writeFileSync(path.join(root, 'scripts/lib/inkwave-native-stages.mjs'), 'export {};');
    await assert.rejects(loadNativeAdmission(root), SyntaxError);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('native prebuilt admission uses the checkout under test, not the running harness', async () => {
  const { nativePrebuiltAdmission, loadNativeAdmission } = await import('../benchmarks/lib/native-prebuilt-stage.mjs');
  const calls = [];
  const fake = {
    nativeStageCatalog: () => ({ stages: [{ id: 'manta' }] }),
    nativeBrowserStageIntegrity: () => 'x',
    admitPrebuiltStages: (stages, root) => { calls.push(root); return { admitted: { manta: {} }, stale: [] }; },
  };
  assert.equal(nativePrebuiltAdmission('/other', 'manta', fake), 'admitted');
  assert.deepEqual(calls, [path.join('/other', 'native-prebuilt')]);
  assert.equal(nativePrebuiltAdmission('/other', 'manta', null), 'unknown');
  assert.equal(await loadNativeAdmission(fs.mkdtempSync(path.join(os.tmpdir(), 'no-native-'))), null);
  const own = await loadNativeAdmission(process.cwd());
  assert.equal(typeof own.admitPrebuiltStages, 'function');
});
