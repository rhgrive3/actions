// Behavior regression tests for Area G (Shooter hit-hop, Dualies slide/turret/chain,
// Splatana grounded step-lunge snap & suppression) at 30/60/120 Hz.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';
import { catalogDualiesSlideDistance, catalogDualiesTurret } from '../runtime/catalog-dualies-motion.mjs';

const HZ = [30, 60, 120];

function makePrng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function setup(f, id, enemyZ) {
  const { G, THREE } = f;
  G.actors.length = 0;
  G.projectiles.clear();
  G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: 0.5 });
  G.paint.splat(new THREE.Vector3(), 10, 0, { seed: 0.5 });
  for (let i = 0; i < 20; i++) G.paint.advanceSimulation(1 / 60);
  const kit = CANONICAL_KITS[id] || { special: 'trizooka' };
  const a = f.make(kit.special, 0, [0, 0, 0], id);
  const e = f.make('trizooka', 1, [0, 0, enemyZ]);
  e.hp = 1e6; e.special = 0;
  const b = f.brain(a, e);
  f.aim(a, b, e.pos);
  a.ink = 100; a.special = 0; b.mode = 'fight';
  b.dodgeCd = 0;
  a._probeGround?.();
  return { a, b, e };
}

function step(f, a, b, dt) {
  f.G.time += dt;
  b.update(dt);
  const it = { fire: a.intent.fire, jump: a.intent.jump, squid: a.intent.squid, mx: a.intent.move.x, mz: a.intent.move.z };
  a.update(dt);
  f.G.projectiles.update(dt);
  f.G.paint.advanceSimulation(dt);
  return it;
}

test('Shooter hit-hop: suppresses firing hop on high-jump-bloom shooters while preserving evasion & 0-bloom shooters', async () => {
  const f = await makeBotSpecialFixture();
  try {
    for (const hz of HZ) {
      const dt = 1 / hz;
      // High jump-bloom shooters must not hit-hop while actively firing at a visible target.
      for (const [id, dist] of [['shooter', 9], ['s3-shooter-quickmiddle', 9], ['s3-shooter-long', 14]]) {
        f.setRandom(() => 0.01);
        const { a, b, e } = setup(f, id, dist);
        let firingHops = 0, fireTicks = 0;
        for (let t = 0; t < Math.ceil(0.6 * hz); t++) {
          a.lastDamage = 0; b.dodgeCd = 0; a.ink = 100;
          const it = step(f, a, b, dt);
          if (it.fire) fireTicks++;
          if (it.fire && it.jump) firingHops++;
          e.pos.set(a.pos.x, 0, a.pos.z + dist);
        }
        assert.ok(fireTicks >= 5, `${id} keeps firing @ ${hz}`);
        assert.equal(firingHops, 0, `${id} suppresses firing hit-hop @ ${hz}`);
      }

      // Evasion preserved: same shooter STILL hit-hops when NOT firing (out of range).
      {
        f.setRandom(() => 0.01);
        const { a, b, e } = setup(f, 'shooter', 19);
        let nonFiringHops = 0;
        for (let t = 0; t < Math.ceil(0.5 * hz); t++) {
          a.lastDamage = 0; b.dodgeCd = 0; a.ink = 100;
          const it = step(f, a, b, dt);
          if (!it.fire && it.jump) nonFiringHops++;
          e.pos.set(a.pos.x, 0, a.pos.z + 19);
        }
        assert.ok(nonFiringHops >= 1, `shooter preserves non-firing evasion hop @ ${hz}`);
      }

      // Control: Splash-o-matic (0 deg jump swerve) STILL hit-hops while firing.
      {
        f.setRandom(() => 0.01);
        const { a, b, e } = setup(f, 's3-shooter-precision', 8);
        let precisionHops = 0;
        for (let t = 0; t < Math.ceil(0.5 * hz); t++) {
          a.lastDamage = 0; b.dodgeCd = 0; a.ink = 100;
          const it = step(f, a, b, dt);
          if (it.fire && it.jump) precisionHops++;
          e.pos.set(a.pos.x, 0, a.pos.z + 8);
        }
        assert.ok(precisionHops >= 1, `s3-shooter-precision (0° jump bloom) preserves firing hop @ ${hz}`);
      }
    }
  } finally { f.restoreRandom(); }
});

test('Dualies: avoids water/wall on one side, holds turret when safe, exits on danger, chains remaining roll', async () => {
  const f = await makeBotSpecialFixture();
  try {
    for (const hz of HZ) {
      const dt = 1 / hz;
      // 1. Water on the left (x < -1.5), open on the right (+x): must roll right (+x).
      for (const id of ['dualies', 's3-maneuver-short', 's3-maneuver-long']) {
        f.setRandom(() => 0.01);
        const { a, b, e } = setup(f, id, 4.5);
        const origWet = b._wet.bind(b);
        b._wet = (x, z, y) => (x < -1.5 ? true : origWet(x, z, y));
        let dir = null;
        for (let t = 0; t < Math.ceil(0.5 * hz) && !dir; t++) {
          a.lastDamage = 0; a.ink = 100;
          step(f, a, b, dt);
          const roll = a.weaponRunner.catalogState?.roll || a.weaponRunner.dodge;
          if (roll) dir = (a.weaponRunner.catalogState?.roll?.direction || a.weaponRunner._dodgeDir).clone();
          e.pos.set(a.pos.x, 0, a.pos.z + 4.5);
        }
        assert.ok(dir, `${id} rolled away from left water @ ${hz}`);
        assert.ok(dir.x > 0.9, `${id} chose safe +x side @ ${hz}: dir.x=${dir.x.toFixed(2)}`);
      }

      // 2. Turret maintenance when safe vs exit on danger (catalogue Dualies).
      for (const id of ['s3-maneuver-long', 's3-maneuver-dual']) {
        f.setRandom(makePrng(2026));
        const { a, b, e } = setup(f, id, 7.5);
        // Trigger a roll via low random on tick 0, then stay safe (no further damage).
        let rolled = false, postLockTurretTicks = 0, exitedOnDanger = false;
        let dangerAt = -1;
        for (let t = 0; t < Math.ceil(2.5 * hz); t++) {
          a.ink = 100;
          if (!rolled) { a.lastDamage = 0; f.setRandom(() => 0.01); }
          else f.setRandom(makePrng(2026 + t));
          if (dangerAt >= 0 && t >= dangerAt) { a.hp = 40; a.lastDamage = 0; }
          step(f, a, b, dt);
          const cs = a.weaponRunner.catalogState;
          if (cs?.roll) rolled = true;
          if (rolled && !cs?.roll && (cs?.turret || 0) <= 1e-6) {
            if (dangerAt < 0 && catalogDualiesTurret(cs)) {
              postLockTurretTicks++;
              if (postLockTurretTicks >= Math.max(3, Math.round(0.15 * hz))) dangerAt = t + 1;
            } else if (dangerAt >= 0 && t > dangerAt && !catalogDualiesTurret(cs)) {
              exitedOnDanger = true;
              break;
            }
          }
          e.pos.set(a.pos.x, 0, a.pos.z + 7.5);
        }
        assert.ok(rolled, `${id} rolled @ ${hz}`);
        assert.ok(postLockTurretTicks >= Math.max(3, Math.round(0.15 * hz)),
          `${id} holds turret after lock expires when safe @ ${hz}: got ${postLockTurretTicks}`);
        assert.ok(exitedOnDanger, `${id} exits turret on danger @ ${hz}`);
      }

      // 3. Remaining roll reactive chain under fire (and never jumps when budget is spent).
      {
        f.setRandom(() => 0.01);
        const { a, b, e } = setup(f, 's3-maneuver-short', 5.0);
        // Put bot into post-roll turret with 1 roll spent (1 roll remaining out of 2) and long dodgeCd.
        step(f, a, b, dt);
        const cs = a.weaponRunner.catalogState;
        cs.roll = null; cs.rolls = 1; cs.turret = 0.4; cs.turretHeld = true;
        b.dodgeCd = 2.0;
        b._dualiesChainCd = 0;
        a.lastDamage = 0; a.ink = 100;
        let chained = false;
        for (let t = 0; t < Math.ceil(0.3 * hz); t++) {
          a.lastDamage = 0; a.ink = 100;
          step(f, a, b, dt);
          if (cs.roll && cs.rolls === 2) { chained = true; break; }
          e.pos.set(a.pos.x, 0, a.pos.z + 5.0);
        }
        assert.ok(chained, `s3-maneuver-short chains remaining 2nd roll under fire @ ${hz}`);
      }
    }
  } finally { f.restoreRandom(); }
});

test('Splatana: grounded step-lunge activates from 180° backpedal and suppresses cleanly from forward walk at 30/60/120Hz', async () => {
  const f = await makeBotSpecialFixture();
  try {
    for (const hz of HZ) {
      const dt = 1 / hz;
      for (const [id, lungeDist, suppressDist, commitCh, suppCh] of [
        ['s3-saber-normal', 3.5, 10.0, 0.48, 0.64],
        ['s3-saber-lite', 3.2, 11.0, 0.20, 0.42],
        ['s3-saber-heavy', 4.2, 10.0, 0.48, 0.64],
      ]) {
        // Activation from 180° backpedal right up to stepCommitCharge
        {
          f.setRandom(makePrng(555));
          const { a, b, e } = setup(f, id, lungeDist);
          b.dodgeCd = 100;
          let stepped = null, firstCommitDot = null;
          for (let t = 0; t < Math.ceil(1.5 * hz); t++) {
            a.ink = 100;
            const prevSerial = a.weaponRunner.catalogState?.saberSwing?.serial || 0;
            const ch = a.weaponRunner.charge;
            if (ch < commitCh) { b.mvYaw = Math.PI; b.mvMag = 1.0; }
            const it = step(f, a, b, dt);
            if (ch >= commitCh && a.weaponRunner.charging && firstCommitDot === null) {
              firstCommitDot = it.mx * a.aimDir.x + it.mz * a.aimDir.z;
            }
            const cs = a.weaponRunner.catalogState;
            if ((cs?.saberSwing?.serial || 0) > prevSerial && cs?.saberSwing?.key === 'saber-vertical') {
              stepped = cs.saberSwing.stepped;
              break;
            }
            e.pos.set(a.pos.x, 0, a.pos.z + lungeDist);
          }
          assert.ok(firstCommitDot !== null && firstCommitDot >= 0.95,
            `${id} snaps move forward on commit tick @ ${hz}: dot=${firstCommitDot}`);
          assert.equal(stepped, true, `${id} activates grounded step-lunge from 180° backpedal @ ${hz}`);
        }

        // Suppression from forward walk right up to stepSuppressCharge
        {
          f.setRandom(makePrng(555));
          const { a, b, e } = setup(f, id, suppressDist);
          b.dodgeCd = 100;
          let stepped = null, firstSuppDot = null;
          for (let t = 0; t < Math.ceil(1.5 * hz); t++) {
            a.ink = 100;
            const prevSerial = a.weaponRunner.catalogState?.saberSwing?.serial || 0;
            const ch = a.weaponRunner.charge;
            if (ch < suppCh) { b.mvYaw = 0; b.mvMag = 1.0; }
            const it = step(f, a, b, dt);
            if (ch >= suppCh && a.weaponRunner.charging && firstSuppDot === null) {
              firstSuppDot = it.mx * a.aimDir.x + it.mz * a.aimDir.z;
            }
            const cs = a.weaponRunner.catalogState;
            if ((cs?.saberSwing?.serial || 0) > prevSerial && cs?.saberSwing?.key === 'saber-vertical') {
              stepped = cs.saberSwing.stepped;
              break;
            }
            e.pos.set(a.pos.x, 0, a.pos.z + suppressDist);
          }
          assert.ok(firstSuppDot !== null && firstSuppDot < 0.80,
            `${id} snaps move off-forward on suppress tick @ ${hz}: dot=${firstSuppDot}`);
          assert.equal(stepped, false, `${id} suppresses step-lunge from forward walk @ ${hz}`);
        }
      }
    }
  } finally { f.restoreRandom(); }
});

test('Dualies (Glooga / s3-maneuver-gallon): probes exact 5.0m runner endpoint when MoveDist/SlipMoveFrame are omitted', async () => {
  const f = await makeBotSpecialFixture();
  try {
    f.setRandom(() => 0.01);
    const { a, b, e } = setup(f, 's3-maneuver-gallon', 4.5);
    assert.equal(catalogDualiesSlideDistance(a.weapon.catalogRecord, true), 5,
      'Glooga Dualies shared slide distance must match runner default MoveDist=5 without SlipMoveFrame');
    // Gap specifically at x in [-5.15, -4.85] (past old 4.7 probe, before old 5.3 probe; real endpoint is -5.0).
    const origWet = b._wet.bind(b);
    b._wet = (x, z, y) => ((x <= -4.85 && x >= -5.15) ? true : origWet(x, z, y));
    let dir = null;
    for (let t = 0; t < 30 && !dir; t++) {
      a.lastDamage = 0; a.ink = 100;
      step(f, a, b, 1 / 60);
      const roll = a.weaponRunner.catalogState?.roll;
      if (roll) dir = roll.direction.clone();
      e.pos.set(a.pos.x, 0, a.pos.z + 4.5);
    }
    assert.ok(dir, 'Glooga rolled away from the 5.0m gap');
    assert.ok(dir.x > 0.9, `Glooga must reject left side with gap at -5.0m and roll right (+x), got dir.x=${dir.x.toFixed(2)}`);
  } finally { f.restoreRandom(); }
});
