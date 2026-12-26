// SplatNet 3 surface and accessory references, redrawn procedurally. All
// authored meshes append to the existing opaque body; no sockets/materials
// move, no image or ROM asset is embedded, and the gameplay registry is untouched.
import { THREE, Pieces, M, slab, zlathe, ring } from './kit.mjs';

function append(d,p) {
  p.list.unshift(d.body);
  d.body=p.build();
  return d;
}
/** Single-sided flat print: no unseen side-wall triangles or material bucket. */
export function sidePrintGeometry(path,side,x) {
  const s = new THREE.Shape(path.map(([z,y]) => new THREE.Vector2(-side*z,y)));
  return new THREE.ShapeGeometry(s,1).rotateY(side*Math.PI/2).translate(x,0,0);
}
function glyph(p,side,face,z,y,path,col) {
  p.add(sidePrintGeometry(path.map(([a,b])=>[z+a,y+b]),side,side*face),col,M.print);
}
// Deco decoration is molded on the receiver and, on the Pro, on the barrel.
export function rapidDecoMarks(d,pro=false) {
  const p=new Pieces(),arrow=[[-1,-.715],[-.31,-.38],[.02,0],[-.31,.38],[-1,.715],[-.79,.92],[.05,.60],[.68,0],[.05,-.60],[-.79,-.92]];
  function put(side,face,z,y,r,angle=0) {
    const c=Math.cos(angle),s=Math.sin(angle);
    const shape=(k)=>arrow.map(([a,b])=>[(a*c-b*s)*r*k,(a*s+b*c)*r*k]);
    glyph(p,side,face,z,y,shape(1),'#191b2a');
    glyph(p,side,face+.00065,z,y,shape(.78),'#ffdb4d');
  }
  for(const side of [-1,1]){
    // The two rebuilds place the folded receiver outboard of the catalogue
    // decals' old planes. Use the coplanar upper strips away from the ribs.
    const upper=pro ? [[.092,.187],[.126,.199],[.160,.205]] : [[.104,.208],[.144,.210],[.184,.217]];
    for(const [z,y] of upper)put(side,pro ? .0411:.0406,z,y,pro ? .016:.018,.10);
    // Only the short Deco has signs on the blue side apron. R Elite Deco
    // leaves this panel plain and has a separate signed barrel.
    if(!pro)for(const [z,y] of [[.082,.068],[.113,.111]])put(side,.04765,z,y,.014,.88);
    if(pro)for(let i=0;i<2;i++){
      const z=.318+i*.036;
      p.add(slab([[z-.019,.171],[z+.015,.171],[z+.018,.197],[z-.019,.198]],.0025,side*.023,
        .00055,[],1),'#30379f',M.satin);
      put(side,.0247,z,.185,.016);
    }
  }
  return append(d,p);
}
export function clashNeoMark(d){
  const p=new Pieces();
  const mark=[[-.014,.013],[-.009,.017],[.006,.006],[.013,-.012],[.005,-.013],[-.000,-.005]];
  // Under the lowest cartridge, on the backed armor at the stock camera.
  const rear=mark.map(([z,y])=>[z*.8,y*.8]);
  for(const side of [-1,1])glyph(p,side,.041,-.061,.103,rear,'#f5e8ca');
  // A smaller badge sits ABOVE the oval socket on the cast front, not on
  // the silver bevel or inside the aperture.
  const front=new THREE.Shape(mark.map(([x,y])=>new THREE.Vector2(.67*x,.152+.80*y)));
  p.add(new THREE.ShapeGeometry(front,1).translate(.010,0,d.muzzle.z-.0062),'#f5e8ca',M.print);
  return append(d,p);
}
export function customJetMark(d){
  const p=new Pieces(),hex0=[[-.042,-.020],[-.024,-.028],[.030,-.025],[.043,-.015],[.043,.015],[.029,.026],[-.026,.026],[-.042,.015]];
  const hex=hex0.map(([a,b])=>[a*1.47,b*1.34]);
  for(const side of [-1,1]){
    glyph(p,side,.045,-.018,-.098,hex,'#2a4193');
    glyph(p,side,.046,-.018,-.098,hex.map(([z,y])=>[z*.88,y*.83]),'#f4d62a');
    for(let i=0;i<5;i++) {
      const z=-.061+.020*i;
      glyph(p,side,.047,z,-.092,[[-.004,-.012],[.009,-.012],[.009,.003],[.003,.003],[.003,.010],[-.004,.010]],'#293c76');
    }
  }
  return append(d,p);
}
export function cobraJetCrown(d){
  const p=new Pieces(),z=d.muzzle.z,y=d.muzzle.y;
  p.add(zlathe([[.017,z-.105],[.023,z-.105],[.026,z-.092],[.026,z-.055],[.026,z-.029],
    [.020,z-.020],[.012,z-.020],[.012,z-.034],[.017,z-.055],[.017,z-.105]],0,y,0,14),'#343435',M.satin);
  p.add(ring(.026,.0022,0,y,z-.058,'z',3,14),'#b46945',M.metal);
  p.add(ring(.0249,.0014,0,y,z-.020,'z',3,14),'#6c7470',M.metal);
  for(const sx of [-1,1]) {
    p.add(slab([[z-.058,y-.013],[z-.026,y-.028],[z-.012,y-.042],[z-.029,y-.039],[z-.048,y-.027]],
      .005,sx*.021,.00075,[],2),'#a8aca4',M.metal);
    glyph(p,sx,.045,-.038,-.101,[[-.042,-.013],[.040,-.013],[.040,.016],[-.041,.016]],'#231b1b');
    glyph(p,sx,.046,-.038,-.101,[[-.028,-.007],[.025,.009],[.032,.007],[.018,.002],[.031,-.005],[.023,-.007],[.009,-.002],[-.021,-.011]],'#e58c63');
  }
  return append(d,p);
}

/** Small painted strokes on the WNT-R receiver; the tag and grips stay native. */
export function rapidWntMark(d) {
  const p=new Pieces();
  for(const side of [-1,1])for(let j=0;j<4;j++){
    const z=.096+j*.020,y=.200+j*.0027;
    glyph(p,side,.04105,z,y,[[-.012,-.005],[-.010,-.008],[.005,.004],[.011,.009],[.001,.006],[.002,.002]],'#cdd2bf');
  }
  return append(d,p);
}
