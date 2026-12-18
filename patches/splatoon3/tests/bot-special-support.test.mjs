import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';

const extraExports = `export {driveSupportSpecial} from './patches/splatoon3/runtime/bot-special-support.mjs';
export {bigBubblerDomes} from './patches/splatoon3/runtime/kit-big-bubbler.mjs';`;
async function setup(special) {
  const f = await fixture({fullRuntime:true, productionComposition:true, realProjectiles:true, extraExports});
  f.G.level = new f.Level({bounds:{minX:-100,maxX:100,minZ:-100,maxZ:100},
    spawnPads:[[-70,0,0],[70,0,0]],spawnBarrier:0,half:[],
    single:[{kind:'box',min:[-100,-1,-100],max:[100,0,100]}]});
  f.G.physics = new f.Physics(f.G.level);
  const a = f.make(), enemy = f.make(), ally = f.make();
  a._resolve = () => {};
  a.weapon = {...a.weapon, special, specialCost:100}; a.special = 100;
  a.pos.set(0,0,0); a.aimYaw = 0; a.aimPitch = -.1;
  a._prevIntent = {fire:false,sub:false,jump:false,squid:false,special:false};
  enemy.team = 1; enemy.pos.set(0,0,20); ally.pos.set(3,0,0);
  f.G.nav = {nodes:[{x:0,y:0,z:20}]};
  f.G.paint.regionStats = () => ({n:1,own:0,enemy:1,empty:0});
  const brain = {goal:-1,target:enemy,mode:'fight'};
  let token, memory;
  function tick(dt=1/60, visible=true) {
    if (token !== a.specialActive || !memory) {token=a.specialActive; memory={};}
    Object.assign(a.intent,{fire:false,sub:false,jump:false,squid:false,special:false});
    const ctx = {actor:a,intent:a.intent,dt,special,state:a.specialActive,memory,enemy,
      distance:Math.hypot(enemy.pos.x-a.pos.x,enemy.pos.z-a.pos.z),height:enemy.pos.y-a.pos.y,
      visible,world:f.G,brain,move:a.intent.move,wantYaw:a.aimYaw,wantPitch:a.aimPitch,aimDistance:20};
    ctx.aimAt = p => {
      const dx=p.x-a.pos.x,dz=p.z-a.pos.z,dy=p.y-a.pos.y-1.1;
      ctx.wantYaw=Math.atan2(dx,dz);ctx.wantPitch=Math.atan2(dy,Math.hypot(dx,dz));
      ctx.aimDistance=Math.hypot(dx,dy,dz);
    };
    ctx.isAimed = tolerance => Math.abs(Math.atan2(Math.sin(a.aimYaw-ctx.wantYaw),Math.cos(a.aimYaw-ctx.wantYaw)))<tolerance && Math.abs(a.aimPitch-ctx.wantPitch)<tolerance;
    f.driveSupportSpecial(ctx);
    a.aimYaw=ctx.wantYaw;a.aimPitch=ctx.wantPitch;
    a.aimDir.set(Math.sin(a.aimYaw)*Math.cos(a.aimPitch),Math.sin(a.aimPitch),Math.cos(a.aimYaw)*Math.cos(a.aimPitch));
    a.aimPoint.copy(a.pos).add(new f.THREE.Vector3(0,1.1,0)).addScaledVector(a.aimDir,ctx.aimDistance);
    a.update(dt); f.G.time+=dt; f.G.projectiles.update(dt);
    return ctx;
  }
  return {...f,a,enemy,ally,brain,tick};
}

for (const special of ['bubbler','storm','tripleInkstrike','tacticooler','superChump','splattercolorScreen','waveBreaker']) {
  test(`support ${special}: real Actor input produces its deployed world object`,async()=>{
    const f=await setup(special),events=[];f.on('all:special',e=>events.push(e));
    for(let i=0;i<240;i++)f.tick();
    assert.equal(f.a.stats.specials,1,'one admitted charge');
    assert.equal(f.a.specialActive,null,'activation and release finish');
    if(special==='bubbler')assert.ok(f.bigBubblerDomes().some(d=>d.owner===f.a));
    else if(special==='storm')assert.ok(f.G.projectiles.clouds.some(c=>c.owner===f.a));
    else if(special==='tacticooler')assert.ok(f.G.projectiles._s3SupportCoolers.some(c=>c.owner===f.a));
    else if(special==='tripleInkstrike')assert.equal(events.filter(e=>e.action==='marker').length,3,'all three actual marker releases');
    else assert.ok(events.some(e=>e.id===special&&['balloon','screen','device'].includes(e.action)));
    const points=[...(f.G.projectiles._s3SupportCoolers||[]),...(f.G.projectiles._s3AllSpecialObjects||[])].filter(o=>o.owner===f.a);
    assert.ok(points.every(o=>[o.pos.x,o.pos.y,o.pos.z].every(Number.isFinite)));
  });
}

for(const hz of [30,120])test(`triple Inkstrike holds/releases all three at ${hz} Hz`,async()=>{
  const f=await setup('tripleInkstrike'),events=[];f.on('all:special',e=>events.push(e));
  for(let i=0;i<hz*4;i++)f.tick(1/hz);
  assert.equal(events.filter(e=>e.action==='marker').length,3);
  assert.equal(f.a.specialActive,null);
});

test('Tacticooler supports nearby allies without a visible enemy and avoids a live allied stand',async()=>{
  const f=await setup('tacticooler');f.brain.target=null;
  for(let i=0;i<150;i++)f.tick(1/60,false);
  assert.equal(f.a.stats.specials,1);
  const stand=f.G.projectiles._s3SupportCoolers[0];assert.ok(stand);
  f.a.special=100;f.a.s3PreOperationGauge=null;f.a.specialGaugeLock=0;
  for(let i=0;i<20;i++)f.tick(1/60,false);
  assert.equal(f.a.stats.specials,1);
});

test('unknown enemies, unsupported terrain and close invaders do not trigger wasteful deployment',async()=>{
  for(const special of ['bubbler','storm','tripleInkstrike','superChump','splattercolorScreen','waveBreaker']){
    const f=await setup(special);f.brain.goal=-1;
    for(let i=0;i<30;i++)f.tick(1/60,false);
    assert.equal(f.a.stats.specials,0,`${special}: hidden enemy`);
    f.G.level.groundHeight=()=>-Infinity;
    for(let i=0;i<30;i++)f.tick();
    assert.equal(f.a.stats.specials,0,`${special}: no landing floor`);
  }
  const f=await setup('bubbler');f.enemy.pos.z=2;
  for(let i=0;i<30;i++)f.tick();assert.equal(f.a.stats.specials,0);
});

test('throw planning rejects a wall before the target without creating a device',async()=>{
  const f=await setup('storm');
  f.G.level=new f.Level({bounds:{minX:-100,maxX:100,minZ:-100,maxZ:100},
    spawnPads:[[-70,0,0],[70,0,0]],spawnBarrier:0,half:[],single:[
      {kind:'box',min:[-100,-1,-100],max:[100,0,100]},
      {kind:'box',min:[-100,0,5],max:[100,6,6]},
    ]});
  f.G.physics=new f.Physics(f.G.level);
  for(let i=0;i<90;i++)f.tick();
  assert.equal(f.a.stats.specials,0);assert.equal(f.G.projectiles.clouds.length,0);
});

// Followthrough checks retain the real BotBrain spring, steering, Actor
// integration, terrain collisions, native device landing and support effects.
import { makeBotSpecialFixture as makeFullBotFixture } from './bot-special-fixture.mjs';

test('real solo BotBrain deploys Tacticooler for its own frontline push and receives a drink', async () => {
  const f = await makeFullBotFixture(), { a, b, enemy } = f.scenario('tacticooler');
  f.G.actors = [a, enemy]; // No allied actor: the caster can still use its own drink.
  for (let i = 0; i < 180 && !a.s3?.drink; i++) f.tick(a, b);
  assert.equal(a.stats.specials, 1, 'solo frontline user does not wait forever for a teammate');
  assert.equal(a.specialActive, null);
  const stand = f.G.projectiles._s3SupportCoolers?.find(o => o.owner === a);
  assert.ok(stand, 'real cooler throw has landed');
  assert.ok(Math.hypot(stand.pos.x-a.pos.x, stand.pos.z-a.pos.z) < 7, 'drink is within pickup distance');
  assert.equal(a.s3.drink, true, 'native stand grants the drink');
});

test('a nearby real allied stand leaves another charged BotBrain free to aim its main weapon', async () => {
  const f = await makeFullBotFixture(), first = f.scenario('tacticooler');
  for (let i=0; i<110; i++) f.tick(first.a, first.b);
  assert.ok(f.G.projectiles._s3SupportCoolers?.length);
  const a=f.make('tacticooler'), b=f.brain(a, first.enemy);
  f.aim(a,b,first.enemy.pos);
  for(let i=0;i<25;i++) f.tick(a,b);
  assert.equal(a.stats.specials,0, 'do not duplicate the available stand');
  assert.ok(Math.abs(b.aimPitch)<.1, 'keep normal body aim instead of pointing the gun at a redundant floor placement');
});

test('real BotBrain support projectiles land in useful locations and cause native effects', async () => {
  const f=await makeFullBotFixture();
  for(const special of ['storm','tripleInkstrike','superChump','splattercolorScreen','waveBreaker']) {
    const {a,b,enemy}=f.scenario(special), hits=[];
    if(special==='waveBreaker')enemy.pos.z=25; // The bot must first close into useful deploy range.
    const damage=enemy.damage;
    enemy.damage=function(amount,owner,kind,...args){
      if(kind===special&&owner===a)hits.push(amount);
      return damage.call(this,amount,owner,kind,...args);
    };
    for(let i=0;i<650;i++)f.tick(a,b);
    assert.equal(a.stats.specials,1,special+' admitted exactly once');
    assert.equal(a.specialActive,null,special+' returned control after release');
    assert.ok(hits.length>0,special+' actually affects the observed opponent after landing');
    const land=f.events.filter(e=>e.actor===a&&e.id===special&&e.action==='land');
    if(special==='tripleInkstrike'){
      assert.equal(land.length,3);
      assert.ok(Math.max(...land.map(e=>e.pos[0]))-Math.min(...land.map(e=>e.pos[0]))>6,'three distinct pressure points');
      assert.ok(land.every(e=>Math.abs(e.pos[2]-20)<2&&Math.abs(e.pos[1])<.2),'all guides land near the intended floor');
    } else if(special==='waveBreaker'){
      assert.equal(land.length,1);
      assert.ok(Math.hypot(enemy.pos.x-land[0].pos[0],enemy.pos.z-land[0].pos[2])<20,'landed device reaches the enemy');
      assert.ok(hits.every(n=>n===45),'native wave damage');
    } else if(special==='splattercolorScreen'){
      assert.equal(land.length,1);assert.ok(land[0].pos[2]>5&&land[0].pos[2]<14);
      assert.ok(hits.includes(40),'native screen crossing damage');
    } else if(special==='superChump'){
      const active=f.events.filter(e=>e.actor===a&&e.id===special&&e.action==='active');
      assert.equal(active.length,12,'all twelve real decoys reach the floor');
      assert.ok(active.some(e=>Math.hypot(e.pos[0]-enemy.pos.x,e.pos[2]-enemy.pos.z)<6),'opponent is near a decoy, not the empty center');
    } else {
      assert.ok(hits.some(n=>n>0),'native rain damage, not just a throw event');
    }
    enemy.alive=false;b.target=null;b.seeTimer=0;
    b._pathTo(new f.THREE.Vector3(10,0,10),.6);b.repath=100;
    const before=a.pos.clone();for(let i=0;i<30;i++)f.tick(a,b);
    assert.ok(a.pos.distanceTo(before)>.3,special+' ordinary navigation resumes after throw');
  }
});

test('real Bubbler grows at the checked position and intercepts hostile Actor shots',async()=>{
  const f=await makeFullBotFixture(),{a,b,enemy}=f.scenario('bubbler');
  for(let i=0;i<90;i++)f.tick(a,b);
  const dome=f.bigBubblerDomes().find(d=>d.owner===a);assert.ok(dome&&dome.radius>4);
  const deployment=f.events.find(e=>e.actor===a&&e.event==='kit:bubbler:deploy');
  assert.ok(deployment);assert.ok(dome.pos.distanceTo(deployment.pos)<.01,'same checked native forward placement');
  const hp=dome.hp,field=dome.fieldHp,impacts=[];
  f.on('kit:bubbler:hit',event=>{if(event.actor===a)impacts.push(event);});
  for(let i=0;i<90;i++){
    const dx=a.pos.x-enemy.pos.x,dz=a.pos.z-enemy.pos.z;
    enemy.aimYaw=Math.atan2(dx,dz);enemy.aimPitch=Math.atan2(a.pos.y+.85-enemy.pos.y-1.1,Math.hypot(dx,dz));
    enemy.aimDir.set(Math.sin(enemy.aimYaw)*Math.cos(enemy.aimPitch),Math.sin(enemy.aimPitch),Math.cos(enemy.aimYaw)*Math.cos(enemy.aimPitch));
    enemy.aimPoint.copy(a.pos);enemy.aimPoint.y+=.85;enemy.intent.fire=true;
    enemy.update(1/60);f.tick(a,b);
  }
  assert.ok(f.rounds.some(round=>round.owner===enemy),'the hostile Actor really fired');
  assert.ok(impacts.length>0,'native projectile contact events distinguish shielding from passive HP decay');
  assert.ok(dome.hp<hp||dome.fieldHp<field,'real enemy projectiles contact the barrier');
  assert.equal(a.hp,100,'the grown barrier shields the bot from outside shots');
});

test('real BotBrain does not spend Triple Inkstrike on a thin low obstruction before the target',async()=>{
  const f=await makeFullBotFixture();
  f.G.level=new f.Level({bounds:{minX:-25,maxX:25,minZ:-15,maxZ:45},
    spawnPads:[[-20,0,-10],[20,0,40]],spawnBarrier:0,half:[],single:[
      {kind:'box',min:[-25,-1,-15],max:[25,0,45]},
      {kind:'box',min:[-25,0,16.66],max:[25,.6,16.67]},
    ]});
  f.G.physics=new f.Physics(f.G.level);f.G.nav=new f.NavGraph(f.G.level,f.G.physics);
  const {a,b,enemy}=f.scenario('tripleInkstrike');
  assert.equal(f.G.physics.los(a.pos.clone().setY(1.1),enemy.pos.clone().setY(.85)),true,'target body is visible over the low wall');
  for(let i=0;i<240;i++)f.tick(a,b);
  assert.equal(a.stats.specials,0,'the guide would hit the low wall, not the intended target floor');
  assert.equal(f.events.filter(e=>e.actor===a&&e.action==='marker').length,0);
});

for(const hz of [30,120])test(`moving real BotBrain settles its spring and lands three guides at ${hz} Hz`,async()=>{
  const f=await makeFullBotFixture(),{a,b}=f.scenario('tripleInkstrike');
  b.aimYaw=a.aimYaw=Math.PI/2;b.aimPitch=a.aimPitch=.8;
  b._pathTo(new f.THREE.Vector3(8,0,18),.6);b.repath=100;
  for(let i=0;i<hz*6;i++){
    const dt=1/hz;b.update(dt);a.update(dt);f.G.time+=dt;f.G.projectiles.update(dt);f.G.paint.advanceSimulation(dt);
  }
  assert.equal(a.stats.specials,1);
  const landed=f.events.filter(e=>e.actor===a&&e.id==='tripleInkstrike'&&e.action==='land');
  assert.equal(landed.length,3,'all guide throws finish through the real spring');
  assert.ok(landed.every(e=>Math.abs(e.pos[2]-20)<3&&Math.abs(e.pos[1])<.2),'moving preparation still reaches the target floor');
});

test('real Wave Breaker Bot preserves its charge below an out-of-range high platform',async()=>{
  const f=await makeFullBotFixture();
  f.G.level=new f.Level({bounds:{minX:-25,maxX:25,minZ:-15,maxZ:45},
    spawnPads:[[-20,0,-10],[20,0,40]],spawnBarrier:0,half:[],single:[
      {kind:'box',min:[-25,-1,-15],max:[25,0,45]},
      {kind:'box',min:[-4,0,17],max:[4,3,24]},
    ]});
  f.G.physics=new f.Physics(f.G.level);f.G.nav=new f.NavGraph(f.G.level,f.G.physics);
  const {a,b,enemy}=f.scenario('waveBreaker');enemy.pos.set(0,3,20);
  f.aim(a,b,enemy.pos);
  for(let i=0;i<180;i++)f.tick(a,b);
  assert.equal(a.stats.specials,0,'low generator cannot reach the upper terrain surface');
});

test('driveSupportSpecial clears memory.holding across special end, airborne and death without sticking intent.sub', async () => {
  const f = await setup('storm');
  const { a, enemy, brain } = f;
  const memory = {};
  const makeCtx = (state, dt = 1 / 60) => {
    Object.assign(a.intent, { fire: false, sub: false, jump: false, squid: false, special: false });
    const ctx = {
      actor: a, intent: a.intent, dt, special: 'storm', state, memory, enemy,
      distance: 20, height: 0, visible: true, world: f.G, brain, move: a.intent.move,
      wantYaw: a.aimYaw, wantPitch: a.aimPitch, aimDistance: 20,
      aimAt(p) {
        const dx = p.x - a.pos.x, dz = p.z - a.pos.z, dy = p.y - a.pos.y - 1.1;
        ctx.wantYaw = Math.atan2(dx, dz); ctx.wantPitch = Math.atan2(dy, Math.hypot(dx, dz));
        ctx.aimDistance = Math.hypot(dx, dy, dz);
      },
      isAimed: () => true,
    };
    return ctx;
  };
  const fakeState = { id: 'storm', phase: 'active', t: 0 };
  a.grounded = true;
  f.driveSupportSpecial(makeCtx(fakeState)); // initialize
  f.driveSupportSpecial(makeCtx(fakeState)); // begin holding
  assert.equal(memory.holding, true);
  assert.equal(a.intent.sub, true);

  // Special ends while bot is airborne and caller reuses memory.
  a.grounded = false;
  f.driveSupportSpecial(makeCtx(null));
  assert.equal(memory.holding, false, 'holding cleared on special end');
  assert.equal(a.intent.sub, false, 'airborne post-special tick must not hold intent.sub');

  // Re-enter active hold, then die: holding must clear and intent.sub stay false.
  a.grounded = true;
  const fakeState2 = { id: 'storm', phase: 'active', t: 0 };
  f.driveSupportSpecial(makeCtx(fakeState2));
  f.driveSupportSpecial(makeCtx(fakeState2));
  assert.equal(memory.holding, true);
  a.alive = false;
  const handledDead = f.driveSupportSpecial(makeCtx(fakeState2));
  assert.equal(handledDead, false);
  assert.equal(memory.holding, false);
  assert.equal(a.intent.sub, false);
});

test('Triple Inkstrike recovers from a dropped release edge instead of stalling in pending', async () => {
  const f = await setup('tripleInkstrike');
  const { a, enemy, brain } = f;
  const memory = {};
  const native = { id: 'tripleInkstrike', shots: 0, t: 1, nextMarkerStart: 0, markerQueued: false };
  a._s3AllSpecialState = native;
  const state = { id: 'tripleInkstrike', phase: 'active', t: 1 };
  const step = (dt = 1 / 60) => {
    Object.assign(a.intent, { fire: false, sub: false, jump: false, squid: false, special: false });
    const ctx = {
      actor: a, intent: a.intent, dt, special: 'tripleInkstrike', state, memory, enemy,
      distance: 20, height: 0, visible: true, world: f.G, brain, move: a.intent.move,
      wantYaw: a.aimYaw, wantPitch: a.aimPitch, aimDistance: 20,
      aimAt(p) {
        const dx = p.x - a.pos.x, dz = p.z - a.pos.z, dy = p.y - a.pos.y - 1.1;
        ctx.wantYaw = Math.atan2(dx, dz); ctx.wantPitch = Math.atan2(dy, Math.hypot(dx, dz));
        ctx.aimDistance = Math.hypot(dx, dy, dz);
      },
      isAimed: () => true,
    };
    f.driveSupportSpecial(ctx);
    return ctx;
  };
  // Initialize, hold >= 0.12s, and release shot 0.
  for (let i = 0; i < 12 && memory.releasedShot !== 0; i++) step();
  assert.equal(memory.releasedShot, 0, 'bot released shot 0');
  assert.equal(a.intent.sub, false);

  // Simulate dropped subUp edge: native.throwAt stays undefined, markerQueued false, shots still 0.
  let reheld = false;
  for (let i = 0; i < 20; i++) {
    step();
    if (a.intent.sub) { reheld = true; break; }
  }
  assert.equal(reheld, true, 'bot clears stale releasedShot after grace window and re-holds sub');
});

test('support aimCache invalidates on velocity change and guards NaN dt/yaw inputs', async () => {
  const f = await setup('storm');
  const { a, enemy, brain } = f;
  const memory = {};
  const state = { id: 'storm', phase: 'active', t: 0 };
  const step = (dt = 1 / 60, wantYaw = a.aimYaw) => {
    Object.assign(a.intent, { fire: false, sub: false, jump: false, squid: false, special: false });
    const ctx = {
      actor: a, intent: a.intent, dt, special: 'storm', state, memory, enemy,
      distance: 20, height: 0, visible: true, world: f.G, brain, move: a.intent.move,
      wantYaw, wantPitch: a.aimPitch, aimDistance: 20,
      aimAt(p) {
        const dx = p.x - a.pos.x, dz = p.z - a.pos.z, dy = p.y - a.pos.y - 1.1;
        ctx.wantYaw = Math.atan2(dx, dz); ctx.wantPitch = Math.atan2(dy, Math.hypot(dx, dz));
        ctx.aimDistance = Math.hypot(dx, dy, dz);
      },
      isAimed: () => true,
    };
    f.driveSupportSpecial(ctx);
    return ctx;
  };
  a.vel.set(0, 0, 8);
  const movingCtx = step(1 / 60);
  const movingPitch = movingCtx.wantPitch;
  assert.ok(Number.isFinite(movingPitch));

  // Stop moving on the very next frame without changing position (inside 0.12s cache TTL).
  a.vel.set(0, 0, 0);
  const stoppedCtx = step(1 / 60);
  assert.ok(Number.isFinite(stoppedCtx.wantPitch));
  assert.notEqual(stoppedCtx.wantPitch, movingPitch, 'aimCache recomputes pitch when actor.vel changes');

  // Non-finite dt and NaN yaw must not poison supportClock, holdTime, or wantPitch.
  a.aimYaw = Infinity;
  const nanCtx = step(NaN, NaN);
  assert.ok(Number.isFinite(memory.supportClock), 'supportClock stays finite');
  assert.ok(Number.isFinite(nanCtx.wantPitch), 'wantPitch stays finite');
  assert.ok(Number.isFinite(memory.aimCache.wantPitch), 'cached wantPitch stays finite');
});

test('support replans against a recent visible point, never a hidden live actor or stale life', async () => {
  const f = await setup('superChump');
  const { G, a, brain, enemy } = f;
  // Inspect the planned point before activation. The objective is east, the
  // observation north. Every step is a fresh plan rather than a cached aim.
  a.special = 0;
  brain.target = null; brain.goal = 0; brain.mode = 'paint';
  G.nav.nodes[0] = { x: 18, y: 0, z: 0 };
  const hidden = new Proxy({}, { get(_, key) { throw Error('hidden target read: ' + String(key)); } });
  function plan(special, time, visible) {
    G.time = time;
    const memory = {};
    f.driveSupportSpecial({
      actor: a, world: G, brain, state: null, intent: a.intent, move: a.intent.move,
      memory, special, dt: 1 / 60, distance: visible ? 20 : Infinity, height: 0,
      enemy: visible ? enemy : hidden, visible,
    });
    return memory.point;
  }
  for (const special of ['storm', 'superChump', 'tripleInkstrike', 'splattercolorScreen']) {
    a.netLife = (a.netLife || 0) + 1;
    assert.ok(plan(special, 1, false).x > 0);
    enemy.pos.set(0, 0, 20);
    assert.ok(plan(special, 2, true).z > 0);
    enemy.pos.set(0, 0, -20);
    assert.ok(plan(special, 2.5, false).z > 0, special + ' remembers the visible point, not a live reference');
    assert.ok(plan(special, 5.1, false).x > 0, 'expired: back to objective');
    plan(special, 6, true);
    a.netLife++;
    assert.ok(plan(special, 6.1, false).x > 0, 'new life forgets old target');
  }
});

test('v11.3.0 parity: Splattercolor Screen blocks bot LOS unless marked, degrades aim when impaired, and biases steering away', async () => {
  const { isSegmentBlockedByEnemyScreen } = await import('../runtime/bot-cover-perception.mjs');
  const { botSplattercolorAimDegrade, botScreenAvoidSteer } = await import('../runtime/bot-combat-quality.mjs');
  const v3 = (x, y, z) => ({ x, y, z, clone() { return v3(this.x, this.y, this.z); } });
  const bot = { team: 0, pos: v3(0, 0, 0), s3: {} };
  const target = { team: 1, pos: v3(0, 0, 10), s3: {} };
  const screen = {
    kind: 'screen', team: 1, age: 2.0, landedAt: 0,
    pos: v3(0, 0, 5), normal: v3(0, 0, 1), tangent: v3(1, 0, 0), width: 12, height: 4.5,
  };
  const G = { time: 10, projectiles: { _s3AllSpecialObjects: [screen] } };

  assert.equal(isSegmentBlockedByEnemyScreen(G, bot, v3(0, 1, 0), v3(0, 1, 10), target), true, 'active enemy screen blocks bot LOS');
  // Marked target bypasses screen LOS block
  target.s3.revealedUntil = [15, 0];
  assert.equal(isSegmentBlockedByEnemyScreen(G, bot, v3(0, 1, 0), v3(0, 1, 10), target), false, 'marked target is visible through screen');
  // Inactive screen (deviceAge < 1) does not block
  target.s3.revealedUntil = [0, 0];
  screen.age = 0.5;
  assert.equal(isSegmentBlockedByEnemyScreen(G, bot, v3(0, 1, 0), v3(0, 1, 10), target), false, 'unopened screen does not block LOS');
  screen.age = 2.0;

  // Aim degradation when splattercolorUntil > time
  const brain = { mode: 'fight', t: 1.5 };
  const clean = botSplattercolorAimDegrade(brain, bot, 10, 0.5, 0.1);
  assert.equal(clean.yaw, 0.5);
  assert.equal(clean.pitch, 0.1);
  bot.s3.splattercolorUntil = 15;
  const degraded = botSplattercolorAimDegrade(brain, bot, 10, 0.5, 0.1);
  assert.ok(Math.abs(degraded.yaw - 0.5) > 0.05, 'impaired bot aim yaw is degraded');

  // Steering avoidance away from walking blindly through an enemy screen
  const move = { x: 0, y: 0, z: 1, lengthSq() { return this.x * this.x + this.z * this.z; } };
  bot.pos = v3(0, 0, 3);
  const steered = botScreenAvoidSteer(G, bot, move);
  assert.equal(steered, true, 'bot steers away from enemy screen ahead');
  assert.ok(Math.abs(move.x) > 0.1 || move.z < 0.8, 'steering vector deflected away from screen');
});

test('v11.3.0 parity: WebAudio Splattercolor Screen low-pass muffle sets ~500 Hz cutoff on master bus', async () => {
  const { installWeaponAudioEngine } = await import('../runtime/audio/engine.mjs');
  const setCalls = [];
  const fakeFilter = {
    type: 'allpass',
    frequency: { value: 22000, setTargetAtTime(v, t, tc) { setCalls.push({ v, t, tc }); this.value = v; } },
    Q: { value: 1 },
    connect() { return this; },
  };
  const fakeCtx = {
    currentTime: 12.5,
    destination: { kind: 'dest' },
    createGain: () => ({ gain: { value: 1 }, connect() { return this; }, disconnect() {} }),
    createBiquadFilter: () => fakeFilter,
    createDynamicsCompressor: () => ({ threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}, connect() { return this; } }),
  };
  class FakeAudioEngine {
    init() { this.ctx = fakeCtx; this.master = fakeCtx.createGain(); this._initHp = fakeCtx.createGain(); }
  }
  installWeaponAudioEngine(FakeAudioEngine);
  const eng = new FakeAudioEngine();
  eng.init();
  assert.equal(eng._splattercolorLp, fakeFilter, 'low-pass filter installed on master bus');
  assert.equal(fakeFilter.type, 'lowpass');
  eng.setSplattercolorMuffle(true);
  assert.equal(fakeFilter.frequency.value, 500, 'active splattercolor muffles audio to 500 Hz');
  eng.setSplattercolorMuffle(false);
  assert.equal(fakeFilter.frequency.value, 22000, 'clearing splattercolor restores 22000 Hz');
});
