// Practice Range wall graphics: one large painted panel per zone on the hall walls (and the lab's emblem over the
// lane), so a zone can be recognised from anywhere in the hall. Visual only: the panels hang on the outer shell behind
// the perimeter rail, outside every paintable or measured surface. One canvas atlas, one mesh, one draw call.
// All drawings are this project's own; the squid is the menu emblem (src/ui/ui-icons.js).
import * as THREE from 'three';
import { HALL, WALL_ART, ZONES } from '../stage/zones.mjs';
import { SQUID_PATH } from '../../../src/ui/ui-icons.js';
import { isJa } from './strings.mjs';

const W = 2048, H = 1024, PPM = 42, GAP = 4;
const DARK = '#262c37', PAPER = '#dfe1df', CREAM = '#fbf8f0';
const FONT = (px) => `900 ${px}px "ZV Display", "Titan One", "Arial Black", sans-serif`;

function fit(g, text, px, maxW) { let p = px; g.font = FONT(p); while (p > 10 && g.measureText(text).width > maxW) { p -= 2; g.font = FONT(p); } return p; }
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
const MARK = {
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
  g.fillStyle = PAPER; g.fillRect(0, 0, w, h);
  // the colour block with a cut edge, its letter and a halftone fading into the wall
  const block = h * (tall ? 1.05 : 1.45);
  dots(g, block - sk * 0.4, block + h * (tall ? 0.6 : 0.95), 0, h, h * 0.075, z.accent);
  g.fillStyle = z.accent; g.beginPath(); g.moveTo(0, 0); g.lineTo(block + sk, 0); g.lineTo(block - sk * 0.2, h); g.lineTo(0, h); g.closePath(); g.fill();
  g.fillStyle = CREAM; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.font = FONT(Math.round(h * 1.02)); g.fillText(z.letter, block * 0.5, h * 0.88);
  // name with an underline in the zone colour
  const x0 = block + h * (tall ? 0.42 : 0.62), right = w - h * (tall ? 0.16 : 1.15), y = h * (tall ? 0.82 : 0.6);
  g.textAlign = 'left'; g.fillStyle = DARK;
  const name = isJa ? z.ja : z.name.toUpperCase();
  fit(g, name, Math.round(h * (tall ? 0.32 : 0.42)), right - x0);
  g.fillText(name, x0, y);
  g.fillStyle = z.accent; g.fillRect(x0, y + h * 0.08, Math.min(right - x0, g.measureText(name).width), h * 0.045);
  // mark on a tilted plate
  const plate = h * (tall ? 0.42 : 0.72);
  g.save(); g.translate(tall ? w - h * 0.2 - plate / 2 : w - h * 0.62, h * (tall ? 0.29 : 0.5)); g.rotate(-0.09);
  g.fillStyle = DARK; g.fillRect(-plate / 2, -plate / 2, plate, plate);
  g.fillStyle = g.strokeStyle = CREAM; g.lineCap = 'round'; g.lineJoin = 'round';
  g.scale(plate * 0.8, plate * 0.8); MARK[id]?.(g);
  g.restore();
}
function labPanel(g, w, h) {
  g.fillStyle = '#20252f'; g.fillRect(0, 0, w, h);
  const cols = [ZONES.gallery, ZONES.bomb, ZONES.paint, ZONES.lane, ZONES.roller].map((z) => z.accent);
  cols.forEach((c, i) => { g.fillStyle = c; const x = w * 0.68 + i * h * 0.34; g.beginPath(); g.moveTo(x + h * 0.5, 0); g.lineTo(x + h * 0.74, 0); g.lineTo(x + h * 0.24, h); g.lineTo(x, h); g.closePath(); g.fill(); });
  squid(g, h * 0.66, h * 0.52, h * 0.86, '#f5b82e', '#20252f');
  g.fillStyle = CREAM; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  fit(g, 'ZEVANT INK LAB', Math.round(h * 0.46), w * 0.66 - h * 1.25);
  g.fillText('ZEVANT INK LAB', h * 1.22, h * 0.6);
  g.fillStyle = '#f5b82e'; fit(g, isJa ? '試し撃ちラボ' : 'PRACTICE RANGE', Math.round(h * 0.2), w * 0.5);
  g.fillText(isJa ? '試し撃ちラボ' : 'PRACTICE RANGE', h * 1.24, h * 0.86);
}

export class RangeWallArt {
  constructor(scene, settings = {}, mobile = {}) {
    this.canvas = document.createElement('canvas');
    const k = settings.quality === 'low' || mobile.touch ? 0.5 : 1;   // same budget rule as the signage atlas
    this.canvas.width = W * k; this.canvas.height = H * k;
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
    const cells = WALL_ART.map((a) => ({ a, w: Math.round((a.to - a.from) * PPM), h: Math.round((a.y[1] - a.y[0]) * PPM) })).sort((p, q) => q.h - p.h || q.w - p.w);
    const rows = [];   // first-fit shelves
    for (const c of cells) {
      let row = rows.find((r) => r.x + c.w <= W && r.h >= c.h);
      if (!row) { const y = rows.reduce((s, r) => s + r.h + GAP, 0); rows.push(row = { x: 0, y, h: c.h }); }
      c.x = row.x; c.y = row.y; row.x += c.w + GAP;
    }
    if (rows.reduce((s, r) => s + r.h + GAP, 0) > H + GAP || cells.some((c) => c.x + c.w > W)) console.warn('[range] wall art atlas overflow');
    this.cells = cells;
  }

  _draw() {
    const g = this.canvas.getContext('2d');
    g.save(); g.scale(this.canvas.width / W, this.canvas.height / H);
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
      const e = 0.5, u0 = (c.x + e) / W, u1 = (c.x + c.w - e) / W, v0 = 1 - (c.y + c.h - e) / H, v1 = 1 - (c.y + e) / H;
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
