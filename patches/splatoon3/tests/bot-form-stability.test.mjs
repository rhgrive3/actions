import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stabilizeBotForm, BOT_FORM_HOLD } from '../runtime/bot-form-stability.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const bot = () => ({ alive: true, intent: { squid: false, fire: false, sub: false, special: false } });
// Count form changes the actor would see for a per-tick squid request.
function run(actor, requests, hz, extra = () => {}) {
  let changes = 0, last = null;
  requests.forEach((squid, i) => {
    actor.intent.squid = squid; actor.intent.fire = false; extra(actor, i);
    stabilizeBotForm(actor, 1 / hz);
    if (last !== null && actor.intent.squid !== last) changes++;
    last = actor.intent.squid;
  });
  return changes;
}

for (const hz of [30, 60, 120]) test(`an alternating squid request no longer flickers the CPU form at ${hz} Hz`, () => {
  const seconds = 2, requests = Array.from({ length: seconds * hz }, (_, i) => i % 2 === 0);
  const changes = run(bot(), requests, hz);
  assert.ok(changes <= Math.ceil(seconds / BOT_FORM_HOLD) + 1, 'at most one change per hold: ' + changes);
  assert.ok(changes >= 2, 'the CPU still changes form');
});

test('leaving squid form to shoot is immediate; diving again waits the hold', () => {
  const a = bot();
  a.intent.squid = true; stabilizeBotForm(a, 1); assert.equal(a.intent.squid, true);
  a.intent.squid = false; a.intent.fire = true; stabilizeBotForm(a, 1 / 60);
  assert.equal(a.intent.squid, false, 'fire pops out at once');
  a.intent.fire = false; a.intent.squid = true; stabilizeBotForm(a, 1 / 60);
  assert.equal(a.intent.squid, false, 'an immediate re-dive is held back');
  for (let t = 0; t < BOT_FORM_HOLD + .05; t += 1 / 60) { a.intent.squid = true; stabilizeBotForm(a, 1 / 60); }
  assert.equal(a.intent.squid, true, 'after the hold the CPU dives');
});

test('native traversal frames, climbing and specials pass the requested form through', () => {
  for (const setup of [a => { a.climbing = true; }, a => { a.specialActive = {}; }, a => { a.superJumpState = {}; }]) {
    const a = bot(); stabilizeBotForm(a, 1); setup(a);
    a.intent.squid = true; stabilizeBotForm(a, 1 / 60); assert.equal(a.intent.squid, true);
    a.intent.squid = false; stabilizeBotForm(a, 1 / 60); assert.equal(a.intent.squid, false);
  }
  const a = bot(); stabilizeBotForm(a, 1);
  a.intent.squid = true; stabilizeBotForm(a, 1 / 60, true); a.intent.squid = false; stabilizeBotForm(a, 1 / 60, true);
  assert.equal(a.intent.squid, false);
});

test('the match applies the hold right after each CPU brain update', () => {
  const source = fs.readFileSync(new URL('../../../inkwave-public/src/game/match.js', import.meta.url), 'utf8');
  const out = adaptBuildSource('src/game/match.js', source);
  assert.match(out, /a\.bot\.update\(dt\); stabilizeBotForm\(a, dt, !!a\.bot\._nativeTraversalHandled\);/);
});

test('sub aim and sub release force kid form so squid intent cannot swallow the throw', () => {
  const a = bot();
  a.weaponRunner = { aimingSub: false };
  // Start in squid form
  a.intent.squid = true;
  stabilizeBotForm(a, 1);
  assert.equal(a.intent.squid, true);

  // Tick 1: sub=true even while squid=true -> must pop out to kid form immediately
  a.intent.sub = true;
  a.intent.squid = true;
  stabilizeBotForm(a, 1 / 60);
  assert.equal(a.intent.squid, false, 'sub aim must force kid form');

  // Tick 2: sub drops to false while weaponRunner.aimingSub is true and squid is requested ->
  // must stay in kid form so actor.js delivers subReleased instead of cancelling the sub
  a.weaponRunner.aimingSub = true;
  a.intent.sub = false;
  a.intent.squid = true;
  stabilizeBotForm(a, 1); // even past BOT_FORM_HOLD
  assert.equal(a.intent.squid, false, 'sub release tick must stay in kid form while aimingSub is active');

  // Once aimingSub clears and hold expires, squid form is allowed again
  a.weaponRunner.aimingSub = false;
  a.intent.squid = true;
  stabilizeBotForm(a, BOT_FORM_HOLD + 0.05);
  assert.equal(a.intent.squid, true);
});

test('the forced terrain exit is one directional, expires this tick, and requires solid footing without a jump', () => {
  const actor = () => ({ ...bot(), grounded: true, form: 'squid', _s3BotForm: { t: 0, squid: true } });
  const a = actor(); a._s3BotTerrainExit = true;
  stabilizeBotForm(a, 1/60);
  assert.equal(a.intent.squid, false);
  assert.equal(a._s3BotTerrainExit, false);
  a.intent.squid = true; stabilizeBotForm(a, 1/60);
  assert.equal(a.intent.squid, false, 'no bypass for a dive');
  for (const setup of [b => { b.grounded = false; }, b => { b.intent.jump = true; },
    b => { b.form = 'kid'; }]) {
    const b = actor(); setup(b); b._s3BotTerrainExit = true;
    stabilizeBotForm(b, 1/60);
    assert.equal(b.intent.squid, true, 'ordinary hold still owns this transition');
    assert.equal(b._s3BotTerrainExit, false);
  }
});
