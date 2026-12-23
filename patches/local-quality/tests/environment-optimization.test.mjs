import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { installPrivateTrackingRenderer } from '../../splatoon3/runtime/private-tracking-render.mjs';

const read = relative => fs.readFileSync(fileURLToPath(new URL('../../../' + relative, import.meta.url)), 'utf8');
const rawEnv = read('inkwave-public/src/world/environment.js');
const composedEnv = adaptBuildSource('src/world/environment.js', rawEnv);

function extractWriteRects(source) {
  const start = source.indexOf('  _writeRects(rects = this.footprint) {');
  const end = source.indexOf('\n  _writeWet(', start);
  assert.ok(start >= 0 && end > start, '_writeRects method boundary in composed environment.js');
  const body = source.slice(start, end);
  return new Function('return class EnvSlice {\n' + body + '\n}')();
}

function makeVec4(x = 0, y = 0, z = 0, w = 0) {
  return {
    x, y, z, w,
    set(nx, ny, nz, nw) { this.x = nx; this.y = ny; this.z = nz; this.w = nw; return this; },
  };
}

function makeVec2(x = 1, y = 0) {
  return {
    x, y,
    set(nx, ny) { this.x = nx; this.y = ny; return this; },
  };
}

function makeEnvInstance(maxRects = 32) {
  const EnvSlice = extractWriteRects(composedEnv);
  const env = new EnvSlice();
  env.footprint = [];
  env.U = {
    uRects: { value: Array.from({ length: maxRects }, () => makeVec4()) },
    uRectAx: { value: Array.from({ length: maxRects }, () => makeVec2()) },
    uRectCount: { value: 0 },
    uDeckBounds: { value: makeVec4(1e5, 1e5, 1e5, 1e5) },
  };
  return env;
}

function sdRect(px, pz, b) {
  const cx = (b.x + b.z) * 0.5, cz = (b.y + b.w) * 0.5;
  const hx = (b.z - b.x) * 0.5, hz = (b.w - b.y) * 0.5;
  const qx = Math.abs(px - cx) - hx, qz = Math.abs(pz - cz) - hz;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
}

function sdORect(px, pz, r) {
  const dx = px - r.cx, dz = pz - r.cz;
  const qx = Math.abs(dx * r.ax + dz * r.az) - r.hx;
  const qz = Math.abs(-dx * r.az + dz * r.ax) - r.hz;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
}

function sdDeckList(px, pz, list) {
  let d = 1e5;
  for (const r of list) d = Math.min(d, sdORect(px, pz, r));
  return d;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function swellAmp(dd) {
  return 0.035 + (0.16 - 0.035) * smoothstep(3, 70, dd);
}

function aabbRect(minX, maxX, minZ, maxZ) {
  return {
    minX, maxX, minZ, maxZ,
    cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2,
    hx: (maxX - minX) / 2, hz: (maxZ - minZ) / 2,
    ax: 1, az: 0, aligned: true,
  };
}

test('distant sea getShadowMask skip is injected in both non-marina SEA_FRAG and marina GLSL_SEA_MARINA', () => {
  assert.ok(
    composedEnv.includes('  float sm = (dEdge > 45.0 || dist > 140.0) ? 1.0 : getShadowMask();'),
    'non-marina SEA_FRAG skips getShadowMask when dEdge > 45.0 || dist > 140.0'
  );
  assert.ok(
    !composedEnv.includes('  float sm = getShadowMask();'),
    'unguarded non-marina getShadowMask removed'
  );
  assert.ok(
    composedEnv.includes('  float shadow = (dA > 45.0 || dist > 140.0) ? 1.0 : getShadowMask();'),
    'marina GLSL_SEA_MARINA skips getShadowMask when dA > 45.0 || dist > 140.0'
  );
  assert.ok(
    !composedEnv.includes('  float shadow = getShadowMask();'),
    'unguarded marina getShadowMask removed'
  );
  assert.ok(
    composedEnv.includes('    float lit = getShadowMask();'),
    'waterline caustic getShadowMask remains intact'
  );
});

test('SEA_VERT guards sdDeck(worldPosition.xz) with uDeckBounds >= 70.0', () => {
  assert.ok(
    composedEnv.includes('uniform int uRectCount;\nuniform vec4 uDeckBounds;'),
    'uDeckBounds declared in GLSL_DECK'
  );
  assert.ok(
    composedEnv.includes('  float dBv = sdRect(worldPosition.xz, uDeckBounds);\n  float dd = dBv >= 70.0 ? dBv : sdDeck(worldPosition.xz);'),
    'SEA_VERT uses uDeckBounds guard before sdDeck'
  );
  assert.ok(
    !composedEnv.includes('\n  float dd = sdDeck(worldPosition.xz);'),
    'unguarded SEA_VERT sdDeck call removed'
  );
});

test('far opaque scenery meshes set renderOrder = 0.25 without changing frustumCulled contracts', () => {
  assert.ok(
    composedEnv.includes("qMesh.name = qMeshes.length ? ('Terrain:q' + q) : 'Terrain';\n        qMesh.renderOrder = 0.25;\n        qMesh.frustumCulled = true;"),
    'terrain partitions into 4 directional frustum-culled quadrants with renderOrder = 0.25'
  );
  assert.ok(
    composedEnv.includes('for (let i = 1; i < qMeshes.length; i++) this.terrain.add(qMeshes[i]);'),
    'additional terrain quadrants are parented under this.terrain for reflection hiding and teardown'
  );
  assert.ok(
    composedEnv.includes("    this.staticScenery.name = 'FarScenery';\n    this.staticScenery.renderOrder = 0.25;\n    this.staticScenery.frustumCulled = false;"),
    'staticScenery has renderOrder = 0.25 and preserves frustumCulled = false'
  );
  assert.ok(
    composedEnv.includes("    this.city.name = 'CitySkyline';\n    this.city.renderOrder = 0.25;\n    geo.computeBoundingSphere(); geo.boundingSphere.radius += Math.max(1e-4, geo.boundingSphere.radius * 1e-6); this.city.frustumCulled = true;"),
    'city has renderOrder = 0.25 and preserves frustumCulled = true'
  );
  assert.ok(
    composedEnv.includes("    treeInst.name = 'Trees';\n    treeInst.computeBoundingSphere(); treeInst.frustumCulled = true;\n    this.root.add(treeInst);\n    this.trees = treeInst;\n    this.trees.renderOrder = 0.25;"),
    'trees has renderOrder = 0.25 and preserves frustumCulled = true'
  );
});

test('_writeRects compresses duplicate and contained axis-aligned rects while preserving oriented and partial-overlap rects', () => {
  const env = makeEnvInstance(32);
  const outer = aabbRect(-20, 20, -10, 10);
  const dupOuter = aabbRect(-20, 20, -10, 10);
  const inner = aabbRect(-5, 5, -4, 4);
  const innerNested = aabbRect(-2, 2, -2, 2);
  const quarterDup = { cx: 0, cz: 0, hx: 4, hz: 5, ax: 0, az: 1 }; // rotated 90deg -> x in [-5,5], z in [-4,4], contained in outer
  const partialOverlap = aabbRect(10, 30, -6, 6); // extends past x=20 -> must be kept
  const abutting = aabbRect(-30, -20, -10, 10); // touches x=-20 -> must be kept
  const angle = Math.PI / 6;
  const oriented = { cx: 0, cz: 25, hx: 8, hz: 3, ax: Math.cos(angle), az: Math.sin(angle), aligned: false };

  const input = [inner, dupOuter, outer, innerNested, quarterDup, partialOverlap, abutting, oriented];
  const snapshot = input.map(r => ({ ...r }));
  env._writeRects(input);

  // Input array must not be mutated
  assert.deepEqual(input, snapshot, 'caller rects array is not mutated');

  // Expect 4 rects: outer (deduped, subsumes inner/innerNested/quarterDup), partialOverlap, abutting, oriented
  assert.equal(env.U.uRectCount.value, 4, 'duplicate and contained axis-aligned rects compressed from 8 to 4');

  // Extract uploaded rects
  const uploaded = [];
  for (let i = 0; i < env.U.uRectCount.value; i++) {
    const v = env.U.uRects.value[i];
    const a = env.U.uRectAx.value[i];
    uploaded.push({ cx: v.x, cz: v.y, hx: v.z, hz: v.w, ax: a.x, az: a.y });
  }

  // Verify exact SDF equivalence across a dense grid (interior, boundary, near, and far > 70m)
  const b = env.U.uDeckBounds.value;
  for (let px = -120; px <= 120; px += 5) {
    for (let pz = -120; pz <= 120; pz += 5) {
      const origSd = sdDeckList(px, pz, input);
      const compSd = sdDeckList(px, pz, uploaded);
      assert.ok(
        Math.abs(origSd - compSd) < 1e-6,
        `exact SDF match at (${px}, ${pz}): orig=${origSd} comp=${compSd}`
      );
      // Verify SEA_VERT uDeckBounds guard equivalence for swellAmp
      const dBv = sdRect(px, pz, b);
      const guardedDd = dBv >= 70 ? dBv : compSd;
      assert.ok(
        Math.abs(swellAmp(origSd) - swellAmp(guardedDd)) < 1e-9,
        `SEA_VERT swellAmp match at (${px}, ${pz}): orig=${swellAmp(origSd)} guarded=${swellAmp(guardedDd)}`
      );
    }
  }

  // Verify tight uDeckBounds AABB covers oriented rect too
  const ex = Math.abs(oriented.ax) * oriented.hx + Math.abs(oriented.az) * oriented.hz;
  const ez = Math.abs(oriented.az) * oriented.hx + Math.abs(oriented.ax) * oriented.hz;
  assert.ok(Math.abs(b.x - (-30)) < 1e-6, 'uDeckBounds minX');
  assert.ok(Math.abs(b.z - 30) < 1e-6, 'uDeckBounds maxX');
  assert.ok(Math.abs(b.y - (-10)) < 1e-6, 'uDeckBounds minZ');
  assert.ok(Math.abs(b.w - (oriented.cz + ez)) < 1e-6, 'uDeckBounds maxZ includes oriented rect');
  assert.ok(ex > 0);
});

test('_writeRects handles empty input and caps count at uRects buffer capacity', () => {
  const env = makeEnvInstance(4);
  env._writeRects([]);
  assert.equal(env.U.uRectCount.value, 0);
  assert.deepEqual(
    [env.U.uDeckBounds.value.x, env.U.uDeckBounds.value.y, env.U.uDeckBounds.value.z, env.U.uDeckBounds.value.w],
    [1e5, 1e5, 1e5, 1e5]
  );

  // 6 distinct non-overlapping rects into buffer of size 4
  const many = Array.from({ length: 6 }, (_, i) => aabbRect(i * 10, i * 10 + 4, 0, 4));
  env._writeRects(many);
  assert.equal(env.U.uRectCount.value, 4, 'capped at U.uRects.value.length');
});

test('composed map3-art spatially partitions metal/foliage/stone/wood with identical triangle count', async () => {
  const vm = await import('node:vm');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
  const map3Src = fs.readFileSync(path.join(ROOT, 'inkwave-public/src/world/stages/map3-art.js'), 'utf8');
  const composedMap3 = adaptBuildSource('src/world/stages/map3-art.js', map3Src);
  assert.ok(composedMap3.includes("const split4 = key === 'metal' || key === 'foliage';"), 'composed map3-art includes 4-quadrant split');
  assert.ok(composedMap3.includes("const split2 = key === 'stone' || key === 'wood';"), 'composed map3-art includes 2-half split');

  const runRealm = async (useComposed) => {
    const context = vm.createContext({ console });
    const cache = new Map();
    const load = (file) => {
      if (file.startsWith(path.join(ROOT, 'src') + path.sep)) file = path.join(ROOT, 'inkwave-public', path.relative(ROOT, file));
      if (cache.has(file)) return cache.get(file);
      const src = useComposed && file.endsWith(path.join('src', 'world', 'stages', 'map3-art.js'))
        ? composedMap3
        : fs.readFileSync(file, 'utf8');
      const m = new vm.SourceTextModule(src, { context, identifier: file });
      cache.set(file, m);
      return m;
    };
    const entry = new vm.SourceTextModule(
      `export * as THREE from 'three';
       export * from './src/world/stages/map3-art.js';
       export * from './src/world/stages/map3-layout.js';`,
      { context, identifier: path.join(ROOT, 'inkwave-public', useComposed ? 'map3-comp.js' : 'map3-raw.js') }
    );
    await entry.link((specifier, importer) => load(
      specifier === 'three'
        ? path.join(ROOT, 'inkwave-public/vendor/three/build/three.module.js')
        : specifier.startsWith('three/addons/')
          ? path.join(ROOT, 'inkwave-public/vendor/three/jsm', specifier.slice('three/addons/'.length))
          : path.resolve(path.dirname(importer.identifier), specifier)
    ));
    await entry.evaluate();
    const { THREE: T, MAP3_LAYOUTS, createMap3Art } = entry.namespace;
    const art = createMap3Art(new T.Scene(), { layout: MAP3_LAYOUTS.tidewater }, { quality: 'high' });
    const info = {
      triangles: art.stats.triangles,
      draws: art.stats.draws,
      names: art.group.children.map(m => m.name),
      allCulled: art.group.children.every(m => m.frustumCulled === true && m.geometry.boundingSphere?.radius > 0),
    };
    art.dispose();
    return info;
  };

  const raw = await runRealm(false);
  const comp = await runRealm(true);
  assert.equal(comp.triangles, raw.triangles, 'total triangle count must remain 100% identical (0 visual tradeoff)');
  assert.equal(comp.allCulled, true, 'all partitioned meshes have frustumCulled = true and valid boundingSphere');
  assert.ok(comp.names.filter(n => n.startsWith('map3:tidewater:metal:q')).length >= 2, 'metal split into quadrants');
  assert.ok(comp.names.filter(n => n.startsWith('map3:tidewater:foliage:q')).length >= 2, 'foliage split into quadrants');
  assert.ok(comp.names.filter(n => n.startsWith('map3:tidewater:stone:')).length >= 2, 'stone split into N/S halves');
  assert.ok(comp.names.filter(n => n.startsWith('map3:tidewater:wood:')).length >= 2, 'wood split into N/S halves');
});

test('composed levelMaterial gates alphaToCoverage on MSAA and keeps ripple/wake guards', () => {
  const inkSrc = fs.readFileSync(new URL('../../../inkwave-public/src/world/inkShading.js', import.meta.url), 'utf8');
  const composedInk = adaptBuildSource('src/world/inkShading.js', inkSrc);
  assert.ok(composedInk.includes('uniform int uRipActiveCount;'), 'inkShading declares uRipActiveCount');
  assert.ok(composedInk.includes('if (i >= uRipActiveCount) break;'), 'inkShading breaks at active ripple count');

  const lvlSrc = fs.readFileSync(new URL('../../../inkwave-public/src/world/levelMaterial.js', import.meta.url), 'utf8');
  const composedLvl = adaptBuildSource('src/world/levelMaterial.js', lvlSrc);
  assert.ok(composedLvl.includes('mat.alphaToCoverage = false;'), 'levelMaterial defaults alphaToCoverage off');
  assert.ok(composedLvl.includes('mat.alphaToCoverage = msaa;'), 'levelMaterial enables alphaToCoverage only for MSAA targets');
  assert.ok(composedLvl.includes('float wFar = 1.0 - smoothstep(0.05, 0.16, length(fwidth(vWPos)));\n  if (gInk > 0.01 && wFar > 0.0)'), 'levelMaterial hoists wFar before swim-wake loop');
});

test('composed shadowcache swaps hero/game characters to far-tier silhouette during 2048 arena shadow pass', () => {
  const scSrc = fs.readFileSync(new URL('../../../inkwave-public/src/core/shadowcache.js', import.meta.url), 'utf8');
  const composedSc = adaptBuildSource('src/core/shadowcache.js', scSrc);
  assert.ok(composedSc.includes('const farSet = c.lodSets?.[2];'), 'shadowcache checks far-tier lodSet');
  assert.ok(composedSc.includes('for (let si = 0; si < swapped.length; si += 2) swapped[si].visible = swapped[si + 1];'), 'shadowcache restores exact visibility in finally');
});

test('composed map3-art waterfrontQuays eliminates coplanar top-face Z-fighting on Kelpline and Tidewater', async () => {
  const vm = await import('node:vm');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
  const map3Src = fs.readFileSync(path.join(ROOT, 'inkwave-public/src/world/stages/map3-art.js'), 'utf8');
  const composedMap3 = adaptBuildSource('src/world/stages/map3-art.js', map3Src);

  const context = vm.createContext({ console });
  const cache = new Map();
  const load = (file) => {
    if (file.startsWith(path.join(ROOT, 'src') + path.sep)) file = path.join(ROOT, 'inkwave-public', path.relative(ROOT, file));
    if (cache.has(file)) return cache.get(file);
    const src = file.endsWith(path.join('src', 'world', 'stages', 'map3-art.js'))
      ? composedMap3
      : fs.readFileSync(file, 'utf8');
    const m = new vm.SourceTextModule(src, { context, identifier: file });
    cache.set(file, m);
    return m;
  };
  const entry = new vm.SourceTextModule(
    `export * as THREE from 'three';
     export * from './src/world/stages/map3-art.js';
     export * from './src/world/stages/map3-layout.js';`,
    { context, identifier: path.join(ROOT, 'inkwave-public', 'map3-quay-zfight-check.js') }
  );
  await entry.link((specifier, importer) => load(
    specifier === 'three'
      ? path.join(ROOT, 'inkwave-public/vendor/three/build/three.module.js')
      : specifier.startsWith('three/addons/')
        ? path.join(ROOT, 'inkwave-public/vendor/three/jsm', specifier.slice('three/addons/'.length))
        : path.resolve(path.dirname(importer.identifier), specifier)
  ));
  await entry.evaluate();
  const { THREE: T, MAP3_LAYOUTS, createMap3Art } = entry.namespace;

  for (const stageId of ['kelpline', 'tidewater']) {
    const art = createMap3Art(new T.Scene(), { layout: MAP3_LAYOUTS[stageId] }, { quality: 'high' });
    const records = art.group.userData.map3Art.records.filter(r => /^waterfront-quay-/.test(r.id));
    assert.ok(records.length > 0, `${stageId}: waterfront-quay records exist`);
    // Inspect ALL upward-facing stone triangles at y = topY in the exterior waterfront zone (|x| > 40)
    // without deduping identical bounds or filtering out shorter plinths (ferry-terminal / market-pavilion).
    const topY = stageId === 'kelpline' ? 2.5 : 1.4;
    const tris = [];
    for (const child of art.group.children) {
      if (!child.name.includes(':stone')) continue;
      const pos = child.geometry.getAttribute('position');
      const idx = child.geometry.getIndex();
      const triCount = idx ? idx.count / 3 : pos.count / 3;
      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        const y0 = pos.getY(i0), y1 = pos.getY(i1), y2 = pos.getY(i2);
        if (Math.abs(y0 - topY) < 1e-3 && Math.abs(y1 - topY) < 1e-3 && Math.abs(y2 - topY) < 1e-3) {
          const ax = pos.getX(i0), az = pos.getZ(i0);
          const bx = pos.getX(i1), bz = pos.getZ(i1);
          const cx = pos.getX(i2), cz = pos.getZ(i2);
          // Cross product Y component > 0 means upward-facing (+Y normal)
          const crossY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
          if (crossY <= 1e-6) continue;
          const minX = Math.min(ax, bx, cx), maxX = Math.max(ax, bx, cx);
          const minZ = Math.min(az, bz, cz), maxZ = Math.max(az, bz, cz);
          if (Math.abs((minX + maxX) * 0.5) > 40) {
            tris.push({ pts: [[ax, az], [bx, bz], [cx, cz]], minX, maxX, minZ, maxZ });
          }
        }
      }
    }
    // Verify no two upward-facing coplanar triangles at y = topY overlap in 2D XZ interior area
    // (a quad split along its diagonal shares only an edge, so its 2D interior intersection area is 0).
    const area2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const clipPoly = (poly, p1, p2) => {
      const out = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const da = area2(p1, p2, a), db = area2(p1, p2, b);
        if (da >= -1e-7) out.push(a);
        if ((da > 1e-7 && db < -1e-7) || (da < -1e-7 && db > 1e-7)) {
          const t = da / (da - db);
          out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
      }
      return out;
    };
    const overlapArea = (t1, t2) => {
      let poly = t1.pts;
      // Ensure CCW orientation in XZ for clipping
      const clipEdges = area2(t2.pts[0], t2.pts[1], t2.pts[2]) >= 0 ? t2.pts : [t2.pts[0], t2.pts[2], t2.pts[1]];
      for (let i = 0; i < 3 && poly.length >= 3; i++) {
        poly = clipPoly(poly, clipEdges[i], clipEdges[(i + 1) % 3]);
      }
      if (poly.length < 3) return 0;
      let sum = 0;
      for (let i = 1; i < poly.length - 1; i++) sum += area2(poly[0], poly[i], poly[i + 1]);
      return Math.abs(sum) * 0.5;
    };
    assert.ok(tris.length >= 8, `${stageId}: expected at least 8 upward waterfront triangles at y=${topY}, got ${tris.length}`);
    for (let i = 0; i < tris.length; i++) {
      for (let j = i + 1; j < tris.length; j++) {
        if (tris[i].maxX <= tris[j].minX + 1e-4 || tris[j].maxX <= tris[i].minX + 1e-4) continue;
        if (tris[i].maxZ <= tris[j].minZ + 1e-4 || tris[j].maxZ <= tris[i].minZ + 1e-4) continue;
        const a = overlapArea(tris[i], tris[j]);
        assert.ok(a <= 1e-3, `${stageId}: coplanar y=${topY} triangles overlap with area ${a.toFixed(4)}: ${JSON.stringify(tris[i].pts)} vs ${JSON.stringify(tris[j].pts)}`);
      }
    }
    art.dispose();
  }
});

test('composed reflection certifies only stock rendering and its direct private-tracking wrapper', () => {
  const rel = 'vendor/three/build/three.module.js';
  const composed = adaptBuildSource(rel, read('inkwave-public/' + rel));
  // Exercise the actual injected methods with a minimal WebGL constructor
  // scope. The installer below is the real runtime, not a capability stub.
  const start = composed.indexOf('\t\tconst {\n\t\t\trender: iwPlanarRender');
  const method = composed.indexOf('\t\tthis._iwUpdatesPlanarReflectionWorld =', start);
  const end = composed.indexOf('\n\t\t};', method);
  assert.ok(start >= 0 && method > start && end > method);
  const Renderer = new Function(`return function Renderer() {
    const _this = this;
    let _isContextLost = false, _nodesHandler = null;
    this.render = function (source, camera) { return [this, source, camera]; };
    for (const hook of ['getRenderTarget', 'setRenderTarget', 'clear', 'getClearColor', 'getClearAlpha', 'setClearColor']) {
      this[hook] = function () {};
    }
    this.loseContext = () => { _isContextLost = true; };
    this.installNodes = () => { _nodesHandler = {}; };
    ${composed.slice(start, end + '\n\t\t};'.length)}
  }`)();
  const Scene = class {};
  const scene = new Scene();
  const camera = {}, reflectedCamera = {};
  const r = new Renderer();
  const G = { scene, camera, match: { local: { alive: true }, state: 'playing', actors: [{}] } };
  let attach = installPrivateTrackingRenderer({ G, THREE: { Scene } }, () => {
    assert.fail('tracking must never observe actors for a reflection');
  });
  assert.equal(r._iwUpdatesPlanarReflectionWorld(), true, 'unwrapped stock renderer');
  G.renderer = r;
  attach();
  const wrapped = r.render;
  assert.equal(r._iwUpdatesPlanarReflectionWorld(), true, 'late installation certifies the actual wrapper');
  attach();
  assert.equal(r.render, wrapped, 'repeat attachment does not stack wrappers');
  assert.deepEqual(r.render(scene, reflectedCamera), [r, scene, reflectedCamera],
    'reflection delegates to the original renderer, binding and result unchanged');
  r.render = function (...args) { return wrapped.apply(this, args); };
  assert.equal(r._iwUpdatesPlanarReflectionWorld(), false, 'unknown outer hook is not certified');
  r.render = wrapped;
  const clear = r.clear;
  r.clear = function (...args) { return clear.apply(this, args); };
  assert.equal(r._iwUpdatesPlanarReflectionWorld(), false, 'unknown target/clear hook still opts out');
  r.clear = clear;
  assert.equal(r._iwUpdatesPlanarReflectionWorld(), true);
  r.loseContext();
  assert.equal(r._iwUpdatesPlanarReflectionWorld(), false, 'lost context has no guaranteed update');

  const withNodes = new Renderer();
  G.renderer = withNodes;
  attach();
  withNodes.installNodes();
  assert.equal(withNodes._iwUpdatesPlanarReflectionWorld(), false, 'node handler can observe pre-render state');

  const innerHook = new Renderer();
  const stock = innerHook.render;
  innerHook.render = function (...args) { return stock.apply(this, args); };
  G.renderer = innerHook;
  attach();
  assert.equal(innerHook._iwUpdatesPlanarReflectionWorld(), false, 'tracking around an unknown original stays conservative');
  assert.deepEqual(innerHook.render(scene, reflectedCamera), [innerHook, scene, reflectedCamera]);
});
