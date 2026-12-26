import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { resetTeamWipes, sampleTeamWipes, flushTeamWipeHud } from '../../local-quality/team-wipeout.mjs';
import { hudSpecialReady } from '../../local-quality/hud-snapshots.mjs';
import { findArrivalGauge, renderJumpGauge460 } from '../issue-460-gauge.mjs';
import { jumpMarkerSnapshot } from '../issue-460-marker.mjs';
import { readWorkerHudActor, applyWorkerHudActor, clearWorkerHud, presentWorkerWipeout } from '../runtime/match-worker-hud.mjs';
import { mapActorVisible, healthActorVisible, installHealthHitObserver } from '../runtime/combat-info.mjs';
import { OBSERVE_SPECIAL_READY } from '../runtime/tacticooler-gauge.mjs';

const fixture = () => {
  const G = { time: 9, scene: new THREE.Scene() }, me = { alive:true, team:0 }, round = { local: me };
  const make = () => ({ alive:true, hp:100, team:1, s3:{}, specialReady:() => true, name:'Player', color:0xaa2299 });
  const owner = make(), actor = make();
  round.actors = [me, actor];
  const step = () => applyWorkerHudActor(G, round, actor, structuredClone(readWorkerHudActor(owner, me, G.time)), THREE);
  return { G, me, round, owner, actor, step };
};

test('team wipeout is produced once in the Worker for both teams and delivered only to the HUD', () => {
  const src = readFileSync(new URL('../runtime/match-simulation.mjs', import.meta.url), 'utf8');
  const wire = src.match(/if \(!verify\) on\('team:wipeout',[\s\S]+?\n  \}\);/)[0];
  for (const team of [0,1]) {
    const actors = Array.from({length:8}, (_,i)=>({team:i>=4?1:0,alive:true}));
    const m = {actors, mode:'turf', state:'playing', time:20}, events = [], callouts = [];
    const hooks = new Map();
    runInNewContext(wire, { verify:false, m, events, on:(key,f) => hooks.set(key,f) });
    resetTeamWipes(m);
    for (const a of actors) if (a.team === team) a.alive = false;
    const emit = (name, payload) => hooks.get(name)?.(payload);
    sampleTeamWipes(m, emit);
    sampleTeamWipes(m, emit);
    assert.equal(events.length, 1);
    const [kind, wiped, sequence] = events[0];
    assert.deepEqual([kind,wiped,sequence], ['wipeout',team,1]);
    const hud = { _live:()=>true, _local:()=>actors[0], _callout:(...args)=>callouts.push(args),
      callouts:{children:[]} };
    presentWorkerWipeout(hud,m,wiped,sequence);
    presentWorkerWipeout(hud,m,wiped,sequence);
    flushTeamWipeHud(hud,m);
    assert.equal(callouts.length,1);
    assert.equal(callouts[0][1], team === 0 ? 'Your whole team is splatted' : 'The whole team is splatted');
  }
});

test('undamaged team sensor mark avoids cross-team disclosure and clears exactly at expiry or on teardown', () => {
  const { G, actor, me, round, owner, step } = fixture();
  owner.s3.revealedUntil = {0:10, 1:999};
  const attacker = {team:0,alive:true,hp:100,s3:{revealedUntil:{1:999}}};
  const row = readWorkerHudActor(attacker, me, G.time);
  assert.equal(row,false,'do not send any opposing team value');
  step();
  assert.equal(actor.s3.revealedUntil,undefined,'do not create authoritative state');
  assert.equal(mapActorVisible(actor,me,100,9),true);
  assert.equal(mapActorVisible(actor,me,100,10),false);
  owner.s3.revealedUntil = {};
  actor.s3.revealedUntil = {0:99}; // stale page ledger cannot override the default receipt
  step();
  assert.equal(mapActorVisible(actor,me,100,9),false);
  delete actor.s3.revealedUntil;
  clearWorkerHud(round);
  assert.equal(mapActorVisible(actor,me,100,9),false);
  actor.hp = 82;
  assert.equal(mapActorVisible(actor,me,100,9),true,'normal damage remains visible');
});

test('healing over a simultaneous accepted hit still shows a correctly aged HP bar; later invalid/dead replies clear it', () => {
  const { G, actor, me, round } = fixture();
  class Actor {
    constructor(){Object.assign(this,{alive:true,hp:80,team:1,s3:{}});}
    damage(value){this.hp-=value;}
    reset(){this.hp=100;}
  }
  installHealthHitObserver({Actor,G});
  const owner = new Actor();
  actor.hp=80;
  healthActorVisible(actor,me,{now:8,visible:true});
  owner.hp+=1;owner.damage(.5);actor.hp=owner.hp;
  const options = {now:9,visible:true};
  applyWorkerHudActor(G,round,actor,readWorkerHudActor(owner,me,9),THREE);
  assert.equal(actor.hp,80.5);
  assert.equal(healthActorVisible(actor,me,options),true);
  assert.equal(healthActorVisible(actor,me,{...options,now:12}),false);
  actor.alive=owner.alive=false;
  applyWorkerHudActor(G,round,actor,readWorkerHudActor(owner,me,9),THREE);
  actor.alive=true;
  assert.equal(healthActorVisible(actor,me,options),false);
});

test('real Three.js jump gauge follows bound flight progress and landing; hidden jump never renders', () => {
  const { G, actor, round, owner, step } = fixture();
  const to = new THREE.Vector3(10, 2, 11), sim = {scene:new THREE.Scene(),match:{_nativeMatchWorker:true}};
  owner.superJumpState = {phase:'flight',to};
  actor.superJumpState = {phase:'flight',to};
  owner.s3.jumpMarker460 = jumpMarkerSnapshot({progress:.25,dur:1,jumper:'Player'});
  assert.equal(renderJumpGauge460(sim,owner,owner.s3.jumpMarker460,to,owner.color,THREE),null,
    'a Worker scene does not allocate the view-only gauge');
  step();
  const gauge = findArrivalGauge(G.scene);
  assert.ok(gauge);
  assert.deepEqual(gauge.position.toArray(),[10,2.05,11]);
  assert.equal(gauge.children.find(c=>c.userData.issue460Arc).material.uniforms.uProgress.value,.75);
  owner.s3.jumpMarker460 = jumpMarkerSnapshot({progress:.5,dur:1,concealed:true});
  step();
  assert.equal(findArrivalGauge(G.scene),null);
  owner.s3.jumpMarker460 = jumpMarkerSnapshot({progress:.75,dur:1});
  step();assert.ok(findArrivalGauge(G.scene));
  owner.superJumpState = actor.superJumpState = null;
  step();assert.equal(findArrivalGauge(G.scene),null);
  clearWorkerHud(round);
});

test('HUD READY uses the correct actor and a non-mutating read, then falls back after a legacy reply', () => {
  const { G, actor, round, owner, step } = fixture();
  owner.specialReady = option => { assert.equal(option,OBSERVE_SPECIAL_READY);return false; };
  assert.equal(readWorkerHudActor(owner,{team:actor.team},G.time),false,'idle HUD shares the no-allocation scalar');
  step();
  assert.equal(hudSpecialReady(round,actor),false,'positive main-thread fallback is bypassed');
  applyWorkerHudActor(G,round,actor,null,THREE);
  assert.equal(hudSpecialReady(round,actor),true);
});

test('production composition includes read-only READY in prompt and markers without breaking mobile adapters', () => {
  const source = readFileSync(new URL('../../../inkwave-public/src/main.js', import.meta.url), 'utf8');
  const emitted = adaptBuildSource('src/main.js',source);
  assert.match(emitted, /hudSpecialReady\(m, a\)/);
  assert.match(emitted, /hudSpecialReady\(m, o\)/);
  assert.match(emitted, /import \{ hudFrameSnapshot, mobileHudSnapshot \}/);
});
