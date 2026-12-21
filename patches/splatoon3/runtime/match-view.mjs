import * as THREE from 'three';
import { buildThrownBombModel } from './bomb-models.mjs';
import { holdSpawnPose } from './spawn-pose-motion.mjs';
import { emit } from '../../../src/core/ctx.js';
import { captureFinishMapSnapshot } from './turf-finish.mjs';
import { advanceIntroPresentation } from './intro-presentation.mjs';
import { restore, withRandom } from './match-bridge.mjs';

// Each record is an existing PaintSystem._pushQuad call or a draw/dry
// boundary. No body stamp, growth or turf credit may run twice.
function applyCells(paint, d) {
  for (let i = 0; i < d.cells.length; i += 2) paint.grid[d.cells[i]] = d.cells[i + 1];
  paint.version = d.version;
}

function applyPaint(paint, d) {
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
  const q = d.atlas;
  for (let i = 0; i < q.length;) {
    const face = q[i++];
    if (face === -1) {
      const dry = q[i++];
      paint.dryMesh.visible = dry > 0;
      paint._dryU.uDry.value = dry;
      try {
        paint._drawQuads();
      } finally {
        paint.dryMesh.visible = false;
      }
    } else {
      paint._pushQuad(paint.level.faces[face], ...q.subarray(i, i + 17));
      i += 17;
    }
  }
}

function actors(m, d) {
  d.actors.forEach((row, i) => {
    const a = m.actors[i],
      ch = a.character;
    for (const [obj, values] of [
      [a, row.body],
      [a.stats, row.stats],
      [a.intent, row.intent],
      [a.anim, row.anim],
      [a.s3, row.s3],
      [a.weaponRunner, row.runner],
    ])
      restore(obj, values, THREE);
    a.s3.spawnArmor = row.armor;
    if (row.spawn) Object.assign((a.s3.squidSpawn ??= {}), row.spawn);
    else delete a.s3.squidSpawn;
    Object.assign(a.anim.localMove, row.move);
    ch.root.position.fromArray(row.root);
    ch.root.quaternion.fromArray(row.rotation);
    if (ch.visible !== row.visible) ch.setVisible(row.visible);
  });
}

// Mirror only the animation inputs. No Actor.update, movement, fire,
// projectile sweep or ink-credit update runs in the presentation realm.
function pose(G, a, row) {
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
    if (ch.visible !== row.visible) ch.setVisible(row.visible);
    holdSpawnPose(ch, row.hold);
    ch.setHurt(row.hurt, G.teamColors[a.enemyTeam]);
    ch.root.position.fromArray(row.root);
    ch.root.quaternion.fromArray(row.rotation);
    restore(a.anim, row.anim, THREE);
    Object.assign(a.anim.localMove, row.move);
    ch.update(row.dt, a.anim);
  } finally {
    clock.advancing = advancing;
    clock.finalTick = finalTick;
    game._iwDebtUndrawnSlice = undrawn;
  }
}

function projectiles(G, d) {
  const p = G.projectiles;
  const old = new Map(p.list.map((x) => [x._workerShot, x]));
  p.list.length = 0;
  for (const row of d.shots) {
    const shot = old.get(row.id) || { _workerShot: row.id };
    old.delete(row.id);
    restore(shot, row.body, THREE);
    shot.owner = G.actors[row.owner];
    p.list.push(shot);
  }
  for (const shot of old.values()) p.projectileVisuals.release(shot);
  p.inkFlight.time = d.flight;
  p._draw();
}

function bombs(G, d) {
  const system = G.projectiles;
  const old = new Map(system.bombs.map((b) => [b._workerBomb, b]));
  system.bombs.length = 0;
  for (const row of d.bombs) {
    let b = old.get(row.id);
    if (!b) {
      const model = buildThrownBombModel(THREE, row.model, system._bombMat(row.body.team).clone());
      b = { _workerBomb: row.id, mesh: new THREE.Group(), body: model.body, s3Model: model };
      b.mesh.add(model.root);
      G.scene.add(b.mesh);
    }
    old.delete(row.id);
    restore(b, row.body, THREE);
    b.owner = G.actors[row.owner];
    b.mesh.position.copy(b.pos);
    if (row.rotation) b.mesh.quaternion.fromArray(row.rotation);
    if (row.modelRotation) b.s3Model.root.quaternion.fromArray(row.modelRotation);
    if (row.offset) b.s3Model.root.position.fromArray(row.offset);
    if (row.scale) b.s3Model.root.scale.fromArray(row.scale);
    if (row.intensity != null) b.body.material.emissiveIntensity = row.intensity;
    system.bombs.push(b);
  }
  for (const b of old.values()) {
    G.scene.remove(b.mesh);
    b.mesh.traverse((node) => node.material?.dispose?.());
  }
}

export function present(G, m, d) {
  G.time = d.time;
  m.time = d.remaining;
  m.state = d.state;
  m.stateT = d.stateT;
  m.result = d.result;
  G.rig.yaw = d.yaw;
  G.rig.pitch = d.pitch;
  if (m.controller) m.controller.mapHeld = d.mapHeld;
  if (d.deadline) {
    m.s3FinishCoverage = d.deadline.coverage;
    applyCells(G.paint, d.deadline);
    if (G.paint.inkDirty) G.paint.inkDirty.full = true;
    captureFinishMapSnapshot(m, G.game.minimap);
  }
  applyPaint(G.paint, d);
  actors(m, d);
  projectiles(G, d);
  bombs(G, d);
  advanceIntroPresentation(G.game);
  for (const [kind, value, drops] of d.events) {
    if (kind === 'state') {
      const announce = () => emit('match:state', { match: m, state: value });
      if (drops) {
        let i = 0;
        const random = Math.random;
        withRandom(() => drops[i++] ?? random(), announce);
      } else announce();
    } else if (kind === 'fx') {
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
    } else if (kind === 'pose') pose(G, m.actors[value.index], value);
    else if (kind === 'trigger') m.actors[value.index].character.trigger(value.name, value.arg);
    else {
      const payload = {};
      restore(payload, value.body, THREE);
      for (const [key, index] of Object.entries(value.refs)) payload[key] = m.actors[index];
      emit(kind, payload);
    }
  }
  if (d.count && !d.paused) for (const a of m.actors) a.presentSpawn?.(d.count / 60);
}
