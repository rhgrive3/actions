// Market-wall sticker sheets. These are original spot-colour drawings, not
// textured quads: the level shader prints them below gameplay ink. No fonts,
// images, randomness, or per-frame work. Numbers in place are face metres.
const INK = '#302c45', PAPER = '#fff1d3', HONEY = '#f1ad43';
const MINT = '#83d1b5', PINK = '#f276aa', VIOLET = '#bc9af4', PLUM = '#623b6c';

// Small fixed vocabulary of SVG-like drawing commands, replayed on Canvas2D
// (also works on a basic 2D context without Path2D or DOM).
function path(g, d, color, outline, weight=3) {
  const t = d.trim().split(/\s+/); let i=0;
  const n=()=>Number(t[i++]);
  g.beginPath();
  while(i<t.length) {
    switch(t[i++]) {
      case 'M': g.moveTo(n(),n()); break;
      case 'L': g.lineTo(n(),n()); break;
      case 'Q': g.quadraticCurveTo(n(),n(),n(),n()); break;
      case 'C': g.bezierCurveTo(n(),n(),n(),n(),n(),n()); break;
      case 'Z': g.closePath(); break;
      default: throw new Error('Invalid market sticker path');
    }
  }
  if(color){g.fillStyle=color;g.fill();}
  if(outline){g.strokeStyle=outline;g.lineWidth=weight;g.stroke();}
}
function oval(g,x,y,rx,ry,color,turn=0) {
  g.beginPath();g.ellipse(x,y,rx,ry,turn,0,Math.PI*2);g.fillStyle=color;g.fill();
}

// Match the glazed brick of the public washstands: a pressed enamel
// fountain tile, edged in brass, with a torn inspection ticket over one edge.
function patchSet(g) {
  const teal='#275b5e', brass='#caa774';
  const plate='M 16 28 L 29 15 L 114 15 L 128 29 L 128 79 L 115 92 L 29 92 L 16 79 Z';
  path(g,plate,teal,INK,6);
  path(g,plate,null,brass,3);
  // Short and tall jets spring from the same stone bowl.
  path(g,'M 65 29 Q 66 20 71 20 Q 78 21 77 29 L 72 47 Z',HONEY);
  path(g,'M 39 49 Q 42 26 55 33 Q 65 36 69 51 Q 58 39 51 43 L 47 49 Z M 103 49 Q 100 26 87 33 Q 77 36 73 51 Q 84 39 91 43 L 95 49 Z',PAPER);
  path(g,'M 32 54 L 110 54 Q 96 70 79 70 L 83 76 L 95 76 L 95 81 L 47 81 L 47 76 L 59 76 L 63 70 Q 46 70 32 54 Z',PAPER);
  path(g,'M 46 60 Q 66 68 91 60',null,teal,3);
  for(const x of [28,116])for(const y of [30,77])oval(g,x,y,2.3,2.3,brass);
  g.save();g.translate(119,80);g.rotate(-.24);
  path(g,'M -24 -9 L 21 -11 L 25 -3 L 21 -1 L 24 2 L 21 10 L -23 9 Z','#dc7556',PAPER,3);
  path(g,'M -16 4 L -12 -3 L -8 2 L -2 -4 L 3 2 M 7 -3 L 15 -3 M 8 2 L 13 2',null,INK,3);
  g.restore();
}

// A little cut-glass citrus half. The wedge divisions read without microtype
// even on the half-metre free end of the bakery fascia.
function citrus(g) {
  path(g,'M 26 39 Q 64 18 124 27 Q 147 34 137 58 Q 119 95 72 98 Q 40 96 26 68 Q 18 49 26 39 Z',PAPER,INK,3);
  path(g,'M 28 46 Q 77 23 134 34 Q 125 83 77 90 Q 43 95 28 46 Z','#689468',INK,3);
  path(g,'M 35 47 Q 82 30 126 38 Q 116 75 77 82 Q 48 85 35 47 Z','#ffba59');
  path(g,'M 82 42 L 53 69 M 82 42 L 73 78 M 82 42 L 98 70 M 82 42 L 117 53',null,PAPER,4);
  path(g,'M 71 29 Q 72 11 91 8 Q 94 27 71 29 Z',MINT,INK,3);
  oval(g,53,53,2.4,1.6,PAPER);oval(g,110,51,2,1.5,PAPER);
}

// Bootleg pier mixtape. Two separate reels, loose strip snagged outside the
// shell, and punched shell corners keep this from reading as another sign.
function tape(g) {
  g.save();g.translate(78,52);g.rotate(-.155);
  path(g,'M -56 -29 L 46 -33 L 56 -25 L 57 23 L 48 31 L -49 33 L -58 23 Z',PAPER,INK,3);
  path(g,'M -51 -23 L 47 -26 L 50 14 L -50 18 Z','#5e9296',INK,3);
  path(g,'M -46 -18 L 40 -20 L 43 -12 L -45 -9 Z',HONEY);
  path(g,'M -32 -2 L 26 -3 Q 35 -3 37 3 Q 38 12 28 13 L -31 14 Q -41 13 -39 6 Q -38 0 -32 -2 Z',INK);
  for(const x of [-26,26]) {oval(g,x,6,7,6.5,PAPER);oval(g,x,6,3.4,3.4,INK);}
  path(g,'M -27 28 L -20 18 L 23 17 L 31 26 Z','#a08080',INK,2);
  for(const x of [-46,44])oval(g,x,23,2.1,2.1,INK);
  path(g,'M -17 30 C -21 52 4 45 14 40 C 37 23 35 53 55 44',null,INK,3.5);
  g.restore();
}

// An improvised marker/spray tag, not lettering or a shop logo. The broken
// outline, two over-running strokes and short drips are intentionally uneven.
function roseTag(g) {
  const stroke='M 18 74 Q 28 46 56 38 Q 73 34 62 55 Q 53 71 41 73 Q 33 69 51 51 Q 73 29 83 32 Q 86 36 75 57 Q 63 77 75 70 Q 91 54 103 34 Q 107 29 108 36 L 96 63 Q 115 52 132 34 M 25 85 Q 68 72 109 68 Q 142 62 133 75 Q 129 83 117 85';
  path(g,stroke,null,'#652c55',11);path(g,stroke,null,PINK,6.1);
  path(g,'M 23 54 Q 31 30 48 25 M 103 23 L 116 14 L 112 27 M 137 43 L 145 37',null,'#a14672',3.5);
  path(g,'M 37 80 L 35 90 M 69 76 L 68 86 M 125 80 L 124 93',null,'#cb568d',2.5);
  path(g,'M 48 42 Q 53 40 57 40 M 80 67 L 85 60 M 92 72 L 104 70',null,'#ffd5d9',2);
  oval(g,17,60,2.6,2,'#a14672');oval(g,144,48,1.8,2.3,'#a14672');
}

// Noodle counter die-cut: the striped bowl is a bowl, not a second badge box.
function noodle(g) {
  const shell='M 24 50 Q 22 44 37 42 L 120 39 Q 135 36 138 45 Q 136 67 108 82 L 106 88 Q 87 99 56 93 L 52 87 Q 30 77 24 50 Z';
  path(g,shell,PAPER,INK,4);
  path(g,'M 30 52 Q 77 59 131 45 Q 120 73 96 81 Q 57 93 32 62 Z','#d8715e',INK,2);
  path(g,'M 41 66 Q 78 77 112 63 M 51 75 Q 77 82 100 75',null,PAPER,3.8);
  path(g,'M 32 48 Q 68 34 128 42 Q 103 53 46 53 Z',HONEY,INK,2);
  path(g,'M 49 47 Q 58 39 69 45 Q 81 49 91 40 M 81 44 Q 89 38 103 40',null,'#9c572e',2.2);
  path(g,'M 90 42 L 117 11 M 96 41 L 132 14',null,INK,3);
  path(g,'M 49 38 Q 34 30 49 23 Q 54 19 49 15 M 65 34 Q 54 28 62 21',null,'#5a877e',3.8);
}

// A root-vegetable produce sticker with scuffed skates. Long leafy ears,
// bent legs and off-register paper offset make a different silhouette again.
function radish(g) {
  path(g,'M 65 38 Q 45 31 47 13 Q 69 14 75 32 Q 77 13 91 8 Q 99 25 83 39 Q 99 26 113 31 Q 105 45 85 47',
    '#87b37a',INK,3);
  path(g,'M 64 36 Q 84 30 100 47 Q 111 64 90 78 Q 70 88 68 98 Q 62 91 62 81 Q 45 75 46 59 Q 48 43 64 36 Z',
    PAPER,INK,4);
  path(g,'M 49 54 Q 59 33 78 37 Q 95 39 101 56 Q 93 66 86 59 Q 77 68 70 60 Q 62 69 56 62 Q 52 64 48 62 Z','#e78488');
  oval(g,65,59,2.7,4,INK);oval(g,83,58,2.7,4,INK);
  path(g,'M 70 68 Q 77 73 82 65 M 48 61 L 35 65 L 29 61 M 100 59 L 111 51 L 122 52 M 66 82 L 52 89 L 39 84 M 79 84 L 87 95 L 105 93',null,INK,3);
  oval(g,38,85,8,3.4,MINT,-.15);oval(g,105,93,8,3.4,MINT,-.15);
}

// Hand-cut lavender sculpin under the market bridge. Negative slits, broken
// dorsal spines and one exaggerated gill are fish anatomy, not a copied mascot.
function pierFish(g) {
  const body='M 20 83 L 9 62 L 29 65 L 24 45 L 45 54 L 53 27 L 66 38 L 83 13 L 90 39 L 110 24 L 109 43 Q 125 45 134 59 L 145 65 L 135 71 L 147 75 L 136 83 Q 130 103 109 112 L 104 130 L 91 119 L 77 135 L 74 121 L 59 131 L 60 113 Q 40 110 26 99 L 13 102 L 23 91 L 8 88 Z';
  path(g,body,'#73579a');
  g.save();g.translate(-2,-3);path(g,body,VIOLET);g.restore();
  path(g,'M 26 74 L 45 79 L 35 68 M 36 102 L 48 98 L 43 107 M 59 46 L 65 54 L 74 39',
    null,'#956ac2',4.5);
  path(g,'M 72 65 Q 87 50 107 54 Q 112 54 116 57 Q 112 77 95 84 Q 79 86 72 65 Z',INK);
  path(g,'M 80 64 Q 93 57 108 58 Q 108 70 96 75 Q 84 77 80 64 Z','#eee0ff');
  path(g,'M 94 61 L 101 60 L 99 69 L 93 71 Z',INK);
  path(g,'M 89 93 Q 109 94 130 78 Q 124 96 109 102 Q 95 106 89 93 Z',PLUM);
  path(g,'M 70 86 Q 67 101 81 111 M 61 81 Q 55 97 68 110 M 37 52 L 47 59',null,'#f2daff',3.7);
  // Negative cuts stay transparent so concrete actually shows through.
  g.save();g.globalCompositeOperation='destination-out';
  path(g,'M 52 25 L 64 42 M 17 87 L 35 86 M 113 112 L 104 107',null,INK,3.4);
  g.restore();
  path(g,'M 123 124 L 138 117 L 133 126 L 145 122 M 125 132 L 145 129',null,'#9e73c4',2.6);
  oval(g,118,133,1.6,1.4,VIOLET);oval(g,147,112,1.8,2.3,'#956ac2');
}

// An old two-pass yard stencil: a breaking wave with a fish-shaped cutout.
// The bars read as a market maker's mark, not a direction to the objective.
function basinStencil(g) {
  const chalk='#e8dabc', shadow='#ada99b';
  path(g,'M 17 76 Q 34 72 42 50 Q 52 19 87 23 Q 107 25 116 42 Q 102 34 86 40 Q 75 44 76 54 Q 81 71 105 69 Q 125 68 139 55 Q 124 82 94 86 Q 67 87 57 69 Q 45 86 23 89 Z',shadow);
  path(g,'M 15 73 Q 31 70 39 48 Q 50 16 85 20 Q 106 22 113 39 Q 100 32 84 37 Q 72 41 73 52 Q 76 69 102 66 Q 123 65 136 52 Q 123 79 92 82 Q 66 84 55 66 Q 42 83 20 86 Z',chalk);
  path(g,'M 71 89 L 89 89 L 78 99 L 60 99 Z M 95 88 L 112 84 L 100 97 L 84 99 Z M 118 81 L 135 72 L 124 88 L 108 95 Z',chalk);
  g.save();g.globalCompositeOperation='destination-out';
  path(g,'M 46 56 Q 52 39 66 37 L 70 32 L 71 39 L 78 40 Q 64 43 60 53 L 49 61 Z M 47 55 L 40 54 L 44 65 L 51 59 Z','#000');
  path(g,'M 31 78 L 44 72 M 58 27 L 65 30 M 93 74 L 103 73 M 103 77 L 106 76',null,'#000',1.7);
  g.restore();
}

// Pier service board: an enamel "mind the hanging load" triangle, old tape,
// crossed-out freight numbers and hand-marked labels. Blank gaps deliberately
// let the concrete, and then player ink, continue between the separate prints.
function servicePier(g) {
  // Clipped corners, twin rivets and a suspended crate readable at street
  // distance. Use a broad solid pictogram rather than fine lines in shadow.
  const navy='#293c47', enamel='#f5dfac';
  g.save();g.translate(48,45);g.rotate(-.045);
  const panel='M -29 -33 L 29 -33 L 34 -28 L 34 28 L 29 33 L -29 33 L -34 28 L -34 -28 Z';
  path(g,panel,enamel,navy,3);
  path(g,'M -34 17 L 34 17 L 34 28 L 29 33 L -29 33 L -34 28 Z',navy);
  path(g,'M -24 12 L 0 -28 L 24 12 Z',HONEY,navy,3);
  path(g,'M 0 -17 L 0 -11 L -10 0 L 10 0 L 0 -11',null,navy,2.6);
  path(g,'M -11 -1 L 11 -1 L 11 8 L -11 8 Z',navy);
  path(g,'M -6 1 L -6 5 M 6 1 L 6 5',null,HONEY,2);
  for (const x of [-23,-12,-1,10]) path(g,`M ${x} 28 L ${x+5} 22 L ${x+10} 22 L ${x+5} 28 Z`,enamel);
  for (const x of [-28,28]) oval(g,x,-26,1.8,1.8,navy);
  g.restore();
  g.save();g.globalAlpha=.72;
  path(g,'M 11 86 Q 20 79 29 84 Q 34 90 26 94 Q 19 98 19 93 Q 20 89 32 82 M 27 96 Q 43 88 37 80 M 37 93 L 45 86',null,'#746978',2.5);
  path(g,'M 9 100 Q 25 95 43 96 M 12 103 L 23 101',null,'#7b6878',1.5);
  path(g,'M 88 30 L 101 22 L 97 32 L 112 24 M 100 36 L 114 32',null,'#7797a0',2.2);
  path(g,'M 120 27 L 123 18 L 126 24 L 132 17 M 119 31 L 132 29',null,'#927b65',1.8);
  g.restore();
  g.save();g.translate(90,67);g.rotate(.085);
  path(g,'M -18 -10 L 17 -9 L 17 9 L -16 10 L -18 6 Z','#e2d8c6','#776d65',1.2);
  path(g,'M -12 -3 L 0 -3 M -12 0 L 11 0 M -12 3 L 5 3',null,'#817268',1.25);
  path(g,'M -16 -12 L -9 -12 L -9 -6 L -16 -6 Z','#c4ac7b');g.restore();
  path(g,'M 108 80 Q 117 58 127 64 Q 132 68 121 76 Q 113 82 115 75 Q 121 68 136 64 M 122 82 L 139 70 M 127 86 L 142 82',null,'#a57580',2.6);
  path(g,'M 81 91 L 84 88 L 97 88 M 90 92 L 102 91',null,'#887b6b',1.4);
}

// Pale grease-pencil script and adjacent old stencils on the damp side of
// the canal. A narrow strip of substrate remains below and above this line;
// it never paints over the water surface or the metal coping.
function canalChalk(g) {
  g.save();g.globalAlpha=.83;
  const long='M 10 17 Q 19 6 25 6 Q 29 8 21 14 Q 13 20 15 16 Q 18 11 32 8 Q 35 9 29 14 Q 24 19 28 18 Q 39 11 44 5 M 37 17 Q 47 8 52 9 Q 57 11 53 14 Q 47 18 43 17 M 19 23 Q 36 18 58 18';
  path(g,long,null,'#c0bca9',2.1);
  path(g,'M 15 23 L 26 21 M 51 20 L 64 17 M 67 11 L 73 8 L 70 15 L 77 12',null,'#c3baae',1.35);
  path(g,'M 86 20 Q 91 8 97 6 Q 99 8 95 13 Q 99 10 104 11 Q 106 13 100 15 M 88 23 L 104 20',null,'#7e9886',1.65);
  path(g,'M 124 19 Q 115 16 119 10 Q 121 7 126 10 Q 128 4 133 7 Q 137 7 136 13 Q 143 10 145 14 Q 146 20 135 23 L 136 17 Q 126 23 125 20',null,'#bd8ba0',2);
  path(g,'M 135 26 L 147 22 M 145 8 L 148 6',null,'#b08897',1.4);
  g.restore();
  // Compact worn metal registration strip, with asymmetric chipped corner.
  path(g,'M 73 19 L 80 18 L 81 22 L 79 24 L 73 24 Z','#ae8e59');
  path(g,'M 75 22 L 79 20',null,'#685e50',.9);
}

const PRINTS = [
  [patchSet,[.30,1.40,.51,1.06],112], [citrus,[3.03,.70,.47,.55],112],
  [tape,[1.1,2.25,1.02,1.55],112], [roseTag,[6.55,2.65,5.14,1.80],112],
  [noodle,[3.56,2.05,.66,1.48],112], [radish,[5.9,2.18,.85,1.52],112],
  [pierFish,[1.70,2.02,1.45,1.98],149], [basinStencil,[7.7,4.2,1.1,2.9],112],
];
// Tidewater has no level surfaces using shared strip ids 0/3. Those two
// stage-local table entries can point into the same compact region; other
// stages still use their shared strip pixels. Nothing touches the shared rows.
const PRINT_IDS=[4,5,6,7,8,9,10,11,0,3];
PRINTS.push([servicePier,[.30,3.35,.58,2.48],112],
  [canalChalk,[.36,1.86,2.50,.38],32]);

export function drawTidewaterStickers(g, region) {
  return PRINTS.map(([draw,place,vh],i)=>{
    // Leave 6 atlas pixels between adjacent sample rects, then another 5%
    // transparent apron INSIDE each rect. Clamped shader UVs outside a decal
    // must sample transparent texels, including under bilinear filtering.
    const left=region.x+Math.floor(i*region.w/PRINTS.length);
    const right=region.x+Math.floor((i+1)*region.w/PRINTS.length);
    const gap=Math.max(1,Math.min(3,Math.floor(Math.min(right-left,region.h)/16)));
    const x=left+gap,y=region.y+gap,w=right-left-2*gap,h=region.h-2*gap;
    g.save();
    try {
      g.beginPath();g.rect(x,y,w,h);g.clip();
      g.translate(x+w*.05,y+h*.05);g.scale(w*.90/160,h*.90/vh);
      g.lineJoin='round';g.lineCap='round';draw(g);
    } finally { g.restore(); }
    return {id:PRINT_IDS[i],x,y,w,h,place:[...place],fx:i >= 8 ? [.57,.60] : i === 7 ? [.75,.86] : [.48,.52]};
  });
}
