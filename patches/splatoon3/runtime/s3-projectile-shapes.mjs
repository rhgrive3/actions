import { markAttributeRange, setTrackedInstanceColor, uploadTrackedInstanceColors } from './instance-color-upload.mjs';
// Splatoon 3 in-flight projectile silhouettes for Shooters, Brellas,
// Stringers, Splatanas, Sloshing Machine, Explosher and Bloblobber.
//
// Render only. Position, velocity, lifetime, collision, damage, paint and
// network packets keep their existing owners; this module only reads them.
// Each shape below was compared against Nintendo footage at 60 fps and from
// several angles (side, behind, front, top). Sources and the per-weapon
// observations are recorded in reports/inkwave-s3-projectile-shapes-2026-10-15.md.
//
// - Shooter: one long smooth rod with a blunt rounded head and a gently
//   tapering body, at full width from its first frame. The tail end is where
//   the round was three frames earlier: joined to the launch point for frames
//   1-3, loose from frame 4, shortening gradually after the brake. The torn
//   sheets near the nozzle belong to the muzzle splash, not to the rod
//   (frame-by-frame reading of S3 About video 05 and of retail footage,
//   reports/inkwave-splatoon3-behavior-2026-10-02.md, 2026-12-23).
// - Brella pellet: thick lens-shaped streaks at full width from the first
//   frame, widest ahead of the middle, both ends narrow and slightly frayed;
//   near the canopy they overlap into one mass of ink
//   (S3 About video 04, Splat Brella, 1.58 s; 2026-12-26 owner review).
// - Stringer arrow: very thin needle with a small pointed head whose back
//   half frays into torn sheets (S3 About video 03, Tri-Stringer).
// - Splatana: a thick glossy crescent slab, convex side leading; standing for
//   the charged vertical slash, lying flat for the horizontal swing (Splatana
//   Wiper promotional screenshot). Span/bow from BulletSaber*Param.CollisionParam.
// - Sloshing Machine: a glob trailed by a two-strand corkscrew of droplets.
// - Explosher: a lumpy glob wrapped in white glitter.
// - Bloblobber: a clear soap-film bubble with a smaller ink ball inside, plus
//   tiny empty bubbles drifting behind it.
//
// Lengths, radii, counts and timings marked "calibration" are INKWAVE values
// read off footage, not extracted Nintendo mesh data.
import { MAIN_WEAPON_CATALOG } from './main-weapon-catalog-data.mjs';
import { ALTERNATE_WEAPON_KITS } from './alternate-weapon-kits-data.mjs';
import { poseBirthOffset } from './catalog-pose-birth.mjs';
import { createInkSheets, FIRE_INK, MACHINE_DRILL } from './s3-ink-sheets.mjs';
import { hasWallMuzzleBearing, muzzleViewAge } from './shooter-muzzle-droplets.mjs';

const INSTALLED = Symbol.for('inkwave.s3.projectile-shapes.v1');
const RECORDS = new Map(MAIN_WEAPON_CATALOG.records.map(r => [r.id, r]));
// Alternate kits share their base weapon's main behaviour and projectiles.
for (const kit of ALTERNATE_WEAPON_KITS) if (RECORDS.has(kit.baseId)) RECORDS.set(kit.id, RECORDS.get(kit.baseId));
const SLOSH_SHAPES = Object.freeze({
  WeaponSlosherLauncher: 'machine', WeaponSlosherWashtub: 'explosher', WeaponSlosherBathtub: 'bubble',
});
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const finite = (v, f) => Number.isFinite(v) ? v : f;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const fract = x => x - Math.floor(x);
const hash = (a, b = 0) => fract(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);

// Body kinds (shader branch) and calibration.
export const BODY_KIND = Object.freeze({ shot: 0, pellet: 1, arrow: 2 });
export const S3_SHAPE = Object.freeze({
  // Head radius = existing drawn ink radius x width. The rod body starts at
  // 0.86 of the head and narrows to ~0.6 at the tail (blunt bulb and taper in
  // the 60 fps Splattershot side frames).
  // tailFrames: read off 60 fps footage (calibration). The sparse Shooter
  // tables carry no MaxLengthFrame; the Splatling family's sourced one is 3.
  shot: Object.freeze({ width: 1.0, tailFrames: 3 }),
  // Dualies and Splatling rounds are the same rod in 60 fps match footage
  // (Douser Dualies FF; Heavy Splatling Deco): full width from the first frame,
  // attached for about three frames, then thinning. On screen both are 14-17 px
  // wide while attached, so neither gets a width of its own.
  dualies: Object.freeze({ width: 1.0, tailFrames: 3 }),
  spinner: Object.freeze({ width: 1.0, tailFrames: 3 }),
  // Pellet streak radius: at 0.12 world units a volley fills 85-100% of a
  // vertical slice through its spread, as the Splat Brella side frame does
  // (84-100%); the earlier collider-scaled spindles filled 29-40%. The source
  // gives every pellet group of all four Brellas the same draw radius, so one
  // value serves them all. A braked pellet eases back to the collider-scaled
  // drop (radiusOfCollider), whose later flight was not seen in the footage.
  pellet: Object.freeze({ radius: 0.12, radiusOfCollider: 0.3, frames: 2, minLengthRadii: 4, launchLengthRadii: 2, ease: 0.6 }),
  // Arrow: thin needle (calibration: Tri-Stringer About video 1.6-2.0 s).
  arrow: Object.freeze({ radiusOfCollider: 0.36, frames: 1.2, minLengthRadii: 6, stuckLengthRadii: 7 }),
  // Splatana crescents: half span = outer collider offset + its radius;
  // bow = tip lag of the source collider chain (horizontal 0.2), the vertical
  // slab follows the screenshot's stronger curve and chord.
  slashH: Object.freeze({ halfSpan: 1.32, bow: 0.2, depth: 0.5, thickness: 0.15 }),
  slashV: Object.freeze({ halfSpan: 1.95, bow: 0.9, depth: 0.8, thickness: 0.22 }),
  explosher: Object.freeze({ radius: 0.24, sparkles: 28 }),
  bubble: Object.freeze({ core: 0.7, trailing: 3 }),
});

export function s3ShapeKind(p) {
  if (!p || p.s3SpecialWeapon || p.type !== 'shot') return null;
  const r = p.catalog?.r || RECORDS.get(p.wid);
  if (!r) return null;
  const key = p.catalog?.descriptor?.key;
  switch (r.family) {
    case 'shooter': return 'shot';
    case 'dualies': return 'dualies';
    case 'splatling': return 'spinner';
    case 'brella': return key === 'pellet' ? 'pellet' : null;
    case 'stringer': return key === 'arrow' ? 'arrow' : null;
    case 'splatana': return key === 'saber-horizontal' ? 'slash-h' : key === 'saber-vertical' ? 'slash-v' : null;
    case 'slosher': return p.catalog ? SLOSH_SHAPES[r.sourceActor] ?? null : null;
    default: return null;
  }
}

// Metadata may be completed after _push (notably ghost catalogue births) or
// retagged by a special owner. Check the actual dependencies, not projectile
// age, so every such transition falls back to the original classifier.
export function cachedS3ShapeKind(p) {
  const catalog=p.catalog,wid=p.wid;
  const record=catalog?.r||(p._s3ShapeRecordWid===wid?p._s3ShapeRecord:RECORDS.get(wid));
  const key=catalog?.descriptor?.key,family=record?.family,actor=record?.sourceActor;
  if(p._s3ShapeCached&&p._s3ShapeType===p.type&&p._s3ShapeSpecial===p.s3SpecialWeapon&&
     p._s3ShapeRecordWid===wid&&p._s3ShapeRecord===record&&p._s3ShapeHasCatalog===!!catalog&&
     p._s3ShapeKey===key&&p._s3ShapeFamily===family&&p._s3ShapeActor===actor)return p._s3ShapeValue;
  p._s3ShapeCached=true;p._s3ShapeType=p.type;p._s3ShapeSpecial=p.s3SpecialWeapon;
  p._s3ShapeRecordWid=wid;p._s3ShapeRecord=record;p._s3ShapeHasCatalog=!!catalog;
  p._s3ShapeKey=key;p._s3ShapeFamily=family;p._s3ShapeActor=actor;
  return p._s3ShapeValue=s3ShapeKind(p);
}

// "saber-vertical" is the charged attack selector, not a rendering plane.
// Dental/Decavitator's charged wave remains horizontal (S3 11.3.0
// WeaponSaberHeavy: BulletSaberVerticalParam.CollisionParam offsets are X-only).
// Keep the existing calibrated mesh and lifetime; do not turn hit radii into
// new mesh dimensions or change the projectile/collision owners.
export function splatanaHorizontalSweep(p, kind) {
  if (kind !== 'slash-v') return kind === 'slash-h';
  const r = p?.catalog?.r || RECORDS.get(p?.wid);
  return r?.sourceActor === 'WeaponSaberHeavy';
}

// The user's static comparison identifies the vertical charged ink-wave read,
// not a proven kit: both Wiper/Lite and Stamper/Normal used the same duplicated
// ribbon. Dental/Heavy's source-aware horizontal charged presentation stays put.
export function splatanaWetWave(p, kind) {
  if (kind !== 'slash-v') return false;
  const r = p?.catalog?.r || RECORDS.get(p?.wid);
  return r?.sourceActor === 'WeaponSaberLite' || r?.sourceActor === 'WeaponSaberNormal';
}

// Unit body: rings of (cos t, sin t, s); s in [0,1] is the head (tip at 1),
// s in [-1,0) the body (tail tip at -1). The vertex shader shapes it.
function bodyGeometry(THREE, around = 14, headRings = 7, bodyRings = 18) {
  const ss = [];
  for (let i = 0; i <= headRings; i++) ss.push(1 - i / headRings);
  for (let j = 1; j <= bodyRings; j++) ss.push(-j / bodyRings);
  const pos = new Float32Array(ss.length * (around + 1) * 3), idx = [];
  let k = 0;
  for (const s of ss) for (let a = 0; a <= around; a++) {
    const t = a / around * Math.PI * 2;
    pos[k++] = Math.cos(t); pos[k++] = Math.sin(t); pos[k++] = s;
  }
  const row = around + 1;
  for (let i = 0; i < ss.length - 1; i++) for (let a = 0; a < around; a++) {
    const p = i * row + a, q = p + row;
    idx.push(p, q, p + 1, p + 1, q, q + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length), 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 64);
  return g;
}

// Crescent slab in absolute units: X = span, Y = thickness, Z = travel.
// Leading edge convex, pointed tips trailing by `bow`; a baked low-frequency
// ripple keeps the liquid, uneven rim of the reference.
export function crescentGeometry(THREE, { halfSpan, bow, depth, thickness }, span = 28, ring = 12) {
  const pos = [], idx = [];
  for (let i = 0; i <= span; i++) {
    const a = -1 + 2 * i / span, w = Math.max(0, 1 - a * a);
    const centre = -bow * a * a;
    const d = depth * Math.pow(w, 0.65) * (1 + 0.08 * Math.sin(a * 9.1 + 0.6));
    const t = thickness * Math.pow(w, 0.5) * (1 + 0.12 * Math.sin(a * 6.3 + 1.3));
    for (let j = 0; j < ring; j++) {
      const th = j / ring * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
      // leading edge (c > 0) fuller than the feathered trailing edge
      const z = centre + (c > 0 ? 0.55 : 0.45) * d * c;
      const ripple = 1 + 0.1 * Math.sin(a * 13 + th * 2) * (c < 0 ? 1 : 0.4);
      pos.push(a * halfSpan, 0.5 * t * s * ripple, z);
    }
  }
  for (let i = 0; i < span; i++) for (let j = 0; j < ring; j++) {
    const p = i * ring + j, q = (i + 1) * ring + j, p1 = i * ring + (j + 1) % ring, q1 = (i + 1) * ring + (j + 1) % ring;
    idx.push(p, p1, q, p1, q1, q);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), halfSpan + depth + 1);
  return g;
}

// Same 28x12 topology and span as the existing slab. Broad, unequal poured
// lobes replace its uniformly tapered outline; the back edge rolls out of the
// plane instead of reading as a second flat blade. No reference media is used
// at runtime. This is visual calibration, not recovered Nintendo mesh data.
function wetCrescentGeometry(THREE, { halfSpan, bow, depth, thickness }, span = 28, ring = 12) {
  const g = crescentGeometry(THREE, { halfSpan, bow, depth, thickness }, span, ring);
  const pos = g.getAttribute('position');
  for (let i = 0; i <= span; i++) {
    const a = -1 + 2 * i / span, w = Math.max(0, 1 - a * a);
    const wetWidth = Math.max(0.035, w); // blunt torn ends, never sword-like zero-width points
    const centre = -bow * (0.88 * a * a + 0.1 * a + 0.02);
    const lobes = 1 + 0.17 * Math.sin(a * 8.6 + 0.7) + 0.09 * Math.sin(a * 17.3 - 1.2);
    const d = depth * Math.pow(wetWidth, 0.42) * lobes;
    const t = thickness * Math.pow(w, 0.44) * (1 + 0.22 * Math.sin(a * 7.7 + 1.1));
    for (let j = 0; j < ring; j++) {
      const th = j / ring * Math.PI * 2, c = Math.cos(th), sn = Math.sin(th);
      const back = Math.max(0, -c), roll = back * back * Math.sin(a * 5.4 + 0.8);
      pos.setXYZ(i * ring + j, a * halfSpan,
        0.5 * t * sn + thickness * 0.8 * Math.pow(w, 0.6) * roll,
        centre + (c > 0 ? 0.48 : 0.72) * d * c);
    }
  }
  g.computeVertexNormals();
  return g;
}

const NEAR_DITHER = `
        {
          float iwNear = smoothstep(0.55, 1.6, length(vViewPosition));
          float iwIgn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          if (iwIgn > iwNear) discard;
        }`;
const RIM = `
        {
          float iwRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
          totalEmissiveRadiance += vColor.rgb * (0.16 + 0.55 * iwRim);
        }`;

function areShadowsEnabled(G) {
  return G?.renderer?.shadowMap ? (!!G.renderer.shadowMap.enabled && G?.settings?.shadows !== false) : (G?.settings?.shadows !== false);
}

function glossy(THREE, key, vertex, rim = RIM) {
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.15 });
  mat.onBeforeCompile = sh => {
    if (vertex) vertex(sh);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>' + NEAR_DITHER)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>' + rim);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

const BODY_GLSL = `
        attribute vec4 aBody;
        vec3 s3BodyP(float s, float th) {
          float kind = aBody.y, L = max(aBody.x, 0.0);
          vec2 cs = vec2(cos(th), sin(th));
          float r, z;
          if (s >= 0.0) {
            if (kind < 0.5) { float ph = s * 1.5707963; r = cos(ph); z = 1.1 * sin(ph); }
            else if (kind < 1.5) { r = 0.38 * pow(max(1.0 - s, 0.0), 0.8); z = 1.9 * s; }
            else { r = pow(max(1.0 - s, 0.0), 0.7); z = 2.6 * s; }
          } else {
            float u = -s; z = -L * u;
            if (kind < 0.5) {
              r = kind < -0.5 ? mix(1.0, 0.18, pow(u, 0.65)) : 0.93 - 0.33 * u;
              float c = clamp(0.9 / max(L, 0.9), 0.05, 0.6), e = clamp((u - (1.0 - c)) / c, 0.0, 1.0);
              r *= sqrt(max(0.0, 1.0 - e * e));
            } else if (kind < 1.5) {
              r = u < 0.35 ? 0.38 + 0.62 * sin(u / 0.35 * 1.5707963) : 1.0 - pow((u - 0.35) / 0.65, 1.6);
              r *= 1.0 - clamp((u - 0.7) / 0.3, 0.0, 1.0) * 0.45 * (0.5 + 0.5 * sin(th * 3.0 + aBody.w * 20.0 + u * 9.0));
            }
            else r = mix(1.0, 0.5, smoothstep(0.0, 0.08, u)) * pow(max(1.0 - u, 0.0), 0.3);
            if (aBody.z > 0.0) {
              float t = smoothstep(0.45, 1.0, u) * aBody.z;
              float sp = pow(max(0.0, sin(th * 5.0 + aBody.w * 6.2832 + u * 7.0)), 5.0)
                + 0.7 * pow(max(0.0, sin(th * 3.0 - aBody.w * 9.0 - u * 11.0)), 8.0);
              r = r * mix(1.0, 0.3 + 0.7 * abs(cs.x), t) + t * sp * 2.4;
              z += t * sp * 0.05 * L;
            }
          }
          r *= 1.0 + 0.035 * sin(th * 2.0 + aBody.w * 20.0 + z * 1.7);
          return vec3(cs * r, z);
        }
        vec3 s3BodyPos;`;

function bodyMaterial(THREE) {
  // Double-sided: the torn tail flaps are thin sheets seen from both faces.
  const mat = glossy(THREE, 's3-body-3', sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>' + BODY_GLSL)
      .replace('#include <beginnormal_vertex>', `
        vec3 objectNormal;
        {
          float th = atan(position.y, position.x), s = position.z;
          s3BodyPos = s3BodyP(s, th);
          vec3 ds = s3BodyP(min(s + 0.012, 1.0), th) - s3BodyP(max(s - 0.012, -1.0), th);
          vec3 dt = s3BodyP(s, th + 0.06) - s3BodyP(s, th - 0.06);
          vec3 n = cross(dt, ds);
          objectNormal = dot(n, n) > 1e-12 ? normalize(n) : vec3(0.0, 0.0, s >= 0.0 ? 1.0 : -1.0);
        }`)
      .replace('#include <begin_vertex>', 'vec3 transformed = s3BodyPos;');
  });
  mat.side = THREE.DoubleSide;
  return mat;
}

// Clear soap film: fresnel-weighted rim, sharp highlight and a faint
// thin-film tint; nearly invisible face-on like the reference bubbles.
function bubbleMaterial(THREE) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `
      varying vec3 vN, vV, vC;
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vV = cameraPosition - wp.xyz;
        #ifdef USE_INSTANCING_COLOR
          vC = instanceColor;
        #else
          vC = vec3(1.0);
        #endif
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      varying vec3 vN, vV, vC;
      void main() {
        vec3 n = normalize(vN), v = normalize(vV);
        float f = pow(1.0 - abs(dot(n, v)), 2.2);
        float near = smoothstep(0.55, 1.6, length(vV));
        vec3 film = 0.5 + 0.5 * cos(6.2832 * (f * 1.3 + vec3(0.0, 0.33, 0.67)));
        vec3 h = normalize(normalize(vec3(0.35, 0.85, 0.4)) + v);
        float spec = pow(max(dot(n, h), 0.0), 90.0);
        vec3 col = mix(vec3(1.0), vC, 0.35) * (0.55 + 0.45 * film) + spec * 1.5;
        float a = clamp(0.05 + 0.6 * f + spec, 0.0, 0.9) * near;
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }`,
  });
}

function sparkleMaterial(THREE) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `
      attribute float aSize;
      varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * 380.0 / max(0.5, -mv.z);
        vA = aSize > 0.0 ? 1.0 : 0.0;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying float vA;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float d = dot(q, q), core = exp(-d * 9.0), cross = exp(-abs(q.x * q.y) * 40.0) * (1.0 - d);
        float a = clamp(core * 1.2 + cross * 0.5, 0.0, 1.0) * vA;
        if (a < 0.02) discard;
        gl_FragColor = vec4(vec3(1.0, 0.98, 0.92) * 1.6, a);
      }`,
  });
}

const MAX_BODY = 160, MAX_SLASH = 16, MAX_SHELL = 96, MAX_CORE = 32, MAX_SPARK = 160;

function createRenderer(THREE, scene, G = null) {
  const shadowsOn = areShadowsEnabled(G);
  // The game retains this pool across settings and matches. Geometry and
  // materials must remain valid after a quality switch and for warmup.
  const body = new THREE.InstancedMesh(bodyGeometry(THREE), bodyMaterial(THREE), MAX_BODY);
  const bodyData = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BODY * 4), 4);
  bodyData.setUsage(THREE.DynamicDrawUsage);
  body.geometry.setAttribute('aBody', bodyData);
  // Streaks run along the slab like the reference's poured-ink lines.
  const slashMat = glossy(THREE, 's3-slash-2', sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vS3Local;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvS3Local = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vS3Local;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        { float f = vS3Local.z * 17.0 + vS3Local.y * 31.0 + sin(vS3Local.x * 2.3) * 1.3;
          diffuseColor.rgb *= 0.84 + 0.2 * fract(sin(floor(f) * 12.9898) * 43758.5453) + 0.06 * sin(f * 6.2832); }`);
  });
  const slashH = new THREE.InstancedMesh(crescentGeometry(THREE, S3_SHAPE.slashH), slashMat, MAX_SLASH);
  const slashV = new THREE.InstancedMesh(crescentGeometry(THREE, S3_SHAPE.slashV), slashMat, MAX_SLASH);
  const bubbleMat = bubbleMaterial(THREE);
  const shell = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 24, 16), bubbleMat, MAX_SHELL);
  const core = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 20, 14), glossy(THREE, 's3-core-1'), MAX_CORE);
  const sparkGeo = new THREE.BufferGeometry();
  const sparkPos = new THREE.BufferAttribute(new Float32Array(MAX_SPARK * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const sparkSize = new THREE.BufferAttribute(new Float32Array(MAX_SPARK), 1).setUsage(THREE.DynamicDrawUsage);
  sparkGeo.setAttribute('position', sparkPos); sparkGeo.setAttribute('aSize', sparkSize);
  sparkGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const sparks = new THREE.Points(sparkGeo, sparkleMaterial(THREE));
  const white = new THREE.Color(1, 1, 1);
  for (const m of [body, slashH, slashV, shell, core]) {
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, white); m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; m.count = 0; m.visible = false;
  }
  slashH.castShadow = slashV.castShadow = shadowsOn;
  // Override passes (GTAO normal/depth) would draw the raw unit body/sphere
  // instead of the shader-shaped silhouette and stamp false dark occlusion
  // blocks; like the native charger ribbons, these meshes sit those passes out.
  const gate = (renderer, sc, camera, geometry) => { geometry.drawRange.count = sc.overrideMaterial ? 0 : Infinity; };
  body.onBeforeRender = gate; shell.onBeforeRender = gate;
  shell.renderOrder = 2;
  sparks.frustumCulled = false; sparks.visible = false; sparks.renderOrder = 3;
  sparks.onBeforeRender = (renderer, sc, camera, geometry) => { geometry.drawRange.count = sc.overrideMaterial ? 0 : sparks.userData.count || 0; };
  scene.add(body, slashH, slashV, shell, core, sparks);
  const sheets = createInkSheets(THREE, scene, { nearDither: NEAR_DITHER, rim: RIM });
  return { body, bodyData, slashH, slashV, shell, shellTrail: null, core, idleMeshes: [body, slashH, slashV, shell, core], sparks, sparkPos, sparkSize, sheets, sparkleCoefficients: new WeakMap(), fireVolleys: new WeakSet(), splashLoops: new Map(), splashDir: new THREE.Vector3(), lastFire: { owner: null, kind: '', x: 0, y: 0, z: 0, t: -1 },
    m: new THREE.Matrix4(), q: new THREE.Quaternion(), q2: new THREE.Quaternion(), s: new THREE.Vector3(),
    v: new THREE.Vector3(), v2: new THREE.Vector3(), f: new THREE.Vector3(), x: new THREE.Vector3(), y: new THREE.Vector3(),
    basis: new THREE.Matrix4(), Z: new THREE.Vector3(0, 0, 1), UP: new THREE.Vector3(0, 1, 0), c: new THREE.Color(),
    wetSlashV: null,
    dispose() {
      this.splashLoops.clear();
      sheets.dispose();
      if (this.wetSlashV) {
        scene.remove(this.wetSlashV); this.wetSlashV.dispose(); this.wetSlashV.geometry.dispose(); this.wetSlashV.material.dispose();
        this.wetSlashV = null;
      }
      if (this.shellTrail) {
        scene.remove(this.shellTrail); this.shellTrail.dispose?.(); this.shellTrail.geometry.dispose();
        this.shellTrail = null;
      }
      scene.remove(body, slashH, slashV, shell, core, sparks);
      for (const o of [body, slashH, slashV, shell, core, sparks]) { o.dispose?.(); o.geometry.dispose(); o.material.dispose(); }
    } };
}

function createShellTrail(THREE, scene, bubbleMat) {
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), bubbleMat, MAX_SHELL);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0, new THREE.Color(1, 1, 1)); mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false; mesh.renderOrder = 2;
  mesh.onBeforeRender = (renderer, sc, camera, geometry) => { geometry.drawRange.count = sc.overrideMaterial ? 0 : Infinity; };
  scene?.add?.(mesh);
  return mesh;
}

// Allocate only when a Normal/Lite charged wave is actually drawn. Actual
// geometry (not color-pass vertex deformation) keeps shadows and scene normal /
// depth overrides on the same wet contour. Legacy slash meshes stay untouched.
function createWetSlash(THREE, scene, G = null) {
  const mat = glossy(THREE, 's3-wet-slash-1', sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vS3Local;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvS3Local = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vS3Local;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        { float iwWetPatch = sin(vS3Local.x * 3.7 + vS3Local.z * 4.1)
            + 0.45 * sin(vS3Local.x * 7.3 - vS3Local.z * 5.2 + 1.1);
          diffuseColor.rgb *= 0.94 + 0.09 * smoothstep(-0.3, 1.0, iwWetPatch); }`);
  }, `
    { float iwRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
      totalEmissiveRadiance += vColor.rgb * (0.02 + 0.08 * iwRim); }
  `);
  const mesh = new THREE.InstancedMesh(wetCrescentGeometry(THREE, S3_SHAPE.slashV), mat, MAX_SLASH);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0, new THREE.Color(1, 1, 1)); mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false; mesh.castShadow = areShadowsEnabled(G);
  scene?.add?.(mesh);
  return mesh;
}

const WET_SLASH_KEEPERS = new WeakMap();

export function wetSlashProgramKeeper(THREE) {
  if (!THREE || (typeof THREE !== 'object' && typeof THREE !== 'function')) return null;
  let mesh = WET_SLASH_KEEPERS.get(THREE);
  if (mesh) return mesh;
  mesh = createWetSlash(THREE, null);
  mesh.count = 0;
  mesh.visible = true;
  mesh.name = 'keeper:s3-wet-slash-1';
  WET_SLASH_KEEPERS.set(THREE, mesh);
  return mesh;
}

function upload(mesh, n) {
  mesh.count = n; mesh.visible = n > 0;
  if (!n) return;
  markAttributeRange(mesh.instanceMatrix, 0, n * 16);
  uploadTrackedInstanceColors(mesh);
}

// Unit travel direction, remembered while a stuck arrow has zero velocity.
function direction(p, out) {
  const sp = p.vel.length();
  if (sp > 1e-4) { out.copy(p.vel).multiplyScalar(1 / sp); (p.s3ShapeDir ||= out.clone()).copy(out); }
  else if (p.s3ShapeDir) out.copy(p.s3ShapeDir);
  else out.set(0, 0, 1);
  return sp;
}

function drawRadius(p) { return p.vis || p.size || 0.1; }
// Shooter drawn width is not published; the player collider is a hitbox.
// Native rounds keep their drawn radius, catalog Shooters share 0.1.
function shotRadius(p) { return p.catalog ? 0.1 : p.vis || 0.1; }
// Rounds drawn as a rod back to where they were `tailFrames` frames ago.
const isRod = kind => kind === 'shot' || kind === 'dualies' || kind === 'spinner';
const isWallDrip = p => p._viewWallDrip ?? !!(p.fidelityWallDrop || p._workerWallDrop);

// The Shooter tail end follows the round's own path, so a few recent drawn
// positions are kept per pooled round (render only, no allocation after the
// first use). Samples closer than half a frame overwrite the newest one, which
// keeps the window longer than tailFrames at any display rate.
const TAIL_SAMPLES = 10, TAIL_STEP = 0.5 / 60, TAIL_EPS = 1e-6;
export function trackShotTail(p) {
  const t = p.s3Tail ||= { n: 0, head: 0, seed: NaN, data: new Float64Array(TAIL_SAMPLES * 4) };
  const d = t.data;
  if (t.n && (t.seed !== p.seed || p.age < d[t.head * 4] - TAIL_EPS)) t.n = 0; // pooled reuse
  t.seed = p.seed;
  if (!t.n) t.head = 0;
  else {
    const before = t.n > 1 ? d[(t.head + TAIL_SAMPLES - 1) % TAIL_SAMPLES * 4] : 0;
    if (p.age > d[t.head * 4] + TAIL_EPS && d[t.head * 4] - before >= TAIL_STEP - TAIL_EPS)
      t.head = (t.head + 1) % TAIL_SAMPLES;
    else t.n--;
  }
  const o = t.head * 4;
  d[o] = p.age; d[o + 1] = p.pos.x; d[o + 2] = p.pos.y; d[o + 3] = p.pos.z;
  t.n = Math.min(TAIL_SAMPLES, t.n + 1);
  return t;
}
// Where the round was `frames` frames ago; its launch point while younger.
export function shotTailPoint(p, frames, out) {
  const want = p.age - frames / 60, t = p.s3Tail, s = p.start || p.pos;
  if (!(want > TAIL_EPS)) { out.x = s.x; out.y = s.y; out.z = s.z; return out; }
  let a1 = p.age, x1 = p.pos.x, y1 = p.pos.y, z1 = p.pos.z;
  for (let i = 0, k = t ? t.head : 0; t && i < t.n; i++, k = (k + TAIL_SAMPLES - 1) % TAIL_SAMPLES) {
    const o = k * 4, a = t.data[o];
    if (a <= want) {
      const f = a1 > a ? (want - a) / (a1 - a) : 0;
      out.x = t.data[o + 1] + (x1 - t.data[o + 1]) * f; out.y = t.data[o + 2] + (y1 - t.data[o + 2]) * f; out.z = t.data[o + 3] + (z1 - t.data[o + 3]) * f;
      return out;
    }
    a1 = a; x1 = t.data[o + 1]; y1 = t.data[o + 2]; z1 = t.data[o + 3];
  }
  // older than every sample: between the launch point (age 0) and the oldest
  const f = a1 > 0 ? want / a1 : 0;
  out.x = s.x + (x1 - s.x) * f; out.y = s.y + (y1 - s.y) * f; out.z = s.z + (z1 - s.z) * f;
  return out;
}

// World tail end of the last rod bodyParams() call, for the caller to aim at.
const SHOT_TAIL_END = { x: 0, y: 0, z: 0 };

// Judged by speed, not by age: a fresh round is a full-width streak at once and
// only braking turns it into the rounded drop.
function pelletBody(travel, sp, drop, cfg, out) {
  const streak = Math.max(0, finite(sp, 0)) * cfg.frames / 60, length = Math.min(finite(travel, streak), streak), brake = cfg.minLengthRadii * drop;
  out.rag = 0;
  if (streak < brake) { out.R = drop; out.L = Math.max(0.4, length / Math.max(drop, 1e-4)); out.kind = BODY_KIND.shot; return out; }
  out.R = drop + (Math.max(cfg.radius, drop) - drop) * smooth(brake, brake + cfg.ease, streak);
  out.L = Math.max(cfg.launchLengthRadii, length / Math.max(out.R, 1e-4)); out.kind = BODY_KIND.pellet; return out;
}

export function bodyParams(p, kind, sp, out = {}) {
  out.attached = false;
  if (isRod(kind)) {
    const cfg = S3_SHAPE[kind], R = shotRadius(p) * cfg.width, tail = SHOT_TAIL_END;
    // Flight ends on contact but the round still owns wall-drip movement and
    // paint. A compact drop has the existing rounded head and a one-head
    // tail; it must never keep a rod back to the airborne/muzzle history.
    if (isWallDrip(p)) {
      out.R = R; out.L = 1.1; out.kind = BODY_KIND.shot; out.rag = 0; return out;
    }
    shotTailPoint(p, cfg.tailFrames, tail);
    const length = Math.hypot(p.pos.x - tail.x, p.pos.y - tail.y, p.pos.z - tail.z);
    out.attached = p.age * 60 <= cfg.tailFrames + 1e-6;
    out.R = R; out.L = Math.max(0, length - R) / Math.max(R, 1e-4); out.kind = BODY_KIND.shot; out.rag = 0; return out;
  }
  const travel = p.start ? p.start.distanceTo(p.pos) : Infinity;
  const grow = clamp(p.age * 20, 0.15, 1);
  const c = p.catalog?.descriptor?.c;
  const collider = finite(c?.InitRadiusForPlayer, finite(p.size, 0.2));
  const cfg = S3_SHAPE[kind];
  if (kind === 'pellet') return pelletBody(travel, sp, collider * cfg.radiusOfCollider, cfg, out);
  const R = collider * cfg.radiusOfCollider * grow;
  let length = Math.min(travel, sp * cfg.frames / 60);
  if (kind === 'arrow' && p.catalog?.stuck) length = cfg.stuckLengthRadii * R;
  const L = Math.max(cfg.minLengthRadii, length / Math.max(R, 1e-4));
  // S3 Tri-Stringer arrows fray into thin torn sheets along their back half
  // (About video 03, 1.78-1.82 s); a stuck arrow is a clean stub.
  const rag = kind === 'arrow' && !p.catalog?.stuck ? 0.55 : 0;
  out.R=R;out.L=L;out.kind=BODY_KIND[kind];out.rag=rag;return out;
}

// Blob-mesh entries (glossy ink balls) appended inside the existing draw pass:
// Explosher globs (the Bloblobber core is a
// true sphere in its own mesh: the native blob always tapers its back half).
export function appendS3ShapeBlobs(system, B, shp, inkLook, petals, count, capacity, matrix, rotation, scale, dir, axis) {
  const list = system?.list;
  if (!list) return count;
  for (const p of list) {
    const kind = p.s3Shape;
    if (count >= capacity) break;
    if (kind !== 'explosher') continue;
    if (!p.owner?.color || p.delay > 0) continue;
    const sp = direction(p, dir);
    rotation.setFromUnitVectors(axis, dir);
    const seed = p.seed || 0, ph = seed * 40 + p.age * 18;
    const grow = clamp(p.age * 20, 0.2, 1);
    const R = S3_SHAPE.explosher.radius * grow;
    scale.setScalar(R); matrix.compose(p.pos, rotation, scale);
    B.setMatrixAt(count, matrix); B.setColorAt(count, p.owner.color);
    const o=count*4;
    shp[o]=1.15+Math.min(0.3,sp*0.006);shp[o+1]=0.12;shp[o+2]=ph;shp[o+3]=0;
    inkLook[o]=0.32;inkLook[o+1]=3;inkLook[o+2]=1;inkLook[o+3]=(seed*43.98)%6.2832;
    petals[count*2]=0;petals[count*2+1]=0;
    count++;
  }
  return count;
}

// Shooter muzzle splash. In Splatoon 3 footage it repeats on its own ~7-frame
// cycle while the trigger is held, so against the 6-frame Splattershot shots
// every round meets a different stage of it. It first opens about 3 frames
// after the first round (both counts are calibration from 60 fps footage).
export const SPLASH_LOOP = Object.freeze({ delay: 3 / 60, life: FIRE_INK.shot.life / 60, maxHold: 10 / 60 });
const SPLASH_EPS = 1e-4;
export function noteShooterFire(loops, owner, at, seed, color, dir, start) {
  let loop = loops.get(owner);
  if (loop && Math.abs(at - loop.fired) > 1) { loops.delete(owner); loop = null; }
  if (!loop) loops.set(owner, loop = { fired: at, next: at + SPLASH_LOOP.delay, hold: SPLASH_LOOP.life, seed: 0, color: null, dir: { x: 0, y: 0, z: 1 }, start: { x: 0, y: 0, z: 0 } });
  if (at > loop.fired) { loop.hold = clamp(at - loop.fired + 1 / 60, SPLASH_LOOP.life, SPLASH_LOOP.maxHold); loop.fired = at; }
  loop.seed = seed; loop.color = color;
  loop.dir.x = dir.x; loop.dir.y = dir.y; loop.dir.z = dir.z;
  loop.start.x = start.x; loop.start.y = start.y; loop.start.z = start.z;
  return loop;
}
// Birth time of the splash due now, or NaN. A cycle begins only while the
// owner is still firing (a round within `hold`: one cycle, or the weapon's own
// interval when that is a little longer); otherwise the loop ends and the next
// trigger pull starts a fresh one.
export function nextSplash(loops, owner, loop, time) {
  if (owner.alive === false || time < loop.fired - 1) { loops.delete(owner); return NaN; }
  let due = NaN;
  while (loop.next <= time + SPLASH_EPS) {
    if (loop.next - loop.fired >= loop.hold - SPLASH_EPS) { loops.delete(owner); break; }
    due = loop.next; loop.next += SPLASH_LOOP.life;
  }
  return time - due < SPLASH_LOOP.life ? Math.min(due, time) : NaN;
}
function drawShooterSplashes(R, system, time) {
  for (const [owner, loop] of R.splashLoops) {
    const t0 = nextSplash(R.splashLoops, owner, loop, time);
    if (!(t0 >= 0 || t0 < 0)) continue;
    let follow = null;
    R.v.copy(loop.start);
    if (typeof system._muzzle === 'function' && owner.character?.getMuzzle && owner.pos) {
      system._muzzle(owner, R.v2);
      if (R.v2.distanceToSquared(R.v) < 4) { R.v.copy(R.v2); follow = owner; }
    }
    R.sheets.add('shot', R.v, R.splashDir.copy(loop.dir), loop.color, fract(loop.seed + loop.next * 7.31), t0, follow);
  }
}

// One firing-ink burst per shot (one per Brella/Stringer volley), only for a
// round seen within its first frames, so pooled reuse or a late first draw
// never replays an old firing. Shooters only feed their splash loop here.
function fireInk(R, p, kind, f, G, system) {
  p.s3FireSeed = p.seed;
  const drop=p.fidelityWallDrop??p._workerWallDrop, age=muzzleViewAge(p,drop);
  if (!(age < 4 / 60) || !p.start) return;
  if (drop) {
    if (!hasWallMuzzleBearing(drop)) return;
    // Keep the body axis and tail history separate from the muzzle splash.
    f=R.splashDir.set(drop.muzzleX,drop.muzzleY,drop.muzzleZ).normalize();
  }
  const time = Number.isFinite(G?.time) ? G.time : 0, last = R.lastFire;
  // Sourced Brella offsets and Stringer nock margins give one action several
  // start positions. Use its existing native identity, never a time bucket:
  // two independent actions may legitimately share owner and birth timestamp.
  const volley = kind === 'pellet' ? p.catalog?.volley :
    kind === 'arrow' && !p.ghost ? p._workerVolley || p.catalog?.descriptor : null;
  if (volley) {
    if (R.fireVolleys.has(volley)) return;
    R.fireVolleys.add(volley);
  } else {
    if (last.owner === p.owner && last.kind === kind && Math.abs(last.t - (time - age)) < 0.02 &&
        Math.hypot(last.x - p.start.x, last.y - p.start.y, last.z - p.start.z) < 0.08) return;
    last.owner = p.owner; last.kind = kind; last.t = time - age;
    last.x = p.start.x; last.y = p.start.y; last.z = p.start.z;
  }
  const cam = G?.camera?.position;
  if (cam && cam.distanceToSquared(p.start) > 1600) return;
  if (kind === 'shot') { noteShooterFire(R.splashLoops, p.owner, time - age, p.seed || 0, p.owner.color, f, p.start); return; }
  let at = p.start, t0 = time - age, follow = null;
  const cfg = FIRE_INK[kind];
  if (kind === 'dualies') {
    // One fixed burst at the firing hand, opening one frame after the round.
    // Following _muzzle would move every left-hand shot across the player's body to the right pistol.
    const o = poseBirthOffset(p, 0);
    if (o) at = R.v.set(p.start.x + o.x, p.start.y + o.y, p.start.z + o.z);
    t0 += cfg.delay;
  } else if (cfg.pivotY != null && p.owner?.pos) {
    // the swing wave hangs around the player, already mid-sweep at bullet birth
    at = R.v.copy(p.owner.pos); at.y += cfg.pivotY; t0 -= 4 / 60;
  } else if (cfg.style === 0 && typeof system?._muzzle === 'function' && p.owner?.character?.getMuzzle && p.owner.pos) {
    // SWEPs sticks the splash to the muzzle attachment; rounds are born ahead of it
    system._muzzle(p.owner, R.v);
    if (R.v.distanceToSquared(p.start) < 4) { at = R.v; follow = p.owner; }
  }
  const burst = R.sheets.add(kind, at, f, p.owner.color, p.seed || 0, t0, follow);
  if (burst) {
    burst.horizontalSweep = splatanaHorizontalSweep(p, kind);
    burst.wetWave = splatanaWetWave(p, kind);
    R.sheets.specks(G?.fx, burst);
  }
}

// The match worker's answers land between displayed frames. Firing ink belongs
// to the answer, so a round gone before its first displayed frame still has it.
function fireS3Shapes(system, THREE, G) {
  for (const p of system.list) {
    const kind = p.s3Shape;
    if (!FIRE_INK[kind] || p.s3FireSeed === p.seed || p.delay > 0 || !p.owner?.color) continue;
    const R = system._s3Shapes || (system._s3Shapes = createRenderer(THREE, system.scene, G));
    direction(p, R.f);
    fireInk(R, p, kind, R.f, G, system);
  }
}

export function drawS3Shapes(system, THREE, G, out = null) {
  let R = system._s3Shapes;
  if (!R && !system.list.some(p => p.s3Shape && !(p.delay > 0) && p.owner?.color)) {
    if (out) { out.body = out.slashH = out.slashV = out.shell = out.core = out.sparkles = out.sheets = out.drills = 0; return out; }
    return { body: 0, slashH: 0, slashV: 0, shell: 0, core: 0, sparkles: 0, sheets: 0, drills: 0 };
  }
  if (!R) R = system._s3Shapes = createRenderer(THREE, system.scene, G);
  if (!system.list.length && !R.sheets.bursts.length && !R.sheets.drills.length && !R.splashLoops.size) {
    for (const mesh of R.idleMeshes) { mesh.count = 0; mesh.visible = false; }
    // Preserve a zero-instance wet mesh until the final owned renderer disposes it.
    // The lazy Normal/Lite charged mesh shares the same retirement boundary.
    if (R.wetSlashV) { R.wetSlashV.count = 0; R.wetSlashV.visible = false; }
    if (R.shellTrail) { R.shellTrail.count = 0; R.shellTrail.visible = false; }
    R.sparks.visible = false; R.sparks.userData.count = 0; R.sparks.geometry.setDrawRange(0, 0);
    R.sheets.mesh.count = R.sheets.drillMesh.count = 0;
    R.sheets.mesh.visible = R.sheets.drillMesh.visible = false;
    if (out) { out.body = out.slashH = out.slashV = out.shell = out.core = out.sparkles = out.sheets = out.drills = 0; return out; }
    return { body: 0, slashH: 0, slashV: 0, shell: 0, core: 0, sparkles: 0, sheets: 0, drills: 0 };
  }
  const { body, bodyData, slashH, slashV, shell, core, sparkPos, sparkSize, m, q, q2, s, v, f, x, y, basis, Z, UP } = R;
  const shadowsOn = areShadowsEnabled(G);
  slashH.castShadow = slashV.castShadow = shadowsOn;
  const bd = bodyData.array, cam = G?.camera?.position;
  let nb = 0, nh = 0, nv = 0, nw = 0, ns = 0, nst = 0, nc = 0, nk = 0;
  for (const p of system.list) {
    const kind = p.s3Shape;
    if (!kind || p._viewHidden || p.delay > 0 || !p.owner?.color) continue;
    const sp = direction(p, f);
    const color = p.owner.color;
    if (FIRE_INK[kind] && p.s3FireSeed !== p.seed) fireInk(R, p, kind, f, G, system);
    if (kind === 'machine' && p.vis > 0) {
      // the round itself: a spinning twisted membrane, never drawn behind the muzzle
      const travel = p.start ? p.start.distanceTo(p.pos) : MACHINE_DRILL.length;
      R.sheets.drill(p.pos, f, color, p.seed || 0, (Number.isFinite(G?.time) ? G.time : 0), Math.min(MACHINE_DRILL.length, travel));
    }
    const rod = isRod(kind);
    if (rod || kind === 'pellet' || kind === 'arrow') {
      const drip = rod && isWallDrip(p);
      if (rod && !drip) trackShotTail(p);
      if (nb >= MAX_BODY) continue;
      const b = bodyParams(p, kind, sp, R.bodyScratch||=( {} ));
      if (!(b.R > 0)) continue;
      // Anchor only the attached tail to the posed nozzle. Its tip stays
      // on the live projectile. Once the tail breaks away it follows velocity.
      const offset = kind === 'dualies' && b.attached && poseBirthOffset(p, 0);
      if (offset) {
        v.set(p.start.x + offset.x, p.start.y + offset.y, p.start.z + offset.z);
        v.subVectors(p.pos, v);
        const len = v.length();
        if (len > 1e-6) {
          f.copy(v).multiplyScalar(1 / len);
          b.L = Math.max(0, len / b.R - 1);
        }
      }
      // A rod points from its tail end, so it leans along its own path.
      if (drip) f.set(0, -1, 0);
      else if (rod && !offset) {
        v.copy(p.pos).sub(SHOT_TAIL_END);
        const len = v.length();
        if (len > 1e-4) f.copy(v).multiplyScalar(1 / len);
      }
      q.setFromUnitVectors(Z, f);
      // roll the cross-section with the seed so torn tails differ per round
      q2.setFromAxisAngle(Z, (p.seed || 0) * 6.2832); q.multiply(q2);
      m.compose(p.pos, q, s.setScalar(b.R));
      body.setMatrixAt(nb, m); setTrackedInstanceColor(body, nb, color);
      const o = nb * 4; bd[o] = b.L; bd[o + 1] = b.kind; bd[o + 2] = b.rag; bd[o + 3] = p.seed || 0;
      nb++;
    } else if (kind === 'slash-h' || kind === 'slash-v') {
      const wetWave = splatanaWetWave(p, kind);
      if ((kind === 'slash-h' ? nh : nv + nw) >= MAX_SLASH) continue;
      const mesh = wetWave ? (R.wetSlashV ||= createWetSlash(THREE, system.scene, G)) : kind === 'slash-h' ? slashH : slashV;
      const n = wetWave ? nw : kind === 'slash-h' ? nh : nv;
      // forward = travel; span horizontal (H) or vertical (V)
      x.crossVectors(UP, f); if (x.lengthSq() < 1e-6) x.set(1, 0, 0); x.normalize();
      y.crossVectors(f, x).normalize();
      if (splatanaHorizontalSweep(p, kind)) basis.makeBasis(x, y, f); else basis.makeBasis(y, x.negate(), f);
      q.setFromRotationMatrix(basis);
      const frames = p.age * 60, lifeFrames = Math.max(1, (p.life || 0.1) * 60);
      const born = 0.55 + 0.45 * smooth(0, 3, frames), late = smooth(lifeFrames * 0.7, lifeFrames, frames);
      s.set(born * (1 - 0.15 * late), born * (1 - 0.6 * late), born * (1 - 0.35 * late));
      m.compose(p.pos, q, s);
      mesh.setMatrixAt(n, m); setTrackedInstanceColor(mesh, n, color);
      if (wetWave) nw++; else if (kind === 'slash-h') nh++; else nv++;
      // Preserve two render instances per physical projectile. The wet peel is
      // an unequal rolled lobe, not another near-identical full-height blade.
      if ((kind === 'slash-h' ? nh : nv + nw) < MAX_SLASH) {
        v.copy(p.pos).addScaledVector(f, -0.28 - 0.1 * born);
        q2.setFromAxisAngle(Z, ((p.seed || 0) - 0.5) * 0.35); q.multiply(q2);
        if (wetWave) {
          // Stay inside the previous combined two-slab envelope. Offset along
          // the existing span basis (vertical here), without moving the shot.
          v.addScaledVector(y, -0.18 * born);
          s.set(s.x * 0.58, s.y * 0.9, s.z * 0.72);
        } else s.multiplyScalar(0.82);
        m.compose(v, q, s);
        const peel = wetWave ? nw : kind === 'slash-h' ? nh : nv;
        mesh.setMatrixAt(peel, m); setTrackedInstanceColor(mesh, peel, color);
        if (wetWave) nw++; else if (kind === 'slash-h') nh++; else nv++;
      }
    } else if (kind === 'bubble') {
      const r = drawRadius(p);
      if (ns < MAX_SHELL && r > 0) {
        m.compose(p.pos, q.identity(), s.setScalar(r));
        shell.setMatrixAt(ns, m); setTrackedInstanceColor(shell, ns, color); ns++;
      }
      // round ink ball floating inside the clear film
      if (nc < MAX_CORE && r > 0) {
        m.compose(p.pos, q.identity(), s.setScalar(r * S3_SHAPE.bubble.core));
        core.setMatrixAt(nc, m); setTrackedInstanceColor(core, nc, color); nc++;
      }
      // tiny empty bubbles drifting behind a young shot (calibration: 0.6 s)
      const fade = 1 - smooth(0.25, 0.6, p.age);
      if (fade > 0 && p.start && nst < MAX_SHELL) {
      const bubbleTravel = p.start.distanceTo(p.pos);
      for (let i = 0; i < S3_SHAPE.bubble.trailing && nst < MAX_SHELL; i++) {
        const seed = (p.seed || 0) * 13.1 + i * 7.3;
        const back = (0.35 + 0.45 * i) * r + 0.2;
        if (back > bubbleTravel) break;
        v.copy(p.pos).addScaledVector(f, -back);
        v.x += (hash(seed, 1) - 0.5) * r; v.y += (hash(seed, 2) - 0.3) * r * 0.8 + p.age * 0.3; v.z += (hash(seed, 3) - 0.5) * r;
        m.compose(v, q.identity(), s.setScalar(r * (0.1 + 0.1 * hash(seed, 4)) * fade));
        const trail = R.shellTrail || (R.shellTrail = createShellTrail(THREE, system.scene, shell.material));
        trail.setMatrixAt(nst, m); setTrackedInstanceColor(trail, nst, color); nst++;
      }
      }
    } else if (kind === 'explosher') {
      if (cam && cam.distanceToSquared(p.pos) > 3600) continue;
      const n = S3_SHAPE.explosher.sparkles, rad = S3_SHAPE.explosher.radius;
      const normalizedSeed = p.seed || 0;
      let coefficients = R.sparkleCoefficients.get(p);
      if (!coefficients || !Object.is(coefficients.seed, normalizedSeed)) {
        if (!coefficients) {
          coefficients = { seed: normalizedSeed, rows: [], harmonicFrames: 0 };
          R.sparkleCoefficients.set(p, coefficients);
        }
        const rows = coefficients.rows;
        for (let i = 0; i < n; i++) {
          const seed = normalizedSeed * 91.7 + i * 3.17;
          const a = hash(seed, 1) * 6.2832, y = 2 * hash(seed, 2) - 1, ring = Math.sqrt(Math.max(0, 1 - y * y));
          const row = rows[i] || (rows[i] = {});
          row.seed = seed; row.x = ring * Math.cos(a); row.y = y; row.z = ring * Math.sin(a);
          row.rate = 1.8 + hash(seed, 5); row.phase = hash(seed, 6); row.d = rad * (0.9 + 0.8 * hash(seed, 3));
          row.fall = 0.35 + 0.3 * hash(seed, 7); row.size = hash(seed, 8);
          row.phaseSin = undefined; row.phaseCos = undefined;
        }
        coefficients.seed = normalizedSeed; coefficients.harmonicFrames = 0;
      }
      // Short-lived/capacity-clipped rounds keep the original expression. For
      // ordinary seed/age ranges, share its age phase after two visible frames.
      // A conservative rounding guard below retains the exact Float32 output.
      const agePhase = p.age * 30;
      const harmonic = Number.isFinite(normalizedSeed) && Math.abs(normalizedSeed) <= 1 &&
        Number.isFinite(agePhase) && agePhase >= 0 && agePhase <= 1800 && MAX_SPARK - nk >= 4 &&
        ++coefficients.harmonicFrames > 2;
      const ageSin = harmonic ? Math.sin(agePhase) : 0, ageCos = harmonic ? Math.cos(agePhase) : 0;
      for (let i = 0; i < n && nk < MAX_SPARK; i++) {
        const c = coefficients.rows[i], seed = c.seed;
        // Presentation calibration, not recovered effect data: a tight uneven
        // glitter cloud sheds short trailing/falling flecks. Do not orbit an
        // expanding spherical halo around the projectile. All 28 points still
        // use the existing batch; simulation and gameplay droplets are untouched.
        const phase = fract(p.age * c.rate + c.phase);
        const shed = Math.min(p.age * 3, phase);
        v.set(c.x, c.y, c.z).multiplyScalar(c.d);
        v.addScaledVector(f, -shed * 0.55 * Math.min(1, sp * 0.05));
        v.y -= shed * shed * c.fall;
        v.add(p.pos);
        sparkPos.array[nk * 3] = v.x; sparkPos.array[nk * 3 + 1] = v.y; sparkPos.array[nk * 3 + 2] = v.z;
        if (harmonic && c.phaseSin === undefined) { c.phaseSin = Math.sin(seed * 10); c.phaseCos = Math.cos(seed * 10); }
        let tw = 0.5 + 0.5 * (harmonic ? ageSin * c.phaseCos + ageCos * c.phaseSin : Math.sin(agePhase + seed * 10));
        let size = (0.04 + 0.07 * tw * c.size) * (1 - 0.6 * shed);
        // Leave ample margin for the bounded angles' different rounding.
        // Near a Float32 midpoint, use the original sin.
        if (harmonic && Math.fround(size - 1e-11) !== Math.fround(size + 1e-11)) {
          tw = 0.5 + 0.5 * Math.sin(agePhase + seed * 10);
          size = (0.04 + 0.07 * tw * c.size) * (1 - 0.6 * shed);
        }
        sparkSize.array[nk] = size;
        nk++;
      }
    }
  }
  bodyData && nb && markAttributeRange(bodyData, 0, nb * 4);
  upload(body, nb); upload(slashH, nh); upload(slashV, nv); upload(shell, ns); upload(core, nc);
  if (R.shellTrail) upload(R.shellTrail, nst);
  if (R.wetSlashV) { R.wetSlashV.castShadow = shadowsOn; upload(R.wetSlashV, nw); }
  if (R.splashLoops.size) drawShooterSplashes(R, system, Number.isFinite(G?.time) ? G.time : 0);
  // SWEPs MuzzleSplash renders at the muzzle attachment every frame
  for (const b of R.sheets.bursts) if (b.owner?.character?.getMuzzle && b.owner.pos) {
    system._muzzle(b.owner, R.v2);
    if (R.v2.distanceToSquared(b.at) < 4) b.at.copy(R.v2);
    if (b.owner.aimDir?.lengthSq?.() > 1e-6) b.dir.copy(b.owner.aimDir).normalize();
  }
  const ink = R.sheets.draw(Number.isFinite(G?.time) ? G.time : 0, cam, R.inkStats || (R.inkStats = {}));
  // Consume the internal result before any later upload hook can reenter draw.
  const sheets = ink.sheets, drills = ink.drills;
  R.sparks.visible = nk > 0; R.sparks.userData.count = nk; R.sparks.geometry.setDrawRange(0, nk);
  if (nk) {
    markAttributeRange(sparkPos, 0, nk * 3);
    markAttributeRange(sparkSize, 0, nk);
  }
  if (out) {
    out.body = nb; out.slashH = nh; out.slashV = nv + nw; out.shell = ns + nst;
    out.core = nc; out.sparkles = nk; out.sheets = sheets; out.drills = drills;
    return out;
  }
  return { body: nb, slashH: nh, slashV: nv + nw, shell: ns + nst, core: nc, sparkles: nk, sheets, drills };
}

// Classify every live projectile before the native pass (which skips
// p.s3Shape), then draw the dedicated meshes. Dependency checks invalidate
// classification after pooled reuse, late ghost metadata or special retagging.
export function installS3ProjectileShapes(api) {
  const { Projectiles, THREE, G } = api || {};
  const P = Projectiles?.prototype;
  if (!P || Object.hasOwn(P, INSTALLED)) return;
  Object.defineProperty(P, INSTALLED, { value: true });
  const draw = P._draw, clear = P.clear;
  P.warmS3Shapes = function () {
    const R = this._s3Shapes || (this._s3Shapes = createRenderer(THREE, this.scene, G));
    return [R.body, R.slashH, R.slashV, R.shell, R.core, R.sparks, R.sheets.mesh, R.sheets.drillMesh];
  };
  P._draw = function (a, b, c) {
    for (const p of this.list) p.s3Shape = cachedS3ShapeKind(p);
    const result = arguments.length === 0 ? draw.call(this)
      : arguments.length === 1 ? draw.call(this, a)
      : arguments.length === 2 ? draw.call(this, a, b)
      : arguments.length === 3 ? draw.call(this, a, b, c)
      : draw.apply(this, arguments);
    // Displayed frames draw the rounds at the actors' shown time instead.
    if (this._viewLag !== undefined) fireS3Shapes(this, THREE, G);
    else this.drawTimedShapes();
    return result;
  };
  P.drawTimedShapes = function () {
    const scratch = G?.renderer
      ? (this._s3ShapeCountsScratch ||= { body: 0, slashH: 0, slashV: 0, shell: 0, core: 0, sparkles: 0, sheets: 0, drills: 0 })
      : null;
    this.s3ShapeCounts = drawS3Shapes(this, THREE, G, scratch);
  };
  if (typeof clear === 'function') P.clear = function (...args) {
    const result = clear.apply(this, args);
    if (this._s3Shapes) { this._s3Shapes.sheets.clear(); this._s3Shapes.splashLoops.clear(); drawS3Shapes(this, THREE, G, this._s3ShapeCountsScratch || null); }
    return result;
  };
}
