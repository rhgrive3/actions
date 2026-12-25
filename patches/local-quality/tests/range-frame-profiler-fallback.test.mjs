import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createFrameTimingProbe } from '../range-frame-profiler.mjs';

const env = () => ({ __G: {} });
const owner = () => ({ _frame(dt) { return dt; } });
const copy = probe => JSON.parse(probe.report());

test('a real optional-module load failure keeps the measured basic frame evidence in Copy', async t => {
  const dir = await mkdtemp(path.join(tmpdir(),'inkwave-profile-fallback-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  // Boot the identical entry module and its required timeline: only the lazy
  // hitch tracer is missing, as in an interrupted optional-asset fetch.
  await Promise.all(['range-frame-profiler.mjs','debug-common-timeline.mjs'].map(async file =>
    writeFile(path.join(dir,file),await readFile(new URL('../'+file,import.meta.url)))));
  const { createFrameTimingProbe: start } = await import(pathToFileURL(path.join(dir,'range-frame-profiler.mjs')));
  const game = owner(), original = game._frame, probe = start({game,env:env()});
  try {
    const pending=copy(probe);
    assert.equal(await probe.ready,null);
    assert.match(probe.snapshot().traceError,/Cannot find module/);
    probe.callback(.016); probe.record(100,0);
    const first = copy(probe);
    probe.callback(.039); probe.record(137,7);
    probe.callback(.050); probe.record(1137,11); // do not turn a long suspend into normal cadence
    probe.record(1157,5);
    const raw = probe.report(), report = JSON.parse(raw);
    assert.equal(probe.snapshot().frameP95Ms,37,'the ordinary frame owner collected real timings');
    assert.ok(report.pacing,'Copy must not lose timings that the frame owner recorded');
    assert.equal(pending.frameTracer,'loading');
    assert.equal(pending.pacing.gapP95,null);
    assert.equal(pending.pacing.workP95,null);
    assert.deepEqual(pending.pacing.samples,{frameGaps:0,frameWork:0,platformCallbackGaps:0});
    assert.equal(first.pacing.workP95,0,'measured zero is not missing');
    assert.equal(first.pacing.gapP95,null,'no interval until the second frame');
    assert.equal(report.frameTracer,'module-load-failed');
    assert.equal(report.pacing.source,'frame-owner');
    assert.deepEqual(report.pacing.samples,{frameGaps:2,frameWork:4,platformCallbackGaps:3});
    assert.deepEqual([report.pacing.gapP50,report.pacing.gapP95,report.pacing.gapP99,report.pacing.workP95,report.pacing.platformCallbackGapP99],[20,37,37,11,50]);
    assert.equal(report.pacing.gapLimitMs,1000);
    assert.equal(report.gpu,undefined,'actual GPU data is unavailable, not zero');
    assert.equal(report.ab.status,'unavailable');
    assert.ok(!raw.includes(dir),'resolver paths do not escape in Copy');
    assert.equal(game._frame,original,'tracer installation did not touch the game');
    probe.reset();
    assert.equal(copy(probe).pacing.workP95,null);
  } finally { probe.dispose(); }
});

test('ready Copy keeps attributed pacing; setup failures and probes with no tracer are distinguishable', async()=>{
  const game=owner(), good=createFrameTimingProbe({game,env:env()}),
    setup=createFrameTimingProbe({game:{},env:env()}), basic=createFrameTimingProbe({env:env()});
  try {
    assert.equal(copy(basic).frameTracer,'not-requested');
    assert.equal(await setup.ready,null);
    assert.equal(copy(setup).frameTracer,'setup-failed');
    assert.ok(await good.ready);
    for(const at of [100,120]) { game._frame(1/60); good.record(at,2); }
    const report=copy(good);
    assert.equal(report.frameTracer,'ready');
    assert.equal(report.pacing.gapP95,20);
    assert.equal(report.pacing.source,undefined,'do not replace the attributed pacing window with basic counters');
    assert.ok(report.latest,'keep full attribution when available');
  } finally { good.dispose(); setup.dispose(); basic.dispose(); }
});
