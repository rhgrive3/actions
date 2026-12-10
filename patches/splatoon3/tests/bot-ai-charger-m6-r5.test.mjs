import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChargerTurfPaint } from '../runtime/bot-ai-charger.mjs';

// m6-r5 regression: s3-charger-longscope full-charge release must be deferred
// (not fired) while the aim spring still lags a refreshed target yaw by
// >0.20 rad and full-hold time is <0.35s. Firing in that window lands the
// stripe off-scan (r4 trace: gap>=0.2 rad -> median realised paint 7.5-11.9
// vs 34.7 for gap<0.1). Once converged, or past the hold cap, release proceeds.
// Other weapons (normalscope already guarded by isStdPair) are unchanged.

function makeMove() {
  return {
    x: 0, y: 0, z: 1,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

const G = {
  time: 100,
  level: {
    bounds: { minX: -60, maxX: 60, minZ: -60, maxZ: 60 },
    groundHeight: () => 0,
    raycastHit: () => ({ dist: 25.0 }),
  },
  paint: {
    grid: new Uint8Array(64),
    regionStats(_x, _y, _z, _r, _t, out) {
      const res = out || { n: 0, own: 0, enemy: 0 };
      res.n = 20; res.own = 0.2; res.enemy = 0;
      return res;
    },
  },
  nav: { nodes: Array.from({ length: 24 }, (_, i) => ({ x: 0, y: 0, z: i * 2 })) },
  match: { mode: 'turf', time: 90 },
};

function runChargingFull({ weapon, aimYaw, targetYaw, fullHoldT, inkFrac = 0.85 }) {
  const brain = {
    t: 100, _chargerScanT: 100, _chargerScanX: 0, _chargerScanZ: 0,
    _chargerTargetYaw: targetYaw, _chargerTargetLen: 24,
    _chargerActiveTargetCharge: 1.0, _chargerFullHoldT: fullHoldT,
    _chargerShotCount: 0, sweep: 0, paintPause: 0, _turfPaintLatch: true,
  };
  const actor = {
    id: 960, team: 1, alive: true,
    pos: { x: 0, y: 0, z: 0 },
    groundTeam: 1, aimYaw, aimPitch: -0.05,
    weapon,
    weaponRunner: { charging: true, charge: 1.0, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  applyChargerTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, inkFrac, {
    wantPaintNow: true,
    pitchReady: true,
    cache: {
      multiActive: true, effOwn: 0.2, effEnemy: 0.0,
      farUnpaintedDist: 14.5, farNeed: 0.8, probeReach: 14.5,
      nearUnpainted: true, nearOwn: 0.2, nearEnemy: 0,
    },
  });
  return actor.intent;
}

const LONGSCOPE = { id: 's3-charger-longscope', sourceMainActor: 'WeaponChargerLongScope', rangeMax: 31.05, chargeTime: 1.533, scoped: true };
const NORMALSCOPE = { id: 's3-charger-normalscope', sourceMainActor: 'WeaponChargerScope', rangeMax: 28.0, chargeTime: 1.0, scoped: true };

test('r5: longscope defers full release while aim lags refreshed target by >0.20 rad', () => {
  const it = runChargingFull({ weapon: LONGSCOPE, aimYaw: 0, targetYaw: 0.5, fullHoldT: 0.05 });
  assert.equal(it.fire, true, 'must hold charge (not fire) while spring trails target');
});

test('r5: longscope releases promptly when aim is converged (gap 0.05)', () => {
  const it = runChargingFull({ weapon: LONGSCOPE, aimYaw: 0, targetYaw: 0.05, fullHoldT: 0.05 });
  assert.equal(it.fire, false, 'converged aim must release immediately (no added latency)');
});

test('r5: longscope releases past hold cap even with large gap (0.35s cap)', () => {
  const it = runChargingFull({ weapon: LONGSCOPE, aimYaw: 0, targetYaw: 0.5, fullHoldT: 0.4 });
  assert.equal(it.fire, false, 'hold cap must force release to avoid indefinite stall');
});

test('r5: longscope low-ink emergency still releases despite large gap', () => {
  const it = runChargingFull({ weapon: LONGSCOPE, aimYaw: 0, targetYaw: 0.5, fullHoldT: 0.05, inkFrac: 0.01 });
  assert.equal(it.fire, false, 'lowInkEmergencyRelease must not be deferred');
});

test('r5 isolation: normalscope behaviour unchanged with large gap', () => {
  const it = runChargingFull({ weapon: NORMALSCOPE, aimYaw: 0, targetYaw: 0.5, fullHoldT: 0.05 });
  assert.equal(it.fire, false, 'normalscope already guarded by isStdPair; r5 gate is longscope-only');
});
