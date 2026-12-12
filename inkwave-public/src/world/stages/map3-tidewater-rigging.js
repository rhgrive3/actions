// Working-market fittings. The broad brick and every floor remain the painted
// Level faces: only attached hardware, cables and cloth are rendered here.
import * as THREE from 'three';

const IRON='#38494a', RUBBER='#383d39', BRASS='#c2a66a', STRAW='#e3bf69';

function sheet(b, material, color, pts, indices) {
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pts.flat(),3));
  g.setIndex(indices); g.computeVertexNormals(); b.add(material,g,color); g.dispose();
}
const quad=(b,col,pts)=>sheet(b,'canopy',col,pts,[0,1,2,0,2,3]);
function faceLine(b,f,col,x0,y0,x1,y1,w,d) {
  const l=Math.hypot(x1-x0,y1-y0); if(l<1e-6)return;
  const nx=(y0-y1)*w*.5/l,ny=(x1-x0)*w*.5/l;
  quad(b,col,[[x0+nx,y0+ny],[x0-nx,y0-ny],[x1-nx,y1-ny],[x1+nx,y1+ny]].map(([x,y])=>f.at(x,y,d)));
}
function faceBand(b,f,col,x,y,w,h,d) {
  quad(b,col,[[x,y],[x+w,y],[x+w,y+h],[x,y+h]].map(([u,v])=>f.at(u,v,d)));
}
function hangingFender(b,f,x,y,r,highY) {
  // The tyre opening is actually open, not a dark circular plate. Patched
  // rubber sidewall and a light lower inner rim provide its relieved profile.
  const ring=(col,ro,ri,d,start=0,span=Math.PI*2,n=18)=>{
    const pts=[], idx=[];
    for(let i=0;i<=n;i++){const a=start+i/n*span,xx=Math.cos(a),yy=Math.sin(a);
      pts.push(f.at(x+ro*xx,y+ro*yy,d),f.at(x+ri*xx,y+ri*yy,d));
      if(i){const k=2*i;idx.push(k-2,k,k-1,k-1,k,k+1);}
    }
    sheet(b,'canopy',col,pts,idx);
  };
  faceLine(b,f,'#78684c',x-.085,highY,x-.015,y+r*.84,.039,.027);
  faceLine(b,f,'#a78b60',x+.038,highY,x+.04,y+r*.86,.029,.028);
  ring(RUBBER,r,r*.49,.0295);
  ring('#60635a',r*.91,r*.84,.0305,.43,2.28,8);
  ring('#898678',r*.60,r*.49,.031,3.35,2.28,8);
}
function warningRail(b,f) {
  // Only the cap strip is striped. It terminates before the existing side
  // posts; no hazard wrap across the climbable wall or its paint.
  const x=-f.width/2+.21,w=f.width-.42,y=f.height-.223,h=.14;
  faceBand(b,f,IRON,x,y,w,h,.026);
  const count=Math.max(2,Math.floor(w/.42)),step=w/count;
  for(let i=0;i<count;i++){const a=x+i*step;
    quad(b,STRAW,[[a+.015,y],[a+step*.46,y],[a+step*.46+h*.74,y+h],[a+.015+h*.74,y+h]].map(([u,v])=>f.at(u,v,.028)));
  }
}
function fenderPanel(b,f) {
  const right=f.width/2-.23, left=right-.67, low=.55, high=f.height-.32;
  // Thin diagonal lattice, clipped to a real, closed service panel. Keep
  // most masonry exposed; the pattern is not an apparent opening.
  for(const sl of [-1,1]) for(let k=-4;k<9;k++){
    const base=low+k*.34, y0=base, y1=base+sl*(right-left);
    if(Math.max(y0,y1)<=low||Math.min(y0,y1)>=high)continue;
    const ya=Math.min(high,Math.max(low,y0)),yb=Math.min(high,Math.max(low,y1));
    faceLine(b,f,'#68706a',left+(ya-base)/sl,ya,left+(yb-base)/sl,yb,.017,.023);
  }
  faceLine(b,f,IRON,left,low,left,high,.057,.025);
  faceLine(b,f,'#b3ac8a',left+.049,low,left+.049,high,.026,.025);
  hangingFender(b,f,left+.12,.93,.24,high-.03);
  hangingFender(b,f,right-.04,.64,.265,high-.03);
  // One faded safety label: high-contrast icon, not spurious fake type.
  const xx=left-.31,yy=.82;
  const tri=(c,d,r)=>sheet(b,'canopy',c,[f.at(xx-r,yy-r*.62,d),f.at(xx+r,yy-r*.62,d),f.at(xx,yy+r,d)],[0,1,2]);
  tri('#f1dca7',.025,.201);tri('#514c3e',.026,.175);tri('#e5b958',.027,.147);
  faceLine(b,f,IRON,xx,yy+.068,xx,yy-.021,.035,.030);
  faceBand(b,f,IRON,xx-.018,yy-.068,.036,.031,.030);
}
export function washstandChandlery(b,o,getFace) {
  const s=o.id.startsWith('A_')?1:-1,side=s>0?1:3;
  b.scope(o.id,'obstacle-skin',()=>{
    for(let j=0;j<4;j++)warningRail(b,getFace(o,j));
    fenderPanel(b,getFace(o,side));
    // Worn corner sleeves on both approach-facing short ends, not another
    // ad panel. The open middle is an uninterrupted ink target.
    for(const j of [0,2]){
      const f=getFace(o,j);
      for(const edge of [-1,1]){
        const x=edge*(f.width/2-.18)-.049;
        for(let k=0;k<4;k++)faceBand(b,f,k%2?IRON:STRAW,x,.68+k*.26,.098,.14,.028);
      }
    }
  });
}

function sag(b,a,c,drop,width,col,n=8) {
  const at=t=>a.map((v,k)=>v+(c[k]-v)*t-(k===1?4*t*(1-t)*drop:0));
  for(let i=0;i<n;i++)b.beam('metal',col,at(i/n),at((i+1)/n),width);
  return at;
}
export function marketString(b,bridges) {
  const crowns=bridges.map(f=>[(f.rect[0]+f.rect[1])/2,f.y+3,
    (f.id.startsWith('A_')?f.rect[3]-.30:f.rect[2]+.30)]).sort((a,c)=>a[0]-c[0]);
  if(crowns.length!==2)return;
  b.scope('market-festoon','tidewater-high-rig',()=>{
    // Short outriggers put the cloth over the low basin, not over a jumpable
    // high deck. Each is fixed back to the existing solid arch crown.
    const anchors=crowns.map((p,i)=>{
      const dir=i===0?1:-1, tip=[p[0],p[1]+.08,p[2]+dir*1.23];
      b.beam('metal','#557771',p,tip,.11);
      b.beam('metal','#697d71',[p[0],p[1]-.035,p[2]],[p[0],p[1]-.10,p[2]+dir*.88],.063);
      b.beam('metal','#697d71',[p[0],p[1]-.10,p[2]+dir*.88],tip,.063);
      return tip;
    });
    const [a,c]=anchors,at=sag(b,a,c,.43,.054,IRON,12);
    const palette=['#f6c12a','#26b8d4','#e8457f','#93cf32','#f5f1e4','#8a5ad6'];
    // These sewn maritime marks are built from simple original shapes. Cloth
    // folds its lower hem and gets shorter near the end anchors on the arches.
    const n=17;
    for(let i=0;i<n;i++){
      const t=(i+1)/(n+1),half=.0172, l=at(t-half),r=at(t+half),m=at(t);
      const height=.61+.23*Math.sin(Math.PI*t),flutter=.08*Math.cos(i*.87);
      const flap=(u,v)=>[l[0]+(r[0]-l[0])*u, l[1]+(r[1]-l[1])*u-height*v,
        l[2]+(r[2]-l[2])*u+v*(.09+flutter+.09*Math.sin(u*Math.PI))];
      const p=[flap(0,0),m,flap(1,0),flap(1,.95),flap(.5,1),flap(0,.94)];
      sheet(b,'canopy',palette[i%palette.length],p,[0,1,4,0,4,5,1,2,3,1,3,4]);
      const mark=i%3===0?[[.25,.25],[.72,.25],[.48,.74]]:
        i%3===1?[[.26,.69],[.53,.18],[.74,.67]]:[[.28,.46],[.51,.19],[.73,.46],[.51,.73]];
      // Pigment is on both sides of the cloth, not a camera-facing sprite.
      for(const side of [-1,1]){
        const q=mark.map(([u,v])=>{const w=flap(u,v);w[2]+=.014*side;return w;});
        sheet(b,'canopy',i%6===4?'#27323a':'#fbf8ee',q,q.length===3?[0,1,2]:[0,1,2,0,2,3]);
      }
    }
  });
}
export function galleryCables(b,floor) {
  const [x0,x1,z0,z1]=floor.rect,base=floor.bottom,s=floor.id.startsWith('A_')?1:-1;
  const px=t=>s>0?x0+t*(x1-x0):x1-t*(x1-x0),z=s>0?z0+2.32:z1-2.32,at=t=>[px(t),base-.045,z];
  b.scope(floor.id+':power','tidewater-underdeck-rig',()=>{
    // Separate electrical loops between structural clips, on the outer edge
    // of the existing solid deck. Nothing fills or paints over its grates.
    for(let i=0;i<4;i++){
      const a=at(.04+.23*i),c=at(.04+.23*(i+1));
      const main=sag(b,a,c,.26+(i%2)*.21,.044,'#41433f',6);
      const a2=[a[0],a[1],a[2]+s*.10],c2=[c[0],c[1],c[2]+s*.10];
      sag(b,a2,c2,.22+(1-i%2)*.12,.031,'#887963',6);
      b.box('metal','#8a9290',...a,.15,.078,.30);
      if(i%2===0){
        const p=main(.5),lx=p[0],lz=p[2],top=p[1]-.025;
        b.box('metal','#415350',lx,top-.07,lz,.17,.15,.15);
        b.cylinder('metal','#62726b',lx,top-.16,lz,.16,.11);
        b.cylinder('metal','#f0db9f',lx,top-.30,lz,.10,.22);
        b.cylinder('metal','#78857a',lx,top-.42,lz,.11,.035);
        for(const a0 of [0,Math.PI/2,Math.PI,Math.PI*1.5])
          b.box('metal',IRON,lx+.105*Math.cos(a0),top-.30,lz+.105*Math.sin(a0),.024,.21,.024);
      }
    }
  });
}

// Utility plate on the existing underpass concrete, never in its opening.
// 2D design is proportioned in local metres, so it mirrors on the other bank.
function galleryPlate(b,f,x,y,scale) {
  const P=(u,v,d)=>f.at(x+u*scale,y+v*scale,d);
  const rect=(col,u,v,w,h,d)=>quad(b,col,[P(u,v,d),P(u+w,v,d),P(u+w,v+h,d),P(u,v+h,d)]);
  rect('#59665b',-.66,-.42,1.32,.84,.023);
  rect('#d9c598',-.64,-.394,1.28,.788,.025);
  rect('#526e67',-.59,-.33,1.18,.59,.027);
  // Stamped 'market gate': shutter arch over two loading bars and an arrow.
  for(const u of [-.38,-.24,-.10])rect('#e5cc88',u,-.14,.058,.23,.03);
  rect('#e5cc88',-.42,.1,.43,.057,.03);
  quad(b,'#ead9ae',[P(.09,.02,.029),P(.29,.02,.029),P(.29,-.06,.029),P(.09,-.06,.029)]);
  sheet(b,'canopy','#ead9ae',[P(.28,.13,.029),P(.45,-.022,.029),P(.28,-.17,.029)],[0,1,2]);
  rect('#9c7253',-.58,-.38,.68,.032,.027);
}
export function galleryWalls(b,o,getFace) {
  const s=o.id.startsWith('A_')?1:-1;
  b.scope(o.id,'architecture-skin',()=>{
    const f=getFace(o,s>0?2:0),end=getFace(o,s>0?3:1);
    galleryPlate(b,f,-f.width*.22,2.13,1.03);
    const left=end.width*-.35, high=end.height-.45;
    faceLine(b,end,'#607870',left,.38,left,high,.107,.023);
    for(const y of [.70,1.76,2.82])faceBand(b,end,'#b9af90',left-.092,y,.184,.073,.027);
    // A dark access shutter (not a doorway) and an old enamel lightning tab.
    faceBand(b,end,'#69776b',.09,.51,.48,.87,.024);
    for(let i=0;i<5;i++)faceBand(b,end,'#50615b',.15,.66+.105*i,.36,.043,.028);
  });
}
export function landingNotice(b,floor,getFace) {
  const s=floor.id.startsWith('A_')?1:-1;
  const wall={rect:floor.rect,y0:0,y1:floor.y};
  const f=getFace(wall,s>0?0:2);
  b.scope(floor.id,'floor-skin',()=>{
    // Place within the actual flank retaining wall facing the underpass.
    galleryPlate(b,f,-f.width*.20,1.82,1.26);
    const x=f.width*.30;
    for(let k=0;k<4;k++)faceBand(b,f,k%2?'#a77e55':STRAW,x-.26,.75+.23*k,.52,.084,.025);
  });
}
export function bakeryFront(b,o,getFace) {
  const side=o.id.startsWith('A_')?2:0;
  b.scope(o.id,'obstacle-skin',()=>{
    const f=getFace(o,side),y=f.height*.30,x=.24;
    // A hand-lettering-free miller's mark on the original stall face, picked
    // out in warm ochre and flour-white. Offset from the existing menu.
    const P=(u,v,d)=>f.at(x+u,y+v,d);
    const cut=(w,h,d,col)=>{
      const pm=[[-w+.09,-h],[w-.09,-h],[w,-h+.09],[w,h-.09],[w-.09,h],[-w+.09,h],[-w,h-.09],[-w,-h+.09]].map(([u,v])=>P(u,v,d));
      sheet(b,'canopy',col,pm,[0,1,2,0,2,3,0,3,4,0,4,5,0,5,6,0,6,7]);};
    cut(.64,.30,.024,'#a77e55');cut(.60,.263,.027,'#476f69');
    // Ear of barley flanked by two slender stripes.
    const W=(u,v,du,dv,w)=>faceLine(b,f,'#f0d69e',x+u,y+v,x+du,y+dv,w,.030);
    W(-.075,-.19,.065,.17,.026);
    for(const [u,v] of [[-.048,-.12],[-.015,-.035],[.018,.05]]) {
      W(u,v,u-.083,v+.086,.046); W(u+.018,v+.045,u+.128,v+.12,.041);
    }
    for(const side of [-1,1]) W(side*.24,0,side*.44,0,.029);
  });
}
