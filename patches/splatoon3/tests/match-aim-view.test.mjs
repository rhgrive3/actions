import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { createAimView, lookDelta } from '../runtime/match-aim-view.mjs';

const TICK = 1 / 60;
const near = (x, y, eps, note = '') => assert.ok(Math.abs(x - y) <= eps, `${note} ${x} != ${y}`);
const stickOf = axes => (ix, iy, out, dz, outer) => {
  const x = axes[ix], y = axes[iy], m = Math.hypot(x, y);
  out.x = out.y = out.mag = 0;
  if (m <= dz) return out;
  const k = Math.min(1, (m - dz) / (outer - dz));
  out.x = (x / m) * k; out.y = (y / m) * k; out.mag = k;
  return out;
};

async function controller() {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true });
  const a = f.make('charger');
  const cam = new f.THREE.PerspectiveCamera(55, 16 / 9, .15, 1000);
  const rig = f.G.rig = new f.CameraRig(cam);
  f.G.camera = cam;
  f.G.physics.cameraProbe = (_o, _d, want, _r, out) => Object.assign(out, { hard: want, soft: want, floor: false });
  rig.follow(a, true);
  const input = { lastDevice: 'kbm', mouse: { dx: 0, dy: 0 }, pressed: new Set(), padPressed: new Set(), _padEpoch: 0,
    down: () => false, wasPressed: () => false, padButton: () => false, padValue: () => 0, padAxis: () => 0,
    padStick: (_x, _y, out) => Object.assign(out, { x: 0, y: 0, mag: 0 }) };
  return { f, a, rig, input, make: () => new f.PlayerController(a, rig, input) };
}

test('look prediction equals the real controller for mouse, touch, gyro and pad', async () => {
  const { f, rig, input, make } = await controller();
  const settingsList = [
    { aimAssist: 0, sensitivity: 1, padSensitivity: 0, gyro: false },
    { aimAssist: 0, sensitivity: 1.7, padSensitivity: 4.5, gyro: false, invertY: true, invertX: true, padInvertX: true },
    { aimAssist: 0, sensitivity: .4, padSensitivity: -3, gyro: false, invertY: true },
  ];
  const cases = [
    { name: 'mouse', _dev: 'kbm', mouse: { dx: 31, dy: -12 } },
    { name: 'touch', _dev: 'touch', touch: { lookDX: .021, lookDY: -.013 } },
    { name: 'touch gyro', _dev: 'touch', touch: { lookDX: .004, lookDY: .002, gyro: { yaw: .011, pitch: -.007 } } },
    { name: 'pad', _dev: 'pad', axes: [0, 0, .64, -.41], ticks: 3 },
    { name: 'pad edge', _dev: 'pad', axes: [0, 0, -.97, .2], ticks: 5 },
  ];
  for (const settings of settingsList) for (const c of cases) {
    f.G.settings = settings;
    const player = make(), ticks = c.ticks || 1;
    input.lastDevice = c._dev;
    input.mouse = { dx: 0, dy: 0, ...c.mouse };
    input.pad = c.axes ? { connected: true, mapping: 'standard', axes: c.axes, buttons: [] } : null;
    input.padStick = c.axes ? stickOf(c.axes) : (_x, _y, out) => Object.assign(out, { x: 0, y: 0, mag: 0 });
    const g = c.touch?.gyro;
    input.mobile = c.touch ? { active: true, root: {}, moveX: 0, moveY: 0, ...c.touch, pressed: new Set(),
      down: () => false, wasPressed: () => false, consumeJumpTarget: () => -1,
      gyro: { enabled: !!g, discard() {}, resync() {}, consume: out => Object.assign(out, g) } } : null;
    rig.yaw = .3; rig.pitch = 0;
    player._lastOwnedInput = c._dev;
    const sample = { _dev: c._dev, mouse: { ...input.mouse }, pad: input.pad,
      mobile: c.touch && { lookDX: c.touch.lookDX, lookDY: c.touch.lookDY, gyro: g || null } };
    const out = lookDelta(input, sample, settings, 1, { x: 0, y: 0 }, Array(ticks).fill(TICK),
      { yaw: 0, pitch: 0, stick: { x: 0, y: 0, mag: 0 } });
    for (let i = 0; i < ticks; i++) {
      player.update(TICK);
      input.mouse.dx = input.mouse.dy = 0;
      if (input.mobile) input.mobile.lookDX = input.mobile.lookDY = 0;
    }
    near(rig.yaw - .3, out.yaw, 1e-12, `${c.name} yaw`);
    near(rig.pitch, out.pitch, 1e-12, `${c.name} pitch`);
    assert.ok(Math.abs(out.yaw) > 1e-4, c.name);
  }
});

// A page at `hz`, a Worker that needs `cost` ms per step and answers in order.
function play({ hz, cost, seconds = 3, speed = .6, jitter = 0, view = true, turn = () => 0, chargeStart = 30, each }) {
  const runner = { charging: false, charge: 0, chargeT: 0 };
  const local = { alive: true, weaponId: 'charger', netLife: 1, weaponRunner: runner };
  const m = { state: 'playing', paused: false, local, actors: [local], controller: { enabled: true } };
  const G = { rig: { yaw: 0, pitch: 0, mode: 'follow', mapK: 0 }, settings: {} };
  const input = { lastDevice: 'touch', mouse: { dx: 0, dy: 0 }, mobile: { active: true, root: {}, lookDX: 0, lookDY: 0 },
    padStick: (_x, _y, out) => Object.assign(out, { x: 0, y: 0, mag: 0 }) };
  const aim = view ? createAimView(G, m, input) : null, out = [], queue = [];
  const truth = { yaw: 0, tick: 0 };
  let ticks = 0, acc = 0, id = 0, free = 0;
  for (let frame = 0; frame < seconds * hz; frame++) {
    const t = frame * 1000 / hz;
    while (queue.length && queue[0].at <= t) {
      const p = queue.shift();
      truth.yaw += p.look + turn(p.tick) * p.count;
      truth.tick = p.tick;
      G.rig.yaw = truth.yaw; G.rig.pitch = 0;
      const c = Math.max(0, Math.min(1, (p.tick - chargeStart) / 60));
      Object.assign(runner, { charging: p.tick >= chargeStart, charge: c, chargeT: c });
      aim?.record(p.id, p.tick, { yaw: truth.yaw, pitch: 0 });
    }
    input.mobile.lookDX -= speed / hz;
    acc += 1 / hz;
    let count = 0;
    while (acc + 1e-10 >= TICK) { acc = Math.max(0, acc - TICK); ticks++; count++; }
    if (count) {
      const look = -input.mobile.lookDX;
      free = Math.max(free, t) + cost * count + (id % 3) * jitter;
      queue.push({ id: ++id, tick: ticks, count, look, at: free });
      aim?.sent({ id, count, baseTick: ticks - count, input: { _dev: 'touch', mouse: input.mouse, mobile: { held: ['fire'], lookDX: input.mobile.lookDX, lookDY: 0, gyro: null } } }, true, count);
      input.mobile.lookDX = 0;
    }
    aim?.draw(ticks + acc / TICK);
    out.push({ t, yaw: G.rig.yaw, asked: speed * (frame + 1) / hz, charge: runner.charge, real: Math.max(0, Math.min(1, (ticks + acc / TICK - chargeStart) / 60)) });
    each?.({ frame, G, m, runner, truth, aim });
  }
  return out;
}
const steps = (rows, key) => rows.slice(1).map((r, i) => r[key] - rows[i][key]);

test('a steady turn moves the view by the same angle on every displayed frame', () => {
  for (const hz of [30, 60, 120]) for (const cost of [3, 11, 16]) for (const jitter of [0, 5]) {
    const want = .6 / hz, note = `${hz} Hz, ${cost} ms, ${jitter} ms`;
    const rows = play({ hz, cost, jitter: cost < 16 ? jitter : 0 }).slice(20);
    for (const d of steps(rows, 'yaw')) near(d, want, 1e-9, note);
    // It also shows the input of this frame, not that of an older answer.
    for (const r of rows) near(r.yaw, r.asked, 1e-9, note);
  }
  // The case this fixes: the answers alone stand still and then jump.
  const old = steps(play({ hz: 60, cost: 11, jitter: 5, view: false }).slice(20), 'yaw');
  assert.ok(old.some(d => d === 0) && old.some(d => d > .019));
});

test('the charge grows on every frame, never past the match and never completes early', () => {
  for (const hz of [30, 60, 120]) for (const cost of [3, 11, 16, 17]) {
    const rows = play({ hz, cost }), note = `${hz} Hz, ${cost} ms`;
    const rising = rows.filter(r => r.real > .15 && r.real < .99);
    for (const d of steps(rising, 'charge')) near(d, 1 / hz, 1e-9, note);
    for (const r of rows) assert.ok(r.charge <= r.real + 1e-9, note);
    assert.equal(rows.at(-1).charge, 1);
  }
  play({ hz: 120, cost: 16, each({ runner, truth }) {
    if (truth.tick < 90) assert.ok(runner.charge < .999);
  } });
});

test('a turn made by the match is followed smoothly and fully', () => {
  // Aim assist adds to the view inside the Worker; the page cannot know it.
  const turn = tick => (tick > 60 && tick <= 120 ? .003 : 0);
  const rows = play({ hz: 60, cost: 16, speed: 0, turn });
  for (const d of steps(rows, 'yaw')) assert.ok(d >= -1e-12 && d < .0045, String(d));
  near(rows.at(-1).yaw, .18, 1e-6);
});

test('pitch limits, camera reset, cuts and other cameras keep the answer', () => {
  const setup = () => {
    const local = { alive: true, weaponRunner: null };
    const m = { state: 'playing', paused: false, local, actors: [local], controller: { enabled: true } };
    const G = { rig: { yaw: 0, pitch: 1.14, mode: 'follow', mapK: 0 }, settings: {} };
    const input = { lastDevice: 'touch', mouse: { dx: 0, dy: 0 }, mobile: null };
    const aim = createAimView(G, m, input);
    aim.record(0, 0, { yaw: 0, pitch: 1.14 });
    const send = (id, lookDY, extra) => aim.sent({ id, count: 1, input: { _dev: 'touch', mouse: input.mouse, mobile: { lookDX: 0, lookDY, gyro: null }, ...extra } }, true, 1);
    return { m, G, aim, send };
  };
  let s = setup();
  s.send(1, -.2); s.aim.draw(1);
  assert.equal(s.G.rig.pitch, 1.15);
  s.send(2, .1); s.aim.draw(2);
  near(s.G.rig.pitch, 1.05, 1e-12);
  s.aim.record(2, 2, { yaw: 0, pitch: 1.05 }); s.aim.draw(2);
  near(s.G.rig.pitch, 1.05, 1e-12);

  s = setup();
  s.send(1, 0, { pressed: new Set(['KeyV']) });
  s.aim.record(1, 1, { yaw: .2, pitch: 0 }); s.aim.draw(1);
  assert.equal(s.G.rig.yaw, .2); // no glide after a reset
  s.aim.record(1, 2, { yaw: 2, pitch: 0 }); s.aim.draw(2);
  assert.equal(s.G.rig.yaw, 2);

  for (const change of [s => { s.m.paused = true; }, s => { s.m.state = 'intro'; }, s => { s.G.rig.mapK = 1; },
    s => { s.G.rig.mode = 'orbit'; }, s => { s.m.local.alive = false; }, s => { s.m.controller.mapHeld = true; }]) {
    const c = setup();
    c.send(1, .1); c.aim.draw(1);
    near(c.G.rig.pitch, 1.04, 1e-12);
    change(c); c.aim.draw(1);
    assert.equal(c.G.rig.pitch, 1.14);
    c.G.rig.pitch = .5; // the other camera now owns the angles
    c.aim.draw(2);
    assert.equal(c.G.rig.pitch, .5);
  }
});

const charger = () => {
  const runner = { charging: true, charge: 0, chargeT: 0 };
  const local = { alive: true, weaponId: 'charger', netLife: 1, weaponRunner: runner };
  const m = { state: 'playing', paused: false, local, actors: [local], controller: { enabled: true } };
  const G = { rig: { yaw: 0, pitch: 0, mode: 'follow', mapK: 0 }, settings: {} };
  const aim = createAimView(G, m, { lastDevice: 'kbm', mouse: { dx: 0, dy: 0 } });
  const answer = (tick, values) => { Object.assign(runner, values); aim.record(tick, tick, { yaw: 0, pitch: 0 }); };
  // Draw every step up to `now`, as a page at 60 Hz does.
  let at = 0;
  const draw = now => { const seen = []; while (at < now) { aim.draw(++at); seen.push(runner.charge); } return seen; };
  return { runner, local, m, aim, answer, draw };
};

test('release, a new weapon and closing never keep a guessed charge', () => {
  const { runner, local, m, aim, answer, draw } = charger();
  aim.draw(0);
  answer(1, { charge: .1, chargeT: .1 }); draw(1);
  answer(2, { charge: .2, chargeT: .2 }); draw(3); near(runner.charge, .3, 1e-12);
  draw(9); near(runner.charge, .9, 1e-12);
  draw(50); near(runner.charge, .998, 1e-12); // only the match completes it
  aim.settle(); assert.equal(runner.charge, .2);

  const b = charger();
  b.aim.draw(0);
  // Letting go ends the shown charge at that step, before the answer.
  const send = (id, left) => b.aim.sent({ id, count: 1, baseTick: id - 1, input: { _dev: 'kbm', mouse: { dx: 0, dy: 0, left } } }, true, 1);
  b.answer(2, { charge: .2, chargeT: .2 }); b.draw(2); b.answer(3, { charge: .3, chargeT: .3 }); b.draw(3);
  send(4, true); send(5, true); send(6, false); send(7, true);
  b.draw(7); near(b.runner.charge, .5, 1e-12);
  b.answer(7, { charging: false, charge: 0, chargeT: 0 }); b.draw(8);
  assert.equal(b.runner.charge, 0);
  b.answer(9, { charging: true, charge: .1, chargeT: .1 }); b.draw(10);
  near(b.runner.charge, .2, 1e-12); // the speed of this weapon is known now
  b.local.weaponId = 's3-charger-long';
  b.answer(10, { charge: .3, chargeT: .3 }); b.draw(12);
  assert.equal(b.runner.charge, .3);
  b.m.paused = true; b.answer(12, { charge: .4, chargeT: .4 }); b.answer(13, { charge: .5, chargeT: .5 }); b.draw(16);
  assert.equal(b.runner.charge, .5);
});

test('a late start runs up and a slower charge waits', () => {
  const f = charger(), rate = 1 / 60;
  f.aim.draw(0);
  f.answer(1, { charge: rate, chargeT: rate }); f.answer(2, { charge: 2 * rate, chargeT: 2 * rate });
  f.answer(3, { charging: false, charge: 0, chargeT: 0 }); f.draw(20);
  f.answer(20, { charging: true, charge: 12 * rate, chargeT: 12 * rate }); // twelve steps in one answer
  let last = 0;
  for (const c of f.draw(28)) { assert.ok(c > last && c - last <= 3 * rate + 1e-9, `${last} ${c}`); last = c; }
  near(last, 20 * rate, 1e-9);
  // Low ink: the next answer is behind the shown value.
  f.answer(28, { charge: 17 * rate, chargeT: 17 * rate });
  for (const c of f.draw(36)) { assert.ok(c >= last - 1e-12); last = c; }
});

test('a charge that continues from a stream or a stored one never drops to empty', () => {
  const rate = 1 / 76;
  for (const before of [{ charging: false, streaming: true, charge: .62 }, { charging: false, charge: 0 }]) {
    const f = charger();
    f.aim.draw(0);
    f.answer(1, { charge: rate, chargeT: rate }); f.answer(2, { charge: 2 * rate, chargeT: 2 * rate }); f.draw(2);
    f.answer(3, { ...before, chargeT: 0 }); f.draw(5);
    f.answer(6, { charging: true, streaming: false, charge: .6, chargeT: .6 });
    let last = .6 - 3 * rate;
    for (const c of f.draw(12)) { assert.ok(c >= last - 1e-9 && c <= .6 + 6 * rate + 1e-9, `${last} ${c}`); last = c; }
    near(last, .6 + 6 * rate, 1e-9);
  }
});

test('a Splatling stream empties evenly and is ended by the match', () => {
  for (const catalog of [false, true]) {
    const f = charger();
    f.aim.draw(0);
    const left = tick => 1 - tick / 60;
    const answer = tick => f.answer(tick, { charging: false, streaming: true, charge: left(tick), chargeT: 0,
      burstT: catalog ? 0 : 2 * left(tick), catalogState: catalog ? { streamElapsed: tick / 60 } : null });
    const at = () => catalog ? f.runner.catalogState.streamElapsed : f.runner.burstT;
    const way = catalog ? 1 / 60 : -2 / 60;
    answer(4); f.draw(4); answer(8);
    let old = at();
    for (let t = 9; t < 40; t++) {
      if (t % 4 === 0) answer(t - 3);
      f.draw(t);
      near(at() - old, way, 1e-9, String(t));
      old = at();
    }
    f.draw(400);
    assert.ok(f.runner.charge > 0);
    f.answer(400, { streaming: false, charge: 0, burstT: 0, catalogState: null }); f.draw(401);
    assert.equal(f.runner.charge, 0);
  }
});

test('the first confirmed charge already moves between replies at display cadence', () => {
  for (const hz of [30, 60, 120]) for (const [time, seconds] of [[1, false], [1.25, true], [1.5, false]]) {
    const { local, aim, answer, runner } = charger();
    local.weapon = { chargeTime: time };
    const rate = TICK / time, units = seconds ? time : 1;
    const reply = tick => answer(tick, { charging: true, charge: tick * rate, chargeT: tick * rate * units });
    answer(0, { charging: false });
    aim.draw(0);
    reply(6);
    for (let tick = 6; tick <= 20; tick += 60 / hz) {
      if (tick === 14) { reply(9); reply(14); }
      aim.draw(tick, 1 / hz);
      near(runner.charge, tick * rate, 1e-10);
      near(runner.chargeT, tick * rate * units, 1e-10);
    }
    aim.settle();
    near(runner.charge, 14 * rate, 1e-10);
  }
});

test('a full Worker queue spreads the last steps across draws without charging past sent time', () => {
  const { local, aim, answer, runner } = charger();
  local.weapon = { chargeTime: 1 };
  answer(8, { charge: 8 / 60, chargeT: 8 / 60 });
  aim.draw(8);
  let last = runner.charge;
  for (let t = 9; t <= 26; t++) {
    const now = Math.min(t, 20);
    aim.draw(now, TICK);
    assert.ok(runner.charge > last && runner.charge <= now / 60 + 1e-10);
    last = runner.charge;
  }
  aim.settle();
  near(runner.charge, 8 / 60, 1e-10);
});

test('a slow first batch, release, and recharging with a full tank use their own rates', () => {
  const { local, aim, answer, runner } = charger();
  Object.assign(local, { weapon: { chargeTime: 1 }, grounded: false, ink: 0 });
  answer(0, { charging: false });
  aim.draw(0);
  answer(6, { charging: true, charge: 2 / 60, chargeT: 2 / 60 });
  aim.draw(9);
  near(runner.charge, 3 / 60, 1e-10);
  aim.sent({ id: 10, baseTick: 9, input: {} }, true, 1);
  aim.draw(12);
  near(runner.charge, 3 / 60, 1e-10);
  answer(12, { charging: false, charge: 0, chargeT: 0 });
  Object.assign(local, { grounded: true, ink: 100 });
  answer(13, { charging: true, charge: 1 / 60, chargeT: 1 / 60 });
  answer(19, { charge: 7 / 60, chargeT: 7 / 60 });
  aim.draw(20);
  near(runner.charge, 8 / 60, 1e-10);
});
