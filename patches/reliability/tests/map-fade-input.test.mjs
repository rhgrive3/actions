import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const compose = rel => adaptBuildSource(rel, readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8'));
const source = compose('src/ui/hud.js');
const style = compose('styles/hud.css');
function method(start, end) {
  const at = source.indexOf(start), stop = source.indexOf(end, at + start.length);
  assert.ok(at >= 0 && stop > at, start);
  return source.slice(at, stop);
}

function fixture() {
  const destination = { name: 'Ally' }, local = {}, jumps = [], sounds = [];
  const G = { match: { controller: {
    a: local, mapHeld: true,
    // The player is alive/grounded. The controller can act, but only an
    // open map should send it the DOM request.
    canRequestMapJump: () => true,
    requestMapJump: target => { jumps.push(target); return true; },
  } } };
  const C = vm.runInNewContext(`(class {
    ${method('  _makeJumpBeacon(i) {', '  _ensureJumpSlots(count)')}
    ${method('  _jumpTo(i) {', '  _updMarkers(')}
  })`, { G, h: () => new EventTarget(), keycap: String, SPAWN_ICON: '' });
  const hud = new C();
  Object.assign(hud, { _map: { open: true }, _mapT: 1,
    beacons: [hud._makeJumpBeacon(0)], _beaconTargets: () => [{ ok: true, actor: destination }],
    _local: () => local, _restart() {}, _snd(name) { sounds.push(name); },
  });
  const legend = hud._makeJumpLegendRow(0);
  const click = el => el.dispatchEvent(new Event('click', { bubbles: true }));
  return { G, hud, legend, click, jumps, sounds, destination };
}

for (const action of ['beacon', 'legend']) test(`closing the map retires a ${action} before the next HUD frame`, () => {
  const f = fixture(), target = action === 'beacon' ? f.hud.beacons[0] : f.legend;
  f.G.match.controller.mapHeld = false;
  assert.equal(f.hud._map.open, true, 'the HUD snapshot has not caught up');
  f.click(target);
  assert.deepEqual(f.jumps, [], 'old pointer event is ignored before it can request a Super Jump');
  assert.deepEqual(f.sounds, []);
});

test('animated shrink is visible but not interactive; a fresh reopened map still jumps', () => {
  const f = fixture(), beacon = f.hud.beacons[0];
  f.hud._map.open = f.G.match.controller.mapHeld = false;
  f.hud._mapT = .8;  // greater than .02: beacons are still present in the DOM.
  f.click(beacon);
  assert.deepEqual(f.jumps, []);
  f.G.match.controller.mapHeld = true;
  f.click(beacon);
  assert.deepEqual(f.jumps, [], 'input does not resume until the open map is presented');
  f.hud._map.open = true;
  f.click(beacon); f.click(f.legend);
  assert.deepEqual(f.jumps, [f.destination, f.destination], 'normal open beacon/legend routing is unchanged');
  f.hud._map.open = false;
  f.hud._jumpTo(0);
  assert.equal(f.jumps.length, 3, 'the standalone destination helper keeps its pre-existing contract');
});

test('a fading beacon never blocks the restored gameplay pointer', () => {
  assert.ok(/\.iw-map:not\(\.is-expanded\) \.iw-bcn\s*\{\s*pointer-events:\s*none/.test(style));
});
