import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readUpstream = (rel) => fs.readFileSync(path.join(ROOT, 'inkwave-public', rel), 'utf8');

test('mapK locks cleanly at 1 while mapOpen is true (no sawtooth oscillation at 60Hz or 30Hz)', async () => {
  const f = await fixture({ productionComposition: true });
  f.G.settings = { fov: 82, cameraShake: 0 };
  f.G.level = {
    layout: 'test-stage',
    bounds: { minX: -50, maxX: 50, minY: 0, maxY: 20, minZ: -90, maxZ: 90 },
  };

  for (const dt of [1 / 60, 1 / 30]) {
    const cam = new f.THREE.PerspectiveCamera(60, 1024 / 768, 0.15, 6500);
    const rig = new f.CameraRig(cam);
    rig.mode = rig._prevMode = 'follow';
    rig._follow = () => {};
    rig.update(dt);

    rig.mapOpen = true;
    let reachedFull = false;
    let settledPos = null;
    for (let i = 0; i < 80; i++) {
      rig.update(dt);
      if (reachedFull) {
        assert.equal(rig.mapK, 1, `dt=${dt}: mapK must stay locked at 1 after reaching full open (got ${rig.mapK})`);
        assert.equal(cam.fov, 30, `dt=${dt}: cam.fov must stay locked at 30`);
        assert.equal(cam.position.distanceTo(settledPos), 0, `dt=${dt}: diorama camera position must not jitter`);
      } else if (rig.mapK === 1) {
        reachedFull = true;
        settledPos = cam.position.clone();
      }
    }
    assert.equal(reachedFull, true, `dt=${dt}: mapK must reach 1`);
  }
});

test('4:3 iPad and iPad Pro map open/close transitions smoothly without 14.5-degree FOV snap', async () => {
  const f = await fixture({ productionComposition: true });
  f.G.settings = { fov: 82, cameraShake: 0 };
  f.G.level = {
    layout: 'test-stage',
    bounds: { minX: -50, maxX: 50, minY: 0, maxY: 20, minZ: -90, maxZ: 90 },
  };

  for (const [w, h] of [[1024, 768], [1180, 820], [1280, 720]]) {
    const cam = new f.THREE.PerspectiveCamera(60, w / h, 0.15, 6500);
    const rig = new f.CameraRig(cam);
    rig.mode = rig._prevMode = 'follow';
    rig._follow = () => {};
    rig.update(1 / 60);
    const battleFov = cam.fov;
    assert.equal(cam.userData.s3BattleFrame, true, `${w}x${h}: battle frame active before map open`);

    // Open map and step frame-by-frame to full diorama.
    rig.mapOpen = true;
    let prevFov = battleFov;
    for (let i = 0; i < 40; i++) {
      rig.update(1 / 60);
      if (i === 0) {
        assert.equal(cam.userData.s3BattleFrame, false, `${w}x${h}: battle crop disabled on map open`);
        assert.ok(Math.abs(cam.fov - battleFov) < 0.25, `${w}x${h}: frame 0 must not snap FOV (delta=${(cam.fov - battleFov).toFixed(2)} deg)`);
      }
      assert.ok(cam.fov <= prevFov + 1e-6, `${w}x${h}: opening FOV must decrease monotonically`);
      prevFov = cam.fov;
    }
    assert.equal(cam.fov, 30, `${w}x${h}: diorama should reach and hold DIO_FOV=30`);

    // Close map and step back to battle follow.
    rig.mapOpen = false;
    for (let i = 0; i < 40; i++) {
      rig.update(1 / 60);
      assert.ok(cam.fov >= prevFov - 1e-6, `${w}x${h}: closing FOV must increase monotonically`);
      if (rig.mapK === 0 && prevFov !== battleFov) {
        assert.ok(Math.abs(cam.fov - prevFov) < 0.5, `${w}x${h}: final close frame must not snap FOV (delta=${(cam.fov - prevFov).toFixed(2)} deg)`);
      }
      prevFov = cam.fov;
    }
    assert.ok(Math.abs(cam.fov - battleFov) < 1e-6, `${w}x${h}: battle FOV should restore cleanly`);
    assert.equal(cam.userData.s3BattleFrame, true, `${w}x${h}: battle frame should restore after map close`);
  }
});

test('overhead diorama smoothly raises camera.near to prevent Z-fighting while keeping gameCam.near at 0.15', async () => {
  const f = await fixture({ productionComposition: true });
  f.G.settings = { fov: 82, cameraShake: 0 };
  f.G.level = {
    layout: 'large-stage',
    bounds: { minX: -60, maxX: 60, minY: 0, maxY: 20, minZ: -110, maxZ: 110 },
  };

  const cam = new f.THREE.PerspectiveCamera(60, 1024 / 768, 0.15, 6500);
  const rig = new f.CameraRig(cam);
  rig.mode = rig._prevMode = 'follow';
  rig._follow = () => {};
  rig.update(1 / 60);
  assert.equal(cam.near, 0.15);
  assert.equal(rig.gameCam.near, 0.15);

  rig.mapOpen = true;
  for (let i = 0; i < 35; i++) {
    rig.update(1 / 60);
    assert.equal(rig.gameCam.near, 0.15, 'gameCam.near must remain 0.15 during diorama');
  }
  assert.ok(cam.near >= 1.5 && cam.near <= 4.0, `diorama cam.near should ramp into [1.5, 4.0]m, got ${cam.near}`);

  rig.mapOpen = false;
  for (let i = 0; i < 35; i++) {
    rig.update(1 / 60);
  }
  assert.equal(cam.near, 0.15, 'cam.near must restore exactly to 0.15 after map closes');
  assert.equal(rig.gameCam.near, 0.15, 'gameCam.near must remain 0.15 after map closes');
});

test('HUD _updMap resets expanded classes and spring state when hiding with minimap OFF and guards bad dt', () => {
  const composed = adaptBuildSource('src/ui/hud.js', readUpstream('src/ui/hud.js'));
  const start = composed.indexOf('  _updMap(m, dt) {');
  assert.ok(start >= 0, 'composed hud.js should contain _updMap');
  const end = composed.indexOf('\n  }\n', start);
  assert.ok(end > start, 'composed hud.js should contain closing brace of _updMap');
  const snippet = composed.slice(start, end + 4);

  assert.match(snippet, /L\.mapExp = 0;\s*this\._mapT = 0;\s*this\._mapV = 0;/);
  assert.match(snippet, /this\.map\.classList\.remove\('is-expanded'\)/);
  assert.match(snippet, /this\.el\.classList\.remove\('is-mapopen'\)/);
  assert.match(snippet, /const stepDt = Math\.max\(0, Math\.min\(Number\.isFinite\(dt\) \? dt : 0, 0\.05\)\);/);

  const makeClassList = () => {
    const s = new Set();
    return {
      add: (c) => s.add(c),
      remove: (c) => s.delete(c),
      toggle: (c, f) => (f ? s.add(c) : s.delete(c)),
      contains: (c) => s.has(c),
    };
  };
  const lerp = (a, b, t) => a + (b - a) * t;
  const ctx = vm.createContext({
    Math, Number, Object, innerWidth: 1024, innerHeight: 768, lerp,
    G: { match: { state: 'playing' }, input: { lastDevice: 'touch', mobile: { _safeBox: { l: 8, t: 6 } } } },
  });
  const fn = vm.runInContext(`(class { ${snippet} }).prototype._updMap`, ctx);
  const canvas = { width: 256, height: 256, classList: makeClassList() };
  const hud = {
    _L: {},
    _map: { open: false },
    _mapT: 0,
    _mapV: 0,
    _mapCanvas: null,
    _snd() {},
    _updBeacons() {},
    lab: false,
    el: { classList: makeClassList() },
    map: { style: { display: '', pointerEvents: '', transform: '', width: '', height: '' }, classList: makeClassList() },
    mapDim: { classList: makeClassList() },
    mapLegend: { classList: makeClassList() },
    mapDots: [],
    mapSlot: { innerHTML: '', appendChild() {} },
  };

  // 1. Open map
  fn.call(hud, { canvas, expanded: true }, 1 / 60);
  assert.equal(hud._L.mapExp, 1);
  assert.equal(hud._map.open, true);
  assert.equal(hud.map.classList.contains('is-expanded'), true);
  assert.equal(hud.el.classList.contains('is-mapopen'), true);
  assert.equal(hud.map.style.pointerEvents, 'auto');

  // 2. Non-finite / negative dt must not poison _mapT / _mapV
  fn.call(hud, { canvas, expanded: true }, Number.NaN);
  fn.call(hud, { canvas, expanded: true }, -1);
  assert.ok(Number.isFinite(hud._mapT) && Number.isFinite(hud._mapV));

  // 3. Close map when minimap setting is OFF (m.canvas becomes null -> show=false)
  fn.call(hud, { canvas: null, expanded: false }, 1 / 60);
  assert.equal(hud._L.mapShow, false);
  assert.equal(hud._L.mapExp, 0);
  assert.equal(hud._mapT, 0);
  assert.equal(hud._mapV, 0);
  assert.equal(hud._map.open, false);
  assert.equal(hud.map.classList.contains('is-expanded'), false);
  assert.equal(hud.el.classList.contains('is-mapopen'), false);
  assert.equal(hud.map.style.pointerEvents, '');

  // 4. Reopen map cleanly
  fn.call(hud, { canvas, expanded: true }, 1 / 60);
  assert.equal(hud._L.mapExp, 1);
  assert.equal(hud._map.open, true);
  assert.equal(hud.map.classList.contains('is-expanded'), true);
  assert.equal(hud.el.classList.contains('is-mapopen'), true);
});
