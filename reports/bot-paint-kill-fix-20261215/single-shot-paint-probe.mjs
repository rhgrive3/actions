#!/usr/bin/env node
// Single-shot paint area by pitch (2026-12-15, measurement only, not a test).
// One shot from the first spawn pad toward the stage centre on a fresh paint
// grid; prints the owned area (m2) and the ink spent for each pitch and fire
// hold. Production composition, headless paint (0.5 m cells), 60 Hz.
// WIDS=charger,s3-blaster-long HOLDS=1,20,40,62 DEGS=-20,-12,-8,-5,0,5 STAGE=scorch \
//   node --experimental-vm-modules reports/bot-paint-kill-fix-20261215/single-shot-paint-probe.mjs
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const __filename = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const STEP = 1 / 60;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function headlessRenderer(THREE) {
  const s = { target: null, viewport: [0, 0, 1024, 1024], scissor: [0, 0, 1024, 1024], scissorTest: false };
  return {
    capabilities: { getMaxAnisotropy: () => 1 }, getRenderTarget: () => s.target, setRenderTarget(t) { s.target = t; },
    getViewport: (o) => o.set(...s.viewport), setViewport(...a) { s.viewport = a; }, getScissor: (o) => o.set(...s.scissor),
    setScissor(...a) { s.scissor = a; }, getScissorTest: () => s.scissorTest, setScissorTest(e) { s.scissorTest = e; },
    getClearColor: (c) => c.setHex(0), getClearAlpha: () => 1, setClearColor() {}, clear() {}, render() {}, THREE,
  };
}


const { fixture } = await import(pathToFileURL(path.join(ROOT, 'patches/splatoon3/tests/source-fixture.mjs')).href);
const { adaptBuildSource } = await import(pathToFileURL(path.join(ROOT, 'scripts/inkwave-source-composition.mjs')).href);
const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true,
  adaptNative: adaptBuildSource, adaptRuntime: adaptBuildSource, vmMathRandom: mulberry32(1),
  extraExports: `export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
    export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';` });
class HeadlessPaint extends f.PaintSystem { _initGPU() { this.quads = 0; this.dryMesh = { visible: false }; this._dryU = { uDry: { value: 0 } }; } _pushQuad() {} _drawQuads() { this.quads = 0; } }
const { G, THREE } = f;
const stage = process.env.STAGE || 'scorch';
const layout = f.MAP_LAYOUTS[stage];
const level = new f.Level(layout, f.map3ArtColliders(layout));
G.level = level; G.physics = new f.Physics(level);
G.scene = new THREE.Scene(); G.camera = { position: new THREE.Vector3(0, 24, 0) }; G.actors = [];
G.projectiles = new f.Projectiles(G.scene);
G.paint = new HeadlessPaint(headlessRenderer(THREE), level, { atlasSize: 1024, cell: 0.5 });
G.match = { mode: 'turf', opts: {}, state: 'playing', duration: 180, time: 180, actors: G.actors, ranked: null, playing: () => true, canRespawn: () => true };
const px = Number(process.env.PX ?? level.spawnPads[0].x), pz = Number(process.env.PZ ?? level.spawnPads[0].z);
const yaw = Math.atan2(-px, -pz);
function one(wid, deg, holdF) {
  G.paint.clear(); G.projectiles.clear(); G.time = 0;
  const a = f.make(wid); delete a._integrate; delete a._finishFrame; delete a._spawnBarrier;
  a.team = 0; a.alive = true; a.form = 'kid';
  const gy = level.groundHeight?.(px, pz);
  a.spawnAt(new THREE.Vector3(px, Number.isFinite(gy) ? gy : 0, pz), yaw); a.invuln = 0; a.kidT = 5;
  a.character.actor = a; a.character.update = () => {};
  a.character.getMuzzle = (out) => out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
  const pitch = deg * Math.PI / 180;
  const setAim = () => { a.aimYaw = yaw; a.aimPitch = pitch; a.aimDir.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    a.aimPoint.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 60); };
  G.actors.length = 0; G.actors.push(a);
  const ink0 = a.ink; let fired = false, inkUsed = 0;
  for (let t = 0; t < 360; t++) {
    G.time = t / 60; setAim();
    a.intent.fire = t < holdF; a.intent.squid = false;
    a.update(STEP); G.projectiles.update(STEP); G.paint.advanceSimulation(STEP);
    inkUsed = Math.max(inkUsed, ink0 - a.ink);
  }
  return { area: Math.round(Number(G.paint.counts?.[0] ?? 0) * 0.25 * 10) / 10, ink: +inkUsed.toFixed(1) };
}
const wids = (process.env.WIDS || 's3-blaster-long').split(',');
const degs = (process.env.DEGS || '-35,-25,-18,-12,-8,-5,-3,0,3,6,10').split(',').map(Number);
const holds = (process.env.HOLDS || '1').split(',').map(Number);
for (const wid of wids) for (const h of holds) {
  const row = degs.map(d => { const r = one(wid, d, h); return `${d}:${r.area}m2/${r.ink}`; });
  console.log(wid, 'hold', h, row.join('  '));
}
