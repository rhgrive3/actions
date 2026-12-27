#!/usr/bin/env node
import { emitNativeStageConfig } from './lib/inkwave-visual-detail-islands.mjs';
import {dedupeVersionedVolumeAssets} from './lib/inkwave-volume-packaging.mjs';
import { compactVolumeAsset } from './lib/inkwave-volume-transport.mjs';
import { compactSourceMotion } from './lib/inkwave-source-motion-transport.mjs';
import { adaptSourceMotionTransport } from '../patches/local-quality/source-motion-transport-adapter.mjs';
import {compactInstalledAudioManifest} from './lib/inkwave-audio-manifest.mjs';
import { NATIVE_ROOT, nativeStageIdentity,NATIVE_RUNTIME_EXTERNALS, prepareNativeStageBuild, copyLocalNativeAssets, copyPrebuiltNativeAssets } from './lib/inkwave-native-stages.mjs';
import { adaptBuildSource } from './inkwave-source-composition.mjs';
import { protectGameHtml } from './lib/inkwave-client-csp.mjs';
import { assertNetworkArtifactSourceBinding } from './lib/inkwave-network-source-coverage.mjs';
import { emitLightmapIndex } from './lib/inkwave-lightmap-index.mjs';
// Build the INKWAVE GitHub Pages site with the independent gameplay patches applied to the output tree.
// Keep inkwave-public/ unchanged, then minify every JS and CSS file
// (esbuild, per file — the ES-module layout, import.meta.url asset URLs and the import map stay exactly as they are)
// and <link rel="modulepreload"> hints for every module the boot needs, so the browser fetches the whole graph in
// parallel instead of discovering it import by import. The gameplay adapter must pass compatibility checks.
//
//   node scripts/build-inkwave.mjs [src=inkwave-public] [out=_site]
//   (needs esbuild: `npm i --no-save esbuild`, or set ESBUILD_MODULE=/path/to/esbuild/lib/main.js)
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { pathToFileURL } from 'url';
import { PATCH_ROOT, checkCompatibility, writeBuildIdentity, sha256 } from '../patches/splatoon3/adapter.mjs';
import { touchLayoutIdentity } from '../patches/touch-layout/adapter.mjs';
import { reliabilityIdentity, RELIABILITY_ROOT } from '../patches/reliability/adapter.mjs';
import { qualityIdentity, QUALITY_ROOT } from '../patches/local-quality/adapter.mjs';
import { networkIdentity, NETWORK_ROOT } from '../patches/network-replication/adapter.mjs';
import { LOADING_ROOT, prepareLoading, finalizeLoadingWorker, loadingIdentity, INITIAL_JS_BUDGET_BYTES } from '../patches/loading-cache/adapter.mjs';
import { BUILD_ONLY_PATCH_MODULES } from './lib/inkwave-build-only-modules.mjs';
import { staticEsModuleImports } from './lib/inkwave-module-imports.mjs';
import { REVIEWED_AUDIO_ORPHAN, reviewedAudioOrphanDecision } from './lib/inkwave-reviewed-audio-orphan.mjs';
import { compactLoadingWorkerTemplate } from './lib/inkwave-worker-compaction.mjs';
import { compactModuleStrings } from './lib/inkwave-source-compaction.mjs';
import { adaptRange, rangeIdentity, RANGE_ROOT } from '../patches/practice-range/adapter.mjs';
import { overlayScorchStageAssets } from './lib/inkwave-stage-assets.mjs';
import { optimizeLightmapPng } from './lib/inkwave-lossless-lightmap.mjs';
import { stageAccountBundle, injectAccountEntry } from './lib/inkwave-account-bundle.mjs';

const physicalLocation = name => fs.existsSync(name) ? fs.realpathSync(name) : path.join(physicalLocation(path.dirname(name)),path.basename(name));
const SRC = physicalLocation(path.resolve(process.argv[2] || 'inkwave-public'));
const OUT = physicalLocation(path.resolve(process.argv[3] || '_site'));
if (fs.existsSync(OUT) && !fs.statSync(OUT).isDirectory()) throw new Error('Build output must be a directory');
const projectRoot = path.resolve(PATCH_ROOT, '../..');
// Inlined into weapon-models/registry.mjs by the production build (see the patch copy loop).
const WEAPON_MODEL_FAMILIES = Object.freeze([
  'shooters', 'shooters-b', 'blasters', 'dualies', 'rollers', 'brushes', 'chargers', 'stringers',
  'sloshers', 'splatlings', 'brellas', 'splatanas', 'shooter-blaster-variants', 'variant-shooter-surfaces',
  'variants-melee', 'variants-ranged-defense', 'variants-bulbz-followup', 'variants-squiffer-v4-followup',
  'variants-dapple-noct-followup', 'variants-milk-followup', 'variants-sorella-followup',
  'custom-explosher-finish', 'variants-brella-palette-followup', 'variants-reef-deco-followup',
  'variants-inkline-followup', 'variants-custom-wellstring-followup', 'variants-c-palette-followup',
  'variants-fixed-shooter-finish', 'variants-neo-marker-finish', 'variants-charcoal-followup',
  'variants-stamper-nouveau-followup', 'variants-wiper-rust-followup', 'variants-stickerz-followup',
  'variants-c-third-followup', 'variants-nozzlenose-d-finish', 'variants-dualie-fixed-finish',
  'variants-blaster-fixed-finish', 'variants-dualie-light-finish', 'variants-blaster-deco-finish',
  'variants-charger-followups', 'variants-c-next-followup', 'variants-accepted-spinner-followup',
  'variants-accepted-shooter-followup', 'variants-accepted-ranged-followup',
  'variants-accepted-heavy02-followup', 'variants-mini-followup', 'variants-accepted-manual-three-followup',
  'variants-accepted-brush-slosher-followup', 'variants-accepted-a4-followup',
  'variants-accepted-luna-followup', 'variants-accepted-carbon-followup',
  'variants-accepted-lightlong-followup', 'variants-accepted-colorz-three-followup',
  'variants-accepted-brush-mini-followup', 'variants-accepted-gal-followup',
  'variants-accepted-saber-lite-followup', 'variants-accepted-blaster-next-followup',
  'variants-accepted-basic-shooters-followup', 'variants-accepted-roller-three-followup',
  'variants-accepted-brush-two-followup', 'variants-accepted-starz-hornz-followup',
  'variants-patternz-followup',
  'dualies-rebuild-registry', 'dualies-splat-rebuild', 'dualies-dapple-rebuild', 'dualies-glooga-rebuild',
  'dualies-squelchers-rebuild', 'dualies-tetra-rebuild', 'dualies-douser-rebuild',
]);
const WEAPON_MODEL_FAMILY = new RegExp(`^runtime/weapon-models/(${WEAPON_MODEL_FAMILIES.join('|')})\\.mjs$`);
const contains = (parent, child) => parent === child || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
if (contains(OUT, projectRoot) || contains(OUT, SRC) || contains(SRC, OUT) || contains(PATCH_ROOT, OUT) || contains(RELIABILITY_ROOT, OUT) || contains(QUALITY_ROOT, OUT) || contains(NETWORK_ROOT, OUT) || contains(LOADING_ROOT, OUT) || contains(RANGE_ROOT, OUT)) throw new Error('Build output must be separate from upstream source and patch files');
checkCompatibility(SRC);
const unminified = process.env.INKWAVE_BUILD_UNMINIFIED === '1';
// An explicit offline diagnostic build follows the SAME source adapters, asset
// staging, revisioning, module graph and service worker. Only optimization is
// skipped. Default production builds still require and fail closed on esbuild.
const esbuild = unminified ? null : await import(process.env.ESBUILD_MODULE ? pathToFileURL(process.env.ESBUILD_MODULE).href : 'esbuild');
const transform = unminified ? async code => ({ code }) : esbuild.transform;
if (unminified) console.log('INKWAVE: explicit unminified offline build (no minification or tree shaking)');
const SKIP = new Set(['FETCH_MANIFEST.json', 'README_FETCH.txt']);

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.name !== '.rsync-tmp').flatMap((d) => {
  const p = path.join(dir, d.name);
  return d.isDirectory() ? walk(p) : [p];
});
const reportGzip = process.env.INKWAVE_BUILD_REPORT_GZIP === '1';
const gz = (buf) => reportGzip ? zlib.gzipSync(buf, { level: 9 }).length : 0;
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
let compactedLiteralBytes = 0;
const compactedLiteralBytesByFile = new Map();
const compactEsm = (code, file) => {
  const compacted = compactModuleStrings(code);
  compactedLiteralBytes += compacted.bytesSaved;
  if (file) compactedLiteralBytesByFile.set(file, (compactedLiteralBytesByFile.get(file) || 0) + compacted.bytesSaved);
  return compacted.code;
};

const dependencySpecs = new Map(), composedOwners = new Map();
function composeSource(rel, source) {
  // The compact motion banks exist only in the built site, so the loader that
  // reads them is selected here and not in the shared source composition.
  let code=adaptSourceMotionTransport(rel,adaptBuildSource(rel,source));
  const specs=[];
  if (/\.m?js$/.test(rel)) {
    for(const m of code.matchAll(/(?:^|[;\n}])\s*(?:import|export)\s+(?:[\w*{}\s,$]+\s+from\s+)?['"]([^'"]+)['"]/g)) specs.push(m[1]);
    for(const m of code.matchAll(/(?:loadModule|import)\(\s*['"]([^'"]+\.js)['"]/g)) specs.push(m[1]);
    dependencySpecs.set(rel.split(path.sep).join('/'),specs);
  }
  if(['src/main.js','src/game/character.js','src/audio/music.js'].includes(rel)) composedOwners.set(rel,code);
  return code;
}
// Composition stays synchronous in walk order; only independent output work
// runs concurrently. Each stage flushes before overlays or dependency scans.
const transformLimit=Number(process.env.INKWAVE_BUILD_TRANSFORM_CONCURRENCY || 4);
if(!Number.isSafeInteger(transformLimit)||transformLimit<1||transformLimit>8) throw Error('Invalid transform concurrency (1..8)');
const transforms=new Set();let transformError=null;
async function stageTransform(code, options, accept) {
  if(transformError) throw transformError;
  const task=Promise.resolve().then(()=>transform(code,options)).then(accept).catch(error=>{transformError ||= error;}).finally(()=>transforms.delete(task));
  transforms.add(task);
  if(transforms.size>=transformLimit) await Promise.race(transforms);
  if(transformError) throw transformError;
}
async function finishTransforms() {
  await Promise.all(transforms);
  if(transformError) throw transformError;
}

// Build as a transaction: only a fully patched, validated tree replaces OUT.
const nativeSourceIdentity=nativeStageIdentity();
const nativePrepared = prepareNativeStageBuild(process.env.INKWAVE_NATIVE_STAGE_ASSETS,nativeSourceIdentity,undefined,SRC);
const BUILD = OUT + '.building';
fs.rmSync(BUILD, { recursive: true, force: true });
let rawJs = 0, minJs = 0, gzRaw = 0, gzMin = 0, rawCss = 0, minCss = 0;
let losslessLightmapSavings = 0;
let pendingLightmapIndex = null;
for (const file of walk(SRC)) {
  const rel = path.relative(SRC, file);
  if (SKIP.has(rel) || rel.startsWith('assets/native-stages' + path.sep) || rel.startsWith('_native-reference-assets' + path.sep)) continue;
  const dst = path.join(BUILD, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const ext = path.extname(file);
  // The Basis transcoder is a classic script that KTX2Loader inlines into a
  // Worker blob; it must stay byte-identical, never an ES module. KTX2Loader
  // itself also ships byte-identical, so the audio-orphan scan can seal the
  // exact strings its Worker blob is built from (lazy: prebuilt stages only).
  if (rel.startsWith(path.join('vendor', 'three', 'jsm', 'libs', 'basis') + path.sep) || rel === path.join('vendor', 'three', 'jsm', 'loaders', 'KTX2Loader.js')) { fs.copyFileSync(file, dst); continue; }
  if (ext === '.js' || ext === '.mjs' || ext === '.css') {
    // Production's Three bundle reads and composes the split inputs itself.
    // The wrapper still supplies dependency specs below; its private core has
    // no standalone output or graph entry and needs no preliminary adapter pass.
    const replacedThree = !unminified && process.env.INKWAVE_NO_THREE_SHAKE !== '1' &&
      /^(?:vendor\/three\/build\/three\.(?:core|module)\.js)$/.test(rel.split(path.sep).join('/')) &&
      fs.existsSync(path.join(SRC, 'vendor/three/build/three.module.js'));
    if (replacedThree && rel.split(path.sep).join('/') === 'vendor/three/build/three.core.js') continue;
    const code = composeSource(rel, fs.readFileSync(file, 'utf8'));
    // Its asset inventory is not complete until the late overlays finish.
    if (rel.split(path.sep).join('/') === 'src/world/lightmap-assets.js') {
      pendingLightmapIndex = { code, dst, rel };
      continue;
    }
    // These exact production inputs are reread/composed by the mandatory
    // Three bundle below, which replaces module and removes core. Copying
    // neither full split file here: the bundle below reads/composes the source
    // directly. This also prevents a stale raw core from entering graph scans
    // or a synchronized staging tree after its later removal. Diagnostics
    // and no-shake builds still take the original standalone transform path.
    if (replacedThree) continue;
    const esm = ext === '.mjs' || (ext === '.js' && (rel.startsWith('src/') || rel.startsWith('vendor/three/jsm/')));
    await stageTransform(code, {
      loader: ext === '.css' ? 'css' : 'js', format: esm ? 'esm' : undefined, minify: true, charset: 'utf8', legalComments: 'inline', sourcefile: rel,
    }, res => {
    const output = esm && !unminified ? compactEsm(res.code, rel.split(path.sep).join('/')) : res.code;
    fs.writeFileSync(dst, output);
    if (ext === '.css') { rawCss += code.length; minCss += output.length; }
    else { rawJs += Buffer.byteLength(code); minJs += Buffer.byteLength(output); gzRaw += gz(Buffer.from(code)); gzMin += gz(Buffer.from(output)); }
    });
  } else if (rel === 'index.html') fs.writeFileSync(dst, composeSource(rel, fs.readFileSync(file, 'utf8')));
  else fs.copyFileSync(file, dst);
}
// .mjs files have private module scope. ESM output lets esbuild shorten those
// bindings while preserving every exported name, import, and numeric value.
await finishTransforms();
for (const file of walk(PATCH_ROOT)) {
  const rel = path.relative(PATCH_ROOT, file);
  if (rel.startsWith('tests/') || rel.endsWith('.md') || rel === 'adapter.mjs' || rel === 'upstream-lock.json' || BUILD_ONLY_PATCH_MODULES.has('patches/splatoon3/' + rel.split(path.sep).join('/'))) continue;
  // Pinned source/audit tables are input evidence for tests and profile generation,
  // never fetched by the browser. Keep them in Git, but exclude their JSON from
  // the deployed PWA asset/hash manifest and the bounded Service Worker.
  if (rel.startsWith('reference/') && rel.endsWith('.json') || rel === 'reference/weapon-models/shooters-b-baseline.mjs.txt' || rel === 'reference/weapon-models/squeezer-stripes-f7.mjs.txt') continue;
  // Scorch menu artwork belongs at the shared stage asset URLs, not under the
  // patch source namespace. Merge only its stage manifest entry below.
  if (rel.startsWith('assets/stages/')) continue;
  const dst = path.join(BUILD, 'patches/splatoon3', rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const relPosix = rel.split(path.sep).join('/');
  // Per-main-weapon model families ship inlined in registry.mjs: one module and
  // one worker manifest entry instead of thirteen. kit.mjs stays its own module.
  if (!unminified && WEAPON_MODEL_FAMILY.test(relPosix)) continue;
  if (!unminified && relPosix === 'runtime/weapon-models/registry.mjs') {
    await finishTransforms();
    const res = await esbuild.build({
      entryPoints: [file], bundle: true, format: 'esm', minify: true, charset: 'utf8', legalComments: 'inline', write: false, logLevel: 'warning',
      plugins: [{ name: 'weapon-model-families', setup(b) {
        b.onResolve({ filter: /.*/ }, args => args.kind === 'entry-point' ||
          (args.importer.startsWith(path.dirname(file)) && WEAPON_MODEL_FAMILY.test('runtime/weapon-models/' + args.path.replace(/^\.\//, '')))
          ? undefined : { path: args.path, external: true });
        b.onLoad({ filter: /\.mjs$/ }, args => ({ loader: 'js',
          contents: composeSource('patches/splatoon3/' + path.relative(PATCH_ROOT, args.path).split(path.sep).join('/'), fs.readFileSync(args.path, 'utf8')) }));
      } }],
    });
    fs.writeFileSync(dst, compactEsm(res.outputFiles[0].text, 'patches/splatoon3/' + relPosix));
    continue;
  }
  if (/\.(m?js|css)$/.test(rel)) {
    const patchRel = 'patches/splatoon3/' + rel.split(path.sep).join('/');
    const code = composeSource(patchRel, fs.readFileSync(file, 'utf8'));
    await stageTransform(code, { loader: rel.endsWith('.css') ? 'css' : 'js', format: rel.endsWith('.mjs') ? 'esm' : undefined, minify: true, charset: 'utf8', legalComments: 'inline', sourcefile: patchRel }, res => {
      fs.writeFileSync(dst, rel.endsWith('.mjs') && !unminified ? compactEsm(res.code, patchRel) : res.code);
    });
  } else if (rel === 'runtime/audio/real-s3-installed.json') {
    fs.writeFileSync(dst,compactInstalledAudioManifest(fs.readFileSync(file,'utf8')));
  } else if (rel === 'profile.json' || rel === 'runtime/audio/real-s3-samples.json') {
    // Retain main's compact profile in all emitted builds while keeping the
    // PR's explicit parsed-value check and the production precache budget.
    const source = fs.readFileSync(file, 'utf8'), compact = JSON.stringify(JSON.parse(source));
    if (JSON.stringify(JSON.parse(compact)) !== compact) throw new Error(`${rel} compaction changed its value`);
    fs.writeFileSync(dst, compact);
  } else fs.copyFileSync(file, dst);
}
await finishTransforms();
for (const file of walk(QUALITY_ROOT)) {
  const rel = path.relative(QUALITY_ROOT, file);
  // Exclude only audited transformers; mixed runtime/adapter helpers remain shipped.
  if (rel.startsWith('tests/') || rel.startsWith('rust/') || rel.endsWith('.md') || rel === 'adapter.mjs' || BUILD_ONLY_PATCH_MODULES.has('patches/local-quality/' + rel.split(path.sep).join('/'))) continue;
  // The service worker declares every thumbnail individually. Keep the
  // audited source directory intact, but don't repeat its long path on wire.
  const thumb = /^assets\/weapon-thumbnails\/([a-z0-9_-]+\.png)$/.exec(rel.split(path.sep).join('/'))?.[1];
  const photo = /^assets\/locker-photos\/([a-z0-9_-]+\.png)$/.exec(rel.split(path.sep).join('/'))?.[1];
  const dst = photo ? path.join(BUILD, 'local-hair/photos', photo)
    : thumb ? path.join(BUILD, 'assets', 'wp', thumb) : path.join(BUILD, 'patches/local-quality', rel);
  if (photo && fs.existsSync(dst)) throw new Error('INKWAVE build: locker photo path collision: ' + photo);
  if (thumb && fs.existsSync(dst)) throw new Error('INKWAVE build: weapon thumbnail path collision: ' + thumb);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (/\.(m?js|css)$/.test(rel)) {
    const patchRel = 'patches/local-quality/' + rel.split(path.sep).join('/');
    await stageTransform(composeSource(patchRel, fs.readFileSync(file, 'utf8')), { loader: rel.endsWith('.css') ? 'css' : 'js', format: rel.endsWith('.mjs') ? 'esm' : undefined, minify: true, charset: 'utf8', legalComments: 'inline', sourcefile: patchRel }, res => {
      fs.writeFileSync(dst, rel.endsWith('.mjs') && !unminified ? compactEsm(res.code, patchRel) : res.code);
    });
  } else fs.copyFileSync(file, dst);
}

// Every boot downloads the roller volume before the menu. Deliver the reviewed
// pack without its repeated geometry; the runtime rebuilds and re-hashes the
// original bytes. The other two packs are small or load on demand.
const volumeTransport = await compactVolumeAsset(path.join(BUILD, 'patches/local-quality/ink-volume/assets/roller'));
if (!volumeTransport) throw new Error('INKWAVE build: roller ink volume no longer fits its compact transport');
console.log(`ink volume transport: ${volumeTransport.before} -> ${volumeTransport.after} bytes (same decoded pack)`);
// The source motion banks follow while the menu is open.
for (const [variant, size] of Object.entries(await compactSourceMotion(path.join(BUILD, 'assets/source-motion'))))
  console.log(`source motion ${variant}: ${size.before} -> ${size.after} bytes (same decoded bank)`);

// Scorch menu images overlay the upstream stage path while the upstream tree
// remains frozen. The stage manifest receives the Scorch entry; loading-cache
// then hashes all four files into its immutable asset allowlist.
await finishTransforms();
overlayScorchStageAssets(BUILD);

// The reliability/network overlays are independent from splatoon3 and local-quality.
// The production adapters import their runtime modules at those exact public paths
// (e.g. patches/reliability/menu-takeover.mjs). Stage the shipped helpers BEFORE
// computing the static module graph and content-addressed revision. Otherwise
// every browser fails to import runtime/install.mjs despite passing the build step.
// Adapter/test sources remain build-only; never publish those as executable assets.
for (const [root, prefix] of [
  [RELIABILITY_ROOT, 'patches/reliability'],
  [NETWORK_ROOT, 'patches/network-replication'],
  [NATIVE_ROOT, 'patches/native-stages'],
]) {
  for (const file of walk(root)) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    if (rel.startsWith('tests/') || rel.startsWith('tools/') || rel.startsWith('definitions/') || rel.endsWith('.md') || rel === 'adapter.mjs' || rel.endsWith('-adapter.mjs') || BUILD_ONLY_PATCH_MODULES.has(prefix + '/' + rel)) continue;
    // Keep dependency-free tables in one shared file each. Bundling them
    // inside the engine would also copy them into the Match Worker tree.
    if (prefix === 'patches/native-stages' && !unminified && rel.startsWith('runtime/') && !['runtime/engine.mjs','runtime/registry.mjs','runtime/build-config.mjs','runtime/native-paint.mjs','runtime/source-worker.mjs','runtime/native-projectile-sweep.mjs','runtime/native-face-layers.mjs','runtime/native-zfighting-profiles.mjs','runtime/objective-layouts.mjs'].includes(rel)) continue;
    const dst = path.join(BUILD, prefix, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (prefix === 'patches/native-stages' && ['runtime/engine.mjs','runtime/registry.mjs','runtime/source-worker.mjs'].includes(rel) && !unminified) {
      await finishTransforms();
      // This virtual filename anchors absolute shared externals beside the runtime module.
      // write:false keeps the only real output at dst below.
      const bundled = await esbuild.build({ entryPoints:[file], outfile:path.join(path.dirname(file),'.inkwave-native-virtual.mjs'), bundle:true, format:'esm', minify:true, charset:'utf8', write:false,
        external:NATIVE_RUNTIME_EXTERNALS, legalComments:'inline' });
      fs.writeFileSync(dst,bundled.outputFiles[0].contents); continue;
    }
    if (/\.(?:m?js|css)$/.test(rel)) {
      const sourcefile = prefix + '/' + rel;
      const nativeConfig = prefix === 'patches/native-stages' && rel === 'runtime/build-config.mjs';
      const source = nativeConfig ? emitNativeStageConfig(nativePrepared?.config || null) : fs.readFileSync(file, 'utf8');
      await stageTransform(composeSource(sourcefile, source), {
        loader: rel.endsWith('.css') ? 'css' : 'js',
        format: rel.endsWith('.mjs') ? 'esm' : undefined,
        minify: true, charset: 'utf8', legalComments: 'inline', sourcefile,
      }, result => {
        fs.writeFileSync(dst, rel.endsWith('.mjs') && !unminified ? compactEsm(result.code, prefix + '/' + rel) : result.code);
      });
    } else fs.copyFileSync(file, dst);
  }
}

// Practice Range layer: runtime modules + stylesheet under patches/practice-range/ (tests, docs, the adapter and the
// offline bake tools stay out), its stage assets (lightmap, menu art) overlaid at their upstream paths — never over an
// existing upstream file.
await finishTransforms();
for (const file of walk(RANGE_ROOT)) {
  const rel = path.relative(RANGE_ROOT, file).split(path.sep).join('/');
  if (rel.startsWith('tests/') || rel.startsWith('tools/') || rel.endsWith('.md') || rel === 'adapter.mjs') continue;
  if (rel.startsWith('assets/')) {
    const dst = path.join(BUILD, rel);
    if (fs.existsSync(dst)) throw new Error(`Practice Range asset would replace an upstream file: ${rel}`);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(file, dst);
    continue;
  }
  const dst = path.join(BUILD, 'patches/practice-range', rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (/\.(m?js|css)$/.test(rel)) {
    const patchRel = 'patches/practice-range/' + rel;
    await stageTransform(fs.readFileSync(file, 'utf8'), { loader: rel.endsWith('.css') ? 'css' : 'js', format: rel.endsWith('.mjs') ? 'esm' : undefined, minify: true, charset: 'utf8', legalComments: 'inline', sourcefile: 'patches/practice-range/' + rel }, res => {
    fs.writeFileSync(dst, rel.endsWith('.mjs') && !unminified ? compactEsm(res.code, patchRel) : res.code);
    });
  } else fs.copyFileSync(file, dst);
}

await finishTransforms();

// Final lightmap inventory: all asset overlays are complete before emission.
if (pendingLightmapIndex) {
  const { code: source, dst, rel } = pendingLightmapIndex;
  const code = emitLightmapIndex(source, BUILD);
  await stageTransform(code, {
    loader: 'js', format: 'esm', minify: true, charset: 'utf8', legalComments: 'inline', sourcefile: rel,
  }, res => {
    const output = !unminified ? compactEsm(res.code, rel.split(path.sep).join('/')) : res.code;
    fs.writeFileSync(dst, output);
    rawJs += Buffer.byteLength(code); minJs += Buffer.byteLength(output);
    gzRaw += gz(Buffer.from(code)); gzMin += gz(Buffer.from(output));
  });
  await finishTransforms();
}

// Re-encode every final lightmap once after upstream, Scorch, and Range assets
// have been overlaid. Keep all five assets offline and verify exact pixels.
if (!unminified) for (const file of walk(path.join(BUILD, 'assets/lightmaps')).filter(file => file.endsWith('.png'))) {
  const original = fs.readFileSync(file);
  const compact = optimizeLightmapPng(original);
  fs.writeFileSync(file, compact);
  losslessLightmapSavings += original.length - compact.length;
  console.log(`lightmap ${path.basename(file)}: ${original.length} -> ${compact.length} bytes (same pixels)`);
}
// Service workers only control ancestor paths when served from the site root.
// Keep the manifest/icons revisioned, but publish the worker itself as /sw.js.
const pwaWorker = path.join(PATCH_ROOT, 'pwa', 'sw.js');
if (fs.existsSync(pwaWorker)) fs.copyFileSync(pwaWorker, path.join(BUILD, 'sw.js'));

// ---- three.js: tree-shake to the symbols the game (and the bundled three/addons) actually use. Every `THREE.x`
// access in the sources is static (verified: no computed THREE[...] lookups), so the namespace keeps what it needs.
const THREE_DIR = path.join(SRC, 'vendor/three/build');
if (!unminified && fs.existsSync(path.join(THREE_DIR, 'three.module.js')) && process.env.INKWAVE_NO_THREE_SHAKE !== '1') {
  const srcFiles = [...walk(path.join(SRC, 'src')), ...walk(path.join(SRC, 'vendor/three/jsm')), ...walk(PATCH_ROOT), ...walk(QUALITY_ROOT), ...walk(RELIABILITY_ROOT), ...walk(NETWORK_ROOT), ...walk(RANGE_ROOT), ...walk(NATIVE_ROOT)].filter((f) => /\.m?js$/.test(f) && !f.includes('/tests/'));
  const used = new Set();
  for (const f of srcFiles) {
    const s = fs.readFileSync(f, 'utf8');
    if (/THREE\s*\[/.test(s)) throw new Error(`computed THREE[...] access in ${f}: cannot tree-shake three.js safely`);
    for (const m of s.matchAll(/THREE\.([A-Za-z_$][\w$]*)/g)) used.add(m[1]);
    for (const m of s.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]three['"]/g)) m[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean).forEach((n) => used.add(n));
  }
  const modSrc = fs.readFileSync(path.join(THREE_DIR, 'three.module.js'), 'utf8');
  const exported = new Set();
  for (const m of modSrc.matchAll(/export\s*\{([^}]*)\}/g)) m[1].split(',').map((x) => x.trim().split(/\s+as\s+/).pop()).filter(Boolean).forEach((n) => exported.add(n));
  const keep = [...used].filter((n) => exported.has(n)).sort();
  const res = await esbuild.build({
    stdin: { contents: `export { ${keep.join(', ')} } from './three.module.js';`, resolveDir: THREE_DIR, sourcefile: 'three-slim.js' },
    bundle: true, format: 'esm', minify: true, charset: 'utf8', legalComments: 'inline', write: false, logLevel: 'warning',
    // Bundle the same fully composed sources as the ordinary copy pass.
    // Reading raw upstream here would overwrite vendor adapters (including UUID RNG isolation).
    plugins: [{ name: 'three-source-composition', setup(build) {
      build.onLoad({ filter: /\.m?js$/ }, args => ({ loader: 'js',
        contents: adaptBuildSource(path.relative(SRC, args.path).split(path.sep).join('/'), fs.readFileSync(args.path, 'utf8')) }));
    } }],
  });
  const out = res.outputFiles[0].contents;
  const before = fs.statSync(path.join(THREE_DIR, 'three.module.js')).size + fs.statSync(path.join(THREE_DIR, 'three.core.js')).size;
  fs.writeFileSync(path.join(BUILD, 'vendor/three/build/three.module.js'), compactEsm(Buffer.from(out).toString('utf8'), 'vendor/three/build/three.module.js'));
  fs.rmSync(path.join(BUILD, 'vendor/three/build/three.core.js'), { force: true });
  console.log(`three.js: ${keep.length} of ${exported.size} exports kept · ${kb(before)} → ${kb(out.length)} ${reportGzip ? `(gzip ${kb(gz(Buffer.from(out)))})` : '(gzip diagnostics disabled)'}`);
}

// The current audio route no longer imports this authored helper. Preserve its
// source and input identity, but omit the reviewed orphan from deployment. A
// known reference, changed helper or new opaque loader keeps it fail-closed.
const audioOrphan = path.join(BUILD, REVIEWED_AUDIO_ORPHAN);
if (fs.existsSync(audioOrphan)) {
  const modules = new Map(walk(BUILD).filter(file => /\.m?js$/.test(file)).map(file =>
    [path.relative(BUILD, file).split(path.sep).join('/'), () => fs.readFileSync(file, 'utf8')]));
  // These modules are copied by prepareLoading after this graph pass.
  for (const file of [...walk(path.join(LOADING_ROOT, 'runtime')), path.join(LOADING_ROOT, 'sw.js')].filter(file => /\.m?js$/.test(file)))
    modules.set('patches/loading-cache/' + path.relative(LOADING_ROOT, file).split(path.sep).join('/'), () => fs.readFileSync(file, 'utf8'));
  let inline = 0;
  for (const htmlFile of walk(BUILD).filter(file => file.endsWith('.html'))) {
    const html = fs.readFileSync(htmlFile, 'utf8');
    for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const src = /\bsrc=["']([^"']+)["']/i.exec(match[1]);
      modules.set('entry-script-' + (++inline) + '.mjs', /type=["']importmap["']/i.test(match[1])
        ? 'export default ' + JSON.stringify(JSON.parse(match[2])) + ';'
        : src ? 'import ' + JSON.stringify(src[1]) + ';' : match[2]);
    }
  }

  const decision = reviewedAudioOrphanDecision(fs.readFileSync(path.join(projectRoot, REVIEWED_AUDIO_ORPHAN), 'utf8'), modules, composedOwners);
  if (decision.omit) fs.unlinkSync(audioOrphan);
  console.log('reviewed audio helper: ' + (decision.omit ? 'omitted' : 'retained') + ' (' + decision.reason + ')');
}

// ---- module graph from src/main.js (static imports + the string-literal dynamic imports the boot always performs)
const html0 = fs.readFileSync(path.join(BUILD, 'index.html'), 'utf8');
const map = JSON.parse((html0.match(/<script type="importmap">([\s\S]*?)<\/script>/) || [, '{"imports":{}}'])[1]).imports || {};
const resolve = (from, spec) => {
  for (const [k, v] of Object.entries(map)) {
    if (k.endsWith('/') ? spec.startsWith(k) : spec === k) return path.posix.normalize(v.replace(/^\.\//, '') + (k.endsWith('/') ? spec.slice(k.length) : ''));
  }
  if (!spec.startsWith('.')) return null;
  return path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
};
const seen = new Set();
const order = [];
const visit = (rel) => {
  if (!rel || seen.has(rel) || rel.includes('/dev/')) return;
  if (BUILD_ONLY_PATCH_MODULES.has(rel)) throw new Error('Runtime imports build-only source transformer: ' + rel);
  const abs = path.join(BUILD, rel);
  if (!fs.existsSync(abs)) return;
  seen.add(rel);
  const original = rel.startsWith('patches/splatoon3/') ? path.join(PATCH_ROOT, rel.slice('patches/splatoon3/'.length)) : rel.startsWith('patches/local-quality/') ? path.join(QUALITY_ROOT, rel.slice('patches/local-quality/'.length)) : rel.startsWith('patches/reliability/') ? path.join(RELIABILITY_ROOT, rel.slice('patches/reliability/'.length)) : rel.startsWith('patches/network-replication/') ? path.join(NETWORK_ROOT, rel.slice('patches/network-replication/'.length)) : rel.startsWith('patches/practice-range/') ? path.join(RANGE_ROOT, rel.slice('patches/practice-range/'.length)) : path.join(SRC, rel);
  // The registry is a bundle of weapon families. Discover dependencies from
  // its emitted imports, not its pre-bundle source imports: the family files
  // do not ship separately and would hide their shared kit.mjs dependency.
  const emittedRegistry = !unminified && (rel === 'patches/splatoon3/runtime/weapon-models/registry.mjs' || rel.startsWith('patches/native-stages/runtime/'));
  let specs = !emittedRegistry && dependencySpecs.get(rel);
  if(!specs) {
    const s = emittedRegistry ? fs.readFileSync(abs,'utf8')
      : fs.existsSync(original) ? composeSource(rel,fs.readFileSync(original,'utf8')) : fs.readFileSync(abs,'utf8');
    if(emittedRegistry) specs=staticEsModuleImports(s);
    else {
      specs=[];
      for(const m of s.matchAll(/(?:^|[;\n}])\s*(?:import|export)\s+(?:[\w*{}\s,$]+\s+from\s+)?['"]([^'"]+)['"]/g)) specs.push(m[1]);
      for(const m of s.matchAll(/(?:loadModule|import)\(\s*['"]([^'"]+\.js)['"]/g)) specs.push(m[1]);
    }
  }
  for (const sp of specs) visit(resolve(rel, sp));
  order.push(rel);
};
visit('src/main.js');
visit('patches/splatoon3/bootstrap.mjs');
// Source-composed audio imports may arrive through layered adapters. Pin these
// tiny live helpers in the immutable offline module graph, not extra HTML hints.
visit('patches/splatoon3/runtime/audio/combat-hit-classifier.mjs');
visit('patches/splatoon3/runtime/audio/blaster-hit.mjs');
visit('patches/splatoon3/runtime/audio/music-preload-owner.mjs');
// Worker modules have no main-thread static importer, but must retain their
// own immutable offline dependencies. The source payload stays outside it.
visit('patches/native-stages/runtime/native-world.mjs');
visit('patches/native-stages/runtime/source-worker.mjs');
visit('patches/splatoon3/runtime/audio/reverb-worker.mjs');
visit('patches/splatoon3/runtime/audio/grain-worker.mjs');
visit('patches/splatoon3/runtime/audio/pitch-preserving-charge-worker.mjs');
// #61's accepted startup baseline preloaded 145 modules (131 core + 14 range).
// Later workstreams add these runtime dependencies to the static graph. Keep
// them in the immutable revision + Service Worker precache, but let their
// importing modules request them instead of adding new eager preload
// requests to the critical HTML. Browser startup/offline CI validates the
// resulting dependency fetch path and timing.
const deferredIntegrationPreloads = new Set([
  // Optional builder packs remain revisioned/offline-precached, never HTML preload hints.
  'src/world/props.js',
  'src/world/stages/index.js',
  'src/world/props-marina-vessels.js',
  'src/world/props-marina-dock.js',
  'src/world/stages/cargo/props.js',
  'patches/splatoon3/runtime/audio/grain-texture.mjs',
  'patches/splatoon3/runtime/audio/grain-prewarm.mjs',
  'patches/splatoon3/runtime/audio/grain-worker.mjs',
  'patches/splatoon3/runtime/audio/music-preload-owner.mjs',
  // User-selected Splat Charger onset WSOLA: precache both modules without an eager preload.
  'patches/splatoon3/runtime/audio/pitch-preserving-charge.mjs',
  'patches/splatoon3/runtime/audio/charger-charge-clips.mjs',
  'patches/splatoon3/runtime/audio/pitch-preserving-charge-worker.mjs',
  // Reverb preparation remains an ordinary module/Worker fetch, with immutable offline coverage.
  'patches/splatoon3/runtime/audio/reverb-impulse.mjs',
  'patches/splatoon3/runtime/audio/reverb-prewarm.mjs',
  'patches/splatoon3/runtime/audio/reverb-worker.mjs',
  'patches/native-stages/runtime/native-world.mjs',
  'patches/native-stages/runtime/source-menu.mjs',
  'patches/native-stages/runtime/stage-posters.mjs',
  'patches/native-stages/runtime/source-worker.mjs',
  // The catalogue and native ink collision solvers import this small standalone module.
  // Include it in the immutable offline graph, not as an eager startup request.
  'patches/native-stages/runtime/native-projectile-sweep.mjs',
  // ContactPolish: lazily import source animation at runtime, never a new eager HTML hint.
  'src/game/motion/source-bank.js',
  'patches/local-quality/source-motion-loader.mjs',
  'patches/local-quality/source-motion-transport.mjs',
  'src/game/motion/source-controller.js',
  'src/game/motion/retarget.js',
  'src/game/motion/locomotion-profile.js',
  'src/game/motion/gait-targets.js',
  'src/game/motion/squid-rig.js',
  'src/game/motion/root-hair.js',
  'src/game/motion/body-balance.js',
  'src/game/motion/hair-targets.js',
  'src/game/motion/cadence-control.js',
  'src/game/motion/contact-transition.js',
  'src/game/motion/run-foot-path.js',
  // PR1083 adds these 29 modules beyond main c2c938b9. Keep all static imports
  // and immutable precache entries, preserving the existing 131-core hint budget.
  'src/game/inkFlight.js',
  'patches/splatoon3/runtime/haunt.mjs',
  'patches/splatoon3/runtime/private-tracking-render.mjs',
  'patches/splatoon3/runtime/private-tracking.mjs',
  'patches/splatoon3/runtime/dry-ink.mjs',
  'patches/splatoon3/runtime/blaster-flight-paint.mjs',
  // PR1188: sourced main-weapon knockback; static import and precache retained.
  'patches/splatoon3/runtime/main-knockback.mjs',
  'patches/splatoon3/runtime/roller-vertical-paint.mjs',
  'patches/splatoon3/runtime/roller-max-paint.mjs',
  'patches/splatoon3/runtime/dualies-guide-cache.mjs',
  'patches/splatoon3/runtime/dualies-slide-paint.mjs',
  'patches/splatoon3/runtime/slosher-nearest-paint.mjs',
  'patches/splatoon3/runtime/roller-impact-paint.mjs',
  'patches/splatoon3/runtime/player-hurtbox.mjs',
  'patches/splatoon3/runtime/turf-combat.mjs',
  'patches/splatoon3/runtime/blast-occlusion.mjs',
  'src/game/inkCollision.js',
  'src/game/inkFlightRuntime.js',
  'patches/reliability/menu-takeover.mjs',
  'patches/splatoon3/runtime/battle-framing.mjs',
  'patches/splatoon3/runtime/legacy-walk-curves.mjs',
  'patches/splatoon3/runtime/normal-jump-hold.mjs',
  'patches/splatoon3/runtime/spawn-pose-motion.mjs',
  'patches/splatoon3/runtime/controller-motion.mjs',
  'patches/splatoon3/runtime/issue-five-hotfix-a.mjs',
  'patches/splatoon3/runtime/issue-five-hotfix-b.mjs',
  'patches/splatoon3/runtime/issue-five-hotfix-c.mjs',
  'patches/splatoon3/runtime/disconnect-fidelity.mjs',
  'patches/splatoon3/runtime/slosher-intermediate-paint.mjs',
  'patches/splatoon3/runtime/issue-eight-followup.mjs',
  // Update-news cards are not shown on the title screen. Their ordinary static
  // import and offline cache remain, but no extra critical-HTML fetch priority is needed.
  'src/ui/news.js',
  // #1088 remains precached but is not a new eager preload hint.
  'patches/network-replication/issue-1088-surge-presentation.mjs',
  // C30-C39 helpers keep static imports and full precache without four new eager hints.
  'patches/splatoon3/runtime/charger-sight-cache.mjs',
  'patches/splatoon3/runtime/minimap-dirty.mjs',
  'patches/splatoon3/runtime/muzzle-feedback.mjs',
  'patches/splatoon3/runtime/superjump-target-notification.mjs',

  // Data-only alternate kits remain static and offline-cached without adding
  // HTML modulepreload requests for 95 additional loadout identities.
  'patches/splatoon3/runtime/alternate-weapon-kits.mjs',
  'patches/splatoon3/runtime/alternate-weapon-kits-data.mjs',
  // Per-main-weapon models (families inlined into registry.mjs): full precache retained, no extra eager hints.
  'patches/splatoon3/runtime/weapon-models/registry.mjs',
  'patches/splatoon3/runtime/weapon-family-motion.mjs',
  'patches/splatoon3/runtime/weapon-models/kit.mjs',
  // C42: retain the new static runtime dependencies and full precache; defer their extra eager hints.
  'patches/local-quality/portrait-work.mjs',
  'patches/local-quality/grade-output-fusion.mjs',
  'patches/local-quality/runtime/audio-listener.mjs',
  'patches/splatoon3/runtime/splatling-jump-spread.mjs',
  // C40: retain the new static runtime dependencies and full precache; defer their extra eager hints.
  'patches/splatoon3/runtime/blaster-mechanism-model.mjs',
  'patches/splatoon3/runtime/blaster-mechanism.mjs',
  'patches/splatoon3/runtime/tidal-slam-gauge.mjs',
  // C41: retain the new static runtime dependencies and full precache; defer their extra eager hints.
  'patches/splatoon3/runtime/roller-fold.mjs',
  'patches/splatoon3/runtime/clothing-gear.mjs', // Static import and full precache are retained.
  // Remaining PR786 helpers keep their static-import and full-precache owners.
  'patches/local-quality/world-quality.mjs',
  'patches/splatoon3/issue-284-adapter.mjs',
  'patches/splatoon3/runtime/issue-465-blaster-startup.mjs',
  'patches/local-quality/texlib.mjs',
  // PR786 runtime helpers retain static imports and precache, without extra eager hints.
  'patches/local-quality/issue-472-adapter.mjs',
  'patches/splatoon3/issue-196-adapter.mjs',
  'patches/splatoon3/runtime/hair-cache.mjs',
  'patches/splatoon3/runtime/agent3-weapon-physics.mjs',
  'patches/splatoon3/runtime/splatling.mjs',
  'patches/splatoon3/runtime/splatling-startup-compat.mjs', // Same runner phase; static import and precache retained.
  'patches/splatoon3/runtime/weapon-gates.mjs',
  'patches/splatoon3/runtime/storm-effects.mjs',
  'patches/local-quality/aim-profile.mjs',
  'patches/local-quality/portrait-guard.mjs',
  'patches/local-quality/gyro-startup.mjs',
  'patches/local-quality/splatling-reticle.mjs',
  'patches/splatoon3/runtime/turf-finish.mjs',
  // PR536 additions follow the same preload-only deferral; all remain precached.
  'patches/local-quality/team-wipeout.mjs',
  'patches/local-quality/tenacity.mjs',
  'patches/local-quality/hud-snapshots.mjs',
  'patches/local-quality/result-continuation.mjs',
  'patches/local-quality/showcase-shadow.mjs',
  'patches/splatoon3/runtime/splatling-radius-charge.mjs',
  'patches/splatoon3/runtime/weapon-paint-inertia.mjs',
  'patches/local-quality/charger-sight.mjs',
  'patches/local-quality/first-touch-adapter.mjs',
  'patches/local-quality/gyro-permission.mjs',
  'patches/local-quality/idle-resources.mjs',
  'patches/local-quality/mobile-platform.mjs',
  'patches/local-quality/music-idle.mjs',
  'patches/local-quality/platform-audio.mjs',
  'patches/local-quality/platform-game.mjs',
  'patches/local-quality/platform-input.mjs',
  'patches/local-quality/platform-lifecycle.mjs',
  'patches/local-quality/platform-transport.mjs',
  'patches/local-quality/screen-angle.mjs',
  'patches/local-quality/touch-relayout.mjs',
  'patches/splatoon3/runtime/death-camera.mjs', // Match/death hooks stay statically imported and precached.
  'patches/splatoon3/runtime/death-card.mjs',
  'patches/splatoon3/runtime/death-blast.mjs', // Pinned DieBlastParam paint; static import and precache retained.
  'patches/splatoon3/runtime/issue-415-adapter.mjs',
  'patches/splatoon3/runtime/map-reveal.mjs',
  'patches/splatoon3/runtime/movement-physics.mjs',
  'patches/splatoon3/runtime/roller-model.mjs',
  'patches/splatoon3/runtime/roller-freefall.mjs',
  'patches/splatoon3/runtime/sub-special-fidelity.mjs',
  'patches/splatoon3/runtime/superjump.mjs',
  'patches/splatoon3/runtime/weapon-edgecases.mjs',
  // PR587 dependencies: defer only eager hints; retain the complete precache graph.
  'patches/splatoon3/runtime/weapons-fidelity.mjs',
  // #1040 pose capture runs inside fixed simulation ticks; retain its static imports and full precache.
  'patches/splatoon3/runtime/actor-motion.mjs',
  'patches/splatoon3/runtime/weapons-collision.mjs',
  'patches/splatoon3/runtime/weapons-charger-flight.mjs',
  // PR868 combat and Actor rules; the importing runtime still requests these dependencies.
  'patches/splatoon3/runtime/final-damage.mjs',
  'patches/splatoon3/runtime/swim-stealth.mjs',
  'patches/splatoon3/runtime/respawn-lifecycle.mjs',
  'patches/splatoon3/runtime/damage-timing.mjs',
  'patches/splatoon3/runtime/charger-surface.mjs',
  'patches/splatoon3/runtime/contact-recovery.mjs',
  'patches/splatoon3/runtime/projectile-collision.mjs',
  'patches/splatoon3/runtime/sub-ready.mjs',
  'patches/splatoon3/runtime/storm-power.mjs',
  'patches/splatoon3/runtime/conditional-gear.mjs',
  'patches/splatoon3/runtime/flow-effects.mjs',
  'patches/splatoon3/runtime/sub-resistance.mjs',
  // Kit simulation, replication and metadata retain their static imports and precache entries.
  'patches/splatoon3/runtime/kit-trizooka.mjs',
  'patches/splatoon3/runtime/trizooka-collision.mjs',
  'patches/splatoon3/runtime/kit-subs.mjs',
  'patches/splatoon3/runtime/bomb-models.mjs', // Per-sub bomb models; presentation only.
  'patches/splatoon3/runtime/sub-models.mjs', // Other S3 sub models (bomb-models, all-subs, kit-support); presentation only.
  'patches/splatoon3/runtime/special-models.mjs', // S3 special models; presentation only.
  'patches/splatoon3/runtime/special-presentation.mjs', // Special devices, deployed objects and rounds; presentation only.
  'patches/splatoon3/runtime/kit-composition.mjs',
  'patches/splatoon3/runtime/kit-ink-vac.mjs',
  'patches/splatoon3/runtime/kit-network.mjs',
  'patches/splatoon3/runtime/kit-defense.mjs',
  'patches/splatoon3/runtime/kit-big-bubbler.mjs',
  // Match/result presentation and renderer support need no additional eager HTML hints.
  'patches/splatoon3/issue-460-marker.mjs',
  'patches/splatoon3/issue-460-gauge.mjs',
  'patches/splatoon3/runtime/results-scoring.mjs',
  'patches/splatoon3/runtime/combat-info.mjs',
  'patches/local-quality/depth-cache.mjs',
  'patches/local-quality/resource-budget.mjs',
  'patches/local-quality/gtao-budget.mjs',
  'patches/local-quality/motion-kernel.mjs',
  'patches/local-quality/match-load-shader-warm.mjs',
  'patches/local-quality/native-draw-runs.mjs',
  'patches/local-quality/two-pass-programs.mjs',
  'patches/local-quality/program-order.mjs',
  'patches/local-quality/deferred-programs.mjs',
]);
// Optional Vite-built account UI (vite build / npm run build:prod). It enters the revisioned tree and the
// Service Worker's integrity-checked asset list, but not the precache or the module preload hints.
const accountBundle = process.env.INKWAVE_ACCOUNT_BUILD ? stageAccountBundle(BUILD, path.resolve(process.env.INKWAVE_ACCOUNT_BUILD)) : null;
// Apply loading instrumentation first, so hint selection measures final bytes.
// All modules in order still enter the complete offline dependency graph.
const loadingPlan = prepareLoading(BUILD, order, {
  diagnosticUnminified: unminified,
  // main's production compaction reduces startup JS and the complete immutable
  // precache; diagnostic builds keep the unminified startup runtime.
  compactRuntime: source => {
    if (unminified) return source;
    const compiled = esbuild.transformSync(source, { loader: 'js', format: 'esm', minify: true, charset: 'utf8',
      legalComments: 'inline', sourcefile: 'patches/loading-cache/runtime/startup.mjs' }).code;
    return compactEsm(compiled, 'patches/loading-cache/runtime/startup.mjs');
  },
});
const loadingHTML0 = fs.readFileSync(path.join(BUILD, 'index.html'), 'utf8');
const isRange = file => file.startsWith('patches/practice-range/');
const bytes = file => fs.statSync(path.join(BUILD, file)).size;
// Reserve the startup entry and all existing range hints before choosing core
// hints in deterministic graph order. Omitted hints keep their static imports.
let initialHintBytes = bytes('patches/loading-cache/runtime/startup.mjs') +
  order.filter(file => isRange(file) && !deferredIntegrationPreloads.has(file)).reduce((sum, file) => sum + bytes(file), 0);
let corePreloadCount = 0;
const preloadOrder = order.filter((file) => {
  if (deferredIntegrationPreloads.has(file)) return false;
  if (isRange(file)) return true;
  const size = bytes(file);
  if (corePreloadCount >= 131 || initialHintBytes + size > INITIAL_JS_BUDGET_BYTES) return false;
  corePreloadCount++; initialHintBytes += size;
  return true;
});
const preload = preloadOrder.map((file) => `<link rel="modulepreload" href="./${file}">`).join('\n');
const loadingHTML1 = loadingHTML0.replace('</head>', `<!-- build: module graph preloaded (${preloadOrder.length} modules) -->\n${preload}\n</head>`);
if (loadingHTML1 === loadingHTML0) throw new Error('INKWAVE build: missing </head> in index.html');
const loadingHTML = injectAccountEntry(loadingHTML1, accountBundle);
fs.writeFileSync(path.join(BUILD, 'index.html'), loadingHTML);
fs.writeFileSync(path.join(BUILD, '.nojekyll'), '');
// Give the entire module/asset tree an immutable URL. A cached old module must
// never import a newer profile or dependency after the next OSS update.
const versionFiles = walk(BUILD);
const revision = sha256(JSON.stringify([...versionFiles].sort().map(file => { const rel=path.relative(BUILD,file); return [rel,loadingPlan.assets[rel.split(path.sep).join('/')]?.[1] ?? sha256(fs.readFileSync(file))]; })));
for (const file of versionFiles) {
  const rel = path.relative(BUILD,file);
  if (rel === 'index.html' || rel === '.nojekyll' || rel === 'sw.js') continue;
  const dst = path.join(BUILD,'_versions',revision,rel); fs.mkdirSync(path.dirname(dst),{recursive:true}); fs.copyFileSync(file,dst);
}
const volumePackaging=dedupeVersionedVolumeAssets(BUILD,revision);
// Place base after the encoding declaration and before the import map so all
// relative imports, preload hints, stylesheet URLs and runtime fetches resolve
// within the same revision. Keep charset at the start of head: the CSP guard
// must not push it beyond HTML's 1024-byte encoding prescan.
const htmlWithBase = loadingHTML.replace(/(<head>\s*<meta charset="utf-8">)/,
  `$1\n<base href="./_versions/${revision}/">`);
if (htmlWithBase === loadingHTML) throw new Error('INKWAVE build: missing leading UTF-8 declaration');
// CSP hashes the final inline boot scripts after <base> insertion; no unsafe-inline.
const securedHtml = protectGameHtml(htmlWithBase);
fs.writeFileSync(path.join(BUILD,'index.html'), securedHtml.html);
// Keep the canonical loading-cache startup for the regular page and the
// gallery's legacy play URL. Startup imports the optional pack installer;
// the static shell and its offline recovery never depend on that pack.
if (fs.existsSync(path.join(BUILD,'local-hair','gallery.html'))) {
  fs.writeFileSync(path.join(BUILD,'hair-game.html'), securedHtml.html);
  const gallery = `./_versions/${revision}/local-hair/gallery.html`;
  fs.writeFileSync(path.join(BUILD,'hair-lab.html'), `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${gallery}"><a href="${gallery}">INKWAVE Hair Lab</a>\n`);
}
const loadingSummary = finalizeLoadingWorker(BUILD, revision, loadingPlan,
  source => unminified ? source : compactLoadingWorkerTemplate(source, esbuild.transformSync));
const identity = writeBuildIdentity(SRC, BUILD, PATCH_ROOT, { esbuild:esbuild?.version ?? null, optimization:unminified ? 'none-offline' : 'esbuild-minify', revision, script:sha256(fs.readFileSync(new URL(import.meta.url))), touchLayout:touchLayoutIdentity(), reliability:reliabilityIdentity(), quality:qualityIdentity(), network:networkIdentity(), range:rangeIdentity(), loadingCache:{ source:loadingIdentity(), ...loadingSummary } });
// Include the independent editor in exact-source verification, not only artifact hashing.
for (const [file, hash] of Object.entries(identity.build.touchLayout)) identity.files['touch-layout/' + file] = hash;
for (const [file, hash] of Object.entries(identity.build.reliability)) identity.files['reliability/' + file] = hash;
for (const [file, hash] of Object.entries(identity.build.quality)) identity.files['local-quality/' + file] = hash;
for (const [file, hash] of Object.entries(identity.build.network)) identity.files['network-replication/' + file] = hash;
for (const [file, hash] of Object.entries(identity.build.range)) identity.files['practice-range/' + file] = hash;
for (const [file, hash] of Object.entries(identity.build.loadingCache.source)) identity.files['loading-cache/' + file] = hash;
// Direct script helpers also control composition, packaging and worker output.
// Include them in the same input hash and committed-source checks as overlays.
for (const file of ['inkwave-source-composition.mjs', 'lib/inkwave-build-only-modules.mjs', 'lib/inkwave-module-imports.mjs', 'lib/inkwave-reviewed-audio-orphan.mjs', 'lib/inkwave-worker-compaction.mjs', 'lib/inkwave-source-compaction.mjs', 'lib/inkwave-stage-assets.mjs', 'lib/inkwave-lossless-lightmap.mjs', 'lib/inkwave-lightmap-index.mjs', 'lib/inkwave-audio-manifest.mjs', 'lib/inkwave-volume-packaging.mjs', 'lib/inkwave-volume-transport.mjs', 'lib/inkwave-source-motion-transport.mjs', 'lib/inkwave-account-bundle.mjs', 'lib/inkwave-client-csp.mjs', 'lib/inkwave-browser-policy.mjs', 'lib/inkwave-network-source-coverage.mjs']) {
  identity.files['build-script/' + file] = sha256(fs.readFileSync(new URL(file, import.meta.url)));
}
for (const [file, hash] of Object.entries(nativeSourceIdentity)) identity.files['native-stages/' + file] = hash;
identity.build.nativeStages = nativePrepared?.config || null;
identity.build.volumePackaging=volumePackaging;
identity.files['build-script/lib/inkwave-native-stages.mjs'] = sha256(fs.readFileSync(new URL('lib/inkwave-native-stages.mjs', import.meta.url)));
// Decides which prebuilt payloads are admitted and copied.
identity.files['build-script/lib/inkwave-native-prebuilt.mjs'] = sha256(fs.readFileSync(new URL('lib/inkwave-native-prebuilt.mjs', import.meta.url)));
identity.files['build-script/lib/inkwave-turf-precompute.mjs'] = sha256(fs.readFileSync(new URL('lib/inkwave-turf-precompute.mjs', import.meta.url)));
identity.files['build-script/lib/inkwave-visual-detail-islands.mjs'] = sha256(fs.readFileSync(new URL('lib/inkwave-visual-detail-islands.mjs', import.meta.url)));
// These inputs authorize the visual sidepack only; don't change the native
// runtime or multiplayer fingerprint and don't ship the offline tools.
const visualTools = ['visual-detail-island-analysis.mjs', 'precompute-visual-detail-islands.mjs'];
const visualPlans = path.join(NATIVE_ROOT, 'tools', 'visual-detail-islands');
if (fs.existsSync(visualPlans)) for (const entry of fs.readdirSync(visualPlans, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
  if (entry.isFile() && /^[a-z0-9-]+\.json$/.test(entry.name)) visualTools.push('visual-detail-islands/' + entry.name);
}
for (const file of visualTools) {
  identity.files['native-stages/tools/' + file] = sha256(fs.readFileSync(path.join(NATIVE_ROOT, 'tools', file)));
}
if (accountBundle) identity.build.account = accountBundle;
assertNetworkArtifactSourceBinding(identity);
identity.inputHash = sha256(JSON.stringify(identity.files));
fs.writeFileSync(path.join(BUILD, 'inkwave-build.json'), JSON.stringify(identity, null, 2) + '\n');
copyLocalNativeAssets(BUILD, nativePrepared);
const prebuiltCopy = copyPrebuiltNativeAssets(BUILD, nativePrepared);
if (prebuiltCopy) console.log(`native prebuilt: ${prebuiltCopy.stages} stages, ${prebuiltCopy.files} files, ${(prebuiltCopy.bytes/1048576).toFixed(1)} MiB outside the revision`);
fs.rmSync(OUT, { recursive: true, force: true });
fs.renameSync(BUILD, OUT);
console.log(`patch: splatoon3+quality+range · build ${identity.contentHash.slice(0, 12)}`);

console.log(`JS transforms (excludes replaced Three inputs): ${kb(rawJs)} → ${kb(minJs)}  ${reportGzip ? `(gzip ${kb(gzRaw)} → ${kb(gzMin)})` : '(gzip diagnostics disabled; set INKWAVE_BUILD_REPORT_GZIP=1)'}`);
console.log(`CSS: ${kb(rawCss)} → ${kb(minCss)}`);
const cachedLiteralBytesSaved = loadingPlan.precache.reduce((sum, file) => sum + (compactedLiteralBytesByFile.get(file) || 0), 0);
console.log(`repeated module strings: saved ${compactedLiteralBytes} bytes total, ${cachedLiteralBytesSaved} in the offline precache`);
console.log(`modulepreload: ${preloadOrder.length} modules (${order.length - preloadOrder.length} deferred, all precached)`);
console.log(`lossless lightmaps: ${losslessLightmapSavings} bytes saved with identical decoded pixels`);
