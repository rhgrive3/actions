// Range session rules against the REAL Actor with the production gameplay patches installed (one vm realm).
// What is pinned here: targets are ordinary Actors (team Bravo) damaged by Actor.damage; the session only reads events;
// the training-only rules (re-inflate in place, endurance, rail speed = live run speed, travel, resupply) are exact.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeRealm, rangeWorld } from './harness.mjs';
import { MAIN_WEAPON_CATALOG } from '../../splatoon3/runtime/main-weapon-catalog-data.mjs';
import { ALTERNATE_WEAPON_KITS } from '../../splatoon3/runtime/alternate-weapon-kits-data.mjs';

// #1651 adds one native scope outside the pinned 65+95 catalog; training
// retains its separate support kit and one physical hub pad per weapon class.
function assertRangeRoster(ids, weapons) {
  const canonical = [...MAIN_WEAPON_CATALOG.records.map(r => r.id), ...ALTERNATE_WEAPON_KITS.map(r => r.id)];
  assert.equal(canonical.length, 160);
  assert.equal(new Set(canonical).size, 160);
  const expected = [...canonical, 'charger_scope', 'support'];
  assert.equal(ids.length, 162);
  assert.deepEqual([...ids].sort(), expected.sort(), 'exact original160 plus native scope and training support');
  assert.equal(weapons.charger_scope?.id, 'charger_scope');
  assert.equal(weapons.charger_scope?.kind, 'charger');
  assert.equal(weapons.charger_scope?.scoped, true);
}

test('range roster rejects missing legacy mains, missing scope and unknown replacements', () => {
  const expected = [...MAIN_WEAPON_CATALOG.records.map(r => r.id), ...ALTERNATE_WEAPON_KITS.map(r => r.id), 'charger_scope', 'support'];
  const weapons = {charger_scope:{id:'charger_scope',kind:'charger',scoped:true}};
  assertRangeRoster(expected, weapons);
  for (const id of ['blaster', 'charger_scope']) assert.throws(() => assertRangeRoster(expected.filter(x => x !== id), weapons));
  assert.throws(() => assertRangeRoster(expected.map(x => x === 'blaster' ? 'unknown-main' : x), weapons));
  assert.throws(() => assertRangeRoster(expected, {charger_scope:{id:'charger_scope',kind:'charger',scoped:false}}));
});

async function world({ productionComposition = false } = {}) {
  const R = await rangeRealm({ productionComposition });
  const { G, Actor, Character, RangeSession, THREE } = R;
  const { splats } = rangeWorld(R);
  const local = new Actor({ team: 0, name: 'tester', weapon: 'shooter', isLocal: true, CharacterClass: Character, style: { hair: 0, skin: 0, outfit: 0, eyes: 0 } });
  local.character.actor = local;
  const m = { actors: [local], local, state: 'playing', paused: false, canRespawn: () => true, opts: { range: true } };
  G.actors = m.actors; G.match = m; G.local = local;
  local.spawnAt(new THREE.Vector3(...R.ZONES.SPAWN), 0);
  const s = new RangeSession(m, { headless: true });
  m.range = s;
  // install.mjs routes the game's events to the session; the harness does the same
  const offs = [R.on('damage', (e) => G.match?.range?.onDamage(e)), R.on('splatted', (e) => G.match?.range?.onSplatted(e))];
  const tick = (n = 1) => { for (let i = 0; i < n; i++) { G.time += 1 / 60; for (const a of m.actors) a.update(1 / 60); s.update(1 / 60); } };
  return { R, G, s, m, local, tick, splats, done: () => offs.forEach((u) => u()) };
}

test('targets are real Bravo actors on their plinths, facing their stand marks', async () => {
  const w = await world();
  try {
    const { s, R, tick } = w;
    tick(30);
    assert.equal(s.targets.length, R.ZONES.GALLERY_TARGETS.length + 2 + R.ZONES.SPECIAL_TARGETS.length);
    for (const a of s.targets) {
      assert.ok(a instanceof R.Actor);
      assert.equal(a.team, 1); assert.equal(a.isBot, false); assert.equal(a.bot, undefined);
      assert.ok(w.m.actors.includes(a));
    }
    const g = s.targets.filter((a) => a.rangeTarget.zone === 'gallery');
    for (const a of g) {
      assert.ok(Math.abs(a.pos.x - a.rangeTarget.x) < 1e-9 && Math.abs(a.pos.z - a.rangeTarget.z) < 1e-9);
      assert.ok(Math.abs(a.pos.y - 0.02) < 1e-6, 'standing on the plinth');
      assert.ok(Math.abs(a.yaw - Math.PI) < 1e-9 || Math.abs(a.yaw + Math.PI) < 1e-9, 'facing the firing line (−Z)');
    }
  } finally { w.done(); }
});

test('damage comes from Actor.damage untouched: shots to splat, combo, time-to-splat, re-inflate in place', async () => {
  const w = await world();
  try {
    const { s, local, tick, R } = w;
    tick(10);
    const t = s.targets.find((a) => a.rangeTarget.zone === 'gallery' && a.rangeTarget.z === 15);
    local.pos.set(t.pos.x, 0, 3);
    const hp0 = t.hp;
    assert.equal(hp0, R.PLAYER.hp);
    let hits = 0;
    while (t.alive && hits < 20) { t.damage(R.WEAPONS.shooter.damage, local, 'shooter'); hits++; tick(6); }
    assert.equal(hits, Math.ceil(R.PLAYER.hp / R.WEAPONS.shooter.damage), 'hits to splat = ceil(hp / damage)');
    assert.equal(t.rangeTarget.combo.hits, hits);
    assert.ok(Math.abs(t.rangeTarget.combo.total - hits * R.WEAPONS.shooter.damage) < 1e-9);
    assert.ok(t.rangeTarget.combo.done);
    assert.ok(Math.abs(t.rangeTarget.combo.splatT - (hits - 1) * 6 / 60) < 1e-6, 'time from first hit to splat');
    assert.ok(Math.abs(s.last.dist - 12) < 1e-9, 'horizontal distance shooter → target');
    tick(Math.round(60 * 2.0) - 6 - 2);   // (the loop already ran 6 ticks after the splat)
    assert.equal(t.alive, false, 'still popped just before the re-inflate time');
    tick(4);
    assert.equal(t.alive, true);
    assert.equal(t.hp, R.PLAYER.hp);
    assert.equal(t.invuln, 0, 'no spawn shield on a target');
    assert.ok(Math.abs(t.pos.x - t.rangeTarget.x) < 1e-9 && Math.abs(t.pos.z - t.rangeTarget.z) < 1e-9, 're-inflated where it stood');
    assert.ok(t.rangeTarget.combo.done && t.rangeTarget.combo.hits === hits, 'the finished combo stays readable after the re-inflate');
  } finally { w.done(); }
});

test('endurance targets report damage and never pop', async () => {
  const w = await world();
  try {
    const { s, local, tick } = w;
    const e = s.targets.find((a) => a.rangeTarget.kind === 'endurance');
    for (let i = 0; i < 10; i++) { e.damage(180, local, 'slam'); tick(1); }
    assert.equal(e.alive, true);
    assert.ok(e.rangeTarget.combo.total >= 1800 - 1e-9);
  } finally { w.done(); }
});

test('rail target: peak speed is the live PLAYER.runSpeed (patched profile), stops when moving targets are off', async () => {
  const w = await world();
  try {
    const { s, tick, R } = w;
    const r = s.targets.find((a) => a.rangeTarget.kind === 'rail');
    let peak = 0, minX = 1e9, maxX = -1e9;
    for (let i = 0; i < 600; i++) { tick(1); peak = Math.max(peak, Math.abs(r.vel.x)); minX = Math.min(minX, r.pos.x); maxX = Math.max(maxX, r.pos.x); }
    assert.equal(R.PLAYER.runSpeed, R.profile.player.runSpeed, 'patched run speed in effect');
    assert.ok(Math.abs(peak - R.PLAYER.runSpeed) < 0.02, `peak ${peak} vs run ${R.PLAYER.runSpeed}`);
    assert.ok(minX >= R.ZONES.DODGE_RAIL.x[0] - 1e-6 && maxX <= R.ZONES.DODGE_RAIL.x[1] + 1e-6, 'stays on its rail');
    s.setMovingTargets(false);
    const x0 = r.pos.x; tick(60);
    assert.equal(r.pos.x, x0); assert.equal(r.vel.x, 0);
  } finally { w.done(); }
});

test('travel, resupply, weapon switch, reset targets', async () => {
  const w = await world();
  try {
    const { s, local, tick, R } = w;
    for (const tp of R.ZONES.TRAVEL) {
      s.travel(tp.id);
      assert.ok(Math.abs(local.pos.x - tp.pos[0]) < 1e-9 && Math.abs(local.pos.z - tp.pos[2]) < 1e-9, tp.id);
      assert.equal(local.yaw, tp.yaw);
      tick(20);
      assert.ok(Math.abs(local.pos.y - tp.pos[1]) < 0.06, `${tp.id} lands on its floor (${local.pos.y})`);
    }
    local.ink = 3; local.special = 0;
    s.resupply();
    assert.equal(local.ink, R.PLAYER.inkMax); assert.equal(local.special, local.specialCost());
    s.setWeapon('charger');
    assert.equal(local.weaponId, 'charger'); assert.equal(local.weapon.kind, 'charger');
    const t = s.targets[0]; t.damage(500, local, 'x');
    assert.equal(t.alive, true, 'lethal damage is pending on its admission tick');
    tick(1); assert.equal(t.alive, false, 'Practice Range target splats on the next fixed tick');
    s.resetTargets();
    assert.ok(s.targets.every((a) => a.alive && a.hp >= R.PLAYER.hp));
  } finally { w.done(); }
});

test('ink course paints only the swim course floor (and never the island)', async () => {
  const w = await world();
  try {
    const { s, splats, R } = w;
    splats.length = 0;
    s.inkCourse();
    assert.ok(splats.length > 200);
    const [x0, x1, z0, z1] = R.ZONES.ZONES.squid.rect, I = R.ZONES.SWIM.island;
    for (const [x, , z, , team] of splats) {
      assert.ok(x >= x0 && x <= x1 && z >= z0 && z <= z1);
      assert.ok(!(x > I.x[0] + 0.01 && x < I.x[1] - 0.01 && z > I.z[0] + 0.01 && z < I.z[1] - 0.01), 'not on the island');
      assert.equal(team, 0);
    }
  } finally { w.done(); }
});

test('catalog expansion keeps hub pads separate and every main switchable', async () => {
  const w = await world();
  try {
    const { s, local, R } = w;
    const pads = s.pads.defs.filter(p => p.kind === 'weapon');
    assert.equal(s.pads.defs.length, 18);
    assert.equal(pads.length, 11);
    assert.deepEqual(Array.from(pads, p => p.weapon), ['shooter', 'roller', 'charger', 'slosher', 'splatling', 'dualies', 's3-shelter-normal', 'blaster', 's3-brush-normal', 's3-stringer-normal', 's3-saber-normal']);
    for (let i = 0; i < pads.length; i++) {
      for (const other of pads.slice(i + 1)) {
        assert.ok(Math.hypot(pads[i].x - other.x, pads[i].z - other.z) >= 2 * R.ZONES.PAD_R, 'no overlapping activation regions');
      }
      local.pos.set(pads[i].x, 0.05, pads[i].z);
      local.alive = true; local.superJumpState = null;
      s._updatePads(R.ZONES.PAD_DWELL + 1 / 60);
      assert.equal(local.weaponId, pads[i].weapon, 'each physical pad admits its own weapon');
    }
    const ids = Object.keys(R.WEAPONS);
    // Keep all 65 pinned mains, their 95 separately selectable sourced kits,
    // and the optional INKWAVE training support kit. Variants must not silently
    // displace their playable base main or masquerade as a training-only ID.
    const catalogIds = new Set(MAIN_WEAPON_CATALOG.records.map(record => record.id));
    const alternateIds = new Set(ALTERNATE_WEAPON_KITS.map(kit => kit.id));
    assert.equal(catalogIds.size, 65);
    assert.equal(alternateIds.size, 95);
    assertRangeRoster(ids, R.WEAPONS);
    assert.deepEqual(ids.filter(id => !catalogIds.has(id) && !alternateIds.has(id)).sort(), ['charger_scope', 'support']);
    for (const id of catalogIds) assert.ok(ids.includes(id), 'missing sourced main: ' + id);
    for (const kit of ALTERNATE_WEAPON_KITS) {
      assert.ok(ids.includes(kit.id), 'missing sourced alternate: ' + kit.main);
      assert.equal(R.WEAPONS[kit.id].variantOf, kit.baseId, kit.main + ' base');
      assert.equal(R.WEAPONS[kit.id].sub, kit.sub, kit.main + ' sub');
      assert.equal(R.WEAPONS[kit.id].special, kit.special, kit.main + ' special');
      assert.equal(R.WEAPONS[kit.id].specialCost, kit.specialCost, kit.main + ' cost');
    }
    for (const id of ids) {
      s.setWeapon(id);
      assert.equal(local.weaponId, id, id);
      assert.equal(local.ink, R.PLAYER.inkMax);
      assert.equal(local.special, 0);
      // Gear creates an actor-local weapon copy, isolating equipment bonuses
      // from the shared catalog. Verify both isolation and the pinned identity.
      const base = R.WEAPONS[id];
      assert.notStrictEqual(local.weapon, base, id + ': actor-local weapon');
      assert.equal(local.weapon.id, base.id, id + ': main identity');
      assert.equal(local.weapon.kind, base.kind, id + ': action family');
      assert.equal(local.weapon.sourceMainActor, base.sourceMainActor, id + ': pinned actor source');
      assert.equal(local.weapon.sub, base.sub, id + ': kit sub');
      assert.equal(local.weapon.special, base.special, id + ': kit special');
      assert.equal(local.weapon.range, base.range, id + ': unmodified base range');
      if (base.catalogRecord)
        assert.strictEqual(local.weapon.catalogRecord, base.catalogRecord, id + ': sourced catalog record');
    }
  } finally { w.done(); }
});

test('sparring water deaths keep native credit and never produce a weapon TTK', async () => {
  const w = await world({ productionComposition: true });
  try {
    const { R, s, local, tick } = w;
    w.m.opts.CharacterClass = R.Character;
    s.m.opts.CharacterClass = R.Character;
    s.sparring = new R.SparringBots(s);
    const bot = s.sparring.spawn({ behavior: 'move', weapon: 'shooter' });
    const fall = () => {
      bot.pos.set(R.LAYOUT.bounds.maxX + 10, R.PLAYER.fallDeathY - 1, 0);
      bot.grounded = false;
      tick(1);
      assert.equal(bot.alive, false, 'real Actor water check');
      assert.equal(bot.respawnTimer, R.SPARRING_RESPAWN, 'all deaths still use training respawn');
    };

    const startSplats = local.stats.splats;
    fall();
    assert.equal(local.stats.splats, startSplats, 'unassisted death has no native credit');
    assert.equal(s.sparring.readout().splats, 0, 'an unassisted fall is not a player splat');
    assert.equal(s.sparring.readout().lastTtk, null);
    bot.respawn();

    bot.damage(20, local, 'shooter');
    tick(15);
    fall();
    assert.equal(local.stats.splats, startSplats + 1, 'water retains ordinary recent-hit credit');
    assert.equal(s.sparring.readout().splats, 1, 'range credit follows the player splat');
    assert.equal(s.sparring.readout().lastTtk, null, 'fall is not a measured shot combo');
    assert.equal(s.sparring.readout().bestTtk, null);
    bot.respawn();

    bot.damage(55, local, 'shooter');
    tick(20);
    bot.damage(55, local, 'shooter');
    tick(1);
    assert.equal(bot.alive, false, 'weapon damage really splatted the bot');
    assert.equal(s.sparring.readout().splats, 2);
    assert.ok(Math.abs(s.sparring.readout().lastTtk - 20 / 60) < 1e-8, 'new life has a fresh combo');
    assert.equal(s.sparring.readout().bestTtk, s.sparring.readout().lastTtk);
  } finally { w.done(); }
});

test('cold roller selection and pad activation wait for readiness, newer choices and teardown win', async () => {
  const { G, s, local, done } = await world({ productionComposition:true });
  const prior = G.fx, jobs = [];
  G.fx = { ...prior, usesRollerInk: w => w.kind === 'roller', inkVolumes: {
    prepareRoller: (_, current) => new Promise(resolve => jobs.push({ current, resolve })),
  } };
  try {
    const pending = s.setWeapon('roller');
    assert.equal(local.weaponId, 'shooter');
    assert.ok(jobs[0].current());
    s.setWeapon('charger');
    assert.equal(jobs[0].current(), false);
    jobs[0].resolve(true);
    assert.equal(await pending, false);
    assert.equal(local.weaponId, 'charger');
    s.activate({ kind:'weapon', weapon:'roller' });
    assert.equal(local.weaponId, 'charger');
    jobs[1].resolve(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(local.weaponId, 'roller');
    s.setWeapon('shooter');
    const late = s.setWeapon('roller');
    s.dispose();
    assert.equal(jobs[2].current(), false);
    jobs[2].resolve(true);
    assert.equal(await late, false);
    assert.equal(local.weaponId, 'shooter');
  } finally { G.fx = prior; done(); }
});

test('a failed ink warm pass still equips the requested weapon, unless a newer choice won', async () => {
  const { G, s, local, done } = await world({ productionComposition:true });
  const prior = G.fx, jobs = [];
  G.fx = { ...prior, usesRollerInk: w => w.kind === 'roller', inkVolumes: {
    prepareRoller: () => new Promise(resolve => jobs.push(resolve)),
  } };
  try {
    const failed = s.setWeapon('roller');
    assert.equal(local.weaponId, 'shooter');
    jobs[0](false);
    assert.equal(await failed, true);
    assert.equal(local.weaponId, 'roller');
    s.setWeapon('shooter');
    const stale = s.setWeapon('roller');
    s.setWeapon('charger');
    jobs[1](false);
    assert.equal(await stale, false);
    assert.equal(local.weaponId, 'charger');
  } finally { G.fx = prior; s.dispose(); done(); }
});

test('combat bots cannot swing before the shared pack is ready or reappear after removal', async () => {
  const { G, s, R, done } = await world({ productionComposition:true });
  const prior = G.fx;
  let finish, owner;
  G.fx = { ...prior, usesRollerInk: w => w.kind === 'roller', inkVolumes: {
    prepareRoller: (_, current) => new Promise(resolve => { finish = resolve; owner = current; }),
  } };
  try {
    s.m.opts.CharacterClass = R.Character;
    s.sparring = new R.SparringBots(s);
    const spawn = () => s.addSparringBot({ weapon:'roller', behavior:'combat' });
    const cancelled = spawn();
    assert.ok(owner());
    s.sparring.removeAll();
    assert.equal(owner(), false);
    finish(true);
    assert.equal(await cancelled, null);
    const pending = spawn();
    assert.equal(s.sparring.bots.length, 0);
    finish(true);
    assert.equal((await pending).weaponId, 'roller');
    assert.equal(s.sparring.bots.length, 1);
    const failed = spawn();
    finish(false);
    assert.equal((await failed)?.weaponId, 'roller', 'a failed warm pass still spawns the Bot');
    assert.equal(s.sparring.bots.length, 2);
    const removed = spawn();
    s.sparring.removeAll();
    finish(false);
    assert.equal(await removed, null, 'a failed warm pass cannot revive a removed Bot');
    assert.equal(s.sparring.bots.length, 0);
  } finally { G.fx = prior; s.dispose(); done(); }
});
