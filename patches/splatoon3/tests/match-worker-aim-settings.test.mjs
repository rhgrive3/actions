import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { fixture } from '../../reliability/tests/controls-fixture.mjs';
import { migrateAimProfiles, applyAimSettingsChange } from '../../local-quality/aim-profile.mjs';
import { sampleInput, installInput } from '../runtime/match-bridge.mjs';
import { createWorkerAimSettingsDelta, applyWorkerAimSettingsDelta } from '../runtime/match-aim-settings.mjs';

const simulation = fs.readFileSync(new URL('../runtime/match-simulation.mjs', import.meta.url), 'utf8');
const stepSource = simulation.slice(simulation.indexOf('function step('), simulation.indexOf('function snapshotSpecial('));
const tick = 1/60;
test('changing the active aim profile changes the same live native input on both owners', async () => {
  const host = await fixture({ production: true }), worker = await fixture({ production: true });
  const pageInput = new host.Input({}), input = Object.create(worker.Input.prototype);
  const pad = { index: 0, id: 'right stick', connected: true, mapping: 'standard', axes: [0,0,.81,.15],
    buttons: Array.from({length:17}, () => ({pressed:false, value:0})) };
  host.setPads([pad]);
  pageInput.pollPad();
  pageInput.lastDevice = 'pad';
  host.G.settings = migrateAimProfiles({...host.DEFAULT_SETTINGS, aimAssist:0, padSensitivity:0, gyro:false}, host.DEFAULT_SETTINGS);
  worker.G.settings = structuredClone(host.G.settings);
  const { G } = worker;
  G.input = input;
  G.game = { s3Clock: {ticks:0} };
  function controller(f,input) {
    const a = f.make('shooter'), rig = { yaw:0, pitch:0, mapK:0, mode:'follow', target:a };
    const c = new f.PlayerController(a, rig, input);
    c.enabled = true;
    c.computeAim = () => {};
    Object.assign(f.G,{rig,mode:'match',actors:[a]});
    f.G.match = {controller:c, local:a, actors:[a]};
    return c;
  }
  const page = controller(host,pageInput), replica = controller(worker,input);
  const turn = c => {
    const {yaw,pitch} = c.rig;
    c.update(tick);
    return [c.rig.yaw-yaw, c.rig.pitch-pitch];
  };
  let aim;
  const runWorker = vm.runInNewContext(stepSource+'\nstep', {
    G, installInput, diagnosticRandom:null, camera() {}, applyWorkerAimSettingsDelta,
    runSimulation() { aim = turn(replica); },
  });
  let id = 0;
  const delta = createWorkerAimSettingsDelta();
  const compare = expectSign => {
    const packet = structuredClone({ id:++id, baseTick:0, time:0, dt:tick, count:1, camera:{mode:'other'},
      input:sampleInput(pageInput,false), aimSettings:delta(host.G.settings) });
    const want = turn(page);
    runWorker(packet);
    assert(Math.sign(want[0]) === expectSign);
    assert.deepEqual(aim,want);
    return packet.aimSettings;
  };
  assert.equal(compare(-1).invertX,false);
  applyAimSettingsChange(host.G.settings,{masterVolume:.3});
  assert.equal(compare(-1),undefined);
  applyAimSettingsChange(host.G.settings,{invertX:true,padSensitivity:5});
  assert.deepEqual(compare(1),{invertX:true,padSensitivity:5});
  assert.equal(compare(1),undefined);
  applyAimSettingsChange(host.G.settings,{aimProfile:'handheld'});
  const third = compare(-1);
  assert.equal(third.invertX,false);
  assert.equal(third.padSensitivity,0);
});

test('aim delta is sparse and primitive-only, and clears a retired legacy gain', () => {
  const delta = createWorkerAimSettingsDelta();
  const host = { padSensitivity:5, padLegacyGain:2.9, gyro:false, resolution:0.8 };
  const first = delta(host);
  assert.deepEqual(first,{padSensitivity:5,padLegacyGain:2.9,gyro:false});
  host.resolution = 0.9;
  assert.equal(delta(host),undefined);
  delete host.padLegacyGain;
  const clear = structuredClone(delta(host));
  assert.deepEqual(clear,{padLegacyGain:undefined});
  assert.equal(first.padLegacyGain,2.9,'an older queued packet keeps its own values');
  const receiver = {...first, resolution:0.5};
  applyWorkerAimSettingsDelta(receiver,{...clear,resolution:1,invertX:{bad:true}});
  assert.deepEqual(receiver,{padSensitivity:5,padLegacyGain:undefined,gyro:false,resolution:0.5});
});
