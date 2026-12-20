import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { adaptBotNavigation } from '../bot-navigation-adapter.mjs';
import { replaceOnce } from '../adapter.mjs';
import { LEGACY_KELPLINE_TRENCH } from './bot-navigation-legacy-layout.fixture.mjs';

const exports = `
export { BotBrain } from './inkwave-public/src/game/bots.js';
export { NavGraph } from './inkwave-public/src/game/nav.js';
export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
export { stabilizeBotForm } from './patches/splatoon3/runtime/bot-form-stability.mjs';
export { botTravelForm, botGoalAllowed, rememberBotGoalFailure } from './patches/local-quality/bot-navigation.mjs';`;
async function world(layout = 'kelpline') {
  const f = await fixture({ fullRuntime: true, realProjectiles: true, productionComposition: true, adaptRuntime: adaptBuildSource, extraExports: exports });
  const { G } = f;
  const definition = typeof layout === 'string' ? f.MAP_LAYOUTS[layout] : layout;
  G.level = new f.Level(definition, f.map3ArtColliders(definition));
  G.physics = new f.Physics(G.level);
  G.nav = new f.NavGraph(G.level, G.physics);
  class CpuPaint extends f.PaintSystem { _initGPU() { this.quads = 0; } _pushQuad() {} }
  G.paint = new CpuPaint(null, G.level, { atlasSize: 2048, maxDensity: 4, cell: .25 });
  G.match.mode = 'turf';
  let seed = 142;
  f.setRandom(() => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296));
  f.bot = (weapon = 'shooter', team = 0) => {
    const a = f.make(weapon); a.isBot = true; a.team = team; a._integrate = f.Actor.prototype._integrate;
    a.specialReady = () => false; a.bot = new f.BotBrain(a); a.bot.think = 0;
    return a;
  };
  f.step = (actors, hz = 60) => {
    G.time += 1 / hz;
    for (const a of actors) { a.bot.update(1 / hz); a.update(1 / hz); }
    G.projectiles.update(1 / hz);
  };
  return f;
}

for (const hz of [30, 60, 120]) test(`legacy Kelpline: actual Actor/Brain leaves the dry trench beneath the bridge at ${hz}Hz`, async () => {
  const f = await world(LEGACY_KELPLINE_TRENCH), a = f.bot(); a.pos.set(0, -2, 0);
  assert.equal(a.bot._wet(0, 0, -2), false);
  assert.equal(a.bot._wet(30, 0, -2), true, 'open sea is still unsafe');
  let left = false, upper = false;
  for (let i = 0; i < hz * 30; i++) {
    f.step([a], hz);
    assert(a.alive && Number.isFinite(a.pos.length()), 'ordinary collision and water rules remain active');
    left ||= Math.hypot(a.pos.x, a.pos.z) > 7;
    upper ||= a.pos.y > -.5;
  }
  assert(left && upper, 'routes out through the real trench ramps');
});

test('negative control: the former sea-height test strands the same actual Actor for 10 seconds', async () => {
  const f = await world(LEGACY_KELPLINE_TRENCH), a = f.bot(); a.pos.set(0, -2, 0);
  a.bot._wet = (x, z, y) => { const gy = f.G.level.groundHeight(x, z, y + .6); return gy === -Infinity || gy < f.PLAYER.fallDeathY; };
  for (let i = 0; i < 600; i++) f.step([a]);
  assert.deepEqual(Array.from(a.pos.toArray()), [0, -2, 0]);
});

test('legacy Kelpline: seven live bots spread from under the real bridge instead of staying at its centre', async () => {
  const f = await world(LEGACY_KELPLINE_TRENCH);
  const actors = Array.from({ length: 7 }, (_, i) => { const a = f.bot('shooter', 0); a.pos.set((i - 3) * .4, -2, 0); return a; });
  const escaped = new Set();
  for (let i = 0; i < 1800; i++) { f.step(actors); actors.forEach((a, j) => { if (Math.hypot(a.pos.x, a.pos.z) > 7) escaped.add(j); }); }
  assert.equal(escaped.size, 7);
  console.log(JSON.stringify({ scenario: 'legacy Kelpline seven bots / 30 seconds / CPU 60Hz', escaped: escaped.size }));
});

test('combat uses the path for an enemy on another floor; same-floor close combat still closes distance', async () => {
  const f = await world('tidewater'), a = f.bot('roller'), enemy = f.make('shooter');
  enemy.team = 1; a.pos.set(0, 0, 0); enemy.pos.set(0, 4, 1);
  // Isolate the tactical decision: verified path goes east, target is north.
  f.G.physics.los = () => true;
  a.bot._pathTo = () => { a.bot.path = [0]; a.bot.pi = 0; a.bot.repath = 10; };
  a.bot._steer = () => new f.THREE.Vector3(1, 0, 0);
  a.bot._edgeGuard = () => {};
  a.bot.update(1 / 60);
  assert.equal(a.bot.target, enemy);
  assert(a.intent.move.x > .1 && Math.abs(a.intent.move.z) < 1e-8, 'takes the route, rather than charging underneath');
  enemy.pos.y = 0; a.bot.think = 0; a.bot.mvMag = 0;
  a.bot.update(1 / 60);
  assert(a.intent.move.z > .1 && Math.abs(a.intent.move.x) < 1e-8, 'ordinary roller approach remains');
  f.G.physics.los = () => false; a.bot.think = 0; a.bot.mvMag = 0;
  a.bot.update(1 / 60);
  assert(a.intent.move.x > .1 && Math.abs(a.intent.move.z) < 1e-8, 'lost sight returns to routing during target memory');
});

test('failed/empty paint routes and dry refill scans respect their retry timers', async () => {
  const f = await world('tidewater'), a = f.bot(); a.pos.set(0, 0, 0);
  f.G.nav.validIds = [];
  a.bot._perceive = () => {};
  let goals = 0, refills = 0;
  const pick = a.bot._pickPaintGoal.bind(a.bot), refill = a.bot._pickRefill.bind(a.bot);
  a.bot._pickPaintGoal = () => { goals++; pick(); };
  a.bot._pickRefill = () => { refills++; refill(); };
  for (let i = 0; i < 120; i++) a.bot.update(1 / 60);
  assert(goals >= 2 && goals <= 4, `bounded failed-goal scans: ${goals}`);
  a.ink = 0; a.bot.repath = 0;
  for (let i = 0; i < 120; i++) a.bot.update(1 / 60);
  assert(refills >= 1 && refills <= 2, `bounded refill scans: ${refills}`);
  console.log(JSON.stringify({ scenario: 'no available route, 120 ticks each', paintGoalScans: goals, refillScans: refills, formerScansPerMode: 120 }));
});

test('goal shortlist tries a reachable alternative and never repeats the same failed ID in one decision', async () => {
  const f = await world('tidewater'), a = f.bot(); a.pos.set(0, 0, 0);
  const nodes = [{ id: 0, x: 8, y: 0, z: 0, zone: -1 }, { id: 1, x: -8, y: 0, z: 0, zone: -1 }];
  f.G.nav.nodes = nodes; f.G.nav.validIds = [0, 1];
  let i = 0; f.setRandom(() => (++i % 4 < 2 ? .1 : .9));
  const tried = [];
  a.bot._pathTo = pos => { const id = pos.x > 0 ? 0 : 1; tried.push(id); return id === 1; };
  a.bot._pickPaintGoal();
  assert(tried.includes(1), 'reachable alternative selected');
  assert(tried.length <= 2 && new Set(tried).size === tried.length);
  f.rememberBotGoalFailure(a.bot, f.G.nav, 0);
  assert.equal(f.botGoalAllowed(a.bot, f.G.nav, nodes[0]), false);
  a.bot.t += 9;
  assert.equal(f.botGoalAllowed(a.bot, f.G.nav, nodes[0]), true, 'temporary failure expires');
  a.bot.reset(); assert.equal(a.bot._failedGoals, null);
});

test('legacy Kelpline grate bridge is crossed in human form using actual ground/collision', async () => {
  const f = await world(LEGACY_KELPLINE_TRENCH), a = f.bot(); a.pos.set(14, 0, -5);
  assert(a.bot._pathTo(new f.THREE.Vector3(14, 0, 5)));
  a.bot.mode = 'refill'; a.bot.repath = 100; a.ink = 2;
  let crossed = false, touchedGrate = false;
  for (let i = 0; i < 600; i++) {
    f.step([a]);
    if (a.pos.z > -3 && a.pos.z < 3) assert(a.pos.y > -.2, 'does not swim through the bridge');
    if (a.ground.grate) { touchedGrate = true; assert.equal(a.intent.squid, false); }
    if (a.pos.z > 3.2) { crossed = true; break; }
  }
  assert(crossed && touchedGrate, 'walks over the real grate support');
});

test('a sub-hold cancel tap keeps squid next to a grate, but never on the grate itself', async () => {
  const f = await world(LEGACY_KELPLINE_TRENCH), a = f.bot(); a.pos.set(14, 0, -5);
  assert(a.bot._pathTo(new f.THREE.Vector3(14, 0, 5)));
  let near = false;
  for (let i = 0; i < 600 && !near; i++) {
    f.step([a]);
    if (a.ground.grate) break;
    const tryTap = tap => { a.intent.squid = true; a.intent.subCancelTap = tap; a.intent.move.set(0, 0, 1); f.botTravelForm(a.bot); return a.intent.squid; };
    if (a.grounded && !tryTap(false)) {
      near = true;
      assert.equal(tryTap(true), true, 'the cancel tap survives the grate look-ahead');
      assert.equal(a.intent.subCancelTap, false, 'the tap is consumed by this update');
      assert.equal(tryTap(false), false, 'ordinary squid travel still stays human before the grate');
    }
  }
  assert(near, 'the scenario reached the grate look-ahead');
  for (let i = 0; i < 600 && !a.ground.grate; i++) f.step([a]);
  assert(a.ground.grate, 'reached the grate');
  a.intent.squid = true; a.intent.subCancelTap = true; f.botTravelForm(a.bot);
  assert.equal(a.intent.squid, false, 'standing on the grate still drops squid input');
});

for (const hz of [30, 60, 120]) test(`MAP3 Kelpline: actual BotBrain recovers from the grate landing and walks onto the optional grate at ${hz}Hz`, async () => {
  const f = await world('kelpline'), a = f.bot();
  const follow = async (from, to, requireGrate) => {
    a.spawnAt(new f.THREE.Vector3(...from), 0);
    // Establish real floor contact before asking the brain to choose travel form.
    a.update(1 / hz);
    assert(a.bot._pathTo(new f.THREE.Vector3(...to)), 'actual MAP3 route exists');
    a.bot.mode = 'refill'; a.bot.refillUntil = .95; a.bot.repath = 100; a.ink = 2;
    let reached = false, touchedGrate = false;
    for (let i = 0; i < hz * 35; i++) {
      f.step([a], hz);
      assert(a.alive && Number.isFinite(a.pos.y), 'real collision and water rules stay active');
      if (a.ground.grate) {
        touchedGrate = true;
        assert.equal(a.intent.squid, false, 'brain keeps human form over the real MAP3 grate');
        assert(a.pos.y > 3.4, 'human remains on its upper support');
      }
      if (Math.hypot(a.pos.x - to[0], a.pos.z - to[2]) < 1.5 && Math.abs(a.pos.y - to[1]) < .2) {
        reached = true; break;
      }
    }
    assert(reached, `actual BotBrain reaches ${to} from ${from}; stopped at ${a.pos.toArray()}`);
    if (requireGrate) assert(touchedGrate, 'scenario contacted an actual grate, rather than a nearby solid bypass');
  };
  await follow([-26, 0, -25], [-26, 3.6, -16], false);
  await follow([-26, 3.6, -20], [-26, 3.6, -26], true);
});

const wallLayout = paint => ({ bounds: { minX: -5, maxX: 5, minZ: -5, maxZ: 5 }, spawnPads: [[-3, 0, -3], [3, 0, 3]], spawnBarrier: 0, half: [], single: [
  { kind: 'box', min: [-5, -1, -5], max: [5, 0, 5] },
  { kind: 'box', min: [-2, 0, 0], max: [2, 2, 1], paint },
] });
test('dry/enemy/nonpaintable walls reject squid approach; friendly paint permits it and human jump remains', async () => {
  for (const paintable of [true, false]) {
    const f = await world(wallLayout(paintable)), a = f.bot(); a.pos.set(0, 0, -.5);
    f.G.nav.nodes = [{ id: 0, x: 0, y: 2, z: .5, nb: [] }];
    a.bot.path = [0]; a.bot.pi = 0;
    const tryForm = () => { a.intent.squid = true; a.intent.jump = true; a.intent.move.set(0, 0, 1); f.botTravelForm(a.bot); return a.intent.squid; };
    assert.equal(tryForm(), false, 'bare or unpaintable wall');
    assert.equal(a.intent.jump, true, 'ordinary human jump stays available');
    f.G.paint.splat(new f.THREE.Vector3(0, .8, 0), 1.5, 0, { instant: true, seed: .5 });
    assert.equal(tryForm(), paintable, 'live own ink, not a cached ownership flag');
    f.G.paint.splat(new f.THREE.Vector3(0, .8, 0), 1.5, 1, { instant: true, seed: .5 });
    assert.equal(tryForm(), false, 'enemy repaint is observed immediately');
  }
});

test('waypoint recovery cannot skip a wall or change floors; open same-floor recovery is allowed', async () => {
  const f = await world(wallLayout(false)), a = f.bot(); a.pos.set(0, 0, -1);
  a.bot.path = [0, 1]; a.bot.pi = 0;
  f.G.nav.nodes = [{ id: 0, x: 0, y: 0, z: -.5 }, { id: 1, x: 0, y: 0, z: 2 }];
  assert.equal(a.bot._skipWaypointSafe(), false);
  f.G.nav.nodes[1] = { id: 1, x: 3, y: 0, z: -1 };
  assert.equal(a.bot._skipWaypointSafe(), true);
  f.G.nav.nodes[1].y = 2;
  assert.equal(a.bot._skipWaypointSafe(), false);
});

test('guarded transformer rejects partial/repeated inputs and composes with the native owners', () => {
  const raw = fs.readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url), 'utf8');
  assert.equal(adaptBotNavigation('other.js', 'unchanged', replaceOnce), 'unchanged');
  assert.throws(() => adaptBotNavigation('src/game/bots.js', '', replaceOnce), /conflict/);
  const composed = adaptBuildSource('src/game/bots.js', raw);
  assert.match(composed, /nativeOrdinaryJumpInput\(this,G\)/);
  assert.match(composed, /nativePaintGoalIds\(this, G\)/);
  assert.throws(() => adaptBotNavigation('src/game/bots.js', composed, replaceOnce), /conflict/);
});

test('Cargo: a drop cannot cut through a solid stair rail; the open side remains reachable', async () => {
  const f = await world('cargo'), { level, physics, nav } = f.G;
  // LOS is for ink and skips grates. A human following an ordinary drop does not.
  const unfiltered = new f.NavGraph(level, { los: physics.los.bind(physics) });
  let clipped = 0, open = 0;
  for (const src of unfiltered.nodes) for (const e of src.nb) {
    if (e.type !== 'drop') continue;
    const dst = nav.nodes[e.to];
    const a = new f.THREE.Vector3(src.x, src.y + .55, src.z);
    const b = new f.THREE.Vector3(dst.x, src.y + .55, dst.z);
    const hit = physics.segment(a, b);
    const kept = nav.nodes[src.id].nb.some(candidate => candidate.to === dst.id && candidate.type === 'drop');
    if (level.blocks[hit.block]?.tag === 'stair-rail') {
      clipped++;
      assert.equal(kept, false, 'rail blocks a real body even when ink can pass');
      if (Math.abs(src.x) === 24.5 && Math.abs(src.z) === 29.5) {
        const route = nav.path(src.id, dst.id, 0);
        assert.ok(route?.length > 2, 'both spawn approaches can go round the end of the rail');
      }
    } else if (!hit.hit) {
      let clear = true, paddedClear = true;
      for (let i = 0; i <= 20; i++) {
        const t = i / 20;
        const feet = new f.THREE.Vector3(src.x + (dst.x-src.x)*t, src.y, src.z + (dst.z-src.z)*t);
        if (!physics.bodyFits(feet, .38, .35, 1.45, false, 0)) clear = false;
        if (!physics.bodyFits(feet, .43, .30, 1.50, false, 0)) paddedClear = false;
      }
      if (!clear) assert.equal(kept, false, 'off-axis body collision blocks the edge');
      if (paddedClear) { open++; assert.equal(kept, true, 'clearly unobstructed walk-off survives'); }
    }
  }
  assert.equal(clipped, 8);
  assert.ok(open > 0);
});

test('only the same live jump edge can consume a deferred navigation hop', async () => {
  const f = await world('tidewater'), a = f.bot(), b = a.bot, { G } = f;
  const nav = G.nav;
  const low = nav.nodes.find(n => n.nb.some(e => e.type === 'jump' && nav.nodes[e.to].nb.some(o => o.type === 'walk')));
  const high = nav.nodes[low.nb.find(e => e.type === 'jump' && nav.nodes[e.to].nb.some(o => o.type === 'walk')).to];
  const next = high.nb.find(e => e.type === 'walk').to;
  for (const hz of [30, 60, 120]) {
    const step = () => {
      const move = b._steer(1 / hz);
      b._tail(1 / hz, move, 0, 0, 6, true);
    };
    const queue = () => {
      b.reset(); b.path = [low.id, high.id, next]; b.pi = 1;
      a.pos.set(low.x, low.y, low.z); a.grounded = true; a.intent.jump = false;
      b.jumpCd = .2; step();
      assert.equal(b._needJump, true); assert.equal(a.intent.jump, false);
      b.jumpCd = 0;
    };
    queue(); step();
    assert.equal(a.intent.jump, true, 'a still-needed hop survives cooldown');
    assert.equal(b._needJump, false);
    queue(); a.grounded = false; step();
    a.pos.set(high.x, high.y, high.z); a.grounded = true; step();
    assert.ok(b.pi > 1); assert.equal(a.intent.jump, false, 'landing on the upper walk must not hop again');
    queue(); b.path = b.path.slice();
    assert.equal(b._needJump, false, 'a replan cannot inherit a stale request');
    queue(); b.path[0] = next;
    assert.equal(b._needJump, false, 'changing the incoming edge revokes the hop');
    queue(); G.nav = null;
    assert.equal(b._needJump, false);
    G.nav = { nodes: nav.nodes };
    assert.equal(b._needJump, false, 'same IDs on a replacement graph are not the same route');
    G.nav = nav;
    queue(); b.reset(); assert.equal(b._needJump, false);
  }
});

test('a real authored walk onto a grate may request immediate surfacing, but not on a jump', async () => {
  const f = await world('tidewater'), { G, PLAYER, THREE } = f, a = f.bot('splatling');
  const from = G.nav.nodes[4397], to = G.nav.nodes[4455];
  assert.equal(G.nav.edgeType(from.id, to.id), 'walk');
  const ray = n => G.physics.raycast(new THREE.Vector3(n.x, n.y + .1, n.z), new THREE.Vector3(0, -1, 0), .25, new f.Hit());
  const terrain = n => G.level.blocks[ray(n).block];
  assert.equal(Boolean(terrain(from)?.grate), false);
  assert.equal(Boolean(terrain(to)?.grate), true);
  const reset = () => {
    a.spawnAt(new THREE.Vector3(from.x, from.y, from.z), 0);
    a._probeGround();
    assert.equal(a.grounded, true);
    a.form = 'squid';
    a._s3BotForm = { squid: true, t: 0 };
    a.bot.path = [from.id, to.id]; a.bot.pi = 1;
    a.intent.squid = true; a.intent.fire = a.intent.sub = a.intent.special = false;
    a.intent.move.set(to.x - from.x, 0, to.z - from.z);
  };
  reset();
  f.botTravelForm(a.bot);
  assert.equal(a.intent.squid, false, 'actual route probe asks the bot to surface');
  f.stabilizeBotForm(a, 1 / 60);
  assert.equal(a.intent.squid, false, 'a real grate exit is not delayed 0.3 seconds');
  a.intent.squid = true; f.stabilizeBotForm(a, 1 / 60);
  assert.equal(a.intent.squid, false, 'the immediate re-dive stays latched out');

  reset(); a.intent.jump = true;
  f.botTravelForm(a.bot); f.stabilizeBotForm(a, 1 / 60);
  assert.equal(a.intent.jump, true, 'the existing jump owner keeps its input');
  assert.equal(a.intent.squid, true, 'an intentional jump is not a guaranteed walking contact');

  reset(); a.intent.jump = false; a.intent.move.multiplyScalar(-1);
  f.botTravelForm(a.bot); f.stabilizeBotForm(a, 1 / 60);
  assert.equal(a.intent.squid, true, 'a route-adjacent grate cannot force surfacing when moving away');
});
