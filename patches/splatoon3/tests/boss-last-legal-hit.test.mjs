import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';

const tick = 1 / 60;
const defaultEnd = duration => {
  let time = duration;
  for (let i = 1; i < duration * 60; i++) time -= tick;
  return time;
};
let fixturePromise;
function runtime() {
  return fixturePromise ||= fixture({ productionComposition: true, realProjectiles: true, extraExports: `
    export { Match } from './inkwave-public/src/game/match.js';
    export { BossMode, BOSS_MODE } from './inkwave-public/src/boss/bossMode.js';
    export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
    export { simulateMatchInterval } from './patches/splatoon3/runtime/turf-finish.mjs';
  ` });
}
async function encounter(t, { time = null, hp = 10, host = false, follower = false } = {}) {
  const f = await runtime(), { G, THREE } = f;
  G.scene = new THREE.Scene();
  G.level = new f.Level(f.MAP_LAYOUTS.tidewater);
  G.physics = new f.Physics(G.level);
  Object.assign(G, { settings:{quality:'low'}, time:0, actors:[], audio:null, music:null, netm:null });
  G.fx = new Proxy({}, { get:() => () => {} });
  G.paint.coverage = () => [.2,.1];
  G.projectiles.clear();
  const a = f.make('shooter'); a.isLocal = true;
  const m = G.match = new f.Match({ mode:'boss', difficulty:'normal', bossModule:f });
  m.local = a; m.actors = [a]; m.follower = follower;
  const mode = m.bossMode = new f.BossMode(m), boss = m.boss = mode.boss;
  const states=[], hits=[], published=[];
  const off=f.on('match:state',e=>{if(e.match===m) states.push(e.state);});
  t.after(() => { off(); G.netm=null; mode.dispose(); });
  m.setState('playing');
  // Keep the regular stationary body presented while controlling repro timing.
  // The native arena, boss model's hit spheres, collision, damage and result
  // remain real. No renderer, sound, or remote session is attached.
  boss.visible=true; boss.hp=hp;
  if (boss.brain) boss.brain.update=()=>{};
  boss._modelUpdate(tick);
  const shape=boss.model.hitShapes.find(x=>x.active && !x.weak && x.pos.y>2);
  a.pos.copy(shape.pos).add(new THREE.Vector3(0,-1,-6));
  a.character.root.position.copy(a.pos); a.aimPoint.copy(shape.pos);
  const original=boss.segHit.bind(boss);
  boss.segHit=(from,to,pad)=>{
    const hit=original(from,to,pad);
    if (hit) hits.push({ time:m.time, state:m.state, offset:tick*from.distanceTo(hit.point)/from.distanceTo(to) });
    return hit;
  };
  const step=(dt=tick)=>{ G.time+=dt; f.simulateMatchInterval(m,dt,G,false,false); };
  if (!follower) {
    G.projectiles.fireShooter(a,a.weapon,0);
    step();
    assert.equal(G.projectiles.list.length,1,'the legal shot is already flying from the preceding tick');
    assert.equal(hits.length,0);
  }
  if (host || follower) {
    // Existing authority bits and result send only; no relay or spoofed
    // inputs. The local shot was created through the ordinary weapon API.
    G.netm={ isHost:host, sendResult:r=>published.push(r) };
  }
  m.time=time ?? defaultEnd(m.duration);
  const conclude=()=>{
    for (let s=0; s<Math.ceil(f.BOSS_MODE.finishWin/tick)+30; s++) step();
  };
  return {f,m,a,boss,states,hits,published,step,conclude};
}

test('the default 240s last legal Boss tick admits the same in-clock lethal shot as an earlier tick', async t => {
  for (const time of [.1,null]) await t.test(time ? 'ordinary earlier hit' : 'ordinary final hit', async t => {
    const h=await encounter(t,{time});
    h.step();
    assert.equal(h.hits.length,1);
    assert.ok(h.hits[0].offset>0 && h.hits[0].offset<.005,'real sweep enters the live boss well inside the final full interval');
    assert.equal(h.hits[0].state,'playing','the interval may not enter finish ahead of legal projectile work');
    assert.equal(h.boss.hp,0);
    assert.equal(h.a.stats.bossDmg,10);
    h.conclude();
    assert.equal(h.m.result.boss.win,true);
    assert.equal(h.m.result.winner,0);
    assert.deepEqual(Array.from(h.m.result.coverage),[.2,.1]);
    assert.deepEqual(h.states,['playing','finish','judge']);
  });
});

test('short residual, post-deadline impact, and nonlethal final hits retain the correct Boss result', async t=>{
  for (const cfg of [{time:.005,hp:10,credit:0},{time:0,hp:10,credit:0},{time:null,hp:100,credit:36}])
    await t.test(JSON.stringify(cfg),async t=>{
      const h=await encounter(t,cfg);
      if (cfg.time===0) h.m.setState('finish');
      h.step(); h.conclude();
      assert.equal(h.boss.hp,cfg.hp-cfg.credit);
      assert.equal(h.a.stats.bossDmg||0,cfg.credit);
      assert.equal(h.m.result.winner,1);
      assert.equal(h.m.result.boss.win,false);
      assert.deepEqual(h.states,['playing','finish','judge']);
    });
});

test('a local host publishes a single authoritative final win and a follower does not finish locally',async t=>{
  await t.test('current local host', async t=>{
    const h=await encounter(t,{host:true});
    h.step(); h.conclude();
    assert.equal(h.m.result.winner,0);
    assert.equal(h.published.length,1);
    assert.equal(h.published[0],h.m.result);
    assert.deepEqual(h.states,['playing','finish','judge']);
  });
  await t.test('waiting follower', async t=>{
    const h=await encounter(t,{follower:true});
    h.step(); h.step();
    assert.equal(h.m.state,'playing');
    assert.equal(h.m.result,null);
    assert.deepEqual(h.published,[]);
    assert.deepEqual(h.states,['playing']);
  });
});

