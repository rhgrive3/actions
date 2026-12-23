// ガエンFF / ガエンFFカスタム: authored from the Nintendo product and rotating views.
// Shared geometry; the custom kit changes the enamel and the small hose-end cuff,
// not the amber hand frame, metal, rubber or team-coloured recesses.
import {
  THREE, V, Pieces, M, box, xcyl, zlathe, ylathe, slab, smoothOutline,
  pipe, pistolGrip, TRIGGER_PIVOT, part, rebuild,
} from './kit.mjs';

const dark = '#24252a', rubber = '#292928', silver = '#b7bab9', shaded = '#797e80';
const amber = '#ecc331', paper = '#f4f1e5';

// A narrowing flat lever with a shallow crown. The side and top silhouettes taper
// independently; a uniformly extruded slab would make the tail square in plan.
function lever() {
  const p = [], ix = [], section = [[-.74,-1],[.74,-1],[1,-.55],[1,.50],[.62,1],[-.62,1],[-1,.50],[-1,-.55]];
  const stations = [
    [-.095,.064,.005,.0020],[-.089,.065,.010,.0030],[-.056,.069,.012,.0050],
    [-.022,.073,.014,.0075],[.018,.075,.0145,.0090],[.063,.074,.016,.0130],
    [.088,.071,.0165,.0160],[.095,.070,.016,.0155],
  ];
  for (const [z,y,w,h] of stations) for (const [u,v] of section) p.push(w*u,y+h*v,z);
  for(let j=0;j<stations.length-1;j++)for(let i=0;i<8;i++){
    const a=j*8+i,b=j*8+(i+1)%8;ix.push(a,b,b+8,a,b+8,a+8);
  }
  const last=p.length/3-8;for(let i=1;i<7;i++)ix.push(0,i+1,i,last,last+i,last+i+1);
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  g.setIndex(ix);g.computeVertexNormals();return g;
}

// Partial label conforming to the bottle. The small marks are original plain
// bars, not a retail texture or a reproduction of a brand label.
function labelArc(rad, y0, y1, a0, a1, seg=12) {
  const p=[], ix=[];
  for(let j=0;j<=seg;j++){
    const a=a0+(a1-a0)*j/seg,x=rad*Math.sin(a),z=rad*Math.cos(a);
    p.push(x,y0,z,x,y1,z); if(j) {const i=j*2-2;ix.push(i,i+2,i+1,i+2,i+3,i+1);}
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  g.setIndex(ix);g.computeVertexNormals();return g;
}

export function buildDouser(d, custom=false) {
  const enamel=custom?'#d9b42e':'#c4272b', cuff=custom?'#245db4':'#2f9a4a';
  const b=new Pieces(), ink=new Pieces();
  const tr=pistolGrip(b,{color:dark,base:false,guard:false,triggerColor:dark});
  b.add(lever(), dark, M.satin);
  b.add(slab([[-.047,.068],[-.040,.050],[-.018,.049],[-.012,.037],[.011,.034],
    [.022,.047],[.087,.054],[.091,.072]],.027,0,.0018),dark,M.satin);
  b.add(slab([[-.010,.077],[.008,.094],[.015,.094],[.022,.081]],.011,0,.0009),silver,M.satin);
  for(const s of [-1,1])
    b.add(xcyl(.0032,s*.014,s*.0163,.077,.013,10),silver,M.metal);

  // Asymmetric D-shaped opening cut through the broad, bevelled amber frame.
  // It meets the grip at the rear and the lever at the top.
  const frame=[[.008,.051],[.045,.054],[.104,.053],[.113,.041],[.115,-.010],
    [.107,-.038],[.085,-.055],[.058,-.058],[.032,-.052],[.019,-.035],[.014,-.002]];
  const opening=[[.044,.032],[.067,.035],[.090,.026],[.097,.006],[.093,-.017],
    [.080,-.032],[.061,-.038],[.044,-.034],[.038,-.023],[.039,.001]];
  b.add(slab(smoothOutline(frame,32),.022,0,.0024,[smoothOutline(opening,26)]),amber,M.gloss);
  b.add(box(.031,.020,.036,0,-.009,.015,.22,10,6),paper,M.satin);
  b.add(xcyl(.0031,-.014,.014,.044,.019,10),shaded,M.metal);
  b.add(xcyl(.0034,-.014,.014,-.047,-.012,10),silver,M.metal);

  const top=(profile,colour,mat=M.satin,n=20)=>b.add(zlathe(profile,0,.070,0,n),colour,mat);
  top([[0,.080],[.015,.080],[.020,.085],[.020,.096],[0,.096]],enamel,M.satin);
  top([[.017,.094],[.021,.096],[.021,.106],[.023,.110],[.023,.115],[.018,.119],[.012,.120]],silver);
  top([[.011,.114],[.013,.118],[.014,.132],[.016,.138],[.016,.181],[.018,.187],
    [.019,.190],[.019,.195],[.017,.199],[.017,.211],[.020,.214]],shaded);
  top([[.014,.134],[.0175,.137],[.0175,.178],[.016,.180]],silver);
  // Bell lip and the little black tab underneath, clearly visible in profile.
  top([[.017,.209],[.022,.212],[.0235,.227],[.026,.236],[.034,.245],[.036,.250],
    [.036,.268],[.034,.273],[.028,.274],[.026,.271],[.026,.266]],enamel,M.gloss,28);
  b.add(slab([[.229,.047],[.234,.044],[.235,.032],[.253,.032],[.256,.035],[.256,.030],
    [.230,.030]],.010,0,.0008),dark,M.rubber);
  top([[0,.264],[.0265,.264],[.0265,.267],[0,.267]],silver);
  // Six small visible insets in the face. The colour sits *inside* the dark
  // wells rather than occupying the entire end of the nozzle.
  for(let j=-1;j<5;j++){
    const a=j*Math.PI*2/5, x=j<0?0:Math.sin(a)*.0160, y=.070+(j<0?0:Math.cos(a)*.0160);
    const r=j<0?.0085:.00665;
    b.add(zlathe([[r*.99,.2668],[r,.2694],[r*.89,.2711],[r*.77,.2712],
      [r*.66,.2685]],x,y,0,12),silver,M.satin);
    b.add(zlathe([[0,.2673],[r*.72,.2673],[r*.72,.2684],[0,.2684]],x,y,0,12),dark,M.rubber);
    ink.add(zlathe([[0,.2685],[r*.36,.2685],[r*.37,.2689],[0,.2690]],x,y,0,10));
  }

  // The tilted bottle has a broad protective foot, enamel barrel and a stepped
  // metal shoulder. Both finishes use the same casting and attachment transform.
  const bottle=new Pieces();
  const ring=(profile,colour,mat,n=24)=>bottle.add(ylathe(profile,0,0,0,n),colour,mat);
  ring([[0,-.090],[.029,-.090],[.0328,-.088],[.0350,-.084],
    [.0354,-.081],[.0354,-.077],[.0346,-.074],[.032,-.072]],rubber,M.rubber);
  ring([[.032,-.072],[.0326,-.069],[.0326,-.043],[.0320,-.038],
    [.0320,-.035]],enamel,M.gloss);
  // A narrow enamel lip separates the shoulder band from the label.
  ring([[.0320,-.038],[.0330,-.0365],[.0331,-.034],
    [.0329,-.032],[.032,-.031]],enamel,M.satin);
  ring([[.032,-.031],[.0321,-.028],[.0311,-.0265],[.0291,-.025],
    [.029,-.022],[.026,-.020],[.023,-.019]],silver,M.metal);
  ring([[.023,-.019],[.0235,-.016],[.021,-.014],[.018,-.013],
    [.018,-.006],[.023,-.004],[.023,.006],[.019,.010],
    [.013,.011],[.013,.021],[0,.021]],shaded,M.satin);
  // Wide fixed yellow label with restrained, original marks. This remains a
  // distinct finish on the yellow custom bottle and is not team ink.
  for(const [a,bnd,c] of [[1.38,4.63,'#e9bf40'],[2.15,2.23,dark],[2.34,2.41,dark],[2.5,2.63,dark]]){
    const mark=c===dark;bottle.add(labelArc(mark?.03302:.03285,mark?-.062:-.067,mark?-.049:-.044,a,bnd,mark?2:20),c,M.satin);
  }
  b.merge(bottle.transform(g=>g.rotateX(.58).translate(0,-.066,-.018)));

  // One visibly connected, bent hose. It departs the metal elbow, bows
  // forward under the guard, doubles back, and ends at the small coloured cuff.
  const stem=[-.003,-.070,-.017],start=[-.006,-.071,.009];
  b.add(pipe([stem,[-.004,-.071,-.004],start],.012,6,10),silver,M.satin);
  const hose=[[-.006,-.071,.006],[-.006,-.069,.040],[-.007,-.063,.069],
    [-.009,-.066,.082],[-.012,-.079,.088],[-.017,-.093,.083],[-.021,-.101,.068],
    [-.023,-.104,.046],[-.025,-.101,.022],[-.028,-.092,-.003],[-.032,-.089,-.030],
    [-.034,-.094,-.055],[-.036,-.104,-.069]];
  b.add(pipe(hose,.009,29,9),rubber,M.rubber);
  const A=V(...hose[hose.length-1]), B=V(...hose[hose.length-2]), tip=new Pieces();
  tip.add(ylathe([[0,-.030],[.011,-.030],[.013,-.027],[.013,-.017],[.011,-.014],[.011,-.002],
    [.010,.001],[0,.001]],0,0,0,14),silver,M.satin);
  tip.add(ylathe([[.0132,-.030],[.0132,-.021],[.012,-.019]],0,0,0,14),paper,M.satin);
  tip.add(ylathe([[0,-.042],[.010,-.042],[.013,-.039],[.013,-.030],[0,-.030]],0,0,0,14),cuff,M.satin);
  const q=new THREE.Quaternion().setFromUnitVectors(V(0,1,0),B.sub(A).normalize());
  b.merge(tip.transform(g=>g.applyQuaternion(q).translate(A.x,A.y,A.z)));
  return rebuild(d,{body:b,ink,parts:{trigger:part(tr,TRIGGER_PIVOT)},muzzle:[0,.070,.274]});
}
