// Native S3 Blue/Red Slip-Ons, authored as new cross sections, not transformations of the generic shoe.
// Local origin is the existing ankle's X/Z, +Z forward, y=0 sole contact; shared wardrobe fits the bones.
import { Color, Vector3 } from 'three';
import { gridGeo, lerp, sstep } from './character-geo.js';
import { MC } from './character-mats.js';

// Different lengths/widths at the forefoot, waist and back: local X is outward on the left shoe.
// [rest x, rest z], from the rounded forward edge to the asymmetric heel and back.
const FOOTPRINT = [
  [.007,.177], [.029,.173], [.050,.159], [.062,.136],
  [.065,.103], [.059,.062], [.048,.016], [.039,-.037],
  [.031,-.067], [.004,-.083], [-.023,-.078], [-.044,-.057],
  [-.048,-.008], [-.051,.041], [-.052,.097], [-.038,.156],
];
// [x,y,z] opening rail: a high rounded front vamp, low elastic shoulders, and a rounded rear counter.
// Separate from footprint to prevent an oversized round hole or false chunky tongue.
const MOUTH = [
  [.004,.093,.067], [.017,.093,.065], [.030,.088,.058], [.039,.078,.044],
  [.043,.064,.018], [.040,.065,-.014], [.032,.069,-.035], [.024,.073,-.047],
  [.017,.074,-.052], [.000,.076,-.056], [-.018,.075,-.053], [-.031,.071,-.047],
  [-.038,.066,-.029], [-.042,.064,.004], [-.037,.072,.040], [-.022,.089,.061],
];
const tint = x => new Color(x);
const WEB = tint('#e8e4d4'), LINING = tint('#e4e1d3'), INSOLE = tint('#b2ad9e');
const STYLE = new Map([
  [1, { canvas:tint('#293969'), cap:tint('#37568e'), quarter:tint('#242a41'), heel:tint('#3556a1'),
    rubber:tint('#e4e1d0'), stripe:tint('#2a4082'), floor:tint('#b98534'), label:tint('#ba3169') }],
  [4, { canvas:tint('#843330'), cap:tint('#452a2d'), quarter:tint('#e5a52e'), heel:tint('#862f2e'),
    rubber:tint('#e5e2d4'), stripe:tint('#23232a'), floor:tint('#e0d9c8'), label:tint('#302520') }],
]);
// Ordered breakpoints are part-boundaries, shared exactly by the vamp, elastic, and heel/collar panels.
const SECTORS = [[0,'canvas'], [.180,'elastic'], [.228,'quarter'], [.453,'heel'],
  [.657,'quarter'], [.823,'elastic'], [.870,'canvas'], [1]];
const LOD = [
  [[3,1,3,2,3,1,2], [0,.45,1], [0,1]],
  [[4,2,5,4,4,2,4], [0,.21,.61,1], [0,.54,1]],
  [[6,3,6,5,6,3,5], [0,.13,.36,.64,1], [0,.40,.78,1]],
  [[8,4,9,8,8,4,6], [0,.09,.24,.44,.70,1], [0,.26,.55,.80,1]],
  [[9,5,10,9,9,5,7], [0,.07,.19,.35,.53,.77,1], [0,.21,.43,.65,.83,1]],
];
const topology = new Map(), cache = new Map();
const v = (x,y,z) => new Vector3(x,y,z);
const CENTER = .038;
function ringPoint(knots,u) {
  const f=(u===1?0:u)*knots.length, i=Math.floor(f), t=f-i;
  const at=n=>knots[(i+n+knots.length)%knots.length];
  const a=at(-1), b=at(0), c=at(1), d=at(2);
  return b.map((p,k)=>p+.5*t*(c[k]-a[k]+t*(2*a[k]-5*p+4*c[k]-d[k]+t*(3*p-3*c[k]+d[k]-a[k]))));
}
function underside(z) {
  return .0055*sstep(.130,.178,z)+.0024*sstep(-.052,-.086,z)
    + .0022*sstep(.024,-.005,z)*sstep(-.052,-.026,z);
}
function shellStartZ([,z]) {
  return .0205+.0039*sstep(.122,.179,z)+.0028*sstep(-.045,-.083,z)
    +.001*sstep(.060,-.010,z)*sstep(-.052,-.014,z);
}
function solePoint(flat, f) {
  const [x,z]=flat, k=.942+.058*sstep(0,.29,f)-.026*sstep(.81,1,f);
  return v(x*k,lerp(underside(z),shellStartZ(flat),f),CENTER+(z-CENTER)*k);
}
function sole(parts, ring, level) {
  const layers=level===0?[0,.32,.70,.716,.84,1]:[0,.10,.32,.61,.70,.716,.84,.856,1];
  const rows=layers.map(f=>ring.map(({flat})=>solePoint(flat,f)));
  const columns=ring.length+1;
  const side=gridGeo(rows,{outward:(p,out)=>out.set(0,p.y,CENTER)});
  parts.push({geo:side, mat:MC.rubber, uv:true,
    dress:style=>{const colors=layers.map(f=>f===.716||f===.84?style.stripe:style.rubber);return (_,i)=>colors[Math.floor(i/columns)];}});
  const inset=rows[0].map(p=>{
    const z=lerp(CENTER,p.z,.58);return v(p.x*.58,underside(z),z);
  });
  const plateRows=level===0?[rows[0]]:[inset,rows[0]];
  const plate=gridGeo(plateRows,{poles:{start:v(0,0,CENTER)},
    outward:(p,out)=>out.set(p.x,p.y+1,p.z),
    uv:(i,j)=>{const p=plateRows[j][i%ring.length];return [p.x,p.z];}});
  parts.push({geo:plate, mat:MC.rubber, dress:style=>style.floor, uv:true});
  return {side,plate,base:rows[0],top:rows.at(-1)};
}
function canvasPoint(r,t) {
  // The cloth leaves the horizontal foxing shoulder steeply, rolls into the instep, then levels at the U opening.
  const xz=t**1.12, z=lerp(r.start.z,r.mouth[2],xz);
  const lower=lerp(r.start.y,r.mouth[1],t**.87);
  // One rounded, low crown across the entire forefoot. The common world-Z envelope keeps it transversely
  // convex through the toe, then sweeps up into the actual ankle opening only near the instep.
  const ceiling=.034+.020*sstep(.177,.145,z)+.059*sstep(.115,.080,z);
  const k=.012*sstep(0,.18,t), overlap=k>0?Math.max(0,k-Math.abs(ceiling-lower))/k:0;
  const y=Math.min(ceiling,lower)-overlap*overlap*k*.25;
  return v(lerp(r.start.x,r.mouth[0],xz),y,z);
}
function addCanvas(parts, segments, ring, base, topSteps, level) {
  function clothUV(samples,rows) {
    return (i,j)=>[samples[i%samples.length].u*3,rows[j]];
  }
  const outward=(p,out)=>out.set(0,.010,.009+(p.z-.009)*.26);
  const low = gridGeo(base.map(f=>ring.map(r=>canvasPoint(r,f*r.cut))),
    {outward, uv:clothUV(ring,base)});
  const counterTone=ring.map(({u})=>sstep(.30,.46,u)*sstep(.77,.65,u));
  const n=ring.length+1, shell=[low];
  parts.push({geo:low, mat:MC.twill, uv:true, dress:style=>{
    const colors=counterTone.map(f=>style.canvas.clone().lerp(style.heel,f));
    return (_,i)=>colors[(i%n)%ring.length];
  }});
  for (const {tag, samples} of segments) {
    const rows=topSteps.map(f=>samples.map(r=>canvasPoint(r,lerp(r.cut,1,f))));
    const geo=gridGeo(rows,{wrapU:false,outward,uv:clothUV(samples,topSteps)});
    const labels=tag==='canvas', elastic=tag==='elastic', cutCount=samples.length;
    // The rolled edge at the mouth is distinct from the broad slanted quarter panel behind the gore.
    shell.push(geo);
    parts.push({geo, ...(elastic?{elastic:true}:{}), mat:elastic?MC.webbing:MC.twill,
      dress:style=>{
        if(elastic)return WEB;
        if(!labels)return style.quarter;
        const colors=topSteps.map(f=>style.canvas.clone().lerp(style.cap,sstep(.57,.96,f)));
        return (_,i)=>colors[Math.floor(i/cutCount)];
      },uv:true});
  }
  // Turn over toward the actual ankle opening and down to a recessed insole, rather than put a cap above the foot.
  const lip=ring.map(({mouth})=>v(...mouth));
  const inner=lip.map(p=>v(p.x*.944,p.y-.001,p.z*.960));
  const rim=gridGeo([lip,inner],{outward:(p,out)=>out.set(p.x,p.y-1,p.z)});
  parts.push({geo:rim, mat:MC.twill, uv:true,
    dress:style=>(_,i)=>{const u=ring[(i%n)%ring.length].u;return (u<.18||u>.870)?style.cap:LINING;}});
  // Boundary positions are already identical. Weld normals only at touching canvas panels, not at the deliberately
  // rounded foxing/collar lip, to eliminate artefact lines around the matching material boundaries.
  const normalSeams=new Map();
  for(const {attributes:{position:p,normal:nrm}} of shell)for(let i=0;i<p.count;i++){
    const k=[p.getX(i),p.getY(i),p.getZ(i)].join(',');
    let row=normalSeams.get(k);
    if(!row){row=[];normalSeams.set(k,row);}
    row.push([nrm,i]);
  }
  const tmp=v(0,0,0);
  for(const rows of normalSeams.values())if(rows.length>1){
    const normal=v(0,0,0);
    for(const [a,i] of rows)normal.add(tmp.fromBufferAttribute(a,i));
    normal.normalize();
    for(const [a,i] of rows)a.setXYZ(i,normal.x,normal.y,normal.z);
  }
  const floor=inner.map(p=>v(p.x*.92,.022,p.z*.86));
  const liningRows=level===0?[inner,floor]:[inner,inner.map(p=>v(p.x*.98,p.y-.006,p.z*.982)),floor];
  const lining=gridGeo(liningRows, {
    poles:{end:v(0,.022,-.004)},outward:(p,out)=>out.set(p.x*1.8,.008,p.z*1.8)});
  parts.push({geo:lining, mat:MC.twill, uv:true,
    dress:()=>((_,i)=>i>=(liningRows.length-1)*n?INSOLE:LINING)});
  return {low,rim,lining};
}
function heelLabel(parts, level) {
  if(level < 3)return;
  // Small, flush rear foxing plaque, not a lateral decal or a game texture.
  const rows=[.14,.32,.51,.63].map(f=>[-.039,-.021,.021,.039].map(du=>{
    const p=solePoint(ringPoint(FOOTPRINT,.558+du),f);p.z-=.00075;return p;
  }));
  const geo=gridGeo(rows,{wrapU:false,outward:(p,out)=>out.set(0,p.y,0)});
  parts.push({geo, mat:MC.rubber, dress:style=>(_,i)=>(i===5||i===6||i===9||i===10)?style.label:style.rubber, uv:true, plaque:true});
}
function build(level) {
  const [count,base,topSteps]=LOD[level], ring=[], segments=[], parts=[];
  const at = u => {
    const flat = ringPoint(FOOTPRINT,u), mouth=ringPoint(MOUTH,u);
    // The rear quarter has a wide angled shell facing forward on each side, but a much thinner ring across the back.
    let cut=.81-.61*Math.max(sstep(.228,.295,u)*sstep(.43,.33,u),
      sstep(.657,.739,u)*sstep(.823,.77,u))-.18*sstep(.30,.45,u)*sstep(.76,.651,u);
    // The pale strip is glazing along a slanted access panel, not a deep triangular insert on the vamp.
    for(let i=0;i<SECTORS.length-1;i++)if(SECTORS[i][1]==='elastic'){
      const lo=SECTORS[i][0],hi=SECTORS[i+1][0];
      if(u>=lo&&u<=hi)cut-=.061*Math.sin(Math.PI*(u-lo)/(hi-lo));
    }
    // Preserve the forefoot break in the coarse tiers by moving existing rows, never inserting extra strips.
    if(level===0)cut-=.18*sstep(.117,.159,flat[1]);
    if(level===1)cut-=.085*sstep(.117,.159,flat[1]);
    return {u,flat,mouth,cut,start:solePoint(flat,1)};
  };
  for(let i=0;i<count.length;i++){
    const [lo,tag]=SECTORS[i],hi=SECTORS[i+1][0];
    const samples=Array.from({length:count[i]+1},(_,j)=>at(j===0?lo:j===count[i]?hi:lerp(lo,hi,j/count[i])));
    ring.push(...samples.slice(0,-1));segments.push({tag,samples});
  }
  const outsole=sole(parts,ring,level);
  const upper=addCanvas(parts,segments,ring,base,topSteps,level);
  heelLabel(parts,level);
  return {parts,shaft:false,seam:{side:outsole.side,plate:outsole.plate,lowerCanvas:upper.low,columns:ring.length+1}};
}

export function buildNamedSlipOns(level,outfitId) {
  const style=STYLE.get(outfitId);
  if(!style)return null;
  const lv=Math.max(0,Math.min(4,level|0)), key=lv*10+outfitId;
  if(!cache.has(key)){
    if(!topology.has(lv))topology.set(lv,build(lv));
    const base=topology.get(lv);
    // Two real finishes have precisely the same mesh; share each immutable position/UV/normal/index buffer.
    const parts=base.parts.map(({dress,...piece})=>({...piece,color:dress(style)}));
    cache.set(key,{...base,parts});
  }
  return cache.get(key);
}
