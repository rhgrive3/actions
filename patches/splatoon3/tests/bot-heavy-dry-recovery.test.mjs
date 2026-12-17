import test from 'node:test';
import assert from 'node:assert/strict';
import { laneFixture } from './bot-lane-fixture.mjs';

test('dry reserve gap: one legal swing, then submerged refill instead of waiting for normal painting ink', async t => {
  const run = await laneFixture();
  const trace = (id, hz, ink, prepare) => {
    let first = null, dive = null, gain = null, spent = 0, latch = false, flips = 0, entries = 0, previous = ink;
    const result = run(id, { ink, dt: 1 / hz, frames: prepare ? hz / 2 : 3 * hz, distance: 18, prepare,
      onStep(i, a, b) {
        if (a.intent.fire) first ??= i;
        if (a.ink < previous - 1e-6) spent++;
        if (a.submerged) {
          dive ??= i;
          if (a.ink > previous + 1e-6) gain ??= i;
        }
        previous = a.ink;
        const recovering = id === 's3-roller-hunter' ? !!b._rollerPaintState?.recoveringInk : !!b._brushAI?.paintRecovering;
        if (recovering !== latch) { flips++; if (recovering) entries++; latch = recovering; }
      },
    });
    const data = { id, hz, first, dive, gain, spent, flips, entries, ...result };
    t.diagnostic(JSON.stringify(data));
    return data;
  };
  for (const weapon of ['s3-brush-heavy', 's3-roller-hunter']) {
    await t.test(weapon, () => {
      for (const hz of [60, 30, 120]) {
        const d = trace(weapon, hz, 12.5);
        assert.equal(d.ground, 0);
        assert.ok(d.first !== null && d.first <= 1, JSON.stringify(d));
        assert.ok(d.dive > d.first && d.dive < hz * .6 && d.gain >= d.dive && d.ink >= 70);
        assert.equal(d.spent, 1, 'no repeat swing during ink lock');
        assert.equal(d.entries, 1, 'observe the real recovery latch');
        assert.ok(d.flips <= 2, 'at most one recovery entry and exit');
        assert.ok(d.shots > 0 && d.cells > 0);
      }
      const own = trace(weapon, 60, 12.5, splat => {
        for (let z = 0; z <= 23; z += 2) splat(0, z, 3, 0);
      });
      assert.equal(own.ground, 1);
      assert.equal(own.dive, 0);
      assert.equal(own.spent, 0);
    });
  }
});

test('dry seam: walk the last step to own ink instead of swinging into the refill lane', async () => {
  const run = await laneFixture();
  const prepare = splat => {
    for (let x = -1; x <= 1; x++) {
      for (let z = 2; z < 20; z++) splat(x, z, .95, 0);
    }
  };
  for (const id of ['s3-brush-heavy', 's3-roller-hunter']) {
    for (const hz of [30, 60, 120]) {
      let gain = null, previous = 12.5;
      const result = run(id, { prepare, z: .75, distance: 18, dt: 1 / hz, frames: hz / 2, ink: previous,
        onStep(i, actor) {
          assert.ok(!actor.intent.fire && actor.ink >= previous, id + ' spent ink on a brief dry gap at ' + hz + ' Hz');
          if (actor.submerged && actor.ink > previous) gain ??= i;
          previous = actor.ink;
        },
      });
      assert.equal(result.ground, 0);
      assert.equal(result.shots, 0);
      assert.ok(gain !== null && gain < hz * .2 && result.ink > 25 && result.z > 4, JSON.stringify(result));
    }
  }
});

test('dry seam: skip a refill only on a walkable, unobstructed patch of the same floor', async () => {
  const { makeBotSpecialFixture, STEP } = await import('./bot-special-fixture.mjs');
  const { CANONICAL_KITS } = await import('../runtime/canonical-kits-data.mjs');
  const { stabilizeBotForm } = await import('../runtime/bot-form-stability.mjs');
  const f = await makeBotSpecialFixture();
  const { G, THREE } = f;
  const layout = G.level.layout;
  for (const kind of ['flat', 'rail', 'grate', 'edge']) {
    const single = [layout.single[0]];
    if (kind === 'rail') single.push({ kind: 'box', rail: true, min: [-2, 0, .40], max: [2, 2, .48] });
    if (kind === 'grate') single.push({ kind: 'box', grate: true, min: [-2, .14, .36], max: [2, .21, 3] });
    if (kind === 'edge') single[0] = { kind: 'box', min: [-25, -1, -15], max: [25, 0, .75] };
    G.level = new f.Level({ ...layout, single });
    G.physics = new f.Physics(G.level);
    // At the edge, deliberately leave a route continuing beyond the real floor.
    if (kind !== 'edge') G.nav = new f.NavGraph(G.level, G.physics);
    for (const id of ['s3-roller-hunter', 's3-brush-heavy']) {
      G.actors.length = f.rounds.length = 0;
      G.projectiles.clear();
      G.time = 0;
      G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .25 });
      for (let x = -1; x <= 1; x++) for (let z = 1.2; z < 15; z++)
        G.paint.splat(new THREE.Vector3(x, 0, z), .96, 0, { seed: .5 });
      for (let i = 0; i < 20; i++) G.paint.advanceSimulation(STEP);
      const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, 0], id);
      a._probeGround();
      a.special = a.id = 0;
      a.ink = 12.5;
      assert.equal(a.groundTeam, 0);
      const b = f.brain(a);
      b._pathTo(new THREE.Vector3(0, 0, 18), .6);
      b.repath = 100;
      let first = null, gain = null;
      for (let i = 0; i < 60; i++) {
        const before = a.ink;
        G.time = i * STEP;
        b.update(STEP);
        stabilizeBotForm(a, STEP, !!b._nativeTraversalHandled, G);
        a.update(STEP);
        G.projectiles.update(STEP);
        G.paint.advanceSimulation(STEP);
        if (a.intent.fire) first ??= i;
        if (a.submerged && a.ink > before) gain ??= i;
      }
      const detail = JSON.stringify({ id, kind, first, gain, ink: a.ink });
      if (kind === 'flat') {
        assert.equal(first, null, detail);
        assert.ok(gain !== null && gain < 12 && a.pos.z > 4, detail);
      } else {
        assert.ok(first !== null && first <= 1, detail);
        if (kind !== 'edge') assert.notEqual(gain, null, detail);
      }
    }
  }
});


test('dry refill flick yields to a real navigation jump in the final bot tail', async () => {
  const { makeBotSpecialFixture, STEP } = await import('./bot-special-fixture.mjs');
  const { CANONICAL_KITS } = await import('../runtime/canonical-kits-data.mjs');
  const f = await makeBotSpecialFixture(), { G } = f, id='s3-roller-hunter';
  const layout = G.level.layout;
  G.level = new f.Level({ ...layout, single: [layout.single[0], { kind: 'box', min: [-3, 0, 1.0], max: [3, 0.8, 4.0] }] });
  G.physics = new f.Physics(G.level);
  G.nav = new f.NavGraph(G.level, G.physics);
  let from = -1, to = -1;
  for (const nid of G.nav.validIds) {
    const n = G.nav.nodes[nid];
    const edge = n.nb.find(e => e.type === 'jump' && G.nav.nodes[e.to].y - n.y > 0.4 && Math.hypot(G.nav.nodes[e.to].x - n.x, G.nav.nodes[e.to].z - n.z) < 1.6);
    if (edge) { from = nid; to = edge.to; break; }
  }
  assert.ok(from >= 0 && to >= 0, 'fixture must contain a real NavGraph jump edge');
  const start = G.nav.nodes[from];
  const a=f.make(CANONICAL_KITS[id].special,0,[start.x,start.y,start.z],id), b=f.brain(a);
  a.special=0; a._probeGround(); a.ink=12.5; a.lastFire=10;
  assert.equal(a.groundTeam,0);
  b.path=[from,to]; b.pi=1; b.repath=100; b.goalTimer=100; b.jumpCd=0; b._needJump=true;
  b.update(STEP);
  assert.equal(b._dryRefillFlickAt,b.t,'the refill owner selected a horizontal flick');
  assert.equal(a.intent.jump,true,'the real tail committed the queued path jump');
  assert.equal(a.intent.fire,false,'no vertical refill swing');
  const ink=a.ink, before=f.rounds.length; a.update(STEP);
  assert.ok(a.ink >= ink, 'ordinary passive recovery may continue; no ink may be spent');
  assert.equal(f.rounds.length, before, 'no projectile was emitted');
  assert.ok(!a.weaponRunner.catalogState?.pending, 'no delayed flick was admitted');
});

// The same 2.6/5.4 slope as the reported Halyard gangway, using actual Level/Physics.
test('dry seam follows a walkable ramp in both directions and still rejects obstructions', async () => {
  const { makeBotSpecialFixture } = await import('./bot-special-fixture.mjs');
  const { dryRefillLaneAhead } = await import('../runtime/bot-ai-roller.mjs');
  const f = await makeBotSpecialFixture(), { G, THREE } = f;
  const layout = G.level.layout, slope = 2.6 / 5.4;
  for (const sign of [1, -1]) for (const kind of ['clear', 'rail', 'grate', 'other-face']) {
    const z = 2.7, y = z * slope, blockZ = z + sign * .45, blockY = blockZ * slope;
    const single = [{ kind: 'ramp', low: [0, 0, 0], high: [0, 2.6, 5.4], width: 4, thickness: .3 }];
    if (kind === 'rail') single.push({ kind: 'box', rail: true, min: [-2, blockY, blockZ-.04], max: [2, blockY+1, blockZ+.04] });
    if (kind === 'grate' || kind === 'other-face') single.push({ kind: 'box', grate: kind === 'grate',
      min: [-2, blockY+.12, blockZ-.3], max: [2, blockY+.22, blockZ+.3] });
    G.level = new f.Level({ ...layout, single }); G.physics = new f.Physics(G.level);
    const p = new THREE.Vector3(0, y, z), ground = { normal: new THREE.Vector3() };
    G.physics.groundProbe(p.x, p.y, p.z, .4, .35, .24, ground, false);
    assert.ok(ground.hit && ground.center && !ground.grate, kind);
    // All paintable support samples are friendly; only geometry is varied.
    G.paint = { sample: () => 1 };
    const actor = { pos: p, ground, team: 0 };
    assert.equal(dryRefillLaneAhead({ noProg: 0 }, G, actor, new THREE.Vector3(0, 0, sign)), kind === 'clear', sign + ' ' + kind);
    if (kind === 'clear') {
      // A wider native footprint selects uphill ring support on this ramp.
      G.physics.groundProbe(p.x, p.y, p.z, .4, .35, .4, ground, false);
      assert.ok(ground.hit && !ground.center, 'native uphill ring support');
      assert.equal(dryRefillLaneAhead({ noProg: 0 }, G, actor, new THREE.Vector3(0, 0, sign)), true);
    }
  }
});


test('moving dry reserve: brake on paintable floor or cross unavoidable grates before spending', async t => {
  const { makeBotSpecialFixture } = await import('./bot-special-fixture.mjs');
  const { CANONICAL_KITS } = await import('../runtime/canonical-kits-data.mjs');
  const { stabilizeBotForm } = await import('../runtime/bot-form-stability.mjs');
  const f = await makeBotSpecialFixture(), { G, THREE } = f, layout = G.level.layout;
  for (const [width, canStop] of [[.75, true], [.75, false], [5, false]]) {
    G.level = new f.Level({ ...layout, single: [layout.single[0],
      { kind: 'box', grate: true, min: [-2, .14, .36], max: [2, .21, .36 + width] }] });
    G.physics = new f.Physics(G.level);
    G.nav = new f.NavGraph(G.level, G.physics);
    for (const hz of [30, 60, 120]) for (const id of ['s3-roller-hunter', 's3-brush-heavy']) {
      const dt = 1 / hz;
      G.actors.length = f.rounds.length = 0;
      G.projectiles.clear();
      G.time = 0;
      G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .25 });
      for (let x = -1; x <= 1; x++) for (let z = .36 + width + .65; z < 16; z += .4)
        G.paint.splat(new THREE.Vector3(x, 0, z), .53, 0, { seed: .5 });
      for (let i = 0; i < 20; i++) G.paint.advanceSimulation(dt);
      const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, canStop ? 0 : .105], id);
      a._probeGround();
      a.grounded = true;
      a.special = 0;
      a.ink = 12.5;
      a.vel.z = canStop ? .8 : 4;
      assert.ok(!a.ground.grate && a.groundTeam === 0);
      const b = f.brain(a);
      assert.ok(b._pathTo(new THREE.Vector3(0, 0, 18), .6));
      b.repath = 100;
      b.mvMag = .8;
      b.mvYaw = 0;
      let enter = null, exit = null, gain = null, earlySpend = 0, spent = 0;
      for (let i = 0; i < 2 * hz; i++) {
        const before = a.ink;
        G.time = i * dt;
        b.update(dt);
        stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
        a.update(dt);
        G.projectiles.update(dt);
        G.paint.advanceSimulation(dt);
        if (a.ground.grate) enter ??= i;
        if (enter !== null && !a.ground.grate) exit ??= i;
        if (a.ink < before - 1e-6) {
          spent++;
          if (exit === null) earlySpend++;
        }
        if ((canStop || exit !== null) && a.submerged && a.ink > before + 1e-6) { gain = i; break; }
      }
      const report = JSON.stringify({ id, hz, width, canStop, enter, exit, gain, earlySpend, spent });
      t.diagnostic(report);
      assert.ok(gain !== null && gain < hz * 1.5, report);
      if (canStop) {
        assert.equal(enter, null, report);
        assert.equal(spent, 1, report);
      } else {
        assert.equal(earlySpend, 0, report);
        assert.ok(enter !== null && exit > enter && gain >= exit, report);
      }
    }
  }
});

test('Painbrush keeps crossing dry grates but resumes legal painting in the final seconds', async t => {
  const { makeBotSpecialFixture } = await import('./bot-special-fixture.mjs');
  const { CANONICAL_KITS } = await import('../runtime/canonical-kits-data.mjs');
  const { stabilizeBotForm } = await import('../runtime/bot-form-stability.mjs');
  const f = await makeBotSpecialFixture(), { G, THREE } = f, layout = G.level.layout;
  const id = 's3-brush-heavy', dt = 1 / 60;
  G.level = new f.Level({ ...layout, single: [layout.single[0],
    { kind: 'box', grate: true, min: [-2, .14, -.9], max: [2, .21, 6] }] });
  G.physics = new f.Physics(G.level);
  G.nav = new f.NavGraph(G.level, G.physics);
  for (const time of [8, .9]) {
    G.actors.length = f.rounds.length = 0;
    G.projectiles.clear();
    G.time = 0;
    G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .25 });
    const baseCells = G.paint.counts[0];
    const a = f.make(CANONICAL_KITS[id].special, 0, [0, .21, 0], id);
    a._probeGround();
    a.grounded = true;
    a.special = 0;
    a.ink = 15.9;
    assert.ok(a.ground.grate && a.groundTeam === 0);
    const b = f.brain(a);
    assert.ok(b._pathTo(new THREE.Vector3(0, 0, 18), .6));
    b.repath = 100;
    b.mvMag = .8;
    b.mvYaw = 0;
    let first = null, refill = null, recovering = null, exit = null, spent = 0;
    for (let i = 0; i < 54; i++) {
      const before = a.ink;
      G.time = i * dt;
      G.match.time = time - G.time;
      b.update(dt);
      stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
      a.update(dt);
      G.projectiles.update(dt);
      G.paint.advanceSimulation(dt);
      if (a.intent.fire) first ??= i;
      if (a.ink >= 16) refill ??= i;
      if (b._brushAI?.paintRecovering) recovering ??= i;
      if (!a.ground.grate) exit ??= i;
      if (a.ink < before - 1e-6) spent++;
    }
    const shots = f.rounds.length, paintDelta = G.paint.counts[0] - baseCells;
    const report = JSON.stringify({ time, first, refill, recovering, exit, spent, shots, paintDelta });
    t.diagnostic(report);
    assert.ok(recovering !== null && refill !== null, report);
    assert.equal(exit, null, report);
    if (time < 1) {
      assert.ok(first !== null && first > refill && shots > 0 && paintDelta > 0, report);
      assert.equal(spent, 1, report);
    } else {
      assert.equal(first, null, report);
      assert.equal(spent + shots + paintDelta, 0, report);
      assert.ok(a.pos.z > 4, report);
    }
  }
});
