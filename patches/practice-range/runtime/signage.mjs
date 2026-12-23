// Practice Range signage: the artwork on every board, pylon and panel listed in zones.mjs SIGNS (the boards themselves
// are solid level blocks). One canvas atlas, one merged mesh, one draw call; nothing casts shadows. Distance numbers
// and the wall gauge are drawn from the same world coordinates the boards stand on (a "15" board stands at z = 15; the
// gauge's 3 m tick is at world y = 3), so the signage cannot drift from the geometry.
import * as THREE from 'three';
import { SIGNS, ZONES, HALL, WALL_ART, SQUID_PATH } from '../stage/zones.mjs';
import { L, isJa } from './strings.mjs';

const W = 2048, H = 2048, MARGIN = 0.035;
const NAVY = '#20252f', NAVY2 = '#2d364c', CREAM = '#f6f2e8', MUTED = '#a9b1c2';
const TITAN = (px) => `${px}px "ZV Display", "Titan One", "Arial Black", sans-serif`;
const RUBIK = (px, w = 800) => `${w} ${px}px "ZV Text", Rubik, "Arial Black", sans-serif`;
const SUBTITLE = {
  lane: 'Paint distance · long shots · bomb throw', gallery: 'Range · damage at distance', paint: '400 m² floor · paint coverage',
  roller: 'Rolling · flicks · curves', dualies: 'Dodge rolls · fire after rolling', squid: 'Swim speed · turns · slopes',
  wall: 'Paint height · climbing · ledges', bomb: 'Throws · bounces · blast radius', special: 'Special radius · endurance targets',
};
const zoneName = (id) => (isJa ? ZONES[id].ja : ZONES[id].name);

function rr(g, x, y, w, h, r) { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); }
function fit(g, text, font, maxW, px) { let p = px; g.font = font(p); while (p > 8 && g.measureText(text).width > maxW) { p -= 2; g.font = font(p); } return p; }
function letterDisc(g, cx, cy, r, letter, accent) {
  g.fillStyle = CREAM; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  g.fillStyle = accent; g.font = TITAN(Math.round(r * 1.3)); g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(letter, cx, cy + r * 0.06);
}

const ART = {
  dist(g, w, h, a) {
    const acc = ZONES[a.zone].accent;
    g.fillStyle = NAVY; rr(g, 0, 0, w, h, h * 0.08); g.fill();
    g.fillStyle = acc; g.fillRect(0, h * 0.84, w, h * 0.16);
    g.fillStyle = CREAM; g.textBaseline = 'alphabetic';
    const num = String(a.value);
    fit(g, num, TITAN, w * 0.62, Math.round(h * 0.66));
    const nw = g.measureText(num).width;
    g.font = RUBIK(Math.round(h * 0.22)); const mw = g.measureText('m').width;
    const x0 = (w - nw - mw - w * 0.03) / 2;
    fit(g, num, TITAN, w * 0.62, Math.round(h * 0.66)); g.textAlign = 'left'; g.fillText(num, x0, h * 0.72);
    g.font = RUBIK(Math.round(h * 0.22)); g.fillText('m', x0 + nw + w * 0.03, h * 0.72);
  },
  head(g, w, h, a) {
    const z = ZONES[a.zone];
    g.fillStyle = NAVY; rr(g, 0, 0, w, h, h * 0.1); g.fill();
    g.fillStyle = z.accent; rr(g, 0, 0, h * 1.1, h, h * 0.1); g.fill();
    letterDisc(g, h * 0.55, h * 0.5, h * 0.34, z.letter, z.accent);
    g.fillStyle = CREAM; g.textAlign = 'left'; g.textBaseline = 'middle';
    const right = a.value ? w * 0.68 : w - h * 0.3;
    fit(g, zoneName(a.zone), (p) => RUBIK(p, 900), right - h * 1.35, Math.round(h * 0.4));
    g.fillText(zoneName(a.zone), h * 1.3, h * 0.42);
    g.fillStyle = MUTED; fit(g, L(SUBTITLE[a.zone]), (p) => RUBIK(p, 600), right - h * 1.35, Math.round(h * 0.17));
    g.fillText(L(SUBTITLE[a.zone]), h * 1.3, h * 0.76);
    if (a.value) {
      g.fillStyle = CREAM; g.textAlign = 'right'; g.font = TITAN(Math.round(h * 0.66));
      g.fillText(String(a.value), w * 0.9, h * 0.54);
      g.font = RUBIK(Math.round(h * 0.22)); g.textAlign = 'left'; g.fillText('m', w * 0.91, h * 0.62);
    }
  },
  banner(g, w, h) {
    g.fillStyle = NAVY; rr(g, 0, 0, w, h, w * 0.08); g.fill();
    const cols = ['#e9836c', '#f5b82e', '#47aea3', '#7fc0df', '#a79be0'];
    cols.forEach((c, i) => { g.fillStyle = c; g.fillRect(w * 0.1 + i * w * 0.16, h * 0.04, w * 0.1, h * 0.06); });
    g.save(); g.translate(w / 2, h * 0.55); g.rotate(-Math.PI / 2);
    g.fillStyle = CREAM; g.textAlign = 'center'; g.textBaseline = 'middle';
    fit(g, 'INK LAB', TITAN, h * 0.72, Math.round(w * 0.6)); g.fillText('INK LAB', 0, 0);
    g.restore();
    g.fillStyle = '#f5b82e'; g.textAlign = 'center'; g.font = RUBIK(Math.round(w * 0.1), 900); g.fillText(isJa ? '試し撃ち' : 'RANGE', w / 2, h * 0.95);
  },
  stand(g, w, h, a) {
    g.fillStyle = a.color || NAVY; rr(g, 0, 0, w, h, w * 0.12); g.fill();
    g.fillStyle = CREAM; g.beginPath(); g.moveTo(w * 0.5, h * 0.08); g.lineTo(w * 0.78, h * 0.34); g.lineTo(w * 0.22, h * 0.34); g.closePath(); g.fill();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = TITAN(Math.round(h * 0.3)); g.fillText(`${a.value}`, w * 0.5, h * 0.6);
    g.font = RUBIK(Math.round(h * 0.13), 900); g.fillText(isJa ? 'm（壁から）' : 'm FROM WALL', w * 0.5, h * 0.85);
  },
  zero(g, w, h) {
    g.fillStyle = '#f5b82e'; rr(g, 0, 0, w, h, h * 0.14); g.fill();
    g.fillStyle = NAVY; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = TITAN(Math.round(h * 0.62)); g.fillText('0', w * 0.36, h * 0.54);
    g.font = RUBIK(Math.round(h * 0.2), 900); g.fillText('m', w * 0.6, h * 0.62);
    g.font = RUBIK(Math.round(h * 0.12), 800); g.fillText(isJa ? '射撃線' : 'FIRING LINE', w / 2, h * 0.88);
  },
  zone(g, w, h, a) {
    const z = ZONES[a.zone];
    g.fillStyle = NAVY; rr(g, 0, 0, w, h, h * 0.08); g.fill();
    g.fillStyle = z.accent; rr(g, 0, 0, w, h * 0.56, h * 0.08); g.fill(); g.fillRect(0, h * 0.3, w, h * 0.26);
    letterDisc(g, h * 0.3, h * 0.28, h * 0.2, z.letter, z.accent);
    g.fillStyle = CREAM; g.textAlign = 'left'; g.textBaseline = 'middle';
    fit(g, zoneName(a.zone), (p) => RUBIK(p, 900), w - h * 0.62, Math.round(h * 0.2));
    g.fillText(zoneName(a.zone), h * 0.56, h * 0.29);
    g.fillStyle = CREAM; fit(g, L(SUBTITLE[a.zone]), (p) => RUBIK(p, 600), w * 0.9, Math.round(h * 0.11));
    g.textAlign = 'center'; g.fillText(L(SUBTITLE[a.zone]), w / 2, h * 0.76);
  },
  band(g, w, h, a) {
    const z = ZONES[a.zone];
    g.fillStyle = z.accent; rr(g, 0, 0, w, h, h * 0.16); g.fill();
    letterDisc(g, h * 0.55, h * 0.5, h * 0.36, z.letter, z.accent);
    g.fillStyle = CREAM; g.textAlign = 'left'; g.textBaseline = 'middle';
    const t = `${zoneName(a.zone)}  ·  ${L(SUBTITLE[a.zone])}`;
    fit(g, t, (p) => RUBIK(p, 800), w - h * 1.4, Math.round(h * 0.42));
    g.fillText(t, h * 1.1, h * 0.53);
  },
  tower(g, w, h) {
    g.fillStyle = NAVY; g.fillRect(0, 0, w, h);
    const cols = ['#e9836c', '#f5b82e', '#a1d7b7', '#7fc0df', '#a79be0', '#eea0bf', '#47aea3'];
    cols.forEach((c, i) => { g.fillStyle = c; g.fillRect(0, h * 0.08 + i * h * 0.025, w, h * 0.016); });
    g.save(); g.translate(w / 2, h * 0.62); g.rotate(-Math.PI / 2);
    g.fillStyle = CREAM; g.textAlign = 'center'; g.textBaseline = 'middle';
    const t = isJa ? 'ブキ' : 'WEAPONS';
    fit(g, t, TITAN, h * 0.55, Math.round(w * 0.62)); g.fillText(t, 0, 0);
    g.restore();
    g.fillStyle = MUTED; g.font = RUBIK(Math.round(w * 0.11), 700); g.textAlign = 'center';
    g.fillText(isJa ? 'パッドで' : 'STAND ON', w / 2, h * 0.92); g.fillText(isJa ? '持ちかえ' : 'A PAD', w / 2, h * 0.96);
  },
  control(g, w, h) {
    g.fillStyle = NAVY; rr(g, 0, 0, w, h, h * 0.08); g.fill();
    g.fillStyle = CREAM; g.textAlign = 'center'; g.textBaseline = 'middle';
    fit(g, isJa ? 'コントロール' : 'CONTROL', TITAN, w * 0.9, Math.round(h * 0.2)); g.fillText(isJa ? 'コントロール' : 'CONTROL', w / 2, h * 0.17);
    const rows = [['#12988a', 'RESET PAINT'], ['#e0502c', 'RESET TARGETS'], ['#1296b4', 'INK COURSE'], ['#bd8a00', 'REFILL']];
    // pads are laid out as a 2 × 2 grid: front row (nearer the lanes) first — legend in the same order as seen from here
    rows.forEach(([c, t], i) => {
      const y = h * (0.38 + i * 0.155);
      g.fillStyle = c; g.beginPath(); g.arc(w * 0.12, y, h * 0.05, 0, Math.PI * 2); g.fill();
      g.fillStyle = CREAM; g.textAlign = 'left'; fit(g, L(t), (p) => RUBIK(p, 700), w * 0.75, Math.round(h * 0.1)); g.fillText(L(t), w * 0.2, y);
    });
  },
  lab(g, w, h) {
    g.fillStyle = NAVY; rr(g, 0, 0, w, h, h * 0.12); g.fill();
    const stripes = ['#e9836c', '#f5b82e', '#47aea3', '#7fc0df', '#a79be0'];
    stripes.forEach((c, i) => { g.fillStyle = c; g.fillRect(w * 0.015 + i * h * 0.12, h * 0.15, h * 0.08, h * 0.7); });
    g.fillStyle = CREAM; g.textAlign = 'left'; g.textBaseline = 'middle';
    const x0 = w * 0.015 + stripes.length * h * 0.12 + h * 0.18;
    fit(g, 'ZEVANT INK LAB', TITAN, w * 0.6, Math.round(h * 0.46)); g.fillText('ZEVANT INK LAB', x0, h * 0.42);
    g.fillStyle = '#f5b82e'; fit(g, isJa ? '試し撃ちラボ ・ PRACTICE RANGE' : 'PRACTICE RANGE · TEST FACILITY', (p) => RUBIK(p, 800), w * 0.42, Math.round(h * 0.2));
    g.fillText(isJa ? '試し撃ちラボ ・ PRACTICE RANGE' : 'PRACTICE RANGE · TEST FACILITY', x0, h * 0.78);
    g.fillStyle = MUTED; g.textAlign = 'right'; fit(g, isJa ? '目盛り＝ワールド座標 (1 m = 1.000)' : 'ALL MARKS = WORLD COORDINATES (1 m = 1.000)', (p) => RUBIK(p, 600), w * 0.36, Math.round(h * 0.13));
    g.fillText(isJa ? '目盛り＝ワールド座標 (1 m = 1.000)' : 'ALL MARKS = WORLD COORDINATES (1 m = 1.000)', w * 0.98, h * 0.84);
  },
  gauge(g, w, h, a) {
    // world heights: canvas y = (1 − y / a.h) · h — the board spans y 0 … a.h exactly
    g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, w, h);
    const yPx = (y) => (1 - y / a.h) * h;
    g.fillStyle = NAVY;
    for (let k = 1; k < a.h * 10; k++) {
      const y = k / 10, major = k % 10 === 0, half = k % 5 === 0;
      const len = major ? w * 0.62 : half ? w * 0.42 : w * 0.2;
      const th = major ? 5 : half ? 3 : 2;
      g.fillRect(0, yPx(y) - th / 2, len, th); g.fillRect(w - len, yPx(y) - th / 2, len, th);
    }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let m = 1; m <= a.h; m++) {
      g.fillStyle = NAVY; rr(g, w * 0.22, yPx(m) + h * 0.012, w * 0.56, h * 0.05, 8); g.fill();
      g.fillStyle = CREAM; g.font = TITAN(Math.round(h * 0.034)); g.fillText(`${m} m`, w / 2, yPx(m) + h * 0.038);
    }
  },
  gate(g, w, h, a) {
    g.fillStyle = '#1296b4'; rr(g, 0, 0, w, h, h * 0.12); g.fill();
    g.fillStyle = CREAM; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = TITAN(Math.round(h * 0.5)); g.fillText(`${a.value}`, w * 0.45, h * 0.52);
    g.font = RUBIK(Math.round(h * 0.2)); g.fillText('m', w * 0.8, h * 0.62);
  },
  slope(g, w, h, a) {
    g.fillStyle = NAVY; rr(g, 0, 0, w, h, h * 0.12); g.fill();
    g.fillStyle = '#1296b4'; g.beginPath(); g.moveTo(w * 0.08, h * 0.8); g.lineTo(w * 0.4, h * 0.8); g.lineTo(w * 0.4, h * (0.8 - 0.5 * Math.tan(a.deg * Math.PI / 180) * 0.64)); g.closePath(); g.fill();
    g.fillStyle = CREAM; g.textAlign = 'left'; g.textBaseline = 'middle'; g.font = TITAN(Math.round(h * 0.36));
    g.fillText(`${a.deg.toFixed(1)}°`, w * 0.45, h * 0.52);
  },
};

const NORMAL = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+z': [0, 0, 1], '-z': [0, 0, -1], '+y': [0, 1, 0] };

export class RangeSignage {
  constructor(scene, settings = {}, mobile = {}) {
    // Keep logical packing/UVs/world coordinates unchanged; budget backing pixels only.
    const size = settings.quality === 'low' || mobile.touch ? 1024 : 2048;
    this.canvas = document.createElement('canvas'); this.canvas.width = size; this.canvas.height = size;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8;
    this.cells = this._layout();
    this._draw();
    const fonts = ['120px "ZV Display", "Titan One"', '800 100px "ZV Text", Rubik'], text = 'Aあアー' + Object.values(ZONES).map((z) => z.ja).join('');
    if (document.fonts?.load && !fonts.every(font => document.fonts.check?.(font, text))) Promise.all(fonts.map(font => document.fonts.load(font, text))).then(() => { if (!this.disposed) this._draw(); }).catch(() => {});
    this.mat = new THREE.MeshStandardMaterial({ map: this.tex, roughness: 0.55, metalness: 0, emissive: 0xffffff, emissiveMap: this.tex, emissiveIntensity: 0.22 });
    this.mesh = new THREE.Mesh(this._geometry(), this.mat);
    this.mesh.name = 'range:signage'; this.mesh.receiveShadow = true; this.mesh.castShadow = false; this.mesh.matrixAutoUpdate = false;
    scene.add(this.mesh);
  }

  // one atlas cell per distinct (art, size): shelf-packed, ~150 px per metre (capped for the big panels)
  _layout() {
    const faces = [];
    for (const s of SIGNS) for (const f of s.faces) {
      const [x0, x1, y0, y1, z0, z1] = s.box;
      const wide = f.n.endsWith('x') ? z1 - z0 : x1 - x0, tall = f.n === '+y' ? z1 - z0 : y1 - y0;
      const exact = f.art.kind === 'gauge';   // the gauge spans its board's full height: canvas y ↔ world y exactly
      faces.push({ s, f, exact, w: wide - MARGIN * 2, h: exact ? tall : tall - MARGIN * 2, key: JSON.stringify(f.art) + `|${wide.toFixed(2)}x${tall.toFixed(2)}` });
    }
    const uniq = new Map();
    for (const fc of faces) if (!uniq.has(fc.key)) {
      const ppm = Math.min(128, 1700 / fc.w, 900 / fc.h);
      uniq.set(fc.key, { art: fc.f.art, pw: Math.ceil(fc.w * ppm), ph: Math.ceil(fc.h * ppm) });
    }
    // tall strips (gauge, tower) stack in a left column; everything else is shelf-packed to its right
    const list = [...uniq.values()].sort((a, b) => b.ph - a.ph);
    let colW = 0, cy = 0;
    for (const c of list.filter((c) => c.ph > 2.2 * c.pw)) { c.x = 0; c.y = cy; cy += c.ph + 4; colW = Math.max(colW, c.pw + 4); }
    let x = colW, y = 0, row = 0;
    for (const c of list.filter((c) => !(c.ph > 2.2 * c.pw))) {
      if (x + c.pw + 4 > W) { x = colW; y += row + 4; row = 0; }
      c.x = x; c.y = y; x += c.pw + 4; row = Math.max(row, c.ph);
    }
    if (y + row > H || cy > H) console.warn('[range] signage atlas overflow');
    this.faces = faces;
    return uniq;
  }

  _draw() {
    const g = this.canvas.getContext('2d');
    g.save(); g.scale(this.canvas.width / W, this.canvas.height / H);
    g.clearRect(0, 0, W, H);
    for (const c of this.cells.values()) {
      g.save(); g.translate(c.x, c.y); g.beginPath(); g.rect(0, 0, c.pw, c.ph); g.clip();
      try { ART[c.art.kind]?.(g, c.pw, c.ph, c.art); } catch (e) { console.error('[range] sign', c.art, e); }
      g.restore();
    }
    g.restore();
    this.tex.needsUpdate = true;
  }

  _geometry() {
    const pos = [], nor = [], uv = [];
    for (const fc of this.faces) {
      const c = this.cells.get(fc.key), [x0, x1, y0, y1, z0, z1] = fc.s.box, n = NORMAL[fc.f.n];
      // the face plane, 3 mm proud; "right" as seen by someone looking at the face: right = (−n) × up
      const right = [n[2], 0, -n[0]];
      const cx = (x0 + x1) / 2 + n[0] * ((x1 - x0) / 2 + 0.003), cz = (z0 + z1) / 2 + n[2] * ((z1 - z0) / 2 + 0.003);
      const hw = fc.w / 2, yb = fc.exact ? y0 : y0 + MARGIN, yt = fc.exact ? y1 : y1 - MARGIN;
      const P = (s, y) => [cx + right[0] * hw * s, y, cz + right[2] * hw * s];
      const u0 = c.x / W, u1 = (c.x + c.pw) / W, v0 = 1 - (c.y + c.ph) / H, v1 = 1 - c.y / H;
      let quad = [[P(-1, yb), u0, v0], [P(1, yb), u1, v0], [P(1, yt), u1, v1], [P(-1, yb), u0, v0], [P(1, yt), u1, v1], [P(-1, yt), u0, v1]];
      if (fc.f.n === '+y') {
        // floor plate: lies on the top, reads facing north (canvas right = −x, canvas up = +z)
        const cxp = (x0 + x1) / 2, czp = (z0 + z1) / 2, yy = y1 + 0.003, hh = fc.h / 2;
        const Q = (sx, sz) => [cxp - sx * hw, yy, czp + sz * hh];
        quad = [[Q(-1, -1), u0, v0], [Q(1, -1), u1, v0], [Q(1, 1), u1, v1], [Q(-1, -1), u0, v0], [Q(1, 1), u1, v1], [Q(-1, 1), u0, v1]];
      }
      for (const [p, u, v] of quad) { pos.push(...p); nor.push(...n); uv.push(u, v); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeBoundingSphere();
    return g;
  }

  dispose() {
    this.disposed = true;
    this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mat.dispose(); this.tex.dispose();
  }
}

// ------------------------------------------------------------------------------------------------ wall graphics
// Practice Range wall graphics: one large painted panel per zone on the hall walls (and the lab's emblem over the
// lane), so a zone can be recognised from anywhere in the hall. Visual only: the panels hang on the outer shell behind
// the perimeter rail, outside every paintable or measured surface. One canvas atlas, one mesh, one draw call.
// All drawings are this project's own; the squid is the menu emblem (stage/zones.mjs SQUID_PATH).
const WALL_W = 2048, WALL_H = 1024, WALL_PPM = 42, WALL_GAP = 4;
const WALL_DARK = '#262c37', WALL_PAPER = '#dfe1df', WALL_CREAM = '#fbf8f0';
const WALL_FONT = (px) => `900 ${px}px "ZV Display", "Titan One", "Arial Black", sans-serif`;

function fitWall(g, text, px, maxW) { let p = px; g.font = WALL_FONT(p); while (p > 10 && g.measureText(text).width > maxW) { p -= 2; g.font = WALL_FONT(p); } return p; }
function squid(g, cx, cy, h, color, eye) {
  if (typeof Path2D === 'undefined') return;
  const k = h / 60;
  g.save(); g.translate(cx - 32 * k, cy - 31.5 * k); g.scale(k, k);
  g.fillStyle = color; g.fill(new Path2D(SQUID_PATH));
  g.fillStyle = eye;
  for (const x of [26.5, 37.5]) { g.beginPath(); g.arc(x, 36, 3.4, 0, Math.PI * 2); g.fill(); }
  g.restore();
}
// halftone field that thins out to the right
function dots(g, x0, x1, y0, y1, step, color) {
  g.fillStyle = color;
  let odd = 0;
  for (let x = x0; x < x1; x += step * 0.87, odd ^= 1) {
    const r = step * 0.46 * (1 - (x - x0) / (x1 - x0));
    if (r < 0.7) break;
    for (let y = y0 + (odd ? step / 2 : 0); y < y1 + step; y += step) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
  }
}
// what the zone is for, as a mark: drawn in a unit box centred on 0, stroke width in units
const stroke = (g, w, f) => { g.lineWidth = w; g.beginPath(); f(); g.stroke(); };
const head = (g, x, y, a, s) => { g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.moveTo(s, 0); g.lineTo(-s * 0.7, -s); g.lineTo(-s * 0.7, s); g.closePath(); g.fill(); g.restore(); };
const WALL_MARK = {
  paint(g) {   // a splat
    g.beginPath();
    for (let i = 0; i <= 44; i++) { const a = (i / 44) * Math.PI * 2, r = 0.27 + 0.13 * Math.max(0, Math.sin(a * 7 + 0.6)) * (i % 3 ? 1 : 0.6); g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
    g.closePath(); g.lineWidth = 0.09; g.stroke(); g.fill();
    for (const [x, y, r] of [[0.46, -0.3, 0.07], [-0.45, 0.33, 0.09], [0.38, 0.4, 0.05]]) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
  },
  roller(g) { stroke(g, 0.2, () => { g.moveTo(-0.42, 0.36); g.bezierCurveTo(-0.1, 0.36, -0.42, -0.1, 0, -0.1); g.bezierCurveTo(0.3, -0.1, 0.1, -0.36, 0.26, -0.36); }); head(g, 0.36, -0.36, 0, 0.2); },
  dualies(g) { stroke(g, 0.13, () => { g.moveTo(-0.1, 0.24); g.lineTo(-0.3, 0.24); g.moveTo(0.1, -0.24); g.lineTo(0.3, -0.24); }); head(g, -0.36, 0.24, Math.PI, 0.17); head(g, 0.36, -0.24, 0, 0.17); g.beginPath(); g.arc(0.25, 0.24, 0.13, 0, 7); g.fill(); g.beginPath(); g.arc(-0.25, -0.24, 0.13, 0, 7); g.fill(); },
  squid(g) { for (const y of [-0.26, 0, 0.26]) stroke(g, 0.11, () => { g.moveTo(-0.46, y); g.bezierCurveTo(-0.3, y - 0.22, -0.16, y - 0.22, 0, y); g.bezierCurveTo(0.16, y + 0.22, 0.3, y + 0.22, 0.46, y); }); },
  wall(g) { stroke(g, 0.12, () => { g.moveTo(-0.32, 0.46); g.lineTo(-0.32, -0.46); for (let i = 0; i < 5; i++) { g.moveTo(-0.32, 0.4 - i * 0.2); g.lineTo(i % 2 ? -0.14 : -0.04, 0.4 - i * 0.2); } g.moveTo(0.26, 0.46); g.lineTo(0.26, -0.2); }); head(g, 0.26, -0.28, -Math.PI / 2, 0.22); },
  special(g) { for (const r of [0.44, 0.27]) stroke(g, 0.085, () => g.arc(0, 0, r, 0, Math.PI * 2)); g.beginPath(); g.arc(0, 0, 0.11, 0, 7); g.fill(); },
};

function zonePanel(g, w, h, id) {
  const z = ZONES[id], sk = h * 0.32, tall = w < h * 4.4;   // short walls stack the mark over the name
  g.fillStyle = WALL_PAPER; g.fillRect(0, 0, w, h);
  // the colour block with a cut edge, its letter and a halftone fading into the wall
  const block = h * (tall ? 1.05 : 1.45);
  dots(g, block - sk * 0.4, block + h * (tall ? 0.6 : 0.95), 0, h, h * 0.075, z.accent);
  g.fillStyle = z.accent; g.beginPath(); g.moveTo(0, 0); g.lineTo(block + sk, 0); g.lineTo(block - sk * 0.2, h); g.lineTo(0, h); g.closePath(); g.fill();
  g.fillStyle = WALL_CREAM; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.font = WALL_FONT(Math.round(h * 1.02)); g.fillText(z.letter, block * 0.5, h * 0.88);
  // name with an underline in the zone colour
  const x0 = block + h * (tall ? 0.42 : 0.62), right = w - h * (tall ? 0.16 : 1.15), y = h * (tall ? 0.82 : 0.6);
  g.textAlign = 'left'; g.fillStyle = WALL_DARK;
  const name = isJa ? z.ja : z.name.toUpperCase();
  fitWall(g, name, Math.round(h * (tall ? 0.32 : 0.42)), right - x0);
  g.fillText(name, x0, y);
  g.fillStyle = z.accent; g.fillRect(x0, y + h * 0.08, Math.min(right - x0, g.measureText(name).width), h * 0.045);
  // mark on a tilted plate
  const plate = h * (tall ? 0.42 : 0.72);
  g.save(); g.translate(tall ? w - h * 0.2 - plate / 2 : w - h * 0.62, h * (tall ? 0.29 : 0.5)); g.rotate(-0.09);
  g.fillStyle = WALL_DARK; g.fillRect(-plate / 2, -plate / 2, plate, plate);
  g.fillStyle = g.strokeStyle = WALL_CREAM; g.lineCap = 'round'; g.lineJoin = 'round';
  g.scale(plate * 0.8, plate * 0.8); WALL_MARK[id]?.(g);
  g.restore();
}
function labPanel(g, w, h) {
  g.fillStyle = '#20252f'; g.fillRect(0, 0, w, h);
  const cols = [ZONES.gallery, ZONES.bomb, ZONES.paint, ZONES.lane, ZONES.roller].map((z) => z.accent);
  cols.forEach((c, i) => { g.fillStyle = c; const x = w * 0.68 + i * h * 0.34; g.beginPath(); g.moveTo(x + h * 0.5, 0); g.lineTo(x + h * 0.74, 0); g.lineTo(x + h * 0.24, h); g.lineTo(x, h); g.closePath(); g.fill(); });
  squid(g, h * 0.66, h * 0.52, h * 0.86, '#f5b82e', '#20252f');
  g.fillStyle = WALL_CREAM; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  fitWall(g, 'ZEVANT INK LAB', Math.round(h * 0.46), w * 0.66 - h * 1.25);
  g.fillText('ZEVANT INK LAB', h * 1.22, h * 0.6);
  g.fillStyle = '#f5b82e'; fitWall(g, isJa ? '試し撃ちラボ' : 'PRACTICE RANGE', Math.round(h * 0.2), w * 0.5);
  g.fillText(isJa ? '試し撃ちラボ' : 'PRACTICE RANGE', h * 1.24, h * 0.86);
}

export class RangeWallArt {
  constructor(scene, settings = {}, mobile = {}) {
    this.canvas = document.createElement('canvas');
    const k = settings.quality === 'low' || mobile.touch ? 0.5 : 1;   // same budget rule as the signage atlas
    this.canvas.width = WALL_W * k; this.canvas.height = WALL_H * k;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8;
    this._layout(); this._draw();
    const text = Object.values(ZONES).map((z) => z.letter + z.ja + z.name).join('') + '試し撃ちラボZEVANT INK LAB';
    const font = '900 100px "ZV Display"';
    if (document.fonts?.load && !document.fonts.check?.(font, text)) document.fonts.load(font, text).then(() => { if (!this.disposed) this._draw(); }).catch(() => {});
    this.mat = new THREE.MeshStandardMaterial({ map: this.tex, roughness: 0.8, metalness: 0, emissive: 0xffffff, emissiveMap: this.tex, emissiveIntensity: 0.16 });
    this.mesh = new THREE.Mesh(this._geometry(), this.mat);
    this.mesh.name = 'range:wall-art'; this.mesh.castShadow = false; this.mesh.receiveShadow = true; this.mesh.matrixAutoUpdate = false;
    scene.add(this.mesh);
  }

  _layout() {
    const cells = WALL_ART.map((a) => ({ a, w: Math.round((a.to - a.from) * WALL_PPM), h: Math.round((a.y[1] - a.y[0]) * WALL_PPM) })).sort((p, q) => q.h - p.h || q.w - p.w);
    const rows = [];   // first-fitWall shelves
    for (const c of cells) {
      let row = rows.find((r) => r.x + c.w <= WALL_W && r.h >= c.h);
      if (!row) { const y = rows.reduce((s, r) => s + r.h + WALL_GAP, 0); rows.push(row = { x: 0, y, h: c.h }); }
      c.x = row.x; c.y = row.y; row.x += c.w + WALL_GAP;
    }
    if (rows.reduce((s, r) => s + r.h + WALL_GAP, 0) > WALL_H + WALL_GAP || cells.some((c) => c.x + c.w > WALL_W)) console.warn('[range] wall art atlas overflow');
    this.cells = cells;
  }

  _draw() {
    const g = this.canvas.getContext('2d');
    g.save(); g.scale(this.canvas.width / WALL_W, this.canvas.height / WALL_H);
    for (const c of this.cells) {
      g.save(); g.translate(c.x, c.y); g.beginPath(); g.rect(0, 0, c.w, c.h); g.clip();
      if (c.a.zone) zonePanel(g, c.w, c.h, c.a.zone); else labPanel(g, c.w, c.h);
      g.restore();
    }
    g.restore();
    this.tex.needsUpdate = true;
  }

  _geometry() {
    const pos = [], nor = [], uv = [], idx = [];
    for (const c of this.cells) {
      const { wall, from, to, y } = c.a, base = pos.length / 3;
      // [left, right] as seen from inside the hall (facing west or north the coordinate falls to the right)
      const [l, r] = wall === 'east' ? [from, to] : [to, from];
      const at = (s, yy) => (wall === 'west' ? [HALL.west + 0.02, yy, s] : wall === 'east' ? [HALL.east - 0.02, yy, s] : [s, yy, HALL.north - 0.02]);
      const n = wall === 'west' ? [1, 0, 0] : wall === 'east' ? [-1, 0, 0] : [0, 0, -1];
      const e = 0.5, u0 = (c.x + e) / WALL_W, u1 = (c.x + c.w - e) / WALL_W, v0 = 1 - (c.y + c.h - e) / WALL_H, v1 = 1 - (c.y + e) / WALL_H;
      pos.push(...at(l, y[0]), ...at(r, y[0]), ...at(r, y[1]), ...at(l, y[1]));
      for (let i = 0; i < 4; i++) nor.push(...n);
      uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeBoundingSphere();
    return g;
  }

  dispose() {
    this.disposed = true;
    this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mat.dispose(); this.tex.dispose();
  }
}
