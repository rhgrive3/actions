import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fixture} from './source-fixture.mjs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';

const extras = `
  export { Match } from './inkwave-public/src/game/match.js';
  export { BotBrain } from './inkwave-public/src/game/bots.js';
  export { NetSession } from './inkwave-public/src/net/session.js';
  export { Physics } from './inkwave-public/src/game/physics.js';
  export { on } from './inkwave-public/src/core/ctx.js';
  export { installRanked } from './patches/splatoon3/runtime/ranked/install.mjs';
  export { RankedEngine } from './patches/splatoon3/runtime/ranked/engine.mjs';
  export { createRankedEffects } from './patches/splatoon3/runtime/ranked/combat.mjs';
  export { simulateMatchInterval } from './patches/splatoon3/runtime/turf-finish.mjs';
`;

function levelWithWalls(f, walls) {
  const v = (x, y, z) => new f.THREE.Vector3(x, y, z);
  const axes = [v(1, 0, 0), v(0, 1, 0), v(0, 0, 1)];
  const blocks = walls.map(([x, z, hx], id) => {
    const center = v(x, 1, z), half = v(hx, 1, 1);
    return {id, solid: true, center, half, axes, faces: [-1,-1,-1,-1,-1,-1],
      aabbMin: center.clone().sub(half), aabbMax: center.clone().add(half)};
  });
  // Physics itself performs the capsule push and segment/LOS test against
  // these actual solid blocks. No mock wall normal or guessed blast victim.
  return {blocks, faces: [], queryBlocks: (_x, _z, _xx, _zz, out) => {
    out.length = 0; for (let i = 0; i < blocks.length; i++) out.push(i); return out;
  }};
}

function run(f, hz, team, variant) {
  const {G, THREE} = f, dt = 1 / hz, d = team === 0 ? 1 : -1, rival = 1 - team;
  const stage = {id:'rainmaker-wall-pocket', rainmaker:{center:[0,0,0],
    goals:[[0,0,20],[0,0,-20]], checkpoints:[[[0,0,8]],[[0,0,-8]]]}};
  const m = new f.Match({mode:'rainmaker'}), e = new f.RankedEngine('rainmaker',stage);
  Object.assign(m, {mode: 'rainmaker', state: 'playing', time: e.time, ranked: e, rankedBarrierHits: [], rankedGains: [0,0],
    rankedWorld: {floorAt: () => 0, blocked: () => false, update() {}}});
  G.match = m; G.time = 0; G.actors = m.actors;
  G.level = levelWithWalls(f, [
    [1.10, 0, .25], // Initial carrier can legally occupy the popped centre.
    ...(variant === 'open-floor' ? [] : [[1.65, 8*d, .25]]), // Stops outward push with clear LOS.
    ...(variant === 'blocked-los' ? [[.29, 8*d, .05]] : []), // Thin solid between the shield and the target.
  ]);
  G.physics = new f.Physics(G.level);
  G.netm = null;
  if (variant === 'host-owned') {
    // No remote positions or network damage guesses in the authority path.
    // Use the real host event admission/drain, with transport observed locally.
    G.netm = {isHost:true, myId:'host', cfg:{id:'rainmaker-pop-order'},
      s:{myId:'host'}, _sendNow(packet) { sent.push(packet); }};
  }
  const exits = [], audio = [], paint = [], explosions = [], rings = [], sent = [];
  const unlisten = f.on('damage', ({victim, source, amount}) => exits.push([victim.nid,source,amount]));
  G.audio = {play: (key, {pos} = {}) => {if (key === 'bomb_explode') audio.push(Array.from(pos.toArray()));}};
  G.fx = {splatted() {}, ring: (...args) => rings.push(args[3].radius), explosion: (...args) => explosions.push(args[2])};
  G.paint = {sample: () => 0, splat: (pos, radius, owner, options) => {
    paint.push([Array.from(pos.toArray()),radius,owner,options.seed,options.claimOwner?.nid]); return 0;
  }};
  m.rankedEffects = f.createRankedEffects({...f.installedRuntime, emit: f.emit},m);
  const events = [];
  const play = m.playRankedEvents;
  let playbackRevision;
  m.playRankedEvents = function(rows) {
    events.push(...rows); if(rows.some(x=>x.kind==='rainmaker-pop')) playbackRevision = e.revision;
    return play.call(this, rows);
  };
  const actor = (id, t, x, z) => {
    const a = f.make('shooter');
    Object.assign(a, {nid:id,team:t,slot:id,invuln:0,isLocal:false});
    if (variant === 'host-owned') a.owner = 'host';
    a.s3.spawnArmor = null;
    a.pos.set(x,0,z);
    return a;
  };
  const scorer = actor(1,rival,.24,0);
  let nextHit, onBeforeHit;
  G.projectiles.update = () => {
    if (nextHit) {
      onBeforeHit?.();
      m.rankedBarrierHits.push(nextHit); nextHit = null;
    }
  };
  function step(attacker) {
    if (attacker) nextHit = {id:String(attacker.nid),team:attacker.team,damage:1000,kind:'shooter'};
    G.time += dt;
    f.simulateMatchInterval(m,dt,G,false,false);
  }
  try {
    step(scorer);
    assert.equal(e.rule.state.carrier, '1', 'first friendly pop is picked up through real shield contact');
    scorer.pos.set(0,0,-2*d); step();
    assert.equal(e.counts[rival], 90);
    scorer.pos.set(0,0,8*d); step(); scorer.splat(null); step();
    assert.equal(e.rule.state.carrier,null);
    assert.deepEqual(Array.from(e.rule.state.pos),[0,0,8*d]);
    for (let i=0; i<4*hz && !e.rule.state.barrier.active; i++) step();
    assert.equal(e.rule.state.barrier.active,true,'ordinary dropped-objective re-shield');
    const shooter = actor(2,variant === 'friendly' ? team : rival,0,13*d);
    const target = actor(3,team,variant === 'blocked-los' ? .78 : .70,8*d);
    if (variant === 'invulnerable') target.invuln = 2;
    // Deliberately oversized test HP makes a duplicate replay observable
    // even though normal Actors reject a second hit once lethal is pending.
    if (variant === 'nonlethal-once') target.hp = 950;
    exits.length = audio.length = paint.length = explosions.length = rings.length = sent.length = events.length = 0;
    onBeforeHit = () => {
      const distance = target.pos.distanceTo(new THREE.Vector3(0,0,8*d));
      assert.ok(variant === 'open-floor' ? distance > 1.5 : distance < 1.5,
        `expected actual shield-contact distance for ${variant}; got ${distance}`);
      const los = G.physics.los(new THREE.Vector3(0,.05,8*d), target.pos.clone().add(new THREE.Vector3(0,.7,0)));
      assert.equal(los, variant !== 'blocked-los');
      assert.equal(target.alive,true,'shield contact is not the lethal damage');
    };
    step(shooter);
    const lethal = variant === 'wall-lethal' || variant === 'open-floor' || variant === 'host-owned';
    assert.equal(target.alive,true,'physical splat still waits for the next fixed tick');
    assert.equal(target.stats.deaths,0);
    assert.equal(target.hp,lethal ? -810 : variant === 'nonlethal-once' ? 40 : variant === 'invulnerable' ? 100 : 90);
    assert.deepEqual([e.rule.state.checkpoint.passed[team], e.counts[team]],
      lethal ? [false,100] : [true,60], 'an admitted lethal hit prevents same-tick checkpoint credit');
    assert.equal(e.counts[rival],90);
    const pop = events.find(row => row.kind === 'rainmaker-pop');
    assert.equal(pop.team,shooter.team); assert.equal(pop.damage,900);
    assert.deepEqual(Array.from(pop.pos),[0,0,8*d]);
    assert.equal(Object.getOwnPropertySymbols(pop).length,0,'only the local event receipt, not a wire field');
    const victimBlast = exits.filter(row => row[0] === target.nid && row[1] === 'rainmaker');
    assert.deepEqual(victimBlast,lethal || variant === 'nonlethal-once' ? [[3,'rainmaker',900]] : []);
    assert.deepEqual(audio, [[0,0,8*d]]);
    assert.deepEqual(explosions, [pop.radius]); assert.deepEqual(rings, [pop.radius]);
    assert.deepEqual(paint.filter(row=>row[1]===pop.radius), [[[0,0,8*d],pop.radius,shooter.team,playbackRevision%65536,2]]);
    const objectiveEvents = events.map(row => row.kind).filter(kind => kind === 'rainmaker-pickup' || kind === 'checkpoint');
    assert.deepEqual(objectiveEvents, lethal ? [] : ['rainmaker-pickup','checkpoint']);
    if (G.netm) {
      assert.equal(sent.filter(packet => packet.k === 'rkdamage').length,0,'a host-owned victim is damaged locally');
      const wire = sent.find(packet => packet.k === 'rkevent');
      assert.equal(wire.events.filter(ev=>ev.kind==='rainmaker-pop').length,1);
    }
    step();
    assert.equal(target.alive,!lethal,'the original next-tick splat is preserved');
    assert.equal(target.stats.deaths,lethal ? 1 : 0);
    assert.equal(shooter.stats.splats,lethal ? 1 : 0);
    // Complete the real ranked clock without another opportunity for pickup.
    m.actors.length = 0; e.time = m.time = dt;
    step();
    // The ordinary recent-drop grace can enter overtime. Let it complete
    // through the real clock rather than writing the expected winner.
    for (let i=0; i<=16*hz && e.winner===null; i++) step();
    assert.equal(e.winner, lethal ? rival : team);
  } finally { unlisten(); m.rankedEffects.dispose(); G.netm=null; }
}

test('live local and host-owned Rainmaker casualties cannot take a same-tick checkpoint', async t => {
  const f = await fixture({fullRuntime:true, adaptNative:adaptBuildSource, adaptRuntime:adaptBuildSource, extraExports:extras});
  f.context.structuredClone = structuredClone;
  f.installRanked({...f.installedRuntime, Match:f.Match, BotBrain:f.BotBrain, NetSession:f.NetSession, structuredClone});
  for (const hz of [30,60,120]) for (const team of [0,1]) {
    for (const variant of ['wall-lethal','host-owned','open-floor','friendly','blocked-los','invulnerable','nonlethal-once']) {
      await t.test(`${hz}Hz team ${team} ${variant}`, () => run(f,hz,team,variant));
    }
  }
});
