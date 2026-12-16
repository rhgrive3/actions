// 2026-12-15: Range Blaster / Splat Charger turf paint placement and Bucket
// Slosher lead. Bot decision logic only (no retail Splatoon 3 data); the
// measured effect is in reports/bot-paint-kill-fix-20261215.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBlasterTurfPaint } from '../runtime/bot-ai-blaster.mjs';
import { applyChargerTurfPaint } from '../runtime/bot-ai-charger.mjs';
import { applySlosherCombat } from '../runtime/bot-ai-slosher.mjs';

function makeMove(x = 0, z = 1) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
    lengthSq() { return this.x * this.x + this.z * this.z; },
  };
}

// Floor paint by point: `unpainted(x, z)` true -> empty, else own.
function paintMock(unpainted) {
  return {
    grid: new Uint8Array(1),
    regionStats(x, _y, z, _r, _team, out = {}) {
      const e = unpainted(x, z) ? 1 : 0;
      out.own = 1 - e; out.enemy = 0; out.empty = e; out.n = 10;
      return out;
    },
  };
}

function rangeBlaster(aimYaw) {
  return {
    id: 1, team: 0, pos: { x: 0, y: 0, z: 0 }, grounded: true, groundTeam: 1, lastDamage: 5, aimYaw, aimPitch: 0,
    weapon: { id: 's3-blaster-long', kind: 'blaster', range: 17, splashRadius: 2.5, inkPerShot: 11,
      catalogRecord: { family: 'blaster', sourceRow: 'Blaster_Long_00' } },
    intent: { fire: false, squid: false, jump: false, sub: false, special: false },
    weaponRunner: { cooldown: 0, s3PostShotRemaining: 0, catalogState: { pending: false } },
  };
}

test('Range Blaster turf: aims the airburst at unpainted floor and fires once the aim is there', () => {
  // Only the right-hand side (x > 4 at the 13.5 m burst point) is unpainted.
  const G = { match: { mode: 'turf', time: 120 }, paint: paintMock((x) => x > 4) };
  const brain = { t: 1, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  const actor = rangeBlaster(0);
  const out = applyBlasterTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.9, { pitchReady: true, wantPaintNow: true });
  assert.ok(out && out.wantYaw > 0.3, `turns to the unpainted side (wantYaw=${out?.wantYaw})`);
  assert.equal(actor.intent.fire, false, 'does not fire the burst onto own ink while turning');

  const turned = rangeBlaster(out.wantYaw);
  const brain2 = { t: 1, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  applyBlasterTurfPaint(brain2, G, turned, 1 / 60, makeMove(), true, 0, 0.9, { pitchReady: true, wantPaintNow: true });
  assert.equal(turned.intent.fire, true, 'fires when aimed at the unpainted burst point');
});

test('Range Blaster turf: holds the 11% shot and swims on when every burst point is own ink', () => {
  const G = { match: { mode: 'turf', time: 120 }, paint: paintMock(() => false) };
  const brain = { t: 1, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  const actor = rangeBlaster(0);
  applyBlasterTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.9, { pitchReady: true, wantPaintNow: true });
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.squid, true);
});

test('Splat Charger turf: walks the route while charging instead of weaving sideways', () => {
  const G = { time: 5, match: { mode: 'turf', time: 90 }, paint: paintMock(() => true),
    level: { bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 } } };
  const brain = { t: 5, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0,
    path: [{ x: 0, z: 0 }, { x: 0, z: 10 }], _chargerScanT: 5, _chargerActiveTargetCharge: 1 };
  const actor = {
    id: 4, team: 0, alive: true, groundTeam: 0, pos: { x: 0, y: 0, z: 0 }, aimYaw: 0, aimPitch: 0, form: 'kid',
    weapon: { id: 'charger', sourceMainActor: 'WeaponChargerNormal', chargeTime: 1.0 },
    weaponRunner: { charging: true, charge: 0.4, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  const move = makeMove(0, 1);
  applyChargerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.8, {
    pitchReady: true, wantPaintNow: true, cache: { effOwn: 0.2, effEnemy: 0, flankBias: 0.3 },
  });
  assert.equal(actor.intent.fire, true, 'keeps charging');
  assert.ok(Math.abs(move.x) < 1e-9 && move.z > 0.99, `route move kept (move=${move.x},${move.z})`);
});

test('Bucket Slosher: leads a strafing target by the real glob arrival, not the legacy 0.88 s', () => {
  // Target 9 m ahead strafing +x at 5 m/s. bots.js leads by 0.2 + 9 / (15 * 0.88) = 0.88 s.
  const target = { pos: { x: 0, y: 0, z: 9 }, vel: { x: 5, y: 0, z: 0 } };
  const legacyYaw = Math.atan2(5 * 0.882, 9);
  const brain = { t: 3, react: 0, strafeS: 0.5, aimYaw: legacyYaw, aimPitch: 0.05, target, _trackedTarget: () => target };
  const actor = {
    id: 9, team: 0, pos: { x: 0, y: 0, z: 0 }, groundTeam: 1, grounded: true, form: 'kid', hp: 100,
    weapon: { id: 'slosher', kind: 'slosher', range: 14.5, windup: 0.2, sourceMainActor: 'WeaponSlosherStrong' },
    weaponRunner: { cooldown: 0, catalogState: { pending: false } },
    intent: { fire: false, squid: false, jump: false, sub: false, special: false },
  };
  const ctx = { family: 'slosher', dist: 9, range: 14.5, dx: 0, dz: 9, dy: 0, enemyVisible: true, aimed: true,
    off: 0.02, inkFrac: 0.9, idealYaw: legacyYaw, idealPitch: -0.05, wantYaw: legacyYaw, wantPitch: -0.05 };
  const out = applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), ctx);
  // 0.2 s windup + 7.5 F flight at 9 m (probe knots) = ~0.32 s -> 1.6 m lead.
  const expected = Math.atan2(5 * (0.2 + 6 / 60), 9);
  assert.ok(out && Math.abs(out.wantYaw - expected) < 0.03, `wantYaw ${out?.wantYaw} ~ ${expected}`);
  assert.equal(actor.intent.fire, false, 'aim still on the legacy over-lead point: no swing yet');
});

// 2026-12-16: the same placement / lead applied to similar weapons (measured per
// weapon in reports/bot-paint-kill-fix-20261215.md; weapons without a measured gain
// stay out).
test('every blaster archetype samples its own measured burst point for turf paint', () => {
  const cases = [
    ['blaster', 'Blaster_Middle_00', 10.0],
    ['s3-blaster-short', 'Blaster_Short_00', 7.5],
    ['s3-blaster-lightshort', 'Blaster_LightShort_00', 9.0],
    ['s3-blaster-light', 'Blaster_Light_00', 15.0],
    ['s3-blaster-lightlong', 'Blaster_LightLong_00', 17.5],
    ['s3-blaster-precision', 'Blaster_Precision_00', 14.4],
  ];
  for (const [id, row, burst] of cases) {
    const seen = [];
    const G = { match: { mode: 'turf', time: 120 }, paint: {
      regionStats(x, _y, z, _r, _t, out = {}) { seen.push(Math.hypot(x, z)); out.own = 0; out.enemy = 0; out.empty = 1; out.n = 10; return out; },
    } };
    const actor = rangeBlaster(0);
    actor.weapon = { ...actor.weapon, id, catalogRecord: { family: 'blaster', sourceRow: row } };
    const brain = { t: 1, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
    applyBlasterTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.9, { pitchReady: true, wantPaintNow: true });
    assert.ok(seen.length >= 9, `${id} scans the burst fan`);
    assert.ok(seen.every((d) => Math.abs(d - burst) < 0.01), `${id} samples at ${burst} m (got ${seen[0]})`);
  }
});

test('Bamboozler and Goo Tuber also walk the route while charging; E-liter keeps its strafe', () => {
  const run = (id, sourceMainActor) => {
    const G = { time: 5, match: { mode: 'turf', time: 90 }, paint: paintMock(() => true),
      level: { bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 } } };
    const brain = { t: 5, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0,
      path: [{ x: 0, z: 0 }, { x: 0, z: 10 }], _chargerScanT: 5, _chargerActiveTargetCharge: 1 };
    const actor = {
      id: 4, team: 0, alive: true, groundTeam: 0, pos: { x: 0, y: 0, z: 0 }, aimYaw: 0, aimPitch: 0, form: 'kid',
      weapon: { id, sourceMainActor, chargeTime: 1.0 },
      weaponRunner: { charging: true, charge: 0.4, cooldown: 0 },
      intent: { fire: true, squid: false },
    };
    const move = makeMove(0, 1);
    applyChargerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.8, {
      pitchReady: true, wantPaintNow: true, cache: { effOwn: 0.2, effEnemy: 0, flankBias: 0.3 },
    });
    return { fire: actor.intent.fire, side: Math.abs(move.x) };
  };
  for (const [id, src] of [['s3-charger-light', 'WeaponChargerLight'], ['s3-charger-keeper', 'WeaponChargerKeeper']]) {
    const r = run(id, src);
    assert.equal(r.fire, true, `${id} keeps charging`);
    assert.ok(r.side < 1e-9, `${id} keeps the route move while charging`);
  }
  const eliter = run('s3-charger-long', 'WeaponChargerLong');
  assert.equal(eliter.fire, true);
  assert.ok(eliter.side > 0.05, 'E-liter keeps its strafe (no measured gain)');
});

test('Sloshers with a measured arrival time are re-led; Explosher keeps the bots.js lead', () => {
  const target = { pos: { x: 0, y: 0, z: 9 }, vel: { x: 5, y: 0, z: 0 } };
  const legacyYaw = Math.atan2(5 * 0.88, 9);
  const run = (id, sourceMainActor) => {
    const brain = { t: 3, react: 0, strafeS: 0.5, aimYaw: legacyYaw, aimPitch: 0.05, target, _trackedTarget: () => target };
    const actor = {
      id: 9, team: 0, pos: { x: 0, y: 0, z: 0 }, groundTeam: 1, grounded: true, form: 'kid', hp: 100, lastDamage: 9,
      weapon: { id, kind: 'slosher', range: 14, sourceMainActor },
      weaponRunner: { cooldown: 0, catalogState: { pending: false } },
      intent: { fire: false, squid: false, jump: false, sub: false, special: false },
    };
    const ctx = { family: 'slosher', dist: 9, range: 14, dx: 0, dz: 9, dy: 0, enemyVisible: true, aimed: true,
      off: 0.02, inkFrac: 0.9, idealYaw: legacyYaw, idealPitch: -0.05, wantYaw: legacyYaw, wantPitch: -0.05 };
    return applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), ctx);
  };
  // Arrival at 9 m (probe knots): tri 0.325, machine 0.30, blob 0.35, dread 0.35 s.
  for (const [id, src, lead] of [
    ['s3-slosher-diffusion', 'WeaponSlosherDiffusion', 0.325],
    ['s3-slosher-launcher', 'WeaponSlosherLauncher', 0.30],
    ['s3-slosher-bathtub', 'WeaponSlosherBathtub', 0.35],
    ['s3-slosher-double', 'WeaponSlosherDouble', 0.35],
  ]) {
    const out = run(id, src);
    assert.ok(out && Math.abs(out.wantYaw - Math.atan2(5 * lead, 9)) < 0.02, `${id} re-led (wantYaw=${out?.wantYaw})`);
  }
  const ex = run('s3-slosher-washtub', 'WeaponSlosherWashtub');
  assert.ok(!ex || Math.abs(ex.wantYaw - legacyYaw) < 1e-9, 'Explosher yaw untouched');
});
