// MAP3's original civic waterfront / ferry-terminal architecture.
// Art is static and built from the same records as gameplay. Added assemblies
// declare their collision bounds through map3ArtColliders before Level builds.
// Paintable level faces remain visible: broad surfaces belong to Level; narrow
// joinery, fascias and hardware belong here. See art-direction.md for envelopes.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createMap3SignAtlas, MAP3_SIGN_TILES } from './map3-sign-atlas.js';
import { dressTidewaterLife, arcadeClerestorySide } from './map3-tidewater-life.js';
import { dressKelplineLife, drawKelplinePortalMember, drawKelplineQuayDeck } from './map3-kelpline-life.js';
import { washstandFrame, washstandPlanter, civicBays } from './tidewater/map3-civic-fronts.js';
import { marketArchRib, marketDeckEdge } from './tidewater/map3-gallery-frame.js';
import { drawKelplineStructure } from './kelpline/map3-structure.js';
import { drawFreightYard } from './kelpline/map3-freight-yard.js';
import { dressFreightFace, kelplineFreightWall } from './kelpline/map3-freight-facades.js';
import { drawWaterfrontRow } from './map3-waterfront-row.js';
import { G } from '../../core/ctx.js';

const TAU = Math.PI * 2;
export const MAP3_ART_SKIN_EPSILON = 0.035;
export const MAP3_ART_PALETTES = Object.freeze({
  tidewater: Object.freeze({ stone: '#e7dfcd', dark: '#435b5b', accent: '#6c9b92', warm: '#b77f59', metal: '#bdc6bb', glass: '#a6c2bd', leaf: '#698457', lamp: '#fff0c8', trim: '#f2a81d' }),
  kelpline: Object.freeze({ stone: '#d9ddd3', dark: '#344e5c', accent: '#5e8586', warm: '#c6a057', metal: '#a9b6b9', glass: '#93afb6', leaf: '#718a68', lamp: '#dce9da', trim: '#f5c22b' }),
});

// Reused per live scene, released when the last MAP3 art owner is disposed.
let textures = null, textureUsers = 0;
function acquireTextures() {
  if (!textures) {
    textures = {};
    for (const kind of ['stone', 'metal', 'wood']) {
      const n = 64, data = new Uint8Array(n * n * 4);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const hash = ((x * 1973 + y * 9277 + x * y * 37) ^ (x * 7919 + y * 1049)) & 255;
        let c = 242 + (hash % 14);
        if (kind === 'stone' && (x % 32 === 0 || y % 32 === 0)) c = 215;
        if (kind === 'wood') c = 229 + Math.round(11 * Math.sin(x * 0.65 + Math.sin(y * 0.13)) + hash / 22);
        if (kind === 'metal') c = 244 + hash % 12;
        const i = (y * n + x) * 4; data[i] = data[i + 1] = data[i + 2] = c; data[i + 3] = 255;
      }
      const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
      t.name = `map3-${kind}-micrograin`; t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
      textures[kind] = t;
    }
    textures.signage = createMap3SignAtlas();
  }
  textureUsers++; return textures;
}
function releaseTextures() {
  if (--textureUsers === 0) { Object.values(textures).forEach(t => t.dispose()); textures = null; }
}

const box = new THREE.BoxGeometry(1, 1, 1);
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 12);
// Tiny tactile studs, rivets and distant supports keep both caps and the
// four axial extrema. Larger drums and posts retain their round profile.
const slimCylinder = new THREE.CylinderGeometry(1, 1, 1, 8);
const leafCluster = new THREE.SphereGeometry(1, 6, 4);
const sheet = new THREE.PlaneGeometry(1, 1);
const unitY = new THREE.Vector3(0, 1, 0);
const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion(), vector = new THREE.Vector3(), scale = new THREE.Vector3();

// In-map props read as saturated, non-inkable accents against the neutral
// inkable floors and walls (reference-notes: turf stages keep the paintable
// surfaces quiet and put the colour in the dressing). Only hue-bearing props
// are lifted; greys, near-blacks and near-whites stay as authored, and wood,
// foliage, glass and printed signage keep their natural colour.
const PROP_GRADE_MATERIALS = new Set(['metal', 'canopy', 'rubber', 'glow']);
function gradePropColor(color) {
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return color;
  const n = parseInt(color.slice(1), 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d === 0) return color;
  const s = d / (1 - Math.abs(2 * l - 1));
  if (s < 0.16 || l < 0.12 || l > 0.93) return color;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const s2 = Math.min(0.88, s * 1.75 + 0.12), l2 = l + (0.52 - l) * 0.25;
  const k = x => { const a = s2 * Math.min(l2, 1 - l2), t = (x + h / 30) % 12; return l2 - a * Math.max(-1, Math.min(t - 3, 9 - t, 1)); };
  return '#' + [k(0), k(8), k(4)].map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
}

// Large exterior masonry repeats its stone every 4 WU (joints every 2 WU).
const EXTERIOR_STONE_SIZE = 6, EXTERIOR_STONE_UV = 1 / 4;

class ArtBuilder {
  constructor(stage, quality = 'high') { this.stage = stage; this.palette = MAP3_ART_PALETTES[stage.id]; this.quality = quality; this.buckets = new Map(); this.records = []; this.owner = null; }
  scope(id, constraint, run) {
    const old = this.owner; this.owner = { id, constraint, bounds: new THREE.Box3(), parts: 0 };
    run(); if (this.owner.parts > 0) this.records.push(this.owner); this.owner = old;
  }
  add(material, geometry, color, position = [0, 0, 0], size = [1, 1, 1], rotation = null) {
    const g = geometry.clone();
    if (geometry === box && material === 'stone' && this.owner?.constraint === 'exterior' && Math.max(...size) > EXTERIOR_STONE_SIZE) {
      // A unit box stretches one stone tile over the whole quay. Repeat it in
      // world units instead; BoxGeometry orders its faces +-x, +-y, +-z.
      const uv = g.attributes.uv, [w, h, d] = size, spans = [[d, h], [w, d], [w, h]];
      for (let i = 0; i < uv.count; i++) {
        const [su, sv] = spans[i >> 3]; uv.setXY(i, uv.getX(i) * su * EXTERIOR_STONE_UV, uv.getY(i) * sv * EXTERIOR_STONE_UV);
      }
    }
    quaternion.identity(); if (rotation?.isQuaternion) quaternion.copy(rotation); else if (rotation) quaternion.setFromEuler(new THREE.Euler(...rotation));
    matrix.compose(vector.fromArray(position), quaternion, scale.fromArray(size)); g.applyMatrix4(matrix);
    if (this.quality === 'low' && this.owner?.constraint === 'exterior') {
      g.computeBoundingBox();
      const bb = g.boundingBox;
      if (Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z) < 0.55) {
        g.dispose();
        return;
      }
    }
    if (!g.index) { const indices = []; for (let i = 0; i < g.attributes.position.count; i++) indices.push(i); g.setIndex(indices); }
    const c = new THREE.Color(this.owner?.constraint !== 'exterior' && PROP_GRADE_MATERIALS.has(material) ? gradePropColor(color) : color), colors = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) { colors[i] = c.r; colors[i + 1] = c.g; colors[i + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    for (const key of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(key)) g.deleteAttribute(key);
    if (!this.buckets.has(material)) this.buckets.set(material, []);
    this.buckets.get(material).push(g);
    if (this.owner) { if (!g.boundingBox) g.computeBoundingBox(); this.owner.bounds.union(g.boundingBox); this.owner.parts++; }
  }
  box(mat, col, x, y, z, w, h, d, ry = 0) { this.add(mat, box, col, [x, y, z], [w, h, d], [0, ry, 0]); }
  cylinder(mat, col, x, y, z, radius, height, rotation = null) {
    const profile = radius <= 0.05 || (radius <= 0.1 && this.owner?.constraint === 'exterior') ? slimCylinder : cylinder;
    this.add(mat, profile, col, [x, y, z], [radius, height, radius], rotation);
  }
  decal(tile, position, width, height, rotation = [0, 0, 0]) {
    const r = MAP3_SIGN_TILES[tile];
    if (!r) throw new Error(`Unknown MAP3 print tile: ${tile}`);
    const g = new THREE.PlaneGeometry(width, height), uv = g.attributes.uv;
    // DataTexture rows are stored top first. Keep each face inside the tile's
    // quiet outer border, including when minified and sampled with mipmaps.
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (r.x + 2 + uv.getX(i) * (r.w - 4)) / 512, (r.y + 2 + (1 - uv.getY(i)) * (r.h - 4)) / 512);
    this.add('signage', g, '#ffffff', position, [1, 1, 1], rotation); g.dispose();
  }
  beam(mat, col, a, b, width = 0.12, depth = width) {
    const axis = new THREE.Vector3().fromArray(b).sub(vector.fromArray(a)), length = axis.length();
    if (length < 1e-5) return;
    const q = new THREE.Quaternion().setFromUnitVectors(unitY, axis.normalize());
    this.add(mat, box, col, a.map((v, i) => (v + b[i]) / 2), [width, length, depth], q);
  }
  tube(mat, col, points, radius = 0.065, sides = 6, segments = Math.max(8, points.length * 3)) {
    const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
    const g = new THREE.TubeGeometry(curve, segments, radius, sides, false);
    this.add(mat, g, col); g.dispose();
  }
  chamfer(mat, col, x, y, z, w, h, d, radius = 0.16) {
    const r = Math.min(radius, w / 4, d / 4), s = new THREE.Shape();
    s.moveTo(-w / 2 + r, -d / 2); s.lineTo(w / 2 - r, -d / 2); s.lineTo(w / 2, -d / 2 + r);
    s.lineTo(w / 2, d / 2 - r); s.lineTo(w / 2 - r, d / 2); s.lineTo(-w / 2 + r, d / 2);
    s.lineTo(-w / 2, d / 2 - r); s.lineTo(-w / 2, -d / 2 + r); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, steps: 1 });
    if (mat === 'stone' && this.owner?.constraint === 'exterior' && Math.max(w, h, d) > EXTERIOR_STONE_SIZE) {
      const uv = g.attributes.uv; for (let i = 0; i < uv.array.length; i++) uv.array[i] *= EXTERIOR_STONE_UV;
    }
    g.rotateX(-Math.PI / 2); this.add(mat, g, col, [x, y - h / 2, z]); g.dispose();
  }
  finish(group, materials, castShadow) {
    for (const [key, parts] of this.buckets) {
      const geometry = mergeGeometries(parts, false); parts.forEach(g => g.dispose());
      geometry.computeBoundingBox();
      const mesh = new THREE.Mesh(geometry, materials[key]); mesh.name = `map3:${this.stage.id}:${key}`;
      mesh.geometry.computeBoundingSphere(); mesh.frustumCulled = true;
      mesh.castShadow = castShadow && key !== 'glass' && key !== 'glow'; mesh.receiveShadow = key !== 'glow'; group.add(mesh);
    }
    this.buckets.clear(); // release build-only typed arrays after the merge
    group.userData.map3Art = { stage: this.stage.id, records: this.records.map(r => ({ id: r.id, constraint: r.constraint, min: r.bounds.min.toArray(), max: r.bounds.max.toArray(), parts: r.parts })) };
  }
}

// Place a detail on an obstacle face. x runs horizontally along the face, y up;
// geometry lies no farther than 0.03 WU proud of the original collision plane.
function faceFrame(b, o, side, run) {
  const [x0, x1, z0, z1] = o.rect, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const width = side % 2 ? z1 - z0 : x1 - x0;
  const yaw = side * Math.PI / 2;
  const base = side === 0 ? [cx, o.y0, z1] : side === 1 ? [x1, o.y0, cz] : side === 2 ? [cx, o.y0, z0] : [x0, o.y0, cz];
  const at = (x, y, z = 0) => [base[0] + x * Math.cos(yaw) + z * Math.sin(yaw), base[1] + y, base[2] - x * Math.sin(yaw) + z * Math.cos(yaw)];
  const panel = (mat, color, x, y, w, h, d = 0.025) => b.box(mat, color, ...at(x, y, 0.007), w, h, d, yaw);
  run({ width, height: o.y1 - o.y0, at, panel, yaw });
}
function band(b, o, y, height, color, material = 'metal', inset = 0.16) {
  for (let side = 0; side < 4; side++) faceFrame(b, o, side, f => f.panel(material, color, 0, y, f.width - inset * 2, height));
}
function roundBadge(b, frame, x, y, radius, color) {
  const p = frame.at(x, y, 0.012), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, frame.yaw, 0, 'YXZ'));
  b.cylinder('metal', color, ...p, radius, 0.024, q);
}

function tidewaterCover(b, o, index) {
  const p = b.palette, h = o.y1 - o.y0, [x0, x1, z0, z1] = o.rect;
  b.scope(o.id, 'obstacle-skin', () => {
    if (o.paint === false) {
      // Coped parapet: rhythm is on the existing solid lip, not a pretend rail.
      band(b, o, h - 0.09, 0.14, p.stone, 'stone', 0.05);
      for (let side = 0; side < 4; side++) faceFrame(b, o, side, f => {
        for (let x = -f.width / 2 + 0.3; x < f.width / 2 - 0.2; x += 1.35) f.panel('metal', p.accent, x, h / 2, 0.075, h - 0.26);
      });
      return;
    }
    const low = h <= 1.4, middle = /mid_screen/.test(o.id), kiosk = /market|civic|east_screen/.test(o.id);
    const vendor = /market_screen|civic_screen|arrival_screen/.test(o.id);
    // The washstand has its own tiled foot and warning stripe. A second
    // full-width trim under each would hide a section of the inkable face.
    if (!middle) {
      band(b, o, 0.14, 0.18, p.dark, 'stone');
      band(b, o, h - 0.15, 0.22, low ? p.stone : p.accent, low ? 'stone' : 'metal');
    }
    if (low) {
      // Ceramic planter/seat base: tile joints and glazed corner sleeves. The
      // original top stays inkable and supports standing exactly at its collider.
      for (let side = 0; side < 4; side++) faceFrame(b, o, side, f => {
        const inset = 0.23;
        for (let x = -f.width / 2 + inset; x <= f.width / 2 - inset; x += 0.45) f.panel('stone', p.accent, x, h * 0.47, 0.022, h - 0.48);
        f.panel('stone', p.accent, 0, h * 0.48, f.width - 0.46, 0.022);
      });
      if (/bridge_cover/.test(o.id)) for (const side of [0, 2]) faceFrame(b, o, side, f => {
        f.panel('metal', p.dark, 0, h * 0.53, Math.min(f.width - 0.44, 1.5), 0.40);
        // Original two-route board: paired arrows and a small tidal line. It
        // mounts on existing solid cover and introduces no new collision.
        for (const dir of [-1, 1]) {
          const xx = dir * 0.45, yy = h * 0.53;
          b.beam('metal', p.stone, f.at(xx - dir * 0.16, yy - 0.10, 0.024), f.at(xx, yy, 0.024), 0.018, 0.012);
          b.beam('metal', p.stone, f.at(xx - dir * 0.16, yy + 0.10, 0.024), f.at(xx, yy, 0.024), 0.018, 0.012);
        }
        f.panel('metal', p.warm, 0, h * 0.53, 0.22, 0.055);
      });
    } else {
      for (let side = 0; side < 4; side++) faceFrame(b, o, side, f => {
        if (middle) return washstandFrame(b, f, side % 2 === 0, side === (o.id.startsWith('A_') ? 1 : 3));
        for (const x of [-f.width / 2 + 0.18, f.width / 2 - 0.18]) f.panel('metal', p.accent, x, h / 2, 0.13, h - 0.27);
        // Facade remains mostly neutral and writable with ink. Small hardware
        // clusters, original wave motif and roof-edge slats identify the object.
        // Vendor shutters, pulls and canvas replace the generic dotted badge
        // and cornice blocks; don't draw both sets on the same wall.
        if (!vendor && f.width > 1.1) {
          for (let x = -f.width / 2 + 0.38; x < f.width / 2 - 0.25; x += 0.38) f.panel('wood', p.warm, x, h - 0.42, 0.20, 0.18);
          if (kiosk) {
            f.panel('metal', p.dark, 0, h * 0.57, Math.min(1.05, f.width * 0.42), 0.38);
            for (let j = -2; j <= 2; j++) roundBadge(b, f, j * 0.13, h * 0.57 + Math.sin(j * 1.4) * 0.06, 0.035, p.stone);
            f.panel('metal', p.metal, f.width / 2 - 0.4, h * 0.37, 0.07, 0.30);
          } else roundBadge(b, f, 0, h * 0.69, 0.20, p.warm);
        }
      });
    }
    // Small flush top corner inlays: do not cover the broad paintable top.
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    b.box('metal', p.warm, cx, o.y1 + 0.009, cz, Math.min(0.55, x1 - x0 - 0.4), 0.018, Math.min(0.18, z1 - z0 - 0.3));
  });
}
// Passenger kiosks: the two broad faces carry the ticket windows. Keep the
// narrow faces legible from the approach, with one enamel panel and a pair
// of service vents rather than a bank of identical blinking instruments.
function kioskFace(b, o, side, f) {
  const p = b.palette, h = f.height, route = /boarding/.test(o.id) ? p.trim : '#ed744b';
  if (side % 2 === 0) f.panel('metal', route, 0, h - 0.43, f.width - 0.55, 0.085);
  for (const dir of [-1, 1]) {
    const x = dir * (f.width / 2 - 0.85);
    for (let i = -1; i <= 1; i++) f.panel('metal', p.dark, x, 0.47 + i * 0.085, 0.60, 0.04);
  }
  if (side % 2 === 0) return;
  const width = Math.min(1.74, f.width * 0.365), y = h * 0.62;
  f.panel('metal', p.dark, 0, y, width + 0.08, width / 2 + 0.08);
  const timetable = side === (o.id.startsWith('B_') ? 3 : 1);
  b.decal(timetable ? 'departures' : 'terminal', f.at(0, y, 0.029), width, width / 2, [0, f.yaw, 0]);
  f.panel('metal', route, -width / 2 - 0.09, y, 0.065, width / 2 + 0.08);
}

function kelplineCover(b, o, index) {
  const p = b.palette, h = o.y1 - o.y0;
  b.scope(o.id, 'obstacle-skin', () => {
    // Keep the timetable legible without covering more of the inkable skin.
    const kiosk = /kiosk/.test(o.id);
    band(b, o, 0.15, kiosk ? 0.14 : 0.21, p.dark);
    band(b, o, h - 0.15, kiosk ? 0.14 : 0.20, kiosk || /spawn/.test(o.id) ? p.accent : p.metal);
    for (let side = 0; side < 4; side++) faceFrame(b, o, side, f => {
      for (const x of [-f.width / 2 + 0.17, f.width / 2 - 0.17]) {
        f.panel('metal', p.dark, x, h / 2, 0.14, h - 0.22);
        for (const y of [0.30, h - 0.30]) roundBadge(b, f, x, y, 0.045, p.metal);
      }
      if (f.width < 1.3) return;
      if (kiosk) return kioskFace(b, o, side, f);
      if (/spawn|bridge_edge/.test(o.id)) {
        // Off-white service face with a limited inset blue instrument panel.
        const panelWidth = Math.min(1.6, f.width * 0.46);
        f.panel('metal', p.dark, 0, h * 0.67, panelWidth, 0.42);
        for (let i = 0; i < 3; i++) f.panel('glow', p.lamp, -panelWidth * 0.3 + i * panelWidth * 0.3, h * 0.67, panelWidth * 0.18, 0.05);
        f.panel('metal', p.warm, 0, h - 0.43, f.width - 0.55, 0.08);
        for (let x = -f.width / 2 + 0.4; x < f.width / 2 - 0.3; x += 0.28) f.panel('metal', p.metal, x, 0.42, 0.09, 0.24);
      } else {
        // Cargo/utility cover has raised end clamps, upper cooling ribs and one
        // circular service hatch, while the large central paint face stays clear.
        for (let x = -f.width / 2 + 0.43; x < f.width / 2 - 0.3; x += 0.34) f.panel('metal', p.metal, x, h - 0.37, 0.10, 0.16);
        const x = -f.width / 2 + 0.62;
        roundBadge(b, f, x, Math.min(h * 0.52, 0.92), 0.24, p.dark);
        roundBadge(b, f, x, Math.min(h * 0.52, 0.92), 0.16, p.metal);
        f.panel('metal', p.warm, f.width / 2 - 0.42, h * 0.52, 0.11, Math.min(h * 0.3, 0.55));
      }
    });
  });
}

function floorArt(b, floor) {
  const p = b.palette, [x0, x1, z0, z1] = floor.rect, y = floor.y, bottom = floor.bottom;
  if (floor.material === 'grate') return;
  if (b.stage.id === 'kelpline' && /_high_gantry$/.test(floor.id)) return drawKelplineQuayDeck(b, floor);
  const raised = bottom > 0, depth = raised ? y - bottom : Math.min(0.62, y + 1.0);
  if (depth < 0.1) return;
  b.scope(floor.id, 'floor-skin', () => {
    // Side-only frames. They never add rails across the authored drop edges.
    const faces = [
      { a: [x0 + 0.06, z0 - 0.012], b: [x1 - 0.06, z0 - 0.012], yaw: 0 },
      { a: [x0 + 0.06, z1 + 0.012], b: [x1 - 0.06, z1 + 0.012], yaw: 0 },
      { a: [x0 - 0.012, z0 + 0.06], b: [x0 - 0.012, z1 - 0.06], yaw: Math.PI / 2 },
      { a: [x1 + 0.012, z0 + 0.06], b: [x1 + 0.012, z1 - 0.06], yaw: Math.PI / 2 },
    ];
    // Kelpline's edges are real channel beams (kelpline/map3-structure.js).
    if (b.stage.id !== 'kelpline') for (const f of faces) {
      const length = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]), cx = (f.a[0] + f.b[0]) / 2, cz = (f.a[1] + f.b[1]) / 2;
      const point = (t, h) => [f.a[0] + (f.b[0] - f.a[0]) * t, h, f.a[1] + (f.b[1] - f.a[1]) * t];
      // Non-inkable safety trim on every ledge lip: it stays readable over
      // either team's ink, so drops and climbs are legible at a glance.
      b.box('metal', p.trim, cx, y - 0.085, cz, length, 0.16, 0.022, f.yaw);
      if (b.stage.id === 'tidewater' && /_market_bridge$/.test(floor.id)) {
        marketDeckEdge(b, cx, cz, f.yaw, length, bottom);
      } else if (raised) {
        b.box('metal', p.dark, cx, bottom + 0.10, cz, length, 0.13, 0.022, f.yaw);
        const n = Math.ceil(length / (b.stage.id === 'tidewater' ? 1.5 : 1.9));
        // Shallow arch / Warren web inside the real solid slab's vertical range.
        for (let i = 0; i < n; i++) {
          const t0 = i / n, t1 = (i + 1) / n, mid = (t0 + t1) / 2;
          const y0 = bottom + 0.18, arch = y0 + Math.sin(mid * Math.PI) * (depth - 0.34);
          if (b.stage.id === 'tidewater') {
            b.beam('metal', p.accent, point(t0, y0), point(mid, arch), 0.04, 0.026);
            b.beam('metal', p.accent, point(mid, arch), point(t1, y0), 0.04, 0.026);
          } else b.beam('metal', p.accent, point(t0, i % 2 ? y - 0.19 : y0), point(t1, i % 2 ? y0 : y - 0.19), 0.042, 0.022);
        }
      } else {
        for (let t = 0.08; t < 0.98; t += Math.max(1.8 / length, 0.05)) b.box('stone', p.stone, ...point(t, y - 0.38), 0.08, 0.35, 0.022, f.yaw);
      }
    }
    if (raised && b.stage.id !== 'kelpline') {
      // The opaque underside is not a paint target. Steel bay framing gives the
      // real slab a structural underside without lowering available headroom.
      b.box('metal', p.dark, (x0 + x1) / 2, bottom - 0.001, (z0 + z1) / 2, x1 - x0 - 0.07, 0.002, z1 - z0 - 0.07);
      for (let z = z0 + 1.4; z < z1 - 0.5; z += 2.8) b.box('metal', p.metal, (x0 + x1) / 2, bottom - 0.003, z, x1 - x0 - 0.16, 0.004, 0.16);
      for (let x = x0 + 1.4; x < x1 - 0.5; x += 3.5) b.box('metal', p.accent, x, bottom - 0.003, (z0 + z1) / 2, 0.12, 0.004, z1 - z0 - 0.16);
    }
    if (/spawn|arrival|concourse|boarding_rear|ferry|lower_court/.test(floor.id)) {
      // Sparse tactile studs along one short edge; 0.018 WU relief, not a step.
      const z = z0 + 0.45, n = Math.min(24, Math.floor((x1 - x0 - 1) / 0.48));
      for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) b.cylinder('metal', p.warm, x0 + 0.5 + i * 0.48, y + 0.009, z + j * 0.18, 0.036, 0.018);
    }
  });
}

// Exterior architecture is entirely outside arena bounds by >= 0.7 WU. Its
// visible floors cannot be mistaken for playable space: they stand across open
// water and are separated from every route by the arena's actual boundary.
function exteriorPlanter(b, x, y, z, w = 3.0, d = 1.4) {
  const p = b.palette;
  b.chamfer('stone', p.stone, x, y + 0.56, z, w, 1.12, d, 0.24);
  b.chamfer('metal', p.accent, x, y + 1.14, z, w + 0.10, 0.16, d + 0.10, 0.24);
  b.chamfer('stone', p.dark, x, y + 1.23, z, w - 0.24, 0.03, d - 0.24, 0.18);
  for (let i = 0; i < 7; i++) {
    const cx = x + (i % 3 - 1) * w * 0.26, cz = z + (Math.floor(i / 3) - 1) * d * 0.22;
    for (let k = 0; k < 4; k++) {
      const angle = k * TAU / 4 + i * 1.7, length = 0.65 + (i % 3) * 0.17;
      const end = [cx + Math.sin(angle) * length * 0.3, y + 1.45 + length * 0.32, cz + Math.cos(angle) * length * 0.3];
      b.add('foliage', leafCluster, k % 2 ? p.leaf : '#8e9d70', end, [0.17, length * 0.58, 0.09], [Math.cos(angle) * 0.65, angle, Math.sin(angle) * 0.65]);
    }
  }
}
function lamp(b, x, y, z, inward = 1) {
  const p = b.palette;
  b.cylinder('metal', p.dark, x, y + 0.22, z, 0.28, 0.44);
  b.cylinder('metal', p.dark, x, y + 2.8, z, 0.095, 5.3);
  b.tube('metal', p.dark, [[x, y + 5.2, z], [x, y + 5.7, z], [x + inward * 0.4, y + 5.92, z], [x + inward * 1.05, y + 5.8, z]], 0.085);
  b.chamfer('metal', p.accent, x + inward * 1.03, y + 5.72, z, 0.80, 0.15, 0.44, 0.12);
  b.box('glow', p.lamp, x + inward * 1.03, y + 5.63, z, 0.62, 0.035, 0.28);
}
function canopy(b, x, y, z, w, d, terminal = false, clothColor = b.palette.stone) {
  const p = b.palette, segments = 16;
  const verts = [], normals = [], uvs = [], indices = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments, xx = (t - 0.5) * w, yy = Math.sin(t * Math.PI) * w * 0.16;
    for (const side of [-1, 1]) { verts.push(x + xx, y + yy, z + side * d / 2); normals.push(0, 1, 0); uvs.push(t * 4, side > 0 ? 2 : 0); }
    if (i < segments) { const a = i * 2; indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); g.setIndex(indices); g.computeVertexNormals();
  b.add(terminal ? 'glass' : 'canopy', g, terminal ? p.glass : clothColor); g.dispose();
  for (let j = 0; j <= 4; j++) {
    const zz = z - d / 2 + j * d / 4, points = [];
    for (let i = 0; i <= 8; i++) points.push([x + (i / 8 - 0.5) * w, y + Math.sin(i / 8 * Math.PI) * w * 0.16 + 0.03, zz]);
    // Sample the ribs at the canopy mesh's own longitudinal resolution.
    b.tube('metal', j === 0 || j === 4 ? p.accent : p.metal, points, j === 0 || j === 4 ? 0.09 : 0.045, 6, segments);
  }
  for (const xx of [x - w / 2 + 0.18, x + w / 2 - 0.18]) for (const zz of [z - d / 2 + 0.16, z + d / 2 - 0.16]) {
    b.cylinder('metal', p.dark, xx, y - 1.65, zz, 0.09, 3.3);
    b.beam('metal', p.accent, [xx, y - 0.75, zz], [xx + (x - xx) * 0.32, y + 0.23, zz], 0.09);
  }
}
function signBars(b, x, y, z, w, h, word = 'TIDE') {
  const p = b.palette;
  b.chamfer('metal', p.dark, x, y, z, w, h, 0.14, 0.12);
  // Original abstract wayfinding: tidal wave / ferry-lane glyphs with an arrow.
  for (let i = 0; i < 5; i++) {
    const xx = x - w * 0.3 + i * w * 0.11;
    b.box('metal', p.stone, xx, y + Math.sin(i * 1.6) * h * 0.12, z + 0.08, w * 0.065, h * (word === 'TIDE' ? 0.22 : 0.38), 0.025);
  }
  b.beam('metal', p.warm, [x + w * 0.25, y - h * 0.2, z + 0.08], [x + w * 0.38, y, z + 0.08], 0.08, 0.025);
  b.beam('metal', p.warm, [x + w * 0.25, y + h * 0.2, z + 0.08], [x + w * 0.38, y, z + 0.08], 0.08, 0.025);
}
function tidewaterExterior(b) {
  const p = b.palette;
  waterfrontQuays(b);
  for (const s of [-1, 1]) {
    // An inhabited waterside market strip; not a monolithic scenery box.
    for (const [i, z] of [-53, -29, 11, 40].entries()) b.scope(`market-pavilion-${s}-${i}`, 'exterior', () => {
      const x = s * 49, zz = z * s, ground = 1.4;
      // The 9 m quay already fills the pavilion base up to ground level.
      b.chamfer('wood', p.warm, x, ground + 1.05, zz, 4.4, 2.1, 3.0, 0.24);
      canopy(b, x, ground + 4.4, zz, 7.2, 5.1, false, ['#c75e44', '#ddaa4d', '#37897f', '#e6c788'][i]);
      signBars(b, x, ground + 2.75, zz + 1.6, 3.8, 0.65);
      for (let k = -2; k <= 2; k++) b.box('wood', p.dark, x + k * 0.72, ground + 1.1, zz + 1.52, 0.045, 1.45, 0.06);
      exteriorPlanter(b, x - s * 2.35, ground, zz + 3.2, 2.7, 1.0);
      lamp(b, x + s * 2.6, ground, zz - 3.1, -s);
    });
    b.scope(`tidal-arch-${s}`, 'exterior', () => {
      const x = s * 58, z = s * -5, length = 31;
      // Two shallow tied arches and crossed web rods give a recognisable bridge
      // silhouette behind the playable short bridge, over separated water.
      b.chamfer('stone', p.stone, x, 1.7, z, 5.6, 0.7, length, 0.2);
      for (const dx of [-2.35, 2.35]) {
        const pts = [];
        for (let i = 0; i <= 16; i++) pts.push([x + dx, 2.1 + Math.sin(i / 16 * Math.PI) * 5.0, z - length / 2 + i * length / 16]);
        b.tube('metal', p.accent, pts, 0.24, 8);
        for (let i = 1; i < 16; i++) {
          const zz = z - length / 2 + i * length / 16, yy = 2.1 + Math.sin(i / 16 * Math.PI) * 5;
          b.beam('metal', p.metal, [x + dx, 2.05, zz], [x + dx, yy, zz], 0.075);
        }
        for (const yy of [2.65, 3.15]) b.beam('metal', p.dark, [x + dx, yy, z - length / 2], [x + dx, yy, z + length / 2], 0.085);
      }
      for (const zz of [z - length / 2 + 1, z + length / 2 - 1]) b.chamfer('stone', p.stone, x, 0, zz, 5.8, 4, 1.8, 0.3);
    });
  }
}
function kelplineExterior(b) {
  const p = b.palette;
  waterfrontQuays(b);
  for (const s of [-1, 1]) {
    b.scope(`ferry-terminal-${s}`, 'exterior', () => {
      const x = s * 55, z = s * -30;
      // The terminal sits on the continuous 17 m quay, including its top cap.
      b.chamfer('metal', p.stone, x, 6.6, z - 6 * s, 11.4, 8.3, 17, 0.35);
      for (let i = -4; i <= 4; i++) {
        const zz = z + i * 1.8;
        b.box('metal', p.metal, x - s * 5.72, 6.8, zz - 6 * s, 0.10, 7.4, 0.13);
      }
      for (let level = 0; level < 3; level++) {
        b.box('metal', p.dark, x - s * 5.78, 4.1 + level * 2.5, z - 6 * s, 0.10, 1.45, 14.4);
        for (let k = -4; k <= 4; k++) b.box('metal', p.metal, x - s * 5.85, 4.1 + level * 2.5, z - 6 * s + k * 1.6, 0.12, 1.48, 0.08);
      }
      canopy(b, x, 7.0, z + 8 * s, 12.6, 10.4, true);
      signBars(b, x, 9.8, z + 2.7 * s, 6.6, 1.0, 'FERRY');
      for (let i = -2; i <= 2; i++) {
        const zz = z + i * 5.8;
        b.cylinder('metal', p.dark, x - s * 6.0, 2.6, zz, 0.25, 0.95);
        b.cylinder('metal', p.warm, x - s * 6.0, 3.12, zz, 0.34, 0.16);
        const torus = new THREE.TorusGeometry(0.55, 0.18, 8, 14);
        b.add('rubber', torus, '#303b40', [x - s * 7.05, 0.6, zz], [1, 1, 1], [0, Math.PI / 2, 0]); torus.dispose();
      }
      lamp(b, x - s * 5.4, 2.5, z + 13.7 * s, -s);
    });
    b.scope(`terminal-portal-${s}`, 'exterior', () => {
      const x = s * 54, z = s * 18;
      // Distinctive inclined portal, haunched beams and corrugated canopy.
      for (const dz of [-6, 6]) {
        b.beam('metal', p.dark, [x - 5.2, -1.1, z + dz], [x - 4.3, 12, z + dz], 0.75, 0.6);
        b.beam('metal', p.dark, [x + 5.2, -1.1, z + dz], [x + 4.3, 12, z + dz], 0.75, 0.6);
        b.beam('metal', p.accent, [x - 4.3, 12, z + dz], [x + 4.3, 12, z + dz], 0.65, 0.75);
        for (const dir of [-1, 1]) b.beam('metal', p.warm, [x + dir * 4.55, 8.6, z + dz], [x + dir * 1.9, 12, z + dz], 0.26, 0.22);
      }
      canopy(b, x, 10.5, z, 8.5, 11.8, true);
      for (let i = -6; i <= 6; i++) b.box('metal', p.metal, x, 10.7, z + i * 0.84, 8.2, 0.06, 0.07);
      b.chamfer('stone', p.stone, x, 0, z, 12, 4.0, 16, 0.4);
      for (const dz of [-5.9, 5.9]) {
        for (let k = -3; k <= 3; k++) b.cylinder('metal', p.dark, x + k * 1.5, 3.0, z + dz, 0.065, 1.7);
        b.beam('metal', p.warm, [x - 4.7, 3.8, z + dz], [x + 4.7, 3.8, z + dz], 0.09);
      }
    });
  }
}

// Real structural piers below the market's sea edge. These are deliberately
// absent on Kelpline: its elevated footprints overlap working lower routes.
// The same exact bounds drive collision and rendering, so there are no ghost
// supports. `roof` prevents the narrow buried cap becoming a new inkable perch.
function pierColliders(layout) {
  const stage = layout?.map3;
  if (stage?.id !== 'tidewater') return [];
  const result = [];
  for (const side of ['A', 'B']) {
    const f = stage.floors.find(f => f.id === `${side}_market_hall`);
    if (!f) continue;
    const sign = side === 'A' ? 1 : -1;
    const outsideX = sign === 1 ? f.rect[0] : f.rect[1];
    const x = outsideX + sign * 1.2;
    for (const z of [f.rect[2] + 1.1, f.rect[3] - 1.1]) result.push({
      min: [x - 0.55, stage.waterY - 2.4, z - 0.55],
      max: [x + 0.55, f.bottom, z + 0.55], roof: true,
      map3ArtSupport: `${side}_market_pier_${result.length % 2}`,
    });
  }
  return result;
}
function supportArt(b, layout) {
  const p = b.palette;
  for (const c of pierColliders(layout)) b.scope(c.map3ArtSupport, 'support', () => {
    const center = c.min.map((v, i) => (v + c.max[i]) / 2), size = c.min.map((v, i) => c.max[i] - v);
    b.box('stone', p.stone, ...center, ...size);
    // Chamfered collar and fluted relief lie within the declared pier volume.
    b.chamfer('metal', p.accent, center[0], c.max[1] - 0.30, center[2], size[0], 0.50, size[2], 0.12);
    for (let y = b.stage.waterY + 0.3; y < c.max[1] - 0.6; y += 0.8) {
      for (const x of [c.min[0], c.max[0]]) b.box('metal', p.metal, x, y, center[2], 0.018, 0.055, size[2] - 0.16);
      for (const z of [c.min[2], c.max[2]]) b.box('metal', p.metal, center[0], y, z, size[0] - 0.16, 0.055, 0.018);
    }
  });
}

const TAPE = '#e2b93b';
function coverSkin(b, wall, tide) {
  const p = b.palette, h = wall.y1 - wall.y0, style = wall.style;
  const longSides = wall.rect[1] - wall.rect[0] >= wall.rect[3] - wall.rect[2] ? [0, 2] : [1, 3];
  const corners = (color, mat, w = .12) => { for (let side = 0; side < 4; side++) faceFrame(b, wall, side, f => {
    for (const end of [-1, 1]) f.panel(mat, color, end * (f.width / 2 - w / 2), h / 2, w, h - .02);
  }); };
  b.scope(wall.id, 'architecture-skin', () => {
    if (style === 'crate') {
      // Wood crates: dark straps, and a seam every 1.2 so a tall crate reads as a stack.
      corners(p.dark, 'wood', .1);
      for (let y = 1.2; y < h - .1; y += 1.2) band(b, wall, y, .1, p.dark, 'wood', 0);
      band(b, wall, h - .05, .08, p.dark, 'wood', 0);
      for (const side of longSides) faceFrame(b, wall, side, f => {
        for (let x = -f.width / 2 + .6; x < f.width / 2 - .3; x += Math.max(.9, f.width / Math.ceil(f.width / 1.1))) f.panel('wood', p.dark, x, h / 2, .07, h - .04);
      });
    } else if (style === 'pcrate') {
      // Plastic crate pile: a lip every 0.6 and yellow corner tape.
      corners(TAPE, 'metal', .1);
      for (let y = .6; y < h; y += .6) band(b, wall, Math.min(y, h - .04), .07, tide ? p.accent : p.dark, 'metal', .1);
    } else if (style === 'parapet') {
      if (tide && /_arm_shelf_parapet$/.test(wall.id))
        for (const side of longSides) faceFrame(b, wall, side, f => civicBays(b, f, false));
      // Ledge parapet: a stone coping and a dark base course.
      band(b, wall, h - .06, .12, p.stone, 'stone', 0);
      band(b, wall, .08, .14, p.dark, 'stone', .02);
    } else if (style === 'board') {
      // Hammerhead-style case: yellow corner tape and a printed sheet.
      corners(TAPE, 'metal', .12);
      band(b, wall, h - .05, .08, TAPE, 'metal', 0);
      for (const side of longSides) faceFrame(b, wall, side, f => {
        const width = Math.min(3.2, f.width * .7), height = Math.min(width / 2, h * .6);
        b.decal(tide ? 'poster' : 'service', f.at(0, h / 2 + .1, .026), width, height, [0, f.yaw, 0]);
      });
    } else if (style === 'stone') {
      band(b, wall, h - .07, .12, p.metal, 'metal', 0);
      corners(p.dark, 'stone', .1);
    }
  });
}

// Flat strip on a face, from (ax, ay) to (bx, by) in face metres, lying `z`
// proud of the wall. Two triangles; the face stays the collision plane.
function faceStrip(b, f, mat, color, ax, ay, bx, by, width, z = 0.016) {
  const length = Math.hypot(bx - ax, by - ay);
  if (length < 1e-3) return;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, f.yaw, Math.atan2(by - ay, bx - ax), 'YXZ'));
  b.add(mat, sheet, color, f.at((ax + bx) / 2, (ay + by) / 2, z), [length, width, 1], q);
}
// Clip the line x + k*y = c (k = +-1) to a rectangle; returns its two ends.
function clipDiagonal(k, c, x0, x1, y0, y1) {
  const pts = [];
  for (const y of [y0, y1]) { const x = c - k * y; if (x >= x0 - 1e-6 && x <= x1 + 1e-6) pts.push([x, y]); }
  for (const x of [x0, x1]) { const y = (c - x) / k; if (y > y0 + 1e-6 && y < y1 - 1e-6) pts.push([x, y]); }
  return pts.length >= 2 ? [pts[0], pts[pts.length - 1]] : null;
}
const SPRAY = ['#f0419a', '#2fc6e0', '#9bd63a', '#8f5cf0', '#ffb21f'];
// Kelpline's working-pier street dressing on real facade faces: a framed
// chain-link screen, a run of yellow/black barrier tape and loose spray
// squiggles (original strokes, no lettering). All of it is flush skin.
function pierDressing(b, f, h, side, seed) {
  // Chain-link screen in the middle third of the face, clear of the end
  // shutters and the upper print.
  const sw = Math.min(3.2, f.width * 0.34), sh = Math.min(1.5, h * 0.4);
  const cx = (side < 2 ? 1 : -1) * Math.min(f.width * 0.16, 1.4), x0 = cx - sw / 2, x1 = cx + sw / 2, y0 = 0.34, y1 = y0 + sh;
  for (const [ax, ay, bx, by] of [[x0, y0, x1, y0], [x0, y1, x1, y1], [x0, y0, x0, y1], [x1, y0, x1, y1]])
    faceStrip(b, f, 'metal', '#4a5257', ax, ay, bx, by, 0.06, 0.02);
  for (let k = -1; k <= 1; k += 2) {
    const lo = k > 0 ? x0 + y0 : x0 - y1, hi = k > 0 ? x1 + y1 : x1 - y0;
    for (let c = lo + 0.11; c < hi; c += 0.17) {
      const seg = clipDiagonal(k, c, x0, x1, y0, y1);
      if (seg) faceStrip(b, f, 'metal', '#9aa3a6', seg[0][0], seg[0][1], seg[1][0], seg[1][1], 0.014, 0.014);
    }
  }
  // Barrier tape: sags across the screen and wraps toward the near end.
  const ta = [x0 - 0.5, y1 - 0.25], tb = [x1 + 0.7, y0 + 0.9];
  const n = Math.max(6, Math.round(Math.hypot(tb[0] - ta[0], tb[1] - ta[1]) / 0.32));
  for (let i = 0; i < n; i++) {
    const u0 = i / n, u1 = (i + 1) / n, sag = u => -0.22 * Math.sin(u * Math.PI);
    faceStrip(b, f, 'metal', i % 2 ? '#22262a' : '#f7c51e',
      ta[0] + (tb[0] - ta[0]) * u0, ta[1] + (tb[1] - ta[1]) * u0 + sag(u0),
      ta[0] + (tb[0] - ta[0]) * u1, ta[1] + (tb[1] - ta[1]) * u1 + sag(u1), 0.11, 0.024);
  }
  // Spray squiggles low on the far side of the screen.
  const gx = -Math.sign(cx || 1) * Math.min(0.95, f.width * 0.13);
  for (let t = 0; t < 2; t++) {
    const color = SPRAY[(seed + side + t * 2) % SPRAY.length], base = 0.55 + t * 0.5, x = gx + (t - 0.5) * 0.5;
    let prev = null;
    for (let i = 0; i <= 10; i++) {
      const u = i / 10, pt = [x - 0.4 + u * 0.8, base + 0.22 * Math.sin(u * 9 + seed + t) + 0.1 * Math.cos(u * 23 + t)];
      if (prev) {
        faceStrip(b, f, 'metal', '#f4f1e6', prev[0], prev[1], pt[0], pt[1], 0.17, 0.010 + t * 0.006);
        faceStrip(b, f, 'metal', color, prev[0], prev[1], pt[0], pt[1], 0.10, 0.013 + t * 0.006);
      }
      prev = pt;
    }
    faceStrip(b, f, 'metal', '#f4f1e6', x - 0.45, base - 0.28, x + 0.38, base - 0.2, 0.03, 0.02);
  }
}

// Four existing masonry abutments carry the two market spans. A punched
// casting turns the corner stiles into arch springs, backed by the actual
// inkable brick (including inside the aperture). Never cross the lane or
// skin over the fish, electricity notice or tide board on the returns.
function bridgePier(b, wall) {
  const h = wall.y1 - wall.y0, steel = '#365962', copper = '#bd7149';
  const haunch = new THREE.Shape([
    [.04,.20],[1.68,.20],[1.68,.30],[1.16,.43],[.74,.66],
    [.42,1.02],[.19,1.53],[.04,1.53],
  ].map(([x,y]) => new THREE.Vector2(x,-y)));
  haunch.holes.push(new THREE.Path([
    [.23,.37],[.23,.96],[.33,.81],[.62,.51],[.88,.37],
  ].map(([x,y]) => new THREE.Vector2(x,-y))));
  const casting = new THREE.ExtrudeGeometry(haunch, { depth:.027, bevelEnabled:false });
  // Rotate the opposite casting, rather than applying a negative scale:
  // proper winding and normals on both halves of the static merged mesh.
  casting.translate(0,0,-.0135);
  b.scope(wall.id, 'architecture-skin', () => {
    band(b, wall, .135, .22, '#44585c', 'stone', .04);
    band(b, wall, h-.115, .19, steel, 'metal', .052);
    for (let side = 0; side < 4; side++) faceFrame(b, wall, side, f => {
      const broad = !(side % 2);
      faceStrip(b,f,'metal','#ebc387',-.5*f.width+.04,h-.178,.5*f.width-.04,h-.178,.06,.024);
      if (broad) faceStrip(b,f,'metal',copper,-1.96,.315,1.96,.315,.066,.024);
      for (const s of [-1,1]) {
        const edge = -s*f.width/2, x = u => edge+s*u;
        // Stepped stone feet and copper shoes. Bound the wider base to the
        // broad faces so the service shutter on the return stays readable.
        const shoe = broad ? .52 : .16;
        faceStrip(b,f,'stone','#756755',x(.04),.583,x(.04+shoe),.583,.40,.015);
        faceStrip(b,f,'metal',copper,x(.04),.826,x(.04+shoe),.826,.117,.024);
        if (!broad) continue;
        faceStrip(b,f,'stone','#998366',x(.04),1.01,x(.355),1.01,.25,.015);
        const foot = 1.135, spring = h-1.53;
        f.panel('metal',steel,x(.132),(spring+foot)/2,.184,spring-foot);
        b.add('metal',casting,steel,f.at(edge,h,.012),[1,1,1],[0, f.yaw + (s > 0 ? 0 : Math.PI), 0]);
        // Folded lip traces the curved edge without filling the open web.
        const rim = new THREE.ShapeGeometry(new THREE.Shape([
          [.19,1.53],[.42,1.02],[.74,.66],[1.16,.43],[1.68,.30],
          [1.68,.205],[1.12,.344],[.68,.585],[.34,.967],[.09,1.53],
        ].map(([u,v]) => new THREE.Vector2(x(u), h-v))));
        b.add('metal', rim, copper, f.at(0,0,.031), [1,1,1], [0,f.yaw,0]);
        rim.dispose();
      }
    });
  });
  casting.dispose();
}

// Coping, base course and closed joints for the rounded walls. The arc's
// straight pieces leave open wedges on their outer side, and the octagon had
// no edge at all. Flat strips keep the broad face inkable; nothing exceeds the
// structural-skin allowance or changes the solids behind it.
function roundWallJoinery(b, wall, tide) {
  const { kind, center: [cx, cz] } = wall.shape;
  if (wall.walkable || (kind !== 'arc' && kind !== 'octagon')) return;
  const p = b.palette, { y0, y1 } = wall;
  // Draw one vertical strip between two plan points, facing right of a -> c.
  const strip = (mat, color, a, c, v0, v1, proud) => {
    const dx = c[0] - a[0], dz = c[1] - a[1], length = Math.hypot(dx, dz), nx = -dz / length, nz = dx / length;
    const yaw = Math.atan2(nx, nz);
    b.add(mat, sheet, color, [(a[0] + c[0]) / 2 + nx * proud, (v0 + v1) / 2, (a[1] + c[1]) / 2 + nz * proud],
      [length, v1 - v0, 1], [0, yaw, 0]);
  };
  const course = (a, c, crown = y1) => {
    strip('stone', p.dark, a, c, y0 + .02, y0 + .17, .012);
    strip('metal', tide ? p.accent : p.metal, a, c, crown - .20, crown - .06, .012);
  };
  b.scope(wall.id, 'architecture-skin', () => {
    if (kind === 'octagon') {
      const { radius } = wall.shape;
      const point = i => { const a = (i + .5) * Math.PI / 4; return [cx + radius * Math.cos(a), cz + radius * Math.sin(a)]; };
      // Diagonal corner slabs sit .10 lower than the four cardinal arms.
      for (let i = 0; i < 8; i++) course(point(i + 1), point(i), i % 2 ? y1 : y1 - .1);
      // The .10 steps between arms and slabs bake almost black. Pale risers
      // soften them; the ones facing away from the sun still read as a line.
      const A = radius * Math.cos(Math.PI / 8), hs = radius * Math.sin(Math.PI / 8);
      for (let q = 0; q < 4; q++) {
        const co = Math.cos(q * Math.PI / 2), si = Math.sin(q * Math.PI / 2), at = (x, z) => [cx + x * co - z * si, cz + x * si + z * co];
        strip('stone', '#fffaf0', at(hs, A), at(hs, hs), y1 - .1, y1, .008);
        strip('stone', '#fffaf0', at(hs, hs), at(A, hs), y1 - .1, y1, .008);
      }
      return;
    }
    const { r, t, a0, a1, n } = wall.shape, step = (a1 - a0) / n * Math.PI / 180;
    const half = (r - t / 2) * Math.tan(Math.abs(step) / 2);
    const corner = (i, radial, along) => {
      const a = a0 * Math.PI / 180 + (i + .5) * step, s = Math.sign(step) * along * half;
      return [cx + radial * Math.cos(a) - s * Math.sin(a), cz + radial * Math.sin(a) + s * Math.cos(a)];
    };
    const inner = r - t / 2, outer = r + t / 2;
    for (let i = 0; i < n; i++) {
      course(corner(i, outer, 1), corner(i, outer, -1));
      course(corner(i, inner, -1), corner(i, inner, 1));
      if (i === n - 1) continue;
      // Stone pier across the open wedge, and its small triangular cap.
      const a = corner(i, outer, 1), c = corner(i + 1, outer, -1), tip = corner(i, inner, 1);
      strip('stone', p.stone, c, a, y0, y1, 0);
      const cap = new THREE.BufferGeometry();
      cap.setAttribute('position', new THREE.Float32BufferAttribute([tip, c, a].flatMap(([x, z]) => [x, y1, z]), 3));
      cap.computeVertexNormals(); b.add('stone', cap, p.stone); cap.dispose();
    }
  });
}

// Narrow architectural joinery belongs to the same real walls as collision and
// ink. The large faces stay uncovered: these are street facades, not more props
// on top of empty platforms. Existing material buckets/print atlas are reused.
function builtSpaceArt(b, layout) {
  const p = b.palette, tide = b.stage.id === 'tidewater';
  for (const wall of layout.map3Architecture?.walls || []) {
    // Rounded walls keep their own octagon/arc faces; rectangular joinery
    // would float off the curve, so they are left as clean paintable surfaces.
    if (wall.shape) { roundWallJoinery(b, wall, tide); continue; }
    if (tide && /_bridge_street_wall_(?:front|rear)$/.test(wall.id)) {
      bridgePier(b, wall);
      continue;
    }
    if (!tide && kelplineFreightWall(wall.id)) {
      const sides = wall.id.endsWith('_return') ? [0, 2] : [1, 3];
      b.scope(wall.id, 'architecture-skin', () =>
        sides.forEach(side => faceFrame(b, wall, side, f => dressFreightFace(b, f, wall))));
      continue;
    }
    // Cover that is not a building facade gets the edge reading the reviewed
    // Splatoon 3 cover has (Eeltail crates, Hammerhead cases, Undertow rims):
    // corner guards, a top cap and, for stacks, the seams between units.
    // All of it is flush skin inside MAP3_ART_SKIN_EPSILON.
    if (wall.style && wall.style !== 'facade') coverSkin(b, wall, tide);
    if (wall.style && wall.style !== 'facade') continue;
    const h = wall.y1 - wall.y0;
    b.scope(wall.id, 'architecture-skin', () => {
      band(b, wall, .12, .18, p.dark, 'stone', .04);
      band(b, wall, h - .09, .14, tide ? p.accent : p.metal, 'metal', .04);
      const longSides = wall.rect[1] - wall.rect[0] >= wall.rect[3] - wall.rect[2] ? [0, 2] : [1, 3];
      for (const side of longSides) faceFrame(b, wall, side, f => {
        if (f.width < 1.2 || h < 1.8) return;
        // Kelpline's two halves carry the same dressing on the same hand.
        const half = tide || wall.id.startsWith('A_') ? side : (side + 2) % 4;
        if (tide && /_inner_market_party_wall$/.test(wall.id) && side === (wall.id.startsWith('A_') ? 1 : 3))
          return civicBays(b, f, true);
        if (!tide && f.width >= 5.5 && h >= 2.8) pierDressing(b, f, h, half, wall.id.length);
        // A few full-height piers establish a building's bays. Their flush
        // projection stays inside MAP3_ART_SKIN_EPSILON and cannot snag actors.
        if (tide) for (let x = -f.width / 2 + .16; x <= f.width / 2 - .15; x += Math.max(3.8, (f.width - .32) / Math.ceil(f.width / 5))) {
          f.panel(tide ? 'stone' : 'metal', tide ? p.warm : p.dark, x, h / 2, .10, h - .32);
        }
        if (h < 3 || f.width < 5) return;
        const end = half < 2 ? -1 : 1, x = end * (f.width / 2 - .80);
        // Closed service shutter, explicitly on a solid face. No doorway or
        // recess is represented as traversable without matching physics.
        f.panel('metal', p.dark, x, 1.05, .78, 1.55);
        for (let y = .47; y < 1.72; y += .25) f.panel('metal', p.metal, x, y, .63, .025);
        f.panel('metal', p.warm, x + .25, 1.02, .045, .18);
        const width = Math.min(2.3, f.width * .23), height = width / 2;
        const tile = tide ? (/market/.test(wall.id) ? 'market' : 'poster') : (/cargo|warehouse/.test(wall.id) ? 'cargo' : 'service');
        // The Tidewater arcade clerestory occupies this band on its own face.
        if (tide && side === arcadeClerestorySide(wall)) return;
        b.decal(tile, f.at(-end * Math.min(1.7, f.width * .15), h - .55 - height / 2, .026), width, height, [0, f.yaw, 0]);
      });
    });
  }
}

/** Build original static MAP3 architecture; never mutates level or collision. */
export function createMap3Art(scene, level, { castShadow = true, quality } = {}) {
  const stage = level?.layout?.map3;
  if (!stage || !MAP3_ART_PALETTES[stage.id]) return null;
  const q = quality ?? G.settings?.quality ?? 'high';
  const tex = acquireTextures(), b = new ArtBuilder(stage, q), group = new THREE.Group();
  group.name = `map3-art:${stage.id}`;
  const base = { vertexColors: true, roughness: 0.84, metalness: 0, color: 0xffffff };
  const materials = {
    stone: new THREE.MeshStandardMaterial({ ...base, map: tex.stone }),
    metal: new THREE.MeshStandardMaterial({ ...base, map: tex.metal, roughness: 0.51, metalness: 0.35 }),
    wood: new THREE.MeshStandardMaterial({ ...base, map: tex.wood, roughness: 0.88 }),
    rubber: new THREE.MeshStandardMaterial({ ...base, roughness: 0.95 }),
    foliage: new THREE.MeshStandardMaterial({ ...base, roughness: 0.93 }),
    canopy: new THREE.MeshStandardMaterial({ ...base, map: tex.stone, side: THREE.DoubleSide, roughness: 0.64 }),
    glass: new THREE.MeshStandardMaterial({ ...base, side: THREE.DoubleSide, roughness: 0.38, transparent: true, opacity: 0.73, depthWrite: false }),
    glow: new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true }),
    signage: new THREE.MeshStandardMaterial({ ...base, map: tex.signage, roughness: 0.86 }),
  };
  try {
    (level.layout.map3Floors || stage.floors).forEach(f => floorArt(b, f));
    supportArt(b, level.layout);
    assemblyArt(b, level.layout);
    (level.layout.map3Obstacles || stage.obstacles).forEach((o, i) => stage.id === 'tidewater' ? tidewaterCover(b, o, i) : kelplineCover(b, o, i));
    builtSpaceArt(b, level.layout);
    if (stage.id === 'tidewater') for (const floor of level.layout.map3Architecture?.floors || []) {
      if (!/_court_(east|west)_terrace$/.test(floor.id)) continue;
      const face = { ...floor, y0: floor.bottom, y1: floor.y };
      b.scope(floor.id, 'civic-terrace-skin', () =>
        faceFrame(b, face, floor.id.startsWith('A_') ? 0 : 2, f => civicBays(b, f, false)));
    }
    if (stage.id === 'tidewater') tidewaterExterior(b); else { drawKelplineStructure(b, level.layout); kelplineExterior(b); drawFreightYard(b); }
    if (stage.id === 'tidewater') dressTidewaterLife(b, level.layout); else dressKelplineLife(b, level.layout);
    b.finish(group, materials, castShadow); scene.add(group);
  } catch (error) {
    for (const parts of b.buckets.values()) parts.forEach(g => g.dispose());
    Object.values(materials).forEach(m => m.dispose()); releaseTextures(); throw error;
  }
  const stats = { draws: group.children.length, triangles: group.children.reduce((sum, m) => sum + m.geometry.index.count / 3, 0), parts: b.records.reduce((sum, r) => sum + r.parts, 0) };
  group.userData.map3Art.stats = stats;
  let disposed = false;
  return { group, stats, dispose() {
    if (disposed) return; disposed = true; group.removeFromParent();
    group.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    Object.values(materials).forEach(m => m.dispose()); releaseTextures();
  } };
}

// These additions have real runtime colliders. Every assembly is anchored inside
// one existing cover footprint; the low seat top retains a broad standing area.
// Roof strips, hard planters and utility crowns use the same part bounds below
// for both art and collision, rather than depending on invisible ad-hoc volumes.
export function map3ArtAssemblies(layout) {
  const stage = layout?.map3; if (!stage || !MAP3_ART_PALETTES[stage.id]) return [];
  const out = [], p = MAP3_ART_PALETTES[stage.id];
  for (const o of layout.map3Obstacles || stage.obstacles) {
    const [x0, x1, z0, z1] = o.rect, w = x1 - x0, d = z1 - z0, x = (x0 + x1) / 2, z = (z0 + z1) / 2, y = o.y1;
    const family = /sea_lip/.test(o.id) ? 'arch-rail' : stage.id === 'tidewater'
      ? /market_screen|civic_screen|arrival_screen/.test(o.id) ? 'vendor' : /terrace_screen/.test(o.id) ? 'crates' : /court_cover|bridge_cover|mid_screen/.test(o.id) ? 'planter' : /east_screen/.test(o.id) ? 'machine' : null
      : /kiosk/.test(o.id) ? 'terminal-kiosk' : /cargo|stack/.test(o.id) ? 'crates' : /service_cover|ferry_cover|bridge_edge/.test(o.id) ? 'machine' : null;
    if (!family) continue;
    const a = { id: `${o.id}:${family}`, owner: o.id, family, parts: [], source: o };
    const teamSign = o.id.startsWith('B_') ? -1 : 1;
    const part = (kind, center, size, color, extra = {}) => {
      const min = center.map((v, i) => v - size[i] / 2), max = center.map((v, i) => v + size[i] / 2);
      a.parts.push({ kind, center, size, min, max, color, ...extra });
    };
    if (family === 'vendor' || family === 'terminal-kiosk') {
      const fabricColor = /market_screen/.test(o.id) ? '#c6553a' : /civic_screen/.test(o.id) ? '#37897f' : '#d9a243';
      const rise = Math.min(w * 0.18, 0.85), lift = family === 'vendor' ? 0.85 : 1.15, count = 8, width = w - 0.18, depth = d - 0.16;
      for (let i = 0; i < count; i++) {
        const left = x - width / 2 + i * width / count, right = left + width / count;
        const yl = y + lift + Math.sin(i / count * Math.PI) * rise, yr = y + lift + Math.sin((i + 1) / count * Math.PI) * rise;
        const height = Math.abs(yr - yl) + 0.16;
        part('roof-strip', [(left + right) / 2, (yl + yr) / 2, z], [right - left + 0.065, height, depth], family === 'vendor' ? i % 2 ? p.stone : fabricColor : p.glass, { left, right, yl, yr, clear: family === 'terminal-kiosk' });
      }
      for (const xx of [x0 + 0.18, x1 - 0.18]) for (const zz of [z0 + 0.18, z1 - 0.18]) part('post', [xx, y + lift / 2, zz], [0.17, lift + 0.05, 0.17], p.dark);
      part('sign', [x, y + lift * 0.62, teamSign > 0 ? z1 - 0.08 : z0 + 0.08], [Math.max(0.5, w - 0.58), 0.42, 0.12], p.accent, { front: teamSign });
    } else if (family === 'planter') {
      const sign = o.id.startsWith('B_') ? -1 : 1, depth = Math.min(0.6, d * 0.36), zz = z + sign * (d / 2 - depth / 2 - 0.19);
      part('planter-bed', [x, y + 0.16, zz], [w - 0.5, 0.32, depth], p.accent);
      part('foliage', [x, y + 0.48, zz], [w - 0.62, 0.37, depth - 0.1], p.leaf);
    } else if (family === 'crates') {
      const ww = Math.min(w * 0.43, 1.9), dd = Math.min(d * 0.63, 2.1);
      for (const dir of [-1, 1]) part('crate', [x + dir * teamSign * w * 0.23, y + (dir > 0 ? 0.38 : 0.58), z], [ww, dir > 0 ? 0.76 : 1.16, dd], dir > 0 ? p.warm : p.accent);
    } else if (family === 'machine') {
      // Covered service streets have a 3.0 WU ceiling. A 0.68-WU crown
      // fits the 1.8-WU low body; upper equipment uses the same scale.
      const radius = Math.min(w * 0.20, d * 0.30, 0.64), height = 0.66;
      for (const dir of [-1, 1]) part('fan', [x + dir * w * 0.22, y + height / 2, z], [radius * 2, height, radius * 2], dir > 0 ? p.metal : p.accent);
      part('service-box', [x, y + 0.22, z + (o.id.startsWith('central_') ? 0 : teamSign * d * 0.28)], [Math.min(w * 0.45, 1.5), 0.44, Math.min(0.45, d * 0.2)], p.dark);
    } else {
      const longZ = d > w, length = Math.max(w, d) - 0.24, radius = 0.055, segments = 8;
      for (let i = 0; i < segments; i++) {
        const t0 = i / segments, t1 = (i + 1) / segments;
        const l0 = -length / 2 + t0 * length, l1 = -length / 2 + t1 * length;
        const yl = y + 0.10 + Math.sin(t0 * Math.PI) * 1.65, yr = y + 0.10 + Math.sin(t1 * Math.PI) * 1.65;
        const a0 = [x + (longZ ? 0 : l0), yl, z + (longZ ? l0 : 0)], a1 = [x + (longZ ? 0 : l1), yr, z + (longZ ? l1 : 0)];
        part('arch-rod', a0.map((v, k) => (v + a1[k]) / 2), a0.map((v, k) => Math.abs(v - a1[k]) + radius * 2), p.accent, { a0, a1, radius, rail: true });
        if (i > 0 && i % 2 === 0) part('post', [a0[0], (y + yl) / 2, a0[2]], [0.09, yl - y, 0.09], p.metal, { rail: true });
      }
    }
    out.push(a);
  }
  return out.concat(bridgeAssemblies(stage));
}
export function map3ArtColliders(layout) {
  return [...pierColliders(layout), ...map3ArtAssemblies(layout).flatMap(a => a.parts.map((p, index) => ({
    min: [...p.min], max: [...p.max], roof: true, rail: !!p.rail, ...(p.obb || {}),
    map3ArtSupport: `${a.id}:${index}`, map3ArtOwner: p.owner || a.owner, map3ArtKind: a.family,
  })))];
}
// Register the glazing hardware to each existing collision strip. Reuse
// metal and glass batches: no extra material, lighting or per-frame work.
function kioskCanopy(b, p, source) {
  const { dark, metal, trim } = b.palette, z = p.center[2], d = p.size[2];
  const [x0, x1] = source.rect, mid = (x0 + x1) / 2;
  const accent = /boarding/.test(source.id) ? trim : '#ed744b';
  for (const dir of [-1, 1]) {
    // Outer fascia and two recessed steel arches under the glazed bays.
    const edge = z + dir * (d / 2 - 0.05), inner = z + dir * d / 6;
    b.beam('metal', dark, [p.left, p.yl, edge], [p.right, p.yr, edge], 0.20, 0.14);
    b.beam('metal', metal, [p.left, p.yl, inner], [p.right, p.yr, inner], 0.17, 0.10);
  }
  // Cap only the outer eaves and the crest. Each joint has a single owner.
  if (p.left - x0 < 0.12) b.box('metal', accent, p.left, p.yl, z, 0.13, 0.21, d);
  if (x1 - p.right < 0.12) b.box('metal', accent, p.right, p.yr, z, 0.13, 0.21, d);
  if (Math.abs(p.left - mid) < 1e-5) b.box('metal', dark, mid, p.yl, z, 0.13, 0.18, d);
}

function assemblyArt(b, layout) {
  const palette = b.palette;
  for (const a of map3ArtAssemblies(layout)) {
    const o = a.source;
    for (const [partIndex, p] of a.parts.entries()) {
      b.scope(`${a.id}:${partIndex}`, 'assembly-part', () => {
        const [x, y, z] = p.center, [w, h, d] = p.size;
        if (a.family === 'planter' && /_mid_screen$/.test(o.id)) {
          washstandPlanter(b, p);
        } else if (a.family === 'terminal-portal') {
          drawKelplinePortalMember(b, p);
        } else if (a.family === 'market-bridge') {
          marketArchRib(b, p);
        } else if (p.kind === 'portal-beam') {
          b.add('metal', box, p.color, p.center, p.obb.size, [0, p.obb.rotY * Math.PI / 180, 0]);
        } else if (p.kind === 'roof-strip') {
          const length = Math.hypot(p.right - p.left, p.yr - p.yl), angle = Math.atan2(p.yr - p.yl, p.right - p.left);
          b.add(p.clear ? 'glass' : 'canopy', box, p.color, p.center, [length, 0.12, d], [0, 0, angle]);
          if (a.family === 'terminal-kiosk') kioskCanopy(b, p, o);
          else for (const dz of [-d / 2 + 0.025, d / 2 - 0.025]) b.beam('metal', palette.dark, [p.left, p.yl, z + dz], [p.right, p.yr, z + dz], 0.07, 0.07);
        } else if (p.kind === 'post' && a.family === 'terminal-kiosk') {
          b.box('metal', p.color, x, y, z, w, h, d);
          b.box('metal', palette.metal, x, p.min[1] + 0.15, z, w + 0.04, 0.30, d + 0.04);
          b.box('metal', palette.warm, x, p.max[1] - 0.12, z, w + 0.03, 0.17, d + 0.03);
        } else if (p.kind === 'post') b.cylinder('metal', p.color, x, y, z, w / 2, h);
        else if (p.kind === 'arch-rod') b.beam('metal', p.color, p.a0, p.a1, p.radius * 1.5, p.radius * 1.5);
        else if (p.kind === 'foliage') {
          // Layered, oblique leaves replace the evenly spaced bead-like balls.
          // Every stem/leaf remains inside the existing non-inkable crown.
          for (let i = 0; i < 7; i++) {
            const xx = x + (i / 6 - 0.5) * w * 0.78;
            const yy = p.min[1] + h * (0.51 + (i % 3) * 0.04);
            b.beam('foliage', '#536d49', [xx, p.min[1] + 0.025, z], [xx, yy, z], 0.028);
            for (let k = 0; k < 3; k++) {
              const a = i * 1.7 + k * 2.1, r = Math.min(w * 0.048, d * 0.24);
              b.add('foliage', leafCluster, ['#698457', '#88996b', '#a6ad7d'][(i + k) % 3],
                [xx + Math.cos(a) * r * 0.25, yy, z + Math.sin(a) * d * 0.10],
                [r, h * 0.30, d * 0.16], [0, a, 0.28 * Math.sin(a)]);
            }
          }
        } else if (p.kind === 'fan') {
          b.cylinder('metal', palette.dark, x, p.min[1] + 0.08, z, w / 2, 0.16);
          b.cylinder('metal', p.color, x, y + 0.01, z, w * 0.43, h * 0.8);
          b.cylinder('metal', palette.dark, x, p.max[1] - 0.035, z, w * 0.41, 0.055);
          for (let k = 0; k < 6; k++) b.box('metal', palette.metal, x, p.max[1] - 0.012, z, w * 0.74, 0.02, 0.045, k * Math.PI / 6);
        } else {
          b.chamfer(p.kind === 'crate' ? 'wood' : 'metal', p.color, x, y, z, w, h, d, Math.min(0.12, d / 4));
          if (p.kind === 'crate') {
            for (const dz of [-d / 2 + 0.015, d / 2 - 0.015]) {
              for (const yy of [p.min[1] + 0.12, p.max[1] - 0.12]) b.box('wood', palette.dark, x, yy, z + dz, w - 0.10, 0.10, 0.018);
              b.beam('wood', palette.stone, [p.min[0] + 0.12, p.min[1] + 0.2, z + dz], [p.max[0] - 0.12, p.max[1] - 0.2, z + dz], 0.07, 0.018);
            }
          }
          if (p.kind === 'sign' && a.family !== 'terminal-kiosk') for (let i = -3; i <= 3; i++) b.box('metal', palette.stone, x + i * Math.min(0.25, w / 9), y + Math.sin(i) * 0.025, (p.front > 0 ? p.max[2] - 0.004 : p.min[2] + 0.004), 0.12, i % 2 ? 0.19 : 0.13, 0.012);
        }
      });
    }
    if (!a.source) continue;
    // High contrast visual functions occupy limited existing-face panels. The
    // remaining broad neutral faces retain their original ink/standing model.
    b.scope(o.id, 'obstacle-skin', () => {
      if (a.family === 'vendor' || a.family === 'terminal-kiosk') {
        for (const side of [0, 2]) faceFrame(b, o, side, f => {
          f.panel('metal', palette.dark, 0, f.height * 0.65, f.width - 0.65, Math.min(0.8, f.height * 0.25));
          // Avoid coincident metal and window planes. Keep mullions clear
          // of the kiosk timetable and route map printed on each side pane.
          if (a.family === 'terminal-kiosk') {
            for (const k of [-1, 0, 1]) b.box('metal', palette.metal, ...f.at(k * f.width * 0.35, f.height * 0.65, 0.024), 0.06, f.height * 0.26, 0.013, f.yaw);
          } else {
            for (let k = -1; k <= 1; k++) f.panel('metal', palette.metal, k * f.width * 0.22, f.height * 0.65, 0.055, Math.min(0.82, f.height * 0.26));
          }
          f.panel('wood', palette.warm, 0, f.height * 0.49, f.width - 0.45, 0.15);
        });
      } else if (a.family === 'crates' || a.family === 'machine') {
        // Use the same face ownership as the level, including the half-turn
        // on team B. Leave a printable panel between the actual fasteners:
        // horizontal planks and vent louvers otherwise cut through the ink.
        const prints = b.stage.id === 'kelpline' && layout.single.find(def => def.tag === o.id)?.mural;
        for (let side = 0; side < 4; side++) faceFrame(b, o, side, f => {
          const print = prints && prints.find(({n}) => n[0]*Math.sin(f.yaw) + n[2]*Math.cos(f.yaw) > .99);
          if (a.family === 'crates') {
            for (let y = .45; y < f.height - .3; y += .5) {
              if (print && (print.id === 10 || y < 1.2)) continue;
              f.panel('wood', palette.warm, 0, y, f.width - .42, .12);
            }
          } else {
            const x = print ? -f.width / 2 + 1.25 : 0;
            const w = print ? .56 : Math.min(1.4, f.width - .55);
            for (let k = 0; k < 5; k++) f.panel('metal', palette.dark, x, f.height * .42 + k * .12, w, .06);
          }
        });
      }
    });
  }
}

// A connected off-limits working waterfront gives every exterior bridge and
// pavilion a destination. The central arch remains over a real water channel;
// its abutments join side branches of the long quay and an outer building row.
function waterfrontQuays(b) {
  const p = b.palette, tide = b.stage.id === 'tidewater';
  for (const sign of [-1, 1]) b.scope(`waterfront-quay-${sign}`, 'exterior', () => {
    const x = sign * (tide ? 49 : 55), top = tide ? 1.4 : 2.5, width = tide ? 9 : 17;
    b.box('stone', p.stone, x, top - 2.6, 0, width, 5.2, 158);
    b.box('stone', p.metal, x, top - 0.12, 0, width + 0.04, 0.24, 158);
    // Repeated quay bollards, coping and timber seating tie the separate bays.
    const inner = x - sign * (width / 2 - 0.18);
    for (let z = -75; z <= 75; z += 7.5) {
      b.cylinder('metal', p.dark, inner, top + 0.28, z, 0.11, 0.56);
      b.cylinder('metal', p.warm, inner, top + 0.58, z, 0.17, 0.12);
    }
    if (tide) {
      for (const z of [-22.8, 13.5]) b.box('stone', p.stone, sign * 60, 0.5, sign * z, 22, 2.0, 5.6);
      b.box('stone', p.stone, sign * 73, -0.4, 0, 18, 3.6, 158);
    } else b.box('stone', p.stone, sign * 74, 0.5, 0, 22, 4.0, 158);
    drawWaterfrontRow(b, sign, tide ? 67 : 70, top);
    if (tide) for (const z of [-65, -15, 35]) exteriorPlanter(b, sign * 64.8, top, z, 2.6, 2.3);
  });
}

// Playable bridge architecture is sparse and intentionally leaves its end
// mouths and authored drops open. Nothing is suspended below the actual deck.
function bridgeAssemblies(stage) {
  const p = MAP3_ART_PALETTES[stage.id], result = [];
  function member(a, kind, a0, a1, width, color, owner, rail = false) {
    const center = a0.map((v, i) => (v + a1[i]) / 2), size = a0.map((v, i) => Math.abs(v - a1[i]) + width);
    const part = { kind, center, size, a0, a1, radius: width / 2, color, owner, rail,
      min: center.map((v, i) => v - size[i] / 2), max: center.map((v, i) => v + size[i] / 2) };
    if (kind === 'portal-beam') {
      const dx = a1[0] - a0[0], dz = a1[2] - a0[2], length = Math.hypot(dx, dz), angle = Math.atan2(dx, dz);
      const ex = Math.abs(Math.sin(angle)) * length / 2 + Math.abs(Math.cos(angle)) * width / 2;
      const ez = Math.abs(Math.cos(angle)) * length / 2 + Math.abs(Math.sin(angle)) * width / 2;
      part.min = [center[0] - ex, center[1] - width / 2, center[2] - ez]; part.max = [center[0] + ex, center[1] + width / 2, center[2] + ez];
      part.obb = { obox: true, center: [...center], size: [width, width, length], rotY: angle * 180 / Math.PI };
    }
    a.parts.push(part);
  }
  if (stage.id === 'tidewater') {
    for (const f of stage.floors.filter(f => /_market_bridge$/.test(f.id))) {
      const a = { id: `${f.id}:tied-arches`, owner: f.id, family: 'market-bridge', parts: [] }, [x0, x1, z0, z1] = f.rect;
      const left = x0 + 0.3, right = x1 - 0.3, segments = 12;
      for (const z of [z0 + 0.3, z1 - 0.3]) {
        for (const x of [left, right]) member(a, 'post', [x, f.y + 0.09, z], [x, f.y + 0.65, z], 0.17, p.dark, f.id);
        for (let i = 0; i < segments; i++) {
          const t0 = i / segments, t1 = (i + 1) / segments;
          const a0 = [left + t0 * (right - left), f.y + 0.65 + Math.sin(t0 * Math.PI) * 2.35, z];
          const a1 = [left + t1 * (right - left), f.y + 0.65 + Math.sin(t1 * Math.PI) * 2.35, z];
          member(a, 'arch-rod', a0, a1, 0.15, p.accent, f.id);
          a.parts[a.parts.length - 1].insetCap = i % 2 === (f.id.startsWith('A_') ? 0 : 1);
          if (i === 3 || i === 9) member(a, 'arch-rod', [a0[0], f.y + 1.20, z], a0, 0.045, p.metal, f.id, true);
        }
      }
      result.push(a);
    }
  } else {
    const a = { id: 'central-transfer-portals', owner: 'central_service', family: 'terminal-portal', parts: [] };
    // v5: the bridge and its edge shelters are gone; the gantry now stands on
    // the open low plaza either side of the island, clear of both island ramps,
    // the zones and every route, and spans the island at the same height.
    const supports = [[9, 1.5], [-9, 1.5], [9, -1.5], [-9, -1.5]], top = 13.0;
    for (const [x, z] of supports) member(a, 'post', [x, .18, z], [x, top, z], 0.32, p.dark, 'central_service');
    for (const [i, j] of [[0, 1], [2, 3]]) member(a, 'portal-beam', [supports[i][0], top, supports[i][1]], [supports[j][0], top, supports[j][1]], 0.48, p.accent, 'central_service');
    for (const [i, j] of [[0, 2], [1, 3]]) member(a, 'portal-beam', [supports[i][0], top, supports[i][1]], [supports[j][0], top, supports[j][1]], 0.24, p.warm, 'central_service');
    result.push(a);
  }
  return result;
}
