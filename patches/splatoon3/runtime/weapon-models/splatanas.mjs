// Reconstructed from both the 3D references and the twelve-view turntables in PR1246.
// Separate shells, open frames, cross sections and hardware; no imported meshes or textures.
// The existing hand anchors, muzzle sockets and slash/charge state below are deliberately retained.
import { THREE, Pieces, M, box, sphere, zlathe, xlathe, zcyl, xcyl, ring, pipe, slab, rebuild, gripSpec, clamp, damp, smooth } from './kit.mjs';
const HANDLE_GRIP = () => gripSpec([0, 0, -0.01], [0, 0, 1], [-0.3, 1, 0]);
const smallBox = (w,h,d,x,y,z,e=.25) => box(w,h,d,x,y,z,e,8,4);
const badge=(w,h,d,x,y,z)=>new THREE.BoxGeometry(w,h,d).translate(x,y,z);

// Shared dated-stamp press and cold-forged plates. Nintendo Splatoon Base
// confirms the base form; SplatNet 3 icons distinguish the three finishes.
const STAMPER_FINISH = Object.freeze({
  standard: { grip:'#283456', soft:'#394661', plate:'#777a79', edge:'#d3d1c5', tread:'#e7e5d6', teeth:'#f5f0d8',
    print:'#d4d7d4', decal:['#717471','#777a79','#757875','#7d807e','#697071'] },
  nouveau: { grip:'#eeeae1', soft:'#4d9460', plate:'#b3b3a6', edge:'#d5d4c8', tread:'#41693b', teeth:'#578747',
    print:'#578747', decal:['#ded8be','#8d211e','#333126','#2d2c24','#c9bfa1'] },
  stickerz: { grip:'#dbe94a', soft:'#48463b', plate:'#28272d', edge:'#564e50', tread:'#343136', teeth:'#4b494b',
    print:'#f1eabd', decal:['#ae6b9b','#c2d85b','#6877bb','#70c6ce','#d6cbc4'] },
});
// The face labels are flat convex print, not extruded hardware. Their
// well-defined outward side needs only a 2–3 triangle fan; no buried faces
// or wall strips are added to the live near/mid model.
function stamperPrint(outline, side, offset) {
  const vertices=outline.flatMap(([z,y])=>[side*offset,y,z]), index=[];
  for(let i=1;i<outline.length-1;i++) {
    if(side<0) index.push(0,i,i+1); else index.push(0,i+1,i);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  g.setIndex(index); g.computeVertexNormals(); return g;
}
export function buildStamper(d, finish = 'standard') {
  const C=STAMPER_FINISH[finish], body=new Pieces(), ink=new Pieces();
  const dark='#211f29', axle='#535658', hardware='#b7bbad';
  // Pressed heel is the dominant solid in the face-on Nintendo turnaround:
  // a flat-sided taper, not a round gearbox plus a separate narrow bar.
  // The perforated polymer grip remains on the unchanged socket.
  const grip=[[-.107,-.021],[-.101,-.029],[-.083,-.034],[-.019,-.030],[.019,-.019],
    [.030,-.010],[.032,.028],[.019,.034],[-.020,.039],[-.091,.041],[-.106,.031]];
  const fingerSlot=[[[-.081,.006],[-.073,.004],[-.025,.009],[-.019,.014],[-.020,.027],
    [-.066,.027],[-.079,.022]]];
  body.add(slab(grip,.052,0,.0045,fingerSlot),C.grip,M.satin);
  for(let k=0;k<5;k++)body.add(smallBox(.051,.005,.007,0,.039,-.067+k*.010,.45),C.soft,M.rubber);
  for(const x of [-.027,.027])for(let k=0;k<4;k++)
    body.add(badge(.0012,.0027,.010,x,-.019+k*.005,-.075+k*.007),C.print,M.print);
  // A twin-lobed wheel straddles the flat casing. Its black crescent should
  // break the silhouette at both sides instead of displacing the plate face.
  for(const x of [-.023,.023]){
    body.add(xlathe([[0,-.010],[.041,-.010],[.059,-.007],[.063,0],[.059,.007],[.044,.010],[0,.010]],x,-.001,.058,25),dark,M.rubber);
    for(let k=0;k<15;k++){
      const a=k*Math.PI*2/15,y=-.001+Math.cos(a)*.059,z=.058+Math.sin(a)*.059;
      body.add(badge(.0105,.0048,.0058,0,0,0).rotateX(a).translate(x,y,z),'#363339',M.rubber);
    }
  }
  // The pin at the small nose turns a relief-cut pressing track. Leave
  // intervening narrow notches and the raised bilateral rails visibly distinct
  // both face-on and on the narrow tread face.
  body.add(slab([[.050,-.026],[.184,-.026],[.318,-.020],[.348,-.018],[.364,-.007],
    [.364,.009],[.351,.021],[.320,.024],[.117,.039],[.069,.034]],.025,0,.003),C.tread,M.rubber);
  for(let k=0;k<10;k++)for(const side of [-1,1]){
    const z=.101+k*.0252,y=side*(.030+.015*(1-k/9));
    body.add(slab([[z-.011,y-side*.005],[z-.011,y+side*.008],[z-.006,y+side*.012],
      [z+.006,y+side*.012],[z+.010,y+side*.007],[z+.010,y-side*.005]],.042,0,.0011,[],2),C.teeth,M.satin);
    body.add(badge(.031,.0015,.010,0,y+side*.012,z),C.tread,M.rubber);
    // Small rectangular bearing patches between both bright steel shoulders.
    for(const x of [-.013,.013])ink.add(badge(.012,.003,.010,x,y-side*.004,z));
  }
  body.add(smallBox(.043,.030,.015,0,0,.355,.67),C.teeth,M.satin);
  const outline=[[-.011,-.039],[-.011,.040],[.019,.049],[.055,.047],[.112,.043],
    [.188,.035],[.260,.026],[.337,.018],[.353,.011],[.356,.000],[.351,-.009],
    [.337,-.014],[.260,-.019],[.188,-.026],[.108,-.033],[.044,-.041]];
  const inset=[[-.005,-.036],[-.005,.037],[.019,.045],[.054,.043],[.110,.039],[.188,.031],
    [.259,.023],[.336,.015],[.350,.008],[.352,0],[.347,-.007],[.336,-.011],
    [.259,-.016],[.187,-.023],[.109,-.030],[.044,-.037]];
  // Stickerz markings occupy asymmetric bands across the dark face. Keep
  // the same 5 + 3*4 flat-print vertices per band as the other stock finishes.
  const chip=finish==='stickerz' ?
    [[.102,.003,.025,.020,3,-.34],[.129,-.014,.015,.015,2,.28],[.204,.004,.027,.017,0,-.23],
      [.263,.012,.012,.011,2,.22],[.285,-.006,.009,.010,3,-.26],[.317,.003,.014,.010,1,.21]] :
    [[.118,.000,.022,.021,0,0],[.161,-.003,.018,.018,2,0],[.201,.000,.022,.018,0,0],
      [.249,.001,.020,.016,4,0],[.284,.001,.013,.014,1,0],[.312,.003,.012,.015,3,0]];
  for(const side of [-1,1]){
    body.add(slab(outline,.008,side*.0270,.0019),C.edge,M.metal);
    body.add(slab(inset,.0018,side*.0323,.00045),C.plate,M.satin);
    body.add(xcyl(.021,side>0?.032:-.035,side>0?.035:-.032,0,.061,18),axle,M.satin);
    body.add(ring(.0155,.002,side*.036,0,.061,'x',4,16),hardware,M.metal);
    body.add(xcyl(.0104,side>0?.036:-.041,side>0?.041:-.036,0,.061,6),hardware,M.metal);
    body.add(xcyl(.0055,side>0?.040:-.0416,side>0?.0416:-.040,0,.061,6),axle,M.satin);
    body.add(xcyl(.0074,side>0?.032:-.036,side>0?.036:-.032,0,.338,6),hardware,M.metal);
    // Paint marks are colored geometry on the same exact planes, not
    // external textures or extra mesh draws retained only by some kits.
    for(const [z,y,hw,hh,j,angle] of chip){
      const rotate=angle===0 ? p=>p : points=>{
        const c=Math.cos(angle),s=Math.sin(angle);
        return points.map(([u,v])=>[z+(u-z)*c-(v-y)*s,y+(u-z)*s+(v-y)*c]);
      };
      if(finish==='stickerz'&&j===0){
        // One large angular lavender transfer across the blade, with broken
        // silver chevrons on top. Same 5+3*4 points and merged case draw.
        body.add(stamperPrint([[.145,-.023],[.173,-.024],[.246,-.010],[.251,.012],[.176,.027]],side,.03343),C.decal[0],M.satin);
        for(const points of [
          [[.157,-.014],[.166,-.019],[.187,.005],[.181,.011]],
          [[.177,-.015],[.186,-.016],[.207,.005],[.201,.010]],
          [[.198,-.015],[.208,-.013],[.230,.008],[.221,.011]],
        ])body.add(stamperPrint(points,side,.03360),C.decal[4],M.satin);
        continue;
      }
      const shape=[[z-hw,y-hh*.63],[z+hw*.66,y-hh*.85],[z+hw,y+hh*.20],[z+hw*.28,y+hh*.60],[z-hw*.8,y+hh*.50]];
      if(finish!=='stickerz')shape[0][1]=y-hh*.55;
      const label=z<.224&&z>.149 ? C.decal[j] : finish==='stickerz' ? C.decal[j] : C.plate;
      body.add(stamperPrint(rotate(shape),side,.03343),label,M.satin);
      const print=finish==='stickerz' ? C.decal[(j+3)%5] : finish==='nouveau'&&z>.15&&z<.224 ? C.decal[1] : C.plate;
      for(let k=0;k<3;k++)body.add(stamperPrint(rotate([[z-hw*.65+k*hw*.54,y-hh*.27],[z-hw*.44+k*hw*.54,y-hh*.27],
        [z-hw*.15+k*hw*.54,y+hh*.22],[z-hw*.43+k*hw*.54,y+hh*.22]]),side,.03360),print,M.satin);
    }
  }
  return rebuild(d,{body,ink,gripR:HANDLE_GRIP(),gripL:gripSpec([0,0,-.05],[0,0,1],[.5,1,0]),muzzle:[0,0,.36]});
}

function wiper(d) {
  const C={black:'#191c20',steel:'#b9bfbc',white:'#e8e7d9',edge:'#4b4f53'};
  const body=new Pieces(),ink=new Pieces();
  // The handle sits above the blade. The offset and open spring underneath survive the end views.
  body.add(zlathe([[0,-.078],[.015,-.078],[.014,-.066],[.011,.027],[.008,.045],[0,.045]],0,0,0,16),C.black,M.rubber);
  for(let k=0;k<8;k++)body.add(ring(.012,.0014,0,0,-.062+k*.012,'z',4,12),C.edge,M.rubber);
  body.add(zcyl(.007,.036,.131,0,0,12),C.steel,M.metal);
  body.add(zcyl(.008,.061,.121,0,0,12),C.black,M.satin);
  body.add(pipe([[0,0,-.077],[0,-.017,-.080],[0,-.027,-.068]],.0028,10,5),C.steel,M.metal);
  const spring=[];
  for(let k=0;k<=40;k++){const t=k/40,a=t*Math.PI*12; spring.push([Math.sin(a)*.006,-.025+Math.cos(a)*.006,-.065+t*.055]);}
  body.add(pipe(spring,.0016,60,4),C.steel,M.metal);
  const returnWire=[[0,-.025,-.010]];
  for(let k=0;k<7;k++)returnWire.push([0,k%2?-.018:-.034,.002+k*.013]);
  returnWire.push([0,-.018,.094]);body.add(pipe(returnWire,.0018,22,4),C.steel,M.metal);
  // Broad rubber squeegee below twin rails, with a physically separate ivory insert.
  ink.add(slab([[.087,-.037],[.386,-.037],[.401,-.025],[.397,-.015],[.085,-.015]],.023,0,.002));
  body.add(slab([[.087,-.022],[.393,-.022],[.396,-.006],[.083,-.006]],.026,0,.002),C.white,M.satin);
  for(const x of [-.014,.014])body.add(slab([[.08,-.009],[.399,-.009],[.397,.009],[.081,.009]],.006,x,.001),C.black,M.satin);
  // Articulated wiper bridge: two hollow triangular trusses and pivots, not a filled flat blade.
  for(const x of [-.011,.011]){
    body.add(pipe([[x,.006,.087],[x,.018,.105],[x,.042,.178],[x,.032,.235],[x,.020,.333],[x,.007,.391]],.004,20,6),C.black,M.satin);
    body.add(pipe([[x,.012,.151],[x,.031,.201],[x,.016,.282],[x,.010,.343]],.003,16,5),C.steel,M.metal);
  }
  for(const z of [.101,.183,.260,.348]){
    body.add(xcyl(.0055,-.019,.019,.013,z,10),C.steel,M.metal);
    body.add(xcyl(.0025,-.020,.020,.013,z,8),C.edge,M.satin);
  }
  body.add(smallBox(.025,.018,.025,0,.037,.139),C.black,M.satin);
  body.add(pipe([[0,0,.113],[0,.013,.129],[0,.037,.139]],.0045,8,5),C.black,M.satin);
  body.add(pipe([[0,.034,.129],[0,.066,.139],[0,.060,.198],[0,.024,.254]],.0022,18,5),C.steel,M.metal);
  body.add(ring(.013,.0023,0,.040,.115,'x',5,16),C.steel,M.metal);
  return rebuild(d,{body,ink,gripR:HANDLE_GRIP(),gripL:gripSpec([0,0,-.045],[0,0,1],[.5,1,0]),muzzle:[0,0,.4]});
}

function decavitator(d) {
  const C={silver:'#c6cecf',white:'#f3f4e8',blue:'#67b9db',dark:'#303d47',label:'#283e87',clear:'#dde9e6',mint:'#92dcca'};
  const body=new Pieces(),ink=new Pieces();
  // Flared grip, heel ring and shallow finger recesses. The hand anchor is unchanged.
  body.add(zlathe([[0,-.087],[.020,-.087],[.024,-.074],[.020,-.053],[.017,.011],[.024,.036],[.026,.044],[0,.044]],0,0,0,18),C.silver,M.satin);
  for(const z of [-.077,.030])body.add(ring(.022,.002,0,0,z,'z',4,20),C.dark,M.satin);
  for(const s of [-1,1]){
    body.add(slab([[-.06,-.010],[.010,-.010],[.019,-.005],[.008,.007],[-.047,.010],[-.061,.005]],.002,s*.019,.001), '#a8b6b9',M.satin);
    for(let k=0;k<5;k++)body.add(smallBox(.002,.002,.004,s*.0205,-.013,-.050+k*.011),C.white,M.satin);
  }
  body.add(zlathe([[0,.035],[.041,.035],[.044,.041],[.043,.051],[.034,.057],[0,.057]],0,0,0,24),C.blue,M.gloss);
  for(let k=0;k<24;k++){const a=k*Math.PI/12;body.add(zcyl(.0012,.040,.050,Math.cos(a)*.043,Math.sin(a)*.043,4),'#94d3e7',M.satin);}
  // Pale windowed sleeve with scalloped underside. A visible mint insert is framed by silver rails.
  body.add(zlathe([[0,.053],[.030,.053],[.034,.074],[.033,.317],[.036,.340],[0,.340]],0,0,0,24),C.clear,M.gloss);
  for(const s of [-1,1]){
    body.add(slab([[.073,-.021],[.313,-.026],[.334,-.010],[.326,.021],[.091,.024]],.002,s*.033,.001),C.mint,M.gloss);
    body.add(pipe([[s*.030,.021,.066],[s*.034,.028,.103],[s*.032,.029,.309],[s*.027,.023,.340]],.003,16,5),C.white,M.gloss);
    body.add(pipe([[s*.025,-.023,.063],[s*.032,-.030,.108],[s*.026,-.031,.315],[s*.025,-.019,.340]],.003,16,5),C.silver,M.satin);
    // Printed fictional mark built from thin strokes on the shell; no blue box through its cross section.
    for(let k=0;k<6;k++){
      const z=.121+k*.029, x=s*.035;
      body.add(slab([[z,-.012],[z+.008,-.012],[z+.018,.013],[z+.010,.013]],.001,x,.0002),C.label,M.print);
      if(k%2===0)body.add(slab([[z+.006,-.012],[z+.022,-.012],[z+.019,-.005],[z+.010,-.005]],.001,x,.0002),C.label,M.print);
    }
    body.add(slab([[.112,.019],[.12,.021],[.13,.027],[.12,.029]],.001,s*.036,.0002),'#d74979',M.print);
  }
  for(let k=0;k<6;k++){
    const z=.112+k*.035;
    body.add(sphere(.024,.011,.010,0,-.030,z,10,6),C.white,M.gloss);
    ink.add(smallBox(.025,.003,.018,0,-.040,z));
  }
  // Finger loop stands clear of the housing and is readable from the other side.
  body.add(ring(.021,.0035,0,.051,.086,'x',6,24),C.silver,M.satin);
  body.add(smallBox(.015,.025,.016,0,.032,.080),C.silver,M.satin);
  body.add(zlathe([[0,.336],[.037,.336],[.041,.343],[.041,.362],[.038,.370],[.034,.373],[0,.374]],0,0,0,28),C.blue,M.gloss);
  body.add(ring(.040,.0015,0,0,.351,'z',4,28),'#97d8ed',M.gloss);
  body.add(zlathe([[0,.373],[.032,.373],[.034,.374],[.031,.375],[0,.375]],0,0,0,24),'#79c2df',M.gloss);
  body.add(zcyl(.0014,.375,.3753,.006,.003,8),'#579bbb',M.satin);
  for(const s of [-1,1])body.add(smallBox(.003,.010,.014,s*.041,0,.350,.4),'#9ddaea',M.gloss);
  return rebuild(d,{body,ink,gripR:HANDLE_GRIP(),gripL:gripSpec([0,0,-.06],[0,0,1],[.5,1,0]),muzzle:[0,0,.375]});
}

// ------------------------------------------------------------------------------------------ motion
// swing durations (s): weak / charge, the WeakSwingFrame / ChargeSwingFrame values at 60 fps
const SABER = { 's3-saber-normal': { tap: 26 / 60, full: 22 / 60 }, 's3-saber-lite': { tap: 16 / 60, full: 22 / 60 }, 's3-saber-heavy': { tap: 30 / 60, full: 32 / 60 } };
// Wave emission (s) after the swing starts: Weak/ChargeSwingShotBulletFrame and
// ChargeSwingStepShotBulletFrame (S3 11.3.0 SwingParam). The blade passes the
// body centre on this frame, so the drawn slash and the emitted wave agree.
const SABER_SHOT = { 's3-saber-normal': { tap: 9 / 60, full: 6 / 60, step: 18 / 60 }, 's3-saber-lite': { tap: 6 / 60, full: 6 / 60, step: 17 / 60 }, 's3-saber-heavy': { tap: 12 / 60, full: 23 / 60, step: 37 / 60 } };
// Pose calibration (INKWAVE, not recovered animation data): a short cock-back,
// a fast sweep centred on the shot frame, then a held follow-through.
const SWING_POSE = Object.freeze({ cock: 0.06, sweepBefore: 0.045, sweepAfter: 0.05, yaw: 1.3, chest: 0.42, spine: 0.22, recover: 0.16 });
const easeOut = (t) => 1 - (1 - t) * (1 - t) * (1 - t);
const state = new WeakMap();
function sabState(ch) { let m = state.get(ch); if (!m) state.set(ch, m = { age: 99, full: false, dur: 0.3, was: false, chg: 0, raise: 0, side: 1, k: 0 }); return m; }
export function sabreSnapshot(ch) { const m = state.get(ch); return m ? { age: m.age, full: m.full, raise: m.raise, k: m.k, side:m.side, serial:m.serial, horizontal:m.horizontal, yaw:m.yaw, pitch:m.pitch } : null; }

export function FAMILY_TRIGGER(ch, name) {
  // the shooter recoil is replaced by the slash played from catalogState (nothing to start here)
  return name === 'shoot';
}

const mix = (a, b, t) => a + (b - a) * t;
export function FAMILY_POSE(ch, dt, s, C) {
  const cfg = SABER[ch.weapon?.def?.modelId || ch.weaponModel]; if (!cfg) return;
  const m = sabState(ch), r = ch._runner?.(s), cs = r?.catalogState;
  const weaponId=ch.weapon?.def?.modelId||ch.weaponModel;
  if(m.weaponId!==weaponId){m.weaponId=weaponId;m.serial=undefined;m.was=false;}
  dt = Math.min(0.1, Math.max(0, dt || 0));
  const busy = !!cs && !!(cs.pending || cs.melee);
  const swing=cs?.saberSwing;
  if (swing&&swing.serial!==m.serial || !swing&&busy&&!m.was) {
    m.serial=swing?.serial;
    m.age=Number.isFinite(swing?.ageOffset)?swing.ageOffset:0;m.full=swing?swing.key==='saber-vertical':m.chg>.97;
    m.dur=Number.isFinite(swing?.duration)?swing.duration:m.full?cfg.full:cfg.tap;
    m.side=swing?(swing.ordinal%2===0?1:-1):-m.side;
    const shot=SABER_SHOT[weaponId];
    m.shot=shot?(swing?.stepped?shot.step:m.full?shot.full:shot.tap):m.dur*0.4;
  }
  m.was = busy;
  m.age += dt;
  const charge = r && !busy ? clamp(r.charge || 0) : 0;
  if (!busy && r) m.chg = clamp(r.charge || 0);
  m.raise = damp(m.raise, m.full && m.age < 0.1 ? 1 : charge, 18, dt);
  if (!(ch.kidForm && !ch.dance && (ch.wSub || 0) <= 0.01)) { m.k = 0; return; }
  const P = ch.P, T = SWING_POSE, t = m.age, end = m.dur + T.recover;
  let k = 0, yaw = 0, pitch = 0, lift = 0, x = 0;
  if (t < end) {
    const shot = Math.max(T.sweepBefore, Number.isFinite(m.shot) ? m.shot : m.dur * 0.4);
    const s0 = shot - T.sweepBefore, s1 = shot + T.sweepAfter;
    // -1: cocked back, 0: blade through the centre on the shot frame, +1: follow-through
    const sweep = t < s0 ? -smooth(t / Math.max(1e-3, Math.min(T.cock, s0))) :
      t < s1 ? -1 + 2 * easeOut((t - s0) / (s1 - s0)) : 1;
    k = Math.min(1, t / 0.03) * (1 - smooth((t - m.dur) / T.recover));
    m.horizontal=!m.full||(ch.weapon?.def?.modelId||ch.weaponModel)==='s3-saber-heavy';
    if (!m.horizontal) { const v = (sweep + 1) / 2; pitch = mix(-1.55, 0.75, v); lift = mix(0.2, -0.08, v); }  // raised blade → vertical chop
    else { yaw = sweep * T.yaw * m.side; x = sweep * 0.12 * m.side; pitch = 0.08; lift = 0.04 * (1 - Math.abs(sweep)); }  // alternating wide horizontal slash
  }
  m.k = k;m.yaw=yaw;m.pitch=pitch;
  const rs = smooth(m.raise);                           // charging guard
  const w = k;
  P[C.ANC] += x * w; P[C.ANC + 1] += lift * w + 0.12 * rs * (1 - w); P[C.ANC + 2] += 0.02 * w;
  P[C.ANCR] += pitch * w - 1.0 * rs * (1 - w);
  P[C.ANCR + 1] += yaw * w;
  P[C.ANCR + 2] += -0.5 * rs * (1 - w);
  P[C.CHEST + 1] += SWING_POSE.chest * yaw * w; P[C.SPINE + 1] += SWING_POSE.spine * yaw * w; P[C.SPINE] += 0.16 * (m.full ? pitch : 0) * w;
  P[C.IKL] = 0;                                         // a splatana is a one-handed weapon
}

const holdBase = { carry: { p: [-0.18, 0.78, 0.14], r: [0.35, 0.12, -0.1] }, twoCarry: 0, twoAim: 0 };
export const MODELS = {
  's3-saber-normal': { sourceModel: 'Wmn_Saber_Normal', build: buildStamper, hold: holdBase },
  's3-saber-lite': { sourceModel: 'Wmn_Saber_Light', build: wiper, hold: holdBase },
  's3-saber-heavy': { sourceModel: 'Wmn_Saber_Heavy', build: decavitator, hold: holdBase },
};
