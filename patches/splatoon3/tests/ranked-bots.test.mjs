import { consumeAstarBudget } from '../runtime/ranked/nav-reachability.mjs';
import { OWNED_RANKED_BLOCKED } from '../runtime/ranked/frame-ownership.mjs';
import { adaptIntegratedBotSource } from '../bot-integration-2099-adapter.mjs';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ClamsRule } from '../runtime/ranked/clams.mjs';
import { RainmakerRule } from '../runtime/ranked/rainmaker.mjs';
import { installRankedBots } from '../runtime/ranked/bots.mjs';
import { createRankedStage } from '../runtime/ranked/stages.mjs';
import { getMap3Stage } from '../../../inkwave-public/src/world/stages/map3-data.js';

class Vec3 {
  constructor(x = 0, y = 0, z = 0) { this.set(x, y, z); }
  set(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { return this.set(v.x, v.y, v.z); }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  length() { return Math.sqrt(this.lengthSq()); }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
}

// ext10-4870005056: HT-8/HT-9 must exercise the production hidden-target
// gate, not a stubbed _trackedTarget. Extract the real _targetHidden /
// _trackedTarget methods from inkwave-public/src/game/bots.js (same
// extraction pattern as bot-ai-hidden-truth.test.mjs) and compose them
// onto the fake brain, so removing the sighting gate in production code
// fails these fixtures.
function extractBotsMethod(src, name) {
  const start = src.indexOf(`  ${name}(`);
  assert.ok(start >= 0, `${name} must exist in bots.js`);
  const braceStart = src.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  assert.fail(`${name} body must be extractable`);
}
let _prodHiddenMethods = null;
function installProductionHiddenGate(brain) {
  if (!_prodHiddenMethods) {
    const botsSrc = adaptIntegratedBotSource('src/game/bots.js', fs.readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../inkwave-public/src/game/bots.js'),
      'utf8',
    ));
    const methods = ['_targetHidden', '_trackedTarget'].map((n) => extractBotsMethod(botsSrc, n)).join(',\n');
    _prodHiddenMethods = new Function('THREE', `return ({${methods}});`)({ Vector3: Vec3 });
  }
  brain._targetHidden = _prodHiddenMethods._targetHidden;
  brain._trackedTarget = _prodHiddenMethods._trackedTarget;
}

class FakeBotBrain {
  constructor(actor) {
    this.a = actor;
    this.path = null; this.pi = 0; this.repath = 0; this.jumpCd = 0;
    this.mvYaw = actor.yaw; this.mvMag = 0; this.noProg = 0;
    this.pathCalls = []; this.tailCalls = [];
    this.routeWorks = true;
  }
  update(dt) {
    this.a.intent.fire = false;
    this.a.intent.sub = true; // ranked actions must suppress native bomb throws
    if (this.nativeInput) Object.assign(this.a.intent, this.nativeInput);
    if (this.nativeMode) this.mode = this.nativeMode;
    this._footPaint = !!this.nativeFootPaint;
    this._tail(dt, this._steer(dt), 0, 0, 6, false);
    return 'native-update';
  }
  _pathTo(target, maxUp) {
    this.pathCalls.push({ target: { x: target.x, y: target.y, z: target.z }, maxUp });
    if (!this.routeWorks) { this.path = null; this.repath = 1; return false; }
    this.path = [0]; this.pi = 0; this.repath = 1; return true;
  }
  _steer() { return new Vec3(0, 0, 0); }
  _tail(dt, move, yaw, pitch, aimDist, wantMove) {
    this.tailCalls.push({ dt, move: { x: move.x, y: move.y, z: move.z }, yaw, pitch, aimDist, wantMove });
    this.a.intent.move.copy(move);
  }
}

for (const hz of [30, 60, 120]) test(`Tower duels keep native fire/release and rider position at ${hz} Hz`, () => {
  for (const fire of [true, false]) {
    const { actor, brain, engine } = setup('tower', 'ride', [0, 1, 0], { pos: new Vec3(0, 1, 0) });
    engine.rule.state = { position: [0, 1, 0] };
    brain.nativeMode = 'fight';
    brain.nativeInput = { fire, jump: true };
    brain.target = { team: 1, alive: true, pos: new Vec3(0, 1, 5) };
    brain.seeTimer = 1;
    brain.mvMag = 1;
    brain._needJump = true;
    brain.update(1 / hz);
    assert.equal(actor.intent.fire, fire, 'charge release must survive the ranked wrapper');
    assert.equal(brain.mode, 'fight');
    assert.equal(actor.intent.jump, false);
    assert.equal(brain.mvMag, 0);
    assert.deepEqual(actor.intent.move, new Vec3());
    assert.equal(brain.pathCalls.length, 0, 'the objective must not replace a visible duel');
  }
});

test('ranked refill preserves the native swim cycle, then resumes objective input', () => {
  const { actor, brain } = setup('tower', 'ride');
  brain.nativeMode = 'refill';
  brain.nativeInput = { fire: false, squid: true };
  brain.update(1 / 60);
  assert.equal(actor.intent.squid, true);
  assert.equal(actor.intent.fire, false);
  assert.equal(brain.pathCalls.length, 0);
  brain.nativeMode = 'paint';
  brain.update(1 / 60);
  assert.equal(brain.pathCalls.length, 1);
});

function setup(mode, action, pos = [4, 0, 0], actorOptions = {}, nav = null, gameOptions = {}) {
  const initialPos = actorOptions.pos instanceof Vec3 ? actorOptions.pos : new Vec3(...(actorOptions.pos || [0, 0, 0]));
  const actor = {
    team: 0, slot: 1, nid: null, alive: true, grounded: true, remote: false,
    superJumpState: false, form: 'human', groundTeam: 0, ink: 100, yaw: 0,
    pos: initialPos, aimPoint: new Vec3(),
    weapon: { weight: 'middle', kind: 'shooter' }, weaponRunner: { charging: false },
    intent: { move: new Vec3(), fire: false, sub: false, jump: false, squid: false, special: false, throw: false },
    ...actorOptions,
  };
  const goal = { pos, action };
  const seen = [];
  const engine = {
    mode,
    frame: { actors: [{ id: '0:1', team: 0, pos: [actor.pos.x, actor.pos.y, actor.pos.z], alive: true, grounded: true, remote: false, weight: 'middle' }], inputs: {} },
    stage: { tower: { halfSize: 1.4 } },
    rule: { botGoal(frameActor, frame) { seen.push({ actor: frameActor, frame }); return goal; } },
  };
  const match = { ranked: engine, playing: () => true };
  class LocalBotBrain extends FakeBotBrain {}
  const G = { match, nav, ...gameOptions };
  installRankedBots({ G, BotBrain: LocalBotBrain });
  return { actor, brain: new LocalBotBrain(actor), engine, goal, seen, match, G };
}

test('ranked bots path to rule-owned paint goals and keep the normal aim/movement tail', () => {
  const { actor, brain, goal, seen } = setup('zones', 'paint', [5, 0, 0]);
  assert.equal(brain.update(1 / 60), 'native-update');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].actor.id, '0:1');
  assert.deepEqual(brain.pathCalls[0].target, { x: 5, y: 0, z: 0 });
  assert.equal(brain.tailCalls.length, 1);
  assert.equal(brain.mode, 'ranked');
  assert.equal(actor.intent.fire, true);
  assert.equal(actor.intent.sub, false);
  assert.ok(brain.tailCalls[0].yaw > 0);
  assert.equal(brain.tailCalls[0].wantMove, false);
  assert.equal(goal.action, 'paint');
});

test('ranked bot keeps a world-space aim point near the origin', () => {
  const { brain, goal } = setup('zones', 'paint', [1, 0, 0]);
  goal.aim = { x: 0, y: 0, z: 1 };

  brain.update(1 / 60);

  assert.ok(brain.tailCalls[0].aimDist < 2,
    'a world point one unit from the actor must not become a sixteen-unit direction ray');
  assert.equal(brain.tailCalls[0].yaw, 0);
});

test('Tower Control bots jump onto the moving deck, then hold position while riding', () => {
  const { actor, brain, engine } = setup('tower', 'ride', [1, 1, 0], { pos: new Vec3(0, 0, 0) });
  brain.update(1 / 60);
  assert.equal(brain.pathCalls[0].maxUp, 4.2);
  assert.equal(actor.intent.jump, true);
  assert.equal(brain.tailCalls.length, 1);

  actor.pos.set(0.9, 0.8, 0);
  engine.frame.actors[0].pos = [actor.pos.x, actor.pos.y, actor.pos.z];
  actor.intent.jump = false;
  brain.update(1 / 60);
  assert.equal(actor.intent.jump, false);
  assert.deepEqual(actor.intent.move, new Vec3(0, 0, 0));
});

test('Rainmaker bots paint the shield, carry and charge toward the goal', () => {
  const shield = setup('rainmaker', 'barrier', [0, 0, -4]);
  shield.brain.update(1 / 60);
  assert.equal(shield.actor.intent.fire, true);
  assert.equal(shield.actor.intent.sub, false);

  const carrier = setup('rainmaker', 'carry', [8, 0, 0], { groundTeam: 1 });
  carrier.brain.update(1 / 60);
  assert.equal(carrier.actor.intent.fire, true);
  assert.equal(carrier.actor.intent.squid, true);
  assert.equal(carrier.brain.mode, 'ranked');
});

test('Rainmaker shield aim extends range while preserving the native smoothed angles', () => {
  const { actor, brain } = setup('rainmaker', 'barrier', [0, 0, -9]);
  const smoothedYaw = 0.37, smoothedPitch = -0.21;
  brain._tail = function (dt, move, yaw, pitch, aimDist, wantMove) {
    this.tailCalls.push({ dt, move: { x: move.x, y: move.y, z: move.z }, yaw, pitch, aimDist, wantMove });
    actor.aimYaw = smoothedYaw;
    actor.aimPitch = smoothedPitch;
    actor.intent.move.copy(move);
  };

  brain.update(1 / 60);

  const distance = brain.tailCalls[0].aimDist;
  const cp = Math.cos(smoothedPitch);
  const expected = new Vec3(
    actor.pos.x + Math.sin(smoothedYaw) * cp * distance,
    actor.pos.y + 1.1 + Math.sin(smoothedPitch) * distance,
    actor.pos.z + Math.cos(smoothedYaw) * cp * distance,
  );
  assert.ok(distance > 6, 'the shield is beyond BotBrain tail’s generic six-unit ray');
  assert.deepEqual(actor.aimPoint, expected, 'the extended aim point follows the tail’s smoothed yaw and pitch');
  assert.ok(Math.abs(Math.hypot(actor.aimPoint.x - actor.pos.x,
    actor.aimPoint.y - actor.pos.y - 1.1, actor.aimPoint.z - actor.pos.z) - distance) < 1e-9,
  'the projected smoothed ray retains the actual shield distance');
});

test('Rainmaker carrier releases the full charge, then starts the next charge cycle', () => {
  const carrier = setup('rainmaker', 'carry', [8, 0, 0]);
  carrier.engine.rule.state = { carrier: '0:1', charge: { seconds: 1 } };
  carrier.brain.update(1 / 60);
  assert.equal(carrier.actor.intent.fire, false, 'the charged input edge releases the dedicated Rainmaker shot');

  carrier.engine.rule.state.charge.seconds = 0;
  carrier.brain.update(1 / 60);
  assert.equal(carrier.actor.intent.fire, true, 'the bot starts charging again after the release frame');
});

test('Clam bots collect and throw on a dedicated edge without triggering bombs', () => {
  const pickup = setup('clams', 'collect', [4, 0, 0]);
  pickup.brain.update(1 / 60);
  assert.equal(pickup.actor.intent.fire, true, 'a collector off its own ink paints the walk');
  assert.equal(pickup.actor.intent.sub, false);
  assert.ok(pickup.brain.pathCalls.length > 0);

  const thrower = setup('clams', 'throw', [4, 0, 0]);
  thrower.brain.update(1 / 60);
  assert.equal(thrower.actor.intent.throw, true);
  assert.equal(thrower.actor.intent.sub, false);
  assert.ok(thrower.brain.tailCalls[0].pitch < 0, 'the bot compensates for the throw loft when aiming at the basket');
  thrower.actor.intent.throw = false;
  thrower.brain.update(1 / 60);
  assert.equal(thrower.actor.intent.throw, false);
  thrower.brain.update(1);
  assert.equal(thrower.actor.intent.throw, true);
  assert.equal(thrower.actor.intent.sub, false);
});

test('Clam bots hold the power throw until the native aim spring reaches the target', () => {
  const { actor, brain } = setup('clams', 'throw', [4, 0, 0]);
  brain.aimYaw = 1.3;
  brain.aimPitch = 0.3;
  brain.update(1 / 60);
  assert.equal(actor.intent.throw, false, 'turning must not release a misaligned clam');
  assert.equal(brain._rankedThrowCd, 0, 'no cooldown before a real throw');
  brain.aimYaw = brain.tailCalls.at(-1).yaw;
  brain.aimPitch = brain.tailCalls.at(-1).pitch;
  brain.update(1 / 60);
  assert.equal(actor.intent.throw, true, 'aligned real aim can throw');
  assert.equal(brain._rankedThrowCd, 0.9);
});

test('Clam carrier keeps moving toward the basket until a throw can reach it', () => {
  const thrower = setup('clams', 'throw', [20, 0, 0]);
  thrower.brain.update(1 / 60);
  assert.equal(thrower.actor.intent.throw, false);
  assert.ok(thrower.brain.pathCalls.length > 0);
});

test('Clam collectors paint the walk off their own ink, keep the far own-ink swim, and stop firing when empty', () => {
  const walk = setup('clams', 'collect', [4, 0, 0]);
  walk.brain.update(1 / 60);
  assert.equal(walk.actor.intent.fire, true);
  assert.equal(walk.actor.intent.squid, false);

  const swim = setup('clams', 'collect', [8, 0, 0], { groundTeam: 1 });
  swim.brain.update(1 / 60);
  assert.equal(swim.actor.intent.fire, false, 'a far swim on its own ink keeps the squid route');
  assert.equal(swim.actor.intent.squid, true);

  const arrival = setup('clams', 'collect', [2, 0, 0], { groundTeam: 1 });
  arrival.brain.update(1 / 60);
  assert.equal(arrival.actor.intent.fire, true, 'the last three metres on own ink are walked and fired');
  assert.equal(arrival.actor.intent.squid, false);

  const empty = setup('clams', 'collect', [4, 0, 0], { ink: 2 });
  empty.brain.update(1 / 60);
  assert.equal(empty.actor.intent.fire, false, 'no ink means no collection fire');
});

test('Clam collectors, carriers and defenders fight a visible enemy within sixteen metres through the native tail', () => {
  for (const action of ['collect', 'carry', 'defend']) {
    const { actor, brain } = setup('clams', action, [6, 0, 0]);
    brain.nativeMode = 'fight';
    brain.nativeInput = { fire: true };
    brain.target = { team: 1, alive: true, pos: new Vec3(0, 0, 8) };
    brain.seeTimer = 1;
    brain.update(1 / 60);
    assert.equal(actor.intent.fire, true, `${action} keeps the native fire from the visible duel`);
    assert.equal(brain.mode, 'fight', `${action} hands control to the native combat tail`);
    assert.equal(brain.pathCalls.length, 0, `${action} must not replace a visible duel with objective steering`);

    brain.target = { team: 1, alive: true, pos: new Vec3(0, 0, 20) };
    brain.update(1 / 60);
    assert.equal(brain.mode, 'ranked', `${action} resumes objective steering beyond sixteen metres`);
  }
});

test('a clam throw keeps its rule-owned aim and release with a visible enemy nearby', () => {
  const { actor, brain } = setup('clams', 'throw', [4, 0, 0]);
  brain.nativeMode = 'fight';
  brain.target = { team: 1, alive: true, pos: new Vec3(0, 0, 8) };
  brain.seeTimer = 1;
  brain.update(1 / 60);
  assert.equal(brain.mode, 'ranked', 'a scoring throw is not hijacked into a duel');
  assert.ok(brain.pathCalls.length > 0);
  assert.equal(actor.intent.throw, true);
});

test('a bot uses a clear short route when a ranked objective has no static nav node', () => {
  const { actor, brain } = setup('tower', 'ride', [2, 1, 0]);
  brain.routeWorks = false;
  brain.update(1 / 60);
  assert.deepEqual(actor.intent.move, new Vec3(1, 0, 0));
  assert.equal(actor.intent.jump, true);
});

test('Clam carriers heading for a distant basket duel a visible enemy instead of walking past it', () => {
  for (const [action, pos, duel] of [['throw', [40, 0, 0], true], ['collect', [6, 0, 0], true], ['throw', [3, 0, 0], false]]) {
    const { actor, brain } = setup('clams', action, pos);
    brain.nativeMode = 'fight';
    brain.nativeInput = { fire: true };
    brain.target = { team: 1, alive: true, pos: new Vec3(0, 0, 6) };
    brain.seeTimer = 1;
    brain.update(1 / 60);
    if (duel) {
      assert.equal(brain.mode, 'fight', action + ' keeps the native duel');
      assert.equal(actor.intent.fire, true);
      assert.equal(brain.pathCalls.length, 0, 'the objective does not replace the duel');
    } else assert.equal(brain.mode, 'ranked', 'a throw already in reach keeps the objective');
  }
});

test('ranked steering keeps the native enemy-ink foot paint instead of walking through enemy ink', () => {
  for (const [mode, action] of [['clams', 'throw'], ['clams', 'collect'], ['zones', 'paint'], ['tower', 'ride']]) {
    const { actor, brain } = setup(mode, action, [40, 0, 0], { groundTeam: 2 });
    brain.nativeFootPaint = true;
    brain.nativeInput = { fire: true };
    brain.update(1 / 60);
    assert.equal(actor.intent.fire, true, mode + '/' + action + ' fires at the enemy ink underfoot');
    assert.equal(actor.intent.squid, false);
    assert.equal(brain.tailCalls.at(-1).pitch, -0.42, 'aimed down at the floor');
  }
  // Without the native decision (e.g. a visible enemy or no ink), objective steering is unchanged.
  const { actor, brain } = setup('clams', 'throw', [40, 0, 0], { groundTeam: 2 });
  brain.nativeInput = { fire: true };
  brain.update(1 / 60);
  assert.equal(actor.intent.fire, false);
});

test('ranked objective fire releases charge weapons at their full-charge point', () => {
  for (const kind of ['splatling', 'charger', 'stringer', 'splatana']) {
    const { actor, brain } = setup('zones', 'paint', [5, 0, 0], { weapon: { weight: 'middle', kind }, weaponRunner: { charging: true, charge: 0.4 } });
    brain.chargeRelease = 0.96;
    brain.update(1 / 60);
    assert.equal(actor.intent.fire, true, kind + ' keeps charging below the release point');
    actor.weaponRunner.charge = 0.97;
    brain.update(1 / 60);
    assert.equal(actor.intent.fire, false, kind + ' releases at full charge');
    actor.weaponRunner = { charging: false, charge: 0, streaming: kind === 'splatling' };
    brain.update(1 / 60);
    assert.equal(actor.intent.fire, kind !== 'splatling', 'a Splatling waits for its stream before the next spin-up');
  }
  const shooter = setup('zones', 'paint', [5, 0, 0], { weaponRunner: { charging: true, charge: 1 } });
  shooter.brain.update(1 / 60);
  assert.equal(shooter.actor.intent.fire, true, 'hold-to-fire weapons keep the held objective fire');
});

test('Phase 4 Layer 4 (Role 8): ranked zones resets refill on death (RK-3) and protects pitch/patrol with G.paint (RK-1/RK-2)', () => {
  // 1. RK-3: death clears stale refill/retreat mode immediately
  const { actor, brain } = setup('zones', 'paint', [0.4, 0, 8.2], {
    pos: [0.4, 0, 8.2],
    weapon: { weight: 'middle', kind: 'shooter', range: 12 },
  });
  actor.alive = false;
  brain.mode = 'refill';
  brain.refillUntil = 0.9;
  brain.retreatT = 2.0;
  brain.update(1 / 60);
  assert.equal(brain.mode, 'paint', 'death must clear refill mode so respawn timer is never counted as refill');
  assert.equal(brain.refillUntil, 0);
  assert.equal(brain.retreatT, 0);

  // 2. RK-1 & RK-2: with G.paint present, standing near zone goal.pos keeps level paint pitch (not -1.10) & patrols
  const paintActor = {
    team: 0, slot: 0, nid: 1, alive: true, grounded: true, remote: false,
    superJumpState: false, form: 'kid', groundTeam: 1, ink: 100, yaw: 0,
    pos: new Vec3(0.4, 0, 8.2), vel: new Vec3(), aimPoint: new Vec3(),
    weapon: { weight: 'middle', kind: 'shooter', range: 12 },
    weaponRunner: { charging: false, cooldown: 0 },
    intent: { move: new Vec3(), fire: false, sub: false, jump: false, squid: false, special: false, throw: false },
  };
  let capturedPitch = NaN;
  let capturedMove = null;
  class ZoneBrain {
    constructor(a) { this.a = a; this.mode = 'paint'; this.t = 1.0; this.path = null; this.pi = 0; this.repath = 0; this.jumpCd = 0; this.sweep = 0; }
    update() { this._tail(1 / 60, new Vec3(), 0, -0.1, 6, false); }
    _steer() { return new Vec3(); }
    _pathTo() { return false; }
    _wet() { return false; }
    _tail(dt, move, yaw, pitch) { capturedPitch = pitch; capturedMove = move; }
  }
  const zoneG = {
    match: {
      mode: 'zones', playing: () => true,
      ranked: {
        mode: 'zones',
        frame: { actors: [{ id: '1', team: 0, slot: 0, pos: [0.4, 0, 8.2], alive: true, grounded: true, remote: false }], inputs: {} },
        rule: { botGoal: () => ({ pos: [0, 0, 8], action: 'paint' }) },
      },
    },
    paint: {
      regionStats(x, _y, z, _r, _t, out) {
        const o = out || {};
        const unpainted = x > 1 && z > 9;
        o.own = unpainted ? 0.05 : 0.95; o.enemy = 0; o.empty = unpainted ? 0.95 : 0.05; o.n = 16;
        return o;
      },
    },
  };
  installRankedBots({ G: zoneG, BotBrain: ZoneBrain, PLAYER: { jumpVel: 8.4, gravity: 25 } });
  const zb = new ZoneBrain(paintActor);
  zb.update(1 / 60);
  assert.ok(Number.isFinite(capturedPitch) && capturedPitch > -0.35, `zones paint pitch must not look straight down into floor (got ${capturedPitch})`);
  assert.equal(zb._turfPaintPitchReady, true);
  assert.equal(zb._turfPaintNeedPaint, true);
  assert.ok(capturedMove && Math.hypot(capturedMove.x, capturedMove.z) > 0.5, 'zone patrol must produce active move toward unpainted quadrant');
});

test('Tower boarding uses actual live collider rather than nearby floor or escort goal', () => {
  const board = setup('tower', 'ride', [1, 0.28, 0]);
  board.engine.rule.state = { position: [1, 0.28, 0] };
  board.match.rankedWorld = { towerBlockId: 9 };
  board.actor.ground = { hit: true, block: 8 };
  board.brain.update(1 / 60);
  assert.equal(board.actor.intent.jump, true, 'nearby floor is not the deck');
  const escort = setup('tower', 'defend', [0.5, 0, 0]);
  escort.engine.rule.state = { position: [8, 1, 0] };
  escort.match.rankedWorld = { towerBlockId: 9 };
  escort.actor.ground = { hit: true, block: 8 };
  escort.brain._steer = () => new Vec3(1, 0, 0);
  escort.brain.update(1 / 60);
  assert.deepEqual(escort.actor.intent.move, new Vec3(1, 0, 0), 'escort goal must not freeze navigation');
});
test('actual grounded Tower riders suppress late jumps and only shoot when a target exists', () => {
  for (const duel of [false, true]) {
    const { actor, brain, engine, match } = setup('tower', 'defend', [1, 1, 0], { pos: new Vec3(1, 1, 0) });
    engine.rule.state = { position: [1, 1, 0] };
    match.rankedWorld = { towerBlockId: 9 };
    actor.ground = { hit: true, block: 9 };
    brain.nativeMode = 'fight';
    brain.nativeInput = { fire: true, jump: true };
    if (duel) {
      brain.target = { team: 1, alive: true, pos: new Vec3(1, 1, 5) };
      brain.seeTimer = 1;
    }
    const tail = brain._tail;
    brain._tail = function (...args) {
      tail.apply(this, args);
      actor.intent.jump = true;
      this._needJump = true;
    };
    brain.update(1 / 60);
    assert.equal(actor.intent.jump, false);
    assert.equal(brain._needJump, false);
    assert.equal(actor.intent.fire, duel);
    assert.deepEqual(actor.intent.move, new Vec3());
  }
});

// HT-8 (m3-r8 H-1): rainmaker carrier aim must come from the last sighting
// while the target is hidden (seeTimer in (0,1]), never from its live
// position/velocity behind cover. Moving only the true position must not
// change the aim.
test('HT-8: rainmaker carrier aim uses last sighting while target hidden', () => {
  const { brain, engine } = setup('rainmaker', 'carry', [8, 0, 0]);
  engine.rule.state = { carrier: '0:1', charge: { seconds: 0 } };
  brain.target = { team: 1, alive: true, form: 'squid', smoothY: 0, pos: new Vec3(40, 0, 0), vel: new Vec3(10, 0, 0) };
  brain.seeTimer = 0.5;
  // Recorded sighting: production gate (_targetHidden) requires hasLastSeen;
  // the ghost comes from lastSeenPos via the real _trackedTarget().
  brain.hasLastSeen = true;
  brain.lastSeenPos = new Vec3(0, 0, 5);
  brain._lastSeenForm = 'kid';
  installProductionHiddenGate(brain);
  brain.update(1 / 60);
  const tail = brain.tailCalls[brain.tailCalls.length - 1];
  assert.ok(Math.abs(tail.yaw) < 0.01, `carrier must aim at last sighting (yaw~0), got ${tail.yaw}`);
  assert.ok(tail.aimDist < 10, `carrier aimDist must use last-sighting distance (~5m), got ${tail.aimDist}`);
});

// HT-9 (m3-r8 H-1): the ranked escort/duel delegation must be decided by the
// last sighting distance while hidden, not by the live enemy position.
// Flipping only the true position must not change the decision.
test('HT-9: ranked duel delegation ignores hidden live enemy position', () => {
  const duelPathCalls = (livePos, ghostPos) => {
    const { brain, engine } = setup('tower', 'ride', [4, 0, 0], { pos: new Vec3(0, 1, 0) });
    engine.rule.state = { position: [4, 0, 0] };
    brain.target = { team: 1, alive: true, pos: livePos };
    brain.seeTimer = 0.5;
    brain.hasLastSeen = true;
    brain.lastSeenPos = ghostPos;
    brain._lastSeenForm = 'kid';
    installProductionHiddenGate(brain);
    brain.update(1 / 60);
    return brain.pathCalls.length;
  };
  // The live position must never change the decision (anti-cheat core).
  const nearLive = duelPathCalls(new Vec3(0, 1, 5), new Vec3(0, 1, 40));
  const farLive = duelPathCalls(new Vec3(0, 1, 40), new Vec3(0, 1, 40));
  assert.equal(nearLive, farLive, 'flipping only the hidden live position must not change the decision');
  assert.ok(nearLive >= 1, 'last sighting far: live near position must not trigger duel delegation');
  // ext10 (CodeRabbit 4871355110, fix 46cf5c0): a strictly hidden target is
  // never treated as a visible duel outside Clam Blitz, so a near last
  // sighting keeps the objective route instead of delegating to the duel.
  // Before that fix this case delegated (pathCalls 0); either way the live
  // position is not read, which the equality above pins.
  const nearGhost = duelPathCalls(new Vec3(0, 1, 40), new Vec3(0, 1, 5));
  assert.equal(nearGhost, duelPathCalls(new Vec3(0, 1, 5), new Vec3(0, 1, 5)),
    'near last sighting: decision independent of the hidden live position');
  assert.ok(nearGhost >= 1, 'strictly hidden near sighting keeps the objective route (no duel takeover)');
});

test('PR #2097 regression: anchor suppressAdvanceDuel preserves native retreat movement when mode === retreat', () => {
  const actor = {
    team: 0, slot: 0, nid: 1, alive: true, grounded: true, remote: false, isBot: true,
    superJumpState: false, form: 'human', groundTeam: 0, ink: 100, yaw: 0,
    pos: new Vec3(0, 0, -10), vel: new Vec3(), aimPoint: new Vec3(),
    weapon: { weight: 'middle', kind: 'charger', rangeMax: 26 }, weaponRunner: { charging: false },
    intent: { move: new Vec3(), fire: false, sub: false, jump: false, squid: false, special: false, throw: false },
  };
  const ally = { ...actor, nid: 2, slot: 1, pos: new Vec3(2, 0, -10), weapon: { weight: 'middle', kind: 'shooter', range: 12 }, intent: { move: new Vec3() } };
  const ally2 = { ...actor, nid: 3, slot: 2, pos: new Vec3(-2, 0, -10), weapon: { weight: 'light', kind: 'dualies', range: 9.5 }, intent: { move: new Vec3() } };
  const ally3 = { ...actor, nid: 4, slot: 3, pos: new Vec3(4, 0, -10), weapon: { weight: 'light', kind: 'roller', range: 6 }, intent: { move: new Vec3() } };
  const enemy = { ...actor, team: 1, nid: 11, slot: 0, pos: new Vec3(0, 0, -2), weapon: { weight: 'middle', kind: 'shooter', range: 12 }, intent: { move: new Vec3() } };
  const nav = {
    nodes: [
      { id: 0, x: 0, y: 0, z: -10, nb: [{ to: 1, cost: 10 }] },
      { id: 1, x: 0, y: 0, z: 0, nb: [{ to: 0, cost: 10 }] },
    ],
    validIds: [0, 1],
    nearest: () => 0,
    path: () => [0, 1],
  };
  const engine = {
    mode: 'zones', elapsed: 0, time: 300, revision: 1,
    stage: { zones: [{ center: [0, 0, 0], size: [8, 8] }] },
    frame: {
      actors: [
        { id: '1', team: 0, slot: 0, pos: [0, 0, -10], alive: true, grounded: true, remote: false, weight: 'middle' },
        { id: '2', team: 0, slot: 1, pos: [2, 0, -10], alive: true, grounded: true, remote: false, weight: 'middle' },
        { id: '3', team: 0, slot: 2, pos: [-2, 0, -10], alive: true, grounded: true, remote: false, weight: 'light' },
        { id: '4', team: 0, slot: 3, pos: [4, 0, -10], alive: true, grounded: true, remote: false, weight: 'light' },
        { id: '11', team: 1, slot: 0, pos: [0, 0, -2], alive: true, grounded: true, remote: false, weight: 'middle' },
      ],
      inputs: {},
    },
    rule: { state: { controllingTeam: 0, zones: [{ team: 0 }] }, botGoal: () => ({ pos: [0, 0, 0], action: 'defend' }) },
  };
  const match = { ranked: engine, playing: () => true };
  const G = { match, actors: [actor, ally, ally2, ally3, enemy], nav, time: 1 };
  class LocalBotBrain extends FakeBotBrain {}
  installRankedBots({ G, BotBrain: LocalBotBrain });
  const brain = new LocalBotBrain(actor);
  brain._steer = () => new Vec3(0, 0, -1);
  brain.target = enemy;
  brain.seeTimer = 1;
  // Control: in 'fight' mode, anchor suppressAdvanceDuel zeroes forward/strafe move
  brain.nativeMode = 'fight';
  brain.update(1 / 60);
  assert.equal(brain.mode, 'fight');
  assert.equal(actor.intent.move.lengthSq(), 0, 'anchor fight duel should suppress movement');
  // In 'retreat' mode, anchor suppressAdvanceDuel must preserve native retreat movement
  brain.nativeMode = 'retreat';
  brain.update(1 / 60);
  assert.equal(brain.mode, 'retreat');
  assert.ok(actor.intent.move.lengthSq() > 0.5, 'native retreat movement must not be zeroed by suppressAdvanceDuel');
});

test('PR #2097 regression: solo bot preserves rule-owned Clams pass goal without team-tactics revalidation override', () => {
  const { actor, brain, engine } = setup('clams', 'throw', [0, 1.2, 6], { pos: new Vec3(0, 0, 0) });
  engine.rule.state = {
    baskets: [{ barrierOpen: false, goal: [0, 0, 18] }, { barrierOpen: false, goal: [0, 0, -18] }],
    inventories: { '0:1': { team: 0, small: 2, power: false } },
  };
  engine.rule.botGoal = () => ({ pos: [0, 1.2, 6], action: 'throw', pass: true, targetId: '2' });
  brain.yaw = 0;
  brain.pitch = 0;
  brain.update(1 / 60);
  // Solo bot (teamPlan === null) must not run team-tactics revalidateClamPassGoal (which would cancel pass when targetId is absent from G.actors).
  assert.equal(actor.intent.throw, true, 'solo bot rule-owned pass throw must execute without team-tactics revalidation override');
});

test('PR #2097 regression: steerRanked clamps Zones regionStats probes and leash inside actual zone bounds', () => {
  const actor = {
    team: 0, slot: 1, nid: null, alive: true, grounded: true, remote: false,
    superJumpState: false, form: 'human', groundTeam: 0, ink: 100, yaw: 0,
    pos: new Vec3(1.5, 0, -13.5), aimPoint: new Vec3(),
    weapon: { weight: 'middle', kind: 'shooter' }, weaponRunner: { charging: false },
    intent: { move: new Vec3(), fire: false, sub: false, jump: false, squid: false, special: false, throw: false },
  };
  const probed = [];
  const engine = {
    mode: 'zones',
    frame: { actors: [{ id: '0:1', team: 0, pos: [1.5, 0, -13.5], alive: true, grounded: true, remote: false, weight: 'middle' }], inputs: {} },
    stage: { zones: [{ center: [0, 0, -15], size: [6, 6] }] },
    rule: {
      botGoal: () => ({
        pos: [1.5, 0, -13.5],
        action: 'paint',
        zoneCenter: [0, 0, -15],
        zoneSize: [6, 6],
      }),
    },
  };
  const match = { ranked: engine, playing: () => true };
  const G = {
    match,
    paint: {
      sample: () => 0,
      regionStats(x, _y, z, r, _team, out) {
        probed.push({ x, z, r });
        out.own = 0.2; out.enemy = 0.3; out.empty = 0.5; out.n = 10;
        return out;
      },
    },
  };
  class LocalBotBrain extends FakeBotBrain {}
  installRankedBots({ G, BotBrain: LocalBotBrain });
  const brain = new LocalBotBrain(actor);
  brain.t = 1;
  brain.update(1 / 60);
  assert.ok(probed.length >= 4);
  for (let i = 0; i < 4; i++) {
    assert.ok(probed[i].x >= -3 && probed[i].x <= 3, `probe x=${probed[i].x} must stay inside zone [-3, 3]`);
    assert.ok(probed[i].z >= -18 && probed[i].z <= -12, `probe z=${probed[i].z} must stay inside zone [-18, -12]`);
  }
});

test('PR #2097 regression: Zones resolveZoneScanBounds handles all 5 real stages (goal zoneSize & stage.zones fallback) with rectangular bounds', () => {
  const stageIds = ['halyard', 'cargo', 'scorch', 'tidewater', 'kelpline'];
  const map3Ids = new Set(['tidewater', 'kelpline']);
  for (const id of stageIds) {
    const layout = map3Ids.has(id) ? { id, map3: getMap3Stage(id) } : { id };
    const stage = createRankedStage({ level: { layout, groundHeight: () => 0, blocks: [{ center: { clone: () => ({}) } }] } }, 'zones');
    assert.ok(Array.isArray(stage.zones) && stage.zones.length >= 1, `${id} should have zones`);
    for (const zone of stage.zones) {
      assert.equal(zone.size.length, 2, `${id} zone.size must be 2-element [width, depth]`);
      const [cx, cy, cz] = zone.center;
      const [width, depth] = zone.size;
      const halfX = width / 2;
      const halfZ = depth / 2;
      for (const withGoalMeta of [true, false]) {
        const probed = [];
        const actor = {
          team: 0, slot: 1, nid: null, alive: true, grounded: true, remote: false,
          superJumpState: false, form: 'human', groundTeam: 0, ink: 100, yaw: 0,
          pos: new Vec3(cx + 0.4, cy, cz + 0.4), aimPoint: new Vec3(),
          weapon: { weight: 'middle', kind: 'shooter' }, weaponRunner: { charging: false },
          intent: { move: new Vec3(), fire: false, sub: false, jump: false, squid: false, special: false, throw: false },
        };
        const engine = {
          mode: 'zones',
          stage,
          frame: { actors: [{ id: '0:1', team: 0, pos: [cx + 0.4, cy, cz + 0.4], alive: true, grounded: true, remote: false, weight: 'middle' }], inputs: {} },
          rule: {
            botGoal: () => withGoalMeta
              ? { pos: [cx, cy, cz], action: 'paint', zoneCenter: zone.center, zoneSize: zone.size }
              : { pos: [cx, cy, cz], action: 'paint' },
          },
        };
        const match = { ranked: engine, playing: () => true };
        const G = {
          match,
          paint: {
            sample: () => 0,
            regionStats(x, _y, z, r, _team, out) {
              probed.push({ x, z, r });
              // Ring 0 probes (first 4) report already painted so Ring 1 (next 4) is exercised too.
              const isRing0 = probed.length <= 4;
              out.own = isRing0 ? 0.95 : 0.1;
              out.enemy = isRing0 ? 0.0 : 0.5;
              out.empty = isRing0 ? 0.05 : 0.4;
              out.n = 10;
              return out;
            },
          },
        };
        class LocalBotBrain extends FakeBotBrain {}
        installRankedBots({ G, BotBrain: LocalBotBrain });
        const brain = new LocalBotBrain(actor);
        brain.t = 1;
        brain.update(1 / 60);
        assert.ok(probed.length >= 8, `${id} (meta=${withGoalMeta}) should probe Ring 0 + Ring 1`);
        const zoneProbes = probed.slice(0, 8);
        for (const pt of zoneProbes) {
          assert.ok(pt.x >= cx - halfX - 1e-6 && pt.x <= cx + halfX + 1e-6, `${id} probe x=${pt.x} out of [${cx - halfX}, ${cx + halfX}]`);
          assert.ok(pt.z >= cz - halfZ - 1e-6 && pt.z <= cz + halfZ + 1e-6, `${id} probe z=${pt.z} out of [${cz - halfZ}, ${cz + halfZ}]`);
        }
        // For non-square zones (scorch [6, 7], kelpline [6, 8]), verify Z span exceeds X span on Ring 1 probes
        // (proving size[1] is used rather than size[2] fallback 3.5).
        if (Math.abs(halfZ - halfX) >= 0.4) {
          const maxDx = Math.max(...zoneProbes.map(pt => Math.abs(pt.x - cx)));
          const maxDz = Math.max(...zoneProbes.map(pt => Math.abs(pt.z - cz)));
          assert.ok(maxDz > maxDx + 0.1, `${id} non-square [${width},${depth}] should probe deeper along Z (${maxDz.toFixed(2)}) than X (${maxDx.toFixed(2)})`);
        }
        // Verify rectangular leash overrides outward (+Z) cached zone vector when outside the +Z edge
        actor.pos.set(cx, cy, cz + halfZ + 1.5);
        engine.frame.actors[0].pos = [cx, cy, cz + halfZ + 1.5];
        brain._rankedZoneMoveX = 0;
        brain._rankedZoneMoveZ = 1;
        brain.t = 1.1; // within 0.25s scan cache so +Z vector would persist if leash did not fire
        brain.update(1 / 60);
        assert.ok(actor.intent.move.z < -0.5, `${id} (meta=${withGoalMeta}) actor outside +Z edge must override +Z vector and leash back toward zone center (got z=${actor.intent.move.z})`);
      }
    }
  }
});

test('PR #2097 regression: rankedUpdate clears stale role telemetry on living-actor early returns', () => {
  const { actor, brain, match, engine } = setup('zones', 'paint', [0, 0, 0], { pos: new Vec3(0, 0, -4) });
  // Seed role telemetry as if team tactics previously ran
  brain._rankedRole = 'OBJECTIVE_PRIMARY';
  brain._rankedFocusMode = 'zone_paint';
  brain._rankedRoleSwitchReason = 'initial';

  // 1. match.playing() === false
  match.playing = () => false;
  brain.update(1 / 60);
  assert.equal(brain._rankedRole, undefined);
  assert.equal(brain._rankedFocusMode, undefined);
  assert.equal(brain._rankedRoleSwitchReason, undefined);

  // 2. Non-ranked mode
  match.playing = () => true;
  brain._rankedRole = 'ANCHOR_DEFEND';
  brain._rankedFocusMode = 'hold';
  brain._rankedRoleSwitchReason = 'anchor';
  engine.mode = 'turf';
  brain.update(1 / 60);
  assert.equal(brain._rankedRole, undefined);
  assert.equal(brain._rankedFocusMode, undefined);
  assert.equal(brain._rankedRoleSwitchReason, undefined);

  // 3. Super-jumping actor
  engine.mode = 'zones';
  brain._rankedRole = 'FLANK_INTERCEPT';
  brain._rankedFocusMode = 'flank';
  brain._rankedRoleSwitchReason = 'flank';
  actor.superJumpState = true;
  brain.update(1 / 60);
  assert.equal(brain._rankedRole, undefined);
  assert.equal(brain._rankedFocusMode, undefined);
  assert.equal(brain._rankedRoleSwitchReason, undefined);
});

// ext10 (CodeRabbit 4871355058): a mutable custom nav graph must not reuse a
// stale nonNegative cache entry after an edge cost changes in place. Only
// published official NavGraphs (grid cells/step present) may use the cache.
test('ext10 5058: getNavCostProps rescans mutable custom graphs but caches published ones', () => {
  const src = readFileSync(new URL('../runtime/ranked/bots.mjs', import.meta.url), 'utf8');
  const start = src.indexOf('const _navCostPropsCache');
  const end = src.indexOf('const _rankedZoneBoundsScratch');
  assert.ok(start >= 0 && end > start, 'cost-props segment must be locatable');
  const getNavCostProps = new Function(src.slice(start, end) + '\nreturn getNavCostProps;')();
  const mkNodes = () => Array.from({ length: 64 }, (_, i) => ({ x: i, y: 0, z: 0, nb: [{ to: (i + 1) % 64, cost: 1 }] }));
  const custom = { nodes: mkNodes() };
  assert.equal(getNavCostProps(custom).nonNegative, true);
  custom.nodes[0].nb[0].cost = -20;
  assert.equal(getNavCostProps(custom).nonNegative, false, 'mutated edge cost must be re-read, not served from cache');
  const published = { nodes: mkNodes(), cells: [[]], step: 1, x0: 0, z0: 0, nx: 1, nz: 1 };
  const first = getNavCostProps(published);
  assert.equal(getNavCostProps(published), first, 'published immutable graph keeps the cached fast path');
});

// ext10 (4869779096 + 4869992721): throw reachability must be judged on the
// FINAL goal (after team-tactics resolution) with the steering frame. A
// reachable final-goal throw must not lose its tick to the native refill
// replay, even when the native update left the brain in refill mode.
test('ext10 2721: reachable final-goal clam throw beats native refill replay', () => {
  const { actor, brain } = setup('clams', 'throw', [4, 0, 0]);
  brain.nativeMode = 'refill';
  brain.update(1 / 60);
  assert.equal(brain.mode, 'ranked', 'objective steering owns a reachable throw tick');
  assert.equal(actor.intent.throw, true, 'the reachable throw is emitted, not suppressed by refill');
});

// ext10 (4871355097): wallClimbSuppressed must use the same frame-aware pass
// reachability as the throw gate/emission. An obstructed pass (lob chord
// blocked) must not suppress a wall climb for a throw that will never fire;
// a clear reachable pass still suppresses climbing.
test('ext10 5097: obstructed pass does not suppress wall climb', () => {
  const src = readFileSync(new URL('../runtime/ranked/bots.mjs', import.meta.url), 'utf8');
  const start = src.indexOf('const _rankedAheadScratch');
  const end = src.indexOf('// ext7b');
  assert.ok(start >= 0 && end > start, 'planning segment must be locatable');
  const { wallClimbSuppressed } = new Function('firstThreeFinite', 'OWNED_RANKED_BLOCKED',
    src.slice(start, end) + '\nreturn { wallClimbSuppressed };')((...a) => a.find(Number.isFinite), true);
  const actor = { pos: { x: 0, y: 0, z: 0 }, team: 0, slot: 1 };
  const engine = { mode: 'clams', rule: { state: { inventories: { '0:1': { power: false } } } } };
  const goal = { action: 'throw', pass: true, pos: { x: 4, y: 0, z: 0 } };
  assert.equal(wallClimbSuppressed(actor, goal, engine, null, null, { blocked: () => true }), false,
    'obstructed pass arc must not cancel a climb');
  assert.equal(wallClimbSuppressed(actor, goal, engine, null, null, { blocked: () => false }), true,
    'clear reachable pass still takes priority over climbing');
});

// ext10 (4871355110, anti-cheat related): a remembered sighting (seeTimer<=1
// with a last-seen record, i.e. strictly hidden per the perception snapshot)
// must not seize the tick as a visible duel via the _trackedTarget() ghost.
// Objective steering resumes; brains without a last-seen record (mocks/HT-9
// shape) are not strictly hidden and keep duel delegation.
test('ext10 5110: remembered sighting does not take over as a visible duel', () => {
  const { brain } = setup('zones', 'paint', [5, 0, 0]);
  brain.target = { team: 1, alive: true, pos: new Vec3(0, 0, 5) };
  brain.seeTimer = 0.6;
  brain.hasLastSeen = true;
  brain.lastSeenPos = new Vec3(0, 0, 5);
  brain.mode = 'fight';
  brain.update(1 / 60);
  assert.ok(brain.pathCalls.length > 0, 'objective steering must resume for a remembered sighting');
  assert.equal(brain.mode, 'ranked');

  const seen = setup('zones', 'paint', [5, 0, 0]);
  seen.brain.target = { team: 1, alive: true, pos: new Vec3(0, 0, 5) };
  seen.brain.seeTimer = 1.2;
  seen.brain.hasLastSeen = true;
  seen.brain.lastSeenPos = new Vec3(0, 0, 5);
  seen.brain.update(1 / 60);
  assert.equal(seen.brain.pathCalls.length, 0, 'a current sighting still delegates the duel');
});

// ext10 (4871355069): with reachability disabled, a finished one-node Tower
// approach path must still respect the retry timer instead of rerunning
// towerApproachPath on every update. A changed Tower target searches now.
test('ext10 5069: finished tower path keeps retry gate without reachability', () => {
  const { brain, engine, match } = setup('tower', 'ride', [1, 1, 0], { pos: new Vec3(0, 0, 0) });
  match.opts = { navTacticsAblation: { reachability: false } };
  brain.update(1 / 60);
  const callsAfterInstall = brain.pathCalls.length;
  assert.ok(callsAfterInstall > 0, 'first approach search installs a path');
  brain.pi = brain.path.length; // one-node path finished on the same tick
  brain.update(1 / 60);
  assert.equal(brain.pathCalls.length, callsAfterInstall, 'unchanged finished path must not research immediately');
  engine.rule.botGoal = () => ({ pos: [3, 1, 0], action: 'ride' });
  brain.update(1 / 60);
  assert.ok(brain.pathCalls.length > callsAfterInstall, 'changed tower target searches immediately');
});

// ext10 (4871355079): when Rainmaker barrier/carry steering installs a plain
// shortest path via _pathTo, stale alternate-route metadata from a previous
// defender route must be cleared (1.2 s repath interval + harness counting).
test('ext10 5079: shortest-path install clears stale _rankedAltRoute', () => {
  const { brain } = setup('rainmaker', 'carry', [8, 0, 0]);
  brain._rankedAltRoute = true;
  brain.update(1 / 60);
  assert.equal(brain._rankedAltRoute, false, 'shortest install commits shortest-route metadata');
  assert.equal(brain.repath, 0.7, 'repath uses the shortest-route interval, not the 1.2 s alternate interval');
});

// ext10 (4871355086): a same-goal route refresh that keeps the active
// waypoint must preserve noProg/bestD so the native 1.5 s waypoint-skip and
// 2.4 s stuck-replan thresholds stay reachable; a different waypoint resets.
test('ext10 5086: same-waypoint refresh preserves stall progress', () => {
  const { brain } = setup('zones', 'paint', [5, 0, 0]);
  let nextPath = [0, 1];
  brain._pathTo = function () {
    this.path = nextPath; this.pi = 1; this.bestD = Infinity; this.noProg = 0;
    this.pathCalls.push({ target: null, maxUp: 0 });
    return true;
  };
  brain.update(1 / 60);
  brain.noProg = 1.8; brain.bestD = 3.5; brain.repath = 0;
  nextPath = [0, 1];
  brain.update(1 / 60);
  assert.equal(brain.noProg, 1.8, 'same goal + same waypoint keeps noProg');
  assert.equal(brain.bestD, 3.5, 'same goal + same waypoint keeps bestD');
  brain.repath = 0;
  nextPath = [0, 2];
  brain.update(1 / 60);
  assert.equal(brain.noProg, 0, 'a different waypoint resets noProg');
  assert.equal(brain.bestD, Infinity, 'a different waypoint resets bestD');
});

// ext10 (4869992711): when the urgent barrier search finds no firing
// position and none of the 8 retreat candidates is reachable, the failure
// is throttled (retry after a short deadline or start-node change) instead
// of rescanning the graph and retrying every A* on the next tick.
test('ext10 2711: failed urgent barrier search is throttled', () => {
  let pathCalls = 0;
  const nodes = Array.from({ length: 12 }, (_, i) => {
    const t = (i / 12) * Math.PI * 2;
    return { id: i, x: Math.cos(t) * 10, y: 0, z: Math.sin(t) * 10, nb: [] };
  });
  const nav = {
    nodes, validIds: nodes.map((n) => n.id),
    nearest: () => 0,
    path: () => { pathCalls++; return null; },
  };
  const { brain, engine } = setup('rainmaker', 'barrier', [0, 0, 0], { pos: new Vec3(0, 0, 0), vel: { x: 0, y: 0, z: 0 } }, nav);
  engine.rule.state = { barrier: { team: 1, health: 100 } };
  brain.update(1 / 60);
  const afterFirst = pathCalls;
  assert.ok(afterFirst > 0, 'first tick really searches');
  brain.update(1 / 60);
  assert.equal(pathCalls, afterFirst, 'failed search must not repeat on the next tick');
  for (let i = 0; i < 40; i++) brain.update(1 / 60);
  assert.ok(pathCalls > afterFirst, 'search retries after the throttle deadline');
});

// ext10 5110 follow-up: clam combat keeps the remembered-sighting duel grace.
// Kelpline Clam Blitz regressed when the hidden gate applied to clamCombat
// (carrier never launches the Power Clam through brief occlusions); zones
// objective steering is the case the reviewer actually flagged.
test('ext10 5110b: clam combat keeps ghost-duel grace while hidden', () => {
  const { brain } = setup('clams', 'collect', [5, 0, 0]);
  brain.target = { team: 1, alive: true, pos: new Vec3(0, 0, 5) };
  brain.seeTimer = 0.6;
  brain.hasLastSeen = true;
  brain.lastSeenPos = new Vec3(0, 0, 5);
  brain.mode = 'fight';
  brain.update(1 / 60);
  assert.equal(brain.pathCalls.length, 0, 'clam duel delegation survives a brief occlusion');
});

test('ext10-4869779114: resolved teamPlan is forwarded through steerRanked into routeOpts', () => {
  // nav-routes selectRankedRoute() reads only opts.teamPlan (role/focusMode);
  // ranked-bots must forward the plan resolved by resolveRankedTeamGoal()
  // through steerRanked() into routeOpts. The behavioral effect of a
  // forwarded focusMode plan (urgency 0.90 -> shortest route) is pinned by
  // ranked-nav-routes.test.mjs test 2; this contract pins the wiring.
  const src = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '../runtime/ranked/bots.mjs'),
    'utf8',
  );
  const steerStart = src.indexOf('function steerRanked(');
  assert.ok(steerStart >= 0, 'steerRanked must exist');
  const steerHeader = src.slice(steerStart, src.indexOf(') {', steerStart));
  assert.match(steerHeader, /teamPlan/, 'steerRanked must accept the resolved teamPlan');

  const routeOptsStart = src.indexOf('const routeOpts', steerStart);
  assert.ok(routeOptsStart >= 0, 'routeOpts must exist inside steerRanked');
  const routeOptsBlock = src.slice(routeOptsStart, src.indexOf('} : null;', routeOptsStart));
  assert.match(routeOptsBlock, /teamPlan:\s*teamPlan\s*\|\|\s*null/,
    'routeOpts must carry teamPlan (null keeps the count-based fallback)');

  assert.match(src, /steerRanked\(this, dt, goal, engine, frame, G, api\.PLAYER, api\.nativeTower, teamPlan, savedStringerPaint\)/,
    'the ranked wrapper must pass its resolved teamPlan to steerRanked');
});

test('2102: native refill replay expires a rejected Ink Vac segment', () => {
  const { brain } = setup('zones', 'paint');
  brain.nativeMode = 'refill';
  brain._nvBlocked = { ttl: 2.5, to: 1, from: 0, x: 0, z: 0 };
  for (let i = 0; i < 60; i++) brain.update(1 / 60);
  assert.ok(brain._nvBlocked && brain._nvBlocked.ttl > 1.4);
  for (let i = 0; i < 100; i++) brain.update(1 / 60);
  assert.equal(brain._nvBlocked, null);
  assert.equal(brain.pathCalls.length, 0);
});

test('2102: native refill continues during a reachable clam throw cooldown', () => {
  const { actor, brain } = setup('clams', 'throw', [4, 0, 0]);
  brain.nativeMode = 'refill';
  brain.nativeInput = { fire: false, squid: true, throw: false };
  brain._rankedThrowCd = 0.25;
  brain.update(1 / 60);
  assert.equal(brain.mode, 'refill');
  assert.equal(actor.intent.throw, false);
  assert.equal(actor.intent.squid, true);
  assert.ok(brain._rankedThrowCd < 0.25);
  for (let i = 0; i < 20 && !actor.intent.throw; i++) brain.update(1 / 60);
  assert.equal(actor.intent.throw, true);
  assert.equal(brain.mode, 'ranked');
});

test('2102: a plain route replaces stale climb and hold metadata without dropping the new path', () => {
  const { brain } = setup('rainmaker', 'carry', [8, 0, 0]);
  brain._rankedAltRoute = true;
  brain._rankedRouteKind = 'climb';
  brain._rankedRouteHoldUntil = 10;
  brain._rankedRouteGoalPos = { x: 1, y: 3, z: 0 };
  brain._rankedClimbLeg = { upperIndex: 1 };
  brain._rankedWallClimb = { phase: 'APPROACH_STANCE' };
  brain.update(1 / 60);
  assert.deepEqual(brain.path, [0]);
  assert.equal(brain._rankedClimbLeg, null);
  assert.equal(brain._rankedWallClimb, null);
  assert.equal(brain._rankedRouteHoldUntil, 0);
  assert.equal(brain._rankedRouteGoalPos, null);
});

test('2102: an advanced native waypoint never inherits the previous waypoint stall timer', () => {
  const { brain } = setup('zones', 'paint', [5, 0, 0]);
  let nextPath = [0, 1, 2];
  brain._pathTo = function () {
    this.path = nextPath; this.pi = 1; this.bestD = Infinity; this.noProg = 0; return true;
  };
  brain.update(1 / 60);
  brain.noProg = 1.8; brain.bestD = 3.5; brain.repath = 0;
  // Only the speculative native steering advances to waypoint 2.
  let first = true;
  brain._steer = function () {
    if (first) { first = false; this.pi = 2; this.noProg = 0; this.bestD = Infinity; }
    return new Vec3();
  };
  nextPath = [0, 2];
  brain.update(1 / 60);
  assert.equal(brain.path[brain.pi], 2);
  assert.equal(brain.noProg, 0);
  assert.equal(brain.bestD, Infinity);
});

test('2102: a budget-denied urgent retreat resumes at the fifth candidate', () => {
  const nodes = Array.from({ length: 8 }, (_, i) => ({ id: i, x: 11 + i, y: 0, z: 0, nb: [] }));
  const calls = [];
  const nav = { nodes, validIds: nodes.map(n => n.id), nearest: () => 0,
    path(_start, end) { calls.push(end); return end === 4 ? [0, 4] : null; } };
  const { brain, engine, G } = setup('rainmaker', 'barrier', [0, 0, 0],
    { pos: new Vec3(0, 0, 0), vel: { x: 0, y: 0, z: 0 } }, nav, { time: 0 });
  engine.rule.state = { barrier: { team: 1, health: 100 } };
  brain.update(1 / 60);
  assert.deepEqual(calls.slice(0, 4), [0, 1, 2, 3]);
  assert.equal(brain._rankedBarrierRetreat, null);
  G.time += 1 / 60;
  brain.update(1 / 60);
  assert.equal(brain._rankedBarrierRetreat?.x, 15);
  assert.equal(brain._rankedBarrierRetreatSearch, null);
});

for (const hz of [30, 60, 120]) test(`Clam throws use the solved type-specific arc, not a fixed transit radius at ${hz} Hz`, () => {
  for (const [power, distance, reachable] of [
    [true, 14, true], [true, 14.01, false], [true, 17.5, false],
    [false, 17.5, true], [false, 18, true], [false, 18.01, false], [false, 18.5, false],
  ]) {
    const { actor, brain, engine } = setup('clams', 'throw', [distance, 0, 0]);
    engine.rule.state = { inventories: { '0:1': { power } } };
    brain._steer = () => new Vec3(1, 0, 0);
    brain.update(1 / hz);
    const label = `${power ? 'power' : 'small'} at ${distance} m`;
    assert.equal(actor.intent.throw, reachable, label);
    assert.equal(actor.intent.fire, !reachable, label);
    assert.equal(actor.intent.squid, false, label);
    assert.ok(actor.intent.move.x > 0, label);
  }
});

for (const hz of [30, 60, 120]) {
  test(`Rainmaker carrier swims a clear lane but finishes a committed shot at ${hz} Hz`, () => {
    const { brain, actor, engine, G } = setup('rainmaker', 'carry', [8, 0, 0], { groundTeam: 1 });
    const shots = [];
    engine.event = (kind, data) => { if (kind === 'rainmaker-shot') shots.push(data); };
    const rule = new RainmakerRule(engine, { rainmaker: {
      center: [0, 0, 0], goals: [[8, 0, 0], [-8, 0, 0]],
      checkpoints: [[[5, 0, 0]], [[-5, 0, 0]]],
    } });
    const row = engine.frame.actors[0];
    engine.rule = rule;
    rule.state.carrier = row.id;
    rule.state.carrierTeam = row.team;
    rule.state.barrier.active = false;
    brain._steer = () => new Vec3(1, 0, 0);
    const tick = () => {
      brain.update(1 / hz);
      const { fire, squid } = actor.intent;
      assert.ok(!(fire && squid));
      row.swimming = squid;
      rule._updateShot(1 / hz, row, { fire });
      return [fire, squid];
    };
    for (let i = 0; i < hz; i++) assert.deepEqual(tick(), [false, true]);
    assert.equal(rule.state.charge.firing, false);
    assert.equal(shots.length, 0);
    brain.target = { team: 1, alive: true, pos: new Vec3(5, 0, 0) };
    brain.seeTimer = 1.2;
    assert.deepEqual(tick(), [true, false]);
    brain.target = null;
    for (let i = 0; i < 2 * hz && rule.state.charge.seconds < 1; i++) {
      assert.deepEqual(tick(), [true, false], 'windup and active charge survive losing sight');
    }
    assert.deepEqual(tick(), [false, false], 'release cannot be cancelled by diving');
    for (let i = 0; i < hz; i++) assert.deepEqual(tick(), [false, true]);
    assert.deepEqual(shots.map(s => s.charge), [1]);
    G.paint = { regionStats: () => ({ own: 0, enemy: 0, empty: 1, n: 12 }) };
    assert.deepEqual(tick(), [true, false], 'paint the dry path ahead');
  });

  test(`Rainmaker shield evacuation swims out, rather than shooting back at ${hz} Hz`, () => {
    for (const own of [true, false]) {
      const { actor, brain, engine, G, goal } = setup('rainmaker', 'defend', [0, 0, -9], {
        pos: new Vec3(0, 0, -5), groundTeam: own ? 1 : 0, vel: new Vec3(),
      });
      goal.aim = [0, 0, 0];
      goal._tacticalEvacuate = true;
      engine.rule.state = { barrier: { active: true, team: 1, health: 200 } };
      brain._steer = () => new Vec3(0, 0, -1);
      G.paint = { regionStats: () => ({ own: +own, enemy: 0, empty: +!own, n: 12 }) };
      brain.update(1 / hz);
      assert.equal(actor.intent.squid, own);
      assert.equal(actor.intent.fire, !own);
      assert.ok(Math.cos(brain.tailCalls.at(-1).yaw) < -0.7, 'aim down the escape path');
      assert.ok(actor.intent.move.z < 0);
    }
  });
}

import { resolveRankedTeamGoal } from '../runtime/ranked/team-tactics.mjs';
function zoneWatch(hz, team, hazard = '') {
  const nodes = [];
  const nearest = p => Math.round(p.x) + 20 + 41 * (Math.round(p.z) + 20);
  for (let z = -20; z <= 20; z++) for (let x = -20; x <= 20; x++) {
    const id = nodes.length;
    const nb = [];
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      if (Math.abs(x+dx) > 20 || Math.abs(z+dz) > 20) continue;
      if (hazard === 'x-wall' && dx && Math.abs(z) < 4) continue;
      if (hazard === 'one-way' && (dx > 0 || dz > 0)) continue;
      nb.push({ to: id+dx+dz*41, cost: 1, type: hazard === 'drop' ? 'drop' : 'walk' });
    }
    const y = hazard === 'lip' && ((x + z) & 1) ? 0.3 : 0;
    nodes.push({ id, x, y, z, nb, zone: -1 });
  }
  const nav = { nodes, nearest, path: () => null };
  const squad = ['shooter','dualies','roller','charger'].map((kind,i) => ({
    nid: i+1, team, slot: i, grounded: true, groundTeam: 1, alive: true, form: 'kid',
    pos: new Vec3(), vel: new Vec3(), aimPoint: new Vec3(), ink:100, hp:100, yaw:0,
    weapon:{kind,range:[12,9,6,24][i]},weaponRunner:{charging:false},
    intent:{move:new Vec3(),fire:false,sub:false,jump:false,squid:false,special:false,throw:false},
  }));
  const stage = { zones: [{ center: [0,0,0], size: [8,8] }] };
  const state = { controllingTeam:team, zones:[{team}], controlledSeconds:0 };
  const engine = { mode:'zones', stage, elapsed:0, counts:[90,90], rule:{state, botGoal:()=>({pos:[0,0,0],action:'paint'})},
    frame:{blocked:()=>false, floorAt:()=>0, actors: squad.map(a=>({ id:String(a.nid), team, alive:true, pos:[0,0,0] }))} };
  const G = { nav, actors:squad, match:{ ranked:engine, playing:()=>true },
    paint:{ regionStats:(_x,_y,_z,r)=>({ n:20, own: hazard==='dry' && r<1 ? 0 : 1, enemy:0, empty:0 }) } };
  class InspectionBrain extends FakeBotBrain {}
  installRankedBots({ G, BotBrain: InspectionBrain });
  for (const a of squad) {
    a.bot = new InspectionBrain(a); a.bot.routeWorks=false;
    if (hazard==='hurt') a.lastDamage=0;
  }
  const targets = () => squad.map(a=>resolveRankedTeamGoal(a.bot, null, engine, engine.frame, G));
  const initial = targets();
  squad.forEach((a,i)=>a.pos.set(...initial[i].goal.pos));
  const seen = new Set(), moved = new Set();
  for (let tick=0;tick<7*hz;tick++) {
    state.controlledSeconds = engine.elapsed = G.time = tick/hz;
    const plans = targets();
    let count = 0;
    squad.forEach((a,i)=>{
      const plan = plans[i], post = initial[i].goal.pos;
      assert.equal(plan.role, initial[i].role);
      assert.equal(plan.goal.action,'defend');
      if (Math.hypot(plan.goal.pos[0]-post[0],plan.goal.pos[2]-post[2])>0) {
        count++; seen.add(plan.role);
        assert.equal(Math.hypot(plan.goal.pos[0]-post[0],plan.goal.pos[2]-post[2]), 3);
        if (plan.role==='OBJECTIVE_PRIMARY') assert.ok(Math.max(Math.abs(plan.goal.pos[0]),Math.abs(plan.goal.pos[2]))<4);
      }
      if (!['OBJECTIVE_PRIMARY','FLANK_PRESSURE'].includes(plan.role)) return;
      a.bot.update(1/hz);
      if (a.intent.move.lengthSq()>0.01) {
        moved.add(plan.role);
        assert.equal(a.intent.fire,false,'owned inspection transit is not a new shot');
        a.pos.x += 5*a.intent.move.x/hz; a.pos.z += 5*a.intent.move.z/hz;
      }
    });
    assert.ok(count<=1,'guard the other post during inspection');
  }
  for (const a of squad) assert.ok(Math.hypot(a.pos.x-initial[a.slot].goal.pos[0],a.pos.z-initial[a.slot].goal.pos[2])<=0.81);
  state.controllingTeam=-1; state.zones[0].team=-1;
  engine.elapsed+=1/hz;
  assert.ok(targets().some(p=>p.goal.action==='paint'),'neutralization immediately restores capture');
  return [Array.from(seen), Array.from(moved)];
}

test('Zones: safe watch rotations alternate keeper and flank while anchor and escort keep their posts', () => {
  const mobile = ['OBJECTIVE_PRIMARY','FLANK_PRESSURE'];
  for (const hz of [30,60,120]) for (const team of [0,1]) {
    assert.deepEqual(zoneWatch(hz,team),[mobile,mobile]);
  }
  assert.ok(zoneWatch(30,0,'x-wall')[1].includes('OBJECTIVE_PRIMARY'), 'use the safe Z leg if X is blocked');
  for (const hazard of ['dry','hurt','drop','one-way','lip']) assert.deepEqual(zoneWatch(30,0,hazard),[[],[]]);
});

test('Zones: controlled lookout points are not perpetual fire orders; native duels and recapture still fire', () => {
  for (const aim of [[0, 0.9, 9], [0, 0.8, 8]]) {
    const { actor, brain, engine, goal } = setup('zones', 'defend', [0, 0, 0], { groundTeam: 1 });
    goal.aim = aim;
    engine.rule.state = { controllingTeam: 0 };
    for (let i = 0; i < 60; i++) {
      brain.update(1 / 60);
      assert.equal(actor.intent.fire, false);
      assert.equal(brain.tailCalls.at(-1).pitch, Math.atan2(aim[1] - 1.1, aim[2]));
    }
    actor.groundTeam = 2;
    brain.update(1 / 60);
    assert.equal(actor.intent.fire, true, 'not posted on allied ink');
    actor.groundTeam = 1;
    engine.rule.state.controllingTeam = -1;
    brain.update(1 / 60);
    assert.equal(actor.intent.fire, true, 'zone lost');
    engine.rule.state.controllingTeam = 0;
    brain.nativeMode = 'fight';
    brain.nativeInput = { fire: true };
    brain.target = { team: 1, alive: true, pos: new Vec3(0, 0, 5) };
    brain.seeTimer = 1;
    brain.update(1 / 60);
    assert.equal(brain.mode, 'fight');
    assert.equal(actor.intent.fire, true);
  }
});

test('Zones: a loaded round is neither pressed nor released by an idle watch goal', () => {
  for (const pressed of [true, false]) {
    const { actor, brain, engine, goal } = setup('zones', 'defend', [0, 0, 0], {
      groundTeam: 1, weapon: { kind: 'charger', sourceMainActor: 'WeaponChargerPencil' },
      weaponRunner: { catalogState: { rounds: 2, pressed } },
    });
    engine.rule.state = { controllingTeam: 0 };
    goal.aim = [0, 0.9, 9];
    brain.update(1 / 60);
    assert.equal(actor.intent.fire, pressed);
  }
});

function replayTeamPass(hz,reverse=false,variant='') {
  const stage = {clams:{goals:[[0,0,24],[0,0,-24]],spawns:[]}};
  const events=[];
  const engine = {mode:'clams',stage,elapsed:0,time:300,counts:[100,100],event:(name,data)=>events.push([name,data])};
  const rule=engine.rule=new ClamsRule(engine,stage);
  const actor=(nid,z)=>({ nid,team:0,slot:nid-1,alive:true,grounded:true,groundTeam:1,remote:false,form:'kid',
    ink:100,hp:100,yaw:0,pos:new Vec3(0,0,z),vel:new Vec3(),aimPoint:new Vec3(),
    weapon:{weight:'middle',kind:'shooter',range:12},weaponRunner:{charging:false},
    intent:{move:new Vec3(),fire:false,sub:false,jump:false,squid:false,special:false,throw:false} });
  const sender=actor(1,0), receiver=actor(2,6);
  const actors=reverse?[receiver,sender]:[sender,receiver];
  const extraDonor = variant === 'runTwo' || variant === 'two';
  if (extraDonor) {
    const other = actor(3,0);
    other.pos.x = -1;
    other.lastDamage = 3;
    actors.push(other);
  }
  const nav={nodes:[{id:0,x:0,y:0,z:0,nb:[]}],validIds:[0],nearest:()=>0,path:()=>[0]};
  const G={match:{ranked:engine,playing:()=>true},nav,actors};
  class LocalBotBrain extends FakeBotBrain {
    _steer(){return this.a===receiver?new Vec3(1,0,0):new Vec3();}
    _tail(dt,move,yaw,pitch,...args) {
      super._tail(dt,move,yaw,pitch,...args);
      this.aimYaw=yaw;
      // Exercise a delayed pitch convergence through the real 0.05 rad gate.
      this.aimPitch ??= 0;
      this.aimPitchV ??= 0;
      this.aimPitchV += (64 * (pitch - this.aimPitch) - 16 * this.aimPitchV) * dt;
      this.aimPitch = variant === 'stuck' ? 1 : this.aimPitch + this.aimPitchV * dt;
    }
  }
  installRankedBots({G,BotBrain:LocalBotBrain});
  for(const a of actors)a.bot=new LocalBotBrain(a);
  if(variant==='fast')receiver.vel.x=0.61;
  const running=variant.startsWith('run');
  if (running) {
    receiver.vel.x = variant === 'runLate' ? 11.52 : 5;
    if (variant === 'runDry') receiver.groundTeam=0;
    sender.lastDamage = receiver.lastDamage = 3;
    if (variant==='runLocal') receiver.isLocal=true;
    if (variant==='runDonorLocal') sender.isLocal=true;
    if (variant==='runDonorRemote') sender.remote=true;
    if (variant==='runDonorHit') sender.lastDamage=0;
    if (variant==='runDonorTarget') sender.bot.target={pos:new Vec3(1,0,5),team:1,alive:true};
    if (variant==='runRemote') receiver.remote=true;
    if (variant==='runEnemyInk') receiver.groundTeam=2;
    if (variant==='runThreat') receiver.bot.target={pos:new Vec3(1,0,5),team:1,alive:true};
  }
  if(variant==='human')receiver.isLocal=true;
  if(variant==='threat')receiver.bot.target={pos:new Vec3(1,0,5),team:1,alive:true};
  rule.state.inventories={'1':{team:0,power:false,small:1},'2':{team:0,power:false,small:7}};
  rule.state.clams=[{id:'field',kind:'small',pos:[10,0,6],grounded:true,age:0,velocity:[0,0,0],expiresIn:null}];
  if (extraDonor) {
    rule.state.inventories['3'] = {team:0,power:false,small:1};
    for (let i=0;i<4;i++) rule.state.clams.push({id:'field'+i,kind:'small',pos:[16+i,0,12],grounded:true,age:0,velocity:[0,0,0],expiresIn:null});
  }
  const frame=engine.frame={actors:actors.map(a=>({id:String(a.nid),team:0,pos:[a.pos.x,0,a.pos.z],alive:true,grounded:true,slot:a.slot})),inputs:{},blocked:()=>variant==='wall'||variant==='runWall',floorAt:()=>0,botGoalRoute:()=>true};
  const dt=1/hz;let waits=0;
  for(let i=0;i<hz*1.2;i++){
    engine.elapsed+=dt;
    if (variant === 'damage' && i === hz / 2) receiver.lastDamage = 0;
    if (i === hz/5) {
      if (variant === 'runLateHit') sender.lastDamage = 0;
      if (variant === 'runLateTarget') sender.bot._perception = {hasTarget:true,visible:false,pos:null};
    }
    for(const a of actors)a.bot.update(dt);
    if(!receiver.intent.move.x)waits++;
    if (running && sender.intent.throw) assert.ok(Math.abs(receiver.vel.x) <= 0.6, 'no throw while moving');
    if(variant==='runDamaged' && i===Math.floor(hz/10)) receiver.lastDamage=0;
    for(const a of actors){
      if (running && a===receiver && !a.intent.move.x) {
        // A late brake reaches <=0.6 just after the 300ms plan, but
        // before the bounded 350ms timeout. Never alter throw admission.
        const decel = variant === 'runLate' ? 35 : 40;
        if (variant !== 'runLocked') a.vel.x = Math.max(0, a.vel.x - decel * dt);
      } else a.vel.x=a.intent.move.x*5;
      a.pos.x+=a.vel.x*dt;
      frame.actors.find(x=>x.id===String(a.nid)).pos[0]=a.pos.x;
      const cp=Math.cos(a.bot.aimPitch);
      frame.inputs[a.nid]={throw:a.intent.throw,aim:[Math.sin(a.bot.aimYaw)*cp,Math.sin(a.bot.aimPitch),Math.cos(a.bot.aimYaw)*cp]};
    }
    rule.update(dt,frame);
  }
  return {waits,road:receiver.pos.x,events:events.map(e=>e[0]),power:rule.state.inventories[2].power};
}

test('Clam receiver waits for a real pass through alignment and flight in either update order', () => {
  for(const hz of [30, 60, 120]) for(const reverse of [true,false]) {
    const run = replayTeamPass(hz,reverse);
    assert.equal(run.power,true);
    assert.deepEqual(run.events,['clam-throw','clam-power-create','clam-pass']);
    assert.ok(run.waits>0 && run.road>0,'receiver resumes after catch');
  }
});
test('Clam receiver never waits through danger, forced local input or unreachable passes', () => {
  for(const variant of ['fast','human','threat','wall']) assert.equal(replayTeamPass(60,false,variant).waits,0,variant);
  assert.ok(replayTeamPass(60,false,'stuck').waits<=30,'an unaligned donor cannot freeze the collector');
  const hit = replayTeamPass(60,false,'damage');
  assert.equal(hit.waits,30,'a hit releases the collector immediately during flight');
  assert.deepEqual(hit.events,['clam-throw']);
});

test('A running collector can brake for a real pass before the next plan; throw speed gate stays intact', () => {
  for(const hz of [30,60,120]) for(const reverse of [true,false]) {
    for (const variant of ['run','runLate']) {
      const run = replayTeamPass(hz,reverse,variant);
      assert.deepEqual(run.events,['clam-throw','clam-power-create','clam-pass']);
      assert.equal(run.power,true);
      assert.ok(run.road > 0.35 && run.waits < hz * 1.2,'collector decelerates and resumes normally');
    }
  }
});
test('Bot collection brake is bounded and aborts on danger or invalid movement', () => {
  for(const variant of ['runLocal','runRemote','runDry','runEnemyInk','runThreat','runWall',
      'runDonorLocal','runDonorRemote','runDonorHit','runDonorTarget']) {
    const run = replayTeamPass(60,false,variant);
    assert.equal(run.waits,0,variant);
    assert.deepEqual(run.events,[],variant);
  }
  const locked = replayTeamPass(60,false,'runLocked');
  assert.ok(locked.waits > 0 && locked.waits <= 22);
  assert.deepEqual(locked.events,[]);
  const damaged = replayTeamPass(60,false,'runDamaged');
  assert.equal(damaged.waits,7);
  assert.deepEqual(damaged.events,[]);
});

test('A collector only gets a single pass even when two donors can align before the catch', () => {
  for (const hz of [30,60,120]) for (const reverse of [true,false]) {
    for (const variant of ['two','runTwo']) {
      const run = replayTeamPass(hz,reverse,variant);
      assert.deepEqual(run.events,['clam-throw','clam-power-create','clam-pass']);
    }
  }
});

test('A donor in danger after braking cancels the rendezvous before the throw', () => {
  for (const variant of ['runLateHit','runLateTarget']) for (const reverse of [true,false]) {
    const run = replayTeamPass(60,reverse,variant);
    assert.equal(run.waits,12);
    assert.deepEqual(run.events,[]);
  }
});

test('Rainmaker firing-position search resumes the strict ring before the loose ring', () => {
  const nodes = [11, 12, 16, 17, 18, 19].map((x, id) => ({ id, x, y: 0, z: 0, nb: [] }));
  const calls = [];
  const nav = { nodes, validIds: nodes.map(n => n.id), nearest: () => 0,
    path(_start, end) { calls.push(end); return end === 1 ? [0, 1] : null; } };
  const { brain, goal, G } = setup('rainmaker', 'barrier', [16, 0, 0],
    { weapon: { kind: 'shooter', range: 24 }, vel: new Vec3() }, nav, { time: 0 });
  goal.aim = [0, 0, 0]; goal._tacticalStandOff = true;
  assert.equal(consumeAstarBudget(G, 4), true);
  brain.update(1 / 60);
  assert.deepEqual(calls, [], 'budget denial must not try a lower tier');
  assert.equal(brain._rankedBarrierApproach, null, 'budget denial must not cache a radial fallback');
  for (const pair of [[2, 3], [4, 5], [0, 1]]) {
    const before = calls.length;
    G.time += 1 / 60;
    brain.update(1 / 60);
    assert.deepEqual(calls.slice(before), pair, 'each slice visits the same ordered candidates once');
  }
  assert.equal(brain._rankedBarrierApproach?.node, 1);
  assert.equal(brain._rankedBarrierApproachSearch, null);
});

for (const startDeferred of [false, true]) {
  test(`Rainmaker shield growth invalidates a ${startDeferred ? 'pending' : 'selected'} firing position`, () => {
    const nodes = [0, 2.5, 4].map((x, id) => ({ id, x, y: 0, z: 0, nb: [] }));
    const nav = { nodes, validIds: nodes.map(n => n.id), nearest: () => 0, path: (_start, end) => [0, end] };
    const { brain, engine, match, G } = setup('rainmaker', 'barrier', [0, 0, 0],
      { weapon: { kind: 'shooter', range: 24 }, vel: new Vec3() }, nav, { time: 0 });
    match.opts = { navTacticsAblation: { routes: false } };
    engine.rule.state = { pos: [0, 0, 0], barrier: { active: true, team: 0, health: 1000, balance: 0, max: 1000 } };
    if (startDeferred) assert.equal(consumeAstarBudget(G, 4), true);
    brain.update(1 / 60);
    if (startDeferred) {
      assert.ok(brain._rankedBarrierApproachSearch);
      assert.equal(brain._rankedBarrierApproach, null);
    } else assert.equal(brain._rankedBarrierApproach?.node, 1);
    engine.rule.state.barrier.balance = 1000;
    G.time += 1 / 60;
    brain.update(1 / 60);
    assert.equal(brain._rankedBarrierApproach?.node, 2);
    assert.equal(brain._rankedBarrierApproachSearch, null);
  });
}

test('Rainmaker emergency retreat can start while firing-position search is deferred', () => {
  const nodes = [9, 10, 11].map((x, id) => ({ id, x, y: 0, z: 0, nb: [] }));
  const calls = [];
  const nav = { nodes, validIds: nodes.map(n => n.id), nearest: () => 0,
    path(_start, end) { calls.push(end); return end === 1 ? [0, 1] : null; } };
  const { brain, engine, match, G } = setup('rainmaker', 'barrier', [0, 0, 0],
    { weapon: { kind: 'shooter', range: 24 }, vel: new Vec3() }, nav, { time: 0 });
  match.opts = { navTacticsAblation: { routes: false } };
  engine.rule.state = { barrier: { active: true, team: 1, health: 100 } };
  brain.update(1 / 60);
  assert.deepEqual(calls, [0, 1], 'the failed firing route is not searched twice');
  assert.equal(brain._rankedBarrierApproach, null);
  assert.equal(brain._rankedBarrierRetreat?.x, 10, 'safe retreat starts without waiting a frame');
  G.time += 1 / 60;
  brain.update(1 / 60);
  assert.equal(brain._rankedBarrierApproach?.node, 1, 'firing preference eventually resumes');
  assert.equal(brain._rankedBarrierRetreat, null);
});

test('Rainmaker unreachable ring uses real directed A* and keeps the first reachable position', () => {
  const src = readFileSync(new URL('../../../inkwave-public/src/game/nav.js', import.meta.url), 'utf8')
    .replace(/^import .*;$/gm, '').replace(/^export /gm, '');
  const NavGraph = new Function('THREE', src + ';return NavGraph;')({ Vector3: Vec3 });
  const nav = new NavGraph(null, null, { deferBuild: true });
  for (let z = -23; z <= 23; z++) for (let x = -23; x <= 23; x++) {
    nav.nodes.push({ id: nav.nodes.length, x, y: 0, z, nb: [], zone: -1 });
  }
  nav.validIds = nav.nodes.map(n => n.id);
  const start = nav.nodes.find(n => n.x === 0 && n.z === 0);
  const chosen = nav.nodes.find(n => n.x === 19 && n.z === 0);
  const otherSpawn = nav.nodes.find(n => n.x === 2 && n.z === 0);
  otherSpawn.zone = 1;
  start.nb.push({ to: otherSpawn.id, cost: 2 }, { to: chosen.id, cost: 19 });
  nav.nearest = () => start.id;
  const calls = [];
  const realPath = nav.path;
  nav.path = function (_start, end, team, ...args) {
    calls.push(end);
    return realPath.call(this, _start, end, team, ...args);
  };
  const { brain } = setup('rainmaker', 'barrier', [0, 0, 0],
    { weapon: { kind: 'shooter', range: 30 }, vel: new Vec3() }, nav, { time: 0 });
  brain.update(1 / 60);
  assert.ok(calls.length <= 2, 'candidate checks must fit one slice');
  assert.equal(brain._rankedBarrierApproach?.node, chosen.id);
  assert.equal(brain._rankedBarrierApproachSearch, null);
  assert.equal(realPath.call(nav, chosen.id, start.id, 0), null);
});

test('Rainmaker firing-position search caps blocked rays and resumes the first clear ray', () => {
  const nodes = Array.from({ length: 80 }, (_, id) => ({ id, x: 3 + id / 10, y: 0, z: 0, nb: [] }));
  const calls = [];
  const nav = { nodes, validIds: nodes.map(n => n.id), nearest: () => 0, path(_start, end) { calls.push(end); return [0, end]; } };
  const { brain, engine, G } = setup('rainmaker', 'barrier', [0, 0, 0],
    { weapon: { kind: 'shooter', range: 24 }, vel: new Vec3() }, nav, { time: 0 });
  const rays = [];
  engine.frame.blocked = (a, b) => {
    if (a[0] >= 3 && a[1] === 1.1 && b[1] === 1 && b[0] === 0 && b[2] === 0) rays.push(a[0]);
    return a[0] < 9.4;
  };
  engine.frame[OWNED_RANKED_BLOCKED] = engine.frame.blocked;
  brain.update(1 / 60);
  assert.equal(rays.length, 32);
  assert.deepEqual(calls, []);
  for (let n = 0; n < 2; n++) { G.time += 1 / 60; brain.update(1 / 60); }
  assert.equal(rays.length, 65);
  assert.deepEqual(calls, [64]);
  assert.equal(brain._rankedBarrierApproach?.node, 64);
});

test('Rainmaker ordinary firing can use the last legal A* slot without reserving retreat', () => {
  const nodes = [{id:0,x:0,y:0,z:0,zone:-1,nb:[{to:1,cost:4}]},{id:1,x:4,y:0,z:0,zone:-1,nb:[]}];
  const calls = [];
  const nav = {nodes,validIds:[0,1],nearest:()=>0,path(a,b,team){calls.push([a,b,team]);return [a,b];}};
  const {brain,engine,match,G}=setup('rainmaker','barrier',[0,0,0],
    {weapon:{kind:'shooter',range:24},vel:new Vec3()},nav,{time:0});
  engine.rule.state={pos:[0,0,0],barrier:{active:true,team:0,health:1000}};
  match.opts={navTacticsAblation:{routes:false}};
  for(let t=0;t<5;t++){
    G.time=t/60;
    assert.ok(consumeAstarBudget(G,2,1));
    assert.ok(consumeAstarBudget(G,1,0));
    brain.update(1/60);
  }
  assert.deepEqual(calls,[[0,1,0]]);
  assert.equal(brain._rankedBarrierApproach?.node,1);
});

test('Rainmaker stops reserving the last slot after exhausting the emergency retreat candidates', () => {
  const nodes = [0,9,9.1,9.2,9.3,9.4,9.5,9.6,9.7,20].map((x,id)=>({id,x,y:0,z:0,zone:-1,nb:[]}));
  const calls=[];
  const nav={nodes,validIds:nodes.map(n=>n.id),nearest:()=>0,path(a,b,team){calls.push([a,b,team]);return b===9?[a,b]:null;}};
  const {brain,engine,match,G}=setup('rainmaker','barrier',[0,0,0],
    {weapon:{kind:'shooter',range:30},vel:new Vec3()},nav,{time:0});
  engine.rule.state={pos:[0,0,0],barrier:{active:true,team:1,health:100}};
  match.opts={navTacticsAblation:{routes:false}};
  for(let t=0;t<24&&!brain._rankedBarrierApproach;t++){
    G.time=t/60;
    assert.ok(consumeAstarBudget(G,2,1));
    assert.ok(consumeAstarBudget(G,1,0));
    brain.update(1/60);
  }
  assert.ok(calls.some(([,end])=>end===9),'last global slot becomes available once retreat is exhausted');
  assert.equal(brain._rankedBarrierApproach?.node,9);
});
