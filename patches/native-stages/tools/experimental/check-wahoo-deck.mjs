// Run with node --experimental-vm-modules, from a hydrated checkout.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {nativeFixture} from '../../tests/fixture.mjs';
import {unpackFaces} from '../../runtime/prebuilt-format.mjs';

const root = path.resolve(process.argv[2] || 'native-prebuilt', 'wahoo');
const {manifest,arrays} = JSON.parse(fs.readFileSync(path.join(root,'stage.json')));
const data = {manifest};
for (const [name,row] of Object.entries(arrays)) {
  const bytes = Buffer.concat(row.chunks.map(chunk=>{
    const raw = fs.readFileSync(path.join(root,chunk.file));
    assert.equal(createHash('sha256').update(raw).digest('hex'),chunk.sha256);
    return raw;
  }));
  data[name] = new globalThis[row.type](bytes.buffer,bytes.byteOffset,row.length);
}
manifest.faces = unpackFaces(data.faceF64,data.faceI32,data.faceTriangleOffsets,data.faceTriangles);
const f = await nativeFixture(), {G,THREE} = f;
G.level = new f.NativeLevel(data);
G.physics = new f.NativePhysics(G.level);
class CpuPaint extends f.PaintSystem {
  _initGPU(){this.quads=0;}
  _pushQuad(){}
}
G.paint = new CpuPaint(null,G.level,{atlasSize:2048,maxDensity:4,cell:.25});
const down = new THREE.Vector3(0,-1,0);
for (const sign of [1,-1]) {
  // Look inward from each pad. The left-hand drop used to land 4.47 units
  // below the deck. Include the joint between the original and added meshes.
  for (let x=-70; x<=-62; x+=.25) {
    // At plank joints a vertical ray can hit a bevel. Check for a shallow
    // joint with walkable support on both sides, never a drop to the floor below.
    const cast = dx=>G.physics.raycast(new THREE.Vector3(sign*(x+dx),16,sign*-2),down,2);
    const flat = hit=>hit.hit && hit.normal.y>.95 && Math.abs(hit.point.y-15)<.1;
    const center = cast(0);
    assert(center.hit && Math.abs(center.point.y-15)<.25, 'deck depth '+x*sign);
    if (!flat(center)) {
      for (const dx of [-.125,.125]) assert(flat(cast(dx)), 'deck joint '+(x+dx)*sign);
    }
  }
  for (const hz of [30,60,120]) {
    const actor=f.make();
    actor._integrate=f.Actor.prototype._integrate;
    actor.spawnAt(new THREE.Vector3(sign*-73,15.38756572,sign*-2),0);
    actor.intent.fire=false;
    actor.intent.move.set(sign,0,0);
    let minY=Infinity;
    for (let tick=0;tick<hz*2;tick++) {
      G.time+=1/hz;
      actor.update(1/hz);
      minY=Math.min(minY,actor.pos.y);
      assert(actor.alive);
    }
    assert(actor.grounded && minY>14.99 && sign*actor.pos.x>-63, 'crossing '+sign+' at '+hz);
    console.log({sign,hz,minY,end:actor.pos.toArray()});
  }
}
