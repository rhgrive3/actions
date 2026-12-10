import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';

const fetchWorkflow = fs.readFileSync(new URL('../../.github/workflows/fetch-inkwave.yml', import.meta.url), 'utf8');
const navigation = fs.readFileSync(new URL('../../inkwave-public/src/game/nav.js', import.meta.url), 'utf8');
const murals = fs.readFileSync(new URL('../../inkwave-public/src/world/murals.js', import.meta.url), 'utf8');
const worldProps = fs.readFileSync(new URL('../../inkwave-public/src/world/props-core.js', import.meta.url), 'utf8');
const marinaVessels = fs.readFileSync(new URL('../../inkwave-public/src/world/props-marina-vessels.js', import.meta.url), 'utf8');
const lobbySetTexture = fs.readFileSync(new URL('../../inkwave-public/src/game/lobbySet-tex.js', import.meta.url), 'utf8');
const uiIcons = fs.readFileSync(new URL('../../inkwave-public/src/ui/ui-icons.js', import.meta.url), 'utf8');
const runtimeUiStrings = fs.readFileSync(new URL('../../patches/splatoon3/runtime/ui-strings.mjs', import.meta.url), 'utf8');
const muralAdapter = fs.readFileSync(new URL('../../patches/local-quality/mural-atlas-adapter.mjs', import.meta.url), 'utf8');
const mainComposition = fs.readFileSync(new URL('../inkwave-source-composition.mjs', import.meta.url), 'utf8');
const composition = fs.readFileSync(new URL('../../patches/local-quality/adapter.mjs', import.meta.url), 'utf8');

test('public-source fetch is a read-only candidate workflow, never a direct-source overwrite', () => {
  assert.match(fetchWorkflow, /permissions:\s*\n\s*contents: read/);
  assert.match(fetchWorkflow, /candidate="\$\{RUNNER_TEMP\}\/inkwave-upstream-candidate"/);
  assert.match(fetchWorkflow, /review-inkwave-upstream\.mjs/);
  assert.match(fetchWorkflow, /actions\/upload-artifact@v4/);
  assert.doesNotMatch(fetchWorkflow, /rm -rf inkwave-public/);
  assert.doesNotMatch(fetchWorkflow, /git (?:push|commit|add inkwave-public)/);
});

test('native catalogue sweep helper ships as a non-eager immutable runtime dependency', () => {
  const build = fs.readFileSync(new URL('../build-inkwave.mjs', import.meta.url), 'utf8');
  const stageRule = build.match(/if \(prefix === 'patches\/native-stages' && !unminified && rel\.startsWith\('runtime\/'\) && !\[([^\]]+)\]\.includes\(rel\)\) continue;/);
  assert(stageRule, 'production native module staging guard must remain inspectable');
  assert.match(stageRule[1], /'runtime\/native-projectile-sweep\.mjs'/, 'standalone helper must be emitted');
  const deferred = build.split('const deferredIntegrationPreloads = new Set([')[1]?.split(']);')[0];
  assert(deferred, 'deferred startup hints must remain defined');
  assert.match(deferred, /'patches\/native-stages\/runtime\/native-projectile-sweep\.mjs'/,
    'the new runtime dependency must be offline cached without a new eager modulepreload');
});

test('migrated A-star heuristic owner is the readable game source', () => {
  assert.match(navigation, /this\._h = new Float64Array\(N\)/);
  assert.match(navigation, /heap\.push\(e\.to, ng \+ heuristic\[e\.to\]\)/);
  assert.doesNotMatch(composition, /adaptNavHeuristic/);
  assert.match(navigation, /buildNativeNav\(this\)/);
  assert.match(navigation, /const heap = this\._heap \|\| \(this\._heap = new Heap\(\)\)/);
});

test('mural atlas and world branding use directly editable source without rebuild-time rewriting', async () => {
  const { adaptBuildSource } = await import('../inkwave-source-composition.mjs');
  assert.equal(adaptBuildSource('src/world/murals.js', murals), murals);
  assert.match(murals, /const W = 2048, RH = 256, ROWS = 4, FULL_H = 2048/);
  assert.match(murals, /const stageMural = \(id\) => STAGES\[id\]\?\.drawMurals/);
  // Exercise the real initialization and setStage code, with a lightweight
  // Canvas/Texture double. Browser QA separately checks actual raster data.
  const descriptors = {};
  const containers = new Set(['cargo', 'range', 'tidewater', 'kelpline']);
  const prepare = async id => {
    await Promise.resolve();
    if (containers.has(id)) descriptors[id] = {
      compactMuralAtlas: id === 'tidewater' || id === 'kelpline',
      drawMurals: (_g, r) => {
        assert.equal(r.h, descriptors[id].compactMuralAtlas ? 240 : 1008);
        return id === 'tidewater' ? [0,3].map((id,i)=>({
          id, x:1680+i*160, y:r.y, w:155, h:220, place:[.4,3,.4,2],
        })) : [];
      },
    };
  };
  class Texture {
    constructor(image) { this.image = image; this.userData = {}; this.disposals = 0; }
    dispose() { this.disposals++; }
  }
  const g = new Proxy({}, {get:()=>()=>({})});
  const document = {fonts:Object.assign([], {load:async()=>[]}), createElement:()=>({getContext:()=>g})};
  const authoredBody = murals.replace(/^import .*;$/gm,'').replace(/^export /gm,'');
  const initialize = new Function('THREE','STAGES','prepareStageData','waitForFontBudget','document',
    authoredBody + '\nreturn createMuralTexture;')({CanvasTexture:Texture}, descriptors, prepare, async()=>({settled:true}), document);
  for (const [id, height] of [['tidewater',1280],['kelpline',1280],['halyard',2048],['cargo',2048],['range',2048],['shared',1024]]) {
    const texture = await initialize(id);
    assert.equal(texture.image.height,height,id + ' atlas height');
    assert.equal(texture.disposals,0);
  }
  const texture = await initialize('tidewater');
  for (const id of [0,3]) assert.ok(texture.userData.murals[id].place[1] > 0, 'channel prints are face-fitted');
  texture.userData.setStage('kelpline');
  for (const id of [0,3]) assert.ok(texture.userData.murals[id].place[1] < 0, 'leaving Tidewater restores the shared strips');
  assert.equal(texture.disposals,0,'switch between compact stages retains the GPU dimensions');
  for (const [i,[id,height]] of [['cargo',2048],['shared',1024],['tidewater',1280]].entries()) {
    texture.userData.setStage(id);
    assert.equal(texture.image.height,height);
    assert.equal(texture.disposals,i+1,'resize invalidates old GPU allocation');
  }
  assert.match(murals, /tex\.dispose\(\)/);
  assert.match(murals, /strokeText\('ZEVANT', ox \+ 300, 186\)/);
  assert.match(murals, /fillText\('ZEVANT', ox \+ 294, 180\)/);
  assert.doesNotMatch(muralAdapter, /if \(rel !== 'src\/world\/murals\.js'\)/);
  assert.doesNotMatch(mainComposition, /'src\/world\/murals\.js':/);
  assert.match(muralAdapter, /if \(rel === 'src\/main\.js'\)/, 'selected-stage main hook remains until main.js is migrated');
});

test('ZEVANT stage and lobby lettering is directly owned by authored game modules', async () => {
  const { adaptBuildSource } = await import('../inkwave-source-composition.mjs');
  assert.equal(adaptBuildSource('src/world/props-marina-vessels.js', marinaVessels), marinaVessels,
    'marina lettering must not be rewritten by the build');
  // The pre-existing lobby quality pass scales atlas resolution; it does not own branding.
  const { adaptLobbyResources } = await import('../../patches/local-quality/lobby-resource-adapter.mjs');
  const lobbyPath = 'src/game/lobbySet-tex.js';
  const expectedLobby = adaptLobbyResources(lobbyPath, lobbySetTexture);
  const builtLobby = adaptBuildSource(lobbyPath, lobbySetTexture);
  assert.notEqual(expectedLobby, lobbySetTexture, 'existing atlas quality transform must remain active');
  assert.equal(builtLobby, expectedLobby, 'lobby build may apply only the existing quality transform');
  for (const [label, body] of [['source', lobbySetTexture], ['built', builtLobby]]) {
    assert.equal((body.match(/const word = 'ZEVANT', size =/g) || []).length, 1,
      label + ' owns exactly one authored ZEVANT lettering definition');
    assert.doesNotMatch(body, /const word = 'INKWAVE'/);
  }
  assert.throws(() => adaptLobbyResources(lobbyPath, builtLobby), /quality patch conflict/,
    'the existing quality transform must not be applied twice');
  assert.match(worldProps, /ZEVANT HARBOR · SEWER · ZEVANT HARBOR · SEWER/);
  assert.match(marinaVessels, /text\(B, 'ZEVANT', 0\.19/);
  assert.match(marinaVessels, /text\(B, 'ZEVANT', 0\.1,/);
  assert.match(marinaVessels, /text\(B, 'ZEVANT', 0\.11/);
  assert.match(lobbySetTexture, /const word = 'ZEVANT', size =/);
  assert.match(uiIcons, /logoMarkup\(title = 'ZEVANT'/);
  assert.match(runtimeUiStrings, /The ZEVANT servers didn’t answer/);
  assert(!mainComposition.includes("  'patches/splatoon3/runtime/ui-strings.mjs': ["));
  for (const path of ['src/world/props.js', 'src/world/props-core.js', 'src/world/props-marina-vessels.js', 'src/game/lobbySet-tex.js', 'src/ui/ui-icons.js']) {
    assert(!mainComposition.includes("  '" + path + "': ["), path + ' must not require late string replacement');
  }
});

test('level, stage map and Cargo spawn/return geometry live in game source, not Splatoon3 string patches', () => {
  const level = fs.readFileSync(new URL('../../inkwave-public/src/world/level.js', import.meta.url), 'utf8');
  const maps = fs.readFileSync(new URL('../../inkwave-public/src/world/maps.js', import.meta.url), 'utf8');
  const map3Layout = fs.readFileSync(new URL('../../inkwave-public/src/world/stages/map3-layout.js', import.meta.url), 'utf8');
  const map3Data = fs.readFileSync(new URL('../../inkwave-public/src/world/stages/map3-data.js', import.meta.url), 'utf8');
  const cargo = fs.readFileSync(new URL('../../inkwave-public/src/world/stages/cargo/layout.js', import.meta.url), 'utf8');
  const s3 = fs.readFileSync(new URL('../../patches/splatoon3/adapter.mjs', import.meta.url), 'utf8');
  assert.match(level, /squidReturner: !!d\.squidReturner/);
  assert.match(level, /this\.homeSuperJumpPoints = \(layout\.homeSuperJumpPoints \|\| layout\.spawnPads\)/);
  // MAP3 spawns now live in dedicated data/layout modules, with super-jump
  // targets derived directly from those authored stage spawn records.
  assert.match(map3Layout, /homeSuperJumpPoints: stage\.spawns\.map\(s => \[\.\.\.s\.point\]\)/);
  assert.match(map3Data, /\"spawns\": \[\s*\{\"id\":\"A\",\"point\":\[0,4\.8,-68\][\s\S]*?\{\"id\":\"B\",\"point\":\[0,4\.8,68\]/);
  assert.match(map3Data, /\"spawns\": \[\s*\{\"id\":\"A\",\"point\":\[0,6,-68\][\s\S]*?\{\"id\":\"B\",\"point\":\[0,6,68\]/);
  assert.match(maps, /homeSuperJumpPoints: \[\[0, 0, -31\.5\], \[0, 0, 31\.5\]\]/);
  assert.match(cargo, /const home = W\(0, 0, -36\.5\)/);
  assert.match(cargo, /homeSuperJumpPoints: \[home, \[-home\[0\], home\[1\], -home\[2\]\]\]/);
  for (const path of ['src/world/level.js', 'src/world/maps.js', 'src/world/stages/map3-layout.js', 'src/world/stages/map3-data.js', 'src/world/stages/cargo/layout.js']) {
    assert(!s3.includes("if (rel === '" + path + "') {"), path + ' must not have the old Splatoon3 world-source rewrite');
  }
});

test('PropKit atlas, lifetime and rematch behavior are authored in the real module, without prototype rewriting', async () => {
  const { adaptBuildSource } = await import('../inkwave-source-composition.mjs');
  const legacy = fs.readFileSync(new URL('../../patches/local-quality/tests/fixtures/props-before-direct-migration.js.txt', import.meta.url), 'utf8');
  const loader = fs.readFileSync(new URL('../../patches/local-quality/tests/prop-retention-loader.mjs', import.meta.url), 'utf8');
  const {BUILD_ONLY_PATCH_MODULES} = await import('../lib/inkwave-build-only-modules.mjs');
  assert.notEqual(legacy, worldProps, 'negative control must remain the pre-migration module');
  assert.match(legacy, /cv\.width = AW; cv\.height = AH/);
  assert.doesNotMatch(legacy, /this\._placements = \[\]/);
  assert.match(loader, /fixtures\/props-before-direct-migration\.js\.txt/);
  assert.match(worldProps, /import \{ G as propAtlasGame \} from '\.\.\/core\/ctx\.js'/);
  assert.match(worldProps, /_replayBuckets\(\)/);
  assert.match(worldProps, /this\._buckets\.clear\(\);\s*this\._released = true/);
  // Both entrypoints must consume the same authored generator, whose first action
  // synchronizes the atlas. Do not mistake sliced builds for a removed sync.
  assert.match(worldProps, /build\(\) \{ const steps = this\._buildSteps\(\); let next; do \{ next = steps\.next\(\); \} while \(!next\.done\); return next\.value; \}/);
  assert.match(worldProps, /async buildAsync\(options\) \{ return runBuildSlices\(this\._buildSteps\(\), options\); \}/);
  assert.match(worldProps, /\*_buildSteps\(\) \{\s*syncPropAtlas\(this\)/);
  assert.match(worldProps, /update\(dt, time\) \{\s*syncPropAtlas\(this\)/);
  assert.match(worldProps, /this\._propAtlasRedraw = null/);
  assert.doesNotMatch(worldProps, /PropKit\.prototype\./);
  assert.doesNotMatch(composition, /adaptProp(?:Retention|Atlas)/);
  // Preserve the archived main originals while excluding them from gameplay.
  for (const [file,digest] of [
    ['prop-atlas-adapter.mjs','11b236fba39f484ebf0a7b37f0e356cb269767c807fe1d9798870ca9b58d9f43'],
    ['prop-retention-adapter.mjs','45a92ace6b82f4e0e4e876827aa2acca82f24874634f9c7935adefde790715a1'],
  ]) {
    assert(BUILD_ONLY_PATCH_MODULES.has('patches/local-quality/'+file));
    assert.equal(createHash('sha256').update(fs.readFileSync(new URL('../../patches/local-quality/'+file,import.meta.url))).digest('hex'),digest);
  }
  assert.equal(adaptBuildSource('src/world/props-core.js', worldProps), worldProps,
    'production must use the authored PropKit class, not a build-time transformed copy');
});

test('registered Scorch and native layouts live directly in the stage map module', () => {
  const maps = fs.readFileSync(new URL('../../inkwave-public/src/world/maps.js', import.meta.url), 'utf8');
  const scorch = fs.readFileSync(new URL('../../patches/splatoon3/scorch-gorge-adapter.mjs', import.meta.url), 'utf8');
  const native = fs.readFileSync(new URL('../../patches/native-stages/adapter.mjs', import.meta.url), 'utf8');
  assert.match(maps, /import \{ LAYOUT as SCORCH \} from/);
  assert.match(maps, /import \{ nativeStageEnabled, NATIVE_LAYOUTS \} from/);
  assert.match(maps, /cargo: CARGO, range: RANGE/);
  assert.match(maps, /MAP_LAYOUTS\.scorch = SCORCH/);
  assert.match(maps, /import \{ LAYOUT as RANGE \} from/);
  assert.match(maps, /if \(nativeStageEnabled\) Object\.assign\(MAP_LAYOUTS, NATIVE_LAYOUTS\)/);
  assert(!scorch.includes("if (rel === 'src/world/maps.js') {"));
  assert(!native.includes("if(rel==='src/world/maps.js')"));
  const practice = fs.readFileSync(new URL('../../patches/practice-range/adapter.mjs', import.meta.url), 'utf8');
  assert(!practice.includes("if (rel === 'src/world/maps.js') {"));
});

test('native ink and catalogue sweep entry points and AABB early-outs live in real collision source', async () => {
  const collision = fs.readFileSync(new URL('../../inkwave-public/src/game/inkCollision.js', import.meta.url), 'utf8');
  const catalogue = fs.readFileSync(new URL('../../patches/splatoon3/runtime/weapons-collision.mjs', import.meta.url), 'utf8');
  const native = fs.readFileSync(new URL('../../patches/native-stages/adapter.mjs', import.meta.url), 'utf8');
  const quality = fs.readFileSync(new URL('../../patches/local-quality/adapter.mjs', import.meta.url), 'utf8');
  const { adaptBuildSource } = await import('../inkwave-source-composition.mjs');
  assert.match(collision, /import \{ sweepNativeLevelSphere \} from/);
  assert.match(collision, /if \(level\.native\) return sweepNativeLevelSphere/);
  assert.match(collision, /if \(box\.aabbMin &&/);
  assert.match(collision, /if \(Math\.min\(from\.y, to\.y\) > hi \+ r \+ 1e-7/);
  assert.match(catalogue, /import \{ sweepNativeCatalogueSphere \} from/);
  assert.match(catalogue, /if \(physics\?\.level\?\.native\) return sweepNativeCatalogueSphere/);
  assert(!quality.includes("if (rel === 'src/game/inkCollision.js') {"));
  assert(!native.includes("if(rel==='src/game/inkCollision.js')"));
  assert(!native.includes("if(rel==='patches/splatoon3/runtime/weapons-collision.mjs')"));
  const sourceImport="from '../../../patches/native-stages/runtime/native-projectile-sweep.mjs'";
  const siteImport="from '../../patches/native-stages/runtime/native-projectile-sweep.mjs'";
  assert.equal(collision.split(sourceImport).length,2,'one authored native sweep dependency');
  assert.equal(adaptBuildSource('src/game/inkCollision.js', collision),collision.replace(sourceImport,siteImport),
    'only relocate the dependency from inkwave-public/src/game to the versioned src/game root');
  assert.equal(adaptBuildSource('patches/splatoon3/runtime/weapons-collision.mjs', catalogue), catalogue);
});


test('standalone native sweep keeps Node collision regression free of the full stage engine and three dependency', async () => {
  const { sweepNativeCatalogueSphere, sweepNativeLevelSphere } =
    await import('../../patches/native-stages/runtime/native-projectile-sweep.mjs');
  const { sweptWorldHit } = await import('../../patches/splatoon3/runtime/weapons-collision.mjs');
  assert.equal(typeof sweptWorldHit, 'function', 'shared weapons solver remains directly importable by Node');

  class Vec {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    distanceTo(other) { return Math.hypot(this.x - other.x, this.y - other.y, this.z - other.z); }
    copy(other) { this.x = other.x; this.y = other.y; this.z = other.z; return this; }
  }
  const from = new Vec(0, 0, 0), to = new Vec(5, 0, 0);
  const level = {
    blocks: [], faces: [], data: { triangleFace: new Int32Array([-1]) },
    triangleWorld: { sweepSphere: () => null },
    queryDynamicBlocks: () => [],
    blockForTriangle: () => 7,
  };
  const out = () => ({ hit: false, point: new Vec(), normal: new Vec(), block: -1, face: -1 });
  const misses = (view, a, b, r0, r1, result) => {
    assert(result.point instanceof Vec && result.normal instanceof Vec);
    return { hit: false, dist: 5 };
  };
  const first = out();
  assert.equal(sweepNativeCatalogueSphere({ level }, from, to, 0.2, 0.2, first, true, misses), first);
  assert.equal(first.hit, false);
  assert.equal(first.dist, 5);
  const second = out();
  assert.equal(sweepNativeLevelSphere(level, from, to, 0.2, second, true,
    (view, a, b, radius, result) => misses(view, a, b, radius, radius, result)), second);
  assert.equal(second.hit, false);
  level.triangleWorld.sweepSphere = () => ({
    distance: 1.25, point: new Vec(1.25, 0, 0), normal: new Vec(-1, 0, 0), triangle: 0,
  });
  const impact = out();
  sweepNativeCatalogueSphere({ level }, from, to, 0.2, 0.2, impact, true, misses);
  assert.equal(impact.hit, true);
  assert.equal(impact.dist, 1.25);
  assert.equal(impact.block, 7);
  assert.equal(impact.face, -1);
  assert.deepEqual([impact.point.x, impact.normal.x], [1.25, -1]);
});


test('practice-stage registry and surface slots are authored without string adapters', async () => {
  const { adaptBuildSource } = await import('../inkwave-source-composition.mjs');
  const range = fs.readFileSync(new URL('../../patches/practice-range/adapter.mjs', import.meta.url), 'utf8');
  for (const [path,pattern] of [
    ['src/world/stages/index.js', /range: \{ \.\.\.rangeLayout, \.\.\.rangeProps, \.\.\.rangeSurfaces, \.\.\.rangeMurals \}/],
    ['src/world/stages/surfaces.js', /range: \[31, 32, 33\]/],
  ]) {
    const source = fs.readFileSync(new URL('../../inkwave-public/' + path, import.meta.url), 'utf8');
    assert.match(source, pattern);
    assert.equal(adaptBuildSource(path, source), source, path + ' must not be modified by the build');
    assert(!range.includes("if (rel === '" + path + "') {"), path + ' must not be rewritten by Practice Range');
  }
  assert(!range.includes("if (rel === 'src/world/maps.js') {"));
});

test('source motion bank sampling and FK are directly owned by the authored module', async () => {
  const { adaptBuildSource } = await import('../inkwave-source-composition.mjs');
  const bank = fs.readFileSync(new URL('../../inkwave-public/src/game/motion/source-bank.js', import.meta.url), 'utf8');
  assert.equal(adaptBuildSource('src/game/motion/source-bank.js', bank), bank);
  assert.match(bank, /fromRaw\(mode, doFk = true\)/);
  assert.match(bank, /fkCount\(names\)/);
  assert.match(bank, /function clipLayout\(bank, c\)/);
  assert.doesNotMatch(composition, /adaptPoseRotation|rel === 'src\/game\/motion\/source-bank\.js'/);
  for (const adapter of ['motion-fk-hotpath-adapter.mjs', 'runtime-frame-scratch-adapter.mjs'])
    assert.doesNotMatch(fs.readFileSync(new URL('../../patches/local-quality/' + adapter, import.meta.url), 'utf8'), /src\/game\/motion\/source-bank\.js/);
});

test('Direct-Source migrated LOD, outfit AO, body-balance and transport compat modules require zero hotpath/compat rewrite and pass auditDirectSource', async () => {
  const { adaptBuildSource } = await import('../inkwave-source-composition.mjs');
  const { adaptQualitySource, replaceOnce } = await import('../../patches/local-quality/adapter.mjs');
  const { adaptMotionFkHotpath } = await import('../../patches/local-quality/motion-fk-hotpath-adapter.mjs');
  const { auditDirectSource } = await import('../inkwave-source-migration-audit.mjs');

  const outfitSource = fs.readFileSync(new URL('../../inkwave-public/src/game/character-outfit.js', import.meta.url), 'utf8');
  assert.equal(adaptBuildSource('src/game/character-outfit.js', outfitSource), outfitSource, 'character-outfit.js must not be rewritten at build time');

  const lodSource = fs.readFileSync(new URL('../../inkwave-public/src/game/character-lod.js', import.meta.url), 'utf8');
  assert.equal(adaptQualitySource('src/game/character-lod.js', lodSource), lodSource, 'character-lod.js must not be rewritten by local-quality');

  const bbSource = fs.readFileSync(new URL('../../inkwave-public/src/game/motion/body-balance.js', import.meta.url), 'utf8');
  assert.match(bbSource, /this\.rotationGainByIndex=bank\.bones\.map/, 'body-balance.js directly owns rotationGainByIndex');
  assert.match(bbSource, /this\._reachChain/, 'body-balance.js directly owns _reachChain cache');
  assert.equal(
    adaptQualitySource('src/game/motion/body-balance.js', bbSource),
    adaptMotionFkHotpath('src/game/motion/body-balance.js', bbSource, replaceOnce),
    'body-balance.js must not be rewritten by adaptEnginePerformanceHotpaths'
  );

  const transportSource = fs.readFileSync(new URL('../../inkwave-public/src/net/transport.js', import.meta.url), 'utf8');
  assert.match(transportSource, /&compat=\$\{encodeURIComponent\(COMPAT\)\}/, 'transport.js directly owns compat query param in source');

  const summary = auditDirectSource();
  assert.deepEqual(summary.failures, [], 'auditDirectSource must report zero failures');
  assert.equal(summary.directOwnerPathsVerified.length, 18, 'all 18 direct-owned modules (including selected-pack descriptor/core owners) must be verified');
});

// Regression for the 2026-10-21 A+ rebase: preserve the real terrain-source
// contract while adding the Node 18 import.meta.dirname fallback.
test('native stage Node18 fallback preserves source terrain validation before stage publication', async t => {
  const helperURL = new URL('../lib/inkwave-native-stages.mjs', import.meta.url);
  const src = fs.readFileSync(helperURL, 'utf8');
  assert.match(src, /import \{assertSourceTerrainObjects\} from '\.\.\/\.\.\/patches\/native-stages\/runtime\/source-terrain-contract\.mjs'/);
  assert.match(src, /fileURLToPath\(new URL\(\"\.\", import\.meta\.url\)\)/);
  const path = await import('node:path'), os = await import('node:os');
  const {fileURLToPath} = await import('node:url');
  const catalog = await import('../../patches/native-stages/runtime/source-catalog.mjs');
  const {assertSourceTerrainObjects} = await import('../../patches/native-stages/runtime/source-terrain-contract.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'native-terrain-ownership-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const definition = catalog.BASE_SOURCE_STAGES[0], dir = path.join(root, definition.id);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(root, 'catalog.json'), JSON.stringify({schema: 1, sourceCommit: catalog.SOURCE_COMMIT, stages: [definition]}));
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const manifest = {id: definition.id, objects: [{name: 'Fld_Ground', material: 'GroundGrass', active: true, collidable: true}]};
  const save = (value, seal = true) => {
    const bytes = JSON.stringify(value);
    fs.writeFileSync(path.join(dir, 'manifest.json'), bytes);
    if (seal) fs.writeFileSync(path.join(dir, 'integrity.json'), JSON.stringify({'manifest.json': {bytes: Buffer.byteLength(bytes), sha256: hash(bytes)}}));
  };
  // Execute the actual authored helper, not a restated implementation. Resolve
  // import.meta with dirname absent, as on Node 18; inject its real terrain
  // contract and local catalog while keeping browser/prebuilt paths unused.
  const compile = source => {
    let validations = 0;
    const body = source.replace(/^import .+;$/gm, '').replace(/^export /gm, '').replace(/import\.meta/g, 'moduleMeta');
    const prepare = new Function('fs', 'path', 'crypto', 'fileURLToPath', 'moduleMeta',
      'BASE_SOURCE_STAGES', 'SOURCE_RECIPE', 'SOURCE_COMMIT', 'assertSourceTerrainObjects', 'PREBUILT_ROOT', 'admitPrebuiltStages',
      body + '\nreturn prepareNativeStageBuild;')(fs, path, {createHash}, fileURLToPath, {url: helperURL.href},
      catalog.BASE_SOURCE_STAGES, catalog.SOURCE_RECIPE, catalog.SOURCE_COMMIT,
      value => { validations++; return assertSourceTerrainObjects(value); }, null,
      () => { throw Error('local terrain fixture must not enter prebuilt admission'); });
    return {prepare, validations: () => validations};
  };
  const exercise = candidate => {
    save(manifest);
    const count = candidate.validations(), prepared = candidate.prepare(root, {});
    assert.equal(candidate.validations(), count + 1, 'terrain validation must precede playable stage publication');
    assert.equal(prepared.config.mode, 'local-prepared');
    assert.equal(prepared.config.stages[0].integritySha256, hash(fs.readFileSync(path.join(dir, 'integrity.json'))));
    const invalid = {...manifest, objects: [{...manifest.objects[0], collidable: false}]};
    save(invalid); // Valid hashes cannot authorize structurally excluded ground.
    assert.throws(() => candidate.prepare(root, {}), /Native structural ground excluded from collision/);
    save(manifest);
    save(invalid, false); // Unauthenticated bytes must fail before terrain use.
    const beforeTamper = candidate.validations();
    assert.throws(() => candidate.prepare(root, {}), /Native build integrity mismatch/);
    assert.equal(candidate.validations(), beforeTamper, 'terrain must use only the integrity-checked manifest');
  };
  exercise(compile(src));
  // Invalidate each real boundary in turn: neither a comment/string match nor
  // a validator placed after an unreachable publication return can pass.
  const mutations = [
    source => source.replace('assertSourceTerrainObjects(manifest);', ''),
    source => source.replace('assertSourceTerrainObjects(manifest);', '').replace(
      'return {...definition,integritySha256:hash(checked.raw),version1130Verified:false};',
      'return {...definition,integritySha256:hash(checked.raw),version1130Verified:false}; assertSourceTerrainObjects(manifest);'),
    source => source.replace('if(bytes.length!==expected.bytes||hash(bytes)!==expected.sha256)', 'if(false)'),
    source => source.replace('const checked=checkedPreparedFiles(root,s.id),manifest=checked.manifest;',
      "const checked={raw:fs.readFileSync(path.join(root,s.id,'integrity.json'))},manifest=JSON.parse(fs.readFileSync(path.join(root,s.id,'manifest.json')));"),
  ];
  for (const mutate of mutations) {
    const changed = mutate(src);
    assert.notEqual(changed, src, 'negative mutation must modify the actual helper');
    const candidate = compile(changed); // Syntax errors are not mutation evidence.
    assert.throws(() => exercise(candidate), {name: 'AssertionError'});
  }
});
