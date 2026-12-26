import {box as fullBox,sphere as fullSphere,zlathe as fullZlathe,zcyl as fullZcyl,ring as fullRing,pipe as fullPipe,cyl as fullCyl} from './kit.mjs';
import { BRELLA_APERTURE } from '../brella-aperture.mjs';
import { specialAllowsMainWeapon } from '../special-presentation-owner.mjs';
import { poseBrellaHold, shareBrellaHold, createBrellaGameplayMuzzle } from './brella-hold.mjs';
// Brella family models (Splatoon 3 Ver.11.3.0): Splat Brella, Tenta Brella, Undercover Brella,
// Recycled Brella 24 Mk I. The catalogue gives them the shooter model kind (pistol grip, trigger / led channels);
// each model is the gun body (pistol or crook grip, shaft = shotgun barrel, hub with the nozzle) plus a separate
// canopy part built from the official 3D renders (Inkipedia "S3 Weapon Main <name> 3D") and turntable videos.
//
// Weapon space: the handle axis goes through the origin, +Z = forward. The shaft runs along +Z at height SH above the
// grip and the canopy is an umbrella whose apex hub sits at the shaft tip (the nozzle), ribs fanning backwards.
// Scale: the pistol handle is 0.11 m; the open canopy radius follows the render's canopy-to-handle ratio.
//
// Canopy motion (read-only gameplay state, WeaponRunner.catalogState.canopy):
//   folded along the shaft at rest, opens while the shot is held (canopy.open), folds when released, hidden while the
//   canopy is launched (Splat / Tenta / Recycled) or while the weapon is naked (catalogState.naked > 0).
// The geometry is baked in the folded pose, so far LOD / unanimated rendering shows a closed umbrella; the animation
// scales the part about the apex hub (x/y: width, z: length along the shaft).
import { THREE, Pieces, M, V, box, sphere, zlathe, zcyl, ring, pipe, pistolGrip, gripSpec, part, rebuild,
  TRIGGER_PIVOT, damp, smooth, cyl, pipeR } from './kit.mjs';

const TAU = Math.PI * 2, SH = 0.075, K_FOLD = 0.11;
// Left hand out along the shaft, under the closed canopy's rim (official Splat Brella movie, 4.6 s and 6.8 s).
const GRIP_L = z => gripSpec([0, SH, z], [0, 0, 1], [0.5, 1, 0]);

/** Fold a canopy's geometry (about the apex, on the shaft axis) into the closed pose: width ×K, length ×sz. */
function fold(P, zH, sz) {
  return P.transform(g => { g.translate(0, -SH, -zH).scale(K_FOLD, K_FOLD, sz).translate(0, SH, zH); g.computeVertexNormals(); });
}
/** Two-sided sewn fabric, sampled rather than making each face a flat triangle.
 * Both skins are real indexed geometry; no extra material groups or double-sided draw. */
function fabric(map, u0 = 0, u1 = 1, v0 = 0, v1 = 1, nu = 6, nv = 3, thickness = 0.002) {
  const pos = [], ix = [], row = nv + 1, count = (nu + 1) * row;
  for (let skin = 0; skin < 2; skin++) for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const q = map(u0 + (u1 - u0) * i / nu, v0 + (v1 - v0) * j / nv);
    pos.push(q[0], q[1], q[2] - skin * thickness);
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = i * row + j, b = a + row, c = b + 1, d = a + 1;
    ix.push(a, b, d, b, c, d, a + count, d + count, b + count, b + count, d + count, c + count);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(ix); g.computeVertexNormals(); return g;
}
/** A small inlaid cloth mark, mapped onto the same curved panel. */
function clothMark(P, map, poly, color, lift = 0.0012) {
  // Triangulate the concave ink marks in cloth coordinates, then subdivide before mapping.
  // A single planar fan would cut through the domed cloth and lose the middle of the print.
  const pos = [];
  const emit = (a, b, c, depth) => {
    if (depth) {
      const mid = (x, y) => [(x[0] + y[0]) / 2, (x[1] + y[1]) / 2];
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      emit(a, ab, ca, depth - 1); emit(ab, b, bc, depth - 1);
      emit(ca, bc, c, depth - 1); emit(ab, bc, ca, depth - 1); return;
    }
    for (const [u, t] of [a, b, c]) { const q = map(u, t); pos.push(q[0], q[1], q[2] + lift); }
    for (const [u, t] of [c, b, a]) { const q = map(u, t); pos.push(q[0], q[1], q[2] - .002 - lift); }
  };
  for (const ids of THREE.ShapeUtils.triangulateShape(poly.map(([u,t]) => new THREE.Vector2(u,t)), [])) {
    let [a,b,c] = ids.map(i => poly[i]);
    if ((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])<0) [b,c]=[c,b];
    emit(a,b,c,1);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // Pieces finalizes this triangle list into welded indexed vertices before merging.
  P.add(g, color, M.print);
}
// ------------------------------------------------------------------------------------------ canopy animation
function makeAnimate(cfg) {
  return function animateCanopy(w, st) {
    const cs = st.runner?.a?.remote ? st.runner.a.character?.s3BrellaPresentation : st.runner?.catalogState, c = cs && cs.canopy, ps = w.ps, dt = Math.min(0.1, Math.max(0, st.dt || 0));
    const hidden = !!cs && ((!!c && c.launched) || (!c && cs.naked > 0));
    const want = c && !c.launched && c.open ? 1 : 0;
    ps.bo = damp(ps.bo || 0, want, want ? cfg.openRate : cfg.foldRate, dt);
    ps.bv = damp(ps.bv === undefined ? 1 : ps.bv, hidden ? 0 : 1, 28, dt);
    // overshoot a little when the ribs snap open
    const e = smooth(ps.bo) + (want ? 0.05 * Math.sin(Math.PI * ps.bo) : 0), vis = ps.bv;
    const sx = (1 + (BRELLA_APERTURE[w.def.modelId].scale / K_FOLD - 1) * e) * vis, sz = (1 + (1 / cfg.sz - 1) * e) * (vis > 0.5 ? 1 : 0.2 + vis * 1.6);
    for (const name of ['canopy', 'canopyInk']) {
      const g = w.parts[name]; if (!g) continue;
      g.visible = vis > 0.02; g.scale.set(Math.max(1e-3, sx), Math.max(1e-3, sx), Math.max(1e-3, sz));
    }
    // Recycled has no other ink shell. Reuse its native ink draw for the moving
    // paper rather than paying for an additional canopyInk mesh on every actor.
    if (cfg.bodyInk && w.ink) {
      const g=w.ink,p=w.def.parts.canopy.pivot;
      g.visible=vis>.02;g.scale.set(Math.max(1e-3,sx),Math.max(1e-3,sx),Math.max(1e-3,sz));
      g.position.set(p.x*(1-g.scale.x),p.y*(1-g.scale.y),p.z*(1-g.scale.z));
    }
  };
}

// Both Splat variants use the same authored V2 roof, whether its fabric
// is the fixed panel or dyeable hem. Only their ink seam and finish differ.
export function splatCanopyPanel(k) {
  const n=8,R=.4,depth=.2,zH=.6,angle=k*TAU/n,next=(k+1)*TAU/n;
  return(u,t)=>{
    const leaf=Math.sin(Math.PI*t), r=R*u*(1-.09*leaf*u**3), z=zH-depth*(.54*u**1.5+.46*u**3);
    return[r*((1-t)*Math.cos(angle)+t*Math.cos(next)),SH+r*((1-t)*Math.sin(angle)+t*Math.sin(next)),z+.035*leaf*Math.sin(Math.PI*u)-.018*leaf*u**4];
  };
}
export { fabric as brellaFabric, fold as foldBrellaCanopy };

// ------------------------------------------------------------------------------------------ Splat Brella
function splat(d) {
  // Private tessellation prototype: same dimensions/materials/parts and curve control points.
  const box=(...a)=>{a[7]=Math.min(a[7]??12,6);a[8]=Math.min(a[8]??8,4);return fullBox(...a);};
  const sphere=(...a)=>{a[6]=Math.min(a[6]??18,6);a[7]=Math.min(a[7]??12,3);return fullSphere(...a);};
  const zlathe=(...a)=>{a[4]=Math.min(a[4]??20,8);return fullZlathe(...a);};
  const zcyl=(...a)=>{a[5]=Math.min(a[5]??18,6);return fullZcyl(...a);};
  const cyl=(...a)=>{a[3]=Math.min(a[3]??14,4);return fullCyl(...a);};
  const pipe=(...a)=>{a[2]=Math.min(a[2]??20,5);a[3]=Math.min(a[3]??8,3);return fullPipe(...a);};
  const ring=(...a)=>{a[6]=Math.min(a[6]??6,3);a[7]=Math.min(a[7]??22,10);return fullRing(...a);};

  // Eight sewn parasol gores, stepped pale hems, radial stays and a blue open trigger guard.
  // The reference is mostly ink-coloured cloth with separate pale panels, not concentric discs.
  const C = { grip: '#e2e4dc', blue: '#283bc1', black: '#171a1c', white: '#d2d7ce', rib: '#333938', red: '#b82030', print: '#44353d' };
  const zH = .6, n = 8, SZ = 2.15;
  const body = new Pieces(), canopy = new Pieces(), inkP = new Pieces();
  const trig = pistolGrip(body, { color: C.grip, triggerColor: C.blue, guard: false, baseColor: C.black, mat: M.satin });
  body.add(pipe([[0, .035, .02], [0, .033, .053], [0, -.006, .047], [0, -.015, .013]], .0045, 12, 6), C.blue, M.gloss);
  // Cast receiver is a stepped volume: pale top bridge, deep alloy
  // cheeks around a keyed black bolt, and a distinct magazine well.
  body.add(box(.070,.033,.140,0,.059,.012,.28),C.grip,M.satin);
  body.add(box(.070,.013,.100,0,.080,.018,.25),C.white,M.metal);
  for(const x of [-.033,.033]){
    body.add(box(.018,.039,.097,x,.046,.011,.37),C.grip,M.satin);
    body.add(box(.015,.016,.066,x,.045,.009,.36),C.black,M.rubber);
  }
  body.add(box(.047,.012,.040,0,-.062,-.020,.37),C.white,M.metal);
  body.add(pipe([[0,-.055,-.033],[0,-.064,-.053],[0,-.063,-.070]],.007,4,4),C.white,M.metal);
  body.add(zcyl(.0125, -.06, zH + .01, 0, SH, 14), C.black, M.satin);
  body.add(zcyl(.019,.054,.181,0,SH,14),C.black,M.rubber);
  for(const x of [-.014,.014])body.add(pipe([[x,.056,.055],[x,.049,.106],[x*.74,.059,.164]],.0048,4,4),C.rib,M.metal);
  for (const z of [.025, .164, .325]) body.add(zcyl(.016, z, z + .009, 0, SH, 14), C.white, M.metal);
  body.add(box(.03, .004, .064, 0, SH + .013, .265, .15, 8, 4), C.white, M.print);
  for (let k = 0; k < 5; k++) body.add(box(.026, .005, .004, 0, SH + .015, .239 + k * .012, .2, 6, 4), C.black, M.print);
  // Stepped runner below the canopy and a hollow-looking flared nozzle, at the existing socket.
  body.add(zlathe([[.012,.373],[.022,.382],[.029,.399],[.029,.420],[.019,.442],[.014,.45]],0,SH,0,16),C.black,M.satin);
  for(const x of[-.020,.020])body.add(box(.014,.026,.049,x,SH+.012,.412,.34),C.white,M.metal);
  body.add(zlathe([[.012, zH-.024], [.027, zH-.025], [.032, zH-.010], [.024, zH+.014], [.012, zH+.020], [.008, zH+.016]], 0, SH, 0, 20), C.black, M.satin);
  body.add(zcyl(.008, zH+.010, zH+.016, 0, SH, 12), '#050609', M.rubber);
  for (let k = 0; k < n; k++) {
    const map=splatCanopyPanel(k);
    inkP.add(fabric(map, .02, k % 2 === 0 ? .67 : 1, 0, 1, 4, 2), '#69cbb1', M.satin);
    if (k % 2 === 0) canopy.add(fabric(map, .67, 1, 0, 1, 2, 2), C.white, M.satin);
    // Distinct dark/red radial crest, cloth label and parallel print strokes, authored procedurally.
    if (k === 1 || k === 5) {
      clothMark(canopy, map, [[.17,.35],[.32,.42],[.37,.15],[.45,.4],[.62,.32],[.53,.58],[.64,.77],[.42,.7],[.34,.9],[.3,.63]], C.print);
      clothMark(canopy, map, [[.23,.42],[.35,.5],[.4,.32],[.45,.48],[.54,.45],[.47,.59],[.53,.68],[.4,.62],[.34,.75]], C.red, .0018);
    }
    if (k === 3 || k === 7) {
      clothMark(canopy,map,[[.42,.37],[.49,.23],[.65,.25],[.72,.4],[.69,.65],[.54,.76],[.45,.64]],C.white);
      clothMark(canopy,map,[[.44,.39],[.51,.27],[.64,.29],[.69,.42],[.67,.62],[.54,.71],[.48,.62]],C.print,.0018);
      for(let j=0;j<4;j++) clothMark(canopy,map,[[.48+j*.046,.28],[.488+j*.046,.28],[.488+j*.046,.68],[.48+j*.046,.68]],C.white,.0023);
    }
    const q=u=>{const p=map(u,0);p[2]-=.011;return p;};
    canopy.add(pipe([q(.04),q(.30),q(.64),q(1.018)],.0048,5,4),C.rib,M.satin);
    const brace=q(.57); canopy.add(cyl(.0031,[0,SH,.373],brace,6),C.rib,M.metal);
    // Silver rib caps are fixed hardware, not part of the owner's dyeable cloth.
    const end=q(1.018); canopy.add(sphere(.009,.009,.014,...end,8,5),'#a6a9a2',M.metal);
    canopy.add(sphere(.006,.006,.008,...brace,7,5),C.black,M.satin);
    const a=map(1,0),m=map(1,.5),b=map(1,1);canopy.add(pipe([a,m,b],.004,5,4),C.rib,M.satin);
  }
  fold(canopy,zH,SZ);fold(inkP,zH,SZ);
  return rebuild(d,{body,ink:new Pieces(),parts:{trigger:part(trig,TRIGGER_PIVOT),canopy:part(canopy,[0,SH,zH],'body'),canopyInk:part(inkP,[0,SH,zH],'ink')},gripL:GRIP_L(0.18),muzzle:[0,SH,zH+.02]});
}

// ------------------------------------------------------------------------------------------ Tenta Brella
function tenta(d) {
  // Private tessellation prototype: same dimensions/materials/parts and curve control points.
  const box=(...a)=>{a[7]=Math.min(a[7]??12,6);a[8]=Math.min(a[8]??8,4);return fullBox(...a);};
  const sphere=(...a)=>{a[6]=Math.min(a[6]??18,6);a[7]=Math.min(a[7]??12,3);return fullSphere(...a);};
  const zlathe=(...a)=>{a[4]=Math.min(a[4]??20,8);return fullZlathe(...a);};
  const zcyl=(...a)=>{a[5]=Math.min(a[5]??18,6);return fullZcyl(...a);};
  const cyl=(...a)=>{a[3]=Math.min(a[3]??14,4);return fullCyl(...a);};
  const pipe=(...a)=>{a[2]=Math.min(a[2]??20,5);a[3]=Math.min(a[3]??8,3);return fullPipe(...a);};
  const ring=(...a)=>{a[6]=Math.min(a[6]??6,3);a[7]=Math.min(a[7]??22,10);return fullRing(...a);};

  // The camping shield is a shaped tent, not a flat rectangular parasol.
  // A raised vault, inset leaves, bowed rear hems and a spaced exterior frame
  // define the silhouette. The native hinge, muzzle, hand sockets and
  // shield-aperture transform are separate and remain exactly where they were.
  const C={black:'#202322',red:'#b72328',olive:'#48503b',grey:'#92978b',edge:'#b0afa0',dark:'#30352e',metal:'#444b45',sand:'#807659'};
  const zH=.85,a=.52,b=.32,depth=.312,SZ=2.9;
  const body=new Pieces(),canopy=new Pieces(),inkP=new Pieces();
  const trig=pistolGrip(body,{color:C.black,triggerColor:'#899287',guard:false,base:false});
  // Grip contact stays slim. The old generic solid cap and straight underbody
  // become a hinged black bracket and two actual metal suspension members.
  body.add(box(.043,.013,.044,0,-.063,-.015,.23),C.black,M.rubber);
  const hanger=[[0,-.063,-.021],[0,-.083,-.036],[0,-.086,-.054],[0,-.073,-.075],[0,-.057,-.078],[0,-.044,-.066]];
  body.add(pipe(hanger,.0082,8,4),C.black,M.rubber);
  body.add(zcyl(.015,-.045,zH+.014,0,SH,12),C.dark,M.satin);
  body.add(zlathe([[.015,.017],[.024,.017],[.023,.06],[.020,.088],[.023,.123],[.018,.172],[.017,.196]],0,SH,0,14),C.red,M.gloss);
  for(const z of [.021,.088,.167])body.add(zcyl(.024,z,z+.008,0,SH,12),C.metal,M.metal);
  for(const x of [-.028,.028]){
    body.add(pipe([[x*.56,.035,.020],[x,.037,.056],[x,.047,.125],[x*.82,.067,.222]],.007,5,4),C.black,M.satin);
    body.add(box(.015,.022,.050,x,.041,.068,.35),C.metal,M.satin);
  }
  body.add(cyl(.014,[-.032,.042,.096],[.032,.042,.096],8),C.metal,M.metal);
  body.add(zlathe([[.015,zH-.074],[.033,zH-.072],[.038,zH-.060],[.049,zH-.052],[.050,zH-.017],[.049,zH+.012],[.034,zH+.025],[.020,zH+.023],[.013,zH+.014]],0,SH,0,20),C.black,M.satin);
  body.add(zcyl(.013,zH+.009,zH+.019,0,SH,12),'#090c0b',M.rubber);
  body.add(box(.074,.019,.053,0,SH+.038,zH-.035,.4),C.black,M.rubber);
  for(const x of[-.041,.041])body.add(box(.016,.049,.064,x,SH-.005,zH-.030,.32),C.metal,M.metal);

  // At the corners the original outer width/height/hinge remain fixed.
  // Inside this envelope, bow the two axes separately and hollow the wings.
  // Force both skins through the same height function so they never shear
  // apart as these panels fold or take flight with the native part.
  function point(x,y,lift=0){
    const X=Math.abs(x),Y=Math.abs(y),v=Math.max(X,Y),c=Math.min(X,Y),arch=(1-X*X)*(1-Y*Y);
    const insetX=1-.245*(1-Y*Y)**2*X**2,insetY=1-.23*(1-X*X)**2*Y**2;
    const roof=.42*X**1.39+.44*Y**1.65+.14*X*Y;
    // The hinge-axis cross section falls quickly away toward the eaves.
    // The narrow rim folds rearwards, without scaling gameplay aperture
    // or depressing the load-bearing first half of the cloth.
    const hem=.055*v**3*(1-c*c), shoulder=.028*Math.sin(Math.PI*v)**2*v;
    return[a*x*insetX,SH+b*y*insetY,zH-depth*roof-.026*X*Y-hem+.045*arch*v-shoulder+lift];
  }
  const corners=[[-1,-1],[1,-1],[1,1],[-1,1]];
  const edgeThickness=.014,panelThickness=.003;
  for(let k=0;k<4;k++){
    const A=corners[k],B=corners[(k+1)%4],map=(u,t)=>point(u*(A[0]*(1-t)+B[0]*t),u*(A[1]*(1-t)+B[1]*t));
    (k%2?inkP:canopy).add(fabric(map,.018,.815,0,1,5,5,panelThickness),k%2?'#528e40':k===0?C.olive:C.grey,M.satin);
    // Wide, shaped eaves and a rolled 3D border. Continuous inside/outside
    // surfaces wrap around the visible lip, not a tube laid over an old disc.
    const eave=(u,t)=>{const q=map(u,t);q[2]-=.010*Math.sin(Math.PI*Math.max(0,(u-.815)/.185));return q;};
    canopy.add(fabric(eave,.815,1,0,1,2,5,edgeThickness),k===0?C.sand:C.edge,M.satin);
    const hem=[];for(let j=0;j<=8;j++){const q=eave(1,j/8);q[2]-=edgeThickness*.5;hem.push(q);}
    canopy.add(pipe(hem,.006,8,4),C.dark,M.satin);
    // A tiny stitched tab straddles the main canopy shoulder. Its stock
    // finish identifies variants; all three use the exact same mesh layout.
    if(k%2===0){
      const u=.49,t=k===0?.73:.27;
      clothMark(canopy,map,[[u,t-.048],[u+.053,t-.042],[u+.054,t+.044],[u,t+.046]],'#a73828',.004);
    }
    const e0=map(.1,0),e1=map(.40,0),e2=map(.74,0),e3=map(.99,0);
    for(const q of [e0,e1,e2,e3])q[2]-=.006;
    canopy.add(pipe([e0,e1,e2,e3],.004,5,4),C.dark,M.satin);
  }
  // Stitched windows are curved into the wing; the main structure remains
  // visibly different even when hiding small print/decals.
  for(const side of [-1,1]){
    const cx=side*.66,cy=0,rx=.205,ry=.43;
    const shape=t=>{const x=Math.cos(t),y=Math.sin(t);return[cx+rx*Math.sign(x)*Math.abs(x)**(y>0?.8:.42),cy+ry*Math.sign(y)*Math.abs(y)**(y>0?.75:.42)];};
    for(const back of [false,true]){
      const win=(r,t)=>{const p=shape(t*TAU);return point(cx+(p[0]-cx)*r,cy+(p[1]-cy)*r,back?-.014:.009);};
      canopy.add(fabric(win,0,.90,0,1,2,12,.001),back?'#3a4933':'#374331',M.rubber);
      canopy.add(fabric(win,.90,1,0,1,1,12,.001),C.sand,M.satin);
    }
  }
  // Distinct spaced twin rails and mounting stand-offs with actual daylight
  // between pole and fabric. Alloy sleeves sit axially on the rails.
  for(const [sx,sy] of corners){
    function rail(u,shift=0){
      const q=point(sx*u,sy*u,.023+.038*Math.sin(Math.PI*u*.91));
      q[0]-=sy*shift;q[1]+=sx*shift;return q;
    }
    for(const shift of [-.009,.009]){
      canopy.add(pipe([rail(0,shift),rail(.22,shift),rail(.49,shift),rail(.74,shift),rail(1,shift)],.0060,8,4),C.red,M.gloss);
    }
    for(const u of [.26,.58,.88]){
      const a=rail(u,-.012),b=rail(u,.012),cloth=point(sx*u,sy*u,.0005);
      canopy.add(cyl(.011,a,b,6),C.black,M.rubber);
      canopy.add(cyl(.0055,rail(u),cloth,6),C.metal,M.metal);
    }
    canopy.add(cyl(.011,rail(.940),rail(1.012),6),C.grey,M.metal);
    canopy.add(cyl(.006,[0,SH,zH-.175],point(sx*.57,sy*.57,-.014),6),C.dark,M.metal);
  }
  // The central frame moves with the cloth; the actual muzzle/shaft does not.
  canopy.add(box(.121,.040,.024,0,SH+.033,zH+.005,.32),C.black,M.satin);
  canopy.add(box(.090,.028,.026,0,SH+.048,zH+.013,.26),C.black,M.rubber);
  for(const x of[-.039,.039])for(const y of[.030,.055])canopy.add(zcyl(.007,zH+.019,zH+.031,x,SH+y,7),C.grey,M.metal);
  fold(canopy,zH,SZ);fold(inkP,zH,SZ);
  return rebuild(d,{body,ink:new Pieces(),parts:{trigger:part(trig,TRIGGER_PIVOT),canopy:part(canopy,[0,SH,zH],'body'),canopyInk:part(inkP,[0,SH,zH],'ink')},gripL:GRIP_L(0.16),muzzle:[0,SH,zH+.022]});
}

// ------------------------------------------------------------------------------------------ Undercover Brella
function undercover(d) {
  // Undercover uses an asymmetric, protective umbrella profile, layered
  // dark gores and a lacquered walking-umbrella hook. The open skeleton is
  // evaluated from the same panel surface; its rods cannot float after fold.
  const C={wood:'#7a5230',woodD:'#4a2f1a',white:'#e6e6e0',gold:'#c9a24a',cloth:'#2b2d33',rib:'#4a4d55',joint:'#1c211b'};
  const zH=.58,R=.38,depth=.17,n=8,SZ=2.3;
  const body=new Pieces(),canopy=new Pieces(),led=new Pieces();
  const trig=pistolGrip(body,{color:C.wood,triggerColor:C.gold,guard:false,base:false});
  // Leave the actual grip socket and small contact radius alone. The heavy
  // hook is attached below it and curls away; its open throat is real.
  const crook=[[0,-.051,-.010],[0,-.065,-.033],[.011,-.090,-.064],[.024,-.109,-.090],
    [.048,-.101,-.116],[.071,-.082,-.112],[.082,-.066,-.098],[.080,-.055,-.080]];
  body.add(pipeR(crook,u=>.010+.005*Math.sin(u*Math.PI*.88)+.002*u**3,12,6),C.wood,M.satin);
  const crookGeo=body.list[body.list.length-1],crookPos=crookGeo.attributes.position,crookColor=crookGeo.attributes.color;
  const darkWood=new THREE.Color(C.woodD);
  for(let i=0;i<crookPos.count;i++){
    const x=crookPos.getX(i),y=crookPos.getY(i),z=crookPos.getZ(i);
    if(Math.sin(252*z+49*y)+.65*Math.sin(216*x-137*y+68*z)>.25)crookColor.setXYZ(i,darkWood.r,darkWood.g,darkWood.b);
  }
  body.add(cyl(.013,[.071,-.070,-.105],[.080,-.057,-.085],8),C.gold,M.metal);
  body.add(zcyl(.011,-.042,zH+.01,0,SH,10),C.joint,M.satin);
  body.add(box(.035,.032,.111,0,.055,.006,.37),C.woodD,M.satin);
  body.add(zlathe([[.011,.099],[.017,.106],[.018,.121],[.018,.208],[.017,.296],[.015,.318],[.011,.325]],0,SH,0,10),C.white,M.satin);
  body.add(zcyl(.016,.340,.510,0,SH,10),C.white,M.satin);
  for(const [z,l,r] of [[.034,.012,.015],[.098,.016,.0185],[.307,.025,.019],[.504,.018,.0185]]){
    body.add(zcyl(r,z,z+l,0,SH,10),C.gold,M.metal);
  }
  body.add(zlathe([[.011,zH-.043],[.023,zH-.043],[.025,zH-.027],[.021,zH+.015],[.012,zH+.031],[.006,zH+.026]],0,SH,0,12),C.gold,M.metal);
  led.add(sphere(.004,.004,.004,.012,SH+.006,.18,8,6),'#3dff7a',M.led);
  for(let k=0;k<n;k++){
    const a=k*TAU/n,b=(k+1)*TAU/n;
    const map=(u,t)=>{
      const blend=(f)=>f(a)*(1-t)+f(b)*t,leaf=Math.sin(Math.PI*t);
      const x=blend(Math.cos),y=blend(Math.sin);
      const hem=(1-.075*leaf*u**3)*(1-.085*y*y);
      const pitch=.065*y*u**2;
      return [R*x*u*hem,SH+R*y*u*hem,zH-depth*(.39*u+.61*u**2.45)+.038*leaf*Math.sin(Math.PI*u)+pitch];
    };
    // Distinct facets separated by recessed hems, with space under the
    // canopy for the exposed metal rods.
    canopy.add(fabric(map,.016,.89,0,1,5,3,.0026),C.cloth,M.satin);
    const skirt=(u,t)=>{const q=map(u,t);q[2]-=.012*Math.sin(Math.PI*Math.max(0,(u-.89)/.11));return q;};
    canopy.add(fabric(skirt,.89,1,0,1,2,3,.0055),'#1b1c20',M.satin);
    const rib=u=>{const p=map(u,0);p[2]-=.010;return p;};
    canopy.add(pipe([rib(.07),rib(.35),rib(.63),rib(.86),rib(1.015)],.0039,5,4),C.rib,M.metal);
    canopy.add(cyl(.0032,[Math.cos(a)*.02,SH+Math.sin(a)*.02,.328],rib(.56),6),C.rib,M.metal);
    canopy.add(cyl(.0055,rib(.965),rib(1.035),7),C.rib,M.metal);
  }
  fold(canopy, zH, SZ);
  return rebuild(d, {
    body, ink: new Pieces(),
    parts: { trigger: part(trig, TRIGGER_PIVOT), led: part(led, [0.012, SH + 0.006, 0.18], 'lamp', { color: '#0f2a18', emissive: '#3dff7a', intensity: 1.2 }),
      canopy: part(canopy, [0, SH, zH], 'body') },
    gripL: GRIP_L(0.18), muzzle: [0, SH, zH + 0.025],
  });
}

// ------------------------------------------------------------------------------------------ Recycled Brella 24 Mk I
function recycled(d) {
  // Private tessellation prototype: same dimensions/materials/parts and curve control points.
  const box=(...a)=>{a[7]=Math.min(a[7]??12,6);a[8]=Math.min(a[8]??8,4);return fullBox(...a);};
  const sphere=(...a)=>{a[6]=Math.min(a[6]??18,6);a[7]=Math.min(a[7]??12,3);return fullSphere(...a);};
  const zlathe=(...a)=>{a[4]=Math.min(a[4]??20,8);return fullZlathe(...a);};
  const zcyl=(...a)=>{a[5]=Math.min(a[5]??18,6);return fullZcyl(...a);};
  const cyl=(...a)=>{a[3]=Math.min(a[3]??14,4);return fullCyl(...a);};
  const pipe=(...a)=>{a[2]=Math.min(a[2]??20,5);a[3]=Math.min(a[3]??8,3);return fullPipe(...a);};
  const ring=(...a)=>{a[6]=Math.min(a[6]??6,3);a[7]=Math.min(a[7]??22,10);return fullRing(...a);};

  // Wagasa: 24 individual paper gores, dark perimeter and pale registration ring, full
  // bamboo spokes with the smaller conical stretcher cage, and a red mechanical hub.
  const C={red:'#bd4728',black:'#242925',paper:'#bfc6bd',rim:'#42483e',bamboo:'#423d31',silver:'#b8b6a1'};
  const zH=.6,R=.44,depth=.15,n=24,SZ=3;
  const body=new Pieces(),canopy=new Pieces(),inkP=new Pieces(),led=new Pieces();
  const trig=pistolGrip(body,{color:C.red,triggerColor:C.black,guard:false,base:false,mat:M.gloss});
  // Lacquered bent butt, with the dark exposed shaft and bright ferrules seen in the underside render.
  const lacquerToe=[[0,-.043,-.011],[0,-.071,-.022],[0,-.087,-.055],[0,-.078,-.090],[0,-.057,-.112]];
  // The source wagasa grip ends in a visibly flared lacquered toe with a
  // fitted ferrule. The curve, hand socket, shaft and canopy pivots are fixed.
  body.add(pipeR(lacquerToe,t=>.012+.006*smooth(Math.max(0,(t-.62)/.38)),6,4),C.red,M.gloss);
  for(const [y,z,r]of[[-.079,-.053,.013],[-.060,-.108,.0187]])body.add(cyl(r,[0,y-.004,z-.004],[0,y+.004,z+.004],10),C.silver,M.metal);
  body.add(box(.032,.027,.080,0,.056,-.002,.32),C.red,M.gloss);
  body.add(zcyl(.0125,-.046,zH+.010,0,SH,12),C.black,M.satin);
  // The lower red clamp has a bell-foot and a separate dark sleeve.
  body.add(zlathe([[.013,.051],[.022,.051],[.027,.064],[.022,.075],[.019,.137],[.025,.154],[.037,.174],[.039,.199],[.023,.21],[.017,.216]],0,SH,0,18),C.red,M.gloss);
  body.add(zcyl(.022,.049,.058,0,SH,14),C.silver,M.metal);
  body.add(zcyl(.029,.199,.226,0,SH,14),C.black,M.rubber);
  for(const x of [-.027,.027])body.add(box(.016,.048,.039,x,SH,.182,.32),C.black,M.metal);
  // Conical runner/cage seat under the paper and a chunky black/red cylindrical muzzle housing.
  body.add(zlathe([[.013,.278],[.028,.281],[.028,.303],[.022,.315],[.016,.359],[.028,.369],[.033,.392],[.015,.412]],0,SH,0,16),C.red,M.gloss);
  const housing=[
    [.014,zH-.083],[.030,zH-.081],[.042,zH-.065],[.047,zH-.042],[.044,zH-.030],
    [.049,zH-.019],[.049,zH+.006],[.037,zH+.019],[.025,zH+.028],[.016,zH+.026],[.012,zH+.016]
  ];
  body.add(zlathe(housing,0,SH,0,20),C.red,M.gloss);
  for(const z of[zH-.058,zH-.015])body.add(ring(.047,.0055,0,SH,z,'z',5,20),C.black,M.rubber);
  for(const x of[-.033,.033]){
    body.add(box(.022,.061,.062,x,SH-.005,zH-.016,.33),C.black,M.satin);
    body.add(box(.019,.030,.032,x*1.22,SH-.021,zH-.045,.26),C.silver,M.metal);
  }
  body.add(box(.062,.021,.065,0,SH+.044,zH-.018,.48),C.black,M.rubber);
  // The old ring was entirely inside the enlarged metal housing at
  // zH+.014. Put the visible catch on the tip face; the named lamp
  // pivot/animation and the actual firing socket do not move.
  led.add(ring(.032,.0055,0,SH,zH+.031,'z',5,20),'#27e0a0',M.led);
  body.add(zcyl(.015,zH+.010,zH+.019,0,SH,14),'#091411',M.rubber);
  // Reinforced square collar in the cloth, kept on the disappearing canopy channel.
  canopy.add(box(.122,.122,.016,0,SH,zH-.011,.30),C.rim,M.rubber);
  for(let k=0;k<n;k++){
    const a=k*TAU/n,b=(k+1)*TAU/n;
    // Paper is tensioned over a low two-slope crown with an obvious turned
    // outer hem. The original maximum radius and apex are retained.
    const map=(u,t)=>{
      const leaf=Math.sin(Math.PI*t),r=R*u*(1-.013*leaf*u**5),roof=.40*u+.48*u**1.38+.12*u**6;
      return[r*((1-t)*Math.cos(a)+t*Math.cos(b)),SH+r*((1-t)*Math.sin(a)+t*Math.sin(b)),zH-depth*roof+.008*leaf*Math.sin(Math.PI*u)];
    };
    inkP.add(fabric(map,.10,.865,0,1,3,2),'#9b8bc6',M.satin);
    canopy.add(fabric(map,.865,.898,0,1,1,2),C.paper,M.satin);
    canopy.add(fabric(map,.898,1,0,1,2,2),C.rim,M.satin);
    const rib=u=>{const p=map(u,0);p[2]-=.012;return p;};
    canopy.add(pipe([rib(.03),rib(.31),rib(.64),rib(1.018)],.0043,4,3),C.bamboo,M.satin);
    const u=k%2===0?.56:.67;
    canopy.add(cyl(.0038,[Math.cos(a)*.025,SH+Math.sin(a)*.025,.355],rib(u),5),C.bamboo,M.satin);
    const end=rib(1.014);canopy.add(cyl(.0055,rib(.970),end,4),C.black,M.rubber);
  }
  fold(canopy,zH,SZ);fold(inkP,zH,SZ);
  const result = rebuild(d,{body,ink:inkP,parts:{trigger:part(trig,TRIGGER_PIVOT),led:part(led,[0,SH,zH+.014],'lamp',{color:'#0a2a20',emissive:'#27e0a0',intensity:1.3}),canopy:part(canopy,[0,SH,zH],'body')},gripL:GRIP_L(0.17),muzzle:[0,SH,zH+.022]});
  // Only this ink geometry is the moving paper; retain its explicit launch ownership.
  result.detachedCanopyInk = { geo: result.ink, pivot: result.parts.canopy.pivot.clone() };
  return result;
}

// An open shield is still being actively held after a single-shot firingPose expires.
// Preserve the native firing/recoil pose; only the sustained guard is authored here.
// The existing shield centre/direction are read, never resized or written. The render
// surface is centred on that plane; capsule-vs-cloth outline differences remain gameplay policy.
const guardStates = new WeakMap(), guardInv = new THREE.Matrix4(), guardCentre = V(), guardDir = V(), guardOffset = V();
const guardEuler = new THREE.Euler(0,0,0,'YXZ'), guardQ = new THREE.Quaternion();
const GUARD_PLANE = { 's3-shelter-normal': .5, 's3-shelter-wide': .74, 's3-shelter-focus': .525 };
function guardPose(ch, dt, s, C) {
  const plane = GUARD_PLANE[ch.weapon?.def?.modelId ?? ch.weaponModel]; if (plane === undefined) return;
  const r = ch._runner?.(s), canopy = r?.a?.remote ? ch.s3BrellaPresentation?.canopy : r?.catalogState?.canopy;
  let m = guardStates.get(ch);
  const active = !!canopy?.open && !canopy.launched;
  if (!m && !active) return;
  if (!m || m.weapon !== ch.weapon) { m = { weapon:ch.weapon, w:0, p:[0,0,0], r:[0,0,0] }; guardStates.set(ch,m); }
  if (!ch.kidForm || ch.dance || !specialAllowsMainWeapon(r?.a) || s.subAim || (ch.wSub || 0) > .01 || s.firing) { m.w = 0; return; }
  m.w = damp(m.w, active ? 1 : 0, active ? 22 : 14, Math.min(.1,Math.max(0,dt||0)));
  if (m.w < .001) { m.w = 0; return; }
  if (active) {
    ch.kid.updateWorldMatrix(true,false); guardInv.copy(ch.kid.matrixWorld).invert();
    guardCentre.copy(canopy.pos).applyMatrix4(guardInv); guardDir.copy(canopy.dir).transformDirection(guardInv);
    guardEuler.set(-Math.atan2(guardDir.y,Math.hypot(guardDir.x,guardDir.z)),Math.atan2(guardDir.x,guardDir.z),0,'YXZ');
    guardQ.setFromEuler(guardEuler); guardOffset.set(0,SH,plane).applyQuaternion(guardQ); guardCentre.sub(guardOffset);
    m.p[0]=guardCentre.x;m.p[1]=guardCentre.y;m.p[2]=guardCentre.z;
    m.r[0]=guardEuler.x;m.r[1]=guardEuler.y;m.r[2]=0;
  }
  const P=ch.P,k=m.w;
  for(let i=0;i<3;i++){P[C.ANC+i]+=(m.p[i]-P[C.ANC+i])*k;P[C.ANCR+i]+=(m.r[i]-P[C.ANCR+i])*k;}
  shareBrellaHold(ch,P,C,k);
  P[C.AFOLT]*=1-k;P[C.AFOLR]*=1-k;P[C.IKR]=Math.max(P[C.IKR],k);P[C.IKL]=Math.max(P[C.IKL],k);P[C.LTW]*=1-k;
  // During a strafe, the native carry turns toward travel after firing expires.
  // Turn the upper body toward the shield while the native feet keep walking.
  const yaw=Math.max(-Math.PI/2,Math.min(Math.PI/2,m.r[1])),two=k*(1-ch.wTwo);
  P[C.HIPS+1]+=.25*yaw*k;P[C.SPINE+1]+=.25*yaw*k;P[C.CHEST+1]+=.5*yaw*k;
  P[C.CLAVL+1]-=.28*two;P[C.CLAVR+1]+=.1*two;P[C.CLAVL+2]+=.04*two;
  ch.wTwo=Math.max(ch.wTwo,k);
}
// Brella hold (carry, aim, shot kick), then the sustained guard over it. Seconds between shots per model.
function holdPose(repeat) {
  return (ch, dt, s, C) => {
    const r = ch._runner?.(s), canopy = r?.a?.remote ? ch.s3BrellaPresentation?.canopy : r?.catalogState?.canopy;
    poseBrellaHold(ch, dt, C, { repeat, allowed: !r?.a || specialAllowsMainWeapon(r.a), open: !!canopy?.open && !canopy.launched });
    guardPose(ch, dt, s, C);
  };
}
const gameplayMuzzle = createBrellaGameplayMuzzle(THREE);

export const MODELS = {
  's3-shelter-normal': { sourceModel: 'Wmn_Shelter_Normal', build: splat, pose: holdPose(29 / 60), gameplayMuzzle, animate: makeAnimate({ sz: 2.15, openRate: 16, foldRate: 9 }) },
  's3-shelter-wide': { sourceModel: 'Wmn_Shelter_Wide', build: tenta, pose: holdPose(51 / 60), gameplayMuzzle, animate: makeAnimate({ sz: 2.9, openRate: 10, foldRate: 7 }) },
  's3-shelter-compact': { sourceModel: 'Wmn_Shelter_Compact', build: undercover, pose: holdPose(26 / 60), gameplayMuzzle, animate: makeAnimate({ sz: 2.3, openRate: 16, foldRate: 9 }) },
  's3-shelter-focus': { sourceModel: 'Wmn_Shelter_Focus', build: recycled, pose: holdPose(34 / 60), gameplayMuzzle, animate: makeAnimate({ sz: 3.0, openRate: 16, foldRate: 9, bodyInk: true }) },
};
