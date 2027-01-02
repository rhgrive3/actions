import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { missesChart } from '../runtime/match-bridge.mjs';

const read = (name) => fs.readFileSync(new URL(`../runtime/${name}`, import.meta.url), 'utf8');
const install = new Function('CameraRig', `${read('render.mjs')
  .replace(/^import \{ CameraRig \} from ['"][^'"]+['"];\r?\n/, '')
  .replace(/^export function /gm, 'function ')}\nreturn installIssue570PaintPresentation;`)(null);
const simulation = read('match-simulation.mjs');
const FLAG = 'SimulationPaint.prototype._pushQuad._iwIssue570Aware = true;';
const start = simulation.indexOf('class SimulationPaint extends PaintSystem {');
const source = simulation.slice(start, simulation.indexOf(FLAG) + FLAG.length);

// The real Worker paint class over a native growth that draws `faces` quads.
function worker(flagged) {
  class PaintSystem {
    splat() {}
    _pushQuad() { throw new Error('the page owns the native quad buffer'); }
    _emitGrowth(g, tn, dT, dripOnly) {
      for (let i = 0; i < g.faces; i++) this._pushQuad({ id: i }, i, i + 1, 2, 3, 4, 5, .1, g.R, g.team, g.seed, g.kind, 0, 1, .5, tn, dT, dripOnly ? 1 : 0);
    }
  }
  install(PaintSystem);
  const SimulationPaint = new Function('PaintSystem', `
    let atlasUsed = 0; const atlasPage = [], verify = false, borders = { 1: 'border' };
    const reserveAtlas = () => {}, missesChart = (face, border) => border === 'border';
    ${flagged ? source : source.replace(FLAG, '')}
    SimulationPaint.prototype.sent = () => atlasPage.slice(0, atlasUsed);
    return SimulationPaint;`)(PaintSystem);
  const paint = new SimulationPaint();
  paint._initGPU();
  return paint;
}

test('body-only landings send the same Worker commands without touching the paint object', () => {
  const now = worker(true), before = worker(false);
  let deletes = 0;
  const watched = new Proxy(now, { deleteProperty(o, k) { deletes++; return delete o[k]; }, defineProperty(o, k, d) { assert.notEqual(k, '_pushQuad'); return Reflect.defineProperty(o, k, d); } });
  for (let i = 0; i < 40; i++) {
    const g = { faces: i % 4, R: .3 + i, team: i & 1, seed: i / 7, kind: i % 9 };
    const bodyOnly = i % 3 === 0, dripOnly = !bodyOnly && i % 5 === 0;
    watched._emitGrowth(g, .2, .1, dripOnly, bodyOnly);
    before._emitGrowth(g, .2, .1, dripOnly, bodyOnly);
  }
  const sent = now.sent();
  assert.ok(sent.length > 300);
  assert.deepEqual(sent, before.sent());
  assert.deepEqual(new Set(sent.filter((_, i) => i % 18 === 17)), new Set([0, 1, 2]));
  assert.equal(now.quads, before.quads);
  assert.equal(deletes, 0);
  assert.throws(() => now._emitGrowth({ faces: 1 }, 0, 0, true, true), /native body quad/);
  assert.equal(now._issue570BodyOnlyDepth, 0);
});

test('repeated wall drips preserve native commands across clock, atlas and pool changes', () => {
  const native = adaptBuildSource('src/world/paint.js',
    fs.readFileSync(new URL('../../../inkwave-public/src/world/paint.js', import.meta.url), 'utf8'));
  const fixture = new Function('missesChart', 'install', `
    const DRIP_REACH = 3.9, REACH = [1.5];
    let verify = false, borders = new Float64Array(64);
    ${simulation.slice(simulation.indexOf('let atlasPage'), simulation.indexOf('// The round can end'))}
    class PaintSystem {
      splat() {}
      _pushQuad() {}
      _releaseSplatGrowth() {}
      ${native.slice(native.indexOf('  _emitGrowth(g,'), native.indexOf('  _cpuSplat(f,'))}
    }
    install(PaintSystem);
    ${source}
    return { paint: new SimulationPaint(), emit: PaintSystem.prototype._emitGrowth,
      finishAtlas, resize: () => { borders = new Float64Array(64).fill(2); } };
  `)(missesChart, install);
  const { paint, emit, finishAtlas } = fixture;
  paint._initGPU();
  const g = { entryStride: 8, team: 1, seed: .4, kind: 0, entryRadius: 1, R: 1, dripDur: 3, entries: [] };
  for (let i = 0; i < 32; i++)
    g.entries.push({ id: i, wall: i % 2 === 0, su: 1, sv: 1 }, (i % 7) * .55, .8, 0, 1, 1, 0, 1);
  function compare(tn, dt) {
    const packet = fn => {
      fn.call(paint, g, tn, dt, true);
      const n = paint.quads;
      paint._drawQuads();
      const bytes = finishAtlas();
      assert.equal(bytes.length, n ? n * 18 + 2 : 0);
      return bytes;
    };
    const reference = packet(emit);
    assert.deepEqual(packet(paint._emitGrowth), reference);
    return reference.length;
  }
  const size = compare(.1, .02);
  assert.ok(size > 2 && size < 16 * 18 + 2);
  const expand = new Function(read('match-view.mjs').match(/function expandAtlas[\s\S]*?\n}/)[0] + '\nreturn expandAtlas;')();
  const batch = fn => {
    for (let tick = 0; tick < 12; tick++) {
      fn.call(paint, g, .1 + tick / 3, tick / 12, tick >= 4);
      paint.dryMesh.visible = tick % 3 === 0;
      paint._dryU.uDry.value = 3 / 255;
      paint._drawQuads();
    }
    const meta = {}, wire = finishAtlas(meta);
    return { wire, meta };
  };
  const raw = batch(emit), packed = batch(paint._emitGrowth);
  assert.ok(packed.wire.byteLength < raw.wire.byteLength / 2);
  assert.equal(packed.meta.atlasWords, raw.wire.length);
  const page = {}, snapshot = packed.wire.slice();
  assert.deepEqual(expand(page, packed.wire, packed.meta.atlasWords), raw.wire);
  assert.deepEqual(snapshot, packed.wire);
  const scratch = page._workerAtlasScratch;
  const again = batch(paint._emitGrowth);
  assert.deepEqual(expand(page, again.wire, again.meta.atlasWords), raw.wire);
  assert.equal(page._workerAtlasScratch, scratch);
  assert.equal(expand(page, raw.wire), raw.wire);
  assert.throws(() => expand(page, new Float64Array([-2, 0, 18, 1, 1]), 18), /Invalid match paint run/);
  const first = g._workerDrips;
  assert.ok(first);
  assert.equal(compare(.7, .3), size);
  assert.equal(g._workerDrips, first);
  fixture.resize();
  assert.ok(compare(1, .6) > size);
  compare(2, .8);
  paint._releaseSplatGrowth(g);
  assert.equal(paint._dripWords, 0);
  assert.equal(g._workerDrips, null);
  for (let i = 1; i < g.entries.length; i += 8) g.entries[i] = 100;
  assert.equal(compare(2, .9), 0);
  assert.equal(compare(3, 1), 0);
});
