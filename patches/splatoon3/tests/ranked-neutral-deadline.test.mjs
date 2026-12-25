import assert from 'node:assert/strict';
import test from 'node:test';
import { FixedClock } from '../runtime/clock.mjs';
import { RankedEngine } from '../runtime/ranked/engine.mjs';

const dt = 1 / 60, last = 300 * 60;
const stage = {
  id: 'ranked-neutral-horn',
  zones: [{ center: [0, 0, 0], size: [8, 8] }],
  tower: { path: [[0, 0, -20], [0, 0, 0], [0, 0, 20]], centerIndex: 1, checkpoints: [[], []], speed: 2, halfSize: 1.4 },
};

const rider = (engine, team) =>
  ({ id: String(team), team, pos: engine.rule.state.position, onTower: true, grounded: true, alive: true });
const cases = {
  tower: { boundary: 300, prior: [90, 100], timedOut: 'tower-neutralized' },
  zones: { boundary: 600, prior: [80, 100], timedOut: 'zones-neutral-timeout' },
};
function fullRegulation(mode, hz, vacant, { resume = false, reclaimed = false } = {}) {
  let e = new RankedEngine(mode, stage);
  const vacancyStart = last - vacant, clock = new FixedClock(), events = [];
  let tick = 0;
  const isRelevant = event => ['tower-capture', 'zone-capture', 'zone-neutral', 'overtime', 'finish'].includes(event.kind);
  for (let i = 0; i < 300 * hz; i++) clock.advance(1 / hz, step => {
    tick++;
    if (resume && tick === last) {
      const next = new RankedEngine(mode, stage);
      assert.equal(next.restore(JSON.parse(JSON.stringify(e.snapshot()))), true);
      e = next;
    }
    if (mode === 'tower') {
      const team = tick <= 60 ? 0 : tick === vacancyStart || reclaimed && tick === last - 1 ? 1 : -1;
      e.update(step, { actors: team < 0 ? [] : [rider(e, team)] });
    } else {
      const weights = tick <= 720 ? [1, 0] : tick === 721 ? [0, .5]
        : tick === vacancyStart - 1 || reclaimed && tick === last - 1 ? [0, 1]
        : tick === vacancyStart ? [.5, 0] : [0, 0];
      e.update(step, { actors: [], zoneCoverage: [weights] });
    }
    events.push(...e.events.splice(0).filter(isRelevant).map(event => ({ ...event, tick })));
  });
  assert.equal(tick, last);
  assert.equal(e.time, 0);
  return { e, events };
}
const empty = { actors: [], zoneCoverage: [[0, 0]] };

for (const [mode, { boundary, prior, timedOut }] of Object.entries(cases)) {
  test(mode + ': the occupied, exact, and expired windows agree across 30/60/120/144 Hz', () => {
    for (const hz of [30, 60, 120, 144]) for (const extra of [-1, 0, 1]) {
      const { e, events } = fullRegulation(mode, hz, boundary + extra);
      assert.deepEqual(e.counts, prior);
      if (extra === -1) {
        assert.equal(e.winner, null, 'a complete fixed tick still remains in the neutral window');
        assert.equal(e.overtime, true);
        e.update(dt, empty);
        assert.equal(e.winner, 0);
        assert.equal(e.reason, timedOut);
      } else {
        assert.equal(e.overtime, false, 'no extra chance after the full neutral window');
        assert.equal(e.winner, 0);
        assert.equal(e.reason, 'time');
        const countsAtHorn = e.counts.slice();
        for (let i = 0; i < 900; i++) e.update(dt, mode === 'tower'
          ? { actors: [rider(e, 1)] } : { ...empty, zoneCoverage: [[0, 1]] });
        assert.deepEqual(e.counts, countsAtHorn, 'late reboarding/retaking cannot reverse this result');
        assert.equal(e.winner, 0);
      }
      if (extra === 0 && mode === 'tower') {
        assert.deepEqual(events.filter(event => event.tick === last).map(event => [event.kind, event.team]), [
          ['tower-capture', -1], ['finish', 0],
        ], 'normal neutral notice still precedes the finish event in the same tick');
      }
    }
  });

  test(mode + ': an occupied objective renews the window, including after JSON handoff', () => {
    const recovered = fullRegulation(mode, 60, boundary, { resume: true, reclaimed: true }).e;
    assert.equal(recovered.winner, null);
    assert.equal(recovered.overtime, true);
    assert.equal(recovered.rule.state.controllingTeam, 1);
    if (mode === 'tower') assert.ok(recovered.rule.state.emptySeconds < .02);
    else assert.equal(recovered.rule.state.neutralSeconds, 0);
    const expired = fullRegulation(mode, 60, boundary, { resume: true }).e;
    assert.equal(expired.winner, 0);
    assert.equal(expired.overtime, false);
  });
}
