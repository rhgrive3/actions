import { adaptIntegratedBotSource } from '../bot-integration-2099-adapter.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { applyChargerTurfPaint } from '../runtime/bot-ai-charger.mjs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { DIFFICULTY } from '../../../inkwave-public/src/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// m2-r2 H1 regression: s3-charger-long tap-paints near unpainted ground even
// when the scanned corridor is long (corridorLong), instead of spending a
// 25%-ink full charge (18.4 full episodes/bot at ~24 ink each in D trace vs
// 36.4 taps at ~1.5 ink; tap 18.5m2/2.25% vs full 130.7m2/25% per TUNING.long).
// Full-charge corridor shots still fire when near ground is already own ink.
// Other weapons (longscope/standard) keep the D corridor-full behaviour.

function makeMove(x = 0, z = 1) {
  return {
    x, y: 0, z,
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

function paintTargetFor(weapon, nearUnpainted) {
  const brain = {
    t: 100, _chargerScanT: 100, _chargerScanX: 0, _chargerScanZ: 0,
    _chargerTargetYaw: 0, _chargerTargetLen: 20,
    _chargerShotCount: 0, sweep: 0, paintPause: 0, _turfPaintLatch: true,
  };
  const actor = {
    id: 910, team: 1, alive: true,
    pos: { x: 0, y: 0, z: 0 },
    groundTeam: 1, aimYaw: 0, aimPitch: -0.05,
    weapon,
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  applyChargerTurfPaint(brain, G, actor, 1 / 60, makeMove(0, 1), true, 0, 0.85, {
    wantPaintNow: true,
    pitchReady: true,
    cache: {
      multiActive: true, effOwn: 0.2, effEnemy: 0.0,
      farUnpaintedDist: 14.5, farNeed: 0.8, probeReach: 14.5,
      nearUnpainted, nearOwn: nearUnpainted ? 0.2 : 0.9, nearEnemy: 0,
    },
  });
  return brain._chargerActiveTargetCharge;
}

const ELITER = { id: 's3-charger-long', sourceMainActor: 'WeaponChargerLong', rangeMax: 29.05, chargeTime: 1.533 };
const ELITER_SCOPE = { id: 's3-charger-longscope', sourceMainActor: 'WeaponChargerLongScope', rangeMax: 31.05, chargeTime: 1.533 };
const STANDARD = { id: 'charger', sourceMainActor: 'WeaponChargerNormal', rangeMax: 26.0, chargeTime: 1.0 };

// m2-r2 H2 regression: s3-charger-long awareness must cover its real reach
// (29.05m, like longscope 32.5/31.05). On D, long has no _wAw entry and falls
// back to the 21m base, so the 2-pre pre-charge band (effRange*1.05 = 30.5m)
// is unreachable and first contact happens at <=21m with a 1.53s full charge
// still ahead (D trace: 15/39 deaths with last-alive target distance in the
// 17.4-21m anchored band). Perception stays LOS- and swim-stealth-gated
// (same _perceive mechanism as longscope since #2090).
function runPerceive({ weaponId, enemyDist, los = true, swim = false, speed = 0, diffName = 'normal' }) {
  const botsSrc = adaptIntegratedBotSource('src/game/bots.js', fs.readFileSync(
    path.resolve(__dirname, '../../../inkwave-public/src/game/bots.js'), 'utf8'));
  const start = botsSrc.indexOf('  _perceive(');
  const end = botsSrc.indexOf('\n  }', start);
  assert.ok(start >= 0 && end > start, 'composed _perceive method must be extractable');
  const src = botsSrc.slice(start, end + 4);
  const local = { id: 'bot', team: 0, alive: true, pos: new THREE.Vector3(0, 0, 0), weapon: { id: weaponId } };
  const enemy = {
    id: 'enemy', team: 1, alive: true,
    form: swim ? 'squid' : 'kid', anim: { form: swim ? 'swim' : 'kid' },
    pos: new THREE.Vector3(enemyDist, 0, 0), vel: new THREE.Vector3(speed, 0, 0),
  };
  const G = { actors: [local, enemy], physics: { los: () => los } };
  const brain = {
    a: local, diff: DIFFICULTY[diffName], target: null, react: 0,
    seeTimer: 0, lostTimer: 0, repath: 10, acqT: 10, acqSignY: 0, acqSignP: 0,
    // reset() state that _perceive writes when LOS is confirmed (lastSeen snapshot, PR #2099 review G2)
    lastSeenPos: { x: 0, y: 0, z: 0, copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; } }, hasLastSeen: false, _lastSeenForm: 'kid',
  };
  const fn = new Function('G', '_v', '_v2', 'Math', `return ({${src}})._perceive;`)(
    G, new THREE.Vector3(), new THREE.Vector3(), Math);
  fn.call(brain);
  return brain.target;
}

test('H2: s3-charger-long perceives visible enemy inside 30.4m but not beyond', () => {
  assert.equal(runPerceive({ weaponId: 's3-charger-long', enemyDist: 25 })?.id, 'enemy',
    'long must spot visible enemy at 25m (pre-charge band reachable)');
  assert.equal(runPerceive({ weaponId: 's3-charger-long', enemyDist: 30.35 })?.id, 'enemy',
    'long must spot visible enemy at 30.35m');
  assert.equal(runPerceive({ weaponId: 's3-charger-long', enemyDist: 30.45 }), null,
    'long must not spot enemy beyond 30.4m');
});

test('H2: long perception remains LOS-gated and swim-stealth-gated', () => {
  assert.equal(runPerceive({ weaponId: 's3-charger-long', enemyDist: 25, los: false }), null,
    'occluded enemy at 25m must never be targeted');
  assert.equal(runPerceive({ weaponId: 's3-charger-long', enemyDist: 12, swim: true, speed: 10 }), null,
    'submerged enemy must never be targeted');
});

test('H2 isolation: light/standard perception unchanged', () => {
  assert.equal(runPerceive({ weaponId: 's3-charger-light', enemyDist: 25 }), null,
    'light keeps 23.5m awareness');
  assert.equal(runPerceive({ weaponId: 'charger', enemyDist: 30 }), null,
    'standard keeps 28.5m awareness');
});

// m2-r3: same mechanism & calibration as the other chargers' _wAw entries.
// #2090 calibrated longscope awareness as reach x 1.047 (32.5 / 31.05). The
// long entry added in H2 uses the identical factor for its scope pair
// (30.4 / 29.05), goes through the same _perceive scaling/cap
// (_wAw * baseAw/21, max 38), and stays behind the same LOS raycast and
// swim-stealth early-out as every other weapon entry (anti-cheat gate).
test('H2-r3 calibration: long awareness uses same scope factor as longscope (reach x 1.047)', () => {
  const botsSrc = adaptIntegratedBotSource('src/game/bots.js', fs.readFileSync(
    path.resolve(__dirname, '../../../inkwave-public/src/game/bots.js'), 'utf8'));
  const grab = (id) => {
    const m = botsSrc.match(new RegExp(`_wid === '${id}'\\) _wAw = ([0-9.]+)`));
    assert.ok(m, `bots.js must carry a _wAw entry for ${id}`);
    return Number(m[1]);
  };
  const longAw = grab('s3-charger-long');
  const scopeAw = grab('s3-charger-longscope');
  assert.ok(longAw > 29.05 && longAw < 29.05 * 1.05,
    `long awareness ${longAw} must exceed real reach 29.05 but stay inside the 1.05 pre-charge band`);
  assert.ok(Math.abs(longAw / 29.05 - scopeAw / 31.05) < 0.002,
    `scope-pair factor mismatch: long ${longAw}/29.05 vs longscope ${scopeAw}/31.05`);
});

test('H2-r3: difficulty scaling applies to long exactly like longscope; longscope boundary unchanged', () => {
  assert.equal(runPerceive({ weaponId: 's3-charger-long', enemyDist: 35, diffName: 'hard' })?.id, 'enemy',
    'hard: 30.4*26/21=37.6m awareness must spot 35m');
  assert.equal(runPerceive({ weaponId: 's3-charger-long', enemyDist: 23, diffName: 'easy' })?.id, 'enemy',
    'easy: 30.4*16/21=23.2m awareness must spot 23m');
  assert.equal(runPerceive({ weaponId: 's3-charger-long', enemyDist: 25, diffName: 'easy' }), null,
    'easy: 25m is beyond scaled 23.2m awareness');
  assert.equal(runPerceive({ weaponId: 's3-charger-longscope', enemyDist: 32.45 })?.id, 'enemy',
    'longscope keeps 32.5m awareness');
  assert.equal(runPerceive({ weaponId: 's3-charger-longscope', enemyDist: 32.55 }), null,
    'longscope must not spot beyond 32.5m');
});
