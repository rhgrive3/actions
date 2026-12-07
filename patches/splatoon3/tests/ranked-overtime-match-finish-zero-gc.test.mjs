import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';

import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { RankedEngine } from '../runtime/ranked/engine.mjs';
import { RankedWorld } from '../runtime/ranked/world.mjs';

function makeClamsStage() {
  return {
    id: 'test-clams',
    clams: {
      goals: [[0, 0, 20], [0, 0, -20]],
      spawns: [[5, 0, 0], [-5, 0, 0]],
    },
  };
}

test('M-1: Clams beginOvertime enters comeback overtime when losing team has an active pendingBreak drill', () => {
  const engine = new RankedEngine('clams', makeClamsStage());
  // Team 1 leads (counts: [100, 80]); Team 0 has 0 clams in inventory/field,
  // but its Power Clam is mid-drill (pendingBreak) on Team 0's attack basket.
  engine.score(1, 20);
  engine.rule.state.scoredPoints[1] = 20;
  engine.rule.state.clams = [];
  engine.rule.state.inventories = {};
  engine.rule.state.baskets[0].pendingBreak = {
    remaining: 0.6,
    pos: [0, 0.55, 20],
    sequence: 0,
  };

  // Regulation ends mid-drill.
  engine.time = 1 / 60;
  engine.update(1 / 60, { actors: [], inputs: {} });

  assert.equal(engine.time, 0);
  assert.equal(engine.overtime, true, 'must enter overtime while pendingBreak is active');
  assert.equal(engine.winner, null, 'must not finish immediately during pendingBreak');
  assert.equal(engine.rule.state.overtime.active, true);
  assert.equal(engine.rule.state.overtime.mode, 'comeback');
  assert.equal(engine.rule.state.overtime.requiresPowerOpportunity, true);

  // Advancing through the remainder of the drill keeps overtime alive and opens the basket.
  for (let i = 0; i < 40 && engine.winner === null; i++) {
    engine.update(1 / 60, { actors: [], inputs: {} });
  }
  assert.equal(engine.rule.state.baskets[0].barrierOpen, true, 'basket must open after drill finishes');
  assert.equal(engine.counts[0], 80, 'opening barrier awards 20 points');
  assert.equal(engine.winner, null, 'tied 80-80 keeps overtime active while basket is open');
});

test('M-1 negative control: Clams regulation still ends immediately when no power opportunity or pendingBreak exists', () => {
  const engine = new RankedEngine('clams', makeClamsStage());
  engine.score(1, 20);
  engine.rule.state.scoredPoints[1] = 20;
  engine.rule.state.clams = [];
  engine.rule.state.inventories = {};
  engine.rule.state.baskets[0].pendingBreak = null;

  engine.time = 1 / 60;
  engine.update(1 / 60, { actors: [], inputs: {} });

  assert.equal(engine.overtime, false);
  assert.equal(engine.winner, 1);
  assert.equal(engine.reason, 'time');
});

test('M-2: composed src/game/match.js clears both _s3BotForm and bot intent on the first finish tick', () => {
  const raw = fs.readFileSync('inkwave-public/src/game/match.js', 'utf8');
  const composed = adaptBuildSource('src/game/match.js', raw);

  assert.equal(
    composed.includes('} else if (a._s3BotForm) delete a._s3BotForm;'),
    false,
    'else-if must not split the bot intent reset else block',
  );
  const expectedBlock =
    'if (live) { a.bot._nativeTraversalHandled = false; a.bot.update(dt); stabilizeBotForm(a, dt, !!a.bot._nativeTraversalHandled); }\n' +
    '        else { if (a._s3BotForm) delete a._s3BotForm; a.intent.move.set(0, 0, 0); a.intent.fire = a.intent.squid = a.intent.sub = a.intent.jump = a.intent.special = false; }';
  assert.ok(composed.includes(expectedBlock), 'composed match.js must delete _s3BotForm inside the else block');

  // Execute the exact extracted bot loop from composed match.js on tick 1 of finish (Boss Mode path).
  const loopMatch = composed.match(
    /const live = this\.state === 'playing';\s+for \(const a of this\.actors\) \{[\s\S]*?\n    \}/,
  );
  assert.ok(loopMatch, 'bot loop found in composed match.js');
  const runBotLoop = new Function('dt', 'stabilizeBotForm', loopMatch[0]);

  const botActor = {
    bot: { update() { throw new Error('bot.update must not run during finish'); } },
    _s3BotForm: { squid: true, t: 0.1 },
    intent: {
      move: new THREE.Vector3(1, 0, -1),
      fire: true,
      squid: true,
      sub: true,
      jump: true,
      special: true,
    },
  };
  const fakeMatch = { state: 'finish', bossMode: {}, actors: [botActor] };
  runBotLoop.call(fakeMatch, 1 / 60, () => {});

  assert.equal(botActor._s3BotForm, undefined, '_s3BotForm must be deleted on tick 1 of finish');
  assert.deepEqual([botActor.intent.move.x, botActor.intent.move.y, botActor.intent.move.z], [0, 0, 0]);
  assert.equal(botActor.intent.fire, false);
  assert.equal(botActor.intent.squid, false);
  assert.equal(botActor.intent.sub, false);
  assert.equal(botActor.intent.jump, false);
  assert.equal(botActor.intent.special, false);
});

test('M-3: ranked Actor.prototype.update reuses _rankedInput and aim array in place across ticks', () => {
  const src = fs.readFileSync('patches/splatoon3/runtime/ranked/install.mjs', 'utf8');
  const fnMatch = src.match(/Actor\.prototype\.update = (function \(dt\) \{[\s\S]*?\n  \});/);
  assert.ok(fnMatch, 'Actor.prototype.update wrapper found in install.mjs');
  const buildWrappedUpdate = new Function(
    'G',
    'api',
    'actorUpdate',
    'catalogSplatanaThrowBlocked',
    'isCarrier',
    'interruptSpecialForObjective',
    'prepareCarrier',
    'resolveRainmakerShieldContact',
    `return ${fnMatch[1]};`,
  );

  const G = { match: { mode: 'clams', ranked: { rule: { state: {} } } } };
  const api = { PLAYER: { radius: 0.4, height: 1.5, squidHeight: 0.5 } };
  const wrappedUpdate = buildWrappedUpdate(
    G,
    api,
    () => 'ok',
    () => false,
    () => false,
    () => {},
    () => {},
    () => {},
  );

  const actor = {
    aimYaw: 0,
    aimPitch: 0,
    yaw: 0,
    intent: { fire: true, throw: false },
  };

  wrappedUpdate.call(actor, 1 / 60);
  const firstInput = actor._rankedInput;
  const firstAim = firstInput.aim;
  assert.equal(firstInput.fire, true);
  assert.equal(firstInput.throw, false);
  assert.equal(firstAim.length, 3);
  assert.ok(Math.abs(firstAim[0] - 0) < 1e-12);
  assert.ok(Math.abs(firstAim[1] - 0) < 1e-12);
  assert.ok(Math.abs(firstAim[2] - 1) < 1e-12);

  // Second tick with changed angles and intents must reuse the exact same object and aim array.
  actor.aimYaw = Math.PI / 2;
  actor.aimPitch = Math.PI / 6;
  actor.intent.fire = false;
  actor.intent.throw = true;
  wrappedUpdate.call(actor, 1 / 60);

  assert.equal(actor._rankedInput, firstInput, '_rankedInput object must be reused');
  assert.equal(actor._rankedInput.aim, firstAim, '_rankedInput.aim array must be reused');
  assert.equal(actor._rankedInput.fire, false);
  assert.equal(actor._rankedInput.throw, true);
  assert.ok(Math.abs(firstAim[0] - Math.cos(Math.PI / 6)) < 1e-12);
  assert.ok(Math.abs(firstAim[1] - 0.5) < 1e-12);
  assert.ok(Math.abs(firstAim[2] - 0) < 1e-12);

  // External replacement with a frozen object must not throw or break reuse on subsequent ticks.
  actor._rankedInput = Object.freeze({ fire: true, throw: true, aim: Object.freeze([0, 0, 1]) });
  actor.intent.fire = true;
  actor.intent.throw = false;
  wrappedUpdate.call(actor, 1 / 60);
  assert.equal(actor._rankedInput, firstInput);
  assert.equal(actor._rankedInput.fire, true);
  assert.equal(actor._rankedInput.throw, false);
});

test('M-5: RankedWorld._updateClams and _updateInventories reuse scratch buffers, keep state.clams intact, and render drills', () => {
  const G = {
    time: 2.5,
    scene: new THREE.Scene(),
    teamHex: ['#ff8a14', '#3675ff'],
  };
  const actor = {
    nid: 7,
    team: 0,
    slot: 0,
    pos: new THREE.Vector3(3, 0, 4),
    yaw: 0.5,
  };
  const match = { mode: 'clams', actors: [actor] };
  const world = new RankedWorld({ G, THREE }, match, makeClamsStage());

  try {
  const clamA = { id: 'clam-1', kind: 'small', team: null, pos: [1, 0, 2], velocity: [0, 0, 0], carrier: null };
  const stateClams = [clamA];
  const protoInventories = Object.create({ inheritedKey: { small: 3, power: false } });
  protoInventories['7'] = { small: 4, power: false };

  const engine = {
    rule: {
      state: {
        clams: stateClams,
        baskets: [
          { team: 0, pendingBreak: { remaining: 0.5, pos: [0, 0.55, 20], sequence: 0 } },
          { team: 1, pendingBreak: null },
        ],
        inventories: protoInventories,
      },
    },
  };

  world._updateClams(engine);
  world._updateInventories(engine);

  // state.clams must remain completely untouched.
  assert.equal(stateClams.length, 1);
  assert.equal(stateClams[0], clamA);

  // Drill marker must be rendered with expected position & spin.
  const drillMarker = world._clamMarkers.get('drill-0');
  assert.ok(drillMarker, 'drill-0 marker must be created');
  assert.equal(drillMarker.mesh.visible, true);
  assert.ok(Math.abs(drillMarker.mesh.position.x - 0) < 1e-9);
  assert.ok(Math.abs(drillMarker.mesh.position.y - (0.55 + 0.255)) < 1e-9);
  assert.ok(Math.abs(drillMarker.mesh.position.z - 20) < 1e-9);
  assert.ok(Math.abs(drillMarker.mesh.rotation.z - 2.5 * 24) < 1e-9);

  // Scratch buffers must be cleared in finally and reused across frames.
  const scratchArr = world._clamsScratch;
  const drillObj0 = world._drillScratch[0];
  assert.equal(scratchArr.length, 0);
  assert.equal(drillObj0.pos, null);

  G.time = 3.0;
  world._updateClams(engine);
  assert.equal(world._clamsScratch, scratchArr, '_clamsScratch must be reused');
  assert.equal(world._drillScratch[0], drillObj0, '_drillScratch[0] must be reused');
  assert.equal(world._clamsScratch.length, 0);
  assert.equal(world._drillScratch[0].pos, null);
  assert.ok(Math.abs(drillMarker.mesh.rotation.z - 3.0 * 24) < 1e-9);

  // _updateInventories must render own inventory and ignore inherited prototype keys.
  assert.equal(world._inventoryMarkers.has('7'), true);
  assert.equal(world._inventoryMarkers.get('7').visible, true);
  assert.equal(world._inventoryMarkers.has('inheritedKey'), false);

  // Re-entrant call during _updateClams must not corrupt the outer scratch array.
  const origMarker = world._clamMarker.bind(world);
  let reentered = false;
  world._clamMarker = (clam) => {
    if (!reentered) {
      reentered = true;
      world._updateClams(engine);
    }
    return origMarker(clam);
  };
  world._updateClams(engine);
  assert.equal(reentered, true);
  assert.equal(world._clamsScratch.length, 0);
  assert.equal(world._clamSetScratch.busy, false);

  } finally {
    world.dispose();
  }
});
