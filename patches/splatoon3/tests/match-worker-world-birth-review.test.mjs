import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { createPrior, createSmoother } from '../runtime/match-smooth.mjs';
import { restore, workerEventRow, takeWorkerBombBirth } from '../runtime/match-bridge.mjs';
import { adaptVisualAudioQueue } from '../../local-quality/visual-audio-queue-adapter.mjs';

const viewSource = readFileSync(new URL('../runtime/match-view.mjs', import.meta.url), 'utf8');
const applyBombs = Function('_oldBombs','restore','THREE','return ('+
  viewSource.slice(viewSource.indexOf('function bombs('), viewSource.indexOf('// A reply can cover')) + ')')
  (createPrior('_workerBomb'),restore,THREE);
const inputFx = readFileSync(new URL('../../../inkwave-public/src/fx/fxHooks.js', import.meta.url), 'utf8');
const vx = x => new THREE.Vector3(x, 1, 2);

test('normal bomb is not drawn before its actual fixed-step release inside a multi-tick reply', () => {
  const actor = { pos: vx(3) }, other = {};
  const b = { _workerBomb:7, pos: vx(4), kind: 'bomb', owner: actor, age: 0,
    mesh: { position: vx(4), visible: true } };
  const shots = { bombs: [], list: [] }, births = new WeakMap();
  const smoother = createSmoother({ actors: [] }, shots);
  smoother.record(100);
  shots.bombs.push(b);
  const throwFx = { actor, pos: b.pos.clone() };
  workerEventRow('bomb:throw', throwFx, [actor, other], shots, 103, births);
  assert.deepEqual(takeWorkerBombBirth(births, b), [103, [4,1,2]]);
  assert.equal(takeWorkerBombBirth(births, b), undefined, 'do not send birth in every snapshot');
  workerEventRow('bomb:throw', throwFx, [actor, other], shots, 103, births);
  const birth = takeWorkerBombBirth(births, b);
  b.pos.setX(10); throwFx.pos.setX(-100);
  applyBombs({projectiles:shots,actors:[actor]}, {bombs:[{id:7,owner:0,body:{pos:{xyz:[10,1,2]}},birth}]});
  smoother.record(106);
  smoother.draw(103);
  assert.equal(b.mesh.visible, false, 'shown tick is 102, before release at 103');
  smoother.draw(104);
  assert.equal(b.mesh.visible, true);
  assert.equal(b.mesh.position.x, 4, 'shown tick 103 is the emitted initial position');
  smoother.draw(105);
  assert.equal(b.mesh.position.x, 6, 'shown tick 104 starts interpolation only after release');
  smoother.settle();
  assert.equal(b.mesh.position.x, 10);
  assert.equal(b.pos.x, 10, 'authoritative position remains unchanged');
  const first = createSmoother({actors:[]},shots);
  b._workerBombBirth[0]=106;
  first.record(106);
  first.draw(106);
  assert.equal(b.mesh.visible,false,'the very first snapshot also observes the earlier presentation tick');
  first.draw(107);
  assert.equal(b.mesh.visible,true);
});
test('bomb event cannot attach a stale, ghost, nonstandard or other-owner projectile', () => {
  const actor = { pos: vx(0) }, births = new WeakMap();
  for (const row of [{ghost:true}, {age:1}, {kind:'storm'}, {owner:{}}, {}]) {
    const b = {kind:'bomb',age:0,owner:actor,pos:vx(0),...row};
    workerEventRow('bomb:throw', {actor}, [actor], {bombs:[b]}, 13, births);
    const birth = takeWorkerBombBirth(births,b);
    assert.equal(row.ghost || row.age || row.kind || row.owner ? birth : birth?.[0],
      row.ghost || row.age || row.kind || row.owner ? undefined : 13);
  }
});
test('Super Jump grows the launch effect at the emitted location despite later poses in the same reply', () => {
  const launches = [], fx = adaptVisualAudioQueue('src/fx/fxHooks.js', inputFx);
  const hook = fx.split('\n').find(line => line.includes("sub('superjump',"));
  const method = fx.match(/  _superjump\(a, phase[^)]*\) \{[\s\S]*?\n  \}/)[0];
  const onFlight = Function('sub', hook);
  const world = { _state: () => ({}), _bump() {}, fx: { superJumpLaunch(p) { launches.push(p.toArray()); } } };
  world._superjump = Function('return ({'+method+'})._superjump')();
  let deliver;
  onFlight.call(world, (k, f) => { assert.equal(k, 'superjump'); deliver = f; });
  const actor = { pos: vx(-5), color: new THREE.Color() };
  const record = workerEventRow('superjump', {actor,phase:'flight',to:vx(20)}, [actor], null, 36, new WeakMap());
  actor.pos.setX(8);
  const replay = { actor }; restore(replay, structuredClone(record[1].body), THREE);
  deliver(replay);
  deliver({ actor, phase:'flight' }); // non-Worker event still uses actual actor position.
  deliver({ actor, phase:'charge' }); // no extra launch.
  assert.deepEqual(launches,[[-5,1,2],[8,1,2]]);
  assert.equal(actor.pos.x,8,'FX uses the emission, not a temporary mutation of the actual actor');
  assert.equal(replay.to.x,20, 'destination cue still uses the destination');
});
