// Bot utility subs (Splash Wall, Angle Shooter, Point Sensor, Beakon, Ink
// Mine) and the Fizzy Bomb charge hold. Pure decisions first, then the
// composed bots.js anchors and the real Actor -> WeaponRunner -> Projectiles
// path for a placed wall, a placed mine and a charged Fizzy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOT_UTILITY, botUtilitySub, botFizzyHoldGoal, botFizzyThreat, botSubHoldStep, botCanRandomAttackSub } from '../runtime/bot-combat-quality.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture } from './source-fixture.mjs';

const dt = 1 / 60;
const always = () => 0;
const never = () => 0.999999;
const vec = (x = 0, y = 0, z = 0) => ({ x, y, z });

// A remembered target whose true state must never be read by these rules.
function sealedTarget() {
  return new Proxy({}, { get(_t, key) { throw new Error('hidden target read: ' + String(key)); } });
}
function setup(sub, mode = 'fight') {
  const actor = {
    alive: true, grounded: true, team: 0, ink: 100, lastDamage: 0.5, groundTeam: 1,
    pos: vec(0, 0, 0), ground: { block: 0 }, weapon: { sub }, weaponRunner: {},
    intent: { fire: false, sub: false, squid: false, special: false },
  };
  const brain = {
    a: actor, mode, bombCd: 0, target: mode === 'paint' ? null : sealedTarget(), seeTimer: 1.2, lostTimer: 0,
    hasLastSeen: mode !== 'paint', lastSeenPos: vec(0, 0, 10), aimYaw: 0, aimPitch: 0, _firing: true,
  };
  const world = { projectiles: { _s3SubObjects: [] }, level: { blocks: [], spawnPads: [vec(0, 0, -40), vec(0, 0, 40)] } };
  return { actor, brain, world };
}
// dist 10 straight ahead, already aimed (idealYaw 0, idealPitch 0).
const decide = (s, opts = {}) => botUtilitySub(s.brain, s.world, s.actor, dt, opts.dist ?? 10, opts.range ?? 12,
  0, 0, opts.cost ?? 60, opts.random ?? always);

test('utility subs stay out of the random attack throw', () => {
  for (const sub of ['splashWall', 'angleShooter', 'pointSensor', 'beakon', 'inkMine']) {
    assert.equal(botCanRandomAttackSub({ weapon: { sub }, weaponRunner: {}, intent: {} }), false, sub);
  }
});

test('Splash Wall: placed only while trading with a target in clear sight, aimed, at mid range', () => {
  let s = setup('splashWall');
  assert.equal(decide(s), 'splashWall');
  assert.equal(s.brain._bombAim, true);
  assert.equal(s.actor.intent.sub, true);
  const d = BOT_UTILITY.splashWall.delay;
  assert.ok(s.brain._quickSubDelay >= d.base && s.brain._quickSubDelay <= d.base + d.span);
  assert.equal(s.brain.bombCd, 0, 'cooldown is booked only on the paid release');
  for (const [label, change, opts] of [
    ['not in sight on the latest tick', st => { st.brain.seeTimer = 1.0; }],
    ['not aimed', st => { st.brain.aimYaw = 0.6; }],
    ['too close', () => {}, { dist: 3 }],
    ['too far', () => {}, { dist: 20 }],
    ['not trading', st => { st.brain._firing = false; st.actor.lastDamage = 5; }],
    ['wall already up', st => { st.world.projectiles._s3SubObjects.push({ owner: st.actor, subId: 'splashWall', pos: vec(0, 0, 3) }); }],
    ['bomb cooldown', st => { st.brain.bombCd = 1; }],
    ['ink below cost + margin', st => { st.actor.ink = 60 + BOT_UTILITY.splashWall.inkMargin; }],
    ['airborne', st => { st.actor.grounded = false; }],
    ['swimming', st => { st.actor.intent.squid = true; }],
    ['main action committed', st => { st.actor.weaponRunner = { charging: true }; }],
    ['paint mode', st => { st.brain.mode = 'paint'; }],
  ]) {
    s = setup('splashWall');
    change(s);
    assert.equal(decide(s, opts), '', label);
    assert.equal(s.brain._bombAim, undefined, label);
  }
  s = setup('splashWall');
  assert.equal(decide(s, { random: never }), '', 'low per-second chance');
});

test('Angle Shooter and Point Sensor mark a target in clear sight; Point Sensor only beyond main range', () => {
  let s = setup('angleShooter');
  assert.equal(decide(s, { dist: 6 }), 'angleShooter');
  s = setup('angleShooter'); s.brain.seeTimer = 0.8;
  assert.equal(decide(s, { dist: 6 }), '', 'a hidden target is left to the cover bomb');
  s = setup('pointSensor');
  assert.equal(decide(s, { dist: 9, range: 12 }), '', 'inside main range the main weapon fights');
  s = setup('pointSensor');
  assert.equal(decide(s, { dist: 15, range: 12 }), 'pointSensor');
  s = setup('pointSensor'); s.brain.seeTimer = 1.0;
  assert.equal(decide(s, { dist: 15, range: 12 }), '');
});

test('Beakon: own turf, nobody seen or remembered, away from the pad and from its other Beakons', () => {
  let s = setup('beakon', 'paint');
  s.actor.intent.squid = true;   // travelling through own ink
  assert.equal(decide(s, { dist: 0, range: 0, cost: 75 }), 'beakon');
  assert.equal(s.actor.intent.squid, false, 'stands up to place it');
  assert.equal(s.brain._utilKidT, BOT_UTILITY.kidHold);
  for (const [label, change] of [
    ['a target is known', st => { st.brain.target = sealedTarget(); }],
    ['a last-seen spot is remembered', st => { st.brain.hasLastSeen = true; }],
    ['not on own ink', st => { st.actor.groundTeam = 2; }],
    ['next to the spawn pad', st => { st.actor.pos = vec(0, 0, -35); }],
    ['own Beakon nearby', st => { st.world.projectiles._s3SubObjects.push({ owner: st.actor, subId: 'beakon', pos: vec(5, 0, 5) }); }],
    ['three already placed', st => { for (const x of [30, 60, 90]) st.world.projectiles._s3SubObjects.push({ owner: st.actor, subId: 'beakon', pos: vec(x, 0, 0) }); }],
    ['fight mode', st => { st.brain.mode = 'fight'; }],
  ]) {
    s = setup('beakon', 'paint');
    s.actor.intent.squid = true;
    change(s);
    assert.equal(decide(s, { dist: 0, range: 0, cost: 75 }), '', label);
    assert.equal(s.actor.intent.squid, true, label + ': squid untouched');
  }
  s = setup('beakon', 'paint');
  s.world.projectiles._s3SubObjects.push({ owner: {}, subId: 'beakon', pos: vec(1, 0, 1) });
  assert.equal(decide(s, { dist: 0, range: 0, cost: 75 }), 'beakon', "a teammate's Beakon does not count");
});

test('Ink Mine: underfoot while retreating, or where a target just broke sight nearby', () => {
  let s = setup('inkMine', 'retreat');
  s.actor.intent.squid = true;
  assert.equal(decide(s), 'inkMine');
  assert.equal(s.actor.intent.squid, false);
  s = setup('inkMine', 'fight');
  s.brain.seeTimer = 0.6; s.brain.lostTimer = 0.6;
  assert.equal(decide(s, { dist: 8 }), 'inkMine');
  for (const [label, change, opts] of [
    ['target still in sight', st => { st.brain.seeTimer = 1.2; }],
    ['lost too long ago', st => { st.brain.lostTimer = 2.4; }],
    ['last seen too far', () => {}, { dist: 20 }],
    ['own mine close by', st => { st.world.projectiles._s3SubObjects.push({ owner: st.actor, subId: 'inkMine', pos: vec(2, 0, 0) }); }],
    ['grate underfoot', st => { st.world.level.blocks[0] = { grate: true }; }],
  ]) {
    s = setup('inkMine', 'fight');
    s.brain.seeTimer = 0.6; s.brain.lostTimer = 0.6;
    change(s);
    assert.equal(decide(s, { dist: 8, ...opts }), '', label);
  }
});

test('one attempt per retry window and the press-time squid hold expires', () => {
  const s = setup('angleShooter');
  s.actor.weaponRunner = { charging: true };   // rejected by the main-action lock
  assert.equal(decide(s), '');
  assert.equal(s.brain._utilSubCd, BOT_UTILITY.retryAfterAttempt);
  s.actor.weaponRunner = {};
  assert.equal(decide(s), '', 'still inside the retry window');
  for (let t = 0; t < BOT_UTILITY.retryAfterAttempt + dt; t += dt) decide(s, { random: never });
  assert.equal(decide(s), 'angleShooter');
  s.actor.intent.squid = true;
  s.brain._releaseBomb = true; s.brain._bombAim = false;
  botUtilitySub(s.brain, s.world, s.actor, dt, 10, 12, 0, 0, 60, never);
  assert.equal(s.actor.intent.squid, false, 'a squid release would cancel the throw');
});

test('Fizzy: tap under threat, two pops in sight, three when calm and unseen', () => {
  const s = setup('fizzy');
  s.actor.lastDamage = 0.4;
  assert.equal(botFizzyThreat(s.brain, s.actor), true);
  assert.equal(botFizzyHoldGoal(s.brain, s.actor), 0);
  s.actor.lastDamage = 2;
  s.brain.lastSeenPos = vec(0, 0, 5);
  assert.equal(botFizzyHoldGoal(s.brain, s.actor), 0, 'visible enemy too close');
  s.brain.lastSeenPos = vec(0, 0, 11);
  assert.equal(botFizzyHoldGoal(s.brain, s.actor), BOT_UTILITY.fizzyTwoPop);
  s.brain.seeTimer = 0.6;
  s.brain.lastSeenPos = vec(0, 0, 3);
  assert.equal(botFizzyHoldGoal(s.brain, s.actor), BOT_UTILITY.fizzyTwoPop, 'a remembered spot is no threat; hit recently');
  s.actor.lastDamage = 4;
  assert.equal(botFizzyHoldGoal(s.brain, s.actor), BOT_UTILITY.fizzyThreePop);
  s.brain.mode = 'boss';
  assert.equal(botFizzyHoldGoal(s.brain, s.actor), 0, 'Boss Battle keeps the tap throw');
  s.brain.mode = undefined; s.brain.bTgt = { dist: 6, los: true };
  assert.equal(botFizzyHoldGoal(s.brain, s.actor), 0, 'a boss target means Boss Battle');
  delete s.brain.bTgt;
  s.actor.weapon.sub = 'bomb';
  assert.equal(botFizzyHoldGoal(s.brain, s.actor), 0);
});

test('Fizzy hold step keeps R until the runner hold reaches the goal, and lets go on a hit', () => {
  const s = setup('fizzy');
  s.actor.lastDamage = 2;
  s.actor.weaponRunner = { aimingSub: true, s3SubHold: dt };
  let frames = 0;
  while (botSubHoldStep(s.brain, s.actor, dt)) { frames++; s.actor.weaponRunner.s3SubHold += dt; assert.ok(frames < 200); }
  assert.equal(frames, 40);
  assert.ok(s.actor.weaponRunner.s3SubHold >= BOT_UTILITY.fizzyTwoPop - 1e-9);
  assert.equal(s.brain._subHoldGoal, 0);
  s.actor.weaponRunner.s3SubHold = dt;
  assert.equal(botSubHoldStep(s.brain, s.actor, dt), true);
  s.actor.lastDamage = 0;
  s.actor.intent = { squid: true };
  assert.equal(botSubHoldStep(s.brain, s.actor, dt), false, 'hit mid-charge: throw now');
  assert.equal(s.actor.intent.squid, false, 'a retreat dive on the release frame would cancel the throw');
  s.actor.lastDamage = 2;
  s.actor.weaponRunner.aimingSub = false;
  assert.equal(botSubHoldStep(s.brain, s.actor, dt), false, 'nothing to hold');
  s.actor.weapon.sub = 'bomb'; s.actor.weaponRunner.aimingSub = true;
  assert.equal(botSubHoldStep(s.brain, s.actor, dt), false, 'other subs keep the one-frame tap');
});

test('production composition wires the utility decision and the Fizzy hold', () => {
  const raw = readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url), 'utf8');
  const composed = adaptBuildSource('src/game/bots.js', raw);
  assert.ok(composed.includes("botUtilitySub(this, G, a, dt, fightDist, (this.mode === 'fight' || this.mode === 'retreat') && this.target ? this._range() : 0, idealYaw, idealPitch, selectedSubCost(a, SUB));\n    // Repaint a short escape route"));
  assert.ok(composed.includes('else if (this._releaseBomb) { if (botSubHoldStep(this, a, dt)) it.sub = true; else { it.sub = false; this._releaseBomb = false; } }'));
  assert.ok(composed.includes('this._releaseBomb = true; this._subHoldGoal = 0; }'));
});

async function live(sub) {
  const f = await fixture({
    fullRuntime: true, productionComposition: true, realProjectiles: true,
    extraExports: `
      export { BotBrain } from './inkwave-public/src/game/bots.js';
      export { botUtilitySub } from './patches/splatoon3/runtime/bot-combat-quality.mjs';`,
  });
  const a = f.make('charger');
  a.isBot = true; a.alive = true; a.ink = 100; a.kidT = 2; a.form = 'kid'; a.lastDamage = 5;
  a.pos.set(0, 0, 0);
  a.weapon = { ...a.weapon, sub };
  const b = a.bot = new f.BotBrain(a);
  b.bombCd = 0;
  const step = () => { b._tail(dt, new f.THREE.Vector3(), 0, 0, 8, false); f.tick(a); };
  return { f, a, b, step };
}

test('live: a Bot places an Ink Mine and a Splash Wall through the paid sub path', async () => {
  for (const sub of ['inkMine', 'splashWall']) {
    const { f, a, b, step } = await live(sub);
    b.mode = sub === 'inkMine' ? 'retreat' : 'fight';
    b.target = { team: 1 }; b.seeTimer = 1.2; b._firing = true; b.hasLastSeen = true;
    assert.equal(f.botUtilitySub(b, f.G, a, dt, 8, 12, 0, 0, 60, always), sub);
    for (let i = 0; i < 20 && a.ink === 100; i++) step();
    assert.ok(a.ink < 100, sub + ' was paid');
    assert.ok(b.bombCd >= BOT_UTILITY[sub].delay.base, sub + ' booked the sub cooldown');
    for (let i = 0; i < 90; i++) step();
    const own = f.G.projectiles._s3SubObjects.filter(o => !o.dead && o.subId === sub && o.owner === a);
    assert.equal(own.length, 1, sub);
  }
});

test('live: an unthreatened Fizzy is held for two pops, a threatened one is tapped', async () => {
  for (const [lastDamage, pops] of [[5, 2], [0.2, 1]]) {
    const { f, a, b, step } = await live('fizzy');
    b.target = { team: 1 }; b.seeTimer = 1.2; b.hasLastSeen = true; b.lastSeenPos = new f.THREE.Vector3(0, 0, 12);
    a.lastDamage = lastDamage;
    b._bombAim = a.intent.sub = true;   // the attack/cover-bomb press
    let thrown = null;
    for (let i = 0; i < 120 && !thrown; i++) {
      // keep the threat level fixed across the hold
      a.lastDamage = lastDamage;
      step();
      thrown = (f.G.projectiles._s3SubObjects || []).find(o => !o.dead && o.subId === 'fizzy');
    }
    assert.ok(thrown, 'thrown');
    assert.equal(thrown.popLimit, pops);
    assert.equal(b._releaseBomb, false);
  }
});
