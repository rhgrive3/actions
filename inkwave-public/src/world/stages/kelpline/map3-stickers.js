// Original letterpress and die-cut vinyl for Kelpline. Pure Canvas2D paths;
// neither the first paint nor a stage change depends on a font or image load.
const PAPER='#f3e8c8', INK='#21394b', SEA='#329697', FOAM='#a9dccc',
  SUN='#e9af43', RED='#e16b50', BLUE='#4b6986', PLUM='#66537a';
const TAU=Math.PI*2;

// M/L/Q/C/Z use the same vertex order for the outline and the fill.
// A cream lip outside a narrow ink keyline makes the cuts readable on steel.
function path(g, segments) {
  g.beginPath();
  for (const [op,...p] of segments) {
    if(op==='M')g.moveTo(...p); else if(op==='L')g.lineTo(...p);
    else if(op==='Q')g.quadraticCurveTo(...p); else if(op==='C')g.bezierCurveTo(...p);
    else g.closePath();
  }
}
function shape(g,s,fill,die=false) {
  path(g,s);
  if(die){g.strokeStyle=PAPER;g.lineWidth=8;g.stroke();g.strokeStyle=INK;g.lineWidth=3;g.stroke();}
  g.fillStyle=fill;g.fill();
}
function poly(g,points,fill,die=false) {
  shape(g,points.map(([x,y],i)=>[i?'L':'M',x,y]).concat([['Z']]),fill,die);
}
function line(g,pts,color,width) {
  path(g,pts); g.strokeStyle=color;g.lineWidth=width;g.stroke();
}
function circle(g,x,y,r,col) {
  g.beginPath();g.arc(x,y,r,0,TAU);g.fillStyle=col;g.fill();
}
const box=(g,x,y,w,h,c)=>{g.fillStyle=c;g.fillRect(x,y,w,h);};

// 4 – wind-riding courier gull, its beak gripping a vermilion pennant.
function courier(g){
  const bird=[['M',10,60],['Q',35,42,58,46],['Q',41,30,39,12],['C',63,24,81,33,91,47],
    ['Q',103,41,108,45],['Q',118,41,124,44],['Q',132,45,133,52],['L',147,55],['L',129,61],
    ['C',119,73,107,82,88,78],['L',70,89],['L',75,77],['L',53,85],['L',62,74],
    ['Q',39,74,23,80],['L',36,65],['Z']];
  // Single-colour harbour mural, not another white-bordered die-cut: wide
  // lavender silhouette carries from across the lane, with darker wing cuts.
  line(g,bird,'#514560',5);
  shape(g,bird,'#b59ed2');
  shape(g,[['M',43,17],['Q',75,38,91,49],['L',82,56],['L',63,52],['Q',53,36,43,17],['Z']],'#625c77');
  poly(g,[[13,60],[45,52],[67,53],[50,61],[65,59],[45,68],[28,74],[38,62]],'#766985');
  poly(g,[[130,52],[147,55],[131,58]],'#bbabb4');circle(g,126,50,2.1,INK);
  poly(g,[[138,58],[151,61],[145,74],[138,69],[130,74]],'#bd8692');
  line(g,[['M',52,91],['Q',62,88,68,84]],INK,2.5);line(g,[['M',42,93],['L',46,92]],INK,2.5);
}

// 5 – a harbour-window souvenir; the white hull, amber porthole cabin
// and two curling wakes are one cut, not an interchangeable safety label.
function ferry(g){
  shape(g,[['M',24,74],['L',24,49],['C',26,-1,130,-1,137,49],['L',137,73],
    ['Q',119,90,103,85],['Q',87,99,69,88],['Q',45,98,24,74],['Z']],SEA,true);
  circle(g,104,29,11,SUN);
  line(g,[['M',34,49],['Q',61,22,86,32]],FOAM,2.5);
  poly(g,[[43,57],[118,57],[105,70],[61,73]],PAPER);
  poly(g,[[54,54],[61,40],[91,38],[100,53]],SUN);
  poly(g,[[65,44],[75,43],[74,50],[62,51]],INK);poly(g,[[80,43],[89,42],[94,49],[79,50]],INK);
  poly(g,[[90,38],[91,26],[98,25],[95,38]],RED);
  for(const [y,x] of [[73,33],[81,42]])line(g,[['M',x,y],['Q',x+9,y+5,x+18,y],
    ['Q',x+26,y-5,x+36,y],['Q',x+45,y+5,x+54,y],['Q',x+63,y-5,x+72,y],['Q',x+79,y+4,x+86,y]],FOAM,3.3);
}

// 6 – freight co-operative's scalloped, hand-cancelled parcel stamp.
function freight(g){
  const ring=[];for(let i=0;i<40;i++){const a=i*TAU/40,r=i%2?35:39;ring.push([72+r*Math.cos(a),54+r*Math.sin(a)]);}
  poly(g,ring,RED,true);circle(g,72,54,28,INK);circle(g,72,54,24,SUN);
  poly(g,[[51,48],[71,38],[94,45],[75,56]],PAPER);
  poly(g,[[51,51],[73,59],[73,76],[51,66]],BLUE);poly(g,[[76,59],[94,49],[94,66],[76,76]],SEA);
  line(g,[['M',61,44],['L',83,51],['L',83,58]],RED,3.5);
  for(let k=0;k<3;k++)line(g,[['M',101,59+k*7],['C',116,50+k*7,119,62+k*7,139,52+k*7]],INK,3);
}

// 7 – opposing swallowtails on salvaged signal spars. One red split flag
// and one diamond-bearing blue flag make a recognisable asymmetric cut.
function flags(g){
  shape(g,[['M',24,17],['L',69,24],['L',59,35],['L',72,41],['L',45,48],
    ['L',76,66],['L',111,45],['L',94,41],['L',103,31],['L',92,24],['L',136,13],
    ['L',134,52],['L',120,52],['L',86,73],['L',106,86],['L',100,93],['L',77,78],
    ['L',52,93],['L',47,86],['L',68,73],['L',35,52],['L',25,52],['Z']],PAPER,true);
  poly(g,[[29,23],[64,28],[53,35],[66,41],[29,47]],RED);
  poly(g,[[97,26],[132,18],[130,46],[99,41],[108,32]],BLUE);
  poly(g,[[109,32],[117,24],[123,31],[116,39]],SUN);
  line(g,[['M',30,47],['L',101,89]],INK,4);line(g,[['M',130,47],['L',51,89]],INK,4);
  circle(g,76,75,5.2,SUN);
}

// 8 – a crab made of a reel drum and two spanners; the silhouette is
// playful but belongs to the terminal's mechanical service crew.
function spoolCrab(g){
  const body=[['M',19,22],['L',29,35],['L',38,32],['L',36,20],['Q',55,27,47,45],['L',57,53],
    ['Q',79,39,103,51],['L',112,43],['Q',105,28,121,18],['L',120,30],['L',130,33],['L',139,20],
    ['Q',151,44,130,51],['L',116,65],['L',132,68],['L',142,78],['L',125,75],
    ['L',116,73],['L',128,84],['L',132,91],['L',113,83],['L',104,76],['Q',80,94,58,77],
    ['L',44,87],['L',30,89],['L',44,75],['L',32,77],['L',20,81],['L',28,68],['L',46,62],
    ['L',35,52],['Q',12,47,19,22],['Z']];
  // The night crew's faded two-ink graffiti (no frame or white backing).
  const key='#573c53';
  line(g,body,key,5);
  for(const [x,y,length] of [[23,42,11],[49,65,22],[56,70,10],[93,77,16],[127,45,11]]) {
    line(g,[['M',x,y],['L',x,y+length]],key,1.8);
    circle(g,x,y+length,1.6,key);
  }
  shape(g,body,'#e28c8d');
  line(g,[['M',63,35],['L',57,16],['L',74,25],['L',79,10],['L',87,25],['L',104,16],['L',98,34],['Z']],key,4);
  poly(g,[[61,20],[74,29],[79,16],[87,28],[100,20],[96,33],[65,34]],SUN);
  shape(g,[['M',53,59],['Q',77,43,107,57],['Q',105,80,82,81],['Q',59,83,53,59],['Z']],'#8e596e');
  for(const x of [70,90]){circle(g,x,61,5.8,'#e0b2ba');circle(g,x+1.6,61,2.4,'#6c5364');}
  line(g,[['M',70,71],['Q',80,78,90,70]],'#e4bec1',2.6);
  line(g,[['M',20,41],['Q',25,48,33,46]],SUN,2.4);
}

// 9 – rapid-transfer club: three interlocking, hand-cut K/L/P letters and
// a detached speed flash; no fallback-font differences in offline captures.
function express(g){
  poly(g,[[10,68],[22,37],[54,35],[61,24],[74,32],[135,24],[148,32],[140,64],
    [121,80],[68,84],[59,90],[47,86],[20,88],[26,74]],PLUM,true);
  poly(g,[[33,43],[42,42],[37,55],[53,41],[65,39],[47,56],[54,72],[42,73],[35,60],[31,75],[22,76]],PAPER);
  poly(g,[[67,40],[78,39],[69,64],[88,62],[85,70],[55,74]],FOAM);
  poly(g,[[96,36],[124,33],[131,39],[127,51],[120,56],[101,58],[97,68],[87,69]],SUN);
  poly(g,[[106,43],[119,41],[117,47],[104,49]],PLUM);
  poly(g,[[119,65],[139,55],[128,66],[138,65],[118,76],[125,68]],PAPER);
}
// 10 – the longshore crew's eel. Heavy, overlapping sweeps keep the silhouette
// readable from the next platform. A dry overspray and a few hanging drips
// distinguish a hand-sprayed mark from the paper cuts around the ticket office.
function nightShift(g) {
  const tar='#293347', wash='#6dc7b9', coral='#ef7158';
  const eel=[['M',12,73],['Q',27,57,24,32],['L',42,44],['L',57,26],
    ['Q',58,49,44,62],['C',64,63,64,39,84,30],['L',79,18],['L',106,25],
    ['Q',132,18,149,40],['L',125,49],['L',140,59],['Q',121,75,98,61],
    ['C',76,54,76,96,29,79],['L',36,71],['Z']];
  g.save();
  g.globalAlpha=.24;
  line(g,eel,tar,12);
  for (const [x,y,r] of [[11,55,2],[19,47,3],[10,80,2],[55,20,2],[78,32,3],
    [135,18,1.5],[146,24,3],[147,69,2.5],[110,78,2],[82,88,2],[38,94,1.6]])
    circle(g,x,y,r,tar);
  g.restore();
  for (const [x,y,h] of [[21,71,13],[36,72,16],[60,76,19],[66,72,11],[108,62,18],[133,60,14]]) {
    line(g,[['M',x,y],['L',x,y+h]],tar,1.8);
    circle(g,x,y+h,1.6,tar);
  }
  line(g,eel,tar,8); shape(g,eel,wash);
  shape(g,[['M',93,32],['Q',124,19,146,39],['L',118,49],['L',136,59],
    ['Q',117,69,102,58],['L',80,57],['Z']],coral);
  poly(g,[[88,37],[97,24],[99,40],[108,29],[102,52],[89,52],[83,62],[81,46]],tar);
  poly(g,[[97,30],[105,29],[94,47],[99,46],[83,64],[89,46],[85,47]],PAPER);
  line(g,[['M',45,68],['C',65,72,65,52,80,42]],PAPER,4.1);
  line(g,[['M',28,44],['L',34,56],['L',45,45]],SEA,3);
  circle(g,119,38,8.4,tar); circle(g,121,38,4.6,PAPER); circle(g,123,38,2.4,tar);
  poly(g,[[121,48],[130,45],[129,52],[136,47],[136,52],[145,50],[136,58]],PAPER);
  line(g,[['M',77,85],['Q',100,71,144,77],['L',107,83]],tar,3);
  line(g,[['M',89,91],['L',117,85]],coral,3.5);
  line(g,[['M',65,30],['L',62,12],['M',70,26],['L',75,17]],coral,4);
}

// 11 – layers of ticket stubs, a dockworker's buoy patch and a hand-cut
// flying fish. Rotate each print independently, not the whole cluster.
function ticketSwap(g) {
  g.save();g.translate(94,38);g.rotate(.24);
  poly(g,[[-42,-18],[40,-18],[40,-3],[36,0],[40,3],[40,18],[-42,18]],RED,true);
  for(let x=-35;x<1;x+=7) box(g,x,-11,3,21,PAPER);
  poly(g,[[8,-10],[29,-10],[19,0],[28,0],[6,12],[12,3],[3,3]],PAPER);
  g.restore();
  circle(g,37,38,25,PAPER);circle(g,37,38,22,INK);circle(g,37,38,18,SUN);
  circle(g,37,38,10,INK);
  for (let i=0;i<4;i++) {
    g.save();g.translate(37,38);g.rotate(i*TAU/4+.54);
    box(g,-3,9,6,9,PAPER);g.restore();
  }
  g.save();g.translate(68,68);g.rotate(-.28);
  poly(g,[[-51,-15],[-34,-7],[-19,-14],[-7,-28],[1,-15],[25,-15],[43,-1],
    [27,12],[6,15],[-13,23],[-9,14],[-34,6],[-51,15],[-44,0]],SEA,true);
  poly(g,[[-30,-4],[-13,-10],[-16,-4],[3,-6],[-19,5],[-16,-1]],FOAM);
  circle(g,19,-3,7,PAPER);circle(g,21,-3,4.3,INK);
  line(g,[['M',29,3],['L',38,0]],INK,3);
  g.restore();
  poly(g,[[113,72],[144,58],[150,78],[120,92]],PLUM,true);
  line(g,[['M',122,79],['L',125,72],['L',134,78],['L',137,68],['L',142,72]],PAPER,3);
}
const kinds=[courier,ferry,freight,flags,spoolCrab,express,nightShift,ticketSwap];
// Face-local metres, bottom-left + U right + V up; no relative positioning
// guesses against the viewport. Pair A/B by a half-turn, never by UV flip.
const placement=[
  [.49,2.92,.35,1.90], // departure_terrace: A +X, B -X; 7.4 × 2.4
  [.28,1.95,2.15,1.31], // central_island: OCT's outer +Z/-Z arms; 4.975 × 4.8
  [11.62,2.05,1.92,1.38], // gantry_warehouse_side: A +X, B -X; 14 × 3.6
  [.9,2.05,2,1.38], // cargo_warehouse_return: A +Z, B -Z; 6.5 × 4
  [.57,2.86,.48,1.94], // terminal_ground_wall_rear: A +X, B -X; 7 × 3
  [1.4,1.68,.24,.85], // ticket counter skirts and low freight cases
  [.76,3.70,.44,1.83], // long wall, central island cheeks and cargo
  [.31,1.74,.56,1.21], // beside the kiosk timetable, not on its glass
];

// The shared KRAKEN strip repeats across a face and ran under the departure
// ramp. Fit one complete copy (crop inside atlas row 3) to the open 4.2 m of
// that wall; the opposite face keeps the same single mark.
export const kelplineStripPlacements = [
  {id:3, x:14, y:768+34, w:680, h:190, place:[.32,3.58,.72,1.0], fx:[.72,.56]},
];

export function drawKelplineStickers(g,region){
  // Clamped face UVs sample past the print. Leave a genuine transparent
  // gutter INSIDE each returned atlas rectangle as well as between cells.
  const {x,y,w,h}=region,results=[];
  for(let i=0;i<kinds.length;i++){
    const left=x+Math.floor(i*w/kinds.length),right=x+Math.floor((i+1)*w/kinds.length);
    const r={x:left+4,y:y+4,w:right-left-8,h:Math.min(h-8, Math.ceil((right-left-8)*108/160))};
    g.save();
    try {
      g.beginPath();g.rect(r.x,r.y,r.w,r.h);g.clip();g.clearRect(r.x,r.y,r.w,r.h);
      // Use centred art coordinates, choosing the smaller scale to preserve
      // stencil aspect even if the parent's atlas allocation later changes.
      const scale=Math.min((r.w-12)/160,(r.h-12)/108);
      g.translate(r.x+(r.w-160*scale)/2,r.y+(r.h-108*scale)/2);g.scale(scale,scale);
      g.lineJoin='round';g.lineCap='round';
      kinds[i](g);
      // Original cuts in the INK, not painted-on grey lines. The exposed
      // substrate changes with the real wall underneath. Fixed seed: no
      // shimmer, cross-team disagreement, animation or per-frame cost.
      const flecks=[210,26,74,30,175,45,280,54][i];
      let seed=(i+1)*29377;
      const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
      g.globalCompositeOperation='destination-out';
      for(let j=0;j<flecks;j++){
        const u=10+140*rand(),v=12+82*rand(),len=.38+rand()**3*(i===4?9:4.4);
        g.globalAlpha=.45+.55*rand();
        line(g,[['M',u,v],['L',u+len,v-len*(i===0?.44:.20)]],INK,.32+rand()*.85);
      }
    } finally {g.restore();}
    results.push({id:i+4,...r,place:[...placement[i]],fx:[.72,.56]});
  }
  return results;
}
