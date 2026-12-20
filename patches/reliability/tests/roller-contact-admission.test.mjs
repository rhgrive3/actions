import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';
import { combatWorld } from './combat-integration-fixture.mjs';

function placeRoller(world) {
  const { attacker, victim, G } = world;
  attacker.setWeapon('roller');
  attacker.isLocal = !attacker.remote;
  attacker.pos.set(0, 0, 0); attacker.vel.set(0, 0, 2); attacker.yaw = 0; attacker.grounded = true;
  attacker.intent.move.set(0, 0, 1);
  victim.pos.set(0, 0, .8); victim.grounded = true;
  G.actors = [attacker, victim];
  return attacker.weaponRunner;
}

function useProductionTransport(world) {
  const tr = new world.Transport();
  tr.ws = { readyState: 1, bufferedAmount: 0, send(text) {
    if (text.startsWith('b|')) world.wire.push({ data: JSON.parse(text.slice(2)) });
    else if (text.startsWith('s|')) {
      const k = text.indexOf('|', 2);
      world.wire.push({ to: text.slice(2, k), data: JSON.parse(text.slice(k + 1)) });
    }
  } };
  world.net.s.tr = tr;
}

test('invulnerability rejection emits no generic feedback or Roller success debounce; vulnerable contact still kills', async () => {
  const f = await fixture(), { G, WEAPONS, Projectiles } = f;
  const attacker = f.make('roller'), victim = f.make('shooter');
  attacker.isLocal = true; attacker._nearCamera = () => false;
  victim.team = 1; victim.isLocal = true; victim._nearCamera = () => false;
  attacker.pos.set(0, 0, 0); attacker.vel.set(0, 0, 2); attacker.yaw = 0; attacker.grounded = true;
  attacker.intent.move.set(0, 0, 1);
  victim.pos.set(0, 0, .8); victim.invuln = .01; G.paint.sample = () => 0;
  G.actors = [attacker, victim]; G.time = 1;
  const feedback = [], hits = [];
  G.audio = { play: (...args) => feedback.push(args), loop: () => ({ set(){}, stop(){} }) };
  f.on('hit', event => hits.push(event));
  G.projectiles = { applyHit: Projectiles.prototype.applyHit };
  const runner = attacker.weaponRunner;

  assert.equal(WEAPONS.roller.rollDamage, 125);
  assert.equal(runner._roller(1 / 60, { fire: true, firePressed: false }, WEAPONS.roller), undefined);
  assert.equal(victim.hp, 100);
  assert.equal(runner.rollHits.has(victim), false);
  assert.equal(hits.length, 0);
  assert.equal(feedback.filter(args => args[0] === 'ink_hit_body').length, 0);

  G.time += 1 / 60; victim.update(1 / 60);
  assert.equal(victim.invuln, 0, 'the real Actor.update expires the last partial protection tick');
  runner._roller(1 / 60, { fire: true, firePressed: false }, WEAPONS.roller);
  assert.ok(victim.hp <= 0, 'lethal damage has been recorded before the deferred splat');
  assert.equal(victim.alive, true, 'current damage owner schedules lethal for the next Actor tick');
  G.time += 1 / 60; victim.update(1 / 60);
  assert.equal(victim.alive, false);
  assert.equal(victim.hp, 0);
  assert.equal(runner.rollHits.has(victim), true);
  assert.equal(hits.length, 1);
  assert.equal(feedback.filter(args => args[0] === 'ink_hit_body').length, 1);
});

test('real victim update order around expiry does not leave failed-contact immunity; accepted cadence remains', async () => {
  for (const order of ['roller-first', 'victim-first']) {
    const f = await fixture(), { G, WEAPONS, Projectiles } = f;
    const attacker = f.make('roller'), victim = f.make('shooter');
    attacker.isLocal = victim.isLocal = true;
    attacker._nearCamera = victim._nearCamera = () => false;
    G.paint.sample = () => 0;
    victim.team = 1; victim.invuln = .01; victim.hp = 200;
    attacker.pos.set(0, 0, 0); attacker.vel.set(0, 0, 2); attacker.yaw = 0; attacker.grounded = true;
    attacker.intent.move.set(0, 0, 1);
    victim.pos.set(0, 0, .8); G.actors = [attacker, victim]; G.time = 1;
    G.projectiles = { applyHit: Projectiles.prototype.applyHit };
    const runner = attacker.weaponRunner, dt = 1 / 60;

    if (order === 'roller-first') {
      runner._roller(dt, { fire: true, firePressed: false }, WEAPONS.roller);
      assert.equal(victim.hp, 200);
      assert.equal(runner.rollHits.has(victim), false);
      G.time += dt; victim.update(dt);
    } else {
      G.time += dt; victim.update(dt);
    }
    assert.equal(victim.invuln, 0);
    G.time += dt;
    runner._roller(dt, { fire: true, firePressed: false }, WEAPONS.roller);
    assert.equal(victim.hp, 75, `${order}: accepted Roller contact applies the existing 125 damage`);
    const acceptedAt = runner.rollHits.get(victim);
    assert.equal(acceptedAt, G.time);
    G.time += dt;
    runner._roller(dt, { fire: true, firePressed: false }, WEAPONS.roller);
    assert.equal(victim.hp, 75, `${order}: a real accepted contact keeps the existing debounce`);
    assert.equal(runner.rollHits.get(victim), acceptedAt);
  }
});

test('remote Roller retries on native cadence after lost confirmation and ignores late ACK for a newer request', async () => {
  const sender = await combatWorld('A', { network: true }), receiver = await combatWorld('B', { network: true });
  try {
    useProductionTransport(sender);
    useProductionTransport(receiver);
    const runner = placeRoller(sender), { victim } = sender, { victim: ownedVictim } = receiver;
    sender.G.time = 1;
    victim.hp = ownedVictim.hp = 500;
    const feedback = [];
    const hits = [];
    sender.G.audio = { play: (...args) => feedback.push(args), loop: () => ({ set(){}, stop(){} }) };
    sender.on('hit', event => hits.push(event));

    runner._roller(1 / 60, { fire: true, firePressed: false }, sender.WEAPONS.roller);
    const first = sender.wire[0].data;
    assert.equal(first.h, 1);
    assert.equal(first.l, victim.netLife);
    receiver.deliver('A', first);
    receiver.deliver('A', first);
    assert.equal(ownedVictim.hp, 375, 'the owner applies the first h/l packet once despite replay');
    receiver.net._sendTick();
    const lateFirstAck = receiver.wire.at(-1).data;
    assert.ok(lateFirstAck.e?.some(event => event[1] === 'ev' && event[2] === 'hit'));

    sender.G.time = 1.4 - 1e-6;
    runner._roller(1 / 60, { fire: true, firePressed: false }, sender.WEAPONS.roller);
    assert.equal(sender.wire.length, 1, 'the existing contact gate remains closed before the 0.4-second boundary');

    // The missing transport retires this unsent attempt without pretending the
    // owner rejected damage; Roller still waits one native contact interval.
    const unsentSeq = sender.net.hitNextSeq + 1, unsentHit = sender.net._hitSeq + 1;
    sender.net.s.tr = null;
    sender.G.time = 1.4;
    runner._roller(1 / 60, { fire: true, firePressed: false }, sender.WEAPONS.roller);
    assert.equal(sender.wire.length, 1);
    assert.equal(runner.rollHits.get(victim), sender.G.time, 'the transport-absent request keeps the native finite retry timestamp');
    assert.equal(runner.s3RollHitConfirmDisabled.has(victim), true,
      'the second attempt retires ambiguous ACK matching even though no transport sent it');
    assert.equal(runner.s3PendingRollHits.has(victim), false, 'an unsent attempt does not await an owner ACK');
    assert.equal(sender.net.hitPending.has(unsentSeq), false, 'the unsent delivery record is retired');
    assert.equal(sender.net._pendingHits.has(unsentHit), false, 'the unsent confirmation receipt is retired');
    assert.equal(hits.length, 0, 'transport failure emits no accepted-hit feedback');
    assert.equal(feedback.filter(args => args[0] === 'ink_hit_body').length, 0);

    const transport = { sendTo: (to, data) => { sender.wire.push({ to, data: JSON.parse(JSON.stringify(data)) }); return true; } };
    sender.net.s.tr = transport;
    sender.G.time = 1.8;
    runner._roller(1 / 60, { fire: true, firePressed: false }, sender.WEAPONS.roller);
    assert.equal(sender.wire.length, 2, 'ongoing contact recovers after the configured 0.4-second debounce');
    const second = sender.wire[1].data;
    assert.equal(second.h, 3, 'the current confirmed-hit owner reserves a sequence before transport delivery');
    assert.equal(second.l, first.l, 'the retry targets the same owner life');
    const secondSentAt = runner.rollHits.get(victim);
    assert.equal(secondSentAt, sender.G.time);
    assert.equal(feedback.filter(args => args[0] === 'ink_hit_body').length, 0,
      'no hit-body feedback is predicted while the owner confirmation is undelivered');

    sender.deliver('B', lateFirstAck);
    assert.equal(hits.length, 1, 'the delayed owner event reports the first accepted hit once');
    assert.equal(runner.rollHits.get(victim), secondSentAt,
      'an old same-owner/same-life ACK cannot resolve or extend the newer contact request');
    receiver.deliver('A', second);
    receiver.deliver('A', second);
    assert.equal(ownedVictim.hp, 250, 'the owner applies the newer h/l packet once despite replay');
    receiver.net._sendTick();
    sender.deliver('B', receiver.wire.at(-1).data);
    assert.equal(runner.rollHits.get(victim), secondSentAt,
      'current owner confirmation does not replace the native retry timestamp');
    assert.equal(feedback.filter(args => args[0] === 'ink_hit_body').length, 0);

    victim.netLife++;
    sender.G.time += 1 / 60;
    runner._roller(1 / 60, { fire: true, firePressed: false }, sender.WEAPONS.roller);
    assert.equal(sender.wire.length, 3, 'a new victim life clears the previous contact timestamp immediately');
    assert.equal(sender.wire[2].data.l, victim.netLife);
    victim.owner = 'C';
    sender.G.time += 1 / 60;
    runner._roller(1 / 60, { fire: true, firePressed: false }, sender.WEAPONS.roller);
    assert.equal(sender.wire.length, 4, 'an ownership change clears the previous contact timestamp immediately');
    assert.equal(sender.wire[3].to, 'C');

    runner.reset();
    sender.G.time += 1 / 60;
    runner._roller(1 / 60, { fire: true, firePressed: false }, sender.WEAPONS.roller);
    assert.equal(sender.wire.length, 5, 'runner reset clears contact cooldown and request state');
  } finally {
    sender.dispose(); receiver.dispose();
  }
});

test('remote Roller contact waits for owner acceptance, retries after rejection, and confirms once over the existing event wire', async () => {
  const sender = await combatWorld('A', { network: true }), receiver = await combatWorld('B', { network: true });
  try {
    useProductionTransport(sender);
    useProductionTransport(receiver);
    const runner = placeRoller(sender), { victim } = sender;
    sender.G.time = 1;
    victim.invuln = .1;
    const feedback = [];
    sender.G.audio = { play: (...args) => feedback.push(args), loop: () => ({ set(){}, stop(){} }) };
    const hits = [], rejected = [];
    sender.installMatchInsights(sender);
    sender.on('hit', event => hits.push(event));
    sender.on('hit:rejected', event => rejected.push(event));

    runner._roller(1 / 60, { fire: true, firePressed: false }, sender.WEAPONS.roller);
    assert.equal(sender.wire.length, 0, 'known remote invulnerability is rejected before send');
    assert.equal(runner.rollHits.has(victim), false);
    assert.equal(hits.length, 0);
    assert.equal(feedback.filter(args => args[0] === 'ink_hit_body').length, 0);

    victim.invuln = 0;
    victim.net.buf.push({ t: 1000, hp: 100, life: victim.netLife });
    runner._roller(1 / 60, { fire: true, firePressed: false }, sender.WEAPONS.roller);
    assert.equal(sender.wire.length, 1);
    assert.equal(runner.rollHits.get(victim), sender.G.time,
      'the native contact timestamp remains finite while owner admission is pending');
    runner._roller(1 / 60, { fire: true, firePressed: false }, sender.WEAPONS.roller);
    assert.equal(sender.wire.length, 1, 'native contact cadence blocks a same-tick duplicate');

    receiver.victim.invuln = .01;
    receiver.deliver('A', sender.wire[0].data);
    assert.equal(receiver.victim.hp, 100, 'victim owner rejects the still-protected contact');
    assert.equal(hits.length, 0);
    receiver.net._sendTick();
    const rejection = receiver.wire.at(-1).data;
    assert.ok(rejection.e?.some(event => event[1] === 'ev' && event[2] === 'hit:rejected'),
      'victim owner reports invulnerability rejection through the existing event schema');
    sender.deliver('B', rejection);
    assert.equal(rejected.length, 1);
    assert.equal(hits.length, 0);
    assert.equal(runner.s3PendingRollHits.has(victim), false);
    assert.equal(runner.rollHits.has(victim), false, 'rejection clears the in-flight marker without starting a success debounce');

    runner._roller(1 / 60, { fire: true, firePressed: false }, sender.WEAPONS.roller);
    assert.equal(sender.wire.length, 2, 'the rejection acknowledgement admits a retry without starting the configured 0.4-second debounce');
    assert.equal(runner.rollHits.get(victim), sender.G.time);
    // #1185: the hit wire carries its creating match id (m) beside the existing fields.
    assert.deepEqual(Object.keys(sender.wire[1].data).sort(), ['a', 'd', 'h', 'k', 'l', 'm', 'os', 'resultRollContact', 'rp', 'seq', 'v', 'w']);
    assert.equal(sender.wire[1].data.resultRollContact, true);
    assert.equal(sender.wire[1].data.rp, false, 'ordinary contact carries the accepted equipment flag without inventing Punisher');
    assert.equal(sender.wire[1].data.os, false, 'ordinary contact does not invent Object Shredder equipment');

    receiver.victim.invuln = 0;
    receiver.victim.specialActive = { armor: true };
    receiver.deliver('A', sender.wire[1].data);
    const afterAccepted = { hp: receiver.victim.hp, deaths: receiver.victim.stats.deaths };
    assert.deepEqual(afterAccepted, { hp: 68.8, deaths: 0 });
    receiver.deliver('A', sender.wire[1].data);
    assert.deepEqual({ hp: receiver.victim.hp, deaths: receiver.victim.stats.deaths }, afterAccepted,
      'the existing owner/life/sequence gate applies the accepted packet only once');

    receiver.advance(); // owner tick/event timestamps stay monotonic across the rejection and accepted confirmation
    receiver.net._sendTick();
    const confirmation = receiver.wire.at(-1).data;
    assert.ok(confirmation.e?.some(event => event[1] === 'ev' && event[2] === 'hit'),
      'the victim owner reports accepted nonlethal damage through the existing event schema');
    // Count an unrelated earlier flick without introducing a transport event.
    sender.attacker.s3Insights = { attacks: 1, serial: 1, landed: 0, hits: 0, damage: 0, subs: 0, landedBits: null };
    sender.deliver('B', confirmation);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].damage, 125);
    assert.equal(hits[0].resultRollContact, true);
    const { attacks, hits: mainHits, landed, damage } = sender.attacker.s3Insights;
    assert.deepEqual({ attacks, mainHits, landed, damage }, { attacks: 1, mainHits: 1, landed: 0, damage: 125 });
    sender.deliver('B', confirmation);
    assert.equal(sender.attacker.s3Insights.hits, 1, 'replayed event never double-counts');

    assert.equal(hits[0].killed, false);
    runner._roller(1 / 60, { fire: true, firePressed: false }, sender.WEAPONS.roller);
    assert.equal(sender.wire.length, 2, 'the owner acknowledgement turns acceptance into the existing contact cooldown');
    assert.equal(runner.s3PendingRollHits.has(victim), false);
    assert.equal(runner.rollHits.get(victim), sender.G.time);
    assert.equal(feedback.filter(args => args[0] === 'ink_hit_body').length, 0,
      'predicted body audio stays suppressed; accepted hit feedback arrives as the owner event');
    // Same attacker, victim, weapon and admitted amount; the ordinary hit is
    // dispatched outside the body-contact scope while the runner is rolling.
    receiver.victim.hp = 500;
    receiver.victim.specialActive = null;
    assert.equal(sender.G.projectiles.applyHit(sender.attacker, victim, 125, 'roller'), 'pending');
    assert.equal(sender.wire[2].data.resultRollContact, undefined);
    receiver.deliver('A', sender.wire[2].data);
    assert.equal(receiver.victim.hp, 375);
    receiver.advance(); receiver.net._sendTick();
    sender.deliver('B', receiver.wire.at(-1).data);
    assert.equal(hits.length, 2);
    assert.equal(hits[1].resultRollContact, undefined);
    assert.equal(sender.attacker.s3Insights.landed, 1);
    assert.equal(sender.attacker.s3Insights.hits, 2);
    assert.equal(sender.attacker.s3Insights.damage, 250);

  } finally {
    sender.dispose(); receiver.dispose();
  }
});


test('reset keeps stale-ACK suppression without strongly retaining prior victims', async () => {
  const f = await combatWorld('A');
  try {
    const r=placeRoller(f), victim=f.victim;
    r.s3PendingRollHits.set(victim,{owner:victim.owner,life:victim.netLife});
    const weak=r.s3RollHitConfirmDisabled;
    assert.equal(Object.prototype.toString.call(weak),'[object WeakSet]');
    r.reset();
    assert.equal(r.s3RollHitConfirmDisabled,weak);
    assert.equal(weak.has(victim),true,'late events remain disabled for the same surviving object');
    assert.equal(r.s3PendingRollHits.size,0);assert.equal(r.s3RollHitEpochs.size,0);
  } finally {f.dispose();}
});


for (const weapon of ['s3-brush-normal', 's3-roller-compact']) {
  test(`catalog body contact preserves a missed swing online: ${weapon}`, async () => {
    const sender = await combatWorld('A', { network: true, catalog: true });
    const receiver = await combatWorld('B', { network: true, catalog: true });
    try {
      for (const world of [sender, receiver]) {
        world.attacker.setWeapon(weapon);
        world.attacker.pos.set(0, 0, 0);
        world.attacker.yaw = 0; world.attacker.aimDir.set(0, 0, 1);
        world.attacker.grounded = true;
        world.victim.pos.set(0, 0, .8);
        useProductionTransport(world);
      }
      const hits = [];
      sender.installMatchInsights(sender);
      sender.on('hit', event => hits.push(event));
      // Emit one real catalog flick, but keep its projectiles out of the
      // simulation: only the subsequent body contact should deal damage.
      const a = sender.attacker, dt = 1 / 60;
      a.weaponRunner.update(dt, { fire: true, firePressed: true });
      for (let frame = 0; frame < 75; frame++) {
        sender.G.time += dt;
        a.weaponRunner.update(dt, { fire: false, firePressed: false });
      }
      assert.equal(a.s3Insights.attacks, 1);
      assert.equal(a.s3Insights.landed, 0);
      sender.net._sendTick();
      receiver.deliver('A', sender.wire.at(-1).data);
      a.vel.set(0, 0, 2);
      a.intent.move.set(0, 0, 1);
      a.weaponRunner.update(1/60, { fire: true, firePressed: false });
      const contact = sender.wire.at(-1).data;
      assert.equal(contact.k, 'hit');
      assert.equal(contact.w, weapon);
      receiver.deliver('A', contact);
      assert.ok(receiver.victim.hp < 100 && receiver.victim.hp > 0, 'contact was admitted, nonlethal');
      receiver.net._sendTick();
      sender.deliver('B', receiver.wire.at(-1).data);
      assert.equal(hits.length, 1);
      assert.equal(a.s3Insights.landed, 0, 'the prior flick is still a miss');
      assert.equal(hits[0].resultRollContact, true);
      assert.equal(a.s3Insights.hits, 1);
      assert.equal(a.s3Insights.damage, contact.d);
      assert.equal(contact.resultRollContact, true);

      // An ordinary accepted hit for the same catalog weapon, even while
      // rolling, must still credit the swing; no contact metadata is sent.
      receiver.victim.hp = 500;
      sender.G.projectiles.applyHit(a, sender.victim, contact.d, weapon);
      const normal = sender.wire.at(-1).data;
      assert.notEqual(normal.seq, contact.seq);
      assert.equal(normal.resultRollContact, undefined);
      receiver.deliver('A', normal);
      assert.equal(receiver.victim.hp, 500 - contact.d);
      receiver.advance();
      receiver.net._sendTick();
      sender.deliver('B', receiver.wire.at(-1).data);
      assert.equal(hits.length, 2);
      assert.equal(hits[1].resultRollContact, undefined);
      assert.equal(a.s3Insights.landed, 1);
      assert.equal(a.s3Insights.hits, 2);
      assert.equal(a.s3Insights.damage, 2 * contact.d);
    } finally {
      sender.dispose(); receiver.dispose();
    }
  });
}
