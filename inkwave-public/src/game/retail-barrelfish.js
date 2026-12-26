// イシダイストライプスユニ / Barrelfish Baseball Uni, Clt_SHT041.
// A new raglan jersey, patterned directly from exact S3 stills in native
// bind space. The arm/torso weight functions are anatomical contracts, not
// sources of outfit vertices. No imported garment, mapped art or textures.
import * as T from 'three';
import { CS, MC, PART } from './character-mats.js';
import { gridGeo } from './character-geo.js';
import { teeWeights, armSpec } from './character-outfit.js';

const pi=Math.PI,tau=2*pi,V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const mix=(a,b,t)=>a+(b-a)*t, clamp=x=>Math.max(0,Math.min(1,x));
const smooth=(a,b,v)=>{const x=clamp((v-a)/(b-a));return x*x*(3-2*x);};
const signed=(v,k)=>Math.sign(v)*Math.pow(Math.abs(v),k);
const rgb=x=>new T.Color(x);
const C={
 sky:rgb('#8fb7bb'),pale:rgb('#a9c5c3'), stripe:rgb('#ae392b'), red:rgb('#9a352b'),
 cuff:rgb('#bd4937'),dark:rgb('#273337'), ink:rgb('#252a30'), embroidery:rgb('#c54130'),
 steel:rgb('#a9a89c'),tag:rgb('#c6c6b3'),
};
const put=(B,geo,color,weights=teeWeights,cls=MC.jersey,label='')=>{
 if(geo.index.count)B.add(geo,{ex:CS.white,color,uv:true,v3:[PART.none,cls,0],weights});
};
const middle=(p,o)=>o.set(0,p.y,-.012);
const base=[
 //  y      half width front+ back− center; controlling hemming below hips
 [.624,.155,.125,.111,-.010], [.637,.151,.124,.111,-.010],
 [.659,.148,.123,.108,-.010], [.686,.141,.112,.100,-.010],
 [.721,.131,.098,.092,-.012], [.756,.125,.091,.087,-.012],
 [.797,.120,.088,.090,-.012], [.835,.124,.087,.087,-.013],
 [.867,.133,.085,.082,-.013], [.897,.143,.075,.074,-.013],
 [.927,.151,.067,.068,-.013], [.950,.142,.060,.061,-.011],
 [.971,.111,.055,.051,-.010], [.990,.077,.045,.042,-.008],
 [1.003,.060,.047,.040,-.007],
];
function point([y,a,f,b,d],phi){
 const sn=Math.sin(phi),c=Math.cos(phi),front=Math.max(0,c),back=Math.max(0,-c);
 const low=smooth(.78,.624,y),high=smooth(.910,1.003,y);
 const drape=low*(.0028*Math.sin(5*phi+15*y)+.0021*Math.cos(7*phi-27*y));
 // A curved forward neck but a distinct back V tuck with a folded hem below.
 const neck=high**2*(.017*front**6+.051*back**19);
 const vent=low**2*(.017*Math.pow(Math.abs(sn),7)-.007*back**4);
 const shoulder=Math.exp(-((y-.955)**2)/.00039)*Math.abs(sn)**6;
 return V(signed(sn,.86)*(a+drape+.016*shoulder),y+vent-neck+.006*shoulder,d+signed(c,.89)*((c>=0?f:b)+drape));
}
function stripeColumns(n,lv){
 const rows=[],gap=tau/n;
 for(let k=0;k<n;k++){
   const phase=k*gap;
   for(const [d,y] of lv===0?[[-.026,0],[0,1],[.026,0]]:lv<3?[[-.030,0],[-.015,1],[.015,1],[.030,0]]:[[-.033,0],[-.015,1],[.015,1],[.033,0],[gap/2,0]])rows.push([phase+d,y]);
 }
 return rows;
}
function band(B,rows,color,out=middle,weights=teeWeights){
 const g=gridGeo(rows,{wrapU:true,outward:out});
 put(B,g,color,weights,MC.rib);
 return g;
}
function makeTorso(B,lv){
 const cols=stripeColumns([9,12,13,17,18][lv],lv),nr=cols.length;
 const chosen=base.filter((_,i)=>lv===0?[0,3,6,8,9,11,12,14].includes(i):lv>=3||![1,5,7].includes(i));
 const rows=chosen.map(c=>cols.map(([a])=>point(c,a)));
 const g=gridGeo(rows,{wrapU:true,outward:middle,uv:(i,j)=>[i/nr,j/(rows.length-1)]});
 const main=(p,i)=>{
  const column=cols[i%(nr+1)%nr];
  if(p&&p.y>.895&&p.y<.981&&Math.abs(Math.sin(column[0]))>1-(p.y-.886)*.82)return C.red;
  return column[1]?C.stripe:C.sky;
 };
 put(B,g,main);
 const shift=(p,delta,dy)=>{
  const v=V(p.x,0,p.z+.012).normalize().multiplyScalar(delta);v.y=dy;
  return p.clone().add(v);
 };
 const hem=rows[0],neck=rows.at(-1);
 const trim=lv===0?[neck.map(p=>shift(p,.001,-.004)),neck,neck.map(p=>shift(p,-.004,-.004))]:[neck.map(p=>shift(p,.0004,-.008)),neck.map(p=>shift(p,.0013,-.004)),neck,neck.map(p=>shift(p,-.0020,.0009)),neck.map(p=>shift(p,-.0048,-.0045))];
 band(B,trim,(_,i)=>Math.floor(i/(nr+1))<=(lv===0?0:1)?C.stripe:C.pale);
 const hemTurn=lv===0?[hem,hem.map(p=>shift(p,-.0047,.007))]:[hem.map(p=>shift(p,-.0047,.007)),hem.map(p=>shift(p,-.0014,-.0009)),hem,hem.map(p=>shift(p,.0006,.0053))];
 band(B,hemTurn,(_,i)=>lv===0?C.pale:Math.floor(i/(nr+1))<=1?C.pale:main(null,i));
 return g;
}
function sleeve(B,lv,sg){
 const name=sg>0?'L':'R',A=armSpec(name),fr={},end=A.sE*.66,nu=[11,13,16,21,25][lv];
 // Rounded seam cap overlaps *inside* the separately tailored torso.
 // Narrow pivot near the clavicle and a full red shoulder mantle move with
 // the humerus; a tiny torso uArm blend cannot open a crescent in poses.
 const pole=V(A.sh.x*.64,A.sh.y+.012,A.sh.z);
 const stations=lv===0?[[.001,.020],[.032,.020],[end-.013,.016]]:
  lv<3?[[.001,.023],[.024,.022],[.057,.018],[end-.016,.018]]:
  [[.002,.024],[.018,.024],[.039,.021],[.060,.018],[.089,.018],[end-.018,.017]];
 const control=stations.concat(lv===0?[[end-.006,.017],[end+.001,.014],[end-.003,.010]]:
 lv<3?[[end-.008,.019],[end-.002,.019],[end+.001,.015],[end-.004,.011]]:
 [[end-.008,.019],[end-.003,.019],[end+.0005,.0177],[end+.002,.015],[end-.006,.0105]]);
 const rows=control.map(([x,l],j)=>{
  A.path.at(x,fr);
  return Array.from({length:nu},(_,i)=>{
   const th=tau*i/nu,[u,v]=A.sec(th,x),w=1+(l+.0014*Math.cos(3*th-x*22))/Math.hypot(u,v);
   const p=fr.C.clone().addScaledVector(fr.l,u*w).addScaledVector(fr.f,v*w);
   if(j===0)p.x-=sg*.009;
   return p;
  });
 });
 const g=gridGeo(rows,{wrapU:true,poles:{start:pole},poleUv:{start:[0,0]},
   outward:(p,o)=>{A.path.at(clamp((p.y-A.sh.y)/(A.el.y-A.sh.y))*A.sE,fr);o.copy(fr.C);},
   uv:(i,j)=>[i/nu,control[j][0]]});
 const color=(_,i)=>{
  const j=Math.floor(i/(nu+1));
  if(j===rows.length-4)return C.dark;
  if(j>=rows.length-3&&j<rows.length)return C.cuff;
  return C.red;
 };
 const u=g.attributes.uv;
 put(B,g,color,(p,i)=>{
  const t=u.getY(i);
  const k=t===0?0:t<.004?.84:1;
  return k===1?[['uArm'+name,1]]:[...teeWeights(p).map(([n,v])=>[n,v*(1-k)]),['uArm'+name,k]];
 });
}
function project(g){
 const P=g.attributes.position,I=g.index,front=[],back=[];
 for(let k=0;k<I.count;k+=3){
  const i=I.getX(k),j=I.getX(k+1),a=I.getX(k+2),x=P.getX(i),y=P.getY(i),z=P.getZ(i);
  const ux=P.getX(j)-x,uy=P.getY(j)-y,vx=P.getX(a)-x,vy=P.getY(a)-y;
  const det=ux*vy-vx*uy;
  if(Math.abs(det)<1e-10)continue;
  const row=[x,y,z,ux,uy,vx,vy,1/det,P.getZ(j)-z,P.getZ(a)-z];
  (z+P.getZ(j)+P.getZ(a)>=-.019?front:back).push(row);
 }
 return (x,y,sign,off)=>{
  let best=-Infinity;
  for(const [ax,ay,z,ux,uy,vx,vy,inv,uz,vz] of sign>0?front:back){
   const dx=x-ax,dy=y-ay,b=(dx*vy-dy*vx)*inv,c=(ux*dy-uy*dx)*inv;
   if(b>=-.0003&&c>=-.0003&&b+c<1.0003)best=Math.max(best,sign*(z+b*uz+c*vz));
  }
  return V(x,y,sign*((best===-Infinity?.077:best)+off));
 };
}
function ribbon(B,surface,points,half,side,color,off){
 const rows=points.map(([x,y],i)=>{
  const a=points[Math.max(0,i-1)],b=points[Math.min(points.length-1,i+1)],dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy);
  return [-1,1].map(s=>surface(x-s*half*dy/l,y+s*half*dx/l,side,off));
 });
 put(B,gridGeo(rows,{wrapU:false,outward:V(0,.8,-side)}),color,teeWeights,MC.twill);
}
function chip(B,F,x,y,rx,ry,s,n,color,offset,warp=0){
 const ring=Array.from({length:n},(_,i)=>{
  const a=tau*i/n,kr=1+warp*Math.cos(4*a);
  return F(x+rx*Math.sin(a)*kr,y+ry*Math.cos(a)*kr,s,offset);
 });
 const geo=gridGeo([ring],{wrapU:true,poles:{start:F(x,y,s,offset)},outward:V(0,.8,-s),uv:i=>[i/n,.5]});
 put(B,geo,color,teeWeights,MC.twill);
}
// Independently drawn broad forward baseball-script ribbon. The actual
// game front has no buttons: its knit artwork and neckline are distinct
// from the placket and medallion on the back.
const lettering=[
 [[-.95,.42],[-.76,.59],[-.59,.55],[-.61,.33],[-.75,-.32],[-.90,-.49],[-.96,-.28],[-.83,-.14]],
 [[-.56,.20],[-.40,.39],[-.29,.26],[-.39,-.16],[-.53,-.21],[-.53,.02],[-.31,.31],[-.35,-.22],[-.20,-.11]],
 [[-.18,.27],[-.08,.33],[.05,.21],[-.04,-.07],[-.17,-.26],[.12,-.17]],
 [[.03,.34],[.15,.47],[.20,.21],[.12,-.19],[.22,-.24],[.38,-.09]],
 [[.29,.13],[.42,.30],[.51,.27],[.45,-.13],[.34,-.24],[.29,-.06],[.50,.21],[.48,-.20],[.57,-.15]],
 [[.61,.18],[.67,.30],[.75,.21],[.64,-.19],[.75,-.18],[.88,.03],[.94,.26]],
 [[-.82,-.44],[-.28,-.42],[.15,-.36],[.65,-.29],[.91,-.20]],
];
function art(B,g,lv){
 const F=project(g);
 for(const [k,accents] of lettering.entries()){
  if(lv===0&&k!==0&&k!==5&&k!==6)continue;
  const p=accents.map(([x,y])=>[x*.080,.892+y*.057+x*.012]);
  ribbon(B,F,p,k===6?.008:.0058,1,C.ink,.0021);
  ribbon(B,F,p,k===6?.004:.0031,1,C.embroidery,.0036);
 }
 const backV=[[-.023,.972],[-.013,.948],[0,.925],[.013,.948],[.023,.972]];
 ribbon(B,F,backV,.0026,-1,C.stripe,.002);
 const body=[[-.010,.934],[-.012,.861],[-.014,.786],[-.016,.706],[-.010,.644]];
 const other=body.map(([x,y])=>[x+.021,y]);
 ribbon(B,F,body,.0108,-1,C.pale,.0014);
 ribbon(B,F,body,.0022,-1,C.stripe,.0025);
 ribbon(B,F,other,.0022,-1,C.stripe,.0025);
 if(lv>=1)for(const y of [.900,.839,.779,.715])chip(B,F,-.005,y,.0037,.0040,-1,7,C.steel,.006);
 const x=.059,y=.880; // right in the mirrored screen-facing back preview
 chip(B,F,-x,y,.024,.027,-1,lv>=2?18:8,C.ink,.0025,.15);
 chip(B,F,-x,y,.021,.024,-1,lv>=2?18:8,C.embroidery,.0037,.13);
 if(lv>=1){
 chip(B,F,-x+.001,y-.001,.013,.017,-1,lv>=2?16:9,C.dark,.0048);
 chip(B,F,-x+.006,y+.001,.006,.007,-1,9,C.tag,.006);
 chip(B,F,-x-.003,y+.000,.004,.006,-1,9,C.steel,.006);
 }
 if(lv>=2){
  const x=-.069,y=.680;
  const pts=[[F(x-.015,y-.007,-1,.0024),F(x+.015,y-.007,-1,.0024)],
              [F(x-.015,y+.007,-1,.0024),F(x+.015,y+.007,-1,.0024)]];
  put(B,gridGeo(pts,{wrapU:false,outward:V(0,.7,1)}),C.tag,teeWeights,MC.twill);
  for(const v of [-.004,0,.004])ribbon(B,F,[[x-.010,y+v],[x+.010,y+v]],.0009,-1,C.dark,.0044);
 }
}
export function addBarrelfishBaseballUni(B,lv){
 const mesh=makeTorso(B,lv);
 for(const sg of [1,-1])sleeve(B,lv,sg);
 art(B,mesh,lv);
}
