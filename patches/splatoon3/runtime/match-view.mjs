import { reportCommittedContextResult } from '../../local-quality/result-continuation.mjs';
import { turfPoints as committedWorkerTurfPoints } from './special-paint-rate.mjs';
import * as THREE from 'three';
import { presentWorkerWorldModels } from './match-world-models.mjs';
import { getWeaponDef } from '../../../src/game/character-weapons.js';
import { applyWeaponActor, applyWeaponCanopies, applyWeaponShot, beginWeaponShots, finishWeaponShots, restoreWeaponRunner } from './match-weapon-view.mjs';
import { presentWorkerWailVisual } from './match-special-continuations.mjs';
import { restoreFlyingEffects } from './match-flying-view.mjs';
import { buildThrownBombModel } from './bomb-models.mjs';
import { holdSpawnPose } from './spawn-pose-motion.mjs';
import { emit } from '../../../src/core/ctx.js';
import { captureFinishMapSnapshot } from './turf-finish.mjs';
import { advanceIntroPresentation } from './intro-presentation.mjs';
import { applyWorkerSpecial, presentWake, replayPaint, restore, restorePacked, withRandom, workerSpecialPoseChanged } from './match-bridge.mjs';

import { openRows, readPose } from './match-rows.mjs';
import { applyMatchInsights } from './match-insights.mjs';
import { createPrior } from './match-smooth.mjs';
import { applyWorkerHudActor, presentWorkerWipeout } from './match-worker-hud.mjs';

import { applyWorkerSpecialAimPreview } from './match-special-aim-preview.mjs';
const _oldShots = createPrior('_workerShot');
const _oldBombs = createPrior('_workerBomb');
const posedSpecial = new WeakMap();

// Each record is an existing PaintSystem._pushQuad call or a draw/dry
// boundary. No body stamp, growth or turf credit may run twice.
function applyCells(paint, d) {
  for (let i = 0; i < d.cells.length; i += 2) paint.grid[d.cells[i]] = d.cells[i + 1];
  paint.version = d.version;
}

// Runs only reference earlier literals in this packet. The scratch ends
// at the synchronous replay: InkLog copies its own history, and the original
// packet (including its wire byte count) remains intact for diagnostics.
function expandAtlas(paint, q, words) {
  if (!words) return q;
  let out = paint._workerAtlasScratch;
  if (!out || out.length < words) {
    out = new Float64Array(2 ** Math.ceil(Math.log2(words)));
    if (out.length <= 524288) paint._workerAtlasScratch = out;
  }
  let at = 0;
  for (let i = 0; i < q.length;) {
    if (q[i] !== -2) {
      const start = i;
      do { i += q[i] === -1 ? 2 : 18; } while (i < q.length && q[i] !== -2);
      out.set(q.subarray(start, i), at);
      at += i - start;
      continue;
    }
    const start = q[i + 1], count = q[i + 2], tn = q[i + 3], dt = q[i + 4];
    if (!(count > 0 && count % 18 === 0 && start >= 0 && start + count <= i))
      throw Error('Invalid match paint run');
    out.set(q.subarray(start, start + count), at);
    const end = at + count;
    for (let k = at + 15; k < end; k += 18) {
      out[k] = tn;
      out[k + 1] = dt;
    }
    at = end;
    i += 5;
  }
  if (at !== words) throw Error('Invalid match paint length');
  return out.subarray(0, at);
}

function applyPaint(paint, d, detail, atlas) {
  paint.useFixedPaintClock();
  applyCells(paint, d);
  paint.counts[0] = d.counts[0];
  paint.counts[1] = d.counts[1];
  paint.clock = d.paintTime;
  if (d.dirty) {
    const old = paint.inkDirty;
    if (old) {
      d.dirty.x0 = Math.min(d.dirty.x0, old.x0);
      d.dirty.x1 = Math.max(d.dirty.x1, old.x1);
      d.dirty.z0 = Math.min(d.dirty.z0, old.z0);
      d.dirty.z1 = Math.max(d.dirty.z1, old.z1);
      d.dirty.full ||= old.full;
    }
    paint.inkDirty = d.dirty;
  }
  if (detail) detail.paintReplay(paint, atlas, replayPaint);
  else replayPaint(paint, atlas);
}

function actors(m, d) {
  const list = d.actors;
  for (let i = 0; i < list.length; i++) {
    const row = list[i],
      a = m.actors[i],
      ch = a.character;
    restorePacked(a, row.body, THREE, 'specialActive');
    restorePacked(a.stats, row.stats, THREE);
    restorePacked(a.intent, row.intent, THREE);
    restorePacked(a.anim, row.anim, THREE);
    restorePacked(a.s3, row.s3, THREE);
    restoreWeaponRunner(a.weaponRunner, row.runner, THREE);
    if (row.jump) restore((a.superJumpState ??= {}), row.jump, THREE);
    else a.superJumpState = null;
    a.s3.spawnArmor = row.armor;
    if (row.spawn) Object.assign((a.s3.squidSpawn ??= {}), row.spawn);
    else delete a.s3.squidSpawn;
    Object.assign(a.anim.localMove, row.move);
    ch.root.position.fromArray(row.root);
    ch.root.quaternion.fromArray(row.rotation);
  }
}

// Mirror only the animation inputs. No Actor.update, movement, fire,
// projectile sweep or ink-credit update runs in the presentation realm.
function pose(G, a, row) {
  if (row.at >= 0) row = readPose(row);
  const ch = a.character,
    game = G.game,
    clock = game.s3Clock;
  const { advancing, finalTick } = clock,
    undrawn = game._iwDebtUndrawnSlice;
  try {
    clock.advancing = row.advancing;
    clock.finalTick = row.finalTick;
    game._iwDebtUndrawnSlice = row.undrawn;
    a.rewindSpawnPortrait?.();
    ch._presentationOnly = true;
    if (ch.visible !== row.visible) ch.setVisible(row.visible);
    holdSpawnPose(ch, row.hold);
    ch.setHurt(row.hurt, G.teamColors[a.enemyTeam]);
    ch.root.position.fromArray(row.root);
    ch.root.quaternion.fromArray(row.rotation);
    restorePacked(a.anim, row.anim, THREE);
    Object.assign(a.anim.localMove, row.move);
    applyWorkerSpecial(a, row.special);
    if (Object.hasOwn(row,'weaponView')) applyWeaponActor(a,row.weaponView,THREE);
    ch.update(row.dt, a.anim);
    if (row.special) posedSpecial.set(a, row.special);
    else posedSpecial.delete(a);
  } finally {
    clock.advancing = advancing;
    clock.finalTick = finalTick;
    game._iwDebtUndrawnSlice = undrawn;
  }
}

function projectiles(G, m, d, detail) {
  const p = G.projectiles;
  const old = _oldShots, groups = beginWeaponShots(p);
  p.inkFlight.time = d.flight;
  try {
    old.begin(p.list);
    p.list.length = 0;
    for (let i = 0; i < d.shots.length; i++) {
      const row = d.shots[i];
      let shot = old.take(row.id);
      if (!shot) {
        const t = detail?.now();
        shot = { _workerShot: row.id };
        detail?.created(t);
      }
      const previousAge = shot.age;
      restorePacked(shot, row.body, THREE);
      applyWeaponShot(shot, row.weaponVisual, groups);
      shot._workerWallDrop = row.wallDrop;
      shot.owner = G.actors[row.owner];
      if (!shot.s3SpecialWeapon && shot.pos?.isVector3 && shot.vel?.isVector3 && shot.prev?.isVector3 &&
          !(shot.delay > 0 || shot._s3SloshBirthPending)) p.projectileVisuals?.recordPhysicsPoint?.(shot,previousAge ?? shot.age);
      p.list.push(shot);
    }
    for (let shot; (shot = old.left()) !== undefined;) p.projectileVisuals.release(shot);
  } finally {
    old.end();
    finishWeaponShots(groups);
  }
  restoreFlyingEffects(p,m,d.flyingEffects);
  p.syncWorkerSpecialRounds?.(m);
  p._syncChargingSights();
  p._draw();
}

function bombs(G, d, detail) {
  const system = G.projectiles;
  const old = _oldBombs;
  try {
    old.begin(system.bombs);
    system.bombs.length = 0;
    for (let i = 0; i < d.bombs.length; i++) {
      const row = d.bombs[i];
      let b = old.take(row.id);
      if (!b) {
        const t = detail?.now();
        const model = buildThrownBombModel(THREE, row.model, system._bombMat(row.body.team).clone());
        b = { _workerBomb: row.id, mesh: new THREE.Group(), body: model.body, s3Model: model };
        b.mesh.add(model.root);
        G.scene.add(b.mesh);
        detail?.created(t);
      }
      restore(b, row.body, THREE);
      if (row.birth) b._workerBombBirth = [row.birth[0], new THREE.Vector3().fromArray(row.birth[1])];
      b.owner = G.actors[row.owner];
      b.mesh.position.copy(b.pos);
      if (row.meshScale) b.mesh.scale.fromArray(row.meshScale);
      if (row.rotation) b.mesh.quaternion.fromArray(row.rotation);
      if (row.modelRotation) b.s3Model.root.quaternion.fromArray(row.modelRotation);
      if (row.offset) b.s3Model.root.position.fromArray(row.offset);
      if (row.scale) b.s3Model.root.scale.fromArray(row.scale);
      if (row.intensity != null) b.body.material.emissiveIntensity = row.intensity;
      system.bombs.push(b);
    }
    for (let b; (b = old.left()) !== undefined;) system._releaseBomb(b);
  } finally {
    old.end();
  }
}

// A reply can cover several steps but only its end is drawn. Mark every earlier
// pose as a non-final step: Character then carries its time to the last one
// (intermediate-tick-budget.mjs) instead of posing a body nobody sees.
export function deferHiddenPoses(events) {
  let mask = 0, extra = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev[0] !== 'pose') continue;
    const row = ev[1], idx = row.index;
    if (idx >= 0 && idx < 31) {
      const bit = 1 << idx;
      if (mask & bit) {
        row.advancing = true;
        row.finalTick = false;
      } else mask |= bit;
    } else {
      if (!extra) extra = new Set();
      if (extra.has(idx)) {
        row.advancing = true;
        row.finalTick = false;
      } else extra.add(idx);
    }
  }
}

export function present(G, m, d, syncMap, detail) {
  // Synchronous presentation, never authoritative simulation. Event listeners
  // can re-enter or throw; do not leak this state into a later owner/update.
  const previous = m._presentingWorkerReply;
  m._presentingWorkerReply = true;
  try {
    return applyWorkerReply(G, m, d, syncMap, detail);
  } finally {
    m._presentingWorkerReply = previous;
  }
}

function announceState(m, state, rolls) {
  const announce = () => emit('match:state', { match: m, state });
  if (!rolls) return announce();
  let i = 0;
  const random = Math.random;
  withRandom(() => rolls[i++] ?? random(), announce);
}

function applyWorkerReply(G, m, d, syncMap, detail) {
  let t = detail?.now();
  if (d.rows) openRows(d.rows);
  deferHiddenPoses(d.events);
  G.time = d.time;
  m.time = d.remaining;
  m.state = d.state;
  m.stateT = d.stateT;
  m.result = d.result;
  const specialHud = d.localSpecialHud;
  m._workerSpecialHud = Number.isFinite(specialHud) && specialHud >= 0 && specialHud <= 1 ? specialHud : null;
  G.rig.yaw = d.yaw;
  G.rig.pitch = d.pitch;
  m._workerTargets = d.targets.map((row) => {
    const target = {};
    restore(target, row, THREE);
    return target;
  });
  if (G.teamSignals) G.teamSignals.clock = d.signalClock;
  if (m.controller && syncMap) {
    const c = m.controller;
    c.enabled = d.enabled;
    c.navigationEnabled = d.navigationEnabled;
    c._respawnNavigationActive = d.respawnNavigation;
    c.padJumpIndex = d.padJumpIndex;
    if (c.mapHeld !== d.mapHeld) {
      c._turfMapEpoch = (c._turfMapEpoch ?? 0) + 1;
      c.mapHeld = c.padMapOpen = d.mapHeld;
      if (c.input.mobile) {
        c.input.mobile._mapOwner = d.mapOwner;
        c.input.mobile.setMap(d.mapHeld);
      }
    }
  }
  if (d.deadline) {
    m.s3FinishCoverage = d.deadline.coverage;
    applyCells(G.paint, d.deadline);
    if (G.paint.inkDirty) G.paint.inkDirty.full = true;
    captureFinishMapSnapshot(m, G.game.minimap);
  }
  detail?.phase('headerAndDeadline',t);
  t = detail?.now();
  const atlas = expandAtlas(G.paint, d.atlas, d.atlasWords);
  m._inkLog?.append(atlas);
  applyPaint(G.paint, d, detail, atlas);
  detail?.phase('paintAndCells',t);
  t = detail?.now();
  actors(m, d);
  d.actors.forEach((row, i) => applyWorkerHudActor(G, m, m.actors[i], row.hud, THREE));
  // Install before dispatching state events: a results listener may read it immediately.
  if (m._workerAuthorityInsights && (d.state === 'judge' || d.state === 'results'))
    applyMatchInsights(m.actors, d.resultInsights);
  detail?.phase('actorStateApply',t);
  if (d.result && (G.game?.R?._contextLost || G.game?.R?._iwResultSheet))
    reportCommittedContextResult(G, m, committedWorkerTurfPoints);
  t = detail?.now();
  projectiles(G, m, d, detail);
  bombs(G, d, detail);
  applyWeaponCanopies(G,m,d.weaponCanopyFlights,THREE,getWeaponDef);
  presentWorkerWorldModels(G,m,d.worldModels,THREE);

  detail?.phase('projectileAndBombApply',t);
  t = detail?.now();
  advanceIntroPresentation(G.game);
  for (let e = 0; e < d.events.length; e++) {
    const event = d.events[e], kind = event[0], value = event[1], extra = event[2];
    if (kind==='wailVisual') presentWorkerWailVisual(G,m,value);
    else if (kind === 'wipeout') presentWorkerWipeout(G.game.hud, m, value, extra);
    else if (kind === 'state') announceState(m, value, extra);
    else if (kind === 'sound') {
      const options = {};
      restore(options, extra, THREE);
      G.audio?.play(value, options);
    } else if (kind === 'rumble') G.input.rumble?.(...value);
    else if (kind === 'fx') {
      const args = value.values.map((v) => {
        if (v?.xyz) return new THREE.Vector3().fromArray(v.xyz);
        if (v?.rgb) return new THREE.Color().fromArray(v.rgb);
        if (v?.options) {
          const options = {};
          restore(options, v.options, THREE);
          return options;
        }
        return v;
      });
      G.fx?.[value.method]?.(...args);
    } else if (kind === 'wake') presentWake(G.fx, m.actors[value.index], value);
    else if (kind === 'pose') pose(G, m.actors[value.index], value);
    else if (kind === 'trigger') {
      const a = m.actors[value.index];
      applyWorkerSpecial(a, value.special);
      if (Object.hasOwn(value,'weaponView')) applyWeaponActor(a,value.weaponView,THREE);
      a.character.trigger(value.name, value.arg);
    } else {
      const payload = {};
      restore(payload, value.body, THREE);
      for (const key in value.refs) payload[key] = m.actors[value.refs[key]];
      if (kind === 'team:signal' && G.teamSignals) {
        const { list, last } = G.teamSignals;
        last.set(payload.actor, payload);
        list.push(payload);
        if (list.length > 16) list.shift();
      }
      emit(kind, payload);
    }
  }
  // A splat can follow the last pose within a batch. The final snapshot
  // owns visibility even when there was no further animation tick.
  d.actors.forEach((row, i) => {
    const a = m.actors[i];
    const ch = a.character;
    applyWorkerSpecial(a, row.special);
    if (Object.hasOwn(row,'weaponView')) applyWeaponActor(a,row.weaponView,THREE);
    if (ch.visible !== row.visible) ch.setVisible(row.visible);
    if (!row.visible) posedSpecial.delete(a);
    else if (workerSpecialPoseChanged(posedSpecial.get(a), row.special)) {
      // Simulation can end a visual action after its last pose (or skip a
      // hidden pose). Refresh only the view, with no elapsed game time.
      ch._presentationOnly = true;
      restorePacked(a.anim, row.anim, THREE);
      Object.assign(a.anim.localMove, row.move);
      ch.update(0, a.anim);
      if (row.special) posedSpecial.set(a, row.special);
      else posedSpecial.delete(a);
    }
    if (d.count && !d.paused) a.presentSpawn?.(d.count / 60);
  });
  if (d.specialAimPreview !== undefined || m._workerAimPreviewActive) applyWorkerSpecialAimPreview(m, d.specialAimPreview, THREE);
  detail?.phase('eventsAndPose',t);
}
