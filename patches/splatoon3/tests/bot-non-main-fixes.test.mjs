import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { botTryQuickSub, botCoverBomb, BOT_COMBAT } from '../runtime/bot-combat-quality.mjs';
import { botTrySprinklerTurfThrow, botApplyTurfPaintMechanics } from '../runtime/bot-turf-paint.mjs';
import { evaluateCoverBombTactic } from '../runtime/bot-cover-ballistics.mjs';
import { stabilizeBotForm, BOT_FORM_HOLD } from '../runtime/bot-form-stability.mjs';
import { installRankedBots } from '../runtime/ranked/bots.mjs';
import { updateRankedWallClimb } from '../runtime/ranked/nav-wall-climb.mjs';

class Vec3 {
  constructor(x = 0, y = 0, z = 0) {
    this.isVector3 = true;
    this.x = x; this.y = y; this.z = z;
  }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  setY(y) { this.y = y; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new Vec3(this.x, this.y, this.z); }
  fromArray(a) { this.x = a[0]; this.y = a[1]; this.z = a[2]; return this; }
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  negate() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; }
  lerp(v, t) {
    this.x += (v.x - this.x) * t;
    this.y += (v.y - this.y) * t;
    this.z += (v.z - this.z) * t;
    return this;
  }
  distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  length() { return Math.sqrt(this.lengthSq()); }
}

// Helper to execute real production modules whose relative imports resolve inside inkwave-public/src/ at build time.
function loadNativeBotSupport() {
  const src = fs.readFileSync(new URL('../../native-stages/runtime/native-bot-support.mjs', import.meta.url), 'utf8');
  const body = src
    .replace(/^import\s+.*$/gm, '')
    .replace(/\bexport\s+(const|function)\b/g, '$1');
  const PLAYER = { stepUp: 0.5, height: 1.5, radius: 0.35 };
  return new Function('PLAYER', `${body}\nreturn { nativeSourceTravelInput };`)(PLAYER);
}

function loadNativeRankedGoals() {
  const src = fs.readFileSync(new URL('../../native-stages/runtime/native-ranked-goals.mjs', import.meta.url), 'utf8');
  const body = src
    .replace(/import\s+\{PLAYER\}\s+from\s+'[^']+';\s*/, '')
    .replace(/import\s+\{nativeDropClearance\}\s+from\s+'[^']+';\s*/, '')
    .replace(/import\s+\{nativeSourceFootSupported\}\s+from\s+'[^']+';\s*/, '')
    .replace(/export\s+function\s+nativeRankedBotGoalReachable/, 'function nativeRankedBotGoalReachable');
  const PLAYER = { stepUp: 0.5, height: 1.5, s3HumanoidTerrainRadiusRaw: 0.35, s3TerrainDistanceScale: 1 };
  const nativeDropClearance = () => ({ clear: () => true });
  const nativeSourceFootSupported = () => true;
  return new Function('PLAYER', 'nativeDropClearance', 'nativeSourceFootSupported', `${body}\nreturn { nativeRankedBotGoalReachable };`)(
    PLAYER, nativeDropClearance, nativeSourceFootSupported
  );
}

function loadSuperjumpModule() {
  const src = fs.readFileSync(new URL('../runtime/superjump.mjs', import.meta.url), 'utf8');
  const body = src
    .replace(/^import\s+.*$/gm, '')
    .replace(/^export\s+\{[^}]*\};?\s*$/gm, '')
    .replace(/\bexport\s+(const|function)\b/g, '$1');
  const THREE = { Vector3: Vec3 };
  const G = { level: null, physics: { raycast: () => ({ hit: false }) }, paint: { sample: () => 0 } };
  const PLAYER = { radius: 0.35 };
  const SUPERJUMP_MAIN_PROGRESS = 0.72;
  const hasCommittedSuperJumpDestination = (t) => Boolean(t?.superJumpState?.to);
  return new Function('THREE', 'G', 'PLAYER', 'SUPERJUMP_MAIN_PROGRESS', 'hasCommittedSuperJumpDestination',
    `${body}\nreturn { rememberSuperJumpGround, prepareSuperJump, superJumpTarget };`
  )(THREE, G, PLAYER, SUPERJUMP_MAIN_PROGRESS, hasCommittedSuperJumpDestination);
}

// ---------------------------------------------------------------------------
// B1-P0-1: nativeRankedBotGoalReachable works for non-shooters and >0 AP gear
// ---------------------------------------------------------------------------
test('B1-P0-1: nativeRankedBotGoalReachable allows non-shooter weapons and >0 gear abilityPoints', () => {
  const { nativeRankedBotGoalReachable } = loadNativeRankedGoals();
  const makeFixture = (weaponId, abilityPoints) => {
    const face = {
      turf: true,
      origin: new Vec3(-20, 0, -20),
      u: new Vec3(1, 0, 0),
      v: new Vec3(0, 0, 1),
      cu: 1,
      cv: 1,
      nu: 40,
      nv: 40,
      grid: 0,
    };
    const mask = new Uint8Array(40 * 40).fill(1);
    const nodes = [
      { x: 0, y: 0, z: 0, nativePaintable: true, zone: -1, nb: [{ to: 1 }] },
      { x: 4, y: 0, z: 0, nativePaintable: true, zone: -1, nb: [{ to: 0 }] },
    ];
    const actor = {
      nid: 7,
      alive: true,
      team: 0,
      weaponId,
      bot: {},
      pos: new Vec3(0, 0, 0),
      specialActive: null,
      superJumpState: null,
      s3: { squidSpawn: null, abilityPoints },
    };
    const G = {
      actors: [actor],
      nav: {
        nodes,
        valid: [true, true],
        nearest(p) {
          return Math.hypot(p.x - 4, p.z) < Math.hypot(p.x, p.z) ? 1 : 0;
        },
        path(s, g) {
          return s === 0 && g === 1 ? [0, 1] : null;
        },
      },
      level: {
        native: true,
        staticBlockCount: 2,
        faces: [face],
        data: { triangleFace: [0] },
        mask,
        containsOnFace: () => true,
        triangleWorld: {
          ray(origin, _dir, _len, _opts, hit) {
            hit.flags = 2;
            hit.triangle = 0;
            hit.point.set(origin.x, 0, origin.z);
            hit.normal.set(0, 1, 0);
            return hit;
          },
        },
      },
      physics: {
        _nativeGoalClearance: { clear: () => true },
      },
    };
    return { G, row: { id: '7', team: 0 }, actor };
  };

  for (const weaponId of ['roller', 'charger', 'slosher', 'splatling', 'dualies']) {
    const { G, row } = makeFixture(weaponId, { swimSpeed: 10, inkSaverSub: 6 });
    assert.equal(
      nativeRankedBotGoalReachable(G, row, [4, 0, 0]),
      true,
      `${weaponId} with >0 AP must evaluate reachability instead of softlocking`
    );
  }

  // Still blocks squidSpawn / specialActive / superJumpState
  const blocked = makeFixture('roller', { swimSpeed: 10 });
  blocked.actor.s3.squidSpawn = { phase: 'flight' };
  assert.equal(nativeRankedBotGoalReachable(blocked.G, blocked.row, [4, 0, 0]), false);
});

// ---------------------------------------------------------------------------
// B1-P0-2: squidSpawn + superJump double-flight guard & safe target selection
// ---------------------------------------------------------------------------
test('B1-P0-2: superjump.mjs guards squidSpawn in prepareSuperJump, superJumpTarget, and rememberSuperJumpGround', () => {
  const { rememberSuperJumpGround, prepareSuperJump, superJumpTarget } = loadSuperjumpModule();
  const spawningActor = {
    alive: true,
    grounded: true,
    climbing: false,
    pos: new Vec3(1, 5, 2),
    vel: new Vec3(0, 0, 0),
    form: 'kid',
    superJumpState: { phase: 'charge', t: 0 },
    s3: { squidSpawn: { phase: 'flight' } },
  };
  rememberSuperJumpGround(spawningActor);
  assert.equal(spawningActor.superJumpGround, undefined, 'squidSpawn must not record superJumpGround');
  assert.equal(prepareSuperJump(spawningActor, 1 / 60), false, 'prepareSuperJump must abort during squidSpawn');

  const out = new Vec3();
  const spawningAlly = {
    alive: true,
    grounded: true,
    pos: new Vec3(10, 0, 10),
    superJumpGround: new Vec3(10, 0, 10),
    s3: { squidSpawn: { phase: 'flight' } },
  };
  assert.equal(superJumpTarget(spawningAlly, out), false, 'superJumpTarget must reject ally in squidSpawn');

  spawningAlly.s3.squidSpawn = null;
  assert.equal(superJumpTarget(spawningAlly, out), true, 'superJumpTarget accepts grounded settled ally');
});

test('B1-P0-2: composed bots.js guards respawn superjump against squidSpawn, skips combat/airborne allies, and uses safe anchors', () => {
  const src = fs.readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url), 'utf8');
  const adapted = adaptBuildSource('src/game/bots.js', src);
  assert.ok(adapted.includes('!a.s3?.squidSpawn'), 'bots.js must guard respawn superJump against squidSpawn');
  assert.ok(adapted.includes('o.s3?.squidSpawn'), 'bots.js must skip allies in squidSpawn');
  assert.ok(adapted.includes('bigBubblerJumpTargets'), 'bots.js must consider friendly Beakon / Big Bubbler anchors');
  assert.ok(adapted.includes('isSafeJumpPos'), 'bots.js must skip unsafe jump targets near known enemies');
  // Verify superjump-chain-adapter still composed cleanly
  assert.ok(adapted.includes('hasCommittedSuperJumpDestination(o)'), 'superjump-chain-adapter must stay composed');
});

// ---------------------------------------------------------------------------
// B1-P0-3: botTryQuickSub clears a.intent.fire = false on commit
// ---------------------------------------------------------------------------
test('B1-P0-3: botTryQuickSub clears intent.fire and brain._firing when committing a quick sub throw', () => {
  const actor = {
    alive: true,
    grounded: true,
    climbing: false,
    superJumpState: null,
    pos: new Vec3(0, 0, 0),
    weapon: { sub: 'bomb' },
    intent: { fire: true, sub: false, special: false, squid: false },
    weaponRunner: { aimingSub: false, charging: false, streaming: false, rolling: false },
  };
  const brain = {
    a: actor,
    bombCd: 0,
    _bombAim: false,
    _releaseBomb: false,
    _quickSubDelay: 0,
    _coverBomb: null,
    _firing: true,
  };
  const ok = botTryQuickSub(brain, { projectiles: { _s3SubObjects: [] }, level: {} }, 5.5);
  assert.equal(ok, true);
  assert.equal(actor.intent.sub, true);
  assert.equal(actor.intent.fire, false, 'quick sub commit must clear intent.fire');
  assert.equal(brain._firing, false, 'quick sub commit must clear brain._firing');
});

// ---------------------------------------------------------------------------
// B1-P0-4: Turf sub throws clear it.fire, Sprinkler dedup scans Projectiles.bombs,
//          and canClearFeet protects committed sub throws
// ---------------------------------------------------------------------------
test('B1-P0-4: botTrySprinklerTurfThrow scans Projectiles.bombs and clears intent.fire on throw', () => {
  const actor = {
    alive: true,
    grounded: true,
    groundTeam: 1,
    climbing: false,
    superJumpState: null,
    pos: new Vec3(0, 0, 0),
    weapon: { sub: 'sprinkler' },
    intent: { fire: true, sub: false, special: false, squid: true },
    weaponRunner: {},
  };
  const makeBrain = () => ({ a: actor, bombCd: 0, _lastSprinklerT: -99 });
  const cache = { multiActive: true, effOwn: 0.1 };

  // Existing sprinkler in Projectiles.bombs (nativeThrow path) must deduplicate!
  const GWithBombSprinkler = {
    time: 30,
    match: { time: 90 },
    projectiles: {
      bombs: [{ owner: actor, dead: false, age: 1.0, pos: { x: 2, y: 0, z: 2 }, s3Sub: { mode: 'sprinkler' } }],
      _s3SubObjects: [],
    },
  };
  assert.equal(
    botTrySprinklerTurfThrow(makeBrain(), GWithBombSprinkler, actor, 0.9, cache),
    false,
    'active sprinkler in Projectiles.bombs must prevent duplicate throw'
  );

  // Without existing sprinkler, throw commits and clears intent.fire
  const GEmpty = {
    time: 30,
    match: { time: 90 },
    projectiles: { bombs: [], _s3SubObjects: [] },
  };
  actor.intent.fire = true;
  actor.intent.sub = false;
  actor.intent.squid = true;
  assert.equal(botTrySprinklerTurfThrow(makeBrain(), GEmpty, actor, 0.9, cache), true);
  assert.equal(actor.intent.sub, true);
  assert.equal(actor.intent.fire, false, 'sprinkler turf throw must clear intent.fire');
  assert.equal(actor.intent.squid, false);
});

test('B1-P0-4: buzzer-beater sub throw clears it.fire, and bots.js canClearFeet protects committed subs', () => {
  const actor = {
    alive: true,
    team: 0,
    grounded: true,
    groundTeam: 1,
    climbing: false,
    superJumpState: null,
    specialActive: null,
    ink: 95,
    yaw: 0,
    aimYaw: 0,
    aimPitch: -0.3,
    pos: new Vec3(0, 0, 0),
    vel: new Vec3(0, 0, 0),
    weapon: { id: 'shooter', kind: 'shooter', sub: 'bomb', range: 12 },
    intent: { fire: true, sub: false, special: false, squid: false, move: new Vec3(0, 0, 1) },
    weaponRunner: {},
    specialReady: () => false,
  };
  const brain = {
    a: actor,
    mode: 'paint',
    bombCd: 0,
    sweep: 0,
    paintPause: 0,
    aimYaw: 0,
    aimPitch: -0.3,
    _pathRemaining: () => 12,
  };
  const G = {
    time: 177,
    match: { time: 2.5, playing: () => true },
    actors: [actor],
    paint: {
      regionStats(_x, _y, _z, _r, _t, out) {
        out.own = 0.1; out.enemy = 0.2; out.empty = 0.7; out.n = 10;
        return out;
      },
    },
    projectiles: { bombs: [], _s3SubObjects: [] },
  };
  botApplyTurfPaintMechanics(brain, G, actor, 1 / 60, new Vec3(0, 0, 1), true, 0, 0.95);
  assert.equal(actor.intent.sub, true, 'buzzer-beater sub should trigger');
  assert.equal(actor.intent.fire, false, 'buzzer-beater sub must clear intent.fire');

  // Verify canClearFeet protection in composed bots.js
  const src = fs.readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url), 'utf8');
  const adapted = adaptBuildSource('src/game/bots.js', src);
  assert.ok(adapted.includes('subCommitted'), 'bots.js canClearFeet must guard committed sub throws');
  assert.ok(adapted.includes('this._coverBomb'), 'bots.js canClearFeet must guard committed cover-bomb holds');
});

// ---------------------------------------------------------------------------
// B1-P1-1: nativeSourceTravelInput early-returns when a.specialActive is set
// ---------------------------------------------------------------------------
test('B1-P1-1: nativeSourceTravelInput does not hijack squid or move during specialActive', () => {
  const { nativeSourceTravelInput } = loadNativeBotSupport();
  const move = new Vec3(1, 0, 0);
  const actor = {
    pos: new Vec3(0, 0, 0),
    vel: new Vec3(0, 0, 2),
    climbing: false,
    specialActive: { id: 'reefslider' },
    intent: { squid: true, move },
  };
  const brain = { a: actor, target: null, path: [0, 1], pi: 1 };
  const G = {
    level: { native: true },
    nav: {
      nodes: [
        { x: 0, y: 0, z: 0, nb: [{ to: 1, type: 'jump' }] },
        { x: 5, y: 0, z: 0, nb: [] },
      ],
    },
  };
  nativeSourceTravelInput(brain, G);
  assert.equal(actor.intent.squid, true, 'specialActive must prevent squid hijack');
  assert.equal(actor.intent.move.x, 1, 'specialActive must prevent move hijack');
});

// ---------------------------------------------------------------------------
// B1-P1-2: stabilizeBotForm bypasses grates and Zipcaster hook-aim
// ---------------------------------------------------------------------------
test('B1-P1-2: stabilizeBotForm never forces squid on grates or during Zipcaster hook aim', () => {
  // Grate bypass
  const grateBot = {
    alive: true,
    grounded: true,
    ground: { grate: true },
    intent: { squid: true, fire: false, sub: false, special: false },
  };
  stabilizeBotForm(grateBot, 1.0);
  assert.equal(grateBot.intent.squid, true);
  // Immediately request kid form on grate within BOT_FORM_HOLD
  grateBot.intent.squid = false;
  stabilizeBotForm(grateBot, 1 / 60);
  assert.equal(grateBot.intent.squid, false, 'grate must not force squid=true');

  // Zipcaster hook-aim bypass
  const zipBot = {
    alive: true,
    grounded: true,
    ground: { grate: false },
    specialActive: { id: 'zipcaster', phase: 'ready' },
    intent: { squid: true, fire: false, sub: false, special: false },
  };
  stabilizeBotForm(zipBot, BOT_FORM_HOLD + 0.1);
  assert.equal(zipBot.intent.squid, true);
  // Request kid form to aim hook (it.sub is still false while converging aim)
  zipBot.intent.squid = false;
  stabilizeBotForm(zipBot, 1 / 60);
  assert.equal(zipBot.intent.squid, false, 'Zipcaster hook-aim must not force squid=true');
});

// ---------------------------------------------------------------------------
// B1-P1-3: Rainmaker carrier does not read hidden enemy live target.alive
// ---------------------------------------------------------------------------
test('B1-P1-3: Rainmaker carrier bot does not read live brain.target.alive when target is hidden', () => {
  let liveAliveReads = 0;
  const hiddenEnemy = {
    team: 1,
    pos: new Vec3(5, 0, 10),
    get alive() {
      liveAliveReads++;
      return true;
    },
  };
  const ghostEnemy = {
    pos: new Vec3(5, 0, 10),
    vel: new Vec3(0, 0, 0),
    form: 'kid',
    smoothY: 0,
  };
  const actor = {
    nid: 1,
    alive: true,
    team: 0,
    grounded: true,
    ground: { grate: false },
    groundTeam: 1,
    form: 'kid',
    ink: 80,
    yaw: 0,
    pos: new Vec3(0, 0, 0),
    vel: new Vec3(0, 0, 0),
    weapon: { id: 'shooter', kind: 'shooter', range: 12 },
    intent: { fire: false, sub: false, special: false, squid: false, jump: false, move: new Vec3() },
    weaponRunner: {},
  };
  const brain = {
    a: actor,
    mode: 'fight',
    target: hiddenEnemy,
    seeTimer: 0.5,
    lostTimer: 0.7,
    hasLastSeen: true,
    lastSeenPos: new Vec3(5, 0, 10),
    aimYaw: 0,
    aimPitch: 0,
    _targetHidden: () => true,
    _trackedTarget: () => ghostEnemy,
    _perception: { hasTarget: true, visible: false, hidden: true, lastSeenPos: new Vec3(5, 0, 10) },
    _tail() {},
  };
  const engine = {
    mode: 'rainmaker',
    rule: {
      state: { carrier: '1', charge: { seconds: 0, firing: false } },
      botGoal: () => null,
    },
  };
  const G = {
    ranked: engine,
    actors: [actor, hiddenEnemy],
    match: { playing: () => true, ranked: engine, rankedWorld: { frame: () => ({ actors: [], blocked: () => false }) } },
    level: { spawnPads: [new Vec3(0, 0, -20), new Vec3(0, 0, 20)] },
    paint: {
      sample: () => 1,
      regionStats(_x, _y, _z, _r, _t, out) { out.own = 1; out.enemy = 0; out.empty = 0; out.n = 4; return out; },
    },
    physics: { raycast: () => ({ hit: false }) },
    nav: { nearest: () => -1, nodes: [] },
  };
  class FakeBotBrain {
    update() {}
    _steer() { return new Vec3(0, 0, 1); }
    _tail() {}
  }
  Object.setPrototypeOf(brain, FakeBotBrain.prototype);
  installRankedBots({ BotBrain: FakeBotBrain, G, THREE: { Vector3: Vec3 }, PLAYER: { inkMax: 100, hp: 100 } });
  brain.update(1 / 60);
  assert.equal(liveAliveReads, 0, 'Rainmaker carrier must never read live brain.target.alive while target is hidden');
});

// ---------------------------------------------------------------------------
// B1-P1-4: botCoverBomb (window, sustained lift, curling/pointSensor exclusion)
//          & evaluateCoverBombTactic (active torpedo, inkSaverSub scaling)
// ---------------------------------------------------------------------------
test('B1-P1-4: botCoverBomb fixes 0.2s window, sustains lift across 6F prep, excludes curling, and keeps pointSensor', () => {
  // Excludes ground-sliding curling
  {
    const b = { bombCd: 0, seeTimer: 0.8, lostTimer: 0.4, target: {} };
    const a = { grounded: true, weapon: { sub: 'curling' } };
    assert.equal(botCoverBomb(b, a, 8, 100, 60, 1, () => 0), 0, 'curling must be excluded from botCoverBomb');
  }
  // Keeps pointSensor allowed for targets that just broke sight behind cover
  {
    const b = { bombCd: 0, seeTimer: 0.8, lostTimer: 0.4, target: {} };
    const a = { grounded: true, weapon: { sub: 'pointSensor' } };
    assert.equal(botCoverBomb(b, a, 8, 100, 45, 1, () => 0), BOT_COMBAT.coverBombLift, 'pointSensor must remain allowed in botCoverBomb');
  }

  // Triggers right after LOS breaks (seeTimer = 0.8, lostTimer = 0.4 — previously blocked until seeTimer <= 0!)
  const wr = { aimingSub: false, s3SubReady: null };
  const actor = { grounded: true, weapon: { sub: 'bomb' }, weaponRunner: wr };
  const brain = { bombCd: 0, seeTimer: 0.8, lostTimer: 0.4, target: {} };
  assert.equal(
    botCoverBomb(brain, actor, 8, 100, 70, 1, () => 0),
    BOT_COMBAT.coverBombLift,
    'botCoverBomb must trigger immediately after LOS breaks (seeTimer <= 1)'
  );
  assert.equal(brain._bombAim, true);

  // Sustains lift across 6F sub-prep window even after _bombAim clears and s3SubReady.pending is true
  brain._bombAim = false;
  brain._releaseBomb = false;
  wr.aimingSub = false;
  wr.s3SubReady = { pending: true };
  assert.equal(
    botCoverBomb(brain, actor, 8, 100, 70, 1 / 60, () => 0.99),
    BOT_COMBAT.coverBombLift,
    'botCoverBomb must sustain lob pitch lift while s3SubReady.pending is true'
  );

  // Clears lift once release completes
  wr.s3SubReady = { pending: false };
  assert.equal(botCoverBomb(brain, actor, 8, 100, 70, 1 / 60, () => 0.99), 0);
});

test('B1-P1-4: evaluateCoverBombTactic checks active torpedo and applies inkSaverSub cost scaling', () => {
  const makeEnv = (sub, ink, inkSaverSub, activeTorpedo) => {
    const actor = {
      alive: true,
      grounded: true,
      climbing: false,
      superJumpState: null,
      specialActive: null,
      ink,
      pos: new Vec3(0, 0, 0),
      vel: new Vec3(0, 0, 0),
      weapon: { id: 'shooter', kind: 'shooter', sub, subInkCost: 70 },
      s3: { modifiers: { inkSaverSub } },
      intent: { fire: false, sub: false, special: false, squid: false },
      weaponRunner: { aimingSub: false },
    };
    const brain = { a: actor, bombCd: 0, aimYaw: 0, aimPitch: 0, target: {} };
    const snap = {
      hidden: true,
      lastSeenPos: new Vec3(0, 0, 10),
      lastSeenAge: 0.4,
      muzzleClear: false,
      occluderBlock: 0,
    };
    const G = {
      projectiles: {
        _s3SubObjects: activeTorpedo
          ? [{ owner: actor, dead: false, subId: 'torpedo', phase: 'flight' }]
          : [],
      },
      physics: {
        segment: () => ({ hit: false }),
        raycast: () => ({ hit: false }),
      },
    };
    return { G, actor, brain, snap };
  };

  // Active torpedo blocks evaluateCoverBombTactic
  const torpBlocked = makeEnv('torpedo', 100, 1, true);
  assert.equal(
    evaluateCoverBombTactic(torpBlocked.brain, torpBlocked.G, torpBlocked.actor, torpBlocked.snap, torpBlocked.actor.intent, 1 / 60),
    null,
    'active torpedo must block a second torpedo cover bomb'
  );

  // inkSaverSub = 0.6 reduces effective subCost from 70 to 42 -> minInk = max(42+18, 82) = 82 (vs 88 without inkSaverSub)
  const noSaver = makeEnv('bomb', 84, 1.0, false);
  assert.equal(
    evaluateCoverBombTactic(noSaver.brain, noSaver.G, noSaver.actor, noSaver.snap, noSaver.actor.intent, 1 / 60),
    null,
    '84 ink is below 70 + 18 = 88 without inkSaverSub'
  );
  const withSaver = makeEnv('bomb', 84, 0.6, false);
  const pitch = evaluateCoverBombTactic(withSaver.brain, withSaver.G, withSaver.actor, withSaver.snap, withSaver.actor.intent, 1 / 60);
  assert.ok(Number.isFinite(pitch), '84 ink must allow cover bomb when inkSaverSub=0.6 lowers effective subCost');
});

// ---------------------------------------------------------------------------
// B1-P1-5: Ranked accidental wall-detach clears it.sub, it.special, _bombAim
// ---------------------------------------------------------------------------
test('B1-P1-5: accidental wall-detach clears it.sub, it.special, and brain._bombAim', () => {
  const actor = {
    alive: true,
    climbing: true,
    grounded: false,
    form: 'squid',
    pos: new Vec3(0, 1, 0),
    wallNormal: new Vec3(0, 0, 1),
    intent: {
      fire: true,
      jump: true,
      sub: true,
      special: true,
      squid: true,
      move: new Vec3(0, 0, 0),
    },
  };
  const brain = {
    a: actor,
    _rankedWallClimbActive: false,
    _navClimbIntent: false,
    _bombAim: true,
    _incidentalClimbT: 0,
    _incidentalClimbStallT: 0,
  };
  const G = {
    level: { groundHeight: () => 0 },
  };
  const handled = updateRankedWallClimb(brain, G, 1 / 60, { fallDeathY: -1.45 });
  assert.equal(handled, true);
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.jump, false);
  assert.equal(actor.intent.sub, false, 'accidental wall-detach must clear it.sub');
  assert.equal(actor.intent.special, false, 'accidental wall-detach must clear it.special');
  assert.equal(brain._bombAim, false, 'accidental wall-detach must clear brain._bombAim');
});
