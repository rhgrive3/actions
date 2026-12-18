import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeFixture} from './fixture.mjs';

// A 5x5 one-metre route grid like NavGraph's native grid: 8-connected walk edges.
function grid(mutate=()=>{}){
 const nodes=[];
 for(let iz=0;iz<5;iz++)for(let ix=0;ix<5;ix++)nodes.push({id:iz*5+ix,x:ix,y:0,z:iz,ix,iz,nb:[]});
 for(const n of nodes)for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
  if(!dx&&!dz)continue;const x=n.ix+dx,z=n.iz+dz;if(x<0||z<0||x>4||z>4)continue;
  n.nb.push({to:z*5+x,cost:Math.hypot(dx,dz),type:'walk'});
 }
 mutate(nodes);
 return {nodes,step:1,edgeType(a,b){return nodes[a]?.nb.find(e=>e.to===b)?.type??null;}};
}
const id=(x,z)=>z*5+x;

async function setup(nav,path,pi){
 const f=await nativeFixture(),a=f.make('shooter'),b=new f.BotBrain(a,'normal');
 const level=f.G.level;f.G.level={...level,native:true};f.G.nav=nav;
 b.path=path;b.pi=pi;b.target=null;
 return {f,a,b,restore:()=>{f.G.level=level;}};
}

test('a bend of the route grid on open floor keeps the swim and the move input',async()=>{
 // (1,1) -> (2,2) -> (3,2): the 45 degree bend every diagonal grid step makes.
 const {f,a,b,restore}=await setup(grid(),[id(1,1),id(2,2),id(3,2)],1);
 try{
  a.pos.set(1.5,0,1.2);a.vel.set(4,0,0);a.intent.move.set(.9,0,.1);a.intent.squid=true;
  f.nativeSourceTravelInput(b,f.G);
  assert.equal(a.intent.squid,true);
  assert.deepEqual(Array.from(a.intent.move.toArray(),v=>+v.toFixed(6)),[.9,0,.1]);
 }finally{restore();}
});

test('a bend next to a missing or non-walk neighbour still plants in human form',async()=>{
 for(const [label,mutate] of [
  ['missing neighbour (lane edge)',nodes=>{nodes[id(2,2)].nb=nodes[id(2,2)].nb.filter(e=>e.to!==id(2,3));}],
  ['jump neighbour (curb)',nodes=>{nodes[id(3,2)].nb.find(e=>e.to===id(4,2)).type='jump';}],
  // Eight walk edges, but two land in the same cell (a layered floor) and the
  // (2,3) direction has none: edge count alone would call this open floor.
  ['eight edges, one direction missing',nodes=>{const n=nodes[id(2,2)];n.nb=n.nb.filter(e=>e.to!==id(2,3));n.nb.push({to:id(1,3),cost:Math.SQRT2,type:'walk'});}],
 ]){
  const {f,a,b,restore}=await setup(grid(mutate),[id(1,1),id(2,2),id(3,2)],1);
  try{
   a.pos.set(1.5,0,1.2);a.vel.set(4,0,0);a.intent.move.set(.9,0,.1);a.intent.squid=true;
   f.nativeSourceTravelInput(b,f.G);
   assert.equal(a.intent.squid,false,label);
   assert.ok(a.intent.move.length()<=.35+1e-9,label+' slows to a planted walk');
  }finally{restore();}
 }
});

test('the route end and a jump edge ahead still plant on open floor',async()=>{
 {
  const {f,a,b,restore}=await setup(grid(),[id(1,1),id(2,2)],1);
  try{
   a.pos.set(1.5,0,1.5);a.vel.set(3,0,3);a.intent.move.set(.7,0,.7);a.intent.squid=true;
   f.nativeSourceTravelInput(b,f.G);
   assert.equal(a.intent.squid,false,'the last waypoint is a planted arrival');
  }finally{restore();}
 }
 {
  const nav=grid(nodes=>{nodes[id(2,2)].nb.find(e=>e.to===id(3,2)).type='jump';});
  const {f,a,b,restore}=await setup(nav,[id(1,1),id(2,2),id(3,2)],1);
  try{
   a.pos.set(1.5,0,1.5);a.vel.set(3,0,3);a.intent.move.set(.7,0,.7);a.intent.squid=true;
   f.nativeSourceTravelInput(b,f.G);
   assert.equal(a.intent.squid,false,'a jump edge after the waypoint is approached in human form');
  }finally{restore();}
 }
});

test('an open-floor bend accepts the ordinary arrival radius; narrow supports and the route end keep .18 m',async()=>{
 const reached=(nav,path,label)=>{
  return (async()=>{
   const {f,a,b,restore}=await setup(nav,path,1);
   try{
    a.bot=b;a.grounded=true;a.pos.set(1.6,0,1.7);a.vel.set(3,0,3);
    return f.nativeSourceWaypointReached(f.G,a,nav.nodes[path[1]]);
   }finally{a.bot=null;restore();}
  })();
 };
 // .5 m short of the bend: inside the caller's .6 m radius, outside .18 m.
 assert.equal(await reached(grid(),[id(1,1),id(2,2),id(3,2)]),true,'open floor bend');
 assert.equal(await reached(grid(nodes=>{nodes[id(2,2)].nb=nodes[id(2,2)].nb.filter(e=>e.to!==id(2,3));}),[id(1,1),id(2,2),id(3,2)]),false,'lane edge');
 assert.equal(await reached(grid(nodes=>{nodes[id(3,2)].nb.find(e=>e.to===id(4,2)).type='jump';}),[id(1,1),id(2,2),id(3,2)]),false,'curb ahead');
 assert.equal(await reached(grid(),[id(1,1),id(2,2)]),false,'route end');
 {
  const nav=grid(),path=[id(1,1),id(2,2),id(3,2)];
  const {f,a,b,restore}=await setup(nav,path,1);
  try{
   a.bot=b;a.grounded=false;a.pos.set(1.6,0,1.7);
   assert.equal(f.nativeSourceWaypointReached(f.G,a,nav.nodes[path[1]]),false,'airborne');
  }finally{a.bot=null;restore();}
 }
});

test('an open-floor waypoint the bot already ran past is consumed; narrow supports, the route end and fights are not',async()=>{
 const passed=async(nav,path,{x,z,y=0,grounded=true,target=null}={})=>{
  const {f,a,b,restore}=await setup(nav,path,1);
  try{
   a.bot=b;b.target=target;a.grounded=grounded;a.pos.set(x,y,z);
   return f.nativeOpenFloorPassed(f.G,a,nav.nodes[path[1]]);
  }finally{a.bot=null;restore();}
 };
 const path=[id(1,2),id(2,2),id(3,2)];
 // .8 m past (2,2) toward (3,2): outside the .6 m radius, nearer the next node.
 assert.equal(await passed(grid(),path,{x:2.8,z:2.1}),true,'ran past on open floor');
 assert.equal(await passed(grid(),path,{x:1.4,z:2.1}),false,'still short of the waypoint');
 assert.equal(await passed(grid(),path,{x:2.8,z:2.1,y:1}),false,'on another level');
 assert.equal(await passed(grid(),path,{x:2.8,z:2.1,grounded:false}),false,'airborne');
 assert.equal(await passed(grid(),path,{x:2.8,z:2.1,target:{}}),false,'fighting');
 assert.equal(await passed(grid(),[id(1,2),id(2,2)],{x:2.8,z:2.1}),false,'route end');
 assert.equal(await passed(grid(nodes=>{nodes[id(3,2)].nb.find(e=>e.to===id(4,2)).type='jump';}),path,{x:2.8,z:2.1}),false,'curb next to the next node');
 assert.equal(await passed(grid(nodes=>{nodes[id(2,2)].nb=nodes[id(2,2)].nb.filter(e=>e.to!==id(2,3));}),path,{x:2.8,z:2.1}),false,'lane edge');
});

test('travel input consumes an open-floor waypoint the bot ran past, and only that one',async()=>{
 const path=[id(0,2),id(1,2),id(2,2),id(3,2)];
 {
  const {f,a,b,restore}=await setup(grid(),path,1);
  try{
   a.grounded=true;a.pos.set(1.8,0,2.1);a.vel.set(5,0,0);a.intent.move.set(1,0,0);a.intent.squid=true;b.noProg=1;
   f.nativeSourceTravelInput(b,f.G);
   assert.equal(b.pi,2,'ran past (1,2): advance to (2,2)');
   assert.equal(b.noProg,0);
   assert.equal(a.intent.squid,true);
  }finally{restore();}
 }
 {
  const {f,a,b,restore}=await setup(grid(),path,1);
  try{
   a.grounded=true;a.pos.set(0.6,0,2.1);a.vel.set(5,0,0);a.intent.move.set(1,0,0);a.intent.squid=true;
   f.nativeSourceTravelInput(b,f.G);
   assert.equal(b.pi,1,'still short of (1,2): keep it');
  }finally{restore();}
 }
});

test('a straight open-floor run stays untouched (unchanged policy)',async()=>{
 const {f,a,b,restore}=await setup(grid(),[id(1,2),id(2,2),id(3,2)],1);
 try{
  a.pos.set(1.4,0,2);a.vel.set(5,0,0);a.intent.move.set(1,0,0);a.intent.squid=true;
  f.nativeSourceTravelInput(b,f.G);
  assert.equal(a.intent.squid,true);
  assert.deepEqual(Array.from(a.intent.move.toArray()),[1,0,0]);
 }finally{restore();}
});
