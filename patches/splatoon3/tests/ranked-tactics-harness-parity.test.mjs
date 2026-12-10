import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const HARNESS = path.join(REPO_ROOT, 'scripts', 'benchmarks', 'ranked-tactics-harness.mjs');

test('PR #2097 regression: ranked-tactics-harness core and traced runs are bit-identical for same seed', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ranked-harness-parity-'));
  try {
    const coreOut = path.join(tmpDir, 'core.json');
    const traceOut = path.join(tmpDir, 'trace.json');
    const commonArgs = [
      HARNESS,
      '--modes', 'zones',
      '--stages', 'tidewater',
      '--matches-per-mode', '2',
      '--duration', '2',
      '--workers', '1',
    ];
    execFileSync(process.execPath, [...commonArgs, '--out', coreOut], { cwd: REPO_ROOT, stdio: 'pipe' });
    execFileSync(process.execPath, [...commonArgs, '--trace', '--out', traceOut], { cwd: REPO_ROOT, stdio: 'pipe' });

    const core = JSON.parse(fs.readFileSync(coreOut, 'utf8'));
    const traced = JSON.parse(fs.readFileSync(traceOut, 'utf8'));
    assert.equal(core.matches.length, 2);
    assert.equal(traced.matches.length, 2);

    const fields = ['seed', 'mode', 'stage', 'ticksRun', 'winnerTeam', 'ko', 'maxProgress', 'combinedProgress', 'zeroProgress', 'nonCombatDeathsApprox'];
    for (let i = 0; i < core.matches.length; i++) {
      for (const f of fields) {
        assert.deepEqual(traced.matches[i][f], core.matches[i][f], `match[${i}].${f} must match between core and traced`);
      }
      assert.deepEqual(traced.matches[i].progress, core.matches[i].progress, `match[${i}].progress must match between core and traced`);
    }
    // Unsettled 2s matches must report winnerTeam: null rather than silently defaulting to 0
    for (const m of core.matches) {
      if (!m.ko && m.progress[0] === m.progress[1]) {
        assert.equal(m.winnerTeam, null, 'tied unsettled match must have winnerTeam === null');
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PR #2097 regression: ranked-tactics-harness softPushActor matches post-adapter src/game/match.js (d2 === 0 separation)', () => {
  const matchSrc = fs.readFileSync(path.join(REPO_ROOT, 'inkwave-public', 'src', 'game', 'match.js'), 'utf8');
  const adapted = adaptBuildSource('src/game/match.js', matchSrc);
  const harnessSrc = fs.readFileSync(HARNESS, 'utf8');

  assert.ok(!/d2\s*>\s*1e-5/.test(adapted), 'post-adapter match.js must not guard pushback with d2>1e-5');
  assert.ok(/d\s*>\s*1e-4\s*\?\s*dx\s*\/\s*d\s*:\s*1/.test(adapted), 'post-adapter match.js must separate coincident actors via d>1e-4?dx/d:1');
  assert.ok(!harnessSrc.includes('d2 > 1e-5'), 'harness must not guard pushback with d2 > 1e-5');
  assert.ok(harnessSrc.includes('d > 1e-4 ? dx / d : 1'), 'harness must match post-adapter coincident separation');
});

test('PR #2097 regression: ranked-tactics-harness rejects hardlinked --out in --merge and --compare modes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ranked-harness-linkguard-'));
  try {
    const srcJson = path.join(tmpDir, 'receipt-a.json');
    const outLink = path.join(tmpDir, 'receipt-alias.json');
    const sample = {
      schemaVersion: 2,
      kind: 'ranked-team-tactics-benchmark',
      tacticsMode: 'enabled',
      matches: [{
        id: 'zones:tidewater:0:0',
        blockId: 'zones:tidewater:0',
        compId: 'balanced',
        difficulty: 'normal',
        flip: false,
        durationSec: 2,
        seed: 1,
        mode: 'zones',
        stage: 'tidewater',
        ticksRun: 60,
        winnerTeam: null,
        ko: false,
        progress: [0, 0],
        maxProgress: 0,
        combinedProgress: 0,
        zeroProgress: true,
        nonCombatDeathsApprox: 0,
        cpuAuxMsPerTick: null,
      }, {
        id: 'zones:tidewater:0:1',
        blockId: 'zones:tidewater:0',
        compId: 'balanced',
        difficulty: 'normal',
        flip: true,
        durationSec: 2,
        seed: 1,
        mode: 'zones',
        stage: 'tidewater',
        ticksRun: 60,
        winnerTeam: null,
        ko: false,
        progress: [0, 0],
        maxProgress: 0,
        combinedProgress: 0,
        zeroProgress: true,
        nonCombatDeathsApprox: 0,
        cpuAuxMsPerTick: null,
      }],
    };
    fs.writeFileSync(srcJson, JSON.stringify(sample));
    fs.linkSync(srcJson, outLink);

    assert.throws(() => {
      execFileSync(process.execPath, [HARNESS, '--merge', srcJson, '--out', outLink], { cwd: REPO_ROOT, stdio: 'pipe' });
    }, (err) => {
      const stderr = String(err?.stderr || '');
      assert.match(stderr, /merge output must not overwrite input JSON\/CSV receipts/);
      return true;
    });

    assert.throws(() => {
      execFileSync(process.execPath, [HARNESS, '--compare', srcJson, srcJson, '--out', outLink], { cwd: REPO_ROOT, stdio: 'pipe' });
    }, (err) => {
      const stderr = String(err?.stderr || '');
      assert.match(stderr, /comparison output must not overwrite an input receipt \(including hard links\)/);
      return true;
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ext10 4869992795: ranked-tactics workers ignore inherited fixture source overrides', async () => {
  const harnessSrc = fs.readFileSync(HARNESS, 'utf8');
  assert.ok(harnessSrc.includes('delete env.INKWAVE_UPSTREAM_SOURCE'), 'harness must delete INKWAVE_UPSTREAM_SOURCE for workers');
  assert.ok(/env:\s*sanitizedWorkerEnv\(\)/.test(harnessSrc), 'workers must receive sanitizedWorkerEnv()');

  const { sanitizedWorkerEnv } = await import('../../../scripts/benchmarks/ranked-tactics-harness.mjs');
  const prev = process.env.INKWAVE_UPSTREAM_SOURCE;
  process.env.INKWAVE_UPSTREAM_SOURCE = '/tmp/elsewhere-checkout';
  process.env.INKWAVE_BUILT_SITE = '/tmp/elsewhere-built';
  try {
    const env = sanitizedWorkerEnv();
    assert.equal(env.INKWAVE_UPSTREAM_SOURCE, undefined, 'inherited upstream override must not reach workers');
    assert.equal(env.INKWAVE_BUILT_SITE, undefined);
    assert.equal(env.PATH, process.env.PATH, 'unrelated vars preserved');
  } finally {
    if (prev === undefined) delete process.env.INKWAVE_UPSTREAM_SOURCE;
    else process.env.INKWAVE_UPSTREAM_SOURCE = prev;
    delete process.env.INKWAVE_BUILT_SITE;
  }
});

test('ext10 4869992805: comparePairedBootstrap requires both side swaps per block in each arm', async () => {
  const { comparePairedBootstrap } = await import('../../../scripts/benchmarks/ranked-tactics-harness.mjs');
  const mk = (bid, flip) => ({
    id: `${bid}_f${flip}`, blockId: bid, mode: 'zones', stage: 'tidewater',
    compId: 'single_repA_vs_repB', difficulty: 'normal', seed: 42, flip, durationSec: 90,
    maxProgress: 50, combinedProgress: 50, ko: false, zeroProgress: false,
    nonCombatDeathsApprox: 1, msPerTick: 2,
  });

  // Both arms lose every flip-1 row: remaining IDs and lengths still match,
  // but the blocks are flip-0-only and must not reach the bootstrap.
  const baseFlip0Only = [mk('b0', 0), mk('b1', 0)];
  const candFlip0Only = [mk('b0', 0), mk('b1', 0)];
  assert.throws(
    () => comparePairedBootstrap(baseFlip0Only, candFlip0Only, { iterations: 10 }),
    /exactly one flip 0 and one flip 1/,
    'flip-0-only blocks must be rejected before bootstrapping',
  );

  // Candidate-only flip loss is rejected too.
  const baseFull = [mk('b0', 0), mk('b0', 1), mk('b1', 0), mk('b1', 1)];
  assert.throws(
    () => comparePairedBootstrap(baseFull, candFlip0Only, { iterations: 10 }),
    /exactly one flip 0 and one flip 1|unmatched block/,
    'candidate flip loss must be rejected',
  );

  // Complete pairs still bootstrap.
  const cmp = comparePairedBootstrap(baseFull, [mk('b0', 0), mk('b0', 1), mk('b1', 0), mk('b1', 1)], { iterations: 10 });
  assert.equal(cmp.overall.pairedBlocks, 2);
});

test('ext10 4869992813: ranked-tactics receipts record the effective worker count', async () => {
  const harnessSrc = fs.readFileSync(HARNESS, 'utf8');
  assert.ok(harnessSrc.includes('workers: effectiveWorkerCount(opts.workers, tasks.length)'), 'meta.workers must record the effective task-capped count');
  assert.ok(harnessSrc.includes('requestedWorkers: opts.workers'), 'requested worker count must be recorded separately');
  assert.ok(/const workerCount = effectiveWorkerCount\(numWorkers, tasks\.length\)/.test(harnessSrc), 'pool cap must come from the same helper');

  const { effectiveWorkerCount } = await import('../../../scripts/benchmarks/ranked-tactics-harness.mjs');
  assert.equal(effectiveWorkerCount(4, 2), 2, 'two-match merged run with --workers 4 effectively uses 2');
  assert.equal(effectiveWorkerCount(4, 9), 4);
  assert.equal(effectiveWorkerCount(1, 3), 1);
  assert.equal(effectiveWorkerCount(4, 0), 0);
});
