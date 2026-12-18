// Regression tests for Worker 3 audit fixes:
// - B3-P1-7: Practice Range setWeapon & resupply clear special gauge locks
// - B3-P1-8: Custom Match Damage multiplier applies to Boss incoming & outgoing damage
// - B3-P1-9: Haunt revenge splat applies 85% Quick Respawn AP penalty while preserving Tacticooler 57 AP
import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeRealm, rangeWorld } from '../../practice-range/tests/harness.mjs';
import { fixture } from './source-fixture.mjs';
import { startSpecialGauge, startTacticoolerGauge, specialGaugeLocked } from '../runtime/tacticooler-gauge.mjs';

const near = (a, b, eps = 1e-8) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// ---------------------------------------------------------------------------
// B3-P1-7: Practice Range setWeapon & resupply clear special gauge locks
// ---------------------------------------------------------------------------
async function createRangeWorld() {
  const R = await rangeRealm();
  const { G, Actor, Character, RangeSession, THREE } = R;
  rangeWorld(R);
  const local = new Actor({
    team: 0, name: 'tester', weapon: 'shooter', isLocal: true,
    CharacterClass: Character, style: { hair: 0, skin: 0, outfit: 0, eyes: 0 },
  });
  local.character.actor = local;
  const m = { actors: [local], local, state: 'playing', paused: false, canRespawn: () => true, opts: { range: true } };
  G.actors = m.actors; G.match = m; G.local = local; G.time = 10;
  local.spawnAt(new THREE.Vector3(...R.ZONES.SPAWN), 0);
  const s = new RangeSession(m, { headless: true });
  m.range = s;
  return { R, G, s, m, local };
}

test('B3-P1-7 Practice Range setWeapon clears deployed special gauge locks and allows charging', async () => {
  const { R, G, s, local } = await createRangeWorld();
  // 1. Tacticooler stand gauge lock
  startTacticoolerGauge({ owner: local, expires: G.time + 20 }, G);
  // 2. Deployed device / timed locks (Wave Breaker, Big Bubbler, Tenta Missiles)
  startSpecialGauge(local, G, 'waveBreaker', 390, { dead: false });
  startSpecialGauge(local, G, 'bigBubbler', 900, { dead: false });
  startSpecialGauge(local, G, 'tentaMissiles', 600);
  // 3. Ink Storm gauge lock
  local.stormGaugeLock = 6;
  assert.equal(specialGaugeLocked(local), true, 'locks are active before weapon swap');

  s.setWeapon('charger');
  assert.equal(local.weaponId, 'charger');
  assert.equal(specialGaugeLocked(local), false, 'all special gauge locks cleared on setWeapon');
  assert.equal(local.s3TacticoolerGauge, null);
  assert.equal(local.s3SpecialGaugeLocks.size, 0);
  assert.equal(local.stormGaugeLock, 0);

  // Actor can immediately charge special on the new weapon via addTurf
  local.addTurf(40);
  assert.ok(local.special > 0, 'special gauge refills after weapon swap');
  local.special = local.specialCost();
  assert.equal(local.specialReady(), true, 'specialReady is unblocked after weapon swap');
});

test('B3-P1-7 Practice Range resupply clears special gauge locks, refills special, and emits ready', async () => {
  const { R, G, s, local } = await createRangeWorld();
  let readyCount = 0;
  const unsub = R.on('special:ready', ({ actor }) => { if (actor === local) readyCount++; });
  try {
    startTacticoolerGauge({ owner: local, expires: G.time + 20 }, G);
    startSpecialGauge(local, G, 'waveBreaker', 390, { dead: false });
    startSpecialGauge(local, G, 'bigBubbler', 900, { dead: false });
    startSpecialGauge(local, G, 'tentaMissiles', 600);
    local.stormGaugeLock = 5;
    local.ink = 10;
    local.special = 0;
    assert.equal(specialGaugeLocked(local), true);
    assert.equal(local.specialReady(), false);

    s.resupply();
    assert.equal(local.ink, R.PLAYER.inkMax);
    assert.equal(specialGaugeLocked(local), false, 'resupply clears all gauge locks');
    assert.equal(local.s3TacticoolerGauge, null);
    assert.equal(local.s3SpecialGaugeLocks.size, 0);
    assert.equal(local.stormGaugeLock, 0);
    assert.equal(local.special, local.specialCost());
    assert.equal(local.specialReady(), true, 'special is immediately usable after resupply');
    assert.equal(readyCount, 1);

    // Active special in progress is not clobbered by resupply
    local.specialActive = { id: 'tacticooler', phase: 'hold' };
    local.s3PreOperationGauge = { id: 'tacticooler', game: G, match: G.match, owner: local.owner, life: 0, token: local.specialActive };
    local.special = 50;
    s.resupply();
    assert.equal(local.special, 50, 'resupply does not overwrite special while specialActive');
    assert.ok(local.s3PreOperationGauge, 'pre-operation gauge preserved while specialActive');
  } finally {
    unsub();
  }
});

// ---------------------------------------------------------------------------
// B3-P1-8: Custom Match Damage multiplier in Boss mode
// ---------------------------------------------------------------------------
test('B3-P1-8 Custom Match Damage multiplier scales Boss incoming, crablet, and outgoing hazard damage without double-scaling', async () => {
  const f = await fixture({
    extraExports: `
      export { installCustomMatch, applyBossDamageMutator, writeCustomMatch, CUSTOM_MATCH_KEY } from './patches/splatoon3/runtime/custom-match.mjs';
      export function setTestStorage(storage) { globalThis.localStorage = storage; }
    `,
  });

  // Minimal Boss / BossHazards / Match / Projectiles stubs matching production signatures
  class FakeBossHazards {
    constructor(boss) { this.boss = boss; }
    _damage(actor, dmg) {
      if (dmg > 0) actor.damage(dmg, this.boss.attacker, 'boss');
    }
  }
  class FakeBoss {
    constructor(match) {
      this.match = match;
      this.hp = 10000;
      this.maxHp = 10000;
      this.dmgMul = 1;
      this.attacker = { name: 'HULLBREAKER', team: 1, boss: true };
      this.hz = new FakeBossHazards(this);
      this.crabs = new Map([[1, { id: 1, hp: 500, dead: false }]]);
    }
    hit(attacker, dmg, target) {
      if (target && target.hp !== undefined && target.id !== undefined) {
        this._hitCrab(attacker, target, dmg);
        return;
      }
      this.applyDamage(attacker, dmg, false, null);
    }
    applyDamage(attacker, d) {
      this.hp -= d;
      return d;
    }
    _hitCrab(attacker, c, dmg) {
      c.hp -= dmg;
    }
  }
  class FakeProjectiles {
    applyHit(attacker, victim, amount) {
      victim.lastHit = amount;
      return amount;
    }
  }
  class FakeMatch {
    constructor(mode, opts = {}) {
      this.mode = mode;
      this.opts = opts;
      this.actors = [];
      this.bossCfg = { squad: 8 };
    }
    setup() {
      if (this.mode === 'boss') {
        this.boss = new FakeBoss(this);
        f.G.boss = this.boss;
      } else {
        this.boss = null;
        f.G.boss = null;
      }
    }
  }

  const store = new Map();
  const storage = {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  };
  f.setTestStorage(storage);

  f.installCustomMatch({ Match: FakeMatch, Projectiles: FakeProjectiles });
  const proj = new FakeProjectiles();
  f.G.projectiles = proj;

  // 1) Offline Boss match with damage ×2
  f.writeCustomMatch({ mutators: { damage: 2 } }, storage);
  const m2 = new FakeMatch('boss');
  m2.setup();
  const boss2 = m2.boss;
  assert.equal(m2.s3Custom.mutators.damage, 2);

  // Incoming damage via boss.hit -> boss.applyDamage
  boss2.hit({ team: 0 }, 100, null);
  assert.equal(boss2.hp, 9800, 'boss.hit scaled ×2 (not double-multiplied)');

  // Incoming damage via direct boss.applyDamage
  const dealt = boss2.applyDamage({ team: 0 }, 50);
  assert.equal(dealt, 100);
  assert.equal(boss2.hp, 9700, 'direct boss.applyDamage scaled ×2');

  // Incoming crablet damage via boss.hit -> boss._hitCrab
  const crab = boss2.crabs.get(1);
  boss2.hit({ team: 0 }, 40, crab);
  assert.equal(crab.hp, 420, 'crablet hit scaled ×2');

  // Outgoing Boss hazard damage via boss.hz._damage -> actor.damage
  const received = [];
  const victim = { damage(dmg, atk, cause) { received.push({ dmg, atk, cause }); } };
  boss2.hz._damage(victim, 35);
  assert.equal(received.length, 1);
  assert.equal(received[0].dmg, 70, 'boss hazard outgoing damage scaled ×2');
  assert.equal(received[0].cause, 'boss');

  // Actor-to-actor Projectiles.applyHit still scaled ×2 once
  const actorVictim = {};
  proj.applyHit({}, actorVictim, 30);
  assert.equal(actorVictim.lastHit, 60);

  // Re-applying applyBossDamageMutator with ×0.5 replaces wrapper instead of stacking
  f.applyBossDamageMutator(boss2, 0.5);
  boss2.applyDamage({ team: 0 }, 100);
  assert.equal(boss2.hp, 9650, 're-wrapping replaces ×2 with ×0.5 without stacking');
  boss2.hz._damage(victim, 40);
  assert.equal(received[1].dmg, 20, 'hazard damage scaled ×0.5 without stacking');

  // Restoring to ×1 removes own-property wrappers cleanly
  f.applyBossDamageMutator(boss2, 1);
  assert.equal(Object.hasOwn(boss2, 'applyDamage'), false, 'applyDamage own wrapper removed on restore');
  assert.equal(Object.hasOwn(boss2, '_hitCrab'), false, '_hitCrab own wrapper removed on restore');
  assert.equal(Object.hasOwn(boss2.hz, '_damage'), false, 'hz._damage own wrapper removed on restore');
  boss2.applyDamage({ team: 0 }, 100);
  assert.equal(boss2.hp, 9550, 'restored boss.applyDamage is ×1');
  boss2.hz._damage(victim, 40);
  assert.equal(received[2].dmg, 40, 'restored hz._damage is ×1');

  // 2) Online Boss match (G.netm present) must NOT apply custom match damage multiplier
  f.G.netm = { isHost: true };
  try {
    const mOnline = new FakeMatch('boss');
    mOnline.setup();
    assert.equal(mOnline.s3Custom, null);
    mOnline.boss.hit({ team: 0 }, 100, null);
    assert.equal(mOnline.boss.hp, 9900, 'online boss match ignores custom match damage mutator');
    mOnline.boss.hz._damage(victim, 35);
    assert.equal(received[3].dmg, 35, 'online boss hazards ignore custom match damage mutator');
  } finally {
    f.G.netm = null;
  }
});

// ---------------------------------------------------------------------------
// B3-P1-9: Haunt revenge splat applies 85% Quick Respawn AP penalty
// ---------------------------------------------------------------------------
const HAUNT_EXPORTS = `
  export * from './patches/splatoon3/runtime/haunt.mjs';
  export function saveTestLoadout(value) {
    globalThis.localStorage = { getItem: key => key === 'inkwave.splatoon3.gear.v1' ? JSON.stringify(value) : null };
  }
`;

async function hauntRig() {
  const f = await fixture({ extraExports: HAUNT_EXPORTS });
  f.profile.flow.threshold = 1e6;
  const a = f.make(), b = f.make(), c = f.make();
  a.team = c.team = 0; b.team = 1;
  a.isLocal = true; a.nid = 1; a.owner = 'owner'; b.owner = 'enemy';
  a.s3.loadout[1].main = 'haunt';
  f.saveTestLoadout(a.s3.loadout);
  f.G.match = { mode: 'turf', state: 'playing', playing: () => true, local: a, actors: [a, b, c] };
  f.G.level.spawnPads = [new f.THREE.Vector3(), new f.THREE.Vector3()];
  f.G.physics.groundProbe = (...args) => { args[6].hit = false; return args[6]; };
  return { ...f, a, b, c };
}

function setQuickRespawnAP(actor, ap) {
  for (const part of actor.s3.loadout) { part.main = 'none'; part.subs = ['none', 'none', 'none']; }
  if (ap === 3) actor.s3.loadout[0].subs[0] = 'quickRespawn';
  else if (ap === 10) actor.s3.loadout[0].main = 'quickRespawn';
  else if (ap === 30) { for (const part of actor.s3.loadout) part.main = 'quickRespawn'; }
  else if (ap === 57) { for (const part of actor.s3.loadout) { part.main = 'quickRespawn'; part.subs = ['quickRespawn', 'quickRespawn', 'quickRespawn']; } }
  actor.setWeapon('shooter');
}

function expectedQuickReduction(profile, gearCurve, qrAP) {
  const quickFactor = gearCurve(qrAP, ...profile.gear.quickRespawn);
  const own = profile.gearExtra.quickRespawnAroundFrames;
  const chase = profile.respawnChaseTime * 60;
  return own
    ? (own[0] + chase - Math.floor(gearCurve(qrAP, ...own) + 1e-10) - Math.floor(chase * quickFactor + 1e-10)) / 60
    : profile.respawnChaseTime * (1 - quickFactor);
}

test('B3-P1-9 Haunt revenge splat applies 85% Quick Respawn AP penalty (exact parity with Respawn Punisher)', async () => {
  for (const ap of [3, 10, 30, 57]) {
    const f = await hauntRig();
    // Arm Haunt on b: b splats a, then a respawns
    f.a.splat(f.b);
    f.a.respawn();
    setQuickRespawnAP(f.b, ap);
    // Make b QR-eligible (e.g., b had a prior enemy death and 0 splats on this eligibility window)
    f.b.s3.quickRespawnHistory.seenEnemyDeath = true;
    f.b.s3.quickRespawnHistory.splats = 0;

    const unpenalizedReduction = expectedQuickReduction(f.profile, f.gearCurve, ap);
    const expectedQRAP = Math.ceil(ap * 0.15 - 1e-10);
    const penalizedReduction = expectedQuickReduction(f.profile, f.gearCurve, expectedQRAP);

    f.b.special = 100;
    f.b.splat(f.a, 'shooter');

    assert.equal(f.b.s3.lastDeathGear.haunt, true, `AP=${ap}: lastDeathGear marks haunt`);
    assert.equal(f.b.s3.lastDeathGear.qrAP, expectedQRAP, `AP=${ap}: deathGearPenalty qrAP penalized by 85%`);
    assert.equal(f.b.s3.lastHauntPenalty.qrAP, expectedQRAP, `AP=${ap}: lastHauntPenalty qrAP penalized by 85%`);
    near(f.b.s3.lastDeathGear.quickReduction, penalizedReduction);
    near(f.b.s3.lastHauntPenalty.quickReduction, penalizedReduction);
    near(f.b.respawnTimer, f.PLAYER.respawnTime - penalizedReduction + 45 / 60);
    assert.ok(f.b.respawnTimer > f.PLAYER.respawnTime - unpenalizedReduction + 45 / 60 + 1e-4,
      `AP=${ap}: Haunt revenge splat respawn time is strictly longer than unpenalized QR`);

    // Compare directly against Respawn Punisher incoming splat for exact parity
    const fRP = await hauntRig();
    fRP.a.s3.loadout[1].main = 'respawnPunisher';
    fRP.a.setWeapon('shooter');
    setQuickRespawnAP(fRP.b, ap);
    fRP.b.s3.quickRespawnHistory.seenEnemyDeath = true;
    fRP.b.s3.quickRespawnHistory.splats = 0;
    fRP.b.special = 100;
    fRP.b.splat(fRP.a, 'shooter');
    near(f.b.respawnTimer, fRP.b.respawnTimer);
    assert.equal(f.b.s3.lastDeathGear.qrAP, fRP.b.s3.lastDeathGear.qrAP);
  }
});

test('B3-P1-9 Haunt revenge splat preserves Tacticooler 57 AP Quick Respawn while still adding +45F', async () => {
  const f = await hauntRig();
  f.a.splat(f.b);
  f.a.respawn();
  setQuickRespawnAP(f.b, 30);
  f.b.s3.drink = true;
  f.b.s3.quickRespawnHistory.seenEnemyDeath = false; // Tacticooler works even on first death
  f.b.special = 100;

  const full57Reduction = expectedQuickReduction(f.profile, f.gearCurve, 57);
  f.b.splat(f.a, 'shooter');

  assert.equal(f.b.s3.lastDeathGear.haunt, true);
  assert.equal(f.b.s3.lastDeathGear.cooler, true);
  assert.equal(f.b.s3.lastDeathGear.qrAP, 57, 'Tacticooler 57 AP QR preserved');
  assert.equal(f.b.s3.lastHauntPenalty.qrAP, 57, 'lastHauntPenalty preserves Tacticooler 57 AP QR');
  assert.equal(f.b.s3.lastHauntPenalty.saverAP, 57, 'lastHauntPenalty preserves Tacticooler 57 AP Special Saver');
  near(f.b.respawnTimer, f.PLAYER.respawnTime - full57Reduction + 45 / 60);
});

test('B3-P1-9 Haunt revenge splat + victim self Respawn Punisher penalizes QR once and stacks frames additively', async () => {
  const f = await hauntRig();
  f.a.splat(f.b);
  f.a.respawn();
  f.b.s3.loadout[0].main = 'quickRespawn';
  f.b.s3.loadout[1].main = 'respawnPunisher';
  f.b.s3.loadout[2].main = 'quickRespawn';
  f.b.setWeapon('shooter'); // 20 AP QR + self RP
  f.b.s3.quickRespawnHistory.seenEnemyDeath = true;
  f.b.s3.quickRespawnHistory.splats = 0;
  f.b.special = 100;

  const expectedQRAP = Math.ceil(20 * 0.15 - 1e-10); // 3 AP
  const penalizedReduction = expectedQuickReduction(f.profile, f.gearCurve, expectedQRAP);
  f.b.splat(f.a, 'shooter');

  assert.equal(f.b.s3.lastDeathGear.qrAP, expectedQRAP);
  assert.equal(f.b.s3.lastDeathGear.self, true);
  assert.equal(f.b.s3.lastHauntPenalty.selfPunisher, true);
  near(f.b.respawnTimer, f.PLAYER.respawnTime - penalizedReduction + (45 + 68) / 60);
});

test('B3-P1-9 Unarmed Haunt (non-revenge splat) does NOT penalize Quick Respawn AP', async () => {
  const f = await hauntRig();
  // a has Haunt equipped, but b never splatted a (no armed mark)
  setQuickRespawnAP(f.b, 30);
  f.b.s3.quickRespawnHistory.seenEnemyDeath = true;
  f.b.s3.quickRespawnHistory.splats = 0;

  const full30Reduction = expectedQuickReduction(f.profile, f.gearCurve, 30);
  f.b.splat(f.a, 'shooter');

  assert.equal(f.b.s3.lastDeathGear.haunt, false);
  assert.equal(f.b.s3.lastDeathGear.qrAP, 30, 'full 30 AP QR preserved when Haunt is not armed');
  assert.equal(f.b.s3.lastHauntPenalty, undefined);
  near(f.b.respawnTimer, f.PLAYER.respawnTime - full30Reduction);
});
