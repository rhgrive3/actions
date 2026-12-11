import test from 'node:test';
import assert from 'node:assert/strict';
import { WeaponSoundBank } from '../runtime/audio/bank.mjs';
import { SPINNER_MOTOR_HOLD } from '../runtime/audio/spinner-motor-hold.mjs';

// Real AudioBufferSourceNode semantics: one non-null buffer per node. A second
// non-null assignment throws InvalidStateError (Chromium/WebKit/Gecko).
function sourceNode() {
  let buffer = null;
  return {
    loop: false, loopStart: 0, loopEnd: 0, started: null,
    playbackRate: { value: 1, setTargetAtTime() {} },
    get buffer() { return buffer; },
    set buffer(value) {
      if (value && buffer) throw new DOMException('Cannot set buffer to non-null after it has been already been set to a non-null buffer', 'InvalidStateError');
      buffer = value;
    },
    connect() {}, start(t, offset) { this.started = [t, offset]; },
  };
}
function audioBuffer(seconds, sr = 8000) {
  const data = Float32Array.from({ length: Math.round(seconds * sr) }, (_, i) => Math.sin(i * .37) * Math.pow(10, -(i / sr) / 20));
  return { sampleRate: sr, numberOfChannels: 1, length: data.length, duration: seconds, getChannelData: () => data };
}
const ctx = {
  sampleRate: 8000, currentTime: 0, state: 'running',
  createBuffer(ch, n, sr) { const d = new Float32Array(n); return { sampleRate: sr, numberOfChannels: ch, length: n, duration: n / sr, getChannelData: () => d }; },
  createBufferSource: sourceNode,
  createGain() { return { gain: { value: 1 }, connect() {} }; },
};

function voice() { return { ctx, t: 0, out: {}, nodes: [], srcs: [], end: 0, endless: false }; }

for (const id of ['s3-spinner-quick', 'splatling']) {
  test(`recorded ${id} charge loop builds with the Motor hold window (single buffer assignment)`, () => {
    const bank = new WeaponSoundBank(ctx, { realOnly: true });
    const take = audioBuffer(10);
    bank.authorized.byEvent.set(`${id}:charge`, [{ id, event: 'charge', variant: 0, buffer: take, gain: 1 }]);
    const def = bank.resolve(`main:${id}:charge`);
    assert.ok(def?.loop, 'charge resolves to a loop definition');
    const v = voice();
    assert.doesNotThrow(() => def.loop(v, 1, {}));
    const src = v.srcs[0];
    assert.ok(src, 'the loop owns a started source');
    assert.notEqual(src.buffer, take, 'plays the steady Motor hold, not the fading 10 s take');
    assert.equal(src.loop, true);
    assert.equal(src.loopStart, SPINNER_MOTOR_HOLD.loopStart);
    assert.equal(src.loopEnd, SPINNER_MOTOR_HOLD.loopEnd);
    assert.deepEqual(src.started, [0, 0]);
    assert.equal(v.endless, true);
  });
}

test('a recording too short for a Motor hold keeps its own loop buffer', () => {
  const id = 's3-spinner-quick', bank = new WeaponSoundBank(ctx, { realOnly: true });
  const take = audioBuffer(1);
  bank.authorized.byEvent.set(`${id}:charge`, [{ id, event: 'charge', variant: 0, buffer: take, gain: 1 }]);
  const v = voice();
  bank.resolve(`main:${id}:charge`).loop(v, 1, {});
  assert.equal(v.srcs[0].buffer, take);
  assert.equal(v.srcs[0].loop, true);
});

test('an authored loop window still wins over the Motor hold', () => {
  const id = 's3-spinner-quick', bank = new WeaponSoundBank(ctx, { realOnly: true });
  const take = audioBuffer(10);
  bank.authorized.byEvent.set(`${id}:charge`, [{ id, event: 'charge', variant: 0, buffer: take, gain: 1, loopStart: .5, loopEnd: 2.5 }]);
  const v = voice();
  bank.resolve(`main:${id}:charge`).loop(v, 1, {});
  assert.equal(v.srcs[0].buffer, take);
  assert.equal(v.srcs[0].loopStart, .5);
  assert.equal(v.srcs[0].loopEnd, 2.5);
});
