import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { botAdvancePathAndTrackProgress, botClimbSlopePitch } from '../runtime/bot-turf-paint.mjs';
import { botCoverSelectRetreat } from '../runtime/bot-cover-combat.mjs';
import { selectTacticalRetreatCandidates } from '../runtime/bot-cover-terrain.mjs';
import { botSplattercolorAimDegrade, botScreenAvoidSteer } from '../runtime/bot-combat-quality.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Extract methods from the full production-composed src/game/bots.js
// so tests execute the exact adapter pipeline (adaptBuildSource).
const composedBotsSrc = adaptBuildSource(
  'src/game/bots.js',
  fs.readFileSync(path.join(repoRoot, 'inkwave-public/src/game/bots.js'), 'utf8'),
);

function extractMethod(src, name) {
  const sig = `  ${name}(`;
  const start = src.indexOf(sig);
  assert.ok(start >= 0, `Method ${name} must exist in composed bots.js`);
  const braceStart = src.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  assert.fail(`Could not extract ${name}`);
}

function makeComposedPathHarness(G, seed = 1337) {
  const methods = [
    '_pathTo',
    '_steer',
    '_tail',
    '_pickRetreat',
    '_skipWaypointSafe',
    '_fatLos',
    '_dryLine',
    '_targetHidden',
    '_trackedTarget',
  ].map(name => extractMethod(composedBotsSrc, name)).join(',\n');

  const rand = mulberry32(seed);
  const mathShim = Object.create(Math);
  mathShim.random = rand;

  const fn = new Function(
    'G', 'THREE', 'Math', 'PLAYER',
    'botAdvancePathAndTrackProgress',
    'botCoverSelectRetreat',
    'botCoverTrackedTarget',
    'botCoverTailFireGuard',
    'botValidateFlankShot',
    'botTravelForm',
    'rememberBotGoalFailure',
    'lastSeenFloorGoal',
    'lastSeenEdgeAllowed',
    'nativeCombatPathGoal',
    'nativeApproachEdgeAllowed',
    'nativeSourceWaypointReached',
    'nativeTowerRider',
    'nativeClimbTravelForm',
    'nativeDropTravelForm',
    'nativeSourceTravelInput',
    'nativeOrdinaryJumpInput',
    'nativeSourceGroundedForm',
    'driveCanonicalBotSpecial',
    'botBehaviorKind',
    'botSubHoldStep',
    'botSubAimPitch',
    'botClimbSlopePitch',
    'botSplattercolorAimDegrade',
    'botScreenAvoidSteer',
    'hasCombatLock',
    'LOCK_NO_MOVE_SMOOTHING',
    'TARGET_CHARGER_7_IDS',
    '_nodeGoalLookup',
    '_v', '_v2', '_v3', '_stats',
    'clamp', 'angleDiff',
    `return ({${methods}, _edgeGuard() {}, _nearWater() { return false; }, _wet() { return false; }});`,
  );

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const angleDiff = (a, b) => {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  };
  const failedGoals = [];
  const rememberBotGoalFailure = (brain, nav, id) => {
    failedGoals.push({ id, t: brain.t });
    brain._failedGoals = brain._failedGoals || [];
    brain._failedGoals.push({ nav, id, until: brain.t + 8 });
  };

  const brain = fn(
    G, THREE, mathShim,
    { stepUp: 0.45, hp: 100, inkMax: 100, fallDeathY: -5 },
    botAdvancePathAndTrackProgress,
    botCoverSelectRetreat,
    (_b, fallback) => fallback,
    () => {},
    () => {},
    () => {},
    rememberBotGoalFailure,
    (_nav, _s, g) => g,
    () => true,
    (_b, _G, _pos, g) => g,
    () => true,
    () => true,
    () => false,
    () => {},
    () => {},
    () => {},
    () => {},
    () => {},
    () => null,
    w => w?.family || 'shooter',
    () => false,
    (_b, _a, p) => p,
    botClimbSlopePitch,
    botSplattercolorAimDegrade,
    botScreenAvoidSteer,
    () => false,
    'LOCK_NO_MOVE_SMOOTHING',
    new Set(),
    new WeakMap(),
    new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), {},
    clamp, angleDiff,
  );
  return { brain, failedGoals };
}

function makeSimpleNav(nodes) {
  return {
    nodes,
    valid: new Uint8Array(nodes.length).fill(1),
    cells: null,
    edgeType: () => 'walk',
    nearest(pos) {
      let best = -1;
      let bd = Infinity;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const d = Math.hypot(n.x - pos.x, n.z - pos.z) + Math.abs(n.y - pos.y) * 2;
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    },
    path(s, g) {
      if (s < 0 || g < 0) return null;
      if (s === g) return [s];
      const out = [s];
      const dir = g > s ? 1 : -1;
      for (let i = s + dir; dir > 0 ? i <= g : i >= g; i += dir) out.push(i);
      return out;
    },
  };
}

function makeActor(pos, overrides = {}) {
  return {
    id: 'bot0',
    slot: 0,
    team: 0,
    alive: true,
    grounded: true,
    groundTeam: 1,
    ground: { grate: false },
    hp: 100,
    ink: 100,
    lastDamage: 5,
    yaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    pos: new THREE.Vector3(...pos),
    vel: new THREE.Vector3(0, 0, 0),
    aimPoint: new THREE.Vector3(),
    weapon: { id: 'shooter', family: 'shooter', range: 12 },
    weaponRunner: { charging: false, streaming: false, firingT: 0 },
    intent: { move: new THREE.Vector3(), fire: false, squid: false, jump: false, sub: false, special: false },
    ...overrides,
  };
}

function initBrainState(brain, actor, mode = 'fight') {
  Object.assign(brain, {
    a: actor,
    mode,
    t: 0,
    path: null,
    pi: 0,
    goal: -1,
    repath: 0,
    goalTimer: 5,
    bestD: Infinity,
    noProg: 0,
    stuck: 0,
    jumpCd: 0,
    _skipped: false,
    _trueStuckT: 0,
    _wallEscapeT: 0,
    _wallEscapeYaw: 0,
    _lastStepX: NaN,
    _lastStepZ: NaN,
    _prevTrackNode: null,
    aimYaw: 0,
    aimPitch: 0,
    aimYawV: 0,
    aimPitchV: 0,
    mvYaw: 0,
    mvMag: 0,
    diff: { aimOmega: 13, aimTurn: 10 },
    target: null,
    seeTimer: 0,
    hasLastSeen: false,
    lastSeenPos: new THREE.Vector3(),
  });
}

// ---------------------------------------------------------------------------
// 1. Same-obstacle repath must NOT wipe noProg/bestD across 30/60/120Hz
// ---------------------------------------------------------------------------
for (const hz of [30, 60, 120]) {
  test(`B-1a (${hz}Hz): repeated _pathTo into same blocked waypoint preserves noProg and triggers jump + goal failure`, () => {
    const dt = 1 / hz;
    const nodes = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 0, y: 0, z: 4 },
      { id: 2, x: 0, y: 0, z: 8 },
    ];
    const nav = makeSimpleNav(nodes);
    const actor = makeActor([0, 0, 0]);
    const G = {
      nav,
      actors: [actor],
      level: { native: false, faces: [], groundHeight: () => 0 },
      physics: { los: () => false },
      paint: { regionStats: (_x, _y, _z, _r, _t, out) => Object.assign(out, { own: 1, enemy: 0, empty: 0, n: 1 }) },
    };
    const { brain, failedGoals } = makeComposedPathHarness(G, 101);
    initBrainState(brain, actor, 'fight');
    const targetPos = new THREE.Vector3(0, 0, 8);

    let sawJump = false;
    let maxNoProg = 0;
    const totalTicks = Math.round(3.0 * hz);
    for (let i = 0; i < totalTicks; i++) {
      brain.t += dt;
      brain.repath -= dt;
      brain.jumpCd = Math.max(0, brain.jumpCd - dt);
      if (brain.repath <= 0) {
        brain._pathTo(targetPos, 0.6);
      }
      const move = brain._steer(dt);
      const wantMove = move.lengthSq() > 0.01;
      actor.intent.jump = false;
      brain._tail(dt, move, 0, 0, 8, wantMove);
      if (actor.intent.jump) sawJump = true;
      if (brain.noProg > maxNoProg) maxNoProg = brain.noProg;
    }

    assert.ok(sawJump, `expected stuck jump within 3.0s at ${hz}Hz (maxNoProg=${maxNoProg.toFixed(2)})`);
    assert.ok(failedGoals.length >= 1, `expected rememberBotGoalFailure within 3.0s at ${hz}Hz (maxNoProg=${maxNoProg.toFixed(2)})`);
  });
}

// ---------------------------------------------------------------------------
// 2. Framerate-invariant progress tracking (30/60/120Hz), different dest, intentional stop, ledge exception
// ---------------------------------------------------------------------------
for (const hz of [30, 60, 120]) {
  test(`B-1b (${hz}Hz): normal slow combat-walk progress (2.2 m/s) keeps noProg=0 and _trueStuckT=0`, () => {
    const dt = 1 / hz;
    const nodes = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 0, y: 0, z: 10 },
    ];
    const nav = makeSimpleNav(nodes);
    const actor = makeActor([0, 0, 0]);
    const G = {
      nav,
      actors: [actor],
      level: { native: false, faces: [], groundHeight: () => 0 },
      physics: { los: () => true },
    };
    const { brain } = makeComposedPathHarness(G, 202);
    initBrainState(brain, actor, 'paint');
    brain._pathTo(new THREE.Vector3(0, 0, 10), 0.6);

    const speed = 2.2;
    for (let i = 0; i < hz; i++) {
      brain.t += dt;
      actor.pos.z += speed * dt;
      const move = brain._steer(dt);
      brain._tail(dt, move, 0, 0, 6, move.lengthSq() > 0.01);
    }

    assert.equal(brain.noProg, 0, `noProg should remain 0 while moving forward at 2.2 m/s (${hz}Hz), got ${brain.noProg}`);
    assert.equal(brain._trueStuckT, 0, `_trueStuckT should remain 0 while moving forward at 2.2 m/s (${hz}Hz), got ${brain._trueStuckT}`);
  });
}

test('B-1c: _pathTo to a different destination resets noProg, bestD, and _trueStuckT cleanly', () => {
  const nodes = [
    { id: 0, x: 0, y: 0, z: 0 },
    { id: 1, x: 0, y: 0, z: 5 },
    { id: 2, x: 5, y: 0, z: 0 },
  ];
  const nav = {
    ...makeSimpleNav(nodes),
    path(s, g) { return [s, g]; },
  };
  const actor = makeActor([0, 0, 0]);
  const G = { nav, actors: [actor], level: { native: false, faces: [], groundHeight: () => 0 }, physics: { los: () => true } };
  const { brain } = makeComposedPathHarness(G, 303);
  initBrainState(brain, actor, 'paint');

  brain._pathTo(new THREE.Vector3(0, 0, 5), 0.6);
  brain.noProg = 1.2;
  brain.bestD = 4.5;
  brain._trueStuckT = 0.34;

  brain._pathTo(new THREE.Vector3(5, 0, 0), 0.6);
  assert.equal(brain.noProg, 0, 'noProg must reset for a different destination');
  assert.equal(brain.bestD, Infinity, 'bestD must reset for a different destination');
  assert.equal(brain._trueStuckT, 0, '_trueStuckT must reset for a different destination');
});

test('B-1d: intentional stop (move zeroed after _steer) clears noProg & _trueStuckT and never triggers stuck jump', () => {
  const dt = 1 / 60;
  const nodes = [
    { id: 0, x: 0, y: 0, z: 0 },
    { id: 1, x: 0, y: 0, z: 6 },
  ];
  const nav = makeSimpleNav(nodes);
  const actor = makeActor([0, 0, 0]);
  const G = { nav, actors: [actor], level: { native: false, faces: [], groundHeight: () => 0 }, physics: { los: () => true } };
  const { brain } = makeComposedPathHarness(G, 404);
  initBrainState(brain, actor, 'fight');
  brain._pathTo(new THREE.Vector3(0, 0, 6), 0.6);

  let jumped = false;
  for (let i = 0; i < 120; i++) {
    brain.t += dt;
    const move = brain._steer(dt);
    const staleWantMove = move.lengthSq() > 0.01;
    move.set(0, 0, 0);
    actor.intent.jump = false;
    brain._tail(dt, move, 0, 0, 6, staleWantMove);
    if (actor.intent.jump) jumped = true;
  }

  assert.equal(jumped, false, 'intentional stop must never trigger stuck jump');
  assert.equal(brain.noProg, 0, 'intentional stop must reset noProg to 0');
  assert.equal(brain._trueStuckT, 0, 'intentional stop must reset _trueStuckT to 0');
});

test('B-1e: directCombat sideways/backpedal override does not cause false stuck jump even when _pathTo preserves noProg', () => {
  const dt = 1 / 60;
  const nodes = [
    { id: 0, x: 0, y: 0, z: 0 },
    { id: 1, x: 0, y: 0, z: 8 },
  ];
  const nav = makeSimpleNav(nodes);
  const actor = makeActor([0, 0, 0]);
  const G = { nav, actors: [actor], level: { native: false, faces: [], groundHeight: () => 0 }, physics: { los: () => true } };
  const { brain } = makeComposedPathHarness(G, 405);
  initBrainState(brain, actor, 'fight');
  const targetPos = new THREE.Vector3(0, 0, 8);

  let jumped = false;
  for (let i = 0; i < 180; i++) {
    brain.t += dt;
    brain.repath -= dt;
    if (brain.repath <= 0) brain._pathTo(targetPos, 0.6);
    const move = brain._steer(dt);
    const staleWantMove = move.lengthSq() > 0.01;
    // Simulate directCombat strafing sideways (perpendicular to path)
    move.set(1, 0, 0);
    actor.pos.x += 2.5 * dt;
    actor.intent.jump = false;
    brain._tail(dt, move, 0, 0, 8, staleWantMove);
    if (actor.intent.jump) jumped = true;
  }

  assert.equal(jumped, false, 'combat strafing perpendicular to path must not trigger false stuck jump');
  assert.equal(brain.noProg, 0, 'combat strafe override must not accumulate noProg');
});

test('B-1f: ledge exception still triggers early jump at noProg > 0.7 even across repaths', () => {
  const dt = 1 / 60;
  const nodes = [
    { id: 0, x: 0, y: 0, z: 0 },
    { id: 1, x: 0, y: 0.5, z: 2.5 },
  ];
  const nav = makeSimpleNav(nodes);
  const actor = makeActor([0, 0, 0]);
  const G = { nav, actors: [actor], level: { native: false, faces: [], groundHeight: () => 0 }, physics: { los: () => false } };
  const { brain } = makeComposedPathHarness(G, 505);
  initBrainState(brain, actor, 'fight');
  const targetPos = new THREE.Vector3(0, 0.5, 2.5);

  let firstJumpT = Infinity;
  for (let i = 0; i < 90; i++) {
    brain.t += dt;
    brain.repath -= dt;
    brain.jumpCd = Math.max(0, brain.jumpCd - dt);
    if (brain.repath <= 0) brain._pathTo(targetPos, 0.8);
    const move = brain._steer(dt);
    actor.intent.jump = false;
    brain._tail(dt, move, 0, 0, 3, move.lengthSq() > 0.01);
    if (actor.intent.jump && firstJumpT === Infinity) firstJumpT = brain.t;
  }

  assert.ok(firstJumpT > 0.65 && firstJumpT < 0.95, `ledge jump should trigger shortly after 0.7s, got ${firstJumpT}`);
});

// ---------------------------------------------------------------------------
// 3. Retreat: safe own-ink cover healing survives 1.0s repath; re-hit & visible threat re-trigger movement
// ---------------------------------------------------------------------------
test('B-2a: safe own-ink cover holds position across 1.0s repaths, but moves immediately on re-hit or visible threat', () => {
  const actor = makeActor([0, 0, 0], { groundTeam: 1, grounded: true, hp: 30, lastDamage: 1.5 });
  const threat = { x: 0, y: 0, z: 10 };
  let hasLosToActor = false;
  const pathedGoals = [];

  const G = {
    level: { groundHeight: () => 0 },
    physics: {
      los: (a, b) => {
        if (Math.hypot(a.x, a.z) < 0.5 || Math.hypot(b.x, b.z) < 0.5) return hasLosToActor;
        return false;
      },
    },
    paint: {
      regionStats: (_x, _y, _z, _r, _t, out) => Object.assign(out, { own: 1, enemy: 0, empty: 0, n: 1 }),
    },
  };
  const brain = {
    mode: 'retreat',
    path: null,
    pi: 0,
    repath: 0,
    _perception: {
      hasTarget: true,
      visible: false,
      pos: { ...threat },
      lastSeenPos: { ...threat },
    },
    _wet: () => false,
    _pathTo(pos) {
      pathedGoals.push({ x: pos.x, y: pos.y, z: pos.z });
      this.path = [0, 1];
      this.pi = 1;
      return true;
    },
  };

  const okHold = botCoverSelectRetreat(brain, G, actor);
  assert.equal(okHold, true, 'botCoverSelectRetreat should handle safe cover hold');
  assert.equal(pathedGoals.length, 0, 'safe own-ink cover must NOT force a 3.5-9.5m repath away');
  assert.equal(brain.path, null, 'path should remain null while holding safe cover');

  actor.lastDamage = 0.1;
  const okRehit = botCoverSelectRetreat(brain, G, actor);
  assert.equal(okRehit, true, 're-hit must select a retreat path');
  assert.equal(pathedGoals.length, 1, 're-hit must trigger re-movement');

  actor.lastDamage = 2.0;
  brain.path = null;
  hasLosToActor = true;
  brain._perception.visible = true;
  const okVisible = botCoverSelectRetreat(brain, G, actor);
  assert.equal(okVisible, true, 'exposed to visible threat must select a retreat path');
  assert.equal(pathedGoals.length, 2, 'visible threat with LOS must trigger re-movement');
});

// ---------------------------------------------------------------------------
// 4. Retreat on enemy ink: unreachable #1 candidate falls back to reachable #2 candidate (no trap)
// ---------------------------------------------------------------------------
test('B-2b: enemy-ink retreat falls back to reachable alternative candidate when #1 cover candidate fails _pathTo', () => {
  const actor = makeActor([0, 0, 0], { groundTeam: 2, grounded: true, hp: 25, lastDamage: 0.2 });
  const threat = { x: 0, y: 0, z: 10 };
  const attempts = [];

  const G = {
    level: { groundHeight: () => 0 },
    physics: {
      los: (a) => !(a.x > 1.0 || a.x < -1.0),
    },
    paint: {
      regionStats: (x, _y, _z, _r, _t, out) => {
        if (x > 1.0) return Object.assign(out, { own: 1.0, enemy: 0, empty: 0, n: 1 });
        if (x < -1.0) return Object.assign(out, { own: 0.8, enemy: 0, empty: 0.2, n: 1 });
        return Object.assign(out, { own: 0, enemy: 1, empty: 0, n: 1 });
      },
    },
  };

  const brain = {
    mode: 'retreat',
    path: null,
    pi: 0,
    repath: 0,
    _perception: {
      hasTarget: true,
      visible: true,
      pos: { ...threat },
      lastSeenPos: { ...threat },
    },
    _wet: () => false,
    _pathTo(pos) {
      attempts.push({ x: pos.x, z: pos.z });
      if (pos.x > 0) return false;
      this.path = [0, 1];
      this.pi = 1;
      return true;
    },
  };

  const ok = botCoverSelectRetreat(brain, G, actor);
  assert.equal(ok, true, 'botCoverSelectRetreat must succeed via alternative candidate when #1 is unreachable');
  assert.ok(attempts.length >= 2, `should try alternative candidate after #1 fails (attempts=${attempts.length})`);
  assert.ok(attempts[attempts.length - 1].x < 0, 'final accepted retreat path must be on reachable -x side');
});

test('B-2c: cornered on enemy ink (all rear/lateral sectors blocked) finds deterministic forward-diagonal escape', () => {
  const actor = makeActor([0, 0, 0], { groundTeam: 2, grounded: true, hp: 25, lastDamage: 0.2 });
  const threat = { x: 0, y: 0, z: 10 };
  const attempts = [];

  const G = {
    level: { groundHeight: () => 0 },
    physics: { los: () => true },
    paint: {
      regionStats: (x, _y, z, _r, _t, out) => {
        // Own ink exists only forward-right (+x, +z)
        if (z > 1.0 && x > 0.5) return Object.assign(out, { own: 1, enemy: 0, empty: 0, n: 1 });
        return Object.assign(out, { own: 0, enemy: 1, empty: 0, n: 1 });
      },
    },
  };
  const brain = {
    mode: 'retreat',
    path: null,
    pi: 0,
    repath: 0,
    _perception: { hasTarget: true, visible: true, pos: { ...threat }, lastSeenPos: { ...threat } },
    _wet: () => false,
    _pathTo(pos) {
      attempts.push({ x: pos.x, z: pos.z });
      // Only forward-right (z > 1.5, x > 0) is navigable
      if (pos.z >= 2.0 && Math.abs(pos.x) <= 1.5) {
        this.path = [0, 1];
        this.pi = 1;
        return true;
      }
      return false;
    },
  };

  const ok = botCoverSelectRetreat(brain, G, actor);
  assert.equal(ok, true, 'cornered enemy-ink bot must escape via forward-diagonal fallback');
  assert.ok(attempts[attempts.length - 1].z >= 2.0 && Math.abs(attempts[attempts.length - 1].x) <= 1.5);
});

// ---------------------------------------------------------------------------
// 5. Anti-cheat 2-world zero-leak test (path + retreat + final input) + visible contrast
// ---------------------------------------------------------------------------
test('B-3: two-world hidden-truth invariance for retreat, path, and final input + visible contrast', () => {
  function runWorld(hiddenEnemyPos, visible) {
    const actor = makeActor([0, 0, 0], { groundTeam: 1, grounded: true, hp: 30, lastDamage: 1.5 });
    let poisonHits = 0;
    const enemy = {
      id: 'enemy',
      team: 1,
      alive: true,
      get pos() {
        if (!visible) poisonHits++;
        return new THREE.Vector3(...hiddenEnemyPos);
      },
      get vel() {
        if (!visible) poisonHits++;
        return new THREE.Vector3(5, 0, 0);
      },
      get form() {
        if (!visible) poisonHits++;
        return 'kid';
      },
    };
    const lastSeen = { x: 0, y: 0, z: 10 };
    const nodes = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: -4, y: 0, z: 0 },
      { id: 2, x: 4, y: 0, z: 0 },
      { id: 3, x: 0, y: 0, z: -4 },
      { id: 4, x: 0, y: 0, z: 4 },
    ];
    const nav = {
      ...makeSimpleNav(nodes),
      path(s, g) { return s === g ? [s] : [s, g]; },
    };
    const G = {
      nav,
      actors: [actor, enemy],
      level: { native: false, faces: [], groundHeight: () => 0 },
      physics: {
        los: (a, b) => {
          if (visible) return true;
          if (Math.hypot(a.x, a.z) < 0.5 || Math.hypot(b.x, b.z) < 0.5) return false;
          return true;
        },
      },
      paint: {
        regionStats: (_x, _y, _z, _r, _t, out) => Object.assign(out, { own: 1, enemy: 0, empty: 0, n: 1 }),
      },
    };
    const { brain } = makeComposedPathHarness(G, 909);
    initBrainState(brain, actor, 'retreat');
    brain.target = enemy;
    brain.seeTimer = visible ? 1.2 : 0.4;
    brain.hasLastSeen = true;
    brain.lastSeenPos.set(lastSeen.x, lastSeen.y, lastSeen.z);
    brain._perception = {
      hasTarget: true,
      visible,
      pos: visible ? { x: hiddenEnemyPos[0], y: hiddenEnemyPos[1], z: hiddenEnemyPos[2] } : { ...lastSeen },
      lastSeenPos: visible ? { x: hiddenEnemyPos[0], y: hiddenEnemyPos[1], z: hiddenEnemyPos[2] } : { ...lastSeen },
    };

    // Phase 1: in own-ink cover
    brain._pickRetreat();
    const move1 = brain._steer(1 / 60);
    actor.intent.squid = actor.groundTeam === 1;
    brain._tail(1 / 60, move1, 0, 0, 6, move1.lengthSq() > 0.01);
    const phase1 = {
      path: brain.path ? [...brain.path] : null,
      goal: brain.goal,
      move: [Number(actor.intent.move.x.toFixed(4)), Number(actor.intent.move.z.toFixed(4))],
      squid: actor.intent.squid,
      jump: actor.intent.jump,
    };

    // Phase 2: forced onto enemy ink -> must pick retreat path and steer
    actor.groundTeam = 2;
    brain._pickRetreat();
    const move2 = brain._steer(1 / 60);
    actor.intent.squid = actor.groundTeam === 1;
    brain._tail(1 / 60, move2, 0, 0, 6, move2.lengthSq() > 0.01);
    const phase2 = {
      path: brain.path ? [...brain.path] : null,
      goal: brain.goal,
      move: [Number(actor.intent.move.x.toFixed(4)), Number(actor.intent.move.z.toFixed(4))],
      squid: actor.intent.squid,
      jump: actor.intent.jump,
    };
    return { phase1, phase2, poisonHits };
  }

  const worldA = runWorld([-1, 0, 0], false);
  const worldB = runWorld([20, 0, -15], false);
  assert.equal(worldA.poisonHits, 0, 'World A must never touch hidden enemy live state');
  assert.equal(worldB.poisonHits, 0, 'World B must never touch hidden enemy live state');
  assert.deepEqual(worldA, worldB, 'Two hidden worlds with identical visible state & memory must produce identical path, retreat goal, and final input');

  // Visible contrast: making enemy visible restores distinct reaction
  const visA = runWorld([-3, 0, 0], true);
  const visB = runWorld([0, 0, 10], true);
  assert.notDeepEqual(visA.phase1, visB.phase1, 'Visible enemy positions must produce distinct retreat reactions');
});

test('B-2d: selectTacticalRetreatCandidates returns 0 cleanly when outList is empty', () => {
  const actor = makeActor([0, 0, 0], { groundTeam: 2 });
  const brain = {};
  initBrainState(brain, actor, 'retreat');
  const G = {
    level: { groundHeight: () => 0 },
    physics: { los: () => true },
    paint: { regionStats: () => ({ n: 1, own: 0.5, enemy: 0 }) },
  };
  const snap = { hasTarget: true, visible: false, pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 } };
  assert.equal(selectTacticalRetreatCandidates(brain, G, actor, snap, [], 4, false), 0);
});
