import test from 'node:test';
import { PRECACHE_BUDGET_BYTES, WORKER_BUDGET_BYTES } from '../../patches/loading-cache/adapter.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { networkIdentity } from '../../patches/network-replication/adapter.mjs';
import { qualityIdentity } from '../../patches/local-quality/adapter.mjs';
import { parse } from '../../patches/loading-cache/vendor/acorn.mjs';
import { BUILD_ONLY_PATCH_MODULES } from '../lib/inkwave-build-only-modules.mjs';
import { staticEsModuleImports } from '../lib/inkwave-module-imports.mjs';
import { decodePrecacheEntries } from '../lib/inkwave-cache-manifest.mjs';
import { World } from '../../patches/loading-cache/tests/worker-fixture.mjs';
import { decodeGrayLightmap } from '../lib/inkwave-lossless-lightmap.mjs';

const root = new URL('../../', import.meta.url);
const composer = 'patches/local-quality/composer-target-adapter.mjs';
const composerFormat = 'patches/local-quality/composer-format-adapter.mjs';
const runtimeHelpers = [
  'patches/splatoon3/issue-196-adapter.mjs',
  'patches/splatoon3/issue-284-adapter.mjs',
  'patches/splatoon3/runtime/issue-415-adapter.mjs',
  'patches/local-quality/first-touch-adapter.mjs',
  'patches/local-quality/issue-472-adapter.mjs',
  'patches/local-quality/touch-relayout.mjs',
];

// Explicit auxiliary exports are used by source composition/tests only.
// Never infer this from '*-adapter' names: the emitted graph audit below must
// still reject every static/dynamic runtime reference to an excluded module.
const auditedBuildExports = new Map([
  ['patches/local-quality/title-demo-budget-adapter.mjs', ['releaseTitleDemoBudget', 'prepareTitleDemoFrame', 'holdTitleDemoFrame']],
  ['patches/local-quality/character-visual-stability-adapter.mjs', ['orderedCharacterSmoothsteps']],
  ['patches/local-quality/fx-shader-stability-adapter.mjs', ['fxShaderStabilityTargets']],
  ['patches/local-quality/ordered-shader-smoothstep.mjs', ['orderedShaderSmoothsteps', 'orderedVariableSmoothstep']],
  ['patches/local-quality/queue-ui-audio-20261030-adapter.mjs', ['UI_AUDIO_CHANGES']],
  ['patches/local-quality/queue-render-20261030-adapter.mjs', ['renderQueueTargets']],
  ['patches/local-quality/landscape-online-adapter.mjs', ['LANDSCAPE_ONLINE_CSS']],
  ['patches/local-quality/queue-visual-continuation-20261029-adapter.mjs', ['visualContinuationTargets']],
  ['patches/local-quality/queue-remaining-world-20261026-adapter.mjs', ['WORLD_DIRECT_PATHS', 'WORLD_REMAINING_PATHS']],
  ['patches/local-quality/queue-historical-source-motion-20261026-adapter.mjs', ['restoreHistoricalSourceMotion20261026']],
  ['patches/local-quality/static-menu-adapter.mjs', ['deferPrimaryWeaponIcon']],
  ['patches/local-quality/ink-volume/vtf.mjs', ['decodeVTF']],
  // Build-time only: the policy source string spliced into main.js and its default.
  ['patches/local-quality/render-first-adapter.mjs', ['RENDER_FIRST_AUTO_SOURCE', 'RENDER_FIRST_AUTO_DEFAULT']],
  ['patches/local-quality/early-flush-adapter.mjs', ['EARLY_FLUSH_DEFAULT']],
  ['patches/local-quality/ink-volume/mesh.mjs', ['VOLUME_SHAPE', 'buildInkMesh']],
  ['patches/local-quality/audio-listener-adapter.mjs', ['AUDIO_LISTENER_SOURCE']],
  ['patches/local-quality/finish-tape-adapter.mjs', ['replaceOnceFinish']],
  ['patches/local-quality/loading-screen-adapter.mjs', ['zevantWordmark']],
  ['patches/local-quality/zevant-logo.mjs', ['LOGO_VIEWBOX', 'zevantLogoArt', 'LOGO_MASK', 'zevantLogoSVG', 'LOGO_CSS']],
  ['patches/local-quality/ui-fonts-adapter.mjs', ['UI_FONT_RANGE', 'frontUiFonts']],
  ['patches/local-quality/weapon-icons-adapter.mjs', ['WEAPON_CLASS_ICONS']],
  ['patches/local-quality/squid-art.mjs', ['SQUID_BODY', 'SQUID_BADGE', 'SQUID_DETAIL', 'SQUID_PICTURE', 'OCTOPUS_BODY', 'OCTOPUS_DETAIL', 'OCTOPUS_PICTURE', 'adaptSwimmerMenus']],
  ['patches/local-quality/showcase-stance-adapter.mjs', ['SHOWCASE_STANCES', 'SHOWCASE_STANCE_BLEND']],
  ['patches/local-quality/match-ui-adapter.mjs', ['MATCH_UI_CSS', 'MATCH_HUD_CSS']],
  ['patches/local-quality/hud-authority-adapter.mjs', ['SPECIAL_SEGMENTS', 'TOOTH_PITCH_DEG', 'GAUGE_GEN', 'specialGaugeSVG', 'touchRingSVG']],
  ['patches/local-quality/issue-190-adapter.mjs', ['MIP_POLICY', 'shouldRebuildMipmaps', 'replaceOnce']],
  ['patches/local-quality/issue-418-adapter.mjs', ['replaceExact', 'replaceOnce']],
  ['patches/local-quality/issue-461-sfx-mute.mjs', ['REQUIRED_WIRING', 'ISSUE_461_AUDIO_REL']],
  ['patches/local-quality/issue-480-camera-shake-fidelity.mjs', ['REQUIRED_WIRING', 'ISSUE_480_CAMERA_RIG', 'ISSUE_480_SCREENFX', 'ISSUE_480_MENUS']],
  ['patches/local-quality/medal-adapter.mjs', ['replaceOnce', 'S3_AWARDS', 'S3_PRIORITY_RANKS', 'S3_AWARD_ORDER']],
  ['patches/local-quality/minimap-resource-adapter.mjs', ['replaceOnceMinimap']],
  ['patches/local-quality/showcase-alpha-adapter.mjs', ['selectShowcaseAlphaTarget']],
  ['patches/local-quality/team-special-signal-adapter.mjs', []],
  ['patches/local-quality/texlib-adapter.mjs', ['replaceOnceTexlib']],
  ['patches/reliability/map-look.mjs', []],
  ['patches/splatoon3/assist-presentation-adapter.mjs', ['ASSIST_PRESENTATION_CONNECTIONS']],
  ['patches/splatoon3/issue-405-adapter.mjs', ['replaceOnce']],
  ['patches/splatoon3/issue-427-adapter.mjs', ['replaceOnce']],
  ['patches/splatoon3/issue-435-adapter.mjs', ['SLOSHER_EMERGE_REL', 'SLOSHER_EMERGE_ANCHOR', 'SLOSHER_EMERGE_REPLACEMENT']],
  ['patches/splatoon3/issue-460-adapter.mjs', ['replaceOnce']],
  ['patches/splatoon3/issue-477-adapter.mjs', ['DUALIES_STARTUP_FRAMES', 'DUALIES_STARTUP_SECONDS', 'DUALIES_ROLL_FRAMES', 'DUALIES_ROLL_SECONDS', 'DUALIES_LOCK_FRAMES', 'DUALIES_LOCK_SECONDS', 'DUALIES_POST_ROLL_FIRE_GATE_FRAMES', 'DUALIES_POST_ROLL_FIRE_GATE_SECONDS', 'PHYSICAL_NINTENDO_ANGLES_UNMEASURED', 'replaceOnce']],
  ['patches/splatoon3/issue-479-adapter.mjs', ['replaceOnce']],
  ['patches/splatoon3/issue-481-adapter.mjs', ['replaceOnce', 'calculateFlowSplatPoints']],
  ['patches/splatoon3/issue-482-adapter.mjs', ['replaceOnce']],
  ['patches/splatoon3/issue-483-adapter.mjs', ['replaceOnce483', 'ISSUE_483_REL', 'ISSUE_483_HEADER', 'ISSUE_483_RIG_ANCHOR', 'ISSUE_483_RIG_TAIL_ANCHOR', 'ISSUE_483_TIER_ANCHOR', 'ISSUE_483_QUALITY_ANCHOR', 'ISSUE_483_DISPOSE_ANCHOR', 'ISSUE_483_GEO_REL', 'ISSUE_483_GEO_ANCHOR', 'ISSUE_483_GEO_APPEND']],
  ['patches/splatoon3/issue-484-adapter.mjs', ['replaceOnce']],
]);

test('every terminal quality composer dependency is bound to the build input identity', () => {
  const text = fs.readFileSync(new URL('scripts/inkwave-source-composition.mjs', root), 'utf8');
  const ast = parse(text, { ecmaVersion: 'latest', sourceType: 'module' });
  const dependencies = ast.body.filter(n => n.type === 'ImportDeclaration')
    .map(n => n.source.value).filter(spec => spec.startsWith('../patches/local-quality/'))
    .map(spec => spec.slice('../patches/local-quality/'.length));
  assert(dependencies.length > 0);
  const identity = qualityIdentity();
  for (const file of dependencies) {
    const bytes = fs.readFileSync(new URL('patches/local-quality/' + file, root));
    assert.equal(identity[file], crypto.createHash('sha256').update(bytes).digest('hex'),
      'Terminal composition must invalidate the build when this dependency changes: ' + file);
  }
});

test('excluded modules have audited build-only exports; mixed runtime adapters remain shipped', () => {
  assert(BUILD_ONLY_PATCH_MODULES.size > 0);
  for (const file of BUILD_ONLY_PATCH_MODULES) {
    const source = fs.readFileSync(new URL(file, root), 'utf8');
    const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    const exports = ast.body.filter(n => n.type.startsWith('Export')).flatMap(n =>
      n.declaration?.id?.name || n.declaration?.declarations?.map(d => d.id.name) || n.specifiers?.map(s => s.exported.name) || '?');
    assert(exports.length > 0, file);
    const expected = file === composer ? ['createLazyComposerTarget', 'adaptComposerTarget', 'revertComposerTarget']
      : file === composerFormat ? ['composerGradeKeepsPackedTargetNonnegative', 'selectComposerTargetFormat', 'configureComposerColorTargets']
      : file === 'patches/local-quality/lobby-quality-adapter.mjs' ? ['patchLobbySetShowcase'] : (auditedBuildExports.get(file) || []);
    assert(exports.every(name => /^adapt[A-Z]/.test(name) || expected.includes(name)),
      `New runtime export requires removing ${file} from the build-only list: ${exports}`);
  }
  for (const file of auditedBuildExports.keys()) assert(BUILD_ONLY_PATCH_MODULES.has(file), file);
  for (const file of runtimeHelpers) assert(!BUILD_ONLY_PATCH_MODULES.has(file), file);
});

const extractedTransforms = [
  ['patches/local-quality/first-touch-adapter.mjs', 'patches/local-quality/first-touch-source-adapter.mjs', 'adaptFirstTouch', ['isMobilePointer', 'adoptCanvasTouch', 'continueCanvasTouch']],
  ['patches/local-quality/touch-relayout.mjs', 'patches/local-quality/touch-relayout-adapter.mjs', 'adaptTouchRelayout', ['physicalOrientation', 'createTouchRelayout']],
  ['patches/local-quality/issue-472-adapter.mjs', 'patches/local-quality/lobby-quality-adapter.mjs', 'patchLobbySetShowcase', ['ISSUE_472_ROOT', 'ISSUE_472_BASELINE', 'LOBBY_SHADOW_INTERVAL_LOW', 'isTouchMobile', 'resolveLobbyQualityName', 'lobbyShadowDue']],
  ['patches/splatoon3/runtime/issue-415-adapter.mjs', 'patches/splatoon3/enemy-ink-recovery-adapter.mjs', 'adaptIssue415', ['resetEnemyInkRecovery']],
];

test('runtime helper URLs retain their exports without carrying build-time source transforms', async () => {
  const quality = qualityIdentity();
  for (const [runtime, transformer, transformName, runtimeExports] of extractedTransforms) {
    assert(!BUILD_ONLY_PATCH_MODULES.has(runtime), runtime);
    assert(BUILD_ONLY_PATCH_MODULES.has(transformer), transformer);
    const mod = await import(new URL(runtime, root));
    assert.deepEqual(Object.keys(mod).sort(), [...runtimeExports].sort(), runtime);
    assert.equal(typeof (await import(new URL(transformer, root)))[transformName], 'function');
    const source = fs.readFileSync(new URL(runtime, root), 'utf8');
    const tokens = [];
    parse(source, { ecmaVersion: 'latest', sourceType: 'module', onToken: tokens });
    assert(!tokens.some(token => token.type.label === 'name' && token.value === transformName),
      'runtime must not import/re-export its build-time transform: ' + runtime);
    if (transformer.startsWith('patches/local-quality/')) {
      const relative = transformer.slice('patches/local-quality/'.length);
      const hash = crypto.createHash('sha256').update(fs.readFileSync(new URL(transformer, root))).digest('hex');
      assert.equal(quality[relative], hash, transformer);
    }
  }
});

test('minified static ESM imports are found without whitespace and with re-exports', () => {
  const compact = 'import{Pieces as P}from"./kit.mjs";export{THING}from"../catalog.mjs";export*from"../../common.mjs";';
  assert.deepEqual(staticEsModuleImports(compact), ['./kit.mjs', '../catalog.mjs', '../../common.mjs']);
  assert.deepEqual(staticEsModuleImports('const a = { name: "import fake from \\"nothing\\"" };'), []);
});

const site = process.env.INKWAVE_BUILT_SITE && path.resolve(process.env.INKWAVE_BUILT_SITE);
test('emitted lossless lightmaps preserve every pixel while reducing the offline snapshot', { skip: !site }, () => {
  const files = [
    'inkwave-public/assets/lightmaps/halyard.png',
    'inkwave-public/assets/lightmaps/kelpline.png',
    'inkwave-public/assets/lightmaps/tidewater.png',
    'inkwave-public/assets/lightmaps/cargo.png',
    'patches/practice-range/assets/lightmaps/range.png',
  ];
  let saved = 0;
  for (const file of files) {
    const source = fs.readFileSync(new URL(file, root));
    const emitted = fs.readFileSync(path.join(site, 'assets/lightmaps', path.basename(file)));
    const before = decodeGrayLightmap(source), after = decodeGrayLightmap(emitted);
    assert.equal(after.width, before.width, file + ': width');
    assert.equal(after.height, before.height, file + ': height');
    assert(after.ihdr.equals(before.ihdr), file + ': image metadata');
    assert(after.pixels.equals(before.pixels), file + ': every decoded pixel');
    assert(emitted.length <= source.length, file + ': emitted encoding never grows');
    saved += source.length - emitted.length;
  }
  assert(saved > 100 * 1024, 'the complete offline lightmap catalogue remains losslessly compacted');
});
test('ESM minification preserves the emitted module export interface', {skip:!site}, () => {
  const identity=JSON.parse(fs.readFileSync(path.join(site,'inkwave-build.json')));
  const roots={upstream:'inkwave-public',patch:'patches/splatoon3','touch-layout':'patches/touch-layout',reliability:'patches/reliability','local-quality':'patches/local-quality','network-replication':'patches/network-replication','practice-range':'patches/practice-range','native-stages':'patches/native-stages','loading-cache':'patches/loading-cache'};
  const exports=source=>parse(source,{ecmaVersion:'latest',sourceType:'module'}).body.flatMap(n=>{
    if(n.type==='ExportDefaultDeclaration')return['default'];
    if(n.type==='ExportAllDeclaration')return['*:'+n.source.value];
    if(n.type!=='ExportNamedDeclaration')return[];
    if(n.declaration)return n.declaration.type==='VariableDeclaration'?n.declaration.declarations.map(d=>d.id.name):[n.declaration.id.name];
    return n.specifiers.map(s=>s.exported.name||s.exported.value);
  }).sort();
  let checked=0;
  for(const key of Object.keys(identity.files)){
    const slash=key.indexOf('/'),namespace=key.slice(0,slash),rel=key.slice(slash+1);
    if(!roots[namespace]||!rel.endsWith('.mjs'))continue;
    const emitted=namespace==='upstream'?rel:roots[namespace]+'/'+rel;
    if(!fs.existsSync(path.join(site,emitted)))continue;
    assert.deepEqual(exports(fs.readFileSync(path.join(site,emitted),'utf8')),exports(fs.readFileSync(new URL(roots[namespace]+'/'+rel,root),'utf8')),key);checked++;
  }
  assert(checked>100);
});
test('network identity contains only exact paths owned by its namespace', () => {
  const files = networkIdentity();
  assert(Object.hasOwn(files, 'dodge-clock-adapter.mjs'));
  for (const [file, expected] of Object.entries(files)) {
    assert(!path.posix.isAbsolute(file) && !file.split('/').some(part => part === '..' || part === '.'), file);
    const bytes = fs.readFileSync(new URL('patches/network-replication/' + file, root));
    assert.equal(expected, crypto.createHash('sha256').update(bytes).digest('hex'), file);
  }
});

test('emitted identity binds every input to one canonical tracked path including S3 dodge dependencies', { skip: !site }, () => {
  const identity = JSON.parse(fs.readFileSync(path.join(site, 'inkwave-build.json')));
  const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  const roots = { upstream: 'inkwave-public', patch: 'patches/splatoon3',
    'touch-layout': 'patches/touch-layout', reliability: 'patches/reliability',
    'local-quality': 'patches/local-quality', 'network-replication': 'patches/network-replication',
    'practice-range': 'patches/practice-range', 'native-stages': 'patches/native-stages', 'loading-cache': 'patches/loading-cache', 'build-script': 'scripts' };
  const tracked = new Map(execFileSync('git', ['ls-tree', '-r', '-z', 'HEAD'], { cwd: fileURLToPath(root), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
    .split('\0').filter(Boolean).map(row => { const [meta, file] = row.split('\t'); return [file, meta.split(' ')[2]]; }));
  const mapped = [];
  for (const [key, expected] of Object.entries(identity.files)) {
    assert(!key.split('/').some(part => part === '..' || part === '.' || part === ''), key);
    const slash = key.indexOf('/'), namespace = key.slice(0, slash);
    assert(Object.hasOwn(roots, namespace), key);
    const file = roots[namespace] + '/' + key.slice(slash + 1);
    assert(tracked.has(file), 'untracked build input: ' + file);
    assert.equal(expected, hash(fs.readFileSync(new URL(file, root))), key);
    mapped.push(file);
  }
  assert.equal(new Set(mapped).size, mapped.length, 'each source has one canonical identity key');
  const blobs = execFileSync('git', ['hash-object', '--', ...mapped], { cwd: fileURLToPath(root), encoding: 'utf8' }).trim().split('\n');
  mapped.forEach((file, i) => assert.equal(blobs[i], tracked.get(file), 'exact commit input: ' + file));
  for (const file of ['remote-dodge-clock.mjs', 'dualies-motion.mjs']) {
    const key = 'patch/runtime/' + file;
    assert.equal(identity.files[key], hash(fs.readFileSync(new URL('patches/splatoon3/runtime/' + file, root))), key);
  }
  assert.equal(identity.inputHash, hash(JSON.stringify(identity.files)));
});

test('emitted gameplay profile preserves all JSON values without shipping indentation', { skip: !site }, () => {
  const source = fs.readFileSync(new URL('patches/splatoon3/profile.json', root), 'utf8');
  const emitted = fs.readFileSync(path.join(site, 'patches/splatoon3/profile.json'), 'utf8');
  assert.deepEqual(JSON.parse(emitted), JSON.parse(source));
  assert.equal(emitted, JSON.stringify(JSON.parse(source)));
  assert(Buffer.byteLength(emitted) < Buffer.byteLength(source));
});

test('emitted worker keeps the complete runtime graph, installs, and replays verified offline bytes', { skip: !site }, async () => {
  const identity = JSON.parse(fs.readFileSync(path.join(site, 'inkwave-build.json')));
  const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  assert.equal(identity.inputHash, hash(JSON.stringify(identity.files)));
  for (const file of ['inkwave-source-composition.mjs', 'lib/inkwave-build-only-modules.mjs', 'lib/inkwave-worker-compaction.mjs', 'lib/inkwave-source-compaction.mjs', 'lib/inkwave-stage-assets.mjs', 'lib/inkwave-lossless-lightmap.mjs', 'lib/inkwave-account-bundle.mjs', 'lib/inkwave-visual-detail-islands.mjs']) {
    assert.equal(identity.files['build-script/' + file], hash(fs.readFileSync(new URL('scripts/' + file, root))),
      'direct builder helper participates in source identity: ' + file);
  }
  for (const file of ['tools/visual-detail-island-analysis.mjs', 'tools/precompute-visual-detail-islands.mjs', 'tools/visual-detail-islands/crableg.json', 'tools/visual-detail-islands/scorch.json']) {
    assert.equal(identity.files['native-stages/' + file], hash(fs.readFileSync(new URL('patches/native-stages/' + file, root))),
      'only the builder binds visual detail certification: ' + file);
  }
  const workerSource = fs.readFileSync(path.join(site, 'sw.js'), 'utf8');
  assert(Buffer.byteLength(workerSource) <= WORKER_BUDGET_BYTES, 'worker ceiling');
  const ast = parse(workerSource, { ecmaVersion: 'latest', sourceType: 'script' });
  const binding = ast.body.flatMap(n => n.type === 'VariableDeclaration' ? n.declarations : []).find(n => n.id.name === 'BUILD');
  const config = JSON.parse(workerSource.slice(binding.init.start, binding.init.end));
  // The production manifest stores stable asset-key indices; inspect the decoded
  // filenames while leaving the exact stamped worker config untouched.
  const precache = decodePrecacheEntries(config.precache, config.assets);
  const profileSource = fs.readFileSync(new URL('patches/splatoon3/profile.json', root), 'utf8');
  const profileEmitted = fs.readFileSync(path.join(site, 'patches/splatoon3/profile.json'), 'utf8');
  assert.deepEqual(JSON.parse(profileEmitted), JSON.parse(profileSource),
    'profile compaction preserves every tuning value and source field');
  assert.equal(profileEmitted, JSON.stringify(JSON.parse(profileSource)), 'compact only emitted JSON whitespace');
  assert.equal(identity.files['patch/profile.json'], hash(Buffer.from(profileSource)), 'identity retains raw profile input');
  assert(precache.includes('patches/splatoon3/profile.json'), 'all tuning data remains available offline');
  // The model-family bundle still has a static import of its separate kit.mjs.
  for (const file of ['patches/splatoon3/runtime/weapon-models/registry.mjs',
    'patches/splatoon3/runtime/weapon-models/kit.mjs']) {
    assert(precache.includes(file), 'weapon model dependency not offline-ready: ' + file);
  }
  const weaponRegistry = 'patches/splatoon3/runtime/weapon-models/registry.mjs';
  const emittedImports = staticEsModuleImports(fs.readFileSync(path.join(site, weaponRegistry), 'utf8'));
  assert(emittedImports.includes('./kit.mjs'), 'minified weapon registry retains its shared modelling-kit import');
  for (const spec of emittedImports.filter(spec => spec.startsWith('.'))) {
    const dependency = path.posix.normalize(path.posix.join(path.posix.dirname(weaponRegistry), spec));
    assert(precache.includes(dependency), 'weapon bundle static import not precached: ' + dependency);
  }
  assert(precache.reduce((sum, file) => sum + config.assets[file][0], 0) <= PRECACHE_BUDGET_BYTES,
    'precache ceiling includes the complete runtime dependency graph');
  for (const file of BUILD_ONLY_PATCH_MODULES) {
    assert(!fs.existsSync(path.join(site, file)), file);
    assert(!Object.hasOwn(config.assets, file), file);
    assert(!precache.includes(file), file);
  }
  for (const file of runtimeHelpers) {
    assert(fs.existsSync(path.join(site, file)), file);
    assert(Object.hasOwn(config.assets, file), file);
    assert(precache.includes(file), file);
  }
  const index = fs.readFileSync(path.join(site, 'index.html'));
  const bodies = Object.fromEntries(Object.keys(config.assets).map(file =>
    [file, fs.readFileSync(path.join(site, '_versions', config.revision, file))]));
  // Audit every emitted module, including literal dynamic imports, rather than
  // assuming a filename suffix always means build-only.
  function inspect(node, from) {
    if (!node || typeof node !== 'object') return;
    const spec = ['ImportDeclaration', 'ExportAllDeclaration', 'ExportNamedDeclaration', 'ImportExpression'].includes(node.type) && node.source?.value;
    if (typeof spec === 'string' && spec.startsWith('.')) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
      assert(!BUILD_ONLY_PATCH_MODULES.has(target), `runtime dependency ${from} -> ${target}`);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) for (const child of value) inspect(child, from);
      else if (value && typeof value === 'object') inspect(value, from);
    }
  }
  for (const [file, bytes] of Object.entries(bodies)) if (/\.m?js$/.test(file)) {
    inspect(parse(bytes.toString(), { ecmaVersion: 'latest', sourceType: 'module' }), file);
  }
  const build = { config, index, bodies }, world = new World();
  world.serve(build);
  const worker = world.worker(build, workerSource);
  await worker.install(); await worker.activate();
  assert.equal((await worker.status()).offlineReady, true);
  assert.equal(worker.counts.skipWaiting, 0);
  world.offline = true;
  assert.equal(await (await worker.request('./', { mode: 'navigate' })).response.text(), index.toString());
  for (const file of precache) {
    const result = await worker.request(`_versions/${config.revision}/${file}`);
    assert.deepEqual(Buffer.from(await result.response.arrayBuffer()), bodies[file], file);
  }
  // A thumbnail is never downloaded during install. It remains hash-checked
  // on demand at its shorter versioned URL and then works offline.
  const thumb = 'assets/wp/shooter.png';
  const thumbUrl = `_versions/${config.revision}/${thumb}`;
  assert(!world.fetches.some(row => row.url.endsWith(thumbUrl)));
  await assert.rejects(worker.request(thumbUrl, { destination: 'image' }), /Network offline/);
  world.offline = false;
  world.route(thumbUrl, Buffer.alloc(bodies[thumb].length), 200, { 'Content-Type': 'image/png' });
  await assert.rejects(worker.request(thumbUrl, { destination: 'image' }), /Asset integrity mismatch/);
  assert(!world.puts.some(row => row.url.endsWith(thumbUrl)));
  world.route(thumbUrl, bodies[thumb], 200, { 'Content-Type': 'image/png' });
  const fetchedThumb = await worker.request(thumbUrl, { destination: 'image' });
  assert(fetchedThumb.handled);
  assert.deepEqual(Buffer.from(await fetchedThumb.response.arrayBuffer()), bodies[thumb]);
  world.offline = true;
  world.resetStats();
  const cachedThumb = await worker.request(thumbUrl, { destination: 'image' });
  assert.deepEqual(Buffer.from(await cachedThumb.response.arrayBuffer()), bodies[thumb]);
  assert.equal(world.fetches.length, 0);

  const corrupt = new World(); corrupt.serve(build);
  corrupt.route(`_versions/${config.revision}/src/main.js`, 'tampered');
  const candidate = corrupt.worker(build, workerSource);
  await assert.rejects(candidate.install(), /integrity/);
  assert.equal((await candidate.status()).offlineReady, false);
  assert(!corrupt.puts.some(row => row.url.endsWith('__inkwave_cache_complete__')));
});

test('indexed worker precache decodes strictly before offline graph checks', () => {
  const assets = {'z/actual.js':[7,'b'.repeat(64)],'a/actual.css':[9,'c'.repeat(64)]};
  assert.deepEqual(decodePrecacheEntries([1,0], assets), ['a/actual.css','z/actual.js']);
  assert.deepEqual(decodePrecacheEntries(['z/actual.js'], assets), ['z/actual.js']);
  assert.throws(() => decodePrecacheEntries([1,'z/actual.js'], assets), /cache precache index/);
  assert.throws(() => decodePrecacheEntries([2], assets), /cache precache index/);
  assert.throws(() => decodePrecacheEntries([0,0], assets), /cache precache uniqueness/);
});
