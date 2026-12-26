import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleInput, installInput } from '../../splatoon3/runtime/match-bridge.mjs';
import { resetPlatformInput } from '../../local-quality/platform-input.mjs';
import { fixture } from './controls-fixture.mjs';

const dt = 1 / 60;
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);
async function harness() {
  const page = await fixture({ production: true }), worker = await fixture({ production: true });
  const hostInput = new page.Input({});
  // The dedicated worker has a composed Input prototype but no physical devices.
  const workerInput = Object.create(worker.Input.prototype);
  const pad = {
    index: 0, id: 'same controller', connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
  };
  page.setPads([pad]);
  hostInput.pollPad();
  hostInput.lastDevice = 'pad';
  const bind = (f, input) => {
    const actor = f.make('shooter'), rig = { yaw: 0, pitch: 0, mapK: 0, mode: 'follow', target: actor };
    const controller = new f.PlayerController(actor, rig, input);
    controller.enabled = true;
    controller.computeAim = () => {};
    Object.assign(f.G, { rig, mode: 'match', actors: [actor], settings: { ...f.DEFAULT_SETTINGS, aimAssist: 0 } });
    return { actor, rig, controller };
  };
  const host = bind(page, hostInput), replica = bind(worker, workerInput);
  const step = ({ actor, rig, controller }) => {
    const { yaw, pitch } = rig;
    controller.update(dt);
    return [actor.intent.move.length(), rig.yaw - yaw, rig.pitch - pitch, actor.intent.fire, actor.intent.squid];
  };
  function poll(axes, trigger = 0) {
    pad.axes = axes;
    for (const i of [6, 7]) pad.buttons[i] = { pressed: trigger > .3, value: trigger };
    hostInput.pollPad();
  }
  const capture = () => structuredClone(sampleInput(hostInput, false));
  const install = packet => installInput(workerInput, packet);
  const tick = () => { install(capture()); return [step(host), step(replica)]; };
  const reset = () => resetPlatformInput(hostInput, host.controller);
  return { hostInput, workerInput, poll, capture, install, tick, reset, replicaTick: () => step(replica) };
}

test('same-device platform reset suppresses Worker movement and inertial look until each held stick returns', async () => {
  const h = await harness(), held = [.81, -.8, .81, .81];
  h.poll(held, .96);
  let [host, worker] = h.tick();
  host.slice(0, 3).forEach((n, i) => close(n, worker[i]));
  assert(host[0] > .9 && Math.abs(host[1]) > .01);
  const queuedBeforeReset = h.capture();
  const oldEpoch = h.hostInput._padEpoch;
  h.reset();
  h.poll(held, .96);
  assert.equal(h.hostInput._padTakeoverAxes, false, 'physical controller did not change');
  assert.equal(h.hostInput._platformPadAxes, true);
  h.install(queuedBeforeReset);
  assert(h.replicaTick()[0] > .9, 'earlier FIFO commands retain their own sample, not the future reset');
  for (let i = 0; i < 3; i++) {
    [host, worker] = h.tick();
    assert.deepEqual(host, [0, 0, 0, false, false]);
    assert.deepEqual(worker, host);
  }

  assert(h.hostInput._padEpoch > oldEpoch);

  // Release only movement, then re-deflect it. The other stick remains held.
  h.poll([0, 0, held[2], held[3]]);
  [host, worker] = h.tick();
  assert.deepEqual(host, [0, 0, 0, false, false]); assert.deepEqual(worker, host);
  h.poll(held);
  [host, worker] = h.tick();
  assert(host[0] > .9); close(worker[0], host[0]);
  assert.deepEqual(host.slice(1, 3), [0, 0]); assert.deepEqual(worker.slice(1, 3), [0, 0]);

  h.poll([held[0], held[1], 0, 0]);
  h.tick();
  h.poll(held, .96);
  [host, worker] = h.tick();
  assert(Math.abs(host[1]) > .01);
  host.slice(0, 3).forEach((n, i) => close(n, worker[i]));
  assert.deepEqual(host.slice(3), [true, true]); assert.deepEqual(worker.slice(3), host.slice(3));
});

test('initial unreset controls and sub-deadzone input retain the ordinary Worker response', async () => {
  const h = await harness();
  for (const stick of [.08, .42, .81]) {
    h.poll([stick, 0, stick, 0]);
    const [host, worker] = h.tick();
    host.slice(0, 3).forEach((n, i) => close(n, worker[i]));
    if (stick < .1) assert.deepEqual(host.slice(0, 3), [0, 0, 0]);
    else assert(host[0] > 0 && Math.abs(host[1]) > 0);
  }
});
