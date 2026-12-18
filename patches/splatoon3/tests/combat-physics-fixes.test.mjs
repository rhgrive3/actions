import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fixture} from './source-fixture.mjs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';

const actorSourcePath = new URL('../../../inkwave-public/src/game/actor.js', import.meta.url);

function makeWorld(f, boxes = [{kind: 'box', min: [-100, -0.5, -100], max: [100, 0, 100]}]) {
  const {G, THREE} = f;
  G.projectiles.clear();
  G.scene = new THREE.Scene();
  G.actors = [];
  G.mode = 'match';
  G.time = 0;
  G.level = new f.Level({
    bounds: {minX: -100, maxX: 100, minZ: -100, maxZ: 100},
    spawnPads: [[-80, 0, 0], [80, 0, 0]],
    spawnBarrier: 0,
    single: boxes,
    half: [],
  });
  G.physics = new f.Physics(G.level);
  G.paint = {sample: () => 0, splat: () => 0};
  const match = new f.Match({duration: 180});
  match.state = 'playing';
  G.match = match;
  match.actors = G.actors;
  return match;
}

const f = await fixture({
  fullRuntime: true,
  productionComposition: true,
  realProjectiles: true,
  extraExports: "export {Match} from './inkwave-public/src/game/match.js';",
});

test('adapter composition: adaptBuildSource("src/game/actor.js", raw) stays 100% green', () => {
  const raw = fs.readFileSync(actorSourcePath, 'utf8');
  const adapted = adaptBuildSource('src/game/actor.js', raw);
  assert.equal(typeof adapted, 'string');
  assert.ok(adapted.length > raw.length * 0.8);
  assert.ok(adapted.includes('squidSpawn'), 'canSuperJump squidSpawn guard preserved in adapted source');
});

test('B2-P0-1: Crab Tank enters 25F finish phase, detaches ball immediately, and ejects pilot when 500 HP armor breaks (exact, overflow, lethal, activeStep)', () => {
  const match = makeWorld(f);

  // Case A: Exact 500 damage while rolling in ball mode enters 25F finish phase, releases ball mesh immediately, and ends after 25F.
  {
    const pilot = f.make();
    const enemy = f.make();
    enemy.team = 1;
    pilot.weapon = {...pilot.weapon, special: 'crabTank', specialCost: 100};
    pilot.special = 100;
    f.G.actors = [pilot, enemy];
    pilot._startSpecial();
    pilot.intent.squid = true;
    pilot._updateSpecial(1 / 60);
    const state = pilot._s3AllSpecialState;
    assert.ok(state && state.id === 'crabTank');
    assert.equal(state.armorHP, 500);
    const ballMesh = state.ballMesh;
    assert.ok(ballMesh && ballMesh.parent === f.G.scene);

    pilot.damage(500, enemy, 'shot');
    assert.equal(pilot.specialActive?.phase, 'finish', 'exact 500 damage enters Crab Tank 25F finish phase');
    assert.equal(pilot._s3AllSpecialState?.phase, 'finish', 'Crab Tank state enters finish phase');
    assert.equal(pilot._s3AllSpecialState?.finishReason, 'armorBreak');
    assert.equal(ballMesh.parent, null, 'Crab Tank ball mesh detached from scene immediately');
    assert.equal(state.ballMesh, null, 'Crab Tank state releases ball mesh immediately');
    assert.equal(pilot.hp, 100, 'exact 500 armor break deals 0 overflow to pilot');
    assert.equal(pilot.alive, true, 'pilot survives exact armor break');
    for (let i = 0; i < 24; i++) pilot._updateSpecial(1 / 60);
    assert.equal(pilot.specialActive?.phase, 'finish', 'Crab Tank remains in finish phase before 25F');
    pilot._updateSpecial(1 / 60);
    assert.equal(pilot.specialActive, null, 'Crab Tank ends after 25F finish phase');
    assert.equal(pilot._s3AllSpecialState, null, 'Crab Tank special state cleared after 25F finish');
  }

  // Case B: Non-lethal overflow (480 + 60 = 540) applies 40 overflow damage to pilot, enters 25F finish, and ends after 25F.
  {
    const pilot = f.make();
    const enemy = f.make();
    enemy.team = 1;
    pilot.weapon = {...pilot.weapon, special: 'crabTank', specialCost: 100};
    pilot.special = 100;
    f.G.actors = [pilot, enemy];
    pilot._startSpecial();
    pilot._updateSpecial(1 / 60);

    pilot.damage(480, enemy, 'shot');
    assert.equal(pilot.specialActive?.id, 'crabTank', 'Crab Tank remains active at 20 armor HP');
    assert.equal(pilot._s3AllSpecialState?.armorHP, 20);
    assert.equal(pilot.hp, 100);

    pilot.damage(60, enemy, 'shot');
    assert.equal(pilot.specialActive?.phase, 'finish', 'overflow break enters Crab Tank 25F finish phase');
    assert.equal(pilot._s3AllSpecialState?.phase, 'finish');
    assert.equal(pilot.hp, 60, '40 overflow damage applied to pilot');
    assert.equal(pilot.alive, true);
    for (let i = 0; i < 25; i++) pilot._updateSpecial(1 / 60);
    assert.equal(pilot.specialActive, null, 'Crab Tank ends after 25F finish phase');
    assert.equal(pilot._s3AllSpecialState, null);
  }

  // Case C: Lethal overflow (700) records lethal HP, enters finish phase immediately, and splats cleanly on next frame (1F lethal delay).
  {
    const pilot = f.make();
    const enemy = f.make();
    enemy.team = 1;
    pilot.weapon = {...pilot.weapon, special: 'crabTank', specialCost: 100};
    pilot.special = 100;
    f.G.actors = [pilot, enemy];
    pilot._startSpecial();
    pilot._updateSpecial(1 / 60);

    pilot.damage(700, enemy, 'shot');
    assert.ok(pilot.hp <= 0, 'lethal overflow reduces pilot hp <= 0');
    assert.equal(pilot.specialActive?.phase, 'finish', 'Crab Tank enters finish phase on lethal armor break');
    f.tick(pilot, 2);
    assert.equal(pilot.alive, false, 'pilot splats cleanly after 1F lethal delay');
    assert.equal(pilot.specialActive, null);
  }

  // Case D: activeStep guard enters 25F finish phase and detaches ball immediately if armorHP is already <= 0.
  {
    const pilot = f.make();
    pilot.weapon = {...pilot.weapon, special: 'crabTank', specialCost: 100};
    pilot.special = 100;
    f.G.actors = [pilot];
    pilot._startSpecial();
    pilot.intent.squid = true;
    pilot._updateSpecial(1 / 60);
    const ballMesh = pilot._s3AllSpecialState.ballMesh;
    pilot._s3AllSpecialState.armorHP = 0;
    pilot._updateSpecial(1 / 60);
    assert.equal(pilot.specialActive?.phase, 'finish', 'activeStep enters finish phase when armorHP <= 0');
    assert.equal(ballMesh.parent, null);
    for (let i = 0; i < 25; i++) pilot._updateSpecial(1 / 60);
    assert.equal(pilot.specialActive, null, 'Crab Tank ends after 25F finish phase');
    assert.equal(pilot._s3AllSpecialState, null);
  }

  match.dispose();
  f.G.projectiles.clear();
});

test('B2-P0-2: Triple Splashdown analytic rise clamps below ceiling/bridge and never clips to upper deck', () => {
  const match = makeWorld(f, [
    {kind: 'box', min: [-100, -0.5, -100], max: [100, 0, 100]},
    // Low overhead bridge/ceiling slab from y=3.0 to y=3.6 over x in [-10, 10], z in [-10, 10]
    {kind: 'box', min: [-10, 3.0, -10], max: [10, 3.6, 10]},
  ]);

  // Under the bridge at (0, 0, 0)
  const under = f.make();
  under.weapon = {...under.weapon, special: 'tripleSplashdown', specialCost: 100};
  under.special = 100;
  under.pos.set(0, 0, 0);
  under.grounded = true;
  f.G.actors = [under];
  under._startSpecial();

  let peakUnder = 0;
  for (let i = 0; i < 120 && under.specialActive; i++) {
    under._updateSpecial(1 / 60);
    f.G.time += 1 / 60;
    if (under.pos.y > peakUnder) peakUnder = under.pos.y;
  }

  const maxAllowedFeetY = 3.0 - f.PLAYER.height + 0.05;
  assert.ok(
    peakUnder <= maxAllowedFeetY,
    `peak feet y (${peakUnder.toFixed(3)}) must stay below ceiling underside (${maxAllowedFeetY.toFixed(3)})`
  );
  assert.equal(under.specialActive, null, 'Triple Splashdown completes cleanly under ceiling');
  assert.ok(under.pos.y < 0.2, `actor lands back on lower floor, not upper deck (y=${under.pos.y.toFixed(3)})`);

  // In open sky at (25, 0, 0) — full rise is preserved
  const open = f.make();
  open.weapon = {...open.weapon, special: 'tripleSplashdown', specialCost: 100};
  open.special = 100;
  open.pos.set(25, 0, 0);
  open.grounded = true;
  f.G.actors = [open];
  open._startSpecial();

  let peakOpen = 0;
  for (let i = 0; i < 120 && open.specialActive; i++) {
    open._updateSpecial(1 / 60);
    f.G.time += 1 / 60;
    if (open.pos.y > peakOpen) peakOpen = open.pos.y;
  }

  assert.ok(peakOpen > 5.5, `open-sky Triple Splashdown still reaches full rise (peak=${peakOpen.toFixed(3)})`);
  assert.equal(open.specialActive, null);
  assert.ok(Math.abs(open.pos.y) < 0.1);

  match.dispose();
  f.G.projectiles.clear();
});

test('B2-P1-1: Splatana forward-stepped charge slash during Zipcaster ready does not lock s.lunge forever', () => {
  const match = makeWorld(f);

  // 1) During Zipcaster ready (where _horizontal is bypassed by Zipcaster moveActor)
  const actor = f.make('s3-saber-heavy');
  actor.weapon = {...actor.weapon, special: 'zipcaster', specialCost: 100};
  actor.special = 100;
  actor.pos.set(0, 0, 0);
  actor.grounded = true;
  actor.form = 'kid';
  actor.aimDir.set(0, 0, 1);
  f.G.actors = [actor];

  actor._startSpecial();
  // Advance past Zipcaster startup into ready phase
  for (let i = 0; i < 20; i++) {
    actor._updateSpecial(1 / 60);
    f.G.time += 1 / 60;
  }
  assert.equal(actor._s3AllSpecialState?.id, 'zipcaster');
  assert.equal(actor._s3AllSpecialState?.phase, 'ready');

  // Hold forward + charge Splatana via real Zipcaster _updateSpecial loop, then release fire
  actor.intent.move.set(0, 0, 1);
  actor.intent.fire = true;
  for (let i = 0; i < 25; i++) {
    actor._updateSpecial(1 / 60);
    f.G.time += 1 / 60;
  }
  actor.intent.fire = false;
  actor._updateSpecial(1 / 60);
  f.G.time += 1 / 60;
  const cs = actor.weaponRunner.catalogState;
  assert.ok(cs.lunge && cs.lunge.remaining > 0, 'forward-stepped charge slash created active lunge');
  assert.equal(actor.weaponRunner.busy(), true);

  // Continue Zipcaster ready frames where _horizontal is NOT called (bypassed by Zipcaster)
  const initialRemaining = cs.lunge.remaining;
  for (let i = 0; i < 80; i++) {
    actor._updateSpecial(1 / 60);
    f.G.time += 1 / 60;
  }

  assert.equal(cs.lunge, null, `s.lunge must clear instead of locking at ${initialRemaining}`);
  assert.equal(actor.weaponRunner.busy(), false, 'busy() must unlock after lunge and post-swing delay complete');
  assert.ok(actor.weaponRunner.moveSpeed() > 0, 'moveSpeed() must not remain locked at 0');

  // 2) Normal (non-Zipcaster) lunge must NOT double-step when both _horizontal and weaponRunner.update run
  const normal = f.make('s3-saber-heavy');
  normal.pos.set(5, 0, 0);
  normal.grounded = true;
  normal.form = 'kid';
  normal.aimDir.set(0, 0, 1);
  normal.intent.move.set(0, 0, 1);
  for (let i = 0; i < 25; i++) {
    normal.weaponRunner.update(1 / 60, {fire: true});
  }
  normal.weaponRunner.update(1 / 60, {fire: false});
  const normalLunge = normal.weaponRunner.catalogState.lunge;
  assert.ok(normalLunge && normalLunge.remaining > 0);
  const remBefore = normalLunge.remaining;
  // One normal frame: _horizontal runs, then weaponRunner.update runs
  normal._horizontal(1 / 60, false);
  normal.weaponRunner.update(1 / 60, {fire: false});
  const remAfter = normal.weaponRunner.catalogState.lunge?.remaining ?? 0;
  const elapsed = remBefore - remAfter;
  assert.ok(
    Math.abs(elapsed - 1 / 60) < 1e-4,
    `normal frame must advance lunge by 1/60s, not double-step (elapsed=${elapsed})`
  );

  match.dispose();
  f.G.projectiles.clear();
});

test('B2-P1-10: High-speed Slam (-34 m/s) and Triple Splashdown (-39 m/s) land on thin ledges at 30Hz and 60Hz', () => {
  const match = makeWorld(f, [
    // Deep lower floor so falling off the ledge is unmistakable
    {kind: 'box', min: [-100, -10.5, -100], max: [100, -10, 100]},
    // Thin 0.15m ledge at y=[1.85, 2.0], width 1.4m x 1.4m
    {kind: 'box', min: [-0.7, 1.85, -0.7], max: [0.7, 2.0, 0.7]},
  ]);

  for (const specialId of ['slam', 'tripleSplashdown']) {
    for (const hz of [30, 60]) {
      const dt = 1 / hz;
      const actor = f.make();
      actor.weapon = {...actor.weapon, special: specialId, specialCost: 100};
      actor.special = 100;
      // Stand near the ledge edge where horizontal collideBody would shove the actor off if descent penetrates the 0.15m slab
      actor.pos.set(0.35, 2.0, 0);
      actor.grounded = true;
      actor._resolve(false, 2.0, false);
      f.G.actors = [actor];

      actor._startSpecial();
      for (let i = 0; i < hz * 3 && actor.specialActive; i++) {
        actor._updateSpecial(dt);
        f.G.time += dt;
      }

      assert.equal(actor.specialActive, null, `${specialId} at ${hz}Hz finishes`);
      assert.ok(
        Math.abs(actor.pos.y - 2.0) < 0.05,
        `${specialId} at ${hz}Hz lands on top of thin ledge (y=${actor.pos.y.toFixed(3)}, x=${actor.pos.x.toFixed(3)})`
      );
      assert.ok(
        Math.abs(actor.pos.x) < 0.75,
        `${specialId} at ${hz}Hz is not shoved off thin ledge (x=${actor.pos.x.toFixed(3)})`
      );
    }
  }

  match.dispose();
  f.G.projectiles.clear();
});

test('B1-P0-2 (actor.js half): canSuperJump() returns false while squidSpawn is active', () => {
  const match = makeWorld(f);
  const actor = f.make();
  actor.alive = true;
  actor.specialActive = null;
  actor.superJump = null;
  actor.s3 = {...(actor.s3 || {}), squidSpawn: null};

  assert.equal(actor.canSuperJump(), true, 'canSuperJump() is true normally');

  actor.s3.squidSpawn = {active: true, phase: 'launch'};
  assert.equal(actor.canSuperJump(), false, 'canSuperJump() is false during squidSpawn');

  actor.s3.squidSpawn = null;
  assert.equal(actor.canSuperJump(), true, 'canSuperJump() is true again after squidSpawn clears');

  match.dispose();
  f.G.projectiles.clear();
});
