import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadingBudget, prepareLoading, finalizeLoadingWorker, WORKER_BUDGET_BYTES, REVISION_BUDGET_BYTES } from '../adapter.mjs';
const root=path.resolve('.ci-scratch/offline-diagnostic');fs.mkdirSync(root,{recursive:true});
function fixture(t){const dir=fs.mkdtempSync(path.join(root,'case-'));fs.writeFileSync(path.join(dir,'index.html'),'<html></html>');t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
const plan=()=>({assets:{},precache:[],assetBytes:0,precacheBytes:0});
test('default worker allows 50MiB per revision and retains the independent 48MiB body and 192KiB script limits', t=>{
  const dir=fixture(t);finalizeLoadingWorker(dir,'a'.repeat(64),plan());
  assert.equal(REVISION_BUDGET_BYTES,50*1024*1024);
  const worker=fs.readFileSync(path.join(dir,'sw.js'),'utf8');
  assert.match(worker,/MAX_REVISION_BYTES = 50 \* 1024 \* 1024/);
  assert.match(worker,/MAX_ASSET_BYTES = 48 \* 1024 \* 1024/);
  // A 96 KiB worker is above the old 69 KiB limit but must now build cleanly.
  const accepted=finalizeLoadingWorker(dir,'a'.repeat(64),plan(),s=>s+' '.repeat(96*1024));
  assert.ok(accepted.workerBytes>69*1024 && accepted.workerBytes<WORKER_BUDGET_BYTES);
  assert.throws(()=>finalizeLoadingWorker(dir,'a'.repeat(64),plan(),s=>s+' '.repeat(WORKER_BUDGET_BYTES)),/192 KiB/);
});
function budgetFixture(t) {
  const dir=fixture(t);
  const write=(rel,body,bytes)=>{
    const file=path.join(dir,rel);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,body);
    if(bytes!==undefined)fs.truncateSync(file,bytes);
  };
  write('index.html','<!doctype html><body><script type="module" src="./patches/splatoon3/bootstrap.mjs"></script><script>if ("serviceWorker" in navigator && location.protocol === "https:") {}</script></body>');
  write('src/main.js',fs.readFileSync(new URL('../../../inkwave-public/src/main.js',import.meta.url)));
  for(const rel of ['src/world/props.js','src/world/stages/index.js','patches/splatoon3/profile.json','patches/local-quality/assets/loading/arena.webp'])write(rel,'');
  return {dir,write};
}
test('production admission accepts exactly 50MiB with the 512KiB reserve; counted on-demand assets do not affect core precache', t=>{
  const baseline=prepareLoading(budgetFixture(t).dir,[]);
  const left=50*1024*1024-512*1024-baseline.assetBytes;
  const candidate=budgetFixture(t);
  const rels=['assets/gp/first.png','assets/gp/second.png'];
  const first=Math.floor(left/2);
  candidate.write(rels[0],'',first);
  candidate.write(rels[1],'',left-first);
  const atLimit=prepareLoading(candidate.dir,[]);
  assert.equal(atLimit.assetBytes,50*1024*1024-512*1024);
  assert.deepEqual(atLimit.precache,baseline.precache);
  assert.equal(atLimit.precacheBytes,baseline.precacheBytes);
  assert.deepEqual(rels.map(rel=>atLimit.assets[rel][0]),[first,left-first]);
  const excess=budgetFixture(t);
  excess.write(rels[0],'',first);
  excess.write(rels[1],'',left-first+1);
  assert.throws(()=>prepareLoading(excess.dir,[]),/production payload budget exceeded .*declared 52428801\/52428800 bytes/);
});
test('production still rejects a core precache one byte above the unchanged 24MiB limit', t=>{
  const baseline=prepareLoading(budgetFixture(t).dir,[]);
  const fixture=budgetFixture(t);
  fixture.write('assets/lightmaps/fixture.png','',24*1024*1024-baseline.precacheBytes+1);
  assert.throws(()=>prepareLoading(fixture.dir,[]),/production payload budget exceeded \(precache 25165825\/25165824,/);
});
test('explicit diagnostic mode changes only declared worker/revision budgets', t=>{
  const dir=fixture(t),p=plan();p.budget={mode:'diagnostic-unminified',precache:32*1024*1024,revision:64*1024*1024,worker:256*1024};
  assert.deepEqual(loadingBudget(true),p.budget);
  assert.deepEqual(loadingBudget(),{mode:'production',precache:24*1024*1024,revision:50*1024*1024,worker:192*1024});
  const result=finalizeLoadingWorker(dir,'b'.repeat(64),p,s=>s+' '.repeat(WORKER_BUDGET_BYTES));
  assert.ok(result.workerBytes>WORKER_BUDGET_BYTES && result.workerBytes<256*1024);
  const worker=fs.readFileSync(path.join(dir,'sw.js'),'utf8');
  assert.match(worker,/MAX_REVISION_BYTES = 67108864/);
  assert.match(worker,/MAX_ASSET_BYTES = 67108864/);
  assert.throws(()=>finalizeLoadingWorker(dir,'b'.repeat(64),p,s=>s+' '.repeat(256*1024)),/256 KiB/);
});
