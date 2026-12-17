import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {turfPoints, TURF_POINTS_PER_AREA} from '../runtime/special-paint-rate.mjs';
import {fixture} from './source-fixture.mjs';

function composed(rel) {
  return adaptBuildSource(rel, fs.readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8'));
}

test('turf score, gauge and locked paint share one area ledger across award sizes', async () => {
  const f = await fixture({fullRuntime:true, productionComposition:true,
    extraExports:"export {MATCH} from './src/config.js';"});
  assert.equal(f.MATCH.pointsPerM2, TURF_POINTS_PER_AREA);
  assert.equal(turfPoints(100), 30);
  for (const count of [1, 10, 1600]) {
    const a = f.make('dualies');
    let total = 0;
    const off = f.on('turf', ({actor,area}) => { if (actor === a) total += area * f.MATCH.pointsPerM2; });
    for (let i = 0; i < count; i++) a.addTurf(100/count);
    assert.equal(turfPoints(a.stats.turf), 30);
    assert.ok(Math.abs(total-30) < 1e-9);
    assert.ok(Math.abs(a.special-30) < 1e-9);
    a.addTurfNoSpecial(50);
    assert.equal(turfPoints(a.stats.turf), 45);
    assert.ok(Math.abs(total-45) < 1e-9);
    assert.ok(Math.abs(a.special-30) < 1e-9);
    off();
  }
});

test('composed results and live scoreboard convert once, small popup awards carry remainder', () => {
  const main = composed('src/main.js');
  assert.equal(main.split('turfPoints(local.stats.turf)').length-1, 2);
  assert.equal(main.split('turfPoints(a.stats.turf)').length-1, 2);
  assert.match(composed('src/ui/menus.js'), /turf: turfPoints\(x.stats\?\.turf/);
  const hud = composed('src/ui/hud.js');
  const method = hud.slice(hud.indexOf('  _updTurf(dt) {'), hud.indexOf('  _turfPop(n) {'));
  const ticker = new Function('fmtInt', 'tu', 'return ({'+method+'})')(String, String);
  let popped = 0;
  Object.assign(ticker, {_turfT:0,_turfAcc:0,_turfTotal:0,_turfShown:0,_L:{},turfNum:{},_turfPop:n=>popped+=n});
  for (let i=0;i<10;i++) {
    ticker._turfTotal += .6; ticker._turfAcc += .6; ticker._updTurf(.5);
  }
  assert.equal(popped, 6);
  assert.equal(ticker.turfNum.textContent, '6');
});
