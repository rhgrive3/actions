import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installMatchInsights, recordAttack, recordHit, resetInsights, summarizeInsights } from '../runtime/match-insights.mjs';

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
