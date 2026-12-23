import {sourceTriangleCellOverlap} from './source-convert.mjs';
// The converter's name rule files checker plate ("WaffledPlate") under grates.
// It is opaque embossed steel: treated as a grate, squids and ink fell through
// ramps and floors into the space behind them, and the plate took no ink.
// Real grates (chainlink, copper net, mesh floor) carry a cutout or net name.
//
// Converted records are pinned to the converter's hash, so the correction runs
// on the loaded data. Every consumer (level, worker, paint, navigation) reads
// the same corrected arrays, and a second pass finds nothing to correct.
const SOLID_PLATES=['waffledplate'],CELL=.25,TILE=8;
const nonPaintable=material=>/_(?:np|op)$/.test(material.toLowerCase().replace(/(?:_cp)+$/,''));
export function isOpaquePlate(object,material){
 const name=(object?.material||'').toLowerCase();
 return !!object?.grate&&!object.alpha&&!material?.maps?.opacity&&!material?.transparent&&SOLID_PLATES.some(s=>name.includes(s));
}
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

/** One planar chart with the frame, cell size and mask rule of paintCharts(). */
function plateChart(T,N,ids,object,grid){
 const n=Array.from(N.subarray(ids[0]*3,ids[0]*3+3));
 let u=Math.abs(n[1])<.9?cross([0,1,0],n):[1-n[0]*n[0],-n[1]*n[0],-n[2]*n[0]];
 const length=Math.hypot(...u);u=u.map(x=>x/length);let v=cross(n,u);
 if(Math.abs(n[1])<.3&&v[1]<0){u=u.map(x=>-x);v=v.map(x=>-x);}
 const base=Array.from(T.subarray(ids[0]*9,ids[0]*9+3)),lo=[Infinity,Infinity],hi=[-Infinity,-Infinity];
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity],uv=[];let area=0;
 for(const id of ids){
  const p=[];
  for(let j=0;j<3;j++){
   const at=id*9+j*3,point=[T[at],T[at+1],T[at+2]],d=point.map((x,k)=>x-base[k]),q=[dot(d,u),dot(d,v)];p.push(...q);
   for(let k=0;k<2;k++){lo[k]=Math.min(lo[k],q[k]);hi[k]=Math.max(hi[k],q[k]);}
   for(let k=0;k<3;k++){min[k]=Math.min(min[k],point[k]);max[k]=Math.max(max[k],point[k]);}
  }
  uv.push(p);area+=Math.abs((p[2]-p[0])*(p[5]-p[1])-(p[4]-p[0])*(p[3]-p[1]))/2;
 }
 const origin=base.map((x,k)=>x+u[k]*lo[0]+v[k]*lo[1]),su=hi[0]-lo[0],sv=hi[1]-lo[1];
 const nu=Math.max(1,Math.ceil(su/CELL)),nv=Math.max(1,Math.ceil(sv/CELL)),cu=su/nu,cv=sv/nv,mask=new Uint8Array(nu*nv);
 for(const p of uv){
  for(let k=0;k<6;k++)p[k]-=lo[k&1];
  const x0=Math.max(0,Math.floor(Math.min(p[0],p[2],p[4])/cu)),x1=Math.min(nu-1,Math.floor(Math.max(p[0],p[2],p[4])/cu));
  const y0=Math.max(0,Math.floor(Math.min(p[1],p[3],p[5])/cv)),y1=Math.min(nv-1,Math.floor(Math.max(p[1],p[3],p[5])/cv));
  for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++)
   if(!mask[j*nu+i]&&sourceTriangleCellOverlap(...p,i*cu,j*cv,(i+1)*cu,(j+1)*cv))mask[j*nu+i]=1;
 }
 return {face:{origin,u,v,n,su,sv,nu,nv,cu,cv,grid,object,triangles:Uint32Array.from(ids),bounds:[min,max],area},mask};
}

/** Reclassify opaque plates in place as solid floor and add their ink charts. */
export function restoreSolidPlates(data){
 const m=data?.manifest,T=data?.triangles,N=data?.normals;
 if(!m?.objects||!Array.isArray(m.faces)||!T||!N||!data.flags||!data.objectIds||!data.triangleFace||!data.mask)return 0;
 const plates=new Map(),excluded=(m.sourceSemantics?.nonPaintableObjectPatterns||[]).map(p=>new RegExp(p));
 m.objects.forEach((o,i)=>{if(o.collidable&&isOpaquePlate(o,m.materials?.[o.material]))plates.set(i,!nonPaintable(o.material)&&!excluded.some(p=>p.test(o.name)));});
 if(!plates.size)return 0;
 const flags=data.flags.slice(),triangleFace=data.triangleFace.slice(),groups=new Map();
 for(let id=0;id<flags.length;id++){
  const object=data.objectIds[id],paintable=plates.get(object);if(paintable===undefined)continue;
  flags[id]=flags[id]&~4|(paintable?2:0);
  const a=id*9,b=id*3,nx=N[b],ny=N[b+1],nz=N[b+2];
  if(!paintable||triangleFace[id]>=0||ny<=-.5)continue;
  const tile=k=>Math.floor((T[a+k]+T[a+3+k]+T[a+6+k])/3/TILE);
  const area=Math.hypot(...cross([T[a+3]-T[a],T[a+4]-T[a+1],T[a+5]-T[a+2]],[T[a+6]-T[a],T[a+7]-T[a+1],T[a+8]-T[a+2]]))/2;
  if(!(area>.0004))continue;
  const plane=Math.round((T[a]*nx+T[a+1]*ny+T[a+2]*nz)*1000);
  const key=[object,...[nx,ny,nz].map(x=>Math.round(x*1e4)),plane,tile(0),tile(1),tile(2)].join();
  let group=groups.get(key);if(!group)groups.set(key,group={object,ids:[]});group.ids.push(id);
 }
 const charts=[];let grid=data.mask.length;
 for(const {object,ids} of groups.values()){
  const chart=plateChart(T,N,ids,object,grid);
  for(const id of ids)triangleFace[id]=m.faces.length+charts.length;
  charts.push(chart);grid+=chart.mask.length;
 }
 const mask=new Uint8Array(grid);mask.set(data.mask);
 for(const {face,mask:cells} of charts){m.faces.push(face);mask.set(cells,face.grid);}
 for(const [i,paintable] of plates){m.objects[i].grate=false;m.objects[i].paintable=paintable;}
 // Solid plate walls close the routes bots used to take through them. Climbing
 // inked walls is the way back up from the floors they enclose.
 m.sourceNavigation={...m.sourceNavigation,wallClimb:true};
 data.flags=flags;data.triangleFace=triangleFace;data.mask=mask;m.gridCells=grid;
 return plates.size;
}
