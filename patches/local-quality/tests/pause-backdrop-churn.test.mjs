import test from 'node:test';
import assert from 'node:assert/strict';
import { notePausedWorldChange, pausedWorldFrame } from '../idle-resources.mjs';
import { updatePropQuality } from '../world-quality.mjs';

function makePausedFixture() {
  const settings = {
    quality: 'high',
    shadows: true,
    bloom: true,
    fov: 82,
    cameraShake: true,
    colorblind: false,
    timeOfDay: 'day',
    gyro: false,
  };
  const game = {
    match: { paused: true, attract: false },
    settings,
    showcase: { fullFrame: false },
    R: { dynScale: 1, q: { pixelRatio: 1, shadowSize: 2048, msaa: 0, bloom: true, ao: false } },
  };
  const G = {
    level: {},
    netm: null,
    camera: {
      position: { x: 0, y: 2, z: 5 },
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
      fov: 82,
      aspect: 1.5,
      near: 0.1,
      far: 200,
      zoom: 1,
    },
    renderer: {
      domElement: { width: 800, height: 600, addEventListener() {}, removeEventListener() {} },
      getPixelRatio: () => 1,
      autoClear: true,
      toneMapping: 0,
      toneMappingExposure: 1,
      outputColorSpace: 'srgb',
      shadowMap: { enabled: true, autoUpdate: false },
    },
    env: { theme: 'day', reflections: true, reflScale: 1, _marina: false, _farRT: null },
  };
  const viewport = { innerWidth: 800, innerHeight: 600, devicePixelRatio: 1 };
  return { game, G, viewport };
}

test('live-match pause ignores gyro, cameraShake, and colorblind changes while redrawing on backdrop settings', () => {
  const { game, G, viewport } = makePausedFixture();

  const first = pausedWorldFrame(game, G, viewport);
  assert.equal(first.paused, true);
  assert.equal(first.draw, true);
  first.commit();

  assert.equal(pausedWorldFrame(game, G, viewport).draw, false);

  for (const [key, value] of [
    ['gyro', true],
    ['cameraShake', false],
    ['colorblind', true],
  ]) {
    notePausedWorldChange(game, { [key]: value });
    game.settings[key] = value;
    assert.equal(game._pausedWorldRevision || 0, 0, `${key} must not bump paused world revision during a live match`);
    const status = pausedWorldFrame(game, G, viewport);
    assert.equal(status.paused, true);
    assert.equal(status.draw, false, `${key} must not trigger a paused backdrop redraw during a live match`);
  }

  for (const [key, value] of [
    ['quality', 'medium'],
    ['shadows', false],
    ['bloom', false],
    ['fov', 75],
    ['timeOfDay', 'night'],
  ]) {
    const prevRev = game._pausedWorldRevision || 0;
    notePausedWorldChange(game, { [key]: value });
    assert.equal(game._pausedWorldRevision, prevRev + 1, `${key} must bump paused world revision`);
    game.settings[key] = value;
    const status = pausedWorldFrame(game, G, viewport);
    assert.equal(status.paused, true);
    assert.equal(status.draw, true, `${key} must trigger a paused backdrop redraw`);
    status.commit();
    assert.equal(pausedWorldFrame(game, G, viewport).draw, false, `${key} redraw settles after commit`);
  }
});

test('notePausedWorldChange still invalidates colorblind outside a live match', () => {
  const attractGame = {
    match: { paused: true, attract: true },
    settings: { colorblind: false },
  };
  notePausedWorldChange(attractGame, { colorblind: true });
  assert.equal(attractGame._pausedWorldRevision, 1, 'colorblind change in attract mode invalidates backdrop');

  const menuGame = {
    match: null,
    settings: { colorblind: false },
  };
  notePausedWorldChange(menuGame, { colorblind: true });
  assert.equal(menuGame._pausedWorldRevision, 1, 'colorblind change without a live match invalidates backdrop');
});

test('updatePropQuality skips clear/build on high <-> ultra toggles and rebuilds when qf changes', () => {
  const calls = { clear: 0, add: 0, build: 0, team: 0, night: 0, shadowRoots: 0, invalidate: 0 };
  const props = {
    quality: 'high',
    qf: 1,
    clear() { calls.clear++; },
    add() { calls.add++; },
    build() { calls.build++; },
    setTeamColors() { calls.team++; },
  };
  const game = {
    layoutId: 'arena-1',
    props,
    teamColors: ['#ff0000', '#0000ff'],
    shadowCache: { invalidate() { calls.invalidate++; } },
    _applyNight() { calls.night++; },
    _shadowRoots() { calls.shadowRoots++; },
  };
  const dressingFn = () => [{ type: 'crate' }, { type: 'cone' }];

  assert.equal(updatePropQuality(game, 'ultra', dressingFn), false, 'high -> ultra skips rebuild');
  assert.equal(props.quality, 'ultra');
  assert.equal(props.qf, 1);
  assert.equal(calls.clear, 0);
  assert.equal(calls.build, 0);

  assert.equal(updatePropQuality(game, 'high', dressingFn), false, 'ultra -> high skips rebuild');
  assert.equal(props.quality, 'high');
  assert.equal(props.qf, 1);
  assert.equal(calls.clear, 0);
  assert.equal(calls.build, 0);

  assert.equal(updatePropQuality(game, 'medium', dressingFn), true, 'high -> medium rebuilds props');
  assert.equal(props.quality, 'medium');
  assert.equal(props.qf, 0.8);
  assert.equal(calls.clear, 1);
  assert.equal(calls.add, 2);
  assert.equal(calls.build, 1);
  assert.equal(calls.team, 1);
  assert.equal(calls.night, 1);
  assert.equal(calls.shadowRoots, 1);
  assert.equal(calls.invalidate, 1);

  assert.equal(updatePropQuality(game, 'low', dressingFn), true, 'medium -> low rebuilds props');
  assert.equal(props.quality, 'low');
  assert.equal(props.qf, 0.6);
  assert.equal(calls.clear, 2);
  assert.equal(calls.build, 2);

  assert.equal(updatePropQuality(game, 'ultra', dressingFn), true, 'low -> ultra rebuilds props');
  assert.equal(props.quality, 'ultra');
  assert.equal(props.qf, 1);
  assert.equal(calls.clear, 3);
  assert.equal(calls.build, 3);
});

test('updatePropQuality does not skip initial build when props.quality is unset', () => {
  let clears = 0;
  let builds = 0;
  const props = {
    qf: 1,
    clear() { clears++; },
    build() { builds++; },
  };
  const game = { layoutId: 'arena-1', props };

  assert.equal(updatePropQuality(game, 'high'), true);
  assert.equal(props.quality, 'high');
  assert.equal(props.qf, 1);
  assert.equal(clears, 1);
  assert.equal(builds, 1);
});
