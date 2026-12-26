// Brand-correct fresh geometry for Tentatek's S3 Black / Pink Trainers.
// Retail photographs are references only; no previous game shoe mesh or texture.
import * as THREE from 'three';
import { gridGeo,lerp,sstep } from './character-geo.js';
import { MC,PART } from './character-mats.js';

const TAU=2*Math.PI, C=x=>new THREE.Color(x),V=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
const sp=(x,n)=>Math.sign(x)*Math.abs(x)**n;
const TAG=C('#eee9db'), INK=C('#18191d');
const palette={
  2:{body:C('#3b353a'),vamp:C('#49464e'),tag:TAG,mark:INK,shell:C('#282528'),heel:C('#302b31'),liner:C('#211e26'),sole:C('#d6d3be'),rubber:C('#292830'),pop:C('#ff2dbc'),lace:C('#36323a')},
  9:{body:C('#c82c83'),vamp:C('#de3792'),tag:TAG,mark:INK,shell:C('#f93d9d'),heel:C('#e52b8a'),liner:C('#5f214f'),sole:C('#e4b6b6'),rubber:C('#d22b92'),pop:C('#1cddd9'),lace:C('#007680')},
};
const lods=[[14,5,4],[20,7,6],[26,8,6],[40,11,10],[48,13,12]], cache=new Map(),topology=new Map();

function arch(z) {return .0099*sstep(-.063,-.025,z)*sstep(.075,.021,z)+.011*sstep(.105,.151,z)**2;}
function solePoint(ph,out=V()){
 const sn=Math.sin(ph), c=Math.cos(ph), f=Math.max(0,c),b=Math.max(0,-c);
 const z=.052+.142*sp(c,.79);
 const width=lerp(.050,.062,sstep(-.039,.095,z))-(sn<0?.0057:0)*Math.exp(-(((z-.018)/.038)**2));
 const x=width*sp(sn,.79)-.0035*f*f;
 return out.set(x,arch(z),z);
}
function rise(ph){ const c=Math.cos(ph);return .022+.019*sstep(0,-.79,c)+.0035*Math.max(c,0)**2;}
function shoeSkin(ph,t,out=V()){
 const c=Math.cos(ph),sn=Math.sin(ph), f=Math.max(0,c),b=Math.max(0,-c);
 const base=solePoint(ph);
 base.y+=rise(ph)-.0016;
 const rim=V(.0381*sn,.101+.0065*b*b+.0037*f*f-.0107*sn*sn,.008+.0435*c);
 const mid=V(lerp(base.x,rim.x,.35)+.0043*sp(sn,3),
  .064+.010*b*b+.007*f*f+arch(base.z),lerp(base.z,rim.z,.14+.16*Math.abs(sn)));
 const a=1-t;
 return out.copy(base).multiplyScalar(a*a).addScaledVector(mid,2*a*t).addScaledVector(rim,t*t);
}
function shellAt(ph,t,h){
 const p=shoeSkin(ph,t);
 if(h){
   const a=shoeSkin(ph+.012,t).sub(shoeSkin(ph-.012,t));
   const b=shoeSkin(ph,Math.min(.999,t+.012)).sub(shoeSkin(ph,Math.max(0,t-.012)));
   const n=V().crossVectors(a,b).normalize();
   if(n.dot(V(p.x,p.y-.037,p.z-.041))<0)n.negate();
   p.addScaledVector(n,h);
 }
 return p;
}
function tape(parts,pts,seg,width,color){
 const path=new THREE.CatmullRomCurve3(pts),rings=[];
 for(let i=0;i<=seg;i++){
  const u=i/seg,p=path.getPointAt(u),a=path.getTangentAt(u);
  const b=V().crossVectors(a,V(0,1,0));if(b.lengthSq()<1e-10)b.set(1,0,0);b.normalize();
  const n=V().crossVectors(a,b).normalize();
  rings.push([[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>p.clone().addScaledVector(b,x*width).addScaledVector(n,y*.00075)));
 }
 parts.push({geo:gridGeo(rings,{wrapU:true,poles:{start:pts[0],end:pts.at(-1)}}),mat:MC.lace,color});
}
// Woven maker tab and an independent abstract two-eye ink mark on the
// existing front throat. Both follow the same shoe/skin coordinates and use
// the old cloth shader and vertex palette; no separate material or texture.
function tongueMark(parts,lv,P){
 const detailed=lv>=3;
 const frame=detailed?[[-1,-1],[1,-1],[1,.68],[.80,1],[-.80,1],[-1,.68]]:[[-1,-1],[1,-1],[1,1],[-1,1]];
 const mark=detailed?[[-.74,0],[-.59,-.42],[-.25,-.58],[.25,-.58],[.59,-.42],[.74,0],[.59,.42],[.25,.58],[-.25,.58],[-.59,.42]]
  :[[-.74,0],[-.33,-.55],[.33,-.55],[.74,0],[.33,.55],[-.33,.55]];
 const holes=lv>=3?[-.265,.265].map(c=>[[c-.135,0],[c,-.20],[c+.135,0],[c,.20]]):[];
 const front=shellAt(0,.835,.00095);
 const rise=V(0,.1184,.047).sub(front);
 const normal=V().crossVectors(V(1,0,0),rise).normalize();
 // The short fabric tongue roots into the front throat and rises behind the
 // bow. Its tip stays below the existing lace bow's highest point.
 const tongue=(u,f,lift)=>{
   const p=shellAt(.54*u,.835,.00095).lerp(V(.0225*u,.1184-.0027*u*u,.048-.0022*u*u),f);
   return p.addScaledVector(normal,lift);
 };
 const V2=p=>new THREE.Vector2(...p);
 const surface=(border,cut,point,color)=>{
   const triangles=THREE.ShapeUtils.triangulateShape(border.map(V2),cut.map(poly=>poly.map(V2)));
   const points=[...border,...cut.flat()].map(([u,v])=>point(u,(v+1)*.5));
   const [a,b,c]=triangles[0].map(i=>points[i]);
   const flip=V().crossVectors(b.clone().sub(a),c.clone().sub(a)).dot(normal)<0;
   const g=new THREE.BufferGeometry();
   g.setAttribute('position',new THREE.Float32BufferAttribute(points.flatMap(p=>p.toArray()),3));
   g.setAttribute('uv',new THREE.Float32BufferAttribute([...border,...cut.flat()].flat(),2));
   g.setIndex(triangles.flatMap(([i,j,k])=>flip?[i,k,j]:[i,j,k]));
   g.computeVertexNormals();
   parts.push({geo:g,mat:MC.padding,color});
 };
 const cloth=[[-1,-1],[1,-1],[1,.69],[.78,1],[-.78,1],[-1,.69]];
 surface(cloth,[],(u,v)=>tongue(u,v,0),P.liner);
 surface(frame,[],(u,v)=>tongue(.82*u,.55+.39*v,.0005),P.tag);
 surface(mark,holes,(u,v)=>tongue(.82*u,.60+.35*v,.001),P.mark);
}
function create(lv){
 const P=Object.fromEntries(Object.keys(palette[2]).map(key=>[key,key]));
 const [n,h,l]=lods[lv], phi=Array.from({length:n},(_,i)=>TAU*i/n), parts=[];
 const wallRows=(lv===0?[0,.26,1]:[0,.14,.24,.58,.83,1]).map(f=>phi.map(a=>{
  const p=solePoint(a), spread=.0007+.0028*Math.sin(Math.PI*f);
  return p.addScaledVector(V(p.x,0,p.z-.052).normalize(),spread).add(V(0,rise(a)*f,0));
 }));
 const side=gridGeo(wallRows,{wrapU:true,outward:(p,o)=>o.set(0,p.y,.052)});
 const strip= n+1;
 parts.push({geo:side,mat:MC.rubber,color:(_,i)=>Math.floor(i/strip)<(lv===0?1:2)?P.rubber:P.sole});
 const rows=[.39,.74].map(f=>wallRows[0].map(p=>{const z=.052+f*(p.z-.052);return V(p.x*f,arch(z),z);}));
 rows.push(wallRows[0]);
 const plate=gridGeo(rows,{wrapU:true,poles:{start:V(0,arch(.052),.052)},outward:(p,o)=>o.set(p.x,p.y+.8,p.z),
   uv:(i,j)=>{const p=rows[j][i%n];return [p.x,p.z];}});
 parts.push({geo:plate,mat:MC.rubber,part:PART.outsole,color:P.rubber});
 const upperRows=Array.from({length:h+1},(_,i)=>phi.map(a=>shoeSkin(a,i/h)));
 const ring=upperRows.at(-1);
 parts.push({geo:gridGeo(upperRows,{wrapU:true,outward:(p,o)=>o.set(0,.036,.045),uv:()=>[0,.55]}),mat:MC.mesh,part:PART.upper,color:P.body});
 const lined=[ring,ring.map(p=>V(p.x*.93,p.y+.001,p.z*.93)),ring.map(p=>V(p.x*.87,p.y-.015,p.z*.87))];
 parts.push({geo:gridGeo(lined,{wrapU:true,outward:(p,o)=>o.set(1.8*p.x,p.y-.014,1.4*p.z)}),mat:MC.padding,color:P.liner});
 if(lv>0){
   const panel=(a,b,np,nv,height,colour,material=MC.leather,part)=>{
     const rows=Array.from({length:nv+1},(_,j)=>Array.from({length:np+1},(_,i)=>{
       const x=i/np,y=j/nv,ph=lerp(a,b,x),t=height(ph,y);
       return shellAt(ph,t,.0015);
     }));
     parts.push({geo:gridGeo(rows,{wrapU:false,outward:(p,o)=>o.set(0,.04,.035), ...(part===PART.tongue?{uv:(i,j)=>[(i/np-.5)*.58+.11*j/nv,.22+.182*j/nv]}:{})}),mat:material,color:colour,part});
   };
   // Distinct toe guard, diagonal suede wing, heel counter and oval top eyelet.
   panel(-1.58,1.58,lv>=3?18:10,3,(p,t)=>lerp(.04,.31+.12*Math.abs(Math.sin(p)),t),P.shell);
   panel(-.77,.77,lv>=3?6:4,3,(p,t)=>{
     const k=.018+.115*(1-(Math.abs(p)/.77)**1.65);return lerp(.47-k,.47+k,t);
   },P.vamp,MC.mesh,PART.tongue);
   tongueMark(parts,lv,P);
   panel(Math.PI-1.08,Math.PI+1.08,lv>=3?13:7,4,(p,t)=>lerp(.14,.70-.10*Math.abs(Math.sin(p)),t),P.heel);
   for(const s of [-1,1]){
     panel(s*.57,s*2.58,lv>=3?15:8,3,(a,t)=>{const f=Math.abs(a);return lerp(.05,.33+.21*Math.sin((f-.52)*1.55)**2,t);},P.shell);
     // Heel's marker is a physically inset capsule, not a team-colored decal.
     const rows=[.010,.020].map(y=>[-.075,-.066,-.056,-.045].map(z=>{
       const c=sp((z-.052)/.142,1/.79), a=Math.acos(THREE.MathUtils.clamp(c,-1,1))*s;
       const p=solePoint(a),r=V(p.x,0,p.z-.052).normalize();
       p.addScaledVector(r,.00365);p.y=y+arch(-.055);return p;
     }));
     parts.push({geo:gridGeo(rows,{wrapU:false,outward:(p,o)=>o.set(0,p.y,.052)}),mat:MC.plastic,color:P.pop});
     if(lv>=2){
       const a=s*.62,t=.876,p=shellAt(a,t,.0038);
       const u=shellAt(a+.012,t).sub(shellAt(a-.012,t)).normalize();
       const g=shellAt(a,t+.014).sub(shellAt(a,t-.014)).normalize();
       const z=V().crossVectors(u,g).normalize();
       if(z.dot(V(p.x,p.y-.032,p.z-.040))<0)z.negate();
       const y=V().crossVectors(z,u).normalize();
       const shape=new THREE.Shape();shape.absellipse(0,0,.0078,.0122,0,TAU);
       for(const q of [-1,1]){
         const hole=new THREE.Path();hole.absellipse(0,q*.0045,.00255,.0026,0,TAU,true);shape.holes.push(hole);
       }
       const mesh = lv>=3 ? new THREE.ExtrudeGeometry(shape,{depth:.0012,steps:1,bevelEnabled:false,curveSegments:6})
         : new THREE.ShapeGeometry(shape,3);
       mesh.applyMatrix4(new THREE.Matrix4().makeBasis(u,y,z).setPosition(p));
       parts.push({geo:mesh,mat:MC.plastic,color:P.pop});
     }
   }
   const L=(a,t,y=.006)=>shellAt(a,t,y);
   for(let i=0;i<(lv>=3?4:3);i++){
      const t=.48+i*.120,end=t+.104;
      for(const s of [-1,1])tape(parts,[L(s*.37,t),L(0,(t+end)/2,.0070+s*.0014),L(-s*.37,end)],lv>=3?7:3,.0041,P.lace);
   }
   const knot=L(0,.91,.011);
   for(const s of [-1,1]){
      tape(parts,[knot.clone(),knot.clone().add(V(s*.014,.007,-.009)),knot.clone().add(V(s*.036,.008,-.007)),
        knot.clone().add(V(s*.038,.002,.004)),knot.clone().add(V(s*.018,.003,.006)),knot.clone()],l,.0052,P.lace);
      // The tied loops lean toward the forefoot while the actual knot and
      // feet stay fixed; the sewn throat label isn't hidden under the bow.
      const bow=parts.at(-1).geo, p=bow.getAttribute('position'), no=bow.getAttribute('normal'), nrm=V();
      for(let i=0;i<p.count;i++){
        const x=p.getX(i)-knot.x, u=THREE.MathUtils.clamp((Math.abs(x)-.003)/.021,0,1);
        p.setZ(i,p.getZ(i)+.0160*u*u*(3-2*u));
        nrm.fromBufferAttribute(no,i);
        nrm.x-=nrm.z*(.0960/.021)*u*(1-u)*Math.sign(x);
        nrm.normalize();no.setXYZ(i,nrm.x,nrm.y,nrm.z);
      }
      if(lv>=2)tape(parts,[knot.clone(),knot.clone().add(V(s*.016,.0,.017)),knot.clone().add(V(s*.029,-.016,.031))],lv>=3?9:4,.0034,P.lace);
   }
 }
 return {parts,shaft:false,sockTop:0,seam:{tread:plate,wall:side,ring:strip}};
}
export function buildNamedTrainers(level,outfitId){
 const id=Math.trunc(outfitId);if(!palette[id])return null;
 const lv=Math.max(0,Math.min(4,level|0)),key=id+'|'+lv;
 if(!cache.has(key)){
  if(!topology.has(lv))topology.set(lv,create(lv));
  const base=topology.get(lv), P=palette[id];
  const parts=base.parts.map(r=>({...r,color:typeof r.color==='function'?(p,i)=>P[r.color(p,i)]:P[r.color]}));
  cache.set(key,{...base,parts});
 }
 return cache.get(key);
}
