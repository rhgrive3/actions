// Rockenberg Blue Moto Boots / モトクロス ソリッドブルー.
// Clean independent construction from the retail S3 side/front/back stills.
import * as THREE from 'three';
import { gridGeo,lerp,sstep } from './character-geo.js';
import { MC,PART } from './character-mats.js';

const TAU=Math.PI*2, V=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z),C=x=>new THREE.Color(x);
const POW=(x,n)=>Math.sign(x)*Math.abs(x)**n;
const COLORS={
 leather:C('#194052'), shade:C('#153341'), trim:C('#426177'), black:C('#262524'), dark:C('#212427'), steel:C('#51575a'),
 brass:C('#786849'), brick:C('#79392e'), center:C('#50302f'), mark:C('#af8c44'), thread:C('#766355'), inner:C('#232526')
};
const lods=[[12,5,6],[18,7,10],[22,8,12],[34,12,18],[40,14,20]];
const cache=new Map();
function outline(a){
 const cs=Math.cos(a), sn=Math.sin(a), z=.041+.142*POW(cs,cs>0?.69:.88);
 const half=(.048+.012*sstep(-.025,.091,z)-(sn<0?.0031:0)*Math.exp(-(((z-.021)/.046)**2)));
 return V(half*POW(sn,.76),0,z);
}
function spring(z) {return .0068*sstep(.011,-.055,z)*sstep(-.078,-.051,z)+.0093*sstep(.133,.187,z)**2;}
function soleH(z) {return .0218+.0059*sstep(.007,-.078,z)+.0025*sstep(.110,.179,z);}
function shell(a,t) {
 const c=Math.cos(a),sn=Math.sin(a),front=Math.max(0,c),back=Math.max(0,-c),p=outline(a);
 const ankle=V(.052*POW(sn,.8),.113-.007*front+.009*back,-.008+ .055*POW(c,.76));
 if(t>1){
  const f=Math.min(1,t-1), fade=sstep(0,1,f);
  const wx=.0502+.0038*Math.sin(Math.PI*f)+.0032*fade, dz=.051+.0045*fade;
  const cz=lerp(-.008,.012,fade);
  const cuff=.257+.007*front-.003*back;
  return V(lerp(ankle.x,wx*POW(sn,.70),f),lerp(ankle.y,cuff,f),lerp(ankle.z,cz+dz*POW(c,.75),fade));
 }
 const low=spring(p.z)+soleH(p.z)-.0029;
 const u0=V(p.x,low,p.z),u1=V(p.x*1.13,low+.037+.009*front,p.z+.0019*front);
 const u2=V(lerp(ankle.x,p.x,.33),.078+.009*back,lerp(ankle.z,p.z,.42));
 const a0=1-t;
 return u0.multiplyScalar(a0**3).addScaledVector(u1,3*a0*a0*t).addScaledVector(u2,3*a0*t*t).addScaledVector(ankle,t**3);
}
function offset(a,t,lift){
 const p=shell(a,t);
 if(!lift)return p;
 const u=shell(a+.014,t).sub(shell(a-.014,t));
 const d=shell(a,t+.011).sub(shell(a,Math.max(0,t-.011)));
 const n=V().crossVectors(u,d).normalize();
 if(n.dot(V(p.x,p.y-.074,p.z-.0025))<0)n.negate();
 return p.addScaledVector(n,lift);
}
const outward=(p,o)=>o.set(0,p.y,.023);
function renderParts(lv){
 const [n,low,trim]=lods[lv], angles=Array.from({length:n},(_,j)=>TAU*j/n), parts=[];
 const outside=(p,o)=>o.set(0,p.y-.004,.009);
 const ringF=lv===0?[0,.36,1]:[0,.12,.31,.53,.78,1];
 const wall=ringF.map((f,j)=>angles.map((a,i)=>{
  const p=outline(a), dir=V(p.x,0,p.z-.041).normalize();
  const step=f<.37&&lv>0&&i%2===0?.0015:0;
  const recess=(f===0?-.0009:.0027)+step-.0016*f;
  p.addScaledVector(dir,recess);
  p.y=spring(p.z)+soleH(p.z)*f;
  return p;
 }));
 const yw=gridGeo(wall,{wrapU:true,outward});
 parts.push({geo:yw,color:COLORS.black,mat:MC.rubber});
 const deck=[.36,.72].map(f=>wall[0].map(p=>{const z=.041+(p.z-.041)*f;return V(p.x*f,spring(z),z);}));
 deck.push(wall[0]);
 const plate=gridGeo(deck,{wrapU:true,poles:{start:V(0,spring(.041),.041)},outward:(p,o)=>o.set(p.x,p.y+1,p.z)});
 parts.push({geo:plate,color:COLORS.dark,mat:MC.rubber,part:PART.outsole});
 const ts=Array.from({length:low+1},(_,i)=>i/low);
 for(let j=1;j<=(lv>=2?5:3);j++)ts.push(1+j/(lv>=2?5:3));
 const upper=ts.map(t=>angles.map(a=>shell(a,t)));
 const lip=upper.at(-1);
 parts.push({geo:gridGeo(upper,{wrapU:true,outward:outside}),color:COLORS.leather,mat:MC.leather});
 const liner=[lip,lip.map(p=>V(p.x*.92,p.y-.001,.012+(p.z-.012)*.93))];
 if(lv>0)liner.push(lip.map(p=>V(p.x*.83,p.y-.018,.016+(p.z-.012)*.84)));
 liner.push(lip.map(p=>V(p.x*.62,p.y-.045,.020+(p.z-.012)*.62)));
 parts.push({geo:gridGeo(liner,{wrapU:true,outward:(p,o)=>o.set(p.x*1.6,p.y-.012,p.z*1.6)}),color:COLORS.inner,mat:MC.mesh});
 if(lv>0){
  function patch(map,m,k,col,mat=MC.leather,h=.0013){
   const ps=Array.from({length:k+1},(_,j)=>Array.from({length:m+1},(_,i)=>{
    const [a,t]=map(i/m,j/k);return offset(a,t,h);
   }));
   parts.push({geo:gridGeo(ps,{wrapU:false,outward:outside}),color:col,mat});
  }
  // Blocked gray molded toe bumper at the end of the rubber sole.
  for(let j=0;j<(lv>=2?5:3);j++){
    const k=lv>=2?5:3, a=lerp(-.92,.92,j/k),b=lerp(-.92,.92,(j+1)/k);
    const angles=Array.from({length:5},(_,i)=>lerp(a+.020,b-.020,i/4));
    const guard=[
      angles.map(a=>{const p=outline(a),n=V(p.x,0,p.z-.041).normalize();p.addScaledVector(n,.0042);p.y=spring(p.z)+.0043;return p;}),
      angles.map(a=>{const p=outline(a),n=V(p.x,0,p.z-.041).normalize();p.addScaledVector(n,.0051);p.y=spring(p.z)+soleH(p.z)*.76;return p;}),
      angles.map(a=>offset(a,.174,.0023)),
      angles.map(a=>offset(a,.229,.0014)),
    ];
    parts.push({geo:gridGeo(guard,{wrapU:false,outward}),color:COLORS.steel,mat:MC.plastic});
  }
  // Separate dark instep protector, visible ahead of the tall tongue.
  patch((x,y)=>[lerp(-.56,.56,x),lerp(.41+.074*Math.abs(x-.5),.64-.067*Math.abs(x-.5),y)],
    lv>=3?9:6,4,COLORS.dark,MC.plastic,.0027);
  if(lv>=2)for(const s0 of [-1,1])patch((x,y)=>[s0*lerp(.10,.34,x),.51+.04*Math.sin(x*Math.PI)+.017*y],
    5,1,COLORS.trim,MC.plastic,.0034);
  // Visible raised tongue plate and the three fastened side straps.
  patch((x,y)=>[lerp(-.52,.52,x),lerp(.66+.05*Math.abs(x-.5),1.94,y)],trim,lv>=3?10:6,COLORS.shade);
  for(let j=0;j<3;j++){
   const t0=lerp(1.085,1.75,j/2),phi=1.23;
   patch((x,y)=>[lerp(.42,1.57,x),t0+.025*x+lerp(-.067,.067,y)],6,3,COLORS.trim,MC.leather,.0024);
   const center=offset(phi,t0+.023,.0047), normal=V(center.x,0,center.z-.009).normalize();
   const x=V().crossVectors(V(0,1,0),normal), m=new THREE.Matrix4().makeBasis(x,V(0,1,0),normal).setPosition(center);
   const latches=lv>=3?[[0,0,.015,.022,.0038,COLORS.dark],[0,.0085,.0147,.0030,.0051,COLORS.steel],[0,-.0085,.0147,.0030,.0051,COLORS.steel],[.0047,0,.0033,.016,.0050,COLORS.steel]]:
     [[0,0,.015,.021,.0042,COLORS.dark],[.002,0,.0076,.017,.0049,COLORS.steel]];
   for(const [a,b,k,d,e,col] of latches){
    parts.push({geo:new THREE.BoxGeometry(k,d,e).translate(a,b,0).applyMatrix4(m),color:col,mat:MC.plastic});
   }
  }
  // Front red-bordered retro leather crest and oval rear patch, recreated
  // as authored geometry (no patched screenshot or stock decal).
  for(const [f,col,bias] of [[1,COLORS.brick,.000],[.86,COLORS.brass,.001],[.75,COLORS.center,.002]]){
   patch((x,y)=>{
    const u=x*2-1,v=y*2-1;
    const rx=u*Math.sqrt(1-v*v*.36), ry=v*Math.sqrt(1-u*u*.24);
    return [.42*rx*f,1.59+.246*ry*f];
   },lv>=3?8:5,lv>=3?7:4,col,MC.leather,.0030+bias);
  }
  for(const [f,co,h] of [[1,COLORS.brick,.0016],[.82,COLORS.brass,.0020],[.70,COLORS.inner,.0024]]){
    patch((x,y)=>[Math.PI+.37*f*(x*2-1)*Math.sqrt(1-(y*2-1)**2*.63),1.86+.055*f*(y*2-1)],lv>=3?7:4,lv>=3?4:3,co,MC.leather,h);
  }
  if(lv>=3){
   patch((x,y)=>{
    const u=x*2-1, v=y*2-1, lobes=Math.cos(u*Math.PI*3);
    const bottom=1.507-.031*lobes,top=1.691-.075*Math.abs(u);
    return [.151*u*(1-.18*Math.abs(v)),lerp(bottom,top,y)];
   },10,5,COLORS.mark,MC.leather,.006);
   patch((x,y)=>[Math.PI+(x-.5)*lerp(.047,.024,y),lerp(.78,1.90,y)],2,12,COLORS.thread,MC.mesh,.0016);
  }
 }
 return {parts,shaft:true,sockTop:0,seam:{tread:plate,wall:yw,ring:n+1}};
}
export function buildNamedMotoBoots(level,outfitId){
 if(Math.trunc(outfitId)!==6)return null;
 const lv=Math.max(0,Math.min(4,level|0));
 if(!cache.has(lv))cache.set(lv,renderParts(lv));
 return cache.get(lv);
}
