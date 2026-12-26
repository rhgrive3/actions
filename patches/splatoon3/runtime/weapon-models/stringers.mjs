// Independent volumetric reconstructions from the PR1246 3D renders and twelve-view turntables.
// Geometry remains cached/merged by the existing registry. Existing sockets and animation are retained.
import { THREE, Pieces, M, V, box, sphere, zlathe, zcyl, xcyl, ycyl, ylathe, xlathe, cyl, ring, pipe, slab, part, rebuild, gripSpec,
  pistolGrip, glowGeometry, clamp, damp, smooth } from './kit.mjs';
const YC=.085, GROUND_ROLL=1.25;
const rb=(w,h,d,x,y,z,e=.3)=>box(w,h,d,x,y,z,e,8,4);
const badge=(w,h,d,x,y,z)=>new THREE.BoxGeometry(w,h,d).translate(x,y,z);

// Tangent-normal sections keep real thickness through the curved tips. Fixed-Z
// thickness collapsed to 0.0086 at the old REEF tip despite a 0.021 input.
function sweptRect(body, stations, color, material=M.satin, offsetX=0) {
  const vertices=[],indices=[];
  for(let i=0;i<stations.length;i++){
    const [y,z,w,t]=stations[i],a=stations[Math.max(0,i-1)],b=stations[Math.min(stations.length-1,i+1)];
    const dy=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dy,dz),ny=-dz/len,nz=dy/len;
    const ox=typeof offsetX==='function'?offsetX(i):offsetX;
    for(const[x,n]of[[-.5,-.32],[-.32,-.5],[.32,-.5],[.5,-.32],[.5,.32],[.32,.5],[-.32,.5],[-.5,.32]])
      vertices.push(ox+x*w,YC+y+ny*n*t,z+nz*n*t);
  }
  for(let i=0;i<stations.length-1;i++)for(let k=0;k<8;k++){
    const a=i*8+k,b=i*8+(k+1)%8,c=b+8,d=a+8;indices.push(a,b,c,a,c,d);
  }
  for(let k=1;k<7;k++){indices.push(0,k+1,k);const n=(stations.length-1)*8;indices.push(n,n+k,n+k+1);}
  // This section basis follows the tangent on both mirrored limbs. Reverse the
  // inward ring ordering once, for both signs, so the casting has outward faces.
  for(let i=0;i<indices.length;i+=3)[indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]];
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));g.setIndex(indices);g.computeVertexNormals();body.add(g,color,material);
}
// LACT-only cast section: a real recessed web between rounded raised rims.
// The center remains star-shaped, so a center fan closes each end without filling the grooves.
const REEF_CAST_SECTION=[[-.30,-.5],[-.44,-.46],[-.5,-.34],[-.49,-.25],[-.42,-.18],[-.40,0],[-.42,.18],[-.49,.25],[-.5,.34],[-.44,.46],[-.30,.5],[.30,.5],[.44,.46],[.5,.34],[.49,.25],[.42,.18],[.40,0],[.42,-.18],[.49,-.25],[.5,-.34],[.44,-.46],[.30,-.5]].reverse();
const REEF_ROUND_SECTION=Array.from({length:12},(_,k)=>[-.5*Math.cos(k*Math.PI/6),.5*Math.sin(k*Math.PI/6)]).reverse();
function castSection(body,stations,section,color,material=M.satin,solidRoot=false){
  const vertices=[],indices=[],r=section.length;
  for(let i=0;i<stations.length;i++){
    const[y,z,w,t]=stations[i],a=stations[Math.max(0,i-1)],b=stations[Math.min(stations.length-1,i+1)],dy=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dy,dz);
    const fill=solidRoot?1-smooth((i/(stations.length-1)-.12)/.22):0;
    for(const[x,n]of section){
      const sx=x+Math.sign(x)*(Math.abs(n)<.26?Math.max(0,.49-Math.abs(x))*fill:0);
      vertices.push(sx*w,YC+y-dz/len*n*t,z+dy/len*n*t);
    }
  }
  for(let i=0;i<stations.length-1;i++)for(let k=0;k<r;k++){
    const a=i*r+k,b=i*r+(k+1)%r,c=b+r,d=a+r;indices.push(a,c,b,a,d,c);
  }
  const first=vertices.length/3,last=first+1,a=stations[0],b=stations.at(-1),end=(stations.length-1)*r;
  vertices.push(0,YC+a[0],a[1],0,YC+b[0],b[1]);
  for(let k=0;k<r;k++)indices.push(first,k,(k+1)%r,last,end+(k+1)%r,end+k);
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));g.setIndex(indices);g.computeVertexNormals();body.add(g,color,material);
}
function cubicLimb(s,controls,n,width,thick){
  const out=[];for(let k=0;k<=n;k++){const t=k/n,u=1-t,p=[0,0];for(let j=0;j<2;j++)p[j]=u*u*u*controls[0][j]+3*u*u*t*controls[1][j]+3*u*t*t*controls[2][j]+t*t*t*controls[3][j];out.push([s*p[0],p[1],width(t),thick(t)]);}return out;
}
function smoothLimb(s,points,n){
  const c=new THREE.CatmullRomCurve3(points.map(([y,z])=>V(0,y,z)),false,'centripetal'),out=[];
  for(let k=0;k<=n;k++){const t=k/n,p=c.getPoint(t),f=t*(points.length-1),j=Math.min(points.length-2,Math.floor(f)),a=f-j;out.push([s*p.y,p.z,points[j][2]*(1-a)+points[j+1][2]*a,points[j][3]*(1-a)+points[j+1][3]*a]);}return out;
}
function laminateFace(limb,side){
  return limb.map(([y,z,w,t],i)=>{const a=limb[Math.max(0,i-1)],b=limb[Math.min(limb.length-1,i+1)],dy=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dy,dz);return[y-side*dz/l*t*.47,z+side*dy/l*t*.47,w*.88,.0018];});
}
function nozzle(body,x,y,z0,z1,r,C){
  body.add(zlathe([[r*.65,z0],[r,z0],[r,z1-.006],[r*.85,z1],[r*.58,z1],[r*.58,z1-.012]],x,y,0,16),C,M.metal);
  body.add(zcyl(r*.57,z1-.013,z1-.012,x,y,12),'#151a1c',M.rubber);
}
function finishBow(d,cfg,body,ink,tr){
  const {span,tipZ,arrowFront}=cfg;
  const s1=new Pieces(),s2=new Pieces(),nock=new Pieces(),arrow=new Pieces();
  s1.add(ycyl(.0013,YC,YC+span,0,tipZ,5),'#d8ddc1',M.satin);
  s2.add(ycyl(.0013,YC-span,YC,0,tipZ,5),'#d8ddc1',M.satin);
  nock.add(rb(.012,.027,.012,0,YC,tipZ),'#919998',M.metal);
  if(cfg.castNock){
    // The pale rear pull-yoke follows the existing nock motion, not the static
    // body. Its centre remains on the original string/arrow anchor.
    const yoke=smoothLimb(1,[[.080,-.155,.016,.010],[.069,-.171,.037,.020],[.036,-.185,.047,.026],[-.028,-.188,.050,.027],[-.068,-.173,.038,.021],[-.083,-.153,.016,.010]],16);
    castSection(nock,yoke,REEF_ROUND_SECTION,'#d5d5c8');
    nock.add(zlathe([[.009,tipZ-.022],[.014,tipZ-.018],[.015,tipZ-.006],[.012,tipZ+.009],[.009,tipZ+.011]],0,YC,0,14),'#d5d5c8',M.satin);
    for(const x of[-.024,.024])nock.add(xcyl(.0038,x-.001,x+.001,YC,tipZ-.014,8),'#909b98',M.metal);
  }
  if(cfg.castNock){
    arrow.add(zcyl(.0095,tipZ,arrowFront,0,YC,14),'#c4c8bc',M.satin);
    // Two diagonal ties, distinct from the outer vertical bowstrings. Putting
    // them in the existing arrow channel fixes the forward ends at arrowFront
    // and moves the rear ends exactly with the nock, without new motion logic.
    for(const tie of REEF_TIES)arrow.add(cyl(.0016,tie.back,tie.front,8),'#7f8a82',M.satin);
  }
  else arrow.add(zcyl(.003,tipZ+.012,arrowFront,0,YC,8),'#353b3c',M.satin);
  d.bowCfg={span,tipZ,arrowFront};
  if(cfg.castNock)d.bowCfg.ties=REEF_TIES;
  const parts={trigger:part(tr,[0,.0315,.0282]),string:part(s1,[0,YC+span,tipZ],'ink'),stringL:part(s2,[0,YC-span,tipZ],'ink'),
    nock:part(nock,[0,YC,tipZ]),arrow:part(arrow,[0,YC,arrowFront])};
  const rings=new Pieces();
  for(let k=0;k<6;k++)rings.add(ring(cfg.coilR,.0016,0,YC,cfg.coil0+(cfg.coil1-cfg.coil0)*k/5,'z',4,18),'#fff',M.led);
  // Official stringer movie 8zdjp76DrAy 0.8-3.2 s: the right hand holds the
  // riser and the left hand draws the string. The support hand therefore sits
  // on the nock (thumb up the string) and rides the draw (animateBow).
  const gripL=gripSpec([0,YC,tipZ-.004],[0,1,0],[.75,-.3,-.6]);
  return rebuild(d,{body,ink,parts,gripL,muzzle:[0,YC,cfg.muzzleZ],glow:glowGeometry(rings,cfg.coil0-.002,cfg.coil1+.002,'z')});
}
const TRI_LIMB_CONTROLS=[[.063,-.041],[.170,-.050],[.318,-.145],[.400,-.240]];
const REEF_TIES=[-1,1].map(s=>({back:[-.018,YC+s*.069,-.17],front:[-.027,YC+s*.104,.02]}));
const REEF_LIMB_SECTIONS=[[.068,.021,.076,.055],[.138,.028,.061,.046],[.216,-.020,.051,.039],[.272,-.106,.041,.032],[.300,-.170,.034,.028]];
function tri(d){
  const C={wood:'#68452d',steel:'#a5afb2',dark:'#30373b',black:'#1c2124'};
  const body=new Pieces(),ink=new Pieces(),tr=pistolGrip(body,{color:C.black,guardColor:C.dark});
  const cfg={span:.4,tipZ:-.24,arrowFront:.02,coilR:.0545,coil0:-.070,coil1:.065,muzzleZ:.178};
  for(const s of[-1,1]){
    // 8.3% chord sag (old 3.2%): a continuously swept, tapering laminate.
    const limb=cubicLimb(s,TRI_LIMB_CONTROLS,18,t=>.050-.035*Math.pow(t,1.05),t=>.025-.0145*t);
    sweptRect(body,limb,C.wood);
    const laminate=laminateFace(limb,s);
    sweptRect(body,laminate,'#b8b5a0',M.satin);
    // The socket follows the limb rather than being an isolated straight cuff.
    sweptRect(body,[[s*.051,-.034,.067,.040],[s*.075,-.041,.060,.034],[s*.108,-.048,.049,.029]],C.steel,M.metal);
    sweptRect(body,limb.slice(-3).map(([y,z,w,t])=>[y,z,w+.009,t+.006]),C.steel,M.metal);
    body.add(xcyl(.0055,-.015,.015,YC+s*.391,-.228,10),C.dark,M.satin);
    // Outer cartridges splay away from the central barrel, as the side turntable shows.
    const shell=new Pieces(),fill=new Pieces();
    fill.add(zcyl(.020,-.054,.084,0,0,16));
    for(const z of[-.050,.060])shell.add(zcyl(.022,z,z+.019,0,0,14),C.dark,M.satin);
    shell.add(zlathe([[0,.081],[.020,.081],[.018,.119],[.013,.136],[0,.138]],0,0,0,16),C.black,M.rubber);
    nozzle(shell,0,0,.128,.150,.0115,C.steel);
    const tilt=g=>g.translate(0,0,-.020).rotateX(-s*.22).translate(0,YC+s*.105,.020);
    shell.transform(tilt);fill.transform(tilt);body.merge(shell);ink.merge(fill);
    body.add(slab([[.003,YC+s*.036],[.049,YC+s*.042],[.067,YC+s*.114],[.039,YC+s*.126],[-.011,YC+s*.095],[-.023,YC+s*.057]],.049,0,.004),C.dark,M.satin);
    for(const x of[-.026,.026])body.add(pipe([[x,YC+s*.042,-.014],[x,YC+s*.073,.005],[x,YC+s*.099,.031]],.0045,8,5),C.steel,M.metal);
  }
  // Keep the long cartridge, with a slimmer diameter relative to the long limbs.
  ink.add(zcyl(.0505,-.100,.102,0,YC,24));
  for(const z of[-.100,-.022,.079])body.add(zlathe([[0,z],[.051,z],[.055,z+.005],[.055,z+.023],[.048,z+.029],[0,z+.029]],0,YC,0,24),C.dark,M.satin);
  body.add(zlathe([[0,.107],[.044,.107],[.047,.135],[.043,.163],[.017,.178],[0,.178]],0,YC,0,12),C.steel,M.metal);
  nozzle(body,0,YC,.158,.179,.014,C.dark);
  for(const sx of[-1,1]){
    body.add(pipe([[sx*.025,YC-.040,-.100],[sx*.017,YC-.025,-.19],[sx*.010,YC,-.24]],.0055,14,6),C.steel,M.metal);
    body.add(pipe([[sx*.025,YC+.040,-.100],[sx*.017,YC+.025,-.19],[sx*.010,YC,-.24]],.0055,14,6),C.dark,M.satin);
    body.add(badge(.002,.024,.039,sx*.052,YC,.035),'#5d686a',M.print);
  }
  body.add(zcyl(.014,.079,.139,0,0,12),C.black,M.rubber);
  body.add(pipe([[0,YC-.04,.047],[0,.016,.094],[0,0,.12]],.005,10,6),C.steel,M.metal);
  return finishBow(d,cfg,body,ink,tr);
}
function reef(d){
  const C={white:'#d5d5c8',edge:'#8b9492',steel:'#aab4b4',black:'#242a2c',dark:'#42494a'};
  const body=new Pieces(),ink=new Pieces(),tr=pistolGrip(body,{color:C.white,guardColor:C.black});
  const cfg={span:.3,tipZ:-.17,arrowFront:.02,coilR:.0678,coil0:-.002,coil1:.041,muzzleZ:.15,castNock:true};
  for(const s of[-1,1]){
    // The root seats in the enlarged forward receiver collar. Rounded rims and
    // recessed web are one connected solid casting, rather than a grey stripe.
    const limb=smoothLimb(s,REEF_LIMB_SECTIONS,20);
    castSection(body,limb,REEF_CAST_SECTION,C.white,M.satin,true);
    const boot=smoothLimb(s,[[.042,.017,.076,.068],[.066,.020,.082,.064],[.085,.023,.078,.053]],5);
    castSection(body,boot,REEF_ROUND_SECTION,C.black);
    for(const x of[-.023,.023])body.add(pipe([[x,YC+s*.290,-.162],[x,YC+s*.12,-.170],[-x,YC,-.167]],.0012,10,4),'#a9b2a4',M.metal);
    body.add(xcyl(.033,-.018,.018,YC+s*.3,-.17,20),C.white,M.satin);
    for(const sx of[-1,1]){
      body.add(ring(.026,.003,sx*.019,YC+s*.3,-.17,'x',5,20),C.edge,M.metal);
      body.add(xcyl(.009,sx>0?.019:-.023,sx>0?.023:-.019,YC+s*.3,-.17,12),C.steel,M.metal);
      body.add(xcyl(.004,sx>0?.022:-.024,sx>0?.024:-.022,YC+s*.3,-.17,8),C.dark,M.satin);
      body.add(xcyl(.0055,sx>0?.032:-.037,sx>0?.037:-.032,YC+s*.104,.029,10),C.steel,M.metal);
    }
    body.add(zcyl(.010,.031,.094,0,YC+s*.155,12),C.white,M.satin);
    body.add(ring(.010,.0018,0,YC+s*.155,.085,'z',4,14),C.edge,M.metal);
  }
  // Distinct rear barrel and stepped front/root collar; do not blur them into an egg.
  body.add(zlathe([[0,-.096],[.044,-.096],[.050,-.090],[.051,-.080],[.051,-.020],[.054,-.014],[.061,-.014],[.066,-.004],[.066,.044],[.060,.061],[.048,.076],[.044,.084],[.044,.095],[0,.095]],0,YC,0,24),C.black,M.satin);
  body.add(zlathe([[.013,-.100],[.039,-.100],[.047,-.097],[.047,-.092],[.040,-.090],[.013,-.090]],0,YC,0,20),C.dark,M.satin);
  body.add(zcyl(.013,-.098,-.093,0,YC,14),C.black,M.rubber);
  for(let k=-3;k<=3;k++)if(k)body.add(badge(.066-Math.abs(k)*.008,.002,.0015,0,YC+k*.008,-.101),C.edge,M.satin);
  for(let k=0;k<8;k++){const a=k*Math.PI/4;body.add(zcyl(.0038,.060,.065,Math.cos(a)*.056,YC+Math.sin(a)*.056,8),C.dark,M.satin);}
  // The turntable's pink threaded coupler is team ink, while cast shoulders stay black/ivory.
  ink.add(zlathe([[.012,.093],[.044,.093],[.044,.116],[.037,.126],[.030,.145],[.012,.150]],0,YC,0,24));
  for(let k=0;k<5;k++)body.add(ring([.0445,.0445,.0445,.038,.0348][k],.0012,0,YC,.098+k*.009,'z',4,24),C.steel,M.metal);
  for(let k=0;k<12;k++){const a=k*Math.PI/6;body.add(rb(.0045,.0045,.014,Math.cos(a)*.0337,YC+Math.sin(a)*.0337,.135),C.edge,M.metal);}
  nozzle(body,0,YC,.137,.151,.014,C.dark);
  for(const s of[-1,1]){
    body.add(badge(.0018,.027,.040,s*.051,YC,-.052),C.edge,M.print);
    body.add(badge(.002,.021,.034,s*.0522,YC,-.052),C.black,M.print);
    for(let k=0;k<3;k++)body.add(badge(.002,.0018,.014,s*.0535,YC-.006+k*.005,-.043),C.white,M.print);
    ink.add(rb(.002,.007,.025,s*.049,YC+.016,-.049));
  }
  // Rounded black saddle carries into the pale lower grip without moving either IK anchor.
  body.add(sphere(.033,.024,.054,0,.012,-.010,16,8),C.black,M.rubber);
  body.add(sphere(.022,.023,.030,0,-.007,.016,12,8),C.black,M.rubber);
  body.add(zcyl(.014,.068,.125,0,0,12),C.white,M.rubber);
  return finishBow(d,cfg,body,ink,tr);
}
// Nintendo Splatoon Base 626x377 asset and official turntable still. The
// rear eyelet pair fixes scale and roll in the side projection. X thickness,
// and locations occluded from both reference views, are inferred.
function wellstring(d){
  const C={green:'#285348',hi:'#416b5b',web:'#234637',edge:'#1c3530',steel:'#a0a197',brass:'#ab8c52',black:'#282f2c',blue:'#527e91',
    badgeField:'#3c6851',badgeLine:'#b99f59',gasket:'#803e30'};
  const body=new Pieces(),ink=new Pieces(),tr=new Pieces();
  tr.add(box(.006,.021,.006,0,.022,.031),C.blue);
  const cfg={span:.325,tipZ:-.19,arrowFront:.02,coilR:.077,coil0:-.03,coil1:.14,muzzleZ:.205};
  // Upper casting rises almost vertically then hard-kinks into its short
  // forward beam. The lower isn't a mirrored C: it hangs from a blue riser
  // and has a flatter, more sloped beam to its forward clevis.
  const trueCast=[
    {s:1, elbow:[.229,-.091], nose:[.288,.102],
      outline:[[-.061,.063],[-.095,.086],[-.120,.140],[-.117,.200],[-.111,.235],[-.087,.257],[-.047,.283],[-.004,.303],[.039,.320],[.095,.320],[.118,.310],[.128,.287],[.119,.267],[.101,.253],[.061,.257],[.031,.269],[.002,.260],[-.025,.247],[-.059,.224],[-.069,.194],[-.070,.150],[-.059,.116],[-.042,.082]],
      web:[[-.090,.113],[-.106,.152],[-.106,.193],[-.100,.208],[-.087,.210],[-.082,.205],[-.084,.160],[-.073,.136],[-.058,.112],[-.071,.104]]},
    {s:-1,elbow:[.221,-.082], nose:[.277,.109],
      outline:[[-.100,.202],[-.112,.220],[-.097,.241],[-.074,.256],[-.047,.277],[-.006,.300],[.037,.311],[.065,.311],[.100,.306],[.120,.299],[.132,.277],[.132,.257],[.113,.240],[.090,.238],[.064,.250],[.029,.267],[-.005,.263],[-.043,.239],[-.070,.211]],
      web:[[-.062,.234],[-.029,.255],[.013,.277],[.045,.282],[.080,.274],[.074,.290],[.050,.297],[.009,.291],[-.027,.273],[-.059,.252],[-.071,.242]]}
  ];
  for(const {s,elbow:[ey,ez],nose:[ny,nz],outline,web} of trueCast){
    const toYZ=a=>a.map(([z,y])=>[z,YC+s*y]), E=[YC+s*ey,ez], N=[YC+s*ny,nz];
    // Cast side skins really wrap into recessed webs, not cylindrical tubing.
    body.add(slab(toYZ(outline),.059,0,.003,[toYZ(web)]),C.green,M.satin);
    body.add(slab(toYZ(web),s>0?.026:.033,0,.0015),C.web,M.satin);
    for(const [y,z,r] of [[...E,.029],[...N,.029]]) {
      body.add(xlathe([[0,-.038],[r*.68,-.038],[r*.92,-.034],[r,-.027],[r,.027],[r*.92,.034],[r*.68,.038],[0,.038]],0,y,z,14),C.green,M.satin);
      for(const x of[-.039,.039]){
        const q=Math.sign(x);
        body.add(xlathe([[.011,x-q*.004],[.017,x-q*.004],[.018,x+q*.001],[.011,x+q*.003]],0,y,z,12),C.edge,M.satin);
        body.add(cyl(.013,[x,y,z],[x+q*.006,y,z],6),C.steel,M.metal);
        body.add(cyl(.0055,[x+q*.006,y,z],[x+q*.007,y,z],8),'#5f665f',M.metal);
      }
    }
    // Broad eyelet sleeve with a real Ø33 mm through-bore. The native string
    // terminates at the bore centre, not a decorative ring added outboard.
    const T=[YC+s*.325,-.190];
    const dz=ez+.190,dy=ey-.325,len=Math.hypot(dz,dy),uz=dz/len,uy=dy/len;
    const cz=-.190+uz*.022,cy=.325+uy*.022,pz=uy*.013,py=-uz*.013;
    // Stop the connecting web short of the centre; a taper extending into
    // the annulus would fill an apparently-open bore at some angles.
    const yz=[[ez-pz*1.2,ey-py*1.2],[cz-pz,cy-py],[cz+pz,cy+py],[ez+pz*1.2,ey+py*1.2]];
    body.add(slab(toYZ(yz),.034,0,.002),C.green,M.satin);
    body.add(xlathe([[.0165,-.027],[.023,-.027],[.026,-.021],[.026,.020],[.024,.027],[.0165,.027],[.0165,-.027]],0,...T,18),C.green,M.satin);
    const rootY=YC+s*.074,rootZ=s>0?.074:.071;
    body.add(cyl(.0054,[0,rootY,rootZ],[0,...N],12),C.steel,M.metal);
    const cap=[[0,.066],[.019,.066],[.020,.075],[.016,.081],[.017,.084],[.015,.090],[.016,.096],[.014,.102],[.009,.104],[0,.104]].map(([r,y])=>[r,YC+s*y]);
    if(s<0)cap.reverse();
    body.add(ylathe(cap,0,0,rootZ,14),C.black,M.satin);
    body.add(ring(.0154,.0015,0,YC+s*.094,rootZ,'y',4,14),C.gasket,M.satin);
  }
  // Main unbroken pump casting: long taper, glazed round rear flange and a
  // separate, square-shouldered five-outlet brass head. All axis Z, not a box.
  body.add(zlathe([[0,-.123],[.042,-.123],[.053,-.118],[.060,-.108],[.067,-.090],[.074,-.072],[.074,-.062],[.069,-.046],[.068,.090],[.071,.109],[.066,.123],[0,.123]],0,YC,0,24),C.green,M.satin);
  body.add(zlathe([[.047,-.112],[.055,-.113],[.060,-.104],[.063,-.090],[.060,-.082],[.055,-.083]],0,YC,0,18),C.hi,M.satin);
  body.add(zlathe([[.064,-.075],[.075,-.074],[.075,-.060],[.072,-.053],[.064,-.055]],0,YC,0,20),C.hi,M.satin);
  body.add(zlathe([[.060,.103],[.071,.103],[.072,.110],[.068,.119],[.059,.119]],0,YC,0,18),C.brass,M.metal);
  body.add(box(.130,.173,.038,0,YC,.136,.27,8,6),C.green,M.satin);
  body.add(box(.123,.164,.014,0,YC,.159,.28,8,6),C.hi,M.satin);
  for(const x of[-.047,.047])for(const y of[-.062,.062])body.add(zcyl(.0037,.161,.168,x,YC+y,7),C.steel,M.metal);
  for(const[x,y]of[[0,0],[-.028,.030],[.028,.030],[-.028,-.030],[.028,-.030]]){
    body.add(zlathe([[.013,.161],[.016,.164],[.016,.182],[.014,.190],[.012,.193],[.008,.193],[.008,.179]],x,YC+y,0,10),C.brass,M.metal);
    body.add(zlathe([[.009,.181],[.015,.181],[.016,.187],[.0145,.196],[.012,.201],[.008,.201],[.008,.191]],x,YC+y,0,12),'#9a865e',M.metal);
    body.add(zcyl(.0078,.178,.179,x,YC+y,8),C.edge,M.rubber);
  }
  // Rear valve pull and front sphere. The native animated nock and strings
  // still move using their original independent controls.
  body.add(zcyl(.0075,-.168,-.116,0,YC,10),C.steel,M.metal);
  body.add(slab([[-.174,YC-.047],[-.174,YC+.047],[-.158,YC+.046],[-.156,YC+.039],[-.157,YC-.040],[-.161,YC-.047]],.022,0,.002),'#44453a',M.satin);
  body.add(ycyl(.009,YC+.070,YC+.118,0,.104,12),C.green,M.satin);
  body.add(sphere(.019,.021,.019,0,YC+.122,.104,12,8),C.green,M.gloss);
  // Cast inset badge on side, only this field and blue riser recolor in the
  // Custom. Non-reference geometry is not added solely for an image fit.
  const mark=(sx,x,y,z,h,w)=>new THREE.PlaneGeometry(w,h).rotateY(sx*Math.PI/2).translate(x,y,z);
  for(const sx of[-1,1]){
    const x=sx*.066,profile=[[-.025,-.020],[.053,-.020],[.063,-.010],[.063,.018],[.049,.028],[-.026,.028],[-.038,.017],[-.038,-.010]];
    body.add(slab(profile.map(([z,y])=>[z,YC+y]),.004,x,.0015),C.badgeLine,M.satin);
    body.add(slab(profile.map(([z,y])=>[z*.85+.003,YC+y*.78]),.0018,x+sx*.0027,.0004),C.badgeField,M.print);
    for(let k=0;k<5;k++){
      const z=.042-k*.014,ax=x+sx*.0042,y=YC+.002;
      body.add(mark(sx,ax,y,z,.012,.002),C.badgeLine,M.print);
      body.add(mark(sx,ax,y+.006,z-.003,.002,.007),C.badgeLine,M.print);
      body.add(mark(sx,ax,y-.006,z-.003,.002,.006),C.badgeLine,M.print);
      if(k%2===0)body.add(mark(sx,ax,y,z-.007,.010,.002),C.badgeLine,M.print);
    }
  }
  // Narrow steel-blue grip links the lower elbow to the pump. The grip that
  // closes into the native right hand remains at the old origin and axis.
  body.add(pipe([[0,YC-.058,-.028],[0,.013,.003],[0,-.014,-.003],[0,-.059,-.035],[0,-.133,-.079]],.0148,14,8),C.blue,M.gloss);
  ink.add(rb(.003,.015,.021,-.055,YC-.041,-.015));
  return finishBow(d,cfg,body,ink,tr);
}

// ------------------------------------------------------------------------------------------ motion
const st8 = new WeakMap();
function bowState(ch) { let m = st8.get(ch); if (!m) st8.set(ch, m = { roll: 0 }); return m; }
export function FAMILY_POSE(ch, dt, s, C) {
  if (!MODELS[ch.weapon?.def?.modelId ?? ch.weaponModel]) return;
  const m = bowState(ch); dt = Math.min(0.1, Math.max(0, dt || 0));
  const runner=ch._runner?.(),tilt=runner?.a?.remote?runner.catalogState?.remoteBowTilt:runner?.catalogState?.bowTilt;
  // The local shot fan already owns the forward/reverse tilt clock. Reading
  // that state keeps jump/landing/squid changes in the same simulation phase
  // at every render rate; a second grounded damp lagged the emitted arrows.
  // Retain the rig's existing hold calibration. It is not a retail bone pose.
  const max=runner?.a?.weapon?.catalogRecord?.parameters.spl__WeaponStringerParam?.ShotParam?.BowTiltDegreeMax??90;
  m.roll=Number.isFinite(tilt)?1-clamp(tilt/Math.max(1,max)):damp(m.roll,ch.grounded?1:0,9,dt);
  // The bow lies flat only in the grounded draw; at rest it hangs upright at the side.
  ch.P[C.ANCR + 2] += GROUND_ROLL * m.roll * (ch.wAim || 0);
}
export function bowRollSnapshot(ch) { return st8.get(ch)?.roll ?? null; }

const DRAW = 0.17;
function animateBow(w, st) {
  const c = w.def?.bowCfg, ps = w.ps; if (!c) return;
  const charge = smooth(st.charge || 0);
  // release: the string overshoots forward and rings out
  const sr = st.sinceRelease ?? 99, vib = sr < 0.4 ? Math.exp(-sr * 14) * Math.sin(sr * 70) : 0;
  const draw = DRAW * charge - 0.012 * vib;
  ps.draw = draw;
  w.supportZ = -draw;   // the drawing hand holds the nock (gripL)
  const k = Math.hypot(c.span, draw) / c.span, a = Math.atan2(draw, c.span);
  const up = w.parts.string, lo = w.parts.stringL, nock = w.parts.nock, arr = w.parts.arrow;
  if (up) { up.rotation.x = a; up.scale.y = k; }
  if (lo) { lo.rotation.x = -a; lo.scale.y = k; }
  if (nock) nock.position.z = nock.userData.rest.z - draw;
  if (arr) arr.scale.z = 1 + draw / (c.arrowFront - c.tipZ);
}

// Over the native charger HOLD. Official stringer movie 8zdjp76DrAy (0.8-3.2 s, 9-11 s):
// at rest the bow hangs upright at the right side in the right hand alone; the
// draw pushes the riser forward at shoulder height on a near-straight right arm
// while the left hand pulls the string back to the chest. INKWAVE calibration.
const BOW_HOLD = {
  carry: { p: [-0.2, 0.7, 0.11], r: [0.62, 0.12, -0.08] }, twoCarry: 0,
  aim: { p: [-0.07, 0.02, 0.33], r: [0, 0.1, 0] }, twoAim: 1,
  poleL: [0.85, -0.7, -0.15],
};
export const MODELS = {
  's3-stringer-normal': { sourceModel: 'Wmn_Stringer_Normal', build: tri, animate: animateBow, hold: BOW_HOLD },
  's3-stringer-short': { sourceModel: 'Wmn_Stringer_Short', build: reef, animate: animateBow, hold: BOW_HOLD },
  's3-stringer-explosion': { sourceModel: 'Wmn_Stringer_Explosion', build: wellstring, animate: animateBow, hold: BOW_HOLD },
};
