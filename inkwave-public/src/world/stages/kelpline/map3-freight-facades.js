// The low terminal and freight loop use shipyard construction: marine
// louvers, chamfered carrier ribs and a striped weather belt. Relief fits
// the existing 35mm skin allowance; opaque bulk faces remain Level ink.
import * as THREE from 'three';
import { freight, plantRoom } from './map3-freight-materials.js';
export { kelplineFreightWall } from './map3-freight-materials.js';

const SHADOW = '#313f4f', NAVY = '#34596a', WASH = '#a4bdba';
const ZINC = '#d2d9ca', OCHRE = '#c29146', OXIDE = '#a56d4f';
function ribbon(b, f, color, a, z) {
  const g = new THREE.BufferGeometry();
  const positions = [], indices = [];
  for (let i=0;i<a.length;i++) {
    positions.push(...f.at(...a[i]), ...f.at(...z[i]));
    if (i>0) {
      const k=i*2, p=a[i-1], q=z[i-1], r=a[i];
      // Face-frame x runs to the right, y up. Index every bevel towards
      // the visible side so it can use the same front-sided metal bucket.
      if ((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0])>0)
        indices.push(k-2,k-1,k,k,k-1,k+1);
      else indices.push(k-2,k,k-1,k,k+1,k-1);
    }
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  b.add('metal',g,color);
  g.dispose();
}
function strip(b,f,color,y,h,depth,width=f.width-.16) {
  const line = (dy,d) => [[-width/2,y+dy,d],[width/2,y+dy,d]];
  ribbon(b,f,color,line(0,depth),line(h,depth));
}
function post(b,f,x,bottom,top,w,ink,direction) {
  // Boat-bracket press form: the lower stem kicks back up to carry
  // the window rail. Three facets, not a flat X resembling hazard tape.
  const bend = direction * .22;
  const profile = (d,dx) => [[x+dx,bottom,d],[x+dx,top-.48,d],
    [x+dx+bend,top-.22,d],[x+dx+bend,top,d]];
  ribbon(b,f,ZINC,profile(.005,-w/2-.055),profile(.030,-w/2));
  ribbon(b,f,ink,profile(.030,-w/2),profile(.030,w/2));
  ribbon(b,f,SHADOW,profile(.030,w/2),profile(.004,w/2+.055));
}

export function dressFreightFace(b, f, wall) {
  const h=f.height, shed=freight.test(wall.id), returnWall=wall.id.endsWith('_return');
  // Foundation seam and an upper shipyard belt. Neither climbs onto floors.
  strip(b,f,SHADOW,.058,.16,.023);
  strip(b,f,shed ? OXIDE : NAVY,h-.54,.36,.014);
  strip(b,f,ZINC,h-.18,.096,.023);
  if (shed) {
    const n = f.width > 12 ? 5 : 2, pitch=(f.width-.24)/n;
    for (let i=0;i<=n;i++) {
      const x=(i-n/2)*pitch;
      post(b,f,x,.22,h-.24,.135,i%2 ? NAVY : OCHRE,i===n ? -1 : 1);
    }
    // Factory transoms are high above play. No painted fake shutters below,
    // including the printed consignment mural on the broad return wall.
    const window = (col,x,y,w,v,d) =>
      b.box('metal',col,...f.at(x,y,d),w,v,.010,f.yaw);
    for (let i=0;i<n;i++) {
      const x=(i+.5-n/2)*pitch, y=h-.91, width=pitch-.72;
      if (returnWall) continue;
      window(NAVY,x,y,width,.58,.012);
      for (const s of [-1,1]) window(WASH,x+s*width*.225,y,width*.41,.42,.023);
      window(ZINC,x,y-.305,width+.14,.12,.022);
    }
    return;
  }
  // Tilted marine bearings visually join both parts across the four-wide
  // passage but don't project over it. Leave the route print between them.
  const span=f.width/2;
  for (const dir of [-1,1]) post(b,f,dir*(span-.41),.22,h-.32,.19,dir<0 ? OCHRE : NAVY,-dir);
  strip(b,f,NAVY,.22,.078,.019);
}

export function islandWeatherBelt(b, frame, radius, apothem) {
  // Follow all eight actual cut faces including the two approach ramps.
  // The hip gutters are below the 3.6 WU ramp bottoms, not little ledges
  // above the paint or a false guardrail at the island top.
  const half=radius*Math.sin(Math.PI/8), { cx, cz } = frame;
  for (let i=0;i<8;i++) {
    const yaw=i*Math.PI/4, dx=Math.sin(yaw), dz=Math.cos(yaw);
    const at=(u,y,d)=>[cx+u*dz+(apothem+d)*dx,y,cz-u*dx+(apothem+d)*dz];
    const f={at,width:half*2};
    const rail = i%2===0 ? .18 : .43;
    strip(b,f,SHADOW,.047,rail*.40,.016);
    strip(b,f,NAVY,.047+rail*.40,rail*.60,.023);
    const line = (y,d,end) => [[-half+end,y,d],[half-end,y,d]];
    ribbon(b,f,ZINC,line(.047+rail,.023,.055),line(.087+rail,.003,.055));
    if (i%2 === 0) continue;
    // Angled corner covers reach into the same belt as the cardinal panels;
    // a light edge makes the real change of direction visible from the ramps.
    for (const u of [-half+.23, half-.23]) {
      b.box('metal',NAVY,...at(u,1.11,.012),.23,1.00,.026,yaw);
      b.box('metal',OCHRE,...at(u,.91,.027),.14,.48,.012,yaw);
    }
  }
}

export function pumpHousing(b, at, yaw, x, y, radius) {
  // Annular port collars read as large fixed machinery from player height.
  // Louvers cover the lower half of the border. The concrete between them
  // is the existing wall, not a dark opaque disc in front of the ink.
  const ring = (col, r, t, d) => {
    const g = new THREE.RingGeometry(r-t,r,16,1);
    b.add('metal',g,col,at(x,y,d),[1,1,1],[0,yaw,0]);
    g.dispose();
  };
  ring(SHADOW,radius-.20,.049,.015);
  ring(ZINC,radius,.14,.028);
  ring(OCHRE,radius-.13,.075,.031);
  const core=radius-.206;
  for(let j=-3;j<=3;j++) {
    const yy=j*core*.235, half=Math.sqrt(core*core-yy*yy)-.035;
    b.box('metal',j===3?ZINC:WASH,...at(x,y+yy,.025),2*half,.036,.014,yaw);
  }
}
