// Practice Range — set dressing (PropKit placements, never mirrored). Everything here is static dressing merged into the
// PropKit's per-material meshes: flood masts, perimeter rails, a few benches and planters for the hub. The interactive
// pieces (action pads, dummies, signage boards) are the session's own meshes (runtime/), not props.
//
// Rules: nothing stands on a test floor (C paint floor, lane, gallery, rings), props sit on frames / the hub edges only.
import { X, Z, NORTH_FACE_Z, HALL, WALL_ART, ZONES, ZONE_ORDER, SWIM } from './zones.mjs';

const P = Math.PI;
const ALONG_Z = -P / 2;                 // rotY that turns a prop's local +X onto world +Z

export function register(D, H) {
  // Architectural dressing is deliberately visual only: the existing range slabs and rails remain the
  // authoritative collision and paint geometry. The high roof leaves the firing lanes unobstructed.
  D.range_hall = {
    desc: 'Practice Range: training hall shell — painted wall base, zone cornices, clerestory windows, amber roof trusses, roof lights, ducts.',
    params: {}, variants: 1, mount: 'ground',
    build(B) {
      const wall = '#c9ccca', dark = '#2a303b', deep = '#1f242d', amber = '#f5b82e', galv = '#8d979e', window = '#bfe2f7', lamp = '#fff6e4';
      const { west, east, north, south, roof } = HALL, midX = (west + east) / 2, midZ = (south + north) / 2, lenZ = north - south, lenX = east - west;
      // ---- side walls. The zone panels (runtime/signage.mjs) hang between y 1.7 and 7.1.
      for (const [x, s] of [[west, 1], [east, -1]]) {
        const zones = WALL_ART.filter((a) => a.wall === (s > 0 ? 'west' : 'east'));
        B.box('paint~ns', wall, 0.3, roof + 0.25, lenZ, x - s * 0.15, roof / 2 + 0.125, midZ);
        B.box('paint~ns', dark, 0.12, 0.5, lenZ, x + s * 0.06, 1.42, midZ);
        for (const a of zones) {
          const mid = (a.from + a.to) / 2, len = a.to - a.from;
          B.box('paint~ns', ZONES[a.zone].accent, 0.26, 0.34, len, x + s * 0.13, a.y[1] + 0.17, mid);
          // clerestory: a dark frame with one pane per bay
          B.box('paint~ns', dark, 0.16, 2.3, len, x + s * 0.08, 8.95, mid);
          const n = Math.round(len / 4);
          for (let i = 0; i < n; i++) B.box('glow', window, 0.04, 1.7, len / n - 0.35, x + s * 0.18, 8.95, a.from + (i + 0.5) * (len / n), { glow: 1.45 });
        }
        // columns stand on the zone boundaries, so no panel is cut by one
        for (const z of [south + 0.2, 0.5, s > 0 ? 33.5 : 21.5, north - 0.2]) {
          B.box('paint~ns', dark, 0.5, roof, 0.7, x + s * 0.25, roof / 2, z);
          for (let i = 0; i < 4; i++) B.box('paint~ns', i % 2 ? deep : amber, 0.52, 0.22, 0.72, x + s * 0.25, 1.5 + i * 0.22, z);
        }
        // crane rail and a round duct below the roof
        B.box('paint~ns', amber, 0.34, 0.42, lenZ, x + s * 0.4, 10.55, midZ);
        B.cyl('metal~ns~roof', galv, 0.5, lenZ - 2, x + s * 2.6, 10.6, midZ, { rx: P / 2, seg: 14 });
        for (let z = south + 4; z < north; z += 6) B.cyl('metal~ns~roof', dark, 0.55, 0.16, x + s * 2.6, 10.6, z, { rx: P / 2, seg: 14 });
      }
      // ---- north wall: dark, with an amber rail; the lab emblem hangs over the lane
      B.box('paint~ns', dark, lenX, roof + 0.25, 0.3, midX, roof / 2 + 0.125, north + 0.15);
      B.box('paint~ns', amber, lenX, 0.3, 0.3, midX, 10.55, north - 0.15);
      for (const x of [-27, -21.5, 17.5, 23, 28.5]) B.box('glow', window, 4.4, 1.7, 0.05, x, 8.95, north - 0.05, { glow: 1.45 });
      for (const x of [-32, -16.6, 12.6, 33.4]) B.box('paint~ns', deep, 0.6, roof, 0.4, x, roof / 2, north - 0.2);
      // ---- roof: dark deck, long roof lights, amber box trusses, two lines of lamps per bay. Everything overhead
      // goes into '~roof' meshes, which install.mjs hides while the camera is above them (the map view).
      B.box('paint~ns~roof', deep, lenX + 0.6, 0.35, lenZ + 0.4, midX, roof + 0.35, midZ);
      for (const x of [-26.5, -2, 23]) {
        B.box('paint~ns~roof', '#4a5361', 5.2, 0.2, lenZ - 3, x, roof + 0.1, midZ);
        for (let z = south + 4.5; z < north - 1; z += 6) B.box('glow~ns~roof', '#e6f3fb', 4.6, 0.06, 5.5, x, roof - 0.03, z, { glow: 1.75 });
      }
      for (let z = south + 1.5; z <= north - 1; z += 12) {
        for (const y of [roof - 0.25, roof - 1.45]) for (const dz of [-0.35, 0.35]) B.box('paint~ns~roof', amber, lenX - 1, 0.16, 0.16, midX, y, z + dz);
        const n = 28, w = (lenX - 1) / n, L = Math.hypot(w, 1.2), a = Math.atan2(1.2, w);
        for (let i = 0; i < n; i++) for (const dz of [-0.35, 0.35]) B.cyl('paint~ns~roof', amber, 0.06, L, west + 0.5 + (i + 0.5) * w, roof - 0.85, z + dz, { rz: P / 2 + (i % 2 ? a : -a), seg: 4, open: true });   // 8 triangles a bar
      }
      for (let z = south + 7.5; z <= north - 1; z += 6) for (const x of [-32, -14.2, 10.2, 30]) {
        for (const dx of [-1.6, 1.6]) B.box('metal~ns~roof', dark, 0.04, 1.2, 0.04, x + dx, roof - 0.7, z);
        B.box('metal~ns~roof', dark, 4.2, 0.16, 0.42, x, roof - 1.35, z);
        B.box('glow~ns~roof', lamp, 4.0, 0.05, 0.3, x, roof - 1.45, z, { glow: 2.4 });
      }
      // ---- zone borders: a painted edge line on the rubber frames, just outside the test floors
      for (const id of ZONE_ORDER) {
        const [x0, x1, z0, z1] = ZONES[id].rect, c = ZONES[id].accent, side = id === 'gallery' || id === 'bomb' ? -1 : 1, t = 0.16, y = 0.006, h = 0.012;
        if (id === 'lane' || side < 0) { const x = side < 0 ? x0 - t / 2 : x1 + t / 2; B.box('paint~ns', c, t, h, z1 - z0, x, y, (z0 + z1) / 2); continue; }
        for (const x of [x0 - t / 2, x1 + t / 2]) B.box('paint~ns', c, t, h, z1 - z0 + t * 2, x, y, (z0 + z1) / 2);
        for (const z of [z0 - t / 2, z1 + t / 2]) if (z < north - 1) B.box('paint~ns', c, x1 - x0, h, t, (x0 + x1) / 2, y, z);
      }
    },
  };
  // ---- a steel truss gantry spanning a zone entrance (pos = left foot, runs along local +X for `length`)
  D.range_gantry = {
    desc: 'Practice Range: painted steel box-truss gantry on two square legs (along +X), zone colour band on the beam.',
    params: { length: 'm (6)', height: 'm (4.2)', color: 'band colour' }, variants: 1, mount: 'ground',
    build(B, o) {
      const L = o.length ?? 6, Ht = o.height ?? 4.2, band = o.color ?? '#3f6f9a', steel = '#2f3643', dark = '#1f242d';
      for (const x of [0, L]) {
        B.box('metal', steel, 0.32, Ht, 0.32, x, Ht / 2, 0, { r: 0.03 });
        B.box('paint', dark, 0.5, 0.12, 0.5, x, 0.06, 0, { r: 0.02 });
      }
      // box truss: two chords + diagonal lacing on each face
      for (const y of [Ht - 0.05, Ht - 0.75]) for (const z of [-0.2, 0.2]) B.box('metal', steel, L, 0.08, 0.08, L / 2, y, z, { r: 0.012 });
      const n = Math.max(2, Math.round(L / 0.8));
      for (let i = 0; i < n; i++) {
        const x0 = (i / n) * L, x1 = ((i + 1) / n) * L, len = Math.hypot(x1 - x0, 0.7), a = Math.atan2(0.7, x1 - x0) * (i % 2 ? 1 : -1);
        for (const z of [-0.2, 0.2]) B.box('metal', steel, len, 0.045, 0.045, (x0 + x1) / 2, Ht - 0.4, z, { rz: a, r: 0.008 });
      }
      B.box('paint', band, L - 0.4, 0.42, 0.06, L / 2, Ht - 0.4, 0.27, { r: 0.02 });
      B.box('paint', band, L - 0.4, 0.42, 0.06, L / 2, Ht - 0.4, -0.27, { r: 0.02 });
      B.col(-0.16, 0, -0.16, 0.16, Ht, 0.16); B.col(L - 0.16, 0, -0.16, L + 0.16, Ht, 0.16);
    },
  };
}

const rails = [];
const railRun = (x, y, z0, z1, rotY) => { for (let z = z0; z < z1 - 0.5; z += 12) rails.push({ type: 'railing', pos: [x, y, rotY === ALONG_Z ? z : z1 - (z - z0)], rotY, sharedStart: z > z0, length: Math.min(12, z1 - z), height: 1.0, color: 'railing', mirror: false }); };
railRun(X.west + 0.3, 1.2, Z.south + 0.6, NORTH_FACE_Z, ALONG_Z);
railRun(X.east - 0.3, 1.2, Z.south + 0.6, NORTH_FACE_Z, ALONG_Z);
for (const [x0, x1] of [[X.west + 0.6, X.f1[1]], [X.f2[0], X.east - 0.6]]) {
  for (let x = x0; x < x1 - 0.5; x += 12) rails.push({ type: 'railing', pos: [x, 1.2, Z.south + 0.3], rotY: 0, sharedStart: x > x0, length: Math.min(12, x1 - x), height: 1.0, color: 'railing', mirror: false });
}

export const PLACEMENTS = [
  { type: 'range_hall', pos: [0, 0, 0], mirror: false },
  ...rails,
  // flood masts frame the firing line and the far corners (heads face the zones they light)
  { type: 'lightpole', pos: [-16.5, 0, -14.2], rotY: P * 0.75, height: 9, variant: 0, mirror: false },
  { type: 'lightpole', pos: [12.5, 0, -16.5], rotY: -P * 0.75, height: 9, variant: 0, mirror: false },
  // the firing-line gantry spans both lanes (its signs are SIGNS boards hanging under the beam)
  { type: 'range_gantry', pos: [-16.5, 0, -0.62], rotY: 0, length: 29, height: 5.2, color: '#f5b82e', mirror: false },
  { type: 'lightpole', pos: [-16.5, 0, 33.5], rotY: P * 0.5, height: 9, variant: 1, mirror: false },
  { type: 'lightpole', pos: [12.5, 0, 21.5], rotY: -P * 0.5, height: 9, variant: 1, mirror: false },
  // entrance gantries (zone colour bands; the signs on them are session signage)
  { type: 'range_gantry', pos: [-16.5, 0, -9.5], rotY: ALONG_Z, length: 5, height: 4.0, color: ZONES.squid.accent, mirror: false },
  { type: 'range_gantry', pos: [12.5, 0, -14], rotY: ALONG_Z, length: 6, height: 4.0, color: ZONES.paint.accent, mirror: false },
  // hub furniture against the lab building: a break corner on one side, stores on the other
  { type: 'vending', pos: [-10.0, 0, -19.45], rotY: 0, variant: 0, mirror: false },
  { type: 'vending', pos: [-8.9, 0, -19.45], rotY: 0, variant: 1, mirror: false },
  { type: 'crates', pos: [6.9, 0, -19.1], rotY: 0.2, variant: 1, seed: 4, mirror: false },
  // the swim island is a planted bed
  ...[[-28.6, -7.2, 1.15], [-26.4, -9.0, 1.4], [-24.6, -7.0, 1.0], [-28.3, -12.4, 1.3], [-24.8, -12.9, 1.2]].map(([x, z, scale], i) => ({ type: 'bush', pos: [x, SWIM.island.h, z], rotY: i * 1.3, scale, seed: i, mirror: false })),
  { type: 'bench', pos: [-12.5, 0, -19.2], rotY: 0, variant: 0, mirror: false },
  { type: 'bench', pos: [9.0, 0, -19.2], rotY: 0, variant: 0, mirror: false },
  { type: 'planter', pos: [-14.6, 0, -19.0], variant: 2, mirror: false },
  { type: 'planter', pos: [11.0, 0, -19.0], variant: 2, mirror: false },
];
