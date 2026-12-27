// From-empty authored Zekko Lo-Tops shells. Reference: retail Splatoon 3
// Blue Lo-Tops front/back, Orange Lo-Tops variant; no existing shoe geometry.
import * as THREE from 'three';
import { gridGeo,lerp,sstep } from './character-geo.js';
import { MC,PART } from './character-mats.js';

const TAU=Math.PI*2;
const V=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
const C=x=>new THREE.Color(x);
const pow=(x,k)=>Math.sign(x)*Math.abs(x)**k;
const WHITE=C('#eae5d9'), RUBBER_CREASE=C('#bfb8a9'), LACE=C('#eeeae0'), TREAD=C('#8a6447'), TAG=C('#8d3125');
const variants={
  0: [C('#b9482b'),C('#aa3823'),C('#d16542')], // Orange Lo-Tops
  7: [C('#1c3154'),C('#152745'),C('#2b4260')], // Blue Lo-Tops
};
const lods=[[14,5,4],[20,7,5],[24,8,6],[60,12,16],[68,14,19]];
const cache=new Map(), topology=new Map();

function fit(phi,f,out=V()) {
  const c=Math.cos(phi),sn=Math.sin(phi),u=Math.max(0,c),rear=Math.max(0,-c);
  const z=.043+(.135-.0014*rear)*pow(c,.95);
  const wide=lerp(.0452,.0612,sstep(-.043,.105,z));
  const x=(wide-(sn<0?.0041:0)*Math.exp(-(((z-.025)/.038)**2)))*pow(sn,.80)-.0028*u*u;
  const spring=.0096*sstep(.122,.176,z)**2;
  const low = .0227+spring;
  const ringY = .082+.0048*rear*rear+.0039*u*u-.0115*sn*sn;
  const ringX = .044 * sn, ringZ=-.008+.055*c;
  const t=1-f;
  const mx=x*.92+ringX*.08,my=.061+.004*u+.006*rear+.004*sn*sn,mz=z*.82+ringZ*.18;
  return out.set(t*t*x+2*t*f*mx+f*f*ringX, t*t*low+2*t*f*my+f*f*ringY,t*t*z+2*t*f*mz+f*f*ringZ);
}

function laceRibbon(parts, pts, steps, w, color=LACE) {
  const path=new THREE.CatmullRomCurve3(pts);
  const frames=path.computeFrenetFrames(steps,false);
  const rows=[];
  for(let i=0;i<=steps;i++){
    const p=path.getPointAt(i/steps),t=frames.tangents[i],tangent=V().crossVectors(t,V(0,1,0));
    if(tangent.lengthSq()<1e-9)tangent.copy(frames.normals[i]);
    tangent.normalize();
    const n=V().crossVectors(tangent,t).normalize();
    rows.push(Array.from({length:6},(_,j)=>{
      const a=TAU*j/6;return p.clone().addScaledVector(tangent,w*Math.cos(a)).addScaledVector(n,.0011*Math.sin(a));
    }));
  }
  parts.push({geo:gridGeo(rows,{wrapU:true,poles:{start:pts[0],end:pts.at(-1)}}),color,mat:MC.lace});
}

function construct(level) {
  const [n,nu,laceSeg]=lods[level], upper=0,quarter=1,eyestay=2,parts=[];
  const angles=Array.from({length:n},(_,i)=>TAU*i/n);
  const nw=level>=3?(level===3?102:114):n;
  const wrap=Array.from({length:nw},(_,i)=>TAU*i/nw);
  const spring=z=>.0096*sstep(.122,.176,z)**2;
  function outer(phi,offset) {
    const p=fit(phi,0);
    const outside=V(p.x,0,p.z-.043).normalize();
    return p.addScaledVector(outside,offset);
  }
  const rings=level===0?[[0,.0016],[.024,.0023]]:[[0,.0009],[.0027,.0023],[.019,.0019],[.022,.0012],[.024,.0001]];
  const walls=rings.map(([y,delta],j)=>wrap.map((phi,i)=>{
    // Directional corduroy over the vertical rubber wall: steep groove
    // face then shallow ramp, not an alternating smooth cylinder normal.
    const peaks=level>=3?[.0012,.0012,-.00075]:[.0006,0,-.0006];
    const channel=level>=2&&j>0&&j<3?peaks[i%3]:0;
    const p=outer(phi,delta+channel);
    p.y=y+spring(p.z);return p;
  }));
  const wall=gridGeo(walls,{wrapU:true,outward:(p,o)=>o.set(0,p.y,.043)});
  parts.push({geo:wall,mat:MC.rubber,color:level>=2?(_,i)=>{
    const r=Math.floor(i/(nw+1)),j=(i%(nw+1))%nw;
    return r>0&&r<3&&j%3===2?RUBBER_CREASE:WHITE;
  }:WHITE});
  const below=[.39,.76].map(r=>walls[0].map(x=>{const z=.043+(x.z-.043)*r;return V(x.x*r,spring(z),z);}));
  below.push(walls[0]);
  const tread=gridGeo(below,{wrapU:true,poles:{start:V(0,0,.043)},outward:(p,o)=>o.set(p.x,p.y+1,p.z),
    uv:(i,j)=>{const p=below[j][i%nw];return [p.x,p.z];}});
  parts.push({geo:tread,mat:MC.rubber,color:TREAD,part:PART.outsole});
  const upperRows=Array.from({length:nu+1},(_,j)=>angles.map(a=>fit(a,j/nu)));
  const sTop=upperRows.at(-1);
  parts.push({geo:gridGeo(upperRows,{wrapU:true,outward:(p,o)=>o.set(0,.032,.025)}),mat:MC.twill,color:upper});
  const liningRows=[sTop,sTop.map(p=>V(p.x*.91,p.y-.0018,-.008+(p.z+.008)*.91))];
  if(level>0)liningRows.push(sTop.map(p=>V(p.x*.76,p.y-.014,-.002+(p.z+.008)*.76)));
  liningRows.push(sTop.map(p=>V(p.x*.59,p.y-.035,.008+(p.z+.008)*.59)));
  parts.push({geo:gridGeo(liningRows,{wrapU:true,outward:(p,o)=>o.set(1.7*p.x,p.y-.008,1.7*p.z)}),mat:MC.mesh,color:quarter});
  if(level>0){
    function panel(map,m,k,color,lift=.0016) {
      const rows=Array.from({length:k+1},(_,j)=>Array.from({length:m+1},(_,i)=>{
        const [a,f]=map(i/m,j/k),p=fit(a,f),N=V().crossVectors(fit(a+.02,f).sub(p),fit(a,Math.min(.999,f+.02)).sub(p)).normalize();
        if(N.dot(V(p.x,p.y-.04,p.z-.025))<0)N.negate();
        return p.addScaledVector(N,lift);
      }));
      parts.push({geo:gridGeo(rows,{wrapU:false,outward:(p,o)=>o.set(0,.035,.024)}),color,mat:MC.twill});
    }
    // Strongly visible stitched scallop across the denim vamp; no toe bumper.
    panel((u,v)=>{
       const ph=lerp(-.98,.98,u), t=.388+.354*sstep(.02,.98,Math.abs(ph));
       return [ph,t+.019*(2*v-1)];
    },level>=3?16:8,4,quarter);
    for(const sign of [-1,1])panel((u,v)=>[sign*lerp(.13,.48,u),lerp(.49,.98,v)],6,level>=3?10:6,eyestay,.0014);
    panel((u,v)=>[Math.PI+lerp(-.25,.25,u),lerp(.660,.973,v)],5,5,TAG,.0021);
    if(level>=2)panel((u,v)=>[Math.PI+lerp(-.085,.085,u),lerp(.77,.9,v)],3,3,WHITE,.0029);
    function laceOn(a,f,h=.0040) {const p=fit(a,f);p.y+=h;return p;}
    for(let i=0;i<4;i++){
      const t=.50+.103*i,g=t+.102;
      for(const s of level>=3?[-1,1]:[i%2===0?-1:1]){
        const a=laceOn(.40*s,t),b=laceOn(-.40*s,g),m=laceOn(0,(t+g)/2,.0056+s*.0007);
        laceRibbon(parts,[a,m,b],level>=3?8:3,.0046);
      }
    }
    const knot=laceOn(0,.931,.008);
    for(const s of [-1,1]){
      const loop=[knot.clone(),knot.clone().add(V(s*.015,.009,-.010)),knot.clone().add(V(s*.033,.011,-.008)),
        knot.clone().add(V(s*.034,.002,.001)),knot.clone().add(V(s*.019,-.001,.006)),knot.clone()];
      laceRibbon(parts,loop,laceSeg,.0055);
      if(level>=3)laceRibbon(parts,[knot.clone(),knot.clone().add(V(s*.015,.001,.013)),
        knot.clone().add(V(s*.024,-.009,.029))],level>=3?10:4,.0023);
    }
  }
  return {parts,shaft:false,seam:{tread,wall,ring:nw+1}};
}

export function buildNamedLoTops(level,outfitId) {
  const id=Math.trunc(outfitId);if(!variants[id])return null;
  const lv=Math.max(0,Math.min(4,level|0)),key=id+'|'+lv;
  if(!cache.has(key)){
    if(!topology.has(lv))topology.set(lv,construct(lv));
    const tmpl=topology.get(lv), colors=variants[id];
    const parts=tmpl.parts.map(p=>typeof p.color==='number'?{...p,color:colors[p.color]}:p);
    cache.set(key,{...tmpl,parts});
  }
  return cache.get(key);
}
