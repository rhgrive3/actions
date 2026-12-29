import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { watchNativeContextLoss } from '../context-loss.mjs';
import { createFlightLog, FLIGHT_COLUMNS } from '../flight-log.mjs';

const three = adaptBuildSource('vendor/three/build/three.module.js',
  readFileSync(new URL('../../../inkwave-public/vendor/three/build/three.module.js', import.meta.url), 'utf8'));
function extract(name) {
  const at = three.indexOf('function ' + name + '(');
  assert.ok(at > 0);
  if (name === 'updateTexture') return three.slice(at, three.indexOf('function uploadTexture(', at));
  return three.slice(at, three.indexOf('\n}', at) + 2);
}
const attributes = Function(extract('WebGLAttributes') + '\nreturn WebGLAttributes;')();
const geometries = Function(extract('WebGLGeometries') + '\nreturn WebGLGeometries;')();
const updateImage = Function('_gl', 'state', extract('updateTexture') + '\nreturn updateTexture;');
const unpack = (table, row) => Object.fromEntries(table.columns.map((key,i) => [key, row[i]]));

test('the same page clock joins buffer and texture submission, geometry ownership, splats and recovery', t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map(), canvas = new EventTarget(), bus = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true,
    value: { setItem(k, v) { store.set(k, v); }, getItem(k) { return store.get(k); } } });
  t.after(() => { if (old) Object.defineProperty(globalThis, 'localStorage', old); else delete globalThis.localStorage; });
  let clock = 100;
  const env = { performance: { now: () => clock }, document: { visibilityState: 'visible', baseURI: 'https://game.test/_versions/' + '0123456789abcdef'.repeat(4) + '/' } };
  const actors = [{ name: 'private' }, {}], info = { render: { frame: 3, calls: 1 }, memory: { geometries: 0 } };
  const G = { game: { _iwBreakdown: true, R: { _contextResuming: true } }, renderer: { info }, match: { actors } };
  const stop = watchNativeContextLoss(canvas, () => false, {
    world: () => G, env, shownAt: () => null, now: () => 9000 + clock,
    on(code, fn) { bus.set(code, fn); return () => bus.delete(code); },
  });
  t.after(stop);
  G.game.flightLog.frame(99, 0.016);
  const gl = { canvas, createBuffer: () => ({}), bindBuffer(){}, bufferData(){clock++;}, bufferSubData(){clock += 2;} };
  const buffers = attributes(gl);
  const data = { array: new Uint16Array(24), version: 0, updateRanges: [], onUploadCallback(){}, clearUpdateRanges(){} };
  const shared = { isInterleavedBufferAttribute: true, data };
  let dispose;
  const geometry = { id: 18, attributes: { position: shared, uv: shared }, index: null,
    addEventListener(k, f) { dispose = f; }, removeEventListener(){} };
  const cache = geometries(gl, { remove(){} }, info, { releaseStatesOfGeometry(){} });
  cache.get({isSkinnedMesh:true}, geometry);
  cache.get({}, geometry);
  buffers.update(data, 7);
  data.version++; data.updateRanges.push({ start: 3, count: 3 });
  buffers.update(data, 7);
  const texture = { id: 9, updateRanges: [] };
  updateImage(gl, { texSubImage2D() { clock += 11; } })(texture, { width: 4, height: 2, data: new Uint8Array(32) }, 6408, 5121);
  bus.get('splatted')({ victim: actors[0], attacker: actors[1] });
  info.render.frame++;
  G.game.flightLog.frame(110, 0.016);
  G.game.flightLog.frame(125, 0.016); // No new draw, previous calls are still nonzero.
  clock = 130;
  data.array = null;
  dispose({ target: geometry });
  bus.get('respawn')({ actor: actors[0] });
  const trace = canvas.__nativeGpuWatch.trace;
  trace.textureUpload(4, 2, 3, 123, 321, clock);
  clock = 170;
  const event = new Event('webglcontextlost');
  event.statusMessage = 'GPU unavailable';
  canvas.dispatchEvent(event);
  const saved = () => JSON.parse(store.get('inkwave.nativeGpuLoss'));
  const record = saved(), log = record.telemetry;
  assert.equal(record.message, event.statusMessage);
  assert.equal(record.revision, '0123456789ab', 'the build that was running');
  assert.deepEqual([log.atMs, log.visibility, log.renderer, log.lastFrameMs, log.lastDrawMs], [170,'visible','resuming',125,110]);
  assert.equal(log.event, 'webglcontextlost');
  assert.deepEqual(log.events.rows, [[114,2,1,'splatted',0,1],[130,4,2,'respawn',0,-1]]);
  assert.equal(JSON.stringify(log).includes('private'), false);
  assert.deepEqual(log.resources.rows, [[100,2,'geometry','register',18,'character',48,null],[130,4,'geometry','dispose',18,'character',48,30]]);
  const u = unpack(log.uploads, log.uploads.rows[1]);
  assert.deepEqual([u.bufferData, u.bufferSubData, u.bufferBytes, u.texBytes], [1,1,56,32]);
  assert.deepEqual([u.cpuMs, u.maxMs, u.slowestGL, u.slowestTexture, u.slowestBytes, u.slowestAtMs], [14,11,'texSubImage2D',9,32,103]);
  assert.equal(unpack(log.uploads, log.uploads.pending).unknownTexSizes, 1);
  clock = 230;
  canvas.__nativeGpuWatch.ready();
  assert.equal(saved().telemetry.readyMs, 230);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  store.set('inkwave.nativeGpuLoss', '{"at":7}');
  canvas.__nativeGpuWatch.ready();
  assert.deepEqual(saved(), {at:7});
  stop();
  assert.equal(bus.size, 0);
});

test('each frame and each second say where the view was and what form the player had', () => {
  // Turned 90 degrees to the left, then 30 degrees down: three.js YXZ order.
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  const G = { renderer: { info: { render: {}, memory: {} } }, local: { form: 'squid', submerged: true, climbing: false },
    camera: { matrixWorld: { elements: [0,0,-1,0, -s,c,0,0, c,s,0,0, 1.234,5.678,-9.876,1] } },
    game: { platform: { driver: { metrics: { frames: 0, longest: 0 } } } } };
  const flight = createFlightLog({ world: () => G, now: () => 1000 });
  flight.frame(16, 0.016);
  const recent = flight.recentFrames(), frame = unpack(recent, recent.rows[0]);
  const view = { camX: 1.23, camY: 5.68, camZ: -9.88, yaw: -90, pitch: -30, form: 3 };
  const pick = row => Object.fromEntries(Object.keys(view).map(k => [k, Math.round(row[k] * 100) / 100 + 0]));
  assert.deepEqual(pick(frame), view);
  flight.sample(); flight.sample();
  assert.deepEqual(pick(unpack({ columns: FLIGHT_COLUMNS }, flight.rows()[0])), view);
});

for (const [alpha, expected] of [[255, 'kept'], [0, 'cleared']]) test(`the record says whether an ordinary canvas was ${expected} at the loss`, t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map(), canvas = new EventTarget();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { setItem(k, v) { store.set(k, v); }, getItem(k) { return store.get(k); } } });
  t.after(() => { if (old) Object.defineProperty(globalThis, 'localStorage', old); else delete globalThis.localStorage; });
  let reads = 0;
  const ordinary = () => ({ getContext: () => ({ fillRect() {}, getImageData() { reads++; return { data: [0, 0, 0, alpha] }; } }) });
  const G = { game: { R: {} }, renderer: { info: { render: {}, memory: {} } } };
  t.after(watchNativeContextLoss(canvas, () => false, { world: () => G, env: { document: { createElement: ordinary } }, shownAt: () => null, now: () => 9000 }));
  G.game.flightLog.frame(16, 0.016);
  assert.equal(reads, 0, 'nothing is read back during play');
  canvas.dispatchEvent(new Event('webglcontextlost'));
  canvas.__nativeGpuWatch.ready();
  const { otherCanvas, otherCanvasReady } = JSON.parse(store.get('inkwave.nativeGpuLoss')).telemetry;
  assert.deepEqual([otherCanvas, otherCanvasReady, reads], [expected, expected, 2]);
});

test('default submission counters make no clock queries and all traces stay bounded', () => {
  let reads = 0;
  const flight = createFlightLog({ world: () => ({ renderer: { info: {} } }), now: () => ++reads });
  const gl = { canvas: {__nativeGpuWatch:{trace:flight.trace}}, createBuffer: () => ({}), bindBuffer(){}, bufferData(){}, bufferSubData(){} };
  const buffers = attributes(gl);
  const data = { array: new Float32Array(3), version: 0, updateRanges: [], onUploadCallback(){} };
  for (let i = 0; i < 150; i++) {
    data.version++;
    buffers.update(data, 7);
    flight.frame(i, 0.016);
  }
  assert.equal(reads, 0);
  const key = {};
  for (let i = 0; i < 100; i++) {
    flight.trace.event('respawn');
    flight.trace.texture(key, i, i === 0 ? 'register' : 'reuse');
  }
  flight.trace.texture(key, 99, 'dispose');
  const { events, resources, uploads } = flight.telemetry();
  assert.equal(events.rows.length, 32);
  assert.equal(resources.rows.length, 64);
  assert.equal(resources.rows.at(-2)[5], 0);
  assert.equal(resources.rows.at(-1)[4], 0);
  assert.equal(uploads.rows.length, 120);
  assert.equal(flight.trace.frameNumber, unpack(uploads, uploads.rows.at(-1)).frame);
  const first = unpack(uploads, uploads.rows[0]);
  assert.deepEqual([first.frame, first.bufferBytes, first.cpuMs], [31, 12, null]);
});
