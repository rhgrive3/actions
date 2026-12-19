import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installMatchInsights, recordAttack, recordHit, resetInsights, summarizeInsights } from '../runtime/match-insights.mjs';

import { fixture } from './source-fixture.mjs';

const enemy = { team: 1 }, otherEnemy = { team: 1 };
const player = () => ({ team: 0, weaponId: 'shooter', stats: {} });

test('a delayed second hit from one attack remains one landed attack after 16 other attacks land', () => {
  const a = player();
  const delayed = recordAttack(a);
  recordHit(a, enemy, 25, a.weaponId, delayed);
  for (let i = 0; i < 16; i++) recordHit(a, enemy, 25, a.weaponId, recordAttack(a));
  recordAttack(a); // a genuine miss after the older shot was admitted
  recordHit(a, otherEnemy, 25, a.weaponId, delayed);
  const row = summarizeInsights(a);
  assert.equal(row.attacks, 18);
  assert.equal(row.landed, 17);
  assert.equal(row.hits, 18);
  assert.equal(row.damage, 450);
  assert.equal(row.accuracy, 17 / 18);
});

test('reverse delivery across word boundaries and new matches retain exact totals', () => {
  const a = player();
  const serials = Array.from({ length: 2400 }, () => recordAttack(a));
  for (const serial of serials.filter(x => x % 3 === 0).reverse()) {
    recordHit(a, enemy, 15, a.weaponId, serial);
    recordHit(a, otherEnemy, 15, a.weaponId, serial);
  }
  for (const serial of serials.filter(x => x % 3 === 0)) recordHit(a, otherEnemy, 15, a.weaponId, serial);
  assert.equal(summarizeInsights(a).landed, 800);
  assert.equal(summarizeInsights(a).hits, 2400);
  resetInsights([a]);
  recordHit(a, enemy, 10, a.weaponId, recordAttack(a));
  recordHit(a, enemy, 5, 'bomb');
  assert.equal(summarizeInsights(a).landed, 1);
  assert.equal(summarizeInsights(a).damage, 15);
});

test('runtime event hook groups delayed impacts from one tagged projectile', () => {
  const handlers = new Map();
  const emit = (event, value) => handlers.get(event)?.(value);
  class Projectiles {
    _push(p) { return p; }
    _step(p) { this._blastBurst(p); }
    _blastBurst(p) {
      emit('hit', { attacker: p.owner, victim: enemy, damage: 25, weaponId: p.wid });
    }
  }
  installMatchInsights({ Projectiles, on: (type, fn) => handlers.set(type, fn) });
  const a = player(), system = new Projectiles();
  resetInsights([a]);
  const first = system._push({ owner: a, wid: a.weaponId });
  emit('weapon:fire', { actor: a });
  system._step(first);
  for (let i = 0; i < 16; i++) {
    const round = system._push({ owner: a, wid: a.weaponId });
    emit('weapon:fire', { actor: a });
    system._step(round);
  }
  emit('weapon:fire', { actor: a });
  system._step(first);
  assert.equal(summarizeInsights(a).landed, 17);
  assert.equal(summarizeInsights(a).accuracy, 17 / 18);
});

test('the first two native-order launches own distinct serials, including a delayed first volley', () => {
  const handlers = new Map();
  const emit = (event, value) => handlers.get(event)?.(value);
  class Projectiles {
    _push(p) { p.wid ??= p.owner.weaponId; return p; }
    _step(p) { emit('hit', { attacker: p.owner, victim: enemy, damage: 20, weaponId: p.wid }); }
  }
  installMatchInsights({ Projectiles, on: (type, fn) => handlers.set(type, fn) });
  const a = player(), system = new Projectiles();
  const first = system._push({ owner: a, wid: null });
  const firstPellet = system._push({ owner: a, wid: a.weaponId });
  emit('weapon:fire', { actor: a });
  const second = system._push({ owner: a, wid: a.weaponId });
  emit('weapon:fire', { actor: a });
  system._step(second);
  system._step(firstPellet);
  system._step(first);
  assert.deepEqual([first.s3ShotSerial, firstPellet.s3ShotSerial, second.s3ShotSerial], [1, 1, 2]);
  assert.equal(summarizeInsights(a).landed, 2);
  assert.equal(summarizeInsights(a).hits, 3);
  const special = system._push({ owner: a, wid: a.weaponId, s3SpecialWeapon: true, s3ShotSerial: 2 });
  assert.equal(special.s3ShotSerial, 0);
  first.owner = { ...a, remote: true };
  system._push(first);
  assert.equal(first.s3ShotSerial, 0, 'a recycled round cannot retain its previous owner’s shot tag');
});

let sharedSaberFixture;
const saberFixture = async (id) => {
  const f = await (sharedSaberFixture ??= fixture({
    fullRuntime: true, productionComposition: true, realProjectiles: true,
    extraExports: "export { installMatchInsights, resetInsights } from './patches/splatoon3/runtime/match-insights.mjs';",
  }));
  f.installMatchInsights(f);
  f.G.physics.segment = (_a, _b, h) => { h.hit = false; return h; };
  f.G.projectiles.clear(); f.G.actors.length = 0;
  const a = f.make(id), victim = f.make('shooter');
  a.form = 'kid'; a.aimDir.set(0, 0, 1);
  victim.team = 1; victim.pos.set(0, 0, 1.2); victim.invuln = 0;
  f.resetInsights([a, victim]);
  return { f, a, victim };
};
const runSaberFixture = async (id, run) => {
  const { f, a, victim } = await saberFixture(id);
  const accepted = [];
  const offHit = f.on('hit', e => { if (e.attacker === a && e.victim === victim && e.damage > 0) accepted.push(e.damage); });
  try {
    return await run({ f, a, victim, accepted, tick });
  } finally { offHit(); }
  function tick(fire, count = 1) {
    for (let i = 0; i < count; i++) a.weaponRunner.update(1/60, { fire, firePressed: fire && i === 0 });
  }
};

for (const id of ['s3-saber-lite', 's3-saber-normal', 's3-saber-heavy']) {
  for (const charged of [false, true]) test(`${id}: blade before the wave lands one ${charged ? 'charged' : 'weak'} attack`, () => runSaberFixture(id, ({ f, a, accepted, tick }) => {
    const swing = a.weapon.catalogRecord.parameters.spl__WeaponSaberParam.SwingParam;
    let fireEvents = 0;
    const offFire = f.on('weapon:fire', ({ actor }) => { if (actor === a) fireEvents++; });
    tick(true, charged ? 75 : 1);
    tick(false);
    const blade = charged ? swing.ChargeSwingShotSlashFrame : swing.WeakSwingShotSlashFrame;
    const wave = charged ? swing.ChargeSwingShotBulletFrame : swing.WeakSwingShotBulletFrame;
    tick(false, blade);
    assert.equal(accepted.length, 1, 'one accepted hit from production blade collision');
    assert.equal(f.G.projectiles.list.length, 0, 'the blade hit precedes wave creation');
    assert.equal(fireEvents, 0);
    const usedDamage = accepted[0];
    tick(false, wave - blade);
    offFire();
    assert.equal(fireEvents, 1);
    assert.equal(f.G.projectiles.list.length, 1);
    assert.equal(f.G.projectiles.list[0].s3ShotSerial, 1, 'wave reuses the blade attack');
    const row = summarizeInsights(a);
    assert.deepEqual([row.attacks, row.landed, row.hits, row.damage, row.accuracy], [1, 1, 1, Math.round(usedDamage), 1]);
  }));
}

for (const contact of [false, true]) test(`canceling a Splatana wave keeps only actual blade hits (contact=${contact})`, () => runSaberFixture('s3-saber-lite', ({ f, a, victim, accepted, tick }) => {
  if (!contact) victim.pos.x = 20;
  tick(true); tick(false);
  tick(false, a.weapon.catalogRecord.parameters.spl__WeaponSaberParam.SwingParam.WeakSwingShotSlashFrame);
  a.form = 'squid';
  tick(false, 16);
  assert.equal(accepted.length, contact ? 1 : 0);
  assert.equal(f.G.projectiles.list.length, 0);
  const row = summarizeInsights(a);
  assert.deepEqual([row.attacks, row.landed, row.hits], contact ? [1, 1, 1] : [0, 0, 0]);
}));
