// Normal-difficulty Bot aim humanizing (runtime/bot-aim-humanize.mjs, owner report 2026-12-18).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { botPerceivedVel, botAimLeadOffset, botAimBeforePerceive, botAimAfterPerceive, REACQUIRE_HIDDEN_S } from '../runtime/bot-aim-humanize.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, 'inkwave-public', rel), 'utf8');
const vel = (x, z) => ({ x, y: 0, z });

test('only Normal gets the aim humanizing values; Easy and Hard are unchanged', () => {
  const cfg = adaptBuildSource('src/config.js', read('src/config.js'));
  const line = (id) => cfg.split('\n').find((l) => l.startsWith(`  ${id}:`));
  assert.match(line('normal'), /leadLag: 0\.3, trackLag: 0\.15, reacquire: 0\.6 \},$/);
  assert.equal(line('easy'), "  easy:   { id: 'easy',   name: 'Chill',  reaction: 0.55, aimError: 0.11, fireDiscipline: 0.55, awareness: 16, aimOmega: 9,  aimTurn: 7 },");
  assert.equal(line('hard'), "  hard:   { id: 'hard',   name: 'Fierce', reaction: 0.17, aimError: 0.03, fireDiscipline: 0.95, awareness: 26, aimOmega: 18, aimTurn: 14 },");
});

test('composed bots.js wires the perception hooks and the perceived-velocity lead once', () => {
  const code = adaptBuildSource('src/game/bots.js', read('src/game/bots.js'));
  assert.equal(code.split('botAimBeforePerceive(this);\n      this._perceive();\n      botAimAfterPerceive(this);').length, 2);
  assert.equal(code.split('const _aimO = botAimLeadOffset(this, t, dt, lead);').length, 2);
  assert.ok(code.includes('t.pos.x + _aimO.x,'));
  assert.ok(!code.includes('t.pos.x + t.vel.x * lead'));
});

test('without leadLag/trackLag the Bot leads with the live velocity (old behavior)', () => {
  const t = { vel: vel(3, -1) };
  const brain = { diff: { reaction: 0.17 }, target: t };
  assert.equal(botPerceivedVel(brain, t, 1 / 60), t.vel);
  const o = botAimLeadOffset(brain, t, 1 / 60, 0.25);
  assert.equal(o.x, 3 * 0.25); assert.equal(o.z, -1 * 0.25);
});

test('trackLag: the aim point trails a target moving at a steady speed', () => {
  const t = { vel: vel(4, 0) };
  const brain = { diff: { leadLag: 0.3, trackLag: 0.15 }, target: t };
  let o;
  for (let i = 0; i < 180; i++) o = botAimLeadOffset(brain, t, 1 / 60, 0.1);
  assert.ok(Math.abs(o.x - 4 * (0.1 - 0.15)) < 0.01, `offset ${o.x}`);
  t.vel.x = 0;
  for (let i = 0; i < 180; i++) o = botAimLeadOffset(brain, t, 1 / 60, 0.1);
  assert.ok(Math.abs(o.x) < 0.01, 'a standing target is aimed at directly');
});

test('leadLag: the perceived velocity starts at rest and settles over the lag', () => {
  const t = { vel: vel(4, 0) };
  const brain = { diff: { leadLag: 0.3 }, target: t };
  let pv = botPerceivedVel(brain, t, 1 / 60);
  assert.ok(pv.x > 0 && pv.x < 0.3, `first frame ${pv.x}`);
  for (let i = 1; i < 18; i++) pv = botPerceivedVel(brain, t, 1 / 60);   // 0.3 s
  assert.ok(Math.abs(pv.x - 4 * (1 - Math.exp(-1))) < 0.05, `after one lag ${pv.x}`);
  // a strafe reversal is caught late: still moving the old way 0.1 s later
  t.vel.x = -4;
  for (let i = 0; i < 6; i++) pv = botPerceivedVel(brain, t, 1 / 60);
  assert.ok(pv.x > 0, `0.1 s after the reversal ${pv.x}`);
  // a new target starts from rest
  const u = { vel: vel(0, 5) };
  brain.target = u;
  pv = botPerceivedVel(brain, u, 1 / 60);
  assert.ok(pv.x === 0 && pv.z > 0 && pv.z < 0.4);
});

test('reacquire: a re-peek after REACQUIRE_HIDDEN_S out of sight gets a reaction delay', () => {
  const t = {};
  const brain = { diff: { reaction: 0.32, reacquire: 0.6 }, target: t, seeTimer: 1.2 - 0.2 * 3, lostTimer: 0.6, react: -1, acqT: 5 };
  botAimBeforePerceive(brain);
  brain.seeTimer = 1.2; brain.lostTimer = 0; brain.react -= 0.2;   // _perceive saw it again
  botAimAfterPerceive(brain);
  assert.ok(brain.react >= 0.32 * 0.6 * 0.7 - 1e-9 && brain.react <= 0.32 * 0.6 * 1.3 + 1e-9, `react ${brain.react}`);
  assert.equal(brain.acqT, 0);
  assert.ok(Math.abs(brain.acqSignY) <= 0.6 + 1e-9 && Math.abs(brain.acqSignY) >= 0.3 - 1e-9);
});

test('reacquire: a short flicker, a still-visible target or a new target are left alone', () => {
  const t = {};
  for (const [seeTimer, lostTimer] of [[1.0, REACQUIRE_HIDDEN_S - 0.2], [1.2, 0]]) {
    const brain = { diff: { reaction: 0.32, reacquire: 0.6 }, target: t, seeTimer, lostTimer, react: -1, acqT: 5 };
    botAimBeforePerceive(brain);
    brain.seeTimer = 1.2; brain.lostTimer = 0;
    botAimAfterPerceive(brain);
    assert.equal(brain.react, -1); assert.equal(brain.acqT, 5);
  }
  const brain = { diff: { reaction: 0.32, reacquire: 0.6 }, target: t, seeTimer: 0.6, lostTimer: 1.2, react: -1, acqT: 5 };
  botAimBeforePerceive(brain);
  brain.target = {}; brain.seeTimer = 1.2;
  botAimAfterPerceive(brain);
  assert.equal(brain.react, -1);
});

test('without reacquire no Math.random is drawn (Easy/Hard RNG streams unchanged)', () => {
  const orig = Math.random;
  let draws = 0;
  Math.random = () => { draws++; return 0.5; };
  try {
    const brain = { diff: { reaction: 0.17 }, target: {}, seeTimer: 0.2, lostTimer: 1, react: -1 };
    botAimBeforePerceive(brain); brain.seeTimer = 1.2; botAimAfterPerceive(brain);
    assert.equal(draws, 0); assert.equal(brain.react, -1);
  } finally { Math.random = orig; }
});
