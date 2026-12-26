// New apparel pattern lofts for exact S3 Zekko Baseball LS, White Layered LS
// and Navy Striped LS. None uses a vertex/UV/cloth skin from existing clothing;
// armSpec, teeWeights, gridGeo are joint-fit and generic geometry math only.
import * as T from 'three';
import { CS, MC, PART } from './character-mats.js';
import { gridGeo } from './character-geo.js';
import { armSpec, teeWeights } from './character-outfit.js';

const V=T.Vector3, TAU=Math.PI*2, C=s=>new T.Color(s), U=(v)=>Math.max(0,Math.min(1,v));
const mix=(a,b,t)=>a+(b-a)*t;
const e=(a,b,v)=>{const t=U((v-a)/(b-a));return t*t*(3-2*t);};
const P=(p)=>Math.max(0,p);
const cos=Math.cos,sin=Math.sin;
const BLANK=C('#e5e0d7'),BURGUNDY=C('#682d34'),RED=C('#8d392e'),DARK_RED=C('#762c25'),
  NAVY=C('#24294e'),NAVY_DARK=C('#1a2141'),WHITE=C('#edede6'),YELLOW=C('#e5d43d'),
  BLACK=C('#232625'),LETTER=C('#252c36'),P_RED=C('#ab302d'),AQUA=C('#429dc4'),
  GRAD_TOP=C('#5a2a50'),GRAD_MID=C('#a3319c'),GRAD_LOW=C('#d99a30'),GRAD_ACCENT=C('#e6d6aa'),
  PURPLE=C('#783bac'),BLUE=C('#4c89c6'), PALE_BLUE=C('#d3ecea'),BACK_YELLOW=C('#e2b24a');
const DEF={
  // Rounded raglan rugby hem, close elbow with broad sewn two colour neck.
  zekko:{name:'Zekko Baseball LS',base:BLANK,arm:RED,trim:DARK_RED,skew:.82,low:.650,near:.998,
    cut:[[.648,.128,.086,-.013],[.664,.126,.086,-.013],[.693,.119,.082,-.014],[.729,.111,.078,-.013],
      [.781,.106,.078,-.012],[.830,.112,.082,-.011],[.874,.126,.082,-.010],[.910,.145,.080,-.010],
      [.936,.153,.074,-.009],[.956,.139,.068,-.009],[.974,.105,.052,-.008],[.992,.057,.043,-.006]],
    btm:.014,neckY:.006,neckSpread:.019,fore:.61,width:.007,upper:.015,cuff:.0048,raglan:true},
  // Short creamy-white tee, visible only outside. A skinned separate maroon
  // layer extends beyond sleeve/hem with its own return and cuff.
  layered:{name:'White Layered LS',base:WHITE,arm:WHITE,trim:BLANK,skew:.91,low:.663,near:1.000,
    cut:[[.662,.126,.088,-.010],[.672,.121,.089,-.012],[.701,.111,.084,-.012],[.754,.104,.079,-.013],
      [.801,.105,.080,-.012],[.836,.111,.084,-.010],[.870,.126,.084,-.010],[.902,.143,.080,-.010],
      [.931,.151,.077,-.009],[.954,.133,.066,-.007],[.975,.107,.055,-.006],[.996,.054,.043,-.006]],
    btm:.011,neckY:.007,neckSpread:.013,fore:.24,width:.015,upper:.012,cuff:.010,under:true},
  // Broad close-knit boat neck, exact six white bars and one thin yellow
  // accent, longer darted cuff and distinct sailor pocket.
  navy:{name:'Navy Striped LS',base:NAVY,arm:NAVY,trim:NAVY_DARK,skew:.86,low:.650,near:1.001,
    cut:[[.647,.129,.088,-.013],[.653,.128,.087,-.013],[.681,.125,.085,-.014],[.719,.118,.080,-.014],
      [.763,.114,.079,-.012],[.810,.114,.080,-.012],[.850,.118,.080,-.011],[.878,.125,.080,-.010],
      [.904,.142,.077,-.009],[.931,.153,.073,-.008],[.950,.147,.062,-.008],[.972,.116,.053,-.007],
      [.990,.074,.046,-.006],[1.002,.062,.044,-.006]],
    btm:.006,neckY:.0065,neckSpread:.026,fore:.965,width:.0115,upper:.014,cuff:.004,striped:true},
  dusk:{name:'Duskwave Tee',base:GRAD_MID,arm:GRAD_TOP,trim:GRAD_TOP,skew:.92,low:.662,near:.999,
    cut:[[.662,.131,.086,-.013],[.676,.130,.090,-.013],[.701,.123,.088,-.013],[.731,.116,.082,-.013],
      [.767,.110,.082,-.012],[.813,.111,.085,-.012],[.850,.117,.085,-.012],[.881,.130,.080,-.010],
      [.908,.143,.078,-.009],[.937,.148,.075,-.009],[.962,.123,.060,-.008],[.986,.077,.046,-.006],[.999,.055,.043,-.006]],
    btm:.006,neckY:.0068,neckSpread:.016,fore:.293,width:.013,upper:.013,cuff:.011,gradient:true},

};
const cloth=(B,g,color,w=teeWeights,part=PART.hem,m=MC.jersey)=>B.add(g,{ex:CS.white,color,weights:w,uv:true,v3:[part,m,0]});
const axial=(v,k)=>Math.sign(v)*Math.abs(v)**k;
const out=(p,o)=>o.set(0,p.y,-.010);
const unitOut=p=>new V(p.x,0,p.z+.010).normalize();
function profile(c,y){
  const m=c.cut;let k=0;while(k<m.length-2&&m[k+1][0]<y)k++;
  const a=m[k],b=m[k+1],q=U((y-a[0])/(b[0]-a[0]));
  return [mix(a[1],b[1],q),mix(a[2],b[2],q),mix(a[3],b[3],q)];
}
function fabric(c,a,y,r=0){
  const [w,d,z]=profile(c,y),s=sin(a),h=cos(a);
  const drip=c.btm*e(c.low+.093,c.low,y)*(1-Math.abs(h)**1.2);
  const top=e(.938,c.near,y);
  const neck=s*s*-c.neckSpread*.13+((h>0?c.neckSpread:c.neckSpread*.41)*h*h);
  const lower=e(.777,c.low+.008,y), fold=.0014*sin(a*6+y*38)*e(.895,.75,y)*(.61+.39*Math.sin(23*y));
  // These new cuts hang outside the unchanged trousers as the hips flex.
  // Use their own physical shirt ease, not scaling or moving the trousers.
  const easeWidth=lower*(c.under?.020:.016), easeDepth=lower*(c.under?.029:.027);
  return new V(axial(s,c.skew)*(w+r+fold+easeWidth),y+drip-top*neck,z+axial(h,c.skew)*(d+r+fold+easeDepth));
}
const STRIPE_Y=[.707,.735,.765,.795,.825,.855,.885];
function torsoColor(c,y,a) {
  if(c.gradient){
    return y>.761?GRAD_MID.clone().lerp(GRAD_TOP,e(.761,.918,y))
      :GRAD_LOW.clone().lerp(GRAD_MID,e(.703,.773,y));
  }
  if(c.raglan){
    const edge=(.79-.40*e(.868,.995,y))*e(.823,.900,y);
    const outside=e(edge-.04,edge+.045,Math.abs(sin(a))); 
    return BLANK.clone().lerp(RED,outside*e(.835,.909,y));
  }
  if(!c.striped)return c.base;
  for(let i=0;i<STRIPE_Y.length;i++)if(Math.abs(STRIPE_Y[i]-y)<(i===0?.0043:.0062))return i===0?YELLOW:WHITE;
  return NAVY;
}
function sewnPanel(B,c,lv){
  const circle=(lv===0?16:lv>=3?48:32), n=c.striped?(lv===0?12:lv>=3?32:16):circle;
  const jaw=c.striped?(lv===0?1:lv>=3?3:2):(lv===0?1:lv>=3?5:3);
  const low=c.cut[0][0],high=c.cut.at(-1)[0],theta=i=>TAU*i/n;
  const armStart=c.striped?.899:.874,armEnd=c.striped?.959:.976;
  const edges=[n/4,3*n/4].map(a=>[a-jaw,a+jaw]);
  let ys=lv===0?[low,.677,.733,.79,.839,.874,.924,.952,.976,high]:c.cut.map(r=>r[0]);
  if(c.striped)ys=ys.filter(y=>y<.697||y>.9);
  if(c.striped && lv===0) ys=ys.filter(y=>y<=.695||y>=.959);
  ys=[...new Set([armStart,armEnd,...ys,...(c.striped?(lv===0?STRIPE_Y.filter((_,i)=>i%2===0):STRIPE_Y).flatMap((y,i)=>{
    const w=i===0?.0043:.0062;
    return lv===0?[y-w-.0015,y,y+w+.0015]:[y-w-.0012,y-w+.0005,y+w-.0005,y+w+.0012];
  }):[])])].sort((a,b)=>a-b);
  const j0=ys.indexOf(armStart),j1=ys.indexOf(armEnd);
  const rows=ys.map(y=>Array.from({length:n},(_,i)=>fabric(c,theta(i),y)));
  for(const [a,b] of edges)for(let j=j0;j<=j1;j++)for(let i=a;i<=b;i++){
    if(j!==j0&&j!==j1&&i!==a&&i!==b)continue;
    const u=(i-(a+b)/2)/jaw,t=(ys[j]-armStart)/(armEnd-armStart);
    rows[j][i].y+=(1-2*t)*.005*u*u-.0072*e(.2,1,t)*(1-.15*Math.abs(u));
    rows[j][i].z*=1-.085*u*u;
  }
  const g=gridGeo(rows,{wrapU:true,outward:out,uv:(i,j)=>[theta(i)/TAU,ys[j]],
    skip:(i,j)=>j>=j0&&j<j1&&edges.some(([a,b])=>i>=a&&i<b)});
  const UV=g.getAttribute('uv');
  const op=([a,b])=>{
    const p=[],ix=[];
    const take=(j,i)=>{p.push(rows[j][i]);ix.push(j*(n+1)+i);};
    for(let i=a;i<b;i++)take(j0,i);
    for(let j=j0;j<j1;j++)take(j,b);
    for(let i=b;i>a;i--)take(j1,i);
    for(let j=j1;j>j0;j--)take(j,a);
    return {p,ix};
  };
  for(const [i,side] of ['L','R'].entries())bladeSleeve(B,c,side,op(edges[i]),g,lv);
  cloth(B,g,(_,i)=>torsoColor(c,UV.getY(i),UV.getX(i)*TAU));
  const hem=rows[0];
  const roll=gridGeo([hem,hem.map(p=>p.clone().addScaledVector(unitOut(p),-.001).add(new V(0,-.001,0))),
    hem.map(p=>p.clone().addScaledVector(unitOut(p),-.004).add(new V(0,.004,0)))],{wrapU:true,outward:out});
  cloth(B,roll,c.gradient?GRAD_LOW:c.base);
  if(c.under){
    const under=gridGeo([hem.map(p=>p.clone().addScaledVector(unitOut(p),-.002).add(new V(0,.001,0))),
      hem.map(p=>p.clone().addScaledVector(unitOut(p),-.004).add(new V(0,-.010,0))),
      hem.map(p=>p.clone().addScaledVector(unitOut(p),-.008).add(new V(0,-.011,0)))],{wrapU:true,outward:out});
    cloth(B,under,BURGUNDY);
  }
  const N=rows.at(-1), stand=[N];
  const widths=lv===0?[[.001,.005],[-.006,.003],[-.008,-.003]]:
    [[.0014,.004],[-.0013,c.neckY],[-.005,c.neckY-.001],[-.008,.003],[-.0087,-.004]];
  for(const [w,h] of widths)stand.push(N.map(p=>p.clone().addScaledVector(unitOut(p),w).add(new V(0,h,0))));
  cloth(B,gridGeo(stand,{wrapU:true,outward:out}),c.raglan?RED:c.trim,teeWeights,PART.collar,MC.rib);

  return { n,rows,ys };

}
function blendArm(A,side,a,x){
  const back=P(-sin(a)), wf=e(A.sE-mix(.014,.022,back),A.sE+mix(.014,.030,back),x), wh=e(A.sW-.011,A.sW+.013,x);
  return [['uArm'+side,1-wf],['fArm'+side,wf*(1-wh)],['hand'+side,wf*wh]];
}
const STRIPE_ARM=[.501,.573,.646,.719,.791,.861,.925];
function bladeSleeve(B,c,side,op,shell,lv) {
  const A=armSpec(side), n=op.p.length,f={}, sign=side==='L'?1:-1,theta=i=>sign*(1.78+i*TAU/n);
  const end=A.sW*c.fore,nativeEnd=c.under?A.sW*.95:end;
  const upper=lv===0?[.022,.064,.111]:[.017,.031,.058,.083,.104];
  const xs=[...upper,...(c.under?[]:c.striped?[.153,.211]:[.133,.160,.184,A.sE-.015,A.sE,A.sE+.018,A.sE+.036])].filter(x=>x<end-.009);
  for(const ratio of (c.striped?(lv===0?STRIPE_ARM.filter((_,i)=>i%2===0):STRIPE_ARM):[.63,.75,.87])) {
    const x=A.sW*ratio;
    if(x<end-.006 && (!c.striped || lv===0))xs.push(x);
    if(c.striped)xs.push(...(lv===0?[-.0215,.0215]:[-.0235,-.0182,.0182,.0235]).map(v=>x+A.sW*v));
  }
  const tip=[end-.005,end,end+.001,end-.004];
  xs.push(...tip);
  const body=xs.slice(0,-4).filter(x=>x>0&&x<end-.006).sort((a,b)=>a-b).filter((x,i,z)=>i===0||x-z[i-1]>.0015).concat(tip);
  const ring=(x,off,from=null)=>Array.from({length:n},(_,i)=>{
    const a=theta(i),[u,v]=A.sec(a,x),r=Math.hypot(u,v),k=1+(off+.0014*sin(a*3+x*87)*e(.02,.08,x))/r;
    A.path.at(x,f);
    const p=f.C.clone().addScaledVector(f.l,u*k).addScaledVector(f.f,v*k);
    return from?p.lerp(from[i],.14):p;
  });
  const centers=(seq)=>(p,o)=>{
    let min=Infinity;for(const x of seq){A.path.at(x,f);const v=f.C.distanceToSquared(p);if(v<min){min=v;o.copy(f.C);}}
  };
  const rows=[op.p,...body.map((x,i)=>{
    const r=mix(c.upper,c.width,e(.054,end-.023,x));
    return ring(x,i>=body.length-4? r-(i>=body.length-2?.005:.0015):r);
  })];
  const X=[0,...body];
  const g=gridGeo(rows,{wrapU:true,outward:centers(body),uv:(i,j)=>[i/n,X[j]]});
  const N=shell.getAttribute('normal'),M=g.getAttribute('normal');
  for(let i=0;i<n;i++){
    const k=op.ix[i],v=new V().fromBufferAttribute(N,k).add(new V().fromBufferAttribute(M,i)).normalize();
    N.setXYZ(k,v.x,v.y,v.z);M.setXYZ(i,v.x,v.y,v.z);
    if(i===0)M.setXYZ(n,v.x,v.y,v.z);
  }
  const weight=(p,i)=>{const j=Math.floor(i/(n+1)),u=i%(n+1);return j?blendArm(A,side,theta(u),X[j]):teeWeights(p);};
  const dye=(_,i)=>{
    const j=Math.floor(i/(n+1)),x=X[j];
    if(c.striped) {
      for(let b=0;b<STRIPE_ARM.length;b++)if(Math.abs(x/A.sW-STRIPE_ARM[b])<.021)return b===6?YELLOW:WHITE;
      return j>=X.length-3?NAVY_DARK:NAVY;
    }
    return j>=X.length-2?c.trim:c.arm;
  };
  cloth(B,g,dye,weight,PART.sleeve);
  if(!c.under)return;
  const starts=end-.009, inner=[starts,starts+.010,.146,.174,A.sE-.018,A.sE,A.sE+.026,.274,.310,.355,nativeEnd-.009,nativeEnd,nativeEnd+.001,nativeEnd-.005]
    .filter((x,i,z)=>x>=starts&&(i>=z.length-4||x<nativeEnd-.010));
  const innerRows=inner.map((x,i)=>ring(x,.0062+(i>=inner.length-2?-.0016:0)));
  const lining=gridGeo(innerRows,{wrapU:true,outward:centers(inner),uv:(i,j)=>[i/n,inner[j]]});
  cloth(B,lining,BURGUNDY,(_,i)=>blendArm(A,side,theta(i%(n+1)),inner[Math.floor(i/(n+1))]),PART.sleeve);
}
// Diplomatic outlined source lettering, own hand-drawn segmented paths
// attached to the physical front/back/small label.
const GLYPHS=[
 [[0,.8],[.40,.93],[.54,.74],[.22,.63],[.17,.48],[.48,.44],[.44,.10],[0,.11]],
 [[.59,.85],[1.05,.86],[1.12,.71],[.83,.58],[.76,.44],[1.10,.40],[1.06,.11],[.62,.12],[.63,.40],[.89,.47],[.62,.58]],
 [[1.25,.11],[1.66,.12],[1.66,.67],[1.45,.68],[1.47,.87],[1.66,.89],[1.67,.93],[1.29,.9],[1.23,.61]],
 [[1.79,.14],[2.17,.15],[2.21,.86],[2.07,.92],[1.81,.84]],
];
const BAR=[[-.50,-.50],[.50,-.50],[.50,.50],[-.50,.50]];
function clip(poly,x,y,z){
  const dist=p=>(y.x-x.x)*(p.y-x.y)-(y.y-x.y)*(p.x-x.x);
  const out=[];
  for(let i=0;i<poly.length;i++){
    const p=poly[i],q=poly[(i+1)%poly.length],a=dist(p),b=dist(q);
    if(a>=-1e-8)out.push(p);
    if((a>=-1e-8)!==(b>=-1e-8))out.push(p.clone().lerp(q,a/(a-b)));
  }
  return out;
}
function applique(B,c,draw,x0,y0,w,h,color,z=.0016) {
  const P=[],I=[],UV=[],rest=[],normal=[],ids=new Map();
  const {n,rows,ys}=c.page; const da=TAU/n, Y=rows.length-1;
  const link=(p,q,r,pp,qq,rr)=>{
    let nrm=qq.clone().sub(pp).cross(rr.clone().sub(pp)).normalize();
    if(nrm.dot(unitOut(pp))<0)nrm.negate();
    return (uv)=>{
      const a=((uv.x-p.x)*(r.y-p.y)-(uv.y-p.y)*(r.x-p.x))/((q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x));
      const b=((q.x-p.x)*(uv.y-p.y)-(q.y-p.y)*(uv.x-p.x))/((q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x));
      const pt=pp.clone().multiplyScalar(1-a-b).addScaledVector(qq,a).addScaledVector(rr,b);
      const v=unitOut(pt);
      const key=Math.round(uv.x*1048576)+':'+Math.round(uv.y*1048576);
      if(ids.has(key))return ids.get(key);
      const i=rest.length;ids.set(key,i);rest.push(pt);P.push(...pt.clone().addScaledVector(v,.00045+z*.19).toArray());normal.push(...nrm.toArray());UV.push(uv.x,uv.y);
      return i;
    };
  };
  for(const loop of draw){
    const shape=loop.map(([x,y])=>new T.Vector2(x0+x*w,y0+y*h));
    for(const tri of T.ShapeUtils.triangulateShape(shape,[])){
      const S=tri.map(i=>shape[i]),xL=Math.floor(Math.min(...S.map(p=>p.x))/da),xR=Math.floor(Math.max(...S.map(p=>p.x))/da);
      const yL=Math.min(...S.map(p=>p.y)),yR=Math.max(...S.map(p=>p.y));
      for(let j=0;j<Y;j++)if(ys[j]<=yR&&ys[j+1]>=yL)for(let i=xL;i<=xR;i++){
        const v=((i%n)+n)%n,z=(v+1)%n;
        const a=new T.Vector2(i*da,ys[j]),b=new T.Vector2(i*da+da,ys[j]),d=new T.Vector2(i*da,ys[j+1]),e=new T.Vector2(i*da+da,ys[j+1]);
        for(const [p,q,r,pp,qq,rr] of [
          [a,b,e,rows[j][v],rows[j][z],rows[j+1][z]],[a,e,d,rows[j][v],rows[j+1][z],rows[j+1][v]],
        ]){
          const polygon=clip(clip(clip(S,p,q),q,r),r,p);
          if(polygon.length<3)continue;
          const project=link(p,q,r,pp,qq,rr),placed=polygon.map(project),k=placed[0];
          for(let f=1;f<polygon.length-1;f++){
            const k1=placed[f],k2=placed[f+1];if(k===k1||k1===k2||k===k2)continue;
            const orig=new V().fromArray(P,k*3);
            const cross=new V().fromArray(P,k1*3).sub(orig).cross(new V().fromArray(P,k2*3).sub(orig));
            if(cross.lengthSq()<1e-15)continue;
            if(cross.dot(new V().fromArray(normal,k*3))>0)I.push(k,k1,k2);else I.push(k,k2,k1);
          }
        }
      }
    }
  }
  if(!I.length)return;
  const G=new T.BufferGeometry();G.setIndex(I);G.setAttribute('position',new T.Float32BufferAttribute(P,3));
  G.setAttribute('uv',new T.Float32BufferAttribute(UV,2));G.setAttribute('normal',new T.Float32BufferAttribute(normal,3));
  cloth(B,G,color,(_,i)=>teeWeights(rest[i]));
}
function nameplate(B,c){
  const x=.46,y=c.raglan?.703:.693, rot=c.raglan?.14:.26;
  const tilted=shape=>shape.map(([u,v])=>[u+v*rot,v-u*rot*.83]);
  applique(B,c,[tilted(BAR)],x,y,.19,.025,c.raglan?BLACK:PURPLE,.004);
  applique(B,c,[tilted(c.raglan?[[-.34,-.27],[.26,-.21],[.36,.21],[-.29,.22]]:[[-.31,-.02],[-.09,-.29],[.31,-.22],[.24,.23],[-.07,.26]])],x,y,.18,.023,WHITE,.0048);
}
function zekkoArt(B,c,lv) {
  const diamond=[[-.5,0],[0,-.53],[.5,0],[0,.53]],inner=diamond.map(([x,y])=>[x*.91,y*.92]);
  const logos=GLYPHS.map(path=>path.map(([u,v])=>[u*.33-.351,v*.63-.31]));
  if(lv>0){
    applique(B,c,[diamond],0,.899,.80,.074,BLACK,.0032);
    applique(B,c,[inner],0,.899,.80,.074,WHITE,.0037);
    applique(B,c,[[[-.29,.18],[.29,.18],[0,.47]],[[-.26,-.18],[0,-.47],[.26,-.18]]],0,.899,.8,.074,P_RED,.0042);
    applique(B,c,logos,0,.901,.8,.041,BLACK,.0047);
    applique(B,c,logos,Math.PI,.938,.71,.040,BLACK,.004);
    nameplate(B,c);
  }else{
    applique(B,c,[diamond],0,.898,.81,.073,BLACK,.0087);
    applique(B,c,[inner],0,.898,.81,.073,WHITE,.0092);
    applique(B,c,logos,0,.899,.81,.041,BLACK,.0114);
  }
}
function layeredArt(B,c,lv){
  const logos=GLYPHS.map(path=>path.map(([u,v])=>[u*.40-.436+(v-.5)*.06,v*.78-.42+Math.sin(u*1.1)*.14]));
  for(const theta of lv===0?[0]:[0,Math.PI]){
    applique(B,c,logos,theta,.917,1.11,.058,LETTER,.0067);
    const inside=logos.map(path=>path.map(([u,v])=>[u*.985+.005,v*.853+.011]));
    applique(B,c,inside,theta,.918,1.10,.056,BLUE,.0076);
    if(lv>0)applique(B,c,inside.map(path=>path.map(([u,v])=>[u,v*.52-.13])),theta,.917,1.088,.050,PALE_BLUE,.0081);
  }
  if(lv>0){
    applique(B,c,[[[-.40,-.20],[-.33,.40],[.01,.45],[.21,.50],[.31,.17],[.47,.27],[.39,-.29],[.07,-.47],[-.23,-.37]]],
      Math.PI,.838,.41,.046,BACK_YELLOW,.004);
    applique(B,c,[[[-.28,-.23],[-.45,.11],[-.1,.35],[.37,.32],[.27,-.19],[.02,-.35]]],
      Math.PI,.841,.35,.033,P_RED,.0047);
    nameplate(B,c);
  }
}
function navalPocket(B,c,lv){
  const columns=lv===0?3:8,n=columns+1;
  const y=[.843,.849,.862,.870,.876,.883,.896,.907],A=.33,W=.32;
  const rows=y.map((a,j)=>Array.from({length:n},(_,i)=>{
    const t=i/columns;
    const u=A+W*(t-.5)*(j<2?.73:1);
    return fabric(c,u,a+.004*(t-.5),.0030+.0032*Math.sin(Math.PI*t));
  }));
  const g=gridGeo(rows,{wrapU:false,outward:out,uv:(i,j)=>[i/columns,y[j]]});
  const UV=g.getAttribute('uv');
  cloth(B,g,(p,i)=>[0,2,4,6,7].includes(Math.floor(i/n))?torsoColor(c,UV.getY(i)+.007,A):NAVY);
  if(lv>0) {
    const yellow=C('#5eb5d0');
    applique(B,c,[BAR],-1.14,.697,.125,.034,yellow,.0043);
    applique(B,c,[[[-.2,-.4],[.02,-.4],[.14,.44],[-.03,.43]]],-1.14,.697,.124,.032,WHITE,.005);
  }
}
export function addZekkoBaseballLS(B,lv){const def=DEF.zekko,c={...def,page:sewnPanel(B,def,lv)};zekkoArt(B,c,lv);}
export function addWhiteLayeredLS(B,lv){const def=DEF.layered,c={...def,page:sewnPanel(B,def,lv)};layeredArt(B,c,lv);}
export function addNavyStripedLS(B,lv){const def=DEF.navy,c={...def,page:sewnPanel(B,def,lv)};navalPocket(B,c,lv);}

function stroke(points,width){
  const p=points.map(([x,y])=>new T.Vector2(x,y));
  const edge=s=>p.map((q,i)=>{
    const a=p[Math.max(i-1,0)],b=p[Math.min(i+1,p.length-1)],v=b.clone().sub(a).normalize();
    return [q.x-s*v.y*width,q.y+s*v.x*width];
  });
  return [...edge(1),...edge(-1).reverse()];
}
function duskArt(B,c,lv){
  // Original vector brush strokes established against the exact diagonal
  // signature, including the two low punctuation dots and warm hem seal.
  const paths=[
    [[-.53,-.21],[-.44,.36],[-.40,.44],[-.35,.43],[-.414,.051],[-.449,-.19]],
    [[-.407,-.13],[-.293,.33],[-.246,.50],[-.190,.55],[-.154,.52],[-.166,.43],[-.28,.231],[-.24,.203],
      [-.176,.23],[-.116,.211],[-.115,.15],[-.162,.064],[-.229,-.004],[-.309,-.048],[-.397,-.029]],
    [[-.058,-.026],[-.067,.045],[-.002,.153],[.069,.196],[.139,.185],[.156,.122],[.112,.057],[.047,.046],
      [.078,.086],[.181,.227],[.234,.42],[.292,.56],[.344,.58],[.347,.512],[.252,.225],[.214,.136]],
    [[.28,.102],[.366,.299],[.423,.537],[.476,.58],[.518,.541],[.489,.396],[.455,.219],[.464,.191],
      [.536,.215],[.627,.272],[.694,.314],[.723,.287],[.646,.217]],
    [[-.571,-.301],[-.445,-.264],[-.216,-.144],[.034,-.039],[.263,.07],[.465,.166],[.672,.265],[.737,.29]],
  ];
  const outline=paths.map((p,i)=>stroke(p,i===4?.036:.032));
  applique(B,c,outline,0,.887,.96,.103,PALE_BLUE,.0065);
  if(lv>0){
    applique(B,c,paths.map((p,i)=>stroke(p,i===4?.017:.013)),0,.887,.96,.103,GRAD_MID,.0078);
    const circle=(u,v,r)=>Array.from({length:10},(_,i)=>[u+r*cos(i*TAU/10),v+r*sin(i*TAU/10)]);
    applique(B,c,[circle(.353,-.093,.056),circle(.51,-.055,.048)],0,.887,.96,.103,PALE_BLUE,.0067);
    applique(B,c,[circle(.353,-.093,.024),circle(.51,-.055,.019)],0,.887,.96,.103,GRAD_MID,.0079);
    const tag=[
      [circle(0,0,.42),GRAD_ACCENT,.0045],
      [circle(0,0,.31),GRAD_LOW,.0051],
      [[[-.27,-.11],[-.17,.24],[.07,.11],[.28,.23],[.21,-.13],[.05,-.22],[-.15,-.18]],GRAD_ACCENT,.0058],
    ];
    for(const [p,k,z] of tag)applique(B,c,[p],-.55,.701,.19,.025,k,z);
  }
}
export function addDuskwaveTee(B,lv){const def=DEF.dusk,c={...def,page:sewnPanel(B,def,lv)};duskArt(B,c,lv);}
