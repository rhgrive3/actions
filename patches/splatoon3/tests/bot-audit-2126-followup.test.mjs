import test from 'node:test';
import assert from 'node:assert/strict';
import { applyShooterTurfPaint } from '../runtime/bot-ai-ballistic-paint.mjs';
import { botCanRandomAttackSub, botFrameChance, botCoverBomb } from '../runtime/bot-combat-quality.mjs';
import { skipsSpecialGrates } from '../runtime/bot-special-movement.mjs';

test('burst shooter holds kid only through committed rounds or fresh trigger', () => {
  for (const hz of [30, 60, 120]) for (const [burst, pending, cooldown, prev, want, hold, fire] of [
    [2, false, 0.3, false, false, true, false],
    [0, true, 0.3, false, false, true, false],
    [0, false, 0.3, false, true, false, false],
    [0, false, 0, true, true, false, false],
    [0, false, 0, false, true, true, true],
  ]) {
    const actor = { intent: { squid: true, fire: false }, weaponRunner: { cooldown, catalogState: { burst, pending } }, _prevIntent: { fire: prev } };
    const ctx = { profile: { isTrackBCatalog: true, isBurstShooter: true }, wantPaintNow: want, forcePaintLatch: true };
    applyShooterTurfPaint({}, {}, actor, 1/hz, {}, true, 0, .8, ctx);
    assert.equal(!!ctx.holdKid, hold);
    assert.equal(actor.intent.fire, fire);
    assert.equal(actor.intent.squid, !hold);
  }
});

test('random attack sub rejects deployables, active draws, and occupied sub input', () => {
  const a = { weapon: { sub: 'bomb' }, weaponRunner: {}, intent: {} };
  assert.equal(botCanRandomAttackSub(a), true);
  for (const sub of ['beakon','splashWall','sprinkler','inkMine','pointSensor','angleShooter']) {
    a.weapon.sub=sub; assert.equal(botCanRandomAttackSub(a), false, sub);
  }
  a.weapon.sub='bomb';
  for (const busy of ['charging','rolling','streaming','aimingSub','dodge','lockT']) {
    a.weaponRunner={[busy]:true}; assert.equal(botCanRandomAttackSub(a), false, busy);
  }
  a.weaponRunner={}; a.specialActive={id:'zipcaster'};
  assert.equal(botCanRandomAttackSub(a), false);
  for (const hz of [30,60,120]) assert.ok(Math.abs((1-botFrameChance(.025,1/hz))**hz - .975**60)<1e-12);
});

test('cover bomb admits the exact sixth perception tick', () => {
  let seeTimer=1.2, lostTimer=0;
  for(let i=0;i<6;i++){seeTimer-=.2;lostTimer+=.2;}
  const b={seeTimer,lostTimer,target:{},bombCd:0};
  const a={grounded:true,weapon:{sub:'bomb'},intent:{},weaponRunner:{}};
  assert.ok(botCoverBomb(b,a,8,100,65,1/60,()=>0)>0);
});

test('kid-only special admission sees grate support before activation', () => {
  for(const special of ['reefslider','ultraStamp','bubbler']) {
    assert.equal(skipsSpecialGrates({special,actor:{form:'squid'},intent:{squid:true},state:null}),false);
  }
  assert.equal(skipsSpecialGrates({special:'krakenRoyale',actor:{form:'kid'},intent:{},state:null}),true);
  assert.equal(skipsSpecialGrates({special:'storm',actor:{form:'squid'},intent:{squid:true},state:null}),true);
});
