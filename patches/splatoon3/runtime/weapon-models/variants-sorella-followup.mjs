// Sorella-only finish, using the same V2 canopy profile as Splat Brella.
// Broad source-icon regions; exact logos and ink-mask boundary remain unqualified.
import { THREE, Pieces, M } from './kit.mjs';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MODELS, splatCanopyPanel, brellaFabric as fabric, foldBrellaCanopy } from './brellas.mjs';
// On alternating panels the stock V2 mesh has no seam. Cut its existing
// planar faces at the variant's .67 dye boundary instead of resampling the
// analytic roof. The two materials meet on the very same physical surface.
const SEAM=.67;
function splitPanel(map) {
 const nu=4,nv=2,count=(nu+1)*(nv+1), mesh=fabric(map,.02,1,0,1,nu,nv);
 const p=mesh.attributes.position, ix=mesh.index, sides=[[],[]];
 const vertex=i=>[.02+.98*Math.floor((i%count)/(nv+1))/nu,p.getX(i),p.getY(i),p.getZ(i)];
 const crossing=(a,b)=>{
  const t=(SEAM-a[0])/(b[0]-a[0]);
  return [SEAM,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t,a[3]+(b[3]-a[3])*t];
 };
 for(let j=0;j<ix.count;j+=3){
  const tri=[0,1,2].map(k=>vertex(ix.getX(j+k)));
  for(let side=0;side<2;side++){
   const poly=[];
   for(let k=0;k<3;k++){
    const a=tri[k],b=tri[(k+1)%3],inA=side===0?a[0]<=SEAM:a[0]>=SEAM,inB=side===0?b[0]<=SEAM:b[0]>=SEAM;
    if(inA)poly.push(a);
    if(inA!==inB)poly.push(crossing(a,b));
   }
   for(let k=1;k+1<poly.length;k++)for(const q of [poly[0],poly[k],poly[k+1]])sides[side].push(q[1],q[2],q[3]);
  }
 }
 mesh.dispose();
 return sides.map(pos=>{
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  return g;
 });
}

function subset(g, indices) {
 const out=new THREE.BufferGeometry(), ids=[],lookup=new Map(), ix=[];
 for(const id of indices){if(!lookup.has(id)){lookup.set(id,ids.length);ids.push(id);}ix.push(lookup.get(id));}
 for(const [name,a] of Object.entries(g.attributes)){
  const data=new a.array.constructor(ids.length*a.itemSize);
  ids.forEach((id,i)=>{for(let j=0;j<a.itemSize;j++)data[i*a.itemSize+j]=a.array[id*a.itemSize+j];});
  out.setAttribute(name,new THREE.BufferAttribute(data,a.itemSize,a.normalized));
 }
 out.setIndex(ix);return out;
}
const equal=(a,i,c)=>Math.abs(a.getX(i)-c.r)<1e-6&&Math.abs(a.getY(i)-c.g)<1e-6&&Math.abs(a.getZ(i)-c.b)<1e-6;
const base=MODELS['s3-shelter-normal'];
export const FOLLOWUP_MODELS=Object.freeze({Shelter_Normal_01:Object.freeze({
 ...base,baseId:'s3-shelter-normal',sourceRow:'Shelter_Normal_01',name:'Sorella Brella',
 sourceUrl:'https://github.com/Leanny/splat3/blob/7280ff9cde8bb1c5dcef46c700c326471584d2e6/images/weapon/Wst_Shelter_Normal_01.png',
 fidelity:'Broad black center, team-colored hem, yellow fittings; authored .67 radial boundary, source graphics pending.',
 build(d){
  d=base.build(d);
  const old=d.parts.canopy.src, inkOld=d.parts.canopyInk.src, col=old.attributes.color, mat=old.attributes.aMat;
  const rib=new THREE.Color('#333938'),black=new THREE.Color('#171a1c'),silverCap=new THREE.Color('#a6a9a2'),yellow=new THREE.Color('#f2ca24'),kept=[];
  for(let i=0;i<old.index.count;i+=3){
   const ids=[0,1,2].map(j=>old.index.getX(i+j));
   if(ids.every(v=>mat.getX(v)!==M.print&&(equal(col,v,rib)||equal(col,v,black)||equal(col,v,silverCap))))kept.push(...ids);
  }
  if(!kept.length)throw Error('Sorella source hardware binding absent');
  const hardware=subset(old,kept), fixed=new Pieces(), ink=new Pieces();
  const colors=hardware.attributes.color;
  for(let i=0;i<colors.count;i++)if(equal(colors,i,silverCap))colors.setXYZ(i,yellow.r,yellow.g,yellow.b);
  for(let k=0;k<8;k++){
   const map=splatCanopyPanel(k);
   const [center,hem]=k%2?splitPanel(map):[fabric(map,.02,SEAM,0,1,4,2),fabric(map,SEAM,1,0,1,2,2)];
   fixed.add(center,k%2?'#28292c':'#4a4945',M.satin);
   ink.add(hem,'#69cbb1',M.satin);
   // Pale register lines and the long sewn-maker panel seen on the dark cloth.
   const print=(u,t)=>{const p=map(u,t);p[2]-=.0022;return p;};
   if(k===1||k===5){
    for(const [u,v] of [[.32,.41],[.55,.61]])fixed.add(fabric(print,u,v,.18,.72,2,2,.0004),'#ccc9b7',M.print);
    for(const t of [.29,.58])fixed.add(fabric(print,.39,.56,t,t+.045,2,1,.0004),'#ece4c7',M.print);
   }
  }
  foldBrellaCanopy(fixed,.6,2.15);foldBrellaCanopy(ink,.6,2.15);
  const cloth=fixed.build(), combined=mergeGeometries([hardware,cloth],false);
  if(!combined)throw Error('Sorella native attribute mismatch');
  hardware.dispose();cloth.dispose();old.dispose();inkOld.dispose();
  d.parts.canopy.src=combined;d.parts.canopyInk.src=ink.build();
  const blue=new THREE.Color('#283bc1'),nozzle=new THREE.Color('#171a1c');
  for(const g of [d.body,d.parts.trigger.src]){
   const c=g.attributes.color.clone(),pos=g.attributes.position;
   for(let i=0;i<c.count;i++)if(equal(c,i,blue)||(equal(c,i,nozzle)&&pos.getZ(i)>.57))c.setXYZ(i,yellow.r,yellow.g,yellow.b);
   g.setAttribute('color',c);
  }
  return d;
 }
})});
