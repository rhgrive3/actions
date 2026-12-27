// Offline only. Prove that a whole triangle, including its boundary, lies in
// the bounded interior of an opaque two-sided surface. No raster samples or
// inference from an object's bounding box. Coordinates are display metres.
const min = Math.min, max = Math.max;
const sub = (a,b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const axes = [0,1,2];

function bounds(points) {
  const lo=[Infinity,Infinity,Infinity], hi=[-Infinity,-Infinity,-Infinity];
  for (const p of points) for(const k of axes){
    lo[k]=min(lo[k],p[k]);
    hi[k]=max(hi[k],p[k]);
  }
  return {lo,hi};
}

function separated(a,b,n,gap){
  const len = Math.hypot(...n);
  if (len < 1e-10) return false;
  const x=dot(a[0],n), y=dot(a[1],n), z=dot(a[2],n);
  const u=dot(b[0],n), v=dot(b[1],n), w=dot(b[2],n);
  return min(x,y,z)-max(u,v,w)>gap*len || min(u,v,w)-max(x,y,z)>gap*len;
}

// Even for concave shells, disjointness from every boundary facet plus
// one interior point certifies the connected triangle. Inconclusive SAT
// axes (including nearly parallel edges) retain the original primitive.
function disjoint(a,b,gap){
  for(const k of axes) if(a.lo[k]-b.hi[k]>gap||b.lo[k]-a.hi[k]>gap)return true;
  const ap=a.p,bp=b.p;
  if(separated(ap,bp,b.normal,gap)||separated(ap,bp,a.normal,gap))return true;
  for(const i of axes)for(const j of axes){
    const n=cross(sub(ap[i],ap[(i+1)%3]),sub(bp[j],bp[(j+1)%3]));
    if(separated(ap,bp,n,gap))return true;
  }
  return false;
}

function inside(p,shell,k) {
  let hits=0;
  const u=(k+1)%3,v=(k+2)%3;
  for(const f of shell){
    if(f.hi[k]<p[k] || p[u]<f.lo[u] || p[u]>f.hi[u] || p[v]<f.lo[v] || p[v]>f.hi[v]) continue;
    const [a,b,c]=f.p;
    const x=p[u]-a[u],y=p[v]-a[v],det=f.normal[k];
    const d=(c[v]-a[v])*x-(c[u]-a[u])*y, e=(b[u]-a[u])*y-(b[v]-a[v])*x;
    if(Math.abs(det)<1e-10)return null;
    const l=d/det,m=e/det,t=1-l-m;
    if(min(l,m,t)<-1e-7)continue;
    if(min(l,m,t)<1e-7)return null;
    if(a[k]*t+b[k]*l+c[k]*m>p[k])hits++;
  }
  return hits%2===1;
}

export function shells(faces) {
  const edges=new Map(),groups=new Map(),ids=new Map(),parent=new Uint32Array(faces.length);
  function root(i){while(i!==parent[i]){parent[i]=parent[parent[i]];i=parent[i];}return i;}
  function id(p){
    const key=p.join(',');
    if(!ids.has(key))ids.set(key,ids.size);
    return ids.get(key);
  }
  // Exact seam welding only. Extra incident triangles disqualify a shell.
  for(let i=0;i<faces.length;i++){
    parent[i]=i;
    const row=faces[i].p.map(id);
    for(let j=0;j<3;j++){
      const a=row[j],b=row[(j+1)%3],key=min(a,b)*4294967296+max(a,b);
      const edge=edges.get(key);
      if(!edge){edges.set(key,{face:i,n:1});continue;}
      edge.n++;
      parent[root(i)]=root(edge.face);
    }
  }
  const open=new Set();
  for(const edge of edges.values())if(edge.n!==2)open.add(root(edge.face));
  for(let i=0;i<faces.length;i++){
    const r=root(i);
    if(open.has(r))continue;
    if(!groups.has(r))groups.set(r,[]);
    groups.get(r).push(faces[i]);
  }
  return groups.values();
}

export function nativeInterior(faces, gap=.16){
  const hidden=new Map(), stats={closed:0,large:0,boxed:0,clear:0};
  const candidates=faces.filter(f=>f.candidate);
  candidates.sort((a,b)=>a.lo[0]-b.lo[0]);
  const solids=faces.filter(f=>f.solid);
  for(const shell of shells(solids)){
    const supports=[...new Set(shell.map(f=>f.owner))].sort((a,b)=>a-b);
    stats.closed++;
    const {lo,hi}=bounds(shell.flatMap(f=>[f.lo,f.hi]));
    if(!axes.every(k=>hi[k]-lo[k]>2*gap))continue;
    stats.large++;
    let l=0,r=candidates.length;
    while(l<r){const m=(l+r)>>1;if(candidates[m].lo[0]<lo[0]+gap)l=m+1;else r=m;}
    for(let j=l;j<candidates.length;j++){
      const f=candidates[j];
      if(f.lo[0]>hi[0]-gap)break;
      if(hidden.has(f)||!axes.every(k=>lo[k]+gap<f.lo[k]&&f.hi[k]<hi[k]-gap))continue;
      stats.boxed++;
      if(!shell.every(s=>disjoint(f,s,gap)))continue;
      stats.clear++;
      const center=axes.map(k=>(f.p[0][k]+f.p[1][k]+f.p[2][k])/3);
      for(const axis of axes){
        const result=inside(center,shell,axis);
        if(result===null)continue;
        if(result)hidden.set(f,supports);
        break;
      }
    }
  }
  return {hidden,stats};
}

export function nativeInteriorFace(p,solid,candidate){
  const normal=cross(sub(p[1],p[0]),sub(p[2],p[0]));
  if(Math.hypot(...normal)<1e-10)solid=false;
  return {p,normal,...bounds(p),solid,candidate};
}
