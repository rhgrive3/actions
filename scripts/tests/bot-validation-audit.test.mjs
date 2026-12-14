import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as THREE from '../../inkwave-public/vendor/three/build/three.module.js';
import { DIFFICULTY } from '../../inkwave-public/src/config.js';
import { adaptBuildSource } from '../inkwave-source-composition.mjs';
import {
  getWeaponTurfOverride,
  UNTOUCHED_PARITY_WEAPON_IDS,
} from '../../patches/splatoon3/runtime/bot-ai-weapon-turf-overrides.mjs';
import {
  botWeakWeaponCombat,
  TARGET_18_COMBAT_IDS,
  SWARM2_EXTRA_COMBAT_IDS,
} from '../../patches/splatoon3/runtime/bot-weak-weapon-combat.mjs';
import {
  applyStringerTurfPaint,
  applyStringerCombat,
} from '../../patches/splatoon3/runtime/bot-ai-stringer.mjs';
import { botApplyTurfPaintMechanics } from '../../patches/splatoon3/runtime/bot-turf-paint.mjs';
import { REVERTED_6_2088_IDS } from '../benchmarks/lib/bot-validation-cohorts.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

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

function extractMethodByBraceDepth(src, signature) {
  const start = src.indexOf(signature);
  assert.ok(start >= 0, `Method signature ${signature} must be extractable`);
  const openBrace = src.indexOf('{', start);
  assert.ok(openBrace >= 0, `Opening brace for ${signature} must exist`);

  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = openBrace; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === '\\') { i++; continue; }
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') { i++; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === '\\') { i++; continue; }
      if (ch === '`') inTemplate = false;
      continue;
    }

    if (ch === '/' && next === '/') { inLineComment = true; i++; continue; }
    if (ch === '/' && next === '*') { inBlockComment = true; i++; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === '`') { inTemplate = true; continue; }

    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return src.slice(start, i + 1);
      }
    }
  }
  throw new Error(`Unclosed brace for ${signature}`);
}

function extractPerceiveFn() {
  const botsSrc = adaptBuildSource(
    'src/game/bots.js',
    fs.readFileSync(path.join(ROOT, 'inkwave-public/src/game/bots.js'), 'utf8')
  );
  const perceiveMethodSrc = extractMethodByBraceDepth(botsSrc, '  _perceive(');

  return function runPerceive({ weapon, diffObj = DIFFICULTY.normal, enemyDist, los = true }) {
    let losCalls = 0;
    const local = { id: 'bot', team: 0, alive: true, pos: new THREE.Vector3(0, 0, 0), weapon };
    const enemy = {
      id: 'enemy',
      team: 1,
      alive: true,
      form: 'kid',
      anim: { form: 'kid' },
      pos: new THREE.Vector3(enemyDist, 0, 0),
      vel: new THREE.Vector3(0, 0, 0),
    };
    const G = {
      actors: [local, enemy],
      physics: { los() { losCalls++; return los; } },
    };
    const brain = {
      a: local,
      diff: deepFreeze({ ...diffObj }),
      target: null,
      react: 0,
      seeTimer: 0,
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
  };
}

// ---------------------------------------------------------------------------
// 1. #2088 削除テストの独立隔離契約検証
// ---------------------------------------------------------------------------

test('Audit #2088-1a: Tri-Stringer (s3-stringer-normal) remains untouched by turf overrides, combat sets, and dispatchers', () => {
  const tri = deepFreeze({
    id: 's3-stringer-normal',
    sourceMainActor: 'WeaponStringerNormal',
    catalogRecord: {
      family: 'stringer',
      parameters: {
        spl__WeaponStringerParam: {
          ChargeParam: { ChargeFrameMinCharge: 9, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 72 },
        },
      },
    },
    range: 25,
    chargeTime: 72 / 60,
    firstChargeTime: 30 / 60,
  });

  // Isolation assertions: must stay out of TARGET_18_COMBAT_IDS & SWARM2_EXTRA_COMBAT_IDS, and return null turf override
  assert.equal(TARGET_18_COMBAT_IDS.has('s3-stringer-normal'), false, 's3-stringer-normal must not be in TARGET_18_COMBAT_IDS');
  assert.equal(SWARM2_EXTRA_COMBAT_IDS.has('s3-stringer-normal'), false, 's3-stringer-normal must not be in SWARM2_EXTRA_COMBAT_IDS');
  assert.equal(getWeaponTurfOverride(tri), null, 's3-stringer-normal must return null turf override');
  assert.ok(UNTOUCHED_PARITY_WEAPON_IDS.includes('s3-stringer-normal'));

  // Direct applyStringerTurfPaint: narrow single-sector turf paint still returns shapeCenterYaw unchanged
  const turfActor = {
    id: 66,
    weapon: tri,
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.10, cooldown: 0 },
  };
  const out = applyStringerTurfPaint(
    { _turfPaintLatch: true, _turfPaintValidated: true },
    { match: { mode: 'turf', time: 100 } },
    turfActor,
    1 / 60,
    makeMove(),
    true,
    0,
    0.8,
    {
      pitchReady: true,
      needPaint: true,
      wantPaintNow: true,
      shapeActive: true,
      shapeActiveCount: 1,
      shapeLeftYaw: -0.1,
      shapeRightYaw: 0.1,
      shapeCenterYaw: 0.05,
      shapeSpan: 0.2,
    }
  );
  assert.equal(out.wantYaw, 0.05, 'Tri-Stringer single-sector targetYaw must remain shapeCenterYaw');

  // Dispatcher check: botApplyTurfPaintMechanics produces identical wantYaw/intent for Tri-Stringer
  const dispatchTurfActor = {
    id: 68,
    team: 0,
    alive: true,
    grounded: true,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    weapon: tri,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.10, cooldown: 0 },
  };
  const dispatchTurfBrain = {
    t: 12.0,
    _turfPaintLatch: true,
    _turfPaintValidated: true,
    _turfPaintNeedPaint: true,
    _turfPaintPitchReady: true,
  };
  const dispatchTurfOut = botApplyTurfPaintMechanics(
    dispatchTurfBrain,
    { match: { mode: 'turf', time: 100 } },
    dispatchTurfActor,
    1 / 60,
    makeMove(),
    true,
    0.05,
    0.8
  );
  assert.equal(dispatchTurfOut?.archetype, 'normal');
  assert.equal(dispatchTurfOut?.cap, 0.09);
  assert.equal(dispatchTurfOut?.fullSweep, false);

  // Direct applyStringerCombat: combat envelope remains strictly range * 1.12 (28.0m for range=25)
  const farTri = {
    id: 67,
    weapon: tri,
    grounded: true,
    groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.50, cooldown: 0 },
  };
  applyStringerCombat({ react: 0, target: { form: 'human' } }, {}, farTri, 1 / 60, makeMove(), {
    family: 'stringer',
    dist: 28.5,
    range: 25,
    dx: 0,
    dz: 28.5,
    enemyVisible: true,
    aimed: true,
    off: 0.02,
    inkFrac: 0.8,
    idealYaw: 0,
    idealPitch: 0,
    wantYaw: 0,
    wantPitch: 0,
  });
  assert.equal(farTri.intent.fire, false, 'Tri-Stringer must cancel out-of-envelope charge at > range * 1.12');

  // Dispatcher check: botWeakWeaponCombat routes Tri-Stringer identically without override
  const dispatchCombatActor = {
    id: 69,
    team: 0,
    alive: true,
    hp: 100,
    grounded: true,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    weapon: tri,
    intent: { fire: true, squid: false, jump: false, sub: false, special: false },
    _prevIntent: { fire: true },
    weaponRunner: { charging: true, charge: 0.50, cooldown: 0, catalogState: { pending: false } },
  };
  botWeakWeaponCombat({ react: 0, target: { form: 'human' }, diff: deepFreeze({ aimError: 0.08 }) }, { match: { mode: 'turf', time: 100 } }, dispatchCombatActor, 1 / 60, makeMove(), {
    family: 'stringer',
    dist: 28.5,
    range: 25,
    dx: 0,
    dz: 28.5,
    dy: 0,
    enemyVisible: true,
    aimed: true,
    off: 0.02,
    inkFrac: 0.8,
    idealYaw: 0,
    idealPitch: 0,
    wantYaw: 0,
    wantPitch: 0,
  });
  assert.equal(dispatchCombatActor.intent.fire, false, 'botWeakWeaponCombat dispatcher preserves Tri-Stringer envelope cancellation');
});

test('Audit #2088-1b: 2 reverted _perceive() weapons (charger_scope, s3-stringer-explosion) return to 21m baseline', () => {
  // ext10-4870005061 decision: s3-charger-long KEEPS its 30.4m awareness
  // (H2, adopted after the 128-pair holdout; also pinned by
  // bot-ai-anti-cheat.test.mjs targetExpectations and
  // bot-ai-charger-m2-r2.test.mjs). It is therefore removed from this
  // 21m-baseline list and pinned separately below.
  const runPerceive = extractPerceiveFn();
  const revertedPerceiveIds = ['charger_scope', 's3-stringer-explosion'];

  for (const id of revertedPerceiveIds) {
    const weapon = deepFreeze({ id });
    const inside21 = runPerceive({ weapon, diffObj: DIFFICULTY.normal, enemyDist: 20.95 });
    assert.equal(inside21.target?.id, 'enemy', `${id} must detect enemy within 21m baseline`);
    assert.equal(inside21.losCalls, 1);

    const outside21 = runPerceive({ weapon, diffObj: DIFFICULTY.normal, enemyDist: 21.05 });
    assert.equal(outside21.target, null, `${id} must NOT detect enemy beyond 21m after #2088 revert`);
    assert.equal(outside21.losCalls, 0);
    assert.equal(outside21.diffAwareness, 21);
  }
});

test('Audit ext10-4870005061: s3-charger-long keeps 30.4m awareness (normal difficulty)', () => {
  const runPerceive = extractPerceiveFn();
  const weapon = deepFreeze({ id: 's3-charger-long' });

  const inside30 = runPerceive({ weapon, diffObj: DIFFICULTY.normal, enemyDist: 30.35 });
  assert.equal(inside30.target?.id, 'enemy', 's3-charger-long must detect a visible enemy at 30.35m (inside its 30.4m awareness)');
  assert.equal(inside30.losCalls, 1);

  const beyond21 = runPerceive({ weapon, diffObj: DIFFICULTY.normal, enemyDist: 21.05 });
  assert.equal(beyond21.target?.id, 'enemy', 's3-charger-long must detect beyond the generic 21m baseline');
  assert.equal(beyond21.losCalls, 1);

  const outside30 = runPerceive({ weapon, diffObj: DIFFICULTY.normal, enemyDist: 30.45 });
  assert.equal(outside30.target, null, 's3-charger-long must NOT detect beyond its 30.4m awareness');
  assert.equal(outside30.losCalls, 0, 'no LOS raycast may be spent beyond awareness range');
});

// ---------------------------------------------------------------------------
// 2. 非対象武器保護・二重所属台帳の監査
// ---------------------------------------------------------------------------

test('Audit ledger: documents exact intersection between UNTOUCHED_PARITY_WEAPON_IDS and SWARM2_EXTRA_COMBAT_IDS', () => {
  const untouchedSet = new Set(UNTOUCHED_PARITY_WEAPON_IDS);
  const target18Overlap = [...TARGET_18_COMBAT_IDS].filter((id) => untouchedSet.has(id));
  const swarm2Overlap = [...SWARM2_EXTRA_COMBAT_IDS].filter((id) => untouchedSet.has(id));

  assert.deepEqual(
    swarm2Overlap,
    ['s3-slosher-washtub'],
    'Expected exact Turf-untouched / Swarm2-combat overlap ledger to be [s3-slosher-washtub]'
  );

  assert.deepEqual(
    target18Overlap.sort(),
    ['roller', 's3-shelter-wide', 's3-spinner-quick'],
    'Expected exact TARGET_18 vs UNTOUCHED_PARITY overlap ledger'
  );
});

test('Audit anti-cheat: REVERTED_6_2088_IDS and SWARM2_EXTRA_COMBAT_IDS never mutate deep-frozen weapon stats or brain.diff', () => {
  const auditWeapons = [
    // REVERTED_6_2088_IDS (all 6)
    {
      family: 'charger',
      id: 's3-charger-long',
      sourceMainActor: 'WeaponChargerLong',
      range: 31,
      rangeMax: 31,
      damage: 180,
      inkCost: 0.25,
      chargeTime: 1.53,
      fireRate: 0.1,
      catalogRecord: { family: 'charger', sourceActor: 'WeaponChargerLong', fullChargeSec: 1.53 },
    },
    {
      family: 'charger',
      id: 'charger_scope',
      sourceMainActor: 'WeaponChargerNormalScope',
      scoped: true,
      range: 26.5,
      rangeMax: 26.5,
      damage: 160,
      inkCost: 0.18,
      chargeTime: 1.0,
      fireRate: 0.1,
    },
    {
      family: 'roller',
      id: 's3-roller-wide',
      sourceMainActor: 'WeaponRollerWide',
      range: 12.5,
      damage: 120,
      inkCost: 0.08,
      fireRate: 0.4,
      catalogRecord: { family: 'roller', sourceActor: 'WeaponRollerWide' },
    },
    {
      family: 'brush',
      id: 's3-brush-normal',
      sourceMainActor: 'WeaponBrushNormal',
      brush: true,
      range: 9.5,
      damage: 45,
      inkCost: 0.032,
      fireRate: 0.13,
      catalogRecord: { family: 'brush', sourceActor: 'WeaponBrushNormal' },
    },
    {
      family: 'stringer',
      id: 's3-stringer-short',
      sourceMainActor: 'WeaponStringerShort',
      range: 14,
      damage: 30,
      inkCost: 0.055,
      fireRate: 0.23,
      catalogRecord: { family: 'stringer', sourceActor: 'WeaponStringerShort' },
    },
    {
      family: 'stringer',
      id: 's3-stringer-explosion',
      sourceMainActor: 'WeaponStringerExplosion',
      range: 21,
      damage: 30,
      inkCost: 0.085,
      fireRate: 0.3,
      catalogRecord: { family: 'stringer', sourceActor: 'WeaponStringerExplosion' },
    },
    // SWARM2_EXTRA_COMBAT_IDS (all 4)
    {
      family: 'splatana',
      id: 's3-saber-heavy',
      sourceMainActor: 'WeaponSaberHeavy',
      range: 16,
      damage: 80,
      inkCost: 0.13,
      fireRate: 0.25,
      catalogRecord: { family: 'splatana', sourceActor: 'WeaponSaberHeavy' },
    },
    {
      family: 'slosher',
      id: 's3-slosher-washtub',
      sourceMainActor: 'WeaponSlosherWashtub',
      sub: 'pointSensor',
      range: 20.7,
      damage: 90,
      inkCost: 0.117,
      fireRate: 0.55,
      catalogRecord: { family: 'slosher', sourceActor: 'WeaponSlosherWashtub' },
    },
    {
      family: 'splatling',
      id: 's3-spinner-hypershort',
      sourceMainActor: 'WeaponSpinnerHyperShort',
      range: 17.5,
      damage: 28,
      inkCost: 0.22,
      fireRate: 0.05,
      catalogRecord: { family: 'splatling', sourceActor: 'WeaponSpinnerHyperShort' },
    },
    {
      family: 'splatling',
      id: 's3-spinner-hyper',
      sourceMainActor: 'WeaponSpinnerHyper',
      range: 24.5,
      damage: 40,
      inkCost: 0.35,
      fireRate: 0.067,
      catalogRecord: { family: 'splatling', sourceActor: 'WeaponSpinnerHyper' },
    },
  ];

  for (const id of REVERTED_6_2088_IDS) {
    assert.ok(auditWeapons.some((w) => w.id === id), `Missing REVERTED_6_2088_IDS audit entry: ${id}`);
  }
  for (const id of SWARM2_EXTRA_COMBAT_IDS) {
    assert.ok(auditWeapons.some((w) => w.id === id), `Missing SWARM2_EXTRA_COMBAT_IDS audit entry: ${id}`);
  }

  for (const wSpec of auditWeapons) {
    const weapon = deepFreeze(structuredClone(wSpec));
    const diff = deepFreeze({ aimError: 0.09, reaction: 0.18, leadFactor: 0.65, name: 'Normal' });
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
      id: 31,
      team: 0,
      alive: true,
      hp: 80,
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

    assert.doesNotThrow(() => {
      botWeakWeaponCombat(brain, { match: { mode: 'turf', time: 110 } }, actor, 1 / 60, makeMove(), {
        family: wSpec.family,
        dist: 12,
        range: wSpec.range,
        dx: 0,
        dz: 12,
        dy: 0,
        enemyVisible: true,
        aimed: true,
        off: 0.04,
        inkFrac: 0.75,
        idealYaw: 0,
        idealPitch: 0,
        wantYaw: 0.04,
        wantPitch: 0,
      });
    }, `Combat AI for ${wSpec.id} must not mutate frozen weapon or brain.diff`);

    assert.doesNotThrow(() => {
      botApplyTurfPaintMechanics(brain, { match: { mode: 'turf', time: 110 } }, actor, 1 / 60, makeMove(), true, 0, 0.75);
    }, `Turf paint AI for ${wSpec.id} must not mutate frozen weapon or brain.diff`);

    assert.equal(brain.diff.aimError, 0.09);
    assert.equal(actor.weapon.damage, wSpec.damage);
    assert.equal(actor.weapon.range, wSpec.range);
    assert.equal(actor.weapon.inkCost, wSpec.inkCost);
    assert.equal(actor.weapon.fireRate, wSpec.fireRate);
  }
});

// ---------------------------------------------------------------------------
// 3. bot-weak-weapon-combat.mjs:265,307 の非可視 target.pos 読み取り抜け穴の厳密ピン留め監査
// ---------------------------------------------------------------------------

test('Audit ext10-4870005068: botWeakWeaponCombat hidden target.pos reads are zero', () => {
  // Baseline HEAD cfd3aeb read brain.target.pos twice per elevation check
  // (heavy-Gal preserveMove and navOwnsMove). Current production passes
  // ctx.dy (and enemyVisible=false) into the combat dispatcher, and
  // bot-weak-weapon-combat.mjs derives elevation from ctx.dy without
  // touching the hidden target at all. The pinned baseline is therefore
  // stale: enforce the strict contract posReads === 0 (stronger, not weaker).
  const cases = [
    {
      label: 's3-shooter-heavy (.96 Gal elevation via ctx.dy)',
      weapon: deepFreeze({ family: 'shooter', id: 's3-shooter-heavy', sourceMainActor: 'WeaponShooterHeavy', range: 16.5 }),
    },
    {
      label: 's3-brush-normal navOwnsMove (elevation via ctx.dy)',
      weapon: deepFreeze({ family: 'brush', id: 's3-brush-normal', sourceMainActor: 'WeaponBrushNormal', brush: true, range: 9.5 }),
    },
  ];

  for (const { label, weapon } of cases) {
    let posReads = 0;
    let velReads = 0;
    let xzReads = 0;
    const hiddenTarget = {
      form: 'human',
      get vel() {
        velReads++;
        return { x: 0, y: 0, z: 0 };
      },
      get pos() {
        posReads++;
        return {
          get x() { xzReads++; return 0; },
          y: 2.0,
          get z() { xzReads++; return 12; },
        };
      },
    };
    const brain = {
      t: 15.0,
      react: 0,
      lostTimer: 0.25,
      target: hiddenTarget,
      diff: deepFreeze({ aimError: 0.08 }),
    };
    const actor = {
      id: 41,
      alive: true,
      hp: 80,
      grounded: true,
      groundTeam: 1,
      pos: { x: 0, y: 0, z: 0 },
      weapon,
      weaponRunner: { cooldown: 0, charging: false, charge: 0, catalogState: { pending: false, rounds: 0 } },
      intent: { fire: false, squid: false, jump: false, sub: false, special: false },
      _prevIntent: { fire: false },
    };

    botWeakWeaponCombat(brain, { match: { mode: 'turf', time: 100 } }, actor, 1 / 60, makeMove(), {
      family: weapon.family,
      dist: 12,
      range: weapon.range,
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

    assert.equal(velReads, 0, `${label} must not read hidden target.vel when enemyVisible=false`);
    assert.equal(xzReads, 0, `${label} must not read hidden target.pos.x/z when enemyVisible=false`);
    assert.equal(posReads, 0, `${label} must not read hidden target.pos at all when enemyVisible=false`);
  }
});

// ---------------------------------------------------------------------------
// 4. 既存 Tower 関連失敗（ranked-autonomy-integration.test.mjs 共有状態失敗）の非隠蔽記録
// ---------------------------------------------------------------------------

test('Audit documentation: ranked-autonomy-integration.test.mjs shares a single VM fixture across Tower and Rainmaker tests', () => {
  const filePath = path.join(ROOT, 'patches/splatoon3/tests/ranked-autonomy-integration.test.mjs');
  const src = fs.readFileSync(filePath, 'utf8');

  assert.match(src, /const f = await fixture\(/, 'Module-level shared VM fixture `f` is present');
  assert.match(
    src,
    /test\('native ranked bots jump onto the moving Tower deck and carry its live objective'/,
    'Tower integration test (test 5) is present'
  );
  assert.match(
    src,
    /test\('native Rainmaker combat pops the shield, picks up, and lets nearby escorts fight'/,
    'Rainmaker combat test (test 6) immediately follows Tower test in the shared VM'
  );
});

test('Audit upstream-lock: inkwave-public/ has zero direct modifications on this branch', async () => {
  const { execFileSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const targetRepo = process.env.BOT_AUDIT_REPO || ROOT;

  // Layer 1: Direct SHA-256 verification of all files pinned in patches/splatoon3/upstream-lock.json
  // (independent of git branch topology or main ref position).
  const lockPath = path.join(targetRepo, 'patches/splatoon3/upstream-lock.json');
  assert.ok(fs.existsSync(lockPath), `Missing upstream-lock.json at ${lockPath}`);
  const lockJson = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const lockedEntries = Object.entries(lockJson?.files || {});
  assert.ok(lockedEntries.length > 0, 'upstream-lock.json must pin at least one upstream file');
  for (const [relPath, expectedSha] of lockedEntries) {
    const absPath = path.join(targetRepo, 'inkwave-public', relPath);
    assert.ok(fs.existsSync(absPath), `Missing upstream-locked file: inkwave-public/${relPath}`);
    const actualSha = createHash('sha256').update(fs.readFileSync(absPath)).digest('hex');
    assert.equal(
      actualSha,
      expectedSha,
      `SHA-256 mismatch on upstream-locked inkwave-public/${relPath}: expected ${expectedSha}, got ${actualSha}`,
    );
  }

  // Layer 2: Working-tree + fail-closed git diff check covering ALL files under inkwave-public/
  // (including files not listed in upstream-lock.json, such as src/game/bots.js).
  const statusOut = execFileSync('git', ['-C', targetRepo, 'status', '--porcelain', '--', 'inkwave-public/'], {
    encoding: 'utf8',
  }).trim();
  assert.equal(statusOut, '', `Uncommitted edits to upstream-locked inkwave-public/ are forbidden: ${statusOut}`);

  const resolveRev = (ref) => {
    try {
      return execFileSync('git', ['-C', targetRepo, 'rev-parse', '--verify', `${ref}^{commit}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    } catch {
      return null;
    }
  };
  const mergeBase = (a, b) => {
    try {
      return execFileSync('git', ['-C', targetRepo, 'merge-base', a, b], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    } catch {
      return null;
    }
  };

  const headSha = resolveRev('HEAD');
  assert.ok(headSha, 'Could not resolve HEAD commit');
  const explicitBase = process.env.BOT_AUDIT_BASE_SHA || process.env.GITHUB_BASE_SHA || '';
  let diffRange = null;

  if (explicitBase) {
    const baseSha = resolveRev(explicitBase);
    if (!baseSha) {
      throw new Error(`Explicit BOT_AUDIT_BASE_SHA/GITHUB_BASE_SHA=${explicitBase} could not be resolved`);
    }
    const mb = mergeBase(baseSha, headSha);
    if (!mb || mb === headSha) {
      throw new Error(`Upstream-lock check failed closed: base ${explicitBase} contains HEAD (${headSha}), producing an empty diff range`);
    }
    diffRange = `${mb}..HEAD`;
  } else {
    for (const candidateRef of ['origin/main', 'main']) {
      const refSha = resolveRev(candidateRef);
      if (!refSha) continue;
      const mb = mergeBase(refSha, headSha);
      // Reject base refs that already contain HEAD (e.g. post-merge main), which would silently produce an empty diff.
      if (mb && mb !== headSha) {
        diffRange = `${mb}..HEAD`;
        break;
      }
    }
    if (!diffRange && resolveRev('HEAD^2') && resolveRev('HEAD^1')) {
      diffRange = 'HEAD^1..HEAD';
    }
  }

  if (!diffRange) {
    throw new Error(
      'Upstream-lock check failed closed: no strict ancestor base commit found (origin/main or main contains HEAD); set BOT_AUDIT_BASE_SHA explicitly',
    );
  }

  const commitCount = Number(execFileSync('git', ['-C', targetRepo, 'rev-list', '--count', diffRange], {
    encoding: 'utf8',
  }).trim());
  assert.ok(commitCount > 0, `Upstream-lock check failed closed: diffRange ${diffRange} contains 0 commits`);

  const diffOut = execFileSync('git', ['-C', targetRepo, 'diff', '--name-only', diffRange, '--', 'inkwave-public/'], {
    encoding: 'utf8',
  }).trim();
  // Only exact reviewed source-owner transitions are allowed. Keep the
  // original comparison range and reject unrelated paths or unexpected blobs.
  const restoredPath = 'inkwave-public/src/game/bots.js';
  const pristineBlob = '4bf64a7eafca48936743ab6f8e3b0dbcb6afb70e';
  const reviewedBotBases = new Set(['9f8639652a20fd910dde4ec7b0b2c80e8cfe0338', '5ead837c5577aa90cf748943cad01ee39c243d5d']);
  const navPath = 'inkwave-public/src/game/nav.js';
  const navBefore = '09c5b9cddabf73c07c00eb21eaf98d33e409f311';
  const navAfter = '5e4ad2f9c6aba43cd13182bcfde9e7f786362fa3';
  const blobAt = (revision, file) => execFileSync('git', ['-C', targetRepo, 'rev-parse', revision + ':' + file], { encoding: 'utf8' }).trim();
  assert.equal(blobAt('HEAD', restoredPath), pristineBlob, 'BotBrain must remain the pristine pre-#2099 upstream blob');
  const changed = diffOut ? diffOut.split(/\r?\n/) : [];
  const baseRev = diffRange.split('..')[0];
  // NavGraph is a direct-owned source (not a locked upstream file). Admit only
  // the exact reviewed legacy drop-edge change, and reject all unrelated edits.
  const forbidden = changed.filter(file => {
    if (file === restoredPath) return !reviewedBotBases.has(blobAt(baseRev, file));
    if (file === navPath) return blobAt(baseRev, file) !== navBefore || blobAt('HEAD', file) !== navAfter;
    return true;
  });
  assert.deepEqual(forbidden, [], 'Committed edits to upstream-locked inkwave-public/ are forbidden: ' + forbidden.join(', '));
});

test('2102/2125: pristine BotBrain and direct-owned NavGraph reproduce reviewed source byte-for-byte', async () => {
  const { createHash } = await import('node:crypto');
  const { adaptIntegratedBotSource } = await import('../../patches/splatoon3/bot-integration-2099-adapter.mjs');
  const raw = fs.readFileSync(path.join(ROOT, 'inkwave-public/src/game/bots.js'), 'utf8');
  const blobSha = text => {
    const bytes = Buffer.from(text, 'utf8');
    return createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
  };
  assert.equal(blobSha(raw), '4bf64a7eafca48936743ab6f8e3b0dbcb6afb70e');
  assert.equal(blobSha(adaptIntegratedBotSource('src/game/bots.js', raw)), '42505ce91ed13b1e53575feecf82161bc0e905ce');
  const nav = fs.readFileSync(path.join(ROOT, 'inkwave-public/src/game/nav.js'), 'utf8');
  assert.equal(blobSha(nav), '5e4ad2f9c6aba43cd13182bcfde9e7f786362fa3');
  assert.equal(blobSha(adaptIntegratedBotSource('src/game/nav.js', nav)), '5e4ad2f9c6aba43cd13182bcfde9e7f786362fa3');
});
