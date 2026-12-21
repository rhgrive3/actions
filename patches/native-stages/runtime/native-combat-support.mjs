import {PLAYER} from '../../../src/config.js';
import {GroundHit} from '../../../src/game/physics.js';

// The installed Trizooka controller consumes the same horizontal move intent
// and resolves real ground support. Flying/kinematic specials keep ownership.
const groundedMoveIntent=a=>!a.specialActive||a.specialActive.id==='trizooka'&&a.specialActive.phase==='charge'&&a.s3Trizooka?.active===true&&a.form==='kid';

const COARSE_STEP=0.48,SLOPE_REFINE_NY=0.78,DROP_REFINE_NY=0.82,HEIGHT_REFINE_DY=0.30;
const isSafeHit=(L,hit)=>!!(hit.hit&&hit.block>=0&&L.blocks[hit.block]?.solid&&Number.isFinite(hit.y));

/** A lower display hull is not a supported combat walk from an upper deck.
 * Probe successive real foot placements with the installed step dimensions,
 * stepping coarsely (0.48 m = 2*footRadius) on flat decks and refining to
 * footRadius on steep slopes or large height deltas so continuous ramps stay
 * legal and unqualified cliff drops do not. */
export function nativeCombatWet(brain,G,x,z,y){
 const a=brain.a;
 if(!G.level?.native||G.physics?.level!==G.level||!a?.alive||!a.grounded||(brain.mode!=='fight'&&brain.mode!=='retreat')||a.climbing||!groundedMoveIntent(a)||a.superJumpState||a.s3?.squidSpawn)return null;
 const distance=Math.hypot(x-a.pos.x,z-a.pos.z);
 if(!Number.isFinite(distance)||!Number.isFinite(y))return true;
 const hit=brain._nativeCombatGround||(brain._nativeCombatGround=new GroundHit());
 const squid=a.form==='squid',up=squid?PLAYER.squidStepUp:PLAYER.stepUp,down=PLAYER.stepDown,foot=PLAYER.footRadius;
 const ax=a.pos.x,az=a.pos.z,dx=x-ax,dz=z-az;
 // Edge steering calls this repeatedly for the same actor position and form,
 // first at 0.45 m and then at lookahead along the same ray. Reuse both the
 // starting foot ring and the last safe endpoint along the same direction
 // strictly inside one synchronous _edgeGuard call (never across ticks).
 const cache=brain._nativeCombatEdgeProbe;
 const sameScope=!!(cache?.active&&cache.ready&&cache.actor===a&&
  cache.level===G.level&&cache.physics===G.physics&&
  cache.x===ax&&cache.y===y&&cache.z===az&&cache.squid===squid);
 let h0=y,ny0=1;
 if(sameScope){
  if(!cache.safe)return true;
  h0=cache.height;ny0=cache.ny??1;
 }else{
  G.physics.groundProbe(ax,y,az,up,down,foot,hit,squid);
  const safe=isSafeHit(G.level,hit),ny=hit.normal?.y??0;
  if(cache?.active){
   cache.actor=a;cache.level=G.level;cache.physics=G.physics;
   cache.x=ax;cache.y=y;cache.z=az;cache.squid=squid;
   cache.height=hit.y;cache.ny=ny;cache.safe=safe;cache.ready=true;
   cache.lastDist=0;
  }
  if(!safe)return true;
  h0=hit.y;ny0=ny;
 }
 let startT=0,prevH=h0,prevNy=ny0;
 if(sameScope&&distance>cache.lastDist&&cache.lastDist>0.01){
  const ux=dx/distance,uz=dz/distance;
  if(Math.abs(ux*cache.lastUz-uz*cache.lastUx)<0.03&&ux*cache.lastUx+uz*cache.lastUz>0.99){
   startT=cache.lastDist/distance;prevH=cache.lastH;prevNy=cache.lastNy;
  }
 }
 const remDist=distance*(1-startT);
 const count=Math.max(1,Math.ceil(remDist/COARSE_STEP));
 let prevT=startT;
 for(let i=1;i<=count;i++){
  const t=startT+(1-startT)*(i/count),segLen=distance*(t-prevT);
  G.physics.groundProbe(ax+dx*t,prevH,az+dz*t,up,down,foot,hit,squid);
  const safe=isSafeHit(G.level,hit),hy=hit.y,ny=hit.normal?.y??0;
  if(!safe){
   if(segLen>foot+0.01&&prevNy<DROP_REFINE_NY){
    const subCount=Math.max(2,Math.ceil(segLen/foot));
    let subH=prevH;
    for(let j=1;j<subCount;j++){
     const st=prevT+(t-prevT)*(j/subCount);
     G.physics.groundProbe(ax+dx*st,subH,az+dz*st,up,down,foot,hit,squid);
     if(!isSafeHit(G.level,hit))return true;
     subH=hit.y;
    }
    G.physics.groundProbe(ax+dx*t,subH,az+dz*t,up,down,foot,hit,squid);
    if(!isSafeHit(G.level,hit))return true;
    prevH=hit.y;prevNy=hit.normal?.y??0;prevT=t;
    continue;
   }
   return true;
  }
  if(segLen>foot+0.01&&(Math.abs(hy-prevH)>HEIGHT_REFINE_DY||ny<SLOPE_REFINE_NY||prevNy<SLOPE_REFINE_NY)){
   const subCount=Math.max(2,Math.ceil(segLen/foot));
   let subH=prevH;
   for(let j=1;j<subCount;j++){
    const st=prevT+(t-prevT)*(j/subCount);
    G.physics.groundProbe(ax+dx*st,subH,az+dz*st,up,down,foot,hit,squid);
    if(!isSafeHit(G.level,hit))return true;
    subH=hit.y;
   }
  }
  prevH=hy;prevNy=ny;prevT=t;
 }
 if(cache?.active&&distance>0.01){
  cache.lastUx=dx/distance;cache.lastUz=dz/distance;
  cache.lastDist=distance;cache.lastH=prevH;cache.lastNy=prevNy;
 }
 return false;
}

/** A* deliberately excludes the opposing spawn zone. Seeing an opponent
 * there must not replace an already qualified source route with a null path.
 * Replan to the same existing goal; do not create nodes or enter that zone. */
export function nativeCombatPathGoal(brain,G,target,id){
 // A remembered position is never the live actor's spawn goal. Don't even
 // dereference the unseen opponent while planning this route.
 if(target && target===brain.lastSeenPos)return id;
 const N=G.nav,a=brain.a,route=brain._nativeCombatPath;
 if(!G.level?.native||G.physics?.level!==G.level||N?.level!==G.level||N.physics!==G.physics||!a?.alive||!a.grounded||a.climbing||!groundedMoveIntent(a)||a.superJumpState||a.s3?.squidSpawn||brain.mode!=='fight'||!brain.target?.alive||brain.target.team!==1-a.team||target!==brain.target.pos||N.nodes[id]?.zone!==1-a.team)return id;
 if(route?.nav!==N||route.level!==G.level||route.physics!==G.physics||route.path!==brain.path||route.goal!==brain.goal||brain.path?.at(-1)!==route.goal)return id;
 const goal=N.nodes[route.goal];
 return goal&&N.valid[goal.id]&&goal.zone!==1-a.team?goal.id:id;
}
