// A working neighbourhood market, dressed inside existing cover skins and on
// the separated exterior quay. Everything is static, opaque and merged by the
// MAP3 art builder. There are no gameplay solids, lights or per-frame updates.
import * as THREE from 'three';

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

function coverShop(b, o) {
  const tile = /civic/.test(o.id) ? 'drinks' : /market/.test(o.id) ? 'bakery' : 'market';
  b.scope(o.id, 'obstacle-skin', () => {
    for (const side of [0, 2]) {
      const f = face(o, side), y = f.height * 0.65;
      // Four merchandise silhouettes sit on the existing opaque service window,
      // clear of its mullions. Only 0.032 WU of relief; no false shelf collision.
      for (const [i, t] of [-0.32, -0.12, 0.12, 0.32].entries()) {
        const xx = f.width * t, h = (tile === 'drinks' ? 0.28 : 0.20) + (i % 2) * 0.055;
        const col = tile === 'drinks' ? ['#b78c55', '#d7ceaf', '#a2aa7c', '#bc8660'][i]
          : ['#d8b16c', '#bd795b', '#e0c99a', '#98a173'][i];
        b.box('wood', col, ...f.at(xx, y - 0.11 + h / 2, 0.027), 0.14, h, 0.008, f.yaw);
        if (tile === 'drinks') b.box('metal', b.palette.stone, ...f.at(xx, y - 0.09 + h, 0.027), 0.09, 0.045, 0.009, f.yaw);
      }
      // A small menu on the lower corner leaves the central paintable wall open.
      const menuX = -f.width * 0.27, menuY = f.height * 0.29;
      b.box('wood', b.palette.dark, ...f.at(menuX, menuY, 0.020), 0.84, 0.48, 0.012, f.yaw);
      b.decal(tile, f.at(menuX, menuY, 0.032), 0.77, 0.385, [0, f.yaw, 0]);
      // Two paper delivery slips, placed as a cluster rather than uniform dirt.
      const slipX = f.width * 0.34;
      b.box('stone', '#ede3cc', ...f.at(slipX, f.height * 0.28, 0.025), 0.22, 0.28, 0.009, f.yaw);
      b.box('wood', '#b98967', ...f.at(slipX, f.height * 0.34, 0.032), 0.13, 0.035, 0.004, f.yaw);
    }
  });

  // This is the actual vendor sign already present in map3ArtAssemblies:
  // eight roof strips + four posts put the sign at part index 12. Its silhouette
  // and collider stay unchanged; only its existing face gains a printed identity.
  const s = o.id.startsWith('B_') ? -1 : 1, [x0, x1, z0, z1] = o.rect;
  b.scope(`${o.id}:vendor:12`, 'assembly-part', () => {
    const x = (x0 + x1) / 2, y = o.y1 + 0.85 * 0.62, z = s > 0 ? z1 - 0.012 : z0 + 0.012;
    b.decal(tile, [x, y, z], Math.min(1.12, x1 - x0 - 0.8), 0.34, [0, s > 0 ? 0 : Math.PI, 0]);
    for (const dx of [-0.84, 0.84]) {
      b.box('wood', '#dec18d', x + dx, y, z - s * 0.004, 0.16, 0.10, 0.008);
      b.box('metal', '#f0e5cb', x + dx, y - 0.095, z - s * 0.004, 0.24, 0.025, 0.008);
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
    const ink = underground ? '#237e78' : '#b45540', pale = '#f3deaa';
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
  }
  for (const o of layout.map3Obstacles || layout.map3.obstacles) if (/_mid_screen$/.test(o.id)) marketJunctionPrint(b, o);
  for (const w of layout.map3Architecture?.walls || []) if (/_bridge_street_wall_front$/.test(w.id)) marketJunctionPrint(b, w);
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
