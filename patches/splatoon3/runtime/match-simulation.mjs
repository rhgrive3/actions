import { Match } from '../../../src/game/match.js';
import { applyWorkerAimSettingsDelta } from './match-aim-settings.mjs';
import { G, emit, on } from '../../../src/core/ctx.js';
import { trackWorkerCompactCanopy } from './audio/worker-canopy.mjs';
import { NavGraph } from '../../../src/game/nav.js';
import { NativeLevel, NativePhysics, prepareWorkerPaintGoals } from '../../native-stages/runtime/engine.mjs';
import { nativeStageBuild } from '../../native-stages/runtime/build-config.mjs';
import { Character } from '../../../src/game/character.js';
import { PaintSystem } from '../../../src/world/paint.js';
import { Projectiles } from '../../../src/game/weapons.js';
import { CameraRig } from '../../../src/game/cameraRig.js';
import { Input } from '../../../src/core/input.js';
import * as THREE from 'three';
import { FixedClock, runSimulation } from './clock.mjs';
import { prepareKitModels } from './special-presentation.mjs';
import { captureWorkerWailVisual } from './match-special-continuations.mjs';
import { snapshotWorkerWorldModels } from './match-world-models.mjs';
import { superChumpLandingPreview, tentaMissilesLockRowsForVfx } from './all-specials.mjs';
import { packWorkerSpecialAimPreview } from './match-special-aim-preview.mjs';
import { specialPresentationToken } from './special-presentation-owner.mjs';
import { packWeaponShot, snapshotWeaponActor, snapshotWeaponCanopies, snapshotWeaponRunner, snapshotWeaponShot } from './match-weapon-view.mjs';
import { snapshotFlyingEffects } from './match-flying-view.mjs';
import { resetPlatformInput } from '../../local-quality/platform-input.mjs';
import { prepareMatchCaches } from './match-warmup.mjs';
import { prepareSourceBanks } from '../../local-quality/source-motion-loader.mjs';
import { withoutUnseenBones } from '../../local-quality/unseen-source-bones.mjs';
import { releasePreparedNavTopologyScratch } from './ranked/nav-reachability.mjs';
import { beginTurfIntro } from './turf-intro-camera.mjs';
import { createWorkerSteps } from '../../local-quality/debug-worker-steps.mjs';
import { createScopes, wrapSimulation, fixedWork } from '../../local-quality/debug-scopes.mjs';
import {
  applyMap,
  CellSet,
  trackShots,
  dirtyCells,
  fields,
  installInput,
  missesChart,
  captureVerifyTicks,
  packActor,
  packFields,
  recordWake,
  replay,
  wallDropView,
  workerEventRow,
  takeWorkerBombBirth,
  workerSpecialSnapshot,
  unpackFaces,
} from './match-bridge.mjs';

import { bindWorkerLoadout } from './gear.mjs';
import { installCustomMatch } from './custom-match-install.mjs';
import { installMatchInsights, snapshotMatchInsights } from './match-insights.mjs';
import { specialGaugeFraction } from './storm-effects.mjs';
import { rowStream, writePose } from './match-rows.mjs';
import { readWorkerHudActor } from './match-worker-hud.mjs';

const specialAimApi = { Projectiles };
const events = [];
const wakes = new Map();
const bombBirths = new WeakMap();
// The paint commands of one reply. The buffer they are written to stays here and
// an exact copy crosses: Safari counts the whole size of a buffer as new memory
// every time it crosses, on both sides, so one that went back and forth brought
// the next garbage collection closer with each reply, and for good once it grew.
let atlasPage = new Float64Array(8192), atlasUsed = 0;
let atlasBatch = 1, savedWords = 0;
function reserveAtlas(words) {
  if (atlasUsed + words <= atlasPage.length) return;
  const old = atlasPage;
  atlasPage = new Float64Array(old.length * 2);
  atlasPage.set(old.subarray(0, atlasUsed));
}
function finishAtlas(result) {
  if (savedWords) result.atlasWords = atlasUsed + savedWords;
  const out = atlasPage.slice(0, atlasUsed);
  atlasUsed = savedWords = 0;
  atlasBatch++;
  return out;
}
// The round can end partway through an input batch. Snapshot the legal
// changes before finish effects can overwrite cells in that same batch.
let deadline, verify, shotId, borders;
// Direct FX calls outside the game bus use pooled scratch vectors. Capture
// their values now, before the next projectile reuses them.
function fxCommands() {
  const fx = {};
  for (const method of ['burst', 'ring', 'rain', 'explosion', 'muzzle', 'spawnFlash', 'splatted']) {
    fx[method] = (...args) => {
      if (verify) return;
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
  fx.wake = (pos, dir, color, speed, normal, actor) => {
    if (!verify) recordWake(events, wakes, G.match.actors, actor);
  };
  return fx;
}
class SimulationPaint extends PaintSystem {
  _initGPU() {
    this._workerDirty = new Set();
    this.quads = 0;
    this.dryMesh = { visible: false };
    this._dryU = { uDry: { value: 0 } };
  }
  // After the body settles, wall drips reuse the same projected rectangles
  // for up to 3.3 seconds. Only the two growth clocks change. Cache the
  // accepted commands, never the ownership grid or the whole reply buffer.
  _emitGrowth(g, tn, dT, dripOnly, bodyOnly = false) {
    if (bodyOnly || verify || g.netOrderId || !borders || g.entryStride !== 8 ||
        g.R !== g.entryRadius || (g._iwBodyEmitted && g.kind >= 8 && !g.dripDur))
      return super._emitGrowth(g, tn, dT, dripOnly, bodyOnly);
    // During catch-up, a local stamp often draws exactly the same faces
    // several times in ONE reply. Its entries are immutable until release.
    // Reference the first run of literal quads, with the two new clocks.
    const run = g._workerRun;
    if (run && run.batch === atlasBatch && run.drip === dripOnly && run.layout === borders &&
        run.entries === g.entries && run.length === g.entries.length && run.radius === g.R &&
        run.kind === g.kind && run.seed === g.seed && run.team === g.team && run.duration === g.dripDur) {
      if (run.words) {
        reserveAtlas(5);
        atlasPage[atlasUsed++] = -2;
        atlasPage[atlasUsed++] = run.start;
        atlasPage[atlasUsed++] = run.words;
        atlasPage[atlasUsed++] = tn;
        atlasPage[atlasUsed++] = dT;
        savedWords += run.words - 5;
        this.quads += run.words / 18;
      }
      return;
    }
    const start = atlasUsed;
    if (dripOnly && g.entries.length >= 64) this._writeDrips(g, tn, dT);
    else super._emitGrowth(g, tn, dT, dripOnly);
    const record = run || (g._workerRun = {});
    record.batch = atlasBatch; record.drip = dripOnly; record.layout = borders;
    record.entries = g.entries; record.length = g.entries.length; record.radius = g.R;
    record.kind = g.kind; record.seed = g.seed; record.team = g.team; record.duration = g.dripDur;
    record.start = start; record.words = atlasUsed - start;
  }
  _writeDrips(g, tn, dT) {
    const cached = g._workerDrips;
    if (cached && cached.layout === borders && cached.entries === g.entries &&
        cached.length === g.entries.length && cached.radius === g.R &&
        cached.kind === g.kind && cached.seed === g.seed && cached.team === g.team) {
      const commands = cached.commands;
      if (!commands.length) return;
      reserveAtlas(commands.length);
      atlasPage.set(commands, atlasUsed);
      const end = atlasUsed + commands.length;
      for (let i = atlasUsed + 15; i < end; i += 18) {
        atlasPage[i] = tn;
        atlasPage[i + 1] = dT;
      }
      atlasUsed = end;
      this.quads += commands.length / 18;
      return;
    }
    const start = atlasUsed;
    super._emitGrowth(g, tn, dT, true);
    const words = atlasUsed - start;
    const other = (this._dripWords || 0) - (cached?.commands.length || 0);
    // Bound all live copies to 1 MiB. A single copy fits reserveAtlas's
    // initial page even if the current reply has only just begun.
    if (words <= 8192 && other + words <= 131072) {
      g._workerDrips = { layout: borders, entries: g.entries, length: g.entries.length,
        radius: g.R, kind: g.kind, seed: g.seed, team: g.team, commands: atlasPage.slice(start, atlasUsed) };
      this._dripWords = other + words;
    }
  }
  _releaseSplatGrowth(g) {
    // Both the record and its entry array go back to independent pools.
    if (g?._workerRun) {
      g._workerRun.batch = 0;
      g._workerRun.entries = g._workerRun.layout = null;
    }
    if (g?._workerDrips) {
      this._dripWords -= g._workerDrips.commands.length;
      g._workerDrips = null;
    }
    return super._releaseSplatGrowth(g);
  }
  _pushQuad(face, u0, u1, v0, v1, lu, lv, dn, r, team, seed, kind, sdu, sdv, sa, tn, dt, dripOnly) {
    // issue570EmitGrowth's body-only pass. Without the flag below it would add
    // and delete an own method on every landing, and property reads on an object
    // with a deleted property are no longer cached (JavaScriptCore).
    if (this._issue570BodyOnlyDepth > 0) {
      if (dripOnly !== 0) throw new Error('Issue #570 body-only draw expected a native body quad');
      dripOnly = 2;
    }
    // The page drops every quad outside the chart and its border. Most quads
    // of running wall drips are such misses: do not send them at all.
    if (borders && missesChart(face, borders[face.id], u0, u1, v0, v1)) return;
    this.quads++;
    if (verify) return;
    reserveAtlas(18);
    const a = atlasPage, i = atlasUsed;
    a[i] = face.id;
    a[i + 1] = u0;
    a[i + 2] = u1;
    a[i + 3] = v0;
    a[i + 4] = v1;
    a[i + 5] = lu;
    a[i + 6] = lv;
    a[i + 7] = dn;
    a[i + 8] = r;
    a[i + 9] = team;
    a[i + 10] = seed;
    a[i + 11] = kind;
    a[i + 12] = sdu;
    a[i + 13] = sdv;
    a[i + 14] = sa;
    a[i + 15] = tn;
    a[i + 16] = dt;
    a[i + 17] = dripOnly;
    atlasUsed = i + 18;
  }
  _drawQuads() {
    if (!verify && (this.quads || this.dryMesh.visible)) {
      reserveAtlas(2);
      atlasPage[atlasUsed++] = -1;
      atlasPage[atlasUsed++] = this.dryMesh.visible ? this._dryU.uDry.value : 0;
    }
    this.quads = 0;
  }
}
SimulationPaint.prototype._pushQuad._iwIssue570Aware = true;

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
  // Subsequent snapshots may still show an older intro aim.
  if (first) {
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

let diagnosticRandom = null;
const initialRules = new WeakMap();
const neverDrawn = () => false;

async function init(d) {
  diagnosticRandom = null;
  if (Number.isInteger(d.offlineProfileSeed) && d.offlineProfileSeed >= 0 && d.offlineProfileSeed <= 0xffffffff) {
    const { seededCall, tickSeed } = await import('../../../src/dev/profile-lab-contract.mjs');
    diagnosticRandom = (tick, fn) => seededCall(Math, tickSeed(d.offlineProfileSeed, tick), fn);
  }
  if (d.facePack) {
    d.level.manifest.faces = unpackFaces(...d.facePack);
    d.facePack = null;
  }
  if (d.turfPack) await NativeLevel.admitWorkerTurfPack(d.level, d.turfPack, nativeStageBuild, d.optimization);
  verify = d.verify;
  // From here on the packers write into one buffer per reply.
  if (!verify) frame.rows = rowStream();
  // The page draws its own poses. `verify` compares both sides tick by tick.
  G.poseUnseen = !verify && d.unseenPoses !== false;
  prepareSourceBanks(G.poseUnseen ? withoutUnseenBones : null);
  // Only this offline Worker builds a cheaper rig. The page still receives
  // every pose and trigger, and replays them with the full motion bank.
  G.proceduralBotPoses = G.poseUnseen && d.opts.mode === 'turf' && !d.opts.range && !d.opts.attract && d.opts.roster == null;
  if (!verify) installMatchInsights({ Projectiles, Match, on });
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
    rumble(...args) {
      if (!verify) events.push(['rumble', args]);
    },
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
  // The Worker owns this projected input. NativeLevel has built the live
  // faces; keep their triangle views, not the duplicate constructor rows.
  d.level.manifest.faces = null;
  if (!verify) level.cacheWorkerGround(game.s3Clock);
  G.physics = new NativePhysics(level);
  const nav = (G.nav = Object.assign(new NavGraph(level, G.physics, { deferBuild: !!d.nav }), d.nav));
  if (!verify && d.nav) prepareWorkerPaintGoals(nav);
  G.paint = new SimulationPaint(null, level, {
    atlasSize: d.size,
    maxDensity: d.size >= 4096 ? 30 : 18,
    cell: d.cell,
  });
  // Nothing is painted before setup() below.
  if (!verify) G.paint._workerDirty = new CellSet(G.paint.grid.length);
  if (G.paint.grid.length !== d.grid || G.paint.turfTotal !== d.turfTotal)
    throw Error('Paint grid layout mismatch');
  G.projectiles = new Projectiles(G.scene, { simulationOnly: true });
  if (!verify) shotId = trackShots(G.projectiles);
  G.fx = fxCommands();
  // Direct one-shots have no bus event. Weapon fire/impact still uses
  // the normal audio listeners on the presentation side.
  G.audio = {
    play(name, options) {
      if (!verify) events.push(['sound', name, fields(options)]);
    },
    loop() {},
    weaponBank: () => ({ realOnly: true }),
  };
  G.projectiles._draw = () => {}; // instanced draw buffers live on the main thread
  const m = (game.match = G.match = new Match({ ...d.opts, CharacterClass: Character, input, rig }));
  m._nativeMatchWorker = true;
  if (d.offlineSetup) {
    initialRules.set(m, d.offlineSetup.rules);
    bindWorkerLoadout(m, d.offlineSetup.loadout);
  }
  replay(d.random, () => m.setup());
  if (m.actors.length !== d.weapons.length || m.actors.some((a, i) => a.weaponId !== d.weapons[i]))
    throw Error('Roster mismatch');
  await Promise.all(m.actors.map((a) => a.character._sourceMotionLoader));
  // Before the first tick: building one takes tens of milliseconds.
  for (const a of m.actors) {
    prepareKitModels(THREE, a);
    await prepareMatchCaches(THREE, a, G);
    // Without a renderer a kid never counts as warmed, so every tick started
    // another warm-up only to find these models already built.
    a.character.warmAll = neverDrawn;
  }
  if (!verify) on('all:special',e=>{
    const visual=captureWorkerWailVisual(m,e);
    if(visual)events.push(['wailVisual',visual]);
  });
  // Only a normal native Turf Worker owns this pre-GO handoff. Main keeps
  // reusing its workspace across stages, including fallback and verify.
  if (!d.verify && G.match === m && G.nav === nav && m.state === 'init' &&
      !m.ranked && !m.attract && m.opts.mode === 'turf' && !m.opts.range && m.opts.roster == null)
    releasePreparedNavTopologyScratch(nav);
  if (!verify)
    for (const name of [
      'team:signal',
      'match:count',
      'match:oneminute',
      'splatted',
      'respawn',
      'squidspawn:launch',
      'squidspawn:land',
      'weapon:fire',
      'weapon:impact',
      'weapon:canopy',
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
      on(name, payload => events.push(workerEventRow(name, payload, m.actors, G.projectiles, game.s3Clock.ticks, bombBirths)));
    }
  if (!verify) for (const actor of m.actors) trackWorkerCompactCanopy(actor, emit);
  m.actors.forEach(({ character: ch }, index) => {
    ch._dotSlot = d.slots[index];
    if (verify) return;
    // A reply may cover several render intervals. Keep the actual pose
    // calls and their order relative to triggers, including deferred ticks.
    const actor = m.actors[index];
    const update = ch.update;
    ch.update = function (dt, anim) {
      const { s3Clock: clock } = game;
      const special = snapshotSpecial(actor);
      const hold = m.actors[index].s3?.squidSpawn?.phase === 'aim';
      const row = {
        index,
        at: frame.rows ? writePose(dt, this.hurt, this.visible, hold, game._iwDebtUndrawnSlice, this, anim?.localMove) : -1,
        anim: packFields(anim),
        weaponView: snapshotWeaponActor(actor),
        ...(special ? { special } : {}),
        advancing: clock.advancing,
        finalTick: clock.finalTick,
      };
      if (row.at < 0) Object.assign(row, {
        dt,
        move: { ...anim?.localMove },
        root: this.root.position.toArray(),
        rotation: this.root.quaternion.toArray(),
        visible: this.visible,
        hurt: this.hurt,
        hold,
        undrawn: game._iwDebtUndrawnSlice,
      });
      events.push(['pose', row]);
      return update.call(this, dt, anim);
    };
    const trigger = ch.trigger;
    ch.trigger = function (name, arg) {
      const special = snapshotSpecial(actor);
      events.push(['trigger', { index, name, arg: typeof arg === 'object' ? fields(arg) : arg, weaponView: snapshotWeaponActor(actor), ...(special ? { special } : {}) }]);
      return trigger.call(this, name, arg);
    };
  });
  if (!verify) on('team:wipeout', ({ match, team, sequence }) => {
    if (match === m) events.push(['wipeout', team, sequence]);
  });
  m.start();
  beginTurfIntro(game, G, THREE);
  on('match:state', ({ state }) => {
    // HUD.banner('go') draws angle, distance and scale for ten droplets
    // synchronously during this gameplay tick. Preserve that stream position.
    const drops = state === 'playing' ? Array.from({ length: 30 }, () => Math.random()) : null;
    if (!verify && state === 'finish')
      deadline = { cells: dirtyCells(G.paint), coverage: m.s3FinishCoverage, version: G.paint.version };
    if (!verify) events.push(['state', state, drops]);
    if (state === 'playing') rig.follow(m.local, true);
  });
  self.postMessage({ type: 'ready', turfPack: NativeLevel.usedTurfPack(level), resultInsights: !verify,
    ...(d.offlineSetup ? { offlineSetup: true } : {}) });
}

function step(d, hidden = false) {
  const { game, match: m, input } = G;
  if (d.borders) borders = d.borders;
  if (d.id === 1) {
    G.time = d.time;
    game.s3Clock.ticks = d.baseTick ?? 0;
  }
  if (d.pausedTicks !== undefined) {
    if ((game._stableWorkerPauseTicks || 0) < 8 || !m.paused || !Number.isSafeInteger(d.pausedTicks) || d.pausedTicks <= 0)
      throw Error('Worker invalid parked ticks');
    // FixedClock advances during an ordinary pause, but gameplay/world time
    // does not. Advance only the counter for already acknowledged idle work.
    game.s3Clock.ticks += d.pausedTicks;
  }
  if (d.baseTick != null && game.s3Clock.ticks !== d.baseTick) throw Error('Worker clock out of sync');
  if (!d.committed) game.s3Clock._committedDebtCommand = null;
  // Catching up: a later packet of this batch is the one that gets drawn.
  game._iwDebtUndrawnSlice = d.undrawn || hidden;
  m.paused = d.paused;
  d.rendered?.forEach((rendered, i) => {
    m.actors[i].character._rendered = rendered;
  });
  if (m.controller) {
    Object.assign(m.controller, { menuBlocked: d.menuBlocked, orientationBlocked: d.orientationBlocked });
    if (d.menuTakeover === true) m.controller.cancelForMenuTakeover?.();
  }
  // Retire derived holds/charges on the actor that owns combat. Unlike a
  // genuine finger-up this can never request a release shot or throw.
  if (d.platformInputReset === true) resetPlatformInput(input, m.controller);
  // Use the previous jump phase before applying a new map command or input.
  if (d.beforeAim) {
    const jump = m.local.superJumpState;
    for (const dt of d.beforeAim) G.rig._advanceJumpAim(jump, jump?.phase === 'flight', dt);
  }
  if (d.input) {
    if (d.aimSettings) applyWorkerAimSettingsDelta(G.settings, d.aimSettings);
    installInput(input, d.input);
    if (input.mobile && m.controller) input.mobile.onMapChange = (open) => m.controller.setTurfMap(open);
    if (d.mapCommands) applyMap(m, d.mapCommands);
    if (d.signals?.up) m.local._signalUpPending = true;
    if (d.signals?.cheer) m.local._catalogueCheerPending = true;
    if (d.signals?.nice) G.teamSignals?.send(m.local, 'nice');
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
  let proofs;
  if (d.random) proofs = captureVerifyTicks(game.s3Clock, G, () => replay(d.random, run), { sample: d.sample });
  else if (diagnosticRandom) {
    if (d.count !== 1 || !Number.isInteger(d.baseTick)) throw Error('offline diagnostic requires one fixed tick');
    diagnosticRandom(d.baseTick, run);
  } else run();
  if (!d.sample && !d.undrawn && d.camera.mode === 'follow') {
    const jump = m.local.superJumpState;
    G.rig._advanceJumpAim(jump, jump?.phase === 'flight', d.dt);
  }
  // Keep sending full snapshots through the pause boundary, any landing
  // turn, and enough settled ticks to flush the smoother's six-step delay.
  const still = m.paused && m.state === 'playing' && m.local?.alive &&
    !m.controller?._menuGameplayRearm?.size && !m.controller?.mapHeld &&
    !m.local.superJumpState && !G.rig._sjWasFlight && !(G.rig._sjLandT < 0.45) &&
    !d.sample && !d.menuTakeover && !d.platformInputReset && !d.mapCommands && !d.signals;
  game._stableWorkerPauseTicks = still ? Math.min(8, (game._stableWorkerPauseTicks || 0) + d.count) : 0;
  return proofs;
}

function snapshotSpecial(actor) {
  // Some native updates temporarily hide the gameplay token while posing.
  if (!actor.alive) return undefined;
  const token = specialPresentationToken(actor);
  const state = actor._s3AllSpecialState;
  // Several kits keep their live phase in the owner state, not in the token.
  // An old state (even for the same kit) cannot describe a new activation.
  const phase = state && state.controlToken === token && state.id === token?.id ? state.phase : undefined;
  return workerSpecialSnapshot(token, phase, phase ? state : null);
}

// Group penetration keeps a Worker-owned WeakMap on the live armor. Only the
// three presentation scalars cross the clone boundary; do not move or clear
// the ledger, or the next lobe of the same attack could deal the wrong damage.
function packSpawnArmor(armor) {
  return armor ? { hp: armor.hp, remaining: armor.remaining, breakRemaining: armor.breakRemaining } : armor;
}

// Only the on-device measurement asks for scopes; every other message removes them.
function frame(frames, tag = 0, timelineTag = null, detail = null) {
  const mode = !verify && tag && detail?.worker;
  if (frame.profile && (!mode || frame.profile.deep !== (mode === 'deep'))) {
    frame.profile.restore();
    frame.profile = null;
  }
  if (!detail?.scopes !== !frame.scopes) {
    frame.scopes?.restore();
    frame.scopes = detail?.scopes ? createScopes(() => performance.now()) : null;
    if (frame.scopes) wrapSimulation(frame.scopes, G);
  }
  if (mode && !frame.profile) frame.profile = createWorkerSteps(G, mode === 'deep', () => performance.now(), () => atlasUsed * 8);
  const profile = frame.profile, worker = profile?.begin();
  const timing = tag || timelineTag;
  const start = timing ? performance.now() : 0;
  frame.rows?.begin();
  let count = 0;
  const lastTick = frames.findLastIndex((entry) => entry.count > 0);
  let proofs;
  if (verify) {
    if (frames.length !== 1) throw Error('Worker verify expects one input frame');
    proofs = step(frames[0]);
    count = frames[0].count;
  } else frames.forEach((entry, i) => {
    step(entry, i < lastTick);
    count += entry.count;
  });
  const stepped = timing ? performance.now() : 0;
  profile?.packing(stepped);
  const { match: m, paint } = G;
  const d = frames.at(-1);
  const result = { type: 'frame', first: frames[0].id, id: d.id, count };
  if (d.random) {
    result.baseTick = d.baseTick;
    result.proofs = proofs;
  }
  else {
    const cells = dirtyCells(paint);
    profile?.mark('cells');
    const atlas = finishAtlas(result);
    profile?.mark('atlas');
    Object.assign(result, {
      cells,
      atlas,
      events,
      deadline,
      paused: m.paused,
      ...(G.game?._stableWorkerPauseTicks >= 8 ? { pauseReady: true } : {}),
      dirty: paint.inkDirty,
      flight: G.projectiles.inkFlight.time,
      time: G.time,
      state: m.state,
      stateT: m.stateT,
      remaining: m.time,
      result: m.result,
      ...(m.state === 'judge' || m.state === 'results' ? { resultInsights: snapshotMatchInsights(m.actors) } : {}),
      yaw: G.rig.yaw,
      pitch: G.rig.pitch,
      // The friction PlayerController.update() gave the look input. The page
      // repeats the input that this answer has not used yet.
      ...(m.controller?.assist?.has
        ? { lookFriction: 1 - 0.42 * m.controller.assist.closeness * m.controller.assist.strength } : {}),
      enabled: m.controller?.enabled,
      // One scalar only: no private action, device or lock objects. Null is
      // normal reusable charge; a numeric zero still means active/spent.
      localSpecialHud: m.local
        ? specialGaugeFraction(m.local, false) ?? (m.local.specialActive ? m.local.specialFrac() : null)
        : null,
      signalClock: G.teamSignals?.clock,
      targets: (G.bigBubblerJumpTargets?.(m.local.team) || []).map(fields),
      mapHeld: m.controller?.mapHeld,
      mapOwner: G.input.mobile?._mapOwner,
      navigationEnabled: m.controller?.navigationEnabled,
      respawnNavigation: m.controller?._respawnNavigationActive,
      padJumpIndex: m.controller?.padJumpIndex,
      paintTime: paint.clock,
      version: paint.version,
      counts: paint.counts,
      actors: (profile?.mark('meta'), m.actors.map((a) => ({
        body: packActor(a),
        hud: readWorkerHudActor(a, m.local, G.time),
        jump: a.superJumpState && fields(a.superJumpState),
        special: snapshotSpecial(a),
        anim: packFields(a.anim),
        stats: packFields(a.stats),
        intent: packFields(a.intent),
        runner: snapshotWeaponRunner(a),
        weaponView: snapshotWeaponActor(a),
        s3: packFields(a.s3),
        spawn: a.s3?.squidSpawn,
        armor: packSpawnArmor(a.s3?.spawnArmor),
        move: a.anim.localMove,
        visible: a.character.root.visible,
        root: a.character.root.position.toArray(),
        rotation: a.character.root.quaternion.toArray(),
      }))),
      bombs: (profile?.mark('actors'), G.projectiles.bombs.map((b) => ({
        id: shotId(b),
        body: fields(b),
        owner: m.actors.indexOf(b.owner),
        model: b.s3Model?.id || 'bomb',
        birth: takeWorkerBombBirth(bombBirths, b),
        meshScale: b.mesh?.scale.toArray(),
        rotation: b.mesh?.quaternion.toArray(),
        modelRotation: b.s3Model?.root.quaternion.toArray(),
        offset: b.s3Model?.root.position.toArray(),
        scale: b.s3Model?.root.scale.toArray(),
        intensity: b.body?.material?.emissiveIntensity,
      }))),
      weaponCanopyFlights: (profile?.mark('bombs'), snapshotWeaponCanopies(m,G.projectiles)),
      shots: (profile?.mark('canopies'), G.projectiles.list.map((p) => {
        const row = { id: shotId(p), body: packWeaponShot(p), owner: m.actors.indexOf(p.owner) };
        const weaponVisual = snapshotWeaponShot(p);
        if (weaponVisual) row.weaponVisual = weaponVisual;
        const drop = wallDropView(p);
        if (drop) row.wallDrop = drop;
        return row;
      })),
    });
    profile?.mark('shots');
    const worldModels = snapshotWorkerWorldModels(m,G.projectiles,undefined,result);
    if (worldModels) result.worldModels = worldModels;
    profile?.mark('world');
    const flyingEffects = snapshotFlyingEffects(G.projectiles, shotId);
    if (flyingEffects) result.flyingEffects = flyingEffects;
    const aimId = m.local?.specialActive?.id;
    if (aimId === 'tentaMissiles' || aimId === 'superChump') {
      const preview = packWorkerSpecialAimPreview(m, G.actors, specialAimApi, tentaMissilesLockRowsForVfx, superChumpLandingPreview);
      if (preview) result.specialAimPreview = preview;
    }
  }
  profile?.mark('effects');
  if (result.cells && frame.rows) result.rows = frame.rows.take();
  profile?.mark('rows');
  if (timing) {
    const post = performance.now(), origin = performance.timeOrigin;
    if (timelineTag) result.workerTimeline = { token: timelineTag, enter: start, stepped, post,
      origin: Number.isFinite(origin) ? origin : null,
      replacementBytes: (result.cells?.buffer.byteLength || 0) + (result.atlas?.buffer.byteLength || 0) +
        (result.rows?.num.buffer.byteLength || 0) };
    if (tag) result.profilerTimes = { tag, sim:stepped-start, pack:post-stepped, service:post-start,
      entryEpoch:Number.isFinite(origin) ? origin+start : null, postEpoch:Number.isFinite(origin) ? origin+post : null,
      ...(worker && { worker }),
      ...(frame.scopes && { scopes: frame.scopes.take(), missing: frame.scopes.missing }), ...(detail?.speed && { speed: fixedWork(() => performance.now(), 3) }) };
  }
  const transfer = result.cells ? [result.cells.buffer, result.atlas.buffer] : [];
  if (result.rows) transfer.push(result.rows.num.buffer);
  if (result.deadline) transfer.push(result.deadline.cells.buffer);
  if (result.flyingEffects?.detached) transfer.push(result.flyingEffects.detached.buffer);
  const sending = profile ? performance.now() : 0;
  self.postMessage(result, transfer);
  // The reply has left. Piggyback the API duration on the next reply.
  if (profile) profile.posted(result.id, performance.now() - sending);
  if (paint.inkDirty)
    Object.assign(paint.inkDirty, { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity, full: false });
  deadline = null;
  paint._workerDirty.clear();
  events.length = 0;
  wakes.clear();
}

export function listen() {
  installCustomMatch({ Match, Projectiles }, match => initialRules.get(match));
  self.onmessage = async ({ data }) => {
    if (data?.type === 'debug-match-clock') {
      const rx = performance.now(), origin = performance.timeOrigin;
      // Debug calibration failure can never stop the authoritative match.
      try { self.postMessage({ type: 'debug-match-clock-ack', id: data.id, rx, tx: performance.now(),
        origin: Number.isFinite(origin) ? origin : null }); } catch {}
      return;
    }
    try {
      if (data.type === 'init') await init(data);
      else if (data.type === 'steps') frame(data.frames, data.profilerTag, data.timelineTag, data.profilerDetail);
      else frame([data], undefined, data.timelineTag);
    } catch (e) {
      self.postMessage({ type: 'error', message: String(e), stack: e.stack });
    }
  };
  self.postMessage({ type: 'boot' });
}
