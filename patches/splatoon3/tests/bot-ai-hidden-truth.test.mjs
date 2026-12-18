import { adaptIntegratedBotSource } from '../bot-integration-2099-adapter.mjs';
// m3-r6 (F1): while a target is hidden (_targetHidden()), the bot brain must
// never read the enemy's LIVE state (pos/vel/form). Decisions may use
// only legal information: lastSeenPos (last sighting spot), the frozen
// last-seen form, timers, and the bot's own state. Moving only the enemy's
// true position while it is unseen must not change the loss judgment, the
// retreat choice, or the ghost the brain aims at. While visible
// (seeTimer > 1) behavior is unchanged.
// Owner-spec exception (rhgrive3, PR thread bot-special-ranged.mjs:233 /
// comment 4866590231): the life/death of a *remembered* target is HUD-public
// information (teamHudSnapshot/_updSquads), so gating an action on its
// `alive` flag is legal. pos/vel/form of an unseen target remain
// last-sighting-only; HT-6/HT-11 below pin exactly that split.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { DIFFICULTY } from '../../../inkwave-public/src/config.js';
import { shouldBrushAllowCommonRetreat } from '../runtime/bot-ai-brush.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const botsSrc = adaptIntegratedBotSource('src/game/bots.js', fs.readFileSync(
  path.resolve(__dirname, '../../../inkwave-public/src/game/bots.js'), 'utf8'));

function extractMethod(name) {
  const start = botsSrc.indexOf(`  ${name}(`);
  assert.ok(start >= 0, `${name} must exist in bots.js`);
  const braceStart = botsSrc.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < botsSrc.length; i++) {
    if (botsSrc[i] === '{') depth++;
    else if (botsSrc[i] === '}' && --depth === 0) {
      return botsSrc.slice(start, i + 1);
    }
  }
  assert.fail(`${name} body must be extractable`);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mathShim(seed) {
  return { hypot: Math.hypot, min: Math.min, max: Math.max, abs: Math.abs, cos: Math.cos, sin: Math.sin, PI: Math.PI, random: mulberry32(seed) };
}

// Compose the extracted BotBrain methods onto a plain brain object.
function composeBrain(G, seed = 42) {
  const methods = ['_perceive', '_pickRetreat', '_trackedTarget', '_targetHidden']
    .map(extractMethod).join(',\n');
  const obj = new Function('G', '_v', '_v2', '_v3', '_stats', 'THREE', 'Math',
    `return ({${methods}});`)(
    G, new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), {}, THREE, mathShim(seed));
  return obj;
}

function makeEnemy(pos, form = 'kid', alive = true) {
  return {
    id: 'enemy', team: 1, alive, form,
    anim: { form: form === 'squid' ? 'swim' : 'kid' },
    pos: new THREE.Vector3(...pos), vel: new THREE.Vector3(0, 0, 0),
  };
}

function hiddenBrain({ enemy, lastSeen, form = 'kid' }) {
  const local = { id: 'bot', team: 0, alive: true, pos: new THREE.Vector3(0, 0, 0), weapon: { id: 'shooter' } };
  const G = {
    actors: [local, enemy],
    physics: { los: () => false },
    paint: { regionStats: (x, y, z, r, team, out) => { out.own = 1; out.enemy = 0; out.empty = 0; out.n = 1; return out; } },
  };
  const brain = composeBrain(G);
  Object.assign(brain, {
    a: local, diff: DIFFICULTY.normal, target: enemy,
    seeTimer: 0.5, lostTimer: 0, react: 0, repath: 10, acqT: 10, acqSignY: 0, acqSignP: 0,
    hasLastSeen: true, lastSeenPos: new THREE.Vector3(...lastSeen), _lastSeenForm: form,
  });
  return { brain, G, local };
}

// HT-1: loss judgment (aw + 6 drop) uses lastSeenPos, never the live position.
test('HT-1a: hidden target is NOT dropped just because its true position moved far away', () => {
  const enemy = makeEnemy([100, 0, 0]); // live position far beyond aw+6 = 27
  const { brain } = hiddenBrain({ enemy, lastSeen: [5, 0, 0] });
  brain._perceive();
  assert.equal(brain.target, enemy, 'last sighting is 5m away: target must be retained');
});

test('HT-1b: hidden target IS dropped when the last-seen spot is beyond aw + 6, even if the live enemy is near', () => {
  const enemy = makeEnemy([5, 0, 0], 'squid'); // swimming: unperceived this tick
  const { brain } = hiddenBrain({ enemy, lastSeen: [100, 0, 0] });
  brain._perceive();
  assert.equal(brain.target, null, 'last sighting is 100m away: target must be dropped');
});

test('HT-1c: visible enemy is still acquired exactly as before', () => {
  const enemy = makeEnemy([10, 0, 0]);
  const local = { id: 'bot', team: 0, alive: true, pos: new THREE.Vector3(0, 0, 0), weapon: { id: 'shooter' } };
  const G = { actors: [local, enemy], physics: { los: () => true } };
  const brain = composeBrain(G);
  Object.assign(brain, {
    a: local, diff: DIFFICULTY.normal, target: null,
    seeTimer: 0, lostTimer: 0, react: 0, repath: 10, acqT: 10, acqSignY: 0, acqSignP: 0,
    hasLastSeen: false, lastSeenPos: new THREE.Vector3(), _lastSeenForm: 'kid',
  });
  brain._perceive();
  assert.equal(brain.target, enemy, 'visible enemy inside awareness must be acquired');
  assert.equal(brain.seeTimer, 1.2, 'sighting refreshes seeTimer as before');
  assert.ok(brain.react > 0, 'reaction delay still applies on acquisition');
});

// HT-2: retreat destination choice ignores the hidden enemy's live position.
function retreatGoalWithTruePos(truePos) {
  const enemy = makeEnemy(truePos);
  const { brain } = hiddenBrain({ enemy, lastSeen: [5, 0, 0] });
  let captured = null;
  brain._pathTo = (p) => { captured = { x: p.x, z: p.z }; brain.repath = 1.0; };
  brain._pickRetreat();
  assert.ok(captured, 'a retreat goal must be chosen');
  return captured;
}

test('HT-2a: hidden retreat choice is identical for different unseen true positions', () => {
  const east = retreatGoalWithTruePos([20, 0, 0]);
  const west = retreatGoalWithTruePos([-20, 0, 0]);
  assert.ok(Math.abs(east.x - west.x) < 1e-9 && Math.abs(east.z - west.z) < 1e-9,
    `retreat goal must not depend on unseen true pos (east=${JSON.stringify(east)}, west=${JSON.stringify(west)})`);
});

test('HT-2b: visible retreat choice still uses the live position', () => {
  const goalFor = (truePos) => {
    const enemy = makeEnemy(truePos);
    const { brain } = hiddenBrain({ enemy, lastSeen: [5, 0, 0] });
    brain.seeTimer = 1.2; // latest tick saw it: _trackedTarget returns the live actor
    let captured = null;
    brain._pathTo = (p) => { captured = { x: p.x, z: p.z }; brain.repath = 1.0; };
    brain._pickRetreat();
    assert.ok(captured, 'a retreat goal must be chosen');
    return captured;
  };
  assert.ok(goalFor([20, 0, 0]).x < 0, 'visible threat to the east: retreat goal must be west');
  assert.ok(goalFor([-20, 0, 0]).x > 0, 'visible threat to the west: retreat goal must be east');
});

// HT-3: ghost form is the frozen last-seen form, not the live form.
test('HT-3: tracked ghost keeps the frozen last-seen form while hidden; identity while visible', () => {
  const enemy = makeEnemy([8, 0, 0], 'kid'); // live form changed unseen
  const { brain } = hiddenBrain({ enemy, lastSeen: [8, 0, 0], form: 'squid' });
  const ghost = brain._trackedTarget();
  assert.notEqual(ghost, enemy, 'hidden target must be represented by the ghost');
  assert.equal(ghost.form, 'human', 'ghost form must come from the frozen sighting (squid), not the live form (kid)');
  assert.equal(ghost.pos.x, 8, 'ghost pos is the last sighting spot');
  brain.seeTimer = 1.2;
  assert.equal(brain._trackedTarget(), enemy, 'visible target is still the live actor');
});

// HT-4: brush retreat suppression must not fall back to the live position
// when there is no sighting record.
test('HT-4: brush decision returns default true without a legal target position', () => {
  const brain = {
    target: { pos: new THREE.Vector3(0, 0, 2) }, seeTimer: 0.5,
    hasLastSeen: false, lastSeenPos: null,
  };
  const actor = { pos: new THREE.Vector3(0, 0, 0), weapon: { id: 's3-brush-mini' } };
  assert.equal(shouldBrushAllowCommonRetreat(brain, actor, 1, 1), true,
    'no legal position (no sighting record): must not use the live position 2m away');
});

// ---- m3-r7 residual leaks (m7 review F1/F2/F3) ----

import { botWeakWeaponCombat } from '../runtime/bot-weak-weapon-combat.mjs';
import { driveRangedSpecial } from '../runtime/bot-special-ranged.mjs';
import { createChargerTelemetrySink, recordChargerTelemetryTick, summarizeChargerTelemetry } from '../runtime/bot-charger-telemetry.mjs';

function makeMoveHT(x = 0, z = 1) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

// HT-5 (F1): heavyGal preserveMove elevation term must come from ctx.dy
// (tracked-derived) / tracked fallback, never the hidden enemy's live y.
function heavyGalFixture({ ctxDy, trackedY, liveY }) {
  const brain = {
    path: null, pi: 0, seeTimer: 0.5, hasLastSeen: true, react: 0,
    target: { pos: new THREE.Vector3(0, liveY, 12) },
    _trackedTarget: () => ({ pos: new THREE.Vector3(0, trackedY, 12) }),
  };
  const actor = {
    pos: new THREE.Vector3(0, 0, 0), hp: 100, groundTeam: 1,
    weapon: { id: 's3-shooter-heavy' },
    intent: { fire: false, squid: false, sub: false },
    weaponRunner: { aimingSub: false, charging: false, charge: 0, cooldown: 0, catalogState: { pending: false, rounds: 0 } },
  };
  const ctx = {
    family: 'shooter', dist: 12, range: 20, dx: 0, dz: 12, dy: ctxDy,
    enemyVisible: false, aimed: false, off: 0.2, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  };
  return { brain, actor, ctx };
}

test('HT-5a: hidden enemy true-y flip does not set heavyGal preserveMove', () => {
  const { brain, actor, ctx } = heavyGalFixture({ ctxDy: 0, trackedY: 0, liveY: 5 });
  botWeakWeaponCombat(brain, {}, actor, 1 / 60, makeMoveHT(), ctx);
  assert.equal(ctx.preserveMove, false, 'live y=5 unseen must not trigger elevation preserveMove');
});

test('HT-5b: adapter-reported elevation still preserves move (visible behavior unchanged)', () => {
  const { brain, actor, ctx } = heavyGalFixture({ ctxDy: 5, trackedY: 5, liveY: 5 });
  botWeakWeaponCombat(brain, {}, actor, 1 / 60, makeMoveHT(), ctx);
  assert.equal(ctx.preserveMove, true, 'tracked dy >= 0.9 must still preserve move');
});

test('HT-5c: non-finite ctx.dy falls back to tracked y, not live y', () => {
  const { brain, actor, ctx } = heavyGalFixture({ ctxDy: NaN, trackedY: 0, liveY: 5 });
  botWeakWeaponCombat(brain, {}, actor, 1 / 60, makeMoveHT(), ctx);
  assert.equal(ctx.preserveMove, false, 'fallback must use tracked y=0, not live y=5');
});

// HT-6 (F2, owner spec ext8/ext9): life/death of a remembered target is
// HUD-public information, so a hidden but actually-dead remembered target
// must NOT be spent on (no missile activation), while its aim point must
// still come from the last sighting only -- never the live pos (40,0,0).
// Grounds: owner ruling (rhgrive3, PR thread bot-special-ranged.mjs:233 /
// comment 4866590231) and CodeRabbit 4868235953. A living remembered target
// remains lockable (control), so the gate is alive-specific.
test('HT-6: hidden dead remembered target is not activated on, aim uses last sighting only', () => {
  const lastSeen = new THREE.Vector3(12, 0, 0);
  const target = { alive: false, team: 1, botBossTarget: false, pos: new THREE.Vector3(40, 0, 0) };
  const brain = {
    seeTimer: 0.5, hasLastSeen: true, lastSeenPos: lastSeen,
    target, _lastSeenTarget: target, _lastSeenLife: 1, _lastSeenAt: 9.3,
    _trackedTarget: () => ({ pos: lastSeen }),
  };
  const intent = { special: false, fire: false };
  const actor = {
    team: 0, alive: true, netLife: 1, grounded: true, pos: new THREE.Vector3(0, 0, 0),
    specialReady: () => true,
  };
  const aimedAt = [];
  const c = {
    actor, brain, intent, special: 'tentaMissiles',
    state: { id: 'other' }, enemy: null, visible: false,
    memory: {}, world: { time: 10 }, distance: Infinity, height: Infinity, aligned: true, dt: 1 / 60,
    aimAt: (p) => aimedAt.push({ x: p.x, y: p.y, z: p.z }),
  };
  driveRangedSpecial(c);
  assert.equal(intent.special, false, 'dead remembered target must not spend missiles (alive is HUD-public)');
  assert.ok(aimedAt.length >= 1, 'aim preparation toward the remembered point is kept');
  assert.deepEqual(aimedAt[aimedAt.length - 1], { x: 12, y: 0, z: 0 },
    'aim point must be the last sighting (12,0,0), never the live pos (40,0,0)');
  // Control: the same remembered target alive still activates.
  brain.target.alive = true;
  intent.special = false;
  driveRangedSpecial({ ...c, memory: {} });
  assert.equal(intent.special, true, 'living remembered target remains lockable (it.special set)');
});

// HT-7 (F3): charger telemetry range classification uses the tracked
// position, so an unseen enemy beyond range does not count out-of-range
// ticks while its last sighting is inside range.
test('HT-7: telemetry out-of-range counting ignores the hidden enemy live position', () => {
  const sink = createChargerTelemetrySink();
  const tracked = { pos: new THREE.Vector3(10, 0, 0) };
  const brain = {
    mode: 'fight', seeTimer: 0.5, hasLastSeen: true,
    target: { pos: new THREE.Vector3(30, 0, 0) },
    _trackedTarget: () => tracked,
  };
  const actor = { pos: new THREE.Vector3(0, 0, 0), vel: new THREE.Vector3(0, 0, 0), ink: 80 };
  const weapon = { id: 's3-charger-pencil', rangeMax: 22 };
  const runner = { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 0 } };
  recordChargerTelemetryTick(sink, actor, brain, weapon, runner, {}, 1 / 60);
  const summary = summarizeChargerTelemetry(sink);
  assert.equal(summary.byWeapon['s3-charger-pencil'].outOfRangeCombatTicks, 0,
    'tracked sighting at 10m is inside 22m range: no out-of-range tick may be counted from live pos 30m');
});

// HT-11 (m3-r8 H-3, owner spec ext8/ext9): recentLockPoint still yields the
// remembered point after an unseen death (aim preparation keeps working
// from the stored sighting copy, never the live pos), but activation is
// gated on the target being alive -- life/death is HUD-public information
// (owner ruling rhgrive3, PR thread bot-special-ranged.mjs:233 / comment
// 4866590231; CodeRabbit 4868235953). With every other fallback removed
// (movement sighting aged out, no lastSeen, no tracked target), the lock
// point is the only aim source: dead => aimed but not activated; the same
// target alive => activated (control).
test('HT-11: recentLockPoint survives unseen death for aim, activation gated on alive', () => {
  const enemy = { alive: true, team: 1, botBossTarget: false, pos: new THREE.Vector3(12, 0, 0) };
  const brain = {
    seeTimer: 1.2, hasLastSeen: true, lastSeenPos: new THREE.Vector3(12, 0, 0),
    target: enemy,
  };
  const intent = { special: false, fire: false };
  const actor = {
    team: 0, alive: true, netLife: 1, grounded: true, pos: new THREE.Vector3(0, 0, 0),
    specialReady: () => true,
  };
  const aimedAt = [];
  const c = {
    actor, brain, intent, special: 'tentaMissiles',
    state: { id: 'other' }, enemy, visible: true,
    memory: {}, world: { time: 100 }, distance: 12, height: 0, aligned: true, dt: 1 / 60,
    aimAt: (p) => aimedAt.push({ x: p.x, y: p.y, z: p.z }),
  };
  driveRangedSpecial(c); // visible lock seeds the ranged lock memory
  enemy.alive = false; // dies unseen
  enemy.pos.set(40, 0, 0); // live pos moves on; the stored lock copy must not follow
  brain.seeTimer = 0.5; brain.hasLastSeen = false; brain.target = enemy;
  c.enemy = null; c.visible = false; c.distance = Infinity; c.height = Infinity;
  intent.special = false;
  c.world.time = 103; // age the movement sighting past its 2.5s window
  driveRangedSpecial(c);
  c.memory.rangedSeenAge = 0; // resync only the ranged lock age
  aimedAt.length = 0;
  driveRangedSpecial(c);
  assert.equal(intent.special, false, 'dead remembered target must not spend missiles (alive is HUD-public)');
  assert.ok(aimedAt.length >= 1, 'recentLockPoint still yields the remembered point for aim preparation');
  assert.deepEqual(aimedAt[aimedAt.length - 1], { x: 12, y: 0, z: 0 },
    'aim point must be the stored sighting copy (12,0,0), never the live pos (40,0,0)');
  // Control: the same remembered target alive activates from the lock point.
  enemy.alive = true;
  intent.special = false;
  driveRangedSpecial(c);
  assert.equal(intent.special, true, 'living remembered target remains lockable from the lock point');
});
