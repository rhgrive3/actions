// Apple Ringer / リンガーT アップル. All garment surfaces cut and sewn here.
// References: Nintendo SplatNet 3 and S3 equipment-room front/back photographs.
// Shared source below supplies skin fit and generic mesh stitching only; there
// is no dependence on an existing apparel vertex, triangle, texture or cut.
import * as T from 'three';
import { CS, MC, PART } from './character-mats.js';
import { densitySamples, gridGeo } from './character-geo.js';
import { armSpec, teeWeights } from './character-outfit.js';

const V=T.Vector3, TAU=2*Math.PI;
const RED=new T.Color('#c43e32'), RIB=new T.Color('#e1d8c2'), PRINT=new T.Color('#f3ebd9');
const HEM_THREAD=new T.Color('#b7332a'), TAG=new T.Color('#b9d43b'), TAG_INK=new T.Color('#283421');
const clamp=(n,lo=0,hi=1)=>Math.min(hi,Math.max(lo,n));
const mix=(a,b,t)=>a+(b-a)*t;
const ease=(lo,hi,n)=>{const t=clamp((n-lo)/(hi-lo));return t*t*(3-2*t);};

// Native bind-pose metres. Each row: height, half width, half depth, sagittal
// centre. The envelope is fitted at the waist, flared/curved at the hem and
// wide across the chest. Values are authored for this garment, not read
// or transformed from the old torso. Skin remains on the original rig.
const CUT=[
  [.655,.128,.095,-.014],[.661,.130,.095,-.014],[.674,.128,.094,-.014],
  [.703,.124,.090,-.014],[.737,.116,.082,-.014],[.770,.110,.078,-.013],
  [.807,.110,.080,-.012],[.842,.115,.084,-.012],[.871,.123,.086,-.012],
  [.898,.132,.083,-.011],[.925,.151,.076,-.011],[.951,.149,.069,-.011],
  [.974,.110,.057,-.010],[.986,.080,.049,-.009],[.996,.054,.042,-.008],
];
const FIRST_ARM_ROW=8, LAST_ARM_ROW=12;
const SIGNED=(x,p)=>Math.sign(x)*Math.abs(x)**p;
function section(y) {
  let i=0;while(i<CUT.length-2&&CUT[i+1][0]<y)i++;
  const a=CUT[i],b=CUT[i+1],t=clamp((y-a[0])/(b[0]-a[0]));
  return [mix(a[1],b[1],t),mix(a[2],b[2],t),mix(a[3],b[3],t)];
}
function point(a,y,off=0) {
  const [w,d,z]=section(y), s=Math.sin(a),c=Math.cos(a);
  const crease=.0017*Math.sin(5*a+42*y)*Math.exp(-(((y-.79)/.10)**2)) +
    .0012*Math.sin(a*9-21*y)*Math.exp(-(((y-.676)/.027)**2));
  const drape=ease(.725,.655,y)*(.006*s*s-.003*c);
  const neck=ease(.969,.996,y)*.013*c*c*(c>0?1:.25);
  return new V(SIGNED(s,.89)*(w+off+crease),y+drape-neck,z+SIGNED(c,.89)*(d+off+crease));
}
const shirtWeights=p=>teeWeights(p);
function loftShell(B, lv) {
  const far=lv===0, n=lv>=3?48:lv>=1?32:12, gap=lv>=3?4:lv>=1?3:1;
  const sectionIndices=far?[0,2,4,6,8,10,12,14]:CUT.map((_,i)=>i);
  const yRows=sectionIndices.map(i=>CUT[i][0]);
  const first=sectionIndices.indexOf(FIRST_ARM_ROW), last=sectionIndices.indexOf(LAST_ARM_ROW);
  const rows=yRows.map(y=>Array.from({length:n+1},(_,i)=>point(i*TAU/n,y)));
  const pos=[],uv=[],index=[];
  const windows=[n/4,3*n/4].map((q)=>[q-gap,q+gap]);
  for(const [a,b] of windows) {
    const centre=(a+b)/2;
    for(let j=first;j<=last;j++)for(let i=a;i<=b;i++){
      if(j!==first&&j!==last&&i!==a&&i!==b)continue;
      const u=(i-centre)/gap,v=(j-first)/(last-first);
      const shiftY=(.5-v)*2*.008*Math.abs(u)**2;
      const shiftU=(centre-i)*.115*Math.abs(2*v-1)**2;
      rows[j][i].copy(point((i+shiftU)*TAU/n,yRows[j]+shiftY));
    }
  }
  for(let j=0;j<rows.length;j++)for(let i=0;i<=n;i++){pos.push(...rows[j][i].toArray());uv.push(i/n,yRows[j]);}
  for(let j=0;j<rows.length-1;j++)for(let i=0;i<n;i++){
    if(j>=first&&j<last&&windows.some(([a,b])=>i>=a&&i<b))continue;
    const p=j*(n+1)+i,k=p+n+1;index.push(p,p+1,k,p+1,k+1,k);
  }
  const g=new T.BufferGeometry();
  g.setIndex(index);g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.computeVertexNormals();
  // Weld the UV split normals at the centre front; opening normals are allowed
  // to retain the small, real stitched crease.
  const N=g.getAttribute('normal');
  for(let j=0;j<rows.length;j++){
    const i=j*(n+1),k=i+n, v=new V().fromBufferAttribute(N,i).add(new V().fromBufferAttribute(N,k)).normalize();
    N.setXYZ(i,v.x,v.y,v.z);N.setXYZ(k,v.x,v.y,v.z);
  }

  // True turn-back hem: connects to the same first torso row and tapers inward.
  const lower=[rows[0].slice(0,n),
    Array.from({length:n},(_,i)=>point(i*TAU/n,.654,-.0010)),
    Array.from({length:n},(_,i)=>point(i*TAU/n,.656,-.0032)),
    Array.from({length:n},(_,i)=>point(i*TAU/n,.663,-.0041))];
  const band=gridGeo(lower,{wrapU:true,outward:(p,o)=>o.set(0,p.y,-.014),uv:(i,j)=>[i/n,j/3]});
  B.add(band,{ex:CS.white,color:RED,v3:[PART.hem,MC.jersey,0],uv:true,weights:shirtWeights});
  if(lv>=1){
    const seam=gridGeo([.6664,.6674].map(y=>Array.from({length:n},(_,i)=>point(i*TAU/n,y,.00053))),
      {wrapU:true,outward:(p,o)=>o.set(0,p.y,-.014),uv:(i,j)=>[i/n,j]});
    B.add(seam,{ex:CS.white,color:HEM_THREAD,v3:[PART.hem,MC.jersey,0],uv:true,weights:shirtWeights});
  }
  const opening=([a,b])=>{
    const seam=[], points=[];
    const take=(j,i)=>{seam.push(rows[j][i]);points.push(j*(n+1)+i);};
    for(let i=a;i<b;i++)take(first,i);
    for(let j=first;j<last;j++)take(j,b);
    for(let i=b;i>a;i--)take(last,i);
    for(let j=last;j>first;j--)take(j,a);
    return {seam,points};
  };
  return {shell:g, arms:windows.map(opening),neck: rows.at(-1).slice(0,n)};
}
function appendSleeve(B, side, {seam,points}, shell, lv) {
  const A=armSpec(side),n=seam.length,fr={};
  // Sew the four ordered opening edges into a uniformly sampled
  // sleeve. Projecting corners back into polar space can double back
  // on itself and leave a >90 degree chord through the wearer's arm.
  const dir=side==='L'?1:-1, phi=dir*1.80;
  const a=Array.from({length:n},(_,i)=>phi+dir*TAU*i/n);
  const end=A.sW*.27, joint=Math.min(end-.041,.067);
  const armRing=(x,thick,blend=1)=>{
    A.path.at(x,fr);
    return a.map((theta,i)=>{
      const [x0,y0]=A.sec(theta,x), k=1+thick/(Math.hypot(x0,y0)||1);
      const p=fr.C.clone().addScaledVector(fr.l,x0*k).addScaledVector(fr.f,y0*k);
      return blend<1?p.lerp(seam[i],1-blend):p;
    });
  };
  const fitWeight=(p,x,b) => {
    if(b===0)return shirtWeights(p);
    const ws=b<1?shirtWeights(p).map(([bone,w])=>[bone,w*(1-b)]):[];
    const we=ease(A.sE-.015,A.sE+.020,x);
    ws.push(['uArm'+side,b*(1-we)],['fArm'+side,b*we]);
    return ws;
  };
  const outer=(p,o)=>{
    const d=clamp((A.sh.y-p.y)/(A.sh.y-A.wr.y))*A.sW; A.path.at(d,fr);o.copy(fr.C);
  };
  // Stay outside the deltoid cap earlier in the sleeve. Let this first
  // complete ring follow the upper-arm rig, rather than stretching it
  // toward the side window and across the underlying skin.
  const upper=lv===0?[[.025,.016],[joint,.009]]:[[.018,.012],[.032,.0124],[.047,.0107],[joint,.0087]];
  const rows=[seam,...upper.map(([x,r])=>armRing(x,r))];
  const targets=[[0,0],...upper.map(([x])=>[x,1])];
  const cuffs=end-.011;
  for(const x of densitySamples(lv===0?1:4,joint+.008,cuffs,()=>1)) {rows.push(armRing(x,mix(.0062,.0049,ease(joint,cuffs,x))));targets.push([x,1]);}
  const body=gridGeo(rows,{wrapU:true,outward:outer,uv:(i,j)=>[i/n,targets[j][0]]});
  // The sewn circles already share positions and joint weights. Share
  // geometric normals too; cotton does not have a sharp plastic bevel
  // across the upper chest and shoulder.
  const shellNormals=shell.getAttribute('normal'), armNormals=body.getAttribute('normal');
  for(let i=0;i<n;i++){
    const j=points[i],e=new V().fromBufferAttribute(shellNormals,j).add(new V().fromBufferAttribute(armNormals,i));
    if(e.lengthSq()<1e-8)continue;
    e.normalize();shellNormals.setXYZ(j,e.x,e.y,e.z);armNormals.setXYZ(i,e.x,e.y,e.z);
    if(i===0)armNormals.setXYZ(n,e.x,e.y,e.z);
  }
  const seamSkin=(entries,p,i)=>{
    const j=Math.min(entries.length-1,Math.floor(i/(n+1)));
    return fitWeight(p,entries[j][0],entries[j][1]);
  };
  B.add(body,{ex:CS.white,color:RED,v3:[PART.sleeve, MC.jersey,end],uv:true,weights:(p,i)=>seamSkin(targets,p,i)});
  const bandProfile=lv===0?[[end-.0012,.0056],[end+.0014,.0030],[end-.005,.0017]]:
   [[cuffs+.0014,.0058],[end-.0012,.0056],[end+.0004,.0049],[end+.0014,.0030],[end-.005,.0017]];
  const bandRows=[rows.at(-1),...bandProfile.map(([x,r])=>armRing(x,r))];
  const bindings=[[cuffs,1],...bandProfile.map(([x])=>[x,1])];
  const rib=gridGeo(bandRows,{wrapU:true,outward:outer,uv:(i,j)=>[i/n,j/(bandRows.length-1)]});
  B.add(rib,{ex:CS.white,color:RIB,v3:[PART.collar, MC.rib,0],uv:true,weights:(p,i)=>seamSkin(bindings,p,i)});
}
function appendCollar(B, neck, lv) {
  const n=neck.length,z0=-.008;
  const profile=lv===0?[[.0017,.008],[-.002,.011],[-.007,-.001]]:[[.0021,.003],[.0017,.008],[-.0020,.011],[-.006,.009],[-.008,.003],[-.007,-.001]];
  const band=[neck,...profile.map(([d,h])=>neck.map(p=>{
    const v=new V(p.x,0,p.z-z0).normalize();
    return p.clone().addScaledVector(v,d).add(new V(0,h,0));
  }))];
  const g=gridGeo(band,{wrapU:true,outward:(p,o)=>o.set(0,p.y-.005,z0),uv:(i,j)=>[i/n,j/(band.length-1)]});
  B.add(g,{ex:CS.white,color:RIB,v3:[PART.collar,MC.rib,0],uv:true,weights:(p,i)=>{
    const j=Math.floor(i/(n+1)),k=i%(n+1)%n;
    return j===0?shirtWeights(neck[k]):[['chest',.86],['neck',.14]];
  }});
}

// Own vector drawing on the sewn stretch-fabric. Coordinates describe the
// visible logo shapes, not pixels or a downloaded image/texture.
const LETTERS=[
 [[0,.14],[.16,.14],[.16,.84],[.05,.84]],
 [[.25,.14],[.48,.14],[.56,.28],[.53,.85],[.37,.85],[.38,.60],[.25,.60]],
 [[.61,.15],[.79,.15],[.76,.84],[.60,.84]],
 [[.86,.16],[1.02,.16],[1.10,.28],[1.11,.78],[.99,.85],[.84,.76]],
 [[1.22,.14],[1.35,.14],[1.38,.74],[1.53,.74],[1.53,.86],[1.22,.86]],
 [[1.61,.14],[1.79,.14],[1.72,.87],[1.59,.87]],
 [[1.88,.14],[2.01,.14],[2.03,.59],[2.12,.72],[2.10,.87],[1.91,.86]],
];
const MARK=[
 [[.02,.11],[.23,.06],[.15,.34],[.34,.58],[.69,.87],[.79,.93],[.70,.99],[.23,.92]],
 [[.24,.10],[.39,.11],[.49,.42],[.61,.73],[.32,.47]],
 [[.42,.14],[.55,.18],[.59,.61],[.46,.39]],
 [[.65,.16],[.93,.26],[.89,.44],[.75,.62],[.69,.46]]
];
function paint(B,th,y,w,h,contours,color){
  const ps=[],uv=[],ix=[],bind=[];
  for(const path of contours){
    const loop=path.map(([a,b])=>new T.Vector2(a,b)), f=ps.length/3;
    for(const q of loop){
      const a=th+(q.x-.5)*w,p=point(a,y+(q.y-.5)*h,.0018);
      ps.push(...p.toArray());uv.push(q.x,q.y);bind.push(p);
    }
    for(const t of T.ShapeUtils.triangulateShape(loop,[]))ix.push(f+t[0],f+t[1],f+t[2]);
  }
  const g=new T.BufferGeometry();g.setIndex(ix);g.setAttribute('position',new T.Float32BufferAttribute(ps,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();
  // U increases around the chest and V upwards. A front-facing print has
  // the same outward sign as the graphite shell on the rear as well.
  const n=g.getAttribute('normal'), p=new V().fromArray(ps,0);
  if(new V().fromBufferAttribute(n,0).dot(new V(p.x,0,p.z+.012))<0){
    for(let i=0;i<ix.length;i+=3){const t=ix[i+1];ix[i+1]=ix[i+2];ix[i+2]=t;}g.setIndex(ix);g.computeVertexNormals();
  }
  B.add(g,{ex:CS.white,color,v3:[PART.hem,MC.jersey,0],uv:true,weights:(p,i)=>shirtWeights(bind[i])});
}
function appendTag(B, lv) {
  const al=1.49,y=.735;
  const base=point(al,y,.0005), centre=point(al,y);
  const d=new V(centre.x,0,centre.z+.015).normalize();
  const v0=base.clone().add(new V(0,.009,.0034)),v1=base.clone().add(new V(0,-.009,-.0034));
  const v2=v0.clone().addScaledVector(d,.010).add(new V(0,-.005,0)), v3=v1.clone().addScaledVector(d,.010).add(new V(0,-.005,0));
  const rows=[[v0,v1],[v2,v3],[v2.clone().add(new V(0,0,-.0005)),v3.clone().add(new V(0,0,-.0005))],[v0,v1]];
  const g=gridGeo(rows,{wrapU:false,outward:(p,o)=>o.set(0,p.y,-.014),uv:(i,j)=>[i,j/3]});
  B.add(g,{ex:CS.white,color:TAG, v3:[PART.hem,MC.twill,0],uv:true,weights:()=>shirtWeights(centre)});
  if(lv>=1) {
    for(let i=1;i<=4;i++){
      const a=i/6,b=a+.028;
      const chip=gridGeo([[v0.clone().lerp(v1,a).lerp(v2.clone().lerp(v3,a),.27).add(new V(0,0,.00045)),v0.clone().lerp(v1,b).lerp(v2.clone().lerp(v3,b),.27).add(new V(0,0,.00045))],
      [v0.clone().lerp(v1,a).lerp(v2.clone().lerp(v3,a),.78).add(new V(0,0,.00045)),v0.clone().lerp(v1,b).lerp(v2.clone().lerp(v3,b),.78).add(new V(0,0,.00045))]],{wrapU:false,outward:(p,o)=>o.set(p.x,p.y,-1)});
      B.add(chip,{ex:CS.white,color:TAG_INK,v3:[PART.hem, MC.twill,0],weights:()=>shirtWeights(centre)});
    }
  }
}
export function addAppleRinger(B, lv) {
  const {shell,arms,neck}=loftShell(B,lv);
  appendSleeve(B,'L',arms[0],shell,lv);appendSleeve(B,'R',arms[1],shell,lv);
  B.add(shell,{ex:CS.white,color:RED,v3:[PART.hem,MC.jersey,0],uv:true,weights:shirtWeights});
  appendCollar(B,neck,lv);
  paint(B,.435,.924,.224,.024,MARK,PRINT);
  if(lv>=1) {
    paint(B,.432,.898,.118,.009,LETTERS,PRINT);
    paint(B,Math.PI-.085,.957,.274,.015,LETTERS,PRINT);
    appendTag(B,lv);
  }
}
