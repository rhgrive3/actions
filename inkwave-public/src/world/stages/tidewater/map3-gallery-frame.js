// Render-only construction on the underside of two existing solid decks. The
// steel bridge spans an open passage; the adjoining market is an older timber
// arcade on masonry. No posts in lanes, prints on walls, or new floor surfaces.
import * as THREE from 'three';

const STEEL = '#526c69', WEB = '#73938a', BEARING = '#4a5756';
const WOOD = '#a57e57', END = '#ca9d6d', JOIST = '#7f6955';

// Coordinate frame starts at the outer approach on each mirrored half. u,v
// measure real distances along the deck; y below is always relative to the
// existing ceiling. Reusing its extent keeps the grate and open end clear.
function frame(f) {
  const [x0,x1,z0,z1]=f.rect, s=f.id.startsWith('A_')?1:-1;
  const x=u=>s>0?x0+u:x1-u, z=v=>s>0?z0+v:z1-v, y=h=>f.bottom+h;
  return {x,y,z,s,w:x1-x0,d:z1-z0};
}
function box(b,F,mat,col,u,h,v,w,hh,d) {
  b.box(mat,col,F.x(u),F.y(h),F.z(v),w,hh,d);
}
function shape(points) {
  const p=new THREE.Shape();p.moveTo(...points[0]);
  for(const pt of points.slice(1))p.lineTo(...pt);p.closePath();return p;
}
// Solid webs, with true openings and visible cut edges. Artwork on a plane
// cannot show their thickness when seen obliquely against the brighter basin.
function plate(b,F,mat,col,u,h,v,points,depth,holes=[]) {
  const section=shape(points);
  for(const hole of holes)section.holes.push(shape(hole));
  const g=new THREE.ExtrudeGeometry(section,{depth,bevelEnabled:false,steps:1,curveSegments:1});
  g.translate(0,0,-depth/2);
  b.add(mat,g,col,[F.x(u),F.y(h),F.z(v)],[1,1,1],[0,F.s>0?0:Math.PI,0]);g.dispose();
}

const PETROL = '#365962', COPPER = '#bb704b', BRASS = '#e1b46e';

// Give each existing bridge member a pleated, tapered steel section. The
// low end of each casting points to its abutment on both banks. All folds
// fit inside the existing member box; the windows and end drops stay open.
export function marketArchRib(b, p) {
  const [x, y, z] = p.center;
  if (p.kind === 'post') {
    b.box('metal', PETROL, x, y, z, .17, .69, .17);
    b.box('metal', BRASS, x, p.a0[1]+.065, z, .188, .17, .188);
    return;
  }
  if (p.rail) {
    b.beam('metal', PETROL, p.a0, p.a1, p.radius*1.5);
    return;
  }
  const [toe, head] = p.a0[1] < p.a1[1] ? [p.a0,p.a1] : [p.a1,p.a0];
  const run = head[0]-toe[0], rise = head[1]-toe[1];
  // Dark fin below a narrower cap. Vary the flange at the two hinges,
  // not by world X, so either approach sees the same sequence of pieces.
  if (rise > .18) {
    const fin = shape([[0,0],[.30*run,-.048],[.52*run,.07*rise],
      [run,rise-.038],[run,rise],[0,.04]]);
    const g = new THREE.ExtrudeGeometry(fin, {depth:.097,bevelEnabled:false});
    b.add('metal',g,PETROL,[toe[0],toe[1],z-.0485]);g.dispose();
  }
  // Alternate overlapping cap depths to avoid coplanar side faces.
  const depth = p.insetCap ? .14 : .15;
  b.beam('metal', rise < .18 ? BRASS : COPPER, toe, head, .15, depth);
}

// Recessed copper panels between the existing yellow lip and the new
// running girder. All hardware stays on the 0.6-deep solid slab.
export function marketDeckEdge(b, cx, cz, yaw, length, bottom) {
  b.box('metal',PETROL,cx,bottom+.21,cz,length,.409,.022,yaw);
  const n=Math.round(length/2), pitch=length/n;
  for(let i=0;i<n;i++){
    const t=(i+.5)*pitch-length/2;
    const x=cx+t*Math.cos(yaw), z=cz-t*Math.sin(yaw);
    b.box('metal',i===0 || i===n-1 ? BRASS : COPPER,x,bottom+.259,z,pitch-.13,.244,.038,yaw);
  }
}

export function bridgeTransferFrame(b, f) {
  const F=frame(f), start=.30;
  b.scope(f.id+':transfer-frame','tidewater-gallery-frame',()=>{
    for(const v of [.26,F.d-.26]){
      // Separate spans, not a single ribbon through the pier. The long
      // gallery and the short cantilever spring from opposite pier edges.
      // Their lower flanges sweep up into the soffit at midspan, and the
      // web openings follow the haunch so the water and sky show through.
      for(const [from,to] of [[start,8.25],[11.75,F.w-start]]){
        const len=to-from;
        const chord=[[0,-.52],[.12,-.435],[.30,-.299],[.50,-.245],
          [.70,-.299],[.88,-.435],[1,-.52]].map(([u,h])=>[u*len,h]);
        const holes=[false,true].map(mirror=>[[.028,-.13],[.40,-.13],
          [.36,-.195],[.037,-.409],[.028,-.395]].map(([u,h])=>[(mirror?1-u:u)*len,h]));
        plate(b,F,'metal',PETROL,from,0,v,[[0,-.08],...chord,[len,-.08]],.115,holes);
        const lip=chord.map(([u,h])=>[u,h+.070]).reverse();
        plate(b,F,'metal',COPPER,from+.012,-.014,v,
          [...chord,...lip].map(([u,h])=>[u*(1-.024/len),h]),.16);
        box(b,F,'metal',PETROL,from+len*.5,-.058,v,len-.02,.115,.377);
        box(b,F,'metal',BRASS,from+len*.5,-.153,v,.24,.25,.197);
      }
    }
    // Keep the ties flush with the ceiling: on a steep downward view
    // through a jump the camera can follow the ceiling over this lane.
    // The central power run and adjoining grate remain uncovered.
    for(const u of [1.2,4.21,7.2,12.24,13.78,15.30]){
      box(b,F,'metal',PETROL,u,-.025,F.d/2,.245,.033,F.d-.54);
      box(b,F,'metal',BRASS,u,-.049,F.d/2,.106,.019,F.d-.59);
    }
  });
}

// The low market street was a lane under a 4.2 ceiling; lowering the basin
// (map3-basin-level.js) raised that to 5.2, so the bound below only gets
// looser. For the 4.2 case: the follow camera
// (pivot 1.85, boom 4.5; squid 1.3 and 4.1) only reaches that ceiling when it
// looks at least ~29 degrees down, and the lens clamp can leave it ~0.02 under
// it. Past the 0.15 near plane its centre ray has then dropped at least
// ~0.09. Every piece of this frame stays inside that band under the deck, so
// it cannot cover the reticle's floor target (review 4872105535: beams 0.5
// deep hid the paint point that the aim ray really hit).
export const MARKET_COFFER_DEPTH = .09;

export function marketCofferFrame(b, f) {
  const F=frame(f);
  // The outer foundation and inner partition are part of the authored real
  // arcade. Shallow transverse oak joists bear on them; flat iron haunch
  // straps, not hanging knees, take the outer beam ends. No waist-height
  // column, fake doorway or hidden blocking wall.
  b.scope(f.id+':coffer-frame','tidewater-gallery-frame',()=>{
    const partition=6.40; // inside face of the continuous partition on both halves
    for(const u of [1.62,partition-.10,F.w-.30]) {
      box(b,F,'wood',JOIST,u,-.0375,F.d/2,.36,.075,F.d-.38);
      box(b,F,'wood',END,u,-.08,F.d/2,.40,.01,F.d-.42);
    }
    const strap=[[0,-.012],[2.64,-.012],[2.64,-.03],[1.99,-.034],[1.49,-.044],
      [.99,-.056],[.64,-.068],[.34,-.078],[0,-.078]];
    for(const v of [1.38,F.d*.5,F.d-2.0]) {
      box(b,F,'wood',WOOD,F.w/2,-.044,v,F.w-.44,.088,.38);
      // Dark binding ends and stepped tenons still read from the street.
      box(b,F,'metal',STEEL,F.w-.40,-.0445,v,.14,.089,.405);
      box(b,F,'metal',STEEL,partition+.18,-.042,v,.17,.084,.405);
      box(b,F,'wood',END,F.w-.205,-.04,v,.034,.07,.30);
      plate(b,F,'metal',WEB,partition-.035,0,v,strap,.21);
      plate(b,F,'metal',BEARING,partition-.035,0,v+.005,
        [[0,-.062],[.19,-.062],[.19,-.09],[0,-.09]],.29);
    }
    // Three short runs of boards in each bay, not a continuous screen over
    // the roof. Their steps in depth let the low camera see the coffers.
    for(const u of [2.65,4.40,7.60,9.47,10.52])
      box(b,F,'wood',u<6?WOOD:END,u,-.038,F.d/2,.19,.072,F.d-.43);
  });
}
