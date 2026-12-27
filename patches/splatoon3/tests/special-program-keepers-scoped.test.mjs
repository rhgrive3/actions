import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const built = process.env.INKWAVE_BUILT_SITE && resolve(process.env.INKWAVE_BUILT_SITE);
const T = await import(pathToFileURL(resolve(built || resolve(root, 'inkwave-public'), 'vendor/three/build/three.module.js')));
const { specialProgramKeepers, warmSpecialPrograms } = await import(pathToFileURL(resolve(built || root, 'patches/splatoon3/runtime/special-motion.mjs')));
const gauge = 'keeper:issue460-arrival-gauge';
const entries = [
  ['zooka','special:trizooka'],['vac','special:vac-vortex'],['inkStorm','special:storm-cloud'],
  ['tripleSlam','special:slam'],['bigBubbler','special:bubbler'],['cooler','special:tacticooler'],
  ['splattercolorScreen','keeper:screen-sheet'],['waveBreaker','keeper:waveFront'],
  ['superChump','keeper:decoy'],['inkstrike','keeper:strike'],['crab','keeper:s3-crab-detached-splashes'],
];

function allNodes(o) {
  const nodes=[];
  o.traverse(child=>{if(child!==o)nodes.push(child);});
  return nodes;
}
function fakeRenderer() {
  let rt=null;
  const compilations=[],shadows=[];
  const renderer={
    compilations,shadows,lost:false,
    info:{render:{frame:1}},
    getContext:()=>({isContextLost:()=>renderer.lost}),
    shadowMap:{enabled:true,needsUpdate:false,render(_lights,obj){shadows.push(allNodes(obj));}},
    getRenderTarget:()=>rt,setRenderTarget(t){rt=t;},
    compileAsync(o) {compilations.push({nodes:allNodes(o),root:o,rt});return Promise.resolve(o);},
  };
  return renderer;
}
function sceneAndCamera() {
  const scene=new T.Scene(),camera=new T.PerspectiveCamera();
  const light=new T.DirectionalLight();light.castShadow=true;scene.add(light);
  return {scene,camera};
}
function census(nodes) {
  return {
    objects:new Set(nodes).size,
    geometries:new Set(nodes.flatMap(n=>n.geometry?[n.geometry]:[])).size,
    materials:new Set(nodes.flatMap(n=>n.material?n.material:[])).size,
  };
}
const has=(nodes,name)=>nodes.some(n=>n.name===name);

test('scoped keepers are lazy, shared by special, and bounded across 266 distinct match compositions',async t=>{
  // Fresh injected namespace ensures no previous all-special warmup can mask lost selectivity.
  const THREE={...T}, r=fakeRenderer(), {scene,camera}=sceneAndCamera();
  const G={post:{composer:{readBuffer:{}}}};
  await warmSpecialPrograms(THREE,G,r,camera,scene,{specials:[entries[0][0]]});
  const first=r.compilations[0].nodes;
  assert.ok(has(first,gauge));assert.ok(has(first,'keeper:zooka-cartridge-transparent'));
  for(const [,name] of entries.slice(1))assert.ok(!has(first,name),name+' must not be compiled on first match');

  const all=[],zookaMaterials=new Set(),zookas=new Set();
  let count=0;
  for(const bits of [...Array(256).keys(),256,512,1024,2048,4095]){
    const declared=entries.filter((_,i)=>bits&(1<<i));
    const actors=declared.map(([special])=>({weapon:{catalogRecord:{special,family:'shooter'}}}));
    if(bits&2048)actors.push({weapon:{special:'unimplemented-special',type:'saber'}});
    r.info.render.frame++;
    const old=r.compilations.length;
    await warmSpecialPrograms(THREE,{...G,actors},r,camera,scene,
      {specials:declared.length?declared.map(([id])=>id):[], actors});
    assert.equal(r.compilations.length,old+1);
    const nodes=r.compilations.at(-1).nodes;
    const names=nodes.map(o=>o.name);
    for(const [i,[,name]] of entries.entries())assert.equal(names.includes(name),!!(bits&(1<<i)),[bits,name,names]);
    assert.ok(names.includes(gauge),bits+' must keep the same Super Jump gauge');
    assert.equal(names.includes('keeper:s3-wet-slash-1'),!!(bits&2048));
    assert.deepEqual(r.shadows.at(-1),nodes,'shadow pass uses the same match selection');
    assert.equal(r.shadowMap.needsUpdate,false);
    assert.equal(scene.children.length,1,'keepers are never members of the live scene');
    const zooka=nodes.find(x=>x.name==='special:trizooka');
    if(zooka)zookas.add(zooka);
    const housing=nodes.find(x=>x.name==='zooka-housing');
    if(housing)zookaMaterials.add(housing.material);
    all.push(...nodes);count++;
  }
  // Distinct unrecognized ids used to accumulate matching groups as different keys.
  for(let i=0;i<128;i++){
    r.info.render.frame++;
    await warmSpecialPrograms(THREE,G,r,camera,scene,{specials:['zooka','unknown-special-'+i,'constructor']});
    all.push(...r.compilations.at(-1).nodes);
  }
  // Flight keepers only appear on the exact equipped special and reuse
  // the same bounded bank and shadow path as the existing roster choices.
  const flights=['tentaMissiles','booyahBomb','ultraStamp'];
  for(const special of flights){
    r.info.render.frame++;
    await warmSpecialPrograms(THREE,G,r,camera,scene,{specials:[special]});
    const nodes=r.compilations.at(-1).nodes;
    for(const id of flights) assert.equal(has(nodes,'keeper:flight:'+id),id===special);
    assert.deepEqual(r.shadows.at(-1),nodes);
    all.push(...nodes);count++;
  }
  for(const [special,name] of [['killerWail','keeper:wailTail'],['zipcaster','keeper:zipTether']]){
    r.info.render.frame++;
    await warmSpecialPrograms(THREE,G,r,camera,scene,{specials:[special]});
    const nodes=r.compilations.at(-1).nodes;
    assert.ok(has(nodes,name));
    assert.equal(has(nodes,'keeper:wailTail'),special==='killerWail');
    // The placed devices are drawn, and cast shadows, as instanced batches.
    assert.equal(nodes.some(n=>n.isInstancedMesh&&n.name==='keeper:wailBatch'&&n.castShadow),special==='killerWail');
    assert.equal(has(nodes,'keeper:zipTether'),special==='zipcaster');
    assert.deepEqual(r.shadows.at(-1),nodes);
    all.push(...nodes);count++;
  }
  const full=specialProgramKeepers(THREE);
  const bounded=census(allNodes(full)),seen=census(all);
  t.diagnostic(JSON.stringify({matchCompositions:count,unknownVariants:128,bounded,seen,
    zookaObjects:zookas.size,zookaMaterials:zookaMaterials.size}));
  assert.deepEqual(seen,bounded,'live keeper instances cannot exceed one complete keeper bank');
  assert.equal(zookas.size,1);
  assert.equal(zookaMaterials.size,1);
});

test('alternating renderers and restored WebGL info retain per-renderer warm stamps, render targets, and legacy ownership',async t=>{
  const THREE={...T}, {scene,camera}=sceneAndCamera(),r1=fakeRenderer(),r2=fakeRenderer();
  const full=specialProgramKeepers(THREE),fullNodes=allNodes(full),originalParents=fullNodes.map(n=>n.parent);
  const gauge1=full.getObjectByName(gauge),otherScope=specialProgramKeepers({...THREE});
  assert.ok(gauge1);
  assert.notEqual(otherScope.getObjectByName(gauge),gauge1,'a second Three owner must not steal shared gauge from the first');
  assert.equal(gauge1.parent,full);
  const rosterA=[{weapon:{special:'trizooka'}}],rosterB=[{weapon:{special:'tacticooler'}}];
  const G={actors:rosterA};
  const initialRT=new THREE.WebGLRenderTarget(2,2);r1.setRenderTarget(initialRT);
  t.after(()=>initialRT.dispose());

  await warmSpecialPrograms(THREE,G,r1,camera,scene);
  assert.equal(r1.getRenderTarget(),initialRT);
  assert.equal(warmSpecialPrograms(THREE,G,r1,camera,scene),null,'dedup across kids on one renderer and frame');
  await warmSpecialPrograms(THREE,G,r2,camera,scene);
  assert.equal(r2.compilations.length,1,'a different renderer still has to warm that same scene/frame');
  const a=r1.compilations[0],b=r2.compilations[0];
  assert.notEqual(a.rt,b.rt,'no cross-renderer render target ownership');
  assert.equal(a.rt.texture.type,THREE.HalfFloatType);
  assert.equal(b.rt.texture.type,THREE.HalfFloatType);
  assert.deepEqual(a.nodes,b.nodes,'context-specific compilation uses the same bounded keeper objects');

  const beforeLoss=r1.compilations.length;
  let disposed=0;a.rt.addEventListener('dispose',()=>disposed++);
  r1.lost=true;
  assert.equal(warmSpecialPrograms(THREE,G,r1,camera,scene),null);
  assert.equal(r1.compilations.length,beforeLoss);
  r1.lost=false;r1.info={render:{frame:r1.info.render.frame}};
  await warmSpecialPrograms(THREE,G,r1,camera,scene);
  assert.equal(r1.compilations.length,beforeLoss+1,'restored renderer info must not inherit the prior frame stamp');
  assert.equal(disposed,0,'context restore must not delete WebGL handles belonging to the lost context');
  assert.notEqual(r1.compilations.at(-1).rt,a.rt,'restored context uses a new fallback target');

  assert.deepEqual(r1.compilations.at(-1).nodes,a.nodes);

  await warmSpecialPrograms(THREE,{actors:rosterB},r1,camera,scene);
  assert.ok(has(r1.compilations.at(-1).nodes,'cooler-glass'),'no accidental dedup across two rosters in the same frame');
  assert.ok(!has(r1.compilations.at(-1).nodes,'special:trizooka'));
  assert.deepEqual(fullNodes.map(n=>n.parent),originalParents,'both full and scoped keeper ownership survives');
  assert.equal(specialProgramKeepers(THREE),full);
  assert.equal(full.parent,null);
});

test('failed scoped compilation restores graph and target ownership and permits same-frame retry',async t=>{
  const THREE={...T}, {scene,camera}=sceneAndCamera(),r=fakeRenderer();
  const full=specialProgramKeepers(THREE),nodes=allNodes(full),parents=nodes.map(n=>n.parent);
  const original=r.compileAsync;
  r.compileAsync=()=>{throw new Error('intentional compile failure');};
  t.mock.method(console,'warn',()=>{});
  const initialRT=new THREE.WebGLRenderTarget(2,2);r.setRenderTarget(initialRT);
  t.after(()=>initialRT.dispose());
  const G={actors:[{weapon:{special:'wave'}}]};
  assert.equal(warmSpecialPrograms(THREE,G,r,camera,scene),null);
  assert.deepEqual(nodes.map(n=>n.parent),parents);
  assert.equal(r.getRenderTarget(),initialRT);
  r.compileAsync=original;
  await warmSpecialPrograms(THREE,G,r,camera,scene);
  assert.equal(r.compilations.length,1);
  assert.ok(has(r.compilations[0].nodes,'keeper:waveFront'));
  assert.equal(r.shadowMap.needsUpdate,false);
  assert.deepEqual(nodes.map(n=>n.parent),parents);
});

test('per-character shadow facades deduplicate only the real renderer cold warmup',async ()=>{
  const THREE={...T}, {scene,camera}=sceneAndCamera(),r=fakeRenderer();
  const G={actors:[{weapon:{special:'inkVac'}}],renderer:r};
  const facades=Array.from({length:8},()=>Object.create(r));
  for(const facade of facades)await warmSpecialPrograms(THREE,G,facade,camera,scene);
  assert.equal(r.compilations.length,1);
  assert.equal(r.shadows.length,1);
  const nextRenderer=fakeRenderer();
  await warmSpecialPrograms(THREE,G,nextRenderer,camera,scene);
  assert.equal(nextRenderer.compilations.length,1,'unrelated renderer cannot borrow G.renderer stamp');
});
