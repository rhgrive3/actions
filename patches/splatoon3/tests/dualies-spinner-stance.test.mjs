import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from './source-loaded-actor-fixture.mjs';

// Production Character and Player00, stationary, level aim. These thresholds
// describe this rig, not absolute distances measured on the reference player.
test('standing dualies and spinners brace across a burst with the source bank loaded', async () => {
  const f = await sourceLoadedActorFixture({ random: () => .5 });
  const { G, THREE } = f;
  for (const id of ['dualies', 's3-maneuver-short', 'splatling', 's3-spinner-quick', 's3-spinner-hypershort']) {
    f.reset();
    const a = await f.make();
    a.setWeapon(id);
    const c = a.character, b = c.bones;
    const at = node => node.getWorldPosition(new THREE.Vector3()).sub(a.pos);
    const advance = (n, fire) => {
      for (let i = 0; i < n; i++) {
        a.intent.fire = fire;
        a.ink = 100;
        f.tick(a);
        G.projectiles.update(1/60);
      }
    };
    advance(90, false);
    const original = c.weapon.def, carry = original.handL.pos.clone();
    advance(62, true);
    assert.ok(c.sourceMotion.active && !c.sourceMotion.sourceUpper, id);
    assert.ok(at(b.shinR).y > .24, id + ' rear knee clears floor');
    const heights = [];
    for (let i = 0; i < 30; i++) {
      advance(1, true);
      heights.push(at(b.hips).y);
    }
    assert.ok(Math.max(...heights) - Math.min(...heights) < .012, id + ' no repeated crouch');
    if (c.dual) {
      const drawn = at(c.weapon.left.muzzle).distanceTo(at(c.weapon.muzzle));
      const ray = c.getMuzzleHand(new THREE.Vector3(), 1).distanceTo(c.getMuzzle(new THREE.Vector3()));
      assert.ok(drawn < .44 && ray > .65, id + ' independent grip and shot origins');
      assert.equal(a.weaponRunner.tryDodge(new THREE.Vector3(1,0,0)), true);
      advance(90, true);
      assert.ok(c.s3DualiesPlanted && !c.sourceMotion.active);
      // Nintendo clip 0000865 f113-f161: after a sideways slide the kid stays on
      // one low knee, the leg on the slide side stretched out beside the body.
      assert.ok(at(b.footR).z > at(b.footL).z + .15, id + ' forward foot');
      assert.ok(at(b.footL).x > .25, id + ' stretched leg on the slide side');
      assert.ok(at(b.hips).y > .22 && at(b.hips).y < .34, id + ' low turret stance');
      advance(60, false);
      assert.ok(!c.s3DualiesPlanted && c.sourceMotion.active);
    } else {
      const check = () => {
        const w = c.weapon;
        assert.ok(original.handL.pos.equals(carry), id + ' shared template unchanged');
        assert.ok(w.def.handL.pos.y > carry.y + .14, id + ' top handle');
        assert.ok(at(b.handL).distanceTo(w.off.localToWorld(w.def.handL.pos.clone()).sub(a.pos)) < .025, id + ' support grip');
        assert.ok(at(b.head).z > at(b.hips).z - .09, id + ' no backward arch');
        assert.ok(at(w.muzzle).x < -.09 && at(b.handL).y > at(w.muzzle).y, id + ' low barrel');
      };
      assert.ok(a.weaponRunner.charging);
      check();
      advance(14, false);
      assert.ok(a.weaponRunner.streaming);
      check();
      for (let i = 0; a.weaponRunner.streaming && i < 360; i++) advance(1, false);
      assert.ok(!a.weaponRunner.streaming, id + " burst ends");
      advance(90, false);
      assert.ok(c.weapon.def.handL.pos.distanceTo(carry) < .002, id + ' carry restored');
    }
  }
  f.reset();
});
