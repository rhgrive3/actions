import * as THREE from 'three';
const EMPTY_CELL = Object.freeze([]);
import { PLAYER } from '../../../src/config.js';
import { nativeClimbTransition } from './native-climb.mjs';
import {nativeDropTransition} from './native-drop.mjs';
import {nativeSurgeTransition} from './native-surge.mjs';
import {nativeJumpAttachTransition} from './native-jump-attach.mjs';
import {nativeWallApproachTransition,nativeApproachJumpTransition} from './native-approach.mjs';
const CARDINAL_TWO=[[2,0],[-2,0],[0,2],[0,-2]],CARDINAL_DIRECTIONS=[[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]];
const WALKABLE_RAY={minNormalY:.68};
const navHit=()=>({point:new THREE.Vector3(),normal:new THREE.Vector3()});
/** Keep real routes out of both supported spawn layers. The legacy largest
 * undirected component can be a decorative floor far beneath a native deck. */
export function pruneNativeNav(graph){for(const _ of pruneNativeNavSteps(graph)){} }
function* pruneNativeNavSteps(graph){
 const down=new THREE.Vector3(0,-1,0),origin=new THREE.Vector3();
 const L=graph.level,P=graph.physics,step=graph.step,seeds=[],supportHit=navHit(),walkHit=navHit();
 for(const pad of L.spawnPads){
  const support=L.triangleWorld.ray(origin.set(pad.x,pad.y+.3,pad.z),down,.6,WALKABLE_RAY,supportHit);
  if(!support||Math.abs(support.point.y-pad.y)>.15)throw Error('Native navigation spawn lacks source support');
  const candidates=[],px=Math.round((pad.x-graph.x0)/step),pz=Math.round((pad.z-graph.z0)/step);
  if(Array.isArray(graph.cells)&&Number.isInteger(graph.nx)&&Number.isInteger(graph.nz)&&graph.cells.length===graph.nx*graph.nz){
   for(let iz=Math.max(0,pz-3);iz<=Math.min(graph.nz-1,pz+3);iz++)for(let ix=Math.max(0,px-3);ix<=Math.min(graph.nx-1,px+3);ix++)for(const id of graph.cells[iz*graph.nx+ix]){
    const n=graph.nodes[id];if(Math.abs(n.y-support.point.y)<=.7&&Math.hypot(n.x-pad.x,n.z-pad.z)<=step*1.6)candidates.push(n);
   }
  }else for(const n of graph.nodes)if(Math.abs(n.y-support.point.y)<=.7&&Math.hypot(n.x-pad.x,n.z-pad.z)<=step*1.6)candidates.push(n);
  const distance=n=>(n.x-pad.x)**2+(n.z-pad.z)**2+(n.y-support.point.y)**2*6;
  // Valid source coordinates have a total (distance,id) order. Preserve the
  // historical two stable sorts for malformed/overflowing distance values.
  if(candidates.every(n=>Number.isFinite(distance(n))))candidates.sort((n,m)=>distance(n)-distance(m)||n.id-m.id);
  else{candidates.sort((a,b)=>a.id-b.id);candidates.sort((n,m)=>distance(n)-distance(m));}
  let seed=-1;
  for(const n of candidates){
   const count=Math.max(1,Math.ceil(Math.hypot(n.x-pad.x,n.z-pad.z)/.2));let clear=true;
   for(let i=0;i<=count;i++){
    const t=i/count,x=pad.x+(n.x-pad.x)*t,z=pad.z+(n.z-pad.z)*t,y=support.point.y+(n.y-support.point.y)*t;
    const h=L.triangleWorld.ray(origin.set(x,y+.25,z),down,.5,WALKABLE_RAY,walkHit);
    if(!h||Math.abs(h.point.y-y)>.2||!P.bodyFits(origin.set(x,h.point.y+.01,z),PLAYER.radius+.04,.32,PLAYER.height,false,.01)){clear=false;break;}
   }
   if(clear){seed=n.id;break;}
  }
  if(seed<0)throw Error('Native navigation spawn has no clear source-supported node');
  seeds.push(seed);
  yield 'spawn';
 }
 const valid=new Uint8Array(graph.nodes.length),queue=[];
 for(const seed of seeds)if(!valid[seed]){valid[seed]=1;queue.push(seed);}
 for(let i=0;i<queue.length;i++){
  for(const edge of graph.nodes[queue[i]].nb)if(!valid[edge.to]){valid[edge.to]=1;queue.push(edge.to);}
  yield 'prune';
 }
 graph.valid=valid;graph.validIds=[];
 for(let i=0;i<graph.nodes.length;i++){if(valid[graph.nodes[i].id])graph.validIds.push(graph.nodes[i].id);if((i&255)===255)yield 'prune';}
 graph.nativeSpawnNodeIds=seeds;
}
/** Populate the existing NavGraph/A* contract from triangle support, not chart boxes. */
export function buildNativeNav(graph){for(const _ of buildNativeNavSteps(graph)){} }
// Both entry points consume the same ordered builder. Yield only between fully
// finished cells/edge candidates: each transition keeps synchronous ownership.
export function* buildNativeNavSteps(graph){
 const down=new THREE.Vector3(0,-1,0),origin=new THREE.Vector3(),a=new THREE.Vector3(),b=new THREE.Vector3();
 const dropGround=graph.physics.createGroundHit?graph.physics.createGroundHit():{hit:false,y:0,normal:new THREE.Vector3(),block:-1,face:-1,u:0,v:0,center:false,grate:false};
 const rayHit=navHit();
 const L=graph.level,w=L.triangleWorld,B=L.bounds,st=graph.step,walkRise=L.manifest.sourceNavigation?.highDrops?Math.min(.5,PLAYER.stepUp):.5;
 graph.x0=B.minX+st*.5;graph.z0=B.minZ+st*.5;
 graph.nx=Math.floor((B.maxX-B.minX)/st);graph.nz=Math.floor((B.maxZ-B.minZ)/st);
 graph.cells=new Array(graph.nx*graph.nz).fill(EMPTY_CELL);
 const top=w.nodes[4]+1,bottom=w.nodes[1]-1;
 for(let iz=0;iz<graph.nz;iz++)for(let ix=0;ix<graph.nx;ix++){
  const x=graph.x0+ix*st,z=graph.z0+iz*st;let list=EMPTY_CELL,from=top;
  for(let layer=0;layer<8&&from>bottom;layer++){
   const h=w.ray(origin.set(x,from,z),down,from-bottom,WALKABLE_RAY,rayHit);if(!h)break;
   const y=h.point.y;from=y-.2;
   if(!graph.physics.bodyFits(origin.set(x,y+.01,z),PLAYER.radius+.04,.32,PLAYER.height,false,.01))continue;
   const node={id:graph.nodes.length,x,y,z,ix,iz,nb:[],zone:-1,nativePaintable:!!(h.flags&2)&&L.data.triangleFace[h.triangle]>=0};
   for(let t=0;t<2;t++){const p=L.spawnPads[t],radius=L.spawnBarrier+.6,dx=x-p.x,dz=z-p.z;if(y>p.y-1&&Math.abs(dx)<radius&&Math.abs(dz)<radius&&Math.hypot(dx,dz)<radius)node.zone=t;}
   if(list===EMPTY_CELL)graph.cells[iz*graph.nx+ix]=list=[];
   graph.nodes.push(node);list.push(node.id);
  }
  yield 'sample';
 }
 const jumpAttachments=L.manifest.sourceNavigation?.wallJumpAttach?new Array(graph.nodes.length):null;
 const drops=L.manifest.sourceNavigation?.highDrops?new Array(graph.nodes.length):null;
 const surges=L.manifest.sourceNavigation?.wallSurge?new Array(graph.nodes.length):null;
 for(const n of graph.nodes){
  for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
   if(!dx&&!dz)continue;const ix=n.ix+dx,iz=n.iz+dz;
   if(ix<0||iz<0||ix>=graph.nx||iz>=graph.nz)continue;
   for(const id of graph.cells[iz*graph.nx+ix]){
    yield 'edges';
    const m=graph.nodes[id],dy=m.y-n.y;let type,cost;
    if(dy>=-.5&&dy<=walkRise){if(dx&&dz&&(!graph._has(n.ix+dx,n.iz,n.y)||!graph._has(n.ix,n.iz+dz,n.y)))continue;type='walk';cost=Math.hypot(dx,dz)*st;}
    else if(!(dx&&dz)&&dy>walkRise&&dy<=1.25){type='jump';cost=st+2.5;}
    // The stock 3.4-unit drop cap is an AI policy for the small blockouts.
    // Native high ledges can drop safely to verified support above fall death.
    else if(!(dx&&dz)&&dy<-.5&&m.y>PLAYER.fallDeathY){type='drop';cost=st+.8;}
    else {
     if(!(dx&&dz)){const edge=nativeClimbTransition(graph,n,m);if(edge)n.nb.push(edge);else{if(jumpAttachments&&dy>1.25)(jumpAttachments[n.id]??=[]).push(id);if(surges&&dy>1.25)(surges[n.id]??=[]).push(id);}}
     continue;
    }
    if(type==='drop'&&drops&&dy< -1.25){(drops[n.id]??=[]).push(id);continue;}
    if(type==='drop'){
     // L-shaped clearance: horizontal departure above step-up/head height at the
     // upper ledge, then vertical fall clearance above the landing node. Also
     // verify the Actor's real footRadius clears the upper lip; if the lip still
     // supports the foot ring at 1 cell, correct the landing node to 2 cells out
     // in the same cardinal direction instead of blindly dropping the route.
     if(!graph.physics.los(a.set(n.x,n.y+.45,n.z),b.set(m.x,n.y+.45,m.z))||
        !graph.physics.los(a.set(n.x,n.y+1.35,n.z),b.set(m.x,n.y+1.35,m.z))||
        !graph.physics.los(a.set(m.x,n.y+1.35,m.z),b.set(m.x,m.y+.65,m.z)))continue;
     if(typeof graph.physics.groundProbe==='function'){
      const fastLip=!!(graph.physics.createGroundHit&&w.hasWalkableInBox&&w.hasCanonicalRay?.());
      const fPad=Math.abs(PLAYER.footRadius)+1e-3;
      const hasLip=(tx,ny,tz,ld)=>{
       if(fastLip){
        if(!w.hasWalkableInBox(tx-fPad,ny-ld-1e-3,tz-fPad,tx+fPad,ny+PLAYER.stepUp+1e-3,tz+fPad,false,WALKABLE_RAY.minNormalY))return false;
        const th=w.ray(origin.set(tx-dx*PLAYER.footRadius,ny+PLAYER.stepUp,tz-dz*PLAYER.footRadius),down,PLAYER.stepUp+ld,WALKABLE_RAY,rayHit);
        if(th&&th.point.y>=ny-ld)return true;
       }
       graph.physics.groundProbe(tx,ny,tz,PLAYER.stepUp,ld,PLAYER.footRadius,dropGround,false);
       return dropGround.hit&&dropGround.y>=ny-ld;
      };
      const lipDown=Math.min(.5,(n.y-m.y)*.5);
      if(hasLip(m.x,n.y,m.z,lipDown)){
       const ix2=n.ix+dx*2,iz2=n.iz+dz*2;
       if(ix2>=0&&iz2>=0&&ix2<graph.nx&&iz2<graph.nz&&graph.physics.bodyFits(origin.set(m.x,n.y+.05,m.z),PLAYER.radius,.32,PLAYER.height,false,.01)){
        for(const id2 of graph.cells[iz2*graph.nx+ix2]){
         const m2=graph.nodes[id2];
         if(m2.y-n.y>=-.5||m2.y>m.y+.5||m2.y<=PLAYER.fallDeathY||n.nb.some(e=>e.to===id2))continue;
         if(!graph.physics.los(a.set(n.x,n.y+.45,n.z),b.set(m2.x,n.y+.45,m2.z))||
            !graph.physics.los(a.set(n.x,n.y+1.35,n.z),b.set(m2.x,n.y+1.35,m2.z))||
            !graph.physics.los(a.set(m2.x,n.y+1.35,m2.z),b.set(m2.x,m2.y+.65,m2.z)))continue;
         const lipDown2=Math.min(.5,(n.y-m2.y)*.5);
         if(hasLip(m2.x,n.y,m2.z,lipDown2))continue;
         n.nb.push({to:id2,cost:st*2+.8,type});
         break;
        }
       }
       continue;
      }
     }
    }else{
     const lift=type==='walk'?.65:1.5;
     if(!graph.physics.los(a.set(n.x,n.y+lift,n.z),b.set(m.x,m.y+lift,m.z)))continue;
    }
    n.nb.push({to:id,cost,type});
   }
  }
  yield 'edges';
 }
 // A source wall can consume a whole centre sample: the next valid upper
 // support is then two cells away. Only the opted, fully swept Surge/drop screens
 // may qualify that actual support pair; ordinary edges remain unchanged.
 if(surges||drops)for(const n of graph.nodes){for(const [dx,dz]of CARDINAL_TWO){
  const ix=n.ix+dx,iz=n.iz+dz;if(ix<0||iz<0||ix>=graph.nx||iz>=graph.nz)continue;
  for(const id of graph.cells[iz*graph.nx+ix]){const dy=graph.nodes[id].y-n.y;if(surges&&dy>1.25)(surges[n.id]??=[]).push(id);if(drops&&dy< -1.25)(drops[n.id]??=[]).push(id);}
 }yield 'departures';}
 yield* pruneNativeNavSteps(graph);
 if(drops||surges||jumpAttachments||L.manifest.sourceNavigation?.wallApproach){
  // Build ordinary/climb edges before selecting any supports. Only expensive
  // departure simulations need the directed spawn frontier; upper masts that
  // cannot be reached do not require speculative trajectories.
  const seen=graph.valid.slice(),queue=graph.validIds.slice();
  for(let i=0;i<queue.length;i++){
   const n=graph.nodes[queue[i]];
   if(L.manifest.sourceNavigation?.wallApproach){
    for(const [dx,dz]of CARDINAL_TWO){const ix=n.ix+dx,iz=n.iz+dz;if(ix<0||iz<0||ix>=graph.nx||iz>=graph.nz)continue;for(const id of graph.cells[iz*graph.nx+ix]){yield 'transitions';const edge=nativeApproachJumpTransition(graph,n,graph.nodes[id]);if(edge&&!n.nb.some(e=>e.to===edge.to))n.nb.push(edge);}}
    if(n.nativePaintable)for(const direction of CARDINAL_DIRECTIONS){yield 'transitions';const edge=nativeWallApproachTransition(graph,n,direction);if(edge&&!n.nb.some(e=>e.to===edge.to))n.nb.push(edge);}
   }
   for(const id of jumpAttachments?.[n.id]||EMPTY_CELL){yield 'transitions';const edge=nativeJumpAttachTransition(graph,n,graph.nodes[id]);if(edge&&!n.nb.some(e=>e.to===edge.to))n.nb.push(edge);}
   for(const id of surges?.[n.id]||EMPTY_CELL){yield 'transitions';const edge=nativeSurgeTransition(graph,n,graph.nodes[id]);if(edge&&!n.nb.some(e=>e.to===edge.to))n.nb.push(edge);}
   for(const id of drops?.[n.id]||EMPTY_CELL){yield 'transitions';const edge=nativeDropTransition(graph,n,graph.nodes[id]);if(edge&&!n.nb.some(e=>e.to===edge.to))n.nb.push(edge);}
   for(const edge of n.nb)if(!seen[edge.to]){seen[edge.to]=1;queue.push(edge.to);}
   yield 'transitions';
  }
  yield* pruneNativeNavSteps(graph);
 }
}

function yieldNativeNav(signal){
 return new Promise((resolve,reject)=>{
  let frame,settled=false;
  const finish=(error)=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);if(error){if(frame!==undefined)cancelAnimationFrame(frame);reject(error);}else resolve();};
  const abort=()=>finish(new DOMException('Aborted','AbortError'));
  if(signal?.aborted){abort();return;}
  signal?.addEventListener('abort',abort,{once:true});
  frame=requestAnimationFrame(()=>finish());
 });
}
/** Detached, cancellable main-thread fallback: no worker copies of source arrays. */
export async function buildNativeNavAsync(graph,{signal,current=()=>true,budgetMilliseconds=4,
 now=()=>performance.now(),yieldTask=()=>yieldNativeNav(signal)}={}){
 const check=()=>{if(signal?.aborted||!current())throw new DOMException('Aborted','AbortError');};
 const budget=Number.isFinite(budgetMilliseconds)&&budgetMilliseconds>0?budgetMilliseconds:4;
 const started=now(),steps=buildNativeNavSteps(graph);
 let sliceStart=started,maxSliceMilliseconds=0,yieldCount=0,cheapChecks=0;
 check();
 try{
  for(let next=steps.next();;next=steps.next()){
   // Only cheap graph bookkeeping may share a clock read. Geometry sampling,
   // edges, spawn qualification and simulated transitions retain each check.
   // Cancellation/generation is still observed within every cheap step.
   if(!next.done&&budget>=1&&(next.value==='prune'||next.value==='departures')&&++cheapChecks<8){check();continue;}
   cheapChecks=0;
   const elapsed=now()-sliceStart;
   if(next.done){maxSliceMilliseconds=Math.max(maxSliceMilliseconds,elapsed);break;}
   if(elapsed>=budget){
    maxSliceMilliseconds=Math.max(maxSliceMilliseconds,elapsed);yieldCount++;
    check();await yieldTask();check();sliceStart=now();
   }
  }
  check();
  graph.nativeBuildMetrics={maxSliceMilliseconds,yieldCount,elapsedMilliseconds:now()-started};
  return graph;
 }finally{steps.return();}
}
