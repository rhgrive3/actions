#!/usr/bin/env node
// Paired 4v4 paint benchmarks using production-composed rules and bundled
// fallback layouts. This is not a deployed NativeLevel or browser benchmark.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { parseArgs as parseCliArgs } from 'node:util';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const __filename = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TARGETS = new URL('./bot-4v4-declined17.json', import.meta.url);
const STEP = 1 / 60;
const CAMERA_HEIGHT = 24;
const FALLBACK_LAYOUTS = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round2(n) { return Math.round(n * 100) / 100; }

function parseArgs(args) {
  const {values} = parseCliArgs({ args, options:{
    repo:{type:'string',default:ROOT}, label:{type:'string',default:'run'},
    seconds:{type:'string',default:'45'}, 'zones-seconds':{type:'string',default:'45'},
    workers:{type:'string',default:String(Math.min(4,os.availableParallelism()))},
    'out-json':{type:'string',default:path.join(os.tmpdir(),'inkwave-bot-4v4.json')},
    cohort:{type:'string',default:'catalog'}, smoke:{type:'boolean',default:false},
  }});
  const seconds=Number(values.seconds), zonesSeconds=Number(values['zones-seconds']), workers=Number(values.workers);
  for (const duration of [seconds,zonesSeconds]) assert.ok(Number.isFinite(duration)&&duration>=1/60&&duration<=600,'duration must be between 1/60 and 600 seconds');
  assert.ok(Number.isSafeInteger(workers)&&workers>=1&&workers<=16,'workers must be an integer from 1 to 16');
  assert.ok(['catalog','declined17'].includes(values.cohort),'unknown cohort');
  return { repo:path.resolve(values.repo), label:values.label, seconds,zonesSeconds,workers,
    cohort:values.cohort,smoke:values.smoke,outJson:path.resolve(values['out-json']) };
}

function sourceIdentity(repo) {
  const read = args => {
    const r = spawnSync('git',['-C',repo,...args],{encoding:'utf8'});
    return r.status===0 ? r.stdout.trim() : null;
  };
  const top=read(['rev-parse','--show-toplevel']);
  if (!top || fs.realpathSync(top)!==fs.realpathSync(repo)) return {sha:null,sourceTreeClean:null};
  // Check the complete checkout, including newly introduced source dependencies.
  const status=read(['status','--porcelain','--untracked-files=all','--ignore-submodules=none']);
  return {sha:read(['rev-parse','HEAD']),sourceTreeClean:status==null?null:status===''};
}

function makeHeadlessRenderer(THREE) {
  const state = { target: null, viewport: [0, 0, 1024, 1024], scissor: [0, 0, 1024, 1024], scissorTest: false };
  return {
    capabilities: { getMaxAnisotropy: () => 1 },
    getRenderTarget: () => state.target,
    setRenderTarget(t) { state.target = t; },
    getViewport: (o) => o.set(...state.viewport),
    setViewport(...a) { state.viewport = a; },
    getScissor: (o) => o.set(...state.scissor),
    setScissor(...a) { state.scissor = a; },
    getScissorTest: () => state.scissorTest,
    setScissorTest(e) { state.scissorTest = e; },
    getClearColor: (c) => c.setHex(0),
    getClearAlpha: () => 1,
    setClearColor() {},
    clear() {},
    render() {},
    THREE,
  };
}

async function bootEngine(repoRoot) {
  const fixturePath = path.join(repoRoot, 'patches/splatoon3/tests/source-fixture.mjs');
  const compPath = path.join(repoRoot, 'scripts/inkwave-source-composition.mjs');
  const { fixture } = await import(pathToFileURL(fixturePath).href);
  const { adaptBuildSource } = await import(pathToFileURL(compPath).href);
  const f = await fixture({
    fullRuntime: true,
    productionComposition: true,
    realProjectiles: true,
    adaptNative: adaptBuildSource,
    adaptRuntime: adaptBuildSource,
    vmMathRandom: mulberry32(1),
    // Keep the multiline module source readable without escaped newlines.
    extraExports: `
      export { Match } from './inkwave-public/src/game/match.js';
      export { BotBrain } from './inkwave-public/src/game/bots.js';
      export { NavGraph } from './inkwave-public/src/game/nav.js';
      export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
      export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
      export { installRanked, buildFrame } from './patches/splatoon3/runtime/ranked/install.mjs';
      export { RankedEngine } from './patches/splatoon3/runtime/ranked/engine.mjs';
      export { createRankedStage, RankedWorld } from './patches/splatoon3/runtime/ranked/world.mjs';
      export { createRankedEffects } from './patches/splatoon3/runtime/ranked/combat.mjs';
      export { NetSession } from './inkwave-public/src/net/session.js';
    `,
  });
  f.context.structuredClone = structuredClone;
  f.installRanked({
    ...f.installedRuntime,
    G: f.G,
    Match: f.Match,
    BotBrain: f.BotBrain,
    NetSession: f.NetSession,
    structuredClone,
  });

  class HeadlessPaint extends f.PaintSystem {
    _initGPU() {
      this.quads = 0;
      this.dryMesh = { visible: false };
      this._dryU = { uDry: { value: 0 } };
    }
    _pushQuad() {}
    _drawQuads() { this.quads = 0; }
  }

  return { f, HeadlessPaint, seenActors: new WeakSet() };
}

async function readWeaponCatalog(repoRoot) {
  const catalogPath = path.join(repoRoot, 'patches/splatoon3/runtime/main-weapon-catalog-data.mjs');
  const { MAIN_WEAPON_CATALOG } = await import(pathToFileURL(catalogPath).href);
  return normalizeWeaponCatalog(MAIN_WEAPON_CATALOG.records);
}

export function normalizeWeaponCatalog(records) {
  const list = records.map((r) => ({
    id: r.id,
    name: r.name || r.id,
    family: r.family || 'shooter',
  }));
  if (!list.some(w=>w.id==='charger_scope')) list.push({ id:'charger_scope', name:'Glint Charger Scope', family:'charger' });
  list.sort((a, b) => a.family.localeCompare(b.family) || a.id.localeCompare(b.id));
  return list;
}

export function buildMatchSchedule(weapons, opts) {
  if (opts.cohort === 'declined17') return buildDeclinedSchedule(weapons, opts);
  assert.ok(weapons.length >= 8, 'catalog requires at least eight distinct weapons');
  assert.ok(weapons.every(w=>typeof w.id==='string'&&w.id.length>0), 'catalog weapon IDs must exist');
  assert.equal(new Set(weapons.map(w=>w.id)).size,weapons.length,'duplicate catalog weapon IDs');
  const byFamily = new Map();
  for (const w of weapons) {
    if (!byFamily.has(w.family)) byFamily.set(w.family, []);
    byFamily.get(w.family).push(w);
  }
  const famKeys = [...byFamily.keys()].sort();
  const interleaved = [];
  let added = true;
  let round = 0;
  while (added) {
    added = false;
    for (const k of famKeys) {
      const arr = byFamily.get(k);
      if (round < arr.length) {
        interleaved.push(arr[round]);
        added = true;
      }
    }
    round++;
  }

  // Cycle through four-slot windows until the starting index repeats.
  // This gives every weapon exactly the same number of Turf trials per side,
  // even when the catalog size is not divisible by four.
  const n = interleaved.length;
  const teamAt = start => Array.from({length:4}, (_,j)=>interleaved[(start+j)%n].id);
  // Keep the historical offsets when possible, but ensure the two windows
  // cannot intersect, even in an eight-weapon catalog.
  const turfOffset = Math.min(20,n-4);
  const zonesOffset = Math.min(28,n-4);
  const tasks = [];
  const addTask = (task, start, offset) => {
    const team0=teamAt(start), team1=teamAt(start+offset);
    assert.equal(new Set([...team0,...team1]).size,8,'catalog match must use eight distinct weapons');
    tasks.push({...task,team0,team1});
  };
  let start=0, m=0;
  do {
    const stageId = FALLBACK_LAYOUTS[m % FALLBACK_LAYOUTS.length];
    addTask({
      taskId: `turf_${String(m).padStart(2, '0')}_${stageId}`,
      mode: 'turf',
      stageId,
      seed: 1001 + m * 97,
      durationSec: opts.seconds,
    },start,turfOffset);
    start=(start+4)%n;
    m++;
  } while (start!==0);
  // Zones is a separate five-layout sample, not a balanced catalog sweep.
  for (let s = 0; s < FALLBACK_LAYOUTS.length; s++) {
    const stageId = FALLBACK_LAYOUTS[s];
    addTask({
      taskId: `zones_${String(s).padStart(2, '0')}_${stageId}`,
      mode: 'zones',
      stageId,
      seed: 5001 + s * 131,
      durationSec: opts.zonesSeconds,
    },(s*12)%n,zonesOffset);
  }
  if (opts.smoke) return [tasks[0], tasks[tasks.length - 1]];
  return tasks;
}

function buildDeclinedSchedule(weapons, opts) {
  const targetRows = JSON.parse(fs.readFileSync(TARGETS,'utf8'));
  const eligible = new Set(weapons.map(w=>w.id));
  const targets = targetRows.map(r=>r[0]).sort();
  assert.equal(targets.length,17);
  assert.equal(new Set(targets).size,17);
  assert.ok(targets.every(w=>eligible.has(w)));
  const random = mulberry32(26012017);
  for (let j=targets.length-1;j>0;j--) {
    const i=Math.floor(random()*(j+1));
    [targets[i],targets[j]]=[targets[j],targets[i]];
  }
  // A balanced cyclic block: each weapon occurs on all five layouts; any
  // pair shares only 3 or 4 base lineups. Every scenario has an exact side swap.
  const offsets=[0,1,2,3,4,6,10,13];
  const tasks=[];
  for (let i=0;i<targets.length;i++) {
    const stageId=FALLBACK_LAYOUTS[i%FALLBACK_LAYOUTS.length];
    const lineup=offsets.map(k=>targets[(i+k)%targets.length]);
    assert.equal(new Set(lineup).size,8);
    const seed=78291+i*541;
    const a=lineup.slice(0,4), b=lineup.slice(4,8);
    for (let flip=0;flip<2;flip++) tasks.push({
      taskId:`turf_${String(i).padStart(2,'0')}_${stageId}_${flip}`,mode:'turf',stageId,seed,
      durationSec:opts.seconds,team0:flip?b:a,team1:flip?a:b,
    });
  }
  for (const id of targets) {
    const left=tasks.filter(t=>t.team0.includes(id)),right=tasks.filter(t=>t.team1.includes(id));
    assert.equal(left.length,8);assert.equal(right.length,8);
    assert.equal(new Set([...left,...right].map(t=>t.stageId)).size,5);
    assert.equal(new Set([...left,...right].map(t=>t.seed)).size,8);
  }
  if (opts.smoke) return tasks.slice(0,2);
  return tasks;
}

export function assertRoster(actors, idOf, label='actor') {
  assert.equal(actors.length, 8, label+' roster must contain eight entries');
  assert.equal(new Set(actors).size, 8, label+' roster contains duplicate references');
  const ids=actors.map(idOf);
  assert.ok(ids.every(id=>id!=null&&id!==''),label+' roster IDs must exist');
  assert.equal(new Set(ids).size, 8, label+' roster contains duplicate IDs');
  for (const team of [0,1]) assert.equal(actors.filter(a=>a.team===team).length, 4, label+' team must contain four entries: '+team);
}

function runSingle8pMatch(env, task) {
  const { f, HeadlessPaint } = env;
  const { G, THREE } = f;
  const stageId = task.stageId;
  const layout = f.MAP_LAYOUTS[stageId];
  const colliders = f.map3ArtColliders(layout);

  if (!env.stageCache) env.stageCache = new Map();
  let cached = env.stageCache.get(stageId);
  if (!cached) {
    const level = new f.Level(layout, colliders);
    const physics = new f.Physics(level);
    const nav = new f.NavGraph(level, physics);
    cached = { level, physics, nav };
    env.stageCache.set(stageId, cached);
  }
  const { level, physics, nav } = cached;

  f.VM_MATH.random = mulberry32(task.seed);
  G.level = level;
  G.physics = physics;
  G.nav = nav;
  G.scene = new THREE.Scene();
  G.camera = { position: new THREE.Vector3(0, CAMERA_HEIGHT, 0) };
  G.time = 0;
  G.actors = [];
  if (!G.projectiles) G.projectiles = new f.Projectiles(G.scene);
  G.projectiles.clear();
  G.paint = new HeadlessPaint(makeHeadlessRenderer(THREE), level, { atlasSize: 1024, cell: 0.5 });

  let ranked = null;
  let rankedWorld = null;
  let rankedEffects = null;
  if (task.mode === 'zones') {
    const stage = f.createRankedStage(G);
    ranked = new f.RankedEngine('zones', stage);
    const match = {
      mode: 'zones', opts: {}, state: 'playing', duration: 300, time: 300,
      actors: G.actors, ranked, rankedBarrierHits: [], rankedGains: [0, 0],
      playing: () => match.state === 'playing',
      canRespawn: () => match.state === 'playing',
      setState(s) { this.state = s; },
      playRankedEvents(events) {
        for (const e of events) if (e?.kind === 'zone-capture') rankedWorld.captureZone(e.zone, e.team);
      },
    };
    rankedWorld = new f.RankedWorld({ G, THREE, Physics: f.Physics, Hit: f.Hit }, match, stage);
    rankedEffects = f.createRankedEffects({ ...f.installedRuntime, G, THREE, Hit: f.Hit, emit: f.emit }, match);
    match.rankedWorld = rankedWorld;
    match.rankedEffects = rankedEffects;
    G.match = match;
  } else {
    G.match = {
      mode: 'turf', opts: {}, state: 'playing', duration: task.durationSec, time: task.durationSec,
      actors: G.actors, ranked: null,
      playing: () => G.match.state === 'playing',
      canRespawn: () => G.match.state === 'playing',
    };
  }

  // Spawn 8 bots (4v4)
  const bots = [];
  const lineups = [task.team0, task.team1];
  for (let team = 0; team < 2; team++) {
    const pad = level.spawnPads[team];
    for (let slot = 0; slot < 4; slot++) {
      const weaponId = lineups[team][slot];
      const a = f.make(weaponId);
      // The fixture constructs and registers a new Actor. Reject a reused
      // instance before removing fixture-only method stubs (including across matches).
      assert.ok(!env.seenActors.has(a),'fixture.make reused an actor');
      env.seenActors.add(a);
      delete a._integrate;
      delete a._finishFrame;
      delete a._spawnBarrier;
      a.team = team;
      a.slot = slot;
      a.nid = `${team}:${slot}`;
      a.isBot = true;
      a.alive = true;
      a.form = 'kid';
      const ang = (slot / 4) * Math.PI * 2 + 0.6;
      const px = pad.x ?? pad[0];
      const py = pad.y ?? pad[1];
      const pz = pad.z ?? pad[2];
      const sx = px + Math.cos(ang) * 1.2;
      const sz = pz + Math.sin(ang) * 1.2;
      const sy = level.groundHeight?.(sx, sz);
      a.spawnAt(new THREE.Vector3(sx, Number.isFinite(sy) ? sy : py, sz), team === 0 ? 0 : Math.PI);
      a.invuln = 0;
      a.kidT = 5;
      if (a.character) {
        a.character.actor = a;
        a.character.update = () => {};
        a.character.getMuzzle = (out) =>
          out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
      }
      const b = new f.BotBrain(a, 'normal');
      a.bot = b;
      // fixture.make() already owns registration.

      const family = a.weapon?.catalogRecord?.family || a.weapon?.family || a.weapon?.kind || 'shooter';
      bots.push({a,b,team,slot,weaponId,name:a.weapon?.name||weaponId,family});
    }
  }
  const checkRoster = () => {
    assert.equal(bots.length,8,'bench must simulate eight bots');
    assertRoster(G.actors,a=>a.nid);
    assert.ok(bots.every(b=>G.actors.includes(b.a)),'all measured actors are registered');
  };
  checkRoster();

  const ticks = Math.round(task.durationSec * 60);
  let ticksRun = 0;
  let rankedFrameChecked = false;
  for (let tick = 0; tick < ticks; tick++) {
    ticksRun = tick + 1;
    const curSec = tick * STEP;
    G.time = curSec;
    if (task.mode === 'turf') G.match.time = Math.max(0, task.durationSec - curSec);

    if (rankedWorld) rankedWorld.beforeActors(ranked, STEP);
    for (let i = 0; i < bots.length; i++) bots[i].b.update(STEP);
    for (const {a} of bots) a.update(STEP);
    G.projectiles.update(STEP);
    G.paint.advanceSimulation(STEP);

    if (ranked) {
      const frame = f.buildFrame(G.match, { ...f.installedRuntime, G, THREE });
      assertRoster(frame.actors,row=>row.id,'Ranked frame');
      rankedFrameChecked = true;
      ranked.frame = frame;
      ranked.update(STEP, frame);
      const events = ranked.events.splice(0);
      G.match.playRankedEvents(events);
      rankedWorld.update(ranked, STEP);
      rankedEffects.update(STEP);
      if (ranked.winner !== null) break;
    }
  }

  checkRoster();
  if (rankedWorld) rankedWorld.dispose();

  return {
    taskId: task.taskId,
    mode: task.mode,
    stageId,
    seed:task.seed, requestedSec:task.durationSec, ticksRun,
    rosterEntries:G.actors.length, uniqueActors:new Set(G.actors).size,
    teamSizes:[0, 1].map(t=>G.actors.filter(a=>a.team===t).length),
    rankedFrameChecked,
    teams:[...lineups.map(x=>[...x])],
    teamOwnedCells:[0, 1].map(t=>Number(G.paint.counts?.[t] ?? 0)),
    ranked:ranked ? { winner:ranked.winner, counts:[...ranked.counts], penalties:[...ranked.penalties], time:ranked.time } : null,
    bots: bots.map(({a,team,slot,weaponId,name,family}) => {
      const turf=a.stats?.turf;
      assert.ok(Number.isFinite(turf)&&turf>=0,'missing or invalid engine paint credit');
      return {weaponId,name,family,team,slot,engineStatsTurf:round2(turf),splats:Number(a.stats?.splats||0),deaths:Number(a.stats?.deaths||0),specials:Number(a.stats?.specials||0)};
    }),
  };
}

async function main() {
  const opts=parseArgs(process.argv.slice(2));
  const tAll=performance.now();
  const weapons=await readWeaponCatalog(opts.repo);
  const tasks=buildMatchSchedule(weapons,opts);
  const numWorkers=Math.min(opts.workers,tasks.length);
  const buckets=Array.from({length:numWorkers},()=>[]);
  tasks.forEach((t,i)=>buckets[i%numWorkers].push(t));
  const results=[];
  // Regression BENCH-DET-1 (2026-12-09): one engine reused for several tasks
  // leaked state between matches, so a task's result depended on which tasks
  // the same worker ran before it (bot-ab-bench.mjs reproduction on cfd3aebd5:
  // sh:s3-roller-wide:0:a team-0 slot 0 turf 1647.29 alone, 1455.69 after
  // sh:charger:3:b). Each task now runs in its own worker thread.
  const runOne=task=>new Promise((resolve,reject)=>{
    // source-fixture.mjs uses vm.SourceTextModule, which requires this flag.
    const w=new Worker(__filename,{workerData:{repo:opts.repo,tasks:[task]},execArgv:['--experimental-vm-modules']});
    let got=false;
    w.on('message',result=>{got=true;results.push(result);});
    w.on('error',reject);
    // Review p4-pre-m9 L1: a clean exit without a result is still a failure.
    w.on('exit',code=>code===0&&got?resolve():reject(new Error(`Benchmark worker for ${task.taskId} exited ${code}${got?'':' without a result'}`)));
  });
  await Promise.all(buckets.map(async bucket=>{ for (const task of bucket) await runOne(task); }));
  assert.deepEqual(results.map(x=>x.taskId).sort(),tasks.map(x=>x.taskId).sort(),'benchmark returned incomplete or duplicate tasks');
  results.sort((a,b)=>a.taskId.localeCompare(b.taskId));
  const payload={
    schema:1, label:opts.label,...sourceIdentity(opts.repo), cohort:opts.cohort,
    measurement:'production-composed headless fallback layouts',
    smoke:opts.smoke,totalWallSec:round2((performance.now()-tAll)/1000),
    harnessSha256:createHash('sha256').update(fs.readFileSync(__filename)).digest('hex'),
    targetsSha256:opts.cohort==='declined17'?createHash('sha256').update(fs.readFileSync(TARGETS)).digest('hex'):null,
    matches:results,
  };
  fs.writeFileSync(opts.outJson,JSON.stringify(payload,null,2)+'\n');
  console.error(`[${opts.label}] ${results.length} matches in ${payload.totalWallSec}s -> ${opts.outJson}`);
}

if (!isMainThread) {
  const env=await bootEngine(workerData.repo);
  for (const task of workerData.tasks) parentPort.postMessage(runSingle8pMatch(env,task));
} else if (process.argv[1] && path.resolve(process.argv[1])===__filename) {
  await main();
}
