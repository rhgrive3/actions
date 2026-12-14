// Kelpline's passenger and working-waterfront details. These are static skins
// on existing solid objects, or props on the separated exterior quay. Nothing
// here changes the playable floor, colliders, navigation or paint surfaces.
import * as THREE from 'three';
import { islandWeatherBelt, pumpHousing } from './kelpline/map3-freight-facades.js';

const TAU = Math.PI * 2;
const INK = '#374f57', CREAM = '#ede4cf', TIMBER = '#b18762', RUST = '#ae775d';
const HEADER_ASPECT = 222 / 34;
const GANTRY = Object.freeze({
  steel: '#b3472e', cap: '#cc5837', brace: '#a34835', collar: '#563b35',
  dark: '#33444a', blue: '#4a777d', pale: '#ded4ad', zinc: '#8f9d97',
});

function face(o, side) {
  const [x0, x1, z0, z1] = o.rect, yaw = side * Math.PI / 2;
  const base = side === 0 ? [(x0 + x1) / 2, o.y0, z1]
    : side === 1 ? [x1, o.y0, (z0 + z1) / 2]
      : side === 2 ? [(x0 + x1) / 2, o.y0, z0] : [x0, o.y0, (z0 + z1) / 2];
  return { yaw, width: side % 2 ? z1 - z0 : x1 - x0, height: o.y1 - o.y0,
    at(x, y, depth = 0.028) {
      return [base[0] + x * Math.cos(yaw) + depth * Math.sin(yaw), base[1] + y,
        base[2] - x * Math.sin(yaw) + depth * Math.cos(yaw)];
    },
  };
}

function label(b, f, tile, x, y, width, height) {
  b.decal(tile, f.at(x, y), width, height, [0, f.yaw, 0]);
}

// The real, uninkable transfer portal is the midcourt landmark. Build into
// the EXACT authored box/cylinder envelope. The stowed carriage sits astride
// the existing rail; no empty span gets an invisible hanging load collider.
export function drawKelplinePortalMember(b, part) {
  const [x, y, z] = part.center;
  const [w, h, d] = part.size;
  const { steel, collar } = GANTRY;
  const web = '#2e3236', shoe = '#25292c';
  const yellow = '#cf983d', light = GANTRY.pale;
  if (part.kind === 'post') {
    const bottom = y-h/2, r = w/2;
    // Duplex steel channel instead of a featureless mast. Flanges reach the
    // actual post edges; no change to gameplay's already square post bounds.
    b.box('metal', web, x, y, z, w*.38, h-.022, d*.81);
    for (const s of [-1,1]) b.box('metal', steel, x, y, z+s*d*.405, w, h, d*.19);
    for (const [dy, height, color] of [[.6,1.19,shoe],[1.32,.18,yellow],[3.0,.16,GANTRY.zinc],[h-.32,.57,collar]]) {
      b.box('metal', color, x, bottom+dy, z, w+.018, height, d+.018);
    }
    // Not an extra ladder: a factory stencil on the heel, visible from the
    // service lane but below eye height. Same clearance on either approach.
    for (const s of [-1,1]) for (const yy of [.38,.70,.99])
      b.box('metal', yellow,x,bottom+yy,z+s*(r+.014),w*.74,.082,.008);
    return;
  }
  const [section,,length] = part.obb.size;
  // Small lateral ties are recessed I-sections, not another display sign.
  const longX = Math.abs(part.a0[0]-part.a1[0]) > Math.abs(part.a0[2]-part.a1[2]);
  const member = (col,yy,a,hh,ww) => b.box('metal',col,x,yy,z,longX?a:ww,hh,longX?ww:a);
  member(web,y,length-.026,section*.72,section*.55);
  for (const s of [-1,1]) member(s>0?steel:shoe,y+s*section*.425,length,section*.15,section);
  if (!longX) return;
  const sign = Math.sign(z);
  // Front local X is viewer-right, including the reverse side. Web infills
  // leave the split flange visible. Keep signage, bolts and bogie 35 mm from
  // the existing envelope. All geometry batches into pre-existing materials.
  const zz = z+sign*(section*.5-.029), yaw = sign>0?0:Math.PI;
  const plate = (xx,yy,ww,hh,depth,col) => b.box('metal',col,x+sign*xx,y+yy,
    zz+sign*depth,ww,hh,.014);
  plate(0,0,length-.14,section*.66,0,steel);
  for (const xx of [-8.45,-3.2,3.1,8.45]) {
    plate(xx,0,.23,section*.91,.010,web);
    for (const yy of [-.12,.12]) plate(xx,yy,.057,.049,.022,light);
  }
  // Legibility at approach distance comes from the three broad cream slashes
  // and opposite counterweight, not a field of tiny warning decals.
  for (let k=0;k<3;k++) {
    const cx=x+sign*(-7.3+k*.53);
    b.beam('metal',light,[cx-sign*.13,y-.15,zz+sign*.02],[cx+sign*.13,y+.15,zz+sign*.02],.16,.012);
  }
  b.decal('terminalHeader',[x+sign*5.7,y,zz+sign*.023],.30*HEADER_ASPECT,.30,[0,yaw,0]);
  const car = 0; // The transverse trolley has a bogie on both rails at the same X.
  plate(car,0,1.65,section*.95,.028,yellow);
  for (const dd of [-.54,.54]) {
    // Bogie hubs are horizontal wheel faces inside the rail, not misleading
    // suspended hooks. The solid plate behind gives a clear yellow silhouette.
    b.cylinder('rubber',shoe,x+sign*(car+dd),y,zz+sign*.043,.132,.014,[Math.PI/2,0,0]);
    b.cylinder('metal','#c7bc97',x+sign*(car+dd),y,zz+sign*.052,.060,.007,[Math.PI/2,0,0]);
  }
  for (const dx of [-.17,.0,.17]) plate(car+dx,-.015,.062,.20,.042,shoe);

  // The two +/−Z rails are one mechanism. Generate its spanning elements once,
  // from the real positive-Z rail: no per-frame assembly or duplicate mesh.
  if (sign > 0) transferHoist(b, x, y, length / 2, z);
}

// Two rigid, open-web side trusses carry the trolley over the island. Move
// visual weight from the old flat lintel and green wire-outline to the deep
// red crown. The four authored steel feet and the complete collision envelope
// are unchanged; the carrier is parked high up, not swinging above players.
function transferHoist(b, cx, railY, halfSpan, halfGauge) {
  const {steel, cap, brace, collar, dark, blue, pale, zinc} = GANTRY;
  const point=(x,dy,z)=>[cx+x,railY+dy,z];
  const strut=(color,a,c,w,h=w)=>b.beam('metal',color,point(...a),point(...c),w,h);
  const block=(color,x,dy,z,w,h,d)=>b.box('metal',color,...point(x,dy,z),w,h,d);
  const end=halfSpan, g=halfGauge;
  const X = [-1,-.76,-.38,0,.38,.76,1].map(t=>t*end);
  const H = [.12,2.08,2.52,2.52,2.52,2.08,.12];
  b.scope('transfer-hoist:bridge','kelpline-overhead-rig',()=>{
    for (const side of [-1,1]) {
      const z=side*(g-.025);
      for (const dir of [-1,1]) {
        // A cast knee takes the shortest route to each original upright.
        block(collar,dir*(end-.04),-.08,z,.33,.55,.42);
        strut(brace,[dir*(end-.04),-1.40,z],[dir*(end-1.91),.12,z],.32,.31);
        // A cap closes the thick casting, not the open sightline behind it.
        block(steel,dir*(end-.74),.22,z,1.16,.48,.36);
      }
      for (let j=0;j<X.length-1;j++) {
        const x0=X[j], x1=X[j+1];
        const top0=[x0,H[j],z], top1=[x1,H[j+1],z];
        // Stagger the depth slightly so mitres do not fight at the joints.
        strut(j===0 || j===X.length-2 ? steel : cap,top0,top1,.40-j%2*.023,.418-j%2*.012);
        if (j===0 || j===X.length-2) continue;
        // Full-bay alternating diagonals give a recognizable saw silhouette
        // from the ferry. At close range the joints are visibly pinned.
        const up = j%2!==0, peak = up ? top1 : top0;
        strut(steel,[up ? x0 : x1,.20,z-side*.027], [peak[0],peak[1]-.12,z-side*.027],.28,.278+j%2*.012);
        const x = (x0+x1)/2;
        block(dark,x,.31,z,x1-x0-.05,.24,.25);
      }
      for (const j of [1,2,3,4,5]) {
        block(collar,X[j],H[j]-.16,z,.49,.54,.458);
        block(zinc,X[j],H[j]-.16,z+side*.234,.31,.34,.012);
        for (const dx of [-.085,.085])
          block(dark,X[j]+dx,H[j]-.16,z+side*.244,.045,.095,.01);
      }
      // One larger knee brace over the approach from each team; visible at
      // right angles as well as along the full span.
      for (const dir of [-1,1])
        strut(pale,[dir*(end-1.70),.61,z-side*.044],[dir*(end-2.32),1.29,z-side*.044],.095,.11);
    }
    // A 3D crane, not two flat trusses seen from one showcase camera.
    for (const j of [1,2,4,5])
      strut(dark,[X[j],H[j]-.124,-g],[X[j],H[j]-.124,g],.30,.31);
    for (const dir of [-1,1]) {
      strut(blue,[dir*end*.75,1.96,-dir*g],[dir*end*.39,2.39,dir*g],.23,.22);
      strut(blue,[dir*end*.75,1.91,dir*g],[dir*end*.39,2.34,-dir*g],.22,.21);
    }
  });
  b.scope('transfer-hoist:cradle','kelpline-overhead-rig',()=>{
    const amber = '#d7a647', edge='#e5c56e';
    for (const dir of [-1,1]) {
      const x=dir*.94;
      block(amber,x,-.01,0,.39,.40,2*g-.018);
      block(edge,x,.19,0,.51,.12,2*g-.15);
      for (const side of [-1,1]) {
        strut(amber,[x,-.04,side*(g-.08)],[x,-.75,side*.88],.21,.21);
        block(dark,x,-.76,side*.81,.33,.24,.28);
      }
      block(collar,x,-.74,0,.32,.155,1.79);
    }
    // A sheet-metal machine house reads as a real housed hoist from the
    // elevated decks. The dark air slot is edged by deep, equal-depth
    // louvres, while the drum and struts stay exposed underneath.
    const houseWidth=2.51;
    b.chamfer('metal',blue,cx,railY+.71,0,houseWidth,.96,1.82,.18);
    b.chamfer('metal',dark,cx,railY+1.10,0,houseWidth+.08,.15,1.99,.18);
    for (const side of [-1,1]) {
      const z=side*.921;
      block(dark,0,.73,z,1.63,.41,.05);
      for (const k of [-3,-2,-1,0,1,2,3])
        block(zinc,k*.185,.735,z+side*.037,.073,.284,.033);
      for (const dir of [-1,1])
        block(amber,dir*1.05,.71,side*.915,.19,.42,.052);
    }
    for (const dir of [-1,1]) {
      block(dark,dir*1.26,.71,0,.047,.57,1.05);
      block(pale,dir*1.29,.73,0,.024,.35,.65);
    }
    const axle=[0,0,Math.PI/2], dy=-.69;
    const drum=(color,x,r,w)=>b.cylinder('metal',color,...point(x,dy,0),r,w,axle);
    drum(dark,0,.15,2.26);
    drum(blue,0,.40,1.22);
    for (const xx of [-.55,-.29,-.03,.23,.49]) drum(zinc,xx,.44,.06);
    for (const dir of [-1,1]) {
      drum(amber,dir*.7,.59,.13);
      drum(collar,dir*1.03,.34,.24);
      strut(collar,[dir*.94,-.74,dir*.53],[dir*.52,-1.29,dir*.12],.15,.13);
    }
    block(amber,0,-1.28,0,1.23,.18,.47);
  });
}

export const KELPLINE_QUAY_FRAME_DEPTH = .033;

/** Modelled fascia & folded bay plates, all on the real high-quay overhang. */
export function drawKelplineQuayDeck(b, floor) {
  const [x0,x1,z0,z1]=floor.rect, y=floor.y, bottom=floor.bottom;
  const s=floor.id.startsWith('A_') ? 1 : -1;
  const {steel, dark, blue, zinc, pale}=GANTRY;
  const side=(x,z,u,h,n,color,span,thickness,depth)=>b.box('metal',color,x+s*n,y+h,z+s*u,depth,thickness,span);
  const xOuter=s>0 ? x0 : x1, xInner=s>0 ? x1 : x0;
  const z=(z0+z1)/2;
  b.scope(floor.id, 'floor-skin', () => {
    // The final eight units on the landward side meet a real ramp; no trim
    // bar depends on players crossing an invisible divider at that seam.
    for (const [x,zMid,span,out] of [[xOuter,z,z1-z0,-1],[xInner,z-s*4,z1-z0-8,1]]) {
      side(x,zMid,0,-.09,out*.011,pale,span-.18,.125,.023);
      const bays=Math.round(span/3);
      for (let i=0;i<bays;i++) {
        const u=(i+.5)*span/bays-span/2;
        const width=span/bays;
        side(x,zMid,u,-.365,out*.012,i%2?blue:dark,width-.058,.402,.020);
        side(x,zMid,u,-.26,out*.025,i%2?zinc:steel,width-.21,.148,.012);
        side(x,zMid,u+width*.40,-.405,out*.027,zinc,.095,.267,.005);
      }
    }
    // Keep the authored safety lip at both transverse drop edges too.
    // The x-facing landward ramp seam above remains open.
    for (const zz of [z0 - .012, z1 + .012])
      b.box('metal', b.palette.trim, (x0+x1)/2, y-.085, zz, x1-x0-.12, .16, .022);
    // Recessed warm baffles and folded cross-members separate the loading
    // bays at under-quay eye level. Only ~3 cm proud of the real slab.
    const cc=(x0+x1)*.5;
    const bays=6, seg=(z1-z0)/bays;
    for (let i=0;i<bays;i++) {
      const zz=z+s*((i+.5)*seg-(z1-z0)/2);
      b.box('metal',i%2?dark:blue,cc,bottom-.003,zz,x1-x0-.18,.006,seg-.035);
      for (const dx of [-.29,.29])
        b.box('metal',steel,cc+dx*(x1-x0),bottom-.014,zz,.20,.026,seg-.20);
      if (i+1<bays)
        b.box('metal',zinc,cc,bottom-.020,zz+s*seg/2,x1-x0-.26,.026,.22);
    }
  });
}

function coverDetails(b, o) {
  const team = o.id.startsWith('B_') ? -1 : 1, front = team > 0 ? 0 : 2;
  const h = o.y1 - o.y0, kiosk = /kiosk/.test(o.id), cargo = /cargo|stack/.test(o.id);
  b.scope(o.id, 'obstacle-skin', () => {
    const f = face(o, front);
    if (kiosk) {
      // The dark ticket-window strip already exists. A readable timetable and
      // an inset route diagram give it a use, without paneling over the wall.
      const w = Math.min(1.10, f.width * 0.22);
      label(b, f, 'departures', -f.width * 0.21, h * 0.65, w, 0.49);
      label(b, f, 'terminal', f.width * 0.21, h * 0.65, w, 0.49);
      const rear = face(o, (front + 2) % 4);
      label(b, rear, 'poster', -rear.width * 0.28, h * 0.42, 0.58, 0.36);
      // A brass ticket return below one window and two shallow screw heads.
      b.box('metal', '#a28c64', ...f.at(f.width * 0.21, h * 0.42, 0.018), 0.30, 0.08, 0.018, f.yaw);
      for (const dx of [-0.12, 0.12]) b.box('metal', INK,
        ...f.at(f.width * 0.21 + dx, h * 0.42, 0.030), 0.018, 0.018, 0.008, f.yaw);
    } else if (cargo) {
      // Narrow fabric ties, corner protectors and one consignment label make
      // the existing cover read as freight. Its broad center remains inkable.
      for (const side of [front, (front + 2) % 4]) {
        const q = face(o, side);
        for (const dir of [-1, 1]) {
          const x = dir * (q.width / 2 - 0.43);
          b.box('rubber', '#575e55', ...q.at(x, h / 2, 0.016), 0.085, h - 0.38, 0.016, q.yaw);
          b.box('metal', '#acb4a7', ...q.at(x, h * 0.45, 0.025), 0.17, 0.19, 0.014, q.yaw);
          b.box('metal', INK, ...q.at(x, h * 0.45, 0.032), 0.075, 0.09, 0.004, q.yaw);
        }
      }
      label(b, f, 'cargo', f.width * 0.16, h * 0.52, Math.min(1.10, f.width * 0.25), 0.49);
      const q = face(o, team > 0 ? 1 : 3);
      // Small stencilled repair plate on the cargo-facing end only.
      label(b, q, 'service', q.width * 0.20, h * 0.30, 0.48, 0.25);
    } else if (/spawn/.test(o.id)) {
      const titleWidth = Math.min(2.6, f.width * 0.40);
      label(b, f, 'terminalHeader', 0, h * 0.69, titleWidth, titleWidth / HEADER_ASPECT);
      label(b, face(o, (front + 2) % 4), 'departures', 0, h * 0.69, 1.16, 0.58);
    } else {
      const q = face(o, /bridge_edge/.test(o.id) ? (team > 0 ? 1 : 3) : front);
      const x = q.width / 2 - 0.67;
      label(b, q, /bridge_edge|ferry/.test(o.id) ? 'terminal' : 'service', x,
        h * 0.70, Math.min(0.88, q.width * 0.27), 0.35);
      // Localised paint repair and a small inspection tab near the cabinet
      // edge. These are deliberate service marks, not uniform wall noise.
      b.box('metal', '#b7c1b4', ...q.at(-q.width / 2 + 0.45, h * 0.23, 0.019),
        0.21, 0.09, 0.014, q.yaw);
      b.box('metal', RUST, ...q.at(-q.width / 2 + 0.49, h * 0.23, 0.028),
        0.08, 0.025, 0.004, q.yaw);
    }
  });
  if (!kiosk) return;
  // The authored roof sign has its own real bounds (8 roof strips, 4 posts,
  // then sign). Print only on that existing board; no hanging visual blocker.
  const [x0, x1, z0, z1] = o.rect, width = Math.max(0.5, x1 - x0 - 0.58);
  b.scope(`${o.id}:terminal-kiosk:12`, 'assembly-part', () => {
    // Preserve the title crop's proportions inside the existing shallow board.
    const titleWidth = Math.min(width - 0.16, 0.34 * HEADER_ASPECT);
    b.decal('terminalHeader', [(x0 + x1) / 2, o.y1 + 1.15 * 0.62,
      team > 0 ? z1 - 0.010 : z0 + 0.010], titleWidth, titleWidth / HEADER_ASPECT,
    [0, team > 0 ? 0 : Math.PI, 0]);
  });
}

function bench(b, x, y, z, sign) {
  // Seats face the water. Separate timber slats and curved support legs give
  // a human scale to the very long quay without introducing arena clutter.
  for (const dz of [-1.12, 1.12]) {
    b.beam('metal', INK, [x - sign * 0.23, y + 0.10, z + dz], [x - sign * 0.15, y + 0.59, z + dz], 0.10);
    b.beam('metal', INK, [x + sign * 0.28, y + 0.10, z + dz], [x + sign * 0.38, y + 1.45, z + dz], 0.10);
    b.beam('metal', INK, [x - sign * 0.25, y + 0.49, z + dz], [x + sign * 0.32, y + 0.49, z + dz], 0.09);
  }
  for (let i = 0; i < 3; i++) b.box('wood', i === 1 ? '#c29a70' : TIMBER,
    x + sign * (i - 1) * 0.23, y + 0.62, z, 0.20, 0.12, 3.1);
  for (const dy of [0.96, 1.24]) b.box('wood', TIMBER, x + sign * 0.37,
    y + dy, z, 0.13, 0.20, 3.1);
  for (const dz of [-1.25, 1.25]) b.tube('metal', INK,
    [[x - sign * 0.24, y + 0.66, z + dz], [x - sign * 0.22, y + 0.96, z + dz],
      [x + sign * 0.28, y + 0.96, z + dz]], 0.045, 5);
}

function plantedSeat(b, leaf, x, y, z, sign, tree = false) {
  b.chamfer('stone', '#c1c3af', x, y + 0.49, z, 1.65, 0.98, 3.5, 0.17);
  b.chamfer('metal', '#788e7e', x, y + 0.98, z, 1.75, 0.16, 3.6, 0.17);
  b.box('stone', '#605e49', x, y + 1.06, z, 1.4, 0.025, 3.2);
  for (let i = 0; i < 6; i++) {
    const zz = z - 1.17 + i * 0.468;
    b.add('foliage', leaf, ['#788d67', '#8c9b72', '#667d5f'][i % 3],
      [x + Math.sin(i * 2.7) * 0.28, y + 1.30 + (i % 3) * 0.12, zz],
      [0.48, 0.38 + (i % 2) * 0.12, 0.40], [0, i * 0.73, 0]);
  }
  // A compact pollarded tree is reserved for a few exterior resting places.
  if (tree) {
    b.cylinder('wood', '#7b7258', x, y + 2.05, z, 0.12, 2.25);
    for (let i = 0; i < 4; i++) {
      const a = i * TAU / 4 + 0.5;
      b.beam('wood', '#7b7258', [x, y + 2.6, z],
        [x + Math.sin(a) * 0.6, y + 3.15, z + Math.cos(a) * 0.6], 0.09);
      b.add('foliage', leaf, i % 2 ? '#8a9d6b' : '#748a61',
        [x + Math.sin(a) * 0.57, y + 3.35 + (i % 2) * 0.17, z + Math.cos(a) * 0.57],
        [0.95, 0.80, 0.91], [0, a, 0]);
    }
    b.add('foliage', leaf, '#8a9b70', [x, y + 3.89, z], [0.88, 0.64, 0.87]);
  }
  for (const dz of [-1.15, 1.15]) b.box('wood', TIMBER, x - sign * 0.93,
    y + 0.61, z + dz, 0.43, 0.13, 1.0);
}

function exteriorBoard(b, tile, x, y, z, w, h, sign, tint = INK) {
  b.chamfer('metal', tint, x, y, z, 0.18, h + 0.14, w + 0.14, 0.055);
  b.decal(tile, [x - sign * 0.096, y, z], w, h, [0, -sign * Math.PI / 2, 0]);
}

function terminalFront(b, leaf, sign) {
  const x = sign * 55, z = -30 * sign, ground = 2.5;
  b.scope(`kelpline-passenger-quay-${sign}`, 'exterior', () => {
    // Large terminal lettering is on the existing building's upper fascia;
    // the lower view remains open toward the ferry shelter and bench grouping.
    exteriorBoard(b, 'terminalHeader', x - sign * 5.83, 10.12, z - 6 * sign,
      0.82 * HEADER_ASPECT, 0.82, sign);
    // Center between the existing 5.8-WU mooring bollards, keeping their caps
    // from appearing through the open timber backs in a passenger-eye view.
    for (const zz of [-27.1, -21.3]) bench(b, sign * 48.25, ground, sign * zz, sign);

    const bx = sign * 50.4, bz = sign * -22;
    exteriorBoard(b, 'departures', bx, ground + 2.8, bz, 4.7, 1.65, sign);
    for (const dz of [-1.9, 1.9]) b.beam('metal', INK,
      [bx + sign * 0.05, ground, bz + dz], [bx + sign * 0.05, ground + 3.6, bz + dz], 0.11);

    // Slim, cream pier marker. It is supported by the off-limits quay and has
    // a low, solid plinth rather than floating amid the playable sightlines.
    const tx = sign * 48.15, tz = sign * -13.6;
    b.chamfer('metal', '#8d9a8f', tx, ground + 0.12, tz, 0.7, 0.24, 1.65, 0.14);
    b.chamfer('metal', CREAM, tx, ground + 1.85, tz, 0.24, 3.5, 1.38, 0.08);
    exteriorBoard(b, 'terminal', tx - sign * 0.14, ground + 2.49, tz, 1.20, 0.63, sign);
    exteriorBoard(b, 'departures', tx - sign * 0.14, ground + 1.56, tz, 1.20, 0.67, sign, '#788e7e');

    // A pair of sorted litter bins, with a dark inset lid and warm metal rim.
    for (let i = 0; i < 2; i++) {
      const xx = sign * (48.4 + i * 0.75), zz = sign * -31.1;
      b.cylinder('metal', i ? '#728779' : '#82969b', xx, ground + 0.49, zz, 0.31, 0.98);
      b.cylinder('metal', '#aeb5a5', xx, ground + 1.0, zz, 0.34, 0.10);
      b.cylinder('rubber', '#354e53', xx, ground + 1.055, zz, 0.21, 0.025);
    }
    plantedSeat(b, leaf, sign * 48.45, ground, sign * -5.0, sign, true);
  });
}

function dockSafety(b, ring, sign) {
  b.scope(`kelpline-quay-safety-${sign}`, 'exterior', () => {
    const x = sign * 47.30, ground = 2.5;
    for (const z0 of [-47, 47]) {
      const z = sign * z0;
      b.box('metal', INK, x, ground + 1.45, z, 0.11, 2.9, 0.11);
      b.chamfer('metal', CREAM, x, ground + 2.05, z, 0.14, 1.45, 1.30, 0.05);
      const front = x - sign * 0.16, yaw = -sign * Math.PI / 2;
      b.add('metal', ring, '#d7c8a2', [front, ground + 2.14, z], [1, 1, 1], [0, yaw, 0]);
      // Four cloth straps cross the cream rescue ring. Their subdued red is a
      // maritime safety accent; no team-colored light or flashing animation.
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2;
        b.box('rubber', RUST, front - sign * 0.035,
          ground + 2.14 + Math.sin(a) * 0.47, z + Math.cos(a) * 0.47,
          0.14, i % 2 ? 0.18 : 0.25, i % 2 ? 0.25 : 0.18);
      }
      exteriorBoard(b, 'service', x - sign * 0.08, ground + 1.16, z, 0.86, 0.32, sign);
    }
    // Hose reels remain on the service quay. Three concentric coils make a
    // recognisable stored tool, instead of another anonymous utility box.
    for (const z0 of [31, 57]) {
      const z = sign * z0, cx = sign * 48.65, cy = ground + 0.83;
      for (const dz of [-0.43, 0.43]) b.beam('metal', '#788e7e',
        [cx + sign * 0.18, ground, z + dz], [cx, cy, z + dz], 0.09);
      b.cylinder('metal', '#aab5a6', cx, cy, z, 0.57, 0.35, [0, 0, Math.PI / 2]);
      for (const size of [0.93, 0.70, 0.46]) b.add('rubber', ring, '#5c695b',
        [cx - sign * 0.22, cy, z], [size, size, size], [0, -sign * Math.PI / 2, 0]);
      b.tube('rubber', '#5c695b', [[cx - sign * 0.23, cy - 0.18, z + 0.45],
        [cx - sign * 0.25, ground + 0.20, z + 0.63], [cx - sign * 0.36, ground + 0.12, z + 0.94]], 0.045, 5);
    }
  });
}

function workingQuay(b, leaf, sign) {
  b.scope(`kelpline-working-quay-${sign}`, 'exterior', () => {
    const ground = 2.5;
    exteriorBoard(b, 'terminalHeader', sign * 49.20, 8.8, sign * 18,
      6.8, 6.8 / HEADER_ASPECT, sign);
    for (const dz of [-2.3, 2.3]) b.beam('metal', INK,
      [sign * 49.2, 9.52, sign * 18 + dz], [sign * 49.5, 10.4, sign * 18 + dz], 0.10);
    plantedSeat(b, leaf, sign * 48.55, ground, sign * 40, sign);
    plantedSeat(b, leaf, sign * 48.55, ground, sign * 65, sign, true);
    bench(b, sign * 48.25, ground, sign * 4.2, sign);

    // Low pallet, strapped parcels and a single rolled cover: the service bay
    // has a job to do, while the arena itself retains the authored cover plan.
    const cx = sign * 52, cz = sign * 57;
    for (const dz of [-0.82, 0, 0.82]) b.box('wood', '#796e53', cx, ground + 0.14, cz + dz, 2.7, 0.28, 0.19);
    for (let i = 0; i < 6; i++) b.box('wood', TIMBER, cx, ground + 0.33,
      cz - 1.05 + i * 0.42, 2.85, 0.12, 0.31);
    for (const [i, xx] of [-0.68, 0.68].entries()) {
      const x = cx + xx, h = i ? 1.15 : 1.45, y = ground + 0.40 + h / 2;
      b.chamfer('wood', i ? '#aa936a' : '#9caa94', x, y, cz, 1.18, h, 1.78, 0.08);
      for (const dz of [-0.53, 0.53]) b.box('rubber', '#53645c', x, y,
        cz + dz, 1.20, h + 0.02, 0.06);
      exteriorBoard(b, 'cargo', x - sign * 0.61, y, cz, 0.86, 0.42, sign);
    }
    b.cylinder('wood', '#b1a07a', sign * 51.5, ground + 1.35, sign * 60.8, 0.40, 1.7,
      [0, 0, Math.PI / 2]);
    for (const dx of [-0.76, 0.76]) b.cylinder('wood', '#8d7a5d', sign * 51.5 + dx,
      ground + 1.35, sign * 60.8, 0.68, 0.12, [0, 0, Math.PI / 2]);
  });
}

// Shallow equipment cassettes use the same actual face frame as the rail and
// paintable wall. Small cast shadows come from the rim and individual blades;
// the rest of the playable face is deliberately not covered with a decal.
function airIntake(b, at, yaw, x, y, w, h) {
  const box = (color, xx, yy, width, height, depth) =>
    b.box('metal', color, ...at(xx, yy, depth), width, height, .008, yaw);
  box('#839a94', x, y, w, h, .007);
  box('#33494c', x, y - .012, w - .10, h - .10, .015);
  // Broken blades and the dark centre mullion read as a two-bay sea-air
  // intake; the deep horizontal shadows remain legible from the lower plaza.
  for (let k = 0; k < 4; k++) {
    const yy = y - h * .32 + h * .20 * k, span = (w - .25) / 2;
    for (const side of [-1, 1]) box(k === 3 ? '#abc0ac' : '#82978c',
      x + side * (span / 2 + .035), yy, span, .052, .026);
  }
}

// A pressed-rubber quay fender with clipped corners. Even head-on its edge
// taper and worn ribs describe the load path, instead of a painted black bar.
// The face-normal extent never exceeds the 35 mm structural-skin allowance.
function rubberFender(b, at, yaw, x, y) {
  const shape = new THREE.Shape(), w = .50, h = 1.51;
  shape.moveTo(-w/2 + .09, -h/2); shape.lineTo(w/2 - .09, -h/2);
  shape.lineTo(w/2, -h/2 + .14); shape.lineTo(w/2, h/2 - .14);
  shape.lineTo(w/2 - .09, h/2); shape.lineTo(-w/2 + .09, h/2);
  shape.lineTo(-w/2, h/2 - .14); shape.lineTo(-w/2, -h/2 + .14); shape.closePath();
  const shoe = new THREE.ShapeGeometry(shape);
  try {
    b.add('metal', shoe, '#9b9988', at(x, y, .010), [1.22, 1.12, 1], [0, yaw, 0]);
    b.add('rubber', shoe, '#32484b', at(x, y, .018), [1, 1, 1], [0, yaw, 0]);
  } finally { shoe.dispose(); }
  for (const dy of [-.42, -.14, .14, .42]) b.box('rubber', '#657374',
    ...at(x, y + dy, .026), .41, .084, .011, yaw);
}

// The island is a transfer station, not an anonymous blue puck. Its bands
// sit on the four cardinal faces of the real OCT, not on the ramp openings.
function transferIsland(b, layout) {
  const island = layout.map3Architecture.walls.find(w => w.style === 'island' && w.shape?.kind === 'octagon');
  if (!island) return;
  const { center: [cx, cz], radius } = island.shape;
  const apothem = radius * Math.cos(Math.PI / 8), half = radius * Math.sin(Math.PI / 8);
  b.scope(island.id, 'architecture-skin', () => {
    islandWeatherBelt(b,{cx,cz},radius,apothem);
    for (let face = 0; face < 4; face++) {
      const yaw = face * Math.PI / 2, dx = Math.sin(yaw), dz = Math.cos(yaw);
      const on = (x, y, d) => [cx + x * dz + (apothem + d) * dx, y, cz - x * dx + (apothem + d) * dz];
      const cap = island.y1 - 0.28;
      b.box('metal', '#2e5b66', ...on(0, cap, 0.012), 2 * half - 0.12, 0.42, 0.024, yaw);
      b.box('metal', '#dbb759', ...on(0, cap + 0.15, 0.029), 2 * half - 0.20, 0.075, 0.009, yaw);
      // Keep the middle of each face mostly open for ink. A small route plate
      // right below the rim is consistently visible from both low plazas.
      // The two plant faces carry their large pier code directly below ink.
      if (face % 2 === 0) b.decal('terminal', on(0, cap - 0.57, 0.022), Math.min(1.46, half), 0.52, [0, yaw, 0]);
      // The boarding-facing ends take two impact shoes. The cross-terminal
      // faces instead house the tide circulation plant. Grey-green housings,
      // worn rubber and one warm gauge panel read differently at player scale.
      if (face % 2 === 0) {
        for (const dir of [-1, 1]) rubberFender(b, on, yaw, dir * (half - .68), 1.32);
        b.box('metal', '#bd9e65', ...on(0, 2.22, .011), .45, 1.67, .012, yaw);
        for (let k = 0; k < 6; k++) {
          const width = k % 2 ? .17 : .31;
          b.box('metal', '#334e54', ...on((width - .35) / 2, 1.57 + k * .255, .024),
            width, .062, .010, yaw);
        }
      } else {
        pumpHousing(b,on,yaw,-.76,1.78,.96);
        // Corrosion-resistant access panel: outline and latch only. The
        // centre is the real wall, so fresh ink can cross it unobscured.
        const x = 1.22, y = 1.80;
        for (const dir of [-1, 1]) {
          b.box('metal', '#697e7d', ...on(x + dir * .48, y, .012), .055, 1.27, .012, yaw);
          b.box('metal', '#697e7d', ...on(x, y + dir * .62, .012), .97, .052, .012, yaw);
        }
        b.box('metal', '#cb9e62', ...on(x + .28, y, .024), .12, .18, .010, yaw);
      }
    }
  });
}

// Outside the playable quay: a riveted gantry on the real outer apron,
// with booth, trolley and empty grab frame. It is a skyline landmark, not
// a climbable prop or a moving shadow/occluder in the neutral routes.
function freightGantry(b, sign) {
  const x = sign * 65.3, z = sign * 5.4, ground = 2.5, rail = 17.0;
  const paint = '#af7450', edge = '#d6a66d', base = '#435961';
  b.scope(`kelpline-freight-gantry-${sign}`, 'exterior', () => {
    for (const dz of [-3.2, 3.2]) {
      for (const t of [0, 1]) {
        const xx = x + sign * t * 3.45;
        b.chamfer('stone', CREAM, xx, ground + 0.24, z + dz, 1.43, 0.48, 1.43, 0.12);
        b.beam('metal', paint, [xx, ground + 0.46, z + dz],
          [x + sign * (0.35 + t * 2.82), rail - 0.45, z + dz * 0.85], 0.54);
      }
      b.box('metal', base, x + sign * 0.28, rail, z + dz * 0.85, 15.1, 0.60, 0.47);
      b.box('metal', edge, x + sign * 0.28, rail + 0.49, z + dz * 0.85, 15.3, 0.24, 0.26);
    }
    for (const offset of [-7.1, -4.3, -1.45, 1.45, 4.3, 7.1]) {
      b.box('metal', paint, x + offset, rail + 0.20, z, 0.25, 0.30, 5.63);
      if (offset > -6) b.beam('metal', paint, [x + offset - 2.75, rail + .57, z - 2.72],
        [x + offset, rail - .02, z - 2.72], .21);
    }
    const tx = x - sign * 4.6;
    b.chamfer('metal', paint, tx, rail - 0.73, z, 1.25, 0.96, 4.4, 0.15);
    b.chamfer('metal', CREAM, tx - sign * .56, rail - 1.37, z + sign * 1.45, 1.05, 1.16, 1.22, 0.10);
    b.box('metal', '#62838b', tx - sign * 1.09, rail - 1.24, z + sign * 1.45, .028, .50, .90);
    for (const dz of [-.68, .68]) b.box('metal', base, tx, rail - 3.5, z + dz, .044, 4.65, .044);
    b.chamfer('metal', edge, tx, rail - 5.91, z, .54, .25, 2.04, .06);
  });
}

// Original harbor shuttle moored past the end of the civilian quay. The
// angled bow and lower coloured hull read from the arena without duplicating
// the retail reference vessel or making the surrounding sea look playable.
function harborShuttle(b, sign) {
  const x = sign * 52, z = sign * 94, yaw = sign > 0 ? 0 : Math.PI;
  b.scope(`kelpline-harbor-shuttle-${sign}`, 'exterior', () => {
    const bow = new THREE.Shape();
    bow.moveTo(-3.5, -10.5); bow.lineTo(3.5, -10.5);
    bow.lineTo(3.65, 5.8); bow.lineTo(2.46, 10.6);
    bow.lineTo(0, 13); bow.lineTo(-2.46, 10.6);
    bow.lineTo(-3.65, 5.8); bow.closePath();
    const layer = (color, y, depth, width) => {
      const hull = new THREE.ExtrudeGeometry(bow, { depth, bevelEnabled: false });
      hull.rotateX(-Math.PI / 2);
      b.add('metal', hull, color, [x, y, z], [width, 1, 1], [0, yaw, 0]);
      hull.dispose();
    };
    layer('#314c57', -2.0, 2.95, 0.98);
    layer('#bd7958', 0.95, .38, 1);
    layer('#e4d5b9', 1.33, .85, 1);
    b.chamfer('metal', CREAM, x, 3.26, z - 3.8 * sign, 5.45, 2.15, 9.2, .23);
    b.chamfer('metal', '#537982', x, 4.51, z - 3.8 * sign, 5.93, .30, 9.73, .28);
    for (const direction of [-1, 1]) {
      for (const dz of [-3.2, -1.55, .1, 1.75, 3.4]) b.box('metal', '#597580',
        x + direction * 2.737, 3.48, z + (dz - 3.8) * sign, .025, .85, 1.15);
    }
    const mast = z - 5.5 * sign;
    b.cylinder('metal', CREAM, x, 5.99, mast, .125, 2.67);
    b.box('metal', '#415e68', x, 6.77, mast, 2.75, .12, .16);
    b.box('metal', '#a7684c', x, 7.32, mast, .20, .06, 1.32);
  });
}

// Gate numbers and real load-bearing lintels give the two inland levels
// different landmarks when the skyline is hidden. Print/trim, not extra cover.
function concourseJoinery(b, layout) {
  for (const wall of layout.map3Architecture.walls) {
    if (!/_concourse_approach_facade$/.test(wall.id)) continue;
    const h = wall.y1 - wall.y0;
    b.scope(wall.id, 'architecture-skin', () => {
      for (const side of [1, 3]) {
        const f = face(wall, side);
        b.box('metal', '#467f81', ...f.at(0, h - 0.41, 0.024), f.width - 0.14, .47, .008, f.yaw);
        for (const direction of [-1, 1]) {
          b.box('metal', '#d7b65b', ...f.at(direction * (f.width / 2 - 0.26), h - .40, .031), .11, .34, .006, f.yaw);
        }
        const width = Math.min(1.42, f.width * .42);
        b.decal('terminal', f.at(0, h - .41, .031),
          width, .36, [0, f.yaw, 0]);
      }
    });
  }
}

// The passenger deck shades the service passage. Closed access plates and
// low fixtures live on its actual walls/soffit, not in the play volume.
function lowerPlantRoom(b, layout) {
  for (const wall of layout.map3Architecture.walls) {
    if (!/terminal_ground_wall_(front|rear)$/.test(wall.id)) continue;
    const sign = wall.id.startsWith('A_') ? 1 : -1;
    const f = face(wall, sign > 0 ? 3 : 1), { at, yaw } = f;
    b.scope(wall.id, 'architecture-skin', () => {
      if (wall.id.endsWith('_rear')) {
        airIntake(b, at, yaw, .06, 1.46, 1.86, .64);
        // Exposed coupling leads; small bands anchor the pair to the same
        // cabinet rather than implying a conduit through the open doorway.
        for (const dy of [-.09, .09]) b.box('metal', '#a27a5f',
          ...at(1.57, .62 + dy, .012), 2.24, .068, .017, yaw);
        for (const x of [.68, 1.71, 2.49]) b.box('metal', '#687e7a',
          ...at(x, .62, .025), .076, .31, .010, yaw);
      } else {
        // Watertight inspection hatch: raised weld perimeter, dog levers
        // and a narrow observation slit. No false opening or unpaintable door.
        const x = -.28, y = 1.22, w = 1.22, h = 1.51;
        for (const d of [-1, 1]) {
          b.box('metal', '#628181', ...at(x + d*w/2, y, .012), .058, h, .013, yaw);
          b.box('metal', '#628181', ...at(x, y + d*h/2, .012), w, .058, .013, yaw);
          b.box('metal', '#a78361', ...at(x + .47, y + d*.31, .022), .20, .058, .012, yaw);
        }
        b.box('metal', '#495e63', ...at(x, y+.40, .010), .65, .15, .016, yaw);
        b.box('metal', '#9eafa3', ...at(x, y+.43, .023), .52, .039, .009, yaw);
      }
    });
  }
  for (const deck of (layout.map3Playable?.floors || layout.map3.floors).filter(f => /_boarding_(?:main|signal_corner)$/.test(f.id))) {
    const sign = deck.id.startsWith('A_') ? 1 : -1;
    b.scope(deck.id, 'floor-skin', () => {
      // Parallel marine strip lamps pick out the central exit as well as the
      // darker interior bay. Reuse the existing glow bucket without adding
      // point lights or any per-frame work.
      for (const [x,z] of [[6.8,-12.1], [6.8,-20.2], [-5.8,-12.1], [-5.8,-20.2]]) {
        const wx = sign*x, wz = sign*z, y = deck.bottom;
        const [x0,x1,z0,z1] = deck.rect;
        if (wx < x0 || wx > x1 || wz < z0 || wz > z1) continue;
        b.box('metal', '#43575b', wx, y-.010, wz, 2.54, .012, .33);
        b.box('glow', '#e7d7ab', wx, y-.023, wz, 2.24, .008, .14);
        for (const dx of [-.94,0,.94]) b.box('metal', '#526c6c',
          wx+dx, y-.031, wz, .050, .006, .21);
      }
    });
  }
}

/** Static, non-colliding detail pass; the root builder owns all merged assets. */
export function dressKelplineLife(b, layout) {
  if (layout?.map3?.id !== 'kelpline') return;
  const leaf = new THREE.IcosahedronGeometry(1, 1);
  const ring = new THREE.TorusGeometry(0.47, 0.095, 6, 16);
  try {
    (layout.map3Obstacles || layout.map3.obstacles).forEach(o => coverDetails(b, o));
    transferIsland(b, layout);
    concourseJoinery(b, layout);
    lowerPlantRoom(b, layout);
    for (const sign of [-1, 1]) {
      freightGantry(b, sign);
      harborShuttle(b, sign);
      terminalFront(b, leaf, sign);
      dockSafety(b, ring, sign);
      workingQuay(b, leaf, sign);
    }
  } finally {
    leaf.dispose(); ring.dispose();
  }
}
