// Two from-empty S3 shoe profiles: ウノアシHi (2046) and フカヒレニマイバ (3025).
// Shoe-local units are metres, heel -Z, toe +Z, floor y=0, X mirrored by caller.
// Authored from item-specific public stills; no skin, extracted mesh, texture or old shoe geometry.
import * as THREE from 'three';
import { gridGeo } from './character-geo.js';
import { MC, PART } from './character-mats.js';
const V=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z), mix=(a,b,t)=>a+(b-a)*t, pi=Math.PI;
const ray=(n,i)=>2*pi*i/n;
const col=x=>new THREE.Color(x);
const clamp=x=>Math.min(1,Math.max(0,x));
const signed=(x,p)=>Math.sign(x)*Math.pow(Math.abs(x),p);
const sq=[8,10,10,18,22], tubeFaces=[3,4,4,6,7];
const push=(parts,name,geo,mat,color,part=PART.none)=>parts.push({name,geo,mat,color:typeof color==='function'?color:col(color),part,uv:true});
const circle=(n,f)=>Array.from({length:n},(_,i)=>f(ray(n,i)));
const fascia=(A,B,n)=>Array.from({length:n+1},(_,i)=>mix(A,B,i/n));
function lobe(parts,name,n,cx,cz,hx,hz,bottom,top,paint,sculpt=0){
 // Patch perimeter is independently modelled. A convex under-plate closes
 // each pad; the coloured surface is its geometry, not projected art.
 const outline=circle(n,a=>{
   const s=Math.sin(a),c=Math.cos(a),m=1+.18*sculpt*Math.sin(3*a)+.13*sculpt*Math.cos(2*a);
   return [hx*signed(s,.58)*m,hz*signed(c,.59)*m];
 });
 const rows=[[bottom,.79],[bottom+.0025,1],[top,.90]].map(([y,k])=>outline.map(([x,z])=>V(cx+k*x,y,cz+k*z)));
 const g=gridGeo(rows,{wrapU:true,poles:{start:V(cx,bottom,cz),end:V(cx,top,cz)},outward:V(cx,(bottom+top)/2,cz),
  uv:(i,j)=>{const p=rows[j][i%n];return [p.x,p.z];}});
 push(parts,name,g,MC.rubber,paint,PART.none);
}
const local=(profile,z)=>{
 let k=0;while(k<profile.length-2&&profile[k+1][0]<z)k++;
 const a=profile[k],b=profile[k+1],t=clamp((z-a[0])/(b[0]-a[0]));
 return a.slice(1).map((v,i)=>mix(v,b[i+1],t));
};
function section(p,z,angle,offset=0){
 const [w,bd,top,d=0]=local(p,z);
 const cos=Math.cos(angle), s=Math.sin(angle);
 const y=cos>0?bd+(top-bd)*Math.pow(cos,.66):bd+.006*cos;
 return V(d+w*signed(s,.68)+.9*offset*s,y+offset*cos,z);
}
function upper(parts,key,p,n,color){
 const rows=p.map(st=>circle(n,a=>section(p,st[0],a)));
 const a=p[0],b=p.at(-1);
 push(parts,key,gridGeo(rows,{wrapU:true,
   poles:{start:V(a[4]||0,(a[3]+a[2])/2,a[0]-.0005),end:V(b[4]||0,(b[3]+b[2])/2,b[0]+.0005)},
   outward:(q,o)=>o.set(0,local(p,q.z)[1]+.012,q.z)}),MC.mesh,color,PART.upper);
}

// Bake the contact heights from the actual posed-local pad triangles. The
// high curved section is not a graph in its longitudinal control coordinate,
// so interpolating its unprojected control heights can bury the crossed cords.
function surfaceTop(geo){
 const {position:P}=geo.attributes,I=geo.index,faces=[];
 for(let k=0;k<I.count;k+=3){
  const i=I.getX(k),j=I.getX(k+1),a=I.getX(k+2),x=P.getX(i),y=P.getY(i),z=P.getZ(i);
  const ux=P.getX(j)-x,uz=P.getZ(j)-z,vx=P.getX(a)-x,vz=P.getZ(a)-z;
  const det=ux*vz-vx*uz;
  if(Math.abs(det)>1e-9)faces.push([x,y,z,ux,uz,vx,vz,1/det,P.getY(j)-y,P.getY(a)-y]);
 }
 return (x,z)=>{
  let top=-Infinity;
  for(const [ax,y,az,ux,uz,vx,vz,inv,uy,vy] of faces){
   const rx=x-ax,rz=z-az,b=(rx*vz-rz*vx)*inv,c=(ux*rz-uz*rx)*inv;
   if(b>=-.0001&&c>=-.0001&&b+c<=1.0001)top=Math.max(top,y+b*uy+c*vy);
  }
  return top;
 };
}

function splitUpper(parts, tag, p, lv, m, base, side, toe){
 // Different colour faces meet at the same analytic points; if the camera
 // is low or the foot rolls no patch floats or z-fights over the upper.
 const z0=p[0][0],z1=p.at(-1)[0],cap=m?.129:.121,rear=m?-.046:-.054;
 const chosen=lv>=3?p:p.filter((_,i)=>i===0||i===p.length-1||i%4!==2&&(m||i!==7));
 const zr=[...new Set(chosen.map(v=>v[0]).concat(cap,rear))].sort((a,b)=>a-b);
 function edges(z){
  const t=clamp((z-z0)/(z1-z0)), belly=Math.sin(pi*t);
  if(m)return lv>=3?[0,.39+.25*(1-belly),.88+.49*belly,1.25+.32*belly,pi]:[0,.39+.25*(1-belly),.91+.55*belly,pi];
  const slope=.80+.58*t+.04*belly;
  return [0,slope,slope+.126,slope+.194,slope+.306,pi];
 }
 const span=m?(lv>=3?[4,3,2,4]:[2,1,3]):(lv>=3?[5,2,2,2,5]:[2,1,1,1,3]);
 const zones=[[z0,rear],[rear,cap],[cap,z1]];
 for(const sd of [-1,1])for(let j=0;j<span.length;j++)for(let zone=0;zone<zones.length;zone++){
  const [lo,hi]=zones[zone],zs=zr.filter(z=>lo<=z&&z<=hi);
  const rows=zs.map(z=>{const e=edges(z);return fascia(e[j],e[j+1],span[j]).map(th=>section(p,z,sd*th));});
  const a=p[0],b=p.at(-1);
  const g=gridGeo(rows,{wrapU:false,poles:zone===2?
    {end:V(b[4]||0,(b[3]+b[2])/2,b[0]+.0005)}:zone===0?{start:V(a[4]||0,(a[3]+a[2])/2,a[0]-.0005)}:undefined,
    outward:(q,o)=>o.set(0,local(p,q.z)[1]+.012,q.z)});
  const material=zone===2?MC.foam:zone===0?MC.leather:j===1||!m&&j===3?MC.leather:MC.mesh;
  const color=zone===2?toe:zone===0?(m?'#414349':'#414541'):(j===1?side:!m&&j===3?'#9d9e91':m&&lv>=3&&j===3?'#3b3945':base);
  push(parts,tag+[' fitted heel counter',' structural upper',' continuous toe'][zone],g,material,color);
 }
}
function topY(profile,z,x){
 const [w,y,tip,offset=0]=local(profile,z);
 const s=clamp(Math.abs(x-offset)/w)**(1/.68);
 return y+(tip-y)*Math.pow(Math.max(0,1-s*s),.33);
}
function supportLace(profile,tongueProfile,x,z,y,drape){
 let h=topY(profile,z,x);
 if(z>=tongueProfile[0][0]&&z<=tongueProfile.at(-1)[0]){
  const [v,w,r]=local(tongueProfile,z);
  if(Math.abs(x)<w){
   const s=clamp(Math.abs(x)/w)**(1/.83);
   h=Math.max(h,v+r*Math.sqrt(Math.max(0,1-s*s)));
  }
 }
 if(drape)h=Math.max(h,drape(x,z));
 return Math.max(y,h+(drape?.0037:.0043));
}

function panel(parts,key,p,sd,z0,z1,n,ang,mat,color,lift=.0018){
 const rows=fascia(z0,z1,n).map((z,i)=>fascia(0,1,3).map(v=>section(p,z,sd*ang(i/n,v),lift)));
 push(parts,key,gridGeo(rows,{wrapU:false,outward:(q,o)=>o.set(0,.028,q.z)}),mat,color,PART.upper);
}
function deck(parts,name,n,cy,rows,under,part=PART.none,scallop=0){
 // each ring [y, half width, rear depth, fore depth, waist, spring, colour]
 const points=rows.map(([y,x,heel,toe,waist,spring],j)=>circle(n,a=>{
   const c=Math.cos(a),sn=Math.sin(a);const z=cy+signed(c,.75)*(c<0?heel:toe);
   return V(x*signed(sn,.72)*(1-waist*Math.exp(-((z-.019)**2)/.0011)),y+spring*Math.pow(Math.max(0,c),3)+scallop*Math.max(0,1-.55*j)*(.5+.5*Math.sin(6*a+.3)),z);
 }));
 const paint=rows.map(r=>col(r[6])), bottom=rows[0][0],top=rows.at(-1)[0];
 const side=gridGeo(points,{wrapU:true,outward:V(0,(bottom+top)/2,cy)});
 const cc=n+1;
 push(parts,name,side,MC.rubber,(_,i)=>paint[Math.min(rows.length-1,Math.floor(i/cc))],part);
 // Matching exact contours: if the shoe lifts, it still has a closed sole.
 const fan=(p,y,flip)=>gridGeo([p.map(v=>V(v.x*.54,mix(y,v.y,.54),mix(cy,v.z,.54))),p],
   {wrapU:true,poles:{start:V(0,y,cy)},outward:V(0,y+(flip?.09:-.09),cy)});
 push(parts,name+' tread plate',fan(points[0],bottom,true),MC.rubber,under,PART.none);
 push(parts,name+' upper plate',fan(points.at(-1),top,false),MC.foam,rows.at(-1)[6],part);
}
function loopTube(parts,name,coords,r,lv,mat,color,closed=false){
 const p=coords.map(v=>Array.isArray(v)?V(...v):v);
 const shape=new THREE.CatmullRomCurve3(p,closed,'centripetal');
 const seg=closed&&p.length>=8?(lv<3?7:11):Math.max(3,Math.min(lv>=3?18:8,Math.ceil(p.length*(lv>=2?1.25:0.83))));
 push(parts,name,new THREE.TubeGeometry(shape,seg,r,tubeFaces[lv],closed),mat,color);
}
function collar(parts,name,lv,profile,mat,color){
 const n=sq[lv],rows=profile.map(([mid,delta,wx,sdz,cz])=>circle(n,ang=>{
   const sn=Math.sin(ang),cs=Math.cos(ang);
   return V(wx*signed(sn,.9),mid+delta*cs,cz+sdz*signed(cs,.86));
 }));
 // Explicit inner/outer return, not a flat rim over the ankle.
 const o=gridGeo(rows.slice(0,3),{wrapU:true,outward:(q,z)=>z.set(0,q.y,-.009)});
 const inner=gridGeo(rows.slice(2),{wrapU:true,outward:(q,z)=>z.set(2*q.x,q.y,2*q.z+.009)});
 push(parts,name+' outer lip',o,mat,color,PART.collarPad);
 push(parts,name+' inner lining',inner,MC.padding,'#1b1b1c',PART.collarPad);
}
function tongue(parts,name,lv,profile,mat,color){
 const n=lv<2?7:lv===2?9:11;
 const rows=profile.map(([z,y,w,h],i)=>{
 const p=profile[Math.max(0,i-1)],q=profile[Math.min(profile.length-1,i+1)];
 const dz=q[0]-p[0],dy=q[1]-p[1],norm=Math.hypot(dz,dy);
 return circle(n,a=>V(w*signed(Math.sin(a),.83),y+h*Math.cos(a)*dz/norm,z-h*Math.cos(a)*dy/norm));
 });
 const g=gridGeo(rows,{wrapU:true,
   poles:{start:V(0,profile[0][1],profile[0][0]-.002),end:V(0,profile.at(-1)[1],profile.at(-1)[0]+.002)},
   outward:(q,o)=>o.set(0,local(profile,q.z)[0],q.z)});
 push(parts,name,g,mat,color,PART.none);
 return g;
}
function lacing(parts,lv,key,anchors,paint,ornament,profile,tongueProfile,drape){
 // The points are in ankle frame, independent of the old game's shoe last.
 for(let j=0;j<anchors.length-1;j++)for(const sg of [-1,1]){
  const [x,y,z]=anchors[j],[nx,ny,nz]=anchors[j+1];
  const levels=drape&&lv>=3?[0,.24,.50,.76,1]:[0,.5,1];
  const supported=levels.map(t=>{
   const a=sg*mix(x,-nx,t),c=mix(z,nz,t);
   const y=supportLace(profile,tongueProfile,a,c,-Infinity,drape);
   const lift=(t>0&&t<1?(sg===1?.0017:.0007):0)+(drape&&lv<3?.0012:0);
   return [a,y+lift,c];
  });
  loopTube(parts,key+' crossover',supported,.00245,lv,MC.lace,paint);
 }
 const [x,y,z]=anchors[0];
 loopTube(parts,key+' toe bar',[[-x,y,z],[0,y+.003,z-.002],[x,y,z]].map(([a,b,c])=>[a,supportLace(profile,tongueProfile,a,c,-Infinity,drape),c]),.0025,lv,MC.lace,paint);
 if(!ornament||lv===0)return;
 const [bx,ay,bz]=anchors.at(-1), by=supportLace(profile,tongueProfile,0,bz,-Infinity,drape);
 for(const sg of [-1,1]){
  loopTube(parts,key+' bow loop',circle(10,a=>V(sg*bx*(.61+.55*Math.cos(a)),by+.008+.0055*Math.cos(a)+.002*Math.sin(a),bz+.003+.0105*Math.sin(a))),.0022,lv,MC.lace,paint,true);
  loopTube(parts,key+' bow tail',[[0,by+.004,bz],[sg*bx*.85,by-.008,bz+.017],[sg*bx*1.24,by-.019,bz+.026]],.00175,lv,MC.lace,paint);
 }
}
const MK={
 foam:'#dddde2',rubber:'#232731',heel:'#bc413b',purple:'#423784',
 panel:'#7568a9',skin:'#ced6e1',lace:'#9d3432',dark:'#222225',
};
const makoProfile=[
 [-.088,.012,.066,.077],[-.078,.032,.057,.091],[-.061,.044,.050,.108],
 [-.038,.047,.052,.127],[-.013,.049,.051,.141],[.014,.052,.045,.151],
 [.041,.055,.042,.129],[.067,.057,.039,.104],[.093,.059,.037,.084],
 [.117,.057,.042,.070],[.139,.049,.045,.066],[.158,.034,.043,.061],[.172,.011,.045,.053],
];
function mako(parts,lv){
 const n=sq[lv],{foam,rubber,heel,purple,skin,lace,dark}=MK;
 // Two visually separated mouldings: red elastomer rear collar and a lifted bridge.
 const shape=PART.none;
 deck(parts,'Mako rear angled heel pod',n,-.064,[
  [.004,.039,.035,.037,0,.004,rubber],[.009,.048,.043,.041,0,.005,rubber],
  [.017,.049,.044,.041,0,.005,foam],[.028,.043,.041,.037,0,.003,foam],
  [.043,.038,.034,.036,0,.001,foam],[.054,.042,.038,.041,0,.001,foam],
  [.060,.051,.043,.046,0,.002,foam],[.068,.041,.038,.040,0,.002,foam]],rubber,shape);
 const heelRing=[[.031,.041,.039,.039],[.035,.044,.043,.041],[.043,.043,.041,.040],[.045,.041,.039,.039]].map(([y,w,back,front])=>circle(n,a=>V(w*signed(Math.sin(a),.73),y,-.063+(Math.cos(a)>0?front:back)*signed(Math.cos(a),.70))));
 push(parts,'Mako separate exposed red elastomer',gridGeo(heelRing,{wrapU:true,outward:(q,o)=>o.set(0,q.y,-.063)}),MC.rubber,heel);
 deck(parts,'Mako continuous arched bridge',n,.030,[
  [.021,.045,.104,.105,.25,.024,rubber],[.024,.047,.109,.111,.28,.017,rubber],
  [.043,.055,.112,.124,.20,.007,dark],[.050,.053,.103,.130,.16,.008,foam]],foam,shape);
 deck(parts,'Mako sculpted heel-toe fore pod',n,.105,[
  [.0045,.039,.066,.058,.05,.010,rubber],[.008,.049,.067,.069,.04,.011,rubber],
  [.013,.054,.066,.070,.03,.012,foam],[.026,.062,.065,.075,.04,.010,foam],
  [.039,.060,.065,.074,.05,.008,foam],[.047,.052,.064,.072,.05,.006,foam]],rubber,shape);
 // Real underside: darker cross-ribs in the heel/toe, light midfoot bridge,
 // and the oval purple insert surrounded by a pale bumper.
 const lr=lv<3?5:lv===3?7:10;
 const ribs=lv<3?3:lv===3?4:5;
 for(let k=0;k<ribs;k++){
  const t=k/(ribs-1);
  lobe(parts,'Mako segmented rear tread rib',lr,0,mix(-.089,-.039,t),mix(.022,.036,t),.0049,.0019,.010,'#151617',.18);
  lobe(parts,'Mako segmented fore tread rib',lr,0,mix(.061,.145,t),.043-.013*t,.0053,.0006+.0028*t,.008+.006*t,'#131519',.20);
 }
 if(lv>=2){
   lobe(parts,'Mako pale oval cushion bezel',lr,0,-.066,.016,.024,.000,.010,'#ccc7c3');
   lobe(parts,'Mako violet oval inset',lr,0,-.066,.010,.016,-.0007,.004,'#7666a3');
 }
 splitUpper(parts,'Mako',makoProfile,lv,true,skin,purple,foam);
 collar(parts,'Mako shaped sock opening',lv,[
   [.076,.010,.041,.056,-.021],[.108,.030,.044,.056,-.022],[.137,.029,.042,.051,-.019],
   [.139,.028,.036,.047,-.018],[.120,.024,.034,.044,-.018]],MC.padding,dark);
 const pad=[[.038,.185,.024,.007],[.046,.196,.034,.009],[.057,.185,.033,.010],
   [.068,.164,.033,.009],[.085,.123,.032,.008],[.101,.097,.028,.006],[.119,.075,.024,.004]];
 const drape=surfaceTop(tongue(parts,'Mako structural padded tongue',lv,pad,MC.mesh,'#d4d4d7'));
 loopTube(parts,'Mako rolled tongue top',[[-.032,.195,.048],[-.016,.202,.048],[.015,.202,.048],[.032,.194,.049]],.0053,lv,MC.padding,dark);
 if(lv>=2){
   const post=circle(12,a=>V(0,.115+.020*Math.cos(a),-.085+.010*Math.sin(a)));
   loopTube(parts,'Mako rounded rear webbing loop',post,.0048,lv,MC.webbing,heel,true);
 }
 const rows=[[.025,.086,.112],[.027,.100,.097],[.029,.123,.080],[.029,.159,.067],[.030,.181,.056]];
 if(lv>=3)for(const sign of [-1,1])for(const [x,,z] of rows){
  const mark=new THREE.TorusGeometry(.0020,.00064,3,6).rotateX(Math.PI*.48);
  mark.translate(sign*x,supportLace(makoProfile,pad,sign*x,z,-Infinity,drape)-.0031,z);
  push(parts,'Mako welded lace anchor',mark,MC.plastic,'#444244');
 }
 lacing(parts,lv,'Mako variable red',rows,lace,true,makoProfile,pad,drape);
}

const Z={ivory:'#e5e3db', cream:'#d2d1ca', black:'#252826', lining:'#343b38',edge:'#888c82',lace:'#d9d9cd'};
const zebraProfile=[
 [-.096,.013,.044,.071],[-.086,.031,.041,.093],[-.073,.040,.042,.106],
 [-.052,.047,.042,.129],[-.030,.049,.043,.159],[-.005,.049,.044,.175],
 [.018,.050,.045,.170],[.046,.048,.044,.139],[.072,.055,.041,.111],
 [.099,.057,.040,.091],[.125,.056,.041,.072],[.151,.046,.041,.063],[.174,.031,.047,.059],[.185,.011,.048,.055],
];
function zebra(parts,lv){
 const n=sq[lv],{ivory,cream,black,lining,lace}=Z;
 deck(parts,'Zebrafish serrated shell sole',n,.042,[
  [lv>=3?.014:.005,.050,.129,.135,.10,.011,ivory],[lv>=3?.023:.009,.059,.137,.148,.05,.011,ivory],
  [lv>=3?.027:.021,.062,.142,.151,.12,.010,ivory],[.030,.058,.142,.149,.09,.008,ivory],
  [.041,.050,.130,.145,.14,.008,cream]],ivory,PART.none,.0056);
 // The authentic irregular black islands cut the sole into eroded white
 // channels. Continuous white bottom beneath them prevents seam holes.
 const nPad=lv<2?6:lv<4?8:10;
 const pads=[
  [0,-.060,.041,.039,.000,.011,.21],[-.001,-.030,.036,.010,.001,.011,.31],
  [ .035,.042,.024,.037,.002,.011,.91],[-.035,.056,.018,.032,.002,.011,1],
  [-.024,.126,.018,.026,.005,.015,.78],[.026,.135,.025,.027,.007,.016,.71],
 ];
 for(const [x,z,w,h,low,hi,t] of pads)lobe(parts,'Zebrafish irregular grip island',nPad,x,z,w,h,low,hi,black,t);
 for(const sign of [-1,1])for(const [k,z] of (lv<3?[-.042,.073]:[-.050,.024,.100]).entries()){
   if(lv<3){ lobe(parts,'Zebrafish game moulded foam flare',5,sign*(.046+.002*k),z,.017,.024,.009+.002*k,.029+.002*k,ivory,.72);continue; }
   const offset=.042+.002*k,bottom=k===2?.008:.0028;
   const rows=[[bottom+.002,.45,.20,.63],[bottom+.009,.73,.66,.79],[.022,.45,1,1],[.037,.15,.90,.96]].map(([y,o,w,dep])=>circle(9,a=>{
    const by=z+(Math.cos(a)*.029*dep);return V(sign*(offset+.012*o)+.018*w*Math.sin(a),y+(.0035*Math.cos(a)*sign),by);
   }));
   const pod=gridGeo(rows,{wrapU:true,poles:{start:V(sign*(offset+.006),bottom,z),end:V(sign*(offset+.003),.0375,z)},outward:V(sign*(offset+.005),.018,z)});
   push(parts,'Zebrafish curved white outboard pod',pod,MC.foam,ivory);
 }
 splitUpper(parts,'Zebrafish',zebraProfile,lv,false,black,cream,ivory);
 collar(parts,'Zebrafish distinct folded cuff',lv,[
  [.101,.012,.041,.055,-.012],[.144,.015,.047,.052,-.013],[.185,.011,.043,.047,-.010],
  [.186,.011,.037,.043,-.010],[.169,.009,.034,.040,-.012]],MC.padding,lining);
 const pad=[[.023,.181,.028,.007],[.037,.182,.034,.009],[.055,.157,.032,.009],
   [.072,.127,.031,.007],[.091,.101,.031,.007],[.116,.080,.023,.0035]];
 tongue(parts,'Zebrafish webbing tongue',lv,pad,MC.mesh,black);
 const rows=[[.024,.089,.110],[.025,.104,.096],[.025,.123,.081],
  [.028,.146,.063],[.030,.164,.046],[.029,.176,.037]];
 if(lv>=3)for(const sign of [-1,1])for(const [x,y,z] of rows.slice(1,5)){
  const mark=new THREE.TorusGeometry(.00255,.00072,3,7).rotateX(Math.PI*.52);
  mark.translate(sign*x,supportLace(zebraProfile,pad,sign*x,z,-Infinity)-.0025,z);
  push(parts,'Zebrafish silver eyelet',mark,MC.metal,'#b6b8ad');
 }
 lacing(parts,lv,'Zebrafish pale woven',rows,lace,true,zebraProfile,pad);
 // Raised outer ankle strips (stitched panels, no decal texture).
 for(const side of [-1,1])for(const dx of [0,.007]){
  const g=new THREE.BoxGeometry(.004,.015,.0047);
  g.rotateX(-.26);g.translate(side*.043,.165,-.018+dx);
  push(parts,'Zebrafish ankle band stitch',g,MC.webbing,ivory);
 }
}

function lowSole(parts,name,n,cy,rows,under){
 const low=rows[0][0],high=rows.at(-1)[0];
 const rws=rows.map(([y,w,back,front,spring])=>circle(n,a=>{
   let c=Math.cos(a);return V(w*signed(Math.sin(a),.75),y+spring*Math.max(0,c)**3,cy+(c>0?front:back)*signed(c,.8));
 }));
 const colors=rows.map(r=>col(r[5]));
 push(parts,name,gridGeo(rws,{wrapU:true,outward:V(0,(low+high)/2,cy)}),MC.rubber,
   (_,i)=>colors[Math.min(rows.length-1,Math.floor(i/(n+1)))]);
 for(const end of [false,true]){
   const row=end?rws.at(-1):rws[0],y=end?high:low;
   push(parts,name+(end?' deck':' bottom'),gridGeo([row],{wrapU:true,
      uv:i=>[row[i%n].x,row[i%n].z],poles:{start:V(0,y,cy)},outward:V(0,y+(end?-.03:.03),cy)}),
     MC.rubber,end?rows.at(-1)[5]:under,end?PART.none:PART.none);
 }
}
function farLaces(parts,name,points,paint){
 for(let j=0;j<points.length-1;j++) for(const sign of [-1,1]){
  const [x,y,z]=points[j], [x1,y1,z1]=points[j+1];
  const rows=fascia(0,1,2).map(t=>[-.0019,.0019].map(edge=>
    V(sign*mix(x,-x1,t),mix(y,y1,t)+.0018*Math.sin(pi*t),mix(z,z1,t)+edge)));
  push(parts,name,gridGeo(rows,{wrapU:false,outward:V(0,-.2,0)}),MC.lace,paint);
 }
}
function farHighTop(parts,id){
 const m=id===8,n=7;
 const p=(m?makoProfile:zebraProfile).filter((_,i)=>(
   m?[0,1,4,5,7,9,11,12]:[0,1,3,5,7,9,11,13]).includes(i));
 const [sole,tread,upperColor,overlay,lace]=m?[MK.foam,MK.rubber,MK.skin,MK.purple,MK.lace]:
   [Z.ivory,Z.black,Z.black,Z.cream,Z.lace];
 if(m){
  lowSole(parts,'Mako heel pod LOD shell',n,-.062,[
    [.004,.043,.037,.039,.005,tread],[.014,.046,.043,.043,.004,sole],
    [.044,.040,.037,.041,.003,MK.heel],[.059,.046,.041,.045,.003,sole]],tread);
  lowSole(parts,'Mako front pod LOD shell',n,.092,[
    [.001,.043,.079,.076,.012,tread],[.015,.056,.080,.087,.010,sole],
    [.047,.050,.095,.083,.006,sole]],tread);
  lowSole(parts,'Mako dark arch LOD bridge',n,.015,[
    [.024,.044,.056,.086,.012,tread],[.051,.049,.074,.085,.003,tread]],tread);
 }else{
  lowSole(parts,'Zebrafish molded sole LOD shell',n,.042,[
    [.004,.051,.128,.136,.011,sole],[.020,.061,.137,.145,.009,sole],
    [.044,.050,.130,.142,.008,sole]],sole);
  for(const [x,z,w,h] of [[0,-.064,.045,.036],[-.029,.045,.024,.038],[.034,.040,.025,.038],[-.024,.13,.017,.033],[.025,.13,.024,.030]]){
    lobe(parts,'Zebrafish dark polar tread LOD',4,x,z,w,h,z>.1?.005:.001,z>.1?.014:.010,tread,.5);
  }
 }
 upper(parts,m?'Mako face LOD upper':'Zebrafish ankle LOD upper',p,n,upperColor);
 for(const k of [-1,1]){
  panel(parts,'Cut continuity LOD flank',p,k,-.067,.142,2,(u,v)=>{
   const e=m?mix(.81,.43,Math.sin(pi*u)):mix(.85,.65,Math.sin(pi*u));
   return mix(e,e+(m?.57:.69),v);
   },MC.leather,overlay,.003);
  panel(parts,'Light toe cap LOD',p,k,.110,p.at(-1)[0],1,(u,v)=>1.24*v,MC.foam,sole,.004);
 }
 const rim=m?[[.091,.016,.040,.050,-.024],[.122,.029,.040,.047,-.023],[.123,.028,.035,.043,-.023],[.109,.025,.033,.040,-.024],[.095,.018,.031,.040,-.024]]:
  [[.115,.006,.039,.045,-.015],[.169,.007,.044,.044,-.015],[.179,.007,.041,.043,-.015],[.179,.007,.035,.041,-.015],[.155,.006,.032,.039,-.015]];
 // Strip uses a stripped outer/inner perimeter but keeps the hollow cuff.
 const rings=rim.map(([y,yf,x,z,zc])=>circle(6,a=>V(x*Math.sin(a),y+yf*Math.cos(a),zc+z*Math.cos(a))));
 push(parts,'Soft outer rim LOD',gridGeo(rings.slice(1,3),{wrapU:true,outward:(q,o)=>o.set(0,q.y,-.02)}),MC.padding,Z.lining);
 push(parts,'Soft inner rim LOD',gridGeo(rings.slice(2,4),{wrapU:true,flip:true}),MC.padding,Z.black);
 farLaces(parts,'Low weave',m?[[.025,.090,.096],[.027,.113,.070],[.028,.151,.035]]:[[.027,.095,.100],[.028,.129,.069],[.030,.172,.028]],lace);
}

export function buildNamedHighTops(level,outfitId){
 if(outfitId!==3&&outfitId!==8)return null;
 const lv=Number.isInteger(level)&&level>=0&&level<=4?level:0, parts=[];
 if(lv===0)farHighTop(parts,outfitId);else (outfitId===3?zebra:mako)(parts,lv);
 return {parts,shaft:true};
}
