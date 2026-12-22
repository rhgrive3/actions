#!/usr/bin/env node
import {createArtifactDigests} from './lib/inkwave-artifact-digests.mjs';
import { BUILD_ONLY_PATCH_MODULES } from './lib/inkwave-build-only-modules.mjs';
import { normalizeCacheAssets } from './lib/inkwave-cache-manifest.mjs';
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';
import {parse} from '../patches/loading-cache/vendor/acorn.mjs';
import {loadingBudget,INITIAL_JS_BUDGET_BYTES,RANGE_PRELOAD_BUDGET_BYTES,STARTUP_ENTRY_BUDGET_BYTES,CRITICAL_HTML_BUDGET_BYTES} from '../patches/loading-cache/adapter.mjs';
const root=path.resolve(process.argv[2]||'_site');const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const digest=createArtifactDigests(root);
const identity=JSON.parse(fs.readFileSync(path.join(root,'inkwave-build.json')));
assert.equal(hash(JSON.stringify(identity.artifacts)),identity.contentHash,'artifact manifest identity');
for(const[file,sha]of Object.entries(identity.artifacts))assert.equal(digest(file).sha256,sha,'artifact '+file);
// Use the same fixed limits as the builder, never numbers supplied by the manifest.
const diagnostic = identity.build.optimization === 'none-offline' && identity.build.esbuild === null;
const budget = loadingBudget(diagnostic);
assert.deepEqual(identity.build.loadingCache.budget, budget, 'build mode and loading limits must agree');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');const revision=html.match(/<base href="\.\/_versions\/([a-f0-9]{64})\/">/)?.[1];assert.equal(revision,identity.build.revision);
const preloads=[...html.matchAll(/<link rel="modulepreload" href="\.\/([^"]+)">/g)].map(m=>m[1]);assert.equal(new Set(preloads).size,preloads.length);
const rangePreloads=preloads.filter(file=>file.startsWith('patches/practice-range/'));
const corePreloads=preloads.filter(file=>!file.startsWith('patches/practice-range/'));
const hasRange=Object.keys(identity.files||{}).some(key=>key.startsWith('practice-range/'));
assert(corePreloads.length<=131,'core preload request budget');
assert(rangePreloads.length<=(hasRange?14:0),'practice-range preload request budget');
const rangePreloadBytes=rangePreloads.reduce((sum,file)=>sum+fs.statSync(path.join(root,file)).size,0);
assert(rangePreloadBytes<=(hasRange?RANGE_PRELOAD_BUDGET_BYTES:0),'practice-range preload byte budget');
const entry=html.match(/<script type="module" src="\.\/([^"]+)"/)?.[1];assert.equal(entry,'patches/loading-cache/runtime/startup.mjs');
const hairGame = path.join(root, 'hair-game.html');
if (fs.existsSync(hairGame)) assert.equal(fs.readFileSync(hairGame,'utf8'),html,'hair gallery play URL must use the same verified startup shell');
const initial=[...new Set([...preloads,entry])];const initialJSBytes=initial.reduce((sum,file)=>sum+fs.statSync(path.join(root,file)).size,0);assert(initialJSBytes<=INITIAL_JS_BUDGET_BYTES,'initial JS raw budget');
assert(fs.statSync(path.join(root,entry)).size<=STARTUP_ENTRY_BUDGET_BYTES,'new startup module budget');assert(Buffer.byteLength(html)<=CRITICAL_HTML_BUDGET_BYTES,'critical HTML budget');
const worker=fs.readFileSync(path.join(root,'sw.js'),'utf8');assert(Buffer.byteLength(worker)<=budget.worker,'worker budget');
const ast=parse(worker,{ecmaVersion:'latest',sourceType:'script'});const build=ast.body.find(node=>node.type==='VariableDeclaration'&&node.declarations[0].id.name==='BUILD').declarations[0].init;
const config=JSON.parse(worker.slice(build.start,build.end));assert.equal(config.revision,revision);assert.equal(config.index.sha256,hash(Buffer.from(html)));assert(config.index.bytes===Buffer.byteLength(html));
// Accept historical named descriptors and current tuples only after validating every field.
config.assets=normalizeCacheAssets(config.assets);
// Production workers use asset-map positions to avoid repeating precache paths.
// Decode those positions here before the unchanged hash, size and import audits.
const precacheAssetPaths=Object.keys(config.assets);
if(config.precache.some(value=>typeof value==='number')){
 assert(config.precache.every(index=>Number.isSafeInteger(index)&&index>=0&&index<precacheAssetPaths.length),
  'precache indices must all reference valid immutable assets');
 config.precache=config.precache.map(index=>precacheAssetPaths[index]);
}
assert(config.precache.every(file=>typeof file==='string'&&Object.hasOwn(config.assets,file)),
 'precache must list verified assets');
const core=new Set(config.precache);assert.equal(core.size,config.precache.length);const precacheBytes=config.precache.reduce((sum,file)=>sum+config.assets[file].bytes,0);assert(precacheBytes<=budget.precache,'core precache budget');assert(config.declaredBytes<=budget.revision,'revision payload budget');
const importMap=JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
const resolve=(from,spec)=>{for(const[k,v]of Object.entries(importMap).sort((a,b)=>b[0].length-a[0].length))if(k.endsWith('/')?spec.startsWith(k):spec===k)return path.posix.normalize(v.replace(/^\.\//,'')+(k.endsWith('/')?spec.slice(k.length):''));return spec.startsWith('.')?path.posix.normalize(path.posix.join(path.posix.dirname(from),spec)):null;};
for(const file of core){
 const rel=path.join('_versions',revision,file), actual=digest(rel);assert.equal(actual.sha256,config.assets[file].sha256,'cache digest '+file);assert.equal(actual.bytes,config.assets[file].bytes);
 const bytes=/\.m?js$|\.css$/.test(file)?fs.readFileSync(path.join(root,rel)):null;
 if(/\.m?js$/.test(file)){
  const program=parse(bytes.toString(),{ecmaVersion:'latest',sourceType:'module'});
  for(const imp of program.body.filter(n=>['ImportDeclaration','ExportAllDeclaration','ExportNamedDeclaration'].includes(n.type)&&n.source)){
   const target=resolve(file,imp.source.value);assert(target&&core.has(target),`core static dependency missing: ${file} -> ${target}`);
  }
 }
 if(file.endsWith('.css'))for(const match of bytes.toString().matchAll(/@import\s*(?:url\()?['"]([^'"]+)['"]/g))assert(core.has(resolve(file,'./'+match[1])),`CSS import missing: ${file} -> ${match[1]}`);
}
for(const file of Object.keys(config.assets)){assert(!BUILD_ONLY_PATCH_MODULES.has(file),'build-only source transformer published: '+file);assert(!file.includes('..'));const actual=digest(path.join('_versions',revision,file));assert.equal(actual.sha256,config.assets[file].sha256);assert.equal(actual.bytes,config.assets[file].bytes);}
assert(!fs.readFileSync(path.join(root,'src/main.js'),'utf8').includes('.png?h='),'lightmap URL must match precache');
// The normal install still belongs to the menu runtime. A failed module entry
// cannot reach it, so allow only the exact reviewed inline failure recovery.
const recoverySource=fs.readFileSync(new URL('../patches/loading-cache/recovery.js',import.meta.url),'utf8');
assert(html.includes(recoverySource),'module-independent recovery must ship inline');
assert(html.indexOf(recoverySource)<html.indexOf('<script type="module"'),'recovery must precede module loading');
assert(!html.replace(recoverySource,'').includes('navigator.serviceWorker.register'),'no unconditional shell registration');
console.log(JSON.stringify({status:'passed',budgetMode:budget.mode,revision,initialJSRequests:initial.length,modulePreloads:preloads.length,coreModulePreloads:corePreloads.length,practiceRangeModulePreloads:rangePreloads.length,practiceRangePreloadBytes:rangePreloadBytes,initialJSBytes,criticalHTMLBytes:Buffer.byteLength(html),precacheCount:core.size,precacheBytes,workerBytes:Buffer.byteLength(worker),declaredBytes:config.declaredBytes,measurementKind:'deterministic file and dependency gates; not native browser timings'},null,2));
