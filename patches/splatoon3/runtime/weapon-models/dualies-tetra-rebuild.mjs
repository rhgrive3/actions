// One Tetra shoe per hand. Form: Nintendo's Dark three-quarter display and the
// Light rotation sheet (Side, toe-on and heel-on); kit finishes: Stepper_00/01.
// The tongue folds into a flat eye, the cheek is inset, and the split rocker
// wraps around its bellows. No retail geometry/images or extra runtime draws.
import {Pieces,M,box,zlathe,ring,cyl,slab,smoothOutline,pistolGrip,TRIGGER_PIVOT,
  part,rebuild,THREE,ylathe} from './kit.mjs';

const shell = (poly,w,b,n=0) => slab(n?smoothOutline(poly,n):poly,w,0,b);
const buffer = (p,ix) => {
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setIndex(ix);g.computeVertexNormals();return g;
};
// A band swept along the curvature of the sole. Bevel widths are in metres
// rather than percentages, so the highlight does not spread across the toe.
function rocker(rows,xoff=0) {
  const p=[],ix=[];
  for(const[z,y,w,h] of rows){
    const b=Math.min(.0021,h*.35,w*.18),lo=xoff-w,hi=xoff+w;
    for(const[x,dy] of [[lo+b,h],[hi-b,h],[hi,h-b],[hi,-h+b],[hi-b,-h],[lo+b,-h],[lo,-h+b],[lo,h-b]])
      p.push(x,y+dy,z);
  }
  const last=(rows.length-1)*8;
  for(let j=0;j<last;j+=8)for(let k=0;k<8;k++){const a=j+k,b=j+(k+1)%8;ix.push(a,b+8,b,a,a+8,b+8);}
  for(let k=1;k<7;k++)ix.push(0,k,k+1,last,last+k+1,last+k);
  return buffer(p,ix);
}

// Collapsing a lathe pole in finalize() makes one indexed triangle per slice
// repeat the pole vertex. Trim those zero-area faces without touching vertex
// data, normals, draw groups, or the order of any rendered triangles.
function trimPoleFaces(g) {
  const ix=g.index.array;let kept=0;
  for(let i=0;i<ix.length;i+=3)if(ix[i]!==ix[i+1]&&ix[i]!==ix[i+2]&&ix[i+1]!==ix[i+2])kept+=3;
  if(kept===ix.length)return;
  const out=new ix.constructor(kept);let n=0;
  for(let i=0;i<ix.length;i+=3){
    const a=ix[i],b=ix[i+1],c=ix[i+2];
    if(a!==b&&a!==c&&b!==c){out[n++]=a;out[n++]=b;out[n++]=c;}
  }
  g.setIndex(new THREE.BufferAttribute(out,1));
}

export function buildTetra(d,{light=false}={}) {
  const C={white:'#e8e8e1',silver:'#a8a8a2',black:'#202328',rubber:'#18191c',grey:'#80817d',
    rear:light?'#e5e5df':'#202328',pad:light?'#303033':'#81847e',stripe:light?'#a61d34':'#702891'};
  const body=new Pieces(),ink=new Pieces();
  const trig=pistolGrip(body,{color:C.rear,triggerColor:C.black,guard:false,base:false,len:.035,d:.009});
  const cushionBag=light?ink:body,canBag=light?ink:body;
  // The back isn't a solid grip all the way down: the pad's waist turns
  // sharply forward, leaving a short neck before the separate heel bracket.
  const rear=[[-.054,.002],[-.052,.048],[-.039,.075],[-.020,.088],[-.007,.108],[.001,.111],
    [.012,.104],[.019,.077],[.018,.041],[.030,.031],[.021,.022],[.001,.016],[-.002,-.004],[-.014,-.029],
    [-.032,-.024],[-.045,-.042],[-.055,-.039]];
  const toGrip=(g)=>{const v=g.attributes.position;for(let i=0;i<v.count;i++)
    v.setZ(i,v.getZ(i)+.011+.012*Math.max(0,Math.min(1,(.060-v.getY(i))/.09)));g.computeVertexNormals();return g;};
  body.add(toGrip(shell(rear,.038,.003,30)),C.rear,M.satin);
  const heel=[[-.061,-.075],[-.058,-.060],[-.046,-.043],[-.034,-.033],[-.026,-.043],
    [-.028,-.056],[-.021,-.065],[-.013,-.073],[-.018,-.079],[-.048,-.080]];
  body.add(shell(heel,.038,.002,20),C.rear,M.satin);
  // The transverse heel flares below its hinge, but doesn't obscure its profile.
  body.add(ylathe([[0,-.073],[.022,-.073],[.043,-.057],[.041,-.048],[.019,-.043],[0,-.043]],0,0,0,14)
    .scale(1,1,.25).translate(0,0,-.049),C.rear,M.satin);
  const pad=[[-.045,-.033],[-.052,-.030],[-.056,-.010],[-.054,.019],[-.049,.039],
    [-.037,.057],[-.024,.062],[-.013,.059],[-.007,.048],[-.008,.035],[-.018,.023],
    [-.029,.014],[-.036,-.003],[-.039,-.022]];
  for(const sx of[-1,1]){
    body.add(toGrip(shell(pad,.005,.0021,26).translate(sx*.020,0,0)),light?'#cecec7':'#a4a59e',M.satin);
    const inset=pad.map(([z,y])=>[-.035+(z+.035)*.87,.014+(y-.014)*.93]);
    body.add(toGrip(shell(inset,.003,.0012,24).translate(sx*.0235,0,0)),C.pad,M.rubber);
    // A fine staggered lozenge tread, clipped to the recessed pad outline.
    // Each mark is a dark dimple, not a silver rail across the entire grip.
    const contour=new THREE.Shape(inset.map(([z,y])=>new THREE.Vector2(z,y))).getPoints();
    const inside=(z,y)=>{let b=false;for(let i=0,j=contour.length-1;i<contour.length;j=i++){
      const a=contour[i],v=contour[j];if((a.y>y)!==(v.y>y)&&z<(v.x-a.x)*(y-a.y)/(v.y-a.y)+a.x)b=!b;}return b;};
    const pp=[],ii=[];
    if(!light)for(let r=0;r<15;r++)for(let col=0;col<9;col++){
      const z=-.053+col*.0058+(r%2)*.0029,y=-.028+r*.0060;
      if(!inside(z-.002,y)||!inside(z+.002,y)||!inside(z,y-.002)||!inside(z,y+.002))continue;
      const n=pp.length/3;for(const[dz,dy]of[[0,.0016],[.0015,0],[0,-.0016],[-.0015,0]])pp.push(sx*.0251,y+dy,z+dz);
      if(sx<0)ii.push(n,n+2,n+1,n,n+3,n+2);else ii.push(n,n+1,n+2,n,n+2,n+3);
    }
    if(ii.length)body.add(toGrip(buffer(pp,ii)), '#555753',M.rubber);
    for(const[z,y,r]of[[-.034,.027,.0066],[-.043,-.047,.0039],[.000,.103,.0055]]){
      const dz=y>-.03?.011+.012*Math.max(0,Math.min(1,(.060-y)/.09)):0;
      const x=(y>.015&&y<.06)?.0258:.0196;
      body.add(cyl(r,[sx*x,y,z+dz],[sx*(x+.0018),y,z+dz],12),C.silver,M.satin);
      body.add(new THREE.BoxGeometry(.001,.0012,r*1.45).rotateX(.55).translate(sx*(x+.0025),y,z+dz),C.black,M.print);
    }
  }
  // A broad casing wraps two rounded bottles with a recessed dark divider.
  // No big cuboid overhanging the back of the cover.
  body.add(box(.043,.050,.050,0,.069,.011,.45,10,6),C.rear,M.satin);
  for(const y of[.082,.052]){
    canBag.add(zlathe([[0,.019],[.013,.019],[.019,.027],[.020,.042],[.019,.122],[.015,.133],[0,.133]],0,y,0,14),C.white,M.satin);
    body.add(zlathe([[.004,.131],[.015,.131],[.018,.136],[.017,.143],[.012,.146],[.004,.146]],0,y,0,16),C.white,M.satin);
    body.add(zlathe([[0,.143],[.005,.143],[.005,.146],[0,.146]],0,y,0,12),C.grey,M.satin);
    body.add(ring(.0057,.0011,0,y,.146,'z',4,12),C.silver,M.satin);
  }
  const chamber=[[.016,.054],[.021,.042],[.044,.035],[.106,.036],[.124,.045],[.124,.090],
    [.111,.097],[.033,.099],[.021,.095],[.015,.084]];
  const slot=[[[.025,.058],[.119,.058],[.119,.072],[.024,.072]]];
  for(const sx of[-1,1]){
    const cover=slab(chamber,.003,sx*.0227,0,slot),pos=cover.attributes.position;
    for(let i=0;i<pos.count;i++){const t=Math.max(0,Math.min(1,(pos.getZ(i)-.018)/.104));pos.setX(i,pos.getX(i)-sx*t*.003);}
    cover.computeVertexNormals();canBag.add(cover,C.white,M.satin);
    body.add(box(.003,.015,.091,sx*.020,.065,.072,.20,8,4),C.black,M.rubber);
    for(let k=0;k<13;k++)body.add(new THREE.BoxGeometry(.001,.0105,.001).translate(sx*.022,.065,.043+k*.0053),'#424340',M.rubber);
    for(const y of[.066,.084]){body.add(cyl(.004,[sx*.023,y,.027],[sx*.0254,y,.027],10),C.silver,M.satin);
      body.add(new THREE.BoxGeometry(.0008,.0011,.0053).rotateX(-.6).translate(sx*.026,y,.027),C.black,M.print);}
  }
  // One thick scalloped coloured collar stays visible underneath both white caps.
  body.add(box(.037,.063,.010,0,.067,.126,.28,8,6),C.stripe,M.satin);
  const collar=[[.120,.100],[.129,.099],[.133,.092],[.133,.082],[.130,.074],[.134,.067],[.133,.051],[.129,.040],[.120,.038]];
  for(const sx of[-1,1])body.add(shell(collar,.005,.0018,18).translate(sx*.0195,0,0),C.stripe,M.gloss);
  // Continuous side cheek from the receiver down into the instep. A dark
  // rib sits behind, exposed on the inner arc of the open frame.
  const leg=[[.114,.100],[.133,.099],[.137,.045],[.129,.010],[.106,-.022],[.084,-.054],[.054,-.074],
    [.040,-.074],[.048,-.062],[.066,-.051],[.088,-.023],[.109,.009],[.112,.046]];
  body.add(shell(leg,.031,.002,28),C.black,M.satin);
  const face=[[.120,.103],[.130,.102],[.129,.076],[.130,.045],[.125,.008],[.110,-.015],[.091,-.040],
    [.082,-.064],[.059,-.072],[.047,-.070],[.048,-.062],[.071,-.046],[.091,-.024],[.110,.006],[.114,.065]];
  for(const sx of[-1,1]){
    body.add(shell(face,.006,.0017,28).translate(sx*.016,0,0),C.white,M.satin);
    const joint=[[.063,-.070],[.070,-.054],[.082,-.044],[.093,-.041],[.103,-.048],
      [.105,-.056],[.094,-.064],[.079,-.072]];
    body.add(shell(joint,.007,.002,18).translate(sx*.023,0,0),C.white,M.satin);
    body.add(shell(joint.map(([z,y])=>[.084+(z-.084)*.81,-.057+(y+.057)*.78]),.002,.0007,16)
      .translate(sx*.027,0,0),C.silver,M.satin);
  }
  // Flat teardrop pull-tab. A solid tapered root blends into the foreleg;
  // the gently bevelled cut-through aperture remains open from both sides.
  const tab=smoothOutline([[.119,.100],[.126,.125],[.139,.158],[.150,.174],[.161,.181],
    [.173,.180],[.180,.173],[.181,.161],[.174,.151],[.159,.142],[.146,.128],[.136,.104],[.134,.099]],34);
  const eye=smoothOutline([[.139,.133],[.146,.153],[.153,.167],[.162,.173],[.170,.173],
    [.174,.167],[.173,.160],[.167,.154],[.155,.147],[.146,.138]],24);
  body.add(slab(tab,.019,0,.0017,[eye]),C.white,M.satin);
  // Upper slab (highest surface centre stays at -.082) and lower rockered
  // sole are separate. The latter forks at the midsole into two toe blades.
  const deck=[[-.096,-.072,.019,.003],[-.085,-.075,.022,.003],[-.062,-.080,.026,.003],
    [-.026,-.085,.031,.003], [.008,-.085,.034,.003],[.035,-.083,.036,.003],
    [.069,-.074,.041,.0035],[.089,-.065,.046,.004],[.106,-.052,.044,.004],[.115,-.044,.041,.004]];
  body.add(rocker(deck),C.rubber,M.rubber);
  // Lateral grey surround+ink wedge at the heel is visible side-on. Set it
  // into the flanks rather than floating a flat team sticker above the shoe.
  for(const sx of[-1,1]){
    const panel=[[-.095,-.072],[-.079,-.074],[-.021,-.077],[-.011,-.087],[-.030,-.092],[-.082,-.080],[-.095,-.077]];
    const fit=(g)=>{const v=g.attributes.position;for(let i=0;i<v.count;i++)
      v.setX(i,v.getX(i)+sx*(.021+(v.getZ(i)+.095)*.143));g.computeVertexNormals();return g;};
    body.add(fit(slab(panel,.003,0,.0008)),C.silver,M.satin);
    ink.add(fit(slab([[-.071,-.0776],[-.023,-.0743],[-.0205,-.0817]],.001, sx*.0022,0)));
  }
  const rearSole=[[-.096,-.074,.017,.0023],[-.090,-.076,.020,.0027],[-.064,-.085,.024,.0034],
    [-.030,-.094,.029,.0035],[.000,-.098,.032,.0035],[.028,-.097,.032,.003]];
  body.add(rocker(rearSole),C.rubber,M.rubber);
  for(const sx of[-1,1]){
    const fore=[[.014,-.097,.015,.0035],[.034,-.097,.018,.0035],[.062,-.094,.019,.0038],
      [.080,-.090,.019,.0038],[.098,-.083,.019,.0038],[.118,-.072,.017,.0040],[.137,-.057,.016,.0040],[.151,-.042,.015,.0040]];
    const bridge=rocker(fore),v=bridge.attributes.position;
    for(let i=0;i<v.count;i++){const z=v.getZ(i);v.setX(i,v.getX(i)+sx*(.016+(z-.014)*.12));}
    bridge.computeVertexNormals();body.add(bridge,C.rubber,M.rubber);
    // The silver skid follows the outside of each split rocker.
    const skid=[[.057,-.077],[.072,-.073],[.092,-.061],[.107,-.056],
      [.125,-.048],[.145,-.038],[.151,-.039],[.146,-.048],[.123,-.064],
      [.102,-.077],[.080,-.087],[.060,-.088]];
    const insert=[[.074,-.079],[.095,-.066],[.110,-.059],[.132,-.049],
      [.142,-.044],[.139,-.051],[.120,-.061],[.099,-.073],[.079,-.082]];
    const follow=(g)=>{
      const a=g.attributes.position;
      for(let i=0;i<a.count;i++){
        const z=a.getZ(i);
        let j=1;while(j<fore.length-1&&fore[j][0]<z)j++;
        const [za,,wa]=fore[j-1],[zb,,wb]=fore[j];
        const edge=wa+(wb-wa)*(z-za)/(zb-za);
        a.setX(i,a.getX(i)+sx*(.017+(z-.014)*.12+edge));
      }
      g.computeVertexNormals();return g;
    };
    body.add(follow(slab(skid,.005,0,.001)),C.silver,M.satin);
    ink.add(follow(slab(insert,.0012,sx*.0029,.00025)),C.white,M.satin);
  }
  // Transverse paired elastomer bellows are sandwiched between upper and
  // lower sole. In profile the front pair leans forward along the toe curve.
  function bellows(x,y,z,r,h,tilt) {
    const profile=[[0,-1],[.75,-1],[.98,-.84],[1,-.58],[.89,-.43],[.73,-.31],
      [.71,-.12],[.87,.04],[.98,.24],[1,.47],[.94,.66],[.70,.78],[.68,1],[0,1]];
    cushionBag.add(ylathe(profile.map(([rr,yy])=>[rr*r,yy*h]),0,0,0,14)
      .scale(1,1,1.11).rotateX(tilt).translate(x,y,z),C.white,M.satin);
  }
  for(const sx of[-1,1]){
    bellows(sx*.0185,-.086,-.034,.017,.0058,.18);
    bellows(sx*.032,-.076,.093,.018,.0125,-.52);
  }
  // Front rebound faces are the raised ends of long black blades, not detached round buttons.
  for(const sx of[-1,1]){
    const x=sx*.036,y=-.044,z=.153,foot=new Pieces(),col=new Pieces();
    // Sweep an elliptical cap into a tapered rear blade. Cross-sections carry
    // their own thickness normal; tessellated strips cannot bridge across the bend.
    const rows=[-.054,-.048,-.039,-.030,-.021,-.014,-.008,0,.010,.020,.027],bp=[],bi=[],c=Math.cos(-.45),sn=Math.sin(-.45);
    for(const v of rows){
      const extent=v<0?.054:.027,width=Math.max(.0008,.024*Math.sqrt(Math.max(0,1-(v/extent)**2))),t=Math.max(0,Math.min(1,(-v-.014)/.040));
      const dy=c-(v<-.014?.5:0),dz=sn+(v<-.014?2.575:0),len=Math.hypot(dy,dz);
      for(const[u,w]of[[-width,.005],[width,.005],[width,.001],[-width,.001]])bp.push(u,c*v+.020*t-w*dz/len,sn*v-.103*t+w*dy/len);
    }
    for(let j=0;j<rows.length-1;j++)for(let k=0;k<4;k++){const a=j*4+k,b=j*4+(k+1)%4,c=b+4,e=a+4;bi.push(a,b,c,a,c,e);}
    const end=(rows.length-1)*4;bi.push(0,2,1,0,3,2,end,end+1,end+2,end,end+2,end+3);
    const blade=new THREE.BufferGeometry();blade.setAttribute('position',new THREE.Float32BufferAttribute(bp,3));blade.setIndex(bi);blade.computeVertexNormals();const bv=blade.attributes.position;
    // The rear blade splays out, but toe faces are close to parallel in the
    // frontal turntable. Ease the toe-in through the bend, not at a seam.
    for(let q=0;q<rows.length;q++){const alpha=Math.max(0,Math.min(1,(rows[q]+.018)/.021)),yaw=sx*(.52-.32*alpha),co=Math.cos(yaw),si=Math.sin(yaw);
      for(let k=0;k<4;k++){const i=q*4+k,xx=bv.getX(i),zz=bv.getZ(i);bv.setXYZ(i,xx*co+zz*si,bv.getY(i),zz*co-xx*si);}}
    blade.computeVertexNormals();body.add(blade.translate(x,y,z),C.black,M.rubber);
    foot.add(zlathe([[0,.0048],[.017,.0048],[.020,.0061],[.019,.0082],[.016,.009],[0,.009]],0,0,0,18),C.grey,M.satin);
    col.add(zlathe([[0,.0088],[.015,.0088],[.017,.0095],[.016,.011],[0,.011]],0,0,0,18));
    const face=g=>g.rotateX(-.45).rotateY(sx*.20).translate(x,y,z);
    body.merge(foot.transform(face));ink.merge(col.transform(face));
  }
  const def=rebuild(d,{body,ink,parts:{trigger:part(trig,TRIGGER_PIVOT)},muzzle:[0,.065,.147]});
  trimPoleFaces(def.body);trimPoleFaces(def.ink);
  return def;
}
