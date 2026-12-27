import test from 'node:test';
import assert from 'node:assert/strict';
import { geometryFixture } from './geometry-build-fixture.mjs';
import { PLACEMENTS } from '../../practice-range/stage/props.mjs';
import { extractScene, summarizeOverlap } from '../../../scripts/audit-inkwave-legacy-overlap.mjs';

const fixture = geometryFixture({
  transform(rel, source) {
    if (rel !== 'src/world/environment.js') return source;
    return source + `
      import { PropKit, registerPropPack } from './props-core.js';
      import { register } from './stages/cargo/props.js';
      registerPropPack('cargo', register);
      globalThis.PropKit = PropKit;
    `;
  }
});

test('all 145 port containers remain, with no same-facing coplanar overlap between rows', async () => {
  const { Environment, THREE } = await fixture;
  const env = Object.create(Environment.prototype);
  env.U = {uNight:{value:0}};
  env.root = new THREE.Group();
  env._buildScenery();
  const containers = env.root.getObjectByName('FarScenery:containers');
  assert.equal(containers.count,145);
  const scene = new THREE.Scene();
  scene.add(containers);
  const data = extractScene({THREE,scene});
  const summary = summarizeOverlap(data.positions,data);
  assert.equal(summary.triangles,145*12);
  assert.equal(summary.byCategory.sameFacing,undefined);
  assert.ok(summary.byCategory.opposed.coplanar > 0, 'stacked containers still touch');
});

test('range rail joints share just one post and cap, preserving all segment colliders', async () => {
  const { context:{PropKit} } = await fixture;
  const rails = PLACEMENTS.filter(p=>p.type==='railing');
  const build = share => {
    const kit = new PropKit(null,{headless:true});
    const colliders = rails.map(p=>kit.add('railing',share ? p : {...p,sharedStart:false}).colliders);
    const parts = kit._buckets.get('gloss');
    const centers = parts.map(({m})=>m.elements.slice(12,15).map(v=>v.toFixed(4)).join('/'));
    kit.dispose();
    return {colliders,centers};
  };
  const before = build(false), after = build(true);
  assert.deepEqual(before.colliders,after.colliders);
  assert.equal(rails.filter(p=>p.sharedStart).length,12);
  assert.equal(before.centers.length-after.centers.length,12*3);
  assert.deepEqual(new Set(before.centers),new Set(after.centers));
  assert.equal(new Set(after.centers).size,after.centers.length);
});

test('cargo crane emits the lowered boom floodlights once, retaining independent lights when raised', async () => {
  const { context:{PropKit} } = await fixture;
  for (const [boom,expected] of [[0,8],[80,16]]) {
    const kit = new PropKit(null,{headless:true});
    kit.add('cargo_crane',{boom});
    const spokes = kit._buckets.get('paint~ns').filter(({m})=>{
      const [x,y,z] = m.elements.slice(12,15);
      return Math.abs(Math.abs(x+22.3)-.49)<1e-6 && Math.abs(y-3.4)<1e-6 && Math.abs(z+4.8)<1e-6;
    });
    assert.equal(spokes.length,6);
    for (const side of [-1,1]) {
      const tips = new Set();
      for (const {m} of spokes) {
        if (Math.sign(m.elements[12]+22.3)!==side) continue;
        for (const sign of [-1,1]) tips.add([m.elements[5],m.elements[6]].map(v=>Math.round(sign*v*1e4)).join('/'));
      }
      assert.equal(tips.size,6, 'six distinct radial tips on each side of the reel');
    }
    const lamps = kit._buckets.get('glow').filter(({m})=>Math.abs(Math.abs(m.elements[14])-2.7)<1e-6);
    assert.equal(lamps.length,expected);
    assert.equal(new Set(lamps.map(({m})=>m.elements.slice(12,15).map(v=>v.toFixed(4)).join('/'))).size,expected);
    kit.dispose();
  }
});
