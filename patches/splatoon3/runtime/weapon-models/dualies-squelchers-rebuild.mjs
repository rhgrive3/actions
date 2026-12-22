// Dualie Squelchers are not two copies of a single power-tool shell. The right has a flat
// vented rear, side dial and battery lead; the left has a fork around an exposed rear roller
// and an inset forward cheek. +Z points forward and the holder's right is -X.
// Reference: archive refs/s3-maneuver-dual.3d.png; the archived rotation is the CUSTOM kit.
// Custom / Hoofz: Wst_Maneuver_Dual_{01,02}.png in Leanny/splat3 @ 7280ff9 plus the two
// respective S3 turntables. No reference imagery is embedded or loaded by the game.
import { Pieces, M, THREE, slab, zlathe, ylathe, xlathe, pipe, pistolGrip,
  TRIGGER_PIVOT, part, rebuild } from './kit.mjs';

const C = {red:'#bd3426', seam:'#73261c', dark:'#242425', rubber:'#19191b', rail:'#393a3b',
  edge:'#57595a', milk:'#f3f2e6', ink:'#231f25', denim:'#88a8cf', indigo:'#4c6894',
  spot:'#427684', orange:'#fb722d', aqua:'#40d7bb', label:'#f3e4d3', yellow:'#f3d538', blue:'#30376a'};

// Hard-edged ink stripes wrap the outside half of each Hoofz shell. Split the actual faces
// at the bands (including chamfers); vertex-colour gradients or overlaid coplanar decals would
// blur/flicker. Do this on asset build only; no texture, material or per-frame work is added.
function zebra(p, g, phase = 0) {
  const a = g.attributes.position, n = g.attributes.normal, ix=g.index;
  const pos=[], norm=[], colors=[], tr=[], black=new THREE.Color(C.ink), white=new THREE.Color(C.milk);
  const read=i=>[a.getX(i),a.getY(i),a.getZ(i),n.getX(i),n.getY(i),n.getZ(i)];
  const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
  const field=([x,y,z])=>z + .45*y + .046*Math.abs(x) + .006*Math.sin(79*y+19*z+phase)
    + .005*Math.cos(67*z-54*y+.4*phase) + .0035*Math.sin(119*y+73*z+phase);
  function clip(poly,cut,above) {
    const out=[];
    for(let j=0;j<poly.length;j++){
      const a=poly[j], b=poly[(j+1)%poly.length], av=a[6]-cut,bv=b[6]-cut;
      const insideA=above?av>=0:av<=0,insideB=above?bv>=0:bv<=0;
      if(insideA)out.push(a);
      if(insideA!==insideB)out.push(mix(a,b,av/(av-bv)));
    }
    return out;
  }
  function emit(poly,c){
    if(poly.length<3)return;
    const start=pos.length/3;
    for(const v of poly){pos.push(v[0],v[1],v[2]);const h=Math.hypot(...v.slice(3,6))||1;
      norm.push(v[3]/h,v[4]/h,v[5]/h);colors.push(c.r,c.g,c.b);}
    for(let j=2;j<poly.length;j++)tr.push(start,start+j-1,start+j);
  }
  function visit(A,B,D,depth){
    const tri=[A,B,D];
    const span=tri.map((v,i)=>{const w=tri[(i+1)%3];return Math.hypot(v[1]-w[1],v[2]-w[2]);});
    const m=span.indexOf(Math.max(...span));
    if(depth<5&&span[m]>.038){const u=tri[m],v=tri[(m+1)%3],w=tri[(m+2)%3], mid=mix(u,v,.5);
      visit(u,mid,w,depth+1);visit(mid,v,w,depth+1);return;}
    const poly=tri.map(v=>[...v,field(v)]), ts=poly.map(v=>v[6]), lo=Math.min(...ts), hi=Math.max(...ts);
    // Alternating narrow/broad irregular bands; changing width follows the tapered shell.
    const L=.036;
    for(let k=Math.floor(lo/L);k<=Math.floor(hi/L);k++){const t=k*L, mid=t+L*(.46+.19*Math.sin(k*1.73+.6)+.07*Math.cos(k*2.33+phase));
      const band=clip(clip(poly,t,true),t+L,false);
      emit(clip(band,mid,false),black);emit(clip(band,mid,true),white);}
  }
  for(let j=0;j<(ix?ix.count:a.count);j+=3){
    const verts=[j,j+1,j+2].map(v=>read(ix?ix.getX(v):v));
    // The flat split face lies inside the clamshell: no need to stripe or submit it.
    if(verts.every(v=>Math.abs(v[0])<1e-6))continue;
    visit(...verts,0);
  }
  const out=new THREE.BufferGeometry();
  out.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  out.setAttribute('normal',new THREE.Float32BufferAttribute(norm,3));
  out.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  out.setAttribute('aMat',new THREE.Float32BufferAttribute(new Float32Array(pos.length/3).fill(M.satin),1));
  out.setIndex(tr);p.list.push(out);g.dispose();
}

// Thin geometry markings, all authored from simple shapes rather than logo textures.
function face(p,pts,x,col,mat=M.print) {
  // Markings are a single outward-facing layer. No invisible rear faces or extruded edges.
  const s=Math.sign(x),g=new THREE.BufferGeometry(),flank=pts.map(([z,y])=>new THREE.Vector2(z,y));
  const ix=[];
  for(const [a,b,c] of THREE.ShapeUtils.triangulateShape(flank,[])){
    const [z,y]=pts[a], cross=(pts[b][1]-y)*(pts[c][0]-z)-(pts[b][0]-z)*(pts[c][1]-y);
    ix.push(a,cross*s>0?b:c,cross*s>0?c:b);
  }
  g.setAttribute('position',new THREE.Float32BufferAttribute(pts.flatMap(([z,y])=>[x,y,z]),3));
  g.setAttribute('normal',new THREE.Float32BufferAttribute(pts.flatMap(()=>[s,0,0]),3));
  g.setIndex(ix);p.add(g,col,mat);
}
function tag(p,x,z,y,w,h,col){
  return face(p,[[z-w/2,y-h/2],[z+w/2,y-h/2],[z+w/2,y+h/2],[z-w/2,y+h/2]],x,col);
}
function glyphs(p,x,z,y,s,col,dir=1){
  // A broken stencil/cartouche with square glyphs. dir keeps the graphic legible on either side.
  const bits=['110101011','101110111','111001101'];
  for(let r=0;r<3;r++)for(let i=0;i<bits[r].length;i++){
    if(bits[r][i]!=='1')continue;
    const start=i;while(bits[r][i+1]==='1')i++;
    const l=i-start+1;
    tag(p,x,z+dir*(start+(l-1)*.5)*s,y-r*s,l*s*.92,s*.80,col);
  }
}
const outlineA=[[-.098,.053],[-.103,.072],[-.100,.109],[-.091,.119],[-.007,.118],
  [.006,.113],[.048,.110],[.057,.106],[.113,.089],[.118,.085],[.116,.069],
  [.095,.061],[.070,.059],[.057,.043],[.019,.044],[-.007,.055],[-.045,.067]];
const outlineB=[[-.100,.044],[-.104,.053],[-.110,.055],[-.111,.063],[-.103,.066],
  [-.096,.071],[-.094,.091],[-.100,.104],[-.111,.106],[-.109,.112],[-.100,.113],
  [-.099,.121],[-.023,.121],[-.013,.123],[.003,.117],[.019,.113],[.101,.094],
  [.117,.090],[.118,.083],[.084,.081],[.064,.084],[.046,.080],[.009,.048],[-.010,.045]];
const lowerA=[[-.101,.084],[-.092,.097],[.099,.095],[.113,.078],[.099,.065],
  [.070,.061],[.058,.044],[.021,.040],[-.011,.048],[-.071,.033],[-.085,.040]];
const lowerB=[[-.086,.097],[.108,.095],[.120,.081],[.117,.061],[.053,.050],
  [.003,.044],[-.052,.045],[-.071,.065]];
const batt=[[-.062,-.077],[-.057,-.065],[-.042,-.056],[.010,-.054],
  [.031,-.057],[.045,-.069],[.043,-.078],[.015,-.079],[.005,-.085],[-.047,-.085]];
const gripPad=[[-.014,.046],[.021,.046],[.011,.028],[-.003,-.054],[-.029,-.058],[-.024,-.018]];
const rightSlot=[[-.091,.081],[-.039,.084],[-.035,.108],[-.090,.106]];
function splitCase(body,points,width,out,hoof,bv,phase=0) {
  for(const s of [-1,1]) {
    const geo=slab(points,width/2,s*width/4,bv);
    if(hoof&&s===out)zebra(body,geo,phase);else body.add(geo,hoof?C.denim:C.red,M.satin);
  }
}

export function buildSquelchers(d,kit='base',hand='right') {
  const right=hand==='right', outside=right?-1:1, hoof=kit==='hoofz', custom=kit==='custom';
  const body=new Pieces(), ink=new Pieces();
  const trig=pistolGrip(body,{color:hoof?C.indigo:C.seam,triggerColor:C.rubber,guard:false,base:false});
  // Black lower tool tray and a wedge moulding; the left rear opening is actual negative space.
  body.add(slab(right?lowerA:lowerB,.037,0,.0024),C.dark,M.satin);
  splitCase(body,right?outlineA:outlineB,.045,outside,hoof,.0017);
  if(!right){
    const ys=[[0,.066],[.007,.066],[.0085,.069]];
    for(let k=0;k<5;k++){const y=.070+k*.006;ys.push([.009,y],[.009,y+.002],[.0069,y+.004]);}
    ys.push([.0069,.101],[0,.101]);
    body.add(ylathe(ys,0,0,-.102,12).scale(1.33,1,1),C.rail,M.metal);
  }
  // Raked handle and clamshell pad are centred on the native hand frame, not on its cable.
  splitCase(body,gripPad,.029,outside,hoof,.0011,.7);
  // The native moving trigger hinges behind this short fixed lip, not in mid-air.
  body.add(slab([[.017,.043],[.041,.047],[.041,.034],[.033,.030],[.024,.031]],.010,0,.001),C.dark,M.satin);
  body.add(slab([[-.059,-.075],[-.048,-.080],[.039,-.067],[.048,-.073],
    [.047,-.088],[.037,-.098],[-.042,-.105],[-.055,-.099]],.050,0,.0028),C.dark,M.rubber);
  splitCase(body,batt,.051,outside,hoof,.0016,1.1);
  body.add(zlathe([[0,-.066],[.008,-.066],[.009,-.062],[.009,-.056],[0,-.056]],0,-.070,0,12),C.rubber,M.satin);
  for(const sx of [-1,1]){
    const X=sx*.02292, O=sx*.02336;
    if(right){
      face(body,rightSlot,X,hoof&&sx===outside?C.milk:(hoof?C.indigo:C.seam));
      for(let k=0;k<4;k++){const y=.081+k*.0057;face(body,[[-.090,y],[-.041,y+.003],[-.040,y+.0055],[-.090,y+.0025]],O,C.dark);}
      const axle=(profile,z,y,col)=>body.add(xlathe(sx>0?profile:profile.map(([r,x])=>[r,-x]).reverse(),0,y,z,16),col,M.satin);
      axle([[0,.020],[.014,.020],[.017,.023],[.015,.027],[.012,.028],[0,.028]],.073,.067,hoof?(sx===outside?C.dark:C.indigo):C.seam);
      axle([[0,.027],[.0124,.027],[.0124,.030],[.009,.032],[.007,.032],[.006,.030],[0,.030]],.073,.067,C.dark);
      if(sx===outside){
        const px=sx*.02384;
        tag(body,px,-.067,.113,.043,.007,hoof?C.aqua:C.label);
        tag(body,sx*.02432,-.083,.113,.007,.005,hoof?C.orange:C.seam);
        glyphs(body,sx*.02432,-.072,.114,.00165,hoof?C.spot:C.dark);
        if(custom){
          const badge=[[-.004,.069],[.003,.064],[.042,.065],[.052,.073],[.049,.088],[.041,.092],[.003,.093],[-.005,.085]];
          face(body,badge,px,C.blue);face(body,badge.map(([z,y])=>[.023+(z-.023)*.91,.079+(y-.079)*.84]),sx*.02445,C.yellow);
          glyphs(body,sx*.025,.001,.083,.0048,C.blue);
        }else if(!hoof){glyphs(body,px,-.015,.083,.0043,C.label);}
      }
    }else{
      // Recessed vents run *across* the upper and lower margins on this hand.
      for(let k=0;k<4;k++){const z=-.050+k*.012;
        face(body,[[z,.119],[z+.005,.119],[z+.007,.105],[z+.002,.104]],X,C.dark);}
      for(let k=0;k<3;k++){const z=-.038+k*.014;
        face(body,[[z,.050],[z+.005,.050],[z+.003,.062],[z-.002,.061]],X,C.dark);}
      for(const [z,y] of [[.035,.058],[.065,.065]])
        body.add(xlathe([[0,-.020],[.004,-.020],[.004,.020],[0,.020]],0,y,z,8),C.rail,M.metal);
    }
    // Deep rubber grip chevrons slope through the flank, not horizontally across air.
    for(let k=0;k<6;k++){const y=-.041+k*.010, z=-.020+k*.0019;
      face(body,[[z,y],[z+.018,y+.007],[z+.019,y+.010],[z,y+.0034]],sx*.01491,C.dark);}
    tag(body,sx*.02592,.020,-.086,.027,.010,C.label);
    tag(body,sx*.02642,.020,-.086,.024,.0078,C.dark);
    glyphs(body,sx*.02690,.011,-.084,.00185,C.label);
    if(!hoof||sx!==outside)glyphs(body,sx*.026,-.043,-.067,.0017,C.label);
  }
  if(right){
    // Right only: pack-to-nose lead. The other hand's open space is visible in the turntable.
    body.add(pipe([[-.008,-.055,-.002],[-.007,-.032,.017],[-.006,.005,.063],
      [-.005,.028,.107],[-.004,.043,.119],[-.003,.060,.114]],.00285,17,6),C.rubber,M.rubber);
  }
  // A short ribbed collar steps down to the slender stem then up to a broad, shouldered cap.
  const stem=[[0,.111],[.012,.111],[.013,.118]];
  if(custom){
    // Wide stepped shoulder gives way to two narrow raised rings and a longer plain neck.
    stem.push([.014,.119],[.014,.126],[.011,.128],[.011,.132],
      [.0126,.133],[.0126,.136],[.011,.137],[.011,.141],
      [.0118,.142],[.0118,.145],[.009,.147]);
  } else for(let k=0;k<4;k++){
    const z=.119+k*.009;
    stem.push([.0135-k*.0006,z],[.0134-k*.0006,z+.0027],[.010-k*.0006,z+.0065]);
  }
  stem.push([.009,.157],[.0073,.165],[.0073,.188],[.009,.193],[0,.193]);
  body.add(zlathe(stem,0,.068,0,16),C.rubber,M.rubber);
  const tip=zlathe([[0,.187],[.009,.187],[.0115,.190],[.012,.194],[.016,.197],
    [.016,.201],[.0148,.202],[.016,.204],[.016,.210],[.0148,.212],[.014,.236],
    [.0135,.240],[.0116,.241],[.0062,.241],[.0053,.239],[.005,.234],[0,.234]],0,.068,0,20);
  // Hoofz nozzle is fixed dark in the official icon and the turntable. Keep the recessed
  // ink surface at the bore dynamic rather than tinting the spike cuff or entire sleeve.
  if(hoof)body.add(tip,C.rubber,M.satin);else ink.add(tip);
  if(hoof)ink.add(zlathe([[0,.2344],[.005,.2344],[.005,.235],[0,.235]],0,.068,0,12));
  if(hoof&&right){
    body.add(zlathe([[.014,.195],[.019,.196],[.019,.207],[.014,.209]],0,.068,0,18),C.edge,M.metal);
    for(let i=0;i<6;i++){
      const ang=i*Math.PI/3, vx=Math.cos(ang),vy=Math.sin(ang);
      const pin=new THREE.ConeGeometry(.0062,.014,7).rotateZ(ang-Math.PI/2)
        .translate(vx*.024,.068+vy*.024,.2015);
      body.add(pin,'#a9b4ba',M.metal);
    }
  }
  return rebuild(d,{body,ink,parts:{trigger:part(trig,TRIGGER_PIVOT)},muzzle:[0,.068,.242]});
}
