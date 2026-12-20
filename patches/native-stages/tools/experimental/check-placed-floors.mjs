// From a hydrated checkout, run with node --experimental-vm-modules.
// The test uses the real display and physics owners, without a GPU or textures.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {nativeFixture} from '../../tests/fixture.mjs';
import {unpackFaces} from '../../runtime/prebuilt-format.mjs';

const root = process.argv[2] || 'native-prebuilt';
const f = await nativeFixture();
const {G,THREE} = f;
const down = new THREE.Vector3(0,-1,0);
class CpuPaint extends f.PaintSystem {
  _initGPU(){this.quads=0;}
  _pushQuad(){}
}

function load(id) {
  const dir = path.join(root,id);
  const {manifest,arrays} = JSON.parse(fs.readFileSync(path.join(dir,'stage.json')));
  assert.equal(manifest.id,id);
  const data = {manifest};
  for (const [name,row] of Object.entries(arrays)) {
    const bytes = Buffer.concat(row.chunks.map(chunk=>{
      const raw = fs.readFileSync(path.join(dir,chunk.file));
      assert.equal(createHash('sha256').update(raw).digest('hex'),chunk.sha256);
      return raw;
    }));
    data[name] = new globalThis[row.type](bytes.buffer,bytes.byteOffset,row.length);
  }
  manifest.faces = unpackFaces(data.faceF64,data.faceI32,data.faceTriangleOffsets,data.faceTriangles);
  G.level = new f.NativeLevel(data);
  G.physics = new f.NativePhysics(G.level);
  G.paint = new CpuPaint(null,G.level,{atlasSize:2048,maxDensity:4,cell:.25});
  const {group} = f.nativeDisplay(data,new Map(),'low',{prebuilt:true});
  group.updateMatrixWorld(true);
  return group;
}

for (const [id,x,y,z] of [
  ['crableg',-25.5,3,-3.5],
  ['shipshape',1.375,1.958333,-4.875],
  ['sturgeon',5.625,8.05,-52.375],
]) {
  const group = load(id);
  for (const sign of [1,-1]) {
    const origin = new THREE.Vector3(x*sign,y+.15,z*sign);
    const support = G.physics.raycast(origin,down,.3);
    assert(support.hit && support.normal.y>=.68 && Math.abs(support.point.y-y)<.02,id+' support '+sign);
    const hits = new THREE.Raycaster(origin,down,0,.30).intersectObject(group,true);
    assert(hits.some(h=>Math.abs(h.point.y-y)<.02),id+' missing display '+sign);
    for (const hz of [30,60,120]) {
      const actor=f.make();
      actor._integrate=f.Actor.prototype._integrate;
      actor.spawnAt(new THREE.Vector3(x*sign,id==='crableg'?10.2329:y+.08,z*sign),0);
      actor.intent.fire=false;
      actor.intent.move.set(0,0,0);
      for(let tick=0;tick<2*hz;tick++){
        G.time+=1/hz;
        actor.update(1/hz);
        assert(actor.alive,id+' died at '+hz);
      }
      assert(actor.grounded && Math.abs(actor.pos.y-y)<.02,id+' landing '+actor.pos.y+' at '+hz);
      console.log(id,sign,hz,actor.pos.toArray());
    }
  }
  if (id==='crableg') {
    // Keep both static lifts while clearing the extra overlaid rule variant.
    for (const sign of [1,-1]) {
      const p = new THREE.Vector3(-25.5*sign,10.3,4.5*sign);
      const hit = G.physics.raycast(p,down,.3);
      assert(hit.hit && Math.abs(hit.point.y-10.1529)<.02,'lift support '+sign);
      const hits = new THREE.Raycaster(p,down,0,.3).intersectObject(group,true);
      assert(hits.some(h=>Math.abs(h.point.y-hit.point.y)<.02),'lift display '+sign);
    }
  }
}

// Exercise actual drops, not just the downward ray. A clearance rejection by
// non-solid foliage used to lose the already crossed floor on the next tick.
for (const [id, samples] of [
  ['barnacle', [[-3.17,-1.5,28.87],[2.83,-1.5,-25.63]]],
  ['robo', [[-11.17,-1.5,26.87],[10.83,-1.5,-26.63]]],
  ['lemuria', [[-14.375,.75,-11.875],[-12.875,.75,12.625]]],
  ['mahi', [[-3.875,0,-22.375],[-3.875,0,26.625]]],
  ['inkblot', [[0,4,-12],[0,4,12],[0,11,0],[3,9.5,4]]],
]) {
  const group=load(id);
  for (const [x,y,z] of samples) {
    const from=new THREE.Vector3(x,y+.25,z);
    const hit=G.physics.raycast(from,down,.4);
    assert(hit.hit && hit.face>=0 && Math.abs(hit.point.y-y)<.02,id+' missing paint surface');
    const {face,u,v}=hit;
    const visible=new THREE.Raycaster(from,down,0,.4).intersectObject(group,true);
    assert(visible.some(h=>Math.abs(h.point.y-y)<.02),id+' missing visible floor');
    for (const team of [1,0]) {
      G.paint.splat(new THREE.Vector3(x,y+.04,z),1,team,{seed:.123,instant:true});
      assert.equal(G.paint.sample(face,u,v),team+1,id+' could not repaint');
    }
    for (const hz of [30,60,120]) {
      const actor=f.make();
      actor._integrate=f.Actor.prototype._integrate;
      actor.spawnAt(new THREE.Vector3(x,y+(id==='inkblot' && y===4?4.5:1.5),z),0);
      actor.intent.fire=false;
      actor.intent.move.set(0,0,0);
      for (let tick=0;tick<2*hz;tick++) {
        G.time+=1/hz;
        actor.update(1/hz);
        assert(actor.alive,id+' lost the floor at '+hz);
      }
      assert(actor.grounded && Math.abs(actor.pos.y-y)<.02,id+' landing '+actor.pos.y+' at '+hz);
    }
    console.log(id,'paint + landing',x,y,z);
  }
}
