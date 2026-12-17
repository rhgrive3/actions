import test from 'node:test';
import assert from 'node:assert/strict';
import { RankedEngine } from '../runtime/ranked/engine.mjs';
import { resolveRainmakerShieldContact } from '../runtime/ranked/rainmaker-shield-contact.mjs';
import { adaptQueueNetwork } from '../../reliability/queue-network-adapter.mjs';
import { sendCriticalControl } from '../../reliability/lobby-guards.mjs';
import { installDisconnectFidelity, NO_CONTEST_DELAY } from '../runtime/disconnect-fidelity.mjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

async function loadBrellaNetwork() {
  const file = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../runtime/brella-network.mjs');
  const dir = path.dirname(file);
  const repoRoot = path.resolve(dir, '../../..');
  const code = readFileSync(file, 'utf8')
    .replace("'../../../src/game/character-weapons.js'", JSON.stringify('data:text/javascript,export%20const%20getWeaponDef=()=>null;'))
    .replace("'./brella-canopy-visual.mjs'", JSON.stringify(pathToFileURL(path.join(dir, 'brella-canopy-visual.mjs')).href))
    .replace("'./replica-retirement.mjs'", JSON.stringify(pathToFileURL(path.join(dir, 'replica-retirement.mjs')).href))
    .replace("'./special-presentation-owner.mjs'", JSON.stringify(pathToFileURL(path.join(dir, 'special-presentation-owner.mjs')).href));
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const clamStage = {
  clams: {
    goals: [[0, 0, 10], [0, 0, -10]],
    spawns: [[0, 0, 0], [4, 0, 0], [-4, 0, 0], [0, 0, 4], [0, 0, -4]],
  },
};

const frame = (actors = [], extra = {}) => ({ actors, inputs: {}, floorAt: () => 0, ...extra });

// ---------------------------------------------------------------------------
// B2-P1-5: Clam Blitz counter Power Clam spawns even when totalClams() >= 40
// ---------------------------------------------------------------------------
test('B2-P1-5: counter Power Clam spawns on basket close even at FIELD_CAP (40)', () => {
  const engine = new RankedEngine('clams', clamStage);
  const rule = engine.rule;

  // Fill field to 40 clams (FIELD_CAP)
  while (rule.totalClams() < 40) {
    rule._newClam('small', null, [2, 0, 2], { grounded: true, persistent: true, expiresIn: null });
  }
  assert.equal(rule.totalClams(), 40);

  // Open team 0's attack basket (defended by team 1), then close it
  rule._openBasket(0, [0, 0, 10]);
  rule._closeBasket(0, frame([]));

  const counterClams = rule.state.clams.filter(c => c.kind === 'power' && c.team === 1 && c.counterPower);
  assert.equal(counterClams.length, 1, 'counter Power Clam must spawn despite FIELD_CAP');
  assert.equal(counterClams[0].persistent, true);
  assert.equal(engine.events.filter(e => e.kind === 'clam-counter-power' && e.team === 1).length, 1);

  // Calling _counterPower again for the same team still deduplicates
  assert.equal(rule._counterPower(1, [0, 0, 10], frame([])), null);
});

// ---------------------------------------------------------------------------
// B2-P1-6: Clam Blitz loserWasLeadingWhenOpened overtime holds opportunityTimer
// ---------------------------------------------------------------------------
test('B2-P1-6: loserWasLeadingWhenOpened overtime pauses opportunityTimer while losingBasket is tucked', () => {
  const engine = new RankedEngine('clams', clamStage);
  const rule = engine.rule;

  // Team 0 scores first (leads 80 vs 100)
  rule._openBasket(0, [0, 0, 10]);
  rule._closeBasket(0, frame([]));
  // Clear team 1's counter clam so only team 1's attack matters next
  rule.state.clams = rule.state.clams.filter(c => !c.counterPower);

  // Team 1 (trailing) opens Team 1's attack basket -> openedWhileLeading = false, baskets[0].tucked = true
  rule._openBasket(1, [0, 0, -10]);
  assert.equal(rule.state.baskets[1].barrierOpen, true);
  assert.equal(rule.state.baskets[1].openedWhileLeading, false);
  assert.equal(rule.state.baskets[0].tucked, true);

  // Team 1 scores additional clams to take the lead (counts[1] < counts[0])
  rule._score(1, 'small', [0, 0, -10]);
  assert(engine.counts[1] < engine.counts[0], 'team 1 now leads');

  // Regulation ends -> enters comeback overtime via loserWasLeadingWhenOpened
  engine.time = 1 / 60;
  engine.update(1 / 60, frame([]));
  assert.equal(engine.overtime, true);
  assert.equal(rule.state.overtime.active, true);
  assert.equal(rule.state.overtime.mode, 'comeback');
  assert.equal(rule.state.overtime.losingTeam, 0);
  assert.equal(rule.state.overtime.winningTeam, 1);
  assert.equal(rule.state.overtime.opportunityTimer, 20);

  // Keep winningBasket open for 15s (simulate small extensions keeping barrier open)
  for (let i = 0; i < 15; i++) {
    rule.state.baskets[1].openTimer = 5;
    engine.update(1, frame([]));
  }
  assert.equal(engine.winner, null, 'overtime must not end while losingBasket is tucked');
  assert.equal(rule.state.overtime.opportunityTimer, 20, 'opportunityTimer must not drain while tucked');

  // Now let winningBasket close -> untucks losingBasket and spawns team 0's counter Power Clam
  rule.state.baskets[1].openTimer = 0.5;
  engine.update(0.5, frame([]));
  assert.equal(rule.state.baskets[1].barrierOpen, false);
  assert.equal(rule.state.baskets[0].tucked, false);
  assert(rule.state.clams.some(c => c.kind === 'power' && c.team === 0 && c.counterPower));
  assert.equal(engine.winner, null);

  // After untuck, opportunityTimer counts down normally from full 20s
  engine.update(5, frame([]));
  assert.equal(engine.winner, null);
  assert(Math.abs(rule.state.overtime.opportunityTimer - 14.5) < 0.6,
    `expected opportunityTimer to drain after untuck, got ${rule.state.overtime.opportunityTimer}`);
});

// ---------------------------------------------------------------------------
// B2-P1-7: Rainmaker shield contact push-out respects stage wall collision
// ---------------------------------------------------------------------------
test('B2-P1-7: shield push-out resolves against physics.collideBody and cancels inward velocity', () => {
  const wallX = 1.2;
  const radius = 0.38;
  const maxX = wallX - radius;
  let collideCalls = 0;
  const physics = {
    collideBody(pos, r, _lift, _height, contacts) {
      collideCalls++;
      contacts.wall = false;
      if (pos.x > wallX - r) {
        pos.x = wallX - r;
        contacts.wall = true;
        contacts.wallNormal = { x: -1, y: 0, z: 0 };
      }
      return contacts;
    },
  };

  const actor = {
    alive: true,
    remote: false,
    grounded: true,
    form: 'kid',
    yaw: 0,
    pos: { x: 0.7, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    contacts: { wall: false, wallNormal: { x: 0, y: 0, z: 0 }, ceiling: false },
    damage() {},
  };
  const state = { pos: [0, 0, 0], barrier: { active: true, max: 1000, balance: 0 } };

  const res = resolveRainmakerShieldContact(actor, state, 1 / 60, { radius, physics });
  assert(res !== null);
  assert(collideCalls >= 1, 'collideBody must be invoked during push-out');
  assert(actor.pos.x <= maxX + 1e-6, `actor must not tunnel past wall (x=${actor.pos.x}, maxX=${maxX})`);
  assert(actor.vel.x <= 1e-6, `inward wall velocity must be canceled (vel.x=${actor.vel.x})`);
});

test('B2-P1-7: shield push-out falls back to actor._resolve when physics option is omitted', () => {
  let resolved = 0;
  const actor = {
    alive: true,
    remote: false,
    grounded: true,
    form: 'kid',
    yaw: 0,
    pos: { x: 0.7, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    _resolve() {
      resolved++;
      if (this.pos.x > 0.9) this.pos.x = 0.9;
    },
    damage() {},
  };
  const state = { pos: [0, 0, 0], barrier: { active: true, max: 1000, balance: 0 } };

  const res = resolveRainmakerShieldContact(actor, state, 1 / 60);
  assert(res !== null);
  assert.equal(resolved, 1);
  assert.equal(actor.pos.x, 0.9);
});

// ---------------------------------------------------------------------------
// B2-P1-12: No Contest nc / ncend routed through sendCriticalControl
// ---------------------------------------------------------------------------
test('B2-P1-12: queue-network-adapter routes nc and ncend through sendCriticalControl and prevents silent local finish', () => {
  const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
  const netmatchSrc = readFileSync(path.join(repoRoot, 'inkwave-public/src/net/netmatch.js'), 'utf8');
  const adapted = adaptQueueNetwork('src/net/netmatch.js', netmatchSrc);
  assert.match(adapted, /d\?\.k === 'nc' \|\| d\?\.k === 'ncend'/);
  assert.match(adapted, /NO_CONTEST/);
  assert.match(adapted, /NO_CONTEST_END/);

  // Extract the adapted _sendNow method body and mount it on a minimal NetMatch class
  const sendNowMatch = adapted.match(/  _sendNow\(d\) \{[\s\S]*?\n  \}/);
  assert(sendNowMatch, 'adapted _sendNow method must be present');

  const makeEnv = (broadcastResult) => {
    let aborts = 0, ended = 0;
    const match = { state: 'playing', duration: 180, time: 150, actors: [], paused: false };
    const G = {
      match,
      game: {
        match,
        hud: { banner() {} },
        netMatchEnd() { ended++; },
        netMatchAborted() { aborts++; },
      },
    };
    const NetMatch = new Function('sendCriticalControl', 'G', `
      return class NetMatch {
        constructor(s) { this.s = s; }
        get isHost() { return this.s.hostId === this.s.myId; }
        bind(match) { this.match = match; return match; }
        onLeave() {}
        ${sendNowMatch[0]}
        applyRemote() {}
        shouldApplyHit() { return 'local'; }
        onMessage() {}
        update() {}
      };
    `)(sendCriticalControl, G);
    installDisconnectFidelity({ NetMatch, G });

    const session = {
      myId: 'host',
      hostId: 'host',
      state: 'match',
      _roomAttempt: 1,
      _members: new Map([['host', 'Host'], ['guest', 'Guest']]),
      tr: { broadcast: () => broadcastResult },
      _fail() { this.state = 'error'; this.tr = null; },
    };
    const nm = new NetMatch(session);
    nm.myId = 'host';
    nm.byNid = new Map();
    const actor = { nid: 1, owner: 'guest', name: 'Guest', team: 1, alive: true, hp: 100, remote: true, s3: {}, stats: {} };
    match.actors.push(actor);
    nm.byNid.set(1, actor);
    session.match = nm;
    nm.bind(match);
    return { nm, session, match, getAborts: () => aborts, getEnded: () => ended };
  };

  // Case 1: Refused nc send aborts explicitly via sendCriticalControl
  const envNc = makeEnv(false);
  envNc.nm.onLeave('guest', false);
  assert.equal(envNc.session.state, 'error');
  assert.equal(envNc.session.controlFailure?.kind, 'NO_CONTEST');
  assert.equal(envNc.getAborts(), 1);
  assert.equal(envNc.match.s3NoContest, undefined);

  // Case 2: Refused ncend send aborts explicitly and never calls netMatchEnd locally
  const envEnd = makeEnv(true);
  envEnd.nm.onLeave('guest', false);
  assert.equal(envEnd.match.s3NoContest, true);
  assert.equal(envEnd.nm.s3NoContestRemaining, NO_CONTEST_DELAY);
  envEnd.session.tr.broadcast = () => false;
  envEnd.nm.update(NO_CONTEST_DELAY);
  assert.equal(envEnd.session.state, 'error');
  assert.equal(envEnd.session.controlFailure?.kind, 'NO_CONTEST_END');
  assert.equal(envEnd.getAborts(), 1);
  assert.equal(envEnd.getEnded(), 0, 'host must not locally end match when ncend fails');
  assert.equal(envEnd.match.s3NoContestFinished, undefined);
});

// ---------------------------------------------------------------------------
// B2-P1-13: Disconnected Brella detached canopy retired via replica-retirement
// ---------------------------------------------------------------------------
test('B2-P1-13: disconnected Brella detached canopy is retired even when disconnect-fidelity wraps onLeave after brella-network', async () => {
  const { installBrellaNetwork } = await loadBrellaNetwork();
  class FakeNetMatch {
    constructor(session) {
      this.s = session;
      this.myId = session.myId;
      this.byNid = new Map();
      this.peers = new Map();
    }
    get isHost() { return this.s.hostId === this.myId; }
    bind(match) {
      this.match = match;
      for (const a of match.actors) this.byNid.set(a.nid, a);
      return match;
    }
    _sendTick() {}
    _tick() {}
    applyRemote() {}
    shouldApplyHit() { return 'local'; }
    onMessage() {}
    update() {}
    _remoteSplat() {}
    _remoteRespawn() {}
    _adopt() {}
    _remove() {}
    onLeave() {}
    dispose() {}
    _stopLoops() {}
  }
  class FakeActor { setWeapon() {} }
  class FakeProjectiles { clear() {} }

  const G = { actors: [], game: { hud: { banner() {} } } };
  // Real bootstrap order: brella-network installs first, disconnect-fidelity installs second
  installBrellaNetwork({ NetMatch: FakeNetMatch, Actor: FakeActor, Projectiles: FakeProjectiles, THREE: {}, G, WEAPONS: {} });
  installDisconnectFidelity({ NetMatch: FakeNetMatch, G });

  let removedFromParent = 0;
  let disposedMaterials = 0;
  const mat = { dispose() { disposedMaterials++; } };
  const canopyMesh = {
    removeFromParent() { removedFromParent++; },
    traverse(fn) { fn({ material: mat }); },
  };
  const flight = { mesh: canopyMesh };
  const flights = new Map([[7, flight]]);
  const actor = {
    nid: 10,
    owner: 'gone',
    name: 'BrellaPeer',
    team: 1,
    alive: true,
    hp: 100,
    remote: true,
    isBot: false,
    s3: {},
    net: { buf: [{ t: 1.5 }], cur: { t: 1.5 }, s3BrellaInvalidAt: 1.0 },
    character: {
      root: { visible: true },
      s3BrellaPresentation: {
        networkRemote: true,
        owner: 'gone',
        life: 0,
        canopy: { open: true },
        naked: 2.5,
        flights,
      },
    },
  };

  const match = { state: 'playing', duration: 180, time: 100, actors: [actor] };
  const session = { myId: 'me', hostId: 'me', _members: new Map([['me', true], ['gone', true]]) };
  const nm = new FakeNetMatch(session);
  nm.bind(match);

  nm.onLeave('gone', false);

  assert.equal(actor.s3.disconnected, true);
  assert.equal(actor.owner, null);
  assert.equal(removedFromParent, 1, 'detached canopy mesh must be removed from scene');
  assert.equal(disposedMaterials, 1, 'detached canopy material must be disposed');
  assert.equal(flight.mesh, null);
  assert.equal(flights.size, 0, 'flights map must be cleared');
  assert.equal(actor.character.s3BrellaPresentation.canopy, null);
  assert.equal(actor.character.s3BrellaPresentation.naked, 0);
  assert.equal(actor.character.s3BrellaPresentation.owner, null);
  assert.equal(actor.net.s3BrellaInvalidAt, undefined);
});
