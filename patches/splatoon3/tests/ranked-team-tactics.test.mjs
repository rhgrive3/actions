import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, resolveRankedTeamGoal, revalidateClamPassGoal, weaponMeta, getNavCache } from '../runtime/ranked/team-tactics.mjs';

function makeActor(idNum, team, slot, weaponCfg = {}, pos = [0, 0, 0], extra = {}) {
  return {
    nid: idNum,
    team,
    slot,
    alive: true,
    hp: 100,
    ink: 100,
    pos: { x: pos[0], y: pos[1], z: pos[2] },
    vel: { x: 0, y: 0, z: 0 },
    weapon: { kind: 'shooter', range: 12, weight: 'middle', ...weaponCfg },
    specialReady: () => false,
    ...extra,
  };
}

function makeBrain(actor) {
  return {
    a: actor,
    target: null,
    seeTimer: 0,
    hasLastSeen: false,
    lastSeenPos: { x: 0, y: 0, z: 0 },
  };
}

function makeNav() {
  const nodes = [];
  let id = 0;
  for (let x = -20; x <= 20; x += 2.5) {
    for (let z = -20; z <= 20; z += 2.5) {
      const isHigh = (Math.abs(x) >= 7.5 && Math.abs(x) <= 12.5 && Math.abs(z) <= 5);
      const y = isHigh ? 2.5 : 0;
      const zone = z < -18 ? 0 : z > 18 ? 1 : -1;
      nodes.push({ id: id++, x, y, z, zone, nb: [] });
    }
  }
  const validIds = nodes.map(n => n.id);
  return {
    nodes,
    validIds,
    nearest(p) {
      let best = -1;
      let bd = Infinity;
      for (const n of nodes) {
        const d = (n.x - p.x) ** 2 + (n.y - p.y) ** 2 + (n.z - p.z) ** 2;
        if (d < bd) { bd = d; best = n.id; }
      }
      return best;
    },
  };
}

function makeRankedSetup(mode = 'zones', opts = {}) {
  const allies = opts.allies || [
    makeActor(1, 0, 0, { kind: 'charger', rangeMax: 24, weight: 'middle' }, [-4, 0, -10]),
    makeActor(2, 0, 1, { kind: 'shooter', range: 12, weight: 'middle' }, [0, 0, -8]),
    makeActor(3, 0, 2, { kind: 'dualies', range: 9.5, weight: 'light' }, [4, 0, -9]),
    makeActor(4, 0, 3, { kind: 'roller', range: 6, weight: 'light' }, [-2, 0, -6]),
  ];
  const enemies = opts.enemies || [
    makeActor(11, 1, 0, { kind: 'shooter', range: 12 }, [0, 0, 12]),
    makeActor(12, 1, 1, { kind: 'charger', rangeMax: 24 }, [5, 0, 14]),
    makeActor(13, 1, 2, { kind: 'roller', range: 6 }, [-5, 0, 10]),
    makeActor(14, 1, 3, { kind: 'splatling', range: 18 }, [2, 0, 15]),
  ];
  const allActors = [...allies, ...enemies];
  const nav = opts.nav === undefined ? makeNav() : opts.nav;
  const G = {
    actors: allActors,
    nav,
    time: 0,
    level: { spawnPads: [{ x: 0, y: 0, z: -20 }, { x: 0, y: 0, z: 20 }] },
    paint: { regionStats: (_x, _y, _z, _r, _t, out = {}) => Object.assign(out, { own: 0.3, enemy: 0.3, empty: 0.4, n: 10 }) },
  };
  const frame = {
    actors: allActors.map(a => ({
      id: String(a.nid),
      team: a.team,
      slot: a.slot,
      pos: [a.pos.x, a.pos.y, a.pos.z],
      vel: [a.vel.x, a.vel.y, a.vel.z],
      alive: a.alive,
    })),
    blocked: opts.blocked || (() => false),
  };
  const state = opts.state || (
    mode === 'zones' ? { controllingTeam: -1, zones: [{ team: -1 }] } :
      mode === 'tower' ? { position: [0, 0, 0], controllingTeam: -1, riders: [0, 0], checkpointCleared: [[false], [false]] } :
        mode === 'rainmaker' ? { pos: [0, 0, 0], carrier: null, carrierTeam: null, barrier: { active: true }, checkpoint: { passed: [false, false] } } :
          { baskets: [{ barrierOpen: false }, { barrierOpen: false }], inventories: {}, clams: [] }
  );
  const engine = {
    mode,
    elapsed: 0,
    time: 300,
    overtime: false,
    counts: [100, 100],
    penalties: [0, 0],
    stage: {
      zones: [{ center: [0, 0, 0], size: [8, 8] }],
      tower: { path: [[0, 0, -15], [0, 0, 0], [0, 0, 15]], halfSize: 1.4 },
      rainmaker: { center: [0, 0, 0], goals: [[0, 0, 18], [0, 0, -18]] },
      clams: { goals: [[0, 0, 18], [0, 0, -18]], spawns: [[0, 0, 0]] },
    },
    rule: { state },
  };
  const brains = allies.map(makeBrain);
  return { allies, enemies, allActors, brains, engine, frame, G };
}

test('single-bot and minimal mock environments bypass cleanly with null', () => {
  const solo = makeActor(1, 0, 0);
  const brain = makeBrain(solo);
  const baseGoal = { pos: [5, 0, 5], action: 'paint' };
  const engine = { mode: 'zones', elapsed: 0, rule: { state: {} } };

  // Missing G.actors and G.nav (matches ranked-bots.test.mjs minimal setup)
  assert.equal(resolveRankedTeamGoal(brain, baseGoal, engine, { actors: [] }, { match: { ranked: engine } }), null);
  assert.equal(brain._rankedRole, undefined);

  // < 2 alive allies
  assert.equal(resolveRankedTeamGoal(brain, baseGoal, engine, { actors: [] }, { actors: [solo], nav: makeNav() }), null);
});

test('assigns distinct non-overlapping roles for 4-bot squad across all 4 modes', () => {
  for (const mode of ['zones', 'tower', 'rainmaker', 'clams']) {
    const { brains, engine, frame, G } = makeRankedSetup(mode);
    const baseGoal = { pos: [0, 0, 0], action: mode === 'zones' ? 'paint' : mode === 'tower' ? 'ride' : mode === 'rainmaker' ? 'barrier' : 'collect' };
    const results = brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));

    for (let i = 0; i < results.length; i++) {
      assert.ok(results[i], `${mode} bot ${i} must receive tactical result`);
      assert.ok(Object.values(ROLES).includes(results[i].role));
      assert.equal(brains[i]._rankedRole, results[i].role);
      assert.equal(brains[i]._rankedRoleSwitchReason, 'init');
    }

    const assignedRoles = results.map(r => r.role);
    // When not in full focus collapse, roles should cover distinct tactical duties
    assert.ok(new Set(assignedRoles).size >= 3, `${mode} should distribute bots across >= 3 distinct roles, got ${assignedRoles}`);
  }
});

test('respects weapon suitability and objective carrier priority', () => {
  // Tower: charger should strongly prefer ANCHOR_DEFEND or OBJECTIVE_PRIMARY over FLANK_PRESSURE
  const tower = makeRankedSetup('tower');
  const tRes = tower.brains.map(b => resolveRankedTeamGoal(b, { pos: [0, 0, 0], action: 'ride' }, tower.engine, tower.frame, tower.G));
  assert.notEqual(tRes[0].role, ROLES.FLANK_PRESSURE, 'charger should not be assigned flank duty');

  // Rainmaker: carrier must be assigned OBJECTIVE_PRIMARY
  const rm = makeRankedSetup('rainmaker', {
    state: { pos: [0, 0, 5], carrier: '3', carrierTeam: 0, barrier: { active: false }, checkpointsCleared: [0, 0] },
  });
  const rmRes = rm.brains.map(b => resolveRankedTeamGoal(b, { pos: [0, 0, 18], action: 'carry' }, rm.engine, rm.frame, rm.G));
  assert.equal(rmRes[2].role, ROLES.OBJECTIVE_PRIMARY, 'rainmaker carrier must hold OBJECTIVE_PRIMARY');

  // Clams: Power Clam holder must be assigned OBJECTIVE_PRIMARY
  const clams = makeRankedSetup('clams', {
    state: {
      baskets: [{ barrierOpen: false }, { barrierOpen: false }],
      inventories: { 4: { small: 0, power: true } },
      clams: [],
    },
  });
  const cRes = clams.brains.map(b => resolveRankedTeamGoal(b, { pos: [0, 0, 18], action: 'throw' }, clams.engine, clams.frame, clams.G));
  assert.equal(cRes[3].role, ROLES.OBJECTIVE_PRIMARY, 'power clam holder must hold OBJECTIVE_PRIMARY');
});

test('cache interval, hysteresis stability, and event-driven immediate invalidation', () => {
  const { allies, brains, engine, frame, G } = makeRankedSetup('zones');
  const baseGoal = { pos: [0, 0, 0], action: 'paint' };

  // Initial eval
  const r0 = brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  assert.equal(brains[0]._rankedRoleSwitchReason, 'init');

  // Within 0.30s cache window (no signature change): small HP change must NOT trigger recompute
  engine.elapsed = 0.15;
  allies[1].hp = 70;
  const r1 = brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  assert.deepEqual(r1.map(r => r.role), r0.map(r => r.role));
  assert.equal(brains[0]._rankedRoleSwitchReason, 'init');

  // After 0.30s timer expires: hysteresis keeps roles stable and switchReason becomes 'hold'
  engine.elapsed = 0.35;
  const r2 = brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  assert.deepEqual(r2.map(r => r.role), r0.map(r => r.role));
  for (const b of brains) assert.equal(b._rankedRoleSwitchReason, 'hold');

  // Immediate event invalidation: ally death (without waiting 0.30s)
  engine.elapsed = 0.40;
  allies[2].alive = false;
  frame.actors[2].alive = false;
  const r3 = [brains[0], brains[1], brains[3]].map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  assert.ok(r3.length === 3);
  assert.ok([brains[0], brains[1], brains[3]].every(b => b._rankedRoleSwitchReason === 'hold' || b._rankedRoleSwitchReason === 'ally-delta'));

  // Immediate event invalidation: overtime entry
  engine.elapsed = 0.45;
  engine.overtime = true;
  const r4 = [brains[0], brains[1], brains[3]].map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  assert.equal(r4[0].focusMode, true);
  assert.ok([brains[0], brains[1], brains[3]].every(b => b._rankedRoleSwitchReason === 'hold' || b._rankedRoleSwitchReason === 'overtime'));

  // Immediate event invalidation: objective shift
  engine.elapsed = 0.50;
  engine.rule.state.controllingTeam = 1;
  resolveRankedTeamGoal(brains[0], baseGoal, engine, frame, G);
  assert.ok(['hold', 'objective-shift'].includes(brains[0]._rankedRoleSwitchReason));

  // Immediate event invalidation: crisis (enemy count <= 25)
  engine.elapsed = 0.55;
  engine.counts[1] = 20;
  resolveRankedTeamGoal(brains[0], baseGoal, engine, frame, G);
  assert.ok(['hold', 'crisis'].includes(brains[0]._rankedRoleSwitchReason));
});

test('assignment is deterministic regardless of G.actors iteration order', () => {
  const s1 = makeRankedSetup('tower');
  const s2 = makeRankedSetup('tower');
  s2.G.actors = [s2.allies[3], s2.enemies[2], s2.allies[1], s2.allies[0], s2.enemies[0], s2.allies[2], s2.enemies[1], s2.enemies[3]];

  const baseGoal = { pos: [0, 0, 0], action: 'ride' };
  const res1 = s1.brains.map(b => resolveRankedTeamGoal(b, baseGoal, s1.engine, s1.frame, s1.G).role);
  const res2 = s2.brains.map(b => resolveRankedTeamGoal(b, baseGoal, s2.engine, s2.frame, s2.G).role);
  assert.deepEqual(res1, res2);
});

test('counterfactual shadow-enemy audit: hidden enemy pos/vel never leaks into role or goal decisions', () => {
  for (const mode of ['zones', 'tower', 'rainmaker', 'clams']) {
    const a = makeRankedSetup(mode);
    const b = makeRankedSetup(mode);

    // Wildly alter hidden enemy positions and velocities in setup B (seeTimer === 0, hasLastSeen === false)
    for (let i = 0; i < b.enemies.length; i++) {
      b.enemies[i].pos.x = 500 * (i + 1);
      b.enemies[i].pos.y = 50;
      b.enemies[i].pos.z = -500 * (i + 1);
      b.enemies[i].vel.x = 99;
      b.enemies[i].vel.z = -99;
    }
    for (const row of b.frame.actors) {
      if (row.team === 1) {
        row.pos = [999, 50, -999];
        row.vel = [99, 0, -99];
      }
    }

    const baseGoal = { pos: [0, 0, 0], action: mode === 'zones' ? 'paint' : mode === 'tower' ? 'ride' : mode === 'rainmaker' ? 'barrier' : 'collect' };
    const outA = a.brains.map(br => resolveRankedTeamGoal(br, baseGoal, a.engine, a.frame, a.G));
    const outB = b.brains.map(br => resolveRankedTeamGoal(br, baseGoal, b.engine, b.frame, b.G));

    assert.deepEqual(outA, outB, `${mode}: hidden enemy pos/vel must not alter any role or goal`);
  }
});

test('weaponMeta classifies anchor, short-range, and support weapons cleanly', () => {
  assert.equal(weaponMeta({ weapon: { kind: 'charger', rangeMax: 26 } }).isAnchor, true);
  assert.equal(weaponMeta({ weapon: { kind: 'dualies', range: 9 } }).isShortRange, true);
  assert.equal(weaponMeta({ weapon: { kind: 'brella', range: 11 } }).isSupport, true);
});

test('findFlankNode handles 3D axisDir [0, 0, 1] without collapsing Z to Y', () => {
  const nav = makeNav();
  const nc = getNavCache(nav);
  const rightFlank = nc.findFlankNode([0, 0, 0], [0, 0, 1], 1, 5, 20, null);
  const leftFlank = nc.findFlankNode([0, 0, 0], [0, 0, 1], -1, 5, 20, null);
  assert.ok(rightFlank && leftFlank, 'both 3D flanks must resolve');
  assert.ok(rightFlank[0] < -1 && leftFlank[0] > 1, `expected opposite X flanks for +Z axis, got ${rightFlank} and ${leftFlank}`);
});

test('call-order invariance: brains[3] first vs brains[0] first with distinct per-bot baseGoals', () => {
  const s1 = makeRankedSetup('clams');
  const s2 = makeRankedSetup('clams');
  const perBotGoal = (row) => ({ pos: [Number(row.id) * 2, 0, 5], action: 'collect' });
  s1.engine.rule.botGoal = perBotGoal;
  s2.engine.rule.botGoal = perBotGoal;

  const out1 = s1.brains.map((b, i) => resolveRankedTeamGoal(b, { pos: [(i + 1) * 2, 0, 5], action: 'collect' }, s1.engine, s1.frame, s1.G));
  const out2Rev = [3, 2, 1, 0].map(i => resolveRankedTeamGoal(s2.brains[i], { pos: [(i + 1) * 2, 0, 5], action: 'collect' }, s2.engine, s2.frame, s2.G));
  const out2 = [out2Rev[3], out2Rev[2], out2Rev[1], out2Rev[0]];
  assert.deepEqual(out1, out2);
});

test('clams signature reacts immediately to 6+ small clams and public enemy power clam threat', () => {
  const { allies, enemies, brains, engine, frame, G } = makeRankedSetup('clams');
  const baseGoal = { pos: [0, 0, 0], action: 'collect' };
  resolveRankedTeamGoal(brains[0], baseGoal, engine, frame, G);
  assert.equal(brains[0]._rankedRoleSwitchReason, 'init');

  // Crossing 6 small clams within 0.30s window triggers immediate objective-shift recompute
  engine.elapsed = 0.05;
  engine.rule.state.inventories['2'] = { small: 6, power: false };
  const r6 = brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  assert.ok(r6.some(Boolean));
  assert.ok(brains.some(b => b._rankedRoleSwitchReason === 'objective-shift' || b._rankedRoleSwitchReason === 'hold'));

  // Enemy public Power Clam within 26m of own basket (-18) triggers crisis
  engine.elapsed = 0.10;
  engine.rule.state.inventories['11'] = { small: 0, power: true };
  enemies[0].pos = { x: 0, y: 0, z: -10 };
  frame.actors[4].pos = [0, 0, -10];
  brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  assert.ok(brains.some(b => b._rankedRoleSwitchReason === 'crisis' || b._rankedRoleSwitchReason === 'hold'));
});

test('integrated bots-path shadow-enemy audit: duelMaxDist and suppressAdvanceDuel never leak hidden enemy state', () => {
  for (const mode of ['zones', 'tower', 'rainmaker', 'clams']) {
    const a = makeRankedSetup(mode);
    const b = makeRankedSetup(mode);
    for (let i = 0; i < b.enemies.length; i++) {
      b.enemies[i].pos = { x: -300, y: 20, z: 300 };
      b.enemies[i].vel = { x: -50, y: 0, z: 50 };
      b.frame.actors[4 + i].pos = [-300, 20, 300];
      b.frame.actors[4 + i].vel = [-50, 0, 50];
    }
    const baseGoal = { pos: [0, 0, 0], action: mode === 'zones' ? 'paint' : mode === 'tower' ? 'ride' : mode === 'rainmaker' ? 'barrier' : 'collect' };
    const resA = a.brains.map(br => resolveRankedTeamGoal(br, baseGoal, a.engine, a.frame, a.G));
    const resB = b.brains.map(br => resolveRankedTeamGoal(br, baseGoal, b.engine, b.frame, b.G));
    assert.deepEqual(resA.map(r => ({ role: r.role, duelMaxDist: r.duelMaxDist, suppressAdvanceDuel: r.suppressAdvanceDuel, goal: r.goal })),
      resB.map(r => ({ role: r.role, duelMaxDist: r.duelMaxDist, suppressAdvanceDuel: r.suppressAdvanceDuel, goal: r.goal })));
  }
});

test('Rainmaker checkpoint transition invalidates the tactical cache within its refresh interval', () => {
  const { brains, engine, frame, G } = makeRankedSetup('rainmaker');
  const baseGoal = {pos:[0,0,0],action:'barrier'};
  resolveRankedTeamGoal(brains[0], baseGoal, engine, frame, G);
  assert.equal(brains[0]._rankedRoleSwitchReason,'init');
  engine.elapsed = 0.05;
  engine.rule.state.checkpoint.passed[0] = true;
  resolveRankedTeamGoal(brains[0], baseGoal, engine, frame, G);
  assert.equal(brains[0]._rankedRoleSwitchReason,'objective-shift');
});

test('Zones non-primary roles use defend (no raw 7.5m paint-steer falls) and ownControlled keeps 4-role spread when enemyCount<=25', () => {
  const { brains, engine, frame, G } = makeRankedSetup('zones');
  engine.counts = [40, 15];
  engine.rule.state.controllingTeam = 0;
  const baseGoal = { pos: [0, 0, 0], action: 'paint' };
  const plans = brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  assert.equal(plans.every(p => p && !p.focusMode), true, 'ownControlled must not trigger focusMode clumping');
  for (const plan of plans) {
    if (plan.role !== ROLES.OBJECTIVE_PRIMARY) {
      assert.equal(plan.goal.action, 'defend', `non-primary role ${plan.role} should use defend`);
    }
  }
});

test('Zones 2-zone single-capture invalidates cache immediately and retains 1 defender on owned zone', () => {
  const { brains, engine, frame, G } = makeRankedSetup('zones');
  const twoZones = [
    { center: [-10, 0, 10], size: [6, 6] },
    { center: [10, 0, 10], size: [6, 6] },
  ];
  engine.stage.zones = twoZones;
  engine.rule.zones = twoZones;
  engine.rule.state.zones = [{ team: -1 }, { team: -1 }];
  const baseGoal = { pos: [0, 0, 0], action: 'paint' };
  resolveRankedTeamGoal(brains[0], baseGoal, engine, frame, G);
  assert.equal(brains[0]._rankedRoleSwitchReason, 'init');

  engine.elapsed = 0.05;
  engine.rule.state.zones = [{ team: 0 }, { team: -1 }];
  const plans = brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  assert.equal(brains[0]._rankedRoleSwitchReason, 'objective-shift');
  const anchorPlan = plans.find(p => p.role === ROLES.ANCHOR_DEFEND);
  assert.ok(anchorPlan, 'should assign an ANCHOR_DEFEND');
  assert.ok(anchorPlan.goal.pos[0] < 0, `ANCHOR_DEFEND should guard owned zone (x<0), got x=${anchorPlan.goal.pos[0]}`);
});

test('Tower mounted rider gets full weapon-range duelMaxDist and enemy-riding vanguard intercepts ahead toward own spawn', () => {
  const { allies, brains, engine, frame, G } = makeRankedSetup('tower');
  engine.rule.state.position = [0, 1, 0];
  engine.rule.state.riders = [1, 0];
  allies[0].pos = { x: 0, y: 1.5, z: 0 };
  const baseGoal = { pos: [0, 1, 0], action: 'ride' };
  const plans = brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  const riderPlan = plans[0];
  assert.equal(riderPlan.role, ROLES.OBJECTIVE_PRIMARY);
  assert.ok(riderPlan.duelMaxDist >= 10, `mounted rider duelMaxDist should be >=10, got ${riderPlan.duelMaxDist}`);

  // Enemy riding: tower advances toward Team 0 spawn (-Z); VANGUARD_ESCORT should intercept on -Z side.
  engine.elapsed = 0.05;
  engine.rule.state.riders = [0, 1];
  allies[0].pos = { x: -4, y: 0, z: -8 };
  const defPlans = brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  const vanguard = defPlans.find(p => p.role === ROLES.VANGUARD_ESCORT);
  assert.ok(vanguard, 'should assign VANGUARD_ESCORT');
  assert.ok(vanguard.goal.pos[2] <= 0.5, `enemy-riding VANGUARD_ESCORT should intercept toward own spawn (z<=0.5), got z=${vanguard.goal.pos[2]}`);
});

test('Tower 2D checkpointProgress invalidates cache immediately and ride goal tracks live tower position', () => {
  const { brains, engine, frame, G } = makeRankedSetup('tower');
  engine.rule.state.checkpointCleared = [[false], [false]];
  engine.rule.state.checkpointProgress = [[0], [0]];
  engine.rule.state.checkpointIndex = [0, 0];
  engine.rule.state.position = [0, 1, 0];
  const baseGoal = { pos: [0, 1, 0], action: 'ride' };
  resolveRankedTeamGoal(brains[0], baseGoal, engine, frame, G);
  assert.equal(brains[0]._rankedRoleSwitchReason, 'init');

  // Move tower within cache interval (no signature change): ride goal.pos must still track live position
  engine.elapsed = 0.05;
  engine.rule.state.position = [0, 1, 4.5];
  const movedPlans = brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  const rider = movedPlans.find(p => p.goal.action === 'ride');
  assert.ok(rider, 'should have a ride goal');
  assert.equal(rider.goal.pos[2], 4.5);

  // Checkpoint progress starts (2D array) within cache interval -> immediate invalidation
  engine.elapsed = 0.10;
  engine.rule.state.checkpointProgress = [[0.5], [0]];
  resolveRankedTeamGoal(brains[0], baseGoal, engine, frame, G);
  assert.equal(brains[0]._rankedRoleSwitchReason, 'objective-shift');
});

test('Rainmaker respawnRemaining > 0 pre-positions safely instead of charging onto unpickable Rainmaker', () => {
  const { brains, engine, frame, G } = makeRankedSetup('rainmaker');
  engine.rule.state.barrier = { active: false, team: -1, health: 0 };
  engine.rule.state.carrier = null;
  engine.rule.state.respawnRemaining = 2.0;
  const baseGoal = { pos: [0, 0, 0], action: 'carry' };
  const plans = brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  assert.equal(plans.every(p => p.goal.action === 'defend'), true, 'respawning Rainmaker must use defend pre-positioning');

  engine.elapsed = 0.05;
  engine.rule.state.respawnRemaining = 0;
  const readyPlans = brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  assert.equal(brains[0]._rankedRoleSwitchReason, 'objective-shift');
  assert.equal(readyPlans.some(p => p.goal.action === 'carry'), true, 'once pickable, primary should pick up');
});

test('Clams selectDistributedClam prunes raycasts and revalidateClamPassGoal falls back safely', () => {
  const { allies, brains, engine, frame, G } = makeRankedSetup('clams');
  engine.rule.state.clams = Array.from({ length: 40 }, (_, i) => ({
    id: i + 1,
    kind: 'small',
    team: -1,
    grounded: true,
    pos: [(i % 8) * 3 - 10, 0, Math.floor(i / 8) * 4 - 8],
  }));
  let blockedCalls = 0;
  frame.blocked = () => { blockedCalls++; return false; };
  const baseGoal = { pos: [0, 0, 0], action: 'collect' };
  brains.map(b => resolveRankedTeamGoal(b, baseGoal, engine, frame, G));
  assert.ok(blockedCalls < 120, `expected pruned raycast calls < 120 across 4 bots × 40 clams, got ${blockedCalls}`);

  // Pass revalidation when recipient moved away and baseGoal is also a pass must fall back to collect, not null
  const stalePass = { pos: [5, 0, 5], action: 'throw', aim: [5, 0, 5], pass: true, passTo: '999' };
  const fallback = revalidateClamPassGoal(allies[0], stalePass, stalePass, engine, G);
  assert.ok(fallback && fallback.action === 'collect', 'stale pass should fall back to collect when grounded clams exist');
});

test('R1 regression: sameTickHit detects adjacent actor death without bitmask collision', () => {
  const nav = makeNav();
  const team0 = [
    makeActor('t0_0', 0, 0, { kind: 'shooter', range: 12 }, [-6, 0, -6]),
    makeActor('t0_1', 0, 1, { kind: 'roller', range: 6 }, [-2, 0, -6]),
    makeActor('t0_2', 0, 2, { kind: 'shooter', range: 11 }, [2, 0, -6]),
    makeActor('t0_3', 0, 3, { kind: 'charger', rangeMax: 24 }, [6, 0, -6]),
  ];
  const team1 = [
    makeActor('t1_0', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, 20]),
  ];
  const G = { actors: [...team0, ...team1], nav, time: 5.0 };
  const engine = {
    mode: 'zones',
    elapsed: 5.0,
    revision: 10,
    counts: [100, 100],
    overtime: false,
    stage: { zones: { zones: [{ center: [0, 0, 0], halfX: 4, halfZ: 4 }] } },
    rule: { state: { controllingTeam: -1, zones: [{ team: -1, center: [0, 0, 0], halfX: 4, halfZ: 4 }] } },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const brain1 = makeBrain(team0[1]);
  const r1 = resolveRankedTeamGoal(brain1, null, engine, frame, G);
  assert.ok(r1);
  // Kill index 0 while index 1 remains alive at same frame/time (previously collided under i & 30)
  team0[0].alive = false;
  frame.actors[0].alive = false;
  const r2 = resolveRankedTeamGoal(brain1, null, engine, frame, G);
  assert.ok(r2);
  assert.equal(brain1._rankedRoleSwitchReason, 'ally-delta');
});

test('R1 regression: Tower reverse-rail corner intercept stays on-stage and _rankedOnTower=false is not mounted', () => {
  const nav = makeNav();
  const team0 = [
    makeActor('t0_0', 0, 0, { kind: 'shooter', range: 12 }, [10.2, 0, -2], { _rankedOnTower: false }),
    makeActor('t0_1', 0, 1, { kind: 'shooter', range: 12 }, [6, 0, -8]),
    makeActor('t0_2', 0, 2, { kind: 'roller', range: 6 }, [0, 0, -8]),
    makeActor('t0_3', 0, 3, { kind: 'charger', rangeMax: 24 }, [-6, 0, -10]),
  ];
  const team1 = [makeActor('t1_0', 1, 0, { kind: 'shooter', range: 12 }, [10, 0, -2])];
  const G = { actors: [...team0, ...team1], nav, time: 10.0 };
  const engine = {
    mode: 'tower',
    elapsed: 10.0,
    counts: [100, 70],
    overtime: false,
    stage: {
      tower: {
        halfSize: 1.4,
        // 90-degree bent rail: Team 0 forward is West (-X), enemy advance toward Team 0 spawn is South (-Z)
        path: [[10, 0, -14], [10, 0, -2], [-2, 0, -2], [-14, 0, -2]],
      },
    },
    rule: {
      state: {
        position: [10, 0, -2],
        riders: [0, 1],
        controllingTeam: 1,
        checkpointIndex: [0, 0],
        checkpointCleared: [[false], [false]],
        checkpointProgress: [[0], [0]],
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const res = team0.map(a => resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G));
  const vanguard = res.find(r => r.role === ROLES.VANGUARD_ESCORT);
  assert.ok(vanguard?.goal?.pos);
  // Must intercept South toward [10, 0, -14] (z < -2), NOT East off-stage (x > 14)
  assert.ok(vanguard.goal.pos[2] < -2, `expected intercept south z < -2, got ${vanguard.goal.pos}`);
  assert.ok(vanguard.goal.pos[0] <= 14, `expected on-stage x <= 14, got ${vanguard.goal.pos}`);
  // t0_0 has _rankedOnTower=false; must take unmounted enemyRiders>0 clear-tower branch (aim set, duelMaxDist=10.2) rather than mounted branch (no aim, duelMaxDist=11.4)
  assert.ok(res[0]);
  assert.ok(Array.isArray(res[0].goal.aim), 't0_0 with _rankedOnTower=false must aim at enemy-occupied tower instead of mounted branch');
  assert.equal(res[0].duelMaxDist, 10.2, 't0_0 with _rankedOnTower=false must not receive mounted rider duelMaxDist=11.4');
});

test('R1 regression: Zones 2v0 enemy wipeout does not trigger cautiousRetake', () => {
  const nav = makeNav();
  const team0 = [
    makeActor('t0_0', 0, 0, { kind: 'shooter', range: 12 }, [-4, 0, -4]),
    makeActor('t0_1', 0, 1, { kind: 'charger', rangeMax: 24 }, [4, 0, -4]),
  ];
  const G = { actors: [...team0], nav, time: 12.0 };
  const engine = {
    mode: 'zones',
    elapsed: 12.0,
    counts: [100, 60],
    overtime: false,
    stage: { zones: { zones: [{ center: [0, 0, 0], halfX: 4, halfZ: 4 }] } },
    rule: { state: { controllingTeam: 1, zones: [{ team: 1, center: [0, 0, 0], halfX: 4, halfZ: 4 }] } },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const res = team0.map(a => resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G));
  assert.equal(res.filter(r => r.role === ROLES.OBJECTIVE_PRIMARY).length, 2, 'both survivors should push capture on 2v0');
});

test('R1 regression: Rainmaker enemyWinningBarrier evacuates bots inside blast radius with duelMaxDist=0', () => {
  const nav = makeNav();
  const team0 = [
    makeActor('t0_0', 0, 0, { kind: 'charger', rangeMax: 27 }, [0, 0, -3]),
    makeActor('t0_1', 0, 1, { kind: 'roller', range: 6 }, [2, 0, -3]),
    makeActor('t0_2', 0, 2, { kind: 'shooter', range: 12 }, [-2, 0, -3]),
    makeActor('t0_3', 0, 3, { kind: 'charger', rangeMax: 27 }, [0, 0, -14]),
  ];
  const G = { actors: [...team0], nav, time: 15.0 };
  const engine = {
    mode: 'rainmaker',
    elapsed: 15.0,
    counts: [100, 100],
    overtime: false,
    stage: { rainmaker: { goals: [[0, 0, 20], [0, 0, -20]] } },
    rule: {
      state: {
        position: [0, 0, 0],
        carrier: null,
        barrier: { active: true, team: 1, health: 180 },
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const rInsideCharger = resolveRankedTeamGoal(makeBrain(team0[0]), null, engine, frame, G);
  const rInsideRoller = resolveRankedTeamGoal(makeBrain(team0[1]), null, engine, frame, G);
  const rOutsideCharger = resolveRankedTeamGoal(makeBrain(team0[3]), null, engine, frame, G);
  assert.equal(rInsideCharger.duelMaxDist, 0, 'charger inside 7m blast radius must evacuate');
  assert.equal(rInsideCharger.suppressAdvanceDuel, false);
  assert.equal(rInsideCharger.goal._tacticalEvacuate, true);
  assert.equal(rInsideRoller.goal._tacticalEvacuate, true);
  assert.equal(rOutsideCharger.goal._tacticalEvacuate, undefined);
  assert.equal(rInsideRoller.duelMaxDist, 0, 'roller inside 7m blast radius must evacuate');
  assert.equal(rOutsideCharger.goal.action, 'barrier', 'charger safely outside 8.2m can keep shooting barrier');
});

test('R2 regression: Clams Power Clam carrier holds carry during pendingBreak and defenders hold own basket during own pendingBreak', () => {
  const nav = makeNav();
  const team0 = [
    makeActor('t0_0', 0, 0, { kind: 'shooter', range: 12 }, [0, 0, 10]),
    makeActor('t0_1', 0, 1, { kind: 'shooter', range: 12 }, [0, 0, -10]),
    makeActor('t0_2', 0, 2, { kind: 'roller', range: 6 }, [-4, 0, 0]),
    makeActor('t0_3', 0, 3, { kind: 'charger', rangeMax: 24 }, [4, 0, -14]),
  ];
  const G = { actors: [...team0], nav, time: 20.0 };
  const engine = {
    mode: 'clams',
    elapsed: 20.0,
    counts: [100, 100],
    overtime: false,
    stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
    rule: {
      state: {
        baskets: [
          { barrierOpen: false, pendingBreak: { remaining: 0.8 }, tucked: false, cooldown: 0, goal: [0, 0, 18] },
          { barrierOpen: false, pendingBreak: { remaining: 0.8 }, tucked: false, cooldown: 0, goal: [0, 0, -18] },
        ],
        inventories: {
          t0_0: { team: 0, small: 0, power: true },
          t0_1: { team: 0, small: 2, power: false },
          t0_2: { team: 0, small: 1, power: false },
          t0_3: { team: 0, small: 0, power: false },
        },
        clams: [{ id: 'c1', kind: 'small', grounded: true, pos: [6, 0, 4] }],
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const rCarrier = resolveRankedTeamGoal(makeBrain(team0[0]), null, engine, frame, G);
  assert.equal(rCarrier.goal.action, 'carry', 'second Power Clam carrier must wait in carry while attack basket is pendingBreak');
  const rAnchor = resolveRankedTeamGoal(makeBrain(team0[3]), null, engine, frame, G);
  assert.equal(rAnchor.role, ROLES.ANCHOR_DEFEND);
  assert.equal(rAnchor.goal.action, 'defend', 'anchor must stay on own basket defense during own pendingBreak');
});

test('R2 regression: revalidateClamPassGoal falls back when passer has 0 small clams left', () => {
  const passer = makeActor('t0_0', 0, 0, { kind: 'shooter', range: 12 }, [0, 0, 0]);
  const recipient = makeActor('t0_1', 0, 1, { kind: 'shooter', range: 12 }, [5, 0, 0]);
  const G = { actors: [passer, recipient] };
  const engine = {
    rule: {
      state: {
        inventories: {
          t0_0: { team: 0, small: 0, power: false },
          t0_1: { team: 0, small: 6, power: false },
        },
        clams: [{ id: 'c1', kind: 'small', grounded: true, pos: [2, 0, 3] }],
      },
    },
  };
  const out = revalidateClamPassGoal(passer, { pos: [5, 0, 0], action: 'throw', pass: true, passTo: 't0_1' }, null, engine, G);
  assert.equal(out.action, 'collect', '0-clam passer must not keep pass throw goal');
  assert.ok(!out.pass);
});

test('R3 regression: Zones overtime while ownControlled keeps 4-role defensive spread instead of clumping', () => {
  const team0 = [
    makeActor('z0', 0, 0, { kind: 'shooter', range: 12 }, [-2, 0, -4]),
    makeActor('z1', 0, 1, { kind: 'shooter', range: 13 }, [2, 0, -4]),
    makeActor('z2', 0, 2, { kind: 'roller', range: 8 }, [-4, 0, -6]),
    makeActor('z3', 0, 3, { kind: 'charger', range: 26 }, [0, 0, -14]),
  ];
  const G = { actors: [...team0, makeActor('e0', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, 14])], nav: makeNav(), time: 305.0 };
  const engine = {
    mode: 'zones',
    elapsed: 305.0,
    time: 0,
    counts: [40, 20],
    overtime: true,
    stage: { zones: [{ center: [0, 0, 0], size: [10, 10] }] },
    rule: {
      state: {
        controllingTeam: 0,
        zones: [{ owner: 0, center: [0, 0, 0], size: [10, 10] }],
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const results = team0.map(a => resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G));
  const roles = new Set(results.map(r => r.role));
  assert.equal(roles.size, 4, 'ownControlled overtime must keep 4-role defensive spread');
  assert.equal(results[0].focusMode, false, 'ownControlled overtime must not trigger focusMode clumping');
});

test('R3 regression: Clams ANCHOR_DEFEND with small clams stays on own basket defense when needDefense is true', () => {
  const team0 = [
    makeActor('c0', 0, 0, { kind: 'shooter', range: 12 }, [0, 0, 10]),
    makeActor('c1', 0, 1, { kind: 'shooter', range: 12 }, [3, 0, 8]),
    makeActor('c2', 0, 2, { kind: 'roller', range: 8 }, [-3, 0, 8]),
    makeActor('c3', 0, 3, { kind: 'charger', range: 26 }, [0, 0, -12]),
  ];
  const G = { actors: [...team0, makeActor('ce0', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, -16])], nav: makeNav(), time: 25.0 };
  const engine = {
    mode: 'clams',
    elapsed: 25.0,
    counts: [100, 100],
    overtime: false,
    stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
    rule: {
      state: {
        baskets: [
          { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, 18] },
          { barrierOpen: false, pendingBreak: { remaining: 0.7 }, tucked: false, cooldown: 0, goal: [0, 0, -18] },
        ],
        inventories: {
          c0: { team: 0, small: 3, power: false },
          c1: { team: 0, small: 2, power: false },
          c2: { team: 0, small: 2, power: false },
          c3: { team: 0, small: 2, power: false },
        },
        clams: [{ id: 'cl1', kind: 'small', grounded: true, pos: [6, 0, 4] }],
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const rAnchor = resolveRankedTeamGoal(makeBrain(team0[3]), null, engine, frame, G);
  assert.equal(rAnchor.role, ROLES.ANCHOR_DEFEND);
  assert.equal(rAnchor.goal.action, 'defend', 'ANCHOR_DEFEND holding small clams must defend own basket instead of dunking');
});

test('R3 regression: Clams tucked attack basket with stale pendingBreak does not trigger enemyBreaking dunk rush', () => {
  const team0 = [
    makeActor('t0', 0, 0, { kind: 'shooter', range: 12 }, [0, 0, 6]),
    makeActor('t1', 0, 1, { kind: 'shooter', range: 12 }, [3, 0, -6]),
    makeActor('t2', 0, 2, { kind: 'roller', range: 8 }, [-3, 0, -6]),
    makeActor('t3', 0, 3, { kind: 'charger', range: 26 }, [0, 0, -14]),
  ];
  const G = { actors: [...team0, makeActor('te0', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, -16])], nav: makeNav(), time: 30.0 };
  const engine = {
    mode: 'clams',
    elapsed: 30.0,
    counts: [100, 100],
    overtime: false,
    stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
    rule: {
      state: {
        baskets: [
          { barrierOpen: false, pendingBreak: { remaining: 0.4 }, tucked: true, cooldown: 0, goal: [0, 0, 18] },
          { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, -18] },
        ],
        inventories: {
          t0: { team: 0, small: 2, power: false },
          t1: { team: 0, small: 2, power: false },
          t2: { team: 0, small: 1, power: false },
          t3: { team: 0, small: 1, power: false },
        },
        clams: [{ id: 'cl2', kind: 'small', grounded: true, pos: [6, 0, 4] }],
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const results = team0.map(a => resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G));
  const defenders = results.filter(r => r.goal.action === 'defend');
  assert.ok(defenders.length >= 2, 'must assign 2 defenders (ANCHOR_DEFEND + VANGUARD_ESCORT) when own basket is open and attack basket is tucked');
  assert.ok(results.every(r => r.goal.action !== 'carry'), 'must not send small-clam holders to carry toward tucked attack basket');
});

test('Devin regression: Clams collect goal keeps exact clam coordinates instead of snapping to nav node', () => {
  const team0 = [
    makeActor('dc0', 0, 0, { kind: 'shooter', range: 12 }, [0, 0, 0]),
    makeActor('dc1', 0, 1, { kind: 'shooter', range: 12 }, [3, 0, 0]),
    makeActor('dc2', 0, 2, { kind: 'roller', range: 8 }, [-3, 0, 0]),
    makeActor('dc3', 0, 3, { kind: 'charger', range: 26 }, [0, 0, -10]),
  ];
  const G = {
    actors: [...team0, makeActor('de0', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, 20])],
    nav: {
      nodes: [{ id: 0, x: 3.5, y: 0, z: -19.5, nb: [] }],
      validIds: [0],
      nearest: () => 0,
    },
    time: 10.0,
  };
  const engine = {
    mode: 'clams',
    elapsed: 10.0,
    counts: [100, 100],
    overtime: false,
    stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
    rule: {
      state: {
        baskets: [
          { barrierOpen: false, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, 18] },
          { barrierOpen: false, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, -18] },
        ],
        inventories: { dc0: { team: 0, small: 0, power: false }, dc1: { team: 0, small: 0, power: false }, dc2: { team: 0, small: 0, power: false }, dc3: { team: 0, small: 0, power: false } },
        clams: [{ id: 'clam_exact', kind: 'small', grounded: true, pos: [3.2, 0, -20.0] }],
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const res = resolveRankedTeamGoal(makeBrain(team0[0]), null, engine, frame, G);
  assert.equal(res.goal.action, 'collect');
  assert.deepEqual(res.goal.pos, [3.2, 0, -20.0]);
});

test('Devin regression: Clams preserves ANCHOR_DEFEND slot when enemyOpen/enemyBreaking + needDefense with 2-3 alive allies', () => {
  for (const aliveCount of [2, 3]) {
    const team0 = Array.from({ length: aliveCount }, (_, i) =>
      makeActor(`da${i}`, 0, i, i === aliveCount - 1 ? { kind: 'charger', range: 26 } : { kind: 'shooter', range: 12 }, [0, 0, -6 + i * 2])
    );
    const enemy0 = makeActor('de_pwr', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, -15]);
    const G = { actors: [...team0, enemy0], nav: makeNav(), time: 45.0 };
    const engine = {
      mode: 'clams',
      elapsed: 45.0,
      counts: [100, 100],
      overtime: false,
      stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
      rule: {
        state: {
          baskets: [
            { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, 18] },
            { barrierOpen: false, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, -18] },
          ],
          inventories: {
            ...Object.fromEntries(team0.map(a => [a.nid, { team: 0, small: 3, power: false }])),
            de_pwr: { team: 1, small: 0, power: true },
          },
          clams: [],
        },
      },
    };
    const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
    const results = team0.map(a => resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G));
    assert.ok(results.some(r => r.role === ROLES.ANCHOR_DEFEND && r.goal.action === 'defend'),
      `must keep 1 ANCHOR_DEFEND defender when aliveCount=${aliveCount}`);
  }
});

test('Devin regression: Tower subtracts non-assignable own riders (human player) from bot rideSlots', () => {
  const bot1 = makeActor('tb1', 0, 1, { kind: 'shooter', range: 12 }, [0, 0, 4]);
  const bot2 = makeActor('tb2', 0, 2, { kind: 'roller', range: 8 }, [3, 0, 2]);
  const bot3 = makeActor('tb3', 0, 3, { kind: 'charger', range: 26 }, [0, 0, -8]);
  bot1.onTower = false; bot2.onTower = false; bot3.onTower = false;
  const human = makeActor('player', 0, 0, { kind: 'shooter', range: 12 }, [0, 1, 0]);
  human.isPlayer = true; human.onTower = true;
  const G = { actors: [human, bot1, bot2, bot3, makeActor('te0', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, 14])], nav: makeNav(), time: 20.0 };
  const engine = {
    mode: 'tower',
    elapsed: 20.0,
    counts: [100, 100],
    overtime: false,
    stage: { tower: { halfSize: 1.4, path: [[0, 0, -15], [0, 0, 0], [0, 0, 15]] } },
    rule: {
      state: {
        position: [0, 1, 0],
        riders: [1, 0],
        checkpointIndex: [0, 0],
        checkpointCleared: [[false], [false]],
        checkpointProgress: [[0], [0]],
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, onTower: a.onTower, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const results = [bot1, bot2, bot3].map(b => resolveRankedTeamGoal(makeBrain(b), null, engine, frame, G));
  assert.ok(results.every(r => r.role !== ROLES.OBJECTIVE_PRIMARY && r.goal.action !== 'ride'),
    'when human player already rides Tower in normal interval, all 3 bots must escort/flank/overwatch instead of riding');
});

test('Devin regression: Clams enemyOpen + needDefense with 2 allies assigns clam-holding charger to throw over empty shooter', () => {
  const charger = makeActor('dc_chg', 0, 0, { kind: 'charger', rangeMax: 26 }, [0, 0, 12]);
  const shooter = makeActor('dc_sht', 0, 1, { kind: 'shooter', range: 12 }, [0, 0, -14]);
  const enemy0 = makeActor('dc_enm', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, -15]);
  const G = { actors: [charger, shooter, enemy0], nav: makeNav(), time: 50.0 };
  const engine = {
    mode: 'clams',
    elapsed: 50.0,
    counts: [100, 100],
    overtime: false,
    stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
    rule: {
      state: {
        baskets: [
          { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, 18] },
          { barrierOpen: false, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, -18] },
        ],
        inventories: {
          dc_chg: { team: 0, small: 1, power: false },
          dc_sht: { team: 0, small: 0, power: false },
          dc_enm: { team: 1, small: 0, power: true },
        },
        clams: [{ id: 'cl_extra', kind: 'small', grounded: true, pos: [4, 0, 0] }],
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const rChg = resolveRankedTeamGoal(makeBrain(charger), null, engine, frame, G);
  const rSht = resolveRankedTeamGoal(makeBrain(shooter), null, engine, frame, G);
  assert.equal(rChg.role, ROLES.OBJECTIVE_PRIMARY);
  assert.equal(rChg.goal.action, 'throw');
  assert.equal(rSht.role, ROLES.ANCHOR_DEFEND);
  assert.equal(rSht.goal.action, 'defend');
});

test('PR #2097 regression: Clams both baskets open with hysteresis switches clam-holding charger from ANCHOR_DEFEND to OBJECTIVE_PRIMARY throw', () => {
  const charger = makeActor('dh_chg', 0, 0, { kind: 'charger', rangeMax: 26 }, [0, 0, 12]);
  const shooter = makeActor('dh_sht', 0, 1, { kind: 'shooter', range: 12 }, [0, 0, -14]);
  const enemy0 = makeActor('dh_enm', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, -15]);
  const G = { actors: [charger, shooter, enemy0], nav: makeNav(), time: 50.0 };
  const engine = {
    mode: 'clams',
    elapsed: 50.0,
    counts: [100, 100],
    overtime: false,
    stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
    rule: {
      state: {
        baskets: [
          { barrierOpen: false, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, 18] },
          { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, -18] },
        ],
        inventories: {
          dh_chg: { team: 0, small: 1, power: false },
          dh_sht: { team: 0, small: 0, power: false },
          dh_enm: { team: 1, small: 0, power: true },
        },
        clams: [{ id: 'cl_hyst', kind: 'small', grounded: true, pos: [4, 0, 0] }],
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const initChg = resolveRankedTeamGoal(makeBrain(charger), null, engine, frame, G);
  assert.equal(initChg.role, ROLES.ANCHOR_DEFEND);
  assert.equal(initChg.goal.action, 'defend');

  // Both baskets open after cache interval
  G.time = 50.35;
  engine.elapsed = 50.35;
  engine.rule.state.baskets[0].barrierOpen = true;
  const openChg = resolveRankedTeamGoal(makeBrain(charger), null, engine, frame, G);
  const openSht = resolveRankedTeamGoal(makeBrain(shooter), null, engine, frame, G);
  assert.equal(openChg.role, ROLES.OBJECTIVE_PRIMARY);
  assert.equal(openChg.goal.action, 'throw');
  assert.equal(openSht.role, ROLES.ANCHOR_DEFEND);
  assert.equal(openSht.goal.action, 'defend');
});

test('PR #2097 regression: Clams single survivor (nAllies === 1) cleanly returns null without crash', () => {
  const solo = makeActor('ds_chg', 0, 0, { kind: 'charger', rangeMax: 26 }, [0, 0, 12]);
  const enemy0 = makeActor('ds_enm', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, -15]);
  const G = { actors: [solo, enemy0], nav: makeNav(), time: 51.0 };
  const engine = {
    mode: 'clams',
    elapsed: 51.0,
    counts: [100, 100],
    overtime: false,
    stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
    rule: {
      state: {
        baskets: [
          { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, 18] },
          { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, -18] },
        ],
        inventories: {
          ds_chg: { team: 0, small: 1, power: false },
          ds_enm: { team: 1, small: 0, power: true },
        },
        clams: [],
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const res = resolveRankedTeamGoal(makeBrain(solo), null, engine, frame, G);
  assert.equal(res, null);
});

test('PR #2097 regression: Clams Power Clam holder with both baskets open + needDefense attacks while ally defends', () => {
  const carrier = makeActor('dp_chg', 0, 0, { kind: 'charger', rangeMax: 26 }, [0, 0, 12]);
  const ally = makeActor('dp_sht', 0, 1, { kind: 'shooter', range: 12 }, [0, 0, -14]);
  const enemy0 = makeActor('dp_enm', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, -15]);
  const G = { actors: [carrier, ally, enemy0], nav: makeNav(), time: 52.0 };
  const engine = {
    mode: 'clams',
    elapsed: 52.0,
    counts: [100, 100],
    overtime: false,
    stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
    rule: {
      state: {
        baskets: [
          { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, 18] },
          { barrierOpen: true, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, -18] },
        ],
        inventories: {
          dp_chg: { team: 0, small: 0, power: true },
          dp_sht: { team: 0, small: 2, power: false },
          dp_enm: { team: 1, small: 0, power: true },
        },
        clams: [],
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const rCarrier = resolveRankedTeamGoal(makeBrain(carrier), null, engine, frame, G);
  const rAlly = resolveRankedTeamGoal(makeBrain(ally), null, engine, frame, G);
  assert.equal(rCarrier.role, ROLES.OBJECTIVE_PRIMARY);
  assert.equal(rCarrier.goal.action, 'throw');
  assert.equal(rAlly.role, ROLES.ANCHOR_DEFEND);
  assert.equal(rAlly.goal.action, 'defend');
});

test('PR #2097 regression: Clams urgent defense (enemyCount<=25 + close enemy Power Clam) keeps ANCHOR_DEFEND and VANGUARD_ESCORT on defense', () => {
  const team0 = [
    makeActor('du_0', 0, 0, { kind: 'shooter', range: 12 }, [0, 0, -4]),
    makeActor('du_1', 0, 1, { kind: 'roller', range: 7 }, [4, 0, -6]),
    makeActor('du_2', 0, 2, { kind: 'shooter', range: 12 }, [-4, 0, -8]),
    makeActor('du_3', 0, 3, { kind: 'charger', rangeMax: 26 }, [0, 0, -14]),
  ];
  const enemy0 = makeActor('du_enm', 1, 0, { kind: 'shooter', range: 12 }, [0, 0, -10]);
  const G = { actors: [...team0, enemy0], nav: makeNav(), time: 53.0 };
  const engine = {
    mode: 'clams',
    elapsed: 53.0,
    counts: [100, 20],
    overtime: false,
    stage: { clams: { goals: [[0, 0, 18], [0, 0, -18]] } },
    rule: {
      state: {
        baskets: [
          { barrierOpen: false, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, 18] },
          { barrierOpen: false, pendingBreak: null, tucked: false, cooldown: 0, goal: [0, 0, -18] },
        ],
        inventories: {
          du_0: { team: 0, small: 1, power: false },
          du_1: { team: 0, small: 0, power: false },
          du_2: { team: 0, small: 0, power: false },
          du_3: { team: 0, small: 1, power: false },
          du_enm: { team: 1, small: 0, power: true },
        },
        clams: [{ id: 'cl_urg', kind: 'small', grounded: true, pos: [2, 0, 2] }],
      },
    },
  };
  const frame = { actors: G.actors.map(a => ({ id: a.nid, team: a.team, alive: a.alive, pos: [a.pos.x, a.pos.y, a.pos.z] })) };
  const results = team0.map(a => resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G));
  const anchor = results.find(r => r.role === ROLES.ANCHOR_DEFEND);
  const vanguard = results.find(r => r.role === ROLES.VANGUARD_ESCORT);
  assert.ok(anchor && anchor.goal.action === 'defend', 'ANCHOR_DEFEND must defend under defenseUrgent');
  assert.ok(vanguard && vanguard.goal.action === 'defend', 'VANGUARD_ESCORT must also defend under defenseUrgent');
  assert.equal(anchor.focusMode, true);
});


test('HeyDeer regression: mixed human/bot Clams team reserves a bot for defense', () => {
  const human = makeActor('mix-human', 0, 0, {}, [0, 0, 8], { isLocal: true, isBot: false, bot: null });
  const bots = [makeActor('mix-a', 0, 1, {}, [0, 0, 12]),
    makeActor('mix-b', 0, 2, {}, [2, 0, 10]),
    makeActor('mix-c', 0, 3, { kind: 'charger', rangeMax: 26 }, [0, 0, -12])];
  const enemy = makeActor('mix-enemy', 1, 0, {}, [0, 0, -15]);
  const { G, engine, frame } = makeRankedSetup('clams', {
    allies: [human, ...bots], enemies: [enemy],
    state: {
      baskets: [{ barrierOpen: true, goal: [0, 0, 18] }, { barrierOpen: true, goal: [0, 0, -18] }],
      inventories: {
        'mix-human': { team: 0, small: 0, power: false },
        'mix-a': { team: 0, small: 2, power: false },
        'mix-b': { team: 0, small: 2, power: false },
        'mix-c': { team: 0, small: 0, power: false },
        'mix-enemy': { team: 1, small: 0, power: true },
      }, clams: [],
    },
  });
  const plans = bots.map(a => resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G));
  assert.equal(plans.filter(p => p?.role === ROLES.ANCHOR_DEFEND && p.goal.action === 'defend').length, 1);
  assert.equal(plans.filter(p => p?.role === ROLES.OBJECTIVE_PRIMARY).length, 2);
});

test('HeyDeer regression: dropping to one living bot clears obsolete role telemetry', () => {
  const a = makeActor('solo-a', 0, 0);
  const b = makeActor('solo-b', 0, 1);
  const { G, engine, frame } = makeRankedSetup('zones', { allies: [a, b] });
  const brain = makeBrain(a);
  assert.ok(resolveRankedTeamGoal(brain, null, engine, frame, G));
  assert.ok(brain._rankedRole);
  b.alive = false;
  assert.equal(resolveRankedTeamGoal(brain, null, engine, frame, G), null);
  assert.equal(brain._rankedRole, undefined);
  assert.equal(brain._rankedFocusMode, undefined);
  assert.equal(brain._rankedRoleSwitchReason, undefined);
});

test('PR #2097 regression: Clams 7-small bot verifies botGoalRoute on 8th clam even when unblocked', () => {
  const a = makeActor('c7-a', 0, 0, {}, [0, 0, 0]);
  const b = makeActor('c7-b', 0, 1, {}, [10, 0, -10]);
  const enemy = makeActor('c7-e', 1, 0, {}, [0, 0, 20]);
  const routeCalls = [];
  const { G, engine, frame } = makeRankedSetup('clams', {
    allies: [a, b], enemies: [enemy],
    state: {
      baskets: [{ barrierOpen: false, goal: [0, 0, 18] }, { barrierOpen: false, goal: [0, 0, -18] }],
      inventories: {
        'c7-a': { team: 0, small: 7, power: false },
        'c7-b': { team: 0, small: 0, power: false },
        'c7-e': { team: 1, small: 0, power: false },
      },
      clams: [
        { id: 'unreach-8', kind: 'small', grounded: true, pos: [4, 0, 0] },
        { id: 'reach-8', kind: 'small', grounded: true, pos: [8, 0, 0] },
      ],
    },
  });
  frame.blocked = () => false; // Clear LOS to both clams (e.g. across a chasm)
  frame.botGoalRoute = (_row, pos) => {
    routeCalls.push(pos[0]);
    return pos[0] > 6;
  };
  const plan = resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G);
  assert.ok(plan?.goal);
  assert.equal(plan.goal.action, 'collect');
  assert.equal(plan.goal.pos[0], 8, 'must reject unroutable 8th clam even when unblocked and pick routable clam');
  assert.ok(routeCalls.includes(4) && routeCalls.includes(8));
});

test('PR #2097 regression: Clams failed route on one clam does not falsely exclude sibling clam sharing the same nav node', () => {
  const a = makeActor('sib-a', 0, 0, {}, [0, 0, 0]);
  const b = makeActor('sib-b', 0, 1, {}, [14, 0, -14]);
  const enemy = makeActor('sib-e', 1, 0, {}, [0, 0, 20]);
  const { G, engine, frame } = makeRankedSetup('clams', {
    allies: [a, b], enemies: [enemy],
    state: {
      baskets: [{ barrierOpen: false, goal: [0, 0, 18] }, { barrierOpen: false, goal: [0, 0, -18] }],
      inventories: {
        'sib-a': { team: 0, small: 2, power: false },
        'sib-b': { team: 0, small: 0, power: false },
        'sib-e': { team: 1, small: 0, power: false },
      },
      clams: [
        // Both clams snap to the exact same nav node, but clam-bad has failed terminal foothold while clam-good is reachable.
        { id: 'clam-bad', kind: 'small', grounded: true, pos: [0.0, 0, 3.0] },
        { id: 'clam-good', kind: 'small', grounded: true, pos: [0.2, 0, 3.4] },
      ],
    },
  });
  G.nav.nearest = () => 0; // Force identical nav node for both clams
  frame.blocked = () => true;
  const checked = [];
  frame.botGoalRoute = (_row, pos) => {
    checked.push(pos[2]);
    return pos[2] >= 3.3;
  };
  const plan = resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G);
  assert.equal(plan?.goal?.action, 'collect');
  assert.equal(plan?.goal?.pos?.[2], 3.4, 'sibling clam on the same nav node must still be evaluated and selected');
  assert.equal(a._rankedClamId, 'clam-good');
  assert.ok(checked.includes(3.0) && checked.includes(3.4));
});

test('PR #2097 regression: Clams 3rd+ clam selection respects ally reservations without calling reservation-blind ClamsRule.botGoal', () => {
  const a = makeActor('res-a', 0, 0, {}, [0, 0, 0]);
  const b = makeActor('res-b', 0, 1, {}, [0.2, 0, 0]);
  const enemy = makeActor('res-e', 1, 0, {}, [0, 0, 20]);
  const { G, engine, frame } = makeRankedSetup('clams', {
    allies: [a, b], enemies: [enemy],
    state: {
      baskets: [{ barrierOpen: false, goal: [0, 0, 18] }, { barrierOpen: false, goal: [0, 0, -18] }],
      inventories: {
        'res-a': { team: 0, small: 2, power: false },
        'res-b': { team: 0, small: 2, power: false },
        'res-e': { team: 1, small: 0, power: false },
      },
      clams: [
        { id: 'blk-1', kind: 'small', grounded: true, pos: [0, 0, 2.5] },
        { id: 'blk-2', kind: 'small', grounded: true, pos: [0, 0, 5.0] },
        { id: 'blk-3', kind: 'small', grounded: true, pos: [0, 0, 7.5] },
        { id: 'blk-4', kind: 'small', grounded: true, pos: [0, 0, 9.0] },
      ],
    },
  });
  frame.blocked = () => true;
  let fallbackCalls = 0;
  frame.botGoalRoute = (_row, pos) => pos[2] >= 7.5;
  engine.rule.botGoal = () => {
    fallbackCalls++;
    return { pos: [0, 0, 7.5], action: 'collect', clamId: 'blk-3' };
  };
  const planA = resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G);
  const planB = resolveRankedTeamGoal(makeBrain(b), null, engine, frame, G);
  assert.equal(fallbackCalls, 0, 'selectDistributedClam must resolve 3rd+ clams directly without reservation-blind ClamsRule.botGoal fallback');
  assert.equal(planA?.goal?.action, 'collect');
  assert.equal(planB?.goal?.action, 'collect');
  assert.equal(a._rankedClamId, 'blk-3');
  assert.equal(b._rankedClamId, 'blk-4', 'second bot must pick unreserved blk-4 instead of stealing blk-3');
});

test('PR #2097 regression: Clams releases stale _rankedClamId and never steals ally-reserved clam when all unreserved clams fail', () => {
  const a = makeActor('steal-a', 0, 0, {}, [0, 0, 0]);
  const b = makeActor('steal-b', 0, 1, {}, [0.2, 0, 0]);
  b._rankedClamId = 'stale-old-clam';
  const enemy = makeActor('steal-e', 1, 0, {}, [0, 0, 20]);
  const { G, engine, frame } = makeRankedSetup('clams', {
    allies: [a, b], enemies: [enemy],
    state: {
      baskets: [{ barrierOpen: false, goal: [0, 0, 18] }, { barrierOpen: false, goal: [0, 0, -18] }],
      inventories: {
        'steal-a': { team: 0, small: 2, power: false },
        'steal-b': { team: 0, small: 2, power: false },
        'steal-e': { team: 1, small: 0, power: false },
      },
      clams: [
        { id: 'only-ok', kind: 'small', grounded: true, pos: [0, 0, 3.0] },
        { id: 'unreach-1', kind: 'small', grounded: true, pos: [0, 0, 6.0] },
      ],
    },
  });
  frame.blocked = () => true;
  frame.botGoalRoute = (_row, pos) => pos[2] <= 3.5;
  const planA = resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G);
  const planB = resolveRankedTeamGoal(makeBrain(b), null, engine, frame, G);
  assert.equal(a._rankedClamId, 'only-ok');
  assert.equal(planA?.goal?.pos?.[2], 3.0);
  assert.equal(b._rankedClamId, null, 'bot with no reachable unreserved clam must release stale _rankedClamId');
  assert.notEqual(planB?.goal?.pos?.[2], 3.0, 'bot must not steal ally-reserved only-ok clam');
});

test('PR #2097 regression: Clams caps route checks at <= 8 per bot per replan and survives throwing botGoalRoute', () => {
  const a = makeActor('bound-a', 0, 0, {}, [0, 0, 0]);
  const b = makeActor('bound-b', 0, 1, {}, [14, 0, -14]);
  const enemy = makeActor('bound-e', 1, 0, {}, [0, 0, 20]);
  const clams = Array.from({ length: 15 }, (_, i) => ({
    id: `c-${i + 1}`, kind: 'small', grounded: true, pos: [0, 0, 2 + i * 1.2],
  }));
  const { G, engine, frame } = makeRankedSetup('clams', {
    allies: [a, b], enemies: [enemy],
    state: {
      baskets: [{ barrierOpen: false, goal: [0, 0, 18] }, { barrierOpen: false, goal: [0, 0, -18] }],
      inventories: {
        'bound-a': { team: 0, small: 2, power: false },
        'bound-b': { team: 0, small: 0, power: false },
        'bound-e': { team: 1, small: 0, power: false },
      },
      clams,
    },
  });
  frame.blocked = () => true;
  let routeCallsForA = 0;
  frame.botGoalRoute = (row, pos) => {
    if (String(row?.id) === 'bound-a') {
      routeCallsForA++;
      if (routeCallsForA === 1) throw new Error('synthetic nav failure');
    }
    return false;
  };
  const plan = resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G);
  assert.ok(plan, 'throwing botGoalRoute must be caught cleanly');
  assert.equal(routeCallsForA, 8, `route checks for bound-a (${routeCallsForA}) must exercise throw-recovery and cap at exactly 8`);
  assert.equal(a._rankedClamId, null);
});

test('PR #2097 regression: mixed human1+bot2 defense slot and human-only Power Clam handling', () => {
  const human = makeActor('h1', 0, 0, {}, [0, 0, 10]);
  human.isBot = false;
  const bot1 = makeActor('b1', 0, 1, {}, [2, 0, 8]);
  const bot2 = makeActor('b2', 0, 2, { kind: 'charger', rangeMax: 26 }, [0, 0, -10]);
  const enemy = makeActor('e1', 1, 0, {}, [0, 0, -14]);
  const { G, engine, frame } = makeRankedSetup('clams', {
    allies: [human, bot1, bot2], enemies: [enemy],
    state: {
      baskets: [{ barrierOpen: true, goal: [0, 0, 18] }, { barrierOpen: true, goal: [0, 0, -18] }],
      inventories: {
        h1: { team: 0, small: 0, power: true },
        b1: { team: 0, small: 2, power: false },
        b2: { team: 0, small: 0, power: false },
        e1: { team: 1, small: 0, power: true },
      },
      clams: [],
    },
  });
  const plans = [bot1, bot2].map(a => resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G));
  assert.equal(plans.filter(p => p?.role === ROLES.ANCHOR_DEFEND && p.goal.action === 'defend').length, 1);
  assert.equal(plans.filter(p => p?.role === ROLES.OBJECTIVE_PRIMARY).length, 1);
});

test('PR #2097 regression: all early-return paths clear stale role telemetry', () => {
  const a = makeActor('clr-a', 0, 0);
  const b = makeActor('clr-b', 0, 1);
  const { G, engine, frame } = makeRankedSetup('zones', { allies: [a, b] });
  const brain = makeBrain(a);
  assert.ok(resolveRankedTeamGoal(brain, null, engine, frame, G));
  assert.ok(brain._rankedRole);

  // Dead actor early return
  a.alive = false;
  assert.equal(resolveRankedTeamGoal(brain, null, engine, frame, G), null);
  assert.equal(brain._rankedRole, undefined);
  a.alive = true;

  // Non-ranked mode early return
  assert.ok(resolveRankedTeamGoal(brain, null, engine, frame, G));
  assert.ok(brain._rankedRole);
  engine.mode = 'turf';
  assert.equal(resolveRankedTeamGoal(brain, null, engine, frame, G), null);
  assert.equal(brain._rankedRole, undefined);
  engine.mode = 'zones';

  // Missing nav early return
  assert.ok(resolveRankedTeamGoal(brain, null, engine, frame, G));
  assert.ok(brain._rankedRole);
  const savedNav = G.nav;
  G.nav = null;
  assert.equal(resolveRankedTeamGoal(brain, null, engine, frame, G), null);
  assert.equal(brain._rankedRole, undefined);
  G.nav = savedNav;
});

test('PR #2097 regression: Zones paint goals include zoneCenter and zoneSize for actual bounds clamping', () => {
  const allies = [
    makeActor('z-a', 0, 0, {}, [0, 0, -5]),
    makeActor('z-b', 0, 1, {}, [2, 0, -5]),
    makeActor('z-c', 0, 2, {}, [-2, 0, -5]),
    makeActor('z-d', 0, 3, { kind: 'charger', rangeMax: 26 }, [0, 0, -8]),
  ];
  const enemy = makeActor('z-e', 1, 0, {}, [0, 0, 12]);
  const { G, engine, frame } = makeRankedSetup('zones', { allies, enemies: [enemy] });
  engine.stage.zones = [{ center: [0, 0, 0], size: [6, 6] }];
  const plans = allies.map(a => resolveRankedTeamGoal(makeBrain(a), null, engine, frame, G));
  const paintPlans = plans.filter(p => p?.goal?.action === 'paint');
  assert.ok(paintPlans.length >= 1);
  for (const p of paintPlans) {
    assert.deepEqual(p.goal.zoneCenter, [0, 0, 0]);
    assert.deepEqual(p.goal.zoneSize, [6, 6]);
  }
});

// ext10 (CodeRabbit 4869992728): the emergency-evacuation fallback must never
// select a node inside the 7 m Rainmaker barrier blast radius, even when it is
// nearest to the 8.2 m projection point.
test('ext10 2728: findForwardNode honors a minimum distance from the center', () => {
  const nav = {
    nodes: [
      { id: 0, x: 6.5, y: 0, z: 0 },
      { id: 1, x: 11, y: 0, z: 0 },
      { id: 2, x: 0, y: 0, z: 12 },
    ],
    validIds: [0, 1, 2],
  };
  const nc = getNavCache(nav);
  const picked = nc.findForwardNode([0, 0, 0], [10, 0, 0], 8.2, null, 7.0);
  assert.ok(picked, 'a qualifying node exists');
  assert.ok(Math.hypot(picked[0], picked[2]) >= 7.0, `fallback must stay outside the 7 m blast radius, got ${picked}`);
  assert.deepEqual(picked, [11, 0, 0]);
  const ncNone = getNavCache({ nodes: [{ id: 0, x: 6.5, y: 0, z: 0 }], validIds: [0] });
  assert.equal(ncNone.findForwardNode([0, 0, 0], [10, 0, 0], 8.2, null, 7.0), null, 'no qualifying node -> null, not a blast-radius node');
});

test('tactical high-ground buckets and direct snaps exclude a one-way sink', () => {
  const nodes = [
    {id:0,x:0,y:0,z:0,nb:[{to:1,cost:1,type:'walk'}]},
    {id:1,x:6,y:0,z:0,nb:[{to:0,cost:1,type:'walk'},{to:2,cost:1,type:'drop'}]},
    {id:2,x:6,y:3,z:0,nb:[]},
  ];
  // The highest/nearest sample is not a sustainable tactical position.
  const cache = getNavCache({nodes, validIds:[0,1,2], nearest:()=>2});
  assert.deepEqual(cache.findHighGround([0,0,0],4,10),[6,0,0]);
  assert.deepEqual(cache.nearestPlayable([6,3,0]),[6,0,0]);
  assert.deepEqual(nodes.map(n=>n.nb.length),[1,2,0],'read-only graph build');
});

test('last surviving bot of an actual ranked squad retains a tactical goal', () => {
 const {allies,brains,engine,frame,G}=makeRankedSetup('zones');
 const goal={pos:[0,0,0],action:'paint'};
 assert.ok(resolveRankedTeamGoal(brains[0],goal,engine,frame,G));
 for (const a of allies.slice(1)) a.alive=false;
 const result=resolveRankedTeamGoal(brains[0],goal,engine,frame,G);
 assert.ok(result?.goal,'loss of three teammates does not disable team tactics');
 assert.notEqual(brains[0]._rankedRole,undefined);
});

test('tactical high-ground radius does not inherit another caller’s cache range', () => {
  const node = { id: 0, x: 10.15, y: 3, z: 0, nb: [] };
  for (const ranges of [[10.02, 10.24], [10.24, 10.02]]) {
    const cache = getNavCache({ nodes: [node], validIds: [0] });
    for (const max of ranges) {
      assert.deepEqual(cache.findHighGround([0, 0, 0], 4, max), max > node.x ? [node.x, 3, 0] : null);
    }
  }
});

test('tactical high-ground forward fallback does not raycast rejected rear sites again', () => {
  const nodes = [-8, -4, 8].map((x, id) => ({ id, x, y: 3, z: 0, nb: [] }));
  const cache = getNavCache({ nodes, validIds: nodes.map(n => n.id) });
  const calls = [];
  const frame = { blocked(from) { calls.push(from[0]); return from[0] < 0; } };
  assert.deepEqual(cache.findHighGround([0, 0, 0], 4, 20, frame, null, [1, 0, 0]), [8, 3, 0]);
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls).size, 3);
});

test('Rainmaker preserves main high-ground cache ordering without changing other ranked modes', () => {
  const nodes = [{ id: 0, x: 10.15, y: 3, z: 0, nb: [] }];
  const nav = { nodes, validIds: [0] };
  const rainmaker = getNavCache(nav, true);
  const otherModes = getNavCache(nav);
  const center = [0, 0, 0];
  assert.equal(rainmaker.findHighGround(center, 4, 10.02), null);
  assert.equal(rainmaker.findHighGround(center, 4, 10.24), null,
    'retain main’s quantized Rainmaker candidate order across nearby range inputs');
  assert.deepEqual(otherModes.findHighGround(center, 4, 10.24), [10.15, 3, 0]);
  assert.equal(otherModes.findHighGround(center, 4, 10.02), null, 'non-Rainmaker precise radius stays independent');
});

test('Rainmaker retains main ordered LOS retry, while ordinary ranked modes keep the forward pass', () => {
  const nodes = [{ id: 0, x: -8, y: 4, z: 0, nb: [] }, { id: 1, x: 8, y: 3, z: 0, nb: [] }];
  const nav = { nodes, validIds: [0, 1] };
  const results = [true, false].map(mainRainmakerRoutes => {
    const calls = [];
    const frame = { blocked(from) { calls.push(from[0]); return from[0] === -8 && calls.length === 1; } };
    const point = getNavCache(nav, mainRainmakerRoutes).findHighGround([0, 0, 0], 4, 20, frame, null, [1, 0, 0]);
    return { point, calls };
  });
  assert.deepEqual(results, [
    { point: [-8, 4, 0], calls: [-8, -8] },
    { point: [8, 3, 0], calls: [-8, 8] },
  ]);
});
