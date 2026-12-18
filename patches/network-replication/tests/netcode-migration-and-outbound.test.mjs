import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { installDisconnectFidelity } from '../../splatoon3/runtime/disconnect-fidelity.mjs';
import { installRankedNetwork } from '../../splatoon3/runtime/ranked/network.mjs';

const rawNetmatch = fs.readFileSync(new URL('../../../inkwave-public/src/net/netmatch.js', import.meta.url), 'utf8');
const composedNetmatch = adaptBuildSource('src/net/netmatch.js', rawNetmatch);

function extractMethod(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `method not found: ${signature}`);
  const bodyStart = source.indexOf('{', start);
  let depth = 0;
  for (let i = bodyStart; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated method: ${signature}`);
}

function extractFunction(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `function not found: ${signature}`);
  const bodyStart = source.indexOf('{', start);
  let depth = 0;
  for (let i = bodyStart; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated function: ${signature}`);
}

function buildComposedOnLeave(overrides = {}) {
  const methodSrc = extractMethod(composedNetmatch, '  onLeave(id, hostChanged) {');
  const calls = {
    retireOwnerClock: [],
    forgetPaintPeer: [],
    clearRemoteRollerSuspension: [],
    clearRemoteDodgeClock: [],
    clearRemoteSquidroll: [],
    clearRemoteDropRoll: [],
    clearRemoteRollerPresentation: [],
    clearRemoteC1088Surge: [],
    retireNetworkGhosts: [],
    transferPaintOwner: [],
  };
  const fn = new Function(
    'retireOwnerClock', 'forgetPaintPeer', 'mapNoBots',
    'clearRemoteRollerSuspension', 'clearRemoteDodgeClock', 'clearRemoteSquidroll', 'clearRemoteDropRoll',
    'clearRemoteRollerPresentation', 'clearRemoteC1088Surge',
    'retireNetworkGhosts', 'transferPaintOwner',
    'hitSafe', 'hitAuthorityRow', 'hitFinite', 'hitClamp',
    'hitHandoffLife', 'hitHandoffEntries', 'HIT_HANDOFF_CHAIN_LIMIT', 'HIT_HANDOFF_CHAIN_TAG',
    'PLAYER', 'G',
    `return class { ${methodSrc} }.prototype.onLeave;`
  )(
    (nm, id) => calls.retireOwnerClock.push(id),
    (nm, id) => calls.forgetPaintPeer.push(id),
    overrides.mapNoBots || ((map) => map === 'range' || map === 'cargo'),
    (a) => calls.clearRemoteRollerSuspension.push(a.nid),
    (a, hard) => calls.clearRemoteDodgeClock.push([a.nid, hard]),
    (a) => calls.clearRemoteSquidroll.push(a.nid),
    (a) => calls.clearRemoteDropRoll.push(a.nid),
    (a) => calls.clearRemoteRollerPresentation.push(a.nid),
    (a) => calls.clearRemoteC1088Surge.push(a.nid),
    (a) => calls.retireNetworkGhosts.push(a.nid),
    (nm, a, to) => calls.transferPaintOwner.push([a.nid, to]),
    (n) => Number.isSafeInteger(n) && n >= 0,
    (row) => (Array.isArray(row) ? row : null),
    (n) => Number.isFinite(n),
    (n) => Math.max(0, Math.min(100, n)),
    (h) => (Array.isArray(h) ? h[1] : null),
    (h) => (Array.isArray(h) ? [h] : []),
    4,
    'chain',
    { hp: 100 },
    overrides.G || { match: null },
  );
  return { onLeave: fn, calls };
}

function makeActor({ nid, owner, isBot = false, name = 'Player', team = 0, slot = 0 }) {
  return {
    nid,
    owner,
    isBot,
    name,
    team,
    slot,
    alive: true,
    hp: 100,
    ink: 1,
    special: 0,
    respawnTimer: 0,
    remote: true,
    pos: { set() {} },
    vel: { set() {} },
    character: { setVisible() {}, root: { visible: true } },
    weaponRunner: { firing: false, charging: false },
    stats: { ink: 0, splats: 0, deaths: 0, specials: 0 },
    s3: {},
    net: { buf: [], lastLife: 1, _stormBirthAuth: { ok: true }, _adoptionSeq: 3, _adoptionTick: 10, _adoptionTickOwner: owner },
    _s3SuperJumpEpoch: 7,
    _s3SuperJumpEndedEpoch: 6,
  };
}

test('N-1: disconnect-fidelity delegates to origOnLeave, runs remote cleanup, and preserves participated humans on noBots stages', () => {
  for (const map of ['depot', 'range', 'cargo']) {
    const { onLeave, calls } = buildComposedOnLeave();
    class FakeNetMatch {}
    FakeNetMatch.prototype.onLeave = onLeave;
    FakeNetMatch.prototype.bind = function () {};
    FakeNetMatch.prototype.onMessage = function () {};
    FakeNetMatch.prototype.update = function () {};
    FakeNetMatch.prototype.dispose = function () {};

    const G = {
      match: {
        mode: 'turf',
        state: 'playing',
        duration: 180,
        timeLeft: 120, // elapsed 60s -> participated
        actors: [],
        follower: true,
      },
      projectiles: { list: [], bombs: [], specials: [] },
      particles: {},
    };
    installDisconnectFidelity({ NetMatch: FakeNetMatch, G });

    const human = makeActor({ nid: 1, owner: 'host1', isBot: false, name: 'Alice' });
    const bot = makeActor({ nid: 2, owner: 'host1', isBot: true, name: 'Bot1', slot: 1 });
    G.match.actors.push(human, bot);

    const removed = [];
    const adopted = [];
    const retiredHits = [];
    const nm = new FakeNetMatch();
    nm.match = G.match;
    nm.cfg = { map, mode: 'turf', id: 'm1' };
    nm.myId = 'client2';
    nm.isHost = true;
    nm.s = { hostId: 'client2', _members: new Set(['host1', 'client2']) };
    nm.peers = new Map([['host1', { sim: 10 }]]);
    nm.byNid = new Map([[1, human], [2, bot]]);
    nm.bossHitPending = [{ id: 'h1' }];
    nm._remove = (a) => { removed.push(a.nid); nm.byNid.delete(a.nid); };
    nm._adopt = (a) => { adopted.push(a.nid); };
    nm._retirePendingHitsForVictim = (nid) => { retiredHits.push(nid); };
    nm._retryPendingHitsForLeave = () => {};

    nm.onLeave('host1', true);

    // Participated human must stay in roster (never removed even on range / Turf cargo) and never be adopted
    assert.equal(human.s3.disconnected, true, `map=${map}: human marked disconnected`);
    assert.equal(human.s3._disconnectedOwner, undefined, `map=${map}: temporary _disconnectedOwner cleaned`);
    assert.equal(human.owner, null, `map=${map}: disconnected human owner cleared`);
    assert.equal(removed.includes(1), false, `map=${map}: participated human must not be removed`);
    assert.equal(adopted.includes(1), false, `map=${map}: participated human must not be adopted`);
    assert.equal(human._s3SuperJumpEpoch, undefined, `map=${map}: _s3SuperJumpEpoch cleaned`);
    assert.equal(human._s3SuperJumpEndedEpoch, undefined, `map=${map}: _s3SuperJumpEndedEpoch cleaned`);
    assert.equal(human.net._stormBirthAuth, null, `map=${map}: _stormBirthAuth cleared`);

    // Remote visual / ghost / pending-hit cleanups ran for the disconnected human via origOnLeave
    assert.ok(calls.clearRemoteRollerSuspension.includes(1), `map=${map}: clearRemoteRollerSuspension ran for human`);
    assert.ok(calls.clearRemoteDodgeClock.some(([nid]) => nid === 1), `map=${map}: clearRemoteDodgeClock ran for human`);
    assert.ok(calls.clearRemoteSquidroll.includes(1), `map=${map}: clearRemoteSquidroll ran for human`);
    assert.ok(calls.clearRemoteDropRoll.includes(1), `map=${map}: clearRemoteDropRoll ran for human`);
    assert.ok(calls.clearRemoteRollerPresentation.includes(1), `map=${map}: clearRemoteRollerPresentation ran for human`);
    assert.ok(calls.clearRemoteC1088Surge.includes(1), `map=${map}: clearRemoteC1088Surge ran for human`);
    assert.ok(calls.retireNetworkGhosts.includes(1), `map=${map}: retireNetworkGhosts ran for human`);
    assert.ok(retiredHits.includes(1), `map=${map}: pending hits retired for human`);

    // Peer / member / clock / paint / bossHitPending cleanup ran via origOnLeave
    assert.equal(nm.s._members.has('host1'), false, `map=${map}: _members entry removed`);
    assert.equal(nm.peers.has('host1'), false, `map=${map}: peer entry removed`);
    assert.deepEqual(calls.retireOwnerClock, ['host1']);
    assert.deepEqual(calls.forgetPaintPeer, ['host1']);
    assert.equal(nm.bossHitPending.length, 0, `map=${map}: bossHitPending cleared on hostChanged`);
    assert.equal(G.match.follower, false, `map=${map}: new host cleared follower flag`);

    // Bot migration behavior matches stage policy
    if (map === 'depot') {
      assert.deepEqual(adopted, [2], 'normal stage adopts host-owned bot on new host');
      assert.equal(bot.owner, 'client2');
    } else {
      assert.deepEqual(removed, [2], `map=${map}: Turf noBots stage removes bot while keeping human`);
      assert.deepEqual(adopted, []);
    }
  }
});

test('N-1: !participated human disconnect removes actor, retires pending hits, and delegates to origOnLeave', () => {
  const { onLeave, calls } = buildComposedOnLeave();
  class FakeNetMatch {}
  FakeNetMatch.prototype.onLeave = onLeave;
  FakeNetMatch.prototype.bind = function () {};
  FakeNetMatch.prototype.onMessage = function () {};
  FakeNetMatch.prototype.update = function () {};
  FakeNetMatch.prototype.dispose = function () {};

  const G = {
    match: { mode: 'turf', state: 'countdown', duration: 180, timeLeft: 180, actors: [], follower: true },
    projectiles: { list: [], bombs: [], specials: [] },
    particles: {},
  };
  installDisconnectFidelity({ NetMatch: FakeNetMatch, G });

  const human = makeActor({ nid: 1, owner: 'guest1', isBot: false, name: 'Bob' });
  G.match.actors.push(human);

  const removed = [];
  const retiredHits = [];
  const nm = new FakeNetMatch();
  nm.match = G.match;
  nm.cfg = { map: 'depot', mode: 'turf', id: 'm2' };
  nm.myId = 'host1';
  nm.isHost = true;
  nm.s = { hostId: 'host1', _members: new Set(['host1', 'guest1']) };
  nm.peers = new Map([['guest1', { sim: 0 }]]);
  nm.byNid = new Map([[1, human]]);
  nm.bossHitPending = [];
  nm._remove = (a) => { removed.push(a.nid); nm.byNid.delete(a.nid); };
  nm._adopt = () => { throw new Error('must not adopt removed human'); };
  nm._retirePendingHitsForVictim = (nid) => { retiredHits.push(nid); };
    nm._retryPendingHitsForLeave = () => {};

  nm.onLeave('guest1', false);

  assert.deepEqual(removed, [1]);
  assert.ok(retiredHits.includes(1));
  assert.equal(nm.s._members.has('guest1'), false);
  assert.equal(nm.peers.has('guest1'), false);
  assert.deepEqual(calls.retireOwnerClock, ['guest1']);
  assert.deepEqual(calls.forgetPaintPeer, ['guest1']);
});

test('N-1: baseline compatibility when disconnect-fidelity is not installed keeps non-bot handoff/adopt intact', () => {
  const { onLeave } = buildComposedOnLeave();
  const actor = makeActor({ nid: 5, owner: 'p1', isBot: false });
  const adopted = [];
  const nm = {
    match: { mode: 'turf', follower: true },
    cfg: { map: 'depot', mode: 'turf' },
    isHost: true,
    myId: 'p2',
    s: { hostId: 'p2', _members: new Set(['p1', 'p2']) },
    peers: new Map([['p1', { sim: 1 }]]),
    byNid: new Map([[5, actor]]),
    bossHitPending: [],
    _remove() { throw new Error('must not remove'); },
    _adopt(a) { adopted.push(a.nid); },
    _retirePendingHitsForVictim() {},
      _retryPendingHitsForLeave() {},
  };
  onLeave.call(nm, 'p1', true);
  assert.equal(actor.owner, 'p2');
  assert.deepEqual(adopted, [5]);
});

test('N-3: bind() and onLeave() retain bots on cargo in ranked modes while dropping bots on range and Turf cargo', () => {
  const { onLeave } = buildComposedOnLeave();
  for (const mode of ['zones', 'tower', 'rainmaker', 'clams']) {
    const bot = makeActor({ nid: 10, owner: 'host1', isBot: true });
    const adopted = [];
    const removed = [];
    const nm = {
      match: { mode, ranked: null, follower: true }, // also tests self-contained cfg.mode fallback when match.ranked is null
      cfg: { map: 'cargo', mode },
      isHost: true,
      myId: 'host2',
      s: { hostId: 'host2', _members: new Set(['host1', 'host2']) },
      peers: new Map([['host1', { sim: 1 }]]),
      byNid: new Map([[10, bot]]),
      bossHitPending: [],
      _remove(a) { removed.push(a.nid); },
      _adopt(a) { adopted.push(a.nid); },
      _retirePendingHitsForVictim() {},
      _retryPendingHitsForLeave() {},
    };
    onLeave.call(nm, 'host1', true);
    assert.deepEqual(removed, [], `cargo ${mode}: bot must not be dropped on host migration`);
    assert.deepEqual(adopted, [10], `cargo ${mode}: bot must be adopted by new host`);
    assert.equal(bot.owner, 'host2');
  }

  // Verify bind() retains bots on cargo in ranked mode and drops bots on Turf cargo
  assert.match(
    composedNetmatch,
    /if \(mapNoBots\(this\.cfg\.map\) && !\(this\.match\?\.ranked \|\| \(this\.cfg\?\.mode && this\.cfg\.mode !== 'turf' && this\.cfg\.mode !== 'boss'\)\)\)/,
    'bind() must guard mapNoBots with self-contained ranked check'
  );
  const bindGuardExpr = new Function(
    'mapNoBots', 'ctx',
    "return mapNoBots(ctx.cfg.map) && !(ctx.match?.ranked || (ctx.cfg?.mode && ctx.cfg.mode !== 'turf' && ctx.cfg.mode !== 'boss'));"
  );
  const mapNoBots = (m) => m === 'range' || m === 'cargo';
  assert.equal(bindGuardExpr(mapNoBots, { cfg: { map: 'cargo', mode: 'zones' }, match: { ranked: {} } }), false);
  assert.equal(bindGuardExpr(mapNoBots, { cfg: { map: 'cargo', mode: 'tower' }, match: {} }), false);
  assert.equal(bindGuardExpr(mapNoBots, { cfg: { map: 'cargo', mode: 'turf' }, match: {} }), true);
  assert.equal(bindGuardExpr(mapNoBots, { cfg: { map: 'range', mode: 'turf' }, match: {} }), true);
});

test('N-3: ranked/network.mjs skips removeActor for migrating bots while still removing leaving humans', () => {
  class FakeNetMatch {
    _sendNow() { return true; }
    _sendTick() { return true; }
    onMessage() {}
    _hostClock() {}
    onLeave() {}
    dispose() {}
  }
  const G = { time: 10 };
  installRankedNetwork({ NetMatch: FakeNetMatch, G });

  const removedIds = [];
  const nm = new FakeNetMatch();
  nm.isHost = true;
  nm.cfg = { id: 'rk1', map: 'cargo', mode: 'zones' };
  nm.s = { hostId: 'newHost' };
  nm.match = {
    mode: 'zones',
    state: 'playing',
    follower: true,
    actors: [
      { nid: 1, owner: 'oldHost', isBot: false, team: 0, slot: 0 },
      { nid: 2, owner: 'oldHost', isBot: true, team: 0, slot: 1 },
    ],
    ranked: {
      rule: { removeActor(id) { removedIds.push(id); } },
      snapshot() { return {}; },
    },
  };

  nm.onLeave('oldHost', true);
  assert.deepEqual(removedIds, ['1'], 'leaving human is removed from ranked rule, migrating bot is preserved');
});

test('N-5: applyRemote reuses frozen NET_SWIM_VISIBILITY and ROLLER_FOLD_ATTACK tables with zero per-frame allocations', () => {
  assert.ok(composedNetmatch.includes('const NET_SWIM_VISIBILITY = Object.freeze('), 'NET_SWIM_VISIBILITY frozen table present');
  assert.ok(composedNetmatch.includes('const ROLLER_FOLD_ATTACK = Object.freeze('), 'ROLLER_FOLD_ATTACK frozen table present');
  assert.equal(
    composedNetmatch.includes('a.s3.netSwimVisibility = f & F.swimVisibility ? { trail:'),
    false,
    'per-frame netSwimVisibility object literal removed'
  );
  assert.equal(
    composedNetmatch.includes('a.s3RollerFoldAttack = { vertical:'),
    false,
    'per-frame s3RollerFoldAttack object literal removed'
  );

  // Extract and evaluate the frozen tables directly from composedNetmatch
  const swimLine = composedNetmatch.split('\n').find(l => l.startsWith('const NET_SWIM_VISIBILITY ='));
  const foldLine = composedNetmatch.split('\n').find(l => l.startsWith('const ROLLER_FOLD_ATTACK ='));
  const { NET_SWIM_VISIBILITY, ROLLER_FOLD_ATTACK } = new Function(`${swimLine}\n${foldLine}\nreturn { NET_SWIM_VISIBILITY, ROLLER_FOLD_ATTACK };`)();

  assert.equal(Object.isFrozen(NET_SWIM_VISIBILITY), true);
  assert.equal(NET_SWIM_VISIBILITY.length, 4);
  for (const entry of NET_SWIM_VISIBILITY) assert.equal(Object.isFrozen(entry), true);
  assert.deepEqual(NET_SWIM_VISIBILITY[0], { trail: true, splash: true });
  assert.deepEqual(NET_SWIM_VISIBILITY[1], { trail: false, splash: true });
  assert.deepEqual(NET_SWIM_VISIBILITY[2], { trail: true, splash: false });
  assert.deepEqual(NET_SWIM_VISIBILITY[3], { trail: false, splash: false });

  assert.equal(Object.isFrozen(ROLLER_FOLD_ATTACK), true);
  assert.equal(Object.isFrozen(ROLLER_FOLD_ATTACK[0]), true);
  assert.equal(Object.isFrozen(ROLLER_FOLD_ATTACK[1]), true);
  assert.deepEqual(ROLLER_FOLD_ATTACK[0], { vertical: false });
  assert.deepEqual(ROLLER_FOLD_ATTACK[1], { vertical: true });
});

test('N-5: unpackActor skips redundant readHitAuthorityState inside _tick while decoding hitParent standalone', () => {
  const unpackSrc = extractFunction(composedNetmatch, 'function unpackActor(s, ts) {');
  let readCount = 0;
  const unpackActor = new Function(
    'readHitAuthorityState',
    `${unpackSrc}\nreturn unpackActor;`
  )((raw, life) => {
    readCount++;
    return [life ?? 1, 2, ['parentOwner', 1, 3, 0, 72]];
  });

  const sampleRow = [
    1, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    1, 100, 1, 0, 1, 0, 0, 0, 0, 0,
    0, 0, 0, null, null, [1, 1, 2, ['parentOwner', 1, 3, 0, 72]],
  ];

  // Standalone call (e.g. unit tests) decodes hitParent
  const standalone = unpackActor(sampleRow, 10);
  assert.equal(readCount, 1);
  assert.deepEqual(standalone.hitParent, ['parentOwner', 1, 3, 0, 72]);

  // Inside _tick(), unpackActor._skipHit suppresses the duplicate readHitAuthorityState call
  readCount = 0;
  unpackActor._skipHit = true;
  let duringTick;
  try {
    duringTick = unpackActor(sampleRow, 10);
  } finally {
    unpackActor._skipHit = false;
  }
  assert.equal(readCount, 0, 'unpackActor must not call readHitAuthorityState while _skipHit is active');
  assert.equal(duringTick.hitParent, null);

  // Verify composed _tick wraps the actor loop with unpackActor._skipHit = true ... finally { unpackActor._skipHit = false; }
  assert.ok(composedNetmatch.includes('unpackActor._skipHit = true;\n    try {'), '_tick enables _skipHit before actor loop');
  assert.ok(composedNetmatch.includes('} finally { unpackActor._skipHit = false; }'), '_tick restores _skipHit in finally');
});
