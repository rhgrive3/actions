import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeFixture } from './fixture.mjs';

const f = await nativeFixture();
const renderSource = fs.readFileSync(new URL('../runtime/native-render.mjs', import.meta.url), 'utf8');
const levelSource = fs.readFileSync(new URL('../runtime/native-level.mjs', import.meta.url), 'utf8');

const ghostStart = renderSource.indexOf('const NATIVE_GHOST_PROXY_RE=');
const ghostEnd = renderSource.indexOf('export function nativeDisplay(');
const isNativeGhostVisual = new Function(
 renderSource.slice(ghostStart, ghostEnd).replace('export ', '') + '\nreturn isNativeGhostVisual;'
)();

const gridStart = levelSource.indexOf('export function initNativeGrid(');
const layoutStart = levelSource.indexOf('export function layoutNativePaint(');
const initNativeGrid = new Function(
 levelSource.slice(gridStart, layoutStart).replace('export ', '') + '\nreturn initNativeGrid;'
)();
const layoutNativePaint = new Function(
 levelSource.slice(layoutStart).replace('export ', '') + '\nreturn layoutNativePaint;'
)();

test('isNativeGhostVisual hides non-collidable ghost walls, dev proxies, and exploded meshes across all 23 prebuilt stages without touching collidable geometry or legitimate banners', (ctx) => {
 const prebuiltDir = new URL('../../../native-prebuilt/', import.meta.url);
 const stages = fs.readdirSync(prebuiltDir).filter(d => fs.existsSync(new URL(`${d}/stage.json`, prebuiltDir))).sort();
 assert.equal(stages.length, 23);
 const probe = fs.readFileSync(new URL(`${stages[0]}/stage.json`, prebuiltDir), 'utf8');
 if (probe.startsWith('version https://git-lfs.github.com/')) {
  ctx.skip('native-prebuilt stage.json files are Git LFS pointers in no-third-party-assets CI');
  return;
 }

 const hiddenByStage = new Map();
 for (const id of stages) {
  const stage = JSON.parse(fs.readFileSync(new URL(`${id}/stage.json`, prebuiltDir), 'utf8'));
  const mats = stage.manifest.materials || {};
  const hidden = [];
  for (const o of stage.manifest.objects) {
   const isGhost = isNativeGhostVisual(o, mats[o.material]);
   if (o.collidable) assert.equal(isGhost, false, `${id}: collidable object ${o.name} must never be hidden`);
   if (isGhost) hidden.push(o.name);
  }
  hiddenByStage.set(id, new Set(hidden));
 }

 // Shipshape: FloorTestField, 6 giant opaque Canola walls, untextured Aurora dome, and opaque WaveBack mask sheet
 const ship = hiddenByStage.get('shipshape');
 assert.ok(ship.has('CenterPillarNoPaint_NoFld_pCube1517__FloorTestField'));
 assert.ok(ship.has('Aurora_Aurora_1__mAurora'));
 assert.ok(ship.has('FldBG_Twist00Wave_Back2__WaveBack'));
 for (const name of [
  'Fld_Twist00Canola_CanolaA00__CanolaA',
  'Fld_Twist00Canola_CanolaAV00__CanolaAV',
  'Fld_Twist00Canola_CanolaAV01__CanolaAV',
  'Fld_Twist00Canola_CanolaB01__CanolaB',
  'Fld_Twist00Canola_CanolaBV00__CanolaBV',
  'Fld_Twist00Canola_CanolaBV01__CanolaBV',
 ]) assert.ok(ship.has(name), `shipshape should hide ${name}`);

 // Other stages with definite ghost/proxy/exploded defects
 assert.ok(hiddenByStage.get('crableg').has('FldBG_Spider00_pCube195481__shadowMtl00'));
 assert.ok(hiddenByStage.get('crableg').has('FldBG_Spider00_Sea_Sea__DVWaterVa'));
 assert.equal(hiddenByStage.get('crableg').has('FldBG_Spider00_Sea_Sea__DVWater'), false);
 assert.ok(hiddenByStage.get('sturgeon').has('Fld_Nagasaki03_CameraWall_Meshes__CameraWall'));
 assert.ok(hiddenByStage.get('urchin').has('Fld_Crank02_BakeDummy1__BakeDummy'));
 assert.ok(hiddenByStage.get('eeltail').has('Fld_District00_Shadow0__Shadow'));
 assert.ok(hiddenByStage.get('eeltail').has('Obj_District00_MonoA_Train0__PropMonorailTrain'));
 assert.ok(hiddenByStage.get('flounder').has('FldBG_Jyoheki03_Shadow1__CarShadow'));
 assert.ok(hiddenByStage.get('flounder').has('Fld_Jyoheki03_BarberPole_Anim__mJyohekiBarbershopFrame'));
 assert.ok(hiddenByStage.get('flounder').has('FldObj_JyohekiPlayGroundSeesaw_seesaw_1__Starfish00'));
 assert.ok(hiddenByStage.get('hammerhead').has('FldObj_Kaisou04Fest_GroundA1__TownNight'));
 assert.ok(hiddenByStage.get('hammerhead').has('FldObj_Kaisou04Ships_containers1_1__Ships'));
 assert.ok(hiddenByStage.get('inkblot').has('FldObj_Upland03_Car_CarE_Shadow__CarShadow'));
 assert.ok(hiddenByStage.get('inkblot').has('FldObj_Upland03_Car_Car_Buss__CarsSet'));
 assert.ok(hiddenByStage.get('mincemeat').has('FldBG_Scrap01Main_haze__Haze'));
 assert.ok(hiddenByStage.get('mincemeat').has('Obj_Scrap01Guillotine_Hand__Guillotine01'));
 assert.ok(hiddenByStage.get('umami').has('Fld_Factory00_Canola_ReliefA1__CanolaARelief'));
 assert.ok(hiddenByStage.get('umami').has('Fld_Factory00_Canola_ReliefB1__CanolaBRelief'));
 assert.ok(hiddenByStage.get('robo').has('DObj_Cross00_Car_CarSetCompact__DVCarSet'));
 assert.ok(hiddenByStage.get('robo').has('DObj_Cross00_DeliveryRobotAndCar_CarSetCompact__DVCarSet'));
 assert.ok(hiddenByStage.get('robo').has('DObj_Cross00_DeliveryRobot_Body_low_1__DeliveryRobot00'));

 // Legitimate multi-quad Canola banners & alpha-masked water edges must remain visible
 assert.equal(hiddenByStage.get('wahoo').has('Fld_Carousel03_M_CanolaA__CanolaA'), false);
 assert.equal(hiddenByStage.get('museum').has('FldObj_Pivot03_PackPnt_MV_DummyArt_CanolaA__CanolaA'), false);
 assert.equal(hiddenByStage.get('wahoo').has('FldBG_Carousel03_wave1__DV_WaterEdge'), false);
});

test('nativeDisplay omits ghost visual walls while still rendering collidable geometry', () => {
 const vertices = new Float32Array([
  0, 0, 0, 0, 1, 0, 0, 0,
  2, 0, 0, 0, 1, 0, 1, 0,
  0, 0, 2, 0, 1, 0, 0, 1,
 ]);
 const indices = new Uint32Array([0, 1, 2]);
 const data = {
  vertices,
  indices,
  manifest: {
   sourceMode: 'browser-direct',
   materials: {
    RealFloor: { albedo: 'floor.png' },
    CenterPillarNoPaint_NoFld_FloorTestField: {},
    Fld_Twist00Canola_CanolaAV: { albedo: 'CanolaAV_Alb.png', hasAlpha: false, maps: {} },
    FldBG_Twist00Wave_WaveBack: { albedo: 'WaveBack_Alb.0.png', hasAlpha: false, maps: {} },
   },
   objects: [
    { name: 'Fld_RealFloor', material: 'RealFloor', active: true, collidable: true, vo: 0, vc: 3, io: 0, ic: 3, bounds: [[0, 0, 0], [2, 0, 2]] },
    { name: 'CenterPillarNoPaint_NoFld_pCube1517__FloorTestField', material: 'CenterPillarNoPaint_NoFld_FloorTestField', active: true, collidable: false, vo: 0, vc: 3, io: 0, ic: 3, bounds: [[0, 0, 0], [2, 0, 2]] },
    { name: 'Fld_Twist00Canola_CanolaAV00__CanolaAV', material: 'Fld_Twist00Canola_CanolaAV', active: true, collidable: false, vo: 0, vc: 3, io: 0, ic: 3, bounds: [[0, -10, 47], [31, 18, 47]] },
    { name: 'FldBG_Twist00Wave_Back2__WaveBack', material: 'FldBG_Twist00Wave_WaveBack', active: true, collidable: false, background: true, vo: 0, vc: 3, io: 0, ic: 3, bounds: [[-72, -1.5, -151], [70, -1.4, 376]] },
   ],
  },
 };
 const display = f.nativeDisplay(data, new Map(), 'high');
 assert.equal(display.group.children.length, 1);
 display.dispose();
});

test('layoutNativePaint skips unreachable OOB faces, tiers tiny non-turf bevels, and initNativeGrid excludes unmapped faces from turfTotal', () => {
 const faces = [
  // Playable floor (must keep full ppm & pad=2)
  { id: 0, paintable: true, turf: true, su: 10, sv: 10, area: 100, bounds: [[-5, 0, -5], [5, 0.1, 5]], grid: 0, nu: 2, nv: 2, cu: 0.25, cv: 0.25 },
  // Playable normal wall (must keep full ppm & pad=2)
  { id: 1, paintable: true, turf: false, su: 6, sv: 4, area: 24, bounds: [[-5, 0, 5], [1, 4, 5.1]], grid: 4, nu: 2, nv: 2, cu: 0.25, cv: 0.25 },
  // Tiny non-turf bevel (lowTier: pad=1, ppm<=2)
  { id: 2, paintable: true, turf: false, su: 0.2, sv: 0.2, area: 0.04, bounds: [[0, 1, 0], [0.2, 1.2, 0.2]], grid: 8, nu: 1, nv: 1, cu: 0.25, cv: 0.25 },
  // Sparse diagonal beam (lowTier: pad=1, ppm<=2)
  { id: 3, paintable: true, turf: false, su: 10, sv: 10, area: 5, bounds: [[-5, 2, -5], [5, 12, 5]], grid: 9, nu: 1, nv: 1, cu: 0.25, cv: 0.25 },
  // Unreachable OOB high-altitude crane/roof (atlas=null, excluded from turfTotal)
  { id: 4, paintable: true, turf: true, su: 10, sv: 10, area: 100, bounds: [[-5, 35, -5], [5, 35.1, 5]], grid: 10, nu: 2, nv: 2, cu: 0.25, cv: 0.25 },
  // Unreachable OOB outside XZ bounds (atlas=null)
  { id: 5, paintable: true, turf: true, su: 10, sv: 10, area: 100, bounds: [[80, 0, 0], [90, 0.1, 10]], grid: 14, nu: 2, nv: 2, cu: 0.25, cv: 0.25 },
 ];
 const mask = new Uint8Array(18).fill(1);
 const level = {
  bounds: { minX: -32, maxX: 32, minZ: -72.5, maxZ: 72.5 },
  spawnPads: [{ y: 6.08 }],
  faces,
  mask,
 };
 const paint = { level, size: 512, _tryPack: f.PaintSystem.prototype._tryPack };
 layoutNativePaint(paint, 18);
 initNativeGrid(paint);

 assert.ok(paint.ppm >= 8, `expected high ppm, got ${paint.ppm}`);
 assert.equal(faces[0].atlas.ppm, paint.ppm);
 assert.equal(faces[0].atlas.pad, 2);
 assert.equal(faces[1].atlas.ppm, paint.ppm);
 assert.equal(faces[1].atlas.pad, 2);
 assert.equal(faces[2].atlas.pad, 1);
 assert.ok(faces[2].atlas.ppm <= 2);
 assert.equal(faces[3].atlas.pad, 1);
 assert.ok(faces[3].atlas.ppm <= 2);
 assert.equal(faces[4].atlas, null);
 assert.equal(faces[5].atlas, null);
 // Only playable turf face 0 (2x2=4 cells) should count toward turfTotal, not OOB faces 4 & 5
 assert.equal(paint.turfTotal, 4);
 assert.equal(faces[4].nativeEmpty, true);
 assert.equal(faces[5].nativeEmpty, true);
 // Unmapped OOB face cells must be marked dead so scoring.mjs & minimap.js exclude them
 for (let k = faces[4].grid; k < faces[4].grid + faces[4].nu * faces[4].nv; k++) assert.equal(paint.dead[k], 1);
 for (let k = faces[5].grid; k < faces[5].grid + faces[5].nu * faces[5].nv; k++) assert.equal(paint.dead[k], 1);
});
