import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldWideRollerResumePaint, selectWideRollerPaintMode } from '../runtime/bot-ai-roller.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { readFileSync } from 'node:fs';
function fixture() {
  const target = new Proxy({}, {get(){throw Error('hidden live target read');}});
  const actor = {weapon:{id:'s3-roller-wide'},alive:true,grounded:true,groundTeam:1,hp:100,ink:100,
    lastDamage:2,pos:{x:0,y:0,z:0}};
  const G = {match:{mode:'turf'}};
  const brain = {mode:'fight',target,hasLastSeen:true,lostTimer:0.6,seeTimer:0.8,lastSeenPos:{x:0,y:0,z:12},
    _targetHidden:()=>true,path:[1,2],goalTimer:1,repath:1};
  return {actor,G,brain,target};
}
test('wide roller can resume paint using only a distant stale sighting, then fight immediately on confirmed reacquisition',()=>{
  const f=fixture();
  assert.equal(selectWideRollerPaintMode(f.brain,f.G,f.actor),true);
  assert.equal(f.brain.target,f.target);
  assert.equal(f.brain.path,null);
  assert.equal(f.brain.goalTimer,0);
  f.brain.mode='paint';
  f.brain.path=[3,4];f.brain.repath=1;f.brain.goalTimer=1;
  assert.equal(selectWideRollerPaintMode(f.brain,f.G,f.actor),true);
  assert.deepEqual(f.brain.path,[3,4]);
  assert.equal(f.brain.repath,1);
  f.brain.seeTimer=1.2;f.brain._targetHidden=()=>false;
  assert.equal(selectWideRollerPaintMode(f.brain,f.G,f.actor),false);
  assert.equal(f.brain.repath,0);
});
test('nearby, recent, visible, dangerous, ranked and non-wide contexts are untouched',()=>{
  for(const prepare of [
    f=>{f.brain.lastSeenPos.z=4;},f=>{f.brain.lostTimer=0.2;},f=>{f.brain.seeTimer=1.2;},
    f=>{f.brain.hasLastSeen=false;},f=>{f.brain._targetHidden=()=>false;},
    f=>{f.actor.lastDamage=0.1;},f=>{f.actor.groundTeam=2;},f=>{f.actor.hp=50;},
    f=>{f.actor.ink=10;},f=>{f.brain._s3Alert=1;},f=>{f.G.match.ranked={mode:'zones'};},
    f=>{f.G.match.mode='boss';},f=>{f.actor.weapon.id='roller';},
  ]){
    const f=fixture();prepare(f);
    assert.equal(shouldWideRollerResumePaint(f.brain,f.G,f.actor),false);
    assert.equal(selectWideRollerPaintMode(f.brain,f.G,f.actor),false);
    assert.deepEqual(f.brain.path,[1,2]);
    assert.equal(f.brain.goalTimer,1);
    assert.equal(f.brain.repath,1);
  }
});
test('production-composed BotBrain wires the recovery before native path selection',()=>{
  const src=adaptBuildSource('src/game/bots.js',readFileSync(new URL('../../../inkwave-public/src/game/bots.js',import.meta.url),'utf8'));
  assert.match(src,/const _wideResumePaint = selectWideRollerPaintMode\(this, G, a\)/);
  assert.match(src,/this\.target && !_wideResumePaint \? 'fight' : 'paint'/);
});

test('safe paint commitment survives neutral ground but not enemy ink or reacquisition',()=>{
  const f=fixture();
  assert.equal(selectWideRollerPaintMode(f.brain,f.G,f.actor),true);
  f.brain.mode='paint'; f.brain.path=[3,4]; f.actor.groundTeam=0;
  assert.equal(selectWideRollerPaintMode(f.brain,f.G,f.actor),true);
  assert.deepEqual(f.brain.path,[3,4]);
  f.actor.groundTeam=2;
  assert.equal(selectWideRollerPaintMode(f.brain,f.G,f.actor),false);
  assert.equal(f.brain.path,null);
  assert.equal(f.brain.repath,0);
});

test('a long-range stale sighting does not force pursuit for the entire alert interval',()=>{
  const f=fixture();
  f.brain._s3Alert=2.2;
  f.brain.lastSeenPos.z=16;
  assert.equal(selectWideRollerPaintMode(f.brain,f.G,f.actor),true);
  assert.equal(f.brain._s3Alert,2.2,'alert remains available to aim and other policies');
  f.brain.lastSeenPos.z=15.5;
  assert.equal(selectWideRollerPaintMode(f.brain,f.G,f.actor),false);
  f.brain.lastSeenPos.z=20;
  f.brain.seeTimer=1.2;
  assert.equal(selectWideRollerPaintMode(f.brain,f.G,f.actor),false);
});
