// DUEL-20261211-COMPARE-CONDITION: bot-duel-compare.mjs pairs base/candidate matches by match id
// only. A review found that results of different experiments (other opponent, stage or the
// --no-sub-special condition) could be paired silently and produce a meaningless delta.
// compare() must refuse such pairs and still accept a matching pair.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compare } from '../../../scripts/benchmarks/bot-duel-compare.mjs';

function result(over = {}) {
  return {
    matchId: 'w__s1_t0', weapon: 'w', opponent: 's3-shooter-quickmiddle', noSubSpecial: true, stage: 'depot', seed: 1,
    subjectTeam: 0, winner: 'O', durationSec: 60,
    side: { X: { kills: 1, deaths: 5, combatVolleyHits: 1, combatVolleys: 2, cpuMs: 1 } },
    ...over,
  };
}

test('DUEL-20261211-COMPARE-CONDITION: pairs with a different opponent or condition are refused', () => {
  assert.throws(() => compare({ results: [result()] }, { results: [result({ opponent: 'shooter' })] }), /opponent/);
  assert.throws(() => compare({ results: [result()] }, { results: [result({ noSubSpecial: false })] }), /noSubSpecial/);
  assert.throws(() => compare({ results: [result()] }, { results: [result({ stage: 'other' })] }), /stage/);
});

test('DUEL-20261211-COMPARE-CONDITION control: identical conditions still compare', () => {
  assert.doesNotThrow(() => compare({ results: [result()] }, { results: [result({ side: { X: { kills: 3, deaths: 5, combatVolleyHits: 1, combatVolleys: 2, cpuMs: 1 } } })] }));
});
