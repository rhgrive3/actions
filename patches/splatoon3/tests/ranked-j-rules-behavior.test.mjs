import test from 'node:test';
import assert from 'node:assert/strict';
import { installRankedBots } from '../runtime/ranked/bots.mjs';
import { resolveRankedTeamGoal, ROLES } from '../runtime/ranked/team-tactics.mjs';
import { RainmakerRule, RAINMAKER_MIN_CHARGE_SECONDS } from '../runtime/ranked/rainmaker.mjs';

class Vec3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
}

function makeGridNav() {
  const nodes = [];
  const cells = [];
  for (let z = -20; z <= 20; z += 4) {
    for (let x = -20; x <= 20; x += 4) {
      nodes.push({ id: nodes.length, x, y: 0, z, nb: [], zone: -1 });
    }
  }
  const cols = 11;
  for (let i = 0; i < nodes.length; i++) {
    const r = Math.floor(i / cols), c = i % cols;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < cols && nc >= 0 && nc < cols) {
        nodes[i].nb.push({ to: nr * cols + nc, cost: 4, type: 'walk' });
      }
    }
  }
  return {
    nodes,
    validIds: nodes.map(n => n.id),
    nearest(p) {
      let best = 0, bd = Infinity;
      for (const n of nodes) {
        const d = (n.x - p.x) ** 2 + (n.z - p.z) ** 2;
        if (d < bd) { bd = d; best = n.id; }
      }
      return best;
    },
    path(s, g) { return s === g ? [s] : [s, g]; },
    withPathMemo(fn, ctx, ...args) { return fn.apply(ctx, args); },
  };
}

function makeBotHarness(mode, goalAction, goalPos, opts = {}) {
  const actor = {
    team: opts.team ?? 0,
    slot: opts.slot ?? 1,
    nid: opts.nid ?? '0:1',
    alive: true,
    grounded: true,
    remote: false,
    superJumpState: false,
    form: 'kid',
    groundTeam: opts.groundTeam ?? 0,
    ground: opts.ground ?? { hit: true, block: opts.towerBlockId ?? -1 },
    ink: opts.ink ?? 100,
    hp: opts.hp ?? 100,
    yaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    pos: opts.pos ? new Vec3(...opts.pos) : new Vec3(0, 0, 0),
    vel: new Vec3(0, 0, 0),
    aimPoint: new Vec3(0, 0, 0),
    weapon: opts.weapon ?? { weight: 'middle', kind: 'shooter', range: 12 },
    weaponRunner: opts.weaponRunner ?? { charging: false, charge: 0, streaming: false },
    intent: { move: new Vec3(), fire: false, squid: false, sub: false, jump: false, special: false, throw: false },
  };
  const goal = { pos: goalPos, action: goalAction, aim: goalPos.slice() };
  const engine = {
    mode,
    elapsed: 10,
    overtime: Boolean(opts.overtime),
    overtimeTeam: opts.overtimeTeam ?? -1,
    counts: opts.counts ?? [100, 100],
    stage: opts.stage ?? { tower: { halfSize: 1.4 } },
    frame: {
      actors: [{ id: String(actor.nid), team: actor.team, slot: actor.slot, pos: [actor.pos.x, actor.pos.y, actor.pos.z], alive: true, grounded: true, onTower: Boolean(opts.onTower) }],
      inputs: {},
    },
    rule: {
      state: opts.ruleState ?? {},
      botGoal: () => goal,
    },
  };
  const G = {
    time: 10,
    actors: [actor],
    nav: makeGridNav(),
    paint: opts.paint ?? { regionStats: () => ({ own: 0, enemy: 0, empty: 1, n: 12 }) },
    physics: opts.physics ?? null,
    match: { playing: () => true, ranked: engine, rankedWorld: opts.towerBlockId != null ? { towerBlockId: opts.towerBlockId } : null },
  };
  class BotBrain {
    constructor(a) {
      this.a = a;
      this.mode = 'paint';
      this.path = null;
      this.pi = 0;
      this.goal = -1;
      this.repath = 0;
      this.jumpCd = 0;
      this.mvMag = 0;
      this.noProg = 0;
      this.bestD = Infinity;
      this.seeTimer = 0;
      this.target = null;
      this.aimYaw = 0;
      this.aimPitch = 0;
      this.t = 10;
      this.nativeMode = 'paint';
      this.nativeMove = new Vec3(0, 0, 0);
      this.nativeInput = {};
      this.tailCalls = [];
      this.pathCalls = [];
    }
    _pathTo(t, maxUp) { this.pathCalls.push({ target: t, maxUp }); this.path = [0, 1]; this.pi = 1; return true; }
    _steer() { return this.steerMove ? new Vec3(this.steerMove.x, 0, this.steerMove.z) : new Vec3(0, 0, 0); }
    _tail(dt, move, yaw, pitch, aimDist, wantMove) {
      this.tailCalls.push({ dt, move: { x: move.x, y: move.y, z: move.z }, yaw, pitch, aimDist, wantMove });
      this.a.intent.move.copy(move);
      this.a.aimYaw = yaw;
      this.a.aimPitch = pitch;
    }
    update(dt) {
      this.mode = this.nativeMode;
      Object.assign(this.a.intent, this.nativeInput);
      const m = new Vec3(this.nativeMove.x, 0, this.nativeMove.z);
      this._tail(dt, m, 0, -0.1, 6, m.lengthSq() > 0.01);
      return 'native-update';
    }
  }
  installRankedBots({ G, BotBrain, PLAYER: { jumpVel: 8.4, gravity: 25, fallDeathY: -1.5 } });
  const brain = new BotBrain(actor);
  actor.bot = brain;
  return { actor, brain, engine, G, goal };
}

function makeSquadActor(id, team, slot, weapon, pos, alive = true) {
  const actor = {
    nid: id, id, team, slot, alive, grounded: true, remote: false, isLocal: false, isBot: true,
    hp: 100, ink: 100, groundTeam: 1, lastDamage: 5,
    pos: new Vec3(pos[0], pos[1], pos[2]),
    vel: new Vec3(0, 0, 0),
    weapon: weapon ?? { kind: 'shooter', range: 12, weight: 'middle' },
    weaponRunner: { charging: false, streaming: false },
    intent: { move: new Vec3(), fire: false, squid: false, sub: false, jump: false, special: false, throw: false },
  };
  actor.bot = { a: actor, mode: 'ranked', target: null, seeTimer: 0 };
  return actor;
}

// ============================================================================
// 1. TOWER CONTROL: refill hold on sole rider / checkpoint / overtime vs valid dismount & poleOrbiting
// ============================================================================
test('J-Tower-1: sole rider entering refill off-ink holds tower deck instead of walking off', () => {
  const { actor, brain } = makeBotHarness('tower', 'ride', [0, 1, 0], {
    pos: [0, 1, 0], groundTeam: 0, ink: 8, towerBlockId: 7,
    ruleState: { position: [0, 1, 0], riders: [1, 0], checkpointIndex: [0, 0], checkpointCleared: [[false], [false]], checkpointProgress: [[0], [0]] },
  });
  brain.nativeMode = 'refill';
  brain.nativeMove = new Vec3(1, 0, 0);
  brain.path = [0, 1, 2];
  brain.repath = 0;
  brain.update(1 / 60);
  assert.deepEqual(actor.intent.move, new Vec3(0, 0, 0), 'sole rider must hold deck during refill');
  assert.equal(actor.intent.jump, false);
  assert.equal(brain.path, null, 'off-tower refill path cleared so puddle paint can run on deck');
  assert.ok(brain.repath > 0, 'repath deferred so native refill does not immediately re-pick a floor node');
});

test('J-Tower-2: checkpoint and overtime riders hold tower deck during refill even with 2 riders', () => {
  for (const scenario of ['checkpoint', 'overtime']) {
    const isCp = scenario === 'checkpoint';
    const { actor, brain } = makeBotHarness('tower', 'ride', [0, 1, 0], {
      pos: [0, 1, 0], groundTeam: 0, ink: 8, towerBlockId: 7,
      overtime: !isCp, overtimeTeam: !isCp ? 0 : -1,
      ruleState: {
        position: [0, 1, 0],
        riders: [2, 0],
        checkpointIndex: [0, 0],
        checkpointCleared: [[false], [false]],
        checkpointProgress: [[isCp ? 2.5 : 0], [0]],
        overtimeTeam: !isCp ? 0 : -1,
      },
    });
    brain.nativeMode = 'refill';
    brain.nativeMove = new Vec3(1, 0, 0);
    brain.update(1 / 60);
    assert.deepEqual(actor.intent.move, new Vec3(0, 0, 0), `${scenario} rider must hold deck during refill`);
  }
});

test('J-Tower-3 (control): secondary rider on non-checkpoint non-overtime off-ink deck may dismount for refill', () => {
  const { actor, brain } = makeBotHarness('tower', 'ride', [0, 1, 0], {
    pos: [0, 1, 0], groundTeam: 0, ink: 8, towerBlockId: 7,
    ruleState: { position: [0, 1, 0], riders: [2, 0], checkpointIndex: [0, 0], checkpointCleared: [[false], [false]], checkpointProgress: [[0], [0]] },
  });
  brain.nativeMode = 'refill';
  brain.nativeMove = new Vec3(1, 0, 0);
  brain.update(1 / 60);
  assert.ok(actor.intent.move.x > 0.5, 'secondary rider may step off to refill when ally holds non-checkpoint deck');
});

test('J-Tower-4 (control): poleOrbiting on contested tower deck stays intact', () => {
  const { actor, brain } = makeBotHarness('tower', 'ride', [0, 1, 0], {
    pos: [0, 1, -0.9], groundTeam: 1, ink: 80, towerBlockId: 7,
    ruleState: { position: [0, 1, 0], riders: [1, 1] },
    physics: { raycast: () => ({ hit: true }) },
  });
  brain.nativeMode = 'fight';
  brain.target = { team: 1, alive: true, pos: new Vec3(0, 1, 0.9) };
  brain.seeTimer = 1.5;
  brain.update(1 / 60);
  assert.ok(actor.intent.move.lengthSq() > 0.01, 'contested rider keeps pole-orbit move when enemy is behind pole');
});

// ============================================================================
// 2. RAINMAKER: non-combat path-paint aim direction + min-charge vs combat full-charge
// ============================================================================
test('J-Rainmaker-1: non-combat carrier paints along nav steer direction, not straight into wall toward distant goal', () => {
  const { actor, brain, engine } = makeBotHarness('rainmaker', 'carry', [20, 0, 0], {
    pos: [0, 0, 0], groundTeam: 0, ink: 100,
    ruleState: { carrier: '0:1', carrierTeam: 0, charge: { seconds: 0, firing: false } },
  });
  // Goal is east (+X), but nav path steers north (+Z) around a wall
  brain.steerMove = new Vec3(0, 0, 1);
  brain.update(1 / 60);
  const last = brain.tailCalls.at(-1);
  assert.equal(actor.intent.fire, true, 'starts charging to paint dry path');
  assert.ok(Math.abs(last.yaw) < 0.15, `expected yaw near 0 (+Z steer), got ${last.yaw}`);
});

for (const hz of [30, 60, 120]) {
  test(`J-Rainmaker-2: short/corner path paint releases at min valid charge while combat & long lane hold full charge at ${hz} Hz`, () => {
    const { actor, brain, engine, G } = makeBotHarness('rainmaker', 'carry', [9, 0, 0], {
      pos: [0, 0, 0], groundTeam: 0, ink: 100,
    });
    const shots = [];
    engine.event = (kind, data) => { if (kind === 'rainmaker-shot') shots.push(data); };
    const rule = new RainmakerRule(engine, {
      rainmaker: { center: [0, 0, 0], goals: [[20, 0, 0], [-20, 0, 0]], checkpoints: [[[10, 0, 0]], [[-10, 0, 0]]] },
    });
    const row = engine.frame.actors[0];
    engine.rule = rule;
    rule.state.carrier = row.id;
    rule.state.carrierTeam = 0;
    rule.state.barrier.active = false;
    brain.steerMove = new Vec3(0, 0, 1);

    // Phase A: non-combat dry path -> should emit a valid partial charge near RAINMAKER_MIN_CHARGE_SECONDS
    let ticksToFirstShot = 0;
    for (let i = 0; i < hz * 2 && shots.length === 0; i++) {
      brain.update(1 / hz);
      row.swimming = actor.intent.squid;
      rule._updateShot(1 / hz, row, { fire: actor.intent.fire });
      ticksToFirstShot++;
    }
    assert.equal(shots.length, 1, 'non-combat path paint fires a valid shot');
    assert.ok(shots[0].charge >= RAINMAKER_MIN_CHARGE_SECONDS - 1e-6 && shots[0].charge < 0.55,
      `expected partial paint charge near ${RAINMAKER_MIN_CHARGE_SECONDS.toFixed(3)}, got ${shots[0].charge}`);
    assert.ok(ticksToFirstShot / hz < 0.6, `expected fast paint release (<0.6s), took ${(ticksToFirstShot / hz).toFixed(3)}s`);

    // Wait out recovery on own ink
    actor.groundTeam = 1;
    G.paint = { regionStats: () => ({ own: 1, enemy: 0, empty: 0, n: 12 }) };
    for (let i = 0; i < hz; i++) {
      brain.update(1 / hz);
      row.swimming = actor.intent.squid;
      rule._updateShot(1 / hz, row, { fire: actor.intent.fire });
    }

    // Phase B: visible enemy -> must commit to full charge (charge === 1, blastDamage === 180)
    brain.target = { team: 1, alive: true, pos: new Vec3(0, 0, 12) };
    brain.seeTimer = 1.5;
    for (let i = 0; i < hz * 2 && shots.length < 2; i++) {
      brain.update(1 / hz);
      row.swimming = actor.intent.squid;
      rule._updateShot(1 / hz, row, { fire: actor.intent.fire });
    }
    assert.equal(shots.length, 2, 'combat shot fires');
    assert.equal(shots[1].charge, 1, 'combat shot uses full charge for 180 blast damage');
    assert.equal(shots[1].blastDamage, 180);
  });
}

// ============================================================================
// 3. CLAM BLITZ: own basket open 1..4 alive + simultaneous both-open & Power Clam balance
// ============================================================================
test('J-Clams-1: own basket open (enemy closed) defends for 1..4 survivors without all-team defense', () => {
  for (const aliveCount of [1, 2, 3, 4]) {
    const allies = [
      makeSquadActor('a0', 0, 0, { kind: 'shooter', range: 12 }, [0, 0, 0], aliveCount >= 1),
      makeSquadActor('a1', 0, 1, { kind: 'charger', rangeMax: 24 }, [-4, 0, -4], aliveCount >= 2),
      makeSquadActor('a2', 0, 2, { kind: 'dualies', range: 10 }, [4, 0, 0], aliveCount >= 3),
      makeSquadActor('a3', 0, 3, { kind: 'roller', range: 6 }, [0, 0, 4], aliveCount >= 4),
    ];
    const enemy = makeSquadActor('e0', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, -16], true);
    const G = { actors: [...allies, enemy], nav: makeGridNav(), time: 20 };
    const engine = {
      mode: 'clams', elapsed: 20, counts: [100, 80], overtime: false,
      stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
      rule: {
        state: {
          baskets: [
            { barrierOpen: false, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, 18] },
            { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, -18] },
          ],
          inventories: {
            a0: { team: 0, small: 2, power: false },
            a1: { team: 0, small: 0, power: false },
            a2: { team: 0, small: 1, power: false },
            a3: { team: 0, small: 0, power: false },
            e0: { team: 1, small: 3, power: false },
          },
          clams: [
            { id: 'c1', kind: 'small', grounded: true, pos: [6, 0, 6] },
            { id: 'c2', kind: 'small', grounded: true, pos: [-6, 0, 6] },
          ],
        },
      },
    };
    const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
    const aliveAllies = allies.filter(a => a.alive);
    const plans = aliveAllies.map(a => resolveRankedTeamGoal(a.bot, null, engine, frame, G));
    const defenders = plans.filter(p => p?.goal?.action === 'defend').length;
    const expectedDefenders = aliveCount <= 2 ? 1 : 2;
    assert.equal(defenders, expectedDefenders, `alive=${aliveCount}: expected ${expectedDefenders} defenders, got ${defenders}`);
    if (aliveCount >= 2) {
      assert.ok(defenders < aliveCount, `alive=${aliveCount}: must not put entire team on defense`);
    }
  }
});

test('J-Clams-2: both baskets open with 1 survivor defends when empty, attacks when holding clams', () => {
  for (const [small, power, expectedAction] of [[0, false, 'defend'], [2, false, 'throw'], [0, true, 'throw']]) {
    const allies = [
      makeSquadActor('a0', 0, 0, { kind: 'shooter', range: 12 }, [0, 0, 0], true),
      makeSquadActor('a1', 0, 1, { kind: 'charger', rangeMax: 24 }, [-4, 0, -4], false),
      makeSquadActor('a2', 0, 2, { kind: 'dualies', range: 10 }, [4, 0, 0], false),
      makeSquadActor('a3', 0, 3, { kind: 'roller', range: 6 }, [0, 0, 4], false),
    ];
    const enemy = makeSquadActor('e0', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, -16], true);
    const G = { actors: [...allies, enemy], nav: makeGridNav(), time: 20 };
    const engine = {
      mode: 'clams', elapsed: 20, counts: [100, 80], overtime: false,
      stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
      rule: {
        state: {
          baskets: [
            { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, 18] },
            { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, -18] },
          ],
          inventories: { a0: { team: 0, small, power }, e0: { team: 1, small: 2, power: false } },
          clams: [{ id: 'c1', kind: 'small', grounded: true, pos: [6, 0, 6] }],
        },
      },
    };
    const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
    const plan = resolveRankedTeamGoal(allies[0].bot, null, engine, frame, G);
    assert.equal(plan?.goal?.action, expectedAction, `both-open solo (small=${small}, power=${power})`);
  }
});

// ============================================================================
// 4. SPLAT ZONES: repainting controlled zone before neutralization & 2-zone threatened selection
// ============================================================================
test('J-Zones-1: controlled zone keeper repaints when enemy paints >=15% while other roles stay defend; clean zone stays defend', () => {
  const allies = [
    makeSquadActor('z0', 0, 0, { kind: 'shooter', range: 12 }, [0, 0, 0]),
    makeSquadActor('z1', 0, 1, { kind: 'dualies', range: 10 }, [4, 0, 4]),
    makeSquadActor('z2', 0, 2, { kind: 'roller', range: 6 }, [-4, 0, 4]),
    makeSquadActor('z3', 0, 3, { kind: 'charger', rangeMax: 24 }, [0, 0, -10]),
  ];
  const enemy = makeSquadActor('ze0', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, 16]);
  const G = { actors: [...allies, enemy], nav: makeGridNav(), time: 30, paint: { regionStats: () => ({ own: 0.55, enemy: 0.30, empty: 0.15, n: 12 }) } };
  const zones = [{ center: [0, 0, 0], size: [8, 8] }];
  const engine = {
    mode: 'zones', elapsed: 30, counts: [60, 100], overtime: false,
    stage: { zones },
    rule: { state: { controllingTeam: 0, controlledSeconds: 1.5, zones: [{ team: 0 }] } },
  };
  const frame = {
    actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })),
    zoneCoverage: [[0.85, 0.05]],
  };
  // Clean controlled zone: keeper stays defend (no perpetual painting)
  const cleanPlans = allies.map(a => resolveRankedTeamGoal(a.bot, null, engine, frame, G));
  const cleanKeeper = cleanPlans.find(p => p.role === ROLES.OBJECTIVE_PRIMARY);
  assert.equal(cleanKeeper.goal.action, 'defend', 'clean controlled zone does not trigger perpetual painting');

  // Enemy paints 30% of controlled zone (still controllingTeam === 0, before 50% neutralization)
  engine.elapsed = 30.05;
  G.time = 30.05;
  frame.zoneCoverage = [[0.55, 0.30]];
  const threatenedPlans = allies.map(a => resolveRankedTeamGoal(a.bot, null, engine, frame, G));
  const threatenedKeeper = threatenedPlans.find(p => p.role === ROLES.OBJECTIVE_PRIMARY);
  assert.equal(threatenedKeeper.goal.action, 'paint', 'zone keeper immediately repaints threatened controlled zone');
  assert.deepEqual(threatenedKeeper.goal.zoneCenter, [0, 0, 0]);
  assert.deepEqual(threatenedKeeper.goal.zoneSize, [8, 8]);
  for (const p of threatenedPlans) {
    if (p.role !== ROLES.OBJECTIVE_PRIMARY) {
      assert.equal(p.goal.action, 'defend', `non-primary role ${p.role} stays defend (no team-wide painting)`);
    }
  }
});

test('J-Zones-2: 2-zone controlled keeper rotates to threatened Zone 1 instead of staying pinned on clean Zone 0', () => {
  const allies = [
    makeSquadActor('z0', 0, 0, { kind: 'shooter', range: 12 }, [-10, 0, 0]),
    makeSquadActor('z1', 0, 1, { kind: 'dualies', range: 10 }, [10, 0, 6]),
    makeSquadActor('z2', 0, 2, { kind: 'roller', range: 6 }, [-10, 0, 6]),
    makeSquadActor('z3', 0, 3, { kind: 'charger', rangeMax: 24 }, [10, 0, -10]),
  ];
  const enemy = makeSquadActor('ze0', 1, 0, { kind: 'shooter', range: 12 }, [10, 0, 16]);
  const G = { actors: [...allies, enemy], nav: makeGridNav(), time: 30, paint: { regionStats: () => ({ own: 0.55, enemy: 0.30, empty: 0.15, n: 12 }) } };
  const zones = [
    { center: [-10, 0, 0], size: [6, 6] },
    { center: [10, 0, 0], size: [6, 6] },
  ];
  const engine = {
    mode: 'zones', elapsed: 30, counts: [60, 100], overtime: false,
    stage: { zones },
    rule: { state: { controllingTeam: 0, controlledSeconds: 2.0, zones: [{ team: 0 }, { team: 0 }] } },
  };
  const frame = {
    actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })),
    zoneCoverage: [[0.90, 0.02], [0.55, 0.30]],
  };
  const plans = allies.map(a => resolveRankedTeamGoal(a.bot, null, engine, frame, G));
  const keeper = plans.find(p => p.role === ROLES.OBJECTIVE_PRIMARY);
  assert.equal(keeper.goal.action, 'paint', 'keeper repaints threatened Zone 1');
  assert.ok(keeper.goal.pos[0] > 0, `keeper should target Zone 1 (x>0), got x=${keeper.goal.pos[0]}`);
  assert.deepEqual(keeper.goal.zoneCenter, [10, 0, 0]);
});

// ============================================================================
// 5. 2-WORLD HIDDEN-TRUTH INVARIANCE (Anti-Cheat)
// ============================================================================
test('J-AntiCheat: 2-world hidden-truth invariance across Tower refill, Rainmaker paint, Clams defense, and Zones repaint', () => {
  // World A vs World B: hidden enemy has completely different pos/vel/hp/form with getter trap
  function runWorld(hiddenPos, hiddenHp) {
    const trappedEnemy = {
      nid: 'e_hidden', id: 'e_hidden', team: 1, slot: 0, alive: true,
      get pos() { throw new Error('Illegal read of hidden enemy pos!'); },
      get vel() { throw new Error('Illegal read of hidden enemy vel!'); },
      get hp() { throw new Error('Illegal read of hidden enemy hp!'); },
    };
    // 1. Tower refill hold
    const t = makeBotHarness('tower', 'ride', [0, 1, 0], {
      pos: [0, 1, 0], groundTeam: 0, ink: 8, towerBlockId: 7,
      ruleState: { position: [0, 1, 0], riders: [1, 0], checkpointIndex: [0, 0], checkpointCleared: [[false], [false]], checkpointProgress: [[0], [0]] },
    });
    t.G.actors.push(trappedEnemy);
    t.brain.nativeMode = 'refill';
    t.brain.nativeMove = new Vec3(1, 0, 0);
    t.brain.update(1 / 60);

    // 2. Rainmaker non-combat path paint
    const rm = makeBotHarness('rainmaker', 'carry', [20, 0, 0], {
      pos: [0, 0, 0], groundTeam: 0, ink: 100,
      ruleState: { carrier: '0:1', carrierTeam: 0, charge: { seconds: 0.35, firing: true } },
    });
    rm.G.actors.push(trappedEnemy);
    rm.brain.steerMove = new Vec3(0, 0, 1);
    rm.brain.update(1 / 60);

    // 3. Clams 1-survivor own basket open (non-Power enemy hidden -> pos never read)
    const cAllies = [
      makeSquadActor('a0', 0, 0, { kind: 'shooter', range: 12 }, [0, 0, 0], true),
      makeSquadActor('a1', 0, 1, { kind: 'charger', rangeMax: 24 }, [-4, 0, -4], false),
      makeSquadActor('a2', 0, 2, { kind: 'dualies', range: 10 }, [4, 0, 0], false),
      makeSquadActor('a3', 0, 3, { kind: 'roller', range: 6 }, [0, 0, 4], false),
    ];
    const cG = { actors: [...cAllies, trappedEnemy], nav: makeGridNav(), time: 20 };
    const cEng = {
      mode: 'clams', elapsed: 20, counts: [100, 80], overtime: false,
      stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
      rule: {
        state: {
          baskets: [
            { barrierOpen: false, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, 18] },
            { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, -18] },
          ],
          inventories: { a0: { team: 0, small: 1, power: false }, e_hidden: { team: 1, small: 3, power: false } },
          clams: [{ id: 'c1', kind: 'small', grounded: true, pos: [6, 0, 6] }],
        },
      },
    };
    const cFrame = { actors: [{ id: 'a0', team: 0, alive: true, pos: [0, 0, 0] }, { id: 'e_hidden', team: 1, alive: true, pos: hiddenPos, hp: hiddenHp }] };
    const cPlan = resolveRankedTeamGoal(cAllies[0].bot, null, cEng, cFrame, cG);

    // 4. Zones 2-zone repaint
    const zAllies = [
      makeSquadActor('z0', 0, 0, { kind: 'shooter', range: 12 }, [-10, 0, 0]),
      makeSquadActor('z1', 0, 1, { kind: 'dualies', range: 10 }, [10, 0, 6]),
      makeSquadActor('z2', 0, 2, { kind: 'roller', range: 6 }, [-10, 0, 6]),
      makeSquadActor('z3', 0, 3, { kind: 'charger', rangeMax: 24 }, [10, 0, -10]),
    ];
    const zG = { actors: [...zAllies, trappedEnemy], nav: makeGridNav(), time: 30, paint: { regionStats: () => ({ own: 0.55, enemy: 0.30, empty: 0.15, n: 12 }) } };
    const zZones = [{ center: [-10, 0, 0], size: [6, 6] }, { center: [10, 0, 0], size: [6, 6] }];
    const zEng = {
      mode: 'zones', elapsed: 30, counts: [60, 100], overtime: false,
      stage: { zones: zZones },
      rule: { state: { controllingTeam: 0, controlledSeconds: 2.0, zones: [{ team: 0 }, { team: 0 }] } },
    };
    const zFrame = {
      actors: [...zAllies.map(a => ({ id: a.nid, team: 0, alive: true, pos: [a.pos.x, a.pos.y, a.pos.z] })), { id: 'e_hidden', team: 1, alive: true, pos: hiddenPos, hp: hiddenHp }],
      zoneCoverage: [[0.90, 0.02], [0.55, 0.30]],
    };
    const zPlans = zAllies.map(a => resolveRankedTeamGoal(a.bot, null, zEng, zFrame, zG));

    return {
      towerMove: [t.actor.intent.move.x, t.actor.intent.move.z],
      rmFire: rm.actor.intent.fire,
      rmYaw: rm.brain.tailCalls.at(-1).yaw,
      clamRole: cPlan?.role,
      clamGoal: cPlan?.goal,
      zonePlans: zPlans.map(p => ({ role: p?.role, goal: p?.goal })),
    };
  }

  const worldA = runWorld([2, 0, -15], 100);
  const worldB = runWorld([18, 0, 18], 10);
  assert.deepEqual(worldA, worldB, 'all 4 ranked rule decisions must be invariant to hidden enemy true state');
});

test('J-Rainmaker-3: exact 12m clear non-combat lane selects full charge', () => {
  const { actor, brain } = makeBotHarness('rainmaker', 'carry', [0, 0, 12], {
    pos: [0, 0, 0], groundTeam: 0, ink: 100,
    ruleState: { carrier: '0:1', carrierTeam: 0, charge: { seconds: 0, firing: false } },
  });
  brain.steerMove = new Vec3(0, 0, 1);
  brain.update(1 / 60);
  assert.equal(brain._rmFullCharge, true, 'exactly 12.0m clear lane must use full charge');
  assert.equal(actor.intent.fire, true);
});

test('J-Rainmaker-4: short path paint waits for aim yaw to turn around a 90-degree corner before releasing', () => {
  const { actor, brain, engine } = makeBotHarness('rainmaker', 'carry', [9, 0, 0], {
    pos: [0, 0, 0], groundTeam: 0, ink: 100,
    ruleState: { carrier: '0:1', carrierTeam: 0, charge: { seconds: 0, firing: false } },
  });
  // Override _tail so aimYaw turns gradually (simulating real BotBrain aim spring) instead of snapping.
  const maxTurnPerSec = 4.0;
  brain._tail = function (dt, move, yaw, pitch, aimDist, wantMove) {
    this.tailCalls.push({ dt, move: { x: move.x, y: move.y, z: move.z }, yaw, pitch, aimDist, wantMove });
    this.a.intent.move.copy(move);
    const cur = Number.isFinite(this.a.aimYaw) ? this.a.aimYaw : 0;
    const diff = Math.atan2(Math.sin(yaw - cur), Math.cos(yaw - cur));
    const step = Math.sign(diff) * Math.min(Math.abs(diff), maxTurnPerSec * dt);
    this.a.aimYaw = cur + step;
    this.a.aimPitch = pitch;
  };
  // Start facing +Z (0 rad), then turn 90 deg right toward +X (PI/2).
  actor.aimYaw = 0; actor.yaw = 0;
  brain.steerMove = new Vec3(1, 0, 0);
  // Charge already reached 20/60s, but aimYaw is still facing +Z (90 deg off): must keep holding fire.
  engine.rule.state.charge = { seconds: 20 / 60, firing: true };
  brain._rmFullCharge = false;
  brain.update(1 / 60);
  assert.equal(actor.intent.fire, true, 'holds fire past 20F while aimYaw is still 90 deg off the new path');
  // Once aimYaw turns within tolerance of +X (PI/2), releases fire to paint along the new path.
  actor.aimYaw = Math.PI / 2 - 0.1;
  brain.update(1 / 60);
  assert.equal(actor.intent.fire, false, 'releases fire once aimYaw aligns with the new corner path');
});

test('J-Retreat-Cover: ranked retreat stays active while holding safe own-ink cover, and exits on re-hit or visible threat', () => {
  const { actor, brain, G } = makeBotHarness('zones', 'defend', [0, 0, 0], {
    pos: [0, 0, 0], hp: 25, groundTeam: 1, ink: 80, lastDamage: 0.5,
    physics: { los: () => false },
  });
  brain.nativeMode = 'retreat';
  brain.retreatT = 1.2;
  brain.path = null;
  brain.pi = 0;
  brain._retreatHoldingCover = true;
  brain._perception = {
    hasTarget: true, visible: false,
    pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 },
  };
  brain.update(1 / 60);
  assert.equal(brain.mode, 'retreat', 'safe cover-holding retreat must not be aborted merely because path is null');
  assert.ok(brain.retreatT > 0, 'retreat timer preserved while holding safe cover');

  // Enemy reappears (visible: true) -> cover hold breaks and ranked rejects pathless retreat.
  brain._perception.visible = true;
  brain.update(1 / 60);
  assert.equal(brain._retreatHoldingCover, false, 'visible enemy clears safe cover hold');
  assert.notEqual(brain.mode, 'retreat', 'pathless retreat exits when enemy becomes visible');

  // Re-establish safe cover hold, then trigger fresh re-hit (lastDamage < 0.45) -> clears cover hold.
  brain.nativeMode = 'retreat';
  brain.mode = 'retreat';
  brain.retreatT = 1.2;
  brain.path = null;
  brain.pi = 0;
  brain._retreatHoldingCover = true;
  brain._perception.visible = false;
  actor.lastDamage = 0.2;
  brain.update(1 / 60);
  assert.equal(brain._retreatHoldingCover, false, 'fresh re-hit clears safe cover hold');
});
