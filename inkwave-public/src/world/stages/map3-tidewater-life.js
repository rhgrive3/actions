// A working neighbourhood market, dressed inside existing cover skins and on
// the separated exterior quay. Everything is static, opaque and merged by the
// MAP3 art builder. There are no gameplay solids, lights or per-frame updates.
import * as THREE from 'three';
import { dressChannelFittings } from './tidewater/map3-channel-fittings.js';
import { washstandChandlery, marketString, galleryCables, galleryWalls, landingNotice, bakeryFront } from './map3-tidewater-rigging.js';

import { bridgeTransferFrame, marketCofferFrame } from './tidewater/map3-gallery-frame.js';

const SHOP_TILES = ['market', 'bakery', 'drinks', 'poster'];
const CLOTH = ['#bb7357', '#eee2c7', '#7e9b88', '#d1b174'];

function face(o, side) {
  const [x0, x1, z0, z1] = o.rect, yaw = side * Math.PI / 2;
  const base = side === 0 ? [(x0 + x1) / 2, o.y0, z1]
    : side === 1 ? [x1, o.y0, (z0 + z1) / 2]
      : side === 2 ? [(x0 + x1) / 2, o.y0, z0] : [x0, o.y0, (z0 + z1) / 2];
  return {
    yaw, width: side % 2 ? z1 - z0 : x1 - x0, height: o.y1 - o.y0,
    at: (x, y, proud = 0.025) => [base[0] + x * Math.cos(yaw) + proud * Math.sin(yaw), base[1] + y,
      base[2] - x * Math.sin(yaw) + proud * Math.cos(yaw)],
  };
}

// Shallow canvas hems and shutter hardware stay on the original solid walls.
// The scallops stop above the serving window, leaving the broad stucco below
// writable. Carry the roof colours down to player height on all approaches.
function shopValance(b, f, dye) {
  const span = f.width - .5, count = Math.max(3, Math.round(span / .52));
  const w = span / count, top = f.height - .25;
  for (let i = 0; i < count; i++) {
    const x = i * w - span / 2;
    const edge = [[0,.28],[.12,.34],[.3,.37],[.7,.37],[.88,.34],[1,.28]];
    const hem = lift => edge.map(([u, v]) => [x + w * u, top - v + lift]);
    wallMotif(b, f, 'canopy', i % 2 ? '#f1e6cb' : dye,
      [[x,top], ...hem(0), [x+w,top]], .021);
    wallMotif(b, f, 'canopy', i % 2 ? dye : '#f1e6cb',
      [...hem(.036), ...hem(.067).reverse()], .026);
  }
  b.box('metal', b.palette.dark, ...f.at(0,top,.015), span, .045, .038, f.yaw);
}

// A side hatch has a glazed pickup window and a louvred sliding shutter.
// Orient the shutter towards the approach on each side. The bottom slider is
// solid joinery, not an extra ledge, and stays within the 35 mm skin budget.
function pickupHatch(b, f, dye, hand) {
  const span = Math.min(2.36, f.width - .72), y = f.height * .625;
  const pane = (col, x, dy, w, h, depth) => {
    const u = x * hand, r = w / 2, v = y + dy, t = h / 2;
    wallMotif(b, f, 'canopy', col, [[u-r,v-t],[u+r,v-t],[u+r,v+t],[u-r,v+t]], depth);
  };
  b.box('wood', '#896345', ...f.at(0,y,.008), span, .83, .02, f.yaw);
  pane('#1f3d43', 0, 0, span - .10, .72, .020);
  // Upper reflection, a clockwork latch and folded blades. The paired
  // highlight and shadow use actual tilted facets, not a stack of flat bars.
  const x = span * .245, w = span * .46;
  pane('#477272', -x, .215, w - .04, .22, .023);
  for (let i = 0; i < 4; i++) {
    const v = y + .322 - i * .165, left = x * hand - w / 2, right = left + w;
    const g = new THREE.BufferGeometry();
    const points = [f.at(left,v,.022), f.at(left,v-.136,.034), f.at(right,v-.136,.034), f.at(right,v,.022)];
    g.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
    g.setIndex([0,1,2,0,2,3]); g.computeVertexNormals();
    b.add('canopy', g, dye); g.dispose();
  }
  b.box('metal', '#e9d6a8', ...f.at(0,y,.025), .053, .74, .018, f.yaw);
  b.box('wood', '#be8758', ...f.at(0,y-.42,.016), span+.12, .078, .035, f.yaw);
  b.box('metal', '#eca548', ...f.at(-.065*hand,y-.09,.027), .086, .13, .013, f.yaw);
  return -x * hand;
}

function coverShop(b, o) {
  const tile = /civic/.test(o.id) ? 'drinks' : /market/.test(o.id) ? 'bakery' : 'market';
  const dye = tile === 'market' ? '#d9a243' : tile === 'bakery' ? '#c6553a' : '#37897f';
  const s = o.id.startsWith('B_') ? -1 : 1, [x0, x1, z0, z1] = o.rect;
  b.scope(o.id, 'obstacle-skin', () => {
    for (const side of [0, 1, 2, 3]) {
      const f = face(o, side), end = side % 2 === 1;
      shopValance(b, f, dye);
      const pickup = end ? pickupHatch(b, f, dye, side === 1 ? s : -s) : 0;
      const y = f.height * (end ? .625 : .65);
      // The fish stall is only 2 m deep. Fit each tray between the outside
      // frame and the centre pull on the sliding shutter.
      const trayScale = end ? Math.min(1, (Math.abs(pickup) - .12) / .33) : 1;
      // Dress the pre-existing opaque shop window, not the inkable stucco.
      // Each trade has its own wares at player eye height: fish with forked
      // tails on ice, scored loaves in baskets, or narrow-necked glass bottles.
      const height = Math.min(.8, f.height * .25), width = f.width - .65;
      for (let i = 0; i < (end ? 1 : 3); i++) {
        const x = end ? pickup : (i - 1) * width * .30, shelf = y - height * .33;
        const stock = (col, points, d = .028) =>
          wallMotif(b, f, 'canopy', col, points.map(([xx, yy]) => [x + xx * trayScale, shelf + yy]), d);
        const slat = (col, xx, yy, w, h) =>
          b.box('wood', col, ...f.at(x + xx * trayScale, shelf + yy, .031), w * trayScale, h, .004, f.yaw);
        if (tile === 'market') {
          // Tail, dark back and silvery belly share a horizontal silhouette.
          stock('#829d96', [[-.31,.25],[-.17,.18],[-.06,.28],[.13,.29],[.27,.21],[.33,.17],[.19,.10],[-.07,.11],[-.17,.16],[-.31,.06]]);
          stock('#e4dabb', [[-.16,.16],[.29,.17],[.15,.10],[-.05,.10]], .030);
          slat('#354e4a',.17,.21,.035,.036);
          slat('#cabfa3',0,.055,.66,.065);
        } else if (tile === 'bakery') {
          if (!end && i === 0) {
            // Two small rolls beside a country loaf and fresh baguettes.
            for (const u of [-.155,.155]) {
              stock('#ebc880', [[u-.14,.10],[u-.13,.19],[u-.07,.26],[u+.05,.27],[u+.13,.21],[u+.14,.10]]);
              stock('#bf7a44', [[u-.045,.24],[u-.01,.25],[u+.05,.17],[u+.02,.16]], .030);
            }
          } else if (!end && i === 2) {
            for (const u of [-.18,0,.18]) {
              const top = u === 0 ? .55 : .45;
              stock('#dc9856', [[u-.10,.11],[u-.03,top-.06],[u,top],[u+.08,top],[u+.11,top-.06],[u+.04,.11]]);
              stock('#f5d497', [[u-.03,.28],[u+.08,.34],[u+.08,.31],[u-.03,.25]], .030);
            }
          } else {
            stock('#e2b871', [[-.3,.09],[-.28,.22],[-.20,.35],[-.02,.41],[.17,.36],[.27,.25],[.30,.09]]);
            for (const k of [-1,0,1]) stock('#a56e43', [[k*.13-.045,.32],[k*.13-.018,.33],[k*.13+.035,.21],[k*.13+.008,.20]], .030);
          }
          slat('#ac7d50',0,.075,.66,.075);
        } else {
          for (const [j, tone] of ['#89b69e','#d99e5b'].entries()) {
            const u = (j - .5) * .28, hh = height * (.60 - j * .09);
            stock(tone, [[u-.09,0],[u-.09,hh*.62],[u-.04,hh*.78],[u-.04,hh],[u+.04,hh],[u+.04,hh*.78],[u+.09,hh*.62],[u+.09,0]]);
            slat('#efe4c8',u,hh*.4,.16,hh*.2);
            slat('#d0a75d',u,hh,.10,.045);
          }
        }
      }
      if (end) continue;
      // A small menu on the lower corner leaves the central paintable wall open.
      const menuX = -f.width * 0.27, menuY = f.height * 0.29;
      b.box('wood', b.palette.dark, ...f.at(menuX, menuY, 0.020), 0.84, 0.48, 0.012, f.yaw);
      b.decal(tile, f.at(menuX, menuY, 0.032), 0.77, 0.385, [0, f.yaw, 0]);
      // The bakery's outward face already has a round delivery seal here.
      if (tile === 'bakery' && side === (s > 0 ? 2 : 0)) continue;
      // A pinned delivery slip on the remaining shop fronts.
      const slipX = f.width * 0.34;
      b.box('stone', '#ede3cc', ...f.at(slipX, f.height * 0.28, 0.025), 0.22, 0.28, 0.009, f.yaw);
      b.box('wood', '#b98967', ...f.at(slipX, f.height * 0.34, 0.032), 0.13, 0.035, 0.004, f.yaw);
    }
  });

  // This is the actual vendor sign already present in map3ArtAssemblies:
  // eight roof strips + four posts put the sign at part index 12. Its silhouette
  // and collider stay unchanged; only its existing face gains a printed identity.
  let post = 8;
  for (const x of [x0+.18,x1-.18]) for (const z of [z0+.18,z1-.18]) {
    b.scope(`${o.id}:vendor:${post++}`, 'assembly-part', () => {
      b.box('metal', dye, x, o.y1+.105, z, .211, .20, .211);
      b.box('metal', '#e9d6a8', x, o.y1+.716, z, .205, .09, .205);
    });
  }
  b.scope(`${o.id}:vendor:12`, 'assembly-part', () => {
    const x = (x0 + x1) / 2, y = o.y1 + 0.85 * 0.62, z = s > 0 ? z1 - 0.012 : z0 + 0.012;
    b.decal(tile, [x, y, z], Math.min(1.12, x1 - x0 - 0.8), 0.34, [0, s > 0 ? 0 : Math.PI, 0]);
    for (const dx of [-0.84, 0.84]) {
      b.box('wood', '#dec18d', x + dx, y, z - s * 0.004, 0.16, 0.10, 0.008);
      b.box('metal', '#f0e5cb', x + dx, y - 0.095, z - s * 0.004, 0.24, 0.025, 0.008);
    }
  });
}

// Flush faces for shaped loads, ironwork and terracotta joinery. The motifs
// have no back/side triangles and are prebatched with the normal art material.
// Ear clipping handles contours such as forked tails and springline arches.
function wallMotif(b, f, mat, color, points, proud) {
  const shape = points.map(([x, y]) => new THREE.Vector2(x, y));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap(([x, y]) => f.at(x, y, proud)), 3));
  geo.setIndex(THREE.ShapeUtils.triangulateShape(shape, []).flat());
  geo.computeVertexNormals();
  b.add(mat, geo, color); geo.dispose();
}

function publicFountain(b, o) {
  // The central planting beds sit on the two original brick screen volumes.
  // Build only the small closed water fittings, low ceramic tile courses and
  // corner guards. The brick field between them remains paintable and legible.
  const inward = o.id.startsWith('A_') ? 1 : 3;
  b.scope(o.id, 'obstacle-skin', () => {
    for (let side = 0; side < 4; side++) {
      const f = face(o, side), left = -.5*f.width+.19, right = -left;
      const plate = (col, x, y, w, h, depth=.026) =>
        b.box('metal', col, ...f.at(x,y,depth),w,h,.004,f.yaw);
      // Individually glazed tiles, paired tone variation and broken joints,
      // instead of a long flat band. Keep the contemporary warm brick above.
      const count = Math.max(2,Math.round((right-left)/.46)), span = (right-left)/count;
      for (let row=0;row<2;row++) {
        for (let k=0;k<=count;k++) {
          const x0 = Math.max(left,left + (k-row*.5)*span);
          const x1 = Math.min(right,left + (k+1-row*.5)*span);
          if (x1-x0>.04) plate(['#447e79','#548d82','#63978a'][(k + row*2) % 3],(x0+x1)/2,.24+row*.155,x1-x0-.014,.143);
        }
      }
      plate('#e6ca8c', 0,.508,right-left,.043);
      if (side !== inward) continue;
      // A single offset brass fill valve with wall straps and a slotted drain.
      // Existing center crest/brick stays open; no phantom/walkable spout.
      const x = -.31*f.width, y=.98;
      const disc = (color, r, proud) => wallMotif(b, f,'canopy', color,
        Array.from({length:16},(_,j)=>[x+r*Math.cos(j*Math.PI/8),y+r*Math.sin(j*Math.PI/8)]), proud);
      plate('#48685e', x,.73,.13,.43);
      disc('#415951',.222,.027); disc('#c39558',.175,.029); disc('#52695c',.115,.0305);
      plate('#ddbc78',x,y,.25,.046,.032);
      plate('#ddbc78',x,y,.046,.25,.032);
      plate('#3d5651',x,.41,.54,.115,.030);
      for (let i=-2;i<=2;i++) plate('#b4b7a2',x+i*.09,.41,.022,.088,.0325);
    }
  });
}

// The arcade clerestory sits on the arcade-facing long side of these walls
// (east for team A, west for team B; both families run along Z). Returns that
// face index, or -1. builtSpaceArt keeps its poster decal off this face so the
// two flush layers cannot z-fight.
export function arcadeClerestorySide(wall) {
  if (!/_(?:west_terrace_facade|market_arcade_partition)$/.test(wall.id)) return -1;
  return wall.id.startsWith('A_') ? 1 : 3;
}

function arcadeClerestory(b, o) {
  // Glazed, arched upper ventilators read as a real arcade from the approach.
  // They are opaque, short clerestories, not imitation person-sized openings.
  // Place them above the human-scale service panels on the existing wall and
  // leave its climbable broad middle unmasked.
  // Both architecture families run along Z with the arcade opening to X.
  const side = arcadeClerestorySide(o);
  const f=face(o,side), h=o.y1-o.y0, hw=.60, rise=.49, spring=h-1.16;
  const usable = f.width*.53, count=Math.max(2,Math.min(4,Math.floor(usable/1.47)));
  b.scope(o.id,'architecture-skin',()=>{
    for (let i=0;i<count;i++) {
      const cx=(i-(count-1)*.5)*1.53;
      // Brick arch with a shaped transom, mullions and a central keystone.
      const arch=(w,r,bottom)=>[
        [cx-w,bottom],[cx+w,bottom],...Array.from({length:11},(_,j)=>{
          const a=j*Math.PI/10; return [cx+w*Math.cos(a),spring+r*Math.sin(a)];
        }),
      ];
      wallMotif(b,f,'canopy','#a97152',arch(hw+.10,rise+.09,spring-.23),.022);
      wallMotif(b,f,'canopy','#385b59',arch(hw,rise,spring-.15),.0255);
      wallMotif(b,f,'canopy','#75a095',arch(hw-.06,rise-.065,spring-.10),.027);
      const stick=(col,x,y,w,hh,depth=.031)=>b.box('metal',col,...f.at(x,y,depth),w,hh,.004,f.yaw);
      for (const k of [-1,0,1]) {
        const x=cx+k*.23, ht=rise*Math.sqrt(1-((x-cx)/hw)**2)-.06;
        stick('#496b62',x,spring+(ht-.095)/2,.042,ht+.095);
      }
      stick('#d2bb94',cx,spring-.18,hw*2+.24,.075);
      stick('#d7b98b',cx,spring+rise+.032,.15,.109);
    }
  });
}

function bridgeSoffit(b, floor) {
  // This is the existing non-inkable opaque deck underside, with enough real
  // ceiling for flush switchgear. Nothing crosses the void between solids.
  const [x0,x1,z0,z1]=floor.rect, z=(z0+z1)/2, ceiling=floor.bottom;
  b.scope(floor.id, 'floor-skin', () => {
    const a=x0+.65, span=x1-x0-1.3, y=ceiling-.010;
    // A clipped conduit runs along the gallery, with elbows at each paired
    // recessed lamp. Deliberately not a point light or emissive bloom effect.
    const zz = z+.66;
    b.box('metal','#72817a',a+span*.5,y,zz,span,.013,.083);
    for(let i=0;i<5;i++) {
      const x=a+(i+.5)/5*span;
      b.box('metal','#bfb396',x,ceiling-.019,zz,.073,.014,.14);
      if(i%2) continue;
      b.box('metal','#687775',x,y,(z+zz)*.5,.071,.014,zz-z);
      b.box('metal','#546e6a',x,ceiling-.015,z,1.23,.016,.34);
      b.box('metal','#ead5a6',x,ceiling-.024,z,1.11,.009,.235);
      for(const dx of [-.38,0,.38]) b.box('metal','#968873',x+dx,ceiling-.031,z,.036,.006,.238);
    }
  });
}

function civicNotices(b, o) {
  const s = o.id.startsWith('B_') ? -1 : 1;
  b.scope(o.id, 'obstacle-skin', () => {
    // Notices live on the ends of tall civic cover. The clear central objective
    // and low bridge cover receive no extra high-contrast panels.
    const side = /mid_screen/.test(o.id) ? (s > 0 ? 3 : 1) : (s > 0 ? 0 : 2);
    const f = face(o, side), xx = -f.width * 0.22, yy = Math.min(1.4, f.height * 0.55);
    b.box('wood', '#9a7355', ...f.at(xx, yy, 0.021), 1.03, 0.63, 0.014, f.yaw);
    b.decal('poster', f.at(xx, yy, 0.032), 0.95, 0.475, [0, f.yaw, 0]);
    // A slightly offset note gives this board the rhythm of a used noticeboard.
    b.box('stone', '#e8dbc0', ...f.at(xx + 0.42, yy - 0.19, 0.030), 0.16, 0.19, 0.007, f.yaw);
  });
}

function clothFlag(b, x, y, z, s, color) {
  const g = new THREE.BufferGeometry();
  // Slightly folded, pointed cloth. Double-sided canopy material avoids alpha
  // sorting and alpha overdraw; four triangles make each hanging pennant.
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    x, y, z - 0.22, x, y, z + 0.22,
    x - s * 0.045, y - 0.25, z, x, y - 0.48, z - 0.04,
  ], 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 1, 3, 2]); g.computeVertexNormals();
  b.add('canopy', g, color); g.dispose();
}

function signBoard(b, tile, x, y, z, w, h, s) {
  const yaw = -s * Math.PI / 2;
  b.box('wood', '#977154', x, y, z, w + 0.12, h + 0.12, 0.09, yaw);
  b.decal(tile, [x - s * 0.052, y, z], w, h, [0, yaw, 0]);
}

function displayTray(b, sphere, x, y, z, s, kind, variation) {
  const p = b.palette;
  // The stock is outside the arena on a real market counter. All boxes are
  // open shallow slatted trays rather than another solid crate silhouette.
  const ww = 0.70, dd = 0.74;
  b.box('wood', '#ad8053', x, y + 0.035, z, dd, 0.07, ww);
  for (const dz of [-ww / 2, ww / 2]) b.box('wood', '#c09a6c', x, y + 0.14, z + dz, dd, 0.12, 0.055);
  for (const dx of [-dd / 2, dd / 2]) b.box('wood', '#8b6c4f', x + dx, y + 0.14, z, 0.05, 0.12, ww);
  for (let a = 0; a < 2; a++) for (let c = 0; c < 3; c++) {
    const xx = x + (a - 0.5) * 0.27, zz = z + (c - 1) * 0.20;
    if (kind === 2) {
      b.cylinder('metal', ['#bd9f6e', '#91a797', '#d2b48b'][variation], xx, y + 0.27, zz, 0.075, 0.33);
      b.cylinder('metal', p.stone, xx, y + 0.45, zz, 0.055, 0.045);
    } else {
      const color = kind === 1 ? ['#d7b784', '#bd905a', '#dfc18e'][variation]
        : ['#b06d50', '#b9a260', '#7e9366'][variation];
      b.add('foliage', sphere, color, [xx, y + 0.23 + ((a + c) % 2) * 0.025, zz],
        kind === 1 ? [0.13, 0.095, 0.08] : [0.105, 0.105, 0.105]);
    }
  }
  const yaw = -s * Math.PI / 2;
  b.box('stone', '#efe2c8', x - s * 0.39, y + 0.13, z, 0.22, 0.16, 0.018, yaw);
  for (let i = 0; i < 3; i++) b.box('wood', '#795e47', x - s * 0.405, y + 0.13, z - 0.055 + i * 0.05, 0.018, 0.055, 0.014, yaw);
}

function marketTree(b, crown, x, ground, z, variant) {
  const p = b.palette;
  b.cylinder('stone', '#b47e60', x, ground + 0.40, z, 0.69, 0.8);
  b.cylinder('stone', '#cfab83', x, ground + 0.80, z, 0.73, 0.13);
  b.cylinder('stone', '#665f43', x, ground + 0.875, z, 0.58, 0.025);
  b.beam('wood', '#866d50', [x, ground + 0.86, z], [x + 0.18, ground + 4.6, z - 0.12], 0.24, 0.21);
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 2 / 5 + variant * 0.7, reach = 0.85 + (i % 2) * 0.30;
    const end = [x + Math.sin(angle) * reach, ground + 4.9 + (i % 3) * 0.38, z + Math.cos(angle) * reach];
    b.beam('wood', '#866d50', [x + 0.12, ground + 3.3 + (i % 2) * 0.4, z], end, 0.11, 0.09);
    b.add('foliage', crown, i % 2 ? '#738c62' : '#8e9d72', end, [1.12, 1.25 + (i % 2) * 0.18, 0.98], [0, angle, 0.2]);
  }
}

function quayBench(b, x, ground, z, s) {
  // Timber slats, dark cast feet and a backrest read as a seat from the arena.
  for (const dz of [-0.82, 0.82]) {
    b.box('metal', b.palette.dark, x, ground + 0.28, z + dz, 0.54, 0.55, 0.12);
    b.beam('metal', b.palette.dark, [x + s * 0.24, ground + 0.48, z + dz], [x + s * 0.29, ground + 1.12, z + dz], 0.09);
  }
  for (const dx of [-0.22, 0, 0.22]) b.box('wood', '#ac8359', x + dx, ground + 0.58, z, 0.18, 0.12, 2.2);
  for (const yy of [0.88, 1.12]) b.box('wood', '#b99167', x + s * 0.30, ground + yy, z, 0.10, 0.16, 2.2);
}

function marketPavilion(b, sphere, crown, s, index, centerZ) {
  const x = s * 49, z = centerZ * s, ground = 1.4, kind = index % 4;
  b.scope(`market-life-${s}-${index}`, 'exterior', () => {
    const inward = x - s * 2.55;
    // Shop identity faces the playable market, with an attached timber fascia.
    signBoard(b, SHOP_TILES[kind], x - s * 2.235, ground + 1.59, z, 2.45, 1.225, s);
    // Three stock trays or folded cloth rolls, placed on a supported counter.
    b.box('wood', '#b68a5d', inward, ground + 0.99, z, 0.92, 0.16, 3.10);
    for (const dz of [-1.25, 1.25]) b.box('wood', '#8e6c4f', inward, ground + 0.48, z + dz, 0.13, 0.96, 0.14);
    for (let i = 0; i < 3; i++) {
      const zz = z + (i - 1) * 0.94;
      if (kind === 3) {
        for (let k = 0; k < 3; k++) b.cylinder('canopy', CLOTH[(i + k) % CLOTH.length], inward, ground + 1.21 + k * 0.15, zz,
          0.13, 0.66, [0, 0, Math.PI / 2]);
      } else displayTray(b, sphere, inward, ground + 1.07, zz, s, kind, i);
    }
    // The existing canopy columns are the endpoints; restrained cloth flags
    // hang over the separated walkway, never over a playable sightline.
    const cableX = x - s * 3.42;
    b.tube('wood', '#655d47', [[cableX, ground + 4.48, z - 2.38], [cableX, ground + 4.22, z], [cableX, ground + 4.48, z + 2.38]], 0.018, 4);
    for (let i = 0; i < 5; i++) {
      const zz = (i - 2) * 0.76, yy = ground + 4.22 + 0.26 * (zz / 2.38) ** 2;
      clothFlag(b, cableX, yy, z + zz, s, CLOTH[(i + kind) % CLOTH.length]);
    }
    if (index % 2 === 0) marketTree(b, crown, x + s * 2.85, ground, z + 3.55, index);
    else quayBench(b, x + s * 0.7, ground, z + 3.5, s);
    // A notice on the outer post gives the building another inhabited face.
    signBoard(b, 'poster', x - s * 3.42, ground + 2.10, z - 2.37, 0.70, 0.35, s);
  });
}

// The market has two clear silhouettes: the tide dial across the working quay
// and the row of northlights on the auction hall. Both are behind real water,
// rather than uncollidable details hanging over a route.
function tideDial(b, x, z) {
  const ground = 1.4, dialY = 11.8, dark = '#294d52', cream = '#f5dfae';
  b.scope('quayside-tide-dial', 'exterior', () => {
    b.chamfer('stone', '#ac9c84', x, ground + .3, z, 4.5, .6, 4.5, .36);
    for (const dz of [-1, 1]) {
      b.beam('metal', dark, [x, ground + .6, z + dz * 1.45], [x, dialY, z + dz * .8], .52, .4);
      b.beam('metal', '#528981', [x, ground + 1, z + dz * 1.41], [x, ground + 4.6, z - dz * 1.22], .16);
    }
    b.box('metal', dark, x, dialY, z, 1.2, 4.5, 4.55);
    for (const side of [-1, 1]) {
      const xx = x + side * .64;
      b.cylinder('metal', '#c18547', xx, dialY, z, 2.28, .13, [0, 0, Math.PI / 2]);
      b.cylinder('stone', cream, xx + side * .08, dialY, z, 2.09, .065, [0, 0, Math.PI / 2]);
      const px = xx + side * .135;
      for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6, r = i % 3 ? 1.75 : 1.55;
        const at = t => [px, dialY + t * Math.cos(a), z + t * Math.sin(a)];
        b.beam('metal', dark, at(r), at(1.95), i % 3 ? .08 : .13, .05);
      }
      b.beam('metal', dark, [px + side * .05, dialY, z], [px + side * .05, dialY + .77, z - .85], .17);
      b.beam('metal', '#b95740', [px + side * .11, dialY - .23, z - .29], [px + side * .11, dialY + 1.05, z + 1.23], .12);
    }
    // Cantilevered cap and the signal fin read from the opposite bank too.
    b.chamfer('metal', dark, x, dialY + 2.40, z, 2.35, .36, 5.30, .22);
    b.beam('metal', dark, [x, dialY + 2.5, z], [x, dialY + 5.2, z], .12);
    b.box('canopy', '#dd9652', x, dialY + 4.67, z + .75, .09, .68, 1.5);
  });
}

function marketBunting(b, s) {
  b.scope(`quay-regatta-flags-${s}`, 'exterior', () => {
    // Between two real pavilion posts, well beyond the swimming/jump routes.
    const x = s * 45.58, z0 = s * (-53 + 2.38), z1 = s * (-29 - 2.38);
    const y = t => 7.85 - 1.6 * 4 * t * (1-t), z = t => z0+(z1-z0)*t;
    for (const zEnd of [z0,z1]) b.cylinder('metal', '#5a706a', x, 6.88, zEnd, .075, 2.0);
    const line = Array.from({length: 9}, (_,i) => [x,y(i/8),z(i/8)]);
    b.tube('metal','#526363',line,.038,4);
    const colors = ['#d9a03b','#e9d8b1','#248477','#c25c46'];
    for (let i=0;i<10;i++) {
      const t=(i+.5)/10, yc=y(t), zc=z(t), g=new THREE.BufferGeometry();
      // A swallow-tail and subtle fold, rather than identical loose triangles.
      const v=[x,y(t-.03),z(t-.03), x,y(t+.03),z(t+.03),
        x+s*.17,yc-1.13,zc+s*.58, x+s*.26,yc-.82,zc, x+s*.11,yc-1.19,zc-s*.54];
      g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));
      g.setIndex([0,1,3,1,2,3,0,3,4]); g.computeVertexNormals();
      b.add('canopy',g,colors[(i+(s>0?0:1))%4]); g.dispose();
    }
  });
}

function fishHall(b) {
  const z = 98, dark = '#3e595a', plaster = '#dcc5a5', tile = '#985d4a', roof = '#68918d';
  b.scope('north-fish-auction-quay', 'exterior', () => {
    // Entire quay is 15 WU or more beyond the playable end, with an open water
    // channel all along it. Low foundations tie the scene into the waterline.
    b.chamfer('stone', '#aca99b', -3, -1.9, z, 102, 5.5, 21, 1.2);
    b.box('stone', '#d5cbb3', -3, .94, z, 101.5, .25, 20.7);
    for (let x = -50; x <= 44; x += 12) {
      b.box('metal', '#515b56', x, -.42, z - 10.45, .58, 2.32, .45);
      b.box('wood', '#c99c68', x, .82, z - 10.45, 1.0, .18, .55);
    }
    // Sawtooth clerestories: opaque glazing at the high end, timber rafters and
    // broad pitched metal sheets. Per-bay roof silhouettes are visible in play.
    const xc = -12, w = 41;
    b.box('stone', plaster, xc, 4.6, z + 2, w, 7.1, 12);
    b.box('stone', tile, xc, 1.85, z - 4.03, w, 1.46, .10);
    b.box('metal', dark, xc, 7.75, z - 4.11, w + .4, .5, .34);
    for (let i = 0; i < 4; i++) {
      const x0 = xc - w / 2 + i * w / 4, x1 = x0 + w / 4;
      const low = 8.14, high = 11.36, front = z - 4.23;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([x0,low,front, x1,low,front, x1,high,front], 3));
      geo.setIndex([0,2,1]); geo.computeVertexNormals();
      b.add('canopy', geo, '#77958a'); geo.dispose();
      // A thin solid sheet and soffit, no coplanar transparent surfaces.
      for (const zz of [front, z + 8]) {
        b.beam('metal', dark, [x0,low,zz],[x1,high,zz],.15);
      }
      const slope = Math.atan2(high-low,x1-x0);
      const roofGeo = new THREE.BoxGeometry(Math.hypot(x1-x0,high-low)+.33,.22,12.74);
      b.add('metal',roofGeo,roof,[(x0+x1)/2,(low+high)/2+.12,z+1.9],[1,1,1],[0,0,slope]); roofGeo.dispose();
      b.box('metal', '#a9c2ae', x1-.1, (high+low)/2,z+1.9,.2,high-low,12);
      b.box('metal', dark, x0 + 3.0, 4.26, z - 4.10, 4.4, 4.26, .16);
      for (let j = 0; j < 3; j++) b.box('wood', '#b97c54', x0 + 3, 3.15 + j * .94, z - 4.20, 4.03, .14, .08);
      b.box('metal', '#769491', x0 + 7.5, 5.2, z - 4.09, 2.55, 2.1, .15);
      b.box('metal', dark, x0 + 7.5, 5.2, z - 4.20, .14, 2.12, .14);
    }
    b.box('wood', '#95664a', xc + 1, 7.68, z - 4.38, 6.2, 2.48, .32);
    b.decal('market', [xc+1,7.68,z-4.56], 4.74, 2.37, [0,Math.PI,0]);
    // A single taller water tank and the harbourmaster's red coping break the
    // hall's roof rhythm. No duplicate skyline at the opposite, open sea end.
    const tx = 19;
    for (const dx of [-1.6,1.6]) for (const dz of [-1.65,1.65]) {
      b.beam('metal', dark, [tx+dx*1.3,1,z+dz*1.3],[tx+dx,10.1,z+dz],.28);
    }
    for (const dx of [-1,1]) {
      b.beam('metal', dark,[tx+dx*2,2,z-2],[tx-dx*1.7,8.4,z-1.7],.14);
    }
    b.cylinder('metal','#b96b50',tx,11.3,z,3.04,4.5);
    for (const yy of [9.22,11.25,13.48]) b.cylinder('metal',dark,tx,yy,z,3.09,.16);
    b.cylinder('metal','#d0a47c',tx,13.67,z,3.2,.27);
  });
}

function marketJunctionPrint(b, o) {
  const s = o.id.startsWith('B_') ? -1 : 1;
  const underground = /bridge_street_wall_front/.test(o.id);
  // Printed route bands live on real walls; no floor sticker covers the ink and
  // nothing projects far enough to imply unmodelled collision.
  b.scope(o.id, underground ? 'architecture-skin' : 'obstacle-skin', () => {
    const side = s > 0 ? 1 : 3;
    const f = face(o, side), w = Math.min(2.65, f.width - .28), y = f.height - .59;
    if (!underground) {
      // A shaped ceramic maker's plaque uses the pre-existing sign footprint:
      // municipal water-drop, hairline inlays and a pair of anchoring rivets.
      // Keep the original brick visible around its clipped corners.
      const outline = (ww,hh) => [[-ww+.16,-hh],[ww-.16,-hh],[ww,-hh+.12],
        [ww,hh-.12],[ww-.16,hh],[-ww+.16,hh],[-ww,hh-.12],[-ww,-hh+.12]];
      const layer = (col, pts, d) => wallMotif(b,f,'canopy',col,pts.map(([x,v])=>[x,y+v]),d);
      layer('#c3aa78',outline(w/2,.267),.024);
      layer('#3e6d69',outline(w/2-.055,.216),.026);
      for (const dx of [-1,1]) {
        for (const [j,run] of [.47,.31].entries()) {
          const xx=dx*(.47+run/2);
          b.box('metal',j?'#a8bb9d':'#e2cea0',...f.at(xx,y+.045-j*.094,.029),run,.027,.004,f.yaw);
        }
        b.box('metal','#d3bb84',...f.at(dx*(w/2-.16),y,.030),.053,.053,.004,f.yaw);
      }
      layer('#d4bb83',[[-.12,-.11],[-.16,-.028],[-.13,.045],[0,.181],
        [.13,.045],[.16,-.028],[.12,-.11],[0,-.15]],.030);
      layer('#769790',[[-.09,-.055],[-.07,.021],[0,.104],[-.025,.018],[.01,-.057]],.032);
      return;
    }
    const ink = '#237e78', pale = '#f3deaa';
    b.box('metal', ink, ...f.at(0, y, .025), w, .61, .012, f.yaw);
    // Three tidal crests are the waterfront's original wayfinding mark.
    const start = -w*.40, reach = w*.22;
    const strip = (x1,y1,x2,y2) => {
      const g = new THREE.BufferGeometry(), pts = [
        f.at(x1,y1-.029,.034), f.at(x1,y1+.029,.034), f.at(x2,y2-.029,.034), f.at(x2,y2+.029,.034),
      ];
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3));
      g.setIndex([0,2,1,1,2,3]); g.computeVertexNormals();
      b.add('canopy', g, pale); g.dispose();
    };
    for (let i=0;i<3;i++) {
      const x = start+i*reach*.72, h=.12-i*.025;
      strip(x, y-h, x+reach*.46, y+h);
      strip(x+reach*.46, y+h, x+reach*.89, y);
    }
    b.box('metal', pale, ...f.at(w*.30,y,.032), w*.16,.10,.003,f.yaw);
  });
}

export function dressTidewaterLife(b, layout) {
  if (layout?.map3?.id !== 'tidewater') return;
  for (const o of layout.map3Obstacles || layout.map3.obstacles) {
    if (/market_screen|civic_screen|arrival_screen/.test(o.id)) coverShop(b, o);
    else if (/mid_screen|spawn_front_screen/.test(o.id)) civicNotices(b, o);
    if (/_market_screen$/.test(o.id)) bakeryFront(b,o,face);
  }
  for (const o of layout.map3Obstacles || layout.map3.obstacles) if (/_mid_screen$/.test(o.id)) {
    publicFountain(b,o); marketJunctionPrint(b, o); washstandChandlery(b,o,face);
  }
  for (const w of layout.map3Architecture?.walls || []) if (/_bridge_street_wall_front$/.test(w.id)) marketJunctionPrint(b, w);
  const bridges=(layout.map3Floors || layout.map3.floors).filter(f=>/_market_bridge$/.test(f.id));
  marketString(b,bridges);
  dressChannelFittings(b,layout);
  for (const floor of bridges) { bridgeSoffit(b,floor); galleryCables(b,floor); bridgeTransferFrame(b,floor); }
  for (const floor of layout.map3Floors || layout.map3.floors)
    if (/_belvedere$/.test(floor.id)) landingNotice(b,floor,face);
    else if (/_market_hall$/.test(floor.id)) marketCofferFrame(b,floor);
  for (const wall of layout.map3Architecture?.walls || []) {
    if (arcadeClerestorySide(wall) >= 0) arcadeClerestory(b,wall);
    if (/_bridge_street_wall_rear$/.test(wall.id)) galleryWalls(b,wall,face);
  }
  for (const s of [-1,1]) marketBunting(b, s);
  // Doglegs around the water channel connect the end quay to the side quays.
  for (const s of [-1,1]) b.scope(`north-market-pier-${s}`, 'exterior', () => {
    b.box('stone', '#b6b1a0', s*48.5, -1.9, 83.35, 4.2, 5.5, 8.7);
    b.box('stone', '#d5cbb3', s*48.5, .94, 83.35, 4.2, .25, 8.7);
  });
  tideDial(b, 49, -2);
  fishHall(b);
  // These are build-time templates. ArtBuilder clones/transforms each instance,
  // then merges it into the existing material buckets; release the templates now.
  const sphere = new THREE.SphereGeometry(1, 6, 4), crown = new THREE.IcosahedronGeometry(1, 1);
  try {
    for (const s of [-1, 1]) for (const [i, z] of [-53, -29, 11, 40].entries()) marketPavilion(b, sphere, crown, s, i, z);
  } finally { sphere.dispose(); crown.dispose(); }
}
