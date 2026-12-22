// Procedural Splat Dualies skins. +Z is the muzzle, +Y is up; art never moves the two native grip sockets.
// Side, rear, and oblique reference: archived S3 Normal turntable and the S3 Enperry / Twinklez turntables.
// Order uses the distinctly different one-piece profile in the SplatNet Order Dualie Replicas render.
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
  body.add(shell([[-.108,.027],[-.088,.027],[-.078,.030],[-.081,.034],[-.108,.033]],.009,0,.0005),C.frame,M.satin);
  for(const s of[-1,1])segment(body,.0112,[s*.009,.029,.001],[s*.014,.029,.001],C.frame,M.satin,14);
}
function collarAndHorn(body,ink,C,order=false){
  // Recessed face: the ink button ends behind the rolled front lip. Open horn profile has both outer wall
  // and an inset inside face, so front/oblique views do not read as a solid disk.
  const oz=order?.100:.101;
  body.add(zlathe(capProfile(.0145,oz,.124),0,Y,0,20),order?'#99958f':C.band,order?M.metal:M.gloss);
  body.add(zlathe([[.008,.119],[.014,.119],[.017,.124],[.020,.137],[.025,.154],[.0304,.174],[.031,.179],[.030,.182],[.0275,.1833],[.024,.1825],[.0225,.178],[.019,.169],[.014,.163],[.007,.163],[.007,.160],[.008,.119]],0,Y,0,24),order?'#8d8c86':C.grip,order?M.metal:M.gloss);
  // Owner ink remains on the tip, not the fixed lip/junction. Order's SplatNet horn has a silver face
  // so only the recessed small centre takes paint (there is no coloured wrap on its bottle).
  if(order){
    body.add(zlathe([[.0058,.165],[.018,.169],[.022,.175],[.0225,.179],[.017,.1805],[.009,.177],[.0058,.176]],0,Y,0,20),'#787874',M.metal);
    ink.add(zlathe(capProfile(.0058,.167,.174),0,Y,0,14));
  }else{
    body.add(zlathe([[.0064,.163],[.020,.168],[.023,.174],[.024,.178],[.022,.180],[.016,.1796],[.011,.1775],[.0064,.173]],0,Y,0,22),C.band,M.gloss);
    ink.add(zlathe([[0,.1755],[.006,.176],[.0125,.1775],[.0138,.1795],[.0122,.1812],[.006,.1817],[0,.1817]],0,Y,0,18));
  }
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
  tank(coral?body:ink,[[0,-.048],[.029,-.048],[.0335,-.044],[.034,-.037],[.034,.027],[.033,.034],[.026,.042],[.016,.046],[0,.046]],coral?'#bfc6cc':'#ffffff',coral?M.metal:M.gloss);
  tank(body,[[.012,-.049],[.011,-.053],[.013,-.055],[.029,-.055],[.034,-.052],[.035,-.047],[.0345,-.041],[.032,-.039],[.030,-.043],[.012,-.049]],C.cap,coral?M.gloss:M.satin);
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
    g(oval(-.011,0,.037,.030),.009,.031,'#a9a495',M.metal);
    g(oval(-.011,0,.032,.025),.004,.0377,'#78796f',M.satin);
    g(oval(-.016,0,.018,.019),.002,.0402,'#b3aaa0',M.metal,.00045);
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
// Order has neither the conventional triangular pin, thin upper cover, extruded ink-colored heel nor
// exposed coloured grip. Its ivory casting joins a horned rear, handgrip and pendant forward prong.
function order(d){
  const body=new Pieces(),ink=new Pieces(),trigger=new Pieces();
  // Single continuous concave shell outline (no membrane in the central opening). Broader round front
  // and deep grip, narrowed/tapered at the two hollow-looking horn tips.
  const outline=[[-.100,.072],[-.091,.076],[-.069,.067],[-.050,.068],[-.021,.080],[.012,.098],[.043,.105],[.077,.105],[.092,.103],[.099,.096],[.098,.085],[.094,.080],[.097,.061],[.104,.046],[.113,.027],[.119,.006],[.118,-.011],[.113,-.027],[.102,-.047],[.098,-.060],[.101,-.067],[.099,-.076],[.094,-.079],[.087,-.075],[.082,-.065],[.079,-.051],[.083,-.033],[.091,-.007],[.092,.009],[.087,.028],[.078,.046],[.067,.060],[.058,.064],[.046,.062],[.033,.051],[.018,.035],[.002,.023],[-.001,.009],[-.004,-.012],[-.009,-.030],[-.011,-.048],[-.010,-.058],[-.014,-.064],[-.025,-.066],[-.035,-.063],[-.039,-.057],[-.039,-.046],[-.031,-.015],[-.028,.006],[-.030,.025],[-.039,.038],[-.054,.045],[-.070,.051],[-.090,.061],[-.100,.067]];
  const ivory='#e8d8c4';
  const g=shell(outline,.030,0,.0034);
  // Organic edges dome in three dimensions. In particular the rear tip and forward tail thin along X.
  const p=g.attributes.position;
  for(let i=0;i<p.count;i++){const z=p.getZ(i),y=p.getY(i),rear=Math.max(.26,Math.min(1,(z+.110)/.063)),front=y<.01&&z>.070?Math.max(.45,Math.min(1,(y+.090)/.058)):1;p.setX(i,p.getX(i)*Math.min(rear,front));}
  g.computeVertexNormals();body.add(g,ivory,M.gloss);
  // The very shallow round casting marks are ivory, not high-contrast screws.
  for(const s of[-1,1])for(const [y,z,r] of [[.061,-.024,.0058],[.086,.047,.006],[.062,.079,.0048]]){
    segment(body,r,[s*.0155,y,z],[s*.0164,y,z],'#d8c7b6',M.satin);
    segment(body,r*.81,[s*.0164,y,z],[s*.0169,y,z],'#dfcfbd',M.gloss);
  }
  collarAndHorn(body,ink,BASE,true);
  const tc=[0,-.082,-.056],ang=-.66;
  const bottle=(prof,col,mat,seg=20)=>body.add(zlathe(prof,0,0,0,seg).rotateX(ang).translate(...tc),col,mat);
  bottle([[0,-.058],[.028,-.058],[.030,-.055],[.031,-.049],[.028,.012],[.025,.017],[.019,.020],[.016,.020],[0,.018]],'#93918a',M.metal);
  bottle([[.019,.015],[.025,.016],[.027,.020],[.025,.023],[.014,.025],[.013,.022],[.019,.020]],'#c0b9ad',M.metal);
  bottle([[0,.020],[.013,.020],[.014,.024],[.011,.030],[.005,.032],[0,.031]],'#817e76',M.metal,14);
  bottle([[.005,.028],[.009,.030],[.009,.041],[.007,.043],[0,.043]],'#a59b8f',M.metal,14);
  const lineStart=[0,-.065,-.035],lineEnd=[0,-.052,.087];
  body.add(pipe([lineStart,[0,-.082,-.018],[0,-.085,.006],[0,-.079,.030],[0,-.065,.052],lineEnd],.0036,18,8),'#777772',M.metal);
  segment(body,.0115,[0,-.052,.057],[0,-.052,.084],'#9d9b93',M.metal);
  segment(body,.0060,[0,-.052,.084],[0,-.052,.105],'#b0aaa0',M.metal);
  // The little warm-grey moving ridge sits behind the shell; it still animates on the native hinge.
  trigger.add(shell([[.014,.030],[.027,.035],[.034,.029],[.035,.020],[.030,.012],[.023,.015],[.025,.021]],.010,0,.001),'#ccc0b4',M.satin);
  return rebuild(d,{body,ink,parts:{trigger:part(trigger,TRIGGER_PIVOT)},muzzle:[0,Y,Z]});
}
export function buildSplatDualies(d,row='Maneuver_Normal_00',hand='right'){
  if(row==='Maneuver_Normal_O')return order(d);
  if(!['Maneuver_Normal_00','Maneuver_Normal_01','Maneuver_Normal_02'].includes(row))throw new RangeError('Unknown Splat Dualies appearance: '+row);
  return classic(d,row,hand);
}
