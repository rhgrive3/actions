// Pinned migration of the shipped prebuilds, without re-encoding any texture.
// Run at repo root with hydrated inputs from 9ac1e3a0d and a fresh output dir.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {alignStaticDeck, rebuildCaterrrPaint} from '../caterrr-glb-convert.mjs';
import {resolveDeckMetadata, caterrrStageIntegrity, attachPlayableMetadata} from '../caterrr-ktx2-pack.mjs';
import {addPartitionPaint} from './partition-paint.mjs';
import {buildSourceBVH} from '../../runtime/source-convert.mjs';
import {PREBUILT_CHUNK_BYTES, FACE_I32} from '../../runtime/prebuilt-format.mjs';

const base={
  lemuria:'928a776320e7f2834130dd9bae5e5b2fe64a8c9edfd4ecb7c1e2924e30d77a80',
  mahi:'5a165db3abaf8f23f74db37c797bb0c66982e5e2767a8270c37ef40932fefff3',
  inkblot:'54ddd721cbd70abfc2cdf41240f689199cde80ba651a78fedc400e9f2df63f29',
};
const sha=b=>createHash('sha256').update(b).digest('hex');
const [root,out]=process.argv.slice(2);
fs.mkdirSync(out);
for(const [id,pin] of Object.entries(base)){
  const dest=path.join(out,id);
  fs.mkdirSync(dest);
  const raw=fs.readFileSync(path.join(root,id,'stage.json'));
  assert.equal(sha(raw),pin);
  const record=JSON.parse(raw),m=record.manifest,data={manifest:m};
  for(const [name,spec] of Object.entries(record.arrays)){
    const bytes=Buffer.concat(spec.chunks.map(c=>{
      const b=fs.readFileSync(path.join(root,id,c.file));
      assert.equal(sha(b),c.sha256);
      return b;
    }));
    data[name]=new globalThis[spec.type](bytes.buffer,bytes.byteOffset,spec.length);
  }
  if(id==='inkblot')addPartitionPaint(data,m);
  else{
    const meta=resolveDeckMetadata(record);
    alignStaticDeck(data,meta);
    const {chartMaxPlaneError,...paint}=rebuildCaterrrPaint(data);
    Object.assign(data,paint,buildSourceBVH(data.triangles));
    m.chartMaxPlaneError=chartMaxPlaneError;
    m.gridCells=data.mask.length;
    m.geometry.bvhNodes=data.nodes.length/8;
    m.prebuiltFaces=m.geometry.paintFaces=data.faceI32.length/FACE_I32;
    attachPlayableMetadata(m,meta);
    record.stageIntegritySha256=caterrrStageIntegrity(meta);
  }
  for(const [name,spec] of Object.entries(record.arrays)){
    const a=data[name],bytes=Buffer.from(a.buffer,a.byteOffset,a.byteLength);
    const chunks=[];
    for(let at=0;at<bytes.length;at+=PREBUILT_CHUNK_BYTES){
      const file=name+'.'+chunks.length+'.bin',b=bytes.subarray(at,at+PREBUILT_CHUNK_BYTES);
      fs.writeFileSync(path.join(dest,file),b);
      chunks.push({file,bytes:b.length,sha256:sha(b)});
    }
    spec.length=a.length;
    spec.chunks=chunks;
  }
  const json=JSON.stringify(record);
  fs.writeFileSync(path.join(dest,'stage.json'),json);
  console.log(id,sha(json),record.stageIntegritySha256);
}
