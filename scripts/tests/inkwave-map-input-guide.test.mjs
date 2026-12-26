import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {adaptBuildSource} from '../inkwave-source-composition.mjs';

const raw = fs.readFileSync(new URL('../../inkwave-public/src/ui/hud.js', import.meta.url), 'utf8');
const code = adaptBuildSource('src/ui/hud.js', raw);
const start = code.indexOf('  _updBeacons(bw, bh, dt, u = 16) {');
const end = code.indexOf('    if (M.open && inp && inp.locked && !padChoice) {',start);
assert(start >= 0 && end > start);

function fixture(lang) {
  const G = { input: null, match: { controller: { padJumpIndex: 2 } } };
  let caption = '', lookups = 0;
  const foot = { set innerHTML(v) { caption = v; }, set textContent(v) { caption = v; } };
  const methods = code.slice(start, end) + '\n  }';
  const Menu = vm.runInNewContext(`(class { ${methods} })`, {G, document:{documentElement:{lang}}, richText:x=>x,tu:x=>x});
  const hud = Object.assign(new Menu(),{
    _mapT: 1, _L: {}, _map: { open:true, hover:-1 }, _beaconTargets: () => [],
    beacons: [], map: {classList:{toggle(){}}}, mapLegend: { querySelector() {lookups++; return foot;} },
    _ensureJumpSlots(){}, _local: () => null,
  });
  return {
    hud,
    draw(lastDevice, mapping = 'standard') {G.input={lastDevice,pad:{mapping}};hud._updBeacons(320,290,1/60);return caption;},
    lookups: () => lookups,
  };
}

test('the actual map footer follows touch even when a hybrid uses keyboard or a pad between taps', () => {
  for (const lang of ['ja','en']) {
    const f = fixture(lang);
    const touch = lang === 'ja' ? '行き先をタップ · マップの外をタップして閉じる' : 'Tap a landing spot · tap outside to close';
    assert.equal(f.draw('touch'),touch);
    assert.equal(f.draw('touch'),touch);
    assert.equal(f.lookups(),1,'stable touch skips DOM writes');
    assert.match(f.draw('kbm'),/\[TAB\].*\[M\]/);
    assert.equal(f.draw('touch'),touch,'both devices have padChoice=false');
    assert.match(f.draw('pad'),lang === 'ja' ? /十字キー.*Xで閉じる/ : /D-pad selects.*X closes/);
    assert.equal(f.hud._map.hover,2);
    assert.equal(f.draw('touch'),touch);
    assert.equal(f.hud._map.hover,-1,'existing pad→other hover cleanup preserved');
  }
});

test('keyboard and standard or nonstandard controller while expanded preserve their existing controls', () => {
  const f = fixture('en');
  assert.equal(f.draw('kbm'),'Press [1] – [9] or click · press [TAB] or [M] to close');
  assert.equal(f.draw('pad',''),'Press [1] – [9] or click · press [TAB] or [M] to close');
  assert.equal(f.draw('pad'),'D-pad selects · LB/RB cycle Bubblers · right face A confirms · X closes');
  assert.equal(f.hud._map.hover,2);
});
