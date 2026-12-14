import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture } from './bot-special-fixture.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';
import { applyStringerTurfPaint } from '../runtime/bot-ai-stringer.mjs';
import { botSafeRankedFire, botMinSafeInkFrac, botCanFinishRankedDraw } from '../runtime/bot-turf-paint.mjs';
import { applyRankedNavMovementPaint } from '../runtime/ranked/nav-movement-paint.mjs';

test('ranked tower: a partially paid draw still reaches the planned swing or volley before refilling', async () => {
  const f = await makeBotSpecialFixture(), { G, THREE } = f;
  for (const hz of [60, 30, 120]) {
    for (const [id, start, projectiles] of [
      ['s3-saber-normal', 16, 1], ['s3-saber-heavy', 16, 1],
      ['s3-stringer-normal', 12, 3], ['s3-stringer-explosion', 14, 5],
      ['s3-stringer-short', 12, 3],
    ]) {
      G.actors.length = 0; G.projectiles.clear(); f.rounds.length = 0;
      const a = f.make(f.WEAPONS[id].special, 0, [0, 0, 0], id), b = f.brain(a);
      a.nid = '0:0'; a.special = 0; a.ink = start;
      Object.assign(a.ground, { hit: true, block: 0 });
      f.aim(a, b, new THREE.Vector3(0, 0, 10));
      G.match.rankedWorld = { towerBlockId: 0 };
      G.match.mode = 'tower';
      G.match.ranked = { mode: 'tower',
        frame: { actors: [{ id: '0:0', team: 0, alive: true, pos: [0, 0, 0] }], inputs: {} },
        rule: { state: { tower: { x: 0, y: 0, z: 0 } },
          botGoal: () => ({ action: 'defend', pos: [0, 0, 0], aim: [0, .85, 10] }) } };
      const dt = 1 / hz, wr = a.weaponRunner;
      const label = id + ' ' + hz + 'Hz';
      // An empty watch point must not start a shot. Exercise that policy
      // first, then arrive here again with a real paid draw in progress.
      G.time = 0;
      b.update(dt);
      assert.equal(a.intent.fire, false, label + ': no blind shot while watching');
      a.update(dt);
      G.time += dt;
      a.intent.fire = true;
      a.update(dt);
      assert.ok(wr.charging && wr.catalogState.paid > 0, label + ': paid draw at handoff');
      const paidState = wr.catalogState, initialPayment = paidState.paid;
      let released = 0, previousInk = a.ink;
      assert.ok(initialPayment > 0);
      for (let i = 2; i < 2 * hz && !f.rounds.length; ++i) {
        G.time = i * dt;
        b.update(dt);
        stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
        assert.strictEqual(wr.catalogState, paidState, label + ': original runner state');
        assert.equal(a.intent.squid, false, label + ': no cancellation into refill');
        if (!released) {
          assert.ok(wr.charging && wr.catalogState.paid >= initialPayment - 1e-6, label + ': original funded draw survives');
          if (!a.intent.fire) released = wr.charge;
        }
        a.update(dt);
        assert.ok(a.ink <= previousInk + 1e-6, label + ': no refill before projectile emission');
        previousInk = a.ink;
        G.projectiles.update(dt); G.paint.advanceSimulation(dt);
      }
      assert.equal(f.rounds.length, projectiles, label + ': exactly one volley');
      if (projectiles === 1) {
        assert.equal(wr.catalogState.saberSwing?.key, 'saber-vertical', label);
      } else {
        assert.ok(released >= b.chargeRelease, label + ': premature release ' + released);
      }
      assert.ok(a.ink > 2, label + ': retain objective reserve');
    }
  }
});

test('ranked draw exception cannot fund a new shot, borrow ink, or override urgent actions', () => {
  const actor = () => ({
    weapon: { id: 's3-saber-heavy', sourceMainActor: 'WeaponSaberHeavy', kind: 'splatana', inkFull: 13 },
    weaponRunner: { charging: true, charge: .8, catalogState: { paid: 12 } },
    intent: {}, ink: 4,
  });
  for (const [change, hold] of [
    [() => {}, true],
    [a => { a.weaponRunner.charging = false; }, false],
    [a => { a.weaponRunner.catalogState.paid = 11; }, false],
    [a => { a.weaponRunner.catalogState.paid = 9; a.s3 = { modifiers: { inkSaverMain: .8 } }; }, true],
    [a => { a.weaponRunner.catalogState.pending = {}; }, false],
    [a => { a.intent.squid = true; }, false],
    [a => { a.intent.special = true; }, false],
    [a => { a.intent.sub = true; }, false],
    [a => { a.lastDamage = .1; }, false],
    [a => { a.weapon.sourceMainActor = 'WeaponSaberLite'; }, false],
  ]) {
    const a = actor();
    change(a);
    botSafeRankedFire({ chargeRelease: .975 }, a, 1 / 60, a.ink / 100);
    assert.equal(a.intent.fire, hold);
  }
});

test('only the funded generic long swing needs the exact vertical threshold', () => {
  const a = {
    weapon: { id: 's3-saber-normal', sourceMainActor: 'WeaponSaberNormal', kind: 'splatana', inkFull: 11.7 },
    weaponRunner: { charging: true, charge: .975, catalogState: { paid: 11 } },
    intent: {}, ink: 60,
  };
  const b = { chargeRelease: .96 };
  botSafeRankedFire(b, a, 1 / 120, .6);
  assert.equal(a.intent.fire, true, 'finish the final half-frame');
  a.weaponRunner.charge = 1;
  botSafeRankedFire(b, a, 1 / 120, .6);
  assert.equal(a.intent.fire, false, 'release immediately at full charge');
  b.chargeRelease = .20;
  a.weaponRunner.charge = .25;
  botSafeRankedFire(b, a, 1 / 120, .6);
  assert.equal(a.intent.fire, false, 'explicit short swing remains short');
});

// Real objective-paint handoff below the start threshold, rather than aimed defense.
test('ranked zones retain a funded long draw below the new-shot ink threshold', async () => {
  const f = await makeBotSpecialFixture(), { G } = f;
  for (const hz of [30, 60, 120]) for (const id of ['s3-saber-normal', 's3-saber-heavy', 's3-stringer-normal', 's3-stringer-explosion']) {
    G.actors.length = 0; G.projectiles.clear(); f.rounds.length = 0; G.time = 0;
    const a = f.make(f.WEAPONS[id].special, 0, [0, 0, 0], id), b = f.brain(a);
    a.nid = '0:0'; a.special = 0; a.ink = a.weapon.inkFull + 3;
    const dt = 1 / hz, wr = a.weaponRunner, label = id + ' ' + hz;
    a.intent.fire = true;
    for (let i = 0; i < hz && (!wr.charging || a.ink / 100 > botMinSafeInkFrac(a.weapon)); i++) a.update(dt);
    assert.ok(wr.charging && wr.catalogState.paid > 0 && a.ink / 100 <= botMinSafeInkFrac(a.weapon), label);
    const row = { id: '0:0', team: 0, alive: true, grounded: true, pos: [0, 0, 0] };
    G.match.mode = 'zones';
    const ranked = G.match.ranked = { mode: 'zones', stage: {}, frame: { actors: [row], inputs: {} },
      rule: { state: {}, botGoal: () => ({ action: 'paint', pos: [0, 0, 0] }) } };
    let released = null;
    for (let i = 0; i < hz * 2 && !f.rounds.length; i++) {
      ranked.elapsed = G.time = i * dt; row.pos = a.pos.toArray();
      b.update(dt); stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
      assert.equal(a.intent.squid, false, label);
      if (wr.charging && !a.intent.fire && released === null) released = wr.charge;
      a.update(dt); G.projectiles.update(dt); G.paint.advanceSimulation(dt);
    }
    assert.ok(f.rounds.length > 0, label + ': actual projectile emission');
    if (id.includes('saber')) assert.equal(wr.catalogState.saberSwing?.key, 'saber-vertical', label);
    else assert.ok(released >= b.chargeRelease, label + ': premature release ' + released);
    assert.ok(a.ink > 2, label + ': remaining reserve');
  }
});

test('ranked zones preserve the admitted short paint plan and count each Stringer volley once', async () => {
  const f = await makeBotSpecialFixture(), { G } = f;
  for (const hz of [30, 60, 120]) for (const id of ['s3-stringer-explosion', 's3-stringer-short', 's3-stringer-normal']) {
    G.actors.length = 0; G.projectiles.clear(); f.rounds.length = 0; G.time = 0;
    const a = f.make(f.WEAPONS[id].special, 0, [0, 0, 0], id), b = f.brain(a);
    a.nid = '0:0'; a.special = 0; a.ink = a.weapon.inkFull + 3;
    const dt = 1 / hz, wr = a.weaponRunner, label = id + ' ' + hz;
    // Admit the shot through the actual weapon paint controller, not a
    // manually injected trigger or a manufactured short-plan latch.
    if (id === 's3-stringer-normal') a.ink = 11.0;
    // LACT pays 3.5 for a tap and 6.5 for a full charge. Its 5-point
    // start floor cannot be crossed by the initial debit while retaining
    // enough for a full charge plus the reserve. Fund the actual short tap.
    if (id === 's3-stringer-short') a.ink = 7.8;
    b._stringerPaintShotIdx = 0;
    b._stringerLowPaintRun = 0;
    b._stringerTileT = .5;
    b._stringerTileDir = 1;
    applyStringerTurfPaint(b, G, a, dt, a.intent.move, true, 0, a.ink / 100,
      { needPaint: true, pitchReady: true, wantPaintNow: true });
    assert.equal(a.intent.fire, true, label + ': paint admission');
    assert.equal(b._stringerPaintShort, true, label + ': short paint plan');
    // Handoff immediately on admission; never force a short draw to
    // charge beyond its release cap just to manufacture a low tank.
    for (let i = 0; i < hz && !wr.charging; i++) a.update(dt);
    assert.ok(wr.charging && wr.catalogState.paid > 0, label + ': paid short draw');
    assert.ok(wr.charge <= .25, label + ': handoff before short cap');
    assert.ok(a.ink / 100 <= botMinSafeInkFrac(a.weapon), label + ': below start floor');
    assert.ok(botCanFinishRankedDraw(a, true), label + ': prepaid short release plus reserve');
    if (id === 's3-stringer-short') assert.equal(botCanFinishRankedDraw(a), false, label + ': not enough for long draw plus reserve');
    const row = { id: '0:0', team: 0, alive: true, grounded: true, pos: [0, 0, 0] };
    G.match.mode = 'zones';
    const ranked = G.match.ranked = { mode: 'zones', stage: {}, frame: { actors: [row], inputs: {} },
      rule: { state: {}, botGoal: () => ({ action: 'paint', pos: [0, 0, 0] }) } };
    let released = null;
    for (let i = 0; i < hz * 2 && !f.rounds.length; i++) {
      ranked.elapsed = G.time = i * dt; row.pos = a.pos.toArray();
      b.update(dt); stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
      if (wr.charging && !a.intent.fire && released === null) released = wr.charge;
      a.update(dt); G.projectiles.update(dt); G.paint.advanceSimulation(dt);
    }
    assert.equal(f.rounds.length, id === 's3-stringer-explosion' ? 5 : 3, label + ': exactly one funded volley');
    assert.ok(released !== null && released <= .25, label + ': short release, got ' + released);
    assert.equal(b._stringerPaintShotIdx, 1, label + ': exactly one paint count');
    if (id === 's3-stringer-explosion') {
      assert.equal(b._stringerLowPaintRun, 1, label + ': exactly one short volley');
      assert.ok(b._stringerTileT >= .5 && b._stringerTileT <= 1, label + ': at most one forward tile advance');
    }
    assert.ok(a.ink > 2, label + ': remaining reserve');
  }
});


test('ranked aimed defense cannot inherit a discarded short paint plan', async () => {
  const f = await makeBotSpecialFixture(), { G } = f;
  for (const hz of [30, 60, 120]) {
    G.actors.length = 0; G.projectiles.clear(); f.rounds.length = 0; G.time = 0;
    const id = 's3-stringer-normal';
    const a = f.make(f.WEAPONS[id].special, 0, [0, 0, 0], id), b = f.brain(a);
    a.nid = '0:0'; a.special = 0; a.ink = 12.1;
    const dt = 1 / hz, wr = a.weaponRunner, label = id + ' ' + hz;
    const row = { id: '0:0', team: 0, alive: true, grounded: true, pos: [0, 0, 0] };
    let goal = { action: 'defend', pos: [0, 0, 0], aim: [0, 1, 10] };
    G.match.mode = 'zones';
    const ranked = G.match.ranked = { mode: 'zones', stage: {}, frame: { actors: [row], inputs: {} },
      rule: { state: { controllingTeam: 1 }, botGoal: () => goal } };
    let switched = false, released = null;
    for (let i = 0; i < hz * 3 && !f.rounds.length; i++) {
      ranked.elapsed = G.time = i * dt; row.pos = a.pos.toArray();
      if (wr.charging && a.ink / 100 <= botMinSafeInkFrac(a.weapon)) {
        switched = true;
        goal = { action: 'paint', pos: [0, 0, 0] };
      }
      b.update(dt); stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
      assert.notEqual(b._stringerPaintShort, true, label + ': no speculative short plan');
      if (wr.charging && !a.intent.fire && released === null) released = wr.charge;
      a.update(dt); G.projectiles.update(dt); G.paint.advanceSimulation(dt);
    }
    assert.equal(switched, true, label + ': crossed low-ink threshold during defense');
    assert.equal(f.rounds.length, 3, label + ': exactly one volley');
    assert.ok(released !== null && released >= b.chargeRelease, label + ': long release, got ' + released);
    assert.ok(a.ink > 2, label + ': reserve');
  }
});


test('ranked transit admits a short Tri-Stringer draw and retains it at the objective', async () => {
  const f = await makeBotSpecialFixture(), { G, THREE } = f;
  for (const hz of [30, 60, 120]) for (const direct of [false, true]) {
    G.actors.length = 0; G.projectiles.clear(); f.rounds.length = 0; G.time = 0;
    const id = 's3-stringer-normal';
    const a = f.make(f.WEAPONS[id].special, 0, [0, 0, 0], id), b = f.brain(a);
    // Exercise both the full wrapper above native refill entry, and the
    // transit controller's lower admission floor independently. In the
    // latter case the first real payment crosses the objective start floor.
    a.nid = '0:0'; a.special = 0; a.ink = direct ? 11.0 : 12.1;
    const dt = 1 / hz, wr = a.weaponRunner, label = id + ' transit ' + hz + (direct ? ' low floor' : ' wrapper');
    assert.ok(a.ink / 100 > Math.max(.08, botMinSafeInkFrac(a.weapon)), label + ': can admit transit shot');
    assert.ok(a.ink > a.weapon.inkFull + 2, label + ': full-draw reserve');
    const row = { id: '0:0', team: 0, alive: true, grounded: true, pos: [0, 0, 0] };
    let goal = { action: 'paint', pos: [0, 0, 10] };
    G.match.mode = 'zones';
    const ranked = G.match.ranked = { mode: 'zones', stage: {}, frame: { actors: [row], inputs: {} },
      rule: { state: {}, botGoal: () => goal } };
    let admitted = false, switched = false, released = null;
    for (let i = 0; i < hz * 3 && !f.rounds.length; i++) {
      ranked.elapsed = G.time = i * dt; row.pos = a.pos.toArray();
      if (admitted && wr.charging && wr.catalogState.paid > 0) {
        if (direct && !switched) assert.ok(a.ink / 100 <= botMinSafeInkFrac(a.weapon), label + ': below start floor');
        switched = true;
        goal = { action: 'paint', pos: row.pos.slice() };
      }
      if (direct && i === 0) {
        const transit = applyRankedNavMovementPaint(b, dt, new THREE.Vector3(0, 0, 1),
          { x: 0, y: 0, z: 10 }, goal, ranked, ranked.frame, G,
          { action: 'paint', horizontal: 10, dy: 0, weaponRange: a.weapon.range });
        assert.equal(transit.handled, true, label + ': transit handled');
        assert.equal(transit.stringerPaintOwnsInput, true, label + ': transit owns input');
      } else b.update(dt);
      stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
      if (!admitted && !wr.charging && a.intent.fire) {
        assert.equal(b._rkNavPrevState, 'paint', label + ': transit owns admission');
        assert.equal(b._stringerPaintShort, true, label + ': retained transit short plan');
        admitted = true;
      }
      if (wr.charging && !a.intent.fire && released === null) released = wr.charge;
      a.update(dt); G.projectiles.update(dt); G.paint.advanceSimulation(dt);
    }
    assert.ok(admitted && switched, label + ': paid transit-to-objective handoff');
    assert.equal(f.rounds.length, 3, label + ': exactly one volley');
    assert.ok(released !== null && released <= .25, label + ': short release, got ' + released);
    assert.ok(a.ink > 2, label + ': reserve');
  }
});


test('paid ranked draws do not apply Ink Saver Main twice to catalogue costs', () => {
  const a = {
    weapon: { kind: 'stringer', sourceMainActor: 'WeaponStringerNormal',
      catalogRecord: { family: 'stringer' }, inkMin: 4, inkFull: 6.8, inkTankScale: 1 },
    s3: { modifiers: { inkSaverMain: .8 } },
    weaponRunner: { charging: true, catalogState: { paid: 3.5 } },
    intent: {}, ink: 3,
  };
  assert.equal(botCanFinishRankedDraw(a, true), false, 'underpaid minimum');
  assert.equal(botCanFinishRankedDraw(a), false, 'underfunded full charge');
  a.weaponRunner.catalogState.paid = 4;
  assert.equal(botCanFinishRankedDraw(a, true), true, 'geared minimum paid once');
  a.ink = 5;
  assert.equal(botCanFinishRankedDraw(a), true, 'full charge plus reserve funded');
  a.weapon.inkTankScale = 2;
  a.weaponRunner.catalogState.paid = 1.9;
  assert.equal(botCanFinishRankedDraw(a, true), false, 'tank scale does not double gear');
  a.weaponRunner.catalogState.paid = 2;
  assert.equal(botCanFinishRankedDraw(a, true), true, 'correct scaled minimum');
});

test('legacy short Stringer draw applies gear and tank scale exactly once', () => {
  const a = {
    weapon: { kind: 'stringer', sourceMainActor: 'WeaponStringerNormal',
      inkMin: 4, inkFull: 6.8, inkTankScale: 2 },
    s3: { modifiers: { inkSaverMain: .8 } },
    weaponRunner: { charging: true, catalogState: { paid: 1.59 } },
    intent: {}, ink: 3,
  };
  assert.equal(botCanFinishRankedDraw(a, true), false, 'below geared scaled minimum');
  a.weaponRunner.catalogState.paid = 1.6;
  assert.equal(botCanFinishRankedDraw(a, true), true, 'exact geared scaled minimum');
  a.ink = 2;
  assert.equal(botCanFinishRankedDraw(a, true), false, 'objective reserve still required');
  a.ink = 3;
  a.s3.modifiers.inkSaverMain = 1.2;
  a.weaponRunner.catalogState.paid = 2.1;
  assert.equal(botCanFinishRankedDraw(a, true), false, 'higher cost cannot release underpaid');
  a.weaponRunner.catalogState.paid = 2.4;
  assert.equal(botCanFinishRankedDraw(a, true), true, 'higher exact cost funded');
});

