import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { makePaintWorld } from './paint-authority-fixture.mjs';

const extraExports = `
export { submitSplashDropVolumes, submitInkVolume } from './patches/local-quality/ink-volume/recipes.mjs';
export { hissenVolumeFallback } from './patches/splatoon3/runtime/projectile-visuals.mjs';
export { appendSourcedSplashVisuals } from './patches/splatoon3/runtime/projectile-presentation.mjs';
`;

function aimFromYawPitch(yawDeg, pitchDeg, out) {
  const y = yawDeg * Math.PI / 180, p = pitchDeg * Math.PI / 180;
  const cp = Math.cos(p);
  return out.set(Math.sin(y) * cp, Math.sin(p), Math.cos(y) * cp).normalize();
}

test('Dread Wringer second slosh (Unit 1) aims along live camera direction at its 8F release', async () => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true, vmMathRandom: () => 0.5 });
  const { G } = f;
  G.physics.segment = (_a, _b, h) => { h.hit = false; return h; };
  const netRecorded = [];
  G.netm = { recProj: p => netRecorded.push({ unit: p.catalog?.descriptor?.unit, index: p.catalog?.index, vx: p.vel.x, vy: p.vel.y, vz: p.vel.z }) };

  const a = f.make('s3-slosher-double');
  a.form = 'kid'; a.ink = 100; a.pos.set(0, 2, 0); a.grounded = true;
  aimFromYawPitch(0, 0, a.aimDir);
  a.aimPoint.set(0, 3.05, 50);
  a.intent.fire = true;

  // Advance until Unit 0 emits (SwingLiftFrame = 16).
  for (let i = 0; i < 30 && G.projectiles.list.length === 0; i++) {
    f.tick(a);
    G.projectiles.update(1 / 60);
  }
  a.intent.fire = false;
  const unit0 = G.projectiles.list.filter(p => p.catalog?.descriptor?.unit === 0);
  const unit1 = G.projectiles.list.filter(p => p.catalog?.descriptor?.unit === 1);
  assert.equal(unit0.length, 8, 'Unit 0 has 8 projectiles');
  assert.equal(unit1.length, 8, 'Unit 1 has 8 projectiles');

  // Sweep camera 45 deg right and +10 deg up during the 8-frame gap before Unit 1 releases.
  a.aimYaw = 45 * Math.PI / 180;
  a.aimPitch = 10 * Math.PI / 180;
  aimFromYawPitch(45, 10, a.aimDir);
  a.yaw = a.aimYaw;

  const u0BirthYaw = Math.atan2(unit0[0].vel.x, unit0[0].vel.z) * 180 / Math.PI;
  assert.ok(Math.abs(u0BirthYaw) < 1, `Unit 0 head should launch straight ahead (got ${u0BirthYaw.toFixed(2)} deg)`);

  // Step 16 frames so all Unit 1 globs (delay 8..15F) release.
  const unit1ReleasedYaw = [];
  const seen = new Set();
  for (let i = 0; i < 20; i++) {
    f.tick(a);
    G.projectiles.update(1 / 60);
    for (const p of unit1) {
      if (!seen.has(p) && !p.catalog?.birthPending) {
        seen.add(p);
        unit1ReleasedYaw.push(Math.atan2(p.vel.x, p.vel.z) * 180 / Math.PI);
      }
    }
  }

  assert.equal(unit1ReleasedYaw.length, 8, 'all 8 Unit 1 globs released');
  for (const deg of unit1ReleasedYaw) {
    assert.ok(Math.abs(deg - 45) < 6, `Unit 1 glob should follow swept 45 deg yaw (got ${deg.toFixed(2)} deg)`);
  }
  // Network packet velocity for Unit 1 head must also carry the swept 45 deg heading.
  const netU1Head = netRecorded.find(e => e.unit === 1 && e.index === 0);
  assert.ok(netU1Head, 'Unit 1 head recorded for network sync');
  const netYaw = Math.atan2(netU1Head.vx, netU1Head.vz) * 180 / Math.PI;
  assert.ok(Math.abs(netYaw - 45) < 1, `Unit 1 network packet yaw should be ~45 deg (got ${netYaw.toFixed(2)} deg)`);
});

test('Dread Wringer stationary swing keeps Unit 0 and Unit 1 aligned straight ahead', async () => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true, vmMathRandom: () => 0.5 });
  const { G } = f;
  G.physics.segment = (_a, _b, h) => { h.hit = false; return h; };

  const a = f.make('s3-slosher-double');
  a.form = 'kid'; a.ink = 100; a.pos.set(0, 2, 0); a.grounded = true;
  aimFromYawPitch(0, 0, a.aimDir);
  a.aimPoint.set(0, 3.05, 50);
  a.intent.fire = true;
  for (let i = 0; i < 30 && G.projectiles.list.length === 0; i++) {
    f.tick(a);
    G.projectiles.update(1 / 60);
  }
  a.intent.fire = false;
  const unit1Head = G.projectiles.list.find(p => p.catalog?.descriptor?.unit === 1 && p.catalog?.index === 0);
  assert.ok(unit1Head);
  for (let i = 0; i < 15 && unit1Head.catalog?.birthPending; i++) {
    f.tick(a);
    G.projectiles.update(1 / 60);
  }
  const yawDeg = Math.atan2(unit1Head.vel.x, unit1Head.vel.z) * 180 / Math.PI;
  assert.ok(Math.abs(yawDeg) < 1, `Stationary Unit 1 head should stay straight ahead (got ${yawDeg.toFixed(2)} deg)`);
});

test('Dread Wringer intermediate paint-only drop still paints the floor but renders no bead or volume proxy', async () => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true, vmMathRandom: () => 0.5, extraExports });
  const { paint } = makePaintWorld(f);
  const { G, THREE } = f;
  const a = f.make('s3-slosher-double');
  a.form = 'kid'; a.ink = 100; a.pos.set(0, 0, 0); a.grounded = true;
  aimFromYawPitch(0, 0, a.aimDir);
  a.aimPoint.set(0, 1.05, 50);
  a.intent.fire = true;

  let sawDrop = false;
  let volumeDrawn = 0;
  let beadDrawn = 0;
  const fakeEngine = { assets: new Map([['projectile:slosher:slosher', {}]]), metrics: { active: 0 }, submitComposite: () => true };
  const mesh = { setMatrixAt: () => {}, setColorAt: () => {} };

  for (let i = 0; i < 90; i++) {
    f.tick(a);
    G.projectiles.update(1 / 60);
    if (G.projectiles.list.length > 0) a.intent.fire = false;
    const drops = G.projectiles._s3SplashDrops || [];
    if (drops.some(d => d.sourceActor === 'WeaponSlosherDouble')) {
      sawDrop = true;
      volumeDrawn += f.submitSplashDropVolumes(fakeEngine, G.projectiles);
      beadDrawn += f.appendSourcedSplashVisuals(
        G.projectiles, mesh, new Float32Array(48 * 4), new Float32Array(48 * 4), new Float32Array(48 * 2),
        0, 48, new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(0, 0, 1)
      );
    }
  }

  assert.equal(sawDrop, true, 'Dread Wringer Unit 1 still spawns its physical paint-only intermediate drop');
  assert.equal(volumeDrawn, 0, 'Dread Wringer paint-only drop must not emit a volume proxy');
  assert.equal(beadDrawn, 0, 'Dread Wringer paint-only drop must not emit a falling bead');
  assert.ok((G.projectiles._s3SplashLandings?.length || 0) > 0, 'intermediate drop still lands and paints');
  assert.ok(paint.counts[0] > 0, 'floor paint is retained');
});

test('Dread Wringer Unit 1 updates _inkVolumeDirection on swept release and never falls back to legacy blobs on volume budget overflow', async () => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true, vmMathRandom: () => 0.5, extraExports });
  const { G, THREE } = f;
  G.physics.segment = (_a, _b, h) => { h.hit = false; return h; };

  const a = f.make('s3-slosher-double');
  a.form = 'kid'; a.ink = 100; a.pos.set(0, 2, 0); a.grounded = true;
  aimFromYawPitch(0, 0, a.aimDir);
  a.aimPoint.set(0, 3.05, 50);
  a.intent.fire = true;

  for (let i = 0; i < 30 && G.projectiles.list.length === 0; i++) {
    f.tick(a);
    G.projectiles.update(1 / 60);
  }
  a.intent.fire = false;
  const unit1 = G.projectiles.list.filter(p => p.catalog?.descriptor?.unit === 1);
  assert.equal(unit1.length, 8);

  // Seed _inkVolumeDirection as the volume renderer would before Unit 1 releases
  for (const p of unit1) p._inkVolumeDirection = p.vel.clone();

  // Sweep camera 45 deg right during the 8F release gap
  a.aimYaw = 45 * Math.PI / 180;
  a.aimPitch = 10 * Math.PI / 180;
  aimFromYawPitch(45, 10, a.aimDir);
  a.yaw = a.aimYaw;

  for (let i = 0; i < 20; i++) {
    f.tick(a);
    G.projectiles.update(1 / 60);
  }

  for (const p of unit1) {
    const dirYaw = Math.atan2(p._inkVolumeDirection.x, p._inkVolumeDirection.z) * 180 / Math.PI;
    assert.ok(Math.abs(dirYaw - 45) < 6, `Unit 1 _inkVolumeDirection should track swept 45 deg velocity (got ${dirYaw.toFixed(2)} deg)`);
    assert.equal(f.hissenVolumeFallback(p), true, 'Dread Wringer uses hissen-fallback volume on crowded frames');
  }

  // Simulate primary roller volume budget exhaustion -> falls back to hissen-fallback; even if that fails, returns true (never spills to legacy blobs)
  const calls = [];
  const fakeEngine = {
    assets: new Map([['roller', {}], ['hissen-fallback', {}]]),
    metrics: { active: 0, fallback: 0, fallbackDropped: 0 },
    submitComposite: (_p, parts) => { const k = parts[0].name; calls.push(k); return k === 'hissen-fallback'; },
  };
  const head = unit1[0];
  head._inkVolumeRecipe = 'slosher';
  assert.equal(f.submitInkVolume(fakeEngine, head), true);
  assert.deepEqual(calls, ['roller', 'hissen-fallback']);

  const hardOverflowEngine = {
    assets: new Map([['roller', {}], ['hissen-fallback', {}]]),
    metrics: { active: 0, fallback: 0, fallbackDropped: 0 },
    submitComposite: () => false,
  };
  assert.equal(f.submitInkVolume(hardOverflowEngine, head), true, 'must suppress legacy blob fallback even under hard budget overflow');
});
