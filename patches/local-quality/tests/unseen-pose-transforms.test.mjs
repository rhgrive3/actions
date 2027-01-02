import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

test('Worker retains gameplay transforms through squid transitions and ankle correction', async () => {
  const rigs = await Promise.all([false, true].map(async unseen => {
    const api = await sourceLoadedActorFixture({ random: () => .4,
      extraExports: "export { getKidShared } from './src/game/character-geo.js';" });
    api.G.poseUnseen = unseen;
    const ch = (await api.make()).character;
    const shared = api.getKidShared();
    assert.ok(shared.tank && shared.squid);
    for (const key of ['skin', 'cloth', 'eyes']) assert.equal(!!shared[key], !unseen, key);
    assert.equal(!!ch.hairAnatomy483.entry.geo, !unseen);
    assert.equal(ch.lodSets.some(set => set?.list.length), !unseen);
    ch.onEvent = null;
    const { squidBank, squidRig } = ch.sourceMotion;
    const counts = { samples: 0, eyes: 0, world: 0, tank: 0 };
    for (const [obj, method, key] of [[ch, '_updateTank', 'tank'], [squidBank, 'sample', 'samples'], [squidRig, 'deformEyes', 'eyes'],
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
    const [page, simulation] = rigs.map(r => r.ch);
    assert.equal(simulation.skeleton.bones.length, page.skeleton.bones.length);
    assert.deepEqual([...simulation.hairPh], [...page.hairPh], 'strand phases advance the recoil RNG identically');
    assert.equal(simulation.rng(), page.rng());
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
    assert.equal(simulation.rng(), page.rng(), 'display-only branches leave the recoil RNG aligned');
    const [full, worker] = rigs.map(r => r.counts);
    assert.ok(full.tank > 0);
    assert.equal(worker.tank, 0);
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
      for (const tier of [0, 1, 2]) assert.equal(ch._tierSet(tier).list.length, 0);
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

test('Worker bot pose shortcuts preserve both firing sockets, throw hand, recoil and blink RNG', async () => {
  // Keep #2368's native procedural rig in the control, including the same
  // skipped leg IK and tail. Re-enable its original controller, foot targets,
  // arm Euler mirrors, expression channels and full recoil overlay.
  function control(rel, source) {
    if (rel === 'patches/splatoon3/runtime/weapon-detail-motion.mjs')
      return source.replace('if (ch.proceduralBotPose) {', 'if (false) {');
    if (rel !== 'src/game/character.js') return source;
    return source.replaceAll('if (this.proceduralBotPose) {', 'if (false) {')
      .replace('if (!this.proceduralBotPose) this.sourceMotion?.advance', 'this.sourceMotion?.advance')
      .replace('if (!this.proceduralBotPose) for (let i = 0; i < 2; i++)', 'for (let i = 0; i < 2; i++)');
  }
  const rigs = await Promise.all([control, null].map(async moduleTransform => {
    const api = await sourceLoadedActorFixture({ random: () => .4, sourceOnly: true, moduleTransform });
    const { G, Actor, Character, THREE } = api;
    G.poseUnseen = G.proceduralBotPoses = true;
    const actor = new Actor({ team: 1, name: 'bot', isBot: true, weapon: 'shooter', CharacterClass: Character });
    const ch = actor.character;
    G.scene.add(ch.root);
    G.actors.push(actor);
    await ch._sourceMotionLoader;
    const counts = { advances: 0, random: 0 };
    const advance = ch.sourceMotion.advance, rng = ch.rng;
    ch.sourceMotion.advance = function (...args) { counts.advances++; return advance.apply(this, args); };
    ch.rng = function () { counts.random++; return rng.call(this); };
    return { api, actor, ch, counts, v: new THREE.Vector3() };
  }));
  try {
    for (const [index, weapon] of ['shooter', 'charger', 'splatling', 'blaster', 'dualies', 'roller', 'slosher'].entries()) {
      for (const { actor } of rigs) actor.setWeapon(weapon);
      for (const hz of [30, 60, 120]) for (let i = 0; i < 72; i++) {
        const poses = rigs.map(({ api, actor, ch, counts, v }) => {
          const dt = 1 / hz, firing = i >= 20 && i < 57;
          api.G.time += dt;
          ch.root.position.z += dt * 5;
          ch.root.rotation.y += dt * 3;
          if (firing && i % 6 === 0) ch.trigger('shoot', { hand: (i / 6) % 2 });
          if (i === 64) ch.trigger('throw');
          const s = actor.anim;
          Object.assign(s, { form: i < 8 ? 'swim' : 'kid', grounded: i < 30 || i > 42, speed: 5,
            firing, rolling: firing && weapon === 'roller', charge: firing && weapon === 'charger' ? .8 : 0,
            subAim: i >= 58 && i < 64, turnRate: 3, aimPitch: .55 * Math.sin(i * .1 + index), isBot: true });
          ch.update(dt, s);
          assert.equal(ch._botRecoil, undefined);
          return [counts.random, ch.hipDrop, ch.rcP, ch.rcZ, ch.aimReady(),
            ...ch.getMuzzleHand(v, 0).toArray(), ...ch.getMuzzleHand(v, 1).toArray(),
            ...ch.getHeadPosition(v).toArray(), ...ch.bones.handL.getWorldPosition(v).toArray(),
            ...(ch.getAimMuzzle(v, s.aimPitch) ? v.toArray() : [])];
        });
        assert.deepEqual(poses[1], poses[0], weapon + ' ' + hz + ' Hz frame ' + i);
      }
    }
    assert.ok(rigs[0].counts.advances > 0);
    assert.equal(rigs[1].counts.advances, 0);
    assert.ok(rigs[1].counts.random > 0);
  } finally { for (const { api } of rigs) api.reset(); }
});
