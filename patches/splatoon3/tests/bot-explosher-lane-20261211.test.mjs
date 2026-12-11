// DUEL-20261211-N12-EXPLOSHER-LANE
// Explosher (s3-slosher-washtub) fight-mode spacing: when a CONFIRMED enemy
// (seeTimer>1) closes inside remembered threat reach + reaction margin and
// own ink is probed BEHIND the bot (2m & 4m, own>0.6, _pickRefill precedent),
// swim submerged rearward along that lane instead of kid-backpedalling /
// firing point-blank, re-emerging at exit distance (entry + one lob cycle of
// relative gain, clamped to the sweet band). No lane / no confirmed enemy /
// static enemy outside reach / finishing lob ready => base behaviour.
// Failing inputs (base): confirmed NZAP (reach 9.0m) closing to 11m on own
// ink with lane behind -> base fires in kid form (cd<=0.20 kid-wait / ready
// lob), never sustains a submerged re-space.
// Fair play: hidden target is a Proxy throwing on ANY property read; the
// latch may only use ctx numbers, own state, and target fields read inside
// the seeTimer>1 confirmed branch (weapon for botNoteThreat, hp for the
// finishing exception).
import test from 'node:test';
import assert from 'node:assert/strict';
import { applySlosherCombat } from '../runtime/bot-ai-slosher.mjs';
import { botWeakWeaponCombat } from '../runtime/bot-weak-weapon-combat.mjs';

function makeMove() {
  return {
    x: 0, y: 0, z: 1,
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

function makeActor(sourceMainActor, id, range) {
  return {
    id: 1, team: 0, alive: true, grounded: true, groundTeam: 1, form: 'kid',
    pos: { x: 0, y: 0, z: 0 }, lastDamage: 5, hp: 100,
    weapon: {
      id, kind: 'slosher', sourceMainActor, range, sub: 'pointSensor',
      catalogRecord: {
        family: 'slosher', sourceActor: sourceMainActor, matchmakingRange: range,
        parameters: { WeaponParam: { InkConsume: 0.117, RepeatFrame: 55 }, MoveParam: {} },
      },
    },
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
    weaponRunner: { cooldown: 0, charging: false, charge: 0, catalogState: { pending: false } },
  };
}

function nzapTarget(hp = 100) {
  return {
    weapon: { id: 's3-shooter-quickmiddle', behaviorKind: 'shooter', kind: 'shooter', range: 12.5 },
    hp, pos: { x: 0, y: 0, z: 11 },
  };
}

function makeBrain(target, over = {}) {
  return {
    mode: 'fight', t: 10, react: 0, strafeS: 0.3, ph1: 0.5,
    target, seeTimer: 1.2, lostTimer: 0, noProg: 0,
    ...over,
  };
}

function makeCtx(dist, over = {}) {
  return {
    family: 'slosher', dist, range: 20.7, dx: 0, dz: dist, dy: 0,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: -0.15, wantYaw: 0, wantPitch: -0.15,
    preserveMove: false,
    ...over,
  };
}

function makeG(probeOwn, probeN = 10) {
  return {
    paint: {
      regionStats(_x, _y, _z, _r, _team, out) {
        out.own = probeOwn; out.enemy = 0; out.empty = 0; out.n = probeN;
        return out;
      },
    },
  };
}

function tick(brain, actor, G, move, ctx, dt = 1 / 60) {
  brain.t += dt;
  actor.intent.fire = false; actor.intent.squid = false;
  return applySlosherCombat(brain, G, actor, dt, move, ctx);
}

// Drive 31 ticks closing 14m -> endDist; returns last result/move.
function primeClosing(brain, actor, G, move, endDist) {
  let res = null;
  for (let i = 0; i <= 30; i++) {
    const d = 14 + (endDist - 14) * (i / 30);
    res = tick(brain, actor, G, move, makeCtx(d));
  }
  return res;
}

test('REGRESSION lane entry: confirmed closing enemy at 11m, lane behind -> submerged re-space, no lob', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  primeClosing(brain, actor, makeG(1), move, 11.0);
  assert.equal(actor.intent.squid, true, 'swimming rearward along lane');
  assert.equal(actor.intent.fire, false, 'lob suppressed while re-spacing');
  assert.ok(move.z < -0.9, `rearward move away from +z enemy, got z=${move.z}`);
  assert.ok(Math.abs(move.x) < 0.05, `straight along lane, no lateral, got x=${move.x}`);
});

test('REGRESSION kid-wait window: cooldown 0.1s (base squid-step needs >0.20s) still lane-swims', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  actor.weaponRunner.cooldown = 0.1;
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  primeClosing(brain, actor, makeG(1), move, 11.0);
  assert.equal(actor.intent.squid, true, 'lane swim ignores the 0.20s kid-wait gate');
  assert.equal(actor.intent.fire, false);
});

test('REGRESSION post-lock arm: pending windup at 11m closing -> latch arms (squid held, no fire)', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  actor.weaponRunner.catalogState.pending = true;
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  const res = primeClosing(brain, actor, makeG(1), move, 11.0);
  assert.equal(actor.intent.squid, true, 'squid intent held through the lock window');
  assert.equal(actor.intent.fire, false);
  assert.equal(res, null, 'lane latch returns no aim override');
});

test('REGRESSION inside reach: static confirmed enemy at 8m (< reach 9.0m) -> lane re-space without closing', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  tick(brain, actor, makeG(1), move, makeCtx(8));
  assert.equal(actor.intent.squid, true, 'inside remembered reach: swim back along lane');
  assert.equal(actor.intent.fire, false, 'no point-blank lob');
  assert.ok(move.z < -0.9, `rearward, got z=${move.z}`);
});

test('REGRESSION lane exit: at/after exit distance base lobbing resumes same tick', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  const G = makeG(1);
  tick(brain, actor, G, move, makeCtx(8)); // arm, exitDist = clamp(8+5.32, 14.9, 18.2) = 14.9
  tick(brain, actor, G, move, makeCtx(13));
  assert.equal(actor.intent.squid, true, 'still lane-swimming at 13m');
  const res = tick(brain, actor, G, move, makeCtx(16.5));
  assert.equal(actor.intent.fire, true, 'base lob resumes after exit');
  assert.ok(res && Number.isFinite(res.wantPitch), 'base ballistic aim returns');
});

test('REGRESSION once-per-episode: timeout exit inside reach does not re-arm on the same target', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  const G = makeG(1);
  tick(brain, actor, G, move, makeCtx(8)); // arm
  let afterTimeout = null;
  for (let i = 0; i < 130; i++) {
    afterTimeout = tick(brain, actor, G, move, makeCtx(8));
    if (actor.intent.fire) break;
  }
  assert.equal(actor.intent.fire, true, 'after one latch episode the bot resumes lobbing, no swim loop');
  assert.equal(brain._explosherLane?.entries, 1, 'exactly one lane entry for the episode');
});

test('REGRESSION off-lane abort: swimming onto enemy ink for >0.5s clears the latch', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  const G = makeG(1);
  tick(brain, actor, G, move, makeCtx(8));
  assert.equal(actor.intent.squid, true, 'armed on own ink');
  actor.groundTeam = 2;
  for (let i = 0; i < 40 && !actor.intent.fire; i++) {
    tick(brain, actor, G, move, makeCtx(8));
  }
  assert.equal(actor.intent.fire, true, 'latch aborted off-lane, base resumes');
});

test('REGRESSION noProg continuation: latch sustains while brain.noProg>=0.25 mid-episode (nav-progress timer must not truncate a rearward swim)', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  const G = makeG(1);
  tick(brain, actor, G, move, makeCtx(8)); // arm (entry guard: noProg=0)
  assert.equal(actor.intent.squid, true, 'armed');
  brain.noProg = 0.5; // swimming away from nav goal accumulates noProg in production
  for (let i = 0; i < 10; i++) {
    tick(brain, actor, G, move, makeCtx(8));
    assert.equal(actor.intent.squid, true, `tick ${i}: still lane-swimming despite noProg`);
    assert.equal(actor.intent.fire, false, `tick ${i}: no lob while latched`);
  }
  assert.equal(brain._explosherLane?.entries, 1, 'single episode, no re-arm');
});

test('control finishing exception: confirmed enemy hp<=90, lob ready+aimed -> no latch, lob fires', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget(80));
  const move = makeMove();
  tick(brain, actor, makeG(1), move, makeCtx(8));
  assert.equal(actor.intent.fire, true, 'finishing lob preserved');
  assert.equal(actor.intent.squid, false, 'no lane swim when the lob can finish');
});

test('control no lane: backing ink enemy-owned -> base behaviour unchanged (lob fires)', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  tick(brain, actor, makeG(0), move, makeCtx(8));
  assert.equal(actor.intent.fire, true, 'no lane, no swim: base lob');
  assert.equal(actor.intent.squid, false);
});

test('control static outside reach: enemy holds 11m, not closing -> no latch', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  const G = makeG(1);
  for (let i = 0; i < 40; i++) tick(brain, actor, G, move, makeCtx(11));
  assert.equal(actor.intent.fire, true, 'static 11m enemy keeps taking lobs');
  assert.equal(brain._explosherLane?.entries ?? 0, 0, 'no lane entry without closing');
});

test('control sibling: Sloshing Machine at 8m closing with lane -> base behaviour unchanged', () => {
  const actor = makeActor('WeaponSlosherLauncher', 's3-slosher-launcher', 14.7);
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  tick(brain, actor, makeG(1), move, makeCtx(8, { range: 14.7 }));
  assert.equal(actor.intent.fire, true, 'sibling fires as base');
  assert.equal(actor.intent.squid, false, 'lane latch is washtub-only');
});

test('control high ground: enemy 2m below (dy=-2, bot holds the ledge) -> no latch', () => {
  // Guard mirrors section 0: canDisengage requires dy > -0.9 (enemy not below
  // the bot's ledge). dy=+2 (enemy above) does NOT block the lane swim.
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  tick(brain, actor, makeG(1), move, makeCtx(8, { dy: -2 }));
  assert.equal(actor.intent.fire, true, 'high-ground hold preserved');
});

test('control nav owns move: preserveMove -> no latch', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  tick(brain, actor, makeG(1), move, makeCtx(8, { preserveMove: true }));
  assert.equal(actor.intent.fire, true, 'navigation-owned move preserved');
});

test('control near water: _nearWater true -> no latch', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget(), { _nearWater: () => true });
  const move = makeMove();
  tick(brain, actor, makeG(1), move, makeCtx(8));
  assert.equal(actor.intent.fire, true, 'no swim toward water');
});

test('control no weapon to note: confirmed target without weapon -> default reach never latches', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain({ hp: 100, pos: { x: 0, y: 0, z: 8 } });
  const move = makeMove();
  tick(brain, actor, makeG(1), move, makeCtx(8));
  assert.equal(actor.intent.fire, true, 'unnoted weapon: base lob, no default-reach latch');
});

test('fair-play Proxy: hidden target (seeTimer<=1) is never read and never latches', () => {
  const hidden = new Proxy({}, {
    get(_t, p) { throw new Error(`hidden enemy read: ${String(p)}`); },
  });
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(hidden, { seeTimer: 0.5 });
  const move = makeMove();
  assert.doesNotThrow(() => tick(brain, actor, makeG(1), move, makeCtx(8)));
  assert.equal(actor.intent.squid, false, 'no latch entry on remembered/ghost ticks');
  assert.equal(brain._explosherLane?.entries ?? 0, 0);
});

test('composed wiring: lane entry fires through botWeakWeaponCombat dispatcher (production path)', () => {
  const actor = makeActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7);
  const brain = makeBrain(nzapTarget());
  const move = makeMove();
  const G = makeG(1);
  // botWeakWeaponCombat reads brain.path/_combatDirectTarget for nav ownership;
  // direct-target shape keeps the weapon module in control as in production.
  brain._combatDirectTarget = brain.target;
  actor.intent.fire = false; actor.intent.squid = false;
  botWeakWeaponCombat(brain, G, actor, 1 / 60, move, makeCtx(8));
  assert.equal(actor.intent.squid, true, 'dispatcher reaches the lane latch');
  assert.equal(actor.intent.fire, false);
});
