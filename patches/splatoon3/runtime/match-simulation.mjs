import { Match } from '../../../src/game/match.js';
import { G, on } from '../../../src/core/ctx.js';
import { NavGraph } from '../../../src/game/nav.js';
import { NativeLevel, NativePhysics } from '../../native-stages/runtime/engine.mjs';
import { Character } from '../../../src/game/character.js';
import { PaintSystem } from '../../../src/world/paint.js';
import { Projectiles } from '../../../src/game/weapons.js';
import { CameraRig } from '../../../src/game/cameraRig.js';
import { Input } from '../../../src/core/input.js';
import * as THREE from 'three';
import { FixedClock, runSimulation } from './clock.mjs';
import { beginTurfIntro } from './turf-intro-camera.mjs';
import { fields, installInput, proof, replay } from './match-bridge.mjs';

const quads = [],
  events = [];
// The round can end partway through an input batch. Snapshot the legal
// changes before finish effects can overwrite cells in that same batch.
let deadline;
function dirtyCells(paint, old) {
  const dirty = paint._workerDirty;
  const cells = buffer(Uint32Array, old, dirty.size * 2);
  let j = 0;
  for (const index of dirty) {
    cells[j++] = index;
    cells[j++] = paint.grid[index];
  }
  return cells;
}
// Direct FX calls outside the game bus use pooled scratch vectors. Capture
// their values now, before the next projectile reuses them.
function fxCommands() {
  const fx = {};
  for (const method of ['burst', 'ring', 'rain', 'explosion', 'muzzle', 'wake', 'spawnFlash', 'splatted']) {
    fx[method] = (...args) => {
      const values = args.map((v) =>
        v?.isVector3
          ? { xyz: v.toArray() }
          : v?.isColor
            ? { rgb: v.toArray() }
            : v && typeof v === 'object'
              ? { options: fields(v) }
              : v
      );
      events.push(['fx', { method, values }]);
    };
  }
  return fx;
}
class SimulationPaint extends PaintSystem {
  _initGPU() {
    this._workerDirty = new Set();
    this.quads = 0;
    this.dryMesh = { visible: false };
    this._dryU = { uDry: { value: 0 } };
  }
  _pushQuad(face, ...args) {
    this.quads++;
    quads.push(face.id, ...args);
  }
  _drawQuads() {
    if (this.quads || this.dryMesh.visible) quads.push(-1, this.dryMesh.visible ? this._dryU.uDry.value : 0);
    this.quads = 0;
  }
}

function applyCamera(cam, c) {
  Object.assign(cam, { near: c.near, far: c.far, aspect: c.aspect, fov: c.fov });
  cam.position.fromArray(c.pos);
  cam.quaternion.fromArray(c.q);
  cam.projectionMatrix.fromArray(c.projection);
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  cam.updateMatrixWorld(true);
}
function camera(c, first) {
  self.innerHeight = c.height || 720;
  self.innerWidth = c.width || 1280;
  const r = G.rig;
  applyCamera(G.camera, c);
  G.camera.userData.s3ReferenceVerticalFov = c.referenceFov;
  applyCamera(r.gameCam, c.optical);
  if (first || r.mode === 'turfIntro') {
    r.yaw = c.yaw;
    r.pitch = c.pitch;
  }
  r.mapK = c.mapK;
  r.pivot.fromArray(c.pivot);
  r._s3AimFrame = c.frame
    ? {
        target: G.local,
        pivot: new THREE.Vector3().fromArray(c.frame.pivot),
        actorPos: new THREE.Vector3().fromArray(c.frame.actor),
        inverseBase: new THREE.Quaternion().fromArray(c.frame.q),
      }
    : null;
}

async function init(d) {
  const input = Object.create(Input.prototype);
  Object.assign(input, {
    keys: new Set(),
    pressed: new Set(),
    padPressed: new Set(),
    padMenuBlocked: new Set(),
    _padTakeoverBlocked: new Set(),
    _padTakeoverAxes: new Set(),
    mouse: {},
    _dev: 'kbm',
    rumble() {},
  });
  const cam = new THREE.PerspectiveCamera(),
    rig = new CameraRig(cam);
  const game = {
    input,
    rig,
    profile: d.profile,
    settings: d.settings,
    mobile: d.mobile,
    _playMusic() {},
    s3Clock: new FixedClock(),
    mapDef: { id: d.level.manifest.id },
  };
  Object.assign(G, {
    game,
    scene: new THREE.Scene(),
    camera: cam,
    rig,
    input,
    settings: d.settings,
    quality: d.quality,
    mobile: d.mobile,
    time: d.time,
    mode: 'match',
    teamHex: d.teamHex,
    teamColors: d.teamHex.map((hex) => new THREE.Color(hex)),
  });
  camera(d.camera, true);
  const level = (G.level = new NativeLevel(d.level, { optimization: d.optimization }));
  G.physics = new NativePhysics(level);
  G.nav = Object.assign(new NavGraph(level, G.physics, { deferBuild: !!d.nav }), d.nav);
  G.paint = new SimulationPaint(null, level, {
    atlasSize: d.size,
    maxDensity: d.size >= 4096 ? 30 : 18,
    cell: d.cell,
  });
  if (G.paint.grid.length !== d.grid || G.paint.turfTotal !== d.turfTotal)
    throw Error('Paint grid layout mismatch');
  G.projectiles = new Projectiles(G.scene);
  G.fx = fxCommands();
  G.projectiles._draw = () => {}; // instanced draw buffers live on the main thread
  const m = (game.match = G.match = new Match({ ...d.opts, CharacterClass: Character, input, rig }));
  replay(d.random, () => m.setup());
  if (m.actors.length !== d.weapons.length || m.actors.some((a, i) => a.weaponId !== d.weapons[i]))
    throw Error('Roster mismatch');
  await Promise.all(m.actors.map((a) => a.character._sourceMotionLoader));
  for (const name of [
    'match:count',
    'match:oneminute',
    'splatted',
    'respawn',
    'squidspawn:launch',
    'squidspawn:land',
    'weapon:fire',
    'weapon:impact',
    'weapon:dodge',
    'bomb:throw',
    'bomb:explode',
    'recoil',
    'storm:start',
    'special:ready',
    'special:slam',
    'superjump',
    'superjump:land',
    'actor:climb',
    'actor:jump',
    'actor:land',
    'hit',
    'damage',
    'shake',
    'actor:form',
    'actor:dive',
    'actor:emerge',
    'actor:enemyInk',
    'turf',
    'lowink',
    'special:use',
  ]) {
    on(name, (payload) => {
      const refs = {};
      for (const key of ['actor', 'attacker', 'victim', 'source', 'target']) {
        const index = m.actors.indexOf(payload?.[key]);
        if (index >= 0) refs[key] = index;
      }
      events.push([name, { body: fields(payload), refs }]);
    });
  }
  m.actors.forEach(({ character: ch }, index) => {
    ch._dotSlot = d.slots[index];
    // A reply may cover several render intervals. Keep the actual pose
    // calls and their order relative to triggers, including deferred ticks.
    const update = ch.update;
    ch.update = function (dt, anim) {
      const { s3Clock: clock } = game;
      events.push([
        'pose',
        {
          index,
          dt,
          anim: fields(anim),
          move: { ...anim?.localMove },
          root: this.root.position.toArray(),
          rotation: this.root.quaternion.toArray(),
          visible: this.visible,
          hurt: this.hurt,
          hold: m.actors[index].s3?.squidSpawn?.phase === 'aim',
          advancing: clock.advancing,
          finalTick: clock.finalTick,
          undrawn: game._iwDebtUndrawnSlice,
        },
      ]);
      return update.call(this, dt, anim);
    };
    const trigger = ch.trigger;
    ch.trigger = function (name, arg) {
      events.push(['trigger', { index, name, arg: typeof arg === 'object' ? fields(arg) : arg }]);
      return trigger.call(this, name, arg);
    };
  });
  m.start();
  beginTurfIntro(game, G, THREE);
  on('match:state', ({ state }) => {
    // HUD.banner('go') draws angle, distance and scale for ten droplets
    // synchronously during this gameplay tick. Preserve that stream position.
    const drops = state === 'playing' ? Array.from({ length: 30 }, () => Math.random()) : null;
    if (state === 'finish')
      deadline = { cells: dirtyCells(G.paint), coverage: m.s3FinishCoverage, version: G.paint.version };
    events.push(['state', state, drops]);
    if (state === 'playing') rig.follow(m.local, true);
  });
  self.postMessage({ type: 'ready' });
}

const shots = new WeakMap();
let serial = 0;
function shotId(p) {
  if (!shots.has(p)) shots.set(p, ++serial);
  return shots.get(p);
}
function step(d) {
  const { game, match: m, input } = G;
  if (d.id === 1) {
    G.time = d.time;
    game.s3Clock.ticks = d.baseTick ?? 0;
  }
  if (d.baseTick != null && game.s3Clock.ticks !== d.baseTick) throw Error('Worker clock out of sync');
  if (!d.committed) game.s3Clock._committedDebtCommand = null;
  game._iwDebtUndrawnSlice = d.undrawn;
  m.paused = d.paused;
  d.rendered?.forEach((rendered, i) => {
    m.actors[i].character._rendered = rendered;
  });
  if (m.controller)
    Object.assign(m.controller, { menuBlocked: d.menuBlocked, orientationBlocked: d.orientationBlocked });
  if (d.input) {
    installInput(input, d.input);
    if (
      input.mobile &&
      m.controller &&
      input.mobile.mapOpen !== m.controller.mapHeld &&
      input.lastDevice === 'touch'
    )
      m.controller.setTurfMap(input.mobile.mapOpen);
  }
  camera(d.camera, d.id === 1);
  const run = () =>
    runSimulation(game, d.dt, {
      continuation: true,
      freezeInput: d.freeze,
      sampleOnly: d.sample,
      elapsed: d.count / 60,
      budget: d.count,
    });
  if (d.random) replay(d.random, run);
  else run();
}

function buffer(Type, old, size) {
  return old && old.byteLength >= size * Type.BYTES_PER_ELEMENT ? new Type(old, 0, size) : new Type(size);
}
function frame(frames, buffers = []) {
  let count = 0;
  for (const entry of frames) {
    step(entry);
    count += entry.count;
  }
  const { match: m, paint } = G;
  const d = frames.at(-1);
  const result = { type: 'frame', first: frames[0].id, id: d.id, count };
  if (d.random) result.proof = proof(G);
  else {
    const cells = dirtyCells(paint, buffers[0]);
    const atlas = buffer(Float64Array, buffers[1], quads.length);
    atlas.set(quads);
    Object.assign(result, {
      cells,
      atlas,
      events,
      deadline,
      paused: m.paused,
      dirty: paint.inkDirty,
      flight: G.projectiles.inkFlight.time,
      time: G.time,
      state: m.state,
      stateT: m.stateT,
      remaining: m.time,
      result: m.result,
      yaw: G.rig.yaw,
      pitch: G.rig.pitch,
      mapHeld: m.controller?.mapHeld,
      paintTime: paint.clock,
      version: paint.version,
      counts: paint.counts,
      actors: m.actors.map((a) => ({
        body: fields(a),
        anim: fields(a.anim),
        stats: fields(a.stats),
        intent: fields(a.intent),
        runner: fields(a.weaponRunner),
        s3: fields(a.s3),
        spawn: a.s3?.squidSpawn,
        armor: a.s3?.spawnArmor,
        move: a.anim.localMove,
        visible: a.character.root.visible,
        root: a.character.root.position.toArray(),
        rotation: a.character.root.quaternion.toArray(),
      })),
      bombs: G.projectiles.bombs.map((b) => ({
        id: shotId(b),
        body: fields(b),
        owner: m.actors.indexOf(b.owner),
        model: b.s3Model?.id || 'bomb',
        rotation: b.mesh?.quaternion.toArray(),
        modelRotation: b.s3Model?.root.quaternion.toArray(),
        offset: b.s3Model?.root.position.toArray(),
        scale: b.s3Model?.root.scale.toArray(),
        intensity: b.body?.material?.emissiveIntensity,
      })),
      shots: G.projectiles.list.map((p) => ({ id: shotId(p), body: fields(p), owner: m.actors.indexOf(p.owner) })),
    });
  }
  self.postMessage(result, result.cells ? [result.cells.buffer, result.atlas.buffer] : []);
  if (paint.inkDirty)
    Object.assign(paint.inkDirty, { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity, full: false });
  deadline = null;
  paint._workerDirty.clear();
  quads.length = events.length = 0;
}

export function listen() {
  self.onmessage = async ({ data }) => {
    try {
      if (data.type === 'init') await init(data);
      else if (data.type === 'steps') frame(data.frames, data.buffers);
      else frame([data]);
    } catch (e) {
      self.postMessage({ type: 'error', message: String(e), stack: e.stack });
    }
  };
  self.postMessage({ type: 'boot' });
}
