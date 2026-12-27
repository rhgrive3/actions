import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from '../../../inkwave-public/vendor/three/build/three.module.js';
import { geometryFixture } from './geometry-build-fixture.mjs';
import { scanOverlap } from '../../../scripts/lib/inkwave-face-overlap.mjs';

// Inspect the actual material buckets before the static merge. No renderer or
// camera is needed, and unrelated collisions between props do not hide failures.
const fixture = geometryFixture({
  transform(rel, source) {
    if (rel !== 'src/world/environment.js') return source;
    return source + `
      import { PropKit, registerPropPack } from './props-core.js';
      import { register } from './stages/cargo/props.js';
      import { registerMarinaVessels } from './props-marina-vessels.js';
      import { registerMarinaDock } from './props-marina-dock.js';
      registerPropPack('cargo', register);
      registerPropPack('vessels', registerMarinaVessels);
      registerPropPack('dock', registerMarinaDock);
      globalThis.PropKit = PropKit;
    `;
  }
});
const close = (a,b) => Math.abs(a-b)<1e-5;
async function prop(t, type, opts={}) {
  const {context:{PropKit}, THREE} = await fixture;
  const kit = new PropKit(null,{headless:true});
  t.after(()=>kit.dispose());
  kit.add(type,opts);
  return bucket => Array.from(kit._buckets.get(bucket) || [], ({g,m})=>{
    if (!g.boundingBox) g.computeBoundingBox();
    const box = g.boundingBox.clone().applyMatrix4(m);
    const size = box.getSize(new THREE.Vector3());
    return {box,size, geometry:g, matrix:m, triangles:(g.index?.count ?? g.attributes.position.count)/3};
  });
}

function checkNoOverlap(parts) {
  assert.ok(parts.length);
  const vertices = [], point = new Vector3();
  for (const {geometry,matrix,triangles} of parts) {
    const p = geometry.attributes.position;
    for (let i=0; i<triangles*3; i++) {
      const k = geometry.index ? geometry.index.getX(i) : i;
      point.fromBufferAttribute(p,k).applyMatrix4(matrix).toArray(vertices,vertices.length);
    }
  }
  const result = scanOverlap(Float32Array.from(vertices));
  assert.equal(result.degenerate,0);
  assert.equal(result.exact + result.coplanar + result.near,0);
}

test('both cargo ship bows keep the sampled deck extent without folding it back',async t=>{
  for (const seed of [11,23]) {
    const parts = await prop(t,'cargo_ship',{seed});
    const deck = parts('paint').filter(({box})=>close(box.min.y,7.6)&&close(box.max.y,7.6));
    assert.equal(deck.length,1);
    assert.ok(close(deck[0].box.min.z,-26));
    assert.ok(close(deck[0].box.max.z,5.5));
    checkNoOverlap(deck);
  }
});

test('ship and yard boxes have one underside per sill and keep the caster budget',async t=>{
  for (const type of ['cargo_ship','cargo_backyard']) {
    const parts = await prop(t,type);
    const shells = parts('paint').filter(({size})=>close(size.x,2.44)&&close(size.z,12.14));
    const floors = parts('paint').filter(({size})=>close(size.x,2.46)&&close(size.z,12.16));
    const sills = parts('paint~ns').filter(({size})=>close(size.x,2.46)&&close(size.z,12.16));
    assert.ok(shells.length>30);
    assert.equal(shells.length,sills.length);
    assert.equal(shells.length,floors.length);
    for (const [i,shell] of shells.entries()) {
      const floor = floors[i], sill = sills[i];
      assert.equal(shell.triangles + floor.triangles,12);
      assert.equal(sill.triangles,10);
      assert.ok(close(floor.box.min.y,sill.box.min.y));
      assert.ok(close(sill.box.max.y,shell.box.min.y));
      assert.ok(close(shell.box.max.y-floor.box.min.y,2.56));
    }
    checkNoOverlap([...shells,...sills,...floors]);
  }
});

test('marina finger drums merge at narrow widths and preserve the channel on wide runs',async t=>{
  for (const width of [.7,2.4]) {
    const parts = await prop(t,'marina_pontoon',{length:4.8,width,unit:2.4});
    const drums = parts('rubber~ns').filter(({size})=>close(size.y,.4));
    assert.equal(drums.length,width===.7 ? 2 : 4);
    assert.ok(close(Math.max(...drums.map(p=>p.box.max.z)),width/2-.05));
    assert.ok(close(Math.min(...drums.map(p=>p.box.min.z)),-width/2+.05));
    if (width>1.1) assert.ok(drums.every(p=>p.box.min.z>0 || p.box.max.z<0));
    checkNoOverlap(drums);
  }
});

test('the ferry end windows meet both frame strips at their inner edges',async t=>{
  const parts = await prop(t,'ferry_bridge',{pos:[0,3.8,0]});
  const windows = parts('gloss~ns').filter(({size})=>close(size.z,2.88)&&close(size.x,.02));
  assert.equal(windows.length,2);
  for (const {box} of windows) {
    assert.ok(close(box.min.y,4.36));
    assert.ok(close(box.max.y,5.0));
  }
});

test('each quay crate has four seam boards without a doubled interior',async t=>{
  const parts = await prop(t,'quaycrates');
  const boards = parts('wood').filter(({size})=>close(size.y,.008)&&size.z>1);
  assert.equal(boards.length,8);
  checkNoOverlap(boards);
});

test('a continuous plate covers both ends of the straddle carrier engine housing',async t=>{
  const parts = await prop(t,'cargo_straddle');
  const plates = parts('paint~ns').filter(({size})=>close(size.x,.04)&&close(size.y,.8));
  assert.equal(plates.length,1);
  assert.ok(close(plates[0].box.min.z,-3.65));
  assert.ok(close(plates[0].box.max.z,-.15));
});

test('the reefer cable tray rims begin exactly at the top of their floors',async t=>{
  const parts = await prop(t,'cargo_reeferrack',{length:18.35});
  const trays = parts('metal~ns').filter(({size})=>close(size.z,18.35));
  const floors = trays.filter(({size})=>close(size.x,.5));
  const rims = trays.filter(({size})=>close(size.x,.02));
  assert.equal(floors.length,2);
  assert.equal(rims.length,4);
  assert.ok(rims.every(p=>close(p.box.min.y,floors[0].box.max.y)&&close(p.box.max.y,5.92)));
});
