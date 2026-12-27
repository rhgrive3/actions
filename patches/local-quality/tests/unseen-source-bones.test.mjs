import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { poseRotationFixture } from './pose-rotation-fixture.mjs';
import { unseenBones, withoutUnseenBones } from '../unseen-source-bones.mjs';

const api = await poseRotationFixture();
const load = (variant) => {
  const full = api.bank(variant);
  const buffer = full.data.buffer.slice(full.data.byteOffset, full.data.byteOffset + full.data.byteLength);
  const out = withoutUnseenBones(full.meta, buffer);
  // The fixture bank lives in its own realm and checks for its own ArrayBuffer.
  const data = new full.data.constructor(new Float32Array(out.data));
  return { full, kept: new api.SourceBank(out.meta, data.buffer) };
};
// Number.isNaN / -0 differences count: compare the stored bits.
const bits = (values) => Buffer.from(Float64Array.from(values).buffer).toString('hex');
const joint = (pose, i) => bits([
  ...Array.from(pose.raw).slice(i * 10, i * 10 + 10), pose.flags[i], ...pose.p[i].toArray(), ...pose.q[i].toArray(), ...pose.s[i].toArray(),
  ...pose.wp[i].toArray(), ...pose.wq[i].toArray(), ...pose.world[i].elements,
]);
const same = (kept, full, a, b, label) => {
  for (const bone of kept.bones) assert.equal(joint(a, kept.index[bone.name]), joint(b, full.index[bone.name]), `${label}/${bone.name}`);
};

test('every kept joint of every clip has the bits of the complete bank', () => {
  let poses = 0;
  for (const variant of ['Player00', 'Player01']) {
    const { full, kept } = load(variant);
    assert.ok(kept.data.buffer.byteLength < full.data.byteLength * .9, 'discarded tracks must leave the backing buffer');
    assert.ok(kept.bones.length <= 40 && full.bones.length >= 64, `${variant}: ${kept.bones.length}/${full.bones.length}`);
    assert.ok(kept.parentsFirst);
    kept.bones.forEach((bone, i) => {
      assert.equal(bone.index, i);
      const parent = full.bones[full.index[bone.name]].parent;
      assert.equal(kept.bones[bone.parent]?.name, full.bones[parent]?.name, bone.name);
    });
    const a = new api.SourcePose(kept), b = new api.SourcePose(full), a2 = new api.SourcePose(kept), b2 = new api.SourcePose(full);
    same(kept, full, a, b, 'rest');
    let last = null;
    for (const { name, frames } of full.meta.clips) {
      for (const [frame, loop] of [[0, false], [frames * 0.371, true], [frames + 0.25, undefined], [-0.25, true]]) {
        kept.sample(name, frame, a, loop); full.sample(name, frame, b, loop);
        same(kept, full, a, b, `${variant}/${name}/${frame}`);
        poses++;
      }
      if (last) {
        // Blends of two clips, as the controller makes them.
        kept.sample(last, 1.5, a2, true); full.sample(last, 1.5, b2, true);
        a.mix(a2, 0.37); b.mix(b2, 0.37); a.fk(); b.fk();
        same(kept, full, a, b, `${last} into ${name}`);
      }
      last = name;
    }
  }
  assert.ok(poses > 2000);
});

test('repack preserves shared, noncontiguous spans and all coefficient widths', () => {
  const bones = ['head', 'Hair1', 'hand_R'].map((name, index) => ({
    name, index, parent: index === 0 ? -1 : 0,
  }));
  const clip = { base: 0, curves: 30, curveCount: 5, boneFlags: [1, 2, 3] };
  const raw = new Float32Array(110);
  raw[20] = -0;
  for (const [i, track] of [20, 21, 22, 10, -1].entries()) {
    raw.set([track, i << 4, 0, 0, 1, 0, 0, 100, 2, 80], 30 + 10 * i);
  }
  raw.set([1, 2, 3, 4, 5, 6, 7, 8], 80);
  raw.set([-0, 11], 100);
  const before = raw.slice(), { meta, data } = withoutUnseenBones({ bones, clips: [clip, clip] }, raw.buffer);
  assert.deepEqual(raw, before);
  const out = new Float32Array(data);
  assert.equal(out.length, 2 * (20 + 30 + 6 + 14));
  for (const c of meta.clips) {
    assert.equal(c.curveCount, 3);
    assert.equal(out[c.base + 10], -0);
    for (const [i, count] of [8, 4, 2].entries()) {
      const offset = c.curves + i * 10, frames = out[offset + 7], keys = out[offset + 9];
      assert.equal(out[offset], 10 + i);
      assert.deepEqual(out.slice(frames, frames + 2), raw.slice(100, 102));
      assert.deepEqual(out.slice(keys, keys + count), raw.slice(80, 80 + count));
    }
  }
});

test('joints the controller, retarget and weapon code name are all kept', () => {
  const read = (name) => fs.readFileSync(new URL(`../../../inkwave-public/src/game/motion/${name}`, import.meta.url), 'utf8');
  const source = ['source-controller.js', 'retarget.js', 'body-balance.js', 'gait-targets.js', 'locomotion-profile.js', 'source-bank.js'].map(read).join('\n');
  for (const variant of ['Player00', 'Player01']) {
    const { full, kept } = load(variant), gone = full.bones.filter((b) => kept.index[b.name] === undefined).map((b) => b.name);
    // Only hair and ears are named, and only as optional accessories.
    const named = gone.filter((name) => new RegExp(`['.\`]${name}\\b`).test(source));
    assert.deepEqual(named, variant === 'Player01' ? ['Hair1'] : []);
    assert.ok(gone.some((name) => name.startsWith('Hair')) && gone.includes('ear_L'));
    for (const name of ['hip', 'chest', 'head', 'hand_L', 'hand_R', 'fingerB1_L', 'fingerB1_R', 'weapon', 'toe_L', 'toe_R']) assert.ok(name in kept.index, name);
  }
});

test('a joint that carries a kept one stays, and a bank without unseen joints is untouched', () => {
  const bones = [{ name: 'head', parent: -1 }, { name: 'Hair1_L', parent: 0 }, { name: 'weapon', parent: 1 }, { name: 'ear_L', parent: 0 }];
  assert.deepEqual(unseenBones(bones), [false, false, false, true]);
  const squid = api.bank('Player_Squid'), out = withoutUnseenBones(squid.meta, squid.data.buffer);
  assert.equal(out.meta, squid.meta); assert.equal(out.data, squid.data.buffer);
});

test('only the unseen poses of the match Worker use the reduced bank', () => {
  const simulation = fs.readFileSync(new URL('../../splatoon3/runtime/match-simulation.mjs', import.meta.url), 'utf8');
  assert.match(simulation, /G\.poseUnseen = !verify && [^;]+;\s*prepareSourceBanks\(G\.poseUnseen \? withoutUnseenBones : null\);/);
  assert.ok(simulation.indexOf('prepareSourceBanks(G.poseUnseen') < simulation.indexOf('new Match('));
  const loader = fs.readFileSync(new URL('../source-motion-loader.mjs', import.meta.url), 'utf8');
  assert.ok(loader.indexOf("throw new Error('Motion binary SHA-256 mismatch')") < loader.indexOf('prepareBank(meta, data)'), 'the shipped bytes are verified first');
});
