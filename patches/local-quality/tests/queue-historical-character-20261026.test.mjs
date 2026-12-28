import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import {parse} from '../../loading-cache/vendor/acorn.mjs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {adaptQueueVisualWorld20261031} from '../queue-visual-world-20261031-adapter.mjs';
import {adaptQueueUiAudio20261031} from '../queue-ui-audio-20261031-adapter.mjs';
import {adaptQueueWeapons20261031} from '../queue-weapons-20261031-adapter.mjs';
import {adaptReviewedHotpaths20261107} from '../reviewed-hotpaths-20261107-adapter.mjs';
import {adaptAuditFixes20261122} from '../audit-fixes-20261122-adapter.mjs';
import {adaptNonWasmWaste} from '../nonwasm-waste-adapter.mjs';
import {adaptShowcaseStance} from '../showcase-stance-adapter.mjs';
import {adaptLockerEditorialPose} from '../locker-editorial-pose-adapter.mjs';
import {adaptDualiesStanceSpread} from '../../splatoon3/dualies-stance-spread-adapter.mjs';
import {adaptHistoricalCharacter20261026} from '../queue-historical-character-20261026-adapter.mjs';
import {adaptRemainingVisualQueue20261027} from '../queue-remaining-visual-20261027-adapter.mjs';
import {adaptWorldNative20261029} from '../queue-world-native-20261029-adapter.mjs';
import {adaptQueueVisualContinuation20261029} from '../queue-visual-continuation-20261029-adapter.mjs';
import {adaptCombatGpuCpuPerfect,adaptCombatWave345} from '../combat-gpu-cpu-perfect-adapter.mjs';
import {adaptLateRoot20261029} from '../queue-late-root-20261029-adapter.mjs';
import {replaceOnce} from '../adapter.mjs';
import {restoreUnseenPoseOwner} from './reviewed-unseen-pose-owner.mjs';
import {reverseReviewedMotionEpoch,reverseReviewedCharacterWave} from './reviewed-motion-epoch.mjs';
import {reverseReviewedRenderQueueOwner,replayReviewedRenderQueueOwner,reviewedRenderOwnerPaths,reviewedRenderHunkCount,restoreReviewedFirefightBudgetSourceController,adoptReviewedFirefightBudgetSourceController,reviewedFirefightBudgetHunkCount} from './reviewed-render-queue-owner.mjs';
import {sourceLoadedActorFixture} from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';
import {restoreReviewedOctolingOwner} from './reviewed-octoling-source-epoch.mjs';
import {adoptCurrentHairDetail,restoreCurrentHairDetail} from './reviewed-hair-detail.mjs';
import {adoptReviewedCharacterShape,restoreReviewedCharacterShape} from './reviewed-character-shape.mjs';
const oracleBytes=fs.readFileSync(new URL('./fixtures/queue-historical-character-before-20261026.json',import.meta.url));
const oracle=JSON.parse(oracleBytes);
const raw=rel=>fs.readFileSync(new URL('../../../inkwave-public/'+rel,import.meta.url),'utf8');
const baseline=(rel,source)=>{
 const frozen=oracle.modules[rel]?.source;
 if(frozen===undefined)return adaptBuildSource(rel,source,{wardrobe:false});
 return rel==='src/game/character-hair.js'?adoptCurrentHairDetail(frozen):frozen;
};
// The per-outfit wardrobe cuts are a later look change, not an optimization:
// both sides here keep the one shared cloth mesh the frozen source describes.
const candidate=(rel,source)=>adaptBuildSource(rel,source,{wardrobe:false});
// Only the frozen textual boundary uses the preceding composition. Runtime
// geometry and pose cases below still compare the complete default pipeline.
const weaponBudgetRelease=`    // The weapon in hand is replaced after this returns, so it stays held here.
    const spare = Object.keys(this.weapons).filter(k => this.weapons[k] !== this.weapon);
    for (const k of spare.slice(0, Math.max(0, spare.length - 1))) delete this.weapons[k];
`,weaponBudgetTrim=`    trimWeaponDefs(function* () { for (const c of LIVE) yield* Object.values(c.weapons); yield w; });
`;
function historicalOwnerCandidate(rel,source,reviewedPreBobKnotGeo=false){
 const live=source;
 source=restoreReviewedOctolingOwner(rel,live);
 if(source!==live){
  const actual=adaptBuildSource(rel,live);
  assert.notEqual(actual,adaptBuildSource(rel,source),'Octoling owner still composes on the actual current source: '+rel);
  parse(actual,{ecmaVersion:'latest',sourceType:'module'});
  for(const changed of [live+'\n',live.slice(1)])assert.throws(()=>restoreReviewedOctolingOwner(rel,changed),/complete current raw Octoling owner/);
 }
 const prior=adaptBuildSource(rel,source,{queueVisualWorld20261031:false,queueUiAudio20261031:false,queueWeapons20261031:false,dualiesStanceSpread:false,reviewedHotpaths20261107:false,auditFixes20261122:false,nonWasmWaste:false,lockerEditorialPose:false,showcaseStance:false,wardrobe:false,reviewedPreBobKnotGeo});
 const replay=adaptReviewedHotpaths20261107(rel,adaptDualiesStanceSpread(rel,adaptQueueWeapons20261031(rel,adaptQueueUiAudio20261031(rel,adaptQueueVisualWorld20261031(rel,prior))),replaceOnce),replaceOnce);
 const afterAudits=adaptNonWasmWaste(rel,adaptAuditFixes20261122(rel,replay,replaceOnce),replaceOnce);
 const afterLocker=adaptLockerEditorialPose(rel,afterAudits);
 assert.equal(adaptShowcaseStance(rel,afterLocker,replaceOnce),adaptBuildSource(rel,source,{wardrobe:false,reviewedPreBobKnotGeo}),rel+' complete later queue replay retains composition for the selected source epoch');
 // The Dualies slide pose also drives the hip height: one more exported pose
 // channel, newer than every owner epoch below.
 if(rel!=='src/game/character.js')return prior;
 let historical=replaceOnce(prior,'SQY,SQXZ,HLP,HLY });','SQY,SQXZ,HLP });','hip-height pose channel export');
 // The uniform ink cache added the owning mesh to both calls after this epoch.
 // The bounded weapon model cache came later; reverse exactly its import and release.
 historical=replaceOnce(historical,'getWeaponDef, trimWeaponDefs, getSubDef','getWeaponDef, getSubDef','weapon model budget import');
 historical=replaceOnce(historical,weaponBudgetRelease,'','weapon model budget release');
 historical=replaceOnce(historical,weaponBudgetTrim,'','weapon model budget trim');
 historical=replaceOnce(historical,'farGeometry(w.def.ink, 300, w.inkFar)','farGeometry(w.def.ink, 300)','far ink warmup owner');
 return replaceOnce(historical,'farGeometry(x.def.ink, 300, x.inkFar)','farGeometry(x.def.ink, 300)','far ink display owner');
}
const pair=rel=>[baseline(rel,raw(rel)),candidate(rel,raw(rel))];
const bytes=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength);
const geometry=g=>Object.fromEntries([...Object.entries(g.attributes).map(([k,a])=>[k,bytes(a.array)]),['index',g.index?bytes(g.index.array):null]]);
function body(code){const edits=parse(code,{ecmaVersion:'latest',sourceType:'module'}).body.flatMap(n=>n.type==='ImportDeclaration'||n.type==='ExportAllDeclaration'?[[n.start,n.end]]:n.type==='ExportNamedDeclaration'?[[n.start,n.declaration?.start??n.end]]:[]);for(const[a,b]of edits.reverse())code=code.slice(0,a)+code.slice(b);return code;}
function leaf(code,names,G={},K={},math=Math){return new Function('THREE','G','K','CS','MC','PART','Math',body(code)+'\nreturn {'+names+'};')(THREE,G,K,{}, {}, {},math);}
const sha=s=>createHash('sha256').update(s).digest('hex');
// Hair-anatomy ownership extended the portrait cleanup API after the
// render descriptor was sealed. Compare both complete epochs, not a hash swap.
const portraitOwnerPrior = 'installPortraitCharacterReuse(Character, { THREE, STYLE, resolveStyle, mulberry, getHairStyle, getRestPositions, getBoneInverses, BONE_NAMES, BONE_PARENT, HAIR_MAX, HAIR_SEGS, T_GAME, SKIN_TONES, makeSkinMaterial, HEAD_CTR, TAU });';
const portraitOwnerCurrent = portraitOwnerPrior.replace('TAU });', "TAU, ...(typeof getHairAnatomy483 === 'function' ? { REST, HEAD_C483, HAIR_NATIVE_483, getHairAnatomy483, releaseHairAnatomy483, releaseHairKey483 } : {}) });");
// Exact new API handoff: reverse only the optional proportion-rest export,
// then require the entire previously sealed owner to retain its original digest.
const portraitOwnerNext = portraitOwnerCurrent.replace("TAU, ...(typeof getHairAnatomy483", "TAU, ...(typeof s3ProportionRest === 'function' ? { s3ProportionRest } : {}), ...(typeof getHairAnatomy483");
function restorePortraitOwner(source) {
 assert.equal(sha(source),'f514661b0a1bf701acf054e8dc9f81adae63149879b06e9de6f2edf7c028f976','complete current portrait/hair owner');
 const preceding=replaceOnce(source,portraitOwnerNext,portraitOwnerCurrent,'portrait proportion-rest API');
 assert.equal(sha(preceding),'396f7a78da9c7febf29d436b3e5f2f62d5f763895e4caf2a1ce252e084915cf5','complete preceding portrait/hair owner');
 assert.equal(replaceOnce(preceding,portraitOwnerCurrent,portraitOwnerNext,'replay portrait proportion-rest API'),source);
 return replaceOnce(preceding,portraitOwnerCurrent,portraitOwnerPrior,'portrait hair ownership API');
}
// Weapon cards hold their weapon still in its own family pose (weapon-catalog-adapter.mjs).
const weaponDisplayImport="import { PORTRAIT_HOLDS } from '../../patches/splatoon3/runtime/weapon-models/family-holds.mjs';\n";
const weaponDisplayPose=`    } else if (name === 'weapon_display') {
      const pose = PORTRAIT_HOLDS[weaponBehaviorFamily(this.weaponModel)];
      if (!pose) { this._dMenuIdle(D, t); return; }
      // Keep the grounded stance and expression, with no flourish or twirl.
      this._dLobby(D, 0);
      D[HEAD] = .015; D[HEAD + 1] = -.18;
      setAnc(D, pose);
      setE(D, POLER, ...pose.right);
      D[IKL] = pose.two ? 1 : 0;
      D[LTW] = 0;
      if (pose.two) {
        setE(D, POLEL, ...pose.left);
        D[HANDPL] = 0;
      } else {
        D[UARML] = -.08; D[UARML + 2] = .16; D[FARML] = -.44;
        D[HANDL] = D[HANDL + 2] = 0; D[HANDPL] = .8;
      }
`;
function restoreWeaponDisplayPose(source) {
 let prior=replaceOnce(source,weaponDisplayImport,'','weapon display holds import');
 prior=replaceOnce(prior,'weaponModelKey, weaponBehaviorFamily, weaponModelFamily','weaponModelKey, weaponModelFamily','weapon display family import');
 return replaceOnce(prior,weaponDisplayPose,'','weapon display pose');
}
// Asymmetric dualies select an independent left mesh. Project that single
// owner out of the historical text cases, not the live model/pose fixtures.
const dualieLeftPrior='if (d.dual && d.inHandL) w.left = this._weaponInstance(d, true);';
const dualieLeftCurrent='if (d.dual && d.inHandL) w.left = this._weaponInstance(getWeaponDef(kind, true), true);';
function restoreDualieLeftOwner(source) {
 assert.equal(sha(source),'b104c650259b172d454dbab03e40492c830683eae4f7a9497f1915eff2fa97cf','complete asymmetric dualies owner');
 const prior=replaceOnce(source,dualieLeftCurrent,dualieLeftPrior,'asymmetric dualies left mesh');
 assert.equal(sha(prior),'f514661b0a1bf701acf054e8dc9f81adae63149879b06e9de6f2edf7c028f976','complete pre-asymmetric dualies owner');
 assert.equal(replaceOnce(prior,dualieLeftPrior,dualieLeftCurrent,'replay asymmetric dualies left mesh'),source);
 return prior;
}
const finalCharacterOwnerBytes=fs.readFileSync(new URL('./fixtures/queue-historical-character-wave345-1915.json',import.meta.url));
function finalCharacterOwner(bytes=finalCharacterOwnerBytes){
 assert.equal(sha(bytes),'6499e7ee29fcbd3f7cf8ea91f1d573d295a8187aadb1f1212f1e2dfb3b22a3ba','sealed final Character owner tuple');
 return JSON.parse(bytes);
}
function replayFinalCharacterOwner(source,bytes=finalCharacterOwnerBytes){
 const {before,after,label}=finalCharacterOwner(bytes);
 return replaceOnce(source,before,after,label);
}

test('shared limb tables preserve independent live hints, caller outputs and bounded coordinate invalidation',()=>{
 const kernels=pair('src/game/character-outfit.js').map((s,i)=>leaf(s,'limbPath'+(i?',historicalLimbTables':'')));
 const points=[new THREE.Vector3(0,.1,0),new THREE.Vector3(.1,.3,.1),new THREE.Vector3(.12,.6,.08),new THREE.Vector3(.15,.9,.02)];
 const hints=[new THREE.Vector3(1,0,0),new THREE.Vector3(0,0,1)];
 const originals=hints.map(h=>kernels[0].limbPath(points,h));
 const native=THREE.CatmullRomCurve3.prototype.getPoint;let calls=0;
 THREE.CatmullRomCurve3.prototype.getPoint=function(...args){calls++;return native.apply(this,args);};
 let paths;
 try { paths=hints.map(h=>kernels[1].limbPath(points.map(p=>p.clone()),h));assert.equal(calls,601); }
 finally { THREE.CatmullRomCurve3.prototype.getPoint=native; }
 assert.notEqual(paths[0],paths[1]);assert.notEqual(paths[0].at,paths[1].at);
 const snap=x=>Object.fromEntries(Object.entries(x).map(([k,v])=>[k,v.toArray()]));
 for(const h of [0,1])for(const s of [-.1,0,.03,.21,.5,1,2]){assert.deepEqual(snap(paths[h].at(s)),snap(originals[h].at(s)));const out=paths[h].at(s);out.C.set(999,999,999);assert.deepEqual(snap(paths[h].at(s)),snap(originals[h].at(s)));}
 hints[0].set(1,.3,.4);hints[1].set(-.2,.1,1);
 for(let h=0;h<2;h++)assert.deepEqual(snap(paths[h].at(.4)),snap(originals[h].at(.4)));
 for(let i=0;i<9;i++){points[1].y+=.01;const a=kernels[0].limbPath(points,hints[0]),b=kernels[1].limbPath(points,hints[0]);assert.deepEqual(snap(b.at(.3)),snap(a.at(.3)));}
 assert.equal(kernels[1].historicalLimbTables.length,4);
});

test('owned strap blocks retain all near-boundary distances and exact tee displacement; unowned mutable polylines retain full distances',()=>{
 const K={TANK:{center:new THREE.Vector3(0,.848,-.176),tilt:-.1}},kernels=pair('src/game/character-outfit.js').map(s=>leaf(s,'distToPoly,strapPaths,teeFold',{},K));
 const paths=kernels.map(k=>k.strapPaths());assert.deepEqual(paths[1].map(x=>x.poly),paths[0].map(x=>x.poly));
 let comparisons=0;
 for(let j=0;j<paths[0].length;j++)for(let i=0;i<1200;i++){
  const base=paths[0][j].poly[i%paths[0][j].poly.length],edge=[-.030000001,-.03,-.029999999,0,.029999999,.03,.030000001][i%7];
  const p=base.clone();p[['x','y','z'][i%3]]+=edge;
  const a=kernels[0].distToPoly(p,paths[0][j].poly),b=kernels[1].distToPoly(p,paths[1][j].poly);
  assert.equal(b<=.03,a<=.03);if(a<=.03)assert.equal(b,a);comparisons++;
 }
 for(let i=0;i<600;i++){
  const p=new THREE.Vector3(Math.sin(i*.3)*.2,.65+(i%73)*.005,Math.cos(i*.3)*.2);
  assert.equal(kernels[1].teeFold(p,[.4,.55,.7,1][i%4],i%3),kernels[0].teeFold(p,[.4,.55,.7,1][i%4],i%3));
 }
 const poly=[new THREE.Vector3(),new THREE.Vector3(.1,.2,.3),new THREE.Vector3(.2,.5,.1)];
 for(let i=0;i<50;i++){poly[1].x+=.02;const p=new THREE.Vector3(i*.01,-i*.02,1);assert.equal(kernels[1].distToPoly(p,poly),kernels[0].distToPoly(p,poly));}
 console.log(JSON.stringify({scope:'owned strap cutoff and actual teeFold',boundaryComparisons:comparisons,teeComparisons:600}));
});

test('plate tilt slots keep exact scalar/nonfinite values and nonnumeric coercion order',()=>{
 const K={TANK:{center:new THREE.Vector3(0,.8,-.1),tilt:.2}},counts=[{sin:0,cos:0},{sin:0,cos:0}];
 const kernels=pair('src/game/character-outfit.js').map((s,i)=>{const math=Object.create(Math);for(const name of ['sin','cos'])math[name]=x=>{counts[i][name]++;return Math[name](x);};return leaf(s,'plateMask',{},K,math);});
 for(const tilt of [.2,.2,0,-0,.7,NaN,Infinity,-Infinity,undefined,null])for(const p of [new THREE.Vector3(.04,.8,-.1),new THREE.Vector3(.1,.9,-.07)]){K.TANK.tilt=tilt;assert.equal(kernels[1].plateMask(p),kernels[0].plateMask(p));}
 const changing=()=>{let n=0;return{valueOf(){return ++n*.01;}};};
 for(let j=0;j<5;j++){const v=kernels.map(k=>{K.TANK.tilt=changing();return k.plateMask(new THREE.Vector3(.04,.81,-.1));});assert.equal(v[1],v[0]);}
 K.TANK.tilt=.4;const p=new THREE.Vector3(.04,.81,-.1);kernels.forEach(k=>k.plateMask(p));counts.forEach(x=>{x.sin=0;x.cos=0;});
 for(let j=0;j<1000;j++)kernels.forEach(k=>k.plateMask(p));assert.deepEqual(counts,[{sin:1000,cos:1000},{sin:0,cos:0}]);
});

test('eyeball ring reuse observes cornea mutation between eyes and preserves accessor read order',()=>{
 for(const accessor of [false,true]){
  const outputs=pair('src/game/character-face.js').map(s=>{
   const k=leaf(s,'addEyeballs,EYEB',{settings:{quality:'high'}});let reads=0;
   if(accessor)Object.defineProperty(k.EYEB,'cornea',{get(){reads++;return .045+reads*1e-8;},configurable:true});
   const out=[];k.addEyeballs({add(g,o){out.push({geometry:geometry(g),ex:o.ex,sphere:Array.from({length:g.attributes.position.count},(_,i)=>o.v3(null,i))});g.dispose();if(!accessor)k.EYEB.cornea=.07;}},'hero');
   return{out,reads};
  });assert.deepEqual(outputs[1],outputs[0]);
 }
});

// Independently pin the later character weapon presentation extraction rather
// than discarding historical parity when the compositor adds reviewed changes.
const characterWeaponBefore="  _animWeapon(dt, s, w) {\n    let near = true;\n    if (this.inWorld && !this.isLocal && G.camera) near = G.camera.position.distanceToSquared(this.root.position) < 15 * 15;\n    // a far-tier kid holds the merged weapon, decimated like the body (a 4–6k-tri gun on a 60 px kid is all waste)\n    const farT = this.lod.tier === T_FAR && this.lod.to < 0;\n    if (farT) near = false;\n    for (let x = w; x; x = x.left) {\n      if (x.farDec === farT) continue;\n      x.farDec = farT;\n      x.bodyFar.geometry = farT ? farGeometry(x.def.body, 700) : x.def.body; x.inkFar.geometry = farT ? farGeometry(x.def.ink, 300) : x.def.ink;\n    }\n";
const characterWeaponAfter="  // Weapon contact poses also need this frame's representation before anchor\n  // application. Keep the native selection and far geometry preparation here.\n  _weaponPresentationNear(w) {\n    let near = true;\n    if (this.inWorld && !this.isLocal && G.camera) near = G.camera.position.distanceToSquared(this.root.position) < 15 * 15;\n    // a far-tier kid holds the merged weapon, decimated like the body (a 4–6k-tri gun on a 60 px kid is all waste)\n    const farT = this.lod.tier === T_FAR && this.lod.to < 0;\n    if (farT) near = false;\n    for (let x = w; x; x = x.left) {\n      if (x.farDec === farT) continue;\n      x.farDec = farT;\n      x.bodyFar.geometry = farT ? farGeometry(x.def.body, 700) : x.def.body; x.inkFar.geometry = farT ? farGeometry(x.def.ink, 300) : x.def.ink;\n    }\n    return near;\n  }\n\n  _animWeapon(dt, s, w) {\n    const near = this._weaponPresentationNear(w);\n";
// Twin's oblique cut face is a later optional tube-kernel owner. Reverse
// only its three exact changes for historical text parity. Runtime cases
// below still use the full emitted kernel and assert identical default tubes.
function restoreReviewedTwinTerminal(source) {
 const roundedLoop =
  'for (let j = 1; j < tipSteps; j++) { const a = (j / tipSteps) * Math.PI * 0.5; ring(ts[ts.length - 1], Math.cos(a), tipLen * Math.sin(a)); rings++; }';
 const rounded = '  '+roundedLoop+'\n  pole(ts[ts.length - 1], tipLen);';
 const cut = [
  '  if (opts.bluntTip) {',
  '    ring(ts[ts.length - 1], 0.95, r1 * 0.13, (opts.tipCant ?? 0) * 0.60); rings++;',
  '    ring(ts[ts.length - 1], 0.78, r1 * 0.21, opts.tipCant ?? 0); rings++;',
  '    pole(ts[ts.length - 1], r1 * 0.21);',
  '  } else {',
  '    '+roundedLoop,
  '    pole(ts[ts.length - 1], tipLen);',
  '  }'
 ].join('\n');
 const writtenVector = axisShift =>
  '      pos.push(P.x + O.x * x + B.x * y + T.x * '+axisShift+', P.y + O.y * x + B.y * y + T.y * '+axisShift+', P.z + O.z * x + B.z * y + T.z * '+axisShift+');';
 const edits = [
  ['  const ring = (t, scale, shift) => {','  const ring = (t, scale, shift, cant = 0) => {'],
  [writtenVector('shift'),'      const endOffset = cant ? shift + cant * (0.48 * x + 0.66 * y) : shift;\n'+writtenVector('endOffset')],
  [rounded,cut],
 ];
 let historical=source;
 for(const [before,after] of [...edits].reverse()) {
  assert.throws(()=>replaceOnce(historical.replace(after,''),after,before,'missing Twin terminal edit'),/expected exactly one/);
  assert.throws(()=>replaceOnce(historical+'\n'+after,after,before,'duplicate Twin terminal edit'),/expected exactly one/);
  historical=replaceOnce(historical,after,before,'reverse Twin terminal edit');
 }
 const replay=edits.reduce((text,[before,after])=>replaceOnce(text,before,after,'replay Twin terminal edit'),historical);
 assert.equal(replay,source,'Twin terminal restores and replays the complete optional kernel owner');
 return historical;
}
test('historical character source retains independently pinned input and both later owner anchors (text only)',()=>{
 assert.equal(sha(oracleBytes),'8a9fb6e48fb8078e73e6a8a0a7156ac97792378390409dba063113abaceddf77','frozen fixture bytes');
 for(const[rel,entry]of Object.entries(oracle.modules)){
  assert.equal(sha(entry.source),entry.sha256,rel);const emitted=historicalOwnerCandidate(rel,raw(rel));parse(emitted,{ecmaVersion:'latest',sourceType:'module'});
  const beforeRender=reverseReviewedRenderQueueOwner(rel==='src/game/character.js'?restorePortraitOwner(restoreDualieLeftOwner(restoreWeaponDisplayPose(restoreUnseenPoseOwner(emitted,rel)))):restoreUnseenPoseOwner(emitted,rel),rel);
  const next=rel==='src/game/character.js'?reverseReviewedMotionEpoch(beforeRender,'character'):rel==='src/game/character-hair.js'?restoreCurrentHairDetail(restoreReviewedTwinTerminal(beforeRender)):beforeRender;
  if(rel==='src/game/character-outfit.js'){
   assert.equal(next,raw(rel),'current direct outfit source remains authoritative');assert.equal(adaptHistoricalCharacter20261026(rel,next),next);
  }else{
   const historical=adaptHistoricalCharacter20261026(rel,entry.source);
   let expected=historical;
   if(rel==='src/game/character.js'){
    // Exact two-anchor movement owned by the later weapon-presentation pass;
    // do not execute Character or rewrite the frozen 5ca fixture.
    expected=replaceOnce(expected,'  _animWeapon(dt, s, w) {',"  // Weapon contact poses also need this frame's representation before anchor\n  // application. Keep the native selection and far geometry preparation here.\n  _weaponPresentationNear(w) {",'presentation owner start');
    expected=replaceOnce(expected,'    const st = this._wst;','    return near;\n  }\n\n  _animWeapon(dt, s, w) {\n    const near = this._weaponPresentationNear(w);\n    const st = this._wst;','presentation owner end');
    // Reject missing or duplicated owner anchors instead of silently adapting drift.
    for(const anchor of ['  _animWeapon(dt, s, w) {','    const st = this._wst;']){
     assert.throws(()=>replaceOnce(historical.replace(anchor,''),anchor,'','missing owner anchor'),/expected exactly one/);
     assert.throws(()=>replaceOnce(historical+anchor,anchor,'','duplicate owner anchor'),/expected exactly one/);
    }
   }
   expected=adaptCombatGpuCpuPerfect(rel,expected,replaceOnce);
   // The expected side below replays pinned visual edits. Independently use
   // the production visual adapter here, then require both full sources to agree.
   let incoming=adaptCombatGpuCpuPerfect(rel,adaptRemainingVisualQueue20261027(rel,historical),replaceOnce);
   if(rel==='src/game/character.js'){
    assert.throws(()=>replaceOnce(incoming.replace(characterWeaponBefore,''),characterWeaponBefore,characterWeaponAfter,'missing full presentation owner'),/expected exactly one/);
    assert.throws(()=>replaceOnce(incoming+characterWeaponBefore,characterWeaponBefore,characterWeaponAfter,'duplicate full presentation owner'),/expected exactly one/);
    incoming=replaceOnce(incoming,characterWeaponBefore,characterWeaponAfter,'native weapon near/far presentation extraction');
   }
   if(rel==='src/game/character-hair.js'){
    // The later visual owner caches repeated frame times in the winding scan.
    // Independently replay that exact edit on the expected side; the incoming
    // side already uses the visual adapter. Full-source equality detects drift.
    const before="    for (let i = 0; i < Pp.count; i += 7) { S.frame(tt[i], sp, _b, _c, _d); tmp.fromBufferAttribute(Pp, i).sub(sp); nn.fromBufferAttribute(N, i); acc += nn.dot(tmp); }",after="    let previousT;\n    for (let i = 0; i < Pp.count; i += 7) { const t = tt[i]; if (i === 0 || !Number.isFinite(t) || !Object.is(t, previousT)) { S.frame(t, sp, _b, _c, _d); previousT = t; } tmp.fromBufferAttribute(Pp, i).sub(sp); nn.fromBufferAttribute(N, i); acc += nn.dot(tmp); }";
    assert.throws(()=>replaceOnce(expected.replace(before,''),before,after,'missing visual owner'),/expected exactly one/);
    assert.throws(()=>replaceOnce(expected+before,before,after,'duplicate visual owner'),/expected exactly one/);
    expected=replaceOnce(expected,before,after,'visual winding owner');
    assert.equal(replaceOnce(incoming,after,before,'reverse visual winding owner'),adaptCombatGpuCpuPerfect(rel,historical,replaceOnce),'later owner reverses to full prior composition');
   }
   if(rel==='src/game/character-face.js') {
    // The later visual owner computes the carrier/quad census once.
    // Guard both exact anchors and preserve both full-source comparisons.
    const edits=[
     ["    for (const [a, b] of [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]]) need[b * nAz + (a % nAz)] = 1;","    const a = j * nAz + i, b = j * nAz + (i + 1 === nAz ? 0 : i + 1);\n    need[a] |= 3; need[b] |= 1; need[a + nAz] |= 1; need[b + nAz] |= 1;"],
     ["    if (skipQ(i, j)) continue;","    if (!(need[j * nAz + i] & 2)) continue;"],
    ];
    const prior=expected;
    for(const [before,after] of edits){
     assert.throws(()=>replaceOnce(expected.replace(before,''),before,after,'missing visual face owner'),/expected exactly one/);
     assert.throws(()=>replaceOnce(expected+before,before,after,'duplicate visual face owner'),/expected exactly one/);
     expected=replaceOnce(expected,before,after,'visual face owner');
    }
    let reversed=incoming;
    for(const [before,after] of [...edits].reverse())reversed=replaceOnce(reversed,after,before,'reverse visual face owner');
    assert.equal(reversed,prior,'later visual face owner reverses to full prior composition');
   }
   if(rel==='src/game/character.js') {
    // Later visual owner: paired collision cache and far-tier source reuse.
    // Replay the exact production anchors without executing or modifying the model.
    const edits=[
     ["    // optional bones (docs/RIG.md) \u2014 animated when present","    this.hairCollision = new Float64Array(HAIR_MAX * 4);\n    for (let s = 0; s < this.hairMeta.length; s++) {\n      const d = this.hairMeta[s].dir, ix = this.hairIn[s * 3], iy = this.hairIn[s * 3 + 1], iz = this.hairIn[s * 3 + 2];\n      const wx = d.y * iz - d.z * iy, wy = d.z * ix - d.x * iz, wz = d.x * iy - d.y * ix, j = s * 4;\n      this.hairCollision[j] = wx; this.hairCollision[j + 1] = wy; this.hairCollision[j + 2] = wz; this.hairCollision[j + 3] = wx * wx + wy * wy + wz * wz;\n    }\n    // optional bones (docs/RIG.md) \u2014 animated when present"],
     ["      const gp = this._tierParts(T_GAME), byKey = {};\n      for (const p of gp) byKey[p.key] = p.geo;","      const built = this.lodSets[T_GAME], byKey = {};\n      if (built) { for (const key in built.meshes) byKey[key] = built.meshes[key].geometry; }\n      else for (const p of this._tierParts(T_GAME)) byKey[p.key] = p.geo;"],
     ["      const ix = hin[si * 3], iy = hin[si * 3 + 1], iz = hin[si * 3 + 2];\n      const wx = uy * iz - uz * iy, wy = uz * ix - ux * iz, wz = ux * iy - uy * ix;\n      const ww = wx * wx + wy * wy + wz * wz;","      const collision = this.hairCollision, ci = si * 4;\n      const wx = collision[ci], wy = collision[ci + 1], wz = collision[ci + 2], ww = collision[ci + 3];"],
    ];
    const prior=expected;
    for(const [before,after] of edits){
     assert.throws(()=>replaceOnce(expected.replace(before,''),before,after,'missing later character owner'),/expected exactly one/);
     assert.throws(()=>replaceOnce(expected+before,before,after,'duplicate later character owner'),/expected exactly one/);
     expected=replaceOnce(expected,before,after,'later character owner');
    }
    let reversed=incoming;
    for(const [before,after] of [...edits].reverse())reversed=replaceOnce(reversed,after,before,'reverse later character owner');
    assert.equal(reversed,prior,'later character owner reverses to full prior composition');
   }
   assert.equal(expected,incoming,rel+' independent owner reconstructions agree');
   // The independent older owner chains above end before the 2026-10-29
   // terminal refinements. Compare the complete current source only after both
   // exact new owners; no pinned current-raw fallback bypasses this equality.
   const worldNative=adaptWorldNative20261029(rel,expected);
   const terminal=adaptQueueVisualContinuation20261029(rel,worldNative);
   if(rel==='src/game/character-face.js'){
    assert.notEqual(terminal,worldNative,'teeth/tongue continuation owner is exercised');
    assert.throws(()=>adaptQueueVisualContinuation20261029(rel,terminal),/Visual continuation anchor/);
   }
   let currentTerminal=terminal,rimmedTerminal=null,beforeRimTerminal=terminal;
   if(rel==='src/game/character.js'){
    const {before,after,label}=finalCharacterOwner();
    currentTerminal=replayFinalCharacterOwner(terminal);
    beforeRimTerminal=currentTerminal;
    assert.notEqual(currentTerminal,terminal,'final scalar transform owner is separate from the unchanged older chain');
    // Wave 3–5 also gates this rim calculation. Pin that distinct shader edit
    // independently so the complete comparison cannot silently omit it.
    const rimBefore="        vec3 iwV = normalize(vViewPosition);\n        float iwF = pow(1.0 - clamp(dot(normal, iwV), 0.0, 1.0), uIwRim.w);\n        float iwS = clamp(dot(normal, uIwRimL) * 0.5 + 0.5, 0.0, 1.0);\n        outgoingLight += uIwRim.rgb * (${k.toFixed(3)} * iwF * (0.3 + 0.7 * iwS * iwS));";
    const rimAfter="        if (dot(uIwRim.rgb, uIwRim.rgb) > 0.0) {\n          vec3 iwV = normalize(vViewPosition);\n          float iwF = pow(1.0 - clamp(dot(normal, iwV), 0.0, 1.0), uIwRim.w);\n          float iwS = clamp(dot(normal, uIwRimL) * 0.5 + 0.5, 0.0, 1.0);\n          outgoingLight += uIwRim.rgb * (${k.toFixed(3)} * iwF * (0.3 + 0.7 * iwS * iwS));\n        }";
    assert.throws(()=>replaceOnce(currentTerminal.replace(rimBefore,''),rimBefore,rimAfter,'missing rim owner'),/expected exactly one/);
    assert.throws(()=>replaceOnce(currentTerminal+rimBefore,rimBefore,rimAfter,'duplicate rim owner'),/expected exactly one/);
    rimmedTerminal=replaceOnce(currentTerminal,rimBefore,rimAfter,'independent rim owner');
    const withoutRim=replaceOnce(rimmedTerminal,rimAfter,rimBefore,'reverse rim owner');
    assert.equal(withoutRim,currentTerminal,'rim inversion returns its own preceding boundary');
    assert.equal(beforeRender.split(rimAfter).length,2,'the sealed current motion epoch still contains the exact rim owner');
    // reverseReviewedMotionEpoch already removes this rim once together with
    // its weapon-IK owner. Compare that earlier boundary without removing it
    // a second time from next.
    assert.equal(next,withoutRim,'sealed motion inversion agrees with the independently reconstructed pre-rim boundary');
    assert.equal(withoutRim,next,'independent rim inverse equals the complete sealed prior Character epoch');
    assert.equal(replaceOnce(withoutRim,after,before,'reverse '+label),terminal,'current Character reverses to the complete independently reconstructed older chain');
    assert.throws(()=>replaceOnce(rimmedTerminal.replace(rimAfter,''),rimAfter,rimBefore,'missing reverse rim owner'),/expected exactly one/);
    assert.throws(()=>replaceOnce(rimmedTerminal+rimAfter,rimAfter,rimBefore,'duplicate reverse rim owner'),/expected exactly one/);
    {
      const currentTerminal=rimmedTerminal;
    assert.throws(()=>replaceOnce(currentTerminal.replace(rimAfter,''),rimAfter,rimBefore,'missing reverse rim owner'),/expected exactly one/);
    assert.throws(()=>replaceOnce(currentTerminal+rimAfter,rimAfter,rimBefore,'duplicate reverse rim owner'),/expected exactly one/);
    }
    assert.throws(()=>replayFinalCharacterOwner(terminal.replace(before,'')),/expected exactly one/,'missing final owner site is rejected');
    assert.throws(()=>replayFinalCharacterOwner(terminal+before),/expected exactly one/,'duplicate final owner site is rejected');
    assert.throws(()=>replaceOnce(next.replace(after,''),after,before,'missing reverse '+label),/expected exactly one/,'missing current final owner site cannot be reversed');
    assert.throws(()=>replaceOnce(next+after,after,before,'duplicate reverse '+label),/expected exactly one/,'duplicate current final owner site cannot be reversed');
    assert.throws(()=>replayFinalCharacterOwner(terminal,Buffer.from(finalCharacterOwnerBytes.toString().replace('quat._onChangeCallback();','quat._onChangeCallback?.();'))),/sealed final Character owner tuple/,'changed final owner cannot acquire the frozen tuple identity');
   }
   assert.equal(next,beforeRimTerminal,rel+' exact owner composition including visual continuation and reviewed final owner');
   assert.equal(next,currentTerminal,rel+' exact owner composition including visual continuation and reviewed final owner');
   // Wave 3–5 is a separate final owner, after all frozen historical and
   // 2026-10-29 continuations. Preserve the earlier byte-for-byte equality.
   const preWave=adaptLateRoot20261029(rel,terminal);
   assert.equal(preWave,terminal,rel+' late-root owner leaves character files unchanged');
   const currentEpoch=adaptCombatWave345(rel,preWave,replaceOnce);
   if(rel==='src/game/character.js'){
    assert.notEqual(currentEpoch,preWave,'final Wave 3–5 Character owner is exercised');
    assert.equal(adaptCombatWave345(rel,currentEpoch,replaceOnce),currentEpoch,'Wave 3–5 Character owner remains idempotent');
    assert.equal(currentEpoch,rimmedTerminal,'independent rim tuple equals the complete Wave owner');
   }
   const priorWave=rel==='src/game/character.js'?reverseReviewedCharacterWave(currentEpoch):currentEpoch;
   assert.equal(next,priorWave,rel+' exact owner composition including visual continuation and terminal Wave 3–5');
   assert.equal(currentTerminal,priorWave,rel+' independently sealed final tuple matches the prior final owner');
   {
    const currentTerminal=rel==='src/game/character.js'?rimmedTerminal:beforeRimTerminal;
    assert.equal(currentTerminal,currentEpoch,rel+' independently sealed final tuple and rim match the complete Wave owner');
   }
   // Retain the separately reviewed raw source identities from the current
   // owner epoch as additional guards, rather than substituting them for the
   // complete historical + current owner composition equality.
   const currentRawSha={
    'src/game/character-hair.js':'5bcd66cb5c1ba3385e608f173185f89c8c20dc08',
    'src/game/character-face.js':'202d0b52b33d7df8b8df425e17e752416890f729',
    'src/game/character.js':'d9979a6c4b98614a91ad79fc9f55096812c5ae70',
   };
   // Keep the independently pinned old raw identity after reversing only the
   // sealed fdb74165 detail policy, just as the full-source comparison above.
   const source=rel==='src/game/character-hair.js'?restoreCurrentHairDetail(raw(rel)):restoreReviewedOctolingOwner(rel,raw(rel)),blob=createHash('sha1').update('blob '+Buffer.byteLength(source)+'\0').update(source).digest('hex');
   assert.equal(blob,currentRawSha[rel],rel+' reviewed current Git blob');
   const reviewedOwners={
    'src/game/character-hair.js':['getUtoTmapping(i / N)','getPoint(t)'],
    'src/game/character-face.js':['sectionRows[j]','ringKernel'],
    'src/game/character.js':['stanceAlpha','_weaponPresentationNear'],
   };
   for(const anchor of reviewedOwners[rel]||[])assert.ok(next.includes(anchor),rel+' missing current owner '+anchor);
   assert.throws(()=>adaptHistoricalCharacter20261026(rel,next),/anchor/);assert.throws(()=>adaptHistoricalCharacter20261026(rel,''),/anchor/);
  }
 }
 assert.equal(adaptHistoricalCharacter20261026('unrelated','same'),'same');
});
test('later render owner reverses all 18 exact hunks and rejects missing, repeated or changed source (text only)',()=>{
 let count=0;
 for(const rel of reviewedRenderOwnerPaths) {
  const currentRaw=raw(rel);
  // The eighteen-hunk owner was sealed before fdb's independent shape commit.
  // Use main's strict fifteen-hunk raw projection only at this text-only
  // boundary. Actual model/pose cases below still use the complete current raw
  // shape and default production composer; no shape is changed in production.
  const renderOwnerRaw=rel==='src/game/character-geo.js'?restoreReviewedCharacterShape(currentRaw,'raw'):currentRaw;
  if(rel==='src/game/character-geo.js'){
   const restoredCurrent=adoptReviewedCharacterShape(renderOwnerRaw,'raw');
   assert.equal(restoredCurrent,currentRaw,'complete reviewed current shape is preserved');
   assert.equal(candidate(rel,restoredCurrent),candidate(rel,currentRaw),'shape handoff recomposes the complete default production owner');
   // Main #2123 (6e0051e9) also includes the later Crest and Spike hair edits.
   // The full emitted owner was measured by shard 6 on 89f26b61; no hair
   // source, adapter, or historical composition owner changed in this PR.
   // Preserve the exact digest and every preceding/later replay assertion.
   assert.equal(sha(restoreUnseenPoseOwner(historicalOwnerCandidate(rel,currentRaw),rel)),'beba6cfa2fa34adf78d1776eb926f113ce9a31e4b47aeb310fd5ba18f662994b','integrated current owner (complete #2123 hair refinements)');
   for(const changed of [currentRaw+'\n',currentRaw.slice(1)])assert.throws(()=>restoreReviewedCharacterShape(changed,'raw'),/complete raw character shape input epoch/);
  }
  const frozenShape=rel==='src/game/character-geo.js';
  if(frozenShape) {
   for(const changed of [currentRaw,renderOwnerRaw+'\n',renderOwnerRaw.slice(1)])
    assert.throws(()=>adaptBuildSource(rel,changed,{reviewedPreBobKnotGeo:true}),/exact reviewed raw shape/);
   assert.throws(()=>adaptBuildSource('src/game/character-mats.js',renderOwnerRaw,{reviewedPreBobKnotGeo:true}),/exact reviewed raw shape/);
  }
  const emitted=historicalOwnerCandidate(rel,renderOwnerRaw,frozenShape),composed=rel==='src/game/character.js'?restoreWeaponDisplayPose(restoreUnseenPoseOwner(emitted,rel)):restoreUnseenPoseOwner(emitted,rel);
  const portraitEpoch=rel==='src/game/character.js'?restoreDualieLeftOwner(composed):composed;
  const current=rel==='src/game/motion/source-controller.js'?restoreReviewedFirefightBudgetSourceController(composed):
   rel==='src/game/character.js'?restorePortraitOwner(portraitEpoch):composed;
  if(rel==='src/game/character.js') {
   for(const changed of [composed.replace(dualieLeftCurrent,''),composed+dualieLeftCurrent,composed.replace(dualieLeftCurrent,dualieLeftPrior),composed+'\n'])
    assert.throws(()=>restoreDualieLeftOwner(changed),/complete asymmetric dualies owner/);
   const preceding=replaceOnce(current,portraitOwnerPrior,portraitOwnerCurrent,'replay portrait hair API');
   assert.equal(sha(preceding),'396f7a78da9c7febf29d436b3e5f2f62d5f763895e4caf2a1ce252e084915cf5');
   assert.equal(replaceOnce(preceding,portraitOwnerCurrent,portraitOwnerNext,'replay portrait proportion-rest API'),portraitEpoch);
   for(const changed of [portraitEpoch.replace(portraitOwnerNext,portraitOwnerCurrent),portraitEpoch+portraitOwnerNext,portraitEpoch.replace('releaseHairKey483 } :','releaseHairAnatomy483 } :'),portraitEpoch.replace('{ s3ProportionRest }','{ wrong: s3ProportionRest }')])
    assert.throws(()=>restorePortraitOwner(changed),/complete current portrait\/hair owner/);
  }
  if(rel==='src/game/motion/source-controller.js'){
   assert.equal(adoptReviewedFirefightBudgetSourceController(current),composed,'firefight-budget source-controller owner round-trips to the complete current composition');
   for(const changed of [composed+'\n',composed.slice(1)])assert.throws(()=>restoreReviewedFirefightBudgetSourceController(changed),/complete current firefight-budget source-controller owner/);
   for(let target=0;target<reviewedFirefightBudgetHunkCount;target++)for(const mode of ['missing','duplicate']) {
    assert.throws(()=>restoreReviewedFirefightBudgetSourceController(composed,(source,anchor,index)=>index!==target?source:
     mode==='missing'?source.replace(anchor,''):source.replace(anchor,anchor+anchor)),/exact firefight-budget owner count/);
   }
  }
  const prior=reverseReviewedRenderQueueOwner(current,rel);
  assert.notEqual(prior,current,rel+' later owner is exercised');
  assert.equal(replayReviewedRenderQueueOwner(prior,rel),current,rel+' independent complete round trip');
  assert.throws(()=>reverseReviewedRenderQueueOwner(current+'\n',rel),/complete current render owner/);
  assert.throws(()=>replayReviewedRenderQueueOwner(prior+'\n',rel),/complete preceding render owner/);
  const hunks=reviewedRenderHunkCount(rel);count+=hunks;
  for(let target=0;target<hunks;target++)for(const mode of ['missing','duplicate']) {
   assert.throws(()=>reverseReviewedRenderQueueOwner(current,rel,(source,anchor,index)=>index!==target?source:
    mode==='missing'?source.replace(anchor,''):source.replace(anchor,anchor+anchor)),/exact render owner count/);
  }
 }
 assert.equal(count,18,'all four later render owners remain explicit');
});
test('actual Three.js surfaces, tube attributes and suction geometry preserve exact bytes with half as many arc mappings',()=>{
 const kernels=pair('src/game/character-hair.js').map(s=>leaf(s,'TentacleSurface,tentacleTube,suctionCups'));
 const points=[[[0,0,0],[0,.3,0],[0,.7,0],[0,1,0]],[[0,0,0],[.05,.2,.03],[.1,.5,-.02],[-.03,.8,.07]],[[0,0,0],[0,0,0],[0,0,0],[0,0,0]]];
 let cases=0;
 for(const pts of points)for(const N of [1,3,48,240])for(const section of [false,true]){
  const count=[0,0],surfaces=kernels.map((k,i)=>{const native=THREE.CatmullRomCurve3.prototype.getUtoTmapping;THREE.CatmullRomCurve3.prototype.getUtoTmapping=function(...a){count[i]++;return native.apply(this,a);};try{return new k.TentacleSurface(pts,{samples:N,radius:t=>.09*(1-t*.8),flat:t=>.6+t*.2,twist:t=>t*.7,section:section?(c,s,t)=>[c*(1+t*.1),s*.8]:undefined});}finally{THREE.CatmullRomCurve3.prototype.getUtoTmapping=native;}});
  assert.deepEqual(count,[2*(N+1),N+1]);
  for(const key of ['P','T','O','B'])assert.deepEqual(surfaces[1][key],surfaces[0][key]);
  for(const radial of [6,11])for(const capStart of [false,true]){
   const tubes=kernels.map((k,i)=>k.tentacleTube(surfaces[i],{radial,rings:12,capStart,tipSteps:3}));assert.deepEqual(geometry(tubes[1].geo),geometry(tubes[0].geo));for(const key of ['t','cs','sn','thick'])assert.deepEqual(tubes[1][key],tubes[0][key]);tubes.forEach(t=>t.geo.dispose());
  }
  if(pts!==points[2]){const cups=kernels.map((k,i)=>k.suctionCups(surfaces[i],{radial:6,prof:'lo',rows:[{th:.3,phase:0}],from:.2,to:.7,size:()=>.016}));assert.deepEqual(geometry(cups[1].geo),geometry(cups[0].geo));cups.forEach(c=>c.geo.dispose());}cases++;
 }
 console.log(JSON.stringify({scope:'real Three.js construction; no GPU/device speed claim',surfaceVariants:cases}));
});
test('all 12 actual face LOD/quality variants and both eyeballs remain byte exact',()=>{
 const G={settings:{quality:'high'}},kernels=pair('src/game/character-face.js').map(s=>leaf(s,'buildFaceSkin,addEyeballs',G));let verts=0;
 for(const quality of ['low','medium','high','ultra'])for(const lod of ['hero','game','far']){
  G.settings.quality=quality;const faces=kernels.map(k=>k.buildFaceSkin(lod));assert.deepEqual(geometry(faces[1].geo),geometry(faces[0].geo));assert.deepEqual(bytes(faces[1].ao),bytes(faces[0].ao));
  for(const key of ['w','sub','hd','part','uv','lid','mw'])assert.deepEqual(faces[1].acc[key],faces[0].acc[key],key);
  const eyes=kernels.map(k=>{const out=[];k.addEyeballs({add(g,o){out.push({geometry:geometry(g),ex:o.ex,sphere:Array.from({length:g.attributes.position.count},(_,i)=>o.v3(null,i))});g.dispose();}},lod);return out;});assert.deepEqual(eyes[1],eyes[0]);verts+=faces[0].geo.attributes.position.count;faces.forEach(f=>f.geo.dispose());
 }
 console.log(JSON.stringify({scope:'real face/eye geometry and AO',variants:12,faceVertices:verts}));
});
test('real source-loaded actor poses, all mesh attributes and RNG match at 30/60/120 Hz',async()=>{
 const calls=[0,0],apis=await Promise.all([baseline,candidate].map((transform,i)=>sourceLoadedActorFixture({sourceOnly:true,transform,random:()=>{calls[i]++;return .4;}})));
 const snapshot=ch=>{ch.root.updateMatrixWorld(true);ch.skeleton.update();return structuredClone({bones:ch.boneList.map(b=>[...b.position.toArray(),...b.quaternion.toArray(),...b.scale.toArray(),...b.matrixWorld.elements]),spring:Array.from(ch.sp),hair:Array.from(ch.sourceMotion.rootHair.state),phase:ch.phase,stance:Array.from(ch.stance),skeleton:Array.from(ch.skeleton.boneMatrices),muzzle:ch.getMuzzle(new THREE.Vector3()).toArray()});};
 let checks=0;try{for(const hz of [30,60,120]){const actors=await Promise.all(apis.map(a=>a.make())),chars=actors.map(a=>a.character);chars.forEach(ch=>{ch.onEvent=null;ch.setLod('hero');});for(const weapon of ['shooter','roller','slosher','charger'])for(let frame=0;frame<24;frame++){
  const dt=frame===3?0:frame===9?.1:1/hz;chars.forEach((ch,i)=>{if(frame===0)ch.setWeapon(weapon);apis[i].G.time+=dt;ch.root.position.x+=dt*(frame%3);ch.root.position.z+=dt*3;ch.root.rotation.y+=dt*.4;if(frame===5)ch.trigger('jump');if(frame===15)ch.trigger('land');ch.update(dt,{form:'kid',grounded:frame<5||frame>=15,speed:3,localMove:{x:.2,z:1},ink:1,hp:1,firing:frame%4===0,aimPitch:.15,aimDist:10,vy:frame<10?2:-2});});assert.deepEqual(snapshot(chars[1]),snapshot(chars[0]),`${hz}/${weapon}/${frame}`);checks++;
 }for(const tier of ['hero','game','far']){chars.forEach(ch=>ch.setLod(tier));const sets=chars.map(ch=>ch.lodSets.map(set=>set?.list.map(m=>({name:m.name,geometry:geometry(m.geometry)}))));assert.deepEqual(structuredClone(sets[1]),structuredClone(sets[0]));}apis.forEach(a=>a.reset());}assert.equal(calls[1],calls[0]);console.log(JSON.stringify({scope:'source-loaded actual Character; no browser/GPU/retail claim',poseComparisons:checks,randomCalls:calls}));}finally{apis.forEach(a=>a.reset());}
});
