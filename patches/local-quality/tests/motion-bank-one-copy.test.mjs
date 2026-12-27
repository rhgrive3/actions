import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import v8 from 'node:v8';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (!vm.SourceTextModule) {
  test('one copy of a motion bank, subprocess', () => {
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    execFileSync(process.execPath, ['--experimental-vm-modules', '--test', fileURLToPath(import.meta.url)], { env, stdio: 'pipe' });
  });
} else {
const { poseRotationFixture, poseSnapshot } = await import('./pose-rotation-fixture.mjs');
const { initMotionWasm, installMotionWasm } = await import('../motion-kernel.mjs');
const api = await poseRotationFixture();
assert.equal(await initMotionWasm(fs.readFileSync(new URL('../motion-kernel.wasm', import.meta.url))), true);
installMotionWasm(api.SourceBank, api.SourcePose);

/** Sample clips in the kernel, or in JavaScript when the pose watches its rotations. */
function samples(bank, clips, inJs) {
  const pose = new api.SourcePose(bank), out = [];
  if (inJs) pose.q[0]._onChangeCallback = () => {};
  for (const clip of clips) for (const frame of [0, 0.37, clip.frames * 0.61, clip.frames, 1.5]) {
    bank.sample(clip, frame, pose);
    out.push(poseSnapshot(pose));
  }
  return out;
}
const kept = name => { // a bank that keeps its own array, as every bank did before
  const bank = api.bank(name);
  Object.defineProperty(bank, 'data', { configurable: false });
  return bank;
};
const some = bank => [...bank.clips.values()].filter((_, i) => i % 23 === 0);

test('a bank answers the same from the kernel memory, also after that memory grew', async () => {
  const before = kept('Player00'), bank = api.bank('Player00');
  const clips = some(bank), same = some(before), words = Float32Array.from(before.data);
  // A clip's first sample is always taken in JavaScript. One layout is made
  // before the bank moves, the others after it.
  samples(bank, [clips[0]], true); samples(before, [same[0]], true);
  const first = samples(before, same, false), wasm = samples(before, same, false), js = samples(before, same, true);
  assert.deepEqual(samples(bank, clips, false), first);
  assert.equal(before.data, Object.getOwnPropertyDescriptor(before, 'data').value, 'the other one did not');
  assert.ok(Object.getOwnPropertyDescriptor(bank, 'data').get, 'the bank moved');
  assert.deepEqual(samples(bank, clips, true), js);
  const view = bank.data;
  assert.equal(bank.data, view, 'one view while the memory stays');
  const other = api.bank('Player01');
  samples(other, some(other), false);
  assert.equal(view.length, 0, 'the memory grew and the former view is gone');
  assert.deepEqual(samples(bank, clips, false), wasm);
  assert.deepEqual(samples(bank, clips, true), js);
  assert.equal(Buffer.compare(Buffer.from(bank.data.slice().buffer), Buffer.from(words.buffer)), 0);
});

test('the array the bank came with is let go', async () => {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc'), bank = api.bank('Player00');
  const first = new WeakRef(bank.data.buffer);
  samples(bank, some(bank), true); samples(bank, some(bank), false); samples(bank, [...bank.clips.values()].slice(0, 40), true);
  for (let i = 0; i < 3; i++) { await new Promise(done => setTimeout(done)); gc(); }
  assert.equal(first.deref(), undefined);
  assert.ok(bank.data.length > 4096);
});

test('data put in place of it is used, without the kernel', () => {
  const bank = api.bank('Player00'), clips = some(bank);
  const js = samples(bank, clips, true); samples(bank, clips, false);
  bank.data = bank.data.slice();
  assert.ok('value' in Object.getOwnPropertyDescriptor(bank, 'data'));
  assert.deepEqual(samples(bank, clips, false), js);
});

test('poses that are gone give their kernel memory to the next ones', async () => {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc'), bank = api.bank('Player00'), clips = [...bank.clips.values()].slice(0, 60);
  const size = () => bank.data.buffer.byteLength;
  const match = async () => {
    for (let i = 0; i < 27; i++) samples(bank, clips, false);
    for (let i = 0; i < 4; i++) { await new Promise(done => setTimeout(done, 5)); gc(); }
  };
  await match(); await match();
  const after = size();
  for (let i = 0; i < 3; i++) await match();
  assert.equal(size(), after);
});
}
