import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import { assertRoster,buildMatchSchedule,normalizeWeaponCatalog } from '../benchmarks/bot-4v4-paint.mjs';
import { MAIN_WEAPON_CATALOG } from '../../patches/splatoon3/runtime/main-weapon-catalog-data.mjs';

const weapons=normalizeWeaponCatalog(MAIN_WEAPON_CATALOG.records);
const script=fileURLToPath(new URL('../benchmarks/bot-4v4-paint.mjs',import.meta.url));
const repo=fileURLToPath(new URL('../../',import.meta.url));
const opts={cohort:'declined17',smoke:false,seconds:45,zonesSeconds:45};

test('4v4 roster rejects duplicate objects or IDs and uneven teams',()=>{
  const roster=Array.from({length:8},(_,id)=>({team:id<4?0:1,nid:String(id)}));
  const validate=a=>assertRoster(a,row=>row.nid);
  validate(roster);
  assert.throws(()=>validate(roster.flatMap(a=>[a,a])),/eight entries/);
  assert.throws(()=>validate([...roster.slice(0,7),roster[0]]),/duplicate references/);
  assert.throws(()=>validate([...roster.slice(0,7),{...roster[7],nid:roster[0].nid}]),/duplicate IDs/);
  assert.throws(()=>validate([...roster.slice(0,7),{...roster[7],team:0}]),/four entries/);
});

test('catalog normalization adds the legacy scoped charger exactly once without mutation',()=>{
  const records=[{id:'shooter',family:'shooter'}];
  const normalized=normalizeWeaponCatalog(records);
  assert.equal(records.length,1);
  assert.equal(normalized.filter(w=>w.id==='charger_scope').length,1);
  assert.deepEqual(normalizeWeaponCatalog(normalized),normalized);
});

test('catalog schedule has distinct lineups and equal Turf trials per weapon and side',()=>{
  for (let n=8;n<=100;n++) {
    const catalog=Array.from({length:n},(_,i)=>({id:'weapon'+i,family:'family'+(i%3)}));
    const options={...opts,cohort:'catalog'};
    const tasks=buildMatchSchedule(catalog,options);
    assert.deepEqual(buildMatchSchedule(catalog,options),tasks);
    const turf=tasks.filter(t=>t.mode==='turf');
    const zones=tasks.filter(t=>t.mode==='zones');
    assert.equal(turf.length,n%4===0?n/4:n%2===0?n/2:n);
    assert.equal(zones.length,5);
    assert.equal(new Set(tasks.map(t=>t.taskId)).size,tasks.length);
    for (const t of tasks) {
      assert.equal(t.team0.length,4);
      assert.equal(t.team1.length,4);
      assert.equal(new Set([...t.team0,...t.team1]).size,8);
    }
    for (const {id} of catalog) {
      assert.equal(turf.filter(t=>t.team0.includes(id)).length,turf.length*4/n);
      assert.equal(turf.filter(t=>t.team1.includes(id)).length,turf.length*4/n);
    }
  }
  const catalogOptions={...opts,cohort:'catalog'};
  assert.throws(()=>buildMatchSchedule(weapons.slice(0,7),catalogOptions),/at least eight/);
  assert.throws(()=>buildMatchSchedule([...weapons, weapons[0]],catalogOptions),/duplicate catalog/);
});

test('declined cohort uses only the 17 selected weapons with balanced mirrored sides',()=>{
  const expected=JSON.parse(fs.readFileSync(new URL('../benchmarks/bot-4v4-declined17.json',import.meta.url),'utf8'));
  const tasks=buildMatchSchedule(weapons,opts);
  assert.equal(tasks.length,34);
  assert.deepEqual(new Set(tasks.flatMap(t=>[...t.team0,...t.team1])),new Set(expected.map(row=>row[0])));
  assert.ok(tasks.every(t=>t.mode==='turf'&&t.durationSec===45&&t.team0.length===4&&t.team1.length===4));
  for(let i=0;i<tasks.length;i+=2){
    const [a,b]=tasks.slice(i,i+2);
    assert.equal(a.stageId,b.stageId);
    assert.equal(a.seed,b.seed);
    assert.deepEqual(a.team0,b.team1);
    assert.deepEqual(a.team1,b.team0);
  }
});

test('production-composed Turf and Zones smoke both keep exactly eight registered actors',()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'inkwave-bot-4v4-'));
  try {
    const file=path.join(temp,'receipt.json');
    const r=spawnSync(process.execPath,[script,'--repo',repo,'--smoke','--seconds','0.2','--zones-seconds','0.2','--workers','1','--out-json',file],{encoding:'utf8',timeout:120_000});
    assert.equal(r.status,0,r.error?.message??r.stderr);
    const receipt=JSON.parse(fs.readFileSync(file,'utf8'));
    assert.equal(receipt.smoke,true);
    assert.deepEqual(receipt.matches.map(m=>m.mode),['turf','zones']);
    for(const m of receipt.matches){
      assert.equal(m.rosterEntries,8);
      assert.equal(m.uniqueActors,8);
      assert.deepEqual(m.teamSizes,[4,4]);
      assert.equal(m.ticksRun,12);
      assert.equal(m.rankedFrameChecked,m.mode==='zones');
      assert.equal(m.bots.length,8);
      assert.ok(m.bots.every(row=>Number.isFinite(row.engineStatsTurf)));
    }
  } finally {fs.rmSync(temp,{recursive:true,force:true});}
});
