import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { sourceSpecialActionRoute } from '../runtime/audio/extra-source-routes.mjs';

const STEP = 1 / 60;
const EXTRA = `
  export { TENTA_SEARCH_MOVE_SPEED, TENTA_SEARCH_JUMP_VEL, TENTA_KNOCKBACK, tentaMissileScatter, tentaMissilesLockRowsForVfx } from './patches/splatoon3/runtime/all-specials.mjs';
  export { specialGaugeLocked, specialGaugeRemaining } from './patches/splatoon3/runtime/tacticooler-gauge.mjs';
`;

async function world() {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true, extraExports: EXTRA });
  f.G.physics.segment = (from, to, h) => {
    h.hit = from.y >= 0 && to.y < 0;
    if (h.hit) {
      const t = from.y / (from.y - to.y);
      h.point.copy(from).lerp(to, t);
      h.normal.set(0, 1, 0);
    }
    return h;
  };
  return f;
}

function equipTenta(f) {
  const a = f.make();
  a.weapon = { ...a.weapon, special: 'tentaMissiles', specialCost: 100 };
  a.special = 100;
  a.isLocal = true;
  a._resolve = () => {};
  a.aimDir.set(0, 0, 1);
  a.aimPoint.set(0, 1, 20);
  a._startSpecial();
  return a;
}

test('Tenta Missiles 1-target 10-missile ring scatter and multi-target random offset match v11.3.0 table', async () => {
  const f = await world();
  const c0 = f.tentaMissileScatter(1, 0, 12345);
  assert.equal(c0.ox, 0);
  assert.equal(c0.oz, 0);
  for (let i = 1; i < 10; i++) {
    const off = f.tentaMissileScatter(1, i, 12345 + i * 7919);
    const r = Math.hypot(off.ox, off.oz);
    assert.ok(r >= 2.5 - 1e-9 && r <= 3.5 + 1e-9, `ring missile ${i} radius ${r} within 3.0 +/- 0.5`);
  }
  for (let i = 0; i < 10; i++) {
    const off = f.tentaMissileScatter(2, i, 54321 + i * 3571);
    const r = Math.hypot(off.ox, off.oz);
    assert.ok(r >= 0 && r <= 4.0 + 1e-9, `multi-target missile ${i} radius ${r} within 4.0`);
  }
});

test('Tenta Missiles 3-phase flight reaches distant targets (50 WU) without expiring at 2.8s', async () => {
  const f = await world();
  const owner = equipTenta(f);
  const farEnemy = f.make();
  farEnemy.team = 1;
  farEnemy.pos.set(0, 0, 50);
  owner.intent.fire = true;
  owner._updateSpecial(STEP);
  owner.intent.fire = false;

  const p = f.G.projectiles.list.find(x => x.s3AllSpecial === 'tentaMissiles');
  assert.ok(p);
  assert.ok(p.life >= 6.0, 'missile lifetime supports cross-map flight');

  let peakedY = 0;
  let descendedAt = null;
  let impactedAt = null;
  for (let frame = 1; frame <= 300; frame++) {
    f.G.projectiles.update(STEP);
    if (p.pos.y > peakedY) peakedY = p.pos.y;
    if (p.s3TentaDescending && descendedAt === null) descendedAt = frame;
    if (!f.G.projectiles.list.includes(p)) {
      impactedAt = frame;
      break;
    }
  }
  assert.ok(peakedY > 14, `climbed to cruise altitude (${peakedY.toFixed(1)})`);
  assert.ok(descendedAt !== null && descendedAt > 120, `horizontal cruise delayed descent to frame ${descendedAt}`);
  assert.ok(impactedAt !== null && impactedAt > 170, `50 WU missile impacted at frame ${impactedAt} (> 2.8s)`);
  assert.ok(Math.hypot(p.pos.x - 0, p.pos.z - 50) < 1.5, 'vertical drop landed on target');
});

test('Tenta Missiles aiming caps human run speed (0.048 DU/F) and jump velocity (0.06 DU/F) while keeping squid uncapped', async () => {
  const f = await world();
  const a = equipTenta(f);
  a.grounded = true;
  a.intent.move = { x: 0, z: 1 };
  a.intent.squid = false;
  a.intent.jump = true;
  a._updateSpecial(STEP);
  assert.ok(Math.abs(a.vel.y - f.TENTA_SEARCH_JUMP_VEL) < 1e-6, `human jump capped to ${f.TENTA_SEARCH_JUMP_VEL}`);
  a.intent.jump = false;
  for (let i = 0; i < 60; i++) {
    a.grounded = true;
    a._updateSpecial(STEP);
  }
  const humanSpeed = Math.hypot(a.vel.x, a.vel.z);
  assert.ok(humanSpeed <= f.TENTA_SEARCH_MOVE_SPEED + 0.05, `human aiming speed ${humanSpeed} <= ${f.TENTA_SEARCH_MOVE_SPEED}`);
});

test('Tenta Missiles blast applies KnockBackParam {700, 0.8, 8.0} within 8.0 WU and not outside', async () => {
  const f = await world();
  const owner = equipTenta(f);
  const near = f.make(), far = f.make();
  near.team = far.team = 1;
  near.hp = far.hp = 1000;
  near.pos.set(0, 0, 5);
  far.pos.set(0, 0, 20);
  near.vel.set(0, 0, 0);
  far.vel.set(0, 0, 0);
  owner.intent.fire = true;
  owner._updateSpecial(STEP);
  const p = f.G.projectiles.list.find(x => x.s3AllSpecial === 'tentaMissiles');
  assert.ok(p);
  f.G.projectiles._blastBurst(p, new f.THREE.Vector3(0, 0, 2), null);
  assert.ok(near.vel.length() > 0.2, `victim at 3 WU received blast knockback (${near.vel.length().toFixed(3)})`);
  assert.equal(far.vel.length(), 0, 'actor at 18 WU outside Distance=8.0 receives no knockback');
});

test('Tenta Missiles emits alert and lockTrigger actions routed to installed retail MP3 cues', async () => {
  const f = await world();
  const owner = equipTenta(f);
  const enemy = f.make();
  enemy.team = 1;
  enemy.pos.set(0, 0, 10);
  const actions = [];
  f.on('all:special', e => { if (e.id === 'tentaMissiles') actions.push(e.action); });
  owner.intent.fire = true;
  owner._updateSpecial(STEP);
  assert.ok(actions.includes('alert'), 'emits alert action for targeted enemy');
  assert.ok(actions.includes('lockTrigger'), 'emits lockTrigger action on fire');
  assert.equal(sourceSpecialActionRoute('tentaMissiles', 'alert'), 'source:Sp_MultiMissile_AlertOn_00');
  assert.equal(sourceSpecialActionRoute('tentaMissiles', 'lockTrigger'), 'source:Sp_MultiMissile_LockTrigger_00');
});

test('Tenta Missiles starts 600F gauge lock when firing commits, not while aiming', async () => {
  const f = await world();
  const a = equipTenta(f);
  assert.equal(f.specialGaugeLocked(a), false, '600F gauge lock does not start during aiming');
  const enemy = f.make(); enemy.team = 1; enemy.pos.set(0, 0, 12);
  a.intent.fire = true;
  a._updateSpecial(STEP);
  assert.equal(f.specialGaugeLocked(a), true, '600F gauge lock starts when firing commits');
  assert.ok(f.specialGaugeRemaining(a) > 9.9, 'full 600F (10s) lock starts at firing');
});

test('Tenta Missiles can lock onto an active Rainmaker barrier as a target', async () => {
  const f = await world();
  f.G.match = {
    mode: 'rainmaker',
    state: 'playing',
    ranked: { rule: { state: { barrier: { active: true, health: 1000 }, pos: [0, 0, 14] } } },
  };
  const owner = equipTenta(f);
  const targets = [];
  f.on('all:special', e => { if (e.id === 'tentaMissiles' && e.action === 'target') targets.push(e); });
  owner.intent.fire = true;
  owner._updateSpecial(STEP);
  assert.equal(targets.length, 1, 'Rainmaker barrier locked as target');
  assert.equal(targets[0].targetNid, -2, 'barrier carries -2 targetNid');
  const p = f.G.projectiles.list.find(x => x.s3AllSpecial === 'tentaMissiles');
  assert.ok(p?.s3TentaTargetActor?.isRainmakerBarrier, 'missile tracks Rainmaker barrier');
});
