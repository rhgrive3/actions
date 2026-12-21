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

export function restore(target, data, THREE) {
  for (const [k, v] of Object.entries(data)) {
    if (v?.xyz) {
      if (!target[k]?.isVector3) target[k] = new THREE.Vector3();
      target[k].fromArray(v.xyz);
    } else target[k] = v;
  }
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
    enabled: input.enabled,
    locked: input.locked,
    padPressed: input.padPressed,
    padMenuBlocked: input.padMenuBlocked,
    _padTakeoverBlocked: input._padTakeoverBlocked,
    _padTakeoverAxes: input._padTakeoverAxes,
    _holdCancelled: input._holdCancelled,
    _padEpoch: input._padEpoch,
    _s3PadCanceled: input._s3PadCanceled,
    pad: p && {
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
          gyro,
          held: ['fire', 'jump', 'squid', 'sub', 'special', 'brushFire'].filter((k) => m.down(k)),
        }
      : null,
  };
}

export function installInput(input, sample) {
  Object.assign(input, sample);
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
    return target;
  };
  m.down = (k) => m.held.includes(k);
  m.wasPressed = (k) => m.pressed.has(k);
  m.setMap = (open) => {
    m.mapOpen = open;
  };
  m.endFrame = () => {
    m.pressed.clear();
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
  ];
}

// Return the first differing path. JSON would drop undefined, collapse NaN
// into null and compare positive and negative zero as equal.
export function difference(expected, actual, path = 'tick') {
  if (Object.is(expected, actual)) return null;
  if (!Array.isArray(expected) || !Array.isArray(actual)) return { path, expected, actual };
  if (expected.length !== actual.length)
    return { path: path + '.length', expected: expected.length, actual: actual.length };
  for (let i = 0; i < expected.length; i++) {
    const found = difference(expected[i], actual[i], path + '[' + i + ']');
    if (found) return found;
  }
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
  const queue = [],
    recycled = [];
  function pump() {
    while (!disposed && inFlight.length < 2 && queue.length) {
      let end = 1,
        ticks = queue[0].count;
      while (end < queue.length && end < 15 && ticks + queue[end].count <= 15) ticks += queue[end++].count;
      const frames = queue.splice(0, end);
      const buffers = recycled.pop() || [];
      inFlight.push(frames.at(-1).id);
      send({ type: 'steps', frames, buffers }, buffers);
    }
  }
  return {
    put(packet) {
      if (disposed) return;
      // postMessage clones immediately, the waiting queue must do the same.
      queue.push(inFlight.length < 2 ? packet : structuredClone(packet));
      pump();
    },
    complete(first, last, buffers) {
      if (disposed) return false;
      if (!inFlight.length || first !== completed + 1 || last < first || last !== inFlight[0])
        throw Error('Out-of-order match snapshot');
      completed = last;
      inFlight.shift();
      if (buffers.length) recycled.push(buffers);
      pump();
      return true;
    },
    close() {
      disposed = true;
      inFlight.length = queue.length = recycled.length = 0;
    },
    get queued() {
      return queue.length;
    },
  };
}
