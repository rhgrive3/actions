import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { botWeakWeaponCombat } from '../runtime/bot-weak-weapon-combat.mjs';
import { botApplyTurfPaintMechanics } from '../runtime/bot-turf-paint.mjs';
import { applyChargerCombat } from '../runtime/bot-ai-charger.mjs';
import { UNTOUCHED_PARITY_WEAPON_IDS } from '../runtime/bot-ai-weapon-turf-overrides.mjs';
import { MAIN_WEAPON_CATALOG } from '../runtime/main-weapon-catalog-data.mjs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { DIFFICULTY } from '../../../inkwave-public/src/config.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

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
    .filter((f) => /^bot-(ai-.*|weak-weapon-combat|turf-paint|engagement|combat-quality|form-stability|charger-targets)\.mjs$/.test(f))
    .map((f) => path.join(RUNTIME_DIR, f));

  assert.ok(files.length >= 10, `Expected >= 10 AI runtime files, found ${files.length}`);

  const forbiddenPatterns = [
    /\b(?:w|weapon|actor\.weapon|catalogRecord)\.(?:damage|range|rangeMax|fireRate|inkCost|chargeTime|projectileSpeed|shotSpeed|blastRadius|splashRadius|paintRadius|moveSpeed)\s*=(?!=)/,
    /\bbrain\.diff\.\w+\s*=(?!=)/,
    /\baimError\s*=(?!=)/,
    /(?:(?:\+\+|--)\s*(?:\w+\??\.)*(?:wr\w*|weaponRunner)\.(?:s3SubReady|s3SubFromSquid|aimingSub|charge|charging|streaming|cooldown|s3ReleaseHold|s3Turret|hand|catalogState)(?:\.\w+)*|\b(?:wr\w*|weaponRunner)\.(?:s3SubReady|s3SubFromSquid|aimingSub|charge|charging|streaming|cooldown|s3ReleaseHold|s3Turret|hand|catalogState)(?:\.\w+)*\s*(?:(?:[+\-*/%&|^]|&&|\|\||\?\?|\*\*|<<|>>>?)?=(?!=)|\+\+|--)|Object\.assign\s*\(\s*(?:\w+\??\.)*(?:wr\w*|weaponRunner)\b|\bdelete\s+(?:\w+\??\.)*(?:wr\w*|weaponRunner)\??\.)/,
    /\b(?:target|bTgt|enemy|trackedEnemy|trackedTarget|tgt)\?*\.(?:hp|hpMax|ink|inkMax|specialCharge|specialReady|special|weaponRunner)\b/,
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

test('Anti-cheat & V1: per-weapon _perceive() vision enforces LOS, swim stealth, diff immutability, difficulty scaling, and non-target isolation', () => {
  const botsSrc = adaptBuildSource(
    'src/game/bots.js',
    fs.readFileSync(path.resolve(__dirname, '../../../inkwave-public/src/game/bots.js'), 'utf8')
  );
  const start = botsSrc.indexOf('  _perceive(');
  const end = botsSrc.indexOf('\n  }', start);
  assert.ok(start >= 0 && end > start, 'composed _perceive method must be extractable');
  const perceiveMethodSrc = botsSrc.slice(start, end + 4);

  function runPerceive({ weapon, diffObj, enemyDist, los = true, swim = false, speed = 0, existingTarget = null }) {
    let losCalls = 0;
    const local = { id: 'bot', team: 0, alive: true, pos: new THREE.Vector3(0, 0, 0), weapon };
    const enemy = {
      id: 'enemy',
      team: 1,
      alive: true,
      form: swim ? 'squid' : 'kid',
      anim: { form: swim ? 'swim' : 'kid' },
      pos: new THREE.Vector3(enemyDist, 0, 0),
      vel: new THREE.Vector3(speed, 0, 0),
    };
    const G = {
      actors: [local, enemy],
      physics: { los() { losCalls++; return los; } },
    };
    const brain = {
      a: local,
      diff: deepFreeze({ ...diffObj }),
      target: existingTarget ? enemy : null,
      react: 0,
      seeTimer: existingTarget ? 0.5 : 0,
      // m3-r6: loss judgment uses the last sighting spot, never the live position.
      hasLastSeen: !!existingTarget,
      lastSeenPos: new THREE.Vector3(enemyDist, 0, 0),
      _lastSeenForm: 'kid',
      lostTimer: 0,
      repath: 10,
      acqT: 10,
      acqSignY: 0,
      acqSignP: 0,
      _range: () => 30,
      _fatLos: () => true,
      _dryLine: () => true,
    };
    const fn = new Function('G', '_v', '_v2', 'Math', `return ({${perceiveMethodSrc}})._perceive;`)(
      G, new THREE.Vector3(), new THREE.Vector3(), Math
    );
    fn.call(brain);
    return { target: brain.target, losCalls, diffAwareness: brain.diff.awareness };
  }

  // 1. Active target 6 long-range weapons: exact normal vision boundary, LOS required, swim stealth enforced, diff frozen, lostTimer aw+6
  const targetExpectations = [
    ['s3-charger-longscope', 32.5],
    ['s3-charger-normalscope', 30.5],
    ['s3-charger-long', 30.4],
    ['s3-charger-pencil', 29.5],
    ['charger', 28.5],
    ['s3-spinner-hyper', 28.5],
    ['s3-charger-light', 23.5],
    ['s3-stringer-normal', 30.5],
  ];
  // m5 L-1 (m9-r1fix): the expectation table must cover EVERY _wAw branch in
  // _perceive(). Parse the composed source so adding a weapon branch without
  // extending the table (or changing a branch value) fails here instead of
  // silently shipping an untested awareness extension.
  const codeAw = new Map();
  for (const m of perceiveMethodSrc.matchAll(/_wid === '([^']+)'(?:\s*\|\|\s*_wid === '([^']+)')?\s*\)\s*_wAw\s*=\s*([\d.]+)/g)) {
    codeAw.set(m[1], Number(m[3]));
    if (m[2]) codeAw.set(m[2], Number(m[3]));
  }
  assert.ok(codeAw.size >= 7, `expected >= 7 _wAw weapon ids in _perceive(), parsed ${codeAw.size}: ${[...codeAw.keys()].join(', ')}`);
  assert.equal(codeAw.size, targetExpectations.length, `_wAw branch count in bots.js (${codeAw.size}) must match the expectation table (${targetExpectations.length}); update targetExpectations when adding/removing a _wAw branch`);
  for (const [id, expectedAw] of targetExpectations) {
    assert.equal(codeAw.get(id), expectedAw, `${id}: _wAw value in bots.js (${codeAw.get(id)}) must match the expectation table (${expectedAw})`);
  }
  for (const [id, expectedAw] of targetExpectations) {
    const weapon = deepFreeze({ id });
    const inside = runPerceive({ weapon, diffObj: DIFFICULTY.normal, enemyDist: expectedAw - 0.05 });
    assert.equal(inside.target?.id, 'enemy', `${id} must spot visible enemy inside ${expectedAw}m`);
    assert.equal(inside.losCalls, 1);
    assert.equal(inside.diffAwareness, 21, `${id} must never mutate brain.diff.awareness`);

    const outside = runPerceive({ weapon, diffObj: DIFFICULTY.normal, enemyDist: expectedAw + 0.05 });
    assert.equal(outside.target, null, `${id} must not spot enemy beyond ${expectedAw}m`);
    assert.equal(outside.losCalls, 0);

    // Wallhack check: occluded enemy at 22m must NEVER be targeted
    const blocked = runPerceive({ weapon, diffObj: DIFFICULTY.normal, enemyDist: 22, los: false });
    assert.equal(blocked.target, null, `${id} must not see occluded enemy through walls`);

    // Swim stealth check: submerged enemy at 12m (or 22m) must NEVER be targeted
    const shark = runPerceive({ weapon, diffObj: DIFFICULTY.normal, enemyDist: 12, swim: true, speed: 10 });
    assert.equal(shark.target, null, `${id} must not see submerged enemy beyond 9m`);
    assert.equal(shark.losCalls, 0);

    // Difficulty scaling: easy < normal < hard <= 38m cap
    const easyAw = Math.max(16, Math.min(38, expectedAw * (16 / 21)));
    const hardAw = Math.max(26, Math.min(38, expectedAw * (26 / 21)));
    assert.equal(runPerceive({ weapon, diffObj: DIFFICULTY.easy, enemyDist: easyAw + 0.05 }).target, null, `${id} easy cap`);
    assert.equal(runPerceive({ weapon, diffObj: DIFFICULTY.hard, enemyDist: hardAw - 0.05 }).target?.id, 'enemy', `${id} hard reach`);
    assert.equal(runPerceive({ weapon, diffObj: DIFFICULTY.hard, enemyDist: 38.05 }).target, null, `${id} hard <= 38m absolute cap`);

    // lostTimer aw + 6 consistency, judged from the last sighting spot (m3-r6):
    // the harness sets lastSeenPos == enemyDist for existing targets, so the
    // boundary is unchanged numerically but no longer reads the live position.
    const retained = runPerceive({ weapon, diffObj: DIFFICULTY.normal, enemyDist: expectedAw + 5.5, los: false, existingTarget: true });
    assert.equal(retained.target?.id, 'enemy', `${id} retains target within aw + 6 of last sighting`);
    const dropped = runPerceive({ weapon, diffObj: DIFFICULTY.normal, enemyDist: expectedAw + 6.5, los: false, existingTarget: true });
    assert.equal(dropped.target, null, `${id} drops target beyond aw + 6 of last sighting`);
  }

  // 2. Non-target isolation: shooters, dualies and turf-parity weapons without
  // an explicit combat awareness policy remain at 21m with 0 extra LOS calls.
  const untouched = new Set(UNTOUCHED_PARITY_WEAPON_IDS);
  const nonTargetIds = new Set(UNTOUCHED_PARITY_WEAPON_IDS);
  for (const r of MAIN_WEAPON_CATALOG.records) {
    if (r.family === 'shooter' || r.family === 'dualies' || untouched.has(r.id)) {
      nonTargetIds.add(r.id);
    }
  }
  for (const id of nonTargetIds) {
    if (codeAw.has(id)) continue; // Explicit targets are exhaustively checked above.
    const weapon = deepFreeze({ id });
    const at2101 = runPerceive({ weapon, diffObj: DIFFICULTY.normal, enemyDist: 21.01 });
    assert.equal(at2101.target, null, `Non-target ${id} must remain strictly at 21m awareness`);
    assert.equal(at2101.losCalls, 0, `Non-target ${id} must incur 0 extra LOS calls beyond 21m`);
  }
});

test('Anti-cheat: static source hygiene gate extends to bot-*-adapter.mjs and telemetry runtime (forbids aimError/weapon stat mutation, wallhack/stealth bypass, and telemetry RNG)', () => {
  const patchesDir = path.resolve(__dirname, '..');
  const adapterFiles = fs.readdirSync(patchesDir)
    .filter((f) => /^bot-.*-adapter\.mjs$/.test(f))
    .map((f) => path.join(patchesDir, f));

  assert.ok(adapterFiles.length >= 4, `Expected >= 4 bot-*-adapter.mjs files, found ${adapterFiles.length}`);

  const telemetryFile = path.join(RUNTIME_DIR, 'bot-charger-telemetry.mjs');
  assert.ok(fs.existsSync(telemetryFile), 'bot-charger-telemetry.mjs must exist');

  const forbiddenPatterns = [
    /\b(?:w|weapon|a\.weapon|this\.a\.weapon|actor\.weapon|catalogRecord)\.(?:damage|range|rangeMax|fireRate|inkCost|chargeTime|projectileSpeed|shotSpeed|blastRadius|splashRadius|paintRadius|moveSpeed)\s*(?:[+\-*/%&|^]?=)(?!=)/,
    /\b(?:brain|this)\.diff\.\w+\s*(?:[+\-*/%&|^]?=)(?!=)/,
    /\baimError\s*(?:[+\-*/%&|^]?=)(?!=)/,
    /Object\.assign\s*\(\s*(?:w|weapon|a\.weapon|this\.a\.weapon|actor\.weapon|brain\.diff|this\.diff)\b/,
    /\bG\.physics\.los\s*=(?!=)/,
    /swimming\s*&&\s*false\b/,
    /anim\.form\s*===?\s*['"]swim['"]\s*&&\s*false\b/,
    /(?:(?:\+\+|--)\s*(?:\w+\??\.)*(?:wr\w*|weaponRunner)\.(?:s3SubReady|s3SubFromSquid|aimingSub|charge|charging|streaming|cooldown|s3ReleaseHold|s3Turret|hand|catalogState)(?:\.\w+)*|\b(?:wr\w*|weaponRunner)\.(?:s3SubReady|s3SubFromSquid|aimingSub|charge|charging|streaming|cooldown|s3ReleaseHold|s3Turret|hand|catalogState)(?:\.\w+)*\s*(?:(?:[+\-*/%&|^]|&&|\|\||\?\?|\*\*|<<|>>>?)?=(?!=)|\+\+|--)|Object\.assign\s*\(\s*(?:\w+\??\.)*(?:wr\w*|weaponRunner)\b|\bdelete\s+(?:\w+\??\.)*(?:wr\w*|weaponRunner)\??\.)/,
    /\b(?:target|bTgt|enemy|trackedEnemy|trackedTarget|tgt)\?*\.(?:hp|hpMax|ink|inkMax|specialCharge|specialReady|special|weaponRunner)\b/,
  ];

  for (const file of [...adapterFiles, telemetryFile]) {
    const src = fs.readFileSync(file, 'utf8');
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].replace(/\/\/.*$/, '');
      for (const rx of forbiddenPatterns) {
        assert.equal(
          rx.test(line),
          false,
          `Forbidden anti-cheat pattern ${rx} matched in ${path.basename(file)}:${i + 1}: ${line.trim()}`
        );
      }
    }
  }

  // Opt-in telemetry module must never call Math.random
  const telemetrySrc = fs.readFileSync(telemetryFile, 'utf8');
  assert.equal(/\bMath\.random\s*\(/.test(telemetrySrc), false, 'bot-charger-telemetry.mjs must never call Math.random()');
});

test('Anti-cheat: static source hygiene gate covers bot-special-* and ranked bots (forbids hidden-target true-state reads, Math.random, and weapon-stat rewrites)', () => {
  // m5 L-3 (m9-r1fix): bot-special-*.mjs and runtime/ranked/bots.mjs were
  // outside every static gate, so a hidden-target true-state read, an
  // unseeded Math.random, or a weapon-stat rewrite there would ship undetected.
  const specialFiles = fs.readdirSync(RUNTIME_DIR)
    .filter((f) => /^bot-special-.*\.mjs$/.test(f))
    .map((f) => path.join(RUNTIME_DIR, f));
  const rankedFile = path.join(RUNTIME_DIR, 'ranked', 'bots.mjs');
  // nocover integration (db89940d7 adapted): the full ranked directory
  // (nav-*, team-tactics-*) joined the bot decision path, so the same
  // forbidden-pattern gate must scan it too. The cover-combat runtime
  // (bot-cover-*) is scanned as well.
  const coverFiles = fs.readdirSync(RUNTIME_DIR)
    .filter((f) => /^bot-cover-.*\.mjs$/.test(f))
    .map((f) => path.join(RUNTIME_DIR, f));
  const rankedDirFiles = fs.readdirSync(path.join(RUNTIME_DIR, 'ranked'))
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => path.join(RUNTIME_DIR, 'ranked', f));
  const files = [...specialFiles, ...coverFiles, rankedFile, ...rankedDirFiles];

  for (const required of ['bot-special-context.mjs', 'bot-special-melee.mjs', 'bot-special-movement.mjs', 'bot-special-ranged.mjs', 'bot-special-support.mjs']) {
    assert.ok(specialFiles.some((f) => path.basename(f) === required), `${required} must exist and be covered by this gate`);
  }
  assert.ok(fs.existsSync(rankedFile), 'runtime/ranked/bots.mjs must exist and be covered by this gate');
  assert.ok(files.length >= 6, `Expected >= 6 special/ranked files, found ${files.length}`);
  assert.ok(rankedDirFiles.length >= 10, `Expected >= 10 ranked files covered by this gate, found ${rankedDirFiles.length}`);
  for (const required of ['bot-cover-ballistics.mjs', 'bot-cover-combat.mjs', 'bot-cover-peek.mjs', 'bot-cover-perception.mjs', 'bot-cover-terrain.mjs']) {
    assert.ok(coverFiles.some((f) => path.basename(f) === required), `${required} must exist and be covered by this gate`);
  }

  const RX = {
    statAssign: /\b(?:w|weapon|a\.weapon|this\.a\.weapon|actor\.weapon|catalogRecord)\.(?:damage|range|rangeMax|fireRate|inkCost|chargeTime|projectileSpeed|shotSpeed|blastRadius|splashRadius|paintRadius|moveSpeed)\s*(?:[+\-*/%&|^]?=)(?!=)/,
    diffAssign: /\b(?:brain|this)\.diff\.\w+\s*(?:[+\-*/%&|^]?=)(?!=)/,
    diffReassign: /\b(?:brain|this)\.diff\s*=(?!=)/,
    cancelPendingInput: /\bcancelPendingInput\s*\(/,
    wallClockNow: /\b(?:Date|performance)\.now\s*\(/,
    aimErrorAssign: /\baimError\s*(?:[+\-*/%&|^]?=)(?!=)/,
    objectAssign: /Object\.assign\s*\(\s*(?:w|weapon|a\.weapon|this\.a\.weapon|actor\.weapon|brain\.diff|this\.diff)\b/,
    losOverride: /\bG\.physics\.los\s*=(?!=)/,
    stealthBypass: /swimming\s*&&\s*false\b/,
    swimAnimBypass: /anim\.form\s*===?\s*['"]swim['"]\s*&&\s*false\b/,
    mathRandom: /\bMath\.random\s*\(/,
    targetPosAlive: /\btarget\?*\.(?:pos|alive)\b/,
    targetVelForm: /\btarget\?*\.(?:vel|form)\b/,
    bTgtTrueState: /\bbTgt\?*\.(?:pos|vel|form|alive)\b/,
    wrInternalMutate: /(?:(?:\+\+|--)\s*(?:\w+\??\.)*(?:wr\w*|weaponRunner)\.(?:s3SubReady|s3SubFromSquid|aimingSub|charge|charging|streaming|cooldown|s3ReleaseHold|s3Turret|hand|catalogState)(?:\.\w+)*|\b(?:wr\w*|weaponRunner)\.(?:s3SubReady|s3SubFromSquid|aimingSub|charge|charging|streaming|cooldown|s3ReleaseHold|s3Turret|hand|catalogState)(?:\.\w+)*\s*(?:(?:[+\-*/%&|^]|&&|\|\||\?\?|\*\*|<<|>>>?)?=(?!=)|\+\+|--)|Object\.assign\s*\(\s*(?:\w+\??\.)*(?:wr\w*|weaponRunner)\b|\bdelete\s+(?:\w+\??\.)*(?:wr\w*|weaponRunner)\??\.)/,
    targetPrivateState: /\b(?:target|bTgt|enemy|trackedEnemy|trackedTarget|tgt)\?*\.(?:hp|hpMax|ink|inkMax|specialCharge|specialReady|special|weaponRunner)\b/,
  };
  const forbiddenPatterns = Object.values(RX);

  // Line ranges of the two gated functions in bot-cover-perception.mjs; its
  // exemptions apply only inside them (review 4899729272).
  const gatedFunctionRanges = (lines, names) => {
    const ranges = [];
    for (let i = 0; i < lines.length; i++) {
      const m = /^export function (\w+)\(/.exec(lines[i]);
      if (!m || !names.includes(m[1])) continue;
      let end = i + 1;
      while (end < lines.length && !/^(?:export )?function \w+\(/.test(lines[end])) end++;
      ranges.push([i, end]);
    }
    assert.equal(ranges.length, names.length, `gated functions ${names.join(', ')} must exist`);
    return ranges;
  };

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const lines = src.split('\n');
    const coverPerceptionRanges = path.basename(file) === 'bot-cover-perception.mjs'
      ? gatedFunctionRanges(lines, ['updatePerceptionSnapshot', 'buildTrackedGhost'])
      : [];
    const inGatedCoverFunction = (idx) => coverPerceptionRanges.some(([a, b]) => idx > a && idx < b);
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*\*/.test(lines[i])) continue;
      const line = lines[i].replace(/\/\/.*$/, '');
      // The one perception-boundary recognition line in bot-special-context
      // (the `finitePoint(target.pos)` enemy-candidate selection) may read
      // target.alive/target.pos; visibility/LOS gates every downstream use
      // (the enemy is nulled when not visible). Every other true-state read
      // of the remembered target in these files is forbidden.
      const isRecognitionLine = path.basename(file) === 'bot-special-context.mjs' && /finitePoint\(target\.pos\)/.test(line);
      // ext8 (owner spec, CodeRabbit 4868235953): the life/death of a
      // remembered target is HUD-public information, so the Tenta Missiles
      // activation gate in bot-special-ranged may read bTgt.alive -- and
      // only that read, on that exact gate line. pos/vel/form true-state
      // reads of the remembered target stay forbidden everywhere.
      const isMissileAliveGateLine =
        path.basename(file) === 'bot-special-ranged.mjs' &&
        /aimed\(c,\.2\)&&it&&\(!bTgt\|\|bTgt\.alive\)/.test(line);
      // Same HUD-public life/death fact: a remembered Tenta Missiles target
      // that was splatted out of sight is not locked (review 4899729286).
      // Only the alive read on this exact line is exempt.
      const isMissileLockAliveLine =
        path.basename(file) === 'bot-special-ranged.mjs' &&
        line.trim() === 'lockTarget=target&&target.alive!==false?target:(lockPreview()?.[0]||null);';
      // Perception-boundary read (db89940d7, nav-routes clause):
      // nav-routes reads brain.target.pos only under targetDirectlySeen
      // (mirrors _trackedTarget: live while seen or freshly acquired with
      // no lastSeen memory, memory otherwise).
      const isPerceptionBoundaryLine =
        path.basename(file) === 'nav-routes.mjs' &&
          (/targetDirectlySeen/.test(line) || /const tp = brain\.target\.pos/.test(line));
      // Rainmaker-carrier guard in ranked/bots.mjs: the aim source is
      // _trackedTarget() (live while seen, lastSeen ghost while hidden);
      // the guard's brain.target?.alive read is the same HUD-public
      // life/death fact as the missile gate above (owner spec HT-6/ext8)
      // and brain.target?.team is that tracked actor's identity. Only
      // this exact line is exempt, and only for the pos/alive pattern;
      // no pos/vel/form read is permitted through it.
      const isRainmakerCarrierAliveGuardLine =
        path.basename(file) === 'bots.mjs' &&
        /trackedEnemy && brain\.target\?\.alive && brain\.target\?\.team/.test(line);
      // Narrow perception-boundary exemption for bot-cover-perception.mjs:
      // only lines inside updatePerceptionSnapshot (gated on visible && perceivedNow)
      // and buildTrackedGhost (gated on fallbackPerceivedNow) plus HUD-public target.alive.
      const isCoverPerceptionAliveLine =
        path.basename(file) === 'bot-cover-perception.mjs' && inGatedCoverFunction(i) &&
        /target\.alive/.test(line) && !/target\.pos|target\.vel|target\.form/.test(line);
      const isCoverPerceptionBoundaryLine =
        path.basename(file) === 'bot-cover-perception.mjs' && inGatedCoverFunction(i) &&
        (
          /const tp = target\.pos;/.test(line) ||
          /const tv = target\.vel;/.test(line) ||
          /const tf = target\.form/.test(line) ||
          /isFiniteVec\(target\.(?:pos|vel)\)/.test(line) ||
          /ghost\.(?:pos|vel)\.[xyz] = target\.(?:pos|vel)\.[xyz]/.test(line) ||
          /ghost\.form = target\.form/.test(line)
        );
      for (const rx of forbiddenPatterns) {
        if (isRecognitionLine && rx === RX.targetPosAlive) continue;
        if (isPerceptionBoundaryLine && rx === RX.targetPosAlive) continue;
        if (isRainmakerCarrierAliveGuardLine && rx === RX.targetPosAlive) continue;
        if (isMissileAliveGateLine && rx === RX.bTgtTrueState) continue;
        if (isMissileLockAliveLine && rx === RX.targetPosAlive) continue;
        if (isCoverPerceptionAliveLine && rx === RX.targetPosAlive) continue;
        if (isCoverPerceptionBoundaryLine && (rx === RX.targetPosAlive || rx === RX.targetVelForm)) continue;
        // Only the existing local clock helper is exempt (review 4899729274).
        if (path.basename(file) === 'rainmaker-device-contact.mjs' && rx === RX.wallClockNow && line.trim() === 'const now = () => performance.now() / 1000;') continue;
        assert.equal(
          rx.test(line),
          false,
          `Forbidden special/ranked anti-cheat pattern ${rx} matched in ${path.basename(file)}:${i + 1}: ${line.trim()}`
        );
      }
    }
  }
});

test('Anti-cheat & Isolation: 7 target chargers are strictly disjoint from quick/keeper/shooters/dualies/UNTOUCHED_PARITY_WEAPON_IDS and quick/keeper remain isolated', async () => {
  const { LONG_CHARGER_V2_IDS } = await import('../runtime/bot-ai-charger.mjs');
  const { TARGET_18_COMBAT_IDS, SWARM2_EXTRA_COMBAT_IDS } = await import('../runtime/bot-weak-weapon-combat.mjs');
  const { TARGET_CHARGER_7_IDS } = await import('../runtime/bot-charger-targets.mjs');

  // PR2099 G6: inspect the production set, not a test-local replica. Adding a
  // non-target id (e.g. 's3-charger-quick') to production must fail below.
  const expectedTargetCharger7Ids = new Set([
    'charger',
    'charger_scope',
    's3-charger-normalscope',
    's3-charger-long',
    's3-charger-longscope',
    's3-charger-pencil',
    's3-charger-light',
  ]);
  assert.deepEqual(
    [...TARGET_CHARGER_7_IDS].sort(),
    [...expectedTargetCharger7Ids].sort(),
    'production TARGET_CHARGER_7_IDS must be exactly the 7 target chargers (PR2099 G6)'
  );
  assert.equal(TARGET_CHARGER_7_IDS.size, 7);

  const isolatedNonTargetIds = new Set([
    's3-charger-quick',
    's3-charger-keeper',
    'shooter',
    'dualies',
    ...UNTOUCHED_PARITY_WEAPON_IDS,
  ]);
  for (const r of MAIN_WEAPON_CATALOG.records) {
    if (r.family === 'shooter' || r.family === 'dualies') {
      isolatedNonTargetIds.add(r.id);
    }
  }

  // 1. Strict disjointness between target 7 chargers and all isolated non-targets
  for (const id of TARGET_CHARGER_7_IDS) {
    assert.equal(
      isolatedNonTargetIds.has(id),
      false,
      `Target charger ${id} must be strictly disjoint from quick/keeper/shooters/dualies/UNTOUCHED_PARITY_WEAPON_IDS`
    );
  }

  // 2. s3-charger-quick and s3-charger-keeper must never appear in target combat/V2 sets
  for (const qk of ['s3-charger-quick', 's3-charger-keeper']) {
    assert.equal(LONG_CHARGER_V2_IDS.has(qk), false, `${qk} must not be in LONG_CHARGER_V2_IDS`);
    assert.equal(TARGET_18_COMBAT_IDS.has(qk), false, `${qk} must not be in TARGET_18_COMBAT_IDS`);
    assert.equal(SWARM2_EXTRA_COMBAT_IDS.has(qk), false, `${qk} must not be in SWARM2_EXTRA_COMBAT_IDS`);
  }

  // 3. _perceive() isolation for s3-charger-quick and s3-charger-keeper: strictly 21m awareness, 0 extra LOS calls, swim stealth intact
  const botsSrc = adaptBuildSource(
    'src/game/bots.js',
    fs.readFileSync(path.resolve(__dirname, '../../../inkwave-public/src/game/bots.js'), 'utf8')
  );
  const start = botsSrc.indexOf('  _perceive(');
  const end = botsSrc.indexOf('\n  }', start);
  assert.ok(start >= 0 && end > start, 'composed _perceive method must be extractable');
  const perceiveMethodSrc = botsSrc.slice(start, end + 4);

  for (const qk of ['s3-charger-quick', 's3-charger-keeper']) {
    let losCalls = 0;
    const local = { id: 'bot', team: 0, alive: true, pos: new THREE.Vector3(0, 0, 0), weapon: deepFreeze({ id: qk }) };
    const enemy = {
      id: 'enemy',
      team: 1,
      alive: true,
      form: 'kid',
      anim: { form: 'kid' },
      pos: new THREE.Vector3(21.01, 0, 0),
      vel: new THREE.Vector3(0, 0, 0),
    };
    const G = {
      actors: [local, enemy],
      physics: { los() { losCalls++; return true; } },
    };
    const brain = {
      a: local,
      diff: deepFreeze({ ...DIFFICULTY.normal }),
      target: null,
      react: 0,
      seeTimer: 0,
      lostTimer: 0,
      repath: 10,
      acqT: 10,
      acqSignY: 0,
      acqSignP: 0,
    };
    const fn = new Function('G', '_v', '_v2', 'Math', `return ({${perceiveMethodSrc}})._perceive;`)(
      G, new THREE.Vector3(), new THREE.Vector3(), Math
    );
    fn.call(brain);
    assert.equal(brain.target, null, `${qk} must remain strictly isolated at 21m awareness`);
    assert.equal(losCalls, 0, `${qk} must incur 0 extra LOS calls beyond 21m`);
    assert.equal(brain.diff.awareness, 21, `${qk} must never mutate brain.diff.awareness`);
  }
});
