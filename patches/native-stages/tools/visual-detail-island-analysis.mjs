// Offline analysis only: never imported by the game renderer.

const DETAIL_LAYER_GAP=.02, DETAIL_LAYER_AREA=1e-6;
function detailOverlapAtDifferentHeights(a,b,x0,x1,z0,z1,s0,s1,point) {
  let src=s0,dst=s1,n=3;
  src.set(a.xz);
  const p=b.xz;
  for(let j=0;j<7;j++){
    let nx,nz,c;
    if(j===0){nx=1;nz=0;c=-x0;}
    else if(j===1){nx=-1;nz=0;c=x1;}
    else if(j===2){nx=0;nz=1;c=-z0;}
    else if(j===3){nx=0;nz=-1;c=z1;}
    else {
      const i=(j-4)*2,k=(i+2)%6;
      nx=(p[i+1]-p[k+1])*b.winding;
      nz=(p[k]-p[i])*b.winding;c=-(nx*p[i]+nz*p[i+1]);
    }
    let m=0;
    for(let i=0;i<n;i++){
      const j0=i*2,j1=((i+1)%n)*2;
      const x=src[j0],z=src[j0+1],xx=src[j1],zz=src[j1+1];
      const u=nx*x+nz*z+c,v=nx*xx+nz*zz+c;
      if(u>=0){dst[m++]=x;dst[m++]=z;}
      if(u<0&&v>0||u>0&&v<0){
        const t=u/(u-v);dst[m++]=x+(xx-x)*t;dst[m++]=z+(zz-z)*t;
      }
    }
    n=m/2;
    if(n<3)return false;
    const temp=src;src=dst;dst=temp;
  }
  let cross=0,gap=0;
  for(let i=0;i<n;i++){
    const j=i*2,k=((i+1)%n)*2,x=src[j],z=src[j+1];
    cross+=x*src[k+1]-z*src[k];
    const ay=a.y+a.dx*(x-a.xz[0])+a.dz*(z-a.xz[1]);
    const by=b.y+b.dx*(x-b.xz[0])+b.dz*(z-b.xz[1]);
    gap=Math.max(gap,Math.abs(ay-by));
  }
  if(Math.abs(cross)<=2*DETAIL_LAYER_AREA || gap<=DETAIL_LAYER_GAP)return false;
  let x=0,z=0;
  for(let k=0;k<n;k++){x+=src[k*2];z+=src[k*2+1];}
  point[0]=x/n;point[1]=z/n;
  return true;
}


export function studyDetailLayerIslands(level,planes,isHorizontal,hasDualWitness=null) {
  const before=performance.now(), groups=new Map(), T=level.data.triangles;
  let nextId=0;
  for(const [f,plane] of planes){
    nextId=Math.max(nextId,plane.id);
    if(!isHorizontal(plane)||!f.atlas)continue;
    const list=groups.get(plane.id)||[];
    if(!list.length)groups.set(plane.id,list);
    list.push(f);
  }
  const baseMax=nextId, overrides=[], weldedByFace=new Map(), unresolved=[], report=[], edges=new Set(), extraTiles=[], witnessed=[];
  let weldCount=0,candidatePairs=0,participating=0,conflicts=0,totalTriangles=0;
  for(const [owner,faces] of groups){
    if(faces.length<2)continue;
    const rows=[], links=new Map(),parent=new Map(faces.map(f=>[f.id,f.id]));
    const root=x=>{let p=parent.get(x);while(p!==parent.get(p))p=parent.get(p);while(p!==parent.get(x)){const y=parent.get(x);parent.set(x,p);x=y;}return p;};
    const union=(a,b)=>{const x=root(a),y=root(b);if(x!==y)parent.set(Math.max(x,y),Math.min(x,y));};
    for(const f of faces)for(const i of f.triangles){
      const k=i*9,ax=T[k],az=T[k+2],bx=T[k+3],bz=T[k+5],cx=T[k+6],cz=T[k+8];
      const ux=bx-ax,uz=bz-az,vx=cx-ax,vz=cz-az,det=ux*vz-uz*vx;
      if(Math.abs(det)<=1e-9)continue;
      const y=T[k+1],uy=T[k+4]-y,vy=T[k+7]-y;
      const l=Math.min(ax,bx,cx),r=Math.max(ax,bx,cx),t=Math.min(az,bz,cz),b=Math.max(az,bz,cz);
      rows.push({f:f.id,l,r,t,b,y,dx:(uy*vz-vy*uz)/det,dz:(ux*vy-vx*uy)/det,winding:Math.sign(det),xz:[ax,az,bx,bz,cx,cz]});
      const key=n=>Math.round(T[k+n]*1000)+','+Math.round(T[k+n+1]*1000)+','+Math.round(T[k+n+2]*1000);
      const pt=[key(0),key(3),key(6)];
      for(let v=0;v<3;v++){
        const a=pt[v],b=pt[(v+1)%3];if(a===b)continue;
        const e=a<b?a+';'+b:b+';'+a,o=links.get(e);
        if(o===undefined)links.set(e,f.id);
        else if(o!==f.id){union(o,f.id);weldCount++;}
      }
    }
    rows.sort((a,b)=>a.l-b.l);
    totalTriangles+=rows.length;
    const hit=new Set(), s0=new Float64Array(32),s1=new Float64Array(32),p=[0,0];
    let witness=null;
    for(let i=0;i<rows.length;i++){
      const a=rows[i];
      for(let j=i+1;j<rows.length;j++){
        const b=rows[j];if(b.l>=a.r)break;
        if(a.f===b.f||b.t>=a.b||b.b<=a.t)continue;
        const key=Math.min(a.f,b.f)+','+Math.max(a.f,b.f);if(hit.has(key))continue;
        candidatePairs++;
        if(detailOverlapAtDifferentHeights(a,b,Math.max(a.l,b.l),Math.min(a.r,b.r),Math.max(a.t,b.t),Math.min(a.b,b.b),s0,s1,p)){
          hit.add(key);
          if(!witness&&hasDualWitness)witness=hasDualWitness(a,b,p);
        }
      }
    }
    if(!hit.size)continue;
    conflicts+=hit.size;
    for(const e of hit)edges.add(e);
    const neighbors=new Map(), within=[];
    for(const e of hit){
      const [a,b]=e.split(',').map(Number),l=root(a),r=root(b);
      if(l===r){within.push([a,b]);continue;}
      if(!neighbors.has(l))neighbors.set(l,new Set());
      if(!neighbors.has(r))neighbors.set(r,new Set());
      neighbors.get(l).add(r);neighbors.get(r).add(l);
    }
    if(within.length)unresolved.push([owner,within.length]);
    if(hasDualWitness&&(!witness||within.length))continue;
    if(witness)witnessed.push([owner,witness]);
    // Each welded component is intact. Internal conflicts are reported, not
    // handled by cutting a shared edge or pretending these stacks are fixed.
    const byRoot=new Map();
    for(const f of faces){const b=root(f.id);let l=byRoot.get(b);if(!l)byRoot.set(b,l=[]);l.push(f);}
    const aliases=new Map(), palette=[{id:owner,d:0}];
    const kinds=[...byRoot.entries()].filter(([id])=>neighbors.has(id)).sort((a,b)=>b[1].length-a[1].length||a[0]-b[0]);
    let moved=0;
    for(const [c,faces] of kinds){
      const prohibited=new Set([...neighbors.get(c)].map(k=>aliases.get(k)));
      let n=0;while(prohibited.has(n))n++;
      if(!palette[n])palette[n]={id:++nextId,d:faces[0].origin.y};
      aliases.set(c,n);
      if(n===0)continue;
      const {id,d}=palette[n];
      for(const f of faces){overrides.push([f.id,owner,id,d]);weldedByFace.set(f.id,c);moved++;}
    }
    participating+=faces.length;
    report.push({owner,welded:byRoot.size,edges:hit.size,unresolved:within.length,alts:palette.length-1,moved,faces:faces.length});
    // Exact chart-coarse upper bound on additional candidate page addresses.
    const oldKeys=new Set(),newKeys=new Set();
    for(const f of faces){
      const [lo,hi]=f.bounds,id=palette[aliases.get(root(f.id))||0].id;
      for(let x=Math.floor(lo[0]/8);x<=Math.floor(hi[0]/8);x++)
        for(let z=Math.floor(-hi[2]/8);z<=Math.floor(-lo[2]/8);z++){
          oldKeys.add(x+','+z);newKeys.add(id+','+x+','+z);
        }
    }
    extraTiles.push([owner,oldKeys.size,newKeys.size]);
  }
  overrides.sort((a,b)=>a[0]-b[0]);
  return {baseMax,nextId,overrides,weldedByFace,unresolved,extraTiles,report,conflicts,witnessed,edges:[...edges].sort(),weldCount,participating,totalTriangles,candidatePairs,ms:performance.now()-before};
}
export function visualDetailHitWitness(L,{NavGraph,NativePhysics,Vector3:V}){
const N=new NavGraph(L,new NativePhysics(L)), queue=[], reached=new Set();
for(const s of L.spawnPads){const i=N.nearest(s,3);if(i>=0){queue.push(i);reached.add(i);}}
for(let k=0;k<queue.length;k++)for(const {to} of N.nodes[queue[k]].nb)if(N.valid[to]&&!reached.has(to)){reached.add(to);queue.push(to);}
const W=L.triangleWorld;
const dirs=[new V(),new V()],eyes=new V(),dst=[new V(),new V()];
const hitOpts={},result={point:new V(),normal:new V()};
function hasDualWitness(a,b,p){
 const [x,z]=p,faces=[a.f,b.f],y=[a,b].map(o=>o.y+o.dx*(x-o.xz[0])+o.dz*(z-o.xz[1]));
 if(Math.abs(y[0]-y[1])<.15)return null;
 const gX=Math.round((x-N.x0)/N.step),gZ=Math.round((z-N.z0)/N.step);
 const radius=Math.ceil(5/N.step); const near=[];
 for(let dz=-radius;dz<=radius;dz++)for(let dx=-radius;dx<=radius;dx++){
  const ix=gX+dx,iz=gZ+dz;if(ix<0||ix>=N.nx||iz<0||iz>=N.nz)continue;
  for(const i of N.cells[iz*N.nx+ix]){
   if(!reached.has(i))continue;
   const n=N.nodes[i];if(Math.abs(n.y+1.18-(y[0]+y[1])/2)>4)continue;
   if((n.x-x)**2+(n.z-z)**2>25)continue;
   near.push(n);
  }
 }
 for(let k=0;k<2;k++)dst[k].set(x,y[k],z);
 for(const n of near){
  eyes.set(n.x,n.y+1.18,n.z);
  let both=true;
  for(let k=0;k<2;k++){
   const d=dirs[k].copy(dst[k]).sub(eyes),len=d.length();d.multiplyScalar(1/len);
   const h=W.ray(eyes,d,len+.025,hitOpts,result);
   if(!h||L.data.triangleFace[h.triangle]!==faces[k]){both=false;break;}
  }
  if(both)return {target:[x,y[0],y[1],z],node:n.id,faces};
 }
 return null;
}

return hasDualWitness;
}
