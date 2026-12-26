import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { installS3ProjectileShapes, SPLASH_LOOP, noteShooterFire, nextSplash, trackShotTail, shotTailPoint, s3ShapeKind, bodyParams, crescentGeometry, S3_SHAPE, BODY_KIND, splatanaHorizontalSweep, wetSlashProgramKeeper } from '../runtime/s3-projectile-shapes.mjs';
import { FIRE_INK } from '../runtime/s3-ink-sheets.mjs';

const snapshot = p => JSON.stringify([p.wid, p.type, p.age, p.delay, p.damage, p.life, p.radius, p.size, p.grav, p.drag,
  p.pos.toArray(), p.vel.toArray(), p.seed, p.catalog?.travel ?? null, p.catalog?.bounces ?? null]);

async function api() {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true,
    extraExports: "export {installMainWeaponCatalogRuntime} from './patches/splatoon3/runtime/main-weapon-catalog.mjs'; export {s3ShapeKind as vmShapeKind} from './patches/splatoon3/runtime/s3-projectile-shapes.mjs';" });
  f.installMainWeaponCatalogRuntime(f.installedRuntime, f.profile);
  f.G.physics.segment = (_a, _b, h) => { h.hit = false; return h; };
  return f;
}

// Fire through real Actor -> WeaponRunner -> Projectiles admission, holding
// for `hold` ticks (charge) and then waiting for the delayed release.
function fire(f, id, hold = 3) {
  const system = f.G.projectiles;
  system.clear(); f.G.actors.length = 0;
  const a = f.make(id); a.form = 'kid'; a.ink = 100; a.intent.fire = true;
  f.tick(a, hold); a.intent.fire = false;
  let n = 0;
  while (!system.list.some(p => p.delay <= 0) && n++ < 90) { system.update(1 / 60); f.tick(a); }
  assert(system.list.length, id + ' emits');
  return a;
}

const CASES = [
  ['dualies', 'dualies', 3], ['s3-maneuver-short', 'dualies', 1], ['dualies-01', 'dualies', 3],
  ['shooter', 'shot', 3], ['s3-shooter-first', 'shot', 3], ['s3-shooter-heavy', 'shot', 3],
  ['s3-shelter-normal', 'pellet', 3], ['s3-stringer-normal', 'arrow', 80], ['s3-stringer-short', 'arrow', 80],
  ['s3-saber-normal', 'slash-h', 2], ['s3-saber-normal', 'slash-v', 40],
  ['s3-slosher-launcher', 'machine', 3], ['s3-slosher-washtub', 'explosher', 3], ['s3-slosher-bathtub', 'bubble', 3],
  // alternate kits share their base weapon's rounds
  ['shooter-01', 'shot', 3], ['s3-shelter-wide-01', 'pellet', 3], ['s3-stringer-explosion-01', 'arrow', 80],
  ['s3-saber-lite-01', 'slash-h', 2], ['s3-slosher-bathtub-01', 'bubble', 3],
  ['splatling', 'spinner', 70], ['s3-spinner-quick', 'spinner', 75],
];

test('real births of the owned families draw S3 silhouettes, skip the generic teardrop and stay read-only', async () => {
  const f = await api(), system = f.G.projectiles;
  for (const [id, kind, hold] of CASES) {
    fire(f, id, hold);
    system._s3Shapes?.sheets.clear(); system._s3Shapes?.splashLoops.clear();
    for (let i = 0; i < 2; i++) system.update(1 / 60);
    if (kind === 'shot') { // the Shooter splash opens a few frames after its first round
      system._draw();
      assert.equal(system._s3Shapes.sheets.bursts.length, 0, id + ' splash not open yet');
      f.G.time += SPLASH_LOOP.delay;
    }
    const live = system.list.filter(p => p.delay <= 0);
    assert(live.length, id + ' live round');
    assert(live.every(p => f.vmShapeKind(p) === kind && s3ShapeKind(p) === kind), `${id} classifies as ${kind}: ${live.map(f.vmShapeKind)}`);
    // The Dualies splash opens a little after its round.
    if (kind === 'dualies') system._draw(), f.G.time += FIRE_INK.dualies.delay;
    const before = system.list.map(snapshot);
    system._draw();
    assert.deepEqual(system.list.map(snapshot), before, id + ' drawing never changes gameplay state');
    // Falling drops may use the blob mesh; the round itself must not.
    const m = new f.THREE.Matrix4(), at = new f.THREE.Vector3();
    const ownBlobs = kind === 'explosher';
    if (!ownBlobs) for (let i = 0; i < system.blobs.count; i++) {
      system.blobs.getMatrixAt(i, m); at.setFromMatrixPosition(m);
      if ((system._s3SplashDrops || []).some(d => at.distanceTo(d.pos) < 1e-6)) continue; // a real falling splash
      assert(live.every(p => at.distanceTo(p.pos) > 1e-6), id + ' generic teardrop skipped');
    }
    const c = system.s3ShapeCounts;
    if (kind === 'shot' || kind === 'dualies' || kind === 'spinner' || kind === 'pellet' || kind === 'arrow') assert.equal(c.body, live.length, id + ' body per round');
    // leading slab plus the thinner layer peeling off behind it
    if (kind === 'slash-h') assert.equal(c.slashH, 2 * live.length);
    if (kind === 'slash-v') assert.equal(c.slashV, 2 * live.length);
    // one firing-ink burst per shot or volley, drawn as torn sheets
    const firing = ['dualies', 'shot', 'pellet', 'arrow', 'slash-h', 'slash-v'].includes(kind);
    assert.equal(system._s3Shapes.sheets.bursts.length, firing ? 1 : 0, id + ' firing ink burst');
    if (kind === 'shot' || kind === 'dualies') f.G.time += 1 / 60, system._draw();
    if (firing) assert(c.sheets > 0, id + ' firing ink sheets drawn');
    if (kind === 'bubble') { assert(c.shell >= live.length, 'clear shell per bubble'); assert.equal(c.core, live.length, 'round ink core per bubble'); }
    if (kind === 'machine') {
      // no ball: the visible round is one spinning twisted membrane
      assert.equal(c.drills, live.filter(p => p.vis > 0).length, 'one membrane per visible round');
    } else assert.equal(c.drills, 0, id + ' no machine membrane');
    if (kind === 'explosher') { assert(system.blobs.count >= live.length, 'glob (+ falling splashes)'); assert(c.sparkles > 0, 'glitter'); }
  }
});

test('unowned families keep their existing renderer and pooled reuse never inherits a shape', async () => {
  const f = await api(), system = f.G.projectiles;
  for (const id of ['slosher', 's3-slosher-diffusion', 'roller', 'blaster']) {
    fire(f, id, 3);
    for (let i = 0; i < 2; i++) system.update(1 / 60);
    system._draw();
    assert(system.list.filter(p => p.delay <= 0).every(p => !p.s3Shape), id + ' not claimed');
    assert.equal(system.s3ShapeCounts.body + system.s3ShapeCounts.slashH + system.s3ShapeCounts.slashV + system.s3ShapeCounts.shell + system.s3ShapeCounts.core, 0);
  }
  fire(f, 's3-slosher-bathtub'); system._draw(); assert(system.s3ShapeCounts.shell > 0);
  system.clear(); assert.equal(system._s3Shapes.shell.count, 0, 'clear empties dedicated meshes');
  fire(f, 'blaster'); system.update(1 / 60); system._draw();
  assert(system.list.every(p => p.s3Shape === null), 'pooled object re-classified');
});

const vec = (x, y, z) => ({ x, y, z, distanceTo(o) { return Math.hypot(x - o.x, y - o.y, z - o.z); } });

test('Brella pellets: a full-width streak from the first frame, a small rounded drop once braked, finite for any input', () => {
  const at = (age, z, speed, size = .2) => bodyParams({ type: 'shot', age, size, seed: .3, start: vec(0, 0, 0), pos: vec(0, 0, z) }, 'pellet', speed);
  const full = S3_SHAPE.pellet.radius;
  for (const [age, z] of [[0, 0], [1 / 60, 2.6], [3 / 60, 7.8]]) {
    const b = at(age, z, 156); assert.equal(b.kind, BODY_KIND.pellet); assert.equal(b.R, full, `age ${age}`); assert.ok(b.L >= S3_SHAPE.pellet.launchLengthRadii);
  }
  const drop = at(.3, 9, 1); assert.equal(drop.kind, BODY_KIND.shot); assert.ok(Math.abs(drop.R - .06) < 1e-9, 'collider-scaled drop');
  // the change of width while braking is gradual
  let last = null;
  for (let speed = 156; speed >= 0; speed -= .5) { const b = at(.2, 9, speed); if (last !== null) assert.ok(Math.abs(b.R - last) < .004, `step at ${speed}`); last = b.R; }
  for (const age of [-1, 0, NaN, Infinity]) for (const speed of [-1, 0, NaN, 156]) for (const size of [0, NaN, .2]) {
    const b = at(age, 1, speed, size); assert.ok(Number.isFinite(b.R) && Number.isFinite(b.L) && b.R >= 0 && b.L > 0);
  }
});

for (const kind of ['shot', 'dualies', 'spinner']) test(kind + ' rod: full width and smooth from its first frame, tail end three frames behind along the real path', () => {
  // A braking, falling path sampled at several display rates: units per frame.
  const at = f => { let z = 0, y = 0; const speeds = [2.2, 2.2, 2.2, 2.2, 0.9, 0.6, 0.4, 0.3, 0.25, 0.25, 0.25, 0.25];
    for (let i = 0; i < f; i++) { const k = Math.min(1, f - i); z += speeds[i] * k; if (i > 4) y -= 0.1 * k; } return vec(0, y, z); };
  for (const hz of [30, 60, 120, 240]) {
    const p = { type: 'shot', vis: 0.1, age: 0, seed: .4, start: vec(0, 0, 0), pos: vec(0, 0, 0) };
    for (let i = 1; i <= hz / 6; i++) {
      p.age = i / hz; p.pos = at(p.age * 60); trackShotTail(p);
      const b = bodyParams(p, kind, 999), frames = p.age * 60, want = at(Math.max(0, frames - 3));
      assert.equal(b.kind, BODY_KIND.shot); assert.equal(b.R, 0.1); assert.equal(b.rag, 0);
      assert.equal(b.attached, frames <= 3 + 1e-6, `${hz}Hz ${frames}F joined to the launch point only for frames 1-3`);
      // 30 Hz samples are two frames apart, so the brake corner is interpolated.
      const slack = hz === 30 ? 0.7 : 1e-6;
      assert(Math.abs(b.L * b.R + b.R - want.distanceTo(p.pos)) <= slack, `${hz}Hz ${frames}F length`);
    }
  }
});

test('Shooter tail history: repeated draws keep it, a pooled round starts over, an untracked round never leaves its path', () => {
  const p = { type: 'shot', wid: 'shooter', vis: 0.1, age: 0, seed: .4, start: vec(0, 0, 0), pos: vec(0, 0, 0) }, out = {};
  for (let i = 1; i <= 8; i++) { p.age = i / 60; p.pos = vec(0, 0, i); for (let k = 0; k < 40; k++) trackShotTail(p); }
  assert.equal(shotTailPoint(p, 3, out).z, 5);
  const data = p.s3Tail.data;
  p.seed = .7; p.age = 1 / 60; p.start = vec(9, 0, 0); p.pos = vec(9, 0, 1); trackShotTail(p);
  assert.equal(p.s3Tail.data, data, 'the pooled buffer is reused');
  assert.deepEqual([shotTailPoint(p, 3, out).x, out.z], [9, 0]);
  p.age = 5 / 60; p.pos = vec(9, 0, 5); trackShotTail(p);
  assert(Math.abs(shotTailPoint(p, 3, out).z - 2) < 1e-9, 'no point of the previous flight is left');
  const late = { age: 6 / 60, seed: .1, start: vec(0, 0, 0), pos: vec(0, 0, 6) };
  assert(Math.abs(shotTailPoint(late, 3, out).z - 3) < 1e-9);
});

test('Shooter muzzle splash repeats on its own cycle while firing and stops after the last round', () => {
  const run = (interval, shots, hz = 60) => {
    const loops = new Map(), owner = { alive: true }, births = [];
    for (let i = 0; i <= hz * 1.5; i++) {
      const time = i / hz + 10;
      for (let k = 0; k < shots; k++) { const t = 10 + k * interval / 60; if (t <= time + 1e-9 && t > time - 1 / hz + 1e-9) noteShooterFire(loops, owner, t, .3, {}, vec(0, 0, 1), vec(0, 0, 0)); }
      const loop = loops.get(owner), due = loop ? nextSplash(loops, owner, loop, time) : NaN;
      if (due === due) births.push(Math.round((due - 10) * 60));
    }
    assert.equal(loops.size, 0, 'the loop releases its owner');
    return births;
  };
  // 6-frame Splattershot fire against a 7-frame cycle: the phase slips by one
  // frame per round instead of restarting with every shot.
  for (const hz of [30, 60, 120]) assert.deepEqual(run(6, 8, hz), [3, 10, 17, 24, 31, 38, 45], hz + 'Hz');
  assert.deepEqual(run(6, 1), [3], 'one tap, one splash');
  assert.deepEqual(run(9, 4), [3, 10, 17, 24, 31], 'a 9-frame weapon keeps one running loop');
  assert.deepEqual(run(20, 3), [3, 23, 43], 'slow fire opens one splash per round');
  const loops = new Map(), dead = { alive: false }, loop = noteShooterFire(loops, dead, 1, 0, {}, vec(0, 0, 1), vec(0, 0, 0));
  assert(Number.isNaN(nextSplash(loops, dead, loop, 1.2))); assert.equal(loops.size, 0);
});

test('Dualies splash waits its delay, opens at the hand that fired and never outlives its owner clock', async () => {
  const f = await api(), system = f.G.projectiles;
  fire(f, 'dualies', 3);
  system._s3Shapes?.sheets.clear();
  for (const p of system.list) p.s3FireSeed = undefined;
  const p = system.list[0], birth = f.G.time - p.age;
  system._draw();
  const sheets = system._s3Shapes.sheets, burst = sheets.bursts.find(b => b.seed === p.seed) || sheets.bursts[0];
  assert(Math.abs(burst.t0 - birth - FIRE_INK.dualies.delay) < 1e-9);
  assert(burst.at.distanceTo(p.start) < 0.6, 'at its own barrel');
  for (const hz of [30, 60, 120]) {
    let drawn = 0;
    f.G.time = birth; const all = sheets.bursts.length;
    system._draw(); assert.equal(sheets.bursts.length, all, 'waiting splashes are kept');
    assert.equal(system.s3ShapeCounts.sheets, 0, hz + 'Hz nothing before the delay');
    f.G.time = burst.t0 + 1 / hz; system._draw(); drawn = system.s3ShapeCounts.sheets;
    assert(drawn > 0, hz + 'Hz open');
  }
  f.G.time = birth - 1; system._draw();
  assert.equal(sheets.bursts.length, 0, 'a clock that jumped back drops it');
});

test('Splatana crescents use the sourced collider span and lead with the convex edge', async () => {
  const f = await api(), g = crescentGeometry(f.THREE, S3_SHAPE.slashH);
  g.computeBoundingBox();
  const b = g.boundingBox;
  assert(Math.abs(b.max.x - S3_SHAPE.slashH.halfSpan) < 1e-6 && Math.abs(b.min.x + S3_SHAPE.slashH.halfSpan) < 1e-6);
  assert(b.max.y - b.min.y < 0.25, 'thin slab');
  const pos = g.attributes.position, tipZ = [], midZ = [];
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(Math.abs(pos.getX(i)) - S3_SHAPE.slashH.halfSpan) < 1e-6) tipZ.push(pos.getZ(i));
    if (Math.abs(pos.getX(i)) < 0.05) midZ.push(pos.getZ(i));
  }
  assert(Math.max(...midZ) > Math.max(...tipZ) + 0.15, 'middle leads, tips trail');
});

test('charged Splatana slash is born at ShotBulletOffset_Vertical and clears a flat floor', async () => {
  const f = await api(), system = f.G.projectiles;
  // Flat floor at y = 0: any lobe segment reaching below 0.2 strikes it.
  f.G.physics.segment = (a, b, h) => {
    h.hit = Math.min(a.y, b.y) < 0.2; h.dist = 0; h.point = a.clone(); h.normal = new f.THREE.Vector3(0, 1, 0); h.face = -1;
    return h;
  };
  system.clear(); f.G.actors.length = 0;
  const a = f.make('s3-saber-normal'); a.form = 'kid'; a.ink = 100; a.pos.set(0, 0, 0); a.intent.fire = true;
  f.tick(a, 40); a.intent.fire = false;
  let n = 0;
  while (!system.list.length && n++ < 60) { f.tick(a); system.update(1 / 60); }
  assert.equal(system.list.length, 1, 'vertical slash emitted');
  const p = system.list[0];
  assert.equal(p.catalog.descriptor.key, 'saber-vertical');
  assert(Math.abs(p.start.y - 2.2) < 1e-6, 'sourced 2.2 birth height above the feet: ' + p.start.y);
  for (let i = 0; i < 4; i++) system.update(1 / 60);
  assert(system.list.includes(p), 'slash survives its first ticks instead of dying in the floor');
});

test('SWEPs muzzle splash cones and shipped SWEPs assets', async () => {
  const { splashCone, FIRE_INK } = await import('../runtime/s3-ink-sheets.mjs');
  const { MUZZLE_SPLASH, INK_RING } = await import('../runtime/s3-sweps-assets.mjs');
  const cfg = FIRE_INK.shot, close = (a, b) => Math.abs(a - b) < 1e-9;
  // MuzzleSplash.lua: t = Lerp(f, 3, rad*scale), r = Lerp(4f(1-f), rad/5, rad); 2nd cone at 2f, t = Lerp(1.4f)
  assert(close(cfg.length / cfg.minLength, 50 / 3), 'shooter a, s * r = 7, 50; MinLength 3');
  assert(close(cfg.radius / cfg.length, 0.225), 'a narrow forward cone, not an umbrella: 0.45 of the SWEPs radius');
  assert.equal(cfg.life, 7);
  // SWEPs' own scale: ss.ToHammerUnits HU per DU, 10 DU per INKWAVE metre
  assert(Math.abs(cfg.length - 50 * 0.1 / (0.1 * 3.28084 * 16 * (1.00965 / 1.5))) < 1e-9, 'length 50 HU');
  let c = splashCone(cfg, 0, 0); assert(close(c.length, cfg.minLength) && close(c.radius, cfg.radius / 5));
  c = splashCone(cfg, 0.5, 0); assert(close(c.radius, cfg.radius));
  c = splashCone(cfg, 1, 0); assert(close(c.length, cfg.length) && close(c.radius, cfg.radius / 5));
  c = splashCone(cfg, 0.25, 1); assert(close(c.radius, cfg.radius), 'second cone peaks at a quarter life');
  c = splashCone(cfg, 0.8, 1); assert(close(c.radius, cfg.radius / 5), 'GMod Lerp clamps');
  assert(close(c.length, cfg.length), '1.4f clamps to the full length');
  const b64 = s => Math.floor(s.length * 3 / 4) - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0);
  assert.equal(b64(MUZZLE_SPLASH.alpha), 128 * 128); assert.equal(b64(INK_RING.alpha), 128 * 256);
});

test('the Sloshing Machine round is one spinning membrane that never reaches behind the muzzle', async () => {
  const f = await api(), system = f.G.projectiles;
  const { MACHINE_DRILL } = await import('../runtime/s3-ink-sheets.mjs');
  fire(f, 's3-slosher-launcher');
  for (let i = 0; i < 3; i++) system.update(1 / 60);
  const p = system.list.find(q => q.delay <= 0 && q.vis > 0);
  assert(p, 'visible machine round');
  const phase = [];
  for (const t of [10, 10 + 1 / 60]) {
    f.G.time = t; system._draw();
    const a = system._s3Shapes.sheets.drillMesh.geometry.getAttribute('aDrill');
    assert.equal(system.s3ShapeCounts.drills, 1);
    assert(a.array[0] <= p.start.distanceTo(p.pos) + 1e-6 && a.array[0] <= MACHINE_DRILL.length, 'clamped to travel');
    phase.push(a.array[2]);
  }
  const step = ((phase[1] - phase[0]) % 6.283185307179586 + 6.283185307179586) % 6.283185307179586;
  assert(Math.abs(step - MACHINE_DRILL.spin / 60) < 1e-5, 'spins with time, not with draw count');
});


test('offset Brella volleys keep independent native firing identities even at equal owner and birth time', async () => {
  const f = await api(), system = f.G.projectiles;
  const owner = fire(f, 's3-shelter-normal');
  const first = [...system.list], firstVolley = first[0].catalog.volley;
  assert.equal(typeof firstVolley, 'object');
  assert.ok(firstVolley);
  assert.ok(first.every(p => p.catalog.volley === firstVolley));
  assert.ok(first.some(p => p.start.distanceTo(first[0].start) > .08), 'real sourced pellet offsets exceed old proximity dedupe');
  system.list.length = 0;
  owner.intent.fire = false; f.tick(owner); owner.weaponRunner.reset();
  owner.intent.fire = true;
  for (let frame = 0; frame < 90 && !system.list.length; frame++) f.tick(owner);
  owner.intent.fire = false;
  const second = [...system.list];
  assert.equal(second.length, first.length);
  assert.notEqual(second[0].catalog.volley, firstVolley, 'new action has a distinct existing native volley');
  // Presentation must not coalesce two legitimate actions even when their
  // observed age/time coincide (e.g. a batched presentation admission).
  for (const p of [...first, ...second]) { p.age = 0; p.s3FireSeed = undefined; }
  system.list.splice(0, system.list.length, ...first, ...second);
  system._s3Shapes?.sheets.clear();
  if (system._s3Shapes) system._s3Shapes.fireVolleys = new WeakSet();
  system._draw();
  assert.equal(system.s3ShapeCounts.body, first.length + second.length);
  assert.equal(system._s3Shapes.sheets.bursts.length, 2, 'one burst per native action, not per pellet or timestamp');
  system._draw();
  assert.equal(system._s3Shapes.sheets.bursts.length, 2, 'redraw cannot replay either action');
});


test('Stringer actions allocate distinct descriptor identities and both draw even at equal owner and birth time', async () => {
  const f = await api(), system = f.G.projectiles;
  const owner = fire(f, 's3-stringer-normal', 80);
  const first = [...system.list], firstDescriptor = first[0].catalog.descriptor;
  assert.equal(typeof firstDescriptor, 'object');
  assert.ok(firstDescriptor);
  assert.ok(first.every(p => p.catalog.descriptor === firstDescriptor), 'one descriptor shared by the native arrow action');
  system.list.length = 0;
  owner.intent.fire = false; f.tick(owner); owner.weaponRunner.reset();
  owner.intent.fire = true; f.tick(owner, 80); owner.intent.fire = false;
  for (let frame = 0; frame < 90 && !system.list.length; frame++) f.tick(owner);
  const second = [...system.list], secondDescriptor = second[0]?.catalog.descriptor;
  assert.equal(second.length, first.length);
  assert.equal(typeof secondDescriptor, 'object');
  assert.ok(secondDescriptor);
  assert.notEqual(secondDescriptor, firstDescriptor, 'descriptor is allocated per action, never reused weapon configuration');
  assert.ok(second.every(p => p.catalog.descriptor === secondDescriptor));
  for (const p of [...first, ...second]) { p.age = 0; p.s3FireSeed = undefined; }
  system.list.splice(0, system.list.length, ...first, ...second);
  system._s3Shapes?.sheets.clear();
  if (system._s3Shapes) system._s3Shapes.fireVolleys = new WeakSet();
  system._draw();
  assert.equal(system.s3ShapeCounts.body, first.length + second.length);
  assert.equal(system._s3Shapes.sheets.bursts.length, 2, 'two native arrow actions each retain a firing burst');
  system._draw();
  assert.equal(system._s3Shapes.sheets.bursts.length, 2, 'redraw never replays either action');
});


test('charged selector does not rotate Dental waves or swing sheets into the vertical plane', async () => {
  const f = await api(), system = f.G.projectiles;
  for (const id of ['s3-saber-normal', 's3-saber-lite', 's3-saber-heavy', 's3-saber-heavy-01']) {
    for (const hold of [2, 80]) {
      fire(f, id, hold);
      const p = system.list.find(p => p.delay <= 0);
      assert(p, id + ' emits');
      const charged = p.catalog.descriptor.key === 'saber-vertical';
      const horizontal = !charged || p.catalog.r.sourceActor === 'WeaponSaberHeavy';
      assert.equal(splatanaHorizontalSweep(p, charged ? 'slash-v' : 'slash-h'), horizontal);
      const before = system.list.map(snapshot);
      system._draw();
      assert.deepEqual(system.list.map(snapshot), before, id + ' drawing remains read-only');
      const mesh = charged ? (horizontal ? system._s3Shapes.slashV : system._s3Shapes.wetSlashV) : system._s3Shapes.slashH;
      const matrix = new f.THREE.Matrix4(), axis = new f.THREE.Vector3();
      mesh.getMatrixAt(0, matrix);
      axis.setFromMatrixColumn(matrix, 0).normalize();
      assert(horizontal ? Math.abs(axis.y) < 1e-6 : Math.abs(axis.y) > 0.99,
        id + (charged ? ' charged' : ' tap') + ' main span uses the correct plane');
      // The thinner trailing slab shares the same corrected plane (its
      // existing small seed roll is retained, not replaced by a new effect).
      mesh.getMatrixAt(1, matrix);
      axis.setFromMatrixColumn(matrix, 0).normalize();
      assert(horizontal ? Math.abs(axis.y) < 0.18 : Math.abs(axis.y) > 0.98);
      const burst = system._s3Shapes.sheets.bursts.at(-1);
      assert(burst, id + ' firing sheet');
      assert.equal(burst.horizontalSweep, horizontal);
      const sheet = system._s3Shapes.sheets.mesh;
      sheet.getMatrixAt(0, matrix);
      axis.setFromMatrixColumn(matrix, 1).normalize();
      assert(horizontal ? Math.abs(axis.y) < 1e-6 : Math.abs(axis.y) > 0.99,
        id + ' swing sheet shares the projectile plane');
    }
  }
});

test('warmS3Shapes pre-allocates 8 idle hidden objects idempotently, preserves wetSlashV === null, and reuses _s3Shapes on first shot', async () => {
  const f = await api(), system = f.G.projectiles;
  const scene = new f.THREE.Scene();
  system.scene = scene;
  assert.equal(system._s3Shapes, undefined, 'shapes renderer starts unallocated');
  assert.equal(typeof system.warmS3Shapes, 'function', 'warmS3Shapes is installed on Projectiles.prototype');
  const sceneCountBefore = scene.children.length;

  const first = system.warmS3Shapes();
  const R = system._s3Shapes;
  assert.ok(R, 'warmS3Shapes initializes _s3Shapes');
  const expected = [R.body, R.slashH, R.slashV, R.shell, R.core, R.sparks, R.sheets.mesh, R.sheets.drillMesh];
  assert.equal(first.length, 8, 'returns all 8 eager S3 projectile objects');
  for (let i = 0; i < expected.length; i++) assert.equal(first[i], expected[i], `warmS3Shapes()[${i}] matches expected mesh`);
  assert.equal(R.wetSlashV, null, 'wetSlashV stays lazily null after warmS3Shapes (wiper-wet-wave contract)');

  for (const o of first) {
    assert.equal(o.visible, false, 'warmed object starts hidden');
    if (o.isInstancedMesh) assert.equal(o.count, 0, 'warmed InstancedMesh starts with 0 instances');
    assert.equal(o.parent, scene, 'warmed object is attached to projectile scene');
  }
  assert.equal(R.sparks.isPoints, true, 'sparks entry is Points');
  const sceneCountAfterFirst = scene.children.length;
  assert.equal(sceneCountAfterFirst, sceneCountBefore + 8, 'adds 8 objects to scene once');

  const second = system.warmS3Shapes();
  assert.equal(system._s3Shapes, R, 'repeat warmS3Shapes is idempotent on _s3Shapes');
  assert.equal(second.length, 8);
  for (let i = 0; i < 8; i++) assert.equal(second[i], first[i], `repeat warmS3Shapes returns same object[${i}]`);
  assert.equal(scene.children.length, sceneCountAfterFirst, 'repeat warmS3Shapes adds no duplicate scene children');
  assert.equal(system._s3Shapes.wetSlashV, null, 'repeat warmS3Shapes still keeps wetSlashV null');

  fire(f, 'shooter', 3);
  system.update(1 / 60);
  system._draw();
  assert.equal(system._s3Shapes, R, 'first shot reuses the warmed _s3Shapes instance');
  assert.equal(system._s3Shapes.body, first[0], 'first shot draws into the warmed body mesh');
  assert.ok(system.s3ShapeCounts.body > 0, 'first shot renders normally after warm');
  assert.equal(system._s3Shapes.wetSlashV, null, 'non-wet first shot keeps wetSlashV null');
});

test('wetSlashProgramKeeper caches per-THREE off-scene mesh matching production createWetSlash', async () => {
  const f = await api(), system = f.G.projectiles;
  const origSceneAdd = f.THREE.Scene.prototype.add;
  let sceneAddCalls = 0;
  let keeper, otherKeeper;
  const otherTHREE = { ...f.THREE };
  f.THREE.Scene.prototype.add = function (...args) {
    sceneAddCalls++;
    return origSceneAdd.apply(this, args);
  };
  try {
    keeper = wetSlashProgramKeeper(f.THREE);
    assert.ok(keeper, 'returns a keeper mesh');
    assert.equal(wetSlashProgramKeeper(f.THREE), keeper, 'WeakMap returns the same keeper for the same THREE');

    otherKeeper = wetSlashProgramKeeper(otherTHREE);
    assert.notEqual(otherKeeper, keeper, 'WeakMap isolates keepers across distinct THREE instances');
    assert.equal(wetSlashProgramKeeper(otherTHREE), otherKeeper, 'second THREE instance is also cached');
  } finally {
    f.THREE.Scene.prototype.add = origSceneAdd;
  }

  assert.equal(sceneAddCalls, 0, 'wetSlashProgramKeeper never adds to any Scene');
  assert.equal(keeper.parent, null, 'keeper is never added to any Scene');
  assert.equal(otherKeeper.parent, null, 'other keeper is never added to any Scene');
  assert.equal(keeper.isInstancedMesh, true);
  assert.equal(keeper.count, 0);
  assert.equal(keeper.visible, true);
  assert.equal(keeper.name, 'keeper:s3-wet-slash-1');
  assert.equal(keeper.castShadow, true);
  assert.equal(keeper.frustumCulled, false);
  assert.ok(keeper.instanceColor, 'keeper retains instanceColor buffer');

  fire(f, 's3-saber-normal', 40);
  system._draw();
  const prod = system._s3Shapes.wetSlashV;
  assert.ok(prod, 'charged Splatana Normal allocates production wetSlashV');
  assert.notEqual(prod, keeper, 'production mesh is distinct from off-scene keeper');

  assert.equal(keeper.material.type, prod.material.type);
  assert.equal(keeper.material.customProgramCacheKey(), 's3-wet-slash-1');
  assert.equal(keeper.material.customProgramCacheKey(), prod.material.customProgramCacheKey());
  assert.equal(keeper.material.roughness, prod.material.roughness);
  assert.equal(keeper.material.clearcoat, prod.material.clearcoat);
  assert.equal(keeper.material.clearcoatRoughness, prod.material.clearcoatRoughness);
  assert.equal(keeper.material.envMapIntensity, prod.material.envMapIntensity);
  assert.equal(keeper.material.side, prod.material.side);

  const compileShader = mat => {
    const sh = {
      vertexShader: '#include <common>\n#include <begin_vertex>\n',
      fragmentShader: '#include <common>\n#include <clipping_planes_fragment>\n#include <color_fragment>\n#include <emissivemap_fragment>\n',
    };
    mat.onBeforeCompile(sh);
    return sh;
  };
  assert.deepEqual(compileShader(keeper.material), compileShader(prod.material), 'keeper and production share identical compiled shader hooks');

  assert.equal(keeper.geometry.attributes.position.count, prod.geometry.attributes.position.count);
  assert.deepEqual(Array.from(keeper.geometry.attributes.position.array), Array.from(prod.geometry.attributes.position.array));
  assert.deepEqual(Array.from(keeper.geometry.attributes.normal.array), Array.from(prod.geometry.attributes.normal.array));
  assert.deepEqual(Array.from(keeper.geometry.index.array), Array.from(prod.geometry.index.array));
  assert.equal(keeper.instanceMatrix.usage, prod.instanceMatrix.usage);
  assert.equal(keeper.instanceColor.usage, prod.instanceColor.usage);
  assert.ok(keeper.instanceMatrix.count >= 1);
});

test('worker presentation: an answer only starts firing ink; displayed frames draw the rounds', () => {
  class Projectiles { _draw() {} }
  const scene = new THREE.Scene(), G = { time: 1, THREE };
  installS3ProjectileShapes({ Projectiles, THREE, G });
  assert.equal(typeof Projectiles.prototype.drawTimedShapes, 'function');
  const system = Object.assign(new Projectiles(), { scene, list: [], _viewLag: 1 });
  system._draw();
  assert.equal(system.s3ShapeCounts, undefined);
  system.drawTimedShapes();
  assert.equal(system.s3ShapeCounts.body, 0);
  delete system._viewLag;
  system.s3ShapeCounts = undefined;
  system._draw();
  assert.equal(system.s3ShapeCounts.body, 0);
});
