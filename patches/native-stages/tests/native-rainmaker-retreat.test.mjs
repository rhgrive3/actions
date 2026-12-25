import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adaptNativeStages } from '../adapter.mjs';
import { nativeArenaBasis } from '../runtime/native-spawn.mjs';

const ranked = new URL('../../splatoon3/runtime/ranked/', import.meta.url);
const nativeSpawn = new URL('../runtime/native-spawn.mjs', import.meta.url);
// Only host rule code is evaluated: the native barrel's coordinate export
// is loaded at its original source, without bringing a renderer into Node.
const sourceURL = (file, redirects = {}) => {
  const url = new URL(file, ranked);
  const source = adaptNativeStages('patches/splatoon3/runtime/ranked/' + file, readFileSync(url, 'utf8'))
    .replace(/from (['"])(\.[^'"]+)\1/g, (_, _q, specifier) =>
      'from ' + JSON.stringify(redirects[specifier] ?? new URL(specifier, url).href));
  return 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
};
const rainmakerURL = sourceURL('rainmaker.mjs', { '../../../native-stages/runtime/engine.mjs': nativeSpawn.href });
const { RAINMAKER_BARRIER_MAX } = await import(rainmakerURL);
const { RankedEngine } = await import(sourceURL('engine.mjs', { './rainmaker.mjs': rainmakerURL }));
const dt = 1 / 60;
const deck = [20, 8, 9];
const perpendicular = (axis, p, shift, side) =>
  [p[0] + axis[0] * shift + axis[1] * side, p[1], p[2] + axis[1] * shift - axis[0] * side];
const axes = [
  ['native Wahoo orientation', [-85, 85], [0, 0]],
  ['native diagonal orientation', [60, -60], [-80, 80]],
  ['legacy Z', null, null],
];
function makeStage(x, z) {
  const native = !!x;
  const basis = native && nativeArenaBasis({ native: true, spawnPads: [[x[0], 0, z[0]], [x[1], 0, z[1]]] });
  const axis = native ? [basis.forward.x, basis.forward.z] : [0, 1];
  const center = deck[0] * axis[0] + deck[2] * axis[1];
  const at = (progress, side = 0) => perpendicular(axis, deck, progress, side);
  const stage = { id: 'retreat-axis-unit', rainmaker: {
    center: deck, retreatZ: [center - 40, center + 40], goals: [at(80), at(-80)],
    ...(native ? { nativeRetreatAxis: axis } : {}),
  } };
  return { axis, native, at, stage };
}
function repick({ at, stage }, team, position = at(team ? 25 : -25, team ? -8 : 8)) {
  const actor = { id: 'carrier', team, pos: deck.slice(), grounded: true, alive: true };
  const e = new RankedEngine('rainmaker', stage);
  const hit = { team, kind: 'Shooter', damage: RAINMAKER_BARRIER_MAX };
  const tick = (barrierHits = []) => e.update(dt, { actors: [actor], barrierHits });
  tick([hit]);
  assert.equal(e.rule.state.carrier, actor.id);
  actor.pos = position;
  tick(); actor.alive = false; tick();
  assert.equal(e.rule.state.lastDropReason, 'death');
  assert.deepEqual(e.rule.state.pos, position);
  for (let i = 0; i < 180; i++) tick();
  actor.alive = true;
  tick([hit]);
  assert.equal(e.rule.state.carrier, actor.id);
  return { actor, e, tick };
}

for (const [label, x, z] of axes) for (const team of [0, 1]) {
  test(label + ': repick, lateral travel, and genuine retreat are consistent for team ' + team, () => {
    const fixture = makeStage(x, z);
    const { actor, e, tick } = repick(fixture, team);
    const state = e.rule.state;
    assert.equal(state.retreatRate, 1, 'standing on the pickup point is not retreating');
    assert.equal(state.holderTime, dt);
    assert.equal(state.pickupZ, actor.pos[2], 'the old snapshot field stays world Z');
    assert.equal(Object.hasOwn(state, 'pickupProjection'), fixture.native);
    const own = team ? 1 : -1;
    actor.pos = perpendicular(fixture.axis, actor.pos, 0, own * 14);
    tick();
    assert.equal(state.retreatRate, 1, 'moving sideways does not shorten the clock');
    actor.pos = perpendicular(fixture.axis, actor.pos, own * 2, 0);
    tick();
    assert.equal(state.retreatRate, 4, 'crossing the actual pickup line still incurs retreat');
    const promoted = new RankedEngine('rainmaker', fixture.stage);
    assert.equal(promoted.restore(JSON.parse(JSON.stringify(e.snapshot()))), true);
    const next = { actors: [actor] };
    promoted.update(dt, next);
    e.update(dt, next);
    assert.deepEqual(promoted.snapshot(), e.snapshot(), 'host handoff preserves the current pickup line');
  });

  for (const ownHalf of [true, false]) for (const loss of ['fall', 'timeout']) {
    test(label + ': ' + loss + ' on the ' + (ownHalf ? 'own' : 'opposing') + ' half for team ' + team, () => {
      const fixture = makeStage(x, z);
      const side = (team === 0 ? -1 : 1) * (ownHalf ? 1 : -1);
      const pos = fixture.at(side * 25, side * 8);
      const { actor, e, tick } = repick(fixture, team, pos);
      if (loss === 'fall') {
        actor.grounded = false;
        actor.pos = [pos[0], -50, pos[2]];
        e.update(dt, { actors: [actor], floorAt: () => null, fallDeathY: -40 });
      } else {
        let ticks = 1;
        while (e.rule.state.carrier !== null && ticks < 3602) { tick(); ticks++; }
        assert.ok(Math.abs(ticks - 3600) <= 1, 'a stationary carrier gets the full 60 seconds');
      }
      assert.equal(e.rule.state.carrier, null);
      assert.equal(e.rule.state.lastDropReason, loss);
      assert.deepEqual(e.rule.state.pos, ownHalf ? deck : pos);
      assert.ok(e.events.some(event => event.kind === (ownHalf ? 'rainmaker-reset' : 'rainmaker-drop') && event.reason === loss));
    });
  }
}

test('an old native snapshot does not mistake world Z for the pickup line', () => {
  const fixture = makeStage([-85, 85], [0, 0]);
  const { actor, e } = repick(fixture, 0);
  const promoted = new RankedEngine('rainmaker', fixture.stage);
  const invalid = e.snapshot();
  invalid.rule.pickupProjection = 'not a coordinate';
  assert.equal(promoted.restore(invalid), false);
  const snapshot = JSON.parse(JSON.stringify(e.snapshot()));
  delete snapshot.rule.pickupProjection;
  assert.equal(promoted.restore(snapshot), true);
  promoted.update(dt, { actors: [actor] });
  assert.equal(promoted.rule.state.retreatRate, 1);
  actor.pos = fixture.at(-41, 0);
  promoted.update(dt, { actors: [actor] });
  assert.equal(promoted.rule.state.retreatRate, 4, 'the static boundary still applies without a transferable pickup line');
});
