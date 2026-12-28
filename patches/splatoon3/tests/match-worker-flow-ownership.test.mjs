import { workerViewDeps } from './match-worker-vm-deps.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture } from './source-fixture.mjs';

// Exercise the shipped view and Flow, not a reimplementation of their decisions.
function compiledView(f) {
  const read = name => adaptBuildSource('patches/splatoon3/runtime/' + name + '.mjs',
    readFileSync(new URL('../runtime/' + name + '.mjs', import.meta.url), 'utf8'));
  const view = read('match-view').replace(/^import .*;$/gm, '').replaceAll('export function', 'function');
  const intro = read('intro-presentation').replaceAll('export function', 'function');
  const bridge = (read('match-rows') + '\n' + read('match-bridge')).replace(/^import .*;$/gm, '').replace(/^export /gm, '');
  const simulation = read('match-simulation');
  const relays = simulation.match(/  if \(!verify\)\n    for \(const name of \[[\s\S]*?\n    }\n(?=  if \(!verify\) for \(const actor of m\.actors\) trackWorkerCompactCanopy\(actor, emit\);\n  m\.actors\.forEach)/);
  assert.ok(relays, 'real Worker event relay');
  // State, sound and model rendering aren't needed for this paint/event proof.
  return vm.runInNewContext(bridge + '\n' + intro + '\n' + view +
    '\n({ present, attachRelay: (verify, m, on, events, G) => { const game={s3Clock:{ticks:0}}, bombBirths=new WeakMap(); ' + relays[0] + ' } })',
    { ...workerViewDeps, THREE: f.THREE, emit: f.emit });
}

async function setup(mode) {
  const f = await fixture({ productionComposition: true, compositionOptions: {}, adaptRuntime: adaptBuildSource });
  const { G, THREE } = f;
  const { present, attachRelay } = compiledView(f);
  const actors = Array.from({ length: 6 }, (_, i) => f.make('shooter'));
  for (const [i, a] of actors.entries()) {
    a.team = i === 0 || i === 5 ? 0 : 1;
    a.nid = i;
    a.alive = true;
    a.isBot = true;
    a.pos.set(3, 0, 3);
    a.netLife = 1;
    a.stats.assists = a.stats.deaths = 0;
  }
  const splats = [], awards = [], wire = [], replayed = [];
  const m = G.match = { mode: 'turf', state: 'playing', actors };
  if (mode === 'view' || mode === 'verify') m._simulationOwner = { ownsJumpAim: mode === 'view' };
  if (mode === 'network' || mode === 'remote') G.netm = { match: m, isHost: true, claimFirstSplat: () => true };
  if (mode === 'remote') actors[0].remote = true;
  G.rig = {};
  G.game = {};
  G.paint = {
    level: { faces: [{ id: 0 }] }, dryMesh: { visible: false }, _dryU: { uDry: { value: 0 } },
    _pushQuad(face, ...args) { replayed.push([face.id, ...args]); },
    _drawQuads() {}, useFixedPaintClock() {}, counts: [0, 0], grid: new Uint8Array(4),
    splat(p, radius, team, opts) { splats.push([[p.x, p.y, p.z], radius, team, opts.kind, opts.claimOwner?.nid]); return 0; },
  };
  G.projectiles = { list: [], bombs: [], inkFlight: {}, _syncChargingSights() {}, _draw() {} };
  f.on('actor:flow', ({ actor, active }) => awards.push([actor.nid, active]));
  if (mode === 'worker') attachRelay(false, m, f.on, wire, G);
  function reply(time, events, atlas = [], cells = []) {
    present(G, m, { events, atlas, cells, targets: [], time, paintTime: time, remaining: 180 - time,
      state: 'playing', stateT: time, actors: [], shots: [], bombs: [], counts: [1, 0] });
  }
  return { ...f, m, actors, splats, awards, replayed, wire, reply };
}

function setVictim(h, i) {
  const victim = h.actors[1 + (i - 1) % 4];
  victim.netLife = 1 + Math.floor((i - 1) / 4);
  victim.stats.deaths = victim.netLife;
  return victim;
}

function kill(h, i) {
  h.G.time = i;
  h.emit('splatted', { attacker: h.actors[0], victim: setVictim(h, i), cause: 'shot' });
}

test('Worker splatted replies update Flow/HUD without restamping authoritative ink', async () => {
  const worker = await setup('worker'), view = await setup('view');
  const off = await setup('off'), verify = await setup('verify');
  const network = await setup('network'), remote = await setup('remote');
  // A paint command sent by the Worker is still submitted even in the reply
  // which activates Flow. A local Flow stamp at this newer time is not.
  const packet = [0, 1, 2, 1, 2, 1.5, 1.5, 0, .6, 0, .5, 0, 0, 0, 0, 3, 1, 2, -1, 0];
  for (let i = 1; i <= 9; i++) {
    for (const h of [worker, off, verify, network, remote]) kill(h, i);
    setVictim(view, i);
    view.reply(i, worker.wire.splice(0), i >= 3 ? new Float64Array(packet) : [], i >= 3 ? [0, 1] : []);
  }
  assert.equal(worker.splats.length, 7, 'third of multiple ordinary kills activates Flow');
  for (const h of [off, verify, network]) assert.deepEqual(h.splats, worker.splats);
  assert.equal(remote.splats.length, 0, 'external proxy never owns Flow paint');
  assert.deepEqual(view.awards, [[0, true]]);
  assert.deepEqual(view.awards, worker.awards);
  assert.equal(view.G.paint.grid[0], 1);
  assert.deepEqual(view.replayed, Array.from({ length: 7 }, () => packet.slice(0, 18)));
  assert.deepEqual(view.splats, []);

  // Extending an active helper from a qualifying assist is a distinct award.
  for (const h of [worker, view]) {
    h.actors[1].netLife++;
    h.actors[1].stats.deaths++;
  }
  worker.G.time = 10;
  const [helper, victim] = worker.actors;
  worker.emit('damage', { attacker: helper, victim, source: 'shooter', amount: 5 });
  worker.emit('splatted', { attacker: worker.actors[5], victim, cause: 'shot' });
  view.reply(10, worker.wire.splice(0));
  assert.equal(worker.splats.length, 8);
  assert.equal(view.actors[0].stats.assists, 1);
  assert.equal(view.splats.length, 0);
});

test('Worker reply scope unwinds on nesting and exceptions; a new paint owner is not mutated', async () => {
  const worker = await setup('worker'), h = await setup('view');
  const history = [];
  h.on('lowink', () => {
    history.push(h.m._presentingWorkerReply);
    h.reply(1, []);
    history.push(h.m._presentingWorkerReply);
    throw Error('listener fault');
  });
  assert.throws(() => h.reply(1, [['lowink', { body: {}, refs: {} }]]), /listener fault/);
  assert.deepEqual(history, [true, true]);
  assert.equal(h.m._presentingWorkerReply, undefined);

  let alienStamps = 0;
  h.on('actor:flow', () => {
    h.G.match = { mode: 'turf' };
    h.G.paint = { ...h.G.paint, splat: () => { alienStamps++; } };
  });
  for (let i = 1; i <= 3; i++) {
    kill(worker, i);
    setVictim(h, i);
    h.reply(i, worker.wire.splice(0));
  }
  assert.deepEqual(h.awards, [[0, true]]);
  assert.equal(alienStamps, 0);
  assert.equal(h.splats.length, 0);
  h.G.time = 4;
  h.emit('splatted', { attacker: h.actors[0], victim: setVictim(h, 4), cause: 'shot' });
  assert.equal(alienStamps, 1, 'later authoritative event is not suppressed');
});
