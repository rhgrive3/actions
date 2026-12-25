import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture } from './source-fixture.mjs';
import { TURF_INTRO_FRAMES } from '../runtime/turf-intro-camera.mjs';

const dt = 1 / 60;
const main = adaptBuildSource('src/main.js', readFileSync(new URL('../../../inkwave-public/src/main.js', import.meta.url), 'utf8'));
const feed = main.split('\n').find(line => line.includes('this.rig.setMap?.(') && line.includes('m.controller?.mapHeld'));
assert.ok(feed, 'use the real Game frame map admission');
const frameMap = new Function('m', feed);

async function setup(device = 'kbm') {
  const f = await fixture({ productionComposition: true, extraExports: `
    export { Match } from './inkwave-public/src/game/match.js';
    export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
    export { simulateMatchInterval } from './patches/splatoon3/runtime/turf-finish.mjs';
    export { Input } from './inkwave-public/src/core/input.js';
    export { MobileInput } from './inkwave-public/src/core/mobile.js';
    export { beginTurfIntro } from './patches/splatoon3/runtime/turf-intro-camera.mjs';
    export { forwardMap, applyMap } from './patches/splatoon3/runtime/match-bridge.mjs';
  ` });
  const { G, THREE } = f;
  const a = f.make('shooter');
  const view = new THREE.PerspectiveCamera(55, 16 / 9, .15, 6500);
  const rig = G.rig = new f.CameraRig(view);
  Object.assign(G, { mode: 'match', camera: view, settings: { aimAssist: 0, sensitivity: 1 },
    audio: null, music: null });
  G.level = new f.Level(f.MAP_LAYOUTS.tidewater);
  G.physics = new f.Physics(G.level);
  G.projectiles.update = () => {};
  a.pos.copy(G.level.spawnPads[0]);
  a.s3.squidSpawn = { initial: true, phase: 'aim' };
  const inp = Object.assign(Object.create(f.Input.prototype), {
    _dev: device, keys:new Set(), pressed:new Set(), padPressed:new Set(), mouse:{ dx:20, dy:0, left:false, right:false },
    _padTakeoverBlocked:new Set(), padMenuBlocked:new Set(),
    mobile:null, pad: device === 'pad' ? { mapping:'standard', buttons:[], axes:[0,0,.35,0] } : null,
  });
  // Use the actual touch button and map methods with inert DOM and sensors.
  let releases = 0;
  if (device === 'touch') {
    const tag = { classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, querySelectorAll: () => [] };
    inp.mobile = Object.assign(Object.create(f.MobileInput.prototype), {
      owner:inp, active:true, visible:true, root:tag, els:{ map:tag }, mapOpen:false,
      buttons:{ fire:true }, pressed:new Set(), lookDX:.12, lookDY:0, moveX:0, moveY:0,
      _ptr:new Map([[1, { kind:'btn', id:'fire' }]]), _stick:{ id:-1 },
      _cancelled:new Set(), _pendingEdges:new Set(), _drawStick() {},
      gyro:{ enabled:false, discard() {} }, _buzz() {},
      _releaseAll(keep) { releases++; return f.MobileInput.prototype._releaseAll.call(this,keep); },
    });
  }
  const match = G.match = new f.Match({ duration: 180 });
  const c = match.controller = new f.PlayerController(a, rig, inp);
  match.local = G.local = a;
  match.actors = G.actors = [a];
  const game = G.game = { match, rig, menus:{ current:null }, _matchFlow:{}, _playMusic() {} };
  const off = f.on('match:state', ({ state, match: owner }) => {
    if (owner !== match) return;
    if (state === 'intro') f.beginTurfIntro(game, G, THREE);
    if (state === 'playing') rig.follow(a, true);
  });
  match.start(); match.stateT = (TURF_INTRO_FRAMES.go - 2) * dt;
  const frame = () => { frameMap.call(game, match); rig.update(dt); };
  const finger = { pointerId: 2, pointerType:'touch', clientX:40, clientY:40 };
  const mapDown = (minimap = false) => {
    const e = { ...finger, type:'pointerdown' };
    if (minimap) inp.mobile._tapStart('map',e,true);
    else inp.mobile._press('map',e);
  };
  const mapUp = () => inp.mobile._up({ ...finger, type:'pointerup' });
  const press = (minimap = false) => {
    if (device === 'touch') { mapDown(minimap); mapUp(); }
    else if (device === 'pad') inp.padPressed.add(3);
    else inp.pressed.add('Tab');
  };
  const go = () => {
    match.stateT = (TURF_INTRO_FRAMES.go - 1) * dt;
    f.simulateMatchInterval(match,dt,G,false);
    assert.equal(match.state, 'playing');
  };
  return { ...f, G, a, c, inp, match, rig, frame, press, mapDown, mapUp, go, off, releases:()=>releases };
}

for (const route of ['kbm', 'pad', 'touch', 'minimap']) test('pre-GO map cannot take the settled spawn camera: '+route, async t => {
  const device = route === 'minimap' ? 'touch' : route;
  const f = await setup(device); t.after(f.off);
  const press = () => f.press(route === 'minimap');
  f.frame();
  assert.equal(f.rig.mapK, 0);
  if (device === 'touch') {
    press();
    assert.deepEqual([f.c.mapHeld, f.inp.mobile.mapOpen, f.inp.mobile.buttons.fire,
      f.inp.mobile.pressed.has('map'), f.releases()], [false,false,true,false,0],
    'the hidden map never takes ownership or cancels the already-held fire finger');
  } else press();
  const yaw = f.rig.yaw;
  f.match.updateController(dt);
  f.frame();
  assert.equal(f.c.enabled, true, 'pre-GO aiming is still enabled');
  assert.equal(f.rig.mapK, 0, 'Game already does not display the map before GO');
  assert.equal(f.c.mapHeld, false, 'no invisible map mode can consume aim');
  assert.notEqual(f.rig.yaw, yaw, 'normal mouse/stick/touch aim still moves');
  assert.equal(f.releases(), 0, 'rejected touch map must not release live fingers');
  f.inp.endFrame(); f.inp.padPressed.clear();
  if (f.inp.mobile) {
    assert.equal(f.inp.mobile.mapOpen, false);
    assert.equal(f.inp.mobile.pressed.has('map'), false);
  }
  f.go(); f.match.updateController(dt); f.frame();
  assert.equal(f.c.mapHeld, false, 'no old press appears when the camera hands off at GO');
  assert.equal(f.rig.mapK, 0);
  press(); f.match.updateController(dt); f.frame();
  assert.equal(f.c.mapHeld, true, 'a new input after GO still opens the map');
  assert.ok(f.rig.mapK > 0, 'real CameraRig begins its ordinary diorama');
  // The corner minimap opens; the regular MAP control toggles closed.
  f.press(); f.match.updateController(dt);
  for (let i=0; i<30; i++) f.frame();
  assert.equal(f.c.mapHeld, false);
  assert.equal(f.rig.mapK, 0);
});

test('touch completed at GO and the later death-camera map remain ordinary visible openings', async t => {
  const f = await setup('touch'); t.after(f.off);
  f.mapDown();
  assert.equal(f.c.mapHeld,false);
  f.go();
  f.mapUp();
  f.match.updateController(dt); f.frame();
  assert.equal(f.c.mapHeld,true,'touch commits on pointerup after GO, not its earlier pointerdown');
  assert.ok(f.rig.mapK > 0);
  f.press();
  for(let i=0;i<30;i++) f.frame();
  assert.equal(f.rig.mapK,0);
  // Use the actual camera mode and owning actor state installed by a death.
  f.a.alive=false;
  f.rig.mode='spectate';
  f.rig.spectate={ actor:null, pos:f.a.pos.clone(), from:f.a.pos.clone() };
  f.match.updateController(dt);
  assert.equal(f.c.enabled,false);
  assert.equal(f.c.navigationEnabled,true);
  f.press(); f.match.updateController(dt); f.frame();
  assert.equal(f.c.mapHeld,true);
  assert.ok(f.rig.mapK > 0);
  f.press(); f.match.updateController(dt);
  for(let i=0;i<30;i++) f.frame();
  assert.equal(f.rig.mapK,0);
});

test('a rejected intro opening is not queued or applied by the Match Worker bridge', async t => {
  const host = await setup('touch'), worker = await setup();
  t.after(host.off); t.after(worker.off);
  const bridge = host.forwardMap(host.match); t.after(() => bridge.close());
  // An explicit controller request (without the native touch caller) must
  // also remain rejected, even while a later reply crosses GO.
  host.c.setTurfMap(true, 'touch');
  assert.deepEqual([host.c.mapHeld, Array.from(bridge.queue)], [false,[]],
    'no rejected pre-GO direct opening is queued');
  host.press();
  assert.deepEqual(Array.from(bridge.queue), [], 'native touch rejection stays local too');
  worker.applyMap(worker.match, [{ open:true, owner:'touch' }]);
  assert.equal(worker.c.mapHeld, false, 'separate simulation owner checks its actual phase too');
  host.go(); worker.go();
  host.press();
  const packets = structuredClone(bridge.queue);
  assert.deepEqual(packets, [{ open:true, owner:'touch' }]);
  worker.applyMap(worker.match, packets);
  worker.frame();
  assert.equal(worker.c.mapHeld, true);
  assert.ok(worker.rig.mapK > 0);
});

