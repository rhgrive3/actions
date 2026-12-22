// Menu pictures for the stages whose geometry is fetched at run time. Each is an original poster of
// the kind of place the stage is (a mine, a market, a ship), drawn here from plain shapes: no source
// geometry, no source pixels, and no claim about the stage's layout.
const channel = (hex, i) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
const mix = (a, b, t) => '#' + [0, 1, 2].map(i => Math.round(channel(a, i) * (1 - t) + channel(b, i) * t).toString(16).padStart(2, '0')).join('');
const range = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join('');

// Drawing kit bound to one palette: far (haze), a (main), b (second), c (accent), ground.
function kit(palette, dusk) {
  const night = '#33175c';
  const tone = c => dusk ? mix(c, night, .46) : c;
  const dark = c => mix(c, dusk ? '#170b33' : '#1c1a4a', .36), light = c => mix(c, dusk ? '#ff9b7a' : '#ffffff', .32);
  const k = {
    far: dusk ? '#7a3f78' : palette.far, a: tone(palette.a), b: tone(palette.b), c: dusk ? mix(palette.c, night, .16) : palette.c,
    ground: tone(palette.ground), white: dusk ? '#e9c4d2' : '#ffffff', ink: dusk ? '#1b0f38' : '#231f4d', lit: dusk ? '#ffd96b' : light(palette.far), glass: dusk ? '#ffd96b' : '#7fd0f5', dark, light,
    r: (x, y, w, h, c) => `<path d="M${x} ${y}h${w}v${h}h${-w}z" fill="${c}"/>`,
    p: (d, c) => `<path d="M${d}Z" fill="${c}"/>`,
    s: (d, c, w = 6) => `<path d="M${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`,
    o: (x, y, r, c) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`,
    ring: (x, y, r, c, w = 6) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${c}" stroke-width="${w}"/>`,
  };
  // a block seen slightly from the left and above
  k.box = (x, y, w, h, d, c) => k.r(x, y, w, h, c) + k.p(`${x + w} ${y}l${d} ${-d * .5}v${h}l${-d} ${d * .5}`, dark(c)) + k.p(`${x} ${y}l${d} ${-d * .5}h${w}l${-d} ${d * .5}`, light(c));
  k.grid = (x, y, cols, rows, w, h, gx, gy, c = k.lit) => `<path d="${range(rows, j => range(cols, i => (i * 7 + j * 5) % 6 === 0 && dusk ? '' : `M${x + i * gx} ${y + j * gy}h${w}v${h}h${-w}z`))}" fill="${c}"/>`;
  k.awning = (x, y, w, n, c) => range(n, i => k.p(`${x + i * w / n} ${y}h${w / n}l${(i - n / 2 + 1) * 3} 34q${-w / n / 2} 12 ${-w / n} 0`, i % 2 ? k.white : c));
  k.crane = (x, y, h, l, c) => k.s(`${x} ${y}v${-h}M${x - l * .3} ${y - h}h${l * 1.3}M${x} ${y - h - 34}L${x + l * .9} ${y - h}M${x} ${y - h - 34}L${x - l * .25} ${y - h}M${x} ${y - h}v-34M${x + l * .72} ${y - h}v46`, c, 7) + k.r(x + l * .72 - 12, y - h + 46, 24, 20, k.c);
  k.palm = (x, y, h) => k.s(`${x} ${y}q10 ${-h * .5} 2 ${-h}`, dark(k.b), 7) + range(6, i => k.s(`${x + 2} ${y - h}q${(i - 2.5) * 12} ${-22 + Math.abs(i - 2.5) * 6} ${(i - 2.5) * 20} ${4 + Math.abs(i - 2.5) * 7}`, tone('#2fae74'), 9));
  k.water = (y, c) => k.r(-200, y, 1500, 560 - y, c) + range(16, i => k.s(`${(i * 97) % 1160 - 140} ${y + 14 + (i * 37) % 90}h${40 + i * 7}`, light(c), 4));
  return k;
}

const P = (sky, haze, far, a, b, c, ground) => ({ sky, haze, far, a, b, c, ground });
const PLACES = {
  scorch: [P('#3fb5e8', '#ffe9b8', '#e9b58a', '#d9713c', '#a8452f', '#35c2a0', '#c98146'), k =>
    k.p('0 300L70 190h110l40 60h70l30-90h120l50 80h90l60-110h100l60 60v250H0', k.far) +
    k.p('110 420L150 150h150l26 70 16 200', k.a) + k.p('300 150l60-20 40 290h-58l-16-200', k.dark(k.a)) + k.p('150 150l60-20h150l-60 20', k.light(k.a)) +
    range(4, i => k.r(136 - i * 6, 196 + i * 52, 206 + i * 8, 14, k.b)) +
    k.p('520 420l24-230h140l34 230', k.a) + k.p('684 190l50-18 30 248h-46', k.dark(k.a)) + k.p('544 190l50-18h140l-50 18', k.light(k.a)) + range(3, i => k.r(538 - i * 6, 236 + i * 56, 158 + i * 10, 14, k.b)) +
    k.s('330 214Q440 268 548 214', k.ink, 7) + range(9, i => k.r(338 + i * 24, 214 + 26 * (1 - ((i - 4) / 4.4) ** 2), 16, 8, k.c)) + k.palm(230, 132, 50)],
  hagglefish: [P('#38c2dd', '#fff0b5', '#9fd6d2', '#f2674a', '#c98a4d', '#ffc531', '#d8a56a'), k =>
    k.p('0 270l90-40 80 20 100-70 90 60 120-30 100 40 110-50 110 40v220H0', k.far) +
    k.box(170, 220, 180, 170, 34, k.b) + k.awning(156, 196, 214, 8, k.a) + k.r(190, 262, 140, 60, k.ink) + range(5, i => k.o(208 + i * 26, 300, 13, i % 2 ? k.c : k.a)) +
    k.box(420, 180, 210, 210, 40, k.light(k.b)) + k.awning(404, 160, 246, 9, k.c) + k.r(446, 232, 160, 66, k.ink) + range(4, i => k.p(`${460 + i * 38} 288q14-30 28 0l8-10v20z`, i % 2 ? k.white : k.a)) +
    k.s('60 120Q230 190 400 118T760 130', k.ink, 4) + range(9, i => k.o(96 + i * 78, 142 + Math.sin(i * 1.7) * 13, 17, i % 3 ? k.a : k.c) + k.r(90 + i * 78, 122 + Math.sin(i * 1.7) * 13, 12, 5, k.ink))],
  inkblot: [P('#56b9f0', '#fbe6f2', '#b7c9ea', '#f4f1ea', '#e85f8a', '#ffd02e', '#8fc76c'), k =>
    k.p('0 300q110-90 240-40t260-30 300 10v210H0', k.far) + k.box(130, 200, 200, 200, 44, k.a) + k.grid(152, 224, 5, 4, 24, 26, 34, 40) + k.box(500, 160, 150, 240, 40, k.a) + k.grid(520, 184, 3, 5, 28, 26, 42, 40) +
    k.p('300 400V250q0-110 110-110t110 110v150h-54V250q0-58-56-58t-56 58v150', k.b) + k.p('520 250v150l24-12V240q0-90-70-108 46 30 46 118', k.dark(k.b)) +
    k.s('410 262l70-150', k.ink, 16) + k.p('470 128l30-60q22 8 26 28l-34 48', k.c) + k.o(396, 300, 30, k.c) + k.s('396 300q-30 40 10 74', k.c, 12)],
  mako: [P('#ff8f5a', '#ffe9a6', '#f3bf8c', '#2bb7a8', '#f6f1e4', '#ff3f7f', '#7c80a8'), k =>
    k.p('0 290h100v-60h90v40h120v-90h80v70h140v-50h90v40h180v210H0', k.far) + k.box(150, 190, 430, 210, 60, k.b) + k.r(150, 190, 430, 62, k.a) + k.p('580 190l60-30v62l-60 30', k.dark(k.a)) +
    k.box(270, 110, 190, 74, 26, k.c) + k.p('296 150q34-38 80-14l28-18-8 34 8 30-28-14q-46 22-80-18', k.white) + k.o(322, 146, 5, k.ink) +
    range(5, i => k.r(172 + i * 80, 276, 64, 124, k.lit) + k.r(200 + i * 80, 276, 6, 124, k.a)) +
    range(3, i => `<g transform="translate(${560 + i * 46} ${330 + i * 8})">` + k.s('0 0h14l12 44h46l10-32H18M30 58h40', k.ink, 6) + k.o(34, 68, 7, k.ink) + k.o(66, 68, 7, k.ink) + '</g>')],
  brinewater: [P('#46b3c9', '#e6f6d8', '#9ccabb', '#c9c1a4', '#7c8f78', '#ff7d4d', '#5e9c86'), k =>
    k.p('0 280q90-140 200-70t170-40 180 50 250-70v300H0', k.far) + range(4, i => k.box(140 + i * 24, 370 - i * 44, 470 - i * 70, 44, 40, i % 2 ? k.b : k.a) + k.r(170 + i * 24, 362 - i * 44, 410 - i * 70, 11, '#4fe0d6')) +
    range(4, i => k.box(256 + i * 62, 128 + (i % 2) * 26, 28, 112 - (i % 2) * 26, 12, k.light(k.a))) + k.box(240, 104, 170, 26, 20, k.a) +
    range(5, i => k.s(`${180 + i * 100} ${250 - (i % 2) * 40}q-26-34 0-66t0-70`, k.white, 13).replace('/>', ' opacity=".55"/>')) + k.p('600 400l20-80h60l26 80', k.b) + k.o(650, 306, 20, k.c)],
  airport: [P('#2f9ff0', '#e8f7ff', '#a9cdeb', '#f3f6fa', '#6c86b6', '#ff5a36', '#9aa9c4'), k =>
    k.p('0 320h140l30-30h200l30 30h400v130H0', k.far) + k.box(90, 280, 330, 110, 40, k.a) + k.grid(108, 302, 11, 2, 22, 28, 28, 40, k.glass) +
    k.p('470 400l16-220h40l16 220', k.a) + k.p('526 180l18-8 22 220-24 8', k.dark(k.a)) + k.p('446 180l-16-62h152l-16 62', k.b) + k.r(438, 132, 136, 28, k.lit) + k.r(452, 104, 108, 14, k.a) + k.s('506 104V52', k.ink, 6) + k.o(506, 50, 8, k.c) +
    `<g transform="translate(130 60) rotate(-9)">` + k.p('0 60q20-26 70-26h190q46 0 60 26-14 22-60 22H60Q20 82 0 60', k.white) + k.p('0 60L-26-6h34l52 42', k.c) + k.p('130 62l-60 66h34l96-62', k.b) + k.p('150 36l-34-42h24l66 42', k.b) + range(7, i => k.o(110 + i * 24, 50, 6, k.ink)) + '</g>'],
  barnacle: [P('#49bdf2', '#fff3c4', '#bcd9e6', '#fff4e0', '#f28a3c', '#e8407c', '#d6c6a8'), k =>
    k.p('0 300h180v-70h120v40h200v-60h140v90h160v150H0', k.far) + k.box(140, 210, 460, 190, 60, k.a) + k.p('200 210q170-140 340 0', '#8fe0ee') + k.s('200 210q170-140 340 0M285 158v52M370 140v70M455 158v52', k.white, 8) +
    range(3, i => k.r(160 + i * 146, 240, 126, 60, [k.c, k.b, '#2bb58f'][i])) + k.grid(172, 254, 9, 1, 26, 30, 49, 40, k.lit) +
    k.p('230 400l150-94h70L300 400', k.b) + k.s('222 394l150-94h86M292 400l160-100', k.ink, 7) + range(6, i => k.s(`${252 + i * 27} ${390 - i * 17}h48`, k.light(k.b), 4)) + k.palm(560, 404, 120) + k.palm(110, 410, 150)],
  bluefin: [P('#e6a24a', '#ffe7ab', '#d2a06d', '#7a8798', '#b4552f', '#ffc62e', '#8a6a55'), k =>
    k.p('0 330l120-90 90 50 130-120 130 100 110-60 220 130v110H0', k.far) + k.box(150, 280, 150, 120, 36, k.b) + k.grid(168, 300, 3, 2, 26, 26, 40, 42) +
    k.s('430 400L470 120M600 400L540 120M448 280h134M440 340h154M460 190h96M448 280l108-90M594 340L460 280', k.ink, 9) + k.ring(505, 116, 46, k.c, 12) + k.s('505 72v88M461 116h88M474 85l62 62M536 85l-62 62', k.c, 5) + k.box(456, 156, 98, 20, 20, k.a) +
    k.p('230 250l236-104v22L240 276', k.a) + range(7, i => k.o(258 + i * 30, 238 - i * 13, 12, k.ink)) + k.box(620, 330, 90, 70, 26, k.a) + k.p('626 330l20-24h50l18 24', k.ink)],
  crableg: [P('#58c6ea', '#f7fbe6', '#a8cfe0', '#3f7fd0', '#e7edf3', '#ff7b2e', '#7f92a8'), k =>
    k.p(range(9, i => `${i ? 'M' : ''}${i * 92 - 20} ${180 + (i * 53) % 90}h76v270h-76z`).replace(/z$/, ''), k.far) + k.box(210, 120, 120, 280, 40, k.a) + k.grid(224, 138, 4, 8, 18, 18, 25, 32) + k.box(420, 70, 110, 330, 40, k.b) + k.grid(434, 90, 3, 10, 22, 16, 30, 30, '#6fb9e8') +
    range(5, i => k.r(570, 190 + i * 44, 130, 9, k.c)) + range(4, i => k.r(570 + i * 40, 160, 9, 240, k.c)) + k.crane(610, 190, 90, 130, k.ink) + k.box(330, 280, 90, 120, 26, k.c) + k.grid(344, 298, 3, 3, 16, 18, 24, 32)],
  eeltail: [P('#ff9e6b', '#ffe6b0', '#e7ae93', '#5a9fc4', '#d9604f', '#ffd23e', '#6f6a94'), k =>
    k.p('0 260h80v-50h100v70h110v-90h90v60h130v-40h120v60h170v180H0', k.far) + range(4, i => k.box(130 + i * 130, 250 - (i % 2) * 60, 100, 160 + (i % 2) * 60, 34, [k.a, k.b, k.light(k.a), k.dark(k.b)][i]) + k.p(`${118 + i * 130} ${250 - (i % 2) * 60}l62-40 82 24-10 16z`, k.ink) + k.grid(146 + i * 130, 270 - (i % 2) * 60, 2, 3, 26, 26, 42, 44)) +
    k.r(-200, 158, 1500, 16, k.ink) + k.box(300, 112, 230, 46, 26, k.c) + k.grid(316, 122, 6, 1, 26, 20, 36, 30, k.ink) + k.s('90 450V96M56 116h68M62 136h56M90 104Q400 190 720 84M90 128Q400 220 720 110M720 450V74M690 90h60', k.ink, 6)],
  flounder: [P('#5fc3ee', '#ffeccb', '#b8d3dc', '#f3e3c8', '#d98f6a', '#ec4b62', '#8fb36a'), k =>
    k.p('0 310q200-110 400-50t400-30v220H0', k.far) + range(3, i => k.box(110 + i * 200, 150 - (i === 1) * 50, 160, 250 + (i === 1) * 50, 46, i === 1 ? k.b : k.a) + range(i === 1 ? 6 : 5, j => k.r(122 + i * 200, 172 - (i === 1) * 50 + j * 48, 136, 26, k.lit) + k.r(116 + i * 200, 190 - (i === 1) * 50 + j * 48, 148, 12, k.white) + (j % 2 ? k.r(140 + i * 200 + j * 9, 182 - (i === 1) * 50 + j * 48, 26, 18, k.c) : ''))) +
    k.box(350, 66, 50, 34, 16, k.c) + k.s('352 100l-6 0M398 100h8', k.ink, 6) + k.o(90, 404, 34, '#3fa568') + k.o(300, 408, 28, '#3fa568') + k.o(510, 406, 32, '#3fa568')],
  hammerhead: [P('#4aa9ea', '#ffe5c2', '#a9c5dd', '#e8583e', '#f2f0ea', '#ffd03a', '#3a86c0'), k =>
    k.p('0 330l100-40 120 24 150-60 130 40 140-34 160 60v130H0', k.far) + k.water(370, k.ground) + range(2, i => k.p(`${220 + i * 300} 440l8-370h34l8 370`, k.a) + k.p(`${262 + i * 300} 70l16-8 10 370-18 8`, k.dark(k.a)) + k.r(222 + i * 300, 130, 48, 12, k.dark(k.a)) + k.r(220 + i * 300, 210, 50, 12, k.dark(k.a))) +
    k.s('-200 236L0 230Q140 240 244 74Q394 330 544 74Q650 240 800 226l500 10', k.b, 9) + range(17, i => { const x = 40 + i * 46, y = x < 244 ? 230 - ((x / 244) ** 2) * 150 : x < 544 ? 202 - 128 * ((x - 394) / 150) ** 2 : 230 - (((800 - x) / 256) ** 2) * 150; return k.s(`${x} ${y}V300`, k.b, 3); }) +
    k.r(-200, 296, 1500, 24, k.a) + k.r(-200, 320, 1500, 14, k.dark(k.a)) + k.box(330, 256, 70, 40, 18, k.c) + k.crane(430, 296, 90, 90, k.ink)],
  humpback: [P('#5bc8f0', '#eaffd9', '#b5dcc4', '#8a62d8', '#f0ede4', '#ffb52b', '#79bb5f'), k =>
    k.p('0 300q160-80 320-30t480-30v210H0', k.far) + k.p('60 400q90-10 120-90t90-90 80 90 80 60 70-120 90-100 60 130 90 150V430H60', k.a) + k.s('60 396q90-10 120-90t90-90 80 90 80 60 70-120 90-100 60 130 90 146', k.light(k.a), 16) +
    k.p('60 430h680v20H60', k.dark(k.a)) + range(3, i => k.p(`${230 + i * 180} 410l26-54h30l26 54`, k.b) + k.r(246 + i * 180, 384, 50, 10, k.c)) + k.s('268 214v-90M592 146V60', k.ink, 6) + k.p('268 124l64 20-64 22', k.c) + k.p('592 60l64 20-64 22', k.c) +
    k.o(438, 186, 14, k.ink) + k.s('414 236l24-42 34 26M424 240h40', k.ink, 9) + k.o(414, 250, 12, k.ink) + k.o(470, 246, 12, k.ink)],
  manta: [P('#2fa8e6', '#fff0c9', '#a5cfe2', '#8f4b35', '#fff8ea', '#ff5d54', '#2473b8'), k =>
    k.p('0 340l130-60 140 40 160-50 150 50 220-50v180H0', k.far) + k.s('270 330V60M410 330V30M550 330V80M640 300L760 226', k.ink, 10) +
    range(3, i => { const x = [270, 410, 550][i], y = [84, 54, 104][i]; return k.p(`${x - 60} ${y}h120q22 50 6 104h-132q22-52 6-104`, k.white) + k.p(`${x + 20} ${y}h40q22 50 6 104h-34q18-52-12-104`, k.dark(k.white)) + k.p(`${x - 66} ${y + 116}h132q18 44 4 86h-140q18-44 4-86`, k.b); }) +
    k.p('410 30l50 12-50 14', k.c) + k.p('150 316h520l60-20q-30 124-110 134H240q-70-20-90-114', k.a) + k.r(156, 316, 520, 16, k.c) + k.p('176 366h490l-16 24H190', k.dark(k.a)) + range(7, i => k.r(230 + i * 58, 346, 22, 16, k.lit)) + k.water(420, k.ground)],
  mincemeat: [P('#f0803e', '#ffd98a', '#c98468', '#69758c', '#a34e3a', '#ffcf3a', '#5b5a72'), k =>
    k.p('0 310h90l20-90h40l20 90h180v-60h140v60h90l20-120h40l20 120h140v140H0', k.far) + k.box(170, 230, 190, 170, 44, k.b) + k.p('170 230l48-50v50l48-50v50l48-50v50h46v14H170', k.dark(k.b)) + k.grid(186, 262, 4, 2, 28, 34, 42, 56) +
    k.p('440 400l14-300h54l14 300', k.a) + k.p('508 100l16-8 22 300-24 8', k.dark(k.a)) + range(3, i => k.r(448 - i * 3, 150 + i * 70, 68 + i * 6, 12, k.c)) + range(4, i => k.o(490 + i * 34, 76 - i * 14, 26 + i * 9, k.white).replace('/>', ' opacity=".6"/>')) +
    k.p('560 270h130l-20 100h-90', k.ink) + k.r(552, 256, 146, 18, k.a) + k.r(572, 246, 106, 12, '#ffb12b') + k.s('700 262q30 60 14 150', '#ffb12b', 16) + range(6, i => k.o(690 + (i * 23) % 70, 300 + i * 18, 5, '#ffe27a')) + k.s('520 190h180v60', k.ink, 9)],
  museum: [P('#6fc4ea', '#fdf0d6', '#bcd2d8', '#f6ead0', '#c9a86f', '#2fb0a2', '#b9b09a'), k =>
    k.p('0 310q130-80 260-30t270-40 270 30v180H0', k.far) + k.box(150, 370, 500, 34, 50, k.a) + k.box(180, 340, 440, 30, 44, k.b) + k.r(200, 190, 400, 150, k.dark(k.b)) + range(6, i => k.r(208 + i * 70, 190, 36, 150, k.a) + k.r(234 + i * 70, 190, 10, 150, k.dark(k.a)) + k.r(200 + i * 70, 182, 52, 14, k.light(k.a))) +
    k.p('166 180h468L400 74', k.a) + k.p('634 180l40-20L436 58l-36 16', k.dark(k.a)) + k.p('330 146q40-44 100-12l40-24-10 38 10 30-40-16q-60 26-100-16', k.c) + k.o(356, 142, 6, k.ink) + k.r(166, 176, 468, 14, k.b) + range(2, i => k.box(90 + i * 540, 330, 46, 74, 18, k.a) + k.o(118 + i * 540, 300, 30, '#4caf6d'))],
  robo: [P('#ff7a5c', '#ffe3a0', '#e6a184', '#d8343c', '#f7e7c6', '#ffce2f', '#5d5878'), k =>
    k.p('0 280h110v-70h100v50h90v-90h110v70h120v-50h110v70h160v190H0', k.far) + k.box(170, 220, 400, 180, 56, k.b) + k.awning(150, 210, 440, 12, k.a) + k.r(200, 282, 340, 60, k.ink) + range(4, i => k.p(`${216 + i * 80} 306h56q-4 30-28 30t-28-30`, i % 2 ? k.c : k.white)) +
    k.p('260 112h220q-10 84-110 84t-110-84', k.a) + k.r(250, 100, 240, 16, k.white) + k.s('300 100q14-40 30 0t30 0 30 0 30 0', k.c, 9) + k.s('400 96L500 30M420 100L524 44', k.ink, 8) + range(3, i => k.s(`${290 + i * 40} 76q-14-18 0-34`, k.white, 8)) + range(5, i => k.o(130 + i * 130, 206, 18, k.a) + k.s(`${130 + i * 130} 188v-20`, k.ink, 4))],
  shipshape: [P('#43b7e3', '#fdf3d3', '#a9cfd9', '#d9423a', '#f1ede2', '#ffbe2c', '#2b7fae'), k =>
    k.p('0 340l160-50 200 30 200-46 240 50v130H0', k.far) + range(4, j => range(6, i => (i + j) % 5 === 4 && j > 1 ? '' : k.box(150 + i * 66, 286 - j * 40, 62, 36, 18, [k.a, k.c, '#2ea58e', '#4d7fc9', k.b][(i * 2 + j * 3) % 5]))) + k.box(570, 110, 90, 212, 30, k.b) + k.r(556, 128, 124, 26, k.ink) + k.grid(582, 176, 3, 4, 16, 16, 26, 32) + k.box(594, 66, 40, 44, 14, k.a) +
    k.p('90 322h620l30-14q-20 100-80 120H170q-60-20-80-106', k.a) + k.p('112 380h566l-18 30H140', k.dark(k.a)) + k.water(414, k.ground)],
  sturgeon: [P('#ffb35c', '#fff0c0', '#e2b896', '#3f8fb0', '#e06a3c', '#ffd43b', '#7a7f96'), k =>
    k.p('0 320h120v-50h160v50h260v-70h120v70h140v130H0', k.far) + k.s('190 410V90M620 410V90', k.ink, 18) + k.box(160, 74, 500, 34, 36, k.b) + k.s('190 200l60-94M620 200l-60-94M190 300h-34M620 300h34', k.ink, 9) + k.box(380, 108, 60, 26, 14, k.c) + k.s('410 134v50', k.ink, 6) + k.p('300 184h220l-24 40H324', k.a) +
    k.p('230 250h350l40-14q-10 130-90 160H300q-60-40-70-146', k.a) + k.p('246 330h354l-30 50H280', '#d9483f') + range(5, i => k.o(290 + i * 60, 282, 10, k.lit)) + range(4, i => k.p(`${250 + i * 90} 410l14-34h22l14 34`, k.ink))],
  umami: [P('#59bfe0', '#fff2c0', '#c9cf9a', '#e0c07a', '#b98a4d', '#26b39a', '#9fb15e'), k =>
    k.p('0 310q120-120 230-40t230-60 340 50v190H0', k.far) + range(5, i => k.box(150 + i * 44, 360 - i * 50, 440 - i * 88, 50, 46 - i * 5, i % 2 ? k.b : k.a)) + k.p('340 410l22-250h32l22 250', k.light(k.a)) + range(9, i => k.r(343 + i * 1.8, 392 - i * 26, 70 - i * 4, 7, k.b)) +
    k.box(336, 116, 84, 44, 24, k.c) + k.r(362, 126, 34, 34, k.ink) + k.box(110, 290, 40, 120, 18, k.a) + k.o(130, 270, 24, k.b) + k.box(640, 310, 40, 100, 18, k.a) + k.o(660, 290, 24, k.b) + k.palm(90, 420, 110) + k.palm(716, 420, 130)],
  undertow: [P('#4fc0ec', '#eafbe8', '#a7cfc6', '#c8cdd2', '#6fa06a', '#ff7043', '#1f9ec4'), k =>
    k.p('0 250q110-110 230-50t200-50 200 40 170-40v300H0', k.far) + k.p('-200 170h1500v230H-200', k.a) + k.r(-200, 150, 1500, 26, k.light(k.a)) + range(3, i => k.p(`${190 + i * 160} 190h100l18 220h-136`, '#3cc9ea') + range(4, j => k.s(`${206 + i * 160 + j * 24} ${200 + (j % 2) * 20}l${(j - 1.5) * 6} 170`, k.white, 6)) + k.box(182 + i * 160, 116, 116, 34, 20, i === 1 ? k.c : k.b)) + k.water(404, k.ground)],
  urchin: [P('#7a74e0', '#ffc9d6', '#a49ad6', '#5f6b93', '#cfd4e4', '#ff4f9a', '#4d5478'), k =>
    k.p(range(8, i => `${i ? 'M' : ''}${i * 104 - 10} ${170 + (i * 61) % 80}h84v280h-84z`).replace(/z$/, ''), k.far) + k.p('-200 150h1500v44H-200', k.b) + k.p('-200 194h1500v18H-200', k.dark(k.b)) + range(7, i => k.box(-230 + i * 200, 212, 54, 190, 26, k.a)) + k.p('-200 112L0 92Q300 40 800 96l500 60v34L800 130Q300 76 0 126l-200 20', k.b) + k.p('-200 146L0 126Q300 76 800 130l500 60v12L800 142Q300 90 0 138l-200 20', k.dark(k.b)) +
    k.p('250 390q-10-70 40-74 12-44 58-26 44 14 26 56 34 40-24 52-60 26-100-8', k.c) + k.p('470 392q0-60 50-66 40 0 40 40 20 34-30 36z', '#3fe0c5') + k.s('100 400v-64h60M120 400v-40', k.ink, 8) + range(6, i => k.r(-140 + i * 200, 160, 70, 24, i % 2 ? k.c : '#33b8a5')) + k.box(620, 340, 90, 60, 26, '#e2a53a')],
  wahoo: [P('#ff8fb8', '#fff2b8', '#f3bcc9', '#7b57d1', '#ffffff', '#ffcb2e', '#58b98a'), k =>
    k.p('0 320q140-70 300-30t500-20v180H0', k.far) + k.s('330 400L400 190L470 400', k.a, 14) + k.ring(400, 190, 128, k.a, 12) + k.ring(400, 190, 92, k.light(k.a), 5) + range(6, i => { const t = i * Math.PI / 6, x = Math.round(Math.cos(t) * 128), y = Math.round(Math.sin(t) * 128); return k.s(`${400 - x} ${190 - y}L${400 + x} ${190 + y}`, k.light(k.a), 5); }) +
    range(12, i => { const t = i * Math.PI / 6; return k.o(Math.round(400 + Math.cos(t) * 128), Math.round(190 + Math.sin(t) * 128), 17, [k.c, '#ff5470', '#2cc3b4'][i % 3]); }) + k.o(400, 190, 22, k.c) +
    k.s('20 400q40-190 90-190t90 130 60 60M560 400q30-160 80-160t70 90 90-60', '#ff5470', 11) + range(5, i => k.s(`${66 + i * 34} 420v${[-150, -200, -180, -90, -20][i]}`, k.white, 4)) + k.box(520, 330, 120, 74, 30, k.white) + k.awning(506, 306, 160, 8, k.c)],
  lemuria: [P('#4db3e6', '#e9f8ff', '#aac8dd', '#2f6fc0', '#eef2f6', '#ffb42e', '#8896ad'), k =>
    k.p('0 310h130v-80h120v50h180v-90h100v90h270v170H0', k.far) + k.box(110, 180, 520, 40, 60, k.b) + range(5, i => k.r(140 + i * 112, 220, 16, 180, k.a)) + k.box(170, 280, 420, 90, 44, k.a) + k.r(170, 340, 420, 14, k.c) + k.grid(190, 298, 8, 1, 36, 30, 50, 40) + k.r(-200, 384, 1500, 12, k.ink) + k.ring(400, 126, 40, k.ink, 10) + k.s('400 126v-24M400 126h18', k.ink, 7)],
  mahi: [P('#35b8ec', '#fff3c9', '#9fd9dc', '#f7f2e6', '#e69a53', '#ff5c7c', '#2aa6c9'), k =>
    k.p('0 300q140-60 280-20t260-20 260 10v180H0', k.far) + k.box(190, 170, 330, 200, 54, k.a) + k.grid(210, 192, 7, 4, 26, 26, 43, 44, '#79cfe8') + k.box(260, 110, 160, 60, 34, k.b) + k.water(368, k.ground) + range(3, i => k.s(`${160 + i * 210} 420v-90`, k.white, 7) + k.p(`${100 + i * 210} 336q60-70 120 0`, i % 2 ? k.c : k.b)) + k.palm(110, 380, 130) + k.palm(640, 384, 150)],
};

/** SVG source of one stage's poster; null for a stage without one. */
export function stagePoster(id, time) {
  const place = Object.hasOwn(PLACES, id) ? PLACES[id] : null;
  if (!place) return null;
  const [palette, draw] = place, dusk = time === 'dusk', k = kit(palette, dusk);
  const sky = dusk ? ['#2c1a63', '#ff7d5e'] : [palette.sky, palette.haze];
  const sun = dusk ? '#ffc46b' : '#ffffff', x = 540;
  const drawing = draw(k), split = drawing.indexOf('/>') + 2, far = drawing.slice(0, split), subject = drawing.slice(split);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${sky[0]}"/><stop offset=".8" stop-color="${sky[1]}"/></linearGradient><pattern id="d" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="1.7" fill="${dusk ? '#1b0f38' : '#ffffff'}"/></pattern></defs>` +
    `<path d="M0 0h800v450H0z" fill="url(#s)"/><path d="M-20 0h150l-130 450h-150zM250 0h70l-130 450h-70zM470 0h230L570 450H340z" fill="${dusk ? '#ffb27a' : '#ffffff'}" opacity=".13"/><path d="M0 0h800v210L0 330z" fill="url(#d)" opacity=".2"/>` +
    // the camera leans; everything standing on the ground leans with it
    // The horizon and the subject are separate: the subject stands left of centre and above the menu's lower slab.
    `<g transform="rotate(-6 400 225) translate(-64 -129) scale(1.16)"><circle cx="${x}" cy="${dusk ? 300 : 190}" r="${dusk ? 100 : 66}" fill="${sun}" opacity=".95"/><circle cx="${x}" cy="${dusk ? 300 : 190}" r="${dusk ? 132 : 92}" fill="${sun}" opacity=".24"/>` +
    `${far}<path d="M-60 364L860 344V620H-60z" fill="${k.ground}"/><path d="M-60 388L860 376V620H-60z" fill="${k.dark(k.ground)}" opacity=".55"/></g>` +
    `<g transform="rotate(-6 400 225) translate(-18 -2) scale(.84)">${subject}</g>` +
    `<path d="M0 250L0 450H800V360z" fill="url(#d)" opacity="${dusk ? .3 : .12}"/></svg>`;
}
export const POSTER_STAGES = Object.freeze(Object.keys(PLACES));
