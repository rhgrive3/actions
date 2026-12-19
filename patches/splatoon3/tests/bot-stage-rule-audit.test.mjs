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
  const context = vm.createContext({
    URL,
    console:{error:(...args)=>env.logs.push(args.join(' '))},
    process:{argv:['node', url.fileURLToPath(sourceURL), ...argv], execPath:'node', stderr:{write(){}}},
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
