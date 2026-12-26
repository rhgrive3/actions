import assert from 'node:assert/strict';
import { workerOwnerDeps } from './match-worker-vm-deps.mjs';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import * as bridge from '../runtime/match-bridge.mjs';
import { FixedClock } from '../runtime/clock.mjs';
import { installMobilePlatform } from '../../local-quality/mobile-platform.mjs';
import { guardPortraitPointer } from '../../local-quality/portrait-guard.mjs';
import { cancelStormPendingInput, startStormHold, updateStormHold } from '../runtime/storm-effects.mjs';

const STEP = 1 / 60;
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const composed = file => adaptBuildSource(file, read('../../../inkwave-public/' + file));
const player = composed('src/game/player.js');
const actor = composed('src/game/actor.js');
const mobile = composed('src/core/mobile.js').replace(/^import .*;$/gm, '').replace(/^export \{.*\};?$/gm, '').replace(/^export /gm, '');
const MobileInput = Function('installMobilePlatform', 'guardPortraitPointer', mobile + '\nreturn MobileInput;')(installMobilePlatform, guardPortraitPointer);
const special = Function('inp', 'touch', 'it', 'standardPad', player.split('\n')
  .filter(l => l.includes("it.specialPressed = inp.wasPressed('KeyF')") || l.includes("it.special = inp.wasPressed('KeyF')")).join('\n'));
const sub = Function('inp', 'touch', 'it', player.split('\n')
  .filter(l => /^    it\.subTouchEnd =/.test(l) || l.includes('it.sub = inp.mouse.rightPressed')).join('\n'));
const cancel = Function('inp', 'it', player.match(/  _cancelHolds\(inp, it\) \{([\s\S]*?)\n  \}/)[1]);
const specialPressed = Function('intent', 'prev', actor.split('\n')
  .filter(l => l.includes('const specialPressed =') || l.includes('if (intent.specialPressed !== undefined)'))
  .join('\n') + '\nreturn specialPressed;');

async function packets(control, end, { capped = true, overlap = false, cancelSecond = false } = {}) {
  const touch = Object.assign(Object.create(MobileInput.prototype), {
    active: true, root: { classList: { contains: () => true } }, _stick: { id: -1 },
    buttons: {}, pressed: new Set(), _pendingEdges: new Set(), _cancelled: new Set(), _ptr: new Map(),
    els: { [control]: { classList: { add() {}, remove() {} } } }, _buzz() {}
  });
  const event = (type, pointerId) => ({ type, pointerId, clientX: 20, clientY: 20, preventDefault() {}, stopPropagation() {} });
  let thread, dispose;
  const match = { local: {}, actors: [], state: 'playing', paused: false };
  const input = { mobile: touch, padPressed: new Set(), pressed: new Set(), endFrame: () => touch.endFrame() };
  const game = { match, input }, G = { match, time: 0, paint: { level: { faces: [] } } };
  const clock = new FixedClock();
  const source = read('../runtime/match-owner.mjs').replace(/^import [^;]+;/gm, '')
    .replaceAll('export function', 'function').replaceAll('export const', 'const')
    .replace('import.meta.url', JSON.stringify('https://example.invalid/patches/splatoon3/runtime/match-owner.mjs'));
  const prepare = vm.runInNewContext(source + '\nprepare', {
    ...bridge, ...workerOwnerDeps, URL, performance, setTimeout, clearTimeout, structuredClone,
    Worker: class {
      messages = [];
      constructor() { thread = this; }
      postMessage(packet) { this.messages.push(structuredClone(packet)); }
      terminate() {}
    },
    cameraSample: () => ({}), present() {},
    createSmoother: () => ({ draw() {}, record() {}, settle() {} }),
    on(_name, fn) { dispose = fn; return () => {}; }
  });
  const ready = prepare(game, G, match, { current: () => true }, '1');
  thread.onmessage({ data: { type: 'ready' } });
  await ready;
  const step = () => match._simulationOwner.advance(game, STEP, {}, clock);
  const ack = (id, count = 1, first = id) => thread.onmessage({
    data: { type: 'frame', first, id, count, cells: new Uint32Array(), atlas: new Float64Array() }
  });
  try {
    touch._press(control, event('pointerdown', 1));
    for (let i = 0; i < 12; i++) step();
    assert.equal(game.matchWorkerStats.sentTicks, 12);
    if (overlap) touch._press(control, event('pointerdown', 3));
    touch._up(event(end, 1));
    if (!capped) ack(1);
    step();
    touch._press(control, event('pointerdown', 2));
    if (cancelSecond) touch._up(event('pointercancel', 2));
    if (capped) {
      step();
      assert.equal(game.matchWorkerStats.sentTicks, 12, 'physical edges waiting on the full queue');
      ack(1);
      step();
      ack(2);
    } else {
      ack(2);
      step();
      const batch = thread.messages[2].frames;
      ack(batch.at(-1).id, batch.reduce((sum, row) => sum + row.count, 0), batch[0].id);
    }
    return thread.messages.flatMap(packet => packet.frames || []).map(row => row.input);
  } finally { dispose({ match }); }
}

function install(sample) {
  const input = {
    mouse: { right: false }, wasPressed: () => false, down: () => false, padButton: () => false,
    holdCancelled(k) { return this.mobile.wasCancelled(k); }
  };
  bridge.installInput(input, sample);
  return input;
}

test('a fresh touch SP press reaches the actual physical admission with or without a sampled up', async () => {
  for (const capped of [true, false]) {
    const inputs = await packets('special', 'pointerup', { capped });
    assert.equal(inputs.at(-1).mobile.pressed.has('special'), true);
    const it = {}, prev = { special: false };
    let requests = 0;
    inputs.forEach((sample, i) => {
      const input = install(sample);
      special(input, input.mobile, it, false);
      if (specialPressed(it, prev) && i > 0) requests++; // gauge completes after the first press
      prev.special = it.special;
      assert.equal(specialPressed(it, prev), false, 'a frozen follow-up tick cannot reuse the same edge');
    });
    assert.equal(requests, 1);
  }
});

test('touch R preserves the first real up, but not a platform cancel or an overlapping finger', async t => {
  for (const [name, end, options, expected] of [
    ['sampled up', 'pointerup', { capped: false }, 1],
    ['up then re-press while full', 'pointerup', {}, 1],
    ['up then a cancelled new touch', 'pointerup', { cancelSecond: true }, 1],
    ['cancel then re-press while full', 'pointercancel', {}, 0],
    ['another contact still holds R', 'pointerup', { overlap: true }, 0],
  ]) await t.test(name, async () => {
    const inputs = await packets('sub', end, options);
    const it = {};
    const actor = { alive: true, intent: it, weaponRunner: { reset() {}, cancelHold(_fire, r) { if (r) cancelStormPendingInput(actor); } } };
    let throws = 0;
    const G = { match: { playing: () => true }, projectiles: { throwStorm() { throws++; } } };
    startStormHold(actor);
    for (const sample of inputs) {
      const input = install(sample);
      sub(input, input.mobile, it);
      cancel.call({ a: actor, enabled: true }, input, it);
      updateStormHold(actor, STEP, G);
      it.subTouchEnd = 0;
    }
    for (let i = 0; i < 13; i++) updateStormHold(actor, STEP, G);
    assert.equal(throws, expected);
  });
});
