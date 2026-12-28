#!/usr/bin/env node
import { captureSubmergedPresentation, classifySubmergedPresentation, assertPresentationGeometry, assertPresentationCoverage } from './lib/inkwave-submerged-presentation-contract.mjs';
// Installed production Actor/Runner/Character in one browser realm. CPU indexed
// skinning and native IK are separate from the WebGL RGB proofs below. Neither
// is Nintendo joint-curve, console, iOS, or complete-match gameplay evidence.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { committedCatalogHashes } from './lib/inkwave-catalog-git-blobs.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { catalogAudioGraph, catalogChargeWorker, validateCatalogAudioWorker } from './lib/inkwave-catalog-audio.mjs';
import { catalogBombFxGraph } from './lib/inkwave-catalog-fx-graph.mjs';
import { pixelDifference } from './check-inkwave-motion-detail.mjs';
import { assertCatalogGeometryPresent, summarizeCatalogEmptyGeometry } from './lib/inkwave-motion-detail-failure-summary.mjs';

export const CATALOG_MODULES = Object.freeze([
  ['jump', 'jumpMotionSnapshot', 'installJumpMotion'],
  ['landing', 'landingMotionSnapshot', 'installLandingMotion'],
  ['swim', 'swimMotionSnapshot', 'installSwimMotion'],
  ['wall', 'wallMotionSnapshot', 'installWallMotion'],
  ['form', 'formMotionSnapshot', 'installFormMotion'],
  ['dualies', 'dualiesMotionSnapshot', 'installDualiesMotion'],
  ['roller-detail', 'rollerDetailMotionSnapshot', 'installRollerDetailMotion'],
  ['superjump', 'superjumpMotionSnapshot', 'installSuperjumpMotion'],
  ['squidroll', 'squidrollMotionSnapshot', 'installSquidrollMotion'],
  ['hit-spawn', 'hitSpawnMotionSnapshot', 'installHitSpawnMotion'],
  ['idle', 'idleMotionSnapshot', 'installIdleMotion'],
  ['emotes', 'emotesMotionSnapshot', 'installEmotesMotion'],
  ['special', 'specialMotionSnapshot', 'installSpecialMotion'],
  ['face', 'faceMotionSnapshot', 'installFaceMotion'],
  ['carry', 'carryMotionSnapshot', 'installCarryMotion'],
]);
export const CATALOG_WALL_HEIGHT = 6; // Charge movement must not crest before readiness.
// Fixed named denominators; shortening an action cannot silently skip its tail.
const CATALOG_ROOT = fileURLToPath(new URL('../', import.meta.url));
const CATALOG_PROFILE = JSON.parse(fs.readFileSync(path.join(CATALOG_ROOT, 'patches/splatoon3/profile.json'), 'utf8'));
// The shipped charge gate is `s.t + 1e-10 >= jumpChargeTime + startup`, and
// these actors are admitted in humanoid form, so the 80F charge wait is
// followed by startupHumanoidF. Catalog frame 0 already performs the first
// advance, so the takeoff sample sits one frame before the derived call count.
// Derive it; never hardcode a boundary that a profile change would invalidate.
const SUPERJUMP_TAKEOFF = Math.round((CATALOG_PROFILE.superJump.chargeTime + CATALOG_PROFILE.superJump.startupHumanoidF / 60) * 60) - 1;
// Release on the current AP0 readiness boundary, before slow charge-climb crests the fixture wall.
const SURGE_RELEASE_FRAME = Math.round(CATALOG_PROFILE.movement.surge.chargeTime * 60);
export const CATALOG_SCENARIOS = Object.freeze([
  // Include a second real walk/stop so source support is sampled after two
  // independent transitions, including the new ready-stance blend.
  { name: 'carry-walk-fire-return', kind: 'shooter', frames: 300 },
  { name: 'ordinary-aimed-jump', kind: 'shooter', frames: 180, probes: [23, 38] },
  { name: 'hard-landing-recovery', kind: 'shooter', frames: 120 },
  { name: 'swim-turn-brake', kind: 'shooter', frames: 180 },
  { name: 'wall-surge-ready-crest', kind: 'shooter', frames: 180, surgeReleaseFrame: SURGE_RELEASE_FRAME, probes: [SURGE_RELEASE_FRAME - 1, SURGE_RELEASE_FRAME, 64, 65, 74, 75, 80, 100] },
  { name: 'form-both-directions-interrupt', kind: 'shooter', frames: 180, probes: [76, 82, 100, 145] },
  { name: 'dualies-roll-lock-interrupt', kind: 'dualies', frames: 240, probes: [110, 115, 125, 132, 160, 164, 190, 195, 198, 210] },
  { name: 'roller-horizontal-push', kind: 'roller', frames: 180, probes: [17, 125] },
  { name: 'roller-vertical-land', kind: 'roller', frames: 180 },
  // Native preparation + flight + .8s visual touchdown must all expire.
  // Sample the last preparation frame and the derived takeoff itself.
  ...['short', 'vertical', 'long'].map(distance => ({ name: 'superjump-' + distance, kind: 'shooter', frames: 300, probes: [SUPERJUMP_TAKEOFF - 1, SUPERJUMP_TAKEOFF, 200, 217, 265] })),
  { name: 'squidroll-finish', kind: 'shooter', frames: 120 },
  { name: 'squidroll-interrupt', kind: 'shooter', frames: 120 },
  { name: 'hit-spawn-reset', kind: 'shooter', frames: 300, probes: [20, 246, 250, 280] },
  { name: 'quiet-idle-held-sub', kind: 'shooter', frames: 180, probes: [55, 100] },
  ...[0, 1, 2].map(variant => ({ name: 'victory-fade-lobby-' + variant, kind: 'shooter', frames: 360, variant, probes: [240, 279, 280, 290, 310] })),
  // Phase-entry frames (rise/hang/fall/slam-recovery) are observed per run; fixed probes stay at rise end and late recovery.
  { name: 'native-slam-phases', kind: 'shooter', nativeSpecial: 'slam', frames: 180, probes: [33, 79, 133] },
  { name: 'native-storm-deploy', kind: 'charger', nativeSpecial: 'storm', frames: 120 },
  { name: 'gaze-face-actions', kind: 'shooter', frames: 180 },
  { name: 'lifecycle-interruptions', kind: 'shooter', frames: 180, probes: [105, 119, 135, 140, 145, 150, 165] },
  { name: 'nullable-preview', kind: 'shooter', frames: 90 },
  ...[30, 60, 120].map(hz => ({ name: 'cadence-' + hz, kind: 'shooter', frames: 60, hz })),
]);
export function catalogRenderFrames(s, samples = []) {
  if (s.hz) return [s.hz === 120 ? 1 : 0, Math.floor(s.hz / 2), s.hz - 1];
  // Tidal Slam phase boundaries follow the native state machine (rise/hang
  // durations are calibration), so render the first observed sample of each
  // special phase instead of a fixed frame number that a timing change moves.
  const observed = [], seen = new Set();
  if (s.nativeSpecial === 'slam') samples.forEach((sample, i) => { const p = sample.snapshots?.special?.phase; if (p && !seen.has(p)) { seen.add(p); observed.push(i); } });
  return [...new Set([0, 6, 12, 21, 26, 30, 45, 60, 90, 120, 179, s.frames - 1, ...(s.probes || []), ...observed].filter(f => f < s.frames))].sort((a, b) => a - b);
}
const fail = message => { throw Error('Catalog ' + message); };
const contains = (parent, child) => parent === child || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
export function validateDeathCameraInstallSources(renderSource, installSource) {
  if (typeof renderSource !== 'string' || !/export\s+function\s+installDeathCamera\s*\(/.test(renderSource) ||
      !/Actor\.prototype\.splat\s*=/.test(renderSource) || !/CameraRig\.prototype\.update\s*=/.test(renderSource) ||
      !/canvas\.style\.opacity/.test(renderSource)) fail('death-camera render implementation');
  if (typeof installSource !== 'string' ||
      !/import\s*\{[^}]*\binstallDeathCamera\b[^}]*\}\s*from\s*['"]\.\/render\.mjs['"]\s*;/.test(installSource) ||
      !/\binstallDeathCamera\s*\(\s*api\s*\)\s*;/.test(installSource)) fail('death-camera install call');
}
const physicalPath = name => {
  const absolute = path.resolve(name);
  let exists = false;
  try { fs.lstatSync(absolute); exists = true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (exists) return fs.realpathSync(absolute);
  // realpath must fail on dangling links, rather than treating them as a new
  // persistent directory. Resolve existing ancestors before creating anything.
  if (fs.existsSync(path.dirname(absolute))) return path.join(fs.realpathSync(path.dirname(absolute)), path.basename(absolute));
  return path.join(physicalPath(path.dirname(absolute)), path.basename(absolute));
};
export function catalogStoragePath(dir, workspaceRoots = [process.cwd(), process.env.GITHUB_WORKSPACE, '/mnt/workspace'].filter(Boolean)) {
  const resolved = physicalPath(dir);
  if (['/tmp', '/var/tmp', '/dev/shm'].some(root => contains(root, resolved)) || !workspaceRoots.some(root => contains(physicalPath(root), resolved))) fail('persistent workspace storage required');
  return resolved;
}
export function catalogInputPath(key) {
  const roots = { upstream: 'inkwave-public', patch: 'patches/splatoon3', 'touch-layout': 'patches/touch-layout', reliability: 'patches/reliability', 'local-quality': 'patches/local-quality', 'network-replication': 'patches/network-replication', 'loading-cache': 'patches/loading-cache', 'practice-range': 'patches/practice-range', 'native-stages': 'patches/native-stages', 'build-script': 'scripts' };
  const [namespace, ...parts] = key.split('/');
  if (!Object.hasOwn(roots, namespace) || !parts.length || parts.some(part => !part || part === '.' || part === '..' || part.includes('\\'))) fail('input namespace/path ' + key);
  return roots[namespace] + '/' + parts.join('/');
}
export function validateCatalogInputReceipts(manifest, receipts) {
  if (!manifest?.files || !Object.keys(manifest.files).length || !Array.isArray(receipts) || receipts.length !== Object.keys(manifest.files).length || new Set(receipts.map(r => r.key)).size !== receipts.length) fail('source input denominator');
  if (crypto.createHash('sha256').update(JSON.stringify(manifest.files)).digest('hex') !== manifest.inputHash) fail('source input hash');
  for (const [key, sha256] of Object.entries(manifest.files)) {
    const file = catalogInputPath(key), receipt = receipts.find(r => r.key === key);
    if (!/^[a-f0-9]{64}$/.test(sha256) || receipt?.file !== file || receipt.sha256 !== sha256 || receipt.committedSHA256 !== sha256 || !Number.isInteger(receipt.bytes) || receipt.bytes < 0) fail('committed source input identity ' + key);
  }
}
export function catalogFootLayout(nativeCharacter, source) {
  const sha256 = crypto.createHash('sha256').update(nativeCharacter).digest('hex');
  if (/WPL:[\w$]+/.test(nativeCharacter) && /WPR:[\w$]+/.test(nativeCharacter)) return { named: true, source, sha256, verified: 'native CHARACTER_CHANNELS.WPL/WPR exports' };
  const stab = nativeCharacter.match(/STAB:([\w$]+)/)?.[1];
  const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const adjacent = stab && nativeCharacter.match(new RegExp('([\\w$]+)=([\\w$]+)\\(\\),([\\w$]+)=\\2\\(\\),' + escape(stab) + '=\\2\\(\\)'));
  if (!adjacent || !new RegExp('\\([\\w$]+===0\\?[\\w$]+\\[' + escape(adjacent[1]) + '\\]:[\\w$]+\\[' + escape(adjacent[3]) + '\\]\\)\\*[\\w$]+\\*\\(this.feetValid\\?1:0\\)').test(nativeCharacter)) fail('native foot contact binding changed; export WPL/WPR or review compiled layout');
  return { named: false, leftBeforeStab: 2, rightBeforeStab: 1, source, sha256, verified: 'adjacent scalar allocation plus actual native feetValid/plantW blend expression' };
}
const finite = (value, label) => { if (typeof value !== 'number' || !Number.isFinite(value)) fail('non-finite ' + label); };
function numericTree(value, label) {
  if (typeof value === 'number') finite(value, label);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) numericTree(v, label + '.' + k);
}
function vector(v, length, label) {
  if (!Array.isArray(v) || v.length !== length) fail('vector denominator ' + label);
  v.forEach(x => finite(x, label));
}
function pixels(p, label, visible) {
  for (const k of ['pixels', 'changedPixels', 'totalRgbDifference', 'maxChannelDifference']) finite(p?.[k], label + '.' + k);
  if (p.pixels !== 960 * 720 || !Number.isInteger(p.changedPixels) || p.changedPixels < 0 || p.changedPixels > p.pixels || p.totalRgbDifference < 0 || p.maxChannelDifference < 0 || p.maxChannelDifference > 255) fail('pixel denominator ' + label);
  if (visible === true && p.changedPixels < 16 || visible === false && p.changedPixels !== 0) fail('not rendered / hidden pixels ' + label);
}
// The match Worker ships its own copy of the runtime graph. The catalog never
// starts that Worker, so its copies are neither duplicates nor missing modules.
const isMatchWorkerCopy = file => /^(?:_versions\/[^/]+\/)?match-worker\//.test(file);
export function validateCatalogReceipts(manifest, receipts) {
  if (!/^[a-f0-9]{64}$/.test(manifest?.contentHash || '') || !manifest.artifacts || !Array.isArray(receipts)) fail('manifest/loaded denominator');
  if (crypto.createHash('sha256').update(JSON.stringify(manifest.artifacts)).digest('hex') !== manifest.contentHash) fail('immutable manifest content hash');
  validateDeathCameraInstallSources(
    fs.readFileSync(path.join(CATALOG_ROOT, 'patches/splatoon3/runtime/render.mjs'), 'utf8'),
    fs.readFileSync(path.join(CATALOG_ROOT, 'patches/splatoon3/runtime/install.mjs'), 'utf8'));
  const required = [...CATALOG_MODULES.map(([id]) => 'patches/splatoon3/runtime/' + id + '-motion.mjs'),
    'patches/splatoon3/runtime/install.mjs', 'patches/splatoon3/runtime/render.mjs', 'patches/splatoon3/runtime/walk.mjs',
    'src/game/actor.js', 'src/game/character.js', 'src/game/weapons.js', 'src/game/physics.js', 'src/game/match.js'];
  for (const suffix of required) {
    const keys = Object.keys(manifest.artifacts).filter(k => k.endsWith('/' + suffix) && !isMatchWorkerCopy(k));
    if (keys.length !== 1) fail('missing-module manifest ' + suffix);
    // Build artifacts are minified. Input identity is verified separately by
    // verifyWallBuild / validateCatalogInputReceipts; here compare loaded bytes
    // to the immutable emitted-artifact hash, never to the raw source hash.
    if (!receipts.some(r => r.file === keys[0] && r.sha256 === manifest.artifacts[keys[0]] && r.bytes > 0)) fail('missing-module loaded ' + suffix);
  }
  for (const r of receipts) if (!manifest.artifacts[r.file] || r.sha256 !== manifest.artifacts[r.file] || !Number.isInteger(r.bytes) || r.bytes <= 0) fail('loaded-byte identity ' + r.file);
  const workerInput=Object.keys(manifest.artifacts).find(k=>k.endsWith('/patches/splatoon3/runtime/audio/render-worker.mjs'));
  if(!workerInput&&Object.keys(manifest.artifacts).some(k=>k.includes('/patches/splatoon3/runtime/audio/')))fail('missing-module audio worker source input');
  if(workerInput){
    validateCatalogAudioWorker(CATALOG_ROOT);
    for(const suffix of ['src/audio/audio.js','src/audio/music.js']){const keys=Object.keys(manifest.artifacts).filter(k=>k.endsWith('/'+suffix));if(keys.length!==1||!receipts.some(r=>r.file===keys[0]&&r.sha256===manifest.artifacts[keys[0]]&&r.bytes>0))fail('missing-module production audio entry '+suffix);}
    const workerOutput=workerInput.replace(/\.mjs$/,'.js');
    if(!manifest.artifacts[workerOutput]||!receipts.some(r=>r.file===workerOutput&&r.sha256===manifest.artifacts[workerOutput]&&r.bytes>0))fail('missing-module generated audio worker '+workerOutput);
  }
  for (const file of Object.keys(manifest.artifacts).filter(k => k.startsWith('_versions/') && !isMatchWorkerCopy(k) && /\/patches\/splatoon3\/runtime\/.*\.mjs$/.test(k))) {
    // death-camera.mjs is a shipped compatibility re-export, not an imported
    // core module. The implementation and install edge are required above via
    // render.mjs and install.mjs.
    if (file.endsWith('/patches/splatoon3/runtime/death-camera.mjs')) continue;
    // bot-charger-telemetry.mjs is a test/audit-only helper pinned at RUNTIME_DIR
    // by bot-ai-anti-cheat.test.mjs, not imported by the production browser graph.
    if (file.endsWith('/patches/splatoon3/runtime/bot-charger-telemetry.mjs')) continue;
    // Source-only worker input: exact regeneration and loaded generated output checked above.
    if (file===workerInput) continue;
    if (!receipts.some(r => r.file === file && r.sha256 === manifest.artifacts[file])) fail('missing-module installed graph ' + file);
  }
}
// Saved results must prove the awaited worker protocol as well as fetched bytes.
// Motion-only synthetic fixtures have no audio graph; real audio builds do.
export function validateCatalogAudioGraphResult(result) {
  const artifacts=result?.artifacts||{},keys=Object.keys(artifacts);
  if(!keys.some(k=>k.includes('/patches/splatoon3/runtime/audio/')))return;
  const inputs=keys.filter(k=>k.endsWith('/patches/splatoon3/runtime/audio/render-worker.mjs'));
  const outputs=keys.filter(k=>k.endsWith('/patches/splatoon3/runtime/audio/render-worker.js'));
  if(inputs.length!==1||outputs.length!==1||outputs[0]!==inputs[0].replace(/\.mjs$/,'.js'))fail('audio graph worker revision/denominator');
  const graph=result.audioGraph,worker=outputs[0];
  if(graph?.source!=='production-entry-imports-and-generated-worker'||graph.deviceInitialized!==false||graph.workerProtocol!=='invalid-id-rejected'||graph.workerTerminated!==true||graph.workerPath!=='/'+worker)fail('audio graph protocol proof');
  if(!result.loaded?.some(r=>r.file===worker&&r.sha256===artifacts[worker]&&Number.isInteger(r.bytes)&&r.bytes>0))fail('audio graph worker receipt');
  for(const name of ['grain','reverb','pitch-preserving-charge']){
    const entries=keys.filter(k=>k.endsWith('/patches/splatoon3/runtime/audio/'+name+'-worker.mjs'));
    if(!entries.length)continue;
    if(entries.length!==1)fail('audio graph prewarm worker denominator');
    const file=entries[0],proof=graph.prewarmWorkers?.filter(r=>r.path==='/'+file);
    if(proof?.length!==1||proof[0].protocol!=='canonical-pcm-byte-exact'||proof[0].terminated!==true||!Number.isSafeInteger(proof[0].bytes)||proof[0].bytes<=0)fail('audio graph prewarm protocol proof');
    if(name==='pitch-preserving-charge'&&(proof[0].serial!==901||proof[0].key!=='catalog-charger'||proof[0].sampleRate!==8000||proof[0].ratio!==1.25||proof[0].sourceFrames!==800||proof[0].outputFrames!==1000||proof[0].channels!==1||proof[0].bytes!==4000))fail('audio graph charge worker protocol proof');
    if(!result.loaded?.some(r=>r.file===file&&r.sha256===artifacts[file]&&Number.isInteger(r.bytes)&&r.bytes>0))fail('audio graph prewarm receipt');
  }
}
export function validateCatalogBombFxGraphResult(result) {
  const artifacts=result?.artifacts||{},keys=Object.keys(artifacts);
  const cues=keys.filter(k=>k.endsWith('/patches/splatoon3/runtime/bomb-cues.mjs'));
  if(!cues.length)return;
  const entries=keys.filter(k=>k.endsWith('/src/fx/fxHooks.js')),proof=result.bombFxGraph;
  if(cues.length!==1||entries.length!==1||proof?.entryPath!=='/'+entries[0]||proof.cuePath!=='/'+cues[0]||
    proof.source!=='native-throwBomb-record'||proof.nativeBirths!==1||proof.bombVisits!==1||proof.birthTrails!==1||
    typeof proof.cueId!=='string'||!proof.cueId||proof.gameplayUnchanged!==true||proof.ownerDisabled!==true||
    proof.callbacksRestored!==true||proof.servicesRestored!==true)fail('native bomb FX invocation proof');
  for(const file of [entries[0],cues[0]])if(!result.loaded?.some(r=>r.file===file&&r.sha256===artifacts[file]&&Number.isInteger(r.bytes)&&r.bytes>0))fail('native bomb FX entry receipt');
}
export function validateCatalogResult(result) {
  if (result?.schema !== 1 || result.installCalls !== 1 || result.source !== 'built-production-native' || result.gpu?.contextLost !== false || !result.gpu?.renderer || result.errors?.length !== 0) fail('runtime identity / shader errors');
  if (result.gpu.pixelControls?.dither !== false || result.gpu.pixelControls?.samples !== 0 || result.gpu.pixelControls?.target !== 'explicit-srgb-rgba8') fail('controlled pixel framebuffer');
  validateCatalogReceipts({ contentHash: result.contentHash, artifacts: result.artifacts }, result.loaded);
  validateCatalogAudioGraphResult(result);
  validateCatalogBombFxGraphResult(result);
  validateCatalogTurfFinish(result.turfFinish);
  if (result.duplicateRealm?.modules !== CATALOG_MODULES.length || result.duplicateRealm?.unchanged !== true) fail('cross-realm install');
  if (!Array.isArray(result.data) || result.data.length !== CATALOG_SCENARIOS.length || new Set(result.data.map(r => r.name)).size !== CATALOG_SCENARIOS.length) fail('scenario denominator');
  if (!Array.isArray(result.images) || new Set(result.images.map(r => r.file)).size !== result.images.length || result.images.some(r => !/^[a-z0-9-]+\.png$/.test(r.file) || !/^[a-f0-9]{64}$/.test(r.sha256) || !Number.isInteger(r.bytes) || r.bytes <= 0)) fail('screenshot receipt denominator');
  const imageFiles = new Set(result.images.map(r => r.file));
  const summaries = [], failures = [], presentationCoverage=[], sensitivityCoverage=[];
  const checkScenario = scenario => {
    const row = result.data.find(r => r.name === scenario.name), label = scenario.name;
    if (!row || row.kind !== scenario.kind || row.frames !== scenario.frames || row.hz !== (scenario.hz || 60) || typeof row.driver !== 'string' || !row.driver || !Array.isArray(row.samples) || row.samples.length !== scenario.frames) fail('frame denominator ' + label);
    // Empty geometry is admitted only after explicit native presentation proof.
    for(const r of (Array.isArray(row.renders)?row.renders:[]))
      assertPresentationGeometry(r?.geometry,classifySubmergedPresentation(r?.presentation));
    numericTree(row, label);
    for (const [i, s] of row.samples.entries()) {
      if (s.frame !== i || typeof s.visible !== 'boolean' || s.visualGameplayInvariant !== true || !s.snapshots || CATALOG_MODULES.some(([id]) => !Object.hasOwn(s.snapshots, id))) fail('native frame identity ' + label);
      vector(s.ik, 4, label + '.IK'); vector(s.root, 3, label + '.root'); vector(s.velocity, 3, label + '.velocity');
      for (const k of ['length', 'minimum', 'maximum', 'l1']) finite(s.pose?.[k], label + '.pose.' + k);
      if (s.pose.length < 100 || s.pose.l1 <= 0) fail('empty native pose ' + label);
      for (const side of ['left', 'right']) {
        vector(s.hands?.[side], 3, label + '.hand');
        const g = s.grip?.[side];
        if (typeof g?.held !== 'boolean') fail('grip owner ' + label);
        finite(g.gap, label + '.grip'); finite(g.weight, label + '.gripWeight');
        finite(g.explicitTarget, label + '.nativeExplicitHandTarget'); finite(g.swapped, label + '.nativeSubSwap');
        if (g.held && (g.weight <= .999 || g.explicitTarget > .001 || g.swapped > .001)) fail('native grip owner mismatch ' + label);
        // Detachment is decided by native pose weights, never by a scenario
        // label invented to excuse a held-hand/contact failure.
        if (s.visible && s.kidScale > .999 && g.held && (g.gap >= .025 || s.ik[side === 'left' ? 0 : 1] >= .025)) fail('native held grip / reach ' + label + ' frame ' + i + ' ' + side);
      }
      if (!Array.isArray(s.feet) || s.feet.length !== 2) fail('native foot denominator ' + label);
      for (const f of s.feet) {
        if (typeof f.planted !== 'boolean' || (f.authority && !['native','source'].includes(f.authority))) fail('foot identity ' + label);
        if (f.authority === 'source') {
          if (typeof f.contactIntent !== 'boolean') fail('source contact identity ' + label);
          finite(f.soleClearance, label + '.sourceSoleClearance');
          if (f.planted && (!f.contactIntent || f.contactWeight < .999)) fail('source planted without full physical lock ' + label);
        }
        for (const k of ['actual', 'expected', 'contact', 'normal']) vector(f[k], 3, label + '.ankle.' + k);
        finite(f.error, label + '.ankleError'); finite(f.drift, label + '.plantDrift');
        finite(f.contactWeight, label + '.nativeContactWeight');
        if (!Number.isInteger(f.contactEpoch) || f.contactEpoch < 0) fail('native contact epoch ' + label);
        if (s.visible && s.kidScale > .999 && s.walkActive && f.planted && f.contactWeight > .999 && (f.error >= .001 || f.drift > 1e-8)) fail('planted native walking contact ' + label + ' frame ' + i);
      }
    }
    const expected = catalogRenderFrames(scenario, row.samples);
    if (!Array.isArray(row.renders) || row.renders.length !== expected.length || new Set(row.renders.map(r => r.frame)).size !== expected.length || expected.some(f => !row.renders.some(r => r.frame === f))) fail('render frame denominator ' + label);
    let expectedHiddenBodySamples=0, expectedHiddenRigSamples=0, visiblePixelPasses=0;
    for (const r of row.renders) {
      const presentation=classifySubmergedPresentation(r.presentation);
      expectedHiddenBodySamples+=Number(presentation.expectedHiddenBody); expectedHiddenRigSamples+=Number(presentation.emptyRigAdmissible);
      const sample = row.samples[r.tick];
      if (!sample || r.presentation.rootVisible!==sample.visible||r.presentation.grounded!==sample.grounded||r.visible !== sample.visible || r.shaderErrors !== 0 || !Array.isArray(r.programs) || !r.programs.length || r.programs.some(p => p.linked !== true || p.vertexCompiled !== true || p.fragmentCompiled !== true)) fail('shader compiled denominator ' + label);
      if (!Array.isArray(r.materials) || sample.visible && !presentation.emptyRigAdmissible && !r.materials.length || r.materials.some(m => typeof m.type !== 'string' || m.linked !== true || m.vertexCompiled !== true || m.fragmentCompiled !== true)) fail('native material shader denominator ' + label);
      if(r.glint)pixels(r.glint,label+'.glint',true);
      pixels(r.rig, label, !sample.visible?false:presentation.emptyRigAdmissible?null:true);
      visiblePixelPasses+=Number(sample.visible&&!presentation.emptyRigAdmissible&&r.rig.changedPixels>=16);
      for (const k of ['indexedVertices', 'triangles', 'skinnedVertices', 'meshes']) finite(r.geometry?.[k], label + '.geometry.' + k);
      assertPresentationGeometry(r.geometry,presentation);
      if(sample.kidScale>.999&&r.geometry.skinnedVertices<100)fail('actual skinned geometry denominator '+label);
      presentationCoverage.push({...presentation,visiblePixelPass:sample.visible&&r.rig.changedPixels>=16,indexedGeometryPass:r.geometry.indexedVertices>=100&&r.geometry.triangles>=30&&r.geometry.meshes>=1});
      if (!imageFiles.has(r.image) || !imageFiles.has(r.hiddenImage)) fail('screenshot denominator ' + label);
    }
    if (!imageFiles.has(row.contactSheet)) fail('contact-sheet denominator ' + label);
    if (!row.cleanup || row.cleanup.detached !== true || row.cleanup.ownedMaterials < 5 || row.cleanup.disposedMaterials !== row.cleanup.ownedMaterials || row.cleanup.glints !== row.cleanup.disposedGlints || row.cleanup.cleanStates !== true || row.cleanup.secondDisposeStable !== true) fail('unclean-disposal ' + label);
    const count = fn => row.samples.filter(fn).length;
    const phase = (id, p) => count(s => s.snapshots[id]?.phase === p);
    const need = (condition, message) => { if (!condition) fail(message + ' ' + label); };
    const renderPhase = (id, p) => row.renders.some(r => r.visible && row.samples[r.tick].snapshots[id]?.phase === p);
    const requiredPhases = label === 'ordinary-aimed-jump' ? ['jump', ['rise', 'apex', 'fall']]
      : label === 'hard-landing-recovery' ? ['landing', ['absorb', 'recover']]
      : label === 'wall-surge-ready-crest' ? ['wall', ['charge', 'launch', 'crest']]
      : label === 'form-both-directions-interrupt' ? ['form', ['dive', 'emerge']]
      : label === 'dualies-roll-lock-interrupt' ? ['dualies', ['roll', 'plant']]
      : label.startsWith('roller-') ? ['roller-detail', ['startup', 'swing', 'recovery']]
      : label.startsWith('superjump-') ? ['superjump', ['charge', 'takeoff', 'flight', 'descent', 'touchdown']]
      : label.startsWith('squidroll-') ? ['squidroll', ['roll']]
      : label === 'hit-spawn-reset' ? ['hit-spawn', ['entry', 'protected', 'expiry']]
      : label.startsWith('victory-') ? ['emotes', ['action', 'hold']]
      : label === 'native-slam-phases' ? ['special', ['rise', 'hang', 'fall', 'slam-recovery']]
      : label === 'native-storm-deploy' ? ['special', ['storm-hold', 'storm-deploy', 'storm-recovery']] : null;
    if (requiredPhases) for (const p of requiredPhases[1]) need(renderPhase(requiredPhases[0], p), 'phase RGB sample ' + p);
    if (label === 'carry-walk-fire-return' || scenario.hz) {
      need(count(s => s.snapshots.carry?.active && s.grip.left.held) >= (scenario.hz ? 40 : 200), 'supported carry denominator');
      if (row.samples.some(s => s.sourceMotionActive)) {
        // The BFRES-inspired stance has a shorter authored duty window than
        // native procedural gait. Denominators scale with the REAL measured
        // clock ticks, never a scene name or rendering frame rate. Both an
        // actual native-Actor locomotion drive and a settled source anchor
        // must be present; simply floating the sole cannot pass the gate.
        const gaitTicks=count(s => s.walkActive);
        // A foot can finish settling after the stick returns to neutral.
        // Count REAL anchored support across the sampled interval, while the
        // independent gaitTicks requirement proves that movement occurred.
        const stanceTicks=count(s => s.feet.some(f => f.authority==='source' && f.contactIntent && f.contactWeight>.05));
        const lockedTicks=count(s => s.feet.some(f => f.authority==='source' && f.planted && f.contactWeight>.999));
        need(gaitTicks>=Math.min(20,Math.floor(row.samples.length/2)), 'source locomotion clock denominator');
        need(stanceTicks>=Math.max(8,Math.floor(gaitTicks*.22)), 'sourced walking stance denominator');
        need(lockedTicks>=Math.max(3,Math.floor(gaitTicks*.065)), 'sourced settled support denominator');
      } else need(count(s => s.walkActive && s.feet.some(f => f.planted && f.contactWeight > .999)) >= 20, 'native walking contact denominator');
    }
    if (label === 'ordinary-aimed-jump') {
      for (const p of ['rise', 'apex', 'fall']) need(phase('jump', p) >= 1, 'ordinary jump phase ' + p);
      need(count(s => s.snapshots.jump?.weight > .1) >= 5 && phase('landing', 'recover') >= 1 && row.samples.at(-1).snapshots.jump?.active === false, 'jump/landing completion');
    }
    if (label === 'hard-landing-recovery') need(phase('landing', 'recover') >= 3 && count(s => s.snapshots.landing?.drop > .02) >= 2 && row.samples.at(-1).snapshots.landing?.compression === 0, 'landing absorb/recovery');
    if (label === 'swim-turn-brake') need(count(s => s.snapshots.swim?.active) >= 90 && Math.max(...row.samples.map(s => Math.abs(s.snapshots.swim?.bank || 0))) > .05 && row.samples.at(-1).snapshots.swim?.power < .01, 'swim turn/brake');
    if (label === 'wall-surge-ready-crest') need(phase('wall', 'charge') >= 20 && count(s => s.snapshots.wall?.ready && s.snapshots.wall?.glow > 0) >= 1 && phase('wall', 'launch') >= 1 && phase('wall', 'crest') >= 1 && row.renders.some(r => r.glint?.changedPixels > 0), 'native surge readiness/launch/crest');
    if (label === 'form-both-directions-interrupt') need(phase('form', 'dive') >= 5 && phase('form', 'emerge') >= 5 && count(s => s.snapshots.form?.reversing) >= 1 && count(s => s.snapshots.form?.actionBlocked) >= 1, 'form directions/reversal/interruption');
    if (label === 'dualies-roll-lock-interrupt') validateCatalogDualies(row);
    if (label.startsWith('roller-')) need(phase('roller-detail', 'startup') >= 1 && phase('roller-detail', 'recovery') >= 2 && row.events.filter(e => e.name === 'fireFlick').length === 1 && (label.includes('horizontal') ? count(s => s.rolling) >= 10 : count(s => s.snapshots['roller-detail']?.vertical) >= 10), 'native roller startup/release/recovery/push');
    if (label.startsWith('superjump-')) need(phase('superjump', 'charge') >= 10 && phase('superjump', 'flight') >= 10 && phase('superjump', 'descent') >= 1 && phase('superjump', 'touchdown') >= 1 && row.samples.at(-1).snapshots.superjump?.phase === null, 'native superjump flight/landing');
    if (label.startsWith('squidroll-')) need(phase('squidroll', 'roll') >= 5 && row.samples.at(-1).snapshots.squidroll?.phase === null && (label.endsWith('finish') || row.samples[13].snapshots.squidroll?.phase === null), 'roll finish/interruption');
    if (label === 'hit-spawn-reset') need(count(s => s.hp < 100) >= 1 && phase('hit-spawn', 'protected') >= 5 && row.samples.at(-1).snapshots['hit-spawn']?.coating === 0 && row.renders.some(r => r.coating?.changedPixels > 0), 'native damage/spawn coating/reset');
    if (label === 'quiet-idle-held-sub') need(count(s => s.snapshots.idle?.quiet) >= 10 && count(s => s.heldBomb && !s.grip.left.held) >= 10 && row.events.filter(e => e.name === 'throwBomb').length === 1 && row.samples.at(-1).snapshots.carry?.active, 'idle/sub detachment/return');
    if (label.startsWith('victory-')) need(phase('emotes', 'action') >= 20 && phase('emotes', 'hold') >= 10 && count(s => s.dance === 'lobby_pose') >= 20 && row.renders.some(r => row.samples[r.tick].dance === null && row.samples[r.tick].danceWeight > .01) && row.renders.some(r => row.samples[r.tick].dance === 'lobby_pose'), 'victory hold/fade/lobby');
    if (label === 'native-slam-phases') {
      for (const p of ['rise', 'hang', 'fall', 'slam-recovery']) need(phase('special', p) >= 1, 'native special ' + p);
      need(row.samples.at(-1).snapshots.special?.phase === null, 'special expiry');
      const returned = row.samples.filter(s => s.snapshots.special?.phase === null && s.grounded && s.kidScale > .999 && Math.hypot(s.velocity[0], s.velocity[2]) > 1);
      need(returned.length >= 30 && returned.every(s => s.walkActive), 'post-special native walking owner');
    }
    if (label === 'native-storm-deploy') need(row.events.filter(e => e.name === 'throwStorm').length === 1 && phase('special', 'storm-hold') >= 5 && phase('special', 'storm-deploy') >= 5 && phase('special', 'storm-recovery') >= 1 && row.samples.at(-1).snapshots.special?.phase === null, 'native Storm deploy/recovery');
    if (label === 'gaze-face-actions') { for (const mode of ['fire', 'sub-aim', 'throw']) need(count(s => s.snapshots.face?.mode === mode) >= 2, 'native face ' + mode); need(count(s => s.snapshots.face?.blink.some(x => x > .5)) >= 1 && row.renders.some(r => r.face?.changedPixels > 0), 'native face/blink RGB'); }
    if (label === 'lifecycle-interruptions') need(['form', 'sub', 'dance', 'reset', 'death', 'hide', 'weapon'].every(name => row.transitions.includes(name)) && row.renders.some(r => !r.visible) && row.samples.at(-1).visible, 'lifecycle interruption denominator');
    const pausePresentation=classifySubmergedPresentation(row.pause?.presentation);
    if(!Number.isInteger(row.pause?.nativeDrawCount)||row.pause.nativeDrawCount<0)fail('pause native draw denominator '+label);
    const hiddenSensitivity=pausePresentation.emptyRigAdmissible&&row.pause?.nativeDrawCount===0;
    if (!row.pause || row.pause.unchangedClocks !== true || row.pause.unchangedRig !== true
        || (hiddenSensitivity ? row.pause.nativeVertexShaders!==null||row.pause.vertexPrograms!==0||row.pause.sensitivityMeasured!==false : row.pause.nativeVertexShaders!==true||row.pause.vertexPrograms<1||row.pause.sensitivityMeasured!==true)
        || row.pause.measurement !== 'native-vertex-flat-colour' || row.pause.sameRgb.changedPixels !== 0)
      fail('pause denominator ' + label);
    if (!Array.isArray(row.pause.vertexSources) || row.pause.vertexSources.length !== row.pause.vertexPrograms
        || row.pause.vertexSources.some(p => !/^[a-f0-9]{64}$/.test(p.nativeSHA256) || p.nativeSHA256 !== p.controlledSHA256
            || !/^[a-f0-9]{64}$/.test(p.rawNativeSHA256) || !/^[a-f0-9]{64}$/.test(p.rawControlledSHA256)
            || (p.rawNativeSHA256 !== p.rawControlledSHA256 && p.nameOnlyDifference !== true)))
      fail('pause native vertex shader identity ' + label);
    pixels(row.pause.sameRgb, label + '.pause', false);
    // Native beauty shaders are retained as a diagnostic; their repeated
    // subpixel shading varies even with identical native pose and clocks.
    pixels(row.pause.wholeSceneRgb, label + '.pause-beauty', null);
    // Expected-hidden terminal bodies cannot prove vertex sensitivity. Record
    // them as unmeasured, never as visible passes; mandatory human/dry positive
    // controls below still require native vertex shader identity and moved RGB.
    pixels(row.pause.movedRigRgb, label + '.pause-counterexample', hiddenSensitivity?false:true);
    sensitivityCoverage.push({...pausePresentation,visiblePixelPass:!hiddenSensitivity&&row.pause.movedRigRgb.changedPixels>=16,indexedGeometryPass:!hiddenSensitivity&&row.pause.vertexPrograms>0});
    for (const key of ['image', 'repeatedImage', 'movedImage', 'beautyImage', 'repeatedBeautyImage'])
      if (!imageFiles.has(row.pause[key])) fail('pause screenshot denominator ' + label);
    if (!row.zeroDt || row.zeroDt.unchangedClocks !== true || row.zeroDt.gameplayInvariant !== true) fail('zero-dt native clock/physics invariant ' + label);
    finite(row.zeroDt.poseDelta, label + '.zeroDt.poseDelta');
    const contacts = row.samples.flatMap(s => Object.values(s.grip).filter(g => g.held).map(g => g.gap));
    summaries.push({ expectedHiddenBodySamples,expectedHiddenRigSamples,visiblePixelPasses,unmeasuredHiddenSensitivity:Number(hiddenSensitivity), name: label, frames: row.samples.length, renderPairs: row.renders.length, visibleFrames: count(s => s.visible), heldHandSamples: contacts.length, maximumHeldGrip: contacts.length ? Math.max(...contacts) : null, nativeIKMaximum: Math.max(...row.samples.flatMap(s => s.ik)) });
  };
  // A real candidate can have multiple composition failures. Audit every case
  // before failing publication, so the first walking error hides no other gate.
  for (const scenario of CATALOG_SCENARIOS) try { checkScenario(scenario); } catch (e) { failures.push(e.message); }
  const cadence = result.data.filter(r => r.name.startsWith('cadence-'));
  if (cadence.some(r => r.displayFrames !== r.hz || r.clockTicks !== 60) || new Set(cadence.map(r => r.traceHash)).size !== 1) failures.push('30/60/120Hz native output equality');
  if (result.previewRates?.length !== 3 || result.previewRates.some((r, i) => r.hz !== [30, 60, 120][i] || r.frames !== r.hz || r.finite !== true)) failures.push('direct variable-dt preview denominator');
  if (!result.cleanup?.fixtureTextureDisposals?.some(t => t.labels?.includes('compiled-uniform.dfgLUT') && t.wasLive === true && t.remainsLive === false) || result.cleanup.fixtureTextureDisposals.some(t => t.remainsLive !== false)) failures.push('compiled texture disposal proof');
  if (result.cleanup?.rendererDisposed !== true || result.cleanup.domRemoved !== true || result.cleanup.geometries !== 0 || result.cleanup.textures !== 0) failures.push('unclean-disposal renderer');
  try { assertPresentationCoverage(presentationCoverage,['human','dry-squid','airborne-squid']); assertPresentationCoverage(sensitivityCoverage,['human','dry-squid']); } catch(error) { failures.push(error.message); }
  if (failures.length) fail('gate failures:\n' + failures.join('\n'));
  return summaries;
}

// This function is serialized into the browser; all classes below are imported
// from the immutable built graph, with no surrogate Actor, Runner or IK.
// Diagnostic inputs use native admission and visibility; no runner state is forced.
export function catalogDualiesInput(frame, actor, character, THREE) {
  const input = { fire: frame < 145 || frame === 190, sub: frame >= 115 && frame < 132 || frame >= 155 && frame < 165 };
  if (frame === 0 || frame === 110 || frame === 190) {
    actor.intent.fire = true;
    if (!actor.weaponRunner.tryDodge(new THREE.Vector3(1, 0, 0))) throw Error('Native dodge refused at ' + frame);
  }
  if (actor.weaponRunner.dodgeVel(actor.vel)) actor.pos.addScaledVector(actor.vel, 1 / 60); else actor.vel.set(0, 0, 0);
  if (frame === 195) character.setVisible(false);
  if (frame === 198) character.setVisible(true);
  return input;
}
// A natural drop has #479's horizontal grace. This named vertical scenario
// first uses an accepted native jump so its mode is chosen by the real owner.
export function catalogRollerVerticalLaunch(actor) {
  actor.intent.jump = true;
  try { actor.update(1 / 60); } finally { actor.intent.jump = false; }
  if (actor.grounded || !actor.s3JumpAirborne) throw Error('Native vertical Roller jump refused');
}
export function validateCatalogDualies(row) {
  for (const s of row.samples) {
    const d = s.dualiesAction;
    if (!d || !['subRequested','aimingSub','dodge'].every(k => typeof d[k] === 'boolean') || !Number.isFinite(d.lockT) || d.lockT < 0) fail('dualies action trace denominator');
  }
  const at = frame => row.samples.find(s => s.frame === frame);
  const phase = s => s?.snapshots.dualies?.phase;
  if (row.samples.filter(s => phase(s) === 'roll').length < 5 || row.samples.filter(s => phase(s) === 'plant').length < 10 || !row.events.some(e => e.name === 'fireDualies')) fail('actual dualies roll/lock');
  for (const frame of [115, 125]) {
    const s = at(frame), d = s?.dualiesAction;
    if (!d?.subRequested || d.aimingSub !== false || s.snapshots.dualies?.blockedRoll !== false || (frame === 115 ? !d.dodge || phase(s) !== 'roll' : !(d.lockT > 0) || phase(s) !== 'plant')) fail('dualies rejected sub must preserve committed action');
  }
  for (const frame of [160, 164]) {
    const s = at(frame), d = s?.dualiesAction;
    if (!d?.subRequested || d.aimingSub !== true || d.dodge !== false || d.lockT > 1e-10 || phase(s) !== null) fail('dualies admitted sub must own presentation');
  }
  if (row.events.some(e => e.name === 'fireDualies' && e.frame >= 155 && e.frame < 165)) fail('dualies main fire during admitted sub');
  for (const frame of [195, 198]) {
    const s = at(frame);
    if (!s?.dualiesAction?.dodge || s.visible !== (frame === 198) || s.snapshots.dualies?.blockedRoll !== true || phase(s) !== null) fail('dualies visibility interruption must not replay same roll');
  }
  const end = row.samples.at(-1);
  if (end.dualiesAction?.dodge !== false || end.dualiesAction?.lockT > 1e-10) fail('dualies final action tail incomplete');
}

export function catalogTurfFinishProbe(Match, G) {
  const priorPaint = G.paint, priorNet = G.netm;
  let reads = 0;
  const coverage = [.51, .49];
  try {
    G.paint = { coverage() { reads++; return coverage; } }; G.netm = null;
    const match = Object.assign(Object.create(Match.prototype), { state: 'playing', stateT: 0, follower: false, bossMode: null, local: null });
    match.setState('finish');
    const captured = match.s3FinishCoverage ? [...match.s3FinishCoverage] : null;
    const frozen = Object.isFrozen(match.s3FinishCoverage);
    coverage[0] = .4; coverage[1] = .6;
    match._judge();
    return { captured, frozen, judged: [...match.result.coverage], winner: match.result.winner, reads, state: match.state };
  } finally { G.paint = priorPaint; G.netm = priorNet; }
}
export function validateCatalogTurfFinish(proof) {
  if (!proof || JSON.stringify(proof.captured) !== '[0.51,0.49]' || JSON.stringify(proof.judged) !== '[0.51,0.49]' || proof.frozen !== true || proof.winner !== 0 || proof.reads !== 1 || proof.state !== 'judge') fail('native Turf finish/judge proof');
}

async function runCatalog({ prefix, scenarios, modules, contentHash, footLayout, wallHeight }) {
  const THREE = await import('three');
  const profile = await fetch(prefix + 'patches/splatoon3/profile.json').then(r => r.json());
  const { install } = await import(prefix + 'patches/splatoon3/runtime/install.mjs');
  const api = install(profile), { Actor, Character, Projectiles, Physics, G, CHARACTER_CHANNELS: C, CHARACTER_FOOT_METRICS: F } = api;
  // Install the same post-install S3 owners used by bootstrap.mjs. These
  // modules are genuinely active in the shipped game, not optional imports.
  // An isolated catalog must exercise their runtime and network graphs too.
  const [
    { installIssueFiveHotfixA }, { installIssueFiveHotfixB }, { installIssueFiveHotfixC },
    { installDisconnectFidelity }, { installSlosherIntermediatePaint },
    { installIssueEightFollowup },
  ] = await Promise.all([
    import(prefix + 'patches/splatoon3/runtime/issue-five-hotfix-a.mjs'),
    import(prefix + 'patches/splatoon3/runtime/issue-five-hotfix-b.mjs'),
    import(prefix + 'patches/splatoon3/runtime/issue-five-hotfix-c.mjs'),
    import(prefix + 'patches/splatoon3/runtime/disconnect-fidelity.mjs'),
    import(prefix + 'patches/splatoon3/runtime/slosher-intermediate-paint.mjs'),
    import(prefix + 'patches/splatoon3/runtime/issue-eight-followup.mjs'),
  ]);
  installIssueFiveHotfixA(api, profile);
  installIssueFiveHotfixB(api, profile);
  installIssueFiveHotfixC(api, profile);
  installDisconnectFidelity(api);
  installSlosherIntermediatePaint(api, profile);
  installIssueEightFollowup(api);
  // Ranked bootstrap ships a separate module graph, but this isolated Turf
  // motion fixture never enters the ranked bootstrap path. Load and verify its
  // immutable emitted graph without changing the Turf fixture's behaviour.
  const audioGraph=await globalThis.catalogAudioGraph(prefix);
  // Custom match rules and detailed results are installed by composed main.js,
  // which this isolated fixture never boots. Load the exact emitted modules
  // (no top-level side effects) so the installed-graph byte audit covers them.
  const [customMatch,matchInsights,resultsDetail]=await Promise.all(['custom-match','match-insights','results-detail']
    .map(name=>import(prefix+'patches/splatoon3/runtime/'+name+'.mjs')));
  if(typeof customMatch.installCustomMatch!=='function'||typeof customMatch.installCustomMatchMenus!=='function'||
     typeof matchInsights.installMatchInsights!=='function'||typeof resultsDetail.installResultsDetail!=='function')
    throw Error('Catalog main-owned custom match/result modules missing');
  // One real module Worker, retaining the external probe's original protocol.
  audioGraph.prewarmWorkers.push(await globalThis.catalogChargeWorker(prefix));
  // Production bomb FX is activated through the main FX hook graph, outside
  // this isolated motion-only fixture. Verify the real event selectors and
  // include the immutable emitted module in the independent graph audit.
  const { bombCuePresentation, drawAutobombScan } = await import(prefix + 'patches/splatoon3/runtime/bomb-cues.mjs');
  const safeBombCue = bombCuePresentation({ ghost:false, s3Resolved:null, s3FuseTotal:0 },
    {bomb:{radius:2,fuse:6}}, {});
  if(safeBombCue.id!=='bomb' || safeBombCue.radius!==2 || safeBombCue.fuse!==6 ||
    !safeBombCue.warning || !safeBombCue.follows || typeof drawAutobombScan!=='function')
    throw Error('Native Splat Bomb presentation selector mismatch');
  const { installRanked } = await import(prefix + 'patches/splatoon3/runtime/ranked/install.mjs');
  if (typeof installRanked !== 'function') throw Error('Ranked runtime installer missing');
  // Exercise the real Match dependency entry, including its deadline helper.
  const { Match } = await import(prefix + 'src/game/match.js');
  const turfFinish = globalThis.catalogTurfFinishProbe(Match, G);
  // The Boss entry owns the storm volume helper outside the Turf graph.
  // Load the real owner so its immutable dependency is observed as well.
  const { Boss } = await import(prefix + 'src/boss/boss.js');
  if(typeof Boss!=='function'||typeof Boss.prototype.rain!=='function')throw Error('Installed Boss rain owner missing');
  // Prefer native named exports. Only older frozen builds need the strictly
  // source-verified adjacent-slot fallback, never an unverified inferred index.
  const contactChannels = footLayout.named ? [C.WPL, C.WPR] : [C.WPL ?? C.STAB - footLayout.leftBeforeStab, C.WPR ?? C.STAB - footLayout.rightBeforeStab];
  if (!contactChannels.every(Number.isInteger)) throw Error('Native foot channel exports missing');
  const snapshots = {};
  for (const [id, snapshot] of modules) snapshots[id] = (await import(prefix + 'patches/splatoon3/runtime/' + id + '-motion.mjs'))[snapshot];
  const { walkActive } = await import(prefix + 'patches/splatoon3/runtime/walk.mjs');
  const { beforeActions } = await import(prefix + 'patches/splatoon3/runtime/movement.mjs');
  const { isStormHolding, updateStormHold } = await import(prefix + 'patches/splatoon3/runtime/storm-effects.mjs');
  const { FixedClock } = await import(prefix + 'patches/splatoon3/runtime/clock.mjs');
  const { advanceSpawnProtection } = await import(prefix + 'patches/splatoon3/runtime/respawn-lifecycle.mjs');
  // src/main.js imports runtime/map-reveal.mjs for the Turf Map HUD; load it
  // in the catalog realm as well so immutable installed-graph receipts cover it.
  const { enemyRevealedOnMap } = await import(prefix + 'patches/splatoon3/runtime/map-reveal.mjs');
  if (typeof enemyRevealedOnMap !== 'function' || enemyRevealedOnMap({ alive: true, hp: 100, maxHp: 100 }, 100) !== false || enemyRevealedOnMap({ alive: true, hp: 82, maxHp: 100 }, 100) !== true) throw Error('Installed map-reveal helper mismatch');
  // src/main.js also imports the death-card helper; load it in this isolated
  // production catalog realm so installed-graph receipts cover the emitted module.
  const { splatCardText } = await import(prefix + 'patches/splatoon3/runtime/death-card.mjs');
  const deathCardProbe = splatCardText('water', null, value => value);
  if (deathCardProbe?.cause !== 'the sea' || deathCardProbe?.who !== null) throw Error('Installed death-card helper mismatch');
  // Offline matches load the match owner (with its view and bridge) on demand and
  // run match-simulation in the Worker; load the emitted modules here as well.
  const matchOwner = await import(prefix + 'patches/splatoon3/runtime/match-owner.mjs');
  const matchSimulation = await import(prefix + 'patches/splatoon3/runtime/match-simulation.mjs');
  // Production loads this owner (and its ink log) once a Worker match is running.
  await import(prefix + 'patches/splatoon3/runtime/native-context-resume.mjs');
  if (typeof matchOwner.prepare !== 'function' || typeof matchSimulation.listen !== 'function') throw Error('Installed match Worker entry mismatch');
  const { FIST_OFFSET, GRIP_HOLE_L } = await import(prefix + 'src/game/character-weapons.js');
  const methods = [Character, Actor, api.WeaponRunner].flatMap(Type => Reflect.ownKeys(Type.prototype).filter(k => typeof Object.getOwnPropertyDescriptor(Type.prototype, k).value === 'function').map(key => [Type.prototype, key, Type.prototype[key]]));
  const iframe = document.createElement('iframe'); iframe.src = '/motion-catalog'; document.body.appendChild(iframe);
  await new Promise((resolve, reject) => { iframe.onload = resolve; iframe.onerror = reject; });
  for (const [id, , installer] of modules) {
    const duplicate = await iframe.contentWindow.eval('import(' + JSON.stringify(prefix + 'patches/splatoon3/runtime/' + id + '-motion.mjs') + ')');
    duplicate[installer](api, profile);
  }
  const duplicateRealm = { modules: modules.length, unchanged: methods.every(([p, k, fn]) => p[k] === fn) }; iframe.remove();
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#dfe7e9');
  const camera = new THREE.OrthographicCamera(-1.4, 1.4, 1.05, -1.05, .01, 300);
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  renderer.setSize(960, 720); renderer.setPixelRatio(1); document.body.appendChild(renderer.domElement);
  const gl = renderer.getContext(), debug = gl.getExtension('WEBGL_debug_renderer_info');
  // The build frees both shader objects as soon as a program has linked. Read
  // their compile status and source at the link itself, while they are attached.
  const linkedShaders = new WeakMap(), linkProgram = gl.linkProgram;
  gl.linkProgram = function (program) {
    linkProgram.call(gl, program);
    const row = {};
    for (const shader of gl.getAttachedShaders(program)) row[gl.getShaderParameter(shader, gl.SHADER_TYPE) === gl.VERTEX_SHADER ? 'vertex' : 'fragment'] = { compiled: gl.getShaderParameter(shader, gl.COMPILE_STATUS) === true, source: gl.getShaderSource(shader) };
    linkedShaders.set(program, row);
  };
  const defaultDither = gl.isEnabled(gl.DITHER); gl.disable(gl.DITHER);
  // Read the same explicit single-sample framebuffer for every pair. Canvas
  // drawing buffers may rotate between render calls; preserve native shaders.
  const pixelTarget = new THREE.WebGLRenderTarget(960, 720, { samples: 0 });
  pixelTarget.texture.colorSpace = THREE.SRGBColorSpace;
  renderer.setRenderTarget(pixelTarget);
  const evidenceCanvas = document.createElement('canvas'); evidenceCanvas.width = 960; evidenceCanvas.height = 720;
  const evidenceContext = evidenceCanvas.getContext('2d');
  function frameImage() {
    const rgba = pixels(), flipped = new Uint8ClampedArray(rgba.length);
    for (let y = 0; y < 720; y++) flipped.set(rgba.subarray(y * 960 * 4, (y + 1) * 960 * 4), (719 - y) * 960 * 4);
    evidenceContext.putImageData(new ImageData(flipped, 960, 720), 0, 0);
    return evidenceCanvas.toDataURL('image/png');
  }

  const gpu = { renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), version: gl.getParameter(gl.VERSION), contextLost: gl.isContextLost(), pixelControls: { defaultDither, dither: gl.isEnabled(gl.DITHER), samples: pixelTarget.samples, target: 'explicit-srgb-rgba8' } };
  const ownedGeometries = new Set(), allMaterials = new Set(), fixtureTextures = new Set(), textureLabels = new Map();
  const floor = { id: 0, solid: true, center: new THREE.Vector3(0, -.5, 0), half: new THREE.Vector3(200, .5, 200), faces: [-1, -1, -1, -1, -1, -1], axes: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)], aabbMin: new THREE.Vector3(-200, -1, -200), aabbMax: new THREE.Vector3(200, 0, 200) };
  const wall = { id: 1, solid: true, center: new THREE.Vector3(0, wallHeight / 2, -.7), half: new THREE.Vector3(3, wallHeight / 2, .2), faces: [0, 0, 0, 0, 0, 0], axes: floor.axes, aabbMin: new THREE.Vector3(-3, 0, -.9), aabbMax: new THREE.Vector3(3, wallHeight, -.5) };
  const level = { blocks: [floor], faces: [{ origin: new THREE.Vector3(), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 1, 0) }], groundHeight: () => 0, spawnPads: [new THREE.Vector3(), new THREE.Vector3(0, 0, 20)], pointInside: () => false, queryBlocks: (_a, _b, _c, _d, out) => { out.length = 0; out.push(...level.blocks.map(b => b.id)); return out; } };
  Object.assign(G, { scene, camera, renderer, settings: { quality: 'high', shadows: false }, mode: 'match', actors: [], time: 0, teamColors: [new THREE.Color('#ff8a14'), new THREE.Color('#2f5bff')], level, paint: { sample: () => 1, splat: () => 0 }, match: { playing: () => true, canRespawn: () => false }, physics: new Physics(level) });
  scene.add(new THREE.HemisphereLight(0xffffff, 0x667477, 2.2));
  const light = new THREE.DirectionalLight(0xffffff, 2.5); light.position.set(3, 5, 4); scene.add(light);
  const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0xbfcbd0, roughness: 1 }));
  groundMesh.rotation.x = -Math.PI / 2; groundMesh.position.y = -.004; scene.add(groundMesh);
  const projectiles = G.projectiles = new Projectiles(scene), data = [], images = [], previewRates = [];
  const digest = async v => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(v))))).map(x => x.toString(16).padStart(2, '0')).join('');
  const pixels = () => { const p = new Uint8Array(960 * 720 * 4); renderer.readRenderTargetPixels(pixelTarget, 0, 0, 960, 720, p); return p; };
  const save = async (name, image) => { const receipt = await globalThis.catalogSaveImage(name, image); images.push(receipt); return receipt.file; };
  async function contactSheet(row) {
    const canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = Math.ceil(row.renders.length / 2) * 204;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#e5ebed'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const [i, render] of row.renders.entries()) {
      const x = i % 2 * 480, y = Math.floor(i / 2) * 204;
      for (const [j, file] of [render.image, render.hiddenImage].entries()) {
        const img = new Image(); img.src = await globalThis.catalogReadImage(file); await img.decode(); ctx.drawImage(img, x + j * 240, y + 24, 240, 180);
      }
      ctx.fillStyle = '#182b35'; ctx.font = '12px sans-serif'; ctx.fillText('frame ' + render.frame + ' / visible · hidden / RGB pixels ' + render.rig.changedPixels, x + 4, y + 16);
    }
    return save(row.name + '-contact-sheet', canvas.toDataURL('image/png'));
  }
  const snap = ch => Object.fromEntries(Object.entries(snapshots).map(([id, fn]) => [id, fn(ch)]));
  const primitives = object => Object.fromEntries(Object.entries(object).filter(([, v]) => v === null || ['number', 'string', 'boolean'].includes(typeof v)));
  const gameState = a => JSON.stringify({
    // Include all primitive native clocks, rather than a selected timer list.
    actor: a ? primitives(a) : null, pos: a?.pos.toArray(), vel: a?.vel.toArray(), aimDir: a?.aimDir.toArray(), aimPoint: a?.aimPoint.toArray(),
    active: a?.specialActive, jump: a?.superJumpState, input: a?.intent, runner: a ? primitives(a.weaponRunner) : null, actions: a?.s3?.actions, time: G.time,
    projectiles: primitives(projectiles), projectileClocks: Object.fromEntries(Object.entries(projectiles).filter(([, v]) => Array.isArray(v)).map(([k, list]) => [k, list.map(p => p && typeof p === 'object' ? { clocks: primitives(p), pos: p.pos?.toArray(), vel: p.vel?.toArray() } : p)])),
  });
  function collect(root) {
    const texture = (value, label) => {
      if (!value?.isTexture) return;
      fixtureTextures.add(value);
      if (!textureLabels.has(value)) textureLabels.set(value, new Set());
      textureLabels.get(value).add(label);
    };
    root.traverse(node => {
      if (node.geometry) ownedGeometries.add(node.geometry);
      for (const m of Array.isArray(node.material) ? node.material : [node.material]) {
        if (!m) continue;
        allMaterials.add(m);
        for (const [key, value] of Object.entries(m)) texture(value, 'material.' + key);
        // Native MeshPhysicalMaterial's DFG LUT is renderer-bound, rather than
        // an own material map. Capture the actual compiled uniform owner.
        for (const [key, uniform] of Object.entries(renderer.properties.get(m).uniforms || m.uniforms || {}))
          texture(uniform?.value, 'compiled-uniform.' + key);
      }
    });
  }

  function geometry(ch) {
    // getVertexPosition executes real native skinning, but custom vertex-shader
    // squid/eye/lid deformation is evidenced by the compiled RGB render only.
    ch.root.updateMatrixWorld(true); ch.skeleton.update();
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    let indexedVertices = 0, triangles = 0, skinnedVertices = 0, meshes = 0;
    const p = new THREE.Vector3();
    const collectorDiagnostic={rootVisible:ch.root.visible,totalMeshes:0,localVisibleMeshes:0,nativeAncestorVisibleMeshes:0,
      indexedMeshes:0,nonIndexedMeshes:0,instancedMeshes:0,visitedMeshes:0,eligibleIndexedMeshes:0,
      materialEligibleGroups:0,drawRangeEligibleGroups:0,drawRangeEntries:0};
    const knownRole=node=>node===ch.root?'character-root':node===ch.model?'character-model':node===ch.kid?'kid-root':node===ch.squidRoot?'squid-root':node===ch.squid?.pivot?'squid-pivot':node===ch.sourceMotion?.squidRig?.root?'source-squid-rig':node===scene?'scene':node?.isMesh?'mesh':'other-group';
    const vector=node=>node?.scale?.toArray?.()??null;
    collectorDiagnostic.owners={
      modelVisible:ch.model?.visible,kidVisible:ch.kid?.visible,squidVisible:ch.squidRoot?.visible,
      modelScale:vector(ch.model),kidScale:vector(ch.kid),squidScale:vector(ch.squidRoot),
      kidWeight:ch.kidScale,squidWeight:ch.sqScale,formWeight:ch.sourceMotion?.formWeight,
      sourceActive:ch.sourceMotion?.active,sourceStatus:ch.sourceMotion?.status,
      form:ch.form,sourceSquidClip:ch.sourceMotion?.debug?.squid?.name??null,
      sourceSquidFrame:ch.sourceMotion?.debug?.squid?.frame??null,
      humanClips:(ch.sourceMotion?.currentClips||[]).slice(0,4).map(c=>({name:c.name,frame:c.frame,weight:c.weight}))
    };
    collectorDiagnostic.hiddenAncestorChains=[];
    // Read visibility before the EXISTING root-only measurement override below.
    // Do not reveal a child, alter materials, or change any draw range.
    ch.root.traverse(mesh=>{
      if(!mesh.isMesh)return;
      collectorDiagnostic.totalMeshes++;
      if(mesh.visible)collectorDiagnostic.localVisibleMeshes++;
      let visible=true;for(let node=mesh;node;node=node.parent)if(!node.visible){visible=false;break;}
      if(visible)collectorDiagnostic.nativeAncestorVisibleMeshes++;
      else if(collectorDiagnostic.hiddenAncestorChains.length<2){
        const roles=[];let firstHidden=null,node=mesh;
        for(;node&&roles.length<8;node=node.parent){const role=knownRole(node);roles.push({role,visible:node.visible===true});if(firstHidden===null&&node.visible!==true)firstHidden=role;}
        const chain={firstHidden,roles,truncated:!!node};
        if(!collectorDiagnostic.hiddenAncestorChains.some(c=>JSON.stringify(c)===JSON.stringify(chain)))collectorDiagnostic.hiddenAncestorChains.push(chain);
      }
      if(mesh.isInstancedMesh)collectorDiagnostic.instancedMeshes++;
      if(mesh.geometry?.index)collectorDiagnostic.indexedMeshes++;else collectorDiagnostic.nonIndexedMeshes++;
    });
    const visit = mesh => {
      if(mesh.isMesh)collectorDiagnostic.visitedMeshes++;
      if (!mesh.isMesh || mesh.isInstancedMesh || !mesh.geometry?.index) return;
      collectorDiagnostic.eligibleIndexedMeshes++;
      const g = mesh.geometry, index = g.index, start = Math.max(0, g.drawRange.start), end = Math.min(index.count, start + g.drawRange.count);
      const positions = new Map(); // Evaluate each indexed vertex once per mesh/frame.
      let count = 0;
      const groups = g.groups.length ? g.groups : [{ start: 0, count: index.count, materialIndex: 0 }];
      for (const group of groups) {
        const mat = Array.isArray(mesh.material) ? mesh.material[group.materialIndex] : mesh.material;
        if (!mat?.visible) continue;
        collectorDiagnostic.materialEligibleGroups++;
        const entries=Math.max(0,Math.min(end,group.start+group.count)-Math.max(start,group.start));
        if(entries>0){collectorDiagnostic.drawRangeEligibleGroups++;collectorDiagnostic.drawRangeEntries+=entries;}
        for (let i = Math.max(start, group.start); i < Math.min(end, group.start + group.count); i++) {
          const vertex = index.getX(i);
          if (!Number.isInteger(vertex) || vertex < 0 || vertex >= g.attributes.position.count) throw Error('Native index out of bounds');
          if (positions.has(vertex)) p.fromArray(positions.get(vertex));
          else { mesh.getVertexPosition(vertex, p); p.applyMatrix4(mesh.matrixWorld); positions.set(vertex, p.toArray()); }
          if (!p.toArray().every(Number.isFinite)) throw Error('Non-finite actual indexed posed vertex ' + mesh.name);
          for (let j = 0; j < 3; j++) { const v = p.getComponent(j); min[j] = Math.min(min[j], v); max[j] = Math.max(max[j], v); }
          count++;
        }
      }
      if (count) { indexedVertices += count; triangles += Math.floor(count / 3); meshes++; if (mesh.isSkinnedMesh) skinnedVertices += count; }
    };
    // A deliberately hidden rig still has measurable native geometry; its RGB
    // proof is required to be zero, never accepted as visible motion.
    const shown = ch.root.visible; ch.root.visible = true;
    try { ch.root.traverseVisible(visit); } finally { ch.root.visible = shown; }
    const expectedEmpty=indexedVertices===0&&globalThis.classifySubmergedPresentation(globalThis.captureSubmergedPresentation(ch)).emptyRigAdmissible;
    return { indexedVertices, triangles, skinnedVertices, meshes, min:expectedEmpty?null:min, max:expectedEmpty?null:max, collectorDiagnostic };
  }
  function grip(ch, side) {
    const left = side === 'left', w = left && ch.dual ? ch.weapon.left : ch.weapon;
    const bone = ch.bones[left ? 'handL' : 'handR'];
    const authored = w.def[left && ch.dual ? 'inHandL' : 'inHand'];
    // Native spin is around the fist's authored grip axis, not the wrist bone
    // origin. Keep the old socket error as diagnostic; never exempt a dance.
    const hole = left && ch.dual ? GRIP_HOLE_L : FIST_OFFSET;
    const socket = hole.clone().sub(authored.pos).applyQuaternion(authored.quat.clone().invert());
    const rightHeld = !left || ch.dual;
    // Roller support is a palm-hole contact against the newly calibrated
    // underside/forward shaft socket. The wrist-origin error remains a separate
    // diagnostic, so the browser does NOT excuse a detached actual grip.
    const d = w.def, roll = ch._s3RollerGripBlend || 0, handZ = d.gripL?.handZ;
    const rollSupport = left && !ch.dual && ch.weaponKind === 'roller' &&
      ch.kidForm && !ch.dance && !ch.actor?.specialActive &&
      ch.P[C.IKL] > .999 && ch.P[C.LTW] < .001 && !ch.P[C.SPIN] &&
      roll > .001 && d.fold?.pivot && handZ &&
      Math.abs(handZ.x) + Math.abs(handZ.y) < 1e-8 && handZ.z > .999;
    const supportHole = rollSupport ? d.gripL.pos.clone().sub(d.handL.pos)
      .applyQuaternion(d.handL.quat.clone().invert()) : null;
    const socketLocal = rollSupport ? d.gripL.pos.clone() : (rightHeld ? socket : d.handL.pos.clone());
    if (rollSupport)
      socketLocal.z += Number.isFinite(ch._s3RollerSupportAdvance) ? ch._s3RollerSupportAdvance :
        Math.max(0,(d.gripR.pos.z+d.fold.pivot.z)*.5-d.gripL.pos.z)*.15*roll;
    // The rolling right wrist is intentionally advanced along the canonical
    // grip axis; its inverse mount offset keeps this physical socket attached.
    if (!left && !ch.dual && ch.weaponKind === 'roller' && d.modelId === 'roller')
      socketLocal.z += Number.isFinite(ch._s3RollerRightAdvance) ? ch._s3RollerRightAdvance : 0;
    const target = w.off.localToWorld(socketLocal);
    const hand = rollSupport ? bone.localToWorld(supportHole) :
      rightHeld ? bone.localToWorld(hole.clone()) : bone.getWorldPosition(new THREE.Vector3());
    const boneOriginGap = w.off.localToWorld(w.def[left ? 'handL' : 'handR'].pos.clone()).distanceTo(bone.getWorldPosition(new THREE.Vector3()));
    const weight = ch.P[left ? C.IKL : C.IKR];
    const explicitTarget = left ? ch.P[C.LTW] : 0, swapped = left && ch.dual ? ch.bombSwap : 0;
    return { gap: target.distanceTo(hand), boneOriginGap, socket: target.toArray(), fist: hand.toArray(), weight, explicitTarget, swapped, held: weight > .999 && explicitTarget <= .001 && swapped <= .001 && ch.kidForm };
  }
  function record(ch, a, frame, last, invariant, contactEpoch) {
    // Source BFRES motion owns a different, true world-space sole anchor.
    // Do not measure it against stale procedural heel/toe controller targets.
    const sourced = ch.sourceMotion?.active && ch.sourceMotion.retarget?.contacts;
    const feet = ch.feet.map((f, i) => {
      if (sourced) {
        const foot = sourced[i], settled = foot.locked && foot.weight > .999 && foot.filter.age >= foot.filter.duration;
        // Heel-to-ball support switching changes the ANCHOR LANDMARK by
        // the sole's length, not the ground-relative foot position. Compare
        // only the same physical landmark across adjacent planted frames.
        const continuing = settled && last[i]?.planted && last[i].authority === 'source' && last[i].epoch === foot.plants && last[i].feature === foot.feature;
        const drift = continuing ? foot.anchor.distanceTo(last[i].cw) : 0;
        last[i] = { planted: settled, authority: 'source', cw: foot.anchor.clone(), epoch: foot.plants, feature: foot.feature };
        const error = settled ? Math.hypot(foot.actual.x - foot.anchor.x, foot.actual.z - foot.anchor.z) : 0;
        return { authority: 'source', contactIntent: foot.locked, planted: settled, contactEpoch: foot.plants,
          contactWeight: foot.weight, error, drift, actual: foot.actual.toArray(),
          expected: settled ? foot.anchor.toArray() : foot.actual.toArray(), contact: foot.anchor.toArray(),
          normal: foot.normal.toArray(), pitch: 0, appliedPitch: 0, mode: 'source',
          swingProgress: foot.filter.age, stanceProgress: foot.filter.duration, soleClearance: foot.lastClearance };
      }
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), f.cn).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), f.cyaw));
      const bone = ch.bones[i ? 'footR' : 'footL'], applied = bone.getWorldQuaternion(new THREE.Quaternion());
      // Native application adds idle shift and TIPTOE to the controller pitch.
      // Use the actual applied rotation; do not mistake a rolling heel for slip.
      const p = new THREE.Euler().setFromQuaternion(q.clone().invert().multiply(applied), 'YXZ').x;
      const ay = F.ANKLE_H * Math.cos(p) + (p >= 0 ? F.BALL_Z : -F.HEEL_Z) * Math.sin(p), az = p >= 0 ? F.BALL_Z + F.ANKLE_H * Math.sin(p) - F.BALL_Z * Math.cos(p) : -F.HEEL_Z + F.ANKLE_H * Math.sin(p) + F.HEEL_Z * Math.cos(p);
      const expected = f.cw.clone().add(new THREE.Vector3(0, ay, az).applyQuaternion(q)), actual = bone.getWorldPosition(new THREE.Vector3());
      const drift = f.planted && last[i]?.planted && last[i].epoch === contactEpoch[i] ? f.cw.distanceTo(last[i].cw) : 0;
      last[i] = { planted: f.planted, cw: f.cw.clone(), epoch: contactEpoch[i] };
      return { planted: f.planted, contactEpoch: contactEpoch[i], contactWeight: ch.P[contactChannels[i]] * ch.plantW * (ch.feetValid ? 1 : 0), error: actual.distanceTo(expected), actual: actual.toArray(), expected: expected.toArray(), contact: f.cw.toArray(), normal: f.cn.toArray(), pitch: f.pitch, appliedPitch: p, mode: f.mode, swingProgress: f.su, stanceProgress: f.stU, drift };
    });
    const pose = Array.from(ch.P);
    if (!pose.every(Number.isFinite)) throw Error('Non-finite native pose');
    return { sourceMotionActive: !!sourced, frame, time: ch.t, timers: Object.fromEntries(Object.entries(api.CHARACTER_TIMERS).map(([k, i]) => [k, ch.tr[i]])), alive: a?.alive ?? true, grounded: ch.grounded, specialActive: a?.specialActive ? { id: a.specialActive.id, phase: a.specialActive.phase, time: a.specialActive.t } : null, visible: ch.root.visible, root: ch.root.position.toArray(), velocity: a?.vel.toArray() || [0, 0, 0], input: a?.intent.move.toArray() || [0, 0, 0], hp: a?.hp ?? 100, ink: a?.ink ?? 100, plantWeight: ch.plantW, hipDrop: ch.hipDrop, kidScale: ch.kidScale, squidScale: ch.sqScale, walkActive: walkActive(ch), pose: { length: pose.length, minimum: Math.min(...pose), maximum: Math.max(...pose), l1: pose.reduce((sum, x) => sum + Math.abs(x), 0) }, ik: Array.from(ch.ikErr), hands: { left: ch.bones.handL.getWorldPosition(new THREE.Vector3()).toArray(), right: ch.bones.handR.getWorldPosition(new THREE.Vector3()).toArray() }, grip: { left: grip(ch, 'left'), right: grip(ch, 'right') }, feet, rolling: !!a?.weaponRunner.rolling, heldBomb: ch.bomb.group.visible, dualiesAction: a?.weapon.kind === 'dualies' ? { subRequested: !!a.intent.sub, aimingSub: !!a.weaponRunner.aimingSub, dodge: !!a.weaponRunner.dodge, lockT: a.weaponRunner.lockT } : null, dance: ch.dance, danceWeight: ch.wDance, snapshots: snap(ch), visualGameplayInvariant: invariant };
  }
  async function capture(ch, scenario, frame, tick) {
    projectiles._draw();
    camera.position.copy(ch.root.position).add(new THREE.Vector3(2.6, 1.3, 3.4)); camera.lookAt(ch.root.position.clone().add(new THREE.Vector3(0, .62, 0))); camera.updateMatrixWorld();
    const drawn = new Map(), observers = [];
    ch.root.traverse(n => {
      if (!n.isMesh) return;
      const original = n.onAfterRender; observers.push([n, original]);
      n.onAfterRender = function (...args) { original.apply(this, args); const m = args[4]; drawn.set(m.uuid, { material: m, mesh: n.name || n.type, program: renderer.properties.get(m).currentProgram }); };
    });
    try { renderer.render(scene, camera); gl.finish(); }
    finally { for (const [n, original] of observers) n.onAfterRender = original; }
    const actual = pixels(), name = scenario.name + '-' + String(frame).padStart(3, '0');
    const image = await save(name, frameImage()), visible = ch.root.visible;
    let rig, hiddenImage;
    try { ch.root.visible = false; renderer.render(scene, camera); rig = globalThis.catalogPixelDifference(actual, pixels()); hiddenImage = await save(name + '-hidden', frameImage()); }
    finally { ch.root.visible = visible; }
    const effect = mutation => { renderer.render(scene, camera); const baseline = pixels(); const undo = mutation(); try { renderer.render(scene, camera); return globalThis.catalogPixelDifference(baseline, pixels()); } finally { undo(); } };
    let glint = null, coating = null, face = null;
    const star = ch.root.getObjectByName('s3-wall-ready-glint');
    if (star?.visible) glint = effect(() => { star.visible = false; return () => { star.visible = true; }; });
    const coatingState = ch[Symbol.for('inkwave.s3.hit-spawn-motion.install.v1')]?.states.get(ch);
    if (coatingState?.level.value > 0) coating = effect(() => { const v = coatingState.level.value; coatingState.level.value = 0; return () => { coatingState.level.value = v; }; });
    if (scenario.name === 'gaze-face-actions') face = effect(() => { const v = ch.u.uGaze.value.clone(); ch.u.uGaze.value.set(0, 0, 0, 0); return () => ch.u.uGaze.value.copy(v); });
    renderer.render(scene, camera);
    const compiled = p => ({ linked: !!p && !!gl.getProgramParameter(p.program, gl.LINK_STATUS), vertexCompiled: !!p && linkedShaders.get(p.program)?.vertex?.compiled === true, fragmentCompiled: !!p && linkedShaders.get(p.program)?.fragment?.compiled === true });
    const programs = renderer.info.programs.map(compiled), materials = [...drawn.values()].map(d => ({ type: d.material.type, mesh: d.mesh, ...compiled(d.program) }));
    if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw Error('Native WebGL error/context loss');
    // Scene-owned special fists outlive the held pose and share immutable
    // geometry. Record them while live, before Character disposal detaches
    // them; this isolated renderer owns their final GPU teardown too.
    collect(scene);
    return { frame, tick, presentation:globalThis.captureSubmergedPresentation(ch), visible, rig, image, hiddenImage, glint, coating, face, geometry: geometry(ch), programs, materials, shaderErrors: programs.filter(p => !p.linked || !p.vertexCompiled || !p.fragmentCompiled).length };
  }
  async function capturePause(ch, a, scenario) {
    // The scenario can advance far beyond its last sampled render frame.
    // Frame the FINAL moving rig rather than an obsolete camera anchor:
    // otherwise the tiny submerged squid leaves the framebuffer entirely
    // and a valid vertex-motion sensitivity test falsely sees flat pixels.
    camera.position.copy(ch.root.position).add(new THREE.Vector3(2.6,1.3,3.4));
    camera.lookAt(ch.root.position.clone().add(new THREE.Vector3(0,.62,0)));
    camera.updateMatrixWorld();
    const name = scenario.name + '-pause', clocks = () => JSON.stringify([ch.t, Array.from(ch.tr), ch.danceT, gameState(a)]);
    const rig = () => {
      const nodes = []; ch.root.traverse(n => nodes.push([n.uuid, n.visible, n.matrixWorld.elements.slice(), n.morphTargetInfluences?.slice()]));
      return JSON.stringify([Array.from(ch.P), Array.from(ch.skeleton.boneMatrices), nodes, snap(ch)]);
    };
    renderer.render(scene, camera);
    const beforeClocks = clocks(), beforeRig = rig(), beauty = pixels();
    const beautyImage = await save(name + '-beauty', frameImage());
    renderer.render(scene, camera);
    const wholeSceneRgb = globalThis.catalogPixelDifference(beauty, pixels());
    const repeatedBeautyImage = await save(name + '-beauty-repeat', frameImage());
    // A swimming squid can be occluded by its stage floor: a flat shaded
    // WORLD proves nothing about the actor's vertex response. Beauty and
    // visibility were verified above with the full original scene. Isolate
    // the ACTOR for the flat RGB geometry sensitivity proof.
    const excluded = [];
    scene.traverse(o => {
      if(!(o.isMesh||o.isLine||o.isPoints||o.isSprite))return;
      for(let p=o;p;p=p.parent)if(p===ch.root)return;
      // Never hide lights or their parent groups: the test must compile
      // EXACTLY the same native vertex shader as the original beauty pass.
      excluded.push([o,o.visible]);o.visible=false;
    });
    // A shared THREE material can be drawn on more than one vertex layout.
    // renderer.properties.get(material).currentProgram is ONLY the last variant,
    // not necessarily the program used for any particular mesh. Capture the
    // actual compiled vertex shader inside each mesh's draw callback in BOTH
    // passes; this keeps the equality gate strict without comparing variants
    // from two unrelated draws of one shared MeshStandardMaterial.
    const sampleVertices = (target) => {
      const observers = [];
      scene.traverse(n => {
        if (!n.isMesh || !n.material) return;
        const previous = n.onAfterRender;
        observers.push([n, previous]);
        n.onAfterRender = function (...args) {
          if (typeof previous === 'function') previous.apply(this, args);
          const material = args[4], program = material && renderer.properties.get(material).currentProgram;
          if (!program) throw Error('Missing actual draw vertex program: ' + (n.name || n.type));
          let programs = target.get(n);
          if (!programs) { programs = []; target.set(n, programs); }
          const vertex = linkedShaders.get(program.program)?.vertex?.source;
          if (!vertex) throw Error('Missing linked vertex source: ' + (n.name || n.type));
          programs.push({ type: material.type, vertex });
        };
      });
      return () => { for (const [mesh, previous] of observers) mesh.onAfterRender = previous; };
    };
    const nativeDraws = new Map(), controlledDraws = new Map();
    let releaseCapture = sampleVertices(nativeDraws);
    try { renderer.render(scene, camera); } finally { releaseCapture(); }
    const replacements = [], materials = new Map(), vertexSources = [], originalPosition = ch.root.position.clone();
    scene.traverse(n => {
      if (!n.material) return;
      const replace = m => {
        if (materials.has(m)) return materials.get(m).clone;
        const clone = m.clone(), hook = m.onBeforeCompile, key = m.customProgramCacheKey();
        const c = .2 + (materials.size % 7) * .09;
        clone.onBeforeRender = m.onBeforeRender;
        clone.onBeforeCompile = function (shader, r) {
          hook.call(this, shader, r);
          if (!shader.fragmentShader.includes('#include <opaque_fragment>')) throw Error('Pause unsupported native fragment shader: ' + m.type);
          shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb = vec3(' + c + ', ' + (.9 - c) + ', .4);');
        };
        clone.customProgramCacheKey = () => key + '|s3-pause-flat-colour-v2';
        materials.set(m, { clone });
        return clone;
      };
      replacements.push([n, n.material]); n.material = Array.isArray(n.material) ? n.material.map(replace) : replace(n.material);
    });
    let sameRgb, movedRigRgb, image, repeatedImage, movedImage;
    try {
      releaseCapture = sampleVertices(controlledDraws);
      try { renderer.render(scene, camera); } finally { releaseCapture(); }
      const paused = pixels(); image = await save(name + '-geometry', frameImage());
      renderer.render(scene, camera); sameRgb = globalThis.catalogPixelDifference(paused, pixels());
      repeatedImage = await save(name + '-geometry-repeat', frameImage());
      if (nativeDraws.size !== controlledDraws.size) throw Error('Pause changed native visible mesh count');
      for (const [mesh, reference] of nativeDraws) {
        const controlled = controlledDraws.get(mesh);
        if (!controlled || controlled.length !== reference.length)
          throw Error('Pause changed actual native draw count: ' + (mesh.name || mesh.type));
        for (let i = 0; i < reference.length; i++) {
          if (reference[i].type !== controlled[i].type) throw Error('Pause material draw type mismatch');
          const originalShader = reference[i].vertex, flatShader = controlled[i].vertex;
          let firstDifference = -1;
          for (let k = 0; k < Math.max(originalShader.length, flatShader.length); k++) {
            if (originalShader[k] !== flatShader[k]) { firstDifference = k; break; }
          }
          // WebGLProgram prefixes a debug-only material name into each
          // uploaded shader. Three.js can reuse an original unnamed program
          // for an 'iw-lamp' material while the fragment-only test clone gets
          // its named program. The observed 7-byte difference was EXACTLY
          // '#define SHADER_NAME ' versus '#define SHADER_NAME iw-lamp'.
          // This GLSL debug macro is not referenced by any shader instruction.
          // Remove ONLY its value and demand that ALL remaining compiled
          // vertex source bytes (including uniforms, defines, skinning,
          // attributes and functions) match exactly. Keep raw SHA evidence.
          const withoutDebugName = shader => {
            const names = shader.match(/^#define SHADER_NAME[^\r\n]*$/gm) || [];
            if (names.length !== 1 || (shader.match(/SHADER_NAME/g) || []).length !== 1)
              throw Error('Unsafe or referenced GLSL debug name');
            return shader.replace(/^#define SHADER_NAME[^\r\n]*$/m, '#define SHADER_NAME');
          };
          const nativeCanonical = withoutDebugName(originalShader);
          const flatCanonical = withoutDebugName(flatShader);
          vertexSources.push({
            mesh: mesh.name || mesh.type, type: reference[i].type,
            nativeSHA256: await digest(nativeCanonical),
            controlledSHA256: await digest(flatCanonical),
            rawNativeSHA256: await digest(originalShader),
            rawControlledSHA256: await digest(flatShader),
            nameOnlyDifference: firstDifference >= 0 && nativeCanonical === flatCanonical,
            mismatch: firstDifference < 0 ? null : {
              at: firstDifference, nativeLength: originalShader.length, flatLength: flatShader.length,
              nativeContext: originalShader.slice(Math.max(0, firstDifference - 200), firstDifference + 400),
              flatContext: flatShader.slice(Math.max(0, firstDifference - 200), firstDifference + 400),
            },
          });
        }
      }
      ch.root.position.x += .03; renderer.render(scene, camera);
      movedRigRgb = globalThis.catalogPixelDifference(paused, pixels()); movedImage = await save(name + '-moved', frameImage());
    } finally {
      ch.root.position.copy(originalPosition);
      for (const [n, material] of replacements) n.material = material;
      for (const { clone } of materials.values()) clone.dispose();
      for (const [o,wasVisible] of excluded) o.visible=wasVisible;
      renderer.render(scene, camera);
    }
    return { presentation:globalThis.captureSubmergedPresentation(ch),nativeDrawCount:nativeDraws.size,sensitivityMeasured:vertexSources.length>0,unchangedClocks: beforeClocks === clocks(), unchangedRig: beforeRig === rig(),
      measurement: 'native-vertex-flat-colour', nativeVertexShaders: vertexSources.length > 0 ? vertexSources.every(p => p.nativeSHA256 === p.controlledSHA256) : null,
      vertexPrograms: vertexSources.length, vertexSources, sameRgb, wholeSceneRgb, movedRigRgb,
      image, repeatedImage, movedImage, beautyImage, repeatedBeautyImage };
  }
  const drivers = {
    default: 'Diagnostic kinematic root/velocity conditions; actual WeaponRunner.update and Actor._finishFrame; not a complete gameplay/input or Nintendo parity test',
    physics: 'Diagnostic initial launch/drop; actual Actor._integrate + native Physics floor + Runner + _finishFrame; no whole-game update',
    special: 'Native Actor._startSpecial/_updateSpecial, real native Physics/Projectiles, then _finishFrame; isolated arena services; no whole-game update',
    superjump: 'Native Actor.superJump/_updateSuperJump, real native Physics floor, then _finishFrame; isolated arena services',
    wall: 'Native wall raycast/attachment + beforeActions surge charge/burst + _integrate/_ledgePop on an own-ink fixture wall; paint service reports own ink',
  };
  try {
    for (const scenario of scenarios) {
      G.time = 0; level.blocks = [floor]; projectiles.clear();
      const a = scenario.name === 'nullable-preview' ? null : new Actor({ team: 0, name: scenario.hz ? 'catalog cadence' : scenario.name, weapon: scenario.kind, isLocal: true, CharacterClass: Character, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
      const ch = a?.character || new Character({ name: scenario.name, weapon: scenario.kind, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
      ch.setLod('hero'); // Native supported audit tier, disclosed in fixture.
      if (a) { ch.actor = a; G.actors = [a]; a.grounded = a.ground.hit = true; a.ground.block = 0; a.groundN.set(0, 1, 0); } else G.actors = [];
      scene.add(ch.root);
      // Test the source engine itself, not an accidental native fallback
      // caused by different asynchronous fetch timing at 30/60/120 Hz.
      if (ch._sourceMotionLoader) await ch._sourceMotionLoader;
      if (ch.sourceMotion?.ready) await ch.sourceMotion.ready;
      if (ch.sourceMotion?.status !== 'ready') throw Error('Catalog source motion load failed: ' + ch.sourceMotion?.status);
      const samples = [], renders = [], events = [], transitions = [], last = [null, null], trace = [], originalMethods = new Map();
      let frame = -1, invariant = true, zeroDt = null;
      const update = ch.update;
      ch.update = function (...args) { const before = gameState(a), value = update.apply(this, args); invariant = before === gameState(a); if (!invariant) throw Error('Visual update changed gameplay: ' + scenario.name); return value; };
      // A new native touchdown/replant starts a new contact. Observe those
      // actual hooks so a legal stance replant is not mislabeled sliding.
      const contactEpoch = [0, 0], touchdown = ch._touchDown, feetUpdate = ch._updateFeet;
      ch._touchDown = function (f, ...args) { contactEpoch[this.feet.indexOf(f)]++; return touchdown.call(this, f, ...args); };
      ch._updateFeet = function (...args) { if (this.replant || !this.feetValid) { contactEpoch[0]++; contactEpoch[1]++; } return feetUpdate.apply(this, args); };
      // Observe actual projectile calls; delegate their native effects once.
      for (const name of ['fireShooter', 'fireDualies', 'fireFlick', 'throwBomb', 'throwStorm']) {
        const original = projectiles[name]; originalMethods.set(name, original);
        projectiles[name] = function (...args) { const value = original.apply(this, args); if (args[0] === a && frame >= 0) events.push({ name, frame }); return value; };
      }
      function step(dt = 1 / 60, input = {}) {
        if (a) {
          a.intent.fire = !!input.fire; a.intent.sub = !!input.sub; G.time += dt;
          // This fixture calls Runner directly for ordinary scenarios; advance the
          // Actor-owned Shooter post-fire clock at the same pre-Runner point.
          if (a.weapon.kind === 'shooter') a.lastFire += dt;
          // Dualies post-shot admission clocks belong to Actor.update.
          if (scenario.name === 'dualies-roll-lock-interrupt') a.update(dt);
          else {
            if (input.stormTick) {
              if (isStormHolding(a)) updateStormHold(a, dt, G);
              if (a.specialActive && !isStormHolding(a)) a._updateSpecial(dt);
              else if (!a.specialActive) a.weaponRunner.update(dt, input);
            } else a.weaponRunner.update(dt, input);
            a._finishFrame(dt);
          }
        } else ch.update(dt, null);
        ch.root.updateMatrixWorld(true); ch.skeleton.update();
      }
      function move(speed, x = 0, z = 1) { a.vel.set(x * speed, 0, z * speed); a.pos.addScaledVector(a.vel, 1 / 60); }
      function horizontal(speed, x = 0, z = 1, squid = false) {
        const top = squid ? api.PLAYER.swimSpeed : a.weaponRunner.moveSpeed();
        a.intent.move.set(x * speed / top, 0, z * speed / top);
        a._horizontal(1 / 60, squid, false); a._integrate(1 / 60, squid, false);
      }
      let driver = drivers.default;
      const ownedMats = new Set(), glints = new Set(), disposedMats = new Set(), disposedGlints = new Set();
      function watchDisposal() {
        // mats.dark is a native global cache. The eight named base materials,
        // native per-character clones and the wall-owned glint have owners.
        for (const m of [...['skin', 'cloth', 'hair', 'eye', 'fill', 'squid', 'squidGhost', 'glow'].map(k => ch.mats[k]), ...ch.matsD.flatMap(Object.values), ...ch._ownMats]) if (m?.isMaterial && !ownedMats.has(m)) { ownedMats.add(m); m.addEventListener('dispose', () => disposedMats.add(m)); }
        ch.root.traverse(n => { if (n.name === 's3-wall-ready-glint' && !glints.has(n.geometry)) { glints.add(n.geometry); n.geometry.addEventListener('dispose', () => disposedGlints.add(n.geometry)); if (!ownedMats.has(n.material)) { ownedMats.add(n.material); n.material.addEventListener('dispose', () => disposedMats.add(n.material)); } } });
      }
      let row;
      try {
        for (let i = 0; i < 100; i++) step();
        if (scenario.name === 'ordinary-aimed-jump') { for (let i = 0; i < 25; i++) step(1 / 60, { fire: true }); a.vel.set(0, api.PLAYER.jumpVel, 0); a.grounded = false; ch.trigger('jump'); driver = drivers.physics; }
        if (scenario.name === 'hard-landing-recovery') { a.pos.y = 4; a.vel.y = -15.5; a.grounded = false; driver = drivers.physics; }
        if (scenario.name === 'swim-turn-brake') { a.form = 'squid'; a.submerged = true; for (let i = 0; i < 40; i++) step(); }
        if (scenario.name === 'wall-surge-ready-crest') { level.blocks = [floor, wall]; a.form = 'squid'; a.submerged = false; a.pos.set(0, .5, -.05); a.intent.move.set(0, 0, -1); a._updateClimb(1 / 60, true); for (let i = 0; i < 40; i++) step(); driver = drivers.wall; }
        if (scenario.name.startsWith('superjump-')) { const d = scenario.name.slice(10), target = d === 'short' ? new THREE.Vector3(1, 0, 0) : d === 'vertical' ? new THREE.Vector3(0, 0, 0) : new THREE.Vector3(40, 0, 15); if (!a.superJump(target)) throw Error('Native superjump refused'); driver = drivers.superjump; }
        if (scenario.name.startsWith('squidroll-')) { a.form = 'squid'; a.submerged = true; for (let i = 0; i < 35; i++) step(); a.vel.set(0, 0, 11); a.intent.move.set(0, 0, -1); if (!beforeActions(a, 0, true)) throw Error('Native roll refused'); }
        if (scenario.name.startsWith('victory-')) { ch.setDance('victory'); ch.danceVar = scenario.variant; }
        if (scenario.name.startsWith('native-')) { if (!['slam', 'storm'].includes(scenario.nativeSpecial)) throw Error('Missing catalog native special owner'); frame = 0; a.weapon = { ...a.weapon, special: scenario.nativeSpecial }; a.special = a.specialCost(); a._startSpecial(); driver = drivers.special; }
        if (scenario.name === 'roller-vertical-land') { globalThis.catalogRollerVerticalLaunch(a); driver = drivers.physics; }
        const runFrame = () => {
          const n = scenario.name, input = {};
          if (n === 'carry-walk-fire-return') { const speed = frame < 25 ? .15 : frame < 65 ? 1.2 : frame < 105 ? 5.76 : frame < 165 ? 2.4 : frame >= 200 && frame < 230 ? 1.2 : 0; horizontal(speed, frame >= 70 && frame < 90 ? 1 : 0, frame >= 70 && frame < 90 ? 0 : frame >= 90 && frame < 105 ? -1 : 1); input.fire = frame >= 105 && frame < 145; driver = 'Native Actor._horizontal input slew and _integrate/native floor, real Runner fire/release and _finishFrame; isolated arena, no whole-game update'; }
          if (n === 'ordinary-aimed-jump' || n === 'hard-landing-recovery') { if (!a.grounded) a._integrate(1 / 60, false, false); input.fire = n.includes('aimed') && frame < 100; }
          if (n === 'swim-turn-brake') { horizontal(frame < 115 ? 11 : 0, frame >= 45 && frame < 80 ? 1 : 0, frame >= 45 && frame < 80 ? 0 : frame >= 80 ? -1 : 1, true); driver = 'Native Actor._horizontal swim acceleration/turn/brake and _integrate/native own-ink floor; squid form/submerged diagnostic assignment; no full match'; }
          if (n === 'wall-surge-ready-crest') { a.intent.jump = frame < scenario.surgeReleaseFrame; a._updateClimb(1 / 60, true); beforeActions(a, 1 / 60, false); a._integrate(1 / 60, true, false); }
          if (n === 'form-both-directions-interrupt') { if ([0, 70, 82].includes(frame)) { a.form = 'squid'; a.submerged = true; } if ([40, 76, 100].includes(frame)) { a.form = 'kid'; a.submerged = false; } input.fire = frame >= 100 && frame < 120; input.sub = frame >= 140 && frame < 155; }
          if (n === 'dualies-roll-lock-interrupt') Object.assign(input, globalThis.catalogDualiesInput(frame, a, ch, THREE));
          if (n === 'roller-horizontal-push') {
            const pushing = frame >= 45 && frame < 125;
            input.fire = frame < 125; input.firePressed = frame === 0;
            // The kinematic pose driver must retain the owner's actual stick
            // admission: velocity alone never authorizes Roller contact (#847).
            a.intent.move.set(0, 0, pushing ? 1 : 0);
            move(pushing ? a.weapon.rollSpeed : 0);
          }
          if (n === 'roller-vertical-land') { input.fire = frame < 60; input.firePressed = frame === 0; if (!a.grounded) a._integrate(1 / 60, false, false); }
          if (n.startsWith('superjump-') && a.superJumpState) a._updateSuperJump(1 / 60);
          if (n.startsWith('squidroll-')) { beforeActions(a, 1 / 60, false); if (frame === 12 && n.endsWith('interrupt')) { a.form = 'kid'; a.submerged = false; a.s3.actions.roll = null; ch.trigger('movement_cancel'); } if (frame === 40) { a.form = 'kid'; a.grounded = true; a.submerged = false; ch.trigger('land', 8); } if (!a.grounded) { a.pos.addScaledVector(a.vel, 1 / 60); a.vel.y -= api.PLAYER.gravity / 60; } else a.vel.set(0, 0, 0); }
          if (n === 'hit-spawn-reset') { if (frame === 0) a.damage(30, null); if (frame === 20) a.respawn(); if (frame >= 20 && !a.grounded) a._integrate(1 / 60, false, false); if (frame > 20) advanceSpawnProtection(a, 1 / 60); if (frame === 280) { a.reset(); a.grounded = true; } }
          if (n === 'quiet-idle-held-sub') { input.sub = frame >= 40 && frame < 100; input.subReleased = frame === 100; if (frame === 55) { ch.fidget = 4; ch.fidgetT = 0; } }
          if (n.startsWith('victory-')) { if (frame === 280) ch.setDance(null); if (frame === 310) ch.setDance('lobby_pose'); }
          if (n === 'native-storm-deploy') { input.sub = frame >= 8 && frame < 12; input.stormTick = true; }
          else if (n.startsWith('native-')) { if (a.specialActive) a._updateSpecial(1 / 60); if (n === 'native-slam-phases' && !a.specialActive) move(2.4); }
          if (n === 'gaze-face-actions') { input.fire = frame < 40; input.sub = frame >= 55 && frame < 85; input.subReleased = frame === 85; a.aimDir.set(.08, .05, 1).normalize(); a.aimPoint.copy(a.pos).add(new THREE.Vector3(.5, 1.3, 8)); if (frame === 100) { a.damage(10, null); ch._blink(true); } if (frame === 140) ch.trigger('wink'); }
          if (n === 'lifecycle-interruptions') { input.fire = frame < 15; if (frame === 20) { a.form = 'squid'; transitions.push('form'); } if (frame === 40) a.form = 'kid'; input.sub = frame >= 50 && frame < 65; if (frame === 50) transitions.push('sub'); if (frame === 75) { ch.setDance('victory'); transitions.push('dance'); } if (frame === 90) { a.reset(); a.grounded = true; transitions.push('reset'); } if (frame === 105) { a.splat(); transitions.push('death'); } if (frame === 120) { a.spawnAt(new THREE.Vector3(), 0); } if (frame === 135) { ch.setVisible(false); transitions.push('hide'); } if (frame === 145) ch.setVisible(true); if (frame === 150) { a.setWeapon('charger'); transitions.push('weapon'); } if (frame === 165) a.setWeapon('shooter'); }
          if (scenario.hz) { move(frame < 40 ? 2.4 : 0); input.fire = frame >= 20 && frame < 35; }
          step(1 / 60, input);
          if (frame === 6) {
            const clocks = JSON.stringify([ch.t, Array.from(ch.tr), ch.lastShot, ch.lastRelease, ch.danceT]), pose = Array.from(ch.P), before = gameState(a);
            const beforeState = snap(ch); ch.update(0, a?.anim || null); ch.root.updateMatrixWorld(true); ch.skeleton.update();
            zeroDt = { unchangedClocks: clocks === JSON.stringify([ch.t, Array.from(ch.tr), ch.lastShot, ch.lastRelease, ch.danceT]), gameplayInvariant: before === gameState(a), poseDelta: Math.max(...Array.from(ch.P, (v, i) => Math.abs(v - pose[i]))), before: beforeState, after: snap(ch) };
          }
          const s = record(ch, a, frame, last, invariant, contactEpoch); samples.push(s);
          if (scenario.hz) trace.push({ pose: Array.from(ch.P), ik: s.ik, hands: s.hands, grip: s.grip, feet: s.feet, root: s.root, clock: ch.t });
          watchDisposal();
          globalThis.catalogProgress = { scenario: n, frame, finished: data.length, sample: s };
        };
        const renderFrames = globalThis.catalogRenderFrames(scenario);
        let displayFrames = scenario.frames, clockTicks = scenario.frames;
        if (scenario.hz) {
          const clock = new FixedClock(); frame = 0;
          for (let display = 0; display < scenario.hz; display++) { clock.advance(1 / scenario.hz, () => { runFrame(); frame++; }); if (renderFrames.includes(display)) renders.push(await capture(ch, scenario, display, frame - 1)); else renderer.render(scene, camera); }
          displayFrames = scenario.hz; clockTicks = clock.ticks;
        } else for (frame = 0; frame < scenario.frames; frame++) { runFrame(); if (globalThis.catalogRenderFrames(scenario, samples).includes(frame)) renders.push(await capture(ch, scenario, frame, frame)); }
        const pause = await capturePause(ch, a, scenario);
        row = { name: scenario.name, kind: scenario.kind, frames: scenario.frames, hz: scenario.hz || 60, driver, diagnostics: ['kinematic initial/root conditions except explicit native Physics/Super Jump/special/wall drivers', 'invulnerability countdown and fidget id in hit/idle cases assigned manually; not full gameplay', 'one explicit diagnostic Character.update(0) at tick 6; delta recorded, clocks/gameplay must remain stable'], samples, renders, events, transitions, pause, zeroDt, displayFrames, clockTicks, traceHash: scenario.hz ? await digest(trace) : null };
        data.push(row); globalThis.catalogPartial = { data, gpu, duplicateRealm, images };
      } finally {
        for (const [name, original] of originalMethods) projectiles[name] = original;
        ch._touchDown = touchdown; ch._updateFeet = feetUpdate;
        collect(ch.root); watchDisposal(); scene.remove(ch.root); ch.dispose();
        const after = snap(ch), beforeSecond = JSON.stringify(after); ch.dispose();
        const cleanStates = modules.every(([id]) => { const s = after[id]; if (!s) return true; if (id === 'hit-spawn') return s.disposed && s.materials === 0 && s.coating === 0; if (id === 'idle') return s.disposed && !s.quiet; if (id === 'superjump') return s.disposed && !s.applied && s.phase === null; if (id === 'swim') return !s.active; return false; });
        if (row) row.cleanup = { detached: ch.root.parent === null, ownedMaterials: ownedMats.size, disposedMaterials: disposedMats.size, glints: glints.size, disposedGlints: disposedGlints.size, cleanStates, secondDisposeStable: JSON.stringify(snap(ch)) === beforeSecond, snapshots: after };
      }
      if (row) { row.contactSheet = await contactSheet(row); await globalThis.catalogSaveCase(row); }
    }
    for (const hz of [30, 60, 120]) {
      G.actors = []; const ch = new Character({ name: 'catalog variable dt', weapon: 'shooter' });
      try { if (ch._sourceMotionLoader) await ch._sourceMotionLoader; if (ch.sourceMotion?.ready) await ch.sourceMotion.ready; if (ch.sourceMotion?.status !== 'ready') throw Error('Variable-dt source unavailable'); ch.update(0, null); const time = ch.t; for (let i = 0; i < hz; i++) ch.update(1 / hz, null); previewRates.push({ hz, frames: hz, finite: Array.from(ch.P).every(Number.isFinite) && Array.from(ch.ikErr).every(Number.isFinite), elapsed: ch.t - time }); }
      finally { collect(ch.root); ch.dispose(); }
    }
    // Exercise main's lazy FX entry once, after motion observations. This is
    // an isolated native-method invocation, not an ordinary-input render case.
    const bombActor=new Actor({team:0,name:'catalog FX birth',weapon:'shooter',isLocal:true,CharacterClass:Character});
    let bombFxGraph;
    try{
      bombActor.pos.copy(camera.position);
      bombFxGraph=await globalThis.catalogBombFxGraph(prefix,G,projectiles,bombActor,()=>gameState(bombActor));
    }finally{collect(bombActor.character.root);bombActor.character.dispose();}
    const result = { schema: 1, source: 'built-production-native', installCalls: 1, contentHash, audioGraph, bombFxGraph, turfFinish, duplicateRealm, gpu, data, images, previewRates, fixture: { render: 'actual Chromium WebGL (software ANGLE SwiftShader); native shaders compiled; same-frame RGB visibility pairs; native hero audit LOD', geometry: 'actual native indexed/skinned CPU output; does not include custom GPU vertex deformation', gameplay: 'native isolated methods; case driver and diagnostic assignments disclosed', parity: 'Nintendo executable version/gear/input/joint curves remain unknown; no console/iOS/full-match parity claim' } };
    globalThis.catalogPartial = result; return result;
  } finally {
    projectiles.clear(); collect(scene);
    for (const key of ['bombGeo', 'bombCapGeo', 'ribbonGeo', 'arcGeo', 'cloudGeo']) if (projectiles[key]) ownedGeometries.add(projectiles[key]);
    for (const m of projectiles.bombMatCache.values()) allMaterials.add(m);
    for (const geometry of ownedGeometries) geometry.dispose(); for (const material of allMaterials) material.dispose();
    // This fixture owns the entire isolated renderer/realm, including native
    // shared cached material maps. Dispose observed textures at fixture teardown.
    const textureReceipts = [...fixtureTextures].map(t => {
      const handle = renderer.properties.get(t).__webglTexture;
      const wasLive = !!handle && gl.isTexture(handle);
      t.dispose();
      return { uuid: t.uuid, name: t.name, type: t.type, labels: [...textureLabels.get(t)], wasLive, remainsLive: !!handle && gl.isTexture(handle) };
    });
    pixelTarget.dispose(); renderer.dispose(); renderer.domElement.remove();
    const cleanup = { rendererDisposed: true, domRemoved: !renderer.domElement.isConnected, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, fixtureTextureDisposals: textureReceipts };
    if (globalThis.catalogPartial) globalThis.catalogPartial.cleanup = cleanup;
  }
}

// Keep the large machine-read frame reports lossless but compact. The small
// status, progress and source-identity receipts remain human-readable.
export function encodeCatalogEvidence(name, value) {
  const detailed = name === 'motion-catalog-diagnostic.json' ||
    (name === 'motion-catalog-result.json' && value?.status === 'passed') ||
    /^[a-z0-9-]+-native\.json$/.test(name);
  return JSON.stringify(value, null, detailed ? 0 : 2) + '\n';
}

async function main() {
  const option = name => { const i = process.argv.indexOf(name); if (i < 0 || !process.argv[i + 1]) throw Error('Required ' + name); return path.resolve(process.argv[i + 1]); };
  let site = option('--site'); const output = option('--evidence-dir'), profileDir = option('--profile-dir');
  // Canonical CI checkouts can live at /home/runner/work. Resolve ownership and
  // reject temporary destinations (including symlinks) before any write.
  for (const dir of [output, profileDir]) { catalogStoragePath(dir); fs.mkdirSync(dir, { recursive: true }); }
  const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  const publish = (name, value) => { const file = path.join(output, name); fs.writeFileSync(file + '.writing', encodeCatalogEvidence(name, value)); fs.renameSync(file + '.writing', file); };
  const errors = [], loaded = new Map(); let manifest, server, browser, page, result, failure;
  const error = value => { if (errors.length < 30) errors.push(String(value).slice(0, 1800)); };
  publish('motion-catalog-result.json', { status: 'running', startedAt: new Date().toISOString() });
  try {
    site = fs.realpathSync(site); manifest = JSON.parse(fs.readFileSync(path.join(site, 'inkwave-build.json')));
    if (hash(JSON.stringify(manifest.artifacts)) !== manifest.contentHash) throw Error('Build identity mismatch');
    for (const [file, digest] of Object.entries(manifest.artifacts)) if (hash(fs.readFileSync(path.join(site, file))) !== digest) throw Error('Artifact mismatch ' + file);
    const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
    const sourceHead = execFileSync('git', ['-C', sourceRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const blob = file => execFileSync('git', ['-C', sourceRoot, 'cat-file', 'blob', sourceHead + ':' + file], { maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    const sourceInputs = Object.keys(manifest.files || {}).map(key => {
      const file = catalogInputPath(key), bytes = fs.readFileSync(path.join(sourceRoot, file));
      return { key, file, sha256: hash(bytes), committedSHA256: null, bytes: bytes.length };
    });
    const hashes = committedCatalogHashes(sourceRoot, sourceHead, sourceInputs);
    sourceInputs.forEach((receipt, index) => { receipt.committedSHA256 = hashes[index]; });
    validateCatalogInputReceipts(manifest, sourceInputs);
    const builder = 'scripts/build-inkwave.mjs';
    if (manifest.build.script !== hash(fs.readFileSync(path.join(sourceRoot, builder))) || manifest.build.script !== hash(blob(builder))) throw Error('Committed builder source identity');
    publish('motion-catalog-source-inputs.json', { sourceHead, inputHash: manifest.inputHash, builderSHA256: manifest.build.script, sourceInputs });
    const prefix = '/_versions/' + manifest.build.revision + '/';
    const nativeCharacter = fs.readFileSync(path.join(site, prefix.slice(1), 'src/game/character.js'), 'utf8');
    const footLayout = catalogFootLayout(nativeCharacter, prefix.slice(1) + 'src/game/character.js');
    server = http.createServer((req, res) => {
      if (req.url === '/motion-catalog') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<html><head><script type="importmap">{"imports":{"three":"${prefix}vendor/three/build/three.module.js","three/addons/":"${prefix}vendor/three/jsm/"}}</script></head><body style="margin:0"></body></html>`); return; }
      const file = path.resolve(site, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
      if (!file.startsWith(site + '/') || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': file.endsWith('.json') ? 'application/json' : /\.m?js$/.test(file) ? 'text/javascript' : 'application/octet-stream' }); fs.createReadStream(file).pipe(res);
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
    browser = await chromium.launchPersistentContext(profileDir, { headless: true, viewport: { width: 960, height: 720 }, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    page = await browser.newPage(); page.on('pageerror', e => error(e.message)); page.on('crash', () => error('Catalog renderer process crashed')); page.on('console', m => { if (m.type() === 'error') error(m.text()); });
    page.on('requestfailed', req => { if (/\.(?:m?js|json)(?:$|\?)/.test(req.url())) error('Catalog module request failed: ' + req.url() + ' (' + (req.failure()?.errorText || 'unknown') + ')'); });
    page.on('response', res => { if (res.status() >= 400) error('Catalog HTTP ' + res.status() + ': ' + res.url()); });
    const safeName = name => { if (!/^[a-z0-9-]+$/.test(name)) throw Error('Unsafe catalog evidence name'); return name; };
    await page.exposeFunction('catalogSaveImage', (name, image) => {
      safeName(name); if (!image.startsWith('data:image/png;base64,')) throw Error('Invalid screenshot encoding');
      const bytes = Buffer.from(image.split(',')[1], 'base64'), file = name + '.png', target = path.join(output, file);
      fs.writeFileSync(target + '.writing', bytes); fs.renameSync(target + '.writing', target);
      return { file, sha256: hash(bytes), bytes: bytes.length };
    });
    await page.exposeFunction('catalogReadImage', file => { safeName(file.replace(/\.png$/, '')); return 'data:image/png;base64,' + fs.readFileSync(path.join(output, file)).toString('base64'); });
    await page.exposeFunction('catalogSaveCase', row => { safeName(row.name); publish(row.name + '-native.json', row); console.log(JSON.stringify({ scenario: row.name, frames: row.frames, renderPairs: row.renders.length, cleanup: row.cleanup.cleanStates })); });
    await browser.route('http://127.0.0.1:' + server.address().port + '/**', async route => {
      try { const response = await route.fetch(), body = await response.body(), file = decodeURIComponent(new URL(response.url()).pathname).slice(1); if (file !== 'motion-catalog') { if (!manifest.artifacts[file] || hash(body) !== manifest.artifacts[file]) throw Error('Active immutable artifact mismatch ' + file); loaded.set(file, { file, sha256: hash(body), bytes: body.length }); } await route.fulfill({ response, body }); }
      catch (e) { error(e.message); await route.abort(); }
    });
    await page.goto('http://127.0.0.1:' + server.address().port + '/motion-catalog');
    await page.addScriptTag({ content: 'globalThis.captureSubmergedPresentation='+captureSubmergedPresentation.toString()+';globalThis.classifySubmergedPresentation='+classifySubmergedPresentation.toString()+';globalThis.catalogAudioGraph='+catalogAudioGraph.toString()+';globalThis.catalogChargeWorker='+catalogChargeWorker.toString()+';globalThis.catalogBombFxGraph='+catalogBombFxGraph.toString()+';globalThis.catalogPixelDifference=' + pixelDifference.toString() + ';globalThis.catalogRenderFrames=' + catalogRenderFrames.toString() + ';globalThis.catalogTurfFinishProbe=' + catalogTurfFinishProbe.toString() + ';globalThis.catalogRollerVerticalLaunch=' + catalogRollerVerticalLaunch.toString() + ';globalThis.catalogDualiesInput=' + catalogDualiesInput.toString() + ';' });
    result = await page.evaluate(runCatalog, { prefix, contentHash: manifest.contentHash, scenarios: CATALOG_SCENARIOS, modules: CATALOG_MODULES, footLayout, wallHeight: CATALOG_WALL_HEIGHT });
    // finally executes after the returned object was built; fetch its cleanup
    // snapshot explicitly so a missing cleanup cannot pass as a successful run.
    result.cleanup = await page.evaluate(() => globalThis.catalogPartial?.cleanup || null);
    Object.assign(result, { errors, loaded: [...loaded.values()], artifacts: manifest.artifacts, build: manifest.build, footLayout, sourceHead, inputHash: manifest.inputHash, sourceInputs });
    // Retain real images and full native traces even on a failed validation;
    // only the separately validated result may be published as passed.
    publish('motion-catalog-diagnostic.json', result);
    for (const receipt of result.images) {
      const file = path.join(output, receipt.file);
      if (!/^[a-z0-9-]+\.png$/.test(receipt.file) || !fs.existsSync(file) || fs.statSync(file).size !== receipt.bytes || hash(fs.readFileSync(file)) !== receipt.sha256) throw Error('Screenshot byte identity ' + receipt.file);
    }
    result.summary = validateCatalogResult(result);
  } catch (e) {
    failure = e;
    try { if (page) { const partial = await page.evaluate(() => ({ progress: globalThis.catalogProgress || null, partial: globalThis.catalogPartial || null })); result ||= partial.partial; publish('motion-catalog-progress.json', partial); } } catch {}
    try { await page?.screenshot({ path: path.join(output, 'motion-catalog-failed.png'), timeout: 10000 }); } catch {}
  } finally {
    for (const close of [() => browser?.close(), () => server?.listening ? new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve())) : null]) try { await close(); } catch (e) { failure ||= e; }
  }
  if (failure) { console.error('[motion-catalog-empty-geometry] '+JSON.stringify(summarizeCatalogEmptyGeometry(result))); publish('motion-catalog-result.json', { status: 'failed', contentHash: manifest?.contentHash || null, build: manifest?.build || null, message: String(failure.message || failure), errors, loaded: [...loaded.values()], casesFinished: result?.data?.length || 0 }); console.error(JSON.stringify({ status: 'failed', message: failure.message, networkAndPageErrors: errors.slice(0, 15), modulesLoaded: loaded.size, evidence: path.join(output, 'motion-catalog-result.json') })); process.exitCode = 1; return; }
  result.status = 'passed'; publish('motion-catalog-result.json', result);
  console.log(JSON.stringify({ status: 'passed', contentHash: result.contentHash, cases: result.data.length, frames: result.data.reduce((n, r) => n + r.frames, 0), renderPairs: result.data.reduce((n, r) => n + r.renders.length, 0), verifiedModules: loaded.size, evidence: path.join(output, 'motion-catalog-result.json') }));
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await main();
