// Render-only construction on the underside of two existing solid decks. The
// steel bridge spans an open passage; the adjoining market is an older timber
// arcade on masonry. No posts in lanes, prints on walls, or new floor surfaces.
import * as THREE from 'three';

const STEEL = '#526c69', WEB = '#73938a', EDGE = '#bcad85', BEARING = '#4a5756';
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

export function bridgeTransferFrame(b, f) {
  const F=frame(f), len=F.w-.36, start=.18, pitch=len/6;
  b.scope(f.id+':transfer-frame','tidewater-gallery-frame',()=>{
    for(const v of [.26,F.d-.26]){
      // Six pierced steel cells span towards the actual pair of concrete
      // bearings below. Chamfered holes, a separate bottom flange and cross
      // beams create a readable silhouette rather than a solid dark stripe.
      const holes=[];
      for(let i=0;i<6;i++){
        const a=i*pitch+.20,e=(i+1)*pitch-.20,flip=i%2;
        const l=a+(flip?.05:.26),r=e-(flip?.26:.05);
        holes.push([[l+.14,-.16],[r-.15,-.16],[r,-.24],[e-.03,-.44],
          [e-.18,-.50],[a+.17,-.50],[a+.04,-.43],[l,-.23]]);
      }
      plate(b,F,'metal',WEB,start,0,v,[[0,-.08],[len,-.08],[len,-.56],[0,-.56]],.17,holes);
      box(b,F,'metal',STEEL,F.w/2,-.055,v,len,.11,.43);
      box(b,F,'metal',EDGE,F.w/2,-.585,v,len,.088,.36);
      // Bearings land on the existing central pier walls at u=8..12. Do
      // not invent a support or paint over the fish on either broad face.
      for(const u of [8.28,11.70]){
        box(b,F,'metal',BEARING,u,-.54,v,.55,.36,.45);
        box(b,F,'metal',STEEL,u,-.66,v,.69,.092,.47);
      }
      for(const u of [start+2*pitch,start+4*pitch]){
        box(b,F,'metal',STEEL,u,-.31,v,.16,.49,.24);
      }
    }
    for(let i=1;i<6;i++){
      const u=start+i*pitch;
      // Transverse floor beams terminate inside the two deep chords. Clear
      // the pendant service run in the centre; no art spans the adjoining grate.
      box(b,F,'metal',BEARING,u,-.13,F.d/2,.16,.26,F.d-.57);
      box(b,F,'metal',WEB,u,-.245,F.d/2,.26,.065,F.d-.60);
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
