import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { boot, pad, STEP } from './pause-fixture.mjs';
import { resetPlatformInput } from '../../local-quality/platform-input.mjs';

const compose = rel => adaptBuildSource(rel, readFileSync(process.env.INKWAVE_UPSTREAM_SOURCE
  ? resolve(process.env.INKWAVE_UPSTREAM_SOURCE, rel)
  : new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8'));
const sources = new Map(['src/main.js','src/core/input.js','src/game/player.js'].map(rel => [rel, compose(rel)]));
const transform = (rel, source) => sources.get(rel) ?? source;
const main = sources.get('src/main.js'), start = main.indexOf('  _padMenus('), end = main.indexOf('\n  _updateHud(dt)', start);
assert.ok(start >= 0 && end > start);
const padMenus = new Function('G', 'return class Game {\n' + main.slice(start,end) + '\n}');
const device = (index, mapping) => Object.assign(pad()[0], {index, id:'pad'+index, mapping});

for (const mode of ['handoff','resume','reconnect','unfocused startup'])
  test('composed '+mode+': either centered stick unlocks without the other', async () => {
    for (const [heldRight,mapping] of [[true,'standard'],[false,'']]) {
      const h = await boot(true, {transform, initiallyFocused:mode!=='unfocused startup'});
      const {input,controller,actor,rig} = h;
      h.game._padMenus = padMenus(h.G).prototype._padMenus;
      h.menus.nav = dir => h.navCalls.push(dir);
      const old = device(0,mapping), next = device(mode==='reconnect'?0:1,mapping);
      const current = mode==='resume' ? old : next;
      const held = heldRight ? 3 : 0, fresh = heldRight ? 1 : 2, drift = heldRight ? .12 : .15;
      const poll = () => { input.pollPad(); controller.update(STEP); input.endFrame(); };
      const stick = first => input.padStick(first,first+1,{},first===0?.14:.11);
      if (mode!=='unfocused startup') { h.setPads([old]); poll(); }
      input.lastDevice = 'touch'; rig.yaw = rig.pitch = 0;
      current.axes[held] = drift;
      if (mode==='resume') resetPlatformInput(input,controller);
      if (mode==='reconnect') { h.setPads([]); poll(); }
      h.setPads([current]);
      if (mode==='unfocused startup') {
        if (heldRight) {poll(); assert.equal(input.pad,null);}
        h.event('focus',{});
      }
      poll();
      // A held axis still cannot claim ownership, even above the original
      // navigation threshold. It is returned to a drift value, not neutral.
      current.axes[held] = .92; poll();
      assert.equal(input.lastDevice,'touch','held stick may not cancel touch ownership');
      current.axes[held] = drift; current.axes[fresh] = .86;
      for (let n=0;n<120;n++) poll();
      assert.equal(input.padAxis(held),0);
      assert.equal(stick(heldRight?2:0).mag,0);
      assert.ok(input.padAxis(fresh) > .6);
      assert.ok(stick(heldRight?0:2).mag > .6);
      assert.equal(input.lastDevice,'pad','fresh stick establishes pad ownership');
      if (heldRight) {
        assert.ok(actor.intent.move.length() > .6);
        assert.deepEqual([rig.yaw,rig.pitch],[0,0]);
      } else {
        assert.equal(actor.intent.move.length(),0);
        assert.notEqual(rig.yaw,0);
      }
      h.menus.current = 'pause';
      h.game._padMenus(STEP);
      assert.deepEqual(h.navCalls, heldRight ? ['down'] : []);
      h.menus.current = null;

      current.axes[held] = 0; poll();
      current.axes[held] = .86; poll();
      assert.ok(input.padAxis(held) > .6,'the formerly held axis becomes fresh after neutral');
      assert.ok(stick(heldRight?2:0).mag > .6);
      assert.ok(input.padAxis(fresh) > .6,'the already admitted axis is not disturbed');
    }
  });
