import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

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
    composedEnv.includes("    this.terrain.name = 'Terrain';\n    this.terrain.renderOrder = 0.25;\n    this.terrain.frustumCulled = false;"),
    'terrain has renderOrder = 0.25 and preserves frustumCulled = false'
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
