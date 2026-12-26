// Brush family models and motion (Splatoon 3 Ver.11.3.0). The catalogue gives
// brushes the Roller visual family (modelKind roller); these models replace the
// drum with a real brush: handle, ferrule, natural bristles and an ink-soaked
// tip (team ink). Weapon space: handle along +Z from the right hand, the head's
// broad face lies in the X–Z plane (seen from +Y in the official renders), its
// width along X. Head widths come from BodyParam.PaintParam.WidthHalfMax in the
// 11.3.0 parameter tables on the same scale as the rollers (Splat Roller 2.8 →
// 1.2 m); everything else is read off each render relative to that width.
//
// Motion: a tap flings ink with a fast horizontal sweep across the front,
// alternating direction every swing (Wii U source bank Attack_Brush00 /
// Attack_Brush01 are the two alternating 30-frame sweeps; Inkipedia
// "S3 Painbrush demonstration.mp4" shows the head swung out to each side at hip
// height and the first Painbrush swing raised over the right shoulder);
// holding runs with the head dragged on the floor in front. The family trigger
// replaces the Roller flick that the shared `roller` visual family would play.
import { THREE, Pieces, M, V, box, sphere, zlathe, ylathe, zcyl, ycyl, ring, pipe, sweep, lathe, topSlab, slab,
  smoothOutline, part, rebuild, gripSpec, clamp, damp, smooth } from './kit.mjs';
import { G } from '../../../../src/core/ctx.js';
import { Hit } from '../../../../src/game/physics.js';

const TAU = Math.PI * 2;
// Head width from the paint half width on the 11.3.0 tables, scaled 1.2/2.8 m per unit so the
// hand-held grips stay ~0.11 m per hand (kit scale rule); see brushes.md.
const drumWidth = halfMax => +(halfMax * 1.2 / 2.8).toFixed(3);
// Both hands at the very end of the handle: the left fist on the butt, the right fist
// right above it (official brush movie EyKDWN7kgYb at rest; owner review 2026-10-17).
const GRIP_R = butt => gripSpec([0, 0, butt + 0.11], [0, 0, 1], [-0.3, 1, 0]);
const GRIP_L = butt => gripSpec([0, 0, butt + 0.035], [0, 0, 1], [0.5, 1, 0]);

// Colour the existing bristle vertices along the grain, without changing the
// head contact hull, triangle count, or the material used by either team.
function bristleStrands(pieces, colors, coordinate) {
  const g = pieces.list.at(-1), pos = g.attributes.position, ink = g.attributes.color;
  const dye = colors.map(hex => new THREE.Color(hex));
  for (let i = 0; i < pos.count; i++) {
    const t = coordinate(pos.getX(i), pos.getY(i), pos.getZ(i));
    const a = Math.floor(t), row = dye[((a % dye.length) + dye.length) % dye.length];
    ink.setXYZ(i,row.r,row.g,row.b);
  }
}
// Pot belly rather than a spheroid: the flaring bristle roots, full shoulder,
// and faceted offset ink cap are three distinct silhouettes in the Nintendo
// side view. Keep the near/far animation owner and existing contact solver.
function roundHead(body, ink, z0, z1, rx, ry, bristle, inkFrom, wave = 0.025) {
  const n=22, prof=[];
  const radii=[[0,.12],[.09,.25],[.18,.44],[.29,.65],[.42,.83],[.56,.965],
    [.64,1.014],[.73,1.020],[.83,.94],[.91,.76],[.969,.51],[.992,.19],[1,0]];
  for(let i=0,j=0;i<=n;i++){
    const u=i/n;
    while(j<radii.length-2&&u>radii[j+1][0])j++;
    const a=radii[j], b=radii[j+1], f=(u-a[0])/(b[0]-a[0]);
    prof.push([a[1]+(b[1]-a[1])*f,z0+(z1-z0)*u]);
  }
  const bodyForm=(v,cap=false)=>{
    const a=Math.atan2(v.z,v.x), u=clamp((v.y-z0)/(z1-z0));
    const r=1+(cap?.045:.033)*Math.cos(a*3)+.028*Math.sin(a*5);
    v.x=v.x*rx*r+.045*rx*u*u*Math.cos(a*2);
    v.z=v.z*ry*r*(1-.09*u)+.15*ry*u*u;
  };
  body.add(lathe(prof,24,v=>bodyForm(v)).rotateX(Math.PI/2),bristle,M.satin);
  bristleStrands(body,[bristle,'#965028',bristle,'#d08b49','#a8572a'],(x,y)=>
    (Math.atan2(y/ry,x/rx)/TAU+.5)*26);
  // The dye is not a centered hemisphere. One corner pulls farther down the
  // bristles; small bevel planes keep the solid cap distinct from dry hair.
  const capProfile=prof.filter(([,z])=>z>=inkFrom-.024).map(([r,z])=>[r*1.033,z]);
  const capStart=capProfile[0][1], band=.105;
  const cap=lathe(capProfile,18,v=>{
    const a=Math.atan2(v.z,v.x);
    // Carry the asymmetric boundary into the next rings with monotonic Z.
    // Moving only the first ring could fold it behind its neighbour.
    const stroke=wave*(.73*Math.cos(a+.42)+.24*Math.sin(a*2)+.33*Math.sin(a*3+.6));
    const t=clamp((v.y-capStart)/band);
    v.y+=stroke*(1-t)**2;
    bodyForm(v,true);
  });
  ink.add(cap.rotateX(Math.PI/2));
}

// ------------------------------------------------------------------------------------------ Inkbrush
function inkbrush(d) {
  // Wmn_Brush_Mini: black rubber grip, curved blue open bracket, white ink
  // bottle with a blue "Inkbrush" label band and a clip, black collar, silver
  // cone ferrule, round natural-bristle head with an ink-soaked bulbous tip.
  const C = { blue: '#2b49b4', black: '#1d1d22', white: '#e9edf2', label: '#2d3fbf', steel: '#b2b7bf', bristle: '#b9692c', grey: '#8b8e94' };
  const W = drumWidth(0.6);                        // 0.257 m head width
  const body = new Pieces(), ink = new Pieces();
  body.add(zlathe([[0, -0.07], [0.012, -0.07], [0.018, -0.06], [0.018, 0.045], [0.014, 0.052], [0, 0.052]], 0, 0, 0, 14), C.black, M.rubber);
  for (let k = 0; k < 6; k++) body.add(ring(0.0182, 0.0014, 0, 0, -0.05 + k * 0.018,  'z', 3, 10), C.grey, M.rubber);
  // curved open bracket (two thin rails joined by bridges)
  const rail = sx => [[sx*.012,0,.04],[sx*.016+.008,.008,.098],
    [sx*.019+.037,.020,.158],[sx*.015+.037,.013,.196],[sx*.012+.016,0,.225]];
  for (const sx of [-1, 1]) body.add(pipe(rail(sx), 0.009, 14, 5), C.blue, M.satin);
  for (const z of [0.07, 0.12, 0.17]) body.add(box(0.039, 0.018, 0.013, 0.012+(z-.04)*.16, .005+(z-.04)*.065, z, 0.4, 6, 4), C.blue, M.satin);
  // Faceted pressed-metal cartridge: cream paper above a blue wrap, folded
  // shoulder, rolled edge seams and the small external retaining catch.
  body.add(zlathe([[0,.202],[.027,.202],[.036,.214],[.038,.239],[.038,.316],
    [.035,.328],[.025,.345],[.023,.354],[0,.354]], .012,0,0,14), '#9ca3ad',M.metal);
  body.add(zlathe([[.0384,.233],[.0384,.270]],.012,0,0,14),C.label,M.gloss);
  body.add(zlathe([[.039,.27],[.039,.305],[.037,.312]],.012,0,0,14),'#eae1ca',M.print);
  for(const z of [.209,.226,.325]) body.add(ring(.035,.002,.012,0,z,'z',3,10),C.grey,M.metal);
  for(const side of [-1,1]) {
    body.add(box(.041,.010,.015,.012,side*.037,.288,.18,6,4),'#423492',M.print);
    body.add(box(.029,.006,.004,.012,side*.041,.299,.18,6,4),'#77629b',M.print);
  }
  body.add(box(.035,.022,.044,.037,.030,.224,.30,6,4),C.black,M.satin);
  // The long dark ferrule tapers into the bristles; only its two rims shine.
  body.add(zlathe([[0,.338],[.023,.338],[.025,.354],[.027,.368],[.027,.385],
    [.024,.420],[.018,.449],[0,.450]],.012,0,0,16),'#32343a',M.metal);
  body.add(ring(.026,.0028,.012,0,.375,'z',3,12),C.steel,M.metal);
  body.add(ring(.018,.0023,.012,0,.446,'z',3,12),C.steel,M.metal);
  const head = new Pieces(), headInk = new Pieces();
  roundHead(head, headInk, 0.44, 0.86, W * 0.54, W * 0.48, C.bristle, 0.69, 0.036);
  head.transform(g => g.translate(0.012, 0, 0)); headInk.transform(g => g.translate(0.012, 0, 0));
  return finishBrush(d, { body, ink, head, headInk, pivot: [0.012, 0, 0.45], muzzle: [0.012, 0, 0.74], butt: -0.07 });
}

// ------------------------------------------------------------------------------------------ Octobrush
function octobrush(d) {
  // Wmn_Brush_Normal: carved wooden handle with a brass butt cap, an octopus
  // carving holding an ink glass ball in a ring, a thin ink tube to a flared
  // wooden ferrule bound with two black bands, a flat wide bristle head with an
  // ink-soaked tip.
  const C = { wood: '#7a3018', woodDark: '#4e1c0e', brass: '#c9a24a', band: '#18161a', bristle: '#e9e1c9' };
  const W = drumWidth(0.9);                        // 0.386 m head width
  const body = new Pieces(), ink = new Pieces();
  body.add(zlathe([[0, -0.1], [0.014, -0.1], [0.016, -0.08], [0, -0.08]], 0, 0, 0, 14), C.brass, M.metal);
  body.add(zlathe([[0, -0.082], [0.016, -0.082], [0.019, 0.0], [0.02, 0.12], [0.024, 0.2], [0, 0.2]], 0, 0, 0, 14), C.wood, M.gloss);
  // Real carved octopus silhouette: elongated knotted arms converge into a
  // raised shell around the central ink reservoir instead of isolated beads.
  for (const hand of [-1,1]) {
    body.add(pipe([[hand*.013,.004,.114],[hand*.024,.013,.159],[hand*.031,.026,.190],
      [hand*.026,.031,.226],[hand*.014,.027,.239],[hand*.008,.024,.219]],.0105,13,6), C.wood, M.gloss);
    body.add(pipe([[hand*.016,-.007,.148],[hand*.038,-.005,.187],[hand*.047,.005,.227],
      [hand*.041,.011,.258],[hand*.028,.016,.271]],.009,11,5),C.woodDark,M.satin);
    for(let k=0;k<3;k++) body.add(sphere(.006,.003,.006,hand*(.011+k*.008),.035,.198+k*.011,6,4),'#a2542f',M.gloss);
  }
  body.add(sphere(.051,.032,.059,0,0,.298,14,9), C.wood,M.gloss);
  for(const y of [-.028,.028]) {
    body.add(ring(.031,.006,0,y,.305,'y',4,14),'#b97541',M.gloss);
    ink.add(sphere(.027,.010,.031,0,y,.305,12,6));
  }
  body.add(zlathe([[0,.349],[.026,.349],[.022,.401],[0,.401]],0,0,0,12),C.wood,M.gloss);
  ink.add(pipe([[.009,.025,.332],[.019,.026,.385],[.039,.028,.444]],.0032,10,5));
  // Join a wide tapered wooden clamping block to the octopus through the
  // two exposed prongs. The triangle between them is open across the width.
  const heel=[[-.095,.497],[.104,.497],[.178,.540],[.195,.662],
    [.183,.688],[-.183,.688],[-.195,.662],[-.170,.541]];
  body.add(topSlab(heel,.075,0,.008),C.wood,M.gloss);
  for(const sign of [-1,1]){
    const rail=[[sign*.024,.382],[sign*.047,.383],[sign*.087,.443],[sign*.177,.52],
      [sign*.171,.555],[sign*.134,.540],[sign*.053,.445],[sign*.021,.403]];
    body.add(topSlab(rail,.061,0,.008),sign>0?C.wood:C.woodDark,M.gloss);
    body.add(topSlab([[sign*.150,.526],[sign*.186,.530],[sign*.193,.649],[sign*.177,.656]],.087,0,.004),C.band,M.satin);
  }
  for(const z of [.575,.628]){
    const w=z<.6?.175:.191;
    body.add(topSlab([[-w,z-.010],[w,z-.010],[w+.006,z+.010],[-w-.006,z+.010]],.089,0,.004),C.band,M.rubber);
    body.add(pipe([[-w,.046,z],[0,.049,z],[w,.046,z]],.0035,8,4),'#464047',M.satin);
  }
  const head=new Pieces(), headInk=new Pieces(), half=W/2;
  // Broad square paintbrush: mostly straight blunt working edge, shear
  // and small cut corners instead of the previous rounded ink dome.
  const bristles=[[-.169,.672],[.169,.681],[.187,.746],[half,.831],
    [half-.005,.888],[-half+.004,.887],[-half,.829],[-.185,.745]];
  head.add(topSlab(bristles,.082,0,.010),C.bristle,M.satin);
  bristleStrands(head,[C.bristle,'#bfb197','#efe7d7',C.bristle],
    (x,_y,z)=>((x/(.169+(z-.68)*.135))+.99)*15);
  // Parallel, slightly fanning bristle grooves follow the flat sections.
  for(let k=0;k<19;k++){
    const u=(k-9)/9;
    head.add(topSlab([[u*.156-.001,.690],[u*.156+.001,.690],
      [u*.179+.002,.896],[u*.179-.002,.896]],.003,.041,.0008),'#d6ccb0',M.satin);
  }
  const edge=[];
  for(let i=0;i<=16;i++){
    const x=-half+.008+(2*half-.016)*i/16;
    edge.push([x,.878+.014*Math.cos(i*.62)+.005*Math.sin(1.4*i)]);
  }
  headInk.add(topSlab([...edge,[half+.003,.912],[half+.004,.960],[half-.003,.984],
    [half-.016,1.001],[half-.033,1.014],[half-.052,1.022],[-half+.046,1.026],
    [-half+.029,1.022],[-half+.013,1.013],[-half+.003,.999],[-half-.002,.978]],.083,.001,.010));
  return finishBrush(d, { body, ink, head, headInk, pivot: [0, 0, 0.69], muzzle: [0, 0, 0.92], butt: -0.1 });
}

// ------------------------------------------------------------------------------------------ Painbrush
function painbrush(d) {
  // Wmn_Brush_Heavy: tapered wooden grip with a blue ring, an S-shaped steel
  // crank, a round polished body with a big knurled screw cap on its +Y face, a
  // neck into a logo plate, and a flat fan of white radial bristles inside a
  // thick ink rim with a notch at the top.
  const C = { steel: '#c9ccd2', dark: '#7d8088', wood: '#7b2f1d', blue: '#2f4fd0', bristle: '#efebe2', gold: '#c7a042' };
  const W = drumWidth(1.3);                        // 0.557 m fan width
  const body = new Pieces(), ink = new Pieces();
  body.add(zlathe([[0, -0.1], [0.012, -0.1], [0.018, -0.08], [0.023, 0.1], [0.018, 0.13], [0, 0.13]], 0, 0, 0, 14), C.wood, M.gloss);
  body.add(zcyl(0.017, 0.125, 0.14, 0, 0, 12), C.blue, M.gloss);
  body.add(sweep([V(0, 0, 0.13), V(0, 0, 0.17), V(-0.05, 0, 0.2), V(-0.075, 0, 0.24), V(-0.075, 0, 0.31)].map(p => p), { seg: 18, radial: 10, capSteps: 2, radius: () => 0.013, flat: 1.4, outward: (_P, o) => o.set(0, 1, 0) }).geo, C.steel, M.gloss);
  // The real casting narrows and bends into the mounting head instead of
  // continuing straight as a turned tube. Sweep a flattened scallop section.
  body.add(sweep([V(-.060,0,.268),V(-.066,0,.309),V(-.062,0,.350),V(-.043,0,.407),
    V(-.010,0,.457),V(.011,0,.505),V(.010,0,.560),V(-.004,0,.605)],{
    seg:22,radial:16,capSteps:3,flat:.72,
    radius:t=>.040+.071*Math.exp(-(((t-.27)/.245)**2)),
    outward:(_P,o)=>o.set(0,1,0)
  }).geo,C.steel,M.gloss);
  // The large canister closure is bolted into the outward side of the
  // curved body, not laid on the upper seam. Keep its radial teeth and
  // backing disk coaxial so the brim is visibly seated along this face.
  const cap=new Pieces(),capAngle=Math.PI/2+0.24;
  cap.add(ylathe([[0,0],[.065,0],[.078,.010],[.080,.033],[.073,.045],[.066,.049],[0,.049]],0,0,0,24),C.steel,M.gloss);
  for(let k=0;k<24;k++){
    const a=k/24*TAU;
    cap.add(box(.0045,.022,.0045,Math.cos(a)*.080,.027,Math.sin(a)*.080,.36,6,4),C.dark,M.metal);
  }
  for(const y of [.011,.044])cap.add(ring(.074,.0035,0,y,0,'y',4,24),C.dark,M.metal);
  cap.transform(g=>g.rotateZ(capAngle).translate(-0.122,-.004,.366));
  body.list.push(...cap.list);
  body.add(ylathe([[0,0],[.040,0],[.030,-.021],[0,-.026]],-.056,-.067,.37,16),C.steel,M.metal);
  body.add(zlathe([[0,.500],[.057,.500],[.052,.564],[.046,.612],[0,.624]],-.035,0,0,18),C.steel,M.gloss);
  body.add(ring(.052,.004,-.035,0,.549,'z',5,20),C.dark,M.metal);
  const press=smoothOutline([[-.068,.582],[.029,.589],[.056,.639],[.050,.700],[.019,.749],[-.066,.754],[-.114,.714],[-.128,.648]],24);
  body.add(topSlab(press,.060,0,.012),C.steel,M.gloss);
  body.add(topSlab(press.map(([x,z])=>[-.035+(x+.035)*.83,.665+(z-.665)*.80]),.007,.027,.003),'#62636a',M.satin);
  body.add(ycyl(.012,.028,.037,-.047,.626,12),C.steel,M.metal);
  body.add(box(.064,.002,.012,-.035,.034,.693,.23,8,5),'#9f9d92',M.print);
  const head=new Pieces(), headInk=new Pieces(), cx=-.035, cz=.700, R=W/2;
  const lo=-1.48, hi=1.46;
  function arc(a, rim) {
    const narrow=1-.018*Math.cos(a*1.5)+.010*Math.sin(a*.9);
    // The two shoulders differ, with a defined triangular cut in the crown.
    const notch=Math.max(0,1-Math.abs(a-.155)/.105)*(rim?.065:.045);
    return R*narrow*(rim?1.01:.843)-notch;
  }
  function at(a,r){return [cx+Math.sin(a)*r,cz+Math.cos(a)*r*.92];}
  function fan(rim){
    const out=[], n=42;
    for(let i=0;i<=n;i++){const a=lo+(hi-lo)*i/n;out.push(at(a,arc(a,rim)));}
    for(let i=n;i>=0;i--){const a=lo+(hi-lo)*i/n;
      out.push(at(a,rim?arc(a,false)-.010-.004*Math.sin(7*a):.057));}
    return out;
  }
  head.add(topSlab(fan(false),.044,0,.007),C.bristle,M.satin);
  bristleStrands(head,[C.bristle,'#bebcb4','#f8f5e9',C.bristle],(x,_y,z)=>
    (Math.atan2(x-cx,z-cz)+Math.PI)*10);
  for(let k=0;k<=20;k++){
    const a=lo+(hi-lo)*k/20,r=arc(a,false);
    head.add(pipe([V(...[at(a,.067)[0],.021,at(a,.067)[1]]),
      V(...[at(a,r*.91)[0],.023,at(a,r*.91)[1]])],.0028,3,4),'#d8d3c8',M.satin);
  }
  headInk.add(topSlab(fan(true),.064,0,.011));
  return finishBrush(d, { body, ink, head, headInk, pivot: [cx, 0, 0.72], muzzle: [cx, 0, 0.92], butt: -0.1 });
}

function finishBrush(d, { body, ink, head, headInk, pivot, muzzle, butt }) {
  rebuild(d, {
    body, ink, gripR: GRIP_R(butt), gripL: GRIP_L(butt), muzzle, drop: ['drum'],
    // the head flexes about the ferrule as it sweeps or drags (own channels)
    parts: { head: part(head, pivot), headInk: part(headInk, pivot, 'ink') },
  });
  d.fold = null;            // a brush has no Roller middle hinge
  return d;
}

// ------------------------------------------------------------------------------------------ motion
// Per weapon: sweep (s), first-swing windup pose, head length (grip → tip, m),
// support hand reach. Sweep times follow the swing cadence (Ver.11.0/11.1
// community tables: 7 / 11 / 14 F between swings) inside the 30-frame source
// clips' ~8-frame crossing; the hold / return times are INKWAVE calibration.
const BRUSH = {
  's3-brush-mini': { sweep: 6 / 60, tip: 0.84, thick: 0.08 },
  's3-brush-normal': { sweep: 9 / 60, tip: 1.02, thick: 0.05 },
  's3-brush-heavy': { sweep: 12 / 60, tip: 0.95, thick: 0.035 },
};
const HOLD_END = 0.16, RETURN = 0.22, SIDE = 1.15;
const CARRY = { p: [-0.28, 0.84, 0.1], r: [-0.75, -1.85, 0.55] };
// Carry elbows: both bent and hanging down, the left forearm crossing the chest.
const CARRY_POLE_R = [-0.3, -1, -0.35], CARRY_POLE_L = [0.35, -1, -0.1];
const state = new WeakMap();
const mix = (a, b, t) => a + (b - a) * t;
function brushState(ch) {
  let m = state.get(ch);
  if (!m) state.set(ch, m = { count: -1, age: 99, windup: 0, dir: 1, from: -1, side: -1, w: 0, since: 99, bend: 0, vel: 0, corr: 0 });
  return m;
}
function startSwing(m, windup) {
  // alternate: a swing starts on the side the previous one ended on
  m.dir = m.since < 0.7 ? -m.dir : 1;      // 1: right → left, -1: left → right
  m.age = 0; m.windup = Math.max(0, windup); m.since = 0;
}
/** Read-only view for regressions. */
export function brushMotionSnapshot(ch) {
  const m = state.get(ch);
  return m ? { corr: m.corr, dir: m.dir, age: m.age, windup: m.windup, weight: m.w, bend: m.bend } : null;
}

export function FAMILY_TRIGGER(ch, name) {
  if (name !== 'shoot') return false;
  // The shared roller kind would start the Roller flick: a brush sweeps instead.
  const r = ch._runner?.(), m = brushState(ch);
  if (!r?.catalogState || r.a?.remote) { if (m.age > 0.05) startSwing(m, 0); }
  return true;
}

const _anc = new Float64Array(3), _rot = new Float64Array(3);
export function FAMILY_POSE(ch, dt, s, C) {
  const cfg = BRUSH[ch.weapon?.def?.modelId] || BRUSH[ch.weaponModel];
  if (!cfg) return;
  const m = brushState(ch), r = ch._runner?.(s), cs = r?.catalogState;
  dt = Math.min(0.1, Math.max(0, dt || 0));
  if (cs && !r.a?.remote) {
    if (m.count < 0) m.count = cs.swingCount;
    if (cs.swingCount > m.count) { m.count = cs.swingCount; startSwing(m, cs.pending ? cs.pending.remaining : 0); }
    else if (cs.swingCount < m.count) m.count = cs.swingCount;
  }
  m.age += dt; m.since += dt;
  // The solved weapon pose trims drag pitch against the standing surface.
  const w0 = ch.weapon, own = ch._owner?.();
  if ((ch.wRoll || 0) > 0.3 && ch.grounded && w0?.off && own?.pos) {
    const sc = w0.def.modelScale || 1;
    // Several gameplay ticks can run between draws. Read the last solved
    // weapon pose, rather than feeding the last drawn pose into every tick.
    w0.off.updateWorldMatrix(true, false);
    // Native visibility changes later in _animWeapon. Read its current decision
    // now, including the selected far geometry, instead of last frame's w.near.
    const near = ch._weaponPresentationNear(w0);
    let n = own.groundN, floor = own.pos;
    const contact = ch.wRoll > 0.99 && m.w < 0.001 && n?.y > 0.7
      && headContactPoint(w0, near, own.pos, n, _tip);
    if (contact && G.physics?.raycast) {
      // At a ramp edge the surface under the head can differ from the feet.
      // One local, reused probe avoids extending the old plane through it.
      _probe.set(_tip.x, Math.max(own.pos.y, _tip.y) + 0.15, _tip.z);
      const h = G.physics.raycast(_probe, _down, cfg.tip * sc + 0.3, _floorHit);
      if (h.hit && h.normal.y > 0.7) {
        // Parallel planes differ by a constant for every vertex. The support
        // point is unchanged, even if the queried floor has moved vertically.
        const sameNormal = n.x === h.normal.x && n.y === h.normal.y && n.z === h.normal.z;
        n = h.normal; floor = h.point;
        if (!sameNormal) headContactPoint(w0, near, floor, n, _tip);
      }
    }
    if (!contact) _tip.set(w0.def.muzzle.x, -cfg.thick * sc, cfg.tip * sc).applyMatrix4(w0.off.matrixWorld);
    const floorY = floor.y - (n?.y > 0.7
      ? (n.x * (_tip.x - floor.x) + n.z * (_tip.z - floor.z)) / n.y : 0);
    const err = _tip.y - (floorY + 0.015);
    if (Math.abs(err) < 1) {
      if (contact) {
        // Fully lowered ANCR has no roll: its pitch axis is weapon-space X.
        // Solve n.(off * Rx(delta) * contact - floor) = 0.015 * n.y.
        // Project into weapon space: this also preserves parent squash/scale.
        // A cfg.tip proxy omits the animated head bend and cannot solve this.
        const e = w0.off.matrixWorld.elements;
        _local.copy(_tip).applyMatrix4(_inverse.copy(w0.off.matrixWorld).invert());
        const nx = n.x * e[0] + n.y * e[1] + n.z * e[2];
        const ny = n.x * e[4] + n.y * e[5] + n.z * e[6];
        const nz = n.x * e[8] + n.y * e[9] + n.z * e[10];
        const offset = n.x * (e[12] - floor.x) + n.y * (e[13] - floor.y) + n.z * (e[14] - floor.z);
        const b = ny * _local.y + nz * _local.z, c = nz * _local.y - ny * _local.z;
        const target = 0.015 * n.y - offset - nx * _local.x, radius = Math.hypot(b, c);
        if (c < -1e-6 && Math.abs(target) <= radius) {
          const phase = Math.atan2(c, b), angle = Math.acos(target / radius);
          const near = Math.atan2(Math.sin(phase + angle), Math.cos(phase + angle));
          const far = Math.atan2(Math.sin(phase - angle), Math.cos(phase - angle));
          m.corr = clamp(m.corr + (Math.abs(near) < Math.abs(far) ? near : far), -0.7, 0.5);
        }
      } else m.corr = clamp(m.corr + err / cfg.tip * Math.min(1, dt * 12), -0.7, 0.5);
    }
  } else m.corr = damp(m.corr, 0, 1.5, dt);
  if (!(ch.kidForm && !ch.dance && (ch.wSub || 0) <= 0.01)) { m.w = 0; return; }
  const P = ch.P, roll = clamp(ch.wRoll || 0);
  // carry: both hands together at the bottom of the handle in front of the right
  // shoulder, elbows bent down, the head up, out to the right and a little back
  // (official brush movie EyKDWN7kgYb at rest, overlaid; owner review 2026-10-17)
  const L = cfg.tip * (ch.weapon?.def?.modelScale || 1);
  // drag: both hands low in front, the ink tip on the floor
  const hr = 0.66, pitchR = Math.asin(clamp((hr - 0.26) / L, 0, 0.98));
  _anc[0] = mix(CARRY.p[0], -0.06, roll); _anc[1] = mix(CARRY.p[1], hr, roll); _anc[2] = mix(CARRY.p[2], 0.3, roll);
  _rot[0] = mix(CARRY.r[0], pitchR + m.corr, roll); _rot[1] = mix(CARRY.r[1], 0.02, roll); _rot[2] = mix(CARRY.r[2], 0, roll);
  // swing: windup (first heavy swing) → sweep across → hold at the far side → return
  const t = m.age - m.windup, sw = cfg.sweep;
  let k = 0, phi = 0, up = 0;
  if (m.age < m.windup) {                  // raise over the right shoulder
    const u = smooth(m.age / Math.max(1e-3, m.windup));
    k = u; phi = -m.dir * SIDE * 1.1; up = u;
  } else if (t < sw + HOLD_END + RETURN) {
    const u = clamp(t / sw), e = u * u * (3 - 2 * u);
    phi = mix(-m.dir * SIDE, m.dir * SIDE, e);
    k = t < sw + HOLD_END ? 1 : 1 - smooth((t - sw - HOLD_END) / RETURN);
    m.vel = t < sw ? m.dir * (6 * u * (1 - u)) * SIDE * 2 / sw : 0;
  } else m.vel = 0;
  m.w = damp(m.w, k, 40, dt);
  const w = Math.min(m.w, k > m.w ? 1 : m.w);
  if (w > 0.001) {
    const sx = Math.sin(phi), cx = Math.cos(phi);
    // hands sweep with the brush in front of the chest; the head is out at hip height
    const ax = -0.03 + 0.1 * sx, ay = mix(0.86, 1.12, up), az = 0.1 + 0.12 * cx;
    const pitch = mix(0.32, -1.0, up), yaw = phi, rl = mix(1.35, 0.6, up);
    _anc[0] = mix(_anc[0], ax, w); _anc[1] = mix(_anc[1], ay, w); _anc[2] = mix(_anc[2], az, w);
    _rot[0] = mix(_rot[0], pitch, w); _rot[1] = mix(_rot[1], yaw, w); _rot[2] = mix(_rot[2], rl, w);
    P[C.CHEST + 1] += 0.34 * sx * w; P[C.SPINE + 1] += 0.18 * sx * w; P[C.HIPS + 1] += 0.08 * sx * w;
    P[C.SPINE] += 0.06 * w; P[C.HIPS_P + 1] -= 0.02 * w;
  }
  for (let i = 0; i < 3; i++) { P[C.ANC + i] = _anc[i]; P[C.ANCR + i] = _rot[i]; }
  // Both hands on the handle when carrying, sweeping and dragging (owner review
  // 2026-10-17; the official movies are too small to separate the hands).
  P[C.IKR] = Math.max(P[C.IKR], 1); P[C.IKL] = 1;
  const rest = (1 - roll) * (1 - Math.min(1, w));
  if (rest > 0.001) for (let i = 0; i < 3; i++) {
    P[C.POLER + i] = mix(P[C.POLER + i], CARRY_POLE_R[i], rest); P[C.POLEL + i] = mix(P[C.POLEL + i], CARRY_POLE_L[i], rest);
  }
  // Standing still: the body twists a little under a forward-facing head
  // (registry IDLE_STANCE.brush; owner review 2026-10-17).
  const twist = (ch.weaponIdleStance?.twist || 0) * rest * (1 - clamp(ch.gaitW || 0));
  if (Math.abs(twist) > 1e-4) {
    P[C.SPINE + 1] += 0.4 * twist; P[C.CHEST + 1] += 0.6 * twist;
    P[C.NECK + 1] -= 0.5 * twist; P[C.HEAD + 1] -= 0.5 * twist;
  }
  if (roll > 0.001) { P[C.SPINE] += 0.12 * roll; P[C.CHEST] += 0.06 * roll; P[C.HIPS_P + 1] -= 0.03 * roll; }
}

/** Head flex: bristles trail the sweep and drag back on the floor while running. */
function animateHead(w, st) {
  const ch = st.runner?.a?.character, m = ch ? state.get(ch) : null, dt = Math.min(0.1, Math.max(0, st.dt || 0));
  const roll = clamp(st.rolling || 0);
  const want = (m ? clamp(-m.vel * 0.02, -0.35, 0.35) : 0) + 0.16 * roll * clamp((st.groundSpeed || 0) / 3);
  w.brushBend = damp(w.brushBend || 0, want, 18, dt);
  if (m) m.bend = w.brushBend;
  const head = w.parts.head, inkHead = w.parts.headInk;
  if (head) head.rotation.x = w.brushBend;
  if (inkHead) inkHead.rotation.x = w.brushBend;
}
const _tip = new THREE.Vector3(), _local = new THREE.Vector3(), _inverse = new THREE.Matrix4();
const _probe = new THREE.Vector3(), _down = new THREE.Vector3(0, -1, 0), _floorHit = new Hit();
const HEAD_PARTS = ['head', 'headInk'];
const FAR_MESHES = ['bodyFar', 'inkFar'];
// Near parts include head flex; the displayed far mesh is merged at rest.
// Project the plane into the active meshes without transforming every vertex.
function headContactPoint(w, near, pos, n, out) {
  let min = Infinity;
  const far = !near;
  for (const name of far ? FAR_MESHES : HEAD_PARTS) {
    const part = far ? w[name] : w.parts[name];
    part?.updateWorldMatrix(false, true);
    const mesh = far ? part : part?.userData.mesh, vertices = mesh?.geometry?.attributes.position;
    if (!vertices) continue;
    const e = mesh.matrixWorld.elements;
    const nx = n.x * e[0] + n.y * e[1] + n.z * e[2];
    const ny = n.x * e[4] + n.y * e[5] + n.z * e[6];
    const nz = n.x * e[8] + n.y * e[9] + n.z * e[10];
    const offset = n.x * (e[12] - pos.x) + n.y * (e[13] - pos.y) + n.z * (e[14] - pos.z);
    let index = -1;
    for (let i = 0; i < vertices.count; i++) {
      const d = nx * vertices.getX(i) + ny * vertices.getY(i) + nz * vertices.getZ(i) + offset;
      if (d < min) { min = d; index = i; }
    }
    if (index >= 0) out.fromBufferAttribute(vertices, index).applyMatrix4(mesh.matrixWorld);
  }
  return min < Infinity;
}

export const MODELS = {
  's3-brush-mini': { sourceModel: 'Wmn_Brush_Mini', build: inkbrush, animate: animateHead },
  's3-brush-normal': { sourceModel: 'Wmn_Brush_Normal', build: octobrush, animate: animateHead },
  's3-brush-heavy': { sourceModel: 'Wmn_Brush_Heavy', build: painbrush, animate: animateHead },
};
