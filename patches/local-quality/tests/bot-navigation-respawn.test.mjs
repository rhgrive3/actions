import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
const {fixture}=await import((process.env.SOURCE_ROOT||process.cwd())+'/patches/splatoon3/tests/source-fixture.mjs');
const f=await fixture({fullRuntime:true,realProjectiles:true,productionComposition:true,extraExports:"export { BotBrain } from './inkwave-public/src/game/bots.js';export { NavGraph } from './inkwave-public/src/game/nav.js';export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';export { rememberBotGoalFailure,botGoalAllowed } from './patches/local-quality/bot-navigation.mjs';"});const {G}=f;G.level=new f.Level(f.MAP_LAYOUTS.tidewater);G.physics=new f.Physics(G.level);G.nav=new f.NavGraph(G.level,G.physics);class CpuPaint extends f.PaintSystem{_initGPU(){this.quads=0}_pushQuad(){}}G.paint=new CpuPaint(null,G.level,{atlasSize:2048,maxDensity:4,cell:.25});G.match.mode='turf';f.setRandom(()=>.99);
function setup(){const a=f.make('shooter');a.isBot=true;a.isLocal=false;a.remote=false;a.bot=new f.BotBrain(a);a.bot._perceive=()=>{};a.bot.think=100;a.bot.path=[G.nav.validIds[0]];a.bot.goalTimer=6;a.bot.repath=1;G.actors=[a];return a;}
test('same real Actor and Bot survive death/respawn and resume one navigation decision',()=>{
  const a=setup(),b=a.bot,originalRespawn=f.Actor.prototype.respawn,step=1/60;
  delete a._integrate;
  let picks=0;const pick=b._pickPaintGoal;b._pickPaintGoal=function(){picks++;return pick.call(this)};
  const node=G.nav.nodes[G.nav.validIds[0]];
  f.rememberBotGoalFailure(b,G.nav,node.id);
  assert.equal(f.botGoalAllowed(b,G.nav,node),false);
  a.splat(null,'fall');
  assert.equal(a.alive,false);
  b.update(step);
  assert.equal(b.path,null);
  assert.equal(a.bot,b);
  assert.equal(a.respawn,originalRespawn);
  a.respawn();
  assert.equal(a.alive,true);
  assert.equal(a.bot,b);
  assert.equal(b._wasDead,true);
  assert.equal(a.s3.squidSpawn?.phase,'flight');
  const playing=G.match.playing;
  G.match.playing=()=>false;
  try{
    b.update(step);
    assert.equal(picks,0);
    assert.equal(b._wasDead,true,'paused match retains boundary');
  }finally{G.match.playing=playing}
  for(let i=0;a.s3.squidSpawn&&i<400;i++){
    b.update(step);
    assert.equal(picks,0,'native spawner flight owns movement, not pathfinding');
    f.tick(a);
  }
  assert.equal(a.s3.squidSpawn,undefined,'actual native flight completes');
  b.update(step);
  assert.equal(picks,1,'first active Bot tick after spawner flight chooses one route');
  assert.equal(b._wasDead,false);
  assert.equal(f.botGoalAllowed(b,G.nav,node),true,'prior position failure released once');
  assert.ok(b.goalTimer>0);
  const log={sameActor:true,sameBrain:true,picks,goalTimer:b.goalTimer,path:b.path?.length||0};
  console.log(JSON.stringify(log));a.character.dispose?.();
});
test('alive route failures retain cooldown and TTL instead of per-frame rescans',()=>{const a=setup(),b=a.bot;G.nav.validIds=[];b.path=null;b.goalTimer=0;let picks=0;const pick=b._pickPaintGoal;b._pickPaintGoal=function(){picks++;return pick.call(this)};const node=G.nav.nodes[0];f.rememberBotGoalFailure(b,G.nav,node.id);for(let i=0;i<120;i++)b.update(1/60);assert.ok(picks>=2&&picks<=4,'bounded live no-path retries');assert.equal(f.botGoalAllowed(b,G.nav,node),false,'eight second TTL retained alive');b.t+=9;assert.equal(f.botGoalAllowed(b,G.nav,node),true);console.log(JSON.stringify({liveNoPathPicks:picks,ticks:120}));a.character.dispose?.();});
