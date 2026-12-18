import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TERRAIN_COMBAT,
  evaluateElevationPosture,
  selectTacticalRetreatGoal,
  clampCombatMoveClearance,
} from '../runtime/bot-cover-terrain.mjs';
import { fixture } from './source-fixture.mjs';

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeThrowingTarget() {
  const target = {};
  Object.defineProperty(target, 'pos', {
    enumerable: true,
    get() {
      throw new Error('LIVE_TARGET_POS_READ_FORBIDDEN');
    },
  });
  return target;
}

const f = await fixture({
  fullRuntime: true,
  realProjectiles: true,
  productionComposition: true,
  extraExports: `
    export { BotBrain } from './inkwave-public/src/game/bots.js';
    export { NavGraph } from './inkwave-public/src/game/nav.js';
    export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
  `,
});

const { G, THREE, PLAYER } = f;
G.level = new f.Level(f.MAP_LAYOUTS.tidewater);
G.physics = new f.Physics(G.level);
G.nav = new f.NavGraph(G.level, G.physics);
class CpuPaint extends f.PaintSystem {
  _initGPU() { this.quads = 0; }
  _pushQuad() {}
}
G.paint = new CpuPaint(null, G.level, { atlasSize: 2048, maxDensity: 4, cell: 0.25 });
G.match.mode = 'turf';
G.match.playing = () => true;
G.match.timeLeft = 60;

const validNodes = G.nav.validIds.map(id => G.nav.nodes[id]);

// Tidewater spots are pinned by position, not by nav node index: stage edits
// (e.g. #2101) renumber the nav graph without moving these spots.
function nodeAt(x, z, y) {
  let best = null;
  for (const n of validNodes) {
    if (Math.abs(n.x - x) > 0.01 || Math.abs(n.z - z) > 0.01) continue;
    if (!best || Math.abs(n.y - y) < Math.abs(best.y - y)) best = n;
  }
  assert.ok(best && Math.abs(best.y - y) < 0.05, `tidewater nav node at (${x}, ${y}, ${z})`);
  return best;
}

function makeActor(team, weapon, pos) {
  const a = f.make(weapon);
  a.team = team;
  a.slot = team === 0 ? 1 : 2;
  a.isBot = true;
  a.isLocal = false;
  a.remote = false;
  a.alive = true;
  a.grounded = true;
  a.hp = PLAYER.hp;
  a.ink = PLAYER.inkMax;
  a.pos.set(pos.x, pos.y, pos.z);
  a.vel.set(0, 0, 0);
  a._integrate = f.Actor.prototype._integrate;
  a.specialReady = () => false;
  a.bot = new f.BotBrain(a, 'normal');
  return a;
}

test('tidewater high-ground perch: holds perch for 240 ticks with 0 drop-offs, including sloped lip anchorY clamp', () => {
  // 1. Mid-field perch (y=5.6 vs y=2.4, dy=3.2m) & sloped lip (y=3.3 vs y=1.65, dy=1.65m; 1.2 before #2101 raised the low side)
  const cases = [
    { hi: nodeAt(-33.5, -39.5, 5.6), lo: nodeAt(-35.5, -47.5, 2.4), label: 'mid-field perch' },
    { hi: nodeAt(-8.5, -44.5, 3.3), lo: nodeAt(-10.5, -40.5, 1.65), label: 'sloped lip perch' },
  ];

  for (const c of cases) {
    f.setRandom(makeRng(9001));
    const bot = makeActor(0, 'shooter', c.hi);
    const enemyPos = { x: c.lo.x, y: c.lo.y, z: c.lo.z };
    bot.bot.target = makeThrowingTarget(); // must never read live brain.target.pos
    bot.bot.mode = 'fight';
    bot.bot.strafe = 1;
    const startY = bot.pos.y;
    const dt = 1 / 60;

    for (let tick = 0; tick < 240; tick++) {
      G.time = tick * dt;
      bot.bot.t = G.time;
      const dx = enemyPos.x - bot.pos.x;
      const dz = enemyPos.z - bot.pos.z;
      const dist = Math.hypot(dx, dz);
      // Adversarially push move straight toward the lower enemy off the ledge every tick!
      bot.intent.move.set(dx / Math.max(dist, 0.01), 0, dz / Math.max(dist, 0.01));
      const snap = {
        pos: enemyPos,
        lastSeenPos: enemyPos,
        visible: true,
        muzzleClear: true,
      };
      const held = evaluateElevationPosture(bot.bot, G, bot, snap, bot.intent.move, dist, 12.9, dt);
      assert.equal(held, true, `${c.label}: expected high-ground hold active at tick ${tick}`);
      assert.equal(bot.bot._terrainHoldHighGround, true);
      bot.update(dt);
      assert.ok(
        startY - bot.pos.y <= 0.65,
        `${c.label}: bot dropped off high ground at tick ${tick} (startY=${startY}, y=${bot.pos.y.toFixed(2)})`
      );
    }
    bot.character.dispose?.();
  }
});

test('high-ground hold respects effectiveRange >= 11.0 gate and steep-angle lip unstick timing', () => {
  const hi = nodeAt(-33.5, -39.5, 5.6);
  const lo = nodeAt(-35.5, -47.5, 2.4);
  const bot = makeActor(0, 'shooter', hi);
  bot.bot.target = makeThrowingTarget();
  const move = new THREE.Vector3(0, 0, -1);
  const snap = {
    pos: { x: lo.x, y: lo.y, z: lo.z },
    lastSeenPos: { x: lo.x, y: lo.y, z: lo.z },
    visible: true,
    muzzleClear: true,
  };
  const dist = Math.hypot(lo.x - hi.x, lo.z - hi.z);

  // Short-range weapon (< 11.0m) must NOT falsely hold high ground.
  const shortHeld = evaluateElevationPosture(bot.bot, G, bot, snap, move, dist, 6.0, 1 / 60);
  assert.equal(shortHeld, false);
  assert.equal(bot.bot._terrainHoldHighGround, false);

  // Mid-range weapon (12.9m < 17.0m) clipped by ledge lip: holds & micro-steps <= 0.40s, strafes 0.40..0.60s, releases > 0.60s.
  const clippedSnap = { ...snap, muzzleClear: false };
  let held = true;
  for (let i = 0; i < 30; i++) { // 0.50s
    move.set(0, 0, 0);
    held = evaluateElevationPosture(bot.bot, G, bot, clippedSnap, move, dist, 12.9, 1 / 60);
  }
  assert.equal(held, true, 'still holds during 0.40..0.60s lateral lip strafe');
  for (let i = 0; i < 15; i++) { // +0.25s -> 0.75s > 0.60s
    move.set(0, 0, 0);
    held = evaluateElevationPosture(bot.bot, G, bot, clippedSnap, move, dist, 12.9, 1 / 60);
  }
  assert.equal(held, false, 'non-anchor releases high-ground hold after 0.60s persistent muzzle clip');
  assert.equal(bot.bot._terrainHoldHighGround, false);

  // Long-range anchor (>= 17.0m) keeps holding past 0.60s non-anchor cutoff, then releases after 0.90s permanent-clip failsafe.
  bot.bot._terrainHoldReleaseCd = 0;
  for (let i = 0; i < 45; i++) { // 0.75s (> 0.60s, < 0.90s)
    move.set(0, 0, 0);
    held = evaluateElevationPosture(bot.bot, G, bot, clippedSnap, move, dist, 24.0, 1 / 60);
  }
  assert.equal(held, true, 'long-range anchor keeps high-ground hold past 0.60s non-anchor cutoff');
  for (let i = 0; i < 15; i++) { // +0.25s -> 1.00s > 0.90s
    move.set(0, 0, 0);
    held = evaluateElevationPosture(bot.bot, G, bot, clippedSnap, move, dist, 24.0, 1 / 60);
  }
  assert.equal(held, false, 'long-range anchor releases after 0.90s permanent lip clip failsafe');
  bot.character.dispose?.();
});

test('low-ground LOS evasion biases combat steering laterally toward cover using snap.lastSeenPos', () => {
  const brain = { t: 1.0, target: makeThrowingTarget(), strafe: 1 };
  const actor = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, hp: 50, hpMax: 100, grounded: true };
  // Threat on high ground (+Z direction, y=+2.0). Cover exists on the +X lateral side (-perpX = -1, wait: perp=(-dz/h, dx/h)=(-1, 0) for +Z)
  // For threat at (0, 2, 10): dx=0, dz=10 -> perp = (-1, 0). Side +1 probes x = -2.5/-4.0, side -1 probes x = +2.5/+4.0.
  const mockG = {
    level: { groundHeight: () => 0 },
    physics: {
      los(a, _b) {
        // Cover wall blocks LOS on the +X side (x > 1.5), open on -X side.
        return a.x <= 1.5;
      },
    },
  };
  const snap = {
    pos: { x: 0, y: 2.0, z: 10 },
    lastSeenPos: { x: 0, y: 2.0, z: 10 },
    visible: true,
    muzzleClear: true,
  };
  const move = new THREE.Vector3(0, 0, 0);
  const held = evaluateElevationPosture(brain, mockG, actor, snap, move, 10, 12, 1 / 60);
  assert.equal(held, false);
  assert.ok(move.x > 0.5, `expected lateral evasion toward +X cover, got move=(${move.x.toFixed(2)}, ${move.z.toFixed(2)})`);
});

test('selectTacticalRetreatGoal: 0 live brain.target.pos reads, 0 wrong-Y endpoints, selects real los===false cover on tidewater', () => {
  // A real tidewater position in enemy LOS with real hard cover within 3..7.2m,
  // pinned by position: the first such pair a scan finds moves with stage edits
  // (#2101). The retreat search is a sampled heuristic and does not find cover
  // from every such pair (about 2 in 3 on both the old and the current Tidewater).
  const setup = { n: nodeAt(-23.5, -28.5, -1), e: nodeAt(-16.5, -21.5, -1) };
  {
    const { n, e } = setup;
    const d = Math.hypot(n.x - e.x, n.z - e.z);
    assert.ok(d >= 7 && d <= 11 && Math.abs(n.y - e.y) <= 0.5, 'setup spacing');
    assert.ok(G.physics.los(new THREE.Vector3(n.x, n.y + 1.0, n.z), new THREE.Vector3(e.x, e.y + 1.0, e.z)), 'setup is in enemy LOS');
    const tx = (e.x - n.x) / d, tz = (e.z - n.z) / d;
    const hasCover = validNodes.some(c => {
      const cd = Math.hypot(c.x - n.x, c.z - n.z);
      if (cd < 3.0 || cd > 7.2 || Math.abs(c.y - n.y) > 0.45) return false;
      const dot = ((c.x - n.x) / cd) * tx + ((c.z - n.z) / cd) * tz;
      return dot <= 0.5 &&
        !G.physics.los(new THREE.Vector3(c.x, c.y + 1.0, c.z), new THREE.Vector3(e.x, e.y + 1.0, e.z));
    });
    assert.ok(hasCover, 'found real tidewater cover geometry');
  }

  const bot = makeActor(0, 'shooter', setup.n);
  bot.bot.target = makeThrowingTarget(); // guarantees 0 live target.pos reads
  const snap = {
    pos: { x: setup.e.x, y: setup.e.y, z: setup.e.z },
    lastSeenPos: { x: setup.e.x, y: setup.e.y, z: setup.e.z },
    visible: false,
    muzzleClear: false,
  };
  const outPos = { x: 0, y: 0, z: 0 };
  const ok = selectTacticalRetreatGoal(bot.bot, G, bot, snap, outPos);
  assert.equal(ok, true, 'must find a valid retreat destination');

  // Verify exact groundHeight match (0 wrong-Y endpoints)
  const realGy = G.level.groundHeight(outPos.x, outPos.z, bot.pos.y + 0.6);
  assert.ok(Number.isFinite(realGy), 'retreat endpoint must be on solid ground');
  assert.ok(Math.abs(outPos.y - realGy) < 1e-6, `wrong-Y endpoint: outPos.y=${outPos.y}, realGy=${realGy}`);

  // Verify selected endpoint genuinely breaks LOS to snap.lastSeenPos
  const exposed = G.physics.los(
    new THREE.Vector3(outPos.x, outPos.y + 1.0, outPos.z),
    new THREE.Vector3(snap.lastSeenPos.x, snap.lastSeenPos.y + 1.0, snap.lastSeenPos.z)
  );
  assert.equal(exposed, false, 'selected retreat goal must break enemy LOS');
  bot.character.dispose?.();
});

test('clampCombatMoveClearance: resolves wall-pin & flips strafe, escapes corner bisector, jumps low lip, skips free motion & Tower riders', () => {
  // 1. Tower rider hard bypass: 0 raycasts, no jump, move untouched
  let rayCalls = 0;
  const countingPhysics = {
    raycast(_o, _d, _max, out) {
      rayCalls++;
      out.hit = true;
      out.dist = 0.3;
      out.normal.set(-1, 0, 0);
      return out;
    },
  };
  const towerBrain = { mode: 'fight', strafe: 1, jumpCd: 0 };
  const towerActor = { pos: { x: 0, y: 2, z: 0 }, grounded: true };
  const towerMove = new THREE.Vector3(1, 0, 0);
  const towerIt = { jump: false };
  const towerChanged = clampCombatMoveClearance(
    towerBrain, { physics: countingPhysics }, towerActor, towerMove, towerIt, 0.0, 1 / 60, true
  );
  assert.equal(towerChanged, false);
  assert.equal(rayCalls, 0, 'Tower rider must incur 0 raycasts');
  assert.equal(towerIt.jump, false);
  assert.equal(towerMove.x, 1);

  // 2. Event-driven CPU gate: 0 raycasts during free motion (stepDist >= 0.025)
  const freeChanged = clampCombatMoveClearance(
    towerBrain, { physics: countingPhysics }, towerActor, towerMove, towerIt, 0.08, 1 / 60, false
  );
  assert.equal(freeChanged, false);
  assert.equal(rayCalls, 0, 'free unobstructed motion must incur 0 raycasts');

  // 3. Wall-pin tangent slide + immediate combat strafe flip
  const wallBrain = { mode: 'fight', strafe: 1, strafeT: 2.0, jumpCd: 0 };
  const wallMove = new THREE.Vector3(0.8, 0, 0.6); // pushing diagonally into +X wall (normal -1,0,0)
  const wallPhysics = {
    raycast(_o, d, _max, out) {
      if (d.x > 0.3) {
        out.hit = true; out.dist = 0.4; out.normal.set(-1, 0, 0);
      } else {
        out.hit = false;
      }
      return out;
    },
  };
  const wallChanged = clampCombatMoveClearance(
    wallBrain, { physics: wallPhysics }, towerActor, wallMove, { jump: false }, 0.01, 1 / 60, false
  );
  assert.equal(wallChanged, true);
  assert.ok(Math.abs(wallMove.x) < 1e-6 && wallMove.z > 0.9, `expected tangent slide along +Z, got (${wallMove.x}, ${wallMove.z})`);
  assert.equal(wallBrain.strafe, -1, 'expected immediate strafe flip on wall contact');

  // 4. Corner escape: wall 1 blocks +X (normal -1,0,0), wall 2 blocks +Z tangent (normal 0,0,-1) -> outward bisector (-0.707, -0.707)
  const cornerBrain = { mode: 'fight', strafe: 1, jumpCd: 0 };
  const cornerMove = new THREE.Vector3(0.8, 0, 0.6);
  const cornerPhysics = {
    raycast(_o, d, _max, out) {
      if (d.x > 0.3) {
        out.hit = true; out.dist = 0.4; out.normal.set(-1, 0, 0);
      } else if (d.z > 0.3) {
        out.hit = true; out.dist = 0.4; out.normal.set(0, 0, -1);
      } else {
        out.hit = false;
      }
      return out;
    },
  };
  const cornerChanged = clampCombatMoveClearance(
    cornerBrain, { physics: cornerPhysics }, towerActor, cornerMove, { jump: false }, 0.01, 1 / 60, false
  );
  assert.equal(cornerChanged, true);
  assert.ok(cornerMove.x < -0.5 && cornerMove.z < -0.5, `expected outward corner bisector, got (${cornerMove.x.toFixed(2)}, ${cornerMove.z.toFixed(2)})`);

  // 5. Low climbable lip (0.40m): knee ray (y+0.28) hits, chest ray (y+1.05) clears -> emits it.jump = true
  const lipBrain = { mode: 'ranked', jumpCd: 0, _nearWater: () => false };
  const lipMove = new THREE.Vector3(1, 0, 0);
  const lipIt = { jump: false };
  const lipPhysics = {
    raycast(o, _d, _max, out) {
      if (o.y < 2.5) { // knee at 2.28 hits 0.40m lip
        out.hit = true; out.dist = 0.45; out.normal.set(-1, 0, 0);
      } else { // chest at 3.05 is clear
        out.hit = false;
      }
      return out;
    },
  };
  const lipChanged = clampCombatMoveClearance(
    lipBrain,
    { physics: lipPhysics, level: { groundHeight: () => 2.4 } },
    towerActor,
    lipMove,
    lipIt,
    0.01,
    1 / 60,
    false
  );
  assert.equal(lipChanged, true);
  assert.equal(lipIt.jump, true, 'expected jump on 0.40m climbable lip');
  assert.ok(lipBrain.jumpCd > 0);
});
