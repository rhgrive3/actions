// Tidewater municipal baths. The openings in the ribs expose the real Level
// faces, not a replacement "wall" painted over the playable ink.
import * as THREE from 'three';

const PETROL = '#305357', VERDIGRIS = '#59837b', COPPER = '#b36e48', BRASS = '#d6ad6c', CREAM = '#f1dfbe';

function mesh(b, material, color, points, indices) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  b.add(material, g, color);
  g.dispose();
}

// Two rails in face coordinates can differ in depth. The sloping returns
// pick up grazing light; there is no back plate to conceal a swimmable wall.
function ribbon(b, f, color, outer, inner) {
  const vertices = [], indices = [];
  for (let i = 0; i < outer.length; i++) {
    vertices.push(f.at(...outer[i]), f.at(...inner[i]));
    const k = i * 2;
    if (i) indices.push(k-2, k-1, k, k, k-1, k+1);
  }
  mesh(b, 'canopy', color, vertices, indices);
}

function lintel(b, f, x, base, width, spring, rise, color) {
  const contour = (inset, depth) => {
    const r = width / 2 - inset;
    return [[x-r,base,depth], ...Array.from({length:9}, (_,i) => {
      const t = Math.PI * i / 8;
      return [x-r*Math.cos(t), spring+(rise-inset)*Math.sin(t), depth];
    }), [x+r,base,depth]];
  };
  const wide = contour(.04,.032), narrow = contour(.16,.032);
  ribbon(b,f,CREAM,contour(0,.009),wide);
  ribbon(b,f,color,wide,narrow);
  ribbon(b,f,PETROL,narrow,contour(.205,.006));
  // Cut stone key at the crown, not a printed medallion.
  b.box('stone', BRASS, ...f.at(x,spring+rise-.104,.020), .21,.265,.029,f.yaw);
}

export function washstandFrame(b, f, short, inner) {
  // Both short approaches retain the enamel fountain tile at y=.51…1.57.
  // The outer side carries the noticeboard; the inner one already has a
  // valve, fenders and a wide makers' plate. Keep a large field clear there.
  if (short) {
    lintel(b,f,0,.54,f.width-.24,1.56,.56,COPPER);
  } else if (inner) {
    for (const s of [-1,1]) {
      const rail = (d,z) => [[s*(2.32-d),1.32,z],[s*1.56,2.07-d,z],[s*1.19,2.07-d,z]];
      ribbon(b,f,PETROL,rail(0,.007),rail(.18,.019));
      ribbon(b,f,BRASS,rail(.18,.019),rail(.23,.012));
    }
  } else {
    for (const s of [-1,1]) lintel(b,f,s*1.15,.54,2.30,1.52,.60,COPPER);
  }
}

// The raised court's retaining walls use much wider, lower bays than the
// three tall fanlights on the lane leading to the square.
export function civicBays(b, f, tall) {
  const n = f.width < 8 ? 2 : 3, pitch = (f.width-.24)/n;
  for (let i = 0; i < n; i++) {
    const cx = (i-(n-1)/2)*pitch, center = n === 3 && i === 1;
    const top = f.height-.27, rise = tall ? .92 : .61;
    lintel(b, f, cx, tall ? .78 : .42, pitch-.03, top-rise, rise, center ? COPPER : PETROL);
    if (!tall) continue;
    // Fanlight above eye level. Wedge panes share their radial glazing bars.
    const r = pitch/2-.26, sill = top-rise;
    const point = t => f.at(cx+r*Math.cos(t),sill+(rise-.24)*Math.sin(t),.012);
    for (let k=0; k<6; k++) {
      const a = k * Math.PI/6;
      mesh(b,'canopy',k%2 ? '#adc6b6' : VERDIGRIS,
        [f.at(cx,sill,.012),point(a+.018),point(a+Math.PI/6-.018)],[0,1,2]);
    }
    b.box('metal', PETROL, ...f.at(cx,sill,.013),2*r,.094,.029,f.yaw);
  }
}

export function washstandPlanter(b, p) {
  const [x,y,z] = p.center, [w,h,d] = p.size;
  if (p.kind === 'planter-bed') {
    // A stepped copper trough with a rolled rim and dark soil, all within
    // the same planted strip as the former single-colour block.
    b.chamfer('metal',PETROL,x,y-h*.40,z,w-.12,h*.20,d-.10,.065);
    b.chamfer('metal',COPPER,x,y,z,w-.045,h*.60,d-.035,.085);
    b.chamfer('metal',BRASS,x,y+h*.38,z,w,h*.16,d,.09);
    b.chamfer('stone','#493a32',x,y+h*.48,z,w-.11,h*.04,d-.10,.045);
    return;
  }
  // Three rosettes of folded leaves; each blade is a closed four-sided
  // spindle with a raised midrib, not a sprite or a row of identical balls.
  const sign = p.center[2] > 0 ? 1 : -1;
  for (let plant=0; plant<3; plant++) {
    const u = x + sign * (plant-1)*w*.313, v = z + sign * (plant%2 ? -.017 : .017);
    for (let j=0; j<12; j++) {
      const flower = j>=9, angle = j*2.4 + plant*1.7;
      const dx = sign*Math.sin(angle), dz = sign*Math.cos(angle);
      const reach = flower ? .058 : .20-j*.013;
      const height = flower ? .98-(j-9)*.092 : .40+j*.056;
      const width = flower ? .038 : .058;
      const point = (t,up,side=0) => [u+dx*reach*t+dz*side,p.min[1]+up*h,v+dz*reach*t-dx*side];
      const mid = flower ? .77 : .58, ridge = flower ? .09 : .06;
      mesh(b,'foliage',flower ? ['#ffc04f','#eb7432','#efab39'][j-9]
        : ['#447154','#7eac55','#a7c75d','#508563'][j%4],
        [point(0,.006),point(1,height),point(.45,height*mid,width),point(.45,height*(mid+ridge)),
          point(.45,height*mid,-width),point(.45,height*(mid-ridge))],
        [0,3,2,0,4,3,0,5,4,0,2,5,1,2,3,1,3,4,1,4,5,1,5,2]);
    }
  }
}
