import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { botWeakWeaponCombat } from '../runtime/bot-weak-weapon-combat.mjs';
import { botApplyTurfPaintMechanics } from '../runtime/bot-turf-paint.mjs';
import { applyChargerCombat } from '../runtime/bot-ai-charger.mjs';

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

// Target-18 regression roster (chargers, stringers, shooters, brushes, roller, brella, splatling, slosher, blaster, splatana)
const TARGET_18_WEAPONS = [
  { family: 'charger', id: 'charger', sourceMainActor: 'WeaponChargerNormal', range: 27, rangeMax: 27, damage: 160, inkCost: 0.18, chargeTime: 1.0 },
  { family: 'charger', id: 's3-charger-normalscope', sourceMainActor: 'WeaponChargerNormalScope', scoped: true, range: 26.5, rangeMax: 26.5, damage: 160, inkCost: 0.18, chargeTime: 1.0, catalogRecord: { family: 'charger', sourceActor: 'WeaponChargerNormalScope', fullChargeSec: 1.0 } },
  { family: 'charger', id: 's3-charger-long', sourceMainActor: 'WeaponChargerLong', range: 31, rangeMax: 31, damage: 180, inkCost: 0.25, chargeTime: 1.53, catalogRecord: { family: 'charger', sourceActor: 'WeaponChargerLong', fullChargeSec: 1.53 } },
  { family: 'charger', id: 's3-charger-longscope', sourceMainActor: 'WeaponChargerLongScope', scoped: true, range: 33, rangeMax: 33, damage: 180, inkCost: 0.25, chargeTime: 1.53, catalogRecord: { family: 'charger', sourceActor: 'WeaponChargerLongScope', fullChargeSec: 1.53 } },
  { family: 'charger', id: 's3-charger-pencil', sourceMainActor: 'WeaponChargerPencil', range: 26, rangeMax: 26, damage: 68, inkCost: 0.375, chargeTime: 1.2, catalogRecord: { family: 'charger', sourceActor: 'WeaponChargerPencil', fullChargeSec: 1.2 } },
  { family: 'charger', id: 's3-charger-light', sourceMainActor: 'WeaponChargerLight', range: 21, rangeMax: 21, damage: 85, inkCost: 0.07, chargeTime: 0.33, catalogRecord: { family: 'charger', sourceActor: 'WeaponChargerLight', fullChargeSec: 0.33 } },
  { family: 'shooter', id: 's3-shooter-heavy', sourceMainActor: 'WeaponShooterHeavy', range: 16.5, damage: 62, inkCost: 0.025, catalogRecord: { family: 'shooter', sourceActor: 'WeaponShooterHeavy' } },
  { family: 'splatling', id: 's3-spinner-quick', sourceMainActor: 'WeaponSpinnerQuick', range: 15.5, damage: 32, inkCost: 0.15, catalogRecord: { family: 'splatling', sourceActor: 'WeaponSpinnerQuick' } },
  { family: 'stringer', id: 's3-stringer-explosion', sourceMainActor: 'WeaponStringerExplosion', range: 21, damage: 30, inkCost: 0.085, catalogRecord: { family: 'stringer', sourceActor: 'WeaponStringerExplosion' } },
  { family: 'stringer', id: 's3-stringer-short', sourceMainActor: 'WeaponStringerShort', range: 14, damage: 30, inkCost: 0.055, catalogRecord: { family: 'stringer', sourceActor: 'WeaponStringerShort' } },
  { family: 'brella', id: 's3-shelter-wide', sourceMainActor: 'WeaponShelterWide', range: 13.5, damage: 119, inkCost: 0.11, catalogRecord: { family: 'brella', sourceActor: 'WeaponShelterWide' } },
  { family: 'blaster', id: 's3-blaster-short', sourceMainActor: 'WeaponBlasterShort', range: 9.5, splashRadius: 2.8, damage: 125, inkCost: 0.085, catalogRecord: { family: 'blaster', sourceActor: 'WeaponBlasterShort', shotSpeed: 1.1, shotStraightFrame: 6 } },
  { family: 'splatana', id: 's3-saber-lite', sourceMainActor: 'WeaponSaberLite', range: 11.5, damage: 60, inkCost: 0.035, catalogRecord: { family: 'splatana', sourceActor: 'WeaponSaberLite' } },
  { family: 'brush', id: 's3-brush-mini', sourceMainActor: 'WeaponBrushMini', brush: true, range: 7.5, damage: 36, inkCost: 0.02, catalogRecord: { family: 'brush', sourceActor: 'WeaponBrushMini' } },
  { family: 'brush', id: 's3-brush-normal', sourceMainActor: 'WeaponBrushNormal', brush: true, range: 9.5, damage: 45, inkCost: 0.032, catalogRecord: { family: 'brush', sourceActor: 'WeaponBrushNormal' } },
  { family: 'brush', id: 's3-brush-heavy', sourceMainActor: 'WeaponBrushHeavy', brush: true, range: 11.4, damage: 60, inkCost: 0.048, catalogRecord: { family: 'brush', sourceActor: 'WeaponBrushHeavy' } },
  { family: 'roller', id: 'roller', sourceMainActor: 'WeaponRollerNormal', range: 11.0, damage: 150, inkCost: 0.09, catalogRecord: { family: 'roller', sourceActor: 'WeaponRollerNormal' } },
  { family: 'slosher', id: 's3-slosher-launcher', sourceMainActor: 'WeaponSlosherLauncher', range: 15.5, damage: 76, inkCost: 0.075, catalogRecord: { family: 'slosher', sourceActor: 'WeaponSlosherLauncher' } },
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

test('Anti-cheat: target-18 weapons never mutate deep-frozen weapon records or brain.diff', () => {
  for (const wSpec of TARGET_18_WEAPONS) {
    const weapon = deepFreeze(structuredClone(wSpec));
    const diff = deepFreeze({ aimError: 0.06, reaction: 0.18, leadFactor: 0.65, name: 'Normal' });
    const brain = {
      t: 14.0,
      react: 0,
      strafeS: 0.5,
      diff,
      _turfPaintLatch: true,
      _turfPaintValidated: true,
      _turfPaintNeedPaint: true,
      _turfPaintPitchReady: true,
    };
    const actor = {
      id: 17,
      team: 0,
      alive: true,
      hp: 70,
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

    assert.doesNotThrow(() => {
      botWeakWeaponCombat(brain, { match: { mode: 'turf', time: 110 } }, actor, 1 / 60, move, {
        family: wSpec.family,
        dist: Math.min(wSpec.range * 0.75, 14),
        range: wSpec.range,
        dx: 0,
        dz: Math.min(wSpec.range * 0.75, 14),
        dy: 0,
        enemyVisible: true,
        aimed: true,
        off: 0.03,
        inkFrac: 0.75,
        idealYaw: 0,
        idealPitch: 0,
        wantYaw: 0.03,
        wantPitch: 0,
      });
    }, `Target-18 combat AI for ${wSpec.id} must never mutate weapon or brain.diff`);

    assert.doesNotThrow(() => {
      botApplyTurfPaintMechanics(brain, { match: { mode: 'turf', time: 110 } }, actor, 1 / 60, move, true, 0, 0.75);
    }, `Target-18 turf paint AI for ${wSpec.id} must never mutate weapon or brain.diff`);

    assert.equal(brain.diff.aimError, 0.06);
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

test('Anti-cheat: target-18 weapons never read hidden target.vel or target.pos when enemyVisible is false', () => {
  for (const wSpec of TARGET_18_WEAPONS) {
    const weapon = deepFreeze(structuredClone(wSpec));
    const hiddenTargetVelOnly = {
      form: 'human',
      get vel() {
        throw new Error(`Wallhack velocity read detected in ${wSpec.id} while enemyVisible=false`);
      },
    };
    const brain = {
      t: 15.0,
      react: 0,
      lostTimer: 0.25,
      target: hiddenTargetVelOnly,
      diff: deepFreeze({ aimError: 0.08 }),
    };
    const actor = {
      id: 19,
      alive: true,
      hp: 80,
      grounded: true,
      groundTeam: 1,
      pos: { x: 0, y: 0, z: 0 },
      weapon,
      weaponRunner: { cooldown: 0, charging: true, charge: 0.65, catalogState: { pending: false, rounds: 0 } },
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
    }, `${wSpec.id} must not read hidden target.vel when enemyVisible=false`);

    // Verify charger combat controller directly never reads target.pos when enemyVisible=false
    if (wSpec.family === 'charger') {
      const hiddenTargetWithPos = {
        form: 'human',
        get vel() {
          throw new Error(`Wallhack velocity read detected in ${wSpec.id} while enemyVisible=false`);
        },
        get pos() {
          throw new Error(`Wallhack pos read detected in ${wSpec.id} while enemyVisible=false`);
        },
      };
      const chargerBrain = { t: 15.0, react: 0, lostTimer: 0.25, target: hiddenTargetWithPos, diff: deepFreeze({ aimError: 0.08 }) };
      assert.doesNotThrow(() => {
        applyChargerCombat(chargerBrain, { match: { mode: 'turf', time: 100 } }, actor, 1 / 60, makeMove(), {
          family: 'charger',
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
      }, `${wSpec.id} applyChargerCombat must not read hidden target.pos or target.vel when enemyVisible=false`);
    }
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
