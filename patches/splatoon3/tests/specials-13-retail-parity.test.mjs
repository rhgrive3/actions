import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { sourceSpecialActionRoute } from '../runtime/audio/extra-source-routes.mjs';
import { specialActionAudioEvent } from '../runtime/audio/kit-runtime.mjs';

const STEP = 1 / 60;
const EXTRA = `
  export { superChumpLandingPreview } from './patches/splatoon3/runtime/all-specials.mjs';
  export { activeSpecialGaugeState } from './patches/splatoon3/runtime/active-special-gauge.mjs';
  export { specialGaugeLocked, specialGaugeRemaining } from './patches/splatoon3/runtime/tacticooler-gauge.mjs';
  export { inkVacState } from './patches/splatoon3/runtime/kit-ink-vac.mjs';
`;

let sharedFixture = null;
async function getFixture() {
  if (!sharedFixture) {
    sharedFixture = await fixture({
      fullRuntime: true,
      productionComposition: true,
      realProjectiles: true,
      extraExports: EXTRA,
    });
  }
  const f = sharedFixture;
  f.G.projectiles.clear();
  f.G.projectiles.bombs = [];
  f.G.actors = [];
  f.G.time = 10;
  f.G.match = { playing: () => true };
  f.G.physics.los = () => true;
  f.G.physics.raycast = (origin, dir, len, hit) => {
    hit.hit = dir.y < 0 && origin.y >= 0;
    if (hit.hit) {
      hit.dist = origin.y / Math.max(1e-6, -dir.y);
      hit.point.set(origin.x, 0, origin.z);
      hit.normal.set(0, 1, 0);
    }
    return hit;
  };
  f.G.physics.segment = (from, to, h) => {
    h.hit = from.y >= 0 && to.y < 0;
    if (h.hit) {
      const t = from.y / (from.y - to.y);
      h.point.set(from.x + (to.x - from.x) * t, 0, from.z + (to.z - from.z) * t);
      h.normal.set(0, 1, 0);
      h.dist = from.distanceTo(h.point);
    }
    return h;
  };
  f.G.level = {
    waterY: -4,
    groundHeight: () => 0,
    faces: [],
  };
  return f;
}

function equip(f, actor, special) {
  actor.weapon = { ...actor.weapon, special, specialCost: 100 };
  actor.special = 100;
  actor.isLocal = true;
  actor.grounded = true;
  actor._resolve = () => {};
  actor.aimDir.set(0, 0, 1);
  actor.aimPoint.set(0, 1, 20);
  actor.yaw = 0;
  actor.aimYaw = 0;
  return actor;
}

test('1. Killer Wail: 160° cone, Ver.5.0.0 last-in-range fallback, 20F telegraph, duration, and non-spam audio routes', async () => {
  const f = await getFixture();
  assert.equal(f.SPECIALS.killerWail.duration, 292 / 60);
  assert.equal(sourceSpecialActionRoute('killerWail', 'telegraph'), 'source:Sp_MicroLaser_Bit_00');
  assert.equal(sourceSpecialActionRoute('killerWail', 'laserStart'), 'source:Sp_MicroLaser_Line_High_00');
  assert.equal(sourceSpecialActionRoute('killerWail', 'breakBit'), 'source:Sp_MicroLaser_BreakBit_00');
  assert.equal(specialActionAudioEvent('killerWail', 'laser'), null, '5F laser ticks do not spam audio');
  assert.equal(specialActionAudioEvent('killerWail', 'laserStart'), 'fire');

  const a = equip(f, f.make(), 'killerWail');
  const enemy = f.make();
  enemy.team = 1; enemy.nid = 42;
  // ~70° off-axis (within 160° cone = ±80°, outside old 0.94 ~20° cone)
  const rad = 70 * Math.PI / 180;
  enemy.pos.set(Math.sin(rad) * 15, 0, Math.cos(rad) * 15);
  f.G.actors = [a, enemy];

  const events = [];
  const off = f.on('all:special', e => { if (e.id === 'killerWail') events.push(e); });
  try {
    a._startSpecial();
    // Tick 10 frames while enemy is in 160° cone, then move enemy behind player before lock at 36F
    for (let i = 0; i < 10; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
    assert.equal(a._s3AllSpecialState.lastInRangeTarget, enemy, 'tracks enemy inside 160° cone');
    enemy.pos.set(0, 0, -15);
    for (let i = 10; i < 45; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
    const targetEv = events.find(e => e.action === 'target');
    assert.equal(targetEv?.targetNid, enemy.nid, 'falls back to last-in-range target on lock');
    assert.ok(events.some(e => e.action === 'telegraph'), 'emits telegraph during 20F warning window');
    assert.equal(events.some(e => e.action === 'laser'), false, 'zero laser damage during 20F telegraph');
    for (let i = 45; i < 60; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
    assert.equal(events.filter(e => e.action === 'laserStart' && e.index === 0).length, 1, 'emits laserStart once per pair');
    assert.ok(events.some(e => e.action === 'laser'), 'emits laser after 20F telegraph');
  } finally { off(); }
});

test('2. Booyah Bomb: intact armor blocks penetration, 30F+90F blast + Big Bubbler hook, ZR throw & foot paint', async () => {
  const f = await getFixture();
  const a = equip(f, f.make(), 'booyahBomb');
  const attacker = f.make(); attacker.team = 1;
  f.G.actors = [a, attacker];

  a._startSpecial();
  for (let i = 0; i < 32; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
  const hpBefore = a.hp;
  a.damage(200, attacker, 'shooter');
  assert.equal(a.hp, hpBefore, 'intact Booyah armor must not leak penetration damage');
  assert.equal(a._s3AllSpecialState.armorHP, 330);

  // Break armor with excess damage -> penetration only on break
  a.damage(600, attacker, 'shooter');
  assert.equal(a._s3AllSpecialState.armorHP, 0);
  assert.ok(a.hp < hpBefore, 'excess damage penetrates when armor breaks');

  // ZR (edges.fire) throw + paint beneath feet
  const a2 = equip(f, f.make(), 'booyahBomb');
  f.G.actors = [a2];
  const splats = [];
  const origSplat = f.G.paint.splat;
  f.G.paint.splat = (pos, r, ...rest) => { splats.push({ pos: pos.clone(), r }); return origSplat.call(f.G.paint, pos, r, ...rest); };
  const bubblerCalls = [];
  f.G.projectiles.damageBigBubblerFromArea = (...args) => bubblerCalls.push(args);
  try {
    a2._startSpecial();
    a2._s3AllSpecialState.charge = 1;
    a2.intent.fire = true;
    for (let i = 0; i < 15 && a2.specialActive; i++) { f.G.time += STEP; a2._updateSpecial(STEP); a2.intent.fire = false; }
    assert.equal(a2.specialActive, null, 'ZR throws fully charged Booyah Bomb');
    assert.ok(splats.some(s => Math.abs(s.r - 1.8) < 1e-6), 'paints 1.8 WU beneath feet on throw');

    const p = f.G.projectiles.list.find(x => x.s3AllSpecial === 'booyahBomb');
    f.G.projectiles._blastBurst(p, new f.THREE.Vector3(0, 0.08, 0), null);
    for (let i = 0; i < 35; i++) { f.G.time += STEP; f.G.projectiles.update(STEP); }
    assert.ok(bubblerCalls.some(c => c[4] === 'NiceBall' && c[3] === 3.3), 'calls damageBigBubblerFromArea during active blast');
  } finally {
    f.G.paint.splat = origSplat;
    delete f.G.projectiles.damageBigBubblerFromArea;
    f.G.projectiles.bombs = [];
  }
});

test('3. Crab Tank: 360° ball armor, overhead pilot exposure, 25F finish on break, active gauge, jump/land audio', async () => {
  const f = await getFixture();
  const a = equip(f, f.make(), 'crabTank');
  const rear = f.make(); rear.team = 1; rear.pos.set(0, 0, -5);
  const above = f.make(); above.team = 1; above.pos.set(0, 6, 0.5);
  f.G.actors = [a, rear, above];

  const events = [];
  const off = f.on('all:special', e => { if (e.id === 'crabTank') events.push(e); });
  try {
    a._startSpecial();
    assert.ok(f.activeSpecialGaugeState(a), 'crabTank tracked by active-special-gauge');

    // Ball mode: 360° armor
    a.intent.squid = true;
    f.G.time += STEP; a._updateSpecial(STEP);
    const hp0 = a.hp;
    a.damage(20, rear, 'shooter');
    assert.equal(a.hp, hp0, 'ball mode protects rear');
    a.damage(20, above, 'shooter');
    assert.equal(a.hp, hp0, 'ball mode protects overhead');

    // Walking mode: overhead exposure bypasses armor
    a.intent.squid = false;
    f.G.time += STEP; a._updateSpecial(STEP);
    a.damage(15, above, 'shooter');
    assert.equal(a.hp, hp0 - 15, 'high-ground overhead shot exposes pilot in walking mode');

    // Jump & land events
    a.grounded = true;
    a.intent.jump = true;
    f.G.time += STEP; a._updateSpecial(STEP);
    a.intent.jump = false;
    a.grounded = false;
    f.G.time += STEP; a._updateSpecial(STEP);
    const origInt = a._integrate; a._integrate = () => { a.grounded = true; };
    f.G.time += STEP; a._updateSpecial(STEP);
    a._integrate = origInt;
    assert.ok(events.some(e => e.action === 'jump'), 'emits crabTank:jump');
    assert.ok(events.some(e => e.action === 'land'), 'emits crabTank:land');

    // Armor break enters 25F finish instead of instant end
    const front = f.make(); front.team = 1; front.pos.set(0, 0, 5);
    a.damage(600, front, 'shooter');
    assert.equal(a._s3AllSpecialState.phase, 'finish', 'armor break enters 25F finish phase');
    assert.ok(a.specialActive, 'remains in finish phase before 25F elapses');
    for (let i = 0; i < 24; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
    assert.ok(a.specialActive, 'still in finish at 24F');
    f.G.time += STEP; a._updateSpecial(STEP);
    assert.equal(a.specialActive, null, 'ends after 25F armor-break end-lag');
  } finally { off(); }
});

test('4. Inkjet: 36F first shot, void recall, activate target origin, boost action, no fallback invuln', async () => {
  const f = await getFixture();
  const a = equip(f, f.make(), 'inkjet');
  a.pos.set(3, 0, 4);
  f.G.actors = [a];
  const events = [];
  const off = f.on('all:special', e => { if (e.id === 'inkjet') events.push(e); });
  try {
    a._startSpecial();
    const actEv = events.find(e => e.action === 'activate');
    assert.deepEqual([...actEv?.target], [3, 0, 4], 'activate passes state.origin as target');

    // First shot at 36F (0.6s), not 60F
    a.intent.fire = true;
    for (let i = 0; i < 35; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
    assert.equal(events.some(e => e.action === 'shot'), false, 'no shot before 36F');
    f.G.time += STEP; a._updateSpecial(STEP);
    assert.equal(events.filter(e => e.action === 'shot').length, 1, 'first shot fires at 36F');

    // Boost action on jump
    a.intent.jump = true;
    f.G.time += STEP; a._updateSpecial(STEP);
    assert.ok(events.some(e => e.action === 'boost'), 'emits boost on jump');

    // Over void & below waterY -> immediate recall without fallback invuln
    f.G.physics.raycast = (_o, _d, _l, h) => { h.hit = false; return h; };
    f.G.level.groundHeight = () => -Infinity;
    a.superJump = () => false; // force fallback returnToOrigin
    a.invuln = 0;
    a.pos.y = -5;
    f.G.time += STEP; a._updateSpecial(STEP);
    assert.equal(a.specialActive, null, 'forces void recall over water');
    assert.equal(a.invuln, 0, 'fallback returnToOrigin grants no post-landing invuln');
  } finally { off(); }
});

test('5. Triple Inkstrike: ZR throw, immediate gauge clear + 19F recovery, bomb erase & Big Bubbler hook', async () => {
  const f = await getFixture();
  assert.equal(sourceSpecialActionRoute('tripleInkstrike', 'land'), 'source:Sp_TripleTornado_Guide_00');
  const a = equip(f, f.make(), 'tripleInkstrike');
  f.G.actors = [a];
  a._startSpecial();
  // Wait 20F startup then throw 3 markers with ZR (edges.fire)
  for (let i = 0; i < 20; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
  for (let shot = 0; shot < 3; shot++) {
    a.intent.fire = true;
    f.G.time += STEP; a._updateSpecial(STEP);
    a.intent.fire = false;
    for (let i = 0; i < 32; i++) {
      f.G.time += STEP; a._updateSpecial(STEP);
      if (shot === 2 && a._s3AllSpecialState?.phase === 'recovery') break;
    }
  }
  assert.equal(a._s3AllSpecialState?.phase, 'recovery', '3rd throw enters 19F recovery');
  assert.equal(f.activeSpecialGaugeState(a), null, '3rd throw immediately ends active special gauge');
  for (let i = 0; i < 20 && a.specialActive; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
  assert.equal(a.specialActive, null, 'recovery ends after 19F');

  // Active tornado erases enemy bombs and calls damageBigBubblerFromArea
  const bubblerCalls = [];
  f.G.projectiles.damageBigBubblerFromArea = (...args) => bubblerCalls.push(args);
  const strike = f.G.projectiles._s3AllSpecialObjects.find(o => o.kind === 'marker');
  strike.phase = 'warning'; strike.vel = null; strike.pos.set(0, 0, 5); strike.landedAt = strike.age;
  f.G.projectiles.bombs = [{ team: 1, pos: new f.THREE.Vector3(0, 0.5, 5), prev: new f.THREE.Vector3(0, 0.5, 5), vel: new f.THREE.Vector3(0, 0, 0), age: 0, fuse: 10, beepT: 99, spin: { x: 0, y: 0 }, landed: true, body: { material: { emissiveIntensity: 0 } }, ring: { material: { opacity: 0 }, scale: { setScalar() {} } }, mesh: { position: new f.THREE.Vector3(), rotation: new f.THREE.Euler(), scale: { setScalar() {} }, material: { emissiveIntensity: 0 }, parent: { remove() {} }, traverse() {} } }];
  try {
    for (let i = 0; i < 85; i++) { f.G.time += STEP; f.G.projectiles.update(STEP); }
    assert.equal(f.G.projectiles.bombs.length, 0, 'tornado erases enemy sub bomb inside radius');
    assert.ok(bubblerCalls.some(c => c[4] === 'TripleTornado' && c[3] === 37.5), 'tornado damages Big Bubbler');
  } finally {
    delete f.G.projectiles.damageBigBubblerFromArea;
    f.G.projectiles.bombs = [];
  }
});

test('6. Kraken Royale: shot knockback scaling + ×3 on Tower, bomb defusal, 29F dash damage gate', async () => {
  const f = await getFixture();
  const a = equip(f, f.make(), 'krakenRoyale');
  const attacker = f.make(); attacker.team = 1; attacker.pos.set(0, 0, -5);
  f.G.actors = [a, attacker];

  a._startSpecial();
  for (let i = 0; i < 61; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
  assert.equal(a._s3AllSpecialState.phase, 'active');

  // Active knockback
  a.vel.set(0, 0, 0);
  assert.equal(a.damage(40, attacker, 'shooter'), false);
  const activeKb = a.vel.z;
  assert.ok(activeKb > 0, 'active Kraken receives horizontal shot knockback');

  // Tower ×3 multiplier
  a.vel.set(0, 0, 0);
  a._rankedOnTower = true;
  a.damage(40, attacker, 'shooter');
  assert.ok(Math.abs(a.vel.z - activeKb * 3) < 1e-6, 'on Tower knockback is 3x');
  a._rankedOnTower = false;

  // Charge knockback = 1/3
  a._s3AllSpecialState.phase = 'charge';
  a.vel.set(0, 0, 0);
  a.damage(40, attacker, 'shooter');
  assert.ok(Math.abs(a.vel.z - activeKb / 3) < 1e-6, 'charge Kraken knockback is 1/3');

  // Dash knockback = 0
  a._s3AllSpecialState.phase = 'dash';
  a.vel.set(0, 0, 0);
  a.damage(40, attacker, 'shooter');
  assert.equal(a.vel.z, 0, 'dash Kraken receives 0 knockback');

  // Bomb defusal while armor === true
  a._s3AllSpecialState.phase = 'active';
  f.G.projectiles.bombs = [{ team: 1, pos: new f.THREE.Vector3(a.pos.x + 0.5, a.pos.y, a.pos.z) }];
  f.G.time += STEP; a._updateSpecial(STEP);
  assert.equal(f.G.projectiles.bombs.length, 0, 'armored Kraken defuses overlapping enemy sub bomb');

  // Dash 120-dmg sweep gated to dashT < 29/60
  const victim = f.make(); victim.team = 1; victim.pos.set(0, 0, 2.75);
  f.G.actors = [a, victim];
  a._s3AllSpecialState.phase = 'dash';
  a._s3AllSpecialState.direction.set(0, 0, 1);
  a._s3AllSpecialState.dashT = 30 / 60;
  a._s3AllSpecialState.dashHits = new Set();
  const vHp = victim.hp;
  f.G.time += STEP; a._updateSpecial(STEP);
  assert.equal(victim.hp, vHp, 'dash sweep deals no 120 damage after 29F');
});

test('7. Reefslider: +0.6 blast center, 0.22 u/F airborne cap, startup rail paint, paintRadius 7.51', async () => {
  const f = await getFixture();
  const a0 = equip(f, f.make(), 'reefslider'); a0._startSpecial(); assert.equal(a0._s3AllSpecialState.paintRadius, 7.51); a0.reset();
  const a = equip(f, f.make(), 'reefslider');
  f.G.actors = [a];
  const splats = [];
  const origSplat = f.G.paint.splat;
  f.G.paint.splat = (pos, r, ...rest) => { splats.push({ pos: pos.clone(), r }); return origSplat.call(f.G.paint, pos, r, ...rest); };
  try {
    a._startSpecial();
    for (let i = 0; i < 38; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
    assert.ok(splats.length >= 6, 'paints extending rails during 38F startup');
    assert.equal(a._s3AllSpecialState.phase, 'dash');
    a._s3AllSpecialState.reefSpeedRaw = 0.405;
    a.grounded = false;
    f.G.time += STEP; a._updateSpecial(STEP);
    assert.ok(Math.hypot(a.vel.x, a.vel.z) <= 0.22 * 60 + 1e-4, 'airborne dash speed capped at 0.22 u/F');
  } finally {
    f.G.paint.splat = origSplat;
  }
});

test('8. Ultra Stamp: frontal blast guard, 2.2 WU swing paint, thrown stamp pierces enemies', async () => {
  const f = await getFixture();
  const a = equip(f, f.make(), 'ultraStamp');
  const enemy1 = f.make(); enemy1.team = 1; enemy1.pos.set(0, 0, 3);
  const enemy2 = f.make(); enemy2.team = 1; enemy2.pos.set(0, 0, 5);
  f.G.actors = [a, enemy1, enemy2];

  const splats = [];
  const origSplat = f.G.paint.splat;
  f.G.paint.splat = (pos, r, ...rest) => { splats.push(r); return origSplat.call(f.G.paint, pos, r, ...rest); };
  try {
    a._startSpecial();
    a.intent.fire = true;
    for (let i = 0; i < 48; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
    assert.ok(splats.some(r => Math.abs(r - 2.2) < 1e-6), 'stampSwing paints 2.2 WU');

    // Frontal blast blocked while grounded continuous swing
    const hpBefore = a.hp;
    const blastP = { owner: enemy1, team: 1, wid: 'blaster', type: 'blast', damage: 70, ghost: false };
    f.G.projectiles._blastBurst(blastP, new f.THREE.Vector3(a.pos.x, a.pos.y + 0.78, a.pos.z + 2.5), null);
    assert.equal(a.hp, hpBefore, 'frontal blast blocked by Ultra Stamp guard');

    // Throw stamp through two enemies: pierces both for 220 each without exploding on enemy1
    a.intent.fire = false; a.intent.sub = true;
    f.G.time += STEP; a._updateSpecial(STEP);
    a.intent.sub = false;
    for (let i = 0; i < 43; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
    const thrown = f.G.projectiles.list.find(p => p.s3AllSpecial === 'ultraStamp');
    assert.ok(thrown, 'thrown Ultra Stamp projectile spawned');
    enemy1.hp = 300; enemy2.hp = 300;
    enemy1.pos.set(thrown.pos.x, thrown.pos.y - 0.75, thrown.pos.z + 2);
    enemy2.pos.set(thrown.pos.x, thrown.pos.y - 0.75, thrown.pos.z + 4);
    thrown.vel.set(0, 0, 30);
    for (let i = 0; i < 12; i++) { f.G.time += STEP; f.G.projectiles.update(STEP); }
    assert.equal(enemy1.hp, 80, 'pierces first enemy for 220');
    assert.equal(enemy2.hp, 80, 'continues and pierces second enemy for 220');
  } finally {
    f.G.paint.splat = origSplat;
  }
});

test('9. Zipcaster: 6F hookStartup, action-specific 14F/15F/1F recovery, airborne origin from superJumpGround', async () => {
  const f = await getFixture();
  const a = equip(f, f.make(), 'zipcaster');
  a.grounded = false;
  a.pos.set(10, 5, 10);
  a.superJumpGround = new f.THREE.Vector3(2, 0, 3);
  f.G.actors = [a];
  a._startSpecial();
  assert.deepEqual([...a._s3AllSpecialState.origin.toArray()], [2, 0, 3], 'airborne activation copies superJumpGround');

  // Wall hook -> 6F startup -> hookFlight -> zip -> wallCling -> 1F wallJump
  f.G.physics.raycast = (origin, dir, _len, hit) => {
    hit.hit = true; hit.dist = 5;
    hit.point.copy(origin).addScaledVector(dir, 5);
    hit.normal.set(0, 0, -1);
    return hit;
  };
  a.intent.sub = true;
  f.G.time += STEP; a._updateSpecial(STEP);
  assert.equal(a._s3AllSpecialState.phase, 'hookStartup');
  a.intent.sub = false;
  for (let i = 0; i < 6; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
  assert.equal(a._s3AllSpecialState.phase, 'hookFlight', 'transitions to hookFlight after 6F startup');
  let guard = 0;
  while (a._s3AllSpecialState.phase !== 'hookWait' && guard++ < 60) { f.G.time += STEP; a._updateSpecial(STEP); }
  assert.equal(a._s3AllSpecialState.phase, 'hookWait');
  assert.equal(a._s3AllSpecialState.wallCling, true);
  // Wall jump allowed at 1F of hookWait
  a.intent.jump = true;
  f.G.time += STEP; a._updateSpecial(STEP);
  assert.equal(a._s3AllSpecialState.wallCling, false, 'wallJump allowed at 1F of hookWait');
  assert.equal(a._s3AllSpecialState.phase, 'ready');
});

test('10. Wave Breaker: pierces walls for deployables, calls Big Bubbler weakPointOnly, contact knockback', async () => {
  const f = await getFixture();
  const a = equip(f, f.make(), 'waveBreaker');
  const enemy = f.make(); enemy.team = 1; enemy.pos.set(0, 0, 0.5);
  f.G.actors = [a, enemy];
  f.G.physics.los = () => false; // wall between wave and deployable

  const bubblerCalls = [];
  f.G.projectiles.damageBigBubblerFromArea = (...args) => bubblerCalls.push(args);
  try {
    a._startSpecial();
    a.intent.sub = true; f.G.time += STEP; a._updateSpecial(STEP);
    a.intent.sub = false;
    for (let i = 0; i < 15 && a.specialActive; i++) { f.G.time += STEP; a._updateSpecial(STEP); }
    const dev = f.G.projectiles._s3AllSpecialObjects.find(o => o.kind === 'wave');
    dev.phase = 'active'; dev.vel = null; dev.pos.set(0, 0, 0); dev.landedAt = dev.age;

    // Contact knockback on 30-dmg touch
    enemy.vel.set(0, 0, 0);
    f.G.time += STEP; f.G.projectiles.update(STEP);
    assert.ok(enemy.vel.z > 0, '30-dmg device contact applies horizontal knockback');

    // Deployable behind wall takes 45 wave damage
    const enemyWave = { id: 'waveBreaker', kind: 'device', owner: enemy, team: 1, dead: false, hp: 200, pos: new f.THREE.Vector3(0, 0, 3) };
    f.G.projectiles._s3AllSpecialObjects.push(enemyWave);
    for (let i = 0; i < 120; i++) { f.G.time += STEP; f.G.projectiles.update(STEP); }
    assert.ok(enemyWave.hp < 200, 'wave damages enemy deployable through walls');
    assert.ok(bubblerCalls.some(c => c[4] === 'ShockSonar_Wave' && c[5]?.weakPointOnly === true), 'wave calls damageBigBubblerFromArea with weakPointOnly');
  } finally {
    delete f.G.projectiles.damageBigBubblerFromArea;
    f.G.projectiles.bombs = [];
  }
});

test('11. Super Chump: flight invulnerability, 2.8 WU landing paint, 48F stagger, interior+perimeter oval', async () => {
  const f = await getFixture();
  const a = equip(f, f.make(), 'superChump');
  const enemy = f.make(); enemy.team = 1;
  f.G.actors = [a, enemy];

  a._startSpecial();
  const preview = f.superChumpLandingPreview(f, a);
  assert.equal(preview.positions.length, 12);
  const radii = preview.positions.map(p => Math.hypot(p.x - preview.target.x, p.z - preview.target.z));
  assert.ok(Math.min(...radii) < 9 && Math.max(...radii) > 10, 'scatter includes both interior and perimeter points');

  const splats = [];
  const origSplat = f.G.paint.splat;
  f.G.paint.splat = (pos, r, ...rest) => { splats.push(r); return origSplat.call(f.G.paint, pos, r, ...rest); };
  try {
    a.intent.fire = true;
    for (let i = 0; i < 15 && a.specialActive; i++) { f.G.time += STEP; a._updateSpecial(STEP); a.intent.fire = false; }
    const decoys = f.G.projectiles._s3AllSpecialObjects.filter(o => o.kind === 'decoy');
    assert.equal(decoys.length, 12);
    assert.ok(Math.abs(decoys[11].launchDelay - 48 / 60) < 1e-6, 'staggers launches over 48F');

    // Airborne decoy in flight is invulnerable to shots & blasts
    const d0 = decoys[0];
    assert.equal(d0.phase, 'flight');
    const shot = { owner: enemy, team: 1, prev: d0.pos.clone().add(new f.THREE.Vector3(0, 0, -2)), pos: d0.pos.clone().add(new f.THREE.Vector3(0, 0, 2)), damage: 100 };
    assert.equal(f.G.projectiles.kitDefenseCandidate(shot), null, 'airborne decoy invulnerable to shots');
    f.G.projectiles.s3DamageSpecialObjects(enemy, d0.pos, 5, () => 100, 'blaster');
    assert.equal(d0.hp, 60, 'airborne decoy invulnerable to blast/radius damage');

    // Wait for landing -> 2.8 WU landing paint & becomes vulnerable
    for (let i = 0; i < 115; i++) { f.G.time += STEP; f.G.projectiles.update(STEP); }
    assert.equal(d0.phase, 'active');
    assert.ok(splats.some(r => Math.abs(r - 2.8) < 1e-6), 'paints 2.8 WU on landing');
  } finally {
    f.G.paint.splat = origSplat;
  }
});

test('12. Splattercolor Screen: non-local/bot debuff + revealedUntil, 5.0s ramp, Ink Vac vortex interaction', async () => {
  const f = await getFixture();
  const owner = equip(f, f.make(), 'splattercolorScreen');
  const bot = f.make(); bot.team = 1; bot.isLocal = false; bot.isBot = true;
  f.G.actors = [owner, bot];

  owner._startSpecial();
  owner.intent.sub = true; f.G.time += STEP; owner._updateSpecial(STEP);
  owner.intent.sub = false;
  for (let i = 0; i < 15 && owner.specialActive; i++) { f.G.time += STEP; owner._updateSpecial(STEP); }
  const screen = f.G.projectiles._s3AllSpecialObjects.find(o => o.kind === 'screen');
  screen.phase = 'active'; screen.vel = null; screen.pos.set(0, 0, 2); screen.landedAt = screen.age;

  // Bot crosses screen -> gets splattercolorUntil, splattercolorMarkUntil, and revealedUntil[owner.team]
  bot.pos.set(0, 0, 2);
  f.G.time += STEP; f.G.projectiles.update(STEP);
  assert.ok(bot.s3?.splattercolorUntil > f.G.time, 'bot receives splattercolorUntil');
  assert.ok(bot.s3?.splattercolorMarkUntil > f.G.time, 'bot receives splattercolorMarkUntil');
  assert.ok(bot.s3?.revealedUntil?.[owner.team] > f.G.time, 'bot receives revealedUntil[o.team]');

  // Enemy Ink Vac vortex credits charge and shields allied victim from 40 HP contact damage
  const vacOwner = equip(f, f.make(), 'inkVac');
  vacOwner.team = 1; vacOwner.pos.set(0, 0, 5); vacOwner.aimDir.set(0, 0, -1); vacOwner.aimPoint.set(0, 1, 0);
  f.G.actors = [owner, vacOwner];
  vacOwner._startSpecial();
  const vs = f.inkVacState(vacOwner);
  assert.ok(vs && vs.phase === 'inhale');
  const charge0 = vs.charge || 0;
  vacOwner.pos.set(0, 0, 2);
  const vacHp = vacOwner.hp;
  for (let i = 0; i < 10; i++) { f.G.time += STEP; f.G.projectiles.update(STEP); }
  assert.ok(vs.charge > charge0, 'enemy Ink Vac intersecting screen slowly credits charge');
  assert.equal(vacOwner.hp, vacHp, 'Ink Vac shields against 40 HP screen contact damage');
  assert.ok(vacOwner.s3?.splattercolorUntil > f.G.time, 'still applies splattercolorUntil while shielded');
});

test('13. Tenta Missiles: 600F gauge lock starts when firing commits, not while aiming', async () => {
  const f = await getFixture();
  const a = equip(f, f.make(), 'tentaMissiles');
  const enemy = f.make(); enemy.team = 1; enemy.pos.set(0, 0, 15);
  f.G.actors = [a, enemy];
  a._startSpecial();
  assert.equal(f.specialGaugeLocked(a), false, 'not locked during aiming');
  a.intent.fire = true;
  f.G.time += STEP; a._updateSpecial(STEP);
  assert.equal(f.specialGaugeLocked(a), true, '600F lock starts at firing commit');
  assert.ok(f.specialGaugeRemaining(a) > 9.9, 'full 600F (10s) duration begins at firing');
});
