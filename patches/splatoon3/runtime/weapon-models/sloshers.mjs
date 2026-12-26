// Slosher family models (Splatoon 3 Ver.11.3.0 main weapons): Slosher (Bucket), Tri-Slosher, Sloshing Machine,
// Bloblobber, Explosher, Dread Wringer. Each body is the side silhouette of the official 3D render (400 px,
// Inkipedia "S3 <Name> 3D"), traced from its alpha channel and extruded across X. The ink surface is a flat disc
// lying on the silhouette's top edge above the opening (kept level by animateWeapon), and the native pitcher
// handle, its thumb lever and the native right-hand grip are kept at the origin. Scale is an estimate (see the
// reference doc). Everything is procedural geometry.
import { THREE, Pieces, M, V, box, sphere, slab, topSlab, part, rebuild, pipe, pipeR, cyl, ring, zlathe, ylathe, rotateAbout, sweep, frontSlab, roundRect } from './kit.mjs';

// Reference pixel -> weapon space for a side render: (gx, gy) = origin in the image, s = metres/pixel.
// Returns [z, y], the layout slab() takes directly (muzzle toward +Z, up = +Y).
const px = (gx, gy, s) => (x, y) => [(x - gx) * s, (gy - y) * s];

/** Height (reference px, smaller = higher) of the silhouette's top edge at column x. */
function topY(pts, x) {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
    if (ax === bx || (ax - x) * (bx - x) > 0) continue;
    const y = ay + ((x - ax) / (bx - ax)) * (by - ay);
    if (y < best) best = y;
  }
  return Number.isFinite(best) ? best : Math.min(...pts.map(p => p[1]));
}

// Silhouette outlines, reference pixels (muzzle right, up = -y), traced from each render's alpha channel.
const OUTLINE = {
  slosher: [[175,13],[191,17],[196,27],[191,51],[194,62],[199,74],[218,95],[245,111],[256,125],[310,148],[351,178],[357,192],[354,206],[358,214],[351,242],[331,260],[288,274],[201,361],[192,368],[176,370],[166,383],[150,386],[127,369],[72,297],[69,280],[78,254],[47,221],[41,197],[72,162],[92,162],[84,130],[87,112],[104,100],[116,67],[159,19],[169,20],[174,14]],
  diffusion: [[179,13],[189,16],[197,24],[269,126],[283,147],[278,155],[346,208],[351,218],[272,337],[266,343],[256,343],[249,338],[192,386],[67,288],[104,230],[55,202],[49,195],[50,182],[62,166],[75,157],[72,149],[75,131],[117,69],[165,19],[178,14]],
  launcher: [[176,26],[232,41],[292,66],[331,104],[355,145],[366,180],[365,221],[353,244],[333,257],[316,260],[303,274],[308,280],[299,294],[303,303],[278,320],[270,309],[273,301],[214,334],[203,348],[207,356],[182,373],[175,362],[179,353],[161,362],[121,341],[89,315],[63,284],[32,227],[37,217],[92,166],[113,157],[117,149],[98,110],[104,88],[175,27]],
  bathtub: [[113,60],[127,70],[130,78],[128,87],[110,108],[113,110],[194,123],[309,132],[358,145],[382,157],[393,180],[350,257],[333,267],[281,272],[277,282],[265,281],[250,290],[220,327],[194,336],[152,333],[139,339],[132,330],[113,335],[107,332],[105,321],[60,308],[35,293],[30,278],[35,264],[14,264],[6,256],[11,241],[51,196],[51,186],[45,177],[27,164],[26,148],[95,69],[104,61],[112,61]],
  washtub: [[282,47],[306,54],[314,49],[311,57],[329,68],[338,65],[338,80],[349,93],[356,89],[353,135],[330,154],[376,166],[384,181],[343,228],[312,240],[182,350],[139,341],[125,352],[85,340],[32,281],[35,241],[15,213],[65,164],[90,174],[72,109],[82,89],[136,49],[155,52],[166,75],[190,67],[200,76],[236,74],[244,83],[266,52],[281,48]],
  double: [[202,37],[218,43],[276,83],[284,82],[293,93],[320,94],[353,111],[380,93],[399,117],[375,141],[384,159],[308,229],[295,221],[137,341],[126,336],[91,361],[72,337],[102,311],[98,305],[86,311],[94,299],[79,269],[84,262],[76,252],[55,249],[34,264],[2,255],[0,228],[11,213],[3,179],[43,137],[75,118],[85,103],[147,58],[182,40],[201,38]],
};

// Per weapon: origin (handle centre in the render, px), scale (m/px, estimated from the body size), body colour
// and surface class, handle colour, ink-surface column (px) and radius (m).
const CFG = {
  'slosher':               { o: [110, 290], s: 0.0006,  thick: 0.09, color: '#2a2b33', mat: M.gloss, handle: '#c9c9cc', outline: 'slosher',  rim: 250, R: 0.07 },
  's3-slosher-diffusion':  { o: [150, 300], s: 0.0007,  thick: 0.08, color: '#2c3f9c', mat: M.gloss, handle: '#e8c81e', outline: 'diffusion', rim: 250, R: 0.075 },
  's3-slosher-launcher':   { o: [150, 250], s: 0.00065, thick: 0.09, color: '#7d8189', mat: M.metal, handle: '#2c2d31', outline: 'launcher', rim: 280, R: 0.06 },
  's3-slosher-bathtub':    { o: [150, 300], s: 0.0008,  thick: 0.07, color: '#eeede8', mat: M.gloss, handle: '#2b2c30', outline: 'bathtub',  rim: 230, R: 0.09 },
  's3-slosher-washtub':    { o: [150, 260], s: 0.00065, thick: 0.10, color: '#5f6b30', mat: M.satin, handle: '#2b2c30', outline: 'washtub',  rim: 290, R: 0.05 },
  's3-slosher-double':     { o: [170, 250], s: 0.00075, thick: 0.07, color: '#8a8c90', mat: M.metal, handle: '#2b2c30', outline: 'double',   rim: 200, R: 0.06 },
};

// ------------------------------------------------------------------------------------------ 3D builders
// Native slosher frame (character-weapons.js buildSlosher): the right hand holds a vertical handle at the
// origin, the container is centred at (0, BY, BZ), the support hand closes under its front (native gripL),
// the muzzle stays at the native (0, BY + .1, BZ + .03) so projectile origins are unchanged.
const BY = 0.012, BZ = 0.148;
/** Open-top box container: outer w (X) × h (Y) × dep (Z), wall t, centred at (0, cy, cz). */
function openBox(p, w, h, dep, t, cy, cz, color, mat = M.gloss) {
  const e = 0.18, y0 = cy - h / 2;
  p.add(box(w, t, dep, 0, y0 + t / 2, cz, e), color, mat);                               // floor
  for (const sx of [-1, 1]) p.add(box(t, h, dep, sx * (w - t) / 2, cy, cz, e), color, mat); // side walls
  for (const sz of [-1, 1]) p.add(box(w, h, t, 0, cy, cz + sz * (dep - t) / 2, e), color, mat); // front/back
  // rolled rim
  for (const sx of [-1, 1]) p.add(box(t * 1.8, t * 1.4, dep + t * .8, sx * (w - t) / 2, cy + h / 2, cz, .5), color, mat);
  for (const sz of [-1, 1]) p.add(box(w + t * .8, t * 1.4, t * 1.8, 0, cy + h / 2, cz + sz * (dep - t) / 2, .5), color, mat);
}
/** Flat ink surface (kept level by the native animation) as a rounded rectangle slab. */
function inkRect(w, dep, y, z) {
  return part(new Pieces().add(box(w, 0.003, dep, 0, y, z, 0.25, 16, 4), '#ffffff', M.satin), [0, y, z], 'ink');
}
function inkDisc(r, y, z) {
  return part(new Pieces().add(sphere(r, 0.0015, r, 0, y, z, 24, 6), '#ffffff', M.satin), [0, y, z], 'ink');
}
/** Vertical wire D-handle the right hand holds (native gripR at the origin), joined to the back wall at zb. */
function wireHandle(p, zb, color = '#1d1e22') {
  p.add(pipe([[0, 0.058, zb], [0, 0.06, 0.004], [0, 0.03, -0.012], [0, -0.03, -0.012], [0, -0.06, 0.004], [0, -0.058, zb]], 0.0052, 24, 8), color, M.satin);
  p.add(cyl(0.0125, [0, -0.05, -0.004], [0, 0.05, -0.004], 14), color, M.rubber);           // grip sleeve on the axis
}

// The triangular-walled wash tub is a moulded taper, not a box.
// Each contour is [half width, half depth, radius, height, centre Z, pitch].
function triMold(rows){
  const p=[],ix=[];
  for(const[w,l,r,y,z,pitch]of rows)for(const[x,zz]of roundRect(0,z,w,l,r,3))
    p.push(x,y+(zz-z)*pitch,zz);
  const n=16;
  for(let j=1;j<rows.length;j++)for(let i=0;i<n;i++){
    const a=(j-1)*n+i,b=(j-1)*n+(i+1)%n;
    ix.push(a,a+n,b,b,a+n,b+n);
  }
  return bucketGeometry(p,ix);
}
function triSlosher(d,finish){
  const ash=finish==='ash',hue=finish==='nouveau';
  const C={body:ash?'#505346':'#2b3472',rim:ash?'#777b65':'#424b92',inner:ash?'#404837':'#283368',
    lip:ash?'#8a8f77':'#51599f',bail:ash?'#946039':hue?'#60b4d9':'#eadd20',
    dark:ash?'#56402a':hue?'#37778c':'#beaa25',black:'#282823'};
  const body=new Pieces(),ink=new Pieces(),z=.155;
  const shoulder=[.110,.112,.012,.104,z,-.29],lip=[.114,.115,.014,.112,z,-.29],
    opening=[.102,.101,.010,.103,z,-.29];
  // Lower heel and side bevel taper sharply; a wide collar sits over it.
  body.add(triMold([[.001,.001,.0003,-.103,z-.022,0],[.056,.058,.009,-.103,z-.022,-.10],
    [.068,.065,.011,-.094,z-.018,-.14],[.080,.077,.011,-.079,z-.014,-.18],
    [.098,.101,.010,.048,z-.002,-.28],shoulder]),C.body,M.gloss);
  body.add(triMold([shoulder,[.114,.115,.014,.102,z,-.29],lip,[.108,.109,.014,.116,z,-.29],opening]),C.rim,M.gloss);
  body.add(triMold([opening,[.099,.098,.011,.093,z,-.29],[.083,.085,.008,.012,z-.006,-.21],
    [.065,.061,.008,-.076,z-.016,-.12],[.001,.001,.0002,-.077,z-.016,0]]),C.inner,M.satin);
  // Three channels divided by thick triangular ribs with separate clean
  // bevels running through to the scalloped front throat.
  for(const x of[-.034,.034]){
    body.add(slab([[.052,-.034],[.059,.117],[.086,.118],[.168,.104],[.233,.078],
      [.257,.070],[.244,.053],[.210,-.061],[.082,-.057]],.008,x,.002),C.rim,M.gloss);
    body.add(pipe([[x,.117,.066],[x,.114,.111],[x,.101,.174],[x,.079,.231],[x,.071,.252]],.0021,15,5),C.lip,M.satin);
  }
  // Three individual rim reliefs keep each outlet legible from the side, not
  // a full-width bar across the front. The moving liquid still shares one ink draw.
  for(const x of[-.065,0,.065]){
    ink.add(topSlab(roundRect(x*.85,z-.012,.012,.051,.006,3),.003,-.048,.00055));
    body.add(pipe([[x-.025,.080,.246],[x-.014,.076,.253],[x+.013,.076,.254],[x+.025,.079,.247]],
      .0035,9,5),C.lip,M.gloss);
  }
  // Flat bent plastic strip. Two straight legs, a compressed dog-leg around
  // each ear and literal punched holes (not knobs or a wire arc).
  const outline=[[-.113,.056],[-.120,.083],[-.119,.164],[-.108,.193],[-.078,.227],[-.058,.235],
    [.052,.230],[.068,.224],[.102,.189],[.118,.148],[.118,.064],[.101,.055],
    [.101,.142],[.091,.175],[.059,.210],[.045,.216],[-.055,.220],[-.068,.215],
    [-.095,.185],[-.106,.157],[-.103,.091],[-.097,.061]];
  const holes=[-.043,-.020,.003,.026,.049].map((x,i)=>roundRect(x,.226-i*.00085,.0069,.0032,.0028,3));
  const bail=frontSlab(outline,.013,0,.0023,holes);
  bail.translate(0,-.066,0).rotateX(-.48).translate(0,.066,.160);
  body.add(bail,C.bail,M.gloss);
  for(const s of[-1,1]){
    body.add(cyl(.016,[s*.098,.068,.158],[s*.119,.068,.158],15),C.bail,M.gloss);
    body.add(cyl(.0068,[s*.118,.068,.158],[s*.121,.068,.158],10),C.dark,M.satin);
    body.add(slab([[.040,-.041],[.057,-.048],[.068,-.019],[.066,.071],[.051,.080]],.009,s*.079,.0015),C.inner,M.gloss);
  }
  wireHandle(body,.047,C.black);
  if(hue){
    for(const s of[-1,1]){
      const plaque=slab(roundRect(.105,-.030,.032,.012,.003,3),.0014,s*.091,.0003);
      plaque.rotateX(-.035);
      body.add(plaque,'#e3dfd0',M.print);
      body.add(slab([[.077,-.031],[.082,-.019],[.090,-.023],[.089,-.031],[.101,-.026],[.099,-.038]],.001,s*.092,.00015),'#e56732',M.print);
      for(let j=0;j<5;j++)body.add(box(.001,.004,.007,s*.0922,-.031,.109+j*.005,.16,4,3),'#353630',M.print);
    }
  }else if(ash){
    // The sand-coloured soft pocket wraps the lower flank and its back heel.
    body.add(slab([[.039,-.063],[.046,.012],[.070,.023],[.091,.014],[.121,.024],[.149,.006],
      [.147,-.060],[.136,-.079],[.114,-.072],[.090,-.082],[.068,-.071],[.047,-.079]],.030,-.088,.003),'#9d7653',M.satin);
    body.add(slab([[.040,-.056],[.051,-.066],[.142,-.052],[.141,-.073],[.071,-.083]],.006,-.103,.001),'#735439',M.satin);
    body.add(slab(roundRect(.095,-.028,.035,.019,.003,3),.002,-.106,.0004),'#251c16',M.satin);
    for(let i=0;i<5;i++){
      const q=.066+i*.0115;
      body.add(slab([[q,-.034],[q+.005,-.018],[q+.010,-.017],[q+.006,-.033]],.001,-.107,.00014),i%2?'#ec9a35':'#f3d5af',M.print);
      for(const y of[-.052,.005])body.add(box(.0015,.0022,.005,-.104,y,q,.16,4,3),'#d3af89',M.satin);
    }
  }
  const liquid=new Pieces();
  for(const x of[-.053,0,.053])liquid.add(topSlab(roundRect(x,.148,.013,.048,.006,3),.0012,.035,.00025),'#ffffff',M.satin);
  // Preserve the moving part's original mounting plane and both native grips.
  return rebuild(d,{body,ink,parts:{surface:part(liquid,[0,.035,BZ],'ink')}});
}
const DRUM_FORM={tilt:Math.PI*.082,cy:.069,cz:.239,aperture:.083,w:.107};
function screwLocal(g){
  return g.rotateX(-DRUM_FORM.tilt).translate(0,DRUM_FORM.cy,DRUM_FORM.cz);
}
function screwPoint(r,a,z){
  return [Math.cos(a)*r,Math.sin(a)*r,z];
}
function screwRearClearance(g){
  const p=g.attributes.position;
  for(let i=0;i<p.count;i++){
    const z=p.getZ(i),y=p.getY(i);
    if(z>=.194)continue;
    const t=Math.max(0,(z-.162)/.032);
    // The rear housing is shallow under the carrying aperture; blend
    // back to the untouched circular bore before reaching its flange.
    const ceiling=.094+.08*t*t*(3-2*t);
    if(y>ceiling)p.setY(i,ceiling);
  }
  g.computeVertexNormals();
  return g;
}
function slosherMachine(d,finish){
  const neo=finish==='neo',cy=BY+.004,cz=BZ+.012;
  const C={side:'#66635e',edge:'#878982',shell:'#41423f',shadow:'#292b29',
    cream:neo?'#252522':'#e2d7ae',rear:neo?'#393632':'#c5b78a',
    silver:'#cccbc1',satin:'#9a9c96',brass:'#bf9b49',black:'#22211f',inkwell:'#333533'};
  const body=new Pieces(),ink=new Pieces();
  // A chunky lower appliance with narrow heel, swept shoulder and visibly
  // separate grip cabinet. All contours are physical extrusion through X.
  const plinth=[[.005,-.045],[.015,-.083],[.070,-.103],[.111,-.095],[.140,-.070],
    [.132,-.018],[.100,.038],[.077,.053],[.029,.043],[.010,.012]];
  body.add(slab(plinth,.162,0,.006),C.cream,M.satin);
  body.add(slab([[.004,-.054],[.019,-.080],[.044,-.086],[.043,-.073],[.015,-.057]],.165,0,.002),C.rear,M.print);
  // A chamfered dark rubber belt follows the bottom edge; angled clamp
  // plates surround the upper square sleeve behind the moving wash drum.
  const belt=[[.097,-.096],[.141,-.087],[.153,-.063],[.138,.047],[.107,.088],
    [.086,.064],[.090,.022],[.118,-.032]];
  body.add(slab(belt,.174,0,.004),C.shadow,M.satin);
  const cheek=[[.125,-.071],[.181,-.081],[.217,-.067],[.241,-.037],[.258,.031],
    [.253,.091],[.233,.126],[.196,.141],[.157,.127],[.134,.099],[.115,.066]];
  for(const s of[-1,1]){
    body.add(slab(cheek,.012,s*.096,.0040),C.side,M.satin);
    const rimProf=[[.130,-.053],[.171,-.068],[.201,-.058],[.200,-.052],[.172,-.058],[.127,-.045]];
    body.add(slab(rimProf,.004,s*.104,.001),C.edge,M.satin);
    body.add(slab([[.021,.006],[.056,.004],[.073,-.019],[.064,-.022],[.051,-.009],[.028,-.019]],.003,s*.082,.0012),C.rear,M.satin);
    for(const z of[.064,.187]){
      body.add(box(.025,.012,.027,s*.057,-.098,z,.19,6,4),C.brass,M.metal);
      body.add(box(.023,.008,.023,s*.057,-.106,z,.25,6,4),C.black,M.rubber);
    }
  }
  // The washer frame surrounds a genuine rectangular carry opening behind
  // the control panel. These four open-frame members leave a clear window
  // between z=.132 and .166; they do not cap it with a single solid slab.
  const shoulder=[[.107,.124],[.110,.144],[.120,.155],[.158,.151],[.187,.143],
    [.208,.128],[.205,.116],[.177,.122],[.146,.128],[.121,.128]];
  for(const sign of[-1,1]){
    body.add(slab(shoulder,.028,sign*.079,.003),C.side,M.satin);
    body.add(cyl(.006,[sign*.077,.146,.174],[sign*.077,.151,.174],10),C.shadow,M.satin);
    body.add(cyl(.0042,[sign*.077,.151,.174],[sign*.077,.152,.174],9),C.silver,M.metal);
  }
  body.add(topSlab([[-.085,.110],[.085,.110],[.089,.115],[.079,.130],
    [.059,.132],[-.059,.132],[-.079,.130],[-.089,.115]],.018,.142,.003),C.edge,M.satin);
  // Inset angular instrument bridge: the two different-height buttons sit
  // inside the structural shoulders, not on a hose or on top of the opening.
  const desk=[[-.069,.166],[.069,.166],[.070,.181],[.054,.216],[-.054,.216],[-.070,.181]];
  const panel=topSlab(desk,.011,.122,.0018),qp=panel.attributes.position;
  for(let i=0;i<qp.count;i++)qp.setY(i,qp.getY(i)-.27*(qp.getZ(i)-.169));
  panel.computeVertexNormals();body.add(panel,'#505653',M.satin);
  body.add(cyl(.012,[0,.122,.181],[0,.128,.181],12),C.shadow,M.satin);
  body.add(cyl(.009,[0,.128,.181],[0,.132,.181],12),C.silver,M.metal);
  body.add(cyl(.0065,[0,.119,.197],[0,.129,.197],10),C.satin,M.metal);
  body.add(cyl(.0045,[0,.129,.197],[0,.131,.197],9),C.silver,M.metal);
  if(neo){
    body.add(box(.018,.0025,.011,.042,.121,.191,.20,6,3),'#4b7c83',M.print);
    body.add(box(.006,.003,.007,.049,.123,.191,.20,4,3),'#83dee5',M.print);
  }
  wireHandle(body,.005,C.black);
  // The appliance opening has a broad, rolled silver rim and a deep,
  // recessed conical well pitched upward (not a shallow flat turbine cage).
  body.add(screwRearClearance(screwLocal(zlathe([[0,-.126],[.077,-.126],[.088,-.113],[.092,-.099],
    [.094,-.085],[.096,-.063],[.097,-.041],[.105,-.006],[.105,.014],[.095,.021],
    [.086,.014],[.083,-.004],[.080,-.044],[.072,-.078],[.058,-.100],[0,-.100]],0,0,0,36))),C.shell,M.satin);
  body.add(screwLocal(zlathe([[.095,-.005],[.101,-.003],[.107,.004],[.108,.009],[.106,.015],
    [.100,.020],[.091,.020],[.084,.016],[.082,.008],[.083,.000],[.090,-.004],[.095,-.005]],0,0,0,36)),'#b7b8af',M.satin);
  body.add(screwLocal(zlathe([[.082,.004],[.080,-.017],[.076,-.047],[.066,-.075],
    [.055,-.100],[.038,-.107],[0,-.109]],0,0,0,32)),C.inkwell,M.satin);
  // Closed bent vanes are actual drum side-wall relief. No radial plate is
  // placed at the front plane; the bore is visibly open all the way to its seat.
  for(let i=0;i<18;i++){
    const offset=i*Math.PI/9,pos=[],ix=[];
    for(const[r,z,a]of [[.080,.002,0],[.074,-.036,.035],[.065,-.068,.108],[.048,-.100,.230]]){
      for(const[dr,da]of[[-.0016,.024],[.0019,.020],[.0019,-.020],[-.0016,-.024]])
        pos.push(...screwPoint(r+dr,offset+a+da,z));
    }
    for(let k=0;k<3;k++)for(let j=0;j<4;j++){
      const a=k*4+j,b=k*4+(j+1)%4;ix.push(a,a+4,b,b,a+4,b+4);
    }
    ix.push(0,1,2,0,2,3,12,14,13,12,15,14);
    body.add(screwLocal(bucketGeometry(pos,ix)),C.satin,M.satin);
  }
  body.add(screwLocal(zlathe([[0,-.104],[.025,-.104],[.024,-.101],
    [.016,-.091],[.009,-.090],[0,-.090]],0,0,0,20)),C.edge,M.satin);
  if(neo)for(const s of[-1,1])for(let j=0;j<5;j++){
    const z=.151+j*.015;
    const m=[[z,.013],[z+.004,.026],[z+.012,.024],[z+.009,.017],[z+.013,.010],[z+.007,.007],[z+.005,.014]];
    body.add(slab(m,.0011,s*.103,.00024),'#d8d1bd',M.print);
  }
  ink.add(screwLocal(zlathe([[0,-.099],[.035,-.099],[.035,-.097],[0,-.097]],0,0,0,18)));
  return rebuild(d,{body,ink,parts:{surface:inkDisc(.034,cy+.03,cz)}});
}
// The fixed-colour tub is a single merged skin. Cross sections move inward AND
// rearward near the keel: a slipper-shaped nose, not a scaled sphere with a lid.
// S3 catalog still and the stored Deco turntable agree on the interior handles,
// transverse mixer, angled webbing, front stirrup and two separate bottom rests.
function bloblobber(d) {
  const C = { enamel: '#f3f1e8', interior: '#e7e6de', hull: '#26272b', sole: '#303136',
    belt: '#1c1d21', print: '#8a8983', mark: '#ba4337', chrome: '#bbc0c5',
    steel: '#81878c', dark: '#46484b', red: '#bc3843', blue: '#3153a8' };
  const body = new Pieces(), ink = new Pieces(), n = 32, cz = .183;
  // [half-width, half-length, y, centre Z, rounded rectangle exponent, pitch].
  // Seen from above the back is squarer; the pouring end narrows gently.
  const section = ([w,l,y,z,e,p], t) => {
    const c = Math.cos(t), s = Math.sin(t), dz = Math.sign(s)*Math.abs(s)**e*l;
    return [Math.sign(c)*Math.abs(c)**e*w*(1-.07*s), y+p*dz, z+dz];
  };
  function skin(rows, colour, material) {
    const v=[], ix=[];
    for (const row of rows) for (let i=0;i<n;i++) v.push(...section(row,2*Math.PI*i/n));
    for (let j=1;j<rows.length;j++) for(let i=0;i<n;i++) {
      const lo=(j-1)*n+i, next=(j-1)*n+(i+1)%n;
      ix.push(lo,lo+n,next, next,lo+n,next+n);
    }
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));
    g.setIndex(ix);g.computeVertexNormals();body.add(g,colour,material);
  }
  const seam=[.091,.144,.054,cz,.67,.16];
  skin([[.001,.001,-.111,.141,1,0],[.044,.052,-.111,.141,.69,0],
    [.058,.069,-.101,.144,.66,.015],[.074,.097,-.076,.152,.63,.04],
    [.086,.12,-.039,.165,.61,.1],[.089,.139,.026,.18,.66,.16],seam],C.hull,M.satin);
  const bead=[.095,.153,.070,cz,.64,.16], inner=[.082,.14,.066,cz,.70,.16];
  skin([seam,[.093,.148,.055,cz,.64,.16],[.096,.153,.061,cz,.64,.16],
    bead,[.093,.151,.074,cz,.65,.16],[.087,.146,.075,cz,.67,.16],inner],C.enamel,M.gloss);
  // These faces wind into the bowl. The walls slope all the way to the
  // drain well; the visible white floor is not a horizontal cap at the rim.
  skin([inner,[.079,.134,.057,cz,.72,.15],[.073,.122,.028,.179,.75,.12],
    [.065,.108,-.005,.174,.80,.09],[.054,.083,-.038,.168,.9,.03],
    [.044,.063,-.048,.161,.94,0],[.001,.001,-.050,.161,1,0]],C.interior,M.gloss);

  // The reference feet are a moulded rear cradle and a shallow toe, not four
  // separate antique claws. Both meet the side supports; a gap divides them.
  body.add(box(.096,.035,.112,0,-.101,.14,.44,12,6),C.sole,M.rubber);
  body.add(box(.075,.027,.052,0,-.067,.259,.38,12,6),C.sole,M.rubber);
  for (const s of [-1,1]) {
    const rail = (pts,r,col,mat,seg=14) => body.add(pipe(pts.map(([x,y,z])=>[s*x,y,z]),r,seg,7),col,mat);
    // Two curved grab rails *inside* the sidewalls, with real negative space.
    rail([[.080,.055,.142],[.068,.054,.151],[.063,.060,.182],[.062,.077,.268],[.067,.079,.276],[.076,.071,.277]],
      .0068,C.chrome,M.gloss,20);
    // The stirrup curls from each belt terminal round the pouring end.
    rail([[.095,.027,.25],[.089,.030,.284],[.069,.036,.309],[.039,.041,.320]],
      .007,C.steel,M.satin);
    rail([[.099,.014,.111],[.094,-.016,.120],[.084,-.051,.130],[.068,-.077,.143]],
      .0075,C.steel,M.satin);
    rail([[.096,.021,.255],[.090,.008,.246],[.078,-.037,.222],[.068,-.062,.208]],
      .007,C.dark,M.satin);

    // Broad flexible bands with actual thickness/rounded returns, sharing the
    // former belt palette token (Deco yellow). Their printed marks conform
    // to the same sampled outer surface: no free-floating decal quads.
    const bands=[
      [[.066,.017,.045,.009],[.090,.023,.065,.013],[.101,.018,.102,.014],
       [.103,.014,.137,.014],[.103,.016,.183,.014],[.101,.023,.222,.014],
       [.097,.031,.254,.013],[.088,.033,.275,.010]],
      [[.075,-.072,.107,.008],[.081,-.069,.124,.011],[.084,-.063,.153,.012],
       [.084,-.055,.183,.012],[.080,-.045,.207,.012],[.077,-.039,.223,.008]]
    ];
    for (const [index,series] of bands.entries()) {
      const v=[], ix=[];
      for (const [x,y,z,h] of series) for(const [dx,dy] of [[-.003,-h],[.001,-h],[.003,-h+.002],[.003,h-.002],[.001,h],[-.003,h]]) v.push(s*(x+dx),y+dy,z);
      const tri=(a,b,c)=>s>0?ix.push(a,b,c):ix.push(a,c,b);
      for(let j=1;j<series.length;j++)for(let k=0;k<6;k++) {
        const a=(j-1)*6+k,b=(j-1)*6+(k+1)%6;tri(a,b,a+6);tri(a+6,b,b+6);
      }
      for(let k=1;k<5;k++){tri(0,k+1,k);const o=(series.length-1)*6;tri(o,o+k,o+k+1);}
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));g.setIndex(ix);g.computeVertexNormals();body.add(g,C.belt,M.rubber);
      const at=(z,f)=>{
        const i=series.findIndex(q=>q[2]>=z),a=series[i-1],b=series[i],k=(z-a[2])/(b[2]-a[2]);
        return [s*(a[0]+k*(b[0]-a[0])+.003+.0003),a[1]+k*(b[1]-a[1])+f*(a[3]+k*(b[3]-a[3])),z];
      };
      function mark(poly,idx,col) {
        const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(poly.map(([z,f])=>at(z,f)).flat(),3));
        g.setIndex(s>0?idx:idx.slice().reverse());g.computeVertexNormals();body.add(g,col,M.print);
      }
      // Angular, original two-tone webbing print; no texture or trademark.
      for(let k=0;k<3;k++){
        const z=(index ? .150 : .107)+k*(index ? .015 : .018),w=index ? .011 : .013;
        mark([[z,-.60],[z+w*.54,0],[z,.60],[z+w*.38,.60],[z+w,0],[z+w*.38,-.60]],
          [0,1,4,0,4,5,1,2,3,1,3,4],C.print);
      }
      if(!index) {
        for(let k=0;k<3;k++){
          const z=.172+.010*k;
          mark([[z,-.46],[z+.001,.46],[z+.004,.46],[z+.004,-.02],[z+.007,-.02],[z+.006,-.46]], [0,1,2,0,2,3,0,3,4,0,4,5],C.print);
        }
        mark([[.208,-.40],[.211,.51],[.221,.52],[.216,.19],[.213,.14],[.211,-.46]],[0,1,2,0,2,3,0,3,4,0,4,5],C.mark);
      }
    }
    body.add(box(.012,.024,.016,s*.097,.029,.255,.3,8,4),C.dark,M.rubber);
    body.add(box(.012,.026,.016,s*.084,-.061,.136,.34,8,4),C.belt,M.rubber);
  }
  body.add(cyl(.007,[-.040,.041,.320],[.040,.041,.320],12),C.steel,M.satin);
  // Thermostatic mixer: long capped, stepped cylinders with slim coloured
  // temperature ticks on ONE end, rather than two floating coloured wheels.
  const y=.089,z=.042;
  for(const s of [-1,1]) {
    body.add(pipe([[s*.044,.041,.060],[s*.046,.054,.048],[s*.045,.070,z],[s*.042,y,z]],.008,10,7),C.chrome,M.gloss);
    body.add(cyl(.019,[s*.051,y,z],[s*.085,y,z],16),C.chrome,M.gloss);
    body.add(cyl(.0194,[s*.051,y,z],[s*.053,y,z],16),C.dark,M.metal);
    body.add(cyl(.014,[s*.084,y,z],[s*.086,y,z],16),C.steel,M.satin);
  }
  body.add(cyl(.0178,[-.053,y,z],[.053,y,z],18),C.chrome,M.gloss);
  for(const [dx,a,col] of [[-.064,0,C.blue],[-.066,1.12,C.red]]) {
    const arc=ring(.0190,.00095,0,0,0,'x',4,8,1.05).rotateX(a).translate(dx,y,z);
    body.add(arc,col,M.gloss);
  }
  // A little inward-facing mixer outlet, chrome overflow button, and inset
  // drain bezel/gasket remain identifiable around the coloured ink well.
  body.add(pipe([[0,y-.004,z+.008],[0,y-.005,z+.016],[0,y-.008,z+.024],[0,y-.017,z+.026]],.0062,10,7),C.chrome,M.gloss);
  body.add(sphere(.0072,.0072,.0028,0,.027,.047,12,6),C.chrome,M.gloss);
  body.add(ring(.046,.003,0,-.044,.161,'y',5,24),C.steel,M.satin);
  body.add(ring(.041,.0022,0,-.044,.161,'y',5,24),C.dark,M.rubber);
  // Keep both native team-ink channels: a permanent charge deep in the bowl,
  // and a separate animated meniscus set below the enamel rim. Its dimensions
  // leave clearance for the composed 0.28 rad tilt and 12 mm draw-down.
  ink.add(sphere(.045,.023,.065,0,-.024,.171,16,8));
  const level=new Pieces().add(sphere(.040,.0023,.057,0,-.003,.173,20,6),'#ffffff',M.satin);
  wireHandle(body,.049);
  return rebuild(d,{body,ink,parts:{surface:part(level,[0,.066,cz],'ink')}});
}
function explosher(d) {
  // Wmn_Slosher_Washtub. Rebuilt from all stored turntable quadrants, not a front-facing can decal.
  // The cast can has a sloped shoulder, real lower slots, a rear box and a separate rectangular-section cage.
  // The launch landmark is derived below from this authored burner's lip plane.
  // It is an INKWAVE mesh alignment, not a recovered Nintendo firing origin.
  const C={olive:'#59632f',ridge:'#69783a',darkOlive:'#435128',brass:'#ac8c48',brassEdge:'#d1b76e',silver:'#c2cbcf',steel:'#58646b',black:'#242b31',orange:'#f07931',panel:'#343943'};
  const body=new Pieces(),ink=new Pieces(),cy=BY-.004,cz=BZ+.010;
  const beam=(pts,r=.006,seg=24)=>{const g=sweep(pts.map(p=>V(...p)),{seg,radial:4,capSteps:1,radius:()=>r,flat:.75,outward:(_p,out)=>out.set(1,0,0),section:(c,s)=>[c-s,c+s]}).geo.toNonIndexed();g.computeVertexNormals();return g;};
  const outline=[[cz-.096,cy-.071],[cz-.094,cy+.066],[cz-.079,cy+.089],[cz+.042,cy+.091],[cz+.085,cy+.058],[cz+.111,cy+.014],[cz+.106,cy-.071],[cz+.086,cy-.080],[cz-.075,cy-.080]];
  body.add(slab(outline,.147,0,.008),C.olive,M.satin);
  // Pressed broad faces follow the shoulder, with four chamfered arms around a small centre diamond.
  for(const sx of[-1,1]){
    const x=sx*.073;
    const panel=[[cz-.075,cy-.056],[cz-.075,cy+.047],[cz-.058,cy+.065],[cz+.031,cy+.067],[cz+.077,cy+.031],[cz+.083,cy-.051],[cz+.063,cy-.064],[cz-.058,cy-.064]];
    body.add(slab(panel,.002,x,.0007),C.darkOlive,M.satin);
    body.add(slab(panel.map(([z,y])=>[cz+(z-cz)*.94,cy+(y-cy)*.90]),.002,x+sx*.0018,.0007),C.olive,M.satin);
    for(const [y,z,yy,zz]of[[cy-.046,cz-.056,cy-.010,cz-.014],[cy+.047,cz-.052,cy+.006,cz-.009],[cy-.046,cz+.064,cy-.009,cz+.014],[cy+.039,cz+.052,cy+.006,cz+.011]])body.add(cyl(.0022,[x+sx*.004,y,z],[x+sx*.004,yy,zz],8),C.ridge,M.satin);
    body.add(slab([[cz-.013,cy],[cz,cy+.013],[cz+.013,cy],[cz,cy-.013]],.003,x+sx*.004,.0006),C.ridge,M.satin);
    // Two genuine lower handle slots. They are openings between the cast body and bottom runner.
    body.add(box(.014,.011,.172,sx*.059,cy-.099,cz+.002,.23,12,4),C.olive,M.satin);
    for(const z of[cz-.077,cz+.080])body.add(box(.022,.023,.019,sx*.059,cy-.088,z,.3,8,6),C.olive,M.satin);
  }
  // Pale stencilled side motif, traced as four coarse visible glyph silhouettes; no external texture.
  const glyphs=[[[0,0],[6,0],[6,2],[4,2],[4,4],[6,4],[6,7],[0,7],[0,5],[3,5],[3,4],[0,4]],[[0,0],[2,0],[2,3],[5,3],[5,0],[7,0],[7,7],[5,7],[5,5],[2,5],[2,7],[0,7]],[[0,0],[7,0],[7,2],[4,2],[4,4],[7,4],[7,7],[0,7],[0,5],[2,5],[2,3],[0,3]],[[0,0],[7,0],[7,2],[2,2],[2,4],[6,4],[6,6],[2,6],[2,7],[0,7]]];
  for(const sx of[-1,1])for(let i=0;i<glyphs.length;i++)body.add(slab(glyphs[i].map(([z,y])=>[cz+.065+i*.002+(z-3.5)*.0018,cy+.069-i*.017-y*.0018]),.0007,sx*.0775,0),'#b4baa0',M.print);
  // Rear electronics is shorter than the tank, with a bevelled perimeter, warning plate and ventilation slots.
  body.add(box(.119,.133,.032,0,cy-.001,cz-.103,.23,14,8),C.black,M.satin);
  body.add(box(.109,.124,.017,0,cy-.001,cz-.120,.2,12,8),C.panel,M.satin);
  body.add(box(.038,.045,.0018,-.027,cy+.007,cz-.130,.15,8,4),'#d7d5c7',M.print);
  body.add(box(.034,.009,.002,-.027,cy+.025,cz-.131,.15,8,4),'#ab3735',M.print);
  body.add(slab([[-.020,-.009],[-.006,.015],[.008,-.009]],.002,0,.0001).rotateY(Math.PI/2).translate(-.021,cy,cz-.132),'#d5bd4e',M.print);
  for(let i=0;i<6;i++)body.add(box(.033,.0027,.002,.023,cy+.027-i*.0095,cz-.131,.1,8,4),C.black,M.satin);
  // Cast rear carry aperture and large ribbed filler cap on the flat part of the shoulder.
  for(const x of[-.044,.044])body.add(box(.010,.031,.016,x,cy+.100,cz-.073,.2,8,6),C.olive,M.satin);
  body.add(box(.096,.010,.017,0,cy+.119,cz-.073,.2,12,4),C.olive,M.satin);
  body.add(ylathe([[0,.090],[.017,.090],[.022,.096],[.023,.109],[.020,.116],[0,.116]],-.026,cy,cz-.004,20),C.olive,M.satin);
  for(let i=0;i<10;i++){const a=i*Math.PI/5;body.add(box(.004,.012,.004,-.026+Math.cos(a)*.021,cy+.106,cz-.004+Math.sin(a)*.021,.16,6,4),C.darkOlive,M.satin);}
  // Burner bolts onto the sloped shoulder. The silver yoke is open-sided; bronze remains visible within it.
  // Angle-only candidate: keep the fe242 lip-plane centre fixed while pivoting the burner.
  // The -0.70 rad trial is not inferred directly from a projected 2D reference angle.
  const tilt=-.70,lipDepth=.076*.72;
  const lipY=cy+.061-Math.sin(-.48)*lipDepth,lipZ=cz+.091+Math.cos(-.48)*lipDepth;
  const by=lipY+Math.sin(tilt)*lipDepth,bz=lipZ-Math.cos(tilt)*lipDepth,burner=new Pieces();
  burner.add(box(.120,.109,.005,0,0,-.018,.38,12,6),C.silver,M.metal);
  // Thin mounting plate plus annular socket. The old broad dark square obscured this round junction.
  burner.add(zlathe([[.043,-.020],[.058,-.020],[.061,-.014],[.060,-.009],[.051,-.008],[.043,-.008]],0,0,0,24),C.silver,M.metal);
  burner.add(ring(.055,.0023,0,0,-.006,'z',4,24),C.steel,M.satin);
  burner.add(zlathe([[.040,-.014],[.041,.012],[.051,.064],[.058,.076],[.054,.078],[.048,.055],[.038,-.014],[.040,-.014]],0,0,0,24),C.brass,M.metal);
  burner.add(zlathe([[.043,-.008],[.049,-.008],[.050,.038],[.053,.055],[.051,.060],[.047,.041],[.040,-.004],[.043,-.008]],0,0,0,24),C.black,M.satin);
  burner.add(ring(.056,.0021,0,0,.076,'z',5,30),C.brassEdge,M.metal);
  // Dark burner body and the four machined silver retaining rails are separate volumes.
  for(const sx of[-1,1]){
    for(const sy of[-1,1])burner.add(box(.009,.010,.069,sx*.040,sy*.034,.023,.22,10,4),C.silver,M.metal);
    for(const y of[-.034,.034])burner.add(zlathe([[0,.047],[.004,.047],[.004,.052],[0,.052]],sx*.050,y,0,10),C.steel,M.satin);
    // Orange spring wire, elbow and brass gas fitting are anchored to the yoke rather than floating rings.
    burner.add(pipe([[sx*.044,-.025,-.009],[sx*.052,-.025,.001],[sx*.053,-.018,.018],[sx*.054,.006,.040]],.0017,16,5),C.orange,M.gloss);
    burner.add(box(.012,.010,.013,sx*.043,-.027,-.002,.12,8,4),C.brassEdge,M.metal);
  }
  for(const y of[-.033,0,.033]){const half=Math.sqrt(.054*.054-y*y);burner.add(box(half*2,.0035,.008,0,y,.078,.12,10,4),C.brassEdge,M.metal);}
  burner.add(zlathe([[0,.037],[.043,.037],[.043,.039],[0,.039]],0,0,0,24),'#453c26',M.satin);
  ink.add(sphere(.027,.009,.0015,0,-.016,.041,18,8).scale(1,1,.72).rotateX(tilt).translate(0,by,bz));
  body.merge(burner.transform(g=>g.scale(1,1,.72).rotateX(tilt).translate(0,by,bz)));
  // Gauge has a bevelled body, pale dial, red needle and two short connector stems.
  body.add(cyl(.004,[-.048,cy+.081,cz+.054],[-.062,cy+.096,cz+.066],10),C.silver,M.metal);
  body.add(zlathe([[0,0],[.013,0],[.014,.004],[.014,.010],[.011,.012],[0,.012]],0,0,0,20).rotateX(-.65).translate(-.064,cy+.097,cz+.066),C.silver,M.metal);
  body.add(zlathe([[0,.012],[.010,.012],[.010,.013],[0,.013]],0,0,0,18).rotateX(-.65).translate(-.064,cy+.097,cz+.066),'#e0e3d9',M.print);
  body.add(cyl(.001,[-.064,cy+.105,cz+.077],[-.068,cy+.109,cz+.076],6),'#b84032',M.print);
  // Brushed rectangular-section crash frame: U side loops, reinforced front bumper and upright carry hoop.
  for(const sx of[-1,1]){
    const x=sx*.088;
    body.add(beam([[x,cy+.024,cz+.068],[x,cy+.030,cz-.065],[x,cy+.013,cz-.094],[x,cy-.041,cz-.094],[x,cy-.064,cz-.071],[x,cy-.064,cz+.070]],.0064,34),C.silver,M.metal);
    body.add(cyl(.0077,[x,cy-.064,cz-.037],[x,cy-.064,cz+.064],12),C.black,M.rubber);
    body.add(beam([[x,cy+.028,cz-.063],[sx*.079,cy+.125,cz-.071],[sx*.066,cy+.144,cz-.064]],.0056,20),C.silver,M.metal);
    body.add(beam([[x,cy-.064,cz+.069],[sx*.095,cy-.050,cz+.124],[sx*.082,cy-.042,cz+.139]],.0058,18),C.silver,M.metal);
    for(const z of[cz-.064,cz+.061]){body.add(cyl(.006,[sx*.087,cy+.024,z],[sx*.099,cy+.024,z],12),C.steel,M.satin);body.add(cyl(.0025,[sx*.099,cy+.024,z],[sx*.101,cy+.024,z],8),C.black,M.satin);}
    // Diagonal external shock, measured from the side turntable view. Both orange anchors meet the frame.
    const low=[x,cy+.023,cz+.004],high=[x,cy+.063,cz+.072];body.add(cyl(.0047,low,high,10),C.black,M.rubber);
    for(const p of[low,high])body.add(box(.017,.018,.009,...p,.16,8,4).rotateX(0),C.orange,M.gloss);
    const pts=[];for(let i=0;i<=48;i++){const t=i/48,a=t*Math.PI*10;pts.push([x+Math.cos(a)*.0085,cy+.028+t*.031+Math.sin(a)*.0073,cz+.012+t*.052-Math.sin(a)*.0044]);}body.add(pipe(pts,.0017,56,5),C.steel,M.satin);
  }
  body.add(cyl(.009,[-.066,cy+.144,cz-.064],[.066,cy+.144,cz-.064],14),C.black,M.rubber);
  body.add(beam([[-.082,cy-.042,cz+.139],[.082,cy-.042,cz+.139]],.0058,6),C.silver,M.metal);
  // The native hand grip is retained at the origin; it is not the high reference carry handle.
  wireHandle(body,cz-.107,C.black);
  const def=rebuild(d,{body,ink,parts:{surface:inkDisc(.035,BY-.004+.06,BZ+.02)},muzzle:[0,lipY,lipZ]});
  // The exact transform used for the lip ring supplies its outward normal.
  // Camera aim still owns projectile velocity; this names the model landmark.
  def.muzzleLandmark={name:'explosher-burner-lip',axis:V(0,-Math.sin(tilt),Math.cos(tilt))};
  return def;
}

// Front elevation: a single injection-moulded hood above an open platen.
// Sections run rear→lip→inside. The crest is bowed across X; its thin side
// returns and thicker brow are not a concentric elliptical pipe.
function wringerHood() {
  const right=[[0,-1],[.76,-1],[.84,-.97],[.90,-.84],[.98,.27],[1,.51],
    [.98,.62],[.91,.70],[.74,.84],[.50,.94],[.26,.988],[0,1]];
  const curve=right.concat(right.slice(1,-1).reverse().map(([x,y])=>[-x,y]));
  // Half width, lower/upper elevation, lip depth at mid-height, rake.
  const rings=[
    [.042,.000,.048,.036,-.18],[.061,.003,.066,.065,-.21],
    [.070,.003,.065,.127,-.28],[.071,.009,.071,.188,-.39],
    [.074,.014,.079,.219,-.57],[.078,.017,.100,.237,-.68],
    [.082,.019,.111,.261,-.71],[.084,.021,.113,.275,-.72],
    [.084,.021,.114,.279,-.72],[.081,.022,.112,.281,-.72],
    [.071,.030,.092,.282,-.72],[.068,.032,.090,.280,-.72],
    [.064,.027,.080,.245,-.54],[.056,.021,.060,.170,-.34],
    [.044,.021,.048,.101,-.20],[.035,.023,.044,.081,-.18],
  ];
  const pos=[],idx=[],n=curve.length;
  for(const [w,lo,hi,z,rake] of rings)for(const [u,v] of curve){
    const half=(hi-lo)/2;pos.push(w*u,lo+half*(1+v),z+rake*half*v);
  }
  for(let k=0;k<rings.length-1;k++)for(let j=0;j<n;j++){
    const a=k*n+j,b=k*n+(j+1)%n;idx.push(a,b,a+n,b,b+n,a+n);
  }
  for(const k of [0,rings.length-1]){
    const [ ,lo,hi,z]=rings[k],c=pos.length/3;pos.push(0,(lo+hi)/2,z);
    for(let j=0;j<n;j++){const a=k*n+j,b=k*n+(j+1)%n;k===0?idx.push(b,a,c):idx.push(a,b,c);}
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setIndex(idx);g.computeVertexNormals();return g;
}

const WRINGER_TOP_GRIP=[.030,.102,.258];

function dreadWringer(d) {
  const C={bucket:'#e4d21c',lip:'#e5d21c',frame:'#777a80',arm:'#5c5f65',band:'#58595a',
    platen:'#9a9da2',rubber:'#222224',shoe:'#77787a',liner:'#414142',sole:'#26282c',
    axle:'#35373c',pin:'#a7a7a0'};
  const body=new Pieces(), ink=new Pieces();
  const side=(outline,t,x=0,b=.001)=>slab(outline,t,x,b);
  const bolt=(x,y,z,sx,r=.0048)=>{
    body.add(cyl(r,[sx*(x-.002),y,z],[sx*x,y,z],8),C.pin,M.metal);
  };
  // One broad, downturned sole with a pressed, full-length pan resting on it.
  body.add(side([[.015,-.054],[.029,-.052],[.310,-.052],[.332,-.055],
    [.326,-.073],[.305,-.076],[.029,-.076],[.016,-.067]],.147,0,.002),C.sole,M.rubber);
  body.add(side([[.020,-.045],[.055,-.039],[.300,-.039],[.334,-.047],
    [.331,-.063],[.042,-.063],[.020,-.059]],.158,0,.002),C.platen,M.satin);
  // The lower opening has two cheeks and an unroofed spillway. Each cheek
  // grows out of the long drawn sidewall, instead of surrounding a second tube.
  const cheek=[[.042,-.041],[.044,-.021],[.054,-.010],[.071,-.005],
    [.181,-.004],[.201,-.002],[.213,.005],[.227,.015],[.237,.020],[.246,.021],
    [.254,.019],[.264,.013],[.276,.002],[.289,-.014],[.305,-.032],[.319,-.041],[.326,-.043],[.328,-.052],[.043,-.052]];
  for(const sx of [-1,1]){
    body.add(side(cheek,.017,sx*.069,.0021),C.platen,M.satin);
    body.add(side([[.044,-.045],[.050,-.040],[.184,-.040],[.198,-.036],
      [.302,-.039],[.313,-.045],[.055,-.048]],.006,sx*.079,.0007),C.shoe,M.satin);
    // Straight-sided outer crash bar, its face and machined bolt heads
    // continuous past the low front drum; shallow toe taper clears the leg.
    const rail=side([[.009,-.049],[.017,-.043],[.310,-.043],[.334,-.045],
      [.337,-.048],[.335,-.067],[.023,-.069],[.009,-.064]],.014,sx*.088,.0016);
    const pos=rail.attributes.position;
    for(let i=0;i<pos.count;i++){
      const z=pos.getZ(i),mid=Math.max(0,Math.min(1,(z-.083)/.080)),toe=Math.max(0,Math.min(1,(z-.211)/.082));
      pos.setX(i,pos.getX(i)-sx*(.006*mid+.003*toe));
    }
    rail.computeVertexNormals();body.add(rail,C.frame,M.satin);
    for(const [z,x] of [[.032,.096],[.166,.090],[.305,.087]])bolt(x,-.055,z,sx,.0043);
  }
  // Rear of the spillway is closed, but the lip is open. Set the shallow
  // pooled ink *behind* its front incline, not in a glowing rectangular tank.
  body.add(side([[.038,-.044],[.040,-.012],[.063,.000],[.163,.002],
    [.186,-.005],[.203,-.025],[.200,-.040]],.119,0,.0025),C.platen,M.satin);
  // A pressed radius sweeps from the dark throat into the shallow pan.
  // It is slightly dished across the width; a planar back wall reads like a lid.
  const apronProfile=[[.182,-.040],[.183,.009],[.191,.019],[.205,.023],[.217,.021],
    [.230,.014],[.242,.003],[.252,-.011],[.261,-.023],[.272,-.032],
    [.283,-.038],[.296,-.041],[.308,-.040],[.318,-.036],[.323,-.038],[.322,-.046],[.193,-.046]];
  const apronPos=[],apronIdx=[],n=apronProfile.length;
  for(let k=0;k<=8;k++)for(const [z,y] of apronProfile){
    const u=(k-4)/4,near=Math.min(1,Math.max(0,(.312-z)/.037));
    apronPos.push(.064*u,y+near*.003*u*u,z+near*(.023*u*u-.011*u));
  }
  for(let k=0;k<8;k++)for(let i=0;i<n;i++){
    const a=k*n+i,b=k*n+(i+1)%n;apronIdx.push(a,b,a+n,b,b+n,a+n);
  }
  // Close the two ends along their actual dished contours. At the highest
  // shoulder these can be seen from above the sidewall.
  for(const [a,b,c] of THREE.ShapeUtils.triangulateShape(apronProfile.map(([z,y])=>new THREE.Vector2(z,y)),[])){
    apronIdx.push(a,b,c,8*n+c,8*n+b,8*n+a);
  }
  const apron=new THREE.BufferGeometry();apron.setAttribute('position',new THREE.Float32BufferAttribute(apronPos,3));
  apron.setIndex(apronIdx);apron.computeVertexNormals();body.add(apron,C.liner,M.satin);
  // Wide molded hood with its brow swept backward. It sinks directly into
  // the yellow rear carrier, leaving the upper throat clear to its back wall.
  body.add(wringerHood(),C.lip,M.gloss);
  body.add(side([[.030,.006],[.040,.031],[.063,.044],[.093,.045],
    [.158,.032],[.220,.018],[.245,.013],[.230,.005],[.187,.002],
    [.179,-.005],[.072,-.006],[.064,.002]],.116,0,.0025),C.bucket,M.gloss);
  // Black rolling faces have actual longitudinal flutes cut in the round.
  const drum=(y,z,r,width)=>{
    const poly=[];for(let i=0;i<60;i++){const a=i*Math.PI/30,
      rr=r*([1,.975,.89,.89,.975][i%5]);poly.push([z+rr*Math.sin(a),y+rr*Math.cos(a)]);}
    body.add(side(poly,width,0,.0003),C.rubber,M.rubber);
  };
  drum(.022,.308,.012,.123);drum(-.048,.332,.015,.149);
  // The rear is a bent metal strap, not another handle floating above the
  // bucket. Its short upright ears and long pressed links share real pivots.
  for(const sx of [-1,1]){
    body.add(side([[.036,.076],[.050,.089],[.110,.071],[.237,.029],[.250,.022],
      [.250,.011],[.242,.005],[.228,.008],[.102,.049],[.049,.065]],.012,sx*.078,.0015),C.arm,M.satin);
    body.add(side([[.087,.100],[.107,.098],[.130,.054],[.127,.042],[.113,.041],
      [.106,.051],[.086,.089]],.014,sx*.077,.0013),C.band,M.satin);
    body.add(side([[.228,.019],[.244,.022],[.255,.009],[.275,-.040],[.273,-.046],
      [.262,-.045],[.243,-.001],[.231,.005]],.010,sx*.075,.0011),C.shoe,M.satin);
    bolt(.086,.014,.240,sx,.0062);bolt(.086,.055,.114,sx,.0048);
    body.add(cyl(.022,[sx*.052,.036,.027],[sx*.075,.036,.027],22),C.rubber,M.rubber);
    body.add(cyl(.014,[sx*.074,.036,.027],[sx*.078,.036,.027],16),C.axle,M.satin);
    bolt(.080,.036,.027,sx,.0054);
  }
  // A single U of sheet metal wraps round the rear in plan view. The
  // longitudinal rubber handle runs forward from that band into the hood.
  const strap=[[.079,.121],[.081,.082],[.077,.062],[.065,.044],[.044,.033],
    [.021,.028],[0,.027],[-.021,.028],[-.044,.033],[-.065,.044],[-.077,.062],
    [-.081,.082],[-.079,.121],[-.071,.120],[-.073,.083],[-.070,.066],
    [-.060,.052],[-.041,.041],[-.019,.036],[0,.035],[.019,.036],
    [.041,.041],[.060,.052],[.070,.066],[.073,.083],[.071,.120]];
  const band=topSlab(strap,.024,.078,.0014),bp=band.attributes.position;
  for(let i=0;i<bp.count;i++)bp.setY(i,bp.getY(i)+(bp.getZ(i)-.070)*.145);
  band.computeVertexNormals();body.add(band,C.band,M.satin);
  body.add(pipe([[0,.080,.031],[0,.097,.061],[0,.097,.124],[0,.096,.191],
    [0,.092,.212],[0,.084,.224]],.0039,24,8),C.pin,M.metal);
  body.add(cyl(.008,[0,.096,.114],[0,.096,.207],18),C.axle,M.rubber);
  for(const z of [.120,.126,.193,.199])body.add(cyl(.0087,[0,.096,z],[0,.096,z+.0024],16),C.axle,M.rubber);
  // Compact native right-hand palm grip recessed between the rear wheels.
  body.add(pipe([[0,.039,.048],[0,.040,.018],[0,.033,.001],[0,-.028,.001],
    [0,-.041,.019],[0,-.041,.055]],.005,22,8),C.axle,M.satin);
  body.add(cyl(.011,[0,-.030,.001],[0,.032,.001],16),C.axle,M.rubber);
  // The rolled yellow brow itself is the front handhold. A second rubber
  // bar here would pierce the crest in front view.
  const fillY=-.0325,fillZ=.291;
  const pool=[[-.055,.301],[-.050,.292],[-.028,.284],[.008,.278],[.035,.277],
    [.049,.280],[.055,.290],[.057,.306],[.053,.312],[.035,.314],[.009,.313],[-.032,.308]];
  ink.add(topSlab(pool,.0016,fillY-.0009,.0003));
  const skin=new Pieces().add(topSlab(pool,.00045,fillY,.00013),'#ffffff',M.satin);
  return rebuild(d,{body,ink,parts:{surface:part(skin,[0,fillY,fillZ],'ink')}});
}
// ------------------------------------------------------------------------------------- Slosher (Bucket)
// An independent reconstruction of the SplatNet 3 form. The broad cutaway lip has
// a solid moulded backsplash across its upper third, above a tapered, hollow
// bucket, rather than opening the full end of a long constant-bore cylinder.
const BUCKET_FORM = {
  y:.081,z:.204,tilt:Math.PI*37/180,rx:.111,rv:.109,
  // Axial stations: [along mouth normal, half width, half side height, lower toe].
  outer:[[-.214,.053,.053,-.015],[-.209,.060,.058,-.013],
    [-.181,.071,.068,-.010],[-.132,.083,.082,-.007],[-.075,.096,.096,-.004],
    [-.022,.106,.105,-.001],[0,.111,.109,0]],
  inner:[[.006,.104,.102,0],[-.015,.101,.098,0],[-.070,.089,.090,-.004],
    [-.124,.076,.073,-.005],[-.170,.063,.059,-.007],
    [-.195,.054,.050,-.010]],
};
const bucketCos=Math.cos(BUCKET_FORM.tilt),bucketSin=Math.sin(BUCKET_FORM.tilt);
function bucketSpace(x,v,h){
  return[x,BUCKET_FORM.y+v*bucketCos+h*bucketSin,BUCKET_FORM.z-v*bucketSin+h*bucketCos];
}
function bucketEdge([h,rx,rv,shift],a){
  const u=Math.cos(a),v=Math.sin(a),round=q=>Math.sign(q)*Math.abs(q)**.90;
  return bucketSpace(rx*round(u)*(1+.038*v),rv*round(v)+shift,h+.012*Math.min(0,v)**2);
}
function bucketGeometry(p,ix){
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  g.setIndex(ix);g.computeVertexNormals();return g;
}
function openBucketShell(){
  const stations=[...BUCKET_FORM.outer,...BUCKET_FORM.inner],vs=[],ix=[],seg=36;
  for(const row of stations)for(let j=0;j<seg;j++)vs.push(...bucketEdge(row,j/seg*2*Math.PI));
  for(let r=0;r<stations.length-1;r++)for(let j=0;j<seg;j++){
    const a=r*seg+j,b=r*seg+(j+1)%seg;
    ix.push(a,b,a+seg,b,b+seg,a+seg);
  }
  const outer=stations[0],inner=stations.at(-1),last=(stations.length-1)*seg,at=vs.length/3;
  vs.push(...bucketSpace(0,outer[3],outer[0]),...bucketSpace(0,inner[3],inner[0]));
  for(let j=0;j<seg;j++){
    const b=(j+1)%seg;ix.push(at,b,j,at+1,last+j,last+b);
  }
  return bucketGeometry(vs,ix);
}
// Independent bowed backsplash: its lower edge leaves the throat open and
// deliberately clears the unchanged muzzle point in the open throat.
const bucketSpillEdge=(x)=>.0448-.012*(x/.099)**2-.009*x/.099;
function bucketSplashCover(){
  const pos=[],ind=[],n=24,f=[];
  // The cover meets the upper lip at shallow shoulders.
  for(let i=0;i<=n;i++){
    const a=.30+i/n*(Math.PI-.65);
    const x=.107*Math.cos(a)*(1+.032*Math.sin(a)), hi=.108*Math.sin(a);
    f.push([x,hi,Math.min(hi-.003,bucketSpillEdge(x))]);
  }
  for(const h of [-.008,.002])for(const [x,top,bot] of f)
    pos.push(...bucketSpace(x,top,h),...bucketSpace(x,bot,h+.010*(1-(x/.11)**2)));
  const m=2*(n+1);
  for(let k=0;k<n;k++){
    const i=k*2,j=i+2;
    ind.push(i,j,i+1,i+1,j,j+1,m+i,m+i+1,m+j,m+i+1,m+j+1,m+j);
    ind.push(i,m+i,j,j,m+i,m+j,i+1,j+1,m+i+1,j+1,m+j+1,m+i+1);
  }
  ind.push(0,1,m,1,m+1,m,2*n,m+2*n,2*n+1,2*n+1,m+2*n,m+2*n+1);
  for(let i=0;i<ind.length;i+=3)[ind[i+1],ind[i+2]]=[ind[i+2],ind[i+1]];
  return bucketGeometry(pos,ind);
}
function bucketBrace(points, rx, half, seg){
  const p=[],idx=[],steps=10;
  const path=new THREE.CatmullRomCurve3(points.map(a=>V(...a)),false,'centripetal');
  for(let i=0;i<=seg;i++){
    const t=i/seg,u=path.getPointAt(t),dir=path.getTangentAt(t);
    const c=Math.hypot(dir.y,dir.z)||1,f=rx(t),g=half(t);
    for(let j=0;j<steps;j++){
      const a=j/steps*2*Math.PI,cx=Math.cos(a),cy=Math.sin(a);
      const sq=k=>Math.sign(k)*Math.abs(k)**.65;
      p.push(u.x+f*sq(cx),u.y-dir.z/c*g*sq(cy),u.z+dir.y/c*g*sq(cy));
    }
  }
  for(let k=0;k<seg;k++)for(let j=0;j<steps;j++){
    const a=k*steps+j,b=k*steps+(j+1)%steps;idx.push(a,a+steps,b,b,a+steps,b+steps);
  }
  for(let i=1;i<steps-1;i++)idx.push(0,i,i+1,seg*steps,seg*steps+i+1,seg*steps+i);
  return bucketGeometry(p,idx);
}
function bucketSpring(p, a, b, C) {
  const A=V(...a),B=V(...b),axis=B.clone().sub(A),len=axis.length();axis.normalize();
  const u=V(1,0,0).cross(axis).normalize(),v=axis.clone().cross(u),coil=[];
  const turns=6,steps=48;
  for(let k=0;k<=steps;k++){
    const t=k/steps,w=t*turns*Math.PI*2,r=.017+.003*Math.sin(Math.PI*t);
    coil.push(A.clone().addScaledVector(axis,(.17+.66*t)*len).addScaledVector(u,Math.cos(w)*r).addScaledVector(v,Math.sin(w)*r));
  }
  p.add(pipe(coil,.0034,steps,5),C.gold,M.metal);
  p.add(cyl(.0071,a,b,12),C.chrome,M.metal);
  for(const [t,r]of[[.12,.014],[.88,.013]]){
    const c=A.clone().addScaledVector(axis,len*t);
    p.add(cyl(r,c.clone().addScaledVector(axis,-.009),c.clone().addScaledVector(axis,.009),12),C.dark,M.satin);
  }
  for(const q of [A,B]){
    p.add(sphere(.011,.010,.009,q.x,q.y,q.z,10,6),C.dark,M.satin);
    const sign=Math.sign(q.x);
    p.add(cyl(.005,[q.x,q.y,q.z],[q.x+sign*.011,q.y,q.z],10),C.chrome,M.satin);
  }
}
function bucketSlosher(d,finish){
  const deco=finish==='deco';
  const C={pail:'#202020',cap:'#292827',frame:deco?'#6872a3':'#bc9cdb',
    arm:deco?'#303036':'#c897d6',rear:deco?'#4b4951':'#ad86c1',
    dark:'#252421',chrome:'#c7c6bd',gold:'#c6aa64',black:'#171715',white:'#ebe1ca'};
  const body=new Pieces(),ink=new Pieces();
  body.add(openBucketShell(),C.pail,M.satin);
  body.add(bucketSplashCover(),C.cap,M.satin);
  const lip=Array.from({length:43},(_,i)=>bucketEdge(BUCKET_FORM.outer.at(-1),i/42*Math.PI*2));
  body.add(pipe(lip,.0043,42,6),C.pail,M.satin);
  // Reinforced C-shaped saddle wraps below the lip, not over the opening.
  const lower=Array.from({length:31},(_,i)=>bucketEdge([-.007,.118,.114,-.003],Math.PI+.04+i/30*(Math.PI-.08)));
  body.add(pipeR(lower,t=>.0076+.0048*Math.sin(Math.PI*t),32,8),C.frame,M.gloss);
  const HY=.246,HZ=.252;
  for(const s of [-1,1]){
    const side=(pts)=>pts.map(([x,y,z])=>[s*x,y,z]);
    // Upper linkage has two distinct bends, narrowing the waist behind the
    // mouth, then curving into the front lower saddle.
    const arm=side([[.104,.226,.255],[.105,.190,.248],[.115,.166,.224],
      [.125,.141,.181],[.123,.113,.157],[.119,.080,.159],[.112,.043,.186],
      [.101,.004,.223],[.096,-.019,.242],[.101,-.036,.213],[.099,-.061,.170]]);
    body.add(bucketBrace(arm,t=>.0075+.0046*Math.sin(Math.PI*t),t=>.008+.006*Math.sin(Math.PI*t),21),C.arm,M.gloss);
    // Slim swept rear spreader runs outside the six-turn damper; the large
    // central triangular hole remains genuine negative space.
    const back=side([[.091,.105,.087],[.116,.077,.069],[.122,.039,.075],[.119,.013,.096],
      [.115,-.021,.070],[.103,-.069,.063],[.078,-.118,.080],[.065,-.116,.125],[.088,-.084,.175],[.099,-.061,.170]]);
    body.add(bucketBrace(back,t=>.007+.002*Math.sin(Math.PI*t),t=>.009+.004*t,18),C.rear,M.gloss);
    // Short broad toe web ties the arm into the bottom cradle.
    body.add(slab([[.082,-.123],[.119,-.122],[.175,-.088],[.240,-.026],[.226,-.015],
      [.179,-.030],[.135,-.077]],.017,s*.071,.003),C.frame,M.gloss);
    const a=[s*.123,.083,.142],b=[s*.097,-.073,.081];
    bucketSpring(body,a,b,C);
    body.add(cyl(.012,[s*.096,.225,.254],[s*.115,.225,.254],14),C.arm,M.gloss);
    body.add(cyl(.0056,[s*.113,.225,.254],[s*.116,.225,.254],10),C.chrome,M.metal);
    body.add(pipe(side([[.078,HY,HZ],[.103,HY-.003,HZ],[.111,HY-.014,.256],[.107,.224,.254]]),.0075,9,6),C.chrome,M.metal);
    if(deco)for(let i=0;i<4;i++){
      const z=.131+.021*i,y=-.083+.017*i,x=.084+.002*i;
      const glyph=[[z-.008,y-.005],[z,y-.005],[z+.011,y+.003],[z+.002,y+.009],[z-.004,y+.009],[z+.002,y+.003]];
      body.add(slab(glyph,.0016,s*x,.00045),C.black,M.print);
      body.add(slab(glyph.map(([u,v])=>[z+(u-z)*.73,y+(v-y)*.68]),.0009,s*(x+.001),.00022),'#f0cf31',M.print);
    }
  }
  // Existing hand sockets retain physical rubber handles at their exact old
  // axes. The hidden upright is native support, not a second exterior bow.
  body.add(cyl(.0125,[0,-.052,0],[0,.052,0],16),C.black,M.rubber);
  body.add(pipe([[0,.051,0],[0,.062,.024],[0,.019,.054]],.0074,12,6),C.dark,M.satin);
  body.add(pipe([[0,-.051,0],[0,-.077,.020],[0,-.089,.068]],.0074,12,6),C.dark,M.satin);
  body.add(cyl(.0115,[-.057,-.088,.20],[.057,-.088,.20],16),C.black,M.rubber);
  for(const s of[-1,1])body.add(pipe([[s*.056,-.088,.20],[s*.058,-.092,.180],[s*.072,-.096,.148]],.0068,7,5),C.dark,M.satin);
  body.add(cyl(.0125,[-.092,HY,HZ],[.092,HY,HZ],16),C.black,M.rubber);
  body.add(pipe([[-.084,.044,.078],[-.058,.055,.041],[.058,.055,.041],[.084,.044,.078]],.009,16,6),C.rear,M.gloss);
  // Geometric brand-like mark on the static backsplash, intentionally not a
  // copied texture. Align it to the inclined upper plate surface.
  const mark=(points)=>{
    const g=frontSlab(points,.0006,.013,.0001);
    const p=g.attributes.position;
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i),crest=.108*Math.sqrt(1-(x/.111)**2);
      const t=Math.max(0,Math.min(1,(crest-y)/(crest-bucketSpillEdge(x))));
      p.setZ(i,p.getZ(i)-.010+.010*t*(1-(x/.11)**2));
    }
    g.computeVertexNormals();
    g.rotateX(-BUCKET_FORM.tilt).translate(0,BUCKET_FORM.y,BUCKET_FORM.z);
    return g;
  };
  body.add(mark([[-.043,.067],[-.036,.082],[-.022,.092],[-.008,.090],
    [.000,.081],[-.003,.074],[-.011,.082],[-.023,.085],[-.028,.076],[-.018,.068],
    [-.020,.061],[-.038,.059]]),C.white,M.print);
  for(let i=0;i<3;i++)body.add(mark([[-.008+i*.008,.061],[-.005+i*.008,.069],
    [.000+i*.008,.070],[-.002+i*.008,.061]]),C.white,M.print);
  // A shallow pool on the well floor is contained by, but shows just above,
  // the sloped lower lip. An oval cross section avoids an artificial flat slab.
  const pool=Array.from({length:26},(_,j)=>{
    const a=j/26*2*Math.PI;return[.057*Math.cos(a),.177+.042*Math.sin(a)];
  });
  ink.add(topSlab(pool,.0015,.008,.00034));
  const sy=.020,sz=.166;
  const surface=part(new Pieces().add(box(.060,.003,.070,0,sy,sz,.22,16,4),'#ffffff',M.satin),[0,sy,sz],'ink');
  const out=rebuild(d,{body,ink,parts:{surface}});
  out.s3CarryGrip={ L:{pos:V(.085,HY,HZ),handZ:V(-1,0,0),handY:V(.55,.35,-.75)} };
  return out;
}

const BUILD3D = { 'slosher': bucketSlosher, 's3-slosher-diffusion': triSlosher, 's3-slosher-launcher': slosherMachine, 's3-slosher-bathtub': bloblobber,
  's3-slosher-washtub': explosher, 's3-slosher-double': dreadWringer };

/** Builds one slosher on the native slosher def `d`: silhouette body, pitcher handle, ink surface and lever. */
function model(d, c) {
  const pts = OUTLINE[c.outline], P = px(c.o[0], c.o[1], c.s);
  const body = new Pieces();
  body.add(slab(pts.map(([x, y]) => P(x, y)), c.thick, 0, 0.004), c.color, c.mat);
  body.add(box(0.0236, 0.1, 0.0276, 0, 0, 0, 0.5, 12, 8), c.handle, M.rubber);   // pitcher handle at the origin
  const [z, y] = P(c.rim, topY(pts, c.rim));                                       // ink level on the rim above the opening
  // The disc goes through Pieces so it carries the colour/surface attributes finishParts merges on.
  const disc = new Pieces().add(sphere(c.R, 0.0015, c.R, 0, y + 0.002, z, 24, 6), '#ffffff', M.satin);
  const surface = part(disc, [0, y + 0.002, z], 'ink');
  // The native muzzle socket is kept: it is the real projectile origin, and the nozzle position is unverified.
  return rebuild(d, {
    body, ink: new Pieces(), keepParts: ['lever'],
    parts: { surface },
  });
}

// Free (left) arm while carrying a slosher at the right hip. The native run
// pumps the empty fist forward-in to chin height (elbow ~83 deg) on every
// step; with the bucket hanging one-handed that read as a hand raised to the
// mouth from every angle (owner review 2026-10-18). Keep a loose run swing:
// part of the shoulder swing and of the extra run elbow bend. INKWAVE
// calibration, not an extracted Splatoon 3 joint curve.
export const SLOSHER_FREE_ARM = Object.freeze({ swingKeep: 0.55, runBendKeep: 0.45 });
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
// Hand frame (wrist origin) in weapon space for a grip spec (as character-weapons handInWeapon).
const _m4 = new THREE.Matrix4(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
function handFrame(grip, hole) {
  _y.copy(grip.handY).normalize(); _z.copy(grip.handZ).addScaledVector(_y, -grip.handZ.dot(_y)).normalize();
  _x.crossVectors(_y, _z).normalize();
  const quat = new THREE.Quaternion().setFromRotationMatrix(_m4.makeBasis(_x, _y, _z));
  return { pos: grip.pos.clone().sub(hole.clone().applyQuaternion(quat)), quat };
}
/** The fist-hole offset of a hand, read back from the native def's own grip and hand frame (no import of
 *  character-weapons: it loads this registry). */
function gripHole(d, side) {
  const hand = d['hand' + side];
  return d['grip' + side].pos.clone().sub(hand.pos).applyQuaternion(hand.quat.clone().invert());
}
// Seconds the hands take to slide from the carry grips to the native heave grips once a slosh starts
// (well inside the 12F SwingLiftFrame windup, so the released wave leaves from the unchanged pose), and
// to slide back once the native recovery has settled.
export const SLOSHER_CARRY_GRIP = Object.freeze({ toAttack: 0.1, settle: 0.75, back: 0.3 });
/** Per-instance grips blended between the native heave grips (k = 0) and the carry grips (k = 1). */
function carryGrip(ch, dt, P, C, s) {
  const w = ch.weapon, base = w?.s3BaseDef || w?.def, cg = base?.s3CarryGrip;
  if (!cg || !w.off) return;
  if (!w.s3BaseDef) {
    w.s3BaseDef = base;
    w.def = Object.create(base, {
      handR: { value: { pos: base.handR.pos.clone(), quat: base.handR.quat.clone() }, writable: true },
      handL: { value: { pos: base.handL.pos.clone(), quat: base.handL.quat.clone() }, writable: true },
      // The grip spec moves with its hand frame so the def stays self-consistent (grip <-> hand).
      gripL: { value: { ...base.gripL, pos: base.gripL.pos.clone() }, writable: true },
      gripR: { value: { ...base.gripR, pos: base.gripR.pos.clone() }, writable: true },
    });
    w.s3Grip = { k: 0, attack: -1, R: cg.R ? handFrame(cg.R, gripHole(base, 'R')) : null, L: cg.L ? handFrame(cg.L, gripHole(base, 'L')) : null, off: w.off.position.clone() };
  }
  const g = w.s3Grip, T = SLOSHER_CARRY_GRIP, step = Math.min(0.1, Math.max(0, dt || 0));
  const carrying = ch.kidForm && !ch.dance && !ch.showcase && !(ch.wSub > 0.01) && !ch.bombHeld;
  // An attack starts at the trigger press: the native runner only reports 'slosh' at the release,
  // after its windup, so a held trigger or a pending windup also hands the grip back.
  const r = ch._runner?.(s), winding = !!s?.firing || r?.slosh >= 0 || !!r?.catalogState?.pending;
  if (winding && !(g.attack >= 0)) g.attack = 0; else if (winding) g.attack += step; else g.attack = -1;
  const since = Math.min(ch.lastShot ?? 9, g.attack >= 0 ? g.attack : 9);
  if (!carrying) g.k = 0;
  else if (since < T.settle) g.k = Math.min(g.k, since >= T.toAttack - 1e-9 ? 0 : 1 - since / T.toAttack);
  else g.k = Math.min(1, g.k + step / T.back);
  const k = g.k * g.k * (3 - 2 * g.k), d = w.def;
  // Between the two handles the hand has let go: it is moving across, not closing on empty air.
  if (P && C && k > 0 && k < 1) P[C.IKL] *= 1 - 1.2 * k * (1 - k);
  // Walking, the pail moves further out so the swinging right thigh passes inside it; at a full-tilt
  // walk the native run hold places it (owner review 2026-10-18: both hands stay on while moving).
  const gw = clamp01(ch.gaitW || 0), run = clamp01(ch.runW || 0);
  const H = ch.hold, walk = gw * (1 - run) * k;
  if (P && C && H?.walk && H.carry && walk > 1e-4) for (let i = 0; i < 3; i++) {
    P[C.ANC + i] += (H.walk.p[i] - H.carry.p[i]) * walk; P[C.ANCR + i] += (H.walk.r[i] - H.carry.r[i]) * walk;
  }
  if (g.L) {
    d.handL.pos.lerpVectors(base.handL.pos, g.L.pos, k); d.handL.quat.slerpQuaternions(base.handL.quat, g.L.quat, k);
    d.gripL.pos.lerpVectors(base.gripL.pos, cg.L.pos, k);
  }
  if (g.R) {
    d.handR.pos.lerpVectors(base.handR.pos, g.R.pos, k); d.handR.quat.slerpQuaternions(base.handR.quat, g.R.quat, k);
    d.gripR.pos.lerpVectors(base.gripR.pos, cg.R.pos, k);
    // The weapon hangs from the right fist: keep it at the same anchor by re-seating it in the hand.
    _m4.compose(d.handR.pos, d.handR.quat, _x.set(1, 1, 1)).invert().decompose(_y, w.off.quaternion, _z);
    w.off.position.copy(g.off).add(_y).sub(base.inHand.pos);
  }
}
/** Read-only view for regressions. */
export function slosherCarryGripSnapshot(ch) { return ch.weapon?.s3Grip ? { k: ch.weapon.s3Grip.k } : null; }
// Owner report 2026-10-18: the pail rests at the right side, but the native heave anchor (HOLD.aim,
// about the chest-centre aim pivot x=-0.03 in character.js) pulled it to the body centre at the press,
// so every slosh started from the middle. While a windup that began from the carry runs, keep the
// anchor's lateral offset at the carry side and let it reach the native anchor at the release frame:
// the release pose and the ink's birth point are unchanged. Presentation only.
const NATIVE_AIM_PIVOT_X = -0.03;
const HEAVE_FROM_CARRY = new WeakMap();
function heaveFromCarry(ch, dt, s, P, C) {
  const r = ch._runner?.(s), winding = r?.slosh >= 0 || !!r?.catalogState?.pending;
  let m = HEAVE_FROM_CARRY.get(ch);
  if (!m) HEAVE_FROM_CARRY.set(ch, m = { t: -1, carry: 0, aim: 0 });
  // The aim weight already rises on the press frame: judge the start from the frame before.
  if (!winding) { m.t = -1; m.aim = clamp01(ch.wAim || 0); return; }
  if (m.t < 0) { m.t = 0; m.carry = 1 - m.aim; }
  else m.t += Math.min(0.1, Math.max(0, dt || 0));
  const H = ch.hold, windup = r?.a?.weapon?.windup;
  if (!H?.carry?.p || !H.aim?.p || !(windup > 0) || !(m.carry > 1e-4)) return;
  const u = clamp01(m.t / windup), lead = 1 - u * u * (3 - 2 * u);
  P[C.ANC] += (H.carry.p[0] - (NATIVE_AIM_PIVOT_X + H.aim.p[0])) * clamp01(ch.wAim || 0) * m.carry * lead;
}
export function FAMILY_POSE(ch, dt, s, C) {
  carryGrip(ch, dt, ch.P, C, s);
  if (!C || !ch.kidForm || ch.dance || ch.showcase) return;
  const P = ch.P;
  heaveFromCarry(ch, dt, s, P, C);
  // Only the gait swing the native layer added this frame: a support hand,
  // a thrown sub, the heave and its recovery own the left arm themselves.
  const free = (1 - clamp01(ch.wTwo || 0)) * (1 - clamp01(Math.max(P[C.IKL], P[C.LTW]))) *
    clamp01(((ch.lastShot ?? 9) - 0.35) / 0.3);
  const gw = clamp01(ch.gaitW || 0), rn = clamp01(ch.runW || 0), aL = ch.armL || 0;
  if (free <= 1e-4 || gw <= 1e-4) return;
  const k = SLOSHER_FREE_ARM, fwd = Math.max(0, -aL) * rn;
  P[C.UARML] -= (1 - k.swingKeep) * aL * free;
  P[C.UARML + 1] -= (1 - k.swingKeep) * 0.18 * fwd * free;
  P[C.FARML] += ((1 - k.runBendKeep) * 1.15 * rn * gw + (1 - k.swingKeep) * 0.4 * fwd) * free;
}

// Left-hand carry grips on each slosher's top handle (weapon space; the right fist keeps the native rear
// grip). Official movies at rest (owner review 2026-10-18), identified by the weapon's look: Tri-Slosher
// 1enjE6BlKzy (left hand on the yellow bail), Sloshing Machine b1dl7E3DXYr (on the top handle), Explosher
// 0zGjN9QDoNb, Dread Wringer OgdjmEejALb (on the front top). No Bloblobber movie was found; it follows
// the others on its front-left rim (no modelled top handle). handZ: thumb side; handY: fist to wrist.
const acrossBar = (x, y, z) => ({ pos: V(x, y, z), handZ: V(-1, 0, 0), handY: V(0.55, 0.35, -0.75) });
const CARRY_GRIP = {
  's3-slosher-diffusion': acrossBar(0.03, 0.217, 0.091),
  's3-slosher-launcher': { pos: V(0.012, 0.15, 0.19), handZ: V(0, 0, 1), handY: V(0.6, 0.5, -0.6) },
  's3-slosher-bathtub': { pos: V(0.063, 0.083, 0.273), handZ: V(-0.6, 0, 0.8), handY: V(0.6, 0.5, -0.6) },
  's3-slosher-washtub': acrossBar(0.03, 0.152, 0.094),
  's3-slosher-double': acrossBar(...WRINGER_TOP_GRIP),
};
// Two-handed carry placement per slosher (weapon-origin anchor at rest / walking / full-tilt walk), for
// the 1.6x family model scale. INKWAVE calibration: on the right side, searched for no leg or torso
// penetration with the left hand still on the handle (an anchor out of reach rests where the arms allow).
const CARRY_HOLD = {
  's3-slosher-diffusion': { carry: { p: [-0.3, 0.48, 0.1], r: [0, 0.2, 0] }, walk: { p: [-0.3, 0.64, 0], r: [0, -0.1, 0] }, run: { p: [-0.36, 0.56, -0.1], r: [0, -0.1, 0] } },
  's3-slosher-launcher': { carry: { p: [-0.3, 0.64, 0.1], r: [0, 0.2, 0] }, walk: { p: [-0.36, 0.64, -0.1], r: [0, -0.1, 0] }, run: { p: [-0.42, 0.72, -0.14], r: [0, -0.2, 0] } },
  's3-slosher-bathtub': { carry: { p: [-0.3, 0.48, 0.1], r: [0, 0.5, 0] }, walk: { p: [-0.42, 0.64, -0.1], r: [0, 0.2, 0] }, run: { p: [-0.48, 0.64, -0.1], r: [0, -0.1, 0] } },
  's3-slosher-washtub': { carry: { p: [-0.3, 0.48, 0.1], r: [0, 0.2, 0] }, walk: { p: [-0.3, 0.64, 0], r: [0, -0.1, 0] }, run: { p: [-0.36, 0.56, -0.1], r: [0, -0.1, 0] } },
  's3-slosher-double': { carry: { p: [-0.42, 0.64, -0.1], r: [0, 0.5, 0] }, walk: { p: [-0.48, 0.64, -0.1], r: [0, 0.2, 0] }, run: { p: [-0.42, 0.8, -0.14], r: [0, -0.2, 0] } },
};
export const MODELS = Object.fromEntries(Object.entries(CFG).map(([id, c]) => [id, {
  sourceModel: id === 'slosher' ? 'Wmn_Slosher_StrongT'
    : id === 's3-slosher-diffusion' ? 'Wmn_Slosher_Diffusion'
    : id === 's3-slosher-launcher' ? 'Wmn_Slosher_Launcher'
    : id === 's3-slosher-bathtub' ? 'Wmn_Slosher_Bathtub'
    : id === 's3-slosher-washtub' ? 'Wmn_Slosher_Washtub' : 'Wmn_Slosher_Double',
  build: (d, finish) => {
    const out = (BUILD3D[id] || (dd => model(dd, c)))(d, finish);
    if (CARRY_GRIP[id]) out.s3CarryGrip = { L: CARRY_GRIP[id] };
    return out;
  },
  ...(CARRY_HOLD[id] ? { nativeCarry: true, hold: { twoCarry: 1, ...CARRY_HOLD[id] } } : {}),
  // The Bucket's mouth faces forward (not up like the Wii U pitcher the source carry clips hold), so it keeps
  // the native data carry: the pail hangs level at the right side with its mouth to the front.
  // While sloshing, the native heave pitches the bucket ~1.5–1.95 rad down (tuned for an upward-facing pitcher
  // mouth). The Bucket's mouth already faces forward, so its aim tilts the mouth up 0.8 rad first: the ink
  // still leaves with the mouth to the front instead of pointing at the ground.
  // Carried in both hands (official movie xnGkyA7kgWr at rest; owner review 2026-10-18): the right fist
  // on the rear grip at the right hip, the pail out at the right side in front of the right leg with
  // its mouth to the front, the left hand across on the top handle. Placement is INKWAVE calibration
  // read from the movie by eye; walking with it is not in the official movies.
  ...(id === 'slosher' ? { nativeCarry: true, hold: { aim: { r: [-0.8, 0.05, 0] }, twoCarry: 1,
    carry: { p: [-0.48, 0.56, 0], r: [0.2, 0.5, 0] }, walk: { p: [-0.58, 0.72, -0.08], r: [0.2, 0.4, 0] }, run: { p: [-0.6, 0.74, -0.06], r: [0.2, 0.3, -0.25] } } } : {}),
}]));

// SplatNet 3 preview and Nintendo's published reference shapes. All finishes
// keep the corresponding base's exact hold, scale, grip and muzzle.
export const SLOSHER_REFERENCE_VARIANTS=Object.fromEntries([
  ['Slosher_Strong_01','slosher','deco','Slosher Deco','Slosher_Deco'],
  ['Slosher_Diffusion_01','s3-slosher-diffusion','nouveau','Tri-Slosher Nouveau','Tri-Slosher_Nouveau'],
  ['Slosher_Diffusion_02','s3-slosher-diffusion','ash','Tri-Slosher ASH-N','Tri-Slosher_ASH-N'],
  ['Slosher_Launcher_01','s3-slosher-launcher','neo','Sloshing Machine Neo','Sloshing_Machine_Neo'],
].map(([sourceRow,baseId,finish,name,ref])=>[sourceRow,Object.freeze({
  ...MODELS[baseId],sourceRow,baseId,name,visualStatus:'reference-shaped-procedural',
  sourceUrl:'https://github.com/Leanny/splat3/blob/7280ff9cde8bb1c5dcef46c700c326471584d2e6/images/weapon/Wst_'+sourceRow+'.png',
  stockReference:'https://splatoonwiki.org/wiki/File:S3_Weapon_Main_'+ref+'.png',
  build:d=>MODELS[baseId].build(d,finish),
})]));
