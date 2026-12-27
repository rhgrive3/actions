import { workerViewDeps } from './match-worker-vm-deps.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { applyMatchInsights, installMatchInsights, resetInsights, snapshotMatchInsights, summarizeInsights } from '../runtime/match-insights.mjs';
import { fields, packActor, packFields, presentWake, replayPaint, restore, withRandom, workerEventRow } from '../runtime/match-bridge.mjs';
import { attachResultDetails } from '../runtime/results-detail.mjs';
import { applyWorkerHudActor, presentWorkerWipeout } from '../runtime/match-worker-hud.mjs';
import { applyWorkerSpecial, workerSpecialPoseChanged } from '../runtime/match-bridge.mjs';

// Use the actual Worker event capture and whole view apply function. A deterministic
// projectile fixture creates legal delayed accepts without relying on camera or GPU.
const view = readFileSync(new URL('../runtime/match-view.mjs', import.meta.url), 'utf8')
  .replace(/^import [^;]+;/gm, '').replaceAll('export function', 'function');
const simulation = readFileSync(new URL('../runtime/match-simulation.mjs', import.meta.url), 'utf8');
const capture = simulation.match(/  if \(!verify\)\n    for \(const name of \[[\s\S]*?\n    }\n(?=  if \(!verify\) for \(const actor of m\.actors\) trackWorkerCompactCanopy\(actor, emit\);\n  m\.actors\.forEach)/)[0];
const clone = value => structuredClone(value);
const makeActor = (name, team) => ({
  name, team, weaponId: 'shooter', hp: 100, stats: {}, s3: {}, anim: { localMove: {} }, intent: {}, weaponRunner: {},
  character: { visible: true, root: { position: { fromArray() {} }, quaternion: { fromArray() {} } } },
});
function realm({ collect = true } = {}) {
  const actors = [makeActor('alpha', 0), makeActor('beta', 1), makeActor('gamma', 1)];
  const m = { actors, state: 'playing' }, listeners = new Map();
  const on = (k, fn) => (listeners.get(k) ?? listeners.set(k, []).get(k)).push(fn);
  const emit = (k, value) => { for (const fn of listeners.get(k) || []) fn(value); };
  class Projectiles {
    _push(p) { return p; }
    _step(p, victim, damage) {
      victim.hp -= damage;
      emit('hit', { attacker: p.owner, victim, damage, weaponId: p.wid });
    }
  }
  const G = { match: m, game: {}, rig: {}, actors, paint: { useFixedPaintClock() {}, counts: [0, 0], grid: [] },
    projectiles: { list: [], bombs: [], inkFlight: {}, _syncChargingSights() {}, _draw() {} } };
  if (collect) installMatchInsights({ Projectiles, G, on });
  resetInsights(actors);
  const present = vm.runInNewContext(view + '\npresent', {
    ...workerViewDeps,
    emit, applyMatchInsights, applyWorkerHudActor, presentWorkerWipeout, applyWorkerSpecial, workerSpecialPoseChanged,
    advanceIntroPresentation() {}, fields, presentWake, replayPaint, restore, withRandom, THREE: {},
  });
  return { m, G, actors, on, emit, present, projectiles: new Projectiles() };
}
const detail = r => attachResultDetails({ players: r.actors.map(({name,team}) => ({name,team})) }, r.m).players[0].detail;
function execute(r, order) {
  const [a, b, c] = r.actors;
  const shots = [];
  for (const action of order) {
    if (action === 'fire') {
      shots.push(r.projectiles._push({ owner: a, wid: a.weaponId }));
      r.emit('weapon:fire', { actor: a });
    } else if (action === 'sub') r.emit('bomb:throw', { actor: a });
    else {
      const [shot, otherTarget] = Array.isArray(action) ? action : [action, false];
      r.projectiles._step(shots[shot], otherTarget ? c : b, 20);
    }
  }
  return [b.hp, c.hp];
}
const packet = (actors, events, state, resultInsights) => ({
  state, targets: [], events, resultInsights,
  actors: actors.map(a => ({ body: packActor({ hp: a.hp }), stats: packFields(a.stats), intent: packFields(a.intent),
    anim: packFields(a.anim), s3: packFields(a.s3), runner: packFields(a.weaponRunner), move: {}, visible: true })),
  shots: [], bombs: [], cells: new Uint32Array(), atlas: new Float64Array(), counts: [0, 0],
});
for (const [label, order, expected] of [
  ['reversed delayed hits across a miss, plus a distinct target', ['fire','fire','fire',2,0,[0,true],'sub'], [3,2,3,60,1,2/3]],
  ['same order delayed hits', ['fire','fire',0,1], [2,2,2,40,0,1]],
  ['non-delayed hits', ['fire',0,'fire',1], [2,2,2,40,0,1]],
  ['all misses', ['fire','fire'], [2,0,0,0,0,0]],
]) test(label, () => {
  const baseline = realm(), worker = realm(), page = realm(), events = [];
  page.m._workerAuthorityInsights = true;
  vm.runInNewContext(capture, { verify: false, events, workerEventRow, G: worker.G, game:{s3Clock:{ticks:0}}, bombBirths:new WeakMap(), on: worker.on, m: worker.m });
  const hp = execute(worker, order);
  assert.deepEqual(execute(baseline, order), hp);

  let fires = 0, terminal;
  page.on('weapon:fire', () => fires++);
  page.on('match:state', ({ state }) => { if (state === 'judge') terminal = detail(page); });
  const cut = Math.floor(events.length / 2);
  page.present(page.G, page.m, packet(worker.actors, clone(events.slice(0, cut)), 'playing'), true);
  assert.equal(page.actors[0].s3Insights.attacks, 0, 'presentation sends audio, not counting attacks');
  assert.equal(page.actors[0]._workerResultInsights, undefined);
  const tail = clone(events.slice(cut));
  tail.push(['state', 'judge', null]);
  page.present(page.G, page.m, packet(worker.actors, tail, 'judge', clone(snapshotMatchInsights(worker.actors))), true);
  assert.deepEqual(terminal, detail(baseline), 'ready before any judge listeners read it');
  const row = detail(page);
  assert.deepEqual([row.attacks, row.landed, row.hits, row.damage, row.subs, row.accuracy], expected);
  assert.equal(fires, expected[0], 'existing presentation events are still emitted');
  assert.deepEqual(page.actors.slice(1).map(a => a.hp), hp, 'authoritative health is unchanged');
  assert.equal(page.m._presentingWorkerReply, undefined);

  resetInsights(page.actors);
  assert.equal(summarizeInsights(page.actors[0]).attacks, 0, 'retired result cannot leak into a new game');
  assert.equal(page.actors[0]._workerResultInsights, undefined);
});

test('legacy replay keeps its historical counting; malformed summary does not partially overwrite rows', () => {
  const page = realm(), [a, b] = page.actors;
  page.present(page.G, page.m, packet(page.actors, [
    ['weapon:fire', {body:{}, refs:{actor:0}}],
    ['hit',{body:{damage:20,weaponId:'shooter'},refs:{attacker:0,victim:1}}],
  ],'playing'), true);
  assert.equal(detail(page).accuracy, 1);
  applyMatchInsights(page.actors, [[2,2,2,30,1],[1,2,0,0,0],null]);
  assert.equal(a._workerResultInsights, undefined);
  assert.equal(b._workerResultInsights, undefined);
});
