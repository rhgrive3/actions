// BVH and segment/triangle distance adapted from the user-supplied R6 handoff.
import * as THREE from 'three';
import {sphereTriangleEntry} from './sphere-triangle-entry.mjs';
const clamp=(x,a,b)=>x<=a?+a:x>=b?+b:x;
const V=()=>new THREE.Vector3();
const _groundOrigin=V(),_groundDown=new THREE.Vector3(0,-1,0);
const PROFILER_ORIG=Symbol.for('inkwave.profilerWrappedOriginal');

// Each unit square also covers half a unit on all sides so a whole footprint
// fits in one lookup. Store only BVH leaf indices, in reverse visit order.
// The ordinary leaf slabs are still tested against the live query bounds.
function buildLeafGrid(nodes){
 // Limit storage to 2 MiB of 16-bit indices plus 512 KiB of offsets.
 // For small worlds or larger bounds, use the tree directly.
 if(!ArrayBuffer.isView(nodes)||nodes.BYTES_PER_ELEMENT!==4||nodes.length%8||nodes.length<512*8||nodes.length>65536*8)return;
 const x0=Math.floor(nodes[0]-.5),z0=Math.floor(nodes[2]-.5);
 const width=Math.floor(nodes[3]+.5)-x0+1,height=Math.floor(nodes[5]+.5)-z0+1;
 const count=width*height;
 if(!(width>0&&height>0&&count<=131072&&Math.abs(x0)<1e6&&Math.abs(z0)<1e6))return;
 const offsets=new Uint32Array(count+1),stack=[0];
 let total=0,leaves,visited=0;
 // Count first, then fill backward. Right children are visited first, just
 // as in ray(). Skip indexing irregular trees and very broad stage geometry.
 for(let pass=0;pass<2;pass++){
  let top=1;stack[0]=0;
  while(top){
   const index=stack[--top],i=index*8;
   if(!pass){
    if(++visited>nodes.length/8||nodes[i+6] !== (nodes[i+6]|0))return;
    for(let axis=0;axis<3;axis++)if(!(nodes[i+axis]<=nodes[i+axis+3])||!Number.isFinite(nodes[i+axis]+nodes[i+axis+3]))return;
   }
   if(nodes[i+6]>=0){
    for(let k=6;k<=7;k++){
     const child=nodes[i+k],j=child*8;
     if(!pass){
      if(!Number.isInteger(child)||child<=index||j>=nodes.length)return;
      for(let axis=0;axis<3;axis++)if(nodes[j+axis]<nodes[i+axis]||nodes[j+axis+3]>nodes[i+axis+3])return;
     }
     stack[top++]=child;
    }
    continue;
   }
   const left=Math.floor(nodes[i]-.5)-x0,right=Math.floor(nodes[i+3]+.5)-x0;
   const near=Math.floor(nodes[i+2]-.5)-z0,far=Math.floor(nodes[i+5]+.5)-z0;
   if(!pass){
    total+=(right-left+1)*(far-near+1);
    if(total>1048576)return;
   }
   for(let z=near;z<=far;z++){
    const row=z*width;
    for(let j=row+left;j<=row+right;j++){
     if(pass)leaves[--offsets[j]]=index;
     else offsets[j]++;
    }
   }
  }
  if(!pass){
   for(let i=1;i<=count;i++)offsets[i]+=offsets[i-1];
   leaves=new Uint16Array(total);
  }
 }
 return {nodes,offsets,leaves,width,height,x0,z0};
}

// Restrict the fast path to extents under one unit, with room for
// endpoint rounding and the sweep's extra 1e-6 padding. A point at the
// centre of a query can be on either edge of its unit square.
function gridStack(grid,nodes,stack,x0,z0,x1,z1,mask=0){
 if(!grid||grid.nodes!==nodes||!(Math.abs(x1-x0)<.9999&&Math.abs(z1-z0)<.9999))return mask?2:1;
 const x=(x0+x1)*.5,z=(z0+z1)*.5;
 const i=Math.floor(x)-grid.x0,j=Math.floor(z)-grid.z0;
 if(!(i>=0&&j>=0&&i<grid.width&&j<grid.height))return mask?2:1;
 const cell=i+j*grid.width,from=grid.offsets[cell],to=grid.offsets[cell+1];
 if(to-from>128)return mask?2:1;
 if(mask){
  let top=0;
  for(let s=from;s<to;s++){stack[top++]=grid.leaves[s];stack[top++]=mask;}
  return top;
 }
 for(let s=from;s<to;s++)stack[s-from]=grid.leaves[s];
 return to-from;
}

function rayStack(grid,nodes,stack,origin,dir,far){
 if(!grid||!Number.isFinite(far)||far<0||!Number.isFinite(dir.x)||!Number.isFinite(dir.z))return 1;
 const x=origin.x,z=origin.z;
 return gridStack(grid,nodes,stack,x,z,x+dir.x*far,z+dir.z*far);
}

/** Read-only source-triangle BVH. The render model is never substituted with boxes. */
export class TriangleWorld {
 constructor(data) {
  // Collision owns its BVH inputs, never display-only upload buffers.
  // Keep other metadata extensions compatible without retaining render aliases.
  // Copy without them: `delete this.x` would turn this object into a slow
  // dictionary and every property read in the queries below would pay for it.
  for(const key of Object.keys(data))if(key!=='vertices'&&key!=='indices')this[key]=data[key];
  this.triangleCount=this.triangles.length/9;
  this._box=new THREE.Box3();this._ta=V();this._tb=V();this._tc=V();this._triangle=new THREE.Triangle();
  this._u=V();this._v=V();this._w=V();this._p=V();this._q=V();this._cp=V();this._sp=V();this._bestp=V();this._bests=V();this._d=V();this._s0=V();this._s1=V();this._center=V();this._normal=V();
  this.queryCount=0;this.triangleTests=0;
  // One stack per active nesting level. Indexed writes preserve its numeric
  // backing capacity; pop()/length=0 may discard it. Each query owns a local
  // cursor, and finally releases the nesting slot even when a callback throws.
  this._queryStacks=[];this._queryDepth=0;
  const grid=buildLeafGrid(this.nodes);if(grid)this._leafGrid=grid;
 }
 _acquireStack(){const depth=this._queryDepth++,stack=this._queryStacks[depth]||(this._queryStacks[depth]=[]);stack[0]=0;return stack;}
 _releaseStack(_stack){this._queryDepth--;}
 // anyHit is reserved for Boolean ground support; ordinary callers retain exact nearest-hit data.
 // Optional out owns point/normal Vector3s distinct from the ray inputs. Misses
 // leave it untouched; callers omitting it still receive independently owned hits.
 ray(origin,dir,far=1000,{ignoreGrates=false,minNormalY=-2,anyHit=false,minHitY=-Infinity}={},out=null) {
  if(!this.nodes||this.nodes.length<8||!Number.isFinite(origin.x+origin.y+origin.z+dir.x+dir.y+dir.z))return null;
  const nodes=this.nodes,stack=this._acquireStack(),verts=this.triangles,norm=this.normals;let best=far,id=-1,bu=0,bv=0;
  try {
  // Ground/edge probes use this exact direction. Keep native division and
  // traversal order; no reciprocal approximation or cross-query cache.
  const verticalDown=dir.x===0&&dir.z===0&&dir.y===-1;
  this.queryCount++;let top=rayStack(this._leafGrid,nodes,stack,origin,dir,far);
  while(top){
   const ni=stack[--top]*8;let low=0,high=best,miss=false;
   if(verticalDown){
    if(origin.x<nodes[ni]||origin.x>nodes[ni+3]||origin.z<nodes[ni+2]||origin.z>nodes[ni+5])miss=true;
    else {const a=(nodes[ni+1]-origin.y)/dir.y,b=(nodes[ni+4]-origin.y)/dir.y;
     // Ordered downward endpoints: [b,a] overlaps [0,best] unless one
     // interval is wholly outside. Preserve NaN/unordered/coercion fallback.
     if(a>=b&&typeof best==='number')miss=best===best&&(a<0||best<0||b>best);
     else {low=Math.max(low,Math.min(a,b));high=Math.min(high,Math.max(a,b));if(high<low)miss=true;}
    }
   }else{
   // Fixed axes retain the scalar read/calculation order, including early
   // rejection and the unordered/coercion fallback, without per-node axis dispatch.
   // Keep (ni+3)+axis left-associated even for synthetic huge stack indices.
   {
    const o=origin.x,d=dir.x;
    if(d>-1e-12&&d<1e-12){if(o<nodes[ni]||o>nodes[ni+3])miss=true;}
    else{
     const a=(nodes[ni]-o)/d,b=(nodes[ni+3]-o)/d;
     if(a<=b&&typeof high==='number'&&high===high){if(a>low)low=a;if(b<high)high=b;if(high<low)miss=true;}
     else if(b<=a&&typeof high==='number'&&high===high){if(b>low)low=b;if(a<high)high=a;if(high<low)miss=true;}
     else{low=Math.max(low,Math.min(a,b));high=Math.min(high,Math.max(a,b));if(high<low)miss=true;}
    }
   }
   if(!miss){
    const o=origin.y,d=dir.y;
    if(d>-1e-12&&d<1e-12){if(o<nodes[ni+1]||o>nodes[(ni+3)+1])miss=true;}
    else{
     const a=(nodes[ni+1]-o)/d,b=(nodes[(ni+3)+1]-o)/d;
     if(a<=b&&typeof high==='number'&&high===high){if(a>low)low=a;if(b<high)high=b;if(high<low)miss=true;}
     else if(b<=a&&typeof high==='number'&&high===high){if(b>low)low=b;if(a<high)high=a;if(high<low)miss=true;}
     else{low=Math.max(low,Math.min(a,b));high=Math.min(high,Math.max(a,b));if(high<low)miss=true;}
    }
   }
   if(!miss){
    const o=origin.z,d=dir.z;
    if(d>-1e-12&&d<1e-12){if(o<nodes[ni+2]||o>nodes[(ni+3)+2])miss=true;}
    else{
     const a=(nodes[ni+2]-o)/d,b=(nodes[(ni+3)+2]-o)/d;
     if(a<=b&&typeof high==='number'&&high===high){if(a>low)low=a;if(b<high)high=b;if(high<low)miss=true;}
     else if(b<=a&&typeof high==='number'&&high===high){if(b>low)low=b;if(a<high)high=a;if(high<low)miss=true;}
     else{low=Math.max(low,Math.min(a,b));high=Math.min(high,Math.max(a,b));if(high<low)miss=true;}
    }
   }
   }
   if(miss)continue;
   const left=nodes[ni+6]|0,right=nodes[ni+7]|0;
   if(left>=0){stack[top++]=left;stack[top++]=right;continue;}
   const start=-left-1;
   for(let q=start;q<start+right;q++){
    const t=this.order[q];if(!(this.flags[t]&1)||(ignoreGrates&&(this.flags[t]&4))||norm[t*3+1]<minNormalY)continue;
    const n=t*9,ax=verts[n],ay=verts[n+1],az=verts[n+2],ex=verts[n+3]-ax,ey=verts[n+4]-ay,ez=verts[n+5]-az,fx=verts[n+6]-ax,fy=verts[n+7]-ay,fz=verts[n+8]-az;
    const hx=dir.y*fz-dir.z*fy,hy=dir.z*fx-dir.x*fz,hz=dir.x*fy-dir.y*fx,det=ex*hx+ey*hy+ez*hz;
    this.triangleTests++;if(det>-1e-10&&det<1e-10)continue;
    const inv=1/det,sx=origin.x-ax,sy=origin.y-ay,sz=origin.z-az,u=(sx*hx+sy*hy+sz*hz)*inv;
    if(u<-.000001||u>1.000001)continue;
    const qx=sy*ez-sz*ey,qy=sz*ex-sx*ez,qz=sx*ey-sy*ex,v=(dir.x*qx+dir.y*qy+dir.z*qz)*inv;
    if(v<-.000001||u+v>1.000001)continue;
    const distance=(fx*qx+fy*qy+fz*qz)*inv;
    if(distance<.00001||distance>best||distance===best&&id>=0&&t>id)continue;if(anyHit){if(!(origin.y+dir.y*distance<minHitY))return true;continue;}best=distance;id=t;bu=u;bv=v;
   }
  }
  if(id<0)return null;
  const normal=(out?out.normal:new THREE.Vector3()).fromArray(norm,id*3);if(normal.dot(dir)>0)normal.negate();
  const point=out?out.point.copy(origin).addScaledVector(dir,best):origin.clone().addScaledVector(dir,best);
  if(!out)return {triangle:id,distance:best,point,normal,u:bu,v:bv,flags:this.flags[id],object:this.objectIds[id]};
  out.triangle=id;out.distance=best;out.u=bu;out.v=bv;out.flags=this.flags[id];out.object=this.objectIds[id];return out;
  } finally {this._releaseStack(stack);}
 }
 // Ordered, masked BVH traversal for the nine parallel footprint samples.
 // Each sample keeps ray()'s exact triangle equations and tie winner. Sharing
 // the traversal and triangle setup does not combine or approximate contacts.
 hasCanonicalRay(){return (this.ray?.[PROFILER_ORIG]||this.ray)===CANONICAL_RAY;}
 rayDownBatch(origins,far,options,outputs){
  const count=origins.length,{ignoreGrates=false,minNormalY=-2}=options||{};
  if(!this.nodes||this.nodes.length<8){for(let i=0;i<count;i++)outputs[i].hit=false;return outputs;}
  if(count>30||!(far>0)||!Number.isFinite(far)||options?.anyHit||!this.hasCanonicalRay()){
   for(let i=0;i<count;i++)outputs[i].hit=!!this.ray(origins[i],_groundDown,far,options,outputs[i]);
   return outputs;
  }
  const state=this._downBatch||(this._downBatch={dist:new Float64Array(30),ids:new Int32Array(30),u:new Float64Array(30),v:new Float64Array(30)});
  const {dist,ids,u,v}=state,nodes=this.nodes,verts=this.triangles,norm=this.normals,dir=_groundDown;
  let mask=0;
  for(let i=0;i<count;i++){
   outputs[i].hit=false;dist[i]=far;ids[i]=-1;
   const o=origins[i];if(Number.isFinite(o.x+o.y+o.z+dir.x+dir.y+dir.z)){mask|=1<<i;this.queryCount++;}
  }
  if(!mask)return outputs;
  const stack=this._acquireStack();stack[1]=mask;let top=2;
  try {
   const grid=this._leafGrid;
   if(grid&&grid.nodes===nodes){
    let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity;
    for(let i=0;i<count;i++){
     const o=origins[i];x0=Math.min(x0,o.x);x1=Math.max(x1,o.x);z0=Math.min(z0,o.z);z1=Math.max(z1,o.z);
    }
    top=gridStack(grid,nodes,stack,x0,z0,x1,z1,mask);
   }
   while(top){
    const pending=stack[--top],ni=stack[--top]*8;let active=0;
    // A small child node usually intersects only one or two footprint rays.
    // Visit its set bits in the same ascending sample order instead of
    // scanning every sample at every node (and again at every triangle).
    for(let remaining=pending;remaining;remaining&=remaining-1){
     const i=31-Math.clz32(remaining&-remaining),o=origins[i];
     if(o.x<nodes[ni]||o.x>nodes[ni+3]||o.z<nodes[ni+2]||o.z>nodes[ni+5])continue;
     const a=(nodes[ni+1]-o.y)/dir.y,b=(nodes[ni+4]-o.y)/dir.y;
     if(a>=b){if(a<0||b>dist[i])continue;}
     else if(Math.min(dist[i],Math.max(a,b))<Math.max(0,Math.min(a,b)))continue;
     active|=1<<i;
    }
    if(!active)continue;
    const left=nodes[ni+6]|0,right=nodes[ni+7]|0;
    if(left>=0){stack[top++]=left;stack[top++]=active;stack[top++]=right;stack[top++]=active;continue;}
    const start=-left-1;
    for(let q=start;q<start+right;q++){
     const t=this.order[q];if(!(this.flags[t]&1)||(ignoreGrates&&(this.flags[t]&4))||norm[t*3+1]<minNormalY)continue;
     const n=t*9,ax=verts[n],ay=verts[n+1],az=verts[n+2],ex=verts[n+3]-ax,ey=verts[n+4]-ay,ez=verts[n+5]-az,fx=verts[n+6]-ax,fy=verts[n+7]-ay,fz=verts[n+8]-az;
     const hx=dir.y*fz-dir.z*fy,hy=dir.z*fx-dir.x*fz,hz=dir.x*fy-dir.y*fx,det=ex*hx+ey*hy+ez*hz,parallel=Math.abs(det)<1e-10,inv=1/det;
     for(let remaining=active;remaining;remaining&=remaining-1){
      const i=31-Math.clz32(remaining&-remaining);this.triangleTests++;if(parallel)continue;
      const o=origins[i],sx=o.x-ax,sy=o.y-ay,sz=o.z-az,tu=(sx*hx+sy*hy+sz*hz)*inv;
      if(tu<-.000001||tu>1.000001)continue;
      const qx=sy*ez-sz*ey,qy=sz*ex-sx*ez,qz=sx*ey-sy*ex,tv=(dir.x*qx+dir.y*qy+dir.z*qz)*inv;
      if(tv<-.000001||tu+tv>1.000001)continue;
      const distance=(fx*qx+fy*qy+fz*qz)*inv;
      if(distance<.00001||distance>dist[i]||distance===dist[i]&&ids[i]>=0&&t>ids[i])continue;
      dist[i]=distance;ids[i]=t;u[i]=tu;v[i]=tv;
     }
    }
   }
   for(let i=0;i<count;i++){
    const t=ids[i];if(t<0)continue;const out=outputs[i];
    out.hit=true;out.triangle=t;out.distance=dist[i];out.u=u[i];out.v=v[i];out.flags=this.flags[t];out.object=this.objectIds[t];
    out.normal.fromArray(norm,t*3);if(out.normal.dot(dir)>0)out.normal.negate();
    out.point.copy(origins[i]).addScaledVector(dir,dist[i]);
   }
   return outputs;
  }finally{this._releaseStack(stack);}
 }
 // Only the built-in traversal over the source ID column guarantees uint32
 // callback arguments. Custom worlds may supply their own numeric IDs.
 hasUint32BoxIds(){return this.queryBox===CANONICAL_QUERY_BOX&&this.order instanceof Uint32Array;}
 // Opt-in early termination leaves existing callback return semantics intact.
 queryBox(min,max,fn,stopOnFalse=false){
  if(!this.nodes||this.nodes.length<8)return;
  const a=this.nodes,stack=this._acquireStack();let top=1;
  try {
  if(this._leafGrid)top=gridStack(this._leafGrid,a,stack,min.x,min.z,max.x,max.z);
  while(top){const n=stack[--top]*8;if(a[n]>max.x||a[n+1]>max.y||a[n+2]>max.z||a[n+3]<min.x||a[n+4]<min.y||a[n+5]<min.z)continue;
   const left=a[n+6]|0,right=a[n+7]|0;if(left>=0){stack[top++]=left;stack[top++]=right;continue;}const start=-left-1;for(let k=start;k<start+right;k++)if(fn(this.order[k])===false&&stopOnFalse)return;
  }
  } finally {this._releaseStack(stack);}
 }
 // A scalar, conservative precheck only; queryBox's public candidate order is unchanged.
 triangleOverlapsBounds(id,x0,y0,z0,x1,y1,z1){
  if(!Number.isFinite(x0+y0+z0+x1+y1+z1))return true;
  const a=this.triangles,i=id*9;
  const ax=a[i],bx=a[i+3],cx=a[i+6];
  if((ax>x1&&bx>x1&&cx>x1)||(ax<x0&&bx<x0&&cx<x0))return false;
  const ay=a[i+1],by=a[i+4],cy=a[i+7];
  if((ay>y1&&by>y1&&cy>y1)||(ay<y0&&by<y0&&cy<y0))return false;
  const az=a[i+2],bz=a[i+5],cz=a[i+8];
  return !((az>z1&&bz>z1&&cz>z1)||(az<z0&&bz<z0&&cz<z0));
 }
 // Conservative existence check for walkable support within an AABB. Source
 // ray queries treat triangles as double-sided, so test |normal.y|.
 hasWalkableInBox(x0,y0,z0,x1,y1,z1,ignoreGrates=false,minNormalY=.68){
  if(this.nodes.length<8)return false;
  if(!Number.isFinite(x0+y0+z0+x1+y1+z1))return true;
  const a=this.nodes,norm=this.normals,flags=this.flags,order=this.order,stack=this._acquireStack();let top=1;
  try{
   top=gridStack(this._leafGrid,a,stack,x0,z0,x1,z1);
   while(top){
    const n=stack[--top]*8;
    if(a[n]>x1||a[n+1]>y1||a[n+2]>z1||a[n+3]<x0||a[n+4]<y0||a[n+5]<z0)continue;
    const left=a[n+6]|0,right=a[n+7]|0;
    if(left>=0){stack[top++]=left;stack[top++]=right;continue;}
    const start=-left-1;
    for(let k=start;k<start+right;k++){
     const id=order[k];
     if(!(flags[id]&1)||(ignoreGrates&&(flags[id]&4))||Math.abs(norm[id*3+1])<minNormalY)continue;
     if(this.triangleOverlapsBounds(id,x0,y0,z0,x1,y1,z1))return true;
    }
   }
   return false;
  }finally{this._releaseStack(stack);}
 }
 /** Continuous sphere contact with unchanged source faces, edges and vertices.
  * Each feature yields a linear/quadratic earliest entry, including a linearly
  * changing radius. The BVH and contact/material selection stay authoritative.
  * Optional out owns point/normal vectors distinct from the inputs. Misses
  * leave it untouched; omitted out still returns an independently owned hit. */
 sweepSphere(from,to,radius,{ignoreGrates=false,endRadius=radius}={},out=null){
  if(!(radius>=0)||!(endRadius>=0)||!Number.isFinite(radius+endRadius)||!Number.isFinite(from.x+from.y+from.z+to.x+to.y+to.z)||this.nodes.length<8)return null;
  const scratch=this._sphereSweep||(this._sphereSweep={box:new THREE.Box3(),delta:V(),probe:V(),normal:V()}),{delta,probe,normal}=scratch;
  delta.subVectors(to,from);const lengthSquared=delta.lengthSq(),length=Math.sqrt(lengthSquared);
  const maxRadius=radius>endRadius?radius:endRadius,change=endRadius-radius,bPad=maxRadius+1e-9;
  let curMinX=(from.x<to.x?from.x:to.x)-bPad,curMinY=(from.y<to.y?from.y:to.y)-bPad,curMinZ=(from.z<to.z?from.z:to.z)-bPad;
  let curMaxX=(from.x>to.x?from.x:to.x)+bPad,curMaxY=(from.y>to.y?from.y:to.y)+bPad,curMaxZ=(from.z>to.z?from.z:to.z)+bPad;
  let best=Infinity,bestTriangle=-1,bestTime=0;this.queryCount++;
  const pad=maxRadius+1e-6;
  const bMinX=curMinX,bMinY=curMinY,bMinZ=curMinZ,bMaxX=curMaxX,bMaxY=curMaxY,bMaxZ=curMaxZ;
  const a=this.nodes,flags=this.flags,order=this.order,normals=this.normals,stack=this._acquireStack();let top=1;
  try{
   top=gridStack(this._leafGrid,a,stack,bMinX,bMinZ,bMaxX,bMaxZ);
   while(top){
    const n=stack[--top]*8;
    if(a[n]>curMaxX||a[n+1]>curMaxY||a[n+2]>curMaxZ||a[n+3]<curMinX||a[n+4]<curMinY||a[n+5]<curMinZ)continue;
    const left=a[n+6]|0,right=a[n+7]|0;
    if(left>=0){stack[top++]=left;stack[top++]=right;continue;}
    const start=-left-1;
    for(let k=start;k<start+right;k++){
     const id=order[k];
     if(!(flags[id]&1)||(ignoreGrates&&(flags[id]&4)))continue;
     if(!this.triangleOverlapsBounds(id,bMinX,bMinY,bMinZ,bMaxX,bMaxY,bMaxZ))continue;
     this.triangleTests++;
     if(best<1&&!this.triangleOverlapsBounds(id,curMinX,curMinY,curMinZ,curMaxX,curMaxY,curMaxZ))continue;
     const tri=this.triangle(id);
     const time=sphereTriangleEntry(tri,from,delta,radius,change,probe,normal,lengthSquared,best<1?best+1e-7:1);
     if(time===Infinity)continue;
     if(bestTriangle>=0&&Math.abs(time-best)<=1e-9){
      // Prefer the outward face most opposed to movement on nearly simultaneous hits
      // (rejecting non-finite degenerate normals), then break remaining ties by ID.
      const i3=id*3,b3=bestTriangle*3;
      const dNew=normals[i3]*delta.x+normals[i3+1]*delta.y+normals[i3+2]*delta.z;
      const dBest=normals[b3]*delta.x+normals[b3+1]*delta.y+normals[b3+2]*delta.z;
      const fNew=Number.isFinite(dNew),fBest=Number.isFinite(dBest);
      if(!fNew){if(fBest||id>=bestTriangle)continue;}
      else if(fBest&&(dNew>dBest+1e-9||(Math.abs(dNew-dBest)<=1e-9&&id>=bestTriangle)))continue;
     }else if(time>best)continue;
     if(time<best)best=time;
     bestTriangle=id;bestTime=time;
     if(best<1){
      const tb=best+1e-6<1?best+1e-6:1,tx=from.x+delta.x*tb,ty=from.y+delta.y*tb,tz=from.z+delta.z*tb;
      curMinX=(from.x<tx?from.x:tx)-pad;curMaxX=(from.x>tx?from.x:tx)+pad;
      curMinY=(from.y<ty?from.y:ty)-pad;curMaxY=(from.y>ty?from.y:ty)+pad;
      curMinZ=(from.z<tz?from.z:tz)-pad;curMaxZ=(from.z>tz?from.z:tz)+pad;
     }
    }
   }
  }finally{this._releaseStack(stack);}
  if(bestTriangle<0)return null;
  probe.copy(from).addScaledVector(delta,bestTime);this._capsuleDistance(probe,probe,this.triangle(bestTriangle));
  normal.subVectors(probe,this._bestp);
  if(normal.lengthSq()<1e-20){normal.fromArray(this.normals,bestTriangle*3);if(normal.dot(delta)>0)normal.negate();}
  else normal.normalize();
  const px=this._bestp.x,py=this._bestp.y,pz=this._bestp.z,nx=normal.x,ny=normal.y,nz=normal.z;
  if(!out)return {triangle:bestTriangle,time:bestTime,distance:bestTime*length,point:new THREE.Vector3(px,py,pz),normal:new THREE.Vector3(nx,ny,nz),flags:this.flags[bestTriangle],object:this.objectIds[bestTriangle]};
  out.triangle=bestTriangle;out.time=bestTime;out.distance=bestTime*length;
  out.point.set(px,py,pz);out.normal.set(nx,ny,nz);out.flags=this.flags[bestTriangle];out.object=this.objectIds[bestTriangle];return out;
 }
 triangle(id,out=this._triangle){const i=id*9,a=this.triangles;out.a.x=a[i];out.a.y=a[i+1];out.a.z=a[i+2];out.b.x=a[i+3];out.b.y=a[i+4];out.b.z=a[i+5];out.c.x=a[i+6];out.c.y=a[i+7];out.c.z=a[i+8];return out;}
 ground(x,y,z,up=.35,down=.5,squid=false){return this.ray(_groundOrigin.set(x,y+up,z),_groundDown,up+down,{ignoreGrates:squid,minNormalY:.62});}
 // Closest pair of points on two finite segments (degenerates included).
 _segments(a,b,c,d,outP,outQ){
  const ux=b.x-a.x,uy=b.y-a.y,uz=b.z-a.z,vx=d.x-c.x,vy=d.y-c.y,vz=d.z-c.z,wx=a.x-c.x,wy=a.y-c.y,wz=a.z-c.z;
  const A=ux*ux+uy*uy+uz*uz,B=ux*vx+uy*vy+uz*vz,C=vx*vx+vy*vy+vz*vz,D=ux*wx+uy*wy+uz*wz,E=vx*wx+vy*wy+vz*wz;let s=0,t=0;
  if(A<1e-14){t=clamp(E/(C||1),0,1);}else if(C<1e-14){s=clamp(-D/A,0,1);}else{
   const den=A*C-B*B;s=den>1e-14?clamp((B*E-C*D)/den,0,1):0;t=(B*s+E)/C;
   if(t<0){t=0;s=clamp(-D/A,0,1);}else if(t>1){t=1;s=clamp((B-D)/A,0,1);}
  }
  const px=outP.x=a.x+ux*s,py=outP.y=a.y+uy*s,pz=outP.z=a.z+uz*s;
  const qx=outQ.x=c.x+vx*t,qy=outQ.y=c.y+vy*t,qz=outQ.z=c.z+vz*t;
  const dx=px-qx,dy=py-qy,dz=pz-qz;return dx*dx+dy*dy+dz*dz;
 }
 _pointTriangleDistance(point,tri){
  const bp=this._bestp,bs=this._bests,cp=this._cp,sp=this._sp;
  tri.closestPointToPoint(point,cp);
  const px=point.x,py=point.y,pz=point.z,spx=px+0,spy=py+0,spz=pz+0;
  let dx=cp.x-px,dy=cp.y-py,dz=cp.z-pz,best=dx*dx+dy*dy+dz*dz;
  bp.x=cp.x;bp.y=cp.y;bp.z=cp.z;bs.x=px;bs.y=py;bs.z=pz;
  // Match the original degenerate-segment edge formula and its rounding,
  // rather than replacing it with the Triangle helper's different tie path.
  for(let i=0;i<3;i++){
   const a=i===0?tri.a:i===1?tri.b:tri.c,b=i===0?tri.b:i===1?tri.c:tri.a;
   const vx=b.x-a.x,vy=b.y-a.y,vz=b.z-a.z,wx=px-a.x,wy=py-a.y,wz=pz-a.z;
   const C=vx*vx+vy*vy+vz*vz,E=vx*wx+vy*wy+vz*wz,t=clamp(E/(C||1),0,1);
   const cpx=cp.x=a.x+vx*t,cpy=cp.y=a.y+vy*t,cpz=cp.z=a.z+vz*t;
   sp.x=spx;sp.y=spy;sp.z=spz;
   const ex=spx-cpx,ey=spy-cpy,ez=spz-cpz,ds=ex*ex+ey*ey+ez*ez;
   if(ds<best){best=ds;bp.x=cpx;bp.y=cpy;bp.z=cpz;bs.x=spx;bs.y=spy;bs.z=spz;}
  }
  return Math.sqrt(best);
 }
 _capsuleDistance(s0,s1,tri){
  if(s0===s1)return this._pointTriangleDistance(s0,tri);
  const bp=this._bestp,bs=this._bests,cp=this._cp,sp=this._sp;
  tri.closestPointToPoint(s0,cp);
  let dx=cp.x-s0.x,dy=cp.y-s0.y,dz=cp.z-s0.z,best=dx*dx+dy*dy+dz*dz;
  bp.x=cp.x;bp.y=cp.y;bp.z=cp.z;bs.x=s0.x;bs.y=s0.y;bs.z=s0.z;
  tri.closestPointToPoint(s1,cp);
  dx=cp.x-s1.x;dy=cp.y-s1.y;dz=cp.z-s1.z;let ds=dx*dx+dy*dy+dz*dz;
  if(ds<best){best=ds;bp.x=cp.x;bp.y=cp.y;bp.z=cp.z;bs.x=s1.x;bs.y=s1.y;bs.z=s1.z;}
  const a=tri.a,b=tri.b,c=tri.c;
  ds=this._segments(s0,s1,a,b,sp,cp);if(ds<best){best=ds;bp.x=cp.x;bp.y=cp.y;bp.z=cp.z;bs.x=sp.x;bs.y=sp.y;bs.z=sp.z;}
  ds=this._segments(s0,s1,b,c,sp,cp);if(ds<best){best=ds;bp.x=cp.x;bp.y=cp.y;bp.z=cp.z;bs.x=sp.x;bs.y=sp.y;bs.z=sp.z;}
  ds=this._segments(s0,s1,c,a,sp,cp);if(ds<best){best=ds;bp.x=cp.x;bp.y=cp.y;bp.z=cp.z;bs.x=sp.x;bs.y=sp.y;bs.z=sp.z;}
  const v0x=c.x-b.x,v0y=c.y-b.y,v0z=c.z-b.z,v1x=a.x-b.x,v1y=a.y-b.y,v1z=a.z-b.z;
  const nx=v0y*v1z-v0z*v1y,ny=v0z*v1x-v0x*v1z,nz=v0x*v1y-v0y*v1x;
  const r0=nx*(s0.x-a.x)+ny*(s0.y-a.y)+nz*(s0.z-a.z),r1=nx*(s1.x-a.x)+ny*(s1.y-a.y)+nz*(s1.z-a.z);
  const scale=(nx<0?-nx:nx)+(ny<0?-ny:ny)+(nz<0?-nz:nz);
  if(!((r0>1e-7*scale&&r1>1e-7*scale)||(r0<-1e-7*scale&&r1<-1e-7*scale))){
   tri.getNormal(this._normal);const d0=this._normal.dot(this._d.subVectors(s0,a)),d1=this._normal.dot(this._d.subVectors(s1,a));
   if(d0*d1<=0&&Math.abs(d0-d1)>1e-12){sp.copy(s0).lerp(s1,d0/(d0-d1));if(tri.containsPoint(sp)){best=0;bp.x=sp.x;bp.y=sp.y;bp.z=sp.z;bs.x=sp.x;bs.y=sp.y;bs.z=sp.z;}}
  }
  return Math.sqrt(best);
 }
 resolveCapsule(feet,height=1.45,radius=.38,ignoreGrates=false){
  let ground=false,wall=false,maxPush=0;const velocityNormal=new THREE.Vector3();
  const s0=this._s0,s1=this._s1,box=this._box,tri=this._triangle,pad=radius+.002;
  for(let pass=0;pass<4;pass++){
   const sy0=feet.y+radius,sy1=feet.y+Math.max(radius,height-radius);
   s0.set(feet.x,sy0,feet.z);s1.set(feet.x,sy1,feet.z);
   let x0=feet.x-pad,y0=sy0-pad,z0=feet.z-pad,x1=feet.x+pad,y1=sy1+pad,z1=feet.z+pad;
   box.min.set(x0,y0,z0);box.max.set(x1,y1,z1);
   let pushed=false;
   this.queryBox(box.min,box.max,id=>{
    if(!(this.flags[id]&1)||(ignoreGrates&&(this.flags[id]&4)))return;
    if(!this.triangleOverlapsBounds(id,x0,y0,z0,x1,y1,z1))return;
    this.triangle(id,tri);const distance=this._capsuleDistance(s0,s1,tri);if(distance>=radius-.0001)return;
    const dir=this._d.subVectors(this._bests,this._bestp);
    if(distance<1e-8){tri.getNormal(dir);this._center.copy(s0).add(s1).multiplyScalar(.5).sub(tri.a);if(dir.dot(this._center)<0)dir.negate();}else dir.multiplyScalar(1/distance);
    const depth=radius-distance+.0003;if(depth>radius+height)return;
    s0.addScaledVector(dir,depth);s1.addScaledVector(dir,depth);feet.addScaledVector(dir,depth);if(depth>maxPush)maxPush=depth;pushed=true;
    x0=(s0.x<s1.x?s0.x:s1.x)-pad;y0=(s0.y<s1.y?s0.y:s1.y)-pad;z0=(s0.z<s1.z?s0.z:s1.z)-pad;
    x1=(s0.x>s1.x?s0.x:s1.x)+pad;y1=(s0.y>s1.y?s0.y:s1.y)+pad;z1=(s0.z>s1.z?s0.z:s1.z)+pad;
    if(dir.y>.6)ground=true;if(dir.y>-.5&&dir.y<.5)wall=true;velocityNormal.add(dir);
   });
   if(!pushed)break;
  }
  return {ground,wall,maxPush,normal:velocityNormal.normalize()};
 }
 /** Visit each source triangle within `radius` of the segment s0-s1 (an
  * inclusive contact test, no push). fn(id, distance, closestPointOnTriangle);
  * the point object is reused by the next visit. */
 capsuleContacts(s0,s1,radius,fn){
  const x0=(s0.x<s1.x?s0.x:s1.x)-radius,y0=(s0.y<s1.y?s0.y:s1.y)-radius,z0=(s0.z<s1.z?s0.z:s1.z)-radius;
  const x1=(s0.x>s1.x?s0.x:s1.x)+radius,y1=(s0.y>s1.y?s0.y:s1.y)+radius,z1=(s0.z>s1.z?s0.z:s1.z)+radius;
  const box=this._box;box.min.set(x0,y0,z0);box.max.set(x1,y1,z1);
  this.queryBox(box.min,box.max,id=>{
   if(!(this.flags[id]&1))return;
   if(!this.triangleOverlapsBounds(id,x0,y0,z0,x1,y1,z1))return;
   this.triangle(id);const distance=this._capsuleDistance(s0,s1,this._triangle);
   if(distance<=radius)fn(id,distance,this._bestp,this._bests);
  });
 }
 capsulePenetration(feet,height=1.45,radius=.38){
  const sy0=feet.y+radius,sy1=feet.y+Math.max(radius,height-radius);
  const s0=this._s0.set(feet.x,sy0,feet.z),s1=this._s1.set(feet.x,sy1,feet.z),box=this._box;
  const x0=feet.x-radius,y0=sy0-radius,z0=feet.z-radius,x1=feet.x+radius,y1=sy1+radius,z1=feet.z+radius;
  box.min.set(x0,y0,z0);box.max.set(x1,y1,z1);let depth=0;
  this.queryBox(box.min,box.max,id=>{if(!(this.flags[id]&1)||!this.triangleOverlapsBounds(id,x0,y0,z0,x1,y1,z1))return;this.triangle(id);const pen=radius-this._capsuleDistance(s0,s1,this._triangle);if(pen>depth)depth=pen;});return depth;
 }
}

const CANONICAL_RAY=TriangleWorld.prototype.ray;
const CANONICAL_QUERY_BOX=TriangleWorld.prototype.queryBox;
