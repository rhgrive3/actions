import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

test('Worker retains gameplay transforms through squid transitions and ankle correction', async () => {
  const rigs = await Promise.all([false, true].map(async unseen => {
    const api = await sourceLoadedActorFixture({ random: () => .4 });
    api.G.poseUnseen = unseen;
    const ch = (await api.make()).character;
    ch.onEvent = null;
    const { squidBank, squidRig } = ch.sourceMotion;
    const counts = { samples: 0, eyes: 0, world: 0 };
    for (const [obj, method, key] of [[squidBank, 'sample', 'samples'], [squidRig, 'deformEyes', 'eyes'],
      [api.THREE.Object3D.prototype, 'updateWorldMatrix', 'world']]) {
      const original = obj[method];
      obj[method] = function (...args) {
        counts[key]++;
        return original.apply(this, args);
      };
    }
    return { api, ch, counts };
  }));
  try {
    for (const hz of [30, 60, 120]) {
      for (let frame = 0; frame < 60; frame++) {
        const poses = rigs.map(({ api, ch }) => {
          const dt = 1 / hz, motion = ch.sourceMotion, v = new api.THREE.Vector3();
          const form = frame < 10 || frame === 12 || frame >= 45 ? 'kid' :
            frame < 25 ? 'squid' : frame < 35 ? 'swim' : 'climb';
          ch.root.position.z += 4 * dt;
          ch.root.rotation.y += .03;
          api.G.time += dt;
          ch.update(dt, { form, grounded: frame < 20 || frame > 23, wallNormal: { x: 1, y: 0, z: 0 },
            localMove: { x: 0, z: 1 }, speed: 4, ink: 1, hp: 1, firing: frame >= 45, aimPitch: .2 });
          if (frame === 9 || frame === 59) {
            const r = motion.retarget;
            for (const foot of r.contacts) {
              ch._kidXform(foot.limb.end, r.ccdA, foot.endQ);
              r.liftFreeFoot(foot, -.025);
            }
          }
          return [motion.squidYaw, motion.squidFrame, ...ch.getHeadPosition(v).toArray(),
            ...ch.getMuzzle(v).toArray(), ...[ch.squid.pivot, ch.bones.handL, ch.bones.handR,
              ch.bones.footL, ch.bones.footR].flatMap(b => {
              b.updateWorldMatrix(true, false);
              return [...b.matrixWorld.elements];
            })];
        });
        assert.deepEqual(poses[1], poses[0], hz + ' Hz frame ' + frame);
      }
    }
    const [full, worker] = rigs.map(r => r.counts);
    assert.ok(full.samples > 0 && full.eyes > 0);
    assert.equal(worker.samples, 0);
    assert.equal(worker.eyes, 0);
    assert.ok(worker.world < full.world);
  } finally {
    for (const { api } of rigs) api.reset();
  }
});

test('procedural Worker bots keep moving weapon anchors and leave the local rig alone', async () => {
  const api = await sourceLoadedActorFixture({ random: () => .4 });
  const { G, Actor, Character, THREE } = api;
  try {
    G.poseUnseen = G.proceduralBotPoses = true;
    const local = await api.make();
    assert.equal(local.character.proceduralBotPose, false);
    for (const weapon of ['shooter', 'dualies', 'roller', 'charger']) {
      const actor = new Actor({ team: 1, name: 'bot', isBot: true, weapon, CharacterClass: Character });
      const ch = actor.character;
      G.scene.add(ch.root);
      G.actors.push(actor);
      await ch._sourceMotionLoader;
      assert.equal(ch.sourceMotion.status, 'disabled');
      assert.equal(ch.proceduralBotPose, true);
      for (const method of ['_updateFeet', '_updateMaterials', '_updateLod'])
        ch[method] = () => assert.fail(method + ' ran for a procedural bot');
      const v = new THREE.Vector3();
      for (let i = 0; i < 100; i++) {
        const dt = i % 2 ? 1 / 60 : 1 / 30;
        G.time += dt;
        ch.root.position.z += dt * 5;
        ch.root.rotation.y += .012;
        const form = i >= 20 && i < 45 ? 'swim' : 'kid';
        if (i === 50) ch.trigger('shoot');
        ch.update(dt, { form, grounded: true, localMove: { x: 0, z: 1 }, speed: 5,
          ink: 1, hp: 1, firing: i >= 50, aimPitch: .2, rolling: weapon === 'roller', isBot: true });
        assert.equal(ch.form, form);
        for (const hand of [0, 1]) {
          ch.getMuzzleHand(v, hand);
          assert.ok(v.distanceTo(ch.root.position) < 4, weapon + ' frame ' + i);
        }
      }
    }
  } finally { api.reset(); }
});
