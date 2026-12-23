// Procedural Splat Dualies skins. +Z is the muzzle, +Y is up; art never moves the two native grip sockets.
// Side, rear, and oblique reference: archived S3 Normal turntable and the S3 Enperry / Twinklez turntables.
import { Pieces, M, THREE, box, zlathe, cyl, pipe, slab, part, TRIGGER_PIVOT, rebuild } from './kit.mjs';

const BASE = Object.freeze({ frame:'#1d1e22', rim:'#303035', panel:'#29282b', grip:'#2f8a3a', band:'#c02a8e', joint:'#c02a8e', trigger:'#339139', sleeve:'#232327', hose:'#888b87', cap:'#292a2f', hole:'#302532' });
const GOLD = Object.freeze({ frame:'#191d30', rim:'#282b3c', panel:'#202436', grip:'#d3ab33', band:'#ecebe6', joint:'#ecebe6', trigger:'#bf9632', sleeve:'#222533', hose:'#898b83', cap:'#27293b', hole:'#4b463e' });
const CORAL = Object.freeze({ frame:'#ed4e53', rim:'#ff7565', panel:'#eb5653', grip:'#e1e1df', band:'#52dfa9', joint:'#77a7ee', trigger:'#6fabef', sleeve:'#ec4c52', hose:'#69746c', cap:'#f24d59', hole:'#50937e' });
const Y = .068, Z = .184;
const dark = '#292930';
const capProfile = (r,a,b) => [[0,a],[r*.89,a],[r,a+.001],[r,b-.001],[r*.9,b],[0,b]];
const shell=(outer,t,x=0,b=.0007,holes=[])=>slab(outer,t,x,b,holes);
const segment=(bag,r,a,b,color,mat=M.satin,n=12)=>bag.add(cyl(r,a,b,n),color,mat);
const point=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);

// A tapered rounded handgrip (and not a generic box/extra trigger guard). Rings are rounded rectangles,
// with independent centres and cross sections so the flared heel follows the S3 silhouette.
function gripLoft(rings) {
  const p=[],idx=[],n=12;
  for (const [y,z,w,l] of rings) {
    for(let j=0;j<n;j++){
      const a=2*Math.PI*j/n,c=Math.cos(a),s=Math.sin(a);
      p.push(w*Math.sign(c)*Math.pow(Math.abs(c),.54), y, z+l*Math.sign(s)*Math.pow(Math.abs(s),.54));
    }
  }
  for(let k=1;k<rings.length;k++)for(let j=0;j<n;j++) {
    const a=(k-1)*n+j,b=(k-1)*n+(j+1)%n;idx.push(a,a+n,b,b,a+n,b+n);
  }
  for(let i=1;i<n-1;i++){idx.push(0,i,i+1);const o=n*(rings.length-1);idx.push(o,o+i+1,o+i);}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setIndex(idx);g.computeVertexNormals();return g;
}
function triangularBody(body,C){
  // A continuous negative-space opening. The nose is the deep end of the shell; the tail is a thin leaf,
  // not the raised solid trapezoid of the earlier model. Sloping ridge plus recessed cheek, both sides.
  const hull=[[-.088,.032],[-.078,.035],[-.063,.049],[-.041,.068],[-.017,.080],[.016,.090],[.060,.097],[.103,.100],[.104,.051],[.085,.046],[.059,.035],[.037,.019],[.023,.016],[.011,.020],[-.003,.021],[-.012,.012],[-.031,.013],[-.053,.021],[-.078,.027],[-.088,.027]];
  const gap=[[-.068,.032],[-.053,.042],[-.037,.055],[-.037,.023],[-.049,.025]];
  const core=shell(hull,.023,0,.00065,[gap]);
  const within=z=>.46+.54*Math.min(1,Math.max(0,(z+.074)/.109));
  const taper=(g)=>{const a=g.attributes.position;for(let i=0;i<a.count;i++)a.setX(i,a.getX(i)*within(a.getZ(i)));g.computeVertexNormals();return g;};
  body.add(taper(core),C.rim,M.satin);
  const inset=[[-.030,.059],[-.012,.073],[.017,.083],[.059,.090],[.097,.094],[.097,.056],[.084,.052],[.055,.040],[.034,.026],[.025,.023],[.015,.029],[.001,.029],[-.009,.025],[-.016,.019],[-.029,.019]];
  for(const s of[-1,1])body.add(taper(shell(inset,.0015,s*.0119,.00045)),C.panel,M.satin);
  if(C===BASE){
    // Shallow molded rails, confined to the existing side silhouette.
    const brow=[[-.026,.060],[-.013,.073],[.017,.084],[.060,.091],[.096,.096],
      [.096,.092],[.059,.087],[.017,.080],[-.011,.069],[-.026,.056]];
    const cheek=[[-.022,.023],[-.007,.027],[.009,.029],[.023,.024],[.033,.027],
      [.063,.041],[.085,.051],[.087,.048],[.063,.038],[.033,.023],[.023,.020],
      [.009,.025],[-.007,.023],[-.022,.019]];
    for(const s of [-1,1]){
      body.add(taper(shell(brow,.0016,s*.0128,.00035)),'#3b3a3d',M.satin);
      body.add(taper(shell(cheek,.0014,s*.0128,.00030)),'#343438',M.satin);
    }
  }
  body.add(shell([[-.108,.027],[-.088,.027],[-.078,.030],[-.081,.034],[-.108,.033]],.009,0,.0005),C.frame,M.satin);
  for(const s of[-1,1])segment(body,.0112,[s*.009,.029,.001],[s*.014,.029,.001],C.frame,M.satin,14);
}
function collarAndHorn(body,ink,C){
  // Recessed face: the ink button ends behind the rolled front lip. Open horn profile has both outer wall
  // and an inset inside face, so front/oblique views do not read as a solid disk.
  body.add(zlathe(capProfile(.0145,.101,.124),0,Y,0,20),C.band,M.gloss);
  body.add(zlathe([[.008,.119],[.014,.119],[.017,.124],[.020,.137],[.025,.154],[.0304,.174],[.031,.179],[.030,.182],[.0275,.1833],[.024,.1825],[.0225,.178],[.019,.169],[.014,.163],[.007,.163],[.007,.160],[.008,.119]],0,Y,0,24),C.grip,M.gloss);
  // Owner ink remains on the tip, not the fixed lip/junction.
  body.add(zlathe([[.0064,.163],[.020,.168],[.023,.174],[.024,.178],[.022,.180],[.016,.1796],[.011,.1775],[.0064,.173]],0,Y,0,22),C.band,M.gloss);
  ink.add(zlathe([[0,.1755],[.006,.176],[.0125,.1775],[.0138,.1795],[.0122,.1812],[.006,.1817],[0,.1817]],0,Y,0,18));
}
function crown(body,s){
  // Independent, small geometric brand mark. Neither a Nintendo decal nor an extracted texture.
  const glyph=(pts,col='#e6dfcb')=>body.add(shell(pts,.0007,s*.01315,0),col,M.print);
  glyph([[.022,.066],[.026,.058],[.031,.057],[.035,.059],[.037,.065],[.043,.061],[.049,.067],[.047,.073],[.040,.069],[.036,.075],[.032,.068],[.027,.072],[.030,.063]]);
  for(const [z,y,w] of [[.017,.049,.007],[.027,.050,.006],[.037,.052,.0065],[.049,.054,.006]]){
    glyph([[z,y],[z+w,y+.002],[z+w-.002,y+.008],[z-.002,y+.006]]);
  }
}
function slashPrint(body,s){
  // Raised, light lightning strokes (not a copied logo) following the shallow curve of the cheek.
  for(const z of [.004,.023,.044,.065]){
    const y=.039+(z+.005)*.31;
    body.add(shell([[z,y],[z+.007,y+.010],[z+.011,y+.007],[z+.017,y+.015],[z+.012,y+.003],[z+.008,y+.006]],.00062,s*.0132,0),'#f5b1a0',M.print);
  }
}
function footTank(body,ink,C,gold,coral,hand) {
  // In the turntable the reservoir rises TOWARD the grip. Its two ends are different: hex-socket cap
  // behind; neck and long sleeve toward the hand. Earlier horizontal hose floated short of this neck.
  const Tc=[0,-.080,-.078],pitch=-.36;
  const tank=(bag,p,color,mat,seg=20)=>bag.add(zlathe(p,0,0,0,seg).rotateX(pitch).translate(...Tc),color,mat);
  tank(coral?body:ink,[[0,-.048],[.029,-.048],[.0335,-.044],[.034,-.037],[.034,.027],[.033,.034],[.026,.042],[.016,.046],[0,.046]],coral?'#bac2bc':'#ffffff',coral?M.satin:M.gloss,coral?10:20);
  tank(body,[[.012,-.049],[.011,-.053],[.013,-.055],[.029,-.055],[.034,-.052],[.035,-.047],[.0345,-.041],[.032,-.039],[.030,-.043],[.012,-.049]],C.cap,coral?M.gloss:M.satin,coral?10:20);
  tank(body,[[0,-.049],[.008,-.049],[.008,-.0525],[.0125,-.054],[.013,-.053],[.011,-.050]],gold?'#847b59':'#54534c',M.metal,8);
  const p=[0,-.073,-.044],q=[0,-.047,.039],front=[0,.042,.103],start=[0,-.009,.101];
  segment(body,.0125,p,point(p,q,.18),dark,M.satin);
  segment(body,.0098,point(p,q,.10),point(p,q,.94),C.sleeve,M.satin);
  segment(body,.0067,point(p,q,.92),q,'#555451',M.metal);
  body.add(pipe([q,[0,-.034,.045],[0,-.027,.064],[0,-.019,.083],start],.0020,13,7),C.hose,M.metal);
  segment(body,.0090,start,point(start,front,.91),coral?C.band:C.sleeve,M.satin);
  segment(body,.0073,start,point(start,front,.12),dark,M.satin);
  segment(body,.0125,point(start,front,.82),[0,.050,.101],C.joint,M.gloss);
  if(coral){
    // Only the OUTSIDE face of the pair has the chunky display. Each hand gets the appropriate side;
    // its face lies in the inclined side wall of the bottle, not perpendicular on the end.
    const s=hand==='left'?1:-1;
    const g=(pts,t,x,col,mat=M.satin,b=.0008)=>body.add(shell(pts,t,0,b).rotateX(pitch).translate(s*x,Tc[1],Tc[2]),col,mat);
    const oval=(cz,cy,w,h)=>[[cz-w*.63,cy-h],[cz+w*.48,cy-h],[cz+w*.91,cy-h*.68],[cz+w,cy-h*.26],[cz+w*.87,cy+h*.56],[cz+w*.41,cy+h],[cz-w*.55,cy+h],[cz-w*.93,cy+h*.63],[cz-w,cy-h*.41]];
    // Satin silver perimeter reads as a solid cast bezel under the game lighting, not black chrome.
    g(oval(-.011,0,.037,.030),.009,.031,'#c2c8bd',M.satin,.00145);
    g(oval(-.011,0,.032,.025),.004,.0377,'#707b72',M.satin);
    g(oval(-.016,0,.018,.019),.002,.0402,'#c4cbbf',M.satin,.00045);
    // Tiny cast markings near the display, following the same outward face on both hands.
    for(const y of [-.010,-.004,.002]){
      g([[.006,y],[.018,y+.002],[.018,y+.004],[.006,y+.002]],.00045,.04005,'#c8d1c4',M.print,0);
    }
    g(oval(-.016,0,.014,.014),.001,.042,'#a4dbbf',M.lens,.0002);
    g([[-.025,.003],[-.020,.007],[-.013,.002],[-.009,.005],[-.010,0],[-.014,-.001],[-.020,.002],[-.024,-.001]],.0006,.043,'#526e63',M.print,0);
    for(const [z,y] of [[-.025,-.020],[.011,-.015],[-.028,.018],[.009,.017]]){
      const sc=new THREE.CylinderGeometry(.002,.002,.001,7).rotateZ(Math.PI/2).translate(s*.0395,y,z).rotateX(pitch).translate(0,Tc[1],Tc[2]);body.add(sc,'#565953',M.metal);
    }
  }
}
function classic(d,row,hand){
  const gold=row==='Maneuver_Normal_01',coral=row==='Maneuver_Normal_02',C=gold?GOLD:coral?CORAL:BASE;
  const body=new Pieces(),ink=new Pieces(),trigger=new Pieces();
  triangularBody(body,C);collarAndHorn(body,ink,C);
  body.add(gripLoft([[-.066,-.018,.011,.012],[-.061,-.016,.016,.020],[-.048,-.015,.0165,.023],[-.006,-.003,.0128,.018],[.020,.002,.0125,.016],[.033,.004,.012,.014]]),C.grip,coral||gold?M.metal:M.gloss);
  // The grip/trigger are under the shell's rear half; the long silver hose frames the same negative space
  // as the reference in lieu of a fictitious box guard. Hinge remains exactly the native pivot.
  trigger.add(shell([[.018,.033],[.028,.034],[.031,.029],[.034,.018],[.043,.007],[.041,.003],[.034,.005],[.024,.014],[.019,.024]],.009,0,.001),C.trigger,M.satin);
  for(const s of[-1,1]){if(gold)crown(body,s);if(coral)slashPrint(body,s);}
  footTank(body,ink,C,gold,coral,hand);
  return rebuild(d,{body,ink,parts:{trigger:part(trigger,TRIGGER_PIVOT)},muzzle:[0,Y,Z]});
}
export function buildSplatDualies(d,row='Maneuver_Normal_00',hand='right'){
  if(!['Maneuver_Normal_00','Maneuver_Normal_01','Maneuver_Normal_02'].includes(row))throw new RangeError('Unknown Splat Dualies appearance: '+row);
  return classic(d,row,hand);
}
