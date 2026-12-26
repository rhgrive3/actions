import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { INK_PROFILES } from '../../../inkwave-public/src/game/inkFlight.js';
import { FixedClock } from '../runtime/clock.mjs';
import { splatlingJumpRecoveryAt } from '../runtime/splatling-jump-spread.mjs';
import { signedBiasSample } from '../runtime/weapon-edgecases.mjs';
import { INK_MASK_VALUES, INK_MASK_ALONG, INK_MASK_ACROSS, INK_MASK_REACH, INK_SPRAY_STRETCH, SPATTER_VOLLEY_SCALE } from '../runtime/ink-spatter-masks.mjs';
import { fixture, productionComposition } from './weapon-edgecases-fixture.mjs';
import { fixture as fidelityFixture } from '../../../scripts/weapons-fixture.mjs';
import { CASES, finish as finishFidelity, launch as launchFidelity, paintMetrics, reset as resetFidelity } from '../../../scripts/measure-weapons-fidelity.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const upstream = rel => fs.readFileSync(`${ROOT}/inkwave-public/${rel}`, 'utf8');

const close = (actual, expected, epsilon = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);
// The sourced outer envelope is independent of the old INKWAVE bloom
// multiplier. Bias changes the distribution inside it, not the maximum angle.
const bloomScale = () => 1;
const expectedHorizontal = runner => {
  const w = runner.a.weapon;
  const recovery = splatlingJumpRecoveryAt(runner.a.s3SplatlingJumpAgeFrames);
  if (recovery === null) return w.spreadGround;
  return (w.spreadAir + (w.spreadGround - w.spreadAir) * recovery);
};

async function nativeFloorFixture({ jumpSpreadControl = false } = {}) {
  const f = await fixture({ composeProductionAdapters: true, jumpSpreadControl });
  const { THREE, G } = f;
  const floor = {
    id: 0, solid: true, center: new THREE.Vector3(0, -0.1, 0), half: new THREE.Vector3(100, 0.1, 100),
    aabbMin: new THREE.Vector3(-100, -0.2, -100), aabbMax: new THREE.Vector3(100, 0, 100),
    axes: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)],
    faces: [-1, -1, -1, -1, -1, -1],
  };
  const level = {
    blocks: [floor], faces: [], groundHeight: () => 0,
    queryBlocks: (_x, _z, _xx, _zz, out) => { out.length = 0; out.push(0); return out; },
  };
  G.level = level;
  G.physics = new f.Physics(level);
  G.paint = { sample: () => 0, splat: () => 0 };
  G.match = { playing: () => true, canRespawn: () => false };
  G.camera = { position: new THREE.Vector3(0, 20, 0) };
  G.time = 0;
  const a = f.make('splatling', { nativeMovement: true });
  a.pos.set(0, 0, 0); a.vel.set(0, 0, 0); a.grounded = true;
  a.ground.hit = true; a.ground.y = 0; a.ground.block = 0; a.ground.face = -1; a.groundN.set(0, 1, 0);
  G.actors = [a];
  G.projectiles = new f.Projectiles(new THREE.Scene());
  return { ...f, a };
}

test('production six-adapter native jump age holds 25F, recovers by 70F, and never snaps on either landing at 30/60/120Hz', async () => {
  // Current main slows charging during airborne frames. Compare against
  // the actual native owner with only this new spread hook disabled.
  const control = await nativeFloorFixture({ jumpSpreadControl: true });
  const nativeCharge = [];
  control.a.intent.fire = true;
  for (let frame = 0; frame < 120; frame++) {
    control.a.intent.jump = frame === 0 || frame === 45;
    control.tick(control.a);
    nativeCharge.push([control.a.grounded, control.a.weaponRunner.charge, control.a.ink, control.G.projectiles.list.length]);
  }
  // #888 reduces the charging takeoff impulse, so the still-charging second jump
  // lands earlier and ground charge reaches full by frame 120. The scenario
  // property this guard protects is real airborne partial-charge frames, not
  // that the final frame is partial.
  assert.ok(nativeCharge.some(([grounded, charge]) => !grounded && charge > 0 && charge < 1), 'actual airborne charge remains partial after these two jumps');
  const runs = [];
  for (const hz of [30, 60, 120]) {
    const f = await nativeFloorFixture(), { a } = f, clock = new FixedClock();
    const trace = [], landings = [];
    let frame = 0, wasGrounded = true;
    a.intent.fire = true;
    for (let render = 0; render < hz * 2; render++) clock.advance(1 / hz, () => {
      a.intent.jump = frame === 0 || frame === 45;
      f.tick(a);
      const age = a.s3SplatlingJumpAgeFrames;
      assert.deepEqual([a.grounded, a.weaponRunner.charge, a.ink, f.G.projectiles.list.length], nativeCharge[frame],
        'jump-spread presentation preserves every native charge, ink, movement and emission frame');
      trace.push([a.grounded, age, +a.weaponRunner.spread.toFixed(9), +a.weaponRunner.charge.toFixed(9), +a.ink.toFixed(9)]);
      if (!wasGrounded && a.grounded) landings.push({ frame, age, spread: a.weaponRunner.spread });
      if (frame === 0 || frame === 45) {
        assert.equal(age, 0, `jump frame ${frame} starts a fresh age`);
        close(a.weaponRunner.spread, a.weapon.spreadAir);
      }
      if (frame === 25) {
        assert.equal(age, 25);
        close(a.weaponRunner.spread, a.weapon.spreadAir);
      }
      if (frame === 115) {
        assert.equal(age, null, 'recovery state clears after the endpoint on ground');
        close(a.weaponRunner.spread, a.weapon.spreadGround);
      }
      wasGrounded = a.grounded;
      frame++;
    });
    assert.equal(frame, 120, 'clock executes 120 native simulation frames');
    assert.equal(landings.length, 2, 'both native jumps land on the in-memory floor');
    for (const [index, landing] of landings.entries()) {
      // #888: the second (still-charging) jump is the shorter S3 charging jump,
      // so it lands inside the 25F hold instead of after it; the 25F hold itself
      // is asserted directly at frame 25.
      assert.ok(landing.age > 0 && landing.age < 70, `landing remains in jump spread: ${landing.age}`);
      assert.ok(index === 0 ? landing.age > 25 : landing.age < 25, `uncharged/charging takeoff retains its distinct landing boundary: ${index}, ${landing.age}`);
      close(landing.spread, expectedHorizontalAtLanding(a.weapon, landing.age));
      assert.ok(landing.spread > a.weapon.spreadGround, 'first grounded frame retains jump spread');
    }
    assert.equal(a.ink, 100, 'held charge does not pay ink before its existing release');
    assert.equal(f.G.projectiles.list.length, 0, 'held charge does not change firing cadence');
    assert.equal(a.weaponRunner.charge, nativeCharge.at(-1)[1], 'the native airborne charge endpoint is unchanged');
    runs.push(trace);
  }
  assert.deepEqual(runs[0], runs[1]);
  assert.deepEqual(runs[1], runs[2]);
});

function expectedHorizontalAtLanding(weapon, age) {
  const recovery = splatlingJumpRecoveryAt(age);
  const factor = 1; // raw Stand_DegSwerve / Jump_DegSwerve, no extra bloom
  return (weapon.spreadAir + (weapon.spreadGround - weapon.spreadAir) * recovery) * factor;
}

test('zero-time pause, form and weapon switches preserve jump age; repeat jump, death and reset own their lifecycle', async () => {
  const f = await nativeFloorFixture(), { a } = f;
  a.intent.jump = true; f.tick(a); a.intent.jump = false; f.tick(a, 30);
  assert.ok(a.s3SplatlingJumpAgeFrames > 25 && !a.grounded);
  const pausedAge = a.s3SplatlingJumpAgeFrames, pausedSpread = a.weaponRunner.spread;
  a.weaponRunner.update(0, { fire: false });
  assert.equal(a.s3SplatlingJumpAgeFrames, pausedAge);
  assert.equal(a.weaponRunner.spread, pausedSpread);

  a.intent.squid = true; f.tick(a);
  assert.equal(a.form, 'squid');
  assert.equal(a.s3SplatlingJumpAgeFrames, pausedAge + 1);
  a.intent.squid = false; f.tick(a);
  assert.equal(a.form, 'kid');
  assert.equal(a.s3SplatlingJumpAgeFrames, pausedAge + 2);

  a.setWeapon('shooter'); f.tick(a);
  assert.equal(a.s3SplatlingJumpAgeFrames, pausedAge + 3);
  a.setWeapon('splatling'); f.tick(a);
  assert.equal(a.s3SplatlingJumpAgeFrames, pausedAge + 4);
  close(a.weaponRunner.spread, expectedHorizontal(a.weaponRunner));

  for (let i = 0; i < 60 && !a.grounded; i++) f.tick(a);
  assert.ok(a.grounded, 'native actor lands before jump recovery expires');
  a.intent.jump = true; f.tick(a);
  assert.equal(a.s3SplatlingJumpAgeFrames, 0, 'a repeated jump restarts the age while prior recovery is active');
  a.intent.jump = false; f.tick(a, 3);
  a.splat(null);
  assert.equal(a.s3SplatlingJumpAgeFrames, null, 'death clears the active jump age');
  a.reset();
  assert.equal(a.s3SplatlingJumpAgeFrames, null, 'actor reset does not inherit a prior life');
});

test('HUD scalar drives the native owner projectile; pitch recovers without a landing snap and remote wire stays authoritative', async () => {
  const main = productionComposition('src/main.js', upstream('src/main.js'));
  const hud = productionComposition('src/ui/hud.js', upstream('src/ui/hud.js'));
  assert.match(main, /const coneDeg = a\.weaponRunner\.spread/);
  assert.match(hud, /\+ch\.spread/);
  const f = await nativeFloorFixture(), control = await nativeFloorFixture({ jumpSpreadControl: true });
  const { a, G, THREE } = f, c = control.a;
  for (const [env, actor] of [[f, a], [control, c]]) {
    actor.intent.jump = true; env.tick(actor); actor.intent.jump = false;
    for (let i = 0; i < 60 && !actor.grounded; i++) env.tick(actor);
    assert.ok(actor.grounded);
  }
  assert.deepEqual(Array.from(c.pos.toArray()), Array.from(a.pos.toArray()), 'the same native jump gives both controls identical movement');
  assert.deepEqual(Array.from(c.vel.toArray()), Array.from(a.vel.toArray()));
  assert.equal(c.weaponRunner.charge, a.weaponRunner.charge);
  assert.equal(c.ink, a.ink);
  assert.ok(a.s3SplatlingJumpAgeFrames > 25 && a.s3SplatlingJumpAgeFrames < 70);
  a.aimYaw = c.aimYaw = 0; a.aimPitch = c.aimPitch = 0;
  a.aimDir.set(0, 0, 1); c.aimDir.set(0, 0, 1); a.aimPoint.set(0, 1.05, 100); c.aimPoint.set(0, 1.05, 100);
  a.isLocal = c.isLocal = true; a.nid = c.nid = 17;
  const landingAge = a.s3SplatlingJumpAgeFrames, landingSpread = a.weaponRunner.spread;
  const controlSpread = c.weaponRunner.spread;
  assert.notEqual(landingSpread, controlSpread, 'the control disables only the jump-specific spread correction');
  const samplePitch = (age, grounded, spread) => {
    a.s3SplatlingJumpAgeFrames = age; a.grounded = grounded;
    const draws = [0.5, 1 - 1e-12, 0.25, 0.5];
    f.setRandom(() => draws.shift() ?? 0.5);
    G.projectiles.fireSplatling(a, a.weapon, spread);
    const p = G.projectiles.list.at(-1);
    const result = Math.atan2(Math.abs(p.vel.y), Math.hypot(p.vel.x, p.vel.z));
    G.projectiles.clear();
    return result;
  };
  const priorAge = landingAge - 1;
  const priorSpread = expectedHorizontalAtLanding(a.weapon, priorAge);
  const pitchBeforeLanding = samplePitch(priorAge, false, priorSpread);
  const pitchAtLanding = samplePitch(landingAge, true, landingSpread);
  assert.ok(Math.abs(pitchAtLanding - pitchBeforeLanding) < 0.2 * Math.PI / 180,
    'ground pitch advances through the same jump age instead of snapping on contact');
  a.s3SplatlingJumpAgeFrames = landingAge; a.grounded = true;
  const nm = new f.NetMatch({ myId: 'owner', isHost: true, _members: new Map([['owner', 'Owner']]) }, {});
  nm.mute = 0; nm.out = []; nm.eventSeq = 0; nm.isMine = () => true;
  G.netm = nm;
  const controlNm = new control.NetMatch({ myId: 'control', isHost: true, _members: new Map([['control', 'Control']]) }, {});
  controlNm.mute = 0; controlNm.out = []; controlNm.eventSeq = 0; controlNm.isMine = () => true;
  control.G.netm = controlNm;

  const runner = a.weaponRunner, spread = runner.spread;
  const before = { charge: runner.charge, cooldown: runner.cooldown, ink: a.ink, streaming: runner.streaming };
  const ownerDraws = [0.5, 1 - 1e-12, 0.125, 0.5];
  let ownerDrawCount = 0;
  f.setRandom(() => { ownerDrawCount++; return ownerDraws.shift() ?? 0.5; });
  G.projectiles.fireSplatling(a, a.weapon, spread);
  const owner = G.projectiles.list.at(-1), packet = nm.out.find(event => event[1] === 'p');
  const controlRunner = c.weaponRunner;
  const controlBefore = { charge: controlRunner.charge, cooldown: controlRunner.cooldown, ink: c.ink, streaming: controlRunner.streaming };
  const controlDraws = [0.5, 1 - 1e-12, 0.125, 0.5];
  let controlDrawCount = 0;
  control.setRandom(() => { controlDrawCount++; return controlDraws.shift() ?? 0.5; });
  control.G.projectiles.fireSplatling(c, c.weapon, controlSpread);
  const controlOwner = control.G.projectiles.list.at(-1), controlPacket = controlNm.out.find(event => event[1] === 'p');
  assert.ok(packet, 'owner publishes exactly one projectile event');
  assert.equal(nm.out.filter(event => event[1] === 'p').length, 1);
  assert.equal(ownerDrawCount, 4, 'speed, two spread samples, and seed retain the existing draw count');
  assert.ok(controlPacket, 'the same-composition control publishes its owner projectile event');
  assert.equal(controlNm.out.filter(event => event[1] === 'p').length, 1);
  assert.equal(controlDrawCount, 4, 'both source and control consume speed, two signed-axis samples and seed');
  assert.equal(runner.spread, spread, 'the live HUD spread is the scalar supplied to the projectile path');
  // The S3 2024 Spinner study models separate signed horizontal and pitch
  // deviations, not a shared-radius circular cone (the removed baseline).
  const measuredYaw = Math.atan2(owner.vel.x, owner.vel.z) * 180 / Math.PI;
  const expectedYaw = spread * signedBiasSample(1 - 1e-12, .3);
  close(measuredYaw, expectedYaw, 1e-6);
  const expectedPitch = a.weapon.spreadPitchGround * signedBiasSample(.125, .4);
  const measuredPitch = Math.atan2(owner.vel.y, Math.hypot(owner.vel.x, owner.vel.z)) * 180 / Math.PI;
  close(measuredPitch, expectedPitch, 1e-6);
  assert.ok(expectedYaw > 0 && expectedPitch < 0,
    'independent sampled signed axes can point in opposite directions');

  assert.equal(owner.damage, a.weapon.damage);
  assert.equal(owner.life, 3);
  assert.equal(owner.straight, a.weapon.straightTime);
  assert.equal(owner.grav, a.weapon.referenceGravity);
  assert.equal(owner.drag, owner.fidelityMove.freeDrag * 60);
  const flightPhysics = p => ({
    type: p.type, damage: p.damage, life: p.life, straight: p.straight,
    radius: p.radius, grav: p.grav, drag: p.drag, freeDrag: p.fidelityMove.freeDrag,
  });
  assert.deepEqual(flightPhysics(owner), flightPhysics(controlOwner),
    'jump spread changes launch angles without retuning authoritative projectile physics');
  close(owner.vel.length(), controlOwner.vel.length(), 1e-8);
  assert.deepEqual(Array.from(owner.pos.toArray()), Array.from(controlOwner.pos.toArray()), 'both projectiles use the same native muzzle');
  assert.deepEqual({ charge: runner.charge, cooldown: runner.cooldown, ink: a.ink, streaming: runner.streaming }, before);
  assert.deepEqual({ charge: controlRunner.charge, cooldown: controlRunner.cooldown, ink: c.ink, streaming: controlRunner.streaming }, controlBefore);

  const packetVelocity = new THREE.Vector3(packet[8], packet[9], packet[10]);
  const packetStart = new THREE.Vector3(packet[5], packet[6], packet[7]);
  assert.ok(packetVelocity.equals(owner.vel), 'wire retains the owner velocity components without rounding');
  f.setRandom(() => 0.5);
  G.projectiles.ghostProjectile(a, packet);
  const ghost = G.projectiles.list.at(-1);
  assert.equal(ghost.ghost, true);
  assert.equal(ghost.damage, 0, 'remote copy is visual and cannot apply gameplay damage');
  assert.ok(ghost.vel.equals(packetVelocity));
  assert.ok(ghost.pos.equals(packetStart));
  assert.equal(nm.out.filter(event => event[1] === 'p').length, 1, 'remote reconstruction does not publish a duplicate shot');

  const controlPacketVelocity = new control.THREE.Vector3(controlPacket[8], controlPacket[9], controlPacket[10]);
  const controlPacketStart = new control.THREE.Vector3(controlPacket[5], controlPacket[6], controlPacket[7]);
  assert.ok(controlPacketVelocity.equals(controlOwner.vel), 'control wire velocity is the owner velocity without rounding');
  control.setRandom(() => 0.5);
  control.G.projectiles.ghostProjectile(c, controlPacket);
  const controlGhost = control.G.projectiles.list.at(-1);
  assert.equal(controlGhost.ghost, true);
  assert.equal(controlGhost.damage, 0, 'the control remote copy is visual and cannot apply gameplay damage');
  assert.ok(controlGhost.vel.equals(controlPacketVelocity));
  assert.ok(controlGhost.pos.equals(controlPacketStart));
  assert.equal(controlNm.out.filter(event => event[1] === 'p').length, 1,
    'the control remote reconstruction does not publish a duplicate shot');
});

test('zero-spread ground Splatling range probe preserves its native projectile and paint RNG sequence', async () => {
  const f = await fidelityFixture({ fidelity: true }), control = await fidelityFixture({ fidelity: true, jumpSpreadControl: true });
  const scenario = CASES.find(item => item.key === 'splatling-partial');
  const a = resetFidelity(f, scenario), c = resetFidelity(control, scenario);
  launchFidelity(f, a, scenario);
  launchFidelity(control, c, scenario);
  assert.equal(f.draws(), 4, 'the zero-spread probe retains speed, both Splatling spread samples, and seed draws');
  assert.equal(control.draws(), 4, 'the same-composition control retains the same projectile RNG sequence');
  finishFidelity(f, a);
  finishFidelity(control, c);
  assert.deepEqual(paintMetrics(f), paintMetrics(control),
    'the jump-only control preserves production paint metrics and every painted footprint cell');
  const paint = paintMetrics(f);
  assert.equal(f.draws(), 4, 'painting consumes no additional projectile RNG');
  assert.equal(control.draws(), 4, 'control painting consumes no additional projectile RNG');
  assert.deepEqual(structuredClone(f.paints), structuredClone(control.paints), 'paint time, source kind, centre, radius, seed and footprint inputs remain identical');
  assert.equal(f.paints.length, 1, 'one native ground impact');
  const impact = f.paints[0];
  assert.equal(impact.kind, 'source-shot');
  assert.equal(impact.footprint, 'ink-spatter-volley', 'native Splatling retains its released shot silhouette');
  assert.equal(impact.seed, 0.715884089237079, 'the original seeded impact sequence is retained');
  assert.equal(impact.cosmetic, false);
  assert.deepEqual(structuredClone(f.impacts), structuredClone(control.impacts), 'physical landing events retain time, position and order');
  assert.equal(f.impacts.length, 1);
  const landing = f.impacts[0];
  close(landing.time, 14/60); close(landing.pos[0], 0); close(landing.pos[1], 0);
  close(landing.pos[2], 14.12029442757538); // audited source speed-rate correction; see inkwave-spinner-kinematics-source-audit-2026-10-17
  const source = INK_PROFILES.splatling.paint;
  assert.deepEqual([source.widthMiddle,source.widthFar,source.middle,source.far,source.depthMinFall],
    [2.226,2.102,1.1,20,1.17], 'pinned Heavy Splatling source fields');
  const distance=Math.hypot(landing.pos[0],landing.pos[1]-1.05,landing.pos[2]-.3);
  const expectedRadius=source.widthMiddle+(source.widthFar-source.widthMiddle)*(distance-source.middle)/(source.far-source.middle);
  const expectedStretch=1.6*(source.depthMinFall-1);
  close(impact.radius, expectedRadius);
  close(impact.stretchAmt, expectedStretch);
  close(impact.center[0], landing.pos[0]); close(impact.center[1], landing.pos[1]+.005);
  close(impact.center[2], landing.pos[2]-.375*expectedRadius*expectedStretch);

  assert.deepEqual([...impact.stretch], [0, 0, 1]);
  // WidthHalf and DepthScale still own the physical envelope. The volley stamp
  // is SPATTER_VOLLEY_SCALE of it and this steep impact selects the drip mask.
  // Independently project each cell into that mask and interpolate its four
  // samples (not the runtime predicate or the packed GPU texels), retaining the
  // recorded seed's mirror direction and shape.
  const expectedCells = [], ellipseCells = []; let expectedArea = 0;
  assert.ok(impact.stretchAmt < INK_SPRAY_STRETCH);
  const word = Math.floor(Math.fround(impact.seed) * 65536), mirror = word % 2 ? -1 : 1;
  const row = (4 + Math.floor(word / 2) % 4) * INK_MASK_ACROSS;
  const mask = (i, j) => INK_MASK_VALUES[(row + j) * INK_MASK_ALONG + i];
  for (const face of f.G.paint.paintFaces) {
    assert.equal(face.wall, false);
    const radiusSquared = (impact.radius * SPATTER_VOLLEY_SCALE) ** 2 - (impact.center[1] - face.origin.y) ** 2;
    const surfaceRadius = Math.sqrt(radiusSquared);
    for (let j=0;j<face.nv;j++) for (let i=0;i<face.nu;i++) {
      const x=face.origin.x+(i+.5)*face.cu, z=face.origin.z+(j+.5)*face.cv;
      const dx=x-impact.center[0], dz=z-impact.center[2];
      const depth=1+(dz>0?impact.stretchAmt:.25*impact.stretchAmt);
      const point=[Math.round(x*1e6)/1e6,Math.round(z*1e6)/1e6];
      if (dx*dx+(dz/depth)**2 <= radiusSquared) ellipseCells.push(point);
      const along=dz/(surfaceRadius*depth), across=-dx/surfaceRadius*mirror;
      const u=(along/INK_MASK_REACH+1)*.5*(INK_MASK_ALONG-1), v=(across/INK_MASK_REACH+1)*.5*(INK_MASK_ACROSS-1);
      if (u<=0 || v<=0 || u>=INK_MASK_ALONG-1 || v>=INK_MASK_ACROSS-1) continue;
      const i0=Math.floor(u), j0=Math.floor(v), s=u-i0, t=v-j0;
      const value=(mask(i0,j0)*(1-s)+mask(i0+1,j0)*s)*(1-t)+(mask(i0,j0+1)*(1-s)+mask(i0+1,j0+1)*s)*t;
      if (value>127.5) {
        expectedCells.push(point);
        expectedArea += face.cu*face.cv;
      }
    }
  }
  assert.ok(expectedCells.length>0);
  assert.deepEqual(paint.cellsXZ, expectedCells, 'every scored cell follows the drip mask within the sourced width/depth envelope');
  assert.equal(paint.cells, expectedCells.length);
  assert.equal(paint.area, Math.round(expectedArea*1e6)/1e6);
  assert.equal(paint.bounds.maxZ, Math.max(...expectedCells.map(p=>p[1])));

  // Negative control: replay the exact same source event with only its profile
  // omitted. The actual production rasterizer must recover the old ellipse,
  // and that fallback must fail the scored-cell contract above.
  const fallback = await fidelityFixture({ fidelity: true });
  fallback.G.paint.splat(new fallback.THREE.Vector3(...impact.center),impact.radius*SPATTER_VOLLEY_SCALE,impact.team,{
    kind:impact.kind,seed:impact.seed,stretch:new fallback.THREE.Vector3(...impact.stretch),stretchAmt:impact.stretchAmt,
  });
  assert.deepEqual(paintMetrics(fallback).cellsXZ,ellipseCells,'omitting the footprint reproduces the original ellipse');
  assert.notDeepEqual(ellipseCells,expectedCells,'ellipse/source fallback must not satisfy the selected shot outline');
});
