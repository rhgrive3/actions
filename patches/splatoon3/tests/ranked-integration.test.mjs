import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const RANKED_EXPORTS = `
  export { Match } from './inkwave-public/src/game/match.js';
  export { BotBrain } from './inkwave-public/src/game/bots.js';
  export { NetSession } from './inkwave-public/src/net/session.js';
  export { installRanked, buildFrame } from './patches/splatoon3/runtime/ranked/install.mjs';
  export { RankedEngine } from './patches/splatoon3/runtime/ranked/engine.mjs';
  export { createRankedEffects } from './patches/splatoon3/runtime/ranked/combat.mjs';
  export { bigBubblerSourceRate, bigBubblerDomes, bigBubblerRemoteDomes, bigBubblerSnapshot, replayBigBubbler } from './patches/splatoon3/runtime/kit-big-bubbler.mjs';
`;

async function bootRanked(options = {}) {
  const f = await fixture({
    fullRuntime: true,
    ...options,
    adaptNative: adaptBuildSource,
    adaptRuntime: adaptBuildSource,
    extraExports: RANKED_EXPORTS,
  });
  // Ranked snapshots clone validated rule state in the VM realm.
  f.context.structuredClone = structuredClone;
  f.installRanked({
    ...f.installedRuntime,
    G: f.G,
    Match: f.Match,
    BotBrain: f.BotBrain,
    NetSession: f.NetSession,
    structuredClone,
  });
  return f;
}

test('native Rainmaker dunk suppresses inputs and still accepts lethal damage before completion', async () => {
  const f = await bootRanked(), a = f.make('shooter');
  Object.assign(a, { nid: 230, slot: 0, invuln: 0 });
  a.s3.spawnArmor = null;
  const stage = { id: 'native-dunk', rainmaker: { center: [0,0,0], goals: [[0,0,10],[0,0,-10]], checkpoints: [[],[]] } };
  const e = new f.RankedEngine('rainmaker', stage);
  const m = f.G.match = { mode: 'rainmaker', state: 'playing', playing: () => true, canRespawn: () => false,
    ranked: e, actors: [a], rankedBarrierHits: [], rankedWorld: { zoneCoverage: () => [], floorAt: () => 0, blocked: () => false } };
  e.rule.state.barrier.active = false;
  e.update(1/60, f.buildFrame(m, { G: f.G }));
  a.pos.set(0,0,10); e.update(1/60, f.buildFrame(m, { G: f.G }));
  assert.ok(e.rule.state.goalHold);
  a.intent.move.set(1,0,1); a.vel.set(4,0,4);
  a.intent.fire = a.intent.jump = a.intent.squid = a.intent.sub = a.intent.special = true;
  f.tick(a);
  assert.deepEqual(Array.from(a.intent.move.toArray()), [0,0,0]);
  for (const id of ['fire','jump','squid','sub','special']) assert.equal(a.intent[id], false, id);
  assert.equal(a._rankedInput.fire, false);
  assert.equal(f.shots.length, 0);
  assert.equal(a.alive, true);
  e.update(29/60, f.buildFrame(m, { G: f.G }));
  a.damage(120, null, 'shooter'); f.tick(a);
  assert.equal(a.alive, false, 'the installed combat damage path stays live during the dunk');
  e.update(1/60, f.buildFrame(m, { G: f.G }));
  assert.equal(e.winner, null); assert.equal(e.rule.state.carrier, null); assert.equal(e.rule.state.goalHold, null);
});

test('native owner resumes ordinary input immediately after an interrupted Rainmaker dunk', async () => {
  const f=await bootRanked(), a=f.make('shooter'); Object.assign(a,{nid:230,slot:0,invuln:0});
  const e=new f.RankedEngine('rainmaker',{id:'native-dunk-return',rainmaker:{center:[0,0,0],goals:[[0,0,10],[0,0,-10]],checkpoints:[[],[]]}});
  const m=f.G.match={mode:'rainmaker',state:'playing',playing:()=>true,ranked:e,actors:[a],rankedBarrierHits:[],rankedWorld:{zoneCoverage:()=>[],floorAt:()=>0,blocked:()=>false}};
  e.rule.state.barrier.active=false;e.update(1/60,f.buildFrame(m,{G:f.G}));a.pos.set(0,0,10);e.update(1/60,f.buildFrame(m,{G:f.G}));
  a.intent.fire=true;f.tick(a);assert.equal(a.intent.fire,false);
  e.rule.removeActor('230');assert.equal(e.rule.state.goalHold,null);
  a.intent.fire=true;f.tick(a,12);assert.equal(a.intent.fire,true);assert.ok(f.shots.length>0);
});

// Defense tests control the impact lane independently of the display rig. Supply
// the same bounded release snapshot required by the production event consumer;
// real Character -> buildFrame -> release capture is covered by the origin suite.
function defenseShotOrigin(actor, pos = actor.pos.toArray()) {
  return { actorId: String(actor.nid), owner: actor.owner == null ? null : String(actor.owner),
    life: actor.remote ? actor.net?.lastLife ?? actor.netLife ?? 0 : actor.netLife ?? 0,
    team: actor.team, body: [pos[0], pos[1] + .7, pos[2]], muzzle: [pos[0], pos[1] + 1, pos[2]] };
}

const fixtureStage = () => ({
  id: 'ranked-integration-stage',
  zones: [{ center: [0, 0, 0], size: [8, 8] }],
});

test('ranked runtime suppresses carrier fire, splats a timed-out carrier, and replicates owner input and snapshots', async () => {
  const f = await bootRanked();

  // This path uses the real Actor -> WeaponRunner update chain installed by
  // the full runtime, with only world display and projectile emission stubbed
  // by source-fixture.
  const carrier = f.make('shooter');
  carrier.team = 0;
  carrier.slot = 0;
  carrier.kidT = 5;
  carrier.intent.fire = true;
  f.G.match = {
    mode: 'rainmaker', state: 'playing', time: 0,
    ranked: { overtime: true, rule: { state: { carrier: '0:0' } } },
    playing() { return this.state === 'playing'; },
  };
  f.tick(carrier, 36);
  assert.equal(f.shots.length, 0, 'the active Rainmaker carrier cannot emit its normal weapon');
  const beforeSpecial = carrier.special, beforeTurf = carrier.stats.turf; carrier.addTurf(10);
  assert.equal(carrier.special, beforeSpecial, 'pending paint and death-blast credit cannot increase a carrier gauge');
  assert.equal(carrier.stats.turf, beforeTurf + 10, 'zero-clock ranked overtime still credits live carrier paint');
  f.G.match.state = 'finish';
  carrier.addTurf(10);
  assert.equal(carrier.stats.turf, beforeTurf + 10, 'late carrier paint cannot change the final score');
  assert.equal(carrier.special, beforeSpecial);
  f.G.match.state = 'playing';

  const timeoutCalls = [];
  carrier.alive = true;
  carrier.splat = (attacker, cause) => timeoutCalls.push({ attacker, cause });
  const timeoutMatch = { state: 'playing', actors: [carrier], ranked: { revision: 3 } };
  const effects = f.createRankedEffects({ ...f.installedRuntime, emit: f.emit }, timeoutMatch);
  effects.event({ kind: 'rainmaker-timeout', id: '0:0', pos: [0, 0, 0], team: 0 });
  effects.dispose();
  assert.deepEqual(timeoutCalls, [{ attacker: null, cause: 'rainmaker-timeout' }]);

  const stage = fixtureStage();
  const hostEngine = new f.RankedEngine('zones', stage);
  const guestEngine = new f.RankedEngine('zones', stage);
  const hostPackets = [];
  const guestPackets = [];
  const hostSession = {
    myId: 'host', hostId: 'host', isHost: true,
    _members: new Set(['host', 'guest']),
    tr: { broadcast: packet => hostPackets.push(packet), sendTo() {} },
  };
  const guestSession = {
    myId: 'guest', hostId: 'host', isHost: false,
    _members: new Set(['host', 'guest']),
    tr: { broadcast: packet => { guestPackets.push(packet); return true; }, sendTo() {} },
  };
  const owner = f.make('shooter');
  Object.assign(owner, { nid: 23, owner: 'guest', team: 0, slot: 1, remote: false });
  owner._rankedInput = { fire: true, aim: [0, 0, 1] };
  owner._rankedThrowPending = true;
  const guestMatch = {
    ranked: guestEngine, local: owner, actors: [owner], state: 'playing', time: 300,
    setState(state) { this.state = state; },
  };
  const guestNet = new f.NetMatch(guestSession, { id: 'ranked-fixture', map: 'tidewater' });
  guestNet.bind(guestMatch);
  guestNet._sendTick();
  const ownerPacket = guestPackets.at(-1);
  assert.equal(ownerPacket?.k, 't');
  assert.deepEqual(JSON.parse(JSON.stringify(ownerPacket?.rki)), {
    match: 'ranked-fixture', id: '23', seq: 1, fire: true, throw: true, aim: [0, 0, 1], special: null, specialDeployed: false, clamDrop: 0,
  }, 'the guest streams its owner-authenticated ranked command with the native actor tick');
  assert.equal(owner._rankedThrowPending, false, 'one-shot throw input is consumed once it is sent');

  const proxy = f.make('shooter');
  Object.assign(proxy, { nid: 23, owner: 'guest', team: 0, slot: 1, remote: true });
  const hostMatch = {
    ranked: hostEngine, local: null, actors: [proxy], state: 'playing', time: 300,
    rankedGains: [0, 0], setState(state) { this.state = state; },
  };
  const hostNet = new f.NetMatch(hostSession, { id: 'ranked-fixture', map: 'tidewater' });
  hostNet.bind(hostMatch);
  hostNet.onMessage('guest', ownerPacket);
  assert.deepEqual(JSON.parse(JSON.stringify(hostNet.rankedInputs.get('23'))), {
    seq: 1, fire: true, throw: true, aim: [0, 0, 1], at: f.G.time, special: null, specialDeployed: false, clamDrop: 0,
  }, 'the host accepts the command only for the actor owned by that guest');

  hostEngine.setCount(0, 55);
  const snapshot = {
    k: 'st', s: 'playing', t: hostEngine.time,
    rk: { match: 'ranked-fixture', host: 'host', state: hostEngine.snapshot(), gains: [0, 0] },
  };
  f.G.netm = guestNet;
  guestNet.onMessage('host', snapshot);
  assert.deepEqual(JSON.parse(JSON.stringify(guestEngine.counts)), [55, 100], 'the guest restores the host-owned ranked objective state');
  assert.equal(guestMatch.time, hostEngine.time);

});

test('ranked finish freezes actor and projectile combat while zero-clock overtime remains live', async () => {
  const f = await bootRanked();
  const ranked = new f.RankedEngine('zones', fixtureStage());
  const attacker = f.make('shooter');
  attacker.team = 0;
  const victim = f.make('shooter');
  victim.team = 1;
  const projectiles = new f.Projectiles(new f.THREE.Scene());
  f.G.match = { mode: 'zones', ranked, state: 'finish', time: 0, attract: false };

  const hpAtFinish = victim.hp;
  const turfAtFinish = attacker.stats.turf;
  assert.equal(victim.damage(20, attacker, 'shooter'), false);
  victim.splat(attacker, 'shooter');
  attacker.addTurf(9);
  projectiles.applyHit(attacker, victim, 20, 'shooter');
  assert.equal(victim.alive, true, 'direct splat is denied after ranked finish');
  assert.equal(victim.hp, hpAtFinish, 'direct damage and projectile hits are denied after ranked finish');
  assert.equal(attacker.stats.turf, turfAtFinish, 'actor turf stats stay frozen after ranked finish');

  f.G.match.state = 'playing';
  ranked.overtime = true;
  const overtimeHp = victim.hp;
  assert.equal(victim.damage(12, attacker, 'shooter'), false);
  assert.equal(victim.hp, overtimeHp - 12, 'combat remains enabled at zero regulation time during overtime');
  const overtimeTurf = attacker.stats.turf;
  attacker.addTurf(7);
  assert.equal(attacker.stats.turf, overtimeTurf + 7);
  victim.splat(attacker, 'shooter');
  assert.equal(victim.alive, false, 'overtime permits a real actor splat');

  const projectileVictim = f.make('shooter');
  projectileVictim.team = 1;
  const projectileHp = projectileVictim.hp;
  projectiles.applyHit(attacker, projectileVictim, 13, 'shooter');
  assert.equal(projectileVictim.hp, projectileHp - 13, 'projectile applyHit remains enabled during overtime');
});


for (const mode of ['zones', 'tower', 'rainmaker', 'clams']) test(`native ranked room ${mode} confirms teams, requires two humans and starts the matching roster`, async () => {
  const f = await bootRanked();
  const host = new f.NetSession(), guest = new f.NetSession();
  const peers = new Map([['host', host], ['guest', guest]]), packets = [];
  for (const [id, net] of peers) {
    Object.assign(net, {myId:id, hostId:'host', state:'lobby', _members:new Map([['host','Host'],['guest','Guest']])});
    net.tr = {broadcast(packet) { packets.push(structuredClone(packet)); for(const [other, peer] of peers) if(other!==id) peer._message(id,structuredClone(packet)); return true; },
      sendTo(id,packet) {peers.get(id)?._message(net.myId,structuredClone(packet));return true;}, lock() {return true;}, close() {}};
  }
  f.G.projectiles = new f.Projectiles(new f.THREE.Scene());
  f.G.game = {menus:{launchLobby:async()=>{}}, startNetMatch:async()=>{}, netMatchGo() {}};
  try {
    host.lobby.players = [host._newPlayer('host','Host',{}),host._newPlayer('guest','Guest',{})];
    host._fixTeams(); host.setSettings({mode,bots:true,map:'tidewater'});
    assert.equal(guest.lobby.mode,mode);
    assert.equal(host.confirmTeams(),true,'ranked modes share native team confirmation');
    assert.equal(host.assignTeam('guest',1),true,'host may assign ranked teams');
    assert.equal(host.lobby.teamsConfirmed,false,'assignment revokes confirmation');
    host.confirmTeams(); guest.setMe({ready:true}); host.setMe({ready:true});
    assert.equal(host.canStart(),true);
    const guestRow=host.lobby.players.pop();
    assert.equal(host.canStart(),false,'one human with bots cannot launch a private ranked room');
    host.lobby.players.push(guestRow);
    assert.equal(host.start(),true);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    const cfg=packets.find(p=>p.k==='start');
    assert.equal(cfg.mode,mode); assert.equal(cfg.duration,300); assert.equal(cfg.roster.length,8);
    assert.equal(guest._startCfg.id,cfg.id);
  } finally {host.leave();guest.leave();}
});

test('native special lifecycle carries pickup restrictions and inventory ejection into the host rule', async()=>{
  const f=await bootRanked(),a=f.make('shooter');a.nid=230;a.team=0;a.slot=0;
  const stage={id:'native-clam-specials',clams:{spawns:[],goals:[[0,0,10],[0,0,-10]]}},e=new f.RankedEngine('clams',stage);
  const m=f.G.match={mode:'clams',state:'playing',playing:()=>true,ranked:e,actors:[a],rankedBarrierHits:[],rankedWorld:{zoneCoverage:()=>[],floorAt:()=>0,blocked:()=>false}};
  e.rule.state.inventories['230']={team:0,small:7,power:false};a.weapon={...a.weapon,special:'krakenRoyale'};a.special=a.specialCost();a._startSpecial();
  assert.equal(a.specialActive?.id,'krakenRoyale');assert.equal(a._rankedClamDrop,1,'native activation reaches the ranked lifecycle hook');
  const actual=f.buildFrame(m,{G:f.G});assert.equal(actual.actors[0].special,'krakenRoyale');assert.equal(actual.actors[0].clamDrop,1);
  e.update(1/60,actual);assert.equal(e.rule.state.inventories['230'].small,0);assert.equal(e.rule.state.clams.length,7);
  e.update(1/60,actual);assert.equal(e.rule.state.clams.length,7,'the same lifecycle counter cannot eject twice');
});

test('native objective effects apply Power Clam paint through the game paint path without special credit',async()=>{
  const f=await bootRanked(),calls=[];f.G.paint.splat=(...args)=>{calls.push(args);return 1;};
  const m={state:'playing',actors:[],ranked:{revision:12}},effects=f.createRankedEffects({...f.installedRuntime,emit:f.emit},m);
  effects.event({kind:'clam-paint',team:1,pos:[2,0,3],radius:.7});assert.equal(calls.length,1);assert.deepEqual(Array.from(calls[0][0].toArray()),[2,0,3]);assert.equal(calls[0][2],1);assert.equal(calls[0][3].claimMode,'no-special');
  effects.event({kind:'clam-paint',team:1,pos:[2,0,3],radius:.7},true);assert.equal(calls.length,1,'followers get native paint replication rather than duplicate paint events');effects.dispose();
});

test('native Rainmaker pickup cancels allowed actor-owned specials while keeping deployed object lifetime',async()=>{
  const f=await bootRanked(),a=f.make('shooter');a.nid=231;a.team=0;a.weapon={...a.weapon,special:'crabTank'};a.special=a.specialCost();
  const stage={id:'native-rm-specials',rainmaker:{center:[0,0,0],goals:[[0,0,10],[0,0,-10]],checkpoints:[[],[]]}},e=new f.RankedEngine('rainmaker',stage);
  const m=f.G.match={mode:'rainmaker',state:'playing',playing:()=>true,ranked:e,actors:[a],rankedBarrierHits:[],rankedWorld:{zoneCoverage:()=>[],floorAt:()=>0,blocked:()=>false},rankedEffects:{event(){}},rankedGains:[0,0]};
  a._startSpecial();assert.equal(a.specialActive?.id,'crabTank');e.rule.state.barrier.active=false;e.update(1/60,f.buildFrame(m,{G:f.G}));assert.equal(e.rule.state.carrier,'231');
  f.Match.prototype.playRankedEvents.call(m,e.events);assert.equal(a.specialActive,null);assert.equal(a._s3AllSpecialState,null);assert.equal(a.special,0);
});

for (const attacking of [false, true]) test('Rainmaker sweep reaches the real native Ultra Stamp guard only during an actual swing (' + attacking + ')', async () => {
  const f = await bootRanked({ realProjectiles: true }), shooter = f.make('shooter'), guard = f.make('shooter');
  shooter.nid = 'carrier'; shooter.team = 0; shooter.pos.set(0, 0, 0);
  guard.nid = 'stamp'; guard.team = 1; guard.pos.set(0, 0, 3); guard.yaw = guard.aimYaw = Math.PI; guard.aimDir.set(0, 0, -1);
  guard.weapon = { ...guard.weapon, special: 'ultraStamp' }; guard.special = guard.specialCost();
  const m = f.G.match = { mode: 'rainmaker', state: 'playing', playing: () => true, actors: [shooter, guard], ranked: { revision: 0, rule: { state: { carrier: shooter.nid, charge: { value: 1 } } } } };
  f.G.actors = m.actors; guard._startSpecial(); assert.equal(guard.specialActive?.id, 'ultraStamp');
  f.G.physics.segment = (_start, _end, hit) => { hit.hit = false; return hit; };
  if (attacking) {
    // Holding an idle Stamp is no shield. Reach the real attack using ZR,
    // keeping the shooter away until the swing so it cannot be pre-damaged.
    shooter.pos.set(0, 0, -20); const swings = [], off = f.on('all:special', e => {
      if (e.actor === guard && e.action === 'swing') swings.push(e);
    });
    try {
      guard.intent.fire = true;
      for (let frame = 0; frame < 60 && !swings.length; frame++) { f.G.time += 1/60; guard._updateSpecial(1/60); }
      assert.equal(swings.length, 1, 'real ZR input completed a sourced grounded swing');
      assert.ok(guard._s3AllSpecialState.stampCount > 0); assert.equal(shooter.hp, 100);
    } finally { off?.(); }
    shooter.pos.set(0, 0, 0);
  }
  const defenses = [], candidate = f.G.projectiles.kitDefenseCandidate;
  f.G.projectiles.kitDefenseCandidate = function (...args) { const result = candidate.apply(this, args); if (result) defenses.push(result.kind); return result; };
  const rings = [], removals = []; f.G.fx = { ...f.G.fx, ring: (...a) => rings.push(a) }; f.G.scene = { add() {}, remove: o => removals.push(o) };
  const effects = f.createRankedEffects(f.installedRuntime, m);
  effects.event({ kind: 'rainmaker-shot', shotOrigin: defenseShotOrigin(shooter, [0, 0, 0]), actorId: shooter.nid, team: 0, pos: [0, 0, 0], aim: [0, 0, 1], charge: 1,
    damage: 60, blastDamage: 180, outerDamage: 40, radius: 1.4, nearRadius: .92, paintRadius: 1, speed: 18, launchY: 3.36, directRange: 4.4 });
  effects.update(.1); effects.update(.1); effects.update(.3);
  assert.equal(removals.length, 1);
  if (attacking) {
    assert.ok(defenses.includes('ultra-stamp-guard'), 'the dedicated projectile reaches the installed active guard');
    assert.deepEqual(rings, []); assert.equal(guard.hp, 100);
  } else {
    assert.ok(!defenses.includes('ultra-stamp-guard'), 'the idle special cannot manufacture a guard');
    assert.ok(rings.length > 0, 'an unguarded Rainmaker shot still detonates'); assert.ok(guard.hp < 100);
  }
  effects.dispose();
});

test('pickup interrupts a real main-weapon charge so the carrier can swim and no old charge resumes after loss', async () => {
  const f = await bootRanked(), a = f.make('charger'); a.nid = 'charging-carrier'; a.kidT = 5;
  a.intent.fire = true; f.tick(a, 24); assert.equal(a.weaponRunner.charging, true); assert.equal(a.weaponRunner.busy(), true);
  const stage = { id: 'charging-pickup', rainmaker: { center: a.pos.toArray(), goals: [[0,0,10],[0,0,-10]], checkpoints: [[],[]] } }, e = new f.RankedEngine('rainmaker', stage);
  const m = f.G.match = { mode: 'rainmaker', state: 'playing', playing: () => true, actors: [a], ranked: e, rankedGains: [0,0], rankedEffects: { event() {} } };
  e.rule.state.barrier.active = false; e.update(1/60, { actors: [{ id: a.nid, team: 0, pos: a.pos.toArray(), alive: true, grounded: true }] });
  const beforeShots = f.shots.length; f.Match.prototype.playRankedEvents.call(m, e.events);
  assert.equal(a.weaponRunner.busy(), false); assert.equal(a.weaponRunner.charging, false); assert.equal(a.ink, f.PLAYER.inkMax);
  a.intent.fire = false; a.intent.squid = true; f.tick(a, 1); assert.equal(a.form, 'squid', 'the ordinary main charge cannot lock Rainmaker form arbitration');
  e.rule.state.carrier = null; a.intent.squid = false; f.tick(a, 30); assert.equal(f.shots.length, beforeShots, 'the pre-pickup charge cannot fire after possession ends');
});


async function rainmakerWallHarness(options = {}) {
  const f = await bootRanked({ realProjectiles: true, ...options });
  const shooter = f.make('shooter'), owner = f.make('shooter'), rear = f.make('shooter'), front = f.make('shooter');
  Object.assign(shooter, { nid: 301, owner: 'guest', team: 0, remote: false });
  Object.assign(owner, { nid: 302, owner: 'host', team: 1, remote: false });
  rear.nid = 303; rear.team = 1; front.nid = 304; front.team = 1;
  shooter.pos.set(0, 0, 0); owner.pos.set(0, 0, 4); rear.pos.set(0, 0, 2.9); front.pos.set(1, 0, 1.8);
  for (const actor of [shooter, owner, rear, front]) { actor.invuln = 0; actor.s3.spawnArmor = null; }
  owner.weapon = { ...owner.weapon, sub: 'splashWall' }; owner.s3.abilityPoints = { ...owner.s3.abilityPoints, subPower: 0 }; shooter.s3.objectHitGear = false;
  f.G.scene = { add() {}, remove() {} }; f.G.netm = null;
  f.G.physics.segment = (_start, _end, hit) => { hit.hit = false; return hit; };
  f.G.physics.los = () => true;
  const proposals = [], emit = f.installedRuntime.emit;
  f.installedRuntime.emit = (name, event) => { if (name === 'all:sub' && event.phase === 'objectHit') proposals.push(event); else emit(name, event); };
  // Native creation and native HP/collision/owner callbacks; deployment position
  // is the controlled world condition, as in the installed Stamp guard test.
  const wall = f.G.projectiles.throwBomb(owner);
  assert.equal(wall.subId, 'splashWall'); assert.equal(wall.hp, 800);
  wall.phase = 'deployed'; wall.pos.set(0, 0, 2); wall.yaw = 0;
  const m = f.G.match = { mode: 'rainmaker', state: 'playing', playing: () => true, actors: [shooter, owner, rear, front],
    ranked: { revision: 0, rule: { state: { carrier: String(shooter.nid), charge: { value: 1 } } } } };
  f.G.actors = m.actors;
  const effects = f.createRankedEffects(f.installedRuntime, m);
  const fire = (visualOnly, mutateOrigin = origin => origin) => {
    effects.event({ kind: 'rainmaker-shot', shotOrigin: mutateOrigin(defenseShotOrigin(shooter, [0, 0, 0])), id: 0, actorId: String(shooter.nid), team: 0, pos: [0, 0, 0], aim: [0, 0, 1],
      charge: 1, damage: 60, blastDamage: 180, outerDamage: 40, radius: 1.4, nearRadius: .92,
      paintRadius: 1, speed: 18, launchY: 3.36, directRange: 4.4 }, visualOnly);
    effects.update(.1); effects.update(.1); effects.update(.3);
  };
  return { ...f, shooter, owner, rear, front, wall, proposals, effects, fire };
}

test('native Rainmaker defenses reject missing or stale release identity before any hit, then admit the valid shot', async () => {
  const f = await rainmakerWallHarness(), probes = [], original = f.G.projectiles.kitDefenseCandidate;
  f.G.projectiles.kitDefenseCandidate = function (...args) { probes.push(args[0]); return original.apply(this, args); };
  for (const mutate of [() => undefined, origin => ({ ...origin, owner: 'foreign' }),
    origin => ({ ...origin, life: origin.life + 1 }), origin => ({ ...origin, team: 1 })]) {
    f.fire(false, mutate);
    assert.equal(probes.length, 0, 'rejected release never reaches native defense collision');
    assert.equal(f.wall.hp, 800); assert.equal(f.rear.hp, 100); assert.equal(f.front.hp, 100);
    assert.deepEqual(f.proposals, []); assert.equal(f.shooter.vel.length(), 0, 'rejection cannot recoil');
  }
  f.fire(false);
  assert.ok(probes.length > 0, 'the same defense lane is reachable after a valid release');
  assert.equal(f.wall.hp, 800 - 60 - 180 * 2); assert.equal(f.rear.hp, 100); assert.equal(f.front.hp, 60);
  f.effects.dispose();
});

for (const gear of [false, true]) test('native Splash Wall receives Rainmaker direct x1 plus blast x2; Object Shredder once (' + gear + ')', async () => {
  const f = await rainmakerWallHarness(); f.shooter.s3.objectHitGear = gear;
  f.fire(false);
  assert.equal(f.wall.hp, 800 - (60 + 180 * 2) * (gear ? 1.5 : 1));
  assert.equal(f.rear.hp, 100, 'the virtual shield blocks the explosion behind it');
  assert.equal(f.front.hp, 60, 'the same shield does not hide the attacker-side opponent from the far blast');
  f.effects.dispose();
});

test('a shield destroyed by this Rainmaker blast still blocks the same explosion behind it', async () => {
  const f = await rainmakerWallHarness(); f.wall.hp = 400; f.fire(false);
  assert.equal(f.wall.dead, true); assert.equal(f.G.projectiles._s3SubObjects.includes(f.wall), false);
  assert.equal(f.rear.hp, 100); assert.equal(f.front.hp, 60);
  f.effects.dispose();
});

test('a guest-owned follower proposes native object damage but bare owner replay has no contact capability', async () => {
  const f = await rainmakerWallHarness(); f.owner.remote = true; f.wall.ghost = true;
  f.fire(true);
  assert.equal(f.wall.hp, 800, 'a remote wall presentation never spends local HP');
  assert.deepEqual(f.proposals.map(p => p.damage), [60, 180]);
  assert.ok(f.proposals.every(p => p.actor === f.shooter && p.targetOwnerId === f.owner.nid && p.targetSeq === f.wall.seq));
  assert.equal(f.rear.hp, 100); assert.equal(f.front.hp, 100, 'a follower still cannot damage actors');
  // Direct playback lacks both a native owner receipt and the host release.
  f.shooter.remote = true; f.owner.remote = false; f.wall.ghost = false;
  f.G.netm = { byNid: new Map([[f.shooter.nid, f.shooter], [f.owner.nid, f.owner]]) };
  for (const proposal of f.proposals) assert.equal(f.installedRuntime.replaySub(proposal), false);
  assert.equal(f.wall.hp, 800, 'unadmitted proposals cannot spend receiver-owned HP');
  f.effects.dispose();
});

// Receiver-side contract: authenticated current-host wire is the controlled input.
// The separate release-completion loopback tests cover the real native sender.
for (const order of ['contact-first','claim-first','terrain-blocked','expired-contact','changed-host']) test('current-host Rainmaker wire consumer requires native owner receipt and receiver contact: ' + order, async () => {
  let seconds = 1000;
  const f = await rainmakerWallHarness({ vmPerformance:{ now:() => seconds * 1000 } });
  const m = f.G.match, packets = [];
  m.local = f.shooter; m.rankedGains = [0,0]; m.rankedBarrierHits = [];
  m.rankedWorld = { update() {}, floorAt:() => 0, blocked:() => false };
  m.rankedEffects = f.effects;
  m.playRankedEvents = f.Match.prototype.playRankedEvents;
  const session = id => ({ myId:id, hostId:'authority', isHost:false, _members:new Set(['authority','host','guest']),
    tr:{ broadcast(packet) { packets.push(JSON.parse(JSON.stringify(packet))); return true; }, sendTo() {} } });
  const guest = new f.NetMatch(session('guest'), {id:'rainmaker-device-fixture',map:'tidewater'});
  guest.bind(m); f.wall.ghost = true; f.shooter.grounded = true; f.shooter.vel.set(0,0,0);
  guest._sendTick(); const initial = packets.at(-1);
  const release = {kind:'rainmaker-shot',at:0,id:0,actorId:String(f.shooter.nid),team:0,pos:[0,0,0],aim:[0,0,1],
    shotOrigin:defenseShotOrigin(f.shooter,[0,0,0]),charge:1,damage:60,blastDamage:180,outerDamage:40,
    radius:1.4,nearRadius:.92,paintRadius:1,speed:18,launchY:3.36,directRange:4.4,recoil:0};
  // The normal catalogue listener serializes the actual native proposals.
  f.installedRuntime.emit = f.emit;
  const hostEvent = {k:'rkevent',match:guest.cfg.id,seq:1,events:[structuredClone(release)]};
  guest.onMessage('foreign',hostEvent); f.effects.update(.1);
  assert.equal(guest.out.some(e => e[1] === 'ac' && e[5]?.phase === 'objectHit'),false,'a foreign peer cannot authorize the release');
  guest.onMessage('authority',hostEvent); guest.onMessage('authority',hostEvent);
  seconds += .05; f.G.time += .05;
  f.effects.update(.1); f.effects.update(.1); f.effects.update(.3);
  guest._sendTick(); const packet = packets.at(-1);
  const claims = packet.e.filter(e => e[1] === 'ac' && e[5]?.phase === 'objectHit');
  assert.equal(claims.length,2,'actual direct and blast contacts produce native owner rows');
  assert.deepEqual(claims.map(e => e[5].damage),[60,180]);
  assert.ok(claims.every(e => e[5].sourceRankedShot === 0 && e[5].sourceRankedAt === 0));
  f.effects.dispose();

  const host = new f.NetMatch(session('host'), {id:'rainmaker-device-fixture',map:'tidewater'});
  host.bind(m); f.wall.ghost = false; m.local = f.owner;
  m.rankedEffects = f.createRankedEffects(f.installedRuntime,m);
  host.onMessage('guest',initial);
  let wireSequence = 20;
  const deliver = (source, mutate) => {
    seconds += .05; f.G.time += .05;
    // Every attempt carries a freshly generated native adoption snapshot.
    // Replaying one old packed actor row would be rejected before admission.
    f.G.netm = guest; f.shooter.remote = false; f.owner.remote = true; m.local = f.shooter;
    guest._sendTick(); const copy = structuredClone(packets.at(-1));
    f.G.netm = host; f.shooter.remote = true; f.owner.remote = false; m.local = f.owner;
    copy.r = source.r;
    copy.e = structuredClone(source.e.filter(e => e[1] === 'ac' && e[5]?.phase === 'objectHit'));
    for (const e of copy.e) { e[0] = seconds - .001; e[e.length-2] = copy.u - 1; e[e.length-1] = wireSequence++; mutate?.(e[5]); }
    host.onMessage('guest',copy);
    for (const e of host.peers.get('guest')?.events.splice(0) || []) host._play('guest',e);
  };
  deliver(packet,p => { p.sourceRankedShot++; }); assert.equal(f.wall.hp,800,'fresh rows cannot borrow another host release');
  deliver(packet,p => { p.damage++; }); assert.equal(f.wall.hp,800,'claimed damage must equal native contact');
  if (order === 'claim-first' || order === 'terrain-blocked') {
    deliver(packet); assert.equal(f.wall.hp,800,'an owner packet alone cannot create host release/contact proof');
  }
  if (order === 'terrain-blocked') f.G.physics.segment = (a,_b,h) => {
    h.hit = true; h.point.copy(a); h.normal.set(0,0,-1); h.dist = 0; return h;
  };
  // This receiver contract starts at the authenticated current-host wire
  // boundary. Actual native host completion is exercised by the separate
  // three-peer release-completion tests, never by a bare local event drain.
  host.onMessage('authority',hostEvent);
  assert.equal(f.wall.hp,800,'a release without native contact cannot spend HP');
  m.rankedEffects.update(.1); m.rankedEffects.update(.1); m.rankedEffects.update(.3);
  assert.equal(f.wall.hp,order === 'claim-first' ? 380 : 800,'pending claims settle only at actual receiver contact');
  if (order === 'expired-contact') seconds += 4.6;
  if (order === 'changed-host') host.s.hostId = 'replacement';
  const expected = ['terrain-blocked','expired-contact','changed-host'].includes(order) ? 800 : 380;
  deliver(packet); assert.equal(f.wall.hp,expected,'direct x1 plus blast x2 need an unobstructed native shot');
  deliver(packet); assert.equal(f.wall.hp,expected,'fresh owner sequences cannot spend contacts twice');
  m.rankedEffects.dispose(); host.dispose(); guest.dispose();
});

test('the ranked host does not double-spend native object HP for a remote-owned carrier', async () => {
  const f = await rainmakerWallHarness(); f.shooter.remote = true; f.fire(false);
  assert.equal(f.wall.hp, 800); assert.deepEqual(f.proposals, []);
  assert.equal(f.rear.hp, 100, 'the host still owns and occludes actor blast damage');
  f.effects.dispose();
});

async function rainmakerArmorHarness() {
  const f = await rainmakerWallHarness();
  f.G.projectiles.clear();
  const victim = f.rear;
  victim.weapon = { ...victim.weapon, special: 'booyahBomb', specialCost: 100 };
  victim.special = 100; victim._resolve = () => {};
  victim.intent.fire = false; victim.intent.sub = false; victim._startSpecial();
  for (let frame = 0; frame < 30; frame++) victim._updateSpecial(1 / 60);
  victim.pos.set(0, 0, 2); victim.invuln = 0; victim.s3.spawnArmor = null;
  f.front.pos.set(20, 0, 20); f.owner.pos.set(20, 0, 25);
  return { ...f, victim };
}

for (const gear of [false, true]) for (const breaks of [false, true]) test(
  `dedicated Rainmaker actor hits retain their source phase against Nice Ball armor (Object Shredder ${gear}, break ${breaks})`, async () => {
  const f = await rainmakerArmorHarness(); f.shooter.s3.objectHitGear = gear;
  const state = f.victim._s3AllSpecialState;
  assert.ok(state.t + 1e-8 >= 30/60 && state.armor, 'the actual activation has reached Nice Ball armor');
  // 160 armor survives the 60 direct contact with or without gear, but breaks on the 180 blast.
  if (breaks) {
    state.armorHP = 160;
    f.victim.specialActive.armorHP = 160;
  }
  const before = state.armorHP;
  const phases = [], damage = f.victim.damage;
  f.victim.damage = function (raw, attacker, source) {
    const cause = attacker?._s3AllSpecialDamageCause, armor = state.armorHP, hp = this.hp;
    const result = damage.call(this, raw, attacker, source);
    phases.push({ raw, source, cause, armorDebit: armor-state.armorHP, bodyDamage: hp-this.hp }); return result;
  };
  f.fire(false);
  assert.deepEqual(phases.map(p => [p.raw, p.source, p.cause]), [[60, 'rainmaker', 'Gachihoko_Bullet'], [180, 'rainmaker', 'Gachihoko_BombCore']]);
  const rate = gear ? 1.1 : 1;
  assert.ok(Math.abs(phases[0].armorDebit - 60 * rate) < 1e-8, 'Rainmaker direct source multiplier applies once');
  assert.ok(Math.abs(phases[1].armorDebit - Math.min(180 * rate, before - 60 * rate)) < 1e-8,
    'Rainmaker blast source multiplier applies once, limited by remaining armor');
  assert.ok(Math.abs(state.armorHP - Math.max(0, before - (60 + 180) * rate)) < 1e-8);
  assert.equal(state.armorHP === 0, breaks);
  // Nice Ball armor only permits body damage on the breaking blow.
  // The 180 blast deals raw-100 (capped at 80), unaffected by Object Shredder.
  assert.deepEqual(phases.map(p => p.bodyDamage), [0, breaks ? 80 : 0]);
  assert.equal(f.victim.hp, breaks ? 20 : 100);
  assert.equal(f.shooter._s3AllSpecialDamageCause, undefined, 'the ordinary weapon cause is restored');
  f.effects.dispose();
});

test('victim-owned ranked damage carries a bounded Rainmaker cause through native armor and rejects duplicate/foreign causes', async () => {
  const f = await rainmakerArmorHarness(), victim = f.victim, shooter = f.shooter;
  Object.assign(shooter, { owner: 'host', remote: true }); Object.assign(victim, { owner: 'guest', remote: false });
  const m = f.G.match; m.local = victim; m.time = 300;
  const nm = new f.NetMatch({ myId: 'guest', hostId: 'host', isHost: false, _members: new Set(['host', 'guest']), tr: { broadcast() {}, sendTo() {} } }, { id: 'rainmaker-armor-network', map: 'tidewater' });
  nm.bind(m); f.G.netm = nm;
  const before = victim._s3AllSpecialState.armorHP;
  const packet = { k: 'rkdamage', match: nm.cfg.id, seq: 1, victim: String(victim.nid), attacker: String(shooter.nid), life: victim.netLife ?? 0, damage: 60, cause: 'Gachihoko_Bullet' };
  nm.onMessage('host', { ...packet, cause: 'Shooter' }); nm.onMessage('foreign', packet);
  assert.equal(victim._s3AllSpecialState.armorHP, before);
  nm.onMessage('host', packet); nm.onMessage('host', packet);
  assert.equal(victim._s3AllSpecialState.armorHP, before - 60);
  nm.onMessage('host', { ...packet, seq: 2, damage: 180, cause: 'Gachihoko_BombCore' });
  assert.equal(victim._s3AllSpecialState.armorHP, before - 240);
  assert.equal(shooter._s3AllSpecialDamageCause, undefined);
  f.effects.dispose();
});

test('actual dedicated projectile selects the Rainmaker direct row for native Big Bubbler contacts', async () => {
  const f = await rainmakerWallHarness(), original = f.G.projectiles.kitDefenseCandidate, probes = [];
  f.G.projectiles.kitDefenseCandidate = function (p) { probes.push(p); return original.call(this, p); };
  f.fire(false);
  const probe = probes.find(p => p.damage === 60);
  assert.ok(probe); assert.equal(f.bigBubblerSourceRate(probe, 'canopy'), 1); assert.equal(f.bigBubblerSourceRate(probe, 'field'), .75);
  f.effects.dispose();
});

test('Rainmaker weapon blast reaches native deployed special-device HP through its authored source row', async () => {
  const f = await rainmakerWallHarness(), owner = f.owner;
  owner.weapon = { ...owner.weapon, special: 'waveBreaker', specialCost: 100 }; owner.special = 100; owner._resolve = () => {};
  owner.intent.fire = false; owner.intent.sub = false; owner._prevIntent ||= {}; owner._prevIntent.sub = false;
  owner._startSpecial(); owner._updateSpecial(1 / 60); owner.intent.sub = true; owner._updateSpecial(1 / 60);
  owner.intent.sub = false; for (let frame = 0; frame < 17 && owner.specialActive; frame++) owner._updateSpecial(1 / 60);
  const device = f.G.projectiles._s3AllSpecialObjects.find(o => o.id === 'waveBreaker' && o.kind === 'wave');
  assert.ok(device, 'actual R hold/release creates the native device'); assert.equal(device.hp, 480);
  device.pos.set(0, 1, 2); f.fire(false);
  assert.equal(device.hp, 480 - 60 - 180 * 2);
  assert.equal(f.wall.hp, 800 - 180 * 2, 'the device takes first contact; the wall receives this blast once');
  f.effects.dispose();
});

async function rainmakerDomeHarness() {
  const f = await rainmakerWallHarness(), owner = f.owner;
  // At full growth the native canopy radius is 7.5. A center at z=6
  // starts the shot inside the dome, where entry-only defense cannot hit.
  f.G.projectiles.clear(); owner.pos.set(0, 0, 9);
  owner.weapon = { ...owner.weapon, special: 'bubbler', specialCost: 100 }; owner.special = 100;
  const activations = owner.stats.specials;
  owner.grounded = false;
  owner._startSpecial();
  assert.equal(owner.special, 100, 'airborne attempt retains the paid charge');
  assert.equal(owner.stats.specials, activations, 'airborne attempt is not a native activation');
  assert.equal(f.bigBubblerDomes().length, 0, 'airborne attempt never creates a collider');
  // The contact fixture manually positions actors; supply the grounded state
  // a physics tick would establish for the owner on this floor.
  owner.grounded = true;
  owner._startSpecial();
  assert.equal(owner.special, 0, 'grounded deployment spends the gauge');
  assert.equal(owner.stats.specials, activations + 1, 'one native grounded activation');
  for (let frame = 0; frame < 60; frame++) { f.G.time += 1 / 60; f.G.projectiles.update(1 / 60); }
  const dome = f.bigBubblerDomes()[0]; assert.ok(dome);
  return { ...f, dome };
}

for (const [breaking, gear] of [[false, false], [true, false], [false, true]]) test('full Rainmaker contact applies native Big Bubbler direct/blast rows and shields the same blast (' + breaking + ', gear ' + gear + ')', async () => {
  const f = await rainmakerDomeHarness(); f.shooter.s3.objectHitGear = gear;
  const start = new f.THREE.Vector3(0, 1, 0), end = new f.THREE.Vector3(0, 1, 20);
  const contact = f.G.projectiles.kitBarrierCandidate({ owner: f.shooter, team: 0, prev: start, pos: end, damage: 0, size: .16, ghost: false }, start, end);
  assert.ok(contact?.dome, 'actual special activation deploys a native dome');
  assert.equal(contact.target, 'canopy', 'the shot enters the canopy before reaching its emitter');
  assert.ok(contact.distance > 0 && contact.distance < 4.4, 'the entry lies within the native direct-hit range');
  const dome = contact.dome; f.rear.pos.set(0, 0, contact.point.z + 1.05); f.front.pos.set(20, 0, 20);
  if (breaking) dome.hp = 100;
  const before = dome.hp; f.fire(false);
  if (breaking) assert.equal(dome.dead, true);
  else assert.ok(Math.abs(before - dome.hp - (60 + 180 * 2) * 10 * .64 * (gear ? 1.1 : 1)) < 1e-8,
    'the native raw-unit x10 and pinned BarrierParam.DamgeRatio .64 apply once');
  assert.equal(f.rear.hp, 100, 'the native canopy occludes actor blast damage');
  f.effects.dispose();
});

test('an off-axis ground blast damages an otherwise empty native Bubbler without a direct projectile contact', async () => {
  const f = await rainmakerDomeHarness(), burst = f.dome.pos.clone(); burst.x += f.dome.radius + 1; burst.y += 1;
  f.shooter.pos.copy(burst); f.shooter.pos.y -= 1;
  const before = f.dome.hp;
  f.G.physics.segment = (_start, _end, hit) => { hit.hit = true; hit.dist = 0; hit.point.copy(burst); return hit; };
  f.effects.event({ kind: 'rainmaker-shot', shotOrigin: defenseShotOrigin(f.shooter), id: 0, actorId: '301', team: 0, pos: f.shooter.pos.toArray(), aim: [0, 1, 0], charge: 1,
    damage: 60, blastDamage: 180, outerDamage: 40, radius: 1.4, nearRadius: .92, paintRadius: 1, speed: 18, launchY: 3.36, directRange: 4.4 });
  f.effects.update(.1); assert.equal(f.dome.hp, before, 'there was no direct contact'); f.effects.update(.3);
  assert.ok(Math.abs(before - f.dome.hp - 40 * 2 * 10 * .64) < 1e-8, 'the far blast band reaches native canopy HP');
  f.effects.dispose();
});

test('a locally owned guest follower proposes native Bubbler direct and blast damage without spending replica HP', async () => {
  const f = await rainmakerDomeHarness(), snapshot = f.bigBubblerSnapshot()[0];
  f.G.projectiles.clear(); f.owner.remote = true;
  assert.equal(f.replayBigBubbler('deploy', f.owner, snapshot).ok, true);
  for (let frame = 0; frame < 60; frame++) { f.G.time += 1 / 60; f.G.projectiles.update(1 / 60); }
  const replica = f.bigBubblerRemoteDomes()[0], before = replica.hp, proposals = [];
  const stop = f.on('kit:bubbler:damage-proposal', event => proposals.push(event)); f.fire(true); stop();
  assert.equal(replica.hp, before); assert.deepEqual(proposals.map(p => p.amount), [60 * 10 * .64, 180 * 2 * 10 * .64]);
  assert.ok(proposals.every(p => p.actor === f.shooter && p.shooter === 'n' + f.shooter.nid && p.domeOwner === 'n' + f.owner.nid));
  assert.equal(f.rear.hp, 100); assert.equal(f.front.hp, 100);
  f.effects.dispose();
});
