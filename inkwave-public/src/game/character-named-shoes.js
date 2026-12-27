import {buildNamedSlipOns} from './character-named-slip-ons.js';
import {buildNamedHighTops} from './character-named-high-tops.js';
import {buildNamedMotoBoots} from './character-named-moto-boots.js';
import {buildNamedLoTops} from './character-named-lo-tops.js';
import {buildNamedTrainers} from './character-named-trainers.js';
// Newly-authored footwear for named wardrobe entries. No wardrobe prototype
// mesh, old last, stock image, or builder geometry is an input to this module.
import * as THREE from 'three';
import { REST, gridGeo, sstep, lerp } from './character-geo.js';
import { CS, MC, PART } from './character-mats.js';

const tau = 2 * Math.PI;
const v = (x=0,y=0,z=0) => new THREE.Vector3(x,y,z);
const col = x => new THREE.Color(x);
const cl = m => [PART.none,m,0];
const power = (x,n) => Math.sign(x) * Math.pow(Math.abs(x),n);
const LEATHER = col('#262522'), INNER = col('#32271e'), STITCH = col('#635244');
const DARK = col('#171614'), WELT = col('#c17a50'), HEEL = col('#9d512e'), BAND = col('#2d2a24'), TAB = col('#3a3228'), BUCKLE = col('#cec3a0');

// Rear-to-front transverse stations measured against our own foot rest frame.
// [lengthwise z, medial width, lateral width, welt height, crown]
const ENGINEER = [
  [-.091,.009,.009,.033,.065],
  [-.081,.033,.034,.035,.075],
  [-.058,.045,.045,.035,.090],
  [-.029,.047,.050,.030,.101],
  [ .002,.049,.053,.024,.106],
  [ .036,.050,.055,.020,.096],
  [ .072,.054,.059,.019,.078],
  [ .111,.055,.061,.020,.064],
  [ .142,.054,.058,.023,.063],
  [ .163,.044,.049,.027,.059],
  [ .174,.032,.035,.031,.054],
  [ .180,.015,.018,.032,.050],
  [ .183,.002,.003,.033,.043],
];
const HEEL_PLAN = [[-.093,.012,.013],[-.085,.034,.035],[-.071,.040,.042],[-.049,.042,.043],[-.026,.041,.043],[-.021,.033,.036]];
const FIT = [ [6,8], [12,13], [14,15], [22,22], [27,28] ];

function sampled(table,n) {
  return Array.from({length:n+1},(_,i)=>{
    const f=(i/n)*(table.length-1),j=Math.min(table.length-2,Math.floor(f)),t=f-j;
    return table[j].map((a,k)=>lerp(a,table[j+1][k],t));
  });
}

function boundary(rows) {
  // Use a single unwrapped contour to generate both the sole side and its
  // tread plate. They intentionally have distinct normals and matching edges.
  return rows.map(([z,a,b,y])=>[b,z,y]).concat(rows.slice().reverse().map(([z,a,b,y])=>[-a,z,y]));
}

function deckBase(z) {
  return .0116*sstep(.020,-.083,z)+.0065*sstep(.004,-.043,z)*sstep(-.078,-.048,z)
    +.0094*sstep(.119,.177,z);
}
function aroundLoop(loop, fn) {return loop.map((p,i)=>fn(p,i));}
function away(z,y) {return (_,out)=>out.set(0,y,z);}
function wallHint(p,out) {return out.set(0,p.y,.041);}

function soleUpper(parts, stations, lv) {
  const contour = boundary(stations);
  const shoulder = (f,p,margin=0) => {
    const [x,z,top]=p;
    const base=deckBase(z);
    return v(x*(1.025+(f===0 ? -.02 : .012))+Math.sign(x)*margin,
      lerp(base,top,f),z+Math.sign(z-.041)*margin*.6);
  };
  const sideF=lv===0?[0,.62,1]:[0,.31,.51,.58,.66,.76,1];
  const sideColor=lv===0?[DARK,WELT,DARK]:[DARK,DARK,DARK,WELT,WELT,DARK,DARK];
  const sideRows=sideF.map(f=>aroundLoop(contour,p=>shoulder(f,p)));
  const side=gridGeo(sideRows,{wrapU:true,outward:wallHint});
  const columns = contour.length+1;
  parts.push({geo:side,color:(_,i)=>sideColor[Math.min(sideF.length-1,Math.floor(i/columns))],mat:MC.rubber});
  const plateRows=[.32,.68].map(r=>aroundLoop(contour,p=>{
    const edge=shoulder(0,p),z=.041+(edge.z-.041)*r;
    return v(edge.x*r,deckBase(z),z);
  }));
  plateRows.push(sideRows[0]);
  const plate=gridGeo(plateRows,{wrapU:true,poles:{start:v(0,deckBase(.041),.041)},
    outward:(p,out)=>out.set(p.x,p.y+1,p.z),uv:(i,j)=>{ const p=plateRows[j][i%contour.length];return [p.x,p.z]; }});
  parts.push({geo:plate,color:DARK,mat:MC.rubber,plate:true});
  return {plate, side, columns};
}

function heelStack(parts,lv) {
  const zRows=sampled(HEEL_PLAN, lv<=1?4:lv===2?6:8);
  const loop=boundary(zRows),c=loop.length+1;
  const levels=lv===0?[[0,.94,DARK],[.022,1,DARK]]:
    [[0,.94,DARK],[.0028,1,DARK],[.005,1,HEEL],[.0128,1,HEEL],[.0155,1,DARK],[.022,1,DARK]];
  const rows=levels.map(([y,k])=>aroundLoop(loop,([x,z])=>v(x*k,y,-.055+(z+.055)*k)));
  const heel=gridGeo(rows,{wrapU:true,poles:{start:v(0,0,-.055),end:v(0,.022,-.055)},outward:away(-.055,.011)});
  parts.push({geo:heel,color:(_,i)=>levels[Math.min(levels.length-1,Math.floor(i/c))][2],mat:MC.rubber});
}

// One continuous exterior: the same authored contour runs from the welt
// to the ankle and on to the rim. No overlapping rear dome or ghost cuff.
function shellFor(sections) {
  const ring=boundary(sections).map(([x,z,y])=>({x,z,y,angle:Math.atan2(x/.055,(z-.040)/.137)}));
  const order=ring.slice().sort((a,b)=>a.angle-b.angle);
  const a0=order[0],a1=order.at(-1);
  const cycle=[{...a1,angle:a1.angle-tau},...order,{...a0,angle:a0.angle+tau}];
  const shell=(b,t)=>{
    const phi=b.angle,c=Math.cos(phi),sn=Math.sin(phi),front=Math.max(0,c),rear=Math.max(0,-c);
    const ankle=v(.0458*power(sn,.89),.117+.004*rear-.004*front,-.011+(.050+(c>=0?.004:0))*power(c,.85));
    if(t>1){
      const f=Math.min(1,t-1),mid=sstep(0,1,f), cuff=.227-.0027*c;
      // Upright rear quarter in the boot frame; its weight blends up to
      // the shin. Do not lean the authored sleeve to match a single pose.
      return v(lerp(ankle.x,(.0473-.0023*Math.sin(Math.PI*f))*power(sn,.9),f),
        lerp(ankle.y,cuff,f),
        lerp(ankle.z,.0135+(.046+(c>0?.005:-.004))*power(c,.9),mid));
    }
    const y=b.y-.0008;
    const p0=v(b.x*1.006,y,b.z);
    // Keep the outer shoe wall up through the end of the toe instead of
    // lowering the entire body along one cone. Heel contour follows the
    // staged undercut, ankle then runs directly into the same shell.
    const p1=v(b.x*1.11,y+.039+.012*front,b.z+.003*front-.003*rear);
    const p2=v(lerp(ankle.x,b.x,.32),.083+.015*rear+.003*front,
      lerp(ankle.z,b.z, .33+.10*front));
    const k=1-t;
    return p0.multiplyScalar(k*k*k).addScaledVector(p1,3*k*k*t).addScaledVector(p2,3*k*t*t).addScaledVector(ankle,t*t*t);
  };
  const at=(phi,t)=>{
    const angle=Math.atan2(Math.sin(phi),Math.cos(phi));
    let j=0;while(j<cycle.length-2&&cycle[j+1].angle<angle)j++;
    const a=cycle[j],b=cycle[j+1],f=(angle-a.angle)/(b.angle-a.angle);
    return shell({x:lerp(a.x,b.x,f), z:lerp(a.z,b.z,f), y:lerp(a.y,b.y,f), angle},t);
  };
  const surface=(phi,t,lift)=>{
    const p=at(phi,t);
    if(lift){
      const tangent=at(phi+.015,t).sub(at(phi-.015,t)),vertical=at(phi,t+.012).sub(at(phi,t-.012));
      const N=v().crossVectors(tangent,vertical).normalize();
      if(N.dot(v(p.x,0,p.z-.014))<0)N.negate();
      p.addScaledVector(N,lift);
    }
    return p;
  };
  return {ring,shell,surface};
}

function outerUpper(parts,form,lv) {
  const ts=lv===0?[0,.28,.52,.76,1,1.46,2]:lv<3?[0,.13,.27,.43,.60,.80,1,1.25,1.48,1.76,2]:
    [0,.065,.14,.23,.32,.41,.51,.62,.74,.87,1,1.15,1.31,1.47,1.65,1.82,1.93,2];
  const rows=ts.map(t=>form.ring.map(b=>form.shell(b,t)));
  const cuff=rows.at(-1);
  // Real return inside the open collar. At the lower, concealed edge it
  // lands inside the skin envelope; no fill across the visible opening.
  const liningRows=[cuff,cuff.map(p=>v(p.x*.925,p.y-.002,.0135+(p.z-.0135)*.92))];
  if(lv>0)liningRows.push(cuff.map(p=>v(p.x*.84,p.y-.019,.0160+(p.z-.0135)*.84)));
  liningRows.push(cuff.map(p=>v(p.x*.62,p.y-.036,.018+(p.z-.0135)*.62)));
  parts.push({geo:gridGeo(rows,{wrapU:true,outward:(p,out)=>out.set(0,Math.min(p.y-.006,.125),-.002)}),color:LEATHER,mat:MC.leather});
  parts.push({geo:gridGeo(liningRows,{wrapU:true,outward:(p,out)=>out.set(1.8*p.x,p.y-.009,.0135+(p.z-.0135)*1.8)}),color:INNER,mat:MC.mesh});
}

function quarterSeam(parts,form,lv) {
  if(lv<2)return;
  for(const sign of [-1,1]){
    const n=lv===2?8:16;
    const rows=Array.from({length:3},(_,j)=>Array.from({length:n+1},(_,i)=>{
      const u=i/n, a=sign*lerp(1.31,Math.PI,u);
      const hi=.51+.22*Math.sin(Math.PI*u);
      return form.surface(a,hi+(.013*j-.013),.002);
    }));
    parts.push({geo:gridGeo(rows,{wrapU:false,outward:(p,out)=>out.set(0,p.y,-.002)}),color:STITCH,mat:MC.mesh});
  }
}

function metalFrame(parts, center, x, y, lower, lv) {
  const n=v().crossVectors(x,y).normalize();
  const tx=x.clone().normalize(), ty=v().crossVectors(n,tx).normalize();
  const tilt=lower?-.48:.04, c=Math.cos(tilt),s=Math.sin(tilt);
  const i=tx.clone().multiplyScalar(c).addScaledVector(ty,s);
  const j=ty.clone().multiplyScalar(c).addScaledVector(tx,-s);
  const m = new THREE.Matrix4().makeBasis(i,j,n).setPosition(center);
  const a=lower?.0305:.020,b=lower?.028:.017,w=lower?.0035:.0026,th=.0033;
  if(lv<3){
    // At game distance keep the identical full front, opening and visible
    // pin, but not four complete underlying cuboids or their hidden faces.
    const face=new THREE.Shape();
    face.moveTo(-a/2,-b/2);face.lineTo(a/2,-b/2);face.lineTo(a/2,b/2);face.lineTo(-a/2,b/2);face.closePath();
    const window=new THREE.Path(),r=a/2-w,h=b/2-w;
    window.moveTo(-r,-h);window.lineTo(-r,h);window.lineTo(r,h);window.lineTo(r,-h);window.closePath();
    face.holes.push(window);
    const shade=new THREE.ShapeGeometry(face,1).translate(0,0,th/2).applyMatrix4(m);
    const pin=new THREE.PlaneGeometry(.0014,b-2*w).translate(.0008,0,th/2).applyMatrix4(m);
    parts.push({geo:shade,color:BUCKLE,mat:MC.plastic},{geo:pin,color:BUCKLE,mat:MC.plastic});
    return;
  }
  for(const [cx,cy,sx,sy] of [[0,(b-w)*.5,a,w],[0,-(b-w)*.5,a,w],[(a-w)*.5,0,w,b-2*w],[-(a-w)*.5,0,w,b-2*w],[.0008,0,.0014,b-2*w]]){
    const g = new THREE.BoxGeometry(sx,sy,th);
    const normal=g.getAttribute('normal');
    const v3=i=>cl(normal.getZ(i)>.5 ? MC.plastic : MC.metal);
    const classes = Uint8Array.from({length:normal.count},(_,i)=>v3(i)[1]);
    const geo=g.translate(cx,cy,0).applyMatrix4(m);
    // Brushed face has a little diffuse light while the visible edges
    // retain metal highlights in the same existing cloth shader.
    parts.push({geo,color:BUCKLE,mat:MC.metal,classes});
  }
}

function straps(parts,form,n,lv) {
  for(const lower of [true,false]){
    const phMax=lower?2.27:Math.PI;
    const phis=Array.from({length:n+(lower?1:0)},(_,i)=>-phMax+2*phMax*i/n);
    const line = ph => lower?.755-.210*Math.cos(ph)+.044*Math.sin(ph)**2:1.73-.018*Math.cos(ph);
    const half=lower?.105:.066, dist=lower?.0032:.0023;
    const rows=[-1,-.84,.84,1].map((f,j)=>phis.map(ph=>form.surface(ph,line(ph)+f*half,dist-(j===0||j===3?.0008:0))));
    parts.push({geo:gridGeo(rows,{wrapU:!lower,outward:(p,out)=>out.set(0,p.y,-.012)}),color:BAND,mat:MC.leather});
    const ph=lower?1.07:1.25, t=line(ph);
    const tabHalf = lower?.118:.091, tabWidth=lower?.202:.175;
    const tab = [-1,1].map(v0=>Array.from({length:5},(_,i)=>{
      const u=i/4,a = ph-tabWidth+2*tabWidth*u;
      const t0=line(a)+v0*tabHalf*(1-.12*Math.abs(u-.5)*2);
      return form.surface(a,t0,dist+.0011);
    }));
    parts.push({geo:gridGeo(tab,{wrapU:false,outward:(p,out)=>out.set(0,p.y,-.012)}),color:TAB,mat:MC.leather});
    const center=form.surface(ph,t,dist+.0035);
    const tangent=form.surface(ph+.016,t,dist).sub(form.surface(ph-.016,t,dist));
    const rise=form.surface(ph,t+.012,dist).sub(form.surface(ph,t-.012,dist));
    if(v().crossVectors(tangent,rise).dot(v(center.x,0,center.z+.009))<0)tangent.negate();
    metalFrame(parts,center,tangent,rise,lower,lv);
  }
  if(lv>1){
    const ts=[1.05,1.20,1.37,1.60,1.79,1.98];
    for(const a of [-1,1]){
      const rows=ts.map(t=>[-.025,.025].map(d=>form.surface(Math.PI+a*.27+d,t,.0012)));
      parts.push({geo:gridGeo(rows,{wrapU:false,outward:(p,out)=>out.set(0,p.y,-.006)}),color:STITCH,mat:MC.leather});
    }
  }
}

const bootCache=new Map();
export function engineerShoeParts(lv) {
  if(!bootCache.has(lv)){
    const [m,a]=FIT[lv], sections=sampled(ENGINEER,m), parts=[], form=shellFor(sections);
    const seam=soleUpper(parts,sections,lv);
    heelStack(parts,lv);
    outerUpper(parts,form,lv);
    if(lv>0)straps(parts,form,a,lv);
    quarterSeam(parts,form,lv);
    bootCache.set(lv,{parts,seam});
  }
  return bootCache.get(lv);
}

// Explicit binding for the ten existing outfit IDs. The body, outfit
// metadata, socks, save keys and gameplay slots are left to their owners.
const recipes=new Map();
export function namedShoeRecipe(level,outfit) {
 const lv=Math.max(0,Math.min(4,level|0));
 const id=((outfit|0)%10+10)%10, key=id*5+lv;
 let recipe=recipes.get(key);
 if(!recipe){
  if(id===5) recipe={...engineerShoeParts(lv),shaft:true};
  else recipe=buildNamedMotoBoots(lv,id)??buildNamedLoTops(lv,id)??buildNamedTrainers(lv,id)??buildNamedSlipOns(lv,id)??buildNamedHighTops(lv,id);
  if(!recipe)throw new Error('Missing named shoe for outfit '+id);
  recipes.set(key,recipe);
 }
 return recipe;
}

export function attachNamedShoes(B,recipe) {
  if(!recipe)return false;
  const {parts,shaft}=recipe;
  for(const [name,sign] of [['L',1],['R',-1]]){
    const f=REST['foot'+name];
    for(const {geo,mat,color,part,plate,classes} of parts)B.add(geo,{
      ex:CS.white, v3:classes?(_,i)=>[part??PART.none,classes[i],0]:[part??(plate?PART.outsole:PART.none),mat,0],
      color,uv:!!geo.attributes.uv,flipWinding:sign<0,
      readTransform:(p,n)=>{p.x=Math.fround(sign*p.x+f.x);p.z=Math.fround(p.z+f.z);n.x*=sign;},
      weights:(p)=>{
        const zl=p.z-f.z,w=sstep(.056,.092,zl)*sstep(.10,.06,p.y);
        if(!shaft)return [['toe'+name,w],['foot'+name,1-w]];
        const up=sstep(.098,.146,p.y);
        return [['toe'+name,w*(1-up)],['foot'+name,(1-w)*(1-up)],['shin'+name,up]];
      },
    });
  }
  return true;
}
