import { readRow, rowWriter, writingRows } from './match-rows.mjs';

// The wire format never contains a scene graph, mutable input owner or DOM node.
export function fields(source) {
  const out = {};
  for (const key of Object.keys(source || {})) {
    const v = source[key];
    if (v === null || ['number', 'string', 'boolean'].includes(typeof v)) out[key] = v;
    else if (v?.isVector3) out[key] = { xyz: v.toArray() };
  }
  return out;
}

// Worker visual events belong to their emission, not the final Actor pose
// of the batch. Use the existing fixed-step boundary of the native throw.
export function workerEventRow(name, payload, actors, projectiles, tick, bombBirths) {
  const refs = {};
  for (const key of ['actor', 'attacker', 'victim', 'source', 'target']) {
    const index = actors.indexOf(payload?.[key]);
    if (index >= 0) refs[key] = index;
  }
  const body = fields(payload);
  if (name === 'superjump' && payload?.phase === 'flight' && !body.pos && payload.actor?.pos?.isVector3)
    body.pos = { xyz: payload.actor.pos.toArray() };
  if (name === 'bomb:throw') {
    // Native throwBomb emits synchronously right after the new object was
    // pushed, before Projectiles.update integrates this step's bomb movement.
    const b = projectiles.bombs.at(-1);
    if (b?.kind === 'bomb' && !b.ghost && b.owner === payload?.actor && b.age === 0 && b.pos?.isVector3)
      bombBirths.set(b, [tick, b.pos.toArray()]);
  }
  return [name, { body, refs }];
}

export function takeWorkerBombBirth(births, bomb) {
  const birth = births.get(bomb);
  if (birth) births.delete(bomb);
  return birth;
}

// Every reply is self-contained. For long field lists, share a single
// serialized name table per shape within the reply. Structured clone only
// visits the wrapper once, even when many shots have the same layout.
// Values (including vectors and -0) never go through JSON.
const NO_FIELDS = Object.freeze({ keys: Object.freeze([]), values: Object.freeze([]) });
const interned = new Map();

function internKeys(names) {
  const id = JSON.stringify(names);
  let shape = interned.get(id);
  if (!shape) {
    if (interned.size >= 1024) interned.clear();
    shape = { names, wire: names.length < 32 ? names : { json: id } };
    interned.set(id, shape);
  }
  return shape;
}
const decoded = new Map();
export function packedKeys(keys) {
  if (Array.isArray(keys)) return keys;
  let names = decoded.get(keys.json);
  if (!names) {
    if (decoded.size >= 1024) decoded.clear();
    names = JSON.parse(keys.json);
    decoded.set(keys.json, names);
  }
  return names;
}

// Each packer owns one fixed exclusion list. A matching key at the
// current position is already known to have passed that filter.
export function fieldPacker(exclude) {
  const skip = exclude && new Set(exclude);
  const packed = new WeakMap(), write = rowWriter(skip);
  let latest = { names: NO_FIELDS.keys, wire: NO_FIELDS.keys };
  return function pack(source) {
    if (writingRows()) return write(source);
    if (!source) return NO_FIELDS;
    const all = Object.keys(source), values = [];
    const previous = packed.get(source);
    let shape = previous || latest, own = null;
    const names = shape.names;
    for (let i = 0; i < all.length; i++) {
      const key = all[i], v = source[key], type = typeof v;
      const vector = type === 'object' && v !== null && v.isVector3;
      if (!vector && type !== 'number' && type !== 'boolean' && type !== 'string' && v !== null) continue;
      if (own || names[values.length] !== key) {
        if (skip?.has(key)) continue;
        if (!own) own = names.slice(0, values.length);
        own.push(key);
      }
      values.push(vector ? v.toArray() : v);
    }
    if (!own && names.length !== values.length) own = names.slice(0, values.length);
    if (own) shape = internKeys(own);
    if (previous !== shape) packed.set(source, shape);
    latest = shape;
    return { keys: shape.wire, values };
  };
}
export const packFields = fieldPacker();

// Pending touches belong to the next local input sample. Special presentation
// belongs to its explicit typed snapshot even when the source has a null token.
export const packActor = fieldPacker(['_catalogueCheerPending', '_signalUpPending', '_workerNice', 'specialActive']);

/** restore() for a packed row: same keys, same order, same vector reuse. */
export function restorePacked(target, row, THREE, viewOwnedKey) {
  if (typeof row === 'number') return readRow(target, row, THREE, viewOwnedKey);
  const { keys, values } = row;
  const names = packedKeys(keys);
  for (let i = 0; i < names.length; i++) {
    const key = names[i];
    if (key === viewOwnedKey) continue;
    const v = values[i];
    if (Array.isArray(v)) {
      if (!target[key]?.isVector3) target[key] = new THREE.Vector3();
      target[key].fromArray(v);
    } else target[key] = v;
  }
}

// Carry only the view boundary, not the WallDrop state/paint scratch.
export function wallDropView(shot) {
  const d = (shot.type === 'shot' || shot.type === 'drop') && !shot.s3SpecialWeapon && shot.fidelityWallDrop;
  if (!d) return null;
  const row = { frame: d.frame, x: d.contactX, y: d.contactY, z: d.contactZ };
  if (shot.age + d.frame / 60 < 4 / 60 && Number.isFinite(d.muzzleX + d.muzzleY + d.muzzleZ)) {
    row.muzzleX = d.muzzleX; row.muzzleY = d.muzzleY; row.muzzleZ = d.muzzleZ;
  }
  return row;
}

export function restore(target, data, THREE) {
  for (const k in data) {
    if (!Object.hasOwn(data, k)) continue;
    const v = data[k];
    if (v?.xyz) {
      if (!target[k]?.isVector3) target[k] = new THREE.Vector3();
      target[k].fromArray(v.xyz);
    } else target[k] = v;
  }
}

// A delegated actor has no gameplay in the presentation realm. Copy only
// what the held-device and pose readers need, not a state machine or models.
const specialWireKeys = ['id', 'phase', 'pose', 't', 'age', 'activation'];
const specialWireEpochs = new WeakMap();
let nextSpecialWireEpoch = 0;
const specialViewEpochs = new WeakMap();

export function workerSpecialSnapshot(token, phase = token?.phase, authority = null) {
  if (typeof token?.id !== 'string' || !token.id.length || token.id.length > 64) return undefined;
  let epoch = specialWireEpochs.get(token);
  if (epoch === undefined) specialWireEpochs.set(token, (epoch = ++nextSpecialWireEpoch));
  const row = { epoch };
  for (const key of specialWireKeys) {
    const v = key === 'phase' ? phase : token[key];
    if (typeof v === 'string' ? v.length <= 64 : Number.isFinite(v)) row[key] = v;
  }
  if (token.id === 'zipcaster' && (phase === 'hookFlight' || phase === 'zip')) {
    const p=authority?.zipTarget, duration=authority?.hookFlightDuration, time=authority?.hookFlightT;
    if (Number.isFinite(p?.x) && Number.isFinite(p.y) && Number.isFinite(p.z))
      row.zip=[p.x,p.y,p.z,phase==='zip'?1:Math.min(1,Math.max(0,Number.isFinite(time)&&Number.isFinite(duration)&&duration>0?time/duration:0))];
  }
  return row;
}

export function applyWorkerSpecial(actor, row) {
  if (!row) {
    actor.specialActive = null;
    return;
  }
  let token = actor.specialActive;
  // Several native animations compare token identity, not the id string.
  if (specialViewEpochs.get(token) !== row.epoch) {
    token = actor.specialActive = {};
    specialViewEpochs.set(token, row.epoch);
  }
  for (const key of specialWireKeys) token[key] = row[key];
  const z=row.zip;
  if (row.id==='zipcaster' && (row.phase==='hookFlight'||row.phase==='zip') && Array.isArray(z) && z.length===4 && z.every(Number.isFinite)) {
    const view=token.workerZip??={zipTarget:{},hookFlightDuration:1};
    view.phase=row.phase;view.zipTarget.x=z[0];view.zipTarget.y=z[1];view.zipTarget.z=z[2];
    view.hookFlightT=Math.min(1,Math.max(0,z[3]));
  } else if (token.workerZip) delete token.workerZip;
}

export function workerSpecialPoseChanged(a, b) {
  return a?.epoch !== b?.epoch || a?.phase !== b?.phase || a?.pose !== b?.pose ||
    !!a?.zip !== !!b?.zip || !!b?.zip && b.zip.some((value,i)=>value!==a?.zip?.[i]);
}

export function sampleInput(input, consumeGyro) {
  const { mobile: m, pad: p } = input;
  const touch = m?.active && m.root;
  // The comparison path must leave the original controller's gyro intact.
  const gyro =
    touch && m.gyro?.enabled
      ? consumeGyro
        ? m.gyro.consume({ yaw: 0, pitch: 0 })
        : { yaw: m.gyro.dYaw, pitch: m.gyro.dPitch }
      : null;
  return {
    keys: input.keys,
    pressed: input.pressed,
    mouse: fields(input.mouse),
    _dev: input.lastDevice,
    _navigationDevice: input.navigationDevice,
    enabled: input.enabled,
    locked: input.locked,
    padPressed: input.padPressed,
    padMenuBlocked: input.padMenuBlocked,
    _padTakeoverBlocked: input._padTakeoverBlocked,
    _padTakeoverAxes: input._padTakeoverAxes,
    // Already sampled on the host; the Worker must not poll the device again.
    _platformPadAxes: input._platformPadAxes,
    _platformPadHeldTriggers: input._platformPadHeldTriggers,
    _holdCancelled: input._holdCancelled,
    _padEpoch: input._padEpoch,
    _s3PadCanceled: input._s3PadCanceled,
    pad: p && {
      index: p.index,
      id: p.id,
      connected: p.connected,
      mapping: p.mapping,
      axes: Array.from(p.axes),
      buttons: Array.from(p.buttons, (b) => ({ value: b.value, pressed: b.pressed })),
    },
    mobile: touch
      ? {
          active: true,
          root: true,
          moveX: m.moveX,
          moveY: m.moveY,
          lookDX: m.lookDX,
          lookDY: m.lookDY,
          _gyroOwnerResetSerial: m._gyroOwnerResetSerial,
          _gyroOwnerAtReset: m._gyroOwnerAtReset,
          mapOpen: m.mapOpen,
          jumpTarget: m.jumpTarget,
          pressed: m.pressed,
          _cancelled: m._cancelled,
          _subTouchEnd: m._subTouchEnd,
          gyro,
          held: ['fire', 'jump', 'squid', 'sub', 'special', 'brushFire'].filter((k) => m.down(k)),
        }
      : null,
  };
}

// HID lives on the page. A rate can be sampled over multiple fixed steps,
// but an integrated report belongs to exactly one controller update.
export function capturePadMotion(input, sample, controller, mapK, run) {
  const reader = input.s3ControllerMotionReader;
  if (!reader || !sample) return run?.();
  const values = (sample.motion = []);
  if (run) {
    // Verification records the actual reader calls without consuming an
    // extra report, even when a single frame advances several ticks.
    input.s3ControllerMotionReader = Object.assign((...args) => {
      const value = reader(...args);
      values.push(value && fields(value));
      return value;
    }, reader);
    try {
      return run();
    } finally {
      input.s3ControllerMotionReader = reader;
    }
  }
  if (
    !sample.pad?.connected ||
    sample._dev !== 'pad' ||
    !controller?.enabled ||
    controller.menuBlocked ||
    controller.orientationBlocked ||
    controller.mapHeld ||
    mapK > 0.05
  ) {
    try {
      if (reader.suspend) reader.suspend();
      else reader.discard?.();
    } catch {}
    return;
  }
  try {
    reader.resume?.();
    const value = reader(input.pad, 1 / 60);
    if (value) values.push(fields(value));
    // The controller resets the packet copy during this tick. Discard
    // the live sensor rate too, so it cannot reappear in the next packet.
    if (
      sample.pressed?.has('KeyV') ||
      sample.mobile?.pressed?.has('cameraReset') ||
      (sample.pad.mapping === 'standard' && sample.padPressed?.has(2))
    ) {
      if (reader.recenter) reader.recenter();
      else reader.reset?.();
    }
  } catch {
    /* A disconnected sensor supplies no sample. */
  }
}

export function installInput(input, sample) {
  Object.assign(input, sample);
  const motion = sample.motion;
  input.s3ControllerMotionReader = null;
  if (motion) {
    const discard = () => {
      motion.length = 0;
    };
    input.s3ControllerMotionReader = Object.assign(
      () => {
        const v = motion[0];
        if (motion.length > 1 || v?.sampleSeconds !== undefined) motion.shift();
        return v;
      },
      { suspend: discard, discard, recenter: discard }
    );
  }
  const m = input.mobile;
  if (!m) return;
  let gyro = m.gyro;
  m.gyro = {
    enabled: !!gyro,
    discard() {
      gyro = null;
    },
    resync() {},
    consume(out) {
      out.yaw = gyro?.yaw || 0;
      out.pitch = gyro?.pitch || 0;
      gyro = null;
      return out;
    },
  };
  m.consumeJumpTarget = () => {
    const target = m.jumpTarget;
    m.jumpTarget = -1;
    if (target >= 0) m.setMap(false);
    return target;
  };
  m.down = (k) => m.held.includes(k);
  m.wasCancelled = (k) => !!m._cancelled?.has(k);
  m.wasPressed = (k) => m.pressed.has(k);
  m.setMap = (open) => {
    m.mapOpen = open;
    m.onMapChange?.(open);
  };
  m.endFrame = () => {
    m.pressed.clear();
    m._cancelled?.clear();
    m._subTouchEnd = 0;
    m.lookDX = m.lookDY = 0;
  };
}

export function cameraSample(G) {
  const c = G.camera,
    r = G.rig,
    f = r._s3AimFrame,
    g = r.gameCam;
  const optical = {
    pos: g.position.toArray(),
    q: g.quaternion.toArray(),
    fov: g.fov,
    aspect: g.aspect,
    near: g.near,
    far: g.far,
    projection: g.projectionMatrix.toArray(),
  };
  return {
    width: globalThis.innerWidth,
    height: globalThis.innerHeight,
    pos: c.position.toArray(),
    q: c.quaternion.toArray(),
    fov: c.fov,
    aspect: c.aspect,
    near: c.near,
    far: c.far,
    projection: c.projectionMatrix.toArray(),
    optical,
    referenceFov: c.userData.s3ReferenceVerticalFov,
    mode: r.mode,
    mapK: r.mapK,
    yaw: r.yaw,
    pitch: r.pitch,
    pivot: r.pivot.toArray(),
    frame: f?.target === G.local && {
      pivot: f.pivot.toArray(),
      actor: f.actorPos.toArray(),
      q: f.inverseBase.toArray(),
    },
  };
}

// The touched cells of one reply, in the order of their first touch. The part of
// a Set that the paint code and dirtyCells() use, without a new table per reply.
export class CellSet {
  size = 0;
  list = new Uint32Array(1024);
  constructor(cells) {
    // One bit per cell: a stage has millions of them.
    this.seen = new Uint32Array((cells + 31) >>> 5);
  }
  add(index) {
    const word = index >>> 5, bit = 1 << (index & 31);
    if (this.seen[word] & bit) return;
    this.seen[word] |= bit;
    if (this.size === this.list.length) {
      const list = new Uint32Array(this.size * 2);
      list.set(this.list);
      this.list = list;
    }
    this.list[this.size++] = index;
  }
  clear() {
    for (let i = 0; i < this.size; i++) this.seen[this.list[i] >>> 5] = 0;
    this.size = 0;
  }
  [Symbol.iterator]() {
    return this.list.subarray(0, this.size).values();
  }
}

// Check the actual owner of each touched cell, even if the two teams'
// totals happen to balance. The grid starts clear on both sides.
export function dirtyCells(paint, indices = paint._workerDirty) {
  const cells = new Uint32Array(paint._workerDirty.size * 2);
  let j = 0;
  for (const index of indices) {
    cells[j++] = index;
    cells[j++] = paint.grid[index];
  }
  return cells;
}

export function proof(G) {
  return [
    G.time,
    G.match.state,
    G.match.time,
    G.match.stateT,
    ...G.paint.counts,
    G.actors.map((a) => [
      ...a.pos.toArray(),
      ...a.vel.toArray(),
      a.yaw,
      a.aimPitch,
      a.hp,
      a.ink,
      a.alive,
      a.form,
      a.grounded,
      a.stats.turf,
      a.bot?.mode,
      ...a.intent.move.toArray(),
      a.intent.fire,
      a.intent.squid,
      a.special,
      verifyFields(a.specialActive, ['id', 'phase', 'pose', 't', 'age', 'armor', 'armorHP']),
      verifyFields(a.superJumpState, ['phase', 't', 'from', 'to', 'marker']),
      verifyFields(a.stats, ['splats', 'assists', 'deaths', 'specials', 'attacks', 'landed', 'hits', 'damage', 'subs']),
      verifyFields(a.weaponRunner, ['cooldown', 'charge', 'charging', 't', 'heat']),
      verifyFields(a, ['aimDir', 'aimPoint']),
      verifyFields(a.intent, ['jumpPressed', 'special', 'specialPressed', 'sub', 'subTouchEnd', 'throw']),
    ]),
    G.projectiles.list.map((p) => [
      p.wid,
      p.team,
      p.damage,
      p.pos?.toArray(),
      p.vel?.toArray(),
      G.actors.indexOf(p.owner),
    ]),
    G.match.result && [G.match.result.winner, ...G.match.result.coverage],
    // A Set preserves insertion order, but ownership is keyed by cell.
    dirtyCells(
      G.paint,
      [...G.paint._workerDirty].sort((a, b) => a - b)
    ),
    G.match.events.map((e) => [e.t, G.actors.indexOf(e.victim), G.actors.indexOf(e.attacker), e.cause]),
    (G.projectiles.bombs || []).map((bomb) => [
      G.actors.indexOf(bomb.owner),
      verifyFields(bomb, ['kind', 'team', 'age', 'fuse', 'life', 'damage', 'pos', 'vel']),
    ]),
  ];
}

function verifyFields(value, keys) {
  return value == null ? null : keys.map((key) => {
    const v = value[key];
    return v?.isVector3 ? v.toArray() : v !== null && typeof v === 'object' ? undefined : v;
  });
}

// Diagnostic only. Observe each completed physical tick once without running
// simulation twice. Each proof owns only the cells touched since the last one.
// A no-tick controller sample still has an endpoint, but is not a fixed tick.
export function captureVerifyTicks(clock, G, run, { sample = false, invoke } = {}) {
  const advance = clock.advance;
  const previous = Object.getOwnPropertyDescriptor(clock, 'advance');
  const proofs = [];
  function capture() {
    proofs.push(proof(G));
    G.paint._workerDirty.clear();
  }
  clock.advance = function (elapsed, tick, ...rest) {
    return advance.call(this, elapsed, (step) => {
      if (invoke) invoke(tick, step);
      else tick(step);
      capture();
    }, ...rest);
  };
  try {
    run();
    if (sample && !proofs.length) capture();
    return proofs;
  } finally {
    if (previous) Object.defineProperty(clock, 'advance', previous);
    else delete clock.advance;
  }
}

export function compareVerifyTicks(expected, actual, firstTick, count, stats) {
  if (!Number.isSafeInteger(count) || count < 0 ||
      !Array.isArray(expected) || expected.length !== Math.max(1, count) ||
      !Array.isArray(actual) || actual.length !== expected.length ||
      actual.some(row => !Array.isArray(row) || row.length !== expected[0].length)) {
    throw Error('Worker verify proof count or shape mismatch');
  }
  for (let i = 0; i < expected.length; i++) {
    const mismatch = compareProof(expected[i], actual[i], stats);
    if (count) stats.compared++;
    else stats.comparedSamples++;
    if (mismatch) {
      stats.difference ??= { tick: firstTick + (count ? i + 1 : 0), sampleOnly: count === 0, ...mismatch };
      stats.mismatches++;
    } else if (count) stats.verified++;
    else stats.verifiedSamples++;
  }
}

// Return the first differing path. JSON would drop undefined, collapse NaN
// into null and compare positive and negative zero as equal.
export function difference(expected, actual, path = 'tick') {
  if (Object.is(expected, actual)) return null;
  if (expected instanceof Uint32Array && actual instanceof Uint32Array) {
    if (expected.length !== actual.length)
      return { path: path + '.length', expected: expected.length, actual: actual.length };
    for (let i = 0; i < expected.length; i++)
      if (expected[i] !== actual[i])
        return { path: path + '[' + i + ']', expected: expected[i], actual: actual[i] };
    return null;
  }
  if (!Array.isArray(expected) || !Array.isArray(actual)) return { path, expected, actual };
  if (expected.length !== actual.length)
    return { path: path + '.length', expected: expected.length, actual: actual.length };
  for (let i = 0; i < expected.length; i++) {
    const found = difference(expected[i], actual[i], path + '[' + i + ']');
    if (found) return found;
  }
  return null;
}

// QA tolerance is limited to finite projectile coordinates and velocities.
// Never round simulation inputs or let an earlier tiny error hide a later hit.
const MAX_POSITION_M = 1e-4,
  MAX_VELOCITY_MPS = 1e-4;
export function compareProof(expected, actual, stats) {
  const labels = [
    'time',
    'state',
    'remaining',
    'stateT',
    'team0',
    'team1',
    'actors',
    'shots',
    'result',
    'cells',
    'splats',
    'bombs',
  ];
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === 'shots') continue;
    const mismatch = difference(expected[i], actual[i], labels[i]);
    if (mismatch) return mismatch;
  }
  const a = expected[7],
    b = actual[7];
  if (a.length !== b.length) return { path: 'shots.length', expected: a.length, actual: b.length };
  let minor = false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].length !== b[i].length)
      return { path: 'shots[' + i + '].length', expected: a[i].length, actual: b[i].length };
    for (let j = 0; j < a[i].length; j++) {
      const x = a[i][j],
        y = b[i][j],
        path = 'shots[' + i + '][' + j + ']';
      if (Object.is(x, y)) continue;
      if ((j !== 3 && j !== 4) || x?.length !== 3 || y?.length !== 3) return { path, expected: x, actual: y };
      if (!x.every(Number.isFinite) || !y.every(Number.isFinite)) return { path, expected: x, actual: y };
      const distance = Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
      const metric = j === 3 ? 'maxPositionM' : 'maxVelocityMps';
      stats[metric] = Math.max(stats[metric] || 0, distance);
      if (!(distance <= (j === 3 ? MAX_POSITION_M : MAX_VELOCITY_MPS)))
        return { path, expected: x, actual: y, distance };
      minor ||= distance > 0;
    }
  }
  if (minor) stats.withinTolerance++;
  return null;
}

// Borrow only during synchronous setup/ticks. No await with a substituted RNG.
export function withRandom(random, fn) {
  const saved = Math.random;
  Math.random = random;
  try {
    return fn();
  } finally {
    Math.random = saved;
  }
}

export function replay(values, fn) {
  let n = 0;
  const result = withRandom(() => {
    if (n === values.length) throw new Error('Unexpected random draw ' + n);
    return values[n++];
  }, fn);
  if (n !== values.length) throw new Error('Random draws ' + n + ' / ' + values.length);
  return result;
}

// Bound concurrent snapshots. If presentation stalls, keep the original
// input samples and fixed-step boundaries, including sample-only commands.
// A batch shares a return envelope, not a combined integration interval.
export function createMailbox(send) {
  let completed = 0,
    disposed = false;
  const inFlight = [];
  const queue = [];
  function pump() {
    while (!disposed && inFlight.length < 2 && queue.length) {
      let end = 1,
        ticks = queue[0].count;
      while (end < queue.length && end < 15 && ticks + queue[end].count <= 15) ticks += queue[end++].count;
      const frames = queue.splice(0, end);
      inFlight.push(frames.at(-1).id);
      send({ type: 'steps', frames });
    }
  }
  return {
    put(packet, cloneWaiting) {
      if (disposed) return;
      // postMessage clones immediately, the waiting queue must do the same.
      queue.push(inFlight.length < 2 ? packet : cloneWaiting ? cloneWaiting(packet) : structuredClone(packet));
      pump();
    },
    complete(first, last) {
      if (disposed) return false;
      if (!inFlight.length || first !== completed + 1 || last < first || last !== inFlight[0])
        throw Error('Out-of-order match snapshot');
      completed = last;
      inFlight.shift();
      pump();
      return true;
    },
    close() {
      disposed = true;
      inFlight.length = queue.length = 0;
    },
    get queued() {
      return queue.length;
    },
  };
}

// The projectile pool can return the same object to a different weapon
// before the next snapshot. A trail belongs to one flight only.
export function trackShots(system) {
  const ids = new WeakMap(),
    recycle = system._recycle;
  let serial = 0;
  system._recycle = function (p) {
    ids.delete(p);
    return recycle.call(this, p);
  };
  return (p) => {
    if (!ids.has(p)) ids.set(p, ++serial);
    return ids.get(p);
  };
}

// A swimming actor touches its film every step. The page needs only the actor
// and the surface under it, and only the last touch of a reply is drawn.
export function recordWake(events, touched, actors, actor) {
  const index = actors.indexOf(actor);
  if (index < 0) return;
  let row = touched.get(index);
  if (!row) {
    touched.set(index, (row = { index }));
    events.push(['wake', row]);
  }
  row.face = actor.ground?.face;
  row.wall = actor.climbing && actor.wallHit?.hit ? actor.wallHit.point.toArray() : null;
}

// The film follows the page's own actor, never a copy of the Worker's.
export function presentWake(fx, actor, { face, wall }) {
  if (actor.ground) actor.ground.face = face;
  if (actor.wallHit) {
    actor.wallHit.hit = !!wall;
    if (wall) actor.wallHit.point.fromArray(wall);
  }
  fx?.wake?.(actor.pos, actor.vel, actor.color, 0, actor.groundN, actor);
}

// The atlas border _pushQuad clips each chart's quads to, by face id. A chart
// without one is NaN: every comparison fails and nothing is dropped.
export function paintBorders(paint) {
  return Float64Array.from(paint.level.faces, ({ atlas: a }) => (a ? (a.pad - 0.5) / a.ppm : NaN));
}

// True for a quad the page's _pushQuad drops without drawing or counting it.
export function missesChart(face, border, u0, u1, v0, v1) {
  return (
    Math.min(face.su + border, u1) <= Math.max(-border, u0) || Math.min(face.sv + border, v1) <= Math.max(-border, v0)
  );
}

// One packet can hold several fixed ticks. Each _drawQuads binds the atlas and
// restores the caller's target; on a tile GPU every bind loads and stores the
// whole atlas. Holding the atlas bound keeps the same draws in one pass.
export function replayPaint(paint, q) {
  const r = paint.renderer;
  if (!q.length || !paint.rt || typeof r?.setRenderTarget !== 'function' || globalThis.document?.hidden)
    return replayRecords(paint, q);
  const target = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel();
  r.setRenderTarget(paint.rt);
  try {
    // A foreground Worker reply can arrive before the first rAF. Older hidden
    // quads must enter the atlas first, including any capacity-triggered draws.
    if (paint._hiddenQuads?.length) paint._resumePaintPresentation();
    replayRecords(paint, q, paint._iwReplayQuadLimit?.() || 0);
  } finally {
    r.setRenderTarget(target, face, mip);
  }
}

// The wire order is the existing 17 double-precision _pushQuad arguments.
function replayRecords(paint, q, limit = 0) {
  let pendingDry = 0;
  for (let i = 0; i < q.length;) {
    const id = q[i++];
    if (id === -1) {
      const dry = q[i++] || pendingDry;
      // Drying runs BEFORE its own quads. Append the next tick only
      // when it has no drying of its own and cannot overflow the batch.
      // Keep the packet intact for ink history and context restoration.
      if (limit && paint.quads && i < q.length) {
        let end = i;
        while (end < q.length && q[end] !== -1) end += 18;
        if (q[end + 1] === 0 && paint.quads + (end - i) / 18 <= limit) {
          pendingDry = dry;
          continue;
        }
      }
      pendingDry = 0;
      paint.dryMesh.visible = dry > 0;
      paint._dryU.uDry.value = dry;
      try {
        paint._drawQuads();
      } finally {
        paint.dryMesh.visible = false;
      }
      continue;
    }
    paint._pushQuad(
      paint.level.faces[id], q[i], q[i + 1], q[i + 2], q[i + 3], q[i + 4], q[i + 5],
      q[i + 6], q[i + 7], q[i + 8], q[i + 9], q[i + 10], q[i + 11], q[i + 12],
      q[i + 13], q[i + 14], q[i + 15], q[i + 16]
    );
    i += 17;
  }
}

// Map pins, Escape and Pause call the controller outside the input poll.
// Keep local UI feedback immediate, but only the simulation can start a jump.
export function forwardMap(m, verify = false, checking = () => false) {
  const c = m.controller;
  if (!c) return;
  const { setTurfMap, requestMapJump, requestMapBubblerJump, cancelForMenuTakeover } = c;
  const queue = [];
  let menuTakeover = false;
  // Pause and resume can both occur before a tick. Retain the cancellation
  // edge until an admitted packet, independently of the paused level.
  const captureMenuTakeover = typeof cancelForMenuTakeover === 'function' && function (...args) {
    if (!checking()) menuTakeover = true;
    return cancelForMenuTakeover.apply(this, args);
  };
  if (captureMenuTakeover) c.cancelForMenuTakeover = captureMenuTakeover;
  c.setTurfMap = function (open, owner = this.input.navigationDevice) {
    const previous = this.mapHeld;
    const accepted = setTurfMap.call(this, open, owner);
    if (!checking() && previous !== this.mapHeld) queue.push({ open: !!this.mapHeld, owner });
    return accepted;
  };
  function wrap(request) {
    return function (target) {
      if (checking()) return request.call(this, target);
      const start = queue.length;
      const ok = record.call(this, target);
      if (!verify) return ok;
      const accepted = request.call(this, target);
      if (ok && !accepted) queue.splice(start, 1);
      return accepted;
    };
  }
  c.requestMapJump = wrap(requestMapJump);
  c.requestMapBubblerJump = wrap(requestMapBubblerJump);
  function record(target) {
    if (!this.canRequestMapJump() || !this.validMapJumpTarget(target)) return false;
    if (target.kind === 'bubbler') {
      const { id, serial, team } = target;
      queue.push({ bubbler: { kind: 'bubbler', id, serial, team } });
    } else if (target.isVector3) queue.push({ point: target.toArray() });
    else {
      const life = this.mapJumpTargetLife(target);
      if (life === null) return false;
      queue.push({ actor: m.actors.indexOf(target), life });
    }
    return true;
  }
  return {
    queue,
    hasMenuTakeover() { return menuTakeover; },
    takeMenuTakeover() {
      const pending = menuTakeover;
      menuTakeover = false;
      return pending;
    },
    close() {
      if (captureMenuTakeover && c.cancelForMenuTakeover === captureMenuTakeover) c.cancelForMenuTakeover = cancelForMenuTakeover;
      Object.assign(c, { setTurfMap, requestMapJump, requestMapBubblerJump });
    },
  };
}

export function applyMap(m, commands) {
  const c = m.controller;
  for (const cmd of commands) {
    if (cmd.open !== undefined) c.setTurfMap(cmd.open, cmd.owner);
    else if (cmd.bubbler) c.requestMapBubblerJump(cmd.bubbler);
    else if (cmd.point) c.requestMapJump(m.local.pos.clone().fromArray(cmd.point));
    else {
      const target = m.actors[cmd.actor];
      if (target && c.mapJumpTargetLife(target) === cmd.life) c.requestMapJump(target);
    }
  }
}

// The HUD queries the same API as the controller. The simulation still
// validates each chosen id and generation against the live objects.
export function mirrorTargets(G, m) {
  const original = Object.getOwnPropertyDescriptor(G, 'bigBubblerJumpTargets');
  Object.defineProperty(G, 'bigBubblerJumpTargets', {
    configurable: true,
    value: (team) => (team === m.local.team ? m._workerTargets || [] : []),
  });
  return () => {
    if (original) Object.defineProperty(G, 'bigBubblerJumpTargets', original);
    else delete G.bigBubblerJumpTargets;
    delete m._workerTargets;
  };
}

export function signalInput(a, consume) {
  if (!a._signalUpPending && !a._catalogueCheerPending && !a._workerNice) return;
  const signals = { up: !!a._signalUpPending, cheer: !!a._catalogueCheerPending, nice: !!a._workerNice };
  if (consume) a._signalUpPending = a._catalogueCheerPending = a._workerNice = false;
  return signals;
}

// The paint faces of the match Worker's start packet: a clone of 30,000 rows of
// small arrays costs 24 MB on the page alone, the columns 6 MB that can be
// transferred. The columns are those of a prebuilt stage (prebuilt-format.mjs).
const FACE_F64 = 23, FACE_I32 = 4;

/** null when a row does not survive the columns exactly; the caller sends the rows. */
export function packFaces(faces) {
  const n = faces.length, f64 = new Float64Array(n * FACE_F64), i32 = new Int32Array(n * FACE_I32), offsets = new Uint32Array(n + 1);
  let size = 0;
  for (let i = 0; i < n; i++) {
    if (!(faces[i].triangles instanceof Uint32Array)) return null;
    offsets[i + 1] = size += faces[i].triangles.length;
  }
  const ids = new Uint32Array(size);
  for (let i = 0; i < n; i++) {
    const f = faces[i], a = i * FACE_F64, b = i * FACE_I32, [lo, hi] = f.bounds;
    f.origin.toArray(f64, a); f.u.toArray(f64, a + 3); f.v.toArray(f64, a + 6); f.n.toArray(f64, a + 9);
    f64[a + 12] = f.su; f64[a + 13] = f.sv; f64[a + 14] = f.cu; f64[a + 15] = f.cv; f64[a + 22] = f.area;
    for (let k = 0; k < 3; k++) { f64[a + 16 + k] = lo[k]; f64[a + 19 + k] = hi[k]; }
    i32[b] = f.nu; i32[b + 1] = f.nv; i32[b + 2] = f.grid; i32[b + 3] = f.object;
    if (lo.length !== 3 || hi.length !== 3 || typeof f.su !== 'number' || typeof f.sv !== 'number' || typeof f.cu !== 'number' ||
        typeof f.cv !== 'number' || typeof f.area !== 'number' || !Object.is(i32[b], f.nu) || !Object.is(i32[b + 1], f.nv) ||
        !Object.is(i32[b + 2], f.grid) || !Object.is(i32[b + 3], f.object)) return null;
    ids.set(f.triangles, offsets[i]);
  }
  return [f64, i32, offsets, ids];
}

export function unpackFaces(f64, i32, offsets, ids) {
  return Array.from({ length: offsets.length - 1 }, (_, i) => {
    const a = i * FACE_F64, b = i * FACE_I32, three = (at) => [f64[a + at], f64[a + at + 1], f64[a + at + 2]];
    return { origin: three(0), u: three(3), v: three(6), n: three(9),
      su: f64[a + 12], sv: f64[a + 13], nu: i32[b], nv: i32[b + 1], cu: f64[a + 14], cv: f64[a + 15], grid: i32[b + 2], object: i32[b + 3],
      triangles: ids.subarray(offsets[i], offsets[i + 1]), bounds: [three(16), three(19)], area: f64[a + 22] };
  });
}
