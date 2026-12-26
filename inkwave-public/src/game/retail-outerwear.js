import * as THREE from "three";
import { CS, MC, PART } from "./character-mats.js";
import * as K from "./character-geo.js";
import * as O from "./character-outfit.js";
import { sstep, gauss, lerp, clamp } from "./character-outfit.js";
const V3 = THREE.Vector3, TAU = Math.PI * 2;
const cl = (part, cls, param = 0) => [part, cls, param];

// Slot 6: Dustcloud Hoodie (S3, Clt_PRK013). New garment panels in rig
// rest space, sized to the S3 front/back stills and Nintendo fashion look 18.
// Neither the old tee surfaces, hoodie, pockets, nor print feed this builder.
function addDustcloudHoodie(B, lv) {
  const n = [16, 28, 32, 42, 48][lv], m = [7, 13, 16, 21, 25][lv];
  const white = CS.white, jersey = cl(PART.hem, MC.jersey);
  const rib = cl(PART.hem, MC.rib), twill = cl(PART.hem, MC.twill);
  const col = hex => new THREE.Color(hex);
  const cream = col(0xa99879), sand = col(0xc3af84), khaki = col(0x9e9a7f),
    tan = col(0xa66e42), cocoa = col(0x774a3e), edge = col(0x683d31),
    ivory = col(0xe7ded0), tape = col(0x34312b), teeth = col(0x242523);
  const yLo = .685, yHi = 1.003, bandTop = .721;
  const contour = [
    [.685,.125,.088,-.011], [.702,.127,.089,-.011], [.721,.130,.091,-.011],
    [.744,.134,.091,-.011], [.779,.127,.092,-.011], [.833,.121,.096,-.010],
    [.879,.123,.097,-.011], [.914,.139,.092,-.012], [.940,.138,.085,-.013],
    [.965,.116,.069,-.014], [.986,.080,.057,-.014], [1.003,.057,.047,-.013],
  ];
  const section = y => {
    let j = 1;
    while (j < contour.length - 1 && y > contour[j][0]) ++j;
    const a = contour[j - 1], b = contour[j], t = clamp((y - a[0]) / (b[0] - a[0]), 0, 1);
    return [lerp(a[1],b[1],t), lerp(a[2],b[2],t), lerp(a[3],b[3],t)];
  };
  const power = (x, p) => Math.sign(x) * (Math.abs(x) ** p);
  const torso = (angle, y, extra = 0) => {
    const [a,b,z0] = section(y), u = Math.sin(angle), v = Math.cos(angle);
    const deltoid = .043 * gauss(y - .935,.027) * Math.abs(u) ** 13;
    const crease = .0032 * (Math.sin(104*y + 2.2*u) * gauss(y-.741,.029) +
      .56 * Math.sin(72*y + 7*u) * gauss(Math.abs(u)-.62,.22));
    const lower = sstep(.77,.695,y);
    return new V3(power(u,.83)*(a+deltoid+crease+extra),
      y + .004*lower*Math.abs(u) ** 3 - .014*Math.max(0,v)**3*sstep(.979,yHi,y),
      z0 + power(v,.87)*(b+crease*.38+extra));
  };
  // Original spatial print: long broken patches at a few scales, with
  // scattered ivory cell interiors. Keeps the same motif over fabric seams
  // and never reads a Nintendo texture, screenshot pixels, or team color.
  const newColor = new THREE.Color();
  const field = p => {
    const {x,y,z}=p;
    return [
      Math.sin(31*x+37*z+1.36*Math.sin(31*y+4.1*z)) +
        .74*Math.sin(33*y-16*z+1.18*Math.sin(28*x+13*z)) +
        .39*Math.sin(74*x-46*y+41*z),
      Math.sin(25*x-41*y+27*z)+.69*Math.sin(51*z+22*x+15*y),
    ];
  };
  const print = p => {
    const [f,g]=field(p);
    return newColor.copy(sand).lerp(khaki,.93*sstep(.26,.64,g))
      .lerp(tan,sstep(-.12,.08,f)).lerp(cocoa,sstep(.64,.79,f));
  };
  const ring = (count, sample) => Array.from({length:count},(_,i)=>sample(TAU*i/count,i));
  const trimPattern = (g,liningV) => {
    // This is actual mesh geometry: cut crossing triangles at authored
    // color contours so an in-game material change or texture isn't needed.
    const A=g.attributes, P=A.position, N=A.normal, UV=A.uv, D=g.index.array;
    const verts=Array.from({length:P.count},(_,i)=>{
      const p=new V3().fromBufferAttribute(P,i);
      return {id:i,p,n:new V3().fromBufferAttribute(N,i),u:UV.getX(i),v:UV.getY(i),q:field(p)};
    });
    const pos=[], nrm=[], tex=[], idx=[], cids=[], lookup=Array.from({length:5},()=>new Map());
    const cuts=new Map(); let nextId=verts.length;
    const divide=(polygon,ch,border)=>{
      const lo=[], hi=[];
      for (let i=0;i<polygon.length;i++){
        const a=polygon[i],b=polygon[(i+1)%polygon.length];
        const d=a.q[ch]-border, e=b.q[ch]-border;
        (d<0?lo:hi).push(a);
        if ((d<0)===(e<0)) continue;
        const key=[Math.min(a.id,b.id),Math.max(a.id,b.id),ch,border].join('/');
        let v=cuts.get(key);
        if(!v){
          const t=d/(d-e);
          v={id:nextId++,p:a.p.clone().lerp(b.p,t),n:a.n.clone().lerp(b.n,t).normalize(),
            u:lerp(a.u,b.u,t),v:lerp(a.v,b.v,t),q:[lerp(a.q[0],b.q[0],t),lerp(a.q[1],b.q[1],t)]};
          cuts.set(key,v);
        }
        lo.push(v); hi.push(v);
      }
      return [lo,hi];
    };
    const add=(polygon,k)=>{
      if(polygon.length<3)return;
      const I=polygon.map(v=>{
        const seen=lookup[k].get(v);
        if(seen!==undefined)return seen;
        const j=cids.length; lookup[k].set(v,j); cids.push(k);
        pos.push(...v.p.toArray()); nrm.push(...v.n.toArray()); tex.push(v.u,v.v); return j;
      });
      for(let i=2;i<I.length;i++)idx.push(I[0],I[i-1],I[i]);
    };
    for(let i=0;i<D.length;i+=3){
      const triangle=[verts[D[i]],verts[D[i+1]],verts[D[i+2]]];
      if(liningV>=0 && triangle.every(p=>p.v<=liningV+1e-6)){add(triangle,4);continue;}
      const [light,dark]=divide(triangle,0,-.02);
      const [t,b]=divide(dark,0,.72);
      const [sa,kh]=divide(light,1,.53);
      add(sa,0);add(kh,1);add(t,2);add(b,3);
    }
    const out=new THREE.BufferGeometry();
    out.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    out.setAttribute('normal',new THREE.Float32BufferAttribute(nrm,3));
    out.setAttribute('uv',new THREE.Float32BufferAttribute(tex,2));
    out.setIndex(idx);
    return {out,cids};
  };
  const mesh = (rows, options, color, v3, weights, liningV=-1) => {
    let g = K.gridGeo(rows, options);
    if (lv>=3 && color===print) {
      const cut=trimPattern(g,liningV), palette=[sand,khaki,tan,cocoa,col(0x958366)];
      g=cut.out; color=(p,i)=>palette[cut.cids[i]];
    } else if(liningV>=0){
      const lining=col(0x958366);
      color=(p,i)=>g.attributes.uv.getY(i)<=liningV+1e-6?lining:print(p);
    }
    B.add(g, {ex:white, color, uv:true, v3, weights: (p,i) => weights(p,g.attributes.uv,i)});
  };
  // High-detail ivory/dark-rimmed print islands hug this newly authored
  // cloth at exactly its underlying skin weight, not a baked image plane.
  // Vary their radii and rotation by hand. No fabric is added at far LOD.
  const spot = (surface,hint,weights,uv,u,v,rx,ry,seed) => {
    const k=8, levels=[.68,.78,1];
    const coords=levels.map(f=>Array.from({length:k},(_,i)=>{
      const a=TAU*i/k, shake=1+.108*Math.sin(3*a+seed)+.05*Math.cos(5*a-seed);
      return [u+f*rx*shake*(Math.cos(a)+.20*Math.sin(a)),v+f*ry*shake*Math.sin(a)];
    }));
    mesh(coords.map(r=>r.map(([a,b])=>surface(a,b))),
      {outward:hint,poles:{start:surface(u,v)},uv:(i,j)=>uv(...coords[j][i%k]),poleUv:{start:uv(u,v)}},
      (p,i)=>i>=(k+1)&&i<levels.length*(k+1)?edge:ivory,jersey,weights);
  };
  const bodyW = p => O.teeWeights(p);
  const bodyHint = (p,out) => out.set(0,p.y,-.011);
  const torsoY = Array.from({length:m+1},(_,i)=>lerp(bandTop-.0015,yHi,i/m));
  torsoY.push(yHi+.0008,yHi-.004);
  const torsoRows = torsoY.map((y,i)=>ring(n,a=>torso(a,y,i>m ? -.005 : 0)));
  mesh(torsoRows, {outward:bodyHint}, print, jersey, bodyW);
  // Whole lower band, with turned inner rim. The top row is the new
  // torso's actual bottom row and uses the same weight field.
  if (lv >= 3) {
    const islands=[
      [-.75,.916,.072,.006],[-.48,.877,.071,.007],[-.65,.837,.092,.008],[-.51,.758,.071,.006],
      [-.88,.768,.085,.011],[-.34,.815,.045,.004],[.63,.897,.087,.007],[.86,.862,.096,.006],
      [.31,.824,.046,.005],[.52,.760,.084,.006],[.17,.746,.053,.007],[.87,.797,.113,.010],
      [2.55,.833,.083,.005],[2.76,.765,.092,.011],[2.25,.766,.070,.006],
      [2.95,.800,.095,.006],[3.23,.862,.067,.006],[3.59,.817,.101,.010],
      [3.38,.749,.084,.009],[3.95,.775,.078,.007],[3.75,.844,.085,.006],
    ];
    for (const [i,[a,y,x,h]] of islands.entries()) {
      spot((u,v)=>torso(u,v,.00105),bodyHint,bodyW,()=>[0,0],a,y,x,h,.7*i);
    }
  }
  const ribCols = lv>=3 ? 64 : n, ribs = ribCols/2;
  const band = lv===0?[[bandTop,0],[.700,.0018],[yLo,0],[yLo+.002,-.0042]]
    : [[bandTop,0], [.711,.00155],[.689,.0013],[yLo,0],[yLo+.002,-.0042]];

  mesh(band.map(([y,k],j)=>ring(ribCols,a=>torso(a,y,k+(j>0&&j<band.length-1?.00158*Math.cos(ribs*a):0)))),
    {outward:bodyHint}, (p,i)=>newColor.copy(cream).multiplyScalar(i%(ribCols+1)%2?1:.79),rib,bodyW);
  for (const side of ['L','R']) {
    const A = O.armSpec(side), frame = {};
    const stop = A.sW*.972, seam = stop-.030, begin = -.035;
    const nc = [8,12,16,20,24][lv], nr = [6,12,15,18,22][lv];
    const arc = (s,a,thickness=0) => {
      A.path.at(s,frame);
      const [u,v] = A.sec(a,s), r=Math.hypot(u,v)||1;
      const draft = .0088 + .0090*gauss(s-.075,.112)+.0071*gauss(s-seam+.043,.039)
        +.0021*Math.sin(116*s+2.4*Math.sin(a))*gauss(s-A.sE,.050);
      const root=sstep(-.034,.031,s);
      const ease=lerp(.001,lerp(draft,.0064,sstep(seam-.031,seam,s)),root);
      const k=(r+ease+thickness)/r;
      const p=frame.C.clone().addScaledVector(frame.l,u*k).addScaledVector(frame.f,v*k);
      // Sink the entire shoulder seam inside the independently drafted
      // torso at its start; progressively release it onto the actual arm.
      p.x -= A.sx * .067 * sstep(.038,begin,s);
      return p;
    };
    const skin = (p,uv,i) => {
      const s=uv.getY(i), a=uv.getX(i)*TAU, back=Math.max(0,-Math.sin(a));
      const shift=sstep(.015,.062,s), flex=sstep(A.sE-lerp(.014,.022,back),A.sE+lerp(.014,.030,back),s);
      const hand=sstep(A.sW-.011,A.sW+.013,s);
      const w=shift<1 ? bodyW(p).map(([k,v])=>[k,v*(1-shift)]) : [];
      return w.concat([['uArm'+side,shift*(1-flex)],['fArm'+side,shift*flex*(1-hand)],['hand'+side,shift*flex*hand]]);
    };
    const armHint = (p,out) => {
      const u=clamp((A.sh.y-p.y)/(A.sh.y-A.wr.y),0,1);
      out.copy(A.path.at(u*A.sW,frame).C);
    };
    const sewing = Array.from({length:nr+1},(_,i)=>lerp(begin,seam,i/nr));
    mesh(sewing.map(s=>ring(nc,a=>arc(s,a))),{outward:armHint,uv:(i,j)=>[i/nc,sewing[j]]},
      print,jersey,skin);
    if (lv >= 3) {
      const marks=[[1.23,.112,.19,.009],[1.89,.137,.15,.006],[.99,.189,.22,.010],[2.12,.221,.18,.006],
        [.82,.257,.22,.011],[1.55,.342,.16,.009],[.30,.353,.24,.010],[4.27,.134,.17,.006],
        [5.02,.190,.22,.010],[5.47,.273,.18,.009],[4.64,.349,.23,.010]];
      const phase=A.sx>0?.17:-.32;
      for (const [i,[a,t,x,h]] of marks.entries()) {
        spot((u,v)=>arc(v,u,.0011),armHint,skin,(a,t)=>[a/TAU,t],a+phase,t,x,h,.8*i);
      }
    }
    const cuffCols=lv>=3?32:nc;
    const cuff = lv===0?[[seam-.0017,0],[stop,.0007],[stop-.002,-.0034]]
      : [[seam-.0017,.0005],[seam+.003,.0010],[stop-.001,.0010],[stop+.0008,.0003],[stop-.0038,-.0023]];

    mesh(cuff.map(([s,k],j)=>ring(cuffCols,a=>arc(s,a,k+(j>0&&j<cuff.length-1?.00125*Math.cos(cuffCols*a/2):0)))),
      {outward:armHint,uv:(i,j)=>[i/cuffCols,cuff[j][0]]},
      (p,i)=>newColor.copy(cream).multiplyScalar(i%(cuffCols+1)%2?1:.78),rib,skin);
  }
  // Folded hood with an outer shell, turned lip and visible return lining.
  // The low middle droops toward the back while the wide roots cup the neck.
  const hn=[10,15,19,29,35][lv], hnProf=[
    [0,0],[.19,.36],[.40,.88],[.58,1.0],[.81,.73],[1.0,.28],
    [.97,-.33],[.67,-.65],[.43,-.48],[.19,-.27],[0,0],
  ];
  const hoodPoint=(u,ridge,height) => {
    const a=Math.PI+2.86*u, back=Math.max(0,Math.cos(u*Math.PI/2)); 
    const root=torso(a,.995,.0008);
    const reach=(.014+.049*back)*ridge;
    const sideLift=.015*gauss(Math.abs(u)-.73,.27);
    const foldRoot=sstep(1,.80,Math.abs(u));
    const rearDip=(.011+.083*back**1.46+.038*gauss(u,.23)*ridge)*ridge*foldRoot;
    const lipDip=.041*gauss(u,.32)*sstep(.15,.78,height);
    return root.add(new V3(Math.sin(a)*reach*foldRoot,
      foldRoot*(height*(.018+.018*back)+sideLift-lipDip)-rearDip,
      Math.cos(a)*reach*foldRoot));
  };
  const cuts=lv===0?[0,3,5,6,8,10]:lv===1?[0,2,3,5,6,7,9,10]:[0,1,2,3,4,5,6,7,8,9,10];
  const sections=cuts.map(i=>hnProf[i]), lip=cuts.indexOf(3);
  const hoodRows=sections.map(([t,v])=>Array.from({length:hn+1},(_,i)=>hoodPoint(lerp(-.994,.994,i/hn),t,v)));
  const hoodW=p=>[['chest',.89+.11*sstep(1.022,.932,p.y)],['neck',.11*(1-sstep(1.022,.932,p.y))]];
  const hoodHint=(p,out)=>out.set(p.x*.56,.982,-.031);
  // Single joined lining/lip/outer panel with one winding and weight
  // field. Tag the lining only as an attribute, never a free shell strip.
  mesh(hoodRows,{wrapU:false,outward:hoodHint},print,jersey,hoodW,lip/(sections.length-1));

  if(lv>=2){
    // Center back fold seam follows the hood's own outer shell.
    const lane=hnProf.slice(2,7).map(([r,h])=>[-.009,0,.009].map(u=>{
      const p=hoodPoint(u,r,h);p.z-=.00065;return p;
    }));
    mesh(lane,{wrapU:false,outward:(p,out)=>out.set(0,p.y,p.z+.10)},
      p=>print(p).multiplyScalar(.82),twill,hoodW);
  }
  // A shallow dark zipper with individual teeth indicated along its track;
  // pocket welts and hem tag are separately sewn into the new torso surface.
  const panel=(nu,nv,evaluate,color,v3=twill) => mesh(
    Array.from({length:nv+1},(_,j)=>Array.from({length:nu+1},(_,i)=>evaluate(i/nu,j/nv))),
    {wrapU:false,outward:(p,out)=>out.set(p.x,p.y,p.z-.1)},color,v3,bodyW);
  const zip=(u,v,w,h)=>{
    const y=lerp(yLo+.004,yHi,v);
    return torso((u-.5)*w,y,h+.00255*sstep(bandTop+.004,bandTop-.005,y));
  };
  panel(2, Math.max(10,m), (u,v)=>zip(u,v,.086,.0019),tape);
  const nz=[8,21,39,58,65][lv];
  panel(3,nz,(u,v)=>zip(u,.018+.960*v,.047,.0031),
    (p,i)=>newColor.copy(teeth).multiplyScalar(Math.floor(i/4)%2 ? 1.5 : 1),cl(PART.none,MC.plastic));
  const box=(x,y,sx,sy,h,color,v3=twill) => panel(2,2,(u,v)=>torso(x+(u-.5)*sx,y+(v-.5)*sy,h),color,v3);
  if (lv >= 1) {
    box(0,.975,.102,.016,.0042,teeth,cl(PART.none,MC.plastic));
    box(0,.977,.047,.008,.0049,tape,cl(PART.none,MC.plastic));
  }
  for (const s of [-1,1]) {
    const pocket=(u,v,h) => torso(s*lerp(.31,.91,u),lerp(.735,.813,v)-.054*v*u,
      h + .0032*Math.sin(Math.PI*u)*Math.sin(Math.PI*v));
    // Turn the diagonal hand-entry edge into a short, thick partially open
    // welt above a dark recessed backing, not a silhouette painted on the tee.
    const rise=u=>.0047*Math.sin(Math.PI*u)**.72;
    panel(lv>=3?9:4,lv>=3?7:4,(u,v)=>pocket(u,v,.00085+rise(u)*v**3),print);
    if(lv>=1){
      panel(lv>=3?10:4,1,(u,v)=>pocket(u,.935+v*.077,.0011),p=>print(p).multiplyScalar(.54));
      panel(lv>=3?10:4,2,(u,v)=>pocket(u,.978+v*.027,.0019+rise(u)),p=>print(p).multiplyScalar(.83));
    }
  }
  box(.244,.704,.193,.025,.0028,col(0x939699));
  if (lv >= 1) {
    box(.244,.704,.118,.015,.00335,col(0x333f64));
    box(.244,.705,.032,.009,.00385,col(0xd7d5d3));
  }
}

// Slot 9: Takoroka Nineties Nylon (S3 Clt_JKT061). Newly drafted
// nylon windbreaker from Nintendo look 14 and retail front/back/sides.
// The earlier Track Top builders/meshes are bypassed for this slot.
function addNinetiesNylon(B, lv) {
  const N=[12,20,23,46,56][lv], H=[5,9,12,22,26][lv];
  const C=x=>new THREE.Color(x), orange=C(0xe26841), rust=C(0xc15137),
    ivory=C(0xeeeadd), lime=C(0x9acb45), purple=C(0x8062b2),
    pale=C(0xa287ca), grape=C(0x57418c), stitch=C(0xfd9373);
  const nylon=cl(PART.hem,MC.twill), rib=cl(PART.hem,MC.rib), seal=cl(PART.none,MC.plastic);
  const mx=new THREE.Color(), MIN=.675, BELT=.714, NECK=1.003;
  const p=(u,v)=>Math.sign(u)*Math.abs(u)**v;
  const sections=[
    [.675,.122,.084], [.704,.130,.088], [.727,.139,.096], [.761,.137,.103],
    [.810,.126,.104], [.859,.126,.098], [.915,.139,.094], [.943,.137,.086],
    [.968,.108,.065], [.988,.078,.057], [1.003,.057,.049],
  ];
  const sw=(u,a,b)=>sstep(a,b,u);
  const contour=(a,y,h=0)=>{
    let j=1;while(j<sections.length-1&&sections[j][0]<y)j++;
    const l=sections[j-1],r=sections[j],t=clamp((y-l[0])/(r[0]-l[0]),0,1);
    const sin=Math.sin(a),cos=Math.cos(a),u=Math.abs(sin);
    const jkt=.0028*Math.sin(68*y+6*sin)*gauss(y-.748,.056);
    const arm=.045*gauss(y-.931,.029)*u**13;
    const sleeveFold=.0018*Math.sin(117*y+11*sin+.8*cos)*gauss(u-.72,.27);
    return new V3(p(sin,.81)*(lerp(l[1],r[1],t)+jkt+arm+sleeveFold+h),
      y+.00085*sw(y,.81,MIN)*u**3-.010*Math.max(0,cos)**3*sw(y,.975,NECK),
      -.012+p(cos,.86)*(lerp(l[2],r[2],t)+.52*jkt+sleeveFold+h));
  };
  const shellW=x=>{
    const w=O.teeWeights(x);
    const rest=w.find(r=>r[0]==='hips'), hem=w.find(r=>r[0]==='hemF'||r[0]==='hemB');
    if(rest&&hem){rest[1]+=.76*hem[1];hem[1]*=.24;}
    return w;
  };
  const aim=(p,o)=>o.set(0,p.y,-.012);
  const mesh=(rows,options,color,mat=nylon,weights=shellW)=>{
    const g=K.gridGeo(rows,options);
    B.add(g,{ex:CS.white,uv:true,color,v3:mat,weights:(p,i)=>weights(p,g.attributes.uv,i)});
  };
  const unit=(n,f)=>Array.from({length:n+1},(_,i)=>f(i/n,i));
  const around=(n,f)=>Array.from({length:n},(_,i)=>f(i/n*TAU,i));
  const division=a=>.795+.044*Math.abs(Math.sin(a))+.009*Math.max(0,-Math.cos(a));
  // Contours meet on one actual torso mesh, with palette vertices
  // cut along the real jacket's asymmetrical pattern. No stacked shells.
  const lowM=Math.ceil(H*.57), upM=Math.ceil(H*.75);
  const lowRows=unit(lowM,u=>around(N,a=>contour(a,lerp(BELT-.0018,division(a),u))));
  const upRows=unit(upM,u=>around(N,a=>contour(a,lerp(division(a),NECK,u))));
  mesh(lowRows,{outward:aim},orange);
  const shell=K.gridGeo(upRows,{outward:aim});
  const [ilo,ihi]=[1.65,4.59];
  const upper=a=>.980-.033*Math.abs(Math.sin(a));
  const area=(a,y,l,r,lo,hi)=>Math.min((a-l)*.13,(r-a)*.13,y-lo,hi-y);
  const line=(u,y)=>y+.023*u;
  const rearA=(a)=>Math.min(1,Math.abs((a-Math.PI)/1.20));
  const cuts=[
    {c:purple,f:(a,y)=>area(a,y,ilo,ihi,.910+.063*rearA(a)**.77,NECK-.005)},
    ...[.842,.887,.933].map(z=>({c:ivory,planes:[
      (a,y)=>a-.030,(a,y)=>1.66-a,
      (a,y)=>y-line(a/1.53,z),(a,y)=>line(a/1.53,z)+.0128-y,
    ]})),
    // On the back, a small excluded triangle makes the big diagonal
    // lime chevron read as a print rather than a row of flat bars.
    {c:lime,f:(a,y)=>Math.max(
      Math.min(area(a,y,2.13,3.22,.846-(a-2.13)*.018,.964-(a-2.13)*.076),
        -area(a,y,2.53,2.97,.872,.901-(a-2.53)*.032)),
      area(a,y,2.72,3.96,.829+(a-2.72)*.029,.855+(a-2.72)*.029),
      area(a,y,3.49,4.15,.842+(a-3.49)*.089,.879+(a-3.49)*.089)
    )},
    {c:lime,f:(a,y)=>Math.max(
      area(a,y,.026,1.99,division(a)+.0005,upper(a)),
      area(a,y,TAU-1.61,TAU-.33,division(a)+.0005,upper(a))
    )},
  ];
  const P=shell.attributes.position,Gn=shell.attributes.normal,U=shell.attributes.uv,ix=shell.index.array;
  const v=Array.from({length:P.count},(_,i)=>{
    const a=U.getX(i)*TAU,t=U.getY(i);
    return {i,a,y:lerp(division(a),NECK,t),p:new V3().fromBufferAttribute(P,i),n:new V3().fromBufferAttribute(Gn,i),q:[U.getX(i),t]};
  });
  const positions=[],normals=[],uvs=[],inds=[],colorIds=[];
  const joints=new Map(), rec=Array.from({length:cuts.length+1},()=>new Map());
  let next=v.length;
  const emit=(poly,k)=>{
    if(poly.length<3)return;
    const indices=poly.map(o=>{
      const seen=rec[k].get(o); if(seen!==undefined)return seen;
      const i=colorIds.length;rec[k].set(o,i);colorIds.push(k);
      positions.push(o.p.x,o.p.y,o.p.z);normals.push(o.n.x,o.n.y,o.n.z);uvs.push(...o.q);
      return i;
    });
    for(let i=2;i<indices.length;i++)inds.push(indices[0],indices[i-1],indices[i]);
  };
  const half=(part,f,tag)=>{
    const dull=[],pigment=[];
    for(let j=0;j<part.length;j++){
      const c=part[j],d=part[(j+1)%part.length],f0=f(c.a,c.y),f1=f(d.a,d.y);
      (f0>0?pigment:dull).push(c);
      if((f0>0)===(f1>0))continue;
      const key=tag+'/'+Math.min(c.i,d.i)+'/'+Math.max(c.i,d.i);
      let o=joints.get(key);
      if(!o){
        const t=f0/(f0-f1);
        o={i:next++,a:lerp(c.a,d.a,t),y:lerp(c.y,d.y,t),p:c.p.clone().lerp(d.p,t),
          n:c.n.clone().lerp(d.n,t).normalize(),q:[lerp(c.q[0],d.q[0],t),lerp(c.q[1],d.q[1],t)]};
        joints.set(key,o);
      }
      dull.push(o);pigment.push(o);
    }
    return [dull,pigment];
  };
  for(let i=0;i<ix.length;i+=3){
    let parts=[[v[ix[i]],v[ix[i+1]],v[ix[i+2]]]];
    for(let n=0;n<cuts.length&&parts.length;n++){
      const planes=cuts[n].planes??[cuts[n].f], rest=[];
      for(let poly of parts){
        if(planes.some(f=>poly.every(o=>f(o.a,o.y)<=0))){rest.push(poly);continue;}
        for(let j=0;j<planes.length&&poly.length;j++){
          const [dull,pigment]=half(poly,planes[j],n+'.'+j);
          if(dull.length>=3)rest.push(dull);
          poly=pigment;
        }
        emit(poly,n);
      }
      parts=rest;
    }
    for(const poly of parts)emit(poly,cuts.length);
  }
  const divided=new THREE.BufferGeometry();
  divided.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  divided.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  divided.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));divided.setIndex(inds);
  const colors=cuts.map(c=>c.c).concat([ivory]);
  B.add(divided,{ex:CS.white,color:(p,i)=>colors[colorIds[i]],uv:true,v3:nylon,weights:shellW});
  // Hardware and seam marks stay on the *triangulated* underlying shell,
  // even when coarse LOD chords deviate from the continuous drafting form.
  const onSurface=(a,y,h)=>{
    const au=((a/TAU%1+1)%1)*N, index=Math.floor(au), next=(index+1)%N, u=au-index;
    const boundary=lerp(division(index/N*TAU),division(next/N*TAU),u);
    const lower=y<boundary, rows=lower?lowRows:upRows, count=rows.length-1;
    const v=lower?clamp((y-(BELT-.0018))/(boundary-(BELT-.0018)),0,1):clamp((y-boundary)/(NECK-boundary),0,1);
    const v0=Math.min(count-1,Math.floor(v*count)), t=v*count-v0;
    const c=rows[v0][index],d=rows[v0][next],e=rows[v0+1][next],f=rows[v0+1][index];
    const q=t<=u?c.clone().multiplyScalar(1-u).addScaledVector(d,u-t).addScaledVector(e,t)
      :c.clone().multiplyScalar(1-t).addScaledVector(e,u).addScaledVector(f,t-u);
    if(y<BELT-.0018)q.y+=y-(BELT-.0018);
    return q.add(new V3(Math.sin(a)*h,0,Math.cos(a)*h));
  };
  const panel=(a0,a1,y0,y1,color,h=.00155,nu=lv>=3?12:6,nv=3,mat=nylon)=>{
    mesh(unit(nv,v=>unit(nu,u=>{
      const a=lerp(a0,a1,u),lo=typeof y0==='function'?y0(u,a):y0,hi=typeof y1==='function'?y1(u,a):y1;
      return onSurface(a,lerp(lo,hi,v),typeof h==='function'?h(u,v):h);
    })),{wrapU:false,outward:aim},color,mat);
  };
  const flapEdge=u=>.751+.0068*Math.abs(u*2-1)**5;
  panel(2.83,3.45,flapEdge,.773,grape,.0033,lv>=3?8:5,2);
  panel(2.86,3.42,u=>flapEdge(u)+.002,.771,purple,.0041,lv>=3?8:5,2);
  if(lv>=1){
    const button=(a,r,h)=>onSurface(Math.PI+Math.cos(a)*r*.062,.761+Math.sin(a)*r*.0039,h);
    mesh([[.60,.0055],[1,.0048]].map(([r,h])=>around(8,a=>button(a,r,h))),
      {outward:aim,poles:{start:button(0,0,.0064)}},pale,seal);
  }
  // Orange waistband is deliberately puckered/smocked, not the
  // hoodie's vertical knit. Its turned lower edge is part of the mesh.
  const beltRows=[[BELT,0],[.702,.0013],[.691,.0015],[MIN,.0006],[MIN+.0008,-.0037]];
  mesh(beltRows.map(([y,h],j)=>around(N,(a,i)=>contour(a,y,h+(j>0&&j<4?.00112*Math.cos((N/2|0)*a):0)))),
    {outward:aim},(p,i)=>Math.abs(p.x)<.038&&p.z>0?ivory:mx.copy(i%(N+1)%2?orange:stitch).multiplyScalar(.93),rib);
  // Upright orange windbreaker neck with rolled edges and a short front
  // gap. The interior returns to the collar opening as one continuous mesh.
  const neckRows=[[.995,.001],[1.004,.003],[1.023,.004],[1.031,.0028],
    [1.033,.001],[1.030,-.0028],[1.009,-.0034],[1.001,-.0038]];
  const collar=(a,y,h)=>new V3(Math.sin(a)*(.058+h),y-.008*Math.max(0,Math.cos(a))**3,-.012+Math.cos(a)*(.049+h));
  mesh(neckRows.map(([y,h])=>unit(lv>=3?Math.max(14,N-8):12,u=>collar(.073+(TAU-.146)*u,y,h))),
    {wrapU:false,outward:aim},(p,i)=>mx.copy(orange).lerp(rust,sw(p.y,1.027,1.038)*.43),nylon,
    ()=>[['chest',.84],['neck',.16]]);
  // Full lavendar molded zip track and geometric pull. Lower tracks
  // rise across the gathered binding rather than slicing through it.
  // Cross-section of actual stitched tape: both returns descend into
  // the modeled fabric, so it cannot read as thread suspended off the body.
  // Sample the torso's triangle rows at the front and the smocked band
  // separately to keep it conformal where skin and belt flex differently.
  const frontRoute=(a,y,h)=>y<BELT-.0018?contour(a,y,h):onSurface(a,y,h);
  const tapeLo=MIN+.005, tapeHi=NECK-.003;
  const tapeY=[tapeLo,.700,BELT-.0018,division(0),tapeHi];
  for(let j=1;j<lowM;j++)tapeY.push(lerp(BELT-.0018,division(0),j/lowM));
  for(let j=1;j<upM;j++)tapeY.push(lerp(division(0),NECK,j/upM));
  tapeY.sort((a,b)=>a-b);
  const tapeTop=y=>.0023+.0028*sw(y,BELT+.003,BELT-.010);
  const profile=[[-.054,-.0045],[-.044,0],[0,.0003],[.044,0],[.054,-.0045]];
  mesh(tapeY.map(y=>profile.map(([a,h],i)=>frontRoute(a,y,h+(i!==0&&i!==4?tapeTop(y):0)))),
    {wrapU:false,outward:aim},purple,seal);
  const teethY=unit(lv>=3?40:lv===0?8:12,u=>lerp(tapeLo+.003,tapeHi-.004,u));
  mesh(teethY.map(y=>[-.019,0,.019].map(a=>frontRoute(a,y,tapeTop(y)+.00095))),
    {wrapU:false,outward:aim},(p,i)=>Math.floor(i/3)%2?grape:pale,seal);
  mesh(unit(4,v=>unit(2,u=>{const q=collar((u-.5)*.125,lerp(NECK-.005,1.022,v),.0035);return q;})),
    {wrapU:false,outward:aim},pale,seal,()=>[['chest',.84],['neck',.16]]);
  if(lv>=1){
    for(const side of [-1,1]){
      const pocket=(u,v)=>{
        const a=side*(.54+.31*v+(u-.5)*.047);
        return onSurface(a,lerp(.755,.843,v),.0018+.0015*Math.sin(v*Math.PI));
      };
      mesh(unit(lv>=3?11:6,v=>unit(2,u=>pocket(u,v))),{wrapU:false,outward:aim},purple,nylon);
    }
    for(let i=0;i<3;i++) panel(.514+i*.057,.558+i*.071,.934-i*.003,.944-i*.003,rust,.004,2,1);
  }
  for(const side of ['L','R']){
    const A=O.armSpec(side), F={}, start=-.023,end=A.sW*.976,cuffStart=end-.036;
    const n=[8,12,16,25,30][lv];
    const points=(s,angle,off=0)=>{
      A.path.at(s,F);
      const [u,v]=A.sec(angle,s), len=Math.hypot(u,v)||1;
      const fit=.010+.015*gauss(s-.091,.105)+.011*gauss(s-cuffStart+.045,.046)
        +.0038*Math.sin(111*s+3.2*Math.sin(angle))*gauss(s-A.sE,.054);
      const g=lerp(.003,lerp(fit,.008,sw(s,cuffStart-.040,cuffStart)),sw(s,start,.030));
      const k=(len+g+off)/len;
      const q=F.C.clone().addScaledVector(F.l,u*k).addScaledVector(F.f,v*k);
      q.x-=A.sx*.096*sw(s,.040,start);
      return q;
    };
    const armAim=(p,o)=>{const u=clamp((A.sh.y-p.y)/(A.sh.y-A.wr.y),0,1);o.copy(A.path.at(u*A.sW,F).C);};
    const weight=(p,uv,i)=>{
      const s=uv.getY(i), back=Math.max(0,-Math.sin(uv.getX(i)*TAU));
      const attach=sw(s,.017,.060), f=sw(s,A.sE-lerp(.014,.022,back),A.sE+lerp(.014,.030,back));
      const hw=sw(s,A.sW-.011,A.sW+.013);
      const w=attach<1?shellW(p).map(([a,b])=>[a,b*(1-attach)]):[];
      return w.concat([['uArm'+side,attach*(1-f)],['fArm'+side,attach*f*(1-hw)],['hand'+side,attach*f*hw]]);
    };
    const fabric=(lo,hi,m,color,h=0,mat=nylon,arc=null)=>{
      const at=unit(m,u=>lerp(lo,hi,u));
      mesh(at.map(s=>arc?unit(n,u=>points(s,lerp(arc[0],arc[1],u),h)):around(n,a=>points(s,a,h))),
        {wrapU:!arc,outward:armAim,uv:(i,j)=>[(arc?lerp(arc[0],arc[1],i/n):TAU*i/n)/TAU,at[j]]},color,mat,weight);
    };
    if(side==='R'){
      fabric(start,.106,Math.ceil(H*.49),purple);
      fabric(.106,.126,2,ivory);
      fabric(.126,cuffStart,Math.ceil(H*.83),orange);
      if(lv>=1)fabric(.053,.061,1,ivory,.0014,nylon,[-1.05,1.08]);
    }else{
      fabric(start,.155,Math.ceil(H*.58),lime);
      for(const y of [.040,.076,.118]) if(lv>=1||y!==.076)fabric(y,y+.012,2,ivory,.0014);
      fabric(.155,cuffStart,Math.ceil(H*.78),orange);
      fabric(.151,cuffStart,Math.ceil(H*.61),ivory,.0028,nylon,[-1.06,1.28]);
      fabric(.151,cuffStart,Math.ceil(H*.30),lime,.00264,nylon,[1.28,1.85]);
      if(lv>=2)for(let j=0;j<3;j++)fabric(cuffStart-.040+j*.010,cuffStart-.034+j*.010,1,rust,.0042,nylon,[.24,.68]);
    }
    const cuff=[[cuffStart-.0015,.0003],[cuffStart+.003,.0012],[end-.002,.0016],[end,.0010],[end-.003,-.0026]];
    const nc=lv>=3?36:n;
    mesh(cuff.map(([s,h],j)=>around(nc,a=>points(s,a,h+(j>0&&j<4?.0015*Math.cos(a*(nc/2|0)):0)))),
      {outward:armAim,uv:(i,j)=>[i/nc,cuff[j][0]]},(p,i)=>i%(nc+1)%2?purple:grape,rib,weight);
  }
}

export { addDustcloudHoodie, addNinetiesNylon };
