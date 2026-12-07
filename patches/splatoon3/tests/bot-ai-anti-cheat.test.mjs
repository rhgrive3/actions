import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { botWeakWeaponCombat } from '../runtime/bot-weak-weapon-combat.mjs';
import { botApplyTurfPaintMechanics } from '../runtime/bot-turf-paint.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_DIR = path.resolve(__dirname, '../runtime');

function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object' || Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key]);
  }
  return obj;
}

function makeMove(x = 0, z = 1) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

const ALL_9_WEAPONS = [
  { family: 'charger', id: 's3-charger-normal', sourceMainActor: 'WeaponChargerNormal', range: 24, rangeMax: 24, damage: 160, inkCost: 0.18, chargeTime: 1.0, catalogRecord: { family: 'charger', sourceActor: 'WeaponChargerNormal', fullChargeSec: 1.0 } },
  { family: 'blaster', id: 's3-blaster-lightlong', sourceMainActor: 'WeaponBlasterLightLong', range: 19.2, splashRadius: 2.4, damage: 85, inkCost: 0.091, catalogRecord: { family: 'blaster', sourceActor: 'WeaponBlasterLightLong', shotSpeed: 1.6, shotStraightFrame: 13 } },
  { family: 'roller', id: 's3-roller-heavy', sourceMainActor: 'WeaponRollerHeavy', range: 19.5, damage: 180, inkCost: 0.18, catalogRecord: { family: 'roller', sourceActor: 'WeaponRollerHeavy' } },
  { family: 'splatana', id: 's3-saber-heavy', sourceMainActor: 'WeaponSaberHeavy', range: 16, damage: 80, inkCost: 0.13, catalogRecord: { family: 'splatana', sourceActor: 'WeaponSaberHeavy' } },
  { family: 'brush', id: 's3-brush-heavy', sourceMainActor: 'WeaponBrushHeavy', range: 11.4, damage: 60, inkCost: 0.048, catalogRecord: { family: 'brush', sourceActor: 'WeaponBrushHeavy' } },
  { family: 'brella', id: 's3-shelter-wide', sourceMainActor: 'WeaponShelterWide', range: 13.5, damage: 119, inkCost: 0.11, catalogRecord: { family: 'brella', sourceActor: 'WeaponShelterWide' } },
  { family: 'stringer', id: 's3-stringer-normal', sourceMainActor: 'WeaponStringerNormal', range: 25, damage: 35, inkCost: 0.075, catalogRecord: { family: 'stringer', sourceActor: 'WeaponStringerNormal' } },
  { family: 'slosher', id: 's3-slosher-diffusion', sourceMainActor: 'WeaponSlosherDiffusion', range: 12.2, damage: 62, inkCost: 0.06, catalogRecord: { family: 'slosher', sourceActor: 'WeaponSlosherDiffusion' } },
  { family: 'splatling', id: 's3-spinner-standard', sourceMainActor: 'WeaponSpinnerStandard', range: 20, damage: 30, inkCost: 0.225, catalogRecord: { family: 'splatling', sourceActor: 'WeaponSpinnerStandard' } },
];

test('Anti-cheat: all 9 weak-weapon AI modules never mutate deep-frozen weapon records or brain.diff', () => {
  for (const wSpec of ALL_9_WEAPONS) {
    const weapon = deepFreeze(structuredClone(wSpec));
    const diff = deepFreeze({ aimError: 0.14, reaction: 0.18, leadFactor: 0.65, name: 'Pro' });
    const brain = {
      t: 12.5,
      react: 0,
      strafeS: 0.6,
      diff,
      _turfPaintLatch: true,
      _turfPaintValidated: true,
      _turfPaintNeedPaint: true,
      _turfPaintPitchReady: true,
    };
    const actor = {
      id: 7,
      team: 0,
      alive: true,
      hp: 85,
      grounded: true,
      groundTeam: 1,
      aimYaw: 0,
      aimPitch: 0,
      pos: { x: 0, y: 0, z: 0 },
      weapon,
      weaponRunner: { cooldown: 0, charging: false, charge: 0, catalogState: { pending: false, rounds: 0 } },
      intent: { fire: false, squid: false, jump: false, sub: false, special: false },
      _prevIntent: { fire: false },
    };
    const move = makeMove(0, 1);

    // Combat pass (strict mode throws TypeError on any mutation of frozen weapon or diff)
    assert.doesNotThrow(() => {
      botWeakWeaponCombat(brain, { match: { mode: 'turf', time: 120 } }, actor, 1 / 60, move, {
        family: wSpec.family,
        dist: 10.5,
        range: wSpec.range,
        dx: 0,
        dz: 10.5,
        dy: 0,
        enemyVisible: true,
        aimed: true,
        off: 0.04,
        inkFrac: 0.72,
        idealYaw: 0,
        idealPitch: 0,
        wantYaw: 0.04,
        wantPitch: 0,
      });
    }, `Combat AI for ${wSpec.family} must never mutate weapon or brain.diff`);

    // Turf paint pass
    assert.doesNotThrow(() => {
      botApplyTurfPaintMechanics(brain, { match: { mode: 'turf', time: 120 } }, actor, 1 / 60, move, true, 0, 0.72);
    }, `Turf paint AI for ${wSpec.family} must never mutate weapon or brain.diff`);

    assert.equal(brain.diff.aimError, 0.14);
    assert.equal(actor.weapon.damage, wSpec.damage);
    assert.equal(actor.weapon.range, wSpec.range);
    assert.equal(actor.weapon.inkCost, wSpec.inkCost);
  }
});

test('Anti-cheat: zero wallhack target.vel reads when enemyVisible is false', () => {
  for (const wSpec of ALL_9_WEAPONS) {
    const weapon = deepFreeze(structuredClone(wSpec));
    const hiddenTarget = {
      form: 'human',
      get vel() {
        throw new Error(`Wallhack velocity read detected in ${wSpec.family} while enemyVisible=false`);
      },
    };
    const brain = {
      t: 15.0,
      react: 0,
      lostTimer: 0.4,
      target: hiddenTarget,
      diff: deepFreeze({ aimError: 0.12 }),
    };
    const actor = {
      id: 9,
      alive: true,
      hp: 100,
      grounded: true,
      groundTeam: 1,
      pos: { x: 0, y: 0, z: 0 },
      weapon,
      weaponRunner: { cooldown: 0, charging: true, charge: 0.6, catalogState: { pending: false } },
      intent: { fire: true, squid: false, jump: false, sub: false, special: false },
      _prevIntent: { fire: true },
    };
    assert.doesNotThrow(() => {
      botWeakWeaponCombat(brain, { match: { mode: 'turf', time: 100 } }, actor, 1 / 60, makeMove(), {
        family: wSpec.family,
        dist: 12,
        range: wSpec.range,
        dx: 0,
        dz: 12,
        dy: 0,
        enemyVisible: false,
        aimed: false,
        off: 0.1,
        inkFrac: 0.75,
        idealYaw: 0,
        idealPitch: 0,
        wantYaw: 0,
        wantPitch: 0,
      });
    }, `${wSpec.family} must not read hidden target.vel when enemyVisible=false`);
  }
});

test('Anti-cheat: static source hygiene gate forbids weapon stat & brain.diff assignments in all AI modules', () => {
  const files = fs.readdirSync(RUNTIME_DIR)
    .filter((f) => /^bot-(ai-.*|weak-weapon-combat|turf-paint)\.mjs$/.test(f))
    .map((f) => path.join(RUNTIME_DIR, f));

  assert.ok(files.length >= 10, `Expected >= 10 AI runtime files, found ${files.length}`);

  const forbiddenPatterns = [
    /\b(?:w|weapon|actor\.weapon|catalogRecord)\.(?:damage|range|rangeMax|fireRate|inkCost|chargeTime|projectileSpeed|shotSpeed|blastRadius|splashRadius|paintRadius|moveSpeed)\s*=(?!=)/,
    /\bbrain\.diff\.\w+\s*=(?!=)/,
    /\baimError\s*=(?!=)/,
  ];

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].replace(/\/\/.*$/, '');
      for (const rx of forbiddenPatterns) {
        assert.equal(
          rx.test(line),
          false,
          `Forbidden stat/diff mutation pattern ${rx} matched in ${path.basename(file)}:${i + 1}: ${line.trim()}`
        );
      }
    }
  }
});
