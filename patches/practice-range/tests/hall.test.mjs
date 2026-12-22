// The hall shell, its wall graphics and its light: looks only. Logic-only checks (no rendering).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { rangeRealm, ROOT, SRC } from './harness.mjs';
import { rangeTheme, registerRangeTheme, RANGE_THEME } from '../stage/light.mjs';

async function wallArt() {
  const texts = [], images = [];
  const ctx2d = new Proxy({ measureText: (t) => ({ width: t.length * 20 }), fillText: (t) => texts.push(t) }, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => (o[k] = v, true) });
  const ctx = vm.createContext({ console: { ...console, warn: (m) => images.push(m) }, document: { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) } });
  const mods = new Map();
  const synthetic = (key, values) => { if (!mods.has(key)) mods.set(key, new vm.SyntheticModule(Object.keys(values), function () { for (const [k, v] of Object.entries(values)) this.setExport(k, v); }, { context: ctx })); return mods.get(key); };
  const load = (file) => { if (!mods.has(file)) mods.set(file, new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), { context: ctx, identifier: file })); return mods.get(file); };
  const entry = load(path.join(ROOT, 'patches/practice-range/runtime/wall-art.mjs'));
  await entry.link((spec, from) => {
    if (spec === './strings.mjs') return synthetic(spec, { isJa: true });
    if (spec.endsWith('/ui-icons.js')) return synthetic(spec, { SQUID_PATH: 'M0 0Z' });
    return load(spec === 'three' ? path.join(SRC, 'vendor/three/build/three.module.js') : path.resolve(path.dirname(from.identifier), spec));
  });
  await entry.evaluate();
  return { Art: entry.namespace.RangeWallArt, texts, warnings: images, scene: { add(m) { m.parent = { remove(c) { c.parent = null; } }; } } };
}

test('wall graphics: every panel has its own atlas cell, faces into the hall and costs one draw; touch uses a quarter of the pixels', async () => {
  const f = await wallArt(), high = new f.Art(f.scene, { quality: 'high' }), low = new f.Art(f.scene, { quality: 'high' }, { touch: true });
  assert.deepEqual([high.canvas.width, high.canvas.height, low.canvas.width, low.canvas.height], [2048, 1024, 1024, 512]);
  assert.deepEqual(f.warnings, []);
  const cells = high.cells;
  for (const c of cells) assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 2048 && c.y + c.h <= 1024);
  for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
    const a = cells[i], b = cells[j];
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, 'cells do not overlap');
  }
  const p = high.mesh.geometry.attributes.position, n = high.mesh.geometry.attributes.normal, ix = high.mesh.geometry.index;
  for (let t = 0; t < ix.count; t += 3) {   // triangle winding agrees with the normal, or the panel would be culled
    const [a, b, c] = [0, 1, 2].map((k) => ix.getX(t + k)), v = (i, j) => [p.getX(j) - p.getX(i), p.getY(j) - p.getY(i), p.getZ(j) - p.getZ(i)];
    const u = v(a, b), w = v(a, c), cross = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    assert.ok(cross[0] * n.getX(a) + cross[1] * n.getY(a) + cross[2] * n.getZ(a) > 0);
  }
  for (const s of ['スイムコース', 'ローラーコート', 'カベラボ', '塗りテスト', 'スライドパッド', 'スペシャルアリーナ']) assert.ok(f.texts.includes(s), s);
  let disposed = 0; for (const o of [high.tex, high.mat, high.mesh.geometry]) o.addEventListener('dispose', () => disposed++);
  high.dispose(); assert.equal(disposed, 3); assert.equal(high.mesh.parent, null); low.dispose();
});

test('the hall is visual only and its walls stay outside every test floor', async () => {
  const R = await rangeRealm(), { HALL, WALL_ART, ZONES, NORTH_FACE_Z } = R.ZONES;
  const kit = new R.PropKit(null, { headless: true });
  const hall = R.dressingFor('range').find((it) => it.type === 'range_hall');
  assert.equal((kit.add(hall.type, hall)?.colliders || []).length, 0, 'no collision');
  for (const z of Object.values(ZONES)) assert.ok(z.rect[0] > HALL.west && z.rect[1] < HALL.east && z.rect[3] < HALL.north);
  for (const a of WALL_ART) if (a.zone) {
    const [, , z0, z1] = ZONES[a.zone].rect;
    assert.ok(a.from <= z0 + 0.2 && a.to >= Math.min(z1, NORTH_FACE_Z) - 0.2, a.zone + ' panel spans its own zone');
  }
});

test('range light: its own theme, derived from day; the shared themes are left alone', async () => {
  const day = { sunEl: 39, sunAz: 222, sunIntensity: 3.3, zenith: '#1d6fdc', night: 0, fog: [25, 900], grade: { uExposure: 0.9, uLift: 0 } };
  const themes = { day, sunset: {} }, before = JSON.stringify(day);
  assert.equal(registerRangeTheme(themes), true); const made = themes[RANGE_THEME]; registerRangeTheme(themes);
  assert.equal(themes[RANGE_THEME], made, 'registered once');
  assert.equal(JSON.stringify(day), before);
  assert.ok(made.sunEl > 60 && made.zenith === day.zenith && made.night === 0 && made.grade.uLift === 0);
  assert.deepEqual(Object.keys(rangeTheme(day)).filter((k) => !(k in day)).sort(), ['envK', 'hemiGround', 'hemiGroundK', 'hemiIntensity', 'hemiSky', 'sunColor']);
  assert.equal(registerRangeTheme(undefined), false);
  const R = await rangeRealm();
  assert.equal(R.RANGE_MAP.theme, RANGE_THEME);
  for (const m of R.MAPS) assert.notEqual(m.theme, RANGE_THEME);
});
