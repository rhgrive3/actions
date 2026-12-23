// One Dapple pistol. Source: Wmn_Maneuver_Short turntable and S3 Short 00/01/02 kit renders.
// The fork stops short of the skid. The rear appendage is a toothbrush suspended by a
// taut thread, not a tank/hose. All surfaces are newly constructed geometry; no source art.
import { Pieces, M, box, sphere, zlathe, zcyl, ring, cyl, pipe, slab, smoothOutline,
  smoothProfile, lathe, pistolGrip, TRIGGER_PIVOT, part, rebuild } from './kit.mjs';

const upper = [[-.045,.065],[-.033,.105],[-.012,.113],[.025,.104],[.062,.085],[.091,.062],
  [.108,.042],[.103,.008],[.086,-.015],[.072,-.037],[.066,-.049],[.061,-.043],[.062,-.022],
  [.078,.004],[.085,.028],[.070,.052],[.035,.071],[.002,.075],[-.017,.067]];
const windows = [[[-.027,.08],[-.024,.097],[-.008,.099],[-.006,.079]],
  [[.007,.081],[.008,.098],[.031,.091],[.039,.081],[.029,.074]]];
const skid = [[-.108,-.06],[-.095,-.073],[-.063,-.082],[-.019,-.079],[.027,-.068],[.045,-.077],
  [.065,-.101],[.043,-.094],[.012,-.092],[-.026,-.099],[-.066,-.101],[-.100,-.09],[-.116,-.073]];
const toeWindows = [[[-.087,-.083],[-.055,-.087],[-.054,-.094],[-.085,-.09]],
  [[-.040,-.087],[-.009,-.084],[.015,-.078],[.023,-.085],[-.007,-.094],[-.037,-.094]]];
// Existing reviewed side-ray contours are shared by the three frame moulds, including NOC-T.
const up = smoothOutline(upper,32), holes = windows.map(h=>smoothOutline(h,12));
const foot = smoothOutline(skid,20), footHoles = toeWindows.map(h=>smoothOutline(h,8));
// Classic and Nouveau use the same thicker skid webs. Shrink each opening
// around its own centre, leaving a genuine opening above/below the recessed rib.
const classicFootHoles = footHoles.map(h=>{
  const zc=h.reduce((a,p)=>a+p[0],0)/h.length, yc=h.reduce((a,p)=>a+p[1],0)/h.length;
  return h.map(([z,y])=>[zc+(z-zc)*.82,yc+(y-yc)*.80]);
});
// Standard and Nouveau have a broad arched top band OVER a smaller, inset perforated
// bracket. A single slab from shoulder to muzzle hides this crucial thickness step.
const band=smoothOutline([[-.041,.111],[-.035,.124],[-.019,.125],[.024,.118],[.065,.105],
  [.092,.089],[.108,.078],[.117,.072],[.114,.050],[.095,.035],[.079,.013],[.066,-.011],
  [.061,-.012],[.060,.013],[.066,.025],[.079,.047],[.080,.063],[.073,.080],
  [.055,.091],[.022,.100],[-.015,.106]],42);
const saddle=smoothOutline([[-.048,.091],[-.043,.113],[-.033,.121],[-.017,.118],
  [.020,.110],[.053,.098],[.045,.078],[.033,.067],[.018,.064],[-.005,.067],
  [-.015,.064],[-.019,.049],[-.027,.049],[-.027,.066],[-.048,.076],[-.055,.083]],32);
const saddleHoles=[
  [[-.036,.089],[-.030,.108],[-.015,.107],[-.015,.087],[-.021,.084]],
  [[-.004,.084],[.002,.104],[.028,.099],[.031,.089],[.024,.079],[.009,.078]],
].map(a=>smoothOutline(a,12));
const classicStripe=[[-.018,.114],[.018,.109],[.055,.100],[.073,.091]];
const inkHead = '#ffffff', enamel = '#e4e8d9', dark = '#252a2b', face = '#c7c8c2';
const stripe = [[-.022,.104],[.015,.102],[.06,.080]];
const blackRail = '#26282b', headTilt = .55;
const cx = (x, yz) => yz.map(([z,y])=>[x,y,z]);

function frame(body, ink, frameColor, night) {
  const edge = night ? '#383448' : frameColor;
  if(night){
    body.add(slab(up,.032,0,.002,holes),edge,M.satin);
    body.add(slab(foot,.032,0,.0015,footHoles),edge,M.satin);
  }else{
    body.add(slab(band,.038,0,.0037),frameColor,M.gloss);
    body.add(slab(saddle,.027,0,.0022,saddleHoles),frameColor,M.satin);
    body.add(slab(foot,.031,0,.0024,classicFootHoles),frameColor,M.gloss);
    // Narrow recessed ribs catch light inside the skid pockets rather than reading as slashes.
    for(const pts of classicFootHoles){
      const cy=pts.reduce((a,p)=>a+p[1],0)/pts.length;
      body.add(slab(pts.map(([z,y])=>[z,cy+(y-cy)*.68]),.006,0,.0003),frameColor,M.satin);
    }
  }
  for (const s of [-1,1]) {
    const x = s*.0165, col = night ? (s<0 ? '#75634b' : '#737d7c') : frameColor;
    if(night){
      body.add(slab(up,.001,x,.0001,holes),col,M.gloss);
      body.add(slab(foot,.001,x,.0001,footHoles),col,M.gloss);
    }
    const line=pipe(cx(night ? x+s*.001 : s*.019,night ? stripe : classicStripe),night ? .003 : .004,night ? 10 : 12,night ? 4 : 6);
    if(night)body.add(line,enamel,M.print);else ink.add(line,inkHead);
    // A white triangular flank print plus short dashes, not source logos or a billboard.
    const xx=night?x+s*.00075:s*.0193, shift=night?-.011:0;
    const emblem=[[.083,.057],[.093,.073],[.100,.058],[.098,.055]].map(([z,y])=>[z,y+shift]);
    body.add(slab(emblem,.00065,xx,0,[[[.088,.059],[.093,.067],[.097,.059]].map(([z,y])=>[z,y+shift])]),'#e7e3db',M.print);
    for(const [z,y,len] of [[.086,.052+shift,.006],[.093,.052+shift,.003],[.098,.052+shift,.002]])
      body.add(box(.0007,.0017,len,xx,y,z,.26,5,3),enamel,M.print);
    for(const [z,y,len] of [[-.047,.083,.004],[-.041,.081,.004],[-.034,.079,.005],[-.028,.078,.003]])
      body.add(box(.0008,.0022,len,night?x+s*.001:s*.0137,y,z,.25,5,3),enamel,M.print);
    for (const [z,y] of [[-.034,night?.102:.113],[-.101,-.074]]) {
      body.add(sphere(.0020,.0048,.0048,xx,y,z,10,5),'#777d7e',M.metal);
      body.add(sphere(.0010,.0025,.0025,xx+s*.0015,y,z,7,3),'#ced1c8',M.metal);
    }
    // The tip of the descending fork is free, with a pair of moulded dimples.
    for(const [z,y] of [[.066,night?-.028:-.004],[.067,night?-.021:.003]])
      body.add(sphere(.0006,.0018,.0018,xx,y,z,8,4),'#40383e',M.satin);
  }
}

function toothbrush(body,ink,night) {
  const base=night?'#ed6535':'#edece8', insert=night?'#737d7c':'#2f82bc', ridge=night?'#ff7939':'#3699d2';
  const arm=[[-.101,-.062],[-.114,-.057],[-.124,-.042],[-.128,-.014],[-.137,.015],
    [-.153,.035],[-.175,.053],[-.179,.063],[-.173,.069],[-.16,.063],[-.144,.05],
    [-.126,.031],[-.118,.009],[-.113,-.018],[-.104,-.041],[-.089,-.054]];
  body.add(slab(smoothOutline(arm,36),.022,0,.0015),base,M.gloss);
  body.add(slab(smoothOutline([[-.095,-.059],[-.107,-.067],[-.120,-.050],[-.127,-.029],
    [-.113,-.019],[-.105,-.041]],16),.023,0,.0014),night?base:insert,M.satin);
  const accent=[[-.106,-.054],[-.120,-.034],[-.125,-.008],[-.133,.018],[-.148,.037],
    [-.170,.055],[-.174,.064],[-.168,.064],[-.146,.044],[-.129,.023],[-.121,-.001],[-.115,-.029]];
  for(const s of [-1,1]){
    body.add(slab(smoothOutline(accent,30),.001,s*.0115,0),insert,M.satin);
    for (let i=0;i<4;i++) {
      const z=-.105-i*.0035,y=-.046+i*.005;
      body.add(slab([[z-.005,y-.003],[z+.005,y-.006],[z+.007,y-.003],[z-.004,y+.001]],.0015,s*.0118,0),ridge,M.gloss);
    }
  }
  // The handle turns into a broad pad, with staggered, slightly flared packed tufts below it.
  body.add(box(.034,.008,.042,0,0,0,.39,10,6).rotateX(headTilt).translate(0,.055,-.160),base,M.gloss);
  for(let row=0;row<5;row++)for(let col=0;col<5;col++){
    const dz=(row-2)*.0070, dx=(col-2)*.0068, len=.0235-(Math.abs(col-2)+Math.abs(row-2))*.00055;
    const tuft=lathe([[0,-len],[.00315,-len],[.00285,0]],6)
      .scale(1,1,1.12).rotateZ((col-2)*.019).rotateX(headTilt)
      .translate(dx,.052-Math.sin(headTilt)*dz,-.161+Math.cos(headTilt)*dz);
    ink.add(tuft,inkHead);
  }
  // The top support is an open slender fork; its rear eye to the brush is a straight thread.
  const topZ=-.018;
  if(night){
    // The OWL valve seats down inside the rear port; it is visible through this window.
    body.add(cyl(.006,[0,.094,-.018],[0,.132,-.027],14),dark,M.satin);
    body.add(cyl(.0045,[0,.132,-.027],[0,.139,-.029],12),face,M.metal);
  }else{
    body.add(cyl(.0065,[0,.106,topZ],[0,.155,topZ+.014],12),dark,M.satin);
    body.add(cyl(.0048,[0,.155,topZ+.014],[0,.164,topZ+.017],12),face,M.metal);
    body.add(cyl(.0022,[0,.163,topZ+.0167],[0,.165,topZ+.0173],10),blackRail,M.satin);
  }
  for(const s of [-1,1]) body.add(pipe([[s*.004,.109,-.022],[s*.004,.118,-.056],
    [s*.002,.120,-.089],[0,.120,-.112]],.0017,11,5),blackRail,M.satin);
  body.add(cyl(.00125,[0,.110,-.029],[0,.120,-.108],6),blackRail,M.satin);
  body.add(ring(.0028,.00095,0,.121,-.112,'x',4,10),blackRail,M.satin);
  body.add(cyl(.00068,[0,.12,-.113],[0,.066,-.175],7),enamel,M.print);
}

function nozzle(body) {
  const y=.066;
  body.add(zlathe([[.009,.099],[.026,.099],[.029,.100],[.031,.104],[.031,.116],
    [.028,.122],[.022,.124],[.009,.124]],0,y,0,30),dark,M.satin);
  for(let j=0;j<20;j++){
    const a=j*Math.PI/10;
    body.add(box(.0045,.003,.013,0,0,0,.35,4,3).rotateZ(a)
      .translate(-Math.sin(a)*.0307,y+Math.cos(a)*.0307,.1103),'#303236',M.rubber);
  }
  // The light silver insert has an annular lip and a recessed dark aperture, not a silver disc.
  body.add(zlathe([[.005,.120],[.016,.120],[.018,.123],[.018,.126],[.015,.129],
    [.007,.129],[.0058,.127],[.005,.120]],0,y,0,24),face,M.metal);
  body.add(zcyl(.005,.1175,.1202,0,y,16),'#141619',M.satin);
}

function owlLamp(body) {
  // Distinct from the small circular muzzle: the NOC-T alone wears the large cup optic and bracket.
  body.add(pipe([[0,.082,.065],[0,.110,.070],[0,.116,.063],[0,.130,.075]],.0034,12,6),'#737d7c',M.metal);
  body.add(box(.021,.007,.026,0,.128,.075,.28,8,5),dark,M.satin);
  body.add(zlathe([[0,.053],[.016,.053],[.031,.064],[.041,.079],[.044,.111],[.043,.122],
    [.040,.126],[.036,.126],[.035,.119],[0,.119]],0,.167,0,26),dark,M.satin);
  body.add(sphere(.035,.035,.006,0,.167,.119,20,9),'#c8d171',M.lens);
  body.add(ring(.0385,.0022,0,.167,.124,'z',5,26),'#4b5149',M.satin);
  body.add(box(.014,.009,.034,0,.210,.081,.24,8,5),dark,M.satin);
  for(const s of [-1,1]){
    body.add(slab([[.073,.165],[.094,.177],[.107,.171],[.082,.157]],.001,s*.0415,0),'#e86636',M.print);
    body.add(slab([[.079,.166],[.097,.172],[.093,.167],[.103,.169]],.001,s*.0422,0),enamel,M.print);
  }
}

export function buildDapple(d, row='Maneuver_Short_00') {
  const night=row==='Maneuver_Short_02', nouveau=row==='Maneuver_Short_01';
  const body=new Pieces(),ink=new Pieces();
  // Keep the native trigger mesh byte-identical to the standard dualie trigger.
  const handleTemplate=new Pieces(), trig=pistolGrip(handleTemplate,{guard:false,base:false,triggerColor:'#1a1b1f'});
  for(const geo of handleTemplate.list)geo.dispose();
  const gripProfile=night
    ? [[0,-.055],[.019,-.055],[.022,-.049],[.018,-.034],[.015,-.005],[.017,.021],[.022,.041],[.020,.047],[0,.047]]
    : [[0,-.077],[.019,-.074],[.023,-.058],[.022,-.043],[.021,-.029],[.019,-.004],
       [.017,.015],[.017,.036],[.018,.055],[.017,.071],[.014,.085],[0,.085]];
  const grip=lathe(smoothProfile(gripProfile,night?16:21),12);
  body.add(grip.scale(.76,1,1).rotateX(Math.atan2(.25,1)).translate(0,-.008,-.002),dark,M.satin);
  if(night){
    body.add(slab([[-.0165,.036],[.0165,.036],[.0165,.058],[.004,.066],[.004,.078],
      [-.004,.078],[-.004,.066],[-.0165,.058]],.023,0,.001),dark,M.satin);
    body.add(box(.025,.022,.038,0,-.069,-.014,.2,6,4),dark,M.satin);
  }
  // The legacy moving trigger is short. Seat its native hinge in a fixed hanger below the
  // perforated chassis rather than leaving the moving tip suspended in the grip opening.
  const hanger = night
    ? [[.011,.055],[.014,.060],[.026,.058],[.032,.050],[.029,.031],[.026,.031],[.025,.045],[.021,.051]]
    : [[.015,.073],[.026,.076],[.032,.065],[.032,.047],[.029,.031],[.026,.031],[.025,.049],[.020,.058]];
  body.add(slab(hanger,.009,0,.0012),dark,M.satin);
  for(const s of [-1,1])body.add(sphere(.0025,.0035,.0035,s*.013,.023,.006,8,5),face,M.metal);
  frame(body,ink,nouveau?'#26438b':'#a01a5c',night);
  toothbrush(body,ink,night);
  nozzle(body);
  if(night)owlLamp(body);
  if(night||nouveau){d.variantSourceRow=row;d.baseModelId='s3-maneuver-short';}
  return rebuild(d,{body,ink,parts:{trigger:part(trig,TRIGGER_PIVOT)},muzzle:[0,.066,.13]});
}
