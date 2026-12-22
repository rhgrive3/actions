// Glooga family, single-hand mesh in native Dualies space (+Z forward).
// Side and end profiles are authored from observation of the paired base render
// and the twelve Deco turntable frames; no texture, retail vertices or logo used.
import { Pieces, M, slab, roundRect, zlathe, zcyl, pipe, box, cyl, part, TRIGGER_PIVOT, rebuild } from './kit.mjs';

const BASE = Object.freeze({ shell:'#2346c0', inner:'#a92327', sole:'#a22628', trigger:'#bd2828', drum:'#9c9d9d', collar:'#54575a', rim:'#c1c2be', wire:'#a7aaa8' });
const DECO = Object.freeze({ shell:'#efbe0a', inner:'#262327', sole:'#202024', trigger:'#aeb0ad', drum:'#997c43', collar:'#514537', rim:'#b49b62', wire:'#a59370' });

// Six real openings, in two groups. Their caps and side walls are part of
// each cheek rather than black strips on top of a solid box.
function slot(z,y,length,width) {
  const a=-.51, c=Math.cos(a), s=Math.sin(a);
  const r=width/2, straight=length/2-r, pts=[];
  for(const end of [1,-1])for(let j=0;j<=3;j++){
    const ang=Math.PI*j/3+(end<0?Math.PI:0), u=r*Math.cos(ang), v=end*straight+r*Math.sin(ang);
    pts.push([z+u*c+v*s,y-u*s+v*c]);
  }
  return pts;
}
const caseEdge=[
  [-.030,.103],[-.026,.110],[.115,.110],[.124,.107],[.126,.101],
  [.126,.040],[.122,.033],[.055,.033],[.052,.046],[-.024,.046],[-.030,.050],
];
const holes=[
  ...[-.009,.012,.033].map(z=>slot(z,.077,.040,.0084)),
  ...[.051,.072,.093].map(z=>slot(z,.086,.0215,.0068)),
];
const cheek = .0278, wear = '#c7c6c0', print = '#363942', violet = '#38359a';
export function buildGlooga(d,deco=false) {
  const C=deco?DECO:BASE, body=new Pieces(),ink=new Pieces(),trig=new Pieces();
  const add=(g,c,m=M.satin)=>body.add(g,c,m);
  const cut=(poly,t,x,col,b=.001,m=M.satin)=>add(slab(poly,t,x,b),col,m);
  const bulk=(w,h,l,x,y,z,c)=>add(box(w,h,l,x,y,z,.23,12,6),c);
  // Front and rear verticals enclose one large empty rectangular window. The
  // rear vertical straddles the native grip axis (x=0,z=.25*y) at the palm.
  const grip=[[-.009,.052],[.030,.051],[.024,.033],[.003,-.066],[-.021,-.065],[-.024,-.060]];
  const front=[[.102,.045],[.124,.045],[.120,.023],[.099,-.075],[.081,-.073],[.080,-.065]];
  cut(grip,.034,0,C.shell,.0023);cut(front,.035,0,C.shell,.0023);
  const sole=[[-.024,-.059],[.009,-.062],[.080,-.064],[.099,-.074],[.094,-.082],[-.011,-.080],[-.026,-.068]];
  cut(sole,.036,0,C.sole,.0014);
  // Red underbeam and paddle on the base, black beam and pale metal paddle on Deco.
  cut([[.001,.050],[.117,.050],[.121,.041],[.116,.026],[.039,.026],[.029,.020],[.012,.025]],.037,0,C.inner,.0018);
  const lever=[[.021,.034],[.043,.033],[.038,.018],[.030,-.005],[.047,-.025],[.045,-.030],[.020,-.028],[.018,-.005]];
  trig.add(slab(lever,.019,0,.0013),C.trigger,M.satin);
  // A thin lid and sill bridge the two pierced cheeks. Set the contrasting
  // cartridges behind the vents, away from the cheek wall so parallax survives.
  bulk(.054,.009,.147,0,.105,.048,C.shell);
  bulk(.051,.008,.152,0,.049,.048,C.shell);
  bulk(.052,.059,.009,0,.077,.120,C.shell);
  ink.add(zlathe([[0,-.096],[.019,-.096],[.021,-.090],[.021,.038],[.019,.044],[0,.044]],0,.076,0,18),'#ffffff',M.gloss);
  add(zcyl(.021,.042,.119,0,.076,18),C.inner);
  for(const sx of [-1,1]){
    add(slab(caseEdge,.005,sx*cheek,.00065,holes),C.shell,M.gloss);
    const x=sx*.03055;
    // On the standard version these are fine louvres; Deco has a blue nameplate
    // and small triangular symbol. These are original non-lettering motifs.
    if(deco){
      cut(roundRect(.083,.056,.025,.0063,.0012,2),.0008,x,violet,0,M.print);
      cut([[.096,.037],[.103,.047],[.111,.037]],.0008,x,print,0,M.print);
      for(const zz of [.065,.082,.099]) cut([[zz,.0553],[zz+.007,.0553],[zz+.007,.0568],[zz,.0568]],.0005,sx*.0312,'#6b67cc',0,M.print);
    }else{
      for(const y of [.052,.058,.064])for(const [za,zb] of [[.058,.079],[.083,.109]])
        cut(roundRect((za+zb)/2,y,(zb-za)/2,.00087,.0007,2),.0006,x,print,0,M.print);
    }
    const stickerX=sx*.01845;
    cut(roundRect(.018,-.073,.012,.0026,.0004,2),.0006,stickerX,wear,0,M.print);
    for(let j=0;j<5;j++)cut([[.008+j*.004,-.0744],[.009+j*.004,-.0718],[.011+j*.004,-.0718],[.010+j*.004,-.0744]],.00035,sx*.01882,print,0,M.print);
    if(deco){
      // Reverse the arrow direction on the front and rear uprights, following
      // the Deco view. Recessed shoulder and feet are intentionally left clear.
      for(const rear of [true,false])for(let j=0;j<5;j++){
        const y=-.050+j*.014, z=rear?(.003+(y+.008)*.20):(.099+(y+.008)*.20), v=rear?1:-1;
        cut([[-.0078,-.0045],[0,.0006],[.0078,-.0045],[.0068,.0012],[0,.007],[-.0068,.0012]].map(([a,b])=>[z+a,y+b*v]),.00055,sx*(rear?.01735:.01785),violet,0,M.print);
      }
    }
  }
  // Concentric rear cartridge support, stepped dark clamp rings and the short
  // low rod/pad visible underneath it in the end view.
  const turned=(profile,col,n=20,y=.076)=>add(zlathe(profile,0,y,0,n),col,M.metal);
  turned([[0,-.115],[.018,-.115],[.026,-.110],[.028,-.105],[.028,-.099],[.022,-.095],[.022,-.092],[0,-.092]],C.drum);
  turned([[.021,-.100],[.033,-.099],[.035,-.095],[.035,-.090],[.031,-.087],[.023,-.087]],C.collar);
  turned([[.021,-.085],[.032,-.084],[.033,-.080],[.032,-.076],[.021,-.075]],C.rim);
  turned([[.021,-.077],[.030,-.076],[.030,-.064],[.025,-.060],[.021,-.060]],C.collar);
  add(zcyl(.0045,-.114,-.006,0,.035,12),C.rim,M.metal);
  for(const zz of [-.098,-.081])bulk(.015,.028,.009,0,.048,zz,C.collar);
  add(zcyl(.011,-.119,-.111,0,.035,14),C.collar);
  // Pale cable makes a continuous loop over the rear cartridge, with both
  // return legs actually buried in the cheeks rather than floating overhead.
  add(pipe([[-.026,.050,-.009],[-.031,.052,-.032],[-.031,.067,-.043],[-.029,.106,-.046],[-.022,.120,-.053],
    [0,.124,-.071],[.021,.116,-.089],[.026,.098,-.095],[.026,.078,-.093]],.0025,26,6),deco?'#c7bcb4':'#dbccc1',M.rubber);
  // Faceted, perforated-looking tip around the separate dark outlet, its end
  // coincident with the existing muzzle. A patterned collar replaces a flat disk.
  turned([[0,.125],[.023,.125],[.026,.129],[.026,.139],[.023,.144],[0,.144]],C.collar,20,.070);
  // Machined shoulder and inset outlet: the standard is visibly planar;
  // Deco adds a dark-bronze step around the socket rather than a smooth dome.
  const shoulder=[[.012,.139],[.024,.139],[.024,.144],[.021,.149],[.016,.153],[.016,.157]];
  const socket=[[.016,.157],[.014,.158],[.011,.158],[.010,.161],[.006,.161],[.006,.153],[.012,.153]];
  turned(shoulder.concat(socket.slice(1)),C.rim,deco?16:8,.070);
  if(deco)turned([[.011,.154],[.0163,.154],[.017,.155],[.017,.157],[.016,.1585],[.013,.1585],[.011,.157]],C.collar,16,.070);
  for(let j=0;j<14;j++){
    const a=j*Math.PI/7, x=Math.cos(a)*.0258,y=.070+Math.sin(a)*.0258;
    add(cyl(.0014,[x*.974,.070+(y-.070)*.974,.130],[x,y,.139],6),C.drum,M.metal);
  }
  add(zcyl(.0074,.154,.159,0,.070,14),'#25272b',M.rubber);
  // Distinct connected wire bail in front of the dyed shell. The raised saddle
  // runs across X; the bottom folds back into a retaining seat on the front leg.
  const left=[[-.012,.009,.111],[-.022,.001,.121],[-.025,-.004,.143],[-.028,.003,.148],[-.032,.054,.135],
    [-.032,.084,.132],[-.030,.096,.138],[-.023,.133,.163],[-.021,.139,.167]];
  const crown=[[-.017,.135,.166],[-.009,.120,.156],[0,.116,.154],[.009,.120,.156],[.017,.135,.166]];
  add(pipe([...left,...crown,...left.slice().reverse().map(([x,y,z])=>[-x,y,z])],.0019,54,7),C.wire,M.metal);
  return rebuild(d,{body,ink,parts:{trigger:part(trig,TRIGGER_PIVOT)},muzzle:[0,.07,.162]});
}
export const buildGloogaDeco=d=>{const result=buildGlooga(d,true);result.variantSourceRow='Maneuver_Gallon_01';result.baseModelId='s3-maneuver-gallon';return result;};
