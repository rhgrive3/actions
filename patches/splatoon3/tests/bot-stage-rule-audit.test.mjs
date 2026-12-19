import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {parseArgs} from 'node:util';
import * as url from 'node:url';

const sourceURL = new URL('../../../scripts/benchmarks/bot-stage-rule-audit.mjs', import.meta.url);
const source = fs.readFileSync(sourceURL, 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function archive() {
  const data = new Map(), dirs = new Set(['/']), logs = [];
  let next = 0;
  const put = (key, value) => data.set(key, value);
  const row = (id, extra) => ({id, stage:id, mode:'clams', ticksRun:1500, actors:[], ...extra});
  const files = {
    mkdirSync(dir) { dirs.add(dir); },
    mkdtempSync(prefix) { const dir = prefix + String(++next).padStart(6, '0'); dirs.add(dir); return dir; },
    writeFileSync: put,
    appendFileSync(key, value) { put(key, (data.get(key) || '') + value); },
    readFileSync(key) { assert.ok(data.has(key), key); return data.get(key); },
    readdirSync(dir, {withFileTypes} = {}) {
      const direct = [...dirs, ...data.keys()].filter(key => key !== dir && path.dirname(key) === dir);
      return withFileTypes ? direct.map(key => ({name:path.basename(key), isDirectory:()=>dirs.has(key)}))
        : direct.map(key => path.basename(key));
    },
  };
  function spawn(_cmd, args) {
    const proc = new EventEmitter();
    queueMicrotask(() => {
      for (const t of JSON.parse(files.readFileSync(args[4]))) files.appendFileSync(args[6], JSON.stringify(row(t.id, t)) + '\n');
      proc.emit('exit', 0);
    });
    return proc;
  }
  const writeRows = (dir, shard, rows) => {
    dirs.add(dir);
    put(path.join(dir, 'rows.'+shard+'.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  };
  return {files, spawn, data, dirs, logs, row, writeRows, summary: dir => JSON.parse(data.get(path.join(dir, 'summary.json')))};
}

async function cli(argv, env, {sampler = false} = {}) {
  const process = {argv:['node', url.fileURLToPath(sourceURL), ...argv], execPath:'node', stderr:{write(){}}};
  const context = vm.createContext({
    URL, process, performance: env.performance ?? performance,
    setTimeout: env.setTimeout ?? setTimeout, clearTimeout: env.clearTimeout ?? clearTimeout,
    console:{error:(...args)=>env.logs.push(args.join(' '))},
  });
  function mod(values) {
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, {context});
  }
  const staticModules = {
    'node:fs':{default:env.files}, 'node:os':{default:os}, 'node:path':{default:path},
    'node:child_process':{spawn:env.spawn}, 'node:util':{parseArgs:opts=>parseArgs({args:argv,...opts})}, 'node:url':url,
  };
  const script = new vm.SourceTextModule(source + (sampler ? '\nexport {createSampler};\n' : ''), {
    context, identifier:sourceURL.href,
    initializeImportMeta(meta) {meta.url = sourceURL.href;},
    async importModuleDynamically(spec) {
      const imported = spec.endsWith('main-weapon-catalog-data.mjs')
        ? mod({MAIN_WEAPON_CATALOG:{records:[{id:'shooter'}]}})
        : mod({loadNativeRuleStatus:async()=>()=>({supported:true})});
      await imported.link(() => {throw Error('Unexpected dynamic dependency');});
      await imported.evaluate();
      return imported;
    },
  });
  await script.link(spec => { assert.ok(staticModules[spec], spec); return mod(staticModules[spec]); });
  await script.evaluate();
  env.exit = process.exitCode ?? 0;
  return script.namespace;
}

test('audit reruns isolate worker shards and preserve explicit legacy and archived analysis', async () => {
  const a = archive();
  a.writeRows('/audit', 2, [a.row('legacy', {})]);
  const legacy = a.data.get('/audit/rows.2.jsonl');
  await cli(['--analyze','/audit'], a);
  const old = a.data.get('/audit/summary.json');
  const args = ['--out','/audit','--stages','tidewater','--modes','clams','--seconds','1'];
  await cli([...args,'--seeds','2','--workers','2'], a);
  await cli([...args,'--seeds','1','--workers','1'], a);
  const runs = [...a.dirs].filter(p => p.startsWith('/audit/run-')).sort();
  assert.equal(a.data.get('/audit/rows.2.jsonl'), legacy);
  assert.equal(a.data.get('/audit/summary.json'), old);
  assert.equal(runs.length, 2);
  assert.deepEqual(runs.map(p => a.summary(p).matches), [2,1]);
  // Re-analyze an older exact leaf after the second run. This only regenerates
  // its summaries, and parent legacy rows still replay without child shards.
  const oldRows = a.data.get(path.join(runs[0],'rows.1.jsonl'));
  await cli(['--analyze',runs[0]], a);
  await cli(['--analyze','/audit'], a);
  assert.equal(a.summary(runs[0]).matches, 2);
  assert.equal(a.data.get(path.join(runs[0],'rows.1.jsonl')), oldRows);
  assert.equal(a.summary('/audit').matches, 1);
});

test('audit refuses ambiguous parent analysis without overwriting any evidence', async () => {
  const a = archive();
  a.dirs.add('/archive');
  a.writeRows('/archive/run-abc123', 0, [a.row('old', {})]);
  a.writeRows('/archive/run-def456', 0, [a.row('new', {})]);
  const before = [...a.data];
  await assert.rejects(cli(['--analyze','/archive'], a), /one exact run directory: .*run-abc123, .*run-def456/);
  assert.deepEqual([...a.data], before);
});

test('Clam Blitz sampler treats both baskets as objectives without fabricating match control', async () => {
  const a = archive();
  a.writeRows('/noop', 0, [a.row('placeholder', {})]);
  const {createSampler} = await cli(['--analyze','/noop'], a, {sampler:true});
  const goals = [[0, 0, 18], [0, 0, -18]];
  const G = {
    level:{spawnPads: [[0,0,-40],[0,0,40]]},
    match:{ranked:{mode:'clams', rule:{_goal:team=>goals[team]}}},
    actors:[[0,18],[0,-18],[1,-18],[1,18],[0,0]].map(([team, z], nid) =>
      ({nid,team,alive:true,pos:{x:0,y:0,z},bot:{mode:'hold'},stats:{splats:0}})),
  };
  const sample = createSampler({G}), hook = sample.hook(() => {});
  for (let tick = 0; tick <= 330; tick += 30) {
    G.time = tick / 60;
    for (const actor of G.actors) hook(actor, 1/60, false);
  }
  const out = sample.finish();
  assert.equal(out.err, null);
  assert.equal(out.objective, null, 'team holding/contestation remains unmeasured');
  assert.deepEqual(plain(out.per.map(x=>[x.objShare,x.stuckSec,x.stuckOnObjSec])), [
    [1,0,1.5], [1,0,1.5], [1,0,1.5], [1,0,1.5], [0,1.5,0],
  ]);
});

test('audit uses actual short/long exposures and keeps per-match seconds out of /min', async () => {
  const a = archive();
  function makeActor(family, control, stuckSec) {
    return {weaponId:family,family,team:0,turf:100,splats:1,deaths:1,
      ev:{movementStallTicks:30}, motion:{controllableTicks:control, wallPushTicks:30}, audit:{stuckSec}};
  }
  const rows = [
    a.row('short', {actors:[...Array(8)].map(()=>makeActor('short',1800,8))}),
    a.row('long', {ticksRun:7200,actors:[...Array(8)].map(()=>makeActor('long',7200,1))}),
    a.row('normal', {ticksRun:3600,actors:[...Array(8)].map(()=>makeActor('normal',3600,1))}),
    a.row('missing', {ticksRun:0,actors:Array.from({length:8},(_,i)=>makeActor('short',i===7?undefined:0,1))}),
  ];
  a.writeRows('/rates', 0, rows);
  await cli(['--analyze','/rates'], a);
  const data = a.summary('/rates');
  assert.deepEqual(data.byStage.map(b=>[b.key,b.movementStallTicks,b.wallPushTicks,b.stuckSec]), [
    ['long',15,15,1], ['missing',null,null,1], ['normal',30,30,1], ['short',72,60,8],
  ]);
  const short = data.byFamily.find(r=>r.key==='short');
  assert.equal(short.movementStallTicks,72,'zero exposure contributes no rate to the mean');
  assert.equal(short.wallPushTicks,60);
  const stuckFlag = data.flags.find(f=>f.kind==='stage-outlier'&&f.where==='short stuckSec');
  assert.match(stuckFlag?.detail ?? '',/^8 s\/match vs median 1 /);
  const md = a.data.get('/rates/summary.md');
  assert.match(md,/stuckSec \(s\/match\)/);
  assert.match(md,/movementStallTicks \(\/min\)/);
});

test('a failed shard and malformed JSONL preserve only completed matches, with partial coverage and a nonzero exit', async () => {
  const a = archive();
  const late = [];
  a.spawn = (_cmd, args) => {
    const proc = new EventEmitter();
    const tasks = JSON.parse(a.files.readFileSync(args[4]));
    const shard = Number(path.basename(args[4]).split('.')[1]);
    const add = (task, ticksRun, wall, control) => a.files.appendFileSync(args[6], JSON.stringify(a.row(task.id, {
      ...task, ticksRun, ranked:{counts:[10,50],winner:0}, actors:[{weaponId:'roller', family:'roller',
        ev:{wallPinEvents:wall}, motion:{controllableTicks:control, wallPushTicks:wall}}],
    })) + '\n');
    if (shard === 0) {
      setImmediate(() => {
        add(tasks[0], 600, 1, 300);
        a.files.appendFileSync(args[6], '{"id":"truncated');
        proc.emit('exit', 137);
      });
    } else if (shard === 1) {
      setTimeout(() => {
        add(tasks[0], 1800, 3, 900);
        add(tasks[1], 0, 999, 0);
        late.push(shard);
        proc.emit('exit', 0);
      }, 10);
    } else {
      queueMicrotask(() => proc.emit('error', new Error('could not spawn')));
    }
    return proc;
  };
  await cli(['--out','/audit','--stages','tidewater','--modes','tower','--seeds','6','--workers','3'], a);
  const run = [...a.dirs].find(p => p.startsWith('/audit/run-'));
  const summary = a.summary(run);
  assert.deepEqual(late,[1], 'report waits for the successful shard after the other two fail');
  assert.equal(a.exit, 1);
  assert.equal(summary.matches, 3);
  assert.deepEqual(summary.ranked.map(r => r.id), ['tidewater.tower.s0','tidewater.tower.s1','tidewater.tower.s4']);
  assert.deepEqual(summary.coverage, {expected:6, recorded:3, missing:3, malformed:1, unexpectedRows:0, invalidManifests:0, unreadableRowShards:0,
    failedShards:[{shard:0,error:'exited 137'},{shard:2,error:'could not spawn'}], partial:true});
  assert.deepEqual(summary.byFamily.map(r => [r.n,r.wallPinEvents,r.wallPushTicks]), [[3,6,12]], 'skipped/zero-exposure rows cannot deflate rates');
  assert.match(a.data.get(path.join(run,'summary.md')), /\[PARTIAL\][\s\S]*3 rows recorded \/ 6 scheduled[\s\S]*Failed shards/);
  assert.ok(a.logs.some(s=>s.includes('rows.0.jsonl:2')));
  await cli(['--analyze',run], a);
  assert.equal(a.exit, 1, 're-analysis retains the missing-task evidence in the existing manifests');
  assert.equal(a.summary(run).coverage.missing, 3);
  assert.equal(a.summary(run).matches, 3);
});

test('direct legacy analysis salvages valid rows around syntactically and structurally corrupt lines', async () => {
  const a = archive();
  a.writeRows('/legacy',0,[a.row('first', {}), null, {id:'bad-shape'}, a.row('last', {})]);
  const file = '/legacy/rows.0.jsonl';
  a.files.writeFileSync(file, a.data.get(file).replace('\nnull\n','\n{"broken":\nnull\n'));
  await cli(['--analyze','/legacy'], a);
  const summary = a.summary('/legacy');
  assert.equal(a.exit, 1);
  assert.equal(summary.matches, 2);
  assert.equal(summary.coverage.expected, null);
  assert.equal(summary.coverage.malformed, 3);
  assert.equal(summary.coverage.partial, true);
  assert.match(a.data.get('/legacy/summary.md'),/\[PARTIAL\]/);
});

test('re-analysis exposes a missing planned task even when all surviving JSONL is valid', async () => {
  const a = archive();
  a.writeRows('/one',0,[a.row('only', {seed:1})]);
  a.files.writeFileSync('/one/tasks.0.json',JSON.stringify([{id:'only',seed:1},{id:'only',seed:2}]));
  await cli(['--analyze','/one'], a);
  const summary = a.summary('/one');
  assert.equal(a.exit, 1);
  assert.equal(summary.matches, 1);
  assert.equal(summary.coverage.expected, 2);
  assert.equal(summary.coverage.missing, 1);
  assert.equal(summary.coverage.malformed, 0);
  assert.equal(summary.coverage.partial, true);
});

test('modern audit counts only the planned worker, ID and seed once, and flags unverifiable rows', async () => {
  const a = archive();
  const good = a.row('good', {seed:1, ranked:{counts:[10,50],winner:0}});
  const other = a.row('good', {seed:2, ranked:{counts:[20,50],winner:1}});
  const unverified = a.row('unverified', {seed:3, ranked:{counts:[30,50],winner:1}});
  a.files.writeFileSync('/modern/tasks.0.json', JSON.stringify([{id:good.id,seed:good.seed},{id:other.id,seed:other.seed}]));
  a.files.writeFileSync('/modern/tasks.2.json', '{"cannot be read":');
  a.files.writeFileSync('/modern/tasks.3.json', JSON.stringify([{id:'missing-seed'}]));
  a.writeRows('/modern', 0, [good, good, other, a.row('good', {seed:999}), a.row('unknown', {seed:4})]);
  a.writeRows('/modern', 1, [good, a.row('orphan', {seed:5})]);
  a.writeRows('/modern', 2, [unverified, unverified, good]);
  await cli(['--analyze','/modern'], a);
  const summary = a.summary('/modern');
  assert.equal(a.exit, 1);
  assert.equal(summary.matches, 3, 'two verified results for distinct seeds plus one salvageable row from the damaged shard');
  assert.deepEqual(summary.ranked.map(r => [r.id, r.counts[0]]), [['good',10],['good',20],['unverified',30]]);
  assert.deepEqual(summary.coverage, {expected:null, recorded:3, missing:0, malformed:0,
    unexpectedRows:7, invalidManifests:2, unreadableRowShards:0, failedShards:[], partial:true});
  assert.match(a.data.get('/modern/summary.md'), /7 unplanned or duplicate rows, 2 unreadable manifests/);

  a.writeRows('/legacy',0,[good,other]);
  await cli(['--analyze','/legacy'], a);
  assert.equal(a.exit, 0);
  assert.equal(a.summary('/legacy').matches,2,'no manifest cannot establish that a legacy row is unplanned');
});

test('unreadable result shards do not abort other reports; failed sampling keeps the battle result but marks it partial', async () => {
  const a = archive();
  a.writeRows('/saved',0,[a.row('good', {seed:1})]);
  a.writeRows('/saved',1,[a.row('lost', {seed:2})]);
  a.files.writeFileSync('/saved/tasks.0.json', JSON.stringify([{id:'good',seed:1}]));
  a.files.writeFileSync('/saved/tasks.1.json', JSON.stringify([{id:'lost',seed:2}]));
  const read = a.files.readFileSync;
  a.files.readFileSync = (key) => {
    if (key === '/saved/rows.1.jsonl') throw new Error('I/O error');
    return read(key);
  };
  await cli(['--analyze','/saved'], a);
  const saved = a.summary('/saved');
  assert.equal(a.exit,1);
  assert.equal(saved.matches,1);
  assert.deepEqual(saved.missing,['lost']);
  assert.equal(saved.coverage.unreadableRowShards,1);
  assert.match(a.data.get('/saved/summary.md'),/1 unreadable result shards/);

  a.writeRows('/sampler',0,[a.row('played', {samplerErr:'failed sampling\nstack'})]);
  await cli(['--analyze','/sampler'], a);
  const sampler = a.summary('/sampler');
  assert.equal(a.exit,1);
  assert.equal(sampler.matches,1);
  assert.deepEqual(sampler.samplerErrors,[{id:'played',err:'failed sampling'}]);
  assert.equal(sampler.coverage.partial,true);
  assert.match(a.data.get('/sampler/summary.md'),/Sampler errors\n- played: failed sampling/);
});

test('a wedged shard is killed at its deadline and reported as a failed shard', async () => {
  const a = archive();
  const killed = [];
  const realSetTimeout = setTimeout;
  a.spawn = (_cmd, args) => {
    const proc = new EventEmitter();
    const shard = Number(path.basename(args[4]).split('.')[1]);
    proc.kill = (sig) => { killed.push([shard, sig]); realSetTimeout(() => proc.emit('exit', null, sig), 0); return true; };
    if (shard === 0) realSetTimeout(() => proc.emit('exit', 0), 0);
    return proc; // shard 1 never exits on its own
  };
  const t0 = Date.now();
  await cli(['--out','/audit','--stages','tidewater','--modes','tower','--seeds','2','--workers','2','--shard-timeout','0.05'], a);
  const run = [...a.dirs].find(p => p.startsWith('/audit/run-'));
  const summary = a.summary(run);
  assert.deepEqual(killed, [[1, 'SIGKILL']]);
  assert.equal(a.exit, 1);
  assert.equal(summary.coverage.failedShards.length, 1);
  assert.equal(summary.coverage.failedShards[0].error, 'timed out after 0.05s');
  assert.ok(Date.now() - t0 < 5000, 'does not wait for the wedged shard');
});

test('shard deadlines never feed Node an overflowing timer, and invalid durations do not spawn', async () => {
  const max = 2 ** 31 - 1;
  const args = ['--out','/audit','--stages','tidewater','--modes','tower','--seeds','1','--workers','1'];
  for (const [duration, wait] of [
    [['--shard-timeout','2147484'], 2147484000], [['--seconds','214748.4'], 2147604000],
  ]) {
    const a = archive();
    const delays = [], signals = [];
    let now = 0;
    a.performance = {now:()=>now};
    a.setTimeout = (callback, delay) => {
      delays.push(delay);
      const handle = {cleared:false};
      queueMicrotask(() => {
        if (!handle.cleared) {
          // What Node would do with an out-of-range delay.
          now += delay > max ? 1 : delay;
          callback();
        }
      });
      return handle;
    };
    a.clearTimeout = handle => { handle.cleared = true; };
    a.spawn = () => {
      const proc = new EventEmitter();
      proc.kill = signal => { signals.push([signal, now]); queueMicrotask(() => proc.emit('exit',null,signal)); return true; };
      return proc;
    };
    await cli([...args,...duration], a);
    assert.deepEqual(delays, [max, wait - max], 'the second chunk waits for the actual remainder');
    assert.deepEqual(signals, [['SIGKILL', wait]]);
    assert.equal(a.exit, 1);
  }
  for (const option of [['--shard-timeout','1e307'],['--shard-timeout','0'],['--seconds','Infinity']]) {
    const a = archive();
    a.spawn = () => assert.fail('invalid timeout should not start workers');
    await assert.rejects(cli([...args,...option], a), new RegExp(option[0]));
    assert.ok(![...a.dirs].some(d => d.startsWith('/audit/run-')));
  }
});

test('a normal exit already pending when the timer fires is not mislabeled a timeout', async () => {
  const a = archive();
  let attempted = 0;
  a.spawn = (_cmd, args) => {
    const proc = new EventEmitter();
    const [task] = JSON.parse(a.files.readFileSync(args[4]));
    a.files.appendFileSync(args[6], JSON.stringify(a.row(task.id, task)) + '\n');
    proc.kill = () => { attempted++; queueMicrotask(() => proc.emit('exit',0,null)); return false; };
    return proc;
  };
  await cli(['--out','/audit','--stages','tidewater','--modes','tower','--seeds','1','--workers','1','--shard-timeout','0.01'], a);
  const run = [...a.dirs].find(p => p.startsWith('/audit/run-'));
  assert.equal(attempted, 1);
  assert.equal(a.summary(run).matches, 1);
  assert.equal(a.summary(run).coverage.partial, false);
  assert.equal(a.exit, 0);
});
