import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCompactProfilerReport } from '../range-frame-profiler.mjs';

test('compact share report keeps diagnostic signals and bounds hitch detail', () => {
  const hitches = Array.from({length:12},(_,i)=>({
    id:i+1,gapMs:40+i,workMs:18+i,cause:'CPU / simulation',
    sourceBVH:{queries:100+i,triangleTests:2000+i},
    methodCalls:{'source-ray':300,'physics-ray':300,'source-box':0,'source-sweep':12},
    stages:{simulation:8,render:3,'source-ray':2,'actor-0':1,fx:.2,paint:.1},
    topNativeScopes:[{name:'actor-0',ms:4}],
    sourceCallers:{'source-ray':[{caller:'engine.mjs:raycast',samples:2,sampleStride:512}]},
    workTiming:{consistent:true},fixedClock:{ticks:3,queuedAfterSeconds:.01},
  }));
  const raw={gpu:'sampling',gpuPaint:'sampling',gpuSamples:30,gpuPaintSamples:30,
    gpuP95Ms:22,gpuMaxMs:25,latestGPUCommandsMs:21,latestGPUPaintMs:4,
    capturedFrames:240,hitchCount:40,longTaskCount:2,longTaskObserver:'available',
    recentHitches:hitches,latest:hitches[11]};
  const ab={status:'compared',idle:{status:'ok',frames:100,observedFPS:30,
    frameGapMs:{p50:33,p95:40},gameFrameWorkMs:{mean:10},ownerMeanMs:{simulation:5},
    callsPerFrame:{'source-ray':400}},fire:{status:'ok',frames:100,observedFPS:20,
    frameGapMs:{p50:50,p95:70},gameFrameWorkMs:{mean:20},ownerMeanMs:{simulation:8},
    callsPerFrame:{'source-ray':800}},delta:{fps:-10,avgGameFrameWorkMs:10}};
  const text=buildCompactProfilerReport(raw,ab);
  const report=JSON.parse(text);
  assert.equal(report.schema,'inkwave-v1');
  assert.equal(report.frames.captured,240);
  assert.equal(report.gpu.p95,22);
  assert.equal(report.hitches.length,8);
  assert.equal(report.hitches[0].bvh.queries,104);
  assert.equal(report.hitches[0].calls['source-ray'],300);
  assert.equal(report.hitches[0].calls['physics-ray'],300);
  assert.equal(report.hitches[0].stages.simulation,8);
  assert.equal(report.hitches[0].callers['source-ray'][0].sampleStride,512);
  assert.equal(report.ab.delta.avgGameFrameWorkMs,10);
  assert.ok(text.length < JSON.stringify({raw,ab},null,2).length);
  assert.equal(report.hitches[0].calls['source-box'],undefined);
});

test('Wave 2: compact report emits hitch truncation metadata, null longTasks when unsupported, and null delta on invalid A/B', () => {
  const hitches = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1, gapMs: 40 + i, workMs: 18 + i, cause: 'CPU / simulation',
  }));
  const raw = {
    gpu: 'sampling', gpuPaint: 'sampling', gpuMode: 'pass-rotate',
    gpuStats: {
      mode: 'pass-rotate',
      scene: { status: 'sampling', targetFrames: 30, submitted: 28, settled: 25, droppedPending: 2, droppedActive: 0, disjoint: 1, errors: 0, pending: 2 },
      paint: { status: 'sampling', targetFrames: 30, submitted: 20, settled: 20, droppedPending: 0, droppedActive: 0, disjoint: 0, errors: 0, pending: 0 },
    },
    gpuSamples: 10, gpuPaintSamples: 10, gpuP95Ms: 20, gpuMaxMs: 24,
    latestGPUCommandsMs: 19, latestGPUPaintMs: 3,
    capturedFrames: 240, hitchCount: 50, hitchWindowFrames: 240, eventFrameCount: 3,
    longTaskCount: 0, longTaskObserver: 'unsupported',
    recentHitches: hitches, latest: hitches[11],
  };
  const ab = {
    status: 'conditions-differ',
    idle: { status: 'ok', frames: 100, observedFPS: 30 },
    fire: { status: 'ok', frames: 100, observedFPS: 20 },
    delta: { fps: -10 },
    cautions: ['Dynamic resolution changed during/between measurements'],
  };
  const report = JSON.parse(buildCompactProfilerReport(raw, ab));
  assert.equal(report.frames.hitchesInWindow, 50);
  assert.equal(report.frames.hitchesShown, 8);
  assert.equal(report.frames.hitchesOmitted, 42);
  assert.equal(report.frames.eventFrames, 3);
  assert.equal(report.frames.longTasks, null);
  assert.equal(report.gpu.mode, 'pass-rotate');
  assert.equal(report.gpu.unsettled, 2);
  assert.equal(report.gpu.dropped, 2);
  assert.equal(report.gpu.disjoint, 1);
  assert.match(report.gpu.caveat, /excludes display presentation/);
  assert.equal(report.ab.delta, null, 'compact report strips delta when A/B status is not compared');
});

test('Wave 3: compact report compacts byMat, filters alias stages, surfaces rich A/B metrics and trims delta noise', () => {
  const byMat = {};
  for (let i = 0; i < 20; i++) byMat[`Mat_${i}`] = { n: 1, tris: 1000 - i * 10 };
  const latestRow = {
    id: 50, mode: 'battle', stage: 'mincemeat', gapMs: 80, workMs: 40,
    cause: 'CPU / simulation',
    methodCalls: { 'world-ray': 100, 'physics-ray': 100, 'paint-stamp': 20, 'paint-splat': 20 },
    stages: { simulation: 20, 'world-ray': 8, 'physics-ray': 8, 'paint-stamp': 5, 'paint-splat': 5 },
    scopeAliases: { 'physics-ray': 'world-ray', 'paint-splat': 'paint-stamp' },
    fixedClock: { ticks: 4, queuedAfterSeconds: 0.002 },
  };
  const raw = {
    gpu: 'sampling', gpuPaint: 'not-selected', gpuMode: 'whole-frame',
    gpuSamples: 12, gpuPaintSamples: 0, gpuSampleEvery: 7, gpuP50Ms: 22.5, gpuP95Ms: 30, gpuMaxMs: 31,
    latestGPUCommandsMs: 24, latestGPUPaintMs: null,
    capturedFrames: 240, hitchCount: 1, hitchWindowFrames: 240,
    longTaskCount: 0, longTaskObserver: 'unsupported',
    glPeak: { geo: 500, tex: 150, calls: 6000, tris: 42000000, progs: 155, atStage: 'tidewater', atFrameId: 2 },
    glPeakInWindow: { geo: 500, tex: 150, calls: 220, tris: 450000, progs: 155 },
    scene: { visibleTris: 18100, byMat },
    recentHitches: [latestRow],
    latest: latestRow,
  };
  const ownerExtra = {};
  for (let i = 0; i < 16; i++) ownerExtra[`scope_${i}`] = i < 14 ? (15 - i) * 0.5 : 0.02;
  const ab = {
    status: 'compared',
    idle: {
      status: 'ok', frames: 80, observedFPS: 20, medianFPS: 22,
      frameGapMs: { n: 80, mean: 50, p50: 45, p95: 80, max: 100 },
      gameFrameWorkMs: { n: 80, mean: 25, p50: 20, p95: 45, max: 60 },
      gapMinusWorkMs: { n: 80, mean: 25, p50: 25, p95: 35, max: 40 },
      ticks: { n: 80, mean: 3, p50: 3, p95: 5, max: 6 },
      bvhQueries: { n: 80, mean: 900, p50: 850, p95: 1400, max: 1600 },
      bvhTris: { n: 80, mean: 15000, p50: 14000, p95: 22000, max: 25000 },
      jsHeapMiB: { n: 80, mean: 120, p50: 120, p95: 125, max: 130 },
      resourcesAtStart: { geometries: 400, textures: 120, programs: 150, liveProjectiles: 2, paintGrowthRecords: 10 },
      resourcesAtEnd: { geometries: 420, textures: 120, programs: 150, liveProjectiles: 5, paintGrowthRecords: 25 },
      scaleRange: [0.875, 1],
      gpuSceneCommandsMs: { n: 12, mean: 22, p50: 21, p95: 29, max: 29 },
      gpuPaintCommandsMs: null, gpuSceneSamples: 12, gpuPaintSamples: 0,
      ownerMeanMs: { simulation: 11 }, ownerP95Ms: { simulation: 20 }, callsPerFrame: { 'source-ray': 400 },
    },
    fire: {
      status: 'ok', frames: 70, observedFPS: 15, medianFPS: 16,
      frameGapMs: { n: 70, mean: 66, p50: 62, p95: 100, max: 130 },
      gameFrameWorkMs: { n: 70, mean: 35, p50: 30, p95: 60, max: 80 },
      scaleRange: [1, 1],
      ownerMeanMs: { simulation: 15 }, callsPerFrame: { 'source-ray': 900 },
    },
    delta: {
      fps: -5, medianFrameGapMs: 17, p95FrameGapMs: 20, avgGameFrameWorkMs: 10,
      avgGapMinusWorkMs: 6, gpuSceneMeanMs: 4.5, avgTicks: 1.2, avgBvhQueries: 450,
      ownerExtraMeanMs: ownerExtra,
      callsDelta: { 'source-ray': 500, 'world-ray': 300 },
    },
    cautions: [],
  };
  const report = JSON.parse(buildCompactProfilerReport(raw, ab));
  assert.equal(Object.keys(raw.scene.byMat).length, 20, 'raw scene.byMat is not mutated');
  assert.equal(Object.keys(report.scene.byMat).length, 17, 'top 16 materials plus _other');
  assert.deepEqual(report.scene.byMat._other, { n: 4, mats: 4, tris: 840 + 830 + 820 + 810 });
  assert.equal(report.latest.stages['physics-ray'], undefined, 'alias stripped from compact stages');
  assert.equal(report.latest.stages['paint-splat'], undefined, 'alias stripped from compact stages');
  assert.equal(report.latest.stages['world-ray'], 8);
  assert.equal(report.frames.latestInHitches, true);
  assert.equal(report.gpu.p50, 22.5);
  assert.equal(report.gpu.sampleEvery, 7);
  assert.equal(report.glPeakInWindow.tris, 450000);
  assert.equal(report.glPeak.atStage, 'tidewater');
  assert.equal(report.ab.idle.medianFps, 22);
  assert.deepEqual(report.ab.idle.scaleRange, [0.875, 1]);
  assert.equal(report.ab.fire.scaleRange, undefined, 'constant 1.0 scaleRange omitted');
  assert.deepEqual(report.ab.idle.resDelta, { geometries: 20, liveProjectiles: 3, paintGrowthRecords: 15 });
  assert.equal(report.ab.idle.ticks.p95, 5);
  assert.equal(report.ab.idle.gapMinusWorkMs.p50, 25);
  assert.equal(Object.keys(report.ab.delta.ownerExtraMeanMs).length, 12, 'ownerExtraMeanMs capped to top 12 >= 0.05ms');
  assert.equal(report.ab.delta.ownerExtraMeanMs.scope_14, undefined, 'sub-0.05ms noise trimmed');
  assert.equal(report.ab.delta.callsDelta['source-ray'], 500);
});

test('Wave 3b: compact report exposes preFrameMs on frames with pre-frame simulation-debt drain while keeping consistent timing omitted', () => {
  const out = JSON.parse(buildCompactProfilerReport({
    trace: {
      latest: {
        id: 10, mode: 'battle', stage: 'mincemeat', gapMs: 60, workMs: 56,
        cause: 'CPU / simulation',
        stages: { simulation: 50, render: 6 },
        workTiming: { wrapperMeasuredMs: 56, frameOwnerReportedMs: 56, durationDeltaMs: 0, wrapperStartOffsetMs: 0, preFrameMs: 50, nestedFrameCalls: 0, consistent: true },
        fixedClock: { ticks: 3, queuedAfterSeconds: 0.005 },
      },
      recentHitches: [],
    },
  }));
  assert.equal(out.latest.preFrameMs, 50);
  assert.equal(out.latest.timing, undefined);
  assert.equal(out.latest.cause, 'CPU / simulation');
  assert.equal(out.latest.ticks.n, 3);
});
