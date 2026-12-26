import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installHitchTracer } from '../range-hitch-tracer.mjs';

const afterThisTurn = () => new Promise(resolve => setImmediate(resolve));

if (!globalThis.gc) {
  test('opt-in GPU metadata: resource ownership under the real garbage collector', () => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    execFileSync(process.execPath, ['--expose-gc', '--test', fileURLToPath(import.meta.url)], { env, stdio: 'pipe' });
  });
} else {
  function fixture() {
    let now = 0, id = 0, ready = 0, active = null, resultReads = 0;
    const ext = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 };
    const gl = {
      QUERY_RESULT_AVAILABLE: 4, QUERY_RESULT: 5,
      getExtension: () => ext, getParameter: () => false,
      createQuery: () => ({ id: ++id }),
      beginQuery(_target, query) { assert.equal(active, null); active = query; },
      endQuery() { assert.ok(active); active = null; },
      getQueryParameter(query, type) {
        if (type === this.QUERY_RESULT_AVAILABLE) return query.id <= ready;
        assert.ok(query.id <= ready, 'never wait synchronously for GPU timing');
        resultReads++;
        return query.id * 1000000;
      },
      deleteQuery() {},
    };
    const renderer = { capabilities: { isWebGL2: true }, getContext: () => gl };
    const world = {};
    const game = { _frame() { this.R.render(); } };
    function swap(label) {
      const payload = () => new ArrayBuffer(4 * 1024 * 1024);
      const match = { state: 'playing', actors: [], payload: payload() };
      const level = { manifest: { id: label }, payload: payload() };
      const owner = { renderer, dynScale: 1, render() { now++; }, payload: payload() };
      game.R = owner;
      world.match = game.match = match;
      world.level = level;
      return [owner,match,level].map(value => new WeakRef(value));
    }
    swap('initial');
    const tracer = installHitchTracer(game, { env: { __G: world }, now: () => now, gpuEvery: 1 });
    tracer.startCapture();
    return {
      tracer, game, world, swap, get resultReads() { return resultReads; },
      frame() { now += 16; const at = now; game._frame(1/60); tracer.record(at, now - at, { frameRateHz: 60 }); },
      settle(to) { ready = to; tracer.pollGpu(); },
    };
  }

  test('a pending sampled query does not own retired renderer, match or level but retains both historical timings', async () => {
    const f = fixture();
    try {
      const old = f.swap('prior');
      f.frame();
      f.swap('new');
      f.frame();
      assert.equal(f.tracer.snapshot().gpuStats.shared.pending, 2);
      assert.equal(f.resultReads, 0);
      // A WeakRef dereference itself pins the target for the current job.
      // Start a new job before each GC and do not dereference until afterward.
      for (let i = 0; i < 8; i++) { await afterThisTurn(); globalThis.gc(); }
      assert.deepEqual(old.map(ref => ref.deref() !== undefined), [false,false,false], 'unsettled GPU metadata must not keep previous world graphs alive');
      assert.equal(f.tracer.snapshot().gpuStats.shared.pending, 2);
      f.settle(1);
      assert.equal(f.game.R._iwGpuSceneSample, undefined, 'a historical query may not change new-stage dyn-res inputs');
      f.settle(2);
      assert.equal(f.game.R._iwGpuSceneSample?.ms, 2);
      assert.equal(f.game.R._iwGpuSceneSample?.match, f.game.match);
      assert.equal(f.game.R._iwGpuSceneSample?.level, f.world.level);
      assert.deepEqual(JSON.parse(f.tracer.captureReport()).frames.map(row => [row.stageId,row.gpuCommandsMs]), [['prior',1],['new',2]]);
    } finally { f.tracer.dispose(); }
  });

  test('a current open query cannot outlive a tracer teardown', () => {
    const f = fixture();
    f.frame();
    assert.equal(f.tracer.snapshot().gpuStats.shared.pending, 1);
    f.tracer.dispose();
    f.settle(1);
    assert.equal(f.resultReads, 0);
    assert.equal(f.game.R._iwGpuSceneSample, undefined);
  });
}
