// Coral Bloom Aloha (オーシャンリゾートアロハ, Clt_SHT042).
// Surface authored in bind metres from Splatoon 3 Front, Back, Left, Right
// retail stills and Nintendo's worn lookbook plate #10. No garment geometry,
// textures, layouts or mapped vertices from either existing outfit or game.
import * as T from 'three';
import { CS, MC, PART } from './character-mats.js';
import { gridGeo } from './character-geo.js';
import { armSpec, teeWeights } from './character-outfit.js';

const V=T.Vector3, TAU=Math.PI*2;
const COL={
  navy:new T.Color('#393f55'), dark:new T.Color('#2b3449'), seam:new T.Color('#464d5c'),
  bone:new T.Color('#b1b59e'), brown:new T.Color('#594b3d'), cream:new T.Color('#bb98ae'),
  purple:new T.Color('#9368a9'), lilac:new T.Color('#aa8fb8'), pink:new T.Color('#a26886'),
  teal:new T.Color('#167278'), blue:new T.Color('#388b91'), green:new T.Color('#325d57'),
  lime:new T.Color('#5d8a78'), orange:new T.Color('#aa7358'), rust:new T.Color('#a85a54'),
};
const mix=(a,b,u)=>a+(b-a)*u;
const clamp=(v)=>Math.max(0,Math.min(1,v));
const smooth=(a,b,v)=>{const t=clamp((v-a)/(b-a));return t*t*(3-2*t);};
const signed=(v,k)=>Math.sign(v)*Math.abs(v)**k;
const cloth=(B,g,color=COL.navy,weights=teeWeights,part=PART.hem,k=MC.jersey)=>B.add(g,{
  ex:CS.white, uv:true, color, weights, v3:[part,k,0],
});
const forward=new V(0,0,1);
const dot=(p,q)=>p.clone().sub(q).lengthSq();
const pos=(a,y,w,d,z)=>{
  // Front panels unbutton only above the first button. Lower leading panel
  // opens to a true turned overlap, with the under-placket behind it.
  const s=Math.sin(a),c=Math.cos(a);
  const yNeck= smooth(.907,1.002,y);
  const dip=yNeck*yNeck*.051*Math.max(0,c)**4;
  const underHem=smooth(.705,.638,y), fold=.0030*Math.sin(4*a+17*y)*underHem+.0015*Math.sin(a*6-y*31)*(1-yNeck);
  return new V(signed(s,.83)*(w+fold),y-dip+underHem*(.004*Math.sin(a+.4)-.0015*c),z+signed(c,.83)*(d+fold));
};
// Shirt has two front body panels opening over cloth stand, boxy back yoke,
// narrower middle and straight flared hem below it. Aperture is a pattern
// cut, not a relabelled tee. Bottom-to-top [y,half-width,half-depth,z-centre].
const PANEL=[
  [.641,.138,.091,-.010],[.651,.136,.093,-.010],[.673,.132,.091,-.011],
  [.704,.124,.086,-.012],[.739,.117,.083,-.012],[.775,.113,.085,-.013],
  [.814,.116,.088,-.013],[.849,.120,.088,-.013],[.873,.129,.085,-.012],
  [.902,.141,.078,-.011],[.931,.150,.074,-.011],[.953,.137,.064,-.009],
  [.973,.110,.052,-.008],[.987,.073,.043,-.006],[1.002,.052,.040,-.005],
];
function cutRow([y,w,d,z], i, n) {
  const a=TAU*i/n, p=pos(a,y,w,d,z);
  if(i===0 || i===n) {
    const lead=i===0?-1:1, open=smooth(.723,.639,y);
    p.x=lead*(.0008+open*.010);
    p.y+=lead<0?open*.023:open*.003;
    p.z+=lead>0?.0025:0;
  }
  return p;
}
function turn(B,rows,part,col,out,weights=teeWeights){
  const n=rows[0].length,m=rows.length;
  const g=gridGeo(rows,{wrapU:false,outward:out,uv:(i,j)=>[i/Math.max(1,n-1),j/Math.max(1,m-1)]});
  cloth(B,g,col,weights,part);
  return g;
}
function projection(rows, holes=[], joined=false) {
  const n=rows[0].length-1,m=rows.length-1;
  const hole=(i,j)=>holes.some(([x0,x1,y0,y1])=>i>=x0&&i<x1&&j>=y0&&j<y1);
  return {
    n,m,hole,joined,
    sample(u,v){
      const x=clamp(u)*n,y=clamp(v)*m,i=Math.min(n-1,Math.floor(x)),j=Math.min(m-1,Math.floor(y));
      const a=x-i,b=y-j,p=rows[j][i],q=rows[j][i+1],r=rows[j+1][i],s=rows[j+1][i+1];
      // Same underlying triangles as the real shirt surface.
      if(joined)return a>=b?p.clone().multiplyScalar(1-a).addScaledVector(q,a-b).addScaledVector(s,b)
        :p.clone().multiplyScalar(1-b).addScaledVector(s,a).addScaledVector(r,b-a);
      return a+b<=1?p.clone().multiplyScalar(1-a-b).addScaledVector(q,a).addScaledVector(r,b)
        :s.clone().multiplyScalar(a+b-1).addScaledVector(q,1-b).addScaledVector(r,1-a);
    },
  };
}
// Original coral-blossom artwork evaluated into Builder's EXISTING vertex
// colour attribute on the cloth itself. It has no duplicate proximity
// geometry, new draw, material permutation, texture, or body/LOD override.
const FAMILIES={lavender:['purple','lilac'],blush:['cream','pink'],ocean:['teal','blue'],grass:['green','lime']};
function pigment(u,v,specs,branches=[]){
  const color=COL.navy.clone();
  for(const [x,y,w,h,k,phase] of specs){
    const a=(u-x)/w,b=(v-y)/h,q=a*a+b*b;if(q>1.64)continue;
    const [near,far]=FAMILIES[k];
    let covered=0,dye=0;
    for(let i=0;i<5;i++){
      const angle=phase*.23+(i+.3)*TAU/5, ca=Math.cos(angle), sa=Math.sin(angle);
      const p=a*ca+b*sa-.37, t=a*-sa+b*ca;
      const s=(p/(.51+.06*Math.cos(1.9*i)))**2+(t/.385)**2;
      const patch=smooth(1.13,.77,s);
      if(patch>covered){covered=patch;dye=smooth(.72,.17,Math.abs(t)*1.9+.10*Math.cos(p*8));}
    }
    const hue=COL[near].clone().lerp(COL[far],.18+.72*dye);
    color.lerp(hue,covered*.96);
  }
  for(const [x,y,w,h,key] of branches) {
    const a=(u-x)/w,b=(v-y)/h;
    if(Math.abs(a)>1.3||Math.abs(b)>1.3)continue;
    const main=Math.abs(a-.42*b-.19*Math.sin(b*5));
    const left=Math.abs(a+.52* Math.max(0,b)+.26)*1.15;
    const right=Math.abs(a-.67*Math.max(0,b)-.23);
    const r=Math.min(main,left+.78*Math.max(0,-b),right+.8*Math.abs(b-.38));
    color.lerp(COL[key],smooth(.45,.09,r)*smooth(1.12,.83,Math.abs(b))*.95);
  }
  return color;
}
// Finite authored pigment patches clipped to existing triangles. Only
// major torso motifs use this finer projection; distant and sleeve spots
// still shade the original cloth directly. Both passes use the same skin
// weight function and material, so no new texture or program variant.
const vec=(u,v)=>new T.Vector2(u,v);
function halfclip(S,p,q){
  const d=x=>(q.x-p.x)*(x.y-p.y)-(q.y-p.y)*(x.x-p.x);
  const result=[];
  for(let i=0;i<S.length;i++){
    const a=S[i],b=S[(i+1)%S.length],x=d(a),y=d(b);
    if(x>=-1e-8)result.push(a);
    if((x>=-1e-8)!==(y>=-1e-8))result.push(a.clone().lerp(b,x/(x-y)));
  }
  return result;
}
function pigmentShape(B,page,loop,paint,out=bodyOut,weights=teeWeights,lift=.0008){
  const {n,m,joined}=page,ps=[],ns=[],uv=[],cs=[],rest=[], ix=[], map=new Map();
  const X=loop.map(v=>v.x),Y=loop.map(v=>v.y);
  const xmin=Math.max(0,Math.floor(Math.min(...X)*n)),xmax=Math.min(n-1,Math.floor(Math.max(...X)*n));
  const ymin=Math.max(0,Math.floor(Math.min(...Y)*m)),ymax=Math.min(m-1,Math.floor(Math.max(...Y)*m));
  for(let j=ymin;j<=ymax;j++)for(let i=xmin;i<=xmax;i++){
    if(page.hole(i,j)) continue;
    const a=vec(i/n,j/m),b=vec((i+1)/n,j/m),c=vec(i/n,(j+1)/m),d=vec((i+1)/n,(j+1)/m);
    for(const [x,y,z] of joined?[[a,b,d],[a,d,c]]:[[a,b,c],[b,d,c]]){
      // Vectors used here are convex perimeter approximations. Clip against
      // the current face, then add one stable small fan. The photo design
      // never layers distinct polygons in the same UV area at equal depth.
      const P=halfclip(halfclip(halfclip(loop,x,y),y,z),z,x);
      if(P.length<3)continue;
      const uvIndex=P.map(v=>{
        const k=Math.round(v.x*1e6)+':'+Math.round(v.y*1e6);
        if(map.has(k))return map.get(k);
        const pt=page.sample(v.x,v.y), dir=out(pt,v), t=ps.length/3;
        const u=page.sample(v.x+.0004,v.y).sub(page.sample(v.x-.0004,v.y));
        const w=page.sample(v.x,v.y+.0004).sub(page.sample(v.x,v.y-.0004));
        const norm=u.cross(w).normalize();
        if(norm.dot(dir)<0)norm.negate();
        if(norm.lengthSq()<.7)norm.copy(dir);
        ps.push(...pt.clone().addScaledVector(dir,lift).toArray());ns.push(...norm.toArray());
        uv.push(v.x,v.y);cs.push(paint(v));rest.push(pt);map.set(k,t);return t;
      });
      for(let k=1;k<uvIndex.length-1;k++){
        const a=uvIndex[0],b=uvIndex[k],c=uvIndex[k+1];
        if(a===b||b===c||a===c)continue;
        const p=new V().fromArray(ps,a*3), norm=new V().fromArray(ns,a*3);
        const dir=new V().fromArray(ps,b*3).sub(p).cross(new V().fromArray(ps,c*3).sub(p));
        if(dir.lengthSq()<1e-16)continue;
        if(dir.dot(norm)>0)ix.push(a,b,c);else ix.push(a,c,b);
      }
    }
  }
  if(!ix.length) return;
  const g=new T.BufferGeometry();g.setIndex(ix);g.setAttribute('position',new T.Float32BufferAttribute(ps,3));
  g.setAttribute('normal',new T.Float32BufferAttribute(ns,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  cloth(B,g,(_,i)=>cs[i],(_,i)=>weights(rest[i]));
}
// Small print strokes are projected along their own narrow UV tracks.
// Use surface midpoint error to subdivide bends, rather than splitting
// every tiny curve again against every neighboring cloth-grid triangle.
function strokeInk(B,page,paths,x,y,w,h,paint,out,weights,lift){
  const xyz=[],normals=[],uvs=[],colors=[],rest=[],ix=[],shared=new Map();
  const on=(q)=>q.x>=0&&q.x<=1&&q.y>=0&&q.y<=1&&
    !page.hole(Math.min(page.n-1,Math.floor(q.x*page.n)),Math.min(page.m-1,Math.floor(q.y*page.m)));
  const direction=q=>{
    const p=page.sample(q.x,q.y),o=out(p,q);
    return {p,o};
  };
  const vtx=q=>{
    const key=Math.round(q.x*1e7)+':'+Math.round(q.y*1e7);
    if(shared.has(key))return shared.get(key);
    const {p,o}=direction(q),i=rest.length;shared.set(key,i);
    const vx=page.sample(q.x+.00045,q.y).sub(page.sample(q.x-.00045,q.y));
    const vy=page.sample(q.x,q.y+.00045).sub(page.sample(q.x,q.y-.00045));
    const n=vx.cross(vy).normalize();
    if(n.dot(o)<0)n.negate();
    if(n.lengthSq()<.7)n.copy(o);
    xyz.push(...p.clone().addScaledVector(o,lift).toArray());normals.push(...n.toArray());
    uvs.push(q.x,q.y);rest.push(p);colors.push(paint(q));return i;
  };
  const tri=(a,b,c)=>{
    const p=new V().fromArray(xyz,a*3);
    const n=new V().fromArray(xyz,b*3).sub(p).cross(new V().fromArray(xyz,c*3).sub(p));
    if(n.lengthSq()>1e-16){
      if(n.dot(new V().fromArray(normals,a*3))>=0)ix.push(a,b,c);else ix.push(a,c,b);
    }
  };
  const mean=(a,b)=>a.clone().lerp(b,.5);
  const at=q=>page.sample(q.x,q.y);
  const want=(a,b,m)=>at(m).distanceToSquared(mean(at(a),at(b)))>7.84e-8;
  const range=(a,b,depth=0)=>{
    const m=[mean(a[0],b[0]),mean(a[1],b[1])],
      u=mean(a[0],a[1]),v=mean(b[0],b[1]),q=mean(m[0],m[1]),d=mean(a[1],b[0]);
    const all=[...a,...b,...m,q].every(on);
    if(depth<2&&(!all||want(a[0],b[0],m[0])||want(a[1],b[1],m[1])||want(u,v,q)||want(a[1],b[0],d))){
      range(a,m,depth+1);range(m,b,depth+1);return;
    }
    if(!all) return;
    const nn=[...a,...b].map(vtx);
    tri(nn[0],nn[1],nn[2]);tri(nn[1],nn[3],nn[2]);
  };
  for(const path of paths){
    const stations=path.map(([u,v,r],i)=>{
      const p=path[Math.max(0,i-1)],q=path[Math.min(path.length-1,i+1)];
      const du=q[0]-p[0],dv=q[1]-p[1],f=r/(Math.hypot(du,dv)||1);
      return [vec(x+w*(u-dv*f),y+h*(v+du*f)),vec(x+w*(u+dv*f),y+h*(v-du*f))];
    });
    for(let i=1;i<stations.length;i++)range(stations[i-1],stations[i]);
  }
  if(!ix.length)return;
  const g=new T.BufferGeometry(); g.setIndex(ix);g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  g.setAttribute('normal',new T.Float32BufferAttribute(normals,3));g.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
  cloth(B,g,(_,i)=>colors[i],(_,i)=>weights(rest[i]));
}
function petals(x,y,w,h,k,lv){
  const count=lv>=3?7:5, paths=[],phi=.45+k*1.57;
  // Shape a nearly closed rounded petal, followed by its smaller inward
  // curling edge. The two bands are spaced, never duplicate triangles.
  const arc=(fall,r,sweep,angle)=>Array.from({length:count},(_,i)=>{
    const f=i/(count-1),a=phi+angle+f*sweep,R=r-fall*f+.026*Math.sin(f*TAU);
    return [R*Math.cos(a)+.08,R*Math.sin(a)-.03,(.030+.054*Math.sin(Math.PI*f)**.37)*(1-.25*f)];
  });
  paths.push(arc(.12,.68,Math.PI*1.06,.10),arc(.21,.48,Math.PI*1.30,Math.PI*.81));
  if(lv>=3&&(k%3===0||k===4))paths.push(arc(.080,.70,Math.PI*.60,Math.PI*1.17));
  return paths;
}
function flowerOnCloth(B,page,x,y,w,h,key,k,lv,out=bodyOut,weights=teeWeights,detail=false){
  const [a,b]=FAMILIES[key], m=lv>=3?16:9;
  const round=Array.from({length:m},(_,i)=>{
    const t=TAU*i/m, r=.985+.140*Math.sin(4*t+k*1.7)+.060*Math.sin(7*t-k*.6);
    return vec(x+w*r*Math.cos(t),y+h*r*Math.sin(t));
  });
  pigmentShape(B,page,round,q=>{
    const u=(q.x-x)/w,v=(q.y-y)/h,d=Math.hypot(u,v),az=Math.atan2(v,u);
    const twist=.25+.50*(.5+.5*Math.sin(10*d+az+k*.73));
    const color=COL[a].clone().lerp(COL[b],twist);
    return COL.navy.clone().lerp(color,.65+.34*smooth(1.20,.64,d));
  },out,weights);
  if(!detail)return;
  strokeInk(B,page,petals(x,y,w,h,k,lv),x,y,w,h,q=>{
    const u=(q.x-x)/w,v=(q.y-y)/h;
    const contrast=.47+.48*(.5+.5*Math.cos(4*u+3*v+k));
    return COL[a].clone().lerp(COL[b],contrast).multiplyScalar(1.04+.22*contrast);
  },out,weights,.00135);
}
function coralBranch(B,page,[x,y,w,h,key],i,lv){
  const flip=i%2===0?1:-1;
  const branch=(path,dx)=>path.map(([u,v,t])=>[flip*(u+dx*v)+.06*Math.sin(v*6+i),v,t]);
  // A real reef sprig: bent main trunk with individually curved terminal
  // shoots, including one visible secondary fork and smaller root tip.
  const trunk=[[-.17,-1,.173],[-.27,-.60,.145],[-.10,-.27,.120],[-.05,.11,.095],
    [.15,.39,.063],[.31,.63,.049],[.24,.91,.029]];
  const left=[[-.13,-.31,.121],[-.39,-.08,.090],[-.52,.14,.070],[-.51,.37,.043],[-.66,.54,.023]];
  const right=[[.03,.14,.082],[.31,.18,.078],[.51,.37,.058],[.57,.54,.032],[.72,.59,.018]];
  const leftTip=[[-.49,.24,.068],[-.30,.43,.041],[-.23,.57,.022]];
  const rightTip=[[.47,.36,.056],[.73,.38,.034],[.83,.53,.019]];
  const sample=path=>lv<3&&path.length>=5?path.filter((_,j)=>j!==1):path;
  const paths=[branch(sample(trunk),-.08),branch(sample(left),.07),branch(sample(right),.02),branch(leftTip,.06)];
  if(lv>=3)paths.push(branch(rightTip,.16));
  strokeInk(B,page,paths,x,y,w,h,q=>{
    const v=(q.y-y)/h,u=(q.x-x)/w;
    const faded=.45+.32*Math.sin(v*4+u*3+i);
    return COL[key].clone().lerp(COL.rust,faded*.65).lerp(COL.bone,Math.max(0,.34*v)*(.58+.42*Math.abs(u)));
  },bodyOut,teeWeights,.00103);
}
function paintedPrintedBody(B,page,lv){
  if(lv===0)return;
  // Same visible landmarks in the retail front and rear equipment stills:
  // lower pale-pink on the wearer's left/front, lavender on left rear
  // shoulder, with the neighboring cyan farther toward the back center.
  const roses=[
    [.055,.84,.035,.096,'lavender'],[.939,.75,.036,.114,'ocean'],[.897,.46,.045,.112,'grass'],
    [.105,.49,.037,.121,'lavender'],[.071,.216,.055,.133,'blush'],[.954,.255,.027,.102,'grass'],
    [.111,.153,.031,.086,'ocean'],[.820,.167,.029,.10,'ocean'],[.947,.926,.034,.083,'lavender'],
    [.448,.846,.037,.098,'lavender'],[.529,.797,.033,.127,'ocean'],[.432,.396,.041,.118,'lavender'],
    [.512,.142,.044,.112,'lavender'],[.575,.228,.033,.114,'ocean'],[.347,.21,.040,.108,'grass'],
    [.585,.475,.036,.121,'blush'],[.473,.54,.027,.073,'ocean'],[.372,.104,.025,.086,'ocean'],
  ];
  const visibleRosettes=new Set(lv>=3?[0,1,3,4,8,9,10,11,12,13,15]:[0,3,4,9,11,12]);
  for(let k=0;k<roses.length;k++){
    const [x,y,w,h,key]=roses[k];
    flowerOnCloth(B,page,x,y,w*1.32,h*1.13,key,k,lv,bodyOut,teeWeights,visibleRosettes.has(k));
  }
  for(let i=0;i<(lv>=3?8:4);i++)coralBranch(B,page,SPRIGS[i],i,lv);
}
function pigmentOf(g,specs,branches,vscale=1){
  const UV=g.getAttribute('uv');
  return (_,i)=>pigment(UV.getX(i),UV.getY(i)/vscale,specs,branches);
}
const FRONT_BACK=[
  [.075,.825,.046,.108,'lavender',1.2],[.924,.752,.048,.125,'ocean',2],[.892,.48,.043,.127,'grass',1.7],
  [.116,.46,.048,.128,'lavender',3.4],[.071,.216,.066,.163,'blush',4],[.954,.256,.044,.125,'grass',3],
  [.116,.14,.051,.10,'ocean',3.7],[.824,.155,.031,.11,'ocean',1.4],[.936,.924,.037,.099,'lavender',2.4],
  [.448,.874,.048,.101,'lavender',.8],[.529,.831,.039,.132,'ocean',1.6],[.434,.398,.045,.132,'lavender',.9],
  [.52,.14,.047,.164,'lavender',3.5],[.58,.211,.039,.138,'ocean',2.9],[.337,.222,.036,.145,'grass',.4],
  [.577,.48,.042,.142,'blush',2.7],[.468,.549,.028,.090,'ocean',3.5],[.369,.109,.029,.107,'ocean',0],
  [.253,.38,.032,.112,'blush',4.1],[.724,.23,.037,.09,'lavender',3.2],
];
const SPRIGS=[
  [.095,.61,.048,.137,'orange'],[.883,.67,.052,.111,'orange'],[.124,.13,.045,.093,'rust'],
  [.922,.13,.056,.098,'orange'],[.509,.697,.052,.140,'rust'],[.400,.682,.043,.123,'orange'],
  [.55,.229,.050,.14,'orange'],[.641,.407,.039,.111,'orange'],
];
function torso(B,lv) {
  const far=lv===0,n=far?24:lv>=3?56:lv>=2?24:20;
  const start=far?[0,2,4,6,8,9,10,11,12,13,14]:PANEL.map((_,i)=>i);
  const div=far?[3,5]:lv>=3?[0,1,2,3,4,5,6,7,8,9,11,12,13]:[2,5,7];
  const res=[...start.map(i=>PANEL[i]),...div.map(i=>PANEL[i].map((v,j)=>mix(v,PANEL[i+1][j],.52)))].sort((a,b)=>a[0]-b[0]);
  const rows=res.map(c=>Array.from({length:n+1},(_,i)=>cutRow(c,i,n)));
  const first=res.indexOf(PANEL[8]), last=res.indexOf(PANEL[12]), span=far?2:lv>=3?5:3;
  const neck=rows.at(-1);
  const holes=[n/4,3*n/4].map(q=>[q-span,q+span,first,last]);
  for(const [lo,hi,y0,y1] of holes) {
    for(let j=y0;j<=y1;j++)for(let i=lo;i<=hi;i++){
      if(j!==y0&&j!==y1&&i!==lo&&i!==hi)continue;
      const p=rows[j][i],u=(i-(lo+hi)*.5)/span,t=(j-y0)/(y1-y0);
      p.y+=(.5-t)*.012*u*u;
      p.z=p.z*(1-.13* Math.abs(t*2-1)**2);
      // Let the lower edge undercut slightly without a pinched back notch.
      p.x*=1 - .039*Math.max(0,1-t)*Math.abs(u);
      p.y-=.0085*smooth(.25,1,t)*(1-.28*Math.abs(u));
    }
  }
  const page=projection(rows,holes), P=[],U=[],I=[];
  for(let j=0;j<rows.length;j++)for(let i=0;i<=n;i++){P.push(...rows[j][i].toArray());U.push(i/n,(res[j][0]-.641)/(.361));}
  for(let j=0;j<rows.length-1;j++)for(let i=0;i<n;i++){
    if(page.hole(i,j))continue;
    const k=j*(n+1)+i,p=k+n+1;I.push(k,k+1,p,k+1,p+1,p);
  }
  const g=new T.BufferGeometry();g.setIndex(I);g.setAttribute('position',new T.Float32BufferAttribute(P,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(U,2));g.computeVertexNormals();
  const opening=([lo,hi,y0,y1])=>{
    const path=[],index=[];
    const add=(j,i)=>{index.push(j*(n+1)+i);path.push(rows[j][i]);};
    for(let i=lo;i<hi;i++)add(y0,i);
    for(let j=y0;j<y1;j++)add(j,hi);
    for(let i=hi;i>lo;i--)add(y1,i);
    for(let j=y1;j>y0;j--)add(j,lo);
    return {path,index};
  };
  return {page,n,rows,neck,g,holes:holes.map(opening)};
}
const bodyOut=p=>new V(p.x,0,p.z+.010).normalize();
function cutHem(B,rows,lv) {
  const outer=(p,o)=>o.set(0,p.y,-.01), hem=rows[0];
  const turned=hem.map(p=>p.clone().addScaledVector(bodyOut(p),-.002).add(new V(0,-.0005,0)));
  const inside=hem.map(p=>p.clone().addScaledVector(bodyOut(p),-.0041).add(new V(0,.006,0)));
  turn(B,[hem,turned,inside],PART.hem,COL.dark,outer);
  if(lv>=1) {
    turn(B,[hem.map(p=>p.clone().addScaledVector(bodyOut(p),.0010).add(new V(0,.0043,0))),
      hem.map(p=>p.clone().addScaledVector(bodyOut(p),.0012).add(new V(0,.0053,0)))],PART.hem,COL.seam,outer);
  }
}
const neckSkin=p=>p.y>1.003?[['chest',.84],['neck',.16]]:teeWeights(p);
function collar(B,N,lv) {
  const folds=[[],[],[],[]], n=N.length-1;
  for(let i=0;i<=n;i++){
    const p=N[i],a=TAU*i/n,c=Math.cos(a),s=Math.sin(a);
    const f=Math.max(0,c),tip=Math.exp(-(((Math.abs(Math.asin(s))-.54)/.32)**2))*f;
    const out=bodyOut(p);
    const top=p.clone().addScaledVector(out,-.006+.004*f).add(new V(0,.0108*(1-.45*f**4),-.001));
    const end=top.clone().addScaledVector(out,.015+.013*f+.007*tip).add(new V(0,-.009-.030*tip+.002*Math.cos(5*a),.009*f));
    if(i===0||i===n) {
      top.x+=i===0?-.006:.006;end.x+=i===0?-.011:.011;end.y-=.005;
    }
    folds[0].push(p);folds[1].push(top);folds[2].push(end);
    folds[3].push(end.clone().addScaledVector(out,-.0022).add(new V(0,-.0014,0)));
  }
  const world=(p,o)=>o.set(0,p.y-.007,-.012);
  turn(B,[folds[0],folds[1]],PART.collar,COL.dark,world,neckSkin);
  const leaf=gridGeo(folds.slice(1),{wrapU:false,outward:world});
  cloth(B,leaf,pigmentOf(leaf,[[.09,.41,.05,.48,'ocean',1.0],[.31,.4,.071,.5,'lavender',3],
    [.65,.4,.11,.5,'grass',2.4],[.91,.42,.08,.5,'lavender',.3]]),neckSkin,PART.collar);
}
function nativeSleeve(B,side,{path,index},g,lv) {
  const A=armSpec(side),f={},n=path.length,dir=side==='L'?1:-1,theta=(i)=>dir*(1.78+i/n*TAU);
  const last=A.sE*.67;
  const specs=lv===0?
    [[.025,.015],[.077,.014],[last-.009,.019],[last,.017],[last-.005,.011]]:
    [[.016,.012],[.030,.012],[.047,.013],[.068,.015],[.085,.017],[.107,.020],[last-.007,.022],[last,.020],[last+.001,.014],[last-.006,.012]];
  const R=[path];
  for(const [x,t] of specs){
    A.path.at(x,f);
    R.push(Array.from({length:n},(_,i)=>{
      const a=theta(i),[u,v]=A.sec(a,x);
      const cloth=t+.0024*Math.cos(a+1.1)*smooth(.039,last,x)+.0014*Math.sin(a*4+x*32);
      const k=1+cloth/Math.hypot(u,v);
      return f.C.clone().addScaledVector(f.l,u*k).addScaledVector(f.f,v*k).addScaledVector(A.el.clone().sub(A.sh).normalize(),.004*smooth(.06,last,x)*Math.sin(a));
    }));
  }
  const weight=(p,i)=>i<n+1?teeWeights(p):[['uArm'+side,1]];
  const geo=gridGeo(R,{wrapU:true,outward:(p,o)=>{
    // Select the closest bind sample centre; flex comes entirely from the rig.
    let best=Infinity;
    for(const [x] of specs){A.path.at(x,f);const q=dot(p,f.C);if(q<best){best=q;o.copy(f.C);}}
  },uv:(i,j)=>[i/n,(j/(R.length-1))*last]});
  const N=g.getAttribute('normal'),Q=geo.getAttribute('normal');
  for(let i=0;i<n;i++){
    const j=index[i],v=new V().fromBufferAttribute(N,j).add(new V().fromBufferAttribute(Q,i)).normalize();
    N.setXYZ(j,v.x,v.y,v.z);Q.setXYZ(i,v.x,v.y,v.z);
    if(i===0)Q.setXYZ(n,v.x,v.y,v.z);
  }
  const shapes=[[.115,.341,.13,.18,'lavender',1.4],[.40,.48,.13,.182,'grass',3],
    [.67,.52,.15,.172,'ocean',2.4],[.84,.36,.12,.152,'lavender',1.7],[.14,.68,.13,.143,'ocean',1.8],
    [.78,.80,.12,.11,'blush',.6]];
  cloth(B,geo,lv===0?pigmentOf(geo,shapes,[],last):COL.navy,weight,PART.sleeve);
  if(lv>=1){
    const page=projection(R.map(v=>[...v,v[0]]),[],true);
    const E=(p,v)=>{
      const i=Math.min(specs.length-1,Math.max(0,Math.floor(v.y*(R.length-1))-1)); A.path.at(specs[i][0],f);
      return p.clone().sub(f.C).normalize();
    };
    const w=()=>[['uArm'+side,1]];
    for(const [x,y,r,h,key,phase] of (lv>=3?shapes:shapes.filter((_,i)=>i!==1&&i!==4)))flowerOnCloth(B,page,x,y,r,h,key,phase,lv,E,w,lv>=3?key==='lavender'||key==='ocean'&&phase>2:key==='lavender'&&phase<1.5);
  }
}
function placket(B,rows,lv) {
  const n=rows[0].length-1, jTop=rows.length-1;
  // Dark inner tape is joined behind both plackets; creates a front cloth
  // overlap rather than a second filled body or exposed centre seam.
  const A=rows.slice(1,jTop-1).map(v=>{
    const y=(v[0].y+v[n].y)/2;
    const p=new V(-.012,y,v[0].z-.0024),q=new V(.012,y,v[n].z-.0024);
    return [p,q];
  });
  turn(B,A,PART.hem,COL.dark,(p,o)=>o.set(0,p.y,-.9));
  const outside=rows.map(r=>[r[n].clone().add(new V(0,0,.0008)),r[n].clone().lerp(r[n-1],.34).add(new V(0,0,.0011))]);
  turn(B,outside,PART.hem,COL.navy,(p,o)=>o.set(p.x,p.y,-.9));
  if(lv>=1) {
    const text=outside.slice(0,-1).map(r=>[r[1].clone().add(new V(-.0010,0,.0005)),r[1].clone().add(new V(-.0002,0,.0006))]);
    turn(B,text,PART.hem,COL.seam,(p,o)=>o.set(p.x,p.y,-.9));
  }
  const heights=[.720,.782,.844,.902];
  for(const y of heights){
    const k=rows.findIndex(r=>r[n].y >=y);
    const before=rows[Math.max(0,k-1)][n],after=rows[Math.max(1,k)][n];
    const p=before.clone().lerp(after,clamp((y-before.y)/(after.y-before.y))).add(new V(.003,0,.003));
    const N=lv===0?6:8, rings=[
      [.0065,0],[.0061,.0010],[.0043,.0018],[.0020,.0014],[0,.0016],
    ];
    const b=rings.map(([r,z])=>Array.from({length:N},(_,i)=>p.clone().add(new V(r*Math.cos(i*TAU/N),r*Math.sin(i*TAU/N),z))));
    const g=gridGeo(b,{wrapU:true,outward:(a,o)=>o.copy(p).addScaledVector(forward,-.04),uv:(i,j)=>[i/N,j/4]});
    cloth(B,g,COL.brown,teeWeights,PART.none,MC.plastic);
    if(lv>=1) {
      const line=[[p.clone().add(new V(-.0023,-.0005,.0020)),p.clone().add(new V(.0016,.0007,.0021))],
        [p.clone().add(new V(-.0017,-.0016,.0020)),p.clone().add(new V(.0023,-.0004,.0021))]];
      turn(B,line,PART.none,COL.bone,(a,o)=>o.set(a.x,a.y,-1));
    }
  }
}
export function addCoralBloomAloha(B,lv) {
  const {page,rows,neck,g,holes}=torso(B,lv);
  nativeSleeve(B,'L',holes[0],g,lv);nativeSleeve(B,'R',holes[1],g,lv);
  const tint=lv===0?pigmentOf(g,FRONT_BACK,SPRIGS):COL.navy;
  cloth(B,g,tint);cutHem(B,rows,lv);collar(B,neck,lv);placket(B,rows,lv);
  paintedPrintedBody(B,page,lv);
  // Back yoke is a real topstitched bend, following the back surface under
  // rotation without an additional renderer material or texture lookup.
  if(lv>=1){
    const row=[.782,.787].map(v=>Array.from({length:14},(_,i)=>{
      const u=.326+.348*i/13,p=page.sample(u,v+.023*Math.cos((u-.5)*TAU));
      return p.addScaledVector(bodyOut(p),.0009);
    }));
    turn(B,row,PART.hem,COL.seam,(p,o)=>o.set(0,p.y,-.01));
  }
}
