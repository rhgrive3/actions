import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {admitPrebuiltStages, prebuiltConverterIdentity} from '../../../scripts/lib/inkwave-native-prebuilt.mjs';
import {nativeStageCatalog, pagesStageRecord, placedNativeStage} from '../../../scripts/lib/inkwave-native-stages.mjs';
import {PREBUILT_SCHEMA} from '../runtime/prebuilt-format.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const placed = nativeStageCatalog().unavailableStages.map(placedNativeStage).filter(Boolean);
test('placed layouts require both valid supports, source pins and a full prebuilt', () => {
  assert.deepEqual(placed.map(s=>s.id).sort(), ['lemuria','mahi']);
  for (const stage of placed) {
    assert.equal(stage.prebuiltOnly, true);
    assert.equal(stage.sourceCommit, '6dd8010fc29d9eb45f59092072d32b1a0108b57b');
    assert.notDeepEqual(stage.spawnPads[0], stage.spawnPads[1]);
    for (const change of [{stageSha256:''},{spawnPads:[[0,1,2]]},{bounds:{minX:9999}}])
      assert.throws(()=>placedNativeStage({id:stage.id,placedPrebuilt:{...stage,...change}}));
  }
});

test('placed admission rejects changed spawn, changed digest, missing pack and corrupted array independently', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'placed-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const s = {...placed[0]};
  fs.mkdirSync(path.join(root,s.id));
  const bytes = Buffer.from([1,2,3,4]);
  const chunk = {bytes:4,sha256:sha(bytes),file:'vertices.0.bin'};
  const record = {
    schema:PREBUILT_SCHEMA, id:s.id, internal:s.internal, sourceCommit:s.sourceCommit, sourceSha256:s.sourceSha256,
    stageIntegritySha256:s.integritySha256, converter:prebuiltConverterIdentity(), glbSha256:s.sourceSha256,
    glbBytes:s.sourceBytes, arrays:{vertices:{chunks:[chunk]}},
    manifest:{...s,prebuiltTexturePacks:[{...chunk,file:'color.bin'}],
      prebuiltTextures:{surface:{color:{pack:'color.bin',offset:0,bytes:4}}}},
  };
  const raw = JSON.stringify(record);
  s.stageSha256 = sha(raw);
  const check = (stage=s) => admitPrebuiltStages([stage],root);
  fs.writeFileSync(path.join(root,s.id,'stage.json'),raw);
  const payload = path.join(root,s.id,chunk.file);
  fs.writeFileSync(payload,bytes);
  assert.deepEqual(check().missing,[s.id]);
  fs.writeFileSync(path.join(root,'color.bin'),bytes);
  assert.equal(check().admitted[s.id].stageSha256,s.stageSha256);
  assert.deepEqual(check({...s,spawnPads:s.spawnPads.slice().reverse()}).stale,[s.id]);
  assert.deepEqual(check({...s,stageSha256:sha('other')}).stale,[s.id]);
  fs.writeFileSync(payload,Buffer.alloc(4));
  assert.deepEqual(check().missing,[s.id]);
});

test('Pages keeps all placed maps and only defers OBJ details with verified PNG metadata', () => {
  const legacy = {albedo:{pack:'color'},normal:{pack:'detail'}};
  const added = {normal:{pack:'placed'},roughness:{pack:'placed'}};
  const raw = pagesStageRecord({
    manifest:{prebuiltTexturePacks:['color','detail','placed'].map(file=>({file})),
      prebuiltTextures:{legacy,added}},
    extra:{integrity:{legacy:{gitSha1:'a'.repeat(40),bytes:120}}},
  });
  const m = JSON.parse(raw).manifest;
  assert.deepEqual(m.prebuiltTextures.legacy,{albedo:{pack:'color'}});
  assert.deepEqual(m.prebuiltTextures.added,{normal:{pack:'placed'},roughness:{pack:'placed'}});
  assert.deepEqual(m.prebuiltTexturePacks.map(p=>p.file),['color','placed']);
});
