import assert from 'node:assert/strict';
import test from 'node:test';
import {startScenarioMatch} from './match.mjs';

function fixture() {
  const outgoing = {attract: true, mode: 'turf', actors: [], local: null, state: 'playing'};
  const player = {isLocal: true, alive: true, weaponId: 'shooter'};
  const match = {attract: false, mode: 'turf', actors: [player], local: player, state: 'intro', paused: false};
  const G = {mode: 'menu', match: outgoing, local: null};
  const game = {
    match: outgoing, mapDef: {id: 'tidewater'}, _skipRender: false, frozen: false,
    debug: {
      freeze: () => { game.frozen = true; },
      unfreeze: () => { game.frozen = false; },
      freezeBots: () => { game.botsFrozen = true; },
    },
    api: {startMatch: () => assert.fail('QA must receive errors from the core API')},
    async startMatch() {
      assert.equal(game.frozen, true);
      game.match = G.match = match;
      G.local = player;
      G.mode = 'match';
    },
    _frame() {
      assert.equal(game._skipRender, true);
      match.state = 'playing';
    },
  };
  return {game, G, match, player, outgoing};
}

const config = {mapId: 'tidewater', weapon: 'shooter', mode: 'turf', bots: false};
const signal = () => new AbortController().signal;

test('the real match owner and local player are reported after the intro', async () => {
  const {game, G, match} = fixture();
  const prepared = await startScenarioMatch(game, G, config, signal());
  assert.equal(prepared.match, match);
  assert.deepEqual(prepared.actual, {
    mapId: 'tidewater', weapon: 'shooter', mode: 'turf', state: 'playing',
    attract: false, paused: false, alive: true, actors: 1, localOwned: true,
  });
  assert.equal(game._skipRender, false);
  assert.equal(game.frozen, true);
  assert.equal(game.botsFrozen, true);
});

test('audio admission failure on a title demo reaches QA with the actual state', async () => {
  const {game, G} = fixture();
  game.startMatch = async () => { throw new Error('音声出力の有効化が必要です'); };
  await assert.rejects(startScenarioMatch(game, G, config, signal()), /Match start failed.*"weapon":null.*"attract":true.*音声出力の有効化/);
  assert.equal(game.frozen, false);
});

test('a replacement during intro cannot complete the requested scenario', async () => {
  const {game, G, outgoing} = fixture();
  game._frame = () => { game.match = G.match = outgoing; G.local = null; };
  await assert.rejects(startScenarioMatch(game, G, config, signal()), /Intro did not produce.*"localOwned":false/);
  assert.equal(game._skipRender, false);
  assert.equal(game.frozen, false);
});

test('mode fallback reports both values and leaves the game unfrozen', async () => {
  const {game, G} = fixture();
  await assert.rejects(startScenarioMatch(game, G, {...config, mode: 'boss'}, signal()),
    /Match selection differs.*"mode":"boss".*"mode":"turf"/);
  assert.equal(game.frozen, false);
});
