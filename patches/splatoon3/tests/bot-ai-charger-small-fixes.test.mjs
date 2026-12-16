import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChargerCombat, applyChargerTurfPaint, CHARGER_COMBAT_TUNING } from '../runtime/bot-ai-charger.mjs';

function makeMove(x = 0, z = 1) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

test('R-PEN combat tuning has no unread panicCharge; other archetypes keep theirs', () => {
  assert.equal('panicCharge' in CHARGER_COMBAT_TUNING.pencil, false);
  for (const [name, t] of Object.entries(CHARGER_COMBAT_TUNING)) {
    if (name !== 'pencil') assert.ok(Number.isFinite(t.panicCharge), `${name}.panicCharge`);
  }
});

// The R-PEN lane-skip aim hold must use the same sanitised dt as the rest of
// applyChargerTurfPaint. A NaN/oversized dt used to poison the 0.35 s hold timer,
// so the round fired on the press tick toward the stale lane.
test('R-PEN lane-skip hold timer uses the clamped dt', () => {
  for (const badDt of [NaN, 0, 2]) {
    const G = {
      time: 20,
      level: { bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } },
      paint: {
        grid: {},
        regionStats(x, y, z, r, team, out) {
          const stale = Math.abs(Math.atan2(x, z) - 0.26) < 0.12;
          out.own = stale ? 1 : 0; out.enemy = 0; out.empty = stale ? 0 : 1; out.n = 1;
          return out;
        },
      },
      match: { mode: 'turf', time: 110 },
    };
    const pencil = {
      id: 301, team: 0, groundTeam: 0, pos: { x: 0, y: 0, z: 0 }, aimYaw: 0,
      weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', chargeTime: 1.2 },
      weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 3, pending: false } },
      intent: { fire: false, squid: false }, _prevIntent: { fire: false },
    };
    const brain = {
      t: 20, sweep: 0, paintPause: 0, aimYaw: 0.26,
      _turfPaintLatch: true, _turfPaintValidated: true,
      _pencilYaws: new Float64Array([0.26, -0.26, 0.52, 0.0, -0.52]),
      _pencilQueueLen: 5, _pencilQueueIdx: 0, _pencilLastRounds: 3,
      _chargerScanT: 20, _chargerScanX: 0, _chargerScanZ: 0, _chargerTargetYaw: 0.26,
    };
    const cache = { effOwn: 0.2, effEnemy: 0, flankBias: 0 };
    for (let i = 0; i < 2; i++) {
      applyChargerTurfPaint(brain, G, pencil, badDt, makeMove(), true, 0, 0.85, { pitchReady: true, wantPaintNow: true, cache });
      pencil._prevIntent.fire = pencil.intent.fire;
      assert.ok(Number.isFinite(brain._pencilAimHoldT) && brain._pencilAimHoldT < 0.1, `dt=${badDt}: hold timer ${brain._pencilAimHoldT}`);
      assert.equal(pencil.intent.fire, true, `dt=${badDt}: press held while aim is still on the stale lane`);
      assert.equal(brain._pencilAimHoldYaw, -0.26, `dt=${badDt}: hold stays armed, no shot at the stale lane`);
    }
  }
});

test('R-PEN recovery floor aim reuses its remembered-lane buffer', () => {
  const hz = 60;
  const brain = { react: 0, strafeS: 0.5, aimYaw: 0, aimPitch: 0 };
  const actor = { id: 502, team: 0, alive: true, grounded: true, hp: 100, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-charger-pencil', sourceMainActor: 'WeaponChargerPencil', rangeMax: 26.04 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 3, pending: false, pressed: true } },
    intent: { fire: true, squid: false }, _prevIntent: { fire: true } };
  const ctx = { dist: 8, range: 23.4, dx: 0, dz: 8, enemyVisible: true, aimed: false, off: 0.30, inkFrac: 0.8,
    idealYaw: 0.3, idealPitch: 0, wantYaw: 0.3, wantPitch: 0 };
  const G = { level: { groundHeight: () => 0 },
    paint: { regionStats(x, y, z, r, team, out) { return Object.assign(out, { own: 0, enemy: 0, empty: 1, n: 1 }); } },
    physics: { raycast(o, d, len, out) { out.hit = false; out.dist = 0; return out; } } };
  let aim = null;
  for (let i = 0; i <= hz && !brain._pencilCombatPaintPoint; i++) aim = applyChargerCombat(brain, G, actor, 1 / hz, makeMove(), ctx);
  const point = brain._pencilCombatPaintPoint;
  assert.ok(point && Number.isFinite(point.x) && Number.isFinite(point.z), 'recovery picked a floor point');
  assert.ok(aim.wantPitch < 0, 'aims down at the floor point');
  brain._pencilCombatPaintPoint = null; // caller drops the lane; next pick must reuse the buffer
  const again = applyChargerCombat(brain, G, actor, 1 / hz, makeMove(), ctx);
  assert.equal(brain._pencilCombatPaintPoint, point, 'same per-brain buffer object');
  assert.ok(Math.abs(again.wantYaw - aim.wantYaw) < 1e-9 && Math.abs(again.wantPitch - aim.wantPitch) < 1e-9);
});
