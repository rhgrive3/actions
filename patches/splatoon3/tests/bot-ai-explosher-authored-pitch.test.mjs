// Behavioral regression test for Explosher combat pitch using real source-loaded motion
// and the authored burner-lip muzzle (#1431). Fails on BASE (01f87db8) where the old
// simplified-muzzle downward pitch curve slams shells into the floor 1-4m ahead for 0 dmg
// across 5-17m; passes with the authored-muzzle 60Hz ballistic curve.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sourceLoadedActorFixture } from './source-loaded-actor-fixture.mjs';
import { computeSlosherCombatPitch, resolveSlosherArchetype } from '../runtime/bot-ai-slosher.mjs';

test('Explosher combat pitch lands 90-damage direct+blast hits with real authored muzzle across flat and elevated targets', async () => {
  const f = await sourceLoadedActorFixture({
    random: () => 0.5,
    sourceOnly: true,
    extraExports: "export { installMainWeaponCatalogRuntime } from './patches/splatoon3/runtime/main-weapon-catalog.mjs';",
  });
  const { G } = f;
  f.installMainWeaponCatalogRuntime(
    f,
    JSON.parse(readFileSync(new URL('../profile.json', import.meta.url), 'utf8')),
  );
  G.camera = { position: new f.THREE.Vector3(0, 20, 0) };

  const a = await f.make(0);
  const e = await f.make(1);
  a.isLocal = false;
  a.isBot = true;
  a.setWeapon('s3-slosher-washtub');
  a.character.onEvent = null;
  e.character.onEvent = null;
  const w = a.weapon;
  const arch = resolveSlosherArchetype(w);
  assert.equal(arch.key, 'explosher');

  function fireAt({ d, shooterY = 0, enemyY = 0 }) {
    G.projectiles.clear();
    G.time = 0;
    const origGround = G.level.groundHeight.bind(G.level);
    const origSeg = G.physics.segment.bind(G.physics);
    G.level.groundHeight = (_x, z) => (z < 1.5 ? shooterY : enemyY);
    G.physics.segment = (p0, p1, hit) => {
      const planeY = p1.z < 1.5 ? shooterY : enemyY;
      if (p0.y >= planeY && p1.y <= planeY) {
        const t = (p0.y - planeY) / Math.max(1e-6, p0.y - p1.y);
        hit.hit = true;
        hit.t = t;
        hit.point.set(p0.x + (p1.x - p0.x) * t, planeY, p0.z + (p1.z - p0.z) * t);
        hit.normal.set(0, 1, 0);
        return hit;
      }
      hit.hit = false;
      return hit;
    };
    try {
      const ideal = Math.atan2(enemyY + 0.85 - (shooterY + 1.1), d);
      const pitch = computeSlosherCombatPitch(d, w.range, ideal, ideal, arch, false);
      a.pos.set(0, shooterY, 0);
      a.vel.set(0, 0, 0);
      a.grounded = true;
      a.form = 'kid';
      a.ink = 100;
      a.weaponRunner.cooldown = 0;
      a.weaponRunner.slosh = -1;
      a.weaponRunner.s3SloshPostShot = 0;
      if (a.weaponRunner.catalogState) {
        a.weaponRunner.catalogState.pending = false;
        a.weaponRunner.catalogState.frame = 0;
      }
      a.aimYaw = a.yaw = 0;
      a.aimPitch = pitch;
      a.aimDir.set(0, Math.sin(pitch), Math.cos(pitch));
      a.aimPoint.copy(a.pos).addScaledVector(a.aimDir, 70);
      a.aimPoint.y += 1.05;
      a.character.root.position.copy(a.pos);

      e.pos.set(0, enemyY, d);
      e.vel.set(0, 0, 0);
      e.character.root.position.copy(e.pos);
      e.invuln = 0;
      e.hp = 100;
      e.alive = true;
      e.form = 'kid';

      a.intent.fire = false;
      for (let t = 0; t < 10; t++) {
        a.pos.y = shooterY;
        a.vel.y = 0;
        a.grounded = true;
        f.tick(a);
      }

      let shot = null;
      let end = null;
      for (let t = 0; t < 140; t++) {
        a.intent.fire = t === 0;
        a.pos.y = shooterY;
        a.vel.y = 0;
        a.grounded = true;
        f.tick(a);
        const p = G.projectiles.list.find(x => x.owner === a && x.catalog?.r.id === w.id);
        if (p && !shot) shot = p;
        G.projectiles.update(1 / 60);
        if (shot && !end && !G.projectiles.list.includes(shot)) {
          end = shot.pos.toArray();
          break;
        }
      }
      assert.ok(shot, `Explosher must emit a round at d=${d}, dy=${enemyY - shooterY}`);
      return { pitch, endZ: end ? end[2] : null, damage: Math.round(100 - e.hp) };
    } finally {
      G.level.groundHeight = origGround;
      G.physics.segment = origSeg;
    }
  }

  for (const d of [5, 9, 13, 17, 20.7]) {
    const r = fireAt({ d });
    assert.ok(
      r.damage >= 90,
      `Flat d=${d}m (pitch=${r.pitch.toFixed(4)}, endZ=${r.endZ?.toFixed(2)}): expected >=90 dmg, got ${r.damage}`,
    );
  }

  for (const [d, shooterY, enemyY] of [[15, 2, 0], [15, 0, 1.5]]) {
    const r = fireAt({ d, shooterY, enemyY });
    assert.ok(
      r.damage >= 90,
      `Elevated d=${d}m dy=${enemyY - shooterY} (pitch=${r.pitch.toFixed(4)}, endZ=${r.endZ?.toFixed(2)}): expected >=90 dmg, got ${r.damage}`,
    );
  }
});
