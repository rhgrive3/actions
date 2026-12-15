import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';
import { applyBlasterCombat } from '../runtime/bot-ai-blaster.mjs';

test('S-BLAST waits for the trigger on a close turn and actually emits the short shot', async () => {
  const f = await makeBotSpecialFixture();
  const { G } = f;
  const id = 's3-blaster-precision';
  const push = G.projectiles._push;
  let shot;
  G.projectiles._push = function (p) {
    if (p.wid === id) shot = p.catalog.descriptor.key;
    return push.call(this, p);
  };
  function firstShot(hz, distance, yaw, wall = false, navFrame = -1) {
    const dt = 1 / hz;
    G.time = 0;
    G.actors.length = 0;
    G.projectiles.clear();
    G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .5 });
    // The right edge of the fixture wall is x=3 at z=29.
    const x = wall ? 3.01 : 0, z = wall ? 27.4 : 0;
    const a = f.make(CANONICAL_KITS[id].special, 0, [x, 0, z], id);
    const enemy = f.make('trizooka', 1, [x, 0, z + distance]);
    a.special = enemy.special = 0;
    const b = f.brain(a, enemy);
    if (wall) {
      b.think = 0; // actual perception while crossing the edge
      a.vel.x = -6;
    }
    if (navFrame >= 0) {
      const tail = b._tail;
      b._tail = function (...args) {
        if (Math.round(G.time * hz) === navFrame) {
          const from = G.nav.nodes.length, to = from + 1;
          G.nav.nodes.push(
            { id: from, x: a.pos.x, y: a.pos.y, z: a.pos.z, zone: -1, nb: [{ to, type: 'jump', cost: 1 }] },
            { id: to, x: a.pos.x, y: a.pos.y + 0.8, z: a.pos.z + 0.8, zone: -1, nb: [] },
          );
          this.path = [from, to];
          this.pi = 1;
          this._needJump = true;
          this.jumpCd = 0;
        }
        return tail.apply(this, args);
      };
    }
    b.mode = 'fight';
    b.strafeS = .6;
    b.ph1 = .4;
    b.t = 2;
    a.lastFire = 10;
    a._probeGround();
    f.aim(a, b, enemy.pos);
    a.aimYaw = b.aimYaw = yaw;
    stabilizeBotForm(a, dt, false, G);
    let jump = -1, fire = -1, blocked = false;
    shot = null;
    for (let frame = 0; frame < hz && !shot; ++frame) {
      G.time = frame * dt;
      b.update(dt);
      stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
      if (wall && !a.intent.fire && fire < 0 && b._perception?.muzzleClear === false) {
        blocked = true;
        assert.equal(b._blasterAiState?.combatJumpCd || 0, 0, 'no cooldown on a veto');
      }
      if (a.intent.jump && jump < 0) jump = frame;
      if (a.intent.fire && fire < 0) fire = frame;
      a.update(dt);
      G.projectiles.update(dt);
      G.paint.advanceSimulation(dt);
    }
    if (wall) assert.ok(blocked, 'test requires an actual wall veto');
    return { shot, jump, fire };
  }

  for (const hz of [30, 60, 120]) {
    const close = firstShot(hz, 5, 2.5);
    assert.equal(close.shot, 'blaster-jump', JSON.stringify({ hz, close }));
    assert.ok(close.fire > 0, 'the turn still takes time');
    assert.equal(close.jump, close.fire);
    assert.deepEqual(firstShot(hz, 5, 0), { shot: 'blaster-jump', jump: 0, fire: 0 });
    const far = firstShot(hz, 14, 2.5);
    assert.equal(far.shot, 'normal');
    assert.equal(far.jump, -1);
    // Start outside the close blast tolerance until the wall crosses the muzzle, even at 30 Hz.
    const wall = firstShot(hz, 5, -.4, true);
    assert.equal(wall.shot, 'blaster-jump', JSON.stringify({ hz, wall }));
    assert.equal(wall.jump, wall.fire, 'spend the jump only after clearing the wall');
  }
  const nav = firstShot(60, 5, -.2, true, 9);
  assert.equal(nav.jump, 9, 'a navigation jump is independent of a shot veto');
  assert.ok(nav.fire > nav.jump);
});

test('S-BLAST does not spend its jump on unaimed fire inherited from another layer', async () => {
  const f = await makeBotSpecialFixture();
  const { G, THREE } = f;
  const id = 's3-blaster-precision';
  const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, 0], id);
  const enemy = f.make('trizooka', 1, [0, 0, 5]);
  const b = f.brain(a, enemy);
  b.react = 0;
  a._probeGround();
  a.intent.fire = true;
  const move = new THREE.Vector3(0, 0, 1);
  const ctx = { family: 'blaster', dist: 5, dx: 0, dz: 5, enemyVisible: true,
    inkFrac: 1, aimed: false, off: 2.5 };
  applyBlasterCombat(b, G, a, 1 / 60, move, ctx);
  assert.equal(a.intent.fire, true, 'does not erase inherited fire');
  assert.equal(a.intent.jump, false, 'no unrequested jump while turning');
  applyBlasterCombat(b, G, a, 1 / 60, move, { ...ctx, aimed: true, off: 0 });
  assert.equal(a.intent.jump, true, 'jump budget is still available');
  a.update(1 / 60);
  assert.equal(a.grounded, false);
});
