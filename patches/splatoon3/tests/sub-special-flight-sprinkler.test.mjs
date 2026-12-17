import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { specialDeviceFlight, specialDeviceLaunchOrigin, stepSpecialDeviceFlight } from '../runtime/special-device-flight.mjs';
import { POINT_SENSOR_FLIGHT, pointSensorLaunch, stepPointSensorFlight, predictPointSensor } from '../runtime/support-sensor-flight.mjs';
import { SPRINKLER, beginSprinkler, stepSprinkler } from '../runtime/kit-sprinkler.mjs';
import { ALL_SUB_SPECS } from '../runtime/all-subs.mjs';

const STEP = 1 / 60;
const LINE = 5.0; // Splatoon 3: 1 line = 50 DU = 5.0 m

function flatWorld() {
  const G = {
    actors: [],
    physics: {
      segment(a, b, h) {
        if (a.y >= 0 && b.y <= 0 && a.y > b.y) {
          const t = a.y / (a.y - b.y);
          h.hit = true;
          h.point.copy(a).lerp(b, t);
          h.point.y = 0;
          h.normal.set(0, 1, 0);
          return h;
        }
        h.hit = false;
        return h;
      },
      los: () => true,
    },
    level: { groundHeight: () => 0 },
  };
  return {
    THREE,
    G,
    SUB: { bomb: { gravity: 0.016 * 3600 } },
    PLAYER: { radius: 0.32, height: 1.8, squidHeight: 0.7, fallDeathY: -30 },
    Hit: class { constructor() { this.hit = false; this.point = new THREE.Vector3(); this.normal = new THREE.Vector3(); } },
  };
}

function makeActor(pitch = 0, ap = 0) {
  return {
    team: 0,
    pos: new THREE.Vector3(0, 0, 0),
    vel: new THREE.Vector3(0, 0, 0),
    aimYaw: 0,
    aimPitch: pitch,
    aimDir: new THREE.Vector3(0, Math.sin(pitch), Math.cos(pitch)),
    weapon: { sub: 'pointSensor' },
    weaponRunner: { s3SubHold: 0 },
    s3: { abilityPoints: { subPower: ap, specialPower: ap } },
  };
}

function simulateSpecialDevice(id, pitchDeg = 0, ap = 0) {
  const api = flatWorld();
  const actor = makeActor(pitchDeg * Math.PI / 180, ap);
  const flight = specialDeviceFlight(api, actor, id, ap);
  const obj = { ...flight, pos: specialDeviceLaunchOrigin(actor, new THREE.Vector3()) };
  const hit = new api.Hit();
  for (let i = 0; i < 600; i++) {
    const c = stepSpecialDeviceFlight(api, obj, STEP, hit);
    if (c?.hit) return Math.hypot(c.point.x, c.point.z);
  }
  assert.fail(`${id} did not land within 10s`);
}

test('Triple Inkstrike and Splattercolor Screen inherit bomb-family drag and land at Splatoon 3 distances', () => {
  const api = flatWorld();
  const actor = makeActor(0, 0);
  assert.equal(specialDeviceFlight(api, actor, 'tripleInkstrike', 0).airResist, 0.05866);
  assert.equal(specialDeviceFlight(api, actor, 'splattercolorScreen', 0).airResist, 0.05866);
  assert.equal(specialDeviceFlight(api, actor, 'waveBreaker', 0).airResist, 0.001);

  const strike0 = simulateSpecialDevice('tripleInkstrike', 0, 0);
  const strike15 = simulateSpecialDevice('tripleInkstrike', 15, 0);
  const strikeAp57 = simulateSpecialDevice('tripleInkstrike', 0, 57);
  assert.ok(strike0 / LINE >= 5.3 && strike0 / LINE <= 6.0, `Triple Inkstrike 0deg=${(strike0 / LINE).toFixed(2)}L`);
  assert.ok(strike15 / LINE >= 5.6 && strike15 / LINE <= 6.2, `Triple Inkstrike 15deg=${(strike15 / LINE).toFixed(2)}L`);
  assert.ok(strikeAp57 > strike0 + 5, `Triple Inkstrike AP57 (${strikeAp57.toFixed(1)}m) > AP0 (${strike0.toFixed(1)}m)`);

  const screen0 = simulateSpecialDevice('splattercolorScreen', 0, 0);
  const screen15 = simulateSpecialDevice('splattercolorScreen', 15, 0);
  assert.ok(screen0 / LINE >= 3.2 && screen0 / LINE <= 4.0, `Splattercolor Screen 0deg=${(screen0 / LINE).toFixed(2)}L`);
  assert.ok(screen15 / LINE >= 3.4 && screen15 / LINE <= 4.1, `Splattercolor Screen 15deg=${(screen15 / LINE).toFixed(2)}L`);
});

test('Point Sensor uses bomb-family gravity/drag and live flight matches predictPointSensor at Splatoon 3 range', () => {
  assert.equal(POINT_SENSOR_FLIGHT.gravity, 0.016 * 3600);
  assert.equal(POINT_SENSOR_FLIGHT.airResist, 0.05866);

  for (const [deg, loL, hiL] of [[0, 3.5, 4.1], [15, 3.7, 4.3]]) {
    const api = flatWorld();
    const actor = makeActor(deg * Math.PI / 180, 0);
    const pred = predictPointSensor(api, actor);
    assert.equal(pred.complete, true);
    const distL = Math.hypot(pred.endpoint.x, pred.endpoint.z) / LINE;
    assert.ok(distL >= loL && distL <= hiL, `Point Sensor ${deg}deg=${distL.toFixed(2)}L`);

    const { origin, velocity } = pointSensorLaunch(actor, THREE, true);
    const sensor = { owner: actor, team: 0, pos: origin.clone(), prev: origin.clone(), vel: velocity.clone(), age: 0, hit: new api.Hit() };
    let contact = null;
    for (let i = 0; i < 600 && !contact; i++) contact = stepPointSensorFlight(sensor, api, STEP);
    assert.ok(contact);
    assert.ok(sensor.pos.distanceTo(pred.endpoint) < 1e-9, 'live flight matches guide');
  }
});

test('Sprinkler paints 1.5m on deployment, fills inner ring without doughnut hole, and shrinks across stages 0/1/2', () => {
  assert.equal(SPRINKLER.deploymentPaintRadius, 1.5);
  assert.equal(ALL_SUB_SPECS.sprinkler.placePaintRadius, 1.5);

  const runSprinkler = () => {
    const { G } = flatWorld();
    const byPhase = { deploy: [], 0: [], 1: [], 2: [] };
    const b = { team: 0, owner: { addTurf() {} }, age: 0, pos: new THREE.Vector3(0, 0.05, 0), s3Resolved: { spec: SPRINKLER } };
    beginSprinkler(b, new THREE.Vector3(0, 1, 0));
    const paint = {
      splat(at, r, _team, opts) {
        if (opts?.kind !== 'drop') {
          byPhase.deploy.push({ r, dist: Math.hypot(at.x, at.z) });
          return r * r;
        }
        // Sample steady-state landings well after each stage boundary so
        // in-flight drops from the prior stage have already landed.
        const f = Math.round(b.age / STEP);
        const key = f < 480 ? 0 : (f >= 540 && f < 1380) ? 1 : f >= 1440 ? 2 : null;
        if (key !== null) byPhase[key].push({ r, dist: Math.hypot(at.x, at.z) });
        return r * r;
      },
    };
    let randomCalls = 0;
    const origRandom = Math.random;
    Math.random = () => { randomCalls++; return 0.5; };
    try {
      // Run through stage 0 (0..480F), stage 1 (480..1380F), and into stage 2 (1380..1680F)
      for (let i = 0; i < 1680; i++) {
        b.age += STEP;
        stepSprinkler(b, paint, null, G, null, null);
      }
    } finally {
      Math.random = origRandom;
    }
    return { byPhase, randomCalls };
  };

  const first = runSprinkler();
  const second = runSprinkler();
  assert.equal(first.randomCalls, 0, 'deterministic without Math.random');
  assert.deepEqual(first.byPhase, second.byPhase, 'identical paint replay across runs');

  assert.equal(first.byPhase.deploy.length, 1);
  assert.equal(first.byPhase.deploy[0].r, 1.5);

  const maxOf = arr => Math.max(...arr.map(x => x.dist));
  const minOf = arr => Math.min(...arr.map(x => x.dist));
  const max0 = maxOf(first.byPhase[0]);
  const min0 = minOf(first.byPhase[0]);
  const max1 = maxOf(first.byPhase[1]);
  const max2 = maxOf(first.byPhase[2]);

  assert.ok(min0 < 1.5, `Stage 0 inner drops (${min0.toFixed(2)}m) overlap 1.5m deployment paint (no doughnut hole)`);
  assert.ok(max0 >= 3.0 && max0 <= 3.6, `Stage 0 outer drop center=${max0.toFixed(2)}m (paint edge ~${(max0 + 1.4).toFixed(2)}m)`);
  assert.ok(max0 > max1 + 0.6 && max1 > max2 + 0.5, `stage radius shrinks: ${max0.toFixed(2)}m > ${max1.toFixed(2)}m > ${max2.toFixed(2)}m`);
});
