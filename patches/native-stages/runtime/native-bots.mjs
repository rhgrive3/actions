/** Forecasts intentionally qualify the zero-AP canonical Shooter only. Other
 * loadouts retain their existing source routes until independently measured. */
export function nativeApproachEdgeAllowed(actor,edge){
 if(edge.climb?.kind!=='approach'&&edge.climb?.kind!=='gap-jump')return true;
 if(actor?.weaponId!=='shooter')return false;
 const points=actor.s3?.abilityPoints;if(!points)return true;
 for(const key in points)if(Object.hasOwn(points,key)&&points[key]!==0)return false;
 return true;
}

// Only the offline Worker receives a private, fully built navigation graph.
// Keep the original edge order: the paint AI samples the resulting IDs by
// index. A path can pass through nodes outside the 34 m goal radius.
export function prepareWorkerPaintGoals(nav){
 const nodes=nav.nodes,count=nodes.length;
 let size=0;
 for(let i=0;i<count;i++)size+=nodes[i].nb.length;
 // Bound the additional per-match storage. Unusual graphs use the ordinary walk.
 // Per node: x/z doubles, zone byte, offset and queue slot. One extra offset.
 if(25*count+4*(size+1)>2*1024*1024)return;
 const offsets=new Uint32Array(count+1),edges=new Int32Array(size);
 const pos=new Float64Array(2*count),zones=new Int8Array(count);
 let at=0;
 for(let i=0;i<count;i++){
  const n=nodes[i];
  if(n.id!==i||!(n.zone===0||n.zone===1||n.zone===-1))return;
  pos[i*2]=n.x;pos[i*2+1]=n.z;
  zones[i]=n.zone<0&&!n.nativePaintable?-2:n.zone;
  offsets[i]=at;
  for(let j=0;j<n.nb.length;j++){
   const edge=n.nb[j];
   // Restricted destinations are complemented, including node zero.
   edges[at++]=nativeApproachEdgeAllowed(null,edge)?edge.to:~edge.to;
  }
 }
 offsets[count]=at;
 nav._nativePaintGoalWork={seen:new Uint32Array(count),stamp:0,
  packed:{nodes,offsets,edges,pos,zones,queue:new Uint32Array(count)}};
}

const GOAL_RADIUS=34,GOAL_RADIUS_SQ=GOAL_RADIUS*GOAL_RADIUS;
function workerPaintGoals(packed,valid,start,enemyZone,approachAllowed,px,pz,seen,stamp,ids){
 const {queue,offsets,edges,pos,zones}=packed;
 queue[0]=start;
 let end=1;
 for(let i=0;i<end;i++){
  const id=queue[i];
  if(zones[id]===-1){
   const dx=pos[id*2]-px,dz=pos[id*2+1]-pz;
   const d2=dx*dx+dz*dz;
   // Defer to the original hypot within rounding distance of the circle.
   if(d2<GOAL_RADIUS_SQ-1e-9||(d2<=GOAL_RADIUS_SQ+1e-9&&Math.hypot(dx,dz)<=GOAL_RADIUS))ids.push(id);
  }
  for(let j=offsets[id],stop=offsets[id+1];j<stop;j++){
   let next=edges[j];
   if(next<0){if(!approachAllowed)continue;next=~next;}
   if(seen[next]===stamp||!valid[next]||zones[next]===enemyZone)continue;
   seen[next]=stamp;
   queue[end++]=next;
  }
 }
}

/** Restrict the existing paint-goal policy to directed reachable source nodes.
 * The original global undirected set can pick unreachable heights every frame. */
export function nativePaintGoalIds(brain,G){
 const nav=G.nav,a=brain.a,start=nav.nearest(a.pos,1.2);
 if(start<0)return [];
 const wallApproach=!!G.level?.manifest?.sourceNavigation?.wallApproach;
 const approachAllowed=!wallApproach||nativeApproachEdgeAllowed(a,{climb:{kind:'approach'}});
 const cached=brain._nativeGoalIds;
 if(cached?.nav===nav&&cached.start===start&&cached.team===a.team&&cached.wallApproach===wallApproach&&cached.approachAllowed===approachAllowed)return cached.ids;
 const nodes=nav.nodes,valid=nav.valid,enemyZone=1-a.team,px=a.pos.x,pz=a.pos.z;
 let work=nav._nativePaintGoalWork;
 if(!work||work.seen.length!==nodes.length||(work.packed&&work.packed.nodes!==nodes))work=nav._nativePaintGoalWork={seen:new Uint32Array(nodes.length),queue:[],stamp:0};
 const {seen,queue,packed}=work,ids=[];
 let stamp=work.stamp=(work.stamp+1)>>>0;if(!stamp){seen.fill(0);stamp=work.stamp=1;}seen[start]=stamp;
 if(packed)workerPaintGoals(packed,valid,start,enemyZone,approachAllowed,px,pz,seen,stamp,ids);
 else {
  queue.length=0;queue.push(start);
  for(let i=0;i<queue.length;i++){
   const n=nodes[queue[i]];
   if(n.zone<0&&n.nativePaintable){
    const dx=n.x-px,dz=n.z-pz;
    // Keep the original circular test at its boundary. Most reachable nodes
    // on a large source stage lie outside even this enclosing square.
    if(!(dx< -GOAL_RADIUS||dx>GOAL_RADIUS||dz< -GOAL_RADIUS||dz>GOAL_RADIUS)&&Math.hypot(dx,dz)<=GOAL_RADIUS)ids.push(n.id);
   }
   const nb=n.nb;
   for(let j=0;j<nb.length;j++){if(wallApproach&&!nativeApproachEdgeAllowed(a,nb[j]))continue;const nextId=nb[j].to;if(seen[nextId]===stamp||!valid[nextId])continue;const next=nodes[nextId];if(next.zone===enemyZone)continue;seen[nextId]=stamp;queue.push(nextId);}
  }
  queue.length=0;
 }
 brain._nativeGoalIds={nav,start,team:a.team,wallApproach,approachAllowed,ids};return ids;
}
