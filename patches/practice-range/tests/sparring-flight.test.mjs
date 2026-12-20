import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeRealm, rangeWorld } from './harness.mjs';

test('a real sparring projectile already airborne at spawn reset never improves new-shot accuracy', async () => {
  const R = await rangeRealm({productionComposition: true});
  const {G, THREE, Match, Projectiles} = R;
  class HeadlessGame { boot() {} _buildWorld() {} _updateHud() {} }
  class HeadlessCharacter extends R.Character {
    constructor(opts) { super({...opts, sourceMotion: false}); }
  }
  // Same install ownership/order as main, without loading visuals or menus.
  R.installPracticeRange(HeadlessGame);
  R.installMatchInsights({Projectiles, Match, on: R.on});
  rangeWorld(R);
  G.camera = new THREE.PerspectiveCamera();
  G.renderer = {getSize(out) { return out.set(1280, 720); }};
  G.projectiles = new Projectiles(G.scene);
  const m = new Match({mode:'turf', weapon:'shooter', playerName:'tester', difficulty:'normal',
    noBots:true, range:true, rangeHeadless:true, CharacterClass:HeadlessCharacter,
    rig:{yaw:0,pitch:0,follow(){}},input:{}});
  G.match = m; m.setup(); m.start();
  const s = m.range, local = m.local, STEP = 1 / 60;
  const fireTicks = [], hits = [];
  const off = [R.on('weapon:fire', e => { if (e.actor === local) fireTicks.push(G.time); }),
    R.on('hit', e => { if (e.attacker === local) hits.push({t:G.time,victim:e.victim,damage:e.damage}); })];
  const tick = (n = 1) => { for (let i = 0; i < n; i++) {
    G.time += STEP; m.update(STEP); G.projectiles.update(STEP);
  } };
  const fire = (x,y,z) => {
    local.aimPoint.set(x,y,z);
    local.aimDir.copy(local.aimPoint).sub(local.pos); local.aimDir.y -= 1.05; local.aimDir.normalize();
    local.aimYaw = Math.atan2(local.aimDir.x, local.aimDir.z);
    local.aimPitch = Math.asin(local.aimDir.y);
    const n = fireTicks.length;
    local.intent.fire = true;
    for (let i = 0; i < 25 && fireTicks.length === n; i++) tick();
    local.intent.fire = false;
    assert.equal(fireTicks.length,n+1,'one native main shot per trigger press');
  };
  const shotStats = () => {
    const {attacks,landed,accuracy} = s.sparring.readout(true);
    return {attacks,landed,accuracy};
  };
  try {
    local.spawnAt(new THREE.Vector3(6,.05,2),0);
    // This fixture verifies hit attribution, not randomized weapon spread.
    local.weapon = { ...local.weapon, spreadGround: 0, spreadAir: 0 };
    // The harness cannot lazy-import VM modules. Prime the actual class once;
    // both bot adds go through RangeSession and its native spawn/reset call.
    s.sparring = new R.SparringBots(s);
    const victim = await s.addSparringBot({behavior:'static', weapon:'shooter'});
    tick(5);
    const toward = () => fire(victim.pos.x, victim.pos.y+1.05, victim.pos.z);
    toward();
    assert.deepEqual(shotStats(), {attacks:1,landed:0,accuracy:0});
    const old = G.projectiles.list.find(p => p.owner === local);
    assert.ok(old); assert.equal(hits.length,0);
    const resetBot = await s.addSparringBot({behavior:'static', weapon:'shooter'});
    // The second bot exists to reset the statistics window, not to intercept
    // the airborne shot. Its spawn uses the player's now-changed aim yaw.
    assert.ok(resetBot && resetBot !== victim);
    resetBot.sparring.anchor.set(local.pos.x + 12, local.pos.y, local.pos.z);
    resetBot.respawn();
    assert.ok(G.projectiles.list.includes(old),'native reset does not retire in-flight damage');
    tick(15);
    assert.equal(hits.length,1);
    assert.ok(hits[0].victim === victim, `airborne shot reached slot ${hits[0].victim?.slot}, expected original slot ${victim.slot}`);
    assert.equal(hits[0].damage,local.weapon.damage);
    assert.ok(hits[0].t > fireTicks[0],'a real impact arrives after the reset');
    assert.deepEqual(shotStats(), {attacks:0,landed:0,accuracy:null});
    fire(local.pos.x,15,local.pos.z-99); tick(45);
    assert.equal(hits.length,1,'only the pre-reset projectile hit');
    assert.deepEqual(shotStats(), {attacks:1,landed:0,accuracy:0});
    toward(); tick(15);
    assert.equal(hits.length,2,'fresh hit also passes the same native damage path');
    assert.ok(hits.every(e => e.victim === victim && e.damage === local.weapon.damage));
    assert.deepEqual(shotStats(), {attacks:2,landed:1,accuracy:.5});
  } finally {off.forEach(f=>f());m.dispose();}
});
