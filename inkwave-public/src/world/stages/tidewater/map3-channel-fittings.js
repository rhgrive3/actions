// Harbor maintenance hardware, not new collision or a traversable net.
// The small fittings are mirrored and stay within the existing water slot;
// heavier overhead bars are fixed to the real drop-through grate.
import * as THREE from 'three';

const iron = '#59615c', brace = '#596e70', warm = '#877657', rope = '#ad9b76';

function indexed(builder, material, color, positions, indices) {
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  builder.add(material, mesh, color);
  mesh.dispose();
}

// Four chamfered corners of a slim handhold, following a continuous path.
// The path goes into the concrete at each end and stays below street level.
function handhold(b, at, path, radius) {
  const side = 4, vertices = [], triangles = [];
  for (let i = 0; i < path.length; i++) {
    const [x,y,z] = path[i];
    const before = path[Math.max(0,i-1)], after = path[Math.min(path.length-1,i+1)];
    const direction = new THREE.Vector3(...after).sub(new THREE.Vector3(...before)).normalize();
    const right = new THREE.Vector3(direction.y,-direction.x,0);
    right.normalize();
    const back = new THREE.Vector3().crossVectors(right,direction);
    for (let j=0; j<side; j++) {
      const angle = Math.PI*.25 + j*2*Math.PI/side, c=Math.cos(angle)*radius, s=Math.sin(angle)*radius;
      vertices.push(...at(x+right.x*c+back.x*s,y+right.y*c+back.y*s,z+right.z*c+back.z*s));
    }
  }
  for (let i=1; i<path.length; i++) for (let j=0; j<side; j++) {
    const a=(i-1)*side+j, d=(i-1)*side+(j+1)%side, c=d+side, q=a+side;
    triangles.push(a,c,d,a,q,c);
  }
  indexed(b,'metal',iron,vertices,triangles);
}

// The net is wall-mounted and faces the recess. Single-sided ribbons keep
// the open diamonds readable without an alpha texture or another batch.
function drapedNet(b, at) {
  const countX = 7, countY = 3;
  const p = (u,v) => [-21.67+3.61*u,
    -.21-.95*v - (.17+.03*v)*Math.sin(Math.PI*u),
    -6.105-.28*Math.sin(Math.PI*u)*Math.sin(Math.PI*v/2)];
  function ribbons(lines, color, width) {
    const vertices=[], indices=[];
    for (const [u,v,uu,vv] of lines) {
      const p0=p(u,v), p1=p(uu,vv), dx=p1[0]-p0[0], dy=p1[1]-p0[1];
      const length=Math.hypot(dx,dy), ox=-dy*width/length, oy=dx*width/length;
      const row=[at(p0[0]+ox,p0[1]+oy,p0[2]),at(p0[0]-ox,p0[1]-oy,p0[2]),
        at(p1[0]+ox,p1[1]+oy,p1[2]),at(p1[0]-ox,p1[1]-oy,p1[2])];
      const start=vertices.length/3;
      vertices.push(...row.flat());
      for (const n of [0,2,1,2,3,1]) indices.push(start+n);
    }
    indexed(b,'metal',color,vertices,indices);
  }
  const lines=[];
  for(let y=0;y<countY;y++) for(let x=0;x<countX;x++) {
    const low=x/countX, high=(x+1)/countX, mid=(x+.5)/countX;
    const v=y/countY, next=(y+1)/countY;
    // Offset alternate knots half a stitch: the preserved voids are diamonds.
    if (y%2===0) lines.push([low,v,mid,next],[high,v,mid,next]);
    else lines.push([mid,v,low,next],[mid,v,high,next]);
  }
  ribbons(lines,rope,.015);
  const edge=[];
  for(let i=0;i<countX;i++) for(const v of [0,1]) edge.push([i/countX,v,(i+1)/countX,v]);
  for(const u of [0,1]) for(let i=0;i<countY;i++) edge.push([u,i/countY,u,(i+1)/countY]);
  ribbons(edge,warm,.033);
}

export function dressChannelFittings(b, layout) {
  for(const s of [1,-1]) {
    const side=s>0?'A':'B';
    const lip = layout.map3Floors.find(f => f.id === (s > 0 ? 'C_west_underpass' : 'C_east_underpass')).y;
    const verticalScale = (lip - layout.waterY) / 1.6;
    const at = (x,y,z) => [s*x, lip + y * verticalScale, s*z];
    b.scope(side+'_market_channel:fittings','tidewater-channel-fittings',()=>{
      // The slot's north masonry face is z=-6 on team A. Clamps on that
      // face carry the rope and the bowed steel grab rail just below the lip.
      for(const x of [-21.67,-18.06])
        b.box('metal',iron,...at(x,-.215,-6.045),.14,.17 * verticalScale,.12);
      drapedNet(b,at);
      handhold(b,at,[[-17.76,-.54,-5.975],[-17.76,-.43,-6.16],[-17.76,-.235,-6.22],
        [-17.66,-.14,-6.22],[-16.54,-.14,-6.22],[-16.44,-.235,-6.22],
        [-16.44,-.43,-6.16],[-16.44,-.54,-5.975]],.072 * verticalScale);
      b.box('metal',iron,...at(-17.10,-.37,-6.213),1.32,.066 * verticalScale,.062);
    });
    const grate=(layout.map3Floors || layout.map3.floors).find(f=>f.id===side+'_market_grate');
    if (!grate) continue;
    const [x0,x1,z0,z1]=grate.rect, cx=(x0+x1)/2, cz=(z0+z1)/2;
    b.scope(grate.id+':brace','tidewater-grate-frame',()=>{
      // The engine still owns the actual mesh/drop. This is only its broad,
      // structural carrier grid, within the same vertical grate thickness.
      for(const d of [-1.94,1.94]) {
        b.box('metal',brace,cx+d,grate.bottom+.054,cz,.105,.094,z1-z0-.22);
      }
      b.box('metal',brace,cx,grate.bottom+.041,cz,x1-x0-.22,.074,.105);
    });
  }
}
