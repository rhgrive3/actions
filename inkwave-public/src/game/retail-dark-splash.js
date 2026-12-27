// Dark Splash Shirt (スミコボシシャツ): construct all fabric from blank
// bespoke patterns referencing the verified retail S3 left/rear and shop
// garment views. The short cape is a separate, split, physical layer.
import * as T from 'three';
import { CS, MC, PART } from './character-mats.js';
import { gridGeo } from './character-geo.js';
import { armSpec, teeWeights } from './character-outfit.js';

const V=T.Vector3, TAU=2*Math.PI, C=v=>new T.Color(v), clamp=x=>Math.min(1,Math.max(0,x));
const mix=(a,b,t)=>a+(b-a)*t;
const E=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};
const POS=x=>Math.max(0,x);
const BLACK=C('#242622'), CHAR=C('#2a2b26'), DARK=C('#191c19'), LINE=C('#42433a'), INK=C('#c2bcb0'), SHADOW=C('#151917');
const draw=(B,g,color,w=teeWeights,part=PART.hem)=>B.add(g,{ex:CS.white,color,weights:w,uv:true,v3:[part,MC.twill,0]});
const orient=(p,o)=>o.set(0,p.y,-.009);
const CAP_Y=[
 [.614,.146,.114,-.013],[.632,.151,.113,-.011],[.656,.147,.111,-.012],[.679,.140,.108,-.013],
 [.704,.128,.101,-.014],[.740,.118,.089,-.013],[.775,.115,.087,-.013],[.813,.117,.088,-.013],
 [.848,.128,.085,-.011],[.878,.142,.080,-.009],[.912,.153,.075,-.008],[.938,.151,.070,-.008],
 [.954,.122,.061,-.008],[.980,.090,.048,-.006],[1.003,.052,.040,-.004],
];
function point(a,[y,w,d,z]){
  const s=Math.sin(a),c=Math.cos(a),bottom=E(.707,.614,y), drape=.027*bottom*(Math.abs(s)**2)+.0044*Math.sin(6*a+62*y)*bottom;
  const lip=E(.952,1.003,y)*.019*POS(c)**3;
  return new V(Math.sign(s)*(Math.abs(s)**.82)*w,y+drape-lip-.019*bottom*POS(-c)**2.8,z+(Math.sign(c)*(Math.abs(c)**.79))*d);
}
function patterned(B,g,cape=false,w){
  const uv=g.getAttribute('uv');
  return draw(B,g,(_,i)=>{
    const u=uv.getX(i), v=uv.getY(i), black=E(.78,1,Math.sin(u*61+v*97)*Math.cos(u*44-v*31));
    return (cape?CHAR:BLACK).clone().lerp(SHADOW,.31*black);
  },w);
}
// White marks are actual crisp mesh islands mapped to the *emitted* fabric triangles, not smeared across a low
// resolution vertex grid or baked into a copied image. Bind each print vertex at its physical cloth contact.
const FRONT_LINE=[
 [.850,.126,.020],[.879,.139,.016],[.908,.196,.010],[.938,.280,.008],
 [.975,.329,.012],[1.010,.423,.015],[1.046,.458,.010],[1.082,.508,.007],[1.128,.547,.011],[1.154,.517,.006],
];
const BACK_LINE=[
 [.351,.198,.007],[.382,.167,.006],[.418,.208,.009],[.455,.263,.008],
 [.494,.326,.006],[.538,.380,.008],[.574,.423,.006],[.609,.472,.009],[.655,.556,.005],
];
const WHITE_SPOTS=[
 [.858,.134,.018,.035],[.865,.218,.011,.029],[.910,.084,.014,.022],[.916,.364,.008,.019],
 [.906,.438,.010,.017],[.898,.510,.007,.014],[.953,.646,.006,.015],[.961,.675,.007,.018],
 [.951,.733,.005,.010],[.959,.771,.006,.011],[.991,.586,.006,.011],
 [.122,.198,.019,.039],[.144,.170,.014,.021],[.145,.278,.010,.031],[.187,.339,.012,.020],
 [.231,.249,.010,.033],[.254,.172,.009,.018],[.335,.168,.019,.037],[.381,.120,.013,.024],
 [.403,.238,.008,.015],[.397,.291,.009,.016],[.382,.372,.008,.018],[.364,.438,.010,.022],
 [.413,.448,.011,.022],[.430,.539,.008,.014],[.521,.252,.010,.015],[.549,.083,.015,.022],
 [.557,.127,.009,.014],[.617,.342,.010,.017],[.657,.247,.012,.022],[.699,.233,.007,.015],
 [.722,.313,.012,.022],[.762,.232,.018,.024],[.803,.188,.014,.023],[.847,.271,.008,.018],
];
function paintMesh(B,g,n,m,level,weights=teeWeights,cape=false){
  const P=g.getAttribute('position'), N=g.getAttribute('normal');
  const XYZ=[],NRM=[],UV=[],IX=[],contacts=[],colors=[];
  const white=C('#d5cfc0'), bright=C('#eae3d5'), gray=C('#b6ad9f');
  function vertex(u,v,c){
    u=cape?clamp(u):(u+1)%1;v=clamp(v);
    const x=u*n,y=v*m, i=Math.min(n-1,Math.floor(x)),j=Math.min(m-1,Math.floor(y)),u0=x-i,v0=y-j, a=j*(n+1)+i;
    const n0=a+(n+1),p0=a+1,n1=n0+1;
    const abc=u0>=v0?[[a,1-u0],[p0,u0-v0],[n1,v0]]:[[a,1-v0],[n1,u0],[n0,v0-u0]];
    const pt=new V(), normal=new V(), tmp=new V();
    for(const [k,f] of abc){
      pt.addScaledVector(tmp.fromBufferAttribute(P,k),f);
      normal.addScaledVector(tmp.fromBufferAttribute(N,k),f);
    }
    normal.normalize();
    const id=contacts.length; contacts.push(pt.clone());
    pt.addScaledVector(normal,.00088);
    XYZ.push(pt.x,pt.y,pt.z); NRM.push(normal.x,normal.y,normal.z); UV.push(u,v); colors.push(c);
    return id;
  }
  function tri(a,b,c){
    const at=(arr,i)=>new V(arr[3*i],arr[3*i+1],arr[3*i+2]);
    const p=at(XYZ,a),normal=at(NRM,a),u=at(XYZ,b).sub(p),v=at(XYZ,c).sub(p);
    if(u.cross(v).dot(normal)<0)IX.push(a,c,b);
    else IX.push(a,b,c);
  }
  function stroke(line){
    const list=[];
    for(let i=0;i<line.length-1;i++){
      const a=line[i],b=line[i+1],len=level===0?1:Math.min(3,Math.max(1,Math.ceil(Math.abs(a[0]-b[0])*n)));
      for(let t=0;t<len;t++)list.push(a.map((w,k)=>mix(w,b[k],t/len)));
    }
    list.push(line.at(-1));
    let last=null;
    for(const [i,[u,v,wide]] of list.entries()){
      const before=list[Math.max(0,i-1)],after=list[Math.min(list.length-1,i+1)];
      const du=after[0]-before[0],dv=after[1]-before[1],l=Math.hypot(du*2,dv)||1;
      const x=-dv/l*wide*.53,y=du*2/l*wide;
      const next=[vertex(u-x,v-y,white),vertex(u+x,v+y,bright)];
      if(last){tri(last[0],next[0],last[1]);tri(last[1],next[0],next[1]);}
      last=next;
    }
  }
  function stain(u,v,rx,ry,i){
    const sides=level===0?5:level<3?6:8, c=i%3===0?bright:white;
    const center=vertex(u,v,c), edge=[];
    for(let j=0;j<sides;j++){
      const a=j*TAU/sides, f=1+.19*Math.sin(3*a+i*1.73)+.095*Math.cos(5*a-i*.58);
      edge.push(vertex(u+rx*f*Math.cos(a),v+ry*f*Math.sin(a),j%3?c:gray));
    }
    for(let j=0;j<sides;j++)tri(center,edge[j],edge[(j+1)%sides]);
  }
  if(cape){
    if(level===0)return;
    [[.36,.14,.006,.028],[.39,.20,.004,.014],[.56,.16,.007,.025],[.61,.115,.005,.01],[.68,.30,.006,.02]]
      .forEach((p,i)=>stain(...p,i));
  } else{
    stroke(FRONT_LINE);stroke(BACK_LINE);
    const spots=level===0?[0,13,19,23,27,32].map(i=>WHITE_SPOTS[i]):
      level===1?[0,1,2,4,6,9,11,12,13,15,16,19,21,23,26,27,29,32].map(i=>WHITE_SPOTS[i]):WHITE_SPOTS;
    spots.forEach((p,i)=>stain(...p,i));
  }
  const geo=new T.BufferGeometry();
  for(const [name,b,size] of [['position',XYZ,3],['normal',NRM,3],['uv',UV,2]])
    geo.setAttribute(name,new T.Float32BufferAttribute(b,size));
  geo.setIndex(IX);
  B.add(geo,{ex:CS.white,color:(_,i)=>colors[i],weights:(_,i)=>weights(contacts[i]),uv:true,v3:[PART.none,MC.print,0]});
}
function shell(B,lv){
  const n=[16,24,32,52,52][lv], half=[1,2,3,5,5][lv];
  const opened=lv===0?[0,4,6,8,9,10,12,14]:lv===1?[0,1,3,4,6,8,9,10,11,12,14]:CAP_Y.map((_,i)=>i);
  const rows=opened.map(j=>Array.from({length:n},(_,i)=>point(i*TAU/n,CAP_Y[j])));
  const lo=opened.indexOf(9),hi=opened.indexOf(12), windows=[n/4,3*n/4].map(i=>[i-half,i+half]);
  const g=gridGeo(rows,{wrapU:true,outward:orient,skip:(i,j)=>j>=lo&&j<hi&&windows.some(([a,b])=>i>=a&&i<b)});
  const collarTop=rows.at(-1);
  const arms=[];
  for(const [i,[a,b]] of windows.entries()){
    const sew=[],idx=[];
    const x=(j,k)=>{sew.push(rows[j][k]);idx.push(j*(n+1)+k);};
    for(let k=a;k<b;k++)x(lo,k);
    for(let j=lo;j<hi;j++)x(j,b);
    for(let k=b;k>a;k--)x(hi,k);
    for(let j=hi;j>lo;j--)x(j,a);
    arms.push({sew,idx,side:i===0?'L':'R'});
  }
  const ring=rows[0],inside=ring.map(p=>p.clone().multiply(new V(.97,1,.949)).add(new V(0,.004,0)));
  draw(B,gridGeo([ring,inside],{wrapU:true,outward:orient}),SHADOW);
  for(const {sew,idx,side} of arms)sleeve(B,side,sew,idx,g,lv);
  patterned(B,g);
  paintMesh(B,g,n,rows.length-1,lv);
  return collarTop;
}
function sleeve(B,side,sew,idx,shell,lv){
  const n=sew.length,A=armSpec(side),f={},sx=side==='L'?1:-1,end=A.sE*.64;
  const us=lv===0?[.022,.070,end-.008,end,end-.004]:lv===1?[.017,.039,.072,.092,end-.008,end,end-.006]:
    lv===2?[.017,.032,.072,.092,end-.015,end-.004,end,end-.006]:[.017,.030,.049,.072,.092,end-.015,end-.004,end,end-.006];
  const rows=[sew];
  for(let j=0;j<us.length;j++){
    const x=us[j];A.path.at(x,f);
    rows.push(Array.from({length:n},(_,i)=>{
      const t=sx*(1.79+TAU*i/n),[a,b]=A.sec(t,x);
      const r=Math.hypot(a,b),d=mix(.015,.012,E(.036,end,x))+(j===us.length-1?-.004:0),k=1+d/r;
      return f.C.clone().addScaledVector(f.l,a*k).addScaledVector(f.f,b*k);
    }));
  }
  const g=gridGeo(rows,{wrapU:true,outward:(p,o)=>{
    const x=clamp((A.sh.y-p.y)/(A.sh.y-A.wr.y))*A.sW;A.path.at(x,f);o.copy(f.C);
  }});
  const M=g.getAttribute('normal'),N=shell.getAttribute('normal');
  for(let i=0;i<n;i++){
    const k=idx[i],u=new V().fromBufferAttribute(M,i).add(new V().fromBufferAttribute(N,k)).normalize();
    M.setXYZ(i,u.x,u.y,u.z);N.setXYZ(k,u.x,u.y,u.z);if(i===0)M.setXYZ(n,u.x,u.y,u.z);
  }
  patterned(B,g,true,(p,i)=>i<n+1?teeWeights(p):[['uArm'+side,1]]);
}
function collar(B,n,lv){
  const profile=lv===0?[[.010,.004],[.023,.001],[.001,-.006]]:
    lv===1?[[.010,.004],[.023,.001],[.022,-.005],[.001,-.006]]:[[.002,0],[.010,.004],[.023,.001],[.022,-.005],[.001,-.006]];
  const rows=[n,...profile.map(([h,t])=>n.map((p,j)=>{
    const a=TAU*j/n.length;return p.clone().add(new V(Math.sin(a)*t,h*(1-.4*POS(Math.cos(a))**6),Math.cos(a)*t));
  }))];
  draw(B,gridGeo(rows,{wrapU:true,outward:orient}),DARK,teeWeights,PART.collar);
}
function mantle(B,n,lv){
  const res=[16,24,32,46,46][lv];
  const ring=Array.from({length:res+1},(_,i)=>{
    const a=(i/res),j=Math.floor(a*n.length),t=a*n.length-j;
    return n[j%n.length].clone().lerp(n[(j+1)%n.length],t);
  });
  const edge=(i,v,h)=>{
    const a=i*TAU/res,c=Math.cos(a),s=Math.sin(a);
    const q=ring[i];
    const back=POS(-c), peak=back**22;                           // actual centre-back triangular opening
    const slit=(i===0||i===res)?.010*v*v:0;
    const front=POS(c), stay=front*E(.45,.87,Math.abs(s));
    const capacity=.164+.023*E(.27,1,Math.abs(s))+.007*back-.029*stay;
    const x=Math.sign(s)*(Math.abs(s)**.92)*capacity*v+q.x*(1-v);
    const hem=.879-.030*E(0,.55,back)+.094*peak+.083*front**3-.010*s*s+.013*stay;
    const y=mix(q.y+.014,hem,v)-.006*Math.sin(v*Math.PI)*s*s;
    const tip=.088+.029*back-.024*front**2-.010*stay;
    const z=mix(q.z+.004*c,-.008+Math.sign(c)*(Math.abs(c)**.98)*tip,v);
    return new V(x+(i===0?-slit:i===res?slit:0),y+h,z+.004*Math.sin(a*7)*v*v);
  };
  const rs=lv===0?[0,.52,1]:lv===1?[0,.28,.63,.89,1]:lv===2?[0,.22,.65,.82,.95,1]:[0,.22,.42,.65,.82,.95,1];
  const rows=rs.map(t=>Array.from({length:res+1},(_,i)=>edge(i,t,0)));
  const skin=(p)=>{
    // Wing sits on the shoulder, but follows clavicle rather than the
    // elbow. Long rear tail follows torso so it cannot rotate into ink tank.
    const s=p.x>=0?'L':'R', blend=E(.056,.183,Math.abs(p.x)) * (1-.27*E(-.047,-.100,p.z));
    return [['chest',1-blend*.78],['clav'+s,blend*.27],['uArm'+s,blend*.51]];
  };
  const closure=gridGeo(rows,{wrapU:false,outward:(p,o)=>o.set(0,p.y-.022,-.012),uv:(i,j)=>[i/res,1-rs[j]]});
  patterned(B,closure,true,skin);
  paintMesh(B,closure,res,rows.length-1,lv,skin,true);
  const edgeRing=rows.at(-1), fold=edgeRing.map((p,i)=>edge(i,.99,-.0024));
  const turn=gridGeo(lv===0?[edgeRing,fold]:[edgeRing,fold,fold.map((p,i)=>edge(i,.969,-.0027))],
    {wrapU:false,outward:(p,o)=>o.set(0,p.y-.026,-.012)});
  draw(B,turn,LINE,skin);
  // The retail left wing has a small round sewn pin. Keep it below the distant-detail threshold.
  if(lv>0){
    const t=Math.round(res*.285), mid=edge(t,.79,0), circum=edge(t+1,.79,0).sub(edge(t-1,.79,0)).normalize();
    const across=edge(t,.86,0).sub(edge(t,.70,0));
    across.addScaledVector(circum,-across.dot(circum)).normalize();
    const normal=new V().crossVectors(circum,across).normalize();
    if(normal.dot(new V(mid.x,mid.y-.914,mid.z))<0)normal.negate();
    const center=mid.clone().addScaledVector(normal,.0021), seg=lv>=3?10:7;
    const bead=Array.from({length:seg},(_,i)=>center.clone()
      .addScaledVector(circum,.0070*Math.cos(TAU*i/seg))
      .addScaledVector(across,.0070*Math.sin(TAU*i/seg)).addScaledVector(normal,-.0005));
    const badge=gridGeo([bead],{wrapU:true,poles:{start:center},outward:(p,o)=>o.copy(p).sub(normal),
      uv:(i)=>[i/seg,1]});
    draw(B,badge,INK,skin,PART.none);
  }
}
function cutAt(y,t,z){
  const i=CAP_Y.findIndex(r=>r[0]>y),l=CAP_Y[Math.max(0,i-1)],h=CAP_Y[Math.max(i,1)];
  const a=l.map((v,j)=>mix(v,h[j],clamp((y-l[0])/(h[0]-l[0]))));
  return point(t,a).add(new V(0,0,z));
}
function frontTail(B,lv){
  const rows=[.644,.684,.738,.777,.824,.872,.921,.973].map(y=>[-.086,.016,.092].map(t=>cutAt(y,t,.0014)));
  draw(B,gridGeo(rows,{wrapU:false,outward:orient}),CHAR);
  for(const y of [.694,.797,.895,.959,1.000]){
    const p=cutAt(y,.024,.0022),n=lv===0?6:9;
    const rows=[[.0058,-.0010],[.0053,.0014],[.0037,.0019]].map(([r,z])=>
      Array.from({length:n},(_,i)=>p.clone().add(new V(r*Math.cos(TAU*i/n),r*Math.sin(TAU*i/n),z))));
    draw(B,gridGeo(rows,{wrapU:true,poles:{end:p.clone().add(new V(0,0,.00145))},outward:(p,o)=>o.set(p.x,p.y,-1)}),DARK,()=>teeWeights(p),PART.none);
  }
  // Stand's off-centre long tape hanging down from the left cape.
  const us=[.755,.776,.812,.851,.887,.923,.957,.988,1.005];
  const tape=us.map((y,i)=>{
    const t=-.295+.109*i/(us.length-1), h=.0047+.0085*E(.86,1.00,y);
    return [cutAt(Math.min(y,.998),t-.080,h),cutAt(Math.min(y,.998),t+.077,h)];
  });
  const g=gridGeo(tape,{wrapU:false,outward:orient,uv:(i,j)=>[i,j/(tape.length-1)]});
  const UV=g.getAttribute('uv');
  draw(B,g,(_,i)=>{
    const u=UV.getX(i),v=UV.getY(i);
    return CHAR.clone().lerp(INK,Math.max(0,Math.cos(13*v+2*u))**20*(v>.68?.58:.46));
  });
}
export function addDarkSplashShirt(B,lv){
  const ring=shell(B,lv);collar(B,ring,lv);mantle(B,ring,lv);frontTail(B,lv);
}
