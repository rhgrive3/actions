// node --experimental-vm-modules scripts/check-inkwave-native-face-layers.mjs [--level] [stage ...]
// --level also loads the collision and paint arrays and builds the live ink
// masks. INKWAVE_NATIVE_AUDIT_ARRAYS may supply missing LFS files by stage ID.
// --save-masks=DIR exports these masks for check-inkwave-native-depth-browser.
import assert from 'node:assert/strict';
import { auditChunk } from './lib/inkwave-native-audit-chunk.mjs';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nativeFixture } from '../patches/native-stages/tests/fixture.mjs';
import { unpackFaces } from '../patches/native-stages/runtime/prebuilt-format.mjs';
import { prepareNativeZFightingPlan } from '../patches/native-stages/runtime/native-zfighting.mjs';

import { isOpaquePlate } from '../patches/native-stages/runtime/native-solid-plates.mjs';
const saved=process.argv.find(s=>s.startsWith('--masks='))?.slice(8);
const root='native-prebuilt',withLevel=process.argv.includes('--level');
const saveMasks=process.argv.find(s=>s.startsWith('--save-masks='))?.slice(13);
if(saveMasks){
  assert.ok(withLevel,'--save-masks requires --level');
  mkdirSync(saveMasks,{recursive:true});
}
const stages=process.argv.slice(2).filter(id=>id!=='--level'&&!id.startsWith('--save-masks=')&&!id.startsWith('--masks='));
if(!stages.length){
  stages.push(...readdirSync(root).filter(id=>existsSync(join(root,id,'stage.json'))).sort());
  assert.equal(stages.length,25);
}
const {NativeLevel,nativeDisplay}=await nativeFixture({renderOnly:true});
const render=readFileSync('patches/native-stages/runtime/native-render.mjs','utf8');
const ghost=Function(render.slice(render.indexOf('const NATIVE_GHOST_PROXY_RE'),render.indexOf('export function nativeDisplay('))
  .replace('export function isNative','function isNative')+'return isNativeGhostVisual;')();

function stageData(id){
  const dir=join(root,id),{manifest,arrays}=JSON.parse(readFileSync(join(dir,'stage.json')));
  const data={manifest};
  for(const [key,{type,length,chunks}] of Object.entries(arrays)){
    if(!withLevel&&key!=='indices'&&key!=='vertices')continue;
    const TypedArray={Float32Array,Float64Array,Int32Array,Uint8Array,Uint32Array}[type];
    const value=data[key]=new TypedArray(length),bytes=new Uint8Array(value.buffer);
    let offset=0;
    for(const chunk of chunks){
      const buffer=auditChunk(id,chunk);
      bytes.set(buffer,offset);
      offset+=buffer.byteLength;
    }
    assert.equal(offset,bytes.length);
  }
  if(saved){
    assert.ok(!withLevel);
    const masks=JSON.parse(readFileSync(join(saved,id+'.mask')));
    assert.equal(masks.length,manifest.objects.length);
    manifest.objects.forEach((o,i)=>{
      if(masks[i]){
        assert.equal(masks[i].length,o.ic/3);
        o.inkUnderlayMask=Uint8Array.from(masks[i]);
      }
      if(o.collidable&&isOpaquePlate(o,manifest.materials[o.material]))o.grate=false;
    });
  }
  if(withLevel){
    manifest.faces=unpackFaces(data.faceF64,data.faceI32,data.faceTriangleOffsets,data.faceTriangles);
    new NativeLevel(data,{optimization:true});
    if(saveMasks)writeFileSync(join(saveMasks,id+'.mask'),
      JSON.stringify(manifest.objects.map(o=>o.inkUnderlayMask?Array.from(o.inkUnderlayMask):null)));
  }
  return data;
}

// Compare the complete multiset of edited corners. Compaction, batching and
// tile culling may change vertex IDs and triangle order.
function key(v,i,start,layer){
  const parts=[layer];
  for(let n=start;n<start+3;n++)for(let k=0;k<8;k++)parts.push(v[8*i[n]+k]);
  return parts.join(',');
}

function check(data,optimization){
  const {manifest:m,vertices,indices}=data;
  const ghosts=new Set(m.objects.filter(o=>o.active&&ghost(o,m.materials[o.material])).map(o=>o.name));
  const plan=prepareNativeZFightingPlan(m,vertices,indices,null,{skipBackToBack:ghosts,skipOccluders:ghosts});
  assert.ok(plan.layers?.size,m.id+' requires the baked table');
  const expected=new Map();
  const hidden=Array.from(plan.interiors?.values()??[]).reduce((n,row)=>n+row.length,0);
  let source=0,removed=0,underlay=0;
  for(const o of m.objects){
    if(!o.active||ghosts.has(o.name)||plan.hiddenObjects.has(o.name))continue;
    const ov=plan.overrideByObject.get(o.name);
    const v=ov?.vb??vertices.subarray(o.vo*8),i=ov?.ib??indices.subarray(o.io,o.io+o.ic);
    source+=i.length/3;
    const row=plan.layers.get(o);
    if(!row)continue;
    assert.equal(row[1],i.length,o.name);
    let mask=o.inkUnderlayMask;
    if(mask&&ov?.dropped)mask=mask.filter((_,k)=>!ov.dropped[k]);
    for(const edit of row.slice(2)){
      const t=edit>>>8,layer=edit&255;
      if(mask?.[t]){underlay++;continue;}
      if(layer===15){removed++;continue;}
      const token=key(v,i,3*t,layer);
      expected.set(token,(expected.get(token)??0)+1);
    }
  }
  const display=nativeDisplay(data,new Map(),'high',{optimization,compactVertices:true,prebuilt:true,captureInkDisplayPositions:true});
  try{
    const stats=display.group.userData.nativeZFightingMetrics;
    let triangles=0,ranked=0,attributeBytes=0,displayBytes=0,displayVertices=0;
    const buffers=new Set();
    for(const mesh of display.group.children){
      const g=mesh.geometry,i=g.index.array,attr=g.attributes.nativeFaceLayer;
      triangles+=i.length/3;
      displayBytes+=i.byteLength;
      for(const a of Object.values(g.attributes)){
        const array=a.data?.array??a.array;
        if(buffers.has(array))continue;
        buffers.add(array);
        displayBytes+=array.byteLength;
        if(a===g.attributes.position)displayVertices+=a.count;
      }
      if(!attr)continue;
      assert.ok(!mesh.userData.nativeInkUnderlay);
      assert.equal(attr.count,g.attributes.position.count);
      attributeBytes+=attr.array.byteLength;
      for(let t=0;t<i.length;t+=3){
        const layer=attr.getX(i[t]);
        assert.equal(layer,attr.getX(i[t+1]));
        assert.equal(layer,attr.getX(i[t+2]));
        if(!layer)continue;
        if(layer>=5){
          assert.equal(attr.itemSize,4);
          const v=g.attributes.position.data.array;
          const a=i[t]*8,b=i[t+1]*8,c=i[t+2]*8;
          const x=v[b]-v[a],y=v[b+1]-v[a+1],z=v[b+2]-v[a+2];
          const u=v[c]-v[a],s=v[c+1]-v[a+1],r=v[c+2]-v[a+2];
          const n=[y*r-z*s,z*u-x*r,x*s-y*u],len=Math.hypot(...n);
          assert.ok(len>0);
          for(let k=0;k<3;k++)for(let j=0;j<3;j++)
            assert.ok(Math.abs(attr.array[4*i[t+k]+1+j]-127-127*n[j]/len)<=.501,m.id+' face normal');
        }
        const token=key(g.attributes.position.data.array,i,t,layer);
        assert.ok(expected.has(token),m.id+' unexpected layer on '+mesh.name);
        if(expected.get(token)===1)expected.delete(token);
        else expected.set(token,expected.get(token)-1);
        ranked++;
      }
    }
    assert.equal(expected.size,0,m.id+' missing edits');
    assert.equal(triangles,source-removed-hidden);
    assert.equal(stats.interiorTrianglesRemoved??0,hidden);
    assert.equal(stats.identicalTrianglesRemoved??0,removed);
    assert.equal(stats.layeredTriangles??0,ranked);
    return {optimization,source,triangles,ranked,removed,hidden,underlay,attributeBytes,displayBytes,displayVertices,split:stats.splitVertices??0};
  }finally{display.dispose();}
}

for(const id of stages){
  const data=stageData(id);
  const results=[check(data,true),check(data,false)];
  console.log(JSON.stringify({id,withLevel,saved:!!saved,results}));
}
