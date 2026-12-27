import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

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
