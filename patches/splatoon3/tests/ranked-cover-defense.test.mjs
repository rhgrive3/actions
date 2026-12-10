import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRankedCoverDefense } from '../runtime/ranked/cover-defense.mjs';

function fixture() {
  const move = { x: 0, y: 0, z: 1, set(x,y,z) { this.x=x; this.y=y; this.z=z; } };
  const actor = { alive:true, grounded:true, form:'human', hp:100, ink:100, team:0,
    pos:{x:0,y:0,z:0}, yaw:0, weapon:{kind:'shooter',range:10},
    weaponRunner:{}, intent:{fire:true, jump:false, squid:false, sub:false, special:false} };
  // The candidate must never use the live enemy state, even when visible.
  const target = new Proxy({}, { get() { throw new Error('live target read'); } });
  const brain = { a:actor, target, hasLastSeen:true, seeTimer:1.2, mode:'fight', t:1, noProg:0,
    lastSeenPos:{x:0,y:0,z:8}, _lastSeenForm:'kid', aimYaw:0, _targetHidden:()=>false, _wet:()=>false };
  const engine={mode:'zones'};
  const goal={action:'defend'};
  const block={solid:true, center:{x:0,y:0.9,z:1}, half:{x:0.35,y:0.9,z:0.25},
    axes:[{x:1,z:0},{x:0,z:0},{x:0,z:1}], aabbMax:{y:1.8}};
  const G={match:{ranked:engine}, level:{blocks:[block],groundHeight:()=>0},
    physics:{los:()=>true, segment:()=>({hit:true,dist:0.3,block:0}),bodyFits:p=>!(Math.abs(p.x)<0.01 && Math.abs(p.z-0.65)<0.01)}};
  const tail=[1/60,move,0,0,8,false];
  return {brain,actor,engine,goal,G,tail,move};
}

test('confirmed blocked defensive shot takes a dry, clear shoulder step without changing aim or reading live enemy',()=>{
  const f=fixture();
  assert.equal(applyRankedCoverDefense(f.brain,f.G,f.engine,f.goal,f.tail),true);
  assert.equal(f.actor.intent.fire,true);
  assert.equal(f.tail[5],true);
  assert.ok(Math.abs(f.move.x)>0.8);
  assert.ok(Math.abs(Math.hypot(f.move.x,f.move.z)-1)<1e-9);
  assert.equal(f.tail[2],0);
  assert.equal(f.tail[3],0);
});

test('open shot and all protected contexts keep exact native inputs',()=>{
  const cases=[
    f=>{f.G.physics.segment=()=>({hit:false});},
    f=>{f.G.physics.bodyFits=()=>true;},
    f=>{f.move.set(0,0,0);},
    f=>{f.engine.mode='turf';},
    f=>{f.G.match.ranked=null;},
    f=>{f.goal.action='carry';},
    f=>{f.goal.action='paint';},
    f=>{f.brain.seeTimer=1;},
    f=>{f.brain._targetHidden=()=>true;},
    f=>{f.brain.hasLastSeen=false;},
    f=>{f.actor.weapon.kind='charger';},
    f=>{f.actor.weaponRunner.charging=true;},
    f=>{f.actor.intent.sub=true;},
    f=>{f.actor.intent.jump=true;},
    f=>{f.actor.specialActive={id:'zipcaster',phase:'ready'};},
    f=>{f.G.physics.los=()=>false;},
    f=>{f.G.physics.bodyFits=()=>false;},
    f=>{f.G.level.groundHeight=()=>-Infinity;},
    f=>{f.brain._wet=()=>true;},
  ];
  for(const prepare of cases){
    const f=fixture();prepare(f);
    const before={...f.actor.intent}; const beforeMove=[f.move.x,f.move.y,f.move.z];
    assert.equal(applyRankedCoverDefense(f.brain,f.G,f.engine,f.goal,f.tail),false);
    assert.deepEqual(f.actor.intent,before);
    assert.deepEqual([f.move.x,f.move.y,f.move.z],beforeMove);
    assert.equal(f.tail[5],false);
  }
  for(const context of [{riding:true},{carrier:true},{refill:true},{anchor:true}]){
    const f=fixture();
    assert.equal(applyRankedCoverDefense(f.brain,f.G,f.engine,f.goal,f.tail,context),false);
    assert.equal(f.actor.intent.fire,true);
  }
});

test('blocked intermediate route cannot be admitted by a clear endpoint',()=>{
  const f=fixture();
  f.G.physics.bodyFits=p=>Math.abs(p.x)>0.8;
  assert.equal(applyRankedCoverDefense(f.brain,f.G,f.engine,f.goal,f.tail),false);
  assert.equal(f.actor.intent.fire,true);
  assert.equal(f.tail[5],false);
});

test('failure is throttled, but a new target or expiry permits re-evaluation',()=>{
  const f=fixture();
  f.G.physics.bodyFits=()=>false;
  assert.equal(applyRankedCoverDefense(f.brain,f.G,f.engine,f.goal,f.tail),false);
  f.G.physics.bodyFits=p=>!(Math.abs(p.x)<0.01 && Math.abs(p.z-0.65)<0.01);
  assert.equal(applyRankedCoverDefense(f.brain,f.G,f.engine,f.goal,f.tail),false);
  f.brain.t+=0.21;
  assert.equal(applyRankedCoverDefense(f.brain,f.G,f.engine,f.goal,f.tail),true);
});
