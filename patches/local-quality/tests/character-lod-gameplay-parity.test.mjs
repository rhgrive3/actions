import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

// Production-composed Character, loaded source animation, actual catalog runner.
// No camera motion or WebGL: the old forced-off control and default share every
// input except the flag, with viewport deliberately in the threshold gap.
test('medium character default preserves exact gameplay muzzle and projectile births across LOD policy', async () => {
  const f = await sourceLoadedActorFixture({ sourceOnly: true, random: () => .4 });
  const { G, THREE } = f;
  const dt = 1 / 60;
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, .1, 200);
  camera.position.set(0, 1.5, 0);
  camera.lookAt(0, 1.5, -10);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  G.settings = { quality: 'medium', shadows: false };
  G.renderer = { getSize: v => v.set(1280, 720) };
  G.camera = camera;

  async function record(id, flags) {
    G.time = 0;
    if (flags === undefined) delete G.perfFlags;
    else G.perfFlags = flags;
    G.match.local = { aimPoint: new THREE.Vector3(100, 0, 100) };
    try {
      const a = await f.make(), c = a.character;
      a.isLocal = c.isLocal = false;
      a.isBot = true;
      a.setWeapon(id);
      c.onEvent = null;
      c.setLod('game');
      c.setLod(null);
      c._rendered = true;
      assert.equal(c.sourceMotion.status, 'ready');
      a.pos.set(0, 0, -6.85);
      a.aimPoint.set(0, 1, -20);
      a.aimPitch = .05;
      a.aimYaw = a.yaw = Math.PI;
      a.aimDir.set(0, 0, -1);
      const originalRng = c.rng;
      let rngCount = 0;
      c.rng = () => { rngCount++; return originalRng(); };
      const out = [], v = new THREE.Vector3();
      for (let frame = 0; frame < 85; frame++) {
        G.time += dt;
        a._finishFrame(dt);
        assert.equal(c.sourceMotion.active, true);
        assert.ok(c.lod.px > 119 && c.lod.px < 120);
        const before = G.projectiles.list.length;
        a.ink = 100;
        a.weaponRunner.update(dt, {
          fire: frame >= 5, firePressed: frame === 5, sub: false, squid: false, jump: false,
        });
        const births = Array.from(G.projectiles.list.slice(before), p => [
          ...p.pos.toArray(), ...p.vel.toArray(), p.seed,
        ]);
        out.push({
          tier: c.lod.tier, life: c.lifeLv, rng: rngCount,
          muzzle: [...c.getMuzzleHand(v, 0).toArray(), ...c.getMuzzleHand(v, 1).toArray()],
          births,
        });
      }
      return out;
    } finally {
      f.reset();
    }
  }
  const failures = [];
  for (const id of ['s3-shooter-triplequick-02', 's3-shooter-flash-01', 's3-maneuver-long']) {
    const stock = await record(id, { charLodPolicy: false });
    const defaults = await record(id, undefined);
    assert.ok(stock.flatMap(row => row.births).length >= 10, id + ': actual projectiles emitted');
    for (let i = 0; i < stock.length; i++) {
      if (JSON.stringify(stock[i]) !== JSON.stringify(defaults[i])) {
        const birthDelta = stock.findIndex((row, j) => JSON.stringify(row.births) !== JSON.stringify(defaults[j].births));
        failures.push(`${id}: first pose diff frame ${i}, first actual projectile position/velocity diff frame ${birthDelta}`);
        break;
      }
    }
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});
