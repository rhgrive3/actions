// Dualies / Roller bot inputs that generic later bots.js stages used to crush.
// - Dualies roll admission read the native rollsLeft/dodge, which catalogue
//   Dualies never update (their budget is catalogState.rolls), so an
//   exhausted budget still issued bare jumps.
// - The sideways slide move was slewed by _tail()'s heading limit, so the
//   runner rolled along the old heading (toward the target).
// - continuousHold Dualies pulsed ZR off on every cooldown frame.
// - The out-of-range auto-squid swallowed a Roller's jump-vertical take-off,
//   and the damage hop made the next horizontal swing airborne (vertical).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';
import { dualiesRollAvailable } from '../runtime/catalog-dualies-motion.mjs';
import { applyDualiesTurfPaint } from '../runtime/bot-ai-ballistic-paint.mjs';
import { botCanRandomAttackSub } from '../runtime/bot-combat-quality.mjs';

const HZ = [30, 60, 120];
const dualiesRecord = (id = 's3-maneuver-x') => ({ id, family: 'dualies', parameters: { SideStepParam: { RepeatCnt: 2 } } });

test('dualies roll budget follows the runner that owns it', () => {
  const r = dualiesRecord();
  const catalogue = (cs) => ({ weapon: { catalogRecord: r }, weaponRunner: { rollsLeft: 2, dodge: null, catalogState: cs } });
  assert.equal(dualiesRollAvailable(catalogue(null)), true, 'fresh catalogue state');
  assert.equal(dualiesRollAvailable(catalogue({ id: r.id, rolls: 1, roll: null })), true);
  assert.equal(dualiesRollAvailable(catalogue({ id: r.id, rolls: 2, roll: null, turret: .3 })), false,
    'RepeatCnt spent: the stale native rollsLeft=2 must not admit a roll');
  assert.equal(dualiesRollAvailable(catalogue({ id: r.id, rolls: 0, roll: { t: 0 } })), false, 'mid roll');
  assert.equal(dualiesRollAvailable(catalogue({ id: 'other', rolls: 2 })), true, 'state of another weapon is ignored');
  const legacy = (wr) => ({ weapon: { kind: 'dualies' }, weaponRunner: wr });
  assert.equal(dualiesRollAvailable(legacy({ rollsLeft: 1, dodge: null })), true);
  assert.equal(dualiesRollAvailable(legacy({ rollsLeft: 0, dodge: null })), false);
  assert.equal(dualiesRollAvailable(legacy({ rollsLeft: 2, dodge: { t: 0 } })), false);
});

test('random attack sub waits through a catalogue Dualies roll and turret', () => {
  const a = { weapon: { sub: 'bomb', catalogRecord: dualiesRecord() }, weaponRunner: { catalogState: {} }, intent: {} };
  assert.equal(botCanRandomAttackSub(a), true);
  a.weaponRunner.catalogState = { roll: { t: 0 } };
  assert.equal(botCanRandomAttackSub(a), false, 'roll');
  a.weaponRunner.catalogState = { turret: .2 };
  assert.equal(botCanRandomAttackSub(a), false, 'turret');
});

test('Dualies paint: continuousHold keeps ZR held, Gaen slide reads the catalogue budget', () => {
  for (const hz of HZ) {
    for (const [hold, fire] of [[true, true], [false, false]]) {
      const actor = { intent: { fire: false, jump: false, squid: false }, weaponRunner: { cooldown: 2 / 60 }, weapon: {} };
      const ctx = { profile: { isTrackBCatalog: true, continuousHold: hold, minPaintInk: .08 }, wantPaintNow: true, forcePaintLatch: true };
      applyDualiesTurfPaint({}, {}, actor, 1 / hz, {}, true, 0, .8, ctx);
      assert.equal(actor.intent.fire, fire, `continuousHold=${hold} @ ${hz}`);
    }
    for (const [rolls, slide] of [[0, true], [2, false]]) {
      const r = dualiesRecord('s3-maneuver-long');
      const actor = { grounded: true, groundTeam: 1, intent: { fire: false, jump: false, squid: false },
        weapon: { catalogRecord: r }, weaponRunner: { cooldown: 0, rollsLeft: 2, dodge: null, catalogState: { id: r.id, rolls, roll: null } } };
      const brain = { noProg: 0, path: null, _turfPaintValidated: true, _nearWater: () => false };
      const ctx = { profile: { isTrackBCatalog: true, isGaen: true, minPaintInk: .1 }, wantPaintNow: true,
        cache: { multiActive: true, totalN: 20, effOwn: .25 } };
      applyDualiesTurfPaint(brain, { nav: { nodes: [] } }, actor, 1 / hz, {}, true, 0, .8, ctx);
      assert.equal(actor.intent.jump, slide, `Gaen slide with ${rolls} rolls spent @ ${hz}`);
    }
  }
});

function step(f, a, b, dt) {
  f.G.time += dt; b.update(dt); const it = { jump: a.intent.jump, squid: a.intent.squid, fire: a.intent.fire };
  a.update(dt); f.G.projectiles.update(dt); f.G.paint.advanceSimulation(dt);
  return it;
}
function setup(f, id, enemyZ) {
  const { G } = f;
  G.actors.length = 0; G.projectiles.clear();
  G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .5 });
  G.paint.splat(new f.THREE.Vector3(), 6, 0, { seed: .5 });
  for (let i = 0; i < 20; i++) G.paint.advanceSimulation(1 / 60);
  const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, 0], id);
  const e = f.make('trizooka', 1, [0, 0, enemyZ]); e.hp = 1e6; e.special = 0;
  const b = f.brain(a, e); f.aim(a, b, e.pos);
  a.ink = 100; a.special = 0; b.mode = 'fight';
  a._probeGround?.();
  return { a, b, e };
}
const rollOf = (a) => a.weaponRunner.catalogState?.roll || a.weaponRunner.dodge;
const rollDir = (a) => a.weaponRunner.catalogState?.roll?.direction || a.weaponRunner._dodgeDir;
const swingMode = (wr) => wr.catalogState ? wr.catalogState.s3SwingMode
  : wr.s3RollerAttack ? (wr.s3RollerAttack.vertical ? 'vertical' : 'horizontal') : null;
const swinging = (wr) => wr.catalogState ? !!wr.catalogState.pending : wr.flick >= 0;

test('composed Bot: Dualies slide rolls sideways on the issue frame, never jumps with a spent budget', async () => {
  const f = await makeBotSpecialFixture();
  try {
    for (const hz of HZ) for (const id of ['s3-maneuver-short', 'dualies']) {
      const dt = 1 / hz;
      // Target straight ahead (+z), Bot heading +z: the slide must go along x.
      let { a, b } = setup(f, id, 4);
      b.dodgeCd = 0; b.mvYaw = 0; b.mvMag = 1;
      f.setRandom(() => .01);
      let dir = null;
      for (let i = 0; i < 4 && !dir; i++) { step(f, a, b, dt); if (rollOf(a)) dir = rollDir(a).clone(); }
      assert.ok(dir, `${id} rolled @ ${hz}`);
      assert.ok(Math.abs(dir.x) > .95 && Math.abs(dir.z) < .1, `${id} roll is sideways @ ${hz}: ${dir.x.toFixed(2)},${dir.z.toFixed(2)}`);
      if (id !== 's3-maneuver-short') continue;
      ({ a, b } = setup(f, id, 4));
      f.setRandom(() => .5); step(f, a, b, dt);
      const cs = a.weaponRunner.catalogState;
      cs.rolls = a.weapon.catalogRecord.parameters.SideStepParam?.RepeatCnt ?? 2; cs.turret = .4; cs.turretHeld = true;
      b.dodgeCd = 0; b.mvYaw = 0; b.mvMag = 1;
      f.setRandom(() => .01);
      const it = step(f, a, b, dt);
      assert.equal(it.jump, false, `no bare jump after the roll budget is spent @ ${hz}`);
      assert.equal(a.grounded, true, `stays planted @ ${hz}`);
    }
  } finally { f.restoreRandom(); }
});

test('composed Bot: Roller jump-vertical take-off is not turned into a squid jump', async () => {
  const f = await makeBotSpecialFixture();
  for (const hz of HZ) for (const id of ['s3-roller-compact', 's3-roller-wide', 'roller']) {
    const dt = 1 / hz;
    const { a, b, e } = setup(f, id, 9);
    b.dodgeCd = 100;
    let squidJump = 0, vertical = 0;
    for (let i = 0; i < 2 * hz; i++) {
      const it = step(f, a, b, dt);
      if (it.jump && it.squid) squidJump++;
      if (swinging(a.weaponRunner) && swingMode(a.weaponRunner) === 'vertical') vertical++;
      e.pos.set(0, 0, a.pos.z + 9);
    }
    assert.equal(squidJump, 0, `${id} jump-vertical frames keep kid form @ ${hz}`);
    assert.ok(vertical > 0, `${id} still lands its vertical swing @ ${hz}`);
  }
});

test('composed Bot: damage hop does not turn a close-range Roller swing vertical', async () => {
  const f = await makeBotSpecialFixture();
  try {
    for (const hz of HZ) for (const id of ['s3-roller-compact', 's3-roller-heavy', 's3-roller-hunter']) {
      const dt = 1 / hz;
      const { a, b, e } = setup(f, id, 3);
      f.setRandom(() => .1);
      const starts = { vertical: 0, horizontal: 0 };
      let was = false;
      for (let i = 0; i < 3 * hz; i++) {
        a.lastDamage = 0; b.dodgeCd = 0; a.ink = 100;
        step(f, a, b, dt);
        const now = swinging(a.weaponRunner);
        if (now && !was) starts[swingMode(a.weaponRunner)]++;
        was = now;
        e.pos.set(0, 0, a.pos.z + 3);
      }
      assert.equal(starts.vertical, 0, `${id} close swings stay horizontal under fire @ ${hz}: ${JSON.stringify(starts)}`);
      assert.ok(starts.horizontal >= 2, `${id} keeps swinging @ ${hz}: ${JSON.stringify(starts)}`);
    }
  } finally { f.restoreRandom(); }
});
