import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';
import { readVisualDetailIslands, validVisualDetailIslands, visualDetailIslandRulesSha } from '../../../scripts/lib/inkwave-visual-detail-islands.mjs';
import { studyDetailLayerIslands } from '../tools/visual-detail-island-analysis.mjs';

test('native visual island data is stage and rules bound, independent of served packaging',()=>{
 const stage='a'.repeat(64), rules='b'.repeat(64), dir=mkdtempSync(path.join(tmpdir(),'inkwave-visual-islands-'));
 try{
  const snapshot={schema:1,id:'crableg',sourceStageSha256:stage,rulesSha256:rules,baseMax:20,overrides:[[2,3,21,4],[4,3,21,4]]};
  const file=path.join(dir,'crableg.json');
  assert.ok(validVisualDetailIslands(snapshot));
  writeFileSync(file,JSON.stringify(snapshot));
  assert.deepEqual(readVisualDetailIslands('crableg',stage,rules,dir),
    {schema:1,sourceStageSha256:stage,baseMax:20,overrides:snapshot.overrides});
  assert.equal(readVisualDetailIslands('crableg','c'.repeat(64),rules,dir),null);
  assert.equal(readVisualDetailIslands('crableg',stage,'c'.repeat(64),dir),null);
  assert.equal(readVisualDetailIslands('inkblot',stage,rules,dir),null);
  for(const overrides of [[[2,3,21,4],[2,3,21,4]],[[2,3,21,4],[4,9,21,4]],[[2,3,20,4]],[[2,3,65536,4]]]){
    writeFileSync(file,JSON.stringify({...snapshot,overrides}));
    assert.equal(readVisualDetailIslands('crableg',stage,rules,dir),null);
  }
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('only visually verified stage plans and the reviewed Scorch group are admitted',()=>{
 const rules=visualDetailIslandRulesSha();
 const published=[
  ['crableg','5aaeddb66da91fbec83ae438012b07447122dfa888c53f89191d94d8bab1d8f1',755],
  ['scorch','b5a99be9fc94e1ec5a011eb484111fd309189f9116baf7e07f8fd54f464016bb',4],
 ];
 for(const [id,sha,count] of published){
  const pack=readVisualDetailIslands(id,sha,rules);
  assert.equal(pack?.overrides.length,count,id);
  if(id==='scorch'){
   assert.deepEqual(new Set(pack.overrides.map(row=>row[1])),new Set([45]));
   assert.deepEqual(new Set(pack.overrides.map(row=>row[2])),new Set([2708]));
   assert.deepEqual(pack.overrides.map(row=>row[0]),[2469,2471,3615,3625]);
   assert.ok(!pack.overrides.some(row=>[3629,2466,3284,5535,5566].includes(row[0])),
     'keep lower, dry foreground and the unsafe central-ramp charts on their original plane');
   assert.equal(readVisualDetailIslands(id,'c'.repeat(64),rules),null);
  }
 }
 assert.equal(readVisualDetailIslands('inkblot','a4b40c2af3f6cf60beaa3f415b4c2dabd58151cd76d4d6597c8201c612dd40d8',rules),null);
});

test('old native reserve addresses win under pressure; a parallel layer consumes only a spare slot',async()=>{
 const {selectNativeLayeredDetailPages, THREE}=await fixture({
   productionComposition:true,fullRuntime:true,
   extraExports:"export {selectNativeLayeredDetailPages} from './patches/native-stages/runtime/native-paint-detail.mjs';",
 });
 const center=new THREE.Vector3(0,8,0);
 const old=Array.from({length:18},(_,id)=>({x:id*8,z:0,center:new THREE.Vector3(id*8,0,0),slot:id<16?id:-1,plane:{id:id+1,key:'p'+(id+1),d:0}}));
 const upper={...old[0],center:new THREE.Vector3(0,8,0),slot:-1,plane:{id:19,key:'p19',d:8,basePlane:old[0].plane}};
 const packed=[...selectNativeLayeredDetailPages([...old,upper],center)];
 assert.equal(packed.length,16);
 assert.ok(packed.includes(upper));
 assert.ok(old.slice(1,16).every(p=>packed.includes(p)));
 assert.ok(!packed.includes(old[0]));
 const spare=[...selectNativeLayeredDetailPages([...old.slice(0,15),upper],center)];
 assert.equal(spare.length,16);
 assert.ok(spare.includes(upper)&&spare.includes(old[0]));
});

test('offline projection separates independent overlapping sloped sheets, not a matched welded join or coplanar duplicate',()=>{
 const tri=(x,y,z,dx,dz)=>[x,y,z,x+dx,y+dx*.5,z,x,y,z+dz];
 const probe=(facesAt,dual=true)=>{
  const positions=facesAt.flatMap(a=>tri(...a));
  const faces=facesAt.map(([x,y,z,dx,dz],id)=>({id,atlas:{},triangles:[id],origin:{y},bounds:[[x,y,z],[x+dx,y+dx*.5,z+dz]]}));
  const plane={id:1},planes=new Map(faces.map(f=>[f,plane]));
  return studyDetailLayerIslands({data:{triangles:Float32Array.from(positions)}},planes,()=>true,dual?()=>({positive:true}):()=>null);
 };
 const stack=probe([[0,0,0,8,8],[0,2.1,0,8,8]]);
 assert.equal(stack.overrides.length,1);
 assert.equal(stack.conflicts,1);
 assert.deepEqual(probe([[0,0,0,8,8],[0,0,0,8,8]]).overrides,[]);
 assert.deepEqual(probe([[0,0,0,8,8],[0,.0026,0,8,8]]).overrides,[]);
 assert.deepEqual(probe([[0,0,0,8,8],[0,2.1,0,8,8]],false).overrides,[]);
});

test('compact shipped Raw/Pages configs restore every signed visual row and retain the old empty config', async () => {
 const {emitNativeStageConfig,readVisualDetailIslands}=await import('../../../scripts/lib/inkwave-visual-detail-islands.mjs');
 const entries=Object.fromEntries(['crableg','scorch'].map(id=>{
  const canonical=JSON.parse(readFileSync(new URL('../tools/visual-detail-islands/'+id+'.json',import.meta.url),'utf8'));
  return [id,{stageSha256:canonical.sourceStageSha256,visualDetailIslands:readVisualDetailIslands(id,canonical.sourceStageSha256,canonical.rulesSha256)}];
 }));
 assert.deepEqual(Object.values(entries).map(e=>e.visualDetailIslands.overrides.length),[755,4]);
 const load=async text=>(await import('data:text/javascript;base64,'+Buffer.from(text).toString('base64'))).nativeStageBuild;
 for(const deflateArrays of [false,true]){
  const stages=Object.fromEntries(Object.entries(entries).map(([id,entry])=>[id,{
   ...entry,stageSha256:deflateArrays?'0'.repeat(64):entry.stageSha256,
   turf:id==='crableg'?{sourceStageSha256:entry.stageSha256,stageSha256:deflateArrays?'0'.repeat(64):entry.stageSha256}:undefined,
  }]));
  const config=JSON.parse(JSON.stringify({schema:1,prebuilt:{deflateArrays,stages}}));
  const old='export const nativeStageBuild = '+JSON.stringify(config)+';';
  const packed=emitNativeStageConfig(config);
  assert(packed.length+15000<old.length,'use the compact production representation');
  assert.deepEqual(await load(packed),await load(old));
  assert.deepEqual(config,await load(old),'the emitter must not mutate builder metadata');
 }
 const small={prebuilt:{stages:{scorch:entries.scorch}}};
 assert.equal(emitNativeStageConfig(small),'export const nativeStageBuild = '+JSON.stringify(small)+';',
  'do not pay the fixed decoder overhead for a tiny plan alone');
 const missing={prebuilt:{stages:{inkblot:{stageSha256:'f'.repeat(64)}}}};
 assert.equal(emitNativeStageConfig(missing),'export const nativeStageBuild = '+JSON.stringify(missing)+';');
 assert.equal(emitNativeStageConfig(null),'export const nativeStageBuild = null;');
});
