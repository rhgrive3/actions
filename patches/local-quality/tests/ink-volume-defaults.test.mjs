import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { DEFAULT_INK_VOLUME_URLS, decodeVolumeBinary, unpackVolumes, loadVolumePack } from '../ink-volume/pack.mjs';
import { decodeVTF } from '../ink-volume/vtf.mjs';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';
import { qualityIdentity } from '../adapter.mjs';

test('Hissen contour manifest and binary are exact production build inputs',()=>{
  const identity=qualityIdentity();
  for(const name of ['manifest.json','volumes.bin.gz']){
    const file='ink-volume/assets/hissen-fallback/'+name;
    assert.equal(identity[file],crypto.createHash('sha256').update(fs.readFileSync(new URL('../'+file,import.meta.url))).digest('hex'),file);
  }
});

test('both shipped default packs retain every source VTF byte and all 34 decoded RGBA frames',async()=>{
  let frames=0;
  for(const [slot,url] of Object.entries(DEFAULT_INK_VOLUME_URLS)){
    const manifest=JSON.parse(fs.readFileSync(new URL(url))),compressed=fs.readFileSync(new URL(manifest.binary,url));
    const buffer=await decodeVolumeBinary(manifest,compressed.buffer.slice(compressed.byteOffset,compressed.byteOffset+compressed.byteLength));
    assert.equal(crypto.createHash('sha256').update(new Uint8Array(buffer)).digest('hex'),manifest.binarySHA256);
    const pack=unpackVolumes(manifest,buffer);assert.equal(manifest.cacheSlot,slot);assert.equal(manifest.compression,'gzip');assert(compressed.length<20*1024*1024);
    for(let p=0;p<pack.patterns.length;p++){
      const source=fs.readFileSync(new URL('../../../reports/ink-volume/source/'+manifest.patterns[p].name,import.meta.url));
      assert.equal(crypto.createHash('sha256').update(source).digest('hex'),manifest.patterns[p].sourceSHA256);
      const decoded=decodeVTF(source);assert.equal(pack.patterns[p].frames.length,decoded.frames.length);
      for(let f=0;f<decoded.frames.length;f++){assert.deepEqual(pack.patterns[p].frames[f].rgba,decoded.frames[f]);assert.equal(pack.patterns[p].frames[f].levels.length,2);frames++;}
    }
  }
  assert.equal(frames,34);
});
test('ordinary FX construction excludes Hissen contour transport from startup, then releases readiness',async()=>{
  const f=await fixture({productionComposition:true,fullRuntime:true,extraExports:"export { FX } from './inkwave-public/src/fx/fx.js';"}),calls=[];
  f.FX.prototype.loadInkVolume=async(name,url)=>{calls.push([name,url]);return {};};
  const fx=new f.FX(new f.THREE.Scene(),{quality:.25});assert.equal(await fx.inkVolumeReady,true);
  assert.deepEqual(calls.map(x=>x[0]),['roller','shooter']);for(const [name,url] of calls)assert(url.endsWith('/ink-volume/assets/'+name+'/manifest.json'));
  fx.dispose();assert.equal(fx.inkVolumeReady,null);
});
test('gzip reader rejects corrupt streams, unsupported codecs and an expanded-size overflow',async()=>{
  const data=gzipSync(new Uint8Array(100));
  await assert.rejects(decodeVolumeBinary({compression:'gzip',byteLength:99},data),/exceeds/);
  await assert.rejects(decodeVolumeBinary({compression:'gzip',byteLength:101},data),/length/);
  await assert.rejects(decodeVolumeBinary({compression:'gzip',byteLength:100},new Uint8Array([1,2,3])));
  await assert.rejects(decodeVolumeBinary({compression:'unknown',byteLength:100},data),/Unsupported/);
});
test('default binary cache reuses verified bytes offline, repairs corruption and evicts the prior slot version',async t=>{
  const originalFetch=globalThis.fetch,originalCaches=globalThis.caches;
  t.after(()=>{globalThis.fetch=originalFetch;if(originalCaches===undefined)delete globalThis.caches;else globalThis.caches=originalCaches;});
  const entries=new Map(),cache={match:async key=>entries.get(key)?.clone(),put:async(key,response)=>entries.set(key,response.clone()),keys:async()=>[...entries.keys()].map(url=>new Request(url)),delete:async key=>entries.delete(typeof key==='string'?key:key.url)};
  globalThis.caches={open:async name=>{assert.equal(name,'inkwave-ink-volume-v1');return cache;}};
  const binary=new Uint8Array(4),compressed=gzipSync(binary),url='https://game.invalid/sub/_versions/abc/pack.json';
  const manifest={schema:'inkwave-volume-v1',byteLength:4,patterns:[],binary:'pack.gz',compression:'gzip',cacheSlot:'roller',binarySHA256:crypto.createHash('sha256').update(binary).digest('hex')};
  let requests=0,offline=false;
  globalThis.fetch=async target=>{
    const response=new Response(String(target).endsWith('.json')?JSON.stringify(manifest):compressed);
    Object.defineProperty(response,'url',{value:String(target)});
    if(!String(target).endsWith('.json')){requests++;if(offline)throw Error('Offline');}
    return response;
  };
  const stale='https://game.invalid/__inkwave_volume_cache__/roller/'+('1'.repeat(64));entries.set(stale,new Response(compressed));
  await loadVolumePack(url);assert.equal(requests,1);assert.equal(entries.size,1);assert(!entries.has(stale));
  offline=true;await loadVolumePack(url);assert.equal(requests,1,'offline binary uses the content hash, not a revision URL');
  const [key]=entries.keys();entries.set(key,new Response(new Uint8Array([1,2,3])));offline=false;
  await loadVolumePack(url);assert.equal(requests,2,'invalid gzip is removed and fetched again');assert.equal(entries.size,1);
  manifest.binarySHA256='2'.repeat(64);await assert.rejects(loadVolumePack(url),/checksum/);assert.equal(entries.size,1,'unverified bytes never enter the cache');
  delete manifest.compression;manifest.byteLength=21*1024*1024;
  globalThis.fetch=async target=>{const response=new Response(String(target).endsWith('.json')?JSON.stringify(manifest):new Uint8Array(manifest.byteLength));Object.defineProperty(response,'url',{value:String(target)});return response;};
  await assert.rejects(loadVolumePack(url),/cache budget/);assert.equal(entries.size,1,'the slot ceiling also bounds an uncompressed extension');
});

test('uploaded shapes leave the CPU and a lost context brings the same packs back',async t=>{
  const f=await fixture({productionComposition:true,fullRuntime:true,extraExports:"export { FX } from './inkwave-public/src/fx/fx.js';export const inkBufferTypes={Uint8Array,Uint16Array,Float32Array};export const setInkFetch=(fetcher,cryptoApi)=>{globalThis.fetch=fetcher;globalThis.crypto??=cryptoApi;};"});
  // One small pack in the transport's own format: a one-frame triangle.
  const size=3*12+3*12+3*8+3*2+2+4,binary=new f.inkBufferTypes.Uint8Array(size),view=new DataView(binary.buffer);
  const at={positions:0,normals:36,uvs:72,indices:96,rgba:104};
  [0,0,0, 1,0,0, 0,1,0].forEach((v,i)=>view.setFloat32(at.positions+i*4,v,true));[0,0,1, 0,0,1, 0,0,1].forEach((v,i)=>view.setFloat32(at.normals+i*4,v,true));
  [0,0, 1,0, 0,1].forEach((v,i)=>view.setFloat32(at.uvs+i*4,v,true));[0,1,2].forEach((v,i)=>view.setUint16(at.indices+i*2,v,true));binary.fill(255,at.rgba);
  const level={indexBytes:2,positions:{offset:at.positions,length:9},normals:{offset:at.normals,length:9},uvs:{offset:at.uvs,length:6},indices:{offset:at.indices,length:3}};
  const manifest={schema:'inkwave-volume-v1',byteLength:size,binary:'pack.bin',binarySHA256:crypto.createHash('sha256').update(binary).digest('hex'),patterns:[{width:1,height:1,fps:30,frames:[{rgba:{offset:at.rgba,length:4},levels:[level,level]}]}]};
  const fetched=[];let loads=0;
  f.setInkFetch(async target=>{const json=String(target).endsWith('.json');if(json)loads++;return {ok:true,status:200,url:String(target),json:async()=>manifest,arrayBuffer:async()=>{const buffer=binary.buffer.slice(0);fetched.push(buffer);return buffer;},clone(){return this;}};},globalThis.crypto);
  f.G.mobile = { ios:true, touch:true };
  if (f.G.game) f.G.game.mobile = f.G.mobile;
  const fx=new f.FX(new f.THREE.Scene(),{quality:1});t.after(()=>fx.dispose());
  assert.equal(await fx.inkVolumeReady,true,fx.inkVolumeError);assert.equal(loads,2);
  const batch=()=>fx.inkVolumes.assets.get('roller').patterns[0].frames[0][0],parts=b=>[...Object.values(b.mesh.geometry.attributes),b.mesh.geometry.index];
  const idleRoller = () => fx.inkVolumes.assets.get('roller').batches.every(b => !b.mesh.visible && !b.fringe.visible);
  assert.ok(idleRoller(), 'iOS hides every idle roller batch immediately at registration');
  assert.ok(fx.inkVolumes.assets.get('shooter').batches.every(b => b.mesh.visible && b.fringe.visible));
  fx.inkVolumes.begin(); fx.inkVolumes.end();
  assert.ok(idleRoller(), 'first warm frame leaves the roller out of the render list');
  const first=batch(),bytes=parts(first).map(a=>a.array.byteLength),copy=parts(first).map(a=>[...a.array]),sphere=first.mesh.geometry.boundingSphere;
  assert.equal(first.fringe.geometry.boundingSphere,sphere,'the second pass never needs the vertices either');
  assert.equal(fx.inkVolumes.uploadedShapeBytes, 0);
  for(const a of parts(first)){
    const buffer=a.array.buffer;
    a.onUploadCallback();
    if(buffer.transfer)assert.equal(buffer.byteLength,0,'release the private CPU copy on upload');
  }
  assert.equal(fx.inkVolumes.uploadedShapeBytes, bytes.reduce((a,b)=>a+b,0));
  assert.deepEqual(parts(first).map(a=>a.array),[null,null,null,null]);assert.deepEqual(parts(first).map(a=>a.releasedBytes),bytes);
  assert(first.mesh.instanceMatrix.array&&first.mesh.instanceColor.array,'moving data stays');
  const camera=new f.THREE.PerspectiveCamera(60,1,.1,100),shot={pos:new f.THREE.Vector3(0,0,-5),vel:new f.THREE.Vector3(0,0,-1),age:0,generation:1,owner:{color:new f.THREE.Color('red')}};
  const drawn=()=>{fx.inkVolumes.begin(camera);const ok=fx.inkVolumes.submit('roller',shot,1);fx.inkVolumes.end();return ok&&batch().mesh.count;};
  assert.equal(drawn(),1,'drawing needs no CPU copy');
  const again=fx.reloadInkVolumes();
  assert.equal(fx.inkVolumes.assets.size,0);assert.equal(fx.inkVolumes.submit('roller',shot,1),false,'the older effect draws meanwhile');
  assert.equal(fx.reloadInkVolumes(),again,'a second loss waits for the packs already on their way');
  assert.equal(await again,true,fx.inkVolumeError);assert.equal(loads,4);
  assert.deepEqual([...fx.inkVolumes.assets.keys()].sort(),['roller','shooter']);
  assert.ok(idleRoller(), 'restoration also defers the roller');
  assert.notEqual(batch(),first);assert.deepEqual(parts(batch()).map(a=>[...a.array]),copy,'the same shape, vertex for vertex');assert.equal(drawn(),1);
  assert.ok(batch().mesh.visible && batch().fringe.visible);
  assert.ok(fx.inkVolumes.assets.get('roller').batches.filter(b=>b!==batch()).every(b=>!b.mesh.visible && !b.fringe.visible));
  fx.inkVolumes.begin(camera); fx.inkVolumes.end();
  assert.ok(idleRoller(), 'returns to idle after the drop');
  // A pack handed over already decoded has nowhere to be loaded from again.
  const small=()=>({positions:new f.inkBufferTypes.Float32Array(copy[0]),normals:new f.inkBufferTypes.Float32Array([0,0,1,0,0,1,0,0,1]),uvs:new f.inkBufferTypes.Float32Array([0,0,1,0,0,1]),indices:new f.inkBufferTypes.Uint16Array([0,1,2])});
  fx.registerInkVolume('projectile:own:brush',{schema:'inkwave-volume-v1',patterns:[{width:1,height:1,fps:30,frames:[{rgba:new f.inkBufferTypes.Uint8Array(4).fill(255),levels:[small(),small()]}]}]});
  const own=fx.inkVolumes.assets.get('projectile:own:brush');
  for(const b of own.batches)for(const a of parts(b)){a.onUploadCallback();assert(a.array,'its arrays stay for the next upload');}
  await fx.reloadInkVolumes();assert.equal(fx.inkVolumes.assets.get('projectile:own:brush'),own);assert.equal(fx.inkVolumes.assets.size,3);
  assert.equal(fetched.length,6);
  for(const buffer of fetched)if(buffer.transfer)assert.equal(buffer.byteLength,0,'initial and restored decodes are discarded');
  assert.equal(binary.byteLength,size);
});

test('failed flying-ink packs retry at an opening or restore without stale draws', async t => {
  let now = 2000;
  const f = await fixture({ productionComposition: true, fullRuntime: true, vmPerformance: { now: () => now },
    extraExports: "export { FX } from './inkwave-public/src/fx/fx.js'; export const inkBytes=Uint8Array; export const setInkFetch=fetcher=>{globalThis.fetch=fetcher;};" });
  const binary = new f.inkBytes(108), view = new DataView(binary.buffer);
  [0,0,0, 1,0,0, 0,1,0, 0,0,1, 0,0,1, 0,0,1, 0,0, 1,0, 0,1].forEach((v, i) => view.setFloat32(i * 4, v, true));
  [0,1,2].forEach((v, i) => view.setUint16(96 + i * 2, v, true)); binary.fill(255, 104);
  const level = { indexBytes: 2, positions: { offset: 0, length: 9 }, normals: { offset: 36, length: 9 },
    uvs: { offset: 72, length: 6 }, indices: { offset: 96, length: 3 } };
  const manifest = { schema: 'inkwave-volume-v1', byteLength: binary.length, binary: 'pack.bin',
    binarySHA256: crypto.createHash('sha256').update(binary).digest('hex'),
    patterns: [{ width: 1, height: 1, fps: 30, frames: [{ rgba: { offset: 104, length: 4 }, levels: [level, level] }] }] };
  const requests = [], failures = new Set(['roller', 'hissen-fallback']);
  let waitRoller;
  f.setInkFetch(async target => {
    const url = new URL(target);
    const name = url.pathname.split('/').at(-2);
    if (url.pathname.endsWith('manifest.json')) {
      requests.push(name);
      if (failures.delete(name)) return { ok: false, status: 503 };
      if (name === 'roller' && waitRoller) await waitRoller;
    }
    return { ok: true, url: url.href, json: async () => manifest, arrayBuffer: async () => binary.buffer.slice(0) };
  });
  const fx = new f.FX(new f.THREE.Scene(), { quality: 1 });
  t.after(() => { if (!fx._inkVolumeDisposed) fx.dispose(); });
  const names = () => [...fx.inkVolumes.assets.keys()].sort();
  assert.equal(await fx.inkVolumeReady, null);
  assert.deepEqual(names(), ['shooter']);
  assert.equal(await fx.requestHissenFallback(), false);
  for (let i = 0; i < 240; i++) { now += 17; await fx.requestHissenFallback(); }
  assert.deepEqual(requests, ['roller', 'shooter', 'hissen-fallback'], 'a live retry must not introduce an unwarmed draw');

  const hit = { actors: [], state: 'init' }, programs = [];
  const hdr = {}, other = {};
  let target = other, face = 2, mip = 1, linkFailed = false;
  f.G.post = { composer: { renderTarget2: hdr } };
  f.G.renderer = {
    getRenderTarget: () => target, getActiveCubeFace: () => face, getActiveMipmapLevel: () => mip,
    setRenderTarget(next, nextFace=0, nextMip=0) { target=next; face=nextFace; mip=nextMip; },
    compile(mesh) {
      assert.equal(hit.state, 'init');
      assert.equal(target, hdr);
      if (linkFailed) throw Error('fixture compilation rejected');
      programs.push(mesh.material.transparent);
    },
  };
  await fx.warmMatchInk(hit, () => true, true);
  assert.deepEqual(programs, [false, true, false, true], 'both passes link in the actual pre-GO target');
  assert.deepEqual([target, face, mip], [other, 2, 1], 'warmup restores target and subresource');
  assert.equal(await fx.inkVolumeReady, true, 'a failed boot or lazy attempt does not poison a later opening');
  assert.deepEqual(requests, ['roller', 'shooter', 'hissen-fallback', 'roller', 'hissen-fallback']);
  assert.deepEqual(names(), ['hissen-fallback', 'roller', 'shooter']);

  failures.add('roller');
  const first = fx.reloadInkVolumes();
  assert.equal(fx.reloadInkVolumes(), first, 'a repeated restore joins the same owner');
  assert.equal(await first, null);
  assert.deepEqual(names(), ['hissen-fallback', 'shooter']);
  assert.equal(await fx.reloadInkVolumes(), true, 'second restore requests the known missing pack too');
  assert.deepEqual(names(), ['hissen-fallback', 'roller', 'shooter']);
  assert.equal(requests.filter(n => n === 'roller').length, 4);

  failures.add('roller');
  await fx.reloadInkVolumes();
  assert.equal(fx.inkVolumes.assets.has('roller'), false);
  now += 1001;
  let release;
  waitRoller = new Promise(resolve => { release = resolve; });
  const admission = fx.warmMatchInk(hit, () => true, true);
  const pending = requests.filter(n => n === 'roller').length;
  const another = fx.warmMatchInk(hit, () => true, true);
  assert.equal(requests.filter(n => n === 'roller').length, pending, 'one in-flight request per desired pack');
  hit.state = 'playing';
  const linkedBeforeGo = programs.length;
  release();
  await Promise.all([admission, another]);
  assert.equal(fx.inkVolumes.assets.has('roller'), false, 'a timed-out opening cannot add a fresh asset after GO');
  assert.equal(programs.length, linkedBeforeGo, 'no late program linking either');
  hit.state = 'init'; now += 1001;
  linkFailed = true;
  await fx.warmMatchInk(hit, () => true, true);
  assert.equal(fx.inkVolumes.assets.has('roller'), false, 'failed linking leaves the existing splash fallback');
  assert.deepEqual([target, face, mip], [other, 2, 1], 'throw also restores target and subresource');
  linkFailed = false; now += 1001;
  await fx.warmMatchInk(hit, () => true, true);
  assert.equal(fx.inkVolumes.assets.has('roller'), true);
  assert.deepEqual(programs.slice(-2), [false, true]);

  const namesBeforeRace = ['hissen-fallback', 'roller', 'shooter'];
  const menu = () => { f.G.match = null; f.G.mode = 'menu'; };
  const open = () => {
    hit.state = 'init'; f.G.match = hit; f.G.mode = 'match';
    return fx.warmMatchInk(hit, () => f.G.match === hit, true);
  };
  for (const arrivesBeforeGo of [false, true]) {
    menu();
    waitRoller = new Promise(resolve => { release = resolve; });
    const savedCompile = programs.length;
    const savedRequests = requests.length;
    const cycle = () => true;
    const restore = fx.reloadInkVolumes(cycle);
    assert.equal(fx.reloadInkVolumes(cycle), restore);
    const opening = open();
    if (!arrivesBeforeGo) hit.state = 'playing';
    release();
    await Promise.all([restore, opening]);
    assert.equal(requests.length - savedRequests, 3, 'ownership handoff keeps the same flights');
    if (arrivesBeforeGo) {
      assert.deepEqual(names(), namesBeforeRace);
      assert.deepEqual(programs.slice(savedCompile), [false, true, false, true, false, true]);
    } else {
      assert.deepEqual(names(), [], 'menu flights that cross GO cannot add meshes');
      assert.equal(programs.length, savedCompile, 'menu flights that cross GO cannot link programs');
    }
  }

  menu();
  await fx.reloadInkVolumes(() => true);
  assert.deepEqual(names(), namesBeforeRace);
  const completedMenuRestore = requests.length, savedCompile = programs.length;
  await open();
  assert.equal(requests.length, completedMenuRestore, 'opening links existing menu assets, without more requests');
  assert.equal(programs.length - savedCompile, 6);

  hit.state = 'playing';
  let cycleStillCurrent = true;
  const activeRestore = () => cycleStillCurrent && f.G.match === hit;
  await fx.reloadInkVolumes(activeRestore, true);
  assert.deepEqual(names(), namesBeforeRace, 'a legitimate same-match context rebuild can restore before expiry');
  assert.equal(programs.length - savedCompile, 6, 'native resume owns its existing scene warm, not an opening');
  waitRoller = new Promise(resolve => { release = resolve; });
  const oldRestore = fx.reloadInkVolumes(() => activeRestore(), true);
  cycleStillCurrent = false;
  release();
  await oldRestore;
  assert.deepEqual(names(), [], 'expired resume never publishes');

  menu();
  waitRoller = new Promise(resolve => { release = resolve; });
  const disposed = fx.reloadInkVolumes(() => true);
  fx.dispose();
  release();
  await disposed;
  assert.equal(fx.inkVolumes.assets.size, 0, 'a late response cannot recreate disposed render assets');
  assert.equal(fx.inkVolumeReady, null);
  assert.equal(fx.requestHissenFallback(), null);
});

test('Hissen contour demand is idempotent nonblocking and owned by FX disposal',async t=>{
 const f=await fixture({productionComposition:true,fullRuntime:true,extraExports:"export { FX } from './inkwave-public/src/fx/fx.js';"}),calls=[];let finish;
 const pending=new Promise(resolve=>{finish=resolve;});f.FX.prototype.loadInkVolume=async(name)=>{calls.push(name);if(name==='hissen-fallback')await pending;return {};};
 const fx=new f.FX(new f.THREE.Scene(),{quality:.25});t.after(()=>{finish();if(!fx._inkVolumeDisposed)fx.dispose();});assert.deepEqual(calls,['roller','shooter'],'no eager contour request');fx.update(1/60);assert.equal(await fx.inkVolumeReady,true);
 const localBefore=f.G.local;f.G.local={weapon:{sourceMainActor:'WeaponSlosherDiffusion'}};f.G.match.attract=true;fx.update(1/60);assert.deepEqual(calls,['roller','shooter'],'attract Hissen never starts transport');f.G.match.attract=false;fx.update(1/60);f.G.local=localBefore;const first=fx._hissenFallbackReady,again=fx.requestHissenFallback();assert.equal(first,again);assert.deepEqual(calls,['roller','shooter','hissen-fallback']);assert.equal(await fx.inkVolumeReady,true,'demand load cannot block the already admitted game');finish();assert.equal(await first,true);fx.dispose();assert.equal(fx._hissenFallbackReady,null);assert.equal(fx.requestHissenFallback(),null);
});

test('only active users of the shared roller sheet request pre-upload, including other players', async () => {
  const f = await fixture({ productionComposition:true, fullRuntime:true, extraExports:"export { FX } from './inkwave-public/src/fx/fx.js';" });
  const fx = Object.create(f.FX.prototype), current = () => true;
  fx.inkVolumes = { prepareRoller(r, owner) { assert.equal(r, f.G.renderer); assert.equal(owner, current); return true; } };
  const shooter = { weapon: { kind:'shooter' }, weaponId:'shooter' };
  const roller = { weapon: { kind:'roller' }, weaponId:'roller' };
  const warm = (...actors) => fx.warmMatchInk({ actors }, current);
  assert.equal(fx.warmMatchInk({ attract:true, actors:[roller] }, current), null);
  assert.equal(warm(shooter, { ...roller, rangeTarget:{} }, { ...roller, sparring:{ behavior:'static' } }), null);
  assert.equal(warm(shooter, roller), true);
  assert.equal(warm({ weapon: { kind:'catalog', behaviorKind:'brush' }, weaponId:'s3-brush-heavy-02' }), true);
  assert.equal(warm({ weapon: { kind:'catalog', behaviorKind:'slosher' }, weaponId:'s3-slosher-double-02' }), true);
  assert.equal(warm({ weapon: { kind:'catalog', behaviorKind:'slosher' }, weaponId:'s3-slosher-bathtub' }), null);
});
