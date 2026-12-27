import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture } from './source-fixture.mjs';
import { senderExports, installSender } from './match-worker-wire-fixture.mjs';
import { trackWorkerCompactCanopy } from '../runtime/audio/worker-canopy.mjs';

const compact = 's3-shelter-compact';
const kits = [compact, compact + '-01', compact + '-02'];
const source = readFileSync(new URL('../runtime/match-simulation.mjs', import.meta.url), 'utf8');
const at = source.indexOf("  if (!verify)\n    for (const name of [\n      'team:signal',");
const end = source.indexOf('  m.actors.forEach(({ character: ch }, index) => {', at);
assert.ok(at >= 0 && end > at, 'exercise the Worker’s actual event forwarding and cue installation');
const eventSetup = source.slice(at, end);

async function stage(audio, weapon) {
  const f = await fixture({ fullRuntime: true, productionComposition: true,
    realProjectiles: true, vmMathRandom: () => .5, adaptRuntime: adaptBuildSource,
    extraExports: `
      ${senderExports}
      export { installWeaponAudioRuntime } from './patches/splatoon3/runtime/audio/runtime.mjs';
      export { trackWorkerCompactCanopy } from './patches/splatoon3/runtime/audio/worker-canopy.mjs';
      export { workerEventRow } from './patches/splatoon3/runtime/match-bridge.mjs';
      export { present } from './patches/splatoon3/runtime/match-view.mjs';
    ` });
  const { G, THREE } = f, sounds = [];
  G.audio = audio ? {
    ctx: {}, play() {}, playWeapon(id,event,options) { sounds.push([id,event,options.volume]); },
  } : { play() {}, loop() {}, weaponBank: () => ({ realOnly: true }) };
  if (audio) f.installWeaponAudioRuntime(f.installedRuntime);
  G.physics.segment = (_a, _b, hit) => { hit.hit = false; return hit; };
  const actor = f.make(weapon), ch = actor.character;
  actor.form = 'kid'; actor.isLocal = true; actor.grounded = true; actor.slot = 0;
  ch.root = new THREE.Object3D(); ch.visible = true;
  ch.setVisible = value => { ch.visible = ch.root.visible = value; };
  ch.update = () => {};
  G.scene = new THREE.Scene();
  G.rig = { yaw: 0, pitch: 0 }; G.input = {};
  G.game = { settings: {}, s3Clock: new f.FixedClock() };
  Object.assign(G.match, { mode: 'turf', state: 'playing', local: actor, actors: G.actors, time: 120, stateT: 60 });
  G.game.match = G.match;
  Object.assign(G.paint, { _workerDirty: new Set(), grid: new Uint8Array(1), counts: [0, 0], version: 0, clock: 0, useFixedPaintClock() {} });
  G.projectiles._draw = () => {}; G.projectiles._syncChargingSights = () => {};
  return {f,G,actor,sounds, step(fire) { actor.ink=100;actor.intent.fire=fire;f.tick(actor); } };
}

function wire({f,G},t){
  const {port1,port2}=new MessageChannel(),events=[];
  t.after(()=>{port1.close();port2.close();});
  const self={postMessage:(...args)=>port1.postMessage(...args)};
  const context=installSender(f,self,events);
  Object.assign(context,{m:G.match,game:G.game});
  runInNewContext(eventSetup,context);
  assert.equal(receiveMessageOnPort(port2)?.message.type,'boot');
  let id=0;
  return async count=>{
    await self.onmessage({data:{type:'step',id:++id,count}});
    const data=receiveMessageOnPort(port2)?.message;
    assert.equal(data?.type,'frame',data?.message);
    return data;
  };
}

async function exercise(t, weapon) {
  const off=await stage(true,weapon), worker=await stage(false,weapon), page=await stage(true,weapon);
  const send=wire(worker,t);
  const open = s => !!s.actor.weaponRunner.catalogState?.canopy?.open;
  // Include an open+close inside one reply, not merely two visible snapshots.
  const batches=[[[200,true],[200,false]],[[20,true]],[[10,false]]];
  const displayed=[];
  for (const steps of batches) {
    let n=0;
    for (const [length,fire] of steps) for (let i=0;i<length;i++) {
      off.step(fire);worker.step(fire);n++;
      assert.equal(open(off),open(worker));
    }
    const packet=await send(n);
    page.f.present(page.G,page.G.match,packet,false);
    displayed.push(open(page));
    assert.equal(open(page),open(worker));
  }
  const heard=page.sounds.length;
  const idle=await send(0);
  page.f.present(page.G,page.G.match,idle,false);
  assert.equal(page.sounds.length,heard,'a snapshot without events never replays an old edge');
  return {off:off.sounds, on:page.sounds, displayed,
    offWeapon:off.actor.weapon, workerWeapon:worker.actor.weapon};
}

const edge = row => row[1] === 'open' || row[1] === 'close';
const fire = row => row[1] === 'fire';
for (const weapon of kits) test(`${weapon}: actual inputs replay the four catalogue aperture cues exactly once`, async t => {
  const run = await exercise(t, weapon);
  assert.equal(run.workerWeapon.id, weapon);
  assert.equal(run.offWeapon.variantOf ?? compact, compact);
  assert.equal(run.workerWeapon.variantOf ?? compact, compact);
  assert.deepEqual(run.displayed,[false,true,false]);
  assert.deepEqual(run.off.filter(edge),[
    [compact,'open',.7],[compact,'close',.6],[compact,'open',.7],[compact,'close',.6],
  ]);
  assert.deepEqual(run.on,run.off);
  assert.equal(run.on.filter(fire).length,9);
  assert.ok(run.on.every(row=>row[1]!=='purge'),'no compact kit launches a canopy');
});

test('a noncompact catalogue Brella retains its Worker ordinary fire without new aperture or purge cues', async t => {
  const run=await exercise(t,'s3-shelter-normal');
  assert.notEqual(run.workerWeapon.id,compact);
  assert.ok(run.off.some(edge),'cover a real noncompact opening');
  assert.ok(run.on.length > 0 && run.on.every(fire));
  assert.deepEqual(run.on,run.off.filter(fire));
});

for (const weapon of kits) test(`${weapon}: invalidated and reset cues are discarded`,()=>{
  const a={weapon:{id:weapon},alive:true,form:'kid',weaponRunner:{
    update(open){this.catalogState={canopy:{open}};return 'result';},
    reset(){this.catalogState=null;return 'reset';},
  }},calls=[];
  const emit=(name, {event})=>calls.push([name,event]);
  trackWorkerCompactCanopy(a,emit);
  const r=a.weaponRunner;
  assert.equal(r.update(true),'result');r.update(true);
  a.alive=false;r.update(false);
  a.alive=true;assert.equal(r.reset(),'reset');r.update(false);r.update(true);
  a.specialActive={};r.update(false);
  a.specialActive=null;r.update(false);
  a.form='squid';r.update(true);a.form='kid';r.update(false);
  a.weapon={id:'s3-shelter-normal'};r.update(true);r.update(false);
  assert.deepEqual(calls,[['weapon:canopy','open'],['weapon:canopy','open']]);
  const n = {weapon:{id:'s3-shelter-normal',variantOf:compact},weaponRunner:{update(){}}},update=n.weaponRunner.update;
  trackWorkerCompactCanopy(n,emit);
  assert.equal(n.weaponRunner.update,update,'other weapon runners are not instrumented');
});
