// m3-r6 (F1): while a target is hidden (_targetHidden()), the bot brain must
// never read the enemy's LIVE state (pos/vel/form/alive). Decisions may use
// only legal information: lastSeenPos (last sighting spot), the frozen
// last-seen form, timers, and the bot's own state. Moving only the enemy's
// true position while it is unseen must not change the loss judgment, the
// retreat choice, or the ghost the brain aims at. While visible
// (seeTimer > 1) behavior is unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { DIFFICULTY } from '../../../inkwave-public/src/config.js';
import { shouldBrushAllowCommonRetreat } from '../runtime/bot-ai-brush.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const botsSrc = fs.readFileSync(
  path.resolve(__dirname, '../../../inkwave-public/src/game/bots.js'), 'utf8');

function extractMethod(name) {
  const start = botsSrc.indexOf(`  ${name}(`);
  assert.ok(start >= 0, `${name} must exist in bots.js`);
  const braceStart = botsSrc.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < botsSrc.length; i++) {
    if (botsSrc[i] === '{') depth++;
    else if (botsSrc[i] === '}' && --depth === 0) {
      return botsSrc.slice(start, i + 1);
    }
  }
  assert.fail(`${name} body must be extractable`);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mathShim(seed) {
  return { hypot: Math.hypot, min: Math.min, max: Math.max, abs: Math.abs, cos: Math.cos, sin: Math.sin, PI: Math.PI, random: mulberry32(seed) };
}

// Compose the extracted BotBrain methods onto a plain brain object.
function composeBrain(G, seed = 42) {
  const methods = ['_perceive', '_pickRetreat', '_trackedTarget', '_targetHidden']
    .map(extractMethod).join(',\n');
  const obj = new Function('G', '_v', '_v2', '_v3', '_stats', 'THREE', 'Math',
    `return ({${methods}});`)(
    G, new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), {}, THREE, mathShim(seed));
  return obj;
}

function makeEnemy(pos, form = 'kid', alive = true) {
  return {
    id: 'enemy', team: 1, alive, form,
    anim: { form: form === 'squid' ? 'swim' : 'kid' },
    pos: new THREE.Vector3(...pos), vel: new THREE.Vector3(0, 0, 0),
  };
}

function hiddenBrain({ enemy, lastSeen, form = 'kid' }) {
  const local = { id: 'bot', team: 0, alive: true, pos: new THREE.Vector3(0, 0, 0), weapon: { id: 'shooter' } };
  const G = {
    actors: [local, enemy],
    physics: { los: () => false },
    paint: { regionStats: (x, y, z, r, team, out) => { out.own = 1; out.enemy = 0; out.empty = 0; out.n = 1; return out; } },
  };
  const brain = composeBrain(G);
  Object.assign(brain, {
    a: local, diff: DIFFICULTY.normal, target: enemy,
    seeTimer: 0.5, lostTimer: 0, react: 0, repath: 10, acqT: 10, acqSignY: 0, acqSignP: 0,
    hasLastSeen: true, lastSeenPos: new THREE.Vector3(...lastSeen), _lastSeenForm: form,
  });
  return { brain, G, local };
}

// HT-1: loss judgment (aw + 6 drop) uses lastSeenPos, never the live position.
test('HT-1a: hidden target is NOT dropped just because its true position moved far away', () => {
  const enemy = makeEnemy([100, 0, 0]); // live position far beyond aw+6 = 27
  const { brain } = hiddenBrain({ enemy, lastSeen: [5, 0, 0] });
  brain._perceive();
  assert.equal(brain.target, enemy, 'last sighting is 5m away: target must be retained');
});

test('HT-1b: hidden target IS dropped when the last-seen spot is beyond aw + 6, even if the live enemy is near', () => {
  const enemy = makeEnemy([5, 0, 0], 'squid'); // swimming: unperceived this tick
  const { brain } = hiddenBrain({ enemy, lastSeen: [100, 0, 0] });
  brain._perceive();
  assert.equal(brain.target, null, 'last sighting is 100m away: target must be dropped');
});

test('HT-1c: visible enemy is still acquired exactly as before', () => {
  const enemy = makeEnemy([10, 0, 0]);
  const local = { id: 'bot', team: 0, alive: true, pos: new THREE.Vector3(0, 0, 0), weapon: { id: 'shooter' } };
  const G = { actors: [local, enemy], physics: { los: () => true } };
  const brain = composeBrain(G);
  Object.assign(brain, {
    a: local, diff: DIFFICULTY.normal, target: null,
    seeTimer: 0, lostTimer: 0, react: 0, repath: 10, acqT: 10, acqSignY: 0, acqSignP: 0,
    hasLastSeen: false, lastSeenPos: new THREE.Vector3(), _lastSeenForm: 'kid',
  });
  brain._perceive();
  assert.equal(brain.target, enemy, 'visible enemy inside awareness must be acquired');
  assert.equal(brain.seeTimer, 1.2, 'sighting refreshes seeTimer as before');
  assert.ok(brain.react > 0, 'reaction delay still applies on acquisition');
});

// HT-2: retreat destination choice ignores the hidden enemy's live position.
function retreatGoalWithTruePos(truePos) {
  const enemy = makeEnemy(truePos);
  const { brain } = hiddenBrain({ enemy, lastSeen: [5, 0, 0] });
  let captured = null;
  brain._pathTo = (p) => { captured = { x: p.x, z: p.z }; brain.repath = 1.0; };
  brain._pickRetreat();
  assert.ok(captured, 'a retreat goal must be chosen');
  return captured;
}

test('HT-2a: hidden retreat choice is identical for different unseen true positions', () => {
  const east = retreatGoalWithTruePos([20, 0, 0]);
  const west = retreatGoalWithTruePos([-20, 0, 0]);
  assert.ok(Math.abs(east.x - west.x) < 1e-9 && Math.abs(east.z - west.z) < 1e-9,
    `retreat goal must not depend on unseen true pos (east=${JSON.stringify(east)}, west=${JSON.stringify(west)})`);
});

test('HT-2b: visible retreat choice still uses the live position', () => {
  const goalFor = (truePos) => {
    const enemy = makeEnemy(truePos);
    const { brain } = hiddenBrain({ enemy, lastSeen: [5, 0, 0] });
    brain.seeTimer = 1.2; // latest tick saw it: _trackedTarget returns the live actor
    let captured = null;
    brain._pathTo = (p) => { captured = { x: p.x, z: p.z }; brain.repath = 1.0; };
    brain._pickRetreat();
    assert.ok(captured, 'a retreat goal must be chosen');
    return captured;
  };
  assert.ok(goalFor([20, 0, 0]).x < 0, 'visible threat to the east: retreat goal must be west');
  assert.ok(goalFor([-20, 0, 0]).x > 0, 'visible threat to the west: retreat goal must be east');
});

// HT-3: ghost form is the frozen last-seen form, not the live form.
test('HT-3: tracked ghost keeps the frozen last-seen form while hidden; identity while visible', () => {
  const enemy = makeEnemy([8, 0, 0], 'kid'); // live form changed unseen
  const { brain } = hiddenBrain({ enemy, lastSeen: [8, 0, 0], form: 'squid' });
  const ghost = brain._trackedTarget();
  assert.notEqual(ghost, enemy, 'hidden target must be represented by the ghost');
  assert.equal(ghost.form, 'human', 'ghost form must come from the frozen sighting (squid), not the live form (kid)');
  assert.equal(ghost.pos.x, 8, 'ghost pos is the last sighting spot');
  brain.seeTimer = 1.2;
  assert.equal(brain._trackedTarget(), enemy, 'visible target is still the live actor');
});

// HT-4: brush retreat suppression must not fall back to the live position
// when there is no sighting record.
test('HT-4: brush decision returns default true without a legal target position', () => {
  const brain = {
    target: { pos: new THREE.Vector3(0, 0, 2) }, seeTimer: 0.5,
    hasLastSeen: false, lastSeenPos: null,
  };
  const actor = { pos: new THREE.Vector3(0, 0, 0), weapon: { id: 's3-brush-mini' } };
  assert.equal(shouldBrushAllowCommonRetreat(brain, actor, 1, 1), true,
    'no legal position (no sighting record): must not use the live position 2m away');
});
