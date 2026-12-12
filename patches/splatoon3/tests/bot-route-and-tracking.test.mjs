import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { botApplyTurfCombatPaint, botScorePaintCandidate, botStabilizeTurfAim } from '../runtime/bot-turf-paint.mjs';

test('a nearby contested patch beats a distant matching patch even within the preferred band', () => {
  const actor = { team: 0, weapon: { kind: 'shooter', range: 12 } };
  const G = { level: { faces: Array(10) }, match: { mode: 'turf', time: 90 } };
  const score = (d, enemy) => botScorePaintCandidate({}, G, actor, { x: d, y: 0, z: 0 },
    d, .5, { n: 20, enemy, own: 0, empty: 1 - enemy }, 10);
  assert.ok(score(9, .7) > score(18, .7));
  assert.ok(score(18, .7) > score(9, 0));
});

test('paint sweep covers the same angle per second at 30, 60 and 120 Hz', () => {
  const actor = { weapon: { kind: 'shooter', range: 12 } };
  const angles = [30, 60, 120].map(hz => {
    const brain = { _turfMultiCache: { multiActive: true, shapeActiveCount: 5,
      flankBias: 0, nearOwn: 0, sectorNeed: [1, 1, 1, 1, 1] } };
    for (let i = 0; i < hz / 5; i++)
      botStabilizeTurfAim(brain, {}, actor, 'shooter', 0, 0, 0, 1 / hz);
    return brain._shapeYawOff;
  });
  assert.ok(angles[0] > .1 && Math.max(...angles) - Math.min(...angles) < 1e-6, angles.join(', '));
});

async function setup() {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true,
    extraExports: "export { BotBrain } from './inkwave-public/src/game/bots.js';" });
  const a = f.make('shooter'), e = f.make('shooter');
  e.team = 1;
  f.G.actors = [a, e];
  f.G.paint.regionStats = (x, y, z, r, team, out) => Object.assign(out, { own: 0, enemy: .6, empty: .4, n: 20 });
  a.pos.set(0, 0, 0);
  a.isBot = true;
  a.groundTeam = 1;
  a.ink = 100;
  a.lastDamage = 99;
  e.pos.set(0, 0, 7);
  const b = a.bot = new f.BotBrain(a, 'normal');
  b.target = e;
  b.react = 0;
  b.seeTimer = 1.2;
  b.aimYaw = 0;
  b.bombCd = 10;
  b._perceive = () => {};
  b._steer = () => new f.THREE.Vector3(1, 0, 0);
  b._pathTo = () => false;
  return { a, b, e };
}

test('after losing sight, paint the route without aiming at the ghost or reading its live motion', async () => {
  const { a, b, e } = await setup();
  b.update(1 / 60);
  b.seeTimer = .6;
  b.lostTimer = .6;
  b.target = new Proxy(e, { get(t, k) {
    if (k === 'pos' || k === 'vel') assert.fail('hidden ' + k);
    return t[k];
  } });
  let painted = false;
  for (let i = 0; i < 45; i++) {
    b.update(1 / 60);
    if (a.intent.fire && b.aimYaw > .9) painted = true;
  }
  assert.ok(painted);
  assert.equal(b.lastSeenPos.z, 7);
  b.target = e;
  b.seeTimer = 1.2;
  for (let i = 0; i < 40; i++) b.update(1 / 60);
  assert.ok(Math.abs(b.aimYaw) < .2);
});

test('visible lateral tracking counters self-strafe without bypassing reaction or the aim spring', async () => {
  const { a, b } = await setup();
  b.react = .5;
  b.ph1 = b.ph2 = 0;
  b.t = 0;
  a.vel.x = -5;
  for (const hz of [30, 60, 120]) {
    b.aimYaw = b.aimYawV = 0;
    b.update(1 / hz);
    assert.equal(a.intent.fire, false);
    assert.ok(b.aimYawV > 10 / hz && b.aimYawV <= b.diff.aimTurn);
    assert.ok(b.aimYaw < .1);
  }
});

test('close visible opponents keep the reticle up on enemy ink until the shot is lined up', () => {
  for (const family of ['shooter', 'dualies']) {
    const a = { groundTeam: 2, weapon: { kind: family, range: 12 }, intent: {}, weaponRunner: { cooldown: 0 } };
    const brain = { target: {}, seeTimer: 1.2, acqT: .1 };
    const step = () => botApplyTurfCombatPaint(brain, { match: { time: 55 } }, a,
      1 / 60, { x: 0, z: 1 }, true, 0, .05, 8, 12, .8);
    assert.equal(step(), .05);
    assert.ok(!a.intent.fire);
    brain.acqT = .5;
    assert.equal(step(), -.32);
    assert.equal(a.intent.fire, true);
    a.intent.fire = false;
    brain.acqT = .1;
    brain.seeTimer = 1;
    assert.equal(step(), -.32);
    assert.equal(a.intent.fire, true);
  }
});

test('close a range disadvantage on a clear lane but keep distance from a shorter opponent', async () => {
  const { a, b, e } = await setup();
  const range = b._range();
  e.pos.z = range * .73;
  b._combatDirectTarget = e;
  b._steer = () => e.pos.clone().normalize();
  b.strafeT = 5;
  b.strafeAmp = 0;
  b.strafeS = 0;
  b.repath = 5;
  const advance = () => {
    b.mvMag = 0;
    b.update(1 / 60);
    return a.intent.move.z;
  };
  assert.ok(advance() > .1);
  a.ink = 18;
  assert.equal(advance(), 0);
  a.ink = 100;
  e.weapon = { ...e.weapon, range: range * .6 };
  assert.equal(advance(), 0);
});

test('after reaction, chargers and splatlings still compensate for self-strafe while shooters use ordinary lead', async () => {
  const { a, b, e } = await setup();
  b.ph1 = b.ph2 = 0;
  b.bombCd = 20;
  const turn = (weapon, vx) => {
    a.weapon = weapon;
    a.vel.x = vx;
    b.aimYaw = b.aimYawV = b.t = 0;
    b.react = 0;
    b.acqT = 5;
    b.update(1 / 60);
    return b.aimYawV;
  };
  for (const weapon of [{ kind: 'charger', rangeMax: 15 }, { kind: 'splatling', range: 15 }, a.weapon]) {
    const delta = turn(weapon, -5) - turn(weapon, 0);
    if (weapon.kind === 'shooter') assert.ok(Math.abs(delta) < 1e-6, delta);
    else assert.ok(delta > .15, weapon.kind + ' ' + delta);
  }
});
