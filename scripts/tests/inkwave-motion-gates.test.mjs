import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {committedCatalogHashes} from '../lib/inkwave-catalog-git-blobs.mjs';
import {validateWalkingResult,validateWalkingReceipts,pixelDifference} from '../check-inkwave-motion.mjs';
import {validateDetailResult,validateDetailReceipts,pixelDifference as detailPixels} from '../check-inkwave-motion-detail.mjs';
import {walkingFixture,detailFixture} from './inkwave-motion-gate-fixtures.mjs';
import {catalogInputPath,validateCatalogInputReceipts,encodeCatalogEvidence} from '../check-inkwave-motion-catalog.mjs';
test('catalog evidence drops only formatting from machine-read full traces',()=>{
 const sample={status:'passed',data:[{label:'  左\nright  ',position:[-0,NaN,Infinity,1e-24], active:false}],images:[{file:'case.png',sha256:'a'.repeat(64),bytes:128}]};
 const pretty=JSON.stringify(sample,null,2)+'\n';
 const compact=JSON.stringify(sample)+'\n';
 assert(Buffer.byteLength(compact)<Buffer.byteLength(pretty));
 for(const name of ['motion-catalog-result.json','motion-catalog-diagnostic.json','carry-walk-fire-return-native.json']){
  const actual=encodeCatalogEvidence(name,sample);
  assert.equal(actual,compact,name);
  assert.deepEqual(JSON.parse(actual),JSON.parse(pretty),name);
 }
 for(const name of ['motion-catalog-source-inputs.json','motion-catalog-progress.json','native-browser.json','wiper-native-result.json','unknown-native.json.bak']){
  assert.equal(encodeCatalogEvidence(name,sample),pretty,name);
 }
 for(const status of ['running','failed']){
  const small={status,message:'native launch failed',errors:['  keep whitespace in this log line  ']};
  assert.equal(encodeCatalogEvidence('motion-catalog-result.json',small),JSON.stringify(small,null,2)+'\n');
 }
});

// The native stage build records actual source SHA256 inputs. The catalog
// verifier must recognize their namespace without relaxing path containment.
test('catalog source receipts recognize native stage inputs but reject traversal',()=>{
 assert.equal(catalogInputPath('native-stages/adapter.mjs'),'patches/native-stages/adapter.mjs');
 assert.equal(catalogInputPath('native-stages/runtime/engine.mjs'),'patches/native-stages/runtime/engine.mjs');
 for(const key of ['native-stages/../adapter.mjs','native-stages//adapter.mjs','unknown/adapter.mjs'])
   assert.throws(()=>catalogInputPath(key),/input namespace\/path/);
 const files={'native-stages/adapter.mjs':crypto.createHash('sha256').update('native-module').digest('hex')};
 const manifest={files,inputHash:crypto.createHash('sha256').update(JSON.stringify(files)).digest('hex')};
 const good={key:'native-stages/adapter.mjs',file:'patches/native-stages/adapter.mjs',sha256:files['native-stages/adapter.mjs'],committedSHA256:files['native-stages/adapter.mjs'],bytes:13};
 assert.doesNotThrow(()=>validateCatalogInputReceipts(manifest,[good]));
 assert.throws(()=>validateCatalogInputReceipts(manifest,[{...good,committedSHA256:'0'.repeat(64)}]),/committed source input identity/);
});
// These fabricated records test the gates. Actual WebGL remains a separate gate.
test('walking accepts complete finite contacts and rejects missing or non-finite evidence',()=>{
 assert.equal(validateWalkingResult(walkingFixture()).length,10);
 const mutations=[
  r=>r.data[0].samples.forEach(s=>s.feet.forEach(f=>f.planted=false)),
  r=>r.data[0].samples[60].feet[0].ankleError=NaN,
  r=>r.data[0].samples[60].feet[0].nativeReachError=Infinity,
  r=>r.data[0].samples[60].feet[0].actual[0]=NaN,
  r=>r.data[0].samples.forEach(s=>s.moving=false),
  r=>r.data[0].samples.pop(),
  r=>r.data[0].renderMetrics[0].changedPixels=0,
  r=>r.data[0].renderMetrics[0].changedPixels=NaN,
  r=>r.data[0].renderMetrics.pop(),
  r=>r.data[0].renderMetrics[1].frame=r.data[0].renderMetrics[0].frame,
 ];
 for(const change of mutations){const record=walkingFixture();change(record);assert.throws(()=>validateWalkingResult(record));}
});
test('detail accepts valid semantic records and rejects original false-pass counterexamples',()=>{
 assert.equal(validateDetailResult(detailFixture()).length,14);
 const row=(r,n)=>r.data.find(c=>c.name===n);
 const mutations=[
  r=>r.pixelControls.dither=true,
  r=>delete r.pixelControls.target,
  r=>row(r,'flow-kid').renderMetrics[0].flowIsolation.nativeDepthOcclusion=false,
  r=>row(r,'flow-kid').renderMetrics[0].flowIsolation.maskedMaterials=0,
  r=>Object.assign(row(r,'flow-reset').samples[110].flow,{active:true,visible:true,opacity:1,aliveParticles:4,phase:'active'}),
  r=>row(r,'flow-reset').renderMetrics.find(m=>m.frame===110).flow.changedPixels=1,
  r=>row(r,'flow-kid').samples[45].flow.opacity=NaN,
  r=>row(r,'flow-kid').renderMetrics.find(m=>m.frame===45).flow.changedPixels=0,
  r=>delete row(r,'flow-kid').renderMetrics.find(m=>m.frame===45).flow.changedPixels,
  r=>row(r,'flow-kid').samples[170].flow.resources=99,
  r=>row(r,'shooter-recoil').samples.forEach(s=>s.rcP=0),
  r=>row(r,'shooter-recoil').events.pop(),
  r=>row(r,'bomb-standing').events.pop(),
  r=>row(r,'bomb-standing').events.push({name:'throwBomb',frame:32,charge:null}),
  r=>row(r,'bomb-standing').releaseFrames[0].meshType='Mesh',
  r=>row(r,'bomb-standing').releaseTiming.measuredDelayFrames++,
  r=>row(r,'bomb-standing').samples[31].heldVisible=true,
  r=>row(r,'bomb-standing').samples[29].mainWeaponVisible=true,
  r=>row(r,'bomb-standing').samples[239].mainWeaponVisible=false,
  r=>row(r,'bomb-standing').renderMetrics.find(m=>m.frame===29).weapon={indexedVertices:300,nearestLeft:.04,nearestRight:.04},
  r=>row(r,'shooter-recoil').renderMetrics[0].weapon=null,
  r=>row(r,'bomb-standing').renderMetrics.find(m=>m.frame===31).releasedBomb=null,
  r=>row(r,'shooter-recoil').events[1].frame++,
  r=>row(r,'shooter-recoil').samples[239].rcP=.01,
  r=>row(r,'shooter-recoil').samples[99].rcP=.04,
  r=>row(r,'charger-return').samples[110].aim=.7,
  r=>row(r,'charger-return').events[0].frame=79,
  r=>row(r,'charger-return').events[0].frame=80, // old same-tick release
  r=>row(r,'charger-return').events[0].frame=82, // extra deferred tick
  r=>delete row(r,'charger-return').events[0].charge,
  r=>row(r,'bomb-standing').renderMetrics.find(m=>m.frame===31).releasedBomb.nearestLeft=.3,
  r=>delete row(r,'bomb-standing').releaseFrames[0].meshOriginError,
  r=>delete row(r,'flow-kid').renderMetrics[0].renderClocksStable,
  r=>row(r,'flow-kid').renderMetrics[0].renderClocksStable=false,
  r=>row(r,'bucket-repeat').renderMetrics[0].weapon.indexedVertices=0,
  r=>row(r,'bucket-repeat').renderMetrics[0].weapon.nearestRight=.3,
  r=>row(r,'flow-kid').renderMetrics[0].weapon.nearestLeft=.3,
  r=>delete row(r,'flow-kid').samples[21].gripWeights,
  r=>row(r,'flow-kid').samples[21].gripWeights.left=NaN,
  r=>row(r,'bucket-repeat').samples[50].ik[0]=NaN,
  r=>row(r,'blaster-repeat').samples[60].weapon.pump=1,
  r=>row(r,'splatling-coast').samples[419].weapon.barrelSpeed=1,
  r=>row(r,'flow-kid').disposed.resources=1,
  r=>row(r,'shooter-recoil').scenario.type='flow',
  r=>row(r,'flow-squid').renderMetrics.pop(),
 ];
 for(const change of mutations){const record=detailFixture();change(record);assert.throws(()=>validateDetailResult(record));}
 const free=detailFixture(),idle=row(free,'flow-kid');
 for(const metric of idle.renderMetrics){idle.samples[metric.frame].gripWeights.left=0;metric.weapon.nearestLeft=.44;}
 assert.equal(validateDetailResult(free).length,14,'a legitimately detached native support hand is not a missed weapon grip');
});
test('detail synthetic presentation admits only the qualified hidden frames',()=>{
 const record=detailFixture(),row=record.data.find(r=>r.name==='flow-squid');
 assert.equal(record.fixture.fabricated,true);
 assert.deepEqual(row.renderMetrics.filter(m=>m.rig.changedPixels===0).map(m=>m.frame),[95,110,111]);
 assert.equal(row.renderMetrics.find(m=>m.frame===75).presentation.kidVisible,true);
 assert.equal(row.renderMetrics.find(m=>m.frame===75).rig.changedPixels,100);
 assert.equal(validateDetailResult(record).length,14);
 const metric=(r,name,frame)=>r.data.find(c=>c.name===name).renderMetrics.find(m=>m.frame===frame);
 const negatives=[
  ['missing identity',r=>delete metric(r,'flow-kid',21).presentation,/Submerged presentation: identity/],
  ['wrong authority',r=>metric(r,'flow-kid',21).presentation.authority='fabricated-trusted',/Submerged presentation: identity/],
  ['human pixels',r=>metric(r,'flow-kid',21).rig.changedPixels=0,/rig produced no visible pixels/],
  ['transitioning human pixels',r=>metric(r,'flow-squid',75).rig.changedPixels=0,/rig produced no visible pixels/],
  ['owner binding',r=>metric(r,'flow-squid',95).presentation.source.bound=false,/unproven owner/],
  ['owner disposal',r=>metric(r,'flow-squid',95).presentation.source.disposed=true,/unproven owner/],
  ['actor binding',r=>metric(r,'flow-squid',95).presentation.actor.bound=false,/actor\/form mismatch/],
  ['actor form',r=>metric(r,'flow-squid',95).presentation.actor.form='kid',/actor\/form mismatch/],
  ['missing body',r=>metric(r,'flow-squid',95).presentation.parts.body.present=false,/missing\/bad body/],
  ['visible submerged body',r=>metric(r,'flow-squid',95).presentation.parts.body.visible=true,/wrong body visibility/],
  ['visible ghost',r=>metric(r,'flow-squid',95).presentation.parts.ghost.visible=true,/wrong submerged parts/],
  ['hidden root',r=>metric(r,'flow-squid',95).presentation.rootVisible=false,/rig produced no visible pixels/],
  ['hidden ancestor',r=>metric(r,'flow-squid',95).presentation.rootAncestorsVisible=false,/rig produced no visible pixels/],
  ['remaining human',r=>metric(r,'flow-squid',95).presentation.kidVisible=true,/rig produced no visible pixels/],
  ['remaining source body',r=>Object.assign(metric(r,'flow-squid',95).presentation.source,{active:true,formWeight:1}),/rig produced no visible pixels/],
 ];
 for(const [label,mutate,reason] of negatives){const invalid=detailFixture();mutate(invalid);assert.throws(()=>validateDetailResult(invalid),reason,label);}
});
test('same-frame pixel comparison requires real RGB differences and a finite denominator',()=>{
 const a=new Uint8Array([10,20,30,255,10,20,30,255]),b=new Uint8Array([10,20,30,255,14,20,30,255]);
 assert.deepEqual(pixelDifference(a,b),{pixels:2,changedPixels:1,totalRgbDifference:4,maxChannelDifference:4});
 assert.deepEqual(pixelDifference(a,b),detailPixels(a,b));assert.equal(pixelDifference(a,a).changedPixels,0);
 assert.throws(()=>pixelDifference([],[]));assert.throws(()=>pixelDifference(a,b.slice(0,4)));assert.throws(()=>pixelDifference([NaN,0,0,255],[0,0,0,255]));
});
test('actual module receipt denominator is mandatory before passing publication',()=>{
 assert.throws(()=>validateWalkingReceipts([]));assert.throws(()=>validateDetailReceipts([]));
 validateWalkingReceipts(['/_versions/x/patches/splatoon3/runtime/walk.mjs','/_versions/x/src/game/character.js']);
 validateDetailReceipts(['bomb-motion','flow-motion','weapon-detail-motion'].map(n=>'/_versions/x/patches/splatoon3/runtime/'+n+'.mjs'));
});
test('CLI failure paths replace stale passed status with bounded failed diagnostics',()=>{
 const requested=process.env.INKWAVE_GATE_TEST_EVIDENCE||path.join(fileURLToPath(new URL('../../',import.meta.url)),'.ci-scratch/gate-unit');
 assert.ok(requested,'Set INKWAVE_GATE_TEST_EVIDENCE to persistent workspace storage');
 const physical=p=>fs.existsSync(p)?fs.realpathSync(p):path.join(physical(path.dirname(p)),path.basename(p));
 const base=physical(path.resolve(requested));assert.ok(!['/tmp','/var/tmp','/dev/shm'].some(p=>base===p||base.startsWith(p+'/')));fs.mkdirSync(base,{recursive:true});assert.equal(fs.realpathSync(base),base);
 const mock=fileURLToPath(new URL('./inkwave-motion-gate-mock.mjs',import.meta.url)),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
 for(const kind of ['motion','motion-detail'])for(const fault of ['missing-receipts','cleanup','bad-manifest','missing-site']){
  const run=path.join(base,kind+'-'+fault),site=path.join(run,'site'),evidence=path.join(run,'evidence'),profile=path.join(run,'profile');fs.mkdirSync(site,{recursive:true});fs.mkdirSync(evidence,{recursive:true});
  const files=kind==='motion'?['patches/splatoon3/runtime/walk.mjs','src/game/character.js']:['bomb-motion','flow-motion','weapon-detail-motion'].map(n=>'patches/splatoon3/runtime/'+n+'.mjs');
  const artifacts={};for(const f of files){const key='_versions/fixture/'+f,file=path.join(site,key);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'fabricated gate input\n');artifacts[key]=hash(fs.readFileSync(file));}
  fs.writeFileSync(path.join(site,'inkwave-build.json'),JSON.stringify({build:{revision:'fixture'},contentHash:fault==='bad-manifest'?'wrong':hash(JSON.stringify(artifacts)),artifacts}));
  fs.writeFileSync(path.join(evidence,kind+'-result.json'),JSON.stringify({status:'passed',stale:true}));
  const command=fileURLToPath(new URL('../check-inkwave-'+kind+'.mjs',import.meta.url));
  const child=spawnSync(process.execPath,[command,'--site',fault==='missing-site'?path.join(site,'missing'):site,'--evidence-dir',evidence,'--profile-dir',profile],{encoding:'utf8',timeout:10000,env:{...process.env,PLAYWRIGHT_MODULE:mock,INKWAVE_GATE_FAULT:fault}});
  assert.equal(child.status,1,kind+'/'+fault+': '+(child.stderr||child.error));
  const file=path.join(evidence,kind+'-result.json'),receipt=JSON.parse(fs.readFileSync(file));assert.equal(receipt.status,'failed');assert.equal(receipt.stale,undefined);assert.ok(receipt.message.length<=2500);assert.ok(receipt.errors.length<=20);assert.ok(fs.statSync(file).size<40000);
  // An unrelated invalid fixture must not masquerade as the requested fault.
  const expected={'missing-receipts':/Actual (walking|detail) module not loaded/,'cleanup':/Injected browser cleanup failure/,'bad-manifest':/Build identity mismatch/,'missing-site':/ENOENT/};
  assert.match(receipt.message,expected[fault],kind+'/'+fault);
 }
});

// Real Git catches protocol differences that a fabricated digest mock can miss.
test('catalog blob batches preserve immutable byte digests and fail closed', t=>{
 const base=path.join(fileURLToPath(new URL('../../',import.meta.url)),'.ci-scratch');
 fs.mkdirSync(base,{recursive:true});
 const root=fs.mkdtempSync(path.join(base,'catalog-git-blobs-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const git=(...args)=>{
  const proc=spawnSync('git',['-C',root,'-c','core.hooksPath=/dev/null',...args]);
  assert.equal(proc.status,0,proc.stderr?.toString());return proc.stdout;
 };
 git('init','--quiet');
 const cases=[
  {file:'empty.bin',data:Buffer.alloc(0)},
  {file:'binary payload-é.txt',data:Buffer.from([0,10,13,255,65,10])},
  {file:'newline\n\nname.txt',data:Buffer.from('exact old argv path\n')},
  {file:'carriage\rname.txt',data:Buffer.from('continued old argv path\r\n')},
  {file:' leading ASCII\tspace.txt',data:Buffer.from('spaces stay part of the Git path')},
  {file:'under/file.json',data:Buffer.from('{"inside":true}\n')},
 ];
 for(const {file,data} of cases){
  const target=path.join(root,file);
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,data);
 }
 git('add','--all');
 git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--quiet','--no-gpg-sign','-m','catalog receipt fixture');
 const head=git('rev-parse','HEAD').toString().trim();
 const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
 const byName=new Map(cases.map(({file,data})=>[file,{file,bytes:data.length}]));
 // More than one batch in both directions around the newline fallback.
 const many=[...Array(70).fill('empty.bin'),'newline\n\nname.txt','binary payload-é.txt',' leading ASCII\tspace.txt','carriage\rname.txt',...Array(70).fill('under/file.json'),'binary payload-é.txt'];
 const rows=many.map(name=>byName.get(name)), oldHashes=many.map(name=>hash(git('cat-file','blob',head+':'+name)));
 assert.deepEqual(committedCatalogHashes(root,head,rows),oldHashes);
 assert.deepEqual(committedCatalogHashes(root,head,[]),[]);
 fs.writeFileSync(path.join(root,cases[1].file),Buffer.alloc(cases[1].data.length,42));
 assert.equal(committedCatalogHashes(root,head,[byName.get(cases[1].file)])[0],hash(cases[1].data),'working-tree change must not enter immutable hash');
 for(const invalid of [
  {file:'file-not-present',bytes:0},{file:'under',bytes:0},{file:'',bytes:0},
  {file:cases[1].file,bytes:cases[1].data.length-1},
  {file:cases[1].file,bytes:64*1024*1024+1},
  {file:cases[2].file,bytes:cases[2].data.length+1},
 ]) assert.throws(()=>committedCatalogHashes(root,head,[...rows,invalid]),/catalog blob/);
 assert.throws(()=>committedCatalogHashes(root,'HEAD',rows),/Invalid catalog source HEAD/);
});
